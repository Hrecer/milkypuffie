import { useCallback, useEffect, useState } from 'react'
import type { AppSettings, DataRootInfo, LibraryIndex } from '../../../shared/types'
import { bridge, isDesktop } from '@/lib/env'

interface LibraryState {
  index: LibraryIndex | null
  loading: boolean
  error: string | null
}

interface ScanResult {
  state: LibraryState
  settings: AppSettings | null
  dataRoots: DataRootInfo[]
  rootsLoading: boolean
  rootsError: string | null
  reload: () => void
  refreshRoots: () => Promise<void>
  chooseDataRoot: () => Promise<boolean>
  createDataRoot: () => Promise<boolean>
  addDataRoot: () => Promise<boolean>
  selectDataRoot: (root: string) => Promise<boolean>
  deleteDataRoot: (root: string) => Promise<boolean>
  migrateDataRoot: (from: string, to: string) => Promise<boolean>
  pickSupported: boolean
  isDesktop: boolean
}

/**
 * 库索引加载 + 数据目录列表。
 * 扫描永远合并全部 dataRoots；writeTarget 只用于设置页展示与新下载落点。
 */
export function useLibrary(): ScanResult {
  const [state, setState] = useState<LibraryState>({ index: null, loading: true, error: null })
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [dataRoots, setDataRoots] = useState<DataRootInfo[]>([])
  const [rootsLoading, setRootsLoading] = useState(true)
  const [rootsError, setRootsError] = useState<string | null>(null)

  const refreshRoots = useCallback(async () => {
    setRootsLoading(true)
    try {
      const [nextSettings, nextRoots] = await Promise.all([bridge.getSettings(), bridge.dataRoots()])
      setSettings(nextSettings)
      setDataRoots(nextRoots)
      setRootsError(null)
    } catch (err) {
      setRootsError(err instanceof Error ? err.message : String(err))
    } finally {
      setRootsLoading(false)
    }
  }, [])

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const index = await bridge.scanLibrary()
      setState({ index, loading: false, error: null })
    } catch (err) {
      setState({ index: null, loading: false, error: err instanceof Error ? err.message : String(err) })
    }
  }, [])

  useEffect(() => {
    void Promise.all([load(), refreshRoots()])
  }, [load, refreshRoots])

  const reload = useCallback(() => {
    void load()
    void refreshRoots()
  }, [load, refreshRoots])

  const runRootAction = useCallback(
    async (action: () => Promise<unknown>): Promise<boolean> => {
      setRootsError(null)
      try {
        const result = await action()
        if (result === null) return false
        await Promise.all([load(), refreshRoots()])
        return true
      } catch (err) {
        setRootsError(err instanceof Error ? err.message : String(err))
        return false
      }
    },
    [load, refreshRoots]
  )

  const chooseDataRoot = useCallback(async () => {
    if (!isDesktop) return false
    return runRootAction(() => bridge.pickDataRoot())
  }, [runRootAction])

  const createDataRoot = useCallback(async () => {
    if (!isDesktop) return false
    return runRootAction(() => bridge.createDataRoot())
  }, [runRootAction])

  const addDataRoot = useCallback(async () => {
    if (!isDesktop) return false
    return runRootAction(() => bridge.addDataRoot())
  }, [runRootAction])

  const selectDataRoot = useCallback(
    async (root: string) => {
      if (!isDesktop) return false
      return runRootAction(() => bridge.setDataRoot(root))
    },
    [runRootAction]
  )

  const deleteDataRoot = useCallback(
    async (root: string) => {
      if (!isDesktop) return false
      return runRootAction(() => bridge.deleteDataRoot(root))
    },
    [runRootAction]
  )

  const migrateDataRoot = useCallback(
    async (from: string, to: string) => {
      if (!isDesktop) return false
      return runRootAction(() => bridge.migrateDataRoot(from, to))
    },
    [runRootAction]
  )

  return {
    state,
    settings,
    dataRoots,
    rootsLoading,
    rootsError,
    reload,
    refreshRoots,
    chooseDataRoot,
    createDataRoot,
    addDataRoot,
    selectDataRoot,
    deleteDataRoot,
    migrateDataRoot,
    pickSupported: isDesktop,
    isDesktop
  }
}
