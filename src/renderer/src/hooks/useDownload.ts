import { useCallback, useRef, useState } from 'react'
import type { DownloadQuality } from '../../../shared/types'
import { bridge, isDesktop, type MilkydlEvent } from '@/lib/env'

/** 下载任务状态：一个 BV 一次任务 */
export interface DownloadState {
  running: boolean
  bvid: string | null
  /** 当前阶段文案，如「获取视频信息」「下载 P1」「合并」 */
  message: string
  pagesDone: number
  pagesTotal: number
  error: string | null
  done: boolean
}

const IDLE: DownloadState = {
  running: false,
  bvid: null,
  message: '',
  pagesDone: 0,
  pagesTotal: 0,
  error: null,
  done: false
}

/** 下载单个 BV：调 milkydl video --json，把事件转成状态 */
export function useDownload() {
  const [state, setState] = useState<DownloadState>(IDLE)
  const unsubscribe = useRef<(() => void) | null>(null)
  // 只有本 hook 发起的任务才消费事件（按夹同步的事件走另一条订阅）
  const active = useRef(false)

  const start = useCallback(async (bvid: string, quality: DownloadQuality): Promise<boolean> => {
    if (!isDesktop) return false
    unsubscribe.current?.()
    active.current = true
    setState({ ...IDLE, running: true, bvid, message: '启动下载器…' })
    let finished = false
    unsubscribe.current = bridge.onDownloadEvent((e: MilkydlEvent) => {
      if (!active.current) return
      switch (e.type) {
        case 'video_start':
          setState((s) => ({
            ...s,
            pagesTotal: Number(e.pages ?? 0),
            message: `开始下载 ${String(e.bvid ?? '')}（${String(e.pages ?? 0)} 个分 P）`
          }))
          break
        case 'page_done':
          setState((s) => ({
            ...s,
            pagesDone: s.pagesDone + 1,
            message: `P${String(e.page ?? '')} 完成（${(Number(e.bytes ?? 0) / 1048576).toFixed(1)} MB）`
          }))
          break
        case 'page_skipped':
          setState((s) => ({ ...s, pagesDone: s.pagesDone + 1, message: `P${String(e.page ?? '')} 已完整，跳过` }))
          break
        case 'video_done':
          finished = true
          setState((s) => ({ ...s, done: true, message: '下载完成' }))
          break
        case 'video_skipped':
          finished = true
          setState((s) => ({ ...s, done: true, message: '已存在完整归档，跳过' }))
          break
        case 'risk':
          setState((s) => ({ ...s, error: `触发风控：${String(e.message ?? '')}`, message: '已暂停' }))
          break
        case 'error':
          setState((s) => ({ ...s, error: String(e.message ?? '下载失败') }))
          break
      }
    })
    try {
      await bridge.downloadVideo(bvid, quality)
      if (!finished) {
        setState((s) => (s.error ? { ...s, running: false } : { ...s, running: false, done: true, message: '下载完成' }))
      } else {
        setState((s) => ({ ...s, running: false }))
      }
      return true
    } catch (err) {
      setState((s) => ({
        ...s,
        running: false,
        error: s.error ?? (err instanceof Error ? err.message : String(err))
      }))
      return false
    } finally {
      active.current = false
      unsubscribe.current?.()
      unsubscribe.current = null
    }
  }, [])

  const reset = useCallback(() => setState(IDLE), [])

  return { state, start, reset }
}
