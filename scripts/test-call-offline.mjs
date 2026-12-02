/**
 * 离线呼叫最小回归（旧脚本「离线必须报错/关闭」已被新语义取代）：
 *
 *   1. 脚本自己 spawn 一个独立服务端（端口 18997 + .data 临时库），不碰 8787/8788；
 *   2. 只有林一登录（苏晚从未上线，= 真正的「不在线用户」）；
 *   3. 林一对离线的苏晚发起视频通话 → 主叫界面保持「正在呼叫」并提示「对方不在线」，
 *      不再 409 直接失败（这是本次需求的核心变化）；
 *   4. 苏晚在另一个 context 首次登录 → 服务端在 WS 连上时补送 call:incoming(offline:true)
 *      → 苏晚看到来电 → 接听 → 双方进入「通话中」且双向有媒体数据；
 *   5. 林一挂断 → 双方界面关闭 + 会话里留下通话记录。
 *
 * 和 scripts/test-call-offline-answer.mjs 的区别：那个脚本覆盖「已登录过、关闭页面后又重开」，
 * 本脚本覆盖「从头到尾没上线过、直到被呼叫后才第一次打开 App」。
 *
 * 跑之前先构建 dist：node scripts/build.mjs
 * 并行开发可用自己的构建产物：
 *   BUILD_OUT=/tmp/t4-dist node scripts/build.mjs
 *   T4_STATIC_DIR=/tmp/t4-dist PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-call-offline.mjs
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.CALL_OFFLINE_E2E_PORT ?? 18997);
const base = `http://127.0.0.1:${port}`;
const staticDir = path.resolve(process.env.T4_STATIC_DIR ?? path.join(root, "dist"));
const distIndex = path.join(staticDir, "index.html");
const dbPath = path.join(root, ".data", `t4-call-offline-firstlogin-${process.pid}.db`);
const shotsDir = path.join(root, "shots");

const results = [];
const browserErrors = [];
let server = null;
let serverLogs = [];

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function removeDbFiles() {
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    rmSync(file, { force: true });
  }
}

async function shot(page, name) {
  const file = path.join(shotsDir, name);
  await page.screenshot({ path: file }).catch(() => undefined);
  return file;
}

async function portServing() {
  try {
    const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}

function startServer() {
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: String(port),
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
      PUSH_CONFIG_FILE: path.join(os.tmpdir(), "t4-push.json"),
      // 15s 足够「被叫首次登录 + 接听」；超时语义由 server/test/calls-offline.test.ts 覆盖。
      CALL_OFFLINE_RING_TIMEOUT_MS: "15000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const collect = (chunk) => {
    serverLogs.push(String(chunk));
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
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return true;
    } catch {
      // 还没起来。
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

/** 拦一层 RTCPeerConnection，读连接状态和收发字节。 */
async function instrument(context) {
  await context.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    if (!Native) return;
    const pcs = [];
    Object.defineProperty(window, "__pcs", { value: pcs, configurable: true });
    window.RTCPeerConnection = class extends Native {
      constructor(...args) {
        super(...args);
        pcs.push(this);
      }
    };
  });
}

async function openPage(context, label) {
  const page = await context.newPage();
  page.on("pageerror", (error) => browserErrors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(`[${label}] console: ${message.text()}`);
  });
  return page;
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

async function loginDemo(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  // 演示账号一键进入：`.demo-account` 按钮里带姓名。
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 25_000 });
  // 桌面宽度下连接状态被 CSS 收起来了（display:none），只等它挂上 DOM。
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: 20_000 });
  await page.waitForTimeout(400);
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

async function peerStats(page) {
  return page.evaluate(async () => {
    const alive = (window.__pcs ?? []).filter((pc) => pc.signalingState !== "closed");
    const pc = alive[alive.length - 1];
    if (!pc) return null;
    const report = await pc.getStats();
    const stats = {
      state: pc.connectionState,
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

async function waitActive(page, label, timeout = 30_000) {
  try {
    await page.waitForSelector(".call-overlay.active", { timeout });
    return true;
  } catch {
    console.log(`  [${label}] 未接通界面：${await page.locator(".call-overlay").innerText().catch(() => "(没有 overlay)")}`);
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

async function lastCallRecord(page) {
  try {
    const record = page.locator('[data-testid="call-record"]').last();
    await record.waitFor({ state: "visible", timeout: 8_000 });
    return (await record.innerText()).replace(/\s+/g, " ").trim();
  } catch {
    return null;
  }
}

const contextArgs = {
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
  permissions: ["camera", "microphone"],
};

let browser = null;
let callerPage = null;
let calleePage = null;

try {
  mkdirSync(shotsDir, { recursive: true });
  if (!existsSync(distIndex)) {
    console.error(
      `✗ 没有找到 ${distIndex}\n  请先构建前端：node scripts/build.mjs（或传 T4_STATIC_DIR 指向自己的构建产物）`,
    );
    process.exit(1);
  }
  if (await portServing()) {
    console.error(`✗ 端口 ${port} 已被占用；先停掉旧进程，或用 CALL_OFFLINE_E2E_PORT 换端口。`);
    process.exit(1);
  }

  server = startServer();
  if (!(await waitForServer())) {
    console.error(`✗ 服务端没能起来（端口 ${port}）。最近的输出：`);
    console.error(serverLogs.join("").slice(-3000));
    process.exit(1);
  }
  console.log(`INFO  独立服务端已启动 — ${base} · 静态目录=${staticDir}`);

  browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  const contextA = await browser.newContext(contextArgs);
  const contextB = await browser.newContext(contextArgs);
  await instrument(contextA);
  await instrument(contextB);

  // ---------- 1. 只有林一登录；苏晚从头到尾没上线 ----------
  callerPage = await openPage(contextA, "林一");
  await loginDemo(callerPage, "林一");
  const callerData = await readBootstrap(callerPage);
  const direct = callerData.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer.name === "苏晚",
  );
  if (!direct) throw new Error("林一和苏晚没有单聊，无法测试通话");
  check("林一登录成功，苏晚当前不在线", true, `${callerData.me.name} → ${direct.peer.name}`);

  // ---------- 2. 呼叫离线的苏晚：界面保持等待，不报错 ----------
  await openChat(callerPage, direct.peer.name);
  await callerPage.getByRole("button", { name: "视频通话", exact: true }).click();
  await callerPage.waitForSelector(".call-overlay", { timeout: 8_000 });
  await callerPage.waitForTimeout(2_500); // 旧实现 1.6s 后就被 409 关掉；新语义必须保持
  const stillWaiting =
    (await callerPage.locator(".call-overlay").count()) === 1 &&
    (await callerPage.locator(".call-finished").count()) === 0;
  const subtitle = await callerPage.locator(".call-stage p").innerText().catch(() => "");
  const hint = await callerPage
    .locator('[data-testid="call-offline-hint"]')
    .innerText()
    .catch(() => "");
  check("对方从未上线时，呼叫界面保持等待、不报错", stillWaiting, subtitle);
  check(
    "主叫看到「对方不在线 / 已发送来电提醒」提示",
    subtitle.includes("对方不在线") && hint.includes("自动响铃"),
    `${subtitle} / ${hint.replace(/\s+/g, " ")}`,
  );
  await shot(callerPage, "call-offline-firstlogin-01-caller-waiting.png");

  // ---------- 3. 苏晚首次登录（新 context） → 收到上线补送的来电 ----------
  calleePage = await openPage(contextB, "苏晚");
  await loginDemo(calleePage, "苏晚");
  await calleePage.waitForSelector(".call-overlay", { timeout: 20_000 });
  const incomingTitle = await calleePage.locator(".call-stage h2").innerText();
  const incomingSubtitle = await calleePage.locator(".call-stage p").innerText();
  check(
    "苏晚首次登录就收到补送来的来电",
    incomingTitle.includes("来电") && incomingSubtitle.includes("邀请你视频通话"),
    `${incomingTitle} / ${incomingSubtitle}`,
  );
  await shot(calleePage, "call-offline-firstlogin-02-callee-incoming.png");

  // ---------- 4. 接听 → 接通 → 媒体数据流动 ----------
  await calleePage.getByRole("button", { name: "接听" }).click();
  const callerActive = await waitActive(callerPage, "林一");
  const calleeActive = await waitActive(calleePage, "苏晚");
  check("双方都进入「通话中」", callerActive && calleeActive, `林一=${callerActive} 苏晚=${calleeActive}`);

  if (callerActive && calleeActive) {
    const callerStats = await waitMedia(callerPage);
    const calleeStats = await waitMedia(calleePage);
    check(
      "双方 PeerConnection 已 connected 且音视频双向收发字节 > 0",
      Boolean(
        callerStats &&
          calleeStats &&
          callerStats.state === "connected" &&
          calleeStats.state === "connected" &&
          callerStats.inbound.audio > 0 &&
          callerStats.inbound.video > 0 &&
          callerStats.outbound.audio > 0 &&
          callerStats.outbound.video > 0 &&
          calleeStats.inbound.audio > 0 &&
          calleeStats.inbound.video > 0 &&
          calleeStats.outbound.audio > 0 &&
          calleeStats.outbound.video > 0,
      ),
      `林一 state=${callerStats?.state}，苏晚 state=${calleeStats?.state}`,
    );
    await shot(callerPage, "call-offline-firstlogin-03-active.png");

    // ---------- 5. 挂断 → 双方界面关闭 + 通话记录 ----------
    await callerPage.getByRole("button", { name: "挂断" }).click();
    check(
      "挂断后双方通话界面关闭",
      (await waitOverlayGone(callerPage)) && (await waitOverlayGone(calleePage)),
    );
    const record = await lastCallRecord(callerPage);
    check(
      "会话里留下「视频通话 + 通话时长」记录",
      Boolean(record && record.includes("视频通话") && /通话时长 \d{2}:\d{2}/.test(record)),
      record ?? "没有通话记录",
    );
    await shot(callerPage, "call-offline-firstlogin-04-record.png");
  }
} catch (error) {
  check("测试脚本执行完成", false, error instanceof Error ? error.message : String(error));
  console.error(error);
  console.error(`\n[服务端最近输出]\n${serverLogs.join("").slice(-3000)}`);
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await stopServer();
  removeDbFiles();
}

const pageErrors = browserErrors.filter(
  (line) => !/favicon|Failed to load resource: the server responded with a status of 404/i.test(line),
);
if (pageErrors.length) {
  console.log("\n浏览器日志（error 级）：");
  for (const line of pageErrors.slice(0, 20)) console.log(`  ${line}`);
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) console.log(`  - ${item.name}${item.detail ? `：${item.detail}` : ""}`);
  process.exitCode = 1;
}
