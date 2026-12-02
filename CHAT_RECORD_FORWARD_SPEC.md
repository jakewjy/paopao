# 泡泡 · 转聊天记录（合并转发）

状态：**已实现（2026-11-11 晚）**。用户需求原话：「加一个转聊天记录的功能，可以看到你们两个聊了什么，并且看哪条信息是谁发送的，还要显示时间。」

## 1. 解决什么问题

单条消息转发只能一条一条发，长对话转出去会刷屏，而且对方看不出上下文。这次补上微信的「合并转发聊天记录」：

- 多选一段对话 → **转成一条「聊天记录」卡片**发出去，不再刷屏；
- 点开卡片是一个**只读查看器**：按时间顺序列出每条消息，**每条都标出发送者名字和发送时间**，
  文字 / 图片 / 语音 / 文件 / 表情按各自样式渲染；
- 记录是**转发那一刻的快照**：之后原消息撤回、删除，甚至发送者注销，记录里的内容都不会变；
  图片、语音、文件在转发生成时复制一份媒体，原链接失效也不影响记录。

## 2. 功能

- 聊天页「⋯ → 多选消息」或长按消息「多选」进入多选，底部操作条新增「**转聊天记录**」。
- 点「转聊天记录」→ 选目标会话（单聊 / 群聊，最多 10 个）→ 每个目标会话收到一条「聊天记录」卡片。
- 卡片上直接能看到：标题（`A和B的聊天记录` / `群名的聊天记录`）、前 3 行预览（`发送者：内容`）、
  `共 N 条`、`查看全部`；卡片下方是该记录的发送时间。
- 点卡片打开查看器：按天分组（今天 / 昨天 / X月X日），每条显示**发送者头像 + 名字 + HH:MM 时间**，
  正文按类型渲染；图片可点开大图、文件可下载、语音可播放、表情正常显示。
- 会话列表预览显示 `［聊天记录］标题`；系统通知、引用回复的摘要同样显示 `[聊天记录]`。
- 快照语义与媒体复制：原消息之后被撤回 / 仅自己删除，记录内容不变；记录里的图片/语音/文件是
  转发时复制到目标会话的新媒体，原消息撤回后仍可加载。
- 记录本身不能再转成记录、不能撤回（不是可撤回类型），可以收藏 / 引用 / 仅自己删除。
- 全局搜索不索引记录正文（搜索只查 text / 图片标注等类型）；单聊、群聊、文件传输助手都能转。

## 3. 服务端规则

- 新消息类型 `chat_record`，`content` 是 `ChatRecordContent` JSON：
  `{ title, sourceKind, entries: [{ senderId, senderName, senderAvatarColor, type, content, createdAt, sourceMessageId? }] }`。
- 只有服务端内部 `forwardChatRecord` 能创建这种消息（客户端 HTTP / WS 发消息接口的类型白名单不变，
  防止伪造「某某说过……」的发送者快照）；直接 POST `type: "chat_record"` 会降级成普通文字。
- 创建时校验：源消息必须属于源会话且未撤回、类型可转发（text / image / voice / file / sticker）；
  最多 50 条（`CHAT_RECORD_ENTRIES_MAX`）、目标最多 10 个；不在目标会话 / 被拉黑 403。
- 媒体：每个目标会话单独复制一份媒体（owner = 转发者，conversation = 目标会话），
  `normalizeMessageContent` 会再复核一遍 media 的 owner / conversation。
- 标题与发送者名字用「转发者视角」的展示名：单聊对方优先用转发者设的备注名，群聊用群名 / 成员昵称。
- 接口：`POST /api/conversations/:id/messages/forward-record`
  body `{ messageIds: string[], targetConversationIds: string[] }` → `{ messages: Message[] }`，
  逐条通过 WebSocket 广播，目标会话成员实时看到（含发送者自己的其它设备）。

## 4. 实现位置

| 文件 | 说明 |
|---|---|
| `shared/chatRecords.ts` | 前后端共用的类型、常量、解析与摘要（`parseChatRecordContent` / `chatRecordPreviewLines`） |
| `server/src/db.ts` | `normalizeMessageContent` 的 chat_record 分支、`createMessage` 白名单、`forwardChatRecord`、`replyPreviewOf` |
| `server/src/http.ts` | `POST /api/conversations/:id/messages/forward-record` 路由 + WS 广播 |
| `server/src/types.ts` / `app/src/types.ts` | `MessageType` 增加 `chat_record` |
| `app/src/api.ts` | `forwardChatRecord()` 客户端请求 |
| `app/src/components/ChatView.tsx` | 多选操作条「转聊天记录」、聊天里的记录卡片、查看器接线 |
| `app/src/components/MessageForwardDialog.tsx` | 目标选择器支持 `mode="record"`（标题 / 文案 / 按钮） |
| `app/src/components/ChatRecordModal.tsx` | 只读查看器：按天分组、发送者 / 时间 / 各类型正文、图片打大图、文件下载 |
| `app/src/chatRecord.css` | 卡片 + 查看器样式（语义 token，深浅色 / 毛玻璃 / 手机 bottom sheet） |
| `app/src/components/Sidebar.tsx` / `app/src/notifications.ts` | 会话列表与通知摘要 `［聊天记录］标题` |

## 5. 验收

- 服务端契约测试：`pnpm test`（`server/test/chat-record.test.ts`，7 个用例）覆盖——
  单聊快照内容 / 标题 / 顺序 / 每条发送者与时间、目标成员可读且列表 lastMessage 正确、非成员看不到；
  原消息撤回后记录不变、记录不能撤回、引用摘要为 `[聊天记录]`；
  图片复制媒体（副本可下载、原图撤回后副本仍 200）；群聊标题用群名、条目保留各自发送者；
  空选择 / 已撤回 / 跨会话 / 非成员 / 非目标成员全部拒绝，超过 50 条按上限截断；WS 实时广播；
  客户端不能伪造 `chat_record` 类型。
- 端到端：`scripts/test-chat-record.mjs`（`pnpm test:chat-record`）在独立端口 18981 + 独立库 + 独立静态产物上验收，
  **110 / 110 项检查通过、0 条页面错误**——
  多选 3 条（含图片）→ 转给陈默 → toast / 请求 200 / 卡片标题与预览 / 会话列表预览；
  陈默侧点开查看器看到发送者名字与每条 HH:MM 时间、图片加载成功；苏晚撤回原图后记录仍完整；
  手机 390×844 查看器可滚动、无横向溢出；全程 0 console error / pageerror；截图见
  `shots/chat-record-card.png`、`shots/chat-record-viewer.png`、`shots/chat-record-mobile.png`
  （2026-11-11 18:53 实跑结果：110 项全过，截图均已生成）。

部署：2026-11-11 18:54 通过 `scripts/deploy.sh` 上线（build `mwc04z1m-uh1sp0`），
`features.json` 公告条目 `chat_record_forward` 已由 `sync-features.mjs --auto` 发布为 **v0.9.31**（5 条用户文案）。
线上 8787 / paopao0515.com 实测：多选 → 转给陈默 → 卡片「林一和谦哥的聊天记录」（备注名生效）→
查看器 3 条发送者 + 时间（08:49 / 17:51 / 17:55），0 页面错误。

## 6. 不做什么

- 不做「逐条转发」的替代（原「转发」保留，仍是逐条发）；不做记录编辑 / 二次合并 / 导出文件。
- 不把聊天记录做成可搜索内容（避免把整段对话正文复制进搜索索引；需要搜请直接搜原会话）。
- 不跨会话拼记录（一次只能选当前会话里看的消息），也不支持从收藏夹合并转发。
