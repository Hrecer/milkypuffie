import { contextBridge, ipcRenderer } from 'electron'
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
} from '../shared/types'

/** milkydl 事件（login / video 命令的 NDJSON 行，字段随事件类型变化） */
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

/** Electron 给 invoke 报错加的「Error invoking remote method 'x': Error:」前缀，剥掉后只留主进程消息 */
function cleanIpcError(error: unknown): never {
  const raw = error instanceof Error ? error.message : String(error)
  throw new Error(raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
}

/** 只读桥 + milkydl 控制（路径校验在主进程做，凭据不下发渲染层） */
const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args).catch(cleanIpcError)

contextBridge.exposeInMainWorld('milkypuffie', {
  scanLibrary: (): Promise<LibraryIndex> => invoke('library:scan'),
  getSettings: (): Promise<AppSettings> => invoke('library:settings'),
  setDataRoot: (root: string): Promise<AppSettings> => invoke('library:setDataRoot', root),
  dataRoots: (): Promise<DataRootInfo[]> => invoke('library:dataRoots'),
  createDataRoot: (): Promise<AppSettings | null> => invoke('library:createDataRoot'),
  addDataRoot: (): Promise<AppSettings | null> => invoke('library:addDataRoot'),
  deleteDataRoot: (root: string): Promise<AppSettings> => invoke('library:deleteDataRoot', root),
  migrateDataRoot: (from: string, to: string): Promise<AppSettings> =>
    invoke('library:migrateDataRoot', from, to),
  setDownloadQuality: (quality: DownloadQuality): Promise<AppSettings> =>
    invoke('library:setDownloadQuality', quality),
  setManualVideoQuality: (enabled: boolean): Promise<AppSettings> =>
    invoke('library:setManualVideoQuality', enabled),
  setQualityOverride: (bvid: string, quality: DownloadQuality | null): Promise<AppSettings> =>
    invoke('library:setQualityOverride', bvid, quality),
  setTrashDelete: (enabled: boolean): Promise<AppSettings> => invoke('library:setTrashDelete', enabled),
  setConcurrency: (value: DownloadConcurrency): Promise<AppSettings> =>
    invoke('library:setConcurrency', value),
  deleteVideos: (entries: DeleteVideoEntry[]): Promise<number> => invoke('library:deleteVideos', entries),
  discardDamagedCopies: (bvid: string): Promise<number> => invoke('library:discardDamagedCopies', bvid),
  pickDataRoot: (): Promise<AppSettings | null> => invoke('library:pickDataRoot'),
  revealLibrary: (rootId?: string, subPath?: string): Promise<void> =>
    invoke('library:reveal', rootId, subPath),
  saveTitleImage: (dataUrl: string, defaultName: string): Promise<string | null> =>
    invoke('title:saveImage', dataUrl, defaultName),
  copyTitleImage: (dataUrl: string): Promise<void> => invoke('title:copyImage', dataUrl),
  cacheStats: (): Promise<CacheStats> => invoke('cache:stats'),
  clearCache: (): Promise<CacheStats> => invoke('cache:clear'),

  getLoginState: (): Promise<{ loggedIn: boolean; statePath: string }> => invoke('auth:state'),
  startLogin: (): Promise<void> => invoke('auth:login'),
  cancelLogin: (): Promise<void> => invoke('auth:cancel'),
  downloadVideo: (bvid: string, quality: DownloadQuality, fav?: number): Promise<void> =>
    invoke('download:video', bvid, quality, fav),
  cancelDownload: (bvid: string): Promise<void> => invoke('download:cancel', bvid),
  pauseDownload: (bvid: string): Promise<void> => invoke('download:pause', bvid),
  logQueue: (line: string): void => ipcRenderer.send('log:renderer', line),
  probeVideo: (bvid: string): Promise<ProbeResult> => invoke('probe:video', bvid),
  scanFavorites: (): Promise<ScannedFavorite[]> => invoke('fav:scan'),
  syncFavorite: (fid: number, quality: DownloadQuality): Promise<void> =>
    invoke('fav:sync', fid, quality),
  cloudScan: (options?: CloudScanOptions): Promise<CloudScanResult> =>
    invoke('cloud:scan', options),
  cloudVideos: (fid: number): Promise<CloudVideo[]> => invoke('cloud:videos', fid),
  cloudCovers: (fid: number, bvids: string[]): Promise<Record<string, string>> =>
    invoke('cloud:covers', fid, bvids),
  onCloudCover: (cb: (event: CloudCoverEvent) => void): (() => void) => {
    const handler = (_: unknown, event: CloudCoverEvent) => cb(event)
    ipcRenderer.on('cloud:cover', handler)
    return () => ipcRenderer.removeListener('cloud:cover', handler)
  },
  cloudArchive: (taskId: string, fid: number, bvid: string, quality: DownloadQuality): Promise<void> =>
    invoke('cloud:archive', taskId, fid, bvid, quality),
  onCloudEvent: (cb: (payload: { taskId: string; event: CloudArchiveEvent }) => void): (() => void) => {
    const handler = (_: unknown, payload: { taskId: string; event: CloudArchiveEvent }) => cb(payload)
    ipcRenderer.on('cloud:event', handler)
    return () => ipcRenderer.removeListener('cloud:event', handler)
  },
  onAuthEvent: (cb: (e: MilkydlEvent) => void): (() => void) => {
    const handler = (_: unknown, e: MilkydlEvent) => cb(e)
    ipcRenderer.on('auth:event', handler)
    return () => ipcRenderer.removeListener('auth:event', handler)
  },
  onDownloadEvent: (cb: (e: MilkydlEvent) => void): (() => void) => {
    const handler = (_: unknown, e: MilkydlEvent) => cb(e)
    ipcRenderer.on('download:event', handler)
    return () => ipcRenderer.removeListener('download:event', handler)
  }
})
