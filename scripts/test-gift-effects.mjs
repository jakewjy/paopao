/**
 * 泡泡 · 送礼物特效（10 件礼物各自的专属动画）· 独立端到端验收
 *
 * 规格唯一来源：app/src/giftEffectSpec.ts
 *   —— 10 件礼物的 tier / duration / title / particle / 密度 / 遮罩全部从这里 import 计算，
 *      脚本不手抄任何期望值（档位、时长、粒子名、旁白都跟着规格走）。
 * 目录唯一来源：shared/gifts.ts（GIFT_CATALOG / 价格 / 亲密度 / GIFT_DAILY_CAP）。
 * 浮层 DOM：   app/src/components/GiftEffect.tsx
 * 送礼物弹窗： app/src/components/GiftBoxModal.tsx（Lead 新增「预览特效」按钮）
 *
 * 覆盖（验收 7 条）：
 *  0. 独立服务生命周期：端口 18948 / 独立 DB .data/gift-effects-e2e.db /
 *     独立构建目录 .cache/gift-effects-verify（缺 index.html 时自动构建）/
 *     日志 .cache/gift-effects-verify-logs / 截图 shots/gift-effects/；
 *     跑完关浏览器 / 关服务 / 成功时删自己的 DB；失败保留 DB 并打印服务日志尾巴。
 *  1. 林一(13800000001) 验证码 123456 登录 → 和苏晚(13800000002) 单聊 →
 *     chat-gift-button 打开礼物弹窗（苏晚已预选）→ 审核员(13800000004) API 充 3000 币。
 *  2. 10 件礼物逐件（顺序 = GIFT_CATALOG）：
 *     点礼物格子 → data-tier 与 giftEffectSpec 一致 → 点「预览特效」→
 *     浮层 data-gift-id / data-tier / data-preview="true" / data-reduced="false" 正确、
 *     canvas 已挂载、光柱层与档位一致、卡片含礼物名/特效名/档位名 →
 *     等演出中段（giftEffectSpec.duration × 0.45）截图（10-fx-01-daisy.png … 10-fx-10-promise.png）→ *     点跳过 → 3s 内 detached。任何一件不对就抛错并指出是哪件礼物。
 *     预览期间断言：余额不变、0 次 POST /api/gifts/send、0 条礼物消息、亲密度不变
 *     （GIFT_DAILY_CAP=300，10 件礼物亲密度合计远超上限，所以第 2 步只预览、不真送）。
 *  3. 真送一件小雏菊（祝福语「谢谢你的花」）：
 *     浮层 data-preview="false"、卡片含「苏晚」「已送出给」「亲密度 +2」（+N 由 giftById 计算）、
 *     gift-effect-note 含祝福语 → 等它自然演完（duration + 退场）→
 *     聊天出现 [data-testid="gift-message"][data-gift-id="daisy"]、gift-balance 余额减去价格。
 *  4. 手机 390×844：预览「泡泡城堡」「永恒之约」各截图；documentElement.scrollWidth ≤ 390+2；
 *     点跳过后仍能正常点开礼物格子（主流程没被卡住）。
 *  5. 深色模式（:root[data-appearance="dark"]）：预览「永恒之约」截图。
 *  6. 汇总：.cache/gift-effects-verify-logs/e2e-summary.json
 *     （每件礼物的 tier / 时长 / 截图路径 / 断言结果 + 手机/深色/真送结果 / 页面错误），
 *     最后打印 PASS 行。
 *  7. 全程 0 pageerror、0 非预期 console.error；服务端日志落盘备查。
 *
 * 自带独立服务（不碰 8788 / 18935 / 18943 / 18946 / 18947 等已有端口）：
 *  - 端口默认 18948，启动前先结束自己端口上的旧进程；
 *  - 全新 DB（启动前删掉自己的 db / -shm / -wal），spawn `node server/src/index.ts`；
 *  - 构建产物缺失才构建（FX_REBUILD=1 强制重建，FX_SKIP_BUILD=1 复用已有产物）。
 *
 * Usage（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-gift-effects.mjs
 *
 * 可选 env：
 *   FX_PORT / BASE_URL / FX_EXTERNAL_SERVER=1（接已有服务，不 spawn）/ FX_STATIC_DIR /
 *   FX_DB_PATH / FX_LOG_DIR / FX_REBUILD=1 / FX_SKIP_BUILD=1 / FX_KEEP_DB=1
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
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

/* 目录 / 亲密度规则。 */
const { GIFT_CATALOG, giftById, GIFT_DAILY_CAP } = await import("../shared/gifts.ts");
/* 特效规格：期望的 tier / duration / title / particle 唯一来源。 */
const {
  GIFT_EFFECT_SPECS,
  GIFT_EFFECT_EXIT_MS,
  GIFT_EFFECT_TIER,
  GIFT_EFFECT_TIER_LABEL,
  giftEffectSpec,
  giftTierOfPrice,
} = await import("../app/src/giftEffectSpec.ts");

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.FX_PORT ?? 18948);
const externalServer = process.env.FX_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const staticDir = path.resolve(process.env.FX_STATIC_DIR ?? ".cache/gift-effects-verify");
const dbPath = path.resolve(process.env.FX_DB_PATH ?? ".data/gift-effects-e2e.db");
const logDir = path.resolve(process.env.FX_LOG_DIR ?? ".cache/gift-effects-verify-logs");
const serverLogPath = path.join(logDir, "e2e-gift-effects-server.log");
const summaryPath = path.join(logDir, "e2e-summary.json");
const shotsRelDir = path.join("shots", "gift-effects");
const shotsDir = path.resolve(shotsRelDir);

const PAGE_TIMEOUT = 30_000;
const ACTION_TIMEOUT = 20_000;

/** 手机验收宽度（390×844），横向溢出容差 2px。 */
const MOBILE_WIDTH = 390;
const MOBILE_HEIGHT = 844;

/* 演示 / 种子账号（seedIfEmpty + seedAdminIfMissing 保证存在）。 */
const LIN = { id: "u_lin", phone: "13800000001", name: "林一" };
const SU = { id: "u_su", phone: "13800000002", name: "苏晚" };
const ADMIN = { id: "u_admin", phone: "13800000004", name: "泡泡审核" };
const DEMO_CODE = "123456";

/* 审核员给林一充值（复用 test-gift-intimacy.mjs 的接口写法）。 */
const RECHARGE_AMOUNT = 3000;
const RECHARGE_NOTE = "送礼特效验收充值";

/* 第 3 步真送的礼物与祝福语。 */
const SEND_GIFT_ID = "daisy";
const SEND_GIFT = giftById(SEND_GIFT_ID);
const SEND_NOTE = "谢谢你的花";

/* 第 4 / 5 步要额外截图的礼物。 */
const MOBILE_GIFT_IDS = ["castle", "promise"];
const DARK_GIFT_ID = "promise";

/**
 * 冻结的 data-testid / 属性（GiftEffect.tsx · GiftBoxModal.tsx）。
 *  - gift-item：data-gift-id / data-price / data-tier(1–4)；
 *  - gift-effect：data-gift-id / data-tier / data-preview("true"|"false") / data-reduced；
 *  - gift-message：data-gift-id；
 *  - gift-friend-item（既有）：data-user-id / data-selected("true"|"false")。
 */
const SEL = Object.freeze({
  /* 聊天页 */
  chat: '[data-testid="chat"]',
  chatGiftButton: '[data-testid="chat-gift-button"]',
  chatBadge: '[data-testid="chat-intimacy-badge"]',
  giftMessage: '[data-testid="gift-message"]',
  /* 送礼物弹窗 */
  giftBox: '[data-testid="gift-box"]',
  giftBoxClose: '[data-testid="gift-box-close"]',
  giftGrid: '[data-testid="gift-grid"]',
  giftItem: '[data-testid="gift-item"]',
  friendItem: '[data-testid="gift-friend-item"]',
  note: '[data-testid="gift-note"]',
  send: '[data-testid="gift-send"]',
  balance: '[data-testid="gift-balance"]',
  previewButton: '[data-testid="gift-effect-preview"]',
  /* 特效浮层 */
  effect: '[data-testid="gift-effect"]',
  effectCard: '[data-testid="gift-effect-card"]',
  effectNote: '[data-testid="gift-effect-note"]',
  effectSkip: '[data-testid="gift-effect-skip"]',
  effectCanvas: '[data-testid="gift-effect-canvas"]',
});

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const failures = [];
const warnings = [];
const notes = [];
const pageErrors = [];
const consoleErrors = [];
const shots = [];
/** 10 件礼物逐件的验收记录（写进 e2e-summary.json 的 giftEffects）。 */
const giftRecords = [];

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

/** 和客户端一致的千分位格式化（余额文案用）。 */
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

/** 端口被上一轮残留占用时先结束它（只处理自己端口）。 */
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

/** 独立构建目录缺 index.html 时自动构建（CI 首次跑）；FX_REBUILD=1 强制重建。 */
function ensureBuild() {
  const indexHtml = path.join(staticDir, "index.html");
  const relativeOut = path.relative(rootDir, staticDir);
  if (process.env.FX_SKIP_BUILD === "1") {
    if (!existsSync(indexHtml)) {
      throw new Error(`FX_SKIP_BUILD=1 但构建产物不存在：${relativeOut}/index.html`);
    }
    console.log(`  跳过构建，复用 ${relativeOut}/index.html（FX_SKIP_BUILD=1）`);
    return;
  }
  if (existsSync(indexHtml) && process.env.FX_REBUILD !== "1") {
    console.log(`  复用已有构建产物：${relativeOut}/（FX_REBUILD=1 可强制重建）`);
    return;
  }
  console.log(`  构建前端 → BUILD_OUT=${relativeOut}（首次构建 / FX_REBUILD=1）`);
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
    if (!(await isServerUp(base))) throw new Error(`FX_EXTERNAL_SERVER=1 但 ${base} 不可用`);
    console.log(`  使用已有服务 ${base}（FX_EXTERNAL_SERVER=1，不 spawn）`);
    return null;
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(
      `构建产物不存在：${path.join(path.relative(rootDir, staticDir), "index.html")}；` +
        `请先执行 BUILD_OUT=${path.relative(rootDir, staticDir)} node scripts/build.mjs`,
    );
  }
  // 全新 DB：删掉自己上一轮的库文件（只删自己的路径）。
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
  if (process.env.FX_KEEP_DB === "1") {
    note(`FX_KEEP_DB=1：保留 DB ${path.relative(rootDir, dbPath)}`);
    return;
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
  }
}

/** 失败时打印服务端日志尾巴（只读自己的日志文件）。 */
async function readServerLogTail(lineCount = 40) {
  try {
    if (!existsSync(serverLogPath)) return "";
    const text = await readFile(serverLogPath, "utf8");
    return text.split("\n").slice(-lineCount).join("\n");
  } catch {
    return "";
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

const coinSummaryOf = (token) => api("/api/coins/summary", { token });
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
    consoleErrors.push(`[${label}] console: ${message.text()}`);
  });
}

/**
 * 中和客户端「在线心跳」（页面可见时首屏 / 每 5 分钟自动 POST，服务端可能回「在线交流 +2」）。
 * 本验收只关心礼物扣费，心跳统一降级成 awarded:false，客户端会完全忽略该响应。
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
    // 显式关掉「减少动效」：特效验收要看 canvas / 舞台 / 光柱，data-reduced 应为 "false"。
    reducedMotion: "no-preference",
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
    // 兜底：验证码登录表单（与 test-gift-intimacy.mjs 相同路径）。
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

/** 打开 / 刷新后确保停在和 peerName 的会话里（手机端需要先返回列表）。 */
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

/**
 * 截图。
 * - 普通 UI 截图禁用动画（避免过渡中的半透明）；
 * - 特效截图必须允许动画（animations: "disabled" 会把 CSS 动画快进到终点，
 *   拍不到「正在播放」的舞台与粒子），所以 live: true。
 */
async function screenshot(page, name, { live = false } = {}) {
  const target = path.join(shotsDir, name);
  await page.screenshot({ path: target, ...(live ? {} : { animations: "disabled" }) });
  const relative = path.join(shotsRelDir, name);
  shots.push(relative);
  console.log(`  📸 ${relative}`);
  return target;
}

/**
 * 等演出到「中段」（duration × 0.45）再截图。
 * startedAt 传「点预览 / 送出」之前的 Date.now()（浮层几乎同时挂载），
 * 前面读属性 / 断言的耗时会自动扣掉；慢起势的烟花 / 城堡才能拍到主体。
 * 返回实际截图时刻距演出开始的毫秒数（写进 summary 便于核对）。
 */
async function waitEffectMid(spec, startedAt) {
  const targetAt = Math.round(spec.duration * 0.45);
  const remaining = targetAt - (Date.now() - startedAt);
  if (remaining > 0) await sleep(remaining);
  return Date.now() - startedAt;
}

async function isVisible(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return false;
  return locator.isVisible().catch(() => false);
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

/* ══════════════════════════ 礼物弹窗 helpers ══════════════════════════ */

/** 等礼物弹窗真正可交互：gift-box 可见 + 余额已异步拉回（避免读到加载态）。 */
async function waitGiftBoxReady(page, { targetUserId = null, timeout = PAGE_TIMEOUT } = {}) {
  await page.locator(SEL.giftBox).first().waitFor({ state: "visible", timeout });
  await page.waitForFunction(
    () => {
      const node = document.querySelector('[data-testid="gift-balance"]');
      return Boolean(node) && /(\d[\d,]*)/.test(node.textContent ?? "");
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

/** 打开礼物弹窗：优先聊天头部 chat-gift-button（会预选当前好友），兜底点亲密度徽章。 */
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

async function readGiftBalance(page) {
  return page.evaluate(() => {
    const node = document.querySelector('[data-testid="gift-balance"]');
    if (!node) return null;
    const match = /(\d[\d,]*)/.exec(node.textContent ?? "");
    return match ? Number(match[1].replace(/,/g, "")) : null;
  });
}

/** 读取礼物网格里全部格子的冻结属性（data-gift-id / data-price / data-tier）。 */
async function readGiftItems(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="gift-item"]')].map((node) => ({
      giftId: node.getAttribute("data-gift-id"),
      price: node.getAttribute("data-price"),
      tier: node.getAttribute("data-tier"),
      selected: node.getAttribute("data-selected"),
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
    })),
  );
}

/* ══════════════════════════ 送礼特效浮层 helpers ══════════════════════════ */

/** 等浮层出现且冻结属性都到位（比单纯 visible 更稳：属性是 React 一次提交的）。 */
async function waitEffectAttrs(page, { giftId, tier, preview }, timeout = 6000) {
  try {
    await page.waitForFunction(
      ({ giftId: expectedId, tier: expectedTier, preview: expectedPreview }) => {
        const root = document.querySelector('[data-testid="gift-effect"]');
        if (!root) return false;
        return (
          root.getAttribute("data-gift-id") === expectedId &&
          root.getAttribute("data-tier") === String(expectedTier) &&
          root.getAttribute("data-preview") === expectedPreview
        );
      },
      { giftId, tier, preview },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 读浮层当前状态（属性 / 卡片文案 / 祝福语 / canvas / 光柱 / 舞台节点数 / 覆盖尺寸）。 */
async function readEffect(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="gift-effect"]');
    if (!root) {
      return { present: false, visible: false, viewport: { width: window.innerWidth, height: window.innerHeight } };
    }
    const style = getComputedStyle(root);
    const rect = root.getBoundingClientRect();
    const norm = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const canvas = root.querySelector('[data-testid="gift-effect-canvas"]');
    const card = root.querySelector('[data-testid="gift-effect-card"]');
    const noteNode = root.querySelector('[data-testid="gift-effect-note"]');
    const skipNode = root.querySelector('[data-testid="gift-effect-skip"]');
    const stage = root.querySelector(".gift-fx-stage");
    return {
      present: true,
      visible:
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden",
      giftId: root.getAttribute("data-gift-id"),
      tier: root.getAttribute("data-tier"),
      preview: root.getAttribute("data-preview"),
      reduced: root.getAttribute("data-reduced"),
      rays: Boolean(root.querySelector(".gift-fx-rays")),
      stageNodes: stage ? stage.querySelectorAll("*").length : null,
      canvas: canvas
        ? {
            width: canvas.width,
            height: canvas.height,
            clientWidth: canvas.clientWidth,
            clientHeight: canvas.clientHeight,
          }
        : null,
      cardText: norm(card),
      noteCleanText: norm(noteNode),
      notePresent: Boolean(noteNode),
      skipPresent: Boolean(skipNode),
      rect: { width: rect.width, height: rect.height, left: rect.left, top: rect.top },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

/** 结束当前特效（点「跳过」；失败兜底点浮层左上角 / Esc）；返回 3s 内是否 detached。 */
async function skipEffect(page, timeout = 3000) {
  const root = page.locator(SEL.effect).first();
  if ((await root.count()) === 0) return true;
  const skip = page.locator(SEL.effectSkip).first();
  if (await skip.isVisible().catch(() => false)) {
    await skip.click({ timeout: 3000 }).catch(async () => {
      await page.keyboard.press("Escape").catch(() => undefined);
    });
  } else {
    await page.keyboard.press("Escape").catch(() => undefined);
  }
  try {
    await page.waitForSelector(SEL.effect, { state: "detached", timeout });
    return true;
  } catch {
    // 兜底 1：点浮层本身（组件上 onClick = 跳过）。
    await root.click({ position: { x: 4, y: 4 }, timeout: 2000 }).catch(() => undefined);
    try {
      await page.waitForSelector(SEL.effect, { state: "detached", timeout: 2000 });
      return true;
    } catch {
      // 兜底 2：Esc。
      await page.keyboard.press("Escape").catch(() => undefined);
      try {
        await page.waitForSelector(SEL.effect, { state: "detached", timeout: 2000 });
        return true;
      } catch {
        return false;
      }
    }
  }
}

/** 上一次失败后把浮层清掉，避免卡住后续礼物。 */
async function forceCloseEffect(page) {
  try {
    if ((await page.locator(SEL.effect).count()) === 0) return true;
    return await skipEffect(page, 3000);
  } catch {
    return false;
  }
}

async function waitEffectDetached(page, timeout) {
  try {
    await page.waitForSelector(SEL.effect, { state: "detached", timeout });
    return true;
  } catch {
    return false;
  }
}

/** 读取聊天里已有的礼物卡片（data-gift-id / data-own）。 */
async function readGiftMessages(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="gift-message"]')].map((node) => ({
      giftId: node.getAttribute("data-gift-id"),
      own: node.getAttribute("data-own"),
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
    })),
  );
}

async function waitGiftMessage(page, { giftId, timeout = 12_000 }) {
  try {
    await page.waitForFunction(
      (expectedId) =>
        [...document.querySelectorAll('[data-testid="gift-message"]')].some(
          (node) => node.getAttribute("data-gift-id") === expectedId,
        ),
      giftId,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let fatalError = null;
/** 林一桌面页：后续 §2 / §3 复用（放在 try 外，finally 里的摘要也能读到发送次数）。 */
let linPage = null;
/** 预览阶段结束时的 POST /api/gifts/send 次数（应保持 0）。 */
let previewSendPosts = null;

try {
  /* ── 0. 独立服务 + 演示账号 + 审核员充值 ──────────────────────────── */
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
  note(`林一充值前余额 ${linCoinsBefore.balance}`);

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

  /* ── 1. 林一登录 → 苏晚单聊 → 打开礼物弹窗（苏晚预选） ─────────────── */
  await section("1. 林一登录 → 和苏晚单聊 → chat-gift-button 打开礼物弹窗", async () => {
    const created = await newBrowserPage("林一-桌面");
    linPage = created.page;
    await loginViaDemoUI(linPage, LIN.phone, "林一");
    await waitShell(linPage);
    await waitConversationList(linPage);
    await openConversation(linPage, SU.name);

    check(await isVisible(linPage, SEL.chatGiftButton), "单聊头部有礼物按钮 chat-gift-button");

    await openGiftBox(linPage, { targetUserId: SU.id });
    await screenshot(linPage, "01-gift-box.png");

    // 从聊天进入时当前好友应已预选（既有 gift-friend-item 的 data-selected）。
    const preselected = await linPage.evaluate((userId) => {
      const node = document.querySelector(
        `[data-testid="gift-friend-item"][data-user-id="${userId}"]`,
      );
      return node ? node.getAttribute("data-selected") : null;
    }, SU.id);
    if (preselected === null) {
      note("礼物弹窗里未找到 gift-friend-item[data-user-id=u_su]，跳过「苏晚预选」断言（只影响提示，不判定）");
    } else {
      check(preselected === "true", `从聊天进入时苏晚已预选（data-selected=${preselected}）`);
    }

    const balance = await readGiftBalance(linPage);
    check(
      balance === linStartBalance,
      `弹窗余额 = 充值后余额 ${formatCoin(linStartBalance)}（实际 ${formatCoin(balance)}）`,
    );
    check(await isVisible(linPage, SEL.giftGrid), "礼物网格 gift-grid 可见");
  });

  /* ── 2. 契约自检 + 10 件礼物逐件预览特效（不真送） ─────────────────── */
  await section("2. 契约自检 + 10 件礼物逐件预览（不真送、不扣币、不写消息）", async () => {
    /* 2.1 规格层自检：10 件都有、各不相同、越贵越华丽。 */
    const catalogIds = GIFT_CATALOG.map((item) => item.id);
    check(catalogIds.length === 10, `礼物目录共 10 件（实际 ${catalogIds.length}）`);

    const missing = catalogIds.filter((id) => !GIFT_EFFECT_SPECS[id]);
    check(missing.length === 0, `10 件礼物都登记了特效（缺 ${missing.join(",") || "无"}）`);
    const extra = Object.keys(GIFT_EFFECT_SPECS).filter((id) => !catalogIds.includes(id));
    check(extra.length === 0, `特效登记表没有多余条目（多 ${extra.join(",") || "无"}）`);
    check(
      catalogIds.every((id) => GIFT_EFFECT_SPECS[id].giftId === id),
      "每件礼物的特效 spec.giftId 与目录 id 一致",
    );

    const particles = new Set(catalogIds.map((id) => GIFT_EFFECT_SPECS[id].particle));
    check(particles.size === 10, `10 件礼物使用 10 种不同粒子配方（实际 ${particles.size} 种）`);
    const titles = new Set(catalogIds.map((id) => GIFT_EFFECT_SPECS[id].title));
    check(titles.size === 10, `10 件礼物有 10 个不同的特效名（实际 ${titles.size} 个）`);

    let tierMonotonic = true;
    let durationMonotonic = true;
    const priceBucketMismatches = [];
    for (let index = 0; index < GIFT_CATALOG.length; index += 1) {
      const def = GIFT_CATALOG[index];
      const spec = giftEffectSpec(def.id);
      if (spec.tier < 1 || spec.tier > 4 || !Number.isInteger(spec.tier)) tierMonotonic = false;
      // giftTierOfPrice 是「未登记新礼物」的兜底阈值；登记表里的 tier 才是唯一事实来源，
      // 两者不一致只记录（不判定失败），避免脚本替产品发明规则。
      if (giftTierOfPrice(def.price) !== spec.tier) {
        priceBucketMismatches.push(`${def.id}=${spec.tier}/兜底${giftTierOfPrice(def.price)}`);
      }
      if (index > 0) {
        const previousDef = GIFT_CATALOG[index - 1];
        const previousSpec = giftEffectSpec(previousDef.id);
        if (spec.tier < previousSpec.tier) tierMonotonic = false;
        if (spec.duration <= previousSpec.duration) durationMonotonic = false;
      }
    }
    check(tierMonotonic, "档位随价格单调不减（贵的更华丽，tier 1–4 整数）");
    check(durationMonotonic, "演出时长随价格严格递增");
    if (priceBucketMismatches.length > 0) {
      note(`登记 tier 与 giftTierOfPrice 兜底阈值不同（仅记录，以登记表为准）：${priceBucketMismatches.join("、")}`);
    }

    /* 2.2 浏览器侧前置：10 个礼物格子都在，冻结属性齐全。 */
    must(Boolean(linPage), "林一页面已就绪（§1）");
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    const items = await readGiftItems(linPage);
    check(items.length === GIFT_CATALOG.length, `礼物格子 ${GIFT_CATALOG.length} 个（实际 ${items.length}）`);
    check(
      GIFT_CATALOG.every((def) => items.some((item) => item.giftId === def.id)),
      "礼物格子的 data-gift-id 覆盖全部 10 件礼物",
    );

    /* 2.3 预览前基线：余额 / 亲密度 / 礼物消息 / 发送请求数。 */
    const detailBefore = await giftFriendDetailOf(linAuth.token, SU.id);
    const balanceBeforePreviews = (await coinSummaryOf(linAuth.token)).balance;
    const postsBeforePreviews = linPage.__giftSendPosts;
    const messagesBeforePreviews = (await readGiftMessages(linPage)).length;
    check(
      detailBefore.friend?.total === 0 && detailBefore.records?.length === 0,
      `预览前和林一↔苏晚亲密度为 0、无礼物记录（total=${detailBefore.friend?.total}, records=${detailBefore.records?.length}）`,
    );

    /* 2.4 逐件循环（顺序 = GIFT_CATALOG）。 */
    const failedGifts = [];
    for (let index = 0; index < GIFT_CATALOG.length; index += 1) {
      const def = GIFT_CATALOG[index];
      const spec = giftEffectSpec(def.id);
      const sequence = String(index + 1).padStart(2, "0");
      const screenshotName = `10-fx-${sequence}-${def.id}.png`;
      const record = {
        index: index + 1,
        giftId: def.id,
        name: def.name,
        price: def.price,
        tier: spec.tier,
        tierLabel: GIFT_EFFECT_TIER_LABEL[spec.tier] ?? null,
        duration: spec.duration,
        title: spec.title,
        particle: spec.particle,
        raysExpected: GIFT_EFFECT_TIER[spec.tier]?.rays ?? null,
        screenshot: null,
        passed: false,
        error: null,
        assertions: [],
        observed: null,
      };
      giftRecords.push(record);

      const ok = (condition, label, detail) => {
        const name = `[${def.id}] ${label}${detail ? `（${detail}）` : ""}`;
        if (condition) {
          checks.push(name);
          record.assertions.push(name);
          console.log(`  ✔ ${name}`);
          return true;
        }
        throw new Error(name);
      };

      try {
        console.log(`\n  · 礼物 ${index + 1}/10：${def.emoji ?? ""} ${def.name}（${def.id}）`);

        // 每一件都从「弹窗已打开」开始：上一步若因异常/预览关过弹窗，这里补开。
        await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });

        // 点礼物格子前：data-gift-id / data-price / data-tier 必须与规格一致。
        const item = items.find((entry) => entry.giftId === def.id);
        ok(Boolean(item), `礼物格子存在`);
        ok(item.price === String(def.price), `data-price=${def.price}`, `实际 ${item.price}`);
        ok(
          item.tier === String(spec.tier),
          `礼物格子 data-tier=${spec.tier}（giftEffectSpec）`,
          `实际 ${item.tier}`,
        );

        await selectGiftItem(linPage, def.id);
        const selected = await getAttr(linPage, `${SEL.giftItem}[data-gift-id="${def.id}"]`, "data-selected");
        ok(selected === "true", `点选后 data-selected="true"`, `实际 ${JSON.stringify(selected)}`);

        // 「预览特效」按钮：选中礼物后出现。
        const previewButton = linPage.locator(SEL.previewButton).first();
        const previewVisible = await previewButton
          .waitFor({ state: "visible", timeout: 6000 })
          .then(() => true)
          .catch(() => false);
        ok(
          previewVisible,
          `选中后出现「预览特效」按钮 gift-effect-preview`,
          `可见=${previewVisible}`,
        );

        const sendPostsBeforePreview = linPage.__giftSendPosts;
        // 演出起点（浮层几乎同时挂载）：截图时机与断言耗时都以它为基准。
        const previewClickedAt = Date.now();
        await previewButton.click({ timeout: ACTION_TIMEOUT });

        // 浮层出现 + 冻结属性。
        const appeared = await waitEffectAttrs(
          linPage,
          { giftId: def.id, tier: spec.tier, preview: "true" },
          6000,
        );
        await linPage.waitForTimeout(250);
        const effect = await readEffect(linPage);
        ok(appeared && effect.present && effect.visible, `预览浮层出现`);
        ok(effect.giftId === def.id, `浮层 data-gift-id=${def.id}`, `实际 ${effect.giftId}`);
        ok(effect.tier === String(spec.tier), `浮层 data-tier=${spec.tier}`, `实际 ${effect.tier}`);
        ok(effect.preview === "true", `浮层 data-preview="true"`, `实际 ${JSON.stringify(effect.preview)}`);
        ok(
          effect.reduced === "false",
          `浮层 data-reduced="false"（未开启减少动效，canvas 应存在）`,
          `实际 ${JSON.stringify(effect.reduced)}`,
        );
        ok(
          Boolean(effect.canvas) && effect.canvas.width > 0 && effect.canvas.height > 0,
          `粒子画布 gift-effect-canvas 已挂载`,
          effect.canvas ? `${effect.canvas.width}×${effect.canvas.height}` : "缺失",
        );
        ok(
          effect.rays === GIFT_EFFECT_TIER[spec.tier].rays,
          `光柱层与档位一致（tier ${spec.tier} → rays=${GIFT_EFFECT_TIER[spec.tier].rays}）`,
          `实际 rays=${effect.rays}`,
        );
        ok(
          effect.cardText.includes(def.name),
          `卡片含礼物名「${def.name}」`,
          effect.cardText,
        );
        ok(
          effect.cardText.includes(spec.title),
          `卡片含特效名「${spec.title}」`,
          effect.cardText,
        );
        ok(
          effect.cardText.includes(GIFT_EFFECT_TIER_LABEL[spec.tier]),
          `卡片档位角标「${GIFT_EFFECT_TIER_LABEL[spec.tier]}」`,
          effect.cardText,
        );
        ok(
          effect.cardText.includes("特效预览"),
          `预览态卡片不伪装成已送达（含「特效预览」）`,
          effect.cardText,
        );
        ok(
          effect.rect.width >= effect.viewport.width - 2 &&
            effect.rect.height >= effect.viewport.height - 2,
          `浮层覆盖整个视口（${Math.round(effect.rect.width)}×${Math.round(effect.rect.height)}）`,
          `视口 ${effect.viewport.width}×${effect.viewport.height}`,
        );

        // 演出中段截图（duration × 0.45，时长从 giftEffectSpec 取）：
        // 固定 ~700ms 会拍到烟花的空场，中段才能看到礼花 / 城堡粒子。
        const screenshotAtMs = await waitEffectMid(spec, previewClickedAt);
        await screenshot(linPage, screenshotName, { live: true });
        record.screenshot = path.join(shotsRelDir, screenshotName);

        // 点跳过 → 3s 内 detached。
        const skipped = await skipEffect(linPage, 3000);
        ok(skipped, `点「跳过」后浮层 3s 内消失（detached）`);

        // 预览不送礼：请求数不变。
        ok(
          linPage.__giftSendPosts === sendPostsBeforePreview,
          `预览未触发 POST /api/gifts/send`,
          `预览期间新增 ${linPage.__giftSendPosts - sendPostsBeforePreview} 次`,
        );

        record.observed = {
          tierAttr: effect.tier,
          previewAttr: effect.preview,
          reducedAttr: effect.reduced,
          rays: effect.rays,
          stageNodes: effect.stageNodes,
          canvas: effect.canvas,
          cardText: effect.cardText,
          viewportCovered: true,
          screenshotAtMs,
          screenshotTargetMs: Math.round(spec.duration * 0.45),
        };
        record.passed = true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        record.error = message;
        failedGifts.push(def.id);
        failures.push(`礼物 ${def.id}（${def.name}）特效验收失败：${message}`);
        console.log(`  ✘ 礼物 ${def.id}（${def.name}）特效验收失败：${message}`);
        // 清掉可能残留的浮层，尽量让后面的礼物继续验证。
        const cleaned = await forceCloseEffect(linPage);
        if (!cleaned) warn(`礼物 ${def.id} 验收失败后浮层未能关闭，后续礼物可能受影响`);
        if (!(await isVisible(linPage, SEL.giftBox))) {
          await openGiftBox(linPage, { targetUserId: SU.id }).catch(() => undefined);
        }
      }
    }

    /* 2.5 预览 10 件之后：不扣币、不加亲密度、不写消息、不发请求。 */
    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    const balanceAfterPreviews = (await coinSummaryOf(linAuth.token)).balance;
    const detailAfter = await giftFriendDetailOf(linAuth.token, SU.id);
    const messagesAfterPreviews = (await readGiftMessages(linPage)).length;
    previewSendPosts = linPage.__giftSendPosts;

    check(
      balanceAfterPreviews === balanceBeforePreviews,
      `预览 10 件礼物不扣币（余额 ${formatCoin(balanceBeforePreviews)}）`,
      `实际 ${formatCoin(balanceAfterPreviews)}`,
    );
    check(
      detailAfter.friend?.total === 0 && detailAfter.records?.length === 0,
      `预览不加亲密度、不写礼物记录（total=${detailAfter.friend?.total}, records=${detailAfter.records?.length}）`,
    );
    check(
      messagesAfterPreviews === messagesBeforePreviews,
      `预览不在聊天里写礼物消息（${messagesBeforePreviews} → ${messagesAfterPreviews}）`,
    );
    check(
      linPage.__giftSendPosts === postsBeforePreviews,
      `预览全程 0 次 POST /api/gifts/send`,
      `实际 ${linPage.__giftSendPosts - postsBeforePreviews} 次`,
    );
    const passedCount = giftRecords.filter((record) => record.passed).length;
    check(passedCount === GIFT_CATALOG.length, `10/10 件礼物的预览特效断言通过（实际 ${passedCount}/10）`);

    if (failedGifts.length > 0) {
      throw new Error(`以下礼物的特效验收失败：${failedGifts.join(", ")}`);
    }
  });

  /* ── 3. 真送小雏菊：完整送达态 + 聊天卡片 + 扣费 ───────────────────── */
  await section("3. 真送小雏菊（谢谢你的花）→ data-preview=false / 卡片亲密度+2 / 余额 −10", async () => {
    must(Boolean(linPage), "林一页面已就绪（§1）");
    must(Boolean(SEND_GIFT), `礼物目录里有 ${SEND_GIFT_ID}`);
    const spec = giftEffectSpec(SEND_GIFT_ID);

    await ensureGiftBoxOpen(linPage, { targetUserId: SU.id });
    const balanceBeforeSend = (await coinSummaryOf(linAuth.token)).balance;
    const postsBeforeSend = linPage.__giftSendPosts;

    await selectGiftItem(linPage, SEND_GIFT_ID);
    const noteInput = linPage.locator(SEL.note).first();
    await noteInput.waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
    await noteInput.fill(SEND_NOTE);
    await linPage.waitForTimeout(200);
    check(
      (await noteInput.inputValue()) === SEND_NOTE,
      `祝福语写入 gift-note：「${SEND_NOTE}」`,
    );

    // 演出起点：真送截图同样取 duration × 0.45 的中段。
    const sendClickedAt = Date.now();
    await linPage.locator(SEL.send).first().click({ timeout: ACTION_TIMEOUT });

    const appeared = await waitEffectAttrs(
      linPage,
      { giftId: SEND_GIFT_ID, tier: spec.tier, preview: "false" },
      10_000,
    );
    await linPage.waitForTimeout(250);
    const effect = await readEffect(linPage);
    must(appeared && effect.present && effect.visible, "真送后播放特效浮层（data-preview=false）");
    check(effect.giftId === SEND_GIFT_ID, `浮层 data-gift-id=${SEND_GIFT_ID}（实际 ${effect.giftId}）`);
    check(effect.tier === String(spec.tier), `浮层 data-tier=${spec.tier}（实际 ${effect.tier}）`);
    check(
      effect.preview === "false",
      `真送时 data-preview="false"（不是预览）`,
      `实际 ${JSON.stringify(effect.preview)}`,
    );
    check(effect.reduced === "false", `真送浮层 data-reduced="false"（实际 ${effect.reduced}）`);
    check(
      Boolean(effect.canvas) && effect.canvas.width > 0,
      "真送浮层有粒子画布 gift-effect-canvas",
    );
    check(
      effect.cardText.includes(SU.name),
      `卡片含收礼人「${SU.name}」`,
      effect.cardText,
    );
    check(
      effect.cardText.includes("已送出给"),
      `卡片是送达文案（含「已送出给」）`,
      effect.cardText,
    );
    check(
      effect.cardText.includes(`亲密度 +${SEND_GIFT.intimacy}`),
      `卡片含「亲密度 +${SEND_GIFT.intimacy}」（giftById(${SEND_GIFT_ID}).intimacy）`,
      effect.cardText,
    );
    check(
      effect.notePresent && effect.noteCleanText.includes(SEND_NOTE),
      `卡片祝福语 gift-effect-note 含「${SEND_NOTE}」`,
      effect.noteCleanText,
    );
    check(
      effect.cardText.includes(GIFT_EFFECT_TIER_LABEL[spec.tier]),
      `卡片档位角标「${GIFT_EFFECT_TIER_LABEL[spec.tier]}」`,
      effect.cardText,
    );

    // 真送只发一次请求，且请求已成功（浮层出现说明送出成功）。
    check(
      linPage.__giftSendPosts === postsBeforeSend + 1,
      `点击送出只发 1 次 POST /api/gifts/send（实际 ${linPage.__giftSendPosts - postsBeforeSend} 次）`,
    );

    // 演出中段截图（duration × 0.45），然后等它自然演完（不点跳过：验证 duration + 退场自动结束）。
    const sendScreenshotAtMs = await waitEffectMid(spec, sendClickedAt);
    await screenshot(linPage, "15-real-send-daisy.png", { live: true });
    note(`真送特效截图时刻 ${sendScreenshotAtMs}ms（目标 ${Math.round(spec.duration * 0.45)}ms）`);

    const autoEndTimeout = spec.duration + GIFT_EFFECT_EXIT_MS + 5000;
    const autoEnded = await waitEffectDetached(linPage, autoEndTimeout);
    check(
      autoEnded,
      `浮层自然演完并退场（duration ${spec.duration}ms + 退场 ${GIFT_EFFECT_EXIT_MS}ms）`,
      `等待上限 ${autoEndTimeout}ms`,
    );

    // 聊天里出现小雏菊礼物卡片。
    check(
      await waitGiftMessage(linPage, { giftId: SEND_GIFT_ID }),
      `聊天里出现 [data-testid="gift-message"][data-gift-id="${SEND_GIFT_ID}"]`,
    );
    const messages = await readGiftMessages(linPage);
    const card = messages.find((item) => item.giftId === SEND_GIFT_ID);
    check(Boolean(card) && card.own === "true", `礼物卡片 data-own="true"（自己送出）`);
    check(Boolean(card) && card.text.includes(SEND_NOTE), `聊天礼物卡片含祝福语「${SEND_NOTE}」`);

    // 礼物弹窗余额减去该礼物价格。
    if (!(await isVisible(linPage, SEL.giftBox))) {
      await openGiftBox(linPage, { targetUserId: SU.id });
    }
    const expectedBalance = balanceBeforeSend - SEND_GIFT.price;
    check(
      await waitSelectorNumber(linPage, SEL.balance, expectedBalance),
      `gift-balance 余额减去 ${SEND_GIFT.name} 价格 ${SEND_GIFT.price}（${formatCoin(balanceBeforeSend)} → ${formatCoin(expectedBalance)}）`,
    );
    const apiBalance = (await coinSummaryOf(linAuth.token)).balance;
    check(
      apiBalance === expectedBalance,
      `服务端余额同步（${formatCoin(apiBalance)}）`,
      `期望 ${formatCoin(expectedBalance)}`,
    );

    // 亲密度 +N（从 giftById 计算）。
    const detail = await giftFriendDetailOf(linAuth.token, SU.id);
    check(
      detail.friend?.total === SEND_GIFT.intimacy,
      `亲密度 total=${SEND_GIFT.intimacy}（实际 ${detail.friend?.total}）`,
    );
    check(
      detail.records?.length === 1 && detail.records[0]?.direction === "sent",
      `礼物记录新增 1 条 sent（实际 ${detail.records?.length} 条）`,
    );
    check(
      detail.records?.[0]?.giftId === SEND_GIFT_ID ||
        detail.records?.[0]?.giftName === SEND_GIFT.name,
      `礼物记录是 ${SEND_GIFT.name}`,
      JSON.stringify(detail.records?.[0] ?? null).slice(0, 200),
    );

    // 截图前关掉礼物弹窗：不然聊天里的礼物卡片会被弹窗挡住，截图证明不了「聊天里出现卡片」。
    check(await closeGiftBox(linPage), "关闭礼物弹窗（让聊天礼物卡片露出，供截图取证）");
    await linPage
      .locator(`${SEL.giftMessage}[data-gift-id="${SEND_GIFT_ID}"]`)
      .first()
      .scrollIntoViewIfNeeded()
      .catch(() => undefined);
    await linPage.waitForTimeout(500);
    await screenshot(linPage, "16-chat-gift-message.png");
    note(`真送后余额 ${formatCoin(apiBalance)}，和林一↔苏晚亲密度 ${detail.friend?.total}`);
  });

  /* ── 4. 手机 390×844：城堡 / 永恒之约预览 + 不横向溢出 + 主流程可继续 ── */
  await section("4. 390×844 手机：预览城堡 / 永恒之约、不横向溢出、跳过后仍能选礼物", async () => {
    const created = await newBrowserPage("林一-手机", {
      token: linAuth.token,
      viewport: { width: MOBILE_WIDTH, height: MOBILE_HEIGHT },
      mobile: true,
    });
    const mobilePage = created.page;
    await gotoApp(mobilePage);
    await waitShell(mobilePage);
    await waitConversationList(mobilePage);
    await ensureChatOpen(mobilePage, SU.name);
    await openGiftBox(mobilePage, { targetUserId: SU.id, label: "手机端礼物弹窗" });

    for (const [slot, giftId] of MOBILE_GIFT_IDS.entries()) {
      const def = giftById(giftId);
      const spec = giftEffectSpec(giftId);
      const name = `1${slot + 1}-mobile-${giftId}.png`;
      must(Boolean(def), `礼物目录里有 ${giftId}`);
      console.log(`\n  · 手机预览 ${def.name}（${giftId}）`);

      await selectGiftItem(mobilePage, giftId);
      const previewButton = mobilePage.locator(SEL.previewButton).first();
      await previewButton.waitFor({ state: "visible", timeout: 6000 });
      const previewClickedAt = Date.now();
      await previewButton.click({ timeout: ACTION_TIMEOUT });
      must(
        await waitEffectAttrs(mobilePage, { giftId, tier: spec.tier, preview: "true" }, 6000),
        `手机端 ${def.name} 特效浮层出现（data-preview=true）`,
      );
      await waitEffectMid(spec, previewClickedAt);

      const layout = await mobilePage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
        effectRect: (() => {
          const node = document.querySelector('[data-testid="gift-effect"]');
          if (!node) return null;
          const rect = node.getBoundingClientRect();
          return { width: rect.width, height: rect.height, left: rect.left, top: rect.top };
        })(),
      }));
      check(
        layout.scrollWidth <= MOBILE_WIDTH + 2,
        `手机端（${def.name}）documentElement.scrollWidth ${layout.scrollWidth} ≤ ${MOBILE_WIDTH}+2`,
        `视口宽 ${layout.viewport}`,
      );
      check(
        Boolean(layout.effectRect) &&
          layout.effectRect.width >= layout.viewport - 2,
        `手机端特效浮层铺满宽度（${Math.round(layout.effectRect?.width ?? -1)}）`,
      );

      await screenshot(mobilePage, name, { live: true });
      check(
        await skipEffect(mobilePage, 3000),
        `手机端 ${def.name} 点跳过后浮层消失`,
      );
      check(
        await isVisible(mobilePage, SEL.giftBox),
        `手机端 ${def.name} 跳过后礼物弹窗仍在`,
      );
    }

    // 跳过后主流程没被卡住：还能正常点开礼物格子并唤起预览按钮。
    const rose = giftById("rose");
    await selectGiftItem(mobilePage, rose.id);
    const roseSelected = await getAttr(
      mobilePage,
      `${SEL.giftItem}[data-gift-id="${rose.id}"]`,
      "data-selected",
    );
    check(roseSelected === "true", `手机端跳过后仍能选中玫瑰（data-selected=${roseSelected}）`);
    check(
      await isVisible(mobilePage, SEL.previewButton),
      "手机端跳过后「预览特效」按钮仍可用（主流程未被特效卡住）",
    );
    await screenshot(mobilePage, "13-mobile-after-skip.png");
  });

  /* ── 5. 深色模式：预览永恒之约截图 ─────────────────────────────────── */
  await section("5. 深色模式（data-appearance=dark）：预览永恒之约截图", async () => {
    const created = await newBrowserPage("林一-深色桌面", {
      token: linAuth.token,
      viewport: { width: 1280, height: 900 },
      storage: { "paopao-appearance": "dark" },
    });
    const darkPage = created.page;
    await gotoApp(darkPage);
    await waitShell(darkPage);
    await waitConversationList(darkPage);
    const appearance = await darkPage.evaluate(() => ({
      appearance: document.documentElement.getAttribute("data-appearance"),
      resolved: document.documentElement.getAttribute("data-resolved-appearance"),
    }));
    check(
      appearance.appearance === "dark",
      `深色模式生效 :root[data-appearance="dark"]（实际 ${appearance.appearance}）`,
    );
    check(
      appearance.resolved === "dark",
      `data-resolved-appearance="dark"（实际 ${appearance.resolved}）`,
    );

    await ensureChatOpen(darkPage, SU.name);
    await openGiftBox(darkPage, { targetUserId: SU.id, label: "深色礼物弹窗" });
    const def = giftById(DARK_GIFT_ID);
    const spec = giftEffectSpec(DARK_GIFT_ID);
    await selectGiftItem(darkPage, DARK_GIFT_ID);
    const previewButton = darkPage.locator(SEL.previewButton).first();
    await previewButton.waitFor({ state: "visible", timeout: 6000 });
    const previewClickedAt = Date.now();
    await previewButton.click({ timeout: ACTION_TIMEOUT });
    must(
      await waitEffectAttrs(darkPage, { giftId: DARK_GIFT_ID, tier: spec.tier, preview: "true" }, 6000),
      `深色下 ${def.name} 特效浮层出现`,
    );
    await waitEffectMid(spec, previewClickedAt);
    const effect = await readEffect(darkPage);
    check(effect.present && effect.visible, "深色下特效浮层可见");
    check(effect.tier === String(spec.tier), `深色下 data-tier=${spec.tier}（实际 ${effect.tier}）`);
    check(effect.preview === "true", `深色下 data-preview="true"（实际 ${effect.preview}）`);
    await screenshot(darkPage, "14-dark-promise.png", { live: true });
    check(await skipEffect(darkPage, 3000), "深色下点跳过后浮层消失");
  });

  /* ── 6. 零报错 / 截图齐全 / 逐件记录 ──────────────────────────────── */
  console.log("\n── 6. 零报错 / 截图齐全 / 逐件记录 ──");
  check(
    pageErrors.length === 0,
    `全程 0 pageerror（实际 ${pageErrors.length} 条）` +
      (pageErrors.length ? `：\n${pageErrors.slice(0, 10).join("\n")}` : ""),
  );
  check(
    consoleErrors.length === 0,
    `全程 0 非预期 console.error（实际 ${consoleErrors.length} 条）` +
      (consoleErrors.length ? `：\n${consoleErrors.slice(0, 10).join("\n")}` : ""),
  );

  const expectedShots = [
    "01-gift-box.png",
    ...GIFT_CATALOG.map(
      (def, index) => `10-fx-${String(index + 1).padStart(2, "0")}-${def.id}.png`,
    ),
    ...MOBILE_GIFT_IDS.map((giftId, index) => `1${index + 1}-mobile-${giftId}.png`),
    "13-mobile-after-skip.png",
    "14-dark-promise.png",
    "15-real-send-daisy.png",
    "16-chat-gift-message.png",
  ];
  check(
    expectedShots.every((name) => shots.some((shot) => shot.endsWith(name))),
    `截图齐全（应输出 ${expectedShots.length} 张：${expectedShots.join(" / ")}）`,
    `实际 ${shots.length} 张`,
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
    giftRecords.length === GIFT_CATALOG.length,
    `逐件记录 ${GIFT_CATALOG.length} 条（实际 ${giftRecords.length}）`,
  );
  check(
    giftRecords.every((record) => record.passed && record.screenshot),
    `10 件礼物均有 tier / 时长 / 截图 / 断言通过记录`,
    `失败：${giftRecords.filter((record) => !record.passed).map((record) => record.giftId).join(",") || "无"}`,
  );
  check(
    giftRecords.every(
      (record) =>
        record.tier === giftEffectSpec(record.giftId).tier &&
        record.duration === giftEffectSpec(record.giftId).duration &&
        record.title === giftEffectSpec(record.giftId).title,
    ),
    "逐件记录的 tier / duration / title 与 giftEffectSpec 一致",
  );
  note(`GIFT_DAILY_CAP=${GIFT_DAILY_CAP}：10 件礼物亲密度合计远超上限，因此第 2 步只预览；只有第 3 步真送 1 件`);
} catch (error) {
  fatalError = error;
  console.error(`\n✘ 验证流程中断：${error.message}`);
  if (error.stack) console.error(error.stack.split("\n").slice(0, 10).join("\n"));
  // 失败现场截图（文件名同样在 shots/gift-effects 允许范围内）。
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

  const giftSummary = giftRecords.map((record) => ({
    index: record.index,
    giftId: record.giftId,
    name: record.name,
    price: record.price,
    tier: record.tier,
    tierLabel: record.tierLabel,
    duration: record.duration,
    title: record.title,
    particle: record.particle,
    raysExpected: record.raysExpected,
    screenshot: record.screenshot,
    passed: record.passed,
    error: record.error,
    assertions: record.assertions,
    observed: record.observed,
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
    giftEffects: giftSummary,
    giftEffectsPassed: giftSummary.filter((item) => item.passed).length,
    giftEffectsTotal: giftSummary.length,
    screenshots: shots,
    pageErrors,
    consoleErrors,
    previewSendPosts,
    base,
    port: PORT,
    db: externalServer ? null : path.relative(rootDir, dbPath),
    dbKept: !ok && !externalServer,
    staticDir: path.relative(rootDir, staticDir),
    shotsDir: shotsRelDir,
    externalServer,
  };
  await writeFile(summaryPath, JSON.stringify(summary, null, 2)).catch(() => undefined);

  console.log(
    `\n${ok ? "✔ 全部通过" : "✘ 未通过"}：${checks.length} 项通过 / ${failures.length} 项失败，` +
      `礼物 ${giftSummary.filter((item) => item.passed).length}/${giftSummary.length} 件，` +
      `截图 ${shots.length} 张，pageerror ${pageErrors.length} 条，console.error ${consoleErrors.length} 条`,
  );
  console.log(`  结果摘要：${path.relative(rootDir, summaryPath)}`);
  console.log(`  截图目录：${shotsRelDir}/`);

  // 失败保留现场：打印 DB 位置 + 服务端日志尾巴。
  if (!ok) {
    console.log(
      `\n✘ 失败现场已保留：DB ${externalServer ? "(外部服务，未管理)" : path.relative(rootDir, dbPath)}` +
        `（成功时才会删除；FX_KEEP_DB=1 也可强制保留）`,
    );
    const tail = await readServerLogTail(40);
    if (tail) console.log(`\n── 服务端日志尾巴（${path.relative(rootDir, serverLogPath)}）──\n${tail}`);
  }

  if (notes.length > 0) console.log(`\n· 备注 ${notes.length} 条：\n${notes.join("\n")}`);
  if (warnings.length > 0) console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  if (failures.length > 0) console.log(`\n✘ 失败 ${failures.length} 条：\n${failures.join("\n")}`);
  if (pageErrors.length > 0) console.log(`\n页面错误（pageerror）：\n${pageErrors.join("\n")}`);
  if (consoleErrors.length > 0) console.log(`\n页面 console.error：\n${consoleErrors.join("\n")}`);

  if (ok) {
    console.log(
      `\nPASS 送礼特效验收通过：10/10 件礼物都有自己的特效且档位正确，` +
        `${shots.length} 张截图 → ${shotsRelDir}/`,
    );
  }
  if (!ok) process.exitCode = 1;
}
