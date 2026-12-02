/**
 * AI 自动回复 ·「用你自己的 API」表单回归（契约见 AI_ASSISTANT_SPEC.md §1.5）。
 *
 * 用户不会填「接口地址 / 模型名」是真实问题（用户原话：「自动填一下，然后用户有可能不会填」）。
 * 这个脚本锁住三件事：
 *  1. 自动填好：打开表单时 DeepSeek 的接口地址和模型已经填好，用户只需要粘 Key；
 *     换服务商（OpenAI / Kimi）时地址和模型跟着换，预设项只读、不给填错的机会；
 *  2. 自动纠错：把密钥管理页面（platform.deepseek.com/api_keys）当接口地址粘 →
 *     自动切成对应服务商；把 Key 粘到地址栏 → 自动挪到 Key 栏；把地址粘到 Key 栏 →
 *     自动挪回地址栏；模型名只有预设下拉，写不出「deepseek」这种错法；
 *  3. 服务端兜底：直接调 API 时同样会把密钥页面纠正成接口地址、拒绝「模型名只写服务商」、
 *     继续拒绝 http / 内网地址（SSRF 防护不被自动纠错绕开）。
 *
 * 为什么自带服务生命周期：会写 ai_user_config 表，绝不能写用户正在用的演示库。
 * 用独立端口 + 全新 SQLite 库 + 冻结静态构建 + 一个假 key 的 AI 配置（sharedAvailable=true，
 * 表单入口才出现；全程不会真的调模型，也不烧真实额度）。
 *
 * Usage：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-config.mjs
 *
 * 可选环境变量：
 *   AI_CONFIG_E2E_PORT=18974              独立服务端口
 *   AI_CONFIG_E2E_REBUILD=1               强制重新构建静态产物
 *   AI_CONFIG_E2E_SKIP_BUILD=1            不构建，直接用已有 .cache/ai-config-e2e-dist
 *   AI_CONFIG_E2E_EXTERNAL_SERVER=1       连已有服务（BASE_URL / AI_CONFIG_E2E_BASE_URL）
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.AI_CONFIG_E2E_PORT ?? 18974);
const externalServer = process.env.AI_CONFIG_E2E_EXTERNAL_SERVER === "1";
const base = (
  process.env.AI_CONFIG_E2E_BASE_URL ??
  process.env.BASE_URL ??
  `http://127.0.0.1:${PORT}`
).replace(/\/$/, "");
const shotsDir = "shots";
const staticDir = path.resolve(
  process.env.AI_CONFIG_E2E_STATIC_DIR ?? ".cache/ai-config-e2e-dist",
);
const dbPath = path.resolve(process.env.AI_CONFIG_E2E_DB_PATH ?? ".data/ai-config-e2e.db");
const logDir = path.resolve(".cache/ai-config-e2e-logs");
const serverLogPath = path.join(logDir, "server.log");
const sharedAiConfigPath = path.join(logDir, "shared-ai.json");
const rebuild = process.env.AI_CONFIG_E2E_REBUILD === "1";
const skipBuild = process.env.AI_CONFIG_E2E_SKIP_BUILD === "1";
/** 假的平台 Key：只让 sharedAvailable=true，菜单里才会出现 AI 自动回复入口；不会真的调模型。 */
const FAKE_SHARED_KEY = "sk-e2e-shared-000000000000000000000000";
/** 用户在表单里填的假 Key（服务端只校验长度/字符，不会拿它调模型）。 */
const FAKE_USER_KEY = "sk-e2e-user-0123456789abcdef0123456789";
const DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1";
const DEEPSEEK_KEY_PAGE = "https://platform.deepseek.com/api_keys";

await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const shots = [];
const errors = [];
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

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function screenshot(page, file) {
  const shotPath = `${shotsDir}/${file}`;
  await page.screenshot({ path: shotPath, fullPage: false });
  shots.push(shotPath);
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

function buildStatic() {
  if (externalServer || skipBuild) return;
  const entry = path.join(staticDir, "index.html");
  if (!rebuild && existsSync(entry)) {
    console.log(
      `  使用已有静态构建 ${path.relative(process.cwd(), staticDir)}` +
        "（改过源码请 AI_CONFIG_E2E_REBUILD=1 或先跑 BUILD_OUT=… node scripts/build.mjs）",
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

/** 上一轮验证残留的服务先结束掉（只针对本脚本自己的端口，绝不碰 8787 / 8788）。 */
async function endExistingServerOnPort() {
  if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
  const initialPids = listPortPids();
  if (initialPids.length === 0) {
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
  return !(await isServerUp(base));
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
  // 平台默认额度：假 Key 只用于「AI 入口可见」，测试里不会调用模型。
  await writeFile(
    sharedAiConfigPath,
    JSON.stringify({ apiKey: FAKE_SHARED_KEY, baseUrl: DEEPSEEK_BASE_URL, model: "deepseek-chat" }),
  );
  console.log(
    `  启动独立验证服务：PORT=${PORT} DB=${path.relative(process.cwd(), dbPath)} ` +
      `STATIC=${path.relative(process.cwd(), staticDir)}`,
  );
  const env = {
    ...process.env,
    PORT: String(PORT),
    HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STATIC_DIR: staticDir,
    AI_CONFIG_PATH: sharedAiConfigPath,
    AI_ENC_KEY_PATH: path.join(logDir, "ai-enc.key"),
    AI_SHARED_KEY: "1",
  };
  // 别让本机 / 父进程里的真实密钥渗进验证服务。
  delete env.AI_API_KEY;
  delete env.AI_API_URL;
  delete env.AI_MODEL;
  delete env.AI_TIMEOUT_MS;
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env,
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

async function login(phone, code = "123456") {
  const data = await api("/api/auth/login", { method: "POST", body: { phone, code } });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return data;
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.waitForTimeout(600);
}

async function openPeiChat(page) {
  await page.locator(".conversation", { hasText: "苏晚" }).first().click();
  await page.waitForTimeout(700);
}

async function openAiModal(page) {
  const more = page.locator('.chat-actions button[title="更多"]');
  if (await more.count()) {
    await more.first().click();
  } else {
    // 手机端的「更多」被收进头部按钮组，取最后一颗。
    await page.locator(".chat-actions").last().locator("button").last().click();
  }
  await page.locator('[data-testid="menu-ai-auto-reply"]').click({ timeout: 8000 });
  await page.locator('[data-testid="ai-auto-modal"]').waitFor({ state: "visible", timeout: 8000 });
  await page.waitForTimeout(300);
}

async function openApiEditor(page) {
  const editor = page.locator('[data-testid="ai-api-editor"]');
  if (await editor.isVisible().catch(() => false)) return;
  await page.locator('[data-testid="ai-api-toggle"]').click();
  await editor.waitFor({ state: "visible", timeout: 5000 });
  await page.waitForTimeout(250);
}

/** 直接派发一次 paste 事件（Playwright 没有「粘到指定输入框」的 API）。 */
async function pasteInto(page, selector, text) {
  await page.locator(selector).evaluate((element, value) => {
    element.focus();
    const data = new DataTransfer();
    data.setData("text", value);
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
  await page.waitForTimeout(200);
}

async function waitText(page, selector, expected, timeout = 8000) {
  await page.waitForFunction(
    ({ selector, expected }) => {
      const node = document.querySelector(selector);
      return Boolean(node && (node.textContent ?? "").includes(expected));
    },
    { selector, expected },
    { timeout },
  );
}

async function baseUrlValue(page) {
  return page.locator('[data-testid="ai-api-base-url"]').inputValue();
}

async function modelValue(page) {
  return page.locator('[data-testid="ai-api-model"]').inputValue();
}

async function presetIsOn(page, id) {
  const className = (await page.locator(`[data-testid="ai-api-preset-${id}"]`).getAttribute("class")) ?? "";
  return className.includes("on");
}

async function fixNote(page) {
  return (await page.locator('[data-testid="ai-api-fix"]').innerText().catch(() => "")).trim();
}

async function noHorizontalOverflow(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth <= doc.clientWidth + 1;
  });
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;
let failure = null;
const contexts = [];

console.log(`\nAI 自动回复 · 自带 API 表单 E2E · 目标服务 ${base}\n`);

try {
  if (externalServer) {
    if (!(await isServerUp(base))) {
      throw new Error(`AI_CONFIG_E2E_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
    }
    console.log(`  使用已运行的验证服务 ${base}`);
  } else {
    buildStatic();
    server = await startOwnServer();
  }

  /* ── 0. 服务 / 构建 / 登录 ─────────────────────────────────────────── */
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

  const lin = await login("13800000001");
  check(lin.user.name === "林一", "演示账号林一（13800000001）验证码登录成功");
  browser = await chromium.launch({ headless: true });
  const initialConfig = await api("/api/ai/config", { token: lin.token });
  check(
    initialConfig.own.configured === false && initialConfig.sharedAvailable === true,
    "初始状态：没接入自己的 API，平台默认额度可用（表单入口可见）",
  );

  /* ── 1. 服务端兜底（HTTP 契约）─────────────────────────────────────── */
  console.log("\n── 1. 服务端兜底：同样是「不会填」也不会存坏配置 ──");
  const putConfig = (body) =>
    apiRaw("/api/ai/config", { method: "PUT", token: lin.token, body });

  const keyPagePut = await putConfig({
    apiKey: FAKE_USER_KEY,
    baseUrl: DEEPSEEK_KEY_PAGE,
    model: "deepseek-chat",
  });
  check(
    keyPagePut.status === 200 && keyPagePut.data?.own?.baseUrl === DEEPSEEK_BASE_URL,
    `密钥页面被服务端自动纠正成接口地址（${keyPagePut.data?.own?.baseUrl}）`,
  );
  check(
    !JSON.stringify(keyPagePut.data).includes(FAKE_USER_KEY) &&
      (keyPagePut.data?.own?.keyHint ?? "").includes("****"),
    `保存响应只回 Key 尾号（${keyPagePut.data?.own?.keyHint}）`,
  );

  const configAfterSave = await api("/api/ai/config", { token: lin.token });
  check(
    !JSON.stringify(configAfterSave).includes(FAKE_USER_KEY),
    "GET /api/ai/config 不含明文 Key",
  );

  const modelNameOnly = await putConfig({
    apiKey: FAKE_USER_KEY,
    baseUrl: DEEPSEEK_BASE_URL,
    model: "deepseek",
  });
  check(
    modelNameOnly.status === 400 &&
      /模型名要写具体模型/.test(modelNameOnly.data?.error ?? ""),
    `模型名只写「deepseek」被拒绝并给出正确写法（${modelNameOnly.data?.error}）`,
  );

  const chatCompletionsPut = await putConfig({
    apiKey: FAKE_USER_KEY,
    baseUrl: `${DEEPSEEK_BASE_URL}/chat/completions`,
    model: "deepseek-chat",
  });
  check(
    chatCompletionsPut.status === 200 && chatCompletionsPut.data?.own?.baseUrl === DEEPSEEK_BASE_URL,
    "完整请求地址 /chat/completions 被自动去掉后保存",
  );

  const insecurePut = await putConfig({
    apiKey: FAKE_USER_KEY,
    baseUrl: "http://api.deepseek.com/v1",
    model: "deepseek-chat",
  });
  check(
    insecurePut.status === 400 && /必须是 https/.test(insecurePut.data?.error ?? ""),
    "http 地址仍被拒绝（自动纠错没有绕过 SSRF 防护）",
  );

  const privatePut = await putConfig({
    apiKey: FAKE_USER_KEY,
    baseUrl: "https://127.0.0.1/v1",
    model: "deepseek-chat",
  });
  check(
    privatePut.status === 400 && /内网地址/.test(privatePut.data?.error ?? ""),
    "内网地址仍被拒绝",
  );

  await api("/api/ai/config", { method: "DELETE", token: lin.token });
  check(
    (await api("/api/ai/config", { token: lin.token })).own.configured === false,
    "清掉服务端配置，回到「没接入」的初始态",
  );

  /* ── 2. 桌面：自动填好 + 只读预设 + 换服务商 ───────────────────────── */
  console.log("\n── 2. 桌面：打开就填好，用户只要粘 Key ──");
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
  });
  contexts.push(desktopContext);
  await desktopContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
    localStorage.setItem("paopao-appearance", "light");
    localStorage.removeItem("paopao-theme");
  }, lin.token);
  const page = await desktopContext.newPage();
  trackPage(page, "desktop");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);
  await openPeiChat(page);
  await openAiModal(page);

  const summaryBefore = (await page.locator('[data-testid="ai-api-summary"]').innerText()).trim();
  check(summaryBefore.includes("平台默认额度"), `初始摘要提示可用平台默认额度（${summaryBefore}）`);
  await openApiEditor(page);
  check(true, "点「接入我的 API」展开表单");

  const intro = (await page.locator(".ai-api-intro").innerText()).replace(/\s+/g, "");
  check(intro.includes("已经自动填好") && intro.includes("粘贴"), `表单第一句就说明只需要粘 Key（${intro}）`);
  check((await baseUrlValue(page)) === DEEPSEEK_BASE_URL, `接口地址已自动填好（${DEEPSEEK_BASE_URL}）`);
  check((await modelValue(page)) === "deepseek-chat", "模型名已自动填好（deepseek-chat）");
  check(
    (await page.locator('[data-testid="ai-api-base-url"]').evaluate((element) => element.readOnly)) === true,
    "预设模式下接口地址只读，不给填错的机会",
  );
  check(
    (await page.locator('[data-testid="ai-api-model"]').evaluate((element) => element.tagName)) === "SELECT",
    "预设模式下模型名是下拉（只有合法模型可选）",
  );
  check(
    (await page.locator('[data-testid="ai-api-model"] option').allInnerTexts()).includes("deepseek-reasoner"),
    "模型下拉里有该服务商的其它可选模型",
  );
  const keyLink = page.locator('[data-testid="ai-api-key-link"]');
  check(
    (await keyLink.getAttribute("href")) === DEEPSEEK_KEY_PAGE &&
      (await keyLink.getAttribute("target")) === "_blank",
    "有「去 DeepSeek 复制 Key」的直达链接（新标签打开）",
  );
  await screenshot(page, "ai-config-01-autofilled.png");

  await page.locator('[data-testid="ai-api-preset-openai"]').click();
  await page.waitForTimeout(200);
  check(
    (await baseUrlValue(page)) === "https://api.openai.com/v1" &&
      (await modelValue(page)) === "gpt-4o-mini",
    "切 OpenAI：地址和模型跟着换（api.openai.com/v1 · gpt-4o-mini）",
  );

  await page.locator('[data-testid="ai-api-preset-kimi"]').click();
  await page.waitForTimeout(200);
  check(
    (await baseUrlValue(page)) === "https://api.moonshot.cn/v1" &&
      (await modelValue(page)) === "moonshot-v1-8k",
    "切 Kimi：地址和模型跟着换（api.moonshot.cn/v1 · moonshot-v1-8k）",
  );

  await page.locator('[data-testid="ai-api-preset-deepseek"]').click();
  await page.waitForTimeout(200);
  check(
    (await baseUrlValue(page)) === DEEPSEEK_BASE_URL && (await modelValue(page)) === "deepseek-chat",
    "切回 DeepSeek：地址和模型恢复正确值",
  );

  /* ── 3. 自动纠错：粘错内容会被接住 ─────────────────────────────────── */
  console.log("\n── 3. 自动纠错：粘错了也不会存坏 ──");
  await page.locator('[data-testid="ai-api-preset-custom"]').click();
  await page.waitForTimeout(200);
  check(
    (await page.locator('[data-testid="ai-api-base-url"]').evaluate((element) => element.readOnly)) === false,
    "选「自定义」才允许手填接口地址",
  );
  check(
    (await page.locator('[data-testid="ai-api-use-default"]').isVisible()) === true,
    "自定义模式提供「用推荐配置」一键回到 DeepSeek",
  );

  await page.locator('[data-testid="ai-api-base-url"]').fill("");
  await pasteInto(page, '[data-testid="ai-api-base-url"]', DEEPSEEK_KEY_PAGE);
  check((await presetIsOn(page, "deepseek")) === true, "粘 DeepSeek 密钥页面 → 自动切到 DeepSeek 预设");
  check((await baseUrlValue(page)) === DEEPSEEK_BASE_URL, "粘密钥页面 → 地址被换成真正的接口地址");
  check((await modelValue(page)) === "deepseek-chat", "粘密钥页面 → 模型也自动填好");
  check(/密钥页面/.test(await fixNote(page)), `给出「刚才那是密钥页面」的说明（${await fixNote(page)}）`);
  await screenshot(page, "ai-config-02-key-page-fixed.png");

  await page.locator('[data-testid="ai-api-preset-custom"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="ai-api-base-url"]').fill("");
  await pasteInto(page, '[data-testid="ai-api-base-url"]', FAKE_USER_KEY);
  check(
    (await page.locator('[data-testid="ai-api-key"]').inputValue()) === FAKE_USER_KEY &&
      (await baseUrlValue(page)) === "",
    "把 Key 粘到地址栏 → 自动挪到 Key 一栏",
  );
  check(/API Key/.test(await fixNote(page)), "并说明「这看起来是 API Key」");

  await page.locator('[data-testid="ai-api-key"]').fill("https://platform.openai.com/api-keys");
  await page.waitForTimeout(250);
  check((await presetIsOn(page, "openai")) === true, "把地址粘到 Key 栏 → 自动切到 OpenAI 预设");
  check(
    (await baseUrlValue(page)) === "https://api.openai.com/v1" &&
      (await page.locator('[data-testid="ai-api-key"]').inputValue()) === "",
    "地址粘到 Key 栏 → 地址回地址栏、Key 栏清空",
  );
  check(/接口地址/.test(await fixNote(page)), "并说明「刚才那个是接口地址」");

  await page.locator('[data-testid="ai-api-preset-deepseek"]').click();
  await page.waitForTimeout(200);
  check((await baseUrlValue(page)) === DEEPSEEK_BASE_URL, "点回 DeepSeek，回到可直接保存的状态");

  /* ── 4. 保存 / 回显 / 清除 ─────────────────────────────────────────── */
  console.log("\n── 4. 保存：只填 Key 就能存 ──");
  await page.locator('[data-testid="ai-api-key"]').fill(FAKE_USER_KEY);
  await page.locator('[data-testid="ai-api-save"]').click();
  await waitText(page, '[data-testid="ai-api-summary"]', "已接入", 10000);
  const summarySaved = (await page.locator('[data-testid="ai-api-summary"]').innerText()).trim();
  check(summarySaved.includes("deepseek-chat"), `保存后摘要显示模型名（${summarySaved}）`);
  check(summarySaved.includes("****") && !summarySaved.includes(FAKE_USER_KEY), "摘要只显示 Key 尾号");
  check(
    (await page.locator("body").innerText()).includes(FAKE_USER_KEY) === false,
    "页面上不出现明文 Key",
  );
  check(
    (await page.locator('[data-testid="ai-api-editor"]').isVisible().catch(() => false)) === false,
    "保存成功后表单收起，回到摘要行",
  );
  await screenshot(page, "ai-config-03-saved.png");

  await openApiEditor(page);
  check(
    (await baseUrlValue(page)) === DEEPSEEK_BASE_URL &&
      (await modelValue(page)) === "deepseek-chat" &&
      (await presetIsOn(page, "deepseek")) === true,
    "重新打开「修改」：回显保存的地址 / 模型 / 服务商",
  );
  check(
    (await page.locator('[data-testid="ai-api-key"]').getAttribute("placeholder")) ===
      "已保存，留空则不修改",
    "已保存时 Key 输入框提示「留空则不修改」",
  );
  await screenshot(page, "ai-config-04-edit-saved.png");

  await page.locator('[data-testid="ai-api-clear"]').click();
  await waitText(page, '[data-testid="ai-api-summary"]', "平台默认额度", 10000);
  check(true, "点「清除」后回落到平台默认额度");
  const afterClear = await api("/api/ai/config", { token: lin.token });
  check(afterClear.own.configured === false, "清除后服务端不再有用户配置");

  /* ── 4.5 底部「保存」也不会弄丢刚粘的 Key（弹窗里有两个「保存」）───── */
  console.log("\n── 4.5 底部「保存」同样不会丢 Key ──");
  await openApiEditor(page);
  await page.locator('[data-testid="ai-api-key"]').fill(FAKE_USER_KEY);
  await page.locator('[data-testid="ai-auto-save"]').click();
  await page.locator('[data-testid="ai-auto-modal"]').waitFor({ state: "hidden", timeout: 10000 });
  const savedByFooter = await api("/api/ai/config", { token: lin.token });
  check(
    savedByFooter.own.configured === true && savedByFooter.own.baseUrl === DEEPSEEK_BASE_URL,
    "点底部「保存」会先存下刚粘的 Key（不用先点表单里的保存）",
  );

  await openAiModal(page);
  await waitText(page, '[data-testid="ai-api-summary"]', "已接入", 8000);
  check(true, "重新打开弹窗，摘要显示已接入");
  await openApiEditor(page);
  await page.locator('[data-testid="ai-api-clear"]').click();
  await waitText(page, '[data-testid="ai-api-summary"]', "平台默认额度", 10000);
  check(
    (await api("/api/ai/config", { token: lin.token })).own.configured === false,
    "再清除配置，回到平台默认额度（给后面的手机 / 深色用例一个干净状态）",
  );
  await page.locator(".ai-auto-foot .ghost-btn").click();
  await page.locator('[data-testid="ai-auto-modal"]').waitFor({ state: "hidden", timeout: 8000 });

  /* ── 5. 手机 390×844：表单不横向溢出，按钮够大 ─────────────────────── */
  console.log("\n── 5. 手机 390×844 ──");
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  contexts.push(mobileContext);
  await mobileContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
    localStorage.setItem("paopao-appearance", "light");
  }, lin.token);
  const mobile = await mobileContext.newPage();
  trackPage(mobile, "mobile");
  await mobile.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(mobile);
  await openPeiChat(mobile);
  await openAiModal(mobile);
  await openApiEditor(mobile);
  check(await noHorizontalOverflow(mobile), "手机端表单无横向溢出");
  check(
    (await baseUrlValue(mobile)) === DEEPSEEK_BASE_URL && (await modelValue(mobile)) === "deepseek-chat",
    "手机端同样是自动填好的状态",
  );
  check(
    (await mobile.locator('[data-testid="ai-api-key-link"]').isVisible()) === true,
    "手机端拿 Key 的链接可见",
  );
  await mobile.locator('[data-testid="ai-api-editor"]').scrollIntoViewIfNeeded();
  await screenshot(mobile, "ai-config-05-mobile.png");
  await mobileContext.close();

  /* ── 6. 深色外观：表单有实际底色、自动填写提示可读 ─────────────────── */
  console.log("\n── 6. 深色外观 ──");
  const darkContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(darkContext);
  await darkContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
    localStorage.setItem("paopao-appearance", "dark");
  }, lin.token);
  const dark = await darkContext.newPage();
  trackPage(dark, "dark");
  await dark.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(dark);
  await openPeiChat(dark);
  await openAiModal(dark);
  await openApiEditor(dark);
  const darkColors = await dark.evaluate(() => {
    const editor = document.querySelector('[data-testid="ai-api-editor"]');
    const badge = document.querySelector(".ai-api-auto-badge");
    const resolved = document.documentElement.getAttribute("data-resolved-appearance");
    return {
      resolved,
      editorBg: editor ? getComputedStyle(editor).backgroundColor : "",
      badgeColor: badge ? getComputedStyle(badge).color : "",
      badgeBg: badge ? getComputedStyle(badge).backgroundColor : "",
    };
  });
  check(
    darkColors.resolved === "dark" && darkColors.editorBg !== "rgba(0, 0, 0, 0)" && darkColors.editorBg !== "",
    `深色外观下表单有实际底色（${darkColors.resolved} / ${darkColors.editorBg}）`,
  );
  check(
    darkColors.badgeBg !== "rgba(0, 0, 0, 0)" && darkColors.badgeColor !== "",
    `深色外观下「自动填写」徽标可见（${darkColors.badgeColor} / ${darkColors.badgeBg}）`,
  );
  await screenshot(dark, "ai-config-06-dark.png");
  await darkContext.close();

  /* ── 7. 全程零 pageerror / console error ──────────────────────────── */
  console.log("\n── 7. 零报错 ──");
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
