import type { CloudClient, CloudFavorite, CloudScenario, CloudVideo } from '@/lib/cloud'

/**
 * 纯前端云端 mock：不联网、不写归档、不调 bridge。
 *
 * 场景由 `?mock=` 控制（HashRouter 下写在 hash 查询里）：
 *   ready（默认）/ loading / error / empty / loggedout / videoerror
 * 组件只通过 CloudClient 拿数据，换真实实现时不需要改组件。
 */

const UPPER_POOL = ['示例UP主', '示例创作者', 'MC建筑社', '红石小工坊', '光影研究所', '方块生存日记']
const UPPER_ID_POOL = [10000001, 12345678, 23456789, 34567890, 45678901, 56789012]

const TITLE_POOL = [
  'Minecraft 1.21 生存实况 #01：从橡木林开始',
  '十种让建筑更自然的屋顶做法',
  '红石电梯 3×3：最省材料的版本',
  '光影包对比：Complementary vs BSL',
  '建筑教程 40：临水小屋的完整流程',
  '生存第 12 天：第一次下矿就遇到钻石',
  '用 3 个方块做出高级感门厅',
  '红石时钟：可调周期的 8 档设计',
  '模组推荐：让原版更耐玩的 12 个选择',
  '地形改造：把山坡变成梯田',
  '村民交易大厅：一次建完不再搬',
  '建筑细节：窗框、檐口和台阶',
  '生存基地规划：从火柴盒到小镇',
  '红石农场：全自动甘蔗机',
  '光影设置：低配也能跑 60 帧',
  '建筑配色：灰白木的三种比例',
]

const FAVORITE_SPECS: Array<{ fid: number; title: string; count: number; archived: number; syncedAt: string | null }> = [
  {
    fid: 1000000001,
    title: '重点·示例收藏夹',
    count: 14,
    archived: 9,
    syncedAt: '2026-12-12T12:34:00+08:00'
  },
  {
    fid: 1000000002,
    title: '重点·红石电路',
    count: 11,
    archived: 0,
    syncedAt: null
  },
  {
    fid: 1000000003,
    title: '重点·生存实况',
    count: 8,
    archived: 8,
    syncedAt: '2026-12-11T21:05:00+08:00'
  },
  {
    fid: 1000000004,
    title: '重点·模组整活',
    count: 12,
    archived: 4,
    syncedAt: '2026-12-10T18:20:00+08:00'
  },
  {
    fid: 1000000005,
    title: '重点·光影素材',
    count: 7,
    archived: 0,
    syncedAt: null
  },
  {
    fid: 1000000006,
    title: '测试收藏夹',
    count: 5,
    archived: 0,
    syncedAt: null
  }
]

function makeVideos(fid: number, count: number, archived: number): CloudVideo[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1
    return {
      bvid: `BV1${String((fid + index) % 100).padStart(2, '0')}411c7mD`,
      title: `${TITLE_POOL[(fid + index) % TITLE_POOL.length]}（P${n}）`,
      upper: UPPER_POOL[(fid + index) % UPPER_POOL.length] ?? '—',
      upperId: UPPER_ID_POOL[(fid + index) % UPPER_ID_POOL.length] ?? 0,
      duration: 240 + ((fid * 37 + index * 113) % 3200),
      publishedAt: `2026-11-${String((index % 28) + 1).padStart(2, '0')}T20:00:00+08:00`,
      sizeBytes: (30 + ((fid + index * 7) % 50)) * 1024 * 1024,
      archived: index < archived,
      quality: index < archived ? '1080P' : undefined,
      invalid: false
    }
  })
}

export const MOCK_CLOUD_FAVORITES: CloudFavorite[] = FAVORITE_SPECS.map((spec) => ({
  fid: spec.fid,
  title: spec.title,
  mediaCount: spec.count,
  archivedCount: spec.archived,
  recognized: spec.title.startsWith('重点'),
  lastSyncedAt: spec.syncedAt,
  // mock 没有单独的 fav_time，拿上次同步时间充当游标
  lastFavTime: spec.syncedAt
}))

export const MOCK_CLOUD_VIDEOS: Record<number, CloudVideo[]> = Object.fromEntries(
  FAVORITE_SPECS.map((spec) => [spec.fid, makeVideos(spec.fid, spec.count, spec.archived)])
)

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function cloneFavorites(favorites: CloudFavorite[]): CloudFavorite[] {
  return favorites.map((favorite) => ({ ...favorite }))
}

function cloneVideos(videos: CloudVideo[]): CloudVideo[] {
  return videos.map((video) => ({ ...video }))
}

function nowIso(): string {
  return new Date().toISOString()
}

export function createMockCloudClient(scenario: CloudScenario): CloudClient {
  // 内存游标：模拟 App 的云端缓存；刷新页面后由首次扫描重建。
  let cursor: string | null = null

  return {
    async scan(options = {}) {
      if (scenario === 'loading') {
        // 永远不 resolve：用于观察骨架屏/加载态
        return new Promise<never>(() => {})
      }
      await delay(650)
      if (scenario === 'error') {
        throw new Error('Mock：云端扫描失败（B 站返回 412，示例）')
      }
      const since = options.since ?? cursor
      const full = options.full === true || !since
      const mode = full ? 'full' : 'incremental'
      if (scenario === 'loggedout') {
        return { loggedIn: false, favorites: [], scannedAt: null, mode, newCount: 0, cursor: null }
      }
      if (scenario === 'empty') {
        return { loggedIn: true, favorites: [], scannedAt: nowIso(), mode, newCount: 0, cursor: null }
      }
      const favorites = cloneFavorites(MOCK_CLOUD_FAVORITES)
      const latest = favorites.reduce<string | null>((max, favorite) => {
        if (!favorite.lastFavTime) return max
        return !max || favorite.lastFavTime > max ? favorite.lastFavTime : max
      }, null)
      cursor = latest ?? since
      return {
        loggedIn: true,
        favorites,
        scannedAt: nowIso(),
        mode,
        newCount: 0,
        cursor
      }
    },

    async listVideos(fid) {
      if (scenario === 'loading') {
        return new Promise<never>(() => {})
      }
      await delay(320)
      if (scenario === 'error' || scenario === 'videoerror') {
        throw new Error('Mock：读取云端视频失败（示例错误）')
      }
      if (scenario === 'loggedout' || scenario === 'empty') return []
      return cloneVideos(MOCK_CLOUD_VIDEOS[fid] ?? [])
    },

    async archiveFavorite(fid) {
      await delay(800)
      const favorite = MOCK_CLOUD_FAVORITES.find((item) => item.fid === fid)
      if (favorite) {
        favorite.archivedCount = favorite.mediaCount
        favorite.lastSyncedAt = nowIso()
      }
      for (const video of MOCK_CLOUD_VIDEOS[fid] ?? []) video.archived = true
    },

    async archiveVideo(fid, bvid) {
      await delay(450)
      const video = MOCK_CLOUD_VIDEOS[fid]?.find((item) => item.bvid === bvid)
      if (!video || video.archived) return
      video.archived = true
      const favorite = MOCK_CLOUD_FAVORITES.find((item) => item.fid === fid)
      if (favorite) {
        favorite.archivedCount = Math.min(favorite.mediaCount, favorite.archivedCount + 1)
        favorite.lastSyncedAt = nowIso()
      }
    }
  }
}
