/// <reference types="vite/client" />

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
} from '../../shared/types'

/** milkydl 事件（login / video 命令的 NDJSON 行） */
export interface MilkydlEvent {
  type: string
  [key: string]: unknown
}

/** preload 暴露的库接口（src/preload/index.ts） */
export interface MilkypuffieBridge {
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
  saveTitleImage(dataUrl: string, defaultName: string): Promise<string | null>
  copyTitleImage(dataUrl: string): Promise<void>
  cacheStats(): Promise<CacheStats>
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

declare global {
  interface Window {
    milkypuffie: MilkypuffieBridge
  }
}

export {}
