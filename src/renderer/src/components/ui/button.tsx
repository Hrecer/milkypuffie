import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import type * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * 按钮三档层级，尺寸全站统一为一档（34px 高 / 17px 圆角 / 14px 内边距 / 12.5px 字 / 0.04em 字距）：
 *   - solid：黑色重要按钮。墨黑药丸 + 白字，hover 文字转奶油金。
 *   - ghost：普通按钮。浅描边药丸 + 墨色字；hover 只做两件事：
 *            描边转黑、文字转奶油金。不变底色、不出现红色。
 *            （奶油金在浅灰底上用同色相的压深版，否则字看不见。）
 *   - icon：34×34 圆形图标钮（17px 圆角即正圆），hover 规则同 ghost。
 * 不再提供更小的尺寸——按钮大小不一致本身就是层级之外的噪声。
 */
const buttonVariants = cva(
  [
    'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap',
    'font-medium transition-[color,background-color,border-color,transform] duration-150 ease-out',
    'active:translate-y-[0.5px] disabled:pointer-events-none disabled:opacity-45'
  ].join(' '),
  {
    variants: {
      variant: {
        solid: 'border border-ink bg-ink text-ink-inverse hover:text-cream',
        ghost: 'border border-line-strong bg-transparent text-ink hover:border-ink hover:text-cream-deep',
        icon: 'border border-line-strong bg-transparent text-ink-soft hover:border-ink hover:text-cream-deep'
      },
      size: {
        md: 'h-[34px] rounded-[17px] px-3.5 text-[12.5px] tracking-[0.04em]',
        icon: 'size-[34px] rounded-[17px] p-0'
      }
    },
    defaultVariants: { variant: 'ghost', size: 'md' }
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export function Button({ className, variant, size, asChild, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button'
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />
}

export { buttonVariants }
