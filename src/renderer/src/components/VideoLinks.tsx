import { useToast } from '@/components/Toast'
import { cn } from '@/lib/utils'

/** 左键打开、右键复制的文本链接共用交互。 */
function useLinkActions() {
  const toast = useToast()

  const copy = (text: string, label: string) => {
    if (!text) return
    void navigator.clipboard
      .writeText(text)
      .then(() => toast(`已复制${label}：${text}`))
      .catch(() => toast('复制失败'))
  }

  return { copy }
}

/** UP 名称：左键打开 B 站空间，右键复制 UP 名。 */
export function UpperLink({
  upper,
  upperId,
  className
}: {
  upper: string
  upperId: number
  className?: string
}) {
  const { copy } = useLinkActions()
  const hasSpace = upperId > 0
  const open = () => {
    if (!hasSpace) return
    window.open(`https://space.bilibili.com/${upperId}`, '_blank', 'noopener')
  }

  return (
    <span
      role="button"
      tabIndex={0}
      title={hasSpace ? '左键打开 B 站空间，右键复制 UP 名' : '右键复制 UP 名'}
      onClick={(event) => {
        if (!hasSpace) return
        event.stopPropagation()
        open()
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        copy(upper, ' UP 名')
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          open()
          return
        }
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          event.stopPropagation()
          copy(upper, ' UP 名')
        }
      }}
      className={cn(
        'select-none transition-colors hover:text-ink hover:underline hover:underline-offset-2',
        hasSpace ? 'cursor-pointer' : 'cursor-default',
        className
      )}
    >
      {upper || '—'}
    </span>
  )
}

/** BV 号：左键打开 B 站视频页，右键复制 BV 号。 */
export function BvLink({ bvid, className }: { bvid: string; className?: string }) {
  const { copy } = useLinkActions()
  const open = () => {
    if (!bvid) return
    window.open(`https://www.bilibili.com/video/${bvid}`, '_blank', 'noopener')
  }

  return (
    <span
      role="button"
      tabIndex={0}
      title="左键打开 B 站视频，右键复制 BV 号"
      onClick={(event) => {
        event.stopPropagation()
        open()
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        copy(bvid, ' BV')
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          open()
          return
        }
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          event.stopPropagation()
          copy(bvid, ' BV')
        }
      }}
      className={cn(
        'cursor-pointer select-none transition-colors hover:text-ink hover:underline hover:underline-offset-2',
        className
      )}
    >
      {bvid}
    </span>
  )
}
