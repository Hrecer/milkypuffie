import { ArrowLeft, Coins, ImageDown, MessageSquare, Play, Share2, Star, Subtitles, ThumbsUp } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { DanmakuList } from '@/components/DanmakuList'
import { EpisodeList } from '@/components/EpisodeList'
import { BvLink, UpperLink } from '@/components/VideoLinks'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useToast } from '@/components/Toast'
import { useArtPlayer } from '@/hooks/useArtPlayer'
import type { useLibrary } from '@/hooks/useLibrary'
import { bridge, mediaUrl } from '@/lib/env'
import { describeStatus, fmtCount, fmtDuration, fmtSize, fmtUnixDateTime, joinRel } from '@/lib/format'
import { useUiStore } from '@/store/ui'
import type { FavoriteFolder, VideoEntry } from '../../../shared/types'

interface PlayerPageProps {
  library: ReturnType<typeof useLibrary>
}

/**
 * 播放页。
 * 沿用列表页的纸色/墨色/奶金，只有播放器本体是黑的——不额外造一套深色主题。
 */
export function PlayerPage({ library }: PlayerPageProps) {
  const { favId, bvid } = useParams<{ favId: string; bvid: string }>()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()

  const danmakuVisible = useUiStore((s) => s.danmakuVisible)
  const toggleDanmaku = useUiStore((s) => s.toggleDanmaku)

  const found = useMemo(() => {
    const index = library.state.index
    if (!index) return null
    const fav: FavoriteFolder | undefined = index.favorites.find((f) => String(f.fid) === favId)
    const video: VideoEntry | undefined = fav?.videos.find((v) => v.bvid === bvid)
    if (!fav || !video) return null
    return { fav, video }
  }, [library.state.index, favId, bvid])

  const pageCount = found?.video.pages.length ?? 0
  const rawP = Number(params.get('p') ?? '1')
  const activeIndex =
    Number.isFinite(rawP) && rawP >= 1 ? Math.min(Math.floor(rawP) - 1, Math.max(pageCount - 1, 0)) : 0

  const onBack = () => {
    if (found) navigate(`/fav/${found.fav.fid}`)
    else navigate(-1)
  }

  // 快捷键：Esc 返回列表，D 切弹幕（输入框聚焦时不触发）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (e.key === 'Escape') onBack()
      if (e.key === 'd' || e.key === 'D') toggleDanmaku()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!found) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <div className="micro tracking-[0.2em] text-ink-muted">NOT FOUND</div>
        <p className="text-[13px] text-ink-soft">所有已登记数据目录中都没有这个视频（归档可能被移动）</p>
        <Button variant="ghost" onClick={onBack}>
          返回
        </Button>
      </div>
    )
  }

  const setPage = (i: number) => {
    const next = new URLSearchParams(params)
    next.set('p', String(i + 1))
    setParams(next, { replace: true })
  }

  return (
    <PlayerContent
      fav={found.fav}
      video={found.video}
      activeIndex={activeIndex}
      danmakuVisible={danmakuVisible}
      onBack={onBack}
      onSelectPage={setPage}
    />
  )
}

interface PlayerContentProps {
  fav: FavoriteFolder
  video: VideoEntry
  activeIndex: number
  danmakuVisible: boolean
  onBack: () => void
  onSelectPage: (index: number) => void
}

/** 播放页主体：hooks 在子组件里无条件调用，避免条件分支后调用 hook */
function PlayerContent({ video, activeIndex, danmakuVisible, onBack, onSelectPage }: PlayerContentProps) {
  const toast = useToast()
  const synchronous = useUiStore((s) => s.danmakuSynchronous)
  const volume = useUiStore((s) => s.volume)
  const setVolume = useUiStore((s) => s.setVolume)

  const status = describeStatus(video.status, video.statusMessage)
  const playable = video.pages.length > 0
  const containerRef = useRef<HTMLDivElement | null>(null)
  const { artRef, ready } = useArtPlayer({
    containerRef,
    rootId: video.rootId,
    base: video.relDir,
    pages: video.pages,
    activeIndex,
    danmaku: { visible: danmakuVisible, synchronous },
    volume,
    onVolumeChange: setVolume,
    onDanmakuClick: (text) => {
      void navigator.clipboard
        .writeText(text)
        .then(() => toast(`已复制弹幕：${text.slice(0, 20)}${text.length > 20 ? '…' : ''}`))
        .catch(() => toast('复制失败'))
    },
    enabled: playable
  })
  const activePage = video.pages[activeIndex]

  // 导出封面：左键存盘（Windows 保存对话框）、右键复制到剪贴板。
  // 图片就是归档目录里的本地封面文件，不重新生成。
  const coverRel = video.cover ? joinRel(video.relDir, video.cover) : null
  const loadCoverDataUrl = async (): Promise<{ dataUrl: string; mime: string } | null> => {
    if (!coverRel) {
      toast('这个视频没有本地封面')
      return null
    }
    const buf = await (await fetch(mediaUrl(video.rootId, coverRel))).arrayBuffer()
    const bytes = new Uint8Array(buf)
    // 按文件头嗅探真实格式：封面扩展名可能是 .jpg 但内容是 PNG
    const isPng = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    const isJpg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8
    const isWebp =
      bytes.length > 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    const mime = isPng ? 'image/png' : isWebp ? 'image/webp' : isJpg ? 'image/jpeg' : 'image/png'
    const blob = new Blob([bytes], { type: mime })
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    return { dataUrl, mime }
  }
  const exportCover = async () => {
    try {
      const cover = await loadCoverDataUrl()
      if (!cover) return
      const ext = cover.mime === 'image/png' ? 'png' : cover.mime === 'image/webp' ? 'webp' : 'jpg'
      const base = `${video.title} - ${video.bvid}`.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
      const saved = await bridge.saveTitleImage(cover.dataUrl, `${base}.${ext}`)
      if (saved) toast(`已导出：${saved}`)
    } catch {
      toast('导出失败')
    }
  }
  const copyCover = async () => {
    try {
      const cover = await loadCoverDataUrl()
      if (!cover) return
      await bridge.copyTitleImage(cover.dataUrl)
      toast('封面已复制')
    } catch {
      toast('复制失败')
    }
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_312px] items-start gap-6">
      <div className="min-w-0">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="icon" size="icon" onClick={onBack} aria-label="返回列表" className="mt-0.5 shrink-0">
                  <ArrowLeft className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">返回列表 · Esc</TooltipContent>
            </Tooltip>
            <div className="min-w-0 flex-1">
              <h1 className="clamp-2 text-[26px] font-semibold leading-[1.3] text-ink">{video.title}</h1>
              <div className="mt-2 flex items-center gap-x-3 text-[15px] leading-[1.3] text-ink-muted">
                <UpperLink upper={video.upper} upperId={video.upperId} className="text-[15px] text-inherit" />
                {status && <Badge tone={status.tone}>{status.label}</Badge>}
                <span aria-hidden className="h-4 w-px bg-line-strong" />
                <BvLink bvid={video.bvid} className="text-[15px] text-inherit" />
                <span aria-hidden className="h-4 w-px bg-line-strong" />
                <span className="nums">{fmtDuration(video.duration)}</span>
                {video.quality && <span>{video.quality}</span>}
                {video.sizeBytes ? <span className="nums">{fmtSize(video.sizeBytes)}</span> : null}
                {video.stat && (
                  <>
                    <span aria-hidden className="h-4 w-px bg-line-strong" />
                    <span className="inline-flex items-center gap-1 nums" title={`播放 ${video.stat.view}`}>
                      <Play className="size-4" aria-hidden />
                      {fmtCount(video.stat.view)}
                    </span>
                    <span className="inline-flex items-center gap-1 nums" title={`弹幕 ${video.stat.danmaku}`}>
                      <Subtitles className="size-4" aria-hidden />
                      {fmtCount(video.stat.danmaku)}
                    </span>
                  </>
                )}
                {video.pubTime ? (
                  <>
                    <span aria-hidden className="h-4 w-px bg-line-strong" />
                    <span className="nums">{fmtUnixDateTime(video.pubTime)}</span>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        </header>

        <div className="relative mt-5 overflow-hidden rounded-lg border border-line bg-ink">
          <div className="relative aspect-video">
            <div ref={containerRef} className="size-full" />
            {!playable && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                <div className="micro tracking-[0.2em] text-ink-inverse/45">NO MEDIA</div>
                <p className="text-[12.5px] text-ink-inverse/70">这个视频还没有下载完成的文件</p>
              </div>
            )}
          </div>
        </div>

        {playable && (
          <VideoInfoCard
            video={video}
            onExportCover={exportCover}
            onCopyCover={copyCover}
          />
        )}

        {(video.desc || video.tags.length > 0) && <VideoDescription desc={video.desc} tags={video.tags} />}
      </div>

      {playable && (
        <div className="sticky top-0 flex h-[calc(100vh-4rem)] flex-col gap-3">
          <EpisodeList pages={video.pages} activeIndex={activeIndex} onSelect={onSelectPage} />
          <div className="min-h-0 flex-1">
            <DanmakuList artRef={artRef} ready={ready} rootId={video.rootId} base={video.relDir} page={activePage} fill />
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * 视频数据卡片：互动五项 + 每分 P 数据 + 导出封面按钮，放视频下方、简介卡片之上。
 * 分 P 行是静态信息，不可点击、无选中态；切 P 只走右侧选集。
 */
function VideoInfoCard({
  video,
  onExportCover,
  onCopyCover
}: {
  video: VideoEntry
  onExportCover: () => Promise<void>
  onCopyCover: () => Promise<void>
}) {
  const stat = video.stat
  const stats = stat
    ? [
        { icon: ThumbsUp, label: '点赞', value: stat.like },
        { icon: MessageSquare, label: '评论', value: stat.reply },
        { icon: Star, label: '收藏', value: stat.favorite },
        { icon: Coins, label: '投币', value: stat.coin },
        { icon: Share2, label: '分享', value: stat.share }
      ]
    : []

  return (
    <section className="mt-4 overflow-hidden rounded-md border border-line bg-paper">
      {/* 第一区：互动五项 */}
      <div className="px-3 py-2.5">
        {stats.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {stats.map((s) => (
              <span key={s.label} className="inline-flex items-center gap-1.5 text-[13px] leading-[1.6] text-ink-soft">
                <s.icon className="size-4 text-ink-muted" aria-hidden />
                <span className="nums">{fmtCount(s.value)}</span>
                {s.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 第二区：视频数据 / 总计 / 分 P 数 / 导出封面 */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-y border-line px-3 py-2">
        <span className="text-[12.5px] text-ink-soft">
          视频数据
          {video.sizeBytes ? (
            <span className="ml-2 text-ink-muted">
              总计 <span className="nums">{fmtSize(video.sizeBytes)}</span>
            </span>
          ) : null}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[11.5px] text-ink-muted nums">{video.pages.length} 个分 P</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                onClick={() => void onExportCover()}
                onContextMenu={(e) => {
                  e.preventDefault()
                  void onCopyCover()
                }}
                className="h-7 rounded-[14px] px-2.5 text-[11.5px]"
              >
                <ImageDown className="size-3.5" aria-hidden />
                导出封面
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">左键导出图片 · 右键复制封面</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* 第三区：每个分 P 的静态信息 */}
      <div className="px-3 py-2.5">
        {video.pages.map((p) => (
          <div
            key={p.file}
            className="flex w-full items-baseline gap-2 px-1.5 py-1 text-[13px] leading-[1.6] text-ink-soft"
          >
            <span className="shrink-0 nums text-ink-muted">P{p.pageNo}</span>
            <span className="clamp-1 min-w-0 flex-1">{p.label}</span>
            <span className="shrink-0 nums text-ink-muted">
              {[fmtDuration(p.duration), p.width > 0 ? `${p.width}×${p.height}` : '', fmtSize(p.sizeBytes)]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 简介区：纸面卡片（与右侧选集/弹幕卡片样式一致），简介全文 + 底部标签胶囊 */
function VideoDescription({ desc, tags }: { desc: string; tags: string[] }) {
  return (
    <section className="mt-4 rounded-md border border-line bg-paper px-3 py-2.5">
      {desc && (
        <div className="whitespace-pre-wrap break-words text-[13px] leading-[1.7] text-ink-soft">{desc}</div>
      )}
      {tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {tags.map((tag) => (
            <span
              key={tag}
              className="rounded-pill bg-ink/6 px-3 py-1 text-[12px] leading-[1.4] text-ink-soft"
            >
              {tag}
            </span>
          ))}
        </div>
      )}
    </section>
  )
}
