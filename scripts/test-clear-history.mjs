/**
 * 「清空聊天记录」端到端回归（契约：`.cache/clear-history-contract.md` §4，共 11 项验收）。
 *
 * 覆盖：
 *  1. 入口：打开「林一 ↔ 苏晚」会话，「⋯」菜单出现「清空聊天记录」（data-testid=menu-clear-history）；
 *  2. 取消确认：消息还在、列表预览不变、不产生清空请求；确认后：聊天页空态、无「查看更早的消息」、
 *     列表预览清空（「还没有消息，打个招呼吧」）、未读角标消失、toast「已清空 N 条聊天记录」；
 *  3. 持久化：刷新页面后仍然为空；从列表重新打开同一会话仍是空态；
 *  4. 账号隔离：对方账号（13800000002）GET 同一会话仍能看到全部历史，summary 的 lastMessage /
 *     未读 / 已读水位不变、clearedSeq 仍为 0；
 *  5. 清空后对方通过 API 发一条新消息：页面只显示这一条（旧记录不会回来）；
 *  6. 搜索：清空前预置一条唯一关键词消息（本账号搜索命中做基线）；清空后本账号 API + 主页搜索
 *     都不再命中「聊天记录」分组，对方 API 搜索仍命中；
 *  7. 多标签同步：同账号两个页面打开「林一 ↔ 陈默」，页面 A 清空后页面 B 2 秒内变空态；
 *     并顺带验证「没有新消息时再清空」幂等（200 / cleared=0 / clearedSeq 不变 / 专属 toast）；
 *  8. 群聊：演示群「周末小分队」同样能清空，清空后仍在群里；API 断言苏晚 / 陈默的群视图、
 *     群成员数、summary 完全不受影响；
 *  9. 手机 390×844：「⋯」菜单入口可点、确认框、空态可用、菜单不溢出视口、无横向溢出；
 * 10. 全程 0 条 pageerror / console error（忽略 favicon 与已知 WebSocket 噪声）；
 * 11. 截图：shots/clear-chat-history.png（桌面空态 + toast）、
 *     shots/clear-chat-history-mobile.png（手机空态）、shots/clear-chat-history-menu.png（菜单入口）。
 *
 * 为什么自带服务生命周期：本功能要写 cleared_seq 水位，绝不能碰用户正在使用的 8787 / .data/paopao.db。
 * 脚本默认自己 spawn 独立服务（端口 18980 + 全新 SQLite 库 + 独立静态产物），跑完 SIGTERM 关掉；
 * 对已有独立验证服务跑时设 CLEAR_HISTORY_E2E_EXTERNAL_SERVER=1。
 *
 * Usage：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-clear-history.mjs
 *
 * 可选环境变量：
 *   CLEAR_HISTORY_E2E_PORT=18980             独立服务端口
 *   CLEAR_HISTORY_E2E_DB_PATH=...            独立 SQLite 路径（默认 .data/clear-history-e2e.db）
 *   CLEAR_HISTORY_E2E_STATIC_DIR=...         独立静态产物（默认 .cache/clear-history-e2e-dist）
 *   CLEAR_HISTORY_E2E_EXTERNAL_SERVER=1      不 spawn，直接连 CLEAR_HISTORY_E2E_BASE_URL / BASE_URL
 *   CLEAR_HISTORY_E2E_REBUILD=1              强制重新构建静态产物
 *   CLEAR_HISTORY_E2E_SKIP_BUILD=1           不构建，直接用已有 CLEAR_HISTORY_E2E_STATIC_DIR
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.CLEAR_HISTORY_E2E_PORT ?? 18980);
const externalServer = process.env.CLEAR_HISTORY_E2E_EXTERNAL_SERVER === "1";
const base = (
  process.env.CLEAR_HISTORY_E2E_BASE_URL ??
  process.env.BASE_URL ??
  `http://127.0.0.1:${PORT}`
).replace(/\/$/, "");
const shotsDir = "shots";
const demoCode = "123456";
const staticDir = path.resolve(
  process.env.CLEAR_HISTORY_E2E_STATIC_DIR ?? ".cache/clear-history-e2e-dist",
);
const dbPath = path.resolve(
  process.env.CLEAR_HISTORY_E2E_DB_PATH ?? ".data/clear-history-e2e.db",
);
const logDir = path.resolve(".cache/clear-history-e2e-logs");
const serverLogPath = path.join(logDir, "server.log");
const rebuild = process.env.CLEAR_HISTORY_E2E_REBUILD === "1";
const skipBuild = process.env.CLEAR_HISTORY_E2E_SKIP_BUILD === "1";

/** 演示账号：林一 / 苏晚 / 陈默（种子数据固定，见 server/src/db.ts 的 seedIfEmpty）。 */
const DEMO = {
  lin: { phone: "13800000001", name: "林一" },
  su: { phone: "13800000002", name: "苏晚" },
  chen: { phone: "13800000003", name: "陈默" },
};
const PAIR_NAME = "苏晚";
const FRIEND_NAME = "陈默";
const GROUP_NAME = "周末小分队";
/** 列表预览清空后的占位文案（Sidebar.preview 对 lastMessage=null 的固定输出）。 */
const EMPTY_PREVIEW_TEXT = "还没有消息，打个招呼吧";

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
 *（参考 scripts/test-search.mjs 的过滤函数；本地验证服务重启时这是预期噪声）。
 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  return /websocket/i.test(text) || /websocket/i.test(url);
}

/**
 * 每个页面的测试钩子：pageerror / console error 收集、清空请求记录、window.confirm 统一接管。
 *
 * 对话框必须由我们处理，否则页面会一直卡在 confirm 上；这里用「下一次点击想接受还是取消」
 * 的状态位来接管，点击流程本身保持同步，不会和 Playwright 的 click 互相等待。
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
    clearRequests: [],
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
    if (request.method() !== "POST") return;
    try {
      if (new URL(request.url()).pathname.endsWith("/messages/clear")) {
        state.clearRequests.push(request.url());
      }
    } catch {
      // 非法 URL 不可能是清空请求。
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
  // 清空后会话列表会按「最后一条消息时间」重新排序，等过渡动画 / React 重排落定再截图，
  // 否则会拍到行正在换位的中间帧（截图里少一行）。
  await page.waitForTimeout(850);
  await page.screenshot({ path: shotPath, fullPage: false });
  shots.push(shotPath);
  console.log(`  📸 ${shotPath}`);
}

/* ══════════════════════════ 安全红线 ══════════════════════════ */

/** 绝不碰用户正在用的演示环境：8787 端口 / .data/paopao.db。 */
function assertSafeTarget() {
  if (PORT === 8787 || /:8787(?:\/|$)/.test(base)) {
    throw new Error(
      `拒绝在 8787 线上服务上运行 E2E（当前 base=${base}，请用独立端口 ${18980}）`,
    );
  }
  if (dbPath === path.resolve(".data/paopao.db")) {
    throw new Error(
      "拒绝使用 .data/paopao.db（请用独立的 .data/clear-history-e2e.db）",
    );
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
        "（改过源码请 CLEAR_HISTORY_E2E_REBUILD=1 或先跑 BUILD_OUT=… node scripts/build.mjs）",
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

/** 上一轮验证残留的服务先结束掉（只针对本脚本自己的端口，绝不碰 8787）。 */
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

function searchMessagesApi(token, keyword) {
  return api(`/api/search/messages?q=${encodeURIComponent(keyword)}&limit=30`, {
    token,
  });
}

/** 把某个会话的消息整页翻完（limit 上限 100）；返回按 seq 升序的完整列表。 */
async function fetchAllMessages(token, conversationId, label = "会话") {
  const collected = [];
  let before;
  for (let round = 0; round < 20; round += 1) {
    const params = new URLSearchParams({ limit: "100" });
    if (before !== undefined) params.set("before", String(before));
    const page = await api(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages?${params}`,
      { token },
    );
    const messages = Array.isArray(page.messages) ? page.messages : [];
    collected.push(...messages);
    if (!page.hasMore) break;
    if (messages.length === 0) {
      throw new Error(`${label}分页异常：hasMore=true 却没有返回消息`);
    }
    before = messages[0].seq;
  }
  collected.sort((left, right) => left.seq - right.seq);
  return collected;
}

function mustFindConversation(boot, predicate, label) {
  const found = boot.conversations.find(predicate);
  if (!found) throw new Error(`bootstrap 里找不到${label}`);
  return found;
}

function conversationById(boot, conversationId, label) {
  return mustFindConversation(
    boot,
    (conversation) => conversation.id === conversationId,
    label,
  );
}

/** 只取和「清空」语义相关的 summary 字段，避免已读回执 / peerReadSeq 的正常变化干扰对比。 */
function summarySnapshot(summary) {
  return {
    lastMessageId: summary.lastMessage?.id ?? null,
    lastMessageSeq: summary.lastMessage?.seq ?? null,
    lastMessageContent: summary.lastMessage?.content ?? null,
    unreadCount: summary.unreadCount,
    lastReadSeq: summary.lastReadSeq,
    clearedSeq: summary.clearedSeq ?? 0,
    memberCount: summary.memberCount,
  };
}

function groupInfo(token, conversationId) {
  return api(`/api/groups/${encodeURIComponent(conversationId)}`, { token }).then(
    (data) => data.group,
  );
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.waitForTimeout(700);
}

/** 按会话名找侧栏行：只匹配 `.conversation-name`，避免群预览里出现同一个名字时误命中。 */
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
        ".group-chip, .couple-chip, .pin-chip, .mute-chip, .priority-chip, .chat-name-chip, " +
          // 2026-11-13 M-02：亲密度徽章移进 .chat-name（原来在 chat-head 独立位置），
          // 属于本轮预期 UI 变化，名字断言仍需剥离它。
          ".chat-intimacy-badge, .chat-intimacy-badge-text",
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

async function chatMessageCount(page) {
  return page.locator(".message-scroll [data-message-id]").count();
}

async function waitForChatMessageCount(page, expected, timeout = 12000) {
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll(".message-scroll [data-message-id]").length === count,
    expected,
    { timeout },
  );
}

async function messageScrollText(page) {
  const text = await page
    .locator(".message-scroll")
    .innerText()
    .catch(() => "");
  return oneLine(text);
}

/** 消息区空态：0 条消息、没有翻页按钮、只剩开场提示。 */
async function waitForChatEmpty(page, timeout = 8000) {
  await page.waitForFunction(
    () => {
      const scroll = document.querySelector(".message-scroll");
      if (!scroll) return false;
      if (scroll.querySelectorAll("[data-message-id]").length > 0) return false;
      if (scroll.querySelectorAll(".history-more").length > 0) return false;
      const hint = scroll.querySelector(".chat-day");
      return Boolean(hint && (hint.textContent ?? "").trim().length > 0);
    },
    undefined,
    { timeout },
  );
}

async function chatDayText(page) {
  const node = page.locator(".message-scroll .chat-day").first();
  await node.waitFor({ state: "visible", timeout: 8000 });
  return oneLine(await node.innerText());
}

async function conversationPreview(page, name) {
  const row = rowByName(page, name);
  await row.waitFor({ state: "visible", timeout: 10000 });
  return oneLine(await row.locator(".conversation-preview").innerText());
}

async function toastText(page) {
  const toast = page.locator(".toast").first();
  await toast.waitFor({ state: "visible", timeout: 8000 });
  return oneLine(await toast.innerText());
}

async function noHorizontalOverflow(page) {
  return page.evaluate(() => {
    const documentElement = document.documentElement;
    return documentElement.scrollWidth <= documentElement.clientWidth + 1;
  });
}

/* ── 「⋯」菜单 / 确认框 / 清空 ─────────────────────────────────────── */

async function openChatMenu(page) {
  const more = page.locator('.chat-actions button[aria-label="更多"]').first();
  await more.waitFor({ state: "visible", timeout: 8000 });
  await more.click({ timeout: 8000 });
  const item = page.locator('[data-testid="menu-clear-history"]').first();
  await item.waitFor({ state: "visible", timeout: 6000 });
  return item;
}

function isClearHistoryResponse(response) {
  if (response.request().method() !== "POST") return false;
  try {
    return new URL(response.url()).pathname.endsWith("/messages/clear");
  } catch {
    return false;
  }
}

/**
 * 点击已经展开的「清空聊天记录」菜单项，并按 accept 接管弹出的确认框。
 * 2026-11-13 D-03 之后：确认框是应用内 Modal（[data-testid="confirm-dialog"]，
 * 危险动词 [data-testid="confirm-ok"] / 取消 [data-testid="confirm-cancel"]），
 * 不再是浏览器原生 window.confirm —— 本函数同时断言「0 原生 dialog」。
 * 返回：确认框文案、清空接口响应（取消时为 null）、请求前后的清空请求计数。
 */
async function clickClearItem(page, item, { accept }) {
  const state = pageStateOf(page);
  const nativeDialogBefore = state.dialogs.length;
  const clearRequestBefore = state.clearRequests.length;
  let responsePromise = null;
  if (accept) {
    responsePromise = page
      .waitForResponse(isClearHistoryResponse, { timeout: 12000 })
      .catch(() => null);
  }
  await item.click({ timeout: 8000 });
  const confirmCard = page.locator('[data-testid="confirm-dialog"]').first();
  await confirmCard.waitFor({ state: "visible", timeout: 8000 }).catch(() => undefined);
  const visible = (await confirmCard.count()) > 0 && (await confirmCard.isVisible().catch(() => false));
  const title = visible
    ? ((await page.locator(".modal-card[role=dialog] .modal-head h2").first().textContent().catch(() => "")) ?? "").trim()
    : "";
  const description = visible
    ? ((await confirmCard.textContent().catch(() => "")) ?? "").trim().replace(/\s+/g, " ")
    : "";
  const dialog = {
    type: visible ? "app-confirm" : "none",
    title,
    description,
    message: `${title} ${description}`.trim(),
  };
  const nativeDialogCount = state.dialogs.length - nativeDialogBefore;
  if (visible) {
    await page
      .locator(accept ? '[data-testid="confirm-ok"]' : '[data-testid="confirm-cancel"]')
      .first()
      .click({ timeout: 6000 });
  }
  const response = accept ? await responsePromise : null;
  const data = response ? await response.json().catch(() => null) : null;
  return { dialog, response, data, clearRequestBefore, nativeDialogCount };
}

/** 打开「⋯」菜单并点「清空聊天记录」。 */
async function clearViaMenu(page, { accept }) {
  const item = await openChatMenu(page);
  const menuText = oneLine(await item.innerText());
  const result = await clickClearItem(page, item, { accept });
  return { ...result, menuText };
}

/* ── 全局搜索面板 ─────────────────────────────────────────────────── */

async function openPaletteWithKeyword(page, keyword) {
  await page.locator(".search-box").click();
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "visible", timeout: 8000 });
  await page.locator('[data-testid="palette-input"]').fill(keyword);
  // 220ms 防抖保证骨架行至少出现一帧；随后骨架消失 = 这一轮聊天记录搜索结束。
  const skeleton = page.locator('[data-testid="palette-messages-loading"]');
  try {
    await skeleton.waitFor({ state: "visible", timeout: 5000 });
  } catch {
    await page.waitForTimeout(600);
  }
  await skeleton
    .waitFor({ state: "detached", timeout: 8000 })
    .catch(() => undefined);
  await page.waitForTimeout(150);
}

async function paletteGroupTitles(page) {
  return page.$$eval(".palette-group-title", (nodes) =>
    nodes.map((node) => (node.textContent ?? "").replace(/\d+/g, "").trim()),
  );
}

async function closePalette(page) {
  await page.keyboard.press("Escape");
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 5000 });
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;
let failure = null;
const contexts = [];
const stamp = Date.now().toString(36).slice(-6);
const keyword = `清空验证关键词${stamp}`;
const newMessageText = `清空后的新消息${stamp}`;
const historyPrefix = `清空前历史消息${stamp}`;

console.log(`\n清空聊天记录 E2E · 目标服务 ${base}\n`);

try {
  assertSafeTarget();

  /* ── 0. 独立服务 / 构建 / 登录 ─────────────────────────────────────── */
  phase = "0. 启动独立服务";
  console.log("── 0. 独立服务与账号 ──");
  if (externalServer) {
    if (!(await isServerUp(base))) {
      throw new Error(
        `CLEAR_HISTORY_E2E_EXTERNAL_SERVER=1 但服务 ${base} 不可用`,
      );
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
  const su = await login(DEMO.su.phone);
  const chen = await login(DEMO.chen.phone);
  check(lin.user.name === DEMO.lin.name, `演示账号${DEMO.lin.name}验证码登录成功`);
  check(su.user.name === DEMO.su.name, `演示账号${DEMO.su.name}（对方）登录成功`);
  check(chen.user.name === DEMO.chen.name, `演示账号${DEMO.chen.name}（群成员）登录成功`);

  /* ── 1. 预置数据 + 清空前基线 ──────────────────────────────────────── */
  phase = "1. 预置数据";
  console.log("\n── 1. 预置历史消息与清空前基线 ──");
  const linBoot0 = await bootstrap(lin.token);
  const pairConv = mustFindConversation(
    linBoot0,
    (item) => item.kind === "direct" && item.peer.name.includes(PAIR_NAME),
    `与${PAIR_NAME}的单聊`,
  );
  const friendConv = mustFindConversation(
    linBoot0,
    (item) => item.kind === "direct" && item.peer.name.includes(FRIEND_NAME),
    `与${FRIEND_NAME}的单聊`,
  );
  const groupConv = mustFindConversation(
    linBoot0,
    (item) => item.kind === "group",
    `群聊「${GROUP_NAME}」`,
  );
  check(true, `找到与${PAIR_NAME}的单聊会话（${pairConv.id}）`);
  check(true, `找到与${FRIEND_NAME}的单聊会话（${friendConv.id}）`);
  check(
    groupConv.peer.name.includes(GROUP_NAME) || Boolean(groupConv.id),
    `找到分组演示群「${groupConv.peer.name || GROUP_NAME}」（${groupConv.id}）`,
  );
  check(
    typeof pairConv.clearedSeq === "number",
    "会话 summary 带 clearedSeq 字段（契约新增必填）",
  );

  // 清空前的基线条数：不依赖种子数据条数，脚本自己再加消息，更稳。
  const pairBaseline = await fetchAllMessages(lin.token, pairConv.id, `与${PAIR_NAME}的单聊`);
  const friendBaseline = await fetchAllMessages(
    lin.token,
    friendConv.id,
    `与${FRIEND_NAME}的单聊`,
  );
  const groupMessagesBefore = await fetchAllMessages(
    lin.token,
    groupConv.id,
    `群聊「${GROUP_NAME}」`,
  );
  check(pairBaseline.length >= 1, `「${PAIR_NAME}」会话原本有 ${pairBaseline.length} 条历史`);

  // 给「林一 ↔ 苏晚」预置 3 条历史 + 1 条唯一关键词消息（放在最后，清空后搜索用）。
  const pairSeedContents = [
    `${historyPrefix}第 1 条：今天下班一起吃饭吗？`,
    `${historyPrefix}第 2 条：好呀，我想吃那家小馆。`,
    `${historyPrefix}第 3 条：那我订位，七点见。`,
  ];
  for (const [index, content] of pairSeedContents.entries()) {
    await sendText(lin.token, pairConv.id, content, `clear-e2e-pair-${stamp}-${index}`);
  }
  const keywordMessage = (
    await sendText(
      lin.token,
      pairConv.id,
      `还记得${keyword}那场电影吗`,
      `clear-e2e-pair-key-${stamp}`,
    )
  ).message;
  check(Boolean(keywordMessage?.id), `唯一关键词消息已发出（${keyword}）`);

  const pairExpectedTotal = pairBaseline.length + pairSeedContents.length + 1;
  const pairMessagesAfterSeed = await fetchAllMessages(
    lin.token,
    pairConv.id,
    `与${PAIR_NAME}的单聊`,
  );
  check(
    pairMessagesAfterSeed.length === pairExpectedTotal,
    `本人视角共有 ${pairMessagesAfterSeed.length} 条消息（期望 ${pairExpectedTotal}）`,
  );
  const pairMaxSeq = pairMessagesAfterSeed.at(-1)?.seq ?? 0;
  check(pairMaxSeq === keywordMessage.seq, `关键字消息是最后一条（seq=${pairMaxSeq}）`);

  // 对方（苏晚）视角：清空前 snapshot，用于清空后证明「完全没变」。
  const suBootBefore = await bootstrap(su.token);
  const suPairBefore = summarySnapshot(
    conversationById(suBootBefore, pairConv.id, "苏晚的苏晚会话"),
  );
  const suPairMessagesBefore = await fetchAllMessages(
    su.token,
    pairConv.id,
    "苏晚的苏晚会话",
  );
  check(
    suPairMessagesBefore.length === pairExpectedTotal,
    `对方（苏晚）清空前能看到全部 ${suPairMessagesBefore.length} 条消息`,
  );
  check(
    suPairMessagesBefore.at(-1)?.id === keywordMessage.id,
    "对方最后一条就是刚发的唯一关键词消息（summary 快照基线）",
  );

  // 群聊其他成员（苏晚 / 陈默）清空前快照。
  const suGroupBefore = summarySnapshot(
    conversationById(suBootBefore, groupConv.id, "苏晚的群会话"),
  );
  const chenBootBefore = await bootstrap(chen.token);
  const chenGroupBefore = summarySnapshot(
    conversationById(chenBootBefore, groupConv.id, "陈默的群会话"),
  );
  const linGroupBefore = summarySnapshot(
    conversationById(linBoot0, groupConv.id, "林一的群会话"),
  );
  const groupExpectedTotal = groupMessagesBefore.length;
  check(groupExpectedTotal >= 1, `群聊「${GROUP_NAME}」原本有 ${groupExpectedTotal} 条历史`);
  check(
    !linBoot0.conversations.some((item) => item.kind === "group" && item.id !== groupConv.id),
    "演示数据里只有一个群聊（后续断言对象唯一）",
  );

  // 清空前搜索基线：本人能命中、对方也能命中（对方命中在清空后还要再验一次）。
  const linHitsBefore = await searchMessagesApi(lin.token, keyword);
  check(
    linHitsBefore.hits.length === 1 &&
      linHitsBefore.hits[0].message.id === keywordMessage.id,
    "清空前：本人 API 搜索命中唯一关键词消息",
  );
  const suHitsBefore = await searchMessagesApi(su.token, keyword);
  check(
    suHitsBefore.hits.length >= 1 &&
      String(suHitsBefore.hits[0].snippet ?? "").includes(keyword),
    "清空前：对方 API 搜索同样命中（基线）",
  );

  /* ── 2. 桌面 1440×960：入口 / 取消 / 确认清空 ─────────────────────── */
  phase = "2. 桌面入口与确认框";
  console.log("\n── 2. 桌面 1440×960：入口 / 取消 / 确认清空 ──");
  browser = await chromium.launch({ headless: true });
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  contexts.push(desktopContext);
  await desktopContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const page = await desktopContext.newPage();
  trackPage(page, "desktop");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);

  // 2.1 清空前的主页搜索基线（证明「不再命中」不是伪命题）。
  await openPaletteWithKeyword(page, keyword);
  const baselineGroups = await paletteGroupTitles(page);
  check(
    baselineGroups.includes("聊天记录"),
    `清空前主页搜索出现「聊天记录」分组（实际 ${baselineGroups.join(" / ")}）`,
  );
  const baselineHit = page.locator('[data-testid="palette-message-item"]').first();
  await baselineHit.waitFor({ state: "visible", timeout: 6000 });
  check(
    (await baselineHit.getAttribute("data-message-id")) === keywordMessage.id,
    "主页搜索命中的正是预置的唯一关键词消息",
  );
  await closePalette(page);

  // 2.2 打开「林一 ↔ 苏晚」，确认历史已加载。
  await openConversation(page, PAIR_NAME);
  await waitForChatMessageCount(page, pairExpectedTotal);
  check(
    (await chatHeadName(page)) === PAIR_NAME,
    `已打开「${PAIR_NAME}」聊天页（${pairExpectedTotal} 条消息）`,
  );
  const previewBeforeCancel = await conversationPreview(page, PAIR_NAME);
  check(
    previewBeforeCancel.includes("清空验证关键词"),
    `清空前列表预览是最后一条消息（「${previewBeforeCancel}」）`,
  );

  // 2.3 「⋯」菜单入口。
  const menuItem = await openChatMenu(page);
  const menuItemText = oneLine(await menuItem.innerText());
  check(
    menuItemText.includes("清空聊天记录"),
    `「⋯」菜单出现「清空聊天记录」（「${menuItemText}」）`,
  );
  check(
    await menuItem.evaluate((node) => node.classList.contains("danger")),
    "「清空聊天记录」菜单项使用 danger（危险操作）样式",
  );
  await screenshot(page, "clear-chat-history-menu.png");
  // 收起菜单，交给下一段用「打开菜单 → 点项」的正常路径验证取消。
  await page.keyboard.press("Escape");
  await page
    .locator('[data-testid="menu-clear-history"]')
    .waitFor({ state: "hidden", timeout: 4000 });
  check(true, "Esc 收起「⋯」菜单");

  /* ── 3. 取消确认 → 什么都不变（含不产生清空请求）────────────────── */
  phase = "3. 取消确认";
  console.log("\n── 3. 取消确认：消息 / 预览不变、无清空请求 ──");
  const messageCountBeforeCancel = await chatMessageCount(page);
  const cancelResult = await clearViaMenu(page, { accept: false });
  check(
    cancelResult.dialog.type === "app-confirm",
    "点「清空聊天记录」先弹应用内确认框（D-03：不再是 window.confirm）",
  );
  check(
    cancelResult.nativeDialogCount === 0,
    "清空流程没有出现浏览器原生 confirm 对话框",
  );
  check(
    /清空/.test(cancelResult.dialog.message) &&
      /聊天记录/.test(cancelResult.dialog.message) &&
      cancelResult.dialog.message.includes(PAIR_NAME) &&
      /对方/.test(cancelResult.dialog.message),
    `确认框写明只影响自己的账号（「${oneLine(cancelResult.dialog.message)}」）`,
  );
  await sleep(400);
  check(
    (await chatMessageCount(page)) === messageCountBeforeCancel,
    "取消后聊天记录还在（消息条数不变）",
  );
  check(
    (await conversationPreview(page, PAIR_NAME)) === previewBeforeCancel,
    "取消后列表预览不变",
  );
  check(
    pageStateOf(page).clearRequests.length === cancelResult.clearRequestBefore,
    "取消确认不产生清空请求",
  );
  check(
    (await page.locator('[data-testid="menu-clear-history"]').count()) === 0,
    "取消后「⋯」菜单已经收起",
  );

  /* ── 4. 确认清空 → 空态 / 预览 / toast ────────────────────────────── */
  phase = "4. 确认清空";
  console.log("\n── 4. 确认清空：聊天页空态 / 列表预览 / toast ──");
  const clearResult = await clearViaMenu(page, { accept: true });
  check(
    clearResult.response?.status() === 200,
    `清空接口返回 HTTP ${clearResult.response?.status()}`,
  );
  const clearData = clearResult.data;
  check(
    Boolean(clearData) &&
      typeof clearData.cleared === "number" &&
      typeof clearData.clearedSeq === "number",
    "清空接口返回 cleared / clearedSeq 数字字段",
  );
  check(
    clearData.cleared === pairExpectedTotal,
    `cleared 等于该会话全部消息数（${clearData.cleared} / ${pairExpectedTotal}）`,
  );
  check(
    clearData.clearedSeq === pairMaxSeq,
    `clearedSeq 等于清空时的最大 seq（${clearData.clearedSeq} / ${pairMaxSeq}）`,
  );
  check(
    clearData.conversation?.lastMessage === null &&
      clearData.conversation?.unreadCount === 0,
    "接口返回的会话 summary 已清空（lastMessage=null / unreadCount=0）",
  );

  await waitForChatEmpty(page);
  check(
    (await page.locator('[data-testid="chat"]').count()) === 1,
    "清空后仍停留在该会话（会话没有关闭 / 没有退回未选中页）",
  );
  const emptyHint = await chatDayText(page);
  check(
    emptyHint.length > 0 && emptyHint !== "群聊开始了",
    `聊天页回到单聊开场空态（「${emptyHint}」）`,
  );
  check(
    (await page.locator(".history-more").count()) === 0 &&
      !(await messageScrollText(page)).includes("查看更早的消息"),
    "空态顶部没有「查看更早的消息」",
  );
  const toast = await toastText(page);
  check(
    toast === `已清空 ${clearData.cleared} 条聊天记录`,
    `toast 显示「${toast}」`,
  );
  await screenshot(page, "clear-chat-history.png");

  const previewAfterClear = await conversationPreview(page, PAIR_NAME);
  check(
    previewAfterClear === EMPTY_PREVIEW_TEXT && !previewAfterClear.includes(keyword),
    `列表预览清空为「${previewAfterClear}」`,
  );
  check(
    (await rowByName(page, PAIR_NAME).locator(".unread-badge").count()) === 0,
    "列表未读角标消失",
  );

  // 服务端持久化 + 本人视图。
  const linBootAfterClear = await bootstrap(lin.token);
  const linPairAfterClear = summarySnapshot(
    conversationById(linBootAfterClear, pairConv.id, "林一的苏晚会话"),
  );
  check(
    linPairAfterClear.clearedSeq === clearData.clearedSeq,
    `bootstrap：本人 clearedSeq 已持久化（${linPairAfterClear.clearedSeq}）`,
  );
  check(
    linPairAfterClear.lastMessageId === null && linPairAfterClear.unreadCount === 0,
    "bootstrap：本人 lastMessage=null、unreadCount=0",
  );
  const linPairMessagesAfter = await api(
    `/api/conversations/${encodeURIComponent(pairConv.id)}/messages`,
    { token: lin.token },
  );
  check(
    linPairMessagesAfter.messages.length === 0 && linPairMessagesAfter.hasMore === false,
    "本人 GET messages 为空且 hasMore=false",
  );

  /* ── 5. 刷新 / 从列表重新打开：仍然为空 ───────────────────────────── */
  phase = "5. 刷新持久化";
  console.log("\n── 5. 刷新 / 重新打开后仍然为空 ──");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(page);
  check(
    (await conversationPreview(page, PAIR_NAME)) === EMPTY_PREVIEW_TEXT,
    "刷新后列表预览仍为空（服务端已持久化）",
  );
  await openConversation(page, "文件传输助手");
  check(
    (await chatHeadName(page)).includes("文件传输助手"),
    "可以先切到其它会话（对照，证明不是页面坏了）",
  );
  await openConversation(page, PAIR_NAME);
  await waitForChatEmpty(page);
  check((await chatMessageCount(page)) === 0, "从列表重新打开苏晚会话仍是空态");
  check(
    !(await messageScrollText(page)).includes("查看更早的消息"),
    "重新打开后仍没有「查看更早的消息」",
  );

  /* ── 6. 对方账号视图完全不受影响 ──────────────────────────────────── */
  phase = "6. 对方视图";
  console.log("\n── 6. 对方账号（13800000002）视图不受影响 ──");
  const suBootAfter = await bootstrap(su.token);
  const suPairAfter = summarySnapshot(
    conversationById(suBootAfter, pairConv.id, "苏晚的苏晚会话"),
  );
  const suPairMessagesAfter = await fetchAllMessages(
    su.token,
    pairConv.id,
    "苏晚的苏晚会话",
  );
  check(
    suPairMessagesAfter.length === pairExpectedTotal,
    `对方仍能拿到全部 ${pairExpectedTotal} 条历史（实际 ${suPairMessagesAfter.length}）`,
  );
  check(
    suPairMessagesAfter.at(-1)?.id === keywordMessage.id,
    "对方最后一条仍是清空前那条唯一关键词消息",
  );
  check(
    suPairAfter.lastMessageId === suPairBefore.lastMessageId &&
      suPairAfter.lastMessageSeq === suPairBefore.lastMessageSeq &&
      suPairAfter.lastMessageContent === suPairBefore.lastMessageContent,
    "对方 summary 的 lastMessage 完全不变",
  );
  check(
    suPairAfter.unreadCount === suPairBefore.unreadCount &&
      suPairAfter.lastReadSeq === suPairBefore.lastReadSeq,
    "对方未读数 / 已读水位不变",
  );
  check(suPairAfter.clearedSeq === 0, "对方 clearedSeq 仍为 0（没有被清空）");

  /* ── 7. 清空后新消息照常收到，且只显示这一条 ───────────────────────── */
  phase = "7. 清空后新消息";
  console.log("\n── 7. 清空后对方发新消息：只显示这一条 ──");
  const newMessage = (
    await sendText(su.token, pairConv.id, newMessageText, `clear-e2e-new-${stamp}`)
  ).message;
  check(Boolean(newMessage?.id), `对方通过 API 发出新消息（${newMessageText}）`);
  await page.waitForFunction(
    (text) => {
      const rows = document.querySelectorAll(".message-scroll [data-message-id]");
      const scroll = document.querySelector(".message-scroll");
      return rows.length === 1 && (scroll?.textContent ?? "").includes(text);
    },
    newMessageText,
    { timeout: 10000 },
  );
  check((await chatMessageCount(page)) === 1, "页面只显示这一条新消息（旧记录不会回来）");
  check(
    (await messageScrollText(page)).includes(newMessageText) &&
      !(await messageScrollText(page)).includes("清空验证关键词"),
    "新消息内容显示正确，且没有已清空的关键词消息残留",
  );
  check(
    (await page.locator(".history-more").count()) === 0,
    "新消息到达后仍然没有「查看更早的消息」",
  );
  check(
    (await conversationPreview(page, PAIR_NAME)).includes("清空后的新消息"),
    "列表预览更新为最新一条新消息",
  );

  /* ── 8. 搜索：本人不再命中，对方仍命中 ────────────────────────────── */
  phase = "8. 搜索";
  console.log("\n── 8. 搜索：本人不再命中、对方仍命中 ──");
  const linHitsAfter = await searchMessagesApi(lin.token, keyword);
  check(
    linHitsAfter.hits.length === 0,
    `本人 API 搜索不再命中（实际 ${linHitsAfter.hits.length} 条）`,
  );
  const suHitsAfter = await searchMessagesApi(su.token, keyword);
  check(
    suHitsAfter.hits.length >= 1 &&
      String(suHitsAfter.hits[0].snippet ?? "").includes(keyword),
    "对方 API 搜索仍能命中并带关键词摘要",
  );

  await openPaletteWithKeyword(page, keyword);
  const afterGroups = await paletteGroupTitles(page);
  check(
    !afterGroups.includes("聊天记录"),
    `主页搜索不再出现「聊天记录」分组（实际 ${afterGroups.join(" / ") || "（空）"}）`,
  );
  check(
    (await page.locator('[data-testid="palette-message-item"]').count()) === 0,
    "主页搜索不再出现聊天记录结果行",
  );
  const paletteEmpty = page.locator('[data-testid="palette-empty"]');
  await paletteEmpty.waitFor({ state: "visible", timeout: 6000 });
  check(
    oneLine(await paletteEmpty.innerText()).includes(keyword),
    "搜索落到空态并回显关键词",
  );
  const paletteCount = oneLine(
    await page.locator('[data-testid="palette-count"]').innerText(),
  );
  check(paletteCount === "0 个结果", `页脚显示「${paletteCount}」`);
  await closePalette(page);

  /* ── 9. 多标签同步：A 清空 → B 2 秒内变空态 ───────────────────────── */
  phase = "9. 多标签同步";
  console.log("\n── 9. 多标签同步（林一 ↔ 陈默）──");
  // 先给「林一 ↔ 陈默」预置 3 条新消息，保证两个页面都有可清空的内容。
  for (let index = 0; index < 3; index += 1) {
    await sendText(
      lin.token,
      friendConv.id,
      `多端同步消息${stamp}-${index + 1}`,
      `clear-e2e-sync-${stamp}-${index}`,
    );
  }
  const friendExpectedTotal = friendBaseline.length + 3;
  await openConversation(page, FRIEND_NAME);
  await waitForChatMessageCount(page, friendExpectedTotal);
  check(
    (await chatHeadName(page)) === FRIEND_NAME,
    `页面 A 打开「${FRIEND_NAME}」会话（${friendExpectedTotal} 条消息）`,
  );

  const pageB = await desktopContext.newPage();
  trackPage(pageB, "desktop-b");
  await pageB.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(pageB);
  await openConversation(pageB, FRIEND_NAME);
  await waitForChatMessageCount(pageB, friendExpectedTotal);
  check(
    (await chatMessageCount(pageB)) === friendExpectedTotal,
    `页面 B（同一账号第二个标签）也加载到 ${friendExpectedTotal} 条消息`,
  );

  const syncStartedAt = Date.now();
  const syncClear = await clearViaMenu(page, { accept: true });
  check(
    syncClear.data?.cleared === friendExpectedTotal,
    `页面 A 清空陈默会话，cleared=${syncClear.data?.cleared}（期望 ${friendExpectedTotal}）`,
  );
  try {
    await waitForChatEmpty(pageB, 2500);
  } catch {
    throw new Error("多标签同步超时：页面 B 在 2.5s 内没有变成空态");
  }
  const syncElapsed = Date.now() - syncStartedAt;
  check(
    syncElapsed <= 2000,
    `页面 B 在 ${syncElapsed}ms 内同步变空态（≤2000ms）`,
  );
  check((await chatMessageCount(pageB)) === 0, "页面 B 没有残留消息");
  check(
    !(await messageScrollText(pageB)).includes("查看更早的消息"),
    "页面 B 也没有「查看更早的消息」",
  );
  await waitForChatEmpty(page);
  check(true, "页面 A 自己也是空态");

  // 幂等：没有新消息时再清空 → 200 / cleared=0 / clearedSeq 不变 / 专属 toast。
  const idempotentClear = await clearViaMenu(pageB, { accept: true });
  check(
    idempotentClear.response?.status() === 200 && idempotentClear.data?.cleared === 0,
    `没有新消息时再次清空：HTTP ${idempotentClear.response?.status()}、` +
      `cleared=${idempotentClear.data?.cleared}`,
  );
  check(
    idempotentClear.data?.clearedSeq === syncClear.data?.clearedSeq,
    "再次清空 clearedSeq 不变（幂等）",
  );
  const idempotentToast = await toastText(pageB);
  check(
    idempotentToast === "没有可清空的聊天记录",
    `再次清空 toast 为「${idempotentToast}」`,
  );
  check((await chatMessageCount(pageB)) === 0, "再次清空后页面 B 仍是空态");
  await pageB.close();

  // B 的侧栏预览也同步清空（同一份 bootstrap 权威数据）。
  check(
    (await conversationPreview(page, FRIEND_NAME)) === EMPTY_PREVIEW_TEXT,
    "页面 A 的侧栏预览同步清空",
  );

  /* ── 10. 群聊：可清空、不退出群、其他成员不受影响 ─────────────────── */
  phase = "10. 群聊";
  console.log(`\n── 10. 群聊「${GROUP_NAME}」──`);
  await openConversation(page, GROUP_NAME);
  await waitForChatMessageCount(page, groupExpectedTotal);
  check(
    (await page.locator(".chat.is-group").count()) === 1,
    `打开的是群聊「${GROUP_NAME}」（.chat.is-group）`,
  );
  check(
    (await page.locator(".chat-head .group-chip").count()) === 1,
    "群聊头部有群聊标记",
  );

  const groupClear = await clearViaMenu(page, { accept: true });
  check(
    groupClear.menuText.includes("清空聊天记录"),
    "群聊「⋯」菜单同样出现「清空聊天记录」",
  );
  check(
    /清空/.test(groupClear.dialog.message) &&
      groupClear.dialog.message.includes(GROUP_NAME),
    `群聊确认框用群名（「${oneLine(groupClear.dialog.message)}」）`,
  );
  const groupClearData = groupClear.data;
  check(
    groupClearData?.cleared === groupExpectedTotal,
    `群聊 cleared=${groupClearData?.cleared}（期望 ${groupExpectedTotal}）`,
  );
  const groupMaxSeq = groupMessagesBefore.at(-1)?.seq ?? 0;
  check(
    groupClearData?.clearedSeq === groupMaxSeq,
    `群聊 clearedSeq=${groupClearData?.clearedSeq}（期望 ${groupMaxSeq}）`,
  );
  const groupToast = await toastText(page);
  check(
    groupToast === `已清空 ${groupClearData.cleared} 条聊天记录`,
    `群聊 toast 显示「${groupToast}」`,
  );
  await waitForChatEmpty(page);
  const groupEmptyHint = await chatDayText(page);
  check(
    groupEmptyHint === "群聊开始了",
    `群聊空态显示「${groupEmptyHint}」`,
  );
  check(
    (await page.locator(".history-more").count()) === 0 &&
      !(await messageScrollText(page)).includes("查看更早的消息"),
    "群聊空态没有「查看更早的消息」",
  );

  // 本人：会话还在、没退群、预览/未读清空。
  const linBootAfterGroup = await bootstrap(lin.token);
  const linGroupAfter = summarySnapshot(
    conversationById(linBootAfterGroup, groupConv.id, "林一的群会话"),
  );
  check(true, "清空后群会话仍在本人 bootstrap 列表里（没有退出群）");
  check(
    linGroupAfter.clearedSeq === groupClearData.clearedSeq,
    `本人群会话 clearedSeq=${linGroupAfter.clearedSeq} 已持久化`,
  );
  check(
    linGroupAfter.lastMessageId === null && linGroupAfter.unreadCount === 0,
    "本人群会话 lastMessage=null、unreadCount=0",
  );
  check(
    linGroupAfter.memberCount === linGroupBefore.memberCount,
    `群成员数不变（${linGroupAfter.memberCount}）`,
  );
  const linGroupInfo = await groupInfo(lin.token, groupConv.id);
  check(
    Array.isArray(linGroupInfo?.members) &&
      linGroupInfo.members.some((member) => member.id === lin.user.id),
    "群信息里仍有林一（确实没有退出群聊）",
  );
  const linGroupMessagesAfter = await api(
    `/api/conversations/${encodeURIComponent(groupConv.id)}/messages`,
    { token: lin.token },
  );
  check(
    linGroupMessagesAfter.messages.length === 0 &&
      linGroupMessagesAfter.hasMore === false,
    "本人 GET 群消息为空且 hasMore=false",
  );

  // 其他成员：消息、未读、已读、summary 全部不受影响。
  const suGroupMessagesAfter = await fetchAllMessages(
    su.token,
    groupConv.id,
    "苏晚的群会话",
  );
  const chenGroupMessagesAfter = await fetchAllMessages(
    chen.token,
    groupConv.id,
    "陈默的群会话",
  );
  check(
    suGroupMessagesAfter.length === groupExpectedTotal &&
      chenGroupMessagesAfter.length === groupExpectedTotal,
    `苏晚 / 陈默 仍能看到全部 ${groupExpectedTotal} 条群消息`,
  );
  const suBootAfterGroup = await bootstrap(su.token);
  const suGroupAfter = summarySnapshot(
    conversationById(suBootAfterGroup, groupConv.id, "苏晚的群会话"),
  );
  const chenBootAfterGroup = await bootstrap(chen.token);
  const chenGroupAfter = summarySnapshot(
    conversationById(chenBootAfterGroup, groupConv.id, "陈默的群会话"),
  );
  check(
    suGroupAfter.lastMessageId === suGroupBefore.lastMessageId &&
      suGroupAfter.lastMessageContent === suGroupBefore.lastMessageContent &&
      suGroupAfter.unreadCount === suGroupBefore.unreadCount &&
      suGroupAfter.lastReadSeq === suGroupBefore.lastReadSeq,
    "苏晚的群会话 summary（lastMessage / 未读 / 已读）不变",
  );
  check(
    chenGroupAfter.lastMessageId === chenGroupBefore.lastMessageId &&
      chenGroupAfter.lastMessageContent === chenGroupBefore.lastMessageContent &&
      chenGroupAfter.unreadCount === chenGroupBefore.unreadCount &&
      chenGroupAfter.lastReadSeq === chenGroupBefore.lastReadSeq,
    "陈默的群会话 summary（lastMessage / 未读 / 已读）不变",
  );
  check(
    suGroupAfter.clearedSeq === 0 && chenGroupAfter.clearedSeq === 0,
    "其他成员的群 clearedSeq 仍为 0（没有被清空）",
  );

  /* ── 11. 手机 390×844：菜单 / 确认 / 空态 / 无横向溢出 ─────────────── */
  phase = "11. 手机";
  console.log("\n── 11. 手机 390×844 ──");
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  contexts.push(mobileContext);
  await mobileContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const mobile = await mobileContext.newPage();
  trackPage(mobile, "mobile");
  await mobile.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(mobile);
  check(await rowByName(mobile, PAIR_NAME).isVisible(), "手机上能看到会话列表");
  check(await noHorizontalOverflow(mobile), "手机会话列表无横向溢出");

  await openConversation(mobile, PAIR_NAME, { mobile: true });
  await waitForChatMessageCount(mobile, 1);
  check(
    (await chatMessageCount(mobile)) === 1 &&
      (await messageScrollText(mobile)).includes(newMessageText),
    "手机打开苏晚会话，只剩清空后收到的那一条新消息",
  );
  check(await noHorizontalOverflow(mobile), "手机聊天页无横向溢出");

  const mobileMore = mobile.locator('.chat-actions button[aria-label="更多"]').first();
  await mobileMore.waitFor({ state: "visible", timeout: 8000 });
  await mobileMore.tap();
  const mobileClearItem = mobile.locator('[data-testid="menu-clear-history"]').first();
  await mobileClearItem.waitFor({ state: "visible", timeout: 6000 });
  check(true, "手机「⋯」菜单能点开并出现「清空聊天记录」");
  // 2026-11-13 M-05：手机「⋯」菜单从右上 popover 改成底部 Action Sheet。
  const sheetBox = await mobile
    .locator('[data-testid="chat-more-sheet"]')
    .first()
    .boundingBox();
  check(
    Boolean(sheetBox) &&
      sheetBox.x >= -1 &&
      sheetBox.x + sheetBox.width <= 390 + 1,
    `手机端菜单（底部 Sheet）没有溢出视口（x=${sheetBox?.x?.toFixed(1)}，宽=${sheetBox?.width?.toFixed(1)}）`,
  );

  const mobileClear = await clickClearItem(mobile, mobileClearItem, { accept: true });
  check(
    mobileClear.response?.status() === 200 && mobileClear.data?.cleared === 1,
    `手机清空返回 200、cleared=${mobileClear.data?.cleared}`,
  );
  const mobileToast = await toastText(mobile);
  check(
    mobileToast === "已清空 1 条聊天记录",
    `手机 toast 显示「${mobileToast}」`,
  );
  await waitForChatEmpty(mobile);
  const mobileEmptyHint = await chatDayText(mobile);
  check(
    mobileEmptyHint.length > 0 && mobileEmptyHint !== "群聊开始了",
    `手机聊天页空态可用（「${mobileEmptyHint}」）`,
  );
  check(await noHorizontalOverflow(mobile), "手机空态无横向溢出");
  await screenshot(mobile, "clear-chat-history-mobile.png");

  // 手机返回列表：预览同样清空、无溢出。
  await mobile.locator('.chat-head button[aria-label="返回"]').first().tap();
  await mobile.waitForFunction(
    () => !document.querySelector(".app-shell")?.classList.contains("chat-open"),
    undefined,
    { timeout: 8000 },
  );
  const mobilePreview = await conversationPreview(mobile, PAIR_NAME);
  check(
    mobilePreview === EMPTY_PREVIEW_TEXT,
    `手机返回列表后预览同样清空（「${mobilePreview}」）`,
  );
  check(await noHorizontalOverflow(mobile), "手机列表页无横向溢出");
  await mobileContext.close();

  /* ── 12. 全程 0 pageerror / console error ─────────────────────────── */
  phase = "12. 零报错";
  console.log("\n── 12. 零报错 + 截图 ──");
  check(
    shots.includes("shots/clear-chat-history.png") &&
      shots.includes("shots/clear-chat-history-mobile.png"),
    "关键截图已生成（桌面空态 + 手机空态）",
  );
  check(
    errors.length === 0,
    `全程 0 条 pageerror / console error（忽略 favicon / WebSocket 噪声，实际 ${errors.length} 条）` +
      (errors.length ? `：\n${errors.slice(0, 10).join("\n")}` : ""),
  );
} catch (error) {
  failure = error;
  console.error(`\n✘ 检查失败（阶段：${phase}）：${error.message}`);
  console.error(`  失败前已通过 ${checks.length} 项检查`);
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
