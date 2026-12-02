/**
 * 离线来电 + 上线补送端到端测试（对应用户需求「不在线用户也可以接听电话」）。
 *
 * 覆盖流程（1:1 视频通话）：
 *   1. 脚本自己 spawn 一个独立的 node 服务端（端口 18995 + .data 下的临时库），
 *      不碰用户正在用的 8787/8788；
 *   2. 林一、苏晚分别用演示账号一键登录，确认林一收到苏晚在线的 presence；
 *   3. 苏晚关闭页面（同一 context 的 localStorage 保留登录 token）→ 林一看到对方离线；
 *   4. 林一对离线的苏晚发起视频通话：主叫通话界面保持「正在呼叫」、不报错、不自动关闭，
 *      并显示「不在线 / 等待接听」类提示（新语义，旧实现会 409 直接关掉）；
 *   5. 苏晚在同一 context 新开页面（自动登录）→ 收到上线补送的来电（offline: true）→ 接听；
 *   6. 双方进入「通话中」，PeerConnection connectionState === "connected" 且双向收发字节 > 0；
 *   7. 林一挂断 → 双方界面关闭、会话里留下「视频通话 + 时长」的通话记录。
 *
 * 另外顺带验证「提速」的两条验收项：
 *   - 登录后自动预热 /api/rtc-config（不用等第一次点通话）；
 *   - 本次通话第一个 RTCPeerConnection 的 iceServers 里已经带服务端下发的 TURN。
 *
 * 跑之前先构建 dist（服务端用 dist 提供前端静态文件；本脚本不会自己构建）：
 *   node scripts/build.mjs
 * 并行开发时建议构建到独立目录，别和其它会话互相覆盖：
 *   BUILD_OUT=/tmp/t4-dist node scripts/build.mjs
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-call-offline-answer.mjs
 *   T4_STATIC_DIR=/tmp/t4-dist PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-call-offline-answer.mjs
 *   CALL_E2E_PORT=19095 node scripts/test-call-offline-answer.mjs   # 端口冲突时换一个
 *   T4_RTC_CONFIG_FILE=/path/to/rtc.json ...                        # 换一份静态 TURN 配置
 *
 * 说明：默认只跑这一条链路，不覆盖「无人接听超时 / 群通话离线成员 / Web Push」，
 * 那些由 server/test/calls-offline.test.ts、server/test/push.test.ts 和 scripts/test-group-call.mjs 覆盖。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.CALL_E2E_PORT ?? 18995);
const base = `http://127.0.0.1:${port}`;
// 默认用工作区 dist；并行开发时传 T4_STATIC_DIR 指向自己的构建产物。
const staticDir = path.resolve(process.env.T4_STATIC_DIR ?? path.join(root, "dist"));
const distIndex = path.join(staticDir, "index.html");
const dbPath = path.join(root, ".data", `t4-call-offline-answer-${process.pid}.db`);
const shotsDir = path.join(root, "shots");
// 静态 TURN 配置：只为验证「首呼 PC 已带 TURN」，不要求本机真有 TURN 服务。
const ownsRtcConfig = !process.env.T4_RTC_CONFIG_FILE;
const rtcConfigPath = path.resolve(
  process.env.T4_RTC_CONFIG_FILE ?? path.join(os.tmpdir(), "t4-rtc.json"),
);
// 推送 VAPID 密钥写到 /tmp，避免每次测试都往工作区 .data/push.json 写东西。
const pushConfigPath = path.join(os.tmpdir(), "t4-push.json");

const results = [];
const notes = [];
const browserErrors = [];
let server = null;
let serverLogs = [];

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function note(name, detail) {
  notes.push({ name, detail });
  console.log(`INFO  ${name}${detail ? ` — ${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function shot(page, name) {
  const file = path.join(shotsDir, name);
  await page.screenshot({ path: file }).catch(() => undefined);
  return file;
}

// ---------------------------------------------------------------------------
// 独立服务端：启动 / 健康检查 / 关闭
// ---------------------------------------------------------------------------

function removeDbFiles() {
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    rmSync(file, { force: true });
  }
}

/** 端口上是不是已经有一个能响应 /api/health 的服务（= 端口被占用）。 */
async function portServing() {
  try {
    const response = await fetch(`${base}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function startServer() {
  removeDbFiles();
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      // 强制开发模式：避免继承到生产环境的 APP_SECRET 校验；静态文件仍由 STATIC_DIR 提供。
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: String(port),
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
      RTC_CONFIG_FILE: rtcConfigPath,
      PUSH_CONFIG_FILE: pushConfigPath,
      // 离线响铃留得比默认 90s 短一点，够重新打开页面 + 接听即可；
      // 超时语义由 server/test/calls-offline.test.ts 用小超时单独覆盖。
      CALL_OFFLINE_RING_TIMEOUT_MS: "20000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const collect = (chunk) => {
    serverLogs.push(String(chunk));
    // 只留最近一批日志，失败时够定位就行。
    if (serverLogs.length > 200) serverLogs = serverLogs.slice(-100);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.on("exit", (code, signal) => {
    serverLogs.push(`[server 退出] code=${code} signal=${signal}`);
  });
  return child;
}

async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) return false;
    try {
      const response = await fetch(`${base}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        const body = await response.json().catch(() => null);
        if (body?.ok) return true;
      }
    } catch {
      // 还没起来，继续等。
    }
    await sleep(250);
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
// 浏览器注入脚本：记录 WS 事件 / presence / RTCPeerConnection
// ---------------------------------------------------------------------------

/**
 * 每个页面在 document 起来前注入三样东西：
 * - window.__events：服务端 WS 事件（只留最近 300 条），用来核对 peerOffline / offline 等新协议字段；
 * - window.__presence：userId -> 是否在线，用来等「对方离线 / 上线」；
 * - window.__pcs：所有 RTCPeerConnection，用来读连接状态、收发字节；
 * - window.__pcConfigs：每个 PeerConnection 的构造参数，用来验证首呼已带 TURN。
 */
async function instrument(context) {
  await context.addInitScript(() => {
    window.__events = [];
    window.__presence = window.__presence ?? {};
    const NativeWebSocket = window.WebSocket;
    if (NativeWebSocket) {
      window.WebSocket = new Proxy(NativeWebSocket, {
        construct(Target, args) {
          const socket = new Target(...args);
          socket.addEventListener("message", (message) => {
            try {
              const event = JSON.parse(String(message.data));
              if (!event || typeof event.type !== "string") return;
              if (event.type === "presence:init") {
                for (const userId of event.userIds ?? []) {
                  window.__presence[userId] = true;
                }
              } else if (event.type === "presence") {
                window.__presence[event.userId] = Boolean(event.online);
              }
              window.__events.push(event);
              if (window.__events.length > 300) window.__events.shift();
            } catch {
              // 服务端只会发 JSON；解析失败直接忽略。
            }
          });
          return socket;
        },
      });
    }
    const NativePeerConnection = window.RTCPeerConnection;
    if (!NativePeerConnection) return;
    const pcs = [];
    const pcConfigs = [];
    Object.defineProperty(window, "__pcs", { value: pcs, configurable: true });
    Object.defineProperty(window, "__pcConfigs", { value: pcConfigs, configurable: true });
    window.RTCPeerConnection = class extends NativePeerConnection {
      constructor(...args) {
        super(...args);
        pcs.push(this);
        pcConfigs.push(args[0] ?? null);
      }
    };
  });
}

// ---------------------------------------------------------------------------
// 页面工具函数（参考 scripts/test-call.mjs）
// ---------------------------------------------------------------------------

async function openPage(context, label) {
  const page = await context.newPage();
  // 记录页面请求 /api/rtc-config 的时间，用来验证登录后的 ICE/TURN 预热。
  page.rtcConfigRequests = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/rtc-config")) page.rtcConfigRequests.push(Date.now());
  });
  page.on("pageerror", (error) => browserErrors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(`[${label}] console: ${message.text()}`);
  });
  return page;
}

async function login(context, label, name) {
  const page = await openPage(context, label);
  await page.goto(base, { waitUntil: "networkidle" });
  // 演示账号一键进入：`.demo-account` 按钮里带姓名。
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 25_000 });
  // 桌面宽度下连接状态被 CSS 收起来了（display:none），所以只等它挂上 DOM。
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: 20_000 });
  await page.waitForTimeout(400);
  return page;
}

/** 从 bootstrap 找当前账号和被叫方的单聊，避免依赖演示库里可能被改过的昵称。 */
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

async function openChat(page, peerName) {
  await page.locator(".conversation", { hasText: peerName }).first().click();
  await page.waitForFunction(
    (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
    peerName,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(300);
}

async function openChatWith(page, peerId) {
  const data = await readBootstrap(page);
  const direct = data.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer.id === peerId,
  );
  if (!direct) throw new Error("当前账号和对方没有单聊，无法测试通话");
  await openChat(page, direct.peer.name);
  return direct.peer.name;
}

/** 等 WS 上的 presence 达到期望值；超时返回 false 由调用方决定是否兜底。 */
async function waitPresence(page, userId, online, timeout = 10_000) {
  try {
    await page.waitForFunction(
      ({ id, expected }) => window.__presence?.[id] === expected,
      { id: userId, expected: online },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 最近一条指定类型的 WS 事件。 */
async function lastEvent(page, type) {
  return page.evaluate((eventType) => {
    const list = (window.__events ?? []).filter((event) => event.type === eventType);
    return list.length ? list[list.length - 1] : null;
  }, type);
}

/** 本页创建过多少个 RTCPeerConnection。 */
async function pcCount(page) {
  return page.evaluate(() => (window.__pcs ?? []).length);
}

/** 本页第一个 RTCPeerConnection 的 iceServers（扁平 urls 列表）；读不到返回 []。 */
async function firstPcIceUrls(page) {
  return page.evaluate(() => {
    const configs = window.__pcConfigs ?? [];
    if (!configs.length) return [];
    const servers = configs[0]?.iceServers ?? [];
    return servers
      .flatMap((server) => {
        const urls = server?.urls;
        return Array.isArray(urls) ? urls : urls ? [urls] : [];
      })
      .map(String);
  });
}

/** 最近一次通话的 PeerConnection 统计（跳过已经关闭的旧连接）。 */
async function peerStats(page) {
  return page.evaluate(async () => {
    const alive = (window.__pcs ?? []).filter((pc) => pc.signalingState !== "closed");
    const pc = alive[alive.length - 1];
    if (!pc) return null;
    const report = await pc.getStats();
    const stats = {
      state: pc.connectionState,
      ice: pc.iceConnectionState,
      inbound: { audio: 0, video: 0 },
      outbound: { audio: 0, video: 0 },
    };
    report.forEach((item) => {
      if (item.type === "inbound-rtp") {
        stats.inbound[item.kind] = (stats.inbound[item.kind] ?? 0) + (item.bytesReceived ?? 0);
      }
      if (item.type === "outbound-rtp") {
        stats.outbound[item.kind] = (stats.outbound[item.kind] ?? 0) + (item.bytesSent ?? 0);
      }
    });
    return stats;
  });
}

/** 轮询到两端都 connected 且双向有字节（音视频都 > 0），返回最后一次统计。 */
async function waitMedia(page, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  let stats = null;
  while (Date.now() < deadline) {
    stats = await peerStats(page);
    if (
      stats &&
      stats.state === "connected" &&
      stats.inbound.audio > 0 &&
      stats.inbound.video > 0 &&
      stats.outbound.audio > 0 &&
      stats.outbound.video > 0
    ) {
      return stats;
    }
    await page.waitForTimeout(300);
  }
  return stats;
}

function mediaDetail(stats) {
  if (!stats) return "没有 PeerConnection";
  return (
    `state=${stats.state} ice=${stats.ice} ` +
    `收 audio/video=${stats.inbound.audio}/${stats.inbound.video} ` +
    `发 audio/video=${stats.outbound.audio}/${stats.outbound.video}`
  );
}

async function waitActive(page, label, timeout = 30_000) {
  try {
    await page.waitForSelector(".call-overlay.active", { timeout });
    return true;
  } catch {
    const text = await page.locator(".call-overlay").innerText().catch(() => "(没有 overlay)");
    note(`${label} 未接通时的界面`, text.replace(/\s+/g, " ").slice(0, 200));
    return false;
  }
}

async function waitOverlayGone(page, timeout = 8_000) {
  try {
    await page.waitForFunction(() => !document.querySelector(".call-overlay"), null, { timeout });
    return true;
  } catch {
    return false;
  }
}

/** 读取聊天里最新一条通话记录卡片；读不到返回 null，不抛错。 */
async function lastCallRecord(page) {
  try {
    const record = page.locator('[data-testid="call-record"]').last();
    await record.waitFor({ state: "visible", timeout: 8_000 });
    return (await record.innerText()).replace(/\s+/g, " ").trim();
  } catch {
    return null;
  }
}

/** 失败时把页面上的关键文案打出来，方便定位是界面没更新还是服务端没实现。 */
async function dumpPageText(page, label) {
  try {
    const overlay = await page.locator(".call-overlay").innerText().catch(() => "");
    const toast = await page.locator(".toast").last().innerText().catch(() => "");
    const body = await page.evaluate(() => (document.body?.innerText ?? "").slice(0, 800));
    console.log(
      `\n[${label}] 页面文案：${(overlay || body).replace(/\s+/g, " ").slice(0, 300)}` +
        `${toast ? `\n[${label}] toast：${toast.replace(/\s+/g, " ")}` : ""}`,
    );
  } catch {
    // 页面可能已经关了，忽略。
  }
}

const mediaContextArgs = {
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
  permissions: ["camera", "microphone"],
};

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

let browser = null;
let callerPage = null;
let calleePage = null;
let calleePage2 = null;

try {
  mkdirSync(shotsDir, { recursive: true });

  if (!existsSync(distIndex)) {
    console.error(
      `✗ 没有找到 ${distIndex}\n` +
        "  请先构建前端：node scripts/build.mjs（服务端用 dist 提供页面和脚本）\n" +
        "  并行开发时可以用 BUILD_OUT=/tmp/t4-dist 构建，再传 T4_STATIC_DIR=/tmp/t4-dist 跑本脚本",
    );
    process.exit(1);
  }
  if (ownsRtcConfig) {
    writeFileSync(
      rtcConfigPath,
      JSON.stringify({
        turn: {
          urls: ["turn:127.0.0.1:3478"],
          username: "t4-user",
          credential: "t4-pass",
        },
      }),
    );
  }
  if (await portServing()) {
    console.error(
      `✗ 端口 ${port} 上已经有服务在跑（可能是上一次测试没退干净）。\n` +
        "  请先停掉它，或用 CALL_E2E_PORT=19095 换一个端口。",
    );
    process.exit(1);
  }

  // ---------- 0. 起独立服务端 ----------
  server = startServer();
  if (!(await waitForServer())) {
    console.error(`✗ 服务端没能起来（端口 ${port}）。最近的输出：`);
    console.error(serverLogs.join("").slice(-3000));
    process.exit(1);
  }
  note(
    "独立服务端已启动",
    `${base} · DB=${path.relative(root, dbPath)} · 静态目录=${staticDir}`,
  );

  browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });

  const contextA = await browser.newContext(mediaContextArgs);
  const contextB = await browser.newContext(mediaContextArgs);
  await instrument(contextA);
  await instrument(contextB);

  // ---------- 1. 登录 + 确认 presence ----------
  callerPage = await login(contextA, "林一", "林一");
  calleePage = await login(contextB, "苏晚", "苏晚");

  const callerData = await readBootstrap(callerPage);
  const calleeData = await readBootstrap(calleePage);
  const callerId = callerData.me.id;
  const peerId = calleeData.me.id;
  const callerName = callerData.me.name;
  const direct = callerData.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer.id === peerId,
  );
  if (!direct) throw new Error("林一和苏晚没有单聊，无法测试通话");
  const peerName = direct.peer.name;

  check("演示账号一键登录成功", Boolean(callerId && peerId), `${callerName} / ${calleeData.me.name}`);

  // 提速验收①：登录拿到 bootstrap 后应自动预热 /api/rtc-config，不必等第一次点通话。
  const prewarmDeadline = Date.now() + 8_000;
  while (callerPage.rtcConfigRequests.length === 0 && Date.now() < prewarmDeadline) {
    await callerPage.waitForTimeout(150);
  }
  check(
    "登录后自动预热 ICE/TURN 配置（无需点通话）",
    callerPage.rtcConfigRequests.length > 0,
    `林一页面 /api/rtc-config 请求 ${callerPage.rtcConfigRequests.length} 次`,
  );

  await openChat(callerPage, peerName);
  check("林一先看到苏晚在线", await waitPresence(callerPage, peerId, true, 10_000));

  // ---------- 2. 苏晚关闭页面（保留 context 里的 token），等林一看到离线 ----------
  await calleePage.close();
  calleePage = null;
  const wentOffline = await waitPresence(callerPage, peerId, false, 12_000);
  check("苏晚关闭页面后林一收到离线 presence", wentOffline);
  if (!wentOffline) {
    // presence 记录只是测试工具；没抓到就固定等一会，确保服务端已经处理完断线。
    note("presence 未捕获离线", "改用固定等待 2.5s 继续");
    await callerPage.waitForTimeout(2_500);
  }

  // ---------- 3. 林一对离线苏晚发起视频通话：界面保持、显示离线等待 ----------
  await callerPage.getByRole("button", { name: "视频通话", exact: true }).click();
  await callerPage.waitForSelector(".call-overlay", { timeout: 8_000 });
  const outgoingTitle = await callerPage.locator(".call-stage h2").innerText().catch(() => "");
  check("林一进入「正在呼叫」", outgoingTitle.includes("正在呼叫"), outgoingTitle);

  // 旧实现会在 call:invite 收到 409 后 ~1.6s 关掉界面；新语义必须保持。
  await callerPage.waitForTimeout(2_500);
  const overlayPersist = (await callerPage.locator(".call-overlay").count()) === 1;
  const overlayText = (await callerPage.locator(".call-overlay").innerText().catch(() => ""))
    .replace(/\s+/g, " ")
    .trim();
  check("离线呼叫后主叫通话界面保持显示（不因 409 自动关闭）", overlayPersist, overlayText.slice(0, 200));
  const offlineSubtitle = await callerPage.locator(".call-stage p").innerText().catch(() => "");
  const offlineHint = await callerPage
    .locator('[data-testid="call-offline-hint"]')
    .innerText()
    .catch(() => "");
  check(
    "主叫副标题提示「对方不在线 / 已发送来电提醒」",
    offlineSubtitle.includes("对方不在线") && offlineSubtitle.includes("来电提醒"),
    offlineSubtitle,
  );
  check(
    "主叫副标题下方有「上线自动响铃、可直接接听」说明",
    offlineHint.includes("自动响铃") && offlineHint.includes("接听"),
    offlineHint.replace(/\s+/g, " "),
  );
  check(
    "离线等待期间没有「无法呼叫 / 通话失败」类文案",
    !/无法呼叫|通话失败/.test(overlayText),
    overlayText.slice(0, 160),
  );
  note("离线响铃阶段主叫已建 PeerConnection 数", String(await pcCount(callerPage)));
  await shot(callerPage, "call-offline-answer-01-caller-offline-waiting.png");

  // 协议字段核对：call:ringing 必须带 peerOffline / ringExpiresAt。
  const ringingEvent = await lastEvent(callerPage, "call:ringing");
  check(
    "call:ringing 带 peerOffline: true",
    Boolean(ringingEvent && ringingEvent.peerOffline === true),
    ringingEvent ? `peerOffline=${ringingEvent.peerOffline}` : "没有收到 call:ringing",
  );
  const ringRemaining = ringingEvent?.ringExpiresAt ? ringingEvent.ringExpiresAt - Date.now() : null;
  check(
    "call:ringing 带未来的 ringExpiresAt（离线响铃 20s）",
    typeof ringRemaining === "number" && ringRemaining > 8_000 && ringRemaining <= 25_000,
    `${ringRemaining}ms`,
  );

  // ---------- 4. 苏晚在同一 context 新开页面：自动登录 + 收到补送的来电 ----------
  calleePage2 = await openPage(contextB, "苏晚-重新打开");
  await calleePage2.goto(base, { waitUntil: "domcontentloaded" });
  const autoLoggedIn = await calleePage2
    .waitForSelector(".app-shell", { timeout: 25_000 })
    .then(() => true)
    .catch(() => false);
  check("苏晚重新打开页面后自动登录（token 还在）", autoLoggedIn);
  if (!autoLoggedIn) throw new Error("苏晚新页面没有自动登录，无法继续接听流程");
  await calleePage2.waitForSelector(".connection.ok", { state: "attached", timeout: 20_000 });

  await calleePage2.waitForSelector(".call-overlay", { timeout: 20_000 });
  const incomingTitle = await calleePage2.locator(".call-stage h2").innerText();
  const incomingSubtitle = await calleePage2.locator(".call-stage p").innerText();
  check("苏晚上线后收到补送的来电界面", incomingTitle.includes("来电"), `${incomingTitle} / ${incomingSubtitle}`);
  check(
    "补送来电文案标明视频通话",
    incomingSubtitle.includes("邀请你视频通话"),
    incomingSubtitle,
  );
  await shot(calleePage2, "call-offline-answer-02-callee-incoming.png");

  const incomingEvent = await lastEvent(calleePage2, "call:incoming");
  check(
    "call:incoming 带 offline: true",
    Boolean(incomingEvent && incomingEvent.offline === true),
    incomingEvent ? `offline=${incomingEvent.offline}` : "没有收到 call:incoming",
  );
  check(
    "补送来电和主叫的 callId 一致",
    Boolean(incomingEvent && ringingEvent && incomingEvent.callId === ringingEvent.callId),
    `${incomingEvent?.callId ?? "?"} vs ${ringingEvent?.callId ?? "?"}`,
  );

  // ---------- 5. 接听 → 双方连接 + 媒体收发 ----------
  await calleePage2.getByRole("button", { name: "接听" }).click();
  const callerActive = await waitActive(callerPage, "林一");
  const calleeActive = await waitActive(calleePage2, "苏晚");
  check("双方都进入「通话中」", callerActive && calleeActive, `林一=${callerActive} 苏晚=${calleeActive}`);

  if (callerActive && calleeActive) {
    const callerStats = await waitMedia(callerPage, 20_000);
    const calleeStats = await waitMedia(calleePage2, 20_000);
    check(
      "林一 PeerConnection 已 connected",
      callerStats?.state === "connected",
      mediaDetail(callerStats),
    );
    check(
      "苏晚 PeerConnection 已 connected",
      calleeStats?.state === "connected",
      mediaDetail(calleeStats),
    );
    const bothBytes =
      Boolean(callerStats && calleeStats) &&
      callerStats.inbound.audio > 0 &&
      callerStats.inbound.video > 0 &&
      callerStats.outbound.audio > 0 &&
      callerStats.outbound.video > 0 &&
      calleeStats.inbound.audio > 0 &&
      calleeStats.inbound.video > 0 &&
      calleeStats.outbound.audio > 0 &&
      calleeStats.outbound.video > 0;
    check("双方音视频双向收发字节 > 0", bothBytes, `林一 ${mediaDetail(callerStats)}`);

    // 提速验收②：本次通话（= 本页首呼）的 PeerConnection 已带服务端下发的 TURN，
    // 说明 ICE 预热在第一次呼叫前就完成了，不用等第一次呼叫才去拿 TURN 凭证。
    const iceUrls = await firstPcIceUrls(callerPage);
    check(
      "首呼 PeerConnection 已带服务端下发的 TURN（ICE 预热生效）",
      iceUrls.some((url) => url.startsWith("turn:") || url.startsWith("turns:")),
      JSON.stringify(iceUrls),
    );
    await shot(callerPage, "call-offline-answer-03-active-caller.png");
    await shot(calleePage2, "call-offline-answer-04-active-callee.png");
  }

  // ---------- 6. 林一挂断 → 界面关闭 + 通话记录 ----------
  if (callerActive && calleeActive) {
    await callerPage.getByRole("button", { name: "挂断" }).click();
    const callerClosed = await waitOverlayGone(callerPage);
    const calleeClosed = await waitOverlayGone(calleePage2);
    check(
      "挂断后双方通话界面关闭",
      callerClosed && calleeClosed,
      `林一=${callerClosed} 苏晚=${calleeClosed}`,
    );

    await openChatWith(callerPage, peerId);
    const callerRecord = await lastCallRecord(callerPage);
    check(
      "林一会话里留下「视频通话 + 通话时长」记录",
      Boolean(callerRecord && callerRecord.includes("视频通话") && /通话时长 \d{2}:\d{2}/.test(callerRecord)),
      callerRecord ?? "没有通话记录",
    );
    await shot(callerPage, "call-offline-answer-05-record.png");

    await openChatWith(calleePage2, callerId);
    const calleeRecord = await lastCallRecord(calleePage2);
    check(
      "苏晚也能看到同一条通话记录",
      Boolean(calleeRecord && calleeRecord.includes("视频通话")),
      calleeRecord ?? "没有通话记录",
    );
  } else {
    check("挂断与通话记录（需要先接通）", false, "双方没有接通，后续流程跳过");
  }
} catch (error) {
  check("测试脚本执行完成", false, error instanceof Error ? error.message : String(error));
  console.error(error);
  if (callerPage) await dumpPageText(callerPage, "林一");
  if (calleePage2) await dumpPageText(calleePage2, "苏晚");
  console.error(`\n[服务端最近输出]\n${serverLogs.join("").slice(-3000)}`);
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await stopServer();
  removeDbFiles();
  if (ownsRtcConfig) rmSync(rtcConfigPath, { force: true });
}

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------

const pageErrors = browserErrors.filter(
  (line) => !/favicon|Failed to load resource: the server responded with a status of 404/i.test(line),
);
if (pageErrors.length) {
  console.log("\n浏览器日志（error 级）：");
  for (const line of pageErrors.slice(0, 20)) console.log(`  ${line}`);
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (notes.length) console.log(`（另有 ${notes.length} 条 INFO）`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) console.log(`  - ${item.name}${item.detail ? `：${item.detail}` : ""}`);
  console.log("\n提示：离线呼叫相关断言失败时，先确认服务端/前端已实现离线来电与上线补送，");
  console.log("      并重新构建 dist：node scripts/build.mjs");
  process.exitCode = 1;
}
