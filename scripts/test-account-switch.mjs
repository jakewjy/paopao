/**
 * 多账号切换 · 端到端回归（契约见 ACCOUNT_SWITCH_SPEC.md §2/§3/§4/§8）。
 *
 * 覆盖 §8 验收标准 14 条：
 *  1. 全新设备打开登录页：没有「最近登录」区块，原有表单 / 演示账号可用；
 *  2. 林一登录 → 设置页有「切换账号」→ 弹窗 1 行、林一 current；
 *  3. 添加账号 → 登录页「最近登录」显示林一 ready → 点它一键切回（无密码步骤）；
 *  4. 再登录苏晚 → 弹窗 2 行（苏晚 current / 林一 ready）→ 点林一重挂载，/api/me 与会话属于林一；
 *  5. 刷新页面：仍在林一，弹窗仍 2 行；
 *  6. 退出登录：登录页林一 needs-login / 苏晚 ready；点苏晚直接进入；
 *  7. token 过期模拟：把本机某账号 token 改成坏值，点卡片 → 该行 needs-login、提示过期、
 *     手机号预填、不进入应用；
 *  8. 移除账号（window.confirm）→ 行消失、刷新后仍消失、localStorage 只剩林一；
 *  9. 点 needs-login 账号后手机号预填、密码框聚焦、提示需密码；
 * 10. 上限 6 个：依次登录 7 个账号，列表长度 ≤ 6、当前账号在、最久未用的被替换；
 * 11. 注销账号 → 登录页最近登录里不再出现该账号；
 * 12. 同浏览器双标签：A 切换账号后 B 跟随（token / /api/me 一致，不串号）；
 * 13. 手机 390×844：最近登录区块可见、一键进入可用、无横向溢出；
 * 14. ⌘K 搜索「切换账号」命中功能项并打开切换弹窗。
 *
 * 为什么自带服务生命周期：账号记忆写本机 localStorage，但切换校验 / 登录都要打服务端；
 * 绝不能写用户正在用的演示库（.data/dev.db / 8788）。脚本默认 spawn 独立服务（端口 18974）
 * + 独立 SQLite 库 + 独立构建目录，跑完 SIGTERM 关掉，不碰 dist/、dist-release/ 与其它 .data 库。
 *
 * Usage：
 *   BUILD_OUT=.cache/account-e2e-dist node scripts/build.mjs   # 首次 / 改源码后构建（脚本缺产物时也会自动构建）
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-account-switch.mjs
 *
 * 可选环境变量：
 *   ACCOUNT_E2E_PORT=18974           独立服务端口
 *   ACCOUNT_E2E_EXTERNAL_SERVER=1    不 spawn，直接连 ACCOUNT_E2E_BASE_URL / BASE_URL
 *   ACCOUNT_E2E_REBUILD=1            强制重新构建静态产物
 *   ACCOUNT_E2E_SKIP_BUILD=1         不构建，直接用已有 .cache/account-e2e-dist
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.ACCOUNT_E2E_PORT ?? 18974);
const externalServer = process.env.ACCOUNT_E2E_EXTERNAL_SERVER === "1";
const base = (
  process.env.ACCOUNT_E2E_BASE_URL ??
  process.env.BASE_URL ??
  `http://127.0.0.1:${PORT}`
).replace(/\/$/, "");
const shotsDir = "shots";
const staticDir = path.resolve(
  process.env.ACCOUNT_E2E_STATIC_DIR ?? ".cache/account-e2e-dist",
);
const dbPath = path.resolve(process.env.ACCOUNT_E2E_DB_PATH ?? ".data/account-e2e.db");
const logDir = path.resolve(".cache/account-e2e-logs");
const serverLogPath = path.join(logDir, "server.log");
const rebuild = process.env.ACCOUNT_E2E_REBUILD === "1";
const skipBuild = process.env.ACCOUNT_E2E_SKIP_BUILD === "1";

const DEMO = {
  lin: { phone: "13800000001", name: "林一" },
  suwan: { phone: "13800000002", name: "苏晚" },
  chenmo: { phone: "13800000003", name: "陈默" },
};
/** 注册的新账号统一密码（服务端要求 ≥6 位）。 */
const TEST_PASSWORD = "Test123456";

await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const shots = [];
const errors = [];
const warnings = [];
let shotIndex = 0;

function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  // 用例 7 故意用坏 token 触发 /api/me 401：这是浏览器对 4xx 的网络层日志
  // （"Failed to load resource: ... 401"），不是应用的 console.error，且是契约要求的行为。
  // 仓库里其它 E2E 也把它当作网络噪音过滤。
  if (/^Failed to load resource:.*(?:401|403)\b/.test(text)) return true;
  return false;
}

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeText(value) {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

async function screenshot(page, file) {
  const shotPath = `${shotsDir}/${file}`;
  await page.screenshot({ path: shotPath, fullPage: false });
  shots.push(shotPath);
}

async function takeShot(page, label) {
  shotIndex += 1;
  await screenshot(page, `account-switch-${String(shotIndex).padStart(2, "0")}-${label}.png`);
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

function buildStatic() {
  if (externalServer || skipBuild) return;
  const entry = path.join(staticDir, "index.html");
  if (!rebuild && existsSync(entry)) {
    console.log(
      `  使用已有静态构建 ${path.relative(process.cwd(), staticDir)}` +
        "（改过源码请 ACCOUNT_E2E_REBUILD=1 或先跑 BUILD_OUT=… node scripts/build.mjs）",
    );
    return;
  }
  console.log(`  构建独立静态产物 → ${path.relative(process.cwd(), staticDir)}`);
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, BUILD_OUT: path.relative(process.cwd(), staticDir) },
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

/** 上一轮验证残留的服务先结束掉（只针对本脚本自己的端口，绝不碰 8788）。 */
async function endExistingServerOnPort() {
  if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
  const initialPids = listPortPids();
  if (initialPids.length === 0) {
    // lsof 没权限但服务可达：等它自己退出，避免误杀未知进程。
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
  for (let tick = 0; tick < 30; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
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
        `BUILD_OUT=${path.relative(process.cwd(), staticDir)} node scripts/build.mjs`,
    );
  }
  // 全新库：每次验证都从种子数据开始，避免上一轮测试的动态留在库里。
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  console.log(
    `  启动独立验证服务：PORT=${PORT} DB=${path.relative(process.cwd(), dbPath)} ` +
      `STATIC=${path.relative(process.cwd(), staticDir)}`,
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
}

/* ══════════════════════════ HTTP 辅助 ══════════════════════════ */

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

async function registerViaApi({ phone, name, password = TEST_PASSWORD }) {
  const data = await api("/api/auth/register", {
    method: "POST",
    body: { phone, password, name },
  });
  if (!data?.token || !data?.user) {
    throw new Error(`注册失败 ${phone}: ${JSON.stringify(data)}`);
  }
  return data;
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

async function waitForLoginPage(page, timeout = 20000) {
  await page.locator(".auth-card").waitFor({ state: "visible", timeout });
  await page.locator(".auth-card .auth-submit").waitFor({ state: "visible", timeout });
}

async function waitForApp(page, timeout = 30000) {
  await page.locator(".app-shell").waitFor({ state: "visible", timeout });
  await page.locator(".conversation").first().waitFor({ state: "visible", timeout });
  await page.waitForTimeout(500);
}

/** 侧栏 / 手机「我」页里的当前账号昵称：用来确认应用确实切到了目标身份。 */
/** 最近登录预填后光标应落到密码框（焦点是延迟 60ms 设置的，用轮询等）。 */
async function waitForPasswordFocus(page, timeout = 5000) {
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("name") === "password",
    { timeout },
  );
}

async function waitForIdentity(page, name, timeout = 20000) {
  await page.waitForFunction(
    (target) => {
      const values = [];
      document.querySelectorAll(".sidebar-foot .me-button b, .me-hero-name").forEach((node) => {
        values.push((node.textContent ?? "").replace(/\s+/g, " ").trim());
      });
      document.querySelectorAll(".rail-me").forEach((node) => {
        values.push((node.getAttribute("title") ?? "").replace(/\s+/g, " ").trim());
      });
      return values.some((value) => value === target || value.startsWith(`${target} ·`));
    },
    name,
    { timeout },
  );
}

async function loginWithDemoAccount(page, name) {
  await waitForLoginPage(page);
  const card = page.locator(".auth-card .demo-block .demo-account", { hasText: name }).first();
  await card.waitFor({ state: "visible", timeout: 8000 });
  await card.click();
  await waitForApp(page);
  await waitForIdentity(page, name);
}

/** 确保登录页处于「密码登录」模式，再填写手机号 + 密码提交。 */
async function loginWithPassword(page, phone, password) {
  await waitForLoginPage(page);
  const toggle = page.locator(".auth-card .auth-alt button");
  const toggleText = normalizeText(await toggle.innerText().catch(() => ""));
  if (toggleText.includes("改用密码登录")) {
    // 当前是验证码模式，点一下切回密码登录。
    await toggle.click();
    await page.waitForTimeout(150);
  }
  const tel = page.locator('.auth-card input[name="tel"]');
  const pwd = page.locator('.auth-card input[name="password"]');
  await tel.fill("");
  await tel.fill(phone);
  await pwd.fill(password);
  await page.locator(".auth-card .auth-submit").click();
  await waitForApp(page);
}

/** 登录页里「最近登录」某账号的 token 写进本机（模拟过期 / 换 token）。 */
async function rewriteStoredAccountToken(page, accountId, token) {
  await page.evaluate(
    ({ id, nextToken }) => {
      const raw = localStorage.getItem("paopao_accounts");
      const store = raw ? JSON.parse(raw) : { version: 1, accounts: [] };
      const list = Array.isArray(store) ? store : store.accounts;
      const target = list.find((item) => item.id === id);
      if (!target) throw new Error(`本机没有账号 ${id}`);
      target.token = nextToken;
      localStorage.setItem(
        "paopao_accounts",
        JSON.stringify(Array.isArray(store) ? list : store),
      );
    },
    { id: accountId, nextToken: token },
  );
}

async function storedAccounts(page) {
  return page.evaluate(() => {
    try {
      const raw = localStorage.getItem("paopao_accounts");
      if (!raw) return { version: 0, accounts: [] };
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : parsed?.accounts;
      return {
        version: Array.isArray(parsed) ? 0 : (parsed?.version ?? 0),
        accounts: Array.isArray(list) ? list : [],
      };
    } catch {
      return { version: -1, accounts: [] };
    }
  });
}

async function findStoredAccount(page, phone) {
  const store = await storedAccounts(page);
  return store.accounts.find((item) => item.phone === phone) ?? null;
}

async function activeToken(page) {
  return page.evaluate(() => {
    try {
      return localStorage.getItem("paopao_token");
    } catch {
      return null;
    }
  });
}

async function waitForAccountSaved(page, phone, timeout = 15000) {
  await page.waitForFunction(
    (targetPhone) => {
      try {
        const raw = localStorage.getItem("paopao_accounts");
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : parsed?.accounts;
        return Array.isArray(list) && list.some((item) => item.phone === targetPhone);
      } catch {
        return false;
      }
    },
    phone,
    { timeout },
  );
}

async function waitForAccountCount(page, count, timeout = 10000) {
  await page.waitForFunction(
    (expected) => {
      try {
        const parsed = JSON.parse(localStorage.getItem("paopao_accounts") ?? "{}");
        const list = Array.isArray(parsed) ? parsed : parsed?.accounts;
        return Array.isArray(list) && list.length === expected;
      } catch {
        return false;
      }
    },
    count,
    { timeout },
  );
}

/** 用页面自己的活跃 token 请求 /api/me，断言当前身份。 */
async function meViaPage(page) {
  return page.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    if (!token) return { token: null, status: 0, user: null };
    const response = await fetch("/api/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    const data = await response.json().catch(() => null);
    return { token, status: response.status, user: data?.user ?? null };
  });
}

/** 用页面自己的活跃 token 请求 /api/bootstrap，拿当前账号的会话 / 未读数据。 */
async function bootstrapViaPage(page) {
  return page.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    if (!token) return null;
    const response = await fetch("/api/bootstrap", {
      headers: { authorization: `Bearer ${token}` },
    });
    return response.ok ? await response.json() : null;
  });
}

async function conversationNames(page) {
  return page.$$eval(".conversation .conversation-name", (nodes) =>
    nodes
      .map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean),
  );
}

async function domUnreadTotal(page) {
  return page.$$eval(".conversation .unread-badge", (nodes) =>
    nodes.reduce(
      (sum, node) =>
        sum + (Number((node.textContent ?? "").replace(/\s+/g, "").trim()) || 0),
      0,
    ),
  );
}

async function hasHorizontalOverflow(page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
}

/** 手机端点「我」标签页 + 账号与设置；桌面点侧栏底部「账号与设置」。 */
async function openSettings(page) {
  // 设置页已经打开就复用，不重复点侧栏入口（两层弹窗时点不到底层按钮）。
  if (
    await page
      .locator('[data-testid="settings-switch-account"]')
      .isVisible()
      .catch(() => false)
  ) {
    return;
  }
  const meTab = page.locator('[data-tab="me"]');
  if ((await meTab.count()) > 0 && (await meTab.first().isVisible().catch(() => false))) {
    await meTab.first().click();
    await page.waitForTimeout(250);
  }
  const candidates = [
    page.locator(".sidebar-foot .me-button"),
    page.locator(".me-hero"),
    page.locator('button[aria-label="打开账号与设置"]'),
    page.locator(".rail-me"),
    page.locator('button[aria-label="打开设置"]'),
  ];
  for (const locator of candidates) {
    const count = await locator.count();
    for (let index = 0; index < count; index += 1) {
      const item = locator.nth(index);
      if (!(await item.isVisible().catch(() => false))) continue;
      await item.click();
      await page.locator(".modal-card").first().waitFor({ state: "visible", timeout: 8000 });
      await page.waitForTimeout(500);
      await page
        .locator('[data-testid="settings-switch-account"]')
        .waitFor({ state: "visible", timeout: 8000 });
      return;
    }
  }
  throw new Error("找不到「打开设置」入口");
}

/** 打开切换账号弹窗；设置页没开就先开设置页（已开则不重复点侧栏入口）。 */
async function openAccountSwitch(page) {
  const switchModal = page.locator('[data-testid="account-switch-modal"]');
  if (await switchModal.isVisible().catch(() => false)) return;
  const settingsEntry = page.locator('[data-testid="settings-switch-account"]');
  const settingsOpen = await settingsEntry.isVisible().catch(() => false);
  if (!settingsOpen) await openSettings(page);
  await settingsEntry.click();
  await page
    .locator('[data-testid="account-switch-modal"]')
    .waitFor({ state: "visible", timeout: 8000 });
  await page.waitForTimeout(450);
}

async function closeAllModals(page) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const visible = await page
      .locator(".modal-card")
      .evaluateAll(
        (nodes) => nodes.filter((node) => node.getClientRects().length > 0).length,
      )
      .catch(() => 0);
    if (!visible) return;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
}

/** 切换账号弹窗的每一行（按钮 = row，右侧「移除」是兄弟节点）。 */
async function accountRows(page) {
  return page.$$eval(
    '[data-testid="account-switch-modal"] [data-testid="account-row"]',
    (nodes) =>
      nodes.map((node) => {
        const row = node.closest(".account-row") ?? node.parentElement;
        return {
          id: node.getAttribute("data-account-id") ?? "",
          state: node.getAttribute("data-state") ?? "",
          disabled:
            node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true",
          text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
          hasRemove: Boolean(
            row?.querySelector('[data-testid="account-remove"]'),
          ),
        };
      }),
  );
}

async function recentAccounts(page) {
  return page.$$eval('[data-testid="recent-account"]', (nodes) =>
    nodes.map((node) => ({
      id: node.getAttribute("data-account-id") ?? "",
      state: node.getAttribute("data-state") ?? "",
      label: (node.querySelector(".demo-label")?.textContent ?? "").trim(),
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
    })),
  );
}

/** 打开 ⌘K 搜索面板（macOS=Meta，其它=Control；两个都试一遍兜底）。 */
async function openPalette(page) {
  const palette = page.locator('[data-testid="search-palette"]');
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  await page.waitForTimeout(350);
  if (await palette.isVisible().catch(() => false)) return;
  // 兜底：有些环境把 mod 映射成 Control。
  await page.keyboard.press("Control+k");
  await palette.waitFor({ state: "visible", timeout: 5000 });
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;
let failure = null;
const contexts = [];
const stamp = Date.now().toString(36).slice(-6);

/** 上限测试用的 7 个账号（独立库里注册，和演示账号不冲突）。 */
const capAccounts = Array.from({ length: 7 }, (_, index) => ({
  phone: `1391${String(1000000 + index).slice(-7)}`,
  name: `压测账号${index + 1}`,
  password: TEST_PASSWORD,
}));

console.log(`\n多账号切换 E2E · 目标服务 ${base}\n`);

try {
  if (externalServer) {
    if (!(await isServerUp(base))) {
      throw new Error(`ACCOUNT_E2E_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
    }
    console.log(`  使用已运行的验证服务 ${base}`);
  } else {
    buildStatic();
    server = await startOwnServer();
  }

  /* ── 0. 服务 / 构建自检 ──────────────────────────────────────────── */
  const version = await api("/api/version").catch((error) => {
    throw new Error(`服务 ${base} 不可用（${error.message}）`);
  });
  if (!externalServer) {
    const expected = JSON.parse(
      await readFile(path.join(staticDir, "build.json"), "utf8").catch(() => "{}"),
    );
    check(
      Boolean(version.id) && version.id === expected.id,
      `验证服务加载的是独立构建产物（build id=${version.id}）`,
    );
  } else {
    check(Boolean(version.id), `验证服务可达（build id=${version.id}）`);
  }

  browser = await chromium.launch({ headless: true });

  /* ── 用例 1：全新设备打开登录页 ─────────────────────────────────── */
  console.log("\n── 用例 1：全新设备打开登录页（无最近登录）──");
  const freshContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(freshContext);
  const freshPage = await freshContext.newPage();
  trackPage(freshPage, "fresh");
  await freshPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForLoginPage(freshPage);
  check(
    (await freshPage.locator('[data-testid="recent-accounts"]').count()) === 0,
    "全新设备不渲染「最近登录」区块",
  );
  check(
    await freshPage.locator('.auth-card input[name="tel"]').isVisible(),
    "原有手机号输入框可见",
  );
  check(
    await freshPage.locator(".auth-card .auth-submit").isVisible(),
    "原有提交按钮可见",
  );
  check(
    (await freshPage.locator(".demo-block .demo-account").count()) >= 3,
    "原有演示账号卡片可用（≥3 个）",
  );
  await takeShot(freshPage, "fresh-login-no-recent");
  await freshContext.close();

  /* ── 用例 2：林一登录 → 设置 → 切换账号弹窗 ─────────────────────── */
  console.log("\n── 用例 2：林一登录 → 设置 → 切换账号弹窗 ──");
  const mainContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(mainContext);
  const page = await mainContext.newPage();
  trackPage(page, "main");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await loginWithDemoAccount(page, DEMO.lin.name);
  await waitForAccountSaved(page, DEMO.lin.phone);
  await waitForAccountCount(page, 1);
  check(true, "林一登录后本机记住 1 个账号");
  const linAccount = await findStoredAccount(page, DEMO.lin.phone);
  check(Boolean(linAccount?.id), "账号条包含林一的 id / 手机号");
  check(linAccount.token === (await activeToken(page)), "账号条保存的 token = 当前活跃 token");
  const linId = linAccount.id;

  await openSettings(page);
  check(
    await page.locator('[data-testid="settings-switch-account"]').isVisible(),
    "设置页有「切换账号」入口",
  );
  const settingsCardText = normalizeText(await page.locator(".modal-card").first().innerText());
  check(
    /本机已记住\s*1\s*个账号/.test(settingsCardText),
    "设置行副标题显示已记住 1 个账号",
  );
  check(
    settingsCardText.includes("不用重新输密码"),
    "设置行副标题说明切换不用重新输密码",
  );
  await openAccountSwitch(page);
  let rows = await accountRows(page);
  check(rows.length === 1, `切换弹窗只有 1 行（实际 ${rows.length} 行）`);
  check(rows[0].id === linId && rows[0].state === "current", "该行为林一且 data-state=current");
  check(rows[0].disabled, "当前账号行 disabled");
  check(
    (await page.locator('[data-testid="account-current"]').first().innerText())
      .replace(/\s+/g, "")
      .includes("当前"),
    "当前账号行右侧显示「当前」徽标",
  );
  check(!rows[0].hasRemove, "当前账号行不显示「移除」");
  // 副标题在 Modal 的 header 里（不在 data-testid 根节点内），按「包含切换弹窗」取卡片。
  const switchCard = page
    .locator(".modal-card")
    .filter({ has: page.locator('[data-testid="account-switch-modal"]') });
  const switchCardText = normalizeText(await switchCard.innerText());
  check(/最多记住\s*6\s*个/.test(switchCardText), "切换弹窗副标题写明本机最多记住 6 个");
  check(switchCardText.includes("公共电脑"), "切换弹窗有公共电脑安全提示");
  await takeShot(page, "switch-modal-one-current");

  /* ── 用例 3：添加账号 → 登录页 → 一键切回 ───────────────────────── */
  console.log("\n── 用例 3：添加账号 → 登录页 → 一键切回 ──");
  await page.locator('[data-testid="account-add"]').click();
  await waitForLoginPage(page);
  await page
    .locator('[data-testid="recent-accounts"]')
    .waitFor({ state: "visible", timeout: 8000 });
  let recent = await recentAccounts(page);
  check(recent.length === 1 && recent[0].id === linId, "登录页「最近登录」显示 1 个账号（林一）");
  check(recent[0].state === "ready", "林一 data-state=ready");
  check(recent[0].label.includes("一键进入"), "林一右侧标签为「一键进入」");
  check(recent[0].text.includes(DEMO.lin.name), "卡片显示林一昵称");
  const addHintText = normalizeText(
    await page.locator('[data-testid="recent-hint"]').innerText().catch(() => ""),
  );
  check(addHintText.length > 0, `「添加账号」后登录页显示提示条（「${addHintText}」）`);
  check(
    addHintText.includes("保留") || addHintText.includes("切回"),
    "提示条说明当前账号登录状态已保留 / 可切回",
  );
  check((await activeToken(page)) === null, "添加账号时只清掉活跃 token");
  check(
    (await findStoredAccount(page, DEMO.lin.phone))?.token != null,
    "账号条里仍保留林一的登录 token",
  );
  await takeShot(page, "login-recent-ready-after-add");
  await page.locator(`[data-testid="recent-account"][data-account-id="${linId}"]`).click();
  await waitForApp(page);
  await waitForIdentity(page, DEMO.lin.name);
  check(
    (await page.locator(".auth-card").count()) === 0,
    "点林一 ready 卡片直接回到应用（没有密码输入步骤）",
  );
  check((await meViaPage(page)).user?.phone === DEMO.lin.phone, "一键切回后 /api/me = 林一");
  await takeShot(page, "one-click-back-to-lin");

  /* ── 用例 4：再登录苏晚 → 2 行 → 切回林一 ───────────────────────── */
  console.log("\n── 用例 4：再登录苏晚 → 两行 → 切回林一 ──");
  await openAccountSwitch(page);
  rows = await accountRows(page);
  check(rows.length === 1 && rows[0].state === "current", "一键切回后弹窗仍只有林一当前行");
  await page.locator('[data-testid="account-add"]').click();
  await waitForLoginPage(page);
  await loginWithDemoAccount(page, DEMO.suwan.name);
  await waitForAccountSaved(page, DEMO.suwan.phone);
  await waitForAccountCount(page, 2);
  const suwanAccount = await findStoredAccount(page, DEMO.suwan.phone);
  check(Boolean(suwanAccount?.id), "登录苏晚后本机记住 2 个账号");
  check(suwanAccount.token === (await activeToken(page)), "苏晚账号条保存当前活跃 token");

  await openAccountSwitch(page);
  rows = await accountRows(page);
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  check(rows.length === 2, `切换弹窗 2 行（实际 ${rows.length} 行）`);
  check(rowsById.get(suwanAccount.id)?.state === "current", "苏晚为 current");
  check(rowsById.get(linId)?.state === "ready", "林一为 ready（保留登录状态）");
  check(
    !rowsById.get(linId)?.disabled,
    "非当前行（林一）可点击",
  );
  await takeShot(page, "switch-modal-two-accounts");

  const linRow = page.locator(
    `[data-testid="account-switch-modal"] [data-testid="account-row"][data-account-id="${linId}"]`,
  );
  await linRow.click();
  await waitForIdentity(page, DEMO.lin.name);
  await waitForApp(page);
  const swappedMe = await meViaPage(page);
  check(
    swappedMe.user?.id === linId && swappedMe.user?.name === DEMO.lin.name,
    "切回林一后 /api/me = 林一",
  );
  check(
    swappedMe.token === (await findStoredAccount(page, DEMO.lin.phone))?.token,
    "切换后活跃 token 是林一的",
  );
  // 会话 / 未读必须随账号重挂载成林一的数据（不是苏晚的残留）。
  const linBootstrap = await bootstrapViaPage(page);
  const domConversations = await conversationNames(page);
  check(
    Boolean(linBootstrap) && linBootstrap.me?.id === linId,
    "bootstrap 返回的 me 是林一",
  );
  check(
    domConversations.length === linBootstrap.conversations.length,
    `会话列表条数与林一服务端数据一致（DOM ${domConversations.length} / API ${linBootstrap.conversations.length}）`,
  );
  check(
    domConversations.includes(DEMO.suwan.name),
    "林一的会话列表里是苏晚（数据已整体换成林一）",
  );
  const apiUnreadTotal = linBootstrap.conversations.reduce(
    (sum, conversation) => sum + (conversation.unreadCount ?? 0),
    0,
  );
  const domUnread = await domUnreadTotal(page);
  check(
    domUnread === apiUnreadTotal,
    `未读角标属于林一（DOM ${domUnread} / API ${apiUnreadTotal}）`,
  );
  await takeShot(page, "switched-back-to-lin");

  /* ── 用例 5：刷新页面仍停在林一 ─────────────────────────────────── */
  console.log("\n── 用例 5：刷新页面仍停在林一 ──");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(page);
  await waitForIdentity(page, DEMO.lin.name);
  check(
    (await activeToken(page)) === (await findStoredAccount(page, DEMO.lin.phone))?.token,
    "刷新后活跃 token 仍是林一的（token 持久化）",
  );
  await openAccountSwitch(page);
  rows = await accountRows(page);
  check(rows.length === 2, "刷新后弹窗仍 2 行");
  check(
    rows.find((row) => row.id === linId)?.state === "current",
    "刷新后当前账号仍是林一",
  );
  await takeShot(page, "after-reload-still-lin");
  await closeAllModals(page);

  /* ── 用例 6：退出登录 → 两种卡片 ────────────────────────────────── */
  console.log("\n── 用例 6：退出登录 → 最近登录出现两种卡片 ──");
  await openSettings(page);
  await page.locator('[data-testid="settings-logout"]').click();
  await waitForLoginPage(page);
  await page
    .locator('[data-testid="recent-accounts"]')
    .waitFor({ state: "visible", timeout: 8000 });
  recent = await recentAccounts(page);
  check(recent.length === 2, `退出登录后最近登录仍保留 2 个账号（实际 ${recent.length}）`);
  check(
    recent.find((item) => item.id === linId)?.state === "needs-login",
    "当前退出的林一标记 needs-login（需密码）",
  );
  check(
    recent.find((item) => item.id === linId)?.label.includes("需密码"),
    "林一行右侧标签为「需密码」",
  );
  check(
    recent.find((item) => item.id === suwanAccount.id)?.state === "ready",
    "苏晚仍是 ready（一键进入）",
  );
  check(
    (await findStoredAccount(page, DEMO.lin.phone))?.token === null,
    "退出登录只清当前账号的 token，资料仍保留",
  );
  await takeShot(page, "logout-login-recent-mixed");

  /* ── 用例 9：点 needs-login 账号 → 预填 + 聚焦 ──────────────────── */
  console.log("\n── 用例 9：点「需密码」账号 → 手机号预填 + 密码框聚焦 ──");
  await page.locator(`[data-testid="recent-account"][data-account-id="${linId}"]`).click();
  await page.waitForTimeout(300);
  check(
    (await page.locator('.auth-card input[name="tel"]').inputValue()) === DEMO.lin.phone,
    "手机号预填为该账号（13800000001）",
  );
  await waitForPasswordFocus(page);
  check(true, "密码框自动获得焦点");
  check(
    await page.locator('[data-testid="recent-accounts"]').isVisible(),
    "仍停在登录页，不进入应用",
  );
  const needsHintText = normalizeText(
    await page.locator('[data-testid="recent-hint"]').innerText().catch(() => ""),
  );
  check(
    needsHintText.includes("密码"),
    `显示需密码提示（「${needsHintText}」）`,
  );
  await takeShot(page, "needs-login-prefill-focus");

  /* ── 用例 6b：点 ready 卡片直接进入 ─────────────────────────────── */
  console.log("\n── 用例 6b：点苏晚 ready 卡片直接进入 ──");
  await page
    .locator(`[data-testid="recent-account"][data-account-id="${suwanAccount.id}"]`)
    .click();
  await waitForApp(page);
  await waitForIdentity(page, DEMO.suwan.name);
  check(
    (await meViaPage(page)).user?.id === suwanAccount.id,
    "点苏晚 ready 卡片直接进入，/api/me = 苏晚",
  );
  await takeShot(page, "ready-card-direct-enter");

  /* ── 用例 7：token 过期模拟 ─────────────────────────────────────── */
  console.log("\n── 用例 7：token 过期模拟 ──");
  await rewriteStoredAccountToken(page, linId, `expired-token-${stamp}`);
  check(
    (await findStoredAccount(page, DEMO.lin.phone))?.token === `expired-token-${stamp}`,
    "已把林一在本机保存的 token 改成坏值",
  );
  await openSettings(page);
  await page.locator('[data-testid="settings-logout"]').click();
  await waitForLoginPage(page);
  await page
    .locator('[data-testid="recent-accounts"]')
    .waitFor({ state: "visible", timeout: 8000 });
  check(
    (await recentAccounts(page)).find((item) => item.id === linId)?.state === "ready",
    "坏 token 的账号本机仍有 token，初始显示 ready",
  );
  await page.locator(`[data-testid="recent-account"][data-account-id="${linId}"]`).click();
  await page.waitForFunction(
    (id) => {
      const node = document.querySelector(
        `[data-testid="recent-account"][data-account-id="${id}"]`,
      );
      return node?.getAttribute("data-state") === "needs-login";
    },
    linId,
    { timeout: 10000 },
  );
  check(
    await page.locator(".auth-card").isVisible(),
    "坏 token 卡片点击后不进入应用，仍停在登录页",
  );
  check(
    (await findStoredAccount(page, DEMO.lin.phone))?.token === null,
    "判定过期后该账号的 token 已从本机清掉（需密码）",
  );
  check(
    (await page.locator('.auth-card input[name="tel"]').inputValue()) === DEMO.lin.phone,
    "过期后手机号已预填",
  );
  await waitForPasswordFocus(page);
  check(true, "过期后密码框获得焦点");
  const expiredHintText = normalizeText(
    await page.locator('[data-testid="recent-hint"]').innerText().catch(() => ""),
  );
  check(
    expiredHintText.includes("过期"),
    `显示登录状态过期提示（「${expiredHintText}」）`,
  );
  await takeShot(page, "expired-token-needs-login");

  /* ── 用例 8：移除账号（window.confirm）──────────────────────────── */
  console.log("\n── 用例 8：移除账号（二次确认）──");
  await loginWithDemoAccount(page, DEMO.lin.name);
  await waitForAccountSaved(page, DEMO.lin.phone);
  await openAccountSwitch(page);
  rows = await accountRows(page);
  check(rows.length === 2, "移除前弹窗 2 行");
  check(
    rows.find((row) => row.id === suwanAccount.id)?.state === "needs-login",
    "苏晚标「需密码」",
  );
  check(
    (await page
      .locator('[data-testid="account-row"][data-state="current"] [data-testid="account-remove"]')
      .count()) === 0,
    "当前账号行没有移除按钮",
  );
  const removeButton = page.locator(
    `[data-testid="account-switch-modal"] .account-row:has(` +
      `[data-testid="account-row"][data-account-id="${suwanAccount.id}"]) ` +
      `[data-testid="account-remove"]`,
  );
  await removeButton.waitFor({ state: "visible", timeout: 5000 });
  let confirmMessage = "";
  page.once("dialog", (dialog) => {
    confirmMessage = dialog.message();
    void dialog.accept();
  });
  await removeButton.click();
  await page.waitForFunction(
    (id) => {
      const node = document.querySelector(
        `[data-testid="account-switch-modal"] [data-testid="account-row"][data-account-id="${id}"]`,
      );
      return !node;
    },
    suwanAccount.id,
    { timeout: 8000 },
  );
  check(
    confirmMessage.includes(DEMO.suwan.name) && confirmMessage.includes("不会注销"),
    `移除前弹出 window.confirm 且文案说明不注销服务端账号（「${confirmMessage}」）`,
  );
  rows = await accountRows(page);
  check(rows.length === 1 && rows[0].id === linId, "苏晚行从弹窗消失，只剩林一");
  const storedAfterRemove = await storedAccounts(page);
  check(
    storedAfterRemove.accounts.length === 1 && storedAfterRemove.accounts[0].id === linId,
    "localStorage 的 paopao_accounts 里只剩林一",
  );
  await takeShot(page, "removed-suwan-account");
  await closeAllModals(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(page);
  await openAccountSwitch(page);
  rows = await accountRows(page);
  check(rows.length === 1 && rows[0].id === linId, "刷新后移除仍生效（弹窗只剩 1 行）");
  check(
    (await storedAccounts(page)).accounts.length === 1,
    "刷新后本机账号列表仍只有 1 个",
  );
  await takeShot(page, "removal-persist-after-reload");
  await closeAllModals(page);
  await mainContext.close();

  /* ── 用例 10：上限 6 个账号 ─────────────────────────────────────── */
  console.log("\n── 用例 10：登录 7 个账号，本机最多记 6 个 ──");
  for (const account of capAccounts) {
    await registerViaApi({ phone: account.phone, name: account.name, password: account.password });
  }
  check(true, "用 API 注册 7 个测试账号");
  const capContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(capContext);
  const capPage = await capContext.newPage();
  trackPage(capPage, "cap");
  await capPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForLoginPage(capPage);
  await loginWithPassword(capPage, capAccounts[0].phone, capAccounts[0].password);
  await waitForAccountSaved(capPage, capAccounts[0].phone);
  for (let index = 1; index < capAccounts.length; index += 1) {
    const account = capAccounts[index];
    await openAccountSwitch(capPage);
    await capPage.locator('[data-testid="account-add"]').click();
    await waitForLoginPage(capPage);
    await loginWithPassword(capPage, account.phone, account.password);
    await waitForAccountSaved(capPage, account.phone);
  }
  const capStored = await storedAccounts(capPage);
  check(
    capStored.accounts.length === 6,
    `依次登录 7 个账号后本机只保留 6 个（实际 ${capStored.accounts.length}）`,
  );
  const capMe = await meViaPage(capPage);
  check(
    capMe.user?.phone === capAccounts[6].phone,
    "当前账号是最后登录的第 7 个账号",
  );
  check(
    !capStored.accounts.some((account) => account.phone === capAccounts[0].phone),
    "最久未用的第 1 个账号被替换掉",
  );
  check(
    capStored.accounts.some((account) => account.phone === capAccounts[6].phone),
    "第 7 个账号在列表里（当前账号一定在）",
  );
  check(
    capStored.accounts.filter((account) => account.token).length >= 1,
    "被替换账号之外的账号仍保留登录状态",
  );
  await openAccountSwitch(capPage);
  rows = await accountRows(capPage);
  check(rows.length === 6, `切换弹窗显示 6 行（实际 ${rows.length}）`);
  check(
    rows.filter((row) => row.state === "current").length === 1,
    "6 行里恰好 1 行是当前账号",
  );
  await takeShot(capPage, "cap-six-accounts");
  await closeAllModals(capPage);
  await capContext.close();

  /* ── 用例 11：注销账号 ─────────────────────────────────────────── */
  console.log("\n── 用例 11：注销账号后最近登录里不再出现 ──");
  const deleteAccountInfo = {
    phone: "13920000001",
    name: "注销测试号",
    password: TEST_PASSWORD,
  };
  await registerViaApi(deleteAccountInfo);
  const deleteContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(deleteContext);
  const deletePage = await deleteContext.newPage();
  trackPage(deletePage, "delete");
  await deletePage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForLoginPage(deletePage);
  await loginWithPassword(
    deletePage,
    deleteAccountInfo.phone,
    deleteAccountInfo.password,
  );
  await waitForAccountSaved(deletePage, deleteAccountInfo.phone);
  const deleteAccountSaved = await findStoredAccount(deletePage, deleteAccountInfo.phone);
  check(Boolean(deleteAccountSaved?.id), "注销测试账号已登录并记在本机");
  await openSettings(deletePage);
  const settingsCard = deletePage.locator(".modal-card").first();
  await settingsCard
    .getByRole("button", { name: "注销账号" })
    .click();
  await settingsCard
    .locator(".confirm-box")
    .getByRole("button", { name: /确认注销/ })
    .click();
  await waitForLoginPage(deletePage);
  const storedAfterDelete = await storedAccounts(deletePage);
  check(
    !storedAfterDelete.accounts.some(
      (account) => account.id === deleteAccountSaved.id,
    ),
    "注销后本机最近登录列表里不再有该账号",
  );
  check(
    (await deletePage.locator('[data-testid="recent-account"]').count()) === 0,
    "注销唯一账号后登录页不再渲染「最近登录」行",
  );
  check((await activeToken(deletePage)) === null, "注销后活跃 token 已清空");
  await takeShot(deletePage, "deleted-account-gone");
  await deleteContext.close();

  /* ── 用例 12：同浏览器双标签 storage 同步 ───────────────────────── */
  console.log("\n── 用例 12：同浏览器双标签切换同步 ──");
  const tabContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  contexts.push(tabContext);
  const tabA = await tabContext.newPage();
  trackPage(tabA, "tab-a");
  await tabA.goto(base, { waitUntil: "domcontentloaded" });
  await loginWithDemoAccount(tabA, DEMO.lin.name);
  await waitForAccountSaved(tabA, DEMO.lin.phone);
  await openAccountSwitch(tabA);
  await tabA.locator('[data-testid="account-add"]').click();
  await waitForLoginPage(tabA);
  await loginWithDemoAccount(tabA, DEMO.suwan.name);
  await waitForAccountSaved(tabA, DEMO.suwan.phone);
  await waitForAccountCount(tabA, 2);
  const tabLin = await findStoredAccount(tabA, DEMO.lin.phone);
  check(Boolean(tabLin?.id), "标签 A 已保存林一 + 苏晚两个账号");

  const tabB = await tabContext.newPage();
  trackPage(tabB, "tab-b");
  await tabB.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(tabB);
  await waitForIdentity(tabB, DEMO.suwan.name);
  check(
    (await meViaPage(tabB)).user?.id === (await findStoredAccount(tabB, DEMO.suwan.phone))?.id,
    "标签 B 打开时同账号（苏晚）",
  );

  await openAccountSwitch(tabA);
  await tabA
    .locator(
      `[data-testid="account-switch-modal"] [data-testid="account-row"][data-account-id="${tabLin.id}"]`,
    )
    .click();
  await waitForIdentity(tabA, DEMO.lin.name);
  await waitForApp(tabA);
  await waitForIdentity(tabB, DEMO.lin.name, 20000);
  const tokenA = await activeToken(tabA);
  const tokenB = await activeToken(tabB);
  check(Boolean(tokenA) && tokenA === tokenB, "标签 A 切换后两个标签的活跃 token 一致");
  const meA = await meViaPage(tabA);
  const meB = await meViaPage(tabB);
  check(
    meA.user?.id === tabLin.id && meB.user?.id === tabLin.id,
    "两个标签 /api/me 都是林一（不出现串号）",
  );
  await takeShot(tabA, "tab-sync-a-lin");
  await takeShot(tabB, "tab-sync-b-followed");
  await tabContext.close();

  /* ── 用例 13：手机 390×844 ──────────────────────────────────────── */
  console.log("\n── 用例 13：手机 390×844 ──");
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  contexts.push(mobileContext);
  const mobile = await mobileContext.newPage();
  trackPage(mobile, "mobile");
  await mobile.goto(base, { waitUntil: "domcontentloaded" });
  await waitForLoginPage(mobile);
  check(!(await hasHorizontalOverflow(mobile)), "手机登录页无横向溢出");
  await loginWithDemoAccount(mobile, DEMO.lin.name);
  await waitForAccountSaved(mobile, DEMO.lin.phone);
  const meTab = mobile.locator('[data-tab="me"]');
  check(await meTab.isVisible(), "手机底部标签栏「我」可见");
  await openAccountSwitch(mobile);
  check(
    await mobile.locator('[data-testid="account-switch-modal"]').isVisible(),
    "手机上切换账号弹窗可见",
  );
  check(!(await hasHorizontalOverflow(mobile)), "手机切换弹窗无横向溢出");
  const modalBox = await mobile
    .locator('[data-testid="account-switch-modal"]')
    .boundingBox();
  check(
    Boolean(modalBox) && modalBox.x >= 0 && modalBox.x + modalBox.width <= 391,
    "切换弹窗完整落在 390 宽视口内",
  );
  await takeShot(mobile, "mobile-switch-modal");
  await mobile.locator('[data-testid="account-add"]').click();
  await waitForLoginPage(mobile);
  await mobile
    .locator('[data-testid="recent-accounts"]')
    .waitFor({ state: "visible", timeout: 8000 });
  const mobileBlockBox = await mobile
    .locator('[data-testid="recent-accounts"]')
    .boundingBox();
  check(
    Boolean(mobileBlockBox) &&
      mobileBlockBox.x >= 0 &&
      mobileBlockBox.x + mobileBlockBox.width <= 391,
    "手机登录页「最近登录」区块在 390 宽视口内可见",
  );
  check(!(await hasHorizontalOverflow(mobile)), "手机登录页（含最近登录）无横向溢出");
  const mobileLin = await findStoredAccount(mobile, DEMO.lin.phone);
  check((await recentAccounts(mobile))[0]?.state === "ready", "手机上林一卡片为 ready");
  await takeShot(mobile, "mobile-recent-ready");
  await mobile
    .locator(`[data-testid="recent-account"][data-account-id="${mobileLin.id}"]`)
    .click();
  await waitForApp(mobile);
  await waitForIdentity(mobile, DEMO.lin.name);
  check(true, "手机上一键进入可用（点卡片直接回到林一）");
  await mobileContext.close();

  /* ── 用例 14：⌘K 搜索「切换账号」───────────────────────────────── */
  console.log("\n── 用例 14：⌘K 搜索「切换账号」──");
  const paletteContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(paletteContext);
  const palettePage = await paletteContext.newPage();
  trackPage(palettePage, "palette");
  await palettePage.goto(base, { waitUntil: "domcontentloaded" });
  await loginWithDemoAccount(palettePage, DEMO.lin.name);
  await waitForAccountSaved(palettePage, DEMO.lin.phone);
  await openPalette(palettePage);
  check(
    await palettePage.locator('[data-testid="search-palette"]').isVisible(),
    "⌘K 打开搜索面板",
  );
  await palettePage.locator('[data-testid="palette-input"]').fill("切换账号");
  const switchItem = palettePage
    .locator('[data-testid="palette-item"]')
    .filter({ hasText: "切换账号" })
    .first();
  await switchItem.waitFor({ state: "visible", timeout: 8000 });
  check(
    normalizeText(await switchItem.innerText()).includes("切换账号"),
    "搜索「切换账号」命中功能入口",
  );
  await switchItem.click();
  await palettePage
    .locator('[data-testid="account-switch-modal"]')
    .waitFor({ state: "visible", timeout: 8000 });
  check(true, "点搜索功能项打开切换账号弹窗");
  await palettePage.waitForTimeout(450);
  const paletteRows = await accountRows(palettePage);
  check(
    paletteRows.length === 1 && paletteRows[0].state === "current",
    "从 ⌘K 打开的切换弹窗同样只有当前账号 1 行",
  );
  await takeShot(palettePage, "palette-open-switch-modal");
  await paletteContext.close();

  /* ── 全程零 pageerror / console error ──────────────────────────── */
  console.log("\n── 零报错 ──");
  check(
    errors.length === 0,
    `全程 0 条 pageerror / console error（忽略 favicon，实际 ${errors.length} 条）` +
      (errors.length ? `：\n${errors.slice(0, 10).join("\n")}` : ""),
  );
} catch (error) {
  failure = error;
  console.error(`\n✘ 验证失败：${error.message}`);
} finally {
  for (const context of contexts) {
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  await stopOwnServer(server);
  console.log(
    `\n${failure ? "✘ 未通过" : "✔ 全部通过"}：${checks.length} 项检查，` +
      `截图 ${shots.length} 张，页面错误 ${errors.length} 条`,
  );
  if (shots.length > 0) console.log(`截图：\n  ${shots.join("\n  ")}`);
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  }
  if (errors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n${errors.join("\n")}`);
  }
  if (failure) process.exitCode = 1;
}
