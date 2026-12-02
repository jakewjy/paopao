/**
 * 关系承接（Relationship Handover）· 独立端到端验收
 *
 * 契约：dsh-scratchpad/relationship-handover-contract.md
 *   覆盖 §7.2 的 8 组场景（分手承接 / 同账号新设备恢复 / 结婚承接 / 换新账号承接 /
 *   删除档案 / 原因卡与错误文案 / 390×844 深色响应式 / 零 pageerror·console.error）。
 *   唯一文案 / 规则来源：shared/relationshipHandover.ts（本脚本直接 import，不写死第二份中文）；
 *   模式名 / 解除确认文案来自 shared/relationships.ts registry。
 *
 * 本脚本自带独立服务生命周期（默认）：
 *   - 每次运行先构建到 .cache/handover-verifier（BUILD_OUT，绝不写 dist/）；
 *   - 若 18945 端口有上一轮残留服务，先结束它；再用「全新 DB」spawn 独立服务，结束后关闭；
 *   - 全新库 .data/handover-verifier.db / 静态目录 .cache/handover-verifier /
 *     服务日志 .cache/handover-verifier-logs/。
 *   - 接已有服务（不构建、不改库）：HANDOVER_EXTERNAL_SERVER=1 BASE_URL=... \
 *       node scripts/test-relationship-handover.mjs
 *
 * Usage：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-relationship-handover.mjs
 *
 * 说明：仓库里还有其它 session 并行改「情侣证书 / 恋爱空间」等共享热文件；
 * 本脚本只断言承接功能相关行为，构建一律输出到独立目录。若出现明显无关的页面报错，
 * 冻结允许清单里的报错会标为「范围外」写进报告，不阻塞本功能验收。
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import {
  ARCHIVE_TTL_DAYS,
  DEFAULT_HANDOVER_REASON,
  HANDOVER_COPY,
  HANDOVER_REASONS,
  archiveDaysLeft,
  handoverDays,
  handoverReasonSpec,
  handoverSystemMessage,
  handoverSystemMessageDone,
} from "../shared/relationshipHandover.ts";
import { RELATIONSHIP_MODE_MAP } from "../shared/relationships.ts";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.HANDOVER_PORT ?? 18945);
const externalServer = process.env.HANDOVER_EXTERNAL_SERVER === "1";
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const demoCode = "123456";
const shotsDir = path.resolve("shots/relationship-handover");
const staticDir = path.resolve(process.env.HANDOVER_STATIC_DIR ?? ".cache/handover-verifier");
const dbPath = path.resolve(process.env.HANDOVER_DB_PATH ?? ".data/handover-verifier.db");
const logDir = path.resolve(".cache/handover-verifier-logs");
const buildLogPath = path.join(logDir, "build.log");
const serverLogPath = path.join(logDir, "e2e-handover-server.log");
const summaryPath = path.join(logDir, "e2e-summary.json");
const noBuild = process.env.HANDOVER_NO_BUILD === "1";
const DAY_MS = 24 * 60 * 60 * 1000;

if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve(".playwright-browsers");
}

const COUPLE = RELATIONSHIP_MODE_MAP.couple;
const FAMILY = RELATIONSHIP_MODE_MAP.family;

/** 冻结 testid / data 属性（契约 §5.5）。 */
const SEL = {
  panel: '[data-testid="relationship-panel"]',
  handoverCard: '[data-testid="relationship-handover-card"]',
  reasonCard: '[data-testid^="handover-reason-"][data-reason]',
  reasonConfirm: '[data-testid="handover-reason-confirm"]',
  archiveCard: '[data-testid="relationship-archive-card"]',
  archiveReason: '[data-testid="archive-reason"]',
  archiveDays: '[data-testid="archive-days"]',
  archiveRange: '[data-testid="archive-range"]',
  archiveCountdown: '[data-testid="archive-countdown"]',
  archiveRestore: '[data-testid="archive-restore-btn"]',
  archiveDelete: '[data-testid="archive-delete-btn"]',
  archiveDeleteConfirm: '[data-testid="archive-delete-confirm"]',
  archiveDeleteCancel: '[data-testid="archive-delete-cancel"]',
  handoverCode: '[data-testid="handover-code"]',
  handoverCopy: '[data-testid="handover-copy"]',
  marriageBtn: '[data-testid="handover-marriage-btn"]',
  handoverInput: '[data-testid="handover-input"]',
  handoverAccept: '[data-testid="handover-accept-btn"]',
  handoverBadge: '[data-testid="handover-badge"]',
};

const STORAGE_DARK = { "paopao-appearance": "dark" };
const STORAGE_LIGHT = { "paopao-appearance": "light" };
const DESKTOP_VIEWPORT = { width: 1440, height: 960 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const state = {};
const sections = [];
const checks = [];
const failures = [];
const warnings = [];
const shots = [];
const pageIssues = [];

let currentSection = null;

function fmt(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (value === undefined) return "undefined";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** 基础断言：失败时打印「期望 vs 实际」，并计入分节统计。 */
function check(name, pass, expected, actual) {
  const entry = {
    section: currentSection?.title ?? "初始化",
    name,
    expected,
    actual,
    pass: Boolean(pass),
  };
  checks.push(entry);
  if (entry.pass) {
    console.log(`   ✔ ${name}`);
  } else {
    failures.push(entry);
    console.log(`   ✘ ${name}`);
    console.log(`      期望：${fmt(expected)}`);
    console.log(`      实际：${fmt(actual)}`);
  }
  return entry.pass;
}

const eq = (name, expected, actual) =>
  check(name, String(expected) === String(actual), expected, actual);
const ok = (name, condition) => check(name, condition, true, Boolean(condition));
const contains = (name, haystack, needle) => {
  const text = String(haystack ?? "");
  return check(name, text.includes(needle), `包含 ${fmt(needle)}`, text.slice(0, 400));
};
const matches = (name, actual, pattern) =>
  check(name, pattern.test(String(actual ?? "")), `匹配 ${pattern}`, actual);
const gte = (name, actual, minimum) =>
  check(name, Number(actual) >= minimum, `>= ${minimum}`, actual);
const near = (name, expected, actual, tolerance = 1) =>
  check(
    name,
    Math.abs(Number(actual) - Number(expected)) <= tolerance,
    `${expected} ± ${tolerance}`,
    actual,
  );

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

/** 硬前置：不满足时中断当前分节（由 runSection 记录为分节中断）。 */
function must(condition, message) {
  if (!condition) throw new Error(`前置条件不满足：${message}`);
}

async function waitUntil(fn, label, timeout = 10000, interval = 150) {
  const startedAt = Date.now();
  let lastError = null;
  let lastValue = null;
  while (Date.now() - startedAt < timeout) {
    try {
      const value = await fn();
      if (value) return value;
      lastValue = value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(
    `超时等待：${label}` +
      (lastError ? `（最后错误：${lastError.message}）` : `（最后值：${fmt(lastValue)}）`),
  );
}

async function runSection(title, fn) {
  const info = { title, status: "running", checks: 0, failures: 0, error: null };
  currentSection = info;
  sections.push(info);
  const checksBefore = checks.length;
  console.log(`\n── ${title} ──`);
  try {
    await fn();
    info.status = "done";
  } catch (error) {
    info.status = "error";
    info.error = error?.message ?? String(error);
    console.log(`   ✘ 分节中断：${info.error}`);
    failures.push({
      section: title,
      name: "（分节中断）",
      expected: "分节完整执行",
      actual: info.error,
    });
  } finally {
    const sectionChecks = checks.slice(checksBefore);
    info.checks = sectionChecks.length;
    info.failures = sectionChecks.filter((item) => !item.pass).length;
    currentSection = null;
    const passed = info.status === "done" && info.failures === 0;
    console.log(
      `   〔${title}〕${passed ? "✔ 通过" : "✘ 有失败"}（断言 ${info.checks}，失败 ${info.failures}` +
        `${info.error ? "，含中断" : ""}）`,
    );
    return info;
  }
}

/* ══════════════════════════ 颜色工具（对比度） ══════════════════════════
 * 解析 computed color / gradient，算「文字 vs 卡片实际背景」的最差对比度；
 * 与 scripts/test-custom-relationships.mjs 里同一套口径（深色卡片背景可能含半透明光晕）。
 */

function parseCssColorEntry(value) {
  const text = String(value ?? "").trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const raw =
      hex[1].length === 3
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

const parseCssColor = (value) => parseCssColorEntry(value)?.rgb ?? null;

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

function parseLayerColors(layer) {
  const found =
    String(layer ?? "").match(/(?:rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-fA-F]{3,8})/g) ?? [];
  return found.map(parseCssColorEntry).filter(Boolean);
}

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
    const fallbackColor = fallback ? parseCssColor(fallback) : null;
    if (!fallbackColor) return [];
    return [fallbackColor, ...overlays.map((entry) => entry.rgb)];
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

/** 量某个元素文字的对比度（拿不到背景时返回 null，由调用方降级为 warn）。 */
async function measureContrast(parent, selector) {
  const locator = parent.locator(selector).first();
  const data = await locator.evaluate((element) => {
    const result = { color: "", image: "none", solid: "rgba(0, 0, 0, 0)" };
    let node = element;
    const style = getComputedStyle(element);
    result.color = style.color;
    while (node && node !== document.documentElement) {
      const current = getComputedStyle(node);
      if (current.backgroundImage && current.backgroundImage !== "none") {
        result.image = current.backgroundImage;
        break;
      }
      const match = current.backgroundColor.match(/rgba?\(([^)]+)\)/);
      if (match) {
        const parts = match[1].split(/[,/\s]+/).filter(Boolean).map(Number);
        const alpha = parts.length > 3 ? parts[3] : 1;
        if (alpha > 0.05) {
          result.solid = current.backgroundColor;
          break;
        }
      }
      node = node.parentElement;
    }
    return result;
  });
  const foreground = parseCssColor(data.color);
  if (!foreground) return null;
  const candidates = [
    ...backgroundCandidates(data.image, data.solid),
    ...(data.image === "none" ? [parseCssColor(data.solid)].filter(Boolean) : []),
  ];
  if (candidates.length === 0) return null;
  return Math.min(...candidates.map((color) => contrastRatio(foreground, color)));
}

/* ══════════════════════════ 服务生命周期 ══════════════════════════ */

async function isServerUp(origin = base) {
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
  if (initialPids.length === 0 && !(await isServerUp())) return true;
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp())) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 已有服务（上一轮残留 pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // 已经退出。
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp()) && listPids().length === 0) return true;
    await sleep(200);
  }
  const remainingPids = listPids();
  for (const pid of remainingPids) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // 已经退出。
    }
  }
  for (let tick = 0; tick < 30; tick += 1) {
    if (!(await isServerUp()) && listPids().length === 0) return true;
    await sleep(200);
  }
  return false;
}

async function buildClient() {
  console.log(
    `  构建客户端 → ${path.relative(process.cwd(), staticDir)}（BUILD_OUT，不写 dist/）…`,
  );
  try {
    const output = execFileSync(process.execPath, ["scripts/build.mjs"], {
      cwd: process.cwd(),
      env: { ...process.env, BUILD_OUT: staticDir },
      encoding: "utf8",
      timeout: 180000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    await writeFile(buildLogPath, output ?? "").catch(() => undefined);
  } catch (error) {
    const text = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    await writeFile(buildLogPath, text).catch(() => undefined);
    throw new Error(
      `客户端构建失败（若源码正被并行 session 改到一半，稍后重试）：\n${text.slice(-3000)}`,
    );
  }
}

async function startOwnServer() {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动验证服务`);
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(
      `构建产物不存在：${path.join(staticDir, "index.html")}；` +
        `请先执行 BUILD_OUT=${path.relative(process.cwd(), staticDir)} node scripts/build.mjs`,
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
      throw new Error(`验证服务提前退出（code=${child.exitCode}）：\n${log.text.slice(-3000)}`);
    }
    if (await isServerUp()) {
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

async function expectApiError(label, pathname, options, expectedStatus, expectedText) {
  const result = await apiRaw(pathname, options);
  eq(
    `${label}：${options.method ?? "GET"} ${pathname} → ${expectedStatus}「${expectedText}」`,
    `${expectedStatus}｜${expectedText}`,
    `${result.status}｜${result.data?.error ?? ""}`,
  );
  return result;
}

async function login(phone, code = demoCode) {
  const data = await api("/api/auth/login", { method: "POST", body: { phone, code } });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return { token: data.token, user: data.user };
}

let phoneSeq = 0;
/** 注册全新账号（每个用例用新账号，避免测试互相污染）。 */
async function createAccount(name) {
  phoneSeq += 1;
  const phone = `199${String(Date.now()).slice(-6)}${String(phoneSeq).padStart(2, "0")}`;
  const data = await api("/api/auth/register", {
    method: "POST",
    body: { phone, name, password: `verify-pass-${phoneSeq}` },
  });
  return { token: data.token, id: data.user.id, name: data.user.name, phone };
}

const bootstrapOf = (token) => api("/api/bootstrap", { token });
const relationshipsOf = async (token) =>
  (await api("/api/relationships", { token })).relationships ?? [];
const archivesOf = async (token) =>
  (await api("/api/relationships/archives", { token })).archives ?? [];

function relationshipOf(list, mode) {
  return list.find((item) => item.mode === mode);
}

async function waitRelationship(token, mode, predicate, label, timeout = 15000) {
  let current = null;
  await waitUntil(
    async () => {
      current = relationshipOf(await relationshipsOf(token), mode);
      return predicate(current);
    },
    `关系状态：${label}（最后状态 ${fmt(current)}）`,
    timeout,
  );
  return current;
}

/** 建一对情侣（API：A 邀请 → B 接受）。返回 B 视角的关系。 */
async function bindCouple(a, b, label) {
  const invite = await api("/api/relationships/invite", {
    method: "POST",
    token: a.token,
    body: { mode: "couple" },
  });
  const result = await api("/api/relationships/bind", {
    method: "POST",
    token: b.token,
    body: { code: invite.code },
  });
  eq(`${label}：邀请码绑定情侣成功`, "couple", result.relationship?.mode);
  ok(`${label}：情侣关系 active`, result.relationship?.active === true);
  const aRelationship = await waitRelationship(
    a.token,
    "couple",
    (item) => item?.active && item.partner?.id === b.id,
    `${label}：A 侧情侣关系`,
  );
  return { invite, bind: result.relationship, aRelationship };
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

let browser = null;
const contexts = [];

function trackPage(page, label) {
  page.on("pageerror", (error) => {
    pageIssues.push({ label, kind: "pageerror", text: `${error.message}`, url: "" });
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const location = message.location?.() ?? {};
    pageIssues.push({
      label,
      kind: "console",
      text: message.text(),
      url: location.url ?? "",
    });
  });
}

async function newLoggedInPage(token, label, { viewport, mobile, storage } = {}) {
  const context = await browser.newContext({
    viewport: viewport ?? DESKTOP_VIEWPORT,
    deviceScaleFactor: 2,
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
  contexts.push({ context, label });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);
  // 范围外浮层：并行 session 的 AI 宠物会在页面上漫游并拦截点击（data-roaming="true"）。
  // 本验收聚焦关系承接，把宠物浮层隐藏掉，避免随机遮挡关系面板 / 会话列表导致点击超时。
  await page
    .addStyleTag({ content: ".ai-pet { display: none !important; }" })
    .catch(() => undefined);
  await dismissOnboarding(page);
  return { context, page };
}

/**
 * 新注册账号首屏（OnboardingInvite 全屏层）会盖住主界面：点「先进入正常模式」结束。
 * 老账号 / 已看过的账号不会出现；出现时等它消失再继续操作，否则点击会被遮罩拦截。
 */
async function dismissOnboarding(page) {
  const overlay = page.locator(".onboarding").first();
  const appeared = await overlay
    .waitFor({ state: "visible", timeout: 1500 })
    .then(() => true)
    .catch(() => false);
  if (!appeared) return false;
  const normalMode = page.getByRole("button", { name: "先进入正常模式" }).first();
  if ((await normalMode.count()) > 0 && (await normalMode.isVisible().catch(() => false))) {
    await normalMode.click().catch(() => undefined);
  } else {
    const close = page.locator(".onboarding .onboarding-top-link.is-quiet").first();
    if ((await close.count()) > 0 && (await close.isVisible().catch(() => false))) {
      await close.click().catch(() => undefined);
    } else {
      await page.keyboard.press("Escape").catch(() => undefined);
    }
  }
  await overlay.waitFor({ state: "hidden", timeout: 10000 }).catch(() => undefined);
  await page.waitForTimeout(700);
  console.log(`  · 已关闭新账号首屏 onboarding（${page.url()}）`);
  return true;
}

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 25000 });
  await page.waitForSelector(".conversation", { timeout: 25000 });
  await page.waitForTimeout(900);
}

async function reloadPage(page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(page);
}

async function screenshot(page, name) {
  const target = path.join(shotsDir, name);
  await page.screenshot({ path: target });
  shots.push(target);
  console.log(`  📸 ${path.relative(process.cwd(), target)}`);
  return target;
}

async function screenshotLocator(locator, name) {
  const target = path.join(shotsDir, name);
  await locator.screenshot({ path: target });
  shots.push(target);
  console.log(`  📸 ${path.relative(process.cwd(), target)}`);
  return target;
}

async function waitVisible(locator, label, timeout = 12000) {
  try {
    await locator.waitFor({ state: "visible", timeout });
  } catch {
    throw new Error(`未出现：${label}`);
  }
}

async function waitCount(locator, expected, label, timeout = 12000) {
  await waitUntil(
    async () => (await locator.count()) === expected,
    `${label}（期望 ${expected} 个）`,
    timeout,
  );
}

function conversationRow(page, name) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
}

async function openConversation(page, name) {
  const row = conversationRow(page, name);
  try {
    await row.click({ timeout: 8000 });
  } catch {
    // 极端情况下仍有其它范围外浮层遮挡：直接派发 click（React onClick 同样会响应）。
    warn(`会话行「${name}」普通点击被遮挡，改用 dispatchEvent(click) 兜底`);
    await row.dispatchEvent("click");
  }
  await page.waitForFunction(
    (target) => document.querySelector(".chat-name")?.textContent?.includes(target) ?? false,
    name,
    { timeout: 12000 },
  );
  await page.waitForTimeout(700);
}

/** 添加好友并打开和 TA 的会话（演示版「查找 → 开始聊天」直接建会话）。 */
async function addFriendAndOpen(page, phone, name) {
  await page.locator('button[aria-label="添加好友"]').first().click();
  const input = page.locator('input[inputmode="tel"]');
  await input.waitFor({ state: "visible", timeout: 8000 });
  await input.fill(phone);
  await page.getByRole("button", { name: "查找", exact: true }).click();
  const start = page.getByRole("button", { name: /开始聊天/ }).first();
  await start.waitFor({ state: "visible", timeout: 12000 });
  await start.click();
  await page.waitForFunction(
    (target) => document.querySelector(".chat-name")?.textContent?.includes(target) ?? false,
    name,
    { timeout: 12000 },
  );
  await page.waitForTimeout(800);
}

const desktopPanel = (page) => page.locator(SEL.panel).first();
const drawerPanel = (page) => page.locator(`.drawer ${SEL.panel}`).first();

async function panelText(panel) {
  return normalize(await panel.innerText().catch(() => ""));
}

async function waitPanelMode(page, mode, timeout = 15000) {
  await waitUntil(
    async () =>
      (await page
        .locator(SEL.panel)
        .first()
        .getAttribute("data-mode")
        .catch(() => null)) === mode,
    `面板 data-mode=${mode}`,
    timeout,
  );
}

async function waitPanelText(panel, text, label, timeout = 12000) {
  await waitUntil(async () => (await panelText(panel)).includes(text), `面板出现「${label}」`, timeout);
}

async function waitToastIncludes(page, expected, timeout = 8000) {
  let lastSeen = "";
  try {
    await waitUntil(
      async () => {
        lastSeen = normalize(await page.locator(".toast").first().innerText().catch(() => ""));
        return lastSeen.includes(expected);
      },
      `toast 包含「${expected}」`,
      timeout,
    );
  } catch {
    throw new Error(`toast 未出现「${expected}」（最后看到「${lastSeen}」）`);
  }
  return lastSeen;
}

/** 打开手机抽屉里的关系面板：「⋯」菜单 →「我们的空间 / 家人空间 / 关系空间」。 */
async function openMobileRelationshipDrawer(page) {
  await page.locator('.chat-actions button[aria-label="更多"]').first().click();
  await page.waitForTimeout(400);
  const item = page
    .getByRole("button", { name: /我们的空间|家人空间|兄弟空间|闺蜜空间|关系空间/ })
    .first();
  await item.waitFor({ state: "visible", timeout: 8000 });
  await item.click();
  await page.locator(".drawer").waitFor({ state: "visible", timeout: 8000 });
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

/* ══════════════════════════ 页面读取器 ══════════════════════════ */

async function readChat(page) {
  return page.evaluate(() => {
    const chat = document.querySelector('[data-testid="chat"]');
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const nameClone = chat?.querySelector(".chat-name")?.cloneNode(true);
    nameClone
      ?.querySelectorAll(".couple-chip, .group-chip, .pin-chip, .mute-chip")
      .forEach((element) => element.remove());
    const chip = chat?.querySelector(".chat-name .couple-chip");
    return {
      className: chat?.className ?? "",
      mode: chat?.getAttribute("data-mode") ?? null,
      name: (nameClone?.textContent ?? "").trim(),
      chip: chip
        ? { mode: chip.getAttribute("data-mode"), text: text(chip), title: chip.getAttribute("title") }
        : null,
      sub: text(chat?.querySelector(".chat-sub")),
      hasReadBanner: Boolean(chat?.querySelector(".read-banner")),
      messages: [...(chat?.querySelectorAll(".message-row .message-text") ?? [])].map(text),
    };
  });
}

async function readSystemMessages(page) {
  return page.$$eval(".system-message", (nodes) =>
    nodes.map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim()),
  );
}

async function readSidebarChips(page) {
  return page.$$eval(".conversation", (rows) => {
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    return rows.map((row) => {
      const nameClone = row.querySelector(".conversation-name")?.cloneNode(true);
      nameClone
        ?.querySelectorAll(".couple-chip, .group-chip, .pin-chip, .mute-chip, .priority-chip")
        .forEach((element) => element.remove());
      const chip = row.querySelector(".couple-chip");
      return {
        name: (nameClone?.textContent ?? "").trim(),
        chip: chip ? { mode: chip.getAttribute("data-mode"), title: chip.getAttribute("title") } : null,
      };
    });
  });
}

/** 读档案卡（契约 §5.5 冻结 testid）；找不到时抛错中断分节。 */
async function archiveCardState(panel) {
  const card = panel.locator(SEL.archiveCard).first();
  await waitVisible(card, "关系档案卡 relationship-archive-card");
  return card.evaluate((root) => {
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    return {
      dataReason: root.getAttribute("data-reason"),
      reason: text(root.querySelector('[data-testid="archive-reason"]')),
      days: text(root.querySelector('[data-testid="archive-days"]')),
      range: text(root.querySelector('[data-testid="archive-range"]')),
      countdown: text(root.querySelector('[data-testid="archive-countdown"]')),
      restore: text(root.querySelector('[data-testid="archive-restore-btn"]')),
      text: text(root),
    };
  });
}

async function waitArchiveCard(panel, timeout = 15000) {
  const card = panel.locator(SEL.archiveCard).first();
  await waitVisible(card, "关系档案卡 relationship-archive-card", timeout);
  return card;
}

/** 点击解除按钮并等 4 张原因卡出现（情侣模式路径）。 */
async function openReasonCards(page, panel) {
  await panel.locator(".unbind-btn").first().click();
  await waitCount(panel.locator(SEL.reasonCard), HANDOVER_REASONS.length, "4 张解除原因卡");
}

/** 输入承接码：优先承接卡输入行，没有则走未绑定视图的现有邀请码输入（契约 §5.4-1 / §4.5）。 */
async function acceptHandoverCodeViaUI(panel, code) {
  const handoverInput = panel.locator(SEL.handoverInput).first();
  if ((await handoverInput.count()) > 0 && (await handoverInput.isVisible().catch(() => false))) {
    await handoverInput.fill(code);
    await panel.locator(SEL.handoverAccept).first().click();
    console.log("    · 承接码输入路径：handover-input（承接卡输入行）");
    return "handover-input";
  }
  const codeInput = panel.locator(".code-input").first();
  await waitVisible(codeInput, "未绑定面板的邀请码输入框 .code-input");
  await codeInput.fill(code);
  await panel.getByRole("button", { name: "绑定", exact: true }).first().click();
  console.log("    · 承接码输入路径：.code-input（现有绑定入口，无档案无关系时承接卡返回 null）");
  return "code-input";
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;

try {
  await mkdir(shotsDir, { recursive: true });
  await mkdir(logDir, { recursive: true });
  console.log("══ 关系承接 E2E · 独立验证 ══");
  console.log(`  契约：dsh-scratchpad/relationship-handover-contract.md §7.2`);
  console.log(`  BASE=${base}  DB=${dbPath}  STATIC=${staticDir}`);

  if (!externalServer) {
    if (noBuild) {
      must(
        existsSync(path.join(staticDir, "index.html")),
        `HANDOVER_NO_BUILD=1 但构建产物不存在：${staticDir}/index.html`,
      );
      console.log("  跳过构建（HANDOVER_NO_BUILD=1，使用现有产物）");
    } else {
      await buildClient();
    }
    server = await startOwnServer();
  } else {
    must(await isServerUp(), `外部服务 ${base} 未就绪`);
    console.log(`  使用外部服务 ${base}（HANDOVER_EXTERNAL_SERVER=1，不构建 / 不重置 DB）`);
  }

  browser = await chromium.launch({ headless: true });

  /* ── 0. 环境与 seed ─────────────────────────────────────────────── */
  await runSection("0. 环境与 seed（API）", async () => {
    const lin = await login("13800000001");
    const su = await login("13800000002");
    const chen = await login("13800000003");
    state.lin = lin;
    state.su = su;
    state.chen = chen;
    eq("林一（13800000001）验证码登录成功", "林一", lin.user.name);
    eq("苏晚（13800000002）验证码登录成功", "苏晚", su.user.name);
    eq("陈默（13800000003）验证码登录成功", "陈默", chen.user.name);

    const linBoot = await bootstrapOf(lin.token);
    state.linBoot = linBoot;
    eq("seed：林一只有 1 段关系", 1, linBoot.relationships.length);
    const seedCouple = relationshipOf(linBoot.relationships, "couple");
    must(seedCouple?.active, "seed 林一 × 苏晚 情侣关系不是 active");
    state.seedCouple = seedCouple;
    eq("seed：情侣对象是苏晚（u_su）", "u_su", seedCouple.partner?.id);
    gte("seed：情侣关系已累计天数 > 100", seedCouple.days, 100);
    eq("seed：情侣主题 rose", "rose", seedCouple.theme);
    eq("seed：bootstrap.couple 与 relationships 中的 couple 一致", "true", String(Boolean(linBoot.couple)));

    ok("bootstrap.archives 是数组（契约 §5.2）", Array.isArray(linBoot.archives));
    eq("seed：初始关系档案为空", 0, (linBoot.archives ?? []).length);

    const archivesProbe = await apiRaw("/api/relationships/archives", { token: lin.token });
    eq("服务端提供 GET /api/relationships/archives（契约 §4.2）", 200, archivesProbe.status);
    ok(
      "GET /api/relationships/archives 返回 archives 数组",
      Array.isArray(archivesProbe.data?.archives),
    );

    const suBoot = await bootstrapOf(su.token);
    eq("seed：苏晚也只有 1 段情侣关系", 1, suBoot.relationships.length);
  });

  /* ── 1. 分手承接（林一 × 苏晚，UI 解除原因卡 → 档案卡 → 聊天/刷新） ── */
  await runSection("1. 分手承接（林一 × 苏晚：UI 原因卡 → 档案卡 → 聊天 / 刷新）", async () => {
    must(state.lin && state.su, "分节 0 未完成（登录态缺失）");
    const page = (
      await newLoggedInPage(state.lin.token, "lin-desktop", {
        viewport: DESKTOP_VIEWPORT,
        storage: STORAGE_LIGHT,
      })
    ).page;
    state.linDesktopPage = page;
    eq(
      "桌面浅色：data-appearance=light 生效",
      "light",
      await page.evaluate(() => document.documentElement.getAttribute("data-appearance")),
    );

    await openConversation(page, "苏晚");
    const panel = desktopPanel(page);
    await waitPanelMode(page, "couple");
    await waitVisible(panel.locator(".unbind-btn").first(), "解除按钮 .unbind-btn");

    // 点解除 → 4 张原因卡（契约 §5.3 / §5.5）
    await openReasonCards(page, panel);
    const reasonNodes = await panel.locator(SEL.reasonCard).evaluateAll((nodes) =>
      nodes.map((node) => ({
        reason: node.getAttribute("data-reason"),
        testid: node.getAttribute("data-testid"),
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
      })),
    );
    eq(
      "原因卡顺序 = HANDOVER_REASONS",
      HANDOVER_REASONS.map((spec) => spec.id).join("|"),
      reasonNodes.map((node) => node.reason).join("|"),
    );
    HANDOVER_REASONS.forEach((spec, index) => {
      eq(`原因卡 ${index} 的 testid 是 handover-reason-${spec.id}`, `handover-reason-${spec.id}`, reasonNodes[index]?.testid);
      contains(`原因卡「${spec.label}」含 label`, reasonNodes[index]?.text ?? "", spec.label);
      contains(`原因卡「${spec.label}」含 hint`, reasonNodes[index]?.text ?? "", spec.hint);
    });
    const defaultSpec = handoverReasonSpec(DEFAULT_HANDOVER_REASON);
    const defaultPanelText = await panelText(panel);
    contains("默认选中原因（分手）确认标题", defaultPanelText, defaultSpec.confirmTitle);
    contains("默认选中原因（分手）确认说明", defaultPanelText, defaultSpec.confirmNote);
    ok("有「确定解除」按钮 handover-reason-confirm", await panel.locator(SEL.reasonConfirm).first().isVisible());
    // 截图前把原因卡这段滚进可视区：右侧面板比视口高，否则截图里只露出卡片下半截。
    // 用最后的「确定解除」按钮作为滚动锚点（首个原因卡可能半露在视口里，Playwright 会认为已在视口内）。
    await panel.locator(SEL.reasonConfirm).first().scrollIntoViewIfNeeded().catch(() => undefined);
    await page.waitForTimeout(300);
    await screenshot(page, "01-desktop-reason-cards.png");

    // 选中态跟随文案：点「结婚」→ 确认标题/说明切换
    const marriageSpec = handoverReasonSpec("marriage");
    await panel.locator('[data-testid="handover-reason-marriage"]').first().click();
    await waitPanelText(panel, marriageSpec.confirmTitle, "结婚原因确认标题");
    contains("选中结婚后确认说明跟随", await panelText(panel), marriageSpec.confirmNote);
    // 切回默认（分手）后确认解除
    await panel.locator('[data-testid="handover-reason-breakup"]').first().click();
    await waitPanelText(panel, defaultSpec.confirmTitle, "切回分手原因");
    await panel.locator(SEL.reasonConfirm).first().click();

    const breakupSpec = handoverReasonSpec("breakup");
    const toast = await waitToastIncludes(page, breakupSpec.toast);
    contains("解除成功 toast 使用分手原因文案", toast, breakupSpec.toast);

    // 档案卡（契约 §5.4-5 / §5.5）
    await waitArchiveCard(panel);
    const archive = await archivesOf(state.lin.token).catch(() => null);
    must(Array.isArray(archive), "解绑后 GET /api/relationships/archives 不可用");
    eq("林一解绑后档案 1 条", 1, archive.length);
    const linArchive = archive[0];
    state.linArchive = linArchive;
    eq("档案 mode = couple", "couple", linArchive.mode);
    eq("档案 reason = breakup", "breakup", linArchive.reason);
    eq("档案 handedOver = false", "false", String(linArchive.handedOver));
    eq("档案 partner 是苏晚（查看者视角）", "苏晚", linArchive.partner?.name);
    gte("档案 days 是已累计天数（> 100）", linArchive.days, 100);
    eq("档案 days 与 shared.handoverDays(since, endedAt) 一致", true, linArchive.days === handoverDays(linArchive.since, linArchive.endedAt));
    eq("档案 expiresAt = endedAt + 30 天", linArchive.endedAt + ARCHIVE_TTL_DAYS * DAY_MS, linArchive.expiresAt);
    eq("档案 daysLeft = shared.archiveDaysLeft(endedAt)", archiveDaysLeft(linArchive.endedAt), linArchive.daysLeft);
    eq("档案 endDate = 解除日期（+08）", new Date(linArchive.endedAt + 8 * 60 * 60 * 1000).toISOString().slice(0, 10), linArchive.endDate);

    const cardState = await archiveCardState(panel);
    eq("档案卡 data-reason = breakup", "breakup", cardState.dataReason);
    eq("档案卡原因 chip = archiveChip", breakupSpec.archiveChip, cardState.reason);
    eq("档案卡天数 = HANDOVER_COPY.archiveDays(days)", HANDOVER_COPY.archiveDays(linArchive.days), cardState.days);
    eq(
      "档案卡起止日期 = HANDOVER_COPY.archiveRange(startDate, endDate)",
      HANDOVER_COPY.archiveRange(linArchive.startDate, linArchive.endDate),
      cardState.range,
    );
    eq("档案卡倒计时 = HANDOVER_COPY.archiveCountdown(daysLeft)", HANDOVER_COPY.archiveCountdown(linArchive.daysLeft), cardState.countdown);
    contains("档案卡原因说明 = archiveNote", await panelText(panel), breakupSpec.archiveNote);
    eq("未承接档案的按钮 = archiveAction（接回这段关系）", breakupSpec.archiveAction, cardState.restore);
    contains("档案卡下方常驻正常模式说明 normalNote", await panelText(panel), HANDOVER_COPY.normalNote);
    ok(
      "breakup 档案不追加 deviceNote",
      !(await panelText(panel)).includes(HANDOVER_COPY.deviceNote),
    );
    eq("档案卡显示 30 天倒计时口径", true, cardState.countdown.includes(String(linArchive.daysLeft)));

    // 聊天：回到普通模式（无情侣 chip / 无已读 banner），系统消息按 shared 文案
    const chat = await readChat(page);
    eq("解除后聊天头没有情侣 chip", "null", String(chat.chip));
    eq("解除后聊天头没有已读 banner", false, chat.hasReadBanner);
    contains("解除后聊天头部回到普通模式", chat.sub, "普通模式");
    eq("解除后面板没有已读回执开关", 0, await panel.locator(".switch input").count());
    const expectedUnbindMessage = handoverSystemMessage(
      "breakup",
      COUPLE.shortLabel,
    );
    await waitUntil(
      async () => (await readSystemMessages(page)).some((text) => text.includes(expectedUnbindMessage)),
      "会话出现解除原因系统消息",
      12000,
    );
    const systemMessages = await readSystemMessages(page);
    ok(
      "会话里有 handoverSystemMessage(breakup, 情侣) 系统消息",
      systemMessages.some((text) => text.includes(expectedUnbindMessage)),
    );
    const suChipRows = await readSidebarChips(page).catch(() => []);
    const suRow = suChipRows.find((row) => row.name === "苏晚");
    if (suRow) eq("会话列表苏晚行没有情侣 chip", "null", String(suRow.chip));

    // 对方视角：苏晚也能看到这条档案
    const suArchives = await archivesOf(state.su.token).catch(() => null);
    must(Array.isArray(suArchives), "苏晚 GET /api/relationships/archives 不可用");
    eq("对方（苏晚）也能看到档案 1 条", 1, suArchives.length);
    eq("苏晚视角档案 partner 是林一", "林一", suArchives[0]?.partner?.name);

    // 刷新后档案仍在（bootstrap 下发）
    await reloadPage(page);
    await openConversation(page, "苏晚");
    const refreshedPanel = desktopPanel(page);
    await waitArchiveCard(refreshedPanel);
    contains("刷新后档案卡仍在（bootstrap.archives）", await panelText(refreshedPanel), HANDOVER_COPY.archiveDays(linArchive.days));
    await screenshot(page, "02-desktop-archive-card.png");
  });

  /* ── 2. 换机承接（同账号新设备：bootstrap.archives 恢复） ──────────── */
  await runSection("2. 换机承接（同账号新设备：bootstrap.archives 自动恢复）", async () => {
    must(state.lin && state.linArchive, "分节 1 未产出档案");
    const boot = await bootstrapOf(state.lin.token);
    eq("同账号新设备 bootstrap.archives 1 条", 1, (boot.archives ?? []).length);
    eq("bootstrap.archives[0].id = 旧绑定 id", state.linArchive.id, boot.archives?.[0]?.id);

    const device = await newLoggedInPage(state.lin.token, "lin-new-device", {
      viewport: { width: 1280, height: 900 },
      storage: STORAGE_LIGHT,
    });
    await openConversation(device.page, "苏晚");
    const panel = desktopPanel(device.page);
    const cardState = await archiveCardState(panel);
    eq("新设备面板档案卡原因 chip", handoverReasonSpec("breakup").archiveChip, cardState.reason);
    eq("新设备面板档案卡天数", HANDOVER_COPY.archiveDays(state.linArchive.days), cardState.days);
    await screenshot(device.page, "03-desktop-new-device-archive.png");
  });

  /* ── 3. 结婚承接（情侣 A × B → 家人，天数延续 + badge + 档案 handedOver） ── */
  await runSection("3. 结婚承接（A 生成承接码 → B 输入 → 家人模式 + 天数延续 + badge + 档案 handedOver）", async () => {
    const a = await createAccount("承接新郎");
    const b = await createAccount("承接新娘");
    state.marriage = { a, b };
    const { aRelationship } = await bindCouple(a, b, "结婚承接");
    const oldDays = aRelationship.days;
    const oldSince = aRelationship.since;
    const oldBindingId = aRelationship.bindingId;
    state.marriage.old = { days: oldDays, since: oldSince, bindingId: oldBindingId };
    gte("结婚承接前情侣关系 days >= 1", oldDays, 1);

    const aPage = (
      await newLoggedInPage(a.token, "marriage-a", {
        viewport: DESKTOP_VIEWPORT,
        storage: STORAGE_LIGHT,
      })
    ).page;
    const bPage = (
      await newLoggedInPage(b.token, "marriage-b", {
        viewport: DESKTOP_VIEWPORT,
        storage: STORAGE_LIGHT,
      })
    ).page;
    state.marriage.aPage = aPage;
    state.marriage.bPage = bPage;

    // A：结婚承接卡 → 生成承接码
    await openConversation(aPage, b.name);
    await waitPanelMode(aPage, "couple");
    const aPanel = desktopPanel(aPage);
    await waitVisible(aPanel.locator(SEL.marriageBtn), "结婚承接卡 handover-marriage-btn");
    const aPanelText = await panelText(aPanel);
    contains("结婚承接卡标题 = marriageTitle", aPanelText, HANDOVER_COPY.marriageTitle);
    contains("结婚承接卡说明 = marriageNote", aPanelText, HANDOVER_COPY.marriageNote);
    eq("结婚承接按钮文案 = marriageGenerate", HANDOVER_COPY.marriageGenerate, normalize(await aPanel.locator(SEL.marriageBtn).first().innerText()));
    await aPanel.locator(SEL.marriageBtn).first().click();
    await waitVisible(aPanel.locator(SEL.handoverCode), "结婚承接码 handover-code");
    const marriageCode = normalize(await aPanel.locator(SEL.handoverCode).first().innerText());
    matches("结婚承接码是 6 位大写字母数字", marriageCode, /^[A-Z0-9]{6}$/);
    contains("结婚承接码 hint = marriageCodeHint", await panelText(aPanel), HANDOVER_COPY.marriageCodeHint);
    ok("结婚承接码有复制按钮 handover-copy", (await aPanel.locator(SEL.handoverCopy).count()) >= 1);
    await screenshot(aPage, "04-desktop-marriage-code.png");

    // B：输入承接码 → 确认承接
    await openConversation(bPage, a.name);
    await waitPanelMode(bPage, "couple");
    const bPanel = desktopPanel(bPage);
    await waitVisible(bPanel.locator(SEL.handoverInput), "B 面板承接码输入 handover-input");
    const bPanelText = await panelText(bPanel);
    contains("B 面板承接卡标题 = acceptTitle", bPanelText, HANDOVER_COPY.acceptTitle);
    contains("B 面板承接卡说明 = acceptHint", bPanelText, HANDOVER_COPY.acceptHint);
    await bPanel.locator(SEL.handoverInput).first().fill(marriageCode);
    await bPanel.locator(SEL.handoverAccept).first().click();
    const acceptToast = await waitToastIncludes(bPage, HANDOVER_COPY.acceptDone, 12000);
    contains("B 承接成功 toast = acceptDone", acceptToast, HANDOVER_COPY.acceptDone);

    // 双端都变成家人模式，承接快照正确
    const newA = await waitRelationship(a.token, "family", (item) => item?.active, "A 家人关系");
    const newB = await waitRelationship(b.token, "family", (item) => item?.active, "B 家人关系");
    state.marriage.newA = newA;
    eq("承接后模式 = family", "family", newA.mode);
    eq("承接后 partner = B", b.id, newA.partner?.id);
    eq("承接快照 fromMode = couple", "couple", newA.handover?.fromMode);
    eq("承接快照 fromModeLabel = 情侣", COUPLE.shortLabel, newA.handover?.fromModeLabel);
    eq("承接快照 reason = marriage", "marriage", newA.handover?.reason);
    eq("承接快照 fromBindingId = 旧绑定 id", oldBindingId, newA.handover?.fromBindingId);
    eq("承接后 since 沿用旧锚点", oldSince, newA.since);
    near("承接后天数延续（days ≈ 旧 days）", oldDays, newA.days, 1);
    near("承接快照 days ≈ 承接前旧 days", oldDays, newA.handover?.days, 1);
    eq("B 视角承接快照 fromMode", "couple", newB.handover?.fromMode);

    // 档案 handedOver（active 关系下档案卡不渲染，契约 §5.4-1，按 API 断言）
    const aArchives = await archivesOf(a.token).catch(() => null);
    must(Array.isArray(aArchives), "A GET archives 不可用");
    eq("A 档案 1 条", 1, aArchives.length);
    eq("A 档案 reason = marriage", "marriage", aArchives[0]?.reason);
    eq("A 档案 handedOver = true", "true", String(aArchives[0]?.handedOver));
    eq("A 档案 handedOverToMode = family", "family", aArchives[0]?.handedOverToMode);
    eq("A 档案 mode 仍是 couple", "couple", aArchives[0]?.mode);

    // 双端 UI：家人模式 + 承接 badge
    await waitPanelMode(aPage, "family");
    await waitPanelMode(bPage, "family");
    const aFamilyPanel = desktopPanel(aPage);
    const aFamilyText = await panelText(aFamilyPanel);
    contains("A 面板标题是家人空间", aFamilyText, FAMILY.spaceLabel);
    contains("A 面板承接 badge = HANDOVER_COPY.badge(情侣)", aFamilyText, HANDOVER_COPY.badge(COUPLE.shortLabel));
    contains(
      "A 面板承接 timeline = HANDOVER_COPY.timeline(情侣, days)",
      aFamilyText,
      HANDOVER_COPY.timeline(COUPLE.shortLabel, newA.handover?.days),
    );
    ok("A 面板有 handover-badge", (await aFamilyPanel.locator(SEL.handoverBadge).count()) >= 1);
    eq("A 面板 data-mode = family", "family", await aFamilyPanel.getAttribute("data-mode"));
    const chatA = await readChat(aPage);
    eq("A 聊天头部 chip 变成家人", "family", chatA.chip?.mode);

    // 系统消息「承接成功」
    const expectedDone = handoverSystemMessageDone(COUPLE.shortLabel, FAMILY.shortLabel, newA.handover?.days);
    await waitUntil(
      async () => (await readSystemMessages(aPage)).some((text) => text.includes(expectedDone)),
      "A 会话出现「承接成功」系统消息",
      12000,
    );
    ok(
      "A 会话里有 handoverSystemMessageDone(情侣, 家人, days)",
      (await readSystemMessages(aPage)).some((text) => text.includes(expectedDone)),
    );
    const bDoneMessages = await readSystemMessages(bPage);
    ok("B 会话里也有「承接成功」系统消息", bDoneMessages.some((text) => text.includes(expectedDone)));

    // 刷新持久
    await reloadPage(aPage);
    await openConversation(aPage, b.name);
    await waitPanelMode(aPage, "family");
    const refreshedFamilyPanel = desktopPanel(aPage);
    contains("刷新后家人面板仍有承接 badge", await panelText(refreshedFamilyPanel), HANDOVER_COPY.badge(COUPLE.shortLabel));
    ok("刷新后 handover-badge 仍在", (await refreshedFamilyPanel.locator(SEL.handoverBadge).count()) >= 1);
    await screenshot(aPage, "05-desktop-family-badge.png");
  });

  /* ── 4. 换新账号承接（C × D 情侣 → D 换机解除 → C 生成码 → 新账号 E 接回） ── */
  await runSection("4. 换新账号承接（C × D 情侣 → D 换机解除 → C 生成承接码 → 新账号 E 接回 + 天数延续）", async () => {
    const c = await createAccount("换机C方");
    const d = await createAccount("换机D方");
    state.newAccount = { c, d };
    const { aRelationship: oldC } = await bindCouple(c, d, "换新账号承接");
    const oldDays = oldC.days;
    const oldSince = oldC.since;
    const oldBindingId = oldC.bindingId;
    state.newAccount.old = { days: oldDays, since: oldSince, bindingId: oldBindingId };

    // D 以「换机」原因解除（API 覆盖解除原因链路；UI 原因卡在分节 1 / 6 覆盖）
    const deviceSpec = handoverReasonSpec("device");
    const unbindResult = await api("/api/relationships/unbind", {
      method: "POST",
      token: d.token,
      body: { mode: "couple", reason: "device" },
    });
    must(unbindResult?.archive, "换机解除响应缺少 archive（契约 §4.1）");
    eq("换机解除 archive.reason = device", "device", unbindResult.archive.reason);
    eq("换机解除响应 relationship.active = false", "false", String(unbindResult.relationship?.active));
    eq("换机解除响应 relationship.mode = couple", "couple", unbindResult.relationship?.mode);

    // C 新设备（新页面）看到档案卡，生成承接码
    const cPage = (
      await newLoggedInPage(c.token, "new-account-c", {
        viewport: DESKTOP_VIEWPORT,
        storage: STORAGE_LIGHT,
      })
    ).page;
    await openConversation(cPage, d.name);
    const cPanel = desktopPanel(cPage);
    const cCard = await archiveCardState(cPanel);
    eq("C 档案卡原因 chip = 换机保留", deviceSpec.archiveChip, cCard.reason);
    contains("换机档案追加 deviceNote", await panelText(cPanel), HANDOVER_COPY.deviceNote);
    contains("换机档案仍有 normalNote", await panelText(cPanel), HANDOVER_COPY.normalNote);
    eq("换机档案按钮 = 生成承接码", deviceSpec.archiveAction, cCard.restore);
    await cPanel.locator(SEL.archiveRestore).first().click();
    await waitVisible(cPanel.locator(SEL.handoverCode), "档案承接码 handover-code");
    const handoverCode = normalize(await cPanel.locator(SEL.handoverCode).first().innerText());
    matches("档案承接码是 6 位大写字母数字", handoverCode, /^[A-Z0-9]{6}$/);
    contains("档案承接码 hint = restoreCodeHint", await panelText(cPanel), HANDOVER_COPY.restoreCodeHint);

    // 新账号 E：注册 → 找到 C → 输入承接码接回
    const e = await createAccount("新号E");
    state.newAccount.e = e;
    const ePage = (
      await newLoggedInPage(e.token, "new-account-e", {
        viewport: DESKTOP_VIEWPORT,
        storage: STORAGE_LIGHT,
      })
    ).page;
    await addFriendAndOpen(ePage, c.phone, c.name);
    const ePanel = desktopPanel(ePage);
    const pathUsed = await acceptHandoverCodeViaUI(ePanel, handoverCode);
    state.newAccount.acceptPath = pathUsed;

    const newC = await waitRelationship(c.token, "couple", (item) => item?.active && item.partner?.id === e.id, "C × E 情侣承接");
    const newE = await waitRelationship(e.token, "couple", (item) => item?.active && item.partner?.id === c.id, "E × C 情侣承接");
    state.newAccount.newC = newC;
    state.newAccount.newE = newE;
    eq("承接后 C × E 关系 mode = couple", "couple", newE.mode);
    eq("承接后 partner 正确", c.id, newE.partner?.id);
    eq("承接快照 fromMode = couple", "couple", newE.handover?.fromMode);
    eq("承接快照 reason = device", "device", newE.handover?.reason);
    eq("承接快照 fromBindingId = 旧绑定 id", oldBindingId, newE.handover?.fromBindingId);
    eq("承接后 since 沿用旧锚点", oldSince, newE.since);
    near("换新账号承接后 days 延续", oldDays, newE.days, 1);
    near("承接快照 days ≈ 旧 days", oldDays, newE.handover?.days, 1);

    // 旧档案 handedOver
    const dArchives = await archivesOf(d.token).catch(() => null);
    must(Array.isArray(dArchives), "D GET archives 不可用");
    eq("D 档案 1 条", 1, dArchives.length);
    eq("D 档案 handedOver = true", "true", String(dArchives[0]?.handedOver));
    eq("D 档案 handedOverToMode = couple", "couple", dArchives[0]?.handedOverToMode);
    eq("D 档案 reason = device", "device", dArchives[0]?.reason);
    const cArchives = await archivesOf(c.token).catch(() => null);
    eq("C 视角旧档案 handedOver = true", "true", String(cArchives?.[0]?.handedOver));

    // E 的承接 badge（有生效关系 → bound 视图）
    await waitPanelMode(ePage, "couple");
    const eBoundPanel = desktopPanel(ePage);
    const eText = await panelText(eBoundPanel);
    contains("E 面板承接 badge = HANDOVER_COPY.badge(情侣)", eText, HANDOVER_COPY.badge(COUPLE.shortLabel));
    contains(
      "E 面板承接 timeline",
      eText,
      HANDOVER_COPY.timeline(COUPLE.shortLabel, newE.handover?.days),
    );
    ok("E 面板有 handover-badge", (await eBoundPanel.locator(SEL.handoverBadge).count()) >= 1);
    await screenshot(ePage, "06-new-account-handover-result.png");
  });

  /* ── 5. 原因卡 / 错误文案 ─────────────────────────────────────────── */
  await runSection("5. 原因卡 / 错误文案（4 张卡顺序与文案 / 非情侣旧确认框 / 非法 reason 400 / 承接码错误）", async () => {
    // 5.1 新人 F × G：逐张原因卡校验确认文案，最后按「其他」解除
    const f = await createAccount("原因F方");
    const g = await createAccount("原因G方");
    await bindCouple(f, g, "原因卡");
    const fPage = (
      await newLoggedInPage(f.token, "reason-f", {
        viewport: DESKTOP_VIEWPORT,
        storage: STORAGE_LIGHT,
      })
    ).page;
    await openConversation(fPage, g.name);
    await waitPanelMode(fPage, "couple");
    const fPanel = desktopPanel(fPage);
    await openReasonCards(fPage, fPanel);
    const order = await fPanel
      .locator(SEL.reasonCard)
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-reason")));
    eq(
      "原因卡顺序 = HANDOVER_REASONS（breakup/marriage/device/other）",
      HANDOVER_REASONS.map((spec) => spec.id).join("|"),
      order.join("|"),
    );
    for (const spec of HANDOVER_REASONS) {
      await fPanel.locator(`[data-testid="handover-reason-${spec.id}"]`).first().click();
      await waitPanelText(fPanel, spec.confirmTitle, `${spec.label} 确认标题`);
      const text = await panelText(fPanel);
      contains(`选择「${spec.label}」后确认说明 = ${spec.id}.confirmNote`, text, spec.confirmNote);
    }
    const otherSpec = handoverReasonSpec("other");
    await fPanel.locator('[data-testid="handover-reason-other"]').first().click();
    await fPanel.locator(SEL.reasonConfirm).first().click();
    await waitToastIncludes(fPage, otherSpec.toast);
    const fCard = await archiveCardState(fPanel);
    eq("「其他」原因档案 chip = 已解除", otherSpec.archiveChip, fCard.reason);
    eq("「其他」原因档案显示 4 张原因卡的确认按钮已被消费", 0, await fPanel.locator(SEL.reasonCard).count());
    const fArchives = await archivesOf(f.token).catch(() => null);
    must(Array.isArray(fArchives) && fArchives.length === 1, "F 解除后档案未产出");
    state.reasonPair = { f, g, archive: fArchives[0] };

    // 5.2 非情侣模式（家人）解除仍是旧确认框
    must(state.marriage?.aPage && state.marriage?.b, "分节 3 未产出家人关系");
    const aPage = state.marriage.aPage;
    await openConversation(aPage, state.marriage.b.name);
    await waitPanelMode(aPage, "family");
    const familyPanel = desktopPanel(aPage);
    await familyPanel.locator(".unbind-btn").first().click();
    await waitVisible(familyPanel.locator(".confirm-box"), "家人模式旧确认框 .confirm-box");
    eq("非情侣模式解除仍是旧确认框（无原因卡）", 0, await familyPanel.locator(SEL.reasonCard).count());
    eq(
      "家人模式确认文案 = registry.unbindConfirm",
      FAMILY.unbindConfirm,
      normalize(await familyPanel.locator(".confirm-box p").first().innerText()),
    );
    await familyPanel
      .locator(".confirm-box button")
      .filter({ hasText: "再想想" })
      .first()
      .click()
      .catch(async () => {
        await familyPanel.locator(".ghost-btn").first().click();
      });
    await waitCount(familyPanel.locator(".confirm-box"), 0, "取消后确认框关闭");

    // 5.3 非法解除原因 → 400「未知的解除原因」，且关系不被解除
    const h = await createAccount("校验H方");
    const i = await createAccount("校验I方");
    await bindCouple(h, i, "非法原因校验");
    await expectApiError(
      "非法解除原因",
      "/api/relationships/unbind",
      { method: "POST", token: h.token, body: { mode: "couple", reason: "not-a-reason" } },
      400,
      HANDOVER_COPY.errors.unknownReason,
    );
    const hStillActive = relationshipOf(await relationshipsOf(h.token), "couple");
    ok("非法 reason 请求不会真的解除关系", hStillActive?.active === true);

    // 旧客户端不带 reason → 归为 other，响应结构 { relationship, archive }
    const legacy = await api("/api/relationships/unbind", {
      method: "POST",
      token: h.token,
      body: { mode: "couple" },
    });
    eq("旧调用不带 reason：relationship.active = false", "false", String(legacy.relationship?.active));
    must(legacy.archive, "旧调用不带 reason 响应缺少 archive");
    eq("旧调用不带 reason：archive.reason 归为 other", "other", legacy.archive.reason);
    eq("旧调用 archive 的 chip 口径 = 已解除", handoverReasonSpec("other").archiveChip, handoverReasonSpec(legacy.archive.reason).archiveChip);

    // 5.4 承接码错误文案：真实承接码被使用后再用同一张 → 400「承接码无效或已过期」
    //     （未知随机码走普通邀请码旧文案「邀请码无效或已过期」，属于契约 §4.5
    //      「普通邀请码逻辑一字不改」的边界，不作为承接文案断言。）
    const fArchive = state.reasonPair.archive;
    const handoverInvite = await api("/api/relationships/handover/invite", {
      method: "POST",
      token: state.reasonPair.f.token,
      body: { fromBindingId: fArchive.id, toMode: "couple" },
    });
    must(handoverInvite?.handover?.code, "F 从档案生成承接码失败");
    matches("F 从档案生成 6 位承接码", handoverInvite.handover.code, /^[A-Z0-9]{6}$/);
    const j = await createAccount("承接码J");
    const accepted = await api("/api/relationships/bind", {
      method: "POST",
      token: j.token,
      body: { code: handoverInvite.handover.code },
    });
    eq("承接码首次使用成功", "couple", accepted.relationship?.mode);
    const fAfter = await archivesOf(state.reasonPair.f.token);
    eq("被承接后 F 档案 handedOver = true", "true", String(fAfter[0]?.handedOver));
    eq("被承接后 F 档案 handedOverToMode = couple", "couple", fAfter[0]?.handedOverToMode);
    const k = await createAccount("承接码K");
    await expectApiError(
      "已使用承接码再次承接",
      "/api/relationships/bind",
      { method: "POST", token: k.token, body: { code: handoverInvite.handover.code } },
      400,
      HANDOVER_COPY.errors.handoverCodeInvalid,
    );

    // 5.5 非情侣 active 关系生成承接码 → 400 只有情侣关系可以承接为家人关系
    must(state.marriage?.newA, "分节 3 未产出家人关系");
    await expectApiError(
      "非情侣关系生成承接码",
      "/api/relationships/handover/invite",
      {
        method: "POST",
        token: state.marriage.a.token,
        body: { fromBindingId: state.marriage.newA.bindingId, toMode: "couple" },
      },
      400,
      HANDOVER_COPY.errors.handoverOnlyCouple,
    );
  });

  /* ── 6. 响应式 / 深色（390×844）+ 截图（必须在删除档案之前，档案卡才在） ─── */
  await runSection("6. 390×844 深色响应式（档案卡 / 原因卡 / 承接 badge 不溢出 + 对比度）", async () => {
    must(state.linArchive && state.newAccount?.c && state.newAccount?.e && state.marriage?.b, "前置分节未完成");

    // 6.1 手机深色：档案卡（林一 × 苏晚）
    const linMobile = await newLoggedInPage(state.lin.token, "lin-mobile-dark", {
      viewport: MOBILE_VIEWPORT,
      mobile: true,
      storage: STORAGE_DARK,
    });
    const linMobilePage = linMobile.page;
    eq(
      "手机深色：data-resolved-appearance=dark",
      "dark",
      await linMobilePage.evaluate(() => document.documentElement.getAttribute("data-resolved-appearance")),
    );
    await openConversation(linMobilePage, "苏晚");
    await openMobileRelationshipDrawer(linMobilePage);
    const mobilePanel = drawerPanel(linMobilePage);
    const mobileArchiveCard = await waitArchiveCard(mobilePanel);
    const archiveBox = await mobileArchiveCard.boundingBox();
    ok("手机深色：档案卡有尺寸", Boolean(archiveBox && archiveBox.width > 0 && archiveBox.height > 0));
    ok(
      "手机深色：档案卡不横向溢出 390px",
      Boolean(archiveBox && archiveBox.x >= -1 && archiveBox.x + archiveBox.width <= MOBILE_VIEWPORT.width + 1),
      `卡片右边界 ${archiveBox ? Math.round(archiveBox.x + archiveBox.width) : "?"} <= 390`,
    );
    const mobileDocOverflow = await linMobilePage.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    );
    ok("手机深色：页面无横向滚动", mobileDocOverflow);
    const daysContrast = await measureContrast(mobilePanel, SEL.archiveDays);
    if (daysContrast === null) {
      warn("手机深色：档案卡天数文字对比度无法解析（跳过视觉断言）");
    } else {
      gte("手机深色：档案卡天数文字对比度 >= 4.5", Number(daysContrast.toFixed(2)), 4.5);
    }
    await screenshot(linMobilePage, "08-mobile-dark-archive-card.png");
    await closeMobileDrawer(linMobilePage);

    // 6.2 手机深色：解除原因卡（C × E 情侣，只看不解除）
    const cMobile = await newLoggedInPage(state.newAccount.c.token, "c-mobile-dark", {
      viewport: MOBILE_VIEWPORT,
      mobile: true,
      storage: STORAGE_DARK,
    });
    const cMobilePage = cMobile.page;
    await openConversation(cMobilePage, state.newAccount.e.name);
    await openMobileRelationshipDrawer(cMobilePage);
    const cMobilePanel = drawerPanel(cMobilePage);
    await waitPanelMode(cMobilePage, "couple");
    await openReasonCards(cMobilePage, cMobilePanel);
    const reasonBoxes = await cMobilePanel.locator(SEL.reasonCard).evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }),
    );
    eq("手机深色：4 张原因卡都渲染", 4, reasonBoxes.length);
    ok("手机深色：原因卡都有尺寸", reasonBoxes.every((box) => box.width > 0 && box.height > 0));
    ok(
      "手机深色：原因卡不横向溢出 390px",
      reasonBoxes.every((box) => box.x >= -1 && box.x + box.width <= MOBILE_VIEWPORT.width + 1),
      JSON.stringify(reasonBoxes.map((box) => Math.round(box.x + box.width))),
    );
    let overlaps = false;
    for (let first = 0; first < reasonBoxes.length; first += 1) {
      for (let second = first + 1; second < reasonBoxes.length; second += 1) {
        const a = reasonBoxes[first];
        const b = reasonBoxes[second];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (overlapX > 2 && overlapY > 2) overlaps = true;
      }
    }
    ok("手机深色：原因卡 2×2 网格互不重叠", !overlaps);
    const reasonContrast = await measureContrast(cMobilePanel, '[data-testid="handover-reason-breakup"]');
    if (reasonContrast === null) {
      warn("手机深色：原因卡文字对比度无法解析（跳过视觉断言）");
    } else {
      gte("手机深色：原因卡文字对比度 >= 4.5", Number(reasonContrast.toFixed(2)), 4.5);
    }
    // 截图前把原因卡这段滚进可视区（手机抽屉内容比 844px 视口高）。
    await cMobilePanel.locator(SEL.reasonConfirm).first().scrollIntoViewIfNeeded().catch(() => undefined);
    await cMobilePage.waitForTimeout(300);
    await screenshot(cMobilePage, "09-mobile-dark-reason-cards.png");
    await cMobile.context.close().catch(() => undefined);

    // 6.3 手机深色：承接成功 badge（B × A 家人关系）
    const bMobile = await newLoggedInPage(state.marriage.b.token, "b-mobile-dark", {
      viewport: MOBILE_VIEWPORT,
      mobile: true,
      storage: STORAGE_DARK,
    });
    const bMobilePage = bMobile.page;
    await openConversation(bMobilePage, state.marriage.a.name);
    await openMobileRelationshipDrawer(bMobilePage);
    const bMobilePanel = drawerPanel(bMobilePage);
    await waitUntil(
      async () => (await bMobilePanel.getAttribute("data-mode").catch(() => null)) === "family",
      "手机深色家人面板 data-mode=family",
      15000,
    );
    await waitVisible(bMobilePanel.locator(SEL.handoverBadge), "手机深色承接 badge handover-badge");
    const badgeText = normalize(await bMobilePanel.locator(SEL.handoverBadge).first().innerText());
    contains("手机深色：承接 badge 文案", badgeText, HANDOVER_COPY.badge(COUPLE.shortLabel));
    const badgeBox = await bMobilePanel.locator(SEL.handoverBadge).first().boundingBox();
    ok(
      "手机深色：承接 badge 不横向溢出 390px",
      Boolean(badgeBox && badgeBox.x >= -1 && badgeBox.x + badgeBox.width <= MOBILE_VIEWPORT.width + 1),
    );
    await screenshot(bMobilePage, "10-mobile-dark-handover-badge.png");
    await closeMobileDrawer(bMobilePage);
  });

  /* ── 7. 删除档案（二次确认 + 对方实时消失 + 404 兜底） ───────────────── */
  await runSection("7. 删除档案（行内二次确认 → 双方消失 → 404 兜底）", async () => {
    must(state.linArchive && state.lin && state.su, "分节 1 未产出档案");
    // 苏晚先打开会话，验证实时事件后档案消失（不刷新）
    const suPage = (
      await newLoggedInPage(state.su.token, "su-desktop", {
        viewport: DESKTOP_VIEWPORT,
        storage: STORAGE_LIGHT,
      })
    ).page;
    await openConversation(suPage, "林一");
    const suPanel = desktopPanel(suPage);
    await waitArchiveCard(suPanel);

    // 林一删除档案：行内二次确认
    const linPage = state.linDesktopPage;
    await openConversation(linPage, "苏晚");
    const panel = desktopPanel(linPage);
    await waitArchiveCard(panel);
    await panel.locator(SEL.archiveDelete).first().click();
    await waitVisible(panel.locator(SEL.archiveDeleteConfirm), "删除二次确认 archive-delete-confirm");
    contains("删除二次确认文案 = deleteConfirm", await panelText(panel), HANDOVER_COPY.deleteConfirm);
    await screenshot(linPage, "11-desktop-delete-confirm.png");
    await panel.locator(SEL.archiveDeleteCancel).first().click();
    await waitCount(panel.locator(SEL.archiveCard), 1, "取消删除后档案仍在");
    await panel.locator(SEL.archiveDelete).first().click();
    await waitVisible(panel.locator(SEL.archiveDeleteConfirm), "再次点删除二次确认");
    await panel.locator(SEL.archiveDeleteConfirm).first().click();

    const deleteToast = await waitToastIncludes(linPage, HANDOVER_COPY.deleteDone);
    contains("删除成功 toast = deleteDone", deleteToast, HANDOVER_COPY.deleteDone);
    await waitCount(panel.locator(SEL.archiveCard), 0, "删除后本人档案卡消失");
    eq("删除后林一 GET archives 为空", 0, (await archivesOf(state.lin.token)).length);
    eq("删除后苏晚 GET archives 为空", 0, (await archivesOf(state.su.token)).length);
    await waitCount(suPanel.locator(SEL.archiveCard), 0, "对方（苏晚）实时事件后档案卡消失", 15000);

    // 404 兜底：已删除 / 非成员
    await expectApiError(
      "已删除档案再删除",
      `/api/relationships/archives/${encodeURIComponent(state.linArchive.id)}`,
      { method: "DELETE", token: state.su.token },
      404,
      HANDOVER_COPY.errors.archiveNotFound,
    );
    await expectApiError(
      "非成员删除档案",
      `/api/relationships/archives/${encodeURIComponent(state.linArchive.id)}`,
      { method: "DELETE", token: state.chen.token },
      404,
      HANDOVER_COPY.errors.archiveNotFound,
    );
  });

  /* ── 8. 零 pageerror / console.error ─────────────────────────────── */
  await runSection("8. 零 pageerror / console.error（忽略 favicon / 范围外噪音）", async () => {
    const benign = [];
    const outOfScope = [];
    const fatal = [];
    const outOfScopePatterns = [
      /couple.?certificate/i,
      /情侣证书/,
      /CertificateModal/,
      /love\.css/i,
      /LoveSpace/i,
      /恋爱空间/,
      /coupleTasks/i,
      /ResizeObserver loop/i,
    ];
    for (const issue of pageIssues) {
      const searchable = `${issue.text} ${issue.url}`;
      if (/favicon/i.test(searchable)) {
        benign.push(issue);
        continue;
      }
      if (outOfScopePatterns.some((pattern) => pattern.test(searchable))) {
        outOfScope.push(issue);
        continue;
      }
      fatal.push(issue);
    }
    eq("零 pageerror / console.error（承接功能范围内）", 0, fatal.length);
    if (fatal.length > 0) {
      for (const issue of fatal.slice(0, 12)) {
        console.log(`      · [${issue.label}] ${issue.kind}: ${issue.text} ${issue.url}`.trim());
      }
    }
    if (outOfScope.length > 0) {
      warn(`范围外页面报错 ${outOfScope.length} 条（并行 session 的情侣证书 / 恋爱空间等），不阻塞本功能验收`);
      for (const issue of outOfScope.slice(0, 8)) {
        console.log(`      · [范围外][${issue.label}] ${issue.kind}: ${issue.text}`);
      }
    }
    if (benign.length > 0) {
      console.log(`      · 忽略 favicon 噪音 ${benign.length} 条`);
    }
    state.pageIssueStats = {
      fatal: fatal.length,
      outOfScope: outOfScope.length,
      benign: benign.length,
      outOfScopeSamples: outOfScope.slice(0, 10).map((issue) => `${issue.label}: ${issue.text}`),
    };
  });
} catch (error) {
  console.log(`\n✘ 运行失败：${error?.message ?? error}`);
  failures.push({
    section: currentSection?.title ?? "运行环境",
    name: "（运行环境 / 分节前失败）",
    expected: "正常启动并执行",
    actual: error?.message ?? String(error),
  });
} finally {
  for (const { context } of contexts) {
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  if (!externalServer) await stopOwnServer(server);

  /* ── 汇总 ─────────────────────────────────────────────────────── */
  const passedChecks = checks.filter((item) => item.pass).length;
  const failedChecks = checks.filter((item) => !item.pass).length;
  console.log("\n══ 验收汇总 ══");
  for (const section of sections) {
    const passed = section.status === "done" && section.failures === 0;
    console.log(
      `  ${passed ? "✔" : "✘"} ${section.title}：断言 ${section.checks}，失败 ${section.failures}` +
        `${section.error ? `，中断：${section.error}` : ""}`,
    );
  }
  console.log(`  断言总数：${checks.length}（通过 ${passedChecks} / 失败 ${failedChecks}）`);
  console.log(`  分节：${sections.length}（通过 ${sections.filter((s) => s.status === "done" && s.failures === 0).length}）`);
  if (shots.length > 0) {
    console.log(`  截图 ${shots.length} 张：`);
    for (const shot of shots) console.log(`    · ${path.relative(process.cwd(), shot)}`);
  }
  if (warnings.length > 0) {
    console.log(`  警告 ${warnings.length} 条：`);
    for (const message of warnings) console.log(`    ⚠ ${message}`);
  }
  if (failures.length > 0) {
    console.log(`\n── 失败明细（${failures.length}） ──`);
    failures.forEach((failure, index) => {
      console.log(`  ${index + 1}. [${failure.section}] ${failure.name}`);
      console.log(`     期望：${fmt(failure.expected)}`);
      console.log(`     实际：${fmt(failure.actual)}`);
    });
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    base,
    dbPath,
    staticDir,
    exitCode: failures.length === 0 ? 0 : 1,
    checks: { total: checks.length, passed: passedChecks, failed: failedChecks },
    sections: sections.map((section) => ({
      title: section.title,
      status: section.status,
      checks: section.checks,
      failures: section.failures,
      error: section.error,
    })),
    failures,
    warnings,
    shots: shots.map((shot) => path.relative(process.cwd(), shot)),
    pageIssues: state.pageIssueStats ?? null,
    config: {
      handoverReasons: HANDOVER_REASONS.map((spec) => spec.id),
      archiveTtlDays: ARCHIVE_TTL_DAYS,
      coupleShortLabel: COUPLE.shortLabel,
      familyShortLabel: FAMILY.shortLabel,
    },
  };
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`).catch(() => undefined);
  console.log(`\n  结果 JSON：${path.relative(process.cwd(), summaryPath)}`);
  console.log(`  最终 exit code：${summary.exitCode}`);
  process.exitCode = summary.exitCode;
}
