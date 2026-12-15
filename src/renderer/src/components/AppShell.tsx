import { Settings2 } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface AppShellProps {
  /** 侧栏固定顶部（本地/云端模式切换） */
  sidebarTop?: ReactNode
  sidebar: ReactNode
  /** 云端 B 站账号面板（固定在侧栏底部）；本地模式为 null */
  sidebarFoot: ReactNode
  mainRef: Ref<HTMLElement>
  /** 播放页等沉浸场景隐藏侧栏，主区独占整宽 */
  hideSidebar?: boolean
  /** 标题栏右侧设置入口（齿轮图标钮）；设置页内不显示，由页头返回钮负责退出 */
  onOpenSettings?: () => void
  children: ReactNode
}

/**
 * 应用骨架：侧栏 248px + 主区（自身滚动）。
 * 背景 --bg（#e7e8e5，瓷白），卡片/区块 --paper（#f5f6f2）。
 * 设置入口是标题栏右上角的图标钮，不占侧栏列表。
 */
export function AppShell({
  sidebarTop,
  sidebar,
  sidebarFoot,
  mainRef,
  hideSidebar = false,
  onOpenSettings,
  children
}: AppShellProps) {
  return (
    <div
      className={cn(
        'grid h-screen overflow-hidden bg-bg',
        hideSidebar ? 'grid-cols-1' : 'grid-cols-[248px_minmax(0,1fr)]'
      )}
    >
      {!hideSidebar && (
        <aside className="flex min-h-0 flex-col border-r border-line px-4 pb-4 pt-6">
          <header className="flex items-start justify-between gap-2 px-3">
            <div>
              <h1 className="text-[30px] font-semibold leading-[1.15] tracking-[-0.02em] text-ink">奶泡芙芙</h1>
              <p className="micro mt-1.5 text-ink-muted">MILKY PUFFIE</p>
            </div>
            {onOpenSettings && (
              <Button
                variant="icon"
                size="icon"
                onClick={onOpenSettings}
                aria-label="设置"
                title="设置"
                className="mt-1 shrink-0"
              >
                <Settings2 className="size-4" aria-hidden />
              </Button>
            )}
          </header>
          {sidebarTop && <div className="mt-4 px-3">{sidebarTop}</div>}
          <div className={cn('min-h-0 flex-1 overflow-y-auto', sidebarTop ? 'mt-0' : 'mt-4')}>
            <div className="px-3">{sidebar}</div>
          </div>
          <div className="mt-3 px-3">{sidebarFoot}</div>
        </aside>
      )}

      <main ref={mainRef} className={cn('min-h-0 overflow-y-auto px-10 pb-16 pt-8')}>
        {children}
      </main>
    </div>
  )
}
