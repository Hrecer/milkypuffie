import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { accessSync, appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { beginLogWriter, endLogWriter, ensureLogsFresh, logDir, reserveLogBytes } from './housekeeping'
import { getSettings } from './library'
import type { DownloadQuality, ProbeResult, ProbeTrack } from '../shared/types'

/**
 * milkydl 子进程管理：登录会话 + 下载任务。
 *
 * - 登录态：只保存在 `userData/auth/state.bin`，由 milkydl 用 Windows DPAPI
 *   （CurrentUser）加密；所有 data_root 共用这一份，App 不读凭据内容。
 * - 下载：milkydl video <BV> --json 的 NDJSON 事件流转成进度事件推给渲染层。
 * - 二进制位置：打包后取 process.resourcesPath/milkydl/，开发期取 resources/milkydl/；
 *   可用环境变量 MILKYDL_BIN 覆盖（指向任意 milkydl.exe）。
 */
function milkydlBinary(): string {
  const base = app.isPackaged
    ? [join(process.resourcesPath, 'milkydl', 'milkydl.exe')]
    : [join(app.getAppPath(), 'resources', 'milkydl', 'milkydl.exe')]
  const candidates = process.env.MILKYDL_BIN ? [process.env.MILKYDL_BIN, ...base] : base
  const bin = candidates.find((p) => existsSync(p))
  if (!bin) {
    throw new Error(`milkydl 不存在：${candidates.join(' 或 ')}（运行 npm run sidecar 构建，或用 MILKYDL_BIN 指定路径）`)
  }
  return bin
}

function ffmpegBinary(): string {
  if (process.env.MILKY_FFMPEG) return process.env.MILKY_FFMPEG
  const devPath = join(app.getAppPath(), 'resources', 'ffmpeg', 'ffmpeg.exe')
  const prodPath = join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe')
  return app.isPackaged ? prodPath : devPath
}

export interface MilkydlEvent {
  type: string
  [key: string]: unknown
}

/**
 * 登录态目录：`userData/auth`（安装到 Program Files 后程序目录不可写，凭据绝不能放那里）。
 * 目录不可写时直接报错，绝不静默退回 data_root 明文。
 */
export function authRoot(): string {
  const root = join(app.getPath('userData'), 'auth')
  try {
    mkdirSync(root, { recursive: true })
    // Windows 上 accessSync(W_OK) 只反映只读属性，ACL 拒绝要等真正写入才暴露；
    // 这里主要保证目录存在，登录写入失败会由 milkydl 的 stderr/UI 报出。
    accessSync(root, constants.W_OK)
  } catch (err) {
    throw new Error(`用户数据目录不可写：${root}（登录态保存在这里）`, { cause: err })
  }
  return root
}
export function authStatePath(): string {
  return join(authRoot(), 'state.bin')
}

const AUTH_MAGIC = Buffer.from('MILKYDL-AUTH-1\n')

/** 凭据文件必须带 milkydl 的自描述头且头部之后还有密文，才算可用（不会被半截文件骗过）。 */
function isValidAuthFile(path: string): boolean {
  try {
    const stat = statSync(path)
    if (!stat.isFile() || stat.size <= AUTH_MAGIC.length) return false
    const body = readFileSync(path)
    return body.length > AUTH_MAGIC.length && body.subarray(0, AUTH_MAGIC.length).equals(AUTH_MAGIC)
  } catch {
    return false
  }
}

/** 清理早期迁移被杀后留在 auth 目录的临时凭据副本（只认本程序的 pid 临时名，不碰 milkydl 的 state.bin.tmp）。 */
function cleanAuthTemps(dir: string): void {
  try {
    for (const name of readdirSync(dir)) {
      if (!/^state\.bin\.\d+\.tmp$/.test(name)) continue
      try {
        unlinkSync(join(dir, name))
      } catch {
        // 被占用就留到下次启动再清
      }
    }
  } catch {
    // 目录还没建：无需清理
  }
}

/**
 * 若程序目录 `auth/state.bin` 存在且 `userData/auth/state.bin` 无效，则迁移一次。
 * 必须在建窗口之前调用（渲染层一挂载就会查登录态）。
 * 程序目录不可写时退化为「复制 + 尝试删除」，删不掉就保留——DPAPI 加密文件只有当前账户能解，
 * 且新路径存在后不再读取程序目录中的文件。
 */
export function migrateLegacyAuth(): void {
  try {
    const appDir = app.isPackaged ? dirname(process.execPath) : app.getAppPath()
    const legacy = join(appDir, 'auth', 'state.bin')
    const target = join(app.getPath('userData'), 'auth', 'state.bin')
    const targetDir = dirname(target)
    cleanAuthTemps(targetDir)
    if (!existsSync(legacy)) return
    // 目标已完整有效就不再动，只顺手删掉旧程序目录里的加密副本
    if (isValidAuthFile(target)) {
      try {
        unlinkSync(legacy)
      } catch {
        // Program Files 只读等情况忽略
      }
      return
    }
    if (!isValidAuthFile(legacy)) {
      appendQueueLog('auth-migrate-failed 旧 state.bin 为空或格式无效')
      return
    }
    mkdirSync(targetDir, { recursive: true })
    // 先写同目录临时文件并校验头与大小，再原子替换；半截/损坏的目标不会再让迁移被永久跳过。
    const temp = `${target}.${process.pid}.tmp`
    try {
      copyFileSync(legacy, temp)
      const expected = statSync(legacy).size
      if (expected <= AUTH_MAGIC.length || statSync(temp).size !== expected || !isValidAuthFile(temp)) {
        throw new Error('凭据复制不完整')
      }
      try {
        renameSync(temp, target)
      } catch {
        // 目标是上次留下的损坏/截断文件：删掉后立刻改名
        rmSync(target, { force: true })
        renameSync(temp, target)
      }
    } catch (error) {
      rmSync(temp, { force: true })
      throw error
    }
    try {
      unlinkSync(legacy)
    } catch {
      // 程序目录不可写：保留旧加密副本即可，后续只认新路径
    }
    appendQueueLog(`auth-migrated ${legacy} -> ${target}`)
  } catch (error) {
    // 迁移失败不阻塞启动：不带凭据内容，只记录原因；界面会表现为未登录，可重新扫码
    appendQueueLog(`auth-migrate-failed ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 当前唯一写入目标；读取永远合并全部 dataRoots，与此无关。可能为空（未设置目录）。 */
function writeTarget(): string {
  return getSettings().writeTarget
}

/** 下载/同步必须先有写入目标。 */
function requiredWriteTarget(): string {
  const target = writeTarget()
  if (!target) throw new Error('没有设置数据目录：请先到设置页「数据目录」新建或选定一个目录')
  return target
}

/** 只读命令（登录 / 扫描 / 探测）不写 data_root；未设目录时用 auth 目录占位，绝不落盘。 */
function readOnlyDataRoot(): string {
  return writeTarget() || authRoot()
}

/** 当天诊断日志路径（LocalAppData 缓存根/logs/milkydl-YYYYMMDD.log）；不可写时返回 null */
function todayLogPath(): string | null {
  try {
    const dir = logDir()
    mkdirSync(dir, { recursive: true })
    // 启动时一次 + 每天首次写入：清掉 7 天前的日志（docs/packaging.md §7.4）
    ensureLogsFresh(dir)
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    return join(dir, `milkydl-${day}.log`)
  } catch {
    return null
  }
}

/** 渲染层归档队列的追踪日志（与 milkydl stderr 同一文件）：只用于排障，失败不影响主流程 */
export function appendQueueLog(line: string): void {
  const file = todayLogPath()
  if (!file) return
  const text = `[queue ${new Date().toISOString()}] ${line.slice(0, 500)}\n`
  // 单日 20 MB 上限：超限当天不再写
  if (!reserveLogBytes(file, Buffer.byteLength(text))) return
  try {
    appendFileSync(file, text)
  } catch {
    /* 日志失败绝不影响归档 */
  }
}

/** milkydl 的 stderr 诊断日志：按天写缓存根/logs/milkydl-YYYYMMDD.log，保留 7 天、单日 20 MB。
 * 日志失败绝不影响主流程：打不开文件时返回 null，调用方跳过写入。 */
function logStream(): { write: (chunk: Buffer | string) => void; end: () => void } | null {
  try {
    const file = todayLogPath()
    if (!file) return null
    const stream = createWriteStream(file, { flags: 'a' })
    beginLogWriter()
    let released = false
    const release = () => {
      if (released) return
      released = true
      endLogWriter()
    }
    // EPERM/占用等错误只吞掉，绝不冒泡成主进程异常
    stream.on('error', () => {})
    stream.on('close', release)
    return {
      write: (chunk) => {
        const bytes = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
        if (!reserveLogBytes(file, bytes)) return
        try { stream.write(chunk) } catch { /* 流已坏则放弃本条 */ }
      },
      end: () => {
        release()
        try { stream.end() } catch { /* 忽略 */ }
      }
    }
  } catch {
    return null
  }
}

/** 启动 milkydl 并逐行解析 stdout 的 NDJSON 事件 */
function runMilkydl(args: string[], onEvent: (e: MilkydlEvent) => void): Promise<void> {
  return spawnMilkydl(
    ['--data-root', readOnlyDataRoot(), '--state-root', authRoot(), '--json', '--ffmpeg', ffmpegBinary(), ...args],
    args,
    onEvent
  )
}

/** 下载停滞看门狗：子进程连续这么多毫秒没有任何输出，判定挂死并终止（断点保留，可重试）。 */
const STALL_TIMEOUT_MS = 120_000

/** 用完整参数启动 milkydl；args 用于日志头。track 传入时登记为可取消/可等待的下载任务。 */
type SpawnTrack =
  | { kind: 'video'; bvid: string; dataRoot: string; preexistingDirs: Set<string> }
  | { kind: 'bulk' }

function spawnMilkydl(
  argv: string[],
  args: string[],
  onEvent: (e: MilkydlEvent) => void,
  track?: SpawnTrack
): Promise<void> {
  const log = logStream()
  log?.write(`\n==== ${new Date().toISOString()} milkydl ${args.join(' ')}\n`)
  const child: ChildProcess = spawn(milkydlBinary(), argv, { windowsHide: true })
  let id: number | null = null
  let lastActivity = Date.now()
  let stalled = false
  let watchdog: ReturnType<typeof setInterval> | null = null
  let unregistered = false
  const unregister = () => {
    if (unregistered) return
    unregistered = true
    if (watchdog) clearInterval(watchdog)
    if (id !== null) {
      activeDownloads.delete(id)
      bulkDownloads.delete(id)
    }
  }
  if (track) {
    id = ++activeSeq
    const exited = new Promise<void>((resolve) => {
      // 启动失败时 close 不保证触发，error 也视为退出（取消/退出保护靠它收敛）
      child.once('close', () => resolve())
      child.once('error', () => resolve())
    })
    if (track.kind === 'bulk') {
      // 按夹同步：不按单个 BV 取消，但退出保护要能杀掉并等它退出，避免孤儿进程继续写盘
      bulkDownloads.set(id, { child, exited })
    } else {
      activeDownloads.set(id, {
        bvid: track.bvid,
        dataRoot: track.dataRoot,
        preexistingDirs: track.preexistingDirs,
        child,
        exited
      })
    }
    // 合并阶段没有进度事件，但整个进程也不该 2 分钟毫无输出；
    // 无输出 = 网络慢速滴流或 ffmpeg 卡死，直接终止，别让队列槽位永远被占
    watchdog = setInterval(() => {
      if (Date.now() - lastActivity < STALL_TIMEOUT_MS) return
      stalled = true
      log?.write(`\n[watchdog] ${STALL_TIMEOUT_MS / 1000} 秒无任何输出，终止下载\n`)
      child.kill()
    }, 15_000)
  }
  let buffer = ''
  let stderrTail = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    lastActivity = Date.now()
    buffer += chunk.toString('utf8')
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      try {
        onEvent(JSON.parse(line) as MilkydlEvent)
      } catch {
        // 非 JSON 行忽略（理论上不会出现）
      }
    }
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    lastActivity = Date.now()
    log?.write(chunk)
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000)
  })
  child.on('close', () => log?.end())
  return new Promise((resolve, reject) => {
    child.on('error', (error) => {
      unregister()
      reject(new Error(`milkydl 启动失败：${error.message}`))
    })
    child.on('close', (code) => {
      unregister()
      if (stalled) {
        reject(new Error('下载连续 2 分钟没有任何进度，已自动终止（断点已保留，可重试）'))
      } else if (cancelRequested.has(child) || code === 0) {
        // 用户取消：kill 后退出码为 null 属正常，安静 resolve，不污染主进程错误日志
        resolve()
      } else {
        reject(new Error(`milkydl 退出码 ${code}${stderrTail ? `：${stderrTail.trim().split('\n').slice(-3).join(' / ')}` : ''}`))
      }
    })
  })
}

// ---- 下载任务追踪：取消 / 退出保护 ----

interface TrackedProcess {
  child: ChildProcess
  exited: Promise<void>
}

interface ActiveDownload extends TrackedProcess {
  bvid: string
  dataRoot: string
  /** 派发前该 BV 已经存在的归档目录（修复/续传）：取消时绝不能删 */
  preexistingDirs: Set<string>
}

const activeDownloads = new Map<number, ActiveDownload>()
/** 按夹同步（fav --quality）不登记单 BV 记录，但同样在写 tmp/work，退出保护与空闲清理必须看得到 */
const bulkDownloads = new Map<number, TrackedProcess>()
let activeSeq = 0

/** 用户主动取消的子进程：被 kill 后正常退出码为 null，close 时安静收场不当错误 */
const cancelRequested = new WeakSet<ChildProcess>()

export function hasActiveDownloads(): boolean {
  return activeDownloads.size > 0 || bulkDownloads.size > 0
}

/**
 * 系统里是否还有 milkydl.exe 在跑（含用户从命令行手工启动的进程）。
 * 空闲清理前用它做最后一道保险：本应用自己的进程已由 activeDownloads/bulkDownloads 覆盖，
 * 这里主要防止误删外部 CLI 下载中的 tmp/work。查询失败按「没有」处理，不能因此卡死清理。
 */
export function anyMilkydlRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  // 固定走系统目录的 tasklist，避免 PATH 被替换/缺失
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  return new Promise((resolve) => {
    execFile(
      join(systemRoot, 'System32', 'tasklist.exe'),
      ['/FI', 'IMAGENAME eq milkydl.exe', '/NH'],
      { windowsHide: true, timeout: 5000 },
      (error, stdout) => {
        if (error) resolve(false)
        else resolve(stdout.toLowerCase().includes('milkydl.exe'))
      }
    )
  })
}

/**
 * 取消一个 BV 的下载：杀掉 milkydl 进程。磁盘上只清理本次任务**新建**的目录，
 * 派发前就存在的副本（修复、续传）一个字节都不动。
 * 若该 BV 没有在跑的进程（还在渲染层队列里等待或已暂停），什么都不删。
 */
export async function cancelDownload(bvid: string): Promise<void> {
  const entry = [...activeDownloads.entries()].find(([, item]) => item.bvid === bvid)
  if (!entry) return
  const [id, record] = entry
  cancelRequested.add(record.child)
  record.child.kill()
  await record.exited
  activeDownloads.delete(id)
  await cleanupIncompleteArchive(record.dataRoot, bvid, record.preexistingDirs)
}

/** 取消全部下载（退出窗口时选「取消下载并退出」）。 */
export async function cancelAllActiveDownloads(): Promise<void> {
  const active = [...activeDownloads.values()]
  const bulk = [...bulkDownloads.values()]
  const all: TrackedProcess[] = [...active, ...bulk]
  for (const record of all) {
    cancelRequested.add(record.child)
    record.child.kill()
  }
  await Promise.all(all.map((record) => record.exited))
  activeDownloads.clear()
  bulkDownloads.clear()
  for (const record of active) {
    await cleanupIncompleteArchive(record.dataRoot, record.bvid, record.preexistingDirs)
  }
}

/**
 * 暂停一个下载：杀进程但保留半成品与断点，槽位立即让给下一个任务。
 * 继续时重新下载同一 BV，milkydl 会从 tmp/resume 断点续传。
 */
export async function pauseDownload(bvid: string): Promise<void> {
  const entry = [...activeDownloads.entries()].find(([, item]) => item.bvid === bvid)
  if (!entry) return
  const [id, record] = entry
  cancelRequested.add(record.child)
  record.child.kill()
  await record.exited
  activeDownloads.delete(id)
}

/**
 * 删除某个 BV 未完成的归档目录和断点续传中间态。
 * 派发前已存在的目录（keepDirs，即修复/续传）一律跳过；所有分 P 的 mp4 都已在的也不删。
 */
async function cleanupIncompleteArchive(dataRoot: string, bvid: string, keepDirs: Set<string>): Promise<void> {
  const { promises: fsp } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const libraryRoot = join(dataRoot, 'library')
  const resumeRoot = join(dataRoot, 'tmp', 'resume')
  const favorites = await fsp.readdir(libraryRoot, { withFileTypes: true }).catch(() => [])
  for (const favorite of favorites) {
    if (!favorite.isDirectory()) continue
    const videoDir = join(libraryRoot, favorite.name, bvid)
    if (keepDirs.has(videoDir)) continue
    const stat = await fsp.stat(videoDir).catch(() => null)
    if (!stat?.isDirectory()) continue
    const videoJson = await fsp
      .readFile(join(videoDir, 'video.json'), 'utf-8')
      .then((raw) => JSON.parse(raw) as { pages?: Array<{ number?: number }> })
      .catch(() => null)
    const numbers = new Set<number>()
    for (const page of videoJson?.pages ?? []) numbers.add(Number(page?.number ?? 1) || 1)
    const files = await fsp.readdir(videoDir).catch((): string[] => [])
    for (const file of files) {
      const m = /^p(\d+)\.mp4$/.exec(file)
      if (m) numbers.add(Number(m[1]))
    }
    if (numbers.size === 0) numbers.add(1)
    const hasMp4 = files.some((file) => /^p\d+\.mp4$/.test(file))
    // 只有 video.json 已落盘且声明的分 P 全在才算完成（取消不删）。
    // 下载过程中不写 video.json（分 P 全部结束后才写），所以多 P 视频下到
    // 一半就取消时，这里一定判不完整，残留目录与断点会被真正删掉。
    const complete =
      videoJson !== null && hasMp4 && [...numbers].every((n) => files.includes(`p${n}.mp4`))
    if (complete) continue
    // 断点续传目录按 sha256(最终路径|role) 前 32 位命名，逐一清掉
    for (const n of numbers) {
      for (const role of ['video', 'audio', 'stream']) {
        const key = createHash('sha256')
          .update(`${join(videoDir, `p${n}.mp4`)}|${role}`)
          .digest('hex')
          .slice(0, 32)
        await fsp.rm(join(resumeRoot, key), { recursive: true, force: true }).catch(() => {})
      }
    }
    await fsp.rm(videoDir, { recursive: true, force: true }).catch(() => {})
  }
}

/** 读取登录态：让 milkydl 解密 state.bin 后只返回 loggedIn。 */
export async function readLoginState(): Promise<{ loggedIn: boolean; statePath: string }> {
  const statePath = authStatePath()
  let loggedIn = false
  await runMilkydl(['auth-status'], (event) => {
    if (event.type === 'auth_status') loggedIn = event.loggedIn === true
  })
  return { loggedIn, statePath }
}

type EventSink = (event: MilkydlEvent) => void

let loginChild: ChildProcess | null = null

/**
 * 登录会话：启动 milkydl login --json，事件转给渲染层。
 * 同一时刻只允许一个登录会话（新会话会终止旧的）。
 */
export function startLogin(onEvent: EventSink): Promise<void> {
  loginChild?.kill()
  const child = spawn(
    milkydlBinary(),
    ['--data-root', readOnlyDataRoot(), '--state-root', authRoot(), '--json', 'login'],
    { windowsHide: true }
  )
  loginChild = child
  let buffer = ''
  let stderrTail = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      try {
        onEvent(JSON.parse(line) as MilkydlEvent)
      } catch {
        // 忽略非 JSON 行
      }
    }
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000)
  })
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      if (loginChild === child) loginChild = null
      if (code === 0) resolve()
      else reject(new Error(`登录进程退出码 ${code}${stderrTail ? `：${stderrTail.trim().split('\n').slice(-3).join(' / ')}` : ''}`))
    })
  })
}

/** 取消进行中的登录会话 */
export function cancelLogin(): void {
  loginChild?.kill()
  loginChild = null
}

/** 下载命令的公共参数：并发数来自设置页（分块并发）。 */
function downloadArgs(args: string[]): { argv: string[]; logged: string[] } {
  const settings = getSettings()
  const argv = [
    '--data-root', requiredWriteTarget(),
    '--state-root', authRoot(),
    '--concurrency', String(settings.concurrency),
    '--json', '--ffmpeg', ffmpegBinary(),
    ...args
  ]
  return { argv, logged: args }
}

/**
 * 列出该 BV 在写入目标下已经存在的归档目录（library/<收藏夹>/<BV>）：取消时这些都不能删。
 */
function listVideoDirs(dataRoot: string, bvid: string): Set<string> {
  const libraryRoot = join(dataRoot, 'library')
  const dirs = new Set<string>()
  try {
    for (const favorite of readdirSync(libraryRoot, { withFileTypes: true })) {
      if (!favorite.isDirectory()) continue
      const dir = join(libraryRoot, favorite.name, bvid)
      if (existsSync(dir)) dirs.add(dir)
    }
  } catch {
    // library 还不存在：没有任何预存副本
  }
  return dirs
}

function hasMp4(dir: string): boolean {
  try {
    return readdirSync(dir).some((file) => /^p\d+\.mp4$/.test(file))
  } catch {
    return false
  }
}

/** 已有 mp4 却读不到合法 download.json 的目录无法逐页核对，必须 --force 整段重下（每页仍原子覆盖）。 */
function needsForceRepair(dirs: Set<string>): boolean {
  for (const dir of dirs) {
    if (!hasMp4(dir)) continue
    try {
      const ledger = JSON.parse(readFileSync(join(dir, 'download.json'), 'utf-8')) as { kind?: string }
      if (ledger.kind === 'download') continue
    } catch {
      // 读不到账本：按无法核对处理
    }
    return true
  }
  return false
}

/**
 * 下载指定 BV：事件流转给渲染层。
 * quality 锁定视频档位（80=1080P / 64=720P）；传 fav 时写入该收藏夹。
 */
export async function downloadVideo(
  bvid: string,
  quality: DownloadQuality,
  onEvent: EventSink,
  fav?: number
): Promise<void> {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) {
    throw new Error(`BV 号格式不对：${bvid}`)
  }
  const qn = quality === 64 ? 64 : 80
  const dataRoot = requiredWriteTarget()
  const preexistingDirs = listVideoDirs(dataRoot, bvid)
  // 最低档放宽到 720P：视频源最高不足 1080P 时由 milkydl 选可得的最佳档位（界面归档前已确认）
  const args = ['video', bvid, '--quality', String(qn), '--min-quality', '64']
  if (fav !== undefined) args.push('--fav', String(fav))
  // 修复/补归档不预删本地副本：milkydl 逐页核对账本，好页保留、坏页下到工作区后原子覆盖
  if (needsForceRepair(preexistingDirs)) args.push('--force')
  const { argv, logged } = downloadArgs(args)
  await spawnMilkydl(argv, logged, onEvent, { kind: 'video', bvid, dataRoot, preexistingDirs })
}

/** 只读扫描某个收藏夹的云端列表；full 或 since 二选一。 */
export async function scanFavoriteList(
  fid: number,
  since: string | null,
  full: boolean,
  onEvent: EventSink
): Promise<void> {
  const args = ['fav', String(fid), '--list']
  if (full) args.push('--full')
  else if (since) args.push('--since', since)
  await runMilkydl(args, onEvent)
}

/** 只读探测某 BV 的分 P/画质/估算大小，不下载。 */
export async function probeVideo(bvid: string): Promise<ProbeResult> {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) {
    throw new Error(`BV 号格式不对：${bvid}`)
  }
  const tracks: ProbeTrack[] = []
  const errors: Array<{ page: number; message: string }> = []
  let pages = 0
  let totalBytes = 0
  let exact = false

  await runMilkydl(['probe', bvid], (event) => {
    switch (event.type) {
      case 'probe_video':
        pages = Number(event.pages ?? 0)
        break
      case 'probe_track':
        tracks.push({
          page: Number(event.page ?? 0),
          kind: String(event.kind ?? ''),
          quality: Number(event.quality ?? 0),
          qualityName: String(event.qualityName ?? ''),
          codec: String(event.codec ?? ''),
          bandwidth: Number(event.bandwidth ?? 0),
          sizeBytes: Number(event.sizeBytes ?? 0),
          estimated: Boolean(event.estimated),
          width: event.width === null ? null : Number(event.width ?? 0),
          height: event.height === null ? null : Number(event.height ?? 0),
          frameRate: event.frameRate === null ? null : String(event.frameRate ?? '')
        })
        break
      case 'probe_totals':
        totalBytes = Number(event.totalBytes ?? 0)
        exact = Boolean(event.exact)
        break
      case 'probe_error':
        errors.push({ page: Number(event.page ?? 0), message: String(event.message ?? '探测失败') })
        break
    }
  })

  return { bvid, pages, tracks, totalBytes, exact, errors }
}

/** 扫描本人自建收藏夹：返回 {fid, title, mediaCount} 列表 */
export interface ScannedFavorite {
  fid: number
  title: string
  mediaCount: number
}

export async function scanFavorites(): Promise<ScannedFavorite[]> {
  const child = spawn(
    milkydlBinary(),
    ['--data-root', readOnlyDataRoot(), '--state-root', authRoot(), '--json', 'favorites'],
    { windowsHide: true }
  )
  let buffer = ''
  let stderrTail = ''
  let favoritesResult: ScannedFavorite[] = []
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      try {
        const event = JSON.parse(line) as MilkydlEvent
        if (event.type === 'favorite_list') {
          favoritesResult = (event.favorites as ScannedFavorite[] | undefined) ?? []
        }
      } catch {
        // 忽略非 JSON 行
      }
    }
  })
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000)
  })
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(favoritesResult)
      else reject(new Error(`扫描失败（退出码 ${code}）${stderrTail ? `：${stderrTail.trim().split('\n').slice(-2).join(' / ')}` : ''}`))
    })
  })
}

/** 按夹同步：增量下载该收藏夹缺失/不完整的视频 */
export async function syncFavorite(fid: number, quality: DownloadQuality, onEvent: EventSink): Promise<void> {
  const qn = quality === 64 ? 64 : 80
  const { argv, logged } = downloadArgs(['fav', String(fid), '--quality', String(qn), '--min-quality', '64'])
  await spawnMilkydl(argv, logged, onEvent, { kind: 'bulk' })
}
