import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { createReadStream, statSync } from 'node:fs'
import { dirname, extname, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Connect, Plugin } from 'vite'

/**
 * 浏览器预览用的 mock 后端（仅 `npm run dev:web` 生效，不参与打包）。
 *
 * 为什么需要：Electron 里的库索引来自 preload IPC、视频来自 `media://` 协议，
 * 普通浏览器两者都没有。这个插件用同一份数据目录，在 Vite dev server 上提供
 *   GET /__mock/library.json                → LibraryIndex（与主进程 scanLibrary 同形状）
 *   GET /__mock/media/<rootId>/<相对路径>    → 文件（支持 Range，视频可拖动进度）
 * 于是 `npm run dev:web` 能在浏览器里看到与桌面壳一致的界面与真实视频。
 */

/** 默认数据根：工作区根目录下的 milkypuffie_data（相对于本脚本位置） */
const DEFAULT_DATA_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'milkypuffie_data')

/** 与主进程 library.ts#rootIdFor 同一算法，浏览器预览的媒体 URL 才能对上。 */
function rootIdFor(root: string): string {
  return createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16)
}

interface MockOptions {
  /** 数据根；默认取环境变量 MILKY_DATA_ROOT 或内置默认值 */
  dataRoot?: string
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.ass': 'text/plain; charset=utf-8'
}

const SERVABLE = new Set(Object.keys(MIME))

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(path, 'utf-8')) as T
  } catch {
    return null
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

async function dirSize(dir: string): Promise<number | null> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    let total = 0
    for (const e of entries) {
      if (e.isFile() && /^p\d+\.mp4$/.test(e.name)) total += (await fs.stat(join(dir, e.name))).size
    }
    return total
  } catch {
    return null
  }
}

/** docs/data.md v1.0 video.json（仅用到的字段） */
interface VideoJson {
  title?: string
  description?: string
  durationSeconds?: number
  publishedAt?: string | null
  owner?: { mid?: number | null; name?: string }
  pages?: Array<{
    number?: number
    title?: string
    durationSeconds?: number
    width?: number
    height?: number
  }>
  tags?: string[]
  cover?: { file?: string | null }
  favoritedAt?: string | null
  archivedAt?: string | null
}

/** 与 src/main/library.ts#scanLibrary 同构的最小实现（预览用，容忍缺文件） */
async function scanLibrary(libraryRoot: string) {
  const favorites: Array<Record<string, unknown>> = []
  const problems: string[] = []
  const scannedAt = new Date().toISOString()

  let dirs: string[] = []
  try {
    dirs = (await fs.readdir(libraryRoot, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
  } catch {
    problems.push(`数据目录不存在或不可读：${libraryRoot}`)
    return { dataRoot: resolve(libraryRoot, '..'), libraryRoot, scannedAt, favorites, problems }
  }

  for (const dirName of dirs) {
    const m = /^重点-(.+)-(\d+)$/.exec(dirName)
    if (!m) {
      problems.push(`跳过不符合命名规则的目录：${dirName}`)
      continue
    }
    const favDir = join(libraryRoot, dirName)
    const favJson = await readJson<{ fid?: number; title?: string }>(join(favDir, 'favorite.json'))
    const videos: Array<Record<string, unknown>> = []
    const bvDirs = (await fs.readdir(favDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && /^BV[0-9A-Za-z]{10}$/.test(e.name))
      .map((e) => e.name)
      .sort()

    for (const bvid of bvDirs) {
      const dir = join(favDir, bvid)
      const videoJson = await readJson<VideoJson>(join(dir, 'video.json'))
      if (!videoJson) {
        problems.push(`${dirName}/${bvid}：缺少 video.json`)
        continue
      }
      const status = await readJson<{ state?: string; message?: string }>(join(dir, 'status.json'))
      const download = await readJson<{
        pages?: Record<string, { videoStream?: { qualityName?: string } | null; audioStream?: { qualityName?: string } | null }>
      }>(join(dir, 'download.json'))

      const metaPages = videoJson.pages ?? []
      const files = (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isFile() && /^p\d+\.mp4$/.test(e.name))
        .map((e) => Number(/^p(\d+)\.mp4$/.exec(e.name)?.[1]))
        .sort((a, b) => a - b)

      const pages: Array<Record<string, unknown>> = []
      for (const n of files) {
        const metaPage = metaPages.find((p) => (p.number ?? 1) === n) ?? metaPages[n - 1]
        const size = await fs.stat(join(dir, `p${n}.mp4`)).then((s) => s.size).catch(() => 0)
        pages.push({
          label: metaPage?.title ?? `P${n}`,
          file: `p${n}.mp4`,
          danmaku: (await exists(join(dir, `p${n}.danmaku.json`))) ? `p${n}.danmaku.json` : null,
          pageNo: n,
          duration: metaPage?.durationSeconds ?? 0,
          width: metaPage?.width ?? 0,
          height: metaPage?.height ?? 0,
          sizeBytes: size
        })
      }

      const coverName = videoJson.cover?.file
      const cover = coverName && (await exists(join(dir, coverName))) ? coverName : null
      const tags = (videoJson.tags ?? []).filter((t): t is string => Boolean(t && t.trim()))
      const firstRecord = Object.values(download?.pages ?? {})[0]
      const favUnix = videoJson.favoritedAt ? Math.floor(Date.parse(videoJson.favoritedAt) / 1000) || 0 : 0
      const pubUnix = videoJson.publishedAt ? Math.floor(Date.parse(videoJson.publishedAt) / 1000) || 0 : 0

      videos.push({
        bvid,
        relDir: relative(libraryRoot, dir).split(sep).join('/'),
        title: videoJson.title ?? bvid,
        upperId: videoJson.owner?.mid ?? 0,
        upper: videoJson.owner?.name ?? '',
        duration: videoJson.durationSeconds ?? 0,
        pages,
        cover,
        status: status?.state ?? null,
        statusMessage: status?.message ?? '',
        archivedAt: videoJson.archivedAt ?? '',
        favTime: favUnix,
        pubTime: pubUnix,
        sizeBytes: await dirSize(dir),
        quality: [firstRecord?.videoStream?.qualityName, firstRecord?.audioStream?.qualityName]
          .filter(Boolean)
          .join(' / '),
        desc: videoJson.description ?? '',
        tags,
        pageCount: metaPages.length || pages.length,
        width: metaPages[0]?.width ?? 0,
        height: metaPages[0]?.height ?? 0
      })
    }

    videos.sort((a, b) => Number(b.favTime) - Number(a.favTime))
    favorites.push({
      fid: favJson?.fid ?? Number(m[2]),
      name: favJson?.title ?? m[1],
      dirName,
      relPath: relative(libraryRoot, favDir).split(sep).join('/'),
      videos
    })
  }

  return { dataRoot: resolve(libraryRoot, '..'), libraryRoot, scannedAt, favorites, problems }
}

/** 与主进程 media:// 处理器同规则：越界防护 + 白名单扩展名 + Range */
function serveMedia(
  libraryRoot: string,
  rawPath: string,
  req: Connect.IncomingMessage,
  res: import('node:http').ServerResponse
) {
  let rel: string
  try {
    // connect 挂载在 '/__mock/media' 时 req.url 是前缀之后的部分，形如 '/<rootId>/a/b.mp4'；
    // 先去掉开头的斜杠并剥掉 rootId，否则 normalize 会把它当成盘符根路径。
    rel = decodeURIComponent(rawPath.replace(/^[/\\]+/, ''))
  } catch {
    res.statusCode = 400
    res.end('bad request')
    return
  }
  const parts = rel.split(/[/\\]+/).filter(Boolean)
  if (parts.length < 2) {
    res.statusCode = 403
    res.end('forbidden')
    return
  }
  const rootId = parts.shift()!
  if (rootId !== rootIdFor(resolve(libraryRoot, '..'))) {
    res.statusCode = 403
    res.end('forbidden')
    return
  }
  const target = resolve(libraryRoot, normalize(parts.join('/')))
  const guard = libraryRoot.endsWith(sep) ? libraryRoot : libraryRoot + sep
  if (!(target + sep).startsWith(guard) || !SERVABLE.has(extname(target).toLowerCase())) {
    res.statusCode = 403
    res.end('forbidden')
    return
  }

  let size: number
  try {
    const st = statSync(target)
    if (!st.isFile()) throw new Error('not a file')
    size = st.size
  } catch {
    res.statusCode = 404
    res.end('not found')
    return
  }

  const type = MIME[extname(target).toLowerCase()] ?? 'application/octet-stream'
  res.setHeader('Content-Type', type)
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Cache-Control', 'no-store')

  const range = req.headers.range
  const match = range ? /bytes=(\d*)-(\d*)/.exec(range) : null
  if (match) {
    const start = match[1] ? Number(match[1]) : 0
    const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
    if (start >= size || start > end) {
      res.statusCode = 416
      res.setHeader('Content-Range', `bytes */${size}`)
      res.end()
      return
    }
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
    res.setHeader('Content-Length', String(end - start + 1))
    createReadStream(target, { start, end }).pipe(res)
    return
  }

  res.statusCode = 200
  res.setHeader('Content-Length', String(size))
  createReadStream(target).pipe(res)
}

export function mockLibraryPlugin(options: MockOptions = {}): Plugin {
  const dataRoot = options.dataRoot ?? process.env.MILKY_DATA_ROOT ?? DEFAULT_DATA_ROOT
  const libraryRoot = join(dataRoot, 'library')

  return {
    name: 'milkypuffie-mock-library',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__mock/library.json', async (_req, res) => {
        try {
          const rootPath = resolve(libraryRoot, '..')
          const id = rootIdFor(rootPath)
          const legacy = await scanLibrary(libraryRoot)
          const favorites = legacy.favorites.map((fav) => ({
            fid: fav.fid,
            name: fav.name,
            videos: fav.videos.map((video) => ({ ...video, rootId: id }))
          }))
          const index = {
            roots: [{ id, path: rootPath, libraryRoot }],
            scannedAt: legacy.scannedAt,
            favorites,
            problems: legacy.problems
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(index))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(err) }))
        }
      })

      server.middlewares.use('/__mock/media', (req, res) => {
        const raw = (req.url ?? '').split('?')[0] ?? ''
        serveMedia(libraryRoot, raw, req, res)
      })
    }
  }
}
