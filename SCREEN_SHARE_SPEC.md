# 视频通话共享屏幕 · 实现说明

状态：**已实现（2026-11-10）**。视频通话（1:1 和群视频）里可以一键共享屏幕，对方/群成员实时看到完整画面；
停止共享后自动回到摄像头，通话不中断。语音通话不提供共享入口。

代码位置：客户端 `app/src/hooks/useCall.ts`（1:1 抓屏、替换发送轨、远程共享状态）、
`app/src/hooks/useGroupCall.ts`（群通话逐 peer 替换发送轨、共享者状态）、
`app/src/components/CallOverlay.tsx` / `app/src/components/GroupCallOverlay.tsx`（按钮、横幅、大屏布局）、
`app/src/App.tsx`（屏幕信令错误路由）、`app/src/styles.css`（共享画面/横幅/群通话大屏样式）；
服务端 `server/src/realtime.ts`（`call:screen` / `gcall:screen` 转发、单人共享约束、后加入成员状态）；
桌面版 `electron/main.ts`（`setDisplayMediaRequestHandler` + `desktopCapturer` 兜底）。
测试：`server/test/api.test.ts`（信令、互斥、离开清理）、`scripts/test-screen-share.mjs`（真实抓屏端到端）。

## 1. 目标与范围

- 视频通话里可以主动共享自己的屏幕，画面替换原来的摄像头画面，声音仍然走麦克风；
- 共享过程中通话不闪断、不需要重新协商 SDP；
- 对方/群成员能明确知道「谁在共享」，并完整看到画面（不裁切、不变形）；
- 停止共享后立即恢复摄像头；浏览器自带的「停止共享」也要等价处理；
- 1:1 和群通话都支持；同一通通话同一时间只允许一个人共享，避免两个屏幕画面互相覆盖；
- 群通话里后加入的成员也能直接看到正在共享的屏幕；
- 语音通话不显示共享按钮；视频通话从接通到结束都显示按钮，未接通时禁用并提示「接通后才能共享屏幕」，
  浏览器不支持 `getDisplayMedia`（如 iOS Safari）时禁用并提示「当前浏览器不支持共享屏幕」——入口始终可见，
  避免用户误以为功能被删掉。

## 2. 交互

### 1:1 视频通话

- 控制栏新增显示器图标按钮：`aria-label="共享屏幕"` / `aria-label="停止共享屏幕"`，与静音、摄像头、挂断并列；
- 点击后由用户手势触发 `getDisplayMedia()`，共享开始：
  - 本地小窗从摄像头切换为屏幕画面（`.call-local.sharing`，16:9、完整显示）；
  - 顶部出现「你正在共享屏幕」横幅；
  - 摄像头按钮禁用并提示「共享屏幕时摄像头已暂停」，避免用户以为摄像头还在发送；
- 对方收到 `call:screen` 后：
  - 远端画面切到 `object-fit: contain` 的完整屏幕模式（`.call-remote.screen`）；
  - 顶部横幅显示「XXX 正在共享屏幕」并弹一次应用内提示；
  - 自己的共享按钮禁用，提示「XXX 正在共享屏幕」，等对方结束后再试；
- 停止共享：点「停止共享屏幕」，或点浏览器自带的「停止共享」：
  - 屏幕轨停止，视频发送轨换回摄像头；
  - 本地预览、远端画面、横幅立即恢复；
  - 摄像头如果共享前是关着的，恢复后仍然是关着的（保留用户原来的选择）。

### 群视频通话

- 群通话控制栏同样有共享按钮，主画面布局切换为「大屏幕 + 底部成员条」：
  - 共享者的画面占满第一行，`object-fit: contain`，不会被 16:9 大图顶出屏幕；
  - 其他成员（含自己）缩成底部 92px 小窗，手机端缩到 72px；
  - 共享者小窗/自己小窗上有「共享屏幕中」标签；
- 顶部横幅显示共享者名字；共享开始/结束时其他成员收到一次应用内提示；
- 共享期间其他人的共享按钮禁用，`title` 显示「XXX 正在共享屏幕」；
- 后加入的成员接听时，服务端在 `gcall:accepted` 里带 `screenSharer`，客户端直接进入大屏模式；
- 共享者退出群通话/掉线时，服务端清空共享状态并广播 `gcall:screen { sharing: false }`，其余成员恢复普通网格；
- 发起人挂断会结束整通群通话，共享状态随房间一起清理。

### 最小化浮窗 / 手机端

- 1:1 浮窗里远端屏幕继续显示（`contain`），共享横幅隐藏，避免小窗被文案占满；恢复全屏后横幅回来；
- 群通话浮窗里自己的屏幕会优先显示，其他成员仍显示视频/头像气泡；
- 手机端（≤760px）共享横幅、按钮和大屏布局都可用，控制栏不溢出；共享中的群通话成员条会自动缩小。

## 3. 技术方案

### 3.1 抓屏与替换轨道

```text
用户点「共享屏幕」
  → navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false })
  → 取到 screen video track
  → sender = pc.getSenders().find(sender.track.kind === "video")
  → sender.replaceTrack(screenTrack)
  → 本地预览切到 screenStream
  → 发 call:screen / gcall:screen { sharing: true }
```

- **不重新协商**：`replaceTrack` 直接换发送轨，SDP、PeerConnection、ICE 都不动，所以通话计时、静音、最小化浮窗都不受影响；
- **摄像头保留**：本地的摄像头轨不停止，只是不再发送；停止共享时用它 `replaceTrack` 回去，摄像头开关状态原样保留；
- **只传画面**：`getDisplayMedia({ audio: false })`，麦克风声音仍走原有音频轨；系统声音/标签页声音不采集（见限制）；
- **抓屏帧率**：`ideal 15 / max 30`，屏幕共享不需要 60fps，降低 CPU 和上行占用；
- **停止路径**：
  1. 用户点「停止共享」→ `stopScreenShare()`：先置空引用、解绑 `onended`、`track.stop()`，再逐 sender 换回摄像头，最后发 `sharing: false`；
  2. 浏览器自带「停止共享」→ 屏幕轨触发 `ended` → `onended` 调到同一个 `stopScreenShare(false)`；
  3. 挂断/断线 → `cleanupMedia()`/`cleanup()` 统一停止屏幕轨并清状态，不会再发信令；
- **错误处理**：用户取消选择器（`NotAllowedError`）提示「你取消了共享屏幕」；没有可共享源、读取失败、非安全上下文都有对应文案；服务端拒绝共享时只提示并撤回本地共享，**不会挂断通话**。

### 3.2 群通话的多 peer 处理

- 群通话是 WebRTC mesh，每人一条 PeerConnection；开始/停止共享时遍历 `pcs`，对每条连接的视频 sender 执行 `replaceTrack`；
- 后加入的成员在 `createPeer()` 时直接使用当前活动视频轨（正在共享就发屏幕，否则发摄像头），不会先收到摄像头再切换；
- 共享状态由服务端 `GroupCall.screenSharer` 记录，客户端 `GroupCallState.screenSharerId` 对应：
  - 开始：服务端校验没有其他共享者后记录，并广播给房间内所有人（包括共享者自己，作为权威回执）；
  - 停止：只有共享者本人能把状态清空；
  - 离开/掉线：`clearGroupScreenShare()` 清空并通知剩余成员；
  - 后加入：`gcall:accepted` 带 `screenSharer`，无需回放历史事件。

### 3.3 互斥规则

| 场景 | 结果 |
|---|---|
| 1:1 对方正在共享，自己点共享 | 按钮禁用；即使绕过 UI 发信令，服务端 409「XXX 正在共享屏幕」 |
| 群通话已有共享者，另一个人点共享 | 按钮禁用并显示原因；服务端 409，客户端撤回本地抓屏 |
| 共享者自己点停止 | 允许，广播 `sharing: false` |
| 非共享者发 `sharing: false` | 服务端忽略（避免误清别人的状态） |
| 语音通话发共享信令 | 400「语音通话不支持共享屏幕」，通话继续 |
| 未接通（ringing/connecting）发共享信令 | 400「通话接通后才能共享屏幕」，通话继续 |

## 4. 服务端信令

### 4.1 1:1：`call:screen`

客户端发送：

```json
{ "type": "call:screen", "callId": "call_...", "sharing": true }
```

服务端校验：通话存在、发送者在通话双方内、`callType === "video"`、状态已 `accepted`、同一时间只有一个 `screenSharer`。
校验通过后转发给另一个人：

```json
{
  "type": "call:screen",
  "callId": "call_...",
  "fromUserId": "u_lin",
  "sharing": true
}
```

失败走统一的 `error` 事件（`requestType: "call:screen"`）。客户端 `App.tsx` 对屏幕信令错误只 toast + 调用
`call:screen-error` 撤回本地共享，不走「结束通话」分支。

### 4.2 群通话：`gcall:screen`

客户端发送：

```json
{ "type": "gcall:screen", "callId": "gcall_...", "sharing": true }
```

服务端校验：群通话存在、发送者已加入、`callType === "video"`、同一时间只有一个 `screenSharer`；然后向房间内
所有成员（含发送者）广播：

```json
{ "type": "gcall:screen", "callId": "gcall_...", "userId": "u_lin", "sharing": true }
```

`gcall:accepted` 增加可选字段 `screenSharer`；共享者退出/掉线时服务端广播 `sharing: false` 并清理
`GroupCall.screenSharer`。所有状态只在内存里，进程重启/通话结束自然清空，不落库。

## 5. 状态字段

```ts
// server/src/realtime.ts
type Call = {
  // ...
  /** 当前正在共享屏幕的一方；1:1 通话同一时间只允许一个人共享。 */
  screenSharer?: string;
};

type GroupCall = {
  // ...
  /** 当前正在共享屏幕的成员；群通话里同一时间只允许一个人共享。 */
  screenSharer?: string;
};

// app/src/hooks/useGroupCall.ts
type GroupCallState = {
  // ...
  screenSharerId?: string;
};
```

客户端 hook 另外暴露：

- `useCall`: `screenStream`、`screenSharing`、`remoteSharing`、`toggleScreenShare()`；
- `useGroupCall`: `screenStream`、`screenSharing`、`toggleScreenShare()`；
- `CallState` 本身不增加共享字段，避免把「媒体轨状态」和「通话状态」混在一起。

## 6. Electron 桌面版

- `session.setDisplayMediaRequestHandler(..., { useSystemPicker: true })`：
  - macOS 15+ 使用系统选择器（可选择屏幕/窗口）；
  - 旧系统回退到 `desktopCapturer.getSources({ types: ["screen", "window"] })`，默认选第一块屏幕，
    避免 Electron 里点了没反应；
- 权限处理器放行 `display-capture`（原有 media / notifications / geolocation 不变）；
- 桌面版不需要额外打包资源；`pnpm desktop:build` 会重新编译主进程。

## 7. 测试

### 服务端（`server/test/api.test.ts`）

- `screen share signaling is relayed inside a video call and rejected for audio`：
  视频通话开始/停止共享转发、1:1 第二个人共享返回 409、语音通话共享返回 400 且通话不结束；
- `group call screen share tracks one sharer, rejects a second and clears on leave`：
  群共享广播给自己和其他成员、后加入成员 `gcall:accepted.screenSharer`、第二个人 409、共享者离开后
  `sharing: false` + `participant-left`。

### 浏览器（`scripts/test-screen-share.mjs`）

Chromium 启动参数：

```text
--use-fake-ui-for-media-stream
--use-fake-device-for-media-stream
--auto-select-desktop-capture-source=Entire screen
--allow-http-screen-capture
```

用三块独立的浏览器上下文登录林一/苏晚/陈默，真实调用 `getDisplayMedia` 抓整屏，覆盖：

1. 1:1 共享：摄像头发送轨 → 屏幕发送轨（`displaySurface === "monitor"`）、本地预览 `.sharing`、
   对方 `.call-remote.screen` + 横幅、对方共享按钮禁用；
2. 停止共享：屏幕 track `ended`、发送轨恢复摄像头、横幅消失、对方按钮恢复；
3. 浏览器「停止共享」：派发 `ended` 事件后同样自动恢复；
4. 手机布局（390×844）横幅和按钮可见；
5. 语音通话没有共享按钮；
6. 群通话：发起人共享 → 成员看到大屏 + 标签；共享开始后第三个人接听仍能看到；
   其他人按钮禁用；停止后换苏晚共享；发起人挂断后全部关闭。

运行：

```bash
# 共享屏幕测试会真的抓一块屏幕、留下通话记录，建议用独立端口/数据库
PORT=8902 DB_PATH="$PWD/.data/screen-share-test.db" node server/src/index.ts &
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8902 node scripts/test-screen-share.mjs
```

截图：`shots/screen-share-01-sharing.png` 到 `shots/screen-share-07-group-other-sharer.png`。

## 8. 限制与上线前必须补的

- **只共享画面，不共享系统声音**：屏幕里的视频/音乐对方听不到，只能听到麦克风；
- **同一时间一人共享**：这是产品约束，不是浏览器限制；需要多人同时共享时要改成 SFU/TRTC 的多路布局；
- **未配置 TURN**：与通话相同，对称 NAT / 跨公网可能连不通；配置 TURN 后可用，上线建议 TRTC（国内）或自建 TURN/SFU；
- **屏幕内容不受控**：用户可以共享密码、聊天记录、证件等敏感内容；正式产品需要共享前提示、
  本地水印/敏感内容提醒，并按合规要求评估录屏与截图风险；服务端不落盘、不审核共享画面；
- **分辨率自适应**：WebRTC 会按带宽降分辨率（测试里 2560×1440 的屏幕在接收端解码为 320×180），
  这是正常行为；要保证清晰度需要 TURN/SFU 和带宽策略；
- **桌面旧系统**只能默认第一块屏幕，不能选窗口；macOS 15+ 才有系统选择器；
- **HTTP 局域网地址**不能抓屏（需要 HTTPS/localhost 安全上下文），与摄像头/麦克风限制相同；
- 共享屏幕不写入通话记录，记录里仍然只有视频/语音、时长、人数；
- 生产环境还需要考虑多显示器选择、窗口选择器、性能（8 人群通话每人一路屏幕的上行压力）、
  以及「共享时自动降低摄像头码率」等优化。

## 9. 版本与缓存

共享入口曾经因为「页面跑的是旧前端」而看起来消失：`app.js` 是固定文件名，浏览器/边缘缓存
可能长期复用旧 bundle；手机把页面挂在后台时也不会重新加载。

现在的做法：

- `scripts/build.mjs` 每次构建生成 `buildId`：`index.html` 里引用 `/assets/app.js?v=<buildId>`、
  `/assets/app.css?v=<buildId>`，并写出 `dist/build.json`；
- 服务端 `index.html` 返回 `Cache-Control: no-store`，静态资源 `no-cache`；
- 新增公开接口 `GET /api/version` 返回当前构建版本；
- 客户端（`app/src/version.ts` + `App.tsx`）在启动、回到前台和每分钟对比一次版本，
  不一致时显示「发现新版本 · 立即刷新」。

这样即使旧版本被缓存，下一次加载也会拿到新 URL；长期不刷新的页面至少会给出明确的刷新入口。
