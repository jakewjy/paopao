# 朋友圈 · 实现说明

状态：**已实现（2026-11-10）**，含图片/视频/链接卡片、自动定位、可见分组、三天可见、公开到广场、
「好友动态 / 全站广场」信息流、评论直接回复、内容审核与举报处置。

代码位置：服务端 `server/src/db.ts`、`server/src/http.ts`、`server/src/realtime.ts`、
`server/src/moderation.ts`、`server/src/linkPreview.ts`、`server/src/geo.ts`；
客户端 `app/src/App.tsx`、`app/src/api.ts`、`app/src/components/MomentsView.tsx`、`MomentCard.tsx`、`MomentComposer.tsx`、
`MomentSettingsModal.tsx`、`ModerationModal.tsx`、`ContentReportModal.tsx`、`app/src/moments.css`、
`app/src/geolocation.ts`、`app/src/hooks/useMomentLocation.ts`。
测试：`server/test/moments.test.ts`、`server/test/moments-pro.test.ts`、`server/test/moment-comment-reply.test.ts`、
`server/test/geo.test.ts`、`scripts/test-moments.mjs`、`scripts/test-moments-pro.mjs`、
`scripts/test-moments-location.mjs`、`scripts/test-moment-comment-reply.mjs`。
内容审核与举报的细节见 [MODERATION_SPEC.md](MODERATION_SPEC.md)。

## 1. 目标与范围

在「泡泡」里做一套和微信朋友圈接近的体验：

- 发文字、图片（≤9）、单段视频（≤60 秒）、链接卡片、位置（打开弹窗自动定位，可手改/清除）；
- 好友动态流、点赞、评论、删除；评论可以直接回复某一条（显示「A 回复 B：内容」）；新动态实时到达 + 侧栏红点；
- 信息流可以在「好友动态」和「全站广场」之间切换并记住选择；
- 单条动态可以「部分好友可见 / 不给谁看 / 公开到广场」，好友可以存成分组；
- 个人可以设置「最近三天 / 一个月 / 半年」可见；
- 图片/视频/文字内容审核，支持「先审后发」人工审核；
- 动态/评论可举报，审核员在审核中心处置。

仍然不做：转发、@、话题、地理位置选点（地图 POI 列表）、直播、朋友圈广告、长视频、视频转码、多图视频混排、
热搜/推荐算法、广场搜索。

## 2. 可见范围

### 2.1 好友

**好友 = 和我有单聊会话的人**（`conversations.kind = 'direct'`，且双方没有拉黑）。
群成员关系不算好友，避免“进一个群就能看到所有人照片”。

### 2.2 单条动态可见范围

| `moments.visibility` | 含义 |
|---|---|
| `all` | 全部好友可见 |
| `include` | 只有 `moment_audience` 名单里的好友可见（「部分好友可见」） |
| `exclude` | 名单里的好友不可见，其他好友可见（「不给谁看」） |

- 发布时把选中的好友解析成 `moment_audience` 快照；之后修改分组不会改变历史动态的可见对象。
- 动态、媒体文件、点赞、评论、未读数、WebSocket 推送共用同一套判断（`canViewMoment` / `listMomentViewerIds`）。
- 非好友/被拉黑/不在名单里的人：动态 403、媒体文件 403、点赞/评论 403、收不到实时事件。
- 作者永远能看到自己的动态（包括审核中/未通过的）。

### 2.3 三天可见

`moment_settings.visibility`：

| 值 | 好友能看到 |
|---|---|
| `all` | 全部历史 |
| `3d` | 最近 3 天 |
| `1m` | 最近 30 天 |
| `6m` | 最近 183 天 |

- 按作者**当前**设置实时过滤（改了设置，旧动态的可见性也会变），作者本人不受限制。
- 只影响好友查看；已删除/审核中的动态仍然按状态规则处理。
- 「全站广场」也套用这个范围：公开动态超过三天/一个月/半年后，同样会从广场消失，不会出现
  “陌生人能看到、好友反而看不到”的情况。

### 2.4 信息流范围（好友动态 / 全站广场）

`moment_settings.feed_scope` 记录用户下次打开朋友圈时默认看哪一边：

| 值 | 信息流 | 内容 |
|---|---|---|
| `friends` | 好友动态（默认） | 我 + 有单聊会话的好友；沿用 2.1–2.3 的可见范围规则 |
| `all` | 全站广场 | 所有注册用户里 `is_public = 1` 且已发布的动态；陌生人也可以点赞、评论、举报 |

- 页面顶部有「好友动态 / 全站广场」切换；切换后同时写入服务端设置，换设备打开仍在同一页。
- 「朋友圈设置 → 浏览范围」提供同样的两个选项，适合第一次配置。
- 侧栏「朋友圈」红点仍然只统计好友新动态；广场里的陌生人不计入，避免一开广场就满屏红点。
- 好友发的公开动态会同时出现在好友动态和广场里；陌生人发的公开动态只出现在广场里。
- 互相拉黑的人不会出现在彼此的广场里。
- 广场是演示级全量信息流：按时间倒序，不做推荐、热搜、关注流或搜索。

### 2.5 公开到广场

- 单条动态用 `moments.is_public` 标记是否公开；只有 `visibility = 'all'` 的动态才能同时公开，
  「部分好友可见 / 不给谁看 + 公开」会 400。
- 发布框的「谁可以看」多一个「公开到广场」选项；从广场打开发布框时默认选中它。
- 公开动态对**所有注册用户**可见（不要求是好友），拉黑关系除外；点赞、评论、媒体文件使用同一套
  `canViewMoment` 判断，非好友不会被 403。
- 公开到广场不绕过审核：先审后发开启时，图片/视频动态仍然以 `pending` 创建，审核通过后才出现在广场。
- 作者删除动态后，广场和好友动态都会实时消失。

### 2.6 点赞可见性（共同好友）

需求原话：「点赞只能看到朋友圈里互相有朋友的人的点赞。」点赞名单按**查看者**过滤，
和动态发在哪个信息流无关：

| 查看者 | 返回的 `likedBy` |
|---|---|
| 普通用户（好友动态 / 全站广场 / 个人朋友圈 / 单条详情） | 自己 + 与查看者互为好友（`listFriendIds`，有单聊且双方未拉黑）的人的点赞 |
| 动态作者看自己的动态 | 全量（含广场里陌生人点的赞） |
| 管理员看任何动态 | 全量（审核需要） |
| 审核中心 / 后台等无查看者上下文的 hydrate | 全量 |

- 隐藏的点赞不展示，也不显示「还有 N 人赞过」之类的人数占位；`likedBy.length`
  就是当前查看者眼里的点赞数，同一条动态在不同人眼里数字不同是预期。
- 过滤只作用于下发的 `likedBy`：`moment_likes` 仍存全量，点赞 / 取消点赞、计数、
  外键级联删除的逻辑不变；自己点赞后自己永远在 `likedBy` 里，客户端
  `likedBy.some(user => user.id === me.id)` 判断已赞的契约不变。
- 拉黑 / 解除拉黑、加好友 / 删好友实时生效：下一次拉取或 `moment:updated` 就按新关系过滤；
  已经渲染在页面上的旧名单要等下一次下发才更新。
- 实时 `moment:updated` 也按接收者过滤 `moment.likedBy`，`reason` / `actor` / `comment`
  字段不变。
- 本次只调点赞，评论列表不变（仍按动态可见范围全量展示）。
- 细节、实现位置与测试见 [MOMENT_LIKE_VISIBILITY_SPEC.md](MOMENT_LIKE_VISIBILITY_SPEC.md)。

## 3. 动态内容

### 3.1 图片

- 单条最多 9 张，单张 ≤20MB，支持 JPEG/PNG/WebP/GIF；HEIC/超大图在客户端转 JPEG。
- 上传先写 `moment_media`（未挂到动态），发布时再 attach；取消/移除会删掉未发布媒体。
- `GET /api/moments/media/:id/file` 需要登录，按动态可见范围鉴权；未发布媒体只有作者能看。

### 3.2 视频

- 单段 ≤60 秒、≤50MB，MP4 / MOV / WebM；服务端校验 `ftyp` / EBML 魔数，不做转码。
- 客户端用 `<video>` 读取时长并截一帧作为封面（JPEG），随视频一起上传；没有封面也能发布。
- 数据：`moment_media.kind='video'` 存视频，`kind='poster'` 存封面，`duration_ms` 存时长；feed 里 `media[].kind='video'` 带 `posterUrl`。
- 播放时前端带 token 取 Blob 后 `URL.createObjectURL` 交给 `<video>`；服务端返回 `inline` + `nosniff`。

### 3.3 链接卡片

- 发布前客户端调 `POST /api/moments/link-preview` 预览；发布时服务端重新抓取并落库（客户端只传 URL）。
- 抓取规则（`linkPreview.ts`）：
  - 只允许公开 `http/https`，默认 80/443，拒绝账号密码 URL；
  - 拒绝 localhost、`*.local`、`.internal`、私网 IPv4/IPv6；域名解析后的每个地址都要是公网；
  - 手动跟随最多 3 次跳转，每次跳转重新校验；单次 4 秒超时；
  - HTML 最多 512KB，缩略图最多 2MB，并做图片魔数校验；
  - 解析 `og:title` / `og:description` / `og:image` / `og:site_name`，回退 `<title>` 和域名；
  - 抓取失败时退化成只有域名/URL 的卡片，不阻塞发布；
  - 第三方标题/摘要也会过文字审核，命中时退回域名卡片。
- 缩略图下载后作为 `moment_media.kind='link_thumb'` 存储，和动态一起鉴权、一起删除。
- 链接卡片不能和图片/视频同时发布（服务端 400）。

### 3.4 位置与自动定位

- 打开「发朋友圈」弹窗后自动请求一次系统定位（`navigator.geolocation`），
  把经纬度发给 `GET /api/geo/reverse?lat=&lng=`，服务端换成「杭州市 · 西湖区」这样的地点名后填入位置输入框。
  用户可以随时修改、清除，或点「重新定位」覆盖。
- 服务端 `geo.ts` 优先走高德 Web 服务（配置 `AMAP_KEY` 时，`formatted_address` 更接近道路/POI 名），
  失败或没配 key 时退回 BigDataCloud 公开反查接口；单次 4.5 秒超时，
  同一坐标（约 100 米缓存格）缓存 10 分钟；接口按用户限流 30 次/分钟。
- 只把地点文本写进 `moments.location`，**不保存经纬度**；反查失败时客户端退回
  `31.2304, 121.4737` 这样的坐标文本，并提示可以手动修改。
- 定位能力受浏览器安全上下文限制：`http://局域网IP` 下浏览器禁止定位，桌面版（`127.0.0.1`）
  和 HTTPS 地址可用；桌面版首次使用会弹 macOS 定位权限，拒绝后需要到
  「系统设置 → 隐私与安全性 → 定位服务」里重新允许（Info.plist 已声明用途）。
- 手动输入优先：用户开始输入或清除后，迟到的定位结果直接丢弃；只有用户主动点「重新定位」才覆盖。
  自动定位失败不会清空输入框，只显示一行提示，发布流程不受影响。

### 3.5 审核状态

`moments.status`：

- `published`：正常展示；
- `pending`：先审后发开启且动态带图片/视频时创建；作者和审核员可见，好友不可见；
- `rejected`：审核不通过；作者可见并显示原因，好友不可见。

### 3.6 评论与回复

- 评论最多 200 字，和点赞共用可见范围判断：能看见动态的人才能评论 / 回复。
- 点某条评论旁的「回复」（或点评论正文）打开输入框，输入框上方显示「回复 {名字} ×」，
  占位符变成「回复 {名字}：」；点 ×、按 `Esc` 或收起输入框都会清掉回复对象，打好的字保留。
- 发送时请求带 `replyToCommentId`；服务端校验该评论属于这条动态，否则 400「回复的评论不存在或已删除」。
- 展示为「A 回复 B：内容」，「回复」两个字用浅色；自己的名字显示「我」，例如「我 回复 苏晚：好呀」。
- 回复只有一层：所有回复按时间平铺，不做楼中楼嵌套；回复别人的回复就是再回复一条，同样平铺。
- 被回复的人会实时收到「{评论者} 回复了你的评论」提示；动态作者收到评论提醒的逻辑不变，
  两者同时命中时只提示「回复了你的评论」。
- `moment_comments.reply_to_comment_id` 记录被回复的评论，`reply_to_user_id` 记录被回复的人；
  被回复的评论被删除后回复保留，展示仍显示「回复 B」（名字来自 `reply_to_user_id`），
  被回复人注销账号后才退化成普通评论。
- 权限不变：评论作者可以删自己的评论，动态作者可以删自己动态下任何评论；删除评论不会级联删除回复。

## 4. 数据表

```sql
moments(id, author_id, content, location, created_at,
        visibility, is_public, status, link_url, link_title, link_description, link_site,
        review_reason, video_poster_id)
moment_media(id, moment_id, owner_id, kind, mime, size, width, height,
             duration_ms, poster_media_id, file_path, created_at)
moment_audience(moment_id, user_id)            -- include/exclude 名单快照
moment_comments(id, moment_id, author_id, content, created_at,
                reply_to_comment_id, reply_to_user_id)  -- 评论 / 直接回复
moment_groups(id, owner_id, name, created_at)  -- 好友分组
moment_group_members(group_id, user_id)
moment_settings(user_id, visibility, feed_scope, updated_at)  -- 三天可见、好友/广场默认页
moment_seen(user_id, seen_at)                  -- 打开朋友圈时间
moderation_items(...)                          -- 审核日志/待审核
app_settings(key, value, updated_at)           -- 先审后发开关等
```

外键全部 `ON DELETE CASCADE`：删动态/删账号时，点赞、评论、媒体行、可见名单一起清掉；
文件由接口层删除（`deleteMoment` 返回媒体列表，账号注销遍历 `listMomentMediaByOwner`）。

## 5. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/moments?scope=friends\|all&before=&beforeId=&limit=` | 好友动态流或全站广场，`(created_at,id)` 游标，`limit` 1–30 |
| `POST` | `/api/moments` | 发布；body 见下 |
| `GET` | `/api/moments/:id` | 单条（按可见范围/审核状态鉴权） |
| `DELETE` | `/api/moments/:id` | 作者删除 |
| `POST` | `/api/moments/:id/like` | 切换点赞 |
| `POST` | `/api/moments/:id/comments` | 评论 / 回复某条评论（body 可带 `replyToCommentId`） |
| `DELETE` | `/api/moments/:id/comments/:commentId` | 评论作者或动态作者删除 |
| `POST` | `/api/moments/media?width=&height=&kind=poster&duration=` | 上传图片/视频/封面 |
| `GET` | `/api/moments/media/:id/file` | 鉴权取媒体 |
| `DELETE` | `/api/moments/media/:id` | 删未发布媒体 |
| `POST` | `/api/moments/link-preview` | 链接卡片预览 |
| `GET` | `/api/geo/reverse?lat=&lng=` | 坐标反查地点名（登录 + 限流） |
| `POST` | `/api/moments/seen` | 打开朋友圈标记已读 |
| `GET/PATCH` | `/api/moments/settings` | 三天可见、默认信息流（`visibility` / `feedScope`，可只传一个） |
| `GET/POST` | `/api/moments/groups` | 分组列表 / 创建 |
| `PATCH/DELETE` | `/api/moments/groups/:id` | 修改 / 删除分组 |
| `GET` | `/api/moderation/queue` | 管理员：待审核 + 举报 |
| `POST` | `/api/moderation/moments/:id/approve` | 通过审核 |
| `POST` | `/api/moderation/moments/:id/reject` | 下架 |
| `POST` | `/api/moderation/reports/:id/resolve` | `remove` / `ignore` |
| `PATCH` | `/api/moderation/settings` | 先审后发开关 |
| `POST` | `/api/reports` | 举报动态/评论/用户/消息 |

发布 body：

```json
{
  "content": "文字",
  "location": "可选",
  "mediaIds": ["mimg_..."],
  "video": { "mediaId": "mimg_...", "posterId": "mimg_...", "duration": 12.3 },
  "linkUrl": "https://example.com/article",
  "visibility": "include",
  "audienceIds": ["u_..."],
  "isPublic": false
}
```

- `mediaIds` 和 `video` 互斥；`linkUrl` 与两者互斥；正文可为空但必须至少有一项内容。
- `visibility` 不是 `all` 时 `audienceIds` 必须是作者好友，最多 200 人。
- `isPublic: true` 时 `visibility` 必须是 `all`；公开动态会出现在所有注册用户的广场里。
- 服务端不信任客户端提供的 mime/size/时长：媒体记录以数据库为准，时长只做 0–65 秒的范围校验。

评论 / 回复 body：`{ "content": "…", "replyToCommentId": "mcmt_…" }`；`replyToCommentId` 可选，
必须是这条动态下的评论，响应里的 `comment.replyTo` 带被回复评论 id 和作者。

## 6. 未读数

- `moment_seen.seen_at` 记录用户上次打开朋友圈的时间。
- 未读数 = 好友的、`published` 的、按可见名单/时间范围我能看到的、`created_at > seen_at` 的动态数；
  不含自己的动态。打开朋友圈即上报已读。
- 审核中/被下架/不可见的动态不计入。

## 7. WebSocket

| 事件 | 接收方 | 说明 |
|---|---|---|
| `moment:new` | 作者 + 可见好友；公开动态额外推给所有注册用户 | 新动态（审核通过的也走这个） |
| `moment:updated` | 可见好友 | 点赞/评论变化 `{ moment, reason, actor, comment? }`；`moment.likedBy` 按接收者过滤（自己 + 共同好友，作者 / 管理员全量），评论的 `comment.replyTo` 用来提示被回复人 |
| `moment:deleted` | 删除前可见的人 | `{ momentId }` |
| `moment:moderated` | 作者 | 审核通过/下架，`{ moment, reason? }` |
| `moderation:updated` | 管理员 | 待审核/举报数量变化，客户端刷新角标与队列 |

广播范围由 `listMomentViewerIds(db, momentId)` 计算，与读取接口的可见规则一致；待审核动态只推给作者。
公开动态会推给所有注册用户，客户端按自己当前在「好友动态」还是「广场」过滤：好友流只收好友（和自己）的动态，
广场只收公开动态，不会串内容。

## 8. 客户端结构

- `App.tsx`：`view` 在聊天/朋友圈之间切换，聊天组件保持挂载以保留草稿；朋友圈列表、分页、设置、审核统计都在 App。
- `Sidebar.tsx`：底部「DISCOVER / 朋友圈」入口带新动态数量；管理员多一个「审核中心」入口。
- `MomentsView.tsx`：顶部「好友动态 / 全站广场」切换、好友封面或广场头图、动态流、空状态、加载更多、图片灯箱、设置/审核入口。
- `MomentCard.tsx`：图片网格/视频播放/链接卡片、点赞、评论与直接回复、举报、删除、审核状态、可见范围标签、媒体鉴权缓存。
- `MomentComposer.tsx`：图片/视频/链接三选一（媒体互斥）、位置（自动定位、手改、清除、重新定位）、
  可见范围（全部好友/公开到广场/部分/不给，支持分组一键选择）、发布进度、取消清理。
- `app/src/geolocation.ts`：安全上下文/定位能力检查、权限与超时错误映射、坐标反查调用和坐标兜底。
- `app/src/hooks/useMomentLocation.ts`：位置状态机（自动定位、手动输入优先、关闭弹窗/编辑后丢弃迟到结果）。
- `MomentSettingsModal.tsx`：浏览范围（好友/广场）、三天可见、好友分组 CRUD、管理员审核开关。
- `ModerationModal.tsx`：待审核列表（通过/下架）、举报列表（删除内容/忽略）、先审后发开关。
- `ContentReportModal.tsx`：举报原因 + 补充说明。
- `moments.css`：动态卡、视频、链接卡、可见范围面板、设置与审核中心、响应式。

## 9. 限制与上线前必须补

- 视频不转码、不做视频内容审核；跨浏览器只保证 MP4/MOV/WebM 的常见编码，40MB 以上视频整段下载后才能播放。
- 链接卡片依赖外网，抓取失败只显示域名；不解析正文，不做正文审核；SSRF 防护挡不住 DNS rebinding，生产应放到出口白名单代理里。
- 分组可见是发布时快照；没有“部分可见但不让他评论”等更细的规则。
- 评论回复只有一层，不做楼中楼 / 折叠回复列表；不支持只回复给某人看的私密回复，也不额外发提醒中心通知或 Web Push。
- 自动定位依赖第三方反查服务（或自备 `AMAP_KEY`）：外网不可用时只能填坐标文本，HTTP 局域网页面无法定位；
  正式上线建议换成自有/有授权的地理编码服务，并在隐私政策里说明坐标会发送给反查服务。
- 内容审核是演示实现（见 [MODERATION_SPEC.md](MODERATION_SPEC.md)），上线必须接有资质的审核服务、申诉流程和操作审计。
- 未发布媒体清理只在下次发布时触发，没有定时任务；大文件会占本地磁盘。
- 图片/视频存本地磁盘，生产要换对象存储 + CDN；视频建议 HLS 转码。
- 未做朋友圈权限分组持久化模板（每次发布手动选）、@提醒、消息中心。
- 广场是演示级全量广播：每条公开动态的 WebSocket 会发给所有注册用户，用户量大时要改成按在线/关注列表分页拉取；
  广场也没有推荐、热搜、搜索、举报后自动隐藏等运营能力。
- 公开动态的评论对所有注册用户开放，正式上线需要评论审核、限制陌生人评论、拉黑/隐私设置和更细的可见性。
- 点赞名单按查看者过滤（自己 + 共同好友，作者 / 管理员全量）：被隐藏的点赞不显示人数占位，
  也看不到「还有 N 人赞过」；评论列表本次没有做同样的共同好友过滤。

## 10. 测试

```bash
node --test server/test/moments.test.ts server/test/moments-pro.test.ts server/test/moment-comment-reply.test.ts
PORT=8899 DB_PATH="$PWD/.data/moments-test.db" node server/src/index.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8899 node scripts/test-moments.mjs
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8899 node scripts/test-moments-pro.mjs
```

评论回复单独用独立库跑（避免测试数据留在演示库）：

```bash
PORT=18900 DB_PATH="$PWD/.data/moment-reply-test.db" node server/src/index.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:18900 node scripts/test-moment-comment-reply.mjs
```

点赞共同好友可见单独用独立库跑：

```bash
node --test server/test/moment-like-visibility.test.ts
PORT=18933 DB_PATH="$PWD/.data/moment-like-e2e.db" node server/src/index.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:18933 node scripts/test-moment-like-visibility.mjs
```

服务端覆盖：好友可见性、未读数、图片/视频上传/鉴权、发布校验、点赞评论权限、WS 只推可见人、分页、
拉黑、注销级联；链接卡片 SSRF/元数据/缩略图/失败回退；部分可见与不给谁看；三天可见；分组 CRUD；
文字审核；先审后发通过/下架；举报忽略/删除动态/删除评论。
广场新增：公开动态对陌生人可见、非公开动态不出现在广场、陌生人点赞评论、公开媒体鉴权、
公开与部分可见互斥、`feedScope` 持久化、拉黑过滤、三天可见同时约束广场。
浏览器覆盖：审核开关、部分可见、审核队列与通过、三天可见、分组选择、敏感词提示、视频录制与发布、链接卡片、举报；
评论回复覆盖：回复按钮 / 回复标签、「回复 X：」占位符、取消回复与 `Esc`、发送后「A 回复 B：内容」、
被回复人（含非动态作者）实时提示、删除被回复评论后回复仍保留、回复的回复平铺、手机 390px；
新增 `/scripts/test-dnd-square.mjs` 覆盖好友/广场切换、公开动态、发布框默认公开，以及会话免打扰。
点赞共同好友可见另外覆盖：好友动态互看、非好友互不可见、作者 / 管理员全量、广场陌生人只看自己、
拉黑后隐藏、实时事件按接收者过滤、手机 390px 不横向溢出。
