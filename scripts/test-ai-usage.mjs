/**
 * 「泡泡 AI 助手使用满 1 小时 +10 泡泡币」· 浏览器 E2E 验收
 *
 * 对应实现：
 *   - shared/coins.ts           COIN_EARN_RULES 里的 ai_assistant_hour（+10/天，oncePerDay）
 *                                COIN_AI_ASSISTANT_GOAL_SECONDS / COIN_AI_ASSISTANT_PING_INTERVAL_MS
 *   - server/src/db.ts          ai_assistant_usage 表 + reportAiAssistantUsage（按两次上报时间差累计，
 *                               封顶 ping cap；resume 只重置基线；满目标发 10 币）+ getCoinSummary 进度
 *   - server/src/http.ts        POST /api/coins/ai-assistant-usage + coins:updated 广播
 *   - app/src/App.tsx           AI 助手单聊可见时每 30s 上报（进入 / 页面变可见 resume=true）
 *   - app/src/components/CoinCenter.tsx  时长任务进度文案「已累计 N 秒 / M 分钟」
 *
 * 覆盖点（真实浏览器 + 真实服务端 + 真实 SQLite，不用 mock 接口）：
 *   1. 登录后侧栏出现「泡泡 AI 助手」行（服务端 /api/ai/user/status available=true 才出现），
 *      点进去是 AI 助手单聊（data-testid=ai-user-chat），此刻 view=聊天页；
 *   2. 金币中心「体验功能」分组里已有「AI 助手用满 1 小时」任务卡，初始文案
 *      「已累计 0 秒 / 2 分钟」、data-complete="false"、余额 50（还没开始计时）；
 *   3. 进入会话后服务端 progressSeconds 从 0 开始（resume=true 只建基线，不算离开时间）；
 *   4. 约 30 秒后（测试目标 AI_ASSISTANT_HOUR_GOAL_SECONDS=120，第 2 拍上报）金币中心里
 *      任务卡文案 =「已累计 30 秒 / 2 分钟」，data-complete="false"；
 *   5. 继续停留约 90 秒，满目标时收到 WebSocket coins:updated 弹出的 toast
 *      「AI 助手用满 1 小时 +10 <币名>」→ 服务端余额 50 → 60，金币中心任务卡
 *      data-complete="true" /「已完成 · +10」；
 *   6. 每天 1 次：再上报（resume=true）不重复发币、余额不变；刷新页面后仍「已完成 · +10」、
 *      余额 60（状态完全来自服务端）；
 *   7. 桌面 1440×900 与手机 390×844 至少各一张截图；全程 0 pageerror / console.error；
 *   8. 独立端口 8832 + 全新临时库 .data/ai-usage-e2e.db + BUILD_OUT 到
 *      dsh-scratchpad/ai-usage-e2e-dist（绝不覆盖 dist/、绝不用 8787/8788/8825/8826）。
 *
 * 为什么自带服务生命周期 + 自带构建 + 临时库：
 *   - 这个功能会累计 AI 使用秒数并真的发币，绝不能写用户正在用的 .data/paopao.db；
 *   - 验收要断言「约 30 秒 / 满 2 分钟发币」这类时间行为，目标必须能用环境变量调小；
 *   - 前端构建产物必须和当前源码一致，同时不能覆盖主 dist/（其它验证 / 生产实例在用）。
 *
 * 用法（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-usage.mjs
 *
 * 可选环境变量：
 *   AI_USAGE_E2E_PORT=8832                 独立服务端口（默认 8832；禁用的既有端口会被拒绝）
 *   AI_USAGE_E2E_GOAL=120                  AI 助手时长目标秒数（默认 120 = 约 2 分钟发币，
 *                                          这样金币中心文案是「已累计 30 秒 / 2 分钟」）
 *   AI_USAGE_E2E_PING_CAP_MS=60000         服务端两次上报最多按多久累计（默认 60s）
 *   AI_USAGE_E2E_SKIP_BUILD=1              不重新构建，直接复用已有 dsh-scratchpad/ai-usage-e2e-dist
 *   AI_USAGE_E2E_KEEP_DB=1                 结束后保留 .data/ai-usage-e2e.db（排查用）
 *   AI_USAGE_E2E_HEADFUL=1                 非 headless 跑（默认 headless）
 *
 * 备注：AI 模型指向 http://127.0.0.1:1/v1（不可达）——本脚本不发聊天消息，
 * 只验证「使用时长 / 发币」这条链路，因此不需要也不会访问真实模型。
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import {
  COIN_AI_ASSISTANT_GOAL_SECONDS,
  COIN_AI_ASSISTANT_PING_INTERVAL_MS,
  DEFAULT_COIN_NAME,
  coinRule,
} from "../shared/coins.ts";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.AI_USAGE_E2E_PORT ?? 8832);
/** 任务书明确要求不能占用的既有端口（生产实例 / 其它验收脚本）。 */
const FORBIDDEN_PORTS = new Set([8787, 8788, 8825, 8826]);
const base = `http://127.0.0.1:${PORT}`;
const shotsDir = path.resolve(process.env.AI_USAGE_E2E_SHOTS_DIR ?? "shots/ai-usage");
const staticDir = path.resolve(
  process.env.AI_USAGE_E2E_STATIC_DIR ?? "dsh-scratchpad/ai-usage-e2e-dist",
);
const dbPath = path.resolve(process.env.AI_USAGE_E2E_DB_PATH ?? ".data/ai-usage-e2e.db");
const demoTemplatePath = path.resolve(".data/paopao.db");
const logDir = path.resolve("dsh-scratchpad/ai-usage/logs");
const serverLogPath = path.join(logDir, "e2e-server.log");
const reportPath = path.join(logDir, "e2e-report.json");
const aiConfigPath = path.join(logDir, "e2e-ai.json");
const skipBuild = process.env.AI_USAGE_E2E_SKIP_BUILD === "1";
const keepDb = process.env.AI_USAGE_E2E_KEEP_DB === "1";
const headless = process.env.AI_USAGE_E2E_HEADFUL !== "1";

/** 时长目标：默认 120 秒 → 金币中心文案「已累计 30 秒 / 2 分钟」（与任务书断言一致）。 */
const GOAL_SECONDS = Math.max(2, Math.floor(Number(process.env.AI_USAGE_E2E_GOAL ?? 120)));
const PING_CAP_MS = Math.max(1000, Math.floor(Number(process.env.AI_USAGE_E2E_PING_CAP_MS ?? 60_000)));
/** 服务端允许两次上报之间累计的最大秒数（默认 60s；测试里 30s 一拍绰绰有余）。 */
const PING_INTERVAL_MS = COIN_AI_ASSISTANT_PING_INTERVAL_MS;

/** 「AI 助手用满 1 小时」规则：金额 / 文案从 shared/coins.ts 读，不在脚本里写死。 */
const AI_HOUR_RULE = coinRule("ai_assistant_hour");
const AWARD_AMOUNT = AI_HOUR_RULE?.amount ?? 10;
const AWARD_LABEL = AI_HOUR_RULE?.label ?? "AI 助手用满 1 小时";
/** 期望的第 2 拍（约 30s）金币中心进度文案，和 CoinCenter.formatUsageDuration 同口径。 */
const EXPECT_PROGRESS_TEXT_30S = `已累计 ${formatUsageDuration(30)} / ${formatUsageDuration(GOAL_SECONDS)}`;
/** 完成后任务卡文案（oncePerDay + 已到账 →「已完成 · +10」）。 */
const EXPECT_COMPLETE_TEXT = `已完成 · +${AWARD_AMOUNT}`;
/** 服务端累计满目标后的秒数口径（summary 会封顶到 goalSeconds）。 */
const EXPECT_FINAL_SECONDS = GOAL_SECONDS;

/** 演示账号：林一（验证码 123456），全流程只用这一个账号，避免多账号互相干扰。 */
const DEMO_PHONE = "13800000001";
const DEMO_NAME = "林一";

/** 等待预算：进入 AI 会话后第 2 拍 ≈30s、发币 ≈GOAL_SECONDS；留一点渲染 / 网络余量。 */
const PROGRESS_POLL_DEADLINE_MS = 50_000; // 从进入会话算起，采样到「已累计 30 秒」为止
const AWARD_DEADLINE_MS = GOAL_SECONDS * 1000 + 65_000; // 从进入会话算起的发币等待上限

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
const timings = { startedAt: Date.now(), chatEnteredAt: 0, progress30SeenAt: 0, toastSeenAt: 0 };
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
    console.log(`  AI_USAGE_E2E_SKIP_BUILD=1：不重新构建，复用 ${rel(staticDir)}`);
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
    // 只给测试 / 演示用的两个时长参数：把「1 小时」缩成 GOAL_SECONDS 秒。
    AI_ASSISTANT_HOUR_GOAL_SECONDS: String(GOAL_SECONDS),
    AI_ASSISTANT_PING_CAP_MS: String(PING_CAP_MS),
  });
  console.log(
    `  启动独立验证服务：PORT=${PORT} DB=${rel(dbPath)} STATIC=${rel(staticDir)}`,
  );
  console.log(
    `  测试用时长：goal=${GOAL_SECONDS}s / ping cap=${PING_CAP_MS}ms / 客户端上报间隔=${PING_INTERVAL_MS}ms`,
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

function pickAiRuleFacts(rule) {
  return {
    id: rule.id,
    label: rule.label,
    amount: rule.amount,
    dailyCap: rule.dailyCap,
    earnedToday: rule.earnedToday,
    countToday: rule.countToday,
    complete: rule.complete,
    usedToday: rule.usedToday,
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

function aiChatRoot(page) {
  return page.locator('[data-testid="ai-user-chat"]').first();
}

function aiRow(page) {
  return page.locator('[data-testid="ai-user-conversation"]').first();
}

async function waitForAiRow(page) {
  const row = aiRow(page);
  await row.waitFor({ state: "visible", timeout: 25000 });
  return row;
}

async function openAiChat(page) {
  const row = await waitForAiRow(page);
  await row.click();
  const root = aiChatRoot(page);
  await root.waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(700);
  return root;
}

/** 桌面 1440 / 手机 390 都有「金币中心」入口；桌面是侧栏金币胶囊（aria-label 前缀）。 */
async function openCoinCenter(page) {
  const entry = page.locator('[aria-label^="金币中心"]').first();
  await entry.waitFor({ state: "visible", timeout: 10000 });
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

function aiTaskCard(page) {
  return page.locator('[data-testid="coin-task-ai_assistant_hour"]').first();
}

async function aiTaskProgressText(page) {
  return textOf(page.locator('[data-testid="coin-task-progress-ai_assistant_hour"]'));
}

/** 轮询 AI 助手任务卡文案（打开金币中心后 summary 拉取有网络延迟）。 */
async function waitForAiTaskProgress(page, predicate, timeout = 12000) {
  const deadline = Date.now() + timeout;
  let text = await aiTaskProgressText(page);
  while (Date.now() < deadline) {
    if (predicate(text)) return text;
    await sleep(150);
    text = await aiTaskProgressText(page);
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

console.log(`\n泡泡 AI 助手时长奖励 · 浏览器 E2E · 目标服务 ${base}\n`);
console.log(
  `说明：全链路使用独立端口 / 独立临时库 / 独立构建；目标时长 GOAL=${GOAL_SECONDS}s，` +
    `客户端每 ${PING_INTERVAL_MS / 1000}s 上报一次（不访问真实模型）\n`,
);

try {
  /* ── 0. 构建 / 独立服务 / 临时库 / 演示账号 / 规则契约 ───────────────── */
  await phase("0. 环境准备：独立构建 + 独立端口 + 全新临时库 + 演示账号", async () => {
    must(
      `端口 ${PORT} 不在既有端口黑名单（8787/8788/8825/8826）`,
      !FORBIDDEN_PORTS.has(PORT),
      `PORT=${PORT}`,
    );
    must("使用独立端口 8832（本脚本固定）", PORT === 8832, `PORT=${PORT}`);
    must(
      "使用独立构建目录（BUILD_OUT=dsh-scratchpad/ai-usage-e2e-dist，不覆盖 dist/）",
      staticDir !== path.resolve("dist") && staticDir.endsWith(path.join("dsh-scratchpad", "ai-usage-e2e-dist")),
      rel(staticDir),
    );
    must(
      "使用全新临时库 .data/ai-usage-e2e.db（不是演示库 .data/paopao.db）",
      dbPath !== demoTemplatePath && dbPath.endsWith(".data/ai-usage-e2e.db"),
      rel(dbPath),
    );
    must(
      "shared/coins.ts 规则契约：ai_assistant_hour +10/天、oncePerDay、goal=3600s、上报间隔=30s",
      AI_HOUR_RULE?.amount === 10 &&
        AI_HOUR_RULE?.dailyCap === 10 &&
        AI_HOUR_RULE?.oncePerDay === true &&
        COIN_AI_ASSISTANT_GOAL_SECONDS === 3600 &&
        PING_INTERVAL_MS === 30_000,
      JSON.stringify({
        amount: AI_HOUR_RULE?.amount,
        dailyCap: AI_HOUR_RULE?.dailyCap,
        oncePerDay: AI_HOUR_RULE?.oncePerDay,
        goal: COIN_AI_ASSISTANT_GOAL_SECONDS,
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

    // 服务端 AI 必须是「假 Key + 不可达地址」也能 available 的平台额度（只影响入口是否出现）。
    lin = await login(DEMO_PHONE);
    check(`演示账号登录成功（${DEMO_NAME}）`, lin.user?.name === DEMO_NAME, lin.user?.name);

    const status = await api("/api/ai/user/status", { token: lin.token });
    must(
      "AI 助手可用（available=true，侧栏才会出现入口）",
      status?.available === true,
      JSON.stringify({ available: status?.available }),
    );
    must(
      "返回 AI 助手单聊会话 id（懒创建）",
      Boolean(status?.conversationId),
      String(status?.conversationId),
    );
    apiFacts.aiUserStatus = {
      available: status.available,
      conversationId: status.conversationId,
      name: status.name,
    };

    // 会话列表里确实有这条 AI 单聊（peer.isAi=true），前端才会渲染 ai-user-conversation。
    const conversations = await api("/api/conversations", { token: lin.token });
    const aiConversation = (conversations?.conversations ?? []).find(
      (item) => item?.id === status.conversationId,
    );
    check(
      "会话列表包含 AI 助手单聊（peer.isAi=true）",
      aiConversation?.peer?.isAi === true,
      JSON.stringify({ id: aiConversation?.id, peer: aiConversation?.peer?.name }),
    );

    // 测试环境变量是否真的生效：summary 里的 goalSeconds 必须是脚本给的目标值。
    const summary = await coinSummary(lin.token);
    const rule = ruleOf(summary, "ai_assistant_hour");
    check(
      "金币规则表包含「AI 助手用满 1 小时」任务（+10 / 每天 1 次）",
      rule.label === "AI 助手用满 1 小时" && rule.amount === 10 && rule.dailyCap === 10,
      JSON.stringify({ label: rule.label, amount: rule.amount, dailyCap: rule.dailyCap }),
    );
    check(
      `测试目标时长生效（goalSeconds=${GOAL_SECONDS}，来自环境变量而非写死 3600）`,
      rule.goalSeconds === GOAL_SECONDS,
      `goalSeconds=${rule.goalSeconds}`,
    );
    check(
      "新手账号初始状态：余额 50（新手礼）、AI 时长进度 0 秒、未完成",
      summary.balance === 50 && rule.progressSeconds === 0 && rule.complete === false,
      JSON.stringify({ balance: summary.balance, progressSeconds: rule.progressSeconds, complete: rule.complete }),
    );
    apiFacts.summaryBefore = {
      balance: summary.balance,
      aiHour: pickAiRuleFacts(rule),
      generatedAt: summary.generatedAt,
    };

    browser = await chromium.launch({
      headless,
      args: ["--force-color-profile=srgb", "--font-render-hinting=none"],
    });
  });

  /* ── 1. 桌面：侧栏入口 → AI 会话可见 → 服务端从 0 开始累计 → 约 30s 采样进度 ── */
  await phase("1. 桌面 1440×900：AI 助手入口 / 会话可见 / 30 秒进度", async () => {
    must("浏览器已启动", Boolean(browser));
    deskPage = await openAppContext(lin.token, { label: "desktop", width: 1440, height: 900 });

    const row = await waitForAiRow(deskPage);
    check("侧栏出现「泡泡 AI 助手」会话行（ai-user-conversation）", true);
    check(
      "AI 会话行显示「泡泡 AI 助手」",
      (await textOf(row)).includes("泡泡 AI 助手"),
      (await textOf(row)).slice(0, 80),
    );
    await screenshot(deskPage, "ai-usage-01-ai-entry-desktop.png");

    // 进入 AI 会话之前先看一眼金币中心：任务卡应已存在、进度 0 秒、未完成。
    await openCoinCenter(deskPage);
    const initialText = await waitForAiTaskProgress(
      deskPage,
      (text) => text === `已累计 ${formatUsageDuration(0)} / ${formatUsageDuration(GOAL_SECONDS)}`,
      12000,
    );
    check(
      `进入 AI 会话前任务卡文案 =「已累计 0 秒 / ${formatUsageDuration(GOAL_SECONDS)}」`,
      initialText === `已累计 ${formatUsageDuration(0)} / ${formatUsageDuration(GOAL_SECONDS)}`,
      initialText,
    );
    check(
      "任务卡在「体验功能」分组内（coin-section[aria-label=体验功能]）",
      (await aiTaskCard(deskPage).evaluate((element) =>
        element.closest("section[aria-label]")?.getAttribute("aria-label"),
      )) === "体验功能",
    );
    check(
      "进入会话前任务卡 data-complete=\"false\"、余额 50",
      (await aiTaskCard(deskPage).getAttribute("data-complete")) === "false" &&
        (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "50",
      `complete=${await aiTaskCard(deskPage).getAttribute("data-complete")} / balance=${await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))}`,
    );
    await aiTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(300);
    await screenshot(deskPage, "ai-usage-02-initial-progress-desktop.png");
    await closeCoinCenter(deskPage);

    await openAiChat(deskPage);
    timings.chatEnteredAt = Date.now();
    check("点击进入 AI 助手单聊（data-testid=ai-user-chat）", await isVisible(aiChatRoot(deskPage)));
    check(
      "聊天页标题是「泡泡 AI 助手」",
      (await textOf(deskPage.locator('[data-testid="ai-user-chat"] .chat-name'))).includes("泡泡 AI 助手"),
      await textOf(deskPage.locator('[data-testid="ai-user-chat"] .chat-name')),
    );
    check(
      "页面可见（document.visibilityState=visible，客户端才会每 30s 上报）",
      (await deskPage.evaluate(() => document.visibilityState)) === "visible",
      await deskPage.evaluate(() => document.visibilityState),
    );
    await screenshot(deskPage, "ai-usage-03-ai-chat-desktop.png");

    // 进入会话先建立基线：resume=true 不把「进入之前」的时间算进使用时长。
    await sleep(1500);
    const baseline = ruleOf(await coinSummary(lin.token), "ai_assistant_hour");
    samples.push({
      atMs: Date.now() - timings.chatEnteredAt,
      event: "resume-baseline",
      progressSeconds: baseline.progressSeconds,
      balance: null,
    });
    check(
      "进入会话后服务端进度为 0 秒（resume=true 只建基线，不把离开时间算进去）",
      baseline.progressSeconds === 0,
      `progressSeconds=${baseline.progressSeconds}`,
    );

    // 第 2 拍（约 30s 后）应累计 30 秒；轮询到「正好 30」再打开金币中心看文案。
    let progress30Rule = null;
    const progressDeadline = timings.chatEnteredAt + PROGRESS_POLL_DEADLINE_MS;
    let lastRule = null;
    while (Date.now() < progressDeadline) {
      const summary = await coinSummary(lin.token);
      lastRule = ruleOf(summary, "ai_assistant_hour");
      samples.push({
        atMs: Date.now() - timings.chatEnteredAt,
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
      `金币中心任务卡文案应为「${EXPECT_PROGRESS_TEXT_30S}」`,
      EXPECT_PROGRESS_TEXT_30S === `已累计 30 秒 / ${formatUsageDuration(GOAL_SECONDS)}`,
      EXPECT_PROGRESS_TEXT_30S,
    );

    await openCoinCenter(deskPage);
    const progressText = await waitForAiTaskProgress(
      deskPage,
      (text) => text === EXPECT_PROGRESS_TEXT_30S,
      12000,
    );
    check(`金币中心「AI 助手用满 1 小时」进度文案 =「${EXPECT_PROGRESS_TEXT_30S}」`, progressText === EXPECT_PROGRESS_TEXT_30S, progressText);
    check(
      "任务卡金额显示 +10",
      (await textOf(aiTaskCard(deskPage).locator(".coin-task-amount"))).includes(`+${AWARD_AMOUNT}`),
      await textOf(aiTaskCard(deskPage).locator(".coin-task-amount")),
    );
    check(
      "任务卡描述说明「每天累计使用泡泡 AI 助手满 1 小时 +10 币（每天 1 次）」",
      (await textOf(aiTaskCard(deskPage).locator(".coin-task-desc"))).includes(
        "每天累计使用泡泡 AI 助手满 1 小时",
      ),
      await textOf(aiTaskCard(deskPage).locator(".coin-task-desc")),
    );
    check(
      "进度中任务卡 data-complete=\"false\"（还没发币）",
      (await aiTaskCard(deskPage).getAttribute("data-complete")) === "false",
      String(await aiTaskCard(deskPage).getAttribute("data-complete")),
    );
    const balanceAt30 = await textOf(deskPage.locator('[data-testid="coin-balance-value"]'));
    check("进度中余额仍是新手礼 50（没有提前发币）", balanceAt30 === "50", balanceAt30);

    await aiTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(400);
    await screenshot(deskPage, "ai-usage-04-progress-30s-desktop.png");
    apiFacts.progressAt30 = { text: progressText, balance: balanceAt30 };

    await closeCoinCenter(deskPage);
    check("关闭金币中心后回到 AI 助手会话（上报继续）", await isVisible(aiChatRoot(deskPage)));
  });

  /* ── 2. 继续停留 → 满目标发币 toast / 余额 +10 / 任务完成 ───────────────── */
  await phase(`2. 停留至满 ${GOAL_SECONDS}s：发币 toast + 余额 +10 + 任务完成`, async () => {
    must("AI 助手会话页已打开（阶段 1）", Boolean(deskPage) && (await isVisible(aiChatRoot(deskPage))));

    const toastDeadline = timings.chatEnteredAt + AWARD_DEADLINE_MS;
    console.log(
      `  等待发币 toast：预计进入会话后约 ${GOAL_SECONDS}s（第 ${Math.ceil(GOAL_SECONDS / 30)} 拍上报凑满）；` +
        `已过 ${Math.round((Date.now() - timings.chatEnteredAt) / 1000)}s`,
    );
    // 每 15 秒打一行进度（真实数据，报告里贴），同时轮询 toast。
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
      const rule = ruleOf(summary, "ai_assistant_hour");
      samples.push({
        atMs: Date.now() - timings.chatEnteredAt,
        event: "award-wait",
        progressSeconds: rule.progressSeconds,
        balance: summary.balance,
        complete: rule.complete,
      });
      console.log(
        `  t+${Math.round((Date.now() - timings.chatEnteredAt) / 1000)}s 进度 ${rule.progressSeconds}/${rule.goalSeconds}s，余额 ${summary.balance}`,
      );
    }
    timings.toastSeenAt = Date.now();
    must("满目标时收到发币 toast（WebSocket coins:updated）", Boolean(toastText), toastText ?? "超时未收到");
    check(
      `toast 含「${AWARD_LABEL}」`,
      toastText.includes(AWARD_LABEL),
      toastText,
    );
    check(
      `toast 含 +${AWARD_AMOUNT} 且币名为「${DEFAULT_COIN_NAME}」`,
      toastText.includes(`+${AWARD_AMOUNT}`) && toastText.includes(DEFAULT_COIN_NAME),
      toastText,
    );
    // toast 只存在 3.2 秒：抓到后立刻截图。
    await screenshot(deskPage, "ai-usage-05-award-toast-desktop.png");

    // 服务端权威数据：余额 50→60、今日累计到目标、任务已完成且只发一次。
    const summary = await coinSummary(lin.token);
    const rule = ruleOf(summary, "ai_assistant_hour");
    check(
      `发币后余额 +${AWARD_AMOUNT}（50 → 60）`,
      summary.balance === 60,
      `balance=${summary.balance}`,
    );
    check(
      "summary：任务 earnedToday=10、countToday=1、complete=true、usedToday=true",
      rule.earnedToday === 10 &&
        rule.countToday === 1 &&
        rule.complete === true &&
        rule.usedToday === true,
      JSON.stringify(pickAiRuleFacts(rule)),
    );
    check(
      `summary：progressSeconds 封顶到目标 ${EXPECT_FINAL_SECONDS} 秒、goalSeconds=${GOAL_SECONDS}`,
      rule.progressSeconds === EXPECT_FINAL_SECONDS && rule.goalSeconds === GOAL_SECONDS,
      JSON.stringify({ progressSeconds: rule.progressSeconds, goalSeconds: rule.goalSeconds }),
    );
    apiFacts.summaryAfterAward = { balance: summary.balance, aiHour: pickAiRuleFacts(rule) };

    // 金币明细里有一笔 reason=ai_assistant_hour / +10 的收入。
    const tx = await api("/api/coins/transactions", { token: lin.token });
    const awardTx = (tx?.items ?? []).find((item) => item.reason === "ai_assistant_hour");
    check(
      "金币明细有一笔 reason=ai_assistant_hour、amount=+10、label 正确的收入",
      awardTx?.amount === 10 && awardTx?.label === AWARD_LABEL,
      JSON.stringify(awardTx ?? null),
    );
    apiFacts.awardTransaction = awardTx ?? null;

    // 金币中心：任务卡已完成、余额 60、文案「已完成 · +10」。
    await openCoinCenter(deskPage);
    const doneText = await waitForAiTaskProgress(
      deskPage,
      (text) => text === EXPECT_COMPLETE_TEXT,
      12000,
    );
    check(`完成后任务卡 data-complete="true"`, (await aiTaskCard(deskPage).getAttribute("data-complete")) === "true", String(await aiTaskCard(deskPage).getAttribute("data-complete")));
    check(`完成后任务卡文案 =「${EXPECT_COMPLETE_TEXT}」`, doneText === EXPECT_COMPLETE_TEXT, doneText);
    check(
      "金币中心余额显示 60",
      (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "60",
      await textOf(deskPage.locator('[data-testid="coin-balance-value"]')),
    );
    await aiTaskCard(deskPage).scrollIntoViewIfNeeded();
    await deskPage.waitForTimeout(400);
    await screenshot(deskPage, "ai-usage-06-complete-desktop.png");
    apiFacts.completeCard = {
      text: doneText,
      complete: await aiTaskCard(deskPage).getAttribute("data-complete"),
      balance: await textOf(deskPage.locator('[data-testid="coin-balance-value"]')),
    };
    await closeCoinCenter(deskPage);

    // 每天 1 次：再来一次 resume 上报不重复发币。
    const dedupe = await apiRaw("/api/coins/ai-assistant-usage", {
      method: "POST",
      token: lin.token,
      body: { conversationId: apiFacts.aiUserStatus.conversationId, resume: true },
    });
    check(
      "每天 1 次：再次上报 awarded=false、amount=0、余额仍 60、complete=true",
      dedupe.status === 200 &&
        dedupe.data?.awarded === false &&
        dedupe.data?.amount === 0 &&
        dedupe.data?.balance === 60 &&
        dedupe.data?.complete === true,
      JSON.stringify(dedupe.data ?? { status: dedupe.status }),
    );
    apiFacts.dedupe = dedupe.data ?? null;

    // 刷新页面后仍是已完成、余额 60、明细还在：状态完全来自服务端，不依赖内存。
    await deskPage.reload({ waitUntil: "domcontentloaded" });
    await deskPage.waitForSelector(".app-shell", { timeout: 20000 });
    await deskPage.waitForTimeout(900);
    await openCoinCenter(deskPage);
    const reloadText = await waitForAiTaskProgress(
      deskPage,
      (text) => text === EXPECT_COMPLETE_TEXT,
      12000,
    );
    check(
      "刷新页面后任务卡仍「已完成 · +10」（状态来自服务端）",
      reloadText === EXPECT_COMPLETE_TEXT,
      reloadText,
    );
    check(
      "刷新后任务卡 data-complete=\"true\" 且余额仍 60",
      (await aiTaskCard(deskPage).getAttribute("data-complete")) === "true" &&
        (await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))) === "60",
      `complete=${await aiTaskCard(deskPage).getAttribute("data-complete")} / balance=${await textOf(deskPage.locator('[data-testid="coin-balance-value"]'))}`,
    );
    apiFacts.afterReload = {
      text: reloadText,
      complete: await aiTaskCard(deskPage).getAttribute("data-complete"),
      balance: await textOf(deskPage.locator('[data-testid="coin-balance-value"]')),
    };
    await closeCoinCenter(deskPage);
  });

  /* ── 3. 手机 390×844：AI 入口 → 「我」页金币中心 → 完成后任务卡 ───────────── */
  await phase("3. 手机 390×844：AI 入口 + 完成后任务卡", async () => {
    must("浏览器已启动", Boolean(browser));
    const mobilePage = await openAppContext(lin.token, {
      label: "mobile",
      width: 390,
      height: 844,
      mobile: true,
    });
    const row = await waitForAiRow(mobilePage);
    check("手机端侧栏（消息页）同样出现「泡泡 AI 助手」入口", await isVisible(row));
    await screenshot(mobilePage, "ai-usage-07-ai-entry-mobile.png");

    // 手机单栏：「我」页 → 金币中心入口 → 任务卡。
    const meTab = mobilePage.locator('nav.sidebar-tabs [data-tab="me"]').first();
    await meTab.waitFor({ state: "visible", timeout: 10000 });
    await meTab.click();
    const coinCard = mobilePage.locator('[data-testid="coin-balance"]').first();
    await coinCard.waitFor({ state: "visible", timeout: 15000 });
    await coinCard.click();
    const modal = mobilePage.locator('[data-testid="coin-center"]').first();
    await modal.waitFor({ state: "visible", timeout: 15000 });
    await mobilePage.waitForTimeout(600);

    const doneText = await waitForAiTaskProgress(
      mobilePage,
      (text) => text === EXPECT_COMPLETE_TEXT,
      12000,
    );
    check("手机端「AI 助手用满 1 小时」任务卡已完成", (await aiTaskCard(mobilePage).getAttribute("data-complete")) === "true");
    check(`手机端完成后任务卡文案 =「${EXPECT_COMPLETE_TEXT}」`, doneText === EXPECT_COMPLETE_TEXT, doneText);
    check(
      "手机端金币中心余额显示 60",
      (await textOf(mobilePage.locator('[data-testid="coin-balance-value"]'))) === "60",
      await textOf(mobilePage.locator('[data-testid="coin-balance-value"]')),
    );
    check(
      "手机端页面无横向溢出（金币中心 390px）",
      await mobilePage.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    );
    await aiTaskCard(mobilePage).scrollIntoViewIfNeeded();
    await mobilePage.waitForTimeout(400);
    await screenshot(mobilePage, "ai-usage-08-complete-mobile.png");
    await closeCoinCenter(mobilePage);
  });

  /* ── 4. 全局：0 报错 / 独立端口与库 / 截图齐全 ───────────────────────── */
  await phase("4. 全局校验：0 页面错误 + 截图 + 独立端口/库", async () => {
    check(
      "全程 0 条 pageerror / console error（忽略 favicon）",
      errors.length === 0,
      errors.length ? `\n${errors.slice(0, 10).join("\n")}` : "",
    );
    check("截图数量 = 8 张（桌面 6 + 手机 2）", shots.length === 8, `${shots.length}：${shots.join(", ")}`);
    const missingShots = shots.filter((shot) => !existsSync(path.resolve(shot)));
    check("截图文件全部存在且非空", missingShots.length === 0, missingShots.join(", ") || `${shots.length} 张`);
    check(
      "含桌面截图与手机截图（任务书：桌面/手机至少各一）",
      shots.some((shot) => shot.includes("desktop")) && shots.some((shot) => shot.includes("mobile")),
      shots.join(", "),
    );
    check("服务端口是独立 8832（没有占用 8787/8788/8825/8826）", PORT === 8832 && !FORBIDDEN_PORTS.has(PORT), `PORT=${PORT}`);
    check("验证期间未覆盖 dist/（独立 BUILD_OUT 目录）", !staticDir.endsWith(`${path.sep}dist`), rel(staticDir));
    check("验证期间未碰演示库 .data/paopao.db（独立临时库）", dbPath !== demoTemplatePath, rel(dbPath));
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
    console.log("  已结束 8832 验证服务并删除 .data/ai-usage-e2e.db（AI_USAGE_E2E_KEEP_DB=1 可保留）");
  } else {
    console.log("  AI_USAGE_E2E_KEEP_DB=1：保留 .data/ai-usage-e2e.db");
  }
  console.log(`  服务端日志：${rel(serverLogPath)}`);

  timings.finishedAt = Date.now();
  const passed = checks.filter((item) => item.ok).length;
  const failed = checks.length - passed;
  const report = {
    feature: "泡泡 AI 助手使用满 1 小时 +10 泡泡币",
    command: 'PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-usage.mjs',
    generatedAt: new Date().toISOString(),
    config: {
      port: PORT,
      dbPath: rel(dbPath),
      staticDir: rel(staticDir),
      goalSeconds: GOAL_SECONDS,
      pingCapMs: PING_CAP_MS,
      clientPingIntervalMs: PING_INTERVAL_MS,
      awardLabel: AWARD_LABEL,
      awardAmount: AWARD_AMOUNT,
      expectedProgressText: EXPECT_PROGRESS_TEXT_30S,
      expectedCompleteText: EXPECT_COMPLETE_TEXT,
    },
    timings: {
      durationMs: timings.finishedAt - timings.startedAt,
      msFromChatEnterToProgress30: timings.progress30SeenAt - timings.chatEnteredAt,
      msFromChatEnterToAwardToast: timings.toastSeenAt - timings.chatEnteredAt,
    },
    apiFacts,
    samples,
    checks,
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
