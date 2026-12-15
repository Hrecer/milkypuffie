export interface PlayPageEntry {
  label: string
  file: string
  danmaku: string | null
  /** video.json 里的真实第几 P（pages[].number），不是数组下标 */
  pageNo: number
  /** 该页时长（秒）；video.json 缺失时为 0 */
  duration: number
  width: number
  height: number
  /** 该页视频文件字节数（按文件现算） */
  sizeBytes: number
}

export interface VideoStat {
  view: number
  danmaku: number
  reply: number
  favorite: number
  coin: number
  share: number
  like: number
}

export interface VideoEntry {
  bvid: string
  /** 该视频实际来自哪个 data_root；媒体 URL 必须带上它 */
  rootId: string
  /** 相对该 root 的 library 的完整目录（含收藏夹目录），如 `重点-xx-123/BV1...` */
  relDir: string
  title: string
  /** UP 主 UID（B 站空间号），0 表示缺失 */
  upperId: number
  upper: string
  duration: number
  pages: PlayPageEntry[]
  cover: string | null
  status: string | null
  statusMessage: string
  archivedAt: string
  /** 收藏时间（Unix 秒） */
  favTime: number
  /** 发布时间（Unix 秒） */
  pubTime: number
  sizeBytes: number | null
  quality: string
  /** video.json 中的简介 */
  desc: string
  /** 标签名数组 */
  tags: string[]
  /** 分 P 数量（来自 video.json，用于判断是否多页） */
  pageCount: number
  /** 快速完整性校验：缺分 P 或文件大小与 download.json 账本不符 */
  damaged: boolean
  /** 损坏原因（展示在卡片与 tooltip） */
  damageReason: string
  /** 视频宽高（取第一页） */
  width: number
  height: number
  /** 官方统计（video.json.stats，可能缺失） */
  stat: VideoStat | null
}

export interface FavoriteFolder {
  fid: number
  name: string
  /** 合并后的视频并集；每个视频自带实际 rootId */
  videos: VideoEntry[]
}

export interface RootInfo {
  id: string
  path: string
  libraryRoot: string
}

export interface LibraryIndex {
  roots: RootInfo[]
  scannedAt: string
  favorites: FavoriteFolder[]
  problems: string[]
}

/** 下载画质：B 站 qn，只开放 1080P / 720P */
export type DownloadQuality = 80 | 64

/** 单视频分块下载并发数（milkydl --concurrency） */
export type DownloadConcurrency = 4 | 8 | 12 | 16

export const DOWNLOAD_QUALITY_LABELS: Record<DownloadQuality, string> = {
  80: '1080P',
  64: '720P'
}

/** 探测结果：probe_track 的渲染层简化形状 */
export interface ProbeTrack {
  page: number
  kind: string
  quality: number
  qualityName: string
  codec: string
  bandwidth: number
  sizeBytes: number
  estimated: boolean
  width: number | null
  height: number | null
  frameRate: string | null
}

export interface ProbeError {
  page: number
  message: string
}

export interface ProbeResult {
  bvid: string
  pages: number
  tracks: ProbeTrack[]
  totalBytes: number
  exact: boolean
  errors: ProbeError[]
}

/** 由 preload 注入的全局类型（见 renderer/src/env.d.ts），主进程只关心形状 */
export interface AppSettings {
  /** 所有已登记的数据目录；全部等权参与读取合并 */
  dataRoots: string[]
  /** 唯一写入目标；只影响尚未派发的新下载 */
  writeTarget: string
  downloadQuality: DownloadQuality
  /** 手动指定单个视频画质；关闭时单条归档直接使用全局默认 */
  manualVideoQuality: boolean
  /** 单视频例外：BV → qn；没有条目表示跟随 downloadQuality */
  qualityOverrides: Record<string, DownloadQuality>
  /** 批量删除归档的方式；true = 移入回收站（默认），false = 直接删除 */
  trashDelete: boolean
  /** 单视频分块并发数；默认 12 */
  concurrency: DownloadConcurrency
}

/** 可再生缓存占用：Chromium 网页缓存 / 云端索引封面 / 诊断日志 */
export interface CacheStats {
  sessionBytes: number
  cloudBytes: number
  logBytes: number
  totalBytes: number
}

/** 批量删除归档的定位信息：哪个数据目录 + 相对 library 的 BV 目录 */
export interface DeleteVideoEntry {
  rootId: string
  relDir: string
}

export interface DataRootInfo {
  path: string
  /** 是否为唯一写入目标（不是读取主目录） */
  writeTarget: boolean
  /** 该 data_root 下 library 里的 BV 目录数 */
  videoCount: number
  empty: boolean
}

export type CloudScanMode = 'incremental' | 'full'

export interface CloudScanOptions {
  /** 忽略缓存游标，从收藏夹第一页重扫 */
  full?: boolean
  /** 只刷新指定 fid；用于云端页的「重新扫描此夹」 */
  fid?: number
  /** 上次缓存的 fav_time 游标；主进程会使用缓存里的值 */
  since?: string | null
}

export interface CloudVideo {
  bvid: string
  /** 失效条目的 aid 兜底键 */
  aid?: number
  title: string
  upper: string
  upperId: number
  duration: number
  publishedAt: string
  favoritedAt?: string | null
  pageCount?: number
  invalid?: boolean
  /** 已归档时来自本地 download.json 的实际大小/画质 */
  sizeBytes: number
  archived: boolean
  /** 本地副本快速校验失败（损坏）；修复入口走「归档」按钮 */
  damaged?: boolean
  quality?: string
  /** 本地封面 URL；没有缓存时为 null */
  cover?: string | null
}

/** 主进程封面队列完成/失败时推给渲染层 */
export interface CloudCoverEvent {
  fid: number
  bvid: string
  url: string | null
}

export interface CloudFavorite {
  fid: number
  title: string
  /** B 站收藏夹 media_count */
  mediaCount: number
  /** 本地已归档数（按 BV 全局匹配） */
  archivedCount: number
  /** 标题以「重点」开头 */
  recognized: boolean
  lastSyncedAt: string | null
  /** 已处理到的最大 fav_time，作为下次 --since */
  lastFavTime: string | null
}

export interface CloudScanResult {
  loggedIn: boolean
  favorites: CloudFavorite[]
  scannedAt: string | null
  mode: CloudScanMode
  newCount: number
  cursor: string | null
}

export interface CloudArchiveEvent {
  type: string
  [key: string]: unknown
}
