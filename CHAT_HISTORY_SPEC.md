# 聊天记录翻页 · 实现说明

状态：**已实现（2026-11-11）**。打开会话从「只加载最近 50 条、更早的看不到」
改成「先加载最近 100 条，滚到顶部继续往前翻」，一直可以翻到这段聊天的最早一条。

代码位置：`server/src/db.ts`（`getMessages` 游标与 `hasMore`）、
`server/src/http.ts`（`before` / `limit` 参数校验）、`app/src/api.ts`（`fetchMessages`）、
`app/src/App.tsx`（每个会话的翻页状态与合并）、
`app/src/components/ChatView.tsx`（顶部入口、滚动触发、视野锚定）、
`app/src/styles.css` / `app/src/apple.css`（入口样式）。
测试：`server/test/api.test.ts`、`scripts/test-chat-history.mjs`。

## 1. 问题

服务端本来就保存着全部消息（没有过期 / 条数上限），但客户端打开会话时只请求一次、
不传 `limit`，服务端默认给 50 条：

- 演示数据里林一和苏晚的会话有 100 多条，打开聊天却只能看到最近 50 条；
- 更早的消息没有任何入口，用户会以为「聊天记录只存了这么点」；
- 服务端其实早就有 `before` 游标，只是客户端从来没用过。

## 2. 规则

| 项 | 值 |
|---|---|
| 首屏 | 最近 **100 条**（`MESSAGE_PAGE_SIZE`，也是服务端单页上限） |
| 继续往前 | 以当前最早一条的 `seq` 作为 `before` 游标，每页再拉 100 条 |
| 触发方式 | 滚到距顶部 120px 以内并继续往上滚；或点顶部「查看更早的消息」 |
| 到底 | 服务端 `hasMore=false` 后不再请求，顶部换成原来的开场提示 |
| 视野 | 旧消息插到上面后保持当前阅读位置，不会跳回顶部 |
| 合并 | 按 `clientMsgId` / `id` 去重，按 `seq` 升序；已加载的旧消息不会被刷新覆盖 |
| 错误 | toast「更早的聊天记录加载失败」，入口保留，可以再点一次重试 |

## 3. 接口

`GET /api/conversations/:id/messages`

| 参数 | 说明 |
|---|---|
| `limit` | 可选，默认 100；服务端压到 1–100，传 500 也只给 100 |
| `before` | 可选，向上翻页游标（`seq` 必须 > 0）；非法值返回 400 `before 不合法` |
| `after_seq` | 断线补拉，行为不变（按 `seq` 升序，最多 100 条） |

响应：

```json
{ "messages": [ ... ], "hasMore": true }
```

`hasMore` 由「多查一条」判断：查询 `limit + 1` 条，多出来的那条不返回，
只用来告诉客户端前面还有没有。这样不用额外 `COUNT(*)`，也不受撤回墓碑影响。

`getMessagesAfter`（断线补拉）保持返回数组，由客户端自己循环拉到空页为止，不额外加字段。

## 4. 客户端细节

- **只认「往上滚」**：进入会话落底、新消息贴底、补页后还原位置都会改变 `scrollTop`
  并触发 `scroll` 事件；如果只看「距顶部很近」就会在刚打开时误触发翻页，而且会连环翻页。
  现在记录上一次 `scrollTop`，只有本次位置更小（手指/滚轮/Home 键往上）才触发自动加载。
- **视野锚定**：请求前记下 `scrollHeight` 和 `scrollTop`；旧消息渲染后，
  用 `scrollHeight` 的增量把 `scrollTop` 加回去，并临时关掉 `scroll-behavior: smooth`，
  避免「从顶部慢慢滑回来」。翻页时刚好来新消息也优先保持视野。
- **首屏落底不再平滑**：第一次拿到消息直接 `scrollTop = scrollHeight`，
  不播放从顶部滑到底部的动画，也不会经过顶部触发翻页。
- **缓存**：只有**成功从服务端拉过一页历史**的会话（`historyLoadedRef`）才允许直接复用；
  没有翻页状态时按缓存条数推断（正好一页才认为前面可能还有）。通话结束后的强制回拉会保留已经翻出来的旧消息。
- **切换会话**：重置滚动位置和翻页状态，不同会话的 `hasMore` 互不影响。
- **到底提示**：`hasMore=false` 时才显示「你们的故事从一句晚安开始 / 群聊开始了 / 开始聊天吧」，
  未翻到底时用「查看更早的消息」代替，避免把「还有更多」说成「聊天刚开始」。

## 5. 测试

服务端（`server/test/api.test.ts`，`pnpm test`）：

- 新建会话发 105 条：默认页 100 条、`hasMore=true`、按 `seq` 升序；
- `limit=500` 仍然只返回 100 条；
- 用 `before` 以 40 条一页往前翻，不重复、不越界，最后一页 `hasMore=false`；
- 总共正好翻到 105 条，最早一条是第 1 条；
- `before=abc / 0 / -3` 全部返回 400。

浏览器（`scripts/test-chat-history.mjs`，需要独立测试数据库）：

```bash
PORT=8796 DB_PATH=.data/history-paging-test.db node server/src/index.ts &
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" BASE=http://127.0.0.1:8796 \
  node scripts/test-chat-history.mjs
```

覆盖：首屏 100 条且最后一条是最新消息、顶部出现入口、点入口翻到 200 条后滚动位置不跳回顶部、
滚到顶部自动补到 224 条、入口消失并露出最早一条和开场提示、桌面 1440px 与手机 390px
都能翻页；同时检查页面无 console error / pageerror。

![翻到底后能看到最早的消息与开场提示](shots/chat-history-paging.png)
![手机端同样能翻到最早一条](shots/chat-history-paging-mobile.png)

## 6. 还没做的

- 没有虚拟列表：翻出来的消息会一直留在 DOM 里。演示数据几百条没问题，
  单会话上万条时需要按窗口渲染，否则滚动和内存都会变重。
- 没有「跳到某天 / 按关键词搜索聊天记录」；也没有服务端全文索引。
- 没有本地消息缓存：每次打开会话仍要等一次网络往返（弱网下打开慢）。
  现在至少失败会明确提示并可重试，不会看起来像「聊天记录没了」。

## 7. 加载失败 / 超时兜底（2026-11-12 补充）

用户报障：「点开好友聊天框却显示不出来之前的聊天内容」，截图里只剩刚发的一条。
排查结论：**服务端数据完整**（该会话 726 条，接口直连 100 条正常），是打开会话时
`GET /api/conversations/:id/messages?limit=100`（约 30KB）走公网 Cloudflare 隧道
超过 15 秒没传完，被客户端超时中断；旧实现超时后不重试、页面只弹 3.2 秒 toast、
消息区退回空白（还会显示「开始聊天吧」，更像记录被清空）。

更隐蔽的是：失败后只缓存了几条实时消息，`openConversation` 的
「服务端最新 seq <= 缓存 seq → 直接复用」快速路径会把它当成「已加载」，
**切走再切回来永远不再拉历史**，只能整页刷新。

规则：

| 项 | 值 |
|---|---|
| 单页超时 | 聊天记录单独放宽到 **20 秒**（`HISTORY_FETCH_TIMEOUT_MS`），其它接口维持 15 秒 |
| 超时重试 | 只对聊天记录 GET 打开 `retryOnTimeout`：超时后自动再试一次（最多 2 次请求，最坏约 40 秒） |
| 失败态 | 消息区显示「聊天记录加载失败，网络有点慢」+「重新加载」按钮；不显示「开始聊天吧」，不弹转瞬即逝的 toast |
| 重试 | 点「重新加载」强制重拉（`openConversation(conv, true)`）；成功后失败态消失 |
| 缓存快速路径 | 只有 `historyLoadedRef` 里的会话才允许复用缓存；失败后只领先实时消息的会话，切走再切回来会重新拉 |
| 消息保留 | 拉历史期间已发出 / 发送失败的消息（pending / failed）替换时保留，不会被这一页覆盖丢 |
| 退出登录 | 同时清空 `historyLoadedRef` 与失败态 |

代码位置：`app/src/api.ts`（`RequestOptions.retryOnTimeout`、`HISTORY_FETCH_TIMEOUT_MS`）、
`app/src/App.tsx`（`historyLoadedRef`、`messageLoadError`、`retryConversationHistory`）、
`app/src/components/ChatView.tsx`（`history-error` 重试入口）、`app/src/styles.css` / `app/src/apple.css`。

测试：`scripts/test-chat-history-resilience.mjs`（自带独立服务 / 端口 18987 / 独立库与静态产物）：

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  node scripts/test-chat-history-resilience.mjs
```

24 条断言：正常首屏 100 条 + 翻到底 + 已加载会话不重复请求；网络失败 / 超时（20s × 2 次请求）
后的失败态与「重新加载」恢复；失败后发消息再切走切回会重新拉历史；手机 390×844 失败态在可视区、
按钮可点、无横向溢出；全程 0 pageerror / console error。

![历史加载失败时的重试入口](shots/history-load-error.png)
![手机端历史加载失败](shots/history-load-error-mobile.png)
- 每页固定 100 条，没有按屏幕高度自适应；弱网下翻一页会有一点等待。
- 只覆盖文本和已有消息类型，不改变撤回墓碑、已读回执、断线补拉的语义。
