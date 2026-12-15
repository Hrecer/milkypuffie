import { stableSortBy } from '@/lib/sort'
import type { VideoEntry } from '../../../shared/types'

/** 本地排序键：默认即收藏时间新→旧（扫描输出顺序），键全部来自静态元数据 */
export type LibrarySortKey =
  | 'default'
  | 'fav-asc'
  | 'pub-desc'
  | 'pub-asc'
  | 'archived-desc'
  | 'duration-desc'
  | 'duration-asc'
  | 'size-desc'
  | 'size-asc'

export const LIBRARY_SORT_OPTIONS: Array<{ key: LibrarySortKey; label: string }> = [
  { key: 'default', label: '默认（收藏顺序）' },
  { key: 'fav-asc', label: '收藏 旧→新' },
  { key: 'pub-desc', label: '发布 新→旧' },
  { key: 'pub-asc', label: '发布 旧→新' },
  { key: 'archived-desc', label: '归档 新→旧' },
  { key: 'duration-desc', label: '时长 长→短' },
  { key: 'duration-asc', label: '时长 短→长' },
  { key: 'size-desc', label: '体积 大→小' },
  { key: 'size-asc', label: '体积 小→大' }
]

/** 缺失元数据（时间 0/空、时长/体积 ≤0）沉底，同值保持原顺序 */
export function sortLibraryVideos(videos: VideoEntry[], sort: LibrarySortKey): VideoEntry[] {
  if (sort === 'default') return videos
  const desc = sort.endsWith('-desc')
  const keyOf = (video: VideoEntry): number => {
    switch (sort) {
      case 'fav-asc':
        return video.favTime > 0 ? video.favTime : Number.NaN
      case 'pub-desc':
      case 'pub-asc':
        return video.pubTime > 0 ? video.pubTime : Number.NaN
      case 'archived-desc': {
        const ms = Date.parse(video.archivedAt)
        return Number.isFinite(ms) ? ms : Number.NaN
      }
      case 'duration-desc':
      case 'duration-asc':
        return video.duration > 0 ? video.duration : Number.NaN
      case 'size-desc':
      case 'size-asc':
        return video.sizeBytes != null && video.sizeBytes > 0 ? video.sizeBytes : Number.NaN
      default:
        return Number.NaN
    }
  }
  return stableSortBy(videos, keyOf, desc)
}
