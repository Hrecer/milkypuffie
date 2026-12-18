import { spawnSync } from 'node:child_process'
import { existsSync, statSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 准备随包 sidecar：milkydl.exe（cargo 构建）+ ffmpeg.exe（云端直接拉取）。
 *   --if-missing  已存在则跳过（npm run dev 用）
 *   --ffmpeg      强制刷新 ffmpeg
 * 环境变量：MILKYDL_DIR、FFMPEG_URL（覆盖 ffmpeg 下载地址）
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ifMissing = process.argv.includes('--if-missing')
const refresh = process.argv.includes('--ffmpeg')
const log = (m) => console.log(`[sidecar] ${m}`)
const fail = (m) => {
  console.error(`[sidecar] ${m}`)
  process.exit(1)
}
const nonEmpty = (p) => {
  try {
    return existsSync(p) && statSync(p).size > 0
  } catch {
    return false
  }
}

// milkydl：本地 cargo 构建
const milkydlOut = join(root, 'resources', 'milkydl', 'milkydl.exe')
const milkydlDir = process.env.MILKYDL_DIR ? resolve(process.env.MILKYDL_DIR) : resolve(root, '..', 'milky-dl')
const milkydlBuilt = join(milkydlDir, 'target', 'release', 'milkydl.exe')
function buildMilkydl() {
  if (ifMissing && nonEmpty(milkydlOut)) {
    log('milkydl 已存在，跳过')
    return
  }
  if (!existsSync(join(milkydlDir, 'Cargo.toml'))) fail(`找不到 milkydl：${milkydlDir}`)
  log('cargo build --release …')
  const r = spawnSync('cargo', ['build', '--release', '--manifest-path', join(milkydlDir, 'Cargo.toml')], {
    stdio: 'inherit',
    cwd: milkydlDir
  })
  if (r.error || r.status !== 0) fail('cargo build 失败')
  if (!nonEmpty(milkydlBuilt)) fail('未找到 milkydl.exe 产物')
  mkdirSync(dirname(milkydlOut), { recursive: true })
  copyFileSync(milkydlBuilt, milkydlOut)
  log(`milkydl ← ${milkydlBuilt}`)
}

// ffmpeg：直接从云端下载单个 exe（.gz 解压），不校验
const ffmpegOut = join(root, 'resources', 'ffmpeg', 'ffmpeg.exe')
const FFMPEG_URL = process.env.FFMPEG_URL || 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffmpeg-win32-x64.gz'
async function fetchFfmpeg() {
  if (!refresh && nonEmpty(ffmpegOut)) {
    log('ffmpeg 已存在，跳过')
    return
  }
  log(`下载 ffmpeg：${FFMPEG_URL}`)
  let res
  try {
    res = await fetch(FFMPEG_URL)
  } catch (e) {
    fail(`下载失败：${e.message}（证书问题用 NODE_OPTIONS=--use-system-ca）`)
  }
  if (!res.ok) fail(`下载失败：HTTP ${res.status}`)
  let buf = Buffer.from(await res.arrayBuffer())
  if (FFMPEG_URL.endsWith('.gz')) buf = gunzipSync(buf)
  mkdirSync(dirname(ffmpegOut), { recursive: true })
  writeFileSync(ffmpegOut, buf)
  log(`ffmpeg → ${ffmpegOut}（${(buf.length / 1048576).toFixed(1)} MB）`)
}

buildMilkydl()
await fetchFfmpeg()
log('完成')
