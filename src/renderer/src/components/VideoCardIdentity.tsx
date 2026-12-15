import { BvLink, UpperLink } from '@/components/VideoLinks'
import { cn } from '@/lib/utils'

/**
 * 视频卡的 UP + BV 行：本地卡和云端卡共用。
 * 交互统一由 UpperLink / BvLink 提供：左键打开、右键复制。
 */
export function VideoCardIdentity({
  upper,
  upperId,
  bvid,
  className
}: {
  upper: string
  upperId: number
  bvid: string
  className?: string
}) {
  return (
    <span
      className={cn(
        'flex items-baseline justify-between gap-2 text-[12px] leading-[1.35] text-ink-soft',
        className
      )}
    >
      <UpperLink upper={upper} upperId={upperId} className="clamp-1 min-w-0 flex-1" />
      <BvLink bvid={bvid} className="shrink-0 text-[11.5px] text-ink-muted" />
    </span>
  )
}
