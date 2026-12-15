import { useEffect, useRef, useState } from 'react'
import type Artplayer from 'artplayer'
import type { Danmu } from 'artplayer-plugin-danmuku'
import {
  applyDanmakuConfig,
  createPlayer,
  destroyPlayer,
  normalizeDanmaku,
  switchSource,
  type DanmakuConfig
} from '@/lib/player'
import { joinRel } from '@/lib/format'
import { mediaUrl } from '@/lib/env'
import type { PlayPageEntry } from '../../../shared/types'

/** 弹幕文件按 URL 缓存（存原始解析结果，每次返回浅拷贝数组） */
const danmakuCache = new Map<string, Danmu[]>()

export async function loadDanmaku(rootId: string, rel: string | null): Promise<Danmu[]> {
  if (!rel) return []
  const url = mediaUrl(rootId, rel)
  const cached = danmakuCache.get(url)
  if (cached) return cached.slice()
  try {
    const resp = await fetch(url)
    if (!resp.ok) return []
    const list = normalizeDanmaku(await resp.json())
    danmakuCache.set(url, list)
    // 插件 emit() 会原地给每条写 $state/$index 等字段；给调用方副本，避免污染缓存
    return list.slice()
  } catch {
    return []
  }
}

export interface UseArtPlayerOptions {
  containerRef: React.RefObject<HTMLDivElement | null>
  /** 视频文件实际所在的 data_root */
  rootId: string
  /** 视频基础相对路径：该 root 的 library 下 `<fav>/<bvid>` */
  base: string
  pages: PlayPageEntry[]
  activeIndex: number
  danmaku: DanmakuConfig
  volume: number
  onVolumeChange: (v: number) => void
  /** 点击飞行弹幕时回调（复制） */
  onDanmakuClick?: (text: string) => void
  enabled: boolean
}

/**
 * 播放器生命周期：
 *  - 挂载：容器就绪 + 有可播文件时创建一次实例
 *  - 切分 P：只换源 + 重装弹幕，不重建（否则音量/全屏/播放进度全丢）
 *  - 弹幕偏好变化：增量 apply，不重建
 * 依赖列表刻意收窄，避免"调音量把播放器推倒重建"这类事故。
 */
export function useArtPlayer(opts: UseArtPlayerOptions) {
  const { containerRef, rootId, base, pages, activeIndex, danmaku, volume, onVolumeChange, onDanmakuClick, enabled } = opts
  const artRef = useRef<Artplayer | null>(null)
  const [ready, setReady] = useState(false)
  const [pageLoading, setPageLoading] = useState(false)

  const page = pages[activeIndex]
  const videoRel = page ? joinRel(base, page.file) : null
  const danmakuRel = page?.danmaku ? joinRel(base, page.danmaku) : null
  const sourceKey = videoRel ? `${rootId}/${videoRel}` : null

  // 挂载时需要读取"当前页"，但不能因此把挂载 effect 绑到 videoRel 上
  const latest = useRef({ videoRel, danmakuRel })
  latest.current = { videoRel, danmakuRel }
  const mountedFor = useRef<string | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!enabled || !container) {
      mountedFor.current = null
      setReady(false)
      return
    }

    const initial = latest.current
    if (!initial.videoRel) {
      setReady(false)
      return
    }

    let disposed = false
    setPageLoading(true)
    void loadDanmaku(rootId, initial.danmakuRel).then((list) => {
      if (disposed) return
      destroyPlayer(artRef.current)
      artRef.current = createPlayer({
        container,
        url: mediaUrl(rootId, initial.videoRel!),
        danmaku: list,
        config: danmaku,
        volume,
        onVolumeChange,
        onDanmakuClick
      })
      mountedFor.current = `${rootId}/${initial.videoRel}`
      setReady(true)
      setPageLoading(false)
    })

    return () => {
      disposed = true
      destroyPlayer(artRef.current)
      artRef.current = null
      mountedFor.current = null
      setReady(false)
      setPageLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, enabled, rootId])

  // 切分 P：换源而不是重建
  useEffect(() => {
    if (!ready || !artRef.current || !videoRel || !sourceKey) return
    if (mountedFor.current === sourceKey) return
    let cancelled = false
    setPageLoading(true)
    void loadDanmaku(rootId, danmakuRel).then((list) => {
      if (cancelled || !artRef.current) return
      switchSource(artRef.current, mediaUrl(rootId, videoRel), list)
      mountedFor.current = sourceKey
      setPageLoading(false)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, sourceKey, videoRel, danmakuRel, rootId])

  // 弹幕开关/同步策略：增量应用
  useEffect(() => {
    if (ready) applyDanmakuConfig(artRef.current, danmaku)
  }, [ready, danmaku])

  return { artRef, ready, pageLoading }
}
