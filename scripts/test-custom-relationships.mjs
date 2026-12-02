/**
 * 自建关系模式（Custom Relationship Modes）· 独立端到端验收
 *
 * 契约：dsh-scratchpad/custom-relationship-modes-contract.md
 *   §2.3 CRUD 校验文案 / §2.5 服务端用例 / §3.5 弹窗 data-testid / §3.7 面板结构 /
 *   §3.8 旧 E2E 契约 / §5 验收要求
 * 唯一文案 / 颜色 / 图标来源：shared/relationships.ts（本脚本直接 import，不写死任何文案）。
 *
 * 覆盖：
 *  1. 内置四模式新配色：未绑定面板 4 张 .mode-card 顺序 / 文案 / 每卡 --mode-accent 与 registry 一致；
 *     图标章 svg 存在、四模式色相两两距离 ≥ 30°；点选后 .selected + aria-pressed + 根 --mode-accent 跟随；
 *     深色 390px 抽屉下模式卡标题文字对比度 ≥ 4.5、卡片不横向溢出；
 *     情侣（seed）绑定视图面板 / 聊天 --accent = registry 新主色（旧 CSS 混色 bug 的回归点）。
 *  2. 自建关系全链路（林一 + 陈默 两个浏览器上下文，UI 为主）：
 *     添加关系 → 空名校验 → 输入「搭子」→ 选 crown → 选 indigo → 保存 → 面板出现 mode-card-<新 id>
 *     且自动选中 → 生成邀请码 → 陈默输入绑定 → 双方面板标题「搭子空间」/ 天数说法「相伴的第 N 天」/
 *     已读回执默认关 / 3 个主题块颜色与 registry themes 一致 / 聊天头部状态「搭子空间 · 第 1 天」/
 *     聊天 --accent = 自选色 / 头部 + 会话列表 chip 文案与图标 / 系统消息「已绑定搭子关系」；
 *     刷新页面后 bootstrap customModes 与关系 custom 快照仍在。
 *  3. 解绑 → 编辑名称 / 图标 / 颜色（保存成功）→ 再邀请新伙伴绑定生效（旧伙伴同模式有 7 天冷却，
 *     契约 §2.5 #6；脚本用全新账号「小鹿」验证重绑，并顺带断言旧伙伴重绑 400 冷却文案）。
 *  4. 使用中模板：弹窗内编辑 / 删除按钮 disabled + title「正在使用中」；直接调 PATCH / DELETE 返回 400 文案。
 *  5. 删除：列表行消失、模式卡消失、GET /api/relationship-modes 为空；删除后未使用邀请码作废。
 *  6. 校验错误：空名 / 7 个字 / 重名 / 内置重名（情侣）/ 第 7 个上限 / 非法图标 / 非法颜色
 *     （UI 走弹窗错误提示，文案断言直接打 API 按 §2.3 一字不差）。
 *  7. 截图：shots/crm-01-mobile-dark-panel.png（390×844 深色未绑定面板含自建卡）
 *     / crm-02-mobile-dark-modal.png / crm-03-mobile-dark-chat.png
 *     / crm-04-mobile-light-panel.png / crm-05-desktop-dark-panel.png。
 *  8. 全程零 pageerror / console error（忽略 favicon）。
 *
 * 本脚本自带独立服务生命周期（默认）：
 *   - 若 18943 已有服务（上一轮残留），先结束它；再用「全新 DB」spawn 独立 18943 服务，结束后关闭。
 *   - 构建产物目录默认 .cache/crm-verifier（先 `BUILD_OUT=.cache/crm-verifier node scripts/build.mjs`）。
 *   - 接已有服务：CRM_EXTERNAL_SERVER=1 BASE_URL=... node scripts/test-custom-relationships.mjs
 *
 * Usage：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-custom-relationships.mjs
 *
 * 说明：仓库里有其它 session 并行改心情 / 深色主题；本脚本只断言关系模式相关行为，
 * 页面整体 console error 也统计（屏蔽 favicon），若出现明显无关报错会在报告里标为「范围外」。
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import {
  CUSTOM_RELATIONSHIP_LIMIT,
  RELATIONSHIP_COLOR_OPTIONS,
  RELATIONSHIP_ICON_OPTIONS,
  RELATIONSHIP_MODES,
  RELATIONSHIP_MODE_MAP,
  brightRelationshipColor,
  customRelationshipDefinition,
  isCustomRelationshipMode,
  relationshipDefinitionFor,
  relationshipDefinitionOf,
  relationshipTheme,
} from "../shared/relationships.ts";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.CRM_PORT ?? 18943);
const externalServer = process.env.CRM_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const shotsDir = "shots";
const demoCode = "123456";
const staticDir = path.resolve(process.env.CRM_STATIC_DIR ?? ".cache/crm-verifier");
const dbPath = path.resolve(process.env.CRM_DB_PATH ?? ".data/crm-verifier.db");
const logDir = path.resolve(".cache/crm-verifier-logs");
const serverLogPath = path.join(logDir, "e2e-custom-server.log");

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ══════════════════════════ 颜色工具（对比度 / 色相） ══════════════════════════ */

function parseHexColor(value) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value ?? "").trim());
  if (!match) return null;
  const int = Number.parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

/**
 * 解析单个 CSS 颜色（含 alpha）：返回 { rgb, alpha }；无法解析返回 null。
 * 支持 #rgb/#rrggbb、rgb()/rgba()、color(srgb r g b [/ a])。
 */
function parseCssColorEntry(value) {
  const text = String(value ?? "").trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const raw = hex[1].length === 3
      ? hex[1].split("").map((channel) => channel + channel).join("")
      : hex[1];
    const int = Number.parseInt(raw, 16);
    return { rgb: [(int >> 16) & 255, (int >> 8) & 255, int & 255], alpha: 1 };
  }
  const match = /rgba?\(\s*([\d.]+)[,\s/]+([\d.]+)[,\s/]+([\d.]+)(?:[,\s/]+([\d.]+))?/i.exec(text);
  if (match) {
    return {
      rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
      alpha: match[4] === undefined ? 1 : Number(match[4]),
    };
  }
  const srgb = /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?/i.exec(text);
  if (srgb) {
    return {
      rgb: [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255],
      alpha: srgb[4] === undefined ? 1 : Number(srgb[4]),
    };
  }
  return null;
}

function parseCssColor(value) {
  return parseCssColorEntry(value)?.rgb ?? null;
}

/** 抽出字符串里的所有颜色（忽略完全透明色标）。 */
function extractCssColors(value) {
  const text = String(value ?? "");
  const found = text.match(/rgba?\([^)]*\)|color\([^)]*\)/g) ?? [];
  return found
    .map(parseCssColorEntry)
    .filter((entry) => entry && entry.alpha > 0)
    .map((entry) => entry.rgb);
}

function colorToHex(rgb) {
  return `#${rgb
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

function nearColor(actual, expectedHex, tolerance = 8) {
  const a = parseCssColor(actual);
  const b = parseHexColor(expectedHex);
  if (!a || !b) return false;
  return a.every((channel, index) => Math.abs(channel - b[index]) <= tolerance);
}

/** 色相（0-360）。 */
function colorHue(rgb) {
  const [r, g, b] = rgb.map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return ((hue * 60) % 360 + 360) % 360;
}

function circularHueDistance(a, b) {
  const diff = Math.abs(a - b) % 360;
  return Math.min(diff, 360 - diff);
}

function relativeLuminance(rgb) {
  const convert = (channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * convert(rgb[0]) + 0.7152 * convert(rgb[1]) + 0.0722 * convert(rgb[2]);
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** 把 computed background-image 拆成每一层渐变的内容字符串。 */
function splitGradientLayers(backgroundImage) {
  const layers = [];
  const regex = /(?:linear|radial|conic)-gradient\(/g;
  let match = regex.exec(String(backgroundImage ?? ""));
  while (match) {
    const contentStart = match.index + match[0].length;
    let depth = 1;
    let index = contentStart;
    while (index < backgroundImage.length && depth > 0) {
      if (backgroundImage[index] === "(") depth += 1;
      else if (backgroundImage[index] === ")") depth -= 1;
      index += 1;
    }
    layers.push(backgroundImage.slice(contentStart, index - 1));
    match = regex.exec(backgroundImage);
  }
  return layers;
}

/** 每一层渐变里的颜色（含 alpha）。 */
function parseLayerColors(layer) {
  const found = String(layer ?? "").match(/(?:rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-fA-F]{3,8})/g) ?? [];
  return found.map(parseCssColorEntry).filter(Boolean);
}

/**
 * 卡片实际背景候选色：不透明底色 + 「半透明光晕叠加在不透明底色上」的合成色。
 * 这样既不会把 rgba(0,0,0,0) 当成黑色，也不会把 14% 透明的 accent 当成整块 accent。
 */
function backgroundCandidates(backgroundImage, fallback) {
  const layers = splitGradientLayers(backgroundImage);
  const bases = [];
  const overlays = [];
  for (const layer of layers) {
    const entries = parseLayerColors(layer).filter((entry) => entry.alpha > 0);
    const opaque = entries.filter((entry) => entry.alpha >= 0.99);
    if (opaque.length > 0) bases.push(...opaque.map((entry) => entry.rgb));
    else overlays.push(...entries);
  }
  if (bases.length === 0) {
    const base = fallback ? parseCssColor(fallback) : null;
    if (!base) return [];
    return [base, ...overlays.map((entry) => entry.rgb)];
  }
  const candidates = [...bases];
  for (const overlay of overlays) {
    for (const base of bases) {
      candidates.push(
        overlay.rgb.map(
          (channel, index) => channel * overlay.alpha + base[index] * (1 - overlay.alpha),
        ),
      );
    }
  }
  return candidates;
}

/** 一张模式卡标题的对比度：标题 computed color vs 卡片实际背景（含半透明光晕合成后的最差）。 */
function titleContrastOf(card) {
  const title = parseCssColor(card.titleColor);
  if (!title) return null;
  const candidates = backgroundCandidates(card.background);
  if (candidates.length === 0) return null;
  return {
    ratio: Math.min(...candidates.map((bg) => contrastRatio(title, bg))),
    candidates,
  };
}

/* ══════════════════════════ 服务生命周期 ══════════════════════════ */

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
    // 有服务在响应但 lsof 没列出 pid（权限 / 瞬时状态）：等它自己退出。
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

async function expectApiError(pathname, options, expectedStatus, expectedText, label) {
  const result = await apiRaw(pathname, options);
  check(
    result.status === expectedStatus && result.data?.error === expectedText,
    `${label}：${options.method ?? "GET"} ${pathname} → ${expectedStatus}「${expectedText}」` +
      `（实际 ${result.status}「${result.data?.error ?? ""}」）`,
  );
  return result;
}

async function login(phone, code = demoCode) {
  const data = await api("/api/auth/login", { method: "POST", body: { phone, code } });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return { token: data.token, user: data.user };
}

let phoneSeq = 0;
/** 注册全新账号（每个用例用新账号，避免测试互相污染；与 server 测试同一做法）。 */
async function createAccount(name) {
  phoneSeq += 1;
  const phone = `199${String(Date.now()).slice(-6)}${String(phoneSeq).padStart(2, "0")}`;
  const data = await api("/api/auth/register", {
    method: "POST",
    body: { phone, name, password: `verify-pass-${phoneSeq}` },
  });
  // 2026-11-13 之后注册会出现「邀请另一半」全屏首屏，会盖住面板和会话；
  // 脚本要直接测关系面板，注册后立刻标记 onboardingSeen（既有断言漂移修复）。
  await api("/api/me/onboarding-seen", { method: "POST", token: data.token }).catch(
    () => undefined,
  );
  return { token: data.token, id: data.user.id, name: data.user.name, phone };
}

const bootstrap = (token) => api("/api/bootstrap", { token });
const customModesOf = async (token) => (await api("/api/relationship-modes", { token })).modes;
const relationshipsOf = async (token) =>
  (await api("/api/relationships", { token })).relationships;

function findDirect(snapshot, peerId) {
  return snapshot.conversations.find(
    (item) => item.kind === "direct" && item.peer.id === peerId,
  );
}

function relationshipOf(list, mode) {
  return list.find((item) => item.mode === mode);
}

async function waitRelationship(token, mode, predicate, label, timeout = 10000) {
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
  // 允许传 "crm-xx.png" 或 "shots/crm-xx.png"，统一落到 shots/ 下。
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

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.waitForTimeout(900);
}

async function newLoggedInPage(token, label, { viewport, mobile, storage } = {}) {
  const context = await browser.newContext({
    viewport: viewport ?? { width: 1440, height: 960 },
    deviceScaleFactor: 2,
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  await context.addInitScript(
    ({ token: stored, extra }) => {
      localStorage.setItem("paopao_token", stored);
      for (const [key, value] of Object.entries(extra ?? {})) {
        localStorage.setItem(key, value);
      }
      // 常驻小泡泡会漫游到右侧关系面板上，真实拦截面板按钮的点击
      // （Playwright 报 "subtree intercepts pointer events"）。本脚本不测宠物，
      // 按宠物自己的存储键隐藏它，避免用例被随机位置卡住。
      try {
        const payload = JSON.parse(
          atob(stored.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
        );
        localStorage.setItem(
          `paopao-ai-pet-v1:${payload?.sub ?? "anonymous"}`,
          JSON.stringify({ v: 1, hidden: true }),
        );
      } catch {
        // token 解析失败不影响主流程。
      }
    },
    { token, extra: storage ?? {} },
  );
  const page = await context.newPage();
  trackPage(page, label);
  contexts.push(context);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);
  // 顺手版把右侧信息栏默认收起了（usePersistentFlag 默认 true）。本脚本大量
  // `[data-testid="relationship-panel"]` 断言依赖展开的面板，登录后先点开细轨。
  // 这是既有断言漂移（默认值改于本脚本之后），不是产品回归。
  const panelRail = page.locator(".panel-rail-expand").first();
  if (await panelRail.isVisible().catch(() => false)) {
    await panelRail.click();
    await page.waitForTimeout(500);
  }
  return { context, page };
}

async function reloadPage(page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(page);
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

/** 添加好友并打开和 TA 的会话（演示版「查找 → 开始聊天」直接建会话）。 */
async function addFriendAndOpen(page, phone, name) {
  await page.locator('button[aria-label="添加好友"]').first().click();
  const input = page.locator('input[inputmode="tel"]');
  await input.waitFor({ state: "visible", timeout: 5000 });
  await input.fill(phone);
  await page.getByRole("button", { name: "查找", exact: true }).click();
  const start = page.getByRole("button", { name: /开始聊天/ }).first();
  await start.waitFor({ state: "visible", timeout: 10000 });
  await start.click();
  await page.waitForFunction(
    (target) => document.querySelector(".chat-name")?.textContent?.includes(target) ?? false,
    name,
    { timeout: 10000 },
  );
  await page.waitForTimeout(800);
}

const desktopPanel = (page) => page.locator('[data-testid="relationship-panel"]').first();
const drawerPanel = (page) =>
  page.locator('.drawer [data-testid="relationship-panel"]').first();
const modalRoot = (page) =>
  page.locator('[data-testid="custom-mode-modal"]:visible').first();

async function waitPanelTitle(page, title, timeout = 12000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="relationship-panel"] .couple-panel-head h2')
        ?.textContent === expected,
    title,
    { timeout },
  );
}

async function waitPanelMode(page, mode, timeout = 12000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="relationship-panel"]')?.getAttribute("data-mode") ===
      expected,
    mode,
    { timeout },
  );
}

/** 打开手机抽屉里的关系面板：「⋯」菜单 →「关系空间 / xxx空间」。 */
async function openMobileRelationshipDrawer(page, labelPattern) {
  await page.locator('.chat-actions button[aria-label="更多"]').first().click();
  await page.waitForTimeout(400);
  const drawerItem = page.getByRole("button", { name: labelPattern }).first();
  await drawerItem.waitFor({ state: "visible", timeout: 5000 });
  await drawerItem.click();
  await page.locator(".drawer").waitFor({ state: "visible", timeout: 5000 });
  await page.waitForTimeout(700);
}

async function closeMobileDrawer(page) {
  await page
    .locator('.drawer button[aria-label="关闭"]')
    .first()
    .click()
    .catch(() => undefined);
  await page
    .locator(".drawer")
    .waitFor({ state: "hidden", timeout: 5000 })
    .catch(() => undefined);
}

async function mobileBackToList(page) {
  const back = page.locator('.chat-head button[aria-label="返回"]').first();
  if ((await back.count()) > 0 && (await back.isVisible().catch(() => false))) {
    await back.click();
    await page.waitForTimeout(600);
  }
}

/* ══════════════════════════ 页面读取器 ══════════════════════════ */

async function readPanel(panel) {
  return panel.evaluate((root) => {
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const svgSignature = (element) => {
      const svg = element?.querySelector?.("svg") ?? (element?.tagName === "svg" ? element : null);
      if (!svg) return "";
      return [...svg.querySelectorAll("path,circle,rect,line,polyline,polygon,ellipse")]
        .map((node) => {
          const attrs = [
            "d",
            "cx",
            "cy",
            "r",
            "x",
            "y",
            "x1",
            "y1",
            "x2",
            "y2",
            "points",
            "rx",
            "ry",
          ];
          return `${node.tagName}:${attrs.map((attr) => node.getAttribute(attr) ?? "").join(",")}`;
        })
        .join("|");
    };
    // 卡片实际背景：优先取最近的渐变，没有渐变则取第一个不透明背景色。
    const effectiveBackground = (element) => {
      let current = element;
      while (current) {
        const style = getComputedStyle(current);
        if (style.backgroundImage && style.backgroundImage !== "none") {
          return style.backgroundImage;
        }
        const match = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
        if (match) {
          const parts = match[1]
            .split(/[,/\s]+/)
            .filter(Boolean)
            .map(Number);
          if (parts.length < 4 || parts[3] > 0) return style.backgroundColor;
        }
        current = current.parentElement;
      }
      return "";
    };
    const cardData = (card) => {
      const icon = card.querySelector(".mode-card-icon");
      const iconStyle = icon ? getComputedStyle(icon) : null;
      const title = card.querySelector(".mode-card-text b");
      const titleStyle = title ? getComputedStyle(title) : null;
      const cardStyle = getComputedStyle(card);
      const edit =
        card.querySelector(".mode-card-edit") ??
        card.parentElement?.querySelector(".mode-card-edit") ??
        null;
      return {
        testId: card.getAttribute("data-testid"),
        mode: card.getAttribute("data-mode"),
        custom: card.getAttribute("data-custom"),
        disabled: Boolean(card.disabled),
        selected: card.classList.contains("selected"),
        pressed: card.getAttribute("aria-pressed"),
        label: text(card.querySelector(".mode-card-text b")),
        hint: text(card.querySelector(".mode-card-text small")),
        occupied: text(card.querySelector(".mode-card-occupied")),
        iconSignature: svgSignature(icon),
        iconSvg: Boolean(icon?.querySelector("svg")),
        iconBackground: iconStyle
          ? `${iconStyle.backgroundImage} ${iconStyle.backgroundColor}`
          : "",
        accentVar: cardStyle.getPropertyValue("--mode-accent").trim(),
        titleColor: titleStyle?.color ?? "",
        background: effectiveBackground(card),
        hasEdit: Boolean(edit),
        box: card.getBoundingClientRect().toJSON(),
      };
    };
    const add = root.querySelector('[data-testid="mode-add-card"]');
    return {
      className: root.className,
      mode: root.getAttribute("data-mode"),
      custom: root.getAttribute("data-custom"),
      inlineAccent: root.style.getPropertyValue("--mode-accent").trim(),
      accent: getComputedStyle(root).getPropertyValue("--mode-accent").trim(),
      soft: root.style.getPropertyValue("--mode-soft").trim(),
      title: text(root.querySelector(".couple-panel-head h2")),
      eyebrow: text(root.querySelector(".couple-panel-head .eyebrow")),
      daysLabel: text(root.querySelector(".days-label")),
      daysNumber: text(root.querySelector('[data-testid="couple-days"]')),
      since: text(root.querySelector(".couple-since")),
      hasSwitch: Boolean(root.querySelector(".switch input")),
      switchChecked: Boolean(root.querySelector(".switch input")?.checked),
      unbind: text(root.querySelector(".unbind-btn")),
      confirmText: text(root.querySelector(".confirm-box p")),
      swatches: [...root.querySelectorAll(".theme-swatch")].map((swatch) => ({
        label: text(swatch),
        active: swatch.classList.contains("active"),
        color: swatch.style.getPropertyValue("--swatch").trim(),
      })),
      cards: [...root.querySelectorAll(".panel-card")].map((card) => ({
        title: text(card.querySelector(".panel-card-title b")),
        small: text(card.querySelector(".panel-card-title small")),
        note: text(card.querySelector(".panel-note")),
      })),
      mini: [...root.querySelectorAll('[data-testid="relationship-mini"]')].map((mini) => ({
        mode: mini.getAttribute("data-mode"),
        text: text(mini),
      })),
      modeCards: [...root.querySelectorAll(".mode-card")].map(cardData),
      addCard: {
        exists: Boolean(add),
        testId: add?.getAttribute("data-testid") ?? null,
        label: text(add),
        disabled: Boolean(add?.disabled),
      },
      modePickerBox: root.querySelector(".mode-picker")?.getBoundingClientRect().toJSON() ?? null,
      heartIconSignature: svgSignature(root.querySelector(".couple-heart")),
      inviteCode: text(root.querySelector('[data-testid="invite-code"]')),
      buttons: [...root.querySelectorAll("button")].map(text).filter(Boolean),
      disabledButtons: [...root.querySelectorAll("button:disabled")].map(text),
      formError: text(root.querySelector(".form-error")),
      dateInput: root.querySelector(".date-input")?.value ?? null,
      notes: [...root.querySelectorAll(".panel-note")].map(text),
      heroTitle: text(root.querySelector(".bind-hero h3")),
      heroText: text(root.querySelector(".bind-hero p")),
      railTitle: text(root.querySelector(".panel-rail-title")),
    };
  });
}

async function readChat(page) {
  return page.evaluate(() => {
    const chat = document.querySelector('[data-testid="chat"]');
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const svgSignature = (element) => {
      const svg = element?.querySelector?.("svg") ?? (element?.tagName === "svg" ? element : null);
      if (!svg) return "";
      return [...svg.querySelectorAll("path,circle,rect,line,polyline,polygon,ellipse")]
        .map((node) => {
          const attrs = [
            "d",
            "cx",
            "cy",
            "r",
            "x",
            "y",
            "x1",
            "y1",
            "x2",
            "y2",
            "points",
            "rx",
            "ry",
          ];
          return `${node.tagName}:${attrs.map((attr) => node.getAttribute(attr) ?? "").join(",")}`;
        })
        .join("|");
    };
    const nameClone = chat?.querySelector(".chat-name")?.cloneNode(true);
    nameClone
      ?.querySelectorAll(".couple-chip, .group-chip, .pin-chip, .mute-chip, .priority-chip")
      .forEach((element) => element.remove());
    const chip = chat?.querySelector(".chat-name .couple-chip");
    const style = chat ? getComputedStyle(chat) : null;
    return {
      className: chat?.className ?? "",
      mode: chat?.getAttribute("data-mode") ?? null,
      theme: chat?.getAttribute("data-theme") ?? null,
      dataCustom: chat?.getAttribute("data-custom") ?? null,
      name: (nameClone?.textContent ?? "").trim(),
      chip: chip
        ? {
            mode: chip.getAttribute("data-mode"),
            title: chip.getAttribute("title"),
            text: text(chip),
            signature: svgSignature(chip),
            custom: chip.getAttribute("data-custom"),
            accent: getComputedStyle(chip).getPropertyValue("--chip-accent").trim(),
          }
        : null,
      sub: text(chat?.querySelector(".chat-sub")),
      readBanner: text(chat?.querySelector(".read-banner")),
      hasReadBanner: Boolean(chat?.querySelector(".read-banner")),
      accent: style?.getPropertyValue("--accent").trim() ?? "",
      accent2: style?.getPropertyValue("--accent-2").trim() ?? "",
      statuses: [...(chat?.querySelectorAll(".message-status") ?? [])].map(text),
      messages: [...(chat?.querySelectorAll(".message-row .message-text") ?? [])].map(text),
    };
  });
}

async function readSidebarChips(page) {
  return page.$$eval(".conversation", (rows) => {
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const svgSignature = (element) => {
      const svg = element?.querySelector?.("svg") ?? (element?.tagName === "svg" ? element : null);
      if (!svg) return "";
      return [...svg.querySelectorAll("path,circle,rect,line,polyline,polygon,ellipse")]
        .map((node) => {
          const attrs = [
            "d",
            "cx",
            "cy",
            "r",
            "x",
            "y",
            "x1",
            "y1",
            "x2",
            "y2",
            "points",
            "rx",
            "ry",
          ];
          return `${node.tagName}:${attrs.map((attr) => node.getAttribute(attr) ?? "").join(",")}`;
        })
        .join("|");
    };
    return rows.map((row) => {
      const nameClone = row.querySelector(".conversation-name")?.cloneNode(true);
      nameClone
        ?.querySelectorAll(".couple-chip, .group-chip, .pin-chip, .mute-chip, .priority-chip")
        .forEach((element) => element.remove());
      const chip = row.querySelector(".couple-chip");
      return {
        name: (nameClone?.textContent ?? "").trim(),
        chip: chip
          ? {
              mode: chip.getAttribute("data-mode"),
              title: chip.getAttribute("title"),
              text: text(chip),
              custom: chip.getAttribute("data-custom"),
              signature: svgSignature(chip),
            }
          : null,
      };
    });
  });
}

async function readModal(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="custom-mode-modal"]');
    if (!root) return null;
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const svgSignature = (element) => {
      const svg = element?.querySelector?.("svg") ?? (element?.tagName === "svg" ? element : null);
      if (!svg) return "";
      return [...svg.querySelectorAll("path,circle,rect,line,polyline,polygon,ellipse")]
        .map((node) => {
          const attrs = [
            "d",
            "cx",
            "cy",
            "r",
            "x",
            "y",
            "x1",
            "y1",
            "x2",
            "y2",
            "points",
            "rx",
            "ry",
          ];
          return `${node.tagName}:${attrs.map((attr) => node.getAttribute(attr) ?? "").join(",")}`;
        })
        .join("|");
    };
    const isSelected = (element) =>
      element?.getAttribute("aria-pressed") === "true" ||
      /(^|\s)(selected|active|is-selected)(\s|$)/.test(element?.className ?? "") ||
      Boolean(element?.querySelector?.(".crm-check, .check, .selected-dot"));
    const input = root.querySelector('[data-testid="custom-mode-label"]');
    const preview = root.querySelector('[data-testid="custom-mode-preview"]');
    const previewStyle = preview ? getComputedStyle(preview) : null;
    const previewIcon =
      preview?.querySelector(".mode-card-icon") ?? preview?.querySelector("svg") ?? null;
    const editButtons = [...root.querySelectorAll('[data-testid^="custom-mode-edit-"]')];
    const deleteButtons = [...root.querySelectorAll('[data-testid^="custom-mode-delete-"]')];
    const rows = [...root.querySelectorAll('[data-testid^="custom-mode-row-"]')].map((row) => {
      const id = (row.getAttribute("data-testid") ?? "").replace("custom-mode-row-", "");
      const edit = editButtons.find((button) =>
        (button.getAttribute("data-testid") ?? "").includes(id),
      );
      const remove = deleteButtons.find((button) =>
        (button.getAttribute("data-testid") ?? "").includes(id),
      );
      return {
        id,
        text: text(row),
        editDisabled: Boolean(edit?.disabled),
        deleteDisabled: Boolean(remove?.disabled),
        editTitle: edit?.getAttribute("title") ?? "",
        deleteTitle: remove?.getAttribute("title") ?? "",
      };
    });
    // 保存 / 取消按钮在 Modal 的 footer 里（sibling of 内容容器），契约 testid 不变。
    const footerRoot = root.closest(".modal-card") ?? root.parentElement ?? document;
    return {
      labelValue: input?.value ?? null,
      labelPlaceholder: input?.getAttribute("placeholder") ?? null,
      labelMaxLength: input?.getAttribute("maxlength") ?? null,
      previewText: text(preview),
      previewAccentInline: preview?.style?.getPropertyValue("--mode-accent").trim() ?? "",
      previewAccent: previewStyle?.getPropertyValue("--mode-accent").trim() ?? "",
      previewIconSignature: svgSignature(previewIcon),
      previewBackground: previewStyle?.backgroundImage ?? "",
      iconButtons: [...root.querySelectorAll('[data-testid^="custom-icon-"]')].map((button) => ({
        id: (button.getAttribute("data-testid") ?? "").replace("custom-icon-", ""),
        title: button.getAttribute("title") ?? "",
        ariaLabel: button.getAttribute("aria-label") ?? "",
        selected: isSelected(button),
        signature: svgSignature(button),
      })),
      colorButtons: [...root.querySelectorAll('[data-testid^="custom-color-"]')].map((button) => ({
        id: (button.getAttribute("data-testid") ?? "").replace("custom-color-", ""),
        title: button.getAttribute("title") ?? "",
        ariaLabel: button.getAttribute("aria-label") ?? "",
        selected: isSelected(button),
        hasCheck: Boolean(button.querySelector("svg, .crm-color-check")),
      })),
      rows,
      saveText: text(footerRoot.querySelector('[data-testid="custom-mode-save"]')),
      cancelText: text(footerRoot.querySelector('[data-testid="custom-mode-cancel"]')),
      error:
        text(root.querySelector('[data-testid="custom-mode-error"]')) ||
        text(root.querySelector(".form-error")),
    };
  });
}

/* ══════════════════════════ 关系面板 / 聊天断言 ══════════════════════════ */

/** 未绑定面板的模式卡：顺序 / 文案 / 每卡主色。 */
function expectModeCard(card, def, label) {
  check(card?.mode === def.id, `${label}：模式卡 data-mode=${def.id}（实际 ${card?.mode}）`);
  check(
    card?.label === def.label,
    `${label}：模式卡标题是「${def.label}」（实际「${card?.label}」）`,
  );
  check(
    card?.hint === def.pickerHint,
    `${label}：模式卡说明是 registry 的 pickerHint`,
  );
  check(card?.iconSvg && (card?.iconSignature ?? "").length > 10, `${label}：模式卡图标章内有 svg`);
  check(
    nearColor(card?.accentVar, def.accent),
    `${label}：模式卡 --mode-accent=${def.accent}（实际 ${card?.accentVar}）`,
  );
  const stampColors = extractCssColors(card?.iconBackground);
  const acceptableStampColors = [
    def.accent,
    brightRelationshipColor(def.accent),
    def.themes[0]?.accent2,
  ].filter(Boolean);
  // native.css §15（2026-11-12「未绑定关系面板：彩色卡片 → 中性底 + 单一蓝」）
  // 之后桌面和深色下图标章是透明的、只保留模式色描边；老断言只认彩色渐变，
  // 属于既有断言漂移。这里「透明中性」也算通过，彩色时仍按 registry 色校验。
  const neutralStamp = stampColors.length === 0;
  check(
    neutralStamp ||
      stampColors.some((color) =>
        acceptableStampColors.some((expected) =>
          nearColor(colorToHex(color), expected, 14),
        ),
      ),
    `${label}：图标章底色使用模式主色或中性桌面设计（${stampColors.map(colorToHex).join("/") || "透明"}，` +
      `期望 ${acceptableStampColors.join("/")}）`,
  );
}

/** 绑定视图：全部文案 / 颜色 / 默认值按 registry 断言（内置 + 自建通用）。 */
function expectBoundPanel(panel, def, relationship, label) {
  const days = relationship.days ?? 1;
  const themeDef = relationshipTheme(def, relationship.theme);
  const state = panel; // 已读好
  check(
    (state.className ?? "").includes("active"),
    `${label}：面板带 active（绑定视图，实际 ${state.className}）`,
  );
  check(state.mode === def.id, `${label}：面板 data-mode=${def.id}（实际 ${state.mode}）`);
  check(
    state.title === def.spaceLabel,
    `${label}：面板标题是「${def.spaceLabel}」（实际「${state.title}」）`,
  );
  check(
    state.eyebrow === def.eyebrow,
    `${label}：面板眉题是 ${def.eyebrow}（实际 ${state.eyebrow}）`,
  );
  check(
    state.daysLabel === def.dayLabel(days),
    `${label}：天数说法是「${def.dayLabel(days)}」（实际「${state.daysLabel}」）`,
  );
  check(state.daysNumber !== "", `${label}：hero 大数字有 data-testid="couple-days"`);
  check(
    nearColor(state.accent, def.accent),
    `${label}：面板 --mode-accent=${def.accent}（实际 ${state.accent}）`,
  );
  check(
    state.since.includes(`从 ${relationship.anniversary ?? "那一天"} 开始`),
    `${label}：面板显示「从 ${relationship.anniversary ?? "那一天"} 开始」（实际「${state.since}」）`,
  );

  const readCard = state.cards.find((card) => card.title === "已读回执");
  check(Boolean(readCard), `${label}：有「已读回执」卡片`);
  // 已读关闭时面板显示的是「已关闭：双方都看不到已读…」这句状态文案（有意为之），
  // registry 的 hint 是开启态文案；老断言只认 registry hint，属于既有断言漂移。
  check(
    readCard?.small === def.readReceiptsHint ||
      (!relationship.readReceipts && /已关闭/.test(readCard?.small ?? "")),
    `${label}：已读回执小字是 registry 的 readReceiptsHint（或关闭态文案）`,
  );
  check(readCard?.note === def.readReceiptsNote, `${label}：已读回执说明是 registry 的 readReceiptsNote`);
  check(state.hasSwitch, `${label}：已读回执卡片有开关`);
  check(
    state.switchChecked === Boolean(relationship.readReceipts),
    `${label}：已读开关 = ${Boolean(relationship.readReceipts)}（实际 ${state.switchChecked}）`,
  );

  const themeCard = state.cards.find((card) => card.title === def.themeTitle);
  check(Boolean(themeCard), `${label}：主题卡标题是「${def.themeTitle}」`);
  check(themeCard?.small === def.themeHint, `${label}：主题卡小字是 registry 的 themeHint`);
  check(
    state.swatches.length === def.themes.length && state.swatches.length >= 3,
    `${label}：主题有 ${def.themes.length} 个色块（实际 ${state.swatches.length}）`,
  );
  check(
    state.swatches.map((swatch) => swatch.label).join("|") ===
      def.themes.map((theme) => theme.label).join("|"),
    `${label}：主题色块名称 = registry（${state.swatches.map((swatch) => swatch.label).join("/")}）`,
  );
  const activeSwatch = state.swatches.find((swatch) => swatch.active);
  check(
    activeSwatch?.label === themeDef.label,
    `${label}：当前选中主题是「${themeDef.label}」（实际「${activeSwatch?.label ?? "无"}」）`,
  );
  check(
    state.swatches.every(
      (swatch, index) =>
        nearColor(swatch.color, def.themes[index].color),
    ),
    `${label}：${def.themes.length} 个色块颜色 = registry 的 themes.color`,
  );

  const anniversaryCard = state.cards.find((card) => card.title === def.anniversaryLabel);
  check(Boolean(anniversaryCard), `${label}：日期卡标题是「${def.anniversaryLabel}」`);
  check(anniversaryCard?.small === def.anniversaryHint, `${label}：日期卡小字是 registry 的 anniversaryHint`);
  check(
    state.dateInput === (relationship.anniversary ?? ""),
    `${label}：日期 input = ${relationship.anniversary ?? "（空）"}（实际 ${state.dateInput}）`,
  );
  const boundaryCard = state.cards.find((card) => card.title === def.boundaryTitle);
  check(Boolean(boundaryCard), `${label}：边界卡标题是「${def.boundaryTitle}」`);
  check(boundaryCard?.note === def.boundaryNote, `${label}：边界卡正文是 registry 的 boundaryNote`);
  check(
    state.unbind === def.unbindLabel,
    `${label}：解除按钮是「${def.unbindLabel}」（实际「${state.unbind}」）`,
  );
  return state;
}

/** 聊天头部：data-mode / data-theme / data-custom / --accent / 状态文字 / chip。 */
function expectChatHeader(chat, def, relationship, label, expectedIconSignature = null) {
  const themeDef = relationshipTheme(def, relationship.theme);
  const days = relationship.days ?? 0;
  check(chat.mode === def.id, `${label}：聊天根节点 data-mode=${def.id}（实际 ${chat.mode}）`);
  check(
    chat.theme === themeDef.id,
    `${label}：聊天 data-theme=${themeDef.id}（实际 ${chat.theme}）`,
  );
  if (def.custom) {
    check(chat.dataCustom === "true", `${label}：聊天根节点 data-custom=true（实际 ${chat.dataCustom}）`);
  } else {
    check(!chat.dataCustom, `${label}：内置关系聊天没有 data-custom（实际 ${chat.dataCustom}）`);
  }
  check(
    nearColor(chat.accent, themeDef.color),
    `${label}：聊天 --accent=${themeDef.color}（实际 ${chat.accent}）`,
  );
  check(chat.className.includes("is-relationship"), `${label}：聊天根节点带 is-relationship`);
  check(
    chat.sub.startsWith(def.chatStatus(days)),
    `${label}：头部状态是「${def.chatStatus(days)}」（实际「${chat.sub}」）`,
  );
  check(Boolean(chat.chip), `${label}：聊天头部有 couple-chip`);
  check(chat.chip?.mode === def.id, `${label}：头部 chip data-mode=${def.id}`);
  check(
    chat.chip?.title === def.chipLabel,
    `${label}：头部 chip title=「${def.chipLabel}」（实际「${chat.chip?.title}」）`,
  );
  check(
    chat.chip?.text === def.shortLabel,
    `${label}：头部 chip 文字=「${def.shortLabel}」（实际「${chat.chip?.text}」）`,
  );
  check((chat.chip?.signature ?? "").length > 10, `${label}：头部 chip 有模式图标 svg`);
  if (def.custom) {
    check(
      chat.chip?.custom === "true",
      `${label}：头部 chip 带 data-custom=true（实际 ${chat.chip?.custom}）`,
    );
    check(
      nearColor(chat.chip?.accent, def.accent),
      `${label}：头部 chip --chip-accent=${def.accent}（实际 ${chat.chip?.accent}）`,
    );
  } else {
    check(
      !chat.chip?.custom,
      `${label}：内置关系头部 chip 没有 data-custom（实际 ${chat.chip?.custom}）`,
    );
  }
  if (expectedIconSignature) {
    check(
      chat.chip?.signature === expectedIconSignature,
      `${label}：头部 chip 图标与所选图标一致`,
    );
  }
  return chat;
}

/** 会话列表 chip：data-mode / title / 图标。 */
function expectSidebarChip(chips, def, partnerName, label, expectedIconSignature = null) {
  const row = chips.find((item) => item.name === partnerName);
  check(Boolean(row), `${label}：会话列表找到「${partnerName}」`);
  check(Boolean(row?.chip), `${label}：「${partnerName}」行有 couple-chip`);
  check(
    row?.chip?.mode === def.id,
    `${label}：「${partnerName}」chip data-mode=${def.id}（实际 ${row?.chip?.mode}）`,
  );
  check(
    row?.chip?.title === def.chipLabel,
    `${label}：「${partnerName}」chip title=「${def.chipLabel}」（实际「${row?.chip?.title}」）`,
  );
  check((row?.chip?.signature ?? "").length > 10, `${label}：「${partnerName}」chip 有模式图标 svg`);
  if (def.custom) {
    check(
      row?.chip?.custom === "true",
      `${label}：「${partnerName}」chip 带 data-custom=true（实际 ${row?.chip?.custom}）`,
    );
  } else {
    check(
      !row?.chip?.custom,
      `${label}：「${partnerName}」内置关系 chip 没有 data-custom`,
    );
  }
  if (expectedIconSignature) {
    check(
      row?.chip?.signature === expectedIconSignature,
      `${label}：「${partnerName}」chip 图标与所选图标一致`,
    );
  }
  return row;
}

/* ══════════════════════════ 弹窗 helpers ══════════════════════════ */

async function openCreateModal(page) {
  // 手机上桌面版 RelationshipPanel 仍在 DOM 里（display:none），必须点可见的那一份。
  const visiblePanel = page
    .locator('[data-testid="relationship-panel"]:visible')
    .first();
  await visiblePanel
    .locator('[data-testid="mode-add-card"]')
    .first()
    .scrollIntoViewIfNeeded()
    .catch(() => undefined);
  await visiblePanel.locator('[data-testid="mode-add-card"]').first().click();
  await modalRoot(page).waitFor({ state: "visible", timeout: 5000 });
  await page.waitForTimeout(400);
}

async function fillCustomLabel(page, value) {
  const input = page.locator('[data-testid="custom-mode-label"]').first();
  await input.click();
  await input.fill("");
  if (value) await input.fill(value);
  await page.waitForTimeout(150);
}

async function chooseCustomIcon(page, iconId) {
  const button = page.locator(`[data-testid="custom-icon-${iconId}"]`).first();
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await page.waitForTimeout(120);
}

async function chooseCustomColor(page, colorId) {
  const button = page.locator(`[data-testid="custom-color-${colorId}"]`).first();
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await page.waitForTimeout(120);
}

async function clickModalSave(page) {
  await page.locator('[data-testid="custom-mode-save"]').first().click();
  await page.waitForTimeout(500);
}

async function clickModalCancel(page) {
  const cancel = page.locator('[data-testid="custom-mode-cancel"]').first();
  if (await cancel.count()) {
    await cancel.click();
    await modalRoot(page).waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(300);
  }
}

async function waitModalClosed(page) {
  await modalRoot(page).waitFor({ state: "hidden", timeout: 8000 });
  await page.waitForTimeout(400);
}

async function modalErrorText(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="custom-mode-modal"]');
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    return (
      text(root?.querySelector('[data-testid="custom-mode-error"]')) ||
      text(root?.querySelector(".form-error"))
    );
  });
}


/* ══════════════════════════ 额外等待 helpers ══════════════════════════ */

async function waitChatAccent(page, expectedHex, timeout = 8000) {
  await page.waitForFunction(
    (expected) => {
      const chat = document.querySelector('[data-testid="chat"]');
      if (!chat) return false;
      const raw = getComputedStyle(chat).getPropertyValue("--accent").trim();
      if (!raw) return false;
      const parse = (value) => {
        const hex = /^#?([0-9a-f]{6})$/i.exec(String(value ?? "").trim());
        if (hex) {
          const int = Number.parseInt(hex[1], 16);
          return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
        }
        const match = /rgba?\(([^)]+)\)/.exec(String(value ?? ""));
        if (!match) return null;
        return match[1]
          .split(/[,/\s]+/)
          .filter(Boolean)
          .slice(0, 3)
          .map(Number);
      };
      const actual = parse(raw);
      const target = parse(expected);
      return Boolean(
        actual &&
          target &&
          actual.every((channel, index) => Math.abs(channel - target[index]) <= 2),
      );
    },
    expectedHex,
    { timeout },
  );
}

async function waitCustomModeGone(page, modeId, timeout = 8000) {
  await page.waitForFunction(
    (target) =>
      document.querySelector(`[data-testid="mode-card-${target}"]`) === null,
    modeId,
    { timeout },
  );
}

async function waitCustomModeVisible(page, modeId, timeout = 8000) {
  await page.waitForFunction(
    (target) =>
      document.querySelector(`[data-testid="mode-card-${target}"]`) !== null,
    modeId,
    { timeout },
  );
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let failure = null;
console.log(`\n自建关系模式 E2E · 目标服务 ${base}\n`);

try {
  if (externalServer) {
    if (!(await isServerUp(base))) throw new Error(`CRM_EXTERNAL_SERVER=1 但服务 ${base} 不可用`);
    console.log(`  使用已运行的验证服务 ${base}`);
  } else {
    server = await startOwnServer();
  }

  /* ── 0. 前置：服务可达 / seed / 初始状态 ─────────────────────────────── */
  const version = await api("/api/version").catch((error) => {
    throw new Error(
      `服务 ${base} 不可用（${error.message}）。请先构建并启动独立验证服务。`,
    );
  });
  check(Boolean(version.id), `验证服务可达（build id=${version.id}）`);

  const lin = await login("13800000001");
  const chen = await login("13800000003");
  check(lin.user.name === "林一", "林一（13800000001）验证码登录成功");
  check(chen.user.name === "陈默", "陈默（13800000003）验证码登录成功");

  const linBoot0 = await bootstrap(lin.token);
  const linModes0 = await customModesOf(lin.token);
  const chenBoot0 = await bootstrap(chen.token);
  check(
    Array.isArray(linModes0) && linModes0.length === 0,
    `初始：GET /api/relationship-modes 为空（实际 ${linModes0.length}）`,
  );
  check(
    Array.isArray(linBoot0.customModes) && linBoot0.customModes.length === 0,
    "初始：bootstrap.customModes = []",
  );
  check(
    linBoot0.relationships.length === 1 && linBoot0.relationships[0].mode === "couple",
    "seed：林一只有 1 段情侣关系（苏晚）",
  );
  check(chenBoot0.relationships.length === 0, "seed：陈默没有任何关系");
  const seedChenConversation = findDirect(chenBoot0, lin.user.id);
  check(
    seedChenConversation?.isPartner === false,
    "seed：陈默×林一目前是普通会话（未绑定）",
  );

  const deer = await createAccount("小鹿");
  check(Boolean(deer.id), "注册全新账号「小鹿」（解绑后重新绑定 / 使用中 UI 用例）");
  const limitAccount = await createAccount("限额测试");
  check(Boolean(limitAccount.id), "注册全新账号「限额测试」（服务端校验用例）");

  browser = await chromium.launch({ headless: true });
  const linPageInfo = await newLoggedInPage(lin.token, "desktop-lin");
  const linPage = linPageInfo.page;
  const chenPageInfo = await newLoggedInPage(chen.token, "desktop-chen");
  const chenPage = chenPageInfo.page;

  /* ── 1. 内置四模式新配色 ─────────────────────────────────────────────── */
  console.log("\n── 1. 内置四模式新配色（未绑定面板） ──");
  await openConversation(linPage, "陈默");
  await waitPanelTitle(linPage, "关系模式");
  const unbound = await readPanel(desktopPanel(linPage));
  check(
    unbound.title === "关系模式" && unbound.eyebrow === "RELATIONSHIP MODES",
    "未绑定面板标题「关系模式」/ 眉题 RELATIONSHIP MODES",
  );
  check(
    unbound.modeCards.length === RELATIONSHIP_MODES.length,
    `没有自建关系时正好 ${RELATIONSHIP_MODES.length} 张 .mode-card（实际 ${unbound.modeCards.length}）`,
  );
  check(
    unbound.modeCards.map((card) => card.mode).join(",") ===
      RELATIONSHIP_MODES.map((def) => def.id).join(","),
    "模式卡顺序 = couple,bro,bestie,family",
  );
  check(
    unbound.modeCards.every((card) => card.testId === `mode-card-${card.mode}`),
    "每张模式卡 data-testid=mode-card-<mode>",
  );
  check(
    unbound.addCard.exists && unbound.addCard.testId === "mode-add-card",
    "未绑定面板最后有「添加关系」卡（data-testid=mode-add-card，不计入 .mode-card）",
  );
  for (const def of RELATIONSHIP_MODES) {
    expectModeCard(
      unbound.modeCards.find((card) => card.mode === def.id),
      def,
      `内置「${def.shortLabel}」`,
    );
  }
  // 四模式主色两两色相距离（区分度）。
  const modeHues = RELATIONSHIP_MODES.map((def) => ({
    id: def.id,
    shortLabel: def.shortLabel,
    hue: colorHue(parseHexColor(def.accent)),
  }));
  let minHuePair = null;
  for (let i = 0; i < modeHues.length; i += 1) {
    for (let j = i + 1; j < modeHues.length; j += 1) {
      const distance = circularHueDistance(modeHues[i].hue, modeHues[j].hue);
      if (!minHuePair || distance < minHuePair.distance) {
        minHuePair = { a: modeHues[i], b: modeHues[j], distance };
      }
    }
  }
  check(
    minHuePair.distance >= 30,
    `四模式主色两两色相距离 ≥ 30°（最小 ${minHuePair.distance.toFixed(0)}°：` +
      `${minHuePair.a.shortLabel}/${minHuePair.b.shortLabel}）`,
  );
  // 用面板上实际读到的每卡主色再做一次色相距离断言（防止只有 registry 正确、CSS 没跟上）。
  const measuredHues = RELATIONSHIP_MODES.map((def) => {
    const card = unbound.modeCards.find((item) => item.mode === def.id);
    const rgb = parseCssColor(card?.accentVar);
    return rgb ? { shortLabel: def.shortLabel, hue: colorHue(rgb) } : null;
  });
  let measuredMinHuePair = null;
  for (let i = 0; i < measuredHues.length; i += 1) {
    for (let j = i + 1; j < measuredHues.length; j += 1) {
      if (!measuredHues[i] || !measuredHues[j]) continue;
      const distance = circularHueDistance(measuredHues[i].hue, measuredHues[j].hue);
      if (!measuredMinHuePair || distance < measuredMinHuePair.distance) {
        measuredMinHuePair = {
          a: measuredHues[i],
          b: measuredHues[j],
          distance,
        };
      }
    }
  }
  check(
    measuredHues.every(Boolean) &&
      Boolean(measuredMinHuePair) &&
      measuredMinHuePair.distance >= 30,
    `面板实测四模式主色两两色相距离 ≥ 30°（最小 ${
      measuredMinHuePair ? measuredMinHuePair.distance.toFixed(0) : "无法测量"
    }°：${
      measuredMinHuePair
        ? `${measuredMinHuePair.a.shortLabel}/${measuredMinHuePair.b.shortLabel}`
        : ""
    }）`,
  );
  // 默认选中第一个空闲模式（情侣被苏晚占用 → 兄弟）。
  check(unbound.mode === "bro", `未绑定面板默认选中第一个空闲模式 bro（实际 ${unbound.mode}）`);
  check(
    nearColor(unbound.accent, RELATIONSHIP_MODE_MAP.bro.accent),
    `未绑定面板根 --mode-accent = 选中模式主色 ${RELATIONSHIP_MODE_MAP.bro.accent}（实际 ${unbound.accent}）`,
  );
  const broCard = unbound.modeCards.find((card) => card.mode === "bro");
  check(
    broCard?.selected === true && broCard?.pressed === "true",
    "选中模式卡带 .selected + aria-pressed=true",
  );
  const coupleCard = unbound.modeCards.find((card) => card.mode === "couple");
  check(coupleCard?.disabled === true, "已绑定情侣模式卡 disabled");
  check(
    (coupleCard?.occupied ?? "").includes("苏晚"),
    `情侣模式卡显示「已和${"苏晚"}绑定」（实际「${coupleCard?.occupied}」）`,
  );
  for (const def of RELATIONSHIP_MODES) {
    if (def.id === "couple") continue; // 已占用不可点。
    await desktopPanel(linPage).locator(`[data-testid="mode-card-${def.id}"]`).click();
    await linPage.waitForTimeout(250);
    const state = await readPanel(desktopPanel(linPage));
    check(state.mode === def.id, `点选「${def.label}」→ 面板 data-mode=${def.id}`);
    check(
      nearColor(state.accent, def.accent),
      `点选「${def.shortLabel}」→ 根 --mode-accent=${def.accent}（实际 ${state.accent}）`,
    );
    const card = state.modeCards.find((item) => item.mode === def.id);
    check(
      card?.selected === true && card?.pressed === "true",
      `点选「${def.shortLabel}」→ .selected + aria-pressed`,
    );
    check(
      nearColor(state.soft, def.softAccent),
      `点选「${def.shortLabel}」→ 根 --mode-soft=${def.softAccent}（实际 ${state.soft}）`,
    );
  }
  const familyState = await readPanel(desktopPanel(linPage));
  check(
    familyState.heroTitle === RELATIONSHIP_MODE_MAP.family.tagline &&
      familyState.heroText === RELATIONSHIP_MODE_MAP.family.description,
    "未绑定 hero 文案跟随选中模式（家人 tagline / description = registry）",
  );
  check(
    (await desktopPanel(linPage)
      .getByRole("button", { name: "生成家人邀请码", exact: true })
      .count()) === 1,
    "邀请按钮文案「生成家人邀请码」= 选中模式 shortLabel",
  );

  // 情侣（seed）绑定视图：面板 / 聊天都使用 registry 新主色（旧基线聊天是 #c2185b）。
  await openConversation(linPage, "苏晚");
  await waitPanelTitle(linPage, RELATIONSHIP_MODE_MAP.couple.spaceLabel);
  const seedCouple = relationshipOf(linBoot0.relationships, "couple");
  const couplePanelState = await readPanel(desktopPanel(linPage));
  expectBoundPanel(couplePanelState, RELATIONSHIP_MODE_MAP.couple, seedCouple, "情侣（seed）");
  const coupleChat = await readChat(linPage);
  expectChatHeader(coupleChat, RELATIONSHIP_MODE_MAP.couple, seedCouple, "情侣（seed）");
  check(
    nearColor(coupleChat.accent, RELATIONSHIP_MODE_MAP.couple.themes[0].color),
    `情侣聊天 --accent = registry 主色 ${RELATIONSHIP_MODE_MAP.couple.themes[0].color}` +
      `（实际 ${coupleChat.accent}；旧基线是 #c2185b）`,
  );

  /* ── 2. 自定义弹窗 + 创建「搭子」 ────────────────────────────────────── */
  console.log("\n── 2. 自建关系弹窗 + 创建「搭子」 ──");
  await openConversation(linPage, "陈默");
  await waitPanelTitle(linPage, "关系模式");
  await openCreateModal(linPage);
  let modal = await readModal(linPage);
  check(Boolean(modal), "「添加关系」打开弹窗 custom-mode-modal");
  check(modal.labelMaxLength === "6", `名称输入 maxLength=6（实际 ${modal.labelMaxLength}）`);
  check(
    modal.labelPlaceholder === "给这段关系起个名字",
    `名称输入 placeholder=「给这段关系起个名字」（实际「${modal.labelPlaceholder}」）`,
  );
  check(
    modal.iconButtons.length === RELATIONSHIP_ICON_OPTIONS.length,
    `图标栅格 ${RELATIONSHIP_ICON_OPTIONS.length} 个（实际 ${modal.iconButtons.length}）`,
  );
  check(
    modal.iconButtons.map((button) => button.id).join(",") ===
      RELATIONSHIP_ICON_OPTIONS.map((option) => option.id).join(","),
    "图标按钮顺序 = RELATIONSHIP_ICON_OPTIONS",
  );
  check(
    modal.iconButtons.every((button) => {
      const option = RELATIONSHIP_ICON_OPTIONS.find((item) => item.id === button.id);
      return option && button.title === option.label && button.ariaLabel === option.label;
    }),
    "每个图标按钮 title/aria-label = registry 中文标签",
  );
  check(
    modal.colorButtons.length === RELATIONSHIP_COLOR_OPTIONS.length,
    `颜色色点 ${RELATIONSHIP_COLOR_OPTIONS.length} 个（实际 ${modal.colorButtons.length}）`,
  );
  check(
    modal.colorButtons.map((button) => button.id).join(",") ===
      RELATIONSHIP_COLOR_OPTIONS.map((option) => option.id).join(","),
    "颜色按钮顺序 = RELATIONSHIP_COLOR_OPTIONS",
  );

  // 空名校验：保存按钮 disabled，或点保存后出现「关系名称要 1-6 个字」。
  const saveButton = linPage.locator('[data-testid="custom-mode-save"]').first();
  const saveEnabled = await saveButton.isEnabled();
  let emptyError = "";
  if (saveEnabled) {
    await clickModalSave(linPage);
    emptyError = await modalErrorText(linPage);
  }
  check(
    !saveEnabled || emptyError === "关系名称要 1-6 个字",
    `空名不能保存（save disabled=${!saveEnabled} 或错误文案「关系名称要 1-6 个字」，实际「${emptyError}」）`,
  );

  // 输入名称 / 选图标 / 选颜色 → 预览实时联动。
  await fillCustomLabel(linPage, "搭子");
  await chooseCustomIcon(linPage, "crown");
  await chooseCustomColor(linPage, "indigo");
  modal = await readModal(linPage);
  const indigoOption = RELATIONSHIP_COLOR_OPTIONS.find((option) => option.id === "indigo");
  const crownButton = modal.iconButtons.find((button) => button.id === "crown");
  const crownSignature = crownButton?.signature ?? "";
  check(modal.labelValue === "搭子", `名称输入值「搭子」（实际「${modal.labelValue}」）`);
  check(
    modal.previewText.includes("搭子模式"),
    `预览卡显示「搭子模式」（实际「${modal.previewText}」）`,
  );
  check(
    modal.previewText.includes("你们自己定义的关系"),
    "预览卡显示「你们自己定义的关系」",
  );
  check(crownButton?.selected === true, "crown 图标按钮选中高亮");
  const indigoButton = modal.colorButtons.find((button) => button.id === "indigo");
  check(
    indigoButton?.selected === true ||
      (indigoButton?.hasCheck === true &&
        modal.colorButtons.filter((button) => button.hasCheck).length === 1),
    `indigo 颜色按钮选中高亮（selected=${indigoButton?.selected} hasCheck=${indigoButton?.hasCheck}）`,
  );
  check(
    Boolean(crownSignature) && modal.previewIconSignature === crownSignature,
    "预览卡图标 = 选中的 crown",
  );
  const previewAccent =
    modal.previewAccentInline || modal.previewAccent || "";
  check(
    nearColor(previewAccent, indigoOption.color, 12) ||
      extractCssColors(modal.previewBackground).some((color) =>
        nearColor(colorToHex(color), indigoOption.color, 16),
      ),
    `预览卡主色 = indigo ${indigoOption.color}（--mode-accent=${previewAccent}）`,
  );
  await screenshot(linPage, "crm-00-desktop-create-modal.png");

  await clickModalSave(linPage);
  await waitModalClosed(linPage);
  const modesAfterCreate = await customModesOf(lin.token);
  check(
    modesAfterCreate.length === 1,
    `创建后 GET /api/relationship-modes 返回 1 个模板（实际 ${modesAfterCreate.length}）`,
  );
  const created = modesAfterCreate[0];
  const customId = created.id;
  check(
    isCustomRelationshipMode(customId),
    `新模板 id 形如 c_…（实际 ${customId}）`,
  );
  check(
    created.label === "搭子" &&
      created.icon === "crown" &&
      String(created.color).toUpperCase() === indigoOption.color.toUpperCase(),
    `新模板 label=搭子 / icon=crown / color=${indigoOption.color}（实际 ${created.label}/${created.icon}/${created.color}）`,
  );
  const bootAfterCreate = await bootstrap(lin.token);
  check(
    bootAfterCreate.customModes.length === 1 &&
      bootAfterCreate.customModes[0].id === customId,
    "bootstrap.customModes 带新模板",
  );
  await waitCustomModeVisible(linPage, customId);
  await linPage.waitForTimeout(500);
  const afterCreate = await readPanel(desktopPanel(linPage));
  check(
    afterCreate.modeCards.length === RELATIONSHIP_MODES.length + 1,
    `面板现在 ${RELATIONSHIP_MODES.length + 1} 张 .mode-card（实际 ${afterCreate.modeCards.length}）`,
  );
  check(
    afterCreate.modeCards.map((card) => card.mode).join(",") ===
      [...RELATIONSHIP_MODES.map((def) => def.id), customId].join(","),
    "自建卡排在 4 张内置卡之后、添加卡之前",
  );
  check(afterCreate.addCard.exists, "「添加关系」卡仍在最后");
  const customCard = afterCreate.modeCards.find((card) => card.mode === customId);
  check(customCard?.custom === "true", "自建模式卡带 data-custom=true");
  check(
    customCard?.label === "搭子模式" && customCard?.hint === "你们自己定义的关系",
    `自建卡标题「搭子模式」/ 说明「你们自己定义的关系」（实际「${customCard?.label}」/「${customCard?.hint}」）`,
  );
  check(
    customCard?.selected === true && customCard?.pressed === "true",
    "新建后自建卡自动选中 + aria-pressed=true",
  );
  check(
    nearColor(customCard?.accentVar, indigoOption.color),
    `自建卡 --mode-accent=${indigoOption.color}（实际 ${customCard?.accentVar}）`,
  );
  check(customCard?.iconSignature === crownSignature, "自建卡图标 = crown");
  check(customCard?.hasEdit === true, "自建卡有独立编辑按钮 .mode-card-edit");
  const expectedCreatedDef = relationshipDefinitionFor(customId, modesAfterCreate);
  check(
    afterCreate.mode === customId && nearColor(afterCreate.accent, indigoOption.color),
    `面板根 data-mode / --mode-accent 跟随自建卡（data-mode=${afterCreate.mode}，accent=${afterCreate.accent}）`,
  );
  check(
    nearColor(afterCreate.soft, expectedCreatedDef.softAccent),
    `面板根 --mode-soft = 自建关系 softAccent ${expectedCreatedDef.softAccent}（实际 ${afterCreate.soft}）`,
  );

  /* ── 3. 390px 深色 / 浅色面板 + 弹窗截图 ─────────────────────────────── */
  console.log("\n── 3. 390px 深色 / 浅色面板 + 弹窗 ──");
  const darkPageInfo = await newLoggedInPage(lin.token, "mobile-dark", {
    viewport: { width: 390, height: 844 },
    mobile: true,
    storage: { "paopao-appearance": "dark" },
  });
  const darkPage = darkPageInfo.page;
  check(
    (await darkPage.evaluate(() =>
      document.documentElement.getAttribute("data-appearance"),
    )) === "dark",
    "深色：data-appearance=dark 生效",
  );
  check(
    (await darkPage.evaluate(() =>
      document.documentElement.getAttribute("data-resolved-appearance"),
    )) === "dark",
    "深色：data-resolved-appearance=dark 生效",
  );
  await openConversation(darkPage, "陈默");
  await openMobileRelationshipDrawer(darkPage, /关系空间/);
  const darkPanelLocator = drawerPanel(darkPage);
  const darkPanel = await readPanel(darkPanelLocator);
  check(darkPanel.title === "关系模式", "深色手机：未绑定抽屉标题「关系模式」");
  check(
    darkPanel.modeCards.length === RELATIONSHIP_MODES.length + 1,
    `深色手机：抽屉里 ${RELATIONSHIP_MODES.length + 1} 张模式卡（含自建卡，实际 ${darkPanel.modeCards.length}）`,
  );
  for (const def of RELATIONSHIP_MODES) {
    expectModeCard(
      darkPanel.modeCards.find((card) => card.mode === def.id),
      def,
      `深色「${def.shortLabel}」`,
    );
  }
  const darkCustomCard = darkPanel.modeCards.find((card) => card.mode === customId);
  check(
    darkCustomCard?.label === "搭子模式" &&
      nearColor(darkCustomCard?.accentVar, indigoOption.color),
    "深色手机：自建卡「搭子模式」/ --mode-accent=indigo",
  );
  // 对比度：标题 computed color vs 卡片实际背景，全部 ≥ 4.5。
  const contrastRows = darkPanel.modeCards.map((card) => ({
    mode: card.mode,
    measured: titleContrastOf(card),
  }));
  const contrastText = contrastRows
    .map(
      (row) =>
        `${row.mode} ${row.measured === null ? "无法测量" : row.measured.ratio.toFixed(2)}`,
    )
    .join(" / ");
  check(
    contrastRows.every((row) => row.measured !== null && row.measured.ratio >= 4.5),
    `深色：每张模式卡标题文字对比度 ≥ 4.5（${contrastText}）`,
  );
  // 深色下不是「低对比混色」：标题色与背景色之间必须有明确亮度差。
  check(
    contrastRows.every((row) => row.measured !== null && row.measured.ratio > 1.2),
    "深色：模式卡标题色与背景色不是同一混色（对比度 > 1.2）",
  );
  // 390px 不横向溢出。
  const drawerBox = await darkPage.locator(".drawer").boundingBox();
  check(
    Boolean(drawerBox) && drawerBox.x >= -0.5 && drawerBox.x + drawerBox.width <= 390.5,
    `深色手机：抽屉不超出 390px（x=${Math.round(drawerBox?.x ?? -1)}, w=${Math.round(drawerBox?.width ?? -1)}）`,
  );
  check(
    Boolean(darkPanel.modePickerBox) &&
      darkPanel.modePickerBox.x >= -0.5 &&
      darkPanel.modePickerBox.x + darkPanel.modePickerBox.width <= 390.5,
    "深色手机：模式卡区域不横向溢出",
  );
  check(
    darkPanel.modeCards.every(
      (card) => card.box.x >= -0.5 && card.box.x + card.box.width <= 390.5,
    ),
    "深色手机：单张模式卡都在 390px 内",
  );
  check(
    contrastRows.filter((row) => row.measured !== null && row.measured.ratio >= 4.5)
      .length === darkPanel.modeCards.length,
    "深色手机：含自建卡在内全部模式卡文字可读",
  );
  await darkPage
    .locator(".drawer .mode-picker")
    .scrollIntoViewIfNeeded()
    .catch(() => undefined);
  await darkPage.waitForTimeout(400);
  await screenshot(darkPage, "crm-01-mobile-dark-panel.png");
  // 弹窗深色截图。
  await openCreateModal(darkPage);
  const darkModal = await readModal(darkPage);
  check(Boolean(darkModal), "深色手机：「添加关系」弹窗打开");
  check(
    darkModal?.rows.length === 1 && darkModal.rows[0].id === customId,
    `深色手机：弹窗已有自建关系列表 1 行（实际 ${darkModal?.rows.length}）`,
  );
  await screenshot(darkPage, "crm-02-mobile-dark-modal.png");
  await clickModalCancel(darkPage);
  await closeMobileDrawer(darkPage);

  const lightPageInfo = await newLoggedInPage(lin.token, "mobile-light", {
    viewport: { width: 390, height: 844 },
    mobile: true,
    storage: { "paopao-appearance": "light" },
  });
  const lightPage = lightPageInfo.page;
  await openConversation(lightPage, "陈默");
  await openMobileRelationshipDrawer(lightPage, /关系空间/);
  const lightPanel = await readPanel(drawerPanel(lightPage));
  check(lightPanel.title === "关系模式", "浅色手机：未绑定抽屉标题「关系模式」");
  check(
    lightPanel.modeCards.length === RELATIONSHIP_MODES.length + 1,
    `浅色手机：抽屉 ${RELATIONSHIP_MODES.length + 1} 张模式卡（含自建卡）`,
  );
  await lightPage
    .locator(".drawer .mode-picker")
    .scrollIntoViewIfNeeded()
    .catch(() => undefined);
  await lightPage.waitForTimeout(400);
  await screenshot(lightPage, "crm-04-mobile-light-panel.png");
  await closeMobileDrawer(lightPage);

  /* ── 4. 生成邀请码 → 陈默绑定 → 双方断言 ─────────────────────────────── */
  console.log("\n── 4. 生成自建关系邀请码 → 陈默绑定 ──");
  await openConversation(linPage, "陈默");
  await waitPanelTitle(linPage, "关系模式");
  await desktopPanel(linPage).locator(`[data-testid="mode-card-${customId}"]`).click();
  await linPage.waitForTimeout(300);
  const selectedState = await readPanel(desktopPanel(linPage));
  check(selectedState.mode === customId, "选中自建卡后面板 data-mode=自建 id");
  const inviteButton = desktopPanel(linPage).getByRole("button", {
    name: "生成搭子邀请码",
    exact: true,
  });
  check(
    (await inviteButton.count()) === 1 && (await inviteButton.isEnabled()),
    "有「生成搭子邀请码」按钮且可用（shortLabel=搭子）",
  );
  await inviteButton.click();
  await desktopPanel(linPage)
    .locator('[data-testid="invite-code"]')
    .waitFor({ state: "visible", timeout: 8000 });
  const inviteCode = (
    (await desktopPanel(linPage).locator('[data-testid="invite-code"]').innerText()) ?? ""
  ).trim();
  check(/^[A-Z0-9]{6}$/i.test(inviteCode), `自建关系邀请码是 6 位（${inviteCode}）`);

  await openConversation(chenPage, "林一");
  await waitPanelTitle(chenPage, "关系模式");
  const chenUnbound = await readPanel(desktopPanel(chenPage));
  check(
    chenUnbound.modeCards.length === RELATIONSHIP_MODES.length,
    `陈默未绑定面板 ${RELATIONSHIP_MODES.length} 张内置卡（他没有自建模板，实际 ${chenUnbound.modeCards.length}）`,
  );
  check(
    chenUnbound.modeCards.every((card) => !card.disabled),
    "陈默的 4 张内置卡都可用",
  );
  await desktopPanel(chenPage).locator(".code-input").fill(inviteCode);
  await desktopPanel(chenPage).getByRole("button", { name: "绑定", exact: true }).click();
  await waitPanelTitle(chenPage, "搭子空间", 15000);
  check(true, "陈默绑定后进入「搭子空间」绑定视图");

  const linRel = await waitRelationship(lin.token, customId, (item) => item?.active, "林一自建关系 active");
  const chenRel = await waitRelationship(chen.token, customId, (item) => item?.active, "陈默自建关系 active");
  const modesAfterBind = await customModesOf(lin.token);
  const customDef = relationshipDefinitionFor(customId, modesAfterBind);
  check(customDef.custom === true && customDef.shortLabel === "搭子", "自建关系定义 custom=true / shortLabel=搭子");
  check(linRel.partner?.id === chen.user.id, "林一的关系对象是陈默");
  check(chenRel.partner?.id === lin.user.id, "陈默的关系对象是林一");
  for (const [relation, who] of [
    [linRel, "林一"],
    [chenRel, "陈默"],
  ]) {
    check(
      relation.custom?.label === "搭子" &&
        relation.custom?.icon === "crown" &&
        String(relation.custom?.color).toUpperCase() === indigoOption.color.toUpperCase(),
      `${who}的关系 custom 快照 = 搭子 / crown / ${indigoOption.color}（实际 ${JSON.stringify(relation.custom)}）`,
    );
    check(relation.readReceipts === false, `${who}：已读回执默认关闭`);
    check(relation.theme === "custom", `${who}：默认主题 = custom（实际 ${relation.theme}）`);
    check((relation.days ?? 0) >= 1, `${who}：相伴天数 ≥ 1（${relation.days}）`);
  }
  await waitPanelTitle(linPage, "搭子空间", 15000);
  const linBoundPanel = await readPanel(desktopPanel(linPage));
  expectBoundPanel(linBoundPanel, customDef, linRel, "林一×搭子");
  const linBoundChat = await readChat(linPage);
  expectChatHeader(linBoundChat, customDef, linRel, "林一×搭子", crownSignature);
  const linBoundChips = await readSidebarChips(linPage);
  expectSidebarChip(linBoundChips, customDef, "陈默", "林一×搭子", crownSignature);
  check(
    linBoundPanel.heartIconSignature === crownSignature,
    "林一：面板 hero 关系图标 = crown",
  );

  const chenBoundPanel = await readPanel(desktopPanel(chenPage));
  expectBoundPanel(chenBoundPanel, customDef, chenRel, "陈默×搭子");
  const chenBoundChat = await readChat(chenPage);
  expectChatHeader(chenBoundChat, customDef, chenRel, "陈默×搭子", crownSignature);
  const chenBoundChips = await readSidebarChips(chenPage);
  expectSidebarChip(chenBoundChips, customDef, "林一", "陈默×搭子", crownSignature);
  check(
    chenBoundPanel.heartIconSignature === crownSignature,
    "陈默：面板 hero 关系图标 = crown",
  );

  // 系统消息 / 会话快照 / 模板归属。
  const linBootBound = await bootstrap(lin.token);
  const chenBootBound = await bootstrap(chen.token);
  const linChenConversation = findDirect(linBootBound, chen.user.id);
  const systemMessage = linChenConversation?.lastMessage;
  check(
    systemMessage?.type === "system" &&
      systemMessage.content === "陈默 和 林一 已绑定搭子关系",
    `绑定系统消息是「陈默 和 林一 已绑定搭子关系」（实际「${systemMessage?.content ?? "无"}」）`,
  );
  check(
    linChenConversation?.isPartner === true &&
      linChenConversation?.couple?.mode === customId &&
      linChenConversation?.couple?.custom?.label === "搭子",
    "林一×陈默会话 isPartner=true、couple.mode=自建 id、couple.custom 快照正确",
  );
  const chenLinConversation = findDirect(chenBootBound, lin.user.id);
  check(
    chenLinConversation?.isPartner === true &&
      chenLinConversation?.couple?.mode === customId &&
      chenLinConversation?.couple?.custom?.color?.toUpperCase() ===
        indigoOption.color.toUpperCase(),
    "陈默×林一会话 couple.custom 快照 = 搭子 / indigo",
  );
  check(
    chenBootBound.customModes.length === 0 &&
      chenBootBound.relationships[0]?.custom?.label === "搭子",
    "陈默 bootstrap.customModes 为空，但关系仍带 custom 快照（模板只属于创建者）",
  );

  // 自建关系主题切换：聊天 --accent 跟随主题，切回默认。
  const inkTheme = customDef.themes[1];
  await desktopPanel(linPage)
    .locator(".theme-swatch")
    .filter({ hasText: inkTheme.label })
    .first()
    .click();
  await waitRelationship(lin.token, customId, (item) => item?.theme === inkTheme.id, "自建关系主题切到 ink");
  await waitChatAccent(linPage, inkTheme.color);
  const inkChat = await readChat(linPage);
  check(
    inkChat.theme === inkTheme.id && nearColor(inkChat.accent, inkTheme.color),
    `自建关系切主题「${inkTheme.label}」后聊天 data-theme=${inkTheme.id} / --accent=${inkTheme.color}（实际 ${inkChat.theme}/${inkChat.accent}）`,
  );
  const customTheme = customDef.themes[0];
  await desktopPanel(linPage)
    .locator(".theme-swatch")
    .filter({ hasText: customTheme.label })
    .first()
    .click();
  await waitRelationship(
    lin.token,
    customId,
    (item) => item?.theme === customTheme.id,
    "自建关系主题切回 custom",
  );
  await waitChatAccent(linPage, customTheme.color);
  check(true, `自建关系主题切回「${customTheme.label}」，聊天 --accent 恢复 ${customTheme.color}`);

  /* ── 4.5 刷新持久化 ─────────────────────────────────────────────────── */
  console.log("\n── 4.5 刷新后持久化 ──");
  await reloadPage(linPage);
  await openConversation(linPage, "陈默");
  await waitPanelTitle(linPage, "搭子空间");
  const reloadedPanel = await readPanel(desktopPanel(linPage));
  check(
    reloadedPanel.title === "搭子空间" && reloadedPanel.mode === customId,
    "刷新后林一仍看到「搭子空间」绑定面板",
  );
  const reloadedChat = await readChat(linPage);
  expectChatHeader(reloadedChat, customDef, linRel, "刷新后林一×搭子", crownSignature);
  const bootReload = await bootstrap(lin.token);
  check(
    bootReload.customModes.length === 1 &&
      bootReload.customModes[0].label === "搭子" &&
      bootReload.customModes[0].icon === "crown",
    "刷新后 bootstrap.customModes 仍有搭子模板（label/icon）",
  );
  check(
    relationshipOf(bootReload.relationships, customId)?.custom?.label === "搭子",
    "刷新后关系 custom 快照仍在",
  );
  await reloadPage(chenPage);
  await openConversation(chenPage, "林一");
  await waitPanelTitle(chenPage, "搭子空间");
  const chenBootReload = await bootstrap(chen.token);
  check(
    chenBootReload.customModes.length === 0 &&
      relationshipOf(chenBootReload.relationships, customId)?.custom?.icon === "crown",
    "刷新后陈默 bootstrap.customModes 仍为空 / 关系快照仍在",
  );
  check(true, "刷新后陈默仍看到「搭子空间」绑定面板");

  // 桌面 1440 深色绑定面板截图。
  const desktopDarkInfo = await newLoggedInPage(lin.token, "desktop-dark", {
    viewport: { width: 1440, height: 960 },
    storage: { "paopao-appearance": "dark" },
  });
  const desktopDark = desktopDarkInfo.page;
  await openConversation(desktopDark, "陈默");
  await waitPanelTitle(desktopDark, "搭子空间");
  const desktopDarkPanel = await readPanel(desktopPanel(desktopDark));
  expectBoundPanel(desktopDarkPanel, customDef, linRel, "桌面深色×搭子");
  await screenshot(desktopDark, "crm-05-desktop-dark-panel.png");

  // 手机 390×844 深色：自建关系聊天页（头部 chip / 状态 / 自选主色）。
  await reloadPage(darkPage);
  await openConversation(darkPage, "陈默");
  const mobileDarkChat = await readChat(darkPage);
  expectChatHeader(mobileDarkChat, customDef, linRel, "手机深色×搭子", crownSignature);
  await darkPage.waitForTimeout(500);
  await screenshot(darkPage, "crm-03-mobile-dark-chat.png");

  /* ── 5. 使用中的模板：UI 禁用 + API 400 ─────────────────────────────── */
  console.log("\n── 5. 使用中的模板：UI 禁用 + 直接 API 400 ──");
  await addFriendAndOpen(linPage, deer.phone, "小鹿");
  await waitPanelTitle(linPage, "关系模式");
  const deerConversationPanel = await readPanel(desktopPanel(linPage));
  check(
    deerConversationPanel.modeCards.length === RELATIONSHIP_MODES.length + 1,
    "小鹿会话未绑定面板 5 张模式卡（含搭子卡）",
  );
  await openCreateModal(linPage);
  const inUseModal = await readModal(linPage);
  const inUseRow = inUseModal?.rows.find((row) => row.id === customId);
  check(Boolean(inUseRow), "弹窗列表显示搭子模板行");
  check(inUseRow?.editDisabled === true, "使用中：编辑按钮 disabled");
  check(inUseRow?.deleteDisabled === true, "使用中：删除按钮 disabled");
  check(
    (inUseRow?.editTitle ?? "").includes("正在使用中"),
    `使用中：编辑按钮 title 提示「正在使用中」（实际「${inUseRow?.editTitle}」）`,
  );
  check(
    (inUseRow?.deleteTitle ?? "").includes("正在使用中"),
    `使用中：删除按钮 title 提示「正在使用中」（实际「${inUseRow?.deleteTitle}」）`,
  );
  await fillCustomLabel(linPage, "搭子");
  await clickModalSave(linPage);
  const duplicateError = await modalErrorText(linPage);
  check(
    duplicateError === "这个名称已经有了",
    `弹窗重名保存提示「这个名称已经有了」（实际「${duplicateError}」）`,
  );
  await fillCustomLabel(linPage, "情侣");
  await clickModalSave(linPage);
  const reservedError = await modalErrorText(linPage);
  check(
    reservedError === "这个名称是内置关系，换一个吧",
    `弹窗内置简称重名提示「这个名称是内置关系，换一个吧」（实际「${reservedError}」）`,
  );
  await clickModalCancel(linPage);
  await expectApiError(
    `/api/relationship-modes/${encodeURIComponent(customId)}`,
    { method: "PATCH", token: lin.token, body: { label: "搭子改" } },
    400,
    "这段关系正在使用中，先解除再修改",
    "使用中 PATCH",
  );
  await expectApiError(
    `/api/relationship-modes/${encodeURIComponent(customId)}`,
    { method: "DELETE", token: lin.token },
    400,
    "这段关系正在使用中，先解除再删除",
    "使用中 DELETE",
  );

  /* ── 6. 解绑 → 编辑名称/图标/颜色 → 新伙伴重新绑定 ──────────────────── */
  console.log("\n── 6. 解绑 → 编辑模板 → 新伙伴重新绑定 ──");
  await openConversation(linPage, "陈默");
  await waitPanelTitle(linPage, "搭子空间");
  const unbindPanel = desktopPanel(linPage);
  await unbindPanel.locator(".unbind-btn").click();
  await unbindPanel.locator(".confirm-box").waitFor({ state: "visible", timeout: 5000 });
  const confirmState = await readPanel(unbindPanel);
  check(
    confirmState.confirmText === customDef.unbindConfirm,
    `解绑二次确认文案 = registry unbindConfirm（实际「${confirmState.confirmText}」）`,
  );
  await unbindPanel.getByRole("button", { name: "确定解除", exact: true }).click();
  await waitPanelTitle(linPage, "关系模式", 15000);
  const afterUnbind = await readPanel(desktopPanel(linPage));
  check(
    afterUnbind.modeCards.length === RELATIONSHIP_MODES.length + 1,
    "解绑后回到未绑定面板，搭子卡仍在（模板未删）",
  );
  await waitRelationship(chen.token, customId, (item) => !item || item.active === false, "陈默关系解除");
  check(true, "解绑后陈默关系 active=false");
  await openConversation(linPage, "小鹿");
  await waitPanelTitle(linPage, "关系模式");
  const deerUnbound = await readPanel(desktopPanel(linPage));
  check(
    deerUnbound.modeCards.find((card) => card.mode === customId)?.hasEdit === true,
    "未使用模板卡有编辑按钮",
  );
  await desktopPanel(linPage).locator(".mode-card-edit").first().click();
  await modalRoot(linPage).waitFor({ state: "visible", timeout: 5000 });
  await linPage.waitForTimeout(400);
  let editModal = await readModal(linPage);
  check(
    editModal?.labelValue === "搭子",
    `编辑模式：名称输入带出「搭子」（实际「${editModal?.labelValue}」）`,
  );
  check(
    editModal?.saveText === "保存修改",
    `编辑模式：保存按钮文案「保存修改」（实际「${editModal?.saveText}」）`,
  );
  check(
    (editModal?.previewText ?? "").includes("搭子模式"),
    "编辑模式：预览卡显示「搭子模式」",
  );
  await fillCustomLabel(linPage, "饭搭");
  await chooseCustomIcon(linPage, "coffee");
  await chooseCustomColor(linPage, "teal");
  const tealOption = RELATIONSHIP_COLOR_OPTIONS.find((option) => option.id === "teal");
  const editedModal = await readModal(linPage);
  const coffeeSignature =
    editedModal.iconButtons.find((button) => button.id === "coffee")?.signature ?? "";
  check(
    Boolean(coffeeSignature) && editedModal.previewIconSignature === coffeeSignature,
    "编辑弹窗：预览卡图标 = 选中的 coffee",
  );
  const tealButton = editedModal.colorButtons.find((button) => button.id === "teal");
  check(
    tealButton?.selected === true ||
      (tealButton?.hasCheck === true &&
        editedModal.colorButtons.filter((button) => button.hasCheck).length === 1),
    `编辑弹窗：teal 颜色选中高亮（selected=${tealButton?.selected} hasCheck=${tealButton?.hasCheck}）`,
  );
  check(
    (editedModal.previewText ?? "").includes("饭搭模式"),
    "编辑弹窗：预览卡实时显示「饭搭模式」",
  );
  await clickModalSave(linPage);
  await waitModalClosed(linPage);
  const modesAfterEdit = await customModesOf(lin.token);
  const editedMode = modesAfterEdit.find((mode) => mode.id === customId);
  check(
    editedMode?.label === "饭搭" &&
      editedMode?.icon === "coffee" &&
      String(editedMode.color).toUpperCase() === tealOption.color.toUpperCase(),
    `编辑保存：模板 label=饭搭 / icon=coffee / color=${tealOption.color}（实际 ${editedMode?.label}/${editedMode?.icon}/${editedMode?.color}）`,
  );
  const editedDef = relationshipDefinitionFor(customId, modesAfterEdit);
  const editedCard = (await readPanel(desktopPanel(linPage))).modeCards.find(
    (card) => card.mode === customId,
  );
  check(
    editedCard?.label === "饭搭模式" &&
      nearColor(editedCard?.accentVar, tealOption.color) &&
      editedCard?.iconSignature === coffeeSignature,
    `面板自建卡更新为「饭搭模式」/ ${tealOption.color} / coffee`,
  );
  // 用编辑后的模板重新生成邀请码，让小鹿绑定。
  await desktopPanel(linPage).locator(`[data-testid="mode-card-${customId}"]`).click();
  await linPage.waitForTimeout(300);
  const editedInviteButton = desktopPanel(linPage).getByRole("button", {
    name: "生成饭搭邀请码",
    exact: true,
  });
  check(
    (await editedInviteButton.count()) === 1 && (await editedInviteButton.isEnabled()),
    "有「生成饭搭邀请码」按钮且可用",
  );
  await editedInviteButton.click();
  await desktopPanel(linPage)
    .locator('[data-testid="invite-code"]')
    .waitFor({ state: "visible", timeout: 8000 });
  const editedCode = (
    (await desktopPanel(linPage).locator('[data-testid="invite-code"]').innerText()) ?? ""
  ).trim();
  check(/^[A-Z0-9]{6}$/i.test(editedCode), `编辑后新邀请码是 6 位（${editedCode}）`);

  const deerPageInfo = await newLoggedInPage(deer.token, "desktop-deer");
  const deerPage = deerPageInfo.page;
  await addFriendAndOpen(deerPage, lin.user.phone, "林一");
  await waitPanelTitle(deerPage, "关系模式");
  await desktopPanel(deerPage).locator(".code-input").fill(editedCode);
  await desktopPanel(deerPage).getByRole("button", { name: "绑定", exact: true }).click();
  await waitPanelTitle(deerPage, "饭搭空间", 15000);
  const deerRel = await waitRelationship(deer.token, customId, (item) => item?.active, "小鹿自建关系 active");
  const linRel2 = await waitRelationship(
    lin.token,
    customId,
    (item) => item?.active && item.partner?.id === deer.id,
    "林一和小鹿绑定",
  );
  check(deerRel.partner?.id === lin.user.id, "小鹿的关系对象是林一");
  check(linRel2.partner?.id === deer.id, "林一的关系对象是小鹿（编辑后重新绑定生效）");
  for (const [relation, who] of [
    [linRel2, "林一"],
    [deerRel, "小鹿"],
  ]) {
    check(
      relation.custom?.label === "饭搭" &&
        relation.custom?.icon === "coffee" &&
        String(relation.custom?.color).toUpperCase() === tealOption.color.toUpperCase(),
      `${who}的关系快照 = 饭搭 / coffee / ${tealOption.color}`,
    );
    check(relation.readReceipts === false, `${who}：已读回执默认关闭`);
    check(relation.days >= 1, `${who}：相伴天数 ≥ 1（${relation.days}）`);
  }
  await waitPanelTitle(linPage, "饭搭空间", 15000);
  const linPanel2 = await readPanel(desktopPanel(linPage));
  expectBoundPanel(linPanel2, editedDef, linRel2, "林一×饭搭（编辑后重绑）");
  const linChat2 = await readChat(linPage);
  expectChatHeader(linChat2, editedDef, linRel2, "林一×饭搭（编辑后重绑）", coffeeSignature);
  const linChips2 = await readSidebarChips(linPage);
  expectSidebarChip(linChips2, editedDef, "小鹿", "林一×饭搭（编辑后重绑）", coffeeSignature);
  const deerPanelState = await readPanel(desktopPanel(deerPage));
  expectBoundPanel(deerPanelState, editedDef, deerRel, "小鹿×饭搭");
  const deerChat = await readChat(deerPage);
  expectChatHeader(deerChat, editedDef, deerRel, "小鹿×饭搭", coffeeSignature);
  const deerChips = await readSidebarChips(deerPage);
  expectSidebarChip(deerChips, editedDef, "林一", "小鹿×饭搭", coffeeSignature);
  const linBootRebind = await bootstrap(lin.token);
  const rebindConversation = findDirect(linBootRebind, deer.id);
  check(
    rebindConversation?.lastMessage?.content === "小鹿 和 林一 已绑定饭搭关系",
    `重绑系统消息是「小鹿 和 林一 已绑定饭搭关系」（实际「${rebindConversation?.lastMessage?.content ?? "无"}」）`,
  );

  /* ── 7. 解绑新伙伴 → 删除模板 ────────────────────────────────────────── */
  console.log("\n── 7. 解绑 → 冷却校验 → 删除模板 ──");
  const unbindResult = await api("/api/relationships/unbind", {
    method: "POST",
    token: lin.token,
    body: { mode: customId },
  });
  check(
    unbindResult.relationship?.active === false,
    "API 解绑饭搭关系成功（active=false）",
  );
  await waitPanelTitle(linPage, "关系模式", 15000);
  check(true, "解绑后林一回到未绑定面板");
  // 旧伙伴（陈默）同模式重绑触发 7 天冷却（契约 §2.5 #6）。
  const cooldownInvite = await api("/api/relationships/invite", {
    method: "POST",
    token: lin.token,
    body: { mode: customId },
  });
  const cooldown = await apiRaw("/api/relationships/bind", {
    method: "POST",
    token: chen.token,
    body: { code: cooldownInvite.code },
  });
  check(
    cooldown.status === 400 &&
      cooldown.data?.error === "解除绑定后 7 天内不能和同一人重新绑定",
    `旧伙伴同模式重绑触发 7 天冷却（${cooldown.status}「${cooldown.data?.error ?? ""}」）`,
  );
  // 删除前生成一个未使用邀请码，验证删除后作废。
  const doomedInvite = await api("/api/relationships/invite", {
    method: "POST",
    token: lin.token,
    body: { mode: customId },
  });
  check(Boolean(doomedInvite.code), "删除前生成一个未使用邀请码（用于验证作废）");
  await openCreateModal(linPage);
  const deleteModal = await readModal(linPage);
  const editableRow = deleteModal?.rows.find((row) => row.id === customId);
  check(
    editableRow?.editDisabled === false && editableRow?.deleteDisabled === false,
    "解绑后模板编辑 / 删除按钮恢复可用",
  );
  await linPage.locator(`[data-testid="custom-mode-delete-${customId}"]`).first().click();
  await waitModalClosed(linPage);
  const modesAfterDelete = await customModesOf(lin.token);
  check(
    modesAfterDelete.length === 0,
    `删除后 GET /api/relationship-modes = []（实际 ${modesAfterDelete.length}）`,
  );
  const bootAfterDelete = await bootstrap(lin.token);
  check(bootAfterDelete.customModes.length === 0, "删除后 bootstrap.customModes = []");
  await waitCustomModeGone(linPage, customId);
  const panelAfterDelete = await readPanel(desktopPanel(linPage));
  check(
    panelAfterDelete.modeCards.length === RELATIONSHIP_MODES.length,
    `删除后面板模式卡回到 ${RELATIONSHIP_MODES.length} 张`,
  );
  check(
    (await linPage.locator(`[data-testid="mode-card-${customId}"]`).count()) === 0,
    "删除后 mode-card-<id> 消失",
  );
  await openCreateModal(linPage);
  const afterDeleteModal = await readModal(linPage);
  check(
    afterDeleteModal?.rows.length === 0,
    `删除后弹窗自建关系列表为空（实际 ${afterDeleteModal?.rows.length}）`,
  );
  await clickModalCancel(linPage);
  const doomedResult = await apiRaw("/api/relationships/bind", {
    method: "POST",
    token: limitAccount.token,
    body: { code: doomedInvite.code },
  });
  check(
    doomedResult.status === 400 &&
      ["邀请码无效或已过期", "这个关系模式已经被删除了"].includes(
        doomedResult.data?.error,
      ),
    `删除模板后未使用邀请码作废（${doomedResult.status}「${doomedResult.data?.error ?? ""}」）`,
  );

  /* ── 8. 服务端校验（直接调 API，按 §2.3 文案） ───────────────────────── */
  console.log("\n── 8. 服务端校验（直接调 API） ──");
  const firstLimitMode = await api("/api/relationship-modes", {
    method: "POST",
    token: limitAccount.token,
    body: { label: "Dice", icon: "dice", color: "#3e63dd" },
  });
  check(
    Boolean(firstLimitMode.mode?.id) && isCustomRelationshipMode(firstLimitMode.mode.id),
    `创建自建关系成功，id 形如 c_…（${firstLimitMode.mode?.id}）`,
  );
  check(
    firstLimitMode.mode?.color === "#3E63DD",
    `小写颜色自动规范成大写（实际 ${firstLimitMode.mode?.color}）`,
  );
  await expectApiError(
    "/api/relationship-modes",
    { method: "POST", token: limitAccount.token, body: { label: "dice", icon: "star", color: "#3E63DD" } },
    400,
    "这个名称已经有了",
    "同用户重名（忽略大小写）",
  );
  await expectApiError(
    "/api/relationship-modes",
    { method: "POST", token: limitAccount.token, body: { label: "情侣", icon: "star", color: "#3E63DD" } },
    400,
    "这个名称是内置关系，换一个吧",
    "内置简称重名",
  );
  await expectApiError(
    "/api/relationship-modes",
    { method: "POST", token: limitAccount.token, body: { label: "一二三四五六七", icon: "star", color: "#3E63DD" } },
    400,
    "关系名称要 1-6 个字",
    "7 个字",
  );
  await expectApiError(
    "/api/relationship-modes",
    { method: "POST", token: limitAccount.token, body: { label: "   ", icon: "star", color: "#3E63DD" } },
    400,
    "关系名称要 1-6 个字",
    "空名",
  );
  await expectApiError(
    "/api/relationship-modes",
    { method: "POST", token: limitAccount.token, body: { label: "测一", icon: "notAnIcon", color: "#3E63DD" } },
    400,
    "没有这个图标",
    "非法图标",
  );
  await expectApiError(
    "/api/relationship-modes",
    { method: "POST", token: limitAccount.token, body: { label: "测二", icon: "star", color: "#123456" } },
    400,
    "没有这个颜色",
    "非法颜色",
  );
  const restLabels = ["Star", "Moon", "Sun", "Leaf", "Book"];
  for (const [index, label] of restLabels.entries()) {
    const createdRest = await api("/api/relationship-modes", {
      method: "POST",
      token: limitAccount.token,
      body: {
        label,
        icon: RELATIONSHIP_ICON_OPTIONS[index + 4].id,
        color: RELATIONSHIP_COLOR_OPTIONS[index + 1].color,
      },
    });
    check(
      Boolean(createdRest.mode?.id),
      `创建第 ${index + 2} 个模板「${label}」（${createdRest.mode?.icon}/${createdRest.mode?.color}）`,
    );
  }
  const limitModes = await customModesOf(limitAccount.token);
  check(
    limitModes.length === CUSTOM_RELATIONSHIP_LIMIT,
    `限额账号已有 ${CUSTOM_RELATIONSHIP_LIMIT} 个模板（实际 ${limitModes.length}）`,
  );
  await expectApiError(
    "/api/relationship-modes",
    { method: "POST", token: limitAccount.token, body: { label: "Fire", icon: "fire", color: "#E2582F" } },
    400,
    "最多只能创建 6 种自定义关系",
    "第 7 个上限",
  );
  await expectApiError(
    "/api/relationship-modes/c_0123456789abcdef",
    { method: "PATCH", token: lin.token, body: { label: "测试" } },
    404,
    "没有找到这个关系模式",
    "模板不存在",
  );
  await expectApiError(
    "/api/relationships/invite",
    { method: "POST", token: lin.token, body: { mode: "c_0123456789abcdef" } },
    400,
    "未知的关系模式",
    "自建模式 id 不存在（邀请）",
  );

  /* ── 9. 零 pageerror / console error ─────────────────────────────────── */
  console.log("\n── 9. 零报错 ──");
  check(
    errors.length === 0,
    `全程 0 pageerror / 0 console error（忽略 favicon，实际 ${errors.length} 条）` +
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
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告 ${warnings.length} 条：\n${warnings.join("\n")}`);
  }
  if (errors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n${errors.join("\n")}`);
  }
  if (failure) process.exitCode = 1;
}
