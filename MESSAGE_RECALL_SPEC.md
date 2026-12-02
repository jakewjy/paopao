# 消息撤回（5 分钟）功能说明

> 需求：发送消息后 5 分钟内可以撤回；撤回后聊天框里显示「撤回一条消息」。
> 实现时间：2026-11-10。适用于文本、图片、语音、文件、表情包消息。

## 一、规则

| 项目 | 规则 |
|---|---|
| 可撤回时间 | 发送后 **5 分钟** 内（以服务端时间计算，`created_at + 5 分钟`） |
| 谁可以撤回 | 只有发送者本人；群聊里群主/管理员也不能撤回别人的消息 |
| 可撤回类型 | `text` / `image` / `voice` / `file` / `sticker` |
| 不可撤回 | `system` 系统提示、`call` 通话记录、已经撤回过的消息 |
| 撤回后 | 原消息正文清空，历史里保留一条墓碑消息，聊天框显示「撤回一条消息」 |
| 重复撤回 | 幂等：返回当前墓碑，不报错 |
| 图片/语音/文件 | 同时删除媒体记录和磁盘文件，旧下载链接立即 404 |
| 实时同步 | WebSocket 推送 `message:recalled`，双方和发送者的其它设备立即替换 |
| 刷新/离线 | 从历史接口读取 `recalledAt`，仍然显示墓碑，不会恢复原文 |

产品计划文档里原来写的是 2 分钟，本实现按最新需求统一为 5 分钟；如需调整，只改
`shared/messages.ts` 里的 `MESSAGE_RECALL_WINDOW_MS`。

## 二、接口

### 撤回消息

```http
POST /api/messages/:messageId/recall
Authorization: Bearer <token>
```

成功：

```json
{
  "message": {
    "id": "m_...",
    "conversationId": "c_...",
    "seq": 12,
    "senderId": "u_lin",
    "type": "text",
    "content": "",
    "createdAt": 1794300000000,
    "recalledAt": 1794300060000
  }
}
```

错误：

| 状态 | 场景 | 文案 |
|---|---|---|
| 403 | 不是发送者 | 只能撤回自己发送的消息 |
| 403 | 不在会话里 | 你不在这个会话里 |
| 400 | 超过 5 分钟 | 超过 5 分钟的消息不能撤回 |
| 400 | 系统/通话消息 | 这条消息不能撤回 |
| 404 | 消息不存在 | 消息不存在 |

### WebSocket 事件

```json
{ "type": "message:recalled", "message": { "...": "同上" } }
```

客户端收到后：

1. 在 `messages[conversationId]` 里按 id 替换为墓碑（清空 `content`、写入 `recalledAt`）；
2. 如果这条消息是会话 `lastMessage`，同步更新会话列表摘要；
3. 不弹系统通知、不增加未读数。

### 数据字段

`messages` 表新增：

```sql
recalled_at INTEGER   -- 撤回时间；NULL 表示未撤回
```

`Message` 类型新增可选字段 `recalledAt?: number`。服务端 `mapMessage` 在
`recalled_at` 有值时强制把 `content` 返回为空字符串，避免旧客户端或缓存拿到原文。

## 三、界面交互

- **桌面端**：在自己的消息气泡上点右键，弹出菜单，点「撤回」。
- **移动端**：长按自己的消息气泡约 450ms，弹出同样的菜单。
- 菜单里显示「撤回」和「5 分钟内可撤回」。
- 只有自己发出、发送成功、且仍在 5 分钟窗口内的消息才会弹出菜单；超过时间会
  提示「发送超过 5 分钟的消息不能撤回」。
- 撤回后：
  - 聊天框里原来的气泡消失，居中显示「撤回一条消息」；
  - 会话列表最后一条摘要变为「撤回一条消息」；
  - 顶部 toast 提示「已撤回一条消息」；
  - 已读/未读状态不再显示在撤回的气泡上。
- 点菜单外、滚动聊天、按 `Esc`、切换会话都会关闭菜单。

## 四、代码位置

| 文件 | 作用 |
|---|---|
| `shared/messages.ts` | 5 分钟窗口、可撤回类型、客户端/服务端共用判断 |
| `server/src/db.ts` | `recalled_at` 迁移、`recallMessage()`、媒体清理、墓碑映射 |
| `server/src/http.ts` | `POST /api/messages/:id/recall` |
| `server/src/realtime.ts` | `message:recalled` 广播 |
| `server/src/types.ts` | `Message.recalledAt` |
| `app/src/api.ts` | `recallMessage()` |
| `app/src/App.tsx` | 撤回调用、状态替换、实时事件处理 |
| `app/src/components/ChatView.tsx` | 右键/长按菜单、墓碑渲染、客户端 5 分钟判断 |
| `app/src/components/Icon.tsx` | 撤回图标 `undo` |
| `app/src/components/Sidebar.tsx` | 会话列表摘要「撤回一条消息」 |
| `app/src/notifications.ts` | 通知摘要兜底 |
| `app/src/apple.css` | 菜单、墓碑、移动端长按样式 |
| `server/test/api.test.ts` | 撤回窗口、权限、幂等、群聊、媒体失效、实时事件测试 |

## 五、测试

```bash
pnpm test
```

新增用例覆盖：

1. 发送后 5 分钟内撤回，双方实时收到 `message:recalled`；
2. 刷新历史后仍是墓碑，原文不再出现在 API 返回中；
3. 对方不能撤回，返回 403；
4. 把 `created_at` 改到 5 分钟前，撤回返回 400；
5. 重复撤回幂等；
6. 群聊撤回广播给所有成员；
7. 图片撤回后，原媒体链接对双方都返回 404。

浏览器验收脚本（开发环境）：

```bash
# 终端 1：用独立测试库启动服务，避免污染 .data/paopao.db
PORT=8790 DB_PATH=.data/recall-ui-test.db node server/src/index.ts

# 终端 2：桌面右键 + 移动端长按
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-recall-ui.mjs
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-recall-mobile.mjs
```
