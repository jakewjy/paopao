# 泡泡功能验证报告

> 2026-11-11 10:25。验证对象：当前工作区代码（含并行落地的 P1 后端与表情包管理）。
> 每个浏览器用例都用**全新 SQLite 库**启动服务；不改业务代码，只重新构建了 `dist/`。
> 验证脚本为一次性脚本，结论与证据都在本文和 `shots/verify-*.png`。
>
> **2026-11-11 16:10 追加**：主页「全局搜索 → 聊天记录 → 点结果定位高亮」已实现并通过独立 E2E
> （`scripts/test-search.mjs` 51/51、`scripts/test-keyboard.mjs` 63/63、服务端测试 262/262），
> 本文中搜索相关的缺口已按当前实现更新，追加证据见 §9。

## 结论

| 范围 | 结果 |
|---|---|
| 构建与类型检查 | ✅ 通过（server / app 均无 TS 错误） |
| 服务端测试 | ✅ **139 / 139** 通过 |
| 核心聊天回归 | ✅ 撤回、字数上限、历史翻页、消息可靠性、文件、表情包均通过 |
| 新增表情包管理 | ✅ 打开、新建表情包、封面、持久化都可用 |
| **P1 后端接口** | ✅ **10 / 10** 通过 |
| **P1 前端入口** | ⚠️ Phase 1 已接：引用、回应、编辑、收藏、仅自己删除、主页全局搜索（聊天记录 + 定位高亮）；转发、投票、会话内搜索、草稿、多标签仍缺 |
| 多标签通知去重 | ❌ 两个标签页各弹一次 |
| 通知权限被拒降级 | ❌ 只累计未读，没有页面内提示 |
| IndexedDB / Web Push | ❌ 未实现 |
| **线上 8787 环境** | ✅ 已停掉 09:17 的旧进程并由 supervisor 用当前代码重绑；`/api/favorites`、`/api/sticker-packs`、`/api/search/messages` 均 200，front/back 已一致 |

## 1. 构建与自动化测试

```text
node scripts/build.mjs                         ✅
tsc -p server/tsconfig.json --noEmit           ✅
tsc -p app/tsconfig.json --noEmit              ✅
node --test server/test/*.test.ts              139 pass / 0 fail
```

> 2026-11-11 下午追加复跑：`node --test server/test/*.test.ts` 现为 **262 pass / 0 fail**（新增消息搜索 26 项等），
> `tsc -p app` / `tsc -p server` 仍为 0 错误（见 §9）。

## 2. 核心聊天回归（浏览器）

| 用例 | 结果 | 说明 |
|---|---|---|
| 消息撤回 `test-recall-ui.mjs` | ✅ | 双方墓碑、会话预览都变成「撤回一条消息」 |
| 字数上限 `test-text-limit.mjs` | ✅ | 桌面 + 390px 手机端都通过 |
| 历史翻页 `test-chat-history.mjs` | ✅ | 首屏 100 → 按钮 200 → 滚顶 224，视野不跳 |
| 消息可靠性 `test-message-reliability.mjs` | ✅ | 失败重试、队列删除、断线补拉全部通过 |
| 文件消息（`test-files.mjs` 副本） | ✅ 主链路 | PDF/XLSX/MP4 收发、下载字节一致、`.exe` 拦截都通过；脚本最后一步 390px 截图因旧脚本找不到被隐藏的会话项而中断，不是功能失败 |
| 表情包 `test-stickers.mjs` | ✅ | 内置/自定义发送、对方接收、手机端通过 |

## 3. 新表情包管理（本轮新增）

| 检查 | 结果 |
|---|---|
| 表情面板 →「管理表情包」 | ✅ 打开「我的表情包」 |
| 新建表情包 + 上传图片 + 封面 | ✅ 创建成功，toast「表情包已创建」 |
| 刷新后仍在 | ✅ 重新登录后包和封面都在 |

![新建表情包成功](shots/verify-sticker-pack.png)

## 4. P1 后端接口：10 / 10 通过

用两个演示账号在全新库上直接走 HTTP：

| # | 接口 | 结果 |
|---|---|---|
| 1 | 引用回复 | ✅ `replyTo.messageId` / 预览快照正确 |
| 2 | 表情回应 | ✅ 添加计数 1→取消 0，对方 `mine=false` |
| 3 | 编辑 + 历史 | ✅ 内容更新、`editedAt` / `editCount`、旧文进 `message_edits` |
| 4 | 收藏 | ✅ 收藏后出现在 `/api/favorites`，再点取消 |
| 5 | 仅自己删除 | ✅ B 看不到、A 仍能看到 |
| 6 | 转发 | ✅ 消息复制到群聊，内容正确 |
| 7 | 群投票 | ✅ 创建、投票、取消、结束（`closedAt`） |
| 8 | 定时消息 | ✅ 创建、列表、取消 |
| 9 | 消息搜索 | ✅ 关键词命中会话内消息 |
| 10 | 定时到点投递 | ✅ 65 秒后自动出现在聊天记录 |

> 注意：这一轮 P1 后端**没有仓库内自动化测试**，本次验证用的是一次性脚本；上面 10 项是当前代码的真实结果。

## 5. P1 前端：Phase 1 已补，其余仍缺

> 2026-11-11 10:56 更新：引用 / Reaction / 编辑 / 收藏 / 仅自己删除已经接入并通过
> `scripts/test-p1-ui.mjs`；下面保留当时发现的缺口作为 Phase 2 清单。

在 1440×960 的 App 里逐项找：

| 功能 | 前端现状 |
|---|---|
| 引用回复 | ✅ 菜单「引用」+ 输入框/气泡引用条 + 点击定位（2026-11-11 补） |
| 表情回应 | ✅ 菜单常用 emoji + 气泡聚合胶囊 + 取消（2026-11-11 补） |
| 编辑消息 | ✅ 仅自己的文本；弹层编辑 +「已编辑」（2026-11-11 补） |
| 收藏 / 仅自己删除 | ✅ 菜单收藏切换；仅自己删除二次确认（2026-11-11 补） |
| 转发 / 多选 | ❌ 没有多选工具栏 |
| 群投票 | ❌ 输入区没有「投票」入口 |
| 聊天搜索 | ⚠️ 主页搜索栏已支持跨会话聊天记录搜索 + 点结果定位高亮（2026-11-11 补，`scripts/test-search.mjs`）；聊天头部仍没有会话内搜索按钮 |
| 草稿持久化 | ❌ 输入草稿后切走再回来，输入框是空的 |
| 定时发送 | ❌ 没有入口 |
| 多标签选主 | ❌ `app/src/multitab.ts` 存在但没有任何地方 import |
| IndexedDB 缓存 | ❌ `indexedDB.databases()` 返回空 |
| Service Worker / Web Push | ❌ `getRegistrations()` 返回 0 |

消息菜单实际内容（证据）：

![消息菜单只有撤回](shots/verify-p1-menu.png)

更严重的是：后端已经会写入 `type=poll` 的消息，但前端 `MessageType` 没有 `poll`，消息列表把它当普通文本渲染，群聊里会看到：

```json
{"pollId":"p_9fcfd7fa-051a-449c-a204-db2037da0d31"}
```

![投票消息显示成 JSON](shots/verify-poll-raw.png)

## 6. 通知与多标签

同一账号开两个标签，另开苏晚发一条消息：

```text
tab1  [{ title: "苏晚", tag: "paopao-c_lin_su" }]
tab2  [{ title: "苏晚", tag: "paopao-c_lin_su" }]
```

两个标签各调用一次 `new Notification`，没有选主/去重。浏览器可能靠相同 `tag` 折叠视觉，但声音和系统调用都会重复。

浏览器通知权限为 `denied` 时：

```text
permission = denied
toast = []
unread badge = 1
```

没有页面内提示，也没有 `document.title` 闪烁；只有未读红点。`P1_GAP_ANALYSIS.md` 里写的「通知权限被拒降级 ✅ 页面内未读 + 标题闪烁」不成立。

## 7. 线上 8787 环境：已恢复一致

验证时发现端口 8787 的监听进程 PID `89181` 是 **09:17:45** 启动的旧版本，
supervisor 从 10:11 起每 5 秒尝试重拉但一直 `EADDRINUSE: 8787`。
当时旧后端对新接口全部 404，和已重建的前端不匹配。

已用 SIGTERM 停掉旧进程，supervisor 在 10:25:52 用当前代码重绑 8787（PID `93894`），实测：

```text
GET /api/favorites            200
GET /api/sticker-packs        200
GET /api/search/messages?q=... 200
```

`dist-release/` 与 `dist/` 的 `app.js` 哈希一致（`c73cccb...`），新表情包管理代码在
`chunk-L7ISU4RK.js` 里，线上前端和后端现在都是当前版本。

## 8. 建议的下一步

1. **接 P1 前端**：`api.ts` 里客户端函数已经齐了，但 `ChatView` / `App` 没调用；按「消息菜单 → 引用/回应/编辑/收藏/删除 → 投票卡片 → 搜索面板 → 草稿」的顺序接。（2026-11-11 更新：引用/回应/编辑/收藏/仅自己删除与主页全局搜索已接，投票卡片、会话内搜索、草稿仍缺。）
2. **补 P1 回归测试**：目前 P1 后端零测试，前端零入口；至少把本次 10 项 API 验证固化成 `scripts/test-p1-api.mjs`。（2026-11-11 更新：消息搜索已补 `server/test/message-search.test.ts` 26 项，全仓 262 项；其余 P1 接口仍是一次性脚本验证。）
3. **多标签与通知降级**：把 `multitab.ts` 真正接进 App，选主标签页发通知；权限被拒时给页面内提示。

## 9. 追加验证：主页全局搜索 → 聊天记录 → 定位高亮（2026-11-11 下午）

背景：用户要求「主页那个搜索框能搜聊天记录」。原实现只用它匹配会话名 / 最后一条消息摘要 / 功能名
（KEYBOARD_SPEC 里记作「摘要级」已知限制）；后端 `GET /api/search/messages` 与 `api.searchMessages()` 早已存在但前端零调用。

| 项 | 结果 | 证据 |
|---|---|---|
| 搜索面板聊天记录分组 | ✅ | 输入历史关键词先出骨架行，再出「聊天记录」分组；结果行带 `data-kind="message"` / `data-message-id`，摘要含 `<mark>` 高亮；空查询不发请求、不显示该组 |
| 点结果定位高亮 | ✅ | 打开目标会话（苏晚），命中消息滚到视野中央并带 `.message-highlight`，约 2s 自动移除；命中消息距最新 110 条时走「命中前后窗口」加载（30 条 ≤ 51，不含最新消息） |
| 功能入口同义词 | ✅ | 搜「主题」命中「设置」并 Enter 打开设置弹窗、Esc 关闭；搜「聊天背景」命中对应功能项 |
| 键盘 / 输入法 | ✅ | 会话 + 聊天记录混合结果 ↑↓ 移动且 `aria-activedescendant` 同步；组词期间 ↑↓ / Enter 不触发；Esc 关闭后焦点归还侧栏搜索框 |
| 无结果 / 清空 | ✅ | 随机串 → `palette-empty` + 页脚「0 个结果」，无请求失败行；清空按钮恢复 10 条完整列表 |
| 手机 390×844 | ✅ | 点搜索框 → 搜聊天记录 → 点结果单栏进聊天页定位高亮；面板与聊天页均无横向溢出 |
| 深色外观 | ✅ | `paopao-appearance=dark` 下面板实际底色 `rgb(28, 28, 30)`，聊天记录仍正常命中 |
| 浏览器错误 | ✅ 0 条 | 桌面 + 手机 + 深色三个上下文 0 pageerror / 0 console error（忽略 favicon） |
| 自动化 | ✅ 51 / 51 | `scripts/test-search.mjs`（独立 18973 服务 + 全新 `.data/search-e2e.db` + `.cache/search-e2e-dist` 冻结构建，重复运行全绿） |
| 后端契约 | ✅ 262 / 262 | `node --test server/test/*.test.ts`；新增 `server/test/message-search.test.ts` 26 项（含修复的两个真实缺陷：文件传输助手命中导致整接口 400、拉黑会话搜索结果泄漏） |
| 键盘回归 | ✅ 63 / 63 | `scripts/test-keyboard.mjs`（含更新后的搜索面板断言） |

截图：`shots/search-01-palette-empty.png` … `shots/search-10-dark-palette.png`（10 张，清单见 [SEARCH_SPEC.md](SEARCH_SPEC.md) §8）。
已知限制：只匹配消息保存的文本、无全文索引 / OCR / 语音转写；服务端一次最多 30 条、面板展示前 4 条；
定位窗口约命中前后 25 条；没有按日期跳转与会话内聊天头部搜索。

## 10. 追加验证：通话提速 + 离线可接听（2026-11-11 下午）

> 验证对象：本轮「通话提速 + 在线/离线来电 + Web Push」改动（当前工作区代码）。
> 独立构建产物（`BUILD_OUT=/tmp/t4-dist`）+ 独立端口与临时 SQLite 库 + Playwright fake media，
> 不碰用户正在使用的 8787/8788。详细设计、协议和边界见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)。

| 检查 | 命令 | 结果 |
|---|---|---|
| 构建 | `BUILD_OUT=/tmp/t4-dist node scripts/build.mjs` | ✅ 通过 |
| 类型检查 | `tsc -p server/tsconfig.json --noEmit` / `tsc -p app/tsconfig.json --noEmit` | ✅ 0 错误 |
| 服务端测试 | `node --test server/test/*.test.ts` | ✅ **300 / 300** 通过（含 calls-offline 5 项、push 9 项） |
| 离线接听 E2E | `T4_STATIC_DIR=/tmp/t4-dist node scripts/test-call-offline-answer.mjs` | ✅ **24 / 24** |
| 通话回归 | `BASE_URL=http://127.0.0.1:18996 node scripts/test-call.mjs` | ✅ **46 / 46**（第 7 节改新语义） |
| 离线首次登录 | `node scripts/test-call-offline.mjs`（自起 18997 服务） | ✅ **8 / 8** |
| 群通话回归 | `BASE_URL=http://127.0.0.1:18996 node scripts/test-group-call.mjs` | ✅ **12 / 12** |
| 最小化回归 | `BASE_URL=http://127.0.0.1:18996 node scripts/test-call-minimize.mjs` | ✅ **30 / 30** |

关键验证点：

1. **对方离线时呼叫不再报错**：主叫界面保持「正在呼叫」并显示「对方不在线，已发送来电提醒…」+「对方打开泡泡后会自动响铃，可以直接接听」，不再被 409 关掉；
2. **协议字段**：主叫收到 `call:ringing.peerOffline=true` 且 `ringExpiresAt` 是未来时间；被叫上线补送收到 `call:incoming.offline=true`，`callId` 与主叫一致；
3. **上线补送能接听**：被叫重新打开页面（同 context 保留 token）或首次登录后立刻出现来电界面，点接听后双方 `.call-overlay.active`、PeerConnection `connectionState=connected`、音视频双向收发字节 > 0；挂断后双方界面关闭并留下「视频通话 + 通话时长」记录；
4. **提速预热**：登录后未点通话就已请求 `/api/rtc-config`；用 `RTC_CONFIG_FILE` 指向临时静态 TURN 时，首呼 PeerConnection 的 `iceServers` 已包含 `turn:`（E2E 自动断言）；
5. **回归**：群视频 / 群语音 mesh、通话最小化浮窗、忙线/互打、拒接/取消全绿，说明群通话并行协商与响铃计时改动没有破坏原行为。

截图：`shots/call-offline-answer-01-caller-offline-waiting.png`、`-02-callee-incoming.png`、
`-03-active-caller.png`、`-04-active-callee.png`、`-05-record.png`；
`shots/call-offline-firstlogin-01…04.png`；`shots/call-check-07-offline-waiting.png`、
`-08-offline-incoming.png`、`-09-offline-record.png`。

未覆盖：真实 Web Push 投递（无头浏览器无法验证 macOS 通知中心 / 点通知打开 App）、真实设备锁屏与唤醒、
CallKit / VoIP Push 等原生通道、服务端重启丢响铃的运行时行为（已作为已知边界写入文档）；
推送 payload/TTL/404-410/订阅校验由 `server/test/push.test.ts` 覆盖，超时/未接/群离线补送由
`server/test/calls-offline.test.ts` 覆盖。

对应公告：`features.json` 里为本次改动加的条目「打电话不用等对方在线：离线来电保留、上线补送 + Web Push」
（`spec: CALL_OFFLINE_SPEC.md`，5 条用户文案）已由 `sync-features.mjs --auto` 发布为 **v0.9.26**（2026-11-11 16:55），
`sync-features --discover` 复查为 0 个未公告候选；`CALL_ALERTS_SPEC.md` 里「没有 Web Push 服务端推送」的旧结论已同步更新。

## 11. 追加验证：转聊天记录（合并转发）（2026-11-11 傍晚）

> 验证对象：本轮「转聊天记录」改动（当前工作区代码）。独立构建产物（`.cache/chat-record-e2e-dist`）+
> 独立端口 18981 + 临时 SQLite 库，不碰用户正在使用的 8787 / `.data/paopao.db`。
> 设计、数据形状与边界见 [CHAT_RECORD_FORWARD_SPEC.md](CHAT_RECORD_FORWARD_SPEC.md)。

| 检查 | 命令 | 结果 |
|---|---|---|
| 构建 | `BUILD_OUT=.cache/chat-record-e2e-dist node scripts/build.mjs` | ✅ 通过 |
| 类型检查 | `tsc -p server/tsconfig.json --noEmit` / `tsc -p app/tsconfig.json --noEmit` | ✅ 0 错误 |
| 服务端测试 | `node --test server/test/*.test.ts` | ✅ **342 / 342** 通过（含 chat-record 7 项） |
| 转聊天记录 E2E | `pnpm test:chat-record` | ✅ **110 / 110** 项通过，0 pageerror / console error |
| 截图 | — | ✅ `shots/chat-record-card.png`、`shots/chat-record-viewer.png`、`shots/chat-record-mobile.png` |
| 部署上线 | `bash scripts/deploy.sh` | ✅ **v0.9.31**（build `mwc04z1m-uh1sp0`，2026-11-11 18:54），公告已发布 |
| 线上验收 | 8787 / `paopao0515.com`（同一实例） | ✅ 首页 bundle 含 `chat-record-card`、接口返回 400「请选择要转发的消息」；真实账号多选 3 条 → 转给陈默 → 卡片标题「林一和谦哥的聊天记录」（备注名生效）→ 查看器 3 条发送者 + 时间 08:49 / 17:51 / 17:55，0 页面错误 |

关键验证点：

1. 多选 3 条消息（含一张图片）→「转聊天记录」→ 选陈默：toast「已把 3 条消息转成聊天记录」，请求
   `/api/conversations/:id/messages/forward-record` 返回 200，聊天里出现一张卡片（标题
   「林一和苏晚的聊天记录」、3 行「发送者：内容」预览、共 3 条、查看全部）；
2. 接收方陈默打开会话看到同一张卡片，点开后查看器按天分组，**每条都有发送者名字（林一 / 苏晚 / 林一）
   和 HH:MM 时间**，图片真实加载（无 `.media-error`）；会话列表预览「［聊天记录］林一和苏晚的聊天记录」；
3. 苏晚撤回原图片消息后：原图接口 404、原消息变「已撤回」，但陈默刷新后记录里 3 条内容逐字节不变、
   图片仍能加载（媒体在转发生成时复制）；记录里不会出现「已撤回」占位；记录本身不可撤回；
4. 手机 390×844 打开查看器：bottom sheet 页脚「关闭」可见、内容可滚动到底、无横向溢出；390×560 短视口下
   同样可滚到底、页脚固定；
5. 服务端契约（`server/test/chat-record.test.ts`）另覆盖：群聊标题用群名、超过 50 条截断、跨会话/非成员/
   已撤回/不可转发类型全部拒绝、WS 实时广播、客户端伪造 `chat_record` 类型会被降级成普通文字。

顺带修复：验收时发现小游戏「泡泡龙」封面类名 `.bubble-art` 与聊天气泡材质类同名，导致所有文字气泡塌成 0 高；
已把小游戏类名加 `mini-` 前缀，详见 [BUGFIXES.md](BUGFIXES.md)。
