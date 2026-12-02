/**
 * 情侣证书 / 恋爱天数卡 · 独立端到端验收（Playwright + 真服务 + 真双账号）
 *
 * 契约：dsh-scratchpad/couple-certificate-contract.md
 *   验收标准 = §11.2 的 A–J；产品行为 / 文案 / data-testid 以 §4–§9 为准。
 *
 * 覆盖（逐项对应契约 §11.2）：
 *  A. 新用户绑定链路：注册 A → A 在首屏生成邀请码 → 注册 B → B 输入邀请码绑定 →
 *     成功页出现 onboarding-certificate-card / 入口按钮 → 点开弹层 → canvas 非空 →
 *     编号 = API relationships 的 bindingId 派生值 → 天数 = 1 → 隐私文案存在。
 *  B. 老情侣（演示账号 林一 13800000001 × 苏晚 13800000002）：右侧面板入口 →
 *     弹层编号稳定（关闭再开一致）→ 切天数卡（canvas 尺寸变化 / aria-selected）→
 *     切回证书；兄弟模式（林一 × 陈默）面板不出现证书入口。
 *  C. 保存：waitForEvent("download")，文件名 / PNG 魔数 / 大小 > 30KB。
 *  D. 发给 TA：toast「已发给苏晚」→ 自己聊天里出现 image 气泡 → API 消息 content 的
 *     mediaId/mime/size/width/height 合法 → 苏晚第二个浏览器 context 真收到同一条图片
 *     （DOM 图片 naturalWidth/Height 与 content 一致 + 苏晚 token 拉同一 mediaId 字节一致）。
 *  E. 默认不公开：弹层 / 面板入口没有公开 / 朋友圈 / 广场 / 分享按钮；未登录 GET
 *     /api/media/:id → 401；非会话成员也拿不到图片；不存在 /api/certificates（404）。
 *  F. 解绑：解绑后入口消失、已打开的弹层自动关闭（新账号 A/B 真解绑验证）。
 *  G. 边界：12 字长名字账号绑定 → 弹层 canvas 非空、不报错；reduced motion 下弹层内
 *     没有无限循环动画。
 *  H. 响应式 / 深色：390×844 + 深色弹层不横向溢出、按钮可见可点、隐私文案可见；
 *     另拍桌面浅色截图。
 *  I. 零 pageerror / console.error（屏蔽规则见下，并写进验证报告）。
 *  J. shots/couple-certificate/ ≥ 6 张截图。
 *
 * 服务生命周期（默认，脚本自带）：
 *   - 端口 18944 若有上一轮残留服务，先结束；用「全新 DB」spawn 独立 18944 服务，结束关闭；
 *   - 静态产物目录默认 .cache/cert-verifier（先跑 BUILD_OUT=.cache/cert-verifier node scripts/build.mjs）；
 *   - 复用外部服务：CERT_EXTERNAL_SERVER=1 BASE_URL=http://127.0.0.1:18944 node scripts/test-couple-certificate.mjs
 *
 * 环境变量：
 *   CERT_PORT / BASE_URL / CERT_STATIC_DIR / CERT_DB_PATH / CERT_EXTERNAL_SERVER
 *
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:18944 node scripts/test-couple-certificate.mjs
 *
 * 本脚本只读 app / shared / server 源码，绝不修改实现；发现 bug 报告给 Lead。
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.CERT_PORT ?? 18944);
const externalServer = process.env.CERT_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const shotsDir = path.resolve("shots/couple-certificate");
const demoCode = "123456";
const staticDir = path.resolve(process.env.CERT_STATIC_DIR ?? ".cache/cert-verifier");
const dbPath = path.resolve(process.env.CERT_DB_PATH ?? ".data/cert-verifier.db");
const logDir = path.resolve(".cache/cert-verifier-logs");
const serverLogPath = path.join(logDir, "e2e-cert-server.log");

/** 契约 §5.4：文件名与图片消息固定期望。 */
const CERTIFICATE_FILE_PREFIX = "泡泡情侣证书";
const DAYS_FILE_PREFIX = "泡泡恋爱天数卡";
/** 契约 §2：PP-XXXX-XXXX（大写十六进制）。 */
const SERIAL_PATTERN = /^PP-[0-9A-F]{4}-[0-9A-F]{4}$/;
/** 契约 §6.1：内部 ×2 渲染后的导出像素尺寸。 */
const LOGICAL = {
  certificate: { width: 1200, height: 800, pixelWidth: 2400, pixelHeight: 1600 },
  days: { width: 900, height: 1200, pixelWidth: 1800, pixelHeight: 2400 },
};
/** 契约 §5.2：隐私说明必须包含的语义。 */
const PRIVACY_KEYWORD = "不会公开";
const DEMO = {
  lin: { phone: "13800000001", name: "林一" },
  su: { phone: "13800000002", name: "苏晚" },
  chen: { phone: "13800000003", name: "陈默" },
};

await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const softFailures = [];
const shots = [];
const errors = [];
const warnings = [];

/** 断言：失败立即抛错（错误信息带检查名，最后能定位到具体一条）。 */
function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

/**
 * 软断言：记录失败但继续跑（用于「已知集成 bug 不阻断其余验收覆盖」的场景）。
 * 最终 exit code 仍为 1，失败检查名会在汇总与报告里逐条列出。
 */
function softCheck(condition, name) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
    return true;
  }
  softFailures.push(name);
  console.error(`  ✘ ${name}`);
  return false;
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

/**
 * I. 零报错的屏蔽规则（报告里会原样列出）：
 *   - favicon 相关（仓库里没有 favicon.ico，浏览器 404 属已知噪音）；
 *   - net::ERR_ABORTED（页面 / 弹层切换时被主动取消的请求）。
 * 其它任何 pageerror / console.error 都会让 I 失败。
 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  if (/net::ERR_ABORTED/i.test(text)) return true;
  return false;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 本地「今天」的 YYYY-MM-DD（文件名里的日期用当地日期）。 */
function todayDateDot() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * 契约 §2 / §5.4：取 bindingId 的字母数字字符 → 转大写 → 最后 8 位 → PP-XXXX-XXXX。
 * 不足 8 位时契约允许实现用 since + partner.id 确定性折叠，脚本只断言格式 / 稳定。
 */
function serialFromBindingId(bindingId) {
  const alnum = String(bindingId ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  if (alnum.length < 8) return null;
  const tail = alnum.slice(-8);
  return `PP-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

/* ══════════════════════════ 服务生命周期 ══════════════════════════ */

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
  console.log(`  端口 ${PORT} 已有服务（上一轮验证残留 pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // 已经退出。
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
        // 已经退出。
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
        `BUILD_OUT=${path.relative(process.cwd(), staticDir)} node scripts/build.mjs`,
    );
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  console.log(`  启动独立验证服务：PORT=${PORT} DB=${dbPath} STATIC=${staticDir}`);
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

/* ══════════════════════════ HTTP helpers ══════════════════════════ */

async function apiRaw(pathname, { method = "GET", token, body, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (token) requestHeaders.authorization = `Bearer ${token}`;
  if (body !== undefined) requestHeaders["content-type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = response.headers.get("content-type") ?? "";
  let data = null;
  if (contentType.includes("application/json")) {
    data = await response.json().catch(() => null);
  } else {
    await response.arrayBuffer().catch(() => undefined);
  }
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

async function login(phone, code = demoCode) {
  const data = await api("/api/auth/login", { method: "POST", body: { phone, code } });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return { token: data.token, user: data.user };
}

let phoneSeq = 0;
/** 注册全新账号（每次运行都新号，避免每日上限 / onboarding 状态互相污染）。 */
async function createAccount(name) {
  phoneSeq += 1;
  const phone = `199${String(Date.now()).slice(-6)}${String(phoneSeq).padStart(2, "0")}`;
  const data = await api("/api/auth/register", {
    method: "POST",
    body: { phone, name, password: `cert-verify-${phoneSeq}-pass` },
  });
  if (!data?.token || !data?.user) throw new Error(`注册失败 ${name}: ${JSON.stringify(data)}`);
  return { token: data.token, user: data.user, id: data.user.id, name: data.user.name, phone };
}

async function markOnboardingSeen(token) {
  await api("/api/me/onboarding-seen", { method: "POST", token });
  return token;
}

const bootstrap = (token) => api("/api/bootstrap", { token });
const relationshipsOf = async (token) =>
  (await api("/api/relationships", { token })).relationships;
const conversationsOf = async (token) =>
  (await api("/api/conversations", { token })).conversations;

function relationshipOf(list, mode) {
  return list.find((item) => (item.mode ?? "couple") === mode);
}

function findDirectConversation(list, peerId) {
  return list.find((item) => item.kind === "direct" && item.peer?.id === peerId);
}

async function waitRelationship(token, mode, predicate, label, timeout = 12000) {
  const startedAt = Date.now();
  let current = null;
  while (Date.now() - startedAt < timeout) {
    const list = await relationshipsOf(token);
    current = relationshipOf(list, mode);
    if (predicate(current)) return current;
    await sleep(150);
  }
  throw new Error(`超时等待关系状态：${label}（最后状态 ${JSON.stringify(current)}）`);
}

const inviteAs = async (token, mode) =>
  api("/api/relationships/invite", { method: "POST", token, body: { mode } });
const bindAs = async (token, code) =>
  api("/api/relationships/bind", { method: "POST", token, body: { code } });

/* ══════════════════════════ 浏览器 / 页面 helpers ══════════════════════════ */

let browser = null;
const contexts = [];

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

async function screenshot(page, file, locator = null) {
  const relative = String(file).replace(/^shots\//, "");
  const target = path.join(shotsDir, relative);
  if (locator) {
    await locator.screenshot({ path: target });
  } else {
    await page.screenshot({ path: target });
  }
  shots.push(target);
  console.log(`  📸 ${target}`);
  return target;
}

/** 有会话列表的主界面（演示账号 / 已绑定账号）。 */
async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.waitForTimeout(900);
}

/** 注册后第一屏（onboarding 首屏）。 */
async function waitForOnboarding(page) {
  await page.waitForSelector(".onboarding", { timeout: 20000 });
  await page.waitForTimeout(400);
}

async function newLoggedInPage(token, label, { viewport, mobile, storage } = {}) {
  const context = await browser.newContext({
    viewport: viewport ?? { width: 1440, height: 960 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  await context.addInitScript(
    ({ token: stored, extra }) => {
      localStorage.setItem("paopao_token", stored);
      for (const [key, value] of Object.entries(extra ?? {})) {
        localStorage.setItem(key, value);
      }
    },
    { token, extra: storage ?? {} },
  );
  const page = await context.newPage();
  trackPage(page, label);
  contexts.push(context);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  return { context, page };
}

function conversationRow(page, name) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
}

async function openConversation(page, name) {
  await conversationRow(page, name).click();
  await page.waitForFunction(
    (target) => document.querySelector(".chat-name")?.textContent?.includes(target) ?? false,
    name,
    { timeout: 10000 },
  );
  await page.waitForTimeout(700);
}

const relationshipPanel = (page) =>
  page.locator('[data-testid="relationship-panel"]').first();
const drawerPanel = (page) =>
  page.locator('.drawer [data-testid="relationship-panel"]').first();
const certificateCard = (page) => page.locator('[data-testid="couple-certificate-card"]').first();
const certificateEntry = (page) =>
  page.locator('[data-testid="couple-certificate-entry"]').first();
const modalRoot = (page) =>
  page.locator('[data-testid="couple-certificate-modal"]:visible').first();

async function waitPanelMode(page, mode, timeout = 12000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="relationship-panel"]')?.getAttribute("data-mode") ===
      expected,
    mode,
    { timeout },
  );
}

/** 手机端：聊天「更多」→ 关系空间抽屉入口。
 *  文案随关系状态变化：未绑定是「关系空间」，已绑定是 spaceLabel（情侣「我们的空间」）。 */
async function openMobileRelationshipDrawer(page, labelPattern = /关系空间|我们的空间/) {
  await page.locator('.chat-actions button[aria-label="更多"]').first().click();
  await page.waitForTimeout(400);
  const drawerItem = page.getByRole("button", { name: labelPattern }).first();
  await drawerItem.waitFor({ state: "visible", timeout: 5000 });
  await drawerItem.click();
  await page.locator(".drawer").waitFor({ state: "visible", timeout: 5000 });
  await page.waitForTimeout(700);
}

/* ══════════════════════════ 证书弹层 / Canvas helpers ══════════════════════════ */

async function waitModalOpen(page, timeout = 10000) {
  await page
    .locator('[data-testid="couple-certificate-modal"]')
    .first()
    .waitFor({ state: "visible", timeout });
  await page.waitForTimeout(200);
}

async function waitModalClosed(page, timeout = 8000) {
  const locator = page.locator('[data-testid="couple-certificate-modal"]');
  const count = await locator.count();
  if (count === 0) return;
  await locator.first().waitFor({ state: "hidden", timeout });
}

/**
 * 轮询 canvas：尺寸属性正确 + 中心区域已有真实像素（不是透明画布占位）。
 * 契约 §7：打开 / 切换样式后 300ms 内完成绘制；E2E 30ms 轮询直到非空。
 */
async function waitCanvasPainted(page, pixelWidth, pixelHeight, timeout = 8000) {
  await page.waitForFunction(
    ({ expectedWidth, expectedHeight }) => {
      const canvas = document.querySelector('[data-testid="certificate-canvas"]');
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      if (canvas.width !== expectedWidth || canvas.height !== expectedHeight) return false;
      const context = canvas.getContext("2d");
      if (!context) return false;
      const cropWidth = Math.min(160, canvas.width);
      const cropHeight = Math.min(160, canvas.height);
      try {
        const { data } = context.getImageData(
          Math.floor((canvas.width - cropWidth) / 2),
          Math.floor((canvas.height - cropHeight) / 2),
          cropWidth,
          cropHeight,
        );
        let painted = 0;
        const buckets = new Set();
        for (let index = 0; index < data.length; index += 4 * 31) {
          if (data[index + 3] > 0) {
            painted += 1;
            buckets.add(`${data[index] >> 4},${data[index + 1] >> 4},${data[index + 2] >> 4}`);
          }
        }
        return painted > 10 && buckets.size > 1;
      } catch {
        return false;
      }
    },
    { expectedWidth: pixelWidth, expectedHeight: pixelHeight },
    { timeout, polling: 30 },
  );
}

/** 读 canvas 真实像素统计：尺寸属性 / 绘制比例 / 颜色种类。 */
async function readCanvasStats(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="certificate-canvas"]');
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let painted = 0;
    let samples = 0;
    const buckets = new Set();
    for (let index = 0; index < data.length; index += 4 * 197) {
      samples += 1;
      if (data[index + 3] > 0) {
        painted += 1;
        buckets.add(`${data[index] >> 4},${data[index + 1] >> 4},${data[index + 2] >> 4}`);
      }
    }
    const rect = canvas.getBoundingClientRect();
    return {
      width: canvas.width,
      height: canvas.height,
      painted,
      samples,
      colorBuckets: buckets.size,
      cssWidth: Math.round(rect.width),
      cssHeight: Math.round(rect.height),
    };
  });
}

/** 读弹层 DOM 状态（role / 文案 / testid / 可视性 / 按钮集合）。 */
async function readModal(page) {
  const root = modalRoot(page);
  await root.waitFor({ state: "visible", timeout: 10000 });
  return root.evaluate((element) => {
    const text = (selector) =>
      (element.querySelector(selector)?.textContent ?? "").replace(/\s+/g, " ").trim();
    const dialog = element.querySelector('[role="dialog"]');
    const canvas = element.querySelector('[data-testid="certificate-canvas"]');
    const buttons = [...element.querySelectorAll("button")].map((button) => ({
      text: (button.textContent ?? "").replace(/\s+/g, " ").trim(),
      testid: button.getAttribute("data-testid"),
      ariaLabel: button.getAttribute("aria-label"),
      disabled: button.disabled,
      visible: button.offsetParent !== null,
    }));
    const tabs = [...element.querySelectorAll('[role="tab"]')].map((tab) => ({
      testid: tab.getAttribute("data-testid"),
      text: (tab.textContent ?? "").replace(/\s+/g, " ").trim(),
      selected: tab.getAttribute("aria-selected"),
      active: tab.getAttribute("data-active"),
      disabled: tab.disabled,
    }));
    const privacy = element.querySelector('[data-testid="certificate-privacy-note"]');
    const overlayRect = element.getBoundingClientRect();
    const dialogRect = dialog?.getBoundingClientRect() ?? null;
    return {
      exists: true,
      role: dialog?.getAttribute("role") ?? element.getAttribute("role"),
      ariaModal: dialog?.getAttribute("aria-modal") ?? element.getAttribute("aria-modal"),
      ariaLabel: dialog?.getAttribute("aria-label") ?? element.getAttribute("aria-label"),
      modalTitle: text("h2"),
      serialText: text('[data-testid="certificate-serial"]'),
      daysText: text('[data-testid="certificate-days"]'),
      privacyText: text('[data-testid="certificate-privacy-note"]'),
      privacyVisible: Boolean(privacy) && privacy.offsetParent !== null,
      tabs,
      buttons,
      anchors: [...element.querySelectorAll("a")].map((anchor) => anchor.getAttribute("href")),
      canvasWidth: canvas instanceof HTMLCanvasElement ? canvas.width : null,
      canvasHeight: canvas instanceof HTMLCanvasElement ? canvas.height : null,
      canvasTestId: canvas?.getAttribute("data-testid") ?? null,
      overlayRect: {
        x: overlayRect.x,
        y: overlayRect.y,
        width: overlayRect.width,
        height: overlayRect.height,
      },
      dialogRect: dialogRect
        ? { x: dialogRect.x, y: dialogRect.y, width: dialogRect.width, height: dialogRect.height }
        : null,
      activeElementTestId:
        document.activeElement?.getAttribute("data-testid") ??
        document.activeElement?.getAttribute("aria-label") ??
        null,
      pageOverflow: {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        bodyScrollWidth: document.body.scrollWidth,
      },
    };
  });
}

async function clickTab(page, variant) {
  await page.locator(`[data-testid="certificate-tab-${variant}"]`).first().click();
}

async function waitToast(page, expectedText, timeout = 10000) {
  await page.waitForFunction(
    (target) => {
      const toast = document.querySelector(".toast, .onboarding-toast");
      return Boolean(toast) && (toast.textContent ?? "").includes(target);
    },
    expectedText,
    { timeout, polling: 100 },
  );
  return expectedText;
}

function buttonTexts(modal) {
  return modal.buttons.map((button) => `${button.text} ${button.ariaLabel ?? ""}`);
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let failure = null;
console.log(`\n情侣证书 / 恋爱天数卡 E2E · 目标服务 ${base}\n`);

try {
  if (externalServer) {
    if (!(await isServerUp(base))) {
      throw new Error(`CERT_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
    }
    console.log(`  使用已运行的验证服务 ${base}`);
  } else {
    server = await startOwnServer();
  }

  /* ── 0. 前置：服务可达 / seed / 登录 ─────────────────────────────────── */
  console.log("\n── 0. 前置：服务 / seed / 演示账号登录 ──");
  const version = await api("/api/version").catch((error) => {
    throw new Error(`服务 ${base} 不可用（${error.message}）。请先构建并启动独立验证服务。`);
  });
  check(Boolean(version.id), `验证服务可达（build id=${version.id}）`);

  const lin = await login(DEMO.lin.phone);
  const su = await login(DEMO.su.phone);
  const chen = await login(DEMO.chen.phone);
  check(lin.user.name === DEMO.lin.name, "林一（13800000001）验证码登录成功");
  check(su.user.name === DEMO.su.name, "苏晚（13800000002）验证码登录成功");
  check(chen.user.name === DEMO.chen.name, "陈默（13800000003）验证码登录成功");

  const linBoot = await bootstrap(lin.token);
  const seedCouple = relationshipOf(linBoot.relationships, "couple");
  check(
    Boolean(seedCouple?.active) && seedCouple.partner?.name === DEMO.su.name,
    `seed：林一已和苏晚绑定情侣（partner=${seedCouple?.partner?.name}）`,
  );
  check(
    typeof seedCouple?.bindingId === "string" && seedCouple.bindingId.length > 0,
    `seed：情侣关系带稳定 bindingId（${seedCouple?.bindingId}）`,
  );
  const seedDays = seedCouple?.days;
  check(
    Number.isInteger(seedDays) && seedDays >= 1,
    `seed：关系天数 ≥ 1（days=${seedDays}）`,
  );
  // 契约 §2：bindingId 少于 8 位字母数字时，编号由 since + partner.id 确定性折叠补足，
  // 不能再用「末 8 位」直接推导（演示 seed 的 bindingId 就是短值 b_lin_su）。
  const seedSerial = serialFromBindingId(seedCouple?.bindingId);
  if (seedSerial) {
    check(SERIAL_PATTERN.test(seedSerial), `seed：编号派生值合法（${seedSerial}）`);
  } else {
    console.log(
      `  · seed bindingId「${seedCouple?.bindingId}」不足 8 位字母数字 → 编号按契约由 ` +
        `since + partner.id 确定性折叠；E2E 改用「DOM 格式 + 关开稳定 + 跨库确定性」断言（不猜折叠算法）`,
    );
  }
  /** Lead 在 18951 独立库 + 同一 seed 上烟测得到的折叠编号；用于跨库确定性对照。 */
  const SEED_SMOKE_SERIAL = "PP-B1BA-B3D8";

  browser = await chromium.launch({ headless: true });

  /* ══════════════════════════ A. 新用户绑定链路 ══════════════════════════ */
  console.log("\n── A. 新用户绑定链路（注册 A → 邀请码 → 注册 B → 输入邀请码） ──");
  const accountA = await createAccount("沈亦舟");
  const accountB = await createAccount("温以宁");
  console.log(`  新账号 A=${accountA.name}(${accountA.phone}) / B=${accountB.name}(${accountB.phone})`);

  const pageAInfo = await newLoggedInPage(accountA.token, "fresh-a");
  const pageA = pageAInfo.page;
  await waitForOnboarding(pageA);
  check(
    (await pageA.locator(".onboarding").getAttribute("data-step")) === "invite",
    "A：注册后第一屏是 onboarding 邀请步骤",
  );
  check(
    (await pageA.locator('[data-testid="onboarding-certificate-card"]').count()) === 0,
    "A：未绑定时成功页证书入口不存在",
  );

  await pageA.locator(".onboarding-actions button.onboarding-btn-primary").first().click();
  await pageA.waitForSelector('.onboarding[data-step="wait"]', { timeout: 15000 });
  const inviteCodeRaw = await pageA.locator(".onboarding-code-value").innerText();
  const inviteCode = inviteCodeRaw.replace(/\s+/g, "");
  check(
    /^[A-Z0-9]{6}$/.test(inviteCode),
    `A：首屏生成 6 位邀请码（${inviteCode}）`,
  );

  const pageBInfo = await newLoggedInPage(accountB.token, "fresh-b");
  const pageB = pageBInfo.page;
  await waitForOnboarding(pageB);
  await pageB.locator(".onboarding-top-link").first().click();
  await pageB.waitForSelector('.onboarding[data-step="enter"]', { timeout: 8000 });
  await pageB.locator("#onboarding-invite-code").fill(inviteCode);
  await pageB.locator(".onboarding-enter-card button.onboarding-btn-primary").first().click();
  await pageB.waitForSelector('.onboarding[data-step="success"]', { timeout: 20000 });
  console.log("  B：输入邀请码绑定成功，停留在成功页");

  const onboardingCard = pageB.locator('[data-testid="onboarding-certificate-card"]');
  await onboardingCard.waitFor({ state: "visible", timeout: 10000 });
  check(true, "A：绑定成功页出现 data-testid=onboarding-certificate-card");
  const onboardingCardText = (await onboardingCard.innerText()).replace(/\s+/g, " ");
  check(
    onboardingCardText.includes("你们的情侣证书已生成"),
    `A：成功页入口标题「你们的情侣证书已生成」（实际「${onboardingCardText.slice(0, 60)}…」）`,
  );
  check(
    onboardingCardText.includes("把第 1 天存下来"),
    "A：成功页入口说明「把第 1 天存下来，以后每一年都能重新领取」",
  );
  const onboardingEntry = pageB.locator('[data-testid="onboarding-certificate-entry"]');
  await onboardingEntry.waitFor({ state: "visible", timeout: 8000 });
  check(
    (await onboardingEntry.innerText()).replace(/\s+/g, " ").includes("查看我们的证书"),
    "A：成功页入口按钮「查看我们的证书」",
  );
  await pageB.waitForTimeout(300);
  await screenshot(pageB, "01-onboarding-entry-desktop-light.png");

  await onboardingEntry.click();
  await waitModalOpen(pageB);
  await waitCanvasPainted(
    pageB,
    LOGICAL.certificate.pixelWidth,
    LOGICAL.certificate.pixelHeight,
  );
  const freshModal = await readModal(pageB);
  const freshCanvas = await readCanvasStats(pageB);
  check(
    (await pageB.locator(".onboarding").isVisible()) === true,
    "A：弹层覆盖在成功页之上，但成功后页本身仍在（不提前结束首屏）",
  );
  check(Boolean(freshCanvas) && freshCanvas.width === 2400 && freshCanvas.height === 1600,
    `A：弹层 canvas 属性 = 2400×1600（实际 ${freshCanvas?.width}×${freshCanvas?.height}）`);
  check(
    Boolean(freshCanvas) && freshCanvas.painted > freshCanvas.samples * 0.5 && freshCanvas.colorBuckets >= 8,
    `A：canvas 是真实像素不是空白（绘制 ${freshCanvas?.painted}/${freshCanvas?.samples} 采样、` +
      `${freshCanvas?.colorBuckets} 种色）`,
  );
  check(
    freshModal.role === "dialog" && freshModal.ariaModal === "true",
    `A：弹层 role=dialog aria-modal=true（实际 role=${freshModal.role}, aria-modal=${freshModal.ariaModal}）`,
  );
  check(
    (freshModal.ariaLabel ?? "").includes("我们的情侣证书"),
    `A：dialog aria-label=我们的情侣证书（实际「${freshModal.ariaLabel}」）`,
  );
  check(
    freshModal.serialText.includes("证书编号"),
    `A：DOM 显示证书编号标签（实际「${freshModal.serialText}」）`,
  );
  check(
    freshModal.daysText.includes("在一起第 1 天"),
    `A：DOM 显示在一起第 1 天（实际「${freshModal.daysText}」）`,
  );
  check(
    freshModal.privacyVisible && freshModal.privacyText.includes(PRIVACY_KEYWORD),
    `A：隐私文案可见且含「不会公开」（实际「${freshModal.privacyText}」）`,
  );
  check(
    freshModal.privacyText.includes("只有你们两个人能看到"),
    "A：隐私文案包含「只有你们两个人能看到」",
  );

  const freshRelationship = await waitRelationship(
    accountB.token,
    "couple",
    (item) => Boolean(item?.active && item?.partner),
    "B 连接情侣关系",
  );
  check(
    freshRelationship.days === 1,
    `A：API relationships 中情侣天数 = 1（实际 ${freshRelationship.days}）`,
  );
  const freshSerial = serialFromBindingId(freshRelationship.bindingId);
  check(
    Boolean(freshSerial) && freshSerial === freshModal.serialText.match(/PP-[0-9A-F]{4}-[0-9A-F]{4}/)?.[0],
    `A：DOM 编号与 bindingId 派生一致（bindingId=${freshRelationship.bindingId} → ${freshSerial}；` +
      `DOM「${freshModal.serialText}」）`,
  );
  check(
    SERIAL_PATTERN.test(freshModal.serialText.match(/PP-[0-9A-F]{4}-[0-9A-F]{4}/)?.[0] ?? ""),
    "A：编号格式符合 PP-XXXX-XXXX",
  );
  await screenshot(pageB, "02-onboarding-modal-desktop-light.png");

  // 契约 §4.3 / §8.2：Esc 只关弹层，关闭后回到成功页（首屏不被提前结束）。
  await pageB.keyboard.press("Escape");
  await waitModalClosed(pageB);
  await pageB.waitForTimeout(300);
  check(
    (await pageB.locator(".onboarding").count()) === 1 &&
      (await pageB.locator(".onboarding").getAttribute("data-step")) === "success",
    "A：Esc 关闭弹层后仍停留在绑定成功页（不提前结束首屏）",
  );
  const focusAfterEsc = await pageB.evaluate(
    () =>
      document.activeElement?.getAttribute("data-testid") ??
      document.activeElement?.getAttribute("aria-label") ??
      null,
  );
  check(
    focusAfterEsc === "onboarding-certificate-entry",
    `A：Esc 关闭后焦点回到成功页入口按钮（实际 ${focusAfterEsc}）`,
  );
  const meAfterEsc = await api("/api/me", { token: accountB.token });
  check(
    meAfterEsc?.user?.onboardingSeen === false,
    `A：Esc 后服务端 onboardingSeen 仍为 false（证明 handleFinish 未被执行，实际 ${meAfterEsc?.user?.onboardingSeen}）`,
  );

  // 同一成功页：再开 → 关闭按钮关闭 → 仍在成功页（两条关闭路径都不提前结束首屏）。
  await onboardingEntry.click();
  await waitModalOpen(pageB);
  await pageB.locator('[data-testid="certificate-close"]').first().click();
  await waitModalClosed(pageB);
  await pageB.waitForTimeout(200);
  check(
    (await pageB.locator(".onboarding").count()) === 1 &&
      (await pageB.locator(".onboarding").getAttribute("data-step")) === "success",
    "A：关闭按钮关闭弹层后仍停留在成功页",
  );

  // 正常收尾：点「进入你们的空间」才标记 onboarding 已看并进主界面。
  await pageB.getByRole("button", { name: /进入你们的空间/ }).first().click();
  await pageB.waitForSelector(".onboarding", { state: "detached", timeout: 15000 }).catch(() => undefined);
  await pageB.locator(".onboarding").waitFor({ state: "hidden", timeout: 15000 }).catch(() => undefined);
  await waitForApp(pageB);
  const meAfterFinish = await api("/api/me", { token: accountB.token });
  check(
    meAfterFinish?.user?.onboardingSeen === true,
    `A：点「进入你们的空间」后服务端 onboardingSeen=true（实际 ${meAfterFinish?.user?.onboardingSeen}）`,
  );
  await waitForApp(pageB);
  await openConversation(pageB, accountA.name);
  await certificateCard(pageB).waitFor({ state: "visible", timeout: 10000 });
  check(
    (await certificateCard(pageB).innerText()).includes("我们的情侣证书"),
    "F：完成首屏后右侧面板出现证书入口卡",
  );
  await certificateEntry(pageB).click();
  await waitModalOpen(pageB);
  await waitCanvasPainted(pageB, LOGICAL.certificate.pixelWidth, LOGICAL.certificate.pixelHeight);
  console.log("  F：A 解绑前，B 的弹层保持打开");

  await api("/api/relationships/unbind", {
    method: "POST",
    token: accountA.token,
    body: { mode: "couple" },
  });
  await waitModalClosed(pageB, 12000);
  check(true, "F：A 解绑后，B 已打开的证书弹层自动关闭");
  await pageB.waitForFunction(
    () => !document.querySelector('[data-testid="couple-certificate-card"]'),
    null,
    { timeout: 12000 },
  );
  check(true, "F：解绑后右侧面板证书入口消失");
  const unboundState = await waitRelationship(
    accountB.token,
    "couple",
    (item) => !item || item.active !== true,
    "B 的关系变为未绑定",
  );
  check(
    !unboundState || unboundState.active !== true,
    "F：API relationships 确认情侣关系已解除",
  );

  /* ══════════════════════════ B. 老情侣（演示账号）面板入口 + 弹层 ══════════════════════════ */
  console.log("\n── B. 演示账号 林一 × 苏晚：面板入口 / 编号稳定 / 样式切换 ──");
  const linPageInfo = await newLoggedInPage(lin.token, "demo-lin");
  const linPage = linPageInfo.page;
  await waitForApp(linPage);
  await openConversation(linPage, DEMO.su.name);

  await certificateCard(linPage).waitFor({ state: "visible", timeout: 12000 });
  const panelCardText = (await certificateCard(linPage).innerText()).replace(/\s+/g, " ");
  check(
    panelCardText.includes("我们的情侣证书"),
    `B：右侧面板出现证书卡（实际「${panelCardText.slice(0, 50)}…」）`,
  );
  check(
    panelCardText.includes(`在一起第 ${seedDays} 天`) && panelCardText.includes("可保存"),
    `B：面板卡显示「在一起第 ${seedDays} 天 · 可保存、可发给 TA」`,
  );
  check(
    (await certificateEntry(linPage).innerText()).replace(/\s+/g, " ").includes("查看证书"),
    "B：面板入口按钮「查看证书」",
  );
  check(
    (await linPage.locator('[data-testid="couple-certificate-card"] button').allInnerTexts()).every(
      (text) => !/公开|朋友圈|广场|分享到/.test(text),
    ),
    "E：面板入口卡内没有「公开 / 朋友圈 / 广场 / 分享」按钮",
  );
  await screenshot(linPage, "03-panel-entry-desktop-light.png", certificateCard(linPage));

  await certificateEntry(linPage).click();
  await waitModalOpen(linPage);
  await waitCanvasPainted(
    linPage,
    LOGICAL.certificate.pixelWidth,
    LOGICAL.certificate.pixelHeight,
  );
  const demoModal = await readModal(linPage);
  const demoCanvas = await readCanvasStats(linPage);
  check(
    demoCanvas?.width === LOGICAL.certificate.pixelWidth &&
      demoCanvas?.height === LOGICAL.certificate.pixelHeight,
    `B：证书 canvas 尺寸 = ${LOGICAL.certificate.pixelWidth}×${LOGICAL.certificate.pixelHeight}`,
  );
  check(
    Boolean(demoCanvas) && demoCanvas.painted > demoCanvas.samples * 0.5 && demoCanvas.colorBuckets >= 8,
    `B：证书 canvas 非空白（${demoCanvas?.painted}/${demoCanvas?.samples} 采样、${demoCanvas?.colorBuckets} 色）`,
  );
  const demoSerialMatch = demoModal.serialText.match(/PP-[0-9A-F]{4}-[0-9A-F]{4}/)?.[0] ?? "";
  check(
    SERIAL_PATTERN.test(demoSerialMatch),
    `B：DOM 编号格式 PP-XXXX-XXXX（实际「${demoModal.serialText}」）`,
  );
  if (seedSerial) {
    check(
      demoModal.serialText === `证书编号 ${seedSerial}`,
      `B：DOM 编号 = 证书编号 ${seedSerial}（实际「${demoModal.serialText}」）`,
    );
  } else {
    check(
      demoModal.serialText === `证书编号 ${SEED_SMOKE_SERIAL}`,
      `B：seed 短 bindingId 折叠编号与 Lead 独立库（18951）烟测一致 ` +
        `${SEED_SMOKE_SERIAL}（跨库确定性；实际「${demoModal.serialText}」）`,
    );
  }
  check(
    demoModal.daysText === `在一起第 ${seedDays} 天`,
    `B：DOM 天数 = 在一起第 ${seedDays} 天（实际「${demoModal.daysText}」）`,
  );
  check(
    demoModal.privacyVisible && demoModal.privacyText.includes(PRIVACY_KEYWORD),
    "E：弹层常驻隐私说明「不会公开到朋友圈或广场」",
  );
  check(
    demoModal.tabs.length === 2 &&
      demoModal.tabs[0].selected === "true" &&
      demoModal.tabs[0].active === "true" &&
      demoModal.tabs[1].selected === "false",
    `B：默认选中「情侣证书」tab（aria-selected/data-active 正确）`,
  );
  check(
    demoModal.buttons.some(
      (button) => button.testid === "certificate-close" && button.ariaLabel === "关闭证书",
    ),
    "B：关闭按钮 aria-label=关闭证书（无障碍）",
  );
  check(
    demoModal.activeElementTestId === "certificate-close",
    `B：打开弹层后焦点在右上角关闭按钮（实际 ${demoModal.activeElementTestId}）`,
  );
  await screenshot(linPage, "04-certificate-desktop-light.png");

  // 编号稳定：关闭再打开一致；关闭后焦点回到入口按钮。
  await linPage.locator('[data-testid="certificate-close"]').first().click();
  await waitModalClosed(linPage);
  await linPage.waitForTimeout(200);
  const panelFocusAfterClose = await linPage.evaluate(
    () => document.activeElement?.getAttribute("data-testid") ?? null,
  );
  check(
    panelFocusAfterClose === "couple-certificate-entry",
    `B：关闭弹层后焦点回到面板入口按钮（实际 ${panelFocusAfterClose}）`,
  );
  await certificateEntry(linPage).click();
  await waitModalOpen(linPage);
  await waitCanvasPainted(linPage, 2400, 1600);
  const reopenedModal = await readModal(linPage);
  check(
    reopenedModal.serialText === demoModal.serialText,
    `B：关闭再打开编号一致（${reopenedModal.serialText}）`,
  );

  // §7 交互契约：点卡片不关闭 / 点遮罩关闭。
  await linPage.locator(".cert-dialog").first().click({ position: { x: 12, y: 12 } });
  await linPage.waitForTimeout(250);
  check(
    (await modalRoot(linPage).count()) === 1,
    "B：点弹层卡片内部不会关闭弹层",
  );
  await modalRoot(linPage).click({ position: { x: 5, y: 5 } });
  await waitModalClosed(linPage);
  check(true, "B：点遮罩空白处关闭弹层");

  // 重新打开，继续做样式切换。
  await certificateEntry(linPage).click();
  await waitModalOpen(linPage);
  await waitCanvasPainted(linPage, 2400, 1600);

  // 切「恋爱天数卡」：canvas 尺寸变化 + aria-selected。
  await clickTab(linPage, "days");
  await waitCanvasPainted(linPage, LOGICAL.days.pixelWidth, LOGICAL.days.pixelHeight);
  const daysModal = await readModal(linPage);
  const daysCanvas = await readCanvasStats(linPage);
  check(
    daysCanvas?.width === LOGICAL.days.pixelWidth && daysCanvas?.height === LOGICAL.days.pixelHeight,
    `B：切到天数卡 canvas = ${LOGICAL.days.pixelWidth}×${LOGICAL.days.pixelHeight}（实际 ${daysCanvas?.width}×${daysCanvas?.height}）`,
  );
  check(
    daysModal.tabs[1].selected === "true" && daysModal.tabs[1].active === "true",
    "B：天数卡 tab aria-selected=true + data-active=true",
  );
  check(
    daysModal.tabs[0].selected === "false",
    "B：切到天数卡后证书 tab aria-selected=false",
  );
  check(
    daysCanvas?.painted > daysCanvas?.samples * 0.5 && daysCanvas?.colorBuckets >= 8,
    `B：天数卡 canvas 非空白（${daysCanvas?.painted}/${daysCanvas?.samples} 采样、${daysCanvas?.colorBuckets} 色）`,
  );
  check(
    (await linPage.locator('[data-testid="certificate-save"]').innerText()).includes("保存图片"),
    "B：保存按钮文案「保存图片」",
  );
  check(
    (await linPage.locator('[data-testid="certificate-send"]').innerText()).includes("发给 TA"),
    "B：发送按钮文案「发给 TA」",
  );
  await screenshot(linPage, "05-days-desktop-light.png");

  // 切回证书。
  await clickTab(linPage, "certificate");
  await waitCanvasPainted(linPage, LOGICAL.certificate.pixelWidth, LOGICAL.certificate.pixelHeight);
  const backCanvas = await readCanvasStats(linPage);
  const backModal = await readModal(linPage);
  check(
    backCanvas?.width === 2400 && backCanvas?.height === 1600,
    "B：切回证书后 canvas = 2400×1600",
  );
  check(
    backModal.tabs[0].selected === "true" && backModal.tabs[1].selected === "false",
    "B：切回证书后 tab 选中态正确",
  );

  /* ══════════════════════════ C. 保存下载 ══════════════════════════ */
  console.log("\n── C. 保存图片：文件名 / PNG 魔数 / 大小 ──");
  const downloadPromise = linPage.waitForEvent("download", { timeout: 25000 });
  const saveToastPromise = waitToast(linPage, "证书已保存到本地", 10000).catch(() => null);
  await linPage.locator('[data-testid="certificate-save"]').first().click();
  const download = await downloadPromise;
  const saveToast = await saveToastPromise;
  const suggested = download.suggestedFilename();
  const downloadPath = await download.path();
  check(Boolean(downloadPath), "C：保存触发真实下载事件");
  const pngBytes = downloadPath ? await readFile(downloadPath) : Buffer.alloc(0);
  const expectedNamePattern = new RegExp(
    `^${CERTIFICATE_FILE_PREFIX}-${escapeRegExp(DEMO.lin.name)}×${escapeRegExp(
      DEMO.su.name,
    )}-\\d{4}-\\d{2}-\\d{2}\\.png$`,
  );
  check(
    expectedNamePattern.test(suggested),
    `C：下载文件名符合「${CERTIFICATE_FILE_PREFIX}-林一×苏晚-YYYY-MM-DD.png」（实际「${suggested}」）`,
  );
  check(
    suggested.includes(todayDateDot()),
    `C：文件名日期 = 今天（${todayDateDot()}，实际「${suggested}」）`,
  );
  const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  check(
    PNG_MAGIC.every((byte, index) => pngBytes[index] === byte),
    `C：下载内容是 PNG（魔数 89 50 4E 47，实际 ${[...pngBytes.subarray(0, 4)].join(" ")}）`,
  );
  check(
    pngBytes.length > 30 * 1024,
    `C：PNG 大小 > 30KB（实际 ${(pngBytes.length / 1024).toFixed(1)}KB）`,
  );
  check(
    Boolean(saveToast),
    "C：保存成功 toast「证书已保存到本地」",
  );

  /* ══════════════════════════ D. 发给 TA（真双端） ══════════════════════════ */
  console.log("\n── D. 发给 TA：自己聊天出现图片 + 苏晚第二个 context 真收到 ──");
  const linConversation = findDirectConversation(
    (await conversationsOf(lin.token)),
    su.user.id,
  );
  check(Boolean(linConversation), "D：找到林一×苏晚的单聊会话");
  const linMessagesBefore = await api(
    `/api/conversations/${encodeURIComponent(linConversation.id)}/messages?limit=30`,
    { token: lin.token },
  );
  const imagesBefore = (linMessagesBefore.messages ?? []).filter((m) => m.type === "image").length;
  const domImagesBefore = await linPage.locator('[data-testid="image-preview"]').count();

  await linPage.locator('[data-testid="certificate-send"]').first().click();
  await waitToast(linPage, "已发给苏晚", 20000);
  check(true, "D：发送成功 toast「已发给苏晚」");
  await linPage.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="image-preview"]').length >= expected,
    domImagesBefore + 1,
    { timeout: 15000 },
  );
  check(true, "D：林一聊天界面出现自己发出的图片气泡");

  const linMessagesAfter = await api(
    `/api/conversations/${encodeURIComponent(linConversation.id)}/messages?limit=30`,
    { token: lin.token },
  );
  const imageMessages = (linMessagesAfter.messages ?? []).filter(
    (message) => message.type === "image" && message.senderId === lin.user.id,
  );
  check(
    imageMessages.length === imagesBefore + 1,
    `D：服务端只新增 1 条图片消息（之前 ${imagesBefore}，之后 ${imageMessages.length}）`,
  );
  const sentMessage = imageMessages[imageMessages.length - 1];
  let sentContent = null;
  try {
    sentContent = JSON.parse(sentMessage.content);
  } catch {
    sentContent = null;
  }
  check(Boolean(sentContent), `D：图片消息 content 是 JSON（${sentMessage.content}）`);
  check(
    typeof sentContent?.mediaId === "string" && sentContent.mediaId.length > 0,
    `D：content.mediaId 合法（${sentContent?.mediaId}）`,
  );
  check(sentContent?.mime === "image/png", `D：content.mime = image/png（实际 ${sentContent?.mime}）`);
  check(
    sentContent?.size > 30 * 1024,
    `D：content.size > 30KB（实际 ${sentContent?.size}）`,
  );
  check(
    sentContent?.width === 2400 && sentContent?.height === 1600,
    `D：content.width/height = 2400×1600（实际 ${sentContent?.width}×${sentContent?.height}）`,
  );

  // 苏晚第二个浏览器 context：真收到同一条图片消息。
  const suPageInfo = await newLoggedInPage(su.token, "demo-su");
  const suPage = suPageInfo.page;
  await waitForApp(suPage);
  await openConversation(suPage, DEMO.lin.name);
  await suPage.waitForFunction(
    ({ width, height }) => {
      const images = [...document.querySelectorAll('[data-testid="image-preview"] img')];
      const last = images[images.length - 1];
      return Boolean(
        last &&
          last.complete &&
          last.naturalWidth === width &&
          last.naturalHeight === height,
      );
    },
    { width: sentContent.width, height: sentContent.height },
    { timeout: 20000 },
  );
  const suImage = await suPage.evaluate(() => {
    const images = [...document.querySelectorAll('[data-testid="image-preview"] img')];
    const last = images[images.length - 1];
    return last
      ? { naturalWidth: last.naturalWidth, naturalHeight: last.naturalHeight, src: last.src }
      : null;
  });
  check(
    suImage?.naturalWidth === 2400 && suImage?.naturalHeight === 1600,
    `D：苏晚端图片气泡真实尺寸 2400×1600（实际 ${suImage?.naturalWidth}×${suImage?.naturalHeight}）`,
  );
  check(
    (suImage?.src ?? "").startsWith("blob:"),
    "D：苏晚端图片走鉴权 media 接口加载（blob URL，不是公开直链）",
  );
  const suConversation = findDirectConversation(
    (await conversationsOf(su.token)),
    lin.user.id,
  );
  check(Boolean(suConversation), "D：苏晚同样找到林一单聊会话");
  const suMessages = await api(
    `/api/conversations/${encodeURIComponent(suConversation.id)}/messages?limit=30`,
    { token: su.token },
  );
  const receivedMessage = (suMessages.messages ?? []).find(
    (message) => message.id === sentMessage.id,
  );
  check(Boolean(receivedMessage), "D：苏晚的消息列表里出现同一条消息（同一 message id）");
  let receivedContent = null;
  try {
    receivedContent = receivedMessage ? JSON.parse(receivedMessage.content) : null;
  } catch {
    receivedContent = null;
  }
  check(
    receivedContent?.mediaId === sentContent?.mediaId &&
      receivedContent?.width === sentContent?.width &&
      receivedContent?.height === sentContent?.height,
    "D：双方拿到的 mediaId / 宽高完全一致（同一条图片消息）",
  );
  await screenshot(suPage, "06-chat-received-desktop-light.png");

  /* ══════════════════════════ E. 默认不公开 ══════════════════════════ */
  console.log("\n── E. 默认不公开：无公开按钮 / 媒体鉴权 / 无公开证书接口 ──");
  const freshModalState = await readModal(linPage);
  check(
    buttonTexts(freshModalState).every((text) => !/公开|朋友圈|广场|分享到朋友圈|分享链接/.test(text)),
    "E：弹层里没有「公开 / 朋友圈 / 广场 / 分享链接」按钮",
  );
  check(
    freshModalState.anchors.length === 0,
    `E：弹层里没有任何外链 a[href]（实际 ${freshModalState.anchors.length} 个）`,
  );
  const publicTestIds = await linPage.evaluate(() => {
    const root = document.querySelector('[data-testid="couple-certificate-modal"]');
    if (!root) return [];
    return [...root.querySelectorAll("[data-testid]")]
      .map((element) => element.getAttribute("data-testid") ?? "")
      .filter((testid) => /public|share|moment|square|qrcode/i.test(testid));
  });
  check(publicTestIds.length === 0, `E：弹层没有公开 / 分享 / 朋友圈类 testid（实际 ${publicTestIds.join(",")}）`);

  const mediaId = sentContent?.mediaId;
  const unauthMedia = await apiRaw(`/api/media/${encodeURIComponent(mediaId)}`);
  check(
    unauthMedia.status === 401,
    `E：未登录 GET /api/media/:id → 401（实际 ${unauthMedia.status}）`,
  );
  const outsiderMedia = await apiRaw(`/api/media/${encodeURIComponent(mediaId)}`, {
    token: chen.token,
  });
  check(
    outsiderMedia.status === 403 || outsiderMedia.status === 404,
    `E：非会话成员（陈默）拿不到证书图片（实际 ${outsiderMedia.status}）`,
  );
  const suMedia = await fetch(`${base}/api/media/${encodeURIComponent(mediaId)}`, {
    headers: { authorization: `Bearer ${su.token}` },
  });
  const suMediaBytes = Buffer.from(await suMedia.arrayBuffer());
  check(suMedia.status === 200, `E：苏晚（会话成员）能取到证书图片（实际 ${suMedia.status}）`);
  check(
    suMediaBytes.length === sentContent.size &&
      PNG_MAGIC.every((byte, index) => suMediaBytes[index] === byte),
    `E：苏晚拿到的就是同一张 PNG（${suMediaBytes.length} bytes，消息 content.size=${sentContent.size}）`,
  );

  const authedCertApi = await apiRaw("/api/certificates", { token: lin.token });
  check(
    authedCertApi.status === 404,
    `E：不存在公开证书接口 GET /api/certificates → 404（实际 ${authedCertApi.status}）`,
  );
  const unauthCertApi = await apiRaw("/api/certificates");
  check(
    unauthCertApi.status === 401,
    `E：未登录访问 /api/certificates 被拒绝（实际 ${unauthCertApi.status}）`,
  );

  await linPage.locator('[data-testid="certificate-close"]').first().click();
  await waitModalClosed(linPage);

  /* ══════════════════════════ B2. 兄弟模式不出现证书入口 ══════════════════════════ */
  console.log("\n── B2. 兄弟模式面板不出现证书入口 ──");
  const broInvite = await inviteAs(lin.token, "bro");
  const broBind = await bindAs(chen.token, broInvite.code);
  check(
    broBind.relationship?.mode === "bro" && broBind.relationship?.active === true,
    `B2：林一 × 陈默 绑定兄弟模式成功（mode=${broBind.relationship?.mode}）`,
  );
  await openConversation(linPage, DEMO.chen.name);
  await waitPanelMode(linPage, "bro");
  check(
    (await linPage.locator('[data-testid="couple-certificate-card"]').count()) === 0,
    "B2：兄弟关系面板不显示情侣证书入口卡",
  );
  check(
    (await linPage.locator('[data-testid="couple-certificate-entry"]').count()) === 0,
    "B2：兄弟关系面板不显示「查看证书」按钮",
  );

  /* ══════════════════════════ G. 长名字边界 + reduced motion ══════════════════════════ */
  console.log("\n── G. 12 字长名字边界 / reduced motion ──");
  const longNameA = "一二三四五六七八九十甲乙"; // 12 个字
  const longNameB = "子丑寅卯辰巳午未申酉戌亥"; // 12 个字
  const longA = await createAccount(longNameA);
  const longB = await createAccount(longNameB);
  await markOnboardingSeen(longA.token);
  await markOnboardingSeen(longB.token);
  const longInvite = await inviteAs(longA.token, "couple");
  const longBind = await bindAs(longB.token, longInvite.code);
  check(
    longBind.relationship?.active === true && longBind.relationship?.partner?.name === longNameA,
    `G：12 字长名字账号绑定成功（${longNameB} × ${longNameA}）`,
  );
  const longPageInfo = await newLoggedInPage(longB.token, "long-name");
  const longPage = longPageInfo.page;
  await waitForApp(longPage);
  await openConversation(longPage, longNameA);
  await certificateEntry(longPage).waitFor({ state: "visible", timeout: 12000 });
  await certificateEntry(longPage).click();
  await waitModalOpen(longPage);
  await waitCanvasPainted(longPage, 2400, 1600);
  const longCanvas = await readCanvasStats(longPage);
  const longModal = await readModal(longPage);
  check(
    longCanvas?.width === 2400 && longCanvas?.height === 1600,
    "G：长名字账号弹层 canvas 尺寸正确（2400×1600）",
  );
  check(
    longCanvas?.painted > longCanvas?.samples * 0.5 && longCanvas?.colorBuckets >= 8,
    `G：长名字证书 canvas 非空白（${longCanvas?.painted}/${longCanvas?.samples} 采样）`,
  );
  check(
    SERIAL_PATTERN.test(longModal.serialText.match(/PP-[0-9A-F]{4}-[0-9A-F]{4}/)?.[0] ?? ""),
    "G：长名字证书编号格式正常",
  );
  check(errors.length === 0, `G：长名字流程没有新增页面错误（实际 ${errors.length} 条）`);

  await longPage.locator('[data-testid="certificate-close"]').first().click();
  await waitModalClosed(longPage);
  await longPage.emulateMedia({ reducedMotion: "reduce" });
  await longPage.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(longPage);
  await openConversation(longPage, longNameA);
  await certificateEntry(longPage).waitFor({ state: "visible", timeout: 12000 });
  await certificateEntry(longPage).click();
  await waitModalOpen(longPage);
  await waitCanvasPainted(longPage, 2400, 1600);
  await longPage.waitForTimeout(500);
  const infiniteAnimations = await longPage.evaluate(() => {
    const root = document.querySelector('[data-testid="couple-certificate-modal"]');
    if (!root) return -1;
    return document.getAnimations().filter((animation) => {
      const target = animation.effect?.target;
      const timing = animation.effect?.getTiming?.();
      return (
        target instanceof Element &&
        root.contains(target) &&
        timing?.iterations === Infinity
      );
    }).length;
  });
  check(
    infiniteAnimations === 0,
    `G：prefers-reduced-motion: reduce 下弹层内没有无限循环动画（实际 ${infiniteAnimations} 个）`,
  );
  await longPage.locator('[data-testid="certificate-close"]').first().click();
  await waitModalClosed(longPage);

  /* ══════════════════════════ H. 390×844 深色 + 溢出 / 可点 ══════════════════════════ */
  console.log("\n── H. 390×844 深色：不横向溢出 / 按钮可点 / 隐私文案可见 ──");
  const darkInfo = await newLoggedInPage(lin.token, "mobile-dark", {
    viewport: { width: 390, height: 844 },
    mobile: true,
    storage: { "paopao-appearance": "dark" },
  });
  const darkPage = darkInfo.page;
  await waitForApp(darkPage);
  check(
    (await darkPage.evaluate(() => document.documentElement.getAttribute("data-resolved-appearance"))) ===
      "dark",
    "H：深色模式 data-resolved-appearance=dark 生效",
  );
  await openConversation(darkPage, DEMO.su.name);
  await openMobileRelationshipDrawer(darkPage);
  const darkCard = drawerPanel(darkPage).locator('[data-testid="couple-certificate-card"]').first();
  await darkCard.waitFor({ state: "visible", timeout: 12000 });
  check(true, "H：手机端抽屉面板里出现证书入口卡");
  await drawerPanel(darkPage).locator('[data-testid="couple-certificate-entry"]').first().click();
  await waitModalOpen(darkPage);
  await waitCanvasPainted(darkPage, 2400, 1600);
  const darkModalState = await readModal(darkPage);
  const darkCanvas = await readCanvasStats(darkPage);
  const overflow = await darkPage.evaluate(() => ({
    documentScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }));
  check(
    overflow.documentScrollWidth <= overflow.innerWidth + 1 &&
      overflow.bodyScrollWidth <= overflow.innerWidth + 1,
    `H：390×844 弹层打开后页面不横向溢出（scrollWidth=${overflow.documentScrollWidth}/${overflow.bodyScrollWidth}, innerWidth=${overflow.innerWidth}）`,
  );
  check(
    darkModalState.overlayRect.x >= -0.5 &&
      darkModalState.overlayRect.x + darkModalState.overlayRect.width <= 390.5,
    `H：遮罩不超出 390px 视口（x=${Math.round(darkModalState.overlayRect.x)}, w=${Math.round(darkModalState.overlayRect.width)}）`,
  );
  check(
    Boolean(darkModalState.dialogRect) &&
      darkModalState.dialogRect.x >= -0.5 &&
      darkModalState.dialogRect.x + darkModalState.dialogRect.width <= 390.5,
    `H：弹层卡片不横向溢出（x=${Math.round(darkModalState.dialogRect?.x ?? -1)}, w=${Math.round(
      darkModalState.dialogRect?.width ?? -1,
    )}）`,
  );
  check(
    darkCanvas?.cssWidth <= 390,
    `H：canvas 显示宽度不撑爆弹层（cssWidth=${darkCanvas?.cssWidth}）`,
  );
  const saveBox = await darkPage.locator('[data-testid="certificate-save"]').boundingBox();
  const sendBox = await darkPage.locator('[data-testid="certificate-send"]').boundingBox();
  const boxInside = (box) =>
    Boolean(box) && box.x >= -0.5 && box.x + box.width <= 390.5 && box.y >= -0.5 && box.y + box.height <= 844.5;
  check(
    boxInside(saveBox) && boxInside(sendBox),
    `H：保存 / 发送按钮都在 390×844 视口内（save=${Math.round(saveBox?.x ?? -1)},${Math.round(
      saveBox?.y ?? -1,
    )} send=${Math.round(sendBox?.x ?? -1)},${Math.round(sendBox?.y ?? -1)}）`,
  );
  check(
    (await darkPage.locator('[data-testid="certificate-save"]').isEnabled()) &&
      (await darkPage.locator('[data-testid="certificate-send"]').isEnabled()),
    "H：深色手机下保存 / 发送按钮可点",
  );
  check(
    darkModalState.privacyVisible && darkModalState.privacyText.includes(PRIVACY_KEYWORD),
    "H：深色手机下隐私文案可见且含「不会公开」",
  );
  await screenshot(darkPage, "07-mobile-dark-certificate.png");

  await clickTab(darkPage, "days");
  await waitCanvasPainted(darkPage, LOGICAL.days.pixelWidth, LOGICAL.days.pixelHeight);
  const darkDaysCanvas = await readCanvasStats(darkPage);
  const darkDaysOverflow = await darkPage.evaluate(() => ({
    documentScrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  check(
    darkDaysCanvas?.width === LOGICAL.days.pixelWidth &&
      darkDaysCanvas?.height === LOGICAL.days.pixelHeight,
    "H：深色手机切到天数卡 canvas = 1800×2400",
  );
  check(
    darkDaysCanvas?.painted > darkDaysCanvas?.samples * 0.5,
    "H：深色手机天数卡 canvas 非空白",
  );
  check(
    darkDaysOverflow.documentScrollWidth <= darkDaysOverflow.innerWidth + 1,
    `H：深色手机天数卡不横向溢出（scrollWidth=${darkDaysOverflow.documentScrollWidth}）`,
  );
  await screenshot(darkPage, "08-mobile-dark-days.png");

  /* ══════════════════════════ J. 截图数量 ══════════════════════════ */
  console.log("\n── J. 截图清单 ──");
  for (const shot of shots) console.log(`  · ${shot}`);
  check(shots.length >= 6, `J：截图 ≥ 6 张（实际 ${shots.length} 张）`);
  check(
    shots.every((shot) => shot.startsWith(shotsDir)),
    `J：所有截图都落在 ${path.relative(process.cwd(), shotsDir)}/`,
  );

  /* ══════════════════════════ I. 零页面报错 ══════════════════════════ */
  console.log("\n── I. 零 pageerror / console.error ──");
  check(
    errors.length === 0,
    `I：全程 0 pageerror / 0 console error（屏蔽 favicon / ERR_ABORTED，实际 ${errors.length} 条）` +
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
  const passed = !failure && softFailures.length === 0;
  console.log(
    `\n${passed ? "✔ 全部通过" : "✘ 未通过"}：${checks.length} 项检查通过，` +
      `失败 ${softFailures.length + (failure ? 1 : 0)} 项，截图 ${shots.length} 张，` +
      `页面错误 ${errors.length} 条`,
  );
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  }
  if (softFailures.length > 0) {
    console.log(`\n✘ 未通过的检查（软断言，其余检查已继续执行）：\n${softFailures.join("\n")}`);
  }
  if (errors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n${errors.join("\n")}`);
  }
  if (failure) {
    process.exitCode = 1;
    console.log(`\n失败详情：${failure.stack ?? failure.message}`);
  } else if (softFailures.length > 0) {
    process.exitCode = 1;
  }
}
