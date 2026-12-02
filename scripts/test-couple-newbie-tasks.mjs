/**
 * 情侣新手 3 步任务（Couple Newbie Tasks）· 独立端到端验收
 *
 * 契约：dsh-scratchpad/couple-newbie-tasks-contract.md §5（E2E 验收）
 *   §2 判定规则 / §4.3 冻结 data-testid / §5 真双账号链路 + 截图 + 0 报错。
 * 唯一文案 / 规则来源：shared/relationships.ts
 *   - 任务文案：COUPLE_NEWBIE_TASK_COPY / COUPLE_NEWBIE_TASK_IDS
 *   - 昵称上限：COUPLE_NICKNAME_MAX
 *   - 展示值：coupleNicknameOf / coupleNewbieTaskProgress（E2E 与客户端同一份纯函数）
 *
 * 覆盖（契约 §5 逐条）：
 *  1. 真链路：注册 A（UI）→ 首屏生成情侣邀请码 → 注册 B（UI）→ 首屏输入邀请码 →
 *     绑定成功页 →「进入你们的空间」→ 聊天页出现 couple-newbie-tasks，0/3，三步行（去设置 / 去发送）。
 *  2. 第①步：昵称弹窗（>12 码点就地报错、不发请求）→ 保存「宝宝」→ 1/3 + 行「修改」+
 *     我的/TA 状态文案；TA 还没设置；移动/其他账号同步（A 侧芯片 + 弹窗看到 B 昵称）。
 *  3. 第②步：纪念日弹窗默认 = 绑定默认日期（未确认）→ 保存 2025-05-20 → 2/3；
 *     刷新页面进度不丢（服务端权威）；共用一步双方都算完成。
 *  4. 第③步：点「去发送」后 document.activeElement = 聊天输入框 + toast 文案；
 *     发「晚安」→ 完成态 couple-tasks-complete（文案来自 shared 常量）→ 点 couple-tasks-ack
 *     后卡片消失、localStorage 记录、刷新不再出现。
 *  5. 另一账号（A）同步：等待页关闭后打开会话，看到 B 的昵称（芯片 / 弹窗）、纪念日已完成、
 *     自己昵称步骤仍未完成（1/3）→ A 设昵称后双方昵称齐全（双方 2/3 起）→ API 断言 nicknames 双 key。
 *  6. 边界：API 超 12 码点 400；解绑后卡片消失；非情侣（兄弟）关系聊天页不出现卡片。
 *  7. 截图 4 张：shots/couple-tasks-01-card.png（0/3 卡片）/
 *     -02-nickname-modal.png（昵称弹窗）/ -03-completed.png（完成态）/ -04-mobile-dark.png（390×844 深色）。
 *  8. 全程 0 pageerror / 0 console error（favicon 忽略）。
 *
 * 自带独立服务生命周期（不碰 8788 / 18935 / 18943 等已有端口）：
 *   - 端口默认 18946，先结束自己端口上的旧进程；用全新 DB spawn 独立服务（node server/src/index.ts）；
 *   - 独立构建目录 .cache/couple-tasks-verify（先 `BUILD_OUT=.cache/couple-tasks-verify node scripts/build.mjs`）；
 *   - 跑完关闭浏览器 / 服务，只清理自己的 DB 与进程。
 *
 * Usage（在仓库根目录）：
 *   BUILD_OUT=.cache/couple-tasks-verify node scripts/build.mjs
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-couple-newbie-tasks.mjs
 *
 * 可选 env：
 *   CT_PORT / BASE_URL / CT_EXTERNAL_SERVER=1（接已有服务，不 spawn）/ CT_STATIC_DIR / CT_DB_PATH
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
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
// 动态 import：PLAYWRIGHT_BROWSERS_PATH 必须先设置好，再加载 playwright。
const { chromium } = await import("playwright");
const {
  COUPLE_NEWBIE_TASK_COPY,
  COUPLE_NEWBIE_TASK_IDS,
  COUPLE_NICKNAME_MAX,
  coupleNicknameOf,
  coupleNewbieTaskProgress,
} = await import("../shared/relationships.ts");

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.CT_PORT ?? 18946);
const externalServer = process.env.CT_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const staticDir = path.resolve(process.env.CT_STATIC_DIR ?? ".cache/couple-tasks-verify");
const dbPath = path.resolve(process.env.CT_DB_PATH ?? ".data/couple-tasks-e2e.db");
const logDir = path.resolve(".cache/couple-tasks-verify-logs");
const serverLogPath = path.join(logDir, "e2e-couple-tasks-server.log");
const summaryPath = path.join(logDir, "e2e-summary.json");
const shotsDir = "shots";

const PAGE_TIMEOUT = 30_000;
const ACTION_TIMEOUT = 20_000;

await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });
await mkdir(path.dirname(dbPath), { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const shots = [];
const pageErrors = [];
const warnings = [];

function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

function normalizeText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** 进度 / 状态文字比较时忽略空白差异。 */
function compact(value) {
  return String(value ?? "").replace(/\s+/g, "");
}

function codePoints(value) {
  return Array.from(String(value ?? ""));
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 服务器绑定默认纪念日 = new Date(now).toISOString().slice(0, 10)（UTC 日历日，见 db.ts bindWithCode）。 */
function utcTodayString(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/* ══════════════════════════ 契约里冻结、shared 未导出的 UI 文案 ══════════════════════════ */
/*
 * COUPLE_NEWBIE_TASK_COPY 只覆盖任务标题 / 说明 / 完成态文案；下面这些是契约 §4.3 / §4.4
 * 冻结的按钮、状态、弹窗标题文案（shared 里没有对应导出），集中在这里定义一次，
 * 断言处不再散落中文。
 */
const CONTRACT_UI = Object.freeze({
  /** §4.3 三步行右侧：未完成 → 去设置 / 去发送；已完成 → 修改 / 已完成。 */
  rowAction: {
    pending: { nickname: "去设置", anniversary: "去设置", firstMessage: "去发送" },
    done: { nickname: "修改", anniversary: "修改", firstMessage: "已完成" },
  },
  /** §4.2 昵称弹窗。 */
  nicknameModalTitle: "情侣昵称",
  nicknamePartnerUnset: "还没设置",
  /** §4.3 第三步行 onNotice 文案。 */
  firstMessageNotice: "在输入框里发出你们空间的第一句话吧",
  /** 现有首屏（OnboardingInvite）按钮文案：E2E 走真实注册 / 绑定链路的导航。 */
  onboarding: {
    registerTab: "注册新账号",
    inviteButton: /邀请另一半/,
    haveCode: "我已有邀请码",
    bind: "绑定",
    enterSpace: /进入你们的空间/,
    close: "关闭",
  },
  /** §4.4 聊天头部 TA 情侣昵称 chip 的 title。 */
  nicknameChipTitle: "TA 在这段关系里的情侣昵称",
});

/** COUPLE_NEWBIE_TASK_IDS 的 id → data-testid 后缀（契约 §4.3：firstMessage → message）。 */
const TASK_SUFFIX = Object.freeze({
  nickname: "nickname",
  anniversary: "anniversary",
  firstMessage: "message",
});

function taskRowTestId(id) {
  return `couple-task-${TASK_SUFFIX[id]}`;
}

function taskStateTestId(id) {
  return `couple-task-state-${TASK_SUFFIX[id]}`;
}

/* ══════════════════════════ 独立服务生命周期 ══════════════════════════ */

async function isServerUp(origin) {
  try {
    const response = await fetch(`${origin}/api/version`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function endExistingServerOnPort() {
  const listPids = () => {
    try {
      return execFileSync("lsof", ["-ti", `tcp:${PORT}`], { encoding: "utf8" })
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    } catch {
      return [];
    }
  };
  const initialPids = listPids();
  if (initialPids.length === 0 && !(await isServerUp(base))) return true;
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp(base))) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 已有服务（上一轮残留 pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      /* 已经退出 */
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp(base)) && listPids().length === 0) return true;
    await sleep(200);
  }
  const remainingPids = listPids();
  if (remainingPids.length > 0) {
    console.log(`  SIGTERM 后仍占用，强制结束 pid=${remainingPids.join(",")}`);
    for (const pid of remainingPids) {
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {
        /* 已经退出 */
      }
    }
  } else if (!(await isServerUp(base))) {
    return true;
  }
  for (let tick = 0; tick < 30; tick += 1) {
    if (!(await isServerUp(base)) && listPids().length === 0) return true;
    await sleep(200);
  }
  return false;
}

async function startOwnServer() {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动验证服务（先手动结束占用进程）`);
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(
      `构建产物不存在：${path.join(staticDir, "index.html")}；请先执行 ` +
        `BUILD_OUT=${path.relative(rootDir, staticDir)} node scripts/build.mjs`,
    );
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  console.log(`  启动独立验证服务：PORT=${PORT} DB=${path.relative(rootDir, dbPath)} ` +
    `STATIC=${path.relative(rootDir, staticDir)}`);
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
    /* 清理失败不影响结论 */
  }
  await writeFile(serverLogPath, server.log.text).catch(() => undefined);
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

const bootstrapOf = (token) => api("/api/bootstrap", { token });

async function waitRelationship(token, mode, predicate, label, timeout = 20_000) {
  const startedAt = Date.now();
  let current = null;
  while (Date.now() - startedAt < timeout) {
    const data = await bootstrapOf(token);
    current = (data.relationships ?? []).find((item) => (item.mode ?? "couple") === mode) ?? null;
    if (current && predicate(current)) return current;
    await sleep(150);
  }
  throw new Error(`超时等待关系状态：${label}（最后状态 ${JSON.stringify(current)}）`);
}

function findDirect(snapshot, peerId) {
  return (snapshot.conversations ?? []).find(
    (item) => item.kind === "direct" && item.peer?.id === peerId,
  );
}

function relationshipOf(list, mode) {
  return (list ?? []).find((item) => (item.mode ?? "couple") === mode) ?? null;
}

let phoneSeq = 0;
function nextPhone() {
  phoneSeq += 1;
  return `199${String(Date.now()).slice(-6)}${String(phoneSeq).padStart(2, "0")}`;
}

/** 通过 API 注册账号（只用于边界用例的前置数据，主链路两个账号都走 UI 注册）。 */
async function createApiAccount(name) {
  const phone = nextPhone();
  const password = `verify-couple-${phoneSeq}`;
  const data = await api("/api/auth/register", {
    method: "POST",
    body: { phone, name, password },
  });
  if (!data?.token || !data?.user) throw new Error(`API 注册失败 ${name}: ${JSON.stringify(data)}`);
  return { phone, password, name, token: data.token, user: data.user, id: data.user.id };
}

/* ══════════════════════════ 浏览器 / 页面 helpers ══════════════════════════ */

let browser = null;
const contexts = [];
const livePages = new Map();
/** page -> 本次会话里 PATCH /api/relationships/settings 的请求记录（验证「超长昵称不发请求」）。 */
const settingsPatches = new WeakMap();

function trackPage(page, label) {
  settingsPatches.set(page, []);
  livePages.set(label, page);
  page.on("pageerror", (error) => {
    pageErrors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    pageErrors.push(`[${label}] console: ${message.text()}`);
  });
  page.on("request", (request) => {
    try {
      if (
        request.method() === "PATCH" &&
        request.url().includes("/api/relationships/settings")
      ) {
        settingsPatches.get(page)?.push({
          url: request.url(),
          body: request.postData() ?? "",
        });
      }
    } catch {
      /* 页面关闭过程中的请求读取失败忽略 */
    }
  });
}

function patchCount(page) {
  return settingsPatches.get(page)?.length ?? 0;
}

async function newBlankPage(label, { viewport, mobile = false, storage = null } = {}) {
  const context = await browser.newContext({
    viewport: viewport ?? { width: 1440, height: 960 },
    deviceScaleFactor: 2,
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  contexts.push(context);
  if (storage) {
    const extra = storage;
    await context.addInitScript((values) => {
      for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
    }, extra);
  }
  const page = await context.newPage();
  trackPage(page, label);
  return { context, page };
}

async function newTokenPage(label, token, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 960 },
    deviceScaleFactor: 2,
    ...(options.mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  contexts.push(context);
  await context.addInitScript(
    ({ storedToken, extra }) => {
      localStorage.setItem("paopao_token", storedToken);
      for (const [key, value] of Object.entries(extra ?? {})) {
        localStorage.setItem(key, value);
      }
    },
    { storedToken: token, extra: options.storage ?? {} },
  );
  const page = await context.newPage();
  trackPage(page, label);
  return { context, page };
}

async function readStoredToken(page) {
  const token = await page.evaluate(() => localStorage.getItem("paopao_token"));
  if (!token) throw new Error("页面 localStorage 里没有 paopao_token（注册 / 登录会话丢失）");
  return token;
}

async function screenshot(page, file) {
  const relative = String(file).replace(/^shots\//, "");
  const target = path.join(shotsDir, relative);
  await page.screenshot({ path: target, animations: "disabled" });
  shots.push(target);
  console.log(`  📸 ${target}`);
  return target;
}

async function waitShell(page) {
  await page.waitForSelector(".app-shell", { timeout: PAGE_TIMEOUT });
  await page.waitForTimeout(400);
}

async function waitConversationList(page) {
  await page.locator(".conversation").first().waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
}

async function gotoApp(page) {
  await page.goto(base, { waitUntil: "domcontentloaded" });
}

async function reloadApp(page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitShell(page);
  await waitConversationList(page);
  await page.waitForTimeout(500);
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
  await page.waitForTimeout(600);
}

/** 刷新 / 打开后确保停在和 peerName 的会话里（桌面可能自动选中别的会话，手机端需要先返回列表）。 */
async function ensureChatOpen(page, peerName) {
  const chat = page.locator('[data-testid="chat"]').first();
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

async function clickWhenEnabled(locator, label, timeout = 12_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (await locator.isEnabled().catch(() => false)) {
      await locator.click();
      return;
    }
    await sleep(120);
  }
  throw new Error(`${label} 一直不可点击（disabled 超过 ${timeout}ms）`);
}

async function waitToast(page, expectedText, timeout = 6000) {
  await page.waitForFunction(
    (expected) => (document.querySelector(".toast")?.textContent ?? "").includes(expected),
    expectedText,
    { timeout },
  );
  return normalizeText(await page.locator(".toast").first().innerText().catch(() => ""));
}

async function waitToastGone(page, timeout = 8000) {
  try {
    await page.waitForFunction(() => document.querySelector(".toast") === null, null, {
      timeout,
      polling: 200,
    });
  } catch {
    warn("绑定后的全局 toast 在预期时间内没有消失（不影响任务卡断言）");
  }
}

/* ══════════════════════════ 首屏（OnboardingInvite）helpers ══════════════════════════ */

async function readOnboardingState(page) {
  return page.evaluate(() => {
    const norm = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const root = document.querySelector(".onboarding");
    return {
      visible: Boolean(root),
      step: root?.getAttribute("data-step") ?? null,
      title: norm(root?.querySelector(".onboarding-title")),
      code: norm(root?.querySelector(".onboarding-code-value")).replace(/\s+/g, ""),
      error: norm(root?.querySelector(".onboarding-error")),
    };
  });
}

async function waitOnboardingStep(page, step, timeout = PAGE_TIMEOUT) {
  await page.waitForFunction(
    (expected) => document.querySelector(".onboarding")?.getAttribute("data-step") === expected,
    step,
    { timeout },
  );
  await page.waitForTimeout(250);
}

async function waitOnboardingHidden(page, timeout = PAGE_TIMEOUT) {
  await page.locator(".onboarding").waitFor({ state: "detached", timeout });
  await page.waitForTimeout(300);
}

/** 注册后第一屏：走真实 UI 注册（契约 §5.1），停在首屏邀请步骤。 */
async function registerViaUI(page, { name, phone, password }) {
  await gotoApp(page);
  await page.waitForSelector(".auth-form", { timeout: PAGE_TIMEOUT });
  await page
    .locator(".auth-tabs button")
    .filter({ hasText: CONTRACT_UI.onboarding.registerTab })
    .first()
    .click();
  const nickname = page.locator('input[name="nickname"]');
  await nickname.waitFor({ state: "visible", timeout: 8000 });
  await nickname.fill(name);
  await page.locator('input[name="tel"]').fill(phone);
  await page.locator('input[name="new-password"]').fill(password);
  await page.locator('input[name="confirm-password"]').fill(password);
  await page.locator('.auth-form button[type="submit"]').click();
  await page.locator(".onboarding").waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
  await waitOnboardingStep(page, "invite");
}

/* ══════════════════════════ 任务卡读取 ══════════════════════════ */

async function readTaskCard(page) {
  return page.evaluate((suffix) => {
    const norm = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const root = document.querySelector('[data-testid="couple-newbie-tasks"]');
    if (!root) return null;
    const readRow = (id) => {
      const rowButton = document.querySelector(`[data-testid="couple-task-${suffix[id]}"]`);
      const stateElement = document.querySelector(
        `[data-testid="couple-task-state-${suffix[id]}"]`,
      );
      return {
        present: Boolean(rowButton),
        title: norm(rowButton),
        state: norm(stateElement),
        statePresent: Boolean(stateElement),
        box: rowButton ? rowButton.getBoundingClientRect().toJSON() : null,
      };
    };
    const progressElement = document.querySelector('[data-testid="couple-tasks-progress"]');
    const rowsInOrder = [...root.querySelectorAll('[data-testid^="couple-task-"]')]
      .filter(
        (element) =>
          !(element.getAttribute("data-testid") ?? "").startsWith("couple-task-state-"),
      )
      .map((element) => element.getAttribute("data-testid"));
    return {
      text: norm(root),
      doneCountRaw: root.getAttribute("data-done-count"),
      completedRaw: root.getAttribute("data-completed"),
      collapsedRaw: root.getAttribute("data-collapsed"),
      progress: norm(progressElement),
      progressRaw: (progressElement?.textContent ?? "").trim(),
      inMessageScroll: Boolean(root.closest(".message-scroll")),
      rowsInOrder,
      rows: {
        nickname: readRow("nickname"),
        anniversary: readRow("anniversary"),
        firstMessage: readRow("firstMessage"),
      },
      completeCard: Boolean(document.querySelector('[data-testid="couple-tasks-complete"]')),
      ackButton: Boolean(document.querySelector('[data-testid="couple-tasks-ack"]')),
      collapseButton: Boolean(document.querySelector('[data-testid="couple-tasks-collapse"]')),
      expandButton: Boolean(document.querySelector('[data-testid="couple-tasks-expand"]')),
      modalOpen: Boolean(
        document.querySelector(
          '[data-testid="couple-nickname-modal"], [data-testid="couple-anniversary-modal"]',
        ),
      ),
      box: root.getBoundingClientRect().toJSON(),
      // 外层 .couple-tasks 带 10px 上下留白；max-height: min(46vh, 320px) 在内层卡片上。
      cardBox:
        root
          .querySelector(".couple-tasks-card, .couple-tasks-bar")
          ?.getBoundingClientRect()
          .toJSON() ?? null,
    };
  }, TASK_SUFFIX);
}

async function waitCardVisible(page, timeout = PAGE_TIMEOUT) {
  await page
    .locator('[data-testid="couple-newbie-tasks"]')
    .first()
    .waitFor({ state: "visible", timeout });
  await page.waitForTimeout(350);
}

async function waitTaskDoneCount(page, expected, timeout = PAGE_TIMEOUT) {
  await page.waitForFunction(
    (expectedCount) => {
      const root = document.querySelector('[data-testid="couple-newbie-tasks"]');
      if (!root) return false;
      return Number(root.getAttribute("data-done-count")) === expectedCount;
    },
    expected,
    { timeout },
  );
  await page.waitForTimeout(300);
}

async function waitCardGone(page, timeout = PAGE_TIMEOUT) {
  await page.waitForFunction(
    () => document.querySelector('[data-testid="couple-newbie-tasks"]') === null,
    null,
    { timeout, polling: 150 },
  );
}

async function readHeaderChip(page) {
  return page.evaluate(() => {
    const chip = document.querySelector('[data-testid="couple-nickname-chip"]');
    if (!chip) return null;
    return {
      text: (chip.textContent ?? "").replace(/\s+/g, " ").trim(),
      title: chip.getAttribute("title") ?? "",
    };
  });
}

async function readChatInfo(page) {
  return page.evaluate(() => {
    const norm = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const chat = document.querySelector('[data-testid="chat"]');
    return {
      present: Boolean(chat),
      mode: chat?.getAttribute("data-mode") ?? null,
      name: norm(chat?.querySelector(".chat-name")),
      hasTaskCard: Boolean(document.querySelector('[data-testid="couple-newbie-tasks"]')),
    };
  });
}

async function readMessages(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".message-row .message-text")].map((element) =>
      (element.textContent ?? "").replace(/\s+/g, " ").trim(),
    ),
  );
}

/* ══════════════════════════ 弹窗读取 / 操作 ══════════════════════════ */

function nicknameModalRoot(page) {
  return page.locator('[data-testid="couple-nickname-modal"]').first();
}

function anniversaryModalRoot(page) {
  return page.locator('[data-testid="couple-anniversary-modal"]').first();
}

/** 弹窗的 .modal-card（标题 / 取消按钮在内容 root 之外，但仍然在任务卡 root 内）。 */
function modalCardOf(page, contentTestId) {
  return page
    .locator(".modal-card")
    .filter({ has: page.locator(`[data-testid="${contentTestId}"]`) })
    .first();
}

async function readNicknameModal(page) {
  const root = nicknameModalRoot(page);
  if (!(await root.isVisible().catch(() => false))) return null;
  const card = modalCardOf(page, "couple-nickname-modal");
  return card.evaluate((cardElement) => {
    const norm = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const content = cardElement.querySelector('[data-testid="couple-nickname-modal"]');
    const input = content?.querySelector('[data-testid="couple-nickname-input"]');
    const partner = content?.querySelector('[data-testid="couple-nickname-partner"]');
    const save = content?.querySelector('[data-testid="couple-nickname-save"]');
    const clear = content?.querySelector('[data-testid="couple-nickname-clear"]');
    const counter = content?.querySelector(".field-counter");
    return {
      title: norm(cardElement.querySelector(".modal-head h2")),
      text: norm(cardElement),
      inputValue: input?.value ?? null,
      inputMaxLength: input?.getAttribute("maxlength") ?? null,
      counter: norm(counter),
      partnerText: norm(partner),
      saveText: norm(save),
      saveDisabled: Boolean(save?.disabled),
      clearText: norm(clear),
      clearDisabled: Boolean(clear?.disabled),
      alerts: [...cardElement.querySelectorAll('[role="alert"]')]
        .map(norm)
        .filter(Boolean),
    };
  });
}

async function readAnniversaryModal(page) {
  const root = anniversaryModalRoot(page);
  if (!(await root.isVisible().catch(() => false))) return null;
  const card = modalCardOf(page, "couple-anniversary-modal");
  return card.evaluate((cardElement) => {
    const norm = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const content = cardElement.querySelector('[data-testid="couple-anniversary-modal"]');
    const input = content?.querySelector('[data-testid="couple-anniversary-input"]');
    const save = content?.querySelector('[data-testid="couple-anniversary-save"]');
    return {
      title: norm(cardElement.querySelector(".modal-head h2")),
      text: norm(cardElement),
      inputValue: input?.value ?? null,
      inputType: input?.getAttribute("type") ?? null,
      saveText: norm(save),
      saveDisabled: Boolean(save?.disabled),
      alerts: [...cardElement.querySelectorAll('[role="alert"]')]
        .map(norm)
        .filter(Boolean),
    };
  });
}

async function waitModalHidden(page, contentTestId, timeout = ACTION_TIMEOUT) {
  await page
    .locator(`[data-testid="${contentTestId}"]`)
    .waitFor({ state: "hidden", timeout });
  await page.waitForTimeout(300);
}

/** 关闭弹窗（取消按钮；Modal 同时支持 Esc）。 */
async function closeModal(page, contentTestId) {
  const card = modalCardOf(page, contentTestId);
  const cancel = card.locator("button", { hasText: "取消" }).first();
  if (await cancel.isVisible().catch(() => false)) {
    await cancel.click();
  } else {
    await page.keyboard.press("Escape");
  }
  await waitModalHidden(page, contentTestId);
}

async function openNicknameModal(page) {
  await page.locator('[data-testid="couple-task-nickname"]').click();
  await nicknameModalRoot(page).waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForTimeout(450);
}

async function openAnniversaryModal(page) {
  await page.locator('[data-testid="couple-task-anniversary"]').click();
  await anniversaryModalRoot(page).waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForTimeout(450);
}

async function saveNickname(page, value) {
  const root = nicknameModalRoot(page);
  await root.locator('[data-testid="couple-nickname-input"]').fill(value);
  await page.waitForTimeout(200);
  await clickWhenEnabled(
    root.locator('[data-testid="couple-nickname-save"]'),
    "情侣昵称保存按钮",
  );
  await waitModalHidden(page, "couple-nickname-modal");
}

async function saveAnniversary(page, value) {
  const root = anniversaryModalRoot(page);
  await root.locator('[data-testid="couple-anniversary-input"]').fill(value);
  await page.waitForTimeout(200);
  await clickWhenEnabled(
    root.locator('[data-testid="couple-anniversary-save"]'),
    "纪念日保存按钮",
  );
  await waitModalHidden(page, "couple-anniversary-modal");
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let failure = null;
console.log(`\n情侣新手 3 步任务 E2E · 目标服务 ${base}\n`);

try {
  if (externalServer) {
    if (!(await isServerUp(base))) throw new Error(`CT_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
    console.log(`  使用已运行的验证服务 ${base}`);
  } else {
    server = await startOwnServer();
  }

  /* ── 0. 前置：服务可达 ─────────────────────────────────────────────── */
  const version = await api("/api/version").catch((error) => {
    throw new Error(`服务 ${base} 不可用（${error.message}）。请先构建并启动独立验证服务。`);
  });
  check(Boolean(version.id), `验证服务可达（build id=${version.id}）`);

  browser = await chromium.launch({ headless: true });
  console.log("  浏览器已启动（chromium headless）");

  /* ── 1. 真链路：A 注册 → 生成邀请码 → B 注册 → 输入邀请码绑定 ─────────── */
  console.log("\n── 1. 真双账号链路（注册 → 生成邀请码 → 输入邀请码 → 绑定） ──");
  const accountA = { name: "验收甲", phone: nextPhone(), password: "verify-pass-a-123456" };
  const accountB = { name: "验收乙", phone: nextPhone(), password: "verify-pass-b-123456" };

  const aPageInfo = await newBlankPage("A-邀请方");
  const aPage = aPageInfo.page;
  await registerViaUI(aPage, accountA);
  const aToken = await readStoredToken(aPage);
  const aBoot0 = await bootstrapOf(aToken);
  check(aBoot0.me?.onboardingSeen === false, "A 注册后 onboardingSeen=false（首屏出现，符合注册后第一屏）");
  const aOnboardingInvite = await readOnboardingState(aPage);
  check(
    aOnboardingInvite.step === "invite",
    `A 首屏停在邀请步骤（data-step=${aOnboardingInvite.step}）`,
  );

  await aPage.getByRole("button", { name: CONTRACT_UI.onboarding.inviteButton }).first().click();
  await waitOnboardingStep(aPage, "wait");
  const aOnboardingWait = await readOnboardingState(aPage);
  check(
    /^[A-Z0-9]{6}$/i.test(aOnboardingWait.code),
    `A 首屏生成 6 位情侣邀请码（${aOnboardingWait.code}）`,
  );
  const inviteCode = aOnboardingWait.code;
  check(
    aOnboardingWait.title.includes("把邀请发给另一半"),
    `A 等待页标题「把邀请发给另一半」（实际「${aOnboardingWait.title}」）`,
  );

  const bPageInfo = await newBlankPage("B-接受方");
  const bPage = bPageInfo.page;
  await registerViaUI(bPage, accountB);
  const bToken = await readStoredToken(bPage);
  const bBoot0 = await bootstrapOf(bToken);
  check(bBoot0.me?.onboardingSeen === false, "B 注册后 onboardingSeen=false（首屏出现）");

  await bPage.getByRole("button", { name: CONTRACT_UI.onboarding.haveCode }).first().click();
  await waitOnboardingStep(bPage, "enter");
  await bPage.locator("#onboarding-invite-code").fill(inviteCode);
  await clickWhenEnabled(
    bPage.locator(".onboarding-enter-card button.onboarding-btn-primary"),
    "首屏「绑定」按钮",
  );
  await waitOnboardingStep(bPage, "success", 35_000);
  const bOnboardingSuccess = await readOnboardingState(bPage);
  check(bOnboardingSuccess.step === "success", "B 输入邀请码后到达绑定成功页（data-step=success）");
  check(
    (await bPage.getByRole("button", { name: CONTRACT_UI.onboarding.enterSpace }).count()) >= 1,
    "绑定成功页有「进入你们的空间」按钮",
  );

  await bPage.getByRole("button", { name: CONTRACT_UI.onboarding.enterSpace }).first().click();
  await waitOnboardingHidden(bPage);
  await bPage.waitForSelector('[data-testid="chat"]', { timeout: PAGE_TIMEOUT });
  await bPage.waitForFunction(
    (target) => (document.querySelector(".chat-name")?.textContent ?? "").includes(target),
    accountA.name,
    { timeout: PAGE_TIMEOUT },
  );
  check(true, `B 进入聊天页，当前会话是 ${accountA.name}`);
  check(
    (await bPage.locator(".onboarding").count()) === 0,
    "进入空间后首屏已关闭（onboarding 卸载）",
  );

  const aBootBound = await bootstrapOf(aToken);
  const aMeId = aBootBound.me.id;
  const bMeId = bBoot0.me.id;
  const aRel0 = await waitRelationship(
    aToken,
    "couple",
    (item) => item?.active && item.partner?.id === bMeId,
    "A 情侣关系已绑定",
  );
  const bRel0 = await waitRelationship(
    bToken,
    "couple",
    (item) => item?.active && item.partner?.id === aMeId,
    "B 情侣关系已绑定",
  );
  check(Boolean(aRel0.bindingId) && aRel0.bindingId === bRel0.bindingId, "双方 bound 的 bindingId 一致");
  check(
    typeof bRel0.boundAt === "number" && Math.abs(Date.now() - bRel0.boundAt) < 5 * 60_000,
    `绑定后关系带 boundAt≈now（${bRel0.boundAt}）`,
  );
  check(
    bRel0.anniversaryConfirmed === false,
    "绑定后 anniversaryConfirmed=false（默认纪念日不算确认）",
  );
  check(
    !bRel0.nicknames || Object.keys(bRel0.nicknames).length === 0,
    "绑定后双方都还没有情侣昵称（nicknames 缺省 / 空）",
  );
  const defaultAnniversary = bRel0.anniversary;
  check(
    defaultAnniversary === utcTodayString(),
    `绑定默认纪念日 = 今天（UTC 日历日 ${utcTodayString()}，实际 ${defaultAnniversary}）`,
  );

  const bBootBound = await bootstrapOf(bToken);
  const bConversation = findDirect(bBootBound, aMeId);
  check(Boolean(bConversation), "B 的 bootstrap 里有和 A 的单聊会话");
  check(
    bConversation?.isPartner === true &&
      bConversation?.couple?.active === true &&
      bConversation?.couple?.mode === "couple",
    "B 单聊会话 isPartner=true / couple.active=true / mode=couple",
  );
  check(
    typeof bConversation?.couple?.boundAt === "number" &&
      bConversation?.couple?.anniversaryConfirmed === false,
    "B 会话里的 couple 快照同样带 boundAt / anniversaryConfirmed=false",
  );

  /* ── 2. 任务卡 0/3 + 三步行 + 收起/展开 + 截图 01 ───────────────────── */
  console.log("\n── 2. 任务卡 0/3 + 三步行 ──");
  await waitToastGone(bPage);
  await waitCardVisible(bPage);
  const card0 = await readTaskCard(bPage);
  check(Boolean(card0), "聊天页出现 data-testid=couple-newbie-tasks 任务卡");
  check(!card0.inMessageScroll, "任务卡不在 .message-scroll 滚动区里（始终可见）");
  check(card0.doneCountRaw === "0", `初始进度 data-done-count=0（实际 ${card0.doneCountRaw}）`);
  check(
    compact(card0.progress) === `0/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `初始进度文字 0/${COUPLE_NEWBIE_TASK_IDS.length}（实际「${card0.progress}」）`,
  );
  check(card0.completedRaw === "false", `初始 data-completed=false（实际 ${card0.completedRaw}）`);
  check(card0.collapsedRaw === "false", `初始 data-collapsed=false（实际 ${card0.collapsedRaw}）`);
  check(card0.text.includes(COUPLE_NEWBIE_TASK_COPY.title), "卡片标题 = COUPLE_NEWBIE_TASK_COPY.title");
  check(
    card0.text.includes(COUPLE_NEWBIE_TASK_COPY.subtitle),
    "卡片副标题 = COUPLE_NEWBIE_TASK_COPY.subtitle",
  );
  check(card0.text.includes(COUPLE_NEWBIE_TASK_COPY.eyebrow), "卡片眉题 = COUPLE_NEWBIE_TASK_COPY.eyebrow");

  const expectedRowOrder = COUPLE_NEWBIE_TASK_IDS.map((id) => taskRowTestId(id));
  check(
    card0.rowsInOrder.join(",") === expectedRowOrder.join(","),
    `三步行顺序 = ${expectedRowOrder.join(" → ")}（实际 ${card0.rowsInOrder.join(",")}）`,
  );
  for (const taskId of COUPLE_NEWBIE_TASK_IDS) {
    const row = card0.rows[taskId];
    const copy = COUPLE_NEWBIE_TASK_COPY.steps[taskId];
    check(row.present && row.statePresent, `第「${copy.title}」行与右侧状态文字都存在`);
    check(row.title.includes(copy.title), `第「${copy.title}」行标题 = shared 文案`);
    if (taskId === "anniversary") {
      check(
        row.title.includes(copy.hint) && row.title.includes(defaultAnniversary),
        `纪念日行未完成小字带说明与绑定默认日期（${defaultAnniversary}）`,
      );
    } else {
      check(row.title.includes(copy.hint), `「${copy.title}」行小字 = shared 文案`);
    }
    check(
      row.state === CONTRACT_UI.rowAction.pending[taskId],
      `「${copy.title}」未完成右侧 = ${CONTRACT_UI.rowAction.pending[taskId]}（实际「${row.state}」）`,
    );
  }

  // 收起 / 展开（契约 §4.3：本地 state，收起后显示一行「新手 3 步 · N/3」+ 展开）。
  await bPage.locator('[data-testid="couple-tasks-collapse"]').click();
  await bPage.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="couple-newbie-tasks"]')
        ?.getAttribute("data-collapsed") === "true",
    null,
    { timeout: 10_000 },
  );
  const collapsedCard = await readTaskCard(bPage);
  check(
    Boolean(collapsedCard) && collapsedCard.expandButton === true,
    "收起后出现「展开」按钮（couple-tasks-expand）",
  );
  check(!collapsedCard.rows.nickname.present, "收起后三步行隐藏");
  check(
    collapsedCard.text.includes(COUPLE_NEWBIE_TASK_COPY.title) &&
      compact(collapsedCard.progress) === `0/${COUPLE_NEWBIE_TASK_IDS.length}`,
    "收起态一行显示「新手 3 步 · 0/3」",
  );
  await bPage.waitForTimeout(250);
  await bPage.locator('[data-testid="couple-tasks-expand"]').click();
  await bPage.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="couple-newbie-tasks"]')
        ?.getAttribute("data-collapsed") === "false",
    null,
    { timeout: 10_000 },
  );
  const expandedCard = await readTaskCard(bPage);
  check(
    expandedCard.rows.nickname.present && expandedCard.collapseButton === true,
    "再展开后三步行与收起按钮恢复",
  );
  await screenshot(bPage, "couple-tasks-01-card.png");

  /* ── 3. 第①步：情侣昵称弹窗（>12 报错 + 保存 + 1/3） ─────────────────── */
  console.log("\n── 3. 第①步：改情侣昵称 ──");
  await openNicknameModal(bPage);
  let bNicknameModal = await readNicknameModal(bPage);
  check(Boolean(bNicknameModal), "点第①步行打开昵称弹窗 couple-nickname-modal");
  check(
    bNicknameModal.title === CONTRACT_UI.nicknameModalTitle,
    `昵称弹窗标题「${CONTRACT_UI.nicknameModalTitle}」（实际「${bNicknameModal.title}」）`,
  );
  check(
    bNicknameModal.partnerText.includes(CONTRACT_UI.nicknamePartnerUnset),
    `TA 的情侣昵称初始为「${CONTRACT_UI.nicknamePartnerUnset}」（实际「${bNicknameModal.partnerText}」）`,
  );

  // > 12 码点：就地报错、不提交（契约 §4.3）。
  const patchesBeforeOversize = patchCount(bPage);
  const oversizedNickname = "超".repeat(COUPLE_NICKNAME_MAX + 1);
  await nicknameModalRoot(bPage).locator('[data-testid="couple-nickname-input"]').fill(oversizedNickname);
  await bPage.waitForTimeout(400);
  bNicknameModal = await readNicknameModal(bPage);
  const oversizedAlert = bNicknameModal?.alerts.find((text) => text.includes(String(COUPLE_NICKNAME_MAX)));
  check(
    Boolean(oversizedAlert),
    `超 ${COUPLE_NICKNAME_MAX} 码点昵称就地报错且含「${COUPLE_NICKNAME_MAX}」（实际 ${JSON.stringify(bNicknameModal?.alerts)}）`,
  );
  check(bNicknameModal?.saveDisabled === true, "超长昵称时保存按钮 disabled（不提交）");
  check(
    Boolean(await nicknameModalRoot(bPage).isVisible().catch(() => false)),
    "超长昵称报错后弹窗不关闭",
  );
  check(
    patchCount(bPage) === patchesBeforeOversize,
    `超长昵称没有发出 PATCH /api/relationships/settings（请求数 ${patchCount(bPage)}）`,
  );

  // 合法昵称：宝宝
  const myNickname = "宝宝";
  await nicknameModalRoot(bPage).locator('[data-testid="couple-nickname-input"]').fill(myNickname);
  await bPage.waitForTimeout(400);
  bNicknameModal = await readNicknameModal(bPage);
  check(
    bNicknameModal.alerts.length === 0,
    `改成合法昵称后错误提示消失（实际 ${JSON.stringify(bNicknameModal.alerts)}）`,
  );
  check(
    compact(bNicknameModal.counter) === `${codePoints(myNickname).length}/${COUPLE_NICKNAME_MAX}`,
    `昵称计数器 n/${COUPLE_NICKNAME_MAX}（实际「${bNicknameModal.counter}」）`,
  );
  await screenshot(bPage, "couple-tasks-02-nickname-modal.png");
  await clickWhenEnabled(
    nicknameModalRoot(bPage).locator('[data-testid="couple-nickname-save"]'),
    "情侣昵称保存按钮",
  );
  await waitModalHidden(bPage, "couple-nickname-modal");
  await waitTaskDoneCount(bPage, 1);
  const cardAfterNickname = await readTaskCard(bPage);
  check(
    compact(cardAfterNickname.progress) === `1/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `保存昵称后进度 1/${COUPLE_NEWBIE_TASK_IDS.length}（实际「${cardAfterNickname.progress}」）`,
  );
  check(
    cardAfterNickname.rows.nickname.state === CONTRACT_UI.rowAction.done.nickname,
    `昵称行已完成右侧 = ${CONTRACT_UI.rowAction.done.nickname}（实际「${cardAfterNickname.rows.nickname.state}」）`,
  );
  check(
    cardAfterNickname.rows.nickname.title.includes(`我的：${myNickname}`) &&
      cardAfterNickname.rows.nickname.title.includes("TA 还没设置"),
    `昵称行显示「我的：${myNickname}」+ TA 还没设置（实际「${cardAfterNickname.rows.nickname.title}」）`,
  );

  // 再次打开：TA 还没设置（§5.2），我的输入框回填已保存昵称。
  await openNicknameModal(bPage);
  const bNicknameModal2 = await readNicknameModal(bPage);
  check(
    bNicknameModal2?.partnerText.includes(CONTRACT_UI.nicknamePartnerUnset),
    `再次打开昵称弹窗 TA 仍是「${CONTRACT_UI.nicknamePartnerUnset}」（实际「${bNicknameModal2?.partnerText}」）`,
  );
  check(
    bNicknameModal2?.inputValue === myNickname,
    `再次打开昵称弹窗回填我的昵称（实际「${bNicknameModal2?.inputValue}」）`,
  );
  await closeModal(bPage, "couple-nickname-modal");

  // 服务端权威：B 视角 nicknames 只有 B 自己。
  const bRelNick1 = await waitRelationship(
    bToken,
    "couple",
    (item) => coupleNicknameOf(item, bMeId) === myNickname,
    "B 的服务端昵称已保存",
  );
  check(
    coupleNicknameOf(bRelNick1, bMeId) === myNickname &&
      Object.keys(bRelNick1.nicknames ?? {}).length === 1,
    `B 视角 nicknames 只有自己（${JSON.stringify(bRelNick1.nicknames)}）`,
  );
  const aRelNick1 = await waitRelationship(
    aToken,
    "couple",
    (item) => coupleNicknameOf(item, bMeId) === myNickname,
    "A 看到 B 设置的昵称",
  );
  check(
    coupleNicknameOf(aRelNick1, bMeId) === myNickname,
    `A 侧 API 已同步 B 的情侣昵称「${myNickname}」（对称 nicknames 映射）`,
  );

  /* ── 4. 第②步：纪念日（默认日期未确认 → 保存 2025-05-20 → 2/3 → 刷新不丢） ── */
  console.log("\n── 4. 第②步：设纪念日 ──");
  await openAnniversaryModal(bPage);
  const bAnniversaryModal = await readAnniversaryModal(bPage);
  check(Boolean(bAnniversaryModal), "点第②步行打开纪念日弹窗 couple-anniversary-modal");
  check(
    bAnniversaryModal.title === COUPLE_NEWBIE_TASK_COPY.steps.anniversary.title,
    `纪念日弹窗标题 = shared 文案「${COUPLE_NEWBIE_TASK_COPY.steps.anniversary.title}」` +
      `（实际「${bAnniversaryModal.title}」）`,
  );
  check(
    bAnniversaryModal.inputType === "date",
    `纪念日输入框 type=date（实际 ${bAnniversaryModal.inputType}）`,
  );
  check(
    bAnniversaryModal.inputValue === defaultAnniversary,
    `纪念日弹窗默认带出绑定默认日期 ${defaultAnniversary}（实际 ${bAnniversaryModal.inputValue}）`,
  );
  await saveAnniversary(bPage, "2025-05-20");
  await waitTaskDoneCount(bPage, 2);
  const cardAfterAnniversary = await readTaskCard(bPage);
  check(
    compact(cardAfterAnniversary.progress) === `2/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `设完纪念日后进度 2/${COUPLE_NEWBIE_TASK_IDS.length}（实际「${cardAfterAnniversary.progress}」）`,
  );
  check(
    cardAfterAnniversary.rows.anniversary.state === CONTRACT_UI.rowAction.done.anniversary,
    `纪念日行已完成右侧 = ${CONTRACT_UI.rowAction.done.anniversary}`,
  );
  check(
    cardAfterAnniversary.rows.anniversary.title.includes("2025-05-20"),
    `纪念日行显示新日期 2025-05-20（实际「${cardAfterAnniversary.rows.anniversary.title}」）`,
  );
  const bRelAnn = await waitRelationship(
    bToken,
    "couple",
    (item) => item?.anniversary === "2025-05-20" && item?.anniversaryConfirmed === true,
    "B 服务端纪念日已确认",
  );
  check(bRelAnn.anniversaryConfirmed === true, "API：anniversaryConfirmed=true");
  const aRelAnn = await waitRelationship(
    aToken,
    "couple",
    (item) => item?.anniversary === "2025-05-20" && item?.anniversaryConfirmed === true,
    "A 侧纪念日已同步（共享一步）",
  );
  check(
    aRelAnn.anniversaryConfirmed === true && aRelAnn.anniversary === "2025-05-20",
    "A 侧 API 同步看到纪念日已确认（共享一步）",
  );

  // 刷新不丢：服务端权威。
  await reloadApp(bPage);
  await ensureChatOpen(bPage, accountA.name);
  await waitTaskDoneCount(bPage, 2);
  const cardReloaded = await readTaskCard(bPage);
  check(
    compact(cardReloaded.progress) === `2/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `刷新后进度仍是 2/${COUPLE_NEWBIE_TASK_IDS.length}（服务端权威，实际「${cardReloaded.progress}」）`,
  );
  check(
    cardReloaded.rows.nickname.state === CONTRACT_UI.rowAction.done.nickname &&
      cardReloaded.rows.anniversary.state === CONTRACT_UI.rowAction.done.anniversary,
    "刷新后①昵称、②纪念日两行仍是已完成态",
  );
  check(
    cardReloaded.completedRaw === "false" && !cardReloaded.completeCard,
    "第 ③ 步未完成时卡片不是完成态",
  );

  /* ── 5. 第③步：去发送 → 输入框聚焦 → 发消息 → 完成态 → 知道啦消失 ────── */
  console.log("\n── 5. 第③步：发第一条消息 → 完成态 → 知道啦 ──");
  await bPage.locator('[data-testid="couple-task-message"]').click();
  await bPage.waitForFunction(
    () => {
      const composer = document.querySelector(".composer textarea");
      return Boolean(composer) && document.activeElement === composer;
    },
    null,
    { timeout: 8000 },
  );
  check(true, "点第③步行「去发送」后 document.activeElement = 聊天输入框");
  const noticeText = await waitToast(bPage, CONTRACT_UI.firstMessageNotice);
  check(
    noticeText.includes(CONTRACT_UI.firstMessageNotice),
    `点「去发送」出现提示「${CONTRACT_UI.firstMessageNotice}」（实际「${noticeText}」）`,
  );

  const composer = bPage.locator(".composer textarea").first();
  await composer.fill("晚安");
  await composer.press("Enter");
  await bPage.waitForFunction(
    (messageText) =>
      [...document.querySelectorAll(".message-row .message-text")].some((element) =>
        (element.textContent ?? "").includes(messageText),
      ),
    "晚安",
    { timeout: 20_000 },
  );
  check(true, "B 在情侣会话里发出第一条消息「晚安」");

  await bPage
    .locator('[data-testid="couple-tasks-complete"]')
    .first()
    .waitFor({ state: "visible", timeout: PAGE_TIMEOUT });
  await waitTaskDoneCount(bPage, 3);
  check(true, "三步全部完成后出现完成态 couple-tasks-complete");
  const cardComplete = await readTaskCard(bPage);
  check(
    cardComplete.doneCountRaw === "3" && cardComplete.completedRaw === "true",
    `完成态 data-done-count=3 / data-completed=true（实际 ${cardComplete.doneCountRaw}/${cardComplete.completedRaw}）`,
  );
  check(cardComplete.ackButton === true, "完成态有「知道啦」按钮 couple-tasks-ack");
  check(
    cardComplete.text.includes(COUPLE_NEWBIE_TASK_COPY.completedTitle),
    "完成态标题 = shared completedTitle",
  );
  check(
    cardComplete.text.includes(COUPLE_NEWBIE_TASK_COPY.completedSubtitle),
    "完成态副标题 = shared completedSubtitle",
  );
  check(
    cardComplete.text.includes(COUPLE_NEWBIE_TASK_COPY.completedNote),
    "完成态小字 = shared completedNote",
  );
  check(
    compact(cardComplete.progress) === `3/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `完成态卡片也显示进度 3/${COUPLE_NEWBIE_TASK_IDS.length}（实际「${cardComplete.progress}」）`,
  );
  check(
    !cardComplete.rows.firstMessage.present &&
      cardComplete.text.includes(COUPLE_NEWBIE_TASK_COPY.completedTitle),
    "完成后三步行被完成卡替换（完成态不再显示三步行列表）",
  );
  await screenshot(bPage, "couple-tasks-03-completed.png");

  const ackKey = `paopao:couple-tasks-done:${bMeId}:${bRel0.bindingId ?? ""}`;
  await bPage.locator('[data-testid="couple-tasks-ack"]').click();
  await waitCardGone(bPage);
  const ackedFlag = await bPage.evaluate((key) => localStorage.getItem(key), ackKey);
  check(ackedFlag === "1", `点「知道啦」写入 localStorage（${ackKey}=1）`);

  await reloadApp(bPage);
  await ensureChatOpen(bPage, accountA.name);
  await bPage.waitForTimeout(800);
  check(
    (await bPage.locator('[data-testid="couple-newbie-tasks"]').count()) === 0,
    "刷新后完成卡不再出现（localStorage 已确认）",
  );
  check(
    (await bPage.locator('[data-testid="couple-tasks-complete"]').count()) === 0,
    "刷新后完成态 couple-tasks-complete 也不再出现",
  );

  /* ── 6. 另一账号（A）侧同步：昵称 / 纪念日 / 自己的昵称步骤未完成 ───── */
  console.log("\n── 6. A 侧同步（关闭等待页 → 打开会话） ──");
  const aWaitBeforeClose = await readOnboardingState(aPage);
  check(
    aWaitBeforeClose.visible && aWaitBeforeClose.step === "wait",
    `B 绑定后 A 仍停在等待页（data-step=${aWaitBeforeClose.step}）`,
  );
  await aPage
    .locator(".onboarding-topbar button")
    .filter({ hasText: CONTRACT_UI.onboarding.close })
    .first()
    .click();
  await waitOnboardingHidden(aPage);
  check(true, "A 点「关闭」结束等待页");
  await reloadApp(aPage);
  await ensureChatOpen(aPage, accountB.name);
  await waitTaskDoneCount(aPage, 1);
  const aCard1 = await readTaskCard(aPage);
  check(
    compact(aCard1.progress) === `1/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `A 侧进度 1/${COUPLE_NEWBIE_TASK_IDS.length}：自己的昵称还没设置，纪念日已完成（实际「${aCard1.progress}」）`,
  );
  check(
    aCard1.rows.nickname.state === CONTRACT_UI.rowAction.pending.nickname,
    `A 自己的昵称步骤仍未完成（右侧「${CONTRACT_UI.rowAction.pending.nickname}」）`,
  );
  check(
    aCard1.rows.anniversary.state === CONTRACT_UI.rowAction.done.anniversary,
    `A 侧纪念日已完成（共享一步，右侧「${CONTRACT_UI.rowAction.done.anniversary}」）`,
  );
  const aChip = await readHeaderChip(aPage);
  check(Boolean(aChip), "A 的聊天头部出现 couple-nickname-chip（TA 已设置昵称）");
  check(
    aChip?.text === coupleNicknameOf(aRelNick1, bMeId) && aChip?.text === myNickname,
    `A 头部 chip = TA 的昵称「${myNickname}」（实际「${aChip?.text}」）`,
  );
  check(
    aChip?.title === CONTRACT_UI.nicknameChipTitle,
    `A 头部 chip title=「${CONTRACT_UI.nicknameChipTitle}」`,
  );

  // A 打开昵称弹窗：TA 的情侣昵称 = B 的「宝宝」。
  await openNicknameModal(aPage);
  const aNicknameModal = await readNicknameModal(aPage);
  check(
    aNicknameModal?.partnerText === myNickname,
    `A 昵称弹窗「TA 的情侣昵称」= ${myNickname}（实际「${aNicknameModal?.partnerText}」）`,
  );
  check(aNicknameModal?.inputValue === "", "A 昵称弹窗「我的情侣昵称」初始为空");
  const aNickname = "亲爱的";
  await saveNickname(aPage, aNickname);
  await waitTaskDoneCount(aPage, 2);
  const aCard2 = await readTaskCard(aPage);
  check(
    compact(aCard2.progress) === `2/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `双方都设置昵称后 A 进度 2/${COUPLE_NEWBIE_TASK_IDS.length}（实际「${aCard2.progress}」）`,
  );
  check(
    aCard2.rows.nickname.state === CONTRACT_UI.rowAction.done.nickname,
    "A 昵称步骤变为已完成",
  );
  check(
    aCard2.rows.nickname.title.includes(`我的：${aNickname}`) &&
      aCard2.rows.nickname.title.includes(`TA 的：${myNickname}`),
    `A 昵称行显示「我的：${aNickname} · TA 的：${myNickname}」`,
  );

  // API：nicknames 双 key（镜像一致）+ 绑定 / 纪念日字段。
  const expectNicknames = { [aMeId]: aNickname, [bMeId]: myNickname };
  const aRelFinal = await waitRelationship(
    aToken,
    "couple",
    (item) =>
      coupleNicknameOf(item, aMeId) === aNickname &&
      coupleNicknameOf(item, bMeId) === myNickname,
    "A 视角 nicknames 双 key",
  );
  const bRelFinal = await waitRelationship(
    bToken,
    "couple",
    (item) =>
      coupleNicknameOf(item, aMeId) === aNickname &&
      coupleNicknameOf(item, bMeId) === myNickname,
    "B 视角 nicknames 双 key",
  );
  check(
    Object.keys(aRelFinal.nicknames ?? {}).sort().join(",") ===
      Object.keys(expectNicknames).sort().join(","),
    `A 视角 nicknames 恰好 2 个 key（实际 ${JSON.stringify(aRelFinal.nicknames)}）`,
  );
  check(
    coupleNicknameOf(aRelFinal, aMeId) === aNickname &&
      coupleNicknameOf(aRelFinal, bMeId) === myNickname,
    `A 视角 nicknames = {${aNickname}, ${myNickname}}`,
  );
  check(
    JSON.stringify(bRelFinal.nicknames) === JSON.stringify(aRelFinal.nicknames),
    "B 视角 nicknames 与 A 镜像一致（对称映射）",
  );
  check(
    bRelFinal.anniversaryConfirmed === true && bRelFinal.anniversary === "2025-05-20",
    "API：双方关系 anniversaryConfirmed=true / anniversary=2025-05-20",
  );
  check(
    typeof bRelFinal.boundAt === "number" && bRelFinal.boundAt > 0,
    `API：绑定关系带 boundAt（${bRelFinal.boundAt}）`,
  );

  // 用 shared 纯函数再核一遍 A 的进度（E2E 与客户端同一份判定规则）。
  const aProgress = coupleNewbieTaskProgress({
    relationship: aRelFinal,
    meId: aMeId,
    messages: [],
  });
  check(
    aProgress.nicknameDone === true &&
      aProgress.anniversaryDone === true &&
      aProgress.firstMessageDone === false &&
      aProgress.doneCount === 2,
    "shared coupleNewbieTaskProgress：A 昵称 + 纪念日已完成 = 2/3（未发消息）",
  );

  // API 兜底：超过 12 码点 → 400，且文案含 COUPLE_NICKNAME_MAX。
  const tooLongResult = await apiRaw("/api/relationships/settings", {
    method: "PATCH",
    token: aToken,
    body: { mode: "couple", nickname: "昵".repeat(COUPLE_NICKNAME_MAX + 1) },
  });
  check(
    tooLongResult.status === 400 &&
      String(tooLongResult.data?.error ?? "").includes(String(COUPLE_NICKNAME_MAX)),
    `API：超 ${COUPLE_NICKNAME_MAX} 码点昵称 → 400 且文案含 ${COUPLE_NICKNAME_MAX}` +
      `（实际 ${tooLongResult.status}「${tooLongResult.data?.error ?? ""}」）`,
  );

  // B 刷新：完成卡保持隐藏，头部 chip 变成 A 的昵称「亲爱的」。
  await reloadApp(bPage);
  await ensureChatOpen(bPage, accountA.name);
  await bPage.waitForTimeout(600);
  check(
    (await bPage.locator('[data-testid="couple-newbie-tasks"]').count()) === 0,
    "B 已「知道啦」的完成卡在后续刷新中始终不再出现",
  );
  const bChip = await readHeaderChip(bPage);
  check(
    bChip?.text === coupleNicknameOf(bRelFinal, aMeId) && bChip?.text === aNickname,
    `B 头部 chip = TA（A）的昵称「${aNickname}」（实际「${bChip?.text}」）`,
  );

  /* ── 7. 390×844 深色手机 + 截图 04 ────────────────────────────────── */
  console.log("\n── 7. 390×844 深色手机 ──");
  const mobileDarkInfo = await newTokenPage("A-手机深色", aToken, {
    viewport: { width: 390, height: 844 },
    mobile: true,
    storage: { "paopao-appearance": "dark" },
  });
  const mobileDark = mobileDarkInfo.page;
  await gotoApp(mobileDark);
  await waitShell(mobileDark);
  await waitConversationList(mobileDark);
  check(
    (await mobileDark.evaluate(() =>
      document.documentElement.getAttribute("data-appearance"),
    )) === "dark",
    "深色：data-appearance=dark 生效",
  );
  check(
    (await mobileDark.evaluate(() =>
      document.documentElement.getAttribute("data-resolved-appearance"),
    )) === "dark",
    "深色：data-resolved-appearance=dark 生效",
  );
  await ensureChatOpen(mobileDark, accountB.name);
  await waitTaskDoneCount(mobileDark, 2);
  await mobileDark.waitForTimeout(600);
  const mobileCard = await readTaskCard(mobileDark);
  check(
    compact(mobileCard.progress) === `2/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `手机深色：A 的任务卡进度 2/${COUPLE_NEWBIE_TASK_IDS.length}`,
  );
  check(!mobileCard.inMessageScroll, "手机深色：任务卡仍在滚动区外");
  check(
    mobileCard.box.x >= -0.5 && mobileCard.box.x + mobileCard.box.width <= 390.5,
    `手机深色：任务卡不横向溢出 390px（x=${Math.round(mobileCard.box.x)}, ` +
      `w=${Math.round(mobileCard.box.width)}）`,
  );
  check(
    Boolean(mobileCard.cardBox) && mobileCard.cardBox.height <= 320.5,
    `手机深色：任务卡内层高度受 max-height: min(46vh, 320px) 限制` +
      `（实际 ${Math.round(mobileCard.cardBox?.height ?? -1)}px）`,
  );
  const mobileChip = await readHeaderChip(mobileDark);
  check(
    mobileChip?.text === myNickname,
    `手机深色：聊天头部 chip 显示 TA 的昵称「${myNickname}」`,
  );
  await screenshot(mobileDark, "couple-tasks-04-mobile-dark.png");

  /* ── 8. 边界：昵称清除（清空输入框 → 保存「恢复默认」→ 第①步回未完成） ── */
  console.log("\n── 8. 边界：昵称清除（留空保存） ──");
  await ensureChatOpen(aPage, accountB.name);
  await waitTaskDoneCount(aPage, 2);
  await openNicknameModal(aPage);
  const aModalBeforeClear = await readNicknameModal(aPage);
  check(
    aModalBeforeClear?.inputValue === aNickname,
    `清除前昵称弹窗回填当前昵称「${aNickname}」（实际「${aModalBeforeClear?.inputValue}」）`,
  );
  const clearNicknameButton = nicknameModalRoot(aPage).locator(
    '[data-testid="couple-nickname-clear"]',
  );
  check(
    await clearNicknameButton.isEnabled().catch(() => false),
    "「恢复默认昵称」按钮可用（输入框有内容时）",
  );
  await clearNicknameButton.click();
  await aPage.waitForTimeout(300);
  const aModalAfterClear = await readNicknameModal(aPage);
  check(aModalAfterClear?.inputValue === "", "点「恢复默认昵称」后输入框清空");
  check(
    (aModalAfterClear?.saveText ?? "").includes("恢复默认"),
    `输入框为空时保存按钮文案变「恢复默认」（实际「${aModalAfterClear?.saveText}」）`,
  );
  await clickWhenEnabled(
    nicknameModalRoot(aPage).locator('[data-testid="couple-nickname-save"]'),
    "情侣昵称保存（恢复默认）",
  );
  await waitModalHidden(aPage, "couple-nickname-modal");
  await waitTaskDoneCount(aPage, 1);
  const aCardCleared = await readTaskCard(aPage);
  check(
    compact(aCardCleared.progress) === `1/${COUPLE_NEWBIE_TASK_IDS.length}`,
    `清除昵称后第①步回到未完成（进度 1/${COUPLE_NEWBIE_TASK_IDS.length}）`,
  );
  check(
    aCardCleared.rows.nickname.state === CONTRACT_UI.rowAction.pending.nickname,
    `清除昵称后①行右侧回到「${CONTRACT_UI.rowAction.pending.nickname}」`,
  );
  const aRelCleared = await waitRelationship(
    aToken,
    "couple",
    (item) => coupleNicknameOf(item, aMeId) === "",
    "A 的情侣昵称已清除",
  );
  check(
    coupleNicknameOf(aRelCleared, bMeId) === myNickname,
    "清除只清我自己的昵称，TA 的昵称不受影响",
  );
  await reloadApp(bPage);
  await ensureChatOpen(bPage, accountA.name);
  await bPage.waitForTimeout(700);
  check(
    (await bPage.locator('[data-testid="couple-nickname-chip"]').count()) === 0,
    "A 清除昵称后 B 头部 chip 消失（chip 只显示 TA 的情侣昵称）",
  );

  /* ── 9. 边界：解绑后卡片消失 ──────────────────────────────────────── */
  console.log("\n── 9. 边界：解绑后卡片消失 ──");
  const unbindResult = await api("/api/relationships/unbind", {
    method: "POST",
    token: aToken,
    body: { mode: "couple" },
  });
  check(unbindResult.relationship?.active === false, "API 解绑情侣关系成功（active=false）");
  const coupleAfterUnbind = await api("/api/couple", { token: aToken });
  check(coupleAfterUnbind.couple?.active === false, "GET /api/couple 解绑后 active=false");

  let removedByBroadcast = true;
  try {
    await waitCardGone(aPage, 8000);
  } catch {
    removedByBroadcast = false;
  }
  if (!removedByBroadcast) {
    warn("解绑后卡片未在 8s 内通过 couple:updated 广播消失，改走刷新路径验证");
    await reloadApp(aPage);
    await ensureChatOpen(aPage, accountB.name);
    await aPage.waitForTimeout(800);
  }
  check(
    (await aPage.locator('[data-testid="couple-newbie-tasks"]').count()) === 0,
    "解绑后情侣新手任务卡消失（广播或刷新后 bootstrap 关系为空）",
  );

  /* ── 10. 边界：非情侣（兄弟）关系聊天页不出现卡片 ──────────────────── */
  console.log("\n── 10. 边界：兄弟关系聊天页不显示任务卡 ──");
  const accountC = await createApiAccount("对照丙");
  const accountD = await createApiAccount("对照丁");
  await api("/api/me/onboarding-seen", { method: "POST", token: accountD.token });
  const broInvite = await api("/api/relationships/invite", {
    method: "POST",
    token: accountC.token,
    body: { mode: "bro" },
  });
  const broBind = await api("/api/relationships/bind", {
    method: "POST",
    token: accountD.token,
    body: { code: broInvite.code },
  });
  check(
    broBind.relationship?.active === true && broBind.relationship?.mode === "bro",
    "API：兄弟关系绑定成功（对照用例前置数据）",
  );
  const broInfo = await newTokenPage("D-兄弟关系", accountD.token);
  const broPage = broInfo.page;
  await gotoApp(broPage);
  await waitShell(broPage);
  await waitConversationList(broPage);
  await ensureChatOpen(broPage, accountC.name);
  await broPage.waitForTimeout(900);
  check(
    (await broPage.locator('[data-testid="couple-newbie-tasks"]').count()) === 0,
    "兄弟关系聊天页不出现情侣新手任务卡（非情侣模式排除）",
  );
  const broChat = await readChatInfo(broPage);
  check(
    broChat.present && broChat.mode === "bro",
    `兄弟聊天根节点 data-mode=bro（实际 ${broChat.mode}）`,
  );

  /* ── 11. 零 pageerror / console error + 截图数量 ────────────────────── */
  console.log("\n── 11. 零报错 / 截图数量 ──");
  check(
    errorsOrEmpty(pageErrors).length === 0,
    `全程 0 pageerror / 0 console error（忽略 favicon，实际 ${pageErrors.length} 条）` +
      (pageErrors.length ? `：\n${pageErrors.slice(0, 10).join("\n")}` : ""),
  );
  check(
    shots.length === 4,
    `共 4 张截图（实际 ${shots.length} 张：${shots.join(", ")}）`,
  );
} catch (error) {
  failure = error;
  console.error(`\n✘ 验证失败：${error.message}`);
  if (error.stack) {
    console.error(error.stack.split("\n").slice(0, 8).join("\n"));
  }
  // 失败现场截图（文件名同样在 shots/couple-tasks-* 允许范围内）。
  for (const [label, page] of livePages) {
    try {
      if (page.isClosed()) continue;
      const safeLabel = label.replace(/[^\w.-]+/g, "-");
      await page.screenshot({
        path: path.join(shotsDir, `couple-tasks-failure-${safeLabel}.png`),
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

  const summary = {
    generatedAt: new Date().toISOString(),
    ok: failure === null,
    failure: failure ? String(failure.message ?? failure) : null,
    checks: checks.length,
    checkNames: checks,
    screenshots: shots,
    pageErrors,
    warnings,
    base,
    db: path.relative(rootDir, dbPath),
    staticDir: path.relative(rootDir, staticDir),
  };
  await writeFile(summaryPath, JSON.stringify(summary, null, 2)).catch(() => undefined);

  console.log(
    `\n${failure ? "✘ 未通过" : "✔ 全部通过"}：${checks.length} 项检查，` +
      `截图 ${shots.length} 张，页面错误 ${pageErrors.length} 条`,
  );
  console.log(`  结果摘要：${path.relative(rootDir, summaryPath)}`);
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  }
  if (pageErrors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n${pageErrors.join("\n")}`);
  }
  if (failure) process.exitCode = 1;
}

/** 避免在模板里直接对数组取值时出现多余分支；语义等同原数组。 */
function errorsOrEmpty(list) {
  return list ?? [];
}
