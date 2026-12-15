import { app, dialog, BrowserWindow, shell } from 'electron'
import { createHash } from 'node:crypto'
import { promises as fs, readFileSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { join, normalize, relative, resolve, sep } from 'node:path'
import type {
  AppSettings,
  DataRootInfo,
  DeleteVideoEntry,
  DownloadConcurrency,
  DownloadQuality,
  FavoriteFolder,
  LibraryIndex,
  PlayPageEntry,
  RootInfo,
  VideoEntry
} from '../shared/types'

const DEFAULT_DOWNLOAD_QUALITY: DownloadQuality = 80
const DEFAULT_CONCURRENCY: DownloadConcurrency = 12

/** docs/data.md v1.0 */
interface VideoJson {
  schemaVersion?: number
  kind?: string
  bvid?: string
  title?: string
  description?: string
  publishedAt?: string | null
  createdAt?: string | null
  durationSeconds?: number
  owner?: { mid?: number | null; name?: string; avatarUrl?: string | null }
  pages?: Array<{
    cid?: number | null
    number?: number
    title?: string
    durationSeconds?: number
    width?: number
    height?: number
  }>
  tags?: string[]
  stats?: {
    view?: number
    danmaku?: number
    reply?: number
    favorite?: number
    coin?: number
    share?: number
    like?: number
  } | null
  cover?: { file?: string | null; sourceUrl?: string | null; isPlaceholder?: boolean }
  favoritedAt?: string | null
  archivedAt?: string | null
}

interface FavoriteJson {
  fid?: number
  title?: string
}

interface StatusJson {
  state?: string
  message?: string
}

interface DownloadJson {
  pages?: Record<
    string,
    { videoStream?: { qualityName?: string } | null; audioStream?: { qualityName?: string } | null; sizeBytes?: number | null }
  >
}

interface FolderInfo {
  fid: number
  name: string
}

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function normalizeQuality(value: unknown): DownloadQuality {
  return value === 64 ? 64 : DEFAULT_DOWNLOAD_QUALITY
}

function normalizeOverrides(value: unknown): Record<string, DownloadQuality> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const overrides: Record<string, DownloadQuality> = {}
  for (const [bvid, quality] of Object.entries(value)) {
    if (/^BV[0-9A-Za-z]{10}$/.test(bvid) && (quality === 80 || quality === 64)) overrides[bvid] = quality
  }
  return overrides
}

function normalizeConcurrency(value: unknown): DownloadConcurrency {
  return value === 4 || value === 8 || value === 16 ? value : DEFAULT_CONCURRENCY
}

function normalizeRootPath(root: string): string {
  const trimmed = root.trim()
  return trimmed ? resolve(trimmed) : ''
}

function normalizeRoots(raw: Partial<AppSettings> & { dataRoot?: string }): string[] {
  const roots = Array.isArray(raw.dataRoots)
    ? raw.dataRoots
        .filter((root): root is string => typeof root === 'string' && root.trim().length > 0)
        .map(normalizeRootPath)
        .filter((root) => root.length > 0)
    : []
  const legacy = typeof raw.dataRoot === 'string' ? normalizeRootPath(raw.dataRoot) : ''
  const fallback = normalizeRootPath(raw.writeTarget || legacy)
  const ordered = fallback && !roots.includes(fallback) ? [fallback, ...roots] : roots
  const seen = new Set<string>()
  return ordered.filter((root) => {
    const key = root.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function normalizeSettings(raw: Partial<AppSettings> & { dataRoot?: string }): AppSettings {
  const dataRoots = normalizeRoots(raw)
  const candidate = raw.writeTarget || raw.dataRoot
  const writeTarget = candidate && dataRoots.includes(candidate) ? candidate : (dataRoots[0] ?? '')
  return {
    dataRoots,
    writeTarget,
    downloadQuality: normalizeQuality(raw.downloadQuality),
    manualVideoQuality: raw.manualVideoQuality === true,
    qualityOverrides: normalizeOverrides(raw.qualityOverrides),
    trashDelete: raw.trashDelete !== false,
    concurrency: normalizeConcurrency(raw.concurrency)
  }
}

export function getSettings(): AppSettings {
  return normalizeSettings(readSettingsSync())
}

function readSettingsSync(): Partial<AppSettings> {
  try {
    return JSON.parse(readFileSync(settingsFile(), 'utf-8')) as Partial<AppSettings>
  } catch {
    return {}
  }
}

async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  const normalized = normalizeSettings(settings)
  await fs.mkdir(app.getPath('userData'), { recursive: true })
  await fs.writeFile(settingsFile(), JSON.stringify(normalized, null, 2), 'utf-8')
  return normalized
}

export async function setWriteTarget(root: string): Promise<AppSettings> {
  const target = normalizeRootPath(root)
  if (!target) throw new Error('写入目标不能为空')
  const current = getSettings()
  const dataRoots = current.dataRoots.includes(target) ? current.dataRoots : [...current.dataRoots, target]
  const settings = await saveSettings({ ...current, writeTarget: target, dataRoots })
  await fs.mkdir(join(target, 'library'), { recursive: true })
  return settings
}

/** 兼容旧 IPC 名称；语义是切换唯一写入目标，不是读取主目录。 */
export const setDataRoot = setWriteTarget

/** 统计一个 data_root 下 library 里的 BV 目录数。 */
async function countRootVideos(root: string): Promise<number> {
  const libraryRoot = join(root, 'library')
  let favorites: Dirent[]
  try {
    favorites = await fs.readdir(libraryRoot, { withFileTypes: true })
  } catch {
    return 0
  }
  let count = 0
  for (const favorite of favorites) {
    if (!favorite.isDirectory()) continue
    const bvDirs = await fs.readdir(join(libraryRoot, favorite.name), { withFileTypes: true }).catch(() => [])
    count += bvDirs.filter((entry) => entry.isDirectory() && /^BV[0-9A-Za-z]{10}$/.test(entry.name)).length
  }
  return count
}

export async function dataRootStats(): Promise<DataRootInfo[]> {
  const settings = getSettings()
  const stats = await Promise.all(
    settings.dataRoots.map(async (path) => {
      const videoCount = await countRootVideos(path)
      return {
        path,
        writeTarget: path === settings.writeTarget,
        videoCount,
        empty: videoCount === 0
      }
    })
  )
  return stats
}

/** 删除一个空 data_root；有视频或包含其他已登记目录时拒绝。允许删到最后一个（空列表合法）。 */
export async function deleteDataRoot(root: string): Promise<AppSettings> {
  const current = getSettings()
  if (!current.dataRoots.includes(root)) throw new Error('目录不在数据目录列表中')
  const guard = root.endsWith('\\') || root.endsWith('/') ? root : `${root}\\`
  if (current.dataRoots.some((other) => other !== root && other.startsWith(guard))) {
    throw new Error('该目录包含其他已登记的数据目录，不能删除')
  }
  if ((await countRootVideos(root)) > 0) throw new Error('目录里还有视频，不能删除')
  const remaining = current.dataRoots.filter((item) => item !== root)
  const settings = await saveSettings({
    ...current,
    writeTarget: current.writeTarget === root ? (remaining[0] ?? '') : current.writeTarget,
    dataRoots: remaining
  })
  await fs.rm(root, { recursive: true, force: true })
  return settings
}

export async function setDownloadQuality(quality: DownloadQuality): Promise<AppSettings> {
  const current = getSettings()
  return saveSettings({ ...current, downloadQuality: normalizeQuality(quality) })
}

export async function setManualVideoQuality(enabled: boolean): Promise<AppSettings> {
  const current = getSettings()
  return saveSettings({ ...current, manualVideoQuality: enabled === true })
}

export async function setTrashDelete(enabled: boolean): Promise<AppSettings> {
  const current = getSettings()
  return saveSettings({ ...current, trashDelete: enabled !== false })
}

export async function setConcurrency(value: DownloadConcurrency): Promise<AppSettings> {
  const current = getSettings()
  return saveSettings({ ...current, concurrency: normalizeConcurrency(value) })
}

/**
 * 批量删除已归档视频：按 rootId + relDir 定位 library 下的 BV 目录，
 * 逐个校验路径仍在 library 内后删除（trashDelete=true 走回收站）。
 * 删除前重新校验路径归属，防止渲染层传来的路径越界。
 */
export async function deleteVideos(entries: DeleteVideoEntry[]): Promise<number> {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('没有勾选要删除的视频')
  const roots = libraryRoots()
  const seen = new Set<string>()
  let deleted = 0
  const trash = getSettings().trashDelete
  for (const entry of entries) {
    const libraryRoot = roots.get(entry.rootId)
    if (!libraryRoot) throw new Error(`视频所属数据目录不存在：${entry.rootId}`)
    const rel = normalize(entry.relDir).split(sep).join('/')
    const target = resolve(libraryRoot, rel)
    const guard = libraryRoot.endsWith(sep) ? libraryRoot : libraryRoot + sep
    // 越界防护：目标必须是 library 下的 BV 目录
    if (target === libraryRoot || !(target + sep).startsWith(guard)) {
      throw new Error(`路径越界，拒绝删除：${entry.relDir}`)
    }
    if (!/^BV[0-9A-Za-z]{10}$/.test(target.split(sep).pop() ?? '')) {
      throw new Error(`不是视频目录，拒绝删除：${entry.relDir}`)
    }
    const key = `${entry.rootId}/${rel}`
    if (seen.has(key)) continue
    seen.add(key)
    if (trash) {
      // 必须等回收站移动完成再返回：否则前端紧随的重扫仍会看到目录，损坏计数不消失
      try {
        await shell.trashItem(target)
      } catch (error) {
        throw new Error(`移入回收站失败：${target}（${error instanceof Error ? error.message : String(error)}）`)
      }
    } else {
      await fs.rm(target, { recursive: true, force: false })
    }
    deleted += 1
  }
  return deleted
}

export async function setQualityOverride(
  bvid: string,
  quality: DownloadQuality | null
): Promise<AppSettings> {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) throw new Error(`BV 号格式不对：${bvid}`)
  const current = getSettings()
  const overrides = { ...current.qualityOverrides }
  if (quality === null) delete overrides[bvid]
  else overrides[bvid] = normalizeQuality(quality)
  return saveSettings({ ...current, qualityOverrides: overrides })
}

export async function pickDataRoot(win: BrowserWindow | null): Promise<AppSettings | null> {
  const options: Electron.OpenDialogOptions = {
    title: '选择 milkypuffie_data 目录',
    properties: ['openDirectory', 'createDirectory']
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  const picked = result.filePaths[0]
  if (result.canceled || !picked) return null
  return setDataRoot(picked)
}

/** 选择一个父目录，在其中新建 milkypuffie_data；不把选中的父目录直接当数据目录。 */
export async function pickNewDataRoot(win: BrowserWindow | null): Promise<AppSettings | null> {
  const options: Electron.OpenDialogOptions = {
    title: '选择新数据目录的创建位置（将在其中创建 milkypuffie_data）',
    properties: ['openDirectory', 'createDirectory']
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  const picked = result.filePaths[0]
  if (result.canceled || !picked) return null
  const root = join(picked, 'milkypuffie_data')
  if (await exists(root)) throw new Error('该位置已经存在 milkypuffie_data，请改用「选定已有目录」')
  await fs.mkdir(join(root, 'library'), { recursive: true })
  return setDataRoot(root)
}

/** 选择一个已有的 milkypuffie_data 目录加入列表并设为写入目标。 */
export async function pickExistingDataRoot(win: BrowserWindow | null): Promise<AppSettings | null> {
  const options: Electron.OpenDialogOptions = {
    title: '选择已有的 milkypuffie_data 目录',
    properties: ['openDirectory']
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  const picked = result.filePaths[0]
  if (result.canceled || !picked) return null
  if (!(await exists(join(picked, 'library')))) {
    throw new Error('选中的目录没有 library，不是 milkypuffie_data 目录')
  }
  return setDataRoot(picked)
}

async function movePath(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await fs.cp(from, to, { recursive: true, errorOnExist: true, force: false })
    await fs.rm(from, { recursive: true, force: true })
  }
}

/**
 * 把一个 data_root 的 library 视频一对一迁到另一个 data_root。
 * 先预检目标里的同 BV 冲突，冲突时整个操作不移动任何文件。
 */
export async function migrateDataRoot(from: string, to: string): Promise<AppSettings> {
  const current = getSettings()
  if (from === to) throw new Error('迁移源和目标不能相同')
  if (!current.dataRoots.includes(from) || !current.dataRoots.includes(to)) {
    throw new Error('迁移目录不在数据目录列表中')
  }
  const sourceLibrary = join(from, 'library')
  const targetLibrary = join(to, 'library')
  const favoriteEntries = await fs.readdir(sourceLibrary, { withFileTypes: true }).catch(() => [])
  const favorites = favoriteEntries.filter((entry) => entry.isDirectory())

  // 目标目录里任何收藏夹下的同 BV 都算冲突，避免迁移后产生跨目录重复副本。
  const targetBvs = new Set<string>()
  for (const favorite of favoriteEntries.filter((entry) => entry.isDirectory())) {
    const entries = await fs.readdir(join(targetLibrary, favorite.name), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.isDirectory() && /^BV[0-9A-Za-z]{10}$/.test(entry.name)) targetBvs.add(entry.name)
    }
  }
  for (const favorite of favorites) {
    const sourceFavorite = join(sourceLibrary, favorite.name)
    const sourceBvs = (await fs.readdir(sourceFavorite, { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isDirectory() && /^BV[0-9A-Za-z]{10}$/.test(entry.name))
    const conflicts = sourceBvs.filter((entry) => targetBvs.has(entry.name))
    if (conflicts.length > 0) {
      throw new Error(`目标目录已有 ${conflicts.length} 个同 BV 视频，请先处理：${conflicts[0]!.name}`)
    }
  }

  await fs.mkdir(targetLibrary, { recursive: true })
  for (const favorite of favorites) {
    const sourceFavorite = join(sourceLibrary, favorite.name)
    const targetFavorite = join(targetLibrary, favorite.name)
    await fs.mkdir(targetFavorite, { recursive: true })
    const bvs = (await fs.readdir(sourceFavorite, { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isDirectory() && /^BV[0-9A-Za-z]{10}$/.test(entry.name))
    for (const bv of bvs) {
      await movePath(join(sourceFavorite, bv.name), join(targetFavorite, bv.name))
    }
    const sourceFavoriteJson = join(sourceFavorite, 'favorite.json')
    const targetFavoriteJson = join(targetFavorite, 'favorite.json')
    if (await exists(sourceFavoriteJson)) {
      if (!(await exists(targetFavoriteJson))) await movePath(sourceFavoriteJson, targetFavoriteJson)
      else await fs.rm(sourceFavoriteJson, { force: true })
    }
    await fs.rmdir(sourceFavorite).catch(() => {})
  }

  // 登录态固定在 userData/auth/state.bin，不随 data_root 迁移。
  const writeTarget = current.writeTarget === from ? to : current.writeTarget
  return saveSettings({ ...current, writeTarget })
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(path, 'utf-8')) as T
  } catch {
    return null
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

/** 目录下 p*.mp4 总字节数 */
async function dirSize(dir: string): Promise<number | null> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    let total = 0
    for (const e of entries) {
      if (e.isFile() && /^p\d+\.mp4$/.test(e.name)) {
        total += (await fs.stat(join(dir, e.name))).size
      }
    }
    return total
  } catch {
    return null
  }
}

function parseFavDirName(dirName: string): FolderInfo | null {
  // 重点-<name>-<fid>
  const m = /^重点-(.+)-(\d+)$/.exec(dirName)
  const name = m?.[1]
  const fid = m?.[2]
  if (!name || !fid) return null
  return { fid: Number(fid), name }
}

/** ISO 8601 → Unix 秒（供排序与格式化；非法返回 0） */
function isoToUnix(iso: string | null | undefined): number {
  if (!iso) return 0
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

/** 快速完整性校验（唯一规则）：返回损坏原因；完好返回 null。
 * 规则：video.json 缺失/不匹配、声明的分 P 缺文件、mp4 为空或大小与 download.json 账本不符。 */
async function videoDirDamage(dir: string): Promise<string | null> {
  const videoJson = await readJson<VideoJson>(join(dir, 'video.json'))
  if (!videoJson) return '缺少 video.json（下载未完成）'
  if (videoJson.kind !== 'video' || videoJson.schemaVersion !== 1) {
    return 'video.json 损坏（kind/schemaVersion 不匹配）'
  }
  const download = await readJson<DownloadJson>(join(dir, 'download.json'))
  const expected = [...new Set((videoJson.pages ?? []).map((p) => p.number ?? 1))]
  const files = (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((e) => e.isFile() && /^p\d+\.mp4$/.test(e.name))
    .map((e) => e.name)
  const numbers = files.map((f) => Number(/^p(\d+)\.mp4$/.exec(f)?.[1])).sort((a, b) => a - b)
  const missing = expected.filter((n) => !numbers.includes(n))
  const issues: string[] = []
  for (const n of numbers) {
    const size = await fs.stat(join(dir, `p${n}.mp4`)).then((s) => s.size).catch(() => 0)
    const record = download?.pages?.[String(n)]
    if (size === 0) issues.push(`P${n} 文件为空`)
    else if (record?.sizeBytes != null && record.sizeBytes > 0 && record.sizeBytes !== size) {
      issues.push(`P${n} 大小不符（记录 ${record.sizeBytes}，实际 ${size}）`)
    }
  }
  const parts: string[] = []
  if (missing.length > 0) parts.push(`缺少 P${missing.join('、P')}`)
  if (issues.length > 0) parts.push(issues.join('；'))
  return parts.length > 0 ? parts.join('；') : null
}

/**
 * 「清除损坏」：按 BV 找出所有数据目录里的损坏副本，按设置里的删除方式移除
 * （默认进系统回收站，可反悔）。与扫描使用同一套快速校验规则；删除前校验目名与越界。
 */
export async function discardDamagedCopies(bvid: string): Promise<number> {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) throw new Error(`BV 号格式不对：${bvid}`)
  const trash = getSettings().trashDelete
  let deleted = 0
  for (const root of getSettings().dataRoots) {
    const libraryRoot = join(root, 'library')
    const favorites = await fs.readdir(libraryRoot, { withFileTypes: true }).catch(() => [])
    for (const favorite of favorites) {
      if (!favorite.isDirectory()) continue
      const dir = join(libraryRoot, favorite.name, bvid)
      const stat = await fs.stat(dir).catch(() => null)
      if (!stat?.isDirectory()) continue
      if ((await videoDirDamage(dir)) === null) continue
      if (trash) {
        await shell.trashItem(dir)
      } else {
        await fs.rm(dir, { recursive: true, force: true })
      }
      deleted += 1
    }
  }
  return deleted
}

async function scanVideo(
  libraryRoot: string,
  rootId: string,
  favDir: string,
  bvid: string,
  problems: string[]
): Promise<VideoEntry> {
  const dir = join(favDir, bvid)
  // 相对 library 的完整目录（含收藏夹目录），损坏占位条目也要有
  const relDir = relative(libraryRoot, dir).split('\\').join('/')
  const brokenEntry = async (reason: string): Promise<VideoEntry> => ({
    bvid,
    rootId,
    relDir,
    title: bvid,
    upperId: 0,
    upper: '',
    duration: 0,
    pages: [],
    cover: null,
    status: null,
    statusMessage: '',
    archivedAt: '',
    favTime: 0,
    pubTime: 0,
    sizeBytes: await dirSize(dir),
    quality: '',
    desc: '',
    tags: [],
    pageCount: 0,
    damaged: true,
    damageReason: reason,
    width: 0,
    height: 0,
    stat: null
  })
  const videoJson = await readJson<VideoJson>(join(dir, 'video.json'))
  if (!videoJson) {
    // 中断的下载（进程被杀/取消）常只留下封面/弹幕/空账本：按损坏展示，可重新归档或清除
    return brokenEntry('缺少 video.json（下载未完成）')
  }
  if (videoJson.kind !== 'video' || videoJson.schemaVersion !== 1) {
    return brokenEntry('video.json 损坏（kind/schemaVersion 不匹配）')
  }
  // 自我标识校验：文件内 bvid 必须与目录名一致
  if (videoJson.bvid !== bvid) {
    problems.push(`${bvid}：video.json 的 bvid=${videoJson.bvid ?? '缺失'} 与目录名不一致，按目录名处理`)
  }
  const status = await readJson<StatusJson>(join(dir, 'status.json'))
  const download = await readJson<DownloadJson>(join(dir, 'download.json'))

  // 分 P：以磁盘文件为准，元数据按 pages[].number 对应
  const metaPages = videoJson.pages ?? []
  const files = (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((e) => e.isFile() && /^p\d+\.mp4$/.test(e.name))
    .map((e) => e.name)
  const numbers = files
    .map((f) => Number(/^p(\d+)\.mp4$/.exec(f)?.[1]))
    .sort((a, b) => a - b)

  const pages: PlayPageEntry[] = []
  for (const n of numbers) {
    const file = `p${n}.mp4`
    const metaPage = metaPages.find((p) => (p.number ?? 1) === n) ?? metaPages[n - 1]
    const danmakuRel = `p${n}.danmaku.json`
    let danmaku: string | null = null
    if (await exists(join(dir, danmakuRel))) {
      const dm = await readJson<{ kind?: string; schemaVersion?: number; page?: number }>(join(dir, danmakuRel))
      if (dm && dm.kind === 'danmaku' && dm.schemaVersion === 1) {
        if (dm.page !== n) problems.push(`${bvid}：${danmakuRel} 的 page=${dm.page ?? '缺失'} 与文件名不一致，按文件名处理`)
        danmaku = danmakuRel
      } else {
        problems.push(`${bvid}：${danmakuRel} kind/schemaVersion 不匹配，忽略该弹幕`)
      }
    }
    const size = await fs.stat(join(dir, file)).then((s) => s.size).catch(() => 0)
    pages.push({
      label: metaPage?.title ?? `P${n}`,
      file,
      danmaku,
      pageNo: n,
      duration: metaPage?.durationSeconds ?? 0,
      width: metaPage?.width ?? 0,
      height: metaPage?.height ?? 0,
      sizeBytes: size
    })
  }

  const coverName = videoJson.cover?.file ?? null
  const cover = coverName && (await exists(join(dir, coverName))) ? coverName : null

  // 快速完整性校验：video.json 声明的分 P 必须都在，且文件大小要与下载账本一致
  const damageReason = await videoDirDamage(dir)
  const damaged = damageReason !== null

  // 画质串：任取一个有下载记录的分 P
  const firstRecord = Object.values(download?.pages ?? {})[0]
  const quality = [firstRecord?.videoStream?.qualityName, firstRecord?.audioStream?.qualityName]
    .filter(Boolean)
    .join(' / ')

  const tags = (videoJson.tags ?? []).filter((t): t is string => Boolean(t && t.trim()))
  const stats = videoJson.stats

  const stat = stats
    ? {
        view: stats.view ?? 0,
        danmaku: stats.danmaku ?? 0,
        reply: stats.reply ?? 0,
        favorite: stats.favorite ?? 0,
        coin: stats.coin ?? 0,
        share: stats.share ?? 0,
        like: stats.like ?? 0
      }
    : null

  const firstPage = pages[0]

  return {
    bvid,
    rootId,
    relDir,
    title: videoJson.title ?? bvid,
    upperId: videoJson.owner?.mid ?? 0,
    upper: videoJson.owner?.name ?? '',
    duration: videoJson.durationSeconds ?? 0,
    pages,
    cover,
    status: status?.state ?? null,
    statusMessage: status?.message ?? '',
    archivedAt: videoJson.archivedAt ?? '',
    favTime: isoToUnix(videoJson.favoritedAt),
    pubTime: isoToUnix(videoJson.publishedAt),
    sizeBytes: await dirSize(dir),
    quality,
    desc: videoJson.description ?? '',
    tags,
    pageCount: metaPages.length || pages.length,
    damaged,
    damageReason: damageReason ?? '',
    width: firstPage?.width ?? 0,
    height: firstPage?.height ?? 0,
    stat
  }
}

export function rootIdFor(root: string): string {
  return createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16)
}

/** rootId → 该 root 的 library 绝对路径；所有已登记目录都在里面，没有主目录。 */
export function libraryRoots(): Map<string, string> {
  const roots = new Map<string, string>()
  for (const root of getSettings().dataRoots) roots.set(rootIdFor(root), join(root, 'library'))
  return roots
}

function videoCompleteness(video: VideoEntry): number {
  if (video.pages.length === 0) return 0
  return video.pageCount > 0 && video.pages.length >= video.pageCount ? 2 : 1
}

/** 同一 BV 多份副本：取整份更完整的一份；平手取 archivedAt 更新的一份。 */
function betterCopy(candidate: VideoEntry, current: VideoEntry): boolean {
  const a = videoCompleteness(candidate)
  const b = videoCompleteness(current)
  if (a !== b) return a > b
  if (candidate.archivedAt !== current.archivedAt) return candidate.archivedAt > current.archivedAt
  return false
}

async function scanRoot(root: string): Promise<{ info: RootInfo; favorites: FavoriteFolder[]; problems: string[] }> {
  const libraryRoot = join(root, 'library')
  const info: RootInfo = { id: rootIdFor(root), path: root, libraryRoot }
  const problems: string[] = []
  const favorites: FavoriteFolder[] = []
  let entries: string[] = []
  try {
    entries = (await fs.readdir(libraryRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    problems.push(`数据目录不存在或不可读：${libraryRoot}`)
    return { info, favorites, problems }
  }

  for (const dirName of entries) {
    const parsed = parseFavDirName(dirName)
    if (!parsed) {
      problems.push(`跳过不符合命名规则的目录：${dirName}`)
      continue
    }
    const favDir = join(libraryRoot, dirName)
    const videos: VideoEntry[] = []
    const favJson = await readJson<FavoriteJson>(join(favDir, 'favorite.json'))
    const bvDirs = (await fs.readdir(favDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^BV[0-9A-Za-z]{10}$/.test(entry.name))
      .map((entry) => entry.name)
      .sort()
    for (const bvid of bvDirs) {
      const video = await scanVideo(libraryRoot, info.id, favDir, bvid, problems)
      videos.push(video)
    }
    videos.sort((a, b) => b.favTime - a.favTime || a.bvid.localeCompare(b.bvid))
    favorites.push({
      fid: favJson?.fid ?? parsed.fid,
      name: favJson?.title?.trim() || parsed.name,
      videos
    })
  }
  return { info, favorites, problems }
}

/** 扫描全部 data_root，按收藏夹名称/fid、视频 BV 合并；没有读取主目录。 */
export async function scanLibrary(): Promise<LibraryIndex> {
  const settings = getSettings()
  const scannedAt = new Date().toISOString()
  const roots: RootInfo[] = []
  const problems: string[] = []
  const source: Array<{ fid: number; name: string; videos: VideoEntry[] }> = []

  for (const root of settings.dataRoots) {
    const scanned = await scanRoot(root)
    roots.push(scanned.info)
    for (const problem of scanned.problems) problems.push(`[${root}] ${problem}`)
    source.push(...scanned.favorites)
  }

  // 同名收藏夹视为同一个（即使不同 root 的 fid 不同）；同 fid 改名也合并。
  const parent = source.map((_, index) => index)
  const find = (index: number): number => {
    let cursor = index
    while (parent[cursor] !== cursor) {
      parent[cursor] = parent[parent[cursor]!]!
      cursor = parent[cursor]!
    }
    return cursor
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  const nameKey = (name: string) => name.trim().toLowerCase()
  for (let i = 0; i < source.length; i += 1) {
    for (let j = i + 1; j < source.length; j += 1) {
      if (source[i]!.fid === source[j]!.fid || nameKey(source[i]!.name) === nameKey(source[j]!.name)) {
        union(i, j)
      }
    }
  }

  const groups = new Map<number, { fid: number; name: string; videos: Map<string, VideoEntry> }>()
  for (let i = 0; i < source.length; i += 1) {
    const favorite = source[i]!
    const key = find(i)
    const target = groups.get(key) ?? { fid: favorite.fid, name: favorite.name, videos: new Map() }
    if (!target.name) target.name = favorite.name
    for (const video of favorite.videos) {
      const current = target.videos.get(video.bvid)
      if (!current || betterCopy(video, current)) target.videos.set(video.bvid, video)
    }
    groups.set(key, target)
  }

  const favorites: FavoriteFolder[] = Array.from(groups.values()).map((value) => {
    const videos = Array.from(value.videos.values()).sort(
      (a, b) => b.favTime - a.favTime || a.bvid.localeCompare(b.bvid)
    )
    return { fid: value.fid, name: value.name, videos }
  })
  return { roots, scannedAt, favorites, problems }
}
