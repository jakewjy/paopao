# 会话免打扰 · 实现说明

状态：**已实现（2026-11-10）**。单聊和群聊共用同一套「个人免打扰」设置：群聊免打扰就是群会话的免打扰，单聊免打扰就是某个人的免打扰。

代码位置：服务端 `server/src/db.ts`（`conversation_members.muted` / `muted_until`、`setConversationMuted`）、
`server/src/http.ts`（`PATCH /api/conversations/:id/settings`）；客户端 `app/src/components/ConversationSettingsModal.tsx`、
`app/src/components/ChatView.tsx`（更多菜单 + 头部标记）、`app/src/components/Sidebar.tsx`（免打扰图标与小红点）、
`app/src/notifications.ts`（通知判定）、`app/src/utils.ts`（到期判断与文案）、`app/src/App.tsx`（状态与角标）。
测试：`server/test/conversation-settings.test.ts`、`scripts/test-dnd-square.mjs`。

## 1. 目标

- 每个会话可以单独开启免打扰，群聊和单聊都支持；
- 免打扰只影响「我」：不弹系统通知、不响提示音，但消息照常接收、未读照常累计；
- 不限时（永久）或限时（1 小时 / 8 小时 / 1 天），到期自动恢复提醒；
- 换设备登录同步设置；同一账号的其他窗口实时更新；
- 不向会话里的其他人暴露「你开了免打扰」。

## 2. 行为

| 场景 | 免打扰关闭 | 免打扰开启 |
|---|---|---|
| 新消息到达 | 按原有规则弹系统通知 | 不弹通知、不响提示音 |
| 会话列表未读数 | 显示数字角标 | 显示小红点（不显示数字） |
| Dock 角标 | 计入总数 | 不计入总数 |
| 消息内容 | 正常接收 | 正常接收，不丢消息 |
| 点开会话 | 清除通知和未读 | 清除通知和小红点 |
| 自动回复 / 对方体验 | 无感 | 无感，对方看不到任何标记 |
| 群聊其他成员 | 各自独立 | 各自独立，不受影响 |
| 单聊「特别关心」 | 正常提醒 | 仍会弹通知（特别关心覆盖免打扰，见提醒中心） |

「正在看这个会话」仍然优先：即使没开免打扰，盯着当前会话时也不弹通知。免打扰是在此基础上再静音。

## 3. 数据

```sql
conversation_members(
  conversation_id, user_id, last_read_seq, role, joined_at,
  muted INTEGER NOT NULL DEFAULT 0,
  muted_until INTEGER            -- NULL = 永久免打扰；时间戳 = 到期时间
)
```

- 设置按 `(conversation_id, user_id)` 存储，天然是「每个人自己的免打扰」。
- `muted = 1 AND muted_until IS NULL`：永久免打扰。
- `muted = 1 AND muted_until > now`：限时免打扰。
- `muted = 0` 或 `muted_until <= now`：关掉/已到期，接口统一返回 `muted: false`，客户端不需要自己清理过期行。
- 老数据库由 `ensureColumn` 自动补列，默认关闭。

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `PATCH` | `/api/conversations/:id/settings` | body `{ muted, muteUntil }`；返回 `{ conversation }` |

- `muted: true` + `muteUntil: null`：永久免打扰。
- `muted: true` + `muteUntil: <毫秒时间戳>`：限时免打扰；必须是未来时间，最长 30 天，否则 400。
- `muted: false`：关闭，`muteUntil` 会被清空。
- 只有会话成员能改；非成员 403。
- 保存成功后向该用户自己广播 `conversation:updated`（不通知会话里的其他人），客户端复用 bootstrap 刷新。
- `ConversationSummary` 增加 `muted: boolean` 和可选的 `muteUntil?: number`；`/api/bootstrap` 和会话列表都会带。

## 5. 客户端

- 聊天头部「⋯」菜单 → **消息免打扰**（群聊/单聊都有）。菜单项显示当前状态：`消息免打扰` / `免打扰已开启`。
- 弹窗里用开关控制；开启后显示「1 小时 / 8 小时 / 1 天 / 永久」快捷时长，当前时长高亮。
- 聊天头部显示「免打扰」小标签，副标题也会带 `· 免打扰`；会话列表名字旁有铃铛斜杠图标。
- 未读显示规则：免打扰会话用 `.unread-dot` 小红点，普通会话继续用数字角标。
- 限时免打扰到期：`isConversationMuted()` 每次判断都会看 `muteUntil`，App 还会在到期时刻安排一次状态刷新；
  到点后小红点恢复为数字、Dock 角标重新计入、通知恢复。
- 通知判定 `shouldNotifyMessage({ ..., muted })`：`muted` 为 true 时直接返回 false。通知投递仍走原有桌面桥/浏览器回退。

## 6. 边界

- 免打扰不影响已读回执、消息 seq、未读计数、搜索和历史记录。
- 免打扰不改变会话排序（仍按最后一条消息时间排序）。
- 不做「接收但不提醒」和「完全不接收」两种级别；当前只有「接收消息但不打扰」。
- 不做全局免打扰（系统勿扰仍由 macOS 控制）；当前是会话级设置。
- 单聊可以额外开启「特别关心」：它会覆盖免打扰，新消息仍弹通知并带专属提示音，错过的消息汇总到提醒中心。
  这是有意的产品规则，避免「开着免打扰但漏掉最重要的人」。
- 限时免打扰最长 30 天，永久免打扰用 `muteUntil = null` 表示。

## 7. 测试

```bash
node --test server/test/conversation-settings.test.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8787 node scripts/test-dnd-square.mjs
```

浏览器脚本会创建一个临时账号和专属单聊，结束时注销账号（会话/消息级联删除）并删除测试动态；
仍建议用独立端口 + 独立数据库运行。

服务端覆盖：单聊/群聊按成员独立、开关、限时/永久、过期时间校验、非成员 403、未读数照常累计、
自己的其他设备收到 `conversation:updated`。
浏览器覆盖：菜单入口、弹窗开关、限时选择、聊天头部标记、会话列表免打扰图标、未读小红点（不显示数字）、
打开会话后小红点消失；同一脚本还覆盖朋友圈好友/广场切换。
