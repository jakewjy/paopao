/**
 * 通话接通延迟基准（方案 0 基线 / 后续方案 A/B/C/D 对照）
 *
 * 对应实验方案：.cache/call-speed-experiment.md「网络条件矩阵」。
 * 一条命令跑完 loopback / wan160 / wan400 / weak 四个场景，每场景默认 5 次，
 * 输出 JSON + p50/p90 表格。脚本自己起服务端（独立端口 + /tmp 临时库）和 TCP 延迟代理，
 * 不碰 8787/8788，也不改任何产品代码（全部打点都在 Playwright addInitScript 里做）。
 *
 * 测什么：
 *   T_ring   主叫点击「视频通话」→ 被叫「来电」界面可见
 *   T_setup  被叫点击「接听」→ 双方 pc.connectionState === "connected" 且双向收到音频字节
 *   T_total  主叫点击 → 双向有音频（= T_ring + 接听前等待 + T_setup）
 *   另外记录：accept_click 延迟、ICE 选中候选对类型（host/srflx/relay）、
 *   ICE gathering 耗时、本端候选类型分布、失败阶段。
 *
 * 为什么用 TCP 代理模拟弱网：浏览器所有 HTTP + WebSocket 信令都经过它，单向延迟/抖动/限速可调；
 * WebRTC 媒体是 UDP，仍然走本机 host 候选（和契约里「信令慢、媒体仍本机」的假设一致）。
 *
 * Usage:
 *   D=/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies
 *   export PATH="$D/node/bin:$PATH"
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *
 *   # 1) 先构建基线快照（只需一次；快照里构建，避免被并行会话改动污染）
 *   (cd /tmp/callbench && BUILD_OUT=/tmp/bench-base-dist node scripts/build.mjs)
 *
 *   # 2) 跑基线矩阵
 *   node scripts/bench-call-latency.mjs --label scheme0-baseline --n 5
 *
 *   # 只跑某几个场景 / 换构建目录
 *   node scripts/bench-call-latency.mjs --scenarios loopback,wan400 --n 3
 *   node scripts/bench-call-latency.mjs --root /tmp/callbench --static-dir /tmp/bench-base-dist
 *
 *   # loopback 先做一次热身呼叫（不计入），再采样 10 次 → 排除首呼冷启动：
 *   node scripts/bench-call-latency.mjs --scenarios loopback --n 10 --warmup 1 --label loopback-warm
 *
 *   # 之后测 relay（T3 的本地 TURN + UDP 代理就绪后）：
 *   node scripts/bench-call-latency.mjs --scenarios loopback,relay --n 5 \
 *     --rtc-config-file /tmp/bench-rtc.json --ice-policy relay
 *
 *   # 测真实公网（prod，等 lead 通知；不启动本地服务端，只跑 base-url 场景）：
 *   node scripts/bench-call-latency.mjs --base-url https://paopao0515.com --label prod --scenarios loopback --n 3
 *
 * 参数：
 *   --label          结果标签，默认 scheme0-baseline（决定默认输出文件名）
 *   --n              每场景次数，默认 5
 *   --scenarios      逗号分隔；默认 loopback,wan160,wan400,weak；可选 relay（需 --rtc-config-file）
 *   --root           服务端/前端源码根目录，默认 /tmp/callbench（17:08 基线快照）
 *   --static-dir     前端构建产物目录，默认 /tmp/bench-base-dist
 *   --port           本地服务端端口，默认 19210
 *   --out            JSON 输出路径，默认 /tmp/bench-call-results-<label>.json
 *   --base-url       直接对这个地址跑（不启动本地服务端；只适合 loopback 场景）
 *   --rtc-config-file  传给服务端的 RTC_CONFIG_FILE（relay 场景用）
 *   --ice-policy     relay 等：同时写 localStorage["paopao:ice-policy"] 并在页面 URL 上加 ?ice=<policy>
 *                    （T3 的强制中继调试入口；两种传递方式都兼容）
 *   --warmup         正式采样前先跑 N 次不计入的热身呼叫（默认 0；用来排除首呼冷启动）
 *   --accept-delays  接听延迟敏感度：被叫看到来电后等 N ms 再点接听，逗号分隔（默认 0）
 *                    例：--accept-delays 0,800,1500（每档 n 次，分组统计）
 *   --call-mode      方案 B 开关：--call-mode early → ?callmode=early；--call-mode safe 走安全模式（方案 A）；
 *                    同时写 localStorage["paopao:call-mode"]
 *   --simulate-old-caller  模拟旧客户端主叫：发出的 call:invite 删掉 early 能力声明
 *                    （验证新被叫 + 旧主叫自动回退方案 A 且仍能接通）
 *   --extra-url-param 额外 URL 参数 "k=v,k2=v2"
 *   --keep           保留临时库/截图，不清理（排查用）
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const workdir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    if (key === "help") {
      args.help = true;
      continue;
    }
    if (key === "keep") {
      args.keep = true;
      continue;
    }
    if (key === "simulate-old-caller") {
      args.simulateOldCaller = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`参数 --${key} 缺少值`);
    }
    args[key] = value;
    index += 1;
  }
  return args;
}

const rawArgs = parseArgs(process.argv.slice(2));
if (rawArgs.help) {
  console.log(
    "用法：node scripts/bench-call-latency.mjs [--label scheme0-baseline --n 5 --scenarios loopback,wan160,wan400,weak]\n" +
      "      [--root /tmp/callbench --static-dir /tmp/bench-base-dist --port 19210 --out /tmp/x.json]\n" +
      "      [--base-url https://... ] [--rtc-config-file /tmp/rtc.json] [--ice-policy relay] [--keep]",
  );
  process.exit(0);
}

const label = String(rawArgs.label ?? "scheme0-baseline").replace(/[^\w.-]+/g, "-");
const sampleCount = Math.max(3, Number(rawArgs.n ?? 5));
const scenarioFilter = String(rawArgs.scenarios ?? "loopback,wan160,wan400,weak")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const root = path.resolve(rawArgs.root ?? "/tmp/callbench");
const staticDir = path.resolve(rawArgs["static-dir"] ?? "/tmp/bench-base-dist");
// 没显式指定 --port 时从 19210 起自动找一个空闲端口：这个工作区可能有并行会话同时跑基准，
// 撞端口不应该让测量直接失败。
let serverPort = rawArgs.port ? Number(rawArgs.port) : 0;
const outPath = path.resolve(rawArgs.out ?? `/tmp/bench-call-results-${label}.json`);
const externalBaseUrl = rawArgs["base-url"] ? String(rawArgs["base-url"]).replace(/\/+$/, "") : null;
const rtcConfigFile = rawArgs["rtc-config-file"] ? path.resolve(rawArgs["rtc-config-file"]) : null;
const icePolicy = rawArgs["ice-policy"] ? String(rawArgs["ice-policy"]) : null;
const keepTemp = Boolean(rawArgs.keep);
// 能力门控回退用例：模拟旧客户端主叫（call:invite 不带 early 声明）。
const simulateOldCaller = Boolean(rawArgs.simulateOldCaller);
const warmupCount = Math.max(0, Number(rawArgs.warmup ?? 0));
// 接听延迟敏感度：被叫看到来电界面后分别等 N ms 再点接听（默认只测 0ms）。
// 例：--accept-delays 0,800,1500
const acceptDelays = String(rawArgs["accept-delays"] ?? "0")
  .split(",")
  .map((item) => Math.max(0, Number(item.trim() || 0)))
  .filter((value, index, list) => Number.isFinite(value) && list.indexOf(value) === index);
// 方案 B（early 模式）等实验开关：拼到页面 URL 上，例：--call-mode early
const callMode = rawArgs["call-mode"] ? String(rawArgs["call-mode"]) : null;
// 额外 URL 参数，例：--extra-url-param "foo=1,bar=2"
const extraUrlParams = String(rawArgs["extra-url-param"] ?? "")
  .split(",")
  .map((item) => item.trim())
  .filter((item) => item.includes("="));

const dbPath = path.join(os.tmpdir(), `bench-call-${label}-${process.pid}.db`);
const shotsDir = path.join("/tmp", `bench-call-shots-${label}`);

// 场景定义：delay/jitter 是代理「每个方向」的延迟（RTT≈2×delay），rate 是每连接单向限速。
const SCENARIO_DEFS = {
  loopback: { title: "loopback 本机直连", delayMs: 0, jitterMs: 0, rate: 0 },
  wan160: { title: "wan160 跨城/4G（单向 80ms）", delayMs: 80, jitterMs: 0, rate: 0 },
  wan400: { title: "wan400 弱网/跨境（单向 200ms±40ms）", delayMs: 200, jitterMs: 40, rate: 0 },
  weak: { title: "weak 弱网（150ms+抖动+150KB/s）", delayMs: 150, jitterMs: 40, rate: 150 * 1024 },
  // relay 场景：信令直连本机，媒体经 T3 的本地 TURN（外加 UDP 延迟代理模拟中继网络），
  // 所以这里不再套 TCP 信令代理；用 --rtc-config-file 给服务端配 TURN、--ice-policy relay 强制中继。
  relay: {
    title: "relay 强制 TURN 中继（需 --rtc-config-file / --ice-policy relay / T3 的 UDP 延迟代理）",
    delayMs: 0,
    jitterMs: 0,
    rate: 0,
  },
};

const results = []; // { scenario, samples: [], failures: [] }
const browserErrors = [];
const startedAt = Date.now();
let browser = null;
let server = null;
let serverLogs = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message) {
  console.log(message);
}

/** 最近秩分位数（nearest-rank，样本少时比插值更直观）；空数组返回 null。 */
function percentile(values, ratio) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1));
  return Math.round(sorted[index] * 10) / 10;
}

// ---------------------------------------------------------------------------
// 独立服务端
// ---------------------------------------------------------------------------
function removeDbFiles() {
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    rmSync(file, { force: true });
  }
}

async function portServing(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(800),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** 这个端口现在能不能 bind（用来避开并行会话/残留进程占用的端口）。 */
async function canListenPort(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(true));
    });
  });
}

/** 从 startPort 开始找一个能 bind 的端口。 */
async function findFreePort(startPort) {
  for (let port = startPort; port < startPort + 100; port += 1) {
    if (await canListenPort(port)) return port;
  }
  throw new Error(`找不到空闲端口（${startPort}-${startPort + 99}）`);
}

function startServer() {
  if (!existsSync(path.join(root, "server", "src", "index.ts"))) {
    throw new Error(`找不到 ${root}/server/src/index.ts（--root 指向错了？）`);
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(
      `找不到 ${staticDir}/index.html。先在快照里构建：\n` +
        `  cd ${root} && BUILD_OUT=${staticDir} node scripts/build.mjs`,
    );
  }
  removeDbFiles();
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: String(serverPort),
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
      PUSH_CONFIG_FILE: path.join(os.tmpdir(), "bench-call-push.json"),
      ...(rtcConfigFile ? { RTC_CONFIG_FILE: rtcConfigFile } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const collect = (chunk) => {
    serverLogs.push(String(chunk));
    if (serverLogs.length > 300) serverLogs = serverLogs.slice(-150);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.on("exit", (code, signal) => {
    serverLogs.push(`[server 退出] code=${code} signal=${signal}`);
  });
  return child;
}

async function waitForServer(timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server && server.exitCode !== null) return false;
    try {
      const response = await fetch(`http://127.0.0.1:${serverPort}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) return true;
    } catch {
      // 还没起来
    }
    await sleep(200);
  }
  return false;
}

async function stopServer() {
  if (!server || server.exitCode !== null) return;
  server.kill("SIGTERM");
  const exited = await Promise.race([
    once(server, "exit").then(() => true),
    sleep(5_000).then(() => false),
  ]);
  if (!exited) server.kill("SIGKILL");
}

// ---------------------------------------------------------------------------
// TCP 延迟代理：HTTP + WebSocket 全走它，模拟信令弱网
// ---------------------------------------------------------------------------
/**
 * @param {{ targetPort: number, targetHost?: string, delayMs?: number, jitterMs?: number, rateBytesPerSec?: number }} options
 * @returns {Promise<{ port: number, close: () => Promise<void> }>}
 */
async function startTcpProxy(options) {
  const {
    targetPort,
    targetHost = "127.0.0.1",
    delayMs = 0,
    jitterMs = 0,
    rateBytesPerSec = 0,
  } = options;
  const sockets = new Set();

  function pipeWithLatency(from, to) {
    let queueUntil = 0;
    // TCP 是有序字节流：写回目标端的时刻必须单调递增。抖动只能让某个分片「晚到」，
    // 不能让后面的分片先写出去（否则 HTTP/WS 字节流会被打乱，页面 chunk 加载失败）。
    let lastSendAt = 0;
    from.on("data", (chunk) => {
      const jitter = jitterMs > 0 ? Math.floor((Math.random() * 2 - 1) * jitterMs) : 0;
      let sendAt = Date.now() + Math.max(0, delayMs + jitter);
      if (rateBytesPerSec > 0) {
        // 简单令牌桶：按字节数排队，保证每连接不超过 rateBytesPerSec。
        const start = Math.max(Date.now(), queueUntil);
        const duration = (chunk.length / rateBytesPerSec) * 1000;
        queueUntil = start + duration;
        sendAt = Math.max(sendAt, queueUntil);
      }
      sendAt = Math.max(sendAt, lastSendAt);
      lastSendAt = sendAt;
      const timer = setTimeout(() => {
        if (!to.destroyed && to.writable) to.write(chunk);
      }, Math.max(0, sendAt - Date.now()));
      timer.unref?.();
    });
    from.on("end", () => {
      const timer = setTimeout(() => {
        if (!to.destroyed && to.writable) to.end();
      }, Math.max(0, delayMs));
      timer.unref?.();
    });
    const destroy = () => {
      from.destroy();
      to.destroy();
    };
    from.on("error", destroy);
    to.on("error", destroy);
  }

  const server = net.createServer((client) => {
    const upstream = net.connect({ host: targetHost, port: targetPort });
    sockets.add(client);
    sockets.add(upstream);
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    client.on("close", () => sockets.delete(client));
    upstream.on("close", () => sockets.delete(upstream));
    pipeWithLatency(client, upstream);
    pipeWithLatency(upstream, client);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  return {
    port,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// ---------------------------------------------------------------------------
// Playwright 注入：WS 打点 / PC 打点 / 点击/来电界面打点
// ---------------------------------------------------------------------------
async function installBenchHooks(context) {
  await context.addInitScript(() => {
    const bench = {
      marks: [],
      events: [],
      mark(name, extra) {
        bench.marks.push({ name, t: Date.now(), extra: extra ?? null });
      },
    };
    window.__bench = bench;
    const NativeWebSocket = window.WebSocket;
    if (NativeWebSocket) {
      window.WebSocket = new Proxy(NativeWebSocket, {
        construct(Target, args) {
          const socket = new Target(...args);
          const nativeSend = socket.send.bind(socket);
          socket.send = (data) => {
            try {
              const event = JSON.parse(String(data));
              if (event && typeof event.type === "string") {
                bench.events.push({
                  dir: "out",
                  type: event.type,
                  t: Date.now(),
                  callId: typeof event.callId === "string" ? event.callId : null,
                  early: typeof event.early === "boolean" ? event.early : null,
                });
                if (event.type === "call:invite") bench.mark("invite_sent");
                if (event.type === "call:accept") bench.mark("accept_sent");
                if (event.type === "webrtc:offer") bench.mark("offer_sent");
                if (event.type === "webrtc:answer") bench.mark("answer_sent");
                if (event.type === "webrtc:ice") bench.mark("ice_sent");
              }
            } catch {
              // ping/pong 等非 JSON 忽略
            }
            return nativeSend(data);
          };
          socket.addEventListener("message", (message) => {
            try {
              const event = JSON.parse(String(message.data));
              if (!event || typeof event.type !== "string") return;
              bench.events.push({
                dir: "in",
                type: event.type,
                t: Date.now(),
                callId: typeof event.callId === "string" ? event.callId : null,
                reason: typeof event.reason === "string" ? event.reason : null,
                early: typeof event.early === "boolean" ? event.early : null,
              });
              if (event.type === "call:ringing") bench.mark("ringing_recv");
              if (event.type === "call:incoming") bench.mark("incoming_recv");
              if (event.type === "call:accepted") bench.mark("accepted_recv");
              if (event.type === "webrtc:offer") bench.mark("offer_recv");
              if (event.type === "webrtc:answer") bench.mark("answer_recv");
              if (event.type === "webrtc:ice") bench.mark("ice_recv");
            } catch {
              // 忽略
            }
          });
          return socket;
        },
      });
    }

    // getUserMedia 打点：首呼冷启动很多时候耗在「第一次打开摄像头/麦克风」上，
    // 拆出 gum_start / gum_done 才能判断冷启动是设备初始化还是 ICE/SDP。
    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function") {
      const nativeGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        bench.mark("gum_start");
        try {
          const stream = await nativeGetUserMedia(constraints);
          bench.mark("gum_done");
          return stream;
        } catch (error) {
          bench.mark("gum_error");
          throw error;
        }
      };
    }

    // 点击打点：主叫呼叫按钮 / 被叫接听按钮（捕获阶段，早于 React onClick）。
    document.addEventListener(
      "click",
      (clickEvent) => {
        const button = clickEvent.target?.closest?.("button");
        if (!button) return;
        const text = button.getAttribute("aria-label") || button.textContent?.trim() || "";
        if (text.includes("视频通话") || text.includes("语音通话")) {
          bench.mark("call_click", text);
        } else if (text === "接听") {
          // 方案 A 标记：点接听的这一刻，被叫是否已经完成预协商
          // （建好 PC + setRemoteDescription + 生成 answer 放进 localDescription）。
          const alive = (window.__pcs ?? []).filter((pc) => pc.signalingState !== "closed");
          const pc = alive[alive.length - 1];
          bench.acceptState = pc
            ? {
                hasPc: true,
                hasRemoteDescription: pc.remoteDescription != null,
                localDescriptionType: pc.localDescription?.type ?? null,
                connectionState: pc.connectionState,
              }
            : { hasPc: false, hasRemoteDescription: false, localDescriptionType: null };
          bench.mark("accept_click");
        } else if (text.includes("挂断")) {
          bench.mark("hangup_click");
        }
      },
      true,
    );

    // 来电界面出现打点（MutationObserver 比轮询精确）。
    window.addEventListener("DOMContentLoaded", () => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector(".call-overlay")) return;
        if (bench.marks.some((item) => item.name === "call_overlay_visible")) return;
        bench.mark("call_overlay_visible");
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    });

    const NativePeerConnection = window.RTCPeerConnection;
    if (!NativePeerConnection) return;
    const pcs = [];
    Object.defineProperty(window, "__pcs", { value: pcs, configurable: true });
    window.RTCPeerConnection = class extends NativePeerConnection {
      constructor(...constructorArgs) {
        super(...constructorArgs);
        pcs.push(this);
        bench.mark("pc_created", pcs.length - 1);
        this.addEventListener("icegatheringstatechange", () => {
          if (this.iceGatheringState === "complete") bench.mark("ice_gather_done");
        });
        this.addEventListener("connectionstatechange", () => {
          if (this.connectionState === "connected") bench.mark("pc_connected");
        });
      }
    };
  });
}

// ---------------------------------------------------------------------------
// 页面操作
// ---------------------------------------------------------------------------
async function openPage(context, label) {
  const page = await context.newPage();
  page.on("pageerror", (error) => browserErrors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(`[${label}] console: ${message.text()}`);
  });
  return page;
}

async function loginDemo(page, baseUrl, name, timeoutMs) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  await page.getByRole("button", { name: new RegExp(name) }).first().click({ timeout: timeoutMs });
  await page.waitForSelector(".app-shell", { timeout: timeoutMs });
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: timeoutMs });
  await page.waitForTimeout(500);
}

async function readBootstrap(page) {
  return page.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch("/api/bootstrap", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`bootstrap ${response.status}`);
    return response.json();
  });
}

async function openChatWith(page, peerId) {
  const data = await readBootstrap(page);
  const direct = data.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer.id === peerId,
  );
  if (!direct) throw new Error("两个演示账号之间没有单聊");
  await page.locator(".conversation", { hasText: direct.peer.name }).first().click();
  await page.waitForFunction(
    (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
    direct.peer.name,
    { timeout: 15_000 },
  );
  await page.waitForTimeout(300);
}

async function resetMarks(page) {
  await page.evaluate(() => {
    window.__bench.marks.length = 0;
    window.__bench.events.length = 0;
  });
}

async function readMarks(page) {
  return page.evaluate(() => window.__bench.marks.slice());
}

/** 读页面 WS 事件列表（含 callId，用来校验方案 D/B）。 */
async function readEvents(page) {
  return page.evaluate(() => window.__bench.events.slice());
}

/** 读被叫点接听瞬间的预协商状态（方案 A 标记）。 */
async function readAcceptState(page) {
  return page.evaluate(() => window.__bench.acceptState ?? null);
}

/** 把打点数组转成 name -> 第一次出现的 t。 */
function firstMarks(marks) {
  const map = new Map();
  for (const item of marks) {
    if (!map.has(item.name)) map.set(item.name, item);
  }
  return map;
}

/** 读最近一个存活 PeerConnection 的状态 + 选中候选对 + 本端候选类型。 */
async function pcSnapshot(page) {
  return page.evaluate(async () => {
    const alive = (window.__pcs ?? []).filter((pc) => pc.signalingState !== "closed");
    const pc = alive[alive.length - 1];
    if (!pc) return { t: Date.now(), hasPc: false };
    const report = await pc.getStats();
    const stats = { t: Date.now(), hasPc: true, state: pc.connectionState };
    let pairId = null;
    const candidateTypes = {};
    const candidates = new Map();
    report.forEach((entry) => {
      if (entry.type === "transport" && entry.selectedCandidatePairId) {
        pairId = entry.selectedCandidatePairId;
      }
      if (entry.type === "local-candidate") {
        candidateTypes[entry.candidateType] = (candidateTypes[entry.candidateType] ?? 0) + 1;
        candidates.set(entry.id, entry);
      }
      if (entry.type === "remote-candidate") candidates.set(entry.id, entry);
      if (entry.type === "inbound-rtp" && entry.kind === "audio") {
        stats.inboundAudio = (stats.inboundAudio ?? 0) + (entry.bytesReceived ?? 0);
      }
      if (entry.type === "outbound-rtp" && entry.kind === "audio") {
        stats.outboundAudio = (stats.outboundAudio ?? 0) + (entry.bytesSent ?? 0);
      }
      if (entry.type === "inbound-rtp" && entry.kind === "video") {
        stats.inboundVideo = (stats.inboundVideo ?? 0) + (entry.bytesReceived ?? 0);
      }
    });
    stats.inboundAudio = stats.inboundAudio ?? 0;
    stats.outboundAudio = stats.outboundAudio ?? 0;
    stats.candidateTypes = candidateTypes;
    let pair = pairId ? report.get(pairId) : null;
    if (!pair) {
      report.forEach((entry) => {
        if (entry.type === "candidate-pair" && entry.state === "succeeded" && (entry.nominated || !pair)) {
          pair = entry;
        }
      });
    }
    if (pair) {
      const local = candidates.get(pair.localCandidateId);
      const remote = candidates.get(pair.remoteCandidateId);
      stats.selectedPair = `${local?.candidateType ?? "?"}->${remote?.candidateType ?? "?"}`;
      stats.selectedPairProtocol = `${local?.protocol ?? "?"}/${remote?.protocol ?? "?"}`;
      if (typeof pair.currentRoundTripTime === "number") {
        // 选中候选对的 RTT（relay 场景下可以验证「媒体 RTT≈80ms」是否符合预期）。
        stats.selectedPairRttMs = Math.round(pair.currentRoundTripTime * 1000);
      }
    }
    return stats;
  });
}

async function waitOverlayGone(page, timeout = 15_000) {
  try {
    await page.waitForFunction(() => !document.querySelector(".call-overlay"), null, { timeout });
    return true;
  } catch {
    return false;
  }
}

/**
 * 环境毛刺判定：ICE gathering 和整体耗时同时出现远超任何产品路径的卡顿。
 * 这类样本通常来自并行会话抢 CPU / 网络端口尖峰；gather 阈值很宽（正常 < 1s），
 * 不会把方案本身的劣化误判成毛刺。
 */
function isEnvironmentSpike(sample) {
  const gather = sample.iceGatherMs;
  // 用 T_setup 而不是 T_total 判定：T_total 里包含我们故意注入的接听延迟，
  // safe(A) 模式在高延迟接听档里 icegathering 本来就可能等到 answer 才 complete（正常现象），
  // 只看「接听→有声」是否被卡住才说明是环境毛刺。
  return Number.isFinite(gather) && gather > 1500 && sample.tSetup > 1500;
}

/** 失败兜底：尽量把这一轮的通话挂断，避免影响下一轮。 */
async function cleanupCall(callerPage, calleePage) {
  try {
    if (await calleePage.locator(".call-overlay").count()) {
      const accept = calleePage.getByRole("button", { name: "接听" });
      const reject = calleePage.getByRole("button", { name: "拒绝" });
      if (await accept.count()) await accept.click({ timeout: 3_000 }).catch(() => undefined);
      else if (await reject.count()) await reject.click({ timeout: 3_000 }).catch(() => undefined);
    }
  } catch {
    // ignore
  }
  try {
    if (await callerPage.locator(".call-overlay").count()) {
      await callerPage
        .getByRole("button", { name: "挂断" })
        .click({ timeout: 3_000 })
        .catch(() => undefined);
    }
  } catch {
    // ignore
  }
  await waitOverlayGone(callerPage, 8_000);
  await waitOverlayGone(calleePage, 8_000);
  await callerPage.waitForTimeout(300);
}

// ---------------------------------------------------------------------------
// 单次测量
// ---------------------------------------------------------------------------
/**
 * 跑一次「视频呼叫 → 被叫来电 → 立刻接听 → 双向连通」并返回各项耗时。
 * 任何一步失败都会 throw，由外层记录失败阶段并重试。
 */
async function measureOnce({ callerPage, calleePage, timeouts, iteration, acceptDelayMs = 0 }) {
  await resetMarks(callerPage);
  await resetMarks(calleePage);

  // 1) 主叫点击「视频通话」
  const nodeClickAt = Date.now();
  await callerPage
    .getByRole("button", { name: "视频通话", exact: true })
    .click({ timeout: timeouts.action });

  // 2) 等被叫来电界面可见（T_ring 的终点）
  let ringVisibleAt = null;
  const ringDeadline = Date.now() + timeouts.ring;
  while (Date.now() < ringDeadline) {
    const count = await calleePage.locator(".call-overlay").count();
    if (count > 0) {
      ringVisibleAt = Date.now();
      break;
    }
    await calleePage.waitForTimeout(8);
  }
  if (ringVisibleAt === null) throw new Error("waiting-incoming：被叫没有收到来电界面");

  // 接听延迟敏感度：模拟用户「秒接 / 犹豫一下再接」。T_setup 从真正的
  // accept_click 打点起算，所以这个延迟只影响 T_total，不影响 T_setup。
  if (acceptDelayMs > 0) {
    await calleePage.waitForTimeout(acceptDelayMs);
  }

  // 3) 点接听（用页面内 accept_click 打点；没有就用 Node 时间）
  const nodeAcceptAt = Date.now();
  await calleePage
    .getByRole("button", { name: "接听" })
    .click({ timeout: timeouts.action });

  // 4) 等双方 connected 且双向音频字节 > 0（T_setup 的终点）
  let endAt = null;
  let samples = null;
  let firstCallerInAudioAt = null;
  let firstCalleeInAudioAt = null;
  const setupDeadline = Date.now() + timeouts.setup;
  while (Date.now() < setupDeadline) {
    const [callerStats, calleeStats] = await Promise.all([
      pcSnapshot(callerPage),
      pcSnapshot(calleePage),
    ]);
    samples = { caller: callerStats, callee: calleeStats };
    // 单侧音频到达时间：B（early）模式下主叫可能「接听后立刻听到被叫」，
    // 但被叫听到主叫还要等 call:accepted 的信令，所以双向 T_setup 会被后到的一侧拖住。
    if (callerStats.inboundAudio > 0 && firstCallerInAudioAt === null) {
      firstCallerInAudioAt = Date.now();
    }
    if (calleeStats.inboundAudio > 0 && firstCalleeInAudioAt === null) {
      firstCalleeInAudioAt = Date.now();
    }
    const bothConnected =
      callerStats.hasPc &&
      calleeStats.hasPc &&
      callerStats.state === "connected" &&
      calleeStats.state === "connected";
    const bidirectionalAudio =
      bothConnected && callerStats.inboundAudio > 0 && calleeStats.inboundAudio > 0;
    if (bidirectionalAudio) {
      endAt = Date.now();
      break;
    }
    if (Date.now() >= setupDeadline) endAt = Date.now();
    await callerPage.waitForTimeout(15);
  }
  if (endAt === null) endAt = Date.now();

  // 5) 读打点 + WS 事件，算各项耗时与「方案生效标记」
  const callerMarks = firstMarks(await readMarks(callerPage));
  const calleeMarks = firstMarks(await readMarks(calleePage));
  const callerEvents = await readEvents(callerPage);
  const calleeEvents = await readEvents(calleePage);
  const acceptState = await readAcceptState(calleePage);
  const callClickAt = callerMarks.get("call_click")?.t ?? nodeClickAt;
  const acceptClickAt = calleeMarks.get("accept_click")?.t ?? nodeAcceptAt;
  const overlayMarkAt = calleeMarks.get("call_overlay_visible")?.t ?? ringVisibleAt;
  const callerPcCreatedAt = callerMarks.get("pc_created")?.t ?? null;
  const callerGatherAt = callerMarks.get("ice_gather_done")?.t ?? null;

  const callerStats = samples?.caller ?? (await pcSnapshot(callerPage));
  const calleeStats = samples?.callee ?? (await pcSnapshot(calleePage));
  const connectedOk =
    callerStats.hasPc &&
    calleeStats.hasPc &&
    callerStats.state === "connected" &&
    calleeStats.state === "connected" &&
    callerStats.inboundAudio > 0 &&
    calleeStats.inboundAudio > 0;

  // 把两页打点合并成一条相对主叫点击的时间线（同一台机器，Date.now 同一时钟），
  // 用来事后拆解冷启动/慢在哪一段。
  const timeline = [];
  for (const [name, item] of callerMarks) {
    timeline.push({ source: "caller", name, ms: Math.round(item.t - callClickAt) });
  }
  for (const [name, item] of calleeMarks) {
    timeline.push({ source: "callee", name, ms: Math.round(item.t - callClickAt) });
  }
  timeline.sort((left, right) => left.ms - right.ms);

  const phase = (markName, source = "caller") => {
    const item = (source === "caller" ? callerMarks : calleeMarks).get(markName);
    return item ? Math.round(item.t - callClickAt) : null;
  };
  const gumStart = phase("gum_start");
  const gumDone = phase("gum_done");
  const calibration = {
    callClick: 0,
    inviteSent: phase("invite_sent"),
    ringingRecv: phase("ringing_recv"),
    pcCreated: phase("pc_created"),
    gumStart,
    gumDone,
    gumMs: gumStart !== null && gumDone !== null ? gumDone - gumStart : null,
    offerSent: phase("offer_sent"),
    iceGatherDone: phase("ice_gather_done"),
    calleeIncomingRecv: phase("incoming_recv", "callee"),
    calleeOverlayVisible: phase("call_overlay_visible", "callee"),
    acceptClick: phase("accept_click", "callee"),
    acceptSent: phase("accept_sent", "callee"),
    calleePcCreated: phase("pc_created", "callee"),
    calleeGumStart: phase("gum_start", "callee"),
    calleeGumDone: phase("gum_done", "callee"),
    offerRecv: phase("offer_recv", "callee"),
    answerSent: phase("answer_sent", "callee"),
    acceptedRecv: phase("accepted_recv"),
    answerRecv: phase("answer_recv"),
    pcConnected: phase("pc_connected"),
    measuredEnd: Math.round(endAt - callClickAt),
  };

  // ===== 方案生效标记（防止测到旧代码）=====
  const callerOut = callerEvents.filter((event) => event.dir === "out");
  const callerIn = callerEvents.filter((event) => event.dir === "in");
  const inviteEvent = callerOut.find((event) => event.type === "call:invite");
  const ringingEvent = callerIn.find((event) => event.type === "call:ringing");
  const answerRecvEvent = callerIn.find((event) => event.type === "webrtc:answer");
  const acceptedRecvEvent = callerIn.find((event) => event.type === "call:accepted");
  const offerRecvEvent = calleeEvents
    .filter((event) => event.dir === "in")
    .find((event) => event.type === "webrtc:offer");
  const calleeIncomingEvent = calleeEvents
    .filter((event) => event.dir === "in")
    .find((event) => event.type === "call:incoming");
  const markers = {
    // 方案 D：主叫发出的 call:invite 自带 callId，服务端 call:ringing 回的是同一个。
    d_callIdFromClient: Boolean(
      inviteEvent?.callId && ringingEvent?.callId === inviteEvent.callId,
    ),
    inviteCallId: inviteEvent?.callId ?? null,
    ringingCallId: ringingEvent?.callId ?? null,
    // 方案 B 能力协商：主叫 invite 声明 early；服务端在被叫的 call:incoming 里回 early。
    callerInviteEarly: inviteEvent?.early ?? null,
    calleeIncomingEarly: calleeIncomingEvent?.early ?? null,
    remoteEarlyOk: calleeIncomingEvent?.early === true,
    // 方案 A：被叫在点接听之前就完成了预协商（有 remoteDescription + answer 的 localDescription）。
    a_preansweredBeforeAccept: Boolean(
      acceptState?.hasRemoteDescription && acceptState?.localDescriptionType === "answer",
    ),
    // 方案 B（early）：主叫在收到 call:accepted 之前就收到了 webrtc:answer。
    b_answerBeforeAccepted: Boolean(
      answerRecvEvent && acceptedRecvEvent && answerRecvEvent.t < acceptedRecvEvent.t,
    ),
    acceptState,
  };

  // ===== 分阶段拆解（相对 accept_click，单位 ms；给「A 收益到底在哪」用）=====
  const acceptAt0 = acceptClickAt;
  const answerSentAt = calleeMarks.get("answer_sent")?.t ?? null;
  const answerRecvAt = callerMarks.get("answer_recv")?.t ?? null;
  const callerConnectedAt = callerMarks.get("pc_connected")?.t ?? null;
  const calleeConnectedAt = calleeMarks.get("pc_connected")?.t ?? null;
  const bothConnectedAt =
    callerConnectedAt && calleeConnectedAt ? Math.max(callerConnectedAt, calleeConnectedAt) : null;
  const rel = (value) => (Number.isFinite(value) ? Math.round(value - acceptAt0) : null);
  const stages = {
    // 被叫点接听 → answer 发出（方案 A 预协商后这里应接近 0）
    acceptToAnswerSent: answerSentAt ? rel(answerSentAt) : null,
    // answer 发出 → 主叫收到（0.5 个信令 RTT）
    answerSentToAnswerRecv:
      answerSentAt && answerRecvAt ? Math.round(answerRecvAt - answerSentAt) : null,
    // 主叫收到 answer → 双方都 connected（ICE 连通性检查）
    answerRecvToBothConnected:
      answerRecvAt && bothConnectedAt ? Math.round(bothConnectedAt - answerRecvAt) : null,
    // 双方 connected → 双向音频字节 > 0（DTLS/SRTP 建好、媒体真正流动）
    bothConnectedToAudio: bothConnectedAt ? Math.round(endAt - bothConnectedAt) : null,
    acceptToAudio: Math.round(endAt - acceptAt0),
    // 单侧首次听到对方的时间（相对 accept_click）：B 模式主叫侧应该接近 0。
    acceptToCallerInboundAudio: firstCallerInAudioAt ? rel(firstCallerInAudioAt) : null,
    acceptToCalleeInboundAudio: firstCalleeInAudioAt ? rel(firstCalleeInAudioAt) : null,
    // 主叫 offer 到被叫的时刻：负数 = 在点接听之前已到（方案 D 生效时会明显提前）
    offerToCalleeRelAccept: offerRecvEvent ? rel(offerRecvEvent.t) : null,
    bothConnectedRelAccept: bothConnectedAt ? rel(bothConnectedAt) : null,
  };

  const sample = {
    iteration,
    acceptDelayMs,
    ok: connectedOk,
    markers,
    stages,
    tRing: Math.round(overlayMarkAt - callClickAt),
    tAcceptClick: Math.round(acceptClickAt - callClickAt),
    tSetup: Math.round(endAt - acceptClickAt),
    tTotal: Math.round(endAt - callClickAt),
    icePair: callerStats.selectedPair ?? null,
    icePairProtocol: callerStats.selectedPairProtocol ?? null,
    icePairRttMs: callerStats.selectedPairRttMs ?? null,
    localCandidateTypes: callerStats.candidateTypes ?? null,
    iceGatherMs:
      callerPcCreatedAt && callerGatherAt ? Math.round(callerGatherAt - callerPcCreatedAt) : null,
    callerConnected: callerStats.state ?? null,
    calleeConnected: calleeStats.state ?? null,
    callerInboundAudio: callerStats.inboundAudio ?? 0,
    calleeInboundAudio: calleeStats.inboundAudio ?? 0,
    timeline,
    calibration,
    signals: {
      invite_sent: callerMarks.get("invite_sent")?.t ?? null,
      ringing_recv: callerMarks.get("ringing_recv")?.t ?? null,
      incoming_recv: calleeMarks.get("incoming_recv")?.t ?? null,
      offer_sent: callerMarks.get("offer_sent")?.t ?? null,
      offer_recv: calleeMarks.get("offer_recv")?.t ?? null,
      accept_sent: calleeMarks.get("accept_sent")?.t ?? null,
      accepted_recv: callerMarks.get("accepted_recv")?.t ?? null,
      answer_sent: calleeMarks.get("answer_sent")?.t ?? null,
      answer_recv: callerMarks.get("answer_recv")?.t ?? null,
    },
  };

  // 6) 挂断，等双方界面关闭，给下一轮留干净状态
  await callerPage
    .getByRole("button", { name: "挂断" })
    .click({ timeout: timeouts.action })
    .catch(() => undefined);
  await waitOverlayGone(callerPage, timeouts.cleanup);
  await waitOverlayGone(calleePage, timeouts.cleanup);
  await callerPage.waitForTimeout(250);
  return sample;
}

// ---------------------------------------------------------------------------
// 单场景：起代理 → 登录 → n 次测量
// ---------------------------------------------------------------------------
async function runScenario(name, definition) {
  const entry = {
    scenario: name,
    title: definition.title,
    proxy: { delayMs: definition.delayMs, jitterMs: definition.jitterMs, rateBytesPerSec: definition.rate },
    samples: [],
    failures: [],
    // 环境毛刺样本：gather/整体卡顿到明显超出任何产品路径（并行会话抢 CPU、端口尖峰等），
    // 记录后重测，不进统计；阈值很宽，不会掩盖真实回归。
    discarded: [],
  };
  results.push(entry);

  let proxy = null;
  let browserUrl = externalBaseUrl ?? `http://127.0.0.1:${serverPort}`;
  if (!externalBaseUrl && (definition.delayMs > 0 || definition.rate > 0)) {
    proxy = await startTcpProxy({
      targetPort: serverPort,
      delayMs: definition.delayMs,
      jitterMs: definition.jitterMs,
      rateBytesPerSec: definition.rate,
    });
    browserUrl = `http://127.0.0.1:${proxy.port}`;
  }

  // 弱网/高延迟下所有等待都放宽，避免把「慢」误判成「失败」。
  const extra = definition.delayMs * 6 + (definition.rate > 0 ? 30_000 : 0);
  const timeouts = {
    load: 60_000 + extra,
    action: 20_000 + extra,
    ring: 20_000 + extra,
    setup: 25_000 + extra,
    cleanup: 20_000 + extra,
  };

  const contextA = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    permissions: ["camera", "microphone"],
  });
  const contextB = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    permissions: ["camera", "microphone"],
  });
  await installBenchHooks(contextA);
  await installBenchHooks(contextB);
  // 能力门控回退：模拟旧客户端主叫（call:invite 不带 early 声明）。
  // 在 installBenchHooks 之后注入，打点记录到的就是「实际发出去的内容」。
  if (simulateOldCaller) {
    await contextA.addInitScript(() => {
      const NativeWebSocket = window.WebSocket;
      if (!NativeWebSocket) return;
      window.WebSocket = new Proxy(NativeWebSocket, {
        construct(Target, args) {
          const socket = new Target(...args);
          const nativeSend = socket.send.bind(socket);
          socket.send = (data) => {
            try {
              const event = JSON.parse(String(data));
              if (event && event.type === "call:invite") {
                delete event.early;
                return nativeSend(JSON.stringify(event));
              }
            } catch {
              // 非 JSON 原样发送
            }
            return nativeSend(data);
          };
          return socket;
        },
      });
    });
  }

  if (icePolicy || callMode) {
    for (const context of [contextA, contextB]) {
      await context.addInitScript(
        ({ policy, mode }) => {
          try {
            if (policy) localStorage.setItem("paopao:ice-policy", policy);
            if (mode) localStorage.setItem("paopao:call-mode", mode);
          } catch {
            // ignore
          }
        },
        { policy: icePolicy, mode: callMode },
      );
    }
  }

  // 实验开关统一拼到页面 URL：ice 策略（T3 强制 relay）、callmode（方案 B early）、额外参数。
  const urlParams = new URLSearchParams();
  if (icePolicy) urlParams.set("ice", icePolicy);
  if (callMode) urlParams.set("callmode", callMode);
  for (const pair of extraUrlParams) {
    const [key, ...rest] = pair.split("=");
    if (key) urlParams.set(key.trim(), rest.join("="));
  }
  const query = urlParams.toString();
  const pageUrl = query ? `${browserUrl}${browserUrl.includes("?") ? "&" : "?"}${query}` : browserUrl;
  if (query) log(`  [${name}] 页面 URL 实验参数：?${query}`);

  let callerPage = null;
  let calleePage = null;
  try {
    callerPage = await openPage(contextA, `${name}/caller`);
    calleePage = await openPage(contextB, `${name}/callee`);
    await loginDemo(callerPage, pageUrl, "林一", timeouts.load);
    await loginDemo(calleePage, pageUrl, "苏晚", timeouts.load);
    const calleeId = (await readBootstrap(calleePage)).me.id;
    await openChatWith(callerPage, calleeId);

    // 热身呼叫：不计入样本，用来排除「登录后第一通电话」的冷启动（设备/ICE/线程池首次初始化）。
    for (let warmup = 1; warmup <= warmupCount; warmup += 1) {
      try {
        const sample = await measureOnce({ callerPage, calleePage, timeouts, iteration: -warmup });
        log(
          `  [${name} warmup ${warmup}] T_ring=${sample.tRing}ms T_setup=${sample.tSetup}ms ` +
            `T_total=${sample.tTotal}ms（不计入统计）`,
        );
      } catch (error) {
        entry.failures.push({
          iteration: -warmup,
          attempt: 1,
          warmup: true,
          stage: "warmup",
          message: String(error),
        });
        log(`  [${name} warmup ${warmup}] 失败（忽略，不计入样本）：${error instanceof Error ? error.message : error}`);
        await cleanupCall(callerPage, calleePage);
      }
    }

    // 接听延迟敏感度：每个延迟档位各采样 n 次，分组统计。
    entry.groups = [];
    for (const acceptDelayMs of acceptDelays.length ? acceptDelays : [0]) {
      const group = { acceptDelayMs, samples: [], failures: [] };
      entry.groups.push(group);
      const groupLabel = acceptDelayMs > 0 ? `${name} @+${acceptDelayMs}ms` : name;
      if (acceptDelayMs > 0) log(`  [${name}] 开始接听延迟 ${acceptDelayMs}ms 分组`);

      for (let iteration = 1; iteration <= sampleCount; iteration += 1) {
        let sample = null;
        // 最多 4 次尝试：其中环境毛刺（见 isEnvironmentSpike）会剔除并重测同一轮。
        for (let attempt = 1; attempt <= 4; attempt += 1) {
          try {
            sample = await measureOnce({
              callerPage,
              calleePage,
              timeouts,
              iteration,
              acceptDelayMs,
            });
            if (!sample.ok) throw new Error("not-connected：双方未同时 connected 且双向有音频");
            const spike = isEnvironmentSpike(sample);
            if (spike) {
              entry.discarded.push({
                iteration,
                attempt,
                acceptDelayMs,
                reason: "environment-spike",
                sample,
              });
              log(
                `  [${groupLabel} #${iteration}] 环境毛刺，剔除重测：` +
                  `gather=${sample.iceGatherMs}ms T_total=${sample.tTotal}ms（标记 A=${sample.markers?.a_preansweredBeforeAccept ? "✓" : "✗"} B=${sample.markers?.b_answerBeforeAccepted ? "✓" : "✗"}）`,
              );
              await callerPage.waitForTimeout(400);
              continue;
            }
            group.samples.push(sample);
            entry.samples.push(sample);
            log(
              `  [${groupLabel} #${iteration}] T_ring=${sample.tRing}ms T_setup=${sample.tSetup}ms ` +
                `T_total=${sample.tTotal}ms ICE=${sample.icePair} gather=${sample.iceGatherMs ?? "?"}ms ` +
                `D=${sample.markers?.d_callIdFromClient ? "✓" : "✗"} ` +
                `A=${sample.markers?.a_preansweredBeforeAccept ? "✓" : "✗"} ` +
                `B=${sample.markers?.b_answerBeforeAccepted ? "✓" : "✗"}`,
            );
            break;
          } catch (error) {
            const stage = error instanceof Error ? error.message.split("：")[0] : String(error);
            const failure = { iteration, attempt, acceptDelayMs, stage, message: String(error) };
            group.failures.push(failure);
            entry.failures.push(failure);
            log(`  [${groupLabel} #${iteration}] attempt ${attempt} 失败：${stage}`);
            await cleanupCall(callerPage, calleePage);
            if (attempt === 4) break;
            await callerPage.waitForTimeout(500);
          }
        }
      }
      group.summary = summarize(group.samples);
      log(
        `  [${groupLabel}] 成功 ${group.summary.success}/${group.summary.n}，` +
          `T_setup p50=${group.summary.tSetup.p50}ms，T_total p50=${group.summary.tTotal.p50}ms`,
      );
    }
  } catch (error) {
    entry.failures.push({ iteration: 0, attempt: 0, stage: "scenario-setup", message: String(error) });
    log(`  [${name}] 场景初始化失败：${error instanceof Error ? error.message : error}`);
    if (callerPage) await dumpPage(callerPage, `${name}/caller`);
    if (calleePage) await dumpPage(calleePage, `${name}/callee`);
    if (serverLogs.length) log(`  [${name}] 服务端最近输出：${serverLogs.join("").slice(-1200)}`);
  } finally {
    await contextA.close().catch(() => undefined);
    await contextB.close().catch(() => undefined);
    if (proxy) await proxy.close().catch(() => undefined);
  }

  entry.summary = summarize(entry.samples);
  return entry;
}

function summarize(samples) {
  const ok = samples.filter((sample) => sample.ok);
  const values = (key) => ok.map((sample) => sample[key]).filter((value) => Number.isFinite(value));
  const pairs = {};
  for (const sample of ok) pairs[sample.icePair ?? "?"] = (pairs[sample.icePair ?? "?"] ?? 0) + 1;
  return {
    n: samples.length,
    success: ok.length,
    tRing: { p50: percentile(values("tRing"), 0.5), p90: percentile(values("tRing"), 0.9) },
    tAcceptClick: {
      p50: percentile(values("tAcceptClick"), 0.5),
      p90: percentile(values("tAcceptClick"), 0.9),
    },
    tSetup: { p50: percentile(values("tSetup"), 0.5), p90: percentile(values("tSetup"), 0.9) },
    tTotal: { p50: percentile(values("tTotal"), 0.5), p90: percentile(values("tTotal"), 0.9) },
    iceGatherMs: {
      p50: percentile(values("iceGatherMs"), 0.5),
      p90: percentile(values("iceGatherMs"), 0.9),
    },
    icePairs: pairs,
  };
}

async function dumpPage(page, label) {
  try {
    const body = await page.evaluate(() => (document.body?.innerText ?? "").slice(0, 600));
    console.log(`  [${label}] 页面文案：${body.replace(/\s+/g, " ").slice(0, 300)}`);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// 汇总输出
// ---------------------------------------------------------------------------
function formatTable(entries) {
  const lines = [];
  lines.push(
    "| 场景 | 成功/次数 | T_ring p50/p90 (ms) | T_setup p50/p90 (ms) | T_total p50/p90 (ms) | ICE 候选对 | pairRTT p50 (ms) | gather p50 (ms) | D/A/B 标记 |",
  );
  lines.push("|---|---|---|---|---|---|---|---|---|");
  const cell = (pair) =>
    pair && pair.p50 !== null ? `${pair.p50} / ${pair.p90 === null ? "—" : pair.p90}` : "—";
  for (const entry of entries) {
    const groups =
      entry.groups && entry.groups.length
        ? entry.groups
        : [{ acceptDelayMs: 0, samples: entry.samples, summary: entry.summary ?? summarize(entry.samples) }];
    for (const group of groups) {
      const summary = group.summary ?? summarize(group.samples ?? []);
      const label =
        group.acceptDelayMs > 0 ? `${entry.scenario} @+${group.acceptDelayMs}ms` : entry.scenario;
      const pairs = Object.entries(summary.icePairs ?? {})
        .map(([pair, count]) => `${pair}×${count}`)
        .join("，");
      // 标记取该组样本里全部为 true 才算 ✓（旧代码会显示 ✗，防止测错方案）。
      const samples = group.samples ?? [];
      const allTrue = (key) =>
        samples.length > 0 && samples.every((sample) => sample.markers?.[key] === true);
      const marks = samples.length
        ? `D=${allTrue("d_callIdFromClient") ? "✓" : "✗"} A=${
            allTrue("a_preansweredBeforeAccept") ? "✓" : "✗"
          } B=${allTrue("b_answerBeforeAccepted") ? "✓" : "✗"}`
        : "—";
      const rtts = samples
        .map((sample) => sample.icePairRttMs)
        .filter((value) => Number.isFinite(value));
      const pairRtt = rtts.length
        ? rtts.slice().sort((left, right) => left - right)[Math.floor(rtts.length / 2)]
        : null;
      lines.push(
        `| ${label} | ${summary.success}/${summary.n} | ${cell(summary.tRing)} | ${cell(summary.tSetup)} | ${cell(summary.tTotal)} | ${pairs || "—"} | ${pairRtt ?? "—"} | ${summary.iceGatherMs?.p50 ?? "—"} | ${marks} |`,
      );
    }
  }
  return lines.join("\n");
}

async function main() {
  mkdirSync(shotsDir, { recursive: true });
  log(`[bench] label=${label} n=${sampleCount} scenarios=${scenarioFilter.join(",")}`);
  log(`[bench] root=${root}`);
  log(`[bench] staticDir=${staticDir}`);

  if (!externalBaseUrl) {
    if (!serverPort) {
      serverPort = await findFreePort(19210);
    } else if (await portServing(serverPort)) {
      throw new Error(`端口 ${serverPort} 已被占用，换 --port 或先停掉旧进程`);
    }
    server = startServer();
    if (!(await waitForServer())) {
      throw new Error(`服务端没起来（端口 ${serverPort}）。最近的输出：\n${serverLogs.join("").slice(-2000)}`);
    }
    log(`[bench] 独立服务端已启动：http://127.0.0.1:${serverPort}`);
  } else {
    log(`[bench] 使用外部 base-url：${externalBaseUrl}（不启动本地服务端）`);
  }

  browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });

  try {
    for (const name of scenarioFilter) {
      const definition = SCENARIO_DEFS[name];
      if (!definition) {
        log(`[bench] 跳过未知场景：${name}`);
        continue;
      }
      if (externalBaseUrl && (definition.delayMs > 0 || definition.rate > 0)) {
        log(`[bench] 外部 base-url 模式下跳过代理场景：${name}`);
        continue;
      }
      log(`\n[bench] ===== ${name}（${definition.title}） =====`);
      await runScenario(name, definition);
    }
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await stopServer();
    if (!keepTemp) removeDbFiles();
  }

  const payload = {
    label,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    config: {
      n: sampleCount,
      warmup: warmupCount,
      acceptDelays,
      callMode,
      simulateOldCaller,
      extraUrlParams,
      scenarios: scenarioFilter,
      root,
      staticDir,
      serverPort: externalBaseUrl ? null : serverPort,
      baseUrl: externalBaseUrl,
      rtcConfigFile,
      icePolicy,
      node: process.version,
    },
    scenarios: results,
    browserErrors,
  };
  writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  log(`\n[bench] 结果已写入 ${outPath}`);
  log("\n" + formatTable(results));

  const totalSamples = results.reduce((sum, entry) => sum + entry.samples.length, 0);
  const totalFailures = results.reduce((sum, entry) => sum + entry.failures.length, 0);
  log(`\n[bench] 总计 ${totalSamples} 次成功采样，${totalFailures} 次失败记录，耗时 ${(payload.durationMs / 1000).toFixed(1)}s`);
  if (totalSamples === 0) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(`\n[bench] 失败：${error instanceof Error ? error.stack : String(error)}`);
  if (serverLogs.length) console.error(`[bench] 服务端最近输出：\n${serverLogs.join("").slice(-2000)}`);
  if (browser) await browser.close().catch(() => undefined);
  await stopServer();
  if (!keepTemp) removeDbFiles();
  process.exitCode = 1;
});
