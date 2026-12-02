/**
 * 聊天记录「加载失败 / 超时」恢复回归（2026-11-12 用户报障：打开好友会话只剩刚发的一条）。
 *
 * 背景：跨境隧道丢包时，`GET /api/conversations/:id/messages?limit=100`（30~60KB）
 * 经常 15 秒传不完。旧实现超时后不重试、页面只弹 3.2 秒 toast、消息区退回空白；
 * 更糟的是失败后只缓存了最新几条实时消息，再打开会话会命中
 * 「服务端最新 seq <= 缓存 seq」的快速路径，**永远不再拉历史**，只能整页刷新。
 *
 * 本脚本覆盖：
 *  A. 正常打开：首屏 100 条 + 「查看更早的消息」翻到 124 条；再次打开走缓存不重复请求；
 *  B. 历史请求失败：显示「聊天记录加载失败 · 重新加载」（不是空白、不是「开始聊天吧」）；
 *     网络恢复后点「重新加载」能拉回 100 条；
 *  C. 失败后发消息再切走切回：会重新拉历史（不再被旧的快速路径卡住）；
 *  D. 超时路径：单次 20 秒 + 自动重试一次（共 2 次请求），失败后同样能重试恢复；
 *  E. 手机 390×844：失败态可见、按钮可点、无横向溢出；
 *  F. 全程 0 pageerror / console error（忽略 WebSocket、favicon 噪声）。
 *
 * 安全：自带服务生命周期，独立端口 18987 + 独立 SQLite + 独立静态产物，
 * 绝不碰线上 8787 / .data/paopao.db。
 *
 * Usage：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-chat-history-resilience.mjs
 *
 * 可选环境变量：
 *   HISTORY_RESILIENCE_E2E_PORT=18987
 *   HISTORY_RESILIENCE_E2E_REBUILD=1     强制重新构建静态产物
 *   HISTORY_RESILIENCE_E2E_SKIP_TIMEOUT=1  跳过 40 秒的超时场景
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, openSync, statSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.HISTORY_RESILIENCE_E2E_PORT ?? 18987);
const base = `http://127.0.0.1:${PORT}`;
const dbPath = path.resolve(".data/history-resilience-e2e.db");
const staticDir = path.resolve(".cache/history-resilience-e2e-dist");
const logDir = path.resolve(".cache/history-resilience-e2e-logs");
const logPath = path.join(logDir, "server.log");
const shotsDir = "shots";
const rebuild = process.env.HISTORY_RESILIENCE_E2E_REBUILD === "1";
const skipTimeoutScenario = process.env.HISTORY_RESILIENCE_E2E_SKIP_TIMEOUT === "1";

const PAGE_SIZE = 100;
const SEEDED = 120; // 演示种子自带 4 条 + 补 120 条 = 124 条
const TOTAL = 124;
const PEER = "苏晚";
const OTHER = "陈默";
const DEMO_PHONE = "13800000001";
const DEMO_CODE = "123456";

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const errors = [];
const warnings = [];
let phase = "启动";

function check(condition, name) {
  if (!condition) throw new Error(`[${phase}] ${name}`);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(predicate, timeout, message) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (await predicate()) return;
    await sleep(100);
  }
  throw new Error(`[${phase}] ${message}（${timeout}ms 内未满足）`);
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

async function newestSourceMtime(dir) {
  let newest = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, await newestSourceMtime(full));
    } else if (/\.(ts|tsx|css|html)$/.test(entry.name)) {
      newest = Math.max(newest, statSync(full).mtimeMs);
    }
  }
  return newest;
}

async function ensureStatic() {
  const buildJson = path.join(staticDir, "build.json");
  if (!rebuild && existsSync(path.join(staticDir, "index.html")) && existsSync(buildJson)) {
    const built = statSync(buildJson).mtimeMs;
    const newest = Math.max(await newestSourceMtime("app/src"), statSync("app/index.html").mtimeMs);
    if (built >= newest) {
      console.log("  复用已有静态产物 .cache/history-resilience-e2e-dist");
      return;
    }
    console.log("  源码比静态产物新，重新构建");
  }
  console.log("  构建独立静态产物 → .cache/history-resilience-e2e-dist");
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, BUILD_OUT: path.relative(process.cwd(), staticDir) },
    stdio: ["ignore", "ignore", "inherit"],
  });
}

function assertSafeTarget() {
  if (PORT === 8787) throw new Error("拒绝在线上 8787 端口跑 E2E");
  if (dbPath === path.resolve(".data/paopao.db")) {
    throw new Error("拒绝使用线上数据库 .data/paopao.db");
  }
}

function killPortHolders() {
  try {
    const pids = execFileSync("lsof", ["-ti", `tcp:${PORT}`], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    for (const pid of pids) {
      console.log(`  结束上次残留的验证服务 pid=${pid}`);
      try {
        process.kill(Number(pid), "SIGTERM");
      } catch {
        // 已经退出。
      }
    }
  } catch {
    // 端口空闲。
  }
}

async function startServer() {
  killPortHolders();
  await sleep(300);
  await rm(dbPath, { force: true });
  await rm(`${dbPath}-wal`, { force: true });
  await rm(`${dbPath}-shm`, { force: true });
  await mkdir(logDir, { recursive: true });
  const logFd = openSync(logPath, "w");
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(PORT),
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
    },
    stdio: ["ignore", logFd, logFd],
  });
  const started = Date.now();
  while (Date.now() - started < 60000) {
    try {
      const response = await fetch(`${base}/api/version`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) return child;
    } catch {
      // 还没起来。
    }
    await sleep(150);
  }
  throw new Error(`验证服务 60 秒内没起来，看 ${logPath}`);
}

async function stopServer(child) {
  if (!child) return;
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    const started = Date.now();
    while (child.exitCode === null && Date.now() - started < 8000) await sleep(100);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

/* ══════════════════════════ API 预置 ══════════════════════════ */

async function jsonFetch(pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, options);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${pathname} -> ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

async function seedMessages() {
  const { token } = await jsonFetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: DEMO_PHONE, code: DEMO_CODE }),
  });
  const bootstrap = await jsonFetch("/api/bootstrap", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const couple = bootstrap.conversations.find((item) => item.isPartner);
  if (!couple) throw new Error("演示数据里没有情侣会话（林一 ↔ 苏晚）");
  const pathname = `/api/conversations/${couple.id}/messages`;
  for (let seq = 1; seq <= SEEDED; seq += 1) {
    await jsonFetch(pathname, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ content: `历史预置 ${seq}`, clientMsgId: `resilience-${seq}` }),
    });
  }
  const after = await jsonFetch(pathname, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (after.messages.length !== PAGE_SIZE) {
    warn(`首屏消息数 ${after.messages.length}（预期一页 ${PAGE_SIZE}）`);
  }
  return { token, conversationId: couple.id };
}

/* ══════════════════════════ 浏览器工具 ══════════════════════════ */

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  // 本用例故意让历史请求 abort / 挂起，浏览器会为这些请求记一条
  // 「Failed to load resource: net::ERR_FAILED」，属于预期噪声。
  if (/Failed to load resource/i.test(text) && /ERR_FAILED|ERR_ABORTED/.test(text)) {
    return true;
  }
  return /websocket/i.test(text) || /websocket/i.test(url);
}

function trackPage(page, label, state = {}) {
  page.on("pageerror", (error) => {
    errors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
  page.on("request", (request) => {
    const url = request.url();
    if (!url.includes("/api/conversations/") || !url.includes("/messages?")) return;
    try {
      const parsed = new URL(url);
      state.requests?.push(`${parsed.pathname}${parsed.search}`);
    } catch {
      // 忽略非法 URL。
    }
  });
  return state;
}

let pageSerial = 0;

async function newPage(context, token, viewport) {
  const page = await context.newPage();
  pageSerial += 1;
  if (viewport) await page.setViewportSize(viewport);
  const state = trackPage(page, `page${pageSerial}`, { requests: [] });
  await page.addInitScript((value) => {
    localStorage.setItem("paopao_token", value);
  }, token);
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector(".app-shell", { timeout: 60000 });
  await page.waitForTimeout(1200);
  return { page, state };
}

function conversationRow(page, name) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
}

const rowCount = (page) =>
  page.locator(".message-row:not(.typing-row)").count();

async function openConversation(page, name) {
  await conversationRow(page, name).click();
  await page.waitForTimeout(600);
}

const messageRequestsFor = (state, conversationId) =>
  state.requests.filter((item) => item.includes(conversationId));

/* ══════════════════════════ 场景 ══════════════════════════ */

async function scenarioNormal(context, token, conversationId) {
  phase = "A 正常打开 / 缓存复用";
  console.log(`\n▶ ${phase}`);
  const { page, state } = await newPage(context, token, { width: 1440, height: 960 });

  await openConversation(page, PEER);
  await waitUntil(async () => (await rowCount(page)) === PAGE_SIZE, 20000, "首屏 100 条没出来");
  check(true, "正常打开先加载最近 100 条");
  check(
    (await page.locator('[data-testid="history-load-error"]').count()) === 0,
    "正常情况下不出现加载失败提示",
  );

  const moreButton = page.locator(".history-more button");
  check((await moreButton.count()) === 1, "还有更早消息时出现「查看更早的消息」");
  await moreButton.click();
  await waitUntil(async () => (await rowCount(page)) === TOTAL, 20000, "翻页后没有到 124 条");
  check(true, "点「查看更早的消息」翻到最早一条（124 条）");
  await page.waitForTimeout(300);
  check(
    (await page.locator(".history-more").count()) === 0,
    "翻到底后「查看更早的消息」入口消失",
  );

  const beforeSwitch = messageRequestsFor(state, conversationId).length;
  await openConversation(page, OTHER);
  await page.waitForTimeout(1500);
  await openConversation(page, PEER);
  await page.waitForTimeout(1500);
  const afterSwitch = messageRequestsFor(state, conversationId).length;
  check(
    afterSwitch === beforeSwitch,
    `已加载过的会话再次打开走缓存，不重复请求（${beforeSwitch} → ${afterSwitch}）`,
  );
  await page.close();
}

async function scenarioFailureAndRetry(context, token, conversationId) {
  phase = "B 失败态 + 重新加载";
  console.log(`\n▶ ${phase}`);
  const { page } = await newPage(context, token, { width: 1440, height: 960 });

  let failing = true;
  await page.route("**/api/conversations/**/messages?*", async (route) => {
    if (!failing || !route.request().url().includes(conversationId)) {
      return route.fallback();
    }
    return route.abort("failed");
  });

  await openConversation(page, PEER);
  await page.waitForSelector('[data-testid="history-load-error"]', { timeout: 20000 });
  check(true, "历史拉取失败时出现「聊天记录加载失败」提示");
  check((await rowCount(page)) === 0, "失败时消息区是空的（不伪造消息）");
  check(
    (await page.locator(".chat-day").count()) === 0,
    "失败时不显示「开始聊天吧」空态文案（避免误以为没聊过）",
  );
  check(
    (await page.locator('[data-testid="history-reload"]').count()) === 1,
    "失败态提供「重新加载」按钮",
  );
  await page.screenshot({ path: `${shotsDir}/history-load-error.png` });

  failing = false;
  await page.locator('[data-testid="history-reload"]').click();
  await waitUntil(async () => (await rowCount(page)) === PAGE_SIZE, 20000, "重新加载后没拉回 100 条");
  check(true, "网络恢复后点「重新加载」拉回最近 100 条");
  await page.waitForTimeout(300);
  check(
    (await page.locator('[data-testid="history-load-error"]').count()) === 0,
    "恢复后失败提示消失",
  );

  await page.close();
}

async function scenarioStickyAfterFailure(context, token, conversationId) {
  phase = "C 失败后发消息 + 切走切回";
  console.log(`\n▶ ${phase}`);
  const { page, state } = await newPage(context, token, { width: 1440, height: 960 });

  // 只让这次打开失败（网络错误重试 1 次 = 2 个请求），之后恢复正常。
  let remainingFailures = 2;
  await page.route("**/api/conversations/**/messages?*", async (route) => {
    if (remainingFailures <= 0 || !route.request().url().includes(conversationId)) {
      return route.fallback();
    }
    remainingFailures -= 1;
    return route.abort("failed");
  });

  await openConversation(page, PEER);
  await page.waitForSelector('[data-testid="history-load-error"]', { timeout: 20000 });
  const failedRequests = messageRequestsFor(state, conversationId).length;

  // 用户当时的操作：在空白聊天页里发了一条消息。
  const composer = page.locator(".composer textarea");
  await composer.click();
  await composer.fill("记得好好吃饭、早点休息");
  await page.keyboard.press("Enter");
  await waitUntil(async () => (await rowCount(page)) === 1, 10000, "刚发的消息没出现");
  check(true, "失败后仍能发出消息（页面上只有这一条）");

  await openConversation(page, OTHER);
  await page.waitForTimeout(1200);
  await openConversation(page, PEER);
  await waitUntil(async () => (await rowCount(page)) === PAGE_SIZE, 20000, "切回会话后没有重新拉历史");
  check(true, "切走再切回会重新拉历史（不再被「最新 seq 已缓存」卡住）");
  const afterReturn = messageRequestsFor(state, conversationId).length;
  check(
    afterReturn > failedRequests,
    `切回时确实重新发了历史请求（${failedRequests} → ${afterReturn}）`,
  );
  await page.waitForTimeout(300);
  check(
    (await page.locator('[data-testid="history-load-error"]').count()) === 0,
    "重新拉成功后失败提示消失",
  );
  await page.close();
}

async function scenarioTimeoutAndRetry(context, token, conversationId) {
  phase = "D 超时 + 自动重试一次";
  console.log(`\n▶ ${phase}`);
  const { page, state } = await newPage(context, token, { width: 1440, height: 960 });

  let hanging = true;
  await page.route("**/api/conversations/**/messages?*", async (route) => {
    if (!hanging || !route.request().url().includes(conversationId)) {
      return route.fallback();
    }
    // 永不响应：由客户端 20 秒超时主动 abort。
  });

  await openConversation(page, PEER);
  const started = Date.now();
  await page.waitForSelector('[data-testid="history-load-error"]', { timeout: 70000 });
  const elapsed = Date.now() - started;
  check(true, `超时后会进入失败态（约 ${Math.round(elapsed / 1000)} 秒）`);
  const attempts = messageRequestsFor(state, conversationId).length;
  check(attempts === 2, `超时后自动重试了一次（共 ${attempts} 次请求）`);
  await page.waitForTimeout(300);
  check((await rowCount(page)) === 0, "超时失败时消息区为空");

  hanging = false;
  await page.locator('[data-testid="history-reload"]').click();
  await waitUntil(async () => (await rowCount(page)) === PAGE_SIZE, 20000, "超时后重新加载没拉回 100 条");
  check(true, "超时后点「重新加载」能恢复历史");
  await page.close();
}

async function scenarioMobile(context, token, conversationId) {
  phase = "E 手机失败态";
  console.log(`\n▶ ${phase}`);
  const { page } = await newPage(context, token, { width: 390, height: 844 });
  await page.route("**/api/conversations/**/messages?*", async (route) => {
    if (!route.request().url().includes(conversationId)) return route.fallback();
    return route.abort("failed");
  });

  await openConversation(page, PEER);
  await page.waitForSelector('[data-testid="history-load-error"]', { timeout: 20000 });
  const box = await page.locator('[data-testid="history-load-error"]').boundingBox();
  check(box !== null && box.y >= 0 && box.y + box.height <= 844, "手机端失败提示在可视区内");
  const reloadBox = await page.locator('[data-testid="history-reload"]').boundingBox();
  check(reloadBox !== null && reloadBox.width >= 60, "手机端「重新加载」按钮可点");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  check(overflow <= 1, `手机端无横向溢出（${overflow}px）`);
  await page.screenshot({ path: `${shotsDir}/history-load-error-mobile.png` });
  await page.close();
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;

try {
  assertSafeTarget();
  await mkdir(shotsDir, { recursive: true });
  await ensureStatic();
  server = await startServer();
  console.log(`  验证服务已起来：${base}`);

  phase = "预置数据";
  const { token, conversationId } = await seedMessages();
  console.log(`  预置完成：${PEER} 会话共 ${TOTAL} 条`);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ deviceScaleFactor: 2 });

  await scenarioNormal(context, token, conversationId);
  await scenarioFailureAndRetry(context, token, conversationId);
  await scenarioStickyAfterFailure(context, token, conversationId);
  if (skipTimeoutScenario) {
    warn("跳过场景 D（HISTORY_RESILIENCE_E2E_SKIP_TIMEOUT=1）");
  } else {
    await scenarioTimeoutAndRetry(context, token, conversationId);
  }
  await scenarioMobile(context, token, conversationId);

  phase = "收尾检查";
  if (errors.length > 0) {
    console.error("\n浏览器报错：");
    for (const item of errors) console.error("  ✗", item);
  }
  check(errors.length === 0, "全程 0 条 pageerror / console error（忽略 WebSocket / favicon 噪声）");

  console.log(`\n✅ 全部通过：${checks.length} 条断言，0 失败`);
  if (warnings.length) console.log(`⚠ 警告：${warnings.length} 条`);
} catch (error) {
  console.error(`\n❌ [${phase}] ${error.message}`);
  if (errors.length) {
    console.error("浏览器报错：");
    for (const item of errors) console.error("  ✗", item);
  }
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  await stopServer(server);
}
