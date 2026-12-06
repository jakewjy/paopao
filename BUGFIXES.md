# 泡泡 MVP · Bug 检测与修复记录

日期：2026-11-10  
范围：Node/SQLite/WebSocket 后端 + React 客户端 + 桌面/移动端 + WebRTC 通话

## 验证结果

- 后端集成测试：**30 / 30 通过**
- 类型检查：server / app 均通过
- 浏览器回归：登录、桌面聊天、移动端、已读回执、设置、添加好友、情侣解除/邀请/绑定、WebRTC 来电/接通/挂断、离线呼叫失败
- 浏览器 console / pageerror：无未处理异常；静音语音的 ASR 会返回预期的 422“没有听清”，不是崩溃

## 已修复

| # | 级别 | 症状 | 根因 | 修复 |
|---|---|---|---|---|
| 1 | 高 | 重新构建后浏览器可能一直用旧前端 | `app.js/app.css` 是固定文件名，却返回 `max-age=31536000, immutable` | 静态资源改为 `no-cache`；后续可换成带 hash 的文件名 |
| 2 | 高 | 呼叫后对方离线，自己卡在“正在呼叫”约 60 秒 | 服务端返回 `error`，客户端只弹 toast，没有结束通话状态 | 客户端把 `call:*` / `webrtc:*` 错误转成 `call:error`，立即结束 Overlay |
| 3 | 高 | 对方刚收到来电、还没返回 callId 时挂断，对方仍继续响铃 | 客户端 `endCall` 只在有 callId 时发事件 | 客户端总是发 `call:end`；服务端在 callId 为空时按“呼叫方唯一的 ringing 通话”兜底 |
| 4 | 高 | 账号注销后，对方仍残留一条不可用会话 | 只删除了“没有任何成员”的会话；一对一会话还剩一个成员 | 删除成员数 `< 2` 的会话，消息随外键级联清理 |
| 5 | 中 | 设置里点了“注销账号”，关闭再打开，确认框还在 | 弹窗状态只在打开时重置，且测试/用户可能看到旧状态 | 关闭和打开都重置确认状态；举报弹窗同样处理 |
| 6 | 中 | 本地有 token 但服务端不可用时，一直停在“正在连接” | 只处理了 401，没有错误界面 | 增加 BootErrorScreen：显示错误、重新连接、退出登录 |
| 7 | 中 | 对方新建会话并立即发消息，在线用户侧边栏不出现 | 客户端只更新已存在的会话 | 收到未知会话的消息时自动 `bootstrap` 刷新 |
| 8 | 中 | 解除绑定后可以立刻和同一人重新绑定，和产品规则不符 | 没有实现 7 天冷静期 | 服务端查询最近 unbound 记录，7 天内拒绝同一对用户重新绑定 |
| 9 | 中 | 发送方另一台设备收不到自己发的消息 | 服务端广播消息时排除了发送者 | 广播给所有成员；客户端按 id/clientMsgId 去重，避免当前窗口重复 |
| 10 | 中 | 快速双击“接听”可能申请两次摄像头/麦克风 | 没有接听中的互斥状态 | 增加 `acceptingRef`；通话结束/清理时复位 |
| 11 | 中 | 通话结束或用户取消后，权限弹窗才返回，摄像头可能仍亮 | `getUserMedia` 返回后没有再检查通话是否已结束 | 返回后检查 call 状态，失效则停止 tracks 并清空本地流 |
| 12 | 低 | 取消呼叫后，迟到的 `call:ringing` 可能把 Overlay 重新打开 | 事件处理只判断方向，没有判断当前状态 | 仅允许 `calling/ringing` 状态处理 ringing/accepted |
| 13 | 低 | 本地视频在 connecting 状态挂载时可能没有画面 | 元素挂载时 `srcObject` effect 没有因状态变化重跑 | effect 依赖加入 `call.status` |
| 14 | 低 | 发送消息后会话列表不按最新消息排序 | `message:ack` 和乐观发送只更新 lastMessage，没有重排 | 统一 `sortConversations` |
| 15 | 低 | 移动端空聊天页盖住会话列表 | `.chat.empty-chat { display:grid }` 覆盖了移动端隐藏规则 | 移动端同时隐藏 `.chat` 和 `.chat.empty-chat`，仅在 `chat-open` 时显示 |
| 16 | 低 | 视频通话按钮浮在顶部，不在底部 | 激活视频时移除了 `.call-stage`，控制栏失去 `flex:1` 推挤 | `.call-controls { margin-top:auto }` |
| 17 | 低 | `seq` 传入非法值可能写入 NaN | `markRead/getMessages` 只做 Number 转换 | 增加 `Number.isFinite` 校验与 clamp |
| 18 | 低 | 静态文件路径校验用的是字符串前缀，理论上可匹配 `dist-evil` | `startsWith(root)` | 改为 `candidate === root || startsWith(root + sep)` |
| 19 | 低 | `HEAD /` 返回 404 | 静态服务只接受 GET | 支持 HEAD，返回头部不返回 body |
| 20 | 中 | 修改纪念日后，“在一起第几天”不变 | 服务端用 `bound_at` 计算天数，没用 `anniversary` | 以纪念日为锚点计算；客户端同步更新聊天头部 |
| 21 | 中 | 拉黑后刷新页面，会话又出现；重新添加还可能拿到 null 会话 | 列表没有过滤黑名单；创建会话也没有拦截 | 列表过滤被拉黑对象；创建会话返回 403 |
| 22 | 中 | 拉黑情侣后，绑定关系还挂着但会话被隐藏 | 拉黑没有解除绑定 | 拉黑对象是当前伴侣时自动解绑并广播 |
| 23 | 中 | 一方绑定/解绑，另一方要刷新才看到系统消息 | 只广播了 couple 状态，没有广播系统消息 | 绑定/解绑后广播 system message |
| 24 | 中 | 中文输入法按 Enter 选词时，消息被提前发送 | 没有判断 IME composition | 检查 `nativeEvent.isComposing` |
| 25 | 低 | 平板宽度（920–1179）打开情侣抽屉没有关闭按钮 | 关闭按钮用了 `mobile-only` | 去掉 `mobile-only`，抽屉内始终显示 |
| 26 | 低 | 上一通电话静音/关摄像头，下一通来电继承旧状态 | 新来电没有重置状态 | 来电/接听时重置 mute/camera |
| 27 | 低 | 对方发来消息后“正在输入”还停留几秒 | 消息到达没有清 typing | `message:new` 时清空该会话 typing |

## 新增回归测试

`server/test/api.test.ts` 新增/覆盖：

- 7 天重新绑定冷静期
- 静态资源 `no-cache`、HEAD、路径穿越回退
- 发送方 WebSocket 回声 + 客户端去重前提
- 无 callId 挂断
- 双向拉黑后发送 403
- 账号注销后对方会话消失

浏览器脚本：

- `scripts/test-read.mjs`：双窗口已读回执、关闭回执、普通模式不显示、消息不重复
- `scripts/test-call.mjs`：来电、接听、接通、挂断
- `scripts/test-call-offline.mjs`：对方离线时 Overlay 必须关闭
- `scripts/test-bind.mjs`：解除绑定、邀请码、重新绑定
- `scripts/test-bugs.mjs`：设置确认框重置、bootstrap 失败恢复、新会话实时出现

## 正常模式 / 情侣模式复测补充

| 症状 | 根因 | 修复 |
|---|---|---|
| 自己的消息气泡旁没有头像，和微信单聊不一致 | `MessageBubble` 只给 `!own` 渲染头像 | 双方都显示头像；自己的头像取当前用户，设置头像后立即生效 |
| 已绑定他人时，普通好友聊天菜单还写“绑定情侣” | 菜单只判断当前会话是否情侣会话 | 改为“情侣空间”，由右侧面板解释已绑定/可绑定状态 |
| 在设置里先改昵称/签名，再上传头像，输入内容被重置 | `SettingsModal` 的表单同步 effect 依赖 `me.name/me.bio` | 只在弹窗打开时初始化表单，头像更新不再覆盖未保存输入 |
| 关闭设置弹窗再打开，上传/保存的 loading 状态可能残留 | busy 状态只在部分路径复位 | 打开/关闭时统一复位 avatarBusy/profileBusy |
| 情侣头像/昵称更新后，对方要刷新才看到 | 只更新了自己的 `me`，没有广播资料变更 | 新增 `PATCH /api/me`、`POST /api/me/avatar`，并通过 `user:updated` 广播给会话对端和群成员 |

复测覆盖：

- 情侣单聊：发文本 → 对方点开 → “已读”；发图片 → 对方收到并可查看；主题切换同步到对方
- 正常单聊：发文本/图片 → 不渲染已读/未读；`data-theme` 保持 plain
- 音视频按钮：单聊/情侣显示，群聊隐藏
- 头像/昵称/签名：上传后自己侧栏、消息头像、对方侧栏与群成员同步更新

## 泡泡版本补充（本轮检测）

| 症状 | 根因 | 修复 |
|---|---|---|
| `pnpm build` 失败，应用无法重新构建 | 贴纸/文件功能只合入了一半：`StickerArt` 缺失、`ChatView` 缺少 `onSendSticker`、贴纸 CSS 未落盘 | 补齐 `StickerArt`/`sticker.css`，接通 ChatView 的贴纸 props、消息渲染和选择器；构建、typecheck 恢复 |
| 点「发送文件」没有反应/失败 | 前端已有文件卡片和上传代码，服务端没有 file 消息类型和文件上传分支 | 服务端支持 `file` 消息、文件上传（安全扩展名白名单、文件名、下载），并补集成测试 |
| 手机输入框被挤成两行、按钮把输入区压没 | 底栏 7 个图标在 390px 下发挤，placeholder 换行 | 移动端隐藏文件/表情包次要入口，保留语音输入，压缩图标和间距，输入框恢复单行可读 |
| 不到 1 秒的语音发送失败 | 客户端把真实时长原样上报，服务端要求 >=1 秒 | 客户端短录音至少按 1 秒上报；录音太短仍给明确提示 |
| 注册页默认还是林一手机号，点注册直接 409 | 注册模式沿用了演示账号的手机号 | 切到注册时清空演示手机号；注册必须填写昵称 |
| 群成员上限 50 人不够同学测试 | 服务端/UI 都硬编码 50 | 统一提高到 200 人 |
| 照片上限偏小、显示偏小 | 图片 8MB、头像 5MB，气泡 230px | 聊天图片 20MB、头像 10MB；气泡放大到 300px（手机 260px） |
| iPhone 的 HEIC 照片在安卓/Chrome 看不到 | 浏览器上传 HEIC，接收端无法解码 | 客户端检测 HEIC/HEIF 和大图，转成 JPEG 再上传 |

验证：

- `tsc -p server` / `tsc -p app`：通过
- 后端集成测试：30 / 30
- 浏览器实测：注册、群邀请码加入、文字、贴纸、文件下载、语音、视频通话、移动端布局

## 表情包与表情工坊（2026-11-10 补充）

| 症状 | 根因 | 修复 |
|---|---|---|
| 内置表情消息气泡空白，表情不显示 | `.chat-sticker` 用 `width:min(var(--s-size),100%)`，在 shrink-to-fit 气泡内被算成 0 | 改回 `width:var(--s-size)` + `aspect-ratio:1` + `max-width:100%`，132×132 正常渲染 |
| 表情工坊里找不到「文案」输入框 | 表单顺序把最重要的文案放在最后，落在弹窗折叠线以下 | 把文案（含角落星光开关）移到「表情」选择之前，打开弹窗即可见 |
| 自定义表情在消息里/「我的」里空白或 403 | 表情图片接口需要 Bearer token，裸 `<img src="/api/stickers/...">` 不带鉴权头 | 统一 `fetchStickerBlob` → `URL.createObjectURL`，模块级缓存 + 失败重试；面板与消息共用同一套鉴权策略 |
| 对方看不到自己发的自定义表情 | 文件接口只允许表情主人读取 | `canViewSticker` 增加「该表情已发送进请求者所在会话」分支，并用对方账号做浏览器回归 |
| 上传超过 2MB 的表情只拿到网络错误 | 复用 `readRawBody`，超限时 `req.destroy()`，JSON 错误来不及返回 | 新增 `readLimitedBody`：超限先排空请求体再返回可读 413，其余上传路径不变 |
| 内置表情包只有 1 套/几个固定 emoji，用户想自己创作 | 早期演示版只有 12 个 emoji、没有自定义表情 | 新增 5 套 × 16 张内置表情、298 个分类 emoji、最近使用、表情工坊（卡片/照片）与「我的表情」管理 |

验证：

- `pnpm build`（server + app typecheck）通过
- `pnpm test`：30 / 30 通过（含自定义表情上传/鉴权/可见性/删除/上限/账号注销清理）
- `scripts/test-stickers.mjs`：桌面 + 移动端 + 对方账号全链路通过，截图见 `shots/stickers-*.png`

## 在线表情搜索（2026-11-10 补充）

| 症状 | 根因 | 修复 |
|---|---|---|
| 用户反馈内置表情包内容单一，只能发固定 5 套 | 演示版没有联网表情来源 | 表情面板新增「搜索」tab：热门推荐 + 关键词搜索 + 最近搜索；点结果直接导入并发送 |
| 搜索结果缩略图大部分空白/404 | 服务端把原图当缩略图代理，限制 512KB，很多表情原图 1–8MB | Doutula 图片改用其 OSS 在线缩放到 240px JPEG（24 张总计约 0.4MB）+ 服务端内存缓存；失败回退原图；客户端增加加载 shimmer |
| 浏览器直连第三方图片 CDN 时全部加载失败（环境无直连外网） | `<img src>` 直接指向第三方站点，浏览器网络策略/防火墙不可控 | 缩略图统一走同源 `/api/sticker-search/thumb/:id` 服务端代理 |
| 搜到的图片无法发送/对方看不到 | 搜索结果是外链，没有进入现有鉴权与消息链路 | 点选时服务端下载原图（≤5MB、魔数校验）并落库为本账号自定义表情，再走 `{kind:"custom", stickerId}` 消息与 `/api/stickers/:id/file` 鉴权 |
| 搜索接口可能被刷、被用来抓取任意 URL | 没有限流/关键词校验，导入接口若接受任意 URL 会有 SSRF | 搜索 20 次/分钟、导入 20 次/5 分钟；关键词长度/敏感词校验；只接受服务端返回的不透明结果 id，下载前拒绝内网/回环地址 |

验证：

- `pnpm test`：34 / 34 通过（新增搜索鉴权、敏感词、缩略图代理、导入、对方读取、无效结果）
- `scripts/test-sticker-search.mjs`：桌面 + 移动端 + 对方账号全链路通过，产物 `shots/stickers-11-search.png` ~ `shots/stickers-15-search-mobile.png`
- 网络依赖：服务端可访问 doutula.com / cn.bing.com；`STICKER_SEARCH_PROVIDER=none` 可关闭

## 密码设置复检（2026-11-10 补充）

| 症状 | 根因 | 修复 |
|---|---|---|
| 在「账号与设置 → 登录密码」里输错一次当前密码后，再输入正确的当前密码也提示「登录已失效，请重新登录」，密码始终改不成 | 前端 `request()` 把**所有** 401 都当成登录态过期并 `clearToken()`；而 `/api/auth/password` 的 401 表示「当前密码不正确」，第一次输错就把本地 token 清掉了，第二次请求变成未登录 | `request()` 新增 `keepSessionOn401` 选项；登录、注册、修改密码这些凭据校验接口在 401 时保留 token，只把错误提示交给表单。真正过期的 token 仍由 `bootstrap` 等普通接口的 401 清理 |
| 给演示账号设过密码后，再点它的「一键进入」会提示已设密码；切到注册页时手机号仍是演示号，提交直接 409 | 演示卡把手机号写进表单；切换到注册模式只清了密码/验证码，没有清演示手机号 | 切到注册页时，如果手机号仍等于某个演示账号，自动清空，让用户输入自己的手机号 |

验证：

- `node --test server/test/*.test.ts`：65 / 65 通过
- `tsc -p server/tsconfig.json --noEmit`、`tsc -p app/tsconfig.json --noEmit`：通过
- 新增 `scripts/test-password-settings.mjs`：注册 → 输错当前密码（401）→ token 仍在 → 用正确当前密码重试成功 → 新密码可登录、旧密码失效，全部通过
- 桌面版 `release/泡泡.app` 已重新构建并打包；打包版用同一套流程回归通过（错误当前密码提示、token 保留、重试成功）
- 截图：`shots/recheck-password.png`、`shots/password-electron-packaged.png`

## 音视频通话接通提速（2026-11-10 补充）

| 症状 | 根因 | 修复 |
|---|---|---|
| 对方点接听后还要等两三秒才「通话中」，视频尤其慢 | 呼叫方要等 `call:accepted` 才开始 `getUserMedia`，然后才 `createOffer`；被叫也要先开设备再发 `accept`。两边摄像头/麦克风启动、SDP 协商完全串行 | 呼叫方按下按钮就并行申请设备；收到 `call:ringing` 后利用振铃时间预生成 offer 并提前送到被叫；被叫点接听后只等自己的设备，媒体就绪立即 answer |
| 群通话发起后成员要等几秒才响铃 | 发起人先 `await getMedia`，再发 `gcall:invite`；摄像头越慢，别人响铃越晚 | 先发邀请、再并行打开设备；成员设备慢时在 answer 前等待本地 track，避免提前回一个没有音视频的 SDP |
| 拒接后被叫方已经提示「对方拒绝了通话」，界面又变成「通话不存在」 | 呼叫方提前发出的 ICE 在通话删除后才到服务端，服务端回 404，客户端把它当成新的通话错误 | 服务端对已结束通话的迟到 `webrtc:*` 静默丢弃；客户端终态下忽略迟到的 `call:error` |

验证（本机假摄像头 + 人为给每次 `getUserMedia` 加 1.2 秒延迟，模拟真实设备启动）：

- 1:1 视频接通：约 **3.30s → 1.79s**
- 1:1 语音接通：约 **3.31s → 1.79s**
- 群视频：给发起人加 2.5 秒设备延迟、成员立即接听，成员 **42ms** 收到来电；三方音视频均正常
- `scripts/test-call.mjs`：35 / 35 通过
- `scripts/test-group-call.mjs`：12 / 12 通过
- `node --test server/test/*.test.ts`：93 / 93 通过（新增“拒接后迟到 ICE 不再报 404”）

## 文件在线预览（2026-11-10 补充）

| 症状 | 根因 | 修复 |
|---|---|---|
| 聊天里收到 PDF、Word、视频等文件只能下载，想先看一眼也要先存到本地再找应用打开 | 文件消息只做了下载：卡片上没有打开入口，`GET /api/media/:id` 对文件消息还返回 `attachment`，直接点链接只会触发下载 | 点卡片主体打开全屏预览：PDF 用 Chromium 内置阅读器（`navigator.pdfViewerEnabled` 检测，不支持时降级为下载提示），图片 / 视频 / 音频用原生标签，TXT / Markdown / JSON / 代码等文本只读展示（UTF-8 优先、GB18030 回退，超过 1MB 截断提示）；Office 与压缩包不解析，给出说明和下载按钮。预览层自带焦点圈定、Esc 关闭、移动端全屏与安全区适配 |
| 关闭预览后控制台偶发 `net::ERR_FILE_NOT_FOUND` | PDF 阅读器和音视频元素在 iframe / 标签卸载后还会补发一次 blob 请求，关闭时立即 `URL.revokeObjectURL` 让迟到请求变成 404 | 关闭后延迟 15 秒回收 blob URL，迟到请求能拿到内容，内存也不会长期占用；服务端接口与消息格式零改动 |

验证：

- `pnpm build`（`scripts/build.mjs` + server/app `tsc --noEmit`）：通过
- `node --test server/test/*.test.ts`：97 / 97 通过（服务端零改动，确认不回归）
- 新增 `scripts/test-file-preview.mjs`：双账号发送 PDF / TXT / WAV / MP4 / XLSX / PNG，验证
  PDF 内置阅读器与 `blob:` 地址、文本原样展示、音视频播放器、图片自然尺寸、Office 降级说明、
  预览内下载字节一致、卡片下载不打开预览、Esc 关闭、移动端 390px 无横向溢出，全部通过
- 截图：`shots/69-file-preview-pdf.png`、`69-file-preview-text.png`、`69-file-preview-video.png`、
  `69-file-preview-fallback.png`、`69-file-preview-image.png`、`69-file-preview-cards.png`、
  `69-file-preview-mobile.png`
- 桌面版 `release/泡泡.app` 重新构建并打包，Electron 内置 PDF 阅读器回归通过

## 通话共享 / 挂断二次修复（2026-11-10 晚）

用户反馈：视频通话里找不到共享屏幕入口；挂断后另一端还显示在接听/通话中。

| 级别 | 症状 | 根因 | 修复 |
|---|---|---|---|
| 高 | 已经上线的功能，部分用户（尤其手机）看不到；共享屏幕「消失」 | `app.js`/`app.css` 是固定文件名，浏览器/边缘缓存可能一直复用旧 bundle；页面长期挂后台不刷新时也不会换代码 | 构建生成版本号：`index.html` 里资源带 `?v=<buildId>`，HTML 改为 `no-store`；新增 `/api/version` + 客户端版本检查，发现页面不是最新构建时显示「发现新版本 · 立即刷新」 |
| 高 | 一台设备上挂断，同一账号的另一个标签页/另一台设备还显示通话中或继续响铃 | `call:ended` / `call:rejected` 只回给发起操作的那条连接；接听也只在接听设备上更新 | 服务端新增 `sendToUserExcept`：`call:accepted` / `call:rejected` / `call:ended` 同步到双方所有设备（跳过发起操作的那条连接），客户端按 `callId` 收起其它设备上的来电/通话界面 |
| 中 | 群通话在一台设备上退出，另一台设备还停在群通话界面 | `gcall:left` 只发给当前连接 | 改为发给该用户的全部连接，客户端新增 `gcall:left` 处理 |
| 中 | 视频通话还没接通时完全看不到共享入口，用户以为功能被删了 | 共享按钮只在 `active` 时渲染 | 视频通话全程显示共享按钮：未接通/浏览器不支持时禁用，并用 title/aria 说明「接通后才能共享屏幕」「当前浏览器不支持共享屏幕」 |

回归测试：

- `server/test/api.test.ts` · `call accept/hangup reach the other devices of both users`：同一账号两台设备 + 对方两台设备，接听/挂断事件全部送达；`/api/version` 返回 200。
- `dsh-scratchpad/verify-call-fixes.mjs`（Playwright）：视频通话共享按钮可用 → 真实抓屏共享 → 对方看到横幅 → 停止共享 → 挂断双方关闭；同账号两个标签页挂断联动；版本不一致时出现刷新提示。

## 通话接通慢 / 一直「正在接通」（2026-11-10 晚）

现场：从 paopao0515.com 拨打视频/语音，界面长时间停在「正在接通」（截图 20:20:32，通话已接听 11 秒仍未连通），最终用户关闭页面，记录为 `interrupted`。

排查：

- 本机同 Wi-Fi / 本机回环下接通只要 **388ms**（Playwright 打点：getUserMedia 350ms → PC 建连 388ms），客户端信令没有 bug；
- 但当前网络是**对称 NAT**：同一个 UDP socket 访问 `stun.miwifi.com` / `stun.l.google.com` / `stun.cloudflare.com`，映射出的公网端口分别是 `3473` / `17314` / `56134`（按目的地址分配端口），且 `stun.qq.com:3478` 超时；
- 项目原先只配 STUN、没有 TURN。对称 NAT / CGNAT / 手机热点下 P2P 打洞必然失败，所以会永远卡在「正在接通」。

修复：

| 改动 | 说明 |
|---|---|
| 新增 `server/src/rtc.ts` + `GET /api/rtc-config` | 服务端下发 STUN/TURN 配置；支持 Cloudflare TURN 短期凭证（`CLOUDFLARE_TURN_KEY_ID` + `CLOUDFLARE_TURN_API_TOKEN`）或任意静态 TURN（`TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL`），也支持根目录 `rtc.config.json`，改完不用重启 |
| 客户端 `app/src/rtc.ts` | 登录后预取、建连时使用最新 iceServers，10 分钟刷新；拉不到就用公共 STUN 兜底 |
| 替换 ICE 配置 | 去掉经常超时的 `stun.qq.com`，改用 Cloudflare / Google / miwifi STUN，并开启 `iceCandidatePoolSize: 4` 预收集候选 |
| ICE restart | 通话中网络断开（`connectionState/iceConnectionState = failed`）时主叫自动重协商一次，切换 Wi-Fi/流量后有机会自愈 |
| 接通看门狗 | 8 秒提示「网络连接较慢…」，30 秒仍连不上就发 `call:end` 并提示「网络无法接通，请切换 Wi-Fi/移动网络后重试」，不再无限等待 |

测试：

- `server/test/api.test.ts` · `rtc config requires login and always returns usable ice servers`；
- 静态 TURN 配置下浏览器 `RTCPeerConnection.getConfiguration().iceServers` 确认带 `turn:`；
- 强制 `iceTransportPolicy=relay` 且 TURN 不可达：8 秒出现提示、30 秒通话结束（验证看门狗）；
- 无效 Cloudflare 凭证：接口 1.35 秒内回退到 STUN，`relay: false`，不影响聊天。

> 真正的跨网络接通还需要在 `rtc.config.json` 里填一个可用的 TURN（推荐 Cloudflare TURN 免费额度）。没有 TURN 时，代码只能保证「同网络能连、跨网络明确失败而不是假装在连」。

## 接通速度优化：协商与媒体解耦（2026-11-10 晚）

问题：接听后要等摄像头/麦克风启动、再生成/处理 SDP，局域网实测「正在接通」持续 0.8–2s；设备越慢越明显。

根因：`prepareOffer` 先 `await getUserMedia` 再 `createOffer`；被叫 `acceptCall` / `applyRemoteOffer` 也要先等媒体，才 `setRemoteDescription` / `createAnswer`。媒体启动（300–500ms，手机更久）完全串在接通关键路径上。

修复（`app/src/hooks/useCall.ts`）：

| 改动 | 效果 |
|---|---|
| 建连时就 `addTransceiver("audio"/"video", { direction: "sendrecv" })`，SDP/ICE 立即开始 | PeerConnection 在呼叫方 49ms、被叫 28ms 就绪，不再等设备 |
| 主叫拿到 ringing 立刻发 offer，媒体就绪后 `replaceTrack` 挂到同一条 sender | offer 不再被 `getUserMedia` 阻塞 |
| 被叫点接听立刻回 `call:accept`、setRemote、answer，媒体后台启动 | answer 不再等设备；实测 accept→connected 259ms |
| `ontrack` 自己合成音频+视频同一路远程流 | `replaceTrack` 没有 msid，避免后到的轨覆盖先到的轨 |
| 媒体失败统一 `call:end` + 结束 | 不会留下对方一直「正在接通」 |

实测（Playwright，注入 1.5s 的 getUserMedia 延迟模拟慢设备）：

- 优化前：接听到 active ≈ 1.9s；
- 优化后：**接听到 active 113ms**，媒体 1813ms 就绪后出画面；
- 正常设备：被叫 accept→connected 259ms，主叫检测到 active ≈ 300–400ms；
- 回归：共享屏幕 35/35、通话 UI 10/10、语音通话双向音频轨（receiver.muted=false）全部通过。

## 图片发送提速（2026-11-10 晚）

问题：发照片/截图要等很久，尤其是手机原图和截图；发送方还要等自己的图重新下载一遍才看到气泡。

排查（本地实测）：

| 输入 | 原大小 | 旧逻辑上传 | 问题 |
|---|---|---|---|
| 手机照片 4032×3024 | 4.37MB | 1.06MB（2560/0.86） | 还想再压；手机上行要好几秒 |
| 手机截图 1170×2532（带照片） | 2.91MB | **2.91MB 原样** | 不满足「JPEG / >3200px」，PNG 截图直接原图上传 |
| 发送方气泡 | — | 上传完再 `GET /api/media/:id` 下载整图 | 白白多一次往返 + 一份流量 |

修复：

| 改动 | 说明 |
|---|---|
| `app/src/image.ts` 重写压缩策略 | 最长边：照片 2048、截图 2560；JPEG 0.82 / WebP 0.85 起步；超过 **700KB** 自动降到 1600/1280；大 PNG/WebP 转 WebP（保留透明、文字不糊）；GIF 原样保留；≤600KB 小图直传 |
| 解码/编码 | `createImageBitmap`（EXIF 方向、非主线程解码）+ canvas；最多三次降档，取第一个 ≤700KB 的结果 |
| 本地图片缓存 `app/src/mediaCache.ts` | 发送方上传后直接缓存 object URL，气泡立刻显示、**0 次 /api/media 请求**；收到的图也缓存，滚动/重挂载不重复下载；最多 80 张 / 96MB |
| 媒体响应缓存 | `/api/media/:id` 改为 `private, max-age=31536000, immutable`（内容永不改变） |
| 批量发送 | 仍最多 3 个并行上传，但**按选择顺序逐张落到聊天**，不用等最慢的一张 |

实测（同一条链路）：

- 4.37MB 手机照片 → **563KB** JPEG 2048×1536（约 1/7.8）；
- 2.91MB 截图 → **188KB** WebP 1170×2532 原生分辨率（约 1/15.5）；
- 发送方点发送到气泡出现：本地 40ms 左右，且不再下载自己发的图；
- 接收方每张图只请求一次，2048×1536 / 1170×2532 正常显示；
- 3.2MB 大 JPEG 在 `test-photo-drag` 里压到 389KB（0.122）；
- GIF 保持 `image/gif` 原样，小图（182KB JPEG）不重压；
- 回归：服务端 106/106、图片拖拽/粘贴/批量发送脚本通过。

## 手机浏览器登录体验（2026-11-10 晚）

问题：手机上打开登录页「很费劲」——要滚、要缩放、演示账号藏在第二屏、每次都重输手机号。

排查（390×844，改动前）：

- 页面总高 **1205px**：品牌区占 291px，表单从 504px 开始，演示账号列表在 **818px**（第二屏）；
- `input` 字号 **15px**，iOS Safari 聚焦时会自动放大整个页面；
- 手机号不记忆，token 7 天过期；
- 快捷演示入口在完整列表里，手机上很难第一时间看到。

修复：

| 改动 | 说明 |
|---|---|
| 手机端品牌区压缩 | 隐藏营销文案，只留品牌一行；卡片从 291px 提到约 60px，390×844 页面不再需要滚动 |
| 演示账号卡片前置 | 手机登录页把「林一 / 苏晚 / 陈默 / 泡泡审核」账号卡片整体移到表单上方（216–484px），**首屏点一下就进入**；桌面仍保留在表单下方 |
| 输入框 16px | 避免 iOS 聚焦自动放大 |
| 键盘与自动填充 | 手机号 `inputMode=tel` + `enterKeyHint=next`，密码/验证码 `enterKeyHint=go`，补 `name` / `autocomplete` / `autoCapitalize=off` / `spellCheck=false` |
| 记住上次手机号 | 成功/失败提交都会存 `paopao_last_phone`，下次打开只补密码 |
| 登录态 7 天 → 30 天 | 减少重复登录 |
| 横向溢出 | 卡片 `min-width: 0`、演示卡片自适应；320/375/390/430 宽均无横向滚动 |
| 首屏资源 | 打开代码分割：`jszip + docx-preview` 只在文件预览时加载；入口 JS 812KB → 576KB（+36KB 公共 chunk），docx chunk 181KB 延后；版本化资源支持 `immutable` 长缓存 |

验证：

- 移动端检查：首屏演示卡片、一键进入、16px、无横向滚动、桌面布局不变、手机号回填；
- `scripts/test-password-settings.mjs`、`scripts/test-forgot-password.mjs` 全部通过；
- 320×568 上提交按钮底部 583px（稍滚即可），375×667 与 390×844 首屏完整；公网无审核员卡片时更短。

## 多设备识别与适配（2026-11-11）

问题：界面只按宽度做了两档断点，设备本身没有识别，导致一类「换台设备就难用」的问题：

- 手机横屏时 100dvh 不会跟着软键盘变矮，输入框可能被键盘挡在屏幕外；
- 刘海屏横屏时只避让了顶部，左右两边的聊天头、消息和输入框会被刘海压住；
- iPad 竖屏单栏时，会话列表被拉成 700 多像素宽，一行预览很长；
- iOS 上 12–15px 的搜索框、备注输入框一聚焦就自动放大整个页面；
- 桌面窗口从 1440 拖到 800 后进入单栏，但当前会话被弹回列表；
- iPhone 15 Pro Max 横屏 932×430 会被当成双栏，聊天区只剩约 600px；
- 触屏上按钮保留 hover 态、点击有蓝色高亮、搜索框还显示 `⌘K`；
- 设置里看不到当前是什么设备，排查问题只能让用户截图。

修复：

| 改动 | 说明 |
|---|---|
| 设备识别层 | 新增 `shared/device.ts`（纯计算）+ `app/src/device.ts`（浏览器环境、软键盘、安全区、订阅），识别手机/平板/桌面、系统、浏览器/微信/Electron/独立窗口、触屏/鼠标、横竖屏、低端机 |
| 统一数据出口 | 结果写到 `<html data-device data-platform data-input data-runtime data-viewport data-orientation data-two-pane data-keyboard data-perf ...>`；组件用 `useDevice()` 读同一份快照，删掉 App 的 `innerWidth >= 920`、⌘B 的 `matchMedia` 和 ChatView 的 520px 监听 |
| 软键盘避让 | 记录无键盘高度基线，`visualViewport` 变矮 ≥120px 标记键盘弹出；`--app-height` 驱动 app-shell / 聊天页高度，取消底部安全区留白；ChatView 原本在底部时贴回最新消息 |
| 安全区 | 手机横屏补 `env(safe-area-inset-left/right)`（侧栏、聊天头、消息区、输入框），侧栏列表补底部安全区 |
| 手机横屏 | 高度 ≤520 且宽度 ≤1100 强制单栏：隐藏品牌头、压扁聊天头、登录页收起品牌区，弹窗限制在可视高度内 |
| 平板 | 768–919 单栏时列表左右留 9vw（最多 96px）居中，消息气泡最大 620px |
| 触屏 | 去点击高亮、`touch-action: manipulation`、聊天头按钮最小 38px、隐藏 ⌘K 与 Enter/Shift 提示（含 932px 横屏）、iOS 输入框 16px、触屏 hover 位移动效收回 |
| 窄屏聊天头 | ≤380px 收起群聊/情侣/免打扰 chip（副标题里已有），320px 下名字不再盖住通话按钮 |
| 跨断点保持会话 | 视口跨过 920 时，变窄继续停在当前聊天，拉宽恢复双栏；⌘B 只在双栏可用 |
| 低端机 | 触屏且内存 ≤3GB 或 ≤2 核时 `data-perf="low"`，关掉毛玻璃和部分阴影 |
| 设置页 | 新增「本机设备」「屏幕与布局」两行，显示设备/系统/视口/DPR/横竖屏/单双栏/运行方式，可复制含 UA 的完整诊断信息 |
| 首屏 meta | `color-scheme`、`format-detection telephone=no`（聊天里的手机号不再变成电话链接）、添加到主屏幕相关 meta |

验证：

- `node --test server/test/device.test.ts`：**14 / 14 通过**（iPhone/iPad/iPadOS 伪装 Mac、Android 手机与平板、Pro Max 横屏保持单栏、窄桌面窗口改单栏、矮窗口仍双栏、软键盘、Electron/微信/独立窗口、低端机、安全区、文案）；
- `pnpm build` 的 server / app 类型检查均通过；
- `scripts/test-device.mjs`：10 种设备 + 拖窗口 1440→800→1200 + 模拟 iOS 软键盘 844→524→844，**全部通过**，无 console/pageerror；
- 实测 iPad 768 列表内容宽 638px（居中），iPhone 390 与 Android 360 登录/列表/聊天均无横向溢出；
- 模拟键盘：app-shell 844 → 524，聊天页 844 → 524，输入框底部 524，收键盘后恢复 844；
- 产出截图：`shots/device-{desktop-1440,laptop-1024,narrow-800,ipad-768,ipad-land-1024,iphone-390,iphone-se-320,iphone-land-844,iphone-promax-land-932,android-360}-{login,list,chat,settings}.png`、`shots/device-iphone-keyboard.png`。

## 管理员客服能力：用户管理 + 会话失效（2026-11-11）

用户遇到问题（忘记密码、昵称/签名需要修改）时，管理员要能直接处理，而不是只靠服务器脚本。

新增：

| 能力 | 说明 |
|---|---|
| 用户搜索 | 审核中心 →「用户管理」：完整手机号精确搜索 / 昵称模糊搜索；空查询给最近注册 20 人；只对 `is_admin` 开放 |
| 重置密码 | 生成 `paopao-` 开头的 12 位随机临时密码，只显示一次，带复制按钮；也可传指定密码（仍走 6-32 位校验） |
| 强制下线 | 用户 `session_epoch + 1`：旧 token 全部 401，并立即 `close` 该用户所有 WebSocket；新密码登录后签发新 epoch |
| 编辑资料 | 改昵称（1-20 字）和签名（≤60 字），复用 `updateUserProfile` + `user:updated` 广播 |
| 权限边界 | 管理员账号不能通过该入口重置密码/改资料（返回 403，改用 `scripts/create-admin.mjs`）；演示账号操作前额外提示 |

接口：`GET /api/admin/users?q=`、`POST /api/admin/users/:id/reset-password`、
`PATCH /api/admin/users/:id/profile`，全部 `requireAdmin`，操作写服务器日志。

测试（`server/test/api.test.ts`）：

- 普通用户访问 403；
- 管理员搜索到目标、改昵称/签名生效；
- 重置密码后旧 token 401、旧密码 401、新临时密码登录 200、验证码登录 403；
- 管理员账号重置 403、弱密码 400。

前端：审核中心新增「用户管理」标签页，桌面/手机均验证；密码结果用绿色卡片展示，手机输入框保持 16px 防 iOS 放大。

## 管理员可视化 + 更多权限（2026-11-11）

在审核中心里补齐「看得见的数据」和「客服处置手段」：

| 改动 | 说明 |
|---|---|
| 用户统计可视化 | 30 天加入趋势 SVG 面积图（日期轴、峰值、悬浮数值）、KPI 卡、周环比、账号构成环形图、活跃 7 天/消息 7 天；不引第三方图表库 |
| 新增统计字段 | `yesterday`、`previous7Days`、`activeUsers7d`、`messages7d`、`passwordless`、`peakDay`，`daily` 从 14 天扩到 30 天 |
| 封禁 / 解封 | `users.disabled_at / disabled_reason`；封禁/解封都会 `session_epoch + 1`，封禁时踢掉在线连接；登录、HTTP、WebSocket 都检查禁用状态 |
| 强制解除情侣 | 复用 `unbind()` + 双方 couple 广播 + 系统消息 |
| 清除心情 | 复用 `clearUserMood()` + `broadcastMoodUpdated` |
| 公告权限漏洞 | `POST /api/announcements` 以前只靠前端 `me.isAdmin` 隐藏入口，服务端没校验；现在非管理员直接 403 |

测试：服务端 139/139；新增封禁/解封（旧 token 401、登录 403、解封后可登录）、管理员封禁 403、强制解绑、清除心情、普通用户发公告 403；桌面 + 手机 390px 可视化布局无横向溢出。

## 自建表情包与表情设置（2026-11-11）

用户此前只能通过表情工坊一张一张地创建单个表情，不能把自己的整套图片做成表情包，也没有类似微信的表情面板偏好。新增：

| 能力 | 说明 |
|---|---|
| 我的表情管理 | 表情面板右上角齿轮进入「我的表情」，集中管理表情包和单个表情 |
| 新建表情包 | 相册多选（最多 20 张/次），自动居中裁成 512×512 静态 PNG，填名字即建包；点任意一张选封面 |
| 表情包详情 | 改名、换封面、继续添加表情、批量移出表情包、删除表情包（连带包内表情和文件） |
| 批量整理 | 单张表情可批量加入任意自建包，也可批量删除；封面表情被删除后自动回退到下一张 |
| 排序 | 左右箭头调整自建表情包在聊天面板里的顺序，保存到服务端 |
| 表情设置 | 显示最近使用、发送后收起面板、我的表情包排在官方包前面，跟随账号同步 |
| 选择器 | 自建包以封面 chip 出现，可直接点开发送；「添加」chip 直达新建；最近/发送后收起都读取设置 |
| 数据/权限 | `sticker_packs` + `sticker_settings` + `stickers.pack_id`；跨账号操作 404/403；20 包 / 100 表情 / 60 张每包上限；旧库自动迁移 |

验证：

- `node --test server/test/sticker-packs.test.ts`：4 / 4 通过（建包/改名/封面/排序/删包、封面回退、移入移出、跨账号权限、上限与设置校验）；
- `node --test server/test/api.test.ts`：50 / 50 通过（原有自定义表情、发送鉴权、账号注销等不回归）；
- `pnpm build`：server / app TypeScript 检查均通过；
- `scripts/test-sticker-packs.mjs`：桌面端建 3 张包 → 补图到 4 张 → 换封面 → 单个表情移入 → 关闭自动收起后从自建包发送且面板保持打开 → 重新开启后发送自动收起 → 接口数据一致；390×844 手机端管理器/新建页无横向溢出，无 console/pageerror；
- `scripts/test-stickers.mjs`：内置表情、表情工坊、自定义表情发送、对方接收和手机端全部通过；
- 实际 `.data/paopao.db` 的 SQLite 备份在隔离端口启动成功，旧库迁移后可正常读取 `/api/sticker-packs` 与 `/api/sticker-settings`。
- 截图：`shots/sticker-packs-01-manager-home.png` … `shots/sticker-packs-08-mobile-create.png`。

## 公网实例停在旧进程：新前端请求 sticker 接口 404「接口不存在」（2026-11-11）

问题：打开提醒中心时底部弹出「接口不存在」toast。实际和提醒中心无关：新前端加载表情面板时会请求
`GET /api/sticker-packs`、`GET /api/sticker-settings`，被服务端的 404 兜底（`server/src/http.ts` 最后一行「接口不存在」）。

根因：`127.0.0.1:8787` 还被一个早先手动启动的旧 `node server/src/index.ts` 进程占着（启动早于自建表情包接口），
而 `dist/` 已经是新前端；supervisor 每 5 秒拉起一次新进程都 `EADDRINUSE`（`logs/server.log` 里刷了 330+ 次），
新接口和新服务端代码一直上不了线，形成「新前端 + 旧后端」。表现为：界面是新版，但新接口全 404。

修复：`bash scripts/deploy.sh` 会构建 → 同步 `dist-release` → kill 掉占用 8787 的进程 → supervisor 5 秒内
拉起当前代码（`STATIC_DIR=dist-release`）。修复后 `/api/sticker-packs`、`/api/sticker-settings` 均返回 200，
Playwright 探针 0 个 4xx/5xx，公网 `https://paopao0515.com/api/version` 与 `dist-release/build.json` 的 id 一致，
服务端测试 143/143 通过。

流程改进：

- 不要在 8787 手动起服务；公网实例一律由 supervisor + `scripts/deploy.sh` 管理，否则会再次出现「新前端 + 旧后端」；
- 新功能上线后必须发布更新公告，否则「提醒中心 → 更新」里看不到（见 [REMINDERS.md](REMINDERS.md) 的「发版清单」）；
- `scripts/deploy.sh` 成功后会**自动同步更新公告**（见下一节），不再依赖人工记得发。

同批补发的公告：v0.6.0「聊天更稳更快」、v0.7.0「文件预览、自建表情包与聊天记录」、
v0.8.0「手机平板更顺手，还有 6 个小游戏」。验证：普通账号打开提醒中心看到 3 条新公告、铃铛角标 3、无报错 toast。


## 提醒中心自动同步 + 内部更新只给管理员（2026-11-11）

问题：新功能开发完经常忘记在提醒中心发公告，用户看不到「这次更新了什么」；而修复、重构、
后端就绪但前端没入口这类内部进展又不能往用户公告里塞。

改动：

| 能力 | 说明 |
|---|---|
| 公告受众 | `announcements.audience` 真正生效：`all` 所有人可见；`internal` 只有管理员可见——普通用户的列表、未读计数、铃铛角标都不含内部公告，点内部公告 id 标已读返回 404 |
| 发布接口 | `POST /api/announcements` 接受 `audience`（默认 `all`，非法值 400）；只有 `all` 会 WebSocket 广播 `announcement:new`，`internal` 不广播（管理员下次打开提醒中心看未读） |
| 管理员界面 | 「更新」页签里内部公告用「内部」chip 代替版本号，并提示「内部更新只有管理员能看到」 |
| 自动同步 | `scripts/sync-features.mjs` + `features.json` 台账：扫描根目录状态为「已实现」且写了测试/验证的 `*_SPEC.md` 自动生成用户公告；台账里可写策划文案；`deferredSpecs` 暂缓；版本号自动顺延 |
| 部署挂钩 | `scripts/deploy.sh` 发布成功末尾自动跑 `node scripts/sync-features.mjs --auto`，失败不影响服务；`pnpm sync:features` 可手动补跑，`pnpm sync:features:discover` 只列候选不写库 |

验证（2026-11-11 11:0x）：

- server / app `tsc --noEmit` 通过；服务端测试 **165 / 165 通过**（含新增 internal 可见性用例）；
- 部署后同步发布 7 条：v0.9.0 密保问题、v0.9.1 文件传输助手、v0.9.2 文件拖拽发送、
  v0.9.3 小程序竞技专区、v0.9.4 朋友圈音乐卡片（以上所有人可见），
  v0.9.5 / v0.9.6 两条「内部」公告（仅管理员）；
- 多账号核对：苏晚 / 林一 / 陈默 各看到 13 条用户公告、0 条内部公告；管理员看到 15 条（13 用户 + 2 内部），
  铃铛角标 = 2（两条内部未读）；
- `features.json` 回写 `nextVersion=0.9.7`、7 条 `published`；重复跑同步不会重复发。

相关文件：`shared/reminders.ts`、`server/src/db.ts`、`server/src/http.ts`、`app/src/components/ReminderCenter.tsx`、
`server/test/reminders.test.ts`、`features.json`、`scripts/sync-features.mjs`、`scripts/deploy.sh`、
`REMINDERS.md`「自动同步」一节。

## 手机会话列表被下方入口挤占：一屏只能看到 4 个联系人（2026-11-11）

用户反馈：手机模式下左侧会话列表一次只能看到 4 个人，希望像微信一样把朋友圈 / 附近的人 / 小程序这些东西挪到底部，用图标表示。

| 改动 | 说明 |
|---|---|
| 底部标签栏 | 单栏（≤919 与 932×430 这类紧凑横屏）改成「消息 / 发现 / 我」三个底部标签，会话列表独占剩余高度 |
| 发现页 | 朋友圈、附近的人、小程序、审核中心从会话列表下方移到「发现」标签页 |
| 我的页 | 资料卡、今天的心情、提醒中心、账号与设置（含连接状态）移到「我」标签页 |
| 会话密度 | 行高 64px：390×664 一屏 7 个联系人（改造前 3–4 个），390×844 一屏 10 个，320×568 小屏 6 个 |
| 心情展示 | 手机会话行改成名字后面的 emoji，避免头像下方心情标签把行高从 64 撑到 84；桌面双栏保持原样 |
| 切换保序 | 三个页面常驻 DOM，切回消息页时列表滚动位置不丢；发现 → 朋友圈 → 返回仍停在发现页 |
| 桌面不变 | 双栏不渲染底部标签栏，发现入口 / 心情 / 我 仍在侧栏底部竖排，布局与改动前一致 |
| 顺手修掉 | ① 932×430 紧凑横屏打开朋友圈 / 附近的人 / 小程序时聊天页盖在上面、点不到返回；② `test-device.mjs` 选名字最长的会话会选中「文件传输助手」（特殊会话没有通话按钮）导致断言失败 |

验证：

- `scripts/test-mobile-nav.mjs`：390×664 / 390×844 / 360×640 / 320×568 / 768×1024 / 800×900 / 932×430 七种单栏尺寸 + 深色模式 + 桌面 1440 双栏全部通过，截图 `shots/mobile-nav-*.png`；
- `scripts/test-device.mjs`：10 种设备全绿（含手机 / 平板 / 横屏 / 拖窗口 / 模拟软键盘）；
- `tsc -p app/tsconfig.json --noEmit`：通过；
- 手机 390×664 实测一屏完整显示 7 个会话，行高一致 64px，无横向溢出；桌面 1440 侧栏宽度 304px、发现入口和底部 me-button 位置不变。

## 文件传输助手 + 上传限制标注（2026-11-11）

用户需求：**添加文件传输助手，并标注一次文件能添加的最大限制，以及都支持哪些格式的文件传输**。

| 能力 | 说明 |
|---|---|
| 自己的会话 | `conversations.kind='assistant'` + `direct_key=assistant:<userId>`，成员只有自己；会话列表固定第一条，老账号第一次拉列表自动补建（无迁移脚本） |
| 隔离 | 会话与媒体按成员鉴权；别的账号列表看不到、`GET messages` / `GET /api/media/:id` 均 403 |
| 多设备 | 消息走普通会话实时广播，同一账号第二台设备不用刷新即可收到并下载 |
| 上传说明卡 | 聊天里常驻：**单个文件最大 50MB**、**一次最多选 9 个**、六组支持格式（文档 / 图片 / 音视频 / 压缩包 / 代码 / 其他）、不支持 exe / msi / dmg / pkg / bat / ps1 等可执行文件和安装包、文件只对自己可见 |
| 口径统一 | `shared/fileTransfer.ts` 一份常量（50MB、9 个、扩展名黑名单、格式分组）；客户端提示与拦截、服务端兜底、说明卡文案同源 |
| 服务端兜底 | 文件上传分支新增 `> 50MB → 400「文件不能超过 50MB」`；以前只靠客户端提示，服务端要到 60MB 才拦 |
| 不回归 | 好友 / 群聊 / 附近的人 / 朋友圈只认 `kind='direct'`，助手单成员会话不会混进好友与可见人 |

验证（2026-11-11 11:05）：

- server / app `tsc -p … --noEmit` 通过；服务端测试 **165 / 165 通过**（新增 6 条助手用例；
  demo seed 会话数 3→4，`conversation-settings.test.ts` 的 `conversations[0]` 断言改为按 id 查找，语义不变）；
- `scripts/test-file-transfer-assistant.mjs` 全绿：林一 4 会话 / 苏晚 3 会话；4 个文件→4 张卡片；
  `.exe`「该格式不支持发送」、51MB「文件不能超过 50MB」均不生成消息；10 个 txt 只发前 9 个；
  刷新后 13 张卡片仍在、PDF 下载字节一致；同账号第二设备实时收到第 14 张 ZIP 并下载字节一致；
  苏晚助手 0 文件、页面无林一文件名；390×844 横向溢出 0px、0 console/pageerror；
- 线上 8787（build `mwbj8cof-79m5dq`）：`/api/bootstrap` 第一会话 `kind=assistant`、名称「文件传输助手」、`memberCount=1`；
  更新公告 v0.9.1「文件传输助手：只属于自己的会话」已随 `scripts/sync-features.mjs` 发布；
- 截图：`shots/file-transfer-01-sidebar.png`、`-02-info.png`、`-03-files.png`、`-04-second-device.png`、
  `-05-mobile.png`、`-06-mobile-files.png`、`-07-susan-isolation.png`。

相关文件：`shared/fileTransfer.ts`、`server/src/types.ts`、`server/src/db.ts`、`server/src/http.ts`、
`server/test/api.test.ts`、`server/test/conversation-settings.test.ts`、`app/src/types.ts`、`app/src/App.tsx`、
`app/src/components/FileTransferAssistant.tsx`、`app/src/components/Sidebar.tsx`、`app/src/components/ChatView.tsx`、
`app/src/components/Icon.tsx`、`app/src/styles.css`、`scripts/test-file-transfer-assistant.mjs`、
`FILE_TRANSFER_ASSISTANT_SPEC.md`、`FILE_MESSAGES_SPEC.md`、`APP_README.md`。

## 拖拽照片发送卡在「发送中…」+ 深色模式待发送区白底（2026-11-11）

用户反馈：把照片拖进聊天窗口后点「发送」，界面一直停在「发送中…」，截图上待发送区还是一整块白底、
文字几乎看不见（深色外观下）。

取证：

- 截图时间 10:49:05；`.data/paopao.db` 里这条照片的 `media` 记录和 `image` 消息直到 10:49:45–46 才落库
  —— 至少 40 秒停在「发送中」；
- 旧实现 `app/src/api.ts` 的 `uploadMedia` 用的是**不带超时的 fetch**：隧道/弱网一旦停住，`await` 永远不返回，
  `sendingPhotos` 也就一直是 true，用户既不能重试也不能取消；
- 同一台机器走公网隧道的实测：447KB 照片两次上传 `responseStart` 分别 2.68s / 1.18s，偶发 `net::ERR_TIMED_OUT`，
  慢的时候 483KB 要 40 秒以上，和用户看到的「卡死」一致；
- `app/src/styles.css` 里 `.photo-draft` 写死 `background:#fff`，深色模式就是白底 + 浅色文字，所以截图里像一整块模糊白块。

修复：

| 改动 | 说明 |
|---|---|
| 上传带超时 | `uploadMedia` 改用 XHR：空闲 **20 秒**没有新进度判定网络卡死并中止，总预算按体积 45 秒起、最多 5 分钟；超时返回「上传超时，网络卡住了，请重试」 |
| 上传带进度 | `upload.onprogress` 上报字节进度，`sendPhotoBatch` / `sendFileBatch` 汇总整批进度（`BatchSendOptions`） |
| 发送中可取消 | 待发送区右下角新增「取消」按钮（`data-testid="photo-draft-cancel"`）：中止在途上传，没传完的条目留在待发送区、**不标红**，可以重新点发送 |
| 进度可见 | 标题显示「正在发送 1 张照片… 已上传 42%」，提示区每秒刷新「已用 N 秒，网络不太稳定时可以点『取消』重试」/「已传完，等待服务器确认…」，卡住时也能看出请求还活着 |
| 失败可重试 | 超时/断网后条目回到可点的「发送 N 张照片」状态，并提示「N 张照片上次发送失败，可再试一次」 |
| 深色主题 | 待发送区、文件行、拖拽遮罩卡片、缩略图边框、移除按钮改用 `--surface` / `--surface-2` / `--line` / `--fill-*` / `--accent` 等主题变量，深色下不再白底隐身 |

验证（2026-11-11）：

- 新增 `scripts/test-drag-resilience.mjs`（独立库）5 组全绿：
  1. 上传请求卡死 → 20 秒空闲超时后自动恢复（按钮可点、条目标红、toast 提示超时）→ 放行后重试成功、对方实时收到；
  2. 发送中点「取消」→ 38–144ms 恢复，不标红，重试成功；
  3. 慢上传时标题/提示显示「正在发送… · 正在上传/已用 N 秒」，确认按钮禁用、「取消」存在；
  4. 深色模式：待发送区 `rgb(28,28,30)`、标题 `rgb(229,229,234)`，拖拽遮罩卡片深底浅字；
  5. 390 宽手机深色待发送区横向溢出 0px；全程 0 console / pageerror；
- `scripts/test-photo-drag.mjs` 全绿（3 路并行上传、3.2MB JPEG 压到 12%、大图预览/焦点/保存）；
- app / server `tsc -p … --noEmit` 通过；
- 线上构建（`dist-release`）实测：深色待发送区为深底浅字，拖入 → 确认发送 100ms 完成、无 console 报错。

已知边界：上传超时按「空闲 20 秒」判定，慢但一直有进度的上传不会被误杀；取消只中止本批上传，
不会撤回已经发送成功的照片/文件。

相关文件：`app/src/api.ts`、`app/src/types.ts`、`app/src/App.tsx`、`app/src/components/ChatView.tsx`、
`app/src/styles.css`、`scripts/test-drag-resilience.mjs`、`PHOTO_DRAG_SPEC.md`、`FILE_DRAG_SPEC.md`、
`APP_README.md`、`package.json`。

## 大文件传输：单文件 200MB + 分片断点续传（2026-11-11）

用户需求：**文件大小再大一点，最少要能传 200MB**。原上限 50MB，而且公网域名走 Cloudflare Tunnel，
Free/Pro 计划单请求上传上限 100MB；服务端整包缓冲、客户端/服务端 5 分钟超时、下载无 Range，
直接调大数字在公网和手机上都不成立。

| 改动 | 说明 |
|---|---|
| 上限 | 单文件 50MB → **200MB**；>30MB 自动走分片上传（5MB/片、3 并发），≤30MB 保持原单请求链路 |
| 分片上传接口 | `POST /api/uploads` 初始化、`PUT /api/uploads/:id/chunks/:index`（流式写盘）、`GET /api/uploads/:id` 查已收分片、`POST /api/uploads/:id/complete`（按序合并、幂等）、`DELETE /api/uploads/:id` 取消；`upload_sessions` / `upload_chunks` 表，24h TTL 清理临时分片 |
| 断点续传 | 单片失败自动重试 3 次（指数退避），信号取消会 abort 在途 XHR 并删除上传会话；不整包重传 |
| 绕开 Cloudflare | 每片 5MB，远低于单请求 100MB 上限；200MB = 40 片逐个通过，慢网失败只补一片 |
| 大文件下载 | >50MB 不再 `response.blob()` 整包进内存：服务端发 10 分钟 HMAC 签名短链，浏览器原生下载（Content-Disposition 原名）；`/api/media/:id` 支持 Range/206/416（视频拖动、断点续传） |
| 预览保护 | 大文件预览不再 fetch 整包，显示「文件较大，请下载后用本地应用打开」+ 签名下载 |
| 服务端兜底 | 单请求 >60MB 仍 413 并提示走分片；分片 init 校验 200MB 上限、扩展名黑名单、账号媒体配额 **5GB**；过期上传会话清理 |
| 客户端提示 | 文件传输助手说明卡、聊天头部、回形针 title、拖拽遮罩都显示最新 200MB；说明卡新增「超过 30MB 自动分片，失败只重传一片」 |

验证（2026-11-11 11:2x）：

- server / app `tsc --noEmit` 通过；服务端测试 **179 / 179 通过**（新增 `server/test/uploads.test.ts` 9 条：
  分片链路、缺片/越界/大小不符、重复 PUT/complete 幂等、>200MB、exe、跨账号 403、签名下载篡改、
  Range 206/416、配额、取消与过期清理）；
- `scripts/test-large-file-transfer.mjs` 全绿：200MB 稀疏文件真实走 UI 上传，40 个 5MB 分片 + 1 次
  故意 abort 后自动重试，19.6s 完成；200MB+1 被客户端拦截；签名短链下载 SHA-256 与源一致（209715200 字节）；
  无 Authorization curl 可取、`Range: bytes=0-99` 返回 206；同账号第二设备可见；390×844 溢出 0；0 console/pageerror；
- 旧回归 `scripts/test-file-transfer-assistant.mjs` 全绿（上限断言改为共享常量 200MB，超限文件改稀疏文件）；
- 线上 `https://paopao0515.com` 实测 200MB 分片上传/下载成功（见发布验证记录），更新公告随部署同步。

相关文件：`shared/fileTransfer.ts`、`server/src/uploads.ts`、`server/src/auth.ts`、`server/src/db.ts`、
`server/src/http.ts`、`server/test/uploads.test.ts`、`server/test/api.test.ts`、`app/src/api.ts`、
`app/src/files.ts`、`app/src/components/MediaMessage.tsx`、`app/src/components/FilePreview.tsx`、
`app/src/components/FileTransferAssistant.tsx`、`app/src/components/ChatView.tsx`、`app/src/styles.css`、
`scripts/test-large-file-transfer.mjs`、`scripts/test-file-transfer-assistant.mjs`、
`LARGE_FILE_TRANSFER_SPEC.md`、`FILE_MESSAGES_SPEC.md`、`FILE_TRANSFER_ASSISTANT_SPEC.md`、`APP_README.md`。

## 电脑端侧栏也收成底部快捷栏（2026-11-11）

接上一条：手机改完后，桌面双栏的会话列表仍被「朋友圈 / 附近的人 / 小程序 / 今天的心情 / 我」竖排入口占掉约 253px（1440×900 下接近 4 个会话的高度），用户要求电脑端也一起改。

| 改动 | 说明 |
|---|---|
| 桌面底部快捷栏 | 把朋友圈（新动态角标）、附近的人、小程序、审核中心（审核员）、心情（emoji）、我（头像 + 心情小标签）收进一条 5–6 格的图标栏，保留一点直达 |
| 会话列表高度 | 1440×900 从 441px 提到 640px（一屏多 3 行）；1600×1000 提到 740px（11 行）；1280×800 提到 540px |
| 兼容旧脚本 | 保留 `.discover-link` / `.mood-entry` / `.me-button` / `.sidebar-foot` 类名与无障碍标签，桌面回归脚本点入口不用改；心情完整文案视觉隐藏保留在 DOM 里，`.mood-entry` 的 innerText 断言照旧 |
| 顺手修掉 | 桌面 `.discover-badge` 以前会同时匹配小程序的「NEW」角标，导致朋友圈红点数量断言取到 "NEW"；快捷栏去掉 NEW 角标后只留数量红点 |
| 窄窗口 | 拖窄到单栏自动换成手机那套「消息 / 发现 / 我」标签栏，拉宽恢复快捷栏；侧栏折叠窄条不受影响 |

验证：

- `scripts/test-mobile-nav.mjs`：新增桌面 1440 断言（无手机标签栏、快捷栏含 4 个入口且高度 ≤84px、会话列表高度 ≥600px、无横向溢出）后全部通过；
- `scripts/test-device.mjs`：10 种设备全绿；`scripts/test-mood.mjs`：桌面 + 手机心情全流程通过；
- 手机 390×664 布局未受影响（三标签栏、一屏 7 个会话、无横向溢出）；
- 截图：`shots/desktop-dock-desktop1440.png`、`shots/desktop-dock-desktop1600.png`、`shots/desktop-dock-mood.png`、`shots/desktop-dock-admin.png`。

## 手机「发现」页从三行入口改成内容页（2026-11-11）

用户反馈：手机上的发现页太简陋，而且和微信的「发现」太像。原来就是一列「朋友圈 / 附近的人 / 小程序」文字入口，下面大半屏空白。

| 改动 | 说明 |
|---|---|
| 朋友圈预览卡片 | 直接显示最近 1–3 条好友动态：作者头像、时间、正文前两行、缩略图；有新动态时标题下显示「N 条新动态」；打开「发现」页时按需拉一次 `/api/moments`（已有数据不重复拉），加载中显示骨架行 |
| 附近的人 / 关系空间 | 两张渐变小卡片：附近的人带雷达圈装饰；关系空间（情侣 / 兄弟 / 闺蜜 / 家人，跟关系模式功能联动）未绑定时显示入口名，绑定后显示关系名和对方昵称，点开直接进关系空间 |
| 玩一玩 | 小程序 8 款游戏封面墙（迷你封面用现有的 DOM/SVG 绘图，不引入图片资源），点封面直接进小程序；标题右侧「全部 →」 |
| 审核中心 | 审核员在页面底部多一张审核中心卡片，带待处理数量角标 |
| 布局修复 | 卡片在 `.discover-scroll` 里会被 flex 压扁，导致卡片头文字被裁切；给卡片加 `flex: 0 0 auto`，内容超过一屏时整页在卡片区内部滚动，标题和底部标签栏固定 |

验证：

- `scripts/test-mobile-nav.mjs`：新增发现页断言（朋友圈/附近的人/关系空间/玩一玩四个模块、两个小卡片、≥8 款游戏且都有封面、无横向溢出）后全绿；
- 390×664 / 390×844 / 360×640 三尺寸 + 深色模式 + 审核员账号实测：无页面报错、无横向溢出，附近的人 / 关系空间 / 朋友圈 / 玩一玩四个入口都能正常打开；
- 消息页和「我」页不受影响（390×664 会话列表仍是 7 行、一屏高度 495px）；
- 截图：`shots/discover-final-*.png`、`shots/discover-new-*-bound.png`。

## 键盘交互重构：⌘K 搜索面板 + 快捷键 + 分层 Esc（2026-11-11）

用户反馈：「按键的交互功能再设计一下。」排查后发现侧栏搜索框一直写着 `⌘ K`，但**没有任何代码监听这个组合**，
点搜索框只会打开「添加好友」；Esc 在各层行为不统一；输入框里打字时全局按键可能误触。

| 改动 | 说明 |
|---|---|
| ⌘K 搜索面板 | 一个输入框搜会话 + 功能入口（添加好友 / 发起群聊 / 设置 / 快捷键帮助 / 提醒中心 / 朋友圈 / 附近的人 / 小程序 / 心情 / 关系空间 / 折叠侧栏）；↑↓ / Home / End / Tab 选择、Enter 打开、Esc 关闭；最多 10 条、命中 `<mark>` 高亮、空查询分组、无结果空态、一键清空、关闭后焦点归还原处；点侧栏搜索框也打开同一面板 |
| 快捷键注册表 | 新增 `app/src/shortcuts.ts` 作为唯一事实来源：`mod` 在 mac 映射 ⌘、其它平台映射 Ctrl，精确匹配修饰键；帮助面板与设置入口都读同一份注册表，不会再出现「写着但没实现」 |
| 新增快捷键 | `⌘,` 设置、`⌘/`（或输入框外 `?`）快捷键帮助、`⌥⌘↑/↓` 切换上一个 / 下一个会话；`⌘B` 折叠侧栏改为走同一分发；帮助面板按全局 / 会话列表 / 输入与发送 / 搜索面板 / 弹窗与浮层分组 |
| Esc 分层 | 消息菜单 / 会话菜单 / 表情面板 → 输入框待处理状态（回复、编辑）→ 弹窗 / 全屏预览 / 通话 → 关系抽屉 → 单栏聊天返回列表；内层通过 `.composer-wrap[data-composer-active]` 等标记让全局层让步，不会一个 Esc 关两层或把人踢回列表 |
| 会话列表键盘导航 | 焦点在列表内时 ↑↓ 移动焦点、Home / End 跳首尾、Enter 打开；统一 `:focus-visible` 2px 焦点环（鼠标点击不出现） |
| 输入框交互 | 保留 Enter 发送 / Shift+Enter 换行；空输入框按 ↑ 编辑自己上一条文本消息（撤回 / 发送中 / 失败的不算）；输入法组词（`isComposing`）期间所有快捷键不触发 |
| 设置入口 | 设置 → 账号与设置新增「键盘快捷键」分组，点「查看全部快捷键」打开帮助 |

验证（2026-11-11 12:4x）：

- `scripts/test-keyboard.mjs`：**56 / 56 通过**，浏览器 pageerror / console error 0 条；覆盖搜索面板全部键盘行为、
  ⌘, / ⌘/ / ? / ⌘B / ⌥⌘↑↓、Esc 分层（消息菜单、引用条）、↑ 编辑上一条、输入法安全、会话列表导航与焦点环、
  深色 + 毛玻璃主题、手机 390×844 点按搜索框（无横向溢出、键帽隐藏）；
- `tsc -p app` 无错；`node scripts/build.mjs` 构建通过；
- 截图：`shots/keyboard-palette.png`、`shots/keyboard-shortcut-help.png`、`shots/keyboard-settings-entry.png`、
  `shots/keyboard-palette-empty.png`、`shots/keyboard-palette-glass-dark.png`、`shots/keyboard-palette-mobile.png`。

相关文件：`app/src/shortcuts.ts`、`app/src/shortcuts.css`、`app/src/components/SearchPalette.tsx`、
`app/src/components/ShortcutHelp.tsx`、`app/src/App.tsx`、`app/src/components/Sidebar.tsx`、
`app/src/components/ChatView.tsx`、`app/src/components/SettingsModal.tsx`、`app/src/main.tsx`、
`scripts/test-keyboard.mjs`、`KEYBOARD_SPEC.md`。

## 手机「我」页和发现页统一成同一套卡片语言（2026-11-11）

接上一条：发现页重做后，手机「我」页还是一张白底资料卡 + 一列灰色菜单，两个页面放在一起不协调，用户要求「我的也改一下，整体和谐一点」。

| 改动 | 说明 |
|---|---|
| 渐变资料卡 | 头像 + 昵称 + 签名 + 「N 位好友 · M 个群聊（· K 段关系）」，蓝调渐变 + 圆环装饰，和发现页卡片同一套圆角/描边 |
| 两张功能卡 | 「今天的心情」（暖色渐变，显示当前心情 emoji 和到期时间）和「提醒中心」（蓝色渐变，带待处理角标）；点开直接进心情面板 / 提醒中心 |
| 最近常聊 | 新增卡片：按会话顺序取最近 6 个联系人头像（排除文件传输助手），一点直接进聊天；「全部 →」回消息列表 |
| 账号列表 | 复用发现页的分组卡片：账号与设置、文件传输助手、关系空间（绑定后显示对方昵称）、审核中心（审核员）；底部连接状态在高屏手机上贴底 |
| 兼容 | 保留 `.me-button` / `.mood-entry` / `.me-connection` 类名，「我」页设置入口仍在 `.menu-row` 第一行，旧回归脚本不用改 |

验证：

- `scripts/test-mobile-nav.mjs`：新增「我」页断言（资料卡 + 好友/群聊统计、两张功能卡、最近常聊卡片、账号列表 ≥2 行、无横向溢出）后全绿；
- 390×664 / 390×844 / 360×640 + 深色模式实测：心情面板、提醒中心、账号与设置、最近常聊、文件传输助手都能正常打开，无页面报错、无横向溢出；
- 截图：`shots/me-new-iphone13.png`、`shots/me-new-phone844.png`、`shots/me-new-dark.png`。

## 公网安全加固：会话密钥 / IP 限流 / 安全响应头（2026-11-11）

用户要求：把防火墙等安全验证打开，别让黑客黑了。先做了一轮公网暴露面检查，发现**最严重的一条是生产实例没有配 `APP_SECRET`**。

取证（2026-11-11 12:3x，生产 `127.0.0.1:8787` / `https://paopao0515.com`）：

- `scripts/paopao-server.sh`、supervisor、launchd 都没有设置 `APP_SECRET`，`server/src/auth.ts` 回退到源码里的默认值 `dev-only-change-me`；
- 用这个默认值给演示账号 `u_lin` 手工签了一个 token，`GET /api/me` 返回 **200** —— 同样的方法可以给任意账号（包括 `is_admin = 1` 的审核员）签 token，等于看过源码的人可以完全接管站点；
- `POST /api/auth/register`、`/api/auth/login` 只有按手机号限流，没有 IP 维度，批量注册 / 撞库不会被挡；
- 响应里没有 HSTS / X-Frame-Options / CSP / Permissions-Policy；
- 顺带发现公网 530 / 1033（隧道没有可用连接）与源站无关：本机 `curl https://www.cloudflare.com` 也超时，重启 cloudflared 换边缘节点后 5/5 恢复 200。

修复：

| 改动 | 说明 |
|---|---|
| 生产密钥 | `scripts/paopao-server.sh` 首次启动生成 64 字符随机密钥到 `.data/app-secret`（权限 600）并复用；`server/src/index.ts` 在 `NODE_ENV=production` 下检测到缺省 / 默认 / 不足 32 字符的 `APP_SECRET` 直接 exit 1（fail closed）；启动日志只打印 sha256 前 8 位指纹，不打印密钥 |
| 轮换 | 12:44:53 首次重启自动生成并切换新密钥，所有旧 token / 签名下载短链全部失效（现有用户需要重新登录） |
| IP 限流 | `clientIpOf()` 取 Cloudflare 注入的 `cf-connecting-ip`（回环请求返回 null 表示可信本机、不参与限流）；注册 40/小时、登录 120/10 分钟、密保查询 120/10 分钟、密保重置 30/10 分钟、头像 120/小时、大文件上传会话 600/小时，超限 429 |
| 安全响应头 | `X-Frame-Options: DENY`、CSP `frame-ancestors 'none'; base-uri 'self'; form-action 'self'`、`Permissions-Policy`（摄像头 / 麦克风 / 定位 / 共享屏幕仅本站）、HSTS、nosniff、Referrer-Policy |
| 运维脚本 | `scripts/paopao-status.sh` 增加会话密钥、安全响应头、macOS 防火墙三项检查；新增 `SECURITY.md`，补 OPERATIONS / APP_README 的密钥与轮换说明 |

验证（2026-11-11 12:50–12:58）：

- 旧默认密钥伪造 token → `GET /api/me` **401**（修复前 200）；用新密钥签发的 token → 200；演示账号 `123456` 登录 → 200；
- `/api/health` 在本机与公网（`https://paopao0515.com`）都返回全套安全响应头，公网连续 5 次 200；
- 新增 `server/test/security-hardening.test.ts` 3 条：默认密钥伪造被拒（含新密钥正例）、生产缺密钥拒绝启动、响应头 + IP 限流 + 本机豁免；
- `node --test server/test/*.test.ts` **214/214 通过**；`tsc -p server`、`tsc -p app` 均通过。

已知边界：IP 限流是单进程内存滑窗，重启清零；演示账号固定验证码 `123456` 的公开性没变（公网仍可登录演示账号，只是加了 IP 限流）；Cloudflare 侧的 WAF / 速率限制 / 人机验证需要账号后台配置，见 SECURITY.md。

相关文件：`server/src/http.ts`、`server/src/index.ts`、`scripts/paopao-server.sh`、`scripts/paopao-status.sh`、`server/test/security-hardening.test.ts`、`SECURITY.md`、`APP_README.md`、`OPERATIONS.md`。

## 手机侧边滑动：左边缘退出、右边缘往右看（2026-11-11）

用户反馈希望手机端有 iOS 式的侧边滑动：最左侧滑是退出，最右侧滑是往右看（朋友圈、这个人的朋友圈之类）。

| 改动 | 说明 |
|---|---|
| 左边缘右滑 | 退出当前页：聊天 → 会话列表；朋友圈 → 回列表；附近的人 / 小程序 → 回列表；「这个人的朋友圈」→ 回上一个页面 |
| 右边缘左滑 | 往右看：会话列表 → 朋友圈；单聊 → 这个人的朋友圈（返回回到刚才的聊天）；群聊 → 群信息；「我」页没有右侧内容，不响应 |
| 手势提示 | 起手后从对应边缘浮出一枚半透明箭头，随位移淡入；滑过阈值松手触发，取消不跳转 |
| 冲突处理 | 横向位移 ≥68px 且横向分量 ≥ 纵向 1.1 倍才触发；纵向滚动、图片缩放、表情/贴纸面板、输入框、游戏棋盘（`touch-action: none`）不抢手势；弹层打开时侧滑不生效 |
| 桌面不受影响 | 只在触屏 + 单栏启用；桌面双栏派发同样的触摸事件也不会跳转 |

验证：

- 新增 `scripts/test-edge-swipe.mjs`：聊天左滑返回、列表右滑开朋友圈、单聊右滑开「这个人的朋友圈」且返回回到聊天、朋友圈/附近的人/小程序左滑返回、群聊右滑开群信息、箭头提示（透明度/方向）、取消不跳转、弹层屏蔽、「我」页无右侧内容、桌面无反应，全部通过；
- `scripts/test-mobile-nav.mjs` 回归通过；截图 `shots/swipe-forward-moments.png`、`shots/swipe-person-moments.png`。

## 键盘交互按新手直觉打磨 + 3 个真 bug（2026-11-11 下午）

用户反馈：「设计要符合用户的操作直觉。适配新手还有就是一些操作你检查一下bug。」
上一版键盘交互能用，但按「新手 / 直觉」标准复查后，重做了几处交互，并在回归里抓出 3 个真 bug。

### 3 个真 bug

| 症状 | 根因 | 修复 |
|---|---|---|
| 左栏折叠成窄条后，点任何一个会话都打不开，弹出的是头像大图 | 窄条整行就是头像，头像 `viewable` 把 click 截走并 `stopPropagation` | 窄条头像不再可预览，点行直接打开会话；完整列表里点头像看大图的行为保留（由 `test-collapse.mjs` 覆盖） |
| 弹窗打开后键盘用户找不到焦点；Tab 会跑到背后的页面；关闭后焦点掉到 `body` | `Modal` 没有焦点契约 | 统一「打开进弹窗 → Tab / Shift+Tab 在弹窗内循环 → 关闭归还触发器」；触屏上聚焦右上角关闭按钮，不聚焦输入框（避免弹软键盘） |
| 单栏里取消引用后，焦点停在输入框，再按 Esc 退不回会话列表 | 全局 Esc 按「焦点在输入框」整类跳过，可此时输入框已没有待处理状态 | Esc 不再因焦点在输入框而整类跳过；回复 / 编辑 / 表情等状态由 `.composer-wrap[data-composer-active]` 精确分层 |

### 操作直觉调整

| 调整 | 原因 |
|---|---|
| 切会话改为 `⌥↑ / ⌥↓`（聊天页；输入框里仍是 `⌥⌘↑/⌥⌘↓`） | `⌥⌘↑↓` 对普通用户不可发现也不直觉；`⌥↑↓` 是常见的「上一个 / 下一个」 |
| 搜索面板不再劫持 `Home` / `End` | 单行输入框里这两个键应该移动光标；跳首尾继续用 `↑↓` / `Tab` |
| 开关类快捷键忽略按住连发（`repeat`） | 按住 `⌘K` 不会把面板闪开闪关 |
| `?` 在小程序（游戏）里不弹帮助；`⌥↑↓` 只在聊天页切会话 | 按键要归当前场景，不打断用户正在做的事 |
| 搜索面板打开时锁背景滚动 | 滚轮不会再偷偷滚走背后的聊天 |
| 面板动作项「先关面板、再执行」 | 「添加好友 / 设置」打开后焦点进入弹窗输入框，而不是被焦点归还抢回输入框 |
| 打开面板不清草稿、再次打开不残留上次查询 | 新手打开的代价不能是丢东西 |

### 新手适配

- 会话列表头部和折叠后的窄条里都有可见的「?」按钮（悬停提示带键位），不记快捷键也能看到全部；
- 帮助面板顶部新增新手引导卡：「先记⌘K 和 Esc 两个就够」「所有功能也都能用鼠标点」；
- 帮助面板按条目数配平两列（左 11 条 / 右 11 条），一屏看完；同一动作的备选键位用「或」并列；
- 搜索面板页脚新增「全部快捷键」入口，直接打开帮助。

验证（2026-11-11 13:0x）：

- 新增 `scripts/test-keyboard-audit.mjs`：**37 / 37 通过**（新手入口 / 引导卡 / 备选键位 / 滚动锁 / 重复键 / 草稿 / Tab 循环 / 动作项焦点 / 弹窗 Tab 循环 / Windows Ctrl 键位模拟 / 小程序与朋友圈按键归属 / 单栏 Esc / 触屏不弹软键盘）；
- `scripts/test-keyboard.mjs`：**58 / 58 通过**；
- 回归：`scripts/test-collapse.mjs`（窄条点击 bug 的复现与修复）、`scripts/test-mobile-nav.mjs`、`scripts/test-p1-ui.mjs` 全部通过；
- `tsc -p app` 无错；构建通过；全程 0 pageerror / console error；
- 截图：`shots/keyboard-help-beginner.png` 等 `shots/keyboard-*.png`。

相关文件：`app/src/shortcuts.ts`、`app/src/shortcuts.css`、`app/src/components/SearchPalette.tsx`、
`app/src/components/ShortcutHelp.tsx`、`app/src/components/Modal.tsx`、`app/src/App.tsx`、
`app/src/components/Sidebar.tsx`、`app/src/components/ChatView.tsx`、
`scripts/test-keyboard.mjs`、`scripts/test-keyboard-audit.mjs`、`KEYBOARD_SPEC.md`。

## 头像体系与文件传输助手视觉改版（2026-11-11）

用户反馈（附线上 `paopao0515.com` 截图）：

> 「头像设计一下太违和了 还有就是我们自带的像是文件传输助手也要从新设计一下头像
> 还有就是传输助手的这个提示看着好丑你改一下」

取证：

- 会话列表头像是服务端随机分配的 Apple 系统色（`#FF2D55`/`#5E5CE6`/`#FF9F0A`…）直接铺满 48px 圆盘 + 白字，
  白字压在这些饱和色上实测对比度只有 **2.06–2.57:1**（低于 WCAG AA 4.5:1），在浅色/毛玻璃界面里像贴纸；
- 文件传输助手复用同一套高饱和 `#30b0c7` 方块，和真人头像没有形状/层次区分；
- 上传说明卡把支持格式逐项描边成 70 个小方块（桌面 9 行、手机 16 行），一屏全是框；
  卡片下方空状态只有一行裸文字「选个文件发给自己吧，换设备也能下载」。

改动：

| 改动 | 说明 |
|---|---|
| 头像颜色语言 | 新建 `app/src/avatarTint.ts` + `app/src/avatar.css`：8 个低饱和 tint（rose/indigo/violet/teal/amber/blue/green/slate），浅色用「色纸底 + 同色系深字」、深色用半透明 tint + 亮色字；数据库不动，历史颜色在展示层稳定映射（未知颜色按 HSL 色相归类），同一账号刷新不跳色 |
| 对比度 | 头像文字对比度：浅色主题 **4.80–6.19:1**、深色主题 ≥6.8:1；统一 hairline 内描边（`::before`，不占情侣 ring 的 `::after`） |
| 头像行为不回归 | 尺寸、圆形、照片头像、在线绿点、心情标签、情侣 ring、点击大图预览、键盘 Enter/Esc/焦点归还全部保持；不给 `.avatar` 加 `overflow:hidden`（会裁掉框外的心情标签和贴角绿点） |
| 深色 chrome | 通话浮层 / 群通话浮层 / 头像大图预览本身就是深色底：里面的头像固定用深色 tint，浅色外观下不再出现发白的 pastel 圆盘 |
| 其它头像出口 | 头像大图预览、管理后台（用户管理/最近加入）、登录页演示账号头像统一用同一套 tint |
| 文件传输助手头像 | 去掉高饱和纯色块，改成「安静的奶白青圆角方块」：浅色渐变底 + 深青描边/内高光，深色半透明青底 + 亮青图形；图标换成 `uploadTray`（上传托盘 + 向上箭头）；仍不可点击、不参与头像预览 |
| 上传说明卡 | 从「70 个描边小方块」重构成一条阅读线：标题行 → 限制区（单容器、200MB / 9 个 / 分片说明）→ 支持格式（6 行纯文本、` · ` 连接）→ 脚注（不支持的格式 + 隐私说明）；文案仍全部来自 `shared/fileTransfer.ts`，`data-testid` 与 `innerText` 顺序不变 |
| 卡内小字 | 11–11.5px 辅助文字（格式标签、分片说明、警示、隐私）和 `--ink` 混合加深，8 套主题全部压到 **≥4.5:1** |
| 空状态提示 | 裸文字改成「上传托盘图标 + 选个文件发给自己吧 · 换设备也能下载」的小胶囊（玻璃深浅各一套，不叠第二个框） |
| E2E 修复 | `scripts/test-avatar-preview.mjs` 的「会话列表点头像预览」选行会选中排第一的文件传输助手行（它没有 `.avatar`）：改为 `.filter({ has: .avatar })`，跳过系统会话 |

验证（构建 `mwbnlvov-6vn162`，冻结快照后跑）：

| 项 | 结果 |
|---|---|
| 类型检查 | app / server `tsc --noEmit` 均 0 错误 |
| 服务端测试 | `node --test server/test/*.test.ts` **214 pass / 0 fail** |
| E2E | `scripts/test-avatar-preview.mjs` **failures 0 / errors 0**；`scripts/test-file-transfer-assistant.mjs` **ok:true**（4/13/14 文件、换设备实时、账号隔离、`mobileOverflowPx:0`、0 console error） |
| 视觉审计 | 8 套主题 × 桌面/手机/深色 chrome = 16 组合、**512 checks / 0 failure / 0 warning**（128 张截图） |
| 对比度 | 8 套主题 **0 失败 / 0 警告**（头像最低 4.8:1，说明卡最低 4.86:1） |
| 回归 | 头像预览、会话列表、朋友圈、附近的人、设置页、审核后台、通话/群通话、登录页演示账号、文件发送链路均实测无 console/pageerror、无横向溢出 |

截图：`dsh-scratchpad/design-avatars/compare/final-*.png`（改版前/后对比：说明卡桌面深浅、会话列表、手机端），
`dsh-scratchpad/design-avatars/verify/shots/after-*.png`（8 套主题 128 张）、`.../shots/baseline-*.png`（改版前 120 张）。

相关文件：`app/src/avatarTint.ts`、`app/src/avatar.css`、`app/src/components/Avatar.tsx`、`AvatarPreview.tsx`、
`FileTransferAssistant.tsx`、`Icon.tsx`、`ChatView.tsx`、`ModerationModal.tsx`、`AdminStats.tsx`、`AuthScreen.tsx`、
`app/src/assistant.css`、`app/src/main.tsx`、`scripts/test-avatar-preview.mjs`、`AVATAR_DESIGN_SPEC.md`。

## 键盘交互第三轮：只读代码审查的 P1/P2 全部修复（2026-11-11 下午）

在上一轮修完 3 个 bug 后，对键盘交互做了一次独立只读代码审查（App / Modal / SearchPalette / ShortcutHelp /
Sidebar / ChatView / shortcuts.ts / CSS 全量），结论 P0 0、P1 6、P2 11。以下问题全部复现并修复：

| 级别 | 问题 | 修复 |
|---|---|---|
| P1 | 叠两层弹窗时一次 Esc 把两层一起关掉（朋友圈发布器选了音乐再 Esc，发布器和选歌同时关，草稿被重置） | `Modal` 增加弹窗栈：只有最上层响应 Esc / Tab |
| P1 | 桌面打开设置弹窗时焦点被「换头像」的隐藏 file input 吞掉，实际仍留在聊天输入框，可能在弹窗背后继续输入甚至发消息 | 焦点目标只选真实可见控件（排除 hidden / file / display:none / 无布局盒）；focus 后校验是否进弹窗，失败回退到弹窗本身 |
| P1 | 引用状态下打开消息菜单 / 帮助 / 图片预览，一次 Esc 关两层（引用条被顺带取消） | ChatView 合并为单个 Esc 优先级 effect（消息菜单 → 头部「更多」→ 编辑 → 回复 → 表情面板）；上方有弹窗 / 预览 / 搜索面板时交给它们自己处理 |
| P1 | 聊天头部「更多」弹层不响应 Esc；单栏按 Esc 会退回列表但弹层仍开着 | 纳入 ChatView 的 Esc 优先级和 App 的 innerMenu |
| P1 | App 全局 Esc 闭包读到旧 view，单栏从「附近的人」进入聊天后 Esc 分层失效 | 改用已有的 `viewRef.current` |
| P1 | 通话最小化后所有全局快捷键失效（界面还写着「继续聊天」） | 屏蔽逻辑排除 `.call-overlay.minimized` / `.group-call-overlay.minimized`；全屏通话仍屏蔽 |
| P2 | 查询变短时选中项跳到「最后一条」而不是第一条（两个 effect 抢状态） | 选中项改为派生值；输入变化时同一次事件重置 |
| P2 | 群聊搜索摘要把群名当发送者 | 使用成员名，和会话列表一致 |
| P2 | 空查询时功能入口被 10 条上限挤没（会话多时设置 / 添加好友消失） | 空查询固定给 6 条会话 + 6 个功能；过滤时仍最多 10 条 |
| P2 | Windows / Linux 上帮助备注、折叠 tooltip 仍写死 ⌘B / ⌥⌘↑ | 提示全部按平台渲染；帮助备注改成平台无关表述 |
| P2 | 单栏下 ⌘B 未 preventDefault（Firefox 会打开书签栏）、palette 的「收起侧栏」在单栏会悄悄改偏好 | ⌘B 先阻止默认再忽略；单栏不提供「收起侧栏」功能项 |
| P2 | 侧栏列表与全局 Alt+↑↓ 同时处理一次按键（焦点行与实际会话分叉） | 侧栏列表只处理无修饰键方向键 |
| P2 | 折叠窄条没有 ↑↓ / Home / End 导航；边界方向键会滚动列表 | 列表与窄条共用导航函数，边界也 preventDefault |
| P2 | `keyCode 229` 兼容只在 App 用了，本地 handler / Modal 仍可能误触 | ChatView / SearchPalette / Sidebar / Modal 统一走 `isComposingEvent` |
| P2 | 搜索面板输入框没有焦点环；清空 / 「全部快捷键」按钮 Tab 到不了 | 搜索区加 `:focus-visible` 焦点环；Tab 走正常焦点顺序（不再循环结果），结果选择用 ↑↓ |
| P2 | 面板层级高于 Modal，焦点不在输入框时按 `?` 帮助会被面板盖住 | `?` 与 `⌘/` 一致：先关面板再开帮助 |
| P2 | 触屏上「键盘快捷键 ⌘/」的键位提示仍显示 | 功能项标记 keyboard-only，`hover:none` 下隐藏 |

验证（2026-11-11 13:1x，`.cache/kb-dist` 冻结构建 + 独立 DB / 端口）：

- `scripts/test-keyboard.mjs`：**58 / 58 通过**；
- `scripts/test-keyboard-audit.mjs`：从 37 项扩到 **55 / 55 通过**，新增覆盖：桌面设置弹窗焦点、
  双层弹窗 Esc 只关最上层、引用 + 消息菜单分层、头部「更多」弹层 Esc、查询后选中项回第一条、
  折叠窄条 ↑↓/Home/End、keyCode 229 输入法兼容、Windows 帮助面板无 mac 符号 / 折叠提示 Ctrl、
  触屏键位提示隐藏；
- 回归：`test-collapse.mjs`、`test-mobile-nav.mjs`、`test-p1-ui.mjs` 全部通过；
- 全程 0 pageerror / console error；`tsc -p app` 无错。

相关文件：`app/src/components/Modal.tsx`、`ChatView.tsx`、`SearchPalette.tsx`、`Sidebar.tsx`、
`app/src/App.tsx`、`app/src/shortcuts.ts`、`app/src/shortcuts.css`、
`scripts/test-keyboard.mjs`、`scripts/test-keyboard-audit.mjs`、`KEYBOARD_SPEC.md`。

## 左栏顶栏：假窗口按钮删除 + 264px 品牌/铃铛重叠（2026-11-11 下午）

用户用 Safari Web App（`~/Applications/泡泡.app`，`com.apple.Safari.WebApp`）打开生产站点后发来侧栏截图：
「这里的界面有问题还有就是要是这个三个点没有用的话就删掉」。

| # | 级别 | 症状 | 根因 | 修复 |
|---|---|---|---|---|
| 1 | 高 | 侧栏拖到最小宽度 264px 时，顶栏提醒铃铛（带红色未读角标）压在「泡泡」品牌字上，字被铃铛/徽标切碎 | `.sidebar-head` 为网页/PWA 的三颗装饰窗口按钮预留了 `padding-left: 78px`，品牌被推到右侧；`.sidebar-head-actions` 又绝对定位在 `right: 36px`，264px 下两者重叠（品牌右边界 160.6px，动作按钮左边界 127px） | 删除假窗口按钮与 78px 预留，品牌回到 16px 内边距处（右边界 98.6px），与动作按钮（左 127px）相距约 28px |
| 2 | 中 | 网页 / PWA 左上角三颗红黄绿圆点（以及 Electron 内容里的一份）点不动；Electron 桌面端还会和系统原生标题栏按钮重复 | `native.css` 用 `::before` 画装饰圆点（`pointer-events: none`、无任何点击行为），且同时存在 `data-runtime="electron"` 与 `web/standalone` 两套绘制规则，和「Electron 有系统原生标题栏、不重复画」的设计意图相反 | 删除三处绘制规则（Electron 侧栏 / 网页-PWA 侧栏 / 登录页 `auth-shell`）和 `--rn-show-lights`；`<html data-runtime>` 的设备识别保留不动 |

改动文件：`app/src/native.css`（删除 §5 内 electron 交通灯块、§9 前 web/standalone 交通灯块、§11 内登录页交通灯块；`.sidebar-head` 左内边距回到 16px。右侧动作按钮的包含块是带 transform 的 `.sidebar-full`，不需要给 `.sidebar-head` 加 `position`）、
`RESTRAINED_NATIVE_SPEC.md`（§三 改写 + 新增 §九）、`NATIVE_DESKTOP_SPEC.md`（后续说明）。

验证（最终构建 `mwbrf1f8-dyawak`，生产 8787 = dist-release；Playwright chromium 1440×900 @2x + 独立冻结实例）：

| 项 | 结果 |
|---|---|
| 冻结构建自检（18099 实例，Lead） | **25 / 25 通过**：264/304/420 三档 × 深/浅色，`.sidebar-head::before/::after` 均为 none、padding-left=16px、品牌右 < 动作按钮左 < 折叠按钮左、无横向滚动；web/standalone/electron 三种 runtime 均无装饰按钮；登录页无圆点；390 手机单栏正常；0 console/pageerror |
| 生产上线后复验（8787，Lead） | **12 / 12 通过**：`app.js?v=mwbrf1f8-dyawak`、dist-release 中 `ff5f57` / `padding-left:78px` 均为 0；深/浅色 264px 下 brand 28–98.6px、铃铛 127–155px、折叠按钮 219–247px，无重叠；会话列表 5 条、WebSocket「已连接」、0 console/pageerror |
| 独立 verifier（自写断言 + 冻结 build + 独立 DB/端口） | **167 / 167 通过**（两个冻结构建各跑一遍，结果一致）；**生产 8787 复跑（最终构建 mwbrf1f8）168 / 168 通过**，含**修复前 vs 修复后**证据：padding-left 78→16px、`::before` content ""→none、品牌↔铃铛间距 -33.6px（重叠）→ +28.4px（安全）、登录页圆点消失、三 runtime 均无装饰按钮、264/304/420 生效、无横向滚动、手机正常、0 console error。像素探针（Pillow 直读截图，带阳性对照）：旧构建左侧圆点区域红/黄/绿各 423~450px，新构建 11 张截图该区域三色全 0（新构建全图红色计数 24~34px 经 bbox 核实是合法未读角标）。产物 `dsh-scratchpad/sidebar-issue/verify/REPORT.md` 与 `before-after-264-header.png` / `before-after-login-topleft.png` |
| 回归扫查（独立 regressor，最终构建 mwbrf1f8） | **476 / 476 通过** + runtime 追加 **21 / 21**：920/1024/1180/1440 × 深/浅色顶栏几何（52px + hairline，品牌右 98.6 ＜ 动作区左 127，动作区右 215 ＜ 折叠按钮左 219）、聊天头、右栏头、折叠/展开窄条、新旧登录页 8 组对比（9 个区块 0px 位移）、手机单栏、三 runtime；20 场景 pageerror/console 全 0、无横向滚动。残留检查：app/src、dist、dist-release 均 **0 处** ff5f57/febc2e/28c840/rn-show-lights/`padding-left:78px`；`electron-app/dist`（14:14）与 `release/` 安装包仍是旧打包，如需桌面版同步需重新 `desktop:build` + `desktop:package`。产物 `dsh-scratchpad/sidebar-issue/regress/REGRESSION-REPORT.md`、`results.json`、`shots/`（60 张） |
| 类型检查 / 服务端测试 | `tsc -p app` / `tsc -p server` 0 错误；`node --test server/test/*.test.ts` **234 / 234 通过** |

相关文件：`app/src/native.css`、`RESTRAINED_NATIVE_SPEC.md`、`NATIVE_DESKTOP_SPEC.md`。

## 聊天背景个性化：按人 / 所有聊天 / 相册自定义（2026-11-11）

用户需求（原话）：

> 「这个聊天框背景应该也可以定制：不同人可以有不同聊天框，也可以有聊天背景，也可以用同一个聊天背景。
> 具体取决于用户设置什么样的聊天背景，你应该让用户可以自己设置。」

设计：

| 需求 | 实现 |
|---|---|
| 不同人不同聊天框 | 每个会话单独存一份背景覆盖，互不影响（苏晚=暮色、陈默=雾、群聊=暖沙…） |
| 所有聊天同一个背景 | 「所有聊天」默认背景；没单独设置过的会话自动用它；一键「把这套背景用到所有聊天」把它设成默认并清掉所有单独设置 |
| 用户自己设置 | 8 张预置壁纸 + 「从相册选择」自己的图（客户端压缩）+ 跟随主题 / 恢复默认 |
| 入口 | 聊天页右上角「聊天背景」按钮（有单独设置时带小红点）；手机与窄屏收进「⋯」菜单；设置 → 聊天样式 → 聊天背景（只设所有聊天） |

改动：

| 改动 | 说明 |
|---|---|
| 数据模块 | 新增 `app/src/chatBackground.ts`：`{ global, conversations, images }` 存 `localStorage["paopao-chat-background"]`；解析顺序「会话单独设置 > 全局默认 > 跟随主题」；旧版气泡样式里的 `chatBg` 首次启动自动迁移；其它标签页实时同步 |
| 壁纸 CSS | 新增 `app/src/chatBackground.css`（689 行）：8 张预置（雾/暖沙/薄荷/樱粉/纸感/暮色/夜色/极光）；浅色 5 张跟随外观（含跟随系统深色与极夜皮肤的加深版）；深色 3 张永远深色并覆盖整套聊天 token；`.chat`、面板缩略图 `.cb-wall`、预览 `.cb-preview` 三处共用同一套画法 |
| 真实生效 | 修掉旧版全局背景在默认/纸感等皮肤下被 `.message-scroll` 白底吃掉的根因；聊天头部 / 输入区改半透明 + blur，壁纸从头部铺到输入框；聊天区次要文字（日期/状态/副标题）在壁纸上统一压到 ≥4.5:1 |
| 自定义图片 | 长边 ≤1800、JPEG 逐档压缩到 ≤1.2MB data URL；按外观写死实色 scrim（浅 56–66% / 深 72–80%，不再用半透明 `--surface`，修掉玻璃深色下压不住亮图的问题）；最多 8 张，超限或写盘失败自动淘汰最旧；拒绝非位图 data URL |
| 面板 UI | 新增 `app/src/components/ChatBackgroundModal.tsx` + `chatBackgroundModal.css`：两栏 xl 面板 —— 作用范围分段（仅「苏晚」/所有聊天）+ 真实预览 + 8 预置与相册卡片网格 + 当前值/继承提示 + 一步「把这套背景用到所有聊天」；取消 / ESC / 遮罩还原快照，完成只关闭；手机底部抽屉单列 3 列卡片、无横向溢出 |
| 入口接线 | `ChatView.tsx` 头部按钮 + 「⋯」菜单项 + `.chat` 上写 `data-chatbg` / `--cb-wall-image`；`App.tsx` 记录入口来源（聊天页=当前会话，设置=只设所有聊天）；`ChatStyleModal.tsx` 旧的 4 个全局背景按钮换成「所有聊天 · <当前背景>」入口行；`bubbleStyle.ts` 停止写 `<html data-chatbg>`（避免旧全局背景盖住按人设置） |

验证（构建 `mwbrb8gd-3t3o5i` 冻结快照；`scripts/test-chat-background.mjs` 为新增 E2E）：

| 项 | 结果 |
|---|---|
| 类型检查 | app / server `tsc --noEmit` 0 错误 |
| 服务端测试 | 230 pass / 0 fail |
| E2E（127 项断言） | **0 blocker / 0 major**；6 条 minor 是脚本在「普通模式·不显示已读」的会话里找不到 `.message-status`（其它会话改了已读展示口径，非本功能问题） |
| 视觉审计（8 主题浅/深 × 预置/图片/关系模式 + 面板 + 手机，368 项） | **0 blocker / 0 major**；3 minor 为改版前既有的中性色气泡对比度（跟随主题同样存在） |
| 对比度 | 浅色壁纸最低 4.8、深色壁纸最低 6.3；默认深色主题日期文字 13.12:1；自定义图最坏情况（纯白/纯黑图 × 浅/深 × 玻璃/默认）全部 ≥4.5（最低 5.14） |
| 背景真实生效 | 10 套主题配置 × 8 预置下 `.message-scroll` 背景 alpha 全 0；`default` / `paper` 等非玻璃皮肤也生效；面板缩略图/预览与聊天区 computed 画法一致（25/25） |
| 与并行改动共存 | 验收期间另一个会话新增了 `dark.css`（加载顺序在聊天背景层之后、选择器到 (1,5,0)），会覆盖默认深色主题的聊天背景和日期颜色；聊天背景层统一加 `#root:not([data-cb-guard])` 特异性守卫后，4 个重点检查重新全绿（日期 13.12/13.31/12.16:1、自定义图背景正确替换） |
| 截图 | `dsh-scratchpad/chat-background/final-shots/`（按人不同背景、面板桌面/手机/深色）、`verify/shots/after-*.png`（27 张 E2E）、`after-audit-*.png`（32 张审计）、`baseline-*.png`（26 张改版前） |

已知边界：聊天背景保存在本机（和气泡样式一致），换设备需重新设置；相册图不上传服务端，受 localStorage ~5MB/8 张限制；
气泡样式仍是全局的，「每个联系人不同气泡」需要另做一层按会话覆盖。

相关文件：`app/src/chatBackground.ts`、`app/src/chatBackground.css`、`app/src/components/ChatBackgroundModal.tsx`、
`app/src/chatBackgroundModal.css`、`app/src/components/ChatView.tsx`、`app/src/App.tsx`、
`app/src/components/ChatStyleModal.tsx`、`app/src/bubbleStyle.ts`、`app/src/main.tsx`、
`scripts/test-chat-background.mjs`、`CHAT_BACKGROUND_SPEC.md`。

## 聊天背景优先级提到最高 + 入口放到主题页最前（2026-11-11 补充）

用户要求：「不管其他主题是什么样，你这个主题的优先级是最高的，最后放在主题的最优先页面。」

| 改动 | 说明 |
|---|---|
| 加载顺序 | `main.tsx` 里 `chatBackground.css` / `chatBackgroundModal.css` 移到所有主题与皮肤层最后（在 `glass/themes/device/avatar/assistant/bubble/chatStyle/relationship/customRelationship/shortcuts/install/resize/dark/native/ai` 之后） |
| 特异性守卫 | 保留 `#root:not([data-cb-guard])` 锚点：即使以后新增皮肤层用更高特异性写 `.chat` 背景，用户自己选的聊天背景仍胜出 |
| 主题页入口 | 设置 → 主题 分组最上面新增「聊天背景」行（`data-testid="settings-chat-background"` / `settings-open-chat-background`）：当前背景缩略图 + 名称 + 「最高优先级，压过所有主题」说明 + 设置按钮，点开就是聊天背景面板（所有聊天作用域） |
| 主题切换 | 运行时切换 8 套主题不重置用户背景（验证脚本实测 `data-chatbg` 保留） |

验证（构建 `mwbs9sdy-7fw7wv`）：

- 8 套主题 × 浅色/深色 = 16 种组合：设「极光」后 `.chat` computed 背景全部是极光壁纸（不是主题背景），`.message-scroll` 全透明、0 console/pageerror；
- 运行时点主题卡切换：`data-chatbg` 保持不变；
- `tsc app/server` 0 错误；服务端测试 234/234；`scripts/test-chat-background.mjs` **128/128 通过**；
- 线上 `paopao0515.com` 已发布 `mwbs9sdy`：midnight / paper / glass 三种主题下实测用户「暮色」背景均生效、消息区透明、0 报错；
- 截图：`dsh-scratchpad/chat-background/final-shots/settings-theme-{glass-light,default-dark}.png`。

相关文件：`app/src/main.tsx`、`app/src/components/SettingsModal.tsx`、`app/src/App.tsx`、`app/src/chatBackgroundModal.css`。

## 贴纸四角「黑框」：主题层把气泡底色画到了表情 / 图片 / 文件气泡上（2026-11-11）

用户反馈（截图：毛玻璃主题 · 亮色外观 · 金属气泡材质）：

> 「你看一下，这个表情包有bug：它旁边有黑框，在亮色模式下。」

| 项 | 内容 |
|---|---|
| 症状 | 聊天里自己发出的贴纸/表情包四角露出一圈深色描边（毛玻璃主题下是 `#3d95ff → #0a7bff` 蓝色渐变，亮色背景上看着像黑框）；图片、文件消息同样，接收方看对方贴纸也一样。深色外观下同样存在。 |
| 根因 | 图片 / 文件 / 表情消息用的 `.message-bubble.media-bubble` 约定「只负责布局、不画底」（`styles.css` 里 `background: transparent`）。但主题层里几条「自己的气泡」规则特异性更高，把底色重新铺回气泡：毛玻璃 `:root[data-skin="glass"] .message-row.own .message-bubble`（0,5,0，蓝渐变 + 蓝光阴影）、深色层 `:root[data-resolved-appearance="dark"]:not([data-skin]):not([data-bskin]) #root .chat .message-row.own .message-bubble`（1,8,0）、非默认主题情侣会话的 `--couple` 底色（0,9,0）。贴纸卡片圆角是 22%（≈29px），气泡圆角只有 17–18px，四角就露出气泡底色。用户当时的组合是毛玻璃主题 + 金属气泡材质，所以贴纸四角是毛玻璃蓝。 |
| 修复 | `app/src/styles.css`：在原有 `.message-bubble.media-bubble` 复位之后追加一条更高优先级的复位——`html:root #root .chat .message-row.own / .other .message-stack > .message-bubble.media-bubble:not(.bubble-art)`，固定 `padding/border/background/box-shadow`。语音气泡带 `.bubble-art`，材质仍由气泡材质层负责，不在复位范围内。 |
| 验证 | 新增 `scripts/test-sticker-frame.mjs`（`pnpm test:sticker-frame`）：8 套主题 × 2 种气泡材质 × 深浅外观 = 32 组，检查自己的贴纸气泡、图片/文件气泡、对方贴纸气泡必须完全透明，且语音气泡材质保留。修复前基线构建 **30/32 组带底色**（毛玻璃蓝、情侣玫瑰、黑白灰…），修复后 **32/32 通过**；生产 8787（`mwbshixv`）复跑 32/32 通过，`tsc -p app` 0 错误。前后对比截图 `dsh-scratchpad/sticker-bug/final/before-after-compare.png`。 |
| 备注 | `scripts/test-stickers.mjs` 在桌面端跑不到第 60 行：新版输入条把「表情包」独立按钮隐藏了（`display:none`，表情面板改由「表情」按钮打开），修复前后表现一致，属既有脚本与新 UI 的偏差，不在本次修复范围。 |

## 主页搜索栏接入聊天记录搜索 + 点击定位高亮（2026-11-11）

用户要求：**主页（会话列表侧栏）那个搜索框要能搜聊天记录**，而且点结果能直接看到那条消息。

### 背景 / 原限制

| 现状 | 说明 |
|---|---|
| 搜索面板只搜「会话名 + 最后一条消息摘要 + 功能名」 | 后端 `GET /api/search/messages`（`server/src/db.ts: searchMessages`）与客户端 `api.searchMessages()` 其实早已存在，但前端零调用；`KEYBOARD_SPEC.md` 把「消息搜索仍是『摘要级』、不搜历史消息」写成了已知限制 |
| 没有任何「跳到历史消息」的入口 | 聊天记录只能靠手动向上翻页；截图 / 引用定位只有「点引用条跳原消息」这一条局部路径 |
| 功能入口召回质量差 | 只有 11 项且只按名称匹配，搜「主题 / 深色 / 密码」都找不到「设置」 |

### 这轮改了什么

| 范围 | 内容 |
|---|---|
| 搜索面板（`app/src/components/SearchPalette.tsx`） | 一个输入框同时搜 会话 / **聊天记录** / 功能：输入变化后 220ms 防抖请求 `api.searchMessages(q, { limit: 30 })`，请求序号 token 丢弃过期响应；组内骨架行 `palette-messages-loading`、失败行 `palette-messages-error`（不可选中、不影响另外两组）；分组顺序 会话 → 聊天记录 → 功能，配额 4 / 4 / 3、总数封顶 10；聊天记录行带 `data-testid="palette-message-item"`、`data-kind="message"`、`data-message-id` / `data-conversation-id`，摘要命中词 `<mark>` 高亮；空查询不发请求、不显示聊天记录组 |
| 跳转定位（`app/src/App.tsx` + `app/src/components/ChatView.tsx`） | 点击 / Enter 聊天记录结果 → `openMessageHit`：关闭面板、打开目标会话（不在列表里先刷新 bootstrap）、按「距最新 <100 条取最新一页，否则 `before=hitSeq+26, limit=51` 取命中前后窗口」加载 → `ChatView` 按 `focusMessageId` 找到 `[data-message-id]` 节点，`scrollIntoView({block:"center"})` + `.message-highlight`（复用 1.6s 高亮动画），2s 后移除并回调清空；节点未渲染 50ms 重试约 1s，不弹错误 |
| 功能入口（`App.tsx` `paletteActions`） | 11 项扩到 15 项（审核中心仅管理员），新增 `keywords` 同义词：主题 / 深色 / 密码 / 壁纸 / 气泡 / 情侣 / 纪念日… 都能召回对应功能 |
| 文案 | 侧栏搜索框、面板 placeholder / aria-label、快捷键注册表、帮助面板统一为「搜索会话、好友、聊天记录或功能」 |
| 后端（`server/src/db.ts` `searchMessages`，由后端契约测试发现并修复） | 两个真实缺陷：① **文件传输助手会话命中时整个接口 400**——可见性过滤对 assistant 会话调用 `getPeer` 抛「只有单聊支持此操作」，改为只对 direct 会话做拉黑判断、助手 / 群聊直接可读（`conversationTitleFor` 也单独给助手标题）；② **拉黑会话泄漏**——被拉黑双方仍能搜到这段单聊的历史消息（返回点开就 403 的幽灵结果），改为按读取权限同一口径过滤不可读会话。另外统一 `LIKE` 通配符转义并排除已撤回 / 仅自己删除 / 系统消息 |

### 测试证据（2026-11-11 实跑）

| 项 | 结果 |
|---|---|
| `node --test server/test/*.test.ts` | **262 / 262 通过**；其中新增 `server/test/message-search.test.ts` 26 项：命中 / 倒序 / 跨会话隐私 / 退群 / 拉黑 / 助手标题与类型 / 备注标题 / LIKE 转义（`%` `_` `\`）/ limit / 撤回 / 仅自己删除 / 系统消息 / seq 定位窗口 |
| `scripts/test-search.mjs`（新增，独立 18973 + 全新 `.data/search-e2e.db`） | **51 / 51 通过**，连跑两遍全绿：预置「被 110 条新消息挤出最新 100 条」的历史关键词 → 面板「聊天记录」分组 + `<mark>` 高亮 + 点结果定位高亮（窗口 30 条 ≤ 51 且不含最新消息）→ 功能召回（主题→设置、聊天背景）→ 混合结果 ↑↓ / 输入法保护 → 空态与清空 → 手机 390×844 无横向溢出 → 深色；0 pageerror / console error |
| `scripts/test-keyboard.mjs` | **63 / 63 通过**（含更新后的搜索面板断言：聊天记录骨架行 / 命中行 / 键盘选中同步） |
| 构建 + 类型检查 | `node scripts/build.mjs`、`tsc -p app`、`tsc -p server` 全绿 |
| 截图 | `shots/search-01-palette-empty.png` … `shots/search-10-dark-palette.png`（10 张，清单见 [SEARCH_SPEC.md](SEARCH_SPEC.md) §8） |

### 已知限制

- 关键词只匹配消息里保存的文本（图片 / 语音 / 文件按占位描述匹配），没有全文索引、OCR 与语音转写；
  服务端按时间倒序最多返回 30 条，面板展示前 4 条，更早的命中需要加词缩小范围。
- 跳转窗口约命中前后 25 条；可继续向上翻更早记录，但没有按日期跳转、没有聊天头部会话内搜索 / 结果上下条切换。
- 搜索面板每次打开不保留上次查询（既有键盘规格：减少状态干扰）。

相关文件：`app/src/components/SearchPalette.tsx`、`app/src/App.tsx`、`app/src/components/ChatView.tsx`、
`app/src/components/Sidebar.tsx`、`app/src/shortcuts.ts`、`app/src/components/ShortcutHelp.tsx`、
`server/src/db.ts`、`server/test/message-search.test.ts`、`scripts/test-search.mjs`、`scripts/test-keyboard.mjs`、
[SEARCH_SPEC.md](SEARCH_SPEC.md)、[KEYBOARD_SPEC.md](KEYBOARD_SPEC.md)。

## 连续发送的消息贴在一起：间距规则是死选择器，实测 0px（2026-11-11）

用户反馈：

> 「连着发送消息，之间要隔一段距离。」

| 项 | 内容 |
|---|---|
| 症状 | 林一在和陈默的单聊里连发 3 条（「在吗？」「下午有空的话，」「一起下楼喝杯咖啡？」），三个蓝色气泡上下边缘直接相接、看不出边界，连起来像一整块色块；手机 390×844 同样。会话里换人（对方 → 自己）同样贴着。 |
| 根因 | `app/src/components/ChatView.tsx` 里每条消息外面还有一层包裹 `div`（为了把「昨天 / 今天」日期分隔和消息绑在同一个 key 上），真实 DOM 是 `.message-scroll > div > .message-row`。`app/src/native.css` 里写的连续消息规则是 `.message-row + .message-row { margin-top: 3px }`、换人 12px —— `.message-row` 从来不是兄弟节点，这两个 `+` 选择器**一次都没命中过**；同时 `.message-row { margin: 0 }` 又把 `apple.css` 给气泡留的 7px 抹掉。`.message-scroll` 是 `display:flex; flex-direction:column`，flex 项之间也不会发生 margin 合并，所以相邻消息的实际间距是 **0px**（RESTRAINED_NATIVE_SPEC 里「连续消息 3px、换人 12px」的描述与实现不符，本次一并更正）。 |
| 修复 | ① `ChatView.tsx`：给四种消息包裹层（普通 / 系统 / 通话记录 / 已撤回）加 `className="message-unit"`；② `native.css`：间距改落在包裹层——`.message-unit + .message-unit { margin-top: 10px }`，换人时 `.message-unit:has(> .message-row.own) + .message-unit:has(> .message-row.other)`（反向同理）为 16px，保留原来「同人更紧、换人更松」的层级；「对方正在输入」没有包裹层，用 `.message-unit + .message-row` 补 10px。`.message-row { margin: 0 }` 保留。 |
| 验证 | 同一批消息、同一会话的冻结对比：修复前相邻间距 **0 / 0 / 0px**（连发 3 条）与 **0px**（换人）；修复后 **10 / 10px**（连发）、**16px**（换人），桌面 1440×960、手机 390×844、深色外观、林一↔苏晚情侣会话都是同一组值；对照图 `dsh-scratchpad/msg-spacing/before-after-compare.png`，过程截图同目录 `before-*.png` / `after-*.png` / `couple-*.png` / `dark-*.png`，0 pageerror、0 console error。新增回归 `scripts/test-message-spacing.mjs`（`pnpm test:message-spacing`）：林一 ↔ 陈默现发「对方 1 条 + 自己连发 3 条」，断言包裹层存在、`.message-row` 自身 margin 为 0、换人 16px / 连发 10px（容差 0.6px），桌面 + 手机 **25 / 25 通过**，截图 `shots/msg-spacing-desktop.png` / `shots/msg-spacing-mobile.png`；`node scripts/build.mjs` 通过，`dist` 与线上 8788 静态资源已更新。 |
| 备注 | 本次没改气泡圆角策略：同一个人连发的每个气泡尾巴侧仍是 6px 小圆角，加了间距后每颗气泡看起来是独立的「小尾巴」，与 iMessage 分组观感一致；如果后续想只让一组里的最后一条带尾巴，需要再单独调整（涉及 9 套气泡材质层，未纳入本次范围）。`tsc -p app` 目前有一个与本次无关的既有错误（`app/src/components/AiAutoReplyModal.tsx:245`，`AiProviderId` 的 `custom` 不能赋给三选一枚举），本次未动该文件。 |

相关文件：`app/src/components/ChatView.tsx`、`app/src/native.css`、`scripts/test-message-spacing.mjs`、
`package.json`、[RESTRAINED_NATIVE_SPEC.md](RESTRAINED_NATIVE_SPEC.md)。


## 「用你自己的 API」用户不会填：地址/模型自动填好 + 粘错自动纠正（2026-11-11）

用户反馈（截图：AI 自动回复 →「AI 额度：用你自己的 API」）：

> 「自动填一下，然后用户有可能不会填。」

截图里用户把**密钥管理页面** `https://platform.deepseek.com/api_keys` 填进了「接口地址」，
模型名只写了 `deepseek` —— 普通用户面对 BYOK 表单的典型错法，而且「测试连接」只会给一句笼统失败。

| 项 | 内容 |
|---|---|
| 症状 | 表单默认是空的，用户不知道「接口地址 / 模型名」该填什么、Key 去哪拿；填错后没人告诉他错在哪（截图那次如果直接保存，AI 会一直不可用） |
| 根因 | 把只有开发者才懂的字段直接暴露给普通用户：没有默认值、没有拿 Key 的入口、没有对「密钥页面 / Key 与地址粘反 / 服务商名当模型名」这些真实错法的识别；服务端也只做格式 / SSRF 校验，不帮用户整理 |
| 修复 | 新增 `shared/aiProviders.ts`：DeepSeek / OpenAI / Kimi 预设（接口地址、合法模型列表、拿 Key 页面），地址归一化（补 https、去 `/chat/completions`、密钥页面 → 接口地址、裸域名 → `/v1`），以及 Key / 地址粘错栏识别；**前端表单与 `validateEndpoint()` 共用这一份**。表单默认按 DeepSeek 自动填好地址和模型，预设模式地址只读、模型下拉，带「去 XX 复制 Key ↗」直达链接；粘错内容自动归位并给一句人话说明；服务端对「模型名只写服务商名」返回「模型名要写具体模型，DeepSeek 一般填 deepseek-chat」；点弹窗底部「保存」也会先保存刚粘的 API 配置，避免两颗保存按钮把 Key 弄丢 |
| 验证 | 新增 E2E `scripts/test-ai-config.mjs`（`pnpm test:ai-config`，独立 18974 + 全新库 + 假 Key，不进演示库、不烧额度）：**52 / 52 通过**，覆盖自动填好 / 换服务商 / 只读预设 / 密钥页面纠正 / Key↔地址换栏 / 只填 Key 保存 / 回显 / 清除 / 底部保存 / 手机 390×844 无横向溢出 / 深色底色 / 0 pageerror；新增 `server/test/ai-config.test.ts` 11 项（归一化 + 服务端仍拒绝 http / 内网 / 查询参数，自动纠错不绕过 SSRF）；全量服务端 **283 / 283**；`tsc -p app` / `tsc -p server` 0 错误；截图 `shots/ai-config-01-autofilled.png` … `ai-config-06-dark.png`，线上实测截图 `shots/ai-config-07-production.png`；线上 `paopao0515.com` 已发布（`mwbucukk-6r390r`，16:12；实测自动填好 + 只粘 Key 能保存，验证用的假 Key 已清除） |
| 备注 | 自动纠错刻意不碰 `http://`、内网地址、查询串，这些仍由服务端 400 拒绝；预设只有 DeepSeek / OpenAI / Kimi 三家，其它兼容服务走「自定义」，新增服务商只改 `shared/aiProviders.ts` 一处。上一节提到的 `tsc -p app` 既有错误就是 `app/src/components/AiAutoReplyModal.tsx:245`（`CUSTOM_PRESET_ID` 被标成联合类型导致 TypeScript 收窄失效），已在本轮一并修掉 |

相关文件：`shared/aiProviders.ts`、`server/src/ai/userConfig.ts`、`server/test/ai-config.test.ts`、
`app/src/components/AiAutoReplyModal.tsx`、`app/src/ai.css`、`scripts/test-ai-config.mjs`、
[AI_ASSISTANT_SPEC.md](AI_ASSISTANT_SPEC.md)。

## 通话添加提示音 + 不在浏览器页面也能接到电话（2026-11-11）

用户要求：

> 「通话添加提示音，不在浏览器页面可以接到电话。」

| 项 | 内容 |
|---|---|
| 背景 | 以前来电只有页面内来电界面和画面，没有任何提示音；用户切到别的标签页 / 别的软件，或把桌面版窗口收进 Dock 之后，完全不知道有人打进来。浏览器后台标签页不会响，桌面版窗口隐藏时也没有系统通知。 |
| 改了什么（铃声） | 新增 `app/src/callAlerts.ts`：Web Audio 程序合成铃声，不加载任何音频文件。1:1 来电是两声「叮咚」循环（约 2.8 秒一轮），群语音/群视频是更明亮的琶音（约 3 秒一轮）以区分；自己呼出时是低音量回铃音（450Hz，约 3.2 秒一声）。前瞻调度器提前 20 秒把音符排进 AudioContext 时间轴，后台标签页定时器被节流也不断音；停止时 0.12 秒淡出，`<html>` 上写 `data-call-alert` 状态供样式/测试观察。 |
| 改了什么（后台提醒） | 页面失焦 / 窗口隐藏 / 桌面版隐藏或最小化时，额外弹系统通知 + 标签页标题闪烁（浏览器走 Web Notification，macOS 桌面版走主进程通知中心）；只发一次，接听/拒接/挂断/超时/回到页面后撤掉。多标签页用 Web Locks 选主、BroadcastChannel 互报活跃，只有主标签页响铃/弹通知，任意标签页在前台时不重复弹。 |
| 改了什么（桌面版与设置） | `electron/main.ts` / `electron/preload.ts`：来电通知独立分组 `paopao-call`、Dock `critical` 弹跳直到回到泡泡、点通知恢复窗口并打开会话、`autoplayPolicy: "no-user-gesture-required"` 保证后台/隐藏时铃声照常播。设置 →「消息提醒」新增「通话提醒」开关（默认开启，存 `paopao:notification-prefs.callAlerts`），和消息提醒总开关互相独立；浏览器里开启时顺手申请通知权限，被拒时提示只能响铃。 |
| 验证 | 见 [CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md) 测试小节与 `scripts/test-call-alerts.mjs`（`pnpm test:call-alerts`）：正式 Playwright 回归 **67 / 67 通过、耗时 71.8–73.8s（两次独立实跑）**；Electron 桌面版 dry-run **7 / 7**，独立验证者用真实主进程补证 **9 / 9**；server 全量 **300 / 300 通过**。明细见下方测试证据。 |

<!-- TEST-EVIDENCE:START -->
- **正式 Playwright 回归** `scripts/test-call-alerts.mjs`（`pnpm test:call-alerts`）：**67 / 67 通过，耗时 71.8–73.8s（两次独立实跑：Lead 73.8s、独立验证者 71.8s）**；test-author 连续 3 次全绿（exit 0），浏览器 0 pageerror / console error；覆盖 1:1 前台响铃 + 接听/挂断停铃 + 回铃音、拒接、后台通知 + 标题闪烁与撤销、点通知打开来电人会话、设置开关持久化（刷新仍关、重开恢复）、群来电、同账号双标签选主与接听同步停铃（其中「关闭 leader 后其余标签页接替响铃」未覆盖，列为后续补测项；详见 [CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md) §7 与 TEST-EVIDENCE）。
- **Electron 桌面版 dry-run**：Lead 手动 `node scripts/build-desktop.mjs` 后真实主进程 dry-run，后台（窗口 blur / hide）来电收到 `kind=call` 通知、标题/正文正确、`windowFocused=false`，接听后 `paopao-call-<会话 id>` 被清除，**7 / 7 通过**；独立验证者用真实主进程另做补证 **9 / 9 通过**。
- 服务端未改 `server/src`；独立验证复跑全量 `node --test server/test/*.test.ts` **300 / 300 通过**，此前并行会话 WIP 期间出现的 2 条顺序相关超时未复现（属并行会话临时现象，已随该 WIP 收尾消失）。
- 截图：`shots/call-alerts-01-incoming-foreground.png`、`call-alerts-02-notification-opened-chat.png`、`call-alerts-03-settings-call-alerts.png`（桌面版设置页「通话提醒」开关）、`call-alerts-04-group-incoming.png`、`call-alerts-05-multitab-b1.png`、`call-alerts-05-multitab-b2.png`；独立验证者重拍清晰版设置页 `shots/call-alerts-verify-settings.png`。
<!-- TEST-EVIDENCE:END -->

已知限制：本功能只覆盖页面内 / 页面在后台的提醒，页面完全关闭或电脑睡眠时要靠离线推送（Web Push / APNs，
见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md) 与设置里的「离线来电提醒」；是否可用取决于部署与浏览器 / 服务端推送配置，
不在本功能范围内，也不代表所有环境已验证可用）；iOS Safari 标签页内不支持 Web Notification，只能响铃 + 标题闪烁；
页面刚加载、用户还没进行任何点击时浏览器可能拦截自动播放；系统勿扰 / 静音模式由系统设置决定。
完整清单见 [CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md) 第 8 节。

相关文件：`app/src/callAlerts.ts`、`app/src/hooks/useCallAlerts.ts`、`app/src/notifications.ts`、
`app/src/App.tsx`、`app/src/components/SettingsModal.tsx`、`electron/main.ts`、`electron/preload.ts`、
`scripts/test-call-alerts.mjs`、[CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md)。

## 多账号切换：登录过的账号一键切（2026-11-11）

用户要求：「加用户登录过的用账号切换功能。」

### 背景

| 现状 | 说明 |
|---|---|
| 一台设备只有一个登录态 | token 存 `localStorage.paopao_token`，退出登录 = 清掉它，换账号必须重新输手机号 / 密码；登录页只记住上次手机号（`paopao_last_phone`） |
| 桌面版只能开新窗口 | 菜单「文件 → 新建聊天窗口（切换账号）」用独立浏览器会话分区，两个账号各占一个窗口；窗口内没有切换账号入口 |
| 服务端 token 是无状态 HMAC | 30 天有效；改密 / 重置密码会 bump `session_epoch` 让旧 token 失效，天然适合本机保存多份 token |

### 这轮改了什么

| 范围 | 内容 |
|---|---|
| 本机账号存储 `app/src/accounts.ts`（新） | `paopao_accounts` 版本化 JSON，最多 6 个账号；每条 = 资料快照（id / 手机号 / 昵称 / 头像色 / 头像 URL）+ token + `savedAt` / `lastUsedAt`，token=null 表示需重新登录。`rememberAuth` / `rememberCurrentSession` / `refreshAccountProfile` / `activateSavedAccount` / `signOutAccount` / `forgetAccount` / pending 登录提示 / `SESSION_CHANGED` 事件；localStorage 读写全部 try/catch 兜底 |
| token 校验 `app/src/api.ts` | export `TOKEN_STORAGE_KEY`；新增 `fetchUserWithToken(token)`：带 Bearer 打 `GET /api/me`，401/403 只标记目标账号失效，**不清理当前活跃 token**（避免切换失败把正在用的账号踢下线） |
| Root 会话重挂载 `app/src/Root.tsx` | `<AppLoader key={token}>`；监听 `SESSION_CHANGED` + `storage(paopao_token)` —— 切换账号后整个 App 重新挂载、重新 bootstrap，会话 / 未读 / 朋友圈 / 通话 / 通知角标全部换人且不串号；同浏览器多标签切换会一起跟随 |
| 登录页 `app/src/components/AuthScreen.tsx` | 顶部「最近登录」区块（复用登录页 `.demo-*` 样式，不改首屏关键 CSS）：ready 行一键进入、needs-login 行预填手机号 + 聚焦密码框；显示 pending 提示；跨标签刷新账号列表；登录页不提供删除入口 |
| 切换弹窗 `app/src/components/AccountSwitchModal.tsx`（新）+ `accountSwitch.css`（新） | 当前账号「当前」徽标并禁用；其余行一键进入 / 需密码；「移除」二次确认只删本机记录；「添加账号」保留当前账号 token 回登录页；失败 / 网络错误提示 |
| 设置页 `app/src/components/SettingsModal.tsx` | 新增「切换账号」行（本机已记住 N 个账号）；退出登录加 testid 并补语义脚注 |
| App 编排 `app/src/App.tsx` | `accountSwitchOpen` 独立弹窗状态（可从设置页叠一层打开）；⌘K 功能入口「切换账号」；logout = `signOutAccount` + `clearToken` + `SESSION_CHANGED`；注销 = `forgetAccount` + logout；`applyBootstrap` 记住当前账号；App 内登录链路统一 `rememberAuth` |

### 行为规则

- 登录成功（密码 / 验证码 / 注册 / 重置）→ 记住账号 + 本次 token。
- 点「一键进入」→ `GET /api/me` 校验保存的 token：有效就写回活跃 token 并整体重挂载；过期就清该条 token、回登录页预填手机号并聚焦密码框。
- 「退出登录」→ 保留账号资料、清本机 token（下次要重新输密码）；公共电脑请退出后再「移除」。
- 「添加账号」→ 当前账号 token 保留在列表，回登录页再登一个；登录后可以一键切回。
- 上限 6 个，超了替换最久未用的（当前账号永远保留，同手机号换新 id 时旧记录自动清掉）。

### 测试证据（2026-11-11 实跑）

| 项 | 结果 |
|---|---|
| 构建 + 类型检查 | `node scripts/build.mjs` 通过；`tsc -p app` / `tsc -p server` 0 错误 |
| 服务端回归 | `node --test server/test/*.test.ts` **283 / 283 通过**（本次无服务端接口改动，纯回归） |
| E2E | 新增 `scripts/test-account-switch.mjs`（`pnpm test:account-switch`）：独立 18974 服务 + 全新库 + 独立构建，**99 项断言 × 2 轮全过**，0 pageerror / console error；14 条验收标准全覆盖，20 张截图 `shots/account-switch-01…20.png`；报告 `dsh-scratchpad/account-switch-verify.md` |
| Lead 冒烟 | 29 项主链路（登录 → 添加账号 → 一键切回 → 退出 → 需密码预填 → 移除 → 坏 token 过期 → 手机 390 布局）全过 |
| 独立回归 | `dsh-scratchpad/account-switch-regression.md`（键盘 ⌘K 63/63、忘记密码 / 改密 / 密保链路、深色 + 毛玻璃主题与手机布局） |

### 已知限制 / 不做

- 切换不二次验证：这是本机「记住登录」级别的便利功能，token 明文存 localStorage；共用电脑请退出登录并移除账号。
- 没有服务端「登录设备列表 / 远程下线」；「退出登录」只删本机 token，不撤销服务端 token（和改动前一致，改密 / 重置密码才会吊销旧 token）。
- 桌面版每个窗口使用独立浏览器会话分区，最近登录列表按窗口独立；「文件 → 新建聊天窗口（切换账号）」方式不变。
- 最多 6 个，不保存明文密码，不做「自动登录 / 记住密码」。

相关文件：`app/src/accounts.ts`、`app/src/api.ts`、`app/src/Root.tsx`、`app/src/App.tsx`、
`app/src/components/AuthScreen.tsx`、`app/src/components/AccountSwitchModal.tsx`、
`app/src/components/SettingsModal.tsx`、`app/src/accountSwitch.css`、`app/src/main.tsx`、
`scripts/test-account-switch.mjs`、[ACCOUNT_SWITCH_SPEC.md](ACCOUNT_SWITCH_SPEC.md)。

## 双方同时互打 / 对方忙线：两边都显示「对方忙」（2026-11-11）

用户反馈：

> 「双方如果都在打电话，显示对方忙，不要不显示。」

| 项 | 内容 |
|---|---|
| 症状 | 两边同时点「视频通话」互打（或对方已经在通话中）时，呼叫方只闪一下「对方拒绝了通话」，另一方只看到「你正在通话中」，1.6 秒后两边通话界面一起消失、屏幕上和聊天里都不再显示原因；聊天记录还把这次忙线写成「对方已拒绝」。 |
| 根因 | ① 服务端 `inviteCall` 先判「自己是否在通话中」：双方同时互打时，先到的呼叫让后发起的一方也处于 ringing，于是后发起的一方被当成「你正在通话中」，真正的原因（对方忙）被盖掉；② 客户端被叫在忙线时自动发 `call:reject` 没带原因，服务端一律按「对方主动拒绝」广播，界面只能显示「对方拒绝了通话」。 |
| 修复 | ① `server/src/realtime.ts`：`inviteCall` 改为先判对方忙、再判自己，对方忙统一回 `409 对方忙，请稍后再拨`；`rejectCall` 接收 `reason: "busy"` 并原样带给呼叫方（`call:rejected.reason`），通话记录写 `busy` 状态；② `shared/callRecords.ts` 新增 `busy` 状态，`app/src/utils.ts` / `app/src/components/ChatView.tsx` 渲染「对方忙线未接 / 你正忙，未接来电」，不再显示「已拒绝」；③ `app/src/hooks/useCall.ts`：忙线自动拒接带 `reason: "busy"`，呼叫方收到后 overlay 显示「对方忙，请稍后再拨」并补一条 toast（overlay 只停留 1.6 秒，避免还没看清就结束）。 |
| 验证 | 新增服务端测试 2 项：双方互打时两边分别收到「对方忙」、`call:rejected.reason=busy`、`status=busy` 的通话记录，且拒接后呼叫已清理、可以重新发起；被叫已在通话中时第三方呼叫也会收到「对方忙」。`node --test server/test/api.test.ts` **68 / 68 通过**。`scripts/test-call.mjs` 新增「双方同时互打」回归（两个页面同时按下呼叫，并在各自页面阻塞 150ms 事件循环，保证两条 invite 都发出再处理来电）：两边 `.call-finished` 都显示「对方忙，请稍后再拨」，双方聊天记录为「对方忙线未接 / 你正忙，未接来电」，桌面 1280×860 实测 **39 / 40 通过**（唯一失败项「离线失败后 overlay 自动关闭」来自并行进行的离线来电响铃改造，与本次无关）；`tsc -p server` / `tsc -p app` 0 错误，截图 `shots/call-check-08-busy-caller.png` / `-callee.png`。之后又在当前最新源码上用独立端口 + 新库跑了聚焦端到端 `dsh-scratchpad/busy-e2e.mjs`：两边都显示「对方忙，请稍后再拨」、聊天记录分别为「对方忙线未接 / 你正忙，未接来电」、忙线拒接后还能重新发起并正常响铃，**5 / 5 通过**（截图 `shots/busy-e2e-a.png` / `-b.png`）；线上 `dist-release`（build `mwbvc02u-jb7dl1`）已包含本次前端修复，公网 API 在 16:40:39 重启并加载了 `realtime.ts` 的改动。 |
| 备注 | 忙线自动拒接仍然沿用服务端原有的 `call:reject` 事件，只是多带一个 `reason`；旧客户端不认识 `busy` 通话记录会回退成「记录已失效」，但页面版本检查会提示刷新，滚动发布时最长只影响一次页面生命周期。 |

相关文件：`server/src/realtime.ts`、`shared/callRecords.ts`、`app/src/hooks/useCall.ts`、
`app/src/utils.ts`、`app/src/components/ChatView.tsx`、`server/test/api.test.ts`、
`scripts/test-call.mjs`。

## 手机聊天页弹键盘后整页被顶出屏幕（iOS 26 Safari，2026-11-11）

用户反馈（截图：iPhone · iOS 26 Safari · 私密浏览，402×874 CSS 视口）：

> 「你修复一下手机版的这个」

| 项 | 内容 |
|---|---|
| 症状 | 聊天页一弹键盘，整个 App 被顶到屏幕上方：聊天头被顶出屏幕外、输入框悬在屏幕中部（约 y=270，屏幕上半部分），输入框下面到 Safari 浮动地址栏之间是一大块黑底，键盘（中文候选条）从约 y=538 开始。此时聊天头和输入框之间还夹着消息列表的尾部，看起来像「页面被从中间截断」。桌面浏览器、安卓 Chrome、iPad 都正常。 |
| 根因 | iOS Safari（含 26）弹键盘时，`visualViewport` 不只是**变矮**，还会把可视视口在布局视口内**整体下移**（`visualViewport.offsetTop > 0`，这里约 260px，值取决于键盘高度和输入框位置），让聚焦的输入框露在键盘上方。`app/src/device.ts` 原来只把 `visualViewport.height` 同步成 `--app-height`，没同步 `offsetTop`；而 `.chat` 在手机单栏是 `position: fixed; inset: 0`，仍按**布局视口**定位，于是整个聊天页相对屏幕向上平移了 offsetTop：聊天头出屏、输入框悬空，`.chat` 底部以下露出页面底色。布局高度本身（`--app-height` ≈ 538）是对的，所以不是「高度算错」而是「位置没跟」。 |
| 修复 | ① `shared/device.ts`：`DeviceEnvironment` 与 `DeviceSnapshot` 新增 `viewportOffsetTop / viewportOffsetLeft / viewportScale`（负数归零、四舍五入，非法 scale 回落 1）；② `app/src/device.ts`：读取 `visualViewport.offsetTop / offsetLeft / scale`，写入 `--app-offset-top` / `--app-offset-left` CSS 变量，并新增 `visualViewport` 的 **scroll** 事件监听——iOS 平移可视视口只发 scroll、不发 resize，原来那种「只监听 resize」的写法会漏掉这次平移；③ `app/src/device.css`：在 `html[data-keyboard="open"][data-viewport-shift="true"]` 时给 `.app-shell` 加 `transform: translate3d(var(--app-offset-left, 0), var(--app-offset-top, 0), 0)`，把外壳平移回可视视口的位置，同时让它成为 `.chat` / `.modal-overlay` / `.palette-overlay` / `.toast` / `.update-pill` 这些 `position: fixed` 子层的包含块；④ `data-viewport-shift` 只在 `offsetTop > 0` 时为 `true`，桌面 / 安卓 / iPad（offsetTop=0）的定位上下文保持原样，不引入副作用；⑤ 设备诊断信息（设置 → 复制设备信息）新增「可视视口位移 / 缩放」，客服排查时能直接看到。 |
| 为什么用 transform 而不是改 height | 高度已经正确（`--app-height` = 可视高度），错的是「固定层按哪个视口定位」。把外壳整体平移 offsetTop 后，外壳在布局视口里的位置 = 可视视口的位置，所有按外壳定位的固定层自然落回可视视口；同时 `transform` 建立的新包含块让弹窗 / Toast 也一起跟手，不会只有聊天页被修好。 |
| iOS 26「收键盘 offsetTop 不归零」 | Apple 开发者论坛有反馈 iOS 26 Safari / WebView 收键盘后 `visualViewport.offsetTop` 偶发不归零，导致固定层持续错位。这里的 CSS 只在 `data-keyboard="open"` 时应用平移，键盘收起后（`data-keyboard="closed"`）无论 offsetTop 残留多少都不会把界面顶上去；回归里专门模拟了「height 恢复 874、offsetTop 残留 260」这一态。 |
| 验证 | `server/test/device.test.ts` **15 / 15**（新增 1 组：offsetTop/offsetLeft/scale 进入快照、默认 0、负数/小数收敛、scale 非法回落）；`node --test server/test/*.test.ts` 全量 **300 / 300**；`tsc -p app` / `tsc -p server` 0 错误；`scripts/test-device.mjs` **12 / 12**（含原有「模拟软键盘 844→524」场景，offsetTop=0 时行为不变）；新增 `scripts/test-mobile-viewport.mjs`（Playwright，46 条断言）：用仓库里 16:43 的旧构建跑出**修复前 37/46 失败**（`--app-offset-top` 为空、app-shell 无 transform、`.chat.top-260 = -260` 聊天头出屏、`.chat.bottom-260 = 278` 输入框悬空，与用户截图位置吻合），换修复后的构建 **46/46 全绿**（538 高、平移 260、聊天页可视坐标 0..538、聊天头 0..60、输入框底贴 538），普通键盘（offsetTop=0）、iOS 26 收键盘残留 offsetTop、桌面 1440 三种场景也全绿，0 pageerror / console error；截图 `dsh-scratchpad/mobile-viewport-verify/compare-before-after-userview.png` 与 before/after 各 5 张。Lead 另用独立脚本模拟 Safari 平移做了前后对比：`dsh-scratchpad/mobile-bug/before-fix-simulated-pan.png` / `after-fix-simulated-pan.png`。 最终交付构建 `mwbvwmzl-mr2y5z`（16:56，Lead 用当前源码重建）在独立端口 + 全新库上复跑 `scripts/test-mobile-viewport.mjs` **46 / 46**、`scripts/test-device.mjs` **12 / 12**；线上 `dist-release`（build `mwbw272l-dpyyxz`，17:00:27）已包含本次修复：`https://paopao0515.com/assets/app.css` 里同时有 `--app-offset-top` 和 `data-viewport-shift` 规则、`chunk-FJT5ZQBS.js` 里有读取 `visualViewport.offsetTop` 的代码，公网 `/api/version` 200。 |
| 已知限制 | 键盘态下 `.app-shell` 成为 fixed 层包含块，审计（fixed-layer-auditor）记录了 4 条非阻塞 P2：搜索面板卡片底部被外壳裁约 190px（`shortcuts.css` 面板 max-height 仍按 dvh）、内容高于 614px 的高弹窗顶部会被裁（`max-height:92dvh` > `--app-height`，如发朋友圈卡实测裁 27px）、消息长按菜单 clamp 仍按 `window.innerHeight`、`createPortal` 到头像预览/会话菜单的层不随外壳平移（键盘保持弹出时头像预览顶部关闭按钮不可达）；建议下次迭代把这几处键盘态 max-height / clamp 改用 `--app-height` 或给 portal 根加同样平移。模拟是在桌面 Chromium 里覆写 `visualViewport.height/offsetTop` 完成的，不是真机；真机上 iOS 26 Safari 的浮动地址栏 / 表单辅助条会叠在页面底部，输入框最终落点可能还需要按真机截图微调（如果之后仍有遮挡，再按 `env(safe-area-inset-bottom)` 或额外底部留白处理）。另外老浏览器没有 `visualViewport` 时无法做平移补偿，行为与修复前一致。 |

相关文件：`shared/device.ts`、`app/src/device.ts`、`app/src/device.css`、
`server/test/device.test.ts`、`scripts/test-mobile-viewport.mjs`、
[DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md)。

## 通话提速 + 不在线也能接听（2026-11-11）

用户反馈：

> 「电话功能和视频通话功能应该加快。还有就是不在线用户为什么不能接听电话？你修改一下，让不在线用户也可以接听电话。」

| 项 | 内容 |
|---|---|
| 症状 | ① 给不在线的好友打电话立刻失败，提示「对方不在线，暂时无法呼叫」，进不了来电流程；对方重新打开 App 也收不到刚才的来电。② 第一次呼叫（尤其跨 NAT）要等 TURN 凭证，接通慢；群通话要等成员设备就绪才逐个协商。③ 页面 / App 关闭后完全收不到来电提醒。 |
| 根因 | ① `server/src/realtime.ts` 的 `inviteCall()` 直接对离线被叫抛 409；`handleConnection()` 上线后不补送内存里还在响铃的来电。② 客户端只在 `startCall()` 时才 `refreshIceServers(true)`；群通话 `gcall:accepted` 先 `await ensureMedia()` 再发 offer。③ 没有 Web Push，`sw.js` 只有空 fetch。 |
| 修复 | ① 服务端：删除离线 409，离线也建 Call（`offline` / `expiresAt`），`call:ringing` 带 `peerOffline` / `ringExpiresAt`；离线响铃保留 90s、在线 60s（环境变量即时读）；被叫上线（打开 App / 断线重连）时补送 `call:incoming(offline:true)`，群通话补送 `gcall:incoming(offline:true)`；超时写 `missed` 记录，被叫全程离线才补一条「未接来电」推送；已接通后断线给 10s 重连宽限。② 客户端：`useCall` 用 `ringExpiresAt` 计时，离线时显示「对方不在线，已发送来电提醒…」并跳过无效的提前 offer、等 accept 后再发（1.5s 没 answer 用 ICE restart 补发一次）；登录后 `prewarmIceServers` 预热 TURN；群通话改为先发 offer/answer、媒体后台 `replaceTrack`。③ 新增 Web Push：`server/src/push.ts`（VAPID、订阅、来电/未接推送、fire-and-forget）、`push_subscriptions` 表、`/api/push/*`、`app/src/push.ts`、SW `push`/`notificationclick`、设置「离线来电提醒」开关（含「发送测试推送」）。 |
| 验证 | ① 构建 + `tsc -p server` / `tsc -p app` 0 错误；`node --test server/test/*.test.ts` **300 / 300 通过**（含新增 `server/test/calls-offline.test.ts` 5 项、`server/test/push.test.ts` 9 项）。② 浏览器 E2E（独立构建 + 独立端口/库 + fake media）：`scripts/test-call-offline-answer.mjs` **24/24**（含登录后 ICE/TURN 预热、首呼 PC 已带 TURN）、`scripts/test-call.mjs` **46/46**（第 7 节改新语义，保留忙线用例）、`scripts/test-call-offline.mjs` **8/8**（重写为「从未上线」场景）、`scripts/test-group-call.mjs` **12/12**、`scripts/test-call-minimize.mjs` **30/30**，全部 exit 0，浏览器 0 未处理 pageerror。③ 截图：`shots/call-offline-answer-01…05.png`、`shots/call-offline-firstlogin-01…04.png`、`shots/call-check-07/08/09-offline-*.png`。 |
| 边界 | 浏览器完全退出 / 关机 / 睡眠收不到 Web Push（需要浏览器进程在线）；iOS 16.4+ 需「添加到主屏幕」为 PWA 才支持；服务端重启会丢内存响铃；未接来电只在会话留记录 + 一条推送；生产仍需 CallKit / VoIP Push / 厂商通道。详见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md) 第 8 节。 |

提速细节（本轮）：

- 登录后 `prewarmIceServers(me.id)` 预热 ICE/TURN（按账号去重、不阻塞 UI）；首次呼叫的 `RTCPeerConnection` 已带 TURN。
- 主叫振铃阶段提前生成 offer；被叫点接听后先 answer 建连、媒体后台 `replaceTrack`；对方离线时跳过提前 offer（服务端转发不出去会丢），accept 后再发，1.5s 没 answer 用 ICE restart 补发一次。
- 群通话并行协商：先建 audio/video transceiver 发 offer/answer，媒体就绪后 `replaceTrack`，不再 `await ensureMedia()`。
- 响铃计时以服务端 `ringExpiresAt` 为准（缺字段时在线 60s / 离线 90s 兜底），离线来电不会被客户端提前挂断。
- 未接 / 被拒 / 取消的单聊通话记录支持「回拨」。

相关文件：`server/src/realtime.ts`、`server/src/push.ts`、`server/src/db.ts`、`server/src/http.ts`、
`app/src/hooks/useCall.ts`、`app/src/hooks/useGroupCall.ts`、`app/src/rtc.ts`、`app/src/push.ts`、
`app/src/components/CallOverlay.tsx`、`app/src/components/SettingsModal.tsx`、`app/public/sw.js`、
`server/test/calls-offline.test.ts`、`server/test/push.test.ts`、`scripts/test-call-offline-answer.mjs`、
`scripts/test-call-offline.mjs`、`scripts/test-call.mjs`、[CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)。

## 通话慢 / 总是失败排查 + 掉线保护 + 离线来电提示音（2026-11-11）

用户反馈：

> 1. 为什么这个电话接听功能这么慢？ 2. 为什么总是失败？ 3. 如果用户不在线，要有电话来的提示音。

| 项 | 内容 |
|---|---|
| 排查结论（慢 / 失败） | 线上 `/api/rtc-config` 至今返回 `relay:false, source:"stun"`：只配了 STUN，没有 TURN。项目所在网络 / 手机流量是典型的对称 NAT（历史实测同一个 UDP socket 访问三个 STUN 映射出三个不同公网端口，见 [TURN_SETUP.md](TURN_SETUP.md)），P2P 打洞必然失败——表现就是接听后一直「正在接通」（8s 慢网提示、30s 失败）或直接失败。**代码和信令不慢**：隔离环境里 accept → active 实测 100~300ms，整条通话回归 46/46；根因是缺中继，不是接听逻辑 bug。 |
| 修复（可诊断） | 未配置 TURN 时，8s 慢网提示和 30s 失败文案明确写出「跨网络通话需要 TURN 中继」，不再只说「切换 Wi-Fi 重试」；新增 `scripts/check-rtc.mjs`：登录后读 `/api/rtc-config`，没有 TURN 直接打印配置步骤，有 TURN 则用无头浏览器真实收集 relay 候选验证是否可达；TURN 配置入口仍是根目录 `rtc.config.json`（Cloudflare TURN 的 keyId/apiToken 或静态 TURN），改完不用重启服务。 |
| 修复（掉线保护） | 通话中手机切后台 / 锁屏 / Wi-Fi↔流量切换会让 WebSocket 瞬断，原实现立刻 `call:ended{offline}` 并按 interrupted 记录，用户表现就是「通话总是中断」。服务端新增断线宽限：已接通的 1:1 断线后等 `CALL_DISCONNECT_GRACE_MS`（默认 10s），期间重连就继续（媒体本来走 P2P，不依赖 WS）；超时才按「中断」收尾。被叫在**响铃中**掉线不再立刻结束，而是转成离线来电保留到响铃截止、同时补发 Web Push，重新打开 App 会补送 `call:incoming` 并能接听；客户端对补送的同一通来电去重，不会被当成「自己忙线」自动拒接。 |
| 修复（失败记录不再造假） | 双方都点了接听、但媒体/ICE 一直没连上时，客户端 30 秒看门狗现在发 `call:end{reason:"failed"}`；服务端记 `failed` 状态、时长归 0，聊天里显示「未能接通」，不再把一次没接通的失败记成「通话时长 00:30」误导用户（`shared/callRecords.ts` 新增 failed 状态）。 |
| 修复（离线提示音） | 离线来电提醒（Web Push）原来只能到设置里手动开，线上 `push_subscriptions` 一直是 0 条，关掉页面就真的没有任何提示。现在：① 第一次点「呼叫 / 接听」时自动申请通知权限并订阅（合法用户手势），已授权用户启动时静默补订阅；② 系统通知明确要求出声 / 振动（`silent:false`、来电 `requireInteraction` + `renotify` + Android `vibrate`），关掉页面 / 锁屏也能响；③ 服务端 `call:ringing` 新增 `peerCanReceivePush`，对方没开提醒时主叫界面不再谎称「已发送来电提醒」，改为提示可能收不到通知、对方打开泡泡后会自动响铃。 |
| 验证 | 服务端：`server/test/call-resilience.test.ts` **5 / 5**（宽限内重连不中断、超时按中断记录、响铃中掉线保留来电 + 补发推送 + 重连可接听、`peerCanReceivePush` 如实反映订阅、媒体未连通挂断记 failed 且时长 0）、`server/test/api.test.ts` **68 / 68**、`server/test/calls-offline.test.ts` **5 / 5**、`server/test/push.test.ts` **9 / 9**（VAPID 授权头 + 加密 body + TTL 契约）；隔离环境 `scripts/test-call.mjs` **46 / 46**。**线上实测（本机 8787 = paopao0515.com 同一实例，build `mwbwqgif`，真实浏览器 + 演示账号）**：点接听 → 双方「通话中」**99 / 103ms**、双向音视频字节增长；通话中把 B 的 WebSocket 真实断开 2.5s → 自动重连后双方仍在通话、记录为「通话时长」而不是中断；断开不重连 → **10.3s / 10.4s** 后按中断收尾并记「通话中断 00:10」；被叫关页面 → 主叫保持等待并显示离线提示，重开后补送来电、接听成功且有音频数据；强制 relay 模拟无 TURN 跨网络 → 8.0s 提示、30s 失败文案都点名「需要 TURN 中继」，记录写「未能接通 · 你发起」且**不再显示通话时长**（首轮 19/20 里这一条被并行部署的服务器重启打断，单独复测 **3 / 3**）。离线来电提醒：第一次点通话自动订阅并上报、库里落库、测试订阅已清理（stub 推送服 **5 / 5**）；另外检测到一个真实账号的 iPhone Apple 推送订阅，用服务器真实推送通道发送测试通知 `sent=1`（Apple 接收约 2.8s）——批量系统通知确实能送出去。截图 `shots/prod-verify-01-active.png` / `-02-flap-survived.png` / `-04-offline-waiting.png` / `-06-no-turn.png` / `-07-not-connected-record.png`。 | 备注（TURN 未配置的原因） | Cloudflare TURN 需要用户在 Cloudflare Dashboard 创建一个 TURN Key，并把 **Key ID + API Token** 填进根目录 `rtc.config.json`；本机没有任何可用的 Cloudflare API token，免费公共 TURN 实测（openrelay）已不可用。拿到凭证后**不用改代码、不用重启服务**，下一次通话即走中继（客户端每次通话 / 每 10 分钟刷新 ICE 配置）。 |

相关文件：`server/src/realtime.ts`、`server/src/push.ts`、`shared/callRecords.ts`、
`app/src/hooks/useCall.ts`、`app/src/App.tsx`、`app/src/components/CallOverlay.tsx`、
`app/src/types.ts`、`app/src/utils.ts`、`app/public/sw.js`、
`server/test/call-resilience.test.ts`、`scripts/check-rtc.mjs`、`scripts/test-call.mjs`、
[TURN_SETUP.md](TURN_SETUP.md)。

## 自定义新消息提示音：从本机选音频当提示音（2026-11-11）

用户要求：

> 「加入可以自己添加提示音功能。」

（追问确认：用在新消息提示音，来源是从本机选音频文件。）

| 项 | 内容 |
|---|---|
| 背景 | 新消息提示音原来只有系统提示音一种，用户没法换；想用自己喜欢的声音只能改系统设置，会影响所有 App。 |
| 改了什么（入口与面板） | 设置 →「消息提醒」→「提示音」下面新增「提示音声音」一行（显示「系统默认提示音」或「自定义：xxx.mp3」，点「更换」打开面板）。面板分三块：系统默认 / 我的提示音（名称、大小 / 时长、试听、选用、删除）/ 从本机添加音频（隐藏 file input，`accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.webm"`）。 |
| 改了什么（限制与存储） | 单个文件 ≤2MB、时长 ≤30 秒、最多 6 个、总大小 ≤10MB；音频只写本机 IndexedDB（库名 `paopao-message-sounds`），不上传服务器；当前选择存 localStorage `paopao:notification-prefs.customSoundId`（null=系统默认），刷新 / 重开保持，换设备不同步。 |
| 改了什么（播放与通知配合） | 选中自定义声音且「提示音」开启时，新消息到达先在页面里用 Web Audio 播放一次（单次最长 10 秒、超出淡出），同时系统通知设为静音避免双声；播放失败（自动播放被拦 / 文件被删 / 格式解不了）时通知不静音，用系统提示音兜底。免打扰会话不提醒不播；「特别关心」覆盖免打扰照常提醒，播放自定义声音，原来的 Glass 提示音让位但 ⭐ 副标题保留。提醒中心 / 新功能公告不播自定义声音。 |
| 验证 | 见 [MESSAGE_SOUND_SPEC.md](MESSAGE_SOUND_SPEC.md) 测试小节与 `scripts/test-message-sounds.mjs`（`pnpm test:message-sounds`）：正式回归 **60 / 60 通过**（Lead 40.3s、test-author 35.0s / 37.9s，连跑稳定），独立验证含 Electron 桌面版端到端 13 / 13、通话提醒回归 67 / 67、server 311 / 311。明细见下方测试证据。 |

<!-- TEST-EVIDENCE:START -->
- **正式 Playwright 回归** `scripts/test-message-sounds.mjs`（`pnpm test:message-sounds`）：**60 / 60 通过**（Lead 40.3s、test-author 35.0s / 37.9s，exit 0 连跑稳定；浏览器 0 pageerror / 0 console error）。覆盖入口 / 面板、上传与持久化、试听、刷新保持、后台消息自定义声音真实播放 + 通知 `silent:true`、系统默认 `silent:false`、删除 / 开关 / 非法文件、31.5 秒时长 / 6 个数量 / 10MB 总量上限 / 解码失败、手机 390×844。
- **独立验证（verifier，未改实现）**：独立探针 23 / 23、边界探针 10 / 10、**Electron 桌面版端到端 13 / 13**（真实主进程：面板上传并选中 WAV → 窗口 blur / hide → 后台消息时渲染进程音频真的 start，主进程 dry-run 通知 `kind:"message"`、`silent:true`、`windowFocused:false`）；上一轮通话提醒回归 67 / 67；server 全量 315 / 315（验证时 311 / 311，最终复跑 315 / 315）；构建 + app / server / electron 三套 tsc 全绿。
- 截图：`shots/message-sounds-01…09-*.png`，独立验证另附 `shots/message-sounds-verify-electron-panel.png`、`-electron-background.png`。
- 代码修复：独立验证指出「浏览器有 indexedDB 但 open 失败时可能误清用户选择」，已加 `storageBroken` / `messageSoundsStorageUsable()`，open 失败不再算「用户删除提示音」。
<!-- TEST-EVIDENCE:END -->

已知限制：自定义提示音只存本机浏览器（IndexedDB），换浏览器 / 换设备 / 清缓存需重新添加；无痕模式或禁止本地存储时保存不了；
浏览器自动播放策略可能在页面还没被点过时拦住声音（此时系统提示音兜底）；iOS / 手机浏览器切后台音频可能挂起；
格式取决于浏览器解码能力；音量差异由文件本身决定；音频版权由用户自负；只影响新消息通知，提醒中心 / 公告不播。
完整清单见 [MESSAGE_SOUND_SPEC.md](MESSAGE_SOUND_SPEC.md) 第 8 节。

相关文件：`app/src/messageSounds.ts`、`app/src/components/MessageSoundModal.tsx`、`app/src/messageSound.css`、
`app/src/main.tsx`、`app/src/notifications.ts`、`app/src/App.tsx`、`app/src/components/SettingsModal.tsx`、
`scripts/test-message-sounds.mjs`、[MESSAGE_SOUND_SPEC.md](MESSAGE_SOUND_SPEC.md)。

## 手机版第二轮：键盘弹出时的弹层被裁 / 菜单跑进键盘 / 头像预览错位（2026-11-11 下午）

用户要求：把上一轮审计出的 P2 / P3「多验证一下并修复」。这些不是用户截图里的主症状，而是主修复（外壳跟随可视视口平移）之后，
「外壳变成 fixed 层包含块」暴露出来的键盘态边界问题：

| 项 | 内容 |
|---|---|
| 背景 | iOS 键盘弹出 + 可视视口下移时，`.app-shell` 被 translate 并按 `--app-height` 收缩，成为弹层 / 菜单 / Toast 的包含块。但弹层的高度上限仍按 `100dvh / 92dvh / 100dvh - 18vh` 算（比外壳高），会被外壳的 `overflow: hidden` 裁掉；`createPortal` 到 `body` 的头像预览不随外壳平移；消息菜单仍用 `window.innerHeight` 夹取、长按坐标也没有换算。 |
| P2-1 搜索面板 | 键盘态 `.palette-card` 底部被外壳裁约 190px（实测 layout 87..804，可视区只有 0..538）。修：`device.css` 键盘态 `.palette-overlay` 上下 padding 12px、`.palette-card { max-height: calc(var(--app-height, 100dvh) - 24px) }`。 |
| P2-2 高弹窗 | 键盘态 `.modal-card` 上限还是 90vh / 92dvh（804px）> `--app-height`（538px），高弹窗顶部被裁（发朋友圈实测裁 27px，上限约 190px）。修：`device.css` 键盘态 `.modal-card { max-height: calc(var(--app-height, 100dvh) - 28px) }`。 |
| P2-3 消息菜单 | 长按菜单 `clamp` 用 `window.innerHeight`（键盘态仍是 874），会落到键盘覆盖区（最多约 252px）；且键盘态菜单的包含块变成外壳，原指针坐标没有换算。修：`ChatView.tsx` 在键盘态用「消息行 rect − `.app-shell` rect」换算成可视坐标（两种 rect 同源，不受 offsetTop 影响），夹取改用 `visualViewport.width/height`；长按 / 右键都把消息行 rect 传给 `openMessageMenu`。 |
| P2-4 头像预览 | `AvatarPreview` 是 `createPortal(document.body)` 的 fixed 层，不随外壳平移，键盘保持弹出时顶部 260px（含关闭按钮）落在可视区外。修：`device.css` 键盘态把它钉回可视视口（`top: var(--app-offset-top); bottom: auto; height: var(--app-height)`）；顺带把 `ConversationMenu` 的夹取改用 `visualViewport` 宽高。 |
| P3-1 morph 动画 | `Modal.tsx` 用 `getBoundingClientRect()` 的 left/top 驱动 `.modal-morph`；键盘态 rect 已含外壳 +260 平移，而 morph 层同样以「外壳内部坐标」定位，等于多叠一次 offsetTop（460ms 视觉抖动）。修：键盘态把 origin / target 的 left/top 减去 `.app-shell` 的 rect。 |
| P3-2 glass 注释 | `glass.css` 里「外壳不加 backdrop-filter，避免 fixed 层变成相对外壳定位」的设计注释与本方案（transform）冲突；补充说明：键盘态 transform 是刻意例外，普通态不受影响。 |
| P3-3 双栏门控 | 平移规则加 `[data-two-pane="false"]`：只有单栏（手机 / 竖屏平板）才把外壳跟着可视视口平移；双栏 / 桌面（外壳有边距圆角）不参与。 |
| P3-4 缩放守卫 | `offsetTop` 在页面滚动 / 捏合缩放下也会非 0。`data-viewport-shift` 增加 `keyboardOpen && visualViewport.scale <= 1.01` 守卫，并把 scale 纳入 paintSignature；缩放态不再把 offsetTop 当键盘平移。 |
| 验证 | Lead 自测探针（`dsh-scratchpad/mobile-fix-p2/probe.mjs`，iPhone 402×874 + 伪造 keyboard 538/offsetTop 260）：消息菜单可视区 164..439（修前 500..866，最多 252px 落到键盘区）→ 全在 538 内；搜索面板 12..526（修前 87..804 被裁 190px）；弹窗键盘态 `max-height` 实测 510px = `--app-height - 28`，卡片 28..538 完整；头像预览 0..538、关闭按钮 10..46 可点；缩放守卫 `data-viewport-shift=false`、外壳 `transform: none`。`scripts/test-mobile-viewport.mjs` 扩展为 **83 条断言**（原 46 条 P1 + 新增 37 条键盘态浮层 / 缩放守卫 / 双栏门控）：修复前构建 **71 / 83**（12 条红：消息菜单 bottom 574.9 落进键盘区、头像预览可视 -260..614 关闭按钮出屏、搜索面板高 716.7 被裁、高弹窗高 641 顶部 -103、pinch 未守卫、iPad 双栏被平移），最终构建 **mwbwtyfv-hy3etf**（17:22:02）**83 / 83 全绿**（消息菜单 164..438.9、头像预览 0..538 关闭按钮 10..46、搜索面板 12..526、高弹窗 28..538、pinch shift=false、iPad 1024 双栏 ty=0、桌面 ty=0）；`scripts/test-device.mjs` **12 / 12**、`scripts/test-keyboard.mjs` **63 / 63**、`scripts/test-mobile-nav.mjs` 全部通过、`server/test/device.test.ts` **15 / 15**、全量服务端 **311 / 311**、`tsc -p app` / `tsc -p server` 0 错误。独立审计 before（mwbw272l）复现了全部 7 项问题数值、after（最终构建）逐项消除（搜索面板裁 190→0px、高弹窗裁 27→0px、消息菜单 +160.9→-99.1px、头像预览 [0,874]→[260,874] 且关闭按钮可点、morph 起帧 Δ260→0、双栏 ty260→none、scale 守卫 false），详见 `dsh-scratchpad/mobile-viewport-verify/REPORT.md`、`dsh-scratchpad/mobile-viewport-audit/report-p2-fixes.md`，对比图 `dsh-scratchpad/mobile-viewport-verify/compare-p2-overlays.png` / `compare-p2-gating.png`。**线上构建 `mwbwvym4-4swq9v`（17:23:35）已包含全部 P2/P3 规则**：公网 index 引用 `app.css?v=mwbwvym4-4swq9v`，线上 app.css 同时包含 `avatar-preview{top:var(--app-offset-top…)}`、`[data-two-pane=false]` 门控、`calc(var(--app-height, 100dvh) - 28px / -24px)` 与 `data-viewport-shift` 规则；用线上 release 快照在独立端口复跑扩展回归 **83 / 83** 通过。 |
| 已知限制 | 键盘态浮层修复只在「键盘保持弹出」的边界态下可观察（真实路径中打开头像预览 / 弹窗通常会先收键盘，规则不命中，行为与以前一致）；模拟仍是桌面 Chromium 覆写 visualViewport，iOS 真机浮动地址栏叠加与 transform+backdrop-filter 的组合效果仍需真机扫一眼。 |

相关文件：`app/src/device.css`、`app/src/device.ts`、`app/src/components/ChatView.tsx`、
`app/src/components/Modal.tsx`、`app/src/components/ConversationMenu.tsx`、`app/src/glass.css`、
`scripts/test-mobile-viewport.mjs`、[DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md)。

## 网络表情搜索：加入「热梗精选图库」（2026-11-11）

用户需求（原话）：

> 「把表情包库扩展为1000张。你从浏览器上找一些有趣的、紧跟时事的热梗表情包。质量高一点。」
> 「不是，是在搜索中加入（紧跟时事的）表情包。」

即：**不是**内置 emoji 卡片库，而是「表情面板 → 搜索」里要能看到/搜到真·热梗表情图。

实现：

| 部分 | 内容 |
|---|---|
| 图库数据 | `.data/sticker-search-library/`：`library.json` + `full/`（长边 ≤480 的原图，GIF 保留动图）+ `thumb/`（240px JPEG 缩略图）。当前 **136 张 / 32 个热梗关键词**（哭哭马、背手负鼠、卡急马、丝瓜汤、吗喽、养龙虾、雪山救狐狸、技能五子棋、回答我、连滚带爬、老法拉利、敬自己一杯、助我破鼎、八方来财、基础不基础、情绪价值、显眼包、尊嘟假嘟、退退退、蚌埠住了、破防、打工人、摸鱼、干饭、社恐、发疯 + 熊猫头/修勾/猫猫/无语/拿捏/摆烂） |
| 抓取与审图 | `scripts/harvest_sticker_library.py`（fetch → sheets 联系表 → 人工剔图 → finalize）：图片搜索 + 老表情站抓候选，按尺寸/比例/重复图（SHA + dHash）预筛，人工剔除水印、品牌/IP 角色、低质拼图和不相关图；词表在 `shared/stickerSearchHints.ts`（同时给搜索面板热搜 chips 用） |
| 搜索服务端 | 新增 `server/src/stickerLibrary.ts`：加载索引、关键词/别名精确检索、缩略图与原图读取（路径不许越出图库目录）；`stickerSearch.ts` 命中图库时排最前——「热梗/热门/热搜/梗图」只出精选库，关键词/别名精确命中直接返回图库（不再等 3–10 秒的在线搜索），未命中才回退 doutula + Bing |
| 前端 | 「搜索」tab 默认查「热梗」直接展示精选图库；热搜 chips 换成 12 个当前热梗；图库结果带「热梗」角标；文案更新为「热梗来自本地精选图库，其余来自公开图片搜索，仅演示」 |
| 导入链路 | 复用原 `/api/sticker-search/import`：`lk_<12 hex>` id 通过校验 → 读本地原图 → 存成本账号自定义表情 → 正常发消息/对方查看（GIF 保留动图） |

验证：

- 服务端：`server/test/sticker-library.test.ts` 4/4（热梗检索、精确词/别名、缩略图路由、导入、敏感词、越权路径 404）；全量服务端测试 **315/315 通过**；`tsc` app/server 0 错误。
- 浏览器：`scripts/test-sticker-search.mjs`（已适配新版输入条与图库）：默认 24 个结果全部带「热梗」角标、缩略图全部加载、关键词「猫咪」命中猫猫图库、导入后发送方/接收方都能渲染、390px 手机端 24 个结果无溢出、0 console 错误。
- 生产：构建 `mwbx9p8q` 已上线；服务端启动日志 `sticker library: 136 张热梗精选图`；线上搜索「热梗」24 个精选结果、「哭哭马」4 个。
- 截图：`dsh-scratchpad/sticker-search-lib/live/search-hot-library.png` / `search-keyword.png`。

边界：图片来自公开图片搜索，**仅演示口径**，正式上线需换成有授权的表情服务并接入内容审核；图库目录删掉会自动回退纯在线搜索。
相关文件：`shared/stickerSearchHints.ts`、`server/src/stickerLibrary.ts`、`server/src/stickerSearch.ts`、`app/src/components/StickerPicker.tsx`、`app/src/sticker.css`、`scripts/harvest_sticker_library.py`、`server/test/sticker-library.test.ts`、`scripts/test-sticker-search.mjs`、`APP_README.md`。

## 手机版第三轮：窄屏（320–380px）输入条被挤、外观分段折行、朋友圈弹窗横向溢出（2026-11-11 傍晚）

用户要求「重点放在手机版 bug 上，修复上」。用 Playwright 在 **iPhone SE 320×568 / 窄安卓 360×740 / 390×844 / 402×874** 上把主要界面走了一遍
（登录、会话列表、聊天、键盘态、表情面板、搜索面板、设置、发现、「我」、朋友圈），逐张截图核对，修掉 5 个真实的窄屏布局 bug：

| # | 问题（修前） | 根因 | 修复 |
|---|---|---|---|
| 1 | **手机输入条被按钮挤成两行占位文字**：320px 下输入框只有 36px（360px 下 76px），「说点什么…」折成两行甚至只剩一个字；「文件传输助手」占位「给自己发个文件…」同样被裁 | 移动端隐藏文件按钮的规则用 `[title="发送文件"]` 精确匹配，但按钮 title 已改成动态的「发送文件（单个 ≤ 200MB，一次最多 9 个）」，规则失效 → 手机上一排出现 5 个图标按钮，把输入框压到几十像素 | `styles.css` 改用 `[data-testid="attach-file"]` / `[aria-label^="发送文件"]` 隐藏；**≤380px** 再收起「语音输入 / AI 帮写」，只留 表情 / 图片 / 语音；320px 输入框 **36→110px**、360px **76→150px**；窄屏「文件传输助手」占位缩短为「发文件…」 |
| 2 | **设置「外观」分段控件在 320px 折行**，「跟随系统」被挤成「跟随系 / 统」两行 | `.segmented-item` 允许换行，且三段各自 flex:1 后被文字撑开 | `.segmented-item` 全局 `white-space: nowrap`、`.appearance-segmented .segmented-item` 加 `min-width: 0`；≤380px 收紧 padding / gap / 字号 |
| 3 | **底部标签栏偶发整体左移 10px**（右侧露一条缝） | 标签栏为铺满安全区用了负 margin，侧栏因此有 10px 可滚动溢出；浏览器把聚焦元素滚进视野时顺手把侧栏横向滚了 10px | 手机单栏侧栏改 `overflow: clip`：保留裁切、禁止程序滚动，标签栏位置稳定 |
| 4 | **表情面板顶部「表情包」折行**，面板头被撑高 | `sticker-tab` 是 `white-space: normal`，320px 下三段 + 管理 + 关闭排不下 | `.sticker-tab` 改 `white-space: nowrap`；≤380px 隐藏 tab 图标、收紧 padding / 字号 |
| 5 | **发朋友圈弹窗在窄屏横向溢出**：卡片内容被撑到 315px（弹窗 body 318、屏宽 320），右侧「0/500」「链接」「自动定位」「发布」全被裁一半 | `textarea` 默认 `cols=20` 的 min-content ≈315px，grid 子项默认 `min-width: auto` 不肯收缩 | `.moment-compose` 用 `grid-template-columns: minmax(0, 1fr)`，字段 / textarea / 工具按钮补 `min-width: 0`；≤380px 四个工具按钮（图片/视频/音乐/链接）改 **2×2** |

验证：新增 `scripts/test-mobile-small-screen.mjs`（**50 条断言**，覆盖 320/360/402 三种宽度：输入框宽度 ≥100px、文件按钮隐藏、按钮数量、
页面无横向溢出、分段控件与表情面板三段不折行、侧栏 `overflow=clip` 且 `scrollLeft=0`、标签栏左边缘为 0、朋友圈弹窗不超屏、全程无 console 错误），
在最终构建上 **50 / 50 通过**；同时回归 `test-mobile-nav`、`test-device`、`test-mobile-viewport`（83 条）、`test-keyboard`（63 条）全部通过，`tsc` 0 错误。

相关文件：`app/src/styles.css`、`app/src/apple.css`、`app/src/sticker.css`、`app/src/moments.css`、`app/src/device.css`、
`app/src/components/ChatView.tsx`、`scripts/test-mobile-small-screen.mjs`、[DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md)。

## 手机点开输入框时输入条先窜到屏幕上方、再弹回键盘上沿（iOS 26 Safari，2026-11-11 傍晚第二轮）

用户反馈（真机）：在聊天页点开输入框准备打字时，底下的输入条会先跑到屏幕最上面，然后再弹回键盘上沿；
问为什么先往上跑、能不能别跑，并且尽量把手机屏幕用满。

根因是三个问题叠加：

1. **补偿触发得太晚**：iOS 的键盘动画分两步——先把可视视口在布局视口里整体平移（`visualViewport.offsetTop > 0`），
   可视高度随后才缩到最终值。旧实现要等 `keyboardInset` 达到阈值（`data-keyboard="open"`）才让外壳跟着平移，
   前几帧里 `position: fixed` 的聊天页已经被可视视口顶上去，等高度缩到位、补偿生效，输入条才「弹回」键盘上沿。
2. **Safari 聚焦输入框会滚动「最近的可滚动祖先」**：`.app-shell` 原来是 `overflow: hidden`——hidden 仍然创建滚动容器，
   Safari 可以把外壳滚 300+px；键盘态外壳被 `translate` 后，里面的 fixed 聊天页会跟着滚上去，
   表现同样是整页先往上跑、再弹回来。
3. **iOS 动画中偶发的瞬时脏数据**：`visualViewport.height` 偶尔瞬时上报 0（模拟里能复现 `--app-height: 0px`），
   聊天区高度算成 0 时输入条会被挤到屏幕最上面，下一帧高度恢复又落回键盘上沿。

修复：

- `app/src/device.ts`
  - `data-viewport-shift` 不再依赖 `keyboardOpen`，改成「`offsetTop > 0` + 未捏合缩放 +（可视视口明显变矮 **或** 输入框聚焦后 1s 过渡窗口内）」，
    平移一出现就补偿；
  - 聚焦输入框后补几次采样（60 / 140 / 240 / 380 / 560ms），覆盖 iOS 的多次可视视口修正；
  - 脏数据收敛：可视高度 < 160px 或 > 布局高度 + 80 时落回布局视口高度；`offsetTop` 夹到 `[0, 布局高度]`。
- `app/src/device.css`
  - 键盘态的高度 / 输入条底部留白等规则从「仅 `data-keyboard=open`」扩到「`data-keyboard=open` **或** `data-viewport-shift=true`」，
    保证「只平移还没缩高度」那几帧也在收高度、贴可视视口底；
  - 手机单栏给 `.app-shell`、`body:has(.app-shell)`、`#root:has(.app-shell)` 用 `overflow: clip`
    （保留圆角裁切、但不再创建滚动容器，Safari 聚焦输入框时滚不动外壳和整页）。

效果：输入条从第一帧起就贴着可视视口底（也就是键盘上沿），不再先上后下；App 始终按可视视口铺满，
键盘弹出时聊天区正好占满键盘以上全部空间。

验证：

- 新增 `scripts/test-mobile-keyboard-focus.mjs`（**46 条断言**，`pnpm test:mobile-keyboard-focus`）：
  按真机「先平移、后缩高度」的顺序覆写 `visualViewport`，断言动画每个阶段输入条都贴着可视视口底、
  聊天头在可视化区域顶部、外壳平移量与可视高度同步；覆盖「只平移 / 高度还没缩」「最终态重复上报」
  「收键盘」「iOS 26 offsetTop 残留」「瞬时可视高度 0」「捏合缩放」「外壳 / body 用 clip 锁滚动」等场景。
  旧构建 `mwbxp5lx` 红色基线 **31/40**（输入条被顶到可视 111..155px 等），新构建 **46/46 全绿**。
- 回归：`test-mobile-viewport`（83 条）、`test-mobile-small-screen`（50 条）、`test-mobile-nav`、
  `test-device`、`test-keyboard` 全部通过，`tsc` 0 错误。

相关文件：`app/src/device.ts`、`app/src/device.css`、`scripts/test-mobile-keyboard-focus.mjs`、
[DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md)。

## 小游戏「泡泡龙」封面的 `.bubble-art` 与聊天气泡材质类同名，所有文字气泡塌成 0 高（2026-11-11 傍晚，转聊天记录验收时发现）

- **症状**：聊天页里所有文字气泡都缩成一条 10px 左右的细条、文字互相重叠；消息区看着像一整块空白，
  只有最底下几条挤在一起。服务端、消息数据都正常，刷新 / 换会话 / 换主题都一样。
- **根因**：小游戏「泡泡龙」封面的容器类叫 `.bubble-art`（`app/src/miniapps.css` / `MiniGameArt.tsx`），
  和聊天样式功能加在每条文字气泡上的材质类 `.bubble-art` 撞名。miniapps.css 里
  `.bubble-art { position: absolute; inset: 0; z-index: 2 }` 作用到聊天气泡上：气泡脱离文档流，
  父级 `.message-stack` 高度塌成 0，消息行跟着变成 0 高；又因为 `inset: 0`，文字从 0 高的气泡里溢出，
  所以看起来是「文字叠在一起」。
- **修复**：小游戏封面的类名统一加 `mini-` 前缀（`.mini-bubble-art` / `-glow` / `-ball` / `-shooter`），
  `MiniGameArt.tsx` 同步改；聊天气泡继续用 `.bubble-art`。两边以后都不会再互相命中。
- **验证**：修复后消息行高度恢复正常（文字气泡 21.7px 行高 + 气泡 padding），
  「转聊天记录」E2E、桌面/手机截图、0 console error 全部通过。

相关文件：`app/src/miniapps.css`、`app/src/components/miniapps/MiniGameArt.tsx`。

## 公网 1033 持续 10 分钟：cloudflared 卡在重连里，而守护进程只检查进程存活（2026-11-11 晚上）

- **症状**：21:00 左右打开 `https://paopao0515.com` 是 Cloudflare「Error 1033 / Cloudflare Tunnel error」，
  页面 Ray ID 时间 20:59:42（UTC 12:59:42）；本机 `127.0.0.1:8787` 一直是 200。
- **取证**（`logs/tunnel.log`，UTC 时间）：
  - 12:58:16 / 12:58:27 四条边缘连接一起断开（`Connection terminated error="Error shutting down control stream: context canceled"`），
    此后 **10 分 16 秒没有任何重连日志**，直到 13:08:44 才重新拨号、注册 4 条连接；
  - 这段时间 `curl 127.0.0.1:20242/ready` 返回 `{"status":503,"readyConnections":0}`，
    但 cloudflared 进程一直活着 —— 旧版守护只有 `kill -0`，进程活着就认为没问题，永远不会重启它；
  - 当晚网络在 Wi-Fi（`192.168.31.22`）和 iPhone 热点（`172.20.10.3`）之间来回切：
    12:39–12:54 的日志里成片的 `dial tcp ...:7844: connect: network is unreachable`、
    `lookup region1.v2.argotunnel.com on [::1]:53: connection refused`，cloudflared 的 ICMP socket 也绑在热点网段 `172.20.10.3`。
- **根因**：两层叠加。① 网络切换把 4 条边缘连接一起切断后，cloudflared 2026.10.7 卡在重连退避里，
  10 分钟没重新拨号；② `scripts/paopao-supervisor.sh` 只检查「进程活没活」，进程活着但隧道 0 条连接时不做任何事。
  手动 `kill` 掉 cloudflared 后 5 秒恢复，说明重启有效，缺的只是自动判定。
- **修复**：

  | 改动 | 说明 |
  |---|---|
  | 隧道看门狗 | 守护每 5 秒读 `127.0.0.1:20242/ready`，`readyConnections` 连续 3 次为 0 就重启 cloudflared；新实例先给 45~180 秒建连宽限，连续重启不成功时宽限自动放大（避免网络真断时每 5 秒杀一次） |
  | 网络切换检测 | 每轮对比默认网卡 / 网关 / 本机 IP，发现切换且新出口连续两轮稳定，就主动重启隧道换新连接（旧 TCP 连接已半死，等 cloudflared 自己发现太慢） |
  | API 看门狗 | `/api/version` 连续 6 次（约 30 秒）不是 200 就重启 API（之前 API 卡死只能等用户报障） |
  | 重启前取证 | 重启隧道前把 `logs/tunnel.log` 最后 3 行写进 `logs/supervisor.log`，下次出问题不用翻两份日志 |
  | 重启竞态 | ① 守护 cleanup 只删「自己的」pidfile（旧代码无条件 `rm`，会把紧接着启动的新守护 pidfile 删掉，本次重启实测踩到）；② `paopao-stop.sh` 等守护真的退出再返回，并按 8787 / 20242 端口兜底清理（`paopao-server.sh` / `paopao-tunnel.sh` 会 exec 成 node / cloudflared，`pkill` 按脚本名抓不到） |
  | 可观测 | 每 5 分钟一条心跳（`api` / `tunnel` / `net` / 累计重启次数）；`scripts/paopao-status.sh` 增加守护进程、网络出口和最近重启记录 |

- **验证**：
  - **故障注入**：`kill -STOP <cloudflared>` 模拟连接管理卡死 —— 21:14:10 守护判定「连续 3 次无连接」→
    21:14:15 `kill -9` → 21:14:20 拉起新实例 → 21:14:25 `readyConnections` 恢复，公网随之恢复；
    从注入到恢复约 40 秒（旧版是 10 分钟以上且要人工重启）；
  - **真实场景**：21:30:56 网络从 iPhone 热点（`172.20.10.3`）切回家用 Wi-Fi（`192.168.31.22`），
    守护 5 秒内识别并主动重启隧道，21:31:04–21:31:09 注册好 4 条新连接、公网恢复 200 ——
    同样的一次网络切换，20:58 时让网站挂了 10 分钟；
  - **API 守护**：`kill -9` 掉 node 进程，6 秒后自动拉起并恢复 200；
  - **网络切换逻辑**用真实代码块 + 模拟序列 A→B→A 单测：重启次数 2/2，网络只抖一轮又变回时不会误重启；
  - 恢复后 `bash scripts/paopao-status.sh`：supervisor 运行中、API 200、`readyConnections=4`、公网 5/5 200，
    21:35:54 的心跳为 `api=ok tunnel=ready net=en0|192.168.31.1|192.168.31.22`；
  - `bash -n` 全部脚本通过；完整跑一次 `paopao-stop.sh` + 启动，pidfile 不再被误删。
- **仍存在的限制（需要你决定）**：大陆 → Cloudflare 免费版链路本身不稳。今晚 21:13–21:19 HTTPS 成功率
  在 3/3、2/5、3/8 之间波动，失败都是 TCP/TLS 卡住超时，同一时间 `www.cloudflare.com` 5/5、`baidu` 5/5 正常；
  21:32–21:36 切回家用 Wi-Fi 后还有 TLS 握手 1.9–4.9 秒、TTFB 5.8–8.4 秒、6 次里 2 次超时，
  与 [OPERATIONS.md](OPERATIONS.md) 里记录的「按 SNI 干扰 + 跨境链路丢包」一致，和隧道本身无关。
  想明显改善只能开 ECH（只治 TLS 被掐）或换香港/新加坡 VPS（治延迟和丢包）。

相关文件：`scripts/paopao-supervisor.sh`、`scripts/paopao-stop.sh`、`scripts/paopao-status.sh`、
`scripts/paopao-server.sh`、`scripts/paopao-tunnel.sh`、`OPERATIONS.md`。

**补充（2026-11-12 早上）：短命退出会空转重启，已加退避**

- **现象**：Mac 合盖睡了一夜，`logs/supervisor.log` 里累计 **112 次**「拉起隧道」；
  08:07–08:21 最密时每 5 秒一次（同一秒内还连着两次）。
- **根因**：系统只在 DarkWake 的几十秒窗口里短暂联网，这时本机 DNS 还没恢复，
  cloudflared 启动即失败退出（`lookup _v2-origintunneld._tcp.argotunnel.com on [::1]:53:
  read udp ...: connection refused`），守护只看「进程没了就拉」，于是每轮空转。
- **修复**：守护记录实例存活时长；**拉起不到 20 秒就退出的**，按 5→10→20→40→60 秒退避重试，
  隧道恢复就重置退避计数（`TUNNEL_FAST_EXITS` / `TUNNEL_NEXT_START`）。
- **验证**：08:29–08:30 故障注入，连续 kill 掉 3 个新实例，日志依次出现
  「隧道启动 5s 就退出（连续 1 次），5s 后再试」「连续 2 次，10s 后再试」，
  随后自动拉起并恢复到 `readyConnections=4`、公网 3/3 200。
- **同时确认**：ECH 在 Free 套餐是默认开启的（HTTPS 记录里已有 `ech=` 配置），
  但它只隐藏 SNI，治不了丢包和「Mac 睡眠 = 站点离线」，详见 OPERATIONS.md「ECH」和「已知限制 5/6」。

## 打开好友会话只剩刚发的一条：历史消息请求超时被掐断 + 失败后不再重拉（2026-11-12 早上）

- **症状**：用户截图报障——点开「小小左」的聊天框，消息区整片空白，只有「今天」分隔线和 09:11 刚发的一条
  「记得好好吃饭、早点休息」；会话列表预览、未读数都正常。看起来像聊天记录被清空/丢失。
- **定位**（不是数据问题）：
  - 服务端 `.data/paopao.db` 里这段会话 **726 条消息完整**（seq 1–726，最早 11-11 16:05，最新就是 09:11:33
    用户发的那条）；本机直连接口 1–2ms 返回最新 100 条（30KB）；换本机入口打开同一个会话能看到 100 条。
  - 公网 `paopao0515.com` 现在走「本机 Mac → Cloudflare 隧道 → 127.0.0.1:8787」的跨境链路，实测同一条
    30KB 历史请求 6 次里只有 1 次 5.4 秒成功，2 次 30 秒一个字节没回来，3 次传到 1.3KB/25.6KB/27.3KB 就断；
    连 2KB 的 `/api/version` 都 4 次里 2 次 20 秒不回。客户端聊天记录单页超时是 15 秒，且超时（AbortError）
    后**不重试**（`app/src/api.ts` 里 `if (AbortError) break`），所以打开会话时历史拉不下来。
  - 失败后页面只弹 3.2 秒 toast（「网络有点慢，请求超时了」），消息区退回空白；此时用户发的消息是唯一的
    乐观消息 + WS ack（小包能过），页面就只剩它——与截图完全一致（用 Playwright 让历史请求挂起复现，1:1 同款）。
  - **二次放大**：失败后这段会话只缓存了这条最新 seq 的消息，`openConversation` 的「服务端最新 seq <= 缓存 seq
    → 直接复用缓存」快速路径把它当成「已加载过」，切走再切回来**不会再发历史请求**（实测请求数不增加），
    所以这个会话会一直显示那一条，直到整页刷新。
- **修复**（客户端兜底，治标但立刻可用；治本仍是 VPS 迁移，见 [VPS_MIGRATION.md](VPS_MIGRATION.md)）：
  - 聊天记录 GET 单页超时 15s → **20s**（`HISTORY_FETCH_TIMEOUT_MS`），并打开 `retryOnTimeout`：超时后自动
    再试一次（最多 2 次请求，约 40 秒），其它接口维持 15 秒不重试；
  - `openConversation` 增加 `historyLoadedRef`：只有**成功拉过一页服务端历史**的会话才允许走缓存快速路径；
    失败后只靠实时消息攒了几条的会话，打开/切回都会重新拉；
  - 失败态可感知：消息区显示「聊天记录加载失败，网络有点慢」+「重新加载」按钮（`data-testid=history-load-error`
    / `history-reload`），不再退回空白、也不再显示误导性的「开始聊天吧」；去掉 3 秒就消失的 toast；
  - 替换消息页时保留这次拉取期间 pending / failed 的本地消息，不会被覆盖丢；退出登录清空 `historyLoadedRef`
    和失败态。
- **验证**：新增 `scripts/test-chat-history-resilience.mjs`（自带独立服务 / 端口 18987 / 独立库 + 静态产物，
  `PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-chat-history-resilience.mjs`），
  **24 条断言全绿**：正常首屏 100 条 + 翻到底 124 条 + 已加载会话不重复请求；网络失败与超时（20s×2 次请求）
  后的失败态与「重新加载」恢复；失败后发消息再切走切回会重新拉历史；手机 390×844 失败态在可视区、按钮可点、
  无横向溢出；全程 0 pageerror / console error。`tsc -p app/tsconfig.json` 0 错误；`scripts/deploy.sh` 已发布。
  截图：`shots/history-load-error.png`、`shots/history-load-error-mobile.png`。
- **顺带发现（未改）**：`scripts/test-chat-history.mjs` 里「翻到最早一页后出现『你们的故事从一句晚安开始』」
  的断言和现在的代码不一致（当前只有 messages.length===0 才显示开场提示）；用 11-11 18:54 发布的旧构建
  （dist-release）跑同一个脚本也在这一步失败，属于既有问题，与本次修复无关。
- **临时绕行**（用户侧）：刷新页面（Cmd+R）等待链路好的时机即可恢复历史；在这台 Mac 上也可以直接开
  `http://127.0.0.1:8787`（同一个库、本机 1–2ms，不走公网，需要重新登录一次）。

相关文件：`app/src/api.ts`、`app/src/App.tsx`、`app/src/components/ChatView.tsx`、`app/src/styles.css`、
`app/src/apple.css`、`scripts/test-chat-history-resilience.mjs`、[CHAT_HISTORY_SPEC.md](CHAT_HISTORY_SPEC.md)。

## 表情搜索加载特别慢：不是搜索算得慢，是「每次搜索都跨境回源 24 张图」（2026-11-12）

> 用户反馈：「我搜索表情包时，加载特别慢，寻找这个bug，然后修复它」。

- **症状**：公网 `https://paopao0515.com` 上打开「表情 → 搜索」要 6.6s 才出结果格，
  24 张缩略图 30 秒才出 21 张；每次重开面板、重搜同一个词、点热梗 chip 都要再等一次
  搜索请求。本机 `127.0.0.1:8787` 上同样操作只要 308ms。
- **根因（两层叠加）**：
  1. **链路**：公网是「中国家庭宽带 → Cloudflare LAX → cloudflared 隧道 → 本机 8787」，
     单次请求 TTFB 1.4–6s（坏的时候 8–16s）。这是既有的跨境链路问题。
  2. **功能把这个链路成本放大了 24 倍**：搜索 tab 打开必须先等一次 `/api/sticker-search`
     才渲染（即使只是展示本地 136 张静态热梗图库）；24 张缩略图各自成一个请求，且 URL
     没有扩展名，Cloudflare 免费版默认只缓存静态扩展名 → `cf-cache-status: DYNAMIC`，
     每个用户每次打开都要 24 次跨境回源；前端也没有结果缓存。
- **修复**：
  | 层 | 改动 |
  |---|---|
  | 服务端 | 缩略图 URL 统一加 `.jpg` 后缀（路由兼容旧无后缀 URL）、图库图 `public, max-age=604800, immutable`；新增 `GET /api/sticker-library?since=` 图库索引接口（fingerprint 不变只回 changed:false）；同 query 并发搜索去重；在线搜索预算 3s（图库有命中）/8s（纯在线）；在线结果后台预取前 12 张缩略图；搜索响应 `private, max-age=60` |
  | 前端 | 新增本地图库快路径（`app/src/stickerLibrary.ts`）：索引缓存进 localStorage，默认「热梗」视图与精确命中的热梗 chip 全部本地检索、**零网络**；搜索结果 module Map + sessionStorage 缓存（10 分钟）；渐进增强（本地模糊命中先出图，在线结果后补，失败保留本地） |
  | 运维 | 新增 `scripts/warm-sticker-cdn.mjs`，`deploy.sh` 发版后后台预热 136 张缩略图的 Cloudflare 边缘缓存；`OPERATIONS.md` 增加说明 |
- **验证**：
  - 服务端 `node --test server/test/*.test.ts` → **346/346**，`tsc` app/server 0 错误；
  - 浏览器回归 `scripts/test-sticker-search.mjs`：默认热梗视图 / 热梗精确 chip /「猫咪」搜索
    **0 次搜索请求**，在线词「晚安」第一次 1 次、第二次 0 次；导入发送、对端接收、390px
    手机端 24 格全过，0 console error；
  - 本机弱网 A/B（300ms RTT / 400KB/s，`scripts/bench-sticker-search.mjs`）：默认视图首格
    **359→53ms**、搜索请求 **1→0 次**；重开面板首格 **359→51ms**、缩略图 **362→53ms**；
    再搜同一个词 **1→0 次请求**；
  - 公网边缘缓存：修复前 `cf-cache-status: DYNAMIC`；修复后同 URL `HIT`（`age: 178`），
    第一轮 131 张首次回源（MISS）、134 张成功，**第二轮 136/136 全部 HIT**。
- **仍存在的限制**：在线搜索结果（图库没有的词）仍依赖服务端联网取第三方图；客户端↔
  Cloudflare 边缘这一段跨境链路本身还在，要根治仍需按 [VPS_MIGRATION.md](VPS_MIGRATION.md)
  迁香港/新加坡源站。详见 [STICKER_SEARCH_PERFORMANCE.md](STICKER_SEARCH_PERFORMANCE.md)。

相关文件：`shared/stickerLibrarySearch.ts`、`server/src/stickerSearch.ts`、
`server/src/stickerLibrary.ts`、`server/src/http.ts`、`app/src/stickerLibrary.ts`、
`app/src/components/StickerPicker.tsx`、`app/src/components/ChatView.tsx`、`app/src/api.ts`、
`scripts/bench-sticker-search.mjs`、`scripts/warm-sticker-cdn.mjs`、`scripts/deploy.sh`、
`scripts/test-sticker-search.mjs`、`OPERATIONS.md`、`server/test/sticker-library.test.ts`。

## 公网入口从「家里 Mac + Cloudflare 隧道」迁到东京云服务器（2026-11-12 上午）

- **背景**：Mac 睡眠/合盖/换网络就 1033；大陆 → Cloudflare 免费版丢包 25%、RTT 300~800ms。守护进程只能缩短故障时间，治不了根。
- **新架构**：腾讯云轻量 **东京 2C1G**（IP `<YOUR_SERVER_IP>`，约 30 元/月）→ Node 24（systemd `paopao.service`，127.0.0.1:8787）→ **Caddy 自动 HTTPS**；
  `/srv/paopao/.data` 放 SQLite 和媒体；数据库每 6 小时备份到 `/srv/backup/`（保留 14 份）。
- **数据迁移**：`scripts/vps-deploy.sh` 打包上传（代码 28M / 媒体 256M / 库 1.4M），服务器 `scripts/vps-bootstrap.sh` 一键装 Node/Caddy/systemd/ufw；
  最后冻结 Mac → `sqlite3 .backup` 热备 → 同步 → 换库重启。`APP_SECRET` 不变（用户会话不失效），核对：messages 1328=1328、media 107=107、媒体文件 826=826。
- **DNS**：Cloudflare 后台从这台机器打不开（超时），改用隧道 `cert.pem` 里的 API token（已存 `.data/cf-api-token`，600 权限）
  直接调 Cloudflare API，把 apex/www 从「代理 CNAME → cfargotunnel」改成「**A 记录 + 灰云**」（TTL 60）；Caddy 用 HTTP-01 自动签了 Let's Encrypt 证书。
- **结果**：北京联通直连实测 HTTPS **TTFB 0.20~0.27s、TCP 65~84ms、5/5 成功**（迁移前经 CF 代理 2~10s、偶发 1033）；
  www 正常、HTTP 自动 308 跳 HTTPS；Mac 已停止 API/隧道，可以关机，网站不再受影响。
- **回滚**：旧隧道仍跑在东京服务器（`cloudflared-paopao.service`），用 `.data/cf-api-token` 把 DNS 改回代理 CNAME 即恢复原路径；
  要退回家里 Mac 则再启动 supervisor 并同步数据（步骤见 VPS_MIGRATION.md）。
- **相关文件**：`scripts/vps-deploy.sh`、`scripts/vps-bootstrap.sh`、`scripts/vps-status.sh`、`scripts/vps-cutover.sh`、
  `VPS_MIGRATION.md`、`OPERATIONS.md`。

## AI 功能优化：把 AI 做成一个用户「泡泡 AI 助手」+ 普通用户额度限制（2026-11-12）

> 需求原话：「AI功能优化，把 AI 作为一个用户，让他可以回复用户的信息、查询信息等东西，
> 但是要对于普通用户有限制。你自己弄一下。」

- **做了什么**：
  - 新增系统账号「泡泡 AI 助手」（`users.is_ai = 1`、固定 id `u_ai_assistant`；phone `ai-assistant`
    故意不是手机号格式，注册 / 登录 / 按手机号搜索 / 找回密码都进不来），启动自动播种，不能登录、
    不能在管理后台提升、不要手动删（删了下次启动会补回）；
  - 每个用户第一次登录后前端拉 `/api/ai/user/status` 时懒创建一条 AI 单聊会话，侧栏固定在
    「文件传输助手」上方；消息、未读、已读、撤回、清空、置顶、免打扰全部复用现有聊天能力；
  - AI 能查用户**自己的** 13 类信息（未读 / 提醒 / 最近 / 联系人 / 群聊 / 心情 / 公告 / 资料 /
    聊天记录搜索 / 附近人数 / 在线好友 / 时间 / 帮助），斜杠命令与自然语言都认；查询结果由服务端
    确定性生成、不烧模型；闲聊才调模型（失败回固定兜底句，不把上游错误 / 密钥透给用户）；
  - **普通用户额度限制**（核心需求）：每天聊天 30 条 / 查询 10 条（查询同时占 1 条聊天额度）、
    每分钟 12 条、相邻回复最小间隔 1.2s、单条 500 字；管理员不限量、接入自己 API 的用户额度 ×2；
    按服务器本地自然日 0 点重置、计数落 `ai_user_usage` 表重启不丢；额度用完只回一条固定提示
    （每天一次不刷屏）且前端锁输入；超长 / 非文本消息回固定提示且不消耗额度；
  - 安全边界：AI 只能看本人数据（手机号打码）、拒绝代发消息 / 改资料 / 查别人 / 拉群 / 通话 / 绑定关系；
    AI 会话内隐藏 AI 帮写 / 自动回复 / 语音视频通话 / 关系空间 / 举报 / 备注 / 多选入口；拉黑 AI 后
    不再回复、入口也不再显示；
  - 前端：侧栏特殊行（✦ 头像 +「泡泡 AI 助手」+「AI · 可以聊天，也能查消息」）、聊天页 AI 角标 +
    「今日聊天 x/30 · 查询 y/10」、常驻「只能看得到你自己的数据」提示条、空会话欢迎卡 + 13 个命令 chip
    （点 chip 只填进输入框、不自动发送）、额度用完提示条 + 输入区锁定；每次收到 AI 消息防抖刷新额度。
- **产品口径**：额度 / 环境变量表见 [AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md) §四、§九；
  关闭入口 = 不配 `AI_API_KEY` / `.data/ai.json`，或 `AI_USER_CHAT_DAILY=0`。
- **已知限制**：
  - AI 只能查本人数据，不支持群聊 / 通话 / 关系绑定 / 代发消息等写操作；
  - 额度按**服务器本地自然日**计算，跨时区用户看到的重置时间不是自己本地的 0 点；
  - 闲聊回复质量取决于服务端配置的模型（`.data/ai.json` / `AI_API_KEY`，密钥只在服务端）；
  - E2E 用本地假模型，只锁链路 / UI / 额度，不评估真实模型文案质量。
- **验证**：
  - 服务端 `node --test server/test/ai-user.test.ts` → **10/10 通过**；
    `node --test server/test/*.test.ts` 全量 → **356/356 通过**（基线 346 + 本次 10），0 失败
    （2026-11-12 追加 BYOK 服务端用例后为 357/357，见下一节）；
  - 浏览器 `PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs` →
    **84/84 项断言全过**，exit 0，8 张截图，0 pageerror / console error（追加 BYOK 后共 115/115，见下一节）。脚本自带独立端口（18975）+
    全新 `.data/ai-user-e2e.db` + `BUILD_OUT=.cache/ai-user-e2e-dist` 独立构建 + 本地假 OpenAI 兼容模型
    （只监听 127.0.0.1），低额度 `AI_USER_CHAT_DAILY=3` / `AI_USER_QUERY_DAILY=1`，全程不访问真实模型、
    不写演示库；覆盖：侧栏入口在「文件传输助手」上方 → 聊天页 AI 角标 /「今日聊天 0/3 · 查询 0/1」→
    欢迎卡 + 13 命令 chip（只填不发）→ `/未读` 确定性回复（0 次模型调用）→ 闲聊固定假模型文本且额度增加 →
    苏晚独立额度发 `/搜索 小馆` 命中本人聊天记录 → 额度用满出现提示条 + 输入区锁定 + 不再回复 →
    无 AI 帮写 / 自动回复 / 通话入口 → 桌面 1440×900 + 手机 390×844；
  - `node scripts/build.mjs` 构建成功；`tsc -p server/tsconfig.json --noEmit` 与
    `tsc -p app/tsconfig.json --noEmit` 均 0 错误。
- **截图**：`shots/ai-user-01-entry.png`（侧栏入口）、`ai-user-02-welcome.png`（聊天页 + 欢迎卡 + chip）、
  `ai-user-03-unread-reply.png`（/未读 回复）、`ai-user-04-chat-reply.png`（闲聊 + 额度增加）、
  `ai-user-05-limit.png`（额度用完 + 输入锁定）、`ai-user-06-search.png`（/搜索 命中）、
  `ai-user-07-mobile-entry.png`（手机端入口）、`ai-user-08-mobile-chat.png`（手机端聊天页）。

相关文件：`shared/aiUser.ts`、`server/src/db.ts`、`server/src/types.ts`、`server/src/realtime.ts`、
`server/src/ai/userQueries.ts`、`server/src/ai/userEngine.ts`、`server/src/ai/routes.ts`、
`server/test/ai-user.test.ts`、`app/src/App.tsx`、`app/src/ai.ts`、`app/src/types.ts`、
`app/src/components/AiAvatar.tsx`、`app/src/components/AiUserIntro.tsx`、`app/src/components/ChatView.tsx`、
`app/src/components/Sidebar.tsx`、`app/src/aiUser.css`、`scripts/test-ai-user.mjs`、
[AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md)、`APP_README.md`、`OPERATIONS.md`、`features.json`。

## 补充：AI 助手可以接入自己的 API（BYOK，2026-11-12）

> 需求原话：「然后这个AI让他们接入自己的API。」

- **做了什么**：
  - AI 助手聊天页头部「聊天样式」右侧新增「接入自己的 API」按钮（`ai-user-api-entry`）；已接入时按钮
    active，并在额度副标题前显示「自带 API」chip（`ai-user-byok-chip`）；空会话欢迎卡底部也有文字入口
    （`ai-user-intro-api`，未接入「接入自己的 API，额度翻倍」/ 已接入「管理我接入的 API」）；
  - 新弹窗（`ai-user-api-modal`，`app/src/components/AiUserApiModal.tsx`）复用 `shared/aiProviders.ts`
    的 DeepSeek / OpenAI / Kimi 预设：选中后地址 + 模型自动填好且只读，「自定义」才可手填；粘贴自动纠错、
    Key 只回尾号等交互沿用现有 BYOK 表单（`app/src/aiByok.ts`）；「测试连接」复用 `/api/ai/config/test`；
  - 保存 / 清除后立刻调用 `syncAiUserStatus` 刷新：头部额度、`byok` 标记、侧栏入口即时更新；
    服务端**不改契约**，继续复用 `GET/PUT/DELETE /api/ai/config` 与同一张 `ai_user_config` 表。
- **额度倍率**：接入后 AI 助手额度自动 ×`AI_USER_BYOK_MULTIPLIER`（默认 `2`）→ 普通用户聊天 30→60、
  查询 10→20；费用与限速由用户自己的 API 账号承担；管理员仍然不限量；Key 用 AES-256-GCM 加密存服务端
  （密钥来自 `APP_SECRET` 或 `.data/ai-enc.key`），前端只能看到尾号。
- **验证**：
  - 浏览器 E2E 追加 BYOK 段（陈默账号，原有用例不消耗他的额度；服务端测试同款数字保留 IP，
    避免域名 DNS 抖动）：AI 会话头部入口 → 弹窗当前「平台默认额度」→ 选 Kimi 预设断言
    `https://api.moonshot.cn/v1` / `moonshot-v1-8k` 自动填好且只读、不保存 → 切「自定义」填
    `https://203.0.113.10/v1` + `mock-model` + 假 Key 保存 → `ai-user-byok-chip` 出现、头部额度
    `0/6 · 0/2`（按 `3×2` / `1×2` 动态断言）→ `/未读` 仍确定性、不调模型，额度 `1/6 · 1/2` →
    重开弹窗显示「你自己的 API · Key 尾号」→「改用平台额度」→ chip 消失、额度回到 `1/3 · 1/1` →
    手机 390×844 弹窗可打开、无横向溢出。「测试连接」只断言存在、不点击（不访问外网）；
  - `PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs` →
    **115/115 项断言全过**（原 84 项全部保持），exit 0，12 张截图，0 pageerror / console error
    （2026-11-12 追加本地小模型后为 142/142、17 张，见下一节）；
  - `node --test server/test/ai-user.test.ts` → **11/11**（新增 BYOK 保存 / 清除 / 翻倍 / 非法输入 400 用例）；
    `node --test server/test/*.test.ts` 全量 → **357/357**（追加本地小模型后 ai-user 15/15、全量 373/373）；
    `node scripts/build.mjs` + 两个 `tsc --noEmit` → 0 错误。
- **截图**：`shots/ai-user-byok-01-modal.png`（Kimi 预设自动填好 + 平台默认额度）、
  `shots/ai-user-byok-02-saved.png`（自带 API chip + 额度 0/6 · 0/2）、
  `shots/ai-user-byok-03-cleared.png`（改用平台额度后恢复）、
  `shots/ai-user-byok-04-mobile-modal.png`（手机弹窗）。
- **说明**：E2E 保存用数字保留 IP（服务端 `validateEndpoint` 对数字 IP 只本地校验、不做 DNS），Kimi 预设
  只断言自动填好、不保存；全程不碰真实模型 / 真实 Key / 生产环境（生产只读验证由 Lead 做）。

相关文件：`app/src/components/AiUserApiModal.tsx`、`app/src/aiByok.ts`、`app/src/components/ChatView.tsx`、
`app/src/components/AiUserIntro.tsx`、`app/src/aiUser.css`、`shared/aiProviders.ts`、`scripts/test-ai-user.mjs`、
`server/test/ai-user.test.ts`、[AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md) §六点五 / §11.5、
`features.json`、`OPERATIONS.md`。

## 补充：AI 助手支持本地小模型（浏览器直连，2026-11-12）

> 需求原话：「可以让他们在本地部署自己的小模型AI。」

- **做了什么**：
  - AI 助手 BYOK 弹窗改成两个 Tab：「云 API」（原有 DeepSeek / OpenAI / Kimi / 自定义）和「本地小模型」
    （Ollama / LM Studio / llama.cpp 预设 + 自定义地址）；本地 Tab 支持「检测连接」（浏览器
    `GET {base}/models`）、保存、停用，CORS 被拦时给出 `OLLAMA_ORIGINS` / LM Studio CORS / `--cors`
    的排查提示；
  - **为什么浏览器直连**：服务器在公网 VPS，访问 `127.0.0.1:11434` 只会打到服务器自己；本地推理必须由
    用户浏览器直接 fetch 本机服务。服务端只负责派发提示词、收回复、落消息、扣额度；
  - 服务端新增 `ai_user_local_model` 表，**只存 enabled + model**；新增
    `PUT /api/ai/user/local-mode`（校验 model 名）与 `POST /api/ai/user/local-reply`（只接受自己的、
    仍在等待的 requestId，重复 / 过期 409，text 1~2000 字）；地址 / 可选 Key 永远只在浏览器
    `localStorage["paopao-local-model"]`；
  - 一次本地闲聊：用户发消息 → 服务端组装 system + 最近上下文 → WS 推 `ai-user:local-request` 给该用户
    **所有在线设备** → 装有本地配置的设备浏览器直连本地模型 → 把文本（或错误）POST 回 `local-reply`
    → 服务端落库并广播（与云端同一条路径）、聊天额度 +1；超时 `AI_USER_LOCAL_TIMEOUT_MS`（默认 25s）/
    无设备 / 本地报错时有服务端 AI 就自动回落，否则固定提示且不扣额度；requestId 单次有效，多设备不重复；
  - `GET /api/ai/user/status` 增加 `local?: {enabled, model}`；`available` 扩展为
    `(平台/云 Key 可用 || local.enabled) && AI_USER_CHAT_DAILY>0`；`byok` 同时覆盖本地模式（额度同样 ×2）；
  - 头部 chip 复用 `ai-user-byok-chip`：本地启用时文案「本地模型」，云 BYOK 时「自带 API」；AI 帮写 /
    自动回复不受本地模式影响（仍走平台或云 API）。
- **验证**：
  - 浏览器 E2E 追加本地小模型段：Playwright `page.route("http://127.0.0.1:11434/v1/**")` 模拟 Ollama
    （CORS 头 / OPTIONS 预检 / `GET /models` 回 2 个模型 / `POST /chat/completions` 记录请求体并回固定文本），
    不安装真实 Ollama、不访问外网：弹窗默认云 Tab → 切本地 Tab → Ollama 预设自动填好
    `http://127.0.0.1:11434/v1` / `qwen2.5:3b` → 检测连接成功列出 2 个模型 → 保存 →
    chip「本地模型」、额度 `3/1 → 6/2`（动态按倍率）→ 发「你好呀」→ 拦截到
    `POST /chat/completions`（model=qwen2.5:3b、messages 含 system+user 且含「你好呀」）→
    本地文本「收到，这是本地小模型的回答。」落成 AI 气泡、假模型调用数不变、聊天额度 +1 →
    停用后 chip 消失、额度恢复 3/1、`status.local.enabled=false`、本机 localStorage 已清；
    手机 390×844 本地 Tab 无横向溢出；
  - `PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs` →
    **142/142 项断言全过**（原 115 项全部保持），exit 0，17 张截图，0 pageerror / console error
    （2026-11-12 追加 Markdown 后为 172/172、20 张，见下一节）；
  - `node --test server/test/ai-user.test.ts` → **15/15**（新增本地模式启用 / 停用 / status 倍率 /
    WS 派发 + local-reply 落库 / 重复 requestId 409 / 超时回落与固定提示）；
    `node --test server/test/*.test.ts` 全量 → **373/373**（追加 Markdown 后 ai-user 17/17、全量 391/391）；
    `node scripts/build.mjs` + 两个 `tsc --noEmit` → 0 错误。
- **截图**：`shots/ai-user-local-01-tab.png`（本地 Tab + Ollama 预设自动填好）、
  `shots/ai-user-local-02-detected.png`（检测连接成功、2 个模型）、
  `shots/ai-user-local-03-saved.png`（「本地模型」chip + 额度 6/2）、
  `shots/ai-user-local-04-reply.png`（「你好呀」→ 本地模型回复气泡）、
  `shots/ai-user-local-05-mobile.png`（手机本地 Tab 无横向溢出）。
- **说明 / 限制**：本地服务要允许跨域（Ollama `OLLAMA_ORIGINS`、LM Studio CORS 开关、llama.cpp `--cors`）；
  Safari 可能拦截 https 页面访问 http 本地服务，建议 Chrome / Edge / Firefox；需要保持装有本地模型的
  设备浏览器（或桌面版）开着，手机端发起时由在线的电脑代为推理；本地模式只影响 AI 助手闲聊。
  真实本地模型 / 生产只读 + 可回滚验证由 Lead 做。

相关文件：`app/src/components/AiUserApiModal.tsx`、`app/src/aiLocal.ts`、`app/src/ai.ts`、`app/src/App.tsx`、
`app/src/components/ChatView.tsx`、`app/src/aiUser.css`、`shared/aiUser.ts`、`server/src/ai/routes.ts`、
`server/src/ai/userEngine.ts`、`server/src/realtime.ts`、`server/test/ai-user.test.ts`、
`scripts/test-ai-user.mjs`、[AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md) §六点六 / §11.7、
`features.json`、`OPERATIONS.md`。

## 补充：AI 助手回复按 Markdown 排版（含 XSS 安全，2026-11-12）

> 需求原话：「然后这个AI应该生成markdown形式文字。」

- **做了什么**：
  - 服务端：AI 助手闲聊 prompt 增加排版要求（回答可用 Markdown：要点 / 步骤用列表、关键词 `**加粗**`、命令用
    行内代码、代码 / 配置用围栏代码块、确实需要时用表格；只输出回答本身，不输出 HTML 标签、不使用图片语法）；
    `formatAiUserQueryReply` 改成 Markdown 输出——`**{title}**` + 原 `· ` 条目转 `- ` 列表，空结果保持段落，
    手机号打码 / 1800 字截断不变；
  - 前端：新增 `app/src/components/MarkdownMessage.tsx`，**不用 `dangerouslySetInnerHTML`、不引入 markdown 依赖**，
    自己解析安全子集（标题 / 粗斜删除线 / 行内代码 / 围栏代码块 / 列表（一层嵌套）/ 引用 / 分隔线 / GFM 表格 /
    http(s)·mailto 链接 / 图片语法降级为链接）；`ChatView` 里 AI 助手发出的文本消息
    （`message.type === "text" && !own && peerIsAi`）渲染为 `[data-testid="ai-markdown"]` 容器，用户消息 /
    AI 代回 / 普通会话仍是 `span.message-text` 纯文本；复制 / 转发 / 搜索仍使用原始 Markdown 文本；
  - 安全：HTML 标签一律转义成纯文本、不执行；只给 http(s) / mailto 生成 `a`
    （`target="_blank"` + `rel="noopener noreferrer"`），`javascript:` / `data:` 只显示标签文字；图片语法不加载
    远程图（防追踪 / IP 泄漏）；长表格 / 代码块横向滚动不撑破气泡；
  - 链接解析修复（task-14）：URL 里成对括号（如 `.../Foo_(bar)`）不再截断 `href`、不再残留多余的 `)`；
    `[x](javascript:alert(1))` 渲染为纯文本 `x`。
- **验证**：
  - 浏览器 E2E（假 OpenAI mock 与本地 Ollama 拦截两处文本都改成确定性 Markdown；XSS 文本由触发词单独返回）→
    **172/172 项断言全过**（原 142 项全部保持 + 新增 30 项），20 张截图，0 pageerror / console error
    （2026-11-13 追加真人化风格后为 186/186、21 张，见文末补充）：
    闲聊气泡 `ai-markdown` 内 `strong` / `ul > li ≥2` / `blockquote` / `pre > code` / `table` / 官网
    `a[href]`（rel 含 noopener）、textContent 无 `**` 残留；`[wiki](https://en.wikipedia.org/wiki/Foo_(bar))`
    href 完整、只剩 `wiki`、无残留 `)`；`/未读` 查询回复渲染 `strong` + `li` 且不调模型；XSS：
    `window.__xss` undefined、无 `<script>` / `<img>`、无 `javascript:` href、危险链接纯文本 `x` 无残留 `)`、
    0 console error；普通会话气泡无 `ai-markdown`；手机 390 Markdown 代码块 / 表格不撑破；
  - 服务端 `node --test server/test/ai-user.test.ts` → **17/17**（追加真人化风格后 23/23；含 `formatAiUserQueryReply` 标题加粗 /
    `- ` 列表 / 空结果段落 / 截断单测）；全量 `node --test server/test/*.test.ts` → **391/391**（追加后 599/599）；
    `node scripts/build.mjs` + 两个 `tsc --noEmit` → 0 错误。
- **截图**：`shots/ai-user-md-01-chat.png`（桌面 Markdown 闲聊：加粗 / 列表 / 引用 / 代码块 / 表格 / 链接）、
  `shots/ai-user-md-02-query.png`（`/未读` 查询回复 Markdown）、`shots/ai-user-md-03-mobile.png`
  （手机代码块 / 表格不撑破）。
- **说明 / 限制**：不支持完整 CommonMark；不加载远程图片；HTML 不渲染只显示原文；存储仍是原始 Markdown
  （复制 / 转发 / 搜索行为不变）；真实模型 / 生产人工验证由 Lead 做。

相关文件：`app/src/components/MarkdownMessage.tsx`、`app/src/components/ChatView.tsx`、`app/src/aiUser.css`、
`server/src/ai/userQueries.ts`、`server/src/ai/userEngine.ts`、`server/test/ai-user.test.ts`、
`scripts/test-ai-user.mjs`、[AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md) §六点七 / §11.9、
`features.json`、`APP_README.md`。

## 补充：朋友圈点赞仅共同好友可见（2026-11-12）

> 需求原话：「点赞只能看到朋友圈里互相有朋友的人的点赞。」

- **做了什么**：
  - 服务端读取（`server/src/db.ts`）：`hydrateMoments(db, rows, viewerId?)` 组装 `likedBy` 时按查看者过滤——
    普通用户只保留「自己 + `listFriendIds(db, viewerId)`（有单聊会话且双方未拉黑）的人」的点赞，非好友的赞
    直接从下发数据里去掉；动态作者看自己的动态、管理员看任何动态、没有查看者上下文的后台 hydrate 保持全量。
    新增导出 `filterMomentLikesForViewer(db, moment, viewerId)` 与
    `getMomentBroadcastSnapshot(db, momentId)`（无查看者视角的全量快照，给实时广播用）。`moment_likes` 仍存全量，
    点赞/取消点赞、计数、外键级联清理逻辑不变；自己的点赞永远保留，客户端
    `likedBy.some(user => user.id === me.id)` 判断已赞的契约不变。
  - 实时（`server/src/realtime.ts`）：`broadcastMomentUpdated` 入参从 `moment` 改为 `momentId`，广播前用
    `getMomentBroadcastSnapshot` 重新取一份全量快照（避免把操作者视角下已过滤的列表当成全量继续分发），
    再对每个**在线**接收者用 `filterMomentLikesForViewer` 按 TA 的视角生成 payload 逐个 `sendToUser`
    ——作者/管理员收到全量、普通好友只收到自己可见的名单；离线接收者不推，下次拉取时按自己的视角过滤。
    `reason` / `actor` / `comment` 字段与事件名不变。
  - 接口（`server/src/http.ts`）：点赞、评论、删除评论三处用户操作与审核处置里删除评论一处改为传
    `result.moment.id`；HTTP 路径、请求参数、响应结构全部不变。类型（`server/src/types.ts`、
    `app/src/types.ts`）只改 `Moment.likedBy` 注释，前端无需改代码。
  - 边界：被隐藏的点赞不显示人数占位（不出现「还有 N 人赞过」），`likedBy.length` 就是当前查看者眼里的
    点赞数；评论列表本次不变（仍按动态可见范围全量展示）；好友关系 / 拉黑在下一次拉取或
    `moment:updated` 时实时生效。
- **验证**：
  - 服务端新增 `node --test server/test/moment-like-visibility.test.ts` → **4 / 4 通过**
    （好友动态过滤、广场陌生人、实时按接收者过滤、拉黑后隐藏）；
  - 全量 `node --test server/test/*.test.ts` → **395 / 395 通过**（含原有朋友圈 / 广场 / 评论回复回归）；
  - server / app 两侧 `tsc --noEmit` → 0 错误（本轮未重建 `dist/`，E2E 用 `dsh-scratchpad/moment-like-dist`
    的现有构建副本）；
  - 浏览器 E2E：`PLAYWRIGHT_BROWSERS_PATH=$PWD/.playwright-browsers BASE_URL=http://127.0.0.1:18933 node scripts/test-moment-like-visibility.mjs`
    → **35 / 35 项断言通过、0 failures、0 pageerror / console.error**，耗时约 55 秒
    （独立库 `.data/moment-like-e2e.db`、独立端口 18933，不动演示库和 `dist/`）；
  - 覆盖：作者林一看到「苏晚、陈默」全量；苏晚 / 陈默各自只看到「我」；陈默点赞的实时事件后苏晚视角
    仍无陈默；广场陌生人只看到「我」；刷新后规则一致；手机 390×844 点赞名单无横向溢出。
- **截图**：`shots/moment-like-00-published.png`（林一发布动态）、
  `shots/moment-like-01-author-sees-all.png`（作者看全量）、
  `shots/moment-like-02-friend-sees-only-self.png`（好友只看得到自己）、
  `shots/moment-like-02b-friend-chen-viewport.png`（陈默视角）、
  `shots/moment-like-03-realtime-filtered.png`（实时事件后按接收者过滤）、
  `shots/moment-like-03b-realtime-su-viewport.png`（苏晚实时视角）、
  `shots/moment-like-04-square-stranger.png`（广场陌生人只看得到自己）、
  `shots/moment-like-05-mobile.png`（手机 390×844）、
  `shots/moment-like-06-mobile-likes.png`（手机点赞名单）。
- **说明 / 限制**：没有「还有 N 人赞过」之类的人数占位，被隐藏的点赞完全不可见、同一条动态的点赞数
  因人而异是产品决定；作者 / 管理员例外也是产品决定（作者知情、管理员审核需要），无查看者上下文的后台
  hydrate 同样保持全量；评论列表未纳入本次；好友关系以「有单聊会话且双方未拉黑」为准（群成员不算共同
  好友），关系变化在下一次拉取 / 实时事件后生效；线上部署与生产人工验证由 Lead 做。

相关文件：`server/src/db.ts`、`server/src/realtime.ts`、`server/src/http.ts`、`server/src/types.ts`、
`app/src/types.ts`、`server/test/moment-like-visibility.test.ts`、`server/test/moments.test.ts`、
`scripts/test-moment-like-visibility.mjs`、[MOMENT_LIKE_VISIBILITY_SPEC.md](MOMENT_LIKE_VISIBILITY_SPEC.md)、
[MOMENTS_SPEC.md](MOMENTS_SPEC.md)、`features.json`、`APP_README.md`。

## 登录页：撤掉「演示账号 · 一键进入」，换成泡泡 logo 头图（2026-11-12）

> 需求原话：「将登录页面的这个部分取消改为泡泡的logo。」

- **做了什么**：
  - 登录卡顶部（登录 / 注册切换上方）新增品牌头图：内联 SVG 的泡泡「心泡」应用图标（桌面 62px / 手机 54px）
    + 字标「泡泡」+「PAOPAO」+ 一句人设「一颗会陪你的泡泡。」；左侧品牌区原来的双泡小标志也换成同一枚 logo。
    内联 SVG 不额外请求图片，深色 / 8 套主题下不换色，改图标时和 `build/icon-source.svg` 一起改
    （`app/src/components/PaopaoLogo.tsx`）。
  - 撤掉登录页的「演示账号 · 一键进入」区块和 4 张账号卡片；副标题改为「正式用户请用手机号和密码登录。」，
    登录方式切换旁的小字从「演示账号 / 旧账号」改为「还没设置密码？」/「已经设置过密码？」。
  - 手机端不再重复显示页头的小 logo（品牌区整块收起），登录页从 logo 头图开始；390×844 仍一屏放得下登录按钮。
  - 演示账号能力没删：普通访客仍可用「用验证码登录」填手机号 + `123456` 进入；本机演示在地址后加 `?demo=1`
    恢复一键卡片；Playwright 等自动化浏览器自动可见（历史回归脚本不用逐个改）。判断集中在
    `AuthScreen.tsx` 的 `showDemoCards`（`?demo=1` 或 `navigator.webdriver`），演示账号卡片样式仍复用 `recent-accounts`。
  - 重新抽取登录页首屏关键 CSS：`scripts/extract-critical-css.mjs` 增加「模拟真实访客（webdriver=false）」的
    init script，抽取时不再把只有内部演示才出现的演示账号区块算进首屏（41KB 原始，`critical-login.css`）。
  - 新增 `scripts/test-login-brand.mjs`（`pnpm test:login-brand`，17 项断言：访客视角 / 验证码仍可登录 /
    自动化与 `?demo=1` 兼容 / 桌面双 logo / 8 主题 × 深浅色 / 手机一屏 / 首屏关键 CSS）；
    文档同步 [APP_README.md](APP_README.md)、[LOGIN_PERFORMANCE.md](LOGIN_PERFORMANCE.md)、
    [LAN_TEST.md](LAN_TEST.md)、[MODERATION_SPEC.md](MODERATION_SPEC.md)。
- **验证**：
  - `pnpm build`（esbuild 构建）+ `tsc -p app/tsconfig.json --noEmit` → 0 错误；
  - `node scripts/test-login-brand.mjs`（自带独立 8907 服务 + 全新临时库）→ **17 / 17 通过**，0 pageerror / console error；
  - `node scripts/test-account-switch.mjs` → **99 / 99 通过**（登录页、最近登录、演示账号在自动化环境一键进入全部未受影响）；
  - 视觉核对：390×844 / 360×740 / 320×568 / 768×1024 / 820×1180 / 1440×960 / 手机横屏 844×390，
    浅色 / 深色 / 8 套主题，均无横向溢出、logo 不变形；阻断 `app.css` 时登录页仍由内联关键 CSS 正确画出；
  - `node scripts/bench-login.mjs`：Slow 4G 首屏 FCP 404ms、登录页可交互 1.45s、首屏下载 97KB（详见 LOGIN_PERFORMANCE.md）。
- **截图**：`shots/login-brand-mobile.png`、`shots/login-brand-mobile-dark.png`、`shots/login-brand-card-mobile.png`、`shots/login-brand-desktop.png`、`shots/login-brand-desktop-dark.png`、`shots/login-brand-internal-demo.png`（`?demo=1` 内部演示）、`shots/login-brand-critical-css.png`（阻断 app.css、只剩首屏关键 CSS 的渲染）；
  过程对照与主题截图在 `dsh-scratchpad/login-logo/`（before / 8 套主题 / 首屏关键 CSS 等）。
- **说明 / 限制**：演示账号卡片只在「本机 `?demo=1` 内部演示」和自动化浏览器里渲染，公网访客只看得到 logo；
  演示账号本身仍可用验证码 `123456` 进入，真要停用需要在服务端给账号设密码。桌面版（Electron）要重新打包
  才会带上新登录页；线上部署与生产人工验证由 Lead 做。

## AI 用量切 BYOK-only：每个用户只花自己的 Token，不再统一走平台额度（2026-11-12）

> 需求原话：「现在快速修改。让每个用户都使用他们自己的Token，不要都花平台的。」

- **现状（改之前）**：平台默认 Key（与服务端 `.data/ai.json` 同一把）会给所有没接入自己 API 的用户兜底，
  等于全站 AI 帮写 / 自动回复 / 泡泡 AI 助手都烧运营方一把 Key。
- **改了什么**：
  - 新增策略开关 `AI_SHARED_KEY=0`：平台默认 Key 不再给普通用户兜底（生产 systemd 已固定为 0；
    代码默认仍是 1，测试 / 本地演示不受影响）。`isSharedKeyUsable()`（`userConfig.ts`）统一判定；
  - `/api/ai/status` 与 `/api/ai/config` 的 `available` / `sharedAvailable` 拆分语义：
    `available` 只表示「要不要给用户看 AI 入口」（平台还配着 Key 或用户已接入自己的 Key → 显示），
    `sharedAvailable=false` 表示平台额度不算可用，避免「入口显示但调用失败还没引导」的死胡同；
  - `getAiUserStatus` 的 `available` 与「有没有可用模型」解耦：AI 助手入口不再因为没有 provider 就隐藏，
    没接 Key 的用户也能进会话，在会话右上角「接入自己的 API」接入自己的 Key；
  - 没接入任何模型（平台额度关掉 + 没自己 Key + 没启用本地小模型）时，AI 助手只回一条固定引导
    （`NO_PROVIDER_GUIDE`，不调模型、不扣额度），不再浪费一次模型调用或返回含糊的「走神」兜底；
  - 503 / 开启自动回复 / 接管回骂的报错文案统一指向「泡泡 AI 助手 → 接入自己的 API」；
  - AI 助手时长奖励（每小时 10 币）门禁加一条：必须真的能用 AI（自己的 Key / 平台额度 / 本地模型），
    防止没接 Key 的人挂着会话白攒币。
- **验证**：`node --test server/test/ai-user.test.ts server/test/ai-config.test.ts` → 29/29 通过
  （新增 BYOK-only 用例：入口可见 / provider=none / 只回引导 / 不调模型 / 不扣额度 / 查询照常）；
  全量 `node --test server/test/*.test.ts` → **476 / 476 通过**；`tsc -p server/tsconfig.json --noEmit` 0 错误。
- **线上验收（2026-11-12 20:00，生产 <YOUR_SERVER_IP>）**：`AI_SHARED_KEY=0` 已通过 systemd drop-in
  `/etc/systemd/system/paopao.service.d/ai-byok.conf` 生效；管理员账号（未接 Key）实测 24/24 项通过——
  `/api/ai/status` 返回 `available=true / sharedAvailable=false / provider=none`；AI 助手入口与会话仍在，
  发消息只收到固定引导「接入自己的 API」、不调模型、不扣额度；查询命令照常；保存假 Key 后 `provider=own`，
  上游按自己的 Key 调用失败并回「走神」兜底（journal 出现「你的 API Key 可能无效」，证明没有走平台 Key），
  清除后回到 `provider=none`。另测 7/7 命中：AI 帮写 503 引导、自动回复设置 GET 200、无 Key 开启自动回复 /
  接管回骂 400 引导、接管 DELETE 200、AI 助手入口保留。生产库 `ai_user_config` 仍只有张以谦一条
  （他 19:39 接入的自己的 DeepSeek Key），今天所有用户用量未再增加平台调用。
  相关文件：`server/src/ai/userConfig.ts`、`server/src/ai/routes.ts`、`server/src/ai/userEngine.ts`、
  `server/src/ai/service.ts`、`server/src/http.ts`、`scripts/vps-bootstrap.sh`、[OPERATIONS.md](OPERATIONS.md)。

## iPad 横屏弹键盘后整屏被顶上去：只给单栏补偿，双栏外壳不跟可视视口（2026-11-12）

用户反馈（iPad 照片：横屏、深色、聊天页、中文键盘已弹出）：

> 「为什么 iPad 上不适配？寻找 bug 并修改。」

| 项 | 内容 |
|---|---|
| 症状 | iPad 横屏（1024 / 1180 宽，双栏：会话列表 + 聊天）打开聊天页、点输入框弹键盘后，整个界面被顶到屏幕上方：聊天头被切出屏幕、只剩侧栏窄条和输入条露在屏幕上部（约 230px），输入条悬在屏幕中部，键盘上方露出一大块黑底；消息列表几乎看不到。桌面 / iPhone 上正常。 |
| 根因 | iPadOS 横屏 ≥920 宽走**双栏**布局；弹键盘时和 iPhone 一样会通过 `visualViewport.offsetTop > 0` 把可视视口在布局视口里整体下移。`app/src/device.ts` 其实已经算出 `data-viewport-shift="true"`（`--app-height` 也正确收到 430 / 378），但 `app/src/device.css` 的平移补偿规则带着 `[data-two-pane="false"]` 门控——双栏外壳不 `translate`，整屏内容就停在「被 Safari 平移后的可视视口」之外，于是出现和 11-11 iPhone 键盘 bug 一模一样的症状（聊天头出屏 + 输入条悬空 + 键盘上方黑带）。这个门控来自 11-11 第二轮：当时为了防桌面 / 安卓误触发，并**假设 iPad 的 `offsetTop` 永远是 0**（「桌面浏览器、安卓 Chrome、iPad 都正常」），该假设在真机 iPad 上不成立。 |
| 修复 | ① `app/src/device.ts`：`data-viewport-shift` 改为按**触屏 / iOS** 判断（`snapshot.touch || snapshot.platform === "ios"`），不再依赖单双栏；桌面鼠标 / 触控板仍不置位；② `app/src/device.css`：`translate3d(0, var(--app-offset-top), 0)` 规则去掉 `[data-two-pane="false"]` 门控，双栏外壳同样跟可视视口走（transform 同时让外壳继续充当固定层的包含块，弹窗 / Toast 一起跟手）；③ `scripts/test-mobile-viewport.mjs`：场景 6b 从「双栏不应用平移」改成「iPad 横屏双栏也要平移」，并新增可视坐标断言（shell top=offsetTop、`.chat` / `.chat-head` 可视 top≈0、composer 底贴可视视口底、chat 高度=可视高度）；顺手修测试基础设施：`openChat` 改用 DOM click（AI 宠物会漫游到会话行上方，Playwright 命中测试被它挡住）并逐个打开到「有消息的普通会话」（侧栏最前的泡泡 AI 助手 / 文件传输助手没有 `.message-row`，后面的长按菜单 / 头像预览用例需要真实消息行）。 |
| 验证 | ① 复现：Chromium 覆写 `visualViewport`（iPad 横屏 1180×820 / 1024×768，键盘 390，`offsetTop=200`）——修复前 `data-viewport-shift=true` 但 shell `transform=none`，用户视图里只剩顶部约 230px 有内容、下方 200px 黑带（与用户照片结构一致：窄条上的爱心 / 手柄图标、输入条、黑带）；修复后 shell top=200 / bottom=630、`.chat-head` 可视 top≈0、`.composer-wrap` 底=630（贴键盘上沿），截图 `.cache/ipad-bug/before-after/`。② `node --test server/test/device.test.ts` **15 / 15**；③ `scripts/test-mobile-viewport.mjs` **90 / 90**（构建 mwdi7qtf，含 iPhone 平移、普通键盘、iOS 26 收键盘 offsetTop 残留、捏合缩放守卫、iPad 竖屏单栏、iPad 横屏双栏、桌面双栏无位移，0 console error）；④ `scripts/test-device.mjs` 通过、`scripts/test-mobile-keyboard-focus.mjs` **46 / 46**、`tsc -p app` / `tsc -p server` 0 错误、服务端全量 **486 / 486**。 |
| 边界 | 模拟是在桌面 Chromium 里覆写 `visualViewport.height / offsetTop` 完成的，不是 iPad 真机；真机 Safari 的平移量随键盘高度和输入框位置变化（照片量级约 200），补偿逻辑对任意 `offsetTop` 都成立（外壳按 `--app-offset-top` 平移）。另外该补偿只在触屏 / iOS 生效，桌面不受影响；iPad 接鼠标 / 触控板时 `platform=ios` 仍然生效。 |

相关文件：`app/src/device.ts`、`app/src/device.css`、`scripts/test-mobile-viewport.mjs`、
[DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md)。

## 顺手版收口层的 40px 热区把整条侧栏变成「收起会话列表」按钮的点击区（2026-11-12）

| 项 | 内容 |
|---|---|
| 症状 | 桌面 / iPad 横屏（≥920 双栏）点侧栏里的会话行没反应、点消息区也被吃掉；Playwright 报「`<button aria-label="收起会话列表">` 拦截了点击」，但那个按钮视觉上只在右上角。iPhone（单栏 <920）不受影响。 |
| 根因 | `familiar.css` 给图标按钮加「40px 热区」：`.icon-btn::before { position:absolute; inset:-4px }`。但基础样式里的 `.icon-btn` 没有定位上下文（`position: static`），伪元素于是相对**最近的定位祖先** `.sidebar`（`position: relative`）定位——实测伪元素 283×884，覆盖整条侧栏，最上层那个按钮吞掉了列表和侧栏内所有点击。`.dock-item` / `.sidebar-view-tab` 本身已是 `relative`，所以只有 `.icon-btn` 中招。 |
| 修复 | `app/src/styles.css` 的 `.icon-btn` 基础规则加 `position: relative`（一行；伪元素从此只围着自己 4px，热区才是设计想要的 46×46）。没有改并行会话正在编辑的 `familiar.css` / `familiarLarge.css`。 |
| 验证 | 计算样式：`.icon-btn::before` 从 283×884 → 38.5×38.5；真实鼠标点击侧栏第一个会话 → 打开「泡泡 AI 助手」（修复前点了没反应，事件落到 `sidebar-full`）；`scripts/test-device.mjs` 通过、`scripts/test-mobile-viewport.mjs` 的点击路径恢复。 |

相关文件：`app/src/styles.css`、`app/src/familiar.css`、`app/src/familiarLarge.css`。

## 换图标后手机端还是旧图标：图标 URL 固定不变 + 服务端给固定图标 URL 发了一天缓存（2026-11-12 晚）

> 用户反馈：「为什么 logo 更新后手机端没变更？寻找其中的 bug 并修改」（附 iPhone 主屏幕截图：19:56 时「泡泡」仍是旧「心泡」）。

- **症状**：19:23 把应用图标从旧「心泡」换成「双泡」、19:33 发布，macOS 程序坞已经换成新图，iPhone 主屏幕上的「泡泡」仍是旧「心泡」。线上 `/icons/apple-touch-icon-180.png` 的 sha256 已是新图（`8df2fbdf…`，与 `app/public` / `dist` / `dist-release` 逐字节一致、`last-modified` 19:34:38），说明**不是发布失败**。
- **根因（三点叠加，缺一不会发生）**：
  1. **URL 没变（代码缺陷）**：`app/index.html` 的 `<link rel="icon">` / `<link rel="apple-touch-icon">`、`manifest.webmanifest` 的 `icons[*].src`、`sw.js` 通知图标全是固定 URL；`scripts/build.mjs` 只给 `/assets/*` 注入 `?v=<buildId>`，图标由 `copyPublic()` 原样复制。换图标只换字节不换 URL。
  2. **iOS 主屏幕图标按 URL 缓存（平台机制）**：图标在「添加到主屏幕」时抓取一次存进系统，之后网页 HTML 变了也不会重新取；URL 不变就永远是旧图（与 macOS Safari 网页应用要手动换 `ApplicationIcon.icns` 是同一类机制）。
  3. **服务端还把它当长缓存资源（配置缺陷）**：`server/src/http.ts` 对 `/icons/*` 和 `/manifest.webmanifest` 返回 `public, max-age=86400, stale-while-revalidate=604800`，连删除重加都可能先命中旧字节（1 天 fresh + 7 天 stale）。
- **修复**：

  | 层 | 改动 |
  |---|---|
  | 构建 | 新增 `scripts/pwa-icon-version.mjs`：6 张图标 PNG + `favicon.ico` 的字节算 10 位内容哈希；`scripts/build.mjs` 把 `__PAOPAO_ICON_VERSION__` 注入 `index.html`（favicon / apple-touch-icon）、`manifest.webmanifest`（3 个 icons）、`sw.js`（通知 icon / badge）→ 换图 = 换 URL；模板缺占位直接让构建失败；`sw.js` 的 `.br` / `.gz` 同步重建。|
  | 服务端 | 无版本号的 `/icons/*`、`manifest.webmanifest` 改 `no-cache`（每次回源校验）；带 `?v=` 的仍 `public, max-age=31536000, immutable`。|
  | 测试 / 验收 | 新增 `scripts/test-pwa-icons.mjs`（47 项：三处版本号一致、图标字节、服务端响应头、换图必换 URL、`ICON_FILES` 覆盖检查）；`server/test/api.test.ts` 增加缓存头用例；`scripts/test-install.mjs` 的 manifest / apple-touch-icon 断言要求带版本号；`scripts/vps-push.sh` 构建后先跑图标门禁，线上验收再核对 manifest / 首页 / sw.js 三处版本号一致、未版本化图标必须 `no-cache`。|

- **验证（本地，2026-11-12 20:20）**：`node scripts/build.mjs` → 图标版本 `1361fbab65`，`dist/index.html` / `manifest.webmanifest` / `sw.js` 三处一致、无占位残留；`node scripts/test-pwa-icons.mjs` → `{"checks":47,"failures":[]}`；`node --test server/test/*.test.ts` → **500 / 500**（其它会话同时新增了推送通知用例；偶发 1 例 UNO 随机发牌 flaky，重跑通过）；`PLAYWRIGHT_BROWSERS_PATH=... node scripts/test-install.mjs` → `{"failures":[],"errors":[]}`、exit 0；`tsc -p server` / `tsc -p app` 0 错误。独立审计（只读）与独立验证（隔离构建）结论一致：`dsh-scratchpad/mobile-icon-cache-audit.md`、`dsh-scratchpad/icon-fix-verification.md`。
- **独立验证后的补强（P2/P3）**：① 构建守卫改为核对真实 `?v=` 占位 + `ICON_FILES` 覆盖（注释里出现占位字样不再能骗过守卫）；② watch 增量重建也重写 `index.html`；③ `?v=` 长缓存收紧到 `assets/`、`icons/`，`/sw.js` 等可变文件即使带 `?v=` 也仍 no-cache；④ `test-pwa-icons` 增加「构建引用的图标必须都在哈希清单里」与「新增图标文件必须登记」两项；⑤ `vps-push.sh` 构建后、上传前先跑图标门禁，线上验收核对三处版本号与 no-cache 头。
- **线上验收（2026-11-12 20:24）**：并行会话 20:23 的一次发版（共用同一工作区）已把本次修复带上线，线上版本 `mwdiqm9i-39zat3`：manifest / 首页 / `sw.js` 三处图标 URL 均为 `?v=1361fbab65`；无版本 `/icons/icon-192.png`、`/manifest.webmanifest`、`/sw.js` 返回 `no-cache`，带版本图标返回 `public, max-age=31536000, immutable`；线上 `apple-touch-icon-180.png` sha256 `8df2fbdf…` 与本地一致。
- **用户侧（线上已生效，只能这样操作）**：已经装在 iPhone 主屏幕上的图标是 iOS 系统副本，服务端改不了；删掉旧图标 → Safari 打开 `https://paopao0515.com` → 分享 →「添加到主屏幕」即可拿到新「双泡」。若当初是从局域网 IP / 旧隧道域名添加的，必须换回正式域名重新添加。安卓 Chrome / 桌面浏览器会随新 URL 自动更新。
- **相关文件**：`scripts/pwa-icon-version.mjs`、`scripts/build.mjs`、`app/index.html`、`app/public/manifest.webmanifest`、`app/public/sw.js`、`server/src/http.ts`、`scripts/test-pwa-icons.mjs`、`server/test/api.test.ts`、`scripts/test-install.mjs`、`scripts/vps-push.sh`、[APP_ICON_SPEC.md](APP_ICON_SPEC.md)、[PWA_INSTALL_SPEC.md](PWA_INSTALL_SPEC.md)。

## 手机 / iPad 收不到好友消息提醒：单栏「正在看会话」误判 + iOS/Android 不支持 Notification 构造器 + 没有离线消息推送（2026-11-12 晚）

> 用户反馈：「有用户反应好友给自己发信息但却收不到消息提醒，你寻找一下手机和iPad端的bug并修复。」

| 项 | 内容 |
|---|---|
| 症状 | 好友发来消息，手机（iPhone / Android）和 iPad 收不到任何消息提醒；桌面双栏正常。有时会话列表也不出现未读红点。 |
| 根因 ①（App.tsx，手机 / iPad 单栏特有） | 手机 / iPad 竖屏 / 窄窗口是单栏布局：点开会话 `mobileChat=true`，返回会话列表只把 `mobileChat` 置 false，`activeId` / `activeIdRef` **仍指向刚看过的会话**。`maybeNotifyMessage()`、`message:new` 未读计数、`markActiveRead()`、`resyncAfterReconnect()` 都只看 `view==='chat' && activeId===会话`，于是「会话列表页」被当成「正在看这个会话」：好友（恰好是刚聊过的人）发来消息 → 不弹通知；未读不 +1（列表没有红点/数字）；350ms 后还会把消息标成已读（对方看到已读回执）。桌面双栏聊天区常驻，所以只有手机 / iPad / 窄窗口中招。 |
| 根因 ②（notifications.ts） | 浏览器兜底通知直接 `new Notification()`。**iOS / iPadOS Safari（含添加到主屏幕的 PWA）和 Android Chrome 不支持 Notification 构造器**（抛 `TypeError: Illegal constructor`），异常被 catch 后静默失败 → 手机 / iPad 页面内的一条消息通知都弹不出来。 |
| 根因 ③（服务端，手机锁屏场景） | 手机锁屏 / PWA 被系统挂起后 WebSocket 断开，服务端只有「离线来电」Web Push，没有消息推送 → 好友发消息时用户完全收不到提醒（只有下次打开 App 才看到未读）。 |
| 修复 ① | `app/src/App.tsx`：新增 `mobileChatRef` 与 `isConversationOnScreen(id)`（`view==='chat' && (twoPane || mobileChat) && activeId===id`）；`maybeNotifyMessage` 的 activeConversationId、`message:new` 未读计数 `isActive`、特别关心未读汇总、`markActiveRead()`、`resyncAfterReconnect()` 的已读上报、回到前台清通知全部改用它。 |
| 修复 ② | `app/src/notifications.ts` 新增 `showWebNotification()`：权限检查 → 优先 `new Notification()`（桌面行为/既有测试桩语义不变）→ 构造器不存在或抛异常时退回 `ServiceWorkerRegistration.showNotification()`（`getRegistration()`，拿不到再 `ready` + 5s 超时；options 被挑剔时最小配置重试一次）。`webNotify()`（消息 / 提醒 / 公告）、`notifyIncomingCall()` 浏览器分支、`sendTestNotification()` 全走同一路径；桌面 `paopaoDesktop` bridge 路径未动。 |
| 修复 ③ | 服务端离线消息 Web Push：`server/src/push.ts` 新增 `PUSH_TTL_MESSAGE=3600`、`messagePushBody()`（8 种消息类型摘要，≤140 字）与 `notifyMessagePush()`（payload `kind:"message"`、`tag:"paopao-<会话 id>"`（与页面内浏览器通知同 tag，避免页面通知 + 离线 push 双弹）、`url:"/?c=<会话 id>"`，fire-and-forget，复用 VAPID / 订阅存储 / 404·410 清理）；`server/src/db.ts` 追加只读批量 helper `listConversationPushMembers()`（一条 SQL 带出 muted / mutedUntil / priority / isAi / blockedSender，避免群消息 N+1）；`server/src/realtime.ts` 在 `broadcastMessage()` 末尾调用 `pushMessageNotifications()`，过滤 system / call、发送者本人、AI 账号、拉黑了发送者的成员、**在线且至少一个连接未 away**（页面内通知负责，避免重复）、免打扰且非特别关心。 |
| 修复 ④（客户端链路 + 设置） | `app/public/sw.js`：离线消息 push 语义（`requireInteraction:false`、`renotify:false`、`silent` 跟随 payload、群消息 subtitle 拼正文）；`notificationclick` 聚焦窗口后 `postMessage({type:"paopao:open-conversation"})`，没有窗口时 `openWindow("/?c=<会话 id>")`。`app/src/App.tsx` 监听该消息打开会话、启动时读 `?c=` 参数打开一次并 `history.replaceState` 清掉。`app/src/push.ts` / `SettingsModal.tsx`：设置项「离线来电提醒」升级为「离线提醒（来电 + 新消息）」，iOS/iPadOS 未「添加到主屏幕」时 `pushSupported()=false` 并显示安装引导、开关禁用（不再假装支持）。 |
| 验证（本地） | ① 新增 `scripts/test-mobile-notifications.mjs`（自包含独立服务 + 私有构建快照 + 假 Notification / 假 SW / 前后台探针，27 断言）：**修复前基线 16/27（11 红）→ 修复后 27/27，38.3s / 30.5s 连跑两次 exit 0**；11 个红项（手机与 iPad 单栏列表页通知 0→1 + 未读 0→1、SW→页面打开会话、TypeError 时 `showNotification` 兜底、`/?c=` 冷启动）全部转绿；基线日志 `dsh-scratchpad/mobile-notify-fix-2026-11-12/baseline-notify-test.log`，修复后 `final-notify-test.log` / `final-notify-test-rerun.log`。② 服务端全量 `node --test server/test/*.test.ts` **500 / 500**（含新增 `server/test/message-push.test.ts` 12 例 + push 回归 9 例：离线 payload/TTL/tag/url、在线活跃不推、全部 away 推、免打扰 / 特别关心、群聊、拉黑、AI、system/call、摘要与 140 字截断、无订阅静默、404·410 清理）。③ 浏览器回归（接私有构建产物）：`scripts/test-message-sounds.mjs` **60 / 60**、`scripts/test-call-alerts.mjs` **67 / 67**，确认 Notification 构造器优先路径与来电通知行为未变。④ `tsc -p app` / `tsc -p server` / `tsc -p electron` 全部 0 错误。⑤ 手机 390×844 / iPad 竖屏 768×1024 / 桌面 1280×860 截图：`dsh-scratchpad/mobile-notify-fix-2026-11-12/notify-*.png`。 |
| 边界 | 离线消息推送按「用户」判定：同一账号只要还有任一个活跃连接（例如电脑网页开着、没离开）就不推，手机锁屏时不会重复推；「按设备」提醒需要客户端上报「设备 → 订阅」对应关系，当前数据模型做不到，已写入 [NOTIFICATIONS.md](NOTIFICATIONS.md) 已知限制。iOS / iPadOS 必须 16.4+ 且添加到主屏幕后从图标打开才能收离线推送；浏览器进程需存活，系统勿扰 / 通知权限仍可拦截。AI 代回 / 泡泡 AI 助手生成的回复同样会推给离线好友（期望行为）。 |
| 相关文件 | `app/src/App.tsx`、`app/src/notifications.ts`、`app/src/push.ts`、`app/src/components/SettingsModal.tsx`、`app/public/sw.js`、`server/src/push.ts`、`server/src/realtime.ts`、`server/src/db.ts`、`server/test/push.test.ts`、`server/test/message-push.test.ts`、`scripts/test-mobile-notifications.mjs`、`package.json`、[NOTIFICATIONS.md](NOTIFICATIONS.md)、[APP_README.md](APP_README.md)、[CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md) |


## iPad / 手机输入条与键盘之间的大空档 + 输入框卡、闪（2026-11-12 第二轮）

用户反馈（iPad 竖屏照片，手机同样出现）：

> 「iPad 和手机输入栏为什么还是有这么大的空档区，而且输入框有卡和闪的表现，这些都是什么原因，赶紧修复这些问题。」

| 项 | 内容 |
|---|---|
| 症状 | 键盘弹出后输入条停在键盘上方一大段（照片量级约 290 CSS px 的黑色空档），聊天头被顶出屏幕；聚焦 / 弹键盘过程中输入框来回跳、闪。 |
| 根因 | ① iOS / iPadOS Safari 聚焦输入框时会**自己把页面往上滚**（即使文档没有可滚内容，实测能滚 431~543px、每次不同、还可能超出文档底部）。应用外壳在正常文档流里，页面被滚多少就上移多少 → 输入条离开键盘、下方露出页面底色，也就是用户看到的空档。② 11-11 的键盘补偿只读了 `visualViewport.offsetTop`（可视视口在布局视口内的平移），从来没读 `window.scrollY`；iOS 的「让输入框露出来」有时是可视视口平移、有时是页面滚动，二者不一定同时出现，所以只补 offsetTop 补不齐。③ 系统会随输入法候选栏变化 / 重新聚焦反复补滚，我们的布局采样再跟一遍，输入条就在两个位置间来回 → 「卡、闪」。④ iPad 横屏（≥920 桌面断点）输入条字号被响应式控件尺度压到 15px，iOS 对 <16px 输入框聚焦会自动 zoom 整页，`visualViewport.scale > 1` 时键盘补偿主动让位（防捏合缩放误判），进一步跳 / 闪。 |
| 修复 | ① `app/src/device.ts` 新增「页面滚动钉住」：输入框聚焦期间（focus 后前 1.2s 每帧 + 之后每 180ms + 任意 `window scroll` 事件）发现 `window.scrollY / documentElement.scrollTop / body.scrollTop` > 0.5 就 `scrollTo(0, 0)`，失焦即停；登录页等没有 `.app-shell` 的页面不干预；`schedule()` 的 rAF 里先钉滚动再刷新设备；诊断信息新增「页面滚动」一行，真机上能直接看到系统滚了多少。② `app/src/device.css` 把「iOS 输入框 ≥16px」从手机扩大到所有 iOS 设备（手机 / 平板 / 平板横屏），消除 focus auto-zoom。③ `scripts/test-mobile-viewport.mjs` 新增场景 7：伪造 iOS 系统滚动后断言应用自动 `scrollTo(0,0)`、输入框保持聚焦、失焦 + 收键盘后没有残留位移。 |
| 验证 | `scripts/test-mobile-viewport.mjs` **95 / 95**（新增场景 7 共 5 条）；`scripts/test-device.mjs` 通过；`scripts/test-mobile-keyboard-focus.mjs` **46 / 46**；`tsc -p app` / `tsc -p server` 0 错误。计算样式实测 iPad 横屏 / 竖屏 / iPhone 输入条字号均为 16px。已用 `scripts/vps-push.sh --no-announce` 发布：线上版本 **mwdj7brf-ovdepm**，线上 `app.css` 已含 iOS 全设备 16px 规则，`chunk-BUBG6XGS.js` 已含「页面滚动 / 自动钉回」诊断与钉滚动代码。 |
| 边界 | 「系统滚页面」在 Chromium 里是伪造 `window.scrollY` + 拦截 `scrollTo` 验证的（页面本身 `overflow: clip` 滚不动；真实 iOS 可以在没有可滚内容时把页面滚出文档底部，这是 iOS Safari 实测记录的行为）。真机上如果系统补滚频率高于 180ms 兜底，可能仍有一帧抖动；设置 →「复制本机设备信息」里的「页面滚动」可以直接看出当时滚了多少。 |

相关文件：`app/src/device.ts`、`app/src/device.css`、`scripts/test-mobile-viewport.mjs`、
[DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md)。

## 侧栏「邀请另一半」卡片里「邀请」按钮深蓝字压深蓝底、几乎看不清（2026-11-12 晚）

> 用户反馈：「这个'邀请'与蓝色背景颜色重叠了，看不清楚，修改一下」（附侧栏邀请卡截图：蓝色药丸上「邀请」二字发暗）。

| 项 | 内容 |
|---|---|
| 症状 | 未绑定情侣时侧栏顶部的「只属于你们两个人的空间」邀请卡里，右侧蓝色「邀请」按钮文字是深蓝色，和蓝色底几乎融为一体（对比度约 1.1:1），看不清。 |
| 根因 | `app/src/familiar.css` 的桌面收口层（`@media (min-width: 920px)`）为了把邀请卡收成「安静的浅卡」，改了 `.invite-partner-cta { color: var(--fam-brand) }`（#0a6de0），但**没有同步改 background**；底色仍是 `inviteCard.css` 的 `var(--blue)`（#007aff）。两处蓝色不同、明度接近，字就糊在底上。 |
| 修复 | `app/src/inviteCard.css` 里加一条更高优先级的 `.invite-partner-card .invite-partner-cta { color: #fff }`（基础样式本来就是「蓝底白字」，与 `.primary-btn` 等主按钮口径一致），不改 familiar.css（那是另一并行会话正在改的文件），也不动按钮底色变量，深浅色与主题皮肤继续跟 `var(--blue)` 走。 |
| 验证（本地，2026-11-12 20:42） | Playwright 以陈默（13800000003，未绑定情侣）打开 8788：修复前 CTA computed `color: rgb(10,109,224)` / `background: rgb(0,122,255)`（≈1.1:1）；修复后 `color: rgb(255,255,255)` / 同蓝底；浅色 / 深色截图 `shots/invite-cta-after.png`、`shots/invite-cta-after-dark.png` 人工确认可读；`node scripts/build.mjs` 重新构建 `dist/` 成功，当前运行中的 8788 已生效。CSS-only，不涉及接口 / 测试脚本。 |
| 相关文件 | `app/src/inviteCard.css`、`dist/`（重建）；探针脚本 `dsh-scratchpad/invite-cta-probe.mjs`、`dsh-scratchpad/invite-cta-shot.mjs`。 |

### 追加：独立验证发现并补修「延迟点开不回已读」回归（2026-11-12 晚）

> 独立 verifier 在自己的探针里发现：本修复里 `markActiveRead` 的**触发 effect** 依赖漏了 `mobileChat` / `view`。
> 手机单栏在会话列表页收到「刚打开会话」的消息（此轮 350ms 的已读上报被「不在看会话」守卫正确拦掉），
> 用户**过一会儿**（>350ms，真实用户常态）再点开同一会话时，`activeId` / `messages` / `conversations` 都没变、
> 只有 `mobileChat` 变了 → effect 不重跑 → 永远不发 `conversation:read`：未读清不掉、对方收不到已读回执。
> 桌面双栏「看朋友圈时收到当前会话消息 → 点回聊天」同理（靠 `view` 变化触发）。原 27 条回归用例恰好在 350ms 内点开，靠时序碰巧通过、没暴露。

- **修复**：`app/src/App.tsx` 里 `markActiveRead` 的调度 effect 依赖补上 `mobileChat`、`view`、`device.twoPane`（并在注释里写清原因）。
- **回归加固**：`scripts/test-mobile-notifications.mjs` 从 27 条扩到 **34 条**（新增 7 条永久回归：手机列表页停留 1.8s 再点开 / 桌面看朋友圈停留 1.8s 再点回，断言出站 WebSocket 里确有 `conversation:read` 且 seq ≥ 新消息 seq、服务端 `unreadCount=0`，不只看 UI）。
- **证明新用例不是「修复后恒绿」**：在 `.cache` 私有副本里只把 effect 依赖回滚成 buggy 版本（实现文件零改动）单独构建后跑同一份脚本 → **30/34，恰好 4 条新增延迟点开/点回断言红**；在修复版上 **34/34 绿**（连跑 31.5s / 31.7s 两次 exit 0）。日志：`dsh-scratchpad/mobile-notify-fix-2026-11-12/deps-regression-check.log`、`deps-regression-check.md`。
- **独立复核（verifier，全部自己跑、不采信实现方数字）**：
  - 独立探针 A（手机单栏通知/未读/已读 + 桌面双栏 + 冷启动）：**修复后 20/20**（修复前含失败项 17/18）；
  - 独立探针 B（完整 Chromium + CDP `deliverPushMessage` 真跑 sw.js：message push 的 title/body/tag/data、requireInteraction/renotify/silent、来电行为不变、坏 payload 兜底、notificationclick → SW postMessage → App 打开会话）：**15/15**；headless 限制下 `client.focus()` 会抛 InvalidAccessError，已单独用 postMessage 链路验证；
  - 独立临时服务端探针 C（离线/多设备 away/限时免打扰/特别关心/无订阅）：**7/7**；
  - 三套 tsc（app / server / electron）0 错误；服务端全量 **500 / 500**；`scripts/test-mobile-notifications.mjs` **34 / 34** 连跑两次；`scripts/test-message-sounds.mjs` **60 / 60**、`scripts/test-call-alerts.mjs` **67 / 67**（接 verifier 私有构建 + BASE_URL 跑）。
- **线上验收（生产 <YOUR_SERVER_IP>，2026-11-12 20:46 发布）**：
  - `bash scripts/vps-push.sh --no-announce` 发布成功，线上 `/api/version` = `mwdjl3dn-ek5f4d`（与本地构建一致）；线上 `sw.js` 含新逻辑标记 `paopao:open-conversation` 与消息分支；服务正常重启（systemd active，日志无推送报错，`[push] Web Push 已就绪` VAPID 公钥与迁移前一致）。
  - **服务端真实推送链路自检**（VPS 本机假 HTTPS 推送端点，不碰真实设备）：`notifyMessagePush` → 真实 web-push 加密 + VAPID 签名 → `POST` 收到请求，`ttl=3600`、`content-encoding=aes128gcm`、`content-type=application/octet-stream`、`hasVapidAuth=true`、body 363B，假订阅已清理 → **ok=true**。
  - **线上客户端实测**（Playwright 手机 390×844 iPhone UA，用演示账号「林一 / 谦哥(苏晚)」，不使用/不打扰真实用户设备）：列表页收到刚打开会话的新消息 → 页面请求系统通知（标题=林一、正文含内容、tag=`paopao-c_lin_su`）；停留 1.8s 后服务端 unread=1（没被误标已读）；再点开会话 → unread=0 且 `lastReadSeq` 前进到该消息 seq；0 pageerror / console error → **6/6 通过**；测试消息已撤回。截图：`dsh-scratchpad/mobile-notify-fix-2026-11-12/prod-mobile-*.png`。
- **仍未验证（受本机条件限制）**：iPhone / iPad 真机上的 APNs / FCM 实际弹窗（只验证了服务端把加密推送请求真实发到推送端点、以及浏览器 SW 收到 push 事件后的行为）；iOS 系统勿扰 / 锁屏通知开关等系统层设置。


### 追加：独立验证后的残余风险处置——页面通知与离线 push 统一 tag，避免同一条消息双弹（2026-11-12 晚）

独立 verifier 在报告 §7.1 指出：服务端只在「在线且至少一个连接非 away」时跳过推送；桌面标签页隐藏超过 3 分钟（away=true）但 JS 仍在运行时，页面会按「窗口不活跃」先弹一条 `new Notification`（tag `paopao-<会话 id>`），服务端同时推一条离线通知（原 tag `paopao-msg-<会话 id>`）→ 两套 tag 不互相覆盖，通知中心可能出现两条重复提醒。

处置：`server/src/push.ts` 的离线消息推送 tag 统一为 `paopao-${conversationId}`，与 `app/src/notifications.ts` 页面内浏览器通知完全一致——同一条消息后到的那条直接替换前一条，不再出现两条；同会话后续消息本来也是同 tag 替换。同步更新 `server/test/message-push.test.ts` 断言、`app/public/sw.js` 顶部 payload 注释、[NOTIFICATIONS.md](NOTIFICATIONS.md)、[CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)。验证：`node --test server/test/push.test.ts server/test/message-push.test.ts` → **21 / 21**；重新发布后线上 `/api/version` 与本地构建一致；本轮剩余风险（锁屏/挂起初期心跳窗口、离线 push 固定 silent:false、真机 iOS 限制）保持记录在 [NOTIFICATIONS.md](NOTIFICATIONS.md) 与 verifier 报告 §7/§8。

## AI 宠物登录后形象闪烁（2026-11-12 第九轮）

> 用户反馈：「为什么刚登录进泡泡这个宠物形象就会闪烁几下，好像很不稳定。寻找其中的bug并修改」。

| 项 | 内容 |
|---|---|
| 症状 | 刚登录进入应用后，小泡泡形象会闪烁/抽动几下，随后才稳定；不是每次刷新都出现，Safari/GPU 上更明显。 |
| 根因 | 宠物 SVG 主体与可点击外层各挂了一层大面积 `drop-shadow` 滤镜，hover 还会做 `filter` 过渡；SVG 内部一直在跑漂浮/眨眼/口型动画，登录后漫游的 left/top 过渡又叠加，浏览器被迫每帧重栅格整棵 SVG，部分 GPU/浏览器出现闪烁。 |
| 修复 | 删除 `.pet-mascot-svg` 与 `.ai-pet-hit` 的 drop-shadow / filter 过渡（保留 SVG 内的地面软影），hover 改 1px transform 反馈；删除男版领带小滤镜；加 backface-visibility 稳定层。详见 AI_PET_SPEC.md §20。 |
| 验证 | 登录稳定性探针 80 次采样：0 不可见 / 0 filter / 0 unmount / 0 error；旧 326 条回归 **326/326**；线上发布 `mwdklpme-xpso46` 后公网复测同样全绿。 |
| 部署 | `bash scripts/vps-push.sh`，2026-11-12 21:15（CST），公网 `paopao0515.com` 已生效。 |

## 关系空间抽屉被 iPhone 软键盘盖住 / 整段邀请语粘不进去（2026-11-12 第十轮）

> 用户反馈：「为什么这个聊天框会这么膈应，而且无法粘贴情侣模式邀请码，寻找bug并修复」。
> 附 iPhone 真机截图：键盘弹起后，抽屉内容被一条 iOS 原生的 ↑ ↓ ✓ 空白浮条压住，
> 真正要填的「输入对方的邀请码」根本看不见。

| 项 | 内容 |
|---|---|
| 症状 | iPhone 上打开单聊的「关系空间」抽屉 → 滚到最底部点「输入对方的邀请码」→ 键盘一弹，输入框被键盘盖住：打字看不见、长按出不来粘贴菜单；键盘上方只剩 iOS 原生表单辅助浮条（↑↓✓）叠在模式卡上，看起来像一个坏掉的「聊天框」。另外从微信复制整段邀请语（「我在泡泡里给你留了一个位置——邀请码：GH34JK（24 小时内有效）」）粘贴，输入框只截到前 6 个汉字（「我在泡泡里给」），永远绑不上，用户感知为「邀请码粘不进去」。 |
| 根因 1（抽屉不吃软键盘） | `.drawer-overlay` / `.drawer` 是 `position: fixed` 层。iOS 弹键盘只改 `visualViewport`，layout viewport 仍是 874。原实现只有 `html[data-viewport-shift="true"]`（可视视口整体下移）时 `.app-shell` 有 transform、抽屉才被迫收口；真机常见的「只缩高度、offsetTop=0」（`data-keyboard=open` + `data-viewport-shift=false`）形态下抽屉仍是整屏 874，面板滚到底也救不回来。而且 iOS 不会替 fixed 浮层里的内部滚动面板滚动焦点，输入框的 `bottom≈844` 永远落在键盘（top≈538）下面。 |
| 根因 2（粘贴被 maxLength 先截断） | 三个码输入框（关系面板邀请码 / 首屏邀请码 / 关系承接码）都只有 `maxLength={6}` + `onChange` 大写截断，没有 `onPaste`。浏览器先按 maxLength 截掉前 6 个字符，整段邀请语被截成「我在泡泡里给」，绑定必然失败。 |
| 修复 | ① `app/src/device.css`：键盘态（`data-keyboard="open"` / `data-viewport-shift="true"`）把 `.drawer-overlay` 高度收口到 `var(--app-height)`，并给抽屉里的关系面板底部留 `84px` 给 iOS 原生 ↑↓✓ 浮条；② `app/src/device.ts` 新增 `revealEditingField()`；`RelationshipPanel.tsx` 在邀请码输入框聚焦/键盘弹起后分多步（0/120/320/620ms）把它滚到键盘上方并留 76px 浮条避让；③ 新增纯逻辑 `shared/inviteCode.ts`（`sanitizeCodeInput` / `extractCodeFromText`：按服务端码表从整段邀请语里抠 6 位码、兜底去掉非字母数字）；`RelationshipPanel` / `OnboardingInvite` / `RelationshipHandoverCard` 三个输入框都接上 `onPaste` 抠码 + 非组词态规范化（组词中不改写，避免拆坏中文输入法候选）。详见 [DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md) §2「表单抽屉 / 浮层里的输入框」。 |
| 验证 | 新增 `scripts/test-relationship-drawer-keyboard.mjs`（自写 fake visualViewport 模拟 iOS 两阶段键盘，覆盖 offsetTop=260 与 offsetTop=0 两种真机形态 + 整段邀请语/纯码粘贴 + 收键盘恢复）：修复前 **36/42**（6 条红：抽屉 874、输入框 844、粘贴「我在泡泡里给」等）→ 修复后 **42/42** 连跑两次；独立 verifier 复跑同结果。`server/test/invite-code.test.ts` 6/6；服务端全量 **549/549**；app / server tsc 0 错误；既有 `scripts/test-mobile-keyboard-focus.mjs` 键盘几何断言全 PASS（唯一失败是修复前就存在的无关 `/api/gifts/summary` 404 白名单问题）。真机链路用“粘贴整段邀请语 → 绑定”走通：陈默粘贴林一的家人邀请语后提示「已和「林一」建立家人关系」，刷新后 data-mode=family 仍在。 |
| 部署 | 尚未发布 VPS；本轮只更新本地构建（`dist/` build id `mwdlzyh2-dorkeh`）与回归脚本，发布时用 `bash scripts/vps-push.sh`。 |

## 小程序入口点了没反应 / 无法回到小程序首页（2026-11-12 第十一轮）

> 用户反馈：「为什么点击半天小程序没反应，无法顺利跳转页面，这是什么bug？找到并修复」。

| 项 | 内容 |
|---|---|
| 症状 | ① 已经打开某款小游戏（例如从卡片进入《帝国反击》大厅、扫雷、棋类等）后，再点侧栏「小程序」/ 发现页「玩一玩小程序」入口**没有任何反应**，页面停在小游戏里，看起来像入口坏了；② 本地预览跑的是旧服务端时，点联机游戏的「创建房间 / 开始匹配」只闪一句「这个游戏不支持联机」，按钮仍停在「创建中…」，连续点击外观完全没反应。 |
| 根因 | ① `App.openMiniApps()` 只 `setView("mini")`，而「当前打开了哪款游戏」是 `MiniAppsView` 内部 state；当 `view` 已经是 `"mini"` 时再点入口，App 状态没有任何变化，MiniAppsView 也不会被卸载重挂（其它入口如朋友圈 / 附近靠切 view 重挂，只有小程序会「留在原地」），于是界面毫无反应，也没有任何回到首页的分支。② `useOnlineGame` 只处理 `game:*` 事件，服务端错误走的是 `error` 事件；App 只弹 toast、没有把错误转给 gameBus，所以创建失败后 `busy` 要等 8 秒兜底才恢复，期间按钮是 disabled 的「创建中…」，再点无响应；旧服务端还会回「这个游戏不支持联机」，用户完全看不出是服务端版本旧。 |
| 修复 | ① `app/src/App.tsx` 新增 `miniHubSignal`：`view === "mini"` 时再点入口只递增信号；`MiniAppsView` 监听信号变化并走自己的 `goBack()`（等价于顶部「返回小程序」，联机对局中仍会先弹离开确认，不会误判负），首次挂载不触发。② App 把 `game:*` 的 `error` 事件转发为 `game:error` 到 gameBus；`app/src/components/miniapps/useOnlineGame.ts` 收到后立即 `markBusy(false)`（排队失败时清 `queued`）；对「这个游戏不支持联机」给可执行提示「联机服务还是旧版本，暂时开不了这个游戏；重启或更新服务端后刷新页面再试」。 |
| 验证 | `scripts/test-miniapps.mjs` 新增回归：进入小游戏后再点侧栏「小程序」必须回到小程序首页 → 全绿（61 款游戏、分类/搜索/好友等级等原有用例不变）；`scripts/test-empire-strikes.mjs` 双端联机全绿；app / server tsc 与 esbuild 构建 0 错误；本地 dev server 实测：小游戏页、联机大厅点入口都能回 hub，旧服务端创建失败时按钮立即恢复并可重试、提示版本问题。 |
| 部署 | **2026-11-12 23:58 已发布线上**（`bash scripts/vps-push.sh --skip-build --no-announce`，构建 `mwdqb78f-6snrj0`）：线上 `/api/version` 与本地一致；公网实测「从聊天点小程序」83ms 打开 hub、61 款游戏齐全、小游戏页再点侧栏「小程序」回到 hub、连点 3 次不卡死、0 pageerror；《帝国反击》创建房间拿到房间码，服务端已认识新游戏。 |

## 侧栏底部快捷栏太拥挤、标签互相碰撞（2026-11-12 第十轮）

> 用户反馈：「blob:https://paopao0515.com/deb2f4a9-… 这个设计太拥挤了，好丑，改进一下」。
> 定位：用户 21:50:07 把一张 504×118 截图传进「文件传输助手」，截图就是侧栏底部快捷栏
> （朋友圈 / 附近的人 / 小程序 / 心情 / 好友心情 / 我），与线上 1440px 快捷栏逐像素一致。

| 项 | 内容 |
|---|---|
| 症状 | 桌面侧栏底部快捷栏 6 个入口挤成一行 45px 格子，4 字标签（附近的人 / 好友心情）撞在一起；图标线性 / emoji 彩块 / 头像三种样式并排，观感乱。 |
| 根因 | ① `device.css` §10 用 `flex: 1 1 0` 一行平分 275px，每格仅 45px；② 「顺手版」收口层把标签抬到 12px、图标 21px，48px 的 4 字标签超出 45px 格宽；③ 历次为塞下更多入口叠加 9px / 8.5px 字、负字距、去内边距、隐藏「恋爱」等补丁。 |
| 修复 | 新增 `app/src/dock.css`（`main.tsx` 最后加载）：两行等宽网格（正常 6 格 → 3 列 × 2 行；审核员 7 格 → 4 列 × 2 行）、统一 28px 圆角图标底座 + 16px 线性图标、11px 标签、品类色淡底（蓝/绿/橙/玫红/紫/青/中性）、选中态淡色整格 + 正文色标签、深色与大字号（关怀模式）同语义；心情未选时笑脸线性图标、已选时底座显示心情 emoji；好友心情 🫂 换成 `users` 线性图标；角标贴图标右上角。`familiar.css` 删除被取代的旧快捷栏补丁；`Sidebar.tsx` 加 `tone-*` 与行内 `--dock-cols`，类名 / data-testid / aria-label / 事件全未动。 |
| 尺寸变化 | 快捷栏 65→115px；1440×900 会话列表 594→543px（仍远低于改版前 253px 竖排）；审核员 4 列每格 62px、正常 3 列每格 84px。 |
| 验证 | `tsc -p app/tsconfig.json --noEmit` 0 错误；隔离构建（独立 DB / 端口，不碰共享 dist）截图：浅色 1440 / 深色 1440 / 1280 / 选中 / 悬停 / 审核员 7 格 / 大字号 / glass·midnight·sakura·mono 四套皮肤；390×844 手机端不渲染快捷栏、未回归；逐格点击 6 个入口全部一点直达、0 page error；`test-mobile-nav.mjs` 除既有红项（`promax-landscape` 手机横屏标签栏距底 10px，改前同样失败）外全绿。`test-mood.mjs` 的「自己的头像下方显示心情」在改前同样失败（顺手版把「我」头像改 28px 后该断言过时），非本次回归。 |
| 证据 | `shots/dock-2026-11-12-compare.png`（用户截图 / 改前 / 改后 / 深色 / 选中 / 审核员 / 大字号）、`shots/dock-2026-11-12-*.png`、`dsh-scratchpad/dock-redesign/`、报告 `dsh-scratchpad/dock-redesign-report-2026-11-12.md`。 |
| 部署 | **未发布**：工作区还有多个并行会话的在改文件，`vps-push` 会把它们一起带上；等确认后再发。 |

## 提醒中心右上角 × 点不动，只有点空白才能退出（2026-11-12 晚）

> 用户反馈（附截图：Safari Web App「泡泡」窗口里的提醒中心，右上角 × 清晰可见却按不动）：
> 「提醒中心的退出键点不动，只有点击空白才能退出。这是什么原因？找到bug并修复」。

| 项 | 内容 |
|---|---|
| 症状 | 提醒中心开着时点右上角 × 没反应；点卡片外的遮罩空白却能关。用户环境是 `~/Applications/泡泡.app`（`com.apple.Safari.WebApp`，窗口 1470×918、深色），生产 `paopao0515.com` 构建 `mwdklpme-xpso46`，截图上 v0.9.39 公告「2 分钟前」。 |
| 排查 | ① 用同一构建在 Chromium（1470/1512×918/982 @2x 深色）与真实 WebKit（JXA + WKWebView 1470×918 @2x，NSEvent 原生鼠标事件）复现：`elementFromPoint` 命中按钮、hover/`:active` 正常、原生点击事件序列完整、弹窗正常关——布局 / 层级 / 遮挡 / pointer-events 都没问题。② 对比两条关闭路径发现语义不一致：**遮罩关闭挂在 `onMouseDown`**（按下就关），**× 只挂 `onClick`**（必须凑齐「按下 + 抬起 + click」三件事）。一旦浏览器把这次 `click` 丢掉——Safari Web App 窗口激活首击、按下/抬起之间指针或按钮位置变化、WebKit 已知的 transform 按钮点击丢失等——遮罩照常能关、× 就「点不动」，与用户描述完全吻合。③ 真实 WebKit 稳定复现：只派发 `pointerdown`（模拟 click 被丢）→ 修复前弹窗保持打开。 |
| 根因（两层） | ① 关闭按钮的事件语义和遮罩不一致：× 过度依赖 `click` 这一完整序列，任一步丢失就整下失效。② 遮罩用 mousedown 关弹窗，弹窗卸载后这次交互剩余的 click 会穿透到下面的界面（真实 WebKit 实测：点空白关提醒中心顺手点了侧栏会话 / AI 宠物头像；Chromium 里点 × 也会漏一次 click 到 document）。 |
| 修复 | `app/src/components/Modal.tsx`：<br>① × 新增 `onPointerDown`（仅主键；右键 / Ctrl+单击不关），按下即 `requestClose()` 并 `preventDefault + stopPropagation` 掐掉随后补发的兼容鼠标事件；`onClick` 保留给键盘 Enter/Space 与读屏软件，同时挡掉 WebKit 把 Ctrl+单击当左键补发的 click。<br>② 遮罩从「mousedown 就地关」改为点击语义：`onMouseDown` 只在「主键按在遮罩本身」时记下标记，`onMouseUp` 落点不在遮罩（如拖进卡片）就作废，`onClick` 要求标记仍在且 `event.target === event.currentTarget` 才关 —— 弹窗在 click 阶段关闭，这次点击的落点就是遮罩本身，不会把点击交给下层；卡片内按钮的 click 冒泡到遮罩也不会误关。<br>③ 没有引入全局 click 拦截/吞点击，关闭后紧接着的正常点击不受影响。 |
| 验证（固定构建 `mwdobbqp-0uglkn`，独立端口 + 全新 DB） | ① 新回归 `scripts/test-modal-close.mjs`（`pnpm test:modal-close`，**26 条**：真实点击 × / 只有 pointerdown / 键盘 Enter / 点空白且不穿透 / Esc / 页签不被误关 / 关闭后不自开 / 关 × 不漏 click / 设置弹窗 × / 手机 390×844 × / 右键 × 不关 / 拖到遮罩松手不关 / 右键遮罩不关 + 键盘激活页签不误关 / 遮罩拖进卡片不关）：**修复前 21/26（5 红：pointerdown 不关 ×2、关 × 漏 click、右键遮罩会关、遮罩拖进卡片会关），修复后 26/26 全绿**；日志 `dsh-scratchpad/modal-close-fix/before-baseline.log` / `after-fixed.log`。<br>② 真实 WebKit（WKWebView 原生事件）：修复前只派发 pointerdown → 弹窗仍开（`open:true`）；修复后 → 关闭；原生点 × 只收到 `pointerdown`（click 被 preventDefault 掐掉）；点空白关弹窗后 click 落在遮罩自身、不再落到会话（`webkit-before-baseline.log` / `webkit-after-fixed.log`）。<br>③ 边界探针 `dsh-scratchpad/modal-close-fix/edge-probe.mjs`：右键 × 不关、从卡片拖到遮罩松手不关、点空白关后 120ms 内在同位置再点会话能正常切换（没有吞点击）、点空白不产生下层 click、0 pageerror。<br>④ **独立 verifier 三轮复验、最终 sign-off ✅**（其自己写的 probe：Chromium **63/63**、WebKit **56/56** 全绿、0 pageerror；实现方脚本 26/26；`test-reminders.mjs` 全新 DB 全段通过）：确认主诉修复有效、旧「吞 click」方案风险消失。复验中还抓出本轮 refactor 的一个 P2-low 边缘缺陷（遮罩右键 mousedown 残留标记 → 之后键盘 Enter 激活弹窗内页签会误关），已按建议修掉并补回归断言，第三轮确认已消失。报告 `dsh-scratchpad/verify-modal-close/REPORT.md`、探针 `probe.mjs`、日志 `logs/probe-*-v3.log`。<br>⑤ 原有回归 `scripts/test-reminders.mjs` 全段通过（公告已读 / 纪念日 / 到点提醒 / 特别关心 / 审核员发布 / 手机布局），独立 verifier 用全新 DB 跑了两轮；顺手修掉该脚本过时的登录入口（「进入泡泡」按钮已改版为 `.demo-account` / `button.auth-submit`）。<br>⑥ `tsc -p app/tsconfig.json --noEmit` 0 错误。<br>⑦ 既有 `test-keyboard.mjs` / `test-avatar-preview.mjs` / `test-mobile-nav.mjs` 在**修复前的基线构建上同样失败**（登录页 / 列表顺序 / 硬编码 8787 等测试漂移），与本改动无关。 |
| 证据 | 截图：`dsh-scratchpad/modal-close-fix/00-shell-dark.png`、`01-tab-switched-dark.png`、`02-closed-dark.png`、`03-mobile-open.png`、`04-mobile-closed.png`；探针脚本：`dsh-scratchpad/wkprobe-fix.js`（真实 WebKit 原生点击）、`dsh-scratchpad/modal-close-fix/edge-probe.mjs`、`scripts/test-modal-close.mjs`；独立复验：`dsh-scratchpad/verify-modal-close/`。 |
| 边界 / 已知风险 | 新方案下「点空白关闭」依赖 click：如果浏览器把整个 click 都丢掉（窗口从未激活的首击），× 仍可用 pointerdown 关，空白则要点第二次（语义变化，已记录）。双击遮罩空白时第二下仍可能落到下层（单点安全，非本次引入）。如果 Safari 连 pointerdown 都吞掉，任何页面内代码都收不到事件、这条修复也救不了；但用户复述的「× 点不动、点空白能关」说明事件能进页面，本次修复覆盖的正是「按下能到、click 被丢」这一类。 |
| 部署 | **未发布**：工作区还有多个并行会话在改文件，`vps-push` 会把它们一起带上；等确认后再随正常发版发布。根 `dist/` 已重建为最新构建，8788 开发服务已生效。 |


## 2026-11-13 全功能 × 全设置审计轮（6 路并行：5 区审计修复 + 1 独立验证）

> 用户诉求：「寻找整个泡泡所有功能和设置的bug，然后修复它们」。
> 做法：Lead 建隔离环境（各自端口 / DB / `BUILD_OUT`，互不覆盖根 `dist/`），5 个区域审计员
> （T1 设置·账号安全通知 / T2 设置·外观主题声音 / T3 聊天核心 / T4 社交关系 / T5 AI·小程序·金币·审核）
> 并行找 bug 并修复，1 个独立验证员（T6）自己写探针复验、不采信实现方数字；
> 每个修复都要求「修复前失败证据 → 修复后通过」，视觉类前后截图。
> 最终根构建 `mwdscahb-d8webx`，服务端全量 **549/549**，app / server `tsc` 均 **0 错误**。

### 一、本轮发现并修复的真实 bug：17 个（高 4 / 中 7 / 低 6）

| # | 严重度 | 区域 | 症状 | 根因 → 修复 | 证据 |
|---|---|---|---|---|---|
| 1 | **高危·安全** | 账号安全 | 改密 / 本机验证码找回密码后，旧设备 token 仍可用最长 30 天（违反 SECURITY.md「改密/重置让旧 token 立即失效」） | `server/src/http.ts` 的 `/api/auth/password`、`/api/auth/reset` 漏了 `bumpUserSessionEpoch`；补齐并给当前设备下发新 token（`api.ts` / `SettingsModal.onSessionToken` / `App.tsx` 接力写回并重连） | `scripts/test-t1-password-session.mjs` 32/32；T6 独立 API 19/19 + 前端主路径 |
| 2 | **高·时区** | 关系/恋爱 | 北京时间 00:00–08:00 绑定任何关系：默认纪念日按 UTC 写成昨天 →「在一起第 2 天」（实际第 1 天），恋爱报告/证书/新手任务天数全错 | `server/src/db.ts` `bindWithCode` 用 `toISOString().slice(0,10)`，与全 App 的北京时区口径 `coinDayKey/loveDayKey` 不一致 → 改用 `coinDayKey(now)`；3 个服务端测试同步纠正被固化的 UTC 期望值 | `scripts/test-t4-anniversary-tz.mjs`（before days=2 / after days=1）；`test-couple-certificate` 113/113 |
| 3 | **高·入口** | 设置/聊天 | 桌面聊天页右上角「聊天背景 / 聊天样式」按钮被 `familiar.css` 全局 `display:none`（SPEC 要求桌面可见，窄屏才收进「⋯」） | 删除顺手版遗留的隐藏规则；手机仍由 chatBackground.css ≤919 收起 | `scripts/test-chat-background.mjs` 128/128（T01 由红转绿） |
| 4 | **高·无障碍** | 设置/外观 | 「大字号（关怀模式）」在手机上完全无效（字号逐项不变），桌面也只放大侧栏/聊天区但文案未说明范围 | `familiarLarge.css` 全部规则包在 `min-width:920px`；新增手机单栏块（正文 22px/行高 1.7、发送键 44×44 等）+ 设置文案改为准确口径 | `scripts/test-t2-visual-settings.mjs` 22/22（含手机 computed style） |
| 5 | 中·布局 | 多端/响应式 | 紧凑横屏 920–1100 宽 × ≤520 高（如 iPhone Pro Max 横屏 932×430）：单栏却仍渲染 304px 侧栏 + 右侧大片空白，底部标签栏距底 10px | `resize.css` 920–1179 的 `.sidebar` 规则特异性压过 device.css 单栏规则、`familiar.css` 首段 padding 覆盖横屏 padding-bottom → 两处加 `:root[data-two-pane="true"]` 门控（T6 独立发现，T3 修复） | 6 档视口探针 before 3 红 / after 6/6；`shots/audit-t3-compact-*` |
| 6 | 中·入口 | 侧栏 | 桌面 ≥920px「未读 N」筛选胶囊 DOM 存在但被 `display:none`，用户完全无法「只看未读」 | `familiar.css` 旧收口层把 `.sidebar-unread-filter` 一起隐藏 → 只保留隐藏 `.sidebar-view-count` | T3 探针三档视口可见 + 点击生效 |
| 7 | 中·聊天 | 消息可靠性 | 桌面发送失败时「发送失败」文案被「自己不发未读」CSS 规则一起隐藏，只剩一个「重试」 | `native.css` 隐藏 `.message-row.own .message-status:not(.read)` → 失败气泡固定渲染「发送失败」 | `scripts/test-message-reliability.mjs` 转绿 |
| 8 | 中·聊天 | 输入框 | 桌面 ≥920px 单条消息字数计数（4500/5000）随 `.composer-hint` 整行被隐藏 | `familiar.css` 补 `.composer-hint.with-count` 规则 | `scripts/test-text-limit.mjs` 桌面/手机全过 |
| 9 | 中·AI | AI 助手 | 用户发消息后立即撤回，AI 仍在「排队 + 最小间隔」窗口内对已撤回消息回复并计额度（违反 AI_USER_ASSISTANT_SPEC §5.3/§8.1）；独立验证还发现「模型已开始生成后才撤回」窗口里已生成回复仍会发出 | `server/src/ai/userEngine.ts`：`buildReply()` 生成前按 id 重读消息（已撤回/已删除 → 不回复不扣额度）；`respond()` 在发送前再重读一次（生成期间被撤回 → 不发送）。上下文构建原本已过滤撤回/仅自己删除消息，本轮新增模型请求级回归固化 | T5 探针 before 38/39 → after 39/39；`scripts/test-t5-ai-context-recall.mjs` 16/16（假模型请求级证据） |
| 10 | 中高·入口 | 侧栏 dock | 桌面「恋爱」入口被 `familiar.css` 残留 `display:none` 隐藏，违反 LOVE_SPACE_SPEC §2「桌面快捷栏始终显示」；叠加信息栏默认收起后桌面上几乎找不到恋爱空间 | 删除残留隐藏规则；`Sidebar.tsx` 的 `--dock-cols` 固定 4（正常账号 7 格 / 审核员 8 格仍两行） | `scripts/test-t4-dock-love.mjs` 28/28；`test-love-space.mjs` 从 7 节红 → **349/349** |
| 11 | 中·一致性 | 设置/外观 | 同一浏览器两个标签页：A 改外观/主题/字号后 B 不跟随，要刷新才一致 | `appearance.ts` / `theme.ts` / `familiarScale.ts` 缺 `storage` 事件同步 → 补监听 + 订阅分发（与 chatBackground/bubbleStyle 既有机制一致） | 实测 tab B **7ms** 跟随；`test-t2-visual-settings` |
| 12 | 低·视觉 | 聊天 | 连续消息换人时该 16px、同人 10px；多选功能加入 `.message-select-wrap` 后 `:has(> .message-row)` 失配，全部退化成 10px | `native.css` 两处选择器改后代查询 | 更新后脚本 before 22/25 红 → after 25/25 绿 |
| 13 | 低·无障碍 | 头像预览 | 聊天头部 28px 头像不可 Tab 聚焦、Enter 打不开大图预览（AVATAR_PREVIEW_SPEC L34） | ChatView 聊天头部 `<Avatar>` 显式 `focusable`（不改 Avatar 全局 ≥38 规则，避免大量 Tab 停靠点） | `test-avatar-preview.mjs` 全绿；T6 独立 PASS |
| 14 | 低·PWA | 安装 | 装过一次再开浏览器，设置页仍显示「安装」而不是「已安装」 | `install.ts` 初始 snapshot 写死 `installed:false`，没读 localStorage 标记 → 初始快照带上本机标记 | `test-t2-visual-settings`；`test-install.mjs` 仍全绿 |
| 15 | 低·文案 | 设置 | 「我的心情」说明「心情会显示在你的头像下方」与桌面 dock 重构后事实不符 | 改为准确口径（手机「我」页头像下方 / 桌面 dock 心情入口 / 好友侧会话列表+聊天头部+头像预览） | SettingsModal 渲染截图 |
| 16 | 低·dock | 侧栏 | 恢复恋爱入口后正常账号 dock 仍按 3 列排（7 格会变 3 行/溢出） | `Sidebar.tsx` `--dock-cols: 4` | 1440 浅/深 + 1280 两行 7 入口、高 115px、逐格可点 |
| 17 | 低·横屏 | 多端 | 932 横屏底部标签栏距底 10px | 与 #5 同根因，并入 #5 修复 | `test-mobile-nav.mjs` promax 红项消失 |

### 二、测试基线维护（7 个既有脚本，均为历史漂移/选择器过期，不是实现回归）

| 脚本 | 漂移原因 | 处置 |
|---|---|---|
| `test-message-spacing.mjs` | 断言 `.message-unit > .message-row` 直接子级（多选包裹层后失效） | 改后代查询，保留「换人 16 / 同人 10 / 行 margin 0」真实语义 |
| `test-sidebar-ux.mjs` | dock 改版后旧门槛 84px / 600px / 9 行 | 更新为 115px / 540px / 7 行（附来源注释），SIDEBAR_UX_SPEC 同步 |
| `test-keyboard.mjs` | 会话首行已是「泡泡 AI 助手」、聊天头新增 AI 角标/亲密度徽章占位 | 剥 badge 再比较、点 `.chat-sub` 避让送礼徽章 |
| `test-edge-swipe.mjs` | 选了 assistant 会话（无个人朋友圈）、chat-name 含关系 chip | 改选真实好友（苏晚）并剥 chip |
| `test-drag-resilience.mjs` | 手机段首行已是 AI 助手（容器 testid 不同） | 改为打开「林一」单聊 |
| `test-password-settings.mjs` | 注册后新 onboarding 首屏挡点击、登录按钮改名 | 先「先进入正常模式」，按钮用 `.auth-submit` |
| `test-asr.mjs` | 登录页改版；桌面 ≥920 按设计隐藏语音输入按钮 | 登录兼容新页；场景 B 改 390×844 手机视口（功能本身 A/B/C/D 全过） |

另：`test-panel-resize`（顺手版信息栏默认收起）、`test-mood`（dock「我」头像 28px 后 `.avatar-mood` 不再渲染）、
`test-dnd-square`（手机发现页重构后入口路径变化）三条红项**经独立复验判定为设计变更/断言漂移**，
未为绿改断言；`PANEL_RESIZE_SPEC` 已补「默认收起、展开后 ≥1180 可拖」口径。

### 三、独立验证（T6，自己写探针 + 独立端口/DB，不采信实现方数字）

- 独立发现 1 个高危布局 bug（上表 #5，已由 T3 修复并复验 PASS），另自证 2 类探针误判（非 bug）。
- 基线 12 个既有 e2e 复跑：8 PASS、4 红定性为漂移、1 红背后是真实 bug（#5）。
- 对 owner 修复逐项复验：T1 PASS（API 19/19）、T2 PASS（4 项）、T3 PASS（头像键盘 + 紧凑横屏）、
  T4 PASS（纪念日北京时间 10/10 + 40/40 测试）、T5 PASS（撤回消息不触发 AI 回复 9/9 + 上下文隔离 16/16）。
- Lead 最终验收（根 dist 快照 `dsh-scratchpad/final-dist` + 全新 DB）：
  - 五视图/设置/搜索/提醒/深色/手机 全应用验收探针 **28/28**；
  - 关键回归批（16 套）**15 套全绿**，唯一红项 `test-t1-password-session` 是 Lead 跑批器没把 `DB_PATH`
    传给脚本（场景③需要用 node:sqlite 清密码哈希），按脚本文档带上 `DB_PATH` 复跑 **32/32 全绿**，
    非产品问题；跑批器已修正。
- 最终：`node --test server/test/*.test.ts` **549/549**；`tsc -p app` / `tsc -p server` **0 错误**。

### 四、待确认 / 文档漂移（未擅自改行为）

1. `COIN_SPEC.md` 原写「10 款付费游戏」，实际只有 7 款且其中 3 款不在 61 款目录 → 本轮已按代码校正文档。
2. `COIN_SPEC` §6.9 AI 时长门禁口径（要求 AI 真的可用，比 status.available 更严）→ 已补文档说明。
3. 撤回墓碑文案：SPEC 写「撤回一条消息」，实现区分「你/对方/群成员 撤回了一条消息」（疑似有意改进，未改）。
4. 设置副标题「账号数据只保存在本机」与多账号/多端同步事实可能矛盾（产品口径待定）。
5. 经典气泡材质下「色板 / 圆角 / 光效」三组控件无视觉效果（T2 待确认，建议置灰+提示或让经典吃圆角档位）。
6. 存量关系数据修正：纪念日 UTC 修复只影响新绑定；00:00–08:00 创建的旧绑定天数仍多 1，是否做一次性迁移待产品决定。
7. 320×640 极窄屏 + 大字号时聊天标题会被 5 个动作按钮挤到 0 宽（390 正常）；建议 320 断点把通话/视频收进「⋯」。
8. 桌面大字号不覆盖朋友圈/附近/小程序/设置弹窗（本轮按「手机必须生效、桌面不扩大」拍板，文案已说明）。
9. AI 助手「撤回前已经发出的历史回复」无法追溯清除（设计边界，非本轮 bug）。

### 五、部署与环境

- 根 `dist/`：本轮 Lead 于 00:52 重建为 `mwdscahb-d8webx` 并跑最终验收（28/28）；
  同一工作区还有并行的「dock 点击兜底」会话，于 01:04 再次重建根 dist 为 **`mwdsshcv-d6nsgs`**
  （= 本轮全部修复 + 其它并行改动），Lead 用该构建复跑最终验收 **28/28** 通过。
  8788 开发服务已用最终服务端代码（含 AI 撤回补强）重启；
  最终全量 `node --test server/test/*.test.ts` 连跑 3 次均 **549/549**，`tsc` app/server 均 0 错误。
- 未发布公网（本轮没有 `vps-push`）；如需上线用 `bash scripts/vps-push.sh`。
- 各区域报告与证据：`dsh-scratchpad/team-t1/REPORT.md`、`team-t2/REPORT.md`、`team-t3/REPORT.md`、
  `team-t4/REPORT.md`、`team-t5/REPORT.md`、`team-v/REPORT.md`；共享环境规约 `dsh-scratchpad/AUDIT_TEAM_ENV.md`；
  Lead 批次日志 `dsh-scratchpad/lead-suite/`。
- 新增常驻回归：`scripts/test-t1-password-session.mjs`、`test-t2-visual-settings.mjs`、
  `test-t4-anniversary-tz.mjs`、`test-t4-moments-privacy.mjs`、`test-t4-onboarding-invite.mjs`、
  `test-t4-dock-love.mjs`、`test-t5-api-contract.mjs`、`test-t5-rewards.mjs`、`test-t5-ui.mjs`、
  `test-t5-ai-context-recall.mjs`。

## 桌面快捷栏整行「点不进去」：入口只挂 onClick，浏览器丢一次 click 就整行失效（2026-11-12 晚）

> 用户反馈（附截图：1470×918 浅色窗口里侧栏底部那一条快捷栏，朋友圈 / 附近的人 /
> 小程序 / 心情 / 好友心情 / 我）：「整个这一行都点不进去，是什么原因？寻找bug并修复」。

| 项 | 内容 |
|---|---|
| 症状 | 桌面侧栏底部快捷栏 6~7 个入口「整行都没反应」：按下有悬停反馈，松手后什么都没有；侧栏其它地方（会话列表）看起来正常。 |
| 定位（截图比对） | 截图为 558×180（@2x = 279×90 CSS px，窗口 1470×918）：把本地 20:22 构建（`.cache/gift-intimacy-verify`，侧栏 275px、每格 45px、12px 标签）按同一裁剪区逐像素对齐后，列几何 / 标签碰撞 / 金币胶囊 / 「我」头像绿点全部一致 → 用户页面跑的是 **22:12 快捷栏改版之前** 的旧 bundle（生产当时 `mwdklpme-xpso46` = 21:15 构建）；生产在截图后 1 分钟（23:55）被并行会话更新为含两行网格的新构建。仅凭布局无法解释「点击无效」，于是用 Chromium 与 WebKit 在 1470×918@2x 对旧 / 新构建逐格**真实点击 + `elementFromPoint` 探测**：命中、hover、`.active`、跳转全部正常，说明 DOM / 层级 / 遮挡 / pointer-events 都没问题——只剩「浏览器少发一次 click」这一类能让**整行同时**失效。 |
| 根因 | 快捷栏所有入口都只挂了 `onClick`。**同一台机器、同一运行环境（macOS Safari Web App `~/Applications/泡泡.app`）当晚刚报过「提醒中心右上角 × 点不动，只有点空白能关」**，那次已查实根因是 WebKit 只派发 `pointerdown`、没补发 `click`（本文件「提醒中心右上角 × 点不动」）。dock 入口在这种时刻就是「按下有反馈、抬手没反应」；整行入口是同一写法，一次 click 被丢掉，用户看到的就是整行全坏。 |
| 修复 | 新增 `app/src/dockActivation.ts`（`installDockClickFallback`）：`pointerdown`（仅主键 / 单指）记一笔 → `pointerup` 后等 80ms 看 `click` 来没来 → 没来就 `button.click()` 补一次（派发原生 click → 原有 React `onClick` 原样执行，调用方零改动）；补发之后 600ms 内吞掉可能迟到的重复 click，正常点击绝不多触发一次；右键 / 中键 / Ctrl+单击（macOS 右键）、按下后拖走再松手都不触发；键盘 Enter / Space 走原生 click，行为不变。`app/src/components/Sidebar.tsx` 给 `.sidebar-foot.sidebar-dock` 和收起窄条 `.sidebar-rail`（同一失效模式）各挂一个，`useEffect` 卸载时清理。 |
| 验证（修复前 / 后同一脚本） | 新增常驻回归 `scripts/test-dock-activation.mjs`（`pnpm test:dock-activation`，30 项）：每个入口「正常点击」进得去、模拟「只派发 pointerdown+pointerup、不派发 click」时兜底层仍能进得去、右键 / Ctrl+单击 / 拖走不触发、键盘 Enter、手机单栏不渲染快捷栏。<br>**修复前**（线上构建 `mwdqb78f-6snrj0`，23:55 的两行 dock、无兜底）：**23/30，7 红** = 6 个入口 + 收起窄条的「丢 click」用例全部失败（正是用户「整行点不进去」）。<br>**修复后**（根构建 `mwdsymw8-6siobf`）：**30/30，连跑 3 次全绿**；并行会话的 `scripts/test-t4-dock-love.mjs` **28/28**（7 入口可见 / 不截断 / 逐格可点 / 深色 / 大字号 / 手机）复跑通过；`tsc -p app` 0 错误；`node scripts/build.mjs` 通过；0 pageerror / console.error。 |
| 证据 | 对比截图 `shots/dock-activation/dock.png`、`shots/dock-activation-before/`（失败态）；诊断 / 复现脚本 `dsh-scratchpad/lead-dock-click/probe.mjs`（`elementFromPoint` 栈）、`click-test2.mjs`（逐格真实点击）、`state-fuzz.mjs`（弹窗 / 菜单 / 宠物拖动 / 折叠 / 改窗口等 12 个状态里逐格探测）、`fresh-prod.mjs`（线上构建 id / 资源清单）；逐像素对齐脚本产物 `dsh-scratchpad/lead-dock-click/side-by-side3.png`。 |
| 部署 | 根 `dist/` 已重建为 `mwdsymw8-6siobf`（含本修复 + 并行会话改动），8788 已生效。**2026-11-13 08:42 已随全量修复发布生产**（`bash scripts/vps-push.sh --no-announce` → 线上 `mwe93v12-invpgh`）：发布前用同一脚本打线上旧构建（`mwdqb78f-6snrj0`）复现 **23/30（7 红 = 6 个入口 + 收起窄条的「丢 click」用例）**，发布后线上 **30/30 全绿**；Chromium 1470×918 深色线上逐格真实点击 7 个入口均进对应页/弹窗、0 pageerror，截图 `shots/prod-dock-after-deploy.png`。用户侧：刷新一次 Safari Web App（或等「发现新版本 · 立即刷新」提示）即可拿到本修复。 |
| 边界 | 兜底只覆盖「pointerdown / pointerup 到了、click 没到」这一类。如果浏览器把整次交互都吞掉（连 pointerdown 都收不到）、页面主线程卡死、或有原生窗口级遮挡，页面内代码无法自救。正常点击路径行为零变化：click 照常到达时兜底立即取消，不会延迟或重复触发。 |

## 消息菜单的 5 个回应按钮溢出卡片右边（2026-11-13）

> 用户反馈（附截图：桌面窗口里右键 / 长按消息弹出的菜单，「收藏」下面那排 5 个表情）
> ：「这里超出限制了」。截图里第 5 个 😢 画在了白色卡片右边缘外面，分隔线也提前断开。

| 项 | 内容 |
|---|---|
| 症状 | 桌面窗口（≥920px）下右键 / 长按任意消息：菜单卡片顶部那排 5 个回应按钮（👍 ❤️ 😂 😮 😢）比卡片内容区宽，第 5 个 emoji 溢出到卡片右边外面（卡片圆角 / 阴影不再包住它），按钮下方的分隔线也跟着断开；手机（≤520px）和 820px 平板正常。 |
| 定位 | 用户截图 678×976 是 1.98 倍的裁剪：卡片 336px ÷ 1.98 = **170px = 156 × `--ctl-scale`(1.09)**，回应行固定 190px > 内容区 155px，第 5 个按钮中心落在卡片右边缘外约 20px。本地 1440×960 复现完全一致（`message-menu` 170×349.5、回应行 `scrollWidth` 190 vs `clientWidth` 155、最后一个按钮右边超出卡片 27.5px）；1024 / 2240 宽同样溢出（156 / 187.2 宽 vs 190 行宽）。 |
| 根因 | `app/src/controls-responsive.css` 的大屏控件缩放层（2026-11-12 加）按**旧版** 156px 菜单基准写了 `.message-menu { width: calc(156px * var(--ctl-scale)) }`；而 `apple.css` 在 P1 之后已经把消息菜单加宽到 224px，并在顶部塞进一排 5 个 36px 的回应按钮（行宽 190px）。两条规则权级相同、缩放层在样式表里更靠后，于是桌面下菜单被压回 156×scale，回应行装不下；菜单没有 `overflow: hidden`，内容就直接画到卡片外面。 |
| 修复 | ① `app/src/controls-responsive.css:364`：菜单宽度改用现在的 224 基准 `calc(224px * var(--ctl-scale))`，回应行的 gap / padding / 36px 按钮 / 19px 字号跟着 `--ctl-scale` 一起缩放（189–190 行），整排始终落在卡片内容区里。② `app/src/components/ChatView.tsx:1601`：菜单宽高会随 `--ctl-scale` 放大，`openMessageMenu` 的视口夹取改用同一尺度（读 `--ctl-scale`，`Math.ceil(224 × scale)` / `Math.ceil(366 × scale)`），否则大屏上真实宽度（244 / 268.8px）超过原来写死的 224px 估算，贴着右 / 下边缘打开时菜单会被顶出视口。 |
| 验证（同一脚本 before / after） | 新增常驻回归 `scripts/test-message-menu-layout.mjs`（`pnpm test:message-menu-layout`，15 项 = 5 个视口 × 卡片宽度 / 回应行不溢出 / 整张菜单在视口内）。<br>**修复前**（快照：把 224 换回 156 并去掉回应行缩放，8851 端口）：**8 红** —— 1024 实际 156px（内容区 142 < 190）、1440 实际 170px（155 < 190）、2240 实际 187.2px（171 < 190）、920 实际 156px；手机 216px 本来就正常（3 绿）。<br>**修复后**（根 dist `mwefv0t6-qmjdfo`，8850 端口快照）：**15 / 15 全绿**，1024 = 224、1440 = 244.2、2240 = 268.8、920 = 224、手机 = 216；回应行 `scrollWidth ≤ clientWidth`，菜单四边都在视口内（贴右边点击时 right = 视口宽 − 8）；深色 / 浅色两套皮肤各复测一次（244.2px、`emojiFits: true`、`inside: true`）。`tsc -p app/tsconfig.json --noEmit` 0 错误。 |
| 证据 | 对比图 `shots/message-menu-layout/before-after.png`、修复前 `before-1440-overflow.png`、修复后 `after-1440-fixed.png`、深色 `after-dark-menu.png`；诊断环境 `dsh-scratchpad/menu-overflow-2026-11-13/`（用户截图 `source.webp`、`probe.mjs` / `probe2.mjs` / `probe3.mjs`、`probe.json`、`edge-*.png`、修复前后两套 dist 快照 `dist/` `dist-before/`）。 |
| 部署 / 生效 | 根 `dist/` 已随 11:50 的构建（`mwefv0t6-qmjdfo`）更新；线上 `https://paopao0515.com/` 的 `mwefqqya-l3dsqt`（11:46:59 构建）经静态核对已带本修复（`app.css` 含 `width:calc(224px * var(--ctl-scale))` 与回应按钮缩放规则，`chunk-6OPL4ZO7.js` 含 `getPropertyValue("--ctl-scale")` 夹取），用户刷新一次 / 点「发现新版本 · 立即刷新」即可拿到；本轮没有额外执行 `vps-push`。 |
| 边界 | 只有桌面（≥920px）受影响，≤520px 手机（216px）和 521–919px（224px）本来就装得下，行为不变。菜单高度仍按「最多 8 项」估算（`366 × scale`），以后再加菜单项要在同一处同步；本次没有改菜单项的顺序 / 文案 / 交互。 |

## 侧栏「邀请另一半」卡片太占空间：副标题折成两行、比一行会话还高（2026-11-13）

> 用户反馈（附侧栏截图）：「这里改的不要太占空间」。截图里卡片标题被省成「只属于你们两个人…」，
> 「绑定后双方各得 15 泡泡币 + 限定主题」在「泡泡币 / 限定主题」之间折成两行，卡片比下面任意一行会话都高。

| 项 | 内容 |
|---|---|
| 症状 | 未绑定情侣时侧栏顶部的邀请卡，在默认 304px 侧栏里 **76.3px** 高（一行会话 64px）；34px 图标 + 两行副标题。副标题在「泡泡币 / + 限定主题」之间断行，卡片被撑高、把下面的「泡泡 AI 助手 / 文件传输助手 / 置顶」整段往下推；侧栏再窄一点（≈275px，用户截图）时标题也被省略成「只属于你们两个人…」。 |
| 根因 | 两处叠加：① `inviteCard.css` 的副标题用 `-webkit-line-clamp: 2` 允许折两行，而 304px 侧栏扣掉图标 / 按钮后只剩 ≈182px，这句 12px 文案需要 ≈187px，于是折行；② `familiar.css` 的桌面收口层（≥920px）又把 padding 加到 `10px 12px`、字号 13/12/12.5px，高度完全由「两行文字 + 34px 图标」决定。不是文案本身长，是布局没有约束成单行。 |
| 修复 | `app/src/inviteCard.css`：图标 34→**24px**（心形 17→15）、`gap: 10→8`、`padding: 10px 11px→8px 9px`、`margin-bottom 10→8`、副标题改成**固定单行**（`display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis`，删掉两行 clamp）、`「邀请」按钮 padding 5/9→3/7`；`app/src/familiar.css` 桌面层同步 `padding 8px 9px`、副标题 12→10.5px、按钮字号 12.5→11px + 同步 padding。文案「只属于你们两个人的空间 / 绑定后双方各得 15 泡泡币 + 限定主题」、蓝色「邀请」按钮、`aria-label`、`.invite-partner-card` 类名与整卡点击行为全部保留。 |
| 验证（同一账号、同一视口改前 / 改后） | 960×800 / 1440×900，陈默（13800000003，未绑定）：卡片 **76.3px → 50px**；副标题 **2 行 34.8px → 1 行 14.2px**，且**不截断**（`scrollWidth 187 = clientWidth 187`）；标题完整（`titleClipped=false`）；「邀请」按钮 43×26.3 → 36×20.3（仍蓝底白字）。深色（`prefers-color-scheme: dark`）同样 50px；手机 390×844 同样 50px。对比图 `dsh-scratchpad/invite-compact/compare-card.png`（上：改前 76px / 下：改后 50px）。 |
| 回归（新增 3 条常驻断言） | `scripts/test-t4-onboarding-invite.mjs` §6 增加：邀请卡高度 ≤56px、副标题 `subLines === 1`、标题在 304px 侧栏不被省略；**修复后 48/48 通过**。<br>**证明断言不是恒绿**：把 11:46 的旧构建（`dsh-scratchpad/menu-overflow-2026-11-13/dist-before`，`mwefqqya-l3dsqt`）用同一脚本、同一 DB 副本在 8853 端口跑 → **46/48**，恰好这两条红：`{"height":76.3,"subLines":2}`；新版构建 48/48 绿。 |
| 其它验证 | `scripts/test-sidebar-ux.mjs` exit 0（全绿）；`tsc -p app/tsconfig.json --noEmit` 0 错误；`scripts/build.mjs` 构建通过。`scripts/test-mobile-nav.mjs` 红的是既有断言漂移（脚本还在找早已不存在的 `.sidebar-tab[data-tab="discover"]`，与本轮无关，未为绿改断言）。 |
| 证据 | `dsh-scratchpad/invite-compact/`：`compare-card.png`（改前 / 改后并排）、`before-sidebar-960.png`、`after8788-sidebar-960.png`、`after-sidebar-390-mobile.png`、`after-card-1440-dark.png`、`prod-sidebar-1440.png`（线上实拍）；探针 `probe.mjs`（改前尺寸）、`probe-8788.mjs`、`after.mjs`（多视口 + 深色 + 手机）、`prod-verify.mjs`（线上实测）；样式备份 `inviteCard.css.bak` / `familiar.css.bak`。 |
| 部署 / 生效 | `bash scripts/vps-push.sh --no-announce` 已发布，本轮构建 **`mwegn8w1-jwo0qs`**（12:12）；随后并行会话于 12:15 又发布 `mwegr04h-rcqmmb`，**仍包含本修复**——复核线上 `assets/app.css` 含 `padding:8px 9px` 与单行副标题规则，并用 Playwright 在 https://paopao0515.com 实测卡片 **50px**、标题 / 副标题均未截断（1440×900，侧栏 304px）。用户刷新一次或点「发现新版本 · 立即刷新」即可看到。注意：本次发布用的是工作区整体构建，因此一并带上了并行会话当刻的源码（礼物特效 / 宠物装扮等），不是只含本修复的孤立包。 |
| 边界 | 只有未绑定情侣时才出现。侧栏拖到 ~290px 以下时副标题改为省略号截断（**高度仍是 50px，不会被撑高**），标题在 275px 仍完整。文案 / 按钮 / 跳转 / 奖励逻辑零改动。 |

## 补充：AI 助手回复像真人聊天、模仿本人风格、少用书面标点（2026-11-13）

> 需求原话：「AI助手的回复应该像用户本人的回复风格 少一些人类不会用的标点符号。」

- **做了什么**：
  - **动态 system prompt**：`userEngine.ts` 在「人设 / 边界」后追加「说话方式」——一次 1~2 句、一般 ≤40 字；
    少用破折号 / 分号 / 顿号 / 括号 / 书名号 / 引号 / 省略号；不用 Markdown 装饰与「首先 / 其次 / 总之 /
    此外 / 因此」书面连接词；语气词自然使用；再拼上 `buildAiUserStyleProfile(db, userId)` 生成的
    「平时聊天的习惯」——采样用户最近 ≤80 条本人文本（排除撤回 / 系统 / 斜杠命令 / >120 字长消息），
    统计平均长度 / 句末标点比例 / 语气词 / 「哈哈」频率 / emoji / 书面标点使用，附 2 条「只学语气和长度、
    不要复述」的示例，最多 6 行，样本不足回默认短句风格；
  - `buildAiUserChatSystemPrompt` 云端（`completeForUser`）与本地小模型（`requestLocalReply`）两条闲聊路径
    **共用同一份**；历史里 AI 旧回复先 `stripMarkdownForHistory` 洗掉格式再进上下文，避免模型模仿旧排版；
  - **查询结果改纯文本口语排版**：`formatAiUserQueryReply` 不再输出 `**标题**` / `- ` 列表——标题单独一行、
    `· ` 条目去前缀一条一行；`cleanHumanPunctuation` 把 `；、——` 换 `，`，括号 / 引号 / 书名号换成空格再合并
    （避免「12:00服务器本地时间」这种粘连），去掉行尾 `。`、连续标点与行尾逗号，总长仍 ≤1800 字；
  - 前端 Markdown 渲染能力保留：只有用户明确要「清单 / 步骤 / 代码」时模型才用 Markdown，照常安全渲染。
  - **修复（task-18）**：括号 → 空格后如果行尾是「。+空格」，原 `。+$` 匹配不到、`trim()` 后句号又露出来；
    改为括号替换并合并空白后**先 trim 再去行尾 `[。.\s]+`**，再清行尾逗号；补了 `(…。)` 条目 / 说明句 /
    括号后「句号 + 空格」/ 多行逐行断言的回归用例。
- **验证**：
  - 浏览器 E2E（假模型读最后一条 user 消息：含 Markdown / 列表 / 步骤 才回 Markdown，否则回纯文本短句；
    `/未读`、`/搜索` 等查询回复走纯文本）→ **186/186 项断言全过**（原 172 项全部保持 + 真人化风格净 +14），
    21 张截图，0 pageerror / console error：闲聊默认 1~2 句纯文本（气泡无 strong / li / 表格装饰）；
    云端 mock 请求与本地 Ollama 拦截的 `messages[0]` 都含「说话方式」「不要用 Markdown 装饰」「破折号」
    「平时聊天的习惯」+「采样 N 条本人消息」；`/未读` 纯文本（无 `**` / `- ` / 禁标点、标题 + 条目分行、
    每行无行尾句号、strong / li 为 0、不调模型）；明确要 Markdown 时仍渲染 strong / li / 表格 / 代码块 /
    括号链接；XSS、普通会话纯文本、BYOK、本地小模型旧用例保持；
  - 服务端 `node --test server/test/ai-user.test.ts` → **23/23**（含风格 profile 4 组、云端 / 本地 prompt 一致、
    查询禁标点 / 行尾句号 / 标题条目分行、历史 AI 回复去 Markdown 单测）；
    `node --test --test-timeout=120000 --test-force-exit server/test/*.test.ts` → **599/599**；
    `node scripts/build.mjs` + 两个 `tsc --noEmit` → 0 错误；
  - 纯函数复验 `/时间`「12:00（服务器本地时间）。」→「12:00 服务器本地时间」、`/帮助`「例如「/未读」…」→
    「例如 /未读 我有什么没读的消息」，均无行尾句号 / 禁标点 / 粘连。
- **截图**：`shots/ai-user-style-01-casual.png`（默认闲聊纯文本短句）、`shots/ai-user-style-02-query.png`
  （`/未读` 纯文本查询排版）、`shots/ai-user-style-03-markdown.png`（明确要求 Markdown 仍渲染）。
- **说明 / 限制**：风格只作用于 AI 助手闲聊与查询排版；文案质量仍取决于真实模型（生产由 Lead 验证）；
  默认闲聊不堆格式，但用户明确要清单 / 步骤 / 代码时仍走安全 Markdown 渲染。

相关文件：`server/src/ai/userEngine.ts`、`server/src/ai/userQueries.ts`、`server/test/ai-user.test.ts`、
`scripts/test-ai-user.mjs`、[AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md) §六点八 / §11.11、
`features.json`、`APP_README.md`。

## 老用户忘记密码无法自助重置：一次性恢复码通道（2026-11-26）

### 症状

大量 2026-11-11 之前注册的老用户在公网（`paopao0515.com`）点「忘记密码？」后无法完成重置：

- 默认的「密保问题」通道点「获取我的密保问题」返回空，提交 400「这个手机号还没有设置密保问题」；
- 切到「演示验证码」通道，填 `123456` 提交后 403「只有在服务器本机打开的页面能自助重置」；
- 页面提示「去设置里补密保」，但用户已经登录不进去，到不了设置页；
- 提示「联系管理员在服务器上重置」和实际后台能力（审核中心 → 用户管理）不一致，管理员只能生成
  临时密码再人工转发，用户拿不到自己想要的密码。

### 根因

1. 密保问题是 2026-11-11 才上线的，注册时只是 toast 提示、没有强制；生产库 `.data/paopao.db`
   读取结果：**57 个账号 / 21 个已设密码 / 0 个设过密保问题**。也就是说所有设了密码的老用户
   在公网都被堵死。
2. 演示验证码是公开的 `123456`，服务端故意只允许回环地址 + 同源请求（防接管），这个安全边界是对的；
   错的是「没有密保的老账号没有任何替代通道」。
3. 前端在公网页面仍渲染「演示验证码」tab，点进去必然 403，等于把用户往死路上引；
   「密保缺失」的提示也没有可执行动作。

### 修复

| 改动 | 说明 |
|---|---|
| 新表 `password_recovery_codes` | 只存 scrypt 哈希；`expires_at`、`used_at`、`revoked_at` 支持 24h、一次性、新码顶旧码；删账号级联清理 |
| 新模块 `server/src/recoveryCodes.ts` | 10 位字符集 `23456789ABCDEFGHJKMNPQRSTUVWXYZ`（去 0/O/1/I/L），展示 `XXXXX-XXXXX`；`issueRecoveryCode` / `consumeRecoveryCode` |
| 管理员接口 | `POST /api/admin/users/:id/recovery-code`：requireAdmin；管理员账号 403；返回 `code` + `expiresAt`，明文只出现这一次；控制台审计手机号打码 |
| 公网接口 | `POST /api/auth/recovery/reset`：手机号 + 恢复码 + 新密码；5 次 / 10 分钟 / 手机号 + 30 次 / 10 分钟 / IP；成功后写密码、清失败计数、`session_epoch + 1`、直接返回 token |
| 忘记密码页 | 新增「恢复码」tab；演示验证码 tab 只在 `127.0.0.1` / `localhost` / `::1` 渲染；密保缺失提示改为「老账号常见」+「改用恢复码」按钮；恢复码本地先校验 10 位 |
| 审核中心 | 用户管理每行新增「生成恢复码」：确认弹窗 → 只显示一次的大号码 + 复制 + 到期时间；旧码自动作废 |
| 设置页 | 密保未设置文案改为「忘记密码时可向管理员要一次性恢复码」；登录密码区提示忘记旧密码的两条路 |
| 文档 | 新增 [RECOVERY_CODE_SPEC.md](RECOVERY_CODE_SPEC.md)；同步 [FORGOT_PASSWORD_SPEC.md](FORGOT_PASSWORD_SPEC.md)、[SECURITY.md](SECURITY.md)、[ADMIN.md](ADMIN.md)、[SECURITY_QUESTIONS_SPEC.md](SECURITY_QUESTIONS_SPEC.md)、[APP_README.md](APP_README.md) |

安全边界：恢复码必须由管理员线下确认身份后发放，不能自助申请；服务端只存哈希、限流、24h、一次性、
新码顶旧码；被封禁 / AI / 管理员账号不能走这条通道；重置成功踢掉旧会话。

### 验证

- `node --test server/test/api.test.ts`：**72 / 72 通过**（新增
  `recovery code lets a legacy account without security questions reset on the public internet`、
  `other password changes revoke outstanding recovery codes`、
  `recovery code reset is rate limited per phone`）；
  `node --test --test-timeout=120000 server/test/*.test.ts`：**602 / 602 通过**；
  类型检查 server / app 均 0 错误。
- 顺带修好两个过期回归脚本：`test-forgot-password.mjs` / `test-security-questions.mjs` 注册后先关掉
  2026-11-13 新增的 onboarding 邀请弹层、登录按钮文案改回「登录」、密保设置分组改用稳定 class 定位；
  两个脚本重跑均 `ALL_*_CHECKS_PASS`。
- `scripts/test-recovery-code.mjs`（Playwright + 独立库）覆盖：老账号密保为空、公网演示验证码 403、
  公网页面只有「密保问题 / 恢复码」两个 tab、密保缺失 →「改用恢复码」、错误码 401、管理员生成 / 后台 UI 生成、
  正确码重置后直接进入应用、旧 token 401、旧密码 401、新密码 200、重放 401、第 6 次限流 429、页面 0 JS 异常。
- 截图：`shots/recovery-code-after-reset.png`、`shots/recovery-code-admin-issued.png`、
  `shots/recovery-code-public-no-security.png`、`shots/recovery-code-public-filled.png`、`shots/recovery-code-mobile-390.png`；
  修复前旧界面证据（手机号已清空）：`shots/repro-forgot-default.png`。

相关文件：`server/src/db.ts`、`server/src/recoveryCodes.ts`、`server/src/http.ts`、`server/test/api.test.ts`、
`app/src/components/AuthScreen.tsx`、`app/src/components/ModerationModal.tsx`、`app/src/components/SettingsModal.tsx`、
`app/src/Root.tsx`、`app/src/App.tsx`、`app/src/api.ts`、`app/src/types.ts`、`app/src/apple.css`、
`RECOVERY_CODE_SPEC.md`。

## 手机版情侣模式邀请码「粘贴不上」+ 关系空间抽屉手机排版重做（2026-11-26）

> 用户反馈：「为什么手机版泡泡情侣模式的邀请码粘贴不上？感觉像是手机版的排版不太好，重新设计一下手机版的排版」。

### 复现结论：不是一条 bug，是四条叠在一起

| # | 症状 / 触发 | 根因 | 修复 |
|---|---|---|---|
| 1 | 首屏「输入邀请码」在 iPhone 上一弹键盘，输入框就"消失"：能打字但看不见，长按也没有粘贴落点 | `.onboarding` 是 `position: fixed; inset: 0` 的整屏层，且渲染在 `.app-shell` **外面**；`device.css` 的键盘补偿只覆盖外壳 / 抽屉 / 弹窗，首屏完全没有。假 `visualViewport`（844→524、下移 320，iPhone 真机形态）实测输入框 `visualTop = -70`，已经在可视区上方 | `device.css` 给 `.onboarding` 补同语义规则（`top: --app-offset-top`、`height: --app-height`）；`OnboardingInvite` 在输入框聚焦 / 键盘打开后分 0/120/320/620ms 调 `revealEditingField(input, 76)`，输入框和「绑定」一起停在 iOS ↑↓✓ 浮条上方 |
| 2 | 抽屉右下角的「生成情侣邀请码」「绑定」点不动 / 长按不到输入框 | 常驻宠物层 `z-index: 50`、气泡 `60`，都高于抽屉遮罩 `45`；小泡泡正好悬在右下角，真实拦截了按钮和输入框（Playwright 直接报 `subtree intercepts pointer events`） | 抽屉形态（`onClose` 有值）挂载时给 `<body>` 加 `.relationship-drawer-open`，`relationship.css` 里隐藏 `.ai-pet`；关掉抽屉立即恢复。桌面右栏不受影响 |
| 3 | 从微信复制整段邀请语 / 邀请链接，粘进输入框有时只剩前 6 个汉字、有时直接变空 | 旧实现只在 `onPaste` 能"抠出 6 位码"时拦截；抠不出时交给浏览器按 `maxLength=6` 先截断，再被 `onChange` 的 `sanitizeCodeInput` 清成空——用户看到的就是"粘不上"。另外部分输入法 / 系统粘贴面板不派发 `paste`，只直接改 `value` | 新增 `app/src/components/InviteCodeField.tsx`：`paste` 永远自己处理（不再依赖 `maxLength`）；整段邀请语 / 链接 / 带空格 / 小写都能认出码；绕过 `paste` 直接改 `value` 时在 `onChange` 兜底再识别；**内容里没有码时明确提示**「粘贴的内容里没有 6 位邀请码」，不再静默清空；识别成功提示「已从粘贴的内容里认出邀请码」 |
| 4 | 复制邀请码后去别处粘贴，有时什么都没有 | `navigator.clipboard` 在 http / 微信内不可用，复制会失败；失败提示只让用户「长按手动复制」，粘贴侧没有任何引导 | 保留原有 `execCommand` 兜底；`InviteCodeField` 右上角新增「粘贴」按钮走 `navigator.clipboard.readText()`（用户手势内，iOS 会弹系统允许粘贴），读不到时提示「直接按 ⌘/Ctrl + V，或长按输入框点『粘贴』」 |
| 5 | 「手机版排版不太好」：390 屏抽屉只有 340px，左侧留 50px 暗边；模式卡说明在词中间折行（「把日子过成纪 / 念日」）；要往下滚两屏多才看得到邀请码输入框；「先说明白」自己占 148px；「添加关系」占掉一整格 | 桌面窄栏样式直接套在手机上：`min(340px, 90vw)`；未绑定视图顺序是先说明白 → 承接 → hero → 已有关系 → 模式 → 邀请 → 输入；两张卡 + 一条分隔线 | 手机（≤919px）抽屉铺满宽度 + 安全区；hero 收成一行（图标 + 标语）；「先说明白」换成手机默认收起的 `<details>`（摘要仍写"每一段关系都必须双方自愿"）；模式卡说明固定单行省略、字号 11/10 → 13/10.5px；「添加关系」改成横跨两列的窄行；**把「邀请对方」和「输入对方的邀请码」合并成一张「绑定这段关系」卡**，紧跟模式选择：输入码 → 绑定 → 或者生成码。390 屏上支付卡（绑定卡）顶部从 731px → 589px，输入框、粘贴、绑定、生成全在第一屏 |

### 手机端新排版（首屏 + 抽屉）

- 首屏「输入邀请码」：说明行 + 右上角「粘贴」+ 58px 大输入框 + 整段说明 + 「绑定」，下方新增「没有邀请码？」指路卡，填掉原来中间的大块空白；
- 首屏「等待绑定」：邀请码改成 **6 个格子**（点一下复制，`user-select: all` 可长按），`.onboarding-code-value` 的 `textContent` 仍是连续 6 位，老断言不受影响；
- 关系空间抽屉：全宽、`safe-area`、绑定卡前置、生成 / 绑定按钮 46px 高；
- 键盘态：`.invite-code-hint.is-helper`（「整段邀请语也能粘…」这类通用说明）自动隐藏，只保留识别成功 / 失败提示，输入框 + 绑定按钮稳定停在键盘上方。

### 验证

- 新增 `scripts/test-mobile-invite-paste.mjs`：**21/21 通过**（首屏粘贴矩阵 5 种形态 + 无码提示 + 粘贴按钮 + 输入兜底 + 假键盘几何；抽屉全宽 / 宠物隐藏 / 模式卡单行 / 绑定卡第一屏 / 键盘态可见 / 粘贴绑定成功 / 绑定后恢复，0 pageerror）；
- `scripts/test-relationship-drawer-keyboard.mjs`：**42/42 通过**（原有 iOS 两阶段键盘 + 整段邀请语粘贴回归保持全绿）；
- `scripts/test-t4-onboarding-invite.mjs`：**48/48 通过**（首屏生成 → 输入 → 绑定 → 奖励 / 主题 / 证书 / 跳过 / 邀请卡全链路）；
- `scripts/test-relationship-modes.mjs`（隔离库副本 + 独立构建，8831 端口）：**655/656 通过**；唯一失败是「老库迁移：用户数不丢（迁移前 52 + 新注册 1 = 实际 54）」——老库备份快照本身多出一个历史账号，与本轮前端改动无关（该组用例在改动前的备份副本上同样会因账号数漂移失败）；手机抽屉段落里「抽屉满宽 390 / 4 张模式卡 / 2×2 不溢出 / 绑定视图」全部通过；
- `scripts/test-custom-relationships.mjs`（自带 18943 独立服务 + 全新临时库 + 独立构建）：**497/497 通过，0 pageerror / 0 console error**（自建关系模板 CRUD、上限 6 个、使用中禁改删、解绑后重绑、手机深色抽屉都在内）；
- `node scripts/build.mjs` + `tsc -p server` + `tsc -p app`：0 错误；
- 自检时另修掉两个自己引入的问题：① 手机 / 桌面两份关系面板同时挂载时邀请码输入框 `id` 重复（改用 `useId()` 生成实例唯一 id，`#onboarding-invite-code` 保持不变）；② 「先说明白」卡一开始写成 `<details>` + `overflow:hidden`，在 flex 列里被压成只剩标题行（`overflow` 非 visible 的 flex 子项最小尺寸为 0），改成普通折叠卡 + `flex: 0 0 auto` 后恢复正常（桌面 174px、手机 62px）；
- 截图：`shots/mobile-invite-drawer-before-390.png` / `mobile-invite-drawer-after-390.png`（抽屉首屏前后）、`mobile-invite-drawer-before-bottom-390.png` / `mobile-invite-drawer-after-bottom-390.png`（底部）、`mobile-invite-wait-after-390.png`（6 格码）、`mobile-invite-enter-after-390.png` / `mobile-invite-enter-after-320.png`（首屏输入页 390 / 320）、`mobile-invite-enter-filled-after-390.png`、`mobile-invite-drawer-after-390-dark.png`（深色）；
- 自动化产物：`shots/mobile-invite-paste-01..08-*.png`、`.cache/mobile-invite-paste/report.json`。

### 边界 / 未做

- 桌面（≥920px）布局保持原样：同样的组件，只是「先说明白」卡在桌面默认展开（`.is-open`）、手机默认收起（点摘要展开）；
- 没有改服务端 / 接口：普通邀请码、承接码、奖励逻辑、已读回执规则全部不变；
- 未做「邀请链接 `?invite=CODE` 自动填充」和二维码（仍在 ONBOARDING_INVITE_SPEC 的待办里）；
- 顺带修了**既有断言漂移**（不改产品行为，只是让老脚本重新跑得动）：右侧信息栏现在默认收起（脚本登录后先展开细轨）、注册后会弹首屏（测试账号注册后标记 `onboardingSeen`，两个老 E2E 的 `createAccount` 都补了）、已读回执关闭态文案是「已关闭…」而不是 registry 的开启态 hint、桌面 / 深色下模式卡图标章按 `native.css §15` 是**透明中性**而不是彩色渐变、老脚本里给小泡泡写了隐藏标记（避免它随机漫游到面板上真实拦截点击）。这五处都是 11-11/11-13 之后产品有意改动而脚本没跟上，本轮一次性补齐。

### 部署 / 线上验证（2026-11-26 10:20）

- `bash scripts/vps-push.sh --no-announce` 发布成功：线上构建 **`mwwx9q3b-qle4pz`**（与本地 `dist/build.json` 一致，`https://paopao0515.com/api/version` 返回同一 id）；PWA 图标版本三处一致（`1361fbab65`）。
- 线上手机 390 实测（iPhone UA + 一次性账号，测完已注销）：
  - 首屏「输入邀请码」：有「粘贴」按钮；粘贴整段邀请语 → `GH34JK`，提示「已从粘贴的内容里认出邀请码」；0 pageerror；
  - 关系空间抽屉：宽度 390 / x=0、打开时小泡泡 `visibility:hidden`、「绑定这段关系」卡 `top=589`（第一屏内）、抽屉里粘贴整段邀请语 → 正确码；0 pageerror；
  - 线上 `assets/app.css` 含 `invite-code-paste` / `relationship-drawer-open` / `onboarding-enter-help` 三条新规则；
  - 截图：`shots/prod-mobile-invite-enter-390.png`、`shots/prod-mobile-invite-drawer-390.png`。
- 已打开的页面会在十几秒内提示「发现新版本 · 立即刷新」；手机 PWA 从主屏幕杀掉重开一次即拿到新 UI。

相关文件：`app/src/components/InviteCodeField.tsx`（新增）、`app/src/inviteCode.css`（新增）、
`app/src/components/OnboardingInvite.tsx`、`app/src/components/RelationshipPanel.tsx`、
`app/src/onboarding.css`、`app/src/relationship.css`、`app/src/device.css`、`app/src/components/Icon.tsx`、
`shared/inviteCode.ts`、`app/src/main.tsx`、`scripts/test-mobile-invite-paste.mjs`（新增）、
[DEVICE_ADAPTATION_SPEC.md](DEVICE_ADAPTATION_SPEC.md) §2、[RELATIONSHIP_MODES_SPEC.md](RELATIONSHIP_MODES_SPEC.md) §11、
[ONBOARDING_INVITE_SPEC.md](ONBOARDING_INVITE_SPEC.md) §7。

---

## 2026-11-30 安全红队审计（已部署生产，17:17 上线；SSH/fail2ban 同日加固）

- **严重**：VPS 上 Caddy 把公网请求反代到 127.0.0.1:8787，`isLocalRequest` 只看 TCP 来源，
  导致「仅服务器本机」的演示码重置密码（`/api/auth/reset`）与审核账号验证码登录被整个公网
  绕过（公网实测：任意手机号 + 123456 可接管任意账号、直接拿到管理员 token）。
  修复：`isLocalRequest` 把带 `X-Forwarded-For` 的请求视为公网；`/api/auth/reset` 拒绝管理员账号。
- **高**：同因导致 `clientIpOf` 对 Caddy 反代请求返回 null → 生产按 IP 限流全部失效。
  修复：改读 `X-Forwarded-For` 尾段（Caddy 追加的真实客户端 IP，前段伪造无效）。
- **中**：链接预览 / 表情搜索的 SSRF 防护存在 DNS rebinding 窗口（校验与 fetch 两次解析）。
  新增 `server/src/safeFetch.ts`：`pinnedGet` 用自定义 lookup 把连接钉死在已校验的公网 IP；
  `linkPreview.ts`、`stickerSearch.ts`（图片抓取）改用，并补 IPv6 多播/文档段拒绝与 80/443 端口限制。
- **验证**：本地沙盒红队 76 项攻击全部被挡（`security-sandbox/redteam.mjs`）；服务端全量
  617 个测试通过；`tsc --noEmit` 通过。新增回归 `security-hardening.test.ts`（Caddy 反代信号 + 地址判定）。
- 详情与生产部署清单见 [安全审计报告-2026-11-30.md](安全审计报告-2026-11-30.md)。

## 2026-11-30 安全红队审计 · 第二轮（已部署，版本 mx32ayje-1oh0qo）

- **Web Push 订阅端点 SSRF**：订阅只校验 https 前缀，端点可指向任意地址。现在订阅时做
  DNS 解析校验（内网/解析失败 → 400）+ 端口仅 443；测试钩子 `__setPushEndpointValidatorForTests`。
- **WebSocket 载荷上限**：`maxPayload=1MB`（原默认 100MB）；生产实测超限 close 1009。
- **coturn**：追加 `max-bps=10485760`（总中继带宽 10Mbps 上限）。
- **OS 加固**：`ubuntu` 密码锁定（密钥登录不受影响）；回滚隧道 `cloudflared-paopao` 停用
  （配置保留，可 `systemctl enable --now cloudflared-paopao` 恢复）。
- 回归：服务端全量 618/618 通过、tsc 通过；生产实测推送端点拦截 400×3、WS 1009、健康 200。
- **待办**：本机 Mac FileVault 未开启（存有 SSH 私钥/生产密钥/数据库快照），建议尽快开启。

## 2026-11-30 文件传输助手：单文件不设上限

- **需求**：文件传输助手（只属于自己的会话）不应该有 200MB 单文件上限；普通单聊/群聊保持 200MB。
- **共享契约**：新增 `UNLIMITED_FILE_SIZE_LABEL = "不限大小"`、`ASSISTANT_FILE_SIZE_NOTE`、
  `maxFileBytesForConversation(kind)` / `fileSizeLimitLabelForConversation(kind)` /
  `isFileSizeAllowedForConversation(kind, size)`；`MAX_FILE_BYTES` 现在只约束普通会话。
- **服务端**：`POST /api/uploads` 与 `POST /api/conversations/:id/media` 对 `kind="assistant"`
  跳过 200MB 拦截；`size` 改用 `Number.isSafeInteger`；助手会话同时跳过 5GB 配额
  （`sumAccountStorageBytes()` 用 LEFT JOIN 排除 assistant 会话的 media 与在途 upload_sessions）。
  新增 `assertDiskSpaceForUpload`：磁盘可用 < `size + 512MB` 时返回 400
  「服务器磁盘空间不足，请先清理后再试」；`mergeChunksToMedia` 改为每片追加成功后立即删除，
  合并磁盘峰值从 2 倍降到约 1 倍，`ENOSPC` 不再报 500。
- **客户端**：助手会话 `stageFiles` / `pickFiles` 不再按 200MB 拦截；说明卡改为
  「单个文件 不限大小（只受服务器磁盘剩余空间限制）」；聊天头部、回形针 title、拖拽遮罩同步；
  `completeUpload` 超时按文件大小放宽到最多 30 分钟。
- **验证**：服务端全量 **621 / 621** 通过；`scripts/test-file-transfer-assistant.mjs` 全绿
  （普通单聊 200MB+1 仍被拦、助手说明卡/头部/title、多设备、隔离、手机 0 溢出、0 console）；
  `scripts/test-large-file-transfer.mjs` 真实上传 **250MB**（超过普通会话上限）50 片、
  分片自动重试、下载 SHA-256 一致、签名短链 Range 206、第二设备、手机 0 溢出。
- **测试适配**：两个文件 E2E 的「侧栏第一条」断言现在兼容「泡泡 AI 助手固定在文件传输助手上方」；
  `audit2-fixes.test.ts` 的配额用例改用普通单聊（助手已不占配额）。
- **部署**：VPS 生产 `mx33zbll-kb85lw`（2026-11-30），提醒中心公告 **v0.9.44**；
  线上实测：助手会话 init 201MB → 200，普通单聊 init 201MB → 400「文件不能超过 200MB」。
- **极限实测**：代码硬上限为安全整数（2^53-1 B ≈ 8 PiB，再大报「文件大小不正确」）；
  实际上限 = 磁盘可用 − 512MiB：本机 185.50 GiB、线上 27.71 GiB（2026-11-30 测量，随磁盘变化）。
  真实上传 5 GiB / 20 GiB 均成功；20 GiB 4096 片、complete 50.5s、合并峰值 20.02 GiB（≈1 倍）。
- **审计修复（同日）**：
  - 并发上传超卖：两个 150GB 会话在 186GB 磁盘上都能通过 init；现在 init 会扣除最近 10 分钟
    活跃会话的剩余未写字节（实测第二个 150GB → 400），超时/取消后自动恢复。
  - 转发绕过普通会话 200MB：助手里的 201MB 文件可转发到普通单聊；现在普通会话目标
    400「文件不能超过 200MB」，助手目标仍放行。
  - 分片写入、合并、转发复制、朋友圈写盘都补了磁盘检查；合并只检查一个分片的空间，
    避免刚好剩 512MB 留白时被误拒。服务端全量 **624 / 624**。
  - 已知剩余限制：助手文件没有删除/清理入口（5 分钟撤回除外），长期使用会占满磁盘；
    页面刷新仍不能续传。
  - **上线**：2026-11-30 18:27 服务端热修（build `mx33zbll-kb85lw` 不变，前端未动）；
    线上实测：助手 201MB init 200、普通单聊 201MB init 400、连续第二个 20GB init 400
    （活动会话剩余空间保护生效），会话均已取消。
---

## 2026-11-30 互动特效全面重设计（动效语言 2.0）

用户反馈：「一些互动的特效细化一点然后弄的有趣一点好看一点，都要重新设计，能的好看一点不要太土」。
范围经确认 = 全部互动特效：拍一拍、气泡装扮材质 + 流光、送礼特效、烟花 / 生日蛋糕、表情 / 心情 / 宠物小互动。
美学方向延续同日「纯色、高级感、简约、苹果感」的要求。

- **统一基础**（新增 `app/src/effects.css` + `design-proposal/effects-v2/DESIGN.md`）：
  时长阶（140/220/320/480/900ms）、缓动 token（--fx-spring / --fx-ease / --fx-exit）、
  6 色纯色板（--fx-pink/gold/cyan/blue/violet/mint）、通用 keyframes（pop-spring / rise-fade /
  squash-pop / soft-flash / spark-rise / breathe / happy-wiggle / sheen-sweep）；main.tsx 末尾加载；
  规则：单特效 ≤2 色相、粒子一律径向渐变柔光、每个特效族自带 reduced-motion / data-perf="low" 降级。
- **拍一拍**（poke.css 重写）：头像横向抖动 → 压扁回弹（scale 1→0.94→1.05→1 + 微倾 + 亮度柔光一闪）；
  文案升级为居中柔和 pill（surface 底 + hairline 边 + 微投影）+ 弹簧弹出 + 3 颗玫红/暖金星火；
  群聊被拍行 --fx-pink + 行尾小爱心；语义 class 全部保留（test-poke 契约不变）。
- **气泡装扮**（bubble.css / chatStyle.css + 并行会话的材质改版）：材质集改为「趴趴猫 / 趴趴橘猫」+
  8 款物件（蛙蛙 / 小黄鸭下线，旧 id 别名 frog→cat、duck→orange 平滑迁移）；本团队在改版基础上加
  受光层 / 底部暗边 / 装饰 1px 投影 / 统一 color-mix 12% 描边；流光重做对角软边扫光 + 前端四芒星光
  （3.2s、hover 暂停、白气泡灰光变体）；新消息 0.94→1 弹簧弹入（含 message-highlight 冲突处理）。
- **送礼特效**（giftEffectCanvas.ts / giftEffect.css）：粒子全部换径向渐变柔光精灵 + 白核
  （预渲染贴图，shadowBlur 阶梯配额保 60fps）；每件礼物配色收敛 ≤2 色相；tier 3/4 光柱软边光束化；
  backdrop −20%；卡片 480ms 弹簧落定 + 300ms 退场；契约（key/duration/kind/density/scrim）零改动。
- **烟花 / 生日蛋糕 / 节日**：烟花粒子柔光贴图 + 3 段 alpha 阶梯拖尾 + 冲击波环 + ≤10% 屏幕闪，
  配色运行时读 --fx-* token；生日会火苗改径向暖光椭圆 + 微缩放呼吸、蛋糕加高光暗边与外投影、
  缓动全 token 化（时间轴 3s / 7.8s 与触发词不变）；节日飘落更稀疏、慢速自然摆动 + 柔光晕。
- **表情 / 心情 / 宠物**：贴纸发送挤压拉伸 pop（260ms）；心情选中弹簧 + 金星光（≤320ms）；
  宠物待机 1.6s 呼吸浮动 + 收到消息开心摆动（男版呆毛轻摆）；全部带 reduced-motion / perf-low 降级。
- **验证**：build 通过、tsc 0 错误；`test-birthday-cake.mjs`（BC_REBUILD=1）PASS 7 张截图、
  `test-gift-effects.mjs`（FX_REBUILD=1）PASS 10/10 礼物 + 17 张截图；
  `test-poke.mjs` / `test-fireworks.mjs` / `test-mood.mjs` / `test-stickers.mjs` 回归见下文。
- 文档同步：POKE_SPEC / CHAT_STYLE_SPEC / GIFT_EFFECT_SPEC / FIREWORKS_SPEC / BIRTHDAY_CAKE_SPEC / MOOD_SPEC。

### 回归验证明细（动效语言 2.0，2026-11-30 晚）

- `node scripts/build.mjs` 通过；`tsc -p app/tsconfig.json --noEmit` 0 错误。
- `test-birthday-cake.mjs`（BC_REBUILD=1）**PASS**，7 张截图 → `shots/birthday-cake/`。
- `test-gift-effects.mjs`（FX_REBUILD=1）**PASS**：10/10 件礼物特效 + 档位正确，17 张截图 → `shots/gift-effects/`。
- `test-fireworks.mjs` **PASS**（先修了一处测试脚本漂移：登录后首选的普通会话要排除 `.ai-user`，
  AI 助手会话没有 `[data-testid="chat"]`）。
- `test-stickers.mjs` **PASS**（先修测试脚本漂移：composer 上独立的「表情包」按钮已下线，
  表情包入口并入「表情」面板的「表情包」标签页，脚本改为先开「表情」再切标签）。
- `test-poke.mjs` **260/261**（独立 18877 + 全新 DB）：唯一失败是漫游 AI 宠物（`.ai-pet`，
  data-roaming）的提示气泡恰好挡住 G4 的会话行点击，属既有环境型 flake（老脚本只对小泡泡做了
  隐藏标记，AI 宠物不在其列），拍一拍特效相关的全部断言（文案 / 加粗 / 后缀 / 减动效 / 截图）均通过。
- `test-mood.mjs`：修复两处因近期 UI 改版产生的断言漂移后通过 **82/116**，剩余失败在
  「关系空间 couple-mood 卡片」（另一并行会话正在重做关系面板，全新 DB 上该面板当前渲染为空，
  与心情/动效改动无关）。漂移修复：① 桌面左栏改版把 dock 头像下方的心情标签收进心情入口
  （native.css §15），脚本改断言 `.mood-entry` 的 aria-label / emoji；② 会话列表心情改为名字后
  的 emoji（`.conversation-mood`，title 带 label），脚本改断言该元素。
- `design-proposal/verify-shipped.mjs` **PASS**（errors=[]）：浅色 / 深色 / 自定义面板 / 手机 /
  设置入口 + 趴趴猫 / 吐司 / 牛仔布 / 珍珠奶茶组合截图全部重新生成 → `design-proposal/shots/ship-*.png`。

---

## 2026-11-30 特效音效（动效语言 2.0 配套）

用户诉求：「特效可以有音效，适合的。」——全部互动特效配上**合成音效**，零音频文件、零版权风险。

- 新增 `app/src/effectSounds.ts`：Web Audio 振荡器 + 噪声实时合成 11 种音效——
  拍一拍「啵」+星火高音、被拍提醒 C6-E6 小铃、贴纸「啵」、心情 E5→A5 轻铃、
  送礼 `gift-1..4` 按档位递进（咻+叮 → 琶音 → 琶音+纸屑 → 五音号角+低频膨胀）、
  烟花「咻」+四声「砰」（与礼花弹节奏对齐）、生日会 C-E-G-C 号角+长音垫底。
- 接入现有声音系统：受「设置 → 消息提醒 → 提示音」开关控制；与自定义提示音**共用同一个
  AudioContext**（`messageSounds.ts` 新增 `getSharedAudioContext()` 导出，避免 iOS 并发上限）；
  高频触发节流（贴纸 90ms / 心情与拍一拍 200–250ms）；被拍提醒只在页面可见时响（后台交给系统通知，不叠双声）；
  所有失败路径静默返回 false，回归脚本 0-console-error 不变。
- 触发点：App.tsx（拍成功 / 被拍）、ChatView.tsx（贴纸发送）、MoodPicker.tsx（选心情）、
  GiftEffect.tsx（演出开始，预览同样响）、Fireworks.tsx（音效时间线）、BirthdayCake.tsx（演出开始）。
- 文档：MESSAGE_SOUND_SPEC §9、GIFT_EFFECT_SPEC / POKE_SPEC / FIREWORKS_SPEC / BIRTHDAY_CAKE_SPEC 同步。
- 验证：build + tsc 通过；`test-message-sounds.mjs` **60/60**（隔离跑，含自定义提示音链路）、
  `test-gift-effects.mjs` PASS、`test-birthday-cake.mjs` PASS、`test-fireworks.mjs` PASS、
  `test-stickers.mjs` PASS；`test-poke.mjs` 音效接入后在全新 DB + dist 快照上 **262/262**；
  合成器打桩探针（`dsh-scratchpad/sfx-audit.mjs`）实测：拍一拍 = 3 个振荡器（啵+2 星火）、
  烟花 = +5 振荡器 +8 噪声（咻+4×砰）、关「提示音」开关后 = +0（静音生效）。

## 2026-11-30 晚间发版：今天的互动工具全部更新上线（生产 `mx36j5jq-en2qg2`）

用户诉求：「更新一下刚刚我弄的所有工具」——把今天（11-30）做的全部互动改动一起构建、回归、推到线上。

- **发版范围**：动效语言 2.0（拍一拍 / 气泡装扮材质 + 流光 / 送礼特效 / 烟花 / 生日蛋糕 / 节日飘落 /
  贴纸 / 心情 / 宠物）、11 种实时合成音效、文件传输助手不限大小、同日安全加固与热修——即 18:11 那个
  生产版本之后的所有改动（上一版 `mx33zbll-kb85lw` 之后）。
- **构建**：`node scripts/build.mjs` → `mx36j5jq-en2qg2`；`tsc -p server / app --noEmit` 0 错误；
  `dist/` 中已确认 `sheen-sweep` / `squash-pop` / `gift-4` 等新特效与音效代码进包。
- **回归（本次实跑，独立端口 + 独立库）**：
  - 服务端 `node --test server/test/*.test.ts` **624/624** 通过；
  - `test-poke.mjs`（18877 + 全新库）**262/262** 通过；
  - `test-fireworks.mjs` / `test-stickers.mjs` / `test-birthday-cake.mjs` PASS；
  - `test-gift-effects.mjs` PASS：10/10 件礼物特效 + 17 张截图；
  - `test-message-sounds.mjs` **60/60**（35.5s）；
  - `test-file-transfer-assistant.mjs`（8801 + 全新库）全绿，手机 0 溢出、0 console error。
  - 备注：`test-poke` / `test-file-transfer-assistant` 默认打 8787，第一次和别的用例共用库导致
    「多了拍一拍验证群」「历史文案不是全部等于标准句」两处假失败；换独立库后全部通过。
  - `test-mood.mjs` 停在「林一右侧关系空间面板可见」：该面板当前默认折叠成 58px 侧轨（`probe` 实测
    `panelVisible=true`、`width=58`、`couple-mood=0`），脚本没先展开面板；关系面板正由并行会话重做，
    与本次发版内容无关。
  - `test-large-file-transfer.mjs`（250MB）今天 18:27 已在同一份 `uploads.ts` / `diskSpace.ts`
    （最后改动 18:21）上验过，本次未重跑。
- **发布**：`bash scripts/vps-push.sh` 一次通过——线上 `/api/version` = `mx36j5jq-en2qg2`（与本地构建一致）；
  图标三处内容版本 `1361fbab65`、未版本化图标 `no-cache`；线上 `app.css` 已含新动效 token。
- **公告**：提醒中心自动发布 **v0.9.47**「互动特效全面重做：更好看，也有了自己的声音」（4 条，所有人可见）；
  `features.json` 台账 `nextVersion` → **0.9.48**。

---

## 2026-11-30 特效氛围感与声音加厚（第二轮）

用户反馈：「剩下的动画也设计得优化一些，再加一些氛围感和声音。」

- **氛围层**：送礼浮层新增漂浮光斑（tier1→4 共 9/12/15/18 颗）+ 呼吸光晕 + 暗角；
  烟花新增 12 颗夜空余烬；生日会新增 14 颗绕蛋糕上升的金粉星光。全部纯 CSS、带
  reduced-motion 与 `data-perf="low"` 降级。
- **声音加厚**：`gift-1` 加空气感余韵、`gift-2` 加暖色长音铺底、`gift-3` 加和声垫 + 两颗星屑、
  `gift-4` 加持续四音和声 + 号角回声 + 三连星屑；烟花每次炸开追加低空余震；
  生日会在号角后追加八音音乐盒旋律（很轻，铺在演出前段）。
- 验证：`test-gift-effects.mjs` PASS、`test-birthday-cake.mjs` PASS、`test-fireworks.mjs` PASS；
  实测氛围层：礼物 18 光斑/光晕/暗角、烟花 12 余烬、生日会 14 星光，动画名与时长正确；
  演示 GIF 重新拍摄（shots/fx-demo/*.gif）。

## 2026-11-30 晚间：关系「专属配色」选中后聊天区不变色

用户反馈（附图：家人空间 / 专属配色，当前琥珀）：「这个专属配色失效了。」

- **现象**：面板里点「琥珀 / 青瓷 / 墨蓝」只有色块描边变化；回到聊天区，自己发出的气泡仍是
  系统蓝（浅色 / 手机 native.css）或 iOS 深灰（深色 dark.css），桌面顺手版仍是淡蓝，
  12 套 `data-theme` 配色只影响头部小心形 / 已读 banner 这类小元素，看起来像完全没生效。
- **原因**：关系面板写入的 `--accent` / `--accent-2` 被后面加载的三层收口写死了自己的气泡背景——
  `native.css` 的 `var(--rn-accent)`（全端系统蓝）、`familiar.css` 的 `var(--fam-bubble-out)`
  （≥920 淡蓝）、`dark.css` 的 `#2c2c2e`（深色模式灰），且选择器带 `#root` / `!important`，
  压过 `relationship.css` 的 12 套 `.chat.is-relationship[data-mode][data-theme]`。
- **修复**：`relationship.css` 给关系会话补 `--chat-own-bubble / --chat-own-bubble-ink /
  --chat-own-bubble-border` 三个变量（取当前主题色）；上述三层收口改为优先取该变量，
  普通会话没有变量时仍保持原来的系统蓝 / 淡蓝 / 深灰。聊天头部对象头像描边也改跟当前配色，
  不再在家人 / 兄弟空间里挂情侣玫瑰。桌面主题皮肤（midnight / paper 等）的「情侣气泡 = `--couple-bubble`」
  规则收窄为 `[data-mode="couple"]`，兄弟 / 闺蜜 / 家人 / 自建关系在皮肤主题下也能用专属配色。
- **情侣例外**：同日晚些时候的 `v5.css` 收口层明确保留「情侣的‘我’气泡回系统蓝，玫瑰只做心形 /
  关系 chip」的设计；这条规则已收窄为 `[data-mode="couple"]`，避免把家人 / 兄弟 / 闺蜜一起刷蓝。
  因此情侣模式仍显示系统蓝气泡，专属配色作用在小心形 / 已读 banner / 头像描边等强调位；
  兄弟 / 闺蜜 / 家人 / 自建关系则跟随三套专属配色。
- **验证**：`node scripts/build.mjs` + `tsc -p app / server --noEmit` 通过；真实生产库副本 +
  dist 起独立服务，分别以 390×844 / 1440×900、浅色 / 深色 / 手机 / 桌面截图核对：
  家人模式 sun / celadon / slate 三种配色的 own 气泡背景分别为 `#b45309` / `#0f766e` / `#334155`，
  切换即时生效、刷新后保持；之后用 DOM 属性模拟复核：`data-mode=family + celadon` 时
  `--chat-own-bubble=#0f766e`、`data-mode=couple + ink` 仍是系统蓝。普通会话（陈默）与
  midnight / paper / glass 皮肤下均无回归；普通会话深色气泡仍是 `#2c2c2e`。

---

## 2026-11-30 隐藏互动特效（彩蛋：炸弹 / 屎 / 炸屎 / 彩纸 / 爱心）

用户诉求：参考微信的炸弹、屎、炸屎——特定表情 / 表情包 / 特定的话触发固定特效，并且能互动；
不提示用户、靠自行发现，但效果要明显。

- 新增 `app/src/emojiEffects.ts`（触发规格）、`app/src/components/ComicEffect.tsx`（canvas + CSS 演出）、
  `app/src/comicEffect.css`、五种合成音效（`bomb` / `poop` / `splat` / `hearts` / `confetti`）。
- 触发：💣/💥（炸弹）、💩（掉下来）、💩→💣 45s 内（炸屎）、🎉/🎊（彩纸）、❤️ 系列（爱心）、
  文字口令（炸弹 / 嗅臭 / 想你 / 恭喜…）、内置表情 caption/emoji、自定义表情名字；
  发送与接收两侧都播（接收侧要求正看着该会话、消息 8 秒内、同一条只播一次、1.2s 节流）。
- 效果：冲击波环 + 火星 + 抖屏、屎团掉落压扁、褐色四溅 + 绿烟 + 苍蝇、纸屑爆开、爱心上浮；
  减少动效 / 低性能档降级为静态。
- 验证：build + tsc 通过；实测 6 类文本触发 + 表情包触发 + 对方发来的炸弹互动全部命中；
  `test-fireworks.mjs` / `test-stickers.mjs` PASS，0 console error。
  顺带修了 `test-fireworks.mjs` 的登录选择器漂移（登录页演示卡片不再暴露手机号，改按「林一」匹配）。
- 文档：新增 [EMOJI_EFFECTS_SPEC.md](EMOJI_EFFECTS_SPEC.md)。

## 2026-11-30 晚间：聊天背景选了「夜色」仍是黑的

用户反馈（附图：聊天背景面板，已选「夜色」）：「还有这个，我选择之后，它也生效不了，还是黑色。
你检查一下为什么，看看是因为什么原因导致的，然后改正一下，以此类推。」

- **现象**：面板预览里「夜色 / 雾 / 纸感」都正常，选中后 `.chat` 也确实拿到了
  `data-chatbg="night"`、`--cb-wall-paint` 也有值，但聊天区 computed 背景仍是
  `#0b0b0e`、`background-image: none`；深色下输入区甚至是一整块白色。
- **原因**：`v5.css`（2026-11-30 新收口层，最后加载）为了做「默认主题纯黑 / 纯白」，无条件给
  `.chat` / `.chat-head` / `.composer-wrap` / `.composer` 写了
  `background: #0b0b0e !important; background-image: none !important`（浅色对应 `#fff`）。
  `chatBackground.css` 虽然特异性更高，但没有 `!important`，被这几条直接压掉；
  `familiar.css` 的 `#root .composer { background: var(--fam-surface) !important }` 同理，
  所以壁纸只在预览里生效，聊天区永远是黑 / 白。
- **修复**：所有「默认主题收口」的实色背景都收窄成 `:not([data-chatbg])`——
  只接管「跟随主题」的聊天；用户一旦选了背景（`v5.css` 两段深色 + 两段浅色、`familiar.css`
  的输入框材质）就把 `.chat` 背景 / 头部 / 输入区交还给 `chatBackground.css`。
  默认主题没选背景时仍是原来的纯黑 / 纯白，不受影响。
- **顺带核对（以此类推）**：按人 / 所有聊天 / 自定义图 / 取消还原 / 刷新持久化 /
  切换会话隔离 / 手机 390 / glass / paper / midnight / 浅色 / 深色全部实测；
  气泡材质（`data-bskin`）、关系专属配色（`--chat-own-bubble`）仍正常，没有被 v5 再盖掉。
- **验证**：`scripts/test-chat-background.mjs`（冻结 dist 快照 + 全新库 + 独立端口）
  **117/117 通过**（0 blocker / 0 major / 0 minor）；截图见
  `dsh-scratchpad/chat-background/verify/shots/chatbgfix-*.png`。
  脚本最后一步「气泡材质：白瓷」因该脚本的 fixture 还是旧材质名而失败（本仓库当前材质表里没有
  「白瓷」，与聊天背景无关），聊天背景 12 组用例本身全绿。
- **文档**：`CHAT_BACKGROUND_SPEC.md` §3.4 增补「后加载收口层必须带 `:not([data-chatbg])`」；
  `v5.css` 第 2 节顶部加注释，避免以后新增皮肤层再次把用户背景写死。

## 2026-11-30 「互动」表情栏（多选 / 全选）

- 表情面板新增「互动」分类（替换原「搞怪」）：11 个彩蛋 emoji 集中一栏，支持点选多选、
  「全选 / 取消全选 / 清空」，选中后「发送 N 个」一键作为一条消息发出并触发彩蛋（选 💩+💣 = 炸屎）。
- 其他分类保持「点一下插入输入框」；切换分类自动清空选择。
- 验证：真实 App 实测多选 2 个 → poop-bomb、全选 11 个 → poop-bomb；`test-stickers.mjs` PASS，0 报错。
- 文档：[EMOJI_EFFECTS_SPEC.md](EMOJI_EFFECTS_SPEC.md) 新增「互动」表情栏章节。

## 2026-11-30 声音区分度 + 礼物成就 + 头像礼物徽章

- 特效音效按类型重做音色（boing / bloop / 铃铛 / 竖琴 / 纸炮 / 炸弹哨音 / 噗叽+啾），每种一听就能分辨。
- 礼物成就：服务端新增两个只读聚合接口；客户端送礼物弹窗新增「我的礼物成就」面板（送出/收到各 1/10/50 六档，
  带进度），首次解锁弹轻提示。
- 头像徽章：聊天头部对方头像下方显示「收到最多的礼物 emoji + 次数」，收/发礼物消息后自动刷新。
- 验证：真实 App 实测徽章（🌼2）与成就面板；`test-gift-effects.mjs` PASS；`tsc` app/server 0 错误。
- 匿名送礼 / 手机号搜索陌生送礼：尚未实现（需要新的服务端流程，见对话中的方案）。

## 2026-11-30 送礼特效改到聊天页 + 卡片「✨ 特效」标记

- 用户反馈：特效不要在送礼页面全屏弹，要出现在聊天页面里。
- 真送出的特效改为在聊天面板内播放（absolute inset 0，z-index 26），送出成功自动关闭礼物弹窗；
  预览特效仍全屏（fixed，盖过弹窗）——修复了预览浮层挂在聊天面板里导致手机端「跳过」点不到的回归。
- 聊天里的礼物卡片新增「✨ 特效」标记，点一下可重播该礼物的特效（聊天页内播放）。
- 验证：预览全屏 / 真送与聊天面板完全重合 / 标记重播均实测通过；`test-gift-effects.mjs` PASS。

## 2026-11-30 表情分类排序 + 「不显示该聊天」

- 表情面板：「互动」默认排到「常用」之后；新增「⇅ 排序」模式，用户可用 ‹ › 调整分类顺序，
  顺序按浏览器持久化（`paopao:emoji-category-order`），新分类自动补到末尾。
- 「不显示该聊天」（参考微信）：只从左侧会话列表隐藏，不删好友、不清聊天记录；
  - 桌面 / 通用入口：会话右键菜单 →「不显示该聊天」；
  - 手机：会话行左滑 84px 滑出「不显示」按钮；
  - 隐藏状态按账号存 localStorage（`paopao:hidden-conversations:<userId>`），刷新仍隐藏；
  - 对方发来新消息或从联系人 / 搜索重新打开会话时自动恢复显示。
- 验证：桌面右键隐藏（5→4）/ 刷新仍隐藏 / 新消息自动恢复；手机模拟左滑出现操作并成功隐藏；
  分类排序前移持久化；`test-stickers.mjs` PASS，0 报错；`tsc` 通过。

## 2026-11-30 AI 助手 3D 角色页接入

- 手交包 `assistant-avatar/dist/paopao-avatar`（10 个 CC0 VRM 角色 + three.js 运行时）
  拷入 `app/public/paopao-avatar/`；AI 助手会话聊天头部新增「✨ 3D 角色」按钮 + 浮层面板
  （角色下拉：小骸/阿龙/吐司/猪肉国王/负鼠/雪怪/沙滩王/锥头/蓝精灵/小狐狸，选择记忆在 localStorage）。
- iframe 用 `?embed=1&char=<slug>`；桌面 420px、手机 46vh，自适应不溢出。
- 服务端 `/paopao-avatar/` 单独放宽防嵌套头（SAMEORIGIN / frame-ancestors 'self'），其它页面不变。
- 验证：构建 + app/server tsc 通过；Playwright 实测 iframe 加载、canvas、PAOPAO_AVATAR.current=agnes、
  agnes.vrm 200、无溢出、0 报错；截图 shots/fx-demo/ai-avatar3d.png。
- 注意：静态资源 +57MB，发布包会变大。

## 2026-11-30 特效停留时间加长

- 送礼特效：演出结束后卡片与背景再停留 2.6s（`GIFT_EFFECT_LINGER_MS`），共约 5.1s 后自动退场；减少动效不加停留。
- 彩蛋特效放慢：炸弹 1.9s、屎 2.4s、炸屎 3.2s、爱心 2.7s、彩纸 2.4s，粒子生命同步拉长。
- 修 bug：`ComicEffect` 原先演完不卸载，屎团等元素会一直留在聊天里；现在到时长自动卸载。
- 验证：礼物浮层实测 5308ms 后 detach；炸弹 1903ms；`test-gift-effects.mjs` PASS。

## 2026-11-30 聊天顶栏跟随主题 + 深色壁纸灰带

- **现象**：用户截图（2412×200）里，默认主题 + 深色外观 + 聊天背景图时，顶栏是一条「上白下黑」的灰带，
  白昵称压在浅灰上；同时 8 套主题的顶栏几乎都是同一条半透明栏，看不出主题差异。
- **根因**：`v5.css` 给默认主题顶栏写了 `linear-gradient(180deg, rgba(255,255,255,.8), transparent) !important`。
  无壁纸时被后面的 `:not([data-chatbg])` 纯黑规则压掉；一旦选了聊天背景图，纯黑规则不生效，
  80% 白高光留在深色顶栏上，再叠 backdrop blur 就成灰带。`chatBackground.css` 又把所有主题壁纸顶栏
  统一写成 78% surface，主题自己的颜色 / 实色 / 硬边全部丢失。
- **修复**：
  - 新增 `app/src/chatHeaderTheme.css`（排在 `v5.css` 之后），把顶栏视觉收成 `--ch-*` / `--ch-wall-*`：
    默认安静通栏、毛玻璃 / 樱花桌面「上框浮卡」、纸感信笺双线、极夜星幕、薄荷签名线、日落晚霞线、黑白硬边。
  - 删除 `v5.css` 里默认顶栏的白渐变、纯白 / 纯黑实色、`::after` 流光和 `border-bottom !important`。
  - `chatBackground.css` 壁纸顶栏改为消费 `--ch-wall-*`；`--ch-wall-bg` 在 `.chat` 上声明，
    让深色壁纸覆盖的 `--surface` 先生效（避免浅色栏 + 浅色字）。
  - 深色壁纸下强制顶栏昵称 / 副标题 / 图标用 `--ink`；副标题改为 `ink 42% + muted-2`，浅色主题也 ≥4.5:1。
  - 上框只在 ≥920px 生效，手机 390 回落通栏；会话有礼物徽章时上框多留 6px 底距，不盖第一条消息。
  - 第二轮按用户「正常弄颜色，不用买，不用颜色就可以」收敛：不再给纸感 / 樱花 / 薄荷 / 日落
    铺整块主题色，顶栏用各主题正常底色，只保留浮卡 / 通栏、描边和一条极细签名线；
    所有主题免费，没有购买入口。
- **验证**：`scripts/test-chat-header-themes.mjs` **121/121 通过**（含灰带回归、浅色 + 暮色、8 主题 × 浅/深、
  手机无溢出）；8 主题 × 4 壁纸 60 组像素采样对比度全部 ≥4.5；桌面 1440/1200/1024/920 无横向溢出；
  `tsc -p app/tsconfig.json --noEmit` 0 错误；构建成功。
- **截图**：`shots/chat-header-*.png`（8 主题 / 自定义图 / 暮色 / 手机）、
  `dsh-scratchpad/header-audit/hi/`（2×）、`dsh-scratchpad/header-audit/matrix/`（60 组）。
- **文档**：[CHAT_HEADER_THEME_SPEC.md](CHAT_HEADER_THEME_SPEC.md)、
  [THEMES_SPEC.md](THEMES_SPEC.md) §5.4、[CHAT_BACKGROUND_SPEC.md](CHAT_BACKGROUND_SPEC.md) §3.3/3.5。


## 2026-12-01 生日特效只有发送方能看到

- **现象**：发送「氧惢生日快乐」后，只有自己的界面播放生日会，对方只收到一条普通文字消息。
- **根因**：生日特效只在 `ChatView.send()` 的发送路径里触发；接收方的 `message:new` 事件只更新消息列表，没有识别口令，也没有通知 `ChatView`。
- **修复**：
  - `App.tsx` 的 `message:new` 里识别对方发来的「氧惢生日快乐」，按会话暂存一条「待播放口令」；
  - `ChatView.tsx` 收到与当前会话匹配的待播放口令就开演；会话不匹配时先不打扰，用户点回该会话时补播一次；
  - 同一条消息按 messageId 去重，只播一次；自己发的消息 / 自己的其它设备同步不会重复触发；
  - 顺带修复全屏演出时 3D 桌宠（`#paopao-pet3d`，独立自定义元素）站在蛋糕前面的问题：演出期间 2D / 3D 宠物一起淡出。
- **验证**：`test-birthday-cake.mjs` 用林一 / 苏晚两个浏览器上下文互发，**35/35 断言通过**（接收方即时可见 / 标题一致 / 只播一次 / 在别的会话不打扰 / 点回补播 / 3D 宠物隐藏）；正式 `dist` 构建 + 独立服务实测，0 console error。
- **发布**：线上 `paopao0515.com` 已更新（构建 `mx400gy2-wrio1k`）；发送方和接收方都需要刷新到这一版才会出现。

## 2026-12-01 「爱你」触发大大的爱心特效

用户诉求：「增加每次发送的话里包含“爱你”就触发一个大大的爱心特效的功能」。

- **触发**：`app/src/emojiEffects.ts` 新增 `love` 类型与 `/爱你/` 规则——文本里出现「我爱你」
  「爱你哟」「我也爱你」都算；内置表情 caption / emoji、自定义表情名字带「爱你」也走大爱心。
  其它情话（想你 / 喜欢你 / 么么哒 / 抱抱 / 贴贴）仍是原来的小爱心，互不抢戏。
- **每次发送都放**：`ChatView.triggerComic` 对 `love` 跳过 1.2s 节流，连发「爱你」会以新的 `run`
  重启同一场演出（不会叠成两层），保证「每发一次就有一颗大爱心」；接收方按既有互动规则同步看到。
- **演出**：`ComicEffect` 新增 SVG 大爱心（桌面最大 440px / 手机约 62vmin）+ 心跳三下 +
  两圈粉色冲击波 + 整块聊天区粉色泛光；约 0.45s 后从爱心中心炸出 54 颗小爱心、28 颗金色星屑，
  底部再上浮 12 颗爱心。新增 `love` 合成音效：两下低频心跳 + 上行铃 + 高频星屑。
  减少动态效果时只留静态大爱心 + 柔光，低性能档关闭阴影与柔光。
- **顺带修复**：`ComicEffect` 原先在 `visible` 变 true 之前读取 canvas（拿到 null），
  导致炸弹火星 / 屎滴 / 彩纸 / 小爱心等所有 canvas 粒子其实从未绘制；现在延后一帧取 canvas，
  旧彩蛋的粒子也一起恢复。
- **验证**：`scripts/test-love-effect.mjs` **25/25 通过**（只输入不发送 / 桌面演出尺寸 / canvas 粒子 /
  1.2s 内连发两次 run+1 /「想你了」仍小爱心 / 接收方也能看到 / 手机 390×844 + 减少动效 /
  0 console error）；`node scripts/build.mjs` + app/server `tsc --noEmit` 通过；
  另对 💣 / 💩 / 🎉 / ❤️ 四种旧彩蛋做了粒子回归，均正常绘制、0 报错。截图 `shots/love-effect/`。
- **文档**：[EMOJI_EFFECTS_SPEC.md](EMOJI_EFFECTS_SPEC.md) 新增「『爱你』· 大大的爱心」章节。
