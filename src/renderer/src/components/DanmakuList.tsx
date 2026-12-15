import type Artplayer from 'artplayer'
import type { Danmu } from 'artplayer-plugin-danmuku'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@/components/Toast'
import { loadDanmaku } from '@/hooks/useArtPlayer'
import { joinRel } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { PlayPageEntry } from '../../../shared/types'

interface DanmakuListProps {
  artRef: React.MutableRefObject<Artplayer | null>
  ready: boolean
  rootId: string
  base: string
  page: PlayPageEntry | undefined
  /** 侧栏形态：占满父容器高度，不设固定高 */
  fill?: boolean
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const MODE_LABEL: Record<number, string> = { 1: '顶', 2: '底' }

interface RowProps {
  item: Danmu
  idx: number
  onJump: (idx: number) => void
  onCopy: (text: string) => void
}

/** 行组件 memo 化且不接收 active：高亮完全由 DOM 类控制，避免高频 React 重渲染 */
const DanmakuRow = memo(function DanmakuRow({ item, idx, onJump, onCopy }: RowProps) {
  return (
    <button
      type="button"
      data-idx={idx}
      onClick={() => onJump(idx)}
      onContextMenu={(e) => {
        e.preventDefault()
        onCopy(item.text)
      }}
      title={`${item.text}\n左键跳转 · 右键复制`}
      className="dm-row relative z-[1] flex w-full items-start gap-2 rounded-sm border-0 bg-transparent px-2 py-1 text-left text-[12.5px] leading-[1.5] text-ink-muted"
    >
      <span className="dm-time mono shrink-0 pt-px text-[11px] nums text-ink-muted/70">
        {fmtTime(item.time ?? 0)}
      </span>
      {item.color && item.color.toLowerCase() !== '#ffffff' && (
        <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
      )}
      {item.mode !== undefined && MODE_LABEL[item.mode] && (
        <span className="dm-mode shrink-0 rounded-xs bg-ink/6 px-1 text-[10px] leading-[16px] text-ink-muted">
          {MODE_LABEL[item.mode]}
        </span>
      )}
      <span className="min-w-0 break-words">{item.text}</span>
    </button>
  )
})

/**
 * 弹幕列表：固定高度独立滚动，不随条数拉长页面。
 * - 黑色高亮块用 transform 平滑平移，逐条跟随当前弹幕
 * - 自动居中跟随；用户手动滚动后暂停，点「回到当前」恢复
 * - 点击任意弹幕：跳转到该时间点
 * 性能：高亮状态直接操作 DOM（不 setState），timeupdate 高频触发也不重渲染整表。
 */
export function DanmakuList({ artRef, ready, rootId, base, page, fill = false }: DanmakuListProps) {
  const toast = useToast()
  const [list, setList] = useState<Danmu[]>([])
  const [follow, setFollow] = useState(true)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const indicatorRef = useRef<HTMLDivElement | null>(null)
  const activeIdxRef = useRef(-1)
  const programmaticScroll = useRef(false)
  const smoothTimer = useRef<number | undefined>(undefined)
  const followRef = useRef(true)

  followRef.current = follow

  // 切 P 时重新加载弹幕
  useEffect(() => {
    let cancelled = false
    setList([])
    setFollow(true)
    activeIdxRef.current = -1
    if (indicatorRef.current) indicatorRef.current.style.opacity = '0'
    if (!page?.danmaku) return
    void loadDanmaku(rootId, joinRel(base, page.danmaku)).then((items) => {
      if (!cancelled) setList(items)
    })
    return () => {
      cancelled = true
    }
  }, [rootId, base, page?.danmaku])

  // 把第 idx 条设为高亮：切类名 + 移动黑块（transform 平滑过渡）
  const applyActive = useCallback((idx: number) => {
    if (idx === activeIdxRef.current) return
    const el = scrollRef.current
    const indicator = indicatorRef.current
    if (!el || !indicator) return

    const prev = activeIdxRef.current
    if (prev >= 0) {
      el.querySelector<HTMLElement>(`[data-idx="${prev}"]`)?.classList.remove('is-active')
    }
    activeIdxRef.current = idx
    const row = idx >= 0 ? el.querySelector<HTMLElement>(`[data-idx="${idx}"]`) : null
    if (!row) {
      indicator.style.opacity = '0'
      return
    }
    row.classList.add('is-active')

    const containerRect = el.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    indicator.style.height = `${rowRect.height}px`
    indicator.style.transform = `translateY(${el.scrollTop + (rowRect.top - containerRect.top)}px)`
    indicator.style.opacity = '1'

    if (followRef.current) {
      programmaticScroll.current = true
      const delta = rowRect.top - containerRect.top - el.clientHeight / 2 + rowRect.height / 2
      el.scrollTo({ top: el.scrollTop + delta, behavior: 'smooth' })
      window.clearTimeout(smoothTimer.current)
      smoothTimer.current = window.setTimeout(() => {
        programmaticScroll.current = false
      }, 450)
    }
  }, [])

  // 订阅播放进度：每条弹幕经过就切换一次高亮
  useEffect(() => {
    const art = artRef.current
    if (!ready || !art) return
    const onTime = () => {
      const t = art.currentTime
      let lo = 0
      let hi = list.length - 1
      let ans = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if ((list[mid]?.time ?? 0) <= t + 0.05) {
          ans = mid
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      applyActive(ans)
    }
    art.on('video:timeupdate', onTime)
    onTime()
    return () => {
      art.off('video:timeupdate', onTime)
    }
  }, [ready, artRef, list, applyActive])

  // list 变化后重新应用一次高亮（切 P 恢复）
  useEffect(() => {
    activeIdxRef.current = -1
    if (indicatorRef.current) indicatorRef.current.style.opacity = '0'
  }, [list])

  const onScroll = () => {
    if (programmaticScroll.current) return
    setFollow(false)
  }

  const jumpTo = useCallback(
    (idx: number) => {
      const item = list[idx]
      if (!item) return
      const art = artRef.current
      if (art) {
        // 只跳时间，不改变播放/暂停状态
        art.currentTime = item.time ?? 0
      }
      setFollow(true)
    },
    [list, artRef]
  )

  const copyText = useCallback(
    (text: string) => {
      void navigator.clipboard
        .writeText(text)
        .then(() => toast(`已复制弹幕：${text.slice(0, 20)}${text.length > 20 ? '…' : ''}`))
        .catch(() => toast('复制失败'))
    },
    [toast]
  )

  const count = useMemo(() => list.length, [list])

  return (
    <section
      className={cn(
        'overflow-hidden rounded-md border border-line bg-paper',
        fill ? 'flex h-full min-h-0 flex-col' : 'mt-4'
      )}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
        <span className="text-[12.5px] text-ink-soft">
          弹幕 <span className="nums text-ink-muted">{count}</span>
        </span>
        <button
          type="button"
          onClick={() => setFollow(true)}
          className={cn(
            'cursor-pointer rounded-pill border-0 bg-transparent px-2 py-0.5 text-[11.5px] transition-colors',
            follow ? 'text-ink-muted' : 'text-cream-deep hover:text-ink'
          )}
        >
          {follow ? '跟随中' : '回到当前'}
        </button>
      </div>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cn('relative overflow-y-auto px-1 py-1', fill ? 'min-h-0 flex-1' : 'h-[300px]')}
      >
        {/* 跟随当前弹幕的黑色高亮块：transform 平移，逐条平滑滑动 */}
        <div
          ref={indicatorRef}
          aria-hidden
          className="pointer-events-none absolute inset-x-1 top-0 rounded-sm bg-ink opacity-0"
          style={{
            height: 0,
            transform: 'translateY(0)',
            transition: 'transform 220ms cubic-bezier(0.2, 0.7, 0.2, 1), height 160ms ease-out, opacity 120ms'
          }}
        />
        {list.length === 0 && (
          <div className="flex h-full items-center justify-center text-[12.5px] text-ink-muted">无弹幕</div>
        )}
        {list.map((item, idx) => (
          <DanmakuRow key={idx} item={item} idx={idx} onJump={jumpTo} onCopy={copyText} />
        ))}
      </div>
    </section>
  )
}
