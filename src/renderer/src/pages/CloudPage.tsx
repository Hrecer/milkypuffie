import { Cloud, FolderOpen, LogIn, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useParams } from 'react-router'
import { CloudQualityPanel } from '@/components/CloudQualityPanel'
import { CloudVideoCard } from '@/components/CloudVideoCard'
import { Button } from '@/components/ui/button'
import { FilterChip } from '@/components/ui/filter-chip'
import { SearchField } from '@/components/ui/search-field'
import { SortMenu } from '@/components/ui/sort-menu'
import { useToast } from '@/components/Toast'
import { countOutcomes } from '@/hooks/useCloudFavorites'
import type { useCloudFavorites } from '@/hooks/useCloudFavorites'
import type { DownloadPreferences } from '@/hooks/useDownloadPreferences'
import { useCloudProbe } from '@/hooks/useCloudProbe'
import { useQualityPreflight } from '@/hooks/useQualityPreflight'
import { cloudCardStatus, CLOUD_SORT_OPTIONS, sortCloudVideos, type CloudCardStatus, type CloudSortKey, type CloudVideo } from '@/lib/cloud'
import { bridge } from '@/lib/env'
import { fmtDateTimeShort } from '@/lib/format'
import { cloudViewOf, rememberCloudFilters, rememberCloudSort, rememberScrollTop, scrollTopOf } from '@/lib/viewMemory'
import { DOWNLOAD_QUALITY_LABELS, type DownloadQuality } from '../../../shared/types'

/** 云端状态筛选：与卡片状态签同一套状态判定；默认全部显示（失败不单独成态，错误只弹 toast） */
const STATUS_FILTERS: Array<{ key: CloudCardStatus; label: string }> = [
  { key: 'archived', label: '已归档' },
  { key: 'idle', label: '未归档' },
  { key: 'damaged', label: '归档损坏' },
  { key: 'waiting', label: '等待中' },
  { key: 'downloading', label: '下载中' },
  { key: 'paused', label: '已暂停' }
]
const ALL_STATUSES: CloudCardStatus[] = STATUS_FILTERS.map((filter) => filter.key)
const ALL_STATUS_SET = new Set<CloudCardStatus>(ALL_STATUSES)

/** 一次性的视图状态：按收藏夹初始化，渲染阶段就拿到记忆值，首帧即正确 */
interface CloudViewState {
  fid: number | null
  query: string
  filters: Set<CloudCardStatus>
  sort: CloudSortKey
}

function cloudViewStateFor(fid: number | null): CloudViewState {
  const saved = fid == null ? null : cloudViewOf(fid)
  return { fid, query: '', filters: new Set(saved?.filters ?? ALL_STATUSES), sort: saved?.sort ?? 'default' }
}

interface CloudPageProps {
  cloud: ReturnType<typeof useCloudFavorites>
  downloadPrefs: DownloadPreferences
  onLibraryChanged: () => void
}

/**
 * 云端收藏夹详情：主从布局的右半边。
 * 侧栏负责「有哪些云端夹」，这里负责选中夹的云端视频与归档动作。
 * 默认走真实 bridge + 本地云端缓存；显式 ?mock= 时才用假数据预览。
 */
export function CloudPage({ cloud, downloadPrefs, onLibraryChanged }: CloudPageProps) {
  const { favId } = useParams<{ favId?: string }>()
  const location = useLocation()
  const toast = useToast()
  const [qualityTarget, setQualityTarget] = useState<{ video: CloudVideo; action: 'archive' } | null>(null)
  const probe = useCloudProbe()
  const preflight = useQualityPreflight()
  const [checkingBvid, setCheckingBvid] = useState<string | null>(null)
  const checkBusyRef = useRef(false)
  /** 归档前发现视频最高只有 720P：确认后执行 onConfirm，取消则整次归档不开始 */
  const [pendingDowngrade, setPendingDowngrade] = useState<{
    videos: Array<{ bvid: string; title: string; quality: DownloadQuality }>
    onConfirm: () => Promise<void>
  } | null>(null)

  const activeFid = favId ? Number(favId) : null
  const active = useMemo(
    () => cloud.favorites.find((favorite) => favorite.fid === activeFid) ?? null,
    [cloud.favorites, activeFid]
  )
  const first = cloud.favorites.find((favorite) => favorite.recognized) ?? cloud.favorites[0] ?? null
  const videoState = active ? cloud.videos[active.fid] : undefined
  const [renderCount, setRenderCount] = useState(120)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  /** 搜索词 + 状态筛选 + 排序：只收窄网格展示，不改动底层数据与下载队列 */
  const [view, setView] = useState<CloudViewState>(() => cloudViewStateFor(activeFid))

  const filteredItems = useMemo(() => {
    if (videoState?.status !== 'ready') return []
    const q = view.query.trim().toLowerCase()
    const base = videoState.items.filter((video) => {
      const status = cloudCardStatus(video, cloud.downloads[video.bvid])
      // 损坏副本按「损坏标记」归入「归档损坏」，并可按当前下载态归入等待/下载/暂停芯片；
      // 新副本完整落盘前它始终算损坏，不能因为正在修复就从「归档损坏」筛选里消失
      const matched =
        (video.damaged === true && view.filters.has('damaged')) || view.filters.has(status)
      if (!matched) return false
      if (!q) return true
      return (
        video.title.toLowerCase().includes(q) ||
        video.upper.toLowerCase().includes(q) ||
        video.bvid.toLowerCase().includes(q)
      )
    })
    return sortCloudVideos(base, view.sort)
  }, [videoState, cloud.downloads, view])

  const filtering = view.query.trim() !== '' || view.filters.size !== ALL_STATUS_SET.size

  /** 当前夹里本地副本损坏的视频：页头「重新归档损坏 / 清除损坏」共用 */
  const damagedVideos = useMemo(
    () => (videoState?.status === 'ready' ? videoState.items.filter((video) => video.damaged === true) : []),
    [videoState]
  )
  const [pendingDamagedClear, setPendingDamagedClear] = useState(false)
  const [clearingDamaged, setClearingDamaged] = useState(false)
  /** 全部暂停进行中：此时「已暂停」与「下载中」会短暂并存，先不显示「全部继续」，避免按钮闪一下 */
  const [pausingAll, setPausingAll] = useState(false)

  const toggleStatus = (key: CloudCardStatus) => {
    const next = new Set(view.filters)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setView({ ...view, filters: next })
    if (activeFid != null) rememberCloudFilters(activeFid, [...next])
  }

  const changeSort = (next: CloudSortKey) => {
    setView({ ...view, sort: next })
    if (activeFid != null) rememberCloudSort(activeFid, next)
  }

  const changeQuery = (next: string) => setView((prev) => ({ ...prev, query: next }))

  useEffect(() => {
    if (active) void cloud.loadVideos(active.fid)
  }, [active, cloud.loadVideos])

  useEffect(() => {
    setRenderCount(120)
  }, [videoState?.items.length, filteredItems.length, view.sort])

  /** 网格滚动记忆：进入时恢复（深位置按 120 张一批逐步追加到位），滚动时实时保存 */
  const gridRef = useRef<HTMLDivElement | null>(null)
  const pendingScrollRef = useRef<number | null>(activeFid == null ? null : scrollTopOf('cloud', activeFid))
  /** 程序化对位期间的 scroll 事件不算用户滚动，不能把 clamp 后的值写回记忆 */
  const restoringScrollRef = useRef(false)

  // 切夹：渲染阶段同步换视图（筛选/排序/搜索一次到位）+ 重设分页与滚动目标。
  // 先按默认视图画一帧再让 effect 修正，正是「闪一下」和「位置记不住」的来源。
  if (view.fid !== activeFid) {
    pendingScrollRef.current = activeFid == null ? null : scrollTopOf('cloud', activeFid)
    restoringScrollRef.current = false
    setView(cloudViewStateFor(activeFid))
    setRenderCount(120)
    setQualityTarget(null)
    setPendingDowngrade(null)
  }

  useLayoutEffect(() => {
    const el = gridRef.current
    const target = pendingScrollRef.current
    if (!el || target === null || !active || videoState?.status !== 'ready') return
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    if (target > max && renderCount < filteredItems.length) {
      setRenderCount((count) => Math.min(filteredItems.length, count + 120))
      return
    }
    restoringScrollRef.current = true
    el.scrollTop = Math.min(target, max)
    pendingScrollRef.current = null
    // 这一次程序化滚动会在下一帧触发 scroll 事件：跳过它再恢复写入
    const raf = requestAnimationFrame(() => {
      restoringScrollRef.current = false
    })
    return () => cancelAnimationFrame(raf)
  }, [active, videoState?.status, renderCount, filteredItems.length])

  // 先把可见卡片的封面排进队列；停 1.2 秒后一次性确认整夹缓存，只给缺失项排队。
  useEffect(() => {
    if (!active || videoState?.status !== 'ready') return
    const bvids = videoState.items.map((video) => video.bvid).filter(Boolean)
    if (bvids.length === 0) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (!cancelled) void bridge.cloudCovers(active.fid, bvids).catch(() => {})
    }, 1200)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [active?.fid, videoState?.status, videoState?.items.length])

  // 1000 条时不一次挂 1000 张卡；每批 120 张，滚到底再追加。
  useEffect(() => {
    if (videoState?.status !== 'ready' || renderCount >= videoState.items.length) return
    const element = sentinelRef.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRenderCount((count) => Math.min(count + 120, videoState.items.length))
        }
      },
      { rootMargin: '600px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [videoState, renderCount])

  useEffect(() => {
    if (qualityTarget) void probe.probe(qualityTarget.video.bvid)
  }, [qualityTarget, probe.probe])

  useEffect(() => {
    if (!qualityTarget) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setQualityTarget(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [qualityTarget])

  useEffect(() => {
    if (!pendingDowngrade) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPendingDowngrade(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pendingDowngrade])

  if (cloud.status === 'idle' || cloud.status === 'loading') return <CloudSkeleton />
  if (cloud.status === 'unavailable') {
    return (
      <CloudState
        icon={<Cloud className="size-5" aria-hidden />}
        label="CLOUD UNAVAILABLE"
        detail="云端服务不可用。请确认使用桌面版并已完成 B 站登录。"
      />
    )
  }
  if (cloud.status === 'error') {
    return (
      <CloudState
        icon={<TriangleAlert className="size-5" aria-hidden />}
        label="CLOUD SCAN FAILED"
        detail={`${cloud.error || '云端收藏夹扫描失败'}；可在左侧「B 站账号」面板重试。`}
      />
    )
  }
  if (!cloud.loggedIn) {
    return (
      <CloudState
        icon={<LogIn className="size-5" aria-hidden />}
        label="NOT LOGGED IN"
        detail="登录 B 站后，才能读取账号下的云端收藏夹；入口在左侧「B 站账号」面板。"
      />
    )
  }
  if (cloud.favorites.length === 0) {
    return (
      <CloudState
        icon={<FolderOpen className="size-5" aria-hidden />}
        label="EMPTY CLOUD"
        detail="这个 B 站账号下还没有自建收藏夹。"
      />
    )
  }
  if (!active && first)
    return <Navigate to={{ pathname: `/cloud/${first.fid}`, search: location.search }} replace />
  if (!active) {
    return (
      <CloudState
        icon={<FolderOpen className="size-5" aria-hidden />}
        label="EMPTY CLOUD FAVORITE"
        detail="没有找到这个云端收藏夹。"
      />
    )
  }
  // 「本地 N 个」按当前已加载的视频列表实时派生（不含损坏副本）；列表未就绪时才用扫描缓存值
  const readyItems = videoState?.status === 'ready' ? videoState.items : null
  const archivedNow = readyItems ? readyItems.filter((video) => video.archived).length : active.archivedCount
  const damagedNow = readyItems ? readyItems.filter((video) => video.damaged === true).length : 0
  const missing = Math.max(0, active.mediaCount - archivedNow)
  const fullyArchived = missing === 0
  const syncing = cloud.syncingFid === active.fid
  const activeDownloadCount = Object.values(cloud.downloads).filter(
    (download) => download.state === 'downloading' || download.state === 'waiting'
  ).length
  const pausedCount = Object.values(cloud.downloads).filter((download) => download.state === 'paused').length
  /** 批量取消的对象：等待中 + 下载中 + 已暂停（暂停后没有进程在跑，但残留与断点仍需可一键清理） */
  const cancelableCount = activeDownloadCount + pausedCount
  const downloadingAny = activeDownloadCount > 0
  /** 有任务在队列里/暂停中时，只显示批量控制；归档与损坏操作等空闲了再出现，保证动作组一行放得下 */
  const downloadsActive = cancelableCount > 0
  const busy = cloud.syncingFid !== null || downloadingAny || cloud.refreshing
  const batchChecking = preflight.probing && checkingBvid === null

  const qualityFor = (bvid: string) => downloadPrefs.effectiveQuality(bvid)

  /** 预检目标的可用画质；有视频只能按 720P 归档时先弹窗确认，取消则不归档任何视频 */
  const runWithQualityPreflight = async (
    targets: Array<{ bvid: string; title: string; quality: DownloadQuality }>,
    proceed: (resolved: Map<string, DownloadQuality>) => Promise<void>
  ) => {
    if (checkBusyRef.current) return
    checkBusyRef.current = true
    let resolved: Map<string, DownloadQuality>
    try {
      resolved = await preflight.check(targets.map(({ bvid, quality }) => ({ bvid, quality })))
    } finally {
      checkBusyRef.current = false
    }
    const actualOf = (target: (typeof targets)[number]) => resolved.get(target.bvid) ?? target.quality
    const downgraded = targets.filter((target) => actualOf(target) !== target.quality)
    if (downgraded.length > 0) {
      setPendingDowngrade({
        videos: downgraded.map((target) => ({ ...target, quality: actualOf(target) })),
        onConfirm: () => proceed(resolved)
      })
      return
    }
    await proceed(resolved)
  }

  const runArchiveFavorite = async (qualityForRun: (bvid: string) => DownloadQuality) => {
    try {
      const result = await cloud.archiveFavorite(active.fid, qualityForRun)
      if (!result) return
      if (result.failures > 0) {
        toast(
          result.archived > 0
            ? `已完成 ${result.archived} 个，${result.failures} 个失败；可重新归档重试`
            : `${result.failures} 个视频归档失败；可重新归档重试`
        )
      } else if (result.archived > 0) {
        toast(archivedNow > 0 ? `已补归档 ${result.archived} 个` : `已归档 ${result.archived} 个`)
      }
      // 批量结束（完成/失败/被暂停）后都刷新本地索引，避免本地页停留在旧计数
      onLibraryChanged()
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error))
    }
  }

  const archiveFavorite = async () => {
    if (preflight.probing) return
    const targets = readyItems ? readyItems.filter((video) => !video.archived && !video.invalid) : []
    if (targets.length === 0) {
      await runArchiveFavorite(qualityFor)
      return
    }
    await runWithQualityPreflight(
      targets.map((video) => ({ bvid: video.bvid, title: video.title, quality: qualityFor(video.bvid) })),
      (resolved) => runArchiveFavorite((bvid) => resolved.get(bvid) ?? qualityFor(bvid))
    )
  }

  const archiveVideoDirect = async (video: CloudVideo, quality: DownloadQuality) => {
    try {
      // 本地副本损坏的「归档」= 就地修复：账本核对的页保留，坏页原子覆盖，不预删
      const outcome = await cloud.archiveVideo(active.fid, video.bvid, quality)
      if (outcome === 'done') {
        toast('已归档')
        onLibraryChanged()
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error))
    }
  }

  const archiveVideo = async (video: CloudVideo) => {
    if (downloadPrefs.manualVideoQuality) {
      setQualityTarget({ video, action: 'archive' })
      return
    }
    if (checkBusyRef.current || preflight.probing) return
    const progress = cloud.downloads[video.bvid]
    // 继续已暂停的任务沿用暂停时的实际档位，不重复降级确认
    const requested =
      progress?.state === 'paused' && progress.quality
        ? progress.quality
        : downloadPrefs.effectiveQuality(video.bvid)
    if (requested === 64) {
      await archiveVideoDirect(video, 64)
      return
    }
    checkBusyRef.current = true
    setCheckingBvid(video.bvid)
    let resolved: Map<string, DownloadQuality>
    try {
      resolved = await preflight.check([{ bvid: video.bvid, quality: requested }])
    } finally {
      setCheckingBvid(null)
      checkBusyRef.current = false
    }
    const actual = resolved.get(video.bvid) ?? requested
    if (actual !== requested) {
      setPendingDowngrade({
        videos: [{ bvid: video.bvid, title: video.title, quality: actual }],
        onConfirm: () => archiveVideoDirect(video, actual)
      })
      return
    }
    await archiveVideoDirect(video, actual)
  }

  /** 页头「取消下载」：取消全部等待中/下载中任务（杀进程并删除未完成文件） */
  const cancelAllDownloads = async () => {
    const count = await cloud.cancelAllDownloads()
    if (count > 0) {
      toast(`已取消 ${count} 个下载`)
      onLibraryChanged()
      // 取消可能清理本次新建目录或留下损坏副本：重载当前夹视频，损坏标记/按钮立即可见，不用手动重扫
      await cloud.loadVideos(active.fid, true)
    }
  }

  /** 单卡取消：主进程清理后同步本地索引与当前云端夹卡片状态 */
  const cancelVideo = async (bvid: string) => {
    await cloud.cancelDownload(bvid)
    onLibraryChanged()
    await cloud.loadVideos(active.fid, true)
  }

  /** 页头「全部暂停」：等待中的直接停在已暂停，下载中的杀进程保留断点 */
  const pauseAllDownloads = async () => {
    setPausingAll(true)
    try {
      const count = await cloud.pauseAllDownloads()
      if (count > 0) toast(`已暂停 ${count} 个下载`)
    } finally {
      setPausingAll(false)
    }
  }

  /** 页头「全部继续」：按暂停时的画质重新入队，从断点续传；只报入队结果，不等整批下完 */
  const resumeAllDownloads = () => {
    const { started, skipped } = cloud.resumeAllDownloads()
    if (started === 0) return
    toast(skipped > 0 ? `已继续 ${started} 个下载，${skipped} 个已在队列` : `已继续 ${started} 个下载`)
  }

  /** 页头「重新归档损坏」：损坏副本在原目录里就地修复（好页保留、坏页原子覆盖，绝不预删）。
   * toast 只报真正下完的条数——中途暂停/取消不能写成「已重新归档」。 */
  const runRepairDamaged = async (qualityForRun: (bvid: string) => DownloadQuality) => {
    if (damagedVideos.length === 0) return
    const results = await Promise.allSettled(
      damagedVideos.map((video) => cloud.archiveVideo(active.fid, video.bvid, qualityForRun(video.bvid)))
    )
    const counts = countOutcomes(results)
    if (counts.done > 0) {
      toast(
        counts.failed > 0
          ? `已重新归档 ${counts.done} 个损坏视频，${counts.failed} 个失败`
          : `已重新归档 ${counts.done} 个损坏视频`
      )
    } else if (counts.failed > 0) {
      toast(`${counts.failed} 个损坏视频重新归档失败`)
    }
    // 全部被暂停/取消：卡片已是「已暂停」，暂停与取消各自的 toast 会说明结果，这里不再补一条
    onLibraryChanged()
  }

  const repairDamaged = async () => {
    if (preflight.probing || damagedVideos.length === 0) return
    await runWithQualityPreflight(
      damagedVideos.map((video) => ({ bvid: video.bvid, title: video.title, quality: qualityFor(video.bvid) })),
      (resolved) => runRepairDamaged((bvid) => resolved.get(bvid) ?? qualityFor(bvid))
    )
  }

  /** 页头「清除损坏」：按删除设置移走本地损坏副本（默认回收站），云端收藏不动，视频回到未归档 */
  const clearDamaged = async () => {
    if (damagedVideos.length === 0) return
    setClearingDamaged(true)
    try {
      const counts = await Promise.all(damagedVideos.map((video) => bridge.discardDamagedCopies(video.bvid)))
      const deleted = counts.reduce((sum, count) => sum + count, 0)
      toast(`已清除 ${deleted} 个损坏副本`)
      setPendingDamagedClear(false)
      onLibraryChanged()
      await cloud.loadVideos(active.fid, true)
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error))
    } finally {
      setClearingDamaged(false)
    }
  }

  const confirmDowngrade = async () => {
    if (!pendingDowngrade) return
    const prompt = pendingDowngrade
    setPendingDowngrade(null)
    await prompt.onConfirm()
  }

  const selectQuality = async (quality: DownloadQuality | null) => {
    if (!qualityTarget) return
    const chosen = quality ?? downloadPrefs.defaultQuality
    const target = qualityTarget
    const ok = await downloadPrefs.setOverride(target.video.bvid, quality)
    if (!ok) {
      toast('保存画质失败')
      return
    }
    setQualityTarget(null)
    if (target.action === 'archive') {
      toast(quality ? `按 ${DOWNLOAD_QUALITY_LABELS[quality]} 归档` : '按默认画质归档')
      await archiveVideoDirect(target.video, chosen)
    }
  }

  const renderedItems = filteredItems.slice(0, renderCount)
  const hasMore = renderCount < filteredItems.length
  const singleDowngrade = pendingDowngrade?.videos.length === 1 ? pendingDowngrade.videos[0] : null

  return (
    <div data-cloud-state={cloud.status} data-cloud-scenario={cloud.scenario} className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-start justify-between gap-4">
        {/* flex-1 + min-w-0：标题块让出空间，动作组永远留在同一行（换行会让页头多出整行空白） */}
        <div className="min-w-0 flex-1">
          <div className="micro flex items-center gap-2 text-ink-muted">
            <span>云端 · B 站收藏夹</span>
            {cloud.isMock && (
              <span className="rounded-xs border border-line px-1.5 py-0.5 text-[11px] tracking-normal text-ink-muted">
                MOCK
              </span>
            )}
          </div>
          <h2 className="mt-1 text-[22px] font-semibold leading-[1.3] tracking-[0.01em] text-ink">{active.title}</h2>
          {/* 单行不换行：宽度不够时右端截断（最近同步先让位），绝不折成两行 */}
          <div className="mt-1 flex items-center gap-2 overflow-hidden whitespace-nowrap text-[12px] leading-[1.45] text-ink-muted nums">
            <span className="mono shrink-0">fid {active.fid}</span>
            <Divider />
            <span className="shrink-0">云端 {active.mediaCount} 个视频</span>
            <Divider />
            <span className="shrink-0">本地 {archivedNow} 个</span>
            {damagedNow > 0 && (
              <>
                <Divider />
                <span className="shrink-0">损坏 {damagedNow} 个</span>
              </>
            )}
            {missing > 0 && (
              <>
                <Divider />
                <span className="shrink-0">还差 {missing} 个</span>
              </>
            )}
            {active.lastSyncedAt && (
              <>
                <Divider />
                <span className="shrink-0">最近同步 {fmtDateTimeShort(active.lastSyncedAt)}</span>
              </>
            )}
          </div>
        </div>

        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
          {activeDownloadCount > 0 && (
            <Button variant="ghost" onClick={() => void pauseAllDownloads()}>
              全部暂停
            </Button>
          )}
          {pausedCount > 0 && !pausingAll && (
            <Button variant="ghost" onClick={resumeAllDownloads}>
              全部继续
            </Button>
          )}
          {cancelableCount > 0 && (
            <Button variant="ghost" onClick={() => void cancelAllDownloads()}>
              全部取消（{cancelableCount}）
            </Button>
          )}
          {/* 整夹归档进行中时不再留灰色占位按钮：既占宽把动作组挤到第二行，又容易被误读为卡死 */}
          {!fullyArchived && !syncing && !downloadsActive && (
            <Button
              variant="solid"
              onClick={() => void archiveFavorite()}
              disabled={cloud.refreshing || preflight.probing}
            >
              {batchChecking
                ? `检查画质… ${preflight.progress?.done ?? 0}/${preflight.progress?.total ?? 0}`
                : missing > 0 && archivedNow > 0
                  ? `补归档 ${missing} 个`
                  : '归档此夹'}
            </Button>
          )}
          {!downloadsActive && damagedVideos.length > 0 && (
            <>
              <Button variant="ghost" onClick={() => void repairDamaged()} disabled={preflight.probing}>
                <RotateCcw className="size-3" aria-hidden />
                重新归档损坏（{damagedVideos.length}）
              </Button>
              <Button variant="ghost" onClick={() => setPendingDamagedClear(true)}>
                <Trash2 className="size-3" aria-hidden />
                清除损坏（{damagedVideos.length}）
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            onClick={() => void cloud.refreshFavorite(active.fid)}
            disabled={busy || !videoState || videoState.status === 'loading'}
          >
            重新扫描此夹
          </Button>
        </div>
      </header>

      {qualityTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/25 p-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setQualityTarget(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`选择归档画质：${qualityTarget.video.title}`}
            className="w-full max-w-[560px]"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <CloudQualityPanel
              video={qualityTarget.video}
              defaultQuality={downloadPrefs.defaultQuality}
              override={downloadPrefs.overrides[qualityTarget.video.bvid] ?? null}
              probe={probe.states[qualityTarget.video.bvid]}
              onRetry={() => void probe.probe(qualityTarget.video.bvid, true)}
              onSelect={(quality) => void selectQuality(quality)}
              onCancel={() => setQualityTarget(null)}
            />
          </div>
        </div>
      )}

      <section className="mt-3 flex min-h-0 flex-1 flex-col">
        {/* 搜索 + 状态筛选同一行：搜索在左，计数其后，芯片组居右；整行固定不滚动 */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3">
          <SearchField value={view.query} onChange={changeQuery} className="w-[280px]" />
          <div className="text-[11px] leading-[1.3] tracking-[0.06em] text-ink-muted nums">
            {filtering
              ? `显示 ${filteredItems.length} / ${videoState?.items.length ?? 0} 条`
              : `共 ${active.mediaCount} 条`}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <SortMenu value={view.sort} options={CLOUD_SORT_OPTIONS} onChange={changeSort} />
            <div className="flex flex-wrap items-center gap-1.5">
              {STATUS_FILTERS.map((filter) => (
                <FilterChip
                  key={filter.key}
                  active={view.filters.has(filter.key)}
                  onClick={() => toggleStatus(filter.key)}
                >
                  {filter.label}
                </FilterChip>
              ))}
            </div>
          </div>
        </div>

        {/* 唯一滚动区域：视频网格（滚动位置进内存记忆） */}
        <div
          ref={gridRef}
          className="min-h-0 flex-1 overflow-y-auto pb-4 pt-1"
          onScroll={(event) => {
            if (restoringScrollRef.current) return
            if (activeFid != null) rememberScrollTop('cloud', activeFid, event.currentTarget.scrollTop)
          }}
        >
          {!videoState || videoState.status === 'loading' ? (
            <VideoSkeleton count={Math.min(Math.max(active.mediaCount, 4), 12)} />
          ) : videoState.status === 'error' ? (
            <div className="paper-card mt-2 flex flex-col items-center gap-3 rounded-md px-6 py-10 text-center">
              <div className="micro tracking-[0.2em] text-ink-muted">CLOUD VIDEOS FAILED</div>
              <p className="max-w-[52ch] text-[12.5px] leading-5 text-ink-soft">{videoState.error}</p>
              <Button variant="ghost" onClick={() => void cloud.loadVideos(active.fid, true)}>
                重试
              </Button>
            </div>
          ) : videoState.items.length === 0 ? (
            <div className="paper-card mt-2 flex flex-col items-center gap-3 rounded-md px-6 py-10 text-center">
              <div className="micro tracking-[0.2em] text-ink-muted">EMPTY CLOUD FAVORITE</div>
              <p className="text-[12.5px] text-ink-soft">这个云端收藏夹里还没有视频。</p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="paper-card mt-2 flex flex-col items-center gap-3 rounded-md px-6 py-10 text-center">
              <div className="micro tracking-[0.2em] text-ink-muted">NO MATCH</div>
              <p className="text-[12.5px] text-ink-soft">没有符合筛选的视频</p>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-5">
              {renderedItems.map((video, index) => (
                <CloudVideoCard
                  key={video.bvid || `invalid-${index}`}
                  fid={active.fid}
                  video={video}
                  download={cloud.downloads[video.bvid]}
                  quality={downloadPrefs.effectiveQuality(video.bvid)}
                  qualityOverride={
                    downloadPrefs.manualVideoQuality ? (downloadPrefs.overrides[video.bvid] ?? null) : null
                  }
                  enterDelay={Math.min(index, 12) * 40}
                  checking={checkingBvid === video.bvid}
                  onArchive={() => void archiveVideo(video)}
                  onPause={() => void cloud.pauseDownload(video.bvid)}
                  onCancel={() => void cancelVideo(video.bvid)}
                />
              ))}
            </div>
          )}
          {hasMore && <div ref={sentinelRef} aria-hidden className="h-px w-full" />}
        </div>
      </section>

      {pendingDowngrade && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/25 p-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPendingDowngrade(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={pendingDowngrade.videos.length === 1 ? '确认按 720P 归档' : '确认按 720P 归档多个视频'}
            className="w-full max-w-[520px] rounded-md border border-line bg-paper p-4"
            onMouseDown={(event) => event.stopPropagation()}
          >
            {singleDowngrade ? (
              <>
                <div className="text-[14px] font-medium leading-[1.45] text-ink">
                  《{singleDowngrade.title}》只有 {DOWNLOAD_QUALITY_LABELS[singleDowngrade.quality]}
                </div>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                  该视频最高只有 {DOWNLOAD_QUALITY_LABELS[singleDowngrade.quality]}，继续归档将按{' '}
                  {DOWNLOAD_QUALITY_LABELS[singleDowngrade.quality]} 保存。
                </p>
              </>
            ) : (
              <>
                <div className="text-[14px] font-medium leading-[1.45] text-ink">
                  有 <span className="nums">{pendingDowngrade.videos.length}</span> 个视频只有 720P
                </div>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                  这些视频最高只有 720P，继续归档将按 720P 保存；其余视频不受影响。
                </p>
                <ul className="mt-2 max-h-[168px] overflow-y-auto rounded-sm border border-line px-3 py-1.5">
                  {pendingDowngrade.videos.map((video) => (
                    <li key={video.bvid} className="flex items-baseline justify-between gap-3 py-0.5">
                      <span className="clamp-1 text-[12px] leading-5 text-ink">{video.title}</span>
                      <span className="mono shrink-0 text-[11px] leading-5 text-ink-muted">{video.bvid}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button variant="ghost" onClick={() => setPendingDowngrade(null)}>
                取消
              </Button>
              <Button variant="solid" onClick={() => void confirmDowngrade()}>
                继续归档
              </Button>
            </div>
          </div>
        </div>
      )}

      {pendingDamagedClear && damagedVideos.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/25 p-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !clearingDamaged) setPendingDamagedClear(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="确认清除损坏副本"
            className="w-full max-w-[520px] rounded-md border border-line bg-paper p-4"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="text-[14px] font-medium leading-[1.45] text-ink">确认清除损坏副本</div>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              将把 <span className="nums">{damagedVideos.length}</span>{' '}
              个视频的本地损坏副本按设置里的「删除归档」方式移除（默认进系统回收站，可反悔），云端收藏不受影响；
              清除后它们回到「未归档」，可再点「补归档」重新下载。
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button variant="ghost" disabled={clearingDamaged} onClick={() => setPendingDamagedClear(false)}>
                取消
              </Button>
              <Button variant="solid" disabled={clearingDamaged} onClick={() => void clearDamaged()}>
                {clearingDamaged ? '清除中…' : '确认清除'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Divider() {
  return <span aria-hidden className="h-3 w-px shrink-0 bg-line-strong" />
}

function CloudState({
  icon,
  label,
  detail,
  action
}: {
  icon: ReactNode
  label: string
  detail: string
  action?: ReactNode
}) {
  return (
    <div className="flex h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <div className="text-ink-muted">{icon}</div>
      <div className="micro tracking-[0.2em] text-ink-muted">{label}</div>
      <p className="max-w-[52ch] text-[13px] leading-6 text-ink-soft">{detail}</p>
      {action}
    </div>
  )
}

function CloudSkeleton() {
  return (
    <div aria-busy>
      <div className="animate-pulse">
        <div className="h-3 w-32 rounded-xs bg-paper-sunk" />
        <div className="mt-3 h-6 w-72 rounded-xs bg-paper-sunk" />
        <div className="mt-3 h-3 w-96 max-w-full rounded-xs bg-paper-sunk" />
      </div>
      <VideoSkeleton count={8} />
    </div>
  )
}

function VideoSkeleton({ count }: { count: number }) {
  return (
    <div aria-busy className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-5 animate-pulse">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="overflow-hidden rounded-md border border-line bg-paper">
          <div className="aspect-video bg-paper-sunk" />
          <div className="space-y-2 p-3">
            <div className="h-3 w-4/5 rounded-xs bg-paper-sunk" />
            <div className="h-3 w-1/2 rounded-xs bg-paper-sunk" />
            <div className="h-8 w-full rounded-md bg-paper-sunk/70" />
          </div>
        </div>
      ))}
    </div>
  )
}
