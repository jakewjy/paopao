# P1 差距分析：现有「泡泡」代码 vs 《聊天器优化方案（综合版）》

> 对照文档：`聊天器优化方案-综合版.docx`（2026-11-10）
> 对照代码：`app/`（前端，约 1.9 万行）+ `server/`（Node + node:sqlite，约 1.9 万行）
> 更新日期：2026-11-11

## 结论

- **P0 基本齐了。** `client_msg_id` 幂等、会话内 `seq`、`last_read_seq` 已读、断线 `after_seq` 补拉、失败重试、拉黑举报、免打扰、多端同步都已实现，并且有 `MESSAGE_RELIABILITY_SPEC.md` / `CHAT_HISTORY_SPEC.md` 等文档。
- **P1 原先是空的。** 引用回复、Reaction、编辑、定时发送、群投票、搜索、多选/转发/收藏、多标签页去重、草稿保存全部缺失。
- 本文件逐条记录差距，以及本轮补齐后的落点。

## 逐条对照

| # | P1 功能 | 原状态 | 说明 | 本轮落点 |
|---|---|---|---|---|
| 1 | 引用回复 / 内联回复 | ❌ 未做 | 消息表无 `reply_to_id`，前后端都没有引用概念 | `messages.reply_to_id` + `reply_snapshot`；`Message.replyTo`；气泡上方引用条 + 输入框引用预览 |
| 2 | 表情回应 Reaction | ❌ 未做 | 无表、无接口、无 UI | `message_reactions` 表；`Message.reactions`；气泡下聚合胶囊，可点选/取消 |
| 3 | 消息撤回（时限内） | ✅ 已做 | `MESSAGE_RECALL_WINDOW_MS` 5 分钟，媒体文件一并删除 | 复用，不改 |
| 4 | 消息编辑 + 「已编辑」+ 历史 | ❌ 未做 | 无 `edited_at`，无历史表 | `messages.edited_at` / `edit_count` + `message_edits` 表；编辑入口 + 历史弹层 |
| 5 | 定时发送 | ❌ 未做 | — | `scheduled_messages` 表 + 服务端 15s 轮询 + 输入框上方待发送条 |
| 6 | 语音转文字 | ✅ 已做 | `ASR_SPEC.md`，macOS 原生识别 + 云端兜底 | 复用，不改 |
| 7 | 群公告、群权限、管理员、@全体 | ⚠️ 部分 | 有 `conversation_members.role`、群主改群名/加人/移人；**没有**群公告、@全体 | 见「未纳入本轮」 |
| 8 | 群投票 | ❌ 未做 | — | `polls` + `poll_votes` 表；`type=poll` 消息 + 投票卡片 |
| 9 | 消息搜索 | ❌ 未做 | 无全文检索接口 | `GET /api/search/messages`；搜索面板 + 跳转定位（✅ 2026-11-11 已落地：后端接口 + 主页搜索面板 + 跨会话定位高亮，见 [SEARCH_SPEC.md](SEARCH_SPEC.md)） |
| 10 | 草稿保存 | ⚠️ 部分 | 草稿只在 `ChatView` 的 state 里，切会话即丢 | 按会话存 localStorage，会话列表显示「[草稿]」 |
| 11 | 多选、转发、收藏、删除（仅自己/双方） | ⚠️ 部分 | 只有撤回（=双方撤回）；无多选、转发、收藏、仅自己删除 | 多选工具栏 + `POST /api/messages/forward` + `message_favorites` + `message_deletions` |
| 12 | 输入状态（节流、可关闭） | ✅ 已做 | 1.4s 节流，`typing` 事件 | 复用，不改 |
| 13 | 限时位置共享 | ❌ 未做 | 只有「附近的人」，不是会话内位置共享 | 见「未纳入本轮」 |
| 14 | 登录设备管理、异地提醒 | ❌ 未做 | 无 `devices` 表；设置页只有「本机设备信息」展示 | 见「未纳入本轮」 |

## P0 交叉核对（来自方案第二/三章）

| 方案要求 | 现状 |
|---|---|
| `client_msg_id` 幂等 | ✅ `messages(sender_id, client_msg_id)` 唯一索引 |
| 会话内 `seq` | ✅ `UNIQUE(conversation_id, seq)`，事务内 `MAX(seq)+1` |
| 已读用 `last_read_seq` | ✅ 不逐条回执 |
| 断线按 `last_seq` 补拉 | ✅ `GET /api/conversations/:id/messages?after_seq=` |
| 失败重试 / 队列 / 超时 | ✅ 10s ack 超时，WS 断线队列，失败可重试或删除 |
| 多标签页 BroadcastChannel | ❌ 原缺 → 本轮补（选主标签页 + 已读/事件同步） |
| 通知权限被拒降级 | ✅ 页面内未读 + 标题闪烁 |
| XSS / 鉴权 | ✅ 纯文本渲染，REST 与 WS 都校验 token |
| IndexedDB 缓存上限 | ❌ 原缺（用 `.data` 服务端分页，前端不缓存） |

## 本轮实现（按依赖顺序）

1. 数据模型：7 张新表 + `messages` 4 个新列，全部走 `ensureColumn` 幂等迁移，老库直接可用。
2. 读取聚合：`hydrateMessages()` 一次性把 `replyTo` / `reactions` / `editedAt` / `poll` / 仅自己删除过滤挂到消息上，避免 N+1。
3. 变更接口：Reaction、编辑、引用、仅自己删除、收藏、转发、投票、定时、搜索。
4. 实时事件：`message:updated`、`message:reaction`、`poll:updated`、`message:scheduled`。
5. 前端：消息操作菜单扩展、引用条、Reaction 胶囊、投票卡片、搜索面板、多选工具栏、定时条、草稿持久化、`multitab.ts`。

## 未纳入本轮（明确不做，避免假交付）

- **群公告 / 群管理员 / @全体**：需要新增群级公告表 + 权限矩阵 + @ 解析与提醒，工作量与「消息编辑」同量级，但收益偏运营。建议下一轮做。
- **限时位置共享**：需要位置消息类型 + 过期清理 + 地图组件；现有 `geolocation.ts` 只服务「附近的人」。
- **登录设备管理 / 异地提醒**：需要 `devices` 表 + 设备指纹 + 推送 token，与即将接入的 APNs 一起做更划算。
- **IndexedDB 离线缓存**：方案自己也在 P2 里，且当前服务端分页 + WS 补拉已满足「刷新不丢」。

以上四项在上面表格里已标为「见未纳入本轮」，不冒充已完成。
