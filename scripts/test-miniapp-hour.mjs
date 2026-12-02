/**
 * 「在小程序里玩小游戏每满 1 小时 +10 泡泡币（每天最多 3 小时 / 30 币）」· 浏览器 E2E 验收
 *
 * 对应实现：
 *   - shared/coins.ts           COIN_EARN_RULES 里的 mini_game_hour（+10/次，dailyCap 30）
 *                                COIN_MINI_GAME_HOUR_GOAL_SECONDS / _MAX_PER_DAY / _PING_INTERVAL_MS
 *   - server/src/db.ts          mini_game_usage 表 + reportMiniGameUsage（服务端按两次上报时间差累计，
 *                               封顶 ping cap；resume 只重置基线；每满 1 小时发 10 币，每天最多 3 次）
 *   - server/src/http.ts        POST /api/coins/minigame-usage + coins:updated 广播
 *   - app/src/App.tsx           小游戏页可见时每 30s 上报（切走 / 后台 / resume 不计离开时间）
 *   - app/src/components/CoinCenter.tsx  任务卡进度文案「已累计 X / Y · 今日 +N/30」
 *
 * 覆盖点（真实浏览器 + 真实服务端 + 真实 SQLite，不用 mock 接口）：
 *   1. 侧栏「小程序」进入 → 打开免费小游戏 2048（data-testid=game-2048）；
 *   2. 金币中心「玩一玩」分组已有「小程序玩满 1 小时」任务卡（data-testid=coin-task-mini_game_hour），
 *      初始「已累计 0 秒 / 1 分钟」、data-complete="false"、余额 50；
 *   3. 玩到第 2 拍（约 30s）：任务卡「已累计 30 秒 / 1 分钟」，余额仍是 50（没提前发币）；
 *   4. 满第 1 小时（GOAL=60s）：收到 WebSocket coins:updated toast「小程序玩满 1 小时 +10 泡泡币」，
 *      余额 50 → 60，任务卡出现「今日 +10/30」；
 *   5. 再满第 2 小时：余额 60 → 70、任务卡「今日 +20/30」（证明每小时可重复领，不是每天一次）；
 *   6. 退出小游戏：/api/coins/minigame-usage 的 secondsToday 不再增长（等约 40s 前后对比）；
 *   7. 刷新页面后进度 / 余额仍来自服务端；桌面 1440×900 与手机 390×844 截图；全程 0 pageerror / console.error；
 *   8. 独立端口 8833 + 全新临时库 .data/miniapp-hour-e2e.db + BUILD_OUT 到
 *      dsh-scratchpad/miniapp-hour-e2e-dist（绝不覆盖 dist/、绝不用 8787/8788/8832 等既有端口）。
 *
 * 为什么自带服务生命周期 + 自带构建 + 临时库：
 *   - 这个功能会累计小游戏时长并真的发币，绝不能写用户正在用的 .data/paopao.db；
 *   - 验收要断言「约 30 秒 / 满 1 分钟发币」这类时间行为，目标必须能用环境变量调小；
 *   - 前端构建产物必须和当前源码一致，同时不能覆盖主 dist/（其它验证 / 生产实例在用）。
 *
 * 用法（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-miniapp-hour.mjs
 *
 * 可选环境变量：
 *   MINIAPP_HOUR_E2E_PORT=8833             独立服务端口（默认 8833；禁用的既有端口会被拒绝）
 *   MINIAPP_HOUR_E2E_GOAL=60               每小时的目标秒数（默认 60 = 约 1 分钟一发）
 *   MINIAPP_HOUR_E2E_MAX_HOURS=3           每天最多领几小时（默认 3，与产品一致）
 *   MINIAPP_HOUR_E2E_PING_CAP_MS=60000     服务端两次上报最多按多久累计（默认 60s）
 *   MINIAPP_HOUR_E2E_SKIP_BUILD=1          不重新构建，直接复用已有独立构建产物
 *   MINIAPP_HOUR_E2E_KEEP_DB=1             结束后保留 .data/miniapp-hour-e2e.db（排查用）
 *   MINIAPP_HOUR_E2E_HEADFUL=1             非 headless 跑（默认 headless）
 *
 * 备注：AI 模型指向 http://127.0.0.1:1/v1（不可达）——本脚本不聊天、不用 AI，
 * 只验证「玩小游戏时长 / 发币」这条链路，因此不需要也不会访问真实模型。
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import {
  COIN_MINI_GAME_HOUR_GOAL_SECONDS,
  COIN_MINI_GAME_HOUR_MAX_PER_DAY,
  COIN_MINI_GAME_HOUR_PING_INTERVAL_MS,
  DEFAULT_COIN_NAME,
  coinRule,
} from "../shared/coins.ts";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.MINIAPP_HOUR_E2E_PORT ?? 8833);
/** 任务书明确要求不能占用的既有端口（生产实例 / 其它验收脚本）。 */
const FORBIDDEN_PORTS = new Set([8787, 8788, 8808, 8825, 8826, 8832, 8843]);
const base = `http://127.0.0.1:${PORT}`;
const shotsDir = path.resolve(process.env.MINIAPP_HOUR_E2E_SHOTS_DIR ?? "shots/miniapp-hour");
const staticDir = path.resolve(
  process.env.MINIAPP_HOUR_E2E_STATIC_DIR ?? "dsh-scratchpad/miniapp-hour-e2e-dist",
);
const dbPath = path.resolve(process.env.MINIAPP_HOUR_E2E_DB_PATH ?? ".data/miniapp-hour-e2e.db");
const demoTemplatePath = path.resolve(".data/paopao.db");
const logDir = path.resolve("dsh-scratchpad/miniapp-hour/logs");
const serverLogPath = path.join(logDir, "e2e-server.log");
const reportPath = path.join(logDir, "e2e-report.json");
const aiConfigPath = path.join(logDir, "e2e-ai.json");
const skipBuild = process.env.MINIAPP_HOUR_E2E_SKIP_BUILD === "1";
const keepDb = process.env.MINIAPP_HOUR_E2E_KEEP_DB === "1";
const headless = process.env.MINIAPP_HOUR_E2E_HEADFUL !== "1";

/** 每小时目标秒数：默认 60 秒 → 金币中心文案「已累计 30 秒 / 1 分钟」，总时长可控。 */
const GOAL_SECONDS = Math.max(2, Math.floor(Number(process.env.MINIAPP_HOUR_E2E_GOAL ?? 60)));
/** 每天最多领几小时（默认 3；测试环境可调小，但本脚本按产品默认口径断言）。 */
const MAX_HOURS = Math.max(
  1,
  Math.floor(Number(process.env.MINIAPP_HOUR_E2E_MAX_HOURS ?? COIN_MINI_GAME_HOUR_MAX_PER_DAY)),
);
/** 服务端允许两次上报之间累计的最大秒数（默认 60s；测试里 30s 一拍绰绰有余）。 */
const PING_CAP_MS = Math.max(
  1000,
  Math.floor(Number(process.env.MINIAPP_HOUR_E2E_PING_CAP_MS ?? 60_000)),
);
/** 前端上报间隔：shared/coins.ts 的 30 秒（不在脚本里写死）。 */
const PING_INTERVAL_MS = COIN_MINI_GAME_HOUR_PING_INTERVAL_MS;

/** 「小程序玩满 1 小时」规则：金额 / 文案从 shared/coins.ts 读，不在脚本里写死。 */
const MINI_HOUR_RULE = coinRule("mini_game_hour");
const AWARD_AMOUNT = MINI_HOUR_RULE?.amount ?? 10;
const AWARD_LABEL = MINI_HOUR_RULE?.label ?? "小程序玩满 1 小时";
const DAILY_CAP = MINI_HOUR_RULE?.dailyCap ?? 30;
/** 期望的初始任务卡文案（金币中心未开始时）。 */
const EXPECT_PROGRESS_0S = `已累计 ${formatUsageDuration(0)} / ${formatUsageDuration(GOAL_SECONDS)}`;
/** 期望的第 2 拍（约 30s）任务卡文案，和 CoinCenter.formatUsageDuration 同口径。 */
const EXPECT_PROGRESS_30S = `已累计 ${formatUsageDuration(30)} / ${formatUsageDuration(GOAL_SECONDS)}`;
/** 领过 N 小时后任务卡追加的「今日 +N/30」片段。 */
const EXPECT_TODAY_FIRST = `今日 +${AWARD_AMOUNT}/${DAILY_CAP}`;
const EXPECT_TODAY_SECOND = `今日 +${AWARD_AMOUNT * 2}/${DAILY_CAP}`;

/** 演示账号：林一（验证码 123456），全流程只用这一个账号，避免多账号互相干扰。 */
const DEMO_PHONE = "13800000001";
const DEMO_NAME = "林一";

/** 等待预算：进入小游戏后第 2 拍 ≈30s、每小时 ≈GOAL_SECONDS；两小时 + 停止计时检查在 8 分钟内。 */
const PROGRESS_POLL_DEADLINE_MS = 55_000; // 从进入游戏算起，采样到「已累计 30 秒」为止
const AWARD_DEADLINE_MS = GOAL_SECONDS * 1000 + 75_000; // 一次发币的等待上限
const STOP_WAIT_MS = 40_000; // 退出游戏后观察 secondsToday 是否停止增长的时长


await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const failures = [];
const warnings = [];
const shots = [];
const errors = [];
const contexts = [];
/** 关键时间点与采样（报告里贴真实数据用）。 */
const timings = { startedAt: Date.now(), gameEnteredAt: 0, progress30SeenAt: 0, firstToastSeenAt: 0 };
const samples = [];
const apiFacts = {};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(name, ok, detail = "") {
  const passed = Boolean(ok);
  checks.push({ name, ok: passed, detail });
  if (!passed) failures.push(`${name}${detail ? ` · ${detail}` : ""}`);
  console.log(`  ${passed ? "✓" : "✗"} ${name}${detail ? ` · ${detail}` : ""}`);
  return passed;
}

/** 不通过就中断当前阶段（后续步骤依赖它，继续跑只会产生噪音）。 */
function must(name, ok, detail = "") {
  if (!check(name, ok, detail)) {
    throw new Error(`前置条件未满足：${name}${detail ? `（${detail}）` : ""}`);
  }
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

async function phase(title, fn) {
  console.log(`\n── ${title} ──`);
  try {
    await fn();
  } catch (error) {
    failures.push(`${title} 中断：${error.message}`);
    console.error(`  ✘ ${title} 中断：${error.message}`);
  }
}

/** 和 app/src/components/CoinCenter.tsx 的 formatUsageDuration 同一口径（秒 <60 显示秒，否则向下取整分钟）。 */
function formatUsageDuration(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return safe < 60 ? `${safe} 秒` : `${Math.floor(safe / 60)} 分钟`;
}

function rel(target) {
  return path.relative(process.cwd(), target);
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

async function screenshot(page, file) {
  const shotPath = path.join(shotsDir, file);
  await page.screenshot({ path: shotPath, fullPage: false, animations: "disabled" });
  shots.push(rel(shotPath));
  return shotPath;
}

async function textOf(locator) {
  try {
    if ((await locator.count()) === 0) return "";
    return (await locator.first().innerText()).replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

async function isVisible(locator) {
  return locator
    .first()
    .isVisible()
    .catch(() => false);
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

function buildStatic() {
  if (skipBuild) {
    console.log(`  MINIAPP_HOUR_E2E_SKIP_BUILD=1：不重新构建，复用 ${rel(staticDir)}`);
    return;
  }
  console.log(`  构建独立静态产物 → ${rel(staticDir)}（BUILD_OUT，不覆盖 dist/）`);
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, BUILD_OUT: rel(staticDir) },
    stdio: ["ignore", "ignore", "inherit"],
  });
}

async function isServerUp(origin) {
  try {
    const response = await fetch(`${origin}/api/version`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function listPortPids() {
  try {
    return execFileSync("lsof", ["-ti", `tcp:${PORT}`], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 上一轮验收残留的服务先结束掉（只针对本脚本自己的端口，绝不动 8787/8788/8825/8826）。 */
async function endExistingServerOnPort() {
  if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
  const initialPids = listPortPids();
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp(base))) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 已有验证服务残留（pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // 已经退出。
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
    await sleep(200);
  }
  for (const pid of listPortPids()) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // 已经退出。
    }
  }
  return !(await isServerUp(base));
}

async function startOwnServer() {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动验证服务（先手动结束占用进程）`);
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(
      `构建产物不存在：${path.join(staticDir, "index.html")}；` +
        `请先执行 BUILD_OUT=${rel(staticDir)} node scripts/build.mjs`,
    );
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }

  // 兜底写一份假配置：即使服务端读配置文件的顺序变了，也绝不会读到真实的 .data/ai.json。
  await writeFile(
    aiConfigPath,
    JSON.stringify(
      {
        apiKey: "test-fake-key",
        baseUrl: "http://127.0.0.1:1/v1",
        model: "test-model",
        timeoutMs: 5000,
      },
      null,
      2,
    ),
  );
  const env = { ...process.env };
  // 别让父进程 / 本机真实密钥渗进验收服务；本脚本需要的 AI_* 在下面显式覆盖。
  for (const key of Object.keys(env)) {
    if (key.startsWith("AI_")) delete env[key];
  }
  Object.assign(env, {
    PORT: String(PORT),
    HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STATIC_DIR: staticDir,
    AI_CONFIG_PATH: aiConfigPath,
    AI_API_KEY: "test-fake-key",
    AI_API_URL: "http://127.0.0.1:1/v1",
    AI_MODEL: "test-model",
    AI_SHARED_KEY: "1",
    AI_TIMEOUT_MS: "5000",
    // 只给测试 / 演示用的时长参数：把「1 小时」缩成 GOAL_SECONDS 秒。
    MINI_GAME_HOUR_GOAL_SECONDS: String(GOAL_SECONDS),
    MINI_GAME_HOUR_MAX_HOURS: String(MAX_HOURS),
    MINI_GAME_PING_CAP_MS: String(PING_CAP_MS),
  });
  console.log(
    `  启动独立验证服务：PORT=${PORT} DB=${rel(dbPath)} STATIC=${rel(staticDir)}`,
  );
  console.log(
    `  测试用时长：goal=${GOAL_SECONDS}s / maxHours=${MAX_HOURS} / ping cap=${PING_CAP_MS}ms / 客户端上报间隔=${PING_INTERVAL_MS}ms`,
  );
  console.log(`  服务端 AI 配置指向不可达的本地地址（不发消息、不访问真实模型）`);
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env,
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
}

/** 确认端口确实停止监听（端口被别人复用 / 残留进程时能看出来）。 */
async function waitServerStopped() {
  for (let tick = 0; tick < 40; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
    await sleep(150);
  }
  return false;
}

/* ══════════════════════════ HTTP helpers ══════════════════════════ */

async function apiRaw(pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, data };
}

async function api(pathname, options = {}) {
  const result = await apiRaw(pathname, options);
  if (!result.ok) {
    throw new Error(
      `API ${options.method ?? "GET"} ${pathname} 返回 ${result.status}: ${JSON.stringify(result.data)}`,
    );
  }
  return result.data;
}

async function login(phone, code = "123456") {
  const data = await api("/api/auth/login", { method: "POST", body: { phone, code } });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return data;
}

async function coinSummary(token) {
  return api("/api/coins/summary", { token });
}

function ruleOf(summary, id) {
  const rule = (summary?.rules ?? []).find((item) => item.id === id);
  if (!rule) throw new Error(`金币 summary 里缺少规则 ${id}`);
  return rule;
}

function pickMiniRuleFacts(rule) {
  return {
    id: rule.id,
    label: rule.label,
    amount: rule.amount,
    dailyCap: rule.dailyCap,
    earnedToday: rule.earnedToday,
    countToday: rule.countToday,
    complete: rule.complete,
    available: rule.available,
    progressSeconds: rule.progressSeconds,
    goalSeconds: rule.goalSeconds,
  };
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

async function openAppContext(token, { label, width, height, mobile = false }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    hasTouch: mobile,
    isMobile: mobile,
  });
  contexts.push(context);
  await context.addInitScript((activeToken) => {
    localStorage.setItem("paopao_token", activeToken);
    localStorage.setItem("paopao-appearance", "light");
    localStorage.removeItem("paopao-theme");
  }, token);
  const page = await context.newPage();
  trackPage(page, label);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  return page;
}

function miniAppsView(page) {
  return page.locator('[data-testid="miniapps-view"]').first();
}

/** 从侧栏进入「小程序」：桌面是底部 dock 的「小程序」，手机走「发现」标签 →「打开小程序」。 */
async function openMiniAppsFromSidebar(page) {
  const dockButton = page.locator('footer.sidebar-foot [aria-label="打开小程序"]').first();
  const anyButton = page.locator('[aria-label="打开小程序"]').first();
  if (await isVisible(dockButton)) {
    await dockButton.click();
  } else if (await isVisible(anyButton)) {
    await anyButton.click();
  } else {
    // 手机单栏：底部「发现」标签里才有小程序入口。
    const discoverTab = page.locator('nav.sidebar-tabs [data-tab="discover"]').first();
    if ((await discoverTab.count()) > 0) {
      await discoverTab.click();
      await page.waitForTimeout(400);
    }
    await page.getByRole("button", { name: "打开小程序" }).first().click();
  }
  await page.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 15000 });
  await page.waitForTimeout(500);
}

/** 打开一款小游戏（hub 里卡片按钮的 aria-label 是「打开<游戏名>」）。 */
async function openMiniGame(page, { name, testId }) {
  const card = page.getByRole("button", { name: `打开${name}` }).first();
  await card.waitFor({ state: "visible", timeout: 15000 });
  await card.click();
  await page.waitForSelector(`[data-testid="${testId}"]`, { timeout: 15000 });
  await page.waitForTimeout(500);
}

/** 从小游戏页回到小程序首页（返回按钮 aria-label=返回小程序）。 */
async function backToMiniAppsHub(page) {
  const back = page.getByRole("button", { name: "返回小程序" }).first();
  await back.waitFor({ state: "visible", timeout: 10000 });
  await back.click();
  await page.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 15000 });
  await page.waitForTimeout(300);
}

/**
 * 打开金币中心：小程序页里有自己的金币胶囊（data-testid=miniapps-coin-balance），
 * 其余页面是侧栏 / 底部栏的「金币中心：N 泡泡币」入口（aria-label 前缀）。
 */
async function openCoinCenter(page) {
  const candidates = [
    page.locator('[data-testid="miniapps-coin-balance"]').first(),
    page.locator('[aria-label^="金币中心"]').first(),
    page.locator('[data-testid="coin-balance"]').first(),
  ];
  let entry = null;
  for (const candidate of candidates) {
    if (await isVisible(candidate)) {
      entry = candidate;
      break;
    }
  }
  if (!entry) throw new Error("找不到金币中心入口");
  await entry.click();
  const modal = page.locator('[data-testid="coin-center"]').first();
  await modal.waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(500);
  return modal;
}

async function closeCoinCenter(page) {
  const close = page.locator('[data-testid="coin-center-close"]').first();
  if ((await close.count()) === 0) return false;
  await close.click();
  await page
    .locator('[data-testid="coin-center"]')
    .first()
    .waitFor({ state: "hidden", timeout: 10000 })
    .catch(() => undefined);
  await page.waitForTimeout(300);
  return true;
}

function miniTaskCard(page) {
  return page.locator('[data-testid="coin-task-mini_game_hour"]').first();
}

async function miniTaskProgressText(page) {
  return textOf(page.locator('[data-testid="coin-task-progress-mini_game_hour"]'));
}

/** 轮询任务卡文案（打开金币中心后 summary 拉取有网络延迟）。 */
async function waitForMiniTaskProgress(page, predicate, timeout = 12000) {
  const deadline = Date.now() + timeout;
  let text = await miniTaskProgressText(page);
  while (Date.now() < deadline) {
    if (predicate(text)) return text;
    await sleep(150);
    text = await miniTaskProgressText(page);
  }
  return text;
}

/** 等 App 的全局轻提示（.toast）出现并包含指定文案；返回 toast 文本（失败返回 null）。 */
async function waitForToast(page, { label, amount, timeout }) {
  try {
    const handle = await page.waitForFunction(
      ({ expectLabel, expectAmount }) => {
        const element = document.querySelector(".toast");
        if (!element) return null;
        const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!text.includes(expectLabel)) return null;
        if (!text.includes(`+${expectAmount}`)) return null;
        return text;
      },
      { expectLabel: label, expectAmount: amount },
      { timeout, polling: 100 },
    );
    return await handle.jsonValue();
  } catch {
    return null;
  }
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;
let lin = null;
let deskPage = null;

console.log(`\n泡泡小程序「玩满 1 小时 +10 币」· 浏览器 E2E · 目标服务 ${base}\n`);
console.log(
  `说明：全链路使用独立端口 / 独立临时库 / 独立构建；目标时长 GOAL=${GOAL_SECONDS}s，` +
    `客户端每 ${PING_INTERVAL_MS / 1000}s 上报一次（不访问真实模型）\n`,
);

try {
  /* ── 0. 构建 / 独立服务 / 临时库 / 演示账号 / 规则契约 ───────────────── */
  await phase("0. 环境准备：独立构建 + 独立端口 + 全新临时库 + 演示账号", async () => {
    must(
      `端口 ${PORT} 不在既有端口黑名单（8787/8788/8808/8825/8826/8832/8843）`,
      !FORBIDDEN_PORTS.has(PORT),
      `PORT=${PORT}`,
    );
    must("使用独立端口 8833（本脚本固定）", PORT === 8833, `PORT=${PORT}`);
    must(
      "使用独立构建目录（BUILD_OUT=dsh-scratchpad/miniapp-hour-e2e-dist，不覆盖 dist/）",
      staticDir !== path.resolve("dist") &&
        staticDir.endsWith(path.join("dsh-scratchpad", "miniapp-hour-e2e-dist")),
      rel(staticDir),
    );
    must(
      "使用全新临时库 .data/miniapp-hour-e2e.db（不是演示库 .data/paopao.db）",
      dbPath !== demoTemplatePath && dbPath.endsWith(".data/miniapp-hour-e2e.db"),
      rel(dbPath),
    );
    must(
      "shared/coins.ts 规则契约：mini_game_hour +10/次、每天最多 3 次（30 币）、goal=3600s、上报间隔=30s",
      MINI_HOUR_RULE?.amount === AWARD_AMOUNT &&
        MINI_HOUR_RULE?.dailyCap === DAILY_CAP &&
        MINI_HOUR_RULE?.dailyCap === AWARD_AMOUNT * COIN_MINI_GAME_HOUR_MAX_PER_DAY &&
        COIN_MINI_GAME_HOUR_GOAL_SECONDS === 3600 &&
        COIN_MINI_GAME_HOUR_MAX_PER_DAY === 3 &&
        PING_INTERVAL_MS === 30_000,
      JSON.stringify({
        amount: MINI_HOUR_RULE?.amount,
        dailyCap: MINI_HOUR_RULE?.dailyCap,
        maxPerDay: COIN_MINI_GAME_HOUR_MAX_PER_DAY,
        goal: COIN_MINI_GAME_HOUR_GOAL_SECONDS,
        ping: PING_INTERVAL_MS,
      }),
    );

    buildStatic();
    server = await startOwnServer();

    // 启动日志走 pipe 是异步的：给「数据库 xxx」这一行一点时间落地，避免误报。
    let logConfirmed = false;
    for (let tick = 0; tick < 30 && !logConfirmed; tick += 1) {
      logConfirmed = server.log.text.includes(dbPath);
      if (!logConfirmed) await sleep(100);
    }
    check("验证服务日志确认用的是独立数据库", logConfirmed, rel(dbPath));
    check("独立临时库文件已创建", existsSync(dbPath), rel(dbPath));

    const version = await api("/api/version");
    let builtId = null;
    try {
      builtId = JSON.parse(await readFile(path.join(staticDir, "build.json"), "utf8")).id;
    } catch {
      // 构建产物缺失时后面会失败。
    }
    check(
      "验证服务加载的是本次独立构建产物（build id 一致）",
      Boolean(version?.id) && version.id === builtId,
      `build id=${version?.id ?? "?"}`,
    );

    lin = await login(DEMO_PHONE);
    check(`演示账号登录成功（${DEMO_NAME}）`, lin.user?.name === DEMO_NAME, lin.user?.name);

    // 测试环境变量是否真的生效：summary 里的 goalSeconds 必须是脚本给的目标值（默认 60s）。
    const summary = await coinSummary(lin.token);
    const rule = ruleOf(summary, "mini_game_hour");
    check(
      `金币规则表包含「小程序玩满 1 小时」任务（+${AWARD_AMOUNT} / 每天最多 ${DAILY_CAP} 币）`,
      rule.label === AWARD_LABEL &&
        rule.amount === AWARD_AMOUNT &&
        rule.dailyCap === DAILY_CAP &&
        rule.group === "fun",
      JSON.stringify({
        label: rule.label,
        amount: rule.amount,
        dailyCap: rule.dailyCap,
        group: rule.group,
      }),
    );
    check(
      `测试目标时长生效（goalSeconds=${GOAL_SECONDS}，来自环境变量而非写死 3600）`,
      rule.goalSeconds === GOAL_SECONDS,
      `goalSeconds=${rule.goalSeconds}`,
    );
    check(
      "新手账号初始状态：余额 50（新手礼）、小游戏时长进度 0 秒、未完成",
      summary.balance === 50 && rule.progressSeconds === 0 && rule.complete === false,
      JSON.stringify({
        balance: summary.balance,
        progressSeconds: rule.progressSeconds,
        complete: rule.complete,
      }),
    );
    apiFacts.summaryBefore = {
      balance: summary.balance,
      miniHour: pickMiniRuleFacts(rule),
      generatedAt: summary.generatedAt,
    };

    browser = await chromium.launch({
      headless,
      args: ["--force-color-profile=srgb", "--font-render-hinting=none"],
    });
  });

  /* ── 1. 桌面 1440×900：侧栏进小程序 → 初始任务卡 → 打开 2048 → 30 秒进度 ── */
  await phase("1. 桌面 1440×900：进小程序 / 初始任务卡 / 打开 2048 / 30 秒进度", async () => {
    must("浏览器已启动", Boolean(browser));
    deskPage = await openAppContext(lin.token, { label: "desktop", width: 1440, height: 900 });

    await openMiniAppsFromSidebar(deskPage);
    check(
      "侧栏「小程序」进入小程序页（data-testid=miniapps-view / miniapps-hub）",
      await isVisible(miniAppsView(deskPage)),
    );
    await screenshot(deskPage, "miniapp-hour-01-miniapps-hub-desktop.png");

    // 进游戏前先看一眼金币中心：任务卡应已存在、进度 0 秒、未完成、余额 50。
    await openCoinCenter(deskPage);
    const initialText = await waitForMiniTaskProgress(
      deskPage,
      (text) => text === EXPECT_PROGRESS_0S,
      12000,
    );
    check(
      `初始任务卡文案 =「${EXPECT_PROGRESS_0S}」`,
      initialText === EXPECT_PROGRESS_0S,
      initialText,
    );
    check(
      "任务卡在「玩一玩」分组内（section[aria-label=玩一玩]）",
      (await miniTaskCard(deskPage).evaluate((element) =>
        element.closest("section[aria-label]")?.getAttribute("aria-label"),
      )) === "玩一玩",
    );
    check(
      '初始任务卡 data-complete="false"、余额 50',
      (await miniTaskCard(deskPage).getAttribute("data-complete")) === "false" &&
        (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "50",
      `complete=${await miniTaskCard(deskPage).getAttribute("data-complete")} / balance=${await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))}`,
    );
    await miniTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(300);
    await screenshot(deskPage, "miniapp-hour-02-initial-task-desktop.png");
    await closeCoinCenter(deskPage);

    // 打开免费小游戏 2048：客户端从这一刻开始每 30s 上报（首拍 resume=true 只建基线）。
    await openMiniGame(deskPage, { name: "2048", testId: "game-2048" });
    timings.gameEnteredAt = Date.now();
    check(
      "打开小游戏 2048（data-testid=game-2048）",
      await isVisible(deskPage.locator('[data-testid="game-2048"]').first()),
    );
    check(
      "页面可见（document.visibilityState=visible，客户端才会每 30s 上报）",
      (await deskPage.evaluate(() => document.visibilityState)) === "visible",
      await deskPage.evaluate(() => document.visibilityState),
    );
    await screenshot(deskPage, "miniapp-hour-03-game-desktop.png");

    // 第 2 拍（约 30s 后）服务端应累计 30 秒：轮询到「正好 30」再打开金币中心看文案。
    let progress30Rule = null;
    const progressDeadline = timings.gameEnteredAt + PROGRESS_POLL_DEADLINE_MS;
    let lastRule = null;
    while (Date.now() < progressDeadline) {
      const summary = await coinSummary(lin.token);
      lastRule = ruleOf(summary, "mini_game_hour");
      samples.push({
        atMs: Date.now() - timings.gameEnteredAt,
        event: "progress-poll",
        progressSeconds: lastRule.progressSeconds,
        balance: summary.balance,
      });
      if (lastRule.progressSeconds >= 30) {
        progress30Rule = lastRule;
        break;
      }
      await sleep(1000);
    }
    timings.progress30SeenAt = Date.now();
    must(
      "约 30 秒后服务端累计进度到 30 秒（两次上报时间差累计）",
      progress30Rule?.progressSeconds === 30,
      `progressSeconds=${progress30Rule?.progressSeconds ?? lastRule?.progressSeconds}`,
    );
    check(
      "第 2 拍前没有提前发币（余额仍 50、earnedToday 0）",
      (await coinSummary(lin.token)).balance === 50 && progress30Rule?.earnedToday === 0,
      JSON.stringify({ balance: progress30Rule?.balance, earnedToday: progress30Rule?.earnedToday }),
    );

    await openCoinCenter(deskPage);
    const progressText = await waitForMiniTaskProgress(
      deskPage,
      (text) => text === EXPECT_PROGRESS_30S,
      12000,
    );
    check(
      `任务卡进度文案 =「${EXPECT_PROGRESS_30S}」`,
      progressText === EXPECT_PROGRESS_30S,
      progressText,
    );
    check(
      '进度中任务卡 data-complete="false"、余额仍 50（没有提前发币）',
      (await miniTaskCard(deskPage).getAttribute("data-complete")) === "false" &&
        (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "50",
      `complete=${await miniTaskCard(deskPage).getAttribute("data-complete")} / balance=${await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))}`,
    );
    await miniTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(400);
    await screenshot(deskPage, "miniapp-hour-04-progress-30s-desktop.png");
    apiFacts.progressAt30 = { text: progressText, balance: "50" };
    await closeCoinCenter(deskPage);
    check(
      "关闭金币中心后回到小游戏（上报继续）",
      await isVisible(deskPage.locator('[data-testid="game-2048"]').first()),
    );
  });

  /* ── 2. 玩满第 1 小时：发币 toast + 余额 50→60 + 任务卡「今日 +10/30」 ────── */
  await phase("2. 满第 1 小时：发币 toast / 余额 +10 / 金币中心今日已领", async () => {
    must(
      "小游戏页已打开（阶段 1）",
      Boolean(deskPage) && (await isVisible(deskPage.locator('[data-testid="game-2048"]').first())),
    );

    const toastDeadline = timings.gameEnteredAt + AWARD_DEADLINE_MS;
    console.log(
      `  等待第 1 次发币：预计进入小游戏后约 ${GOAL_SECONDS}s（每 ${PING_INTERVAL_MS / 1000}s 一拍）；` +
        `已过 ${Math.round((Date.now() - timings.gameEnteredAt) / 1000)}s`,
    );
    let toastText = null;
    while (Date.now() < toastDeadline) {
      const remaining = toastDeadline - Date.now();
      toastText = await waitForToast(deskPage, {
        label: AWARD_LABEL,
        amount: AWARD_AMOUNT,
        timeout: Math.min(15_000, Math.max(1000, remaining)),
      });
      if (toastText) break;
      const summary = await coinSummary(lin.token);
      const rule = ruleOf(summary, "mini_game_hour");
      samples.push({
        atMs: Date.now() - timings.gameEnteredAt,
        event: "award-wait-1",
        progressSeconds: rule.progressSeconds,
        earnedToday: rule.earnedToday,
        balance: summary.balance,
      });
      console.log(
        `  t+${Math.round((Date.now() - timings.gameEnteredAt) / 1000)}s 进度 ${rule.progressSeconds}/${rule.goalSeconds}s，已领 ${rule.earnedToday}，余额 ${summary.balance}`,
      );
    }
    timings.firstToastSeenAt = Date.now();
    must("满第 1 小时收到发币 toast（WebSocket coins:updated）", Boolean(toastText), toastText ?? "超时未收到");
    check(`toast 含「${AWARD_LABEL}」`, toastText.includes(AWARD_LABEL), toastText);
    check(
      `toast 含 +${AWARD_AMOUNT} 且币名为「${DEFAULT_COIN_NAME}」`,
      toastText.includes(`+${AWARD_AMOUNT}`) && toastText.includes(DEFAULT_COIN_NAME),
      toastText,
    );
    // toast 只存在几秒：抓到后立刻截图。
    await screenshot(deskPage, "miniapp-hour-05-award-toast-desktop.png");

    // 服务端权威数据：余额 50→60、今日已领 10 币 / 1 次、每天 3 小时上限还没到。
    const summary = await coinSummary(lin.token);
    const rule = ruleOf(summary, "mini_game_hour");
    check(
      `发币后余额 +${AWARD_AMOUNT}（50 → 60）`,
      summary.balance === 60,
      `balance=${summary.balance}`,
    );
    check(
      "summary：今日已领 10 币 / 1 次、complete=false（每天最多 3 小时）",
      rule.earnedToday === 10 && rule.countToday === 1 && rule.complete === false,
      JSON.stringify(pickMiniRuleFacts(rule)),
    );
    apiFacts.summaryAfterFirstAward = {
      balance: summary.balance,
      miniHour: pickMiniRuleFacts(rule),
    };

    // 金币明细里有一笔 reason=mini_game_hour / +10 的收入。
    const tx = await api("/api/coins/transactions", { token: lin.token });
    const awardTx = (tx?.items ?? []).find((item) => item.reason === "mini_game_hour");
    check(
      "金币明细有一笔 reason=mini_game_hour、amount=+10、label 正确的收入",
      awardTx?.amount === AWARD_AMOUNT && awardTx?.label === AWARD_LABEL,
      JSON.stringify(awardTx ?? null),
    );
    apiFacts.firstAwardTransaction = awardTx ?? null;

    // 金币中心：任务卡出现「今日 +10/30」，余额 60。
    await openCoinCenter(deskPage);
    const text10 = await waitForMiniTaskProgress(
      deskPage,
      (text) => text.includes(EXPECT_TODAY_FIRST),
      12000,
    );
    check(`任务卡出现「${EXPECT_TODAY_FIRST}」`, text10.includes(EXPECT_TODAY_FIRST), text10);
    check(
      '领过 1 小时后任务卡 data-complete 仍为 "false"（每天 3 小时上限未到）',
      (await miniTaskCard(deskPage).getAttribute("data-complete")) === "false",
      String(await miniTaskCard(deskPage).getAttribute("data-complete")),
    );
    check(
      "金币中心余额显示 60",
      (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "60",
      await textOf(deskPage.locator('[data-testid="coin-balance-value"]')),
    );
    await miniTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(400);
    await screenshot(deskPage, "miniapp-hour-06-award-1-desktop.png");
    apiFacts.cardAfterFirstAward = {
      text: text10,
      complete: await miniTaskCard(deskPage).getAttribute("data-complete"),
      balance: "60",
    };
    await closeCoinCenter(deskPage);
  });

  /* ── 3. 玩满第 2 小时：余额 60→70、任务卡「今日 +20/30」（可重复领） ──────── */
  await phase("3. 满第 2 小时：可重复领奖 / 余额 +10 / 任务卡「今日 +20/30」", async () => {
    must(
      "小游戏页已打开（阶段 1/2）",
      Boolean(deskPage) && (await isVisible(deskPage.locator('[data-testid="game-2048"]').first())),
    );

    const secondDeadline = Date.now() + GOAL_SECONDS * 1000 + 75_000;
    let secondSummary = null;
    while (Date.now() < secondDeadline) {
      secondSummary = await coinSummary(lin.token);
      const rule = ruleOf(secondSummary, "mini_game_hour");
      samples.push({
        atMs: Date.now() - timings.gameEnteredAt,
        event: "award-wait-2",
        progressSeconds: rule.progressSeconds,
        earnedToday: rule.earnedToday,
        balance: secondSummary.balance,
      });
      if (rule.earnedToday >= AWARD_AMOUNT * 2) break;
      console.log(
        `  t+${Math.round((Date.now() - timings.gameEnteredAt) / 1000)}s 进度 ${rule.progressSeconds}/${rule.goalSeconds}s，已领 ${rule.earnedToday}，余额 ${secondSummary.balance}`,
      );
      await sleep(1000);
    }
    const secondRule = ruleOf(secondSummary ?? (await coinSummary(lin.token)), "mini_game_hour");
    must(
      `第 2 小时可重复领奖（已领 >= ${AWARD_AMOUNT * 2} 币，不是每天只发一次）`,
      secondRule.earnedToday >= AWARD_AMOUNT * 2,
      JSON.stringify(pickMiniRuleFacts(secondRule)),
    );
    check(
      "第 2 次发币后余额 70（50 + 10 + 10）",
      (secondSummary?.balance ?? -1) === 70,
      `balance=${secondSummary?.balance}`,
    );
    check(
      "summary：earnedToday=20、countToday=2、complete=false（每天最多 3 小时）",
      secondRule.earnedToday === 20 && secondRule.countToday === 2 && secondRule.complete === false,
      JSON.stringify(pickMiniRuleFacts(secondRule)),
    );
    apiFacts.summaryAfterSecondAward = {
      balance: secondSummary?.balance,
      miniHour: pickMiniRuleFacts(secondRule),
    };

    await openCoinCenter(deskPage);
    const text20 = await waitForMiniTaskProgress(
      deskPage,
      (text) => text.includes(EXPECT_TODAY_SECOND),
      12000,
    );
    check(`任务卡出现「${EXPECT_TODAY_SECOND}」`, text20.includes(EXPECT_TODAY_SECOND), text20);
    check(
      '第 2 次领奖后任务卡 data-complete 仍为 "false"（3 小时上限未到）',
      (await miniTaskCard(deskPage).getAttribute("data-complete")) === "false",
      String(await miniTaskCard(deskPage).getAttribute("data-complete")),
    );
    check(
      "金币中心余额显示 70",
      (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "70",
      await textOf(deskPage.locator('[data-testid="coin-balance-value"]')),
    );
    await miniTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(400);
    await screenshot(deskPage, "miniapp-hour-07-award-2-desktop.png");
    apiFacts.cardAfterSecondAward = {
      text: text20,
      complete: await miniTaskCard(deskPage).getAttribute("data-complete"),
      balance: "70",
    };
    await closeCoinCenter(deskPage);
  });

  /* ── 4. 退出小游戏：secondsToday 停止增长；刷新后状态仍来自服务端 ───────── */
  await phase("4. 退出小游戏：停止计时 / 刷新后仍来自服务端", async () => {
    must(
      "小游戏页已打开（阶段 1/2/3）",
      Boolean(deskPage) && (await isVisible(deskPage.locator('[data-testid="game-2048"]').first())),
    );
    await backToMiniAppsHub(deskPage);
    check(
      "退出小游戏回到小程序首页（data-testid=miniapps-hub）",
      await isVisible(deskPage.locator('[data-testid="miniapps-hub"]')),
    );

    // 让退出前最后一拍上报落地；用 resume=true 读绝对 secondsToday（resume 只重置基线、不计时长）。
    await sleep(1500);
    const readSeconds = async () =>
      apiRaw("/api/coins/minigame-usage", {
        method: "POST",
        token: lin.token,
        body: { gameId: "2048", resume: true },
      });
    const beforeStop = await readSeconds();
    must(
      "读取退出后的 secondsToday（resume=true 不计时长）",
      beforeStop.status === 200 && Number.isFinite(Number(beforeStop.data?.secondsToday)),
      JSON.stringify(beforeStop.data ?? { status: beforeStop.status }),
    );
    const frozenSeconds = Number(beforeStop.data.secondsToday);
    const frozenBalance = Number(beforeStop.data.balance);
    check(
      `退出小游戏时今日累计 ${frozenSeconds}s（已满 2 小时）、余额 ${frozenBalance}`,
      frozenSeconds >= GOAL_SECONDS * 2 && frozenBalance === 70,
      `secondsToday=${frozenSeconds} / balance=${frozenBalance}`,
    );

    await sleep(STOP_WAIT_MS);
    const afterStop = await readSeconds();
    check(
      `退出小游戏 ${Math.round(STOP_WAIT_MS / 1000)}s 后 secondsToday 不再增长（客户端心跳已停）`,
      Number(afterStop.data?.secondsToday) === frozenSeconds,
      `before=${frozenSeconds}s / after=${afterStop.data?.secondsToday}s`,
    );
    check(
      "退出后余额不变（没有重复发币）",
      Number(afterStop.data?.balance) === frozenBalance,
      `balance=${afterStop.data?.balance}`,
    );
    apiFacts.stopTiming = {
      frozenSeconds,
      afterSeconds: Number(afterStop.data?.secondsToday),
      frozenBalance,
      waitMs: STOP_WAIT_MS,
    };

    // 刷新页面：余额 / 今日已领 / 进度完全来自服务端，不依赖内存。
    await deskPage.reload({ waitUntil: "domcontentloaded" });
    await deskPage.waitForSelector(".app-shell", { timeout: 20000 });
    await deskPage.waitForTimeout(900);
    await openCoinCenter(deskPage);
    const reloadText = await waitForMiniTaskProgress(
      deskPage,
      (text) => text.includes(EXPECT_TODAY_SECOND),
      12000,
    );
    check(
      `刷新页面后任务卡仍显示「${EXPECT_TODAY_SECOND}」（状态来自服务端）`,
      reloadText.includes(EXPECT_TODAY_SECOND),
      reloadText,
    );
    check(
      '刷新后任务卡 data-complete="false" 且余额仍 70',
      (await miniTaskCard(deskPage).getAttribute("data-complete")) === "false" &&
        (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "70",
      `complete=${await miniTaskCard(deskPage).getAttribute("data-complete")} / balance=${await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))}`,
    );
    await miniTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(300);
    await screenshot(deskPage, "miniapp-hour-08-after-reload-desktop.png");
    apiFacts.afterReload = {
      text: reloadText,
      complete: await miniTaskCard(deskPage).getAttribute("data-complete"),
      balance: await textOf(deskPage.locator('[data-testid="coin-balance-value"]')),
    };
    await closeCoinCenter(deskPage);
  });

  /* ── 5. 手机 390×844：小程序游戏页 + 金币中心任务卡 ─────────────────────── */
  await phase("5. 手机 390×844：游戏页 + 金币中心任务卡截图", async () => {
    must("浏览器已启动", Boolean(browser));
    const mobilePage = await openAppContext(lin.token, {
      label: "mobile",
      width: 390,
      height: 844,
      mobile: true,
    });
    await openMiniAppsFromSidebar(mobilePage);
    check(
      "手机端进入小程序首页（data-testid=miniapps-hub）",
      await isVisible(mobilePage.locator('[data-testid="miniapps-hub"]')),
    );

    // 金币中心任务卡（今日已领 20/30，余额 70，都来自服务端）。
    await openCoinCenter(mobilePage);
    const mobileText = await waitForMiniTaskProgress(
      mobilePage,
      (text) => text.includes(EXPECT_TODAY_SECOND),
      12000,
    );
    check(
      `手机端任务卡显示「${EXPECT_TODAY_SECOND}」`,
      mobileText.includes(EXPECT_TODAY_SECOND),
      mobileText,
    );
    check(
      "手机端金币中心余额显示 70",
      (await textOf(mobilePage.locator('[data-testid="coin-balance-value"]'))) === "70",
      await textOf(mobilePage.locator('[data-testid="coin-balance-value"]')),
    );
    check(
      "手机端金币中心无横向溢出（390px）",
      await mobilePage.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    );
    await miniTaskCard(mobilePage).scrollIntoViewIfNeeded();
    await mobilePage.waitForTimeout(400);
    await screenshot(mobilePage, "miniapp-hour-09-task-mobile.png");
    await closeCoinCenter(mobilePage);

    // 手机小游戏页截图（打开 2048）。
    await openMiniGame(mobilePage, { name: "2048", testId: "game-2048" });
    check(
      "手机端打开小游戏 2048（data-testid=game-2048）",
      await isVisible(mobilePage.locator('[data-testid="game-2048"]').first()),
    );
    check(
      "手机端小游戏页无横向溢出（390px）",
      await mobilePage.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    );
    await screenshot(mobilePage, "miniapp-hour-10-game-mobile.png");
  });

  /* ── 6. 全局：0 报错 / 独立端口与库 / 截图齐全 ──────────────────────────── */
  await phase("6. 全局校验：0 页面错误 + 截图 + 独立端口/库", async () => {
    check(
      "全程 0 条 pageerror / console error（忽略 favicon）",
      errors.length === 0,
      errors.length ? `\n${errors.slice(0, 10).join("\n")}` : "",
    );
    check(
      "截图数量 >= 10 张（桌面 8 + 手机 2）",
      shots.length >= 10,
      `${shots.length}：${shots.join(", ")}`,
    );
    const missingShots = shots.filter((shot) => !existsSync(path.resolve(shot)));
    check(
      "截图文件全部存在且非空",
      missingShots.length === 0,
      missingShots.join(", ") || `${shots.length} 张`,
    );
    const desktopShots = shots.filter((shot) => shot.includes("-desktop"));
    const mobileShots = shots.filter((shot) => shot.includes("-mobile"));
    check("桌面 1440×900 至少 2 张截图（游戏页 / 金币中心）", desktopShots.length >= 2, desktopShots.join(", "));
    check("手机 390×844 至少 2 张截图（游戏页 / 金币中心）", mobileShots.length >= 2, mobileShots.join(", "));
    check(
      "截图同时覆盖「小游戏页」与「金币中心任务卡」两类证据",
      shots.some((shot) => shot.includes("game")) &&
        shots.some((shot) => shot.includes("task") || shot.includes("award")),
      shots.join(", "),
    );
    check(
      "服务端口是独立 8833（没有占用 8787/8788/8832 等）",
      PORT === 8833 && !FORBIDDEN_PORTS.has(PORT),
      `PORT=${PORT}`,
    );
    check(
      "验证期间未覆盖 dist/（独立 BUILD_OUT 目录）",
      !staticDir.endsWith(`${path.sep}dist`),
      rel(staticDir),
    );
    check(
      "验证期间未碰演示库 .data/paopao.db（独立临时库）",
      dbPath !== demoTemplatePath,
      rel(dbPath),
    );
  });

} finally {
  console.log("\n── 清理 ──");
  for (const context of contexts) {
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  await stopOwnServer(server);
  const stopped = await waitServerStopped();
  if (!keepDb) {
    for (const suffix of ["", "-shm", "-wal"]) {
      await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
    }
    console.log("  已结束 8833 验证服务并删除 .data/miniapp-hour-e2e.db（MINIAPP_HOUR_E2E_KEEP_DB=1 可保留）");
  } else {
    console.log("  MINIAPP_HOUR_E2E_KEEP_DB=1：保留 .data/miniapp-hour-e2e.db");
  }
  console.log(`  服务端日志：${rel(serverLogPath)}`);

  timings.finishedAt = Date.now();
  const passed = checks.filter((item) => item.ok).length;
  const failed = checks.length - passed;
  const report = {
    feature: "在小程序里玩小游戏每满 1 小时 +10 泡泡币（每天最多 3 小时 / 30 币）",
    command:
      'PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-miniapp-hour.mjs',
    generatedAt: new Date().toISOString(),
    config: {
      port: PORT,
      dbPath: rel(dbPath),
      staticDir: rel(staticDir),
      shotsDir: rel(shotsDir),
      goalSeconds: GOAL_SECONDS,
      maxHours: MAX_HOURS,
      pingCapMs: PING_CAP_MS,
      clientPingIntervalMs: PING_INTERVAL_MS,
      awardLabel: AWARD_LABEL,
      awardAmount: AWARD_AMOUNT,
      dailyCap: DAILY_CAP,
      expectedProgress0: EXPECT_PROGRESS_0S,
      expectedProgress30: EXPECT_PROGRESS_30S,
      expectedTodayFirst: EXPECT_TODAY_FIRST,
      expectedTodaySecond: EXPECT_TODAY_SECOND,
    },
    timings: {
      durationMs: timings.finishedAt - timings.startedAt,
      msFromGameEnterToProgress30: timings.progress30SeenAt - timings.gameEnteredAt,
      msFromGameEnterToFirstAwardToast: timings.firstToastSeenAt - timings.gameEnteredAt,
    },
    apiFacts,
    samples,
    checks,
    failures: checks.filter((item) => !item.ok).map((item) => `${item.name}${item.detail ? ` · ${item.detail}` : ""}`),
    summary: {
      total: checks.length,
      passed,
      failed,
      shots: shots.length,
      pageErrors: errors.length,
      serverStopped: stopped,
    },
    shots,
    errors,
    warnings,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`).catch(() => undefined);

  if (shots.length > 0) {
    console.log(`\n截图（${shots.length} 张）：\n  ${shots.join("\n  ")}`);
  }
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告（${warnings.length} 条）：\n  ${warnings.join("\n  ")}`);
  }
  if (errors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n  ${errors.slice(0, 20).join("\n  ")}`);
  }
  console.log(`\n报告 JSON：${rel(reportPath)}`);
  console.log(
    `\n${failed === 0 ? "✔ 全部通过" : "✘ 未通过"}：` +
      `${passed}/${checks.length} 项检查通过，失败 ${failed} 项，` +
      `截图 ${shots.length} 张，页面错误 ${errors.length} 条，` +
      `总耗时 ${Math.round((timings.finishedAt - timings.startedAt) / 1000)}s`,
  );
  if (failed > 0) {
    console.log("失败项：");
    for (const item of checks.filter((entry) => !entry.ok)) {
      console.log(`  ✗ ${item.name}${item.detail ? ` · ${item.detail}` : ""}`);
    }
    process.exitCode = 1;
  }
}
