import { useCallback, useEffect, useRef, useState } from 'react'
import { bridge, isDesktop, type MilkydlEvent } from '@/lib/env'

/**
 * 登录态 + 扫码登录会话。
 * 凭据由 milkydl 加密写入用户数据目录 auth/state.bin，本 hook 只拿「是否已登录」和二维码/状态事件。
 */
export type LoginPhase = 'idle' | 'waiting' | 'scanned' | 'success' | 'error'

export interface AuthState {
  loggedIn: boolean
  phase: LoginPhase
  qrSvg: string | null
  message: string
  error: string | null
}

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    loggedIn: false,
    phase: 'idle',
    qrSvg: null,
    message: '',
    error: null
  })
  const unsubscribe = useRef<(() => void) | null>(null)

  const refresh = useCallback(async () => {
    if (!isDesktop) return
    try {
      const { loggedIn } = await bridge.getLoginState()
      setState((s) => ({ ...s, loggedIn, error: null }))
    } catch (err) {
      setState((s) => ({
        ...s,
        loggedIn: false,
        error: err instanceof Error ? err.message : String(err)
      }))
    }
  }, [])

  useEffect(() => {
    void refresh()
    return () => {
      unsubscribe.current?.()
    }
  }, [refresh])

  const start = useCallback(async () => {
    if (!isDesktop) return
    unsubscribe.current?.()
    setState({ loggedIn: false, phase: 'waiting', qrSvg: null, message: '正在获取二维码…', error: null })
    unsubscribe.current = bridge.onAuthEvent((e: MilkydlEvent) => {
      switch (e.type) {
        case 'qrcode':
          setState((s) => ({ ...s, phase: 'waiting', qrSvg: String(e.svg ?? ''), message: '请用 B 站手机客户端扫码' }))
          break
        case 'pending':
          setState((s) => ({
            ...s,
            phase: e.scanned ? 'scanned' : 'waiting',
            message: String(e.message ?? '')
          }))
          break
        case 'success':
          setState((s) => ({ ...s, loggedIn: true, phase: 'success', message: '登录成功' }))
          unsubscribe.current?.()
          break
        case 'error':
          setState((s) => ({ ...s, phase: 'error', error: String(e.message ?? '登录失败') }))
          unsubscribe.current?.()
          break
      }
    })
    try {
      await bridge.startLogin()
      // 进程正常退出：以加密 state.bin 的查询结果刷新登录态
      await refresh()
    } catch (err) {
      setState((s) => ({
        ...s,
        phase: 'error',
        error: err instanceof Error ? err.message : String(err)
      }))
    }
  }, [refresh])

  const cancel = useCallback(async () => {
    if (!isDesktop) return
    unsubscribe.current?.()
    unsubscribe.current = null
    try {
      await bridge.cancelLogin()
    } finally {
      setState((s) => ({ ...s, phase: 'idle', qrSvg: null, message: '', error: null }))
    }
  }, [])

  return { state, start, cancel, refresh }
}
