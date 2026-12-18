import { useCallback, useRef, useState } from 'react'
import type { DownloadQuality, ProbeResult } from '../../../shared/types'
import { bridge } from '@/lib/env'

export interface QualityCheckTarget {
  bvid: string
  quality: DownloadQuality
}

export interface QualityCheckProgress {
  done: number
  total: number
}

/** 归档前预检的并发探测数：避免一次拉起过多 milkydl 进程 */
const PROBE_CONCURRENCY = 4

/**
 * 请求 1080P 时，视频本身没有 1080P 流但最高有 720P → 本次按 720P 归档；
 * 其余情况（含探测失败、只有更低画质）保持请求档位交给下载器。
 */
export function resolveArchiveQuality(probe: ProbeResult | undefined, requested: DownloadQuality): DownloadQuality {
  if (!probe || requested !== 80) return requested
  const videos = probe.tracks.filter((track) => track.kind === 'video')
  if (videos.some((track) => track.quality === 80)) return 80
  if (videos.some((track) => track.quality === 64)) return 64
  return requested
}

/**
 * 归档前可用画质预检：复用只读 probe 命令，按 BV 缓存结果。
 * 返回 bvid → 实际归档档位（只为检测出 720P 降级的视频返回 64）。
 */
export function useQualityPreflight() {
  const cacheRef = useRef<Map<string, ProbeResult>>(new Map())
  const [progress, setProgress] = useState<QualityCheckProgress | null>(null)

  const check = useCallback(async (targets: QualityCheckTarget[]): Promise<Map<string, DownloadQuality>> => {
    const requested = new Map<string, DownloadQuality>()
    for (const target of targets) {
      if (!requested.has(target.bvid)) requested.set(target.bvid, target.quality)
    }

    const pending = [...requested.keys()].filter((bvid) => !cacheRef.current.has(bvid))
    if (pending.length > 0) {
      const total = requested.size
      let done = total - pending.length
      setProgress({ done, total })
      const queue = [...pending]
      const worker = async () => {
        for (;;) {
          const bvid = queue.shift()
          if (!bvid) return
          try {
            const result = await bridge.probeVideo(bvid)
            // 仅缓存完整成功的探测；失败留给下次重试
            if (result.tracks.length > 0 && result.errors.length === 0) cacheRef.current.set(bvid, result)
          } catch {
            // 探测失败不阻塞归档：按请求档位继续，下载器仍会尝试
          }
          done += 1
          setProgress({ done, total })
        }
      }
      try {
        await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, queue.length) }, () => worker()))
      } finally {
        setProgress(null)
      }
    }

    const resolved = new Map<string, DownloadQuality>()
    for (const [bvid, quality] of requested) {
      resolved.set(bvid, resolveArchiveQuality(cacheRef.current.get(bvid), quality))
    }
    return resolved
  }, [])

  return { check, progress, probing: progress !== null }
}
