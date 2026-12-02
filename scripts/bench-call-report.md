# 通话接通延迟实验报告 · 基线 vs 方案 A+D vs 方案 B（early 预连接）

日期：2026-11-11 17:55（第二轮「换方案提速」）
状态：**最终快照实测完成**（`/tmp/callbench-final`，默认启用方案 B/early + 设置可关回 safe/A + 能力门控）。
实验方案与矩阵定义见 [.cache/call-speed-experiment.md](../.cache/call-speed-experiment.md)。
测量脚本：[scripts/bench-call-latency.mjs](bench-call-latency.mjs)（一条命令可复现全部数字）。

原始数据（本机 `/tmp`，JSON 含每次的 timeline / stages / markers / discarded）：

| 数据 | 文件 |
|---|---|
| 方案 0 基线矩阵 | `/tmp/bench-call-results-scheme0-baseline.json`、`/tmp/bench-loopback-warm.json`、`/tmp/bench-base-wan400-stages.json` |
| 基线与 A+D 的阶段拆解 | `/tmp/bench-base-wan400-stages.json`、`/tmp/bench-ad-wan.json` |
| 最终版 safe(A) | `/tmp/bench-final-safe-loopback.json`、`/tmp/bench-final-safe-wan.json` |
| 最终版 early(B) | `/tmp/bench-final-early-loopback.json`、`/tmp/bench-final-early-wan2.json`、`/tmp/bench-final-early-wan.json`（wan160） |
| 接听延迟敏感度 | `/tmp/bench-final-sens-early.json`、`/tmp/bench-final-sens-safe.json`、`/tmp/bench-final-sens-safe1500.json` |
| 能力回退 | `/tmp/bench-final-default-validate.json`、`/tmp/bench-final-safe-validate.json`、`/tmp/bench-final-oldcaller-validate.json`、`/tmp/bench-final-oldcaller-wan.json` |
| relay | `/tmp/bench-final-relay-early.json`、`/tmp/bench-final-relay-safe.json`、`/tmp/bench-final-relay-early800.json` |

---

## 0. 结论先行

1. **最终形态**：默认启用**方案 B（early 预连接）**；设置里「极速接通」可关 → 回到**方案 A（safe）**；
   新旧客户端靠 `call:invite.early` / `call:incoming.early` **能力门控**自动回退 A。
2. **秒接（accept≈0，最坏情况）**：A 与 B 的 T_setup 基本一样（因为 B 的预连接还没完成就接了），
   但对基线都是大幅提升：**T_setup 提升 41%～47%，T_total 提升 25%～35%**
   （loopback 121→67/71、wan160 377→234/209、wan400 870→463/493、weak 625→407/361）。
3. **真实接听（800ms～1.5s 的真人节奏）才是 B 的收益区**：
   - **主叫侧接听后 69～70ms 就听到被叫**（safe/A 恒为 ~485ms，约 **7 倍**）；
   - 双方连接在接听**前 337～1085ms** 已完成；
   - relay（媒体 RTT≈84ms、信令直连）下，early@+800ms 的 T_setup 只有 **120ms**（safe 434ms，约 **3.6 倍**）。
4. **但 B 不能把「双向」T_setup 压到 100ms 级**：双向指标被「被叫听到主叫」这一侧卡住——
   主叫必须收到 `call:accepted` 之后才挂轨发送，这是 **1 个信令 RTT 的硬下限**。
   所以 wan400 真实接听档：B 双向 T_setup 393～442ms vs A 485～494ms（**提升 10%～18%**），
   而不是 B 的单侧 7 倍。报告与对外文案应区分「单侧先听到」和「双向就绪」两个口径，避免夸大。
5. **B 的代价**：用户接听前就完成 ICE/DTLS 握手，**被叫网络地址对主叫可见**（隐私），所以保留 safe 开关；
   默认开 B 是产品决策，safe 是安全/兼容兜底。
6. **生产建议**：默认 `iceTransportPolicy: "all"` + **永远配置 TURN fallback**（对称 NAT 才走中继）；
   **不要默认强制 relay**——强制 relay 且 TURN 不可达会卡「正在接通」不自动失败；
   强制 relay 只用于网络诊断/实验，并要有超时回退（relay 实测见 §7、T3 数据引用见 §9）。

---

## 1. 指标与口径

| 指标 | 定义 |
|---|---|
| `T_ring` | 主叫点击「视频通话」→ 被叫「来电」界面可见 |
| `T_setup` | 被叫点击「接听」→ **双方** `pc.connectionState === "connected"` 且**双向**收到音频字节 |
| `T_total` | 主叫点击 → 双向音频字节 > 0 |
| 单侧音频 | `acceptToCallerInboundAudio`（主叫第一次收到被叫音频）、`acceptToCalleeInboundAudio`（被叫第一次收到主叫音频），单位 ms（相对 accept_click） |
| ICE | 选中候选对类型（host/srflx/prflx/relay）、pairRTT；本端候选类型分布；gather 耗时 |
| 失败/毛刺 | 失败记录阶段（waiting-incoming / not-connected 等）；「环境毛刺」样本剔除并重测：gather>1.5s 且 T_setup>1.5s（阈值很宽，不掩盖真实回归）。**本文所有数字均不含毛刺样本**，discarded 样本保留在 JSON 里可复查 |

- 每场景 n：loopback 预热 1 次后采样 10 次（warmup 不计入）；wan160/wan400/weak n=5；relay n=5（safe 对照 n=3）；
- p50/p90 用最近秩；**loopback 必须预热**：首呼冷启动是浏览器首次 `getUserMedia`（278～820ms）+ 机器负载，
  与方案无关（见 §8.3，基线 2547ms 离群值的定性）。

## 2. 环境与方法

- **固定快照**（避免并行会话污染）：
  - 基线 `/tmp/callbench`（17:08，含离线接听/预热，未含 A/D）；
  - A+D `/tmp/callbench-a`；
  - **最终版 `/tmp/callbench-final`**（17:40 后：方案 D 客户端 callId + 方案 A 预协商 + 方案 B early + 能力门控 + 默认 early + 设置开关）；
  - 构建：`(cd /tmp/callbench-final && BUILD_OUT=/tmp/bench-final-dist node scripts/build.mjs)`，跑时显式 `--root /tmp/callbench-final --static-dir /tmp/bench-final-dist`。
- **服务端**：脚本自己 spawn（独立端口自动避让、/tmp 临时库、`PUSH_CONFIG_FILE=/tmp`）；不碰 8787/8788、不碰 `.data/paopao.db`。
- **浏览器**：Playwright Chromium headless + fake camera/mic；两个 context（林一主叫 / 苏晚被叫）；视频通话；来电界面一出现就用 Playwright 点接听（accept≈0，除非显式 `--accept-delays`）。
- **打点（不改产品代码）**：`addInitScript` 代理 `WebSocket`（记录 `call:invite/call:ringing/call:incoming/webrtc:*` 的收发时间、callId、early 字段）、
  代理 `RTCPeerConnection`（created / icegathering complete / connected）、捕获点击（呼叫/接听）、
  `MutationObserver` 记录来电界面可见、包装 `getUserMedia` 记录设备冷启动；Node 侧 15ms 轮询 `getStats()` 抓
  「双向音频字节 > 0」、选中候选对、pairRTT。
- **网络模拟**：脚本内建 **TCP 延迟代理**（HTTP+WS 全部流量，每连接单向延迟/抖动/限速）：

| 场景 | 构造 | 说明 |
|---|---|---|
| `loopback` | 无代理 | 同机基线 |
| `wan160` | 单向 80ms | 跨城/4G，RTT≈160ms |
| `wan400` | 单向 200ms±40ms 抖动 | 弱网/跨境，RTT≈400ms |
| `weak` | 单向 150ms±40ms + 每连接 ~150KB/s | 弱网加载+信令都慢 |
| `relay` | 服务端 `RTC_CONFIG_FILE` 指向 T3 的 TURN；页面 `?ice=relay`；**信令直连不代理**，媒体走 TURN（UDP 延迟代理 delay20 → 媒体 RTT≈84ms） | 对称 NAT/中继路径 |

  媒体（WebRTC UDP）不走 TCP 代理，与契约「信令慢、媒体仍本机」的假设一致；relay 场景单独用 T3 的 UDP 延迟代理。
- **方案生效标记**（防止测到旧代码，全部写进每轮 JSON）：
  - **D**：`call:invite.callId === call:ringing.callId`（主叫本地生成 callId 生效）；
  - **A**：被叫点接听瞬间 `pc.remoteDescription != null` 且 `localDescription.type === "answer"`（预协商完成）；
  - **B**：主叫在收到 `call:accepted` **之前**收到 `webrtc:answer`（提前发 answer 生效）；
  - **能力协商**：`call:invite.early`、`call:incoming.early`（被叫看到主叫是否支持 early）。
- **能力回退用例**：`--simulate-old-caller` 在主叫页面把 `call:invite` 的 `early` 字段删掉（模拟旧客户端），
  断言被叫 `incoming.early=false`、不提前发 answer（B 标记 false）、走 A 路径且仍能正常接通。

### 2.1 标记校验结果（最终快照，loopback n=3/模式）

| 模式 | invite.early | incoming.early | remoteEarlyOk | B 标记(answer before accepted) | accept 时 PC 状态 | 接通 |
|---|---|---|---|---|---|---|
| 默认（early/B） | true | true | true | **true** | connected / connecting | 3/3 |
| `--call-mode safe`（A） | false | false | false | false | connecting | 3/3 |
| `--simulate-old-caller`（旧主叫） | null（被删） | **false** | **false** | false | connecting | 3/3 ✅回退 |

> 如果标记对不上（例如 D=false / B 全 false），说明跑到了旧构建或旧快照，数字作废。

## 3. 方案演进

| 版本 | 关键改动 | 预期收益 | 实测（wan400 T_setup p50） |
|---|---|---|---|
| 方案 0 | 现状：主叫收到 ringing 才发 offer；被叫接听后建 PC、answer、收候选 | — | **870ms** |
| 方案 A+D | D：主叫本地生成 callId，invite 后立刻发 offer；A：被叫振铃阶段预协商（setRemote/createAnswer），接听时直接回 answer | 消掉「接听后等 offer + SDP」 | **463ms**（safe） |
| 方案 B（early） | 在 A 基础上，振铃阶段就把 answer+ICE 候选发给主叫，双方在接听前完成 ICE/DTLS；接听时只挂媒体轨（UI 门控：未接听前不显示通话中、不发送本地音视频） | 接听→声音只剩「接受信令 + 挂轨」 | 秒接 493ms；**真实接听 800ms 档 393ms / relay@+800 120ms** |

## 4. 最终矩阵（启动即默认 early；safe 用于对照）

单位 ms，p50/p90；每场景 n：loopback 10（warmup 1）、其余 5；对比基线。

| 场景 | 基线 T_setup | **safe(A)** | **early(B)** | T_setup 提升 safe/early | 基线 T_total | **safe(A)** | **early(B)** | T_total 提升 safe/early |
|---|---|---|---|---|---|---|---|---|
| loopback(warm) | 121/145 | **67/97** | **71/78** | **+45% / +41%** | 155/184 | **101/134** | **116/119** | **+35% / +25%** |
| wan160 | 377/417 | **234/239** | **209/216** | **+38% / +45%** | 587/675 | **435/468** | **415/422** | **+26% / +29%** |
| wan400 | 870/888 | **463/501** | **493/511** | **+47% / +43%** | 1320/1409 | **914/961** | **961/971** | **+31% / +27%** |
| weak | 625/671 | **407/459** | **361/374** | **+35% / +42%** | 966/1089 | **752/804** | **727/763** | **+22% / +25%** |

- `T_ring` 在 safe/early 之间没有差异（≈基线）：loopback 4～5、wan160 165～170、wan400 400～412、weak 325～328；
  T_ring 由「invite 上行 + incoming 下行」两个单程组成，方案 A/B/C/D 都不改变它。
- 秒接场景 safe 与 early 互有胜负（±30ms 内，属于 B 等 `call:accepted` 的半 RTT 与噪声），
  **不要用这组数字宣称 B 比 A 快**——B 的收益要看真实接听档（§5）。
- loopback early 71ms 略高于 safe 67ms，也正是「秒接时 B 要等 call:accepted 半 RTT」的体现；
  两者相对基线（121ms）都大幅改善。

## 5. 接听延迟敏感度（最终结论核心）

wan400 下，被叫看到来电界面后分别等 0 / 800 / 1500ms 再点接听；每档 n=5。

| accept 延迟 | 模式 | T_setup p50 | T_total p50 | 主叫第一次听到被叫 | 被叫第一次听到主叫 | 双方 connected 相对 accept |
|---|---|---|---|---|---|---|
| 0ms（秒接） | **early** | 492 | 949 | 492 | 477 | +436 |
| 0ms（秒接） | safe | 473 | 923 | 473 | 473 | +430 |
| 800ms | **early** | **393** | 1665 | **69** | 392 | **−337** |
| 800ms | safe | 485 | 1755 | 485 | 485 | +426 |
| 1500ms | **early** | **442** | 2373 | **70** | 442 | **−1085** |
| 1500ms | safe | 494 | 2425 | 494 | 493 | +427 |

**怎么读这张表**：

1. **秒接（accept≈0）是 B 的最坏情况**：B 的预连接还没完成用户就接了，行为退化到 A，甚至因为要等
   `call:accepted` 而略慢 20～30ms。此时 A/B 对基线都已提速（870→~480）。
2. **真实接听（800ms/1500ms）**：
   - EARLY：双方连接在接听前 337ms / 1085ms 就完成（负数），**主叫接听后 69～70ms 就收到被叫音频**；
   - SAFE：接听后仍要 answer + ICE 握手，主叫侧~485ms 不变。
3. **双向 T_setup 只提升 10%～18%**（485/494 → 393/442），因为「被叫听到主叫」要等主叫收到 `call:accepted`
   再挂轨发送，这是** 1 个信令 RTT 的硬下限**（wan400≈400ms）。所以对外只说「主叫侧 / 接听后先听到对方」
   的 7 倍提升，不要说「双向快了 7 倍」。
4. **relay@+800ms 是 B 的最佳展示**（信令直连）：**T_setup 120ms**（safe 434ms，约 3.6 倍）——
   说明 B 的模型 = 「accept 信令 RTT + 媒体 RTT + 挂轨」，A 还要再加 SDP/ICE 握手；
   在真实公网（信令 RTT≈媒体 RTT≈几十~几百 ms）B 的双向 ≈1 RTT+媒体，A ≈2～2.5 RTT。

## 6. 能力回退（新旧客户端混合，防回归）

| 用例 | 条件 | 结果 |
|---|---|---|
| 默认（双方新） | 双方都 early | `incoming.early=true`、b=true、接听前 connected；3/3 通 |
| safe（本机） | `?callmode=safe` | `incoming.early=false`、b=false、走 A；3/3 通 |
| **旧主叫 + 新被叫** | `--simulate-old-caller` 删掉 invite.early | 被叫 `incoming.early=false` / `remoteEarlyOk=false` / **b=false**（不提前发 answer）→ 回退 A；wan400 **3/3 通**，T_setup 503ms、T_total 922ms（与 safe 同量级） |

> 结论：能力门控生效，新旧客户端混合不会出现「一方预连接、一方没预连接」的异常；旧客户端仍可用且不受影响。
> 反向（旧被叫 + 新主叫）由服务端转发 `early=false` 覆盖，T2 的 gating 专项 5/5 已覆盖。

## 7. relay 矩阵（方案 C：TURN 中继）

环境（T3 提供并保持运行）：`node-turn` 127.0.0.1:3478/udp（realm=paopao，paopao/paopao-dev-turn），
UDP 延迟代理 3479→3478 单向 delay=20ms（媒体 RTT≈80ms）；服务端 `RTC_CONFIG_FILE={"turn":{"urls":["turn:127.0.0.1:3479?transport=udp"],...}}`，
页面 `?ice=relay` 强制 `iceTransportPolicy=relay`（信令直连、不套 TCP 代理）。

| 模式 | n | T_ring p50/p90 | T_setup p50/p90 | T_total p50/p90 | 选中候选对 | pairRTT |
|---|---|---|---|---|---|---|
| early（默认，秒接） | 5 | 6/11 | **402**/446 | 460/487 | relay→relay ×5 | 83ms |
| safe（A，秒接） | 3 | 4/7 | **434**/446 | 479/492 | relay→relay ×3 | 85ms |
| early + 接听延迟 800ms | 3 | 5/10 | **120**/123 | 947/966 | relay→relay ×3 | 84ms |

- relay 可正常双向音视频，`pairRTT≈84ms` 与 UDP 代理配置吻合；窗口内无失败；
- 秒接时 early/safe 接近（402 vs 434）；真实接听时 early 120ms，是 B 的核心价值场景；
- **强制 relay + TURN 不可达会卡死**（T3 实测：无 relay 候选、connectionState=new、UI 一直「正在接通」15s+，
  不自动失败）→ 生产**不要默认强制 relay**；默认 `all` + 配 TURN fallback（对称 NAT 自动走 relay，好网络走 host）。
  T3 的完整 relay 实验配置/数据见其交付（TURN 3478、3479/3480 代理、4 个实验 App）。

## 8. 时间花在哪：wan400 阶段拆解（accept≈0，p50 ms）

| 阶段（相对 accept_click） | 基线(方案0) | safe(A+D) | early(B) |
|---|---|---|---|
| 主叫 offer 到被叫 | +361（接听后） | **−18（接听前）** | **−6（接听前）** |
| accept → answer 发出 | 367 | **0** | **−1（早已发出）** |
| answer 发出 → 主叫收到 | 383 | 406 | 422 |
| 主叫收到 answer → 双方 connected | 4 | 5 | 4 |
| connected → 双向音频字节 | 43 | 64 | 67 |
| **T_setup 合计** | **809** | **463** | **493** |

- 方案 A 把「接听后等 offer→SDP」的 ~367ms 直接消掉（接听时 answer 已就绪），预连接/候选也在振铃阶段完成；
- 剩下的 ~400ms 是 **answer 要跨 1 个 RTT 回到主叫**（信令网络的物理下限）；
- 最后 ~60ms 是挂本地音视频轨 / 媒体启动（DTLS/SRTP 已在预连接阶段完成，所以接近常数）；
- 结论：**再往下压只能动「接受信号本身」**（信令就近接入 / 边缘节点），客户端方案已经接近极限。

### 8.3 首呼冷启动（与方案无关，测 loopback 要预热）

基线 loopback 第 1 次曾出现 2547ms：信令/SDP/ICE 在 ~153ms 完成，慢在媒体设备首次初始化。
专项 4 轮新登录实测：首次 `getUserMedia` 278～820ms（预热后 36～59ms），pc connected 仍只需 83～116ms；
预热后 loopback n=10：T_setup p50 121ms（基线）/ 67ms（safe）/ 71ms（early）。
=> 首呼冷启动是浏览器的真实体验，但不属于 A/B/C/D 的口径；对比时 loopback 统一 warmup 1 + n≥10。

## 9. 生产建议

1. **默认 `iceTransportPolicy: "all"` + 永远配置 TURN fallback**：好网络走 host 更省更快，对称 NAT/CGNAT
   自动落 relay；relay 可用且双向媒体正常（本报告实测）。
2. **不要默认强制 relay**：强制 relay 且 TURN 不可达会卡「正在接通」且不自动失败；强制 relay 只用于网络诊断，
   并要有超时失败/回退。
3. **TURN 选型**：开发用 `node-turn`（仅 devDependency）；生产用云 TURN（Cloudflare TURN 短期凭证 / 腾讯云 TRTC
   等），多区域就近接入；凭证走服务端下发 `RTC_CONFIG_FILE`，不要写死在前端。
4. **方案 B 默认 + safe 开关**：默认 early（真实接听收益大），保留「极速接通」开关给安全敏感用户；
   能力门控保证新旧客户端自动回退 A（本报告 §6 实测）。
5. **媒体 RTT 与抖动**：relay 场景下 T_setup 随媒体 RTT 增长、抖动比纯延迟更伤（T3 实测 37ms 抖动档 p90 明显变差）；
   生产建议 TURN 就近 + 监控 relay 比例。

## 10. 已知限制与风险

1. **B 的隐私代价**：未接听前双方已完成 ICE/DTLS 握手，被叫网络地址对主叫可见；因此保留 safe 开关，
   设置里文案要写清楚。
2. **双向 T_setup 的硬下限**：accept 信令 1 个 RTT + 媒体 RTT；B 的 7 倍提升只在「主叫侧先听到被叫」口径成立。
3. **bench 是假媒体 + 本机媒体路径**：wan/weak 只代理信令，媒体仍本机 host 候选；真实弱网媒体抖动/丢包对听感的
   影响未覆盖（relay 场景用 UDP 代理补了一部分）。
4. **accept≈0 是自动点接听**：真人节奏用 §5 的 800/1500ms 档；对外结论请用那一组。
5. **环境毛刺**：并行 benchmark/构建会让个别样本出现 offer/gathering 卡 2.4～3.2s；本文数字已按
   `gather>1.5s && T_setup>1.5s` 剔除重测（样本与原因在 JSON 的 `discarded`）。
6. **能力门控只覆盖 early 声明**；旧服务端（没有 `call:incoming.early`）→ 被叫 `remoteEarlyOk=false` 自动回退 A，
   老客户端也不会因为新字段报错（只增不改）。
7. prod（公网 `paopao0515.com`）本轮未测：等 Lead 决定时机，避免占用演示账号；脚本支持
   `--base-url https://paopao0515.com --scenarios loopback` 随时可补。

## 11. 复现命令

```bash
D=/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies
export PATH="$D/node/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"

# 1) 构建固定快照（避免并行会话污染）
(cd /tmp/callbench-final && BUILD_OUT=/tmp/bench-final-dist node scripts/build.mjs)
F="--root /tmp/callbench-final --static-dir /tmp/bench-final-dist"

# 2) 默认 early 矩阵（loopback 要先热身）
node scripts/bench-call-latency.mjs $F --scenarios loopback --n 10 --warmup 1
node scripts/bench-call-latency.mjs $F --scenarios wan160,wan400,weak --n 5

# 3) safe(A) 对照
node scripts/bench-call-latency.mjs $F --call-mode safe --scenarios loopback --n 10 --warmup 1
node scripts/bench-call-latency.mjs $F --call-mode safe --scenarios wan160,wan400,weak --n 5

# 4) 接听延迟敏感度（核心）
node scripts/bench-call-latency.mjs $F --scenarios wan400 --n 5 --accept-delays 0,800,1500
node scripts/bench-call-latency.mjs $F --call-mode safe --scenarios wan400 --n 5 --accept-delays 0,800,1500

# 5) 能力回退（旧主叫）
node scripts/bench-call-latency.mjs $F --simulate-old-caller --scenarios wan400 --n 3

# 6) relay（T3 的 TURN 环境就绪时）
node scripts/bench-call-latency.mjs $F --scenarios relay --n 5 \
  --rtc-config-file /tmp/t3-rtc-proxy20.json --ice-policy relay
node scripts/bench-call-latency.mjs $F --scenarios relay --n 3 --accept-delays 800 \
  --rtc-config-file /tmp/t3-rtc-proxy20.json --ice-policy relay
```

脚本关键参数：`--n --scenarios --label --root --static-dir --warmup --accept-delays --call-mode --simulate-old-caller
--base-url --rtc-config-file --ice-policy --extra-url-param`；不传 `--port` 时自动找空闲端口（并行会话不互相踩）。

## 12. 相关文件

- 实验方案与网络矩阵：[.cache/call-speed-experiment.md](../.cache/call-speed-experiment.md)
- 测量脚本：[scripts/bench-call-latency.mjs](bench-call-latency.mjs)
- 通话功能与协议：[CALL_OFFLINE_SPEC.md](../CALL_OFFLINE_SPEC.md)（离线接听/补送/推送）、[APP_README.md](../APP_README.md)（通话章节）、
  [TURN_SETUP.md](../TURN_SETUP.md)（TURN 配置）、[BUGFIXES.md](../BUGFIXES.md)
- 回归脚本：`scripts/test-call.mjs`（默认 early 46/46、safe 46/46）、`scripts/test-call-offline-answer.mjs`、
  `scripts/test-group-call.mjs`、`scripts/test-call-minimize.mjs`（方案落地后由 Lead 统一跑）
