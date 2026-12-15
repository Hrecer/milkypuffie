import type { CloudCardStatus, CloudSortKey } from './cloud'
import type { LibrarySortKey } from './library'

/**
 * 视图记忆：纯进程内存（不写 localStorage、不落盘），重启应用即全部失效。
 * 只记「你在看什么」，不记「你在做什么」（播放进度、批量勾选、选择模式都不在此列）。
 * 规则与边界见 docs/design.md。
 */
export type FavMode = 'local' | 'cloud'

interface CloudView {
  /** null = 从未手动改过筛选，恢复时用默认全选 */
  filters: CloudCardStatus[] | null
  sort: CloudSortKey
}

interface LocalView {
  damagedOnly: boolean
  sort: LibrarySortKey
}

const lastFids: Record<FavMode, number | null> = { local: null, cloud: null }
const cloudViews = new Map<number, CloudView>()
const localViews = new Map<number, LocalView>()
const scrollTops = new Map<string, number>()

function scrollKey(mode: FavMode, fid: number): string {
  return `${mode}:${fid}`
}

export function lastFidOf(mode: FavMode): number | null {
  return lastFids[mode]
}

export function rememberLastFid(mode: FavMode, fid: number): void {
  lastFids[mode] = fid
}

export function cloudViewOf(fid: number): { filters: CloudCardStatus[] | null; sort: CloudSortKey } {
  return cloudViews.get(fid) ?? { filters: null, sort: 'default' }
}

export function rememberCloudFilters(fid: number, filters: CloudCardStatus[]): void {
  cloudViews.set(fid, { filters, sort: cloudViewOf(fid).sort })
}

export function rememberCloudSort(fid: number, sort: CloudSortKey): void {
  cloudViews.set(fid, { filters: memoryFilters(fid), sort })
}

function memoryFilters(fid: number): CloudCardStatus[] | null {
  return cloudViews.get(fid)?.filters ?? null
}

export function localViewOf(fid: number): { damagedOnly: boolean; sort: LibrarySortKey } {
  return localViews.get(fid) ?? { damagedOnly: false, sort: 'default' }
}

export function rememberLocalDamagedOnly(fid: number, damagedOnly: boolean): void {
  localViews.set(fid, { damagedOnly, sort: localViewOf(fid).sort })
}

export function rememberLocalSort(fid: number, sort: LibrarySortKey): void {
  localViews.set(fid, { damagedOnly: localViewOf(fid).damagedOnly, sort })
}

export function scrollTopOf(mode: FavMode, fid: number): number | null {
  return scrollTops.get(scrollKey(mode, fid)) ?? null
}

export function rememberScrollTop(mode: FavMode, fid: number, top: number): void {
  scrollTops.set(scrollKey(mode, fid), Math.max(0, top))
}
