/**
 * 好友送礼附赠泡泡币 · 独立端到端验收
 *
 * 契约：dsh-scratchpad/gift-coin-transfer-contract.md
 *   §七 冻结 data-testid / §九 E2E 要求
 * 规则唯一来源：shared/gifts.ts（GIFT_COIN_MIN / MAX / DAILY_CAP + validateGiftCoinAmount）
 *              shared/coins.ts（COIN_FRIEND_GIFT_REASON → 文案「好友互赠」）
 *   —— 脚本里的金额上限 / 校验文案 / 亲密度全部从 shared 计算，不另抄一份。
 *
 * 覆盖（契约 §九 逐条）：
 *  0. 独立服务（端口 18949 / 独立构建目录 / 全新 DB）+ 林一/苏晚/审核员登录 + 审核员充 3000；
 *  1. 林一 → 苏晚单聊 → chat-gift-button → 礼物弹窗出现 gift-coin-field 空态
 *     （label / input 属性 / hint / remaining / total / 无内联错误）；
 *  2. 选玫瑰(50) + 附赠 520 → gift-coin-total「共需 570」/ gift-coin-remaining 正确 →
 *     送出 → toast 含「附赠 520」/ 聊天卡片 gift-message-coins data-coin-amount=520 /
 *     余额 −570 / 最近礼物徽章 gift-history-coin=520 / 附赠输入清空 / 亲密度只 +10；
 *  3. 苏晚第二 context：同一礼物卡片显示附赠 520（用她自定义的币名）、data-own 相反 →
 *     金币中心余额 +520、明细「好友互赠 +520」「来自好友「林一」的礼物附赠」；
 *  4. API 边界：附赠 1315 / -1 / 1.5 / "abc" → 400 且余额与礼物数不变；
 *     非好友 / 自己 / AI 助手 → 400；余额不足（礼物价够、附赠不够）→ 402 且整笔回滚；
 *  5. 不附赠回归：省略 coinAmount 的普通送礼 toast / 余额 / 卡片 / 最近礼物与旧行为一致；
 *  6. 每日限额：再送 794（520+794=1314）→ 再送 1 → 400「今天最多赠送 1314 泡泡币，明天再来吧」；
 *     另用第三个好友验证收礼方「对方今天收到的泡泡币已达上限」；
 *  7. 390×844 深色手机：附赠输入可见、无横向溢出、gift-send ≥40px、附赠区块/卡片徽章对比度 ≥3；
 *  8. 0 pageerror / 0 非预期 console.error、截图齐全、输出 summary JSON、失败 exit 1。
 *
 * 自带独立服务生命周期（不碰 18947 / 18948 等已有端口）：
 *  - 端口默认 18949（GC_PORT 覆盖），启动前先结束自己端口上的旧进程；
 *  - 独立构建目录 .cache/gift-coins-verify（缺 index.html 时自动构建；GC_REBUILD=1 强制重建）；
 *  - 全新 DB .data/gift-coins-e2e.db，spawn `node server/src/index.ts`；
 *  - 跑完关闭浏览器 / 服务；成功时删除自己的 DB（失败保留现场便于排查）。
 *
 * Usage（仓库根目录）：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-gift-coins.mjs
 *
 * 可选 env：
 *   GC_PORT / BASE_URL / GC_EXTERNAL_SERVER=1（接已有服务，不 spawn）/ GC_STATIC_DIR /
 *   GC_DB_PATH / GC_LOG_DIR / GC_REBUILD=1 / GC_SKIP_BUILD=1 / GC_KEEP_DB=1
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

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
  giftById,
  intimacyStatus,
  GIFT_DAILY_CAP,
  GIFT_COIN_MIN,
  GIFT_COIN_MAX,
  GIFT_COIN_DAILY_CAP,
  validateGiftCoinAmount,
  parseGiftMessageContent,
  giftMessageSummary,
} = await import("../shared/gifts.ts");
const {
  COIN_FRIEND_GIFT_REASON,
  COIN_NEW_USER_GIFT,
  coinReasonLabel,
} = await import("../shared/coins.ts");

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.GC_PORT ?? 18949);
const externalServer = process.env.GC_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const staticDir = path.resolve(process.env.GC_STATIC_DIR ?? ".cache/gift-coins-verify");
const dbPath = path.resolve(process.env.GC_DB_PATH ?? ".data/gift-coins-e2e.db");
const logDir = path.resolve(process.env.GC_LOG_DIR ?? ".cache/gift-coins-verify-logs");
const serverLogPath = path.join(logDir, "e2e-gift-coins-server.log");
const summaryPath = path.join(logDir, "e2e-summary.json");
const shotsRelDir = path.join("shots", "gift-coins");
const shotsDir = path.resolve(shotsRelDir);

const PAGE_TIMEOUT = 30_000;
const ACTION_TIMEOUT = 20_000;

/* 契约 §九 指定的演示 / 种子账号（seedIfEmpty + seedAdminIfMissing 保证存在）。 */
const LIN = { id: "u_lin", phone: "13800000001", name: "林一" };
const SU = { id: "u_su", phone: "13800000002", name: "苏晚" };
const ADMIN = { id: "u_admin", phone: "13800000004", name: "泡泡审核" };
const AI_ASSISTANT_USER_ID = "u_ai_assistant";
const DEMO_CODE = "123456";

/* 契约 §九：审核员给林一充 3000 泡泡币（不扣审核员余额）。 */
const RECHARGE_AMOUNT = 3000;
const RECHARGE_NOTE = "送礼附赠验收充值";

/* 契约 §九 主链路：玫瑰(50) + 附赠 520 = 共需 570。 */
const ROSE = giftById("rose");
const DAISY = giftById("daisy");
const CANDY = giftById("candy");
const COIN_GIFT = 520;
const ROSE_TOTAL = ROSE.price + COIN_GIFT; // 570
/** 520 送出后当天还能送出的附赠 = 1314 − 520 = 794。 */
const REMAINING_AFTER_MAIN = GIFT_COIN_DAILY_CAP - COIN_GIFT;

/* 契约 §五：校验文案直接从 shared 纯函数取（唯一事实来源）。 */
const COIN_VALIDATION = Object.freeze({
  overMax: validateGiftCoinAmount(GIFT_COIN_MAX + 1),
  negative: validateGiftCoinAmount(-1),
  fraction: validateGiftCoinAmount(1.5),
  text: validateGiftCoinAmount("abc"),
});
for (const [key, value] of Object.entries(COIN_VALIDATION)) {
  if (!value) {
    throw new Error(
      `shared/gifts.ts 的 validateGiftCoinAmount 没有返回「${key}」的错误文案，` +
        `契约 §五 可能还没落地，无法继续验收`,
    );
  }
}

/* 契约 §4.3 冻结文案（不在 shared 里的那几条）。 */
const ERROR_COPY = Object.freeze({
  notFriend: "只能给好友送礼物",
  selfGift: "不能给自己送礼物",
  aiGift: "不能给 AI 助手送礼物",
  /* §4.3 #12 */
  dailySenderCap: `今天最多赠送 ${GIFT_COIN_DAILY_CAP} 泡泡币，明天再来吧`,
  /* §4.3 #13 */
  dailyRecipientCap: "对方今天收到的泡泡币已达上限，明天再送吧",
  /* 共享流水 reason 文案（§3.1） */
  friendGiftLabel: "好友互赠",
});

/* 收礼人的自定义币名：验证契约 §7.2「礼物卡片用收礼人自己的 coinName」。 */
const SU_COIN_NAME = "星星币";
/** 苏晚收礼后卡片上应有的附赠副行文案（币名在运行期再对齐一次）。 */
let suCoinName = SU_COIN_NAME;

/* 契约 §七 冻结的 data-testid（勿改名）。 */
const SEL = Object.freeze({
  /* 礼物弹窗（既有） */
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
  intimacyTotal: '[data-testid="gift-intimacy-total"]',
  intimacyLevel: '[data-testid="gift-intimacy-level"]',
  intimacyProgress: '[data-testid="gift-intimacy-progress"]',
  intimacyRemaining: '[data-testid="gift-today-remaining"]',
  history: '[data-testid="gift-history"]',
  historyItem: '[data-testid="gift-history-item"]',
  historyEmpty: '[data-testid="gift-history-empty"]',
  empty: '[data-testid="gift-empty"]',
  /* 礼物弹窗 · 附赠泡泡币（本次新增，契约 §7.1） */
  coinField: '[data-testid="gift-coin-field"]',
  coinLabel: '[data-testid="gift-coin-label"]',
  coinAmount: '[data-testid="gift-coin-amount"]',
  coinHint: '[data-testid="gift-coin-hint"]',
  coinRemaining: '[data-testid="gift-coin-remaining"]',
  coinError: '[data-testid="gift-coin-error"]',
  coinTotal: '[data-testid="gift-coin-total"]',
  historyCoin: '[data-testid="gift-history-coin"]',
  /* 聊天页 */
  chat: '[data-testid="chat"]',
  chatGiftButton: '[data-testid="chat-gift-button"]',
  chatBadge: '[data-testid="chat-intimacy-badge"]',
  giftMessage: '[data-testid="gift-message"]',
  messageCoins: '[data-testid="gift-message-coins"]',
  /* 金币中心（既有 testid） */
  coinCapsule: '[data-testid="coin-balance"]',
  coinCenter: '[data-testid="coin-center"]',
  coinCenterClose: '[data-testid="coin-center-close"]',
  coinBalanceValue: '[data-testid="coin-balance-value"]',
  coinTxItem: '[data-testid="coin-tx-item"]',
  coinTxList: '[data-testid="coin-tx-list"]',
});

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const failures = [];
const warnings = [];
const notes = [];
const pageErrors = [];
const shots = [];
const groupStats = new Map();
let currentGroup = "(未分组)";

function groupOf(title) {
  if (!groupStats.has(title)) groupStats.set(title, { title, passed: 0, failed: 0 });
  return groupStats.get(title);
}

function check(condition, name, detail) {
  const group = groupOf(currentGroup);
  if (condition) {
    checks.push(name);
    group.passed += 1;
    console.log(`  ✔ ${name}`);
    return true;
  }
  const message = detail ? `${name}（${detail}）` : name;
  failures.push(message);
  group.failed += 1;
  console.log(`  ✘ ${message}`);
  return false;
}

/** 关键前置：不满足就抛错，由 section() 捕获后跳过本组后续断言（避免级联噪音）。 */
function must(condition, name, detail) {
  if (!condition) throw new Error(detail ? `${name}（${detail}）` : name);
  checks.push(name);
  groupOf(currentGroup).passed += 1;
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
  currentGroup = title;
  groupOf(title);
  console.log(`\n── ${title} ──`);
  try {
    await fn();
  } catch (error) {
    const message = `${title} 执行异常：${error instanceof Error ? error.message : String(error)}`;
    failures.push(message);
    groupOf(title).failed += 1;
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

/** 计数 / 金额文字比较时忽略空白与千分位（"1,314" → "1314"）。 */
function compact(value) {
  return String(value ?? "").replace(/\s+/g, "").replace(/,/g, "");
}

function firstNumber(text) {
  const match = /(\d[\d,]*)/.exec(String(text ?? ""));
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/** 和客户端一致的千分位格式化（礼物面板 / 金币中心）。 */
const coinNumberFormat = new Intl.NumberFormat("zh-CN");
function formatCoin(value) {
  return coinNumberFormat.format(Math.round(Number(value) || 0));
}

/** favicon / 被动取消 / 负向 4xx 的 Failed to load resource 不算功能报错。 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  if (/net::ERR_ABORTED/i.test(text)) return true;
  // 负向用例会让浏览器打印「Failed to load resource: ... status of 4xx」，
  // 契约 §九 明确视为正常；5xx 仍然算错误。
  if (/Failed to load resource/i.test(text) && /status of 4\d\d/i.test(text)) return true;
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

/** 独立构建目录缺 index.html 时自动构建；GC_REBUILD=1 强制重建。 */
function ensureBuild() {
  const indexHtml = path.join(staticDir, "index.html");
  const relativeOut = path.relative(rootDir, staticDir);
  if (process.env.GC_SKIP_BUILD === "1") {
    if (!existsSync(indexHtml)) throw new Error(`GC_SKIP_BUILD=1 但构建产物不存在：${relativeOut}/index.html`);
    console.log(`  跳过构建，复用 ${relativeOut}/index.html（GC_SKIP_BUILD=1）`);
    return;
  }
  if (existsSync(indexHtml) && process.env.GC_REBUILD !== "1") {
    console.log(`  复用已有构建产物：${relativeOut}/（GC_REBUILD=1 可强制重建）`);
    return;
  }
  console.log(`  构建前端 → BUILD_OUT=${relativeOut}（首次构建 / GC_REBUILD=1）`);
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
    if (!(await isServerUp(base))) throw new Error(`GC_EXTERNAL_SERVER=1 但 ${base} 不可用`);
    console.log(`  使用已有服务 ${base}（GC_EXTERNAL_SERVER=1，不 spawn）`);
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
  if (process.env.GC_KEEP_DB === "1") {
    note(`GC_KEEP_DB=1：保留 DB ${path.relative(rootDir, dbPath)}`);
    return;
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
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

/** 通过 API 注册账号（只用于边界用例的前置数据：路人 / 余额不足 / 收礼上限）。 */
async function createApiAccount(name) {
  accountSeq += 1;
  const phone = `199${String(Date.now()).slice(-6)}${String(accountSeq).padStart(2, "0")}`;
  const password = `verify-gift-coin-${accountSeq}`;
  const data = await api("/api/auth/register", {
    method: "POST",
    body: { phone, name, password },
  });
  if (!data?.token || !data?.user) throw new Error(`API 注册失败 ${name}: ${JSON.stringify(data)}`);
  return { phone, password, name, token: data.token, user: data.user, id: data.user.id };
}

const coinSummaryOf = (token) => api("/api/coins/summary", { token });
const coinTxOf = (token) => api("/api/coins/transactions", { token });
const giftSummaryOf = (token) => api("/api/gifts/summary", { token });
const giftFriendDetailOf = (token, friendId) =>
  api(`/api/gifts/friends/${encodeURIComponent(friendId)}`, { token });
const sendGiftApi = (token, body) =>
  apiRaw("/api/gifts/send", { method: "POST", token, body });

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
 * 送礼附赠验收只关心礼物 / 互赠扣费，心跳统一降级成 awarded:false，客户端会完全忽略该响应。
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

/** 等任意一个 toast 文案匹配 pattern，返回匹配到的那条（失败返回空串）。 */
async function waitToast(page, pattern, timeout = 10_000) {
  try {
    const handle = await page.waitForFunction(
      ({ source }) => {
        const found = [...document.querySelectorAll(".toast")]
          .map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim())
          .filter((text) => text.length > 0 && new RegExp(source).test(text));
        return found.length > 0 ? found[found.length - 1] : false;
      },
      { source: pattern.source },
      { timeout },
    );
    const text = await handle.jsonValue();
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

/** 计算文字与其实际背景的对比度（深色可读性用，与 test-coin-gift.mjs 同算法）。 */
async function readContrast(page, selectors) {
  return page.evaluate((targets) => {
    /**
     * CSS 颜色 → {r,g,b,a}（0–255 / 0–1）。
     * Chrome 会把 `color-mix(in srgb, …)` 计算成 `color(srgb r g b / a)`（分量 0–1），
     * 附赠区块的强调色就是这么写的，所以两种序列化都要认。
     */
    function parseColor(raw) {
      const text = String(raw ?? "").trim();
      if (!text) return null;
      const rgbMatch = text.match(/^rgba?\(([^)]+)\)$/i);
      if (rgbMatch) {
        const parts = rgbMatch[1].split(/[,\s/]+/).filter(Boolean).map(Number);
        if (parts.length < 3 || parts.slice(0, 3).some((value) => !Number.isFinite(value))) return null;
        const alpha = parts.length > 3 ? parts[3] : 1;
        return { r: parts[0], g: parts[1], b: parts[2], a: Number.isFinite(alpha) ? alpha : 1 };
      }
      const srgbMatch = text.match(/^color\(srgb\s+([^)]+)\)$/i);
      if (srgbMatch) {
        const parts = srgbMatch[1].split(/[,\s/]+/).filter(Boolean).map(Number);
        if (parts.length < 3 || parts.slice(0, 3).some((value) => !Number.isFinite(value))) return null;
        const alpha = parts.length > 3 ? parts[3] : 1;
        return {
          r: Math.min(255, Math.max(0, parts[0] * 255)),
          g: Math.min(255, Math.max(0, parts[1] * 255)),
          b: Math.min(255, Math.max(0, parts[2] * 255)),
          a: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1,
        };
      }
      const hexMatch = text.match(/^#([0-9a-f]{3,8})$/i);
      if (hexMatch) {
        let hex = hexMatch[1];
        if (hex.length === 3 || hex.length === 4) hex = hex.split("").map((char) => char + char).join("");
        if (hex.length !== 6 && hex.length !== 8) return null;
        const value = Number.parseInt(hex.slice(0, 6), 16);
        const alpha = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
        if (!Number.isFinite(value)) return null;
        return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff, a: alpha };
      }
      return null;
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
        text: (node.value ?? node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
      });
    }
    return results;
  }, selectors);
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
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    };
    const rectOf = (element) => (element ? element.getBoundingClientRect().toJSON() : null);

    const box = document.querySelector('[data-testid="gift-box"]');
    const send = document.querySelector('[data-testid="gift-send"]');
    const errorNode = document.querySelector('[data-testid="gift-send-error"]');

    const friendItems = [...document.querySelectorAll('[data-testid="gift-friend-item"]')].map((node) => {
      const selectedRaw = node.getAttribute("data-selected");
      return {
        userId: node.getAttribute("data-user-id"),
        selectedRaw,
        selected: selectedRaw !== null && selectedRaw !== "false" && selectedRaw !== "0",
        text: norm(node),
      };
    });

    const historyItems = [...document.querySelectorAll('[data-testid="gift-history-item"]')].map((node) => {
      const badge = node.querySelector('[data-testid="gift-history-coin"]');
      return {
        direction: node.getAttribute("data-direction"),
        text: norm(node),
        coin: badge
          ? { amount: badge.getAttribute("data-coin-amount"), text: norm(badge) }
          : null,
      };
    });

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
      friendItems,
      selectedFriend: friendItems.find((item) => item.selected) ?? null,
      historyItems,
      historyCoinCount: historyItems.filter((item) => item.coin).length,
      historyEmpty: Boolean(document.querySelector('[data-testid="gift-history-empty"]')),
      empty: Boolean(document.querySelector('[data-testid="gift-empty"]')),
      box: rectOf(box),
      sendRect: rectOf(send),
    };
  });
}

/** 附赠泡泡币区块（契约 §7.1 的 7 个 testid）。 */
async function readCoinField(page) {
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
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    };
    const selectors = {
      field: '[data-testid="gift-coin-field"]',
      label: '[data-testid="gift-coin-label"]',
      input: '[data-testid="gift-coin-amount"]',
      hint: '[data-testid="gift-coin-hint"]',
      remaining: '[data-testid="gift-coin-remaining"]',
      error: '[data-testid="gift-coin-error"]',
      total: '[data-testid="gift-coin-total"]',
    };
    const nodes = {};
    const rects = {};
    for (const [key, selector] of Object.entries(selectors)) {
      const node = document.querySelector(selector);
      nodes[key] = node;
      rects[key] = node ? node.getBoundingClientRect().toJSON() : null;
    }
    const field = nodes.field;
    const input = nodes.input;
    const error = nodes.error;
    const total = nodes.total;
    return {
      fieldPresent: Boolean(field),
      fieldVisible: isShown(field),
      fieldRect: rects.field,
      fieldText: norm(field),
      labelText: norm(nodes.label),
      hintText: norm(nodes.hint),
      remainingText: norm(nodes.remaining),
      remainingNumber: numberIn(nodes.remaining),
      error: {
        present: Boolean(error),
        visible: isShown(error),
        text: norm(error),
        role: error?.getAttribute("role") ?? null,
      },
      total: {
        present: Boolean(total),
        visible: isShown(total),
        text: norm(total),
        number: numberIn(total),
      },
      input: input
        ? {
            present: true,
            visible: isShown(input),
            value: input.value ?? "",
            type: input.getAttribute("type"),
            min: input.getAttribute("min"),
            max: input.getAttribute("max"),
            step: input.getAttribute("step"),
            inputMode: input.getAttribute("inputmode") ?? input.getAttribute("inputMode"),
            placeholder: input.getAttribute("placeholder"),
            ariaLabel: input.getAttribute("aria-label"),
            disabled: Boolean(input.disabled),
            rect: rects.input,
            scrollWidth: input.scrollWidth,
            clientWidth: input.clientWidth,
          }
        : { present: false },
      rects,
    };
  });
}

async function waitCoinFieldReady(page, timeout = PAGE_TIMEOUT) {
  await page.waitForFunction(
    () => {
      const field = document.querySelector('[data-testid="gift-coin-field"]');
      if (!field) return false;
      const rect = field.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const input = document.querySelector('[data-testid="gift-coin-amount"]');
      const remaining = document.querySelector('[data-testid="gift-coin-remaining"]');
      const total = document.querySelector('[data-testid="gift-coin-total"]');
      return (
        Boolean(input) &&
        (remaining?.textContent ?? "").trim().length > 0 &&
        Boolean(total)
      );
    },
    null,
    { timeout },
  );
}

async function waitCoinAmount(page, expected, timeout = 10_000) {
  try {
    await page.waitForFunction(
      (value) => document.querySelector('[data-testid="gift-coin-amount"]')?.value === value,
      String(expected),
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function fillCoinAmount(page, value) {
  const input = page.locator(SEL.coinAmount).first();
  await input.waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
  await input.fill(String(value));
  await page.waitForTimeout(250);
  return input.inputValue().catch(() => "");
}

async function clearCoinAmount(page) {
  return fillCoinAmount(page, "");
}

async function waitCoinTotal(page, expected, timeout = 12_000) {
  return waitSelectorNumber(page, SEL.coinTotal, expected, timeout);
}

/** 等 gift-coin-remaining 变成期望值；expected=0 时也接受「已用完」文案。 */
async function waitCoinRemaining(page, expected, timeout = 12_000) {
  try {
    await page.waitForFunction(
      ({ expected: value }) => {
        const node = document.querySelector('[data-testid="gift-coin-remaining"]');
        const text = (node?.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!text) return false;
        if (value === 0) return /用完|0\s*\/\s*1,?314/.test(text);
        const match = /(\d[\d,]*)/.exec(text);
        return Boolean(match) && Number(match[1].replace(/,/g, "")) === value;
      },
      { expected },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function readGiftCards(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll('[data-testid="gift-message"]')].map((node) => {
      const coins = node.querySelector('[data-testid="gift-message-coins"]');
      return {
        giftId: node.getAttribute("data-gift-id"),
        own: node.getAttribute("data-own"),
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
        coins: coins
          ? {
              amount: coins.getAttribute("data-coin-amount"),
              text: (coins.textContent ?? "").replace(/\s+/g, " ").trim(),
            }
          : null,
      };
    });
  });
}

async function waitGiftCards(page, { count, giftId, own, timeout = 12_000 }) {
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

/** 等某张礼物卡片出现附赠副行（data-coin-amount = amount；可选再等副行文案含 text）。 */
async function waitGiftCardCoins(page, { giftId, own, amount, text, timeout = 12_000 }) {
  try {
    await page.waitForFunction(
      ({ giftId: expectedGiftId, own: expectedOwn, amount: expectedAmount, text: expectedText }) => {
        return [...document.querySelectorAll('[data-testid="gift-message"]')].some((node) => {
          if (expectedGiftId && node.getAttribute("data-gift-id") !== expectedGiftId) return false;
          if (expectedOwn && node.getAttribute("data-own") !== expectedOwn) return false;
          const badge = node.querySelector('[data-testid="gift-message-coins"]');
          if (!badge) return false;
          if (badge.getAttribute("data-coin-amount") !== String(expectedAmount)) return false;
          if (expectedText && !(badge.textContent ?? "").includes(expectedText)) return false;
          return true;
        });
      },
      { giftId, own, amount, text },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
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
  // 契约 §7.1：附赠区块要等礼物总览 / 今日剩余快照落定。
  await waitCoinFieldReady(page, timeout);
  await page.waitForTimeout(250);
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

async function selectGiftItem(page, giftId) {
  const locator = page.locator(`${SEL.giftItem}[data-gift-id="${giftId}"]`).first();
  await locator.waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  await locator.click({ timeout: ACTION_TIMEOUT });
  await page.waitForTimeout(300);
  return locator;
}

/** 把附赠区块滚进视口（截图 / 布局断言前调用）。 */
async function scrollCoinFieldIntoView(page) {
  await page.locator(SEL.coinField).first().scrollIntoViewIfNeeded().catch(() => undefined);
  await page.waitForTimeout(300);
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

async function waitCoinTxWith(page, { label, amount, timeout = 12_000 }) {
  try {
    await page.waitForFunction(
      ({ label: expectedLabel, amount: expectedAmount }) =>
        [...document.querySelectorAll('[data-testid="coin-tx-item"]')].some((node) => {
          const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
          return text.includes(expectedLabel) && text.includes(`+${expectedAmount}`);
        }),
      { label, amount },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/* ══════════════════════════ 手机布局 helpers ══════════════════════════ */

async function readCoinLayout(page) {
  return page.evaluate(() => {
    const rectOf = (selector) => {
      const node = document.querySelector(selector);
      return node ? node.getBoundingClientRect().toJSON() : null;
    };
    const isShown = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return false;
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    };
    const box = document.querySelector('[data-testid="gift-box"]');
    const viewport = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const selectors = {
      box: '[data-testid="gift-box"]',
      coinField: '[data-testid="gift-coin-field"]',
      coinLabel: '[data-testid="gift-coin-label"]',
      coinInput: '[data-testid="gift-coin-amount"]',
      coinHint: '[data-testid="gift-coin-hint"]',
      coinRemaining: '[data-testid="gift-coin-remaining"]',
      coinTotal: '[data-testid="gift-coin-total"]',
      send: '[data-testid="gift-send"]',
      balance: '[data-testid="gift-balance"]',
      history: '[data-testid="gift-history"]',
      grid: '[data-testid="gift-grid"]',
    };
    const rects = {};
    for (const [key, selector] of Object.entries(selectors)) rects[key] = rectOf(selector);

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

    return {
      viewport,
      viewportHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      rects,
      sendHeight: rects.send?.height ?? null,
      coinInputHeight: rects.coinInput?.height ?? null,
      coinFieldVisible: isShown('[data-testid="gift-coin-field"]'),
      coinInputVisible: isShown('[data-testid="gift-coin-amount"]'),
      boxScrollWidth: box?.scrollWidth ?? null,
      boxClientWidth: box?.clientWidth ?? null,
      overflowing,
    };
  });
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let fatalError = null;
/** 桌面页在多个 section 里复用（finally 的摘要也要读发送次数）。 */
let linPage = null;
let suPage = null;
let linAuth = null;
let suAuth = null;
let adminAuth = null;
let linStartBalance = null;
let suStartBalance = null;
let balanceAfterMainSend = null;

try {
  /* ── 0. 独立服务 / 账号 / 充值 / summary 初始字段 ──────────────────── */
  await section("0. 独立服务 + 演示账号 + 审核员充值 + gift summary 新字段", async () => {
    if (!externalServer) ensureBuild();
    server = await startOwnServer();
    const version = await api("/api/version");
    check(Boolean(version), `验证服务可达 ${base}（/api/version）`);
    browser = await chromium.launch({ headless: true });
    check(Boolean(browser), "chromium headless 浏览器已启动");

    adminAuth = await apiLogin(ADMIN.phone);
    linAuth = await apiLogin(LIN.phone);
    suAuth = await apiLogin(SU.phone);
    check(linAuth.user?.id === LIN.id, `林一登录成功（${LIN.phone} → ${linAuth.user?.id}）`);
    check(suAuth.user?.id === SU.id, `苏晚登录成功（${SU.phone} → ${suAuth.user?.id}）`);
    check(adminAuth.user?.id === ADMIN.id, `审核员登录成功（${ADMIN.phone} → ${adminAuth.user?.id}）`);

    // 契约 §7.2：收礼方礼物卡片用「她自己」的币名 → 先把苏晚的币名改成星星币。
    // 改名前 coins summary 会懒创建账户并送新手礼，所以顺序必须是「改名 → 读余额」。
    const rename = await apiRaw("/api/coins/config", {
      method: "PUT",
      token: suAuth.token,
      body: { coinName: SU_COIN_NAME },
    });
    check(
      rename.status === 200 && rename.data?.coinName === SU_COIN_NAME,
      `苏晚自定义币名「${SU_COIN_NAME}」设置成功（用于验证收礼卡片用她自己的币名；实际 ${rename.status} ${JSON.stringify(rename.data)}）`,
    );

    const linCoinsBefore = await coinSummaryOf(linAuth.token);
    const suCoinsBefore = await coinSummaryOf(suAuth.token);
    suStartBalance = suCoinsBefore.balance;
    suCoinName = suCoinsBefore.coinName || SU_COIN_NAME;
    check(
      suCoinName === SU_COIN_NAME,
      `苏晚 coins summary 的 coinName = ${SU_COIN_NAME}（实际 ${suCoinName}）`,
    );
    check(
      linCoinsBefore.balance === COIN_NEW_USER_GIFT,
      `林一初始余额 = 新手礼 ${COIN_NEW_USER_GIFT}（实际 ${linCoinsBefore.balance}）`,
    );
    check(
      suStartBalance === COIN_NEW_USER_GIFT,
      `苏晚初始余额 = 新手礼 ${COIN_NEW_USER_GIFT}（实际 ${suStartBalance}）`,
    );
    note(`林一充值前 ${linCoinsBefore.balance}，苏晚初始 ${suStartBalance}（币名 ${suCoinName}）`);

    const recharge = await api("/api/admin/coins/gifts", {
      method: "POST",
      token: adminAuth.token,
      body: { toUserId: LIN.id, amount: RECHARGE_AMOUNT, note: RECHARGE_NOTE },
    });
    const linCoinsAfterRecharge = await coinSummaryOf(linAuth.token);
    linStartBalance = linCoinsAfterRecharge.balance;
    check(
      linStartBalance === linCoinsBefore.balance + RECHARGE_AMOUNT,
      `审核员给林一充 ${RECHARGE_AMOUNT} 泡泡币（${linCoinsBefore.balance} → ${linStartBalance}）`,
    );
    check(
      recharge?.gift?.toUserId === LIN.id && recharge?.gift?.amount === RECHARGE_AMOUNT,
      `充值接口返回审计记录（toUserId=${recharge?.gift?.toUserId}, amount=${recharge?.gift?.amount}）`,
    );

    // 契约 §3.1：流水 reason 文案。
    check(
      coinReasonLabel(COIN_FRIEND_GIFT_REASON) === ERROR_COPY.friendGiftLabel,
      `coinReasonLabel("${COIN_FRIEND_GIFT_REASON}") = ${ERROR_COPY.friendGiftLabel}（实际 ${coinReasonLabel(COIN_FRIEND_GIFT_REASON)}）`,
    );

    // 契约 §6.2：summary 新字段初始值。
    const summaryStart = await giftSummaryOf(linAuth.token);
    check(
      summaryStart.coinGiftMin === GIFT_COIN_MIN && summaryStart.coinGiftMax === GIFT_COIN_MAX,
      `gift summary coinGiftMin/Max = ${GIFT_COIN_MIN}/${GIFT_COIN_MAX}（实际 ${summaryStart.coinGiftMin}/${summaryStart.coinGiftMax}）`,
    );
    check(
      summaryStart.coinGiftDailyCap === GIFT_COIN_DAILY_CAP,
      `gift summary coinGiftDailyCap = ${GIFT_COIN_DAILY_CAP}（实际 ${summaryStart.coinGiftDailyCap}）`,
    );
    check(
      summaryStart.coinSentToday === 0 &&
        summaryStart.coinSentRemaining === GIFT_COIN_DAILY_CAP,
      `gift summary 今日已送 / 剩余 = 0 / ${GIFT_COIN_DAILY_CAP}（实际 ${summaryStart.coinSentToday} / ${summaryStart.coinSentRemaining}）`,
    );
    check(
      summaryStart.balance === linStartBalance && summaryStart.dailyCap === GIFT_DAILY_CAP,
      `gift summary 既有字段不变（balance=${summaryStart.balance} / dailyCap=${summaryStart.dailyCap}）`,
    );
    check(
      typeof summaryStart.coinName === "string" && summaryStart.coinName.length > 0,
      `gift summary 带 coinName（实际 ${summaryStart.coinName}）`,
    );
  });

  /* ── 1. 林一 → 苏晚单聊 → 礼物弹窗附赠区块空态 ─────────────────────── */
  await section("1. 林一登录 → 苏晚单聊 → 礼物弹窗附赠区块空态（gift-coin-*）", async () => {
    must(Boolean(linAuth), "林一 API 登录已就绪（§0）");
    const created = await newBrowserPage("林一-桌面");
    linPage = created.page;
    await loginViaDemoUI(linPage, LIN.phone, "林一");
    await waitShell(linPage);
    await waitConversationList(linPage);
    await openConversation(linPage, SU.name);
    check(
      (await isVisible(linPage, SEL.chatGiftButton)),
      "单聊头部有礼物按钮 chat-gift-button",
    );

    await openGiftBox(linPage, { targetUserId: SU.id });
    const box = await readGiftBox(linPage);
    const coin = await readCoinField(linPage);
    check(box.visible, "礼物弹窗 gift-box 打开");
    check(
      box.selectedFriend?.userId === SU.id,
      `从聊天进入时苏晚已预选（data-selected=${box.selectedFriend?.selectedRaw ?? "缺失"}）`,
    );
    check(coin.fieldPresent, "礼物弹窗有附赠区块 gift-coin-field");
    check(coin.fieldVisible, "附赠区块 gift-coin-field 可见");

    check(
      normalizeText(coin.labelText).includes("附赠泡泡币"),
      `附赠区块标题 gift-coin-label 含「附赠泡泡币」（实际「${coin.labelText}」）`,
    );
    check(
      /1\s*[-–—~至]\s*1,?314/.test(coin.fieldText),
      `附赠区块显示 1–${GIFT_COIN_MAX} 计数器（实际区块文案「${coin.fieldText}」）`,
    );
    check(
      coin.hintText.includes("选填") && /余额|转/.test(coin.hintText),
      `附赠提示 gift-coin-hint 说明选填与转币（实际「${coin.hintText}」）`,
    );

    must(coin.input.present && coin.input.visible, "附赠输入框 gift-coin-amount 可见");
    check(coin.input.type === "number", `附赠输入框 type=number（实际 ${coin.input.type}）`);
    check(coin.input.min === "0", `附赠输入框 min=0（实际 ${coin.input.min}）`);
    check(
      coin.input.max === String(GIFT_COIN_MAX),
      `附赠输入框 max=${GIFT_COIN_MAX}（实际 ${coin.input.max}）`,
    );
    check(coin.input.step === "1", `附赠输入框 step=1（实际 ${coin.input.step}）`);
    check(
      /numeric/i.test(coin.input.inputMode ?? ""),
      `附赠输入框 inputmode=numeric（实际 ${coin.input.inputMode}）`,
    );
    check(
      /0/.test(coin.input.placeholder ?? "") && /不附赠/.test(coin.input.placeholder ?? ""),
      `附赠输入框 placeholder 提示 0（不附赠）（实际「${coin.input.placeholder}」）`,
    );
    check(
      /附赠泡泡币/.test(coin.input.ariaLabel ?? "") &&
        /1,?314/.test(coin.input.ariaLabel ?? ""),
      `附赠输入框 aria-label 说明选填与范围（实际「${coin.input.ariaLabel}」）`,
    );
    check(coin.input.value === "", `附赠输入框初始为空（实际「${coin.input.value}」）`);

    check(
      coin.remainingNumber === GIFT_COIN_DAILY_CAP,
      `gift-coin-remaining 显示今天还能赠送 ${GIFT_COIN_DAILY_CAP}（实际 ${coin.remainingNumber}「${coin.remainingText}」）`,
    );
    check(
      compact(coin.remainingText).includes(`${GIFT_COIN_DAILY_CAP}/${GIFT_COIN_DAILY_CAP}`),
      `gift-coin-remaining 文案含「${GIFT_COIN_DAILY_CAP} / ${GIFT_COIN_DAILY_CAP} 泡泡币」（实际「${coin.remainingText}」）`,
    );
    check(coin.total.present && coin.total.visible, "合计行 gift-coin-total 存在且可见");
    check(
      !coin.error.visible,
      `未填金额时不显示 gift-coin-error（实际「${coin.error.text}」）`,
    );
    check(
      box.historyCoinCount === 0,
      `还没有附赠记录时 gift-history-coin 数量为 0（实际 ${box.historyCoinCount}）`,
    );
    check(
      box.send.disabled === true && box.send.text.includes("先选一件礼物"),
      `未选礼物时送出按钮仍禁用（disabled=${box.send.disabled} / 「${box.send.text}」）`,
    );

    await scrollCoinFieldIntoView(linPage);
    await screenshot(linPage, "01-gift-coin-empty.png");
  });

  /* ── 2. 选玫瑰 + 附赠 520 → 送出全链路 ────────────────────────────── */
  await section("2. 选玫瑰(50) + 附赠 520 → 共需 570 → 送出 → toast / 卡片 / 余额 / 徽章", async () => {
    must(Boolean(linPage), "林一页面已就绪（§1）");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });

    const roseLocator = await selectGiftItem(linPage, ROSE.id);
    check(
      (await roseLocator.getAttribute("data-price")) === String(ROSE.price),
      `玫瑰礼物卡 data-price=${ROSE.price}`,
    );
    check(
      (await roseLocator.getAttribute("data-selected")) === "true",
      "选中玫瑰后 gift-item[data-gift-id=rose] data-selected=\"true\"",
    );

    const filledValue = await fillCoinAmount(linPage, COIN_GIFT);
    check(filledValue === String(COIN_GIFT), `附赠输入框填入 ${COIN_GIFT}（实际「${filledValue}」）`);

    must(await waitCoinTotal(linPage, ROSE_TOTAL), `gift-coin-total 显示共需 ${ROSE_TOTAL}`);
    const filled = await readCoinField(linPage);
    check(
      filled.total.number === ROSE_TOTAL,
      `gift-coin-total 数字 = ${ROSE_TOTAL}（实际 ${filled.total.number}「${filled.total.text}」）`,
    );
    check(
      compact(filled.total.text).includes("共需") &&
        compact(filled.total.text).includes(String(ROSE.price)) &&
        compact(filled.total.text).includes(String(COIN_GIFT)),
      `合计文案含「共需 ${ROSE_TOTAL}」礼物 ${ROSE.price} + 附赠 ${COIN_GIFT}（实际「${filled.total.text}」）`,
    );
    // 契约 §7.1 的 N = coinSentRemaining；若客户端把正在输入的金额也扣掉（更贴心的实时剩余）也接受。
    check(
      filled.remainingNumber === REMAINING_AFTER_MAIN ||
        filled.remainingNumber === GIFT_COIN_DAILY_CAP,
      `输入 ${COIN_GIFT} 后 gift-coin-remaining 为 ${REMAINING_AFTER_MAIN}（实时预览）或 ${GIFT_COIN_DAILY_CAP}（服务器值）（实际 ${filled.remainingNumber}「${filled.remainingText}」）`,
    );
    if (filled.remainingNumber === REMAINING_AFTER_MAIN) {
      note(`附赠输入实时预览今日剩余：${filled.remainingNumber}（契约 §7.1 允许两种口径，发送后严格断言 ${REMAINING_AFTER_MAIN}）`);
    }
    check(!filled.error.visible, `合法金额不显示 gift-coin-error（实际「${filled.error.text}」）`);
    const filledBox = await readGiftBox(linPage);
    check(
      filledBox.send.disabled === false && filledBox.send.text.includes(ROSE.name),
      `送出按钮可用且文案含玫瑰（disabled=${filledBox.send.disabled} / 「${filledBox.send.text}」）`,
    );

    await scrollCoinFieldIntoView(linPage);
    await screenshot(linPage, "02-gift-coin-filled.png");

    balanceAfterMainSend = (await coinSummaryOf(linAuth.token)).balance;
    check(
      balanceAfterMainSend === linStartBalance,
      `送前余额 = 充值后 ${linStartBalance}（实际 ${balanceAfterMainSend}）`,
    );
    const postsBefore = linPage.__giftSendPosts;
    await linPage.locator(SEL.send).first().click({ timeout: ACTION_TIMEOUT });

    const toast = await waitToast(linPage, /已把.*玫瑰.*苏晚.*附赠\s*520/, 10_000);
    check(Boolean(toast), `送出成功 toast 含「附赠 520」（实际「${toast}」）`);
    check(
      /附赠\s*520\s*泡泡币/.test(compact(toast)),
      `toast 文案含「附赠 520 泡泡币」（实际「${toast}」）`,
    );
    check(
      /亲密度\s*\+?\s*10/.test(compact(toast)),
      `toast 仍带亲密度 +${ROSE.intimacy}（实际「${toast}」）`,
    );
    check(
      linPage.__giftSendPosts === postsBefore + 1,
      `点击送出只发 1 次 POST /api/gifts/send（实际 ${linPage.__giftSendPosts - postsBefore} 次）`,
    );

    must(
      await waitGiftCards(linPage, { count: 1, giftId: ROSE.id, own: "true" }),
      "聊天里出现玫瑰礼物卡片（gift-message data-gift-id=rose / data-own=true）",
    );
    must(
      await waitGiftCardCoins(linPage, { giftId: ROSE.id, own: "true", amount: COIN_GIFT }),
      `礼物卡片出现附赠副行 gift-message-coins data-coin-amount=${COIN_GIFT}`,
    );
    const cards = await readGiftCards(linPage);
    const roseCard = cards.find((card) => card.giftId === ROSE.id && card.coins);
    check(
      Boolean(roseCard) && roseCard.coins.text.includes(`附赠 ${COIN_GIFT}`),
      `礼物卡片副行文案含「附赠 ${COIN_GIFT}」（实际「${roseCard?.coins?.text}」）`,
    );
    check(
      Boolean(roseCard) && roseCard.coins.text.includes("泡泡币"),
      `礼物卡片副行带币名「泡泡币」（实际「${roseCard?.coins?.text}」）`,
    );
    check(
      Boolean(roseCard) && roseCard.text.includes(ROSE.name),
      `礼物卡片仍显示礼物名「${ROSE.name}」（实际「${roseCard?.text}」）`,
    );

    check(await waitCoinAmount(linPage, ""), "送出成功后附赠输入框已清空");
    const afterSend = await readGiftBox(linPage);
    check(afterSend.visible, "送出成功后礼物弹窗保持打开");
    check(
      afterSend.total === ROSE.intimacy,
      `附赠不加亲密度：弹窗亲密度仍为 ${ROSE.intimacy}（实际 ${afterSend.total}）`,
    );
    const expectedBalance = balanceAfterMainSend - ROSE_TOTAL;
    check(
      await waitSelectorNumber(linPage, SEL.balance, expectedBalance),
      `弹窗余额 −${ROSE_TOTAL} = ${expectedBalance}（实际 ${(await readGiftBox(linPage)).balance}）`,
    );
    const linAfterSend = await coinSummaryOf(linAuth.token);
    check(
      linAfterSend.balance === expectedBalance,
      `API 余额 −(${ROSE.price} 礼物 + ${COIN_GIFT} 附赠) = ${expectedBalance}（实际 ${linAfterSend.balance}）`,
    );
    check(
      await waitCoinRemaining(linPage, REMAINING_AFTER_MAIN),
      `送出 520 后 gift-coin-remaining = ${REMAINING_AFTER_MAIN}（实际 ${(await readCoinField(linPage)).remainingNumber}）`,
    );

    const historyReady = await linPage
      .waitForFunction(
        () => document.querySelectorAll('[data-testid="gift-history-item"]').length >= 1,
        null,
        { timeout: 10_000 },
      )
      .then(() => true)
      .catch(() => false);
    check(historyReady, "礼物弹窗最近礼物 gift-history 出现刚送出的记录");
    const historyBadgeReady = await linPage
      .waitForFunction(
        () =>
          [...document.querySelectorAll('[data-testid="gift-history-coin"]')].some(
            (node) => node.getAttribute("data-coin-amount") === "520",
          ),
        null,
        { timeout: 10_000 },
      )
      .then(() => true)
      .catch(() => false);
    check(historyBadgeReady, "最近礼物出现附赠徽章 gift-history-coin data-coin-amount=520");
    const boxHistory = await readGiftBox(linPage);
    const roseHistory = boxHistory.historyItems.find((item) => item.text.includes(ROSE.name));
    check(
      Boolean(roseHistory && roseHistory.direction === "sent"),
      `最近礼物首条 data-direction=sent（实际 ${roseHistory?.direction}）`,
    );
    check(
      Boolean(roseHistory?.coin) && roseHistory.coin.amount === String(COIN_GIFT),
      `最近礼物徽章 data-coin-amount=${COIN_GIFT}（实际 ${roseHistory?.coin?.amount}）`,
    );
    check(
      Boolean(roseHistory?.coin) && roseHistory.coin.text.includes(String(COIN_GIFT)),
      `最近礼物徽章文案含 ${COIN_GIFT}（实际「${roseHistory?.coin?.text}」）`,
    );

    // 关掉弹窗看聊天最终态：卡片留在聊天里 + 会话列表预览带附赠后缀。
    await closeGiftBox(linPage);
    await linPage.waitForTimeout(400);
    check(
      await waitGiftCards(linPage, { count: 1, giftId: ROSE.id, own: "true" }),
      "关闭弹窗后礼物卡片仍在聊天里",
    );
    await screenshot(linPage, "03-sent-chat.png");
    const previewText = normalizeText(
      await conversationRow(linPage, SU.name).innerText().catch(() => ""),
    );
    const expectedPreview = giftMessageSummary({ giftName: ROSE.name, coinAmount: COIN_GIFT });
    check(
      previewText.includes("附赠") && previewText.includes(String(COIN_GIFT)),
      `会话列表预览带附赠后缀（期望含「${expectedPreview}」；实际「${previewText}」）`,
    );

    // API 权威数据：余额 / 今日已送 / 最近礼物 / 发送计数。
    const linSummary = await giftSummaryOf(linAuth.token);
    check(
      linSummary.balance === expectedBalance,
      `gift summary balance = ${expectedBalance}（实际 ${linSummary.balance}）`,
    );
    check(
      linSummary.coinSentToday === COIN_GIFT,
      `gift summary coinSentToday = ${COIN_GIFT}（实际 ${linSummary.coinSentToday}）`,
    );
    check(
      linSummary.coinSentRemaining === REMAINING_AFTER_MAIN,
      `gift summary coinSentRemaining = ${REMAINING_AFTER_MAIN}（实际 ${linSummary.coinSentRemaining}）`,
    );
    check(
      linSummary.recent?.[0]?.giftId === ROSE.id &&
        linSummary.recent?.[0]?.coinAmount === COIN_GIFT &&
        linSummary.recent?.[0]?.direction === "sent",
      `gift summary recent[0] = 玫瑰 / 附赠 ${COIN_GIFT} / sent（实际 ${JSON.stringify(linSummary.recent?.[0] && { giftId: linSummary.recent[0].giftId, coinAmount: linSummary.recent[0].coinAmount, direction: linSummary.recent[0].direction })}）`,
    );
    check(
      linSummary.sentCount === 1 && linSummary.receivedCount === 0,
      `gift summary 送出 1 / 收到 0（实际 ${linSummary.sentCount}/${linSummary.receivedCount}）`,
    );

    const linTx = await coinTxOf(linAuth.token);
    const senderTx = (linTx.items ?? []).find((item) => item.reason === COIN_FRIEND_GIFT_REASON);
    check(Boolean(senderTx), `林一金币明细出现 reason=${COIN_FRIEND_GIFT_REASON} 的流水`);
    check(
      senderTx?.amount === -COIN_GIFT,
      `送礼人流水金额 −${COIN_GIFT}（实际 ${senderTx?.amount}）`,
    );
    check(
      senderTx?.label === ERROR_COPY.friendGiftLabel,
      `送礼人流水 label = ${ERROR_COPY.friendGiftLabel}（实际 ${senderTx?.label}）`,
    );
    check(
      /送礼附赠/.test(senderTx?.detail ?? "") &&
        (senderTx?.detail ?? "").includes(ROSE.name) &&
        (senderTx?.detail ?? "").includes(SU.name),
      `送礼人流水 detail 含「送礼附赠「${ROSE.name}」给 ${SU.name}」（实际「${senderTx?.detail}」）`,
    );
  });

  /* ── 3. 苏晚收礼侧：卡片 / 金币中心余额 / 明细 ──────────────────────── */
  await section("3. 苏晚收礼侧：卡片附赠 / data-own 相反 / 金币中心 +520 与「好友互赠」明细", async () => {
    must(Boolean(linAuth) && Boolean(suAuth), "双账号 API 登录已就绪（§0）");
    const created = await newBrowserPage("苏晚-桌面");
    suPage = created.page;
    await loginViaDemoUI(suPage, SU.phone, "苏晚");
    await waitShell(suPage);
    await waitConversationList(suPage);

    const previewText = normalizeText(
      await conversationRow(suPage, LIN.name).innerText().catch(() => ""),
    );
    check(
      previewText.includes("附赠") && previewText.includes(String(COIN_GIFT)),
      `苏晚会话列表预览带附赠后缀（实际「${previewText}」）`,
    );

    await openConversation(suPage, LIN.name);
    must(
      await waitGiftCards(suPage, { count: 1, giftId: ROSE.id, own: "false" }),
      "苏晚聊天里玫瑰礼物卡片 data-own=false",
    );
    must(
      await waitGiftCardCoins(suPage, {
        giftId: ROSE.id,
        own: "false",
        amount: COIN_GIFT,
        text: suCoinName,
      }),
      `苏晚侧礼物卡片附赠副行 data-coin-amount=${COIN_GIFT} 且用她自己的币名「${suCoinName}」`,
    );
    const suCards = await readGiftCards(suPage);
    const suCard = suCards.find((card) => card.giftId === ROSE.id && card.coins);
    check(
      suCard?.own === "false",
      `苏晚卡片 data-own=false 与林一（true）相反（实际 ${suCard?.own}）`,
    );
    check(
      Boolean(suCard) && suCard.coins.text.includes(String(COIN_GIFT)),
      `苏晚卡片副行含附赠金额 ${COIN_GIFT}（实际「${suCard?.coins?.text}」）`,
    );
    check(
      Boolean(suCard) && suCard.coins.text.includes(suCoinName),
      `苏晚卡片用她自己的币名「${suCoinName}」（实际「${suCard?.coins?.text}」）`,
    );
    await screenshot(suPage, "04-recipient-chat.png");

    /* 金币中心：余额 = 送前 + 520，明细「好友互赠 +520 / 来自好友「林一」的礼物附赠」 */
    must(await openCoinCenter(suPage), "打开苏晚金币中心 coin-center");
    const expectedSuBalance = suStartBalance + COIN_GIFT;
    check(
      await waitSelectorNumber(suPage, SEL.coinBalanceValue, expectedSuBalance),
      `金币中心余额 = 送前 ${suStartBalance} + ${COIN_GIFT} = ${expectedSuBalance}（实际「${await readText(suPage, SEL.coinBalanceValue)}」）`,
    );
    // 契约 §7.3：金币中心底部说明要从「不能转赠」改成「好友间可随礼物互赠」。
    const coinFootCopy = normalizeText(await readText(suPage, ".coin-center-foot"));
    check(
      coinFootCopy.includes("互赠"),
      `金币中心底部说明已更新为好友互赠（实际「${coinFootCopy}」）`,
    );
    const coinFootNote = normalizeText(await readText(suPage, ".coin-foot-note"));
    if (coinFootNote.includes("不能转送") || coinFootNote.includes("不能转赠")) {
      warn(
        `金币中心正文 coin-foot-note 仍写「不能转送」，与契约 §7.3 / §11 的历史表述更新要求冲突：` +
          `「${coinFootNote}」（正文由 client-dev 负责，验收记录）`,
      );
    }
    check(
      await waitCoinTxWith(suPage, { label: ERROR_COPY.friendGiftLabel, amount: COIN_GIFT }),
      `金币明细出现「${ERROR_COPY.friendGiftLabel} +${COIN_GIFT}」`,
    );
    const suTxItems = await readCoinTxItems(suPage);
    const friendTx = suTxItems.find(
      (item) =>
        item.text.includes(ERROR_COPY.friendGiftLabel) && item.text.includes(`+${COIN_GIFT}`),
    );
    check(Boolean(friendTx), `金币明细找到「好友互赠 +${COIN_GIFT}」条目`);
    check(
      /来自好友/.test(friendTx?.text ?? "") &&
        (friendTx?.text ?? "").includes(LIN.name) &&
        /礼物附赠/.test(friendTx?.text ?? ""),
      `明细文案含「来自好友「${LIN.name}」的礼物附赠」（实际「${friendTx?.text}」）`,
    );
    check(
      (friendTx?.text ?? "").includes("余额"),
      `明细带余额快照（实际「${friendTx?.text}」）`,
    );
    if (friendTx) {
      await suPage
        .locator(SEL.coinTxItem)
        .filter({ hasText: ERROR_COPY.friendGiftLabel })
        .first()
        .scrollIntoViewIfNeeded()
        .catch(() => undefined);
      await suPage.waitForTimeout(300);
    }
    await screenshot(suPage, "05-recipient-coin-tx.png");
    await closeCoinCenter(suPage);

    // API 权威数据。
    const suCoinsAfter = await coinSummaryOf(suAuth.token);
    check(
      suCoinsAfter.balance === expectedSuBalance,
      `API 苏晚余额 = ${expectedSuBalance}（实际 ${suCoinsAfter.balance}）`,
    );
    check(
      suCoinsAfter.coinName === suCoinName,
      `苏晚币名不受收礼影响（${suCoinsAfter.coinName}）`,
    );
    const suTx = await coinTxOf(suAuth.token);
    const suFriendGift = (suTx.items ?? []).find((item) => item.reason === COIN_FRIEND_GIFT_REASON);
    check(Boolean(suFriendGift), `苏晚金币明细 API 出现 reason=${COIN_FRIEND_GIFT_REASON}`);
    check(
      suFriendGift?.amount === COIN_GIFT,
      `苏晚流水金额 +${COIN_GIFT}（实际 ${suFriendGift?.amount}）`,
    );
    check(
      suFriendGift?.label === ERROR_COPY.friendGiftLabel,
      `苏晚流水 label = ${ERROR_COPY.friendGiftLabel}（实际 ${suFriendGift?.label}）`,
    );
    check(
      /来自好友/.test(suFriendGift?.detail ?? "") &&
        (suFriendGift?.detail ?? "").includes(`「${LIN.name}」`) &&
        /礼物附赠/.test(suFriendGift?.detail ?? ""),
      `苏晚流水 detail = 来自好友「${LIN.name}」的礼物附赠（实际「${suFriendGift?.detail}」）`,
    );
    check(
      suFriendGift?.balanceAfter === expectedSuBalance,
      `苏晚流水 balanceAfter = ${expectedSuBalance}（实际 ${suFriendGift?.balanceAfter}）`,
    );

    const suGiftSummary = await giftSummaryOf(suAuth.token);
    check(
      suGiftSummary.recent?.[0]?.coinAmount === COIN_GIFT &&
        suGiftSummary.recent?.[0]?.direction === "received",
      `苏晚 gift summary recent[0] = 收到 / 附赠 ${COIN_GIFT}（实际 ${JSON.stringify(suGiftSummary.recent?.[0] && { coinAmount: suGiftSummary.recent[0].coinAmount, direction: suGiftSummary.recent[0].direction })}）`,
    );
    check(
      suGiftSummary.receivedCount === 1 && suGiftSummary.sentCount === 0,
      `苏晚 gift summary 收到 1 / 送出 0（实际 ${suGiftSummary.receivedCount}/${suGiftSummary.sentCount}）`,
    );
    const suFriendDetail = await giftFriendDetailOf(suAuth.token, LIN.id);
    check(
      suFriendDetail.records?.[0]?.coinAmount === COIN_GIFT,
      `苏晚 friend detail 记录带 coinAmount=${COIN_GIFT}（实际 ${suFriendDetail.records?.[0]?.coinAmount}）`,
    );
  });

  /* ── 4. API 边界：金额校验 / 好友口径 / 余额不足 402 ────────────────── */
  await section("4. API 边界：1315 / -1 / 1.5 / abc → 400；非好友 / 自己 / AI → 400；余额不足 → 402", async () => {
    must(Boolean(linAuth) && Boolean(suAuth), "双账号 API 登录已就绪（§0）");
    const balanceBefore = (await coinSummaryOf(linAuth.token)).balance;
    const summaryBefore = await giftSummaryOf(linAuth.token);

    /* 4a. 契约 §五：附赠金额非法 → 400 且余额 / 礼物数不变。 */
    const invalidCases = [
      { label: `${GIFT_COIN_MAX + 1}`, coinAmount: GIFT_COIN_MAX + 1, expect: COIN_VALIDATION.overMax },
      { label: "-1", coinAmount: -1, expect: COIN_VALIDATION.negative },
      { label: "1.5", coinAmount: 1.5, expect: COIN_VALIDATION.fraction },
      { label: '"abc"', coinAmount: "abc", expect: COIN_VALIDATION.text },
    ];
    for (const testCase of invalidCases) {
      const result = await sendGiftApi(linAuth.token, {
        toUserId: SU.id,
        giftId: ROSE.id,
        coinAmount: testCase.coinAmount,
      });
      check(
        result.status === 400 && result.data?.error === testCase.expect,
        `附赠 ${testCase.label} → 400「${testCase.expect}」（实际 ${result.status} ${JSON.stringify(result.data)}）`,
      );
    }
    const balanceAfterInvalid = (await coinSummaryOf(linAuth.token)).balance;
    const summaryAfterInvalid = await giftSummaryOf(linAuth.token);
    check(
      balanceAfterInvalid === balanceBefore,
      `4 类非法金额都不扣币（${balanceBefore} → ${balanceAfterInvalid}）`,
    );
    check(
      summaryAfterInvalid.sentCount === summaryBefore.sentCount &&
        summaryAfterInvalid.coinSentToday === summaryBefore.coinSentToday,
      `4 类非法金额都不新增礼物 / 不消耗额度（sentCount ${summaryBefore.sentCount} → ${summaryAfterInvalid.sentCount}，coinSentToday ${summaryBefore.coinSentToday} → ${summaryAfterInvalid.coinSentToday}）`,
    );

    /* 4b. 好友口径：非好友 / 自己 / AI 助手 → 400（带附赠也先被好友门槛拦下）。 */
    const stranger = await createApiAccount("礼物路人");
    note(`边界用例路人账号：${stranger.phone} → ${stranger.id}`);
    const nonFriend = await sendGiftApi(linAuth.token, {
      toUserId: stranger.id,
      giftId: ROSE.id,
      coinAmount: 10,
    });
    check(
      nonFriend.status === 400 && nonFriend.data?.error === ERROR_COPY.notFriend,
      `林一 → 非好友（路人）：400「${ERROR_COPY.notFriend}」（实际 ${nonFriend.status} ${JSON.stringify(nonFriend.data)}）`,
    );
    const selfGift = await sendGiftApi(linAuth.token, {
      toUserId: LIN.id,
      giftId: ROSE.id,
      coinAmount: 10,
    });
    check(
      selfGift.status === 400 && selfGift.data?.error === ERROR_COPY.selfGift,
      `林一 → 自己：400「${ERROR_COPY.selfGift}」（实际 ${selfGift.status} ${JSON.stringify(selfGift.data)}）`,
    );
    const aiGift = await sendGiftApi(linAuth.token, {
      toUserId: AI_ASSISTANT_USER_ID,
      giftId: ROSE.id,
      coinAmount: 10,
    });
    check(
      aiGift.status === 400 && aiGift.data?.error === ERROR_COPY.aiGift,
      `林一 → AI 助手：400「${ERROR_COPY.aiGift}」（实际 ${aiGift.status} ${JSON.stringify(aiGift.data)}）`,
    );
    check(
      (await coinSummaryOf(linAuth.token)).balance === balanceBefore,
      `好友口径失败请求都不扣币（${balanceBefore}）`,
    );

    /* 4c. 余额不足：新账号只有 50 新手礼，送玫瑰(50) 后余额 0，附赠 10 → 402 且整笔回滚。 */
    const poorA = await createApiAccount("礼物余额甲");
    const richB = await createApiAccount("礼物余额乙");
    const poorCoins = await coinSummaryOf(poorA.token);
    const richCoinsBefore = await coinSummaryOf(richB.token);
    check(
      poorCoins.balance === COIN_NEW_USER_GIFT,
      `余额用例账号甲初始 = 新手礼 ${COIN_NEW_USER_GIFT}（实际 ${poorCoins.balance}）`,
    );
    const befriend = await apiRaw("/api/conversations", {
      method: "POST",
      token: poorA.token,
      body: { phone: richB.phone },
    });
    check(befriend.status === 200, `账号甲 → 乙 建立单聊（做前置好友关系）（实际 ${befriend.status}）`);
    const friendDetail = await apiRaw(`/api/gifts/friends/${encodeURIComponent(richB.id)}`, {
      token: poorA.token,
    });
    check(
      friendDetail.status === 200,
      `账号甲查得了乙的亲密度 = 好友（实际 ${friendDetail.status}）`,
    );

    const coinAmountForInsuff = 10;
    const shortForCoin = coinAmountForInsuff - (poorCoins.balance - ROSE.price);
    const insufficient = await sendGiftApi(poorA.token, {
      toUserId: richB.id,
      giftId: ROSE.id,
      coinAmount: coinAmountForInsuff,
    });
    check(
      insufficient.status === 402,
      `礼物价够、附赠不够 → 402（实际 ${insufficient.status} ${JSON.stringify(insufficient.data)}）`,
    );
    check(
      insufficient.status === 402 &&
        new RegExp(`还差\\s*${shortForCoin}\\s*(泡泡)?币`).test(insufficient.data?.error ?? ""),
      `402 文案「还差 ${shortForCoin} 币，去赚一点再来」（实际「${insufficient.data?.error}」）`,
    );
    check(
      (await coinSummaryOf(poorA.token)).balance === poorCoins.balance,
      `402 整笔回滚：甲余额仍 ${poorCoins.balance}（实际 ${(await coinSummaryOf(poorA.token)).balance}）`,
    );
    check(
      (await coinSummaryOf(richB.token)).balance === richCoinsBefore.balance,
      `402 整笔回滚：乙余额仍 ${richCoinsBefore.balance}`,
    );
    check(
      (await giftSummaryOf(poorA.token)).sentCount === 0,
      "402 失败不留下礼物记录（甲 sentCount=0）",
    );

    /* 4d. 不附赠的 API 回归：省略 / 显式 0 都与旧版一致（收礼人余额与流水 0 变化）。 */
    const plainOmit = await sendGiftApi(poorA.token, {
      toUserId: richB.id,
      giftId: DAISY.id,
    });
    check(plainOmit.status === 201, `省略 coinAmount 普通送礼 → 201（实际 ${plainOmit.status}）`);
    check(
      plainOmit.data?.gift?.coinAmount === 0 && plainOmit.data?.coinAmount === 0,
      `省略 coinAmount 时响应 coinAmount=0（实际 gift=${plainOmit.data?.gift?.coinAmount} / top=${plainOmit.data?.coinAmount}）`,
    );
    check(
      (await coinSummaryOf(poorA.token)).balance === poorCoins.balance - DAISY.price,
      `普通送礼只扣礼物价 ${DAISY.price}（${poorCoins.balance} → ${poorCoins.balance - DAISY.price}）`,
    );
    check(
      (await coinSummaryOf(richB.token)).balance === richCoinsBefore.balance,
      `普通送礼收礼人余额不变（${richCoinsBefore.balance}）`,
    );
    const plainOmitContent = parseGiftMessageContent(plainOmit.data?.message?.content ?? "");
    check(
      plainOmitContent?.coinAmount === 0,
      `普通送礼消息 content.coinAmount=0（实际 ${plainOmitContent?.coinAmount}）`,
    );

    const plainZero = await sendGiftApi(poorA.token, {
      toUserId: richB.id,
      giftId: CANDY.id,
      coinAmount: 0,
    });
    check(
      plainZero.status === 201 && plainZero.data?.gift?.coinAmount === 0,
      `显式 coinAmount=0 普通送礼 → 201 且 coinAmount=0（实际 ${plainZero.status} / ${plainZero.data?.gift?.coinAmount}）`,
    );
    check(
      (await coinSummaryOf(poorA.token)).balance === poorCoins.balance - DAISY.price - CANDY.price,
      `显式 0 只扣礼物价（${poorCoins.balance - DAISY.price} → ${poorCoins.balance - DAISY.price - CANDY.price}）`,
    );
    const richTx = await coinTxOf(richB.token);
    check(
      (richTx.items ?? []).every((item) => item.reason !== COIN_FRIEND_GIFT_REASON),
      "收礼人没有产生任何好友互赠流水（不附赠 = 0 变化）",
    );
  });

  /* ── 5. 不附赠回归：普通送礼 UI 行为与旧版逐项一致 ──────────────────── */
  await section("5. 不附赠回归：普通送礼 toast / 余额 / 卡片 / 最近礼物与现有行为一致", async () => {
    must(Boolean(linPage), "林一页面已就绪（§1）");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    await selectGiftItem(linPage, DAISY.id);
    check(
      (await readCoinField(linPage)).input.value === "",
      "重新打开弹窗后附赠输入框为空（不残留上次的 520）",
    );
    check(
      (await getAttr(linPage, `${SEL.giftItem}[data-gift-id="${DAISY.id}"]`, "data-selected")) ===
        "true",
      `普通送礼前选中 ${DAISY.name}`);
    const balanceBeforePlain = (await coinSummaryOf(linAuth.token)).balance;
    const postsBefore = linPage.__giftSendPosts;
    await linPage.locator(SEL.send).first().click({ timeout: ACTION_TIMEOUT });

    const toast = await waitToast(linPage, /已把.*小雏菊.*苏晚/);
    check(Boolean(toast), `普通送礼 toast 出现（实际「${toast}」）`);
    check(!/附赠/.test(toast), `普通送礼 toast 不含「附赠」（实际「${toast}」）`);
    check(
      /亲密度\s*\+?\s*\d/.test(compact(toast)),
      `普通送礼 toast 仍带亲密度（实际「${toast}」）`,
    );
    check(
      linPage.__giftSendPosts === postsBefore + 1,
      `普通送礼只发 1 次 POST /api/gifts/send（实际 ${linPage.__giftSendPosts - postsBefore} 次）`,
    );
    const expectedPlainBalance = balanceBeforePlain - DAISY.price;
    check(
      await waitSelectorNumber(linPage, SEL.balance, expectedPlainBalance),
      `普通送礼余额 −${DAISY.price} = ${expectedPlainBalance}（实际 ${(await readGiftBox(linPage)).balance}）`,
    );
    const linPlainCoins = await coinSummaryOf(linAuth.token);
    check(
      linPlainCoins.balance === expectedPlainBalance,
      `API 余额只扣礼物价（${linPlainCoins.balance}）`,
    );
    const linPlain = await giftSummaryOf(linAuth.token);
    check(
      linPlain.coinSentToday === COIN_GIFT,
      `不附赠不消耗今日额度（coinSentToday 仍 ${COIN_GIFT}，实际 ${linPlain.coinSentToday}）`,
    );

    must(
      await waitGiftCards(linPage, { count: 1, giftId: DAISY.id, own: "true" }),
      "聊天里出现小雏菊礼物卡片",
    );
    const plainCards = await readGiftCards(linPage);
    const daisyCard = plainCards.find((card) => card.giftId === DAISY.id);
    check(
      Boolean(daisyCard) && daisyCard.coins === null,
      `无附赠的礼物卡片不渲染 gift-message-coins（实际 ${JSON.stringify(daisyCard?.coins)}）`,
    );
    const boxAfterPlain = await readGiftBox(linPage);
    const daisyHistory = boxAfterPlain.historyItems.find((item) => item.text.includes(DAISY.name));
    check(Boolean(daisyHistory), "最近礼物出现小雏菊记录");
    check(
      Boolean(daisyHistory) && daisyHistory.coin === null,
      `无附赠的最近礼物不渲染 gift-history-coin（实际 ${JSON.stringify(daisyHistory?.coin)}）`,
    );
    check(
      boxAfterPlain.historyCoinCount === 1,
      `最近礼物里只有玫瑰一条附赠徽章（实际 ${boxAfterPlain.historyCoinCount}）`,
    );
    check(
      linPlain.recent?.[0]?.giftId === DAISY.id && linPlain.recent?.[0]?.coinAmount === 0,
      `gift summary recent[0] = 小雏菊 / coinAmount 0（实际 ${JSON.stringify(linPlain.recent?.[0] && { giftId: linPlain.recent[0].giftId, coinAmount: linPlain.recent[0].coinAmount })}）`,
    );
    await closeGiftBox(linPage);
  });

  /* ── 6. 每日限额：送出 1314 / 再送 1 拦住；收礼方 1314 上限 ─────────── */
  await section("6. 每日限额：520+794=1314 通过，再送 1 → 400；收礼方上限", async () => {
    must(Boolean(linAuth) && Boolean(suAuth), "双账号 API 登录已就绪（§0）");
    const balanceBeforeCap = (await coinSummaryOf(linAuth.token)).balance;
    const sentBeforeCap = await giftSummaryOf(linAuth.token);
    check(
      sentBeforeCap.coinSentToday === COIN_GIFT,
      `限额测试前今日已送 = ${COIN_GIFT}（实际 ${sentBeforeCap.coinSentToday}）`,
    );

    const secondSend = await sendGiftApi(linAuth.token, {
      toUserId: SU.id,
      giftId: ROSE.id,
      coinAmount: REMAINING_AFTER_MAIN,
    });
    check(
      secondSend.status === 201,
      `再送 ${REMAINING_AFTER_MAIN}（${COIN_GIFT}+${REMAINING_AFTER_MAIN}=${GIFT_COIN_DAILY_CAP}）→ 201（实际 ${secondSend.status} ${JSON.stringify(secondSend.data)}）`,
    );
    check(
      secondSend.data?.coinAmount === REMAINING_AFTER_MAIN,
      `响应 coinAmount = ${REMAINING_AFTER_MAIN}（实际 ${secondSend.data?.coinAmount}）`,
    );
    const expectedCapBalance = balanceBeforeCap - (ROSE.price + REMAINING_AFTER_MAIN);
    check(
      (await coinSummaryOf(linAuth.token)).balance === expectedCapBalance,
      `余额 −(${ROSE.price}+${REMAINING_AFTER_MAIN}) = ${expectedCapBalance}（实际 ${(await coinSummaryOf(linAuth.token)).balance}）`,
    );
    const cappedSummary = await giftSummaryOf(linAuth.token);
    check(
      cappedSummary.coinSentToday === GIFT_COIN_DAILY_CAP,
      `coinSentToday = ${GIFT_COIN_DAILY_CAP}（实际 ${cappedSummary.coinSentToday}）`,
    );
    check(
      cappedSummary.coinSentRemaining === 0,
      `coinSentRemaining = 0（实际 ${cappedSummary.coinSentRemaining}）`,
    );
    check(
      (await coinSummaryOf(suAuth.token)).balance === suStartBalance + GIFT_COIN_DAILY_CAP,
      `苏晚收到合计 ${GIFT_COIN_DAILY_CAP}（余额 ${suStartBalance} → ${(await coinSummaryOf(suAuth.token)).balance}）`,
    );

    const cappedSend = await sendGiftApi(linAuth.token, {
      toUserId: SU.id,
      giftId: ROSE.id,
      coinAmount: 1,
    });
    check(
      cappedSend.status === 400 && cappedSend.data?.error === ERROR_COPY.dailySenderCap,
      `超出每日送出上限 → 400「${ERROR_COPY.dailySenderCap}」（实际 ${cappedSend.status} ${JSON.stringify(cappedSend.data)}）`,
    );
    check(
      (await coinSummaryOf(linAuth.token)).balance === expectedCapBalance,
      `超限失败不扣币（${expectedCapBalance}）`,
    );
    check(
      (await giftSummaryOf(linAuth.token)).sentCount === cappedSummary.sentCount,
      `超限失败不新增礼物（sentCount ${cappedSummary.sentCount}）`,
    );

    /* 收礼方上限：第三个账号（和林一无关）给苏晚附赠 1 → 对方今天收到的已达上限。 */
    const third = await createApiAccount("礼物收礼上限");
    const thirdCoins = await coinSummaryOf(third.token);
    check(
      thirdCoins.balance === COIN_NEW_USER_GIFT,
      `收礼上限用例账号初始 ${COIN_NEW_USER_GIFT}（实际 ${thirdCoins.balance}）`,
    );
    const befriendSu = await apiRaw("/api/conversations", {
      method: "POST",
      token: third.token,
      body: { phone: SU.phone },
    });
    check(
      befriendSu.status === 200,
      `第三账号 → 苏晚 建立单聊（做前置好友关系）（实际 ${befriendSu.status}）`,
    );
    const suBalanceBeforeRecipientCap = (await coinSummaryOf(suAuth.token)).balance;
    const recipientCap = await sendGiftApi(third.token, {
      toUserId: SU.id,
      giftId: DAISY.id,
      coinAmount: 1,
    });
    check(
      recipientCap.status === 400 && recipientCap.data?.error === ERROR_COPY.dailyRecipientCap,
      `对方今日收到已达上限 → 400「${ERROR_COPY.dailyRecipientCap}」（实际 ${recipientCap.status} ${JSON.stringify(recipientCap.data)}）`,
    );
    check(
      (await coinSummaryOf(suAuth.token)).balance === suBalanceBeforeRecipientCap,
      `收礼上限失败不改苏晚余额（${suBalanceBeforeRecipientCap}）`,
    );
    check(
      (await coinSummaryOf(third.token)).balance === thirdCoins.balance,
      `收礼上限失败部分回滚：第三账号余额仍 ${thirdCoins.balance}`,
    );

    /* UI：额度用完后 gift-coin-remaining 提示已用完，输入 1 显示内联错误且按钮禁用。 */
    must(Boolean(linPage), "林一页面已就绪（§1）");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    const exhausted = await readCoinField(linPage);
    check(
      /用完/.test(exhausted.remainingText) ||
        compact(exhausted.remainingText).includes(`0/${GIFT_COIN_DAILY_CAP}`),
      `额度用完后 gift-coin-remaining 提示（实际「${exhausted.remainingText}」）`,
    );
    await selectGiftItem(linPage, DAISY.id);
    const postsBefore = linPage.__giftSendPosts;
    const typed = await fillCoinAmount(linPage, 1).catch(() => null);
    if (typed === null) {
      warn("额度用完后附赠输入框不可编辑，跳过内联错误断言");
    } else {
      await linPage.waitForTimeout(300);
      const overQuota = await readCoinField(linPage);
      check(
        overQuota.error.visible,
        `超出今日剩余时显示 gift-coin-error（实际「${overQuota.error.text}」）`,
      );
      check(
        /今天|额度/.test(overQuota.error.text) && overQuota.error.text.includes("0"),
        `内联错误提示今日剩余 0（实际「${overQuota.error.text}」）`,
      );
      check(
        overQuota.error.role === "alert",
        `内联错误 role="alert"（实际 ${overQuota.error.role}）`,
      );
      const sendState = await readGiftBox(linPage);
      check(
        sendState.send.disabled === true,
        `超今日剩余时送出按钮禁用（disabled=${sendState.send.disabled}）`,
      );
      check(
        linPage.__giftSendPosts === postsBefore,
        `超今日剩余时不发 POST /api/gifts/send（新增 ${linPage.__giftSendPosts - postsBefore} 次）`,
      );
      await scrollCoinFieldIntoView(linPage);
      await screenshot(linPage, "07-coin-cap-exhausted.png");
      await clearCoinAmount(linPage);
      await linPage.waitForTimeout(300);
      const cleared = await readGiftBox(linPage);
      check(
        cleared.send.disabled === false,
        `清空附赠金额后送出按钮恢复可用（disabled=${cleared.send.disabled}）`,
      );
    }
    await closeGiftBox(linPage);
  });

  /* ── 7. 390×844 深色手机：附赠输入可见 / 不溢出 / 触控高度 / 对比度 ── */
  await section("7. 390×844 深色手机：附赠输入可见、无横向溢出、gift-send ≥40px、对比度 ≥3", async () => {
    must(Boolean(linAuth), "林一 API 登录已就绪（§0）");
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
    // 卡片徽章对比度要在聊天界面里量（弹窗打开后卡片仍渲染在 DOM 里）。
    must(
      await waitGiftCardCoins(mobilePage, { giftId: ROSE.id, own: "true", amount: COIN_GIFT }),
      `深色聊天里能看到带附赠的礼物卡片徽章（${COIN_GIFT}）`,
    );
    const cardContrast = await readContrast(mobilePage, [SEL.messageCoins]);
    for (const item of cardContrast) {
      if (!item.found) {
        check(false, `深色对比度：找不到 ${item.selector}`);
        continue;
      }
      check(
        (item.ratio ?? 0) >= 3,
        `深色下礼物卡片附赠徽章对比度 ${item.ratio}:1（≥3，「${item.text}」）`,
      );
    }
    await screenshot(mobilePage, "08-dark-chat-card.png");

    await openGiftBox(mobilePage, { targetUserId: SU.id, label: "手机端深色礼物弹窗" });
    await selectGiftItem(mobilePage, DAISY.id);
    await scrollCoinFieldIntoView(mobilePage);
    await mobilePage.waitForTimeout(400);

    const layout = await readCoinLayout(mobilePage);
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
    check(layout.coinFieldVisible, "手机端附赠区块 gift-coin-field 可见");
    check(layout.coinInputVisible, "手机端附赠输入框 gift-coin-amount 可见");
    const coinRect = layout.rects.coinField;
    check(
      Boolean(coinRect) &&
        coinRect.left >= -1 &&
        coinRect.right <= layout.viewport + 1 &&
        coinRect.top >= -1 &&
        coinRect.bottom <= layout.viewportHeight + 1,
      `手机端附赠区块完整落在视口内（${coinRect ? `${Math.round(coinRect.left)}..${Math.round(coinRect.right)} / ${Math.round(coinRect.top)}..${Math.round(coinRect.bottom)}` : "缺失"}）`,
    );
    const inputRect = layout.rects.coinInput;
    check(
      Boolean(inputRect) &&
        inputRect.left >= -1 &&
        inputRect.right <= layout.viewport + 1 &&
        inputRect.width >= 60,
      `手机端附赠输入框在视口内且有可点宽度（${inputRect ? `${Math.round(inputRect.left)}..${Math.round(inputRect.right)}，宽 ${Math.round(inputRect.width)}` : "缺失"}）`,
    );
    check(
      (layout.coinInputHeight ?? 0) >= 36,
      `手机端附赠输入框触控高度 ≥36px（实际 ${layout.coinInputHeight}）`,
    );
    check(
      (layout.sendHeight ?? 0) >= 40,
      `手机端 gift-send 高度 ≥40px（实际 ${layout.sendHeight}）`,
    );
    check(
      Boolean(layout.rects.send) &&
        layout.rects.send.left >= -1 &&
        layout.rects.send.right <= layout.viewport + 1,
      `手机端 gift-send 在视口内（${layout.rects.send ? `${Math.round(layout.rects.send.left)}..${Math.round(layout.rects.send.right)}` : "缺失"}）`,
    );
    for (const key of ["coinLabel", "coinRemaining", "coinTotal", "balance"]) {
      const rect = layout.rects[key];
      check(
        Boolean(rect) && rect.left >= -1 && rect.right <= layout.viewport + 1,
        `手机端 ${key} 在视口内（${rect ? `${Math.round(rect.left)}..${Math.round(rect.right)}` : "缺失"}）`,
      );
    }
    if (layout.overflowing.length > 0) {
      warn(`礼物弹窗内有元素超出视口（可能为装饰元素）：${JSON.stringify(layout.overflowing)}`);
    }

    const contrasts = await readContrast(mobilePage, [
      SEL.coinLabel,
      SEL.coinHint,
      SEL.coinRemaining,
      SEL.coinAmount,
      SEL.coinTotal,
      SEL.send,
      SEL.balance,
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
    await screenshot(mobilePage, "06-mobile-dark.png");
  });

  /* ── 8. 零报错 / 截图 / 最终账目 ──────────────────────────────────── */
  await section("8. 零报错 / 截图齐全 / 最终账目", async () => {
    check(
      pageErrors.length === 0,
      `全程 0 pageerror / 0 非预期 console.error（实际 ${pageErrors.length} 条）` +
        (pageErrors.length ? `：\n${pageErrors.slice(0, 12).join("\n")}` : ""),
    );

    const expectedShots = [
      "01-gift-coin-empty.png",
      "02-gift-coin-filled.png",
      "03-sent-chat.png",
      "04-recipient-chat.png",
      "05-recipient-coin-tx.png",
      "06-mobile-dark.png",
      "07-coin-cap-exhausted.png",
      "08-dark-chat-card.png",
    ];
    check(
      expectedShots.every((name) => shots.some((shot) => shot.endsWith(name))),
      `截图齐全（应输出 ${expectedShots.join(" / ")}，实际 ${shots.length} 张）`,
    );
    check(
      shots.length >= expectedShots.length,
      `截图数量 ≥${expectedShots.length}（实际 ${shots.length}）`,
    );
    for (const name of expectedShots) {
      const target = path.join(shotsDir, name);
      if (!existsSync(target)) {
        check(false, `截图文件存在：${path.join(shotsRelDir, name)}`);
        continue;
      }
      const info = await stat(target);
      check(
        info.size > 10_000,
        `截图非空：${path.join(shotsRelDir, name)}（${Math.round(info.size / 1024)}KB）`,
      );
    }

    check(
      linPage?.__giftSendPosts === 2,
      `林一页全程只发 2 次 POST /api/gifts/send（520 玫瑰 + 普通小雏菊；实际 ${linPage?.__giftSendPosts}）`,
    );

    const linFinal = await coinSummaryOf(linAuth.token);
    const expectedLinFinal =
      linStartBalance - ROSE_TOTAL - DAISY.price - (ROSE.price + REMAINING_AFTER_MAIN);
    check(
      linFinal.balance === expectedLinFinal,
      `林一最终余额 = 充值后 − 570 − ${DAISY.price} − ${ROSE.price + REMAINING_AFTER_MAIN} = ${expectedLinFinal}（实际 ${linFinal.balance}）`,
    );
    const suFinal = await coinSummaryOf(suAuth.token);
    check(
      suFinal.balance === suStartBalance + GIFT_COIN_DAILY_CAP,
      `苏晚最终余额 = 初始 ${suStartBalance} + ${GIFT_COIN_DAILY_CAP} = ${suStartBalance + GIFT_COIN_DAILY_CAP}（实际 ${suFinal.balance}）`,
    );
    const linFinalSummary = await giftSummaryOf(linAuth.token);
    check(
      linFinalSummary.coinSentToday === GIFT_COIN_DAILY_CAP &&
        linFinalSummary.coinSentRemaining === 0,
      `最终 coinSentToday / Remaining = ${GIFT_COIN_DAILY_CAP} / 0（实际 ${linFinalSummary.coinSentToday} / ${linFinalSummary.coinSentRemaining}）`,
    );
    check(
      linFinalSummary.sentCount === 3,
      `林一累计送出 3 件（520 玫瑰 + 小雏菊 + 794 玫瑰；实际 ${linFinalSummary.sentCount}）`,
    );
  });
} catch (error) {
  fatalError = error;
  console.error(`\n✘ 验证流程中断：${error.message}`);
  if (error.stack) console.error(error.stack.split("\n").slice(0, 10).join("\n"));
  // 失败现场截图（文件名同样在 shots/gift-coins 允许范围内）。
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

  const groups = [...groupStats.values()].map((group) => ({
    title: group.title,
    passed: group.passed,
    failed: group.failed,
  }));

  const summary = {
    generatedAt: new Date().toISOString(),
    ok,
    fatalError: fatalError ? String(fatalError.message ?? fatalError) : null,
    checks: checks.length,
    failures,
    warnings,
    notes,
    checkNames: checks,
    groups,
    screenshots: shots,
    pageErrors,
    base,
    port: PORT,
    db: externalServer ? null : path.relative(rootDir, dbPath),
    dbKept: !ok && !externalServer,
    staticDir: path.relative(rootDir, staticDir),
    externalServer,
    giftSendPosts: linPage?.__giftSendPosts ?? null,
    balances: {
      linStart: linStartBalance,
      suStart: suStartBalance,
      suCoinName,
    },
  };
  await writeFile(summaryPath, JSON.stringify(summary, null, 2)).catch(() => undefined);

  console.log(
    `\n${ok ? "✔ 全部通过" : "✘ 未通过"}：${checks.length} 项通过 / ${failures.length} 项失败，` +
      `截图 ${shots.length} 张，页面错误 ${pageErrors.length} 条`,
  );
  console.log(`  结果摘要：${path.relative(rootDir, summaryPath)}`);
  console.log("\n分组：");
  for (const group of groups) {
    console.log(
      `  ${group.failed === 0 ? "✔" : "✘"} ${group.title}：${group.passed} 通过 / ${group.failed} 失败`,
    );
  }
  if (notes.length > 0) console.log(`\n· 备注 ${notes.length} 条：\n${notes.join("\n")}`);
  if (warnings.length > 0) console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  if (failures.length > 0) console.log(`\n✘ 失败 ${failures.length} 条：\n${failures.join("\n")}`);
  if (pageErrors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n${pageErrors.join("\n")}`);
  }
  if (!ok) process.exitCode = 1;
}
