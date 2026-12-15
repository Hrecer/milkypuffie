import { memo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { VideoCardIdentity } from '@/components/VideoCardIdentity'
import { VideoCardShell } from '@/components/VideoCardShell'
import { describeStatus, fmtDuration, fmtSize, joinRel } from '@/lib/format'
import { mediaUrl } from '@/lib/env'
import { cn } from '@/lib/utils'
import type { FavoriteFolder, VideoEntry } from '../../../shared/types'

interface VideoCardProps {
  fav: FavoriteFolder
  video: VideoEntry
  /** 首页 stagger 入场用；之后不再重放 */
  enterDelay?: number
  /** 批量选择模式；true 时卡片点击变为勾选/取消勾选 */
  selecting?: boolean
  selected?: boolean
  onToggleSelect?: (video: VideoEntry) => void
  /** 损坏视频的「重新归档」进行中 */
  redownloading?: boolean
  onRedownload?: (video: VideoEntry) => void
  /** 损坏视频的「清除」（走设置页的删除方式，弹窗确认） */
  onClear?: (video: VideoEntry) => void
  onOpen: (video: VideoEntry) => void
}

/**
 * 本地视频卡。
 * 整张卡的外壳/尺寸/标题/hover 由 VideoCardShell 统一；这里只提供封面、叠层和 footer。
 * footer：UP + BV，画质/大小 + 时长。
 * 损坏（快速校验失败）的卡片不可播放，改为「重新归档 / 清除」两个动作。
 */
export const VideoCard = memo(function VideoCard({
  video,
  enterDelay = 0,
  selecting = false,
  selected = false,
  onToggleSelect,
  redownloading = false,
  onRedownload,
  onClear,
  onOpen
}: VideoCardProps) {
  const status = describeStatus(video.status, video.statusMessage)
  // relDir 已经是相对 library 的完整目录，不能再拼 fav.relPath（否则路径重复一层）
  const coverSrc = video.cover ? mediaUrl(video.rootId, joinRel(video.relDir, video.cover)) : null
  const playable = !video.damaged

  const handleOpen = () => {
    if (selecting) onToggleSelect?.(video)
    else if (playable) onOpen(video)
  }

  return (
    <VideoCardShell
      title={video.title}
      enterDelay={enterDelay}
      // 损坏卡非选择态不可播放，外壳渲染为 div，避免按钮嵌套按钮
      onClick={selecting || playable ? handleOpen : undefined}
      ariaLabel={
        selecting
          ? `${selected ? '取消勾选' : '勾选'} ${video.title}`
          : video.damaged
            ? `${video.title}（文件损坏）`
            : `播放 ${video.title}`
      }
      dataSelected={selected}
      className={cn(selected && 'border-ink', video.damaged && 'cursor-default')}
      cover={
        coverSrc ? <img src={coverSrc} alt="" loading="lazy" draggable={false} className="size-full object-cover" /> : undefined
      }
      overlays={
        <>
          {video.damaged ? (
            <Badge tone="error" className="absolute left-2 top-2" title={video.damageReason}>
              损坏
            </Badge>
          ) : (
            status && (
              <Badge tone={status.tone} className="absolute left-2 top-2" title={status.detail}>
                {status.label}
              </Badge>
            )
          )}

          {video.pageCount > 1 && (
            <span className="absolute bottom-2 left-2 rounded-xs bg-ink/70 px-1.5 py-px font-mono text-[11px] leading-4 text-ink-inverse nums">
              P{video.pageCount}
            </span>
          )}

          {selecting && (
            <span
              aria-hidden
              className={cn(
                'absolute right-2 top-2 flex size-[22px] items-center justify-center rounded-full border text-[11px] font-semibold leading-none',
                selected ? 'border-ink bg-ink text-ink-inverse' : 'border-line-strong bg-paper/90 text-ink-muted'
              )}
            >
              {selected ? '✓' : ''}
            </span>
          )}
        </>
      }
      footer={
        <>
          <VideoCardIdentity upper={video.upper} upperId={video.upperId} bvid={video.bvid} />
          {video.damaged && !selecting ? (
            <div className="flex items-center justify-between gap-2">
              <span className="clamp-1 min-w-0 text-[11.5px] leading-[1.35] text-error" title={video.damageReason}>
                {video.damageReason}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <Button
                  variant="ghost"
                  disabled={redownloading}
                  onClick={(event) => {
                    event.stopPropagation()
                    onRedownload?.(video)
                  }}
                >
                  {redownloading ? '归档中' : '重新归档'}
                </Button>
                <Button
                  variant="ghost"
                  disabled={redownloading}
                  onClick={(event) => {
                    event.stopPropagation()
                    onClear?.(video)
                  }}
                >
                  清除
                </Button>
              </span>
            </div>
          ) : (
            <span className="flex items-baseline justify-between gap-2 text-[11.5px] leading-[1.35] text-ink-muted">
              <span className="clamp-1 min-w-0 nums">
                {video.quality || '—'}
                {video.sizeBytes ? ` · ${fmtSize(video.sizeBytes)}` : ''}
              </span>
              <span className="shrink-0 text-right text-[12px] text-ink-muted nums">{fmtDuration(video.duration)}</span>
            </span>
          )}
        </>
      }
    />
  )
})
