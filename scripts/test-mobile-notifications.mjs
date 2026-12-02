/**
 * 手机 / iPad 消息提醒 · 端到端回归（契约见 dsh-scratchpad/mobile-notify-fix-2026-11-12/CONTRACT.md §五）。
 *
 * 覆盖用户反馈的「好友给自己发信息，但手机 / iPad 收不到消息提醒」三个根因在浏览器侧的表现：
 *
 *   1. 手机 390×844（iPhone UA）单栏：打开过某个会话 → 返回会话列表 → 对方发来消息，
 *      必须弹系统通知 + 会话列表出现未读红点；打开该会话后未读清零（当前 bug 基线应为红）；
 *   2. 手机 390×844：正停在聊天页看该会话时收到消息 → 不弹通知、未读保持 0（原行为回归）；
 *   3. iPad 竖屏 768×1024（iPad UA，单栏）：同第 1 条（当前 bug 基线应为红）；
 *   4. 桌面 1280×860 双栏：正在看该会话不弹通知；切到朋友圈时收到该会话消息要弹通知；
 *   5. 模拟 iOS / Android Chrome 的 `new Notification()` 抛 TypeError + 假 Service Worker 注册：
 *      后台收到消息时必须退回 `registration.showNotification()`，并断言 title/body/tag/
 *      data.conversationId 正确；全过程不允许出现未处理异常；
 *   6. 模拟 SW → 页面 postMessage `{type:"paopao:open-conversation", conversationId}`：
 *      App 必须打开对应会话（单栏从会话列表切进聊天页）；
 *   7. 冷启动 URL `/?c=<conversationId>`：登录 / bootstrap 完成后自动打开该会话，并清掉 URL 参数；
 *   8. 全程 0 pageerror / 0 console error（过滤 favicon 等已知噪音）；
 *   9. 【永久回归】markActiveRead 触发 effect 的依赖必须覆盖 mobileChat / view：
 *      手机单栏「返回会话列表 → 收到刚打开会话的新消息 → 停留 ≥1500ms 再点开该会话」时，
 *      只有 mobileChat 变化；桌面「看朋友圈时收到当前会话消息 → 停留 1.5s → 点回聊天」时，
 *      只有 view 变化。两种情况都必须补发 `conversation:read`（不是只清 UI 假象），
 *      否则未读永远清不掉、对方也收不到已读回执。断言同时校验：
 *      a) 出站 WebSocket 帧里确有 `{type:"conversation:read", conversationId, seq >= 新消息 seq}`
 *         （init script 包裹 WebSocket.prototype.send 收集，`window.__wsSentFrames`）；
 *      b) 服务端 bootstrap 的 unreadCount 归零（不只看页面上的红点消失）。
 *
 * 关于「真实系统通知」：无头 Playwright 看不到 macOS / iOS 通知中心，所以本测试在页面脚本
 * 之前注入三类探针，只验证「实现有没有在正确时机、用正确参数请求显示通知」：
 *   - FakeNotification：记录每次 `new Notification(title, options)`（窗口干净时的路径）；
 *     可切到 "throw" 模式，让构造器抛 `TypeError: Illegal constructor`（iOS / Android Chrome 行为）；
 *   - 假 `navigator.serviceWorker`：`getRegistration()` / `ready` 返回一个带 `showNotification()`
 *     的假注册，记录 SW 兜底路径的调用参数；它本身是 EventTarget，可以派发
 *     `message` 事件来模拟 SW → 页面 postMessage（第 6 条）；
 *   - 出站 WebSocket 帧记录（第 9 条用）：只记录 type / conversationId / seq，验证已读回执真的发出。
 * 同时覆盖 `document.hasFocus` / `visibilityState` / `hidden`，用 `window.__setPageActive(bool)`
 * 模拟「用户在看着泡泡」/「切到别的 App、锁屏」。
 *
 * 自包含（参考 scripts/test-message-sounds.mjs 的骨架）：
 *   - 自己 spawn 独立服务：唯一端口 18908、独立 DB `.data/mobile-notify-e2e.db`；
 *   - 静态目录用私有 BUILD_OUT 构建后快照（.cache/mobile-notify-notify-test/static），
 *     避免并行会话重建共享 dist/ 把页面搞成随机失败；
 *   - 跑完 SIGTERM 关服务、删 DB / 推送密钥文件。
 *   - 总超时看门狗 12 分钟：任何一步卡死都会强制退出，不会挂住终端。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-mobile-notifications.mjs
 *   （直接 `pnpm test:mobile-notifications` 也行：脚本会自己兜底 PLAYWRIGHT_BROWSERS_PATH。）
 *
 * 复现「未修复」基线（不重新构建，直接拿修复前的产物快照跑）：
 *   MOBILE_NOTIFY_STATIC_DIR=.cache/mobile-notify-notify-test/dist-baseline-prefix \
 *     PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-mobile-notifications.mjs
 *
 * 可选环境变量：
 *   BASE_URL                         连接已有服务（跳过自建服务，不构建）
 *   MOBILE_NOTIFY_E2E_PORT           自建服务端口，默认 18908
 *   MOBILE_NOTIFY_DB_PATH            自建服务数据库，默认 .data/mobile-notify-e2e.db
 *   MOBILE_NOTIFY_STATIC_DIR         直接指定静态目录（= 基线快照；设置后不构建）
 *   MOBILE_NOTIFY_BUILD_OUT          私有构建输出目录（默认 .cache/mobile-notify-notify-test/dist）
 *   MOBILE_NOTIFY_SKIP_BUILD=1       不重新构建，复用已有私有静态快照
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

/* ══════════════════════════ 配置 ══════════════════════════ */

const ROOT = process.cwd();
const PORT = Number(process.env.MOBILE_NOTIFY_E2E_PORT ?? 18908);
const externalServer = Boolean(process.env.BASE_URL);
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const dbPath = path.resolve(
  process.env.MOBILE_NOTIFY_DB_PATH ?? ".data/mobile-notify-e2e.db",
);
/** 私有构建目录：与其他会话的 dist/ 完全隔离。 */
const buildOut = path.resolve(
  process.env.MOBILE_NOTIFY_BUILD_OUT ?? ".cache/mobile-notify-notify-test/dist",
);
/** 私有静态快照：一次构建，整个用例期间产物稳定。 */
const staticDir = path.resolve(
  process.env.MOBILE_NOTIFY_STATIC_DIR ?? ".cache/mobile-notify-notify-test/static",
);
const fixedStaticDir = Boolean(process.env.MOBILE_NOTIFY_STATIC_DIR);
const skipBuild = process.env.MOBILE_NOTIFY_SKIP_BUILD === "1";
const scratchDir = path.resolve("dsh-scratchpad/mobile-notify-fix-2026-11-12");
const serverLogPath = path.join(scratchDir, "server.log");
/** 服务端 Web Push 的 VAPID 密钥文件也隔离到独立路径，别碰共享 .data/push.json。 */
const pushConfigPath = path.resolve(".data/mobile-notify-e2e-push.json");

/** 演示账号：林一 = 发消息的一方，苏晚 = 收消息的一方（截图/断言都按这两个名字找）。 */
const SENDER_NAME = "林一";
const SUBJECT_NAME = "苏晚";

/** 移动端 UA：iPhone / iPad 用 Safari 真实 UA，让 device 判断走 iOS 分支。 */
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPAD_UA =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

/** 无头 Playwright 默认找不到浏览器时，兜底用工作区里自带的浏览器目录。 */
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.resolve(ROOT, ".playwright-browsers");
if (!existsSync(process.env.PLAYWRIGHT_BROWSERS_PATH)) {
  throw new Error(
    `Playwright 浏览器目录不存在：${process.env.PLAYWRIGHT_BROWSERS_PATH}。` +
      `请先安装，或用 PLAYWRIGHT_BROWSERS_PATH=... 指向正确目录。`,
  );
}
/** 动态 import：必须在设好 PLAYWRIGHT_BROWSERS_PATH 之后再加载 playwright。 */
const { chromium } = await import("playwright");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 会话列表预览只显示前 24 个字：用例消息用短文本，保证「消息已到达」能用预览文本确认。 */
let messageStamp = 0;
const stamp = () => String((messageStamp += 1));

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const results = [];
const browserErrors = [];
const shots = [];
const startedAt = Date.now();

/** 一条断言。detail 里必须能看出「期望 / 实际」，失败时方便定位。 */
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function note(name, detail = "") {
  console.log(`INFO  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** 已知噪音：favicon 404、资源被中断、无痕模式下的 Push 提示等，不算功能报错。 */
function isBenignError(text) {
  return (
    /favicon/i.test(text) ||
    /Failed to load resource: the server responded with a status of 404/i.test(text) ||
    /net::ERR_ABORTED/.test(text) ||
    /Push API in incognito mode/i.test(text)
  );
}

function trackPage(page, label) {
  page.on("pageerror", (error) => {
    const message = `[${label}] pageerror: ${error.message}`;
    browserErrors.push(message);
    console.log(`ERR   ${message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (isBenignError(text)) return;
    const line = `[${label}] console: ${text}`;
    browserErrors.push(line);
    console.log(`ERR   ${line}`);
  });
}

async function screenshot(page, file) {
  const shotPath = path.join(scratchDir, file);
  await page.screenshot({ path: shotPath, animations: "disabled" });
  shots.push(path.relative(ROOT, shotPath));
  return shotPath;
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

async function isServerUp(origin) {
  try {
    const response = await fetch(`${origin}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function listPortPids(port) {
  try {
    return execFileSync("lsof", ["-ti", `tcp:${port}`], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 复用端口前先结束上一轮残留的服务（脚本被 Ctrl-C 时常见）。 */
async function endExistingServerOnPort() {
  if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
  const initialPids = listPortPids(PORT);
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp(base))) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 有残留服务（pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // 已经退出。
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
    await sleep(200);
  }
  for (const pid of listPortPids(PORT)) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // 已经退出。
    }
  }
  for (let tick = 0; tick < 30; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
    await sleep(200);
  }
  return false;
}

async function sha256(file) {
  try {
    return createHash("sha256").update(await readFile(path.resolve(file))).digest("hex");
  } catch {
    return "(缺失)";
  }
}

async function mtimeLabel(file) {
  try {
    const info = await stat(path.resolve(file));
    return new Date(info.mtimeMs).toISOString();
  } catch {
    return "(缺失)";
  }
}

/** 打印当前源码 / 构建产物状态，基线日志里能对上是哪一版代码。 */
async function reportBuildState() {
  const buildInfo = JSON.parse(
    await readFile(path.join(staticDir, "build.json"), "utf8").catch(() => "null"),
  );
  note(
    "静态目录",
    `${path.relative(ROOT, staticDir)}${buildInfo?.builtAt ? `（构建于 ${buildInfo.builtAt}）` : ""}`,
  );
  for (const file of [
    "app/src/App.tsx",
    "app/src/notifications.ts",
    "app/src/push.ts",
    "app/public/sw.js",
  ]) {
    note("源码", `${file} mtime=${await mtimeLabel(file)} sha256=${(await sha256(file)).slice(0, 12)}`);
  }
  // 修复标记：App.tsx 的 SW 消息监听 / sw.js 的点击转发都用这条字符串。
  try {
    const assets = await readdir(path.join(staticDir, "assets"));
    let bundleHasMarker = false;
    for (const file of assets) {
      if (!file.endsWith(".js")) continue;
      const text = await readFile(path.join(staticDir, "assets", file), "utf8");
      if (text.includes("paopao:open-conversation")) {
        bundleHasMarker = true;
        break;
      }
    }
    const swText = await readFile(path.join(staticDir, "sw.js"), "utf8").catch(() => "");
    note(
      "产物标记",
      `bundle 含 "paopao:open-conversation"=${bundleHasMarker}，sw.js 含同标记=${swText.includes(
        "paopao:open-conversation",
      )}`,
    );
  } catch {
    // 标记检查只是诊断信息，失败不影响测试。
  }
}

/** 用私有 BUILD_OUT 重新构建当前前端 → 快照到私有静态目录。 */
async function buildStaticSnapshot() {
  await rm(buildOut, { recursive: true, force: true });
  await rm(staticDir, { recursive: true, force: true });
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    console.log(
      `  构建前端（私有 BUILD_OUT=${path.relative(ROOT, buildOut)}，第 ${attempt}/2 次）…`,
    );
    try {
      execFileSync(process.execPath, ["scripts/build.mjs"], {
        cwd: ROOT,
        env: { ...process.env, BUILD_OUT: buildOut },
        stdio: ["ignore", "ignore", "inherit"],
      });
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(5000);
    }
  }
  if (lastError) {
    throw new Error(
      `前端构建失败（工作区可能有并行 WIP）：${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }
  if (!existsSync(path.join(buildOut, "index.html"))) {
    throw new Error(`构建产物缺少 index.html：${buildOut}`);
  }
  await cp(buildOut, staticDir, { recursive: true });
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(`静态快照失败：${staticDir}/index.html 不存在`);
  }
}

async function ensureStatic() {
  if (fixedStaticDir || externalServer) {
    if (!existsSync(path.join(staticDir, "index.html"))) {
      throw new Error(`指定的静态目录不可用（缺少 index.html）：${staticDir}`);
    }
    note("跳过构建", "使用 MOBILE_NOTIFY_STATIC_DIR 指定的既有静态产物（基线复现模式）");
    return;
  }
  if (skipBuild) {
    if (!existsSync(path.join(staticDir, "index.html"))) {
      throw new Error(`MOBILE_NOTIFY_SKIP_BUILD=1 但没有可用的静态快照：${staticDir}`);
    }
    note("跳过构建", "复用已有私有静态快照（MOBILE_NOTIFY_SKIP_BUILD=1）");
    return;
  }
  await buildStaticSnapshot();
}

async function startOwnServer() {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动独立验证服务`);
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  await rm(pushConfigPath, { force: true });
  console.log(
    `  启动独立服务：PORT=${PORT} DB=${path.relative(ROOT, dbPath)} STATIC=${path.relative(
      ROOT,
      staticDir,
    )}`,
  );
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
      PUSH_CONFIG_FILE: pushConfigPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  child.stdout.on("data", (chunk) => (log.text += chunk.toString()));
  child.stderr.on("data", (chunk) => (log.text += chunk.toString()));
  child.once("exit", (code) => {
    log.text += `\n[exit ${code}]`;
  });
  const bootStartedAt = Date.now();
  while (Date.now() - bootStartedAt < 30_000) {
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
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
  }
  await rm(pushConfigPath, { force: true }).catch(() => undefined);
}

/* ══════════════════════════ 浏览器注入桩 ══════════════════════════ */

/**
 * 页面脚本执行前注入（见文件头说明）：
 *  - `window.__notificationCalls`：所有「请求显示通知」的记录，source 区分构造器 / SW 兜底；
 *  - `window.__setNotificationMode("throw")`：让 new Notification() 抛 TypeError，模拟 iOS /
 *    Android Chrome；
 *  - 假 `navigator.serviceWorker`：register / getRegistration / ready 可用，注册对象带
 *    showNotification()，并且是 EventTarget（第 6 条用例直接派发 message 事件）；
 *  - `window.__setPageActive(bool)`：模拟用户是否正在看着泡泡（hasFocus / visibilityState）。
 * 注意：假的 SW 容器 + 删掉 window.PushManager，避免真去订阅系统推送（本机无推送服务）。
 */
function makeInitScript() {
  window.__notificationCalls = [];
  window.__notificationMode = "normal";
  const record = (source, title, options) => {
    const opts = options && typeof options === "object" ? options : {};
    window.__notificationCalls.push({
      source,
      title: title == null ? "" : String(title),
      body: typeof opts.body === "string" ? opts.body : "",
      tag: typeof opts.tag === "string" ? opts.tag : "",
      silent: opts.silent,
      requireInteraction: opts.requireInteraction,
      data:
        opts.data && typeof opts.data === "object"
          ? { conversationId: opts.data.conversationId, url: opts.data.url, kind: opts.data.kind }
          : null,
      at: Date.now(),
    });
  };

  class FakeNotification {
    constructor(title, options) {
      if (window.__notificationMode === "throw") {
        // iOS Safari / Android Chrome：new Notification() 抛 Illegal constructor。
        throw new TypeError("Illegal constructor");
      }
      record("constructor", title, options);
      this.title = String(title);
      this.options = options && typeof options === "object" ? options : {};
      this.onclick = null;
      this.closed = false;
    }
    close() {
      this.closed = true;
    }
  }
  FakeNotification.permission = "granted";
  FakeNotification.requestPermission = () => Promise.resolve("granted");
  window.Notification = FakeNotification;

  const fakeRegistration = {
    active: null,
    waiting: null,
    installing: null,
    scope: "/",
    showNotification(title, options) {
      record("sw", title, options);
      return Promise.resolve();
    },
    getNotifications() {
      return Promise.resolve([]);
    },
    pushManager: {
      getSubscription: () => Promise.resolve(null),
      subscribe: () => Promise.reject(new Error("e2e: 不订阅真实推送")),
    },
    update: () => Promise.resolve(),
    unregister: () => Promise.resolve(true),
    addEventListener() {},
    removeEventListener() {},
  };
  fakeRegistration.active = fakeRegistration;

  class FakeServiceWorkerContainer extends EventTarget {
    constructor() {
      super();
      this.ready = Promise.resolve(fakeRegistration);
      this.controller = fakeRegistration;
    }
    register() {
      return Promise.resolve(fakeRegistration);
    }
    getRegistration() {
      return Promise.resolve(fakeRegistration);
    }
    getRegistrations() {
      return Promise.resolve([fakeRegistration]);
    }
    startMessages() {}
  }
  const container = new FakeServiceWorkerContainer();
  try {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      get: () => container,
    });
  } catch (error) {
    window.__serviceWorkerInjectError = String(error);
  }
  try {
    // 让 pushSupported() 返回 false：本测试不验证 Web Push 订阅链路。
    delete window.PushManager;
  } catch {
    // 删不掉也不影响（假注册的 pushManager 不会真的订阅）。
  }
  window.__setNotificationMode = (mode) => {
    window.__notificationMode = String(mode);
  };

  // 出站 WebSocket 帧探针：只记 type / conversationId / seq，用来断言「已读回执真的发出去了」。
  // 必须包在页面脚本之前（socket 连接由 App 创建），否则会漏掉早于注入的帧。
  window.__wsSentFrames = [];
  try {
    const nativeSend = WebSocket.prototype.send;
    WebSocket.prototype.send = function instrumentedSend(data) {
      try {
        if (typeof data === "string") {
          const frame = JSON.parse(data);
          if (frame && typeof frame.type === "string") {
            window.__wsSentFrames.push({
              type: frame.type,
              conversationId:
                typeof frame.conversationId === "string" ? frame.conversationId : "",
              seq: typeof frame.seq === "number" ? frame.seq : null,
              at: Date.now(),
            });
          }
        }
      } catch {
        // 非 JSON 帧（理论上没有）忽略。
      }
      return nativeSend.call(this, data);
    };
  } catch {
    // 极老环境没有 WebSocket.prototype.send 时跳过，对应用例只会红不会崩。
  }

  window.__pageActive = true;
  Object.defineProperty(document, "hasFocus", {
    configurable: true,
    value: () => window.__pageActive === true,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (window.__pageActive === true ? "visible" : "hidden"),
  });
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => window.__pageActive !== true,
  });
  window.__setPageActive = (value) => {
    window.__pageActive = Boolean(value);
    window.dispatchEvent(new Event(value ? "focus" : "blur"));
    document.dispatchEvent(new Event("visibilitychange"));
  };
}

async function injectProbes(context) {
  await context.addInitScript(makeInitScript);
}

/* ══════════════════════════ 页面 helpers ══════════════════════════ */

/** 登录：全新 DB 上演示账号一键进入；如果 token 还在（刷新场景）就等应用自己起来。 */
async function login(context, label, name) {
  const page = await context.newPage();
  trackPage(page, label);
  await page.goto(base, { waitUntil: "networkidle" });
  if ((await page.locator(".app-shell").count()) === 0) {
    await clickDemoAccount(page, name);
  }
  await page.waitForSelector(".app-shell", { timeout: 30_000 });
  await page.waitForFunction(() => Boolean(document.querySelector(".connection.ok")), null, {
    timeout: 20_000,
  });
  await page.waitForTimeout(500);
  return page;
}

async function clickDemoAccount(page, name) {
  const demoRow = page.locator(".demo-account").filter({ hasText: name }).first();
  if ((await demoRow.count()) > 0) {
    await demoRow.click();
  } else {
    await page.getByRole("button", { name: new RegExp(name) }).first().click();
  }
}

async function readBootstrap(page) {
  return page.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch("/api/bootstrap", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`bootstrap ${response.status}`);
    return response.json();
  });
}

async function setPageActive(page, active) {
  await page.evaluate((value) => window.__setPageActive(value), active);
  await page.waitForTimeout(150);
}

/* ---------- 会话列表 / 未读红点 ---------- */

const conversationRow = (page, peerName) =>
  page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first();

/** 读某个会话行的未读状态：数字红点 / 免打扰小红点 / 预览的 unread 样式。 */
async function readConversationUnread(page, peerName) {
  return page.evaluate((name) => {
    const rows = [...document.querySelectorAll(".conversation")];
    const row = rows.find((item) =>
      (item.querySelector(".conversation-name")?.textContent ?? "").includes(name),
    );
    if (!row) {
      return { found: false, count: 0, hasUnread: false, badge: null, dot: false };
    }
    const badge = row.querySelector(".unread-badge");
    const dot = Boolean(row.querySelector(".unread-dot"));
    const unreadPreview = Boolean(row.querySelector(".conversation-preview.unread"));
    const count = badge ? Number((badge.textContent ?? "").trim()) || 0 : 0;
    return {
      found: true,
      count,
      hasUnread: Boolean(badge) || dot || unreadPreview,
      badge: badge ? (badge.textContent ?? "").trim() : null,
      dot,
      unreadPreview,
    };
  }, peerName);
}

async function waitForUnread(page, peerName, minCount, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ name, min }) => {
        const rows = [...document.querySelectorAll(".conversation")];
        const row = rows.find((item) =>
          (item.querySelector(".conversation-name")?.textContent ?? "").includes(name),
        );
        if (!row) return false;
        const badge = row.querySelector(".unread-badge");
        const count = badge ? Number((badge.textContent ?? "").trim()) || 0 : 0;
        const dot = Boolean(row.querySelector(".unread-dot"));
        const unreadPreview = Boolean(row.querySelector(".conversation-preview.unread"));
        return count >= min || (min > 0 && (dot || unreadPreview));
      },
      { name: peerName, min: minCount },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function waitForUnreadCleared(page, peerName, timeout = 8000) {
  try {
    await page.waitForFunction(
      (name) => {
        const rows = [...document.querySelectorAll(".conversation")];
        const row = rows.find((item) =>
          (item.querySelector(".conversation-name")?.textContent ?? "").includes(name),
        );
        if (!row) return true;
        return (
          !row.querySelector(".unread-badge") &&
          !row.querySelector(".unread-dot") &&
          !row.querySelector(".conversation-preview.unread")
        );
      },
      peerName,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 等会话预览出现指定文本 = 消息确实已经到达该页（用于「不该弹通知」的对照）。 */
async function waitConversationPreview(page, peerName, text, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ name, value }) => {
        const rows = [...document.querySelectorAll(".conversation")];
        const row = rows.find((item) =>
          (item.querySelector(".conversation-name")?.textContent ?? "").includes(name),
        );
        if (!row) return false;
        return (row.querySelector(".conversation-preview")?.textContent ?? "").includes(value);
      },
      { name: peerName, value: text },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/* ---------- 单栏导航：打开会话 / 返回列表 ---------- */

async function waitForChatOpen(page, peerName, timeout = 10_000) {
  try {
    await page.waitForFunction(
      (name) =>
        Boolean(document.querySelector(".app-shell.chat-open")) &&
        (document.querySelector(".chat-name")?.textContent ?? "").includes(name),
      peerName,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function openConversationFromList(page, peerName, timeout = 10_000) {
  const row = conversationRow(page, peerName);
  await row.waitFor({ state: "visible", timeout });
  await row.click();
  const opened = await waitForChatOpen(page, peerName, timeout);
  // 等 markActiveRead 的 350ms 定时器跑完，把「正在看」变成真的已读。
  await page.waitForTimeout(900);
  return opened;
}

async function backToList(page, timeout = 10_000) {
  const backButton = page
    .locator('.chat-head button[aria-label="返回"]:visible')
    .first();
  if ((await backButton.count()) === 0) return false;
  await backButton.click();
  try {
    await page.waitForFunction(
      () => !document.querySelector(".app-shell")?.classList.contains("chat-open"),
      null,
      { timeout },
    );
    await page.waitForTimeout(450);
    return true;
  } catch {
    return false;
  }
}

/** 当前页面的布局状态，失败时写进 detail 方便定位。 */
async function layoutState(page) {
  return page.evaluate(() => {
    const shell = document.querySelector(".app-shell");
    return {
      chatOpen: Boolean(shell?.classList.contains("chat-open")),
      momentsOpen: Boolean(shell?.classList.contains("moments-open")),
      chatName: (document.querySelector(".chat-name")?.textContent ?? "").trim(),
      chatVisible:
        Boolean(shell?.classList.contains("chat-open")) ||
        (document.querySelector(".chat")?.getBoundingClientRect().width ?? 0) > 0,
      sidebarVisible:
        (document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) > 0,
      url: window.location.href,
      width: window.innerWidth,
    };
  });
}

/* ---------- 通知探针 ---------- */

const notificationRecords = (page) =>
  page.evaluate(() =>
    (window.__notificationCalls ?? []).map((item) => ({ ...item })),
  );

function recordsForConversation(records, conversationId) {
  return records.filter(
    (item) =>
      (item.tag && item.tag.includes(conversationId)) ||
      (item.data && item.data.conversationId === conversationId),
  );
}

async function waitForNewNotification(page, conversationId, baseline, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ id, min }) =>
        (window.__notificationCalls ?? []).filter(
          (item) =>
            (item.tag ?? "").includes(id) ||
            (item.data && item.data.conversationId === id),
        ).length > min,
      { id: conversationId, min: baseline },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

function describeNotifications(records) {
  return JSON.stringify(
    records.slice(-3).map((item) => ({
      source: item.source,
      title: item.title,
      body: (item.body ?? "").slice(0, 40),
      tag: item.tag,
      data: item.data,
    })),
  );
}

/* ---------- 出站 WebSocket 帧（验证 conversation:read 真的发给了服务端） ---------- */

const outboundFrames = (page) =>
  page.evaluate(() => (window.__wsSentFrames ?? []).map((frame) => ({ ...frame })));

/** sinceIndex 之后、指定会话的 conversation:read 帧数量。 */
function countReadFrames(frames, conversationId, sinceIndex) {
  return frames
    .slice(sinceIndex)
    .filter(
      (frame) =>
        frame.type === "conversation:read" && frame.conversationId === conversationId,
    ).length;
}

/** 等 sinceIndex 之后出现 conversation:read 帧，且 seq >= minSeq（minSeq 为 null 时只要求存在）。 */
async function waitForReadFrame(page, conversationId, minSeq, sinceIndex, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ id, min, since }) =>
        (window.__wsSentFrames ?? []).slice(since).some(
          (frame) =>
            frame.type === "conversation:read" &&
            frame.conversationId === id &&
            (min == null || (typeof frame.seq === "number" && frame.seq >= min)),
        ),
      { id: conversationId, min: minSeq, since: sinceIndex },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 直接问服务端最新一条消息的 seq（比 UI 状态可靠，用来断言 read 帧的 seq 覆盖新消息）。 */
async function readLastMessageSeq(page, conversationId) {
  return page.evaluate(async (id) => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch(
      `/api/conversations/${encodeURIComponent(id)}/messages?limit=1`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok) throw new Error(`fetchMessages ${response.status}`);
    const data = await response.json();
    const list = Array.isArray(data.messages) ? data.messages : [];
    return list.length ? Number(list[list.length - 1].seq) || 0 : 0;
  }, conversationId);
}

/** 轮询服务端 bootstrap 的未读数直到等于期望值：WS 已读帧落地到服务端需要一点时间。 */
async function waitServerUnread(page, conversationId, expected, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const data = await readBootstrap(page);
      last =
        data.conversations.find((item) => item.id === conversationId)?.unreadCount ??
        null;
      if (last === expected) return { ok: true, value: last };
    } catch {
      // 网络抖动：继续轮询。
    }
    await sleep(250);
  }
  return { ok: false, value: last };
}

/* ---------- 发送消息 ---------- */

async function openChatOnSender(page, peerName) {
  const row = conversationRow(page, peerName);
  await row.waitFor({ state: "visible", timeout: 10_000 });
  await row.click();
  await page.waitForFunction(
    (name) => (document.querySelector(".chat-name")?.textContent ?? "").includes(name),
    peerName,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(250);
}

/** 林一在聊天里真实发一条消息：填 composer + 回车，等气泡出现确认已发。 */
async function sendFromComposer(page, peerName, text) {
  await openChatOnSender(page, peerName);
  const composer = page.locator(".composer textarea").first();
  await composer.waitFor({ state: "visible", timeout: 10_000 });
  await composer.fill(text);
  await composer.press("Enter");
  try {
    await page.waitForFunction(
      (value) =>
        [...document.querySelectorAll(".message-text")].some((node) =>
          (node.textContent ?? "").includes(value),
        ),
      text,
      { timeout: 8000 },
    );
  } catch {
    note("发送消息", `发送方 8s 内没看到自己的气泡：${text.slice(0, 40)}（继续断言）`);
  }
  await page.waitForTimeout(250);
}

/** 等聊天页里出现这条消息的气泡（= 收件人确实收到了）。 */
async function waitChatMessage(page, text, timeout = 8000) {
  try {
    await page.waitForFunction(
      (value) =>
        [...document.querySelectorAll(".message-text")].some((node) =>
          (node.textContent ?? "").includes(value),
        ),
      text,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/* ---------- SW → 页面消息 ---------- */

async function dispatchServiceWorkerOpenMessage(page, conversationId, url) {
  return page.evaluate(
    ({ id, target }) => {
      const container = navigator.serviceWorker;
      container.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "paopao:open-conversation",
            conversationId: id,
            url: target,
          },
        }),
      );
      return true;
    },
    { id: conversationId, target: url },
  );
}

/* ══════════════════════════ 测试主体 ══════════════════════════ */

let server = null;
let browser = null;

// 总超时看门狗：任何一步卡死都不会挂住（2 倍余量于正常耗时）。
const watchdog = setTimeout(() => {
  console.error("测试超时（>12 分钟），强制退出");
  process.exit(2);
}, 12 * 60 * 1000);
watchdog.unref?.();

await mkdir(scratchDir, { recursive: true });

try {
  /* ── 环境准备 ── */
  console.log("═══ 手机 / iPad 消息提醒回归 ═══");
  if (externalServer) {
    note("使用已有服务", base);
    if (!(await isServerUp(base))) throw new Error(`BASE_URL 服务不可达：${base}`);
  } else {
    await ensureStatic();
    await reportBuildState();
    server = await startOwnServer();
  }
  check("独立验证服务可用（/api/health 200）", await isServerUp(base), base);

  browser = await chromium.launch({
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });

  /* ── 发送方：林一（桌面 1280×860，双栏） ── */
  const senderContext = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
  });
  await injectProbes(senderContext);
  const pageSender = await login(senderContext, "A-林一(发送方)", SENDER_NAME);
  // 发送方页面保持「前台」：它的通知开关与本测试无关。
  await setPageActive(pageSender, true);

  const senderData = await readBootstrap(pageSender);
  const senderId = senderData.me.id;
  note("发送方", `${SENDER_NAME}=${senderId}`);

  /* ── 阶段 4：桌面 1280×860 双栏回归 ── */
  note(
    "阶段 4",
    "桌面双栏：正在看会话不弹通知；切到朋友圈后收到该会话消息要弹通知",
  );
  const desktopContext = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
  });
  await injectProbes(desktopContext);
  const pageDesktop = await login(desktopContext, "B-苏晚(桌面)", SUBJECT_NAME);
  await setPageActive(pageDesktop, true);

  const desktopData = await readBootstrap(pageDesktop);
  const subjectId = desktopData.me.id;
  note("收件方", `${SUBJECT_NAME}=${subjectId}`);
  const directConversation = desktopData.conversations.find(
    (item) => item.kind !== "group" && item.peer?.id === senderId,
  );
  if (!directConversation) {
    throw new Error(`${SUBJECT_NAME} 与 ${SENDER_NAME} 之间没有单聊会话，无法测试消息提醒`);
  }
  const conversationId = directConversation.id;
  // 阶段 6 用群聊验证「SW 消息打开的是另一个会话」，而不是本来就打开着的单聊。
  const groupConversation = desktopData.conversations.find(
    (item) => item.kind === "group",
  );
  const groupConversationId = groupConversation?.id ?? "";
  const groupName = groupConversation?.peer?.name ?? "群聊";
  note("会话", `${SENDER_NAME} ↔ ${SUBJECT_NAME} conversationId=${conversationId}`);
  note("群聊", `conversationId=${groupConversationId} name=${groupName}`);

  // 4a. 正在看该会话 → 不弹通知、未读 0。
  await openChatOnSender(pageDesktop, SENDER_NAME);
  const desktopNotifBaseline = recordsForConversation(
    await notificationRecords(pageDesktop),
    conversationId,
  ).length;
  const textDesktopViewing = `桌面凝视 ${stamp()}`;
  await sendFromComposer(pageSender, SUBJECT_NAME, textDesktopViewing);
  const desktopSawMessage = await waitChatMessage(pageDesktop, textDesktopViewing, 8000);
  await pageDesktop.waitForTimeout(2000);
  const desktopNotifsViewing = recordsForConversation(
    await notificationRecords(pageDesktop),
    conversationId,
  ).length;
  const desktopUnreadViewing = await readConversationUnread(pageDesktop, SENDER_NAME);
  check(
    "桌面 1280×860：正在看该会话时收到消息 → 不弹通知（回归）",
    desktopSawMessage && desktopNotifsViewing === desktopNotifBaseline,
    `期望新增 0 条通知，实际新增 ${desktopNotifsViewing - desktopNotifBaseline} 条；消息已到达=${desktopSawMessage}`,
  );
  check(
    "桌面 1280×860：正在看该会话时 → 未读数保持 0（回归）",
    desktopUnreadViewing.count === 0 && !desktopUnreadViewing.hasUnread,
    `期望未读 0，实际 ${JSON.stringify(desktopUnreadViewing)}`,
  );

  // 4b. 切到朋友圈（view === "moments"）→ 该会话消息要弹通知。
  const momentsEntry = pageDesktop
    .locator('button[aria-label="打开朋友圈"]:visible')
    .first();
  const momentsEntryVisible = (await momentsEntry.count()) > 0;
  if (momentsEntryVisible) {
    await momentsEntry.click();
    await pageDesktop
      .waitForFunction(
        () => Boolean(document.querySelector(".app-shell.moments-open")),
        null,
        { timeout: 10_000 },
      )
      .catch(() => undefined);
  }
  const desktopMomentsOpen = (await layoutState(pageDesktop)).momentsOpen;
  check("桌面：能切到朋友圈视图（准备回归场景）", desktopMomentsOpen, JSON.stringify(await layoutState(pageDesktop)));

  const desktopMomentsBaseline = recordsForConversation(
    await notificationRecords(pageDesktop),
    conversationId,
  ).length;
  // 这一段同时是「markActiveRead 触发 effect 依赖」的永久回归：看朋友圈时收到消息，
  // 待会儿点回聊天才应该补发 conversation:read，所以这里先记下出站帧基线。
  const desktopFramesBeforeMoments = (await outboundFrames(pageDesktop)).length;
  const textDesktopMoments = `桌面朋友圈 ${stamp()}`;
  await sendFromComposer(pageSender, SUBJECT_NAME, textDesktopMoments);
  const desktopMomentsArrived = await waitConversationPreview(
    pageDesktop,
    SENDER_NAME,
    textDesktopMoments,
    8000,
  );
  const desktopNotifiedOnMoments = await waitForNewNotification(
    pageDesktop,
    conversationId,
    desktopMomentsBaseline,
    8000,
  );
  const desktopMomentRecords = recordsForConversation(
    await notificationRecords(pageDesktop),
    conversationId,
  );
  const desktopMomentLast = desktopMomentRecords.at(-1);
  check(
    "桌面 1280×860：看朋友圈时收到该会话消息 → 要弹通知（回归）",
    desktopMomentsArrived && desktopNotifiedOnMoments,
    `期望新增 1 条通知，实际新增 ${desktopMomentRecords.length - desktopMomentsBaseline} 条；消息已到达=${desktopMomentsArrived}`,
  );
  check(
    "桌面 1280×860：朋友圈消息通知标题是发送者昵称、正文含消息内容",
    Boolean(
      desktopMomentLast &&
        desktopMomentLast.title === SENDER_NAME &&
        (desktopMomentLast.body ?? "").includes(textDesktopMoments),
    ),
    `期望 title=${SENDER_NAME}、body 含「${textDesktopMoments}」，实际 ${JSON.stringify({
      title: desktopMomentLast?.title,
      body: desktopMomentLast?.body,
    })}`,
  );
  await screenshot(pageDesktop, "notify-desktop-moments.png");

  /* ── 阶段 4c（永久回归）：朋友圈收到当前会话消息 → 停留 1.5s → 点回聊天才补发已读 ──
     根因：markActiveRead 的触发 effect 曾经漏了 view / mobileChat 依赖。看朋友圈时收到当前
     会话的消息，350ms 后的 markActiveRead 被「不在看会话」守卫拦掉；用户过一会儿点回聊天时
     activeId / messages / conversations 可能都没变，只有 view 变了 → effect 不重跑 →
     conversation:read 永远不发、未读清不掉、对方也收不到已读回执。 */
  note(
    "阶段 4c",
    "桌面：朋友圈收到当前会话消息 → 停留 1.5s → 点回聊天：未读清零 + 补发 conversation:read",
  );
  await pageDesktop.waitForTimeout(1800);
  const desktopMomentsUnreadAfterWait = await readConversationUnread(
    pageDesktop,
    SENDER_NAME,
  );
  const desktopMomentsReads = countReadFrames(
    await outboundFrames(pageDesktop),
    conversationId,
    desktopFramesBeforeMoments,
  );
  check(
    "桌面：看朋友圈时收到当前会话消息 → 停留 1.5s 不误标已读（未读保持、无 conversation:read）",
    desktopMomentsUnreadAfterWait.hasUnread && desktopMomentsReads === 0,
    `期望未读 >= 1 且 0 条 read 帧，实际 unread=${JSON.stringify(
      desktopMomentsUnreadAfterWait,
    )}、read 帧=${desktopMomentsReads} 条`,
  );
  const desktopMomentsSeq = await readLastMessageSeq(pageDesktop, conversationId);
  // 返回聊天有两条路径：手机单栏用朋友圈左上角返回按钮；桌面双栏的普通朋友圈没有
  // 返回按钮（CSS 只在单栏/prof 页显示），按产品设计是点侧栏会话切回聊天。
  const momentsBackButton = pageDesktop.locator(".moments-back:visible").first();
  const momentsBackVisible = (await momentsBackButton.count()) > 0;
  let backPath = "moments-back";
  if (momentsBackVisible) {
    await momentsBackButton.click();
  } else {
    backPath = "sidebar-conversation";
    const chatRow = conversationRow(pageDesktop, SENDER_NAME);
    await chatRow.waitFor({ state: "visible", timeout: 5000 }).catch(() => undefined);
    await chatRow.click().catch(() => undefined);
  }
  await pageDesktop
    .waitForFunction(
      () => !document.querySelector(".app-shell")?.classList.contains("moments-open"),
      null,
      { timeout: 10_000 },
    )
    .catch(() => undefined);
  const desktopBackCleared = await waitForUnreadCleared(pageDesktop, SENDER_NAME, 8000);
  const desktopBackReadSent = await waitForReadFrame(
    pageDesktop,
    conversationId,
    desktopMomentsSeq,
    desktopFramesBeforeMoments,
    8000,
  );
  const desktopBackServerUnread = await waitServerUnread(
    pageDesktop,
    conversationId,
    0,
    8000,
  );
  check(
    "桌面：从朋友圈点回聊天 → 未读清零 + 补发 conversation:read（永久回归）",
    desktopBackCleared && desktopBackReadSent,
    `期望点回聊天后未读清零、发出 seq>=${desktopMomentsSeq} 的 read 帧，实际 backPath=${backPath} cleared=${desktopBackCleared} readSent=${desktopBackReadSent}`,
  );
  check(
    "桌面：点回聊天后服务端未读为 0（bootstrap 校验，不只看 UI）",
    desktopBackServerUnread.ok,
    `期望服务端 unreadCount=0，实际 ${JSON.stringify(desktopBackServerUnread)}`,
  );
  await screenshot(pageDesktop, "notify-desktop-04-back-from-moments.png");
  await desktopContext.close();
  note("阶段 4", "桌面用例完成，关闭桌面收件方上下文（避免多端互相标已读）");

  /* ── 阶段 1 / 2 / 5 / 6：手机 390×844（iPhone UA，单栏） ── */
  note("阶段 1 / 2 / 5 / 6", "手机 390×844 单栏（iPhone UA）");
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: IPHONE_UA,
  });
  await injectProbes(mobileContext);
  const pageMobile = await login(mobileContext, "M-苏晚(手机)", SUBJECT_NAME);
  await setPageActive(pageMobile, true);

  const mobileLayout = await layoutState(pageMobile);
  check(
    "手机 390×844：单栏布局（聊天页默认收起，停在会话列表）",
    mobileLayout.width === 390 && !mobileLayout.chatOpen && mobileLayout.sidebarVisible,
    JSON.stringify(mobileLayout),
  );

  // 进入会话 → 返回列表：让 activeId 仍指向该会话，制造 bug 的触发条件。
  const mobileOpened = await openConversationFromList(pageMobile, SENDER_NAME);
  const mobileBacked = await backToList(pageMobile);
  const mobileUnreadAfterReset = await readConversationUnread(pageMobile, SENDER_NAME);
  check(
    "手机：打开会话再返回列表（activeId 仍指向该会话）→ 未读为 0 的干净起点",
    mobileOpened && mobileBacked && mobileUnreadAfterReset.count === 0,
    `opened=${mobileOpened} backed=${mobileBacked} unread=${JSON.stringify(mobileUnreadAfterReset)}`,
  );

  // 阶段 1：会话列表页收到「刚打开过的会话」的新消息 → 通知 + 未读红点（当前 bug 基线应红）。
  const mobileNotifBaseline = recordsForConversation(
    await notificationRecords(pageMobile),
    conversationId,
  ).length;
  const textMobileList = `手机列表 ${stamp()}`;
  await sendFromComposer(pageSender, SUBJECT_NAME, textMobileList);
  const mobileListArrived = await waitConversationPreview(
    pageMobile,
    SENDER_NAME,
    textMobileList,
    8000,
  );
  const [mobileNotified, mobileUnreadSeen] = await Promise.all([
    waitForNewNotification(pageMobile, conversationId, mobileNotifBaseline, 8000),
    waitForUnread(pageMobile, SENDER_NAME, 1, 8000),
  ]);
  const mobileRecords = recordsForConversation(
    await notificationRecords(pageMobile),
    conversationId,
  );
  const mobileLast = mobileRecords.at(-1);
  const mobileUnreadState = await readConversationUnread(pageMobile, SENDER_NAME);
  check(
    "手机 390×844：列表页收到刚打开会话的新消息 → 弹系统通知（基线应红）",
    mobileListArrived && mobileNotified,
    `期望新增 1 条通知（title=${SENDER_NAME}），实际新增 ${
      mobileRecords.length - mobileNotifBaseline
    } 条；消息已到达=${mobileListArrived}；records=${describeNotifications(mobileRecords)}`,
  );
  check(
    "手机 390×844：列表页收到该会话新消息 → 通知标题/正文/tag 正确",
    Boolean(
      mobileLast &&
        mobileLast.title === SENDER_NAME &&
        (mobileLast.body ?? "").includes(textMobileList) &&
        mobileLast.tag === `paopao-${conversationId}` &&
        mobileLast.data?.conversationId === conversationId,
    ),
    `期望 title=${SENDER_NAME}、body 含「${textMobileList}」、tag="paopao-${conversationId}"、data.conversationId="${conversationId}"，实际 ${JSON.stringify({
      title: mobileLast?.title,
      body: mobileLast?.body,
      tag: mobileLast?.tag,
      data: mobileLast?.data,
      source: mobileLast?.source,
    })}`,
  );
  check(
    "手机 390×844：列表页收到该会话新消息 → 会话列表出现未读红点（基线应红）",
    mobileUnreadSeen && mobileUnreadState.hasUnread,
    `期望未读 >= 1，实际 ${JSON.stringify(mobileUnreadState)}`,
  );
  await screenshot(pageMobile, "notify-mobile-01-list-unread.png");

  // 打开该会话 → 未读清零。
  const mobileReopened = await openConversationFromList(pageMobile, SENDER_NAME);
  const mobileUnreadCleared = await waitForUnreadCleared(pageMobile, SENDER_NAME, 8000);
  const mobileUnreadAfterOpen = await readConversationUnread(pageMobile, SENDER_NAME);
  check(
    "手机：打开该会话后未读清零",
    mobileReopened && mobileUnreadCleared,
    `opened=${mobileReopened} unread=${JSON.stringify(mobileUnreadAfterOpen)}`,
  );
  await screenshot(pageMobile, "notify-mobile-02-chat-open.png");

  /* ── 阶段 1c（永久回归）：列表页停留 ≥1500ms 再点开该会话，必须补发已读 ──
     根因：markActiveRead 的触发 effect 曾经漏了 mobileChat / view 依赖。上面「打开该会话后
     未读清零」是在 350ms 内点开的，靠 messages / conversations 变化碰巧通过；真实用户盯着
     会话列表看一会儿（>350ms）再点开时，activeId / messages / conversations 都没变，只有
     mobileChat 变了 → effect 不重跑 → conversation:read 永远不发、未读清不掉、对方收不到
     已读回执。这里显式等待 1.8s 复现时序，并校验出站帧 + 服务端 bootstrap 两份证据。 */
  note(
    "阶段 1c",
    "手机：列表页停留 ≥1500ms 再点开刚收到消息的会话：未读清零 + 补发 conversation:read（永久回归）",
  );
  const delayedBacked = await backToList(pageMobile);
  const delayedFramesBefore = (await outboundFrames(pageMobile)).length;
  const delayedNotifBaseline = recordsForConversation(
    await notificationRecords(pageMobile),
    conversationId,
  ).length;
  const textMobileDelayed = `手机延迟点开 ${stamp()}`;
  await sendFromComposer(pageSender, SUBJECT_NAME, textMobileDelayed);
  const delayedArrived = await waitConversationPreview(
    pageMobile,
    SENDER_NAME,
    textMobileDelayed,
    8000,
  );
  const delayedNotified = await waitForNewNotification(
    pageMobile,
    conversationId,
    delayedNotifBaseline,
    8000,
  );
  const delayedUnreadSeen = await waitForUnread(pageMobile, SENDER_NAME, 1, 8000);
  const delayedUnreadState = await readConversationUnread(pageMobile, SENDER_NAME);
  check(
    "手机：列表页再次收到该会话消息 → 通知 + 未读 1（延迟点开用例前置）",
    delayedBacked && delayedArrived && delayedNotified && delayedUnreadSeen,
    `期望到达 + 通知 + 未读 1，实际 backed=${delayedBacked} arrived=${delayedArrived} notified=${delayedNotified} unread=${JSON.stringify(
      delayedUnreadState,
    )}`,
  );
  // 模拟真实用户看列表（1.8s ≫ 350ms）：这段窗口里的 markActiveRead 应被「不在看会话」拦住。
  await pageMobile.waitForTimeout(1800);
  const delayedReadsBeforeOpen = countReadFrames(
    await outboundFrames(pageMobile),
    conversationId,
    delayedFramesBefore,
  );
  check(
    "手机：停留会话列表期间不会把未读误标已读（无 conversation:read 帧）",
    delayedReadsBeforeOpen === 0,
    `期望 0 条 conversation:read 帧，实际 ${delayedReadsBeforeOpen} 条`,
  );
  const delayedSeq = await readLastMessageSeq(pageMobile, conversationId);
  const delayedOpened = await openConversationFromList(pageMobile, SENDER_NAME);
  const delayedCleared = await waitForUnreadCleared(pageMobile, SENDER_NAME, 8000);
  const delayedReadSent = await waitForReadFrame(
    pageMobile,
    conversationId,
    delayedSeq,
    delayedFramesBefore,
    8000,
  );
  const delayedServerUnread = await waitServerUnread(
    pageMobile,
    conversationId,
    0,
    8000,
  );
  check(
    "手机：停留 1.5s 后点开该会话 → 未读清零 + 补发 conversation:read（永久回归）",
    delayedOpened && delayedCleared && delayedReadSent,
    `期望点开后未读清零、并发出 seq>=${delayedSeq} 的 read 帧，实际 opened=${delayedOpened} cleared=${delayedCleared} readSent=${delayedReadSent} unread=${JSON.stringify(
      await readConversationUnread(pageMobile, SENDER_NAME),
    )}`,
  );
  check(
    "手机：延迟点开后服务端未读为 0（bootstrap 校验，不只看 UI）",
    delayedServerUnread.ok,
    `期望服务端 unreadCount=0，实际 ${JSON.stringify(delayedServerUnread)}`,
  );
  await screenshot(pageMobile, "notify-mobile-04-delayed-open-read.png");

  // 阶段 2：正在看该会话时收到消息 → 不弹通知、不加未读。
  const mobileNotifViewingBaseline = recordsForConversation(
    await notificationRecords(pageMobile),
    conversationId,
  ).length;
  const textMobileViewing = `手机凝视 ${stamp()}`;
  await sendFromComposer(pageSender, SUBJECT_NAME, textMobileViewing);
  const mobileViewingArrived = await waitChatMessage(pageMobile, textMobileViewing, 8000);
  await pageMobile.waitForTimeout(2000);
  const mobileNotifsViewing = recordsForConversation(
    await notificationRecords(pageMobile),
    conversationId,
  ).length;
  const mobileUnreadViewing = await readConversationUnread(pageMobile, SENDER_NAME);
  check(
    "手机：正在看该会话时收到消息 → 不弹通知（保持原行为）",
    mobileViewingArrived && mobileNotifsViewing === mobileNotifViewingBaseline,
    `期望新增 0 条通知，实际新增 ${mobileNotifsViewing - mobileNotifViewingBaseline} 条；消息已到达=${mobileViewingArrived}`,
  );
  check(
    "手机：正在看该会话时收到消息 → 未读数保持 0（保持原行为）",
    !mobileUnreadViewing.hasUnread,
    `期望未读 0，实际 ${JSON.stringify(mobileUnreadViewing)}`,
  );

  // 阶段 6：SW → 页面 open-conversation 消息打开对应会话。
  const mobileBackedForSw = await backToList(pageMobile);
  await dispatchServiceWorkerOpenMessage(
    pageMobile,
    groupConversationId,
    `/?c=${encodeURIComponent(groupConversationId)}`,
  );
  const swOpened = await waitForChatOpen(pageMobile, groupName, 8000);
  const swLayout = await layoutState(pageMobile);
  check(
    "SW → 页面 open-conversation 消息 → App 打开对应会话（基线应红）",
    mobileBackedForSw && swOpened,
    `期望聊天页打开「${groupName}」，实际 ${JSON.stringify(swLayout)}`,
  );
  await screenshot(pageMobile, "notify-mobile-03-sw-open-conversation.png");
  await backToList(pageMobile);

  // 阶段 5：new Notification 抛 TypeError（iOS / Android Chrome）→ SW showNotification 兜底。
  await pageMobile.evaluate(() => window.__setNotificationMode("throw"));
  await setPageActive(pageMobile, false);
  const swNotifBaseline = recordsForConversation(
    await notificationRecords(pageMobile),
    conversationId,
  ).length;
  const errorsBeforeFallback = browserErrors.length;
  const textMobileFallback = `手机兜底 ${stamp()}`;
  await sendFromComposer(pageSender, SUBJECT_NAME, textMobileFallback);
  const fallbackNotified = await waitForNewNotification(
    pageMobile,
    conversationId,
    swNotifBaseline,
    9000,
  );
  const fallbackRecords = recordsForConversation(
    await notificationRecords(pageMobile),
    conversationId,
  );
  const fallbackLast = fallbackRecords.at(-1);
  const fallbackErrors = browserErrors.slice(errorsBeforeFallback);
  check(
    "手机：new Notification 抛 TypeError 时后台收到消息 → 走 registration.showNotification() 兜底（基线应红）",
    fallbackNotified,
    `期望新增 1 条 SW 通知，实际新增 ${
      fallbackRecords.length - swNotifBaseline
    } 条；records=${describeNotifications(fallbackRecords)}`,
  );
  check(
    "手机：SW 兜底通知的 title / body / tag / silent / data.conversationId 正确",
    Boolean(
      fallbackLast &&
        fallbackLast.source === "sw" &&
        fallbackLast.title === SENDER_NAME &&
        (fallbackLast.body ?? "").includes(textMobileFallback) &&
        // 消息通知固定 tag=paopao-<conversationId>（同会话后到的替换前一条），
        // requireInteraction=false（消息不要常驻屏幕），silent 必须是布尔。
        fallbackLast.tag === `paopao-${conversationId}` &&
        fallbackLast.requireInteraction === false &&
        typeof fallbackLast.silent === "boolean" &&
        fallbackLast.data?.conversationId === conversationId,
    ),
    `期望 {source:"sw", title:"${SENDER_NAME}", body 含「${textMobileFallback}」, tag:"paopao-${conversationId}", requireInteraction:false, silent:布尔, data.conversationId:"${conversationId}"}，实际 ${JSON.stringify(
      fallbackLast ?? null,
    )}`,
  );
  check(
    "手机：SW 兜底过程没有未处理异常 / pageerror",
    fallbackErrors.length === 0,
    fallbackErrors.join(" | ") || "无",
  );
  await pageMobile.evaluate(() => window.__setNotificationMode("normal"));
  await setPageActive(pageMobile, true);
  await mobileContext.close();
  note("阶段 1 / 2 / 5 / 6", "手机用例完成，关闭手机上下文");

  /* ── 阶段 3：iPad 竖屏 768×1024（iPad UA，单栏）== 阶段 1 ── */
  note("阶段 3", "iPad 竖屏 768×1024 单栏（iPad UA）：同阶段 1");
  const ipadContext = await browser.newContext({
    viewport: { width: 768, height: 1024 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: IPAD_UA,
  });
  await injectProbes(ipadContext);
  const pageIpad = await login(ipadContext, "I-苏晚(iPad)", SUBJECT_NAME);
  await setPageActive(pageIpad, true);

  const ipadLayout = await layoutState(pageIpad);
  check(
    "iPad 竖屏 768×1024：单栏布局（聊天页默认收起，停在会话列表）",
    ipadLayout.width === 768 && !ipadLayout.chatOpen && ipadLayout.sidebarVisible,
    JSON.stringify(ipadLayout),
  );

  const ipadOpened = await openConversationFromList(pageIpad, SENDER_NAME);
  const ipadBacked = await backToList(pageIpad);
  const ipadUnreadAfterReset = await readConversationUnread(pageIpad, SENDER_NAME);
  check(
    "iPad：打开会话再返回列表 → 未读为 0 的干净起点",
    ipadOpened && ipadBacked && ipadUnreadAfterReset.count === 0,
    `opened=${ipadOpened} backed=${ipadBacked} unread=${JSON.stringify(ipadUnreadAfterReset)}`,
  );

  const ipadNotifBaseline = recordsForConversation(
    await notificationRecords(pageIpad),
    conversationId,
  ).length;
  const textIpadList = `iPad列表 ${stamp()}`;
  await sendFromComposer(pageSender, SUBJECT_NAME, textIpadList);
  const ipadListArrived = await waitConversationPreview(pageIpad, SENDER_NAME, textIpadList, 8000);
  const [ipadNotified, ipadUnreadSeen] = await Promise.all([
    waitForNewNotification(pageIpad, conversationId, ipadNotifBaseline, 8000),
    waitForUnread(pageIpad, SENDER_NAME, 1, 8000),
  ]);
  const ipadRecords = recordsForConversation(
    await notificationRecords(pageIpad),
    conversationId,
  );
  const ipadLast = ipadRecords.at(-1);
  const ipadUnreadState = await readConversationUnread(pageIpad, SENDER_NAME);
  check(
    "iPad 竖屏：列表页收到刚打开会话的新消息 → 弹系统通知（基线应红）",
    ipadListArrived && ipadNotified,
    `期望新增 1 条通知（title=${SENDER_NAME}），实际新增 ${
      ipadRecords.length - ipadNotifBaseline
    } 条；消息已到达=${ipadListArrived}；records=${describeNotifications(ipadRecords)}`,
  );
  check(
    "iPad 竖屏：列表页收到该会话新消息 → 通知标题/正文正确",
    Boolean(
      ipadLast &&
        ipadLast.title === SENDER_NAME &&
        (ipadLast.body ?? "").includes(textIpadList),
    ),
    `期望 title=${SENDER_NAME}、body 含「${textIpadList}」，实际 ${JSON.stringify({
      title: ipadLast?.title,
      body: ipadLast?.body,
      source: ipadLast?.source,
    })}`,
  );
  check(
    "iPad 竖屏：列表页收到该会话新消息 → 会话列表出现未读红点（基线应红）",
    ipadUnreadSeen && ipadUnreadState.hasUnread,
    `期望未读 >= 1，实际 ${JSON.stringify(ipadUnreadState)}`,
  );
  await screenshot(pageIpad, "notify-ipad-01-list-unread.png");

  const ipadReopened = await openConversationFromList(pageIpad, SENDER_NAME);
  const ipadUnreadCleared = await waitForUnreadCleared(pageIpad, SENDER_NAME, 8000);
  check(
    "iPad：打开该会话后未读清零",
    ipadReopened && ipadUnreadCleared,
    JSON.stringify(await readConversationUnread(pageIpad, SENDER_NAME)),
  );
  await ipadContext.close();
  note("阶段 3", "iPad 用例完成，关闭 iPad 上下文");

  /* ── 阶段 7：冷启动 /?c=<conversationId> → 登录后自动打开该会话 ── */
  note("阶段 7", `冷启动 URL /?c=${conversationId}：登录 / bootstrap 后自动打开该会话`);
  const coldContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: IPHONE_UA,
  });
  await injectProbes(coldContext);
  const pageCold = await coldContext.newPage();
  trackPage(pageCold, "C-苏晚(冷启动)");
  await pageCold.goto(`${base}/?c=${encodeURIComponent(conversationId)}`, {
    waitUntil: "networkidle",
  });
  const coldDemoVisible = await pageCold
    .locator(".demo-account")
    .filter({ hasText: SUBJECT_NAME })
    .first()
    .count();
  if (coldDemoVisible > 0) await clickDemoAccount(pageCold, SUBJECT_NAME);
  await pageCold.waitForSelector(".app-shell", { timeout: 30_000 });
  await pageCold.waitForFunction(
    () => Boolean(document.querySelector(".connection.ok")),
    null,
    { timeout: 20_000 },
  );
  const coldOpened = await waitForChatOpen(pageCold, SENDER_NAME, 12_000);
  const coldLayout = await layoutState(pageCold);
  const coldUrlParams = await pageCold.evaluate(() => window.location.search);
  check(
    "冷启动 /?c=<id>：登录后自动打开该会话（基线应红）",
    coldOpened,
    `期望进入与「${SENDER_NAME}」的聊天页，实际 ${JSON.stringify(coldLayout)}`,
  );
  check(
    "冷启动 /?c=<id>：打开后把 URL 上的 c 参数清掉（只处理一次）",
    !coldUrlParams.includes("c="),
    `期望 search 不含 c=，实际 ${JSON.stringify(coldUrlParams)}`,
  );
  await screenshot(pageCold, "notify-cold-start-open.png");
  await coldContext.close();

  /* ── 阶段 8：全程 0 pageerror / 0 console error ── */
  check(
    "浏览器无 pageerror / console error（过滤 favicon 等已知噪音）",
    browserErrors.length === 0,
    browserErrors.slice(0, 5).join(" | ") || "无",
  );
} catch (error) {
  check(
    "测试脚本执行完成（无未捕获异常）",
    false,
    error instanceof Error ? error.message : String(error),
  );
  console.error(error);
} finally {
  clearTimeout(watchdog);
  try {
    if (browser) await browser.close();
  } catch {
    // 忽略关闭失败。
  }
  await stopOwnServer(server);
}

/* ══════════════════════════ 汇总 ══════════════════════════ */

const failed = results.filter((item) => !item.ok);
const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);

console.log("");
if (shots.length) {
  console.log("截图：");
  for (const shot of shots) console.log(`  - ${shot}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed（耗时 ${seconds}s）`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) {
    console.log(`  - ${item.name}${item.detail ? `：${item.detail}` : ""}`);
  }
  process.exitCode = 1;
}
