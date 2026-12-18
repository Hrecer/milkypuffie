# 桌面安装版与缓存治理

## 1. 目标与要求

| 要求 | 说明 |
|---|---|
| 程序不装在用户文件夹 | 默认 `C:\Program Files\milkypuffie`，安装向导允许改路径 |
| 覆盖安装 = 升级 | 检测到已安装时沿用上次目录，可修改；不重复建快捷方式 |
| 卸载可选删数据 | 卸载向导提供勾选项；**归档库（dataRoot）永不删除** |
| 归档库独立 | 由用户选择目录（建议非系统盘），程序、缓存与升级都不动它 |
| 单机 | 不做自动更新、不做公网分发、不做遥测 |

## 2. 目录布局

| 层 | 路径 | 卸载时 | 可清理 |
|---|---|---|---|
| 程序 | `C:\Program Files\milkypuffie`（可改） | 删除 | — |
| 配置 | `%APPDATA%\milkypuffie\settings.json` | 保留（默认） | 仅勾选删除数据时 |
| 凭据 | `%APPDATA%\milkypuffie\auth\state.bin` | 同上 | 同上 |
| 可再生缓存 | `%LOCALAPPDATA%\milkypuffie\cache\{cloud-cache,logs}` | 保留（默认） | 设置页一键清理（不含 cloud-cache） |
| Chromium | `%LOCALAPPDATA%\milkypuffie\session`（`sessionData`） | 保留 | 设置页一键清理 |
| 归档库 | 用户自选 `dataRoot`，`tmp/` 与 `library/` 同盘 | **永不删除** | 仅 `tmp/work`、`tmp/resume` 按规则 |

路径在主进程入口显式设置（在任何 `getPath('userData')` 使用之前）：

```ts
app.setPath('userData', join(app.getPath('appData'), 'milkypuffie'))
app.setName('milkypuffie')
app.setPath('sessionData', join(localAppData(), 'milkypuffie', 'session'))
```

- `userData` 固定为 `%APPDATA%\milkypuffie`，不随 `productName` 变化。
- `LOCALAPPDATA` 为空时 `sessionData` 退回 `userData/session`，使用 Local 缓存放不下时 `cacheRoot` 退回 `userData/cache`。
- `tmp/` 与 `library/` 保持同盘：`milkydl` 依赖同盘 `rename` 原子归位，跨盘会退化为拷贝。

## 3. 安装 / 升级 / 卸载

### 3.1 安装器

`electron-builder` + NSIS，perMachine 安装（写入 Program Files，安装时提权，日常运行不提权）。

- `appId`、`productName`、`shortcutName`、可执行文件名固定不变。
- `oneClick: false`、`allowToChangeInstallationDirectory: true`、`perMachine: true`、`allowElevation: true`。
- `createDesktopShortcut: true`、`createStartMenuShortcut: true`。
- 安装目录使用 ASCII 名称 `milkypuffie`，显示名与快捷方式使用中文「奶泡芙芙」。
- 目录页选择的是父目录，构建器会在其后补 `\milkypuffie`（路径中已包含则不重复补）。

### 3.2 覆盖安装沿用上次路径

- 安装信息保存在注册表 `SHELL_CONTEXT\Software\<appGUID>`（`InstallLocation`、`ShortcutName`、`MenuDirectory`）与卸载键 `...\Uninstall\<appGUID>`（`DisplayName`、`DisplayVersion`、`UninstallString`）；`<appGUID>` 由 electron-builder 按 appId 生成，因此 appId 不能改。
- 再次运行安装包时先读取 `InstallLocation` 作为 `$INSTDIR`：存在则沿用并进入升级，不存在则全新安装。
- 升级时默认不显示目录页，构建脚本通过 `customPageAfterChangeDir` 在升级时补一个目录页（默认值为上次安装位置，可改）；静默升级（`/S`）不显示页面，直接沿用注册表路径。
- 目录页显示父目录，安装路径自动追加 `\milkypuffie`。
- 快捷方式写同一个 `.lnk` 路径，覆盖安装不会产生重复图标。

### 3.3 运行中进程检测

- 安装前检测 `milkypuffie.exe` 是否在运行：图形安装弹窗提示先退出；静默安装（`/S`）直接以非零退出码 2 中止。
- 卸载前同样检测（`customUnInstall` 弹窗提示；静默卸载由 `un.checkAppRunning` 处理）。
- 应用侧使用 `requestSingleInstanceLock()`，第二实例聚焦已有窗口后退出。

### 3.4 卸载

- 默认只删除程序目录与注册表项，保留 settings、auth、cache 与归档库。
- 图形界面卸载弹确认框「是否同时删除设置、登录态与缓存？（不会删除你选择的归档目录）」，默认按钮为「否」（`MB_DEFBUTTON2`）：
  - 选「是」：删除 `%APPDATA%\milkypuffie` 与 `%LOCALAPPDATA%\milkypuffie`；
  - 选「否」：全部保留。
- 安装时把当前用户的真实目录写入 `HKCU\Software\milkypuffie`（`UserDataPath`、`UserCachePath`），`customInit` 临时切回 current shell context；卸载器只删除与当前用户 `$APPDATA\milkypuffie` / `$LOCALAPPDATA\milkypuffie` 完全相等的路径。
- 静默卸载（`/S`）不弹窗、不删数据，也不删 `HKCU\Software\milkypuffie`；图形界面卸载结束时删除该键。
- 卸载选「是」时一并清理 `%LOCALAPPDATA%\milkypuffie-updater` 中的安装包副本；归档库无论是否勾选都不删除。

## 4. 启动时的数据迁移

- 凭据：启动时若程序目录 `auth/state.bin` 存在，且 `userData/auth/state.bin` 不存在或无效（大小不大于 `MILKYDL-AUTH-1\n` 头或不以该头开头），在创建窗口之前执行一次迁移；先复制到同目录 `state.bin.<pid>.tmp`，校验大小与文件头后原子替换；失败只写 `auth-migrate-failed` 日志（不含凭据）并继续启动，界面表现为未登录。目标文件已合法时直接使用；源文件能删则删，删不掉保留但不再读取。
- 派生缓存：启动时若 `userData/cloud-cache`、`userData/logs` 存在且目标缓存目录缺失，则迁移到 `%LOCALAPPDATA%\milkypuffie\cache`（优先 `rename`，跨卷或占用时复制到临时目录后原子改名）；同时清理 `userData` 下的 Chromium 缓存目录（`Cache`、`Code Cache`、`GPUCache`、`DawnCache`、`ShaderCache`、`GrShaderCache`）。
- 归档库完全不动，由用户选择的目录原样可用。
- 首次启动且没有 dataRoot 时弹目录选择向导：选择父目录并创建 `milkypuffie_data`；取消只提示，可到设置页新建或选定已有目录。

## 5. 构建与打包

- `npm run dist` → `scripts/dist.mjs`：先调用 `scripts/prepare-sidecar.mjs` 构建 sidecar（`cargo build --release` 编译 `milkydl`，并准备 ffmpeg），再 `electron-vite build` + `electron-builder --win nsis`；缺 Rust 工具链或 ffmpeg 直接失败。
- sidecar 产物（`resources/milkydl/milkydl.exe`、`resources/ffmpeg/ffmpeg.exe`）由此脚本生成、不纳入仓库。milkydl 源码目录默认取同级 `../milky-dl`（`MILKYDL_DIR` 覆盖）；ffmpeg 直接从云端下载单个 exe（默认 npmmirror 的 `ffmpeg-static` `ffmpeg-win32-x64.gz`，`FFMPEG_URL` 可覆盖），解压写入 `resources/ffmpeg/ffmpeg.exe`。
- 注意：ffmpeg 是「二进制下载」，与 npm registry 镜像无关；受限网络如遇证书错误，用 `NODE_OPTIONS=--use-system-ca` 运行或配置 `HTTPS_PROXY`。
- ffmpeg 采用 gyan.dev essentials（GPL）构建；随闭源程序分发前请确认 GPL 许可合规。
- 输出目录默认 `release/`，可用环境变量 `MILKY_DIST_OUT` 指定其他目录。
- Node ≥ 22.15 时脚本自动在 `NODE_OPTIONS` 中加入 `--use-system-ca`。
- 未配置代码签名，安装包会显示「未知发布者」；图标使用 Electron 默认图标。

## 6. 隐私与数据留存

| 数据 | 敏感性 | 加密 | 留存 |
|---|---|---|---|
| `auth/state.bin`（Cookie） | 最高 | Windows DPAPI（CurrentUser） | 直到用户删除或卸载时勾选删除 |
| `settings.json` | 低（偏好与绝对路径） | 无 | 持久保存 |
| `cloud-cache`（标题、UP、BV、封面） | 中 | 无 | 按云端缓存回收规则 |
| `logs` | 低（BV、路径、错误，无 Cookie） | 无 | 7 天，单日上限 20 MB |
| Chromium 缓存 | 无 | — | 设置页手动清理 |

- 不联网上传本地数据，不写遥测。
- 应用不写注册表；安装器写入 `HKCU\Software\milkypuffie` 路径记录与卸载键，图形界面卸载时清理。
- 凭据不进入日志、`cloud-cache`、命令行参数。

## 7. 缓存与临时文件清理

只在「不可能有进程使用」的安全点清理：应用启动且尚未开始下载之前、归档队列空闲（无活动下载且无批量进程）、「全部暂停 / 全部取消」完成后。清理前通过 `anyMilkydlRunning()`（系统 `tasklist.exe`）检查是否还有 `milkydl.exe` 在运行，有则顺延；查询失败按无运行处理。

### 7.1 `tmp/work`

- 每次下载进程新建 `tmp/work/<随机名>/`，生命周期为单次进程，不跨进程复用。
- `milkydl` 自身启动清理使用 24 小时 mtime 规则（避免 ffmpeg 长时写同一文件时目录 mtime 不更新被误删）；应用侧空闲清理只删除 **mtime ≥ 5 分钟** 的条目，清空后保留 `work` 目录本身。
- 空闲清理安排点：应用启动时；任一 `download:video` / `cloud:archive` / `fav:sync` 结束（含失败）后 60 秒且无活动下载时；`download:pause` / `download:cancel` 返回后同样 60 秒复查。仍有未满 5 分钟的条目时每 60 秒重试直到清空；删除失败条目最多再试 3 轮后放弃。真正删除时写入 `[queue …] tmp-clean removed=N young=M failed=K` 日志。

### 7.2 `tmp/resume`

- 键为 `sha256(最终路径|role)`（`role` 为 `video` / `audio` / `stream`），跨进程复用，用于暂停/续传。
- 只在上述空闲点清理，只删除 mtime 超过 7 天的条目。

### 7.3 `cloud-cache`

- 全局扫描成功后执行回收：删除不在当前重点收藏夹列表中的 `<fid>.json` 与 `covers/<fid>/`；封面队列有任务在跑或排队时跳过本轮。
- 封面孤儿：保留当前缓存版本的 `base-version.{webp,jpg,png}`；删除同 base 的非当前版本文件；无版本号的历史封面仅在该 base 新版本尚未落盘时保留，新图就绪后下一轮回收删除。
- 文件与临时文件（`<fid>.json.<pid>[.<seq>].tmp`、封面 `.tmp`）按 mtime ≥ 24 小时清理。
- 写缓存使用每次唯一的临时文件名再原子改名；主进程扫描串行执行，相同条件的在途扫描请求复用同一结果。
- 设置页「清理缓存」不删除 `cloud-cache`，仅统计并显示其体积。

### 7.4 日志

- 目录 `%LOCALAPPDATA%\milkypuffie\cache\logs`，文件名 `milkydl-YYYYMMDD.log`。
- 保留 7 天；单日上限 20 MB，超限当天不再写入（进程内按日志文件累计字节数，判断包含本条）。
- 清理时机：启动时一次 + 每天首次写入前一次（`ensureLogsFresh()` 按文件名日期删除过期日志）。
- 正在写日志的 `milkydl` 进程会登记 writer 计数；此时设置页「清理缓存」跳过删除日志，网页缓存照常清理。

### 7.5 Chromium 缓存

- `sessionData` 指向 `%LOCALAPPDATA%\milkypuffie\session`。
- 设置页「清理缓存」执行 `session.clearCache()`、`clearCodeCaches({})` 并删除 `sessionData` 下的六个缓存目录：`Cache`、`Code Cache`、`GPUCache`、`DawnCache`、`ShaderCache`、`GrShaderCache`；占用统计的「网页」只统计这六个目录。
- 清理网页缓存不阻塞；被 Chromium 占用的文件可能在重启后释放。
- 安装器每次安装会在 `%LOCALAPPDATA%\milkypuffie-updater` 留一份安装包副本，不在缓存统计与清理范围内，图形界面卸载选「是」时清理。

### 7.6 永不自动清理

`library/` 全部内容、`settings.json`、`auth/`、7 天内的 `resume`、正在运行的 `work`、mtime < 5 分钟的 `work`，以及任何不在 `dataRoots` 列表里的目录。
