# 奶泡芙芙（milky-puffie）

本地 B 站收藏夹归档播放器。基于 Electron 的桌面应用：浏览和播放本地归档库，配合 `milkydl` 扫描云端收藏夹并下载归档。

## 功能

### 本地收藏夹

- 读取设置中登记的多个数据目录，等权合并展示收藏夹与视频（同名收藏夹合并、按 BV 合并）。
- 视频卡片网格，支持搜索、筛选与排序；排序与筛选等视图状态在会话内按收藏夹记忆。
- 快速完整性校验：核对 `video.json` 声明的分 P、`p<N>.mp4` 是否存在且非空、大小与 `download.json` 账本一致；不符合的卡片标记为「损坏」。
- 损坏卡支持单个「重新归档」「清除」；页头提供「重新归档损坏（N）」「清除损坏（N）」「重新扫描」与「批量选择」。
- 批量选择模式可勾选视频并删除（删除前弹窗确认；默认移入系统回收站，可在设置改为直接删除）。

### 云端收藏夹

- 扫码登录后，通过 `milkydl` 读取 B 站自建收藏夹；只展示、只扫描标题以「重点」开头的收藏夹。
- 支持增量扫描与从头全量扫描，每次扫描结果写入本地云端索引缓存。
- 展示每个视频的归档状态（已归档 / 归档损坏 / 未归档 / 等待中 / 下载中 / 已暂停 / 不可用），支持单条归档、整夹归档/补归档。
- 统一归档队列：同时最多 2 个视频下载；页面头部提供「全部暂停」「全部继续」「全部取消」，卡片支持单个暂停/继续/取消；归档进度由 `milkydl` 的 NDJSON 事件驱动。
- 损坏副本支持「重新归档损坏」并按「清除损坏」清理（云端收藏不受影响）。
- 可在设置中开启「手动指定单个视频画质」：开启后单条归档先探测该视频可用画质与估算大小，再选择 1080P / 720P 或取消。
- 窗口关闭时若仍有下载，会弹系统确认框选择继续下载或取消并退出。

### 播放页

- 使用 ArtPlayer 与弹幕插件播放本地归档视频与弹幕。
- 支持多 P 选集与 `?p=` 分 P 深链；`Esc` 返回列表，`D` 切换弹幕显示（输入框聚焦时不触发）。
- 展示弹幕列表（点击跳转、右键复制）、视频与各分 P 数据、简介与标签。
- 封面导出：左键弹出保存对话框导出本地封面，右键复制封面到剪贴板。
- UP 名称与 BV 号：左键打开 B 站对应页面，右键复制文本。

### 设置

- B 站扫码登录与登录态显示。
- 数据目录管理：新建 `milkypuffie_data`、选定已有目录、多目录合并读取、设置唯一写入目标、迁移目录内容、删除空目录。
- 云端扫描「从头扫描」开关（只作用于下一次「重新扫描全部云端」）。
- 下载画质：默认 1080P（qn 80），可切换 720P（qn 64）。
- 下载并发数：单个视频的分块连接数，可选 4 / 8 / 12 / 16（默认 12）。
- 手动指定单个视频画质开关。
- 删除归档方式：默认移入系统回收站，可切换为直接删除。
- 单个 BV 下载。
- 缓存与日志清理（显示网页缓存、云端索引与诊断日志占用；清理网页缓存与日志）。

## 技术栈

| 层 | 技术 |
|---|---|
| 桌面外壳 | Electron 45 |
| 构建 | electron-vite 6 + Vite 7 + electron-builder 26（NSIS） |
| 界面 | React 19 + TypeScript 5.9 + Tailwind CSS v4（`@theme` 设计 token） |
| 组件 | 手写基础组件 + Radix 原语（Slot / Tooltip / Separator） |
| 状态 | Zustand |
| 路由 | React Router 7（HashRouter） |
| 动效 | Motion |
| 播放 | ArtPlayer 5 + artplayer-plugin-danmuku 5 |

## 目录结构

```text
milky-puffie/
├─ package.json / package-lock.json   npm 配置与依赖锁定
├─ electron.vite.config.ts            Electron 构建配置（main/preload 输出 CJS）
├─ vite.config.web.ts                 浏览器预览配置（不参与打包）
├─ tsconfig*.json                     TypeScript 配置
├─ build/installer.nsh                NSIS 安装器自定义脚本
├─ docs/                              项目规范文档
├─ scripts/
│  ├─ dist.mjs                        构建并生成 Windows 安装包
│  └─ vite-plugin-mock-library.ts     浏览器预览的本地数据/媒体插件
├─ resources/
│  ├─ milkydl/milkydl.exe             下载器 sidecar（打包与开发期使用）
│  └─ ffmpeg/ffmpeg.exe               合并音视频所需的 ffmpeg
└─ src/
   ├─ main/                           Electron 主进程
   │  ├─ index.ts                     入口、窗口、IPC、media:// 协议
   │  ├─ library.ts                   数据目录、库扫描、完整性校验、删除/迁移、设置
   │  ├─ milkydl.ts                   milkydl 子进程、登录会话、下载与事件、日志
   │  ├─ cloud.ts                     云端收藏夹索引缓存与封面缓存
   │  └─ housekeeping.ts              缓存/日志目录与清理
   ├─ preload/index.ts                渲染层 IPC 桥（window.milkypuffie）
   ├─ shared/types.ts                 主进程与渲染进程共享类型
   └─ renderer/                       React 界面
      ├─ index.html
      └─ src/
         ├─ main.tsx                  React 入口与路由
         ├─ pages/                    页面（本地收藏夹 / 云端收藏夹 / 播放页 / 设置页）
         ├─ components/               业务组件与 components/ui 基础件
         ├─ hooks/                    登录、下载、云端队列、库加载、播放器等 hooks
         ├─ lib/                      云端客户端、环境适配、排序、格式化、播放器封装、视图记忆
         ├─ mocks/cloud.ts            浏览器预览用云端 mock 数据
         ├─ store/ui.ts               Zustand 持久化 UI 偏好
         └─ styles/globals.css        Tailwind 主题与全局样式
```

## 环境要求

- Windows（登录态使用 Windows DPAPI，安装包目标为 Windows x64）。
- Node.js 与 npm。
- Rust 工具链：构建 sidecar 会用 `cargo build --release` 编译 `milkydl`。
- ffmpeg：构建脚本从云端下载单个 exe（默认 npmmirror 的 `ffmpeg-static` gz，`FFMPEG_URL` 可覆盖）解压为 `resources/ffmpeg/ffmpeg.exe`；受限网络遇证书错误时用 `NODE_OPTIONS=--use-system-ca`。两个二进制都由脚本生成、不纳入 git 跟踪。

## 运行与构建

```bash
npm install

npm run sidecar      # 构建 sidecar（cargo 构建 milkydl + 准备 ffmpeg）
npm run dev          # Electron 桌面开发模式（热更新）
npm run dev:web      # 浏览器预览：http://127.0.0.1:5178
npm run typecheck    # TypeScript 类型检查
npm run build        # 构建到 out/（main、preload、renderer）
npm run dist         # 构建并生成 Windows 安装包
```

说明：

- 某些终端环境会带有 `ELECTRON_RUN_AS_NODE=1`，会让 Electron 退化为纯 Node 无法启动窗口；启动前需清除该环境变量。
- `npm run dev:web` 通过本地插件读取一个真实数据目录并以只读方式提供库索引与媒体文件（支持 Range）；默认数据目录可用环境变量 `MILKY_DATA_ROOT` 覆盖。浏览器预览下云端默认走 mock，使用 `?mock=` 切换场景：`ready`（默认）、`loading`、`error`、`empty`、`loggedout`、`videoerror`、`archiveerror`、`risk`；扫码登录与真实云端扫描需桌面版。
- `npm run dist` 会先自动构建 sidecar（`scripts/prepare-sidecar.mjs`：`cargo build --release` 构建 milkydl + 准备 ffmpeg），再打包；缺 Rust 工具链或 ffmpeg 会直接失败。输出目录默认为 `release/`，可用 `MILKY_DIST_OUT` 指定其他目录。

### 环境变量

| 变量 | 作用 |
|---|---|
| `MILKY_DATA_ROOT` | `npm run dev:web` 预览时使用的数据目录 |
| `MILKY_DIST_OUT` | `npm run dist` 的安装包输出目录 |
| `APPDATA` / `LOCALAPPDATA` | 决定设置、登录态与缓存/日志的存放位置 |

## 路由

应用使用 HashRouter（兼容 `file://`）：

| 路径 | 页面 |
|---|---|
| `/`、`/fav/:favId` | 本地收藏夹网格 |
| `/cloud`、`/cloud/:favId` | 云端收藏夹与归档队列 |
| `/play/:favId/:bvid` | 播放页（`?p=` 指定分 P） |
| `/settings` | 设置页 |

## 数据与存储

| 位置 | 内容 |
|---|---|
| `%APPDATA%\milkypuffie\settings.json` | 数据目录列表、唯一写入目标、下载画质、并发数、单视频画质覆盖、删除方式等设置 |
| `%APPDATA%\milkypuffie\auth\state.bin` | B 站登录态（由 `milkydl` 写入，Windows DPAPI 当前用户加密） |
| `%LOCALAPPDATA%\milkypuffie\session\` | Chromium 会话缓存与渲染层本地存储 |
| `%LOCALAPPDATA%\milkypuffie\cache\cloud-cache\` | 云端收藏夹索引缓存（`<fid>.json`）与封面缓存（`covers/<fid>/`） |
| `%LOCALAPPDATA%\milkypuffie\cache\logs\` | 诊断日志 `milkydl-YYYYMMDD.log`（保留 7 天，单日上限 20 MB） |
| 数据目录（设置页管理） | 归档库与下载临时目录 |

数据目录结构：

```text
milkypuffie_data/
├─ library/
│  └─ 重点-<收藏夹名>-<fid>/
│     ├─ favorite.json            收藏夹级元数据
│     └─ <BV>/
│        ├─ video.json            视频元数据与分 P 列表
│        ├─ download.json         下载账本（pages / history）
│        ├─ cover.<ext>           封面（扩展名按图片实际编码）
│        ├─ p<N>.mp4              各分 P 视频
│        ├─ p<N>.danmaku.json     弹幕数据
│        ├─ p<N>.<lang>.srt       字幕（如有）
│        ├─ derived/p<N>.danmaku.ass  ASS 派生弹幕
│        └─ status.json           可用性检查结果（可选）
└─ tmp/
   ├─ work/                       下载清洗/合并工作目录
   └─ resume/                     断点续传中间数据
```

- 多个数据目录等权合并读取；唯一的「写入目标」只决定尚未派发的新下载落点。
- 完整性校验为快速档：不计算视频哈希，只核对文件存在性、非空与 `download.json` 账本大小；缺弹幕、封面或 `status.json` 不视为损坏（无 `download.json` 的归档只校验文件存在性与分 P 是否齐全）。

## 只读与安全

- 对 B 站只读：仅扫码登录、Cookie 续期、读取本人收藏夹与视频信息，不调用站端写操作。
- 登录态只存 `%APPDATA%\milkypuffie\auth\state.bin`，使用 Windows DPAPI（CurrentUser）加密；渲染进程只能拿到登录状态与扫码事件，不接触凭据内容；凭据不进入日志与命令行参数。
- `media://` 协议只暴露白名单扩展名（`mp4` / `jpg` / `jpeg` / `png` / `webp` / `json` / `ass` / `srt`），并校验解析后的路径位于对应数据目录的 `library/` 内；`media://cloud/<fid>/<file>` 只读云端封面缓存目录。
- 本地归档文件不会自动删除或覆盖；删除、迁移与重新归档均由界面上的明确操作触发，删除前弹窗确认（默认移入系统回收站）。
- 界面不引用远程图片与网络字体，打包后可离线使用；云端封面由主进程按需下载并缓存到本地后显示。
