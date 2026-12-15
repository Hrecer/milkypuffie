# milkypuffie 数据规范 v1.0

> 适用范围：`milkypuffie_data` 本地归档库。
> 原则：保存能获取到的真实数据；每个事实只存一处；命名不误导；派生数据不入真相层。

## 0. 总则

1. **文件层是唯一真相**。数据库只是索引，丢了可以从文件重建。
2. **只增不删**：任何同步/扫描都不删除本地视频与元数据；失效只记状态。
3. **一个事实只存一处**：不复制、不双写；能派生的值不落盘（或标明为派生）。
   唯一例外是**自我标识字段**，用于校验文件与位置是否一致，不算双写：
   `video.json.bvid` 对应目录名、`favorite.json.fid` 对应目录名中的 fid、`p<N>.danmaku.json.page` 对应文件名中的 N。三者必须与所在位置一致，不一致视为该文件损坏。
4. **JSON 一律 UTF-8（无 BOM）、LF、2 空格缩进、原子写入**（临时文件 + rename）。
5. 所有时间为 ISO 8601 带时区（如 `2026-12-12T02:30:00+08:00`）。保留时间精度：数据带亚秒（如 `22:06:08.744551800`）时原样保留，写入端不截断；B 站 Unix 秒在写入时换算，不损失时刻。
6. 所有 JSON 顶层必须包含 `schemaVersion`（整数）与 `kind`（字符串），读取方按 `kind` 识别文件类型，按 `schemaVersion` 判断兼容性。

## 1. 数据清单

### 1.1 视频（来自 B 站 view / pagelist / tag 接口）

| 数据项 | 说明 |
|---|---|
| bvid | BV 号，视频唯一标识 |
| title | 标题 |
| description | 简介全文（含换行） |
| publishedAt | 发布时间 |
| createdAt | 投稿创建时间 |
| durationSeconds | 总时长（= 各分 P 之和，派生但保留） |
| owner.mid | UP 主 UID（用于 `https://space.bilibili.com/<mid>`） |
| owner.name | UP 主昵称 |
| owner.avatarUrl | UP 主头像 URL |
| pages[].cid | 分 P cid（B 站弹幕接口按它取弹幕） |
| pages[].number | 第几 P（B 站真实序号） |
| pages[].title | 分 P 标题 |
| pages[].durationSeconds | 分 P 时长 |
| pages[].width / height | 分 P 分辨率 |
| tags[] | 标签名 |
| stats.view | 播放量 |
| stats.danmaku | 弹幕总数 |
| stats.reply | 评论数 |
| stats.favorite | 收藏数（全站） |
| stats.coin | 投币数 |
| stats.share | 分享数 |
| stats.like | 点赞数 |
| stats.collectedAt | 统计采集时间 |
| cover.sourceUrl | 封面原始 URL |
| cover.isPlaceholder | 封面是否为 B 站失效占位图 |
| favoritedAt | 加入收藏夹的时间 |

### 1.2 收藏夹

| 数据项 | 说明 |
|---|---|
| fid | B 站收藏夹 ID |
| title | 收藏夹名称 |
| resourceType | 内容类型（2=视频） |
| observedAt | 本次观察时间 |

### 1.3 下载过程（下载器账本）

| 数据项 | 说明 |
|---|---|
| pages[N].videoStream.quality / qualityName / codec | 视频清晰度代码、可读名、编码 |
| pages[N].audioStream.quality / qualityName | 音频码率代码、可读名 |
| pages[N].merge | 合并方式 |
| pages[N].sizeBytes | 下载完成时的字节数（历史事实） |
| pages[N].sha256 | 文件校验和（未计算时为 null） |
| pages[N].downloadedAt | 下载完成时间 |
| pages[N].tool | 下载工具及版本 |
| pages[N].ffmpeg | 合并所用 ffmpeg |
| history[] | 历次重下记录（含 page 字段，最多 20 条） |

### 1.4 可用性状态（在线检查产物）

| 数据项 | 说明 |
|---|---|
| state | ok / invalid / frozen / unknown |
| code | B 站返回码（可为 null） |
| message | 原因说明 |
| checkedAt | 检查时间 |

### 1.5 弹幕

每条：`timeSeconds`（秒，浮点）、`mode`（scroll / reverse / top / bottom）、`color`（#rrggbb）、`text`。

### 1.6 字幕（真实 CC 字幕，如有）

按语言保存原始 SRT。

## 2. 目录结构

```text
milkypuffie_data/
└─ library/
   └─ 重点-<清洗后夹名>-<fid>/          ← 收藏夹目录；fid 是唯一键，目录名不得手改
      ├─ favorite.json                  ← 收藏夹信息（整个夹只有这一份）
      └─ <bvid>/                        ← 每个视频一个目录，目录名 = bvid
         ├─ video.json                  ← 视频元数据（唯一快照）
         ├─ download.json               ← 下载账本（有下载记录才有）
         ├─ status.json                 ← 可用性状态（跑过在线检查才有）
         ├─ cover.<ext>                 ← 封面原图，只有一份，扩展名=真实编码
         ├─ p1.mp4                      ← 第 1 个分 P 视频
         ├─ p1.danmaku.json             ← 第 1 个分 P 弹幕
         ├─ p1.zh-CN.srt                ← 第 1 个分 P 字幕（如有，按语言命名）
         ├─ p2.mp4
         ├─ p2.danmaku.json
         └─ derived/
            └─ p1.danmaku.ass           ← 派生文件（可由弹幕重新生成，不属真相层）
```

规则：

- 单 P 视频同样使用 `p1.*` 命名，不做特例。
- 归档目录只包含以上文件：没有 `Season` 子目录、没有 `video.mp4`、没有 `poster`/`fanart` 双份封面、没有与弹幕同内容的“字幕 json”。
- `derived/` 下的文件随时可删可重建，读取方不得依赖。
- 收藏夹目录名中的 `重点-` 前缀是“参与同步”的功能标记，保持不变。
- 快速完整性校验：`video.json` 缺失或 `kind`/`schemaVersion` 不符为损坏；`video.json.pages` 声明的分 P 缺少对应 `p<N>.mp4` 为损坏；现有 `p<N>.mp4` 为空或大小与 `download.json.pages[N].sizeBytes` 不符为损坏；无 `download.json` 时只校验存在性与分 P 是否齐全；缺失弹幕、封面、字幕或 `status.json` 不视为损坏。

## 3. JSON 契约

### 3.1 `favorite.json`（收藏夹级，一份）

```json
{
  "schemaVersion": 1,
  "kind": "favorite",
  "fid": 1000000001,
  "title": "重点示例夹",
  "resourceType": 2,
  "observedAt": "2026-12-11T22:06:08+08:00"
}
```

### 3.2 `video.json`（视频级，一份）

```json
{
  "schemaVersion": 1,
  "kind": "video",
  "bvid": "BV18RzG1v7Hf",
  "title": "【示例视频】建筑教程 01",
  "description": "示例视频简介\n\n🎮 Game Info\n...",
  "publishedAt": "2023-05-18T23:10:34+08:00",
  "createdAt": "2023-05-18T19:29:01+08:00",
  "durationSeconds": 1496,
  "owner": {
    "mid": 10000001,
    "name": "示例UP",
    "avatarUrl": "https://i0.hdslb.com/bfs/face/example.jpg"
  },
  "pages": [
    {
      "cid": 1000000001,
      "number": 1,
      "title": "示例分 P 标题",
      "durationSeconds": 1496,
      "width": 1920,
      "height": 1080
    }
  ],
  "tags": ["我的世界", "Minecraft", "mc", "我的世界 建筑"],
  "stats": {
    "view": 928398,
    "danmaku": 1184,
    "reply": 1492,
    "favorite": 59032,
    "coin": 2910,
    "share": 16529,
    "like": 34430,
    "collectedAt": "2026-12-11T22:06:08+08:00"
  },
  "cover": {
    "file": "cover.png",
    "sourceUrl": "http://i0.hdslb.com/bfs/archive/example.png",
    "isPlaceholder": false
  },
  "favoritedAt": "2026-12-11T22:06:52+08:00",
  "archivedAt": "2026-12-11T22:06:08+08:00"
}
```

说明：

- `favoriteFid` 不写入 `video.json`：收藏夹归属由目录名（fid）唯一确定，不重复存。
- `cover.file` 为实际文件名；扩展名必须与真实编码一致。
- `durationSeconds` 为派生值（各分 P 之和），保留便于读取，但以 `pages[].durationSeconds` 为准。
- `archivedAt` 是本次写入 `video.json` 的时间；`stats.collectedAt` 是该组统计的采集时间，两者语义不同，分开存。

### 3.3 `download.json`（视频级，一份）

```json
{
  "schemaVersion": 1,
  "kind": "download",
  "pages": {
    "1": {
      "videoStream": { "quality": 80, "qualityName": "1080P", "codec": "AVC" },
      "audioStream": { "quality": 30280, "qualityName": "192K" },
      "merge": "ffmpeg -c copy",
      "sizeBytes": 337424126,
      "sha256": null,
      "downloadedAt": "2026-12-11T22:06:08+08:00",
      "tool": "milkydl@0.1.0",
      "ffmpeg": "ffmpeg"
    }
  },
  "history": []
}
```

`history` 元素结构同 `pages[N]`，额外带 `"page": N` 表示属于哪个分 P。

### 3.4 `status.json`（视频级，可选）

```json
{
  "schemaVersion": 1,
  "kind": "status",
  "state": "ok",
  "code": 0,
  "message": "",
  "checkedAt": "2026-12-12T02:00:00+08:00"
}
```

`state` 四态：`ok` 正常 / `invalid` 已失效或删除 / `frozen` 存在但受限 / `unknown` 无法确认（风控、断网，不等于失效）。

### 3.5 `p<N>.danmaku.json`

```json
{
  "schemaVersion": 1,
  "kind": "danmaku",
  "page": 1,
  "items": [
    { "timeSeconds": 0.19, "mode": "scroll", "color": "#ffffff", "text": "学成归来" },
    { "timeSeconds": 0.33, "mode": "top", "color": "#fef102", "text": "学成归来(=ﾟωﾟ)ﾉ" }
  ]
}
```

- `mode`：`scroll` 滚动（B 站 mode 1/2/3）/ `reverse` 逆向滚动（mode 6）/ `top` 顶部（mode 5）/ `bottom` 底部（mode 4）。
- 按 `timeSeconds` 升序。
- 播放器对 `reverse` 按普通滚动渲染（数据完整，渲染有损）。

### 3.6 字幕 `p<N>.<lang>.srt`

原始 SRT 内容，按 B 站语言代码命名（如 `p1.zh-CN.srt`）。无字幕则不存在。

### 3.7 派生文件 `derived/`

允许放弹幕 ASS 等可再生产物（如 `derived/p1.danmaku.ass`）。不属于真相层，删了必须能重建。

## 4. 读取规则

1. 按文件名找 JSON，然后校验 `kind` 与 `schemaVersion`：`video.json`、`p<N>.danmaku.json` 是必需文件，`kind` 不匹配即跳过并在问题上报；`favorite.json`、`download.json`、`status.json` 是可选文件，`kind` 不匹配时按缺失处理。任何情况都不阻断整体扫描。
2. 视频可播放性只看磁盘上的 `p<N>.mp4` 是否存在；`video.json.pages` 只负责标题、时长、分辨率等展示信息。
3. 弹幕路径固定为 `p<N>.danmaku.json`，页码取 `pages[].number`。
4. 封面走 `video.json.cover.file`。
5. 收藏夹显示名走 `favorite.json.title`，缺失时回退目录名。
6. 一切缺失（无 `status` / `download` / 字幕 / 封面）都是合法状态，不视为损坏。

## 5. 写入规则

1. 下载一个视频时至少写出：`video.json`、`cover.<ext>`、`p<N>.mp4`、`p<N>.danmaku.json`（有弹幕时）；`download.json` 随每次成功下载更新。
2. 收藏夹同步时写出/更新 `favorite.json`（夹级信息只写这一份，不写入每个视频目录）。
3. 只产出上述归档文件；ASS 等派生文件写入 `derived/`，失败不影响主产物。
4. 弹幕抓取后一次性写出，原子替换。

## 6. 明确不保存的数据

- B 站接口原始 JSON 响应（体积大、无增量信息）。
- 与主文件逐字节相同的副本。
- 派生统计值（分 P 数量、画质串等）不在 JSON 落盘，读取方现算。
