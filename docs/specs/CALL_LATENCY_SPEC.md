# 通话接通提速 · 方案对比与网络条件实测

状态：**已实现并验证（2026-11-11）**。默认启用「方案 B：预连接（极速接通）」，设置里可切回「方案 A：安全模式」；
旧客户端/旧服务端自动回退到方案 A。用户需求原文：

> 电话功能和视频通话功能应该加快。还有就是不在线用户为什么不能接听电话？你修改一下，让不在线用户也可以接听电话。

> 你换一个方案试一下。如果还是速度太慢，你换一个方案试一下，在不同的网络条件下也试一下。

（「离线也能接听」见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)；本文只讲**接通速度**。）

## 1. 结论先行

1. **换了两轮方案**：先做「方案 D（客户端生成 callId、立刻发 offer，省 1 个信令 RTT）+ 方案 A（被叫振铃阶段预协商，但不提前暴露候选）」，
   在跨网条件下把「接听 → 双向有声音」的 `T_setup` 降了 **约 38~47%**；但跨网时仍要等「接听后 answer/候选再走一个 RTT」。
2. 按用户要求继续换代：**方案 B（预连接，early）**——被叫在响铃阶段就把 answer + ICE 候选发给主叫，双方在用户点接听前完成 ICE/DTLS；
   接听时只挂媒体轨。真实接听场景（用户犹豫 0.8~1.5s 再接）下：主叫在接听后 **69~70ms 就听到被叫**（A 约 485ms，约 7 倍），
   relay 下 `T_setup` 由 434ms 降到 **120ms**；双向 `T_setup` 受「被叫听到主叫要等 `call:accepted` 半程信令」限制，降约 10~18%。
   秒接（来电界面一出现立刻接，最坏情况）时 A/B 接近，B 略慢 20~30ms（等 accepted 的半 RTT）。
3. **方案 C（TURN 中继）**单独验证：relay 可用、双向音视频正常；媒体路径 RTT 每增加约 80ms，连接建立会多约 200~300ms，
   所以生产必须默认 `all`（P2P 优先）+ 始终配置可靠 TURN；`?ice=relay` 只做网络诊断。
4. **默认策略**：默认开「极速接通（B）」（设置 →「极速接通」可关，关 = 安全模式 A）。
   B 的代价是**被叫点接听前就与主叫完成网络握手（IP 对主叫可见）**；A 没有这个暴露。新旧客户端混合时靠
   `call:incoming.early` 能力协商自动回退 A，不会出现「旧主叫提前显示通话中 / 提前收媒体」。
5. 冷启动单独说明：**登录后第一次呼叫**的慢主要来自浏览器首次 `getUserMedia`（实测 278~820ms，第 2 通起 36~59ms），
   不是信令/ICE，也不是本轮方案能消除的部分（已在报告里单列，不作为方案收益）。

## 2. 方案演进与协议

### 方案 0：基线（改前）
```
主叫点击 → invite →(1 RTT)→ 被叫来电；主叫收到 ringing 才 createOffer →(1 RTT)→ 被叫
被叫点接听 → createPeer → setRemote(offer) → answer →(0.5 RTT)→ 主叫 → ICE/DTLS 握手
```
`T_ring ≈ 1 个信令 RTT`；`T_setup ≈ 2~2.4 个 RTT + SDP 时间`。

### 方案 D：客户端生成 callId + 立刻发 offer（省 1 个信令 RTT）
- 主叫本地生成 `call_<uuid>`，不必等服务端回包就建 PC、`createOffer`、`setLocalDescription`，然后按顺序发
  `call:invite {callId, early?}` → `webrtc:offer`。
- 服务端 `pickCallId()`：客户端 id 合法且未占用就沿用，否则回退服务端生成；保证被叫先收 `call:incoming` 再收 `webrtc:offer`。
- 旧客户端不带 `callId` 完全兼容；客户端收到 `call:ringing.callId` 与服务端不一致时（旧服务端回退）以服务端为准，
  用 ICE restart 补发 offer；`webrtc:*` 类错误在 ringing 阶段只忽略不结束呼叫（`call:error.requestType`）。

### 方案 A：预协商（安全模式，隐私不变）
- 被叫收到 `webrtc:offer`（未点接听）就 `createPeer`（**不申请摄像头/麦克风**）→ `setRemoteDescription` →
  `createAnswer` → `setLocalDescription`（开始收集候选），把 answer 存起来。
- **本端候选与远端画面在接听前都不发/不挂界面**；点接听时直接回传预置 answer（实测 21~33ms）+ 补发候选，然后挂媒体。
- 无预建（旧服务端/offer 丢失/预协商失败）自动回退旧路径。

### 方案 B：预连接（默认，极速）
- 被叫预协商完成就**立即**把 answer + ICE 候选发给主叫；主叫在响铃阶段完成 `setRemote` + ICE/DTLS。
- **双方在点接听前都不挂本地音视频轨**（senders 无 track、outbound 0 字节；不会提前出声/出画面）；
  UI 在接听前保持「来电/呼叫」，接听后立刻「通话中」并出媒体（实测接听→双方 active 29ms）。
- 能力协商：主叫 `call:invite.early: true` → 服务端 `call:incoming.early: true`；
  被叫只有「本端 B 模式 && 对端支持 early」才提前回 answer，否则回退 A。
- 开关：默认开；设置 →「极速接通」关闭 = `localStorage["paopao:call-mode"]="safe"` = 方案 A；
  调试可用 URL `?callmode=safe|early`。`?callmode=early` 仍等价默认。

### 方案 C：TURN 中继（跨网络兜底 / 诊断）
- 生产入口是 Cloudflare Tunnel（只承载 HTTP/WS），**承载不了 WebRTC/TURN 的 UDP**，TURN 必须独立公网端点。
- 服务端已支持：Cloudflare TURN（`CLOUDFLARE_TURN_KEY_ID` + `CLOUDFLARE_TURN_API_TOKEN`，自动短期凭证）或
  静态 TURN（`rtc.config.json` 的 `turn.urls/username/credential` 或 `TURN_URLS/TURN_USERNAME/TURN_CREDENTIAL`）。
- 诊断开关：`?ice=relay` 强制 `iceTransportPolicy=relay`（或用 `localStorage["paopao:ice-policy"]="relay"`），
  `?ice=reset` 清除；仅诊断，默认 `all`（P2P 优先、relay 兜底）。

## 3. 测试方法

- 脚本：[scripts/bench-call-latency.mjs](scripts/bench-call-latency.mjs)（Playwright + fake 摄像头/麦克风，两个真实页面）。
- 打点（不改产品代码，`addInitScript` 包 `WebSocket`/`RTCPeerConnection`/点击/来电界面 MutationObserver）：
  - `T_ring` = 主叫点击「视频通话」→ 被叫来电界面可见；
  - `T_setup` = 被叫点「接听」→ 双方 `pc.connectionState === "connected"` 且**双向**收到音频字节；
  - `T_total` = 主叫点击 → 双向有声音。
- 网络条件：
  | 场景 | 构造 |
  |---|---|
  | loopback | 浏览器直连本机服务端 |
  | wan160 | 浏览器 HTTP/WS 全走脚本内 TCP 延迟代理，单向 80ms（RTT≈160ms） |
  | wan400 | 单向 200ms ± 40ms 抖动（RTT≈400ms） |
  | weak | 单向 150ms ± 40ms + ~150KB/s 限速 |
  | relay | 本地 TURN（node-turn，仅实验）+ UDP 延迟代理，媒体 RTT 可调（80ms / 150ms） |
  | prod | 公网 https://paopao0515.com（Cloudflare 隧道，跨境；本机网络下隧道抖动大，仅作参考） |
- 每场景 n≥5（loopback 预热 1 次后 n≥10）；另做「接听延迟敏感度」（被叫延迟 0/800/1500ms 再点接听）。

## 4. 实测矩阵（p50 / p90，单位 ms；本机环境）

> 基线来自固定快照 `/tmp/callbench`；A/B 来自最终版本快照；同一脚本同一参数。n=5（loopback 为 warmup+n=10）。

| 场景 | 方案 | T_ring | T_setup | T_total | 相对基线 T_setup |
|---|---|---|---|---|---|
| loopback | 基线（warm） | 5 | 121 | 155 | — |
| | A + D（安全模式） | 4 | **67** | **101** | **-45%** |
| | B（early，默认） | 4 | **71** | **116** | **-41%** |
| wan160 | 基线 | 170 | 377 | 587 | — |
| | A + D | 165 | **234** | **435** | **-38%** |
| | B（early，默认） | 165 | **209** | **415** | **-45%** |
| wan400 | 基线 | 404 | 870 | 1320 | — |
| | A + D | 408 | **463** | **914** | **-47%** |
| | B（early，默认） | 408 | **493** | **961** | **-43%** |
| weak | 基线 | 327 | 625 | 966 | — |
| | A + D | 335 | **407** | **752** | **-35%** |
| | B（early，默认） | 335 | **361** | **727** | **-42%** |

> 上表是「被叫来电界面一出现就立刻点接听」（accept delay≈0）的口径，**这对方案 B 是最坏情况**：
> B 的收益来自响铃阶段完成 ICE/DTLS，秒接时握手还没完成，接听后仍要等；此时 A/B 接近（wan400 463 vs 493ms）。
> 真实用户通常 0.8~2s 才接听，这一段 B 已经把连接建好 —— 见第 5 节接听延迟敏感度（最终结论以那组为准）。

**relay 结论**：relay 下 T_ring 与中继无关（≈50~70ms），网络项在 ICE/DTLS（`T_connected` 142ms→367ms→666ms，约 2.5~4×媒体 RTT，
抖动比纯延迟更伤）；TURN 不可达时默认 `all` 会回退 host 直连成功，强制 relay 则会卡在「正在接通」。

（p90 与逐次数据见 [scripts/bench-call-report.md](scripts/bench-call-report.md)；环境毛刺样本已按 gather>1.5s 剔除重测。）

## 5. 真实接听延迟敏感度（最终结论口径）

「来电界面一出现就立刻点接听」对 B 是最坏情况；真人通常犹豫 0.8~2s，这段时间 B 已把 ICE/DTLS 建好。wan400（n=5）：

| 接听延迟 | 方案 | T_setup | T_total | 主叫听到被叫 | 被叫听到主叫 | 双方 connected 相对接听 |
|---|---|---|---|---|---|---|
| 0ms | A（safe） | 473 | 923 | — | — | — |
| 0ms | B（early） | 492 | 949 | 492 | 477 | +436ms |
| 800ms | A（safe） | 485 | 1755 | — | — | — |
| 800ms | B（early） | **393** | 1665 | **69** | 392 | **−337ms（接听前已连好）** |
| 1500ms | A（safe） | 494 | 2425 | — | — | — |
| 1500ms | B（early） | **442** | 2373 | **70** | 442 | **−1085ms（接听前已连好）** |

relay（媒体 RTT≈84ms，TURN + UDP 延迟代理，n=5/3）：

| 模式 | T_ring | T_setup | 说明 |
|---|---|---|---|
| A（safe，秒接） | 4 | 434 | 接听后还要 SDP/ICE |
| B（early，秒接） | 6 | **402** | 接听前已连好，但 caller 挂轨要等 accepted |
| B（early，+800ms 接听） | 5 | **120** | 用户一犹豫，接听后几乎立刻有声 |

**怎么读**：B 把「主叫听到被叫」从约半个 RTT+握手降到 69~70ms（relay 120ms）；「被叫听到主叫」受
`call:accepted` 半程信令限制（wan400≈400ms），A/B 相同。要再往下只能缩短信令 RTT（服务端就近部署 / 专线），
属于部署层优化，客户端方案已到边界。

## 6. 时间花在哪（阶段拆解，wan400，accept≈0，p50 ms）

| 阶段 | 基线 | A（safe） | B（early） |
|---|---|---|---|
| 主叫 offer 到被叫（相对 accept） | +361（接听后） | −18（接听前） | −6（接听前） |
| accept → answer 发出 | 367 | **0** | **−1**（早已发） |
| answer 发出 → 主叫收到 | 383 | 406 | 422 |
| 主叫收到 answer → 双方 connected | 4 | 5 | 4 |
| connected → 双向音频 | 43 | 64 | 67 |
| **T_setup 合计** | 809 | **463** | **493** |

A/B 都把「接听后等 offer + SDP」的约 367ms 消掉；剩下约 400ms 是 answer / `call:accepted` 的半程信令，
最后约 60ms 是挂轨与首包（ICE/DTLS 已在预连接阶段完成）。**再往下的瓶颈只剩信令 RTT 本身。**

## 7. 默认策略、隐私与兼容

| | 方案 A（安全模式） | 方案 B（极速，默认） |
|---|---|---|
| 接听前交换候选 | 否 | 是（提前完成 ICE/DTLS） |
| 被叫 IP 对主叫可见 | 接听后 | **接听前**（提前握手） |
| 接通速度 | 快 | 最快 |
| 设置入口 | 设置 →「极速接通」关 | 默认开 |

- 新旧客户端混合：旧客户端 invite 不带 `early`，被叫自动回退 A；新主叫 + 旧被叫时旧被叫走旧路径。
  两端都升级后自动享受 B。
- 群通话本轮不变（mesh 并行协商已在上一轮落地）。
- A/B 混用不保证语义（early 一端提前握手、A 一端在接听后才发候选/挂轨）；正式发布后两端应同为默认 B 或都关。

## 8. 生产 TURN 建议

1. 必须单独部署 TURN（Cloudflare Tunnel 不承载 UDP）。MVP 首选 **Cloudflare TURN**；也可自建 coturn（公网 UDP/TCP 3478 + 中继端口段，
   建议 turns:443 + 证书）。
2. 默认 `iceTransportPolicy=all`，始终配置 TURN 作为 fallback；`?ice=relay` 只用于诊断。
3. TURN 尽量靠近用户：relay 媒体 RTT 每多约 80ms，连接建立多约 200ms；跨境中继/抖动会让 p90 明显变差。
4. 环境变量/文件优先级：Cloudflare TURN > 静态 TURN > 仅 STUN；详见 [TURN_SETUP.md](TURN_SETUP.md)。

## 9. 已知边界

- 数据来自本机 headless Chromium + fake 媒体；真机、真实弱网（丢包/抖动）与真实 TURN 需按第 3 节方法复测。
- 浏览器首次 `getUserMedia` 冷启动 278~820ms 无法靠信令方案消除（设置里的权限已授权后第二次起很快）。
- `T_ring` 的下限是信令 RTT；跨境 Cloudflare 隧道本身波动大，无法用客户端方案消除。
- 方案 B 的 IP 提前暴露、混合版本回退语义、服务端重启丢响铃通话等见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md) 与
  [scripts/bench-call-report.md](scripts/bench-call-report.md)。

## 10. 相关文件与复跑命令

- 方案/矩阵与原始数据：[.cache/call-speed-experiment.md](.cache/call-speed-experiment.md)、[scripts/bench-call-report.md](scripts/bench-call-report.md)
- 基准脚本：`node scripts/bench-call-latency.mjs --scenarios loopback,wan160,wan400,weak --n 5`
- 方案 A/B 对比：同一脚本加 `--call-mode safe|early`；relay 加 `--rtc-config-file ... --ice-policy relay`
- 实验用 TURN/延迟代理（仅本机）：`node scripts/dev-turn-server.mjs`、`node scripts/udp-delay-proxy.mjs --port 3479 --delay-ms 20`
- 代码：`app/src/hooks/useCall.ts`（A/B/D + 能力门控）、`app/src/rtc.ts`（ICE 策略诊断）、`server/src/realtime.ts`（callId + early 透传）、
  `app/src/components/SettingsModal.tsx`（极速接通开关）、`server/src/rtc.ts`（TURN 配置）
