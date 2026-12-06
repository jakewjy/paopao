# 会话置顶 · 实现说明

状态：**已实现（2026-11-11）**。会话列表里任何单聊、群聊都可以置顶：置顶后固定在最上面，随时可以取消。
文件传输助手本来就永远在最上面，不参与置顶。置顶是「每个人自己的」设置，对方和群成员完全无感。

验证：服务端 186/186 测试通过（其中置顶 7 个用例），Playwright E2E 95 项检查全过、控制台零错误；
独立验证报告见 `dsh-scratchpad/pin-verify.md`。2026-11-11 12:18 已发布到线上 `http://127.0.0.1:8787`
（`https://paopao0515.com`）并完成线上冒烟：桌面右键 / 聊天页「⋯」/ 手机长按置顶与取消、排序、刷新保持、
提醒中心公告均正常。

代码位置：服务端 `server/src/db.ts`（`conversation_members.pinned`、`setConversationPinned`、`listConversations` 排序）、
`server/src/http.ts`（`PATCH /api/conversations/:id/settings` 支持 `pinned`）；客户端 `app/src/App.tsx`（排序与保存）、
`app/src/components/Sidebar.tsx`（右键 / 长按菜单、置顶标记）、`app/src/components/ConversationMenu.tsx`（新，会话浮层菜单）、
`app/src/components/ChatView.tsx`（聊天页「⋯」入口、头部标记）、`app/src/components/ConversationSettingsModal.tsx`（置顶开关）、
`app/src/api.ts`（`setConversationPinned`）、`app/src/components/Icon.tsx`（图钉图标）、`app/src/styles.css` + `app/src/apple.css`（置顶行与菜单样式）。
测试：`server/test/conversation-pin.test.ts`、`scripts/test-conversation-pin.mjs`。

## 1. 目标

- 单聊、群聊都可以置顶，想置顶几个就置顶几个（不设上限，不抄 iMessage 的 9 个上限）；
- 置顶的会话固定在会话列表顶部（文件传输助手之后），组内还是按最后一条消息时间倒序，新消息来了照样会往上浮；
- 三个入口都能操作：会话列表右键（桌面）/ 长按（手机）、聊天页右上「⋯」菜单、会话设置弹窗里的开关；
- 置顶是个人设置：只改自己的列表，对方、群成员、提醒规则、已读回执都不受影响；
- 换设备登录、刷新页面、桌面版重开都保留；同一账号的其他窗口通过 WebSocket 实时同步；
- 一眼能看出哪些会话被置顶了：置顶行有浅色底、名字旁有小图钉标记，聊天头部也有「置顶」小标签。

## 2. 行为

| 场景 | 未置顶 | 置顶 |
|---|---|---|
| 会话列表位置 | 按最后一条消息时间倒序，排在置顶组之后 | 紧跟文件传输助手，排在普通会话之前 |
| 置顶组内部顺序 | — | 按最后一条消息时间倒序（有新消息会移到组内最上面） |
| 视觉 | 普通行 | 浅色底 + 名字旁图钉小标记 |
| 聊天页入口 | 「⋯」显示「置顶聊天」 | 「⋯」显示「取消置顶」，头部显示「置顶」小标签 |
| 会话设置弹窗 | 「置顶聊天」开关关闭 | 开关打开 |
| 对方 / 群成员 | 看不到、无感 | 看不到、无感（只改自己的成员行） |
| 消息、未读、免打扰、特别关心 | 不变 | 不变（置顶只影响列表位置） |
| 文件传输助手 | 永远在最上面 | 不支持置顶（它本来就在最上面） |

右键 / 长按会话出现的小菜单会显示会话名字和「置顶聊天 / 取消置顶」；点击页面其它地方、按 `Esc`、滚动列表都会关掉菜单。手机上长按 450ms 触发，长按后不会误打开会话。

## 3. 数据

```sql
conversation_members(
  conversation_id, user_id, last_read_seq, role, joined_at,
  muted INTEGER NOT NULL DEFAULT 0,
  muted_until INTEGER,
  priority INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0      -- 0 = 未置顶，1 = 置顶
)
```

- 设置按 `(conversation_id, user_id)` 存储，天然是「每个人自己的置顶」；
- 老数据库由 `ensureColumn` 自动补列，默认 0；不需要迁移脚本，也不会改动任何已有会话顺序；
- 文件传输助手不写 pinned（接口拒绝置顶），排序时永远固定第一；
- 置顶不设数量上限，因此不额外存「置顶时间」；组内顺序统一按最后一条消息时间，和微信一致。

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `PATCH` | `/api/conversations/:id/settings` | body 新增 `{ pinned: boolean }`，可与 `muted` / `muteUntil` / `priority` 同一次提交；返回 `{ conversation }` |

- `pinned: true` 置顶，`pinned: false` 取消置顶；
- 只有会话成员能改：非成员 403「你不在这个会话里」，会话不存在 404；
  注意 HTTP 路由会先做一次会员预检（和免打扰 / 特别关心一致，避免泄露会话 id），
  所以越权请求经 HTTP 实际拿到的是 404，db 层 `setConversationPinned` 本身仍是 403；
- 文件传输助手置顶返回 400「文件传输助手固定在最上面，不用置顶」；
- body 里没有任何设置字段时返回 400「没有需要保存的设置」；
- 保存成功后只向该用户自己广播 `conversation:updated`（不通知会话里的其他人），客户端复用 bootstrap 刷新；
- `ConversationSummary` 增加 `pinned: boolean`，`/api/bootstrap` 和 `GET /api/conversations` 都会带；
- 排序在 `listConversations` 里统一完成：文件传输助手 → 置顶会话 → 其余会话，后两组内部按最后一条消息时间倒序。

## 5. 客户端

- **会话列表**：桌面右键、手机长按任意会话行打开浮层菜单（`ConversationMenu`），菜单里一项「置顶聊天 / 取消置顶」；文件传输助手行不弹菜单。
- **聊天页**：单聊和群聊的「⋯」菜单第一项是「置顶聊天 / 取消置顶」；置顶后聊天头部名字旁显示「置顶」小标签。
- **会话设置弹窗**（原来只有免打扰与特别关心）新增「置顶聊天」开关，与其它设置一样个人生效。
- **乐观更新**：点完立刻重排并 toast `已置顶「苏晚」` / `已取消置顶「苏晚」`；接口失败回滚并提示原因。
- **排序**：`sortConversations` 与服务端保持同一规则，本地收到新消息、发送消息、新增会话后重排都不会把置顶会话挤下去。
- **多端**：保存后服务端给同账号其他设备推 `conversation:updated`，客户端重新 bootstrap，排序和标记自动同步。
- **深色 / 毛玻璃 / 手机端**：置顶行、pin 标记、浮层菜单都跟随现有主题 token；390px 手机端菜单夹在视口内，不横向溢出。

## 6. 边界

- 不改变会话的未读数、已读回执、免打扰、特别关心、消息搜索和历史记录；
- 置顶不是「收藏」：它只影响会话在列表里的位置，不会把消息置顶到聊天页；
- 置顶数量不设上限；不额外存置顶时间，组内顺序由最后消息时间决定；
- 文件传输助手固定第一（沿用原有产品规则），不开放置顶 / 取消置顶；
- 不做「置顶消息」（群公告 / 聊天内消息置顶），本次只做会话置顶；
- 置顶只对当前账号生效，退出登录再登录、换设备都在；对方永远不会收到置顶通知。

## 7. 测试

```bash
node --test server/test/conversation-pin.test.ts
# 建议独立端口 + 独立数据库：
PORT=18920 DB_PATH="$PWD/.data/pin-test.db" node server/src/index.ts &
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:18920 node scripts/test-conversation-pin.mjs
```

服务端覆盖：置顶 / 取消置顶、列表与 bootstrap 都带 `pinned`、助手第一 → 置顶组 → 普通组的排序、组内按最后消息时间倒序、
群聊置顶、非成员 403、文件传输助手 400、空 body 400、只影响自己（对方和群成员不受影响）、
自己的其他设备收到 `conversation:updated`、刷新后持久化。

浏览器覆盖：会话列表右键菜单置顶 / 取消置顶、置顶行样式与顺序、刷新持久化、聊天页「⋯」入口、
会话设置弹窗开关、手机 390×844 长按菜单（不误触进会话、菜单不出屏）、同账号多端同步、
文件传输助手不可置顶、深色 / 毛玻璃主题可读性、控制台零错误。
