# P1 前端落地方案（把"后端能用"变成"用户能用"）

> 2026-11-11。目标：让已经落地的 P1 后端（引用 / Reaction / 编辑 / 收藏 / 仅自己删除 / 转发 / 投票 / 定时 / 搜索）
> 在 Web 和手机端真正可用，并补上多标签通知与权限降级。
> 现状依据：[FEATURE_VERIFICATION.md](FEATURE_VERIFICATION.md) 与 [P1_GAP_ANALYSIS.md](P1_GAP_ANALYSIS.md)。

## 0. 一句话结论

后端接口、`app/src/api.ts` 客户端函数、消息类型（含 `poll`）都已经齐了，
**缺的全部在 `ChatView` / `App` 的 UI 接线**。不需要改数据库、不需要新接口，
按「消息操作 → 投票/定时/搜索/草稿 → 多标签/通知」三段接完即可。

## 1. 原则

1. **不加新后端能力**：只调用现有 `api.ts` 和 WS 事件；缺字段再补，不重做。
2. **先小步可回滚**：没有 git 仓库，动大文件前先复制快照到 `.cache/p1-ui-backup-<时间>/`。
3. **组件拆分**：`ChatView` 已经 72KB，新 UI 放独立组件，避免继续堆在一个文件里。
4. **每段都有验收**：每完成一段就补 Playwright + 服务端测试，不把测试留到最后。
5. **手机端同步做**：右键菜单在手机上是长按；所有新入口都要过 390px。

## 2. 分阶段方案

### Phase 0：基础和备份（0.5 天）

| 任务 | 文件 |
|---|---|
| 备份 `app/src`、`server/src`、`shared` 到 `.cache/p1-ui-backup-<ts>/` | — |
| 补 WS 事件类型与处理骨架：`message:updated`、`message:reaction`、`poll:updated`、`scheduled:updated` | `app/src/App.tsx` |
| 扩展 `App` 的 P1 回调（先空实现，逐个接） | `app/src/App.tsx` |
| 建新组件空壳：`MessageActions`、`ReactionBar`、`PollMessage`、`ChatSearchPanel`、`ScheduleDialog` | `app/src/components/` |
| 补服务端 P1 测试文件（Reaction / 编辑 / 引用 / 删除 / 收藏 / 转发 / 投票 / 搜索） | `server/test/p1.test.ts` |

验收：`pnpm build` + `pnpm test` 通过；新组件未接线但可 import。

### Phase 1：消息操作（1.5 天，优先级最高）

这是用户每天都会碰到的部分，先做。

#### 1.1 消息菜单

现状：只有自己的消息能右键/长按，菜单只有「撤回」。

目标：**所有消息**都能打开菜单，按身份显示不同项：

| 菜单项 | 自己 | 对方 | 说明 |
|---|---|---|---|
| 复制 | ✅ | ✅ | 代替原生右键菜单，文本/文件名可复制 |
| 引用 | ✅ | ✅ | 设置输入框的引用目标 |
| 回应 | ✅ | ✅ | 打开 5 个常用 emoji + 更多 |
| 收藏 | ✅ | ✅ | 调 `toggleFavorite` |
| 编辑 | ✅（仅文本、未撤回） | ❌ | 打开编辑弹层 |
| 撤回 | ✅（5 分钟内） | ❌ | 现有逻辑复用 |
| 仅自己删除 | ✅ | ✅ | 二次确认后调 `deleteMessagesForMe` |

手机端保留长按；桌面端把 `onContextMenu` 从"仅自己"改成"所有消息"，
并加上「复制」避免丢掉系统复制能力。

#### 1.2 引用回复

- `ChatView` 增加 `replyTo: Message | null`，输入框上方显示引用条（发送者 + 80 字预览 + 关闭按钮）。
- `onSend(text, replyToId?)`；`App.sendTextMessage` 把 `replyToId` 带进 WS `message:send` 和乐观消息的 `replyTo` 快照。
- 气泡上方渲染引用条：原消息已撤回/删除时显示「原消息已失效」；点击引用条滚到原消息并高亮 1.5 秒。
- Esc / 发送成功 / 切换会话时清空引用目标。

#### 1.3 Reaction

- 菜单点「回应」→ 弹出 `ReactionBar`（👍 ❤️ 😂 😮 😢 + 更多）。
- 调 `addReaction` / `removeReaction`；同一 emoji 再点即取消。
- 气泡下方渲染聚合胶囊：emoji + count，自己点过的加高亮；点击胶囊直接 toggle。
- WS `message:reaction` 按 `messageId` 替换 `reactions`，不整页刷新。

#### 1.4 编辑 + 「已编辑」

- 仅自己的文本消息（未撤回、未删除）显示「编辑」。
- 弹层预填当前内容，5000 字上限；保存调 `editMessage`。
- 成功后更新本地消息；气泡时间旁显示「已编辑」；弹层里可展开「编辑记录」（`fetchMessageEdits`）。
- WS `message:updated` 替换消息，对方实时看到新正文。

#### 1.5 收藏 / 仅自己删除

- 收藏：菜单切换，toast「已收藏 / 已取消收藏」；P2 再做收藏列表入口。
- 仅自己删除：确认后本地移除 + 调接口；对方界面不受影响；刷新后也不回来。

验收：

- 两个浏览器互发：引用条、Reaction、编辑、收藏、删除都实时同步；
- 刷新后状态保持；手机端长按菜单可完成同样操作；
- 对方消息不能编辑/撤回；自己的非文本消息不显示编辑；
- 无 console error。

### Phase 2：投票 / 定时 / 搜索 / 草稿（2 天）

#### 2.1 群投票

- 输入区「+」里加「发起投票」（仅群聊）：题目 + 2–10 个选项 + 多选/匿名开关。
- 调 `createPoll`，服务端返回 `type=poll` 消息。
- 新 `PollMessage` 组件：题目、选项进度条、票数、参与人数、投票/取消、结束（发起人或群主）。
- WS `poll:updated` 按 `messageId` 更新 `message.poll`。
- 消息渲染在 `type === "text"` 之前加 `type === "poll"` 分支，避免再显示 `{"pollId":...}`。

#### 2.2 定时发送

- 输入区时钟按钮 → `ScheduleDialog`（`datetime-local`，至少 1 分钟后、30 天内）。
- 调 `createScheduled`；输入框上方显示「待发送 N 条」条，可展开列表并取消。
- WS `scheduled:updated` 只刷新自己的待发送列表；到点由服务端 15s 轮询写入，客户端正常收 `message:new`。

#### 2.3 会话内搜索

- 聊天头部加搜索图标 → 右侧/浮层 `ChatSearchPanel`。
- 先做**当前会话**搜索（`searchMessages(q, { conversationId })`），结果高亮关键词。
- 点击结果：
  - 已加载 → 滚到气泡 + 高亮 1.5 秒；
  - 未加载 → 用 `before = hit.seq + 1` 拉一页把它带出来，合并后定位。
- 全局搜索留到后续（需要跨会话跳转和权限过滤）。（2026-11-11 更新：已落地主页搜索栏跨会话全局搜索 + 点结果定位高亮，见 [SEARCH_SPEC.md](SEARCH_SPEC.md)；本节说的会话内头部搜索仍未做。）

#### 2.4 草稿持久化

- `ChatView` 用 `paopao:draft:<conversationId>` 存输入文本（300ms 防抖，5000 字上限）。
- 切换会话/刷新后恢复；发送成功、清空输入时删除。
- 侧栏预览可显示「[草稿]」，但先做输入框恢复，侧栏放最后。

验收：群里发起投票→双方投票→结束；定时 1 分钟后真的发出；搜索能命中并定位；草稿刷新后还在。

### Phase 3：多标签与通知降级（1 天）

#### 3.1 接 `multitab.ts`

- `App` 初始化一次 `createMultiTab`，用 `isLeader()` 决定是否弹系统通知。
- 收到消息时：非主标签只累计未读；主标签弹通知后 `broadcastNotified(messageId)`，其它标签用 `wasNotifiedElsewhere` 去重。
- `markActiveRead` 成功后 `broadcastRead`；其它标签通过 `onRead` 同步 `lastReadSeq` 和未读数。
- 主标签关闭后 Web Locks 自动转移，`onLeaderChange` 更新状态。

#### 3.2 通知权限降级

- `notifyIncomingMessage` 返回 `{ok:false}` 时（浏览器权限被拒/不支持），节流 30 秒弹一次
  「系统通知被浏览器拦截，未读会留在会话列表」+「去设置」按钮。
- 同时做 `document.title` 闪烁（`● 新消息` 与原标题每 1.5 秒切换，页面可见/聚焦即停）。
- 不再写「标题闪烁 ✅」这种未实现的文档。

验收：3 个标签只弹 1 次；关掉主标签后下一个接手；权限 denied 时有 toast + 标题提示。

### Phase 4：回归、文档、收尾（1 天）

- 新增 `scripts/test-p1-ui.mjs`：消息菜单、引用、Reaction、编辑、收藏、删除、投票、搜索、草稿、多标签。
- 新增 `server/test/p1.test.ts`：把本次 10 项 API 验证固化。
- 回归：`test-recall-ui`、`test-text-limit`、`test-chat-history`、`test-message-reliability`、`test-files`、`test-stickers`。
- 更新 `APP_README.md`、`P1_GAP_ANALYSIS.md`、`FEATURE_VERIFICATION.md` 的状态，删掉与实现不符的「已完成」。
- 清理 `.cache/p1-ui-backup-*`（确认无误后）。

## 3. 文件改动清单

| 文件 | 改动 |
|---|---|
| `app/src/App.tsx` | P1 回调、WS 事件、multitab、通知降级、send replyTo、草稿数据（若侧栏显示） |
| `app/src/components/ChatView.tsx` | 菜单、引用条、Reaction 渲染、编辑弹层、投票入口、定时入口、搜索入口、草稿 |
| `app/src/components/MessageActions.tsx`（新） | 消息菜单（含复制/引用/回应/收藏/编辑/撤回/删除） |
| `app/src/components/ReactionBar.tsx`（新） | 常用 emoji 选择与聚合展示 |
| `app/src/components/PollMessage.tsx`（新） | 投票卡片 |
| `app/src/components/ChatSearchPanel.tsx`（新） | 会话内搜索面板 |
| `app/src/components/ScheduleDialog.tsx`（新） | 定时发送弹层 |
| `app/src/App.tsx` / `app/src/api.ts` | 基本不动；WS `message:send` 带 `replyToId`，HTTP `sendMessage` 同步补参数（若保留） |
| `app/src/types.ts` | `poll` 已加；确认 `MessageType` 与 `PollState` 导入 |
| `app/src/styles.css` / `apple.css` | 菜单分组、引用条、Reaction 胶囊、投票卡片、搜索面板、定时条、草稿标记 |
| `server/test/p1.test.ts`（新） | P1 后端 API 测试 |
| `scripts/test-p1-ui.mjs`（新） | P1 浏览器端到端 |
| `APP_README.md` / `P1_GAP_ANALYSIS.md` | 状态同步 |

## 4. 顺序与依赖

```text
Phase 0（基础/备份/测试骨架）
   ↓
Phase 1（消息操作）──→ 需要引用/Reaction/编辑的 WS 事件先接好
   ↓
Phase 2（投票/定时/搜索/草稿）──→ 依赖 Phase 1 的菜单和消息渲染分支
   ↓
Phase 3（多标签/通知）──→ 独立，可与 Phase 2 并行
   ↓
Phase 4（回归/文档）
```

## 5. 风险与对策

| 风险 | 对策 |
|---|---|
| 没有 git，改坏难回滚 | Phase 0 先快照 `app/src`、`server/src`、`shared/`；每阶段结束跑 build + 测试 |
| `ChatView` 太大、改动冲突 | 新 UI 拆独立组件；每次改前读当前文件，避免覆盖别的会话的并行修改 |
| 菜单改成所有消息后丢掉原生复制 | 菜单第一个加「复制」，`navigator.clipboard` + 失败降级 |
| 搜索结果不在已加载区间 | 先做「已加载定位」，再做 `before=seq+1` 拉页；失败给「该消息需要加载」提示 |
| 投票类型没有渲染会显示 JSON | Phase 2 第一件事加 `type=poll` 分支；在完成前不要通过 UI 创建投票 |
| 多标签选主浏览器不支持 Web Locks | `multitab.ts` 已有 fallback（每个标签都当主），功能不丢，只是可能重复通知 |
| 线上 8787 与工作区不同步 | 前端改完 `node scripts/build.mjs`；`dist-release` 由 supervisor 构建，验证 `app.js` 哈希一致 |

## 6. 工期与交付

| 阶段 | 内容 | 预估 |
|---|---|---|
| Phase 0 | 备份 + 事件骨架 + 测试文件 | 0.5 天 |
| Phase 1 | 消息菜单 / 引用 / Reaction / 编辑 / 收藏 / 仅自己删除 | 1.5 天 |
| Phase 2 | 投票 / 定时 / 搜索 / 草稿 | 2 天 |
| Phase 3 | 多标签 / 通知降级 | 1 天 |
| Phase 4 | 回归 / 文档 | 1 天 |
| **合计** | | **约 5–6 个工作日** |

建议先交付 **Phase 1**（用户感知最强），再按 Phase 2 → 3 推进；Phase 0 的测试骨架和备份在开始前一次做完。

---

## 进度（2026-11-11 10:56）

**Phase 1 已完成并验证，已于 11:00 发布到 8787（构建 `mwbj771u-85fxx8`）。**

| 项 | 状态 |
|---|---|
| 消息菜单（所有消息） | ✅ 复制 / 引用 / 收藏 / 编辑 / 撤回 / 仅自己删除，按身份显示 |
| 引用回复 | ✅ 输入框引用条、`replyToId`、气泡引用条、点击定位高亮 |
| Reaction | ✅ 5 个常用 emoji、聚合胶囊、点胶囊取消、WS 实时同步 |
| 编辑 + 「已编辑」 | ✅ 文本消息弹层编辑、`editedAt`/`editCount`、对方实时更新 |
| 收藏 | ✅ 菜单切换 + toast |
| 仅自己删除 | ✅ 二次确认，单边隐藏，对方不受影响 |
| 手机端 | ✅ 长按所有消息出菜单（390px 验证） |
| 自动化 | ✅ `scripts/test-p1-ui.mjs` 全部通过；服务端 165/165 |
| 构建 | ✅ `tsc` app/server 通过，`node scripts/build.mjs` 通过 |

截图：`shots/p1-other-menu.png`、`shots/p1-quote.png`、`shots/p1-edited.png`、`shots/p1-mobile-menu.png`。

Phase 2（投票 / 定时 / 搜索 / 草稿）和 Phase 3（多标签 / 通知降级）未开始。
