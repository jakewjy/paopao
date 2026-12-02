# 清空聊天记录 · 实现说明

状态：**已实现（2026-11-11）**。聊天页「⋯」菜单新增「清空聊天记录」：清空后这段会话在
**我的账号**里从一条消息都不剩，列表预览、未读数、搜索命中也一起清掉；对方和其他群成员的
记录、未读、已读回执完全不受影响，清空之后的新消息照常收发、多端同步。

代码位置：`server/src/db.ts`（`conversation_members.cleared_seq` 水位 + `clearConversationHistory`
+ 读路径过滤）、`server/src/http.ts`（`POST /api/conversations/:id/messages/clear`）、
`server/src/types.ts`（`ConversationSummary.clearedSeq`）、`app/src/api.ts`（`clearConversationHistory`）、
`app/src/types.ts`、`app/src/App.tsx`（确认 + 清理本地缓存 + 多端同步）、
`app/src/components/ChatView.tsx`（菜单入口）。
测试：`server/test/clear-history.test.ts`、`scripts/test-clear-history.mjs`。

## 1. 问题

在此之前单条消息可以「仅自己删除」，但没有任何入口一次清掉整段会话：
用户想「这段聊天记录我不想留了」，只能一条条删，或者退出会话（退出又会被对方看到）。
已有的删除实现（`message_deletions`）也不解决列表预览、未读和搜索：

- 列表最后一条消息还显示旧内容；
- 未读数还挂着；
- 全局搜索还能搜到已经删掉的消息。

## 2. 规则

| 项 | 规则 |
|---|---|
| 影响范围 | 只影响操作者本人；对方 / 群成员的聊天记录、未读、已读回执完全不变 |
| 会话 | 不删除会话、不退出群聊；会话仍在列表里 |
| 聊天页 | 清空后显示原有空态：单聊「开始聊天吧」/ 情侣模式 startHint / 群聊「群聊开始了」/ 文件传输助手空态 |
| 未读 | 操作者的未读清零，列表数字角标消失 |
| 列表预览 | 操作者的最后一条消息变成空（显示「还没有消息，打个招呼吧」） |
| 新消息 | 清空之后产生的新消息（`seq > clearedSeq`）照常收到、照常排序 |
| 搜索 | 全局搜索（聊天记录分组）不再命中被清空的消息；其他人仍能搜到 |
| 收藏 | 已收藏的消息仍留在收藏夹：收藏是独立功能，不随聊天记录清空 |
| 多端 | 同账号其他窗口 / 设备同步清空（服务端只广播给本人其他设备） |
| 撤回墓碑 | 被清空的消息整条消失，不显示墓碑；清空后的撤回行为不变 |
| 幂等 | 没有新消息时再点：提示「没有可清空的聊天记录」，`clearedSeq` 不变 |
| 适用范围 | 单聊、群聊、文件传输助手都支持 |

### 二次确认

点击菜单后先弹系统确认框：

- 单聊：`清空与「苏晚」的聊天记录？`
- 群聊：`清空「周末小分队」群聊聊天记录？`
- 两段都带说明：`清空后只影响你的账号，聊天记录无法恢复；对方和其他成员仍然保留。`
- 取消不发任何请求。

## 3. 数据

`conversation_members` 增加一列：

```sql
cleared_seq INTEGER NOT NULL DEFAULT 0
```

- 含义：本人清空水位。读消息时 `seq <= cleared_seq` 的消息对本人不可见。
- 老数据库由 `ensureColumn` 自动补列，默认 0（等于没清空过）。
- 清空时把水位抬到会话当前最大 `seq`，同时 `last_read_seq = MAX(last_read_seq, cleared_seq)` 清未读。
- 之所以用「水位」而不是给每条消息写一条 `message_deletions`：长会话清空可能有成百上千条，
  一行更新比批量插入更省、也不会让单条删除表膨胀；读路径统一多一个 `seq > cleared_seq` 过滤。

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/conversations/:id/messages/clear` | 清空本人在该会话的聊天记录 |

- 需要登录 + 是会话成员；会话不存在 404「会话不存在」，非成员 403「你不在这个会话里」。
- 请求体可省略（接口不需要参数）。
- 成功返回：

```json
{ "cleared": 224, "clearedSeq": 224, "conversation": { "...": "会话 summary" } }
```

- `cleared`：本次从自己视图清掉的消息条数（含自己发的、系统消息、通话记录）。
- `clearedSeq`：新的清空水位。
- `conversation`：更新后的 `ConversationSummary`（`lastMessage` 为空、`unreadCount: 0`），
  客户端直接拿它更新会话列表，不用再猜。
- 成功后向**只有操作者自己**的所有在线设备广播 `conversation:updated`；
  不通知会话里的其他人（对方完全无感）。客户端靠 summary 里的 `clearedSeq` 判断「另一端清空了」。

`ConversationSummary` 增加 `clearedSeq: number`（`/api/bootstrap`、会话列表等所有返回 summary 的接口都带）。

## 5. 服务端读取过滤

四个读路径统一按操作者自己的 `cleared_seq` 过滤：

| 位置 | 过滤 |
|---|---|
| `getMessages`（首屏 / 向上翻页） | `seq > cleared_seq`，`hasMore` 逻辑不变 |
| `getMessagesAfter`（断线补拉） | 游标取 `max(afterSeq, clearedSeq)`，清空过的消息不会被补回来 |
| `searchMessages`（全局搜聊天记录） | 子查询按 `conversation_members.cleared_seq` 过滤 |
| `listConversations` 的最后一条消息 / 未读数 | `getLastMessage` 传水位；未读阈值用 `max(lastReadSeq, clearedSeq)` |

## 6. 客户端

- 聊天头部「⋯」菜单（单聊 / 群聊）在「举报」之后新增红色危险项 **清空聊天记录**
  （`data-testid="menu-clear-history"`，垃圾桶图标）。
- 确认后调接口，成功后：
  - 本地消息缓存清空、翻页状态置为「到底了」（聊天页落到开场空态，顶部不再出现「查看更早的消息」）；
  - 会话列表用接口返回的 summary 更新（预览清空、未读归零）；
  - toast：`已清空 N 条聊天记录` / `没有可清空的聊天记录`；
  - 兜底 `refreshBootstrap()` 保证列表以服务端为准。
- 多端同步：`applyBootstrap` 对比新旧 `clearedSeq`，对水位变大的会话清空本地消息缓存和翻页状态。
- 没有新增 CSS（复用弹层菜单已有的 `.danger` 样式），没有新增组件文件；改动集中在
  `app/src/api.ts`、`app/src/types.ts`、`app/src/App.tsx`、`app/src/components/ChatView.tsx`。
  清空后会话列表会按「最后一条消息时间为 0」重新排序（和服务端排序规则一致）。

## 7. 测试

### 服务端（`server/test/clear-history.test.ts`，`pnpm test`）

独立临时库 + `createApp` + 真实 HTTP / WebSocket，10 个用例：

- 双人单聊各发消息后 A 清空：`cleared` 等于消息总数、`clearedSeq` 等于最大 seq；
  A 消息页为空且 `hasMore=false`，B 仍拿到全部消息；
- A 的 summary：`lastMessage=null`、`unreadCount=0`、`clearedSeq` 正确；B 不变；
- 清空后新消息照常可见，`before` 往前翻页不返回已清空消息；搜索不再命中、B 仍命中；
- 幂等：没有新消息 `cleared=0`；有新消息只计新增条数；
- 会话不存在 404、非成员 403；
- A 的第二个 WS 连接收到 `conversation:updated`，B 的连接收不到；
- bootstrap 正确反映水位；清空不影响 B 的未读 / 已读回执；
- 群聊同样支持：清空后仍在群里，其他成员视图与 summary 不受影响。

```bash
node --test server/test/clear-history.test.ts      # 10 pass / 0 fail
node --test server/test/*.test.ts                  # 全量 285 pass / 0 fail（含本功能新增 10 项，无回归）
```

### 浏览器（`scripts/test-clear-history.mjs`，Playwright，自带独立服务）

脚本自带生命周期：`build → spawn 独立服务（18980）→ 独立 SQLite 库 → 独立静态产物 → Playwright →
截图 → SIGTERM`，不碰 8787 和 `.data/paopao.db`，可重复运行。

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-clear-history.mjs
```

**110 项检查全绿，0 pageerror / 0 console error**，覆盖：

1. 菜单入口「清空聊天记录」（danger 样式）；
2. 取消确认：消息 / 预览不变、0 个清空请求；确认后：空态、无「查看更早的消息」、
   预览「还没有消息，打个招呼吧」、未读角标消失、toast「已清空 N 条聊天记录」；
3. 刷新后仍为空，从列表重新打开仍是空态；
4. 对方账号仍看到全部历史，summary 的 lastMessage / 未读 / 已读水位不变、`clearedSeq=0`；
5. 清空后对方发新消息：页面只显示这一条；
6. 搜索：清空前本账号命中唯一关键词（基线）→ 清空后本账号 UI + API 都不再命中，对方仍命中；
7. 多标签同步：A 清空后 B **439ms** 内变空态；幂等：再清空 200 / `cleared=0` / 水位不变；
8. 群聊「周末小分队」清空：仍在群里（成员数不变），苏晚 / 陈默的群视图与 summary 不变；
9. 手机 390×844：菜单可点、确认、空态、返回列表预览清空、无横向溢出；
10. 全程无页面报错。

![清空后桌面空态 + toast](shots/clear-chat-history.png)
![「⋯」菜单里的清空入口](shots/clear-chat-history-menu.png)
![手机端清空后的空态](shots/clear-chat-history-mobile.png)

## 8. 验证记录

| 项 | 结果 |
|---|---|
| `node scripts/build.mjs` | ✅ 构建通过 |
| `tsc -p server/tsconfig.json --noEmit` | ✅ 0 错误 |
| `tsc -p app/tsconfig.json --noEmit` | ✅ 0 错误 |
| `node --test server/test/clear-history.test.ts` | ✅ 10 / 10 |
| `node --test server/test/*.test.ts` | ✅ 285 / 285（无回归） |
| `scripts/test-clear-history.mjs` | ✅ 110 / 110，连跑 2 次稳定，0 控制台错误 |
| Lead 独立复跑（本机隔离端口 + 独立库） | ✅ 端到端全绿，截图为本轮产物 |
| Lead 独立冒烟 | ✅ 主链路（确认 / 取消 / 刷新持久化 / 对方不受影响）+ 多标签同步 + 清空后新消息 + 搜索不再命中 + 群聊清空 |
| 线上 8787 | ✅ 已上线（`dist-release` 构建 `mwbute8r-07t0gb`；`/api/bootstrap` 返回 `clearedSeq`、清空接口对非成员会话返回 404 均已在线上实测） |
| 提醒中心公告 | ✅ 已发布 v0.9.25「清空聊天记录：只清自己的视图」（4 条，所有人可见；`node scripts/sync-features.mjs`） |

## 9. 边界 / 没做的

- 不提供「清空对方 / 所有人记录」：这是只影响自己的操作，和微信一致。
- 不删除会话（另有退出群聊 / 拉黑等入口）。
- 收藏夹里的消息不删：收藏独立于聊天记录；被清空的消息仍然可以从收藏夹打开内容。
- 清空后会话在列表里的排序会按「最后一条消息时间为 0」下沉（和服务端排序规则一致），
  不会保持在原来的位置。
- 被引用的消息如果已被清空，引用条里的正文快照仍按原逻辑显示（引用时已快照）。
- 不做清空前的备份 / 恢复。
