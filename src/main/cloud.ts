import { BrowserWindow, nativeImage } from 'electron'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { cacheRoot } from './housekeeping'
import { scanLibrary } from './library'
import {
  downloadVideo,
  readLoginState,
  scanFavorites,
  scanFavoriteList,
  type MilkydlEvent
} from './milkydl'
import type {
  CloudFavorite,
  CloudScanOptions,
  CloudScanResult,
  CloudVideo,
  DownloadQuality,
  VideoEntry
} from '../shared/types'

/** 云端索引是派生缓存，不写进 data-spec / library。 */
interface CacheVideo {
  bvid: string
  aid: number
  title: string
  upper: string
  upperId: number
  duration: number
  publishedAt: string
  favoritedAt: string | null
  pageCount: number
  invalid: boolean
  coverUrl: string
}

interface CloudCache {
  schemaVersion: 1
  kind: 'cloud-favorite-cache'
  fid: number
  title: string
  mediaCount: number
  lastFavTime: string | null
  lastScanAt: string
  videos: CacheVideo[]
}

function cacheDir(): string {
  return join(cacheRoot(), 'cloud-cache')
}

/** 封面单独放 covers/，由 media://cloud 受控读取；不直接暴露远程 URL。 */
export function cloudCoverRoot(): string {
  return join(cacheDir(), 'covers')
}

function cacheFile(fid: number): string {
  return join(cacheDir(), `${fid}.json`)
}

const COVER_WIDTH = 320
const COVER_HEIGHT = 180
const COVER_CONCURRENCY = 4
const COVER_INTERVAL_MS = 300
const COVER_BATCH_SIZE = 20
const COVER_BATCH_PAUSE_MS = 1000
const COVER_TIMEOUT_MS = 15000
const COVER_RISK_PAUSE_MS = 5 * 60 * 1000
const COVER_FAIL_TTL_MS = 10 * 60 * 1000
const COVER_MAX_STORE_BYTES = 150 * 1024
const COVER_MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024

async function readCache(fid: number): Promise<CloudCache | null> {
  try {
    const raw = JSON.parse(await fs.readFile(cacheFile(fid), 'utf-8')) as CloudCache
    if (raw.schemaVersion !== 1 || raw.kind !== 'cloud-favorite-cache' || raw.fid !== fid) return null
    if (!Array.isArray(raw.videos)) return null
    return raw
  } catch {
    return null
  }
}

let cacheTempSeq = 0

async function writeCache(cache: CloudCache): Promise<void> {
  await fs.mkdir(cacheDir(), { recursive: true })
  const path = cacheFile(cache.fid)
  // 临时名每次唯一：并发写同一 fid 时不能共用同一个 .tmp，否则一方 rename 后另一方 ENOENT
  const temp = `${path}.${process.pid}.${++cacheTempSeq}.tmp`
  try {
    await fs.writeFile(temp, JSON.stringify(cache, null, 2), 'utf-8')
    try {
      await fs.rename(temp, path)
    } catch {
      // Windows 上目标被占用等替换失败时再试一次；缓存是派生文件，可安全替换。
      await fs.rm(path, { force: true })
      await fs.rename(temp, path)
    }
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

function videoKey(video: CacheVideo): string {
  return video.bvid || `aid:${video.aid}`
}

function imageExtension(contentType: string, bytes: Uint8Array): 'png' | 'webp' | 'jpg' {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png'
  }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'webp'
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg'
  if (contentType.includes('png')) return 'png'
  if (contentType.includes('webp')) return 'webp'
  return 'jpg'
}

function coverBaseName(bvid: string, aid: number): string {
  return bvid || `aid-${aid}`
}

function coverBase(video: CacheVideo): string {
  return coverBaseName(video.bvid, video.aid)
}

function coverVersionFor(coverUrl: string): string {
  return createHash('sha1').update(coverUrl).digest('hex').slice(0, 10)
}

function coverVersion(video: CacheVideo): string {
  return coverVersionFor(video.coverUrl)
}

function thumbSourceUrl(raw: string): string {
  const normalized = raw.startsWith('//') ? `https:${raw}` : raw.includes('://') ? raw : `https://${raw}`
  try {
    const url = new URL(normalized)
    const host = url.hostname.toLowerCase()
    const allowed =
      host === 'hdslb.com' ||
      host.endsWith('.hdslb.com') ||
      host === 'biliimg.com' ||
      host.endsWith('.biliimg.com')
    if (!allowed) return ''
    url.protocol = 'https:'
    url.pathname = `${url.pathname.replace(/@[^/]*$/, '')}@${COVER_WIDTH}w_${COVER_HEIGHT}h_1c.webp`
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return ''
  }
}

function coverMediaUrl(fid: number, file: string, version: string): string {
  return `media://cloud/${fid}/${file}?v=${version}`
}

function coverUrlFromFiles(
  fid: number,
  video: CacheVideo,
  files: Set<string>
): { url: string; current: boolean; legacyFile?: string } | null {
  const base = coverBase(video)
  const version = coverVersion(video)
  for (const ext of ['webp', 'jpg', 'png'] as const) {
    const file = `${base}-${version}.${ext}`
    if (files.has(file)) return { url: coverMediaUrl(fid, file, version), current: true }
  }
  // 封面 URL 变过但非当前版本的封面文件还在：先显示已有文件，再后台换成当前版本。
  for (const file of files) {
    if (file.startsWith(`${base}-`) && /\.(webp|jpg|png)$/.test(file)) {
      return { url: coverMediaUrl(fid, file, version), current: false }
    }
  }
  // 无版本后缀的封面文件可直接本地缩成小图，不必重新下载。
  for (const ext of ['webp', 'jpg', 'png'] as const) {
    const file = `${base}.${ext}`
    if (files.has(file)) {
      return { url: coverMediaUrl(fid, file, version), current: false, legacyFile: file }
    }
  }
  return null
}

async function readCoverFiles(fid: number): Promise<Set<string>> {
  try {
    const entries = await fs.readdir(join(cloudCoverRoot(), String(fid)), { withFileTypes: true })
    return new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name))
  } catch {
    return new Set()
  }
}

function emitCover(fid: number, bvid: string, url: string | null): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('cloud:cover', { fid, bvid, url })
  }
}

interface CoverTask {
  fid: number
  bvid: string
  coverUrl: string
  /** 缓存里已有的本地原图：直接本地缩图，不再请求 B 站 */
  sourceFile?: string
}

const coverQueue: CoverTask[] = []
const coverQueued = new Set<string>()
const coverRunning = new Set<string>()
const coverFailedUntil = new Map<string, number>()
let coverActive = 0
let coverLastStartAt = 0
let coverRequestCount = 0
let coverBatchPauseUntil = 0
let coverRiskPauseUntil = 0
let coverPumpTimer: ReturnType<typeof setTimeout> | null = null

function coverKey(fid: number, bvid: string): string {
  return `${fid}:${bvid}`
}

function coverPump(): void {
  if (coverPumpTimer) return
  if (coverQueue.length === 0 || coverActive >= COVER_CONCURRENCY) return
  const now = Date.now()
  const headIsLocal = Boolean(coverQueue[0]?.sourceFile)
  const pausedUntil = headIsLocal ? coverBatchPauseUntil : Math.max(coverRiskPauseUntil, coverBatchPauseUntil)
  const nextAt = Math.max(pausedUntil, coverLastStartAt + COVER_INTERVAL_MS)
  const wait = nextAt - now
  if (wait > 0) {
    coverPumpTimer = setTimeout(() => {
      coverPumpTimer = null
      coverPump()
    }, wait)
    return
  }

  const task = coverQueue.shift()
  if (!task) return
  coverQueued.delete(coverKey(task.fid, task.bvid))
  coverRunning.add(coverKey(task.fid, task.bvid))
  coverActive += 1
  coverLastStartAt = now
  coverRequestCount += 1
  if (coverRequestCount % COVER_BATCH_SIZE === 0) coverBatchPauseUntil = now + COVER_BATCH_PAUSE_MS

  void processCoverTask(task).finally(() => {
    coverActive -= 1
    coverRunning.delete(coverKey(task.fid, task.bvid))
    coverPump()
  })
  coverPump()
}

function enqueueCover(fid: number, video: CacheVideo, sourceFile?: string): void {
  if (!video.bvid || !video.coverUrl) return
  const key = coverKey(fid, video.bvid)
  if (coverQueued.has(key) || coverRunning.has(key)) return
  if (!sourceFile && (coverFailedUntil.get(key) ?? 0) > Date.now()) return
  if (!sourceFile && Date.now() < coverRiskPauseUntil) return
  coverQueued.add(key)
  coverQueue.push({ fid, bvid: video.bvid, coverUrl: video.coverUrl, sourceFile })
  coverPump()
}

function dropQueuedCovers(): void {
  const tasks = coverQueue.splice(0)
  for (const task of tasks) {
    const key = coverKey(task.fid, task.bvid)
    coverQueued.delete(key)
    coverFailedUntil.set(key, Date.now() + COVER_FAIL_TTL_MS)
    emitCover(task.fid, task.bvid, null)
  }
}

function cropTo16x9(image: Electron.NativeImage): Electron.NativeImage {
  const { width, height } = image.getSize()
  const target = COVER_WIDTH / COVER_HEIGHT
  const source = width / height
  if (!Number.isFinite(source) || source <= 0) return image
  if (source > target) {
    const cropWidth = Math.max(1, Math.round(height * target))
    return image.crop({ x: Math.max(0, Math.round((width - cropWidth) / 2)), y: 0, width: cropWidth, height })
  }
  const cropHeight = Math.max(1, Math.round(width / target))
  return image.crop({ x: 0, y: Math.max(0, Math.round((height - cropHeight) / 2)), width, height: cropHeight })
}

/** 只保留 320×180 的小图；CDN 已返回小 WebP 时原样保存，否则本地裁剪。 */
function prepareCoverImage(bytes: Uint8Array, contentType: string): { bytes: Uint8Array; ext: 'webp' | 'jpg' | 'png' } {
  const ext = imageExtension(contentType, bytes)
  if (ext === 'webp' && bytes.length <= COVER_MAX_STORE_BYTES) return { bytes, ext }
  const image = nativeImage.createFromBuffer(Buffer.from(bytes))
  if (image.isEmpty()) {
    // 极少数 WebP 解码器不支持时，保留 CDN 返回的小图，不因缩放失败丢封面。
    if (ext === 'webp' && bytes.length <= COVER_MAX_DOWNLOAD_BYTES) return { bytes, ext }
    throw new Error('封面不是可识别的图片')
  }
  const resized = cropTo16x9(image).resize({
    width: COVER_WIDTH,
    height: COVER_HEIGHT,
    quality: 'good'
  })
  if (resized.isEmpty()) throw new Error('封面缩放失败')
  return { bytes: new Uint8Array(resized.toJPEG(82)), ext: 'jpg' }
}

async function processCoverTask(task: CoverTask): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), COVER_TIMEOUT_MS)
  try {
    let prepared: ReturnType<typeof prepareCoverImage>
    if (task.sourceFile) {
      const sourceBytes = new Uint8Array(
        await fs.readFile(join(cloudCoverRoot(), String(task.fid), task.sourceFile))
      )
      if (sourceBytes.length > COVER_MAX_DOWNLOAD_BYTES) throw new Error('封面文件过大')
      prepared = prepareCoverImage(sourceBytes, '')
    } else {
      const sourceUrl = thumbSourceUrl(task.coverUrl)
      if (!sourceUrl) throw new Error('封面地址不在允许的 B 站图床域名里')
      const response = await fetch(sourceUrl, {
        headers: {
          Referer: 'https://www.bilibili.com/',
          'User-Agent': 'Mozilla/5.0 milkypuffie'
        },
        signal: controller.signal
      })
      if (response.status === 412 || response.status === 403 || response.status === 429) {
        coverRiskPauseUntil = Date.now() + COVER_RISK_PAUSE_MS
        coverBatchPauseUntil = 0
        dropQueuedCovers()
        emitCover(task.fid, task.bvid, null)
        return
      }
      if (!response.ok) throw new Error(`封面 HTTP ${response.status}`)
      const length = Number(response.headers.get('content-length') ?? 0)
      if (length > COVER_MAX_DOWNLOAD_BYTES) throw new Error('封面文件过大')
      const sourceBytes = new Uint8Array(await response.arrayBuffer())
      if (sourceBytes.length > COVER_MAX_DOWNLOAD_BYTES) throw new Error('封面文件过大')
      prepared = prepareCoverImage(sourceBytes, response.headers.get('content-type') ?? '')
    }
    const dir = join(cloudCoverRoot(), String(task.fid))
    await fs.mkdir(dir, { recursive: true })
    const version = coverVersionFor(task.coverUrl)
    const file = `${task.bvid}-${version}.${prepared.ext}`
    const target = join(dir, file)
    const temp = `${target}.${process.pid}.tmp`
    await fs.writeFile(temp, prepared.bytes)
    await fs.rename(temp, target).catch(async () => {
      await fs.rm(target, { force: true })
      await fs.rename(temp, target)
    })
    emitCover(task.fid, task.bvid, coverMediaUrl(task.fid, file, version))
  } catch {
    coverFailedUntil.set(coverKey(task.fid, task.bvid), Date.now() + COVER_FAIL_TTL_MS)
    emitCover(task.fid, task.bvid, null)
  } finally {
    clearTimeout(timer)
  }
}

/** 批量确认本地封面；只把缺失/非当前版本图放进全局队列，不在这里等网络。 */
export async function requestCloudCovers(fid: number, bvids: string[]): Promise<Record<string, string>> {
  const cache = await readCache(fid)
  if (!cache) return {}
  const files = await readCoverFiles(fid)
  const byBvid = new Map(cache.videos.map((video) => [video.bvid, video]))
  const result: Record<string, string> = {}

  for (const bvid of bvids) {
    const video = byBvid.get(bvid)
    if (!video) {
      emitCover(fid, bvid, null)
      continue
    }
    if (!video.coverUrl) {
      emitCover(fid, bvid, null)
      continue
    }
    const found = coverUrlFromFiles(fid, video, files)
    if (found) result[bvid] = found.url
    if (!found?.current) enqueueCover(fid, video, found?.legacyFile)
  }
  return result
}

const COVER_EXTS = ['webp', 'jpg', 'png'] as const
/** 崩溃残留的临时文件至少放一天再删：写入本身是毫秒级，绝不会误删正在写的文件 */
const TMP_MIN_AGE_MS = 24 * 3600 * 1000
const ORPHAN_MIN_AGE_MS = 24 * 3600 * 1000
let collecting = false

/**
 * 云端缓存回收（docs/packaging.md §7.3）：扫描成功后删除不在当前重点列表里的
 * <fid>.json 与 covers/<fid>/，再删每个 fid 下的过期版本封面孤儿。
 * 封面队列运行时不执行，避免删掉正在写入/排队的文件。
 */
export async function collectCloudCache(allowedFids: number[]): Promise<void> {
  if (collecting) return
  if (coverActive > 0 || coverQueue.length > 0) return
  collecting = true
  try {
    const allowed = new Set(allowedFids)
    const dir = cacheDir()
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    const now = Date.now()
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const path = join(dir, entry.name)
      // 崩溃留下的 `<fid>.json.<pid>[.<seq>].tmp`：写入是毫秒级，放一天再删
      if (/^\d+\.json\.\d+(?:\.\d+)?\.tmp$/.test(entry.name)) {
        const stat = await fs.stat(path).catch(() => null)
        if (stat && now - stat.mtimeMs >= TMP_MIN_AGE_MS) await fs.rm(path, { force: true }).catch(() => {})
        continue
      }
      const m = /^(\d+)\.json$/.exec(entry.name)
      if (!m) continue
      const fid = Number(m[1])
      if (allowed.has(fid)) continue
      await fs.rm(path, { force: true }).catch(() => {})
      await fs.rm(join(cloudCoverRoot(), String(fid)), { recursive: true, force: true }).catch(() => {})
    }
    for (const fid of allowed) {
      if (coverActive > 0 || coverQueue.length > 0) return
      await collectCoverOrphans(fid)
    }
  } finally {
    collecting = false
  }
}

/** 删除某夹封面目录里既不属于当前封面版本、也不是旧图兜底的孤儿文件。 */
async function collectCoverOrphans(fid: number): Promise<void> {
  const cache = await readCache(fid)
  if (!cache) return
  const dir = join(cloudCoverRoot(), String(fid))
  const files = await fs.readdir(dir).catch((): string[] => [])
  if (files.length === 0) return
  const names = new Set(files)
  const currentByBase = new Map<string, Set<string>>()
  const currentNames = new Set<string>()
  for (const video of cache.videos) {
    if (!video.coverUrl || (!video.bvid && !video.aid)) continue
    const base = coverBase(video)
    const version = coverVersion(video)
    const set = currentByBase.get(base) ?? new Set<string>()
    for (const ext of COVER_EXTS) {
      const name = `${base}-${version}.${ext}`
      set.add(name)
      currentNames.add(name)
    }
    currentByBase.set(base, set)
  }
  const now = Date.now()
  for (const file of files) {
    if (file.includes('.tmp')) {
      // 封面写入是毫秒级；崩溃残留放一天再删，绝不碰正在写的文件
      const stat = await fs.stat(join(dir, file)).catch(() => null)
      if (stat && now - stat.mtimeMs >= TMP_MIN_AGE_MS) {
        await fs.rm(join(dir, file), { force: true }).catch(() => {})
      }
      continue
    }
    if (currentNames.has(file)) continue
    const stem = file.replace(/\.(webp|jpg|png)$/i, '')
    const current = currentByBase.get(stem)
    if (current) {
      // 无版本号旧图：当前版本还没下好时保留，离线也能显示；新图就绪后下一轮再删
      const ready = [...current].some((name) => names.has(name))
      if (!ready) continue
    }
    // 24 小时门槛：页面可能还持有刚发出去的旧 URL，别立刻删掉正在显示的文件
    const stat = await fs.stat(join(dir, file)).catch(() => null)
    if (!stat || now - stat.mtimeMs < ORPHAN_MIN_AGE_MS) continue
    await fs.rm(join(dir, file), { force: true }).catch(() => {})
  }
}



function parseCloudVideo(event: MilkydlEvent): CacheVideo {
  const upper = event.upper as { mid?: unknown; name?: unknown } | undefined
  return {
    bvid: String(event.bvid ?? ''),
    aid: Number(event.aid ?? 0),
    title: String(event.title ?? ''),
    upper: String(upper?.name ?? ''),
    upperId: Number(upper?.mid ?? 0),
    duration: Number(event.durationSeconds ?? 0),
    publishedAt: String(event.publishedAt ?? ''),
    favoritedAt: event.favoritedAt == null ? null : String(event.favoritedAt),
    pageCount: Number(event.pageCount ?? 1) || 1,
    invalid: Boolean(event.invalid),
    coverUrl: String(event.cover ?? '')
  }
}

async function localVideoMap(): Promise<Map<string, VideoEntry>> {
  try {
    const index = await scanLibrary()
    const map = new Map<string, VideoEntry>()
    for (const favorite of index.favorites) {
      for (const video of favorite.videos) {
        if (video.bvid) map.set(video.bvid, video)
      }
    }
    return map
  } catch {
    return new Map()
  }
}

function toCloudVideo(video: CacheVideo, local: Map<string, VideoEntry>, coverUrl: string | null = null): CloudVideo {
  const found = video.bvid ? local.get(video.bvid) : undefined
  const damaged = found?.damaged === true
  // 损坏副本不算「已归档」：它不可用，只能修复或清除；显示仍走 damaged 签
  const archived = found && !damaged ? found : undefined
  return {
    bvid: video.bvid,
    aid: video.aid,
    title: video.title,
    upper: video.upper,
    upperId: video.upperId,
    duration: video.duration,
    publishedAt: video.publishedAt,
    favoritedAt: video.favoritedAt,
    pageCount: video.pageCount,
    invalid: video.invalid,
    sizeBytes: archived?.sizeBytes ?? 0,
    archived: Boolean(archived),
    damaged,
    quality: archived?.quality?.split(' / ')[0],
    cover: coverUrl
  }
}

function toCloudFavorite(cache: CloudCache, local: Map<string, VideoEntry>): CloudFavorite {
  const videos = cache.videos.map((video) => toCloudVideo(video, local))
  return {
    fid: cache.fid,
    title: cache.title,
    mediaCount: cache.mediaCount,
    archivedCount: videos.filter((video) => video.archived).length,
    recognized: cache.title.startsWith('重点'),
    lastSyncedAt: cache.lastScanAt,
    lastFavTime: cache.lastFavTime
  }
}

/** 扫描串行化：并发扫描会互相覆盖缓存、和彼此的 GC 交错；相同条件的在途请求直接复用 */
let scanChain: Promise<unknown> = Promise.resolve()
const scansInFlight = new Map<string, Promise<CloudScanResult>>()

export function scanCloud(options: CloudScanOptions = {}): Promise<CloudScanResult> {
  const key = `${options.fid ?? '*'}|${options.full === true}|${options.since ?? ''}`
  const existing = scansInFlight.get(key)
  if (existing) return existing
  const run = scanChain.then(() => scanCloudNow(options))
  scanChain = run.catch(() => undefined)
  scansInFlight.set(key, run)
  const cleanup = () => {
    if (scansInFlight.get(key) === run) scansInFlight.delete(key)
  }
  run.then(cleanup, cleanup)
  return run
}

async function scanCloudNow(options: CloudScanOptions): Promise<CloudScanResult> {
  const login = await readLoginState()
  if (!login.loggedIn) {
    return {
      loggedIn: false,
      favorites: [],
      scannedAt: null,
      mode: options.full ? 'full' : 'incremental',
      newCount: 0,
      cursor: null
    }
  }

  const list = await scanFavorites()
  const scoped = options.fid === undefined ? list : list.filter((favorite) => favorite.fid === options.fid)
  const local = await localVideoMap()
  const favorites: CloudFavorite[] = []
  let mode: CloudScanResult['mode'] = options.full ? 'full' : 'incremental'
  let newCount = 0
  let maxCursor: string | null = null

  for (const favorite of scoped) {
    // 只展示、只扫描标题以「重点」开头的自建夹；其他收藏夹完全不进入云端列表。
    if (!favorite.title.startsWith('重点')) continue

    const old = await readCache(favorite.fid)
    const effectiveFull = options.full === true || !old
    if (effectiveFull) mode = 'full'

    const scanned = new Map<string, CacheVideo>()
    let title = favorite.title
    let mediaCount = favorite.mediaCount
    let cursor = old?.lastFavTime ?? null

    await scanFavoriteList(
      favorite.fid,
      effectiveFull ? null : (old?.lastFavTime ?? null),
      effectiveFull,
      (event) => {
        if (event.type === 'cloud_favorite') {
          title = String(event.title ?? title)
          mediaCount = Number(event.mediaCount ?? mediaCount)
        } else if (event.type === 'cloud_video') {
          const video = parseCloudVideo(event)
          scanned.set(videoKey(video), video)
        } else if (event.type === 'cloud_scan_done') {
          if (event.cursor != null) cursor = String(event.cursor)
        }
      }
    )

    const merged = new Map<string, CacheVideo>()
    for (const [key, video] of scanned) merged.set(key, video)
    if (!effectiveFull) {
      for (const video of old?.videos ?? []) {
        if (!merged.has(videoKey(video))) merged.set(videoKey(video), video)
      }
    }
    for (const key of scanned.keys()) {
      if (!old?.videos.some((video) => videoKey(video) === key)) newCount += 1
    }

    const cache: CloudCache = {
      schemaVersion: 1,
      kind: 'cloud-favorite-cache',
      fid: favorite.fid,
      title,
      mediaCount,
      lastFavTime: cursor,
      lastScanAt: new Date().toISOString(),
      videos: Array.from(merged.values())
    }
    await writeCache(cache)
    favorites.push(toCloudFavorite(cache, local))
    if (cursor && (!maxCursor || cursor > maxCursor)) maxCursor = cursor
  }

  // 全量列表已拿到：回收不在列表里的夹缓存与过期版本封面孤儿（只删派生缓存）
  if (options.fid === undefined) {
    try {
      await collectCloudCache(favorites.map((favorite) => favorite.fid))
    } catch {
      // 回收失败不影响扫描结果
    }
  }

  return {
    loggedIn: true,
    favorites,
    scannedAt: new Date().toISOString(),
    mode,
    newCount,
    cursor: maxCursor
  }
}

/** 读取某个收藏夹的缓存，并重新匹配本地归档状态。 */
export async function listCloudVideos(fid: number): Promise<CloudVideo[]> {
  const cache = await readCache(fid)
  if (!cache) return []
  const local = await localVideoMap()
  const files = await readCoverFiles(fid)
  return cache.videos.map((video) => {
    const cover = video.coverUrl ? coverUrlFromFiles(fid, video, files) : null
    return toCloudVideo(video, local, cover?.url ?? null)
  })
}

/** 真实归档单个云端视频：走 milkydl video --fav，事件由调用方转发。 */
export async function archiveCloudVideo(
  fid: number,
  bvid: string,
  quality: DownloadQuality,
  onEvent: (event: MilkydlEvent) => void
): Promise<void> {
  await downloadVideo(bvid, quality, onEvent, fid)
}
