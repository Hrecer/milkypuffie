import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { Shell } from '@/components/Shell'
import { ToastProvider, useToast } from '@/components/Toast'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAuth } from '@/hooks/useAuth'
import { useCloudFavorites } from '@/hooks/useCloudFavorites'
import { useDownloadPreferences } from '@/hooks/useDownloadPreferences'
import { useLibrary } from '@/hooks/useLibrary'
import { isDesktop } from '@/lib/env'
import { CloudPage } from '@/pages/CloudPage'
import { LibraryPage } from '@/pages/LibraryPage'
import { PlayerPage } from '@/pages/PlayerPage'
import { SettingsPage } from '@/pages/SettingsPage'
import '@/styles/globals.css'

/**
 * 路由（HashRouter 以适配 Electron file:// 下的刷新与后退）：
 *   /                    → 本地收藏夹网格（自动落到第一个）
 *   /fav/:favId          → 本地收藏夹
 *   /cloud/:favId        → 云端收藏夹（默认真实数据；?mock= 为预览）
 *   /play/:favId/:bvid   → 播放页，?p= 记录分 P
 *   /settings            → 设置（扫码登录 + 云端扫描方式 + 下载画质 + 单 BV 下载）
 *
 * Shell 包在最外层，侧栏在所有页面常驻。
 */
function App() {
  const library = useLibrary()
  const cloud = useCloudFavorites()
  const downloadPrefs = useDownloadPreferences()
  const auth = useAuth()
  const toast = useToast()
  // 首启没有数据目录时弹一次新建向导（选父目录，创建 milkypuffie_data；归档必须有写入目标）
  const askedDataRoot = useRef(false)
  useEffect(() => {
    if (askedDataRoot.current || !isDesktop) return
    if (library.state.loading || !library.settings) return
    if (library.settings.dataRoots.length > 0) return
    askedDataRoot.current = true
    void library.createDataRoot().then((ok) => {
      if (!ok) toast('还没有设置数据目录：可在设置页新建 milkypuffie_data，或选定已有目录')
    })
  }, [library.state.loading, library.settings, library.createDataRoot, toast])

  return (
    <Routes>
      <Route element={<Shell library={library} cloud={cloud} auth={auth} />}>
        <Route path="/" element={<LibraryPage library={library} downloadPrefs={downloadPrefs} cloud={cloud} />} />
        <Route
          path="/fav/:favId"
          element={<LibraryPage library={library} downloadPrefs={downloadPrefs} cloud={cloud} />}
        />
        <Route
          path="/cloud"
          element={<CloudPage cloud={cloud} downloadPrefs={downloadPrefs} onLibraryChanged={library.reload} />}
        />
        <Route
          path="/cloud/:favId"
          element={<CloudPage cloud={cloud} downloadPrefs={downloadPrefs} onLibraryChanged={library.reload} />}
        />
        <Route path="/play/:favId/:bvid" element={<PlayerPage library={library} />} />
        <Route path="/settings" element={<SettingsPage library={library} downloadPrefs={downloadPrefs} auth={auth} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delayDuration={400}>
      <ToastProvider>
        <HashRouter>
          <App />
        </HashRouter>
      </ToastProvider>
    </TooltipProvider>
  </StrictMode>
)
