import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 打包入口：先准备 sidecar，再构建 + 出安装包（docs/packaging.md §5）。
 * - prepare-sidecar.mjs 负责 cargo 构建 milkydl 与准备 ffmpeg，失败即中止，
 *   避免产出「能装但不能下载」的安装包
 * - 若默认输出盘被占用（解压出的 default_app.asar 报 EBUSY），用 MILKY_DIST_OUT 指定其他目录
 * - 本机证书链需要 --use-system-ca（Node ≥ 22.15），否则下载 Electron 发行包时报 unable to verify the first certificate
 * - 路径一律基于本脚本解析，不依赖调用时的 cwd；electron-builder 直接走 node cli.js，
 *   避免 shell 拼接把带空格/中文的输出路径拆坏
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const output = process.env.MILKY_DIST_OUT || 'release'
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number)
// --use-system-ca 从 Node 22.15 起才支持
const supportsSystemCa = nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 15)
const env = {
  ...process.env,
  NODE_OPTIONS: [process.env.NODE_OPTIONS, supportsSystemCa ? '--use-system-ca' : '']
    .filter(Boolean)
    .join(' ')
}

const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { stdio: 'inherit', env, cwd: root })
  if (result.error) {
    console.error(`[dist] 启动失败：${result.error.message}`)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

// 1) 准备 sidecar：cargo 构建 milkydl + 准备 ffmpeg（失败即中止）
run(process.execPath, [join(root, 'scripts', 'prepare-sidecar.mjs')])

// 2) 最终校验随包资源存在且非空
const assets = [
  ['resources/milkydl/milkydl.exe', 'milkydl.exe'],
  ['resources/ffmpeg/ffmpeg.exe', 'ffmpeg.exe']
]
for (const [rel, label] of assets) {
  const path = join(root, rel)
  if (!existsSync(path) || statSync(path).size === 0) {
    console.error(`[dist] 缺少 ${label}（${rel}）`)
    process.exit(1)
  }
}

console.log(`[dist] 输出目录：${output}`)
run(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build'])
run(process.execPath, [
  join(root, 'node_modules', 'electron-builder', 'cli.js'),
  '--win',
  'nsis',
  `-c.directories.output=${output}`
])
