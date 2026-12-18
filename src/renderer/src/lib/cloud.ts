import { stableSortBy } from '@/lib/sort'
import type {
  CloudArchiveEvent,
  CloudFavorite,
  CloudScanMode,
  CloudScanOptions,
  CloudScanResult,
  CloudVideo,
  DownloadQuality
} from '../../../shared/types'

/**
 * 云端收藏夹的渲染层契约。
 * 展示模型统一放在 shared/types；真实实现走 preload bridge，
 * 只有显式 `?mock=` 预览时才用 mocks/cloud.ts。
 */
export type {
  CloudArchiveEvent,
  CloudFavorite,
  CloudScanMode,
  CloudScanOptions,
  CloudScanResult,
  CloudVideo
} from '../../../shared/types'

export type CloudScenario =
  | 'ready'
  | 'loading'
  | 'error'
  | 'empty'
  | 'loggedout'
  | 'videoerror'
  | 'archiveerror'
  | 'risk'
  | '720only'

export type CloudDownloadState = 'waiting' | 'downloading' | 'paused'

export interface CloudDownloadProgress {
  state: CloudDownloadState
  downloadedBytes: number
  totalBytes: number
  speedBytesPerSecond: number
  /** 本次归档使用的视频画质 */
  quality?: DownloadQuality
  /** 已经真正进入过下载（派发过进程）：暂停后即使 0 字节也保留进度浮层 */
  started?: boolean
  /** milkydl 当前阶段：parsing（解析流地址）/ downloading（传输中）/ merging（合并中） */
  stage?: 'parsing' | 'downloading' | 'merging'
  error?: string
}

/** 云端卡片状态（筛选与状态签共用一套判定，优先级同状态签）。
 * 下载态优先（等待/下载/暂停要看得到操作与进度），其后是损坏 > 已归档 > 未归档；
 * 损坏副本不算已归档（主进程给的 archived=false），所以必须只看 damaged。
 * 失败不单独成态：错误只弹 toast，卡片收回 `未归档`，点归档即重试。 */
export type CloudCardStatus = 'damaged' | 'archived' | 'waiting' | 'downloading' | 'paused' | 'idle'

export function cloudCardStatus(video: CloudVideo, download?: CloudDownloadProgress): CloudCardStatus {
  switch (download?.state) {
    case 'waiting':
    case 'downloading':
    case 'paused':
      return download.state
  }
  if (video.damaged === true) return 'damaged'
  if (video.archived) return 'archived'
  return 'idle'
}

/** 云端排序键：键全部来自静态元数据，下载进度刷新不会让列表跳位 */
export type CloudSortKey =
  | 'default'
  | 'published-desc'
  | 'published-asc'
  | 'duration-desc'
  | 'duration-asc'
  | 'size-desc'
  | 'size-asc'

export const CLOUD_SORT_OPTIONS: Array<{ key: CloudSortKey; label: string }> = [
  { key: 'default', label: '默认（收藏顺序）' },
  { key: 'published-desc', label: '发布 新→旧' },
  { key: 'published-asc', label: '发布 旧→新' },
  { key: 'duration-desc', label: '时长 长→短' },
  { key: 'duration-asc', label: '时长 短→长' },
  { key: 'size-desc', label: '体积 大→小' },
  { key: 'size-asc', label: '体积 小→大' }
]

/**
 * 排序云端列表：稳定排序，同值保持原收藏顺序；
 * 缺失/无效元数据（失效条目、发布时间无法解析、时长/体积 ≤0）无论升降序一律沉底。
 */
export function sortCloudVideos(items: CloudVideo[], sort: CloudSortKey): CloudVideo[] {
  if (sort === 'default') return items
  const desc = sort.endsWith('-desc')
  const keyOf = (video: CloudVideo): number => {
    if (video.invalid) return Number.NaN
    switch (sort) {
      case 'published-desc':
      case 'published-asc': {
        const ms = Date.parse(video.publishedAt)
        return Number.isFinite(ms) ? ms : Number.NaN
      }
      case 'duration-desc':
      case 'duration-asc':
        return video.duration > 0 ? video.duration : Number.NaN
      case 'size-desc':
      case 'size-asc':
        return video.sizeBytes > 0 ? video.sizeBytes : Number.NaN
      default:
        return Number.NaN
    }
  }
  return stableSortBy(items, keyOf, desc)
}

export interface CloudClient {
  scan(options?: CloudScanOptions): Promise<CloudScanResult>
  listVideos(fid: number): Promise<CloudVideo[]>
  archiveFavorite(fid: number): Promise<void>
  archiveVideo(
    fid: number,
    bvid: string,
    quality?: DownloadQuality,
    onEvent?: (event: CloudArchiveEvent) => void
  ): Promise<void>
}

export function normalizeCloudScenario(raw: string | null): CloudScenario {
  switch (raw) {
    case 'loading':
    case 'error':
    case 'empty':
    case 'loggedout':
    case 'videoerror':
    case 'archiveerror':
    case 'risk':
    case '720only':
      return raw
    default:
      return 'ready'
  }
}
