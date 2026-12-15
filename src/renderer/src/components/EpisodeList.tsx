import { useRef, useEffect } from 'react'
import { useToast } from '@/components/Toast'
import { fmtDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { PlayPageEntry } from '../../../shared/types'

interface EpisodeListProps {
  pages: PlayPageEntry[]
  activeIndex: number
  onSelect: (index: number) => void
}

/** 最多可见 7 行，超出内部滚动；行高与弹幕列表行一致（py-1 + 12.5px/1.5） */
const MAX_VISIBLE_ROWS = 7

/**
 * 视频选集卡片（右侧栏，弹幕列表上方）。
 * - 样式与弹幕列表卡片一致：纸面底、细线边框、圆角
 * - 行高与弹幕列表行完全一致
 * - ≤7 集时卡片按内容收缩，把剩余高度让给弹幕列表
 * - >7 集时固定 7 行高度，内部滚动
 */
export function EpisodeList({ pages, activeIndex, onSelect }: EpisodeListProps) {
  const toast = useToast()
  const scrollRef = useRef<HTMLDivElement | null>(null)

  // 切换分 P 时把当前集滚进可视区
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const row = el.querySelector<HTMLElement>(`[data-ep="${activeIndex}"]`)
    if (!row) return
    const containerRect = el.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    if (rowRect.top < containerRect.top || rowRect.bottom > containerRect.bottom) {
      el.scrollTop += rowRect.top - containerRect.top - 2
    }
  }, [activeIndex])

  if (pages.length === 0) return null

  return (
    <section className="shrink-0 overflow-hidden rounded-md border border-line bg-paper">
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
        <span className="text-[12.5px] text-ink-soft">
          选集 <span className="nums text-ink-muted">{pages.length}</span>
        </span>
      </div>
      <div ref={scrollRef} className="max-h-[197px] overflow-y-auto px-1 py-1">
        {pages.map((p, i) => {
          const active = i === activeIndex
          return (
            <button
              key={p.file}
              data-ep={i}
              type="button"
              title={[
                p.label,
                [fmtDuration(p.duration), p.width > 0 ? `${p.width}×${p.height}` : ''].filter(Boolean).join(' · '),
                '右键复制名称'
              ]
                .filter(Boolean)
                .join('\n')}
              onClick={() => onSelect(i)}
              onContextMenu={(e) => {
                e.preventDefault()
                void navigator.clipboard
                  .writeText(p.label)
                  .then(() => toast(`已复制选集：${p.label.slice(0, 20)}${p.label.length > 20 ? '…' : ''}`))
                  .catch(() => toast('复制失败'))
              }}
              className={cn(
                'ep-row flex w-full items-center gap-2 rounded-sm border-0 bg-transparent px-2 py-1 text-left text-[12.5px] leading-[1.5]',
                active ? 'bg-ink text-ink-inverse' : 'text-ink-muted'
              )}
            >
              <span
                className={cn(
                  'shrink-0 text-[11px] leading-[16px] nums',
                  active ? 'text-ink-inverse/70' : 'text-ink-muted/70'
                )}
              >
                P{p.pageNo}
              </span>
              <span className="clamp-1 min-w-0">{p.label}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export { MAX_VISIBLE_ROWS }
