#!/usr/bin/env node
/**
 * 泡泡衣橱专项验收（AI_PET_SPEC.md §二十一）
 * ------------------------------------------------------------
 * 独立脚本：真实演示账号 + 真实服务端做购买 / 持久化 / 跨账号；
 * 失败分支（GET 500）用 Playwright route stub 单独验证，并在该 context 显式放行预期网络错误。
 *
 * 环境（独立端口 + 临时库，别打线上）：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   BUILD_OUT=dsh-scratchpad/pet-verify-dist node scripts/build.mjs
 *   rm -f .data/ai-pet-e2e-wardrobe.db*
 *   STATIC_DIR="$PWD/dsh-scratchpad/pet-verify-dist" PORT=8830 \
 *     DB_PATH="$PWD/.data/ai-pet-e2e-wardrobe.db" node server/src/index.ts
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8830 DB_PATH="$PWD/.data/ai-pet-e2e-wardrobe.db" \
 *     node scripts/test-ai-pet-wardrobe.mjs
 *
 * 覆盖：
 *   A 入口 / 面板布局 / 三种关闭 / 漫游暂停恢复 / 手机无入口
 *   B 商城购买：50→10、余额 / 流水 / owned / DB 解锁行、免费不写解锁、重复 409、余额不足 402、404/400、403、跨账号隔离、刷新持久化
 *   C 六槽位穿搭（真实扣币账号 u_chen）：保存 / 刷新后宠物本体 + 38px 卡面带 look / 跨账号隔离
 *   D DIY：槽位只显示已拥有、调色盘、命名 1–20、保存 / 试穿 / 穿上 / 删除、customDesigns 服务端持久化、最多 8 套
 *   E 视觉：340px 预览（sailor / stardress / hoodie / bubble-wings / stardust）可见变化、粒子不遮眼嘴、compact 卡面无粒子
 *   F 失败兜底：GET /api/pet/cosmetics 500 时保持缓存 look + 面板重试可恢复
 *   全程 0 unexpected pageerror / console.error；写 shots/ai-pet/wardrobe-*.png。
 *
 * 只写 shots/ai-pet/**；不修改 app/server 源码。
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { DatabaseSync } from "node:sqlite";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8830").replace(/\/$/, "");
const SHOTS_DIR = "shots/ai-pet";
const DB_PATH = process.env.DB_PATH ?? ".data/ai-pet-e2e-wardrobe.db";
const DEMO_CODE = "123456";
const PHONE_LIN = "13800000001"; // u_lin
const PHONE_SU = "13800000002"; // u_su
const PHONE_CHEN = "13800000003"; // u_chen（视觉 / 六槽位 fixture 账号）

const PET = '[data-testid="ai-pet"]';
const CARD = '[data-testid="ai-pet-card"]';
const PANEL = '[data-testid="ai-pet-wardrobe-panel"]';
const ENTRY_CARD = '[data-testid="ai-pet-wardrobe-entry"]';
const ENTRY_SETTINGS = '[data-testid="ai-pet-wardrobe-settings-entry"]';
const CLOSE = '[data-testid="ai-pet-wardrobe-close"]';
const BALANCE = '[data-testid="ai-pet-wardrobe-balance"]';
const RETRY = '[data-testid="ai-pet-wardrobe-retry"]';
const LOOK_CACHE_PREFIX = "paopao-ai-pet-look-v1:";
const FREE_ITEMS = [
  "outfit-uniform",
  "headwear-none",
  "headwear-bow",
  "face-none",
  "back-none",
  "effect-none",
  "aura-none",
];
const PAID_STARDUST = 40;
const PAID_SAILOR = 60;
const PAID_GLASSES = 40;
const PAID_BUBBLE_WINGS = 120;
const PAID_WARM_GLOW = 80;

const checks = [];
const failures = [];
const notes = [];
const errors = [];
const screenshots = [];

function check(condition, name, detail) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
  } else {
    const message = detail ? `${name}（${detail}）` : name;
    failures.push(message);
    console.log(`  ✘ ${message}`);
  }
}

function note(text) {
  notes.push(text);
  console.log(`  · ${text}`);
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function matchesAllowed(text, patterns) {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((pattern) =>
    typeof pattern === "string" ? text.includes(pattern) : pattern.test(text),
  );
}

function trackPage(page, label, allowedErrorPatterns = []) {
  page.on("pageerror", (error) => {
    const text = `[${label}] pageerror: ${error.message}`;
    if (matchesAllowed(text, allowedErrorPatterns)) {
      note(`已放行的预期错误：${text.slice(0, 160)}`);
      return;
    }
    errors.push(text);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    const text = `[${label}] console: ${message.text()}`;
    if (matchesAllowed(text, allowedErrorPatterns)) {
      note(`已放行的预期错误：${text.slice(0, 160)}`);
      return;
    }
    errors.push(text);
  });
}

async function snap(page, name) {
  const file = `${SHOTS_DIR}/${name}`;
  await page.screenshot({ path: file });
  screenshots.push(file);
  console.log(`  📸 ${file}`);
}

async function snapElement(page, selector, name) {
  const target = page.locator(selector).first();
  if ((await target.count()) === 0) return false;
  const file = `${SHOTS_DIR}/${name}`;
  await target.screenshot({ path: file });
  screenshots.push(file);
  console.log(`  📸 ${file}`);
  return true;
}

const SECTION_FILTER = (process.env.WARDROBE_ONLY ?? "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

async function section(title, fn) {
  if (SECTION_FILTER.length > 0 && !SECTION_FILTER.some((token) => title.includes(token))) {
    console.log(`\n${title}\n  · 跳过（WARDROBE_ONLY=${process.env.WARDROBE_ONLY}）`);
    return;
  }
  console.log(`\n${title}`);
  try {
    await fn();
  } catch (error) {
    const message = `${title} 执行异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`;
    failures.push(message);
    console.log(`  ✘ ${message}`);
  }
}

async function waitUntil(fn, { timeout = 8000, interval = 120, label = "condition" } = {}) {
  const startedAt = Date.now();
  let lastError = null;
  while (Date.now() - startedAt < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  if (lastError) {
    throw new Error(`${label} 等待超时：${lastError.message}`);
  }
  return null;
}

// ---------------------------------------------------------------------------
// 服务端 API
// ---------------------------------------------------------------------------
async function apiRaw(pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function apiLogin(phone) {
  const { status, data } = await apiRaw("/api/auth/login", {
    method: "POST",
    body: { phone, code: DEMO_CODE },
  });
  if (status !== 200 || !data?.token) {
    throw new Error(`登录 ${phone} 失败：${status} ${JSON.stringify(data)}`);
  }
  return data;
}

async function apiJson(pathname, { method = "GET", token, body } = {}) {
  const { status, data } = await apiRaw(pathname, { method, token, body });
  if (status < 200 || status >= 300) {
    throw new Error(`${method} ${pathname} → ${status} ${JSON.stringify(data)}`);
  }
  return data;
}

const cosmeticsState = (token) => apiJson("/api/pet/cosmetics", { token });
const unlockApi = (token, itemId) =>
  apiRaw("/api/pet/cosmetics/unlock", { method: "POST", token, body: { itemId } });
const saveLookApi = (token, look, customDesigns) =>
  apiRaw("/api/pet/cosmetics/look", {
    method: "PUT",
    token,
    body: { look, customDesigns },
  });

// ---------------------------------------------------------------------------
// DB 只读/夹具（测试环境临时库；不改产品代码）
// ---------------------------------------------------------------------------
function openDb() {
  return new DatabaseSync(DB_PATH);
}

function dbUnlocks(userId) {
  const db = openDb();
  try {
    return db
      .prepare("SELECT item_id, price FROM pet_cosmetic_unlocks WHERE user_id = ? ORDER BY item_id")
      .all(userId);
  } finally {
    db.close();
  }
}

function dbPetLook(userId) {
  const db = openDb();
  try {
    const row = db
      .prepare("SELECT look_json, custom_json, updated_at FROM pet_look WHERE user_id = ?")
      .get(userId);
    return row ? { look: JSON.parse(row.look_json), custom: JSON.parse(row.custom_json), updated_at: row.updated_at } : null;
  } finally {
    db.close();
  }
}

/** fixture：给指定账号直接预置金币余额（仅用于视觉 / 六槽位测试账号）。 */
function setCoinBalance(userId, balance) {
  const db = openDb();
  try {
    db.prepare("UPDATE coin_accounts SET balance = ?, updated_at = ? WHERE user_id = ?").run(
      balance,
      Date.now(),
      userId,
    );
    return db.prepare("SELECT balance FROM coin_accounts WHERE user_id = ?").get(userId)?.balance ?? null;
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// 页面打开
// ---------------------------------------------------------------------------
function seedPetStateRoamOff() {
  return {
    v: 1,
    hidden: false,
    size: "m",
    skin: "bubble",
    quietUntil: 0,
    chatter: true,
    roam: false,
    pos: null,
    gender: "female",
  };
}

function seedPetVoiceStateOff() {
  return {
    v: 1,
    enabled: false,
    autoListen: false,
    clickAction: "card",
    voiceURI: null,
    rate: 1,
    pitch: 1,
    announce: false,
    gender: "female",
  };
}

async function openApp(
  browser,
  {
    token,
    userId,
    petState = null,
    voiceState = null,
    label = "page",
    viewport = { width: 1440, height: 900 },
    deviceScaleFactor = 2,
    appearance = "light",
    isMobile = false,
    hasTouch = false,
    reducedMotion = null,
    allowedErrorPatterns = [],
    extraStorage = null,
    routeSetup = null,
  } = {},
) {
  const page = await browser.newPage({ viewport, deviceScaleFactor, isMobile, hasTouch });
  trackPage(page, label, allowedErrorPatterns);
  await page.addInitScript(
    ({ token, appearance, userId, petState, voiceState, extraStorage }) => {
      try {
        localStorage.setItem("paopao_token", token);
        localStorage.setItem("paopao-appearance", appearance);
        if (userId && petState && localStorage.getItem(`paopao-ai-pet-v1:${userId}`) === null) {
          localStorage.setItem(`paopao-ai-pet-v1:${userId}`, JSON.stringify(petState));
        }
        if (userId && voiceState && localStorage.getItem(`paopao-ai-pet-voice-v1:${userId}`) === null) {
          localStorage.setItem(`paopao-ai-pet-voice-v1:${userId}`, JSON.stringify(voiceState));
        }
        if (extraStorage) {
          for (const [key, value] of Object.entries(extraStorage)) {
            if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
          }
        }
      } catch {
        /* ignore */
      }
    },
    { token, appearance, userId, petState, voiceState, extraStorage },
  );
  if (reducedMotion) await page.emulateMedia({ reducedMotion });
  if (routeSetup) await routeSetup(page);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  try {
    await page.waitForSelector(".app-shell", { timeout: 20000 });
  } catch (error) {
    const snapshot = await page
      .evaluate(() => ({
        title: document.title,
        bodyText: (document.body?.innerText ?? "").replace(/\s+/g, " ").slice(0, 200),
        hasRoot: Boolean(document.getElementById("root")),
        hasToken: (() => {
          try {
            return Boolean(localStorage.getItem("paopao_token"));
          } catch {
            return null;
          }
        })(),
      }))
      .catch(() => null);
    await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
    await page
      .waitForSelector(".app-shell", { timeout: 20000 })
      .catch(() => {
        throw new Error(`应用外壳未渲染：${JSON.stringify(snapshot)} / ${error.message}`);
      });
  }
  await page.waitForSelector(PET, { timeout: 20000 });
  await page.waitForTimeout(700);
  return page;
}

// ---------------------------------------------------------------------------
// 页面交互
// ---------------------------------------------------------------------------
async function petRect(page) {
  return page.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, left: rect.left, top: rect.top };
  }, PET);
}

async function clickPet(page) {
  const rect = await petRect(page);
  if (!rect) throw new Error("找不到宠物按钮");
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.waitForTimeout(350);
}

async function openCard(page) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await page.locator(CARD).count()) > 0) return true;
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(200);
    await clickPet(page);
    const shown = await page
      .waitForSelector(CARD, { state: "visible", timeout: 3000 })
      .then(() => true)
      .catch(() => false);
    if (shown) return true;
  }
  return false;
}

async function waitWardrobeReady(page, timeout = 12000) {
  await page.waitForSelector(PANEL, { state: "visible", timeout });
  await waitUntil(
    async () => {
      const count = await page.locator('[data-testid^="ai-pet-wardrobe-item-"]').count();
      return count > 0;
    },
    { timeout, label: "衣橱商品" },
  );
  await page.waitForTimeout(200);
}

async function openWardrobeFromCard(page) {
  const card = await openCard(page);
  if (!card) throw new Error("快捷卡未打开");
  await page.locator(ENTRY_CARD).first().click({ timeout: 6000 });
  await waitWardrobeReady(page);
}

async function openWardrobeFromSettings(page) {
  const card = await openCard(page);
  if (!card) throw new Error("快捷卡未打开");
  await page.locator('[data-testid="ai-pet-settings"]').first().click({ timeout: 6000 });
  await page.waitForSelector(ENTRY_SETTINGS, { state: "visible", timeout: 6000 });
  await page.locator(ENTRY_SETTINGS).first().click({ timeout: 6000 });
  await waitWardrobeReady(page);
}

async function panelVisible(page) {
  return (await page.locator(PANEL).count()) > 0 && (await page.locator(PANEL).first().isVisible());
}

async function closeWardrobeByButton(page) {
  await page.locator(CLOSE).first().click({ timeout: 6000 });
  await waitUntil(async () => !(await panelVisible(page)), { timeout: 5000, label: "衣橱关闭" });
}

async function closeWardrobeByEsc(page) {
  await page.keyboard.press("Escape");
  await waitUntil(async () => !(await panelVisible(page)), { timeout: 5000, label: "Esc 关闭衣橱" });
}

async function wardrobeTab(page, tab) {
  await page.locator(`[data-testid="ai-pet-wardrobe-tab-${tab}"]`).click();
  await page.waitForTimeout(250);
}

async function readBalance(page) {
  const text = (await page.textContent(BALANCE).catch(() => "")) ?? "";
  const match = /(-?[\d,]+)/.exec(text.replace(/\s/g, ""));
  if (!match) return null;
  return Number(match[1].replace(/,/g, ""));
}

async function waitBalance(page, expected, timeout = 8000) {
  return waitUntil(async () => (await readBalance(page)) === expected, {
    timeout,
    label: `余额=${expected}`,
  });
}

/** 读取宠物 / 卡面当前 cosmetics 层 data-* 与粒子情况。 */
async function readCosmeticsDom(page, scopeSelector = PET) {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope);
    if (!root) return { found: false };
    const pickAttrs = (node) => {
      if (!node) return null;
      const out = {};
      for (const attr of Array.from(node.attributes)) {
        if (attr.name.startsWith("data-cosmetics-")) out[attr.name.slice("data-cosmetics-".length)] = attr.value;
      }
      return out;
    };
    const front = root.querySelector('.pet-cosmetics[data-cosmetics-layer="front"]');
    const back = root.querySelector('.pet-cosmetics[data-cosmetics-layer="back"]');
    const mascot = root.querySelector(".pet-mascot");
    return {
      found: true,
      mascotCompact: mascot?.getAttribute("data-look-compact") ?? null,
      front: pickAttrs(front),
      back: pickAttrs(back),
      particleCount: front ? front.querySelectorAll(".pet-cos-particle").length : 0,
      effectNodes: front ? front.querySelectorAll(".pet-cos-effect").length : 0,
      auraNodes: front ? front.querySelectorAll(".pet-cos-aura, .pet-cos-halo").length : 0,
      compactLayers: Array.from(root.querySelectorAll(".pet-cosmetics--compact")).map((node) => pickAttrs(node)),
    };
  }, scopeSelector);
}

/** 可见元素包围盒（祖先 display:none 过滤）。 */
async function visibleBoxes(page, scopeSelector, selectors) {
  return page.evaluate(
    ({ scopeSelector, selectors }) => {
      const root = document.querySelector(scopeSelector);
      if (!root) return null;
      const hiddenByAncestor = (node) => {
        let current = node;
        while (current && current !== root.parentElement) {
          const style = getComputedStyle(current);
          if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return true;
          current = current.parentElement;
        }
        return false;
      };
      const boxes = [];
      for (const selector of selectors) {
        for (const node of Array.from(root.querySelectorAll(selector))) {
          if (hiddenByAncestor(node)) continue;
          const rect = node.getBoundingClientRect();
          if (rect.width <= 0.3 && rect.height <= 0.3) continue;
          boxes.push({ l: rect.left, t: rect.top, r: rect.right, b: rect.bottom, w: rect.width, h: rect.height });
        }
      }
      return boxes;
    },
    { scopeSelector, selectors },
  );
}

function unionBoxes(boxes) {
  if (!boxes || boxes.length === 0) return null;
  return boxes.reduce(
    (acc, box) => ({
      l: Math.min(acc.l, box.l),
      t: Math.min(acc.t, box.t),
      r: Math.max(acc.r, box.r),
      b: Math.max(acc.b, box.b),
    }),
    { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity },
  );
}

function boxesOverlap(a, b) {
  if (!a || !b) return false;
  return a.l < b.r - 1 && a.r > b.l + 1 && a.t < b.b - 1 && a.b > b.t + 1;
}

/** 把指定角色（含 look 层）克隆到 340px 展示层，截一张图。 */
async function snapMascotAt(page, sourceSelector, size, name, label) {
  const ok = await page.evaluate(
    ({ sourceSelector, size, label }) => {
      document.getElementById("wardrobe-show")?.remove();
      const source = document.querySelector(sourceSelector);
      if (!source) return { ok: false, reason: "no mascot" };
      const overlay = document.createElement("div");
      overlay.id = "wardrobe-show";
      Object.assign(overlay.style, {
        position: "fixed",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        zIndex: "9999",
        width: "max-content",
        background: "var(--surface, #fff)",
        color: "var(--ink, #111)",
        padding: "18px 22px",
        border: "1px solid var(--line, #eee)",
        borderRadius: "14px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "10px",
        fontFamily: "var(--font, system-ui, sans-serif)",
      });
      const node = source.cloneNode(true);
      const suffix = `wshow${Date.now().toString(36)}`;
      const map = new Map();
      const idNodes = [node, ...node.querySelectorAll("[id]")];
      for (const item of idNodes) {
        if (!item.id) continue;
        const next = `${item.id}-${suffix}`;
        map.set(item.id, next);
        item.id = next;
      }
      for (const item of [node, ...node.querySelectorAll("*")]) {
        for (const attr of ["href", "xlink:href", "fill", "stroke", "filter", "clip-path", "mask", "style"]) {
          const value = item.getAttribute(attr);
          if (!value || !value.includes("#")) continue;
          let next = value;
          for (const [oldId, newId] of map) next = next.split(`#${oldId}`).join(`#${newId}`);
          if (next !== value) item.setAttribute(attr, next);
        }
      }
      node.style.width = `${Math.round(((size * 5) / 6) * 100) / 100}px`;
      node.style.height = `${size}px`;
      node.style.animation = "none";
      node.querySelectorAll("*").forEach((child) => {
        child.style.animation = "none";
      });
      const caption = document.createElement("small");
      caption.textContent = label;
      caption.style.opacity = "0.7";
      overlay.append(node, caption);
      document.body.appendChild(overlay);
      return { ok: true };
    },
    { sourceSelector, size, label },
  );
  if (!ok?.ok) return false;
  await page.locator("#wardrobe-show").screenshot({ path: `${SHOTS_DIR}/${name}` });
  screenshots.push(`${SHOTS_DIR}/${name}`);
  console.log(`  📸 ${SHOTS_DIR}/${name}`);
  await page.evaluate(() => document.getElementById("wardrobe-show")?.remove());
  return true;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  await mkdir(SHOTS_DIR, { recursive: true });
  const loginLin = await apiLogin(PHONE_LIN);
  const loginSu = await apiLogin(PHONE_SU);
  const loginChen = await apiLogin(PHONE_CHEN);
  note(`账号 林一(${loginLin.user.id}) / 苏晚(${loginSu.user.id}) / 陈默(${loginChen.user.id})`);

  const browser = await chromium.launch({ headless: true });
  try {
    // =======================================================================
    // A. 入口 / 面板布局 / 三种关闭 / 漫游暂停恢复 / 手机无入口
    // =======================================================================
    await section("A1. 桌面入口与面板布局（1440×900）", async () => {
      const page = await openApp(browser, {
        token: loginLin.token,
        userId: loginLin.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-layout",
      });
      try {
        await openCard(page);
        check(await page.locator(ENTRY_CARD).first().isVisible(), "A1：快捷卡底部有衣橱入口");
        await page.locator(ENTRY_CARD).first().click();
        await waitWardrobeReady(page);
        check(await panelVisible(page), "A1：点衣橱入口打开面板");
        check(
          (await page.locator(PANEL).first().getAttribute("role")) === "dialog",
          "A1：衣橱面板 role=dialog",
        );
        const geometry = await page.evaluate((selector) => {
          const node = document.querySelector(selector);
          if (!node) return null;
          const rect = node.getBoundingClientRect();
          const body = node.querySelector(".ai-wardrobe-body");
          return {
            rect: { l: rect.left, t: rect.top, r: rect.right, b: rect.bottom, w: rect.width, h: rect.height },
            viewport: { w: innerWidth, h: innerHeight },
            docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
            bodyOverflow: body ? body.scrollWidth > body.clientWidth + 1 : false,
          };
        }, PANEL);
        check(
          Boolean(geometry) &&
            geometry.rect.l >= -1 &&
            geometry.rect.t >= -1 &&
            geometry.rect.r <= geometry.viewport.w + 1 &&
            geometry.rect.b <= geometry.viewport.h + 1,
          "A1：1440×900 下衣橱面板完整在视口内（不溢出）",
          JSON.stringify(geometry?.rect),
        );
        check(
          Boolean(geometry) && !geometry.docOverflow && !geometry.bodyOverflow,
          "A1：面板无横向溢出（页面/主体 scrollWidth ≤ clientWidth）",
          JSON.stringify({ doc: geometry?.docOverflow, body: geometry?.bodyOverflow }),
        );
        check(
          (await page.locator(BALANCE).count()) === 1 &&
            (await page.locator('[data-testid="ai-pet-wardrobe-tab-shop"]').count()) === 1 &&
            (await page.locator('[data-testid="ai-pet-wardrobe-tab-design"]').count()) === 1 &&
            (await page.locator('[data-testid="ai-pet-wardrobe-tab-favorites"]').count()) === 1,
          "A1：面板头部含余额 + 三个 Tab",
        );
        check(
          (await page.locator('[data-testid="ai-pet-wardrobe-cat-all"]').count()) === 1 &&
            (await page.locator('[data-testid^="ai-pet-wardrobe-cat-"]').count()) === 7,
          "A1：商城分类 chips 共 7 个（全部 + 六槽位）",
        );
        await snap(page, "wardrobe-panel-desktop.png");
        await closeWardrobeByButton(page);
        check(!(await panelVisible(page)), "A1：关闭按钮可关衣橱");
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    await section("A2. 设置卡入口 / Esc / 再点宠物关闭 / 漫游暂停恢复", async () => {
      // 设置卡入口 + Esc（roam off 页面）
      const page = await openApp(browser, {
        token: loginLin.token,
        userId: loginLin.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-close",
      });
      try {
        await openWardrobeFromSettings(page);
        check(await panelVisible(page), "A2：设置卡「泡泡衣橱」入口可打开面板");
        await closeWardrobeByEsc(page);
        check(!(await panelVisible(page)), "A2：Esc 关闭衣橱");
        await openWardrobeFromCard(page);
        await clickPet(page);
        await waitUntil(async () => !(await panelVisible(page)), { timeout: 5000, label: "再点宠物关闭衣橱" });
        check(!(await panelVisible(page)), "A2：衣橱打开时再点宠物可关闭");
      } finally {
        await page.close().catch(() => undefined);
      }

      // 漫游暂停 / 恢复（默认 roam on）
      const roamPage = await openApp(browser, {
        token: loginLin.token,
        userId: loginLin.user.id,
        petState: null,
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-roam",
        deviceScaleFactor: 1,
      });
      try {
        const roaming = await roamPage.evaluate(
          () => document.querySelector(".ai-pet")?.getAttribute("data-roaming") === "true",
        );
        check(roaming, "A2：桌面默认处于漫游状态（前置条件）");
        await openWardrobeFromCard(roamPage);
        const before = await petRect(roamPage);
        await roamPage.waitForTimeout(1500);
        const after = await petRect(roamPage);
        const movedWhileOpen =
          Math.abs(before.left - after.left) > 0.5 || Math.abs(before.top - after.top) > 0.5;
        check(!movedWhileOpen, "A2：衣橱打开时漫游暂停（1.5s 位置不变）", JSON.stringify({ before, after }));
        await snap(roamPage, "wardrobe-roam-paused.png");
        await closeWardrobeByButton(roamPage);
        const resumed = await waitUntil(
          async () => {
            const current = await petRect(roamPage);
            return Math.abs(current.left - after.left) > 2 || Math.abs(current.top - after.top) > 2;
          },
          { timeout: 15000, label: "漫游恢复" },
        ).catch(() => false);
        check(resumed, "A2：关闭衣橱后漫游恢复（位置继续变化）");
      } finally {
        await roamPage.close().catch(() => undefined);
      }
    });

    await section("A3. 手机 390×844 无衣橱入口", async () => {
      const page = await openApp(browser, {
        token: loginLin.token,
        userId: loginLin.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-mobile",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      });
      try {
        await openCard(page);
        check(await page.locator(CARD).first().isVisible(), "A3：手机端单击宠物仍打开快捷卡");
        check((await page.locator(ENTRY_CARD).count()) === 0, "A3：手机端快捷卡无衣橱入口");
        await page.locator('[data-testid="ai-pet-settings"]').first().click().catch(() => undefined);
        await page.waitForTimeout(300);
        check((await page.locator(ENTRY_SETTINGS).count()) === 0, "A3：手机端设置卡无衣橱入口");
        check(!(await panelVisible(page)), "A3：手机端衣橱面板不存在");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        check(!overflow, "A3：手机端页面无横向溢出");
        await snap(page, "wardrobe-mobile.png");
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    // =======================================================================
    // B. 商城购买（真实后端 u_lin：50 → 10）
    // =======================================================================
    const linInitial = await cosmeticsState(loginLin.token);
    await section("B1. 初始状态与免费商品", async () => {
      check(linInitial.catalog?.length === 28, "B1：服务端目录 28 件商品", `catalog=${linInitial.catalog?.length}`);
      check(
        linInitial.owned?.length === FREE_ITEMS.length &&
          FREE_ITEMS.every((item) => linInitial.owned.includes(item)),
        "B1：新账号 owned = 7 件免费装扮（含蓝蝶结）",
        JSON.stringify(linInitial.owned),
      );
      check(linInitial.summary?.balance === 50, "B1：新账号首次登录 50 泡泡币", `balance=${linInitial.summary?.balance}`);
      check(
        linInitial.look?.outfit === "outfit-uniform" &&
          linInitial.look?.headwear === "headwear-none" &&
          linInitial.look?.effect === "effect-none",
        "B1：默认 Look = 校园制服 / 无头饰 / 无特效",
        JSON.stringify(linInitial.look),
      );
      check(Array.isArray(linInitial.customDesigns) && linInitial.customDesigns.length === 0, "B1：新账号无自定义设计");
    });

    await section("B2. UI 购买星尘（扣 40 → 余额 10）", async () => {
      const page = await openApp(browser, {
        token: loginLin.token,
        userId: loginLin.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-buy",
      });
      try {
        await openWardrobeFromCard(page);
        check((await readBalance(page)) === 50, "B2：面板余额显示 50");
        await page.locator('[data-testid="ai-pet-wardrobe-buy-effect-stardust"]').click();
        await page.waitForSelector('[data-testid="ai-pet-wardrobe-confirm"]', { state: "visible", timeout: 5000 });
        const confirmText = (await page.textContent('[data-testid="ai-pet-wardrobe-confirm"]')) ?? "";
        check(
          /星尘/.test(confirmText) && /40/.test(confirmText) && /剩/.test(confirmText),
          "B2：购买二次确认显示商品、价格 40 与剩余金额",
          confirmText.replace(/\s+/g, " ").slice(0, 120),
        );
        await snap(page, "wardrobe-confirm-buy.png");
        await page.locator('[data-testid="ai-pet-wardrobe-confirm-buy"]').click();
        await waitUntil(async () => (await readBalance(page)) === 10, { timeout: 10000, label: "余额 10" });
        check((await readBalance(page)) === 10, "B2：购买成功后余额变 10");
        const owned = await page.locator('[data-testid="ai-pet-wardrobe-wear-effect-stardust"]').count();
        check(owned === 1, "B2：商品状态变为已拥有（出现「穿上」按钮）");
        const state = await cosmeticsState(loginLin.token);
        check(state.owned.includes("effect-stardust"), "B2：服务端 owned 包含 effect-stardust");
        check(state.summary?.balance === 10, "B2：服务端余额 10", `balance=${state.summary?.balance}`);
        check(state.look?.effect === "effect-none", "B2：购买不改当前穿戴（look.effect 仍 none）");
        const unlocks = dbUnlocks(loginLin.user.id);
        check(
          unlocks.length === 1 && unlocks[0].item_id === "effect-stardust" && unlocks[0].price === 40,
          "B2：DB pet_cosmetic_unlocks 写入 1 行（stardust / 40）",
          JSON.stringify(unlocks),
        );
        check(
          !unlocks.some((row) => FREE_ITEMS.includes(row.item_id)),
          "B2：免费商品不写解锁记录",
          JSON.stringify(unlocks.map((row) => row.item_id)),
        );
        const ledger = await apiJson("/api/coins/transactions?limit=20", { token: loginLin.token });
        const spend = ledger.items?.find((item) => item.reason === "pet_cosmetic");
        check(
          Boolean(spend) && spend.amount === -40 && spend.balanceAfter === 10,
          "B2：金币流水 reason=pet_cosmetic、金额 -40、余额 10",
          JSON.stringify(spend),
        );
        await snap(page, "wardrobe-bought.png");
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    await section("B3. 穿上星尘 + 刷新持久化", async () => {
      const page = await openApp(browser, {
        token: loginLin.token,
        userId: loginLin.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-wear-stardust",
      });
      try {
        await openWardrobeFromCard(page);
        await page.locator('[data-testid="ai-pet-wardrobe-wear-effect-stardust"]').click();
        await waitUntil(
          async () => {
            const state = await cosmeticsState(loginLin.token);
            return state.look?.effect === "effect-stardust";
          },
          { timeout: 8000, label: "服务端 look.effect=stardust" },
        );
        check(true, "B3：穿上星尘后服务端 look.effect=effect-stardust");
        await waitUntil(
          async () => (await readCosmeticsDom(page)).front?.effect === "effect-stardust",
          { timeout: 6000, label: "宠物 DOM 穿上星尘" },
        ).catch(() => null);
        const dom = await readCosmeticsDom(page);
        check(dom.front?.effect === "effect-stardust", "B3：宠物本体 front 层 data-cosmetics-effect=effect-stardust", JSON.stringify(dom.front));
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector(PET, { timeout: 20000 });
        await waitUntil(
          async () => {
            const current = await readCosmeticsDom(page);
            return current.front?.effect === "effect-stardust";
          },
          { timeout: 12000, label: "刷新后 look 恢复" },
        );
        const reloaded = await readCosmeticsDom(page);
        check(reloaded.front?.effect === "effect-stardust", "B3：刷新后宠物仍穿星尘（服务端权威 Look）");
        const cache = await page.evaluate(
          (key) => {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : null;
          },
          `${LOOK_CACHE_PREFIX}${loginLin.user.id}`,
        );
        check(cache?.look?.effect === "effect-stardust", "B3：本地 look 缓存同步为星尘（首屏防闪）", JSON.stringify(cache));
        await snap(page, "wardrobe-worn-stardust.png");
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    await section("B4. 错误分支（真实后端）：409 / 402 / 404 / 400 / 403", async () => {
      const dup = await unlockApi(loginLin.token, "effect-stardust");
      check(dup.status === 409, "B4：重复购买同一件 → 409", `${dup.status} ${JSON.stringify(dup.data)}`);
      const poor = await unlockApi(loginLin.token, "face-round-glasses");
      check(poor.status === 402, "B4：余额 10 买 40 的眼镜 → 402 余额不足", `${poor.status} ${JSON.stringify(poor.data)}`);
      check(
        poor.status === 402 && /还差\s*30/.test(JSON.stringify(poor.data)),
        "B4：402 提示还差 30 币",
        JSON.stringify(poor.data),
      );
      const missing = await unlockApi(loginLin.token, "not-a-real-item");
      check(missing.status === 404, "B4：不存在的商品 → 404", `${missing.status}`);
      const freeBuy = await unlockApi(loginLin.token, "headwear-bow");
      check(freeBuy.status === 400, "B4：尝试购买免费商品 → 400", `${freeBuy.status}`);
      const unownedLook = {
        ...linInitial.look,
        outfit: "outfit-sailor",
        effect: "effect-stardust",
        colors: { hair: "#1c2b4a", outfit: "#f7f5ef", effect: "#ffd166" },
      };
      const forbidden = await saveLookApi(loginLin.token, unownedLook, []);
      check(forbidden.status === 403, "B4：穿未购买的水手服 → 403", `${forbidden.status} ${JSON.stringify(forbidden.data)}`);
      // 跨账号：u_su 看不到 u_lin 的解锁
      const suState = await cosmeticsState(loginSu.token);
      check(
        Array.isArray(suState.owned) &&
          suState.owned.length === FREE_ITEMS.length &&
          !suState.owned.includes("effect-stardust"),
        "B4：另一账号 owned 不含 u_lin 购买的星尘（跨账号隔离）",
        JSON.stringify(suState.owned),
      );
      check(
        suState.look?.effect === "effect-none" && suState.look?.outfit === "outfit-uniform",
        "B4：另一账号 Look 仍为默认（隔离）",
        JSON.stringify(suState.look),
      );
      check(
        Array.isArray(suState.customDesigns) && suState.customDesigns.length === 0,
        "B4：另一账号无 u_lin 的设计",
      );
    });

    // =======================================================================
    // C. 六槽位穿搭（fixture 账号 u_chen，真实扣币 + 服务端保存）
    // =======================================================================
    const chenInitial = await cosmeticsState(loginChen.token);
    const fixtureStart = 1000;
    const fixtureBalance = setCoinBalance(loginChen.user.id, fixtureStart);
    const chenUnlockResults = [];
    for (const [itemId, price] of [
      ["outfit-sailor", PAID_SAILOR],
      ["face-round-glasses", PAID_GLASSES],
      ["back-bubble-wings", PAID_BUBBLE_WINGS],
      ["effect-stardust", PAID_STARDUST],
      ["aura-warm-glow", PAID_WARM_GLOW],
    ]) {
      const result = await unlockApi(loginChen.token, itemId);
      chenUnlockResults.push({ itemId, status: result.status, balance: result.data?.balance });
    }
    const expectedChenBalance = fixtureStart - (PAID_SAILOR + PAID_GLASSES + PAID_BUBBLE_WINGS + PAID_STARDUST + PAID_WARM_GLOW);
    const sixSlotLook = {
      outfit: "outfit-sailor",
      headwear: "headwear-bow",
      face: "face-round-glasses",
      back: "back-bubble-wings",
      effect: "effect-stardust",
      aura: "aura-warm-glow",
      colors: { hair: "#3b2a6b", outfit: "#2f4a72", effect: "#7bdff2" },
    };
    await section("C1. 六槽位组合购买与保存（真实服务端）", async () => {
      check(
        fixtureBalance === fixtureStart,
        "C1：fixture 账号预置 1000 币成功（仅测试夹具，非产品绕过）",
        `balance=${fixtureBalance}`,
      );
      check(
        chenUnlockResults.every((row) => row.status === 200),
        "C1：五件付费装扮真实购买全部 200",
        JSON.stringify(chenUnlockResults),
      );
      check(
        chenUnlockResults.at(-1)?.balance === expectedChenBalance,
        "C1：五件扣币后余额 = 1000-340 = 660",
        JSON.stringify(chenUnlockResults),
      );
      const saved = await saveLookApi(loginChen.token, sixSlotLook, []);
      check(saved.status === 200, "C1：保存六槽位 Look → 200", `${saved.status} ${JSON.stringify(saved.data)}`);
      const registered = saved.data?.look;
      check(
        registered?.outfit === "outfit-sailor" &&
          registered?.headwear === "headwear-bow" &&
          registered?.face === "face-round-glasses" &&
          registered?.back === "back-bubble-wings" &&
          registered?.effect === "effect-stardust" &&
          registered?.aura === "aura-warm-glow" &&
          registered?.colors?.hair === "#3b2a6b" &&
          registered?.colors?.outfit === "#2f4a72" &&
          registered?.colors?.effect === "#7bdff2",
        "C1：服务端原样保存六槽位 + 三组自定义颜色",
        JSON.stringify(registered),
      );
      const dbLook = dbPetLook(loginChen.user.id);
      check(
        Boolean(dbLook) &&
          dbLook.look.outfit === "outfit-sailor" &&
          dbLook.look.aura === "aura-warm-glow" &&
          dbLook.look.colors.hair === "#3b2a6b",
        "C1：DB pet_look.look_json 持久化六槽位 Look",
        JSON.stringify(dbLook?.look),
      );
      check(chenInitial.owned.includes("headwear-bow"), "C1：免费头饰蓝蝶结无需购买即拥有（前置）");
    });

    await section("C2. 刷新后宠物本体 + 38px 卡面都带 look / 跨账号隔离", async () => {
      const page = await openApp(browser, {
        token: loginChen.token,
        userId: loginChen.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-sixslot",
      });
      try {
        await waitUntil(
          async () => {
            const dom = await readCosmeticsDom(page);
            return dom.front?.outfit === "outfit-sailor";
          },
          { timeout: 12000, label: "宠物 Look 加载" },
        );
        const body = await readCosmeticsDom(page);
        check(
          body.front?.outfit === "outfit-sailor" &&
            body.front?.headwear === "headwear-bow" &&
            body.front?.face === "face-round-glasses" &&
            body.front?.effect === "effect-stardust" &&
            body.front?.aura === "aura-warm-glow",
          "C2：刷新后宠物本体 front 层显示六槽位装扮",
          JSON.stringify(body.front),
        );
        check(body.back?.back === "back-bubble-wings", "C2：宠物本体 back 层显示泡泡翅膀", JSON.stringify(body.back));
        check(body.particleCount > 0, "C2：宠物本体有星尘粒子", `particles=${body.particleCount}`);
        await snap(page, "wardrobe-six-slots.png");

        await openCard(page);
        const cardFace = await readCosmeticsDom(page, ".ai-pet-card-face");
        check(
          cardFace.found && cardFace.mascotCompact === "true",
          "C2：38px 卡面角色 data-look-compact=true",
          JSON.stringify({ compact: cardFace.mascotCompact }),
        );
        check(
          cardFace.front?.outfit === "outfit-sailor" &&
            cardFace.front?.headwear === "headwear-bow",
          "C2：卡面显示服装 + 头饰",
          JSON.stringify(cardFace.front),
        );
        check(
          cardFace.front?.effect === "effect-none" &&
            cardFace.front?.aura === "aura-none" &&
            cardFace.particleCount === 0,
          "C2：compact 卡面不显示特效/光环粒子",
          JSON.stringify({ effect: cardFace.front?.effect, aura: cardFace.front?.aura, particles: cardFace.particleCount }),
        );
        await snapElement(page, ".ai-pet-card-face", "wardrobe-card-face.png");
        await page.keyboard.press("Escape");

        const linState = await cosmeticsState(loginLin.token);
        check(
          !linState.owned.includes("outfit-sailor") &&
            !linState.owned.includes("back-bubble-wings") &&
            linState.look?.outfit === "outfit-uniform",
          "C2：u_lin 看不到 u_chen 的六槽位装扮（跨账号隔离）",
          JSON.stringify({ owned: linState.owned, look: linState.look }),
        );
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    // =======================================================================
    // D. DIY 我的设计 / 我的收藏 / 边界
    // =======================================================================
    await section("D1. 设计槽位只显示已拥有 + 调色盘 + 命名保存", async () => {
      const page = await openApp(browser, {
        token: loginChen.token,
        userId: loginChen.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-design",
      });
      try {
        await openWardrobeFromCard(page);
        await wardrobeTab(page, "design");
        check(
          (await page.locator('[data-testid^="ai-pet-wardrobe-slot-"]').count()) === 6,
          "D1：六个槽位选择器齐全",
        );
        const optionValues = async (slot) =>
          page.$$eval(`[data-testid="ai-pet-wardrobe-slot-${slot}"] option`, (nodes) =>
            nodes.map((node) => node.value),
          );
        check(
          JSON.stringify(await optionValues("effect")) === JSON.stringify(["effect-none", "effect-stardust"]),
          "D1：特效槽位只列已拥有（无 + 星尘）",
          JSON.stringify(await optionValues("effect")),
        );
        check(
          JSON.stringify(await optionValues("outfit")) === JSON.stringify(["outfit-uniform", "outfit-sailor"]),
          "D1：服装槽位只列已拥有（制服 + 水手服）",
          JSON.stringify(await optionValues("outfit")),
        );
        await page.selectOption('[data-testid="ai-pet-wardrobe-slot-outfit"]', "outfit-sailor");
        await page.selectOption('[data-testid="ai-pet-wardrobe-slot-effect"]', "effect-stardust");
        await page.locator('[data-testid="ai-pet-wardrobe-color-hair-night-purple"]').click();
        await page.locator('[data-testid="ai-pet-wardrobe-color-outfit-navy"]').click();
        await page.locator('[data-testid="ai-pet-wardrobe-color-effect-cyan"]').click();
        check(
          (await page.locator('[data-testid="ai-pet-wardrobe-color-hair-night-purple"]').getAttribute("aria-pressed")) === "true" &&
            (await page.locator('[data-testid="ai-pet-wardrobe-color-outfit-navy"]').getAttribute("aria-pressed")) === "true" &&
            (await page.locator('[data-testid="ai-pet-wardrobe-color-effect-cyan"]').getAttribute("aria-pressed")) === "true",
          "D1：三组调色盘可选中且 aria-pressed 正确",
        );
        check(
          (await page.locator('[data-testid="ai-pet-wardrobe-name"]').getAttribute("maxlength")) === "20",
          "D1：设计名称输入 maxlength=20",
        );
        await page.locator('[data-testid="ai-pet-wardrobe-name"]').fill("");
        check(
          await page.locator('[data-testid="ai-pet-wardrobe-save"]').isDisabled(),
          "D1：空名称时保存按钮禁用",
        );
        await page.locator('[data-testid="ai-pet-wardrobe-name"]').fill("我的设计");
        await page.locator('[data-testid="ai-pet-wardrobe-save"]').click();
        await waitUntil(
          async () => {
            const state = await cosmeticsState(loginChen.token);
            return state.customDesigns?.length === 1;
          },
          { timeout: 10000, label: "服务端 customDesigns=1" },
        );
        const state = await cosmeticsState(loginChen.token);
        check(
          state.customDesigns?.length === 1 && state.customDesigns[0].name === "我的设计",
          "D1：保存设计后服务端 customDesigns=1 且名称正确",
          JSON.stringify(state.customDesigns),
        );
        check(
          state.customDesigns[0].look.outfit === "outfit-sailor" &&
            state.customDesigns[0].look.colors.hair === "#3b2a6b" &&
            state.customDesigns[0].look.colors.effect === "#7bdff2",
          "D1：设计里保存了槽位 + 自定义颜色",
          JSON.stringify(state.customDesigns[0].look),
        );
        const dbDesigns = dbPetLook(loginChen.user.id)?.custom;
        check(Array.isArray(dbDesigns) && dbDesigns.length === 1, "D1：DB pet_look.custom_json 持久化设计", JSON.stringify(dbDesigns?.length));
        await snap(page, "wardrobe-design.png");
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    await section("D2. 我的收藏：试穿 / 穿上 / 删除", async () => {
      const page = await openApp(browser, {
        token: loginChen.token,
        userId: loginChen.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-favorites",
      });
      try {
        await openWardrobeFromCard(page);
        await wardrobeTab(page, "favorites");
        const designState = await cosmeticsState(loginChen.token);
        const designId = designState.customDesigns[0].id;
        check(
          (await page.locator(`[data-testid="ai-pet-wardrobe-design-${designId}"]`).count()) === 1,
          "D2：收藏里出现刚保存的设计卡",
        );
        await page.locator(`[data-testid="ai-pet-wardrobe-design-try-${designId}"]`).click();
        await page.waitForTimeout(300);
        const tryAttrs = await readCosmeticsDom(page, ".ai-wardrobe-preview-stage");
        check(
          tryAttrs.front?.outfit === "outfit-sailor" && tryAttrs.front?.headwear === "headwear-bow",
          "D2：试穿设计只改左侧预览（outfit/headwear 生效）",
          JSON.stringify(tryAttrs.front),
        );
        await snap(page, "wardrobe-favorites.png");
        await page.locator(`[data-testid="ai-pet-wardrobe-design-wear-${designId}"]`).click();
        await waitUntil(
          async () => {
            const state = await cosmeticsState(loginChen.token);
            return state.look?.outfit === "outfit-sailor" && state.look?.colors?.hair === "#3b2a6b";
          },
          { timeout: 10000, label: "穿上设计" },
        );
        check(true, "D2：点「穿上」后服务端 Look = 设计 Look");
        await page.locator(`[data-testid="ai-pet-wardrobe-design-delete-${designId}"]`).click();
        await waitUntil(
          async () => {
            const state = await cosmeticsState(loginChen.token);
            return state.customDesigns?.length === 0;
          },
          { timeout: 10000, label: "删除设计" },
        );
        check(true, "D2：删除设计后服务端 customDesigns=0");
        check(
          (await page.locator(`[data-testid="ai-pet-wardrobe-design-${designId}"]`).count()) === 0,
          "D2：删除后收藏卡从 UI 消失",
        );
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    await section("D3. customDesigns 服务端边界：最多 8 套 / 名称 1–20 字", async () => {
      const makeDesign = (index, name) => ({
        id: `design-bound-${index}`,
        name,
        look: sixSlotLook,
        createdAt: Date.now() + index,
      });
      const nine = Array.from({ length: 9 }, (_, index) => makeDesign(index, `边界设计${index + 1}`));
      const capped = await saveLookApi(loginChen.token, sixSlotLook, nine);
      check(
        capped.status === 200 && capped.data?.customDesigns?.length === 8,
        "D3：提交 9 套设计 → 服务端只保留 8 套",
        JSON.stringify({ status: capped.status, count: capped.data?.customDesigns?.length }),
      );
      const edgeInput = [
        makeDesign(0, ""),
        makeDesign(1, "一字"),
        makeDesign(2, "超".repeat(21)),
        makeDesign(3, "二".repeat(20)),
        makeDesign(4, "三".repeat(19)),
      ];
      const edge = await saveLookApi(loginChen.token, sixSlotLook, edgeInput);
      const names = (edge.data?.customDesigns ?? []).map((design) => design.name);
      check(
        edge.status === 200 && names.length === 4,
        "D3：空名称设计被服务端丢弃（1–20 字边界）",
        JSON.stringify(names),
      );
      check(
        names.includes("一字") && names.includes("二".repeat(20)) && names.some((name) => Array.from(name).length === 20),
        "D3：1 字 / 20 字名称保留，21 字被截到 20 字",
        JSON.stringify(names.map((name) => Array.from(name).length)),
      );
      const dbDesigns = dbPetLook(loginChen.user.id)?.custom;
      check(Array.isArray(dbDesigns) && dbDesigns.length === 4, "D3：DB 持久化边界设计", JSON.stringify(dbDesigns?.length));
    });

    await section("D4. 收藏上限 8 套：第 9 套保存被拒并提示", async () => {
      const eightDesigns = Array.from({ length: 8 }, (_, index) => ({
        id: `design-limit-${index}`,
        name: `上限设计${index + 1}`,
        look: sixSlotLook,
        createdAt: Date.now() + index,
      }));
      const seeded = await saveLookApi(loginChen.token, sixSlotLook, eightDesigns);
      check(
        seeded.status === 200 && seeded.data?.customDesigns?.length === 8,
        "D4：服务端预置 8 套设计成功",
        JSON.stringify({ status: seeded.status, count: seeded.data?.customDesigns?.length }),
      );
      const page = await openApp(browser, {
        token: loginChen.token,
        userId: loginChen.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-limit",
      });
      try {
        await openWardrobeFromCard(page);
        await wardrobeTab(page, "favorites");
        const designCount = await page.locator('[data-testid^="ai-pet-wardrobe-design-try-"]').count();
        check(designCount === 8, "D4：收藏显示 8 套设计", `count=${designCount}`);
        await wardrobeTab(page, "design");
        const hintText = (await page.locator(".ai-wardrobe-design-hint").first().textContent().catch(() => "")) ?? "";
        check(/8\s*\/\s*8/.test(hintText), "D4：设计页提示「已存 8/8 套」", hintText.slice(0, 80));
        await page.locator('[data-testid="ai-pet-wardrobe-name"]').fill("第九套");
        await page.locator('[data-testid="ai-pet-wardrobe-save"]').click();
        const limitToast = await waitUntil(
          async () => {
            const text = (await page.textContent("body").catch(() => "")) ?? "";
            return /最多存\s*8\s*套/.test(text) ? text : null;
          },
          { timeout: 6000, label: "上限提示" },
        ).catch(() => null);
        check(Boolean(limitToast), "D4：第 9 套保存被拒，提示「最多存 8 套」");
        const after = await cosmeticsState(loginChen.token);
        check(after.customDesigns.length === 8, "D4：服务端仍为 8 套（未新增）", `count=${after.customDesigns.length}`);
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    // =======================================================================
    // E. 视觉：340px 预览 / 特效不遮眼 / compact 无粒子
    // =======================================================================
    await section("E1. 340px 预览：outfits / wings / stardust 可见变化", async () => {
      const page = await openApp(browser, {
        token: loginChen.token,
        userId: loginChen.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-visual",
        deviceScaleFactor: 2,
      });
      try {
        await openWardrobeFromCard(page);
        await wardrobeTab(page, "shop");
        const previewStage = ".ai-wardrobe-preview-stage .pet-mascot";
        const tryItem = async (itemId) => {
          await page.locator(`[data-testid="ai-pet-wardrobe-item-${itemId}"] .ai-wardrobe-item-try`).click();
          await page.waitForTimeout(350);
          return readCosmeticsDom(page, ".ai-wardrobe-preview-stage");
        };
        const sailor = await tryItem("outfit-sailor");
        check(sailor.front?.outfit === "outfit-sailor", "E1：试穿水手服 → 预览 front.outfit=sailor");
        check(await snapMascotAt(page, previewStage, 340, "wardrobe-340-sailor.png", "outfit-sailor · 340px"), "E1：水手服 340px 预览截图");
        const hoodie = await tryItem("outfit-hoodie");
        check(hoodie.front?.outfit === "outfit-hoodie", "E1：试穿奶油背带裙 → 预览 front.outfit=hoodie");
        check(await snapMascotAt(page, previewStage, 340, "wardrobe-340-hoodie.png", "outfit-hoodie · 340px"), "E1：背带裙 340px 预览截图");
        const stardress = await tryItem("outfit-stardress");
        check(stardress.front?.outfit === "outfit-stardress", "E1：试穿星夜礼服 → 预览 front.outfit=stardress");
        check(await snapMascotAt(page, previewStage, 340, "wardrobe-340-stardress.png", "outfit-stardress · 340px"), "E1：星夜礼服 340px 预览截图");
        const wings = await tryItem("back-bubble-wings");
        check(wings.back?.back === "back-bubble-wings", "E1：试穿泡泡翅膀 → 预览 back 层出现 wings");
        check(await snapMascotAt(page, previewStage, 340, "wardrobe-340-wings.png", "back-bubble-wings · 340px"), "E1：泡泡翅膀 340px 预览截图");
        const stardust = await tryItem("effect-stardust");
        check(
          stardust.front?.effect === "effect-stardust" && stardust.particleCount > 0,
          "E1：试穿星尘 → 预览出现特效粒子",
          JSON.stringify({ effect: stardust.front?.effect, particles: stardust.particleCount }),
        );
        check(await snapMascotAt(page, previewStage, 340, "wardrobe-340-stardust.png", "effect-stardust · 340px"), "E1：星尘 340px 预览截图");
        const eyeBoxes = await visibleBoxes(page, ".ai-wardrobe-preview-stage", [
          ".pet-eye-white",
          ".pet-wink",
          ".pet-eyes-open",
          ".pet-eyes-wink",
        ]);
        const mouthBoxes = await visibleBoxes(page, ".ai-wardrobe-preview-stage", [".pet-mouths > *"]);
        const particleBoxes = await visibleBoxes(page, ".ai-wardrobe-preview-stage", [".pet-cos-particle"]);
        const eyeUnion = unionBoxes(eyeBoxes ?? []);
        const mouthUnion = unionBoxes(mouthBoxes ?? []);
        const overlaps = (particleBoxes ?? []).filter(
          (box) => boxesOverlap(box, eyeUnion) || boxesOverlap(box, mouthUnion),
        );
        check(
          Array.isArray(particleBoxes) && particleBoxes.length > 0 && overlaps.length === 0,
          "E1：星尘粒子不遮挡眼睛 / 嘴",
          JSON.stringify({ particles: particleBoxes?.length, overlapping: overlaps.length, eyeUnion, mouthUnion, sample: overlaps.slice(0, 3) }),
        );
        check(
          (await page.locator('[data-testid="ai-pet-wardrobe-panel"]').count()) === 1,
          "E1：视觉试穿期间面板保持打开",
        );
      } finally {
        await page.close().catch(() => undefined);
      }
    });

    // =======================================================================
    // F. 失败兜底：GET 500 → 保持缓存 look + 面板重试
    // =======================================================================
    await section("F1. GET /api/pet/cosmetics 500：缓存 look 不崩 + 面板重试恢复", async () => {
      const expectedErrors = [/Failed to load resource/i, /status of 500/i, /衣橱/];
      let cosmeticsGetCalls = 0;
      const page = await openApp(browser, {
        token: loginLin.token,
        userId: loginLin.user.id,
        petState: seedPetStateRoamOff(),
        voiceState: seedPetVoiceStateOff(),
        label: "wardrobe-failure",
        allowedErrorPatterns: expectedErrors,
        extraStorage: {
          [`${LOOK_CACHE_PREFIX}${loginLin.user.id}`]: JSON.stringify({
            v: 1,
            look: {
              outfit: "outfit-sailor",
              headwear: "headwear-bow",
              face: "face-none",
              back: "back-none",
              effect: "effect-stardust",
              aura: "aura-none",
              colors: { hair: "#1c2b4a", outfit: "#f7f5ef", effect: "#ffd166" },
            },
            updatedAt: Date.now(),
          }),
        },
        routeSetup: async (targetPage) => {
          await targetPage.route(/\/api\/pet\/cosmetics(\?|$)/, async (route) => {
            if (route.request().method() !== "GET") return route.fallback();
            cosmeticsGetCalls += 1;
            if (cosmeticsGetCalls <= 2) {
              await route.fulfill({
                status: 500,
                contentType: "application/json",
                body: JSON.stringify({ error: "模拟衣橱服务故障" }),
              });
              return;
            }
            await route.fallback();
          });
        },
      });
      try {
        const cached = await readCosmeticsDom(page);
        check(
          cached.front?.effect === "effect-stardust" && cached.front?.outfit === "outfit-sailor",
          "F1：GET 失败时宠物用本地缓存 look 渲染（不崩）",
          JSON.stringify(cached.front),
        );
        check((await page.locator(PET).count()) === 1, "F1：GET 失败后宠物仍在");
        await openCard(page);
        await page.locator(ENTRY_CARD).first().click();
        await page.waitForSelector(PANEL, { state: "visible", timeout: 8000 });
        await page.waitForSelector(RETRY, { state: "visible", timeout: 8000 });
        check(true, "F1：面板显示「衣橱没连上服务器」+ 重试按钮");
        await snap(page, "wardrobe-error-retry.png");
        await page.locator(RETRY).click();
        await waitUntil(
          async () => {
            const count = await page.locator('[data-testid^="ai-pet-wardrobe-item-"]').count();
            return count > 0;
          },
          { timeout: 12000, label: "重试后商品加载" },
        );
        check(
          (await page.locator(RETRY).count()) === 0 && (await readBalance(page)) !== null,
          "F1：点重试后恢复（错误条消失、余额/商品加载）",
        );
        check(cosmeticsGetCalls >= 2, "F1：重试确实重新请求 GET /api/pet/cosmetics", `calls=${cosmeticsGetCalls}`);
      } finally {
        await page.close().catch(() => undefined);
      }
    });
  } finally {
    await browser.close().catch(() => undefined);
  }

  // =======================================================================
  // 全局：unexpected pageerror / console.error
  // =======================================================================
  console.log("\nG. 全程 pageerror / console.error");
  check(errors.length === 0, "G：全程无 unexpected pageerror / console.error", errors.slice(0, 10).join(" | "));

  const report = {
    base: BASE,
    script: "scripts/test-ai-pet-wardrobe.mjs",
    checks: checks.length,
    failures: failures.length,
    passed: checks,
    failureDetails: failures,
    errors,
    notes,
    screenshots,
    shotsDir: SHOTS_DIR,
    fatalError: null,
  };
  console.log(`\n通过 ${checks.length} 项，失败 ${failures.length} 项`);
  if (failures.length) {
    console.log("\n失败明细：");
    for (const item of failures) console.log(`  - ${item}`);
  }
  console.log(`截图 ${screenshots.length} 张：${screenshots.map((file) => file.split("/").pop()).join(", ")}`);
  console.log("\nJSON 结果：");
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = failures.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error("FATAL", error);
  process.exitCode = 1;
});
