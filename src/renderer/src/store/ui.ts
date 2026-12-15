import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * 全局 UI 偏好（持久化到 localStorage）。
 * 播放器实例、当前分 P 这类"一次性"状态不用 zustand，留在组件里；
 * 只有跨页面/跨会话需要记住的偏好才进这里。
 */
interface UiState {
  /** 弹幕总开关（默认开，符合 B 站习惯） */
  danmakuVisible: boolean
  /** 弹幕每次从当前进度开始，而不是同步播放 */
  danmakuSynchronous: boolean
  /** 播放器默认音量 0~1 */
  volume: number
  /** 问题条是否已折叠 */
  problemDismissed: boolean
  /** 下一次「重新扫描全部云端」是否忽略增量游标（一次性，默认关，不跨会话保留） */
  cloudFullScan: boolean

  setDanmakuVisible: (v: boolean) => void
  toggleDanmaku: () => void
  setDanmakuSynchronous: (v: boolean) => void
  setVolume: (v: number) => void
  dismissProblem: () => void
  setCloudFullScan: (v: boolean) => void
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      danmakuVisible: true,
      danmakuSynchronous: false,
      volume: 1,
      problemDismissed: false,
      cloudFullScan: false,

      setDanmakuVisible: (v) => set({ danmakuVisible: v }),
      toggleDanmaku: () => set({ danmakuVisible: !get().danmakuVisible }),
      setDanmakuSynchronous: (v) => set({ danmakuSynchronous: v }),
      setVolume: (v) => set({ volume: Math.min(1, Math.max(0, v)) }),
      dismissProblem: () => set({ problemDismissed: true }),
      setCloudFullScan: (v) => set({ cloudFullScan: v })
    }),
    {
      name: 'milkypuffie.ui',
      version: 2,
      migrate: () => ({ danmakuVisible: true, danmakuSynchronous: false, volume: 1 }),
      partialize: (s) => ({
        danmakuVisible: s.danmakuVisible,
        danmakuSynchronous: s.danmakuSynchronous,
        volume: s.volume
      })
    }
  )
)
