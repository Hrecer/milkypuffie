# milkypuffie 架构说明

## 1. 总体结构

应用由三层组成：

- **主进程**（`src/main/`）：Electron 窗口、IPC 处理、`media://` 只读协议、本地归档库扫描与完整性校验、数据目录与设置管理、`milkydl` 子进程管理、云端索引与封面缓存、缓存与日志清理。
- **预加载桥**（`src/preload/index.ts`）：通过 `contextBridge` 向渲染层暴露 `window.milkypuffie`，统一转发 IPC 调用并清理 Electron 添加的错误前缀。
- **渲染进程**（`src/renderer/src/`）：React 界面与页面状态；不直接访问文件系统、网络或凭据。

外部程序 **`milkydl`** 是 Rust 编写的无头 CLI，归档扫描、下载与重新归档均由主进程以子进程方式调用（`--json` 输出 NDJSON 事件）。主进程通过 `--data-root`（唯一写入目标）、`--state-root`（登录态目录）、`--ffmpeg`（ffmpeg 路径）与 `--concurrency`（分块并发数）向 `milkydl` 传递运行参数。

窗口与进程约束：

- `app.setName('milkypuffie')`，`userData` 固定为 `%APPDATA%\milkypuffie`；`sessionData` 固定为 `%LOCALAPPDATA%\milkypuffie\session`（无 `LOCALAPPDATA` 时退回 `userData/session`）。
- 单实例锁 `app.requestSingleInstanceLock()`；第二实例聚焦已有窗口后退出。
- 窗口 1280×840，最小 1024×680；`contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`。
- 主进程与 preload 由 electron-vite 输出为 CJS（`out/main/index.cjs`、`out/preload/index.cjs`），渲染层为 ESM 打包产物（`out/renderer/`）。

## 2. 启动顺序

`src/main/index.ts` 在 `app.whenReady()` 后依次执行：

1. `migrateDerivedDirs()`：若 `userData/cloud-cache`、`userData/logs` 存在且目标 `%LOCALAPPDATA%\milkypuffie\cache` 下对应目录缺失，则迁移过去；同时清理 `userData` 下的 Chromium 缓存目录。
2. `migrateLegacyAuth()`：若程序目录存在 `auth/state.bin` 且 `userData/auth/state.bin` 无效，则迁移到 `userData/auth/state.bin`；必须在创建窗口前完成（渲染层挂载后会立即查询登录态）。
3. `ensureLogsFresh()`：清理 7 天前的诊断日志。
4. `runTmpCleanup()`：启动时的空闲清理安全点（`tmp/work` 超过 5 分钟、`tmp/resume` 超过 7 天）。
5. `protocol.handle('media', handleMedia)`：注册媒体协议。
6. 注册全部 IPC 处理器。
7. 创建主窗口；窗口加载 `ELECTRON_RENDERER_URL`（开发期）或 `out/renderer/index.html`。

关闭窗口时若有活动下载，主进程弹确认框：「继续下载」（默认，不退出）或「取消下载并退出」（终止全部下载、清理未完成文件后退出）。

## 3. IPC 与预加载桥

`window.milkypuffie` 暴露的方法分组如下（全部通过 `ipcRenderer.invoke`，事件通过 `ipcRenderer.on` 订阅）：

| 分组 | 方法 |
| --- | --- |
| 本地库与设置 | `scanLibrary`、`getSettings`、`setDataRoot`、`dataRoots`、`createDataRoot`、`addDataRoot`、`deleteDataRoot`、`migrateDataRoot`、`pickDataRoot`、`revealLibrary` |
| 下载偏好 | `setDownloadQuality`、`setManualVideoQuality`、`setQualityOverride`、`setTrashDelete`、`setConcurrency` |
| 视频删除 | `deleteVideos`、`discardDamagedCopies` |
| 图片 | `saveTitleImage`、`copyTitleImage` |
| 缓存 | `cacheStats`、`clearCache` |
| 登录与下载 | `getLoginState`、`startLogin`、`cancelLogin`、`downloadVideo`、`cancelDownload`、`pauseDownload`、`probeVideo` |
| 收藏夹与云端 | `scanFavorites`、`syncFavorite`、`cloudScan`、`cloudVideos`、`cloudCovers`、`cloudArchive` |
| 事件订阅 | `onCloudCover`、`onCloudEvent`、`onAuthEvent`、`onDownloadEvent` |
| 日志 | `logQueue`（`ipcRenderer.send('log:renderer', line)`） |

主进程事件通道：`auth:event`、`download:event`、`cloud:event`（携带 `{ taskId, event }`）、`cloud:cover`。

## 4. 主进程模块

### 4.1 `library.ts`

- **设置**：`settings.json` 位于 `userData`。字段：`dataRoots`、`writeTarget`、`downloadQuality`（默认 80）、`manualVideoQuality`（默认 false）、`qualityOverrides`（BV → 80/64）、`trashDelete`（默认 true）、`concurrency`（默认 12，可取 4/8/12/16）。读取时做归一化与去重（不区分大小写），`writeTarget` 必须属于 `dataRoots`，否则回落到第一个或空。
- **数据目录管理**：
  - `pickNewDataRoot`：选择父目录，在其中创建 `milkypuffie_data/library`（已存在则报错）。
  - `pickExistingDataRoot`：选择已有目录，要求包含 `library/`。
  - `deleteDataRoot`：仅允许删除不在其他已登记目录之下的空目录（视频数为 0）；若删除的是写入目标，切换到剩余第一个。
  - `migrateDataRoot`：把源目录的 `library/` 视频逐目录移动到目标；先预检目标任意收藏夹下的同 BV 冲突，有冲突则整体不执行；同盘优先 `rename`，跨盘复制后删除源目录；`favorite.json` 仅在目标不存在时移动；不迁移登录态；若源是写入目标则改为目标。
- **库扫描**：`scanRoot` 读取每个 root 的 `library/重点-<name>-<fid>/<BV>/`；收藏夹名优先 `favorite.json.title`，否则取目录名；视频先按 `favTime` 降序、再按 BV 排序。`scanLibrary` 把所有 root 的收藏夹按「同 fid 或同名（忽略大小写与首尾空白）」用并查集合并，视频按 BV 合并；同一 BV 多份副本用 `betterCopy` 选更完整的一份（`videoCompleteness`：有 pages 得 1，页数齐全得 2；平手取 `archivedAt` 更新者）。
- **快速完整性校验** `videoDirDamage(dir)`：
  - 缺 `video.json` 或 `kind/schemaVersion` 不符 → 损坏；
  - `video.json.pages` 声明的分 P 有缺失 → 损坏；
  - 现有 `p<N>.mp4` 为空或大小与 `download.json.pages[N].sizeBytes` 不符 → 损坏；
  - 无 `download.json` 的目录只校验存在性与分 P；缺弹幕、封面、`status.json` 不算损坏。
- **删除**：
  - `deleteVideos(entries)`：按 `rootId` 找 `library` 根，`resolve` 后校验目标仍在 `library` 内且末段目录名匹配 `^BV[0-9A-Za-z]{10}$`；`trashDelete=true` 调用 `shell.trashItem`（等待完成），否则递归删除；去重并返回删除数量。
  - `discardDamagedCopies(bvid)`：遍历所有 `dataRoots` 中该 BV 的目录，仅删除 `videoDirDamage` 判为损坏的副本，删除方式跟随 `trashDelete`。
- **其它**：`revealInLibrary` 在系统文件管理器定位文件；`rootIdFor(root)` 为 `sha1(root.toLowerCase())` 前 16 位十六进制；`libraryRoots()` 返回 `rootId → <root>/library` 映射。

### 4.2 `milkydl.ts`

- **二进制定位**：打包后取 `process.resourcesPath/milkydl/milkydl.exe`，开发期取 `resources/milkydl/milkydl.exe`，可用环境变量 `MILKYDL_BIN` 覆盖；ffmpeg 同理（打包 `resourcesPath/ffmpeg/ffmpeg.exe`、开发 `resources/ffmpeg/ffmpeg.exe`，可用 `MILKY_FFMPEG` 覆盖）。两条二进制均由 `scripts/prepare-sidecar.mjs` 构建/准备，不再依赖同级源码目录。
- **登录态**：目录 `userData/auth`，文件 `state.bin` 必须以 `MILKYDL-AUTH-1\n` 开头且头部之后有密文才视为有效；`readLoginState` 调用 `milkydl auth-status --json` 只取 `loggedIn`；`startLogin` 同一时刻只保留一个 `milkydl login --json` 会话，事件转发渲染层；`cancelLogin` 终止当前登录进程。
- **子进程执行** `spawnMilkydl`：
  - stdout 按行解析 NDJSON 并回调 `onEvent`；stderr 写入按天日志 `%LOCALAPPDATA%\milkypuffie\cache\logs\milkydl-YYYYMMDD.log`（同时保留末尾 4000 字符用于错误信息）。
  - 下载任务登记到 `activeDownloads`（带 `bvid`、`dataRoot`、`preexistingDirs`）；按夹同步登记到 `bulkDownloads`。
  - 下载进程有无输出看门狗：连续 120 秒无任何输出（stdout/stderr）则终止进程并报错（断点保留）。
  - 用户取消时子进程以非零/空退出码结束会被安静视为正常结束。
- **下载** `downloadVideo(bvid, quality, onEvent, fav?)`：校验 BV 格式；`quality` 归一为 80/64；调用 `video <BV> --quality <qn> --min-quality <qn> [--fav <fid>]`；若目标目录已有 `p*.mp4` 但读不到合法 `download.json`，追加 `--force`；派发前记录该 BV 在写入目标下已存在的收藏夹目录到 `preexistingDirs`。
- **取消与暂停**：
  - `cancelDownload(bvid)`：若该 BV 有在跑进程，杀掉并等待退出，然后 `cleanupIncompleteArchive`；无在跑进程（等待中/已暂停）直接返回，不删任何文件。
  - `pauseDownload(bvid)`：仅杀进程并等待退出，不清理任何磁盘文件（保留断点与半成品）。
  - `cancelAllActiveDownloads()`：终止全部单视频与批量进程，并只对未完成且非 `preexistingDirs` 的目录执行清理。
  - `cleanupIncompleteArchive`：跳过派发前已存在的目录；跳过 `video.json` 存在且声明的分 P 对应 `p*.mp4` 齐全的已完成目录；删除其余目录及 `tmp/resume/<sha256(最终路径|role) 前32位>`（`role` 为 `video`/`audio`/`stream`）。
- **只读命令**：`scanFavorites` 调用 `favorites --json` 解析 `favorite_list`；`scanFavoriteList(fid, since, full)` 调用 `fav <fid> --list [--full|--since]`；`probeVideo` 调用 `probe <BV> --json` 并把 `probe_video` / `probe_track` / `probe_totals` / `probe_error` 聚合为 `ProbeResult`。
- **日志**：`appendQueueLog` 与 milkydl stderr 写入同一按天文件，格式 `[queue <ISO 时间>] <内容>`，单条截断 500 字符；单日上限 20 MB，日志失败不影响主流程。
- **凭据迁移**：`migrateLegacyAuth` 在程序目录存在 `auth/state.bin` 且目标无效时，将其复制到 `userData/auth/state.bin`（临时文件校验后原子替换；源文件删除失败则保留但不再读取）；清理遗留的 `state.bin.<pid>.tmp`。
- **运行中检测**：`anyMilkydlRunning` 通过 `%SystemRoot%\System32\tasklist.exe` 检查是否存在任意 `milkydl.exe` 进程。

### 4.3 `cloud.ts`

- **索引缓存**：`%LOCALAPPDATA%\milkypuffie\cache\cloud-cache\<fid>.json`，结构为 `{ schemaVersion: 1, kind: 'cloud-favorite-cache', fid, title, mediaCount, lastFavTime, lastScanAt, videos[] }`；封面缓存位于 `covers/<fid>/<base>-<version>.<ext>`。读取时校验 schema、kind、fid 与 `videos` 为数组。
- **扫描** `scanCloud(options)`：
  - 串行链 `scanChain` 保证扫描不并发覆盖；相同 `fid|full|since` 的在途请求复用同一个 Promise。
  - 未登录返回 `loggedIn: false`。
  - 调用 `scanFavorites()` 获取收藏夹列表，`fid` 指定时只处理该夹；仅保留标题以「重点」开头的收藏夹。
  - 每个夹：无缓存或 `full=true` 时全量扫描；否则以 `old.lastFavTime` 作为 `--since` 增量扫描，并把新结果与已有缓存按 `bvid || aid:<aid>` 合并；`cloud_scan_done.cursor` 作为新的 `lastFavTime`；统计新增条目数。
  - 全量扫描（未指定 `fid`）后执行 `collectCloudCache(allowedFids)`：删除不在列表中的 `<fid>.json` 与 `covers/<fid>/`，清理过期版本封面孤儿与超过 24 小时的 `.tmp` 残留；封面队列活跃时跳过。
- **视频状态** `listCloudVideos(fid)`：读取缓存并重新调用 `scanLibrary()` 匹配本地归档；`toCloudVideo` 填充 `archived`、`damaged`、`sizeBytes`、`quality`、`cover`（本地封面文件是否存在/可读）。
- **封面队列** `requestCloudCovers(fid, bvids)`：本地已有当前版本封面直接返回；缺失或非当前版本加入全局队列，异步下载后缩放为 320×180、限制存储 ≤150 KB、下载大小 ≤5 MB；参数：4 并发、每次间隔 300 ms、每 20 张暂停 1 s、超时 15 s、失败条目 10 分钟内不重试、风控暂停 5 分钟；完成后通过 `cloud:cover` 推送 `media://cloud/...` URL 或 `null`。
- **归档** `archiveCloudVideo(fid, bvid, quality, onEvent)`：直接委托 `downloadVideo(bvid, quality, onEvent, fid)`；`downloadVideo` 以 `--quality qn --min-quality 64` 调用 milkydl（`qn = 80/64`）。

### 4.4 `housekeeping.ts`

- `cacheRoot()`：`%LOCALAPPDATA%\milkypuffie\cache`（异常环境退回 `userData/cache`）；`logDir()` 为其下 `logs`。
- `migrateDerivedDirs()`：若 `userData/cloud-cache`、`userData/logs` 存在且 `cacheRoot()` 下对应目录缺失，则迁移过去（rename，失败则复制到临时目录后原子改名，再删除源目录）；同时清理 `userData` 下的 Chromium 网页缓存目录（`Cache`、`Code Cache`、`GPUCache`、`DawnCache`、`ShaderCache`、`GrShaderCache`）。
- `ensureLogsFresh()`：启动时与每天首次写入前清理 7 天前的 `milkydl-YYYYMMDD.log`。
- `reserveLogBytes()`：进程内累计各日志文件字节数，单文件超过 20 MB 后当天不再写入。
- `cleanupTmpDirs(roots, shouldStop)`：仅在没有下载进程时调用；`tmp/work` 删除 mtime 超过 5 分钟的条目，`tmp/resume` 删除超过 7 天的条目；返回 `removed` / `young` / `failed`。
- `cacheStats()` / `clearCaches()`：统计与清理 Chromium 六个缓存目录、`cloud-cache`、`logs`；清理动作清空 Chromium 缓存与六个缓存目录，并在无活动下载且无打开日志写入者时清空日志；`cloud-cache` 不在清理范围内，仅统计占用。
- 主进程在启动时、每次下载/取消/暂停后安排空闲清理，期间如果有 `milkydl.exe` 仍在运行（含外部 CLI）则顺延重试。

### 4.5 `index.ts`

- 协议：`media://lib/<rootId>/<相对 library 路径>` 通过 `libraryRoots()` 映射解析，支持 Range 与 CORS，扩展名白名单 `mp4` / `jpg` / `jpeg` / `png` / `webp` / `json` / `ass` / `srt`，路径必须落在对应 `library/` 内；`media://cloud/<fid>/<file>` 只允许纯数字 fid 与 `^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$` 文件名，并限制在云端封面目录内。
- IPC：注册第 3 节列出的通道；`download:video` / `fav:sync` 把 `milkydl` 事件推送到 `download:event`，`cloud:archive` 推送到 `cloud:event`；`download:cancel` / `download:pause` 完成后同样触发空闲清理安排。
- 窗口：外链一律交给系统浏览器打开。

## 5. 渲染进程

### 5.1 入口与路由

`src/renderer/src/main.tsx` 组合 `useLibrary`、`useCloudFavorites`、`useDownloadPreferences`、`useAuth`，在 `HashRouter` 中注册路由并将状态传给 `Shell` 与各页面：

| 路径 | 页面 |
| --- | --- |
| `/`、`/fav/:favId` | `LibraryPage` 本地收藏夹 |
| `/cloud`、`/cloud/:favId` | `CloudPage` 云端收藏夹 |
| `/play/:favId/:bvid` | `PlayerPage` 播放页（`?p=` 指定分 P） |
| `/settings` | `SettingsPage` 设置页 |

首次启动且 `settings.dataRoots` 为空时，`App` 自动调用一次 `createDataRoot` 弹出创建向导。

### 5.2 数据 hooks

- `useLibrary`：`bridge.scanLibrary()` 获取 `LibraryIndex` 并暴露 `reload`。
- `useAuth`：`getLoginState`、`startLogin`、`cancelLogin` 与 `onAuthEvent` 事件；维护 `LoginPhase`（`idle` / `waiting` / `scanned` / `success` / `error`）、二维码 SVG 与提示。
- `useDownloadPreferences`：读取 `settings` 并暴露设置更新方法；`effectiveQuality(bvid)` 返回单视频覆盖值或全局默认画质。
- `useCloudProbe`：调用 `probeVideo` 并保存每个 BV 的探测状态（`loading` / `ready` / `error` 等）。
- `useQualityPreflight`：归档前可用画质预检，4 并发调用 `probeVideo`、按 BV 缓存成功结果并暴露进度；`resolveArchiveQuality` 将「请求 1080P 但只有 720P 流」的视频判为按 720P 归档，探测失败不阻塞。
- `useDownload`：设置页单 BV 下载状态（`bridge.downloadVideo` + `onDownloadEvent` 映射为进度、错误、完成状态）。
- `useCloudFavorites`：云端收藏夹、视频缓存与统一归档队列的全部状态与动作，见 5.3。
- `useArtPlayer` / `lib/player.ts`：ArtPlayer 实例、弹幕插件、弹幕数据加载与缓存（按 URL 缓存、返回浅拷贝）；`?p=` 与页面选中状态协调。

### 5.3 云端统一归档队列

`useCloudFavorites` 内部维护：

- `videos`：按 `fid` 缓存的云端视频列表；`loadVideos(fid, force)` 每次重新向主进程拉取，已有内容时静默刷新；`inFlight` 防止同一 fid 并发重复请求。
- `downloads`：按 BV 的全局进度状态，`state` 为 `waiting` / `downloading` / `paused`，带 `downloadedBytes`、`totalBytes`、`speedBytesPerSecond`、`quality`、`started`、`stage`（`parsing` / `downloading` / `merging`）、`error`。
- 队列：`queueRef`（等待队列）、`activeCountRef`、`activeBvidsRef`（占槽位的 BV，与 UI 状态解耦，防止重复入队）、`ARCHIVE_CONCURRENCY = 2`。
- `enqueueArchive(fid, video, qualityFor)`：首个 `await` 前同步检查重复入队、登记 `activeBvidsRef`、写入 `waiting` 态并 `push`，然后 `pumpQueue()`。
- `pumpQueue()`：有空槽时取队首，派发瞬间才读取 `qualityFor(bvid)`（队列中任务跟随最新画质设置）；mock 模式走 `simulateDownload`，否则 `archiveRealDownload`；结束时释放槽位并继续泵队列。
- `archiveRealDownload`：调用 `bridge.cloudArchive(taskId, fid, bvid, quality)`，把主进程转发的事件映射为 `stage`、`page_progress`、`risk`（置为 `paused`）、`error`（记录错误）、`video_done` / `video_skipped`（完成）；结束后按用户暂停/取消/换代（`scanSeq`）与错误分支分别抛出 `PausedError` / `CancelledError` / `SkippedError` 或错误；成功时 `markArchived(fid, bvid, quality)` 并清除下载状态。
- `markArchived`：把该视频标记为 `archived: true, damaged: false`，写入本次实际档位标签（如 720P）并更新收藏夹归档计数（已归档的修复不重复计数）。
- 画质降级：主进程调 `milkydl video/fav` 时 `--min-quality` 固定为 64（最低 720P），`--quality` 为请求档位（80/64）；`CloudPage` 在单条/整夹/重新归档损坏前用 `useQualityPreflight` 预检，发现降级到 720P 的视频先弹确认弹窗，取消则不入队，确认后按实际档位入队。
- `archiveFavorite(fid, qualityFor)`：目标为 `!archived && !invalid` 的视频，全部经 `enqueueArchive`；返回 `{ archived, failures, cancelled }`，其中 `archived` 只计真正 resolve 的任务数。
- `archiveVideo(fid, bvid, quality)`、`repairVideo(fid, bvid, quality)`：单卡归档/继续与损坏修复都走同一队列；修复可在云端列表没有该视频时构造占位 `CloudVideo` 入队；均在入队前检查重复与失效状态，返回 `ArchiveOutcome`（`done` / `paused` / `cancelled` / `skipped` / `failed`）。
- `cancelDownload(bvid)`：在队列中则出队、清下载态、释放 `activeBvidsRef` 并拒绝任务；已在下载中则先清 UI 状态，再调用 `bridge.cancelDownload(bvid)` 由主进程杀进程并清理未完成目录。
- `pauseDownload(bvid)`：仅当处于 `downloading` 时记录 `userPausedRef`、调用 `bridge.pauseDownload(bvid)`，状态保留为 `paused`。
- `pauseAllDownloads()`：清空等待队列中的任务并标记 `paused`，记录在途任务（含队列任务）到 `pausedBatchRef` 快照（画质、是否 started、已下载与总字节），对下载中任务逐个调用 `pauseDownload`；返回真正停下的数量（排队数 + 杀掉的进程数）。
- `resumeAllDownloads()`：以 `pausedBatchRef` 与当前 `paused` 状态对账，过滤已归档/失效/已在队列或下载中的条目，按「started 优先 > 已下载比例高 > 文件体积小」排序，使用快照画质重新入队；只立即返回入队计数，后台失败仅写 `resume-fail` 日志。
- 每次扫描全量重置时 `scanSeq` 递增，过期的异步结果会被识别并丢弃（`drop-generation-done`），不会覆盖新状态。
- 队列关键动作写入 `[queue …]` 诊断日志（`batch-start`、`batch-done`、`pause-all`、`resume-all`、`cancel-all`、`enqueue-dup`、`drop-generation` 等）。

### 5.4 视图记忆

`src/renderer/src/lib/viewMemory.ts` 使用纯内存 `Map`（不写 `localStorage`、不落盘），按收藏夹 `fid` 记录：本地/云端最后停留的收藏夹、云端筛选芯片与排序、本地排序与「只看损坏」、两个网格的滚动位置；搜索词不记忆。恢复规则、`lastFid` 跨模式切换候选顺序、云端分批渲染时的滚动恢复与程序化对位期间不写记忆等细节见 `docs/design.md`。

### 5.5 浏览器预览与 mock

`vite.config.web.ts` 为浏览器预览提供只读 mock 后端插件（`scripts/vite-plugin-mock-library.ts`）：`GET /__mock/library.json` 返回与 `scanLibrary` 同形的 `LibraryIndex`，`GET /__mock/media/<rootId>/<相对路径>` 支持 Range 读取；数据根默认取 `MILKY_DATA_ROOT`，否则取内置默认目录。云端在浏览器预览中必须显式带 `?mock=` 才使用 `src/renderer/src/mocks/cloud.ts` 的内存 mock 数据；桌面版默认使用 `createBridgeCloudClient()` 经主进程访问真实数据。

## 6. 数据流概览

- **本地**：`scanLibrary`（主进程）读取全部 `dataRoots` 的 `library/` → 合并为 `LibraryIndex` → `useLibrary` → 页面/播放页；媒体通过 `media://lib/...` 读取。
- **云端扫描**：渲染层 `cloud.scan` → IPC `cloud:scan` → `scanCloud` 调 `milkydl favorites --json` 与 `fav <fid> --list --json` → 写入 `<fid>.json` 缓存 → `listCloudVideos` 与本地扫描结果按 BV 匹配 → 渲染层展示状态与封面。
- **归档**：`enqueueArchive` → 主进程 `cloud:archive` → `archiveCloudVideo` → `milkydl video <BV> --fav <fid> --quality <qn> --min-quality <qn> --json` → NDJSON 事件回传 → 队列状态与卡片更新 → 完成后本地库重扫。
- **删除/迁移**：渲染层确认后经 IPC `library:deleteVideos` / `library:discardDamagedCopies` / `library:migrateDataRoot` 由主进程校验路径并执行。
