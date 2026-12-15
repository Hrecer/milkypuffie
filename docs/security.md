# milkypuffie 安全与数据边界

## 1. 运行边界

- 应用只在本机运行；不监听公网端口，不做开机自启，不做隐藏常驻。
- 所有功能在本机内完成，不对外提供服务。
- 对 B 站严格只读：只拉取公开数据与本人账号数据，不调用任何会写线上数据的接口。
- 不实现关注、取关、收藏、取消收藏、删除、移动、排序、评论、点赞、投币等站端写操作；只允许扫码登录、Cookie 续期、读取本人收藏夹与视频信息。

## 2. 凭据

- 凭据只由 `milkydl` 写入 `%APPDATA%\milkypuffie\auth\state.bin`（`userData/auth/state.bin`），使用 Windows DPAPI（CurrentUser）加密；文件以 `MILKYDL-AUTH-1\n` 开头，头部之后必须有密文才算有效。
- 凭据不得进入日志、导出文件、渲染进程、命令行参数或截图。
- App 只调用 `milkydl auth-status --json` 获取 `loggedIn`，以及转发扫码登录事件（`hello` / `qrcode` / `pending` / `success` / `error`）；不读取凭据内容。
- `milkydl` 不提供 `--cookie` 参数；程序只读写 `auth/state.bin`，不包含 `state.json` 读取或迁移入口。
- `Credential` 的 Debug 输出全字段脱敏；登录态目录不可写时直接报错，不退回明文。

## 3. 多数据目录与写入目标

- App 对所有已登记的 `dataRoots` 等权合并读取，没有主读取目录：
  - 同名收藏夹合并（不区分大小写与首尾空白），同 fid 改名也合并；
  - 视频按 BV 合并，同一 BV 多份副本只取一份完整副本（优先分 P 更完整者，平手取 `archivedAt` 更新者），不跨副本拼分 P；
  - 每个视频条目带实际所在的 `rootId`，媒体 URL 必须带上它。
- 只有一个 `writeTarget`：只决定尚未派发的新下载落点，不参与读取；批量任务每个视频派发前重新读取，切换只影响等待中的视频。
- 数据目录只允许删除不含视频的空目录，且不能包含其他已登记目录；含视频的目录必须先迁移或删除视频。
- 数据目录迁移只移动 `library/` 归档，不移动登录态；迁移前先检查目标任意收藏夹下是否存在同 BV，存在冲突则整体不执行。

## 4. 本地归档与删除红线

- **不移动、不重命名、不覆盖已有归档文件。**
- 修复、补归档与续传不预删本地副本：`milkydl` 逐页核对账本，好页保留、坏页先下到工作区再原子覆盖 `p<N>.mp4`，`video.json` 最后写。
- 暂停/取消不得删除派发前就存在的原有损坏副本；取消下载中任务只清理本次新建且派发前快照中不存在的目录；取消排队中/已暂停（没有在跑进程）的任务不做任何磁盘清理。
- 删除操作必须由界面上的明确用户操作触发，删除前弹确认框并列出数量与总大小；删除方式在设置页配置：默认移入系统回收站（可反悔），可切换为直接删除。
- 「清除损坏」与批量删除跟随同一删除方式与确认语义；云端收藏不受影响。
- 主进程删除前必须按 `rootId` + `relDir` 重新校验目标路径位于对应数据根目录的 `library/` 内，且末段目录名匹配 `^BV[0-9A-Za-z]{10}$`，拒绝越界与非视频目录；移入回收站必须等待 `shell.trashItem` 完成。
- 不自动清理归档库：`library/` 全部内容不会被后台任务删除；失效只写 `status.json`。

## 5. 云端真实数据与缓存

- 收藏夹列表、增量游标、失效条目与归档匹配必须来自真实 `milkydl` NDJSON 事件或本地归档，不得用假数据冒充真实结果（浏览器预览的 `?mock=` 仅用于界面预览）。
- 云端只展示、只扫描标题以「重点」开头的自建收藏夹；其他收藏夹不进入列表，不得为了展示一次性全量拉取。
- 云端索引缓存位于 `%LOCALAPPDATA%\milkypuffie\cache\cloud-cache\<fid>.json`，封面缓存位于同目录 `covers/<fid>/`，均为派生数据，不写入 `library/`。
- 扫描失败不推进游标；只有全量扫描才允许重建该夹缓存。
- BV 号是跨收藏夹的归档匹配键；失效条目保留，用 `aid` 兜底，不因失效删除缓存或本地归档。
- 云端缓存回收只在全局扫描成功后执行：删除不在当前重点列表中的 `<fid>.json` 与 `covers/<fid>/`，清理过期版本封面孤儿与超过 24 小时的 `.tmp` 残留；封面队列活跃时跳过。

## 6. 缓存与临时文件清理边界

- 只在「不可能有进程使用」的安全点清理：应用启动且未开始任何下载之前、归档队列空闲（`activeCount === 0` 且无活动下载）、「全部暂停 / 全部取消」完成后。
- `tmp/work`：下载进程的工作目录，生命周期为单次进程；应用清理只删除 mtime ≥ 5 分钟的条目，保留 `tmp/work` 目录本身。
- `tmp/resume`：断点续传数据；只删除 mtime 超过 7 天的条目，正在写的文件不命中。
- 清理前检查是否有任何 `milkydl.exe` 在运行（含外部 CLI），有则顺延；应用使用 `requestSingleInstanceLock()` 保证单实例。
- 设置页「清理缓存」：清空 Chromium 网页缓存（`Cache` / `Code Cache` / `GPUCache` / `DawnCache` / `ShaderCache` / `GrShaderCache`），仅在无活动下载且无打开日志写入者时同时清空诊断日志；**不删除** `cloud-cache`（仅统计并展示其占用）。
- 日志：`%LOCALAPPDATA%\milkypuffie\cache\logs\milkydl-YYYYMMDD.log`，保留 7 天，单日上限 20 MB；启动时与每天首次写入前清理过期日志。
- 永不自动清理：`library/` 全部内容、`settings.json`、`auth/`、7 天内的 `resume`、正在运行的 `work`、mtime < 5 分钟的 `work`、以及任何不在 `dataRoots` 列表里的目录。

## 7. 协议与路径防护

- `media://lib/<rootId>/<相对该 root 的 library 路径>`：解析后路径必须位于对应数据根的 `library/` 内；扩展名白名单为 `mp4` / `jpg` / `jpeg` / `png` / `webp` / `json` / `ass` / `srt`；支持 Range 与 CORS fetch。
- `media://cloud/<fid>/<file>`：只允许纯数字 `fid`，文件名必须匹配 `^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$`，路径必须位于云端封面缓存目录内。
- 浏览器预览 `/__mock/media/<rootId>/<相对路径>` 使用同一套数据根映射、越界防护与扩展名白名单；新增可读文件类型时两处白名单同步修改。
- 渲染层不接触凭据，不直接访问文件系统或网络；主进程能力通过 preload 桥暴露，共享类型放在 `src/shared/types.ts`。

## 8. 存储位置

| 位置 | 内容 |
| --- | --- |
| `%APPDATA%\milkypuffie\settings.json` | 数据目录列表、唯一写入目标、下载画质、并发数、单视频画质覆盖、删除方式 |
| `%APPDATA%\milkypuffie\auth\state.bin` | B 站登录态（DPAPI 加密） |
| `%LOCALAPPDATA%\milkypuffie\session\` | Chromium 会话缓存与渲染层本地存储 |
| `%LOCALAPPDATA%\milkypuffie\cache\cloud-cache\` | 云端收藏夹索引与封面缓存 |
| `%LOCALAPPDATA%\milkypuffie\cache\logs\` | 诊断日志 |
| 数据目录（`dataRoots`） | `library/` 归档库与 `tmp/work`、`tmp/resume` |
