import { Button } from '@/components/ui/button'

export type SidebarMode = 'local' | 'cloud'

/** 侧栏来源切换：两个 34px 药丸，当前项 solid，另一项 ghost。 */
export function ModeTabs({
  mode,
  onLocal,
  onCloud
}: {
  mode: SidebarMode
  onLocal: () => void
  onCloud: () => void
}) {
  return (
    <nav aria-label="收藏夹来源" className="grid grid-cols-2 gap-2">
      <Button
        variant={mode === 'local' ? 'solid' : 'ghost'}
        onClick={onLocal}
        aria-current={mode === 'local' ? 'page' : undefined}
        className="w-full px-0"
      >
        本地
      </Button>
      <Button
        variant={mode === 'cloud' ? 'solid' : 'ghost'}
        onClick={onCloud}
        aria-current={mode === 'cloud' ? 'page' : undefined}
        className="w-full px-0"
      >
        云端
      </Button>
    </nav>
  )
}
