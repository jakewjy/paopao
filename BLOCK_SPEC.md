# 单向拉黑（微信式）· 规格与实现契约

状态：**已实现（2026-11-12）**。拉黑从「双方都不能发消息、会话从双方列表消失」改成微信式单向：
**拉黑者仍可以给对方发消息（对方能收到），被拉黑者不能给拉黑者发消息**（HTTP 直连 403
「对方已将你拉黑，消息无法发送」）。双方会话都保留在会话列表，都能查看和搜索历史；拉黑方聊天页显示
「你已将对方拉黑：你仍可以发送消息，对方无法回复你」+「解除拉黑」，被拉黑方显示
「你已被对方拉黑，你不能再发信息」横幅；**被拉黑方输入框不锁定**——可以输入、点发送，消息在本地变成
一条失败气泡（红色叉号 +「你已被对方拉黑，你不能再发信息。」），不会真正发出、也不会投递对方
（见 §5.2）。朋友圈 / 附近的人 / 打招呼 / 关系绑定**仍然是双向屏蔽**；拉黑依旧自动解除与该人的所有
关系模式绑定（解除拉黑后关系需要重新绑定）；AI 会话、群聊、举报、已读、免打扰等行为不变。

代码位置：服务端 `server/src/db.ts`（`hasBlocked` 单向判定、消息/转发/回应/编辑/会话列表/搜索/读取校验）、
`server/src/http.ts`（发起会话与黑名单接口、`conversation:updated` 广播）、
`server/src/realtime.ts`（typing 过滤、1:1 通话邀请）、`server/src/types.ts`（`ConversationSummary` 新字段）；
客户端 `app/src/types.ts`（`Message.failedReason`）、`app/src/App.tsx`（拉黑 / 解除拉黑、被拉黑方发送
本地拦截为失败消息、确认文案、toast）、`app/src/components/ChatView.tsx`（双向横幅、失败气泡红叉、菜单切换）、
`app/src/components/SettingsModal.tsx`（黑名单文案与解除）、`app/src/block.css`（横幅与发送失败提示样式）、
`app/src/main.tsx`（引入新样式）。
测试：`server/test/blocks.test.ts`（新增）、`server/test/api.test.ts`、`server/test/message-search.test.ts`、
`scripts/test-block.mjs`（Playwright UI 回归，详见 [§6](#6-测试与验收)）。

相关：[SEARCH_SPEC.md](SEARCH_SPEC.md)（搜索不再受拉黑影响）、[MOMENTS_SPEC.md](MOMENTS_SPEC.md)（朋友圈仍双向屏蔽）、
[NEARBY_SPEC.md](NEARBY_SPEC.md)（附近的人 / 打招呼仍双向隐藏）、[RELATIONSHIP_MODES_SPEC.md](RELATIONSHIP_MODES_SPEC.md)
（拉黑自动解除关系绑定）、[AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md)（拉黑 AI 后会话隐藏、入口消失）。

## 1. 目标与一句话结论

旧语义是**双向拉黑**：`blocks` 表虽然按方向存行，但所有判定都走 `isBlockedBetween`（任一方向即成立）——
A 拉黑 B 后双方互发消息都 403、双方聊天记录都读不到、搜索都搜不到、A 的会话列表直接过滤掉这段会话。

新语义是**微信式单向拉黑**：

| 谁 | 能否发消息 | 能否读 / 搜历史 | 会话在列表 | 聊天页 |
|---|---|---|---|---|
| 拉黑者 A（我拉黑了对方） | ✅ 可以发，对方能收到 | ✅ 可以 | ✅ 保留 | 横幅「你已将对方拉黑：你仍可以发送消息，对方无法回复你」+「解除拉黑」 |
| 被拉黑者 B（对方拉黑了我） | ❌ 不能发给对方（HTTP 直连 403 兜底；客户端点发送 → 本地失败气泡，不请求、不投递） | ✅ 可以 | ✅ 保留 | 横幅「你已被对方拉黑，你不能再发信息」；输入框不锁定，点发送后出现失败气泡 + 红色叉号 +「你已被对方拉黑，你不能再发信息。」 |

换一句话：**拉黑是「我不想收你的消息」，不是「我们互相消失」**。拉黑仍保留隐私类的双向隔离效果
（朋友圈、附近的人、打招呼、关系绑定），但不再删会话、不再锁历史、不再禁止拉黑者主动说话。

### 1.1 改动前 vs 改动后

| 场景 | 旧（双向） | 新（单向） |
|---|---|---|
| A 拉黑 B 后 A 发消息 | 403 | 200，B 能收到 |
| A 拉黑 B 后 B 发消息 | 403 | HTTP 直连 403「对方已将你拉黑，消息无法发送」；客户端本地拦截成失败气泡（红叉 + 提示），消息不投递 |
| 双方读历史 `GET messages` | 403 | 双方都 200 |
| 双方全局搜索聊天记录 | 都搜不到这段单聊 | 双方都还能搜到 |
| A 的会话列表 | 这段会话被过滤掉 | 保留（`blockedByMe: true`） |
| B 的会话列表 | 保留 | 保留（`blockedByPeer: true`） |
| 朋友圈 / 附近 / 打招呼 / 关系 | 双向屏蔽 | **不变**，仍双向屏蔽 |
| 关系模式绑定 | 拉黑自动解除 | **不变**，拉黑自动解除，解黑后需重新绑定 |

## 2. 方向定义

服务端 `blocks` 表按方向一行：`(user_id, blocked_id, created_at)`。在此基础上定义两个方向：

| 概念 | 判定 | 含义 | 典型用途 |
|---|---|---|---|
| `blockedByMe` | `blocks` 存在 `(user_id = 我, blocked_id = 对方)` | 我把对方拉黑 | 拉黑者仍可发消息；UI 显示「你已将对方拉黑」+ 解除入口 |
| `blockedByPeer` | `blocks` 存在 `(user_id = 对方, blocked_id = 我)` | 对方把我拉黑 | 我不能给对方发消息 / 转发 / 回应 / 编辑 / 呼叫；UI 显示「你已被对方拉黑，你不能再发信息」横幅，文本发送在客户端本地拦成失败气泡 |

服务端保留两个判定函数，职责分开：

- `hasBlocked(db, userId, targetId): boolean` —— **单向**，只判断 `(userId → targetId)`。用于所有
  「当前用户能否把内容发给对方」的写入路径（发消息、转发、回应、编辑、发起通话、发起会话）。
- `isBlockedBetween(db, a, b): boolean` —— **双向**（`a→b` 或 `b→a` 任一成立），保持原实现不动。
  用于所有隐私类场景：朋友圈、公开广场、附近的人、打招呼、关系绑定、媒体可见性、AI 引擎判定。

> 注意：`blockedByMe` / `blockedByPeer` 只在 direct（单聊）会话 summary 上出现；群聊与文件传输助手不带。

## 3. 消息与媒体矩阵

下表中 A = 拉黑方（`blockedByMe`），B = 被拉黑方（`blockedByPeer`）。两人之间是单聊。

| 能力 | A（拉黑者） | B（被拉黑者） | 错误文案 / 说明 |
|---|---|---|---|
| 发文本消息（服务端 `createMessage`） | ✅ 200 | ❌ 403 | `对方已将你拉黑，消息无法发送`（**服务端兜底**：HTTP / WS 直连、旧客户端、绕过前端时仍拒绝） |
| 发文本消息（客户端 UI） | ✅ 正常发送 | ❌ 本地拦截 | **不请求服务端、不投递对方**；聊天里出现 `failedReason: "blocked"` 的本地失败消息：气泡 + `[data-testid="message-blocked-error"]`（`.message-blocked-x` 红底白叉 +「你已被对方拉黑，你不能再发信息。」），失败操作只有「删除」没有「重试」；刷新后本地失败消息消失 |
| 发媒体 / 表情等非文本消息（客户端 UI） | ✅ 正常发送 | ❌ 入口禁用 | 图片 / 语音 / 文件 / 表情 / 语音输入的按钮 disabled；拖拽 / 文件 / 语音录制入口 guard 并 toast「你已被对方拉黑，你不能再发信息」；不会产生半截上传 |
| 转发消息到该单聊 | ✅ 200 | ❌ 403 | `对方已将你拉黑，无法转发给 TA` |
| 转发聊天记录到该单聊 | ✅ 200 | ❌ 403 | `对方已将你拉黑，无法转发给 TA` |
| 表情回应（添加 / 取消，`loadReactionTarget`） | ✅ | ❌ 403 | `对方已将你拉黑，无法回应消息` |
| 编辑自己的历史消息 | ✅ | ❌ 403 | `对方已将你拉黑，无法编辑消息` |
| 撤回自己的消息 | ✅ | ✅ | 不拦：撤回是「收回自己发的东西」，不产生新内容 |
| typing 输入状态 | ✅ 推给 B | ❌ 不推给 A | 服务端广播前过滤掉「被拉黑者」的 typing；拉黑者的 typing 照常 |
| 1:1 语音 / 视频通话邀请 | ✅ 正常响铃 | ❌ 拒绝 | WS `call:invite` 返回错误 `对方已将你拉黑，无法发起通话` |
| 群聊消息 | ✅ | ✅ | 不受影响：同一群里双方都能正常发 / 读 / 收实时消息 |
| 读历史 `GET /api/conversations/:id/messages` | ✅ 200 | ✅ 200 | `assertConversationReadable` 不再做拉黑校验 |
| 取该会话媒体（图片 / 语音 / 文件） | ✅ | ✅ | 读取权限与历史一致；媒体仍按「会话成员」鉴权 |
| 全局搜索聊天记录 | ✅ 命中 | ✅ 命中 | `searchMessages` 不再按拉黑过滤（读取权限即搜索权限） |
| 会话列表 / bootstrap | ✅ 保留，`blockedByMe: true` | ✅ 保留，`blockedByPeer: true` | 不再过滤该会话 |
| 按手机号发起会话 `POST /api/conversations` | ✅ 200 | ❌ 403 | `对方已将你拉黑，无法发起聊天` |
| 拉黑 / 解除拉黑接口 | ✅ 各自独立 | ✅ 各自独立 | 见 §4 |
| 朋友圈 / 公开广场（动态、媒体、点赞、评论、实时推送） | ❌ 双向屏蔽 | ❌ 双向屏蔽 | 继续用 `isBlockedBetween`，不变 |
| 附近的人 / 打招呼 | ❌ 双向隐藏 | ❌ 双向隐藏 | 继续用 `isBlockedBetween`，不变 |
| 关系模式绑定 | 拉黑时自动解除与该人的全部关系 | 同左 | 解黑后需重新绑定；不变 |
| 已读回执 / 未读数 / 免打扰 / 置顶 / 清空记录 / 收藏 | 不变 | 不变 | 只影响「能不能发」，不影响会话读状态 |
| 举报 | ✅ | ✅ | 不变 |
| 拉黑 AI 账号 | AI 会话从列表隐藏、AI 入口消失 | — | 保持旧行为：AI 是系统账号，不参与单向语义；引擎侧仍用 `isBlockedBetween` 判定不再回复 |

## 4. 接口契约

### 4.1 `ConversationSummary` 新增字段

`GET /api/bootstrap`、`GET /api/conversations` 等返回 direct summary 的接口新增两个**可选**字段，
仅当值为 `true` 时出现（`false` / 无关时不带）；group 与 assistant 会话不带这两个字段。

| 字段 | 类型 | 出现条件 |
|---|---|---|
| `blockedByMe` | `boolean`（可选） | 我拉黑了对方 |
| `blockedByPeer` | `boolean`（可选） | 对方拉黑了我 |

```json
{
  "conversation": {
    "id": "conv_xxx",
    "kind": "direct",
    "blockedByMe": true,
    "peer": { "id": "u_xxx", "name": "陈默" }
  }
}
```

服务端 `server/src/types.ts` 的 `ConversationSummary` 加两个带中文注释的可选 boolean；客户端
`app/src/types.ts` 的 `Conversation` 同步。客户端只用这两个字段渲染横幅 / 发送拦截 / 菜单，不自己查黑名单。

### 4.2 黑名单接口（路径与鉴权不变）

| 方法 | 路径 | 请求体 | 成功响应 | 失败 |
|---|---|---|---|---|
| `GET` | `/api/blocks` | — | `{ users: User[] }` 我的黑名单（只有本人可见） | 未登录 401 |
| `POST` | `/api/blocks` | `{ userId }` | `{ ok: true }` | 400「不能屏蔽自己」/ 404「用户不存在」 |
| `DELETE` | `/api/blocks/:id` | — | `{ ok: true }` | 404「没有拉黑这个用户」 |

- `POST /api/blocks`：成功后**自动解除与该人的所有关系模式绑定**（逐条广播 `couple:updated` + 系统消息，
  既有行为不变），并向**双方**广播 `conversation:updated`（`[userId, targetId]`），让两边聊天页 /
  会话列表立即刷新横幅、发送拦截状态与字段。
- `DELETE /api/blocks/:id`：成功后向**双方**广播 `conversation:updated`（`[userId, blockedId]`），
  B 的发送不再被本地拦截（横幅消失）≤2s 内生效。
- 黑名单列表顺序按拉黑时间倒序（既有实现）。

### 4.3 发起会话

`POST /api/conversations`（按手机号建 / 取单聊）：

- 只有「**对方拉黑了我**」才 403：`对方已将你拉黑，无法发起聊天`；
- 「我拉黑了对方」允许：200 返回会话 summary（`blockedByMe: true`），可以直接开始聊天。

### 4.4 写入路径错误文案汇总

| 场景 | HTTP / WS | 状态 | 文案 |
|---|---|---|---|
| 发消息 | HTTP `POST /api/conversations/:id/messages` | 403 | `对方已将你拉黑，消息无法发送` |
| 转发消息 | HTTP 转发接口 | 403 | `对方已将你拉黑，无法转发给 TA` |
| 转发聊天记录 | HTTP `POST /api/chat-records` / 转发接口 | 403 | `对方已将你拉黑，无法转发给 TA` |
| 表情回应 | HTTP reaction 接口 | 403 | `对方已将你拉黑，无法回应消息` |
| 编辑消息 | HTTP 编辑接口 | 403 | `对方已将你拉黑，无法编辑消息` |
| 发起会话 | HTTP `POST /api/conversations` | 403 | `对方已将你拉黑，无法发起聊天` |
| 1:1 通话邀请 | WS `call:invite` 的 `call:error` | error | `对方已将你拉黑，无法发起通话` |
| typing | WS `typing` | — | 静默丢弃（不给发送方报错，符合微信「输入状态不保证送达」） |

### 4.5 实时事件

| 事件 | 触发 | 接收方 |
|---|---|---|
| `conversation:updated` | `POST /api/blocks` / `DELETE /api/blocks/:id` | 拉黑操作的**双方**所有在线设备 |
| `couple:updated` + 系统消息 | 拉黑自动解除关系绑定（既有行为） | 关系双方 |
| `typing` | 用户输入状态 | 会话成员，**但过滤掉「拉黑发送者」的人**：被拉黑者的 typing 不推给拉黑者；拉黑者的 typing 照常推给被拉黑者 |
| `call:error` | 被拉黑者 `call:invite` 拉黑者 | 呼叫方 |

## 5. 客户端 UI

### 5.1 聊天页横幅（`app/src/components/ChatView.tsx`）

横幅插在聊天页 header 下方、AI 提示条之前；group / assistant / AI 会话不显示横幅，不误伤。

| 身份 | `data-testid` | 文案 | 交互 |
|---|---|---|---|
| 拉黑方 A `blockedByMe` | `blocked-by-me-banner` | 你已将对方拉黑：你仍可以发送消息，对方无法回复你 | 右侧「解除拉黑」按钮 `data-testid="chat-unblock"`，点击解除 |
| 被拉黑方 B `blockedByPeer` | `blocked-by-peer-banner` | 你已被对方拉黑，你不能再发信息 | 无按钮；输入框不锁定，点发送后出现本地失败气泡（见 §5.2） |

样式在新增的 `app/src/block.css`：flex 布局、11.5–12px 字号、主题语义 token（深浅色 / 毛玻璃可读）、
解除按钮 `flex-shrink: 0`、文字可换行；手机 390 宽不横向溢出。在 `app/src/main.tsx` 里于 `aiUser.css`
之后 `import`。

### 5.2 被拉黑方输入与发送尝试（本地失败气泡）

`blockedByPeer` 时输入区**不再锁定**（没有 `peer-blocked` / `peer-blocked-input-locked`）：

- `textarea` 可输入，placeholder 恢复普通文案（`说点什么…` 等）；发送按钮只按正常逻辑
  （空文字 / 上传中 / 录音中 / AI 额度用尽时 disabled）；
- 文本发送（点发送按钮 / Enter）→ `App.sendTextMessage` 在构造 optimistic 之前判断该会话
  `kind === "direct" && blockedByPeer === true`，插入一条**本地失败消息**：
  - `id = tmp-${clientMsgId}`、`pending: false`、`failed: true`、`failedReason: "blocked"`，
    同时更新该会话的 `lastMessage` 与排序；
  - **不请求服务端、不投递对方**：避免无效请求；媒体也来不及先上传一半；
  - 聊天页渲染失败气泡（`.message-bubble.failed`）+ 下方
    `[data-testid="message-blocked-error"]`：`.message-blocked-x` 圆形红底白叉（`Icon close`）
    + 文案「你已被对方拉黑，你不能再发信息。」；
  - 失败操作区 `[data-testid="message-failed-actions"]` 只渲染「删除」
    `[data-testid="message-discard"]`，**不渲染「重试」**；
  - 点「删除」移除这条本地失败消息，输入框仍可继续输入；
  - 刷新页面后本地失败消息消失（没有入库）、横幅仍在；
- `retryMessage` 对 `failedReason === "blocked"`（或会话当前 `blockedByPeer`）直接 return，不重发；
- 非文本入口保持禁用：表情 / 表情包 / 附件 / 图片 / 语音 / 语音输入 / AI 帮写按钮 `disabled`；
  拖拽 / 文件 / 语音录制入口 guard 用 toast「你已被对方拉黑，你不能再发信息」；
- 服务端 403 仍是兜底（绕过前端 / 旧客户端直连），见 §3；
- 拉黑方 A 的输入区完全可用；群聊 / AI 会话不受影响。

**设计理由**：纯锁定输入框会让用户「不知道为什么发不出去」；现在保留输入与草稿，点发送时给明确反馈
（红叉 + 原因），更接近微信的「发送失败」心智，也避免了一次误以为没点上的困惑。同时因为必定失败，
消息只在本地产生失败态、不发给服务端——既省无效请求，也不会在服务端留下永远发不出去的垃圾消息。

### 5.3 聊天页「⋯」菜单

| 会话状态 | 菜单项 | 动作 |
|---|---|---|
| 普通单聊，未拉黑 | 加入黑名单（`data-testid="menu-block"`） | `onBlock`：确认后拉黑 |
| 普通单聊，我拉黑了对方 | 解除黑名单（`data-testid="menu-block"`） | `onUnblock`：直接解除 |
| AI 会话 | 加入黑名单（保持旧体验） | 拉黑后会话消失 |

### 5.4 确认框与提示

拉黑确认框（`window.confirm`，文案由 App 统一）：

```text
将 ${name} 加入黑名单？

拉黑后：
· 你仍然可以给对方发消息，对方能收到；
· 对方无法给你发消息；
· 如果你们绑定了关系，会自动解除（解除拉黑后在「设置 → 黑名单」恢复，但关系需要重新绑定）。
```

- 拉黑成功 toast：`已加入黑名单：你仍可以给对方发消息，对方无法回复`；
- 解除拉黑成功 toast：`已解除对 ${name} 的拉黑`；
- 被拉黑方的发送尝试：横幅 / 非文本入口 toast 为「你已被对方拉黑，你不能再发信息」（不带句号），
  失败气泡里的提示为「你已被对方拉黑，你不能再发信息。」（带句号），三处文案同源；
- **拉黑成功后会话保留在列表、聊天页保持打开**（不再 `setConversations(filter)`、不再清空 `activeId`），
  由 `refreshBootstrap()` 拿回带 `blockedByMe` 的 summary 直接渲染横幅；
- AI 会话例外：拉黑后保持旧体验（刷新后会话消失则关闭聊天页）。

### 5.5 设置 → 隐私与安全 → 黑名单（`SettingsModal.tsx`）

| 位置 | 文案 |
|---|---|
| 黑名单行（有拉黑） | `已拉黑 ${n} 人 · 你仍可给对方发消息，对方无法给你发消息` |
| 黑名单行（空） | `没有拉黑任何人`（不变） |
| 管理列表每项小字 | `已拉黑 · 对方无法给你发消息` |
| 底部说明 | `解除拉黑后，对方可以重新给你发消息；被拉黑时自动解除的关系绑定不会恢复，需要重新绑定。` |
| 解除按钮 | `解除`（`data-testid="unblock-user"`），成功后 toast `已解除对 ${name} 的拉黑` |

解除成功后调用新 prop `onBlockedChanged()` → 外层 `refreshBootstrap()`，聊天页横幅 / 锁定即时更新
（配合服务端 `conversation:updated` 双方广播）。

## 6. 测试与验收

### 6.1 服务端新增 `server/test/blocks.test.ts`

独立临时 SQLite + `createApp` + 真实 HTTP / WebSocket（参考 `server/test/chat-record.test.ts` 的 setup 写法），**10 个用例**：

1. **单向发送**：A 拉黑 B 后 A→B 200 且 B 能读到；B→A 403 且错误含「拉黑」；解除后 B→A 200；
2. **会话列表 / 字段**：双方 bootstrap 都保留该会话，A summary `blockedByMe=true`、B `blockedByPeer=true`，
   A 的会话列表不消失；
3. **读取与搜索**：拉黑后双方 `GET messages` 200，双方全局搜索仍命中；
4. **双向都拉黑**：两边互发都 403，summary 同时带两个方向字段；
5. **转发 / 聊天记录**：A→B 允许、B→A 403（两者文案区分）；
6. **表情回应 + 编辑**：B 回应 / 编辑 403，A 照常；
7. **typing 方向**（WS）：B typing A 收不到；A typing B 收到；
8. **1:1 通话**：B `call:invite` A 收到 403；A `call:invite` B 收到 `call:ringing`；
9. **群聊不受影响**：A、B 在同一群都能发消息，群 summary 不带方向字段；
10. **实时**：拉黑 / 解黑各触发双方 `conversation:updated`（WS 断言）。

### 6.2 更新既有测试

| 文件 | 更新 |
|---|---|
| `server/test/api.test.ts` | “blocking is one-way: blocker can send, blocked cannot, both keep the conversation”：拉黑方 send 200、被拉黑方 send 403 且含「拉黑」；双方 bootstrap 都有会话 + 字段正确；被拉黑方 `GET messages` 200；A `POST /api/conversations` 200、被拉黑方 403；DELETE 后双向恢复 |
| `server/test/message-search.test.ts` | 「拉黑后双方都搜不到」改为「单向拉黑后双方仍都能搜到这段单聊的消息（读取权限即搜索权限）」，标题与断言同步 |

> 2026-11-12 交互更新后，服务端 403 语义没有变（仍是兜底），所以本轮只改客户端交互与 E2E；
> 服务端测试文件无需调整，客户端「输入 → 本地失败气泡 → 不投递」由 `scripts/test-block.mjs` 覆盖（§6.4）。

### 6.3 全量回归

```bash
export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PWD/node_modules/.bin:$PATH"
node --test server/test/*.test.ts
```

要求：0 fail。**实测：372 / 372 通过（0 fail）**，含新增 `blocks.test.ts` 10 项；受影响的旧测试才允许改断言。

### 6.4 Playwright UI 回归 `scripts/test-block.mjs`

写法参考 `scripts/test-clear-history.mjs`：自带服务生命周期（独立端口 **18981** / 独立库
`.data/block-e2e.db` / 独立静态产物 `.cache/block-e2e-dist` / 跑完 SIGTERM），可重复运行，不碰 8787/8788
与 `.data/paopao.db`；`BLOCK_E2E_REBUILD=1` 时重新构建；`PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"`。

```bash
# 首次 / 改过源码：重新构建独立静态产物
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" BLOCK_E2E_REBUILD=1 node scripts/test-block.mjs
# 复用已有独立构建（可重复运行）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-block.mjs
```

**实跑结果（2026-11-12 交互更新后本机复跑，`BLOCK_E2E_REBUILD=1` 连跑 2 次一致）**：

- **107 / 107 项检查 PASS，0 fail，exit 0**；**0 条 pageerror / 0 条 console error**
  （白名单：favicon 404、WebSocket 断开 / 重连噪声；两次均未触发）。
- 环境：独立端口 **18981** + 独立库 `.data/block-e2e.db` + 独立静态产物 `.cache/block-e2e-dist`，
  日志 `.cache/block-e2e-logs/`；跑完 SIGTERM 关服，不碰 8787/8788 与 `.data/paopao.db`。
- 截图：`shots/block-desktop-a-banner.png`、`shots/block-desktop-b-failed.png`、
  `shots/block-unblocked.png`、`shots/block-mobile.png`。
- 构建备注：本轮构建一次成功；此前 T4 交付时曾因工作区其它并行会话的 miniapps 新组件（WordSearch /
  Hangman / Unblock / Match3 / Suika / Bingo 等）尚未落盘而短暂失败约 4 分钟，落盘后构建成功，
  与本功能无关，未改他人文件。

覆盖：

1. 林一（13800000001）打开与陈默（13800000003）的会话 →「⋯」菜单「加入黑名单」→ 接住 `window.confirm`
   并断言确认文案含「你仍然可以给对方发消息」「对方无法给你发消息」；
2. 拉黑后：会话仍在列表、聊天页保持打开；出现 `blocked-by-me-banner`（含「你仍可以发送消息」）与
   `chat-unblock`；发送一条唯一文本成功；API 级 bootstrap `blockedByMe === true`；
3. 第二个 browser context 登录陈默：会话存在且 `blockedByPeer === true`；`blocked-by-peer-banner`
   文案精确「你已被对方拉黑，你不能再发信息」；收到林一刚发的消息；输入框**可输入**、placeholder 恢复
   普通文案、表情入口仍 disabled；输入唯一文本点发送 → 本地失败气泡（`.message-bubble.failed` +
   `[data-testid="message-blocked-error"]` 红底圆形叉号 +「你已被对方拉黑，你不能再发信息。」）、只有
   「删除」没有「重试」、输入框清空；**未投递**（A 的 GET messages 里没有、A 页面也收不到）；
   点删除后失败消息/红叉消失、输入框可继续输入；刷新后本地失败消息消失、横幅仍在；
4. 林一点「解除拉黑」：A 横幅消失；B ≤2s 内横幅消失、不再出现本地失败提示；B 发消息成功、A 收到；
5. 设置 → 隐私与安全 → 黑名单：行文案含「已拉黑 1 人」「对方无法给你发消息」，管理列表有「解除」，
   解除后 toast「已解除对 陈默 的拉黑」；
6. 手机 390×844：横幅不溢出、输入框可输入、发送后红叉提示可见且不横向溢出；
7. 全程 0 pageerror / console error（favicon / WebSocket 重连等既有噪声在脚本里显式白名单）。

脚本末页打印 PASS / FAIL 汇总（`✔ 全部通过：107 项检查，截图 5 张，页面错误 0 条`），失败时 exit 1；
截图至少上面 4 张，全部落在 `shots/`。

### 6.5 构建与类型检查

```bash
node scripts/build.mjs
tsc -p app/tsconfig.json --noEmit
tsc -p server/tsconfig.json --noEmit
```

要求：构建成功；类型检查 0 错误（本功能改动不新增任何错误；`App.tsx` 的 `AiPet` 历史错误为基线已知问题）。

### 6.6 验证记录（2026-11-12 本机复跑，含被拉黑方失败气泡交互更新）

| 项 | 结果 |
|---|---|
| `node --test server/test/blocks.test.ts` | ✅ **10 / 10** |
| `node --test server/test/message-search.test.ts` | ✅ **26 / 26**（含改为「拉黑后双方仍可搜」的隐私用例） |
| `node --test server/test/*.test.ts` | ✅ **372 / 372 通过，0 fail**（基线 357 + 本功能 10 项 + 既有新增用例） |
| `tsc -p server/tsconfig.json --noEmit` | ✅ 0 错误 |
| `tsc -p app/tsconfig.json --noEmit` | ✅ 本功能文件无错误（仅工作区其它并行任务未落盘的 miniapps 组件造成无关报错，非本功能） |
| `BUILD_OUT=.cache/block-e2e-dist node scripts/build.mjs` | ✅ 独立构建成功（首次曾因并行会话 miniapps 半成品阻塞约 4 分钟，与本功能无关） |
| `scripts/test-block.mjs`（Playwright，`BLOCK_E2E_REBUILD=1`） | ✅ **107 / 107 通过，0 pageerror / 0 console error**（交互更新后连跑 2 次；环境与截图见 §6.4） |

## 7. 数据与迁移

**无 schema 变更**：继续沿用 `blocks(user_id, blocked_id, created_at)` 表，主键 `(user_id, blocked_id)`。

```sql
CREATE TABLE blocks (
  user_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, blocked_id)
);
```

- 存量数据**不需要迁移**：旧版本的 `blocks` 行本来就是按方向存的，只是旧代码用 `isBlockedBetween`
  把它当成双向。升级后同一批行自动变成单向语义（拉黑者恢复可发消息），符合预期。
- 关系模式绑定表、`conversation_members`、消息表均不变；不新增字段、不加迁移脚本。
- 拉黑自动解除关系仍是写时动作（`POST /api/blocks` 内逐条 `unbind`），不做数据回填。
- 会话不再被过滤后，`listConversations` 的排序 / 未读 / 置顶逻辑不变；旧版本隐藏的会话会重新出现，
  属于预期变化。

## 8. 明确不变的行为清单

- **朋友圈 / 公开广场**：双向隐藏（动态 403、媒体 403、点赞 / 评论 403、收不到实时事件）。
- **附近的人 / 打招呼**：双向隐藏，被拉黑的人不出现，也不能打招呼；管理员过滤不变。
- **关系模式绑定**：拉黑仍自动解除与该人的全部关系模式（含自定义关系）；解除拉黑不恢复关系，需重新绑定；
  7 天冷却等规则不变。
- **AI 账号**：用户拉黑 AI 后 AI 会话仍从列表隐藏、AI 入口消失，引擎不再回复（`isBlockedBetween`）；
  AI 会话里「加入黑名单」保持旧体验。
- **群聊**：拉黑关系不影响同一群内的收发、@、群通话邀请（群聊本身不检查双方拉黑）。
- **举报 / 审核 / 管理员操作**：不变。
- **已读回执、未读数、免打扰、置顶、清空聊天记录、收藏、消息撤回**：不变。
- **黑名单接口路径与鉴权**：`GET /api/blocks`、`POST /api/blocks`、`DELETE /api/blocks/:id` 不变；
  黑名单列表只返回本人拉黑的人。
- **禁言（mute）逻辑**：不变。
- **登录 / 注册 / 账号注销 / 多账号切换**：不变。

## 9. 未来工作 / 边界

- **被拉黑方会明确看到「你已被对方拉黑，你不能再发信息」**（横幅 + 点发送后的失败气泡）：这是本产品的
  产品选择（更透明、能解释「为什么发不出去」），与微信「不提示、只显示发送成功」不同；如果后续要更贴近
  微信，可以只保留本地失败状态、隐藏顶部横幅。
- **拉黑不删除历史、不禁搜索**：这是单向拉黑的核心收益；若要「拉黑即消失」，应走「删除会话 / 清空记录」
  这类独立能力，而不是重新混进拉黑。
- **黑名单管理**目前只支持「解除」，没有批量管理、备注、导入导出；后续可按需补。
- **拉黑粒度**只有「整个用户」：不支持「仅屏蔽消息但保留朋友圈」「仅屏蔽通话」等分级；也不支持临时拉黑 /
  到期自动解除。
- **未知发件人过滤 / 消息请求**仍不在本功能范围（任何人知道手机号仍可建会话，除非被拉黑）。
- **关系绑定恢复**不做自动恢复：解黑后需双方重新绑定，产品上已通过确认框与设置页说明讲清楚。
- 若后续要做「拉黑后对方仍能查看我的朋友圈」这类更细的隐私开关，需要把 `isBlockedBetween` 的调用点
  按场景拆开，而不是改 `hasBlocked` / `isBlockedBetween` 本身。
