import Artplayer from 'artplayer'
import artplayerPluginDanmuku from 'artplayer-plugin-danmuku'
import type { Danmu, Danmuku, Option as DanmakuOption } from 'artplayer-plugin-danmuku'

/** docs/data.md v1.0 `p<N>.danmaku.json` 条目 */
type RawDanmaku = { timeSeconds?: number; mode?: string; color?: string; text?: string }

/** 奶金播放器主题：播放器内部已经够暗，酒红在暗底会发脏 */
export const PLAYER_THEME = '#C9B384'

/** 数据格式 mode → 插件 mode：reverse 逆向在插件里按滚动处理 */
function mapMode(mode: string | undefined): 0 | 1 | 2 {
  if (mode === 'top') return 1
  if (mode === 'bottom') return 2
  return 0
}

export function normalizeDanmaku(raw: unknown): Danmu[] {
  // v1.0：{ schemaVersion, kind: 'danmaku', page, items: [...] }
  const items = (raw as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return []
  const list: Danmu[] = []
  for (const item of items as RawDanmaku[]) {
    if (!item || typeof item !== 'object') continue
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text) continue
    const time = typeof item.timeSeconds === 'number' ? item.timeSeconds : Number(item.timeSeconds) || 0
    list.push({
      text,
      time,
      mode: mapMode(item.mode),
      color: typeof item.color === 'string' && item.color ? item.color : undefined
    })
  }
  list.sort((a, b) => (a.time ?? 0) - (b.time ?? 0))
  return list
}

/** 弹幕配置项类型（插件 Option 的可见子集），从组件层下传 */
export interface DanmakuConfig {
  visible: boolean
  synchronous: boolean
}

interface DanmakuPluginLike {
  /** 无参调用会重置队列（清空旧弹幕）并从 option.danmuku 重新加载 */
  load: (danmuku?: Danmuku) => Promise<unknown>
  option: { danmuku: Danmu[] }
  config: (option: DanmakuOption) => unknown
  show: () => unknown
  hide: () => unknown
}

function pluginOf(art: Artplayer | null): DanmakuPluginLike | null {
  if (!art) return null
  const bag = (art as unknown as { plugins?: Record<string, unknown> }).plugins
  return (bag?.artplayerPluginDanmuku as DanmakuPluginLike | undefined) ?? null
}

export interface CreatePlayerOptions {
  container: HTMLDivElement
  url: string
  danmaku: Danmu[]
  config: DanmakuConfig
  volume: number
  onVolumeChange?: (volume: number) => void
  /** 点击画面上飞过的弹幕时回调（复制用） */
  onDanmakuClick?: (text: string) => void
}

export function createPlayer({
  container,
  url,
  danmaku,
  config,
  volume,
  onVolumeChange,
  onDanmakuClick
}: CreatePlayerOptions): Artplayer {
  const isNarrow = document.documentElement.clientWidth < 900
  const danmakuOption: DanmakuOption = {
    danmuku: danmaku,
    speed: isNarrow ? 4 : 7.5,
    antiOverlap: true,
    synchronousPlayback: config.synchronous,
    fontSize: isNarrow ? 14 : 24,
    theme: 'light',
    margin: isNarrow ? [10, '75%'] : [10, 10],
    modes: [0, 1, 2],
    visible: config.visible,
    // 离线归档不允许发弹幕：关掉发射器，避免"发了但没用"的假交互
    emitter: false
  }

  const art = new Artplayer({
    container,
    url,
    fullscreen: true,
    fullscreenWeb: !isNarrow,
    autoOrientation: true,
    setting: true,
    volume,
    flip: true,
    playbackRate: true,
    theme: PLAYER_THEME,
    miniProgressBar: true,
    plugins: [artplayerPluginDanmuku(danmakuOption)]
  })

  let lastVol = volume
  art.on('video:volumechange', () => {
    const next = art.volume
    if (Math.abs(next - lastVol) < 0.005) return
    lastVol = next
    onVolumeChange?.(next)
  })

  // 画面上飞过的弹幕默认 pointer-events:none 点不到；开启点击并复制
  if (onDanmakuClick) {
    const layer = container.querySelector<HTMLElement>('.art-danmuku')
    layer?.classList.add('danmaku-clickable')
    layer?.addEventListener('click', (e) => {
      const node = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]')
      const text = node?.textContent?.trim()
      if (text) onDanmakuClick(text)
    })
  }

  return art
}

/** 切换分 P：同一个播放器实例换源并重新装载弹幕（避免每次重建丢失音量/全屏状态） */
export function switchSource(art: Artplayer, url: string, danmaku: Danmu[]): void {
  art.url = url
  const played = art.play() as unknown as Promise<void> | void
  if (played && typeof played.catch === 'function') played.catch(() => {})
  const plugin = pluginOf(art)
  if (plugin) {
    // 先替换 option 再 load()：无参 load 会清空旧队列，防止上一集弹幕串台
    plugin.option.danmuku = danmaku
    plugin.load().catch(() => {})
  }
}

export function applyDanmakuConfig(art: Artplayer | null, config: DanmakuConfig): void {
  const plugin = pluginOf(art)
  if (!plugin) return
  plugin.config({ synchronousPlayback: config.synchronous } as DanmakuOption)
  if (config.visible) plugin.show()
  else plugin.hide()
}

export function destroyPlayer(art: Artplayer | null): void {
  try {
    art?.destroy(false)
  } catch {
    /* 组件卸载顺序问题，忽略 */
  }
}
