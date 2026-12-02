/**
 * 「转聊天记录（合并转发）」端到端回归（契约：`.cache/chat-record-contract.md` §5）。
 *
 * 覆盖：
 *  1. 数据准备：林一 ↔ 苏晚会话里由 API 补 3 条可辨认消息（林一文字 / 苏晚图片 / 林一文字），
 *     图片先走 POST /api/conversations/:id/media 真实上传 1×1 PNG，再发 image 消息；
 *  2. 桌面 1440×960（林一）：聊天页「⋯」→ 多选消息 → 勾选这 3 条 → 底部「转聊天记录」→
 *     目标选择器（标题「转发聊天记录」）里选「陈默」→ 确认；断言请求 URL 是
 *     `/messages/forward-record`、HTTP 200、请求体 messageIds/targetConversationIds 正确、
 *     返回 1 条 type=chat_record 消息且 content 结构（标题 / 3 entry / 发送者 / 图片 mediaId 已复制）正确；
 *     断言 toast「已把 3 条消息转成聊天记录…」、退出多选；
 *  3. 列表预览：林一 + 陈默两侧的会话列表都出现「［聊天记录］林一和苏晚的聊天记录」；
 *  4. 陈默视角（页面在转发前就已打开，验证 WS 实时到达）：聊天页出现同一张卡片
 *     （标题 / 3 行「发送者：内容」/「共 3 条」/「查看全部」），DOM 里卡片挂在那条 chat_record 消息下；
 *  5. 查看器（ChatRecordModal）：3 条 entry、发送者依次 林一/苏晚/林一、每条时间形如 HH:MM 且可见、
 *     按天分组（今天）、文字内容正确、图片真实加载（img naturalWidth/Height > 0、无 .media-error）；
 *  6. 快照语义：苏晚 API 撤回原图片消息后，原图接口 404、原消息变成「已撤回」，
 *     但陈默刷新页面重新打开记录时仍是 3 条原文/原图，图片仍能加载（服务端复制的新 mediaId 仍 200）；
 *  7. 手机 390×844（陈默）：打开查看器，页脚「关闭」可见且在视口内、内容区可滚动
 *     （overflow-y 允许滚动，超出时能滚到底）、无横向溢出；抓手机截图；
 *  8. 全程 0 条 pageerror / console error（忽略 favicon 与 WebSocket 噪声）；
 *  9. 截图：shots/chat-record-card.png（陈默聊天页卡片）、shots/chat-record-viewer.png（桌面查看器）、
 *     shots/chat-record-mobile.png（手机查看器）。
 *
 * 为什么自带服务生命周期：本功能要写 chat_record 消息、复制媒体文件，绝不能碰用户正在使用的
 * 8787 / .data/paopao.db。脚本默认自己 spawn 独立服务（端口 18981 + 全新 SQLite 库 + 独立静态产物），
 * 跑完 SIGTERM 关掉；对已有独立验证服务跑时设 CHAT_RECORD_E2E_EXTERNAL_SERVER=1。
 *
 * 并发提醒：仓库里可能有其它会话在改源码 / 构建 dist，所以本脚本只构建到
 * `.cache/chat-record-e2e-dist`，绝不写 dist/、不 deploy、不重启 8787。
 * 如果构建出来的页面整体布局坏掉（例如聊天气泡塌成 0 高、多选行点不到），先检查
 * app/src/miniapps.css 里的 `.bubble-art` 是否又和聊天气泡材质类名撞了（历史上发生过一次），
 * 这是源码问题，不是本脚本问题。
 *
 * Usage：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-chat-record.mjs
 *
 * 可选环境变量：
 *   CHAT_RECORD_E2E_PORT=18981             独立服务端口
 *   CHAT_RECORD_E2E_DB_PATH=...            独立 SQLite 路径（默认 .data/chat-record-e2e.db）
 *   CHAT_RECORD_E2E_STATIC_DIR=...         独立静态产物（默认 .cache/chat-record-e2e-dist）
 *   CHAT_RECORD_E2E_EXTERNAL_SERVER=1      不 spawn，直接连 CHAT_RECORD_E2E_BASE_URL / BASE_URL
 *   CHAT_RECORD_E2E_REBUILD=1              强制重新构建静态产物
 *   CHAT_RECORD_E2E_SKIP_BUILD=1           不构建，直接用已有 CHAT_RECORD_E2E_STATIC_DIR
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.CHAT_RECORD_E2E_PORT ?? 18981);
const externalServer = process.env.CHAT_RECORD_E2E_EXTERNAL_SERVER === "1";
const base = (
  process.env.CHAT_RECORD_E2E_BASE_URL ??
  process.env.BASE_URL ??
  `http://127.0.0.1:${PORT}`
).replace(/\/$/, "");
const shotsDir = "shots";
const demoCode = "123456";
const staticDir = path.resolve(
  process.env.CHAT_RECORD_E2E_STATIC_DIR ?? ".cache/chat-record-e2e-dist",
);
const dbPath = path.resolve(
  process.env.CHAT_RECORD_E2E_DB_PATH ?? ".data/chat-record-e2e.db",
);
const logDir = path.resolve(".cache/chat-record-e2e-logs");
const serverLogPath = path.join(logDir, "server.log");
const rebuild = process.env.CHAT_RECORD_E2E_REBUILD === "1";
const skipBuild = process.env.CHAT_RECORD_E2E_SKIP_BUILD === "1";

/** 演示账号：林一 / 苏晚 / 陈默（种子数据固定，见 server/src/db.ts 的 seedIfEmpty）。 */
const DEMO = {
  lin: { phone: "13800000001", name: "林一" },
  su: { phone: "13800000002", name: "苏晚" },
  chen: { phone: "13800000003", name: "陈默" },
};
const PAIR_NAME = "苏晚";
const TARGET_NAME = "陈默";
/** 单聊记录标题：`我名和对方名的聊天记录`（服务端 chatRecordTitleFor）。 */
const RECORD_TITLE = "林一和苏晚的聊天记录";
/** Sidebar.preview 对 chat_record 的固定前缀。 */
const RECORD_PREVIEW_TEXT = `［聊天记录］${RECORD_TITLE}`;
const TARGET_MAX = 1;

/**
 * 12×20 竖版渐变 PNG（535 字节，紫蓝 → 洋红，左上一点高光）：
 * 真实图片字节，既能通过服务端 looksLikeMime 的 magic bytes 校验，浏览器也能解码，
 * 而且截图里能一眼看出「图片真的加载出来了」，不是一块占位色。
 */
const RECORD_IMAGE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAwAAAAUCAYAAAC58NwRAAAB3klEQVR42pWI20vTcRxAv/9QBBFEEEF0M6MV5uzmz27bQlvG0rlSdMvEqViugaS2h5YGzQZNnWxMXc1tKihoQQyJSQaNEhSs6C4nPr9BLz39Hg6Hc9TNBmhuAk8L3HYXLS2/zvEbe81XrJfXqaos6ChvE3R7wNcG/vaipeV76n9w69omDusnqrVVbGdXUL3NWwTaINgJQ91FS8u/1/CN9toNWmwFnFqe66dyqKD7JyEvjPRA1F+0tPx+1ya+2o902N7h1nK4zIuocMsXxr1/mOqBmT50S8sfdK4xYF/Fb1mm89wSnrJZ1GjjGonWz0x3/SJ7d0u3tPzhG+8JVi/Tf/EVvtNzdJx4iYrVrZBs/EDavcZM67puafkRe46nlkUeVc7y4GSS+8fiqIT9NS8cOdLOt2Rded3S8ses84SrMgxVTBIwRek/OoKavJQmdWWOTM082asLuqXlx7QkkYoYoeMRHpeEdNTUmSgpLU76fILMhQnd0vLj5c8ZNYUIlwwyfCioo5KmJ0yXhciUPyNrDuuWlp8oDTJ+MMDY/oF/qOSBXlKH+0gfGSBT+lC3tPyJff7/UJm9XRhBLey5gxHUm91NGEHld9VjBFXYaccIamOHBSOo79s1jKDYZsYIfwGcx5Dq9gN4PAAAAABJRU5ErkJggg==",
  "base64",
);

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

function arraysEqual(left, right) {
  return (
    Array.isArray(left) &&
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

/**
 * 过滤浏览器自身的无害噪声：缺 favicon 的 404 + WebSocket 断开 / 重连的浏览器告警
 *（和 scripts/test-clear-history.mjs 同一份过滤策略；本地验证服务时这是预期噪声）。
 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  return /websocket/i.test(text) || /websocket/i.test(url);
}

/**
 * 每个页面的测试钩子：pageerror / console error 收集、转发记录请求记录。
 * 请求记录用来证明「点一次确认只发一次 forward-record 请求」，不会重复提交。
 */
const pageStates = new WeakMap();

function pageStateOf(page) {
  const state = pageStates.get(page);
  if (!state) throw new Error("页面没有注册 trackPage()，无法读取请求记录");
  return state;
}

function trackPage(page, label) {
  const state = {
    label,
    forwardRecordRequests: [],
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
      if (new URL(request.url()).pathname.endsWith("/messages/forward-record")) {
        state.forwardRecordRequests.push({
          url: request.url(),
          body: request.postDataJSON?.(),
        });
      }
    } catch {
      // 非法 URL 不可能是转发记录请求。
    }
  });
  return state;
}

async function screenshot(page, file, { wait = 900 } = {}) {
  const shotPath = `${shotsDir}/${file}`;
  // 查看器有 Modal 变形动画（liquid 展开 + 内容淡入），卡片刚插进消息列表也可能正在滚动落位，
  // 等动画落定再截图，否则会拍到半透明的中间帧。
  await page.waitForTimeout(wait);
  await page.screenshot({ path: shotPath, fullPage: false });
  shots.push(shotPath);
  console.log(`  📸 ${shotPath}`);
}

/* ══════════════════════════ 安全红线 ══════════════════════════ */

/** 绝不碰用户正在用的演示环境：8787 端口 / .data/paopao.db。 */
function assertSafeTarget() {
  if (PORT === 8787 || /:8787(?:\/|$)/.test(base)) {
    throw new Error(
      `拒绝在 8787 线上服务上运行 E2E（当前 base=${base}，请用独立端口 18981）`,
    );
  }
  if (dbPath === path.resolve(".data/paopao.db")) {
    throw new Error(
      "拒绝使用 .data/paopao.db（请用独立的 .data/chat-record-e2e.db）",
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
        "（改过源码请 CHAT_RECORD_E2E_REBUILD=1 或先跑 BUILD_OUT=… node scripts/build.mjs）",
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

/** 上传一张真实 PNG 到指定会话；返回服务端 media 记录（含 id）。 */
async function uploadImage(token, conversationId, buffer, name) {
  const response = await fetch(
    `${base}/api/conversations/${encodeURIComponent(conversationId)}/media?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "image/png",
      },
      body: buffer,
    },
  );
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.media?.id) {
    throw new Error(`上传图片失败 ${response.status}: ${JSON.stringify(data)}`);
  }
  return data.media;
}

/** 发任意类型消息；返回创建出来的 message。 */
async function sendMessage(token, conversationId, body) {
  const data = await api(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { method: "POST", token, body },
  );
  if (!data?.message?.id) {
    throw new Error(`发消息失败：${JSON.stringify(data)}`);
  }
  return data.message;
}

function sendText(token, conversationId, content, clientMsgId) {
  return sendMessage(token, conversationId, { content, clientMsgId });
}

function sendImage(token, conversationId, mediaId, clientMsgId) {
  return sendMessage(token, conversationId, {
    type: "image",
    content: JSON.stringify({ mediaId, width: 12, height: 20 }),
    clientMsgId,
  });
}

function recallMessage(token, messageId) {
  return api(`/api/messages/${encodeURIComponent(messageId)}/recall`, {
    method: "POST",
    token,
  });
}

/** 直接 GET /api/media/:id（带登录态），返回状态码 + content-type；body 会被读完释放连接。 */
async function mediaRaw(token, mediaId) {
  const response = await fetch(`${base}/api/media/${encodeURIComponent(mediaId)}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(10000),
  });
  await response.arrayBuffer().catch(() => undefined);
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
  };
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

/** chat_record 消息 content 解析（脚本自带的宽松版，用来断言服务端快照结构）。 */
function parseRecordContent(message, label = "记录消息") {
  if (!message || message.type !== "chat_record") {
    throw new Error(`${label} 不是 chat_record 类型：${JSON.stringify(message)?.slice(0, 300)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(message.content);
  } catch (error) {
    throw new Error(`${label} 的 content 不是合法 JSON：${error.message}`);
  }
  if (!parsed || !Array.isArray(parsed.entries)) {
    throw new Error(`${label} 的 content 缺少 entries：${String(message.content).slice(0, 300)}`);
  }
  return parsed;
}

function mediaIdOfEntry(entry) {
  try {
    return String(JSON.parse(entry.content)?.mediaId ?? "");
  } catch {
    return "";
  }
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

async function chatMessageCount(page) {
  return page.locator(".message-scroll [data-message-id]").count();
}

async function waitForChatMessageCount(page, expected, timeout = 15000) {
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll(".message-scroll [data-message-id]").length === count,
    expected,
    { timeout },
  );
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

async function modalTitle(page) {
  return oneLine(await page.locator(".modal-head h2").first().innerText());
}

async function modalSubtitle(page) {
  const node = page.locator(".modal-head p").first();
  if ((await node.count()) === 0) return "";
  return oneLine(await node.innerText());
}

async function noHorizontalOverflow(page) {
  return page.evaluate(() => {
    const documentElement = document.documentElement;
    return documentElement.scrollWidth <= documentElement.clientWidth + 1;
  });
}

/** 等某个 <img> 真实解码成功（naturalWidth / naturalHeight 都 > 0）。 */
async function waitImageLoaded(page, selector, timeout = 15000) {
  await page.waitForFunction(
    (sel) => {
      const image = document.querySelector(sel);
      return Boolean(
        image && image.complete && image.naturalWidth > 0 && image.naturalHeight > 0,
      );
    },
    selector,
    { timeout },
  );
  return page.locator(selector).first();
}

/* ── 「⋯」菜单 / 多选 / 转聊天记录 ─────────────────────────────────── */

async function openMultiSelect(page) {
  const more = page.locator('.chat-actions button[aria-label="更多"]').first();
  await more.waitFor({ state: "visible", timeout: 8000 });
  await more.click({ timeout: 8000 });
  const item = page.locator('[data-testid="menu-multi-select"]').first();
  await item.waitFor({ state: "visible", timeout: 6000 });
  await item.click({ timeout: 8000 });
  const bar = page.locator('[data-testid="message-select-bar"]');
  await bar.waitFor({ state: "visible", timeout: 8000 });
  return bar;
}

/**
 * 在多选模式下点选一条消息。
 *
 * 多选点击层 `.message-select-hit` 是 position:absolute; inset:0 盖在整条消息上，正常点击是可见的；
 * 如果它「不可见」，通常意味着上层样式把消息气泡高度压成 0（历史上是 miniapps.css 的
 * `.bubble-art` 撞了聊天气泡材质类名），这里打印完整几何诊断，方便一眼看出是源码样式事故。
 */
async function selectMessageRow(page, messageId) {
  const row = page.locator(`[data-testid="message-select-row-${messageId}"]`).first();
  try {
    await row.waitFor({ state: "visible", timeout: 8000 });
    await row.scrollIntoViewIfNeeded();
    await row.click({ timeout: 8000 });
  } catch (error) {
    const diagnostics = await page
      .evaluate((id) => {
        const measure = (element) => {
          if (!element) return null;
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            rect: [rect.x, rect.y, rect.width, rect.height],
            display: style.display,
            visibility: style.visibility,
            opacity: style.opacity,
            height: style.height,
            overflow: style.overflow,
          };
        };
        const node = document.querySelector(`[data-testid="message-select-row-${id}"]`);
        return {
          row: measure(node),
          wrap: measure(node?.parentElement ?? null),
          unit: measure(node?.parentElement?.parentElement ?? null),
          bubble: measure(
            node?.parentElement?.querySelector?.(".message-bubble") ??
              node?.closest?.(".message-select-wrap")?.querySelector?.(".message-bubble") ??
              null,
          ),
          scroll: measure(document.querySelector(".message-scroll")),
        };
      }, messageId)
      .catch(() => null);
    throw new Error(
      `点击多选行失败（${messageId}）：${error.message}\n  几何诊断：` +
        `${JSON.stringify(diagnostics)}\n  提示：若消息气泡 height=0，先检查 app/src/miniapps.css 的 .bubble-art 类名冲突`,
    );
  }
  return row;
}

/** 点底部「转聊天记录」，等目标选择器出现；返回 dialog locator。 */
async function openRecordShareDialog(page) {
  const button = page.locator('[data-testid="message-select-chat-record"]').first();
  await button.waitFor({ state: "visible", timeout: 8000 });
  await button.click({ timeout: 8000 });
  const dialog = page.locator('[data-testid="message-forward-dialog"]').first();
  await dialog.waitFor({ state: "visible", timeout: 10000 });
  return dialog;
}

function isForwardRecordResponse(response) {
  if (response.request().method() !== "POST") return false;
  try {
    return new URL(response.url()).pathname.endsWith("/messages/forward-record");
  } catch {
    return false;
  }
}

/** 点目标会话行（按会话名过滤：[data-testid^="message-forward-target-"] 的行文字包含名字）。 */
async function pickForwardTarget(page, name) {
  const target = page
    .locator('[data-testid^="message-forward-target-"]')
    .filter({ hasText: name })
    .first();
  await target.waitFor({ state: "visible", timeout: 8000 });
  await target.click({ timeout: 8000 });
  return target;
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;
let failure = null;
const contexts = [];
const stamp = Date.now().toString(36).slice(-6);

/** 3 条可辨认消息：林一文字 → 苏晚图片 → 林一文字（发送者顺序 林一/苏晚/林一）。 */
const RECORD_TEXTS = {
  first: `记录验证甲${stamp}：晚晚，把今天这段聊天存一下。`,
  last: `记录验证丙${stamp}：好，已经存好了。`,
};
const IMAGE_FILE_NAME = `record-e2e-${stamp}.png`;
const EXPECTED_PREVIEW_LINES = [
  `林一：${RECORD_TEXTS.first}`,
  "苏晚：[图片]",
  `林一：${RECORD_TEXTS.last}`,
];
const EXPECTED_SENDERS = ["林一", "苏晚", "林一"];

console.log(`\n转聊天记录 E2E · 目标服务 ${base}\n`);

try {
  assertSafeTarget();

  /* ── 0. 独立服务 / 构建 / 登录 ─────────────────────────────────────── */
  phase = "0. 启动独立服务";
  console.log("── 0. 独立服务与账号 ──");
  if (externalServer) {
    if (!(await isServerUp(base))) {
      throw new Error(`CHAT_RECORD_E2E_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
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
  check(su.user.name === DEMO.su.name, `演示账号${DEMO.su.name}（对方/原图作者）登录成功`);
  check(chen.user.name === DEMO.chen.name, `演示账号${DEMO.chen.name}（转发目标）登录成功`);

  /* ── 1. 预置数据：3 条消息（含真实上传的图片）─────────────────────── */
  phase = "1. 预置消息";
  console.log("\n── 1. 预置 3 条可辨认消息（林一文字 / 苏晚图片 / 林一文字）──");
  const linBoot = await bootstrap(lin.token);
  const pairConv = mustFindConversation(
    linBoot,
    (item) => item.kind === "direct" && item.peer.name.includes(PAIR_NAME),
    `与${PAIR_NAME}的单聊`,
  );
  const targetConv = mustFindConversation(
    linBoot,
    (item) => item.kind === "direct" && item.peer.name.includes(TARGET_NAME),
    `与${TARGET_NAME}的单聊`,
  );
  check(true, `找到与${PAIR_NAME}的单聊会话（${pairConv.id}）`);
  check(true, `找到与${TARGET_NAME}的单聊会话（${targetConv.id}）`);

  const pairBaseline = await fetchAllMessages(lin.token, pairConv.id, `与${PAIR_NAME}的单聊`);
  check(pairBaseline.length >= 4, `「${PAIR_NAME}」会话原本有 ${pairBaseline.length} 条种子消息`);
  const chenBaseline = await fetchAllMessages(
    chen.token,
    targetConv.id,
    `${DEMO.chen.name}与林一的单聊`,
  );
  check(chenBaseline.length >= 2, `「${TARGET_NAME}」会话原本有 ${chenBaseline.length} 条种子消息`);

  // 图片：苏晚先真实上传一张 1×1 PNG（服务端会校验 magic bytes），再发 image 消息。
  const uploaded = await uploadImage(su.token, pairConv.id, RECORD_IMAGE_PNG, IMAGE_FILE_NAME);
  check(
    Boolean(uploaded?.id) && uploaded.mime === "image/png" && uploaded.size === RECORD_IMAGE_PNG.length,
    `苏晚成功上传真实 PNG（mediaId=${uploaded.id}，${uploaded.size} 字节）`,
  );

  const firstMessage = await sendText(
    lin.token,
    pairConv.id,
    RECORD_TEXTS.first,
    `record-e2e-first-${stamp}`,
  );
  await sleep(80);
  const imageMessage = await sendImage(
    su.token,
    pairConv.id,
    uploaded.id,
    `record-e2e-image-${stamp}`,
  );
  await sleep(80);
  const lastMessage = await sendText(
    lin.token,
    pairConv.id,
    RECORD_TEXTS.last,
    `record-e2e-last-${stamp}`,
  );
  check(
    firstMessage.type === "text" &&
      imageMessage.type === "image" &&
      lastMessage.type === "text",
    "3 条消息类型分别是 text / image / text",
  );

  const pairTotal = pairBaseline.length + 3;
  const pairAfterSeed = await fetchAllMessages(
    lin.token,
    pairConv.id,
    `与${PAIR_NAME}的单聊`,
  );
  check(
    pairAfterSeed.length === pairTotal,
    `林一 ↔ ${PAIR_NAME} 会话共有 ${pairAfterSeed.length} 条消息（期望 ${pairTotal}）`,
  );
  const lastThree = pairAfterSeed.slice(-3);
  check(
    arraysEqual(
      lastThree.map((message) => message.id),
      [firstMessage.id, imageMessage.id, lastMessage.id],
    ),
    "最后 3 条正是刚补的文字 / 图片 / 文字（seq 顺序正确）",
  );
  check(
    arraysEqual(
      lastThree.map((message) => message.senderId),
      [lin.user.id, su.user.id, lin.user.id],
    ),
    "最后 3 条发送者依次是 林一 / 苏晚 / 林一",
  );
  const imageContent = JSON.parse(imageMessage.content);
  check(
    imageContent.mediaId === uploaded.id,
    `图片消息 content 引用了刚上传的媒体（${imageContent.mediaId}）`,
  );

  /* ── 2. 桌面 1440×960（林一）：打开聊天并确认 3 条消息都在 ─────────── */
  phase = "2. 桌面林一视角";
  console.log("\n── 2. 桌面 1440×960（林一）：打开与苏晚的聊天 ──");
  browser = await chromium.launch({ headless: true });
  const linContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(linContext);
  await linContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const pageLin = await linContext.newPage();
  trackPage(pageLin, "desktop-lin");
  await pageLin.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(pageLin);
  check(
    (await conversationPreview(pageLin, PAIR_NAME)).includes(RECORD_TEXTS.last),
    `列表预览是预置的最后一条消息（「${await conversationPreview(pageLin, PAIR_NAME)}」）`,
  );

  await openConversation(pageLin, PAIR_NAME);
  await waitForChatMessageCount(pageLin, pairTotal);
  check(
    (await chatHeadName(pageLin)) === PAIR_NAME,
    `已打开「${PAIR_NAME}」聊天页（${pairTotal} 条消息）`,
  );
  check(await noHorizontalOverflow(pageLin), "桌面聊天页无横向溢出");
  await waitImageLoaded(pageLin, ".message-scroll .image-message img");
  check(true, "聊天页里预置的图片消息已经真实解码加载（img naturalWidth > 0）");

  /* ── 3. 桌面 1440×960（陈默）：先打开与林一的聊天，稍后验证 WS 实时到达 ── */
  phase = "3. 桌面陈默视角（转发前）";
  console.log("\n── 3. 桌面 1440×960（陈默）：转发前先打开与林一的聊天 ──");
  const chenContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(chenContext);
  await chenContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, chen.token);
  const pageChen = await chenContext.newPage();
  trackPage(pageChen, "desktop-chen");
  await pageChen.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(pageChen);
  await openConversation(pageChen, DEMO.lin.name);
  await waitForChatMessageCount(pageChen, chenBaseline.length);
  check(
    (await chatMessageCount(pageChen)) === chenBaseline.length,
    `陈默已打开与林一的聊天（转发前 ${chenBaseline.length} 条消息）`,
  );
  check(
    (await pageChen.locator('[data-testid="chat-record-card"]').count()) === 0,
    "转发前陈默聊天里还没有「聊天记录」卡片",
  );

  /* ── 4. 林一 UI 多选 3 条 → 转聊天记录 → 选陈默 → 确认 ─────────────── */
  phase = "4. 多选转聊天记录";
  console.log("\n── 4. 林一：更多 → 多选消息 → 转聊天记录 → 陈默 → 确认 ──");
  const selectBar = await openMultiSelect(pageLin);
  check(
    oneLine(await selectBar.innerText()).includes("已选 0 条"),
    "「⋯ → 多选消息」进入多选模式（底部出现操作条）",
  );

  for (const message of [firstMessage, imageMessage, lastMessage]) {
    await selectMessageRow(pageLin, message.id);
  }
  check(
    oneLine(await selectBar.locator(".select-count").innerText()) === "已选 3 条",
    "勾选 3 条消息后底部显示「已选 3 条」",
  );
  for (const message of [firstMessage, imageMessage, lastMessage]) {
    const pressed = await pageLin
      .locator(`[data-testid="message-select-row-${message.id}"]`)
      .getAttribute("aria-pressed");
    check(pressed === "true", `消息 ${message.id.slice(0, 14)}… 的多选状态为已选中（aria-pressed=true）`);
  }

  const recordButton = pageLin.locator('[data-testid="message-select-chat-record"]');
  check(!(await recordButton.isDisabled()), "选中消息后底部「转聊天记录」按钮可用");
  const dialog = await openRecordShareDialog(pageLin);
  check(
    (await modalTitle(pageLin)) === "转发聊天记录",
    `目标选择器标题是「${await modalTitle(pageLin)}」`,
  );
  const dialogSubtitle = await modalSubtitle(pageLin);
  check(
    dialogSubtitle.includes("已选 3 条") && dialogSubtitle.includes("合并成一条聊天记录"),
    `选择器说明写明「已选 3 条 · 合并成一条聊天记录」（「${dialogSubtitle}」）`,
  );
  check(
    oneLine(await dialog.innerText()).includes(TARGET_NAME),
    `目标选择器里出现「${TARGET_NAME}」`,
  );

  const targetRow = await pickForwardTarget(pageLin, TARGET_NAME);
  check(
    (await targetRow.getAttribute("class"))?.includes("on"),
    `已选中目标会话「${TARGET_NAME}」（行高亮 on）`,
  );
  const confirmButton = pageLin.locator('[data-testid="message-record-confirm"]').first();
  check(
    oneLine(await confirmButton.innerText()) === "转成聊天记录发到 1 个会话",
    `确认按钮文案是「${oneLine(await confirmButton.innerText())}」`,
  );

  const forwardResponsePromise = pageLin
    .waitForResponse(isForwardRecordResponse, { timeout: 20000 })
    .catch(() => null);
  await confirmButton.click({ timeout: 8000 });
  const forwardResponse = await forwardResponsePromise;
  check(Boolean(forwardResponse), "点击确认后发出了 /messages/forward-record 请求");
  check(
    forwardResponse.status() === 200,
    `forward-record 接口返回 HTTP ${forwardResponse.status()}`,
  );
  const forwardRequest = forwardResponse.request();
  check(
    new URL(forwardRequest.url()).pathname.endsWith("/messages/forward-record"),
    `请求 URL 是 ${forwardRequest.url()}`,
  );
  const forwardRequestState = pageStateOf(pageLin);
  check(
    forwardRequestState.forwardRecordRequests.length === 1,
    `一次确认只发一次 forward-record 请求（实际 ${forwardRequestState.forwardRecordRequests.length} 次）`,
  );
  const requestBody = forwardRequest.postDataJSON();
  check(
    arraysEqual(requestBody.messageIds, [
      firstMessage.id,
      imageMessage.id,
      lastMessage.id,
    ]),
    "请求体 messageIds 正好是勾选的 3 条（按 seq 升序）",
  );
  check(
    arraysEqual(requestBody.targetConversationIds, [targetConv.id]),
    "请求体 targetConversationIds 正好是陈默的会话",
  );

  const forwardData = await forwardResponse.json();
  check(
    Array.isArray(forwardData?.messages) && forwardData.messages.length === TARGET_MAX,
    `接口返回 ${forwardData?.messages?.length ?? "?"} 条记录消息（期望 ${TARGET_MAX}）`,
  );
  const recordMessage = forwardData.messages[0];
  check(
    recordMessage?.type === "chat_record" &&
      recordMessage.conversationId === targetConv.id &&
      recordMessage.senderId === lin.user.id,
    `返回的是林一发到陈默会话的 chat_record 消息（${recordMessage?.id}）`,
  );
  const recordContent = parseRecordContent(recordMessage, "接口返回的记录消息");
  check(
    recordContent.title === RECORD_TITLE,
    `记录标题是「${recordContent.title}」`,
  );
  check(
    recordContent.sourceKind === "direct" &&
      Array.isArray(recordContent.entries) &&
      recordContent.entries.length === 3,
    `记录 content 是 direct 快照且含 ${recordContent.entries.length} 条 entry`,
  );
  check(
    arraysEqual(
      recordContent.entries.map((entry) => entry.senderName),
      EXPECTED_SENDERS,
    ),
    "快照发送者名字依次是 林一 / 苏晚 / 林一",
  );
  check(
    arraysEqual(
      recordContent.entries.map((entry) => entry.type),
      ["text", "image", "text"],
    ),
    "快照 entry 类型依次是 text / image / text",
  );
  check(
    recordContent.entries[0].content === RECORD_TEXTS.first &&
      recordContent.entries[2].content === RECORD_TEXTS.last,
    "快照文字 entry 保留了原文",
  );
  const clonedMediaId = mediaIdOfEntry(recordContent.entries[1]);
  check(
    Boolean(clonedMediaId) && clonedMediaId !== uploaded.id,
    `快照图片 entry 已复制出新的 mediaId（${clonedMediaId}），不是原图 ${uploaded.id}`,
  );
  const clonedMediaBefore = await mediaRaw(chen.token, clonedMediaId);
  check(
    clonedMediaBefore.status === 200 && clonedMediaBefore.contentType.includes("image/png"),
    `复制后的图片媒体可被陈默访问（HTTP ${clonedMediaBefore.status}，${clonedMediaBefore.contentType}）`,
  );

  const toast = await toastText(pageLin);
  check(
    toast === "已把 3 条消息转成聊天记录，发到 1 个会话",
    `toast 显示「${toast}」`,
  );
  await dialog.waitFor({ state: "hidden", timeout: 10000 });
  await waitUntil(
    async () => (await pageLin.locator('[data-testid="message-select-bar"]').count()) === 0,
    8000,
    "确认后没有退出多选模式",
  );
  check(true, "确认后目标选择器关闭、退出多选模式");

  await waitUntil(
    async () => (await conversationPreview(pageLin, TARGET_NAME)) === RECORD_PREVIEW_TEXT,
    15000,
    "林一侧栏里陈默会话的预览没有变成聊天记录",
  );
  check(
    (await conversationPreview(pageLin, TARGET_NAME)) === RECORD_PREVIEW_TEXT,
    `林一列表预览显示「${RECORD_PREVIEW_TEXT}」`,
  );

  /* ── 5. 陈默侧：WS 实时收到同一张卡片，卡片内容正确 ─────────────────── */
  phase = "5. 陈默实时收到卡片";
  console.log("\n── 5. 陈默：WS 实时收到同一张卡片 ──");
  const [recordMessageId, recordSeq] = [recordMessage.id, recordMessage.seq];
  const chenMessageCountAfter = chenBaseline.length + 1;
  await waitForChatMessageCount(pageChen, chenMessageCountAfter, 15000);
  const cardInChen = pageChen.locator('[data-testid="chat-record-card"]').first();
  await cardInChen.waitFor({ state: "visible", timeout: 15000 });
  check(
    true,
    `陈默聊天页在 15s 内通过 WS 收到新消息（${chenBaseline.length} → ${chenMessageCountAfter} 条，seq=${recordSeq}）`,
  );
  check(
    (await pageChen
      .locator(`[data-message-id="${recordMessageId}"] [data-testid="chat-record-card"]`)
      .count()) === 1,
    "陈默聊天页里的卡片正是接口返回的那条 chat_record 消息",
  );
  check(
    (await chatHeadName(pageChen)) === DEMO.lin.name,
    "陈默仍停留在与林一的会话（没有因新消息跳走）",
  );

  check(
    oneLine(await cardInChen.locator(".chat-record-card-title").innerText()) === RECORD_TITLE,
    `卡片标题是「${RECORD_TITLE}」`,
  );
  const previewLines = (
    await cardInChen.locator(".chat-record-card-preview > span").allInnerTexts()
  ).map(oneLine);
  check(
    arraysEqual(previewLines, EXPECTED_PREVIEW_LINES),
    `卡片有 3 行预览：${previewLines.join(" | ")}`,
  );
  check(
    oneLine(await cardInChen.locator(".chat-record-card-count").innerText()) === "共 3 条",
    "卡片显示「共 3 条」",
  );
  check(
    (await cardInChen.locator(".chat-record-card-more").innerText()).includes("查看全部"),
    "卡片有「查看全部」入口",
  );

  await waitUntil(
    async () =>
      (await conversationPreview(pageChen, DEMO.lin.name)) === RECORD_PREVIEW_TEXT,
    15000,
    "陈默侧栏预览没有变成聊天记录",
  );
  check(
    (await conversationPreview(pageChen, DEMO.lin.name)) === RECORD_PREVIEW_TEXT,
    `陈默列表预览显示「${RECORD_PREVIEW_TEXT}」`,
  );

  await cardInChen.scrollIntoViewIfNeeded();
  await screenshot(pageChen, "chat-record-card.png");

  /* ── 6. 查看器（桌面）：3 条 entry、发送者、HH:MM、图片真实加载 ───────── */
  phase = "6. 桌面查看器";
  console.log("\n── 6. 陈默点开查看器：谁发的 / 什么时候 / 图片能看 ──");
  await cardInChen.click({ timeout: 8000 });
  const viewer = pageChen.locator('[data-testid="chat-record-viewer"]').first();
  await viewer.waitFor({ state: "visible", timeout: 10000 });
  await pageChen.waitForTimeout(900); // Modal 变形动画（liquid 展开 + 内容淡入）落定
  check(true, "点击卡片打开聊天记录查看器（chat-record-viewer）");
  check(
    (await modalTitle(pageChen)) === RECORD_TITLE,
    `查看器标题是「${await modalTitle(pageChen)}」`,
  );
  const viewerSubtitle = await modalSubtitle(pageChen);
  check(
    viewerSubtitle === "共 3 条消息 · 只读快照",
    `查看器副标题是「${viewerSubtitle}」`,
  );

  const entries = viewer.locator('[data-testid="chat-record-entry"]');
  check((await entries.count()) === 3, `查看器里有 ${await entries.count()} 条 entry（期望 3）`);
  const senderNames = (
    await viewer.locator('[data-testid="chat-record-entry-sender"]').allInnerTexts()
  ).map(oneLine);
  check(
    arraysEqual(senderNames, EXPECTED_SENDERS),
    `每条 entry 显示发送者名字：${senderNames.join(" / ")}`,
  );
  const times = (
    await viewer.locator('[data-testid="chat-record-entry-time"]').allInnerTexts()
  ).map(oneLine);
  check(
    times.length === 3 && times.every((text) => /^\d{2}:\d{2}$/.test(text)),
    `每条 entry 显示 HH:MM 时间：${times.join(" / ")}`,
  );
  const timeVisibility = await viewer
    .locator('[data-testid="chat-record-entry-time"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
      }),
    );
  check(
    timeVisibility.length === 3 && timeVisibility.every(Boolean),
    "3 条 entry 的时间在 DOM 上真实可见（有尺寸、非 hidden）",
  );
  const senderVisibility = await viewer
    .locator('[data-testid="chat-record-entry-sender"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }),
    );
  check(
    senderVisibility.length === 3 && senderVisibility.every(Boolean),
    "3 条 entry 的发送者名字在 DOM 上真实可见",
  );
  const dayLabels = (await viewer.locator('[data-testid="chat-record-day"]').allInnerTexts()).map(
    oneLine,
  );
  check(
    dayLabels.length === 1 && dayLabels[0] === "今天",
    `按天分组显示日期（${dayLabels.join(" / ")}）`,
  );
  const entryTexts = (
    await viewer.locator('[data-testid="chat-record-entry-text"]').allInnerTexts()
  ).map(oneLine);
  check(
    arraysEqual(entryTexts, [RECORD_TEXTS.first, RECORD_TEXTS.last]),
    "查看器里两条文字 entry 保留了原文",
  );
  const imageEntry = entries.nth(1);
  check(
    (await imageEntry.locator(".image-message").count()) === 1,
    "第 2 条 entry 渲染成图片消息（.image-message）",
  );
  const viewerImage = await waitImageLoaded(
    pageChen,
    '[data-testid="chat-record-viewer"] .image-message img',
  );
  const viewerImageBox = await viewerImage.boundingBox();
  check(
    Boolean(viewerImageBox) && viewerImageBox.width > 0 && viewerImageBox.height > 0,
    `查看器里的图片真实加载成功（img ${viewerImageBox?.width.toFixed(0)}×${viewerImageBox?.height.toFixed(0)}）`,
  );
  check(
    (await viewer.locator(".media-error").count()) === 0,
    "查看器里没有任何 .media-error 兜底",
  );
  await screenshot(pageChen, "chat-record-viewer.png");

  /* ── 7. 快照语义：苏晚撤回原图后，记录照常可看、图片仍能加载 ─────────── */
  phase = "7. 快照语义";
  console.log("\n── 7. 苏晚撤回原图片消息：记录是快照，不受影响 ──");
  const originalMediaBeforeRecall = await mediaRaw(lin.token, uploaded.id);
  check(
    originalMediaBeforeRecall.status === 200 &&
      originalMediaBeforeRecall.contentType.includes("image/png"),
    `撤回前原图可访问（HTTP ${originalMediaBeforeRecall.status}）`,
  );

  const recallData = await recallMessage(su.token, imageMessage.id);
  check(
    Boolean(recallData?.message?.recalledAt) &&
      recallData.message.id === imageMessage.id,
    `苏晚撤回原图片消息成功（recalledAt=${recallData?.message?.recalledAt}）`,
  );
  const originalMediaAfterRecall = await mediaRaw(lin.token, uploaded.id);
  check(
    originalMediaAfterRecall.status === 404,
    `撤回后原图接口返回 HTTP ${originalMediaAfterRecall.status}（期望 404，媒体已删除）`,
  );
  const pairAfterRecall = await fetchAllMessages(
    lin.token,
    pairConv.id,
    `与${PAIR_NAME}的单聊`,
  );
  check(
    Boolean(pairAfterRecall.find((message) => message.id === imageMessage.id)?.recalledAt),
    "原图片消息在会话里已变成「已撤回」",
  );

  // 林一的聊天页开着苏晚会话，应该通过 WS 立刻看到撤回占位。
  await pageLin.waitForSelector('[data-testid="recalled-message"]', { timeout: 15000 });
  check(
    (await pageLin.locator('[data-testid="recalled-message"]').count()) === 1,
    "林一聊天页收到撤回事件，原图片消息显示为「已撤回」",
  );

  // 记录快照本身完全没变：API 里 content entries 仍是转发那一刻的 3 条。
  const chenAfterRecall = await fetchAllMessages(
    chen.token,
    targetConv.id,
    `与${DEMO.lin.name}的单聊`,
  );
  check(
    chenAfterRecall.at(-1)?.id === recordMessage.id &&
      chenAfterRecall.at(-1)?.type === "chat_record",
    "陈默会话最后一条仍是那条 chat_record 消息",
  );
  const recordAfterRecall = parseRecordContent(chenAfterRecall.at(-1), "撤回后的记录消息");
  check(
    JSON.stringify(recordAfterRecall.entries) === JSON.stringify(recordContent.entries),
    "撤回原消息后，服务端记录快照的 3 条 entry 逐字节不变",
  );
  const clonedMediaAfterRecall = await mediaRaw(chen.token, clonedMediaId);
  check(
    clonedMediaAfterRecall.status === 200,
    `记录里复制出来的图片仍可访问（HTTP ${clonedMediaAfterRecall.status}）`,
  );

  // 陈默刷新页面 → 重新打开记录：原文 / 原图仍在。
  phase = "7.1 陈默刷新后记录仍在";
  console.log("\n── 7.1 陈默刷新页面重新打开记录 ──");
  await pageChen.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(pageChen);
  await openConversation(pageChen, DEMO.lin.name);
  await waitForChatMessageCount(pageChen, chenBaseline.length + 1);
  const cardAfterReload = pageChen.locator('[data-testid="chat-record-card"]').first();
  await cardAfterReload.waitFor({ state: "visible", timeout: 10000 });
  const previewAfterRecall = (
    await cardAfterReload.locator(".chat-record-card-preview > span").allInnerTexts()
  ).map(oneLine);
  check(
    arraysEqual(previewAfterRecall, EXPECTED_PREVIEW_LINES),
    "刷新后卡片 3 行预览仍是撤回前的原文（含「苏晚：[图片]」）",
  );
  check(
    oneLine(await cardAfterReload.locator(".chat-record-card-count").innerText()) === "共 3 条",
    "刷新后卡片仍显示「共 3 条」",
  );

  await cardAfterReload.click({ timeout: 8000 });
  const viewerAfterReload = pageChen.locator('[data-testid="chat-record-viewer"]').first();
  await viewerAfterReload.waitFor({ state: "visible", timeout: 10000 });
  await pageChen.waitForTimeout(900);
  check(
    (await viewerAfterReload.locator('[data-testid="chat-record-entry"]').count()) === 3,
    "刷新后查看器里仍是 3 条 entry",
  );
  const sendersAfterRecall = (
    await viewerAfterReload
      .locator('[data-testid="chat-record-entry-sender"]')
      .allInnerTexts()
  ).map(oneLine);
  check(
    arraysEqual(sendersAfterRecall, EXPECTED_SENDERS),
    `刷新后发送者仍是 ${sendersAfterRecall.join(" / ")}`,
  );
  const textsAfterRecall = (
    await viewerAfterReload
      .locator('[data-testid="chat-record-entry-text"]')
      .allInnerTexts()
  ).map(oneLine);
  check(
    arraysEqual(textsAfterRecall, [RECORD_TEXTS.first, RECORD_TEXTS.last]),
    "刷新后查看器里两条文字仍是原文",
  );
  const imageAfterReload = await waitImageLoaded(
    pageChen,
    '[data-testid="chat-record-viewer"] .image-message img',
  );
  const imageAfterReloadBox = await imageAfterReload.boundingBox();
  check(
    Boolean(imageAfterReloadBox) &&
      imageAfterReloadBox.width > 0 &&
      imageAfterReloadBox.height > 0,
    "刷新后查看器里的图片仍真实加载（服务端复制的新媒体没有被撤回删掉）",
  );
  check(
    (await viewerAfterReload.locator(".media-error").count()) === 0,
    "刷新后查看器里仍没有 .media-error",
  );
  check(
    (await pageChen
      .locator('[data-testid="chat-record-viewer"] [data-testid="recalled-message"]')
      .count()) === 0,
    "查看器里没有出现「已撤回」占位（记录是只读快照）",
  );
  await pageChen.locator('[data-testid="chat-record-close"]').click({ timeout: 8000 });
  await viewerAfterReload.waitFor({ state: "hidden", timeout: 10000 });
  check(true, "查看器底部「关闭」按钮可以正常关闭记录");

  /* ── 8. 手机 390×844：查看器可用、关闭可见、可滚动、无横向溢出 ─────── */
  phase = "8. 手机 390×844";
  console.log("\n── 8. 手机 390×844（陈默）：查看器可用性 ──");
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  contexts.push(mobileContext);
  await mobileContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, chen.token);
  const pageMobile = await mobileContext.newPage();
  trackPage(pageMobile, "mobile-chen");
  await pageMobile.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(pageMobile);
  check(await rowByName(pageMobile, DEMO.lin.name).isVisible(), "手机列表页能看到与林一的会话");
  check(await noHorizontalOverflow(pageMobile), "手机列表页无横向溢出");

  await openConversation(pageMobile, DEMO.lin.name, { mobile: true });
  await waitForChatMessageCount(pageMobile, chenBaseline.length + 1);
  check(await noHorizontalOverflow(pageMobile), "手机聊天页无横向溢出");
  const mobileCard = pageMobile.locator('[data-testid="chat-record-card"]').first();
  await mobileCard.scrollIntoViewIfNeeded();
  await mobileCard.waitFor({ state: "visible", timeout: 10000 });
  await mobileCard.tap();
  const mobileViewer = pageMobile.locator('[data-testid="chat-record-viewer"]').first();
  await mobileViewer.waitFor({ state: "visible", timeout: 10000 });
  await pageMobile.waitForTimeout(900);
  check(
    (await mobileViewer.locator('[data-testid="chat-record-entry"]').count()) === 3,
    "手机查看器里 3 条 entry 都在",
  );

  const mobileClose = pageMobile.locator('[data-testid="chat-record-close"]').first();
  await mobileClose.waitFor({ state: "visible", timeout: 8000 });
  const mobileCloseBox = await mobileClose.boundingBox();
  const mobileViewport = pageMobile.viewportSize() ?? { width: 390, height: 844 };
  check(
    (await mobileClose.isVisible()) &&
      Boolean(mobileCloseBox) &&
      mobileCloseBox.width > 0 &&
      mobileCloseBox.height > 0 &&
      mobileCloseBox.y >= -1 &&
      mobileCloseBox.y + mobileCloseBox.height <= mobileViewport.height + 1,
    `手机查看器页脚「关闭」按钮可见且在视口内（y=${mobileCloseBox?.y?.toFixed(1)}，高=${mobileCloseBox?.height?.toFixed(1)}）`,
  );

  const scrollInfo = await pageMobile.evaluate(() => {
    const body = document.querySelector(".modal-body");
    const viewerNode = document.querySelector('[data-testid="chat-record-viewer"]');
    const documentElement = document.documentElement;
    if (!body || !viewerNode) return null;
    const style = getComputedStyle(body);
    return {
      overflowY: style.overflowY,
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
      scrollTop: body.scrollTop,
      horizontalOverflow: documentElement.scrollWidth > documentElement.clientWidth + 1,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  });
  check(
    Boolean(scrollInfo) && ["auto", "scroll"].includes(scrollInfo.overflowY),
    `手机查看器内容区是可滚动容器（overflow-y=${scrollInfo?.overflowY}，` +
      `${scrollInfo?.scrollHeight}px / 可视 ${scrollInfo?.clientHeight}px）`,
  );
  check(
    Boolean(scrollInfo) && scrollInfo.horizontalOverflow === false,
    "手机查看器打开时 body 无横向溢出",
  );
  const lastMobileEntry = mobileViewer.locator('[data-testid="chat-record-entry"]').last();
  const scrollToBottom = () =>
    pageMobile.evaluate(() => {
      const body = document.querySelector(".modal-body");
      body.scrollTop = body.scrollHeight;
      return {
        scrollTop: body.scrollTop,
        max: body.scrollHeight - body.clientHeight,
      };
    });
  if (scrollInfo && scrollInfo.scrollHeight > scrollInfo.clientHeight + 1) {
    const scrollResult = await scrollToBottom();
    check(
      scrollResult.scrollTop > 0 && scrollResult.scrollTop <= scrollResult.max + 1,
      `手机查看器内容超出视口时真的能滚到底（scrollTop=${scrollResult.scrollTop}px）`,
    );
    await lastMobileEntry.scrollIntoViewIfNeeded();
    check(await lastMobileEntry.isVisible(), "手机查看器最后一条 entry 可见（内容可触达）");
  } else {
    // 390×844 上 3 条记录一屏放得下，滚动路径不会被自然触发；验收要求「可滚动」，
    // 这里把视口临时压矮（等同小屏手机 / 软键盘弹出），让内容真的溢出后再验证：
    // 1) 内容区出现溢出；2) 能滚到底且最后一条 entry 可触达；3) 页脚「关闭」仍然固定在视口内。
    console.log("  390×844 一屏可放下 3 条记录，改在 390×560 视口验证真实滚动");
    await pageMobile.setViewportSize({ width: 390, height: 560 });
    await pageMobile.waitForTimeout(450);
    const shortInfo = await pageMobile.evaluate(() => {
      const body = document.querySelector(".modal-body");
      const documentElement = document.documentElement;
      return {
        overflowY: getComputedStyle(body).overflowY,
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight,
        horizontalOverflow: documentElement.scrollWidth > documentElement.clientWidth + 1,
        viewportHeight: window.innerHeight,
      };
    });
    check(
      shortInfo.scrollHeight > shortInfo.clientHeight + 1,
      `视口压到 390×560 后查看器内容真的溢出（${shortInfo.scrollHeight}px > 可视 ${shortInfo.clientHeight}px）`,
    );
    const shortScrollResult = await scrollToBottom();
    check(
      shortScrollResult.scrollTop > 0 &&
        shortScrollResult.scrollTop <= shortScrollResult.max + 1,
      `手机查看器能滚到底（scrollTop=${shortScrollResult.scrollTop}px / 最大 ${shortScrollResult.max}px）`,
    );
    await lastMobileEntry.scrollIntoViewIfNeeded();
    check(await lastMobileEntry.isVisible(), "滚到底后最后一条 entry 可见（内容可触达）");
    const shortCloseBox = await mobileClose.boundingBox();
    check(
      Boolean(shortCloseBox) &&
        shortCloseBox.y >= -1 &&
        shortCloseBox.y + shortCloseBox.height <= shortInfo.viewportHeight + 1,
      `内容滚动时页脚「关闭」仍固定在视口内（y=${shortCloseBox?.y?.toFixed(1)}）`,
    );
    check(shortInfo.horizontalOverflow === false, "短视口下查看器仍无横向溢出");
    await pageMobile.setViewportSize({ width: 390, height: 844 });
    await pageMobile.waitForTimeout(450);
    check(await noHorizontalOverflow(pageMobile), "恢复 390×844 后仍无横向溢出");
  }
  const mobileImage = await waitImageLoaded(
    pageMobile,
    '[data-testid="chat-record-viewer"] .image-message img',
  );
  const mobileImageBox = await mobileImage.boundingBox();
  check(
    Boolean(mobileImageBox) && mobileImageBox.width > 0 && mobileImageBox.height > 0,
    `手机查看器里的图片同样加载成功（img ${mobileImageBox?.width.toFixed(0)}×${mobileImageBox?.height.toFixed(0)}）`,
  );
  check(
    (await mobileViewer.locator(".media-error").count()) === 0,
    "手机查看器里没有 .media-error",
  );
  await screenshot(pageMobile, "chat-record-mobile.png");

  await mobileClose.tap();
  await mobileViewer.waitFor({ state: "hidden", timeout: 8000 });
  check(true, "手机查看器「关闭」按钮可以正常关闭（bottom sheet 收起）");
  check(await noHorizontalOverflow(pageMobile), "关闭查看器后手机聊天页仍无横向溢出");
  check(
    (await pageMobile.locator(".message-scroll [data-message-id]").count()) ===
      chenBaseline.length + 1,
    "关闭查看器后回到陈默与林一的聊天（消息条数不变）",
  );

  /* ── 9. 截图 / 零报错收尾 ──────────────────────────────────────────── */
  phase = "9. 零报错与截图";
  console.log("\n── 9. 截图与零报错 ──");
  const expectedShots = [
    "shots/chat-record-card.png",
    "shots/chat-record-viewer.png",
    "shots/chat-record-mobile.png",
  ];
  check(
    expectedShots.every((shot) => shots.includes(shot)),
    "三张关键截图均已生成（卡片 / 桌面查看器 / 手机查看器）",
  );
  for (const shot of expectedShots) {
    const bytes = (await readFile(shot).catch(() => null))?.length ?? 0;
    check(bytes > 5000, `截图 ${shot} 非空（${bytes} 字节）`);
  }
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
