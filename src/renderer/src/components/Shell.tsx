import { useEffect, useRef } from 'react'
import { RotateCw } from 'lucide-react'
import { Outlet, useLocation, useNavigate, useParams } from 'react-router'
import { AppShell } from '@/components/AppShell'
import { CloudAccountPanel } from '@/components/CloudAccountPanel'
import { CloudFavoriteList } from '@/components/CloudFavoriteList'
import { FavoriteList } from '@/components/FavoriteList'
import { ModeTabs } from '@/components/ModeTabs'
import { useToast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import type { useAuth } from '@/hooks/useAuth'
import type { useCloudFavorites } from '@/hooks/useCloudFavorites'
import type { useLibrary } from '@/hooks/useLibrary'
import { lastFidOf, rememberLastFid } from '@/lib/viewMemory'
import { useUiStore } from '@/store/ui'

interface ShellProps {
  library: ReturnType<typeof useLibrary>
  cloud: ReturnType<typeof useCloudFavorites>
  auth: ReturnType<typeof useAuth>
}

/**
 * 路由外壳：侧栏在收藏夹页常驻；播放页与设置页是独立全屏页。
 * 收藏夹页分本地/云端两种来源，由侧栏顶部双标签切换。
 */
export function Shell({ library, cloud, auth }: ShellProps) {
  const { favId } = useParams<{ favId: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const mainRef = useRef<HTMLElement>(null)
  const toast = useToast()
  const cloudFullScan = useUiStore((s) => s.cloudFullScan)
  const setCloudFullScan = useUiStore((s) => s.setCloudFullScan)

  const index = library.state.index
  const isCloud = location.pathname.startsWith('/cloud')

  const activeFid = (() => {
    if (!index) return null
    const parsed = Number(favId)
    return (index.favorites.find((f) => f.fid === parsed) ?? index.favorites[0])?.fid ?? null
  })()

  const activeCloudFid = (() => {
    const parsed = Number(favId)
    if (Number.isFinite(parsed) && cloud.favorites.some((favorite) => favorite.fid === parsed)) return parsed
    return cloud.favorites.find((favorite) => favorite.recognized)?.fid ?? cloud.favorites[0]?.fid ?? null
  })()

  // 播放页/设置页每次进入都回到主区顶部（这两页的滚动与播放进度不记忆）；
  // 收藏夹页的滚动位置由页面自己从 viewMemory 恢复
  useEffect(() => {
    if (location.pathname.startsWith('/play/') || location.pathname.startsWith('/settings')) {
      mainRef.current?.scrollTo({ top: 0 })
    }
  }, [location.pathname])

  // 记录每个模式最后停留的收藏夹，供本地/云端互切时回到原位
  useEffect(() => {
    const cloudMatch = /^\/cloud\/(\d+)/.exec(location.pathname)
    const localMatch = /^\/fav\/(\d+)/.exec(location.pathname)
    if (cloudMatch) rememberLastFid('cloud', Number(cloudMatch[1]))
    else if (localMatch) rememberLastFid('local', Number(localMatch[1]))
  }, [location.pathname])

  // 设置页扫码成功后，自动拉一次真实云端收藏夹。
  const wasLoggedIn = useRef(auth.state.loggedIn)
  useEffect(() => {
    const justLoggedIn = !wasLoggedIn.current && auth.state.loggedIn
    wasLoggedIn.current = auth.state.loggedIn
    if (justLoggedIn && !cloud.loggedIn && cloud.status !== 'loading') void cloud.scan()
  }, [auth.state.loggedIn, cloud.loggedIn, cloud.scan, cloud.status])

  const onScanCloud = async () => {
    const full = cloudFullScan
    const ok = await cloud.scan({ full })
    if (ok && full) setCloudFullScan(false)
    if (ok) toast(full ? '全量扫描完成' : '增量扫描完成')
    else toast('云端扫描失败')
  }

  const onLocalMode = () => {
    if (!isCloud) return
    const remembered = lastFidOf('local')
    const target =
      (remembered !== null && index?.favorites.some((favorite) => favorite.fid === remembered)
        ? remembered
        : null) ??
      activeFid ??
      index?.favorites[0]?.fid ??
      null
    navigate(target ? `/fav/${target}` : '/')
  }

  const onCloudMode = () => {
    if (isCloud) return
    const remembered = lastFidOf('cloud')
    const target =
      (remembered !== null && cloud.favorites.some((favorite) => favorite.fid === remembered)
        ? remembered
        : null) ??
      (activeFid !== null ? (cloud.favorites.find((favorite) => favorite.fid === activeFid)?.fid ?? null) : null) ??
      cloud.favorites[0]?.fid
    navigate({ pathname: target ? `/cloud/${target}` : '/cloud', search: location.search })
  }

  // 设置页是独立页：侧栏不显示，标题栏齿轮也不需要（页头自带返回钮）
  const isSettings = location.pathname.startsWith('/settings')
  const cloudLoading = cloud.status === 'idle' || cloud.status === 'loading'

  return (
    <AppShell
      mainRef={mainRef}
      hideSidebar={location.pathname.startsWith('/play/') || isSettings}
      onOpenSettings={isSettings ? undefined : () => navigate('/settings')}
      sidebarTop={<ModeTabs mode={isCloud ? 'cloud' : 'local'} onLocal={onLocalMode} onCloud={onCloudMode} />}
      sidebar={
        isCloud ? (
          <CloudFavoriteList
            favorites={cloud.favorites}
            activeFid={activeCloudFid}
            loading={cloudLoading}
            onSelect={(fid) => navigate({ pathname: `/cloud/${fid}`, search: location.search })}
          />
        ) : index ? (
          <FavoriteList favorites={index.favorites} activeFid={activeFid} onSelect={(fid) => navigate(`/fav/${fid}`)} />
        ) : null
      }
      sidebarFoot={
        isCloud ? (
          <CloudAccountPanel
            loggedIn={cloud.loggedIn}
            scannedAt={cloud.scannedAt}
            scanMode={cloud.lastScanMode}
            newCount={cloud.newCount}
            fullArmed={cloudFullScan}
            loading={cloudLoading || cloud.refreshing}
            error={cloud.error}
            unavailable={cloud.status === 'unavailable'}
            mock={cloud.isMock}
            onScan={() => void onScanCloud()}
            onOpenSettings={() => navigate('/settings')}
          />
        ) : (
          <div className="flex flex-col gap-2">
            <div aria-hidden className="h-px w-full bg-line" />
            <Button variant="solid" onClick={library.reload} disabled={library.state.loading}>
              <RotateCw className={library.state.loading ? 'size-3 animate-spin' : 'size-3'} aria-hidden />
              重新扫描
            </Button>
          </div>
        )
      }
    >
      <Outlet />
    </AppShell>
  )
}
