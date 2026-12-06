# 通话铃声与后台来电提醒

状态：**已实现（2026-11-11）**。用户要求：「通话添加提示音，不在浏览器页面可以接到电话。」

代码位置：客户端 `app/src/callAlerts.ts`（Web Audio 铃声引擎、前瞻调度、多标签页选主、系统通知 / 标题闪烁编排）、
`app/src/hooks/useCallAlerts.ts`（监听 1:1 / 群通话状态）、`app/src/notifications.ts`（`NotifyPrefs.callAlerts`、`notifyIncomingCall`）、
`app/src/App.tsx`（接入）、`app/src/components/SettingsModal.tsx`（设置开关）；
桌面版 `electron/main.ts`（来电通知独立分组、Dock 弹跳、`autoplayPolicy`）、`electron/preload.ts`（通知桥）。
测试：`scripts/test-call-alerts.mjs`（`pnpm test:call-alerts`）。

## 1. 目标

- 来电会响铃：1:1 语音 / 视频和被邀请的群语音 / 群视频都会响，铃声用 Web Audio 实时合成，不依赖任何音频文件
- 页面不在前台时也能接到：切到别的标签页、别的软件、窗口失焦，或桌面版窗口隐藏 / 最小化时，额外弹系统通知并闪烁标签页标题
- 点通知直接回到泡泡接听：浏览器聚焦页面，macOS 桌面版把窗口带到前台并打开对应会话，Dock 图标同时弹跳
- 同一账号只响一次：多个标签页用 Web Locks 选出主标签页，接听 / 拒接 / 挂断 / 超时后立即停铃并撤掉通知
- 「通话提醒」开关单独控制：默认开启，和「消息提醒」总开关互不影响，关掉消息提醒也不漏接电话

## 2. 产品行为

「页面在前台」时只响铃 + 页面内来电界面；一旦用户离开页面（所有标签页和桌面版窗口都不在前台），
才叠加后台提醒：系统通知 + 标签页标题闪烁。后台提醒的目的是「把人叫回来」，不是替代铃声。

| 场景 | 表现 |
|---|---|
| 正在看页面（窗口聚焦） | 响铃；页面内来电界面显示在最上层；不弹系统通知、不闪标题 |
| 切到别的标签页 | 继续响铃；弹一次系统通知，标签页标题闪烁「📞 苏晚 来电」；回到泡泡后通知和闪烁自动收掉 |
| 切到其他软件 / 浏览器窗口失焦 | 同上。浏览器用 Web Notification，桌面版走 macOS 通知中心 |
| 窗口最小化 / 桌面版 ⌘W 隐藏 | 同上；桌面版 Dock 图标 critical 弹跳，点通知恢复窗口并直接显示来电界面 |
| macOS 桌面版 | 来电通知单独分组（`paopao-call`），Dock 图标弹跳直到用户回到泡泡；`autoplayPolicy=no-user-gesture-required` 保证窗口在后台 / 隐藏时铃声照常播 |
| 群语音 / 群视频 | 所有不忙的群成员都会被邀请响铃（更明亮的琶音）；通知标题是「📞 产品组：视频通话」，正文是「林一 邀请你加入 · 点击回到泡泡接听」。发起时不在线的成员收 Web Push，上线后由服务端补送 `gcall:incoming`（见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)） |
| 接听 / 拒绝 / 挂断 / 超时 | 立即停铃（0.12s 淡出）；撤掉通知、停止标题闪烁、停止 Dock 弹跳；通话记录照旧写入会话 |
| 同一账号多设备 / 多标签页 | 只有 Web Locks 选出的主标签页响铃和弹通知；任意标签页在前台时不重复弹通知；同一账号其他设备接听 / 拒接后，本机立刻停铃并撤通知 |

补充规则：

- 「页面在前台」的判断：浏览器看 `document.visibilityState === "visible" && document.hasFocus()`；
  桌面版以主进程的 `BrowserWindow.isFocused() / isVisible() / isMinimized()` 为准（macOS 上渲染进程的
  `document.hasFocus()` 在窗口刚启动 / 隐藏时并不可靠）。
- 多标签页用 BroadcastChannel 互报活跃状态（2 秒心跳、6 秒过期），任意标签页在前台都算「用户在看泡泡」。
- 来电提醒关闭时只显示页面内来电界面：不响铃、不弹通知、不闪标题、不弹 Dock；接听 / 拒接照常可用。
- 通知只发一次：同一次呼叫只尝试投递一条通知，循环铃声不会反复弹；用户回到页面后通知自动撤掉。

## 3. 铃声设计

### 3.1 三套音型

| 场景 | 音型 | 节奏 | 音量 / 音色 | 说明 |
|---|---|---|---|---|
| 1:1 来电（语音 / 视频） | 两声「叮咚」：E5 → B5，一轮里响两次 | 循环，每轮 2.8 秒 | 正弦波，增益 0.10–0.15 | 像电话铃声，短促、容易被注意到 |
| 群语音 / 群视频来电 | 上行琶音：C5+G5 → D5+A5 → E5+C6 | 循环，每轮 3 秒 | 三角波 + 纯五度 / 小六度双音叠加，更明亮 | 和 1:1 一耳朵分开，避免「以为是自己的电话」 |
| 自己呼出（1:1 呼叫中 / 响铃中；群通话发起后等待成员加入） | 450Hz 单音 | 每 3.2 秒一声，每声 0.9 秒 | 增益 0.045，约为来电铃声的 1/3 以下 | 回铃音，低音量提示「正在呼叫」，不盖住环境声 |
| 接通 / 通话中 | 无 | — | — | 接听立即停铃，通话过程中不再有铃声 |

接听、拒绝、挂断、呼叫超时、同一账号其他设备处理这几种结束路径都会停铃；三种铃声同一时间只会响一种。

### 3.2 合成与调度：Web Audio，不加载音频文件

- 铃声全部用 Web Audio 程序合成：`OscillatorNode`（正弦 / 三角波）+ `GainNode` 包络，
  没有 mp3 / wav 文件，不受静态资源加载、跨域和网络影响；
- 每个音都有快速起音（约 12ms 指数上升到峰值）+ 指数衰减，听起来像铃声而不是刺耳的蜂鸣；
  oscillator 播完自动断开；
- 复用同一个 AudioContext；停止时 master gain 在 0.12 秒内淡出再断开，避免「啪」的爆音；
- **前瞻调度（lookahead）**：调度器每 500ms 把未来 **20 秒**的音符按 `period` 提前排进
  AudioContext 时间轴。后台标签页的 `setInterval` 被浏览器节流到 1 秒一次也没关系——
  定时器只负责「补排未来」，真正发声时间由 AudioContext 时钟决定，所以不会断音；
- 幂等：同一种铃声重复调用不会叠加；停止后清 interval、取消已排程的增益并断开节点，反复变化的
  React 状态不会留下残音；
- `<html>` 上写 `data-call-alert` 状态：`ringing`（来电响铃中）/ `ringback`（回铃中）/ 空串（无声），
  供样式和自动化测试观察（见第 7 节）。

### 3.3 自动播放解锁

- 浏览器的自动播放策略要求先有用户手势。AudioContext 创建时可能是 `suspended`，页面在首次
  `pointerdown` / `keydown` / `touchstart` 时 `resume()`——登录、点任何按钮、打字都会解锁；
- 桌面版 `BrowserWindow` 设置 `autoplayPolicy: "no-user-gesture-required"`，窗口隐藏 / 最小化时也能起铃；
- 页面刚加载、用户还没进行任何点击 / 按键时，浏览器可能拦截自动播放，此时铃声可能不响（后台通知仍在），
  见第 8 节。

## 4. 后台送达矩阵

| 能力 | 浏览器（`pnpm dev` / 公网页面） | macOS 桌面版（`泡泡.app`） |
|---|---|---|
| 铃声 | Web Audio 合成；页面在后台时靠提前 20 秒的调度继续播 | 同左，`autoplayPolicy` 放行，窗口隐藏 / 后台也能播 |
| 系统通知通道 | Web Notification API | preload 桥 → 主进程 `Notification` → macOS 通知中心 |
| 通知权限 | 需要用户允许；进入泡泡后的第一次点击 / 按键、或首次打开「通话提醒」开关时顺手申请；被拒绝时只能响铃 + 闪标题 | 跟随「系统设置 → 通知 → 泡泡」，不需要网页授权 |
| 通知标题（1:1） | 「📞 苏晚 来电」 | 同左 |
| 通知正文（1:1） | 「语音通话 · 点击回到泡泡接听」/「视频通话 · 点击回到泡泡接听」 | 同左 |
| 通知标题（群） | 「📞 产品组：语音通话」/「📞 产品组：视频通话」 | 同左 |
| 通知正文（群） | 「林一 邀请你加入 · 点击回到泡泡接听」 | 同左 |
| 通知是否出声 | 铃声正常播放时静音（`silent: true`），避免两个声音叠加；铃声被浏览器自动播放策略拦住（AudioContext 没能 running）时通知不静音（`silent: false`），用系统提示音兜底 | 同左：铃声正常时静音，铃声没响时通知用系统提示音兜底 |
| 是否覆盖消息通知 | 每次呼叫用唯一 tag，不和同会话的消息通知互相覆盖 | 独立分组 `paopao-call`，通知 id 是 `paopao-call-<会话 id>`，和消息通知并存 |
| 点击通知 | `window.focus()` + 打开对应会话；来电界面本来就盖在最上层 | 恢复 / 显示并聚焦窗口 + 打开对应会话，同时停止 Dock 弹跳 |
| 撤销时机 | 接听 / 拒绝 / 挂断 / 超时 / 同一账号其他设备处理 / 用户回到页面 / 关闭开关时 `close()` | 同上，主进程 `clear(conversationId)` 一并清掉消息通知和来电通知并停止 Dock 弹跳 |
| Dock / 图标 | 无 | Dock 图标 `critical` 弹跳，直到用户回到泡泡 |
| 多标签页 | Web Locks 选主，只有主标签页响铃 + 弹通知 | 同左（渲染进程内逻辑一致） |

### 4.1 多标签页选主

- Web Locks 锁名 `paopao:call-alert-leader`（`exclusive`）：第一个打开的标签页拿到锁，成为**主标签页**，
  负责所有铃声和系统通知；其他标签页只显示页面内来电界面，安静不响；
- 主标签页关闭 / 刷新时 Web Locks 自动释放、排队等待的标签页接替响铃；当前 E2E 覆盖「选主」与「接听同步停铃」，
  未覆盖「关闭 leader 后其余标签页接替响铃」这一场景，列为后续补测项；
- 没有 Web Locks 的老浏览器退化为「每个标签页都响」：不丢功能，但可能一屋子的标签页一起响。

### 4.2 活跃标签页探测与通知时机

- BroadcastChannel `paopao:call-alerts`：每个标签页 2 秒一次心跳上报 `active`，失焦立刻上报 `inactive`；
  超过 6 秒没心跳视为已经离开；
- 来电期间每 2 秒重新判断一次要不要弹通知：任意标签页（或桌面版窗口）在前台 → 收掉通知与标题闪烁；
  全部不在前台 → 补弹一次通知（每次呼叫只尝试一次，不会刷屏）；
- 桌面版窗口是否在前台由主进程通过 `paopao:window:state` 广播（`focused && visible && !minimized`），
  比渲染进程自己判断可靠。

### 4.3 标题闪烁

- 页面失焦且没有其他标签页在前台时，`document.title` 在原标题和来电文案之间每 1 秒交替：
  1:1 是「📞 苏晚 来电」，群通话是「📞 产品组 通话」；
- 用户回到页面 / 接听 / 拒接 / 挂断后立即恢复原标题，不留残影；
- 通知和标题闪烁是「额外提醒」：页面内来电界面始终在最上层，点通知 / 切回标签页就能直接接听。

## 5. 设置与持久化

设置 →「消息提醒」→ **通话提醒** 开关：

- 默认开启。开启时的说明文案：桌面版「来电响铃；窗口在后台时弹系统通知，点通知回到泡泡接听」，
  浏览器「来电响铃；页面不在前台时弹系统通知，点通知回到泡泡接听」；
  关闭后显示「已关闭：来电不响铃、不弹通知，只在页面内显示来电界面」。
- 持久化在 localStorage 的 `paopao:notification-prefs`，字段 `callAlerts`（布尔，默认 true）；
  它和消息提醒的 `enabled` / `sound` / `wakeScreen` 存在同一个对象里，但**语义互相独立**：
  关闭「消息提醒」总开关不影响来电响铃和来电通知。
- 浏览器里勾选开关时，如果通知权限还是 `default`，顺手调 `Notification.requestPermission()`；
  进入泡泡后的第一次点击 / 按键也会顺手申请一次（只申请一次），已允许 / 已拒绝不会重复请求。
  权限被拒时提示「浏览器通知权限未开启：页面在后台时只能响铃，看不到来电通知」。
- 关闭开关立即生效：停铃、撤通知、停止标题闪烁与 Dock 弹跳；来电界面仍然显示，不影响接听 / 拒接。
- 设置只存本机（与消息提醒相同），换设备 / 换浏览器需要重新设置。
- 桌面版的「息屏 / 锁屏也提醒」沿用「消息提醒」里的同一项：用户在锁屏或长时间无输入时，
  来电通知会把屏幕点亮（`caffeinate -u`），让通知出现在锁屏上。
- **离线来电提醒（Web Push）**：「设置 → 通知」里单独一行开关，页面的通话提醒之外再给一条推送兜底；
  和「通话提醒」互补（页面内响铃 vs 系统推送）。设计行为与开启方式见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)，
  是否可用取决于部署与浏览器 / 服务端推送配置（不代表所有环境已验证可用）。

## 6. 实现文件

| 文件 | 作用 |
|---|---|
| `app/src/callAlerts.ts` | 铃声引擎（三套 pattern + 20 秒前瞻调度）、多标签页选主（Web Locks）、活跃探测（BroadcastChannel）、系统通知与标题闪烁编排、`html[data-call-alert]` 状态、生命周期清理 |
| `app/src/hooks/useCallAlerts.ts` | 把 1:1 / 群通话的状态翻译成提醒指令：来电 → 响铃；自己呼出（calling / ringing）→ 回铃音；结束 → 停止 |
| `app/src/notifications.ts` | `NotifyPrefs` 增加 `callAlerts`；新增 `notifyIncomingCall`（`kind: "call"`、桌面独立分组、浏览器 `requireInteraction`、`close()` 撤销） |
| `app/src/App.tsx` | 接入 `useCallAlerts`，传 1:1 / 群通话状态与设置项 |
| `app/src/components/SettingsModal.tsx` | 「消息提醒」区的「通话提醒」开关、浏览器通知权限申请与提示 |
| `electron/main.ts` | 来电通知独立分组 `paopao-call` + 独立 id、Dock `critical` 弹跳与停止、点击通知恢复窗口并打开会话、`autoplayPolicy: "no-user-gesture-required"` |
| `electron/preload.ts` | 通知桥（`kind: "call"` 透传） |
| `scripts/test-call-alerts.mjs` | Playwright 回归：铃声状态、后台通知、标题闪烁、多标签选主、设置开关、桌面版路径 |

调用关系：

```text
1:1 通话状态（useCall.call） ─┐
群通话状态（useGroupCall.call）┴→ useCallAlerts → callAlerts.startIncomingAlert / startRingbackAlert
                                                     ├→ Web Audio 铃声（前瞻 20s 调度）
                                                     ├→ BroadcastChannel / Web Locks / 窗口焦点 → 是否后台
                                                     ├→ 系统通知：桌面版 preload 桥 / 浏览器 Web Notification
                                                     ├→ document.title 闪烁
                                                     └→ <html data-call-alert="ringing|ringback|">
```

## 7. 测试

新增 Playwright 回归 `scripts/test-call-alerts.mjs`：

```bash
# Playwright 回归（需要 Playwright + Chromium；命令见 package.json 的 test:call-alerts）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" pnpm test:call-alerts

# 等价写法
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-call-alerts.mjs
```

> 本轮「离线来电 / 上线补送 / Web Push」相关回归不在这份脚本里，见
> `scripts/test-call-offline-answer.mjs`、`scripts/test-call-offline.mjs` 与 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md) §9。

覆盖以下场景（以 `scripts/test-call-alerts.mjs` 实际断言为准）：

1. 1:1 来电（语音 / 视频）：页面内来电界面可见、`html[data-call-alert="ringing"]`、AudioContext 已排程音符；
2. 1:1 呼出：回铃音（`data-call-alert="ringback"`），接通 / 挂断后状态清空、不再有声；
3. 群通话被邀请：响铃（`ringing`），系统通知标题带群名、正文带发起人；
4. 页面失焦（浏览器）：系统通知只发一次、标题在来电文案与原标题间闪烁，回到页面后通知撤销、标题恢复；
5. 接听 / 拒绝 / 挂断 / 超时：铃声立即停止、`data-call-alert` 清空、通知撤销；
6. 同一账号开两个标签页：只有选出的主标签页响铃；另一个标签页在前台时不重复弹通知；
7. 设置开关：关闭后不响铃 / 不弹通知 / 不闪标题，`paopao:notification-prefs.callAlerts` 持久化；
   关闭「消息提醒」总开关不影响通话提醒。

<!-- TEST-EVIDENCE:START -->
**正式 Playwright 回归（`scripts/test-call-alerts.mjs`，`pnpm test:call-alerts`）**：**67 / 67 通过，耗时 71.8–73.8s
（两次独立实跑）**——Lead 实跑 73.8s、独立验证者实跑 71.8s；test-author 连续 3 次 67/67 全绿（exit 0）。
浏览器 0 pageerror / console error。脚本自带独立服务（默认端口 18902 + 全新 SQLite 库）与 dist 快照，
不影响 8787 上正在跑的服务。

覆盖 7 组：① 1:1 前台来电响铃 + 来电界面 + 接听 / 挂断停铃 + 回铃音；② 拒接后双方停铃、呼叫方看到拒绝；
③ 后台系统通知（标题「📞 林一 来电」、正文含「点击回到泡泡接听」、tag 前缀 `paopao-call-`、
`requireInteraction=true`、`silent` 为布尔）+ 标题闪烁两种状态采样 + 回到页面通知 close、标题恢复；
④ 点通知（触发桩实例的 onclick）打开来电人会话；⑤ 设置「通话提醒」关闭后不响铃 / 不弹通知 / 不闪标题、
localStorage `callAlerts=false`、刷新后仍关、重新开启恢复；⑥ 群来电（三角波群铃 42 个排程 +
通知「📞 周末小分队：视频通话」、拒绝后停止）；⑦ 同账号双标签：两页都有来电界面、仅 1 页 `data-call-alert="ringing"`、
通知总数 1、页面 1 接听后另一页立即停铃。

截图：`shots/call-alerts-01-incoming-foreground.png`、`shots/call-alerts-02-notification-opened-chat.png`、
`shots/call-alerts-03-settings-call-alerts.png`、`shots/call-alerts-04-group-incoming.png`、
`shots/call-alerts-05-multitab-b1.png`、`shots/call-alerts-05-multitab-b2.png`；
独立验证者另重拍清晰版设置页 `shots/call-alerts-verify-settings.png`（含「通话提醒 / 离线来电提醒」开关）。
`call-alerts-03` 的截图逻辑已加 `animations: "disabled"` 后重跑，路径不变。

> 说明：无头浏览器无法验证真实 macOS 通知中心 UI / Dock 弹跳，通知、焦点、铃声都是注入桩 / 探针验证
> 「调用参数和时机」（响铃状态以 `html[data-call-alert]` 为准）。

**Electron 通知 dry-run（Lead 手动验证，非正式 Playwright 脚本）**：`node scripts/build-desktop.mjs` 后用产物
跑真实主进程 dry-run，后台（窗口 blur / hide）来电时收到 `kind=call` 通知，标题「📞 苏晚 来电」、
正文「语音通话 · 点击回到泡泡接听」、`windowFocused=false`；接听后主进程日志清掉 `paopao-call-<会话 id>`。
Lead 手动 dry-run **7 / 7 通过**；独立验证者用真实主进程另做补证 **9 / 9 通过**。
桌面版设置页的「通话提醒」开关见 `shots/call-alerts-03-settings-call-alerts.png` / `shots/call-alerts-verify-settings.png`。

**服务端**：本功能未改 `server/src`；独立验证复跑全量 `node --test server/test/*.test.ts` **300 / 300 通过**，
此前并行会话 WIP 期间出现的 2 条顺序相关超时未复现（属并行会话临时现象，已随该 WIP 收尾消失）。
<!-- TEST-EVIDENCE:END -->

## 8. 已知限制

- **本功能只覆盖页面内 / 页面在后台的提醒**：页面完全关闭或电脑睡眠时，本模块的铃声、系统通知和标题闪烁都不工作，
  需要靠离线推送兜底（Web Push / APNs，见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md) 与设置里的「离线来电提醒」）；
  离线推送是否可用取决于部署与浏览器 / 服务端推送配置，**不在本功能范围内，也不代表所有环境已验证可用**；
  要做到「关机也能像电话一样接到」仍需 APNs / FCM / CallKit 等原生能力。
- **iOS Safari 标签页内不支持 Web Notification**：iPhone / iPad 上标签页内只能响铃 + 标题闪烁；
  iOS 16.4+ 需要「添加到主屏幕」以 PWA 打开才支持 Web Push，手机浏览器切到后台后铃声和计时器也可能被系统挂起。
- **自动播放可能被拦截**：页面刚加载、用户还没进行任何点击 / 按键时，浏览器可能拒绝启动 AudioContext，
  铃声可能不响（此时系统通知仍会照常弹，并**出声兜底**）；点一下页面或重新进入后恢复。
- **系统勿扰 / 静音决定最终效果**：macOS 专注模式、系统静音、通知样式都会影响铃声和通知是否出现，
  泡泡不能绕过系统设置。
- **后台标签页的铃声依赖 Web Audio 提前调度**：极端省电模式 / 浏览器休眠标签页时，20 秒前瞻窗口之外
  可能延迟；桌面版性能更好（`backgroundThrottling: false`）。
- **群通话对离线成员靠推送 / 上线补送**：发起时不在线的成员会收到 Web Push，响铃期内上线会被补送邀请并能加入；
  错过响铃窗口就无法再收到这次邀请（没有独立的「迟到加入」入口）。
- 多标签页选主只在同一浏览器 / 同一桌面版进程内生效：不同设备各自响铃，直到其中一台接听 / 拒接后
  通过通话信令同步停止。

## 9. 相关文件

- 实现：`app/src/callAlerts.ts`、`app/src/hooks/useCallAlerts.ts`、`app/src/notifications.ts`、
  `app/src/App.tsx`、`app/src/components/SettingsModal.tsx`、`electron/main.ts`、`electron/preload.ts`
- 测试：`scripts/test-call-alerts.mjs`
- 文档：[APP_README.md](APP_README.md)（功能清单 / 测试 / 关键设计）、[NOTIFICATIONS.md](NOTIFICATIONS.md)（通知链路与设置）、
  [BUGFIXES.md](BUGFIXES.md)（本次需求与改动记录）、[CHAT_MUTE_SPEC.md](CHAT_MUTE_SPEC.md)（免打扰与提醒的关系）、
  [REMINDERS.md](REMINDERS.md)（提醒中心同类系统通知）、[CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)（离线来电 / Web Push 兜底与边界）
