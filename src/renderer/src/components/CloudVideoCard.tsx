import { useEffect, useRef, useState } from 'react'
import { Pause, Play, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BvLink, UpperLink } from '@/components/VideoLinks'
import { VideoCardShell } from '@/components/VideoCardShell'
import { useCloudCover } from '@/hooks/useCloudCover'
import { cloudCardStatus, type CloudCardStatus, type CloudDownloadProgress, type CloudVideo } from '@/lib/cloud'
import { fmtDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { DOWNLOAD_QUALITY_LABELS, type DownloadQuality } from '../../../shared/types'

const MB = 1048576

function mb(bytes: number): string {
  return (bytes / MB).toFixed(1)
}

/** 五色状态签（霓虹级高饱和实底 + 墨色字 + 1px 墨色描边）：绿=已归档，红=归档损坏，紫=下载中，橙=等待中，黄=未归档 */
const BADGE_TONE: Record<CloudCardStatus, string> = {
  damaged: 'bg-status-red text-ink',
  archived: 'bg-status-green text-ink',
  waiting: 'bg-status-orange text-ink',
  downloading: 'bg-status-violet text-ink',
  paused: 'bg-status-violet text-ink',
  idle: 'bg-status-yellow text-ink'
}

/**
 * 云端视频卡：整张卡直接复用 VideoCardShell。
 * 下载中在封面底部显示半透明进度条；等待/暂停通过状态签和按钮表达；
 * 失败不单独成态——错误只弹 toast，卡片回到未归档，点归档即重试。
 */
export function CloudVideoCard({
  fid,
  video,
  download,
  quality,
  qualityOverride,
  enterDelay = 0,
  checking = false,
  onArchive,
  onPause,
  onCancel
}: {
  fid: number
  video: CloudVideo
  download?: CloudDownloadProgress
  quality: DownloadQuality
  qualityOverride: DownloadQuality | null
  enterDelay?: number
  checking?: boolean
  onArchive: () => void
  onPause: () => void
  onCancel: () => void
}) {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const element = cardRef.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '300px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const cover = useCloudCover(fid, video.bvid, video.cover ?? null, visible)
  const status = cloudCardStatus(video, download)
  // 损坏看本地副本标记而不是状态签：修复期间状态签显示下载态，但副本在修好前仍是损坏的
  const damaged = video.damaged === true
  const waiting = status === 'waiting'
  const downloading = status === 'downloading'
  const paused = status === 'paused'
  /** 开始过下载（state.started）的暂停卡保留进度浮层；纯等待后暂停的不显示 */
  const showProgress = downloading || (paused && download?.started === true)
  const dataState = video.archived ? 'archived' : (download?.state ?? 'idle')
  // 下载中/暂停沿用本次任务实际档位（视频只有 720P 时会与设置档位不同）
  const displayQuality = download?.quality ?? quality
  const downgraded = download?.quality !== undefined && download.quality !== quality
  const qualityLabel = DOWNLOAD_QUALITY_LABELS[displayQuality]
  // 不带「画质 ·」前缀、默认档位不加「（默认）」：第三行只放档位本身，避免被截断
  const qualityText = damaged
    ? '本地副本损坏'
    : video.archived
      ? video.quality || '已归档'
      : video.invalid
        ? '不可用'
        : downgraded
          ? qualityLabel
          : qualityOverride
            ? `${qualityLabel}（单独）`
            : qualityLabel
  const stageText =
    download?.stage === 'parsing' ? '解析中' : download?.stage === 'merging' ? '合并中' : '下载中'
  const percent =
    download && download.totalBytes > 0
      ? Math.min(100, Math.round((download.downloadedBytes / download.totalBytes) * 100))
      : 0

  const statusText =
    status === 'damaged'
      ? '归档损坏'
      : status === 'archived'
        ? '已归档'
        : status === 'waiting'
          ? '等待中'
          : status === 'downloading'
            ? stageText
            : status === 'paused'
              ? '已暂停'
              : '未归档'

  const badgeTone = BADGE_TONE[status]

  return (
    <div ref={cardRef} className="w-full">
      <VideoCardShell
      title={video.title}
      cover={
        cover ? (
          <img src={cover} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
        ) : undefined
      }
      enterDelay={enterDelay}
      dataBvid={video.bvid}
      dataArchived={video.archived}
      dataState={dataState}
      overlays={
        <>
          <span
            title={download?.error}
            className={cn(
              'absolute left-2 top-2 inline-flex h-[18px] items-center rounded-xs border border-ink px-1.5 text-[11px] font-medium',
              badgeTone
            )}
          >
            {statusText}
          </span>

          {!showProgress && (
            <span className="absolute bottom-2 right-2 rounded-xs bg-ink/70 px-1.5 py-px font-mono text-[11px] leading-4 text-ink-inverse nums">
              {fmtDuration(video.duration)}
            </span>
          )}

          {showProgress && download && (
            <div className="absolute inset-x-0 bottom-0 bg-ink/65 px-2.5 pb-2 pt-1.5 text-ink-inverse">
              <div className="flex items-baseline justify-between gap-2 whitespace-nowrap text-[12px] leading-4">
                <span className="nums">
                  {paused || download.totalBytes > 0 ? `${percent}%` : stageText}
                </span>
                <span className="nums">
                  {mb(download.downloadedBytes)}
                  {download.totalBytes > 0 ? ` / ${mb(download.totalBytes)} MB` : ' MB'}
                </span>
                <span className="nums">
                  {paused
                    ? '已暂停'
                    : download.stage === 'merging' || download.stage === 'parsing'
                      ? '…'
                      : `${mb(download.speedBytesPerSecond)} MB/s`}
                </span>
              </div>
              <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-ink-inverse/25">
                <div className="h-full rounded-full bg-cream-strong" style={{ width: `${percent}%` }} />
              </div>
            </div>
          )}
        </>
      }
      footer={
        <div className="flex min-h-[34px] items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <UpperLink
              upper={video.upper}
              upperId={video.upperId}
              className="clamp-1 block text-[12px] leading-[1.35] text-ink-soft"
            />
            <BvLink bvid={video.bvid} className="mono clamp-1 block text-[11px] leading-[1.35] text-ink-muted" />
            <span className="clamp-1 mt-0.5 block text-[11.5px] leading-[1.35] text-ink-muted" data-quality={displayQuality}>
              {qualityText}
            </span>
          </div>

          {!video.invalid && (!video.archived || damaged) && (
            <div className="flex shrink-0 items-center gap-2">
              {downloading && (
                <Button
                  variant="icon"
                  size="icon"
                  onClick={onPause}
                  aria-label={`暂停归档 ${video.title}`}
                  title="暂停（断点保留，可继续）"
                >
                  <Pause className="size-4" aria-hidden />
                </Button>
              )}
              {paused && (
                <Button
                  variant="icon"
                  size="icon"
                  disabled={checking}
                  onClick={onArchive}
                  aria-label={`继续归档 ${video.title}`}
                  title="继续（从断点续传）"
                >
                  <Play className="size-4" aria-hidden />
                </Button>
              )}
              {waiting || downloading || paused ? (
                <Button
                  variant="icon"
                  size="icon"
                  onClick={onCancel}
                  aria-label={`取消归档 ${video.title}`}
                  title={damaged ? '取消（保留原损坏副本）' : '取消并删除本次未完成的文件'}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  disabled={checking}
                  onClick={onArchive}
                  aria-label={`归档 ${video.title}`}
                  className="shrink-0"
                >
                  {checking ? '检查中…' : '归档'}
                </Button>
              )}
            </div>
          )}
        </div>
      }
      />
    </div>
  )
}
