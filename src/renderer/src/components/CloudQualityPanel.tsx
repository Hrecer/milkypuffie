import { Button } from '@/components/ui/button'
import type { CloudProbeState } from '@/hooks/useCloudProbe'
import type { CloudVideo } from '@/lib/cloud'
import { fmtSize } from '@/lib/format'
import {
  DOWNLOAD_QUALITY_LABELS,
  type DownloadQuality
} from '../../../shared/types'

const QUALITIES: DownloadQuality[] = [80, 64]

interface CloudQualityPanelProps {
  video: CloudVideo
  defaultQuality: DownloadQuality
  override: DownloadQuality | null
  probe?: CloudProbeState
  onRetry: () => void
  onSelect: (quality: DownloadQuality | null) => void
  onCancel: () => void
}

function qualitySize(
  probe: CloudProbeState | undefined,
  quality: DownloadQuality
): { bytes: number; estimated: boolean } | null {
  if (probe?.status !== 'ready' || !probe.result) return null
  const tracks = probe.result.tracks.filter((track) => track.kind === 'video' && track.quality === quality)
  if (tracks.length === 0) return null

  // 同一档位会同时列出 AVC/HEVC/AV1；按分 P 只取一条，优先 AVC，
  // 否则会把三种编码的大小相加，估算值会翻倍。
  const byPage = new Map<number, typeof tracks>()
  for (const track of tracks) {
    const pageTracks = byPage.get(track.page) ?? []
    pageTracks.push(track)
    byPage.set(track.page, pageTracks)
  }
  let bytes = 0
  let estimated = false
  for (const pageTracks of byPage.values()) {
    const track = pageTracks.find((item) => item.codec === 'AVC') ?? pageTracks[0]!
    bytes += track.sizeBytes
    estimated ||= track.estimated
  }
  return { bytes, estimated }
}

/** 单视频归档画质弹窗的内容：选择画质后开始归档，或取消。 */
export function CloudQualityPanel({
  video,
  defaultQuality,
  override,
  probe,
  onRetry,
  onSelect,
  onCancel
}: CloudQualityPanelProps) {
  const loading = !probe || probe.status === 'loading'
  const error = probe?.status === 'error' ? probe.error : null
  const followSize = qualitySize(probe, defaultQuality)
  const followUnavailable = probe?.status === 'ready' && followSize === null

  return (
    <section className="rounded-md border border-line bg-paper p-4" data-quality-dialog>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[14px] font-medium leading-[1.45] text-ink">选择归档画质</div>
          <div className="mt-1 text-[13px] leading-5 text-ink">{video.title}</div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            选择后按该画质归档此视频；取消不会开始下载。
          </p>
        </div>
        <Button variant="ghost" onClick={onCancel}>
          取消
        </Button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant={override === null ? 'solid' : 'ghost'}
          aria-pressed={override === null}
          disabled={loading || followUnavailable}
          onClick={() => onSelect(null)}
        >
          跟随设置（{DOWNLOAD_QUALITY_LABELS[defaultQuality]}
          {followUnavailable ? ' · 该视频没有' : ''}）
        </Button>
        {QUALITIES.map((quality) => {
          const size = qualitySize(probe, quality)
          const unavailable = probe?.status === 'ready' && size === null
          const disabled = loading || unavailable
          const label = unavailable
            ? `${DOWNLOAD_QUALITY_LABELS[quality]} · 该视频没有`
            : `${DOWNLOAD_QUALITY_LABELS[quality]}${size ? ` · 约 ${fmtSize(size.bytes)}` : ''}`
          return (
            <Button
              key={quality}
              variant={override === quality ? 'solid' : 'ghost'}
              aria-pressed={override === quality}
              data-quality-choice={quality}
              disabled={disabled}
              onClick={() => onSelect(quality)}
            >
              {label}
            </Button>
          )
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] leading-5 text-ink-muted">
        {loading && <span>正在探测可用画质和大小…</span>}
        {error && (
          <>
            <span className="text-error">探测失败：{error}</span>
            <Button variant="ghost" onClick={onRetry}>
              重试
            </Button>
          </>
        )}
        {probe?.status === 'ready' && (
          <span>
            {probe.result?.tracks.some((track) => track.kind === 'video')
              ? followUnavailable
                ? `默认 ${DOWNLOAD_QUALITY_LABELS[defaultQuality]} 该视频没有，请选择可用档位或修改设置。`
                : '探测到可用视频流；大小是估算值，最终以下载结果为准。'
              : '没有探测到 720P / 1080P 视频流。'}
          </span>
        )}
      </div>
    </section>
  )
}
