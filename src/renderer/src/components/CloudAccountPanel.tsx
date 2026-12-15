import { LogIn, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import type { CloudScanMode } from '@/lib/cloud'
import { fmtDateTimeShort } from '@/lib/format'
import { cn } from '@/lib/utils'

interface CloudAccountPanelProps {
  loggedIn: boolean
  scannedAt: string | null
  scanMode?: CloudScanMode | null
  newCount?: number
  fullArmed?: boolean
  loading: boolean
  error?: string | null
  unavailable?: boolean
  mock?: boolean
  onScan: () => void
  onOpenSettings: () => void
  className?: string
}

/** 云端模式的侧栏底部：B 站账号状态 + 重新扫描。 */
export function CloudAccountPanel({
  loggedIn,
  scannedAt,
  scanMode = null,
  newCount = 0,
  fullArmed = false,
  loading,
  error = null,
  unavailable = false,
  mock = false,
  onScan,
  onOpenSettings,
  className
}: CloudAccountPanelProps) {
  const statusText = unavailable ? '未接入' : loading ? '读取中' : error ? '读取失败' : loggedIn ? '已登录' : '未登录'
  const modeText = fullArmed ? '下次全量' : scanMode ? `上次${scanMode === 'full' ? '全量' : '增量'}` : null
  return (
    <div
      className={cn('flex flex-col gap-2', className)}
      data-cloud-scan-mode={fullArmed ? 'full-armed' : (scanMode ?? 'none')}
    >
      <Separator />
      <div className="pt-2">
        <div className="micro flex items-center gap-2 text-ink-muted">
          <span>B 站账号</span>
          {mock && (
            <span className="rounded-xs border border-line px-1.5 py-0.5 text-[11px] tracking-normal text-ink-muted">
              MOCK
            </span>
          )}
        </div>
        <p className="mt-1 text-[12px] leading-5 text-ink-soft">
          {statusText}
          {!unavailable && !error && loggedIn && scannedAt && (
            <span className="text-ink-muted"> · 上次扫描 {fmtDateTimeShort(scannedAt)}</span>
          )}
          {!unavailable && !error && loggedIn && modeText && (
            <span className="text-ink-muted"> · {modeText}</span>
          )}
          {!unavailable && !error && loggedIn && scanMode === 'incremental' && newCount > 0 && (
            <span className="text-ink-muted"> · 新增 {newCount}</span>
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {unavailable ? (
          <span className="text-[12px] text-ink-muted">云端功能尚未接入后端</span>
        ) : loading ? (
          <Button variant="ghost" disabled>
            <RotateCw className="size-3 animate-spin" aria-hidden />
            读取中
          </Button>
        ) : error ? (
          <Button variant="ghost" onClick={onScan}>
            <RotateCw className="size-3" aria-hidden />
            重试
          </Button>
        ) : loggedIn ? (
          <Button variant="solid" onClick={onScan}>
            <RotateCw className="size-3" aria-hidden />
            重新扫描全部云端
          </Button>
        ) : (
          <Button variant="solid" onClick={onOpenSettings}>
            <LogIn className="size-3" aria-hidden />
            去设置登录
          </Button>
        )}
      </div>
    </div>
  )
}
