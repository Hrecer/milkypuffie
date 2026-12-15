import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { mockLibraryPlugin } from './scripts/vite-plugin-mock-library'

/**
 * 浏览器预览配置（`npm run dev:web`）。
 *
 * 与 electron.vite.config.ts 的 renderer 段保持同一套 root/alias/插件，
 * 额外挂上 mock 库插件，于是浏览器里能直接看真实归档数据与视频。
 * 这**不是**打包配置：正式产物仍由 electron-vite build 生成。
 */
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  resolve: {
    alias: { '@': resolve(__dirname, 'src/renderer/src') }
  },
  plugins: [react(), tailwindcss(), mockLibraryPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5178,
    strictPort: true,
    watch: {
      // 编辑器/代理写入时会短暂产生 .tmpdir 临时目录，Windows 上监听它会 EBUSY 崩掉 dev server
      ignored: ['**/*.tmpdir/**', '**/.DS_Store', '**/*.log']
    }
  },
  build: {
    outDir: resolve(__dirname, 'out/web-preview'),
    emptyOutDir: true
  }
})
