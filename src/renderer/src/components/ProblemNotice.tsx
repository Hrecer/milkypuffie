import { RotateCw, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * 数据问题条：1px --warn 左边框 + 纸面底。
 * 可折叠；折叠状态由父级传 onCollapse 决定是否"记住这一次"。
 */
export function ProblemNotice({
  problems,
  className,
  onRescan
}: {
  problems: string[]
  className?: string
  onRescan?: () => void
}) {
  const [open, setOpen] = useState(false)
  if (problems.length === 0) return null

  const head = problems[0] ?? ''
  return (
    <div
      className={cn(
        'rounded-r-sm border border-line border-l-[3px] border-l-warn bg-paper px-3.5 py-2.5 text-[12.5px] leading-5 text-warn',
        className
      )}
      role="status"
    >
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <span className="clamp-1 block" title={head}>
            {head}
          </span>
          {problems.length > 1 && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="mt-1 text-[11.5px] text-warn/80 underline decoration-dotted underline-offset-4 hover:text-warn"
            >
              {open ? '收起' : `还有 ${problems.length - 1} 条`}
            </button>
          )}
          {open && problems.length > 1 && (
            <ul className="mt-1 space-y-0.5 text-[11.5px] text-warn/85">
              {problems.slice(1).map((p) => (
                <li key={p} className="mono break-all">
                  {p}
                </li>
              ))}
            </ul>
          )}
        </div>
        {onRescan && (
          <Button variant="ghost" onClick={onRescan} className="-mr-1 -mt-1 shrink-0 text-warn">
            <RotateCw className="size-3" aria-hidden />
            重新扫描
          </Button>
        )}
      </div>
    </div>
  )
}
