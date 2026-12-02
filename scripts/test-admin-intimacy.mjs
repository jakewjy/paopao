/**
 * 泡泡 · 审核工作台 + 审核员调整亲密度端到端验收
 * （ADMIN_WORKBENCH_SPEC.md / ADMIN_INTIMACY_SPEC.md / shared/gifts.ts）。
 *
 * 覆盖清单：
 *  1. 审核员（13800000004 / 验证码 123456，仅本机入口）登录 → 主页面直接是
 *     「审核工作台」（左侧 8 个功能按顺序、默认停在待审核）→ 点第 8 项「亲密度」；
 *  2. 选两个人：搜索「林一」选中 → 搜「苏晚」选中 → 当前亲密度 0 / Lv.1 初识 / 当前是好友；
 *  3. 增加 50 + 备注「客服补偿」→ toast「已给 林一 和 苏晚 增加 50 亲密度（累计 50）」、
 *     累计 50 / Lv.2 熟络、「最近调整」第一条 +50 带备注；
 *  4. 恢复 20 → 出现「会比现在少 30 点」提示 → toast「已把 … 恢复为 20」、累计 20、
 *     「最近调整」第一条 → 20；
 *  5. 刷新页面后重新打开：亲密度仍是 20（服务端持久化）；
 *  6. 第二个 context 登录林一：和苏晚的聊天头部徽章 data-total=20 / data-level=2；
 *  7. 非法输入：增加 0 / 100000 显示内联错误且提交禁用；恢复成当前值 20 提示「不需要恢复」且禁用；
 *  8. API 边界：非管理员 POST → 403；同一个人 400；AI 账号 404；数值 100000 → 400；
 *  9. 手机 390×844 + 深色：「发现 → 审核中心 → 亲密度」单栏、不横向溢出、提交按钮 ≥44px，截图；
 * 10. 截图输出 shots/admin-intimacy/；全程无 pageerror / 非预期 console.error。
 *
 * 自带独立服务生命周期（不碰 8787 / 8788 / 18947 / 18948 等已有端口）：
 *  - 端口默认 18952，启动前先结束自己端口上的旧进程；
 *  - 独立构建目录 .cache/admin-intimacy-verify（每次运行重建，AI_SKIP_BUILD=1 跳过）；
 *  - 全新 DB .data/admin-intimacy-e2e.db，spawn `node server/src/index.ts`；
 *  - 跑完关闭浏览器 / 服务；成功时删除自己的 DB（失败保留现场便于排查）。
 *
 * Usage（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" pnpm test:admin-intimacy
 *
 * 可选 env：
 *   AI_PORT / BASE_URL / AI_EXTERNAL_SERVER=1（接已有服务，不 spawn）/ AI_STATIC_DIR /
 *   AI_DB_PATH / AI_LOG_DIR / AI_SKIP_BUILD=1 / AI_KEEP_DB=1
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, openSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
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
const { chromium } = await import("playwright");
const { ADMIN_INTIMACY_MAX, intimacyStatus } = await import("../shared/gifts.ts");

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.AI_PORT ?? 18952);
const externalServer = process.env.AI_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const staticDir = path.resolve(process.env.AI_STATIC_DIR ?? ".cache/admin-intimacy-verify");
const dbPath = path.resolve(process.env.AI_DB_PATH ?? ".data/admin-intimacy-e2e.db");
const logDir = path.resolve(process.env.AI_LOG_DIR ?? ".cache/admin-intimacy-verify-logs");
const serverLogPath = path.join(logDir, "e2e-admin-intimacy-server.log");
const summaryPath = path.join(logDir, "e2e-summary.json");
const shotsRelDir = path.join("shots", "admin-intimacy");
const shotsDir = path.resolve(shotsRelDir);

const PAGE_TIMEOUT = 30_000;
const ACTION_TIMEOUT = 20_000;

const ADMIN = { phone: "13800000004", name: "泡泡审核" };
const LIN = { phone: "13800000001", name: "林一" };
const SU = { phone: "13800000002", name: "苏晚" };
const CHEN = { phone: "13800000003", name: "陈默" };
const AI_ASSISTANT_USER_ID = "u_ai_assistant";
const DEMO_CODE = "123456";

/** 本脚本的两步数值与备注（与 ADMIN_INTIMACY_SPEC.md §九 一致）。 */
const ADD_AMOUNT = 50;
const RESTORE_AMOUNT = 20;
const NOTE_TEXT = "客服补偿";

/** 期望值全部从 shared 的等级函数算，不抄第二份。 */
const STATUS_0 = intimacyStatus(0);
const STATUS_50 = intimacyStatus(ADD_AMOUNT);
const STATUS_20 = intimacyStatus(RESTORE_AMOUNT);

/* 契约 §4.3 冻结的 data-testid（勿改名）。 */
const SEL = Object.freeze({
  workbench: '[data-testid="admin-workbench"]',
  workbenchTitle: ".admin-workbench-title h1",
  workbenchBack: ".admin-workbench-back",
  navItem: ".admin-nav-item",
  tab: '[data-testid="admin-nav-intimacy"]',
  panel: '[data-testid="admin-intimacy-panel"]',
  searchA: '[data-testid="admin-intimacy-search-a"]',
  searchB: '[data-testid="admin-intimacy-search-b"]',
  resultsA: '[data-testid="admin-intimacy-results-a"]',
  resultsB: '[data-testid="admin-intimacy-results-b"]',
  member: '[data-testid="admin-intimacy-member"]',
  selectedA: '[data-testid="admin-intimacy-selected-a"]',
  selectedB: '[data-testid="admin-intimacy-selected-b"]',
  clearA: '[data-testid="admin-intimacy-clear-a"]',
  current: '[data-testid="admin-intimacy-current"]',
  total: '[data-testid="admin-intimacy-total"]',
  level: '[data-testid="admin-intimacy-level"]',
  meta: '[data-testid="admin-intimacy-meta"]',
  modeAdd: '[data-testid="admin-intimacy-mode-add"]',
  modeRestore: '[data-testid="admin-intimacy-mode-restore"]',
  amount: '[data-testid="admin-intimacy-amount"]',
  amountError: '[data-testid="admin-intimacy-amount-error"]',
  note: '[data-testid="admin-intimacy-note"]',
  noteCount: '[data-testid="admin-intimacy-note-count"]',
  submit: '[data-testid="admin-intimacy-submit"]',
  history: '[data-testid="admin-intimacy-history"]',
  historyItem: '[data-testid="admin-intimacy-history-item"]',
  empty: '[data-testid="admin-intimacy-empty"]',
  same: '[data-testid="admin-intimacy-same"]',
  downgrade: '[data-testid="admin-intimacy-downgrade"]',
  chatBadge: '[data-testid="chat-intimacy-badge"]',
  toast: ".toast",
});

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const failures = [];
const notes = [];
const pageErrors = [];
const consoleErrors = [];
const shots = [];

function check(condition, name, detail) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
  } else {
    const message = detail ? `${name}（${detail}）` : name;
    failures.push(message);
    console.log(`  ✘ ${message}`);
  }
}

function note(text) {
  notes.push(text);
  console.log(`  · ${text}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function shot(page, name) {
  const file = path.join(shotsDir, name);
  await page.screenshot({ path: file });
  shots.push(path.relative(rootDir, file));
  console.log(`  · 截图 ${path.relative(rootDir, file)}`);
}

/* ══════════════════════════ 服务生命周期 ══════════════════════════ */

let server = null;
let browser = null;
let serverLog = null;

async function waitForServer(timeoutMs = 25_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(`${base}/api/version`);
      if (response.ok) return;
    } catch {
      // 还没起来
    }
    await sleep(250);
  }
  throw new Error(`服务在 ${timeoutMs}ms 内没有启动：${serverLogPath}`);
}

/** 端口上可能残留上一次失败运行的进程：先结束它（只结束自己端口的）。 */
function killStalePort() {
  try {
    const output = execFileSync("lsof", ["-ti", `tcp:${PORT}`], {
      encoding: "utf8",
    }).trim();
    for (const pid of output.split(/\s+/).filter(Boolean)) {
      const value = Number(pid);
      if (Number.isFinite(value) && value !== process.pid) {
        try {
          process.kill(value, "SIGTERM");
        } catch {
          // 进程可能已退出
        }
      }
    }
  } catch {
    // 端口空闲
  }
}

async function startServer() {
  if (externalServer) {
    note(`复用已有服务 ${base}（AI_EXTERNAL_SERVER=1）`);
    await waitForServer();
    return;
  }
  killStalePort();
  // 给旧进程一点退出时间，避免新进程 EADDRINUSE 后又连回旧服务。
  await sleep(500);
  await rm(`${dbPath}-wal`, { force: true });
  await rm(`${dbPath}-shm`, { force: true });
  await rm(dbPath, { force: true });
  await mkdir(logDir, { recursive: true });
  serverLog = openSync(serverLogPath, "w");
  server = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
    },
    stdio: ["ignore", serverLog, serverLog],
  });
  server.on("exit", (code) => {
    if (code !== 0 && code !== null) {
      console.error(`服务进程退出（code=${code}），日志：${serverLogPath}`);
    }
  });
  await waitForServer();
  note(`独立服务 ${base}（DB ${path.relative(rootDir, dbPath)}）`);
}

async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // 已退出
      }
      resolve();
    }, 4000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

/* ══════════════════════════ 浏览器小工具 ══════════════════════════ */

function trackPage(page) {
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
    console.log(`  ! pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // 浏览器扩展 / favicon 之类的噪音不算产品错误。
    if (/favicon|Failed to load resource: the server responded with a status of 404/i.test(text)) {
      return;
    }
    consoleErrors.push(text);
    console.log(`  ! console.error: ${text}`);
  });
}

async function loginViaApi(phone) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: DEMO_CODE }),
  });
  const payload = await response.json();
  if (!response.ok || !payload.token) {
    throw new Error(`登录失败（${phone}）：${JSON.stringify(payload)}`);
  }
  return payload;
}

async function openAs(browserInstance, login, viewport, appearance) {
  const context = await browserInstance.newContext({
    viewport,
    isMobile: viewport.width <= 430,
    hasTouch: viewport.width <= 430,
    deviceScaleFactor: viewport.width <= 430 ? 2 : 1,
  });
  const page = await context.newPage();
  trackPage(page);
  await page.addInitScript(
    ([token, mode]) => {
      localStorage.setItem("paopao_token", token);
      if (mode) localStorage.setItem("paopao-appearance", mode);
    },
    [login.token, appearance ?? ""],
  );
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  return { context, page };
}

/**
 * 确认当前在审核工作台；如果被手动切回聊天了，再从侧栏 / 手机「发现」页的
 * 「审核工作台」入口打开（管理员登录后的默认主页面就是工作台）。
 */
async function ensureWorkbench(page, mobile = false) {
  const workbench = page.locator(SEL.workbench);
  if (await workbench.first().isVisible().catch(() => false)) return;

  if (mobile) {
    const discover = page.locator('button[aria-label="发现"]').filter({ visible: true }).first();
    await discover.waitFor({ state: "visible", timeout: ACTION_TIMEOUT });
    await discover.click();
    await page.waitForTimeout(600);
  }
  const entries = page.locator('[aria-label="打开审核工作台"]');
  const deadline = Date.now() + ACTION_TIMEOUT;
  while (Date.now() < deadline) {
    const count = await entries.count();
    for (let index = 0; index < count; index += 1) {
      const entry = entries.nth(index);
      if (await entry.isVisible().catch(() => false)) {
        await entry.click();
        await page.waitForSelector(SEL.workbench, { timeout: ACTION_TIMEOUT });
        await page.waitForTimeout(400);
        return;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error("找不到可见的「审核工作台」入口");
}

/** 工作台左侧导航按固定顺序排列，方便管理员按顺序找。 */
const WORKBENCH_ORDER = [
  "待审核",
  "举报",
  "用户统计",
  "用户管理",
  "群聊",
  "节日",
  "送币",
  "亲密度",
];

async function pickPair(page, nameA, nameB) {
  const searchA = page.locator(SEL.searchA);
  await searchA.waitFor({ state: "visible", timeout: ACTION_TIMEOUT });
  await searchA.fill(nameA);
  await page.waitForTimeout(650);
  const memberA = page.locator(`${SEL.member}[data-slot="a"]`).first();
  await memberA.waitFor({ state: "visible", timeout: ACTION_TIMEOUT });
  await memberA.click();
  await page.waitForSelector(SEL.selectedA, { timeout: ACTION_TIMEOUT });

  const searchB = page.locator(SEL.searchB);
  await searchB.fill(nameB);
  await page.waitForTimeout(650);
  const memberB = page.locator(`${SEL.member}[data-slot="b"]`).first();
  await memberB.waitFor({ state: "visible", timeout: ACTION_TIMEOUT });
  await memberB.click();
  await page.waitForSelector(SEL.current, { timeout: ACTION_TIMEOUT });
  await page.waitForTimeout(300);
}

async function pasteAmount(page, value) {
  await page.locator(SEL.amount).fill(String(value));
  await page.waitForTimeout(200);
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

async function main() {
  await mkdir(shotsDir, { recursive: true });
  await mkdir(logDir, { recursive: true });

  if (!process.env.AI_SKIP_BUILD) {
    console.log("▸ 构建前端到独立目录…");
    execFileSync(process.execPath, ["scripts/build.mjs"], {
      cwd: rootDir,
      env: { ...process.env, BUILD_OUT: staticDir },
      stdio: "inherit",
    });
  }

  await startServer();
  const admin = await loginViaApi(ADMIN.phone);
  const lin = await loginViaApi(LIN.phone);
  browser = await chromium.launch();

  /* ---------- ① 管理员主页 = 审核工作台 → 亲密度 ---------- */
  console.log("\n▸ ① 管理员主页：审核工作台");
  const desktop = await openAs(browser, admin, { width: 1440, height: 1000 });
  const page = desktop.page;
  await page.waitForSelector(SEL.workbench, { timeout: ACTION_TIMEOUT });
  check(
    await page.locator(SEL.workbench).isVisible(),
    "管理员登录后主页面直接是审核工作台",
  );
  check(
    (await page.locator(SEL.workbenchTitle).innerText()) === "审核工作台",
    "工作台标题是「审核工作台」",
  );
  const navTexts = (await page.locator(SEL.navItem).allInnerTexts())
    .map((text) => text.split("\n")[0].trim())
    .filter(Boolean);
  check(
    JSON.stringify(navTexts) === JSON.stringify(WORKBENCH_ORDER),
    "右侧功能按「待审核 → … → 亲密度」顺序排列",
    navTexts.join(" / "),
  );
  check(
    (await page.locator(".admin-nav-item.active").innerText()).includes("待审核"),
    "工作台默认停在「待审核」",
  );
  check(
    (await page.locator(".admin-workbench-title p").innerText()).includes("审核员视角"),
    "工作台副标题标明审核员视角",
  );
  await shot(page, "01-admin-workbench.png");

  // 返回聊天 → 从侧栏重新打开工作台（主页面记得住，但不会强制跳回）。
  await page.locator(SEL.workbenchBack).click();
  await page.waitForTimeout(500);
  check(
    (await page.locator(SEL.workbench).count()) === 0,
    "「返回聊天」能回到聊天主界面",
  );
  check(await page.locator(".sidebar").isVisible(), "返回后侧栏恢复");
  await ensureWorkbench(page);
  check(
    await page.locator(SEL.workbench).isVisible(),
    "从侧栏「审核工作台」入口能重新打开",
  );
  check(
    (await page.locator(".admin-nav-item.active").innerText()).includes("待审核"),
    "重新打开仍停在待审核",
  );

  console.log("\n▸ ① 工作台 → 亲密度");
  const tab = page.locator(SEL.tab);
  check((await tab.count()) === 1, "工作台第 8 项是「亲密度」");
  check((await tab.innerText()).includes("亲密度"), "导航文案是「亲密度」");
  await tab.click();
  await page.waitForSelector(SEL.panel, { timeout: ACTION_TIMEOUT });
  check((await page.locator(SEL.panel).count()) === 1, "亲密度面板渲染");
  await page.waitForSelector(SEL.empty, { timeout: ACTION_TIMEOUT });
  check(
    (await page.locator(SEL.empty).innerText()).includes("还没有调整过亲密度"),
    "初始「最近调整」为空态",
  );
  await shot(page, "02-admin-intimacy-tab.png");

  /* ---------- ② 选两个人 → 当前亲密度 0 ---------- */
  console.log("\n▸ ② 选两个人 + 当前亲密度");
  await pickPair(page, LIN.name, SU.name);
  check((await page.locator(SEL.selectedA).innerText()).includes(LIN.name), "第一个人已选中林一");
  check((await page.locator(SEL.selectedB).innerText()).includes(SU.name), "第二个人已选中苏晚");
  check((await page.locator(SEL.total).innerText()) === "0", "初始累计亲密度 0");
  check(
    (await page.locator(SEL.level).innerText()).includes(`Lv.${STATUS_0.level}`) &&
      (await page.locator(SEL.level).innerText()).includes(STATUS_0.levelName),
    "初始等级 Lv.1 初识",
  );
  check(
    (await page.locator(SEL.meta).innerText()).includes("当前是好友"),
    "林一和苏晚当前是好友",
  );
  check(
    !(await page.locator(SEL.searchA).isVisible().catch(() => false)),
    "选中第一个人后不再显示搜索框",
  );
  await shot(page, "03-admin-intimacy-pair.png");

  /* ---------- ③ 增加 50 ---------- */
  console.log("\n▸ ③ 增加 50 亲密度");
  check(await page.locator(SEL.submit).isDisabled(), "金额为空时提交按钮禁用");
  await pasteAmount(page, ADD_AMOUNT);
  await page.locator(SEL.note).fill(NOTE_TEXT);
  check(
    (await page.locator(SEL.noteCount).innerText()) === `${[...NOTE_TEXT].length}/30`,
    "备注字数正确",
  );
  check(
    (await page.locator(SEL.submit).innerText()).includes(`增加 ${ADD_AMOUNT} 亲密度`),
    "提交按钮显示「增加 50 亲密度」",
  );
  await page.locator(SEL.submit).click();
  const addToast = page.locator(SEL.toast).filter({ hasText: "已给" });
  await addToast.waitFor({ state: "visible", timeout: ACTION_TIMEOUT });
  const addToastText = await addToast.innerText();
  check(addToastText.includes("增加 50 亲密度"), "增加成功 toast", addToastText);
  check(addToastText.includes(`累计 ${ADD_AMOUNT}`), "toast 带新累计值", addToastText);
  check((await page.locator(SEL.total).innerText()) === String(ADD_AMOUNT), "卡片累计变成 50");
  check(
    (await page.locator(SEL.level).innerText()).includes(`Lv.${STATUS_50.level}`) &&
      (await page.locator(SEL.level).innerText()).includes(STATUS_50.levelName),
    `等级变成 Lv.${STATUS_50.level} ${STATUS_50.levelName}`,
  );
  const firstHistory = page.locator(SEL.historyItem).first();
  const firstHistoryText = await firstHistory.innerText();
  check(firstHistoryText.includes(`+${ADD_AMOUNT}`), "最近调整第一条 +50", firstHistoryText);
  check(firstHistoryText.includes(NOTE_TEXT), "最近调整第一条带备注", firstHistoryText);
  check(firstHistoryText.includes("0 → 50"), "最近调整第一条显示 0 → 50", firstHistoryText);
  await shot(page, "04-admin-intimacy-added.png");

  /* ---------- ④ 恢复 20 ---------- */
  console.log("\n▸ ④ 恢复 20 亲密度");
  await page.locator(SEL.modeRestore).click();
  await pasteAmount(page, RESTORE_AMOUNT);
  await page.waitForSelector(SEL.downgrade, { timeout: 3000 });
  check(
    (await page.locator(SEL.downgrade).innerText()).includes("少 30 点"),
    "恢复调低提示「会比现在少 30 点」",
  );
  check(
    (await page.locator(SEL.submit).innerText()).includes(`恢复为 ${RESTORE_AMOUNT}`),
    "提交按钮显示「恢复为 20」",
  );
  await page.locator(SEL.submit).click();
  const restoreToast = page.locator(SEL.toast).filter({ hasText: "恢复为" });
  await restoreToast.waitFor({ state: "visible", timeout: ACTION_TIMEOUT });
  const restoreToastText = await restoreToast.innerText();
  check(restoreToastText.includes("恢复为 20"), "恢复成功 toast", restoreToastText);
  check((await page.locator(SEL.total).innerText()) === String(RESTORE_AMOUNT), "卡片累计变成 20");
  const restoredHistoryText = await page.locator(SEL.historyItem).first().innerText();
  check(restoredHistoryText.includes("→ 20"), "最近调整第一条显示 → 20", restoredHistoryText);
  check(restoredHistoryText.includes("50 → 20"), "最近调整第一条显示 50 → 20", restoredHistoryText);
  await shot(page, "05-admin-intimacy-restored.png");

  /* ---------- ⑤ 刷新后持久化 ---------- */
  console.log("\n▸ ⑤ 刷新后持久化");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  await page.waitForSelector(SEL.workbench, { timeout: ACTION_TIMEOUT });
  check(
    await page.locator(SEL.workbench).isVisible(),
    "刷新后管理员仍直接回到审核工作台",
  );
  await page.locator(SEL.tab).click();
  await page.waitForSelector(SEL.panel, { timeout: ACTION_TIMEOUT });
  await pickPair(page, LIN.name, SU.name);
  check((await page.locator(SEL.total).innerText()) === String(RESTORE_AMOUNT), "刷新后累计仍是 20");
  check(
    (await page.locator(SEL.historyItem).first().innerText()).includes("→ 20"),
    "刷新后最近调整仍保留",
  );

  /* ---------- ⑥ 用户侧徽章 ---------- */
  console.log("\n▸ ⑥ 用户侧聊天徽章");
  const userSession = await openAs(browser, lin, { width: 1280, height: 900 });
  const userPage = userSession.page;
  await userPage.getByText(SU.name, { exact: true }).first().click();
  const badge = userPage.locator(SEL.chatBadge);
  await badge.waitFor({ state: "visible", timeout: ACTION_TIMEOUT });
  check((await badge.getAttribute("data-total")) === String(RESTORE_AMOUNT), "林一徽章 total=20");
  check(
    (await badge.getAttribute("data-level")) === String(STATUS_20.level),
    "林一徽章 level=2",
  );
  check((await badge.innerText()).includes(STATUS_20.levelName), "林一徽章显示「熟络」");
  await shot(userPage, "06-user-chat-badge.png");

  /* ---------- ⑦ 非法输入 ---------- */
  console.log("\n▸ ⑦ 非法输入拦截");
  await page.bringToFront();
  // 当前是恢复 20（已经成功），重新打开面板状态已清空。
  await page.locator(SEL.modeRestore).click();
  await pasteAmount(page, RESTORE_AMOUNT);
  await page.waitForSelector(SEL.same, { timeout: 3000 });
  check(
    (await page.locator(SEL.same).innerText()).includes("不需要恢复"),
    "恢复成当前值提示「不需要恢复」",
  );
  check(await page.locator(SEL.submit).isDisabled(), "恢复成当前值时提交禁用");

  await page.locator(SEL.modeAdd).click();
  await pasteAmount(page, 0);
  await page.waitForSelector(SEL.amountError, { timeout: 3000 });
  check(
    (await page.locator(SEL.amountError).innerText()).includes("一次至少增加 1 点亲密度"),
    "增加 0 显示内联错误",
  );
  check(await page.locator(SEL.submit).isDisabled(), "增加 0 时提交禁用");

  await pasteAmount(page, ADMIN_INTIMACY_MAX + 1);
  await page.waitForSelector(SEL.amountError, { timeout: 3000 });
  check(
    (await page.locator(SEL.amountError).innerText()).includes(`一次最多调整 ${ADMIN_INTIMACY_MAX} 点亲密度`),
    "超过上限显示内联错误",
  );
  check(await page.locator(SEL.submit).isDisabled(), "超过上限时提交禁用");

  /* ---------- ⑧ API 边界 ---------- */
  console.log("\n▸ ⑧ API 边界");
  const chen = await loginViaApi(CHEN.phone);
  const api = async (token, method, pathname, body) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const validBody = {
    userAId: "u_lin",
    userBId: "u_su",
    mode: "add",
    amount: 1,
  };
  const forbidden = await api(chen.token, "POST", "/api/admin/intimacy", validBody);
  check(forbidden.status === 403, "非管理员 POST → 403", String(forbidden.status));
  const same = await api(admin.token, "POST", "/api/admin/intimacy", {
    ...validBody,
    userBId: "u_lin",
  });
  check(same.status === 400 && same.body.error === "不能选择同一个人", "同一个人 → 400");
  const ai = await api(admin.token, "POST", "/api/admin/intimacy", {
    ...validBody,
    userBId: AI_ASSISTANT_USER_ID,
  });
  check(ai.status === 404 && ai.body.error === "用户不存在", "AI 账号 → 404");
  const tooBig = await api(admin.token, "POST", "/api/admin/intimacy", {
    ...validBody,
    amount: ADMIN_INTIMACY_MAX + 1,
  });
  check(tooBig.status === 400, "数值超过上限 → 400", String(tooBig.status));

  /* ---------- ⑨ 手机 + 深色 ---------- */
  console.log("\n▸ ⑨ 手机 390×844 + 深色");
  const mobileSession = await openAs(
    browser,
    admin,
    { width: 390, height: 844 },
    "dark",
  );
  const mobile = mobileSession.page;
  await mobile.waitForSelector(SEL.workbench, { timeout: ACTION_TIMEOUT });
  check(
    await mobile.locator(SEL.workbench).isVisible(),
    "手机上管理员登录后主页面同样是审核工作台",
  );
  check(
    (await mobile.locator(SEL.navItem).first().isVisible().catch(() => false)),
    "手机工作台横向导航可见",
  );
  await mobile.locator(SEL.tab).click();
  await mobile.waitForSelector(SEL.panel, { timeout: ACTION_TIMEOUT });
  await pickPair(mobile, LIN.name, SU.name);
  const metrics = await mobile.evaluate(() => {
    const panel = document.querySelector('[data-testid="admin-intimacy-panel"]');
    const submit = document.querySelector('[data-testid="admin-intimacy-submit"]');
    return {
      bodyScroll: document.body.scrollWidth,
      bodyClient: document.body.clientWidth,
      columns: panel ? getComputedStyle(panel).gridTemplateColumns : "",
      panelWidth: Math.round(panel?.getBoundingClientRect().width ?? 0),
      submitHeight: Math.round(submit?.getBoundingClientRect().height ?? 0),
      appearance: document.documentElement.getAttribute("data-resolved-appearance"),
    };
  });
  check(metrics.bodyScroll <= metrics.bodyClient + 1, "手机端没有横向溢出", JSON.stringify(metrics));
  check(metrics.columns.split(" ").length === 1, "手机端是单栏", metrics.columns);
  check(metrics.panelWidth > 300 && metrics.panelWidth <= metrics.bodyClient, "面板占满手机宽度", String(metrics.panelWidth));
  check(metrics.submitHeight >= 44, "提交按钮触控高度 ≥44px", String(metrics.submitHeight));
  check(metrics.appearance === "dark", "深色主题生效", String(metrics.appearance));
  await mobile.locator(SEL.amount).scrollIntoViewIfNeeded();
  await pasteAmount(mobile, 5);
  await mobile.waitForTimeout(200);
  await shot(mobile, "07-mobile-dark.png");

  await desktop.context.close();
  await userSession.context.close();
  await mobileSession.context.close();
}

/* ══════════════════════════ 收尾 ══════════════════════════ */

let exitCode = 0;
try {
  await main();
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
  console.error("\n✘ 运行失败：", error);
} finally {
  try {
    await browser?.close();
  } catch {
    // 忽略
  }
  await stopServer();
}

if (pageErrors.length > 0) {
  failures.push(`pageerror × ${pageErrors.length}`);
}
if (consoleErrors.length > 0) {
  failures.push(`console.error × ${consoleErrors.length}`);
}

const summary = {
  ok: failures.length === 0,
  base,
  checks: checks.length,
  failures,
  pageErrors,
  consoleErrors,
  notes,
  shots,
  finishedAt: new Date().toISOString(),
};
await mkdir(logDir, { recursive: true });
await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

if (failures.length === 0) {
  if (!externalServer && process.env.AI_KEEP_DB !== "1") {
    for (const suffix of ["", "-wal", "-shm"]) {
      await rm(`${dbPath}${suffix}`, { force: true });
    }
  }
  console.log(
    `\n✅ 审核员调整亲密度 E2E 通过：${checks.length} 项断言，${shots.length} 张截图（${shotsRelDir}）`,
  );
} else {
  exitCode = 1;
  console.error(`\n❌ ${failures.length} 项失败：`);
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(`  现场保留：DB ${path.relative(rootDir, dbPath)}，日志 ${path.relative(rootDir, serverLogPath)}`);
}

process.exit(exitCode);
