import { ArrowUpDown, Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * 排序菜单：34px ghost 药丸触发器（图标 + 当前项名），浮层单选列表。
 * 浮层用 --shadow-float（允许的唯一投影场景），点击外部或 Esc 关闭。
 */
export function SortMenu<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: Array<{ key: T; label: string }>
  onChange: (key: T) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const current = options.find((option) => option.key === value) ?? options[0]

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`排序：${current?.label ?? '默认'}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <ArrowUpDown className="size-3" aria-hidden />
        {current?.label ?? '默认'}
      </Button>
      {open && (
        <div
          role="menu"
          aria-label="排序方式"
          className="absolute right-0 top-[calc(100%+6px)] z-30 min-w-[176px] rounded-md border border-line bg-paper py-1 shadow-float"
        >
          {options.map((option) => {
            const active = option.key === value
            return (
              <button
                key={option.key}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onChange(option.key)
                  setOpen(false)
                }}
                className={cn(
                  'flex h-8 w-full items-center gap-2 px-3 text-left text-[12.5px] tracking-[0.02em] transition-colors',
                  active ? 'font-medium text-ink hover:text-cream-deep' : 'text-ink-soft hover:text-ink'
                )}
              >
                <Check className={cn('size-3 shrink-0', active ? 'text-ink' : 'invisible')} aria-hidden />
                {option.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
