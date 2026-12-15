import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface SidebarListItem {
  key: string
  name: string
  count: number
  onSelect: () => void
}

/**
 * 侧栏收藏夹列表的共用骨架：本地与云端共用同一套 34px 药丸行。
 * 选中态 = solid 按钮；未选中 = ghost 按钮；高度/圆角/字号完全一致。
 */
export function SidebarList({
  label,
  subLabel,
  ariaLabel,
  items,
  activeKey,
  loading = false
}: {
  label: ReactNode
  subLabel?: ReactNode
  ariaLabel: string
  items: SidebarListItem[]
  activeKey: string | null
  loading?: boolean
}) {
  return (
    <nav aria-label={ariaLabel} aria-busy={loading || undefined} className="flex flex-col gap-1">
      <div className="micro px-3 pb-1 pt-4 text-ink-muted">
        {label}
        {subLabel && <div className="mt-1 normal-case tracking-normal text-[11px] text-ink-muted">{subLabel}</div>}
      </div>

      {loading
        ? Array.from({ length: 3 }).map((_, index) => (
            <div key={index} aria-hidden className="h-[34px] w-full rounded-[17px] bg-paper-sunk" />
          ))
        : items.map((item) => {
            const active = item.key === activeKey
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.onSelect}
                aria-current={active ? 'page' : undefined}
                data-item-key={item.key}
                title={item.name}
                className={cn(
                  'group flex h-[34px] w-full items-center justify-between gap-2 rounded-[17px] border px-3 text-left text-[12.5px] leading-[1.5] tracking-[0.04em]',
                  'transition-[color,background-color,border-color] duration-150 ease-out',
                  active
                    ? 'border-ink bg-ink font-semibold text-ink-inverse hover:text-cream'
                    : 'border-transparent bg-transparent font-medium text-ink-soft hover:border-ink hover:text-cream-deep'
                )}
              >
                <span className="clamp-1 min-w-0 flex-1">{item.name}</span>
                <span
                  className={cn(
                    'shrink-0 text-[11px] leading-none nums',
                    active ? 'text-ink-inverse group-hover:text-cream' : 'text-ink-muted'
                  )}
                >
                  {item.count}
                </span>
              </button>
            )
          })}
    </nav>
  )
}
