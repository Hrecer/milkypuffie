import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * 搜索框：34px 高（与按钮同高），药丸形（radius-pill，与按钮同形）。
 * 左侧内嵌放大镜，有内容时右侧出现清除钮；不设阴影。
 */
export function SearchField({
  value,
  onChange,
  placeholder = '搜索标题 / UP / BV',
  className
}: {
  value: string
  onChange: (next: string) => void
  placeholder?: string
  className?: string
}) {
  return (
    <div className={cn('relative', className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted"
        aria-hidden
      />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        aria-label={placeholder}
        className="h-[34px] w-full rounded-pill border border-line bg-paper pl-9 pr-8 text-[12.5px] text-ink outline-none placeholder:text-ink-muted focus-visible:border-ink"
      />
      {value !== '' && (
        <button
          type="button"
          aria-label="清除搜索"
          onClick={() => onChange('')}
          className="absolute right-3 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center text-ink-muted transition-colors hover:text-ink"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  )
}
