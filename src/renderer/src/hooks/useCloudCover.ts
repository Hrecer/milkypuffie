import { useEffect, useState } from 'react'
import { bridge, isDesktop } from '@/lib/env'

type Resolver = (url: string | null) => void

const pending = new Map<string, Set<Resolver>>()
const watchers = new Map<string, Set<Resolver>>()
const requested = new Set<string>()
const eventUrls = new Map<string, string>()
let flushTimer: number | undefined
let subscribed = false

function coverKey(fid: number, bvid: string): string {
  return `${fid}:${bvid}`
}

function coverUrlVersion(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).searchParams.get('v')
  } catch {
    return null
  }
}

function settle(key: string, url: string | null, source: 'event' | 'cache' = 'event'): void {
  if (source === 'event' && url) eventUrls.set(key, url)
  // 下载完成事件已经给出新图时，较早发出的缓存确认不能把图打回较早版本。
  if (source === 'cache' && eventUrls.has(key) && eventUrls.get(key) !== url) {
    const newer = eventUrls.get(key)
    if (coverUrlVersion(newer ?? null) === coverUrlVersion(url)) {
      const resolvers = pending.get(key)
      pending.delete(key)
      requested.delete(key)
      if (resolvers) {
        for (const resolve of resolvers) resolve(newer ?? null)
      }
      return
    }
    // 版本不同说明封面 URL 已经换过；缓存确认代表当前版本的本地文件，优先它。
    eventUrls.delete(key)
  }
  const resolvers = pending.get(key)
  pending.delete(key)
  requested.delete(key)
  if (resolvers) {
    for (const resolve of resolvers) resolve(url)
  }
  for (const watcher of watchers.get(key) ?? []) watcher(url)
}

function ensureSubscription(): void {
  if (subscribed || !isDesktop) return
  subscribed = true
  bridge.onCloudCover(({ fid, bvid, url }) => settle(coverKey(fid, bvid), url))
}

function scheduleFlush(): void {
  if (flushTimer !== undefined) return
  flushTimer = window.setTimeout(() => {
    flushTimer = undefined
    void flush()
  }, 40)
}

async function flush(): Promise<void> {
  if (!isDesktop) return
  const groups = new Map<number, string[]>()

  for (const key of pending.keys()) {
    if (requested.has(key)) continue
    const separator = key.indexOf(':')
    const fid = Number(key.slice(0, separator))
    const bvid = key.slice(separator + 1)
    if (!Number.isFinite(fid) || !bvid) continue
    requested.add(key)
    const list = groups.get(fid) ?? []
    list.push(bvid)
    groups.set(fid, list)
    // 主进程异常退出或队列被风控清空时，不能让卡片永远停在“加载中”。
    window.setTimeout(() => {
      if (requested.has(key)) settle(key, null, 'cache')
    }, 30_000)
  }

  await Promise.all(
    Array.from(groups.entries()).map(async ([fid, bvids]) => {
      try {
        const cached = await bridge.cloudCovers(fid, bvids)
        for (const bvid of bvids) {
          const key = coverKey(fid, bvid)
          const url = cached[bvid]
          if (url) settle(key, url, 'cache')
        }
      } catch {
        for (const bvid of bvids) settle(coverKey(fid, bvid), null, 'cache')
      }
    })
  )
}

/**
 * 云端封面：只在卡片进入视口时加入批量请求。
 * 命中缓存的 URL 立即返回；真正需要下载的封面由主进程队列完成后再推事件。
 */
export function useCloudCover(
  fid: number,
  bvid: string,
  initial: string | null,
  enabled: boolean
): string | null {
  const key = coverKey(fid, bvid)
  const [src, setSrc] = useState<string | null>(initial ?? null)

  useEffect(() => {
    const eventUrl = eventUrls.get(key) ?? null
    const sameVersion = coverUrlVersion(eventUrl) === coverUrlVersion(initial)
    setSrc(eventUrl && sameVersion ? eventUrl : (initial ?? eventUrl ?? null))
  }, [fid, bvid, initial, key])

  useEffect(() => {
    if (!enabled || !bvid || !isDesktop) return
    ensureSubscription()

    let alive = true
    const resolve: Resolver = (url) => {
      if (!alive) return
      setSrc((previous) => url ?? previous)
    }
    const watcherSet = watchers.get(key) ?? new Set<Resolver>()
    watcherSet.add(resolve)
    watchers.set(key, watcherSet)

    const resolvers = pending.get(key) ?? new Set<Resolver>()
    resolvers.add(resolve)
    pending.set(key, resolvers)
    scheduleFlush()

    return () => {
      alive = false
      watcherSet.delete(resolve)
      if (watcherSet.size === 0) watchers.delete(key)
      resolvers.delete(resolve)
      if (resolvers.size === 0) pending.delete(key)
    }
  }, [enabled, fid, bvid, key])

  return src
}
