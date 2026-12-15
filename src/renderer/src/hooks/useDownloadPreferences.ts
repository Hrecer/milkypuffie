import { useCallback, useEffect, useState } from 'react'
import type { AppSettings, DownloadConcurrency, DownloadQuality } from '../../../shared/types'
import { bridge } from '@/lib/env'

const DEFAULT_QUALITY: DownloadQuality = 80
const DEFAULT_CONCURRENCY: DownloadConcurrency = 12

export interface DownloadPreferences {
  loading: boolean
  error: string | null
  defaultQuality: DownloadQuality
  manualVideoQuality: boolean
  overrides: Record<string, DownloadQuality>
  /** 批量删除方式：true = 回收站（默认），false = 直接删除 */
  trashDelete: boolean
  /** 单视频分块并发数（milkydl --concurrency） */
  concurrency: DownloadConcurrency
  effectiveQuality: (bvid: string) => DownloadQuality
  setDefaultQuality: (quality: DownloadQuality) => Promise<boolean>
  setManualVideoQuality: (enabled: boolean) => Promise<boolean>
  setOverride: (bvid: string, quality: DownloadQuality | null) => Promise<boolean>
  setTrashDelete: (enabled: boolean) => Promise<boolean>
  setConcurrency: (value: DownloadConcurrency) => Promise<boolean>
}

/**
 * 下载画质偏好：全局默认 + 按 BV 的单视频覆盖。
 * 存在 Electron userData/settings.json；浏览器预览用 localStorage 模拟。
 */
export function useDownloadPreferences(): DownloadPreferences {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [defaultQuality, setDefaultQualityState] = useState<DownloadQuality>(DEFAULT_QUALITY)
  const [manualVideoQuality, setManualVideoQualityState] = useState(false)
  const [overrides, setOverrides] = useState<Record<string, DownloadQuality>>({})
  const [trashDelete, setTrashDeleteState] = useState(true)
  const [concurrency, setConcurrencyState] = useState<DownloadConcurrency>(DEFAULT_CONCURRENCY)

  const applySettings = useCallback((settings: AppSettings) => {
    setDefaultQualityState(settings.downloadQuality)
    setManualVideoQualityState(settings.manualVideoQuality)
    setOverrides(settings.qualityOverrides)
    setTrashDeleteState(settings.trashDelete !== false)
    setConcurrencyState(settings.concurrency === 4 || settings.concurrency === 8 || settings.concurrency === 16 ? settings.concurrency : DEFAULT_CONCURRENCY)
  }, [])

  useEffect(() => {
    let alive = true
    bridge
      .getSettings()
      .then((settings) => {
        if (alive) applySettings(settings)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [applySettings])

  const setDefaultQuality = useCallback(
    async (quality: DownloadQuality): Promise<boolean> => {
      const previous = defaultQuality
      setDefaultQualityState(quality)
      setError(null)
      try {
        const settings = await bridge.setDownloadQuality(quality)
        applySettings(settings)
        return true
      } catch (err) {
        setDefaultQualityState(previous)
        setError(err instanceof Error ? err.message : String(err))
        return false
      }
    },
    [applySettings, defaultQuality]
  )

  const setManualVideoQuality = useCallback(
    async (enabled: boolean): Promise<boolean> => {
      const previous = manualVideoQuality
      setManualVideoQualityState(enabled)
      setError(null)
      try {
        const settings = await bridge.setManualVideoQuality(enabled)
        applySettings(settings)
        return true
      } catch (err) {
        setManualVideoQualityState(previous)
        setError(err instanceof Error ? err.message : String(err))
        return false
      }
    },
    [applySettings, manualVideoQuality]
  )

  const setOverride = useCallback(
    async (bvid: string, quality: DownloadQuality | null): Promise<boolean> => {
      const previous = overrides
      const next = { ...overrides }
      if (quality === null) delete next[bvid]
      else next[bvid] = quality
      setOverrides(next)
      setError(null)
      try {
        const settings = await bridge.setQualityOverride(bvid, quality)
        applySettings(settings)
        return true
      } catch (err) {
        setOverrides(previous)
        setError(err instanceof Error ? err.message : String(err))
        return false
      }
    },
    [applySettings, overrides]
  )

  const setTrashDelete = useCallback(
    async (enabled: boolean): Promise<boolean> => {
      const previous = trashDelete
      setTrashDeleteState(enabled)
      setError(null)
      try {
        const settings = await bridge.setTrashDelete(enabled)
        applySettings(settings)
        return true
      } catch (err) {
        setTrashDeleteState(previous)
        setError(err instanceof Error ? err.message : String(err))
        return false
      }
    },
    [applySettings, trashDelete]
  )

  const setConcurrencyPref = useCallback(
    async (value: DownloadConcurrency): Promise<boolean> => {
      const previous = concurrency
      setConcurrencyState(value)
      setError(null)
      try {
        const settings = await bridge.setConcurrency(value)
        applySettings(settings)
        return true
      } catch (err) {
        setConcurrencyState(previous)
        setError(err instanceof Error ? err.message : String(err))
        return false
      }
    },
    [applySettings, concurrency]
  )

  const effectiveQuality = useCallback(
    (bvid: string): DownloadQuality =>
      manualVideoQuality ? (overrides[bvid] ?? defaultQuality) : defaultQuality,
    [defaultQuality, manualVideoQuality, overrides]
  )

  return {
    loading,
    error,
    defaultQuality,
    manualVideoQuality,
    overrides,
    trashDelete,
    concurrency,
    effectiveQuality,
    setDefaultQuality,
    setManualVideoQuality,
    setOverride,
    setTrashDelete,
    setConcurrency: setConcurrencyPref
  }
}
