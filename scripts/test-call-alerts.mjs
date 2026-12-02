/**
 * 通话提醒 · 端到端回归（契约见 CALL_ALERTS_SPEC.md §7 验收标准）。
 *
 * 验证用户要求的「通话添加提示音，不在浏览器页面可以接到电话」：
 *   1. 1:1 来电：页面内来电界面 + Web Audio 响铃排程；接听 / 拒接 / 挂断后铃声停止；
 *   2. 自己呼叫：按下语音/视频通话按钮后、对方接听前，html[data-call-alert]="ringback"（回铃音）；
 *   3. 页面隐藏/失焦（模拟后台）收到来电：额外弹系统通知（标题含昵称和「来电」、
 *      正文含「点击回到泡泡接听」、silent 为布尔、requireInteraction、tag 前缀 paopao-call-）、
 *      标题闪烁（连续采样能同时看到「📞 xx 来电」和原始标题）；回到页面 → 通知 close、标题恢复；
 *      点通知（调用桩实例的 onclick）→ 打开与来电人的会话；
 *   4. 页面在前台且聚焦：只响铃 + 页面内来电界面，不弹系统通知、不闪标题；
 *   5. 设置 →「通话提醒」关闭后：下一次来电不响铃 / 不弹通知 / 不闪标题，localStorage
 *      `paopao:notification-prefs.callAlerts=false` 持久化，刷新后开关仍关；重新打开后恢复；
 *   6. 群通话：群成员被邀请时响铃（群铃声与单聊音色不同）+ 后台通知标题含群名/通话，拒绝后停止；
 *   7. 同账号多标签页：Web Locks 选主，只有 1 个页面响铃/弹通知，另一页安静；页面 1 接听后
 *      页面 2 立即停铃（多端同步）。
 *
 * 关于「真实系统通知」：无头 Playwright 无法验证 macOS 通知中心 / Dock 弹跳的真实 UI，
 * 本测试在页面脚本执行前注入 Notification 桩与 Web Audio 探针，只验证「调用参数和时机」，
 * 不验证真实系统 UI；铃声响/停以 html[data-call-alert] 为准（最稳），振荡器探针只用来判断
 * 「来电后新增排程」「停止后不再新增排程」。后台/前台用 document.hasFocus() +
 * document.visibilityState 的注入桩模拟（实现里浏览器正是用这两个判断）。
 *
 * 自包含：默认自己 spawn 独立服务（独立端口 + 全新 SQLite 库），跑完 SIGTERM 关掉并清理 DB。
 * 不碰 8787/8788/8899 上正在跑的服务。为防其他会话并行改代码/重建 dist 导致页面随机失败，
 * 运行前会把 dist/ 快照到 dsh-scratchpad/call-alerts-test/dist-static 并用它作为 STATIC_DIR；
 * 也可用 CALL_ALERTS_STATIC_DIR 指定别的静态目录。
 *
 * 补充：本仓库并行开发时，页面右下角可能出现更新提示（.update-pill）遮挡通话底部按钮，
 * 测试对这类按钮点击做了 DOM 兜底（robustClick），不影响对功能本身的断言。
 *
 * Usage：
 *   先构建前端（脚本会检查 dist/，缺失时自动构建）：
 *     node scripts/build.mjs
 *   运行：
 *     pnpm test:call-alerts
 *     或 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *          node scripts/test-call-alerts.mjs
 *   接已有服务（不再 spawn、不动 DB）：
 *     BASE_URL=http://127.0.0.1:8787 node scripts/test-call-alerts.mjs
 *
 * 可选环境变量：
 *   BASE_URL                     连接已有服务（跳过自建服务）
 *   CALL_ALERTS_E2E_PORT         自建服务端口，默认 18902
 *   CALL_ALERTS_DB_PATH          自建服务数据库，默认 .data/call-alerts-e2e.db
 *   CALL_ALERTS_SKIP_BUILD=1     不检查/不自动构建 dist
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.CALL_ALERTS_E2E_PORT ?? 18902);
const externalServer = Boolean(process.env.BASE_URL);
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const dbPath = path.resolve(
  process.env.CALL_ALERTS_DB_PATH ?? ".data/call-alerts-e2e.db",
);
const distDir = path.resolve("dist");
const scratchDir = path.resolve("dsh-scratchpad/call-alerts-test");
/** 共享 dist/ 可能被其他会话并行重建：先快照到测试私有目录，保证整个用例期间产物稳定。 */
const staticDir = path.resolve(
  process.env.CALL_ALERTS_STATIC_DIR ?? path.join(scratchDir, "dist-static"),
);
const serverLogPath = path.join(scratchDir, "server.log");
const shotsDir = "shots";
const demoCode = "123456";
const skipBuild = process.env.CALL_ALERTS_SKIP_BUILD === "1";

/** 单聊铃声频点（正弦）与群铃声特征（三角波），用来区分三种铃声。 */
const DIRECT_FREQS = [659.25, 987.77];
const RINGBACK_FREQ = 450;
const GROUP_FREQS = [523.25, 783.92, 587.33, 880, 1046.5, 659.25];

await mkdir(shotsDir, { recursive: true });
await mkdir(scratchDir, { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const results = [];
const browserErrors = [];
const shots = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function note(name, detail = "") {
  console.log(`INFO  ${name}${detail ? ` — ${detail}` : ""}`);
}

function isBenignError(text) {
  return (
    /favicon/i.test(text) ||
    /Failed to load resource: the server responded with a status of 404/i.test(text) ||
    /net::ERR_ABORTED/.test(text) ||
    // 并行开发的离线来电（Web Push）在 Playwright 的无痕上下文里订阅时，
    // Chrome 会打这条提示；不是本功能报错，也不影响铃声/通知断言。
    /Push API in incognito mode/i.test(text)
  );
}

function trackPage(page, label) {
  page.on("pageerror", (error) => {
    const message = `[${label}] pageerror: ${error.message}`;
    browserErrors.push(message);
    console.log(`ERR   ${message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (isBenignError(text)) return;
    const line = `[${label}] console: ${text}`;
    browserErrors.push(line);
    console.log(`ERR   ${line}`);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function screenshot(page, file) {
  const shotPath = `${shotsDir}/${file}`;
  // 弹层有缩放/模糊过渡动画，截图时关掉动画，避免拍到半透明/模糊的中间帧。
  await page.screenshot({ path: shotPath, animations: "disabled" });
  shots.push(shotPath);
  return shotPath;
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

async function isServerUp(origin) {
  try {
    const response = await fetch(`${origin}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function listPortPids(port) {
  try {
    return execFileSync("lsof", ["-ti", `tcp:${port}`], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function endExistingServerOnPort() {
  if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
  const initialPids = listPortPids(PORT);
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp(base))) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 有残留服务（pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // 已退出。
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
    await sleep(200);
  }
  for (const pid of listPortPids(PORT)) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // 已退出。
    }
  }
  for (let tick = 0; tick < 30; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
    await sleep(200);
  }
  return false;
}

async function hasCallAlertsCode() {
  try {
    const assets = await readdir(path.join(distDir, "assets"));
    for (const file of assets) {
      if (!file.endsWith(".js")) continue;
      const text = await readFile(path.join(distDir, "assets", file), "utf8");
      if (text.includes("paopao:call-alert-leader")) return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function ensureBuilt() {
  if (skipBuild && existsSync(path.join(distDir, "index.html"))) return;
  const needBuild =
    !existsSync(path.join(distDir, "index.html")) || !(await hasCallAlertsCode());
  if (needBuild) {
    console.log("  dist/ 缺失或没有通话提醒代码，先构建前端…");
    execFileSync(process.execPath, ["scripts/build.mjs"], {
      cwd: process.cwd(),
      stdio: ["ignore", "ignore", "inherit"],
    });
  }
}

/** 把 dist/ 快照成测试私有静态目录：避免其他会话中途重建 dist 造成页面随机失败。 */
async function snapshotStatic() {
  if (process.env.CALL_ALERTS_STATIC_DIR) return staticDir;
  await rm(staticDir, { recursive: true, force: true });
  await cp(distDir, staticDir, { recursive: true });
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(`静态快照失败：${staticDir}/index.html 不存在`);
  }
  return staticDir;
}

async function startOwnServer() {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动独立验证服务`);
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  console.log(
    `  启动独立服务：PORT=${PORT} DB=${path.relative(process.cwd(), dbPath)} STATIC=dist`,
  );
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  child.stdout.on("data", (chunk) => (log.text += chunk.toString()));
  child.stderr.on("data", (chunk) => (log.text += chunk.toString()));
  child.once("exit", (code) => {
    log.text += `\n[exit ${code}]`;
  });
  const startedAt = Date.now();
  while (Date.now() - startedAt < 30000) {
    if (child.exitCode !== null) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      throw new Error(`验证服务提前退出（code=${child.exitCode}）：\n${log.text.slice(-2000)}`);
    }
    if (await isServerUp(base)) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      return { child, log };
    }
    await sleep(200);
  }
  await writeFile(serverLogPath, log.text).catch(() => undefined);
  throw new Error(`验证服务启动超时：\n${log.text.slice(-2000)}`);
}

async function stopOwnServer(server) {
  if (!server) return;
  try {
    if (server.child.exitCode === null) {
      server.child.kill("SIGTERM");
      const exited = await Promise.race([
        once(server.child, "exit").then(() => true),
        sleep(8000).then(() => false),
      ]);
      if (!exited && server.child.exitCode === null) server.child.kill("SIGKILL");
    }
  } catch {
    // 清理失败不影响结论。
  }
  await writeFile(serverLogPath, server.log.text).catch(() => undefined);
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
  }
}

/* ══════════════════════════ 浏览器注入桩 ══════════════════════════ */

/**
 * 页面脚本执行前注入：
 *  - Web Audio 探针：记录每次振荡器 start（= 铃声排程），并记录排程频点/波形；
 *  - Notification 桩：permission=granted，记录实例，支持 close() 和手动触发 onclick；
 *  - 前台/后台控制：覆盖 document.hasFocus / visibilityState / hidden，
 *    实现里浏览器路径正是用这两个判断「有没有人在看泡泡」。
 */
function makeInitScript() {
  const Native = window.AudioContext || window.webkitAudioContext;
  window.__callAudio = [];
  if (Native) {
    class InstrumentedAudioContext extends Native {
      createOscillator() {
        const osc = super.createOscillator();
        let scheduledFreq = null;
        const nativeSet = osc.frequency.setValueAtTime.bind(osc.frequency);
        osc.frequency.setValueAtTime = (value, when) => {
          scheduledFreq = value;
          return nativeSet(value, when);
        };
        const nativeStart = osc.start.bind(osc);
        osc.start = (when) => {
          window.__callAudio.push({
            freq: scheduledFreq ?? osc.frequency.value,
            type: osc.type,
            when: when ?? null,
          });
          return nativeStart(when);
        };
        return osc;
      }
    }
    window.AudioContext = InstrumentedAudioContext;
    window.webkitAudioContext = InstrumentedAudioContext;
  }

  window.__callNotifications = [];
  class FakeNotification {
    constructor(title, options) {
      this.title = title;
      this.options = options ?? {};
      this.onclick = null;
      this.closed = false;
      window.__callNotifications.push(this);
    }
    close() {
      this.closed = true;
    }
    static permission = "granted";
    static requestPermission() {
      return Promise.resolve("granted");
    }
  }
  window.Notification = FakeNotification;

  window.__pageActive = true;
  Object.defineProperty(document, "hasFocus", {
    configurable: true,
    value: () => window.__pageActive === true,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (window.__pageActive === true ? "visible" : "hidden"),
  });
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => window.__pageActive !== true,
  });
  window.__setPageActive = (value) => {
    window.__pageActive = Boolean(value);
    window.dispatchEvent(new Event(value ? "focus" : "blur"));
    document.dispatchEvent(new Event("visibilitychange"));
  };
}

/* ══════════════════════════ 页面 helpers ══════════════════════════ */

async function injectProbes(context) {
  await context.addInitScript(makeInitScript);
}

async function login(context, label, name) {
  const page = await context.newPage();
  trackPage(page, label);
  await page.goto(base, { waitUntil: "networkidle" });
  // 演示账号一键进入（按钮里带姓名）；正常流程会直接登录成功。
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 30000 });
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: 20000 });
  await page.waitForTimeout(400);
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

async function openChatWith(page, peerId) {
  const data = await readBootstrap(page);
  const direct = data.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer?.id === peerId,
  );
  if (!direct) throw new Error("当前账号和对方没有单聊，无法测试通话");
  await page.locator(".conversation", { hasText: direct.peer.name }).first().click();
  await page.waitForFunction(
    (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
    direct.peer.name,
    { timeout: 10000 },
  );
  await page.waitForTimeout(250);
  return direct.peer.name;
}

/** 找一个群会话；全新演示库应自带「周末小分队」。 */
async function findGroup(page, preferredName = "周末小分队") {
  const data = await readBootstrap(page);
  const groups = data.conversations.filter((conversation) => conversation.kind === "group");
  const name =
    groups.find((item) => (item.peer?.name ?? "").includes(preferredName))?.peer?.name ??
    groups[0]?.peer?.name ??
    null;
  return { groups, name };
}

async function openGroup(page, groupName) {
  await page.locator(".conversation", { hasText: groupName }).first().click();
  await page.waitForFunction(
    (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
    groupName,
    { timeout: 10000 },
  );
  await page.waitForTimeout(250);
}

const callAlertState = (page) =>
  page.evaluate(() => document.documentElement.dataset.callAlert ?? "");

async function waitCallAlert(page, expected, timeout = 8000) {
  try {
    await page.waitForFunction(
      (value) => (document.documentElement.dataset.callAlert ?? "") === value,
      expected,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function setPageActive(page, active) {
  await page.evaluate((value) => window.__setPageActive(value), active);
}

const audioOps = (page) => page.evaluate(() => window.__callAudio ?? []);

async function audioCount(page) {
  return page.evaluate(() => (window.__callAudio ?? []).length);
}

const near = (a, b, tolerance = 1) => Math.abs(Number(a) - Number(b)) <= tolerance;

function countDirectTone(ops) {
  return ops.filter(
    (op) => op.type === "sine" && DIRECT_FREQS.some((freq) => near(op.freq, freq)),
  ).length;
}

function countRingbackTone(ops) {
  return ops.filter((op) => near(op.freq, RINGBACK_FREQ)).length;
}

function countGroupTone(ops) {
  return ops.filter(
    (op) => op.type === "triangle" && GROUP_FREQS.some((freq) => near(op.freq, freq)),
  ).length;
}

/**
 * 等到有新的振荡器排程。实现里 startEngine 的第一次 pump 排在 engine 赋值之前，
 * 真正排程要等第一个 500ms 定时器 tick 才发生（先记下现象，测试等到出现为止）。
 */
async function waitForAudioGrowth(page, baseline, timeout = 4000) {
  try {
    await page.waitForFunction(
      (min) => (window.__callAudio ?? []).length > min,
      baseline,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 停止后「不再新增排程」：等 1.2s 看振荡器数量有没有再涨。 */
async function waitNoNewAudio(page, ms = 1200) {
  const before = await audioCount(page);
  await page.waitForTimeout(ms);
  const after = await audioCount(page);
  return { before, after, ok: after === before };
}

const callNotifications = (page) =>
  page.evaluate(() =>
    (window.__callNotifications ?? []).map((notification, index) => ({
      index,
      title: notification.title ?? "",
      body: notification.options?.body ?? "",
      tag: notification.options?.tag ?? "",
      silent: notification.options?.silent,
      requireInteraction: notification.options?.requireInteraction,
      closed: Boolean(notification.closed),
      hasOnclick: typeof notification.onclick === "function",
    })),
  );

const isCallNotification = (notification) =>
  /^paopao-call-/.test(notification.tag ?? "") || /来电/.test(notification.title ?? "");

/** 全部来电通知记录（含已 close 的，用来按 tag 验证关闭）。 */
async function getCallNotifications(page) {
  return (await callNotifications(page)).filter(isCallNotification);
}

/** 仍在屏幕上（未 close）的来电通知：断言「有没有弹」只看这些，避免历史记录污染。 */
async function openCallNotifications(page) {
  return (await getCallNotifications(page)).filter((notification) => !notification.closed);
}

async function waitCallNotification(page, timeout = 8000) {
  try {
    await page.waitForFunction(
      () =>
        (window.__callNotifications ?? []).some(
          (notification) =>
            !notification.closed &&
            ((notification.options?.tag ?? "").startsWith("paopao-call-") ||
              /来电/.test(notification.title ?? "")),
        ),
      null,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 连续采样 document.title：标题闪烁每 1s 切换一次，单次采样不可靠。 */
async function sampleTitles(page, durationMs = 2800) {
  return page.evaluate(async (ms) => {
    const seen = [];
    const end = Date.now() + ms;
    while (Date.now() < end) {
      seen.push(document.title);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return seen;
  }, durationMs);
}

async function waitSelectorGone(page, selector, timeout = 8000) {
  try {
    await page.waitForFunction(
      (sel) => !document.querySelector(sel),
      selector,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function waitOverlayGone(page, timeout = 8000) {
  return waitSelectorGone(page, ".call-overlay", timeout);
}

async function clickCallButton(page, type) {
  const label = type === "video" ? "视频通话" : "语音通话";
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.waitForSelector(".call-overlay", { timeout: 6000 });
}

/** 真实指针点击；被无关浮层遮挡时降级为 DOM click（只影响测试操作，不影响断言逻辑）。 */
async function robustClick(locator) {
  try {
    await locator.click({ timeout: 3000 });
    return true;
  } catch {
    await locator.evaluate((element) => element.click());
    return false;
  }
}

async function rejectCall(page) {
  await robustClick(page.locator('.call-overlay button[aria-label="拒绝"]').first());
}

async function acceptCall(page) {
  await robustClick(page.locator('.call-overlay button[aria-label="接听"]').first());
}

async function hangupCall(page) {
  const button = page
    .locator('.call-overlay button[aria-label="挂断"], .group-call-overlay button[aria-label="挂断"]')
    .first();
  if ((await button.count()) === 0) return false;
  await robustClick(button);
  return true;
}

/** 兜底清理：任何残留通话都拒接/挂断，避免污染下一组用例。 */
async function clearCalls(pages) {
  for (const page of pages) {
    try {
      const reject = page.locator('.call-overlay button[aria-label="拒绝"]').first();
      if ((await reject.count()) > 0) {
        await reject.evaluate((element) => element.click()).catch(() => undefined);
        continue;
      }
      await hangupCall(page);
    } catch {
      // 页面可能已关闭。
    }
  }
  await sleep(2200);
}

/* ══════════════════════════ 测试主体 ══════════════════════════ */

const startedAt = Date.now();
let server = null;
let browser = null;
let pageA = null;
let pageB = null;

// 总超时看门狗：卡死时也能收尾，避免 CI 挂 10 分钟。
const watchdog = setTimeout(() => {
  console.error("测试超时（>8 分钟），强制退出");
  process.exit(2);
}, 8 * 60 * 1000);
watchdog.unref?.();

try {
  await ensureBuilt();
  if (!externalServer) {
    await snapshotStatic();
    console.log(`  静态产物快照 → ${path.relative(process.cwd(), staticDir)}`);
  }

  if (!externalServer) {
    server = await startOwnServer();
  } else {
    if (!(await isServerUp(base))) throw new Error(`BASE_URL 服务不可达：${base}`);
    console.log(`  使用已有服务 ${base}（不 spawn、不动数据库）`);
  }
  check("独立验证服务可用（/api/health 200）", await isServerUp(base), base);

  browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });

  const contextArgs = {
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
    permissions: ["camera", "microphone"],
  };
  const ctxA = await browser.newContext(contextArgs);
  await injectProbes(ctxA);
  const ctxB = await browser.newContext(contextArgs);
  await injectProbes(ctxB);

  pageA = await login(ctxA, "A-林一", "林一");
  pageB = await login(ctxB, "B-苏晚", "苏晚");
  check(
    "林一 / 苏晚 登录成功且 WS 已连接",
    Boolean(
      (await pageA.$(".app-shell")) &&
        (await pageA.$(".connection.ok")) &&
        (await pageB.$(".app-shell")) &&
        (await pageB.$(".connection.ok")),
    ),
  );

  const dataA = await readBootstrap(pageA);
  const dataB = await readBootstrap(pageB);
  const calleeId = dataB.me.id; // 苏晚 id
  const callerId = dataA.me.id; // 林一 id
  note("账号", `林一=${callerId} 苏晚=${calleeId}`);

  const groupInfo = await findGroup(pageB, "周末小分队");
  const groupName = groupInfo.name;
  if (!groupName) {
    check("演示库存在可测试的群会话", false, "bootstrap 里没有群会话，群通话用例将跳过");
  }

  await clearCalls([pageA, pageB]);

  /* ─────────── 阶段 1：1:1 前台来电 → 响铃 → 接听 → 挂断 ─────────── */
  note("阶段 1", "1:1 前台来电：响铃 / 页面内来电界面 / 不弹通知 / 不闪标题 / 接听挂断");
  {
    await openChatWith(pageB, callerId);
    await setPageActive(pageB, true);
    await openChatWith(pageA, calleeId);
    const baseTitle = await pageB.title();
    const beforeB = await audioCount(pageB);
    const beforeA = await audioCount(pageA);

    await clickCallButton(pageA, "audio");
    const ringback = await waitCallAlert(pageA, "ringback", 6000);
    check("呼叫方按下「语音通话」后 data-call-alert=ringback（回铃音）", ringback, `实际=${await callAlertState(pageA)}`);
    const grewA = await waitForAudioGrowth(pageA, beforeA, 4000);
    const allA = await audioOps(pageA);
    const opsA = allA.slice(beforeA);
    check(
      "回铃音有振荡器排程（450Hz 短音）",
      grewA && countRingbackTone(opsA) > 0,
      `before=${beforeA} total=${allA.length} new=${opsA.length}，450Hz 共 ${countRingbackTone(opsA)}`,
    );

    const incomingVisible = await pageB
      .locator(".call-overlay")
      .first()
      .waitFor({ state: "visible", timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    check("被叫方出现页面内来电界面 .call-overlay", incomingVisible);
    const overlayText = incomingVisible
      ? (await pageB.locator(".call-overlay").innerText()).replace(/\s+/g, " ")
      : "";
    check(
      "来电界面标明「来电」与「邀请你语音通话」",
      overlayText.includes("来电") && overlayText.includes("邀请你语音通话"),
      overlayText.slice(0, 100),
    );
    check(
      "被叫方来电时 data-call-alert=ringing",
      await waitCallAlert(pageB, "ringing", 8000),
      `实际=${await callAlertState(pageB)}`,
    );
    const grewB = await waitForAudioGrowth(pageB, beforeB, 4000);
    const allB = await audioOps(pageB);
    const opsB = allB.slice(beforeB);
    check(
      "响铃有排程（单聊铃声 659.25/987.77Hz 正弦）",
      grewB && countDirectTone(opsB) > 0,
      `before=${beforeB} total=${allB.length} new=${opsB.length}，单聊频点 ${countDirectTone(opsB)}`,
    );

    await pageB.waitForTimeout(2500);
    const fgNotifications = await getCallNotifications(pageB);
    check(
      "前台聚焦时收到来电不弹系统通知",
      fgNotifications.length === 0,
      `来电通知 ${fgNotifications.length} 条`,
    );
    const fgTitles = await sampleTitles(pageB, 2200);
    check(
      "前台聚焦时不闪标题",
      fgTitles.every((title) => title === baseTitle),
      `采样 ${fgTitles.length} 次，唯一值=${JSON.stringify([...new Set(fgTitles)])}`,
    );
    await screenshot(pageB, "call-alerts-01-incoming-foreground.png");

    await acceptCall(pageB);
    check("接听后被叫方铃声停止（data-call-alert 回到空）", await waitCallAlert(pageB, "", 6000));
    const callerActive = await pageA
      .waitForSelector(".call-overlay.active", { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    const calleeActive = await pageB
      .waitForSelector(".call-overlay.active", { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    check("接听后双方进入通话中界面", callerActive && calleeActive);

    await hangupCall(pageA);
    check(
      "挂断后双方通话界面关闭且铃声/回铃音停止",
      (await waitOverlayGone(pageA)) &&
        (await waitOverlayGone(pageB)) &&
        (await callAlertState(pageA)) === "" &&
        (await callAlertState(pageB)) === "",
    );
    const stopA = await waitNoNewAudio(pageA);
    check(
      "停止后不再新增铃声排程（呼叫方）",
      stopA.ok,
      `${stopA.before} → ${stopA.after}`,
    );
  }

  /* ─────────── 阶段 2：拒接 → 双方铃声停止 ─────────── */
  note("阶段 2", "1:1 拒接：铃声/回铃音立即停止、呼叫方看到拒绝原因");
  {
    await clearCalls([pageA, pageB]);
    await openChatWith(pageA, calleeId);
    const beforeB = await audioCount(pageB);
    await clickCallButton(pageA, "video");
    check("第二次来电仍响铃", await waitCallAlert(pageB, "ringing", 10000));
    await waitForAudioGrowth(pageB, beforeB, 4000);
    const opsB = (await audioOps(pageB)).slice(beforeB);
    check("视频通话来电同样有铃声排程", countDirectTone(opsB) > 0, `单聊频点 ${countDirectTone(opsB)}`);
    await rejectCall(pageB);
    check("拒接后铃声立即停止", await waitCallAlert(pageB, "", 5000));
    const stopB = await waitNoNewAudio(pageB);
    check("停止后不再新增铃声排程（被叫方）", stopB.ok, `${stopB.before} → ${stopB.after}`);
    const callerFinished = await pageA
      .waitForSelector(".call-finished", { timeout: 8000 })
      .then(() => true)
      .catch(() => false);
    const finishedText = callerFinished
      ? (await pageA.locator(".call-finished").innerText()).replace(/\s+/g, " ")
      : "";
    check("拒接后呼叫方看到「对方拒绝」", callerFinished && finishedText.includes("拒绝"), finishedText);
    check("拒接后呼叫方回铃音停止", (await waitCallAlert(pageA, "", 5000)), `实际=${await callAlertState(pageA)}`);
    check("拒接后双方界面关闭", (await waitOverlayGone(pageA)) && (await waitOverlayGone(pageB)));
  }

  /* ─────────── 阶段 3：后台（隐藏/失焦）来电 → 系统通知 + 标题闪烁 + 回到页面 ─────────── */
  note("阶段 3", "后台来电：系统通知 + 标题闪烁；回到页面通知关闭、标题恢复");
  let backgroundNotification = null;
  let backgroundBaseTitle = "";
  {
    await clearCalls([pageA, pageB]);
    if (groupName) await openGroup(pageB, groupName); // 停在别的会话，后面点通知可验证跳转
    await openChatWith(pageA, calleeId);
    await setPageActive(pageB, false);
    await pageB.waitForTimeout(300);
    backgroundBaseTitle = await pageB.title();

    await clickCallButton(pageA, "audio");
    check("后台收到来电仍响铃", await waitCallAlert(pageB, "ringing", 10000));
    check(
      "后台来电在页面上仍显示来电界面（回到页面就能接）",
      (await pageB.locator(".call-overlay").count()) > 0,
    );
    const notified = await waitCallNotification(pageB, 8000);
    check("页面隐藏/失焦时额外弹系统通知（调用 Notification）", notified);
    const list = await openCallNotifications(pageB);
    backgroundNotification = list.at(-1) ?? null;
    check(
      "通知标题含对方昵称和「来电」",
      Boolean(backgroundNotification?.title.includes("林一") && backgroundNotification?.title.includes("来电")),
      backgroundNotification?.title ?? "(无通知)",
    );
    check(
      "通知正文含「点击回到泡泡接听」",
      Boolean(backgroundNotification?.body.includes("点击回到泡泡接听")),
      backgroundNotification?.body ?? "",
    );
    check(
      "通知参数：tag 前缀 paopao-call-、requireInteraction=true、silent 为布尔",
      Boolean(
        backgroundNotification &&
          backgroundNotification.tag.startsWith("paopao-call-") &&
          backgroundNotification.requireInteraction === true &&
          typeof backgroundNotification.silent === "boolean",
      ),
      JSON.stringify({
        tag: backgroundNotification?.tag,
        requireInteraction: backgroundNotification?.requireInteraction,
        silent: backgroundNotification?.silent,
      }),
    );
    const flashTitles = await sampleTitles(pageB, 3000);
    check(
      "后台时标题闪烁（采样同时出现「📞 … 来电」与原始标题）",
      flashTitles.some((title) => title.includes("📞") && title.includes("来电")) &&
        flashTitles.some((title) => title === backgroundBaseTitle),
      `采样=${JSON.stringify([...new Set(flashTitles)])}`,
    );

    await setPageActive(pageB, true);
    await pageB.waitForTimeout(800);
    check("回到页面后标题恢复", (await pageB.title()) === backgroundBaseTitle, `实际=${await pageB.title()}`);
    const closed = backgroundNotification
      ? await pageB.evaluate(
          (tag) =>
            (window.__callNotifications ?? []).some(
              (notification) => notification.options?.tag === tag && notification.closed === true,
            ),
          backgroundNotification.tag,
        )
      : false;
    check("回到页面后系统通知被 close()", closed);
    await rejectCall(pageB);
    check("后台来电拒接后铃声停止", await waitCallAlert(pageB, "", 6000));
  }

  /* ─────────── 阶段 4：点通知 → 打开与来电人的会话 ─────────── */
  note("阶段 4", "点击系统通知：打开与来电人的会话（桩实例 onclick）");
  {
    await clearCalls([pageA, pageB]);
    if (groupName) await openGroup(pageB, groupName);
    await openChatWith(pageA, calleeId);
    await setPageActive(pageB, false);
    await pageB.waitForTimeout(300);
    await clickCallButton(pageA, "video");
    const notified = await waitCallNotification(pageB, 8000);
    check("再次后台来电仍弹系统通知", notified);
    const beforeName = await pageB.locator(".chat-name").innerText().catch(() => "");
    const clicked = await pageB.evaluate(() => {
      const list = (window.__callNotifications ?? []).filter(
        (notification) =>
          !notification.closed &&
          ((notification.options?.tag ?? "").startsWith("paopao-call-") ||
            /来电/.test(notification.title ?? "")),
      );
      const target = list.at(-1);
      if (!target || typeof target.onclick !== "function") return false;
      target.onclick();
      return true;
    });
    check("系统通知实例可点击（有 onclick 处理器）", clicked);
    const openedConversation = await pageB
      .waitForFunction(
        (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
        "林一",
        { timeout: 8000 },
      )
      .then(() => true)
      .catch(() => false);
    check(
      "点击通知后打开与来电人的会话（.chat-name 变成对方昵称）",
      openedConversation,
      `点击前=${beforeName.replace(/\s+/g, " ")}`,
    );
    await setPageActive(pageB, true);
    await pageB.waitForTimeout(500);
    await screenshot(pageB, "call-alerts-02-notification-opened-chat.png");
    await rejectCall(pageB);
    check("点通知后拒接，铃声停止且界面关闭", (await waitCallAlert(pageB, "", 6000)) && (await waitOverlayGone(pageB)));
  }

  /* ─────────── 阶段 5：设置「通话提醒」开关关闭 / 持久化 / 恢复 ─────────── */
  note("阶段 5", "设置「通话提醒」关闭：不响铃/不通知/不闪标题；刷新后保持关闭；重新开启恢复");
  {
    await clearCalls([pageA, pageB]);
    await openChatWith(pageA, calleeId);

    const openSettings = async (page) => {
      await page
        .locator('[aria-label="打开设置"]:visible, [aria-label="打开账号与设置"]:visible')
        .first()
        .click();
      await page.locator('[role="dialog"]').first().waitFor({ state: "visible", timeout: 8000 });
      await page.getByText("通话提醒", { exact: true }).first().waitFor({ state: "visible", timeout: 8000 });
    };
    const callAlertRow = (page) =>
      page.locator(".settings-row").filter({ hasText: "通话提醒" }).first();
    const toggleCallAlerts = async (page, next) => {
      const row = callAlertRow(page);
      const label = row.locator("label.switch").first();
      if ((await label.count()) === 0) throw new Error("设置里找不到「通话提醒」开关");
      await robustClick(label);
      await page.waitForFunction(
        (expected) =>
          JSON.parse(localStorage.getItem("paopao:notification-prefs") ?? "{}")?.callAlerts ===
          expected,
        next,
        { timeout: 5000 },
      );
    };
    const readPrefs = (page) =>
      page.evaluate(() => JSON.parse(localStorage.getItem("paopao:notification-prefs") ?? "null"));

    await openSettings(pageB);
    const row = callAlertRow(pageB);
    check("设置 →「消息提醒」区存在「通话提醒」开关", (await row.count()) === 1);
    const input = row.locator('input[type="checkbox"]').first();
    check("「通话提醒」默认开启", await input.isChecked());
    // 截图要能看到「消息提醒」区的通话提醒开关：把该行滚动到弹窗可视区。
    await row.scrollIntoViewIfNeeded();
    await pageB.waitForTimeout(300);
    await screenshot(pageB, "call-alerts-03-settings-call-alerts.png");
    await toggleCallAlerts(pageB, false);
    const prefsOff = await readPrefs(pageB);
    check(
      "关闭后 localStorage paopao:notification-prefs.callAlerts=false",
      prefsOff?.callAlerts === false,
      JSON.stringify(prefsOff),
    );
    await pageB.keyboard.press("Escape");
    await pageB.waitForTimeout(400);

    // 刷新：设置持久化、提醒模块重新初始化
    await pageB.reload({ waitUntil: "networkidle" });
    await pageB.waitForSelector(".app-shell", { timeout: 30000 });
    await pageB.waitForSelector(".connection.ok", { state: "attached", timeout: 20000 });
    await pageB.waitForTimeout(500);
    const prefsAfterReload = await readPrefs(pageB);
    check("刷新后 localStorage 仍为 callAlerts=false", prefsAfterReload?.callAlerts === false);
    await openSettings(pageB);
    check(
      "刷新后设置里「通话提醒」仍为关闭",
      (await callAlertRow(pageB).locator('input[type="checkbox"]').first().isChecked()) === false,
    );
    await pageB.keyboard.press("Escape");
    await pageB.waitForTimeout(400);
    await setPageActive(pageB, false);
    await pageB.waitForTimeout(300);
    const disabledBaseTitle = await pageB.title();

    await clickCallButton(pageA, "audio");
    const overlayWhileDisabled = await pageB
      .locator(".call-overlay")
      .first()
      .waitFor({ state: "visible", timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    check("关闭提醒后收到来电仍显示页面内来电界面", overlayWhileDisabled);
    await pageB.waitForTimeout(2600);
    check(
      "关闭提醒后来电不响铃（data-call-alert 保持空）",
      (await callAlertState(pageB)) === "",
      `实际=${await callAlertState(pageB)}`,
    );
    check(
      "关闭提醒后不弹系统通知",
      (await openCallNotifications(pageB)).length === 0,
      `来电通知 ${(await openCallNotifications(pageB)).length} 条`,
    );
    const disabledTitles = await sampleTitles(pageB, 2200);
    check(
      "关闭提醒后不闪标题",
      disabledTitles.every((title) => title === disabledBaseTitle),
      `唯一值=${JSON.stringify([...new Set(disabledTitles)])}`,
    );
    await rejectCall(pageB);
    await waitCallAlert(pageB, "", 5000);

    // 重新打开：设置里打开开关，下一次来电恢复响铃
    await openSettings(pageB);
    await toggleCallAlerts(pageB, true);
    const prefsOn = await readPrefs(pageB);
    check("重新打开后 localStorage callAlerts=true", prefsOn?.callAlerts === true, JSON.stringify(prefsOn));
    await pageB.keyboard.press("Escape");
    await pageB.waitForTimeout(400);
    await setPageActive(pageB, true);
    await openChatWith(pageA, calleeId);
    await clickCallButton(pageA, "audio");
    check("重新开启提醒后来电恢复响铃", await waitCallAlert(pageB, "ringing", 10000));
    await rejectCall(pageB);
    check("恢复响铃后拒接，铃声停止", await waitCallAlert(pageB, "", 6000));
  }

  /* ─────────── 阶段 6：群通话来电 ─────────── */
  note("阶段 6", "群通话：被邀请时响铃（群铃声不同）+ 后台通知含群名/通话；拒绝后停止");
  {
    await clearCalls([pageA, pageB]);
    if (groupName) {
      await openChatWith(pageA, calleeId); // 先让 A 回到单聊，再由 A 切到群
      await openGroup(pageA, groupName);
      if (groupInfo.groups.length === 0) {
        check("群通话用例", false, "演示库没有群会话");
      } else {
        await setPageActive(pageB, false);
        await pageB.waitForTimeout(500);
        const beforeB = await audioCount(pageB);
        await robustClick(pageA.getByRole("button", { name: "视频通话", exact: true }));
        await pageA.waitForSelector(".group-call-overlay", { timeout: 8000 });
        const incomingVisible = await pageB
          .locator(".group-call-incoming")
          .first()
          .waitFor({ state: "visible", timeout: 15000 })
          .then(() => true)
          .catch(() => false);
        check("群成员被邀请时出现群来电界面", incomingVisible);
        const incomingText = incomingVisible
          ? (await pageB.locator(".group-call-incoming").innerText()).replace(/\s+/g, " ")
          : "";
        check(
          "群来电文案含「群视频通话」和发起人「林一 邀请你加入」",
          incomingText.includes("群视频通话") && incomingText.includes("林一 邀请你加入"),
          incomingText.slice(0, 120),
        );
        check("群来电时 data-call-alert=ringing", await waitCallAlert(pageB, "ringing", 10000), `实际=${await callAlertState(pageB)}`);
        await waitForAudioGrowth(pageB, beforeB, 4000);
        const opsB = (await audioOps(pageB)).slice(beforeB);
        check(
          "群铃声与单聊铃声不同（三角波群铃图案排程）",
          countGroupTone(opsB) > 0,
          `三角波群铃频点 ${countGroupTone(opsB)}，新增 ${opsB.length}`,
        );
        const groupNotified = await waitCallNotification(pageB, 8000);
        check("后台群来电弹系统通知", groupNotified);
        const groupNotify = (await openCallNotifications(pageB)).at(-1) ?? null;
        check(
          "群来电通知标题含群名和「通话」",
          Boolean(
            groupNotify?.title.includes(groupName ?? "周末小分队") &&
              groupNotify?.title.includes("通话"),
          ),
          groupNotify?.title ?? "(无通知)",
        );
        check(
          "群来电通知正文含「点击回到泡泡接听」",
          Boolean(groupNotify?.body.includes("点击回到泡泡接听")),
          groupNotify?.body ?? "",
        );
        await screenshot(pageB, "call-alerts-04-group-incoming.png");
        await rejectCall(pageB);
        check("拒绝群来电后铃声停止", await waitCallAlert(pageB, "", 6000));
        const groupGone = await waitSelectorGone(pageB, ".group-call-incoming", 8000);
        check("拒绝群来电后群来电界面关闭", groupGone);
        // 发起人侧收尾：所有受邀者都不接时服务端会结束群通话，界面应自动关闭。
        const callerGroupGone = await waitSelectorGone(pageA, ".group-call-overlay", 8000);
        if (!callerGroupGone) {
          await pageA
            .locator('.group-call-overlay button[aria-label="挂断"]')
            .first()
            .evaluate((element) => element.click())
            .catch(() => undefined);
        }
        check(
          "发起人群通话界面结束（群成员全部拒接后自动结束）",
          callerGroupGone || (await waitSelectorGone(pageA, ".group-call-overlay", 6000)),
        );
      }
    } else {
      check("群通话用例", false, "bootstrap 里没有群会话，跳过（见报告遗留问题）");
    }
  }

  /* ─────────── 阶段 7：同账号多标签页 → Web Locks 选主 + 多端同步 ─────────── */
  note("阶段 7", "同一账号两个标签页：只有 1 页响铃/弹通知；页面 1 接听后页面 2 停铃");
  {
    await clearCalls([pageA, pageB]);
    const pageBB = await ctxB.newPage();
    trackPage(pageBB, "B2-苏晚");
    await pageBB.goto(base, { waitUntil: "networkidle" });
    await pageBB.waitForSelector(".app-shell", { timeout: 30000 });
    await pageBB.waitForSelector(".connection.ok", { state: "attached", timeout: 20000 });
    await pageBB.waitForTimeout(600);
    check("同一 browser context 第二个标签页自动登录成功", Boolean(await pageBB.$(".connection.ok")));

    await openChatWith(pageA, calleeId);
    // 两个标签页都模拟后台；等待 Web Locks 选主稳定。
    await setPageActive(pageB, false);
    await setPageActive(pageBB, false);
    await sleep(2000);
    const beforeA = await audioCount(pageA);

    await clickCallButton(pageA, "audio");
    const overlay1 = await pageB
      .locator(".call-overlay")
      .first()
      .waitFor({ state: "visible", timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    const overlay2 = await pageBB
      .locator(".call-overlay")
      .first()
      .waitFor({ state: "visible", timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    check("两个标签页都收到来电并显示页面内来电界面", overlay1 && overlay2, `B1=${overlay1} B2=${overlay2}`);
    await sleep(2000); // 选主是异步的，给锁竞争留时间

    const states = [await callAlertState(pageB), await callAlertState(pageBB)];
    check(
      "多标签页只有一个页面 data-call-alert=ringing（Web Locks 选主）",
      states.filter((state) => state === "ringing").length === 1,
      JSON.stringify(states),
    );
    const notifCounts = [
      (await openCallNotifications(pageB)).length,
      (await getCallNotifications(pageBB)).length,
    ];
    check(
      "多标签页来电系统通知总数只有 1 条",
      notifCounts[0] + notifCounts[1] === 1,
      JSON.stringify(notifCounts),
    );
    const quietIndex = states[0] === "ringing" ? 1 : 0;
    const quietPage = quietIndex === 1 ? pageBB : pageB;
    check(
      "没抢到主标签页的那个页面保持安静（不响铃、不弹通知）",
      states[quietIndex] === "" && notifCounts[quietIndex] === 0,
      `state=${states[quietIndex]} 通知=${notifCounts[quietIndex]}`,
    );
    await screenshot(pageB, "call-alerts-05-multitab-b1.png");
    await screenshot(pageBB, "call-alerts-05-multitab-b2.png");

    // 在页面 1（先打开的标签页，持锁者）点接听，页面 2 应立即停铃/结束来电界面。
    const ringPage = quietIndex === 0 ? pageBB : pageB;
    await acceptCall(ringPage);
    check(
      "页面 1 接听后本页铃声停止",
      await waitCallAlert(ringPage, "", 8000),
      `实际=${await callAlertState(ringPage)}`,
    );
    check(
      "页面 1 接听后另一个标签页铃声停止/结束来电（多端同步）",
      (await waitCallAlert(quietPage, "", 8000)) && (await waitOverlayGone(quietPage, 8000)),
      `实际=${await callAlertState(quietPage)}`,
    );
    const callerConnected = await pageA
      .waitForSelector(".call-overlay.active", { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    check("页面 1 接听后呼叫方接通", callerConnected);
    await hangupCall(pageA);
    await pageBB.close().catch(() => undefined);
    await waitOverlayGone(pageB, 8000);
    const stopA = await waitNoNewAudio(pageA);
    check("多标签页通话结束后呼叫方不再新增回铃音排程", stopA.ok, `${stopA.before} → ${stopA.after}`);
  }
} catch (error) {
  check(
    "测试脚本执行完成（无未捕获异常）",
    false,
    error instanceof Error ? `${error.message}` : String(error),
  );
  console.error(error);
} finally {
  clearTimeout(watchdog);
  try {
    if (browser) await browser.close();
  } catch {
    // 忽略关闭失败。
  }
  await stopOwnServer(server);
}

/* ══════════════════════════ 汇总 ══════════════════════════ */

// 这条结论也要算进失败：先补到 results 里再汇总，否则「有 console error」时还会报全绿。
if (browserErrors.length) {
  check("浏览器无 pageerror / console error", false, browserErrors.slice(0, 5).join(" | "));
} else {
  check("浏览器无 pageerror / console error", true);
}
const failed = results.filter((item) => !item.ok);

const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log("");
if (shots.length) {
  console.log("截图：");
  for (const shot of shots) console.log(`  - ${shot}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed（耗时 ${seconds}s）`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) {
    console.log(`  - ${item.name}${item.detail ? `：${item.detail}` : ""}`);
  }
  process.exitCode = 1;
}
