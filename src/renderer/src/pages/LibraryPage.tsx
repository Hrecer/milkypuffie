import { motion, useReducedMotion } from 'motion/react'
import { CheckSquare, RotateCcw, RotateCw, Square, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { FilterChip } from '@/components/ui/filter-chip'
import { SearchField } from '@/components/ui/search-field'
import { SortMenu } from '@/components/ui/sort-menu'
import { EmptyState } from '@/components/EmptyState'
import { ProblemNotice } from '@/components/ProblemNotice'
import { VideoCard } from '@/components/VideoCard'
import { useToast } from '@/components/Toast'
import type { DownloadPreferences } from '@/hooks/useDownloadPreferences'
import { countOutcomes } from '@/hooks/useCloudFavorites'
import type { useCloudFavorites } from '@/hooks/useCloudFavorites'
import type { useLibrary } from '@/hooks/useLibrary'
import { bridge, isDesktop } from '@/lib/env'
import { fmtDate, fmtSize } from '@/lib/format'
import { LIBRARY_SORT_OPTIONS, sortLibraryVideos, type LibrarySortKey } from '@/lib/library'
import { localViewOf, rememberLocalDamagedOnly, rememberLocalSort, rememberScrollTop, scrollTopOf } from '@/lib/viewMemory'
import { useUiStore } from '@/store/ui'
import type { DeleteVideoEntry, LibraryIndex, VideoEntry } from '../../../shared/types'

interface LibraryPageProps {
  library: ReturnType<typeof useLibrary>
  downloadPrefs: DownloadPreferences
  cloud: ReturnType<typeof useCloudFavorites>
}

/** 收藏夹页：页头 + 问题条 + 卡片网格 */
export function LibraryPage({ library, downloadPrefs, cloud }: LibraryPageProps) {
  const { favId } = useParams<{ favId?: string }>()
  const navigate = useNavigate()
  const toast = useToast()
  const reduced = useReducedMotion()
  const problemDismissed = useUiStore((s) => s.problemDismissed)
  const dismissProblem = useUiStore((s) => s.dismissProblem)

  const { state, reload } = library
  const index = state.index

  const activeFav = useMemo(() => {
    if (!index) return null
    const parsed = Number(favId)
    return index.favorites.find((f) => f.fid === parsed) ?? index.favorites[0] ?? null
  }, [index, favId])

  const onOpen = useCallback(
    (video: VideoEntry) => {
      if (!activeFav) return
      navigate(`/play/${activeFav.fid}/${video.bvid}`)
    },
    [navigate, activeFav]
  )

  /** 修复损坏视频（页头批量或卡片单个）：先入云端统一归档队列，再跳到云端页看进度。
   * toast 只报真正下完的条数，中途暂停/取消不算「已全部重新归档」。 */
  const onRepairDamaged = useCallback(
    (videos: VideoEntry[]) => {
      if (!activeFav || videos.length === 0) return
      const fid = activeFav.fid
      void (async () => {
        // 先同步入队：repairVideo 在首个 await 前完成队列登记与下载态更新，随后跳转时云端卡片已能显示等待/下载中
        const pending = Promise.allSettled(
          videos.map((video) => cloud.repairVideo(fid, video.bvid, downloadPrefs.effectiveQuality(video.bvid)))
        )
        navigate(`/cloud/${fid}`)
        const results = await pending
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
        reload()
      })()
    },
    [activeFav, cloud, downloadPrefs, navigate, toast, reload]
  )

  /** 损坏卡单个「重新归档」：留在本地页，但走云端统一归档队列（云端页可见进度） */
  const onRepairSingle = useCallback(
    async (video: VideoEntry) => {
      if (!activeFav) return
      try {
        const outcome = await cloud.repairVideo(
          activeFav.fid,
          video.bvid,
          downloadPrefs.effectiveQuality(video.bvid)
        )
        if (outcome === 'done') {
          toast(`已重新归档 ${video.bvid}`)
          reload()
        }
      } catch (err) {
        toast(`重新归档失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [activeFav, cloud, downloadPrefs, toast, reload]
  )

  /** 云端归档队列里正在等待/下载的 BV：本地损坏卡用它显示「归档中」并防止重复点击 */
  const repairingBvids = useMemo(() => {
    const set = new Set<string>()
    for (const [bvid, download] of Object.entries(cloud.downloads)) {
      if (download.state === 'waiting' || download.state === 'downloading') set.add(bvid)
    }
    return set
  }, [cloud.downloads])

  if (state.error) {
    return (
      <EmptyState
        kind="error"
        detail={state.error}
        roots={index?.roots.map((root) => root.path)}
        onRetry={reload}
      />
    )
  }
  if (!index) return <LoadingSkeleton />
  if (index.favorites.length === 0) {
    return <EmptyState kind="empty" />
  }
  // 根路径落到第一个收藏夹
  if (!favId) return <Navigate to={`/fav/${index.favorites[0]!.fid}`} replace />
  if (!activeFav) return <EmptyState kind="empty" />

  return (
    <FavoriteView
      index={index}
      fav={activeFav}
      reduced={Boolean(reduced)}
      problemDismissed={problemDismissed}
      onDismissProblem={dismissProblem}
      onRescan={reload}
      onOpen={onOpen}
      repairingBvids={repairingBvids}
      onRepairDamaged={onRepairDamaged}
      onRepairSingle={onRepairSingle}
    />
  )
}

/** 一次性的视图状态：按收藏夹初始化，渲染阶段就拿到记忆值，首帧即正确 */
interface LocalViewState {
  fid: number
  query: string
  damagedOnly: boolean
  sort: LibrarySortKey
}

function localViewStateFor(fid: number): LocalViewState {
  const saved = localViewOf(fid)
  return { fid, query: '', damagedOnly: saved.damagedOnly, sort: saved.sort }
}

interface FavoriteViewProps {
  index: LibraryIndex
  fav: LibraryIndex['favorites'][number]
  reduced: boolean
  problemDismissed: boolean
  onDismissProblem: () => void
  onRescan: () => void
  onOpen: (video: VideoEntry) => void
  /** 云端队列里正在修复（等待/下载中）的 BV */
  repairingBvids: Set<string>
  /** 批量修复损坏：先入云端队列再跳云端页 */
  onRepairDamaged: (videos: VideoEntry[]) => void
  /** 单个损坏卡修复：入云端队列但留在本地页 */
  onRepairSingle: (video: VideoEntry) => void
}

function FavoriteView({
  index,
  fav,
  reduced,
  problemDismissed,
  onDismissProblem,
  onRescan,
  onOpen,
  repairingBvids,
  onRepairDamaged,
  onRepairSingle
}: FavoriteViewProps) {
  const toast = useToast()
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /** 搜索词 + 「只看损坏」+ 排序：只收窄网格展示，不改动底层数据与勾选集合 */
  const [view, setView] = useState<LocalViewState>(() => localViewStateFor(fav.fid))
  // 切夹：渲染阶段同步换视图（搜索清空、筛选/排序取记忆值），首帧就不闪
  if (view.fid !== fav.fid) setView(localViewStateFor(fav.fid))
  const changeSort = (next: LibrarySortKey) => {
    setView({ ...view, sort: next })
    rememberLocalSort(fav.fid, next)
  }

  const toggleDamagedOnly = () => {
    const next = !view.damagedOnly
    setView({ ...view, damagedOnly: next })
    rememberLocalDamagedOnly(fav.fid, next)
  }

  const changeQuery = (next: string) => setView((prev) => ({ ...prev, query: next }))

  /** 网格滚动记忆：进入时恢复（夹内列表一次渲染完，直接 clamp），滚动时实时保存 */
  const gridRef = useRef<HTMLDivElement | null>(null)
  /** 程序化对位期间的 scroll 事件不算用户滚动，不能把 clamp 后的值写回记忆 */
  const restoringScrollRef = useRef(false)
  useLayoutEffect(() => {
    const el = gridRef.current
    if (!el) return
    const target = scrollTopOf('local', fav.fid) ?? 0
    restoringScrollRef.current = true
    el.scrollTop = Math.min(target, Math.max(0, el.scrollHeight - el.clientHeight))
    const raf = requestAnimationFrame(() => {
      restoringScrollRef.current = false
    })
    return () => cancelAnimationFrame(raf)
  }, [fav.fid])
  /** 待确认删除的列表（批量勾选或单个清除共用同一个确认弹窗） */
  const [pendingClear, setPendingClear] = useState<VideoEntry[] | null>(null)
  const [deleting, setDeleting] = useState(false)

  const totalSize = fav.videos.reduce((sum, v) => sum + (v.sizeBytes ?? 0), 0)
  const latest = fav.videos.reduce((max, v) => (v.favTime > max ? v.favTime : max), 0)
  const problems = index.problems
  const damagedVideos = useMemo(() => fav.videos.filter((video) => video.damaged), [fav.videos])

  const filteredVideos = useMemo(() => {
    const q = view.query.trim().toLowerCase()
    const base = fav.videos.filter((video) => {
      if (view.damagedOnly && !video.damaged) return false
      if (!q) return true
      return (
        video.title.toLowerCase().includes(q) ||
        video.upper.toLowerCase().includes(q) ||
        video.bvid.toLowerCase().includes(q)
      )
    })
    return sortLibraryVideos(base, view.sort)
  }, [fav.videos, view])

  const selectedVideos = useMemo(
    () => fav.videos.filter((video) => selected.has(video.bvid)),
    [fav.videos, selected]
  )
  const pendingBytes = (pendingClear ?? []).reduce((sum, v) => sum + (v.sizeBytes ?? 0), 0)

  const toggleSelect = useCallback((video: VideoEntry) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(video.bvid)) next.delete(video.bvid)
      else next.add(video.bvid)
      return next
    })
  }, [])

  const exitSelecting = useCallback(() => {
    setSelecting(false)
    setSelected(new Set())
  }, [])

  const clearVideos = useCallback(async () => {
    if (!pendingClear || pendingClear.length === 0) return
    setDeleting(true)
    try {
      const entries: DeleteVideoEntry[] = pendingClear.map((video) => ({
        rootId: video.rootId,
        relDir: video.relDir
      }))
      const deleted = await bridge.deleteVideos(entries)
      toast(`已删除 ${deleted} 个视频`)
      setPendingClear(null)
      exitSelecting()
      onRescan()
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err))
    } finally {
      setDeleting(false)
    }
  }, [pendingClear, toast, exitSelecting, onRescan])

  const selectAll = () => setSelected(new Set(filteredVideos.map((video) => video.bvid)))

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 页头 + 选择工具栏固定不动；只有下方网格区域自己滚动 */}
      <div className="shrink-0 pb-4">
        <header className="flex items-baseline justify-between gap-4">
          <h2 className="min-w-0 flex-1 text-[22px] font-semibold leading-[1.3] tracking-[0.01em] text-ink">{fav.name}</h2>
          <div className="flex shrink-0 items-center gap-3">
            {selecting && (
              <span className="text-[12px] leading-[1.45] text-ink-muted nums">
                已勾选 {selected.size} 个
              </span>
            )}
            <div className="flex items-baseline gap-3 text-[12px] leading-[1.45] tracking-[0.01em] text-ink-muted nums">
              <span>
                {filteredVideos.length < fav.videos.length
                  ? `${filteredVideos.length} / ${fav.videos.length} 个视频`
                  : `${fav.videos.length} 个视频`}
              </span>
              {totalSize > 0 && <span aria-hidden className="h-3 w-px bg-line-strong" />}
              {totalSize > 0 && <span>{fmtSize(totalSize)}</span>}
              {latest > 0 && <span aria-hidden className="h-3 w-px bg-line-strong" />}
              {latest > 0 && <span>最近收藏 {fmtDate(new Date(latest * 1000).toISOString())}</span>}
            </div>
            {damagedVideos.length > 0 && (
              <>
                <Button variant="ghost" onClick={() => onRepairDamaged(damagedVideos)}>
                  <RotateCcw className="size-3" aria-hidden />
                  重新归档损坏（{damagedVideos.length}）
                </Button>
                <Button variant="ghost" onClick={() => setPendingClear(damagedVideos)}>
                  <Trash2 className="size-3" aria-hidden />
                  清除损坏（{damagedVideos.length}）
                </Button>
              </>
            )}
            {isDesktop && fav.videos.length > 0 && (
              <Button
                variant={selecting ? 'solid' : 'ghost'}
                aria-pressed={selecting}
                onClick={() => (selecting ? exitSelecting() : setSelecting(true))}
              >
                {selecting ? <CheckSquare className="size-3" aria-hidden /> : <Square className="size-3" aria-hidden />}
                {selecting ? '退出选择' : '批量选择'}
              </Button>
            )}
            <Button variant="ghost" onClick={onRescan}>
              <RotateCw className="size-3" aria-hidden />
              重新扫描
            </Button>
          </div>
        </header>

        {fav.videos.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <SearchField value={view.query} onChange={changeQuery} className="w-[240px]" />
            <FilterChip active={view.damagedOnly} onClick={toggleDamagedOnly}>
              只看损坏
            </FilterChip>
            <div className="ml-auto">
              <SortMenu value={view.sort} options={LIBRARY_SORT_OPTIONS} onChange={changeSort} />
            </div>
          </div>
        )}

        {selecting && fav.videos.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="ghost" onClick={selectAll} disabled={filteredVideos.length === 0 || filteredVideos.every((video) => selected.has(video.bvid))}>
              全选
            </Button>
            <Button
              variant="ghost"
              onClick={() => setSelected(new Set())}
              disabled={selected.size === 0}
            >
              清空勾选
            </Button>
            <Button
              variant="solid"
              disabled={selected.size === 0 || deleting}
              onClick={() => setPendingClear(selectedVideos)}
            >
              <Trash2 className="size-3" aria-hidden />
              删除勾选（{selected.size}）
            </Button>
          </div>
        )}

        {problems.length > 0 && !problemDismissed && (
          <ProblemNotice
            problems={problems}
            onRescan={() => {
              onDismissProblem()
              onRescan()
            }}
            className="mt-4"
          />
        )}
      </div>

      {/* 唯一滚动区域：视频网格（滚动位置进内存记忆） */}
      <div
        ref={gridRef}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => {
            if (restoringScrollRef.current) return
            rememberScrollTop('local', fav.fid, event.currentTarget.scrollTop)
          }}
      >
        {fav.videos.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <div className="micro tracking-[0.2em] text-ink-muted">EMPTY FOLDER</div>
            <p className="text-[13px] text-ink-soft">这个收藏夹还没有归档视频</p>
          </div>
        ) : filteredVideos.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <div className="micro tracking-[0.2em] text-ink-muted">NO MATCH</div>
            <p className="text-[13px] text-ink-soft">没有符合筛选的视频</p>
          </div>
        ) : (
          <motion.div
            key={fav.fid}
            initial={reduced ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.2, 0.7, 0.2, 1] }}
            className="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-5 pb-4 pt-2"
          >
            {filteredVideos.map((video, i) => (
              <VideoCard
                key={video.bvid}
                fav={fav}
                video={video}
                enterDelay={reduced ? 0 : Math.min(i, 12) * 40}
                selecting={selecting}
                selected={selected.has(video.bvid)}
                onToggleSelect={toggleSelect}
                redownloading={repairingBvids.has(video.bvid)}
                onRedownload={(target) => void onRepairSingle(target)}
                onClear={(target) => setPendingClear([target])}
                onOpen={onOpen}
              />
            ))}
          </motion.div>
        )}
      </div>

      {pendingClear && pendingClear.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/25 p-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deleting) setPendingClear(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="确认删除归档"
            className="w-full max-w-[520px] rounded-md border border-line bg-paper p-4"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[14px] font-medium leading-[1.45] text-ink">确认删除归档</div>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                  将删除 <span className="nums">{pendingClear.length}</span> 个视频
                  {pendingBytes > 0 && (
                    <>
                      （共 <span className="nums">{fmtSize(pendingBytes)}</span>）
                    </>
                  )}
                  ，含视频文件与全部元数据。删除方式在设置页「删除归档」中配置。
                </p>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button variant="ghost" disabled={deleting} onClick={() => setPendingClear(null)}>
                取消
              </Button>
              <Button variant="solid" disabled={deleting} onClick={() => void clearVideos()}>
                {deleting ? '删除中…' : '确认删除'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div aria-busy className="animate-pulse">
      <div className="h-6 w-56 rounded-xs bg-paper-sunk" />
      <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="overflow-hidden rounded-md border border-line bg-paper">
            <div className="aspect-video bg-paper-sunk" />
            <div className="space-y-2 p-3">
              <div className="h-3 w-4/5 rounded-xs bg-paper-sunk" />
              <div className="h-3 w-1/2 rounded-xs bg-paper-sunk" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
