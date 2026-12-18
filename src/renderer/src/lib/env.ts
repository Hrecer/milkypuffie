import type {
  AppSettings,
  CacheStats,
  CloudArchiveEvent,
  CloudCoverEvent,
  CloudScanOptions,
  CloudScanResult,
  CloudVideo,
  DataRootInfo,
  DeleteVideoEntry,
  DownloadConcurrency,
  DownloadQuality,
  LibraryIndex,
  ProbeResult
} from '../../../shared/types'

/** milkydl 事件（login / video 命令的 NDJSON 行） */
export interface MilkydlEvent {
  type: string
  [key: string]: unknown
}

/** 扫描到的自建收藏夹 */
export interface ScannedFavorite {
  fid: number
  title: string
  mediaCount: number
}

const MOCK_PREFS_KEY = 'milkypuffie.download-prefs'

interface MockPrefs {
  downloadQuality: DownloadQuality
  manualVideoQuality: boolean
  qualityOverrides: Record<string, DownloadQuality>
}

function readMockPrefs(): MockPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(MOCK_PREFS_KEY) ?? '{}') as Partial<MockPrefs>
    const quality = raw.downloadQuality === 64 ? 64 : 80
    const overrides: Record<string, DownloadQuality> = {}
    if (raw.qualityOverrides && typeof raw.qualityOverrides === 'object') {
      for (const [bvid, value] of Object.entries(raw.qualityOverrides)) {
        if (/^BV[0-9A-Za-z]{10}$/.test(bvid) && (value === 80 || value === 64)) overrides[bvid] = value
      }
    }
    return {
      downloadQuality: quality,
      manualVideoQuality: raw.manualVideoQuality === true,
      qualityOverrides: overrides
    }
  } catch {
    return { downloadQuality: 80, manualVideoQuality: false, qualityOverrides: {} }
  }
}

function writeMockPrefs(prefs: MockPrefs): void {
  localStorage.setItem(MOCK_PREFS_KEY, JSON.stringify(prefs))
}

/**
 * 运行环境适配层：桌面壳 / 浏览器预览。
 *
 * - 桌面壳（Electron）：preload 注入 window.milkypuffie，走 IPC + media:// 协议。
 * - 浏览器（`npm run dev:web`）：没有 preload，退回到 Vite 插件的 /__mock 接口，
 *   用同一份数据目录提供索引与视频流，方便纯前端调界面。
 *
 * 所有组件只认这里的 `bridge` / `mediaUrl`，不直接摸 window 全局。
 */
export interface LibraryBridge {
  scanLibrary(): Promise<LibraryIndex>
  getSettings(): Promise<AppSettings>
  setDataRoot(root: string): Promise<AppSettings>
  dataRoots(): Promise<DataRootInfo[]>
  createDataRoot(): Promise<AppSettings | null>
  addDataRoot(): Promise<AppSettings | null>
  deleteDataRoot(root: string): Promise<AppSettings>
  migrateDataRoot(from: string, to: string): Promise<AppSettings>
  setDownloadQuality(quality: DownloadQuality): Promise<AppSettings>
  setManualVideoQuality(enabled: boolean): Promise<AppSettings>
  setQualityOverride(bvid: string, quality: DownloadQuality | null): Promise<AppSettings>
  setTrashDelete(enabled: boolean): Promise<AppSettings>
  setConcurrency(value: DownloadConcurrency): Promise<AppSettings>
  deleteVideos(entries: DeleteVideoEntry[]): Promise<number>
  discardDamagedCopies(bvid: string): Promise<number>
  pickDataRoot(): Promise<AppSettings | null>
  revealLibrary(rootId?: string, subPath?: string): Promise<void>
  /** 弹出保存对话框写 PNG；返回保存路径，取消返回 null */
  saveTitleImage(dataUrl: string, defaultName: string): Promise<string | null>
  /** 把 PNG 图片写入系统剪贴板 */
  copyTitleImage(dataUrl: string): Promise<void>
  /** 可再生缓存占用（Chromium 网页缓存 / 云端索引封面 / 诊断日志） */
  cacheStats(): Promise<CacheStats>
  /** 清理网页缓存与诊断日志；返回清理后的占用 */
  clearCache(): Promise<CacheStats>
  getLoginState(): Promise<{ loggedIn: boolean; statePath: string }>
  startLogin(): Promise<void>
  cancelLogin(): Promise<void>
  downloadVideo(bvid: string, quality: DownloadQuality, fav?: number): Promise<void>
  cancelDownload(bvid: string): Promise<void>
  pauseDownload(bvid: string): Promise<void>
  /** 归档队列追踪日志（排障用，写入当天 milkydl 日志文件） */
  logQueue(line: string): void
  probeVideo(bvid: string): Promise<ProbeResult>
  scanFavorites(): Promise<ScannedFavorite[]>
  syncFavorite(fid: number, quality: DownloadQuality): Promise<void>
  cloudScan(options?: CloudScanOptions): Promise<CloudScanResult>
  cloudVideos(fid: number): Promise<CloudVideo[]>
  cloudCovers(fid: number, bvids: string[]): Promise<Record<string, string>>
  onCloudCover(cb: (event: CloudCoverEvent) => void): () => void
  cloudArchive(taskId: string, fid: number, bvid: string, quality: DownloadQuality): Promise<void>
  onCloudEvent(cb: (payload: { taskId: string; event: CloudArchiveEvent }) => void): () => void
  onAuthEvent(cb: (e: MilkydlEvent) => void): () => void
  onDownloadEvent(cb: (e: MilkydlEvent) => void): () => void
}

export const isDesktop = typeof window !== 'undefined' && Boolean(window.milkypuffie)

/** 浏览器预览下的 mock 桥：只读，选择目录/登录/下载不可用 */
const mockBridge: LibraryBridge = {
  async scanLibrary() {
    const resp = await fetch('/__mock/library.json', { cache: 'no-store' })
    if (!resp.ok) throw new Error(`mock 扫描失败：HTTP ${resp.status}`)
    return (await resp.json()) as LibraryIndex
  },
  async getSettings() {
    const index = await this.scanLibrary()
    const roots = index.roots.map((root) => root.path)
    return {
      dataRoots: roots,
      writeTarget: roots[0] ?? '',
      trashDelete: true,
      concurrency: 12,
      ...readMockPrefs()
    }
  },
  async setDataRoot() {
    throw new Error('浏览器预览不支持切换数据目录')
  },
  async dataRoots() {
    const index = await this.scanLibrary()
    return index.roots.map((root, i) => ({
      path: root.path,
      writeTarget: i === 0,
      videoCount: index.favorites.reduce(
        (sum, fav) => sum + fav.videos.filter((video) => video.rootId === root.id).length,
        0
      ),
      empty: index.favorites.every((fav) => fav.videos.every((video) => video.rootId !== root.id))
    }))
  },
  async createDataRoot() {
    throw new Error('浏览器预览不支持新建数据目录')
  },
  async addDataRoot() {
    throw new Error('浏览器预览不支持添加数据目录')
  },
  async deleteDataRoot() {
    throw new Error('浏览器预览不支持删除数据目录')
  },
  async migrateDataRoot() {
    throw new Error('浏览器预览不支持迁移数据目录')
  },
  async setDownloadQuality(quality) {
    const prefs = readMockPrefs()
    writeMockPrefs({ ...prefs, downloadQuality: quality })
    return this.getSettings()
  },
  async setManualVideoQuality(enabled) {
    const prefs = readMockPrefs()
    writeMockPrefs({ ...prefs, manualVideoQuality: enabled })
    return this.getSettings()
  },
  async setQualityOverride(bvid, quality) {
    const prefs = readMockPrefs()
    const qualityOverrides = { ...prefs.qualityOverrides }
    if (quality === null) delete qualityOverrides[bvid]
    else qualityOverrides[bvid] = quality
    writeMockPrefs({ ...prefs, qualityOverrides })
    return this.getSettings()
  },
  async setTrashDelete() {
    throw new Error('浏览器预览不支持修改删除方式')
  },
  async setConcurrency() {
    throw new Error('浏览器预览不支持修改下载并发')
  },
  async deleteVideos() {
    throw new Error('浏览器预览不支持删除归档')
  },
  async discardDamagedCopies() {
    throw new Error('浏览器预览不支持删除归档')
  },
  async pickDataRoot() {
    return null
  },
  async revealLibrary() {
    /* 浏览器里无法定位文件 */
  },
  async saveTitleImage(dataUrl) {
    // 浏览器预览：直接触发下载
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = '标题.png'
    a.click()
    return null
  },
  async copyTitleImage(dataUrl) {
    const blob = await (await fetch(dataUrl)).blob()
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
  },
  async cacheStats() {
    return { sessionBytes: 0, cloudBytes: 0, logBytes: 0, totalBytes: 0 }
  },
  async clearCache() {
    return { sessionBytes: 0, cloudBytes: 0, logBytes: 0, totalBytes: 0 }
  },
  async getLoginState() {
    return { loggedIn: false, statePath: '' }
  },
  async startLogin() {
    throw new Error('浏览器预览不支持扫码登录')
  },
  async cancelLogin() {
    /* no-op */
  },
  async downloadVideo() {
    throw new Error('浏览器预览不支持下载')
  },
  async cancelDownload() {
    throw new Error('浏览器预览不支持取消下载')
  },
  async pauseDownload() {
    throw new Error('浏览器预览不支持暂停下载')
  },
  logQueue() {
    /* 浏览器预览没有主进程日志 */
  },
  async probeVideo(bvid) {
    // 浏览器预览没有 B 站请求：给两条常见档位的假探测结果，供画质面板演示。
    // `?mock=720only` 时只返回 720P，用于演示归档降级确认。
    const hash = typeof window === 'undefined' ? '' : window.location.hash
    const query = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : ''
    const only720 = new URLSearchParams(query).get('mock') === '720only'
    const tracks: ProbeResult['tracks'] = [
      {
        page: 1,
        kind: 'video',
        quality: 80,
        qualityName: '1080P',
        codec: 'AVC',
        bandwidth: 2_500_000,
        sizeBytes: 322 * 1024 * 1024,
        estimated: true,
        width: 1920,
        height: 1080,
        frameRate: '30'
      },
      {
        page: 1,
        kind: 'video',
        quality: 64,
        qualityName: '720P',
        codec: 'AVC',
        bandwidth: 1_400_000,
        sizeBytes: 180 * 1024 * 1024,
        estimated: true,
        width: 1280,
        height: 720,
        frameRate: '30'
      }
    ].filter((track) => !only720 || track.quality === 64)
    return {
      bvid,
      pages: 1,
      tracks,
      totalBytes: only720 ? 180 * 1024 * 1024 : 322 * 1024 * 1024,
      exact: false,
      errors: []
    }
  },
  async scanFavorites() {
    throw new Error('浏览器预览不支持扫描收藏夹')
  },
  async syncFavorite() {
    throw new Error('浏览器预览不支持同步收藏夹')
  },
  async cloudScan() {
    throw new Error('浏览器预览不支持云端扫描；请使用 ?mock= 预览')
  },
  async cloudVideos() {
    throw new Error('浏览器预览不支持云端视频；请使用 ?mock= 预览')
  },
  async cloudCovers() {
    return {}
  },
  async cloudArchive() {
    throw new Error('浏览器预览不支持云端归档')
  },
  onCloudCover() {
    return () => {}
  },
  onCloudEvent() {
    return () => {}
  },
  onAuthEvent() {
    return () => {}
  },
  onDownloadEvent() {
    return () => {}
  }
}

export const bridge: LibraryBridge = isDesktop ? window.milkypuffie : mockBridge

/** 某个 root 下相对 library 的路径 → 可播放/可显示的 URL（逐段编码，中文目录安全） */
export function mediaUrl(rootId: string, relPath: string): string {
  const safe = relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return isDesktop ? `media://lib/${rootId}/${safe}` : `/__mock/media/${rootId}/${safe}`
}
