/**
 * 好友互赠礼物 + 亲密度 · 独立端到端验收
 *
 * 契约：dsh-scratchpad/gift-intimacy-contract.md
 *   §5 冻结 data-testid / §6.2 E2E 10 条 / §6.3 回归
 * 规则唯一来源：shared/gifts.ts（礼物目录 / 等级阈值 / 每日上限 / 纯函数）
 *   —— 脚本里的期望值（价格 / 亲密度 / 等级名 / 每日上限）全部从 shared 计算，不另抄一份。
 *
 * 覆盖（契约 §6.2 逐条）：
 *  1. 林一(13800000001) UI 登录 → 和苏晚(13800000002) 单聊 → 徽章 Lv.1 初识 total=0
 *     → chat-gift-button 打开礼物弹窗且苏晚已预选；
 *  2. 选玫瑰(50/10) + 祝福语「今天也想你」→ 送出 → toast 成功 / 礼物消息卡(data-gift-id=rose)
 *     / 余额 −50 / gift-history 出现该记录 / 徽章 total=10；
 *  3. 再送一朵玫瑰 → total=20 → 徽章 Lv.2 熟络；弹窗进度条 +「今天还能增加 280」；
 *  4. 夹具把「今日已增加」置为 220 后，泡泡城堡(520/104) 超当日剩余 80 → 按钮禁用 / 内联报错、
 *     不发请求、余额不变（真实送满 300 需要 30 件礼物，会污染后面的礼物历史 / 金币明细断言）；
 *  5. 第二个浏览器 context 登录苏晚：礼物卡片 data-own=false、徽章 total=20 Lv.2、
 *     gift-history 全 received、苏晚余额不受影响；
 *  6. 林一金币中心明细出现「送出礼物 −50」（coin-tx-item）；
 *  7. API 边界：非好友 400 / 给自己 400 / 给 AI 助手 400 / 无好友 summary 空列表；
 *  8. 390×844 手机：礼物弹窗单栏、不横向溢出、gift-send 触控高度 ≥36px；深色可读截图；
 *  9. 截图 shots/gift-intimacy/（01-chat-badge … 07-mobile-dark）；
 * 10. 全程 0 pageerror / 0 非预期 console.error；脚本自清理端口 / DB / 进程。
 *
 * 自带独立服务生命周期（不碰 8788 / 18935 / 18943 / 18946 等已有端口）：
 *  - 端口默认 18947，先结束自己端口上的旧进程；
 *  - 独立构建目录 .cache/gift-intimacy-verify（缺 index.html 时自动构建；GI_REBUILD=1 强制重建）；
 *  - 全新 DB .data/gift-intimacy-e2e.db，spawn `node server/src/index.ts`；
 *  - 跑完关闭浏览器 / 服务；成功时删除自己的 DB（失败保留现场便于排查）。
 *
 * Usage（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-gift-intimacy.mjs
 *
 * 可选 env：
 *   GI_PORT / BASE_URL / GI_EXTERNAL_SERVER=1（接已有服务，不 spawn）/ GI_STATIC_DIR /
 *   GI_DB_PATH / GI_LOG_DIR / GI_REBUILD=1 / GI_SKIP_BUILD=1 / GI_KEEP_DB=1
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/* ══════════════════════════ 运行时准备 ══════════════════════════ */

const rootDir = process.cwd();
if (!existsSync(path.join(rootDir, "scripts", "build.mjs"))) {
  throw new Error(`请在仓库根目录运行本脚本（当前 ${rootDir}）`);
}
// playwright 浏览器：允许不设置 PLAYWRIGHT_BROWSERS_PATH，自动回落到仓库内的 .playwright-browsers。
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const localBrowsers = path.join(rootDir, ".playwright-browsers");
  if (existsSync(localBrowsers)) process.env.PLAYWRIGHT_BROWSERS_PATH = localBrowsers;
}
// 动态 import：PLAYWRIGHT_BROWSERS_PATH 必须先设置好，再加载 playwright。
const { chromium } = await import("playwright");
const {
  GIFT_CATALOG,
  giftById,
  giftDayKey,
  giftPairKey,
  intimacyStatus,
  GIFT_DAILY_CAP,
  GIFT_NOTE_MAX,
} = await import("../shared/gifts.ts");

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.GI_PORT ?? 18947);
const externalServer = process.env.GI_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const staticDir = path.resolve(process.env.GI_STATIC_DIR ?? ".cache/gift-intimacy-verify");
const dbPath = path.resolve(process.env.GI_DB_PATH ?? ".data/gift-intimacy-e2e.db");
const logDir = path.resolve(process.env.GI_LOG_DIR ?? ".cache/gift-intimacy-verify-logs");
const serverLogPath = path.join(logDir, "e2e-gift-intimacy-server.log");
const summaryPath = path.join(logDir, "e2e-summary.json");
const shotsRelDir = path.join("shots", "gift-intimacy");
const shotsDir = path.resolve(shotsRelDir);

const PAGE_TIMEOUT = 30_000;
const ACTION_TIMEOUT = 20_000;

/* 契约 §6.2 指定的演示 / 种子账号（seedIfEmpty + seedAdminIfMissing 保证存在）。 */
const LIN = { id: "u_lin", phone: "13800000001", name: "林一" };
const SU = { id: "u_su", phone: "13800000002", name: "苏晚" };
const CHEN = { id: "u_chen", phone: "13800000003", name: "陈默" };
const ADMIN = { id: "u_admin", phone: "13800000004", name: "泡泡审核" };
const AI_ASSISTANT_USER_ID = "u_ai_assistant";
const DEMO_CODE = "123456";

/* 契约 §6.2：审核员给林一充 3000 泡泡币（不扣审核员余额）。 */
const RECHARGE_AMOUNT = 3000;
const RECHARGE_NOTE = "礼物验收充值";

/* 契约 §6.2 主链路的礼物与祝福语。 */
const ROSE = giftById("rose");
const CASTLE = giftById("castle");
const GIFT_NOTE_TEXT = "今天也想你";
/* §4 今日上限夹具：把今日已增加写成 GIFT_DAILY_CAP - 80，让城堡（+104）放不下。 */
const CAP_TEST_REMAINING = 80;

/* 契约 §3.3 校验顺序里的冻结错误文案（测试按此断言状态码 / 文案）。 */
const ERROR_COPY = Object.freeze({
  notFriend: "只能给好友送礼物",
  selfGift: "不能给自己送礼物",
  aiGift: "不能给 AI 助手送礼物",
  friendDetail: "只能查看好友的亲密度",
});

/* 契约 §5 冻结的 data-testid（勿改名）。
 * Lead 2026-11-12 补充冻结取值格式（gift-client 源码已核对）：
 *  - gift-friend-item / gift-item 的 data-selected：字符串 "true" / "false"；
 *  - gift-history-item 的 data-direction："sent" / "received"；
 *  - gift-message 的 data-own："true" / "false"；
 *  - chat-intimacy-badge 的 data-level / data-total：十进制数字字符串；
 *  - gift-intimacy-progress：aria-valuenow 为 0–100 整数（当前等级内进度百分比）；
 *  - gift-send 禁用用原生 disabled；gift-item 有 data-gift-id / data-price；
 *  - gift-friend-item 有 data-user-id。 */
const SEL = Object.freeze({
  /* 礼物弹窗 */
  giftBox: '[data-testid="gift-box"]',
  giftBoxClose: '[data-testid="gift-box-close"]',
  friendList: '[data-testid="gift-friend-list"]',
  friendItem: '[data-testid="gift-friend-item"]',
  grid: '[data-testid="gift-grid"]',
  giftItem: '[data-testid="gift-item"]',
  note: '[data-testid="gift-note"]',
  noteCount: '[data-testid="gift-note-count"]',
  balance: '[data-testid="gift-balance"]',
  send: '[data-testid="gift-send"]',
  sendError: '[data-testid="gift-send-error"]',
  total: '[data-testid="gift-intimacy-total"]',
  level: '[data-testid="gift-intimacy-level"]',
  progress: '[data-testid="gift-intimacy-progress"]',
  remaining: '[data-testid="gift-today-remaining"]',
  history: '[data-testid="gift-history"]',
  historyItem: '[data-testid="gift-history-item"]',
  historyEmpty: '[data-testid="gift-history-empty"]',
  empty: '[data-testid="gift-empty"]',
  /* 聊天页 */
  chatBadge: '[data-testid="chat-intimacy-badge"]',
  chatGiftButton: '[data-testid="chat-gift-button"]',
  giftMessage: '[data-testid="gift-message"]',
  chat: '[data-testid="chat"]',
  /* 金币中心（既有 testid） */
  coinCapsule: '[data-testid="coin-balance"]',
  coinCenter: '[data-testid="coin-center"]',
  coinCenterClose: '[data-testid="coin-center-close"]',
  coinBalanceValue: '[data-testid="coin-balance-value"]',
  coinTxItem: '[data-testid="coin-tx-item"]',
});

/* 期望的等级展示，从 shared 纯函数算，不写死。 */
const STATUS_0 = intimacyStatus(0);
const STATUS_10 = intimacyStatus(ROSE.intimacy);
const STATUS_20 = intimacyStatus(ROSE.intimacy * 2);

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const failures = [];
const warnings = [];
const notes = [];
const pageErrors = [];
const shots = [];

function check(condition, name, detail) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
    return true;
  }
  const message = detail ? `${name}（${detail}）` : name;
  failures.push(message);
  console.log(`  ✘ ${message}`);
  return false;
}

/** 关键前置：不满足就抛错，由 section() 捕获后跳过本组后续断言（避免级联噪音）。 */
function must(condition, name, detail) {
  if (!condition) throw new Error(detail ? `${name}（${detail}）` : name);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function note(text) {
  notes.push(text);
  console.log(`  · ${text}`);
}

function warn(text) {
  warnings.push(text);
  console.log(`  ⚠ ${text}`);
}

async function section(title, fn) {
  console.log(`\n── ${title} ──`);
  try {
    await fn();
  } catch (error) {
    const message = `${title} 执行异常：${error instanceof Error ? error.message : String(error)}`;
    failures.push(message);
    console.log(`  ✘ ${message}`);
    if (error instanceof Error && error.stack) {
      console.log(error.stack.split("\n").slice(0, 4).join("\n"));
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** 进度 / 计数文字比较时忽略空白差异（例如 "5 / 30" → "5/30"）。 */
function compact(value) {
  return String(value ?? "").replace(/\s+/g, "");
}

function firstNumber(text) {
  const match = /(\d[\d,]*)/.exec(String(text ?? ""));
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/** 和客户端一致的千分位格式化（金币中心 / 礼物面板余额文案）。 */
const coinNumberFormat = new Intl.NumberFormat("zh-CN");
function formatCoin(value) {
  return coinNumberFormat.format(Math.round(Number(value) || 0));
}

/** favicon / 被动取消的请求不算功能报错。 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  if (/net::ERR_ABORTED/i.test(text)) return true;
  return false;
}

await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });
await mkdir(path.dirname(dbPath), { recursive: true });

/* ══════════════════════════ 独立服务生命周期 ══════════════════════════ */

async function isServerUp(origin) {
  try {
    const response = await fetch(`${origin}/api/version`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

function listPortPids() {
  try {
    const output = execFileSync("lsof", ["-ti", `tcp:${PORT}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output.trim().split(/\s+/).filter(Boolean);
  } catch {
    return [];
  }
}

async function endExistingServerOnPort() {
  const initialPids = listPortPids();
  if (initialPids.length === 0 && !(await isServerUp(base))) return true;
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp(base))) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 已有服务（上轮残留 pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      /* 已经退出 */
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
    await sleep(200);
  }
  const remainingPids = listPortPids();
  if (remainingPids.length > 0) {
    console.log(`  SIGTERM 后仍占用，强制结束 pid=${remainingPids.join(",")}`);
    for (const pid of remainingPids) {
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {
        /* 已经退出 */
      }
    }
  }
  for (let tick = 0; tick < 30; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
    await sleep(200);
  }
  return false;
}

/** 独立构建目录缺 index.html 时自动构建；GI_REBUILD=1 强制重建。 */
function ensureBuild() {
  const indexHtml = path.join(staticDir, "index.html");
  const relativeOut = path.relative(rootDir, staticDir);
  if (process.env.GI_SKIP_BUILD === "1") {
    if (!existsSync(indexHtml)) throw new Error(`GI_SKIP_BUILD=1 但构建产物不存在：${relativeOut}/index.html`);
    console.log(`  跳过构建，复用 ${relativeOut}/index.html（GI_SKIP_BUILD=1）`);
    return;
  }
  if (existsSync(indexHtml) && process.env.GI_REBUILD !== "1") {
    console.log(`  复用已有构建产物：${relativeOut}/（GI_REBUILD=1 可强制重建）`);
    return;
  }
  console.log(`  构建前端 → BUILD_OUT=${relativeOut}（首次构建 / GI_REBUILD=1）`);
  const startedAt = Date.now();
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: rootDir,
    env: { ...process.env, BUILD_OUT: relativeOut },
    stdio: "inherit",
  });
  if (!existsSync(indexHtml)) throw new Error(`构建结束但缺少 ${relativeOut}/index.html`);
  console.log(`  构建完成（${((Date.now() - startedAt) / 1000).toFixed(1)}s）`);
}

async function startOwnServer() {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动验证服务（先手动结束占用进程）`);
  }
  if (externalServer) {
    if (!(await isServerUp(base))) throw new Error(`GI_EXTERNAL_SERVER=1 但 ${base} 不可用`);
    console.log(`  使用已有服务 ${base}（GI_EXTERNAL_SERVER=1，不 spawn）`);
    return null;
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(
      `构建产物不存在：${path.join(path.relative(rootDir, staticDir), "index.html")}；` +
        `请先执行 BUILD_OUT=${path.relative(rootDir, staticDir)} node scripts/build.mjs`,
    );
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  console.log(
    `  启动独立验证服务：PORT=${PORT} DB=${path.relative(rootDir, dbPath)} ` +
      `STATIC=${path.relative(rootDir, staticDir)}`,
  );
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: rootDir,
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
  while (Date.now() - startedAt < 30_000) {
    if (child.exitCode !== null) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      throw new Error(`验证服务提前退出（code=${child.exitCode}）：\n${log.text.slice(-3000)}`);
    }
    if (await isServerUp(base)) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      return { child, log };
    }
    await sleep(200);
  }
  await writeFile(serverLogPath, log.text).catch(() => undefined);
  throw new Error(`验证服务启动超时：\n${log.text.slice(-3000)}`);
}

async function stopOwnServer(server) {
  if (server && server.child.exitCode === null) {
    try {
      server.child.kill("SIGTERM");
      const exited = await Promise.race([
        once(server.child, "exit").then(() => true),
        sleep(8000).then(() => false),
      ]);
      if (!exited && server.child.exitCode === null) server.child.kill("SIGKILL");
    } catch {
      /* 清理失败不影响结论 */
    }
    await writeFile(serverLogPath, server.log.text).catch(() => undefined);
  }
  // 确认自己端口已经释放（外部服务模式不清理）。
  if (!externalServer) {
    for (let tick = 0; tick < 30 && listPortPids().length > 0; tick += 1) await sleep(200);
  }
}

/** 成功时清掉自己的 DB（失败保留现场，便于看服务端日志 / 库）。 */
async function cleanupDatabase() {
  if (externalServer) return;
  if (process.env.GI_KEEP_DB === "1") {
    note(`GI_KEEP_DB=1：保留 DB ${path.relative(rootDir, dbPath)}`);
    return;
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
  }
}

/**
 * 今日上限夹具：只改「林一↔苏晚」今天已增加的礼物亲密度（gift_intimacy_daily.gained），
 * 不动累计值 / 礼物历史 / 金币流水；调用方负责关掉并重新打开礼物弹窗，让客户端重新拉数。
 * 真实送满 300 需要 30 件礼物，会污染后面的礼物历史、金币明细与「只发 2 次请求」断言。
 */
function setTodayGiftGained(pairKey, gained) {
  if (externalServer) {
    throw new Error("GI_EXTERNAL_SERVER=1 时无法改库，今日上限夹具需要自带服务");
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    const day = giftDayKey();
    const row = db
      .prepare("SELECT pair_key FROM gift_intimacy_daily WHERE pair_key = ? AND day = ?")
      .get(pairKey, day);
    if (row) {
      db.prepare(
        "UPDATE gift_intimacy_daily SET gained = ?, updated_at = ? WHERE pair_key = ? AND day = ?",
      ).run(gained, Date.now(), pairKey, day);
    } else {
      db.prepare(
        "INSERT INTO gift_intimacy_daily (pair_key, day, gained, updated_at) VALUES (?, ?, ?, ?)",
      ).run(pairKey, day, gained, Date.now());
    }
  } finally {
    db.close();
  }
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

/** 演示账号验证码登录（服务端只对 127.0.0.1 放开固定验证码 123456）。 */
async function apiLogin(phone) {
  const result = await apiRaw("/api/auth/login", {
    method: "POST",
    body: { phone, code: DEMO_CODE },
  });
  if (result.status !== 200 || !result.data?.token) {
    throw new Error(
      `演示账号 ${phone} 验证码登录失败：${result.status} ${JSON.stringify(result.data)}` +
        `（服务需运行在本机且种子里有该账号）`,
    );
  }
  return result.data;
}

let accountSeq = 0;

/** 通过 API 注册账号（只用于边界用例的前置数据：路人 / 无好友）。 */
async function createApiAccount(name) {
  accountSeq += 1;
  const phone = `199${String(Date.now()).slice(-6)}${String(accountSeq).padStart(2, "0")}`;
  const password = `verify-gift-${accountSeq}`;
  const data = await api("/api/auth/register", {
    method: "POST",
    body: { phone, name, password },
  });
  if (!data?.token || !data?.user) throw new Error(`API 注册失败 ${name}: ${JSON.stringify(data)}`);
  accountSeq += 1;
  return { phone, password, name, token: data.token, user: data.user, id: data.user.id };
}

const coinSummaryOf = (token) => api("/api/coins/summary", { token });
const giftSummaryOf = (token) => api("/api/gifts/summary", { token });
const giftFriendDetailOf = (token, friendId) =>
  api(`/api/gifts/friends/${encodeURIComponent(friendId)}`, { token });

/* ══════════════════════════ 浏览器 / 页面 helpers ══════════════════════════ */

let browser = null;
const contexts = [];
const livePages = new Map();

function trackPage(page, label) {
  livePages.set(label, page);
  page.__label = label;
  page.__giftSendPosts = 0;
  page.on("request", (request) => {
    try {
      if (request.method() === "POST" && request.url().includes("/api/gifts/send")) {
        page.__giftSendPosts += 1;
      }
    } catch {
      /* 页面关闭过程中的请求读取失败忽略 */
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    pageErrors.push(`[${label}] console: ${message.text()}`);
  });
}

/**
 * 中和客户端「在线心跳」（页面可见时首屏 / 每 5 分钟自动 POST，服务端可能回「在线交流 +2」）。
 * 送礼验收只关心礼物扣费，心跳统一降级成 awarded:false，客户端会完全忽略该响应。
 * 必须在 page.goto 之前注册。
 */
async function installHeartbeatStub(page) {
  await page.route("**/api/coins/heartbeat", async (route) => {
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ awarded: false, amount: 0, balance: 0, countToday: 0 }),
      });
    } catch {
      /* 页面关闭时在途请求被取消，忽略 */
    }
  });
}

async function newBrowserPage(
  label,
  { viewport = { width: 1440, height: 960 }, mobile = false, storage = null, token = null } = {},
) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  contexts.push(context);
  const initValues = { ...(storage ?? {}) };
  if (token) initValues.paopao_token = token;
  if (Object.keys(initValues).length > 0) {
    await context.addInitScript((values) => {
      try {
        for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
      } catch {
        /* 隐私模式不可用，忽略 */
      }
    }, initValues);
  }
  const page = await context.newPage();
  await installHeartbeatStub(page);
  trackPage(page, label);
  return { context, page };
}

async function gotoApp(page) {
  await page.goto(base, { waitUntil: "domcontentloaded" });
}

/** 演示账号验证码登录（优先 Playwright 下可见的演示账号卡片，兜底走验证码表单）。 */
async function loginViaDemoUI(page, phone, label) {
  await page.goto(`${base}/?demo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  if ((await page.locator(".app-shell").count()) > 0) {
    await page.waitForTimeout(800);
    note(`${label}（${phone}）已是登录态，直接进入`);
    return;
  }
  await page.waitForSelector(".auth-card", { timeout: PAGE_TIMEOUT });
  const card = page.locator(".demo-account", { hasText: phone }).first();
  const cardVisible = await card
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (cardVisible) {
    await card.click({ timeout: ACTION_TIMEOUT });
  } else {
    // 兜底：验证码登录表单（与 test-coin-gift.mjs 相同路径）。
    const codeTab = page.getByRole("button", { name: "用验证码登录" });
    if ((await codeTab.count()) > 0) {
      await codeTab.first().click({ timeout: 5000 });
      await page.waitForTimeout(200);
    }
    const tel = page.locator('input[inputmode="tel"]').first();
    await tel.waitFor({ state: "visible", timeout: 10_000 });
    await tel.fill(phone);
    const getCode = page.getByRole("button", { name: "获取验证码" });
    if ((await getCode.count()) > 0) await getCode.first().click({ timeout: 5000 }).catch(() => undefined);
    const codeInput = page.locator('input[autocomplete="one-time-code"]').first();
    if ((await codeInput.count()) > 0 && (await codeInput.inputValue()) !== DEMO_CODE) {
      await codeInput.fill(DEMO_CODE);
    }
    await page
      .getByRole("button", { name: /^(登录|进入泡泡|注册并进入)$/ })
      .first()
      .click({ timeout: 8000 });
  }
  await page.waitForSelector(".app-shell", { timeout: PAGE_TIMEOUT });
  await page.waitForTimeout(900);
  note(`${label}（${phone}）已登录`);
}

async function waitShell(page) {
  await page.waitForSelector(".app-shell", { timeout: PAGE_TIMEOUT });
  await page.waitForTimeout(400);
}

async function waitConversationList(page) {
  await page.locator(".conversation").first().waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
}

function conversationRow(page, peerName) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first();
}

async function openConversation(page, peerName) {
  const row = conversationRow(page, peerName);
  await row.waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
  await row.click();
  await page.waitForFunction(
    (target) => (document.querySelector(".chat-name")?.textContent ?? "").includes(target),
    peerName,
    { timeout: PAGE_TIMEOUT },
  );
  await page.waitForTimeout(800);
}

/** 刷新 / 打开后确保停在和 peerName 的会话里（手机端需要先返回列表）。 */
async function ensureChatOpen(page, peerName) {
  const chat = page.locator(SEL.chat).first();
  if (await chat.isVisible().catch(() => false)) {
    const name = normalizeText(await page.locator(".chat-name").first().innerText().catch(() => ""));
    if (name.includes(peerName)) {
      await page.waitForTimeout(400);
      return;
    }
    const back = page.locator('.chat-head button[aria-label="返回"]').first();
    if (await back.isVisible().catch(() => false)) {
      await back.click();
      await page.waitForTimeout(600);
    }
  }
  await openConversation(page, peerName);
}

async function screenshot(page, name) {
  const target = path.join(shotsDir, name);
  await page.screenshot({ path: target, animations: "disabled" });
  const relative = path.join(shotsRelDir, name);
  shots.push(relative);
  console.log(`  📸 ${relative}`);
  return target;
}

async function isVisible(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return false;
  return locator.isVisible().catch(() => false);
}

async function readText(page, selector) {
  return page.evaluate((target) => {
    const node = document.querySelector(target);
    return node ? (node.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  }, selector);
}

async function getAttr(page, selector, name) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return null;
  return locator.getAttribute(name).catch(() => null);
}

async function waitSelectorNumber(page, selector, expected, timeout = 12_000) {
  try {
    await page.waitForFunction(
      ({ selector: target, expected: value }) => {
        const node = document.querySelector(target);
        if (!node) return false;
        const match = /(\d[\d,]*)/.exec(node.textContent ?? "");
        return Boolean(match) && Number(match[1].replace(/,/g, "")) === value;
      },
      { selector, expected },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function waitAttrEquals(page, selector, name, expected, timeout = 12_000) {
  try {
    await page.waitForFunction(
      ({ selector: target, name: attr, expected: value }) =>
        document.querySelector(target)?.getAttribute(attr) === value,
      { selector, name, expected },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function waitToast(page, pattern, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ source }) => {
        const node = document.querySelector(".toast");
        if (!node) return false;
        const text = (node.textContent ?? "").replace(/\s+/g, "");
        return new RegExp(source).test(text);
      },
      { source: pattern.source },
      { timeout },
    );
    return normalizeText(await page.locator(".toast").first().innerText().catch(() => ""));
  } catch {
    return "";
  }
}

/** 计算文字与其实际背景的对比度（深色可读性用，与 test-coin-gift.mjs 同算法）。 */
async function readContrast(page, selectors) {
  return page.evaluate((targets) => {
    function parseColor(raw) {
      const match = String(raw ?? "").match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.some((value) => !Number.isFinite(value))) return null;
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    }
    function channel(value) {
      const ratio = value / 255;
      return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
    }
    function luminance(color) {
      return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
    }
    function blend(top, bottom) {
      const alpha = top.a;
      return {
        r: top.r * alpha + bottom.r * (1 - alpha),
        g: top.g * alpha + bottom.g * (1 - alpha),
        b: top.b * alpha + bottom.b * (1 - alpha),
        a: 1,
      };
    }
    function effectiveBackground(node) {
      const stack = [];
      let current = node;
      while (current) {
        const color = parseColor(getComputedStyle(current).backgroundColor);
        if (color && color.a > 0) stack.push(color);
        current = current.parentElement;
      }
      const dark =
        document.documentElement.getAttribute("data-resolved-appearance") === "dark" ||
        window.matchMedia?.("(prefers-color-scheme: dark)")?.matches;
      let background = dark ? { r: 11, g: 11, b: 13, a: 1 } : { r: 245, g: 245, b: 247, a: 1 };
      for (let index = stack.length - 1; index >= 0; index -= 1) background = blend(stack[index], background);
      return background;
    }
    const results = [];
    for (const selector of targets) {
      const node = document.querySelector(selector);
      if (!node) {
        results.push({ selector, found: false });
        continue;
      }
      const style = getComputedStyle(node);
      const color = parseColor(style.color);
      if (!color) {
        results.push({ selector, found: true, error: "color 解析失败", color: style.color });
        continue;
      }
      const background = effectiveBackground(node);
      const lumText = luminance(color);
      const lumBg = luminance(background);
      const lighter = Math.max(lumText, lumBg);
      const darker = Math.min(lumText, lumBg);
      results.push({
        selector,
        found: true,
        color: style.color,
        background: `rgb(${Math.round(background.r)}, ${Math.round(background.g)}, ${Math.round(background.b)})`,
        ratio: Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100,
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
      });
    }
    return results;
  }, selectors);
}

/* ══════════════════════════ 亲密度徽章 / 礼物卡片 helpers ══════════════════════════ */

async function readChatBadge(page) {
  return page.evaluate(() => {
    const node = document.querySelector('[data-testid="chat-intimacy-badge"]');
    if (!node) return null;
    return {
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
      level: node.getAttribute("data-level"),
      total: node.getAttribute("data-total"),
    };
  });
}

async function waitChatBadge(page, expectedTotal, expectedLevel, timeout = 12_000) {
  try {
    await page.waitForFunction(
      ({ total, level }) => {
        const node = document.querySelector('[data-testid="chat-intimacy-badge"]');
        if (!node) return false;
        return (
          node.getAttribute("data-total") === String(total) &&
          node.getAttribute("data-level") === String(level)
        );
      },
      { total: expectedTotal, level: expectedLevel },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function readGiftMessages(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll('[data-testid="gift-message"]')].map((node) => ({
      giftId: node.getAttribute("data-gift-id"),
      own: node.getAttribute("data-own"),
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
    }));
  });
}

async function waitGiftMessages(page, { count, giftId, own, timeout = 12_000 }) {
  try {
    await page.waitForFunction(
      ({ count: expectedCount, giftId: expectedGiftId, own: expectedOwn }) => {
        const nodes = [...document.querySelectorAll('[data-testid="gift-message"]')];
        const matched = expectedGiftId
          ? nodes.filter((node) => node.getAttribute("data-gift-id") === expectedGiftId)
          : nodes;
        if (matched.length < expectedCount) return false;
        if (expectedOwn === undefined) return true;
        return matched.every((node) => node.getAttribute("data-own") === expectedOwn);
      },
      { count, giftId, own },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/* ══════════════════════════ 礼物弹窗 helpers ══════════════════════════ */

async function readGiftBox(page) {
  return page.evaluate(() => {
    const norm = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const numberIn = (element) => {
      const match = /(\d[\d,]*)/.exec(element?.textContent ?? "");
      return match ? Number(match[1].replace(/,/g, "")) : null;
    };
    const isShown = (element) => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      );
    };
    const rectOf = (element) => (element ? element.getBoundingClientRect().toJSON() : null);

    const box = document.querySelector('[data-testid="gift-box"]');
    const send = document.querySelector('[data-testid="gift-send"]');
    const errorNode = document.querySelector('[data-testid="gift-send-error"]');
    const progress = document.querySelector('[data-testid="gift-intimacy-progress"]');
    let progressFillWidth = null;
    if (progress) {
      const child = [...progress.querySelectorAll("*")].find(
        (node) => (node.style?.width ?? "").length > 0,
      );
      progressFillWidth = child?.style?.width ?? null;
    }

    const friendItems = [...document.querySelectorAll('[data-testid="gift-friend-item"]')].map(
      (node) => {
        const selectedRaw = node.getAttribute("data-selected");
        return {
          userId: node.getAttribute("data-user-id"),
          selectedRaw,
          selected: selectedRaw !== null && selectedRaw !== "false" && selectedRaw !== "0",
          text: norm(node),
        };
      },
    );

    const historyItems = [...document.querySelectorAll('[data-testid="gift-history-item"]')].map(
      (node) => ({
        direction: node.getAttribute("data-direction"),
        text: norm(node),
      }),
    );

    return {
      visible: isShown(box),
      total: numberIn(document.querySelector('[data-testid="gift-intimacy-total"]')),
      totalText: norm(document.querySelector('[data-testid="gift-intimacy-total"]')),
      levelText: norm(document.querySelector('[data-testid="gift-intimacy-level"]')),
      remaining: numberIn(document.querySelector('[data-testid="gift-today-remaining"]')),
      remainingText: norm(document.querySelector('[data-testid="gift-today-remaining"]')),
      balance: numberIn(document.querySelector('[data-testid="gift-balance"]')),
      balanceText: norm(document.querySelector('[data-testid="gift-balance"]')),
      noteCountText: norm(document.querySelector('[data-testid="gift-note-count"]')),
      send: {
        present: Boolean(send),
        text: norm(send),
        disabled: send
          ? Boolean(send.disabled) || send.getAttribute("aria-disabled") === "true"
          : null,
      },
      error: {
        present: Boolean(errorNode),
        visible: isShown(errorNode),
        text: norm(errorNode),
      },
      progress: {
        present: Boolean(progress),
        visible: isShown(progress),
        valueNow: progress?.getAttribute("aria-valuenow") ?? null,
        dataProgress:
          progress?.getAttribute("data-progress") ?? progress?.getAttribute("data-value") ?? null,
        inlineWidth: progress?.style?.width || null,
        fillWidth: progressFillWidth,
      },
      friendItems,
      selectedFriend: friendItems.find((item) => item.selected) ?? null,
      historyItems,
      historyEmpty: Boolean(document.querySelector('[data-testid="gift-history-empty"]')),
      empty: Boolean(document.querySelector('[data-testid="gift-empty"]')),
      box: rectOf(box),
      sendRect: rectOf(send),
    };
  });
}

async function waitGiftBoxReady(page, { targetUserId = null, timeout = PAGE_TIMEOUT } = {}) {
  await page.locator(SEL.giftBox).first().waitFor({ state: "visible", timeout });
  // 等余额 / 亲密度快照的异步 fetch 落定，避免读到加载态。
  await page.waitForFunction(
    () => {
      const hasNumber = (selector) => {
        const node = document.querySelector(selector);
        return Boolean(node) && /(\d[\d,]*)/.test(node.textContent ?? "");
      };
      return hasNumber('[data-testid="gift-balance"]') && hasNumber('[data-testid="gift-intimacy-total"]');
    },
    null,
    { timeout },
  );
  if (targetUserId) {
    await page.waitForFunction(
      (id) => {
        const node = document.querySelector(
          `[data-testid="gift-friend-item"][data-user-id="${id}"]`,
        );
        return Boolean(node);
      },
      targetUserId,
      { timeout },
    );
  }
  await page.waitForTimeout(350);
}

/** 打开礼物弹窗：优先聊天头部礼物按钮，兜底点亲密度徽章。 */
async function openGiftBox(page, { targetUserId = null, label = "礼物弹窗" } = {}) {
  if (await isVisible(page, SEL.giftBox)) {
    await waitGiftBoxReady(page, { targetUserId });
    return true;
  }
  let opened = false;
  const giftButton = page.locator(SEL.chatGiftButton).first();
  if (await giftButton.isVisible().catch(() => false)) {
    await giftButton.click({ timeout: ACTION_TIMEOUT });
    opened = true;
  }
  if (!opened) {
    const badge = page.locator(SEL.chatBadge).first();
    await badge.waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
    await badge.click({ timeout: ACTION_TIMEOUT });
  }
  await waitGiftBoxReady(page, { targetUserId });
  note(`${label}已打开${targetUserId ? `（目标 ${targetUserId}）` : ""}`);
  return true;
}

async function ensureGiftBoxOpen(page, { targetUserId = null } = {}) {
  if (!(await isVisible(page, SEL.giftBox))) {
    await openGiftBox(page, { targetUserId });
  } else {
    await waitGiftBoxReady(page, { targetUserId });
  }
}

async function closeGiftBox(page) {
  if (!(await isVisible(page, SEL.giftBox))) return true;
  const close = page.locator(SEL.giftBoxClose).first();
  if (await close.isVisible().catch(() => false)) {
    await close.click({ timeout: 8000 }).catch(() => undefined);
  } else {
    await page.keyboard.press("Escape").catch(() => undefined);
  }
  try {
    await page.locator(SEL.giftBox).first().waitFor({ state: "hidden", timeout: 6000 });
    return true;
  } catch {
    return false;
  }
}

/** 等送礼特效卸载：真送出后特效在聊天面板里播，会盖住头部礼物按钮。 */
async function waitGiftEffectGone(page, timeout = 15_000) {
  try {
    await page
      .locator('[data-testid="gift-effect"]')
      .first()
      .waitFor({ state: "detached", timeout });
    return true;
  } catch {
    return false;
  }
}

async function selectGiftItem(page, giftId) {
  const locator = page.locator(`${SEL.giftItem}[data-gift-id="${giftId}"]`).first();
  await locator.waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  await locator.click({ timeout: ACTION_TIMEOUT });
  await page.waitForTimeout(300);
  return locator;
}

/* ══════════════════════════ 金币中心 helpers ══════════════════════════ */

async function clickAnyVisible(page, selector, timeout = 4000) {
  const locator = page.locator(selector);
  const count = await locator.count();
  for (let index = 0; index < count; index += 1) {
    const item = locator.nth(index);
    if (!(await item.isVisible().catch(() => false))) continue;
    try {
      await item.click({ timeout });
      return true;
    } catch {
      /* 被遮挡等情况换下一个 */
    }
  }
  return false;
}

async function openCoinCenter(page, timeout = 12_000) {
  if (await isVisible(page, SEL.coinCenter)) return true;
  if (!(await clickAnyVisible(page, SEL.coinCapsule))) return false;
  try {
    await page.waitForSelector(SEL.coinCenter, { state: "visible", timeout });
    return true;
  } catch {
    return false;
  }
}

async function closeCoinCenter(page) {
  if (!(await isVisible(page, SEL.coinCenter))) return true;
  const closed = await clickAnyVisible(page, SEL.coinCenterClose);
  if (!closed) await page.keyboard.press("Escape").catch(() => undefined);
  try {
    await page.waitForSelector(SEL.coinCenter, { state: "hidden", timeout: 6000 });
    return true;
  } catch {
    return false;
  }
}

async function readCoinTxItems(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll('[data-testid="coin-tx-item"]')].map((node) => ({
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
    }));
  });
}

/* ══════════════════════════ 手机布局 helpers ══════════════════════════ */

async function readGiftBoxLayout(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      return node ? node.getBoundingClientRect().toJSON() : null;
    };
    const box = document.querySelector('[data-testid="gift-box"]');
    const viewport = window.innerWidth;
    const selectors = {
      box: '[data-testid="gift-box"]',
      friendList: '[data-testid="gift-friend-list"]',
      friendItem: '[data-testid="gift-friend-item"]',
      grid: '[data-testid="gift-grid"]',
      note: '[data-testid="gift-note"]',
      balance: '[data-testid="gift-balance"]',
      send: '[data-testid="gift-send"]',
      history: '[data-testid="gift-history"]',
      roseItem: '[data-testid="gift-item"][data-gift-id="rose"]',
    };
    const rects = {};
    for (const [key, selector] of Object.entries(selectors)) rects[key] = rect(selector);
    const overflowing = [];
    if (box) {
      for (const node of box.querySelectorAll("*")) {
        const nodeRect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        if (nodeRect.width <= 0 || nodeRect.height <= 0) continue;
        if (style.display === "none" || style.visibility === "hidden") continue;
        if (nodeRect.left < -1 || nodeRect.right > viewport + 1) {
          overflowing.push({
            tag: node.tagName,
            testid: node.getAttribute("data-testid") ?? null,
            className: typeof node.className === "string" ? node.className.slice(0, 60) : "",
            left: Math.round(nodeRect.left),
            right: Math.round(nodeRect.right),
          });
        }
        if (overflowing.length >= 8) break;
      }
    }
    const measure = (node) => {
      if (!node) return null;
      const style = getComputedStyle(node);
      return {
        rect: node.getBoundingClientRect().toJSON(),
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        scrollHeight: node.scrollHeight,
        clientHeight: node.clientHeight,
        whiteSpace: style.whiteSpace,
        textOverflow: style.textOverflow,
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
      };
    };
    return {
      viewport,
      docScrollWidth: document.documentElement.scrollWidth,
      rects,
      sendHeight: rects.send?.height ?? null,
      friendItemHeight: rects.friendItem?.height ?? null,
      boxScrollWidth: box?.scrollWidth ?? null,
      boxClientWidth: box?.clientWidth ?? null,
      overflowing,
      footer: {
        row: measure(document.querySelector(".gift-foot-row")),
        balance: measure(document.querySelector('[data-testid="gift-balance"]')),
        close: measure(document.querySelector('[data-testid="gift-box-close"]')),
      },
    };
  });
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let fatalError = null;
/** 林一桌面页：后面的 §4 / §6 复用（所以放在 try 外，finally 里的摘要也能读到发送次数）。 */
let linPage = null;

try {
  /* ── 0. 独立服务 / 账号 / 充值 ──────────────────────────────────────── */
  console.log("══ 0. 独立服务 + 演示账号 + 审核员充值 ══");
  if (!externalServer) ensureBuild();
  server = await startOwnServer();
  const version = await api("/api/version");
  check(Boolean(version), `验证服务可达 ${base}（/api/version）`);
  browser = await chromium.launch({ headless: true });
  check(Boolean(browser), "chromium headless 浏览器已启动");

  const adminAuth = await apiLogin(ADMIN.phone);
  const linAuth = await apiLogin(LIN.phone);
  const suAuth = await apiLogin(SU.phone);
  check(linAuth.user?.id === LIN.id, `林一登录成功（${LIN.phone} → ${linAuth.user?.id}）`);
  check(suAuth.user?.id === SU.id, `苏晚登录成功（${SU.phone} → ${suAuth.user?.id}）`);
  check(adminAuth.user?.id === ADMIN.id, `审核员登录成功（${ADMIN.phone} → ${adminAuth.user?.id}）`);

  const linCoinsBefore = await coinSummaryOf(linAuth.token);
  const suCoinsBefore = await coinSummaryOf(suAuth.token);
  note(`林一充值前余额 ${linCoinsBefore.balance}，苏晚初始余额 ${suCoinsBefore.balance}`);

  const recharge = await api("/api/admin/coins/gifts", {
    method: "POST",
    token: adminAuth.token,
    body: { toUserId: LIN.id, amount: RECHARGE_AMOUNT, note: RECHARGE_NOTE },
  });
  const linCoinsAfterRecharge = await coinSummaryOf(linAuth.token);
  check(
    linCoinsAfterRecharge.balance === linCoinsBefore.balance + RECHARGE_AMOUNT,
    `审核员给林一充 ${RECHARGE_AMOUNT} 泡泡币（${linCoinsBefore.balance} → ${linCoinsAfterRecharge.balance}）`,
  );
  check(
    recharge?.gift?.toUserId === LIN.id && recharge?.gift?.amount === RECHARGE_AMOUNT,
    `充值接口返回审计记录（toUserId=${recharge?.gift?.toUserId}, amount=${recharge?.gift?.amount}）`,
  );
  const linStartBalance = linCoinsAfterRecharge.balance;

  /* ── 1. 林一：徽章 Lv.1 + 打开礼物弹窗（苏晚预选） ─────────────────── */
  await section("1. 林一登录 → 苏晚单聊 → 徽章 Lv.1 → 打开礼物弹窗（苏晚预选）", async () => {
    const created = await newBrowserPage("林一-桌面");
    linPage = created.page;
    await loginViaDemoUI(linPage, LIN.phone, "林一");
    await waitShell(linPage);
    await waitConversationList(linPage);
    await openConversation(linPage, SU.name);

    must(
      await waitChatBadge(linPage, STATUS_0.total, STATUS_0.level),
      `单聊头部徽章出现且为 Lv.${STATUS_0.level} ${STATUS_0.levelName} / total=${STATUS_0.total}`,
    );
    const badge = await readChatBadge(linPage);
    check(
      badge?.text.includes(`Lv.${STATUS_0.level} ${STATUS_0.levelName}`),
      `徽章文案含「Lv.${STATUS_0.level} ${STATUS_0.levelName}」（实际「${badge?.text}」）`,
    );
    check(
      (await isVisible(linPage, SEL.chatGiftButton)),
      "单聊头部有礼物按钮 chat-gift-button",
    );
    await screenshot(linPage, "01-chat-badge.png");

    await openGiftBox(linPage, { targetUserId: SU.id });
    const box = await readGiftBox(linPage);
    check(box.visible, "礼物弹窗 gift-box 打开");
    check(
      box.friendItems.some((item) => item.userId === SU.id),
      "礼物弹窗好友列表包含苏晚（gift-friend-item data-user-id=u_su）",
    );
    check(
      box.selectedFriend?.userId === SU.id,
      `从聊天进入时苏晚已预选（data-selected=${box.selectedFriend?.selectedRaw ?? "缺失"}）`,
    );
    check(box.total === STATUS_0.total, `弹窗累计亲密度 = ${STATUS_0.total}（实际 ${box.total}）`);
    check(
      box.levelText.includes(`Lv.${STATUS_0.level} ${STATUS_0.levelName}`),
      `弹窗等级文案含「Lv.${STATUS_0.level} ${STATUS_0.levelName}」（实际「${box.levelText}」）`,
    );
    check(
      box.remaining === GIFT_DAILY_CAP,
      `今天还能增加 ${GIFT_DAILY_CAP} 亲密度（实际 ${box.remaining} / 「${box.remainingText}」）`,
    );
    check(
      box.balance === linStartBalance,
      `弹窗余额 = 充值后余额 ${linStartBalance}（实际 ${box.balance} / 「${box.balanceText}」）`,
    );
    check(
      box.send.disabled === true && box.send.text.includes("先选一件礼物"),
      `未选礼物时送出按钮禁用且文案「先选一件礼物」（实际 disabled=${box.send.disabled} / 「${box.send.text}」）`,
    );
    check(!box.empty, "好友列表非空，未出现 gift-empty 空态");

    // Lead 冻结取值格式：data-selected 是字符串 "true"/"false"；进度条 aria-valuenow 0–100 整数。
    const suFriendItem = box.friendItems.find((item) => item.userId === SU.id);
    check(
      suFriendItem?.selectedRaw === "true",
      `苏晚好友行 data-selected="true"（实际 ${JSON.stringify(suFriendItem?.selectedRaw)}）`,
    );
    const chenFriendItem = box.friendItems.find((item) => item.userId === CHEN.id);
    if (chenFriendItem) {
      check(
        chenFriendItem.selectedRaw === "false",
        `未选中的陈默好友行 data-selected="false"（实际 ${JSON.stringify(chenFriendItem.selectedRaw)}）`,
      );
    } else {
      note("礼物弹窗好友列表里没有陈默（种子 c_chen_lin 是 direct 会话，按契约应为林一好友，记录待查）");
    }
    check(
      box.progress.valueNow !== null && Number(box.progress.valueNow) === 0,
      `进度条 aria-valuenow=0（total=0 / Lv.${STATUS_0.level} 等级内进度 0；实际 ${box.progress.valueNow}）`,
    );
    const unselectedGiftAttr = await getAttr(
      linPage,
      `${SEL.giftItem}[data-gift-id="daisy"]`,
      "data-selected",
    );
    check(
      unselectedGiftAttr === "false",
      `未选礼物卡 data-selected="false"（小雏菊实际 ${JSON.stringify(unselectedGiftAttr)}）`,
    );
  });

  /* ── 2. 第一朵玫瑰：全链路（toast / 卡片 / 余额 / 明细 / 徽章） ──────── */
  let balanceBeforeFirstSend = null;
  await section("2. 送玫瑰 50/10 → toast / 礼物卡片 / 余额 −50 / 礼物历史 / 徽章 total=10", async () => {
    must(Boolean(linPage), "林一页面已就绪（§1）");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });

    const roseLocator = await selectGiftItem(linPage, ROSE.id);
    check(
      (await roseLocator.getAttribute("data-price")) === String(ROSE.price),
      `玫瑰礼物卡 data-price=${ROSE.price}`,
    );
    const roseItemText = normalizeText(await roseLocator.innerText().catch(() => ""));
    check(
      roseItemText.includes(ROSE.name) && roseItemText.includes(String(ROSE.price)),
      `玫瑰卡片显示「${ROSE.name}」与价格 ${ROSE.price}（实际「${roseItemText}」）`,
    );
    check(
      (await roseLocator.getAttribute("data-selected")) === "true",
      '选中玫瑰后 gift-item[data-gift-id=rose] data-selected="true"',
    );
    const otherGiftAttr = await getAttr(
      linPage,
      `${SEL.giftItem}[data-gift-id="daisy"]`,
      "data-selected",
    );
    check(
      otherGiftAttr === "false",
      `切换选中后小雏菊 data-selected="false"（实际 ${JSON.stringify(otherGiftAttr)}）`,
    );

    const noteInput = linPage.locator(SEL.note).first();
    await noteInput.waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
    await noteInput.fill(GIFT_NOTE_TEXT);
    await linPage.waitForTimeout(300);
    const noteCount = await readText(linPage, SEL.noteCount);
    check(
      compact(noteCount).includes(`${Array.from(GIFT_NOTE_TEXT).length}/${GIFT_NOTE_MAX}`),
      `祝福语计数 ${Array.from(GIFT_NOTE_TEXT).length}/${GIFT_NOTE_MAX}（实际「${noteCount}」）`,
    );

    const boxSelected = await readGiftBox(linPage);
    check(
      boxSelected.send.disabled === false && boxSelected.send.text.includes(ROSE.name),
      `选中玫瑰后送出按钮可用且文案含玫瑰（disabled=${boxSelected.send.disabled} / 「${boxSelected.send.text}」）`,
    );
    await screenshot(linPage, "02-gift-box.png");

    balanceBeforeFirstSend = (await coinSummaryOf(linAuth.token)).balance;
    const postsBefore = linPage.__giftSendPosts;
    await linPage.locator(SEL.send).first().click({ timeout: ACTION_TIMEOUT });

    const toast = await waitToast(
      linPage,
      /已把.*玫瑰.*苏晚.*亲密度.*\+?10/,
      10_000,
    );
    check(
      Boolean(toast),
      `送出成功 toast 文案含「已把 🌹 玫瑰送给 苏晚，亲密度 +10」（实际「${toast}」）`,
    );
    check(
      linPage.__giftSendPosts === postsBefore + 1,
      `点击送出只发 1 次 POST /api/gifts/send（实际 ${linPage.__giftSendPosts - postsBefore} 次）`,
    );

    check(
      await waitGiftMessages(linPage, { count: 1, giftId: ROSE.id, own: "true" }),
      "聊天里出现玫瑰礼物卡片（gift-message data-gift-id=rose / data-own=true）",
    );
    const messages = await readGiftMessages(linPage);
    const firstCard = messages.find((item) => item.giftId === ROSE.id);
    check(
      Boolean(firstCard) && firstCard.text.includes(ROSE.name),
      `礼物卡片显示礼物名「${ROSE.name}」（实际「${firstCard?.text}」）`,
    );
    check(
      Boolean(firstCard) && firstCard.text.includes(GIFT_NOTE_TEXT),
      `礼物卡片显示祝福语「${GIFT_NOTE_TEXT}」`,
    );

    check(
      await waitChatBadge(linPage, STATUS_10.total, STATUS_10.level),
      `首朵玫瑰后徽章 total=${STATUS_10.total} / Lv.${STATUS_10.level} ${STATUS_10.levelName}`,
    );

    // 2026-11-30 起：真送出的特效在聊天面板里播，送出成功会自动关闭弹窗；
    // 先等特效卸载（它会盖住头部礼物按钮），再重新打开弹窗核对余额 / 今日剩余 / 历史。
    check(!(await isVisible(linPage, SEL.giftBox)), "送出成功后礼物弹窗自动关闭");
    check(await waitGiftEffectGone(linPage), "送礼特效播完后自动卸载");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    const balanceUpdated = await waitSelectorNumber(
      linPage,
      SEL.balance,
      balanceBeforeFirstSend - ROSE.price,
    );
    const boxAfter = await readGiftBox(linPage);
    check(
      balanceUpdated,
      `弹窗余额 −${ROSE.price} = ${balanceBeforeFirstSend - ROSE.price}（实际 ${boxAfter.balance}）`,
    );
    const linAfter = await coinSummaryOf(linAuth.token);
    check(
      linAfter.balance === balanceBeforeFirstSend - ROSE.price,
      `API 余额 −${ROSE.price}（${balanceBeforeFirstSend} → ${linAfter.balance}）`,
    );
    check(
      await waitSelectorNumber(linPage, SEL.remaining, GIFT_DAILY_CAP - ROSE.intimacy),
      `弹窗「今天还能增加」= ${GIFT_DAILY_CAP - ROSE.intimacy}（实际 ${(await readGiftBox(linPage)).remaining}）`,
    );

    // 送出后弹窗自动关闭；重新打开时表单是新的，祝福语为空。
    check(
      (await linPage.locator(SEL.note).first().inputValue().catch(() => "-")) === "",
      "重新打开礼物弹窗后祝福语为空",
    );
    // 进度条（冻结：aria-valuenow 0–100 整数 = 等级内进度百分比）：total=10 在 Lv.1(0→20) 内为 50。
    await waitSelectorNumber(linPage, SEL.total, STATUS_10.total);
    const expectedProgress10 = Math.round(intimacyStatus(STATUS_10.total).progress * 100);
    const boxProgress10 = (await readGiftBox(linPage)).progress;
    check(
      boxProgress10.valueNow !== null && Number(boxProgress10.valueNow) === expectedProgress10,
      `进度条 aria-valuenow=${expectedProgress10}（total=10，Lv.${STATUS_10.level} 等级内 10/20；实际 ${boxProgress10.valueNow}）`,
    );

    const historyReady = await linPage
      .waitForFunction(
        () => document.querySelectorAll('[data-testid="gift-history-item"]').length >= 1,
        null,
        { timeout: 10_000 },
      )
      .then(() => true)
      .catch(() => false);
    check(historyReady, "礼物弹窗 gift-history 出现刚送出的记录");
    const boxHistory = await readGiftBox(linPage);
    check(
      boxHistory.historyItems.length === 1 && boxHistory.historyItems[0].direction === "sent",
      `礼物历史 1 条且 data-direction=sent（实际 ${boxHistory.historyItems.length} 条：${boxHistory.historyItems.map((item) => item.direction).join(",")}）`,
    );
    check(!boxHistory.historyEmpty, "有礼物历史时不显示 gift-history-empty");

    // 关掉弹窗：礼物卡片留在聊天里 + 会话列表预览走 [礼物] 摘要
    await closeGiftBox(linPage);
    await linPage.waitForTimeout(400);
    check(
      await waitGiftMessages(linPage, { count: 1, giftId: ROSE.id, own: "true" }),
      "关闭弹窗后礼物卡片仍在聊天里",
    );
    await screenshot(linPage, "03-gift-message.png");
    const previewRow = conversationRow(linPage, SU.name);
    const previewText = normalizeText(await previewRow.innerText().catch(() => ""));
    check(
      previewText.includes("[礼物]"),
      `会话列表预览显示 [礼物] 摘要（实际「${previewText}」）`,
    );

    // API 权威数据
    const linSummary = await giftSummaryOf(linAuth.token);
    const pairA = (linSummary.friends ?? []).find((friend) => friend.userId === SU.id);
    check(
      pairA?.total === STATUS_10.total && pairA?.level === STATUS_10.level,
      `API gift summary 与苏晚亲密度 total=${STATUS_10.total} / level=${STATUS_10.level}`,
    );
    check(
      linSummary.sentCount === 1 && linSummary.receivedCount === 0,
      `API gift summary 送出 1 件 / 收到 0 件（实际 ${linSummary.sentCount}/${linSummary.receivedCount}）`,
    );
    check(
      linSummary.recent?.[0]?.giftId === ROSE.id &&
        linSummary.recent?.[0]?.direction === "sent" &&
        linSummary.recent?.[0]?.note === GIFT_NOTE_TEXT,
      "API gift summary recent[0] = 玫瑰 / sent / 祝福语正确",
    );
    const linFriend = await giftFriendDetailOf(linAuth.token, SU.id);
    check(
      linFriend.friend?.total === STATUS_10.total &&
        linFriend.records?.length === 1 &&
        linFriend.records[0]?.direction === "sent",
      "API gift friend detail：total=10、1 条 sent 记录",
    );
  });

  /* ── 3. 第二朵玫瑰：total=20 → Lv.2 熟络 + 今日剩余 280 ─────────────── */
  await section(`3. 再送一朵玫瑰 → total=20 / Lv.2 熟络 / 今天还能增加 ${GIFT_DAILY_CAP - STATUS_20.total}`, async () => {
    must(Boolean(linPage), "林一页面已就绪（§1）");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    await selectGiftItem(linPage, ROSE.id);
    await linPage.locator(SEL.send).first().click({ timeout: ACTION_TIMEOUT });

    check(
      Boolean(await waitToast(linPage, /已把.*玫瑰.*苏晚/, 10_000)),
      "第二朵玫瑰送出成功 toast",
    );
    check(
      await waitChatBadge(linPage, STATUS_20.total, STATUS_20.level),
      `徽章升级 total=${STATUS_20.total} / Lv.${STATUS_20.level} ${STATUS_20.levelName}`,
    );
    const badge = await readChatBadge(linPage);
    check(
      badge?.text.includes(`Lv.${STATUS_20.level} ${STATUS_20.levelName}`),
      `徽章文案含「Lv.${STATUS_20.level} ${STATUS_20.levelName}」（实际「${badge?.text}」）`,
    );

    check(
      await waitGiftMessages(linPage, { count: 2, giftId: ROSE.id, own: "true" }),
      "聊天里两条玫瑰礼物卡片（data-own=true）",
    );
    // 第二朵也会自动关闭弹窗并播特效；等特效卸载后重新打开，再读取亲密度 / 余额 / 今日剩余。
    check(!(await isVisible(linPage, SEL.giftBox)), "第二朵送出后礼物弹窗自动关闭");
    check(await waitGiftEffectGone(linPage), "第二朵玫瑰特效播完后自动卸载");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    // 弹窗里的亲密度 / 余额 / 今日剩余是异步刷新，先等它们变成第二朵送出后的值再断言。
    await waitSelectorNumber(linPage, SEL.total, STATUS_20.total);
    await waitSelectorNumber(linPage, SEL.remaining, GIFT_DAILY_CAP - STATUS_20.total);
    await waitSelectorNumber(
      linPage,
      SEL.balance,
      balanceBeforeFirstSend - ROSE.price * 2,
    );

    const box = await readGiftBox(linPage);
    check(box.total === STATUS_20.total, `弹窗累计亲密度 = ${STATUS_20.total}（实际 ${box.total}）`);
    check(
      box.levelText.includes(`Lv.${STATUS_20.level} ${STATUS_20.levelName}`),
      `弹窗等级升级到 Lv.${STATUS_20.level} ${STATUS_20.levelName}（实际「${box.levelText}」）`,
    );
    check(
      box.remaining === GIFT_DAILY_CAP - STATUS_20.total,
      `「今天还能增加」= ${GIFT_DAILY_CAP - STATUS_20.total}（实际 ${box.remaining} / 「${box.remainingText}」）`,
    );
    check(
      Number.isInteger(box.balance) &&
        box.balance === balanceBeforeFirstSend - ROSE.price * 2,
      `弹窗余额 = 送前 ${balanceBeforeFirstSend} − ${ROSE.price * 2} = ${balanceBeforeFirstSend - ROSE.price * 2}（实际 ${box.balance}）`,
    );

    // 进度条（冻结：aria-valuenow 为 0–100 整数 = 等级内进度百分比）。
    // Lv.2 起点 20 / 下一级 60，total=20 时等级内进度 = 0。
    must(box.progress.present && box.progress.visible, "礼物弹窗有亲密度进度条 gift-intimacy-progress");
    const expectedProgress20 = Math.round(intimacyStatus(STATUS_20.total).progress * 100);
    check(
      box.progress.valueNow !== null && Number(box.progress.valueNow) === expectedProgress20,
      `进度条 aria-valuenow=${expectedProgress20}（total=20 刚升 Lv.${STATUS_20.level}；实际 ${box.progress.valueNow}）`,
    );

    const historyReady = await linPage
      .waitForFunction(
        () => document.querySelectorAll('[data-testid="gift-history-item"]').length >= 2,
        null,
        { timeout: 10_000 },
      )
      .then(() => true)
      .catch(() => false);
    check(historyReady, "礼物历史累计 2 条");
    const boxHistory = await readGiftBox(linPage);
    check(
      boxHistory.historyItems.length === 2 &&
        boxHistory.historyItems.every((item) => item.direction === "sent"),
      "两条礼物历史方向均为 sent",
    );
    await screenshot(linPage, "04-level-up.png");

    const linSummary = await giftSummaryOf(linAuth.token);
    const pairA = (linSummary.friends ?? []).find((friend) => friend.userId === SU.id);
    check(
      pairA?.total === STATUS_20.total &&
        pairA?.level === STATUS_20.level &&
        pairA?.todayGained === STATUS_20.total &&
        pairA?.todayRemaining === GIFT_DAILY_CAP - STATUS_20.total,
      `API 亲密度 total=20 / todayGained=20 / todayRemaining=${GIFT_DAILY_CAP - STATUS_20.total}（实际 ${JSON.stringify({
        total: pairA?.total,
        todayGained: pairA?.todayGained,
        todayRemaining: pairA?.todayRemaining,
      })}）`,
    );
  });

  /* ── 4. 今日上限拦截：泡泡城堡 104 > 今日剩余 80 ───────────────────── */
  await section("4. 送泡泡城堡 520/104 超今日剩余 80 → 禁用/内联报错、不发请求、余额不变", async () => {
    must(Boolean(linPage), "林一页面已就绪（§1）");
    // 夹具：把「今日已增加」写成 220（累计值仍 20、礼物历史仍 2 条），再重新打开弹窗拉数。
    await closeGiftBox(linPage);
    setTodayGiftGained(giftPairKey(LIN.id, SU.id), GIFT_DAILY_CAP - CAP_TEST_REMAINING);
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    check(
      await waitSelectorNumber(linPage, SEL.remaining, CAP_TEST_REMAINING),
      `夹具后弹窗「今天还能增加」= ${CAP_TEST_REMAINING}（实际 ${(await readGiftBox(linPage)).remaining}）`,
    );
    const balanceBefore = (await coinSummaryOf(linAuth.token)).balance;
    const messagesBefore = (await readGiftMessages(linPage)).length;
    const postsBefore = linPage.__giftSendPosts;

    await selectGiftItem(linPage, CASTLE.id);
    check(
      (await getAttr(linPage, `${SEL.giftItem}[data-gift-id="${CASTLE.id}"]`, "data-selected")) === "true",
      '选中城堡后 gift-item[data-gift-id=castle] data-selected="true"',
    );
    check(
      (await getAttr(linPage, `${SEL.giftItem}[data-gift-id="${ROSE.id}"]`, "data-selected")) === "false",
      '切换城堡后玫瑰 gift-item data-selected="false"',
    );
    // 等客户端完成「今日剩余不足」预检（按钮禁用 / 内联报错），最多 5s。
    await linPage
      .waitForFunction(
        () => {
          const send = document.querySelector('[data-testid="gift-send"]');
          if (!send) return false;
          const sendBlocked =
            Boolean(send.disabled) || send.getAttribute("aria-disabled") === "true";
          const error = document.querySelector('[data-testid="gift-send-error"]');
          let errorShown = false;
          if (error) {
            const rect = error.getBoundingClientRect();
            const style = getComputedStyle(error);
            errorShown =
              rect.width > 0 &&
              rect.height > 0 &&
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              (error.textContent ?? "").trim().length > 0;
          }
          return sendBlocked || errorShown;
        },
        null,
        { timeout: 5000 },
      )
      .catch(() => undefined);
    await linPage.waitForTimeout(300);
    const state = await readGiftBox(linPage);
    const inlineError = state.error.visible ? state.error.text : "";
    check(
      state.send.disabled === true || inlineError.length > 0,
      `超今日剩余时送出按钮禁用或出现内联报错（disabled=${state.send.disabled} / error「${inlineError}」）`,
    );
    if (inlineError) {
      check(
        /亲密度|今天|加满|小一点/.test(inlineError),
        `内联报错文案提示今日亲密度上限（实际「${inlineError}」）`,
      );
    }
    if (state.send.disabled !== true) {
      // 契约要求客户端预检、不发请求；万一按钮可点，补一次点击验证「不发请求」。
      await linPage.locator(SEL.send).first().click({ timeout: 5000 }).catch(() => undefined);
      await linPage.waitForTimeout(900);
    }
    check(
      linPage.__giftSendPosts === postsBefore,
      `超上限时没有发 POST /api/gifts/send（新增 ${linPage.__giftSendPosts - postsBefore} 次）`,
    );
    check(
      (await readGiftMessages(linPage)).length === messagesBefore,
      "超上限时没有新增礼物消息",
    );
    const balanceAfter = (await coinSummaryOf(linAuth.token)).balance;
    check(
      balanceAfter === balanceBefore,
      `超上限时余额不变（${balanceBefore} → ${balanceAfter}）`,
    );
    const stateAfter = await readGiftBox(linPage);
    check(
      stateAfter.balance === balanceBefore,
      `超上限时弹窗余额不变（${stateAfter.balance}）`,
    );
    check(
      stateAfter.remaining === CAP_TEST_REMAINING,
      `超上限时「今天还能增加 ${CAP_TEST_REMAINING}」保持不变`,
    );
    await closeGiftBox(linPage);
  });

  /* ── 5. 苏晚收礼侧：卡片 data-own=false / 徽章 total=20 / history 全 received ── */
  await section("5. 苏晚登录收礼侧：礼物卡片 / 徽章 Lv.2 / 礼物历史全 received / 余额不变", async () => {
    const created = await newBrowserPage("苏晚-桌面");
    const suPage = created.page;
    await loginViaDemoUI(suPage, SU.phone, "苏晚");
    await waitShell(suPage);
    await waitConversationList(suPage);

    const previewText = normalizeText(
      await conversationRow(suPage, LIN.name).innerText().catch(() => ""),
    );
    check(
      previewText.includes("[礼物]"),
      `苏晚会话列表预览显示 [礼物] 摘要（实际「${previewText}」）`,
    );

    await openConversation(suPage, LIN.name);
    check(
      await waitChatBadge(suPage, STATUS_20.total, STATUS_20.level),
      `苏晚侧徽章 total=${STATUS_20.total} / Lv.${STATUS_20.level} ${STATUS_20.levelName}`,
    );
    const badge = await readChatBadge(suPage);
    check(
      badge?.text.includes(`Lv.${STATUS_20.level} ${STATUS_20.levelName}`),
      `苏晚徽章文案「Lv.${STATUS_20.level} ${STATUS_20.levelName}」（实际「${badge?.text}」）`,
    );

    must(
      await waitGiftMessages(suPage, { count: 2, giftId: ROSE.id, own: "false" }),
      "苏晚聊天里两条玫瑰礼物卡片 data-own=false",
    );
    const receivedCards = await readGiftMessages(suPage);
    check(
      receivedCards.length === 2 && receivedCards.every((item) => item.giftId === ROSE.id),
      "苏晚侧礼物卡片均为玫瑰（2 条）",
    );
    check(
      receivedCards.some((item) => item.text.includes(GIFT_NOTE_TEXT)),
      `苏晚收到的玫瑰卡片含祝福语「${GIFT_NOTE_TEXT}」`,
    );
    await screenshot(suPage, "05-recipient.png");

    await openGiftBox(suPage, { targetUserId: LIN.id });
    const box = await readGiftBox(suPage);
    check(box.visible, "苏晚礼物弹窗打开");
    check(
      box.selectedFriend?.userId === LIN.id,
      `苏晚弹窗预选林一（data-selected=${box.selectedFriend?.selectedRaw ?? "缺失"}）`,
    );
    check(
      box.friendItems.find((item) => item.userId === LIN.id)?.selectedRaw === "true",
      '苏晚弹窗林一好友行 data-selected="true"',
    );
    const historyReady = await suPage
      .waitForFunction(
        () => document.querySelectorAll('[data-testid="gift-history-item"]').length >= 2,
        null,
        { timeout: 10_000 },
      )
      .then(() => true)
      .catch(() => false);
    check(historyReady, "苏晚礼物弹窗最近礼物出现 2 条");
    const suBox = await readGiftBox(suPage);
    check(
      suBox.historyItems.length === 2 &&
        suBox.historyItems.every((item) => item.direction === "received"),
      `苏晚礼物历史 2 条且全部 data-direction=received（实际 ${suBox.historyItems.map((item) => item.direction).join(",")}）`,
    );
    check(
      suBox.historyItems.every((item) => item.text.includes(ROSE.name)),
      "苏晚礼物历史内容均为玫瑰",
    );
    check(!suBox.historyEmpty, "有历史时不显示 gift-history-empty");
    check(
      suBox.balance === suCoinsBefore.balance,
      `收礼不改变苏晚余额（${suCoinsBefore.balance}，实际 ${suBox.balance}）`,
    );
    await closeGiftBox(suPage);

    const suSummary = await giftSummaryOf(suAuth.token);
    const pairSu = (suSummary.friends ?? []).find((friend) => friend.userId === LIN.id);
    check(
      pairSu?.total === STATUS_20.total && pairSu?.level === STATUS_20.level,
      `API 苏晚视角亲密度 total=${STATUS_20.total} / level=${STATUS_20.level}`,
    );
    check(
      suSummary.sentCount === 0 && suSummary.receivedCount === 2,
      `API 苏晚送出 0 / 收到 2（实际 ${suSummary.sentCount}/${suSummary.receivedCount}）`,
    );
    check(
      suSummary.recent?.length === 2 &&
        suSummary.recent.every((item) => item.direction === "received"),
      "API 苏晚 recent 2 条均为 received",
    );
    const suCoinsAfter = await coinSummaryOf(suAuth.token);
    check(
      suCoinsAfter.balance === suCoinsBefore.balance,
      `API 苏晚余额不受收礼影响（${suCoinsAfter.balance}）`,
    );
    const suFriend = await giftFriendDetailOf(suAuth.token, LIN.id);
    check(
      suFriend.friend?.total === STATUS_20.total &&
        suFriend.records?.length === 2 &&
        suFriend.records.every((item) => item.direction === "received"),
      "API 苏晚 friend detail：total=20、2 条 received",
    );
  });

  /* ── 6. 金币明细：「送出礼物 −50」 ─────────────────────────────────── */
  await section("6. 林一金币中心明细出现「送出礼物 −50」", async () => {
    must(Boolean(linPage), "林一页面已就绪（§1）");
    await closeGiftBox(linPage);
    must(await openCoinCenter(linPage), "打开林一金币中心");
    const expectedBalance = balanceBeforeFirstSend - ROSE.price * 2;
    check(
      await waitSelectorNumber(linPage, SEL.coinBalanceValue, expectedBalance),
      `金币中心余额 = ${expectedBalance}（实际「${await readText(linPage, SEL.coinBalanceValue)}」）`,
    );
    const txReady = await linPage
      .waitForFunction(
        () =>
          [...document.querySelectorAll('[data-testid="coin-tx-item"]')].filter((node) =>
            (node.textContent ?? "").includes("送出礼物"),
          ).length >= 2,
        null,
        { timeout: 12_000 },
      )
      .then(() => true)
      .catch(() => false);
    check(txReady, "金币明细出现 ≥2 条「送出礼物」流水");
    const txItems = await readCoinTxItems(linPage);
    const giftTxItems = txItems.filter((item) => item.text.includes("送出礼物"));
    check(giftTxItems.length >= 2, `「送出礼物」流水 ${giftTxItems.length} 条`);
    check(
      giftTxItems.every((item) => item.text.includes("-50")),
      `每条「送出礼物」流水金额均为 −50（实际 ${JSON.stringify(giftTxItems.map((item) => item.text.slice(0, 80)))}）`,
    );
    check(
      giftTxItems.some((item) => item.text.includes(ROSE.name) && item.text.includes(SU.name)),
      "「送出礼物」流水明细含礼物名 玫瑰 与收礼人 苏晚",
    );
    if (giftTxItems.length > 0) {
      await linPage
        .locator(SEL.coinTxItem)
        .filter({ hasText: "送出礼物" })
        .first()
        .scrollIntoViewIfNeeded()
        .catch(() => undefined);
    }
    await linPage.waitForTimeout(400);
    await screenshot(linPage, "06-coin-tx.png");
    await closeCoinCenter(linPage);
  });

  /* ── 7. API 边界：非好友 / 自己 / AI 助手 / 无好友 summary ────────── */
  await section("7. API 边界：非好友 400 / 给自己 400 / 给 AI 助手 400 / 无好友 summary", async () => {
    const stranger = await createApiAccount("礼物路人");
    note(`边界用例路人账号：${stranger.phone} → ${stranger.id}`);

    const sendGiftApi = (token, body) =>
      apiRaw("/api/gifts/send", { method: "POST", token, body });

    const nonFriend = await sendGiftApi(linAuth.token, {
      toUserId: stranger.id,
      giftId: ROSE.id,
    });
    check(
      nonFriend.status === 400 && nonFriend.data?.error === ERROR_COPY.notFriend,
      `林一 → 非好友（路人）：400「${ERROR_COPY.notFriend}」（实际 ${nonFriend.status} ${JSON.stringify(nonFriend.data)}）`,
    );

    const suToChen = await sendGiftApi(suAuth.token, {
      toUserId: CHEN.id,
      giftId: ROSE.id,
    });
    check(
      suToChen.status === 400 && suToChen.data?.error === ERROR_COPY.notFriend,
      `苏晚 → 陈默（种子账号间无单聊=非好友）：400「${ERROR_COPY.notFriend}」（实际 ${suToChen.status} ${JSON.stringify(suToChen.data)}）`,
    );

    const selfGift = await sendGiftApi(linAuth.token, {
      toUserId: LIN.id,
      giftId: ROSE.id,
    });
    check(
      selfGift.status === 400 && selfGift.data?.error === ERROR_COPY.selfGift,
      `林一 → 自己：400「${ERROR_COPY.selfGift}」（实际 ${selfGift.status} ${JSON.stringify(selfGift.data)}）`,
    );

    const aiGift = await sendGiftApi(linAuth.token, {
      toUserId: AI_ASSISTANT_USER_ID,
      giftId: ROSE.id,
    });
    check(
      aiGift.status === 400 && aiGift.data?.error === ERROR_COPY.aiGift,
      `林一 → AI 助手：400「${ERROR_COPY.aiGift}」（实际 ${aiGift.status} ${JSON.stringify(aiGift.data)}）`,
    );

    const nonFriendDetail = await apiRaw(`/api/gifts/friends/${encodeURIComponent(stranger.id)}`, {
      token: linAuth.token,
    });
    check(
      nonFriendDetail.status === 400 && nonFriendDetail.data?.error === ERROR_COPY.friendDetail,
      `林一查非好友亲密度：400「${ERROR_COPY.friendDetail}」（实际 ${nonFriendDetail.status} ${JSON.stringify(nonFriendDetail.data)}）`,
    );

    const emptySummary = await giftSummaryOf(stranger.token);
    check(
      Array.isArray(emptySummary.friends) &&
        emptySummary.friends.length === 0 &&
        Array.isArray(emptySummary.recent) &&
        emptySummary.recent.length === 0 &&
        emptySummary.sentCount === 0 &&
        emptySummary.receivedCount === 0,
      `无好友账号 gift summary 正常返回空列表（friends=${emptySummary.friends?.length} / recent=${emptySummary.recent?.length}）`,
    );
    check(
      emptySummary.dailyCap === GIFT_DAILY_CAP,
      `gift summary dailyCap = ${GIFT_DAILY_CAP}（实际 ${emptySummary.dailyCap}）`,
    );

    const linSummary = await giftSummaryOf(linAuth.token);
    check(
      linSummary.balance === balanceBeforeFirstSend - ROSE.price * 2,
      `边界失败请求不扣币（余额 ${linSummary.balance}）`,
    );

    // Lead 裁决（2026-11-12，契约 §6.2 #7 已改）：陈默是林一的好友（种子 c_chen_lin 是 direct 会话），
    // 「林一→陈默」不能当非好友用例；非好友用上面「新注册路人 / 苏晚→陈默（无单聊）」两个无歧义场景。
    // 林一↔陈默的详情实测只记 notes（不判失败），供 Lead 复核。
    const chenFromLin = await apiRaw(`/api/gifts/friends/${encodeURIComponent(CHEN.id)}`, {
      token: linAuth.token,
    });
    const chenFromSu = await apiRaw(`/api/gifts/friends/${encodeURIComponent(CHEN.id)}`, {
      token: suAuth.token,
    });
    note(
      `陈默口径（Lead 已裁决为林一好友、契约 §6.2 #7 已改）：` +
        `林一→陈默详情 ${chenFromLin.status}（${chenFromLin.data?.error ?? "OK"}）；` +
        `苏晚→陈默详情 ${chenFromSu.status}（${chenFromSu.data?.error ?? "OK"}）。` +
        `非好友 400 已用「路人 / 苏晚→陈默」覆盖，此处只记录不判定。`,
    );
  });

  /* ── 8. 390×844 深色手机：单栏 / 不横向溢出 / 触控高度 ────────────── */
  await section("8. 390×844 深色手机：礼物弹窗单栏、不横向溢出、触控高度 ≥36px、可读", async () => {
    const created = await newBrowserPage("林一-手机深色", {
      token: linAuth.token,
      viewport: { width: 390, height: 844 },
      mobile: true,
      storage: { "paopao-appearance": "dark" },
    });
    const mobilePage = created.page;
    await gotoApp(mobilePage);
    await waitShell(mobilePage);
    await waitConversationList(mobilePage);
    const resolved = await mobilePage.evaluate(() =>
      document.documentElement.getAttribute("data-resolved-appearance"),
    );
    check(resolved === "dark", `深色主题生效（data-resolved-appearance=${resolved}）`);

    await ensureChatOpen(mobilePage, SU.name);
    await openGiftBox(mobilePage, { targetUserId: SU.id, label: "手机端礼物弹窗" });
    // 选中玫瑰，让送出按钮进入可用态（也带出对比度可测的文字）。
    await selectGiftItem(mobilePage, ROSE.id);
    await mobilePage.waitForTimeout(400);

    const layout = await readGiftBoxLayout(mobilePage);
    check(
      layout.docScrollWidth <= layout.viewport + 1,
      `手机端页面不横向溢出（scrollWidth=${layout.docScrollWidth} ≤ ${layout.viewport}）`,
    );
    check(
      Boolean(layout.rects.box) &&
        layout.rects.box.left >= -1 &&
        layout.rects.box.right <= layout.viewport + 1,
      `礼物弹窗不超出视口（box ${layout.rects.box?.left}..${layout.rects.box?.right}）`,
    );
    check(
      layout.boxScrollWidth !== null &&
        layout.boxClientWidth !== null &&
        layout.boxScrollWidth <= layout.boxClientWidth + 2,
      `礼物弹窗内部不横向滚动（scrollWidth=${layout.boxScrollWidth} ≤ clientWidth=${layout.boxClientWidth}）`,
    );
    for (const key of ["grid", "note", "balance", "send", "history"]) {
      const rect = layout.rects[key];
      check(
        Boolean(rect) && rect.left >= -1 && rect.right <= layout.viewport + 1,
        `手机端 ${key} 在视口内（${rect ? `${Math.round(rect.left)}..${Math.round(rect.right)}` : "缺失"}）`,
      );
    }
    check(
      (layout.sendHeight ?? 0) >= 36,
      `手机端 gift-send 触控高度 ≥36px（实际 ${layout.sendHeight}）`,
    );
    check(
      (layout.friendItemHeight ?? 0) >= 36,
      `手机端 gift-friend-item 触控高度 ≥36px（实际 ${layout.friendItemHeight}）`,
    );
    // 单栏：好友列表与礼物网格同时可见时必须上下堆叠（不是左右两栏）。
    const friendRect = layout.rects.friendList;
    const gridRect = layout.rects.grid;
    if (friendRect && gridRect && friendRect.height > 0 && gridRect.height > 0) {
      check(
        gridRect.top >= friendRect.bottom - 8 || gridRect.width >= (layout.rects.box?.width ?? 0) * 0.9,
        `手机端礼物弹窗单栏（friendList.bottom=${Math.round(friendRect.bottom)}, grid.top=${Math.round(gridRect.top)}）`,
      );
    } else {
      note("手机端好友列表或礼物网格不可见（先选人再选礼的单栏交互），跳过堆叠几何断言");
    }
    if (layout.overflowing.length > 0) {
      warn(`礼物弹窗内有元素超出视口（可能为装饰元素）：${JSON.stringify(layout.overflowing)}`);
    }

    // Lead 2026-11-12 手机 footer 视觉修复（CSS only）回归断言：
    // 余额独占一行不截断、「关闭」单行、footer 不溢出、两个按钮 ≥36px。
    const footer = layout.footer ?? {};
    const footBalance = footer.balance;
    const footClose = footer.close;
    const footRow = footer.row;
    const expectedBalanceText = formatCoin(balanceBeforeFirstSend - ROSE.price * 2);
    check(
      Boolean(footBalance) &&
        footBalance.scrollWidth <= footBalance.clientWidth + 1 &&
        footBalance.text.includes(expectedBalanceText) &&
        footBalance.text.includes("泡泡币"),
      `手机端余额完整不截断（「${footBalance?.text ?? "缺失"}」，期望含 ${expectedBalanceText} 泡泡币；` +
        `scrollWidth=${footBalance?.scrollWidth} ≤ clientWidth=${footBalance?.clientWidth}）`,
    );
    check(
      Boolean(footBalance && footRow) && footBalance.rect.width >= footRow.rect.width * 0.9,
      `手机端余额独占一行（余额宽 ${Math.round(footBalance?.rect?.width ?? -1)} / footer 行宽 ${Math.round(footRow?.rect?.width ?? -1)}）`,
    );
    check(
      Boolean(footClose) &&
        footClose.scrollHeight <= footClose.clientHeight + 1 &&
        footClose.whiteSpace === "nowrap",
      `手机端「关闭」按钮单行显示（scrollHeight=${footClose?.scrollHeight} ≤ clientHeight=${footClose?.clientHeight}，` +
        `white-space=${footClose?.whiteSpace}）`,
    );
    check(
      (footClose?.rect?.height ?? 0) >= 36,
      `手机端「关闭」按钮触控高度 ≥36px（实际 ${footClose?.rect?.height}）`,
    );
    check(
      Boolean(footRow) && footRow.rect.left >= -1 && footRow.rect.right <= layout.viewport + 1,
      `手机端 footer 不溢出视口（${footRow ? `${Math.round(footRow.rect.left)}..${Math.round(footRow.rect.right)}` : "缺失"}）`,
    );
    const buttonsTop = Math.min(
      footClose?.rect?.top ?? Number.POSITIVE_INFINITY,
      layout.rects.send?.top ?? Number.POSITIVE_INFINITY,
    );
    check(
      Boolean(footBalance) &&
        Number.isFinite(buttonsTop) &&
        footBalance.rect.bottom <= buttonsTop + 2,
      `手机端余额在按钮上一行（余额 bottom=${Math.round(footBalance?.rect?.bottom ?? -1)} / 按钮 top=${Math.round(buttonsTop)}）`,
    );

    const contrasts = await readContrast(mobilePage, [
      SEL.send,
      SEL.balance,
      SEL.level,
      `${SEL.giftItem}[data-gift-id="rose"]`,
    ]);
    for (const item of contrasts) {
      if (!item.found) {
        check(false, `深色对比度：找不到 ${item.selector}`);
        continue;
      }
      check(
        (item.ratio ?? 0) >= 3,
        `深色下可读：${item.selector} 对比度 ${item.ratio}:1（≥3，「${item.text}」）`,
      );
    }
    await mobilePage.waitForTimeout(600);
    await screenshot(mobilePage, "07-mobile-dark.png");
  });

  /* ── 9. 零报错 / 截图 / 发送次数 ──────────────────────────────────── */
  console.log("\n── 9. 零报错 / 截图 / 发送次数 ──");
  check(
    pageErrors.length === 0,
    `全程 0 pageerror / 0 非预期 console.error（实际 ${pageErrors.length} 条）` +
      (pageErrors.length ? `：\n${pageErrors.slice(0, 12).join("\n")}` : ""),
  );
  const expectedShots = [
    "01-chat-badge.png",
    "02-gift-box.png",
    "03-gift-message.png",
    "04-level-up.png",
    "05-recipient.png",
    "06-coin-tx.png",
    "07-mobile-dark.png",
  ];
  check(
    expectedShots.every((name) => shots.some((shot) => shot.endsWith(name))),
    `截图齐全（应输出 ${expectedShots.join(" / ")}，实际 ${shots.length} 张）`,
  );
  check(shots.length >= expectedShots.length, `截图数量 ≥${expectedShots.length}（实际 ${shots.length}）`);
  for (const name of expectedShots) {
    const target = path.join(shotsDir, name);
    if (!existsSync(target)) {
      check(false, `截图文件存在：${path.join(shotsRelDir, name)}`);
      continue;
    }
    const info = await stat(target);
    check(info.size > 10_000, `截图非空：${path.join(shotsRelDir, name)}（${Math.round(info.size / 1024)}KB）`);
  }
  check(
    linPage?.__giftSendPosts === 2,
    `林一页全程只发 2 次 POST /api/gifts/send（实际 ${linPage?.__giftSendPosts}）`,
  );
  check(
    (await giftSummaryOf(suAuth.token)).balance === suCoinsBefore.balance,
    "收礼侧余额全程不变（收礼不产生金币流水）",
  );
} catch (error) {
  fatalError = error;
  console.error(`\n✘ 验证流程中断：${error.message}`);
  if (error.stack) console.error(error.stack.split("\n").slice(0, 10).join("\n"));
  // 失败现场截图（文件名同样在 shots/gift-intimacy 允许范围内）。
  for (const [label, page] of livePages) {
    try {
      if (page.isClosed()) continue;
      const safeLabel = String(label).replace(/[^\w.-]+/g, "-");
      await page.screenshot({
        path: path.join(shotsDir, `failure-${safeLabel}.png`),
        animations: "disabled",
      });
    } catch {
      /* 截图失败不影响结论 */
    }
  }
} finally {
  for (const context of contexts) {
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  await stopOwnServer(server);

  const ok = fatalError === null && failures.length === 0;
  if (ok) await cleanupDatabase();

  const summary = {
    generatedAt: new Date().toISOString(),
    ok,
    fatalError: fatalError ? String(fatalError.message ?? fatalError) : null,
    checks: checks.length,
    failures,
    warnings,
    notes,
    checkNames: checks,
    screenshots: shots,
    pageErrors,
    base,
    port: PORT,
    db: externalServer ? null : path.relative(rootDir, dbPath),
    dbKept: !ok && !externalServer,
    staticDir: path.relative(rootDir, staticDir),
    externalServer,
    giftSendPosts: linPage?.__giftSendPosts ?? null,
  };
  await writeFile(summaryPath, JSON.stringify(summary, null, 2)).catch(() => undefined);

  console.log(
    `\n${ok ? "✔ 全部通过" : "✘ 未通过"}：${checks.length} 项通过 / ${failures.length} 项失败，` +
      `截图 ${shots.length} 张，页面错误 ${pageErrors.length} 条`,
  );
  console.log(`  结果摘要：${path.relative(rootDir, summaryPath)}`);
  if (notes.length > 0) console.log(`\n· 备注 ${notes.length} 条：\n${notes.join("\n")}`);
  if (warnings.length > 0) console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  if (failures.length > 0) console.log(`\n✘ 失败 ${failures.length} 条：\n${failures.join("\n")}`);
  if (pageErrors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n${pageErrors.join("\n")}`);
  }
  if (!ok) process.exitCode = 1;
}
