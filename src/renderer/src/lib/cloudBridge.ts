import type { CloudClient } from '@/lib/cloud'
import { bridge } from '@/lib/env'

function taskId(): string {
  return `cloud-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 真实云端客户端：所有数据从 Electron 主进程的 cloud cache + milkydl 来。
 * 渲染层不直接发 B 站请求，也不接触凭据。
 */
export function createBridgeCloudClient(): CloudClient {
  return {
    scan: (options) => bridge.cloudScan(options),
    listVideos: (fid) => bridge.cloudVideos(fid),
    async archiveFavorite() {
      // 整夹归档由 useCloudFavorites 逐条调用 archiveVideo，不单独起进程。
    },
    async archiveVideo(fid, bvid, quality, onEvent) {
      const id = taskId()
      const unsubscribe = bridge.onCloudEvent((payload) => {
        if (payload.taskId === id) onEvent?.(payload.event)
      })
      try {
        await bridge.cloudArchive(id, fid, bvid, quality ?? 80)
      } finally {
        unsubscribe()
      }
    }
  }
}
