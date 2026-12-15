import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, protocol, shell } from 'electron'
import { createReadStream, promises as fs, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import {
  scanLibrary,
  getSettings,
  libraryRoots,
  setDataRoot,
  pickDataRoot,
  pickNewDataRoot,
  pickExistingDataRoot,
  dataRootStats,
  deleteDataRoot,
  deleteVideos,
  discardDamagedCopies,
  migrateDataRoot,
  setDownloadQuality,
  setManualVideoQuality,
  setQualityOverride,
  setConcurrency,
  setTrashDelete
} from './library'
import {
  anyMilkydlRunning,
  appendQueueLog,
  cancelAllActiveDownloads,
  cancelDownload,
  cancelLogin,
  downloadVideo,
  hasActiveDownloads,
  migrateLegacyAuth,
  pauseDownload,
  probeVideo,
  readLoginState,
  scanFavorites,
  startLogin,
  syncFavorite,
  type MilkydlEvent
} from './milkydl'
import { archiveCloudVideo, cloudCoverRoot, listCloudVideos, requestCloudCovers, scanCloud } from './cloud'
import { cacheStats, cleanupTmpDirs, clearCaches, ensureLogsFresh, migrateDerivedDirs } from './housekeeping'
import type { CloudScanOptions, DeleteVideoEntry, DownloadConcurrency, DownloadQuality } from '../shared/types'

/**
 * 路径显式钉死（docs/packaging.md §2）：安装包的 productName 可能是中文，
 * 而 userData 默认跟随 app.getName()——不钉死的话，安装版与绿色版读写的不是同一份设置/缓存。
 */
const appDataDir = app.getPath('appData')
app.setName('milkypuffie')
app.setPath('userData', join(appDataDir, 'milkypuffie'))
/** Chromium 缓存与渲染层 localStorage 放 Local，不进漫游、不进程序目录 */
app.setPath(
  'sessionData',
  process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'milkypuffie', 'session')
    : join(appDataDir, 'milkypuffie', 'session')
)

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true }
  }
])

let mainWindow: BrowserWindow | null = null
/** 第一实例还没建窗时收到 second-instance：等窗口建好再聚焦，别把这次启动丢掉 */
let pendingSecondInstance = false

/** 单实例锁：两个实例会各自清理 tmp/work，可能删掉对方正在下载的目录（docs/packaging.md §7.1） */
const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) app.quit()
app.on('second-instance', () => {
  if (!mainWindow) {
    pendingSecondInstance = true
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 680,
    title: '奶泡芙芙',
    backgroundColor: '#f4f3ee',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (pendingSecondInstance) {
    pendingSecondInstance = false
    mainWindow.show()
    mainWindow.focus()
  }

  // 关窗保护：还有下载在跑时先问——继续下载（不退出），或取消并删除未完成文件后退出
  let allowClose = false
  mainWindow.on('close', (event) => {
    if (allowClose || !hasActiveDownloads()) return
    event.preventDefault()
    const choice = dialog.showMessageBoxSync(mainWindow!, {
      type: 'warning',
      title: '仍在下载',
      message: '还有视频正在下载',
      detail: '继续下载请留在应用内；现在退出会中止全部下载，并删除未完成的文件（断点与半成品都会被清理）。',
      buttons: ['继续下载', '取消下载并退出'],
      defaultId: 0,
      cancelId: 0
    })
    if (choice === 1) {
      void cancelAllActiveDownloads().then(() => {
        allowClose = true
        mainWindow?.close()
      })
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.ass': 'text/plain; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8'
}

/** 只有这些扩展名允许通过 media:// 暴露（视频、封面、弹幕、字幕） */
const SERVABLE_EXT = new Set(Object.keys(MIME))

function resolveMediaPath(rawPath: string): string | null {
  let rel: string
  try {
    rel = decodeURIComponent(rawPath.replace(/^\/+/, ''))
  } catch {
    return null
  }
  const parts = rel.split('/').filter(Boolean)
  if (parts.length < 2) return null
  const [rootId, ...rest] = parts
  const libraryRoot = rootId ? libraryRoots().get(rootId) : undefined
  if (!libraryRoot) return null
  const target = resolve(libraryRoot, normalize(rest.join('/')))
  const guard = libraryRoot.endsWith(sep) ? libraryRoot : libraryRoot + sep
  // 越界防护：解析后的绝对路径必须仍在对应 root 的 library/ 内
  if (target !== libraryRoot && !(target + sep).startsWith(guard)) return null
  if (!SERVABLE_EXT.has(extname(target).toLowerCase())) return null
  return target
}

// media://lib/<rootId>/<相对该 root 的 library 路径>：支持 Range（视频拖动进度必需）与 CORS fetch
/** media://cloud/<fid>/<file>：只读云端封面缓存，和 library 路径分开防护。 */
function resolveCloudCoverPath(rawPath: string): string | null {
  let rel: string
  try {
    rel = decodeURIComponent(rawPath.replace(/^\/+/, ''))
  } catch {
    return null
  }
  const parts = rel.split('/').filter(Boolean)
  if (parts.length !== 2) return null
  const [fid, file] = parts
  if (!fid || !/^\d+$/.test(fid)) return null
  if (!file || !/^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(file)) return null
  const root = cloudCoverRoot()
  const target = resolve(root, fid, file)
  const guard = root.endsWith(sep) ? root : root + sep
  if (target !== root && !target.startsWith(guard)) return null
  return target
}

function handleMedia(request: Request): Response {
  const url = new URL(request.url)
  const target = url.hostname === 'cloud' ? resolveCloudCoverPath(url.pathname) : resolveMediaPath(url.pathname)
  if (!target) return new Response('forbidden', { status: 403 })

  let size: number
  try {
    const st = statSync(target)
    if (!st.isFile()) return new Response('not found', { status: 404 })
    size = st.size
  } catch {
    return new Response('not found', { status: 404 })
  }

  const type = MIME[extname(target).toLowerCase()] ?? 'application/octet-stream'
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    ...(url.hostname === 'cloud' ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {})
  }
  const range = request.headers.get('range')
  const m = range ? /bytes=(\d*)-(\d*)/.exec(range) : null
  if (m) {
    const start = m[1] ? Number(m[1]) : 0
    const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...cors, 'Content-Range': `bytes */${size}` } })
    }
    const stream = Readable.toWeb(createReadStream(target, { start, end })) as ReadableStream
    return new Response(stream, {
      status: 206,
      headers: {
        ...cors,
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1)
      }
    })
  }

  const stream = Readable.toWeb(createReadStream(target)) as ReadableStream
  return new Response(stream, {
    status: 200,
    headers: { ...cors, 'Content-Type': type, 'Content-Length': String(size) }
  })
}

/** 在资源管理器中显示某个 root 下相对 library 的文件/目录（只读操作） */
async function revealInLibrary(rootId?: string, subPath?: string): Promise<void> {
  const roots = libraryRoots()
  const writeTarget = getSettings().writeTarget
  const fallbackRoot = roots.get(rootId ?? '') ?? (writeTarget ? join(writeTarget, 'library') : null)
  if (!fallbackRoot) return
  let target: string | null = fallbackRoot
  if (subPath) {
    target = rootId ? resolveMediaPath(`${rootId}/${subPath}`) : null
    if (!rootId) {
      const candidate = resolve(fallbackRoot, normalize(subPath))
      const guard = fallbackRoot.endsWith(sep) ? fallbackRoot : fallbackRoot + sep
      if (candidate === fallbackRoot || (candidate + sep).startsWith(guard)) target = candidate
    }
  }
  if (!target) return
  const exists = await fs.stat(target).then(() => true).catch(() => false)
  if (exists) shell.showItemInFolder(target)
}

/** dataURL → 字节；格式由 dataURL 的 MIME 决定（封面可能是 jpg 或 png） */
function decodeImageDataUrl(dataUrl: string): { mime: string; data: Buffer } {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is.exec(dataUrl)
  if (!m) throw new Error(`invalid image data (${dataUrl.slice(0, 40)})`)
  return { mime: m[1]!.toLowerCase(), data: Buffer.from(m[2]!, 'base64') }
}

/** 弹出保存对话框，把图片原样写到用户选择的位置 */
async function saveImageFile(dataUrl: string, defaultName: string): Promise<string | null> {
  const { data } = decodeImageDataUrl(dataUrl)
  const ext = (defaultName.split('.').pop() || 'jpg').toLowerCase()
  const options: Electron.SaveDialogOptions = {
    title: '导出图片',
    defaultPath: join(app.getPath('downloads'), defaultName || `image.${ext}`),
    filters: [{ name: '图片', extensions: [ext] }]
  }
  const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  await fs.writeFile(result.filePath, data)
  return result.filePath
}

async function copyImageToClipboard(dataUrl: string): Promise<void> {
  // 统一转成 PNG 再写剪贴板：封面可能 jpg/png/webp，nativeImage 按内容识别
  const image = nativeImage.createFromDataURL(dataUrl)
  if (image.isEmpty()) {
    throw new Error(`invalid image data (${dataUrl.slice(0, 40)})`)
  }
  const png = image.toPNG()
  const bytes = new Uint8Array(png.length)
  bytes.set(png)
  const blob = new Blob([bytes.buffer], { type: 'image/png' })
  await clipboard.write([new ClipboardItem({ 'image/png': blob })])
}

let tmpCleanupTimer: ReturnType<typeof setTimeout> | null = null
let tmpCleanupRunning = false
let tmpCleanupFailedRounds = 0

/**
 * 空闲清理的安全点（docs/packaging.md §7.1）：所有下载结束/暂停/取消后等 60 秒，
 * 仍无活动进程才清 tmp；work 另有 5 分钟 mtime 门槛，刚新建的工作目录不会被误删。
 * 若还有未满 5 分钟的残留，每 60 秒重试一次，直到清空（满足「空闲 5 分钟后为空」）。
 */
function scheduleTmpCleanup(): void {
  if (tmpCleanupTimer) clearTimeout(tmpCleanupTimer)
  tmpCleanupTimer = setTimeout(() => {
    void runTmpCleanup()
  }, 60_000)
  tmpCleanupTimer.unref()
}

async function runTmpCleanup(): Promise<void> {
  tmpCleanupTimer = null
  if (tmpCleanupRunning) return
  tmpCleanupRunning = true
  try {
    if (hasActiveDownloads()) return
    // 外部 CLI 也可能在写同一个 dataRoot 的 tmp/work：有 milkydl.exe 就顺延
    if (await anyMilkydlRunning()) {
      scheduleTmpCleanup()
      return
    }
    // 等待外部进程查询期间用户可能已开始下载：清理途中也用同一判断随时停下
    if (hasActiveDownloads()) return
    const result = await cleanupTmpDirs(getSettings().dataRoots, hasActiveDownloads)
    if (result.removed > 0) {
      appendQueueLog(`tmp-clean removed=${result.removed} young=${result.young} failed=${result.failed}`)
    }
    if (hasActiveDownloads()) return
    if (result.removed > 0) tmpCleanupFailedRounds = 0
    if (result.young > 0) {
      scheduleTmpCleanup()
    } else if (result.failed > 0) {
      // 被占用/权限不足：有限次隔分钟重试，仍失败就放弃，等下次启动或下载结束再清
      tmpCleanupFailedRounds += 1
      if (tmpCleanupFailedRounds <= 3) {
        scheduleTmpCleanup()
      } else {
        tmpCleanupFailedRounds = 0
        appendQueueLog(`tmp-clean-deferred failed=${result.failed}`)
      }
    } else {
      tmpCleanupFailedRounds = 0
    }
  } catch {
    // 清理失败不影响下载与界面
  } finally {
    tmpCleanupRunning = false
  }
}

app.whenReady().then(() => {
  if (!singleInstance) return
  // 缓存与日志搬到 LocalAppData；必须先于任何日志写入与云端扫描
  migrateDerivedDirs()
  // 若程序目录存在凭据则迁移到 userData，必须在建窗口（渲染层会立刻查登录态）之前完成
  migrateLegacyAuth()
  ensureLogsFresh()
  // 启动时没有下载进程，是清理 tmp 的安全点（work ≥5 分钟、resume ≥7 天）
  void runTmpCleanup()

  protocol.handle('media', handleMedia)

  ipcMain.handle('library:scan', () => scanLibrary())
  ipcMain.handle('library:settings', () => getSettings())
  ipcMain.handle('library:setDataRoot', (_e, root: string) => setDataRoot(root))
  ipcMain.handle('library:dataRoots', () => dataRootStats())
  ipcMain.handle('library:createDataRoot', () => pickNewDataRoot(mainWindow))
  ipcMain.handle('library:addDataRoot', () => pickExistingDataRoot(mainWindow))
  ipcMain.handle('library:deleteDataRoot', (_e, root: string) => deleteDataRoot(root))
  ipcMain.handle('library:migrateDataRoot', (_e, from: string, to: string) => migrateDataRoot(from, to))
  ipcMain.handle('library:setDownloadQuality', (_e, quality: DownloadQuality) => setDownloadQuality(quality))
  ipcMain.handle('library:setManualVideoQuality', (_e, enabled: boolean) => setManualVideoQuality(enabled))
  ipcMain.handle('library:setQualityOverride', (_e, bvid: string, quality: DownloadQuality | null) =>
    setQualityOverride(bvid, quality)
  )
  ipcMain.handle('library:setTrashDelete', (_e, enabled: boolean) => setTrashDelete(enabled))
  ipcMain.handle('library:setConcurrency', (_e, value: DownloadConcurrency) => setConcurrency(value))
  ipcMain.handle('library:deleteVideos', (_e, entries: DeleteVideoEntry[]) => deleteVideos(entries))
  ipcMain.handle('library:discardDamagedCopies', (_e, bvid: string) => discardDamagedCopies(bvid))
  ipcMain.handle('library:pickDataRoot', () => pickDataRoot(mainWindow))
  ipcMain.handle('library:reveal', (_e, rootId?: string, subPath?: string) => revealInLibrary(rootId, subPath))
  ipcMain.handle('title:saveImage', (_e, dataUrl: string, defaultName: string) => saveImageFile(dataUrl, defaultName))
  ipcMain.handle('title:copyImage', (_e, dataUrl: string) => copyImageToClipboard(dataUrl))

  // ---- milkydl：登录态 / 扫码登录 / 下载 ----
  ipcMain.handle('auth:state', () => readLoginState())
  ipcMain.handle('auth:login', async (event) => {
    const sink = (e: MilkydlEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('auth:event', e)
    }
    await startLogin(sink)
  })
  ipcMain.handle('auth:cancel', () => cancelLogin())
  ipcMain.handle('download:video', async (event, bvid: string, quality: DownloadQuality, fav?: number) => {
    const sink = (e: MilkydlEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('download:event', e)
    }
    try {
      await downloadVideo(bvid, quality, sink, fav)
    } finally {
      scheduleTmpCleanup()
    }
  })
  ipcMain.handle('download:cancel', async (_e, bvid: string) => {
    try {
      await cancelDownload(bvid)
    } finally {
      scheduleTmpCleanup()
    }
  })
  ipcMain.handle('download:pause', async (_e, bvid: string) => {
    try {
      await pauseDownload(bvid)
    } finally {
      scheduleTmpCleanup()
    }
  })
  ipcMain.on('log:renderer', (_e, line: string) => appendQueueLog(String(line)))
  ipcMain.handle('probe:video', (_e, bvid: string) => probeVideo(bvid))
  ipcMain.handle('fav:scan', () => scanFavorites())
  ipcMain.handle('fav:sync', async (event, fid: number, quality: DownloadQuality) => {
    const sink = (e: MilkydlEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('download:event', e)
    }
    try {
      await syncFavorite(fid, quality, sink)
    } finally {
      scheduleTmpCleanup()
    }
  })

  // ---- 真实云端：收藏夹缓存 + 只读扫描 + 按视频归档 ----
  ipcMain.handle('cloud:scan', (_e, options?: CloudScanOptions) => scanCloud(options))
  ipcMain.handle('cloud:videos', (_e, fid: number) => listCloudVideos(fid))
  ipcMain.handle('cloud:covers', (_e, fid: number, bvids: string[]) =>
    requestCloudCovers(fid, Array.isArray(bvids) ? bvids.filter((bvid) => typeof bvid === 'string') : [])
  )
  ipcMain.handle(
    'cloud:archive',
    async (event, taskId: string, fid: number, bvid: string, quality: DownloadQuality) => {
      const sink = (e: MilkydlEvent) => {
        if (!event.sender.isDestroyed()) event.sender.send('cloud:event', { taskId, event: e })
      }
      try {
        await archiveCloudVideo(fid, bvid, quality, sink)
      } finally {
        scheduleTmpCleanup()
      }
    }
  )

  // ---- 可再生缓存：设置页显示占用 / 清理 ----
  ipcMain.handle('cache:stats', () => cacheStats())
  ipcMain.handle('cache:clear', () => clearCaches(() => !hasActiveDownloads()))

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
