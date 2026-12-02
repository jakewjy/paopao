/**
 * 主页全局搜索 · 端到端回归（契约见 SEARCH_SPEC.md §7 验收标准）。
 *
 * 覆盖：
 *  1. 独立服务（默认 18973）+ 全新 SQLite 库 + 冻结 static 构建：启动 / 登录 / 预置数据；
 *  2. 后端预置：给「林一 ↔ 苏晚」先发一条只含唯一关键词的历史消息，再用 110 条普通消息
 *     把它挤出最新 100 条窗口（保证走「以命中消息为中心的窗口加载」分支）；
 *  3. 桌面 1440×960：点侧栏搜索框打开面板 → 骨架行 →「聊天记录」分组 → 摘要 <mark> 高亮 →
 *     点结果 → 打开苏晚会话、目标消息滚入视野并带 .message-highlight → 约 2s 后自动移除；
 *  4. 焦点契约：Esc 关闭面板后焦点归还侧栏搜索框；
 *  5. 功能召回：搜「主题」命中「设置」并 Enter 打开设置弹窗 / Esc 关闭；搜「聊天背景」命中功能项；
 *  6. 键盘：↑↓ 在「会话 + 聊天记录」混合结果间移动并同步 aria-activedescendant；
 *     输入法组词（isComposing）期间 ↑↓ / Enter 不触发；
 *  7. 无结果空态 + 页脚 0 个结果 + 清空按钮恢复完整结果列表；
 *  8. 手机 390×844：点按搜索 → 点聊天记录结果 → 单栏进聊天页并定位高亮、无横向溢出；
 *  9. 深色外观（localStorage.paopao-appearance=dark）：面板有实际底色、聊天记录仍命中；
 * 10. 全程 0 条 pageerror / console error（忽略 favicon）。
 *
 * 为什么自带服务生命周期：搜索链路要查库，绝不能写用户正在用的演示库（.data/dev.db / 8788）。
 * 脚本默认自己 spawn 独立服务，跑完 SIGTERM 关掉；接已有服务用 SEARCH_E2E_EXTERNAL_SERVER=1。
 *
 * Usage：
 *   BUILD_OUT=.cache/search-e2e-dist node scripts/build.mjs   # 首次/改源码后构建（脚本会自动构建）
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-search.mjs
 *
 * 可选环境变量：
 *   SEARCH_E2E_PORT=18973           独立服务端口
 *   SEARCH_E2E_EXTERNAL_SERVER=1    不 spawn，直接连 BASE_URL / SEARCH_E2E_BASE_URL
 *   SEARCH_E2E_REBUILD=1            强制重新构建静态产物
 *   SEARCH_E2E_SKIP_BUILD=1         不构建，直接用已有 .cache/search-e2e-dist
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.SEARCH_E2E_PORT ?? 18973);
const externalServer = process.env.SEARCH_E2E_EXTERNAL_SERVER === "1";
const base = (
  process.env.SEARCH_E2E_BASE_URL ??
  process.env.BASE_URL ??
  `http://127.0.0.1:${PORT}`
).replace(/\/$/, "");
const shotsDir = "shots";
const demoCode = "123456";
const staticDir = path.resolve(
  process.env.SEARCH_E2E_STATIC_DIR ?? ".cache/search-e2e-dist",
);
const dbPath = path.resolve(process.env.SEARCH_E2E_DB_PATH ?? ".data/search-e2e.db");
const logDir = path.resolve(".cache/search-e2e-logs");
const serverLogPath = path.join(logDir, "server.log");
const rebuild = process.env.SEARCH_E2E_REBUILD === "1";
const skipBuild = process.env.SEARCH_E2E_SKIP_BUILD === "1";
/** 关键词消息被挤到后面的普通消息条数：必须 ≥ MESSAGE_PAGE_SIZE（100）才会走窗口分支。 */
const FILLER_COUNT = 110;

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
        "（改过源码请 SEARCH_E2E_REBUILD=1 或先跑 BUILD_OUT=… node scripts/build.mjs）",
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

/* ══════════════════════════ HTTP 预置数据 ══════════════════════════ */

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

async function login(phone, code = demoCode) {
  const data = await api("/api/auth/login", {
    method: "POST",
    body: { phone, code },
  });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return data;
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.waitForTimeout(700);
}

async function openPaletteBySearchBox(page) {
  await page.locator(".search-box").click();
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "visible", timeout: 5000 });
}

async function closePalette(page) {
  await page.keyboard.press("Escape");
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 5000 });
}

async function paletteGroupTitles(page) {
  return page.$$eval(".palette-group-title", (nodes) =>
    nodes.map((node) => (node.textContent ?? "").replace(/\d+/g, "").trim()),
  );
}

async function paletteLabels(page) {
  return page.$$eval('[data-testid="palette-item"]', (items) =>
    items.map((item) => {
      const label = item.querySelector(".palette-item-label");
      return (label?.textContent ?? "").replace(/\s+/g, " ").trim();
    }),
  );
}

async function paletteCountText(page) {
  return (
    (await page.locator('[data-testid="palette-count"]').innerText().catch(() => "")) ?? ""
  ).trim();
}

async function activePaletteItem(page) {
  return page.evaluate(() => {
    const item = document.querySelector('[data-testid="search-palette"] [data-active="true"]');
    const input = document.querySelector('[data-testid="palette-input"]');
    return {
      id: item?.id ?? "",
      kind: item?.getAttribute("data-kind") ?? "",
      testId: item?.getAttribute("data-testid") ?? "",
      activeDescendant: input?.getAttribute("aria-activedescendant") ?? "",
    };
  });
}

async function chatHeadName(page) {
  return page.evaluate(() => {
    const node = document.querySelector(".chat-head .chat-name");
    if (!node) return "";
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(
        ".group-chip, .couple-chip, .relationship-chip, .pin-chip, .mute-chip, .priority-chip, .chat-name-chip",
      )
      .forEach((element) => element.remove());
    return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
  });
}

/** 等目标消息「滚进视野 + 带高亮」；高亮只存在 2s，必须在这之前截图。 */
async function waitHighlighted(page, messageId, timeout = 10000) {
  await page.waitForFunction(
    (id) => {
      const node = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
      if (!node || !node.classList.contains("message-highlight")) return false;
      const rect = node.getBoundingClientRect();
      return rect.top >= -1 && rect.bottom <= window.innerHeight + 1;
    },
    messageId,
    { timeout },
  );
}

async function messageRowCount(page) {
  return page.locator(".message-scroll [data-message-id]").count();
}

async function noHorizontalOverflow(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth <= doc.clientWidth + 1;
  });
}

/** 页面里派发一次带 isComposing 的 keydown（Playwright 的 keyboard 无法直接设这个标志）。 */
async function dispatchComposingKey(page, selector, key) {
  await page.evaluate(
    ({ selector, key }) => {
      const target = document.querySelector(selector);
      if (!target) throw new Error(`找不到 ${selector}`);
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          isComposing: true,
        }),
      );
    },
    { selector, key },
  );
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let browser = null;
let failure = null;
const contexts = [];
const stamp = Date.now().toString(36).slice(-6);
const keyword = `阿凡达测试${stamp}`;

console.log(`\n主页全局搜索 E2E · 目标服务 ${base}\n`);

try {
  if (externalServer) {
    if (!(await isServerUp(base))) throw new Error(`SEARCH_E2E_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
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

  /* ── 1. 预置：一条唯一关键词历史消息 + 110 条普通消息把它挤出最新一页 ── */
  console.log("\n── 1. 预置历史消息（HTTP）──");
  const bootstrapBefore = await api("/api/bootstrap", { token: lin.token });
  const targetConversation = bootstrapBefore.conversations.find(
    (conversation) =>
      conversation.kind === "direct" && conversation.peer?.name?.includes("苏晚"),
  );
  check(Boolean(targetConversation), "找到林一 ↔ 苏晚的单聊会话");

  const sendMessage = (content, index) =>
    api(`/api/conversations/${encodeURIComponent(targetConversation.id)}/messages`, {
      method: "POST",
      token: lin.token,
      body: {
        content,
        clientMsgId: `search-e2e-${stamp}-${index}`,
      },
    });

  const seeded = await sendMessage(`还记得${keyword}开场的那场电影吗`, "hit");
  const hitMessage = seeded.message;
  check(Boolean(hitMessage?.id), `唯一关键词消息已发出（${keyword}）`);

  for (let start = 0; start < FILLER_COUNT; start += 10) {
    const batch = Array.from(
      { length: Math.min(10, FILLER_COUNT - start) },
      (_, offset) => sendMessage(`填充消息 ${start + offset}`, `fill-${start + offset}`),
    );
    await Promise.all(batch);
  }

  const bootstrapAfter = await api("/api/bootstrap", { token: lin.token });
  const conversationAfter = bootstrapAfter.conversations.find(
    (conversation) => conversation.id === targetConversation.id,
  );
  const lag = (conversationAfter?.lastMessage?.seq ?? 0) - hitMessage.seq;
  check(
    lag >= 100,
    `关键词消息已被挤出最新 100 条窗口（距最新 ${lag} 条，走窗口加载分支）`,
  );

  const apiHits = await api(
    `/api/search/messages?q=${encodeURIComponent(keyword)}&limit=30`,
    { token: lin.token },
  );
  check(
    apiHits.hits.length === 1 && apiHits.hits[0].message.id === hitMessage.id,
    "服务端全局搜索只命中这条历史消息",
  );
  check(
    String(apiHits.hits[0].conversationTitle).includes("苏晚"),
    `命中结果带会话标题（${apiHits.hits[0].conversationTitle}）`,
  );
  check(
    String(apiHits.hits[0].snippet).includes(keyword),
    "命中结果摘要包含关键词",
  );

  browser = await chromium.launch({ headless: true });

  /* ── 2. 桌面 1440×960：搜索 → 聊天记录 → 定位高亮 ─────────────────── */
  console.log("\n── 2. 桌面：全局搜索 → 聊天记录 → 跳转定位 ──");
  const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(desktopContext);
  await desktopContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const page = await desktopContext.newPage();
  trackPage(page, "desktop");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);

  const searchBox = page.locator(".search-box");
  check(await searchBox.isVisible(), "侧栏搜索框可见");
  const searchBoxText = ((await searchBox.innerText()) ?? "").replace(/\s+/g, " ").trim();
  check(
    searchBoxText.includes("搜索会话") && searchBoxText.includes("聊天记录"),
    `搜索框文案写明能搜聊天记录（实际「${searchBoxText}」）`,
  );

  await openPaletteBySearchBox(page);
  check(
    await page.evaluate(
      () => document.activeElement?.matches('[data-testid="palette-input"]') === true,
    ),
    "点侧栏搜索框打开面板，输入框自动获得焦点",
  );
  await screenshot(page, "search-01-palette-empty.png");

  const emptyGroups = await paletteGroupTitles(page);
  check(
    emptyGroups.includes("会话") && emptyGroups.includes("功能") && !emptyGroups.includes("聊天记录"),
    `空查询按「会话 / 功能」分组、不显示聊天记录组（实际 ${emptyGroups.join(" / ")}）`,
  );
  check(
    (await page.locator('[data-testid="palette-item"]').count()) === 10,
    "空查询最多列 10 条结果",
  );

  // 输入唯一关键词：220ms 防抖期间先出骨架行，服务端结果回来后才出现可选中的聊天记录行。
  await page.locator('[data-testid="palette-input"]').fill(keyword);
  await page
    .locator('[data-testid="palette-messages-loading"]')
    .waitFor({ state: "visible", timeout: 3000 });
  check(true, "聊天记录搜索期间先显示骨架行");

  const messageItem = page.locator('[data-testid="palette-message-item"]').first();
  await messageItem.waitFor({ state: "visible", timeout: 6000 });
  const messageGroupTitles = await paletteGroupTitles(page);
  check(
    messageGroupTitles.includes("聊天记录"),
    `命中历史消息时出现「聊天记录」分组（实际 ${messageGroupTitles.join(" / ")}）`,
  );
  check(
    (await messageItem.getAttribute("data-kind")) === "message" &&
      (await messageItem.getAttribute("data-message-id")) === hitMessage.id,
    "聊天记录结果行带 data-kind=message 与目标消息 id",
  );
  const itemText = ((await messageItem.innerText()) ?? "").replace(/\s+/g, " ").trim();
  check(
    itemText.includes(keyword) && itemText.includes("苏晚"),
    "结果行同时显示会话标题（苏晚）与含关键词的摘要",
  );
  check(
    (await page.locator('[data-testid="palette-message-item"] mark').count()) >= 1,
    "摘要里的命中关键词用 <mark> 高亮",
  );
  check((await paletteCountText(page)) === "1 个结果", "页脚结果数量与命中数一致（1 个结果）");
  check(
    (await page.locator('[data-testid="palette-messages-error"]').count()) === 0,
    "聊天记录搜索没有报错（无失败行）",
  );
  await screenshot(page, "search-02-desktop-message-hit.png");

  // 点结果：面板关闭 → 打开苏晚会话 → 目标消息滚进视野并高亮。
  await messageItem.click();
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForFunction(
    () => document.querySelector(".chat-head .chat-name")?.textContent?.includes("苏晚"),
    undefined,
    { timeout: 6000 },
  );
  check((await chatHeadName(page)).includes("苏晚"), "点击聊天记录结果后打开目标会话（苏晚）");

  await waitHighlighted(page, hitMessage.id);
  check(true, "目标消息滚入视野并带上 .message-highlight");
  const highlightedText = ((await page
    .locator(`[data-message-id="${hitMessage.id}"]`)
    .innerText()) ?? "").replace(/\s+/g, " ");
  check(highlightedText.includes(keyword), "高亮的正是被点击的那条历史消息");
  const windowCount = await messageRowCount(page);
  check(
    windowCount > 0 && windowCount <= 51,
    `较早历史消息按「命中前后小窗口」加载（实际 ${windowCount} 条 ≤ 51）`,
  );
  const scrollText = await page.locator(".message-scroll").innerText();
  check(
    !scrollText.includes(`填充消息 ${FILLER_COUNT - 1}`),
    "窗口页没有把最新消息一起拉进来（证明未走最新一页分支）",
  );
  await screenshot(page, "search-03-desktop-jump-highlight.png");

  await page.waitForTimeout(2300);
  check(
    (await page.locator(".message-highlight").count()) === 0,
    "约 2s 后自动移除高亮（关闭后不会再残留）",
  );

  // Esc 关闭面板后焦点归还侧栏搜索框。
  await openPaletteBySearchBox(page);
  await closePalette(page);
  check(
    await page.evaluate(() => document.activeElement?.matches(".search-box") === true),
    "Esc 关闭搜索面板后焦点归还侧栏搜索框",
  );

  /* ── 3. 功能入口召回：主题 → 设置；聊天背景 ───────────────────────── */
  console.log("\n── 3. 功能入口召回与执行 ──");
  await openPaletteBySearchBox(page);
  await page.locator('[data-testid="palette-input"]').fill("主题");
  await page
    .locator('[data-testid="palette-item"]')
    .filter({ hasText: "设置" })
    .first()
    .waitFor({ state: "visible", timeout: 4000 });
  check(
    (await paletteLabels(page)).includes("设置"),
    `搜「主题」命中「设置」功能项（同义词召回）`,
  );
  await page.keyboard.press("Enter");
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "设置" })
    .waitFor({ state: "visible", timeout: 5000 });
  check(true, "Enter 执行功能项并打开设置弹窗");
  await screenshot(page, "search-04-feature-settings.png");
  await page.keyboard.press("Escape");
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "设置" })
    .waitFor({ state: "hidden", timeout: 4000 });
  check(true, "Esc 关闭设置弹窗");

  await openPaletteBySearchBox(page);
  await page.locator('[data-testid="palette-input"]').fill("聊天背景");
  await page
    .locator('[data-testid="palette-item"]')
    .filter({ hasText: "聊天背景" })
    .first()
    .waitFor({ state: "visible", timeout: 4000 });
  check(
    (await paletteLabels(page)).includes("聊天背景"),
    "搜「聊天背景」命中对应功能项",
  );
  await screenshot(page, "search-05-feature-chat-background.png");
  await closePalette(page);

  /* ── 4. 键盘：混合结果 ↑↓ + 输入法组词保护 ────────────────────────── */
  console.log("\n── 4. 键盘导航与输入法保护 ──");
  await openPaletteBySearchBox(page);
  await page.locator('[data-testid="palette-input"]').fill("周末");
  const mixedMessageItem = page.locator('[data-testid="palette-message-item"]').first();
  await mixedMessageItem.waitFor({ state: "visible", timeout: 6000 });
  check(
    (await paletteGroupTitles(page)).includes("会话") &&
      (await paletteGroupTitles(page)).includes("聊天记录"),
    "「周末」同时命中会话与聊天记录（混合结果）",
  );
  const firstActive = await activePaletteItem(page);
  check(firstActive.kind === "conversation", "默认选中第一条「会话」结果");

  await page.keyboard.press("ArrowDown");
  const afterDown = await activePaletteItem(page);
  check(
    afterDown.kind === "message" && afterDown.activeDescendant === afterDown.id,
    "↓ 把选中项移进「聊天记录」行并同步 aria-activedescendant",
  );
  await page.keyboard.press("ArrowDown");
  const afterDown2 = await activePaletteItem(page);
  check(
    afterDown2.kind === "message" && afterDown2.id !== afterDown.id,
    "↓ 继续在聊天记录行之间移动",
  );
  await page.keyboard.press("ArrowUp");
  check(
    (await activePaletteItem(page)).id === afterDown.id,
    "↑ 回到上一条聊天记录结果",
  );
  await screenshot(page, "search-06-keyboard-mixed.png");

  // 输入法组词期间方向键 / Enter 不响应（交给输入法）。
  const beforeComposing = await activePaletteItem(page);
  await dispatchComposingKey(page, '[data-testid="palette-input"]', "ArrowDown");
  await page.waitForTimeout(180);
  const afterComposing = await activePaletteItem(page);
  check(
    afterComposing.id === beforeComposing.id,
    "输入法组词期间的 ↓ 不移动选中项",
  );
  await dispatchComposingKey(page, '[data-testid="palette-input"]', "Enter");
  await page.waitForTimeout(220);
  check(
    (await page.locator('[data-testid="search-palette"]').count()) === 1,
    "输入法组词期间的 Enter 不会打开 / 关闭面板",
  );
  await closePalette(page);

  /* ── 5. 无结果空态 + 清空恢复 ──────────────────────────────────────── */
  console.log("\n── 5. 无结果与清空 ──");
  await openPaletteBySearchBox(page);
  await page.locator('[data-testid="palette-input"]').fill(`不存在zzz-${stamp}`);
  await page
    .locator('[data-testid="palette-empty"]')
    .waitFor({ state: "visible", timeout: 6000 });
  check(true, "搜随机串进入空状态");
  check((await paletteCountText(page)) === "0 个结果", "空态页脚显示 0 个结果");
  check(
    (await page.locator('[data-testid="palette-messages-error"]').count()) === 0,
    "空结果不是请求失败（聊天记录组没有错误行）",
  );
  await screenshot(page, "search-07-empty.png");

  await page.locator(".palette-clear").click();
  await page.waitForTimeout(200);
  check(
    (await page.locator('[data-testid="palette-input"]').inputValue()) === "" &&
      (await page.locator('[data-testid="palette-item"]').count()) === 10,
    "清空按钮恢复完整结果列表（10 条）",
  );
  await closePalette(page);

  /* ── 6. 手机 390×844：点按搜索 → 点结果进聊天并定位 ───────────────── */
  console.log("\n── 6. 手机 390×844 ──");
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

  await mobile.locator(".search-box").tap();
  await mobile
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "visible", timeout: 5000 });
  check(true, "手机上点搜索框打开搜索面板（不依赖键盘）");
  check(await noHorizontalOverflow(mobile), "手机搜索面板无横向溢出");

  await mobile.locator('[data-testid="palette-input"]').fill(keyword);
  const mobileMessageItem = mobile.locator('[data-testid="palette-message-item"]').first();
  await mobileMessageItem.waitFor({ state: "visible", timeout: 6000 });
  check(true, "手机上能搜到聊天记录结果");
  await screenshot(mobile, "search-08-mobile-palette.png");

  await mobileMessageItem.tap();
  await mobile
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 5000 });
  await mobile.waitForFunction(
    () =>
      document.querySelector(".app-shell")?.classList.contains("chat-open") === true &&
      document.querySelector(".chat-head .chat-name")?.textContent?.includes("苏晚"),
    undefined,
    { timeout: 8000 },
  );
  check(true, "点聊天记录结果后单栏切到苏晚聊天页");
  await waitHighlighted(mobile, hitMessage.id);
  check(true, "手机上的目标消息同样定位高亮");
  check(await noHorizontalOverflow(mobile), "手机聊天页无横向溢出");
  await screenshot(mobile, "search-09-mobile-jump.png");
  await mobileContext.close();

  /* ── 7. 深色外观：面板底色 + 聊天记录命中截图 ─────────────────────── */
  console.log("\n── 7. 深色外观 ──");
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
  await dark.locator(".search-box").click();
  await dark
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "visible", timeout: 5000 });
  await dark.locator('[data-testid="palette-input"]').fill(keyword);
  await dark
    .locator('[data-testid="palette-message-item"]')
    .first()
    .waitFor({ state: "visible", timeout: 6000 });
  const darkColors = await dark.evaluate(() => {
    const card = document.querySelector(".palette-card");
    const resolved = document.documentElement.getAttribute("data-resolved-appearance");
    return {
      resolved,
      cardBg: card ? getComputedStyle(card).backgroundColor : "",
    };
  });
  check(
    darkColors.resolved === "dark" &&
      darkColors.cardBg !== "rgba(0, 0, 0, 0)" &&
      darkColors.cardBg !== "",
    `深色外观下面板有实际底色（${darkColors.resolved} / ${darkColors.cardBg}）`,
  );
  check(
    (await dark.locator('[data-testid="palette-message-item"]').count()) >= 1,
    "深色外观下聊天记录分组仍正常命中",
  );
  await screenshot(dark, "search-10-dark-palette.png");
  await darkContext.close();

  /* ── 8. 全程零 pageerror / console error ──────────────────────────── */
  console.log("\n── 8. 零报错 ──");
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
