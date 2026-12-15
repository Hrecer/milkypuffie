import { useCallback, useRef, useState } from 'react'
import type { ProbeResult } from '../../../shared/types'
import { bridge } from '@/lib/env'

export interface CloudProbeState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  result: ProbeResult | null
  error: string | null
}

const EMPTY: CloudProbeState = { status: 'idle', result: null, error: null }

/**
 * 云端画质探测：按 BV 缓存，只有打开画质面板时才发请求。
 * 不预扫整夹，避免几千条视频触发几千次 playurl。
 */
export function useCloudProbe() {
  const [states, setStates] = useState<Record<string, CloudProbeState>>({})
  const statesRef = useRef<Record<string, CloudProbeState>>({})

  const update = useCallback((bvid: string, state: CloudProbeState) => {
    statesRef.current = { ...statesRef.current, [bvid]: state }
    setStates(statesRef.current)
  }, [])

  const probe = useCallback(
    async (bvid: string, force = false): Promise<void> => {
      if (!bvid) return
      const current = statesRef.current[bvid]
      if (!force && (current?.status === 'loading' || current?.status === 'ready')) return
      update(bvid, { status: 'loading', result: current?.result ?? null, error: null })
      try {
        const result = await bridge.probeVideo(bvid)
        update(bvid, { status: 'ready', result, error: null })
      } catch (err) {
        update(bvid, {
          status: 'error',
          result: current?.result ?? null,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    },
    [update]
  )

  return { states, probe }
}
