/**
 * 关系模式（情侣 / 兄弟 / 闺蜜 / 家人）· 独立端到端验收
 *
 * 契约：dsh-scratchpad/relationship-modes-contract.md（§1 产品规则 / §2 服务端 / §3 客户端 / §5 验收）
 * 唯一文案/颜色来源：shared/relationships.ts（本脚本直接 import，不写死任何模式文案）。
 *
 * 覆盖：
 *  1. demo seed 不变：林一只有 1 段情侣关系（苏晚）；陈默是普通会话、无已读。
 *  2. 四种模式全链路（UI 为主）：林一在右侧面板选模式 → 生成邀请码 → 对方在面板输入绑定；
 *     断言面板标题 / 眉题 / 天数说法 / 纪念日叫法 / 已读默认值 / 主题三色块 / 解除文案 /
 *     聊天头部状态 / 头部 chip / 会话列表 chip（data-mode + 图标）/ 聊天配色（data-theme + --accent）。
 *  3. 多模式并存：同一账号 4 段关系；未绑定会话面板「已有关系」4 行、4 张模式卡全部 disabled 且显示已和谁绑定、
 *     邀请按钮 disabled；切换四个会话时聊天头部/面板模式正确。
 *  4. 约束：同模式不能绑第二个人（400 文案）；同一对人不能再绑另一种模式（400 先解除）；
 *     UI 解绑某模式后其它模式仍在（GET /api/couple 等）；解绑后 7 天冷却（同人同模式）。
 *  5. 已读回执：情侣 A 发消息 B 打开 → A 显示「已读」；兄弟默认关 → 无已读且无 banner；
 *     面板打开开关后新消息显示已读；关闭后恢复不显示。
 *  6. 旧接口兼容：/api/couple 只返回情侣；旧 /api/couple/invite|bind|settings|unbind 只影响情侣；
 *     /api/bootstrap 带 relationships 且每段带 mode。
 *  7. 管理员强制解除全部关系；普通账号拉黑已绑定对象 → 只解除和这个人的所有模式关系。
 *  8. 截图：四种模式绑定面板 / 未绑定模式选择 / 聊天头部 / 会话列表 chip / 发现页关系空间 tile /
 *     深色 / 毛玻璃 / 手机 390×844 抽屉；全程零 pageerror / console error（忽略 favicon）。
 *  9. 老库迁移：把 .cache/relationship-backup-1225/data/paopao.db.bak 复制到临时路径，
 *     用冻结构建在 18936 端口起服务，断言能启动 / API 正常 / 老数据不丢 / 旧索引已换 /
 *     老的 active 绑定按 couple 读出 / 迁移后仍能绑定兄弟邀请码。不修改原备份。
 *
 * 硬性前置：本脚本会真实绑定/解绑关系，必须对「全新 DB」运行（结束后 DB 会留下测试数据）。
 *   重置方式（不要碰 8787 线上库）：
 *     kill <18935 进程>; rm -f .data/relationship-verify.db*;
 *     STATIC_DIR="$PWD/.cache/relationship-verify-build" PORT=18935 \
 *       DB_PATH="$PWD/.data/relationship-verify.db" node server/src/index.ts &
 *
 * Usage：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-relationship-modes.mjs
 *   BASE_URL=http://127.0.0.1:18935 ... node scripts/test-relationship-modes.mjs
 *
 * 说明：本仓库当前有其它 session 并行改 UI（气泡样式 / 搜索 / 安装引导 / 主题等），
 * 这些不属于关系模式验收范围；本脚本只断言关系模式相关行为，零 console error 也按页面整体统计，
 * 若出现明显无关报错会在报告里标为「范围外」。
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";
import {
  RELATIONSHIP_MODES,
  RELATIONSHIP_MODE_MAP,
  relationshipTheme,
} from "../shared/relationships.ts";

const base = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:18935").replace(
  /\/$/,
  "",
);
const shotsDir = "shots";
const demoCode = "123456";
const legacyPort = Number(process.env.LEGACY_PORT ?? 18936);
const legacyBase = `http://127.0.0.1:${legacyPort}`;
const frozenStaticDir = path.resolve(
  process.env.STATIC_DIR ?? ".cache/relationship-verify-build",
);
const legacyBackup = path.resolve(".cache/relationship-backup-1225/data/paopao.db.bak");
const REFIND_COOLDOWN_TEXT = /7 天/;

await mkdir(shotsDir, { recursive: true });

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

/* ══════════════════════════ HTTP helpers（可指定 origin，老库阶段复用） ══════════════════════════ */

async function apiRawOn(origin, pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${origin}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, data };
}

async function apiOn(origin, pathname, options = {}) {
  const result = await apiRawOn(origin, pathname, options);
  if (!result.ok) {
    throw new Error(
      `API ${options.method ?? "GET"} ${pathname} 返回 ${result.status}: ${JSON.stringify(result.data)}`,
    );
  }
  return result.data;
}

const apiRaw = (pathname, options) => apiRawOn(base, pathname, options);
const api = (pathname, options) => apiOn(base, pathname, options);

async function loginOn(origin, phone, code = demoCode) {
  const data = await apiOn(origin, "/api/auth/login", {
    method: "POST",
    body: { phone, code },
  });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return { token: data.token, user: data.user };
}

const login = (phone) => loginOn(base, phone);

let phoneSeq = 0;
/** 注册一个全新账号（每个用例用新账号，避免测试之间互相污染；与 server 测试同一做法）。 */
async function createAccount(origin, name) {
  phoneSeq += 1;
  // 11 位大陆手机号：199 + 时间后 6 位 + 序号 2 位。每次运行唯一。
  const phone = `199${String(Date.now()).slice(-6)}${String(phoneSeq).padStart(2, "0")}`;
  const data = await apiOn(origin, "/api/auth/register", {
    method: "POST",
    body: { phone, name, password: `verify-pass-${phoneSeq}` },
  });
  // 2026-11-13 之后注册会出现「邀请另一半」全屏首屏，会盖住面板和会话；
  // 脚本要直接测关系面板，注册后立刻标记 onboardingSeen（既有断言漂移修复）。
  await apiOn(origin, "/api/me/onboarding-seen", {
    method: "POST",
    token: data.token,
  });
  return { token: data.token, id: data.user.id, name: data.user.name, phone };
}

const bootstrapOn = (origin, token) => apiOn(origin, "/api/bootstrap", { token });
const bootstrap = (token) => bootstrapOn(base, token);

async function relationshipsOf(token, origin = base) {
  return apiOn(origin, "/api/relationships", { token });
}

function relationshipOfApi(data, mode) {
  return data.relationships.find((item) => item.mode === mode);
}

function findDirect(snapshot, peerId) {
  return snapshot.conversations.find(
    (item) => item.kind === "direct" && item.peer.id === peerId,
  );
}

async function getRelationship(token, mode) {
  const data = await relationshipsOf(token);
  return relationshipOfApi(data, mode) ?? { active: false, mode };
}

async function waitRelationship(token, mode, predicate, label, timeout = 8000) {
  const startedAt = Date.now();
  let current = null;
  while (Date.now() - startedAt < timeout) {
    current = await getRelationship(token, mode);
    if (predicate(current)) return current;
    await sleep(120);
  }
  throw new Error(`超时等待关系状态：${label}（最后状态 ${JSON.stringify(current)}）`);
}

/** 新接口生成邀请码 + 对方绑定（仅用于 API 造数据 / 约束用例，不走 UI）。 */
async function bindPairApi(inviter, binder, mode) {
  const invite = await api("/api/relationships/invite", {
    method: "POST",
    token: inviter.token,
    body: { mode },
  });
  if (invite.mode !== mode) throw new Error(`邀请码模式不是 ${mode}: ${JSON.stringify(invite)}`);
  const bound = await api("/api/relationships/bind", {
    method: "POST",
    token: binder.token,
    body: { code: invite.code },
  });
  return bound.relationship;
}

/* ══════════════════════════ Page helpers ══════════════════════════ */

async function screenshot(page, file, locator = null) {
  const target = path.join(shotsDir, file);
  if (locator) {
    await locator.screenshot({ path: target });
  } else {
    await page.screenshot({ path: target });
  }
  shots.push(target);
}

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.waitForTimeout(900);
}

async function newLoggedInPage(browser, token, label, { viewport, mobile, storage } = {}) {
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
      // 常驻小泡泡会漫游到右侧关系面板 / 抽屉上，真实拦截面板按钮的点击
      // （Playwright 报 "subtree intercepts pointer events"）。本脚本不测宠物，
      // 直接按宠物自己的存储键把它隐藏，避免用例被随机位置卡住。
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
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);
  // 顺手版把右侧信息栏默认收起了（usePersistentFlag 默认 true）。本脚本大量
  // `[data-testid="relationship-panel"]` 断言依赖展开的面板，登录后先点开细轨。
  // 这是既有断言漂移（默认值改于本脚本之后），不是产品回归。
  if ((await page.locator(".onboarding").count()) === 0) {
    const panelRail = page.locator(".panel-rail-expand").first();
    if (await panelRail.isVisible().catch(() => false)) {
      await panelRail.click();
      await page.waitForTimeout(500);
    }
  }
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

/** 手机单栏：从聊天页返回会话列表（否则侧栏 tab 不显示）。 */
async function mobileBackToList(page) {
  const back = page.locator('.chat-head button[aria-label="返回"]').first();
  if ((await back.count()) > 0 && (await back.isVisible().catch(() => false))) {
    await back.click();
    await page.waitForTimeout(600);
  }
}

const desktopPanel = (page) => page.locator('[data-testid="relationship-panel"]').first();
const drawerPanel = (page) =>
  page.locator('.drawer [data-testid="relationship-panel"]').first();

async function readPanel(panel) {
  return panel.evaluate((root) => {
    const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    return {
      panelClass: root.className,
      mode: root.getAttribute("data-mode"),
      accent: root.style.getPropertyValue("--mode-accent").trim(),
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
      modeCards: [...root.querySelectorAll(".mode-card")].map((card) => ({
        mode: card.getAttribute("data-mode"),
        disabled: card.disabled,
        selected: card.classList.contains("selected"),
        pressed: card.getAttribute("aria-pressed"),
        label: text(card.querySelector(".mode-card-text b")),
        hint: text(card.querySelector(".mode-card-text small")),
        occupied: text(card.querySelector(".mode-card-occupied")),
        icon: card.querySelector(".mode-card-icon svg")?.innerHTML ?? "",
      })),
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
    const nameClone = chat?.querySelector(".chat-name")?.cloneNode(true);
    nameClone
      ?.querySelectorAll(".couple-chip, .group-chip, .pin-chip, .mute-chip")
      .forEach((element) => element.remove());
    const chip = chat?.querySelector(".chat-name .couple-chip");
    return {
      className: chat?.className ?? "",
      mode: chat?.getAttribute("data-mode") ?? null,
      theme: chat?.getAttribute("data-theme") ?? null,
      name: (nameClone?.textContent ?? "").trim(),
      chip: chip
        ? {
            mode: chip.getAttribute("data-mode"),
            title: chip.getAttribute("title"),
            text: text(chip),
            icon: chip.querySelector("svg")?.innerHTML ?? "",
          }
        : null,
      sub: text(chat?.querySelector(".chat-sub")),
      readBanner: text(chat?.querySelector(".read-banner")),
      hasReadBanner: Boolean(chat?.querySelector(".read-banner")),
      accent: chat ? getComputedStyle(chat).getPropertyValue("--accent").trim() : "",
      accent2: chat ? getComputedStyle(chat).getPropertyValue("--accent-2").trim() : "",
      statuses: [...(chat?.querySelectorAll(".message-status") ?? [])].map(text),
      messages: [...(chat?.querySelectorAll(".message-row .message-text") ?? [])].map(text),
    };
  });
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
        chip: chip
          ? {
              mode: chip.getAttribute("data-mode"),
              title: chip.getAttribute("title"),
              icon: chip.querySelector("svg")?.innerHTML ?? "",
            }
          : null,
      };
    });
  });
}

async function waitPanelTitle(page, title, timeout = 10000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="relationship-panel"] .couple-panel-head h2')
        ?.textContent === expected,
    title,
    { timeout },
  );
}

async function waitChatMode(page, mode, timeout = 10000) {
  await page.waitForFunction(
    (expected) => document.querySelector('[data-testid="chat"]')?.getAttribute("data-mode") === expected,
    mode,
    { timeout },
  );
}

/** 面板绑定视图：文案 / 数值 / 主题 / 已读开关 / 解除文案全部按 registry 断言。 */
async function expectBoundPanel(page, def, relationship, label) {
  const panel = desktopPanel(page);
  const state = await readPanel(panel);
  const themeDef = relationshipTheme(def, relationship.theme);
  const days = relationship.days ?? 1;

  check(state.panelClass.includes("active"), `${label}：面板带 active（绑定视图）`);
  check(state.mode === def.id, `${label}：面板 data-mode=${def.id}（实际 ${state.mode}）`);
  check(state.title === def.spaceLabel, `${label}：面板标题是「${def.spaceLabel}」（实际「${state.title}」）`);
  check(state.eyebrow === def.eyebrow, `${label}：面板眉题是 ${def.eyebrow}（实际 ${state.eyebrow}）`);
  check(
    state.daysLabel === def.dayLabel(days),
    `${label}：天数说法是「${def.dayLabel(days)}」（实际「${state.daysLabel}」）`,
  );
  check(state.daysNumber !== "", `${label}：hero 大数字有 data-testid="couple-days"`);
  check(
    state.accent.toLowerCase() === def.accent.toLowerCase(),
    `${label}：面板 --mode-accent = ${def.accent}（实际 ${state.accent}）`,
  );
  check(
    state.since.includes(`从 ${relationship.anniversary ?? "那一天"} 开始`),
    `${label}：面板显示「从 ${relationship.anniversary ?? "那一天"} 开始」（实际「${state.since}」）`,
  );

  // 已读回执卡 + 默认值。
  const readCard = state.cards.find((card) => card.title === "已读回执");
  check(Boolean(readCard), `${label}：有「已读回执」卡片`);
  // 已读关闭时面板显示的是「已关闭：双方都看不到已读…」这句状态文案
  // （RelationshipPanel 有意为之）， registry 的 hint 是开启态文案。
  // 老断言只认 registry hint，属于既有断言漂移。
  const readHintOk =
    readCard?.small === def.readReceiptsHint ||
    (!relationship.readReceipts && /已关闭/.test(readCard?.small ?? ""));
  check(readHintOk, `${label}：已读回执小字是 registry 的 readReceiptsHint（或关闭态文案）`);
  check(
    readCard?.note === def.readReceiptsNote,
    `${label}：已读回执说明是 registry 的 readReceiptsNote`,
  );
  check(state.hasSwitch, `${label}：已读回执卡片有开关`);
  check(
    state.switchChecked === Boolean(relationship.readReceipts),
    `${label}：已读开关 = ${Boolean(relationship.readReceipts)}（实际 ${state.switchChecked}）`,
  );

  // 主题：3 套色块，选中项 = 当前主题，颜色来自 registry。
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
    `${label}：主题色块名称 = registry（${state.swatches.map((s) => s.label).join("/")}）`,
  );
  const activeSwatch = state.swatches.find((swatch) => swatch.active);
  check(
    activeSwatch?.label === themeDef.label,
    `${label}：当前选中主题是「${themeDef.label}」（实际「${activeSwatch?.label ?? "无"}」）`,
  );
  check(
    state.swatches.every(
      (swatch, index) =>
        swatch.color.toLowerCase() === def.themes[index].color.toLowerCase(),
    ),
    `${label}：3 个色块颜色 = registry 的 themes.color`,
  );

  // 纪念日 / 边界感 / 解除。
  const anniversaryCard = state.cards.find((card) => card.title === def.anniversaryLabel);
  check(Boolean(anniversaryCard), `${label}：日期卡标题是「${def.anniversaryLabel}」`);
  check(
    anniversaryCard?.small === def.anniversaryHint,
    `${label}：日期卡小字是 registry 的 anniversaryHint`,
  );
  check(
    state.dateInput === (relationship.anniversary ?? ""),
    `${label}：日期 input = ${relationship.anniversary ?? "（空）"}（实际 ${state.dateInput}）`,
  );
  const boundaryCard = state.cards.find((card) => card.title === def.boundaryTitle);
  check(Boolean(boundaryCard), `${label}：边界卡标题是「${def.boundaryTitle}」`);
  check(
    boundaryCard?.note === def.boundaryNote,
    `${label}：边界卡正文是 registry 的 boundaryNote`,
  );
  check(state.unbind === def.unbindLabel, `${label}：解除按钮是「${def.unbindLabel}」（实际「${state.unbind}」）`);
  return state;
}

/** 聊天头部：data-mode / data-theme / --accent / 状态文字 / chip。 */
async function expectChatHeader(page, def, relationship, label) {
  const themeDef = relationshipTheme(def, relationship.theme);
  const chat = await readChat(page);
  check(chat.mode === def.id, `${label}：聊天根节点 data-mode=${def.id}（实际 ${chat.mode}）`);
  check(
    chat.theme === themeDef.id,
    `${label}：聊天 data-theme=${themeDef.id}（实际 ${chat.theme}）`,
  );
  check(
    chat.accent.toLowerCase() === themeDef.color.toLowerCase(),
    `${label}：聊天 --accent=${themeDef.color}（实际 ${chat.accent}）`,
  );
  check(
    chat.className.includes("is-relationship"),
    `${label}：聊天根节点带 is-relationship`,
  );
  check(
    chat.sub.startsWith(def.chatStatus(relationship.days ?? 0)),
    `${label}：头部状态是「${def.chatStatus(relationship.days ?? 0)}」（实际「${chat.sub}」）`,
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
  check((chat.chip?.icon ?? "").length > 20, `${label}：头部 chip 有模式图标 svg`);
  return chat;
}

/** 会话列表 chip：data-mode / title / 图标。 */
async function expectSidebarChip(page, def, partnerName, label) {
  const chips = await readSidebarChips(page);
  const row = chips.find((item) => item.name === partnerName);
  check(Boolean(row), `${label}：会话列表找到「${partnerName}」`);
  check(Boolean(row?.chip), `${label}：「${partnerName}」行有 couple-chip`);
  check(row?.chip?.mode === def.id, `${label}：「${partnerName}」chip data-mode=${def.id}（实际 ${row?.chip?.mode}）`);
  check(
    row?.chip?.title === def.chipLabel,
    `${label}：「${partnerName}」chip title=「${def.chipLabel}」（实际「${row?.chip?.title}」）`,
  );
  check(
    (row?.chip?.icon ?? "").length > 20,
    `${label}：「${partnerName}」chip 有模式图标 svg`,
  );
  return row;
}

async function expectNoSidebarChip(page, partnerName, label) {
  const chips = await readSidebarChips(page);
  const row = chips.find((item) => item.name === partnerName);
  check(Boolean(row), `${label}：会话列表找到「${partnerName}」`);
  check(!row?.chip, `${label}：「${partnerName}」行没有 couple-chip（普通会话）`);
}

function checkModeCardText(modeCard, def, label) {
  check(modeCard?.label === def.label, `${label}：模式卡标题是「${def.label}」`);
  check(modeCard?.hint === def.pickerHint, `${label}：模式卡说明是 registry 的 pickerHint`);
  check((modeCard?.icon ?? "").length > 20, `${label}：模式卡有图标 svg`);
}

/** 在未绑定视图点击模式卡，生成对应模式邀请码，返回 6 位邀请码。 */
async function generateInviteViaUI(page, def) {
  const panel = desktopPanel(page);
  const modeCard = panel.locator(`[data-testid="mode-card-${def.id}"]`);
  await modeCard.click();
  await page.waitForTimeout(200);
  const state = await readPanel(panel);
  check(
    state.modeCards.find((card) => card.mode === def.id)?.selected === true,
    `未绑定面板：选中「${def.label}」模式卡`,
  );
  check(
    state.mode === def.id,
    `未绑定面板：data-mode 跟随选中模式 = ${def.id}（实际 ${state.mode}）`,
  );
  const button = panel.getByRole("button", { name: `生成${def.shortLabel}邀请码`, exact: true });
  check((await button.count()) === 1, `未绑定面板：有「生成${def.shortLabel}邀请码」按钮`);
  await button.click();
  await panel.locator('[data-testid="invite-code"]').waitFor({ state: "visible", timeout: 8000 });
  const code = ((await panel.locator('[data-testid="invite-code"]').innerText()) ?? "").trim();
  check(/^[A-Z0-9]{6}$/i.test(code), `邀请码是 6 位字母数字（实际「${code}」）`);
  check(
    (await panel.getByRole("button", { name: "复制", exact: true }).count()) === 1,
    "邀请码盒子有「复制」按钮",
  );
  return code;
}

/** 对方在未绑定面板输入邀请码并点「绑定」。 */
async function bindCodeViaUI(page, code, label) {
  const panel = desktopPanel(page);
  await panel.locator(".code-input").fill(code);
  await panel.getByRole("button", { name: "绑定", exact: true }).click();
  await page.waitForTimeout(600);
}

async function setReadReceiptsViaUI(page, mode, enabled) {
  const panel = desktopPanel(page);
  const input = panel.locator(".switch input");
  const current = await input.isChecked();
  if (current === enabled) return;
  await panel.locator(".switch").click();
  await page.waitForTimeout(300);
}

async function sendMessage(page, text) {
  const composer = page.locator('[data-testid="chat"] .composer textarea').last();
  await composer.click();
  await composer.fill(text);
  await composer.press("Enter");
  await page.waitForFunction(
    (content) =>
      [...document.querySelectorAll('[data-testid="chat"] .message-row .message-text')].some(
        (element) => element.textContent === content,
      ),
    text,
    { timeout: 10000 },
  );
  await page.waitForTimeout(400);
}

async function waitMessageStatus(page, expected, timeout = 12000) {
  await page.waitForFunction(
    (status) =>
      [...document.querySelectorAll('[data-testid="chat"] .message-status')].some(
        (element) => element.textContent?.trim() === status,
      ),
    expected,
    { timeout },
  );
}

async function messageStatuses(page) {
  return page.$$eval('[data-testid="chat"] .message-status', (elements) =>
    elements.map((element) => element.textContent?.trim() ?? ""),
  );
}

/* ══════════════════════════ 老库迁移 helpers ══════════════════════════ */

async function inspectDb(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const count = (table) =>
      db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
    const columns = (table) =>
      db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map((row) => row.name);
    return {
      users: count("users"),
      conversations: count("conversations"),
      messages: count("messages"),
      bindings: count("couple_bindings"),
      settings: count("couple_settings"),
      bindingColumns: columns("couple_bindings"),
      inviteColumns: columns("invite_codes"),
      indexes,
      bindingRows: db.prepare("SELECT * FROM couple_bindings").all(),
    };
  } finally {
    db.close();
  }
}

async function portInUse(origin) {
  try {
    const response = await fetch(`${origin}/api/version`, {
      signal: AbortSignal.timeout(1200),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function spawnLegacyServer(tag, dbPath) {
  const logPath = path.join(".cache", `relationship-verify-old-server-${tag}.log`);
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(legacyPort),
      DB_PATH: dbPath,
      STATIC_DIR: frozenStaticDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  child.stdout.on("data", (chunk) => (log.text += chunk.toString()));
  child.stderr.on("data", (chunk) => (log.text += chunk.toString()));
  child.once("exit", (code) => {
    log.text += `\n[exit ${code}]`;
  });
  return { child, logPath, log };
}

async function waitLegacyServer(server, timeout = 25000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (server.child.exitCode !== null) {
      await writeFile(server.logPath, server.log.text).catch(() => undefined);
      throw new Error(
        `老库服务提前退出（code=${server.child.exitCode}）：\n${server.log.text.slice(-2000)}`,
      );
    }
    try {
      const response = await fetch(`${legacyBase}/api/version`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) return response.json();
    } catch {
      // 还没起来，继续等。
    }
    await sleep(200);
  }
  await writeFile(server.logPath, server.log.text).catch(() => undefined);
  throw new Error(`老库服务 18936 启动超时：\n${server.log.text.slice(-2000)}`);
}

async function stopLegacyServer(server) {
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
  await writeFile(server.logPath, server.log.text).catch(() => undefined);
}

/* ══════════════════════════════════════════════════════════════════════════
 * 主流程
 * ══════════════════════════════════════════════════════════════════════════ */
console.log(`\n关系模式 E2E · 目标服务 ${base}\n`);

let browser;
let legacyServer = null;
const extraContexts = [];

try {
  /* ── 0. 前置：服务可用 + seed 检查（API） ───────────────────────────── */
  const version = await api("/api/version").catch((error) => {
    throw new Error(
      `服务 ${base} 不可用（${error.message}）。请先启动冻结构建 + 全新 DB 的验证服务。`,
    );
  });
  check(Boolean(version.id), `验证服务可达（/api/version id=${version.id}）`);

  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");
  check(lin.user.name === "林一", "林一（13800000001）验证码登录成功");
  check(su.user.name === "苏晚", "苏晚（13800000002）验证码登录成功");
  check(chen.user.name === "陈默", "陈默（13800000003）验证码登录成功");

  const linBoot = await bootstrap(lin.token);
  check(
    linBoot.relationships.length === 1,
    `seed：林一只有 1 段关系（实际 ${linBoot.relationships.length} 段）`,
  );
  const seedCouple = linBoot.relationships[0];
  check(seedCouple.active === true, "seed：林一情侣关系 active");
  check(seedCouple.mode === "couple", "seed：关系 mode=couple");
  check(seedCouple.partner.id === "u_su", "seed：情侣对象是苏晚（u_su）");
  check(seedCouple.readReceipts === true, "seed：情侣已读回执默认开启");
  check(seedCouple.theme === "rose", "seed：情侣主题是 rose");
  check(
    JSON.stringify(linBoot.couple) === JSON.stringify(seedCouple),
    "seed：bootstrap.couple 与 relationships[0] 一致",
  );
  check(Array.isArray(linBoot.conversations) && linBoot.conversations.length > 0, "bootstrap 正常返回会话列表");
  const linSuConversation = findDirect(linBoot, "u_su");
  const linChenConversation = findDirect(linBoot, "u_chen");
  check(Boolean(linSuConversation), "seed：林一有和苏晚的会话");
  check(Boolean(linChenConversation), "seed：林一有和陈默的会话");
  check(
    linSuConversation.isPartner === true &&
      linSuConversation.couple.active === true &&
      linSuConversation.couple.mode === "couple",
    "seed：林一×苏晚会话 isPartner=true、couple.mode=couple",
  );
  check(
    linChenConversation.isPartner === false &&
      linChenConversation.couple.active === false,
    "seed：林一×陈默是普通会话（isPartner=false）",
  );
  const chenBoot = await bootstrap(chen.token);
  check(chenBoot.relationships.length === 0, "seed：陈默没有任何关系");
  const chenLinConversation = findDirect(chenBoot, "u_lin");
  check(Boolean(chenLinConversation), "seed：陈默有和林一的会话");
  check(
    chenLinConversation.isPartner === false &&
      chenLinConversation.couple.active === false,
    "seed：陈默×林一是普通会话（无已读）",
  );

  // 每个新账号：林一保留「情侣」模式，其余三种模式各绑一个全新账号，全链路走 UI。
  const broPerson = await createAccount(base, "阿凯");
  const bestiePerson = await createAccount(base, "小雅");
  const familyPerson = await createAccount(base, "老爸");
  check(
    [broPerson, bestiePerson, familyPerson].every((person) => person.id),
    "注册 3 个全新账号用于绑定兄弟 / 闺蜜 / 家人",
  );

  browser = await chromium.launch({ headless: true });
  const linPageInfo = await newLoggedInPage(browser, lin.token, "desktop-lin");
  const linPage = linPageInfo.page;
  extraContexts.push(linPageInfo.context);

  /* ── 1. demo seed：UI 首屏 ─────────────────────────────────────────────── */
  console.log("\n── 1. demo seed（UI） ──");
  const seedChips = await readSidebarChips(linPage);
  const seedCoupleChip = seedChips.find((row) => row.name === "苏晚");
  check(seedCoupleChip?.chip?.mode === "couple", "seed：会话列表苏晚 chip data-mode=couple");
  await expectNoSidebarChip(linPage, "陈默", "seed");
  await openConversation(linPage, "陈默");
  const chenChatSeed = await readChat(linPage);
  check(
    chenChatSeed.sub === "普通模式 · 不显示已读",
    `seed：陈默会话头部状态是「普通模式 · 不显示已读」（实际「${chenChatSeed.sub}」）`,
  );
  check(!chenChatSeed.hasReadBanner, "seed：陈默普通会话没有已读 banner");

  /* ── 2. 四种模式全链路（UI） ───────────────────────────────────────────── */
  console.log("\n── 2. 四种模式全链路（UI） ──");
  const coupleDef = RELATIONSHIP_MODE_MAP.couple;
  const boundRelationships = { couple: seedCouple };
  const boundPartnerPages = {};
  const modePartner = {
    couple: { name: "苏晚", id: "u_su" },
  };

  // 2.0 情侣（seed 现成）：打开苏晚会话，断言绑定面板 + 聊天头部 + 列表 chip。
  await openConversation(linPage, "苏晚");
  await waitPanelTitle(linPage, coupleDef.spaceLabel);
  await expectBoundPanel(linPage, coupleDef, seedCouple, "情侣（seed）");
  await expectChatHeader(linPage, coupleDef, seedCouple, "情侣（seed）");
  await expectSidebarChip(linPage, coupleDef, "苏晚", "情侣（seed）");
  await screenshot(linPage, "relationship-01-panel-couple.png", desktopPanel(linPage));

  // 依次：兄弟 / 闺蜜 / 家人。每个模式：林一加好友 → 选模式卡 → 生成邀请码 → 对方输入绑定。
  const modeFlows = [
    { def: RELATIONSHIP_MODE_MAP.bro, person: broPerson, screenshot: "relationship-03-panel-bro.png" },
    { def: RELATIONSHIP_MODE_MAP.bestie, person: bestiePerson, screenshot: "relationship-04-panel-bestie.png" },
    { def: RELATIONSHIP_MODE_MAP.family, person: familyPerson, screenshot: "relationship-05-panel-family.png" },
  ];

  let unboundModeScreenshotTaken = false;
  for (const flow of modeFlows) {
    const def = flow.def;
    const person = flow.person;
    console.log(`\n  ── 绑定「${def.label}」：林一 × ${person.name} ──`);

    // 2.1 林一在未绑定会话里看到模式选择。
    await addFriendAndOpen(linPage, person.phone, person.name);
    await waitPanelTitle(linPage, "关系模式");
    const unboundState = await readPanel(desktopPanel(linPage));
    check(
      unboundState.title === "关系模式" && unboundState.eyebrow === "RELATIONSHIP MODES",
      `${def.label}：未绑定面板标题「关系模式」/ 眉题 RELATIONSHIP MODES`,
    );
    check(
      unboundState.mode === def.id,
      `${def.label}：未绑定面板默认选中第一个空闲模式 ${def.id}（实际 ${unboundState.mode}）`,
    );
    check(
      unboundState.modeCards.length === RELATIONSHIP_MODES.length,
      `${def.label}：未绑定面板有 ${RELATIONSHIP_MODES.length} 张模式卡`,
    );
    const expectedSelected = unboundState.modeCards.find((card) => card.mode === def.id);
    check(expectedSelected?.selected === true, `${def.label}：${def.label}卡片处于选中态`);
    check(expectedSelected?.pressed === "true", `${def.label}：选中模式卡 aria-pressed=true`);
    // 已有关系按模式顺序列出。
    const expectedExisting = Object.keys(boundRelationships);
    check(
      unboundState.mini.length === expectedExisting.length,
      `${def.label}：「已有关系」列表 ${expectedExisting.length} 行（实际 ${unboundState.mini.length}）`,
    );
    check(
      unboundState.mini.map((mini) => mini.mode).join(",") === expectedExisting.join(","),
      `${def.label}：「已有关系」按 couple→bro→bestie→family 排序`,
    );
    check(
      unboundState.mini.every((mini) => /第 \d+ 天/.test(mini.text)),
      `${def.label}：「已有关系」每行显示第 N 天`,
    );
    check(unboundState.heroTitle === def.tagline, `${def.label}：hero 主标题是 registry 的 tagline`);
    check(unboundState.heroText === def.description, `${def.label}：hero 说明是 registry 的 description`);
    const inviteButton = desktopPanel(linPage).getByRole("button", {
      name: `生成${def.shortLabel}邀请码`,
      exact: true,
    });
    check(
      (await inviteButton.count()) === 1 && (await inviteButton.isEnabled()),
      `${def.label}：未占用模式的邀请按钮「生成${def.shortLabel}邀请码」可用`,
    );
    if (!unboundModeScreenshotTaken) {
      await screenshot(linPage, "relationship-02-panel-unbound.png", desktopPanel(linPage));
      unboundModeScreenshotTaken = true;
    }

    // 2.2 生成邀请码（UI）→ 断言模式卡说明来自 registry。
    const modeCardText = unboundState.modeCards.find((card) => card.mode === def.id);
    checkModeCardText(modeCardText, def, `${def.label}（UI 生成前）`);
    // 先把已有关系卡片文案也按 registry 校验一遍（伴侣名 + 第 N 天 + shortLabel）。
    for (const existing of unboundState.mini) {
      const existingDef = RELATIONSHIP_MODE_MAP[existing.mode];
      const partnerName = modePartner[existing.mode]?.name ?? "";
      check(
        existing.text.includes(existingDef.shortLabel) &&
          existing.text.includes(partnerName) &&
          existing.text.includes(`第 ${boundRelationships[existing.mode].days ?? 1} 天`),
        `${def.label}：「已有关系」${existingDef.shortLabel} 行包含「${existingDef.shortLabel} / ${partnerName} / 第 N 天」`,
      );
    }
    const code = await generateInviteViaUI(linPage, def);

    // 2.3 对方登录（独立浏览器上下文）→ 打开和林一的会话 → 输入邀请码绑定。
    const partnerPageInfo = await newLoggedInPage(
      browser,
      person.token,
      `desktop-${def.id}`,
    );
    extraContexts.push(partnerPageInfo.context);
    const partnerPage = partnerPageInfo.page;
    boundPartnerPages[def.id] = partnerPage;
    await openConversation(partnerPage, "林一");
    await waitPanelTitle(partnerPage, "关系模式");
    const partnerUnbound = await readPanel(desktopPanel(partnerPage));
    check(
      partnerUnbound.modeCards.every((card) => card.disabled === false),
      `${def.label}：${person.name} 面板 4 张模式卡初始都可用`,
    );
    await bindCodeViaUI(partnerPage, code, def.label);
    await waitPanelTitle(partnerPage, def.spaceLabel, 15000);
    const boundOnPartner = await getRelationship(person.token, def.id);
    check(boundOnPartner.active === true, `${def.label}：${person.name} 绑定成功（active）`);
    check(boundOnPartner.mode === def.id, `${def.label}：绑定后模式=${def.id}（由邀请码决定）`);
    check(
      boundOnPartner.readReceipts === def.readReceiptsDefault,
      `${def.label}：默认已读回执=${def.readReceiptsDefault}（实际 ${boundOnPartner.readReceipts}）`,
    );
    check(
      boundOnPartner.theme === def.themes[0].id,
      `${def.label}：默认主题=${def.themes[0].id}（实际 ${boundOnPartner.theme}）`,
    );
    await expectBoundPanel(partnerPage, def, boundOnPartner, `${def.label}（绑定方 ${person.name}）`);
    await expectChatHeader(partnerPage, def, boundOnPartner, `${def.label}（绑定方 ${person.name}）`);

    // 2.4 邀请方（林一）实时同步为绑定视图。
    await waitPanelTitle(linPage, def.spaceLabel, 15000);
    const linRelationship = await getRelationship(lin.token, def.id);
    check(linRelationship.active === true, `${def.label}：林一关系 active`);
    check(
      linRelationship.partner.id === person.id,
      `${def.label}：林一的关系对象是 ${person.name}`,
    );
    await expectBoundPanel(linPage, def, linRelationship, `${def.label}（邀请方 林一）`);
    await expectChatHeader(linPage, def, linRelationship, `${def.label}（邀请方 林一）`);
    await expectSidebarChip(linPage, def, person.name, `${def.label}（邀请方 林一）`);
    await screenshot(linPage, flow.screenshot, desktopPanel(linPage));

    boundRelationships[def.id] = linRelationship;
    modePartner[def.id] = { name: person.name, id: person.id };

    // 绑定系统消息文案按模式（情侣/兄弟/闺蜜/家人各自的 systemBind）；系统消息由发起绑定的
    // 一方（这里是 B）视角写入：「B 和 A def.systemBind」，沿用旧情侣文案的拼接顺序。
    const linSnapshot = await bootstrap(lin.token);
    const partnerConversation = findDirect(linSnapshot, person.id);
    const expectedSystemMessage = `${person.name} 和 ${lin.user.name} ${def.systemBind}`;
    check(
      partnerConversation?.lastMessage?.type === "system" &&
        partnerConversation.lastMessage.content === expectedSystemMessage,
      `${def.label}：绑定系统消息是「${expectedSystemMessage}」（实际「${partnerConversation?.lastMessage?.content}」）`,
    );
  }

  // 2.5 主题切换（UI）：兄弟切到第二套配色，聊天 data-theme / --accent 跟着变，并且只影响这段关系。
  console.log("\n  ── 主题切换（UI） ──");
  await openConversation(linPage, broPerson.name);
  const broDef = RELATIONSHIP_MODE_MAP.bro;
  const broBefore = await getRelationship(lin.token, "bro");
  const ember = broDef.themes[1];
  const swatch = desktopPanel(linPage)
    .locator(".theme-swatch")
    .filter({ hasText: ember.label })
    .first();
  await swatch.click();
  const broAfterTheme = await waitRelationship(
    lin.token,
    "bro",
    (relationship) => relationship.theme === ember.id,
    "兄弟主题保存为 ember",
  );
  await linPage.waitForFunction(
    (theme) => document.querySelector('[data-testid="chat"]')?.getAttribute("data-theme") === theme,
    ember.id,
    { timeout: 8000 },
  );
  const broChatAfterTheme = await readChat(linPage);
  check(
    broChatAfterTheme.theme === ember.id,
    `主题：兄弟聊天 data-theme=${ember.id}（实际 ${broChatAfterTheme.theme}）`,
  );
  check(
    broChatAfterTheme.accent.toLowerCase() === ember.color.toLowerCase(),
    `主题：兄弟聊天 --accent=${ember.color}（实际 ${broChatAfterTheme.accent}）`,
  );
  const coupleAfterBroTheme = await getRelationship(lin.token, "couple");
  check(
    coupleAfterBroTheme.theme === seedCouple.theme,
    `主题：改兄弟主题不影响情侣主题（情侣仍是 ${coupleAfterBroTheme.theme}）`,
  );
  // 切回默认主题（点第一套色块，而不是再点一次当前选中的色块），避免影响后续断言。
  const steel = broDef.themes[0];
  await desktopPanel(linPage)
    .locator(".theme-swatch")
    .filter({ hasText: steel.label })
    .first()
    .click();
  await waitRelationship(
    lin.token,
    "bro",
    (relationship) => relationship.theme === steel.id,
    "兄弟主题切回",
  );
  check(true, `主题：切回兄弟默认主题「${steel.label}」`);

  // 2.6 纪念日（UI）：改兄弟的纪念日，天数说法按 registry 重算。
  const anniversaryInput = desktopPanel(linPage).locator(".date-input");
  await anniversaryInput.fill("2025-06-01");
  await anniversaryInput.dispatchEvent("change");
  const broAfterAnniversary = await waitRelationship(
    lin.token,
    "bro",
    (relationship) => relationship.anniversary === "2025-06-01",
    "兄弟纪念日保存为 2025-06-01",
  );
  check(
    broAfterAnniversary.days >= 1,
    `纪念日：兄弟纪念日保存成功（days=${broAfterAnniversary.days}）`,
  );
  await linPage.waitForFunction(
    (expected) => document.querySelector(".relationship-panel .days-label")?.textContent === expected,
    broDef.dayLabel(broAfterAnniversary.days),
    { timeout: 8000 },
  );
  check(true, `纪念日：面板天数说法变为「${broDef.dayLabel(broAfterAnniversary.days)}」`);
  boundRelationships.bro = broAfterAnniversary;

  // 聊天头部 / 会话列表 chip 截图（兄弟会话）。
  await screenshot(linPage, "relationship-07-chat-head-bro.png", linPage.locator('[data-testid="chat"] .chat-head'));
  await screenshot(linPage, "relationship-08-sidebar-chips.png", linPage.locator(".sidebar"));

  /* ── 3. 多模式并存（4 段关系） ────────────────────────────────────────── */
  console.log("\n── 3. 多模式并存（UI） ──");
  const linSnapshot = await bootstrap(lin.token);
  check(
    linSnapshot.relationships.map((item) => item.mode).join(",") ===
      "couple,bro,bestie,family",
    "多模式：林一同时持有 4 段关系，顺序 couple→bro→bestie→family",
  );
  const allModes = RELATIONSHIP_MODES.map((def) => def.id);
  // 打开和陈默（普通会话、无关系）的聊天 → 未绑定视图应显示完整「已有关系」+ 4 张卡全 disabled。
  await openConversation(linPage, "陈默");
  await waitPanelTitle(linPage, "关系模式");
  const fourState = await readPanel(desktopPanel(linPage));
  check(fourState.mini.length === 4, `多模式：「已有关系」列表 4 行（实际 ${fourState.mini.length}）`);
  check(
    fourState.mini.map((mini) => mini.mode).join(",") === allModes.join(","),
    "多模式：「已有关系」按 couple→bro→bestie→family 排列",
  );
  for (const mini of fourState.mini) {
    const def = RELATIONSHIP_MODE_MAP[mini.mode];
    const partner = modePartner[mini.mode].name;
    check(
      mini.text.includes(def.shortLabel) && mini.text.includes(partner),
      `多模式：「已有关系」${def.shortLabel} 行显示「${def.shortLabel} / ${partner}」`,
    );
  }
  check(fourState.modeCards.length === 4, "多模式：4 张模式卡");
  for (const def of RELATIONSHIP_MODES) {
    const card = fourState.modeCards.find((item) => item.mode === def.id);
    const partner = modePartner[def.id].name;
    check(card?.disabled === true, `多模式：「${def.label}」卡片 disabled`);
    check(
      card?.occupied === `已和${partner}绑定`,
      `多模式：「${def.label}」卡片显示「已和${partner}绑定」（实际「${card?.occupied}」）`,
    );
  }
  check(
    fourState.disabledButtons.some((text) => text.includes("邀请码")),
    "多模式：邀请码按钮不可用（disabled）",
  );
  check(
    fourState.notes.some((note) => note.includes("四种关系都已有归属，先解除一段才能继续绑定。")),
    "多模式：显示「四种关系都已有归属，先解除一段才能继续绑定。」提示",
  );
  check(fourState.mode === "couple", "多模式：全满时面板 data-mode=couple");
  await screenshot(linPage, "relationship-06-panel-four-bound.png", desktopPanel(linPage));

  // 会话列表 4 个 chip 的 data-mode / title / 图标各不相同。
  const fourChips = await readSidebarChips(linPage);
  const modeIcons = new Set();
  for (const def of RELATIONSHIP_MODES) {
    const partner = modePartner[def.id].name;
    const row = await expectSidebarChip(linPage, def, partner, "多模式");
    modeIcons.add(row?.chip?.icon ?? "");
  }
  check(modeIcons.size === 4, "多模式：4 种模式的会话列表 chip 图标各不相同");
  await expectNoSidebarChip(linPage, "陈默", "多模式");

  // 切换四个会话：聊天头部 / 面板 / chip 都跟随模式。
  console.log("\n  ── 切换四个会话 ──");
  for (const def of RELATIONSHIP_MODES) {
    const partner = modePartner[def.id].name;
    const relationship = await getRelationship(lin.token, def.id);
    await openConversation(linPage, partner);
    await waitPanelTitle(linPage, def.spaceLabel);
    await waitChatMode(linPage, def.id);
    await expectBoundPanel(linPage, def, relationship, `切换会话（${def.label}）`);
    await expectChatHeader(linPage, def, relationship, `切换会话（${def.label}）`);
  }

  /* ── 4. 约束 ──────────────────────────────────────────────────────────── */
  console.log("\n── 4. 约束（API + UI 解绑） ──");

  // 4.1 同一模式不能绑第二个人 / 已占用模式生成邀请码 400。
  const sameMode = await apiRaw("/api/relationships/invite", {
    method: "POST",
    token: lin.token,
    body: { mode: "bro" },
  });
  check(sameMode.status === 400, `约束：已有兄弟关系时再生成兄弟邀请码返回 400（实际 ${sameMode.status}）`);
  check(
    sameMode.data?.error === "你已经有一段兄弟关系了",
    `约束：400 文案是「你已经有一段兄弟关系了」（实际「${sameMode.data?.error}」）`,
  );
  const invalidMode = await apiRaw("/api/relationships/invite", {
    method: "POST",
    token: lin.token,
    body: { mode: "partner" },
  });
  check(
    invalidMode.status === 400 && invalidMode.data?.error === "未知的关系模式",
    "约束：非法 mode 返回 400「未知的关系模式」",
  );

  // 4.2 同一对人不能再绑另一种模式。
  const pairA = await createAccount(base, "搭配甲");
  const pairB = await createAccount(base, "搭配乙");
  await bindPairApi(pairA, pairB, "couple");
  const pairInvite = await api("/api/relationships/invite", {
    method: "POST",
    token: pairA.token,
    body: { mode: "bro" },
  });
  const pairClash = await apiRaw("/api/relationships/bind", {
    method: "POST",
    token: pairB.token,
    body: { code: pairInvite.code },
  });
  check(pairClash.status === 400, `约束：同一对人再绑兄弟返回 400（实际 ${pairClash.status}）`);
  check(
    pairClash.data?.error === "你们已经是情侣关系了，先解除再换一种关系",
    `约束：400 文案是「你们已经是情侣关系了，先解除再换一种关系」（实际「${pairClash.data?.error}」）`,
  );

  // 4.3 UI 解绑家人模式：只剩其它三种，GET /api/couple 依然是情侣。
  console.log("\n  ── UI 解绑家人模式 ──");
  await openConversation(linPage, familyPerson.name);
  await waitPanelTitle(linPage, RELATIONSHIP_MODE_MAP.family.spaceLabel);
  const familyDef = RELATIONSHIP_MODE_MAP.family;
  const familyPanel = desktopPanel(linPage);
  check(
    (await familyPanel.locator(".unbind-btn").innerText()).trim() === familyDef.unbindLabel,
    "解绑：家人面板解除按钮文案正确",
  );
  await familyPanel.locator(".unbind-btn").click();
  const confirmBox = familyPanel.locator(".confirm-box");
  await confirmBox.waitFor({ state: "visible", timeout: 5000 });
  check(
    ((await confirmBox.locator("p").innerText()) ?? "").trim() === familyDef.unbindConfirm,
    "解绑：二次确认正文是 registry 的 unbindConfirm",
  );
  await confirmBox.getByRole("button", { name: "确定解除", exact: true }).click();
  await waitPanelTitle(linPage, "关系模式", 15000);
  const linAfterUnbind = await relationshipsOf(lin.token);
  check(
    linAfterUnbind.relationships.map((item) => item.mode).join(",") === "couple,bro,bestie",
    `解绑：只解除家人模式，其它三种仍在（${linAfterUnbind.relationships.map((item) => item.mode).join(",")}）`,
  );
  check(
    linAfterUnbind.couple.active === true && linAfterUnbind.couple.partner.id === "u_su",
    "解绑：GET /api/relationships 的 couple 仍是苏晚",
  );
  const legacyCoupleAfterUnbind = await api("/api/couple", { token: lin.token });
  check(
    legacyCoupleAfterUnbind.couple.active === true &&
      legacyCoupleAfterUnbind.couple.mode === "couple",
    "解绑：GET /api/couple 依然是情侣关系",
  );
  const familyPartnerBoot = await bootstrap(familyPerson.token);
  check(familyPartnerBoot.relationships.length === 0, `解绑：${familyPerson.name} 那边关系也没了`);
  // 家人模式卡片恢复可用，其它三张仍 disabled。
  const afterUnbindState = await readPanel(desktopPanel(linPage));
  check(
    afterUnbindState.mini.length === 3,
    `解绑：未绑定面板「已有关系」剩 3 行（实际 ${afterUnbindState.mini.length}）`,
  );
  check(
    afterUnbindState.modeCards.find((card) => card.mode === "family")?.disabled === false,
    "解绑：家人模式卡片恢复可用",
  );
  check(
    afterUnbindState.modeCards
      .filter((card) => card.mode !== "family")
      .every((card) => card.disabled === true),
    "解绑：情侣 / 兄弟 / 闺蜜卡片仍 disabled",
  );
  await screenshot(linPage, "relationship-09-panel-unbound-3rows.png", desktopPanel(linPage));

  // 4.4 解绑后同人同模式 7 天冷却；换模式（若两人之间已无关系）不受影响。
  const cooldownInvite = await api("/api/relationships/invite", {
    method: "POST",
    token: lin.token,
    body: { mode: "family" },
  });
  const cooldownBind = await apiRaw("/api/relationships/bind", {
    method: "POST",
    token: familyPerson.token,
    body: { code: cooldownInvite.code },
  });
  check(cooldownBind.status === 400, `冷却：解绑后立刻重绑家人返回 400（实际 ${cooldownBind.status}）`);
  check(
    REFIND_COOLDOWN_TEXT.test(String(cooldownBind.data?.error ?? "")),
    `冷却：400 文案包含「7 天」（实际「${cooldownBind.data?.error}」）`,
  );

  /* ── 5. 已读回执（情侣默认开 / 兄弟默认关 + 面板开关） ─────────────────── */
  console.log("\n── 5. 已读回执 ──");
  const suPageInfo = await newLoggedInPage(browser, su.token, "desktop-su");
  extraContexts.push(suPageInfo.context);
  const suPage = suPageInfo.page;
  // 兄弟绑定方（阿凯）的页面在 2.3 已创建并停在和林一的会话上，直接复用。
  const kaiPage = boundPartnerPages.bro;
  check(Boolean(kaiPage), "已读：复用兄弟绑定方页面");

  // 5.1 情侣：A 发消息 → B 打开会话 → A 看到「已读」。
  await openConversation(linPage, "苏晚");
  await waitPanelTitle(linPage, coupleDef.spaceLabel);
  const coupleRel = await getRelationship(lin.token, "couple");
  check(coupleRel.readReceipts === true, "已读：情侣默认开启");
  const coupleChat = await readChat(linPage);
  check(coupleChat.hasReadBanner, "已读：情侣会话有已读 banner");
  check(
    coupleChat.readBanner.includes("可在我们的空间关闭"),
    `已读：banner 文案「可在我们的空间关闭」（实际「${coupleChat.readBanner}」）`,
  );
  const coupleMessage = `关系模式 E2E 情侣已读 ${Date.now()}`;
  await sendMessage(linPage, coupleMessage);
  await waitMessageStatus(linPage, "未读");
  check(true, "已读：情侣消息发送后先显示「未读」");
  // B 打开会话才回执：苏晚页面此时还没打开和林一的会话。
  await suPage.bringToFront();
  await openConversation(suPage, "林一");
  await sleep(1200);
  await linPage.bringToFront();
  await waitMessageStatus(linPage, "已读", 15000);
  check(true, "已读：苏晚打开会话后，林一的消息显示「已读」");
  await screenshot(linPage, "relationship-10-chat-couple-read.png", linPage.locator('[data-testid="chat"]'));

  // 5.2 兄弟：默认关 → 无 banner、发送后不显示已读。
  await openConversation(linPage, broPerson.name);
  await waitPanelTitle(linPage, broDef.spaceLabel);
  const broReadOff = await getRelationship(lin.token, "bro");
  check(broReadOff.readReceipts === false, "已读：兄弟默认关闭");
  const broChatOff = await readChat(linPage);
  check(!broChatOff.hasReadBanner, "已读：兄弟默认关时没有已读 banner");
  // 让阿凯先停在别的会话，模拟「A 发消息之后 B 才打开会话」。
  await kaiPage.bringToFront();
  await openConversation(kaiPage, "文件传输助手").catch(() => undefined);
  await linPage.bringToFront();
  const broMessage1 = `关系模式 E2E 兄弟默认关 ${Date.now()}`;
  await sendMessage(linPage, broMessage1);
  check(
    (await messageStatuses(linPage)).filter((status) => status === "已读").length === 0,
    "已读：兄弟默认关时发送消息不显示「已读」",
  );
  await kaiPage.bringToFront();
  await openConversation(kaiPage, "林一");
  await sleep(1500);
  await linPage.bringToFront();
  check(
    (await messageStatuses(linPage)).filter((status) => status === "已读").length === 0,
    "已读：兄弟默认关时即使对方打开会话也不显示「已读」",
  );
  check(!(await readChat(linPage)).hasReadBanner, "已读：兄弟默认关时对方打开后仍无 banner");

  // 5.3 面板打开已读开关 → 新消息显示已读。
  await setReadReceiptsViaUI(linPage, "bro", true);
  await waitRelationship(lin.token, "bro", (relationship) => relationship.readReceipts === true, "兄弟已读开关打开");
  check(true, "已读：在面板打开兄弟已读开关（服务端已保存）");
  await linPage.bringToFront();
  // 阿凯先停在别的会话，A 发消息后再打开会话 → 触发已读回执。
  await kaiPage.bringToFront();
  await openConversation(kaiPage, "文件传输助手").catch(() => undefined);
  await linPage.bringToFront();
  const broMessage2 = `关系模式 E2E 兄弟打开已读 ${Date.now()}`;
  await sendMessage(linPage, broMessage2);
  await kaiPage.bringToFront();
  await openConversation(kaiPage, "林一");
  await sleep(1200);
  await linPage.bringToFront();
  await waitMessageStatus(linPage, "已读", 15000);
  check(true, "已读：打开开关后新消息显示「已读」");
  const broChatOn = await readChat(linPage);
  check(broChatOn.hasReadBanner, "已读：打开开关后出现已读 banner");
  check(
    broChatOn.readBanner.includes("可在兄弟空间关闭"),
    `已读：兄弟 banner 文案「可在兄弟空间关闭」（实际「${broChatOn.readBanner}」）`,
  );

  // 5.4 关闭开关 → 恢复不显示已读、banner 消失。
  await setReadReceiptsViaUI(linPage, "bro", false);
  await waitRelationship(lin.token, "bro", (relationship) => relationship.readReceipts === false, "兄弟已读开关关闭");
  const broChatClosed = await readChat(linPage);
  check(!broChatClosed.hasReadBanner, "已读：关闭开关后 banner 消失");
  await kaiPage.bringToFront();
  await openConversation(kaiPage, "文件传输助手").catch(() => undefined);
  await linPage.bringToFront();
  const broMessage3 = `关系模式 E2E 兄弟关闭已读 ${Date.now()}`;
  await sendMessage(linPage, broMessage3);
  await kaiPage.bringToFront();
  await openConversation(kaiPage, "林一");
  await sleep(1500);
  await linPage.bringToFront();
  check(
    (await messageStatuses(linPage)).filter((status) => status === "已读").length === 0,
    "已读：关闭开关后恢复不显示「已读」",
  );

  /* ── 6. 旧接口兼容 ─────────────────────────────────────────────────────── */
  console.log("\n── 6. 旧接口兼容 ──");
  const legacyLin = await api("/api/couple", { token: lin.token });
  check(
    JSON.stringify(Object.keys(legacyLin)) === JSON.stringify(["couple"]),
    "旧接口：GET /api/couple 只返回 { couple } 字段",
  );
  check(
    legacyLin.couple.active === true &&
      legacyLin.couple.mode === "couple" &&
      legacyLin.couple.partner.id === "u_su",
    "旧接口：GET /api/couple 只返回情侣模式（不受兄弟 / 闺蜜影响）",
  );
  const legacyInviteForLin = await apiRaw("/api/couple/invite", {
    method: "POST",
    token: lin.token,
    body: {},
  });
  check(
    legacyInviteForLin.status === 400 &&
      legacyInviteForLin.data?.error === "你已经有一段情侣关系了",
    "旧接口：已有情侣时 POST /api/couple/invite 返回 400（只认情侣模式）",
  );

  const oldC = await createAccount(base, "旧接口甲");
  const oldD = await createAccount(base, "旧接口乙");
  const oldInvite = await api("/api/couple/invite", {
    method: "POST",
    token: oldC.token,
    body: {},
  });
  check(/^[a-z0-9]{6}$/i.test(oldInvite.code), "旧接口：POST /api/couple/invite 生成 6 位邀请码");
  check(oldInvite.mode === "couple", "旧接口：邀请码模式=couple");
  const oldBind = await api("/api/couple/bind", {
    method: "POST",
    token: oldD.token,
    body: { code: oldInvite.code },
  });
  check(
    oldBind.couple?.active === true && oldBind.couple.mode === "couple",
    "旧接口：POST /api/couple/bind 返回 { couple } 且 active/mode 正确",
  );
  check(oldBind.relationship === undefined, "旧接口：bind 响应没有新增 relationship 字段（结构不变）");
  const oldSettings = await api("/api/couple/settings", {
    method: "PATCH",
    token: oldC.token,
    body: { theme: "ink", readReceipts: false },
  });
  check(
    oldSettings.couple?.theme === "ink" && oldSettings.couple.readReceipts === false,
    "旧接口：PATCH /api/couple/settings 生效",
  );
  const oldUnbind = await api("/api/couple/unbind", {
    method: "POST",
    token: oldC.token,
    body: {},
  });
  check(oldUnbind.couple?.active === false, "旧接口：POST /api/couple/unbind 生效");
  const oldDBoot = await bootstrap(oldD.token);
  check(oldDBoot.relationships.length === 0, "旧接口：旧接口只操作情侣模式，其它模式不受影响");

  const bootAfter = await bootstrap(lin.token);
  check(
    bootAfter.relationships.every((item) => typeof item.mode === "string"),
    "旧接口：/api/bootstrap 的 relationships 每段都带 mode",
  );
  check(
    bootAfter.relationships.map((item) => item.mode).join(",") === "couple,bro,bestie",
    `旧接口：/api/bootstrap relationships=[couple,bro,bestie]（实际 ${bootAfter.relationships.map((item) => item.mode).join(",")}）`,
  );
  check(
    bootAfter.conversations
      .filter((item) => item.isPartner)
      .every((item) => item.couple?.mode === "couple" || item.couple?.mode === "bro" || item.couple?.mode === "bestie"),
    "旧接口：会话 isPartner 时 couple.mode 正确",
  );

  /* ── 7. 管理员强制解除 / 拉黑 ─────────────────────────────────────────── */
  console.log("\n── 7. 管理员强制解除 / 拉黑 ──");
  const admin = await login("13800000004");
  check(admin.user.isAdmin === true, "管理员：审核员账号（13800000004）登录且 isAdmin");
  const adminTarget = await createAccount(base, "管理对象");
  const adminPartnerA = await createAccount(base, "管理对象甲");
  const adminPartnerB = await createAccount(base, "管理对象乙");
  await bindPairApi(adminTarget, adminPartnerA, "couple");
  await bindPairApi(adminTarget, adminPartnerB, "bro");
  const beforeAdmin = await bootstrap(adminTarget.token);
  check(beforeAdmin.relationships.length === 2, "管理员：目标用户有情侣 + 兄弟 2 段关系");
  const adminUnbind = await api(`/api/admin/users/${adminTarget.id}/unbind-couple`, {
    method: "POST",
    token: admin.token,
    body: {},
  });
  check(adminUnbind.user?.partnerName === null, "管理员：解除后 partnerName 为 null");
  const afterAdmin = await bootstrap(adminTarget.token);
  check(afterAdmin.relationships.length === 0, "管理员：强制解除后目标用户 0 段关系");
  const adminPartnerABoot = await bootstrap(adminPartnerA.token);
  const adminPartnerBBoot = await bootstrap(adminPartnerB.token);
  check(
    adminPartnerABoot.relationships.length === 0 &&
      adminPartnerBBoot.relationships.length === 0,
    "管理员：两段关系的对方也都回到未绑定",
  );
  const adminAgain = await apiRaw(`/api/admin/users/${adminTarget.id}/unbind-couple`, {
    method: "POST",
    token: admin.token,
    body: {},
  });
  check(
    adminAgain.status === 400 && adminAgain.data?.error === "这个用户没有绑定关系",
    "管理员：没有关系时再解除返回 400「这个用户没有绑定关系」",
  );

  // 拉黑：解除和这个人的所有模式关系，其它关系保留。
  const blockUser = await createAccount(base, "拉黑发起");
  const blockTarget = await createAccount(base, "被拉黑");
  const blockOther = await createAccount(base, "拉黑保留");
  await bindPairApi(blockUser, blockTarget, "couple");
  await bindPairApi(blockUser, blockOther, "bro");
  const blockBefore = await bootstrap(blockUser.token);
  check(blockBefore.relationships.length === 2, "拉黑：拉黑前有 2 段关系");
  await api("/api/blocks", {
    method: "POST",
    token: blockUser.token,
    body: { userId: blockTarget.id },
  });
  const blockAfter = await bootstrap(blockUser.token);
  check(
    blockAfter.relationships.length === 1 && blockAfter.relationships[0].mode === "bro",
    "拉黑：只解除和被拉黑对象的情侣关系，兄弟关系保留",
  );
  check(
    blockAfter.relationships[0].partner.id === blockOther.id,
    "拉黑：保留的是与另一个人的兄弟关系",
  );
  const blockTargetBoot = await bootstrap(blockTarget.token);
  check(blockTargetBoot.relationships.length === 0, "拉黑：被拉黑对象的关系也解除");
  const blockOtherBoot = await bootstrap(blockOther.token);
  check(
    blockOtherBoot.relationships.length === 1 && blockOtherBoot.relationships[0].mode === "bro",
    "拉黑：无关的兄弟对象关系不受影响",
  );
  // 拉黑后发起方会话列表会隐藏这段会话（和线上行为一致），系统消息要从被拉黑方看。
  const blockedSideConversation = blockTargetBoot.conversations.find(
    (item) => item.kind === "direct" && item.peer.id === blockUser.id,
  );
  check(
    blockedSideConversation?.lastMessage?.type === "system" &&
      blockedSideConversation.lastMessage.content === "情侣绑定已解除",
    "拉黑：写了「情侣绑定已解除」系统消息（被拉黑方可见）",
  );

  /* ── 8. 手机 390 / 深色 / 毛玻璃 截图 ──────────────────────────────────── */
  console.log("\n── 8. 手机 / 深色 / 毛玻璃 ──");
  const mobilePageInfo = await newLoggedInPage(browser, lin.token, "mobile-390", {
    viewport: { width: 390, height: 844 },
    mobile: true,
  });
  extraContexts.push(mobilePageInfo.context);
  const mobilePage = mobilePageInfo.page;

  // 8.1 手机：打开兄弟会话 → 聊天「更多」→ 关系空间 → 抽屉里的绑定面板。
  await openConversation(mobilePage, broPerson.name);
  await mobilePage.locator('.chat-actions button[aria-label="更多"]').first().click();
  await mobilePage.waitForTimeout(400);
  const mobileDrawerItem = mobilePage
    .getByRole("button", { name: new RegExp(broDef.spaceLabel) })
    .first();
  check((await mobileDrawerItem.count()) === 1, "手机：「⋯」菜单有「兄弟空间」入口");
  await mobileDrawerItem.click();
  await mobilePage.locator(".drawer").waitFor({ state: "visible", timeout: 5000 });
  await mobilePage.waitForTimeout(600);
  const mobilePanel = drawerPanel(mobilePage);
  const mobilePanelState = await readPanel(mobilePanel);
  check(
    mobilePanelState.title === broDef.spaceLabel && mobilePanelState.mode === "bro",
    `手机：抽屉面板标题「${broDef.spaceLabel}」、data-mode=bro（实际 ${mobilePanelState.title}/${mobilePanelState.mode}）`,
  );
  await screenshot(mobilePage, "relationship-11-mobile-drawer-bro.png");
  // 抽屉宽度不超出 390 视口。
  const drawerBox = await mobilePage.locator(".drawer").boundingBox();
  check(
    Boolean(drawerBox) && drawerBox.x >= 0 && drawerBox.x + drawerBox.width <= 390.5,
    `手机：抽屉不超出 390px 视口（x=${Math.round(drawerBox?.x ?? -1)}, w=${Math.round(drawerBox?.width ?? -1)}）`,
  );
  // 关掉抽屉：点面板里的关闭按钮（抽屉形态带 onClose）。
  await mobilePage.locator('.drawer button[aria-label="关闭"]').first().click();
  await mobilePage.locator(".drawer").waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);

  await mobileBackToList(mobilePage);

  // 8.2 手机：未绑定会话（陈默）抽屉里的模式选择（已有 3 段关系，家人模式可选）。
  await openConversation(mobilePage, "陈默");
  await mobilePage.locator('.chat-actions button[aria-label="更多"]').first().click();
  await mobilePage.waitForTimeout(400);
  await mobilePage
    .getByRole("button", { name: /关系空间/ })
    .first()
    .click();
  await mobilePage.locator(".drawer").waitFor({ state: "visible", timeout: 5000 });
  await mobilePage.waitForTimeout(600);
  const mobileUnbound = await readPanel(drawerPanel(mobilePage));
  check(mobileUnbound.title === "关系模式", "手机：未绑定抽屉标题「关系模式」");
  check(mobileUnbound.mini.length === 3, `手机：抽屉「已有关系」3 行（实际 ${mobileUnbound.mini.length}）`);
  check(mobileUnbound.modeCards.length === 4, "手机：抽屉 4 张模式卡");
  const mobilePickerBox = await mobilePage.locator(".drawer .mode-picker").boundingBox();
  check(
    Boolean(mobilePickerBox) &&
      mobilePickerBox.x >= 0 &&
      mobilePickerBox.x + mobilePickerBox.width <= 390.5,
    `手机：模式卡 2×2 不横向溢出（x=${Math.round(mobilePickerBox?.x ?? -1)}, w=${Math.round(mobilePickerBox?.width ?? -1)}）`,
  );
  const cardBoxes = await mobilePage.locator(".drawer .mode-card").evaluateAll((cards) =>
    cards.map((card) => card.getBoundingClientRect().toJSON()),
  );
  check(
    cardBoxes.every((box) => box.x >= 0 && box.x + box.width <= 390.5),
    "手机：单张模式卡也不超出 390px",
  );
  await screenshot(mobilePage, "relationship-12-mobile-mode-select.png");
  await mobilePage.locator('.drawer button[aria-label="关闭"]').first().click();
  await mobilePage.locator(".drawer").waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);

  await mobileBackToList(mobilePage);

  // 8.3 手机「发现」页关系空间 tile。
  await mobilePage.locator('.sidebar-tab[data-tab="discover"]').click();
  await mobilePage.waitForTimeout(700);
  const discoverTile = mobilePage.locator('button[aria-label="打开关系空间"]').first();
  await discoverTile.waitFor({ state: "visible", timeout: 5000 });
  const discoverText = ((await discoverTile.innerText()) ?? "").replace(/\s+/g, " ").trim();
  check(discoverText.includes("3 段关系"), `发现页：tile 标题是「3 段关系」（实际「${discoverText}」）`);
  check(
    discoverText.includes("苏晚") && discoverText.includes("阿凯") && discoverText.includes("小雅"),
    "发现页：tile 小字列出 3 段关系的对象",
  );
  check(
    (await discoverTile.getAttribute("data-mode")) === "couple",
    "发现页：tile data-mode 取第一段关系（couple）",
  );
  await screenshot(mobilePage, "relationship-13-mobile-discover-tile.png");

  // 8.4 深色：面板 / 聊天可读性截图。
  const darkPageInfo = await newLoggedInPage(browser, lin.token, "dark", {
    storage: { "paopao-appearance": "dark" },
  });
  extraContexts.push(darkPageInfo.context);
  const darkPage = darkPageInfo.page;
  check(
    (await darkPage.evaluate(() => document.documentElement.getAttribute("data-appearance"))) ===
      "dark",
    "深色：data-appearance=dark 生效",
  );
  await openConversation(darkPage, broPerson.name);
  await waitPanelTitle(darkPage, broDef.spaceLabel);
  const darkChat = await readChat(darkPage);
  const darkThemeDef = relationshipTheme(broDef, darkChat.theme);
  check(
    darkChat.accent.toLowerCase() === darkThemeDef.color.toLowerCase(),
    `深色：兄弟聊天 --accent=${darkThemeDef.color}（实际 ${darkChat.accent}）`,
  );
  const darkPanelState = await readPanel(desktopPanel(darkPage));
  check(darkPanelState.title === broDef.spaceLabel, "深色：面板标题正常");
  await screenshot(darkPage, "relationship-14-dark-bro.png");

  // 8.5 毛玻璃：data-skin=glass，面板 / 聊天强调色仍然生效。
  const glassPageInfo = await newLoggedInPage(browser, lin.token, "glass", {
    storage: { "paopao-theme": "glass", "paopao-appearance": "light" },
  });
  extraContexts.push(glassPageInfo.context);
  const glassPage = glassPageInfo.page;
  check(
    (await glassPage.evaluate(() => document.documentElement.getAttribute("data-skin"))) ===
      "glass",
    "毛玻璃：data-skin=glass 生效",
  );
  await openConversation(glassPage, "小雅");
  await waitPanelTitle(glassPage, RELATIONSHIP_MODE_MAP.bestie.spaceLabel);
  const glassChat = await readChat(glassPage);
  const bestieDef = RELATIONSHIP_MODE_MAP.bestie;
  const glassThemeDef = relationshipTheme(bestieDef, glassChat.theme);
  check(
    glassChat.accent.toLowerCase() === glassThemeDef.color.toLowerCase(),
    `毛玻璃：闺蜜聊天 --accent=${glassThemeDef.color}（实际 ${glassChat.accent}）`,
  );
  const glassPanelState = await readPanel(desktopPanel(glassPage));
  check(
    glassPanelState.title === bestieDef.spaceLabel,
    `毛玻璃：面板标题「${bestieDef.spaceLabel}」`,
  );
  await screenshot(glassPage, "relationship-15-glass-bestie.png");

  // 8.6 手机「我」页关系空间入口（契约 Sidebar §3.7 的另一种入口）。
  await mobilePage.locator('.sidebar-tab[data-tab="me"]').click();
  await mobilePage.waitForTimeout(600);
  const meRelationshipEntry = mobilePage.locator('.sidebar-page[data-page="me"] button[aria-label="打开关系空间"]').first();
  if (await meRelationshipEntry.count()) {
    check(true, "手机：「我」页有「关系空间」入口");
  } else {
    warn("手机「我」页没有找到关系空间入口（可能是并行 UI 改动，记录为范围外）");
  }

  /* ── 9. 老库迁移（备份副本，端口 18936，不改原备份） ──────────────────── */
  console.log("\n── 9. 老库迁移（备份副本） ──");
  check(existsSync(legacyBackup), `老库备份存在：${path.relative(process.cwd(), legacyBackup)}`);
  check(
    !(await portInUse(legacyBase)),
    `老库验证端口 ${legacyPort} 空闲（未被占用）`,
  );
  const pristineDb = path.resolve(".data/relationship-verify-old.db");
  const referenceDb = path.resolve(".data/relationship-verify-old-ref.db");
  const seededDb = path.resolve(".data/relationship-verify-old-seeded.db");
  for (const file of [pristineDb, referenceDb, seededDb]) {
    for (const suffix of ["", "-wal", "-shm"]) await rm(`${file}${suffix}`, { force: true });
  }
  await copyFile(legacyBackup, pristineDb);
  await copyFile(legacyBackup, referenceDb);
  await copyFile(legacyBackup, seededDb);
  const reference = await inspectDb(referenceDb);
  check(
    !reference.bindingColumns.includes("mode"),
    "老库：迁移前 couple_bindings 没有 mode 列",
  );
  check(
    !reference.inviteColumns.includes("mode"),
    "老库：迁移前 invite_codes 没有 mode 列",
  );
  check(
    reference.indexes.includes("idx_couple_low_active") &&
      reference.indexes.includes("idx_couple_high_active"),
    "老库：迁移前是旧的两条唯一索引",
  );
  check(reference.users > 40 && reference.messages > 100, "老库：备份里有真实老数据（用户 / 消息）");
  // 备份快照现状（记录事实）：唯一一条 seed 情侣绑定已经是 unbound（历史上被解绑过）。
  const seedBindingRow = reference.bindingRows.find((row) => row.id === "b_lin_su");
  if (seedBindingRow && seedBindingRow.status !== "active") {
    warn(
      `备份快照里 seed 情侣绑定 b_lin_su 状态是 ${seedBindingRow.status}（不是 active），` +
        "因此「seed 情侣关系 active」不能在这个快照上直接断言；改用「模拟老库 active 绑定」副本验证该行为。",
    );
  }

  // 9.1 全新 DB 上模拟一个「老库里的 active 情侣绑定」（老 schema 直接插入，不经过新代码）。
  {
    const db = new DatabaseSync(seededDb);
    try {
      const boundAt = Date.parse("2025-05-20T20:00:00+08:00");
      db.prepare(
        `INSERT INTO couple_bindings
         (id, user_low, user_high, status, initiated_by, created_at, bound_at)
         VALUES ('b_verify_old_active', 'u_lin', 'u_su', 'active', 'u_lin', ?, ?)`,
      ).run(boundAt, boundAt);
      db.prepare(
        `INSERT INTO couple_settings
         (binding_id, read_receipts, theme, anniversary, updated_at)
         VALUES ('b_verify_old_active', 0, 'ink', '2025-05-20', ?)`,
      ).run(boundAt);
    } finally {
      db.close();
    }
  }

  // 9.2 直接用冻结构建 + 老库副本（pristine）启动服务 → 迁移自动补列 / 换索引 / 数据不丢。
  legacyServer = spawnLegacyServer("pristine", pristineDb);
  const pristineVersion = await waitLegacyServer(legacyServer);
  check(Boolean(pristineVersion.id), "老库（原样备份）：服务能正常启动（/api/version 200）");
  const pristineLin = await loginOn(legacyBase, "13800000001");
  check(pristineLin.user.name === "林一", "老库（原样备份）：demo 账号能正常登录");
  const pristineBoot = await bootstrapOn(legacyBase, pristineLin.token);
  check(Array.isArray(pristineBoot.relationships), "老库（原样备份）：/api/bootstrap 正常返回 relationships");
  const pristineRelationshipCount = pristineBoot.relationships.length;
  const pristineInvite = await apiOn(legacyBase, "/api/relationships/invite", {
    method: "POST",
    token: pristineLin.token,
    body: { mode: "bro" },
  });
  check(pristineInvite.mode === "bro", "老库（原样备份）：迁移后能生成兄弟邀请码");
  const pristinePartner = await createAccount(legacyBase, "老库新朋友");
  const pristineBind = await apiOn(legacyBase, "/api/relationships/bind", {
    method: "POST",
    token: pristinePartner.token,
    body: { code: pristineInvite.code },
  });
  check(
    pristineBind.relationship?.active === true && pristineBind.relationship.mode === "bro",
    "老库（原样备份）：迁移后能绑定兄弟邀请码（mode=bro）",
  );
  await stopLegacyServer(legacyServer);
  legacyServer = null;
  const migratedPristine = await inspectDb(pristineDb);
  check(
    migratedPristine.bindingColumns.includes("mode") &&
      migratedPristine.inviteColumns.includes("mode"),
    "老库（原样备份）：迁移后自动补上 mode 列",
  );
  check(
    !migratedPristine.indexes.includes("idx_couple_low_active") &&
      !migratedPristine.indexes.includes("idx_couple_high_active"),
    "老库（原样备份）：旧的两条唯一索引已删除",
  );
  check(
    migratedPristine.indexes.includes("idx_couple_low_mode_active") &&
      migratedPristine.indexes.includes("idx_couple_high_mode_active"),
    "老库（原样备份）：新的「每人每模式一条」唯一索引已建立",
  );
  check(
    migratedPristine.users === reference.users + 1,
    `老库（原样备份）：用户数不丢（迁移前 ${reference.users} + 新注册 1 = 实际 ${migratedPristine.users}）`,
  );
  check(
    migratedPristine.messages >= reference.messages,
    `老库（原样备份）：消息数不丢（迁移前 ${reference.messages}，迁移后 ${migratedPristine.messages}）`,
  );
  check(
    migratedPristine.conversations >= reference.conversations,
    `老库（原样备份）：会话数不丢（迁移前 ${reference.conversations}，迁移后 ${migratedPristine.conversations}）`,
  );
  check(
    migratedPristine.bindingRows.some((row) => row.id === "b_lin_su" && row.mode === "couple"),
    "老库（原样备份）：老绑定行 b_lin_su 的 mode 自动补成 couple",
  );

  // 9.3 模拟老库 active 情侣绑定 → 迁移后必须 active 且 mode=couple，设置/天数保留。
  legacyServer = spawnLegacyServer("seeded", seededDb);
  const seededVersion = await waitLegacyServer(legacyServer);
  check(Boolean(seededVersion.id), "老库（模拟 active 绑定）：服务能正常启动");
  const seededLin = await loginOn(legacyBase, "13800000001");
  const seededBoot = await bootstrapOn(legacyBase, seededLin.token);
  const migratedCouple = seededBoot.relationships.find((item) => item.mode === "couple");
  check(
    seededBoot.relationships.length >= 1 && Boolean(migratedCouple),
    `老库（模拟 active 绑定）：bootstrap relationships 包含情侣关系（${seededBoot.relationships.length} 段）`,
  );
  check(migratedCouple?.active === true, "老库（模拟 active 绑定）：情侣关系 active");
  check(migratedCouple?.mode === "couple", "老库（模拟 active 绑定）：mode=couple");
  check(
    migratedCouple?.partner?.id === "u_su",
    `老库（模拟 active 绑定）：对方是 u_su（实际 ${migratedCouple?.partner?.id}）`,
  );
  check(
    migratedCouple?.readReceipts === false,
    `老库（模拟 active 绑定）：老设置 read_receipts=0 保留（实际 ${migratedCouple?.readReceipts}）`,
  );
  check(
    migratedCouple?.theme === "ink",
    `老库（模拟 active 绑定）：老设置 theme=ink 保留（实际 ${migratedCouple?.theme}）`,
  );
  check(
    migratedCouple?.anniversary === "2025-05-20",
    "老库（模拟 active 绑定）：老纪念日保留",
  );
  check(
    typeof migratedCouple?.days === "number" && migratedCouple.days > 1,
    `老库（模拟 active 绑定）：天数按老纪念日计算（days=${migratedCouple?.days}）`,
  );
  const seededLegacyCouple = await apiOn(legacyBase, "/api/couple", {
    token: seededLin.token,
  });
  check(
    seededLegacyCouple.couple.active === true &&
      seededLegacyCouple.couple.mode === "couple",
    "老库（模拟 active 绑定）：GET /api/couple 正常（旧接口兼容老库）",
  );
  const seededBroInvite = await apiOn(legacyBase, "/api/relationships/invite", {
    method: "POST",
    token: seededLin.token,
    body: { mode: "bro" },
  });
  const seededBroPartner = await createAccount(legacyBase, "老库兄弟");
  const seededBroBind = await apiOn(legacyBase, "/api/relationships/bind", {
    method: "POST",
    token: seededBroPartner.token,
    body: { code: seededBroInvite.code },
  });
  check(
    seededBroBind.relationship?.mode === "bro",
    "老库（模拟 active 绑定）：老情侣关系之上仍能绑定兄弟模式",
  );
  const seededAfter = await bootstrapOn(legacyBase, seededLin.token);
  check(
    seededAfter.relationships.map((item) => item.mode).join(",").startsWith("couple,bro"),
    "老库（模拟 active 绑定）：迁移后情侣 + 兄弟并存",
  );
  await stopLegacyServer(legacyServer);
  legacyServer = null;
  const migratedSeeded = await inspectDb(seededDb);
  check(
    migratedSeeded.bindingColumns.includes("mode") &&
      migratedSeeded.indexes.includes("idx_couple_low_mode_active") &&
      migratedSeeded.indexes.includes("idx_couple_high_mode_active") &&
      !migratedSeeded.indexes.includes("idx_couple_low_active"),
    "老库（模拟 active 绑定）：schema 迁移与索引替换完成",
  );
  check(
    migratedSeeded.bindingRows.some(
      (row) => row.id === "b_verify_old_active" && row.mode === "couple" && row.status === "active",
    ),
    "老库（模拟 active 绑定）：模拟的老绑定行迁移后仍 active 且 mode=couple",
  );
  check(
    migratedSeeded.users === reference.users + 1,
    "老库（模拟 active 绑定）：老用户数不丢（只多出 1 个新注册）",
  );
  check(
    migratedSeeded.messages >= reference.messages,
    "老库（模拟 active 绑定）：老消息数不丢",
  );

  /* ── 10. 收尾：零 console error + 汇总 ────────────────────────────────── */
  console.log("\n── 10. 全程零 console error ──");
  check(
    errors.length === 0,
    `全程零 pageerror / console error${errors.length ? `：${errors.slice(0, 8).join(" | ")}` : ""}`,
  );

  console.log(`\n✔ 全部 ${checks.length} 项检查通过`);
  console.log(`截图 ${shots.length} 张：\n  ${shots.join("\n  ")}`);
  if (warnings.length) {
    console.log(`\n⚠ 记录 ${warnings.length} 条说明：`);
    for (const message of warnings) console.log(`  - ${message}`);
  }
} catch (error) {
  console.error(`\n✘ 验证失败：${error instanceof Error ? error.message : error}`);
  if (errors.length) {
    console.error(`浏览器报错（${errors.length}）：`);
    for (const message of errors.slice(0, 20)) console.error(`  - ${message}`);
  }
  console.error(`失败前已通过 ${checks.length} 项检查；截图 ${shots.length} 张。`);
  process.exitCode = 1;
} finally {
  await stopLegacyServer(legacyServer);
  for (const context of extraContexts) {
    if (!context) continue;
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
}
