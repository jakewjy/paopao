# 通话提速 + 离线可接听 · 技术方案与验收说明

状态：**已实现并验证（2026-11-11）**。实现文件：服务端 `server/src/realtime.ts`（离线来电队列、上线补送、响铃超时）、
`server/src/push.ts`（Web Push）、`server/src/db.ts`（`push_subscriptions` 表）、`server/src/http.ts`（`/api/push/*`）、
`server/src/rtc.ts`（`RTC_CONFIG_FILE` 静态 TURN 配置）；客户端 `app/src/hooks/useCall.ts`、`app/src/hooks/useGroupCall.ts`、
`app/src/rtc.ts`（`prewarmIceServers`）、`app/src/components/CallOverlay.tsx`（离线等待文案）、`app/src/types.ts`、
`app/src/push.ts`、`app/public/sw.js`、`app/src/components/SettingsModal.tsx`（离线来电提醒开关）、`app/src/App.tsx`（接入）。
测试：`scripts/test-call-offline-answer.mjs`（新增，`pnpm test:call-offline-answer`）、`scripts/test-call-offline.mjs`（重写）、
`scripts/test-call.mjs`（第 7 节改为新语义）、`server/test/calls-offline.test.ts`、`server/test/push.test.ts`。
文中数字/字段已按实现核对；实测结果见第 9 节。

需求原文：
> 电话功能和视频通话功能应该加快。还有就是不在线用户为什么不能接听电话？你修改一下，让不在线用户也可以接听电话。

## 1. 目标

1. **提速**：1:1 语音/视频从按下呼叫到接通更快，尤其是第一次呼叫（跨 NAT 时常常要临时拿 TURN 凭证）；
   群通话多方协商改为并行，不因为等设备/等媒体而串行等待。
2. **离线可接听**：呼叫不在线的用户不再直接报错。服务端保留来电（1:1 离线被叫 90 秒、在线被叫 60 秒，
   群通话 60 秒），对方在响铃期间上线（打开 App、断线重连）就立刻收到来电界面并可以接听；超时记为未接来电。
3. **Web Push 兜底**：App/页面关闭时，已开启「离线来电提醒」的用户能收到系统级来电通知，
   点通知打开 App 接听；未开启或浏览器不支持时，走「上线后补送来电」的兜底。

非目标（本轮不做，见第 8 节）：真正的系统级电话（CallKit / VoIP Push / 安卓厂商通道）、未接来电中心、响铃通话持久化。

## 2. 问题根因（改前代码核对）

| 现象 | 根因 |
|---|---|
| 呼叫离线用户直接失败 | `server/src/realtime.ts` 的 `inviteCall()`：`if (!this.isOnline(peer.id)) throw new AppError(409, "对方不在线，暂时无法呼叫");`，客户端收到 `call:error` 后把通话界面关掉 |
| 上线后也收不到刚才的来电 | `handleConnection()` 只发 `ready` / `presence:init`，服务端内存里的响铃通话不会补送 |
| 离线被叫没有更长的等待窗口 | `sweepCalls()` 统一 60s 超时，没有「离线被叫留更久」的概念 |
| 呼叫方 60s 自己挂断 | `useCall.startCall()` 里写死 `window.setTimeout(..., 60_000)` 取消呼叫，没有用服务端的响铃截止时间 |
| 第一次呼叫慢/跨 NAT 失败 | `app/src/rtc.ts` 只在 `startCall()` 时后台 `refreshIceServers(true)`，第一次 `RTCPeerConnection` 常常还没拿到 TURN 凭证 |
| 群通话接通慢 | `useGroupCall` 在 `gcall:accepted` 里先 `await ensureMedia()` 再给每个成员建 PeerConnection 发 offer，串行等设备 |
| App 关闭后完全收不到来电 | 没有 Web Push，`app/public/sw.js` 只有空的 fetch 处理器 |

## 3. 协议变更（服务端 ↔ 客户端）

原则：**只增不改**。新增字段可选，老客户端忽略它们也不会崩；已有事件的语义保持不变。

### 3.1 1:1 通话

`call:ringing`（服务端 → 主叫）新增字段：

```jsonc
{
  "type": "call:ringing",
  "callId": "call_...",
  "peer": { /* User */ },
  "callType": "audio",           // "audio" | "video"
  "peerOffline": true,            // 新增：发起时对方是否离线
  "ringExpiresAt": 1730000000000  // 新增：服务端响铃截止时间（epoch ms = createdAt + 对应超时）
}
```

`call:incoming`（服务端 → 被叫）新增字段：

```jsonc
{
  "type": "call:incoming",
  "callId": "call_...",
  "conversationId": "conv_...",
  "callType": "video",
  "fromUser": { /* User（按被叫自己设置的备注显示） */ },
  "offline": true               // 新增：true = 对方离线时发起、上线后补送的来电；在线来电不带该字段
}
```

保持不变：`call:accept` / `call:reject`（可带 `reason:"busy"`）/ `call:end`（客户端 → 服务端）、
`call:accepted` / `call:rejected` / `call:ended` / `call:error`（服务端 → 客户端）、
`webrtc:offer` / `webrtc:answer` / `webrtc:ice`（双向转发）。

### 3.2 群通话

- `gcall:incoming`（服务端 → 被邀请成员）新增可选字段 `offline: true`，表示上线后补送的群通话邀请。
- 邀请范围从「在线且不忙的成员」改为「所有不忙的其它成员」：在线成员立即收 `gcall:incoming`，
  离线成员收 Web Push；只有群里确实没有其它可邀请成员时才 409（当前文案「当前没有其他成员在线」）。
- 群响铃超时 `GCALL_RING_TIMEOUT_MS`（默认 60000），只在「只有发起人加入、且从没有人加入过」时生效。
- 其它群通话语义不变：后加入的成员 accept 后，会给已加入成员逐个发 offer，已加入成员走 `gcall:offer` 回 answer。

## 4. 响铃与超时规则（已按实现核对）

| 场景 | 服务端响铃时长 | 环境变量（默认值） | 超时结果 |
|---|---|---|---|
| 1:1 呼叫在线被叫 | 60 秒 | `CALL_RING_TIMEOUT_MS`（60000） | 主叫收 `call:ended {reason:"timeout"}`；被叫在线也收；写 `missed` 通话记录 |
| 1:1 呼叫离线被叫 | 90 秒 | `CALL_OFFLINE_RING_TIMEOUT_MS`（90000） | 同上；若被叫全程离线（`deliveredAt` 为空）另发一条「未接来电」Web Push |
| 群通话（只有发起人） | 60 秒 | `GCALL_RING_TIMEOUT_MS`（60000） | 结束群房间并写 `missed` 群通话记录 |
| 已接通后一方断线 | 10 秒宽限 | `CALL_DISCONNECT_GRACE_MS`（10000） | 宽限内重连继续通话；否则按「通话中断」结束（`interrupted` 记录），媒体本来走 P2P 不受 WS 影响 |
| 客户端本地取消 | 到服务端下发的截止时间 | — | 主叫发 `call:end` 并显示「对方没有接听」 |

实现细节：

- `sweepCalls()` 每 5 秒扫一次，超时值每次从环境变量即时读取（测试可以设成 1200ms 之类的小值）。
- `call:ringing.ringExpiresAt = createdAt + 对应超时`，离线被叫更长；客户端 `useCall` 用它 `armRingTimeout`
  覆盖本地计时（旧服务端没有该字段时按 60s、离线 90s 兜底），保证 90s 的离线来电不会被客户端提前挂断。
- 主叫界面在对方离线时副标题显示「对方不在线，已发送来电提醒…」，下面带小字
  「对方打开泡泡后会自动响铃，可以直接接听」（`data-testid="call-offline-hint"`），并继续等待到截止时间。

## 5. 上线补送（离线接听的核心兜底）

被叫的 WebSocket 连上时（打开 App / 断线重连），在 `presence:init` 之后立刻 `deliverPendingCalls()`：

1:1 通话——遍历内存里 `status === "ringing" && to === userId` 的通话：

- 跳过已经过期的（交给 `sweepCalls` 收尾，避免补送一个马上消失的来电）；
- 补发 `call:incoming`，带 `offline: true`，`fromUser` 仍按被叫的备注显示；
- 首次送达记 `call.deliveredAt = Date.now()`（用来判断「全程离线才发未接推送」）。

群通话——`invited` 含该用户、但 `joined` 不含该用户时补发 `gcall:incoming`（带 `offline: true`、
群名、群色、成员数、已加入人数），被叫 accept 后照常给已加入成员发 offer。

补送只发给新连上的这条连接；同一账号其它设备本来就在线，发起时已经收到过，不会重复推。
服务端重启会丢掉内存里的响铃通话（与现有行为一致，见第 8 节）。

## 6. Web Push 兜底

定位：页面关闭 / App 在后台时叫醒用户的**兜底通道**，不替代页面内来电界面；页面内接听体验仍是主路径。

### 6.1 服务端模块 `server/src/push.ts`

```ts
export function isPushEnabled(): boolean;
export function getPushPublicKey(): string | null;
export function savePushSubscription(db: DB, userId: string, sub: PushSubscriptionInput): void;
export function removePushSubscription(db: DB, userId: string, endpoint: string): void;
export async function sendTestPush(db: DB, userId: string): Promise<number>; // 返回成功条数
export function notifyCallPush(db, { toUserId, fromUser, callType, conversationId, callId?, groupName? }): void;
export function notifyMissedCallPush(db, { toUserId, fromUser, callType, conversationId, groupName? }): void;
```

- `notify*` 是 fire-and-forget（内部 async + catch + `pendingTasks` 收尾），推送失败/很慢绝不阻塞或拖垮通话主流程。
- VAPID 密钥：优先环境变量 `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`；
  否则首次使用时生成并持久化到 `.data/push.json`（权限 0600，结构 `{publicKey, privateKey, subject}`；
  测试可用 `PUSH_CONFIG_FILE` 指到别处）。
- 初始化失败只打日志，`isPushEnabled()` 返回 false，其余功能不受影响。
- 推送返回 404 / 410 时删除该 subscription（浏览器已取消订阅），其它错误保留。
- TTL 常量：`PUSH_TTL_CALL = 120`、`PUSH_TTL_MISSED = 600`、`PUSH_TTL_TEST = 60`（秒）。

### 6.2 DB 表（`server/src/db.ts` SCHEMA）

```sql
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);
```

helper：`listPushSubscriptions` / `upsertPushSubscription`（同 endpoint 换账号登录时改 user_id）/
`deletePushSubscriptionByEndpoint` / `deletePushSubscriptionById`。

### 6.3 HTTP 路由（`server/src/http.ts`）

| 方法与路径 | 说明 |
|---|---|
| `GET /api/push/config` | `{ enabled, publicKey }`，前端判断能否开启 |
| `POST /api/push/subscribe` | body `{ endpoint, keys: { p256dh, auth } }`，按登录用户保存（校验 https + 非空） |
| `POST /api/push/unsubscribe` | body `{ endpoint }`，删除订阅 |
| `POST /api/push/test` | `{ ok, sent }`，发一条测试通知 |

### 6.4 推送 payload（已按实现核对）

```jsonc
// 来电（1:1）
{ "kind": "call", "title": "📞 苏晚 来电", "body": "邀请你视频通话 · 点击打开泡泡接听",
  "callId": "call_...", "conversationId": "...", "callType": "video", "tag": "paopao-call-<callId>" }
// 来电（群通话，标题用群名，不带 📞）
{ "kind": "call", "title": "周末小分队 群视频通话", "body": "邀请你加入群视频通话 · 点击打开泡泡接听", ... }
// 未接来电
{ "kind": "missed-call", "title": "未接来电 · 苏晚", "body": "视频通话 · 点击打开泡泡回拨",
  "conversationId": "...", "callType": "video", "tag": "paopao-missed-<conversationId>" }
// 测试
{ "kind": "message", "title": "苏晚", "body": "在干嘛呢", "conversationId": "...",
  "tag": "paopao-<conversationId>", "url": "/?c=<conversationId>", "silent": false }
// 测试（2026-11-12 起推送同时覆盖来电和新消息，测试文案同步更新）
{ "kind": "test", "title": "泡泡推送测试", "body": "离线提醒已开启（来电 + 新消息）", "tag": "paopao-test" }
```

### 6.5 Service Worker（`app/public/sw.js`）

- `push`：解析 payload → `self.registration.showNotification(title, { body, tag, icon, badge,
  requireInteraction: kind === "call", data: { url: "/", ...payload } })`；解析失败也必须显示兜底「泡泡」通知
  （不 `showNotification` 时浏览器可能撤销推送权限）。
- `notificationclick`：`event.notification.close()`；优先 `clients.matchAll({type:"window", includeUncontrolled:true})`
  找同源窗口 `focus()`，并 `postMessage({type:"paopao:open-conversation", conversationId, url})` 让页面切到对应会话
  （消息推送点击回到会话；来电点击后服务端会补送这次来电，可直接接听）；没有窗口时 `clients.openWindow(data.url ?? "/")`，
  消息推送的 url 是 `/?c=<会话 id>`，页面启动后按 `c` 参数打开会话。
- 保留原有 install / activate / fetch 逻辑（不缓存静态资源）。

### 6.6 客户端与设置入口（`app/src/push.ts`、`app/src/components/SettingsModal.tsx`）

- `pushSupported / getPushState / enablePush / disablePush / refreshPushSubscription / sendTestPush`；
  `enablePush()` 在用户手势里调 `navigator.serviceWorker.ready` → `pushManager.subscribe` →
  带 `Authorization: Bearer <localStorage.paopao_token>` 上报服务端。
- 登录 / 换账号后静默 `refreshPushSubscription()`：浏览器可能清理过旧订阅、或订阅需要改归属到当前账号；没授权时保持安静。
- 设置路径：**设置 →「消息提醒」→「离线来电提醒」**（「通话提醒」下面一行）：
  - 开 → 申请通知权限 + 订阅 + 上报；关 → 取消订阅；
  - 说明文案示例：「开启后 App/页面关闭也能收到来电通知；点通知打开泡泡接听」；权限被拒 / 不支持时给明确提示；
  - 同一行有「发送测试推送」（浏览器且已开启时显示）；
  - 桌面 Electron 壳里开关禁用，提示「桌面版已内置系统通知：窗口关闭后仍会弹来电提醒」。

## 7. 提速措施（已按实现核对）

1. **ICE/TURN 预热**：`App.tsx` 在拿到 `me.id` 后调用 `prewarmIceServers(me.id)`（内部按账号去重、不 await 阻塞 UI），
   第一次点通话时 `getIceServers()` 已包含服务端下发的 TURN；实测首呼 `RTCPeerConnection.getConfiguration().iceServers`
   里已有 `turn:` 配置（E2E 用 `RTC_CONFIG_FILE` 指向临时静态 TURN 验证）。
2. **提前建连 + 离线时跳过无效 offer**：主叫在收到 `call:ringing`（拿到 callId）时立刻 `createOffer + setLocalDescription`
   把 offer 提前送到被叫；被叫来电阶段缓存 offer，点接听后直接 setRemote + answer。摄像头/麦克风与信令并行启动，
   设备就绪后 `replaceTrack` 挂到已协商的 sender 上，不需要重新协商。
   对方离线时**不提前发 offer/ICE**（服务端转发不出去会丢），等 `call:accepted` 后再发；并用 `nudgeOffer`
   在 1.5 秒没等到 answer 时带 ICE restart 补发一次，避免卡在「正在接通」。
3. **主叫响铃计时**：用服务端 `ringExpiresAt` 替代写死的 60s（离线来电 90s 不被客户端提前挂断）。
4. **群通话并行协商**：`gcall:accepted` 不再 `await ensureMedia()` 才发 offer，改成先建 audio/video transceiver 发
   offer/answer，媒体后台就绪后 `replaceTrack` 挂到所有连接；共享屏幕、后加入成员、静音/摄像头开关行为保持不变。
5. 附带：未接 / 被拒 / 取消的通话记录支持「回拨」（单聊记录卡片，复用 `onCall`）。

## 8. 已知边界 / 不在本轮实现

- **浏览器完全退出后收不到 Web Push**：Web Push 需要浏览器进程在线（系统通知由浏览器/系统代投）；
  关闭浏览器、关机、电脑睡眠时都收不到。
- **iOS 需要 PWA**：iOS 16.4+ 且必须「添加到主屏幕」后以 PWA 打开才支持 Web Push；Safari 标签页内不支持。
- **服务端重启丢响铃**：响铃通话保存在内存里，重启后呼叫、补送、未接推送都会丢，与现有行为一致；本轮不做持久化。
- **未接来电中心**：未接来电只在会话里留通话记录 + 一条推送，不做独立列表。
- **生产环境仍需原生通道**：要做到「像电话一样」在后台/锁屏响铃并弹出系统来电界面，仍需
  CallKit（iOS）/ VoIP Push / Android 厂商通道；Web Push 只是网页层的兜底。
- **系统勿扰 / 静音 / 通知权限**决定最终效果，泡泡无法绕过系统设置。
- 群通话后加入成员的 mesh 行为不变（最多 8 人），错过响铃窗口就无法再加入这次群通话。

## 9. 验收与测试（实测结果）

### 9.1 构建 / 类型 / 单测

```bash
D=/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies
export PATH="$D/node/bin:$PATH"
BUILD_OUT=/tmp/t4-dist node scripts/build.mjs                    # ✅ 通过
node node_modules/typescript/bin/tsc -p server/tsconfig.json --noEmit   # ✅ 0 错误
node node_modules/typescript/bin/tsc -p app/tsconfig.json --noEmit      # ✅ 0 错误
node --test server/test/*.test.ts                                # ✅ 300 / 300 通过（含 calls-offline / push）
```

### 9.2 浏览器 E2E（独立端口 + 临时库 + fake media + 独立构建产物）

| 脚本 | 覆盖 | 结果 |
|---|---|---|
| `scripts/test-call-offline-answer.mjs`（新增） | 主叫对离线被叫发起视频通话 → 界面保持并提示离线 → 被叫重开页面收到补送来电（`offline:true`）→ 接听 → 双方 `connected` 且双向收发字节 > 0 → 挂断 → 双方记录；**另验证登录后 ICE/TURN 预热 + 首呼 PC 已带 TURN** | ✅ **24 / 24** |
| `scripts/test-call.mjs`（第 7 节改新语义） | 原有视频/语音/拒接/取消/忙线链路回归 + 离线呼叫保持等待 → 被叫上线补送 → 接听 → 录音记录 | ✅ **46 / 46** |
| `scripts/test-call-offline.mjs`（重写） | 「对方从未上过线」的最小链路：呼叫保持等待 → 被叫首次登录收到补送 → 接听 → 通话 → 记录 | ✅ **8 / 8** |
| `scripts/test-group-call.mjs` | 群视频 / 群语音 mesh 回归（验证群通话并行协商改动） | ✅ **12 / 12** |
| `scripts/test-call-minimize.mjs` | 通话最小化 / 浮窗回归 | ✅ **30 / 30** |

运行命令（用自己的构建产物，避免和其它并行会话互相覆盖）：

```bash
BUILD_OUT=/tmp/t4-dist node scripts/build.mjs
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  T4_STATIC_DIR=/tmp/t4-dist node scripts/test-call-offline-answer.mjs
# 其它脚本：起独立服务端后用 BASE_URL 指过去，例：
#   PORT=18996 DB_PATH=/tmp/t4-call.db STATIC_DIR=/tmp/t4-dist CALL_OFFLINE_RING_TIMEOUT_MS=20000 \
#     node server/src/index.ts
#   BASE_URL=http://127.0.0.1:18996 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
#     node scripts/test-call.mjs
```

`test-call-offline-answer.mjs` 自己 spawn 服务端（默认端口 18995、`.data/t4-call-offline-answer-<pid>.db` 临时库、
`CALL_OFFLINE_RING_TIMEOUT_MS=20000`、静态 TURN 配置 `RTC_CONFIG_FILE`、推送 VAPID 写 `/tmp`），
不会碰 8787/8788；跑之前需要先 `node scripts/build.mjs`。

截图（本机实跑）：

- `shots/call-offline-answer-01-caller-offline-waiting.png`（主叫离线等待）
- `shots/call-offline-answer-02-callee-incoming.png`（被叫补送来电）
- `shots/call-offline-answer-03-active-caller.png` / `-04-active-callee.png`（双方接通）
- `shots/call-offline-answer-05-record.png`（通话记录）
- `shots/call-offline-firstlogin-01-caller-waiting.png` ~ `-04-record.png`（从未上线场景）
- `shots/call-check-07-offline-waiting.png` / `-08-offline-incoming.png` / `-09-offline-record.png`（test-call.mjs 第 7 节）

### 9.3 协议字段核对（E2E 里自动断言）

- 主叫收到 `call:ringing.peerOffline === true`、`ringExpiresAt` 是未来时间（实测剩余约 17s，对应 20s 测试超时）；
- 被叫补送收到 `call:incoming.offline === true`，且 `callId` 与主叫一致；
- 离线等待期间主叫没有提前创建 PeerConnection（0 个），接听后第一个 PC 的 `iceServers` 含服务端下发的 `turn:`；
- 无人接听超时（`call:ended.reason === "timeout"` + `missed` 记录 + 全程离线才发未接推送）由
  `server/test/calls-offline.test.ts` 用小超时覆盖；Web Push payload/TTL、404/410 删除订阅由 `server/test/push.test.ts` 覆盖。

## 10. 核对结论（对照实现逐项确认）

- [x] 字段名/默认值：`peerOffline`、`ringExpiresAt`、`offline`、`CALL_RING_TIMEOUT_MS=60000`、
      `CALL_OFFLINE_RING_TIMEOUT_MS=90000`、`GCALL_RING_TIMEOUT_MS=60000`、`CALL_DISCONNECT_GRACE_MS=10000`，与实现一致。
- [x] 群通话邀请范围 = 所有不忙成员；离线成员发推送，上线补送 `gcall:incoming.offline`；群超时条件 `joined.size===1 && !hadGuests`。
- [x] 上线补送：跳过过期来电、只发新连接、`deliveredAt` 首次送达才记录、全程离线才发未接推送。
- [x] Web Push：VAPID 环境变量 / `.data/push.json`(0600) / `PUSH_CONFIG_FILE`、`push_subscriptions` 表、
      `/api/push/*` 路由、payload/TTL、404/410 删除订阅、SW `requireInteraction` + `notificationclick`，与实现一致。
- [x] 客户端文案：主叫「对方不在线，已发送来电提醒…」+「对方打开泡泡后会自动响铃，可以直接接听」；
      设置项「离线来电提醒」+「发送测试推送」；与实现一致。
- [x] 实测结果、截图、通过数已补入第 9 节。
- [x] 用户公告：`features.json` 条目（`spec: CALL_OFFLINE_SPEC.md`）已由 `sync-features.mjs --auto` 发布为 v0.9.26；
      `sync-features --discover` 复查 0 个未公告候选，不会在下次部署重复发。
- [ ] 待 Lead 整合后重新 build + 复核（本任务不改 `app/`、`server/src/`、`shared/`）。

相关文档：[APP_README.md](APP_README.md)（功能清单）、[NOTIFICATIONS.md](NOTIFICATIONS.md)（离线来电提醒开启方式）、
[BUGFIXES.md](BUGFIXES.md)（本轮修复记录）、[FEATURE_VERIFICATION.md](FEATURE_VERIFICATION.md)（验证报告）、
[CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md)（页面内响铃 / 后台通知）、[TURN_SETUP.md](TURN_SETUP.md)（TURN 配置）。
