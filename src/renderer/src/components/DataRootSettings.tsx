import { FolderOpen, FolderPlus, MoveRight, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { useAuth } from '@/hooks/useAuth'
import type { useLibrary } from '@/hooks/useLibrary'
import type { DataRootInfo } from '../../../shared/types'
import { shortenPath } from '@/lib/format'

interface DataRootSettingsProps {
  library: ReturnType<typeof useLibrary>
  auth: ReturnType<typeof useAuth>
}

/**
 * 设置页的数据目录管理：新建/添加/切换写入目标、迁移、仅空目录删除。
 * 读取始终合并全部目录；写入目标只影响尚未派发的下载。
 */
export function DataRootSettings({ library, auth }: DataRootSettingsProps) {
  const [migrateFrom, setMigrateFrom] = useState<DataRootInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const roots = library.dataRoots
  const error = library.rootsError

  const run = async (action: () => Promise<boolean>) => {
    setBusy(true)
    await action()
    await auth.refresh()
    setBusy(false)
  }

  const canDelete = (root: DataRootInfo) => root.videoCount === 0

  return (
    <section className="mt-4 rounded-md border border-line bg-paper p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[14px] font-medium leading-[1.45] text-ink">数据目录</div>
          <p className="mt-1 text-[12px] leading-5 text-ink-soft">
            所有已登记目录等权合并读取，收藏夹和视频显示的是全部目录的并集。这里选的是唯一写入目标：
            只决定尚未派发的新下载落点，切换不影响已显示内容，也不影响已经开始的任务。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="solid"
            disabled={!library.isDesktop || busy}
            onClick={() => void run(() => library.createDataRoot())}
          >
            <FolderPlus className="size-3" aria-hidden />
            新建数据目录
          </Button>
          <Button
            variant="ghost"
            disabled={!library.isDesktop || busy}
            onClick={() => void run(() => library.addDataRoot())}
          >
            <FolderOpen className="size-3" aria-hidden />
            选定已有目录
          </Button>
        </div>
      </div>

      <div className="mt-4 border-t border-line">
        {library.rootsLoading ? (
          <p className="py-4 text-[12px] text-ink-muted">正在读取数据目录…</p>
        ) : roots.length === 0 ? (
          <p className="py-4 text-[12px] text-ink-muted">
            还没有登记数据目录。归档前需要先「新建数据目录」或「选定已有目录」。
          </p>
        ) : (
          <div className="divide-y divide-line">
            {roots.map((root) => (
              <div key={root.path} className="flex flex-wrap items-center gap-3 py-3" data-data-root={root.path}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {root.writeTarget && (
                      // pb-px：中文字体度量会让字形在固定高度药丸里视觉偏下约半像素，上提补偿
                      <span className="inline-flex h-5 shrink-0 items-center rounded-pill border border-cream-deep px-2 pb-px text-[11px] font-medium text-cream-deep">
                        写入目标
                      </span>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="mono clamp-1 min-w-0 flex-1 text-[12.5px] leading-5 text-ink" tabIndex={0}>
                          {shortenPath(root.path, 2)}
                        </div>
                      </TooltipTrigger>
                      <TooltipContent side="top" align="start">
                        {root.path}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                    {!root.writeTarget && <span>参与合并读取</span>}
                    <span className="nums">{root.videoCount} 个视频</span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {!root.writeTarget && (
                    <Button
                      variant="ghost"
                      disabled={!library.isDesktop || busy}
                      onClick={() => void run(() => library.selectDataRoot(root.path))}
                    >
                      设为写入目标
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    disabled={!library.isDesktop || busy || roots.length < 2}
                    onClick={() => setMigrateFrom(root)}
                  >
                    <MoveRight className="size-3" aria-hidden />
                    迁移
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={!library.isDesktop || busy || !canDelete(root)}
                    title={
                      root.videoCount > 0
                        ? '目录里还有视频，不能删除'
                        : root.writeTarget
                          ? '删除后写入目标会切到另一个目录；只剩这一个时空列表也允许'
                          : undefined
                    }
                    onClick={() => void run(() => library.deleteDataRoot(root.path))}
                  >
                    <Trash2 className="size-3" aria-hidden />
                    删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {error && <p className="mt-2 text-[12px] leading-5 text-error">{error}</p>}

      {migrateFrom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/25 p-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setMigrateFrom(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="迁移数据目录"
            className="w-full max-w-[520px] rounded-md border border-line bg-paper p-4"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[14px] font-medium leading-[1.45] text-ink">迁移数据目录</div>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                  把 <span className="mono">{shortenPath(migrateFrom.path, 2)}</span> 里的视频合并到另一个目录。
                  迁移完成且目录无视频后，删除按钮才会开放。
                </p>
              </div>
              <Button variant="ghost" onClick={() => setMigrateFrom(null)}>
                取消
              </Button>
            </div>
            <div className="mt-4 flex flex-col gap-2">
              {roots
                .filter((root) => root.path !== migrateFrom.path)
                .map((root) => (
                  <Button
                    key={root.path}
                    variant="ghost"
                    disabled={busy}
                    className="justify-start"
                    onClick={() =>
                      void run(async () => {
                        const ok = await library.migrateDataRoot(migrateFrom.path, root.path)
                        if (ok) setMigrateFrom(null)
                        return ok
                      })
                    }
                  >
                    迁移到 {shortenPath(root.path, 2)}
                  </Button>
                ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
