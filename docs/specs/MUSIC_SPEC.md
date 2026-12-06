# 朋友圈 · 音乐卡片（合规版）实现说明

状态：**已实现（2026-11-11）**。

代码位置：共享定义 `shared/music.ts`；服务端 `server/src/db.ts`（曲库表、发布、hydrate）、
`server/src/http.ts`（搜索接口、发布参数、演示音源）、`server/src/demoMusic.ts`（程序合成音源）；
客户端 `app/src/components/MusicPicker.tsx`、`app/src/components/MomentMusicCard.tsx`、
`app/src/musicCover.ts`、`app/src/components/MomentComposer.tsx`、`app/src/components/MomentCard.tsx`、
`app/src/moments.css`。
测试：`server/test/music.test.ts`、`scripts/test-music.mjs`。

## 1. 为什么是「卡片 + 跳转」而不是「接会员听全曲」

- QQ 音乐 / 网易云音乐的会员授权只覆盖它们自己的平台，**没有**向第三方网站转授权播放的公开接口；
  把用户会员账号拿到泡泡里播，等于泡泡自己在向公众传播，需要泡泡自己的授权。
- 破解第三方接口的代价有公开判例：2024 年网易云音乐法务函要求开源项目
  NeteaseCloudMusicApi 立即下线盗链接口，函件同时援引《著作权法》《刑法》并提及不正当竞争。
- 所以本功能只做**合规的三件事**：
  1. 歌名、歌手、专辑、时长等**事实性元数据**（不存歌词、不存第三方封面、不存音频）；
  2. 动态里的**音乐卡片**：渐变封面 + 歌名歌手 + 平台角标，点开是听歌面板；
  3. **跳转官方平台**收听完整正版歌曲；站内只播放**程序合成的演示音源**，
     用来验证播放器交互，不涉及任何第三方版权。
- 想站内听全曲时，把 `previewUrl` 换成 B2B 授权（TME 爱听卓乐 / 网易云云村交易所 /
  看见音乐星接 API）返回的地址即可，前端不用改——曲库行本身就带这个字段。

## 2. 曲库

`music_songs` 表（SQLite）：

```sql
music_songs(id TEXT PRIMARY KEY, title, artist, album, source,
            external_url, preview_url, cover_seed, duration_ms,
            sort_order, created_at)
```

- `source`：`qq` / `netease` / `demo`；`MUSIC_SOURCE_LABEL` 决定角标文案。
- `external_url`：官方平台搜索/播放页，点「去听」跳这里；演示音源为空。
- `preview_url`：站内可播音源。目前只有演示音源
  （`/api/music/demo/summer.wav`、`/api/music/demo/night.wav`）。
- `qq_song_id`：核对过的 QQ 音乐数字 songid（公开分享页参数），用于嵌入官方外链播放器；
  没有核对到就留空，回退成跳转链接。
- `cover_image_url`：**演示占位**——平台公开 CDN 的 300×300 封面热链（当前用 QQ 音乐），
  不下载、不落库；由 `shared/music.ts` 的 `MUSIC_USE_PLATFORM_COVERS` 一键开关。
  它**没有授权**，只用于原型/内测展示；上线前必须换成 `cover_url`（授权素材）或关掉。
- `cover_url` / `cover_credit`：授权后的正版封面与授权说明（见第 8 节）；没有时用 `cover_seed`
  生成**程序化专属封面**（`app/src/components/AlbumArt.tsx`）：
  配色、几何图案、翻转方向、首字都由歌名 hash 决定，同一首歌每次渲染一致，
  不同歌曲视觉上能区分；不请求任何第三方图片。
- 内置曲库由 `shared/music.ts` 的 `MUSIC_CATALOG` 定义：91 首真实歌曲元数据 +
  3 首可站内播放的演示音源；`openDb` 时
  `INSERT ... ON CONFLICT DO UPDATE` 补齐/更新，老库不用迁移数据。
- 表里没有歌词、没有音频文件、没有平台封面——上线前的版权检查只看这一条就够。

## 3. 朋友圈数据

- `moments.music_json TEXT`：发布时对曲库行做**快照**（和链接卡片一致），
  之后曲库改价/下架不影响历史动态。
- `Moment.music?: MomentMusic`（服务端/客户端各有一份，字段来自 `shared/music.ts`）。
- `mapMomentRow` 解析快照，`hydrateMoments` 原样带给信息流、单条详情、审核中心、WebSocket。
- 发布校验：
  - `musicSongId` 必须在曲库里，否则 `400 这首歌不在曲库里`；
  - 音乐卡片与图片、视频、链接卡片**互斥**（和微信里「分享歌曲」只能单独成卡一致）；
  - 文字可以留空，但「文字 / 图片 / 视频 / 链接 / 音乐」至少要有一项；
  - 音乐卡片不算「图片/视频」，不触发先审后发；正文照常过敏感词。
- 删除动态沿用现有级联，没有额外媒体文件要清理。

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/music/songs?q=&limit=` | 登录后搜索曲库；`q` 为空返回推荐列表；`limit` 1–50 |
| `GET` | `/api/music/demo/summer.wav` | 演示音源（公开，`<audio>` 带不了 token）；支持 Range |
| `GET` | `/api/music/demo/night.wav` | 同上 |
| `GET` | `/api/music/demo/dawn.wav` | 同上 |
| `POST` | `/api/moments` | body 增加可选 `musicSongId` |

发布示例：

```json
{ "content": "循环了一路。", "musicSongId": "song_qq_qingtian", "visibility": "all" }
```

响应里的动态：

```json
{
  "music": {
    "id": "song_qq_qingtian",
    "title": "晴天",
    "artist": "周杰伦",
    "album": "叶惠美",
    "source": "qq",
    "externalUrl": "https://y.qq.com/n/ryqq/search?w=...",
    "coverSeed": "sunny",
    "durationMs": 269000
  }
}
```

## 5. 客户端

- `MomentComposer`：工具条新增「音乐」；选中后显示草稿卡（可移除），
  此时图片/视频/链接入口隐藏（互斥）；发布带 `musicSongId`。
- `MusicPicker`：弹窗内搜索（300ms 防抖）+ 推荐列表；顶部可按平台筛选
  （全部 / QQ音乐 / 网易云音乐 / 泡泡演示），行内展示封面、歌名、歌手/专辑、平台角标；
  点一行即选中并关闭。
- `MomentMusicCard`：信息流里的卡片，点击打开听歌面板（`Modal`）。
- 听歌面板：
  - 有 `cover_image_url`（演示占位）或 `cover_url`（授权）时，选歌列表、动态卡片、
    听歌面板大图都优先显示真实封面；加载失败自动回退程序化封面。演示占位会在听歌面板
    标注「封面：QQ音乐（演示占位，未获授权）」。
  - 有 `qq_song_id` 时嵌入 **QQ音乐官方外链播放器**：
    `https://i.y.qq.com/n2/m/outchain/player/index.html?songid=<songid>&songtype=0`。
    封面、播放、进度条都由官方页面渲染，泡泡不复制封面图片；平台组件不可用时仍保留
    「在 QQ音乐 听完整版」按钮。
  - 程序化生成的专辑封面（大尺寸带专辑名/歌手压字）、歌名、歌手、专辑、时长、平台角标；
  - 有 `previewUrl` 时显示 `<audio controls>`（演示音源，文案标明「程序合成」）；
  - 没有 `previewUrl` 时只显示版权说明 + 「在 QQ音乐 / 网易云音乐 打开」按钮；
  - 这一层是刻意设计的：站内不能听全曲时，把用户送去官方平台，而不是给出盗链。
- 审核中心里音乐动态按文字动态展示，不出现媒体缩略图。

## 6. 演示音源

- `server/src/demoMusic.ts` 在内存里用简单合成器生成三段二十几秒的纯音乐：
  和弦铺底 + 琶音 + 五声音阶旋律 + 一点延迟，22.05kHz 单声道 16bit WAV。
- 生成结果按 variant 缓存在进程内，不落盘；`Content-Type: audio/wav`，
  支持 `Range` 请求（浏览器拖动进度条要用）。
- 它只是「播放器能跑」的占位，不是任何真实歌曲；演示曲目在曲库里标注 `source=demo`、
  文案为「泡泡演示」，避免冒充正版音源。

## 7. 测试

```bash
node --test server/test/music.test.ts
PORT=8899 DB_PATH="$PWD/.data/music-test.db" STATIC_DIR="$PWD/dist" node server/src/index.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8899 node scripts/test-music.mjs
```

服务端覆盖：曲库搜索（歌名/歌手/空查询/上限）、未知歌曲 400、音乐+图片/链接互斥、
纯音乐动态可发布、快照字段完整、公开动态/好友信息流都能拿到 music、删除后消失、
演示音源 200/HEAD/Range 与 WAV 魔数。

浏览器覆盖：发布框选歌 → 发布 → 卡片展示 → 听歌面板（演示音源、跳转按钮）→
移动端选歌与卡片布局。

## 8. 正版专辑封面接入

授权渠道、申请材料、8 个必问问题和询价邮件模板见 **[MUSIC_LICENSE_PLAN.md](MUSIC_LICENSE_PLAN.md)**。

真专辑封面是唱片公司/设计师的作品，**不能从 QQ 音乐、网易云音乐的 CDN 抓取或盗链**——
那不是「正版」，是侵权。拿到授权后有两种落地方式，前端不用改：

| 方式 | 做法 | 适用 |
|---|---|---|
| 自托管 | 把授权图片交给泡泡，脚本复制到 `<数据库目录>/media/music-covers/`，由 `/api/music/cover/<file>` 提供 | 版权方给的是文件 |
| 授权 CDN | 直接写入授权方 CDN 地址（必须是 https） | B2B 曲库给了图片链接 |

导入脚本 `scripts/import-music-cover.mjs`：

```bash
# 看曲库 id 和当前封面状态
node scripts/import-music-cover.mjs --list

# 单张导入（文件头/大小/扩展名都会校验）
node scripts/import-music-cover.mjs --song song_qq_qingtian \
  --file ~/covers/qingtian.jpg --credit "封面授权：XX 音乐"

# 批量导入：文件名必须是 <songId>.jpg/png/webp
node scripts/import-music-cover.mjs --dir ~/covers --credit "封面授权：XX 音乐"

# 用授权 CDN 地址，不复制本地
node scripts/import-music-cover.mjs --song song_qq_qingtian \
  --url https://cdn.example.com/qingtian.jpg --credit "授权 CDN：XX 音乐"

# 撤销，回落到程序化封面
node scripts/import-music-cover.mjs --song song_qq_qingtian --remove
```

- 写入 `music_songs.cover_url` / `cover_credit`；曲库种子每次启动只更新元数据，
  **不会覆盖**运营导入的封面。
- 发布时封面随曲库快照写进 `moments.music_json`，历史动态保持发布时的样子。
- 客户端 `AlbumArt` 有正版封面就用 `<img loading="lazy" referrerpolicy="no-referrer">`，
  加载失败自动回退程序化封面；听歌面板展示 `cover_credit`，方便审计。
- 合规红线：**不要**用这个脚本导入从音乐平台抓来的图；导入前确认授权范围包含
  「在社交产品内展示/缓存封面」，以及是否需要署名、是否有下载/缓存期限。

## 9. 限制与上线前必须补

- 曲库是内置演示数据，不是完整曲库；正式上线可以选择：
  A. 保持「卡片 + 跳官方」（零版权成本，推荐 1.0）；
  B. 接 B2B 授权曲库，把授权音源 URL 写进 `preview_url`（要合同）；
  C. 做独立音乐人 UGC（要授权承诺、审核、通知-删除）。
- 没有做「分享到微信朋友圈」：那需要认证服务号 + ICP 备案域名 + JS-SDK 签名，
  且第三方只能自定义分享卡片，朋友圈内嵌播放只有腾讯音乐生态有；这部分等资质下来再排。
- 曲库搜索是本地 `LIKE`，数据量大了要换搜索引擎/索引。
- 音乐卡片不做站内榜单、歌单、歌词、MV；也不做自动播放（浏览器会拦，且体验突兀）。
- 演示封面是平台公开 CDN 的热链（未授权），属于上线前必须替换的占位素材；
  上线检查清单：`MUSIC_USE_PLATFORM_COVERS=false` 或给全部歌曲导入 `cover_url`。
- 官方外链播放器是 QQ 音乐提供的嵌入组件，站外/商业使用是否符合平台条款需要上线前确认；
  被封禁时降级为跳转链接。封面仍不是泡泡自己的素材，真封面的授权路径见
  [MUSIC_LICENSE_PLAN.md](MUSIC_LICENSE_PLAN.md)。
- 封面是程序化生成的，不是唱片真封面：真封面属于唱片公司/设计师，需要授权并且要自己托管。
  拿到授权后给 `music_songs` 加 `cover_url`（或接 B2B 封面上传）即可换成真封面，
  客户端 `<AlbumArt>` 留了 fallback：有 cover_url 用图，没有就继续生成。
- 上线前请法务复核：元数据展示、跳转链接、平台名称与角标的使用方式，
  以及 B2B 授权合同里「允许在社交产品内展示/播放」的范围。
