import { app, session } from 'electron'
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CacheStats } from '../shared/types'

/**
 * 可再生缓存的统一根：`%LOCALAPPDATA%\milkypuffie\cache`（见 docs/packaging.md §2/§7）。
 * Roaming 只放 settings/auth；缓存与日志放 Local，避免漫游被撑大。
 * 异常环境没有 LOCALAPPDATA 时退回 userData\cache，保证仍能运行。
 */
export function cacheRoot(): string {
  const local = process.env.LOCALAPPDATA
  return local ? join(local, 'milkypuffie', 'cache') : join(app.getPath('userData'), 'cache')
}

export function logDir(): string {
  return join(cacheRoot(), 'logs')
}

/** userData 下可能残留的 Chromium 缓存目录：sessionData 位于 Local，这些不再被读写 */
const LEGACY_CHROMIUM_CACHE_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'ShaderCache', 'GrShaderCache']

/**
 * 若 cloud-cache / logs 位于 userData 且 Local 缓存根下对应目录缺失，启动时迁移一次；
 * userData 下残留的 Chromium 缓存目录也顺手删掉（可再生的网页缓存）。
 * cloud-cache/logs 搬不动就留在原地，新目录会在首次写入时重建（封面会重新下载）。
 */
export function migrateDerivedDirs(): void {
  const legacyRoot = app.getPath('userData')
  const targetRoot = cacheRoot()
  for (const name of ['cloud-cache', 'logs']) {
    const from = join(legacyRoot, name)
    const to = join(targetRoot, name)
    if (!existsSync(from) || existsSync(to)) continue
    try {
      mkdirSync(targetRoot, { recursive: true })
      renameSync(from, to)
    } catch {
      // 跨卷或目标被占用：先完整复制到同目录临时路径再原子改名，失败不留半成品
      const temp = `${to}.${process.pid}.tmp`
      try {
        cpSync(from, temp, { recursive: true })
        renameSync(temp, to)
      } catch {
        try {
          rmSync(temp, { recursive: true, force: true })
        } catch {
          // 临时目录也删不掉时只能保留旧目录，下次启动重试
        }
        continue
      }
      try {
        rmSync(from, { recursive: true, force: true })
      } catch {
        // 旧目录删不掉：新目录已就绪，后续只认新路径
      }
    }
  }
  for (const name of LEGACY_CHROMIUM_CACHE_DIRS) {
    try {
      rmSync(join(legacyRoot, name), { recursive: true, force: true })
    } catch {
      // 只清可再生的网页缓存，删不掉不影响启动
    }
  }
}

const MAX_LOG_BYTES = 20 * 1024 * 1024
const RETENTION_DAYS = 7
/** 进程内按日志文件记录已写字节，避免每行 stat；换天后文件路径变化自然重置 */
const logSizes = new Map<string, number>()
let prunedDay = ''

function dayStamp(date = new Date()): string {
  return date.toISOString().slice(0, 10).replace(/-/g, '')
}

/** 启动时一次 + 每天首次写日志前一次：删除超过 7 天的 milkydl-YYYYMMDD.log。 */
export function ensureLogsFresh(dir = logDir()): void {
  const day = dayStamp()
  if (day === prunedDay) return
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  prunedDay = day
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 3600 * 1000
  for (const name of names) {
    const m = /^milkydl-(\d{4})(\d{2})(\d{2})\.log$/.exec(name)
    if (!m) continue
    const stamp = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    if (stamp >= cutoff) continue
    try {
      rmSync(join(dir, name))
    } catch {
      // 被占用时下次再清
    }
  }
}

/** 单日日志上限 20 MB：超限当天不再写（返回 false 由调用方跳过本条）。 */
export function reserveLogBytes(file: string, bytes: number): boolean {
  let size = logSizes.get(file)
  if (size === undefined) {
    try {
      size = statSync(file).size
    } catch {
      size = 0
    }
    logSizes.set(file, size)
  }
  if (size + bytes > MAX_LOG_BYTES) return false
  logSizes.set(file, size + bytes)
  return true
}

export function resetLogSizes(): void {
  logSizes.clear()
}

/** 正在写日志的进程数：清理缓存时若仍有写入者，先不删当天日志文件 */
let openLogWriters = 0
export function beginLogWriter(): void {
  openLogWriters += 1
}
export function endLogWriter(): void {
  if (openLogWriters > 0) openLogWriters -= 1
}
export function hasOpenLogWriters(): boolean {
  return openLogWriters > 0
}

const WORK_STALE_MS = 5 * 60 * 1000
const RESUME_TTL_MS = 7 * 24 * 3600 * 1000

/**
 * 空闲清理（docs/packaging.md §7.1/§7.2）：只在没有任何下载进程时调用。
 * work 目录进程结束即弃，保留 5 分钟门槛避开「暂停后立刻继续」的新目录；
 * resume 是断点数据，按 7 天 TTL。
 * young = 仍然太新（<5 分钟）而没删的 work 条目数，调用方据此稍后重试。
 */
export interface TmpCleanupResult {
  removed: number
  young: number
  /** 已过期但删除失败（被占用/权限）的条目数，调用方有限次重试 */
  failed: number
}

export async function cleanupTmpDirs(
  roots: string[],
  shouldStop?: () => boolean
): Promise<TmpCleanupResult> {
  let removed = 0
  let young = 0
  let failed = 0
  for (const root of roots) {
    if (!root) continue
    if (shouldStop?.()) break
    const work = await removeStaleEntries(join(root, 'tmp', 'work'), WORK_STALE_MS, shouldStop)
    removed += work.removed
    young += work.young
    failed += work.failed
    if (shouldStop?.()) continue
    const resume = await removeStaleEntries(join(root, 'tmp', 'resume'), RESUME_TTL_MS, shouldStop)
    removed += resume.removed
    failed += resume.failed
  }
  return { removed, young, failed }
}

async function removeStaleEntries(
  dir: string,
  maxAgeMs: number,
  shouldStop?: () => boolean
): Promise<{ removed: number; young: number; failed: number }> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const now = Date.now()
  let removed = 0
  let young = 0
  let failed = 0
  for (const entry of entries) {
    if (shouldStop?.()) break
    const path = join(dir, entry.name)
    const stat = await fs.lstat(path).catch(() => null)
    if (!stat) continue
    if (now - stat.mtimeMs < maxAgeMs) {
      young += 1
      continue
    }
    if (shouldStop?.()) break
    const ok = await fs.rm(path, { recursive: true, force: true }).then(() => true).catch(() => false)
    if (ok) removed += 1
    else failed += 1
  }
  return { removed, young, failed }
}

async function dirBytes(dir: string): Promise<number> {
  let total = 0
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()!
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const path = join(current, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        stack.push(path)
      } else if (entry.isFile()) {
        total += await fs.stat(path).then((stat) => stat.size).catch(() => 0)
      }
    }
  }
  return total
}

/** 网页缓存统计口径 = 清理缓存实际会删的目录（与 clearCaches 保持一致），不含偏好/存储 */
const SESSION_CACHE_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'ShaderCache', 'GrShaderCache']

export async function cacheStats(): Promise<CacheStats> {
  const sessionDir = app.getPath('sessionData')
  const [sessionParts, cloudBytes, logBytes] = await Promise.all([
    Promise.all(SESSION_CACHE_DIRS.map((name) => dirBytes(join(sessionDir, name)))),
    dirBytes(join(cacheRoot(), 'cloud-cache')),
    dirBytes(logDir())
  ])
  const sessionBytes = sessionParts.reduce((sum, bytes) => sum + bytes, 0)
  return { sessionBytes, cloudBytes, logBytes, totalBytes: sessionBytes + cloudBytes + logBytes }
}

/**
 * 设置页「清理缓存」：Chromium 网页缓存 + 诊断日志。
 * 云端索引与封面不在这里删：它们由扫描后的 GC 自动收敛，立刻清空会让列表与封面失效。
 * 有下载/只读命令正在写日志时先跳过日志：删掉打开中的文件会让后续写入落进已删除句柄。
 * 正在被 Chromium 占用的文件可能删不掉，重启后彻底释放。
 */
export async function clearCaches(canClearLogs: () => boolean = () => true): Promise<CacheStats> {
  const ses = session.defaultSession
  await ses.clearCache().catch(() => {})
  await ses.clearCodeCaches({}).catch(() => {})
  const sessionDir = app.getPath('sessionData')
  for (const name of SESSION_CACHE_DIRS) {
    await fs.rm(join(sessionDir, name), { recursive: true, force: true }).catch(() => {})
  }
  if (canClearLogs() && !hasOpenLogWriters()) {
    const logs = logDir()
    const names = await fs.readdir(logs).catch(() => [])
    for (const name of names) {
      await fs.rm(join(logs, name), { recursive: true, force: true }).catch(() => {})
    }
    resetLogSizes()
  }
  return cacheStats()
}