/**
 * 「单向拉黑（微信式）」端到端回归（契约：BLOCK_SPEC.md；task-6 验收清单，原 task-4）。
 *
 * 契约一句话：A 拉黑 B 后，A 仍可发消息（B 能收到）；B 不能发消息（HTTP 直连 403
 * 「对方已将你拉黑，消息无法发送」），但客户端输入框不锁定——B 可以输入、点发送，
 * 消息在本地变成一条失败气泡（红色叉号 +「你已被对方拉黑，你不能再发信息。」），不会真正发出。
 * 双方会话都保留在列表、都能读历史；A 聊天页显示「你已将对方拉黑」横幅 +「解除拉黑」，
 * B 聊天页显示「你已被对方拉黑，你不能再发信息」横幅；解除拉黑后双向恢复。
 *
 * 覆盖（14 段检查）：
 *  0. 独立服务生命周期：构建到 .cache/block-e2e-dist → 独立端口 18981 + 全新 .data/block-e2e.db → SIGTERM；
 *  1. 桌面 1440×960（林一）：会话菜单「加入黑名单」→ window.confirm 文案含「你仍然可以给对方发消息」
 *     「对方无法给你发消息」→ 拉黑后会话仍在列表、聊天页保持打开；
 *  2. 拉黑后 A 视角：blocked-by-me-banner 文案 +「解除拉黑」按钮；发送一条唯一文本成功（无失败态）；
 * 3. API 级（Node fetch）：双方 bootstrap 会话都在、A blockedByMe=true / B blockedByPeer=true；
 *     B GET messages 200 且能看到 A 刚发的消息；B 发消息 403 文案精确；A 按手机号发起会话 200、
 *     B 按手机号发起会话 403「对方已将你拉黑，无法发起聊天」；
 *  4. 桌面第二 context（陈默）：会话列表可见；blocked-by-peer-banner 新文案；输入框可输入、placeholder
 *     恢复普通文案；发送唯一文本 → 本地失败气泡（message-blocked-error 红叉 + 文案、只有删除没有重试）、
 *     未投递（A 的 GET messages / A 页面都收不到）；点删除后消失、输入框可继续输入；刷新后失败消息消失、横幅仍在；
 *  5. 解除拉黑：A 点横幅「解除拉黑」→ A 横幅消失、toast 精确；B 页面 ≤2s 内横幅消失、
 *     不再出现本地失败提示（验证 DELETE /api/blocks/:id 双方 conversation:updated 实时广播）；
 *  6. 解除后 B 通过 UI 发消息成功、A 实时收到（验证双向恢复）；
 *  7. 设置黑名单：A 重新拉黑（B 页面 ≤2s 出现被拉黑横幅，验证 POST /api/blocks 双方广播）→
 *     设置 → 隐私与安全 → 黑名单：行文案「已拉黑 1 人 · 你仍可给对方发消息，对方无法给你发消息」、
 *     管理列表有「解除」→ 解除 toast「已解除对 陈默 的拉黑」、行恢复「没有拉黑任何人」；
 *  8. 手机 390×844（陈默被拉黑中）：横幅不溢出、输入框可输入、发送后红叉提示可见、无横向滚动，
 *     截图 shots/block-mobile.png；
 *  9. 全程 0 pageerror / console error（白名单：favicon 404、WebSocket 断开/重连这类既有噪声）；
 * 10. 截图：shots/block-desktop-a-banner.png、block-desktop-b-failed.png、block-unblocked.png、block-mobile.png；
 * 11. 末页 PASS/FAIL 汇总；失败 exit 1（运行日志写 .cache/block-e2e-logs/）。
 *
 * 为什么自带服务生命周期：拉黑要写 blocks 表、跑真实 WS 广播，绝不能碰用户正在使用的 8787/8788
 * 与 .data/paopao.db。脚本默认自己 spawn 独立服务（端口 18981 + 全新 SQLite 库 + 独立静态产物），
 * 跑完 SIGTERM 关掉；对已有独立验证服务跑时设 BLOCK_E2E_EXTERNAL_SERVER=1。
 *
 * Usage：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-block.mjs
 *
 * 可选环境变量：
 *   BLOCK_E2E_PORT=18981                     独立服务端口
 *   BLOCK_E2E_DB_PATH=...                    独立 SQLite 路径（默认 .data/block-e2e.db）
 *   BLOCK_E2E_STATIC_DIR=...                 独立静态产物（默认 .cache/block-e2e-dist）
 *   BLOCK_E2E_EXTERNAL_SERVER=1              不 spawn，直接连 BLOCK_E2E_BASE_URL / BASE_URL
 *   BLOCK_E2E_REBUILD=1                      强制重新构建静态产物
 *   BLOCK_E2E_SKIP_BUILD=1                   不构建，直接用已有 BLOCK_E2E_STATIC_DIR
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.BLOCK_E2E_PORT ?? 18981);
const externalServer = process.env.BLOCK_E2E_EXTERNAL_SERVER === "1";
const base = (
  process.env.BLOCK_E2E_BASE_URL ??
  process.env.BASE_URL ??
  `http://127.0.0.1:${PORT}`
).replace(/\/$/, "");
const shotsDir = "shots";
const demoCode = "123456";
const staticDir = path.resolve(
  process.env.BLOCK_E2E_STATIC_DIR ?? ".cache/block-e2e-dist",
);
const dbPath = path.resolve(
  process.env.BLOCK_E2E_DB_PATH ?? ".data/block-e2e.db",
);
const logDir = path.resolve(".cache/block-e2e-logs");
const serverLogPath = path.join(logDir, "server.log");
const summaryLogPath = path.join(logDir, "run-summary.log");
const rebuild = process.env.BLOCK_E2E_REBUILD === "1";
const skipBuild = process.env.BLOCK_E2E_SKIP_BUILD === "1";

/** 演示账号：林一 / 陈默（种子数据固定，见 server/src/db.ts 的 seedIfEmpty）。 */
const DEMO = {
  lin: { id: "u_lin", phone: "13800000001", name: "林一" },
  chen: { id: "u_chen", phone: "13800000003", name: "陈默" },
};
/** 拉黑确认框文案（App.tsx 里 window.confirm 的固定文案，契约断言用）。 */
const CONFIRM_COPY = {
  stillSend: "你仍然可以给对方发消息，对方能收到",
  peerCannot: "对方无法给你发消息",
  relationship: "如果你们绑定了关系，会自动解除",
};
/** 服务端错误文案（BLOCK_SPEC.md §4.4）。 */
const SERVER_COPY = {
  send: "对方已将你拉黑，消息无法发送",
  startChat: "对方已将你拉黑，无法发起聊天",
  call: "对方已将你拉黑，无法发起通话",
};
const BANNER_A_TEXT = "你已将对方拉黑：你仍可以发送消息，对方无法回复你";
const BANNER_B_TEXT = "你已被对方拉黑，你不能再发信息";
const TOAST_BLOCK = "已加入黑名单：你仍可以给对方发消息，对方无法回复";
const TOAST_UNBLOCK = (name) => `已解除对 ${name} 的拉黑`;
/** 被拉黑方发送尝试的本地失败提示：气泡内文案带句号，横幅 / toast 不带句号。 */
const BLOCKED_SEND_ERROR_TEXT = "你已被对方拉黑，你不能再发信息。";

await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const shots = [];
const errors = [];
const warnings = [];

/** 当前阶段：失败时打印出来，方便快速定位是哪一段验收断的。 */
let phase = "启动";

function check(condition, name) {
  if (!condition) throw new Error(name);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 轮询等待任意异步条件，超时给出可读的原因。 */
async function waitUntil(predicate, timeout, message) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (await predicate()) return;
    await sleep(100);
  }
  throw new Error(`${message}（${timeout}ms 内未满足）`);
}

function oneLine(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 过滤浏览器自身的无害噪声：缺 favicon 的 404 + WebSocket 断开 / 重连的浏览器告警
 *（本地验证服务重启时这是预期噪声；参考 scripts/test-search.mjs / test-clear-history.mjs）。
 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  return /websocket/i.test(text) || /websocket/i.test(url);
}

/**
 * 每个页面的测试钩子：pageerror / console error 收集、拉黑/解除请求记录、window.confirm 统一接管。
 * 拉黑确认框是浏览器原生 confirm，必须由我们处理，否则 click 会一直卡住。
 */
const pageStates = new WeakMap();

function pageStateOf(page) {
  const state = pageStates.get(page);
  if (!state) throw new Error("页面没有注册 trackPage()，无法操作确认框");
  return state;
}

function trackPage(page, label) {
  const state = {
    label,
    dialogs: [],
    blockRequests: [],
    acceptNextDialog: false,
  };
  pageStates.set(page, state);

  page.on("pageerror", (error) => {
    errors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
  page.on("request", (request) => {
    try {
      const pathname = new URL(request.url()).pathname;
      if (request.method() === "POST" && pathname === "/api/blocks") {
        state.blockRequests.push({ method: "POST", pathname, action: "block" });
      } else if (
        request.method() === "DELETE" &&
        /^\/api\/blocks\/[^/]+$/.test(pathname)
      ) {
        state.blockRequests.push({ method: "DELETE", pathname, action: "unblock" });
      }
    } catch {
      // 非法 URL 不可能是拉黑请求。
    }
  });
  page.on("dialog", (dialog) => {
    const accepted = state.acceptNextDialog;
    state.acceptNextDialog = false;
    state.dialogs.push({
      type: dialog.type(),
      message: dialog.message(),
      accepted,
    });
    return (accepted ? dialog.accept() : dialog.dismiss()).catch(() => undefined);
  });
  return state;
}

async function screenshot(page, file) {
  const shotPath = `${shotsDir}/${file}`;
  // 等 WS 刷新 / 横幅过渡落定再截图，避免拍到中间帧。
  await page.waitForTimeout(650);
  await page.screenshot({ path: shotPath, fullPage: false });
  shots.push(shotPath);
  console.log(`  📸 ${shotPath}`);
}

/* ══════════════════════════ 安全红线 ══════════════════════════ */

/** 绝不碰用户正在用的演示环境：8787 / 8788 端口、.data/paopao.db。 */
function assertSafeTarget() {
  if (PORT === 8787 || PORT === 8788 || /:(8787|8788)(?:\/|$)/.test(base)) {
    throw new Error(
      `拒绝在 8787/8788 线上/开发服务上运行 E2E（当前 base=${base}，请用独立端口 18981）`,
    );
  }
  if (dbPath === path.resolve(".data/paopao.db")) {
    throw new Error("拒绝使用 .data/paopao.db（请用独立的 .data/block-e2e.db）");
  }
  if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/.test(base)) {
    warn(`E2E 目标不是本机回环地址：${base}（确认这是独立验证服务）`);
  }
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

function buildStatic() {
  if (externalServer || skipBuild) return;
  const entry = path.join(staticDir, "index.html");
  if (!rebuild && existsSync(entry)) {
    console.log(
      `  使用已有静态构建 ${path.relative(process.cwd(), staticDir)}` +
        "（改过源码请 BLOCK_E2E_REBUILD=1 或先跑 BUILD_OUT=… node scripts/build.mjs）",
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

/** 上一轮验证残留的服务先结束掉（只针对本脚本自己的端口，绝不碰 8787/8788）。 */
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

/* ══════════════════════════ HTTP 预置数据 / 断言 ══════════════════════════ */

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
      `API ${options.method ?? "GET"} ${pathname} 返回 ${result.status}: ` +
        JSON.stringify(result.data),
    );
  }
  return result.data;
}

async function login(phone, code = demoCode) {
  const data = await api("/api/auth/login", {
    method: "POST",
    body: { phone, code },
  });
  if (!data?.token || !data?.user) {
    throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  }
  return data;
}

function bootstrap(token) {
  return api("/api/bootstrap", { token });
}

function sendText(token, conversationId, content, clientMsgId) {
  return api(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: "POST",
    token,
    body: { content, clientMsgId },
  });
}

function blockUserApi(token, userId) {
  return api("/api/blocks", { method: "POST", token, body: { userId } });
}

function unblockUserApi(token, userId) {
  return api(`/api/blocks/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    token,
  });
}

function createConversationApi(token, phone) {
  return api("/api/conversations", { method: "POST", token, body: { phone } });
}

/** 取某个会话的消息（只取首屏，够断言「能看到某条消息」）。 */
function getMessages(token, conversationId, { limit = 100 } = {}) {
  return api(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=${limit}`,
    { token },
  );
}

function mustFindConversation(boot, predicate, label) {
  const found = boot.conversations.find(predicate);
  if (!found) throw new Error(`bootstrap 里找不到${label}`);
  return found;
}

function conversationById(boot, conversationId, label = "会话") {
  return boot.conversations.find((conversation) => conversation.id === conversationId) ??
    (() => {
      throw new Error(`bootstrap 里找不到${label}（${conversationId}）`);
    })();
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

/** 用登录 token 直接注入 localStorage 打开应用（和其它 E2E 脚本一致）。 */
function newLoggedInPage(context, token, label) {
  return context.addInitScript((value) => {
    localStorage.setItem("paopao_token", value);
  }, token).then(async () => {
    const page = await context.newPage();
    trackPage(page, label);
    return page;
  });
}

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.waitForTimeout(700);
}

/** 按会话名找侧栏行：只匹配 `.conversation-name`，避免预览里出现同一个名字时误命中。 */
function rowByName(page, name) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
}

async function chatHeadName(page) {
  return page.evaluate(() => {
    const node = document.querySelector(".chat-head .chat-name");
    if (!node) return "";
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(
        ".group-chip, .couple-chip, .pin-chip, .mute-chip, .priority-chip, .chat-name-chip",
      )
      .forEach((element) => element.remove());
    return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
  });
}

async function waitForChatHead(page, name, timeout = 10000) {
  await page.waitForFunction(
    (expected) => {
      const node = document.querySelector(".chat-head .chat-name");
      return Boolean(node && (node.textContent ?? "").includes(expected));
    },
    name,
    { timeout },
  );
}

async function openConversation(page, name, { mobile = false } = {}) {
  const row = rowByName(page, name);
  await row.waitFor({ state: "visible", timeout: 10000 });
  if (mobile) await row.tap();
  else await row.click();
  await waitForChatHead(page, name);
}

async function toastText(page) {
  const toast = page.locator(".toast").first();
  await toast.waitFor({ state: "visible", timeout: 8000 });
  return oneLine(await toast.innerText());
}

/** 等 toast 文本精确等于 expected（避免上一轮 toast 还没消失时读到旧文案）。 */
async function waitForToast(page, expected, timeout = 8000) {
  await page.waitForFunction(
    (text) => {
      const node = document.querySelector(".toast");
      if (!node || !node.textContent) return false;
      const actual = node.textContent.replace(/\s+/g, " ").trim();
      return actual === text;
    },
    expected,
    { timeout },
  );
  return expected;
}

async function noHorizontalOverflow(page) {
  return page.evaluate(() => {
    const documentElement = document.documentElement;
    return documentElement.scrollWidth <= documentElement.clientWidth + 1;
  });
}

/* ── 聊天页「⋯」菜单 / 拉黑确认 / 消息发送 ───────────────────────────── */

async function openChatMenu(page) {
  const more = page.locator('.chat-actions button[aria-label="更多"]').first();
  await more.waitFor({ state: "visible", timeout: 8000 });
  await more.click({ timeout: 8000 });
  const item = page.locator('[data-testid="menu-block"]').first();
  await item.waitFor({ state: "visible", timeout: 6000 });
  return item;
}

/** 打开菜单读「加入黑名单 / 解除黑名单」文案后关掉菜单。 */
async function readBlockMenuLabel(page) {
  const item = await openChatMenu(page);
  const label = oneLine(await item.innerText());
  await page.keyboard.press("Escape");
  await sleep(250);
  return label;
}

function isBlockResponse(response) {
  if (response.request().method() !== "POST") return false;
  try {
    return new URL(response.url()).pathname === "/api/blocks";
  } catch {
    return false;
  }
}

function isUnblockResponse(response) {
  if (response.request().method() !== "DELETE") return false;
  try {
    return /^\/api\/blocks\/[^/]+$/.test(new URL(response.url()).pathname);
  } catch {
    return false;
  }
}

/**
 * 打开聊天菜单 → 点「加入黑名单」→ 接住 window.confirm（accept）。
 * 返回：确认框文案、POST /api/blocks 响应状态。
 */
async function blockViaChatMenu(page) {
  const state = pageStateOf(page);
  const item = await openChatMenu(page);
  const dialogBefore = state.dialogs.length;
  const responsePromise = page.waitForResponse(isBlockResponse, { timeout: 12000 });
  state.acceptNextDialog = true;
  await item.click({ timeout: 8000 });
  await waitUntil(
    () => state.dialogs.length > dialogBefore,
    6000,
    "点击「加入黑名单」后没有弹出确认框",
  );
  const response = await responsePromise;
  return {
    dialog: state.dialogs[dialogBefore],
    status: response.status(),
  };
}

/** 点横幅里的「解除拉黑」，等 DELETE /api/blocks/:id 200。 */
async function unblockViaBanner(page) {
  const responsePromise = page.waitForResponse(isUnblockResponse, { timeout: 12000 });
  await page.locator('[data-testid="chat-unblock"]').first().click({ timeout: 8000 });
  const response = await responsePromise;
  return response.status();
}

function messageRow(page, text) {
  return page
    .locator(".message-scroll .message-row[data-message-id]")
    .filter({ hasText: text })
    .last();
}

async function waitForMessage(page, text, timeout = 12000) {
  await messageRow(page, text).waitFor({ state: "visible", timeout });
}

/** 通过 UI 发一条消息：填输入框 → Enter → 等气泡出现且不是失败态。 */
async function sendViaUi(page, text) {
  const textarea = page.locator(".composer textarea").first();
  await textarea.waitFor({ state: "visible", timeout: 8000 });
  await textarea.fill(text);
  await sleep(150);
  await textarea.press("Enter");
  await waitForMessage(page, text);
  await page.waitForFunction(
    (expected) => {
      const rows = Array.from(
        document.querySelectorAll(".message-scroll .message-row[data-message-id]"),
      );
      const row = rows.filter((item) => (item.textContent ?? "").includes(expected)).pop();
      if (!row) return false;
      return !row.querySelector(".message-bubble.failed");
    },
    text,
    { timeout: 12000 },
  );
}

/**
 * 等被拉黑方的本地失败气泡出现，并断言「红叉 + 文案 + 只有删除没有重试」。
 * 返回该消息行 locator，便于继续做删除 / 未投递断言。
 */
async function waitForBlockedFailure(page, text, label, timeout = 10000) {
  const row = messageRow(page, text);
  await row.waitFor({ state: "visible", timeout });
  check(true, `${label}：发送后出现本地失败气泡`);
  check(
    (await row.locator(".message-bubble.failed").count()) === 1,
    `${label}：气泡是失败态（.message-bubble.failed）`,
  );
  const error = row.locator('[data-testid="message-blocked-error"]');
  await error.waitFor({ state: "visible", timeout });
  check(await error.isVisible(), `${label}：出现 message-blocked-error 提示`);
  const errorText = oneLine(await error.innerText());
  check(
    errorText.includes(BLOCKED_SEND_ERROR_TEXT),
    `${label}：提示文案含「${BLOCKED_SEND_ERROR_TEXT}」（实际「${errorText}」）`,
  );
  const x = row.locator(".message-blocked-x");
  check(await x.isVisible(), `${label}：红色叉号可见`);
  const xStyle = await x.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      width: element.getBoundingClientRect().width,
      hasSvg: Boolean(element.querySelector("svg")),
    };
  });
  check(
    xStyle.hasSvg && xStyle.width >= 10 && xStyle.background !== "rgba(0, 0, 0, 0)",
    `${label}：叉号是圆形红底 + 关闭图标（bg=${xStyle.background}，宽=${xStyle.width.toFixed(1)}）`,
  );
  check(
    await row.locator('[data-testid="message-failed-actions"]').isVisible(),
    `${label}：失败操作区可见`,
  );
  check(
    (await row.locator('[data-testid="message-retry"]').count()) === 0,
    `${label}：只有「删除」没有「重试」`,
  );
  check(
    await row.locator('[data-testid="message-discard"]').isVisible(),
    `${label}：失败消息有「删除」`,
  );
  return row;
}

/** 打开设置弹窗（桌面 / 手机两个入口的 aria-label 都认）。 */
async function openSettings(page) {
  await page
    .locator('[aria-label="打开设置"]:visible, [aria-label="打开账号与设置"]:visible')
    .first()
    .click({ timeout: 8000 });
  const card = page.locator('.modal-card[aria-label="账号与设置"]').first();
  await card.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(300);
  return card;
}

async function closeSettings(page) {
  const card = page.locator('.modal-card[aria-label="账号与设置"]').first();
  if ((await card.count()) === 0) return;
  await card
    .locator('button[aria-label="关闭"]')
    .first()
    .click({ timeout: 8000 })
    .catch(() => undefined);
  await card.waitFor({ state: "hidden", timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(250);
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;
let failure = null;
const contexts = [];
const stamp = Date.now().toString(36).slice(-6);
const blockedMessageText = `拉黑后林一的消息${stamp}`;
const restoredMessageText = `解除后陈默的消息${stamp}`;

// 总超时看门狗：卡死时也能收尾，避免挂住 10 分钟。
const watchdog = setTimeout(() => {
  console.error("测试超时（>10 分钟），强制退出");
  process.exit(2);
}, 10 * 60 * 1000);
watchdog.unref?.();

console.log(`\n单向拉黑（微信式）E2E · 目标服务 ${base}\n`);

try {
  assertSafeTarget();

  /* ── 0. 独立服务 / 构建 / 登录 ─────────────────────────────────────── */
  phase = "0. 启动独立服务";
  console.log("── 0. 独立服务与账号 ──");
  if (externalServer) {
    if (!(await isServerUp(base))) {
      throw new Error(`BLOCK_E2E_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
    }
    console.log(`  使用已运行的验证服务 ${base}`);
  } else {
    buildStatic();
    server = await startOwnServer();
  }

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

  const lin = await login(DEMO.lin.phone);
  const chen = await login(DEMO.chen.phone);
  check(lin.user.name === DEMO.lin.name, `演示账号${DEMO.lin.name}验证码登录成功`);
  check(chen.user.name === DEMO.chen.name, `演示账号${DEMO.chen.name}验证码登录成功`);

  const linBoot0 = await bootstrap(lin.token);
  const chenBoot0 = await bootstrap(chen.token);
  const conversation = mustFindConversation(
    linBoot0,
    (item) => item.kind === "direct" && item.peer.name.includes(DEMO.chen.name),
    `林一 ↔ ${DEMO.chen.name}的单聊`,
  );
  const chenConversation = mustFindConversation(
    chenBoot0,
    (item) => item.kind === "direct" && item.peer.name.includes(DEMO.lin.name),
    `陈默 ↔ ${DEMO.lin.name}的单聊`,
  );
  check(
    chenConversation.id === conversation.id,
    `双方看到的是同一段单聊（${conversation.id}）`,
  );
  check(
    conversation.blockedByMe !== true && conversation.blockedByPeer !== true,
    "拉黑前：会话 summary 不带拉黑方向字段",
  );

  /* ── 1. 桌面（林一）：菜单拉黑 + 确认文案 + 会话保留 ───────────────── */
  phase = "1. 林一桌面拉黑";
  console.log("\n── 1. 桌面 1440×960（林一）：菜单 / 确认框 / 拉黑后会话保留 ──");
  browser = await chromium.launch({ headless: true });

  const linContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(linContext);
  const linPage = await newLoggedInPage(linContext, lin.token, "lin-desktop");
  await linPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(linPage);
  check(await rowByName(linPage, DEMO.chen.name).isVisible(), "林一会话列表能看到陈默");
  await openConversation(linPage, DEMO.chen.name);
  check(
    (await chatHeadName(linPage)).includes(DEMO.chen.name),
    `已打开与${DEMO.chen.name}的聊天页`,
  );

  const menuLabelBefore = await readBlockMenuLabel(linPage);
  check(
    menuLabelBefore.includes("加入黑名单"),
    `拉黑前菜单项是「${menuLabelBefore}」`,
  );

  const blocked = await blockViaChatMenu(linPage);
  check(blocked.status === 200, `POST /api/blocks 返回 ${blocked.status}`);
  check(
    blocked.dialog.type === "confirm" && blocked.dialog.accepted === true,
    "拉黑前弹出浏览器原生确认框并点了确定",
  );
  for (const [key, copy] of Object.entries(CONFIRM_COPY)) {
    check(
      blocked.dialog.message.includes(copy),
      `确认框文案含「${copy}」（${key}）`,
    );
  }

  await waitForToast(linPage, TOAST_BLOCK);
  check(true, `拉黑后 toast 精确为「${TOAST_BLOCK}」`);
  check(
    await rowByName(linPage, DEMO.chen.name).isVisible(),
    "拉黑后该会话仍然留在会话列表（不再消失）",
  );
  check(
    (await chatHeadName(linPage)).includes(DEMO.chen.name),
    "拉黑后聊天页保持打开（没有清空 activeId）",
  );

  const bannerA = linPage.locator('[data-testid="blocked-by-me-banner"]').first();
  await bannerA.waitFor({ state: "visible", timeout: 8000 });
  check(
    oneLine(await bannerA.locator(".block-banner-text").innerText()) === BANNER_A_TEXT,
    `A 聊天页横幅文案精确为「${BANNER_A_TEXT}」`,
  );
  const unblockBtn = linPage.locator('[data-testid="chat-unblock"]').first();
  check(
    (await unblockBtn.isVisible()) && oneLine(await unblockBtn.innerText()) === "解除拉黑",
    "A 横幅右侧有「解除拉黑」按钮",
  );
  const menuLabelAfter = await readBlockMenuLabel(linPage);
  check(
    menuLabelAfter.includes("解除黑名单"),
    `拉黑后菜单项切换为「${menuLabelAfter}」`,
  );

  /* ── 2. 拉黑后 A 仍能发消息（UI）──────────────────────────────────── */
  phase = "2. 拉黑后拉黑者发消息";
  console.log("\n── 2. 拉黑后拉黑者仍可发送（UI + 实时） ──");
  await sendViaUi(linPage, blockedMessageText);
  check(
    (await messageRow(linPage, blockedMessageText).count()) >= 1,
    "A 发送的消息出现在 A 的聊天页气泡里",
  );
  check(
    (await linPage.locator(".message-bubble.failed").count()) === 0,
    "A 的消息没有失败态（发送成功）",
  );
  await screenshot(linPage, "block-desktop-a-banner.png");

  /* ── 3. API 级：单向语义 / 会话字段 / 历史 / 发起会话 ──────────────── */
  phase = "3. API 级单向语义";
  console.log("\n── 3. API 级：单向语义 / 双方列表 / 历史 / 发起会话 ──");
  const linBootBlocked = await bootstrap(lin.token);
  const chenBootBlocked = await bootstrap(chen.token);
  const linConversationBlocked = conversationById(
    linBootBlocked,
    conversation.id,
    "林一被拉黑后的会话",
  );
  const chenConversationBlocked = conversationById(
    chenBootBlocked,
    conversation.id,
    "陈默被拉黑后的会话",
  );
  check(
    linConversationBlocked.blockedByMe === true &&
      linConversationBlocked.blockedByPeer !== true,
    "A 的 bootstrap：会话保留且 blockedByMe === true",
  );
  check(
    chenConversationBlocked.blockedByPeer === true &&
      chenConversationBlocked.blockedByMe !== true,
    "B 的 bootstrap：会话保留且 blockedByPeer === true",
  );

  await waitUntil(
    async () => {
      const page = await getMessages(chen.token, conversation.id);
      return page.messages.some((message) =>
        String(message.content ?? "").includes(blockedMessageText),
      );
    },
    5000,
    "B（被拉黑方）GET messages 200 但没看到 A 刚发的消息",
  );
  check(true, "B（被拉黑方）GET messages 200，且能看到 A 刚发的消息");

  const blockedSendAttempt = await apiRaw(
    `/api/conversations/${encodeURIComponent(conversation.id)}/messages`,
    {
      method: "POST",
      token: chen.token,
      body: { content: `被拉黑方不该发出去${stamp}`, clientMsgId: `block-e2e-peer-${stamp}` },
    },
  );
  check(
    blockedSendAttempt.status === 403,
    `B（被拉黑方）发消息返回 403（实际 ${blockedSendAttempt.status}）`,
  );
  check(
    String(blockedSendAttempt.data?.error ?? "").includes(SERVER_COPY.send),
    `B 发消息错误文案为「${SERVER_COPY.send}」`,
  );

  const linStartChat = await createConversationApi(lin.token, DEMO.chen.phone);
  check(
    linStartChat.conversation?.blockedByMe === true,
    "A（拉黑者）按手机号发起会话 200，summary 带 blockedByMe",
  );
  const chenStartChat = await apiRaw("/api/conversations", {
    method: "POST",
    token: chen.token,
    body: { phone: DEMO.lin.phone },
  });
  check(
    chenStartChat.status === 403 &&
      String(chenStartChat.data?.error ?? "").includes(SERVER_COPY.startChat),
    `B 按手机号发起会话 403「${SERVER_COPY.startChat}」`,
  );

  /* ── 4. 桌面（陈默）：被拉黑横幅 / 可输入 / 发送→本地失败气泡 ──────── */
  phase = "4. 陈默桌面被拉黑视角";
  console.log("\n── 4. 桌面 1440×960（陈默）：被拉黑横幅 / 可输入 / 发送失败气泡 ──");
  const chenContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(chenContext);
  const chenPage = await newLoggedInPage(chenContext, chen.token, "chen-desktop");
  await chenPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(chenPage);
  check(
    await rowByName(chenPage, DEMO.lin.name).isVisible(),
    "B 的会话列表也保留该会话（能看到林一）",
  );
  await openConversation(chenPage, DEMO.lin.name);
  const bannerB = chenPage.locator('[data-testid="blocked-by-peer-banner"]').first();
  await bannerB.waitFor({ state: "visible", timeout: 8000 });
  check(
    oneLine(await bannerB.locator(".block-banner-text").innerText()) === BANNER_B_TEXT,
    `B 聊天页横幅文案精确为「${BANNER_B_TEXT}」`,
  );
  await waitForMessage(chenPage, blockedMessageText);
  check(true, "B（被拉黑方）在聊天页看到了 A 拉黑后发的消息");

  // 输入区不再锁定：textarea 可输入、placeholder 恢复普通文案、空文字时发送按钮 disabled。
  const chenTextarea = chenPage.locator(".composer textarea").first();
  check(await chenTextarea.isEnabled(), "B 的输入框可输入（不再锁定）");
  const chenPlaceholder = await chenTextarea.getAttribute("placeholder");
  check(
    chenPlaceholder !== "对方已将你拉黑，无法发送消息" &&
      String(chenPlaceholder ?? "").includes("说点什么"),
    `B 的 placeholder 恢复普通文案（「${chenPlaceholder}」）`,
  );
  const chenSendBtn = chenPage.locator('.composer .send-btn[aria-label="发送"]').first();
  check(await chenSendBtn.isDisabled(), "B 输入为空时发送按钮 disabled（正常逻辑）");
  check(
    await chenPage.locator('.composer button[aria-label="表情"]').first().isDisabled(),
    "B 的表情入口仍然 disabled（非文本入口不放开，防止半截上传）",
  );

  // 输入唯一文本 → 点发送 → 本地失败气泡 + 红叉 + 文案（不请求服务端、不投递）。
  const blockedAttemptText = `被拉黑后尝试发送${stamp}`;
  await chenTextarea.fill(blockedAttemptText);
  check(await chenSendBtn.isEnabled(), "B 输入文字后发送按钮可用");
  await chenSendBtn.click({ timeout: 8000 });
  await waitForBlockedFailure(chenPage, blockedAttemptText, "B 发送尝试");
  check(
    (await chenTextarea.inputValue()) === "",
    "发送被拦截后输入框已清空（草稿转成失败气泡）",
  );
  check(
    oneLine(await chenPage.locator(".message-scroll").innerText()).includes(blockedAttemptText),
    "B 聊天页显示这条发送失败的消息",
  );
  // 未投递：A 的 GET messages 里没有这条内容，A 页面也不会实时收到。
  const linMessagesAfterAttempt = await getMessages(lin.token, conversation.id);
  check(
    !linMessagesAfterAttempt.messages.some((message) =>
      String(message.content ?? "").includes(blockedAttemptText),
    ),
    "B 的发送尝试没有投递给 A（A 的 GET messages 里没有这条内容）",
  );
  await chenPage.waitForTimeout(700);
  const linPageText = oneLine(await linPage.locator(".message-scroll").innerText());
  check(
    !linPageText.includes(blockedAttemptText) &&
      (await messageRow(linPage, blockedAttemptText).count()) === 0,
    "A 页面没有实时收到被拉黑方的发送尝试",
  );
  await screenshot(chenPage, "block-desktop-b-failed.png");

  // 只有「删除」：点删除后失败气泡 / 红叉消失，输入框仍可继续输入。
  const failedRow = messageRow(chenPage, blockedAttemptText);
  await failedRow.locator('[data-testid="message-discard"]').click({ timeout: 8000 });
  await failedRow.waitFor({ state: "detached", timeout: 8000 });
  check(true, "点「删除」后本地失败消息消失");
  check(
    (await chenPage.locator('[data-testid="message-blocked-error"]').count()) === 0,
    "删除后红叉提示一起消失",
  );
  check(await chenTextarea.isEnabled(), "删除后输入框仍可继续输入");
  await chenTextarea.fill("删除后继续输入");
  check(
    (await chenTextarea.inputValue()) === "删除后继续输入",
    "删除后输入框可正常输入新内容",
  );
  await chenTextarea.fill("");

  // 本地失败消息不落库：刷新后消失，但横幅仍在。
  const reloadAttemptText = `刷新前的失败消息${stamp}`;
  await chenTextarea.fill(reloadAttemptText);
  await chenSendBtn.click({ timeout: 8000 });
  await waitForBlockedFailure(chenPage, reloadAttemptText, "B 刷新前发送尝试");
  await chenPage.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(chenPage);
  await openConversation(chenPage, DEMO.lin.name);
  const bannerBAfterReload = chenPage.locator('[data-testid="blocked-by-peer-banner"]').first();
  await bannerBAfterReload.waitFor({ state: "visible", timeout: 8000 });
  check(
    (await messageRow(chenPage, reloadAttemptText).count()) === 0,
    "刷新后本地失败消息消失（没有入库、只存在于本地）",
  );
  check(
    await chenPage.locator(".composer textarea").first().isEnabled(),
    "刷新后输入框仍可输入",
  );
  check(
    oneLine(await bannerBAfterReload.locator(".block-banner-text").innerText()) ===
      BANNER_B_TEXT,
    "刷新后被拉黑横幅仍然是新文案",
  );

  /* ── 5. A 点「解除拉黑」：双方实时恢复 ──────────────────────────────── */
  phase = "5. 解除拉黑";
  console.log("\n── 5. A 点「解除拉黑」：A 横幅消失、B ≤2s 实时恢复 ──");
  const unblockStatus = await unblockViaBanner(linPage);
  check(unblockStatus === 200, `DELETE /api/blocks/:id 返回 ${unblockStatus}`);
  await linPage
    .locator('[data-testid="blocked-by-me-banner"]')
    .first()
    .waitFor({ state: "detached", timeout: 8000 });
  check(true, "A 的拉黑横幅消失");
  await waitForToast(linPage, TOAST_UNBLOCK(DEMO.chen.name));
  check(true, `解除拉黑 toast 精确为「${TOAST_UNBLOCK(DEMO.chen.name)}」`);

  await chenPage
    .locator('[data-testid="blocked-by-peer-banner"]')
    .first()
    .waitFor({ state: "detached", timeout: 2000 });
  check(true, "B 页面 ≤2s 内横幅消失（DELETE 广播 conversation:updated 实时生效）");
  check(
    (await chenPage.locator('[data-testid="message-blocked-error"]').count()) === 0,
    "B 页面不再出现本地失败提示",
  );
  const chenTextareaAfter = chenPage.locator(".composer textarea").first();
  check(await chenTextareaAfter.isEnabled(), "B 的输入框保持可用（解除后不再被本地拦截）");

  const linBootUnblocked = await bootstrap(lin.token);
  const chenBootUnblocked = await bootstrap(chen.token);
  check(
    conversationById(linBootUnblocked, conversation.id, "解除后林一会话").blockedByMe !== true,
    "解除后 A 的 blockedByMe 字段消失",
  );
  check(
    conversationById(chenBootUnblocked, conversation.id, "解除后陈默会话").blockedByPeer !== true,
    "解除后 B 的 blockedByPeer 字段消失",
  );

  /* ── 6. 解除后 B 发消息成功、A 实时收到 ────────────────────────────── */
  phase = "6. 解除后双向恢复";
  console.log("\n── 6. 解除后 B 发消息成功、A 实时收到 ──");
  await sendViaUi(chenPage, restoredMessageText);
  check(
    (await messageRow(chenPage, restoredMessageText).count()) >= 1,
    "B 解除拉黑后通过 UI 发消息成功",
  );
  await waitForMessage(linPage, restoredMessageText, 8000);
  check(true, "A 在聊天页实时收到 B 的消息");
  await screenshot(linPage, "block-unblocked.png");

  /* ── 7. 设置 → 黑名单管理：重新拉黑广播 + 行文案 + 解除 ────────────── */
  phase = "7. 设置黑名单";
  console.log("\n── 7. 设置 → 隐私与安全 → 黑名单：重新拉黑 / 管理 / 解除 ──");
  const blockedAgain = await blockViaChatMenu(linPage);
  check(blockedAgain.status === 200, `A 重新拉黑 POST /api/blocks 返回 ${blockedAgain.status}`);
  await screenshot(linPage, "block-desktop-a-banner.png"); // 覆盖为最新一轮的拉黑态
  await chenPage
    .locator('[data-testid="blocked-by-peer-banner"]')
    .first()
    .waitFor({ state: "visible", timeout: 2000 });
  check(true, "B 页面 ≤2s 内出现被拉黑横幅（POST 广播 conversation:updated 实时生效）");
  check(
    oneLine(
      await chenPage
        .locator('[data-testid="blocked-by-peer-banner"] .block-banner-text')
        .first()
        .innerText(),
    ) === BANNER_B_TEXT,
    "B 页面重新出现的横幅是新文案",
  );

  const settingsCard = await openSettings(linPage);
  check(await settingsCard.isVisible(), "设置弹窗（账号与设置）已打开");
  const blacklistRow = settingsCard
    .locator(".settings-row")
    .filter({ has: linPage.locator("b", { hasText: "黑名单" }) })
    .first();
  await blacklistRow.waitFor({ state: "visible", timeout: 8000 });
  const blacklistRowText = oneLine(await blacklistRow.innerText());
  check(
    blacklistRowText.includes("已拉黑 1 人") &&
      blacklistRowText.includes("你仍可给对方发消息，对方无法给你发消息"),
    `黑名单行文案为「${blacklistRowText}」`,
  );
  await blacklistRow.getByRole("button", { name: "管理" }).first().click({ timeout: 8000 });
  const blockedRow = settingsCard.locator('[data-testid="blocked-user-row"]').first();
  await blockedRow.waitFor({ state: "visible", timeout: 8000 });
  check(
    oneLine(await blockedRow.innerText()).includes(DEMO.chen.name),
    "黑名单管理列表包含陈默",
  );
  const unblockUserBtn = settingsCard.locator('[data-testid="unblock-user"]').first();
  check(
    (await unblockUserBtn.isVisible()) && oneLine(await unblockUserBtn.innerText()) === "解除",
    "黑名单管理列表有「解除」按钮",
  );
  await unblockUserBtn.click({ timeout: 8000 });
  await waitUntil(
    async () =>
      oneLine(await blacklistRow.innerText()).includes("没有拉黑任何人"),
    5000,
    "解除后黑名单行没有恢复「没有拉黑任何人」",
  );
  check(true, "设置里解除后黑名单行恢复「没有拉黑任何人」");
  await waitForToast(linPage, TOAST_UNBLOCK(DEMO.chen.name));
  check(true, `设置里解除 toast 精确为「${TOAST_UNBLOCK(DEMO.chen.name)}」`);
  await closeSettings(linPage);
  await linPage
    .locator('[data-testid="blocked-by-me-banner"]')
    .first()
    .waitFor({ state: "detached", timeout: 8000 });
  check(true, "设置里解除后 A 聊天页横幅同步消失（onBlockedChanged → refreshBootstrap）");
  await chenPage
    .locator('[data-testid="blocked-by-peer-banner"]')
    .first()
    .waitFor({ state: "detached", timeout: 2000 });
  check(true, "设置里解除后 B 页面 ≤2s 内横幅消失");

  /* ── 8. 手机 390×844（陈默被拉黑中）：可输入 / 失败提示 / 无溢出 ───── */
  phase = "8. 手机";
  console.log("\n── 8. 手机 390×844（陈默被拉黑中）：可输入 / 红叉提示 / 无溢出 ──");
  // 用 API 拉黑，让手机端的陈默处于「被拉黑」状态（持久化，不依赖上一屏）。
  await blockUserApi(lin.token, conversation.peer.id);
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  contexts.push(mobileContext);
  const mobilePage = await newLoggedInPage(mobileContext, chen.token, "chen-mobile");
  await mobilePage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(mobilePage);
  check(await rowByName(mobilePage, DEMO.lin.name).isVisible(), "手机会话列表能看到林一");
  await openConversation(mobilePage, DEMO.lin.name, { mobile: true });
  const mobileBanner = mobilePage.locator('[data-testid="blocked-by-peer-banner"]').first();
  await mobileBanner.waitFor({ state: "visible", timeout: 8000 });
  check(
    oneLine(await mobileBanner.locator(".block-banner-text").innerText()) === BANNER_B_TEXT,
    "手机端被拉黑横幅文案正确",
  );
  const mobileTextarea = mobilePage.locator(".composer textarea").first();
  check(await mobileTextarea.isEnabled(), "手机端输入框可输入（不再锁定）");
  const mobileAttemptText = `手机被拉黑后尝试发送${stamp}`;
  await mobileTextarea.fill(mobileAttemptText);
  const mobileSendBtn = mobilePage.locator('.composer .send-btn[aria-label="发送"]').first();
  check(await mobileSendBtn.isEnabled(), "手机端输入文字后发送按钮可用");
  await mobileSendBtn.click({ timeout: 8000 });
  await waitForBlockedFailure(mobilePage, mobileAttemptText, "手机 B 发送尝试");
  const mobileError = mobilePage.locator('[data-testid="message-blocked-error"]').first();
  const mobileErrorBox = await mobileError.boundingBox();
  check(
    Boolean(mobileErrorBox) &&
      mobileErrorBox.x >= -1 &&
      mobileErrorBox.x + mobileErrorBox.width <= 390 + 1,
    `手机端红叉提示没有溢出视口（x=${mobileErrorBox?.x?.toFixed(1)}，宽=${mobileErrorBox?.width?.toFixed(1)}）`,
  );
  const mobileBox = await mobileBanner.boundingBox();
  check(
    Boolean(mobileBox) &&
      mobileBox.x >= -1 &&
      mobileBox.x + mobileBox.width <= 390 + 1,
    `手机端横幅没有溢出视口（x=${mobileBox?.x?.toFixed(1)}，宽=${mobileBox?.width?.toFixed(1)}）`,
  );
  check(await noHorizontalOverflow(mobilePage), "手机端聊天页无横向溢出");
  await screenshot(mobilePage, "block-mobile.png");

  /* ── 9. 全程 0 pageerror / console error + 截图齐全 ────────────────── */
  phase = "9. 零报错";
  console.log("\n── 9. 零报错 + 截图 ──");
  const requiredShots = [
    "shots/block-desktop-a-banner.png",
    "shots/block-desktop-b-failed.png",
    "shots/block-unblocked.png",
    "shots/block-mobile.png",
  ];
  for (const shot of requiredShots) {
    check(shots.includes(shot), `关键截图已生成：${shot}`);
  }
  check(
    errors.length === 0,
    `全程 0 条 pageerror / console error（白名单：favicon / WebSocket 噪声；实际 ${errors.length} 条）` +
      (errors.length ? `：\n${errors.slice(0, 10).join("\n")}` : ""),
  );
} catch (error) {
  failure = error;
  console.error(`\n✘ 检查失败（阶段：${phase}）：${error.message}`);
  console.error(`  失败前已通过 ${checks.length} 项检查`);
} finally {
  clearTimeout(watchdog);
  for (const context of contexts) {
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  await stopOwnServer(server);
  const summary = [
    `${failure ? "✘ 未通过" : "✔ 全部通过"}：${checks.length} 项检查，` +
      `截图 ${shots.length} 张，页面错误 ${errors.length} 条` +
      (failure ? `，失败阶段：${phase}（${failure.message}）` : ""),
    ...(shots.length ? ["截图：", ...shots.map((shot) => `  ${shot}`)] : []),
    ...(warnings.length ? ["警告：", ...warnings.map((warning) => `  ${warning}`)] : []),
    ...(errors.length ? ["页面错误：", ...errors.map((error) => `  ${error}`)] : []),
  ].join("\n");
  console.log(`\n${summary.split("\n")[0]}`);
  if (shots.length > 0) console.log(`截图：\n  ${shots.join("\n  ")}`);
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  }
  if (errors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n${errors.join("\n")}`);
  }
  await writeFile(summaryLogPath, summary + "\n", "utf8").catch(() => undefined);
  if (failure) process.exitCode = 1;
}
