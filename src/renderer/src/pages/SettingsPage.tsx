import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, LogIn, LogOut } from 'lucide-react'
import { useNavigate } from 'react-router'
import { DataRootSettings } from '@/components/DataRootSettings'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useToast } from '@/components/Toast'
import type { useAuth } from '@/hooks/useAuth'
import { useDownload } from '@/hooks/useDownload'
import type { DownloadPreferences } from '@/hooks/useDownloadPreferences'
import type { useLibrary } from '@/hooks/useLibrary'
import { isDesktop, bridge } from '@/lib/env'
import { fmtSize } from '@/lib/format'
import { useUiStore } from '@/store/ui'
import {
  DOWNLOAD_QUALITY_LABELS,
  type CacheStats,
  type DownloadConcurrency,
  type DownloadQuality
} from '../../../shared/types'

interface SettingsPageProps {
  library: ReturnType<typeof useLibrary>
  downloadPrefs: DownloadPreferences
  auth: ReturnType<typeof useAuth>
}

/**
 * 设置页：B 站登录（扫码）+ 数据目录 + 云端扫描方式 + 下载画质 + 单 BV 下载。
 * 收藏夹视频浏览与归档在侧栏「云端」；凭据由 milkydl 加密保存在用户数据目录 auth/state.bin。
 */
export function SettingsPage({ library, downloadPrefs, auth }: SettingsPageProps) {
  const download = useDownload()
  const toast = useToast()
  const navigate = useNavigate()
  const [bvid, setBvid] = useState('')
  const [cache, setCache] = useState<CacheStats | null>(null)
  const [cacheError, setCacheError] = useState<string | null>(null)
  const [clearing, setClearing] = useState(false)
  const cloudFullScan = useUiStore((s) => s.cloudFullScan)
  const setCloudFullScan = useUiStore((s) => s.setCloudFullScan)
  const { loggedIn, phase, qrSvg, message, error } = auth.state

  const onBack = useCallback(() => navigate(-1), [navigate])

  // Esc 返回上一页（与播放页一致）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  // 登录成功后重新扫描库，让新下载的视频立即可见
  useEffect(() => {
    if (phase === 'success') toast('登录成功')
  }, [phase, toast])

  // 缓存占用只在进入设置页时统计一次（Chromium 缓存文件很多，不轮询）
  useEffect(() => {
    if (!isDesktop) return
    let alive = true
    void bridge
      .cacheStats()
      .then((stats) => {
        if (alive) setCache(stats)
      })
      .catch((error: unknown) => {
        if (alive) setCacheError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      alive = false
    }
  }, [])

  const onClearCache = async () => {
    if (!isDesktop || clearing) return
    setClearing(true)
    try {
      const stats = await bridge.clearCache()
      setCache(stats)
      setCacheError(null)
      toast('已清理网页缓存与日志')
    } catch {
      toast('清理缓存失败')
    } finally {
      setClearing(false)
    }
  }

  const onQualityChange = async (quality: DownloadQuality) => {
    const ok = await downloadPrefs.setDefaultQuality(quality)
    if (!ok) toast('保存下载画质失败')
  }

  const onManualQualityChange = async () => {
    const ok = await downloadPrefs.setManualVideoQuality(!downloadPrefs.manualVideoQuality)
    if (!ok) toast('保存单视频画质设置失败')
  }

  const onDownload = async () => {
    const value = bvid.trim()
    if (!/^BV[0-9A-Za-z]{10}$/.test(value)) {
      toast('BV 号格式不对（BV + 10 位字母数字）')
      return
    }
    const ok = await download.start(value, downloadPrefs.effectiveQuality(value))
    if (ok) {
      toast(download.state.error ? '下载失败，见下方信息' : '下载完成')
      library.reload()
    }
  }

  return (
    <div>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="icon" size="icon" onClick={onBack} aria-label="返回" className="mt-0.5 shrink-0">
                <ArrowLeft className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">返回 · Esc</TooltipContent>
          </Tooltip>
          <div className="min-w-0">
            <h2 className="text-[22px] font-semibold leading-[1.3] tracking-[0.01em] text-ink">设置</h2>
            <div className="mt-1 text-[12px] leading-[1.45] tracking-[0.01em] text-ink-muted">
              {loggedIn ? '已登录 B 站' : '未登录'}
            </div>
          </div>
        </div>
      </header>

      {/* 登录卡片 */}
      <section className="mt-6 rounded-md border border-line bg-paper p-5">
        <div className="text-[14px] font-medium leading-[1.45] text-ink">B 站登录</div>
        <p className="mt-1 text-[12px] leading-5 text-ink-soft">
          扫码一次即可，凭据加密保存在用户数据目录（auth/state.bin），所有数据目录共用；云端视频浏览与归档在侧栏「云端」中管理。
        </p>

        {!isDesktop ? (
          <p className="mt-4 text-[12.5px] text-ink-muted">浏览器预览不支持扫码登录，请使用桌面版。</p>
        ) : loggedIn ? (
          <div className="mt-4 flex items-center gap-2">
            <Button variant="ghost" onClick={() => void auth.start()}>
              <LogIn className="size-3" aria-hidden />
              重新扫码登录
            </Button>
            <span className="text-[12px] text-ink-muted">凭据已就绪，可直接扫描与下载。</span>
          </div>
        ) : phase === 'waiting' || phase === 'scanned' ? (
          <div className="mt-4 flex items-start gap-6">
            <div
              className="shrink-0 overflow-hidden rounded-md border border-line bg-paper [&>svg]:h-full [&>svg]:w-full"
              style={{ width: 240, height: 240 }}
              // milkydl 本地生成的 SVG（qrcode crate 渲染），无外部内容
              dangerouslySetInnerHTML={{ __html: qrSvg ?? '' }}
            />
            <div className="flex min-w-0 flex-col gap-3">
              <p className="text-[13px] leading-6 text-ink">{message || '请用 B 站手机客户端扫码'}</p>
              <p className="text-[12px] leading-5 text-ink-muted">二维码 180 秒内有效；扫码后在手机上确认。</p>
              <Button variant="ghost" onClick={() => void auth.cancel()}>
                <LogOut className="size-3" aria-hidden />
                取消
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-3">
            <Button variant="solid" onClick={() => void auth.start()}>
              <LogIn className="size-3" aria-hidden />
              扫码登录
            </Button>
            {error && <span className="text-[12px] text-error">{error}</span>}
          </div>
        )}
      </section>

      <DataRootSettings library={library} auth={auth} />

      {/* 云端扫描卡片 */}
      <section className="mt-4 rounded-md border border-line bg-paper p-5">
        <div className="text-[14px] font-medium leading-[1.45] text-ink">云端扫描</div>
        <p className="mt-1 text-[12px] leading-5 text-ink-soft">
          默认只拉取上次扫描后新增的视频。全量会忽略增量游标，从收藏夹第一页重新扫描；只在需要重建云端索引时使用。
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] leading-5 text-ink">从头扫描</div>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              默认关闭。仅影响下一次「重新扫描全部云端」，完成后自动关闭。
            </p>
          </div>
          <Button
            variant={cloudFullScan ? 'solid' : 'ghost'}
            aria-pressed={cloudFullScan}
            aria-label={cloudFullScan ? '关闭从头扫描' : '开启从头扫描'}
            data-cloud-full-scan={cloudFullScan}
            onClick={() => setCloudFullScan(!cloudFullScan)}
            className="shrink-0"
          >
            {cloudFullScan ? '已开启' : '已关闭'}
          </Button>
        </div>
      </section>

      {/* 下载画质卡片 */}
      <section className="mt-4 rounded-md border border-line bg-paper p-5">
        <div className="text-[14px] font-medium leading-[1.45] text-ink">下载画质</div>
        <p className="mt-1 text-[12px] leading-5 text-ink-soft">
          新下载默认使用；已归档文件不会被改动。单视频可以在云端卡片上单独覆盖。
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2" role="group" aria-label="默认下载画质">
            {([80, 64] as DownloadQuality[]).map((quality) => (
              <Button
                key={quality}
                variant={downloadPrefs.defaultQuality === quality ? 'solid' : 'ghost'}
                aria-pressed={downloadPrefs.defaultQuality === quality}
                data-download-quality={quality}
                disabled={downloadPrefs.loading}
                onClick={() => void onQualityChange(quality)}
              >
                {DOWNLOAD_QUALITY_LABELS[quality]}
              </Button>
            ))}
          </div>
          <p className="text-[12px] leading-5 text-ink-muted">
            1080P = qn 80，720P = qn 64；下载时锁定所选档。
          </p>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div className="min-w-0">
            <div className="text-[13px] leading-5 text-ink">下载并发数</div>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              单个视频的分块连接数。整夹归档同时 2 个视频 × 此并发；过高可能触发 CDN 限流。
            </p>
          </div>
          <div className="flex items-center gap-2" role="group" aria-label="下载并发数">
            {([4, 8, 12, 16] as DownloadConcurrency[]).map((value) => (
              <Button
                key={value}
                variant={downloadPrefs.concurrency === value ? 'solid' : 'ghost'}
                aria-pressed={downloadPrefs.concurrency === value}
                data-download-concurrency={value}
                onClick={() => void (async () => {
                  const ok = await downloadPrefs.setConcurrency(value)
                  if (!ok) toast('保存下载并发失败')
                })()}
              >
                {value}
              </Button>
            ))}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div className="min-w-0">
            <div className="text-[13px] leading-5 text-ink">手动指定单个视频画质</div>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              默认关闭。关闭时单条归档直接使用默认画质；开启后单条归档先弹出画质选择，取消不下载。整夹归档不受影响。
            </p>
          </div>
          <Button
            variant={downloadPrefs.manualVideoQuality ? 'solid' : 'ghost'}
            aria-pressed={downloadPrefs.manualVideoQuality}
            aria-label={downloadPrefs.manualVideoQuality ? '关闭手动指定单个视频画质' : '开启手动指定单个视频画质'}
            data-manual-video-quality={downloadPrefs.manualVideoQuality}
            disabled={downloadPrefs.loading}
            onClick={() => void onManualQualityChange()}
            className="shrink-0"
          >
            {downloadPrefs.manualVideoQuality ? '已开启' : '已关闭'}
          </Button>
        </div>
        {downloadPrefs.error && <p className="mt-2 text-[12px] leading-5 text-error">{downloadPrefs.error}</p>}
      </section>

      {/* 删除归档方式卡片 */}
      <section className="mt-4 rounded-md border border-line bg-paper p-5">
        <div className="text-[14px] font-medium leading-[1.45] text-ink">删除归档</div>
        <p className="mt-1 text-[12px] leading-5 text-ink-soft">
          收藏夹页可勾选视频批量删除；无论哪种方式，删除前都会弹窗确认。移入回收站可以在文件管理器里反悔。
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] leading-5 text-ink">删除方式</div>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              默认移入系统回收站。改为直接删除后，勾选的视频目录（含视频文件与元数据）立即从磁盘移除，不可恢复。
            </p>
          </div>
          <Button
            variant={downloadPrefs.trashDelete ? 'solid' : 'ghost'}
            aria-pressed={downloadPrefs.trashDelete}
            aria-label={downloadPrefs.trashDelete ? '切换为直接删除' : '切换为移入回收站'}
            data-trash-delete={downloadPrefs.trashDelete}
            disabled={!isDesktop}
            onClick={() => void (async () => {
              const ok = await downloadPrefs.setTrashDelete(!downloadPrefs.trashDelete)
              if (!ok) toast('保存删除方式失败')
            })()}
            className="shrink-0"
          >
            {downloadPrefs.trashDelete ? '移入回收站' : '直接删除'}
          </Button>
        </div>
      </section>

      {/* 下载卡片（登录后可用） */}
      <section className="mt-4 rounded-md border border-line bg-paper p-5">
        <div className="text-[14px] font-medium leading-[1.45] text-ink">下载一个视频</div>
        <p className="mt-1 text-[12px] leading-5 text-ink-soft">
          输入 BV 号，下载到当前数据目录（归档目录由下载器按规范创建）。
        </p>
        <div className="mt-4 flex items-center gap-2">
          <input
            value={bvid}
            onChange={(e) => setBvid(e.target.value)}
            placeholder="BV1xxxxxxxxx"
            spellCheck={false}
            disabled={!loggedIn || download.state.running}
            className="mono h-[34px] w-[220px] rounded-[8px] border border-line bg-paper px-3 text-[12.5px] text-ink outline-none placeholder:text-ink-muted focus-visible:border-ink disabled:opacity-45"
          />
          <Button
            variant="solid"
            onClick={() => void onDownload()}
            disabled={!loggedIn || download.state.running}
          >
            {download.state.running ? '下载中…' : '下载'}
          </Button>
        </div>
        {!loggedIn && <p className="mt-2 text-[12px] text-ink-muted">先完成扫码登录。</p>}

        {download.state.running && (
          <div className="mt-4">
            <div className="text-[12.5px] leading-5 text-ink">{download.state.message}</div>
            {download.state.pagesTotal > 0 && (
              <div className="mt-1 text-[12px] leading-5 text-ink-muted nums">
                {download.state.pagesDone} / {download.state.pagesTotal} 个分 P
              </div>
            )}
          </div>
        )}
        {download.state.error && <p className="mt-3 text-[12.5px] leading-5 text-error">{download.state.error}</p>}
        {download.state.done && !download.state.error && (
          <p className="mt-3 text-[12.5px] leading-5 text-ink-soft">{download.state.message}</p>
        )}
      </section>

      {/* 缓存与日志卡片 */}
      <section className="mt-4 rounded-md border border-line bg-paper p-5">
        <div className="text-[14px] font-medium leading-[1.45] text-ink">缓存与日志</div>
        <p className="mt-1 text-[12px] leading-5 text-ink-soft">
          网页缓存与诊断日志可随时清理；云端索引与封面是派生缓存，扫描后自动回收，不在这里删除。
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] leading-5 text-ink">清理缓存</div>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted nums">
              {cache
                ? `网页 ${fmtSize(cache.sessionBytes) || '0 KB'} · 云端索引 ${fmtSize(cache.cloudBytes) || '0 KB'} · 日志 ${fmtSize(cache.logBytes) || '0 KB'}；部分文件可能正被占用，重启后彻底释放。`
                : cacheError
                  ? `占用统计失败：${cacheError}`
                  : isDesktop
                    ? '正在统计占用…'
                    : '浏览器预览没有可清理的缓存。'}
            </p>
          </div>
          <Button
            variant="ghost"
            disabled={!isDesktop || clearing}
            onClick={() => void onClearCache()}
            className="shrink-0"
          >
            {clearing ? '清理中…' : '清理'}
          </Button>
        </div>
      </section>
    </div>
  )
}
