import { useEffect, useState, type ReactNode } from 'react'
import { entrancePlayed, markEntrancePlayed } from '@/lib/entrance'
import { cn } from '@/lib/utils'

interface VideoCardShellProps {
  title: string
  /** 封面内容；不传则渲染统一的 NO COVER 占位 */
  cover?: ReactNode
  /** 封面上的叠加物：状态签、分P数、时长签等 */
  overlays?: ReactNode
  /** 标题下方的 footer 内容 */
  footer: ReactNode
  enterDelay?: number
  /** 传入则整张卡是按钮（本地播放）；不传则是普通容器（云端归档卡） */
  onClick?: () => void
  ariaLabel?: string
  /** 测试/调试用的稳定标识 */
  dataBvid?: string
  dataArchived?: boolean
  dataState?: string
  dataSelected?: boolean
  /** 追加到外壳的类（如批量选中的描边） */
  className?: string
}

/**
 * 本地视频卡与云端视频卡共用的整张卡外壳。
 * 尺寸、封面比例、圆角、描边、标题两行、hover 只改描边，全部只在这里定义一次。
 * footer 是插槽：本地放 UP/BV/画质/时长，云端放 UP/BV/时长 + 归档按钮。
 */
export function VideoCardShell({
  title,
  cover,
  overlays,
  footer,
  enterDelay = 0,
  onClick,
  ariaLabel,
  dataBvid,
  dataArchived,
  dataState,
  dataSelected,
  className
}: VideoCardShellProps) {
  const interactive = Boolean(onClick)
  // 首屏入场只播一次：整页重新挂载（切页/切模式）不再重放，避免每次都像重新加载
  const [enter] = useState(() => !entrancePlayed())
  useEffect(() => {
    markEntrancePlayed()
  }, [])
  const enterStyle = enter ? { animationDelay: `${enterDelay}ms` } : undefined
  const content = (
    <>
      <div className="relative -mx-px -mt-px aspect-video shrink-0 overflow-hidden rounded-t-[9px] bg-paper-sunk">
        {cover ?? (
          <div className="flex size-full items-center justify-center">
            <span className="micro text-ink-muted/70">NO COVER</span>
          </div>
        )}
        {overlays}
      </div>

      <div className="flex flex-1 flex-col gap-1 px-3 pb-2.5 pt-2">
        <span
          className={cn(
            'clamp-2 min-h-[2.9em] text-[14px] leading-[1.45] text-ink',
            interactive &&
              'group-hover:underline group-hover:decoration-ink group-hover:decoration-dashed group-hover:underline-offset-[3px]'
          )}
        >
          {title}
        </span>
        {footer}
      </div>
    </>
  )

  const shellClassName = cn(
    'group flex w-full flex-col overflow-hidden rounded-md border border-line bg-paper text-left transition-[border-color] duration-150 ease-out',
    enter && 'card-enter',
    'hover:border-ink focus-visible:border-ink',
    interactive && 'cursor-pointer',
    className
  )

  if (interactive) {
    return (
      <button
        type="button"
        onClick={onClick}
        style={enterStyle}
        className={shellClassName}
        aria-label={ariaLabel}
        aria-pressed={dataSelected === undefined ? undefined : dataSelected}
        data-bvid={dataBvid}
        data-archived={dataArchived}
        data-state={dataState}
        data-selected={dataSelected}
      >
        {content}
      </button>
    )
  }

  return (
    <div
      style={enterStyle}
      className={shellClassName}
      data-bvid={dataBvid}
      data-archived={dataArchived}
      data-state={dataState}
      data-selected={dataSelected}
    >
      {content}
    </div>
  )
}
