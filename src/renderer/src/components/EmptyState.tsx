import { Library, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * 空态 / 错误态。
 *  - empty：所有已登记数据目录都没有归档内容
 *  - error：扫描失败（目录不可读、mock 接口失败等），带上原始信息
 */
export function EmptyState({
  kind,
  detail,
  roots,
  onChoose,
  chooseDisabled,
  onRetry
}: {
  kind: 'empty' | 'error'
  detail?: string
  roots?: string[]
  onChoose?: () => void
  chooseDisabled?: boolean
  onRetry?: () => void
}) {
  if (kind === 'error') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <TriangleAlert className="size-5 text-error" aria-hidden />
        <div className="micro tracking-[0.2em] text-ink-muted">SCAN FAILED</div>
        <p className="max-w-[52ch] text-[13px] leading-6 text-ink-soft">{detail || '扫描数据目录失败'}</p>
        {roots && roots.length > 0 && (
          <p className="mono max-w-[60ch] break-all text-[11.5px] leading-5 text-ink-muted">{roots.join(' · ')}</p>
        )}
        <div className="mt-2 flex items-center gap-2">
          {onRetry && (
            <Button variant="solid" onClick={onRetry}>
              重试
            </Button>
          )}
          {onChoose && (
            <Button variant="ghost" onClick={onChoose} disabled={chooseDisabled}>
              选择数据目录
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <Library className="size-5 text-ink-muted" aria-hidden />
      <div className="micro tracking-[0.2em] text-ink-muted">NO ARCHIVE</div>
      <p className="text-[13px] leading-6 text-ink-soft">所有已登记数据目录里还没有归档内容</p>
    </div>
  )
}
