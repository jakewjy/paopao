# 主页搜索栏 · 全局搜索（会话 / 聊天记录 / 功能）· 规格与实现契约

> 状态：**已实现（2026-11-11）**。本文件是并行开发的契约；落地验证见 §8（`scripts/test-search.mjs` 51/51、
> 后端消息搜索单测 26 项 / 全仓 262 项、键盘回归 63/63，见 §8 验证记录）。
> **2026-11-12 更新**：拉黑改为微信式单向（见 [BLOCK_SPEC.md](BLOCK_SPEC.md)），拉黑不再影响读取与搜索——
> 拉黑双方都保留会话、都还能搜到这段单聊的历史消息；搜索的可见性只按会话读取权限（成员 + 退群 + 清空水位）。
> 相关：[KEYBOARD_SPEC.md](KEYBOARD_SPEC.md)（搜索面板键盘规则）、[CHAT_HISTORY_SPEC.md](CHAT_HISTORY_SPEC.md)（聊天记录分页）、
> [BLOCK_SPEC.md](BLOCK_SPEC.md)（单向拉黑契约）。

## 1. 背景与目标

本次开发前，主页（会话列表侧栏）的搜索框只能打开「会话 + 11 个功能入口」的命令面板：
能匹配会话名、最后一条消息摘要和功能名，**搜不到历史聊天记录**（原 KEYBOARD_SPEC 已知限制；本版已删除该限制）。
用户真实的诉求是「在主页搜索栏就能搜索」：输入一个词，应当同时看到

1. **会话**（单聊 / 群聊 / 文件传输助手，匹配名称与最后一条消息摘要）；
2. **聊天记录**（跨会话搜索历史消息，点结果直接跳到那条消息并高亮）；
3. **功能入口**（按功能名与同义词搜索，如「主题」「深色」「密码」都能找到「设置」）。

后端 `/api/search/messages`（`server/src/db.ts: searchMessages`）与客户端 `api.searchMessages()` 早已存在，
本次只补前端入口、定位交互与功能入口的召回质量，**不新增 npm 依赖**。

## 2. 结果分组与配额（`app/src/components/SearchPalette.tsx`）

| 场景 | 分组与顺序 | 条数 |
|---|---|---|
| 空查询 | 会话（≤6）→ 功能（≤6） | 最多 10；**不显示聊天记录组、不发请求** |
| 有查询 | 会话 → 聊天记录 → 功能 | 总上限 10；会话 ≤4、聊天记录 ≤4、功能 ≤3 |

- 某组命中不足时，余量按「会话 → 聊天记录 → 功能」顺序补足，空查询的 10 条上限不变。
- 聊天记录命中一次最多取 30 条（`api.searchMessages(q, { limit: 30 })`），面板最多展示 4 条。
- 页脚 `data-testid="palette-count"`：`显示 N 个 · 共 M 个结果` / `M 个结果`；
  M = 会话命中数 + 聊天记录命中数 + 功能命中数（聊天记录以服务端本次返回为准）。
- 分组标题沿用 `.palette-group-title`，聊天记录组文案为「聊天记录」。
- 适配既有键盘规则：↑↓ 循环、Enter 打开、Esc 关闭、输入法组词期间不响应、Home/End 留给光标、
  关闭后焦点归还、背景滚动锁——全部保持不变（见 KEYBOARD_SPEC §4.4）。

### 2.1 查询与异步

- 输入变化后 **220ms 防抖**再请求；输入清空立即丢弃在途请求（请求序号 token，旧响应不得覆盖新结果）。
- 输入法组词（`isComposingEvent`）期间不发起新请求、不移动选中项。
- 关键词长度 ≥1 即搜（服务端最短 1 字）；请求失败只在聊天记录组显示一行
  `data-testid="palette-messages-error"` 的非可选提示「聊天记录搜索失败，稍后重试」，
  会话 / 功能结果照常可用；再次输入会重试。
- 搜索中在聊天记录组位置显示 `data-testid="palette-messages-loading"` 的细骨架行。

### 2.2 结果行

| 类型 | 主标题 | 副标题 | 右侧 | 图标 |
|---|---|---|---|---|
| 会话 | 会话名（命中 `<mark>`） | 最后一条消息摘要 | 未读数 + 时间 | 头像 |
| 聊天记录 | 会话标题（群名 / 对方昵称） | `hit.snippet`（命中 `<mark>`） | 时间 | `message` 图标 |
| 功能 | 功能名（命中 `<mark>`） | hint | ↵ | 各自图标 |

- 消息结果行额外 `data-testid="palette-message-item"`、`data-kind="message"`，内部携带 `hit.message.id` 便于 E2E 断言。
- `<mark>` 只包第一段命中（沿用 `Highlight`，大小写不敏感）。

## 3. 「跳到那条消息」定位算法（`App.tsx` + `ChatView.tsx`）

点击 / Enter 聊天记录结果时：

1. 关闭面板 → `setView("chat")`、`setMobileChat(true)`、`setActiveId(hit.conversationId)`，
   清掉该会话的通知提醒；会话不在列表里则先 `refreshBootstrap()` 再找，找不到 toast「这条消息所在的会话已经找不到了」。
2. 取会话 `latestSeq = conversation.lastMessage?.seq ?? 0`，`hitSeq = hit.message.seq`：
   - `latestSeq - hitSeq < 100`（`MESSAGE_PAGE_SIZE`）：按普通方式加载**最新一页**（100 条），命中必在其中；
   - 否则（更早的历史消息）：加载以命中消息为中心的窗口——
     `api.fetchMessages(id, { before: hitSeq + 26, limit: 51 })`（`before` 为排他游标，窗口 = 命中前 25 ~ 命中后 25）。
3. 写入 `messages[conversationId]` 与分页状态（`hasMore` 用本页返回值，保证「查看更早的消息」还能继续往前翻），
   `seedTranscripts()` 保持一致；期间 `loadingMessages` 为 true，失败 toast「聊天记录打开失败，请重试」并回退普通打开会话。
4. `ChatView` 新增可选 props：`focusMessageId?: string | null`、`onFocusMessageDone?: () => void`。
   渲染完成后按 `[data-message-id]` 找节点：`scrollIntoView({ block: "center" })` + 加 `.message-highlight`
   类（复用 `apple.css` 的 1.6s 高亮动画，与「点引用条跳原消息」一致）2 秒后移除，并回调 `onFocusMessageDone` 让 App 清空状态。
   节点未渲染时按 50ms 重试（最多约 1s，覆盖 loading 与布局延迟），不弹错误。
5. 回到会话后行为与普通打开一致：可继续往上翻更早记录、发消息、点引用条跳转。

## 4. 功能入口召回（`App.tsx` paletteActions）

`PaletteAction` 增加可选 `keywords?: string[]`；匹配字段 = `label + hint + keywords`（大小写不敏感）。
在现有 11 项基础上补到 15 项（管理员才显示审核中心）：

| id | 名称 | 动作 | 补充关键词（示例） |
|---|---|---|---|
| add-friend | 添加好友 | 打开添加好友弹窗 | 加好友、好友申请、手机号 |
| create-group | 发起群聊 | 新建群聊 | 建群、群聊 |
| open-settings | 设置 | 设置弹窗 | 偏好、外观、主题、深色、密码、安全、通知、头像、资料、注销 |
| keyboard-help | 键盘快捷键 | 帮助面板 | 快捷键、键位、帮助 |
| reminders | 提醒中心 | 提醒中心 | 公告、纪念日、提醒 |
| moments | 朋友圈 | 打开朋友圈 | 动态、新鲜事 |
| nearby | 附近的人 | 打开附近的人 | 附近、周边 |
| miniapps | 小程序 | 打开小程序 | 游戏、小游戏 |
| mood | 今天的心情 | 心情选择器 | 心情、状态 |
| relationship | 关系空间 | 关系空间 | 情侣、兄弟、闺蜜、家人、纪念日、已读 |
| friends-mood | 好友心情 | 好友心情面板 | 关心、心情、特别关心 |
| chat-style | 聊天样式 | 气泡样式面板 | 气泡、颜色、样式 |
| chat-background | 聊天背景 | 聊天背景面板（所有聊天） | 壁纸、背景图 |
| file-assistant | 文件传输助手 | 打开自己的传输会话 | 传输、发送文件、自己的会话 |
| moderation | 审核中心 | 审核中心（仅管理员） | 审核、举报、管理员 |
| toggle-sidebar | 收起 / 展开会话列表 | ⌘B（仅双栏） | 折叠、侧栏、会话列表 |

- 空查询时功能组展示前 6 项（保持现有限制与 keyboard 回归断言）。
- 每项 `hint` 保留一句人话说明，供结果行副标题使用。

## 5. 文案

- 侧栏搜索框（`Sidebar.tsx`）、面板 placeholder / aria-label（`SearchPalette.tsx`）、
  快捷键注册表（`shortcuts.ts`）与帮助面板新手提示（`ShortcutHelp.tsx`）统一为：
  **搜索会话、好友、聊天记录或功能**。
- 面板空态副文案：`试试会话名、好友昵称、聊天记录里的关键词，或「设置」「添加好友」这类功能名。`
- 侧栏搜索框仍显示平台键帽（⌘K / Ctrl K），触屏隐藏（既有规则）。

## 6. 文件归属（并行开发写作用域）

| 范围 | 文件 | 负责人 |
|---|---|---|
| 面板 UI / 文案 / 样式 / 键盘回归 | `app/src/components/SearchPalette.tsx`、`app/src/shortcuts.css`、`app/src/components/Sidebar.tsx`、`app/src/shortcuts.ts`、`app/src/components/ShortcutHelp.tsx`、`scripts/test-keyboard.mjs` | palette-ui |
| 定位跳转 / 功能入口 | `app/src/App.tsx`、`app/src/components/ChatView.tsx` | chat-jump |
| 服务端搜索测试 | `server/test/message-search.test.ts`（必要时修 `server/src/db.ts`） | server-tests |
| E2E 与文档 | `scripts/test-search.mjs`、本文件、`KEYBOARD_SPEC.md`、`BUGFIXES.md`、`APP_README.md`、`FEATURE_VERIFICATION.md`、`features.json` | e2e-docs |

## 7. 验收标准

1. `node scripts/build.mjs && tsc -p app/tsconfig.json --noEmit && tsc -p server/tsconfig.json --noEmit` 全绿。
2. `node --test server/test/*.test.ts`：**262 / 262 通过**（其中新增 `server/test/message-search.test.ts` 26 项）。
3. `scripts/test-keyboard.mjs` **63 / 63 通过**（含更新后的搜索面板断言）。
4. 新增 `scripts/test-search.mjs`（独立端口 / 独立 DB / 冻结 static）**51 / 51 通过**，覆盖：
   - 主页点搜索框 → 输入只在历史消息里出现的关键词 → 出「聊天记录」分组；
   - 点结果 → 打开会话、目标消息可见并带 `.message-highlight`；
   - 搜「主题」→ 命中「设置」功能项并打开设置弹窗；
   - 无结果空态、Esc 关闭、焦点归还；
   - 手机 390×844 点按可用、无横向溢出；深色主题截图；
   - 全程 0 条 pageerror / console error。
5. 不破坏既有行为：⌘K、IME 保护、焦点归还、滚动锁、手机单栏、深色 / 毛玻璃主题、
   会话列表与聊天页所有既有回归。

## 8. 验证记录（2026-11-11 实跑）

环境：`.cache/search-e2e-dist` 冻结构建 + 独立服务 `PORT=18973` + 全新库 `.data/search-e2e.db`
（脚本自带构建 / 起服 / 清库 / 关服生命周期，全程不接触 8788 演示服务与 `.data/dev.db`）。

```bash
# 静态产物（脚本发现缺失时会自动构建；改过源码用 SEARCH_E2E_REBUILD=1）
BUILD_OUT=.cache/search-e2e-dist node scripts/build.mjs

# 全局搜索 E2E（默认自起 18973 独立服务 + 全新 .data/search-e2e.db，跑完自动关掉）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-search.mjs

# 既有回归
node --test server/test/*.test.ts
BASE_URL=http://127.0.0.1:18978 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-keyboard.mjs
```

| 项 | 结果 | 说明 |
|---|---|---|
| `scripts/test-search.mjs` | **51 / 51 通过** | 独立端口 / 独立库 / 冻结 static；重复运行全绿（最近一次日志 `.cache/search-e2e-last.log`） |
| 浏览器错误 | 0 条 | 桌面 + 手机 + 深色三个页面上下文合计 0 pageerror / 0 console error（忽略 favicon） |
| `node --test server/test/*.test.ts` | **262 / 262 通过** | 含 `server/test/message-search.test.ts` 26 项（助手会话 / 退群过滤 / LIKE 转义 / limit / 标题与摘要；拉黑过滤在 2026-11-12 单向拉黑改造时已移除，见 §8.4） |
| `scripts/test-keyboard.mjs` | **63 / 63 通过** | 更新后的搜索面板分组 / 聊天记录骨架行与命中行 / 键盘选中同步断言 |
| 构建 + 类型检查 | 全绿 | `scripts/build.mjs`、`tsc -p app`、`tsc -p server`（由各并行任务与 lead 复核） |

E2E 覆盖（全部真实断言）：

1. HTTP 预置：林一 → 苏晚发唯一关键词历史消息，再发 110 条普通消息把它挤出最新 100 条窗口（距最新 110 条），
   服务端全局搜索只命中 1 条且标题 / 摘要正确；
2. 桌面 1440×960：点侧栏搜索框 → 空查询分组（会话 / 功能、无聊天记录组、10 条上限）→ 输入关键词先出骨架行
   → 「聊天记录」分组、`data-kind="message"` + `data-message-id`、摘要 `<mark>` 高亮、页脚「1 个结果」
   → 点结果打开苏晚会话 → 目标消息滚入视野带 `.message-highlight` → 走窗口加载（30 条 ≤ 51，不含最新消息）
   → 约 2s 高亮自动移除；
3. 焦点：Esc 关闭面板后焦点归还侧栏搜索框；
4. 功能召回：搜「主题」命中「设置」并 Enter 打开设置弹窗 / Esc 关闭；搜「聊天背景」命中功能项；
5. 键盘：搜「周末」得到「会话 + 聊天记录」混合结果，↑↓ 在两段之间移动且 `aria-activedescendant` 同步；
   输入法组词（`isComposing`）期间 ↑↓ / Enter 不触发；
6. 无结果空态 + 页脚「0 个结果」+ 清空按钮恢复 10 条；空结果不是请求失败（无错误行）；
7. 手机 390×844：点搜索框 → 搜到聊天记录 → 点结果单栏进聊天页定位高亮，面板与聊天页均无横向溢出；
8. 深色外观（`localStorage.paopao-appearance=dark`）：面板实际底色 `rgb(28, 28, 30)`、聊天记录仍命中。

截图（`shots/search-*.png`，10 张）：

`search-01-palette-empty.png`、`search-02-desktop-message-hit.png`、`search-03-desktop-jump-highlight.png`、
`search-04-feature-settings.png`、`search-05-feature-chat-background.png`、`search-06-keyboard-mixed.png`、
`search-07-empty.png`、`search-08-mobile-palette.png`、`search-09-mobile-jump.png`、`search-10-dark-palette.png`。

### 8.1 落地实现细节（与 §2–§4 契约一致）

| 实现点 | 实测 / 代码落点 |
|---|---|
| 面板 | `app/src/components/SearchPalette.tsx`：220ms 防抖（`MESSAGE_DEBOUNCE_MS`）、请求序号防串台、组词期间不发请求；聊天记录一次取 30 条（`MESSAGE_FETCH_LIMIT`）、最多展示 4 条（`MESSAGE_VISIBLE_LIMIT`）；分组顺序 会话 → 聊天记录 → 功能 |
| 结果行 | 聊天记录行 `data-testid="palette-message-item"`、`data-kind="message"`、`data-message-id` / `data-conversation-id`；骨架行 `palette-messages-loading`、失败行 `palette-messages-error`；标题 `.palette-group-title` 文案「聊天记录」 |
| 跳转 | `app/src/App.tsx` `openMessageHit`：距最新 < 100 条走最新一页，否则 `fetchMessages(id, { before: hitSeq + 26, limit: 51 })` 取命中前后窗口；`ChatView.tsx` 按 `focusMessageId` 用 `[data-message-id]` 找节点，`scrollIntoView({block:"center"})` + `.message-highlight`，2s 后移除并回调 `onFocusMessageDone` |
| 功能入口 | `App.tsx` `paletteActions` 15 项（管理员多审核中心），`label + hint + keywords` 大小写不敏感召回 |
| 后端 | `GET /api/search/messages` → `server/src/db.ts: searchMessages`：只搜当前用户可读会话（助手 / 群聊直读；拉黑不再影响读取与搜索，2026-11-12 起）、LIKE 转义、排除已撤回 / 仅自己删除、按时间倒序 + limit（1–100） |

### 8.2 已知限制

- **关键词只匹配消息保存下来的文本**：文本 / 投票正文按内容匹配；图片、语音、文件、表情按消息里的占位描述匹配，
  不做 OCR、语音转写或文件内容全文检索，也没有数据库全文索引（`LIKE` 查询，数据量大时需换 FTS）。
- **单次只展示最新命中的 30 条中的前 4 条**：服务端按时间倒序返回，更早的命中需要再加词缩小范围；
  面板一次最多 10 条结果（会话 ≤4 / 聊天记录 ≤4 / 功能 ≤3），不会一次性铺开所有命中。
- **定位窗口约命中前后 25 条**：跳过去后仍可继续向上翻更早记录；目标消息在这期间被撤回 / 删除时只放弃高亮，
  不弹错误（符合 §3.4）。
- **没有按日期跳转、没有聊天头部会话内搜索、没有搜索历史 / 高亮上下条切换**：这些不在本次范围内。
- 搜索面板每次打开不保留上次查询（既有键盘规格决定的，减少上次状态干扰）。

### 8.3 Lead 复核与上线（2026-11-11 16:00-16:10）

| 项 | 结果 |
|---|---|
| Lead 独立复跑 `scripts/test-search.mjs`（自带独立 18973 服务 + 全新库） | **51 / 51 通过**，0 pageerror / console error |
| Lead 独立复跑 `scripts/test-keyboard.mjs`（独立 18975 + 全新库） | **63 / 63 通过**（含聊天记录分组、骨架行、键盘选中同步） |
| Lead 独立端到端探针（`.cache/lead-search-verify.mjs`，独立 18976） | **21 / 21**：历史关键词（被 130 条新消息挤出最新一页）→ 聊天记录组 → 点击 → 窗口加载 51 条 → 滚入视野 + `.message-highlight` → 约 2s 移除；搜「主题」→ 设置、搜「壁纸」→ 聊天背景；空态；手机 390×844 无横向溢出且可点结果跳转；全程 0 报错 |
| 高亮定位时序实测 | 点击后 51ms 出现 `.message-highlight`，159ms 内滚到可视区（CSS `scroll-behavior: smooth` 动画完成），无「先闪一下最新消息」 |
| `node --test server/test/*.test.ts` | **262 / 262 通过**（含新增 26 项消息搜索契约） |
| 上线 | `bash scripts/deploy.sh` 发布：`dist/` → `dist-release/`，公网 8787 重启后 `/api/version` 与首屏均指向新构建；提醒中心 v0.9.22「全局搜索：主页搜索栏能搜聊天记录了」已发布给全体用户 |
| 公网 8787 浏览器复验 | 9/9：旧构建搜「周末」0 结果 → 新构建出现「会话 / 聊天记录」分组、摘要命中、点结果定位高亮，0 报错 |
| 本机 8788 开发实例 | 原进程是早前主题调试遗留（静态目录指向 `dsh-scratchpad/themes-dist` 冻结构建）；已用同一 `.data/glass-dev.db` 重启并改指 `dist/`，浏览器复验 9/9 通过 |

### 8.4 拉黑语义更新（2026-11-12，单向拉黑）

- 背景：拉黑从「双向都发不了消息、会话消失」改成微信式单向（契约见 [BLOCK_SPEC.md](BLOCK_SPEC.md)）：
  拉黑者仍可发消息，被拉黑者不能发；**双方会话、历史、搜索都不再受拉黑影响**。
- 服务端 `searchMessages` 删除「拉黑会话过滤」：可见性只看会话读取权限（成员 / 退群 / 清空水位），
  与 `assertConversationReadable` 保持同一口径；**退群过滤保留**，其余规则（LIKE 转义、limit、摘要、
  助手标题、撤回 / 仅自己删除 / 系统消息排除）不变。
- `server/test/message-search.test.ts` 的「拉黑后双方都搜不到」用例改为「拉黑后双方都还能搜到」；
  2026-11-12 本机复跑：该文件 26 / 26、服务端全量 **372 / 372 通过、0 fail**（见 [BLOCK_SPEC.md](BLOCK_SPEC.md) §6.6）。
