import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { DOWNLOAD_QUALITY_LABELS, type DownloadQuality } from '../../../shared/types'
import {
  normalizeCloudScenario,
  type CloudArchiveEvent,
  type CloudDownloadProgress,
  type CloudFavorite,
  type CloudScanMode,
  type CloudScanOptions,
  type CloudVideo
} from '@/lib/cloud'
import { createBridgeCloudClient } from '@/lib/cloudBridge'
import { bridge } from '@/lib/env'
import { createMockCloudClient } from '@/mocks/cloud'

export type CloudStatus = 'idle' | 'loading' | 'ready' | 'error' | 'unavailable'

export interface CloudVideosState {
  status: 'loading' | 'ready' | 'error'
  items: CloudVideo[]
  error: string | null
}

const EMPTY_VIDEOS: Record<number, CloudVideosState> = {}
const EMPTY_DOWNLOADS: Record<string, CloudDownloadProgress> = {}
/** 归档队列的并发派发数：同时 2 个 milkydl 进程 × 单视频分块并发（设置页可调） */
const ARCHIVE_CONCURRENCY = 2

/** 用户主动取消（不是失败）：批次汇总时不计入失败 */
class CancelledError extends Error {}
/** 暂停中止：保留断点，既不算完成也不算失败 */
class PausedError extends CancelledError {}
/** 任务没被派发（重复入队、扫描已重置）：既不算完成也不算失败 */
class SkippedError extends CancelledError {}

/** 单条归档的真实结局：只有 done 能对用户说「已归档」 */
export type ArchiveOutcome = 'done' | 'paused' | 'cancelled' | 'skipped' | 'failed'

/** 批次里一条 allSettled 结果 → 结局；队列层的错误分类只在模块内可见，页面据此汇总 */
export function archiveOutcomeOf(result: PromiseSettledResult<ArchiveOutcome>): ArchiveOutcome {
  if (result.status === 'fulfilled') return result.value
  if (result.reason instanceof SkippedError) return 'skipped'
  if (result.reason instanceof PausedError) return 'paused'
  if (result.reason instanceof CancelledError) return 'cancelled'
  return 'failed'
}

/** 计数：done / paused / cancelled / skipped / failed */
export function countOutcomes(results: Array<PromiseSettledResult<ArchiveOutcome>>): Record<ArchiveOutcome, number> {
  const counts: Record<ArchiveOutcome, number> = { done: 0, paused: 0, cancelled: 0, skipped: 0, failed: 0 }
  for (const result of results) counts[archiveOutcomeOf(result)] += 1
  return counts
}

interface ArchiveTask {
  fid: number
  video: CloudVideo
  qualityFor: (bvid: string) => DownloadQuality
  resolve: () => void
  reject: (reason: unknown) => void
}

/** 「全部暂停」时在途任务的快照：继续时按它恢复，并按“下过 > 进度 > 小文件”排序 */
interface PausedSnapshotEntry {
  quality: DownloadQuality
  started: boolean
  downloadedBytes: number
  totalBytes: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 云端收藏夹状态：唯一数据入口是 CloudClient。
 * 默认走真实 bridge；只有开发期显式 `?mock=` 才用 mocks/cloud.ts。
 * mock 下载进度按 12 步模拟；真实下载进度来自 milkydl 的 NDJSON 事件。
 */
export function useCloudFavorites() {
  const [searchParams] = useSearchParams()
  const mockMode = import.meta.env.DEV && searchParams.has('mock')
  const scenario = normalizeCloudScenario(searchParams.get('mock'))
  const client = useMemo(
    () => (mockMode ? createMockCloudClient(scenario) : createBridgeCloudClient()),
    [mockMode, scenario]
  )

  const [status, setStatus] = useState<CloudStatus>(mockMode ? 'idle' : 'loading')
  const [loggedIn, setLoggedIn] = useState(false)
  const [favorites, setFavorites] = useState<CloudFavorite[]>([])
  const [scannedAt, setScannedAt] = useState<string | null>(null)
  const [lastScanMode, setLastScanMode] = useState<CloudScanMode | null>(null)
  const [newCount, setNewCount] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [syncingFid, setSyncingFid] = useState<number | null>(null)
  const [downloads, setDownloads] = useState<Record<string, CloudDownloadProgress>>(EMPTY_DOWNLOADS)
  const [videos, setVideos] = useState<Record<number, CloudVideosState>>(EMPTY_VIDEOS)

  const favoritesRef = useRef<CloudFavorite[]>([])
  const cursorRef = useRef<string | null>(null)
  const videosRef = useRef<Record<number, CloudVideosState>>(EMPTY_VIDEOS)
  const downloadsRef = useRef<Record<string, CloudDownloadProgress>>(EMPTY_DOWNLOADS)
  const inFlight = useRef(new Map<number, Promise<void>>())
  const scanSeq = useRef(0)
  /** mock 失败只触发一次，重试必成功，方便演示“失败 → 重试” */
  const failureUsed = useRef(false)
  /** 统一归档队列：单卡归档与整夹归档都先进队列，满 2 个在跑时其余等待 */
  const queueRef = useRef<ArchiveTask[]>([])
  const activeCountRef = useRef(0)
  /** 正在占队列槽位的 BV（等待或下载中）：与 UI 状态解耦，防止扫描重置后重复入队 */
  const activeBvidsRef = useRef(new Set<string>())
  /** 用户点了取消的 BV（下载中进程被杀后，错误不再显示为失败） */
  const cancelledRef = useRef(new Set<string>())
  /** 用户点了暂停的 BV（kill 后安静收场，卡片保留“已暂停”，可继续续传） */
  const userPausedRef = useRef(new Set<string>())
  /** 点「全部暂停」那一刻在途任务的快照（含画质与进度），「全部继续」据此对账与排序 */
  const pausedBatchRef = useRef<Map<string, PausedSnapshotEntry> | null>(null)

  /** 队列排障日志：写主进程当天日志文件（失败静默，浏览器预览无主进程时忽略） */
  const log = (line: string) => {
    try {
      bridge.logQueue(line)
    } catch {
      /* 忽略 */
    }
  }

  const updateVideos = useCallback((fid: number, next: CloudVideosState) => {
    videosRef.current = { ...videosRef.current, [fid]: next }
    setVideos(videosRef.current)
  }, [])

  const replaceFavorites = useCallback((next: CloudFavorite[]) => {
    favoritesRef.current = next
    setFavorites(next)
  }, [])

  const updateDownload = useCallback((bvid: string, next: CloudDownloadProgress | null) => {
    const map = { ...downloadsRef.current }
    if (next) map[bvid] = next
    else delete map[bvid]
    downloadsRef.current = map
    setDownloads(map)
  }, [])

  const clearDownloads = useCallback(() => {
    downloadsRef.current = EMPTY_DOWNLOADS
    setDownloads(EMPTY_DOWNLOADS)
  }, [])

  const markArchived = useCallback(
    (fid: number, bvid: string, quality?: DownloadQuality) => {
      const current = videosRef.current[fid]
      const wasArchived = current?.items.find((video) => video.bvid === bvid)?.archived === true
      if (current) {
        updateVideos(fid, {
          status: 'ready',
          items: current.items.map((video) =>
            video.bvid === bvid
              ? {
                  ...video,
                  archived: true,
                  damaged: false,
                  quality: quality ? DOWNLOAD_QUALITY_LABELS[quality] : video.quality
                }
              : video
          ),
          error: null
        })
      }
      setFavorites((prev) => {
        const next = prev.map((favorite) =>
          favorite.fid === fid
            ? {
                ...favorite,
                // 修复已归档的损坏视频不重复计数
                archivedCount: wasArchived
                  ? favorite.archivedCount
                  : Math.min(favorite.mediaCount, favorite.archivedCount + 1),
                lastSyncedAt: new Date().toISOString()
              }
            : favorite
        )
        favoritesRef.current = next
        return next
      })
    },
    [updateVideos]
  )

  const scan = useCallback(
    async (options: CloudScanOptions = {}): Promise<boolean> => {
      if (!client) {
        setStatus('unavailable')
        return false
      }
      const initial = favoritesRef.current.length === 0
      const full = options.full === true
      const seq = ++scanSeq.current
      setError(null)

      if (full) {
        setStatus('loading')
        replaceFavorites([])
        cursorRef.current = null
        setLoggedIn(false)
        setScannedAt(null)
        setLastScanMode(null)
        setNewCount(0)
        setSyncingFid(null)
        setVideos(EMPTY_VIDEOS)
        videosRef.current = EMPTY_VIDEOS
        clearDownloads()
        failureUsed.current = false
        inFlight.current.clear()
      } else if (initial) {
        setStatus('loading')
      } else {
        setRefreshing(true)
      }

      try {
        const since = options.since ?? cursorRef.current
        const result = await client.scan({ ...options, full, since })
        if (seq !== scanSeq.current) return false
        cursorRef.current = result.cursor
        setLoggedIn(result.loggedIn)
        replaceFavorites(result.favorites)
        setScannedAt(result.scannedAt)
        setLastScanMode(result.mode)
        setNewCount(result.newCount)
        setStatus('ready')
        return true
      } catch (scanError) {
        if (seq !== scanSeq.current) return false
        setError(messageOf(scanError))
        if (full || initial) setStatus('error')
        return false
      } finally {
        if (seq === scanSeq.current) setRefreshing(false)
      }
    },
    [clearDownloads, client, replaceFavorites]
  )

  useEffect(() => {
    void scan()
  }, [scan])

  const loadVideos = useCallback(
    async (fid: number, force = false) => {
      if (!client) return
      const running = inFlight.current.get(fid)
      if (running) {
        if (!force) return
        await running.catch(() => {})
      }
      const current = videosRef.current[fid]
      const generation = scanSeq.current
      const run = (async () => {
        // 已有内容时静默刷新（不闪骨架），但必须重新向主进程取：本地损坏副本可能在别处被删除/修复
        if (!current || current.status !== 'ready') {
          updateVideos(fid, { status: 'loading', items: current?.items ?? [], error: null })
        }
        try {
          const items = await client.listVideos(fid)
          if (generation !== scanSeq.current) return
          updateVideos(fid, { status: 'ready', items, error: null })
        } catch (videoError) {
          if (generation !== scanSeq.current) return
          updateVideos(fid, {
            status: 'error',
            items: current?.items ?? [],
            error: messageOf(videoError)
          })
        }
      })()
      inFlight.current.set(fid, run)
      try {
        await run
      } finally {
        if (inFlight.current.get(fid) === run) inFlight.current.delete(fid)
      }
    },
    [client, updateVideos]
  )

  /** mock 单视频下载：12 步推进；archiveerror/risk 首次在 42% 失败/暂停，重试成功。 */
  const simulateDownload = useCallback(
    async (fid: number, video: CloudVideo, generation: number, quality: DownloadQuality): Promise<void> => {
      if (!client) return
      const total = Math.max(video.sizeBytes, 1)
      const stepMs = 220 + (video.duration % 80)
      const speed = total / ((stepMs * 12) / 1000)
      const shouldFail = (scenario === 'archiveerror' || scenario === 'risk') && !failureUsed.current
      updateDownload(video.bvid, {
        state: 'downloading',
        downloadedBytes: 0,
        totalBytes: total,
        speedBytesPerSecond: speed,
        quality,
        started: true
      })

      for (let step = 1; step <= 12; step += 1) {
        await sleep(stepMs)
        if (userPausedRef.current.has(video.bvid)) {
          const current = downloadsRef.current[video.bvid]
          if (current) updateDownload(video.bvid, { ...current, state: 'paused', speedBytesPerSecond: 0 })
          throw new PausedError('已暂停')
        }
        if (generation !== scanSeq.current) return
        if (shouldFail && step >= 5) {
          failureUsed.current = true
          const paused = scenario === 'risk'
          const message = paused
            ? 'Mock：触发风控，已暂停（示例）'
            : 'Mock：下载失败（B 站返回 -404，示例）'
          if (paused) {
            updateDownload(video.bvid, {
              state: 'paused',
              downloadedBytes: Math.round((total * step) / 12),
              totalBytes: total,
              speedBytesPerSecond: 0,
              quality,
              started: true,
              error: message
            })
          } else {
            // 失败不再保留卡片状态：只靠 toast 提示，卡片收回未归档
            updateDownload(video.bvid, null)
          }
          throw paused ? new PausedError(message) : new Error(message)
        }
        updateDownload(video.bvid, {
          state: 'downloading',
          downloadedBytes: Math.round((total * step) / 12),
          totalBytes: total,
          speedBytesPerSecond: speed,
          quality,
          started: true
        })
      }

      await client.archiveVideo(fid, video.bvid, quality)
      if (generation !== scanSeq.current) return
      updateDownload(video.bvid, null)
      markArchived(fid, video.bvid, quality)
    },
    [client, markArchived, scenario, updateDownload]
  )

  /** 只刷新当前云端夹：重新扫描该 fid，再重载视频缓存。 */
  const refreshFavorite = useCallback(
    async (fid: number): Promise<boolean> => {
      if (!client) return false
      const generation = scanSeq.current
      setRefreshing(true)
      setError(null)
      try {
        const result = await client.scan({ fid })
        if (generation !== scanSeq.current) return false
        const favorite = result.favorites.find((item) => item.fid === fid)
        if (favorite) {
          const next = favoritesRef.current.map((item) => (item.fid === fid ? favorite : item))
          if (!next.some((item) => item.fid === fid)) next.push(favorite)
          replaceFavorites(next)
        }
        setLoggedIn(result.loggedIn)
        setScannedAt(result.scannedAt)
        setLastScanMode(result.mode)
        setNewCount(result.newCount)
        const items = await client.listVideos(fid)
        if (generation !== scanSeq.current) return false
        updateVideos(fid, { status: 'ready', items, error: null })
        setStatus('ready')
        return true
      } catch (scanError) {
        if (generation !== scanSeq.current) return false
        setError(messageOf(scanError))
        return false
      } finally {
        if (generation === scanSeq.current) setRefreshing(false)
      }
    },
    [client, replaceFavorites, updateVideos]
  )

  /** 真实单视频归档：把 milkydl 的 NDJSON 事件映射到封面进度。 */
  const archiveRealDownload = useCallback(
    async (fid: number, video: CloudVideo, generation: number, quality: DownloadQuality): Promise<void> => {
      if (!client) return
      let done = false
      let paused = false
      let lastError: string | null = null
      updateDownload(video.bvid, {
        state: 'downloading',
        downloadedBytes: 0,
        totalBytes: 0,
        speedBytesPerSecond: 0,
        quality,
        started: true
      })

      const onEvent = (event: CloudArchiveEvent) => {
        if (generation !== scanSeq.current) return
        switch (event.type) {
          case 'stage': {
            const stage = String(event.stage ?? '')
            if (stage === 'parsing' || stage === 'downloading' || stage === 'merging') {
              const current = downloadsRef.current[video.bvid]
              if (current) {
                updateDownload(video.bvid, { ...current, stage })
              }
            }
            break
          }
          case 'page_progress': {
            const downloaded = Number(event.downloaded ?? 0)
            const total = Number(event.total ?? 0)
            const speed = Number(event.speed ?? 0)
            updateDownload(video.bvid, {
              state: 'downloading',
              downloadedBytes: downloaded,
              totalBytes: total,
              speedBytesPerSecond: speed,
              quality,
              started: true,
              stage: 'downloading'
            })
            break
          }
          case 'risk':
            paused = true
            updateDownload(video.bvid, {
              state: 'paused',
              downloadedBytes: 0,
              totalBytes: 0,
              speedBytesPerSecond: 0,
              quality,
              started: true,
              error: `触发风控：${String(event.message ?? '')}`
            })
            break
          case 'error':
            // 失败不再单独成态：只记录错误，卡片状态在 catch 里收回未归档
            lastError = String(event.message ?? '下载失败')
            break
          case 'video_done':
          case 'video_skipped':
            done = true
            break
        }
      }

      try {
        await client.archiveVideo(fid, video.bvid, quality, onEvent)
        if (userPausedRef.current.has(video.bvid)) {
          // 用户暂停：保留当前进度显示，状态转“已暂停”，不计入归档成功
          const current = downloadsRef.current[video.bvid]
          if (current) updateDownload(video.bvid, { ...current, state: 'paused', speedBytesPerSecond: 0 })
          throw new PausedError('已暂停')
        }
        if (cancelledRef.current.has(video.bvid)) {
          // 取消时主进程会安静 resolve：这里必须拦住，不能当成功去标记已归档
          updateDownload(video.bvid, null)
          throw new CancelledError('已取消')
        }
        if (generation !== scanSeq.current) {
          // 扫描已重置：归档结果不再回写，但必须撤掉“下载中”状态，否则按钮永久灰
          log(`drop-generation-done ${video.bvid}`)
          updateDownload(video.bvid, null)
          return
        }
        if (paused) throw new PausedError('触发风控，已暂停')
        if (lastError && !done) throw new Error(lastError)
        updateDownload(video.bvid, null)
        markArchived(fid, video.bvid, quality)
      } catch (error) {
        if (userPausedRef.current.has(video.bvid)) {
          const current = downloadsRef.current[video.bvid]
          if (current) updateDownload(video.bvid, { ...current, state: 'paused', speedBytesPerSecond: 0 })
          throw new PausedError('已暂停')
        }
        if (cancelledRef.current.has(video.bvid)) {
          // 用户取消：清掉卡片状态，交给队列汇总，不算失败
          updateDownload(video.bvid, null)
          throw new CancelledError('已取消')
        }
        if (generation !== scanSeq.current) {
          // 扫描已重置：同样只负责把卡片状态收回，不标失败
          updateDownload(video.bvid, null)
          throw new SkippedError('扫描已更新，停止追踪此归档')
        }
        // 失败不再保留卡片状态：错误抛给页面 toast，卡片收回未归档；风控例外，保留“已暂停”等用户重试
        if (!paused) updateDownload(video.bvid, null)
        throw error
      }
    },
    [client, markArchived, updateDownload]
  )

  /** 队列泵：有空位就派发下一个任务 */
  const pumpQueue = useCallback(() => {
    while (activeCountRef.current < ARCHIVE_CONCURRENCY && queueRef.current.length > 0) {
      const task = queueRef.current.shift()!
      activeCountRef.current += 1
      void (async () => {
        try {
          if (cancelledRef.current.has(task.video.bvid)) {
            task.reject(new CancelledError('已取消'))
            return
          }
          // 修复/补归档都不预先删本地副本：milkydl 逐页核对账本，好页保留、
          // 坏页下到工作区后原子覆盖，中途暂停/取消时原副本始终还在
          // 派发瞬间才读画质：队列里排队的视频跟随最新设置
          const quality = task.qualityFor(task.video.bvid)
          if (mockMode) await simulateDownload(task.fid, task.video, scanSeq.current, quality)
          else await archiveRealDownload(task.fid, task.video, scanSeq.current, quality)
          task.resolve()
        } catch (error) {
          task.reject(error)
        } finally {
          cancelledRef.current.delete(task.video.bvid)
          userPausedRef.current.delete(task.video.bvid)
          activeBvidsRef.current.delete(task.video.bvid)
          activeCountRef.current -= 1
          pumpQueue()
        }
      })()
    }
  }, [archiveRealDownload, mockMode, simulateDownload])

  /** 入队一个归档任务；返回的 Promise 在完成时 resolve、失败/取消时 reject */
  const enqueueArchive = useCallback(
    (fid: number, video: CloudVideo, qualityFor: (bvid: string) => DownloadQuality): Promise<void> => {
      // 队列槽位与 UI 状态解耦：即使扫描重置清掉了 downloads 状态，也不允许同一 BV 重复入队
      if (activeBvidsRef.current.has(video.bvid)) {
        log(`enqueue-dup ${video.bvid}`)
        return Promise.reject(new SkippedError('已在归档队列中'))
      }
      cancelledRef.current.delete(video.bvid)
      activeBvidsRef.current.add(video.bvid)
      updateDownload(video.bvid, {
        state: 'waiting',
        downloadedBytes: 0,
        totalBytes: video.sizeBytes,
        speedBytesPerSecond: 0,
        quality: qualityFor(video.bvid)
      })
      return new Promise<void>((resolve, reject) => {
        queueRef.current.push({ fid, video, qualityFor, resolve, reject })
        pumpQueue()
      })
    },
    [pumpQueue, updateDownload]
  )

  /** 整夹归档的汇总结果：archived = 真正完成的条数（暂停/取消、失败都不算“已完成”） */
  const archiveFavorite = useCallback(
    async (
      fid: number,
      qualityFor: (bvid: string) => DownloadQuality
    ): Promise<{ archived: number; failures: number; cancelled: number } | null> => {
      if (!client || syncingFid !== null) return null
      const generation = scanSeq.current
      let items: CloudVideo[]
      const current = videosRef.current[fid]
      if (current?.status === 'ready') {
        items = current.items
      } else {
        items = await client.listVideos(fid)
        if (generation !== scanSeq.current) return null
        updateVideos(fid, { status: 'ready', items, error: null })
      }

      const targets = items.filter((video) => !video.archived && !video.invalid)
      if (targets.length === 0) {
        setFavorites((prev) =>
          prev.map((favorite) =>
            favorite.fid === fid
              ? {
                  ...favorite,
                  archivedCount: items.filter((video) => video.archived).length,
                  lastSyncedAt: new Date().toISOString()
                }
              : favorite
          )
        )
        return { archived: 0, failures: 0, cancelled: 0 }
      }

      log(`batch-start fid=${fid} targets=${targets.length}`)
      setSyncingFid(fid)

      try {
        // 全部目标进统一队列：同一时刻最多 ARCHIVE_CONCURRENCY 个在下载，
        // 其余显示等待中；单条失败/取消不中断队列，结尾统一汇总。
        // 损坏副本也在同一目录里就地修复（不预先删除）：账本核对的页保留，坏页原子覆盖。
        const results = await Promise.allSettled(
          targets.map((video) => enqueueArchive(fid, video, qualityFor))
        )
        if (generation !== scanSeq.current) return null

        let failures = 0
        let cancelled = 0
        for (const result of results) {
          if (result.status !== 'rejected') continue
          if (result.reason instanceof CancelledError) cancelled += 1
          else failures += 1
        }
        // 只有 promise 真正 resolve 的那几条算「已完成」（每条完成时已 markArchived 并累加计数）；
        // 用 fulfilled 计数而不是「总数 − 失败 − 取消」，重复入队被跳过的条不会被误算
        const archived = results.filter((result) => result.status === 'fulfilled').length
        log(`batch-done fid=${fid} archived=${archived} failures=${failures} cancelled=${cancelled}`)
        return { archived, failures, cancelled }
      } finally {
        setSyncingFid(null)
      }
    },
    [client, enqueueArchive, syncingFid, updateVideos]
  )

  const archiveVideo = useCallback(
    async (fid: number, bvid: string, quality: DownloadQuality): Promise<ArchiveOutcome> => {
      if (!client) return 'skipped'
      const current = videosRef.current[fid]
      const video = current?.items.find((item) => item.bvid === bvid)
      if (!video || video.invalid) return 'skipped'
      const progress = downloadsRef.current[bvid]
      if (progress?.state === 'waiting' || progress?.state === 'downloading') return 'skipped'
      // 已归档的不重下（损坏副本的 archived 为 false，会直接进队列就地修复）
      if (video.archived) return 'skipped'
      try {
        // 单卡归档/继续也走队列：槽位满时显示等待中，而不是直接开新进程
        await enqueueArchive(fid, video, () => quality)
        return 'done'
      } catch (error) {
        if (error instanceof SkippedError) return 'skipped'
        if (error instanceof PausedError) return 'paused'
        if (error instanceof CancelledError) return 'cancelled'
        throw error
      }
    },
    [client, enqueueArchive]
  )

  /** 修复本地损坏视频（可不在云端列表里）：走同一归档队列，在原目录里就地修复 */
  const repairVideo = useCallback(
    async (fid: number, bvid: string, quality: DownloadQuality): Promise<ArchiveOutcome> => {
      if (!client) return 'skipped'
      const progress = downloadsRef.current[bvid]
      if (progress?.state === 'waiting' || progress?.state === 'downloading') return 'skipped'
      const found = videosRef.current[fid]?.items.find((item) => item.bvid === bvid)
      const video: CloudVideo = found ?? {
        bvid,
        title: bvid,
        upper: '',
        upperId: 0,
        duration: 0,
        publishedAt: '',
        sizeBytes: 0,
        archived: false,
        invalid: false,
        damaged: true
      }
      try {
        // 修复也走同一目录：不预删任何本地副本，坏页原子覆盖、好页保留
        await enqueueArchive(fid, video, () => quality)
        return 'done'
      } catch (error) {
        if (error instanceof SkippedError) return 'skipped'
        if (error instanceof PausedError) return 'paused'
        if (error instanceof CancelledError) return 'cancelled'
        throw error
      }
    },
    [client, enqueueArchive]
  )

  /** 取消一个等待中/下载中的归档：清 UI 状态，主进程杀进程并删除未完成文件 */
  const cancelDownload = useCallback(
    async (bvid: string): Promise<void> => {
      cancelledRef.current.add(bvid)
      const queue = queueRef.current
      const index = queue.findIndex((task) => task.video.bvid === bvid)
      if (index >= 0) {
        const [task] = queue.splice(index, 1)
        updateDownload(bvid, null)
        // 出队任务不会再进 pump 的 finally，槽位必须在这里释放
        activeBvidsRef.current.delete(bvid)
        task?.reject(new CancelledError('已取消'))
      } else {
        // 已在下载：先清卡片，主进程负责杀进程与清理文件
        updateDownload(bvid, null)
      }
      try {
        await bridge.cancelDownload(bvid)
      } catch {
        // 主进程清理失败不阻塞 UI；残留由孤儿清理兜底
      }
    },
    [updateDownload]
  )

  /** 暂停一个下载中任务：杀进程但保留半成品与断点，槽位立即释放；继续时走归档按钮续传。
   * 返回是否真的暂停了一个在跑的任务（已经结束的不能算进「已暂停 N 个」）。 */
  const pauseDownload = useCallback(async (bvid: string): Promise<boolean> => {
    if (downloadsRef.current[bvid]?.state !== 'downloading') return false
    userPausedRef.current.add(bvid)
    try {
      await bridge.pauseDownload(bvid)
    } catch {
      // 主进程没有在跑的进程（刚好结束）也不阻塞；状态在校验处收敛
    }
    return true
  }, [])

  /** 一次取消全部等待中/下载中/已暂停的归档（页头「全部取消」）；返回取消的数量 */
  const cancelAllDownloads = useCallback(async (): Promise<number> => {
    const bvids = new Set<string>()
    for (const task of queueRef.current) bvids.add(task.video.bvid)
    for (const [bvid, download] of Object.entries(downloadsRef.current)) {
      if (download.state === 'waiting' || download.state === 'downloading' || download.state === 'paused') {
        bvids.add(bvid)
      }
    }
    log(`cancel-all n=${bvids.size}`)
    await Promise.all([...bvids].map((bvid) => cancelDownload(bvid)))
    return bvids.size
  }, [cancelDownload])

  /** 一次暂停全部等待中/下载中的归档：等待中的直接出队停在「已暂停」，
   * 下载中的杀进程、保留半成品与断点。同时快照在途任务（含队列里的，含进度），供「全部继续」对账。 */
  const pauseAllDownloads = useCallback(async (): Promise<number> => {
    const snapshot = new Map<string, PausedSnapshotEntry>()
    const remember = (bvid: string, progress: CloudDownloadProgress | undefined, quality: DownloadQuality) => {
      snapshot.set(bvid, {
        quality,
        started: progress?.started === true || (progress?.downloadedBytes ?? 0) > 0,
        downloadedBytes: progress?.downloadedBytes ?? 0,
        totalBytes: progress?.totalBytes ?? 0
      })
    }

    const queued = queueRef.current.splice(0, queueRef.current.length)
    for (const task of queued) {
      const current = downloadsRef.current[task.video.bvid]
      remember(task.video.bvid, current, current?.quality ?? task.qualityFor(task.video.bvid))
      if (current) updateDownload(task.video.bvid, { ...current, state: 'paused', speedBytesPerSecond: 0 })
      activeBvidsRef.current.delete(task.video.bvid)
      task.reject(new PausedError('已暂停'))
    }
    for (const [bvid, download] of Object.entries(downloadsRef.current)) {
      if (download.state === 'downloading' || download.state === 'paused') {
        remember(bvid, download, download.quality ?? 80)
      }
    }
    const running = Object.entries(downloadsRef.current)
      .filter(([, download]) => download.state === 'downloading')
      .map(([bvid]) => bvid)
    pausedBatchRef.current = snapshot
    const settled = await Promise.all(running.map((bvid) => pauseDownload(bvid)))
    const stopped = settled.filter(Boolean).length
    log(`pause-all queued=${queued.length} running=${running.length} stopped=${stopped}`)
    return queued.length + stopped
  }, [pauseDownload, updateDownload])

  /** 一次继续全部「已暂停」任务：以「全部暂停」时的快照为准对账（状态丢了也补回整批），
   * 入队顺序 = 下过（started）> 进度比例高 > 文件小，同值保持原顺序。
   * 只负责重新入队并立刻返回计数——等整批下完再 toast 会把「已继续」说成一个小时后的事。 */
  const resumeAllDownloads = useCallback((): { started: number; skipped: number } => {
    const findVideo = (bvid: string): { fid: number; video: CloudVideo } | null => {
      for (const [fid, state] of Object.entries(videosRef.current)) {
        const video = state.items.find((item) => item.bvid === bvid)
        if (video) return { fid: Number(fid), video }
      }
      return null
    }

    const candidates = new Map<string, PausedSnapshotEntry>(pausedBatchRef.current ?? [])
    for (const [bvid, download] of Object.entries(downloadsRef.current)) {
      if (download.state !== 'paused') continue
      const prev = candidates.get(bvid)
      candidates.set(bvid, {
        quality: download.quality ?? prev?.quality ?? 80,
        started: download.started === true || download.downloadedBytes > 0,
        downloadedBytes: download.downloadedBytes,
        totalBytes: download.totalBytes
      })
    }

    const tasks: Array<{ fid: number; video: CloudVideo; entry: PausedSnapshotEntry }> = []
    for (const [bvid, entry] of candidates) {
      const progress = downloadsRef.current[bvid]
      // 已在队列/下载中的不重复入队
      if (progress && progress.state !== 'paused') continue
      const found = findVideo(bvid)
      if (!found || found.video.archived || found.video.invalid) continue
      tasks.push({ fid: found.fid, video: found.video, entry })
    }

    const ratio = (entry: PausedSnapshotEntry) =>
      entry.totalBytes > 0 ? entry.downloadedBytes / entry.totalBytes : 0
    const sizeOf = (task: (typeof tasks)[number]) => task.video.sizeBytes || task.entry.totalBytes
    tasks.sort((a, b) => {
      if (a.entry.started !== b.entry.started) return a.entry.started ? -1 : 1
      const diff = ratio(b.entry) - ratio(a.entry)
      if (diff !== 0) return diff
      return sizeOf(a) - sizeOf(b)
    })

    log(`resume-all snapshot=${pausedBatchRef.current?.size ?? 0} -> ${tasks.length}`)
    pausedBatchRef.current = null
    let started = 0
    let skipped = 0
    for (const task of tasks) {
      if (activeBvidsRef.current.has(task.video.bvid)) {
        skipped += 1
        continue
      }
      started += 1
      void enqueueArchive(task.fid, task.video, () => task.entry.quality).catch((error: unknown) => {
        // 续传任务没有调用方等结果：失败只写日志，卡片自己回到未归档
        if (!(error instanceof CancelledError)) log(`resume-fail ${task.video.bvid} ${messageOf(error)}`)
      })
    }
    log(`resume-done started=${started} skipped=${skipped}`)
    return { started, skipped }
  }, [enqueueArchive])

  return {
    isMock: mockMode,
    scenario,
    status,
    loggedIn,
    favorites,
    scannedAt,
    lastScanMode,
    newCount,
    refreshing,
    error,
    syncingFid,
    downloads,
    videos,
    scan,
    refreshFavorite,
    loadVideos,
    archiveFavorite,
    archiveVideo,
    repairVideo,
    cancelDownload,
    cancelAllDownloads,
    pauseDownload,
    pauseAllDownloads,
    resumeAllDownloads
  }
}
