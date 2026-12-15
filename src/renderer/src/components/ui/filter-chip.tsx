import type * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * 筛选芯片：26px 高开关药丸。
 * 选中 = 墨黑实底反白（与 solid 按钮同一套）；未选中 = 描边，hover 只改描边与文字色。
 */
export function FilterChip({
  active,
  onClick,
  children,
  className
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  className?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-[26px] items-center justify-center rounded-pill border px-2.5 text-[12px] font-medium tracking-[0.04em] transition-colors',
        active
          ? 'border-ink bg-ink text-ink-inverse hover:text-cream'
          : 'border-line-strong bg-transparent text-ink-soft hover:border-ink hover:text-cream-deep',
        className
      )}
    >
      {children}
    </button>
  )
}
