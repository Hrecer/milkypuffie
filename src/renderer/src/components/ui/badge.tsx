import { cva, type VariantProps } from 'class-variance-authority'
import type * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * 状态签：永远带文字，不靠颜色单独传达语义。
 *  - error（失效/损坏）：高饱和红实底墨字
 *  - warn（受限）：高饱和橙实底墨字
 *  - muted（未知）：纸线描边
 */
const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-xs px-1.5 py-px text-[10.5px] font-medium leading-4 tracking-[0.06em]',
  {
    variants: {
      tone: {
        error: 'border border-ink bg-status-red text-ink',
        warn: 'border border-ink bg-status-orange text-ink',
        muted: 'border border-line-strong bg-paper/90 text-ink-soft',
        ok: 'border border-ink bg-status-green text-ink',
        accent: 'bg-accent text-ink-inverse',
        cream: 'border border-cream-strong bg-cream-wash text-ink-soft'
      }
    },
    defaultVariants: { tone: 'muted' }
  }
)

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />
}

export { badgeVariants }
