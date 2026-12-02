/**
 * 心情 2.0 · 独立端到端验收（Playwright + Chromium headless）
 *
 * 契约：dsh-scratchpad/mood-pro-brief.md（§0 产品目标 / §1 冻结契约 / §4 浏览器回归）。
 * 选择器与文案以 brief 为准；心情目录（label / emoji / 分类数量）从冻结契约
 * shared/moods.ts 读取，不在脚本里复制第二份映射。
 *
 * 覆盖（对应 brief §4 的 11 条）：
 *   1. 侧栏「我」页 / 桌面 dock 的心情入口打开选择器（`.mood-entry` 按 aria-label 定位，
 *      不会误点好友心情入口），默认 20 个心情。
 *   2. 分类筛选：全部 20 → 低落 7 → 烦躁 3 → 开心 6 → 平静 4 → 全部 20。
 *   3. 选新心情「兴奋」：侧栏心情入口显示「今天的心情：兴奋」，好友实时看到（会话列表名字后的 emoji）。
 *   4. 配文：输入上限 30 字、计数器、选心情时一并提交；好友会话列表 / 聊天头部
 *      `.chat-sub` / 头像预览 / 好友心情面板看到配文。
 *   5. 心情日历：14 个 `.mood-history-day`、今天有记录、连续记录/记录天数 >= 1、最常出现。
 *   6. 已有心情时改配文 →「更新配文」→ 好友侧实时更新（弹窗不关闭，提示重新计时）。
 *   7. 好友心情面板：低落进「此刻需要一句关心」组，一键关心走普通文本消息，对方收到。
 *   8. 关系空间：`couple-mood` 显示对方此刻心情，「发个抱抱 🫂」对方收到消息。
 *   9. 12 小时内更换心情 → 主动取消（配文一起消失，历史保留）→ 取消后重新设置。
 *  10. 到期自动隐藏：route 缩短 bootstrap 里的 expiresAt（2.5s / 5s），刷新后到点自动消失
 *      （自己头像 / 侧栏入口 / 好友聊天头部）。
 *  11. 手机 390×844：底部「我」页打开选择器、分类筛选、历史条不横向溢出、
 *      好友心情面板可打开；截图 shots/mood-mobile.png / mood-friends.png / mood-history.png。
 *
 * 硬性约定：
 *   - 独立端口 + 全新数据库；开头用 API（DELETE /api/me/mood）清掉两人当前心情，
 *     历史会累积，所以断言用「至少 / 包含」而不是精确等于（例如连续记录 >= 1）。
 *   - 失败退出码 1，并落截图 shots/mood-failure-*.png。
 *   - 不修改 app/ server/ shared/ 源码；本脚本可重复运行。
 *
 * Usage（先起服务和 build 产物 dist/）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:18998 node scripts/test-mood.mjs
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import {
  MOODS,
  MOOD_CATEGORIES,
  MOOD_HISTORY_DAYS,
  MOOD_NOTE_MAX,
} from "../shared/moods.ts";

const base = (process.env.BASE_URL ?? "http://127.0.0.1:18998").replace(/\/$/, "");
const shotsDir = "shots";
const demoCode = "123456";
const DEMO = { lin: "13800000001", su: "13800000002" };
/** 契约 §3.3 冻结的默认关心文案（好友心情面板第一个预设 / 关系空间「发个抱抱」）。 */
const CARE_TEXT = "抱抱你，我在 🫂";
const NOTE_TIRED = "今天有点累";
const NOTE_BETTER = "还是有点累，但好多了";
/** 契约 §1：分类数量 6 / 4 / 7 / 3，共 20 种。 */
const CATEGORY_EXPECTED = { joy: 6, calm: 4, low: 7, angry: 3, all: 20 };
const KEY = {
  excited: "excited",
  tired: "tired",
  lost: "lost",
  loved: "loved",
  happy: "happy",
  calm: "calm",
};

process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve(".playwright-browsers");

const checks = [];
const shots = [];
const consoleErrors = [];
const warnings = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

/** 与具体心情 key 对应的契约定义（label / emoji 都以 shared/moods.ts 为准）。 */
function moodDef(key) {
  const definition = MOODS.find((mood) => mood.key === key);
  if (!definition) throw new Error(`shared/moods.ts 里找不到心情 key：${key}`);
  return definition;
}
const labelOf = (key) => moodDef(key).label;
const emojiOf = (key) => moodDef(key).emoji;
const categoryCount = (id) => MOODS.filter((mood) => mood.category === id).length;
const chars = (text) => [...text].length;

function isBenignConsoleError(message) {
  const text = message.text();
  const location = message.location?.() ?? {};
  return /favicon/i.test(text) || /favicon/i.test(location.url ?? "");
}

function trackPage(page, label) {
  page.on("pageerror", (error) =>
    consoleErrors.push(`[${label}] pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    consoleErrors.push(`[${label}] console: ${message.text()}`);
  });
}

async function waitFor(predicate, label, timeout = 12000) {
  const startedAt = Date.now();
  let lastError = null;
  while (Date.now() - startedAt < timeout) {
    try {
      if (await predicate()) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(120);
  }
  throw new Error(
    `超时等待：${label}${lastError ? `（最后一次错误：${lastError.message}）` : ""}`,
  );
}

async function screenshot(page, file, locator = null) {
  // 调用方统一写 "shots/xxx.png"；这里再兜一次，避免出现 shots/shots/ 双层目录。
  const target = path.join(shotsDir, file.replace(/^shots[\\/]+/, ""));
  if (locator) {
    await locator.screenshot({ path: target });
  } else {
    await page.screenshot({ path: target });
  }
  shots.push(target);
  console.log(`  📷 ${target}`);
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

async function login(phone) {
  const data = await api("/api/auth/login", {
    method: "POST",
    body: { phone, code: demoCode },
  });
  if (!data?.token || !data?.user) {
    throw new Error(`演示账号登录失败 ${phone}: ${JSON.stringify(data)}`);
  }
  return { token: data.token, user: data.user };
}

const bootstrapOf = (token) => api("/api/bootstrap", { token });
const historyOf = (token, days) =>
  api(`/api/me/mood/history?days=${days}`, { token });

/** 清掉当前心情（不动历史）；脚本要求可重复跑，开头必须做。 */
async function resetMood(token) {
  const result = await apiRaw("/api/me/mood", { method: "DELETE", token });
  if (!result.ok) {
    throw new Error(`重置心情失败：DELETE /api/me/mood 返回 ${result.status}`);
  }
}

function directWith(snapshot, name) {
  return snapshot.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer.name === name,
  );
}

function peerMoodApi(snapshot, peerName) {
  const conversation = directWith(snapshot, peerName);
  return conversation?.peer.mood ?? null;
}

/* ══════════════════════════ Page helpers ══════════════════════════ */

async function waitForShell(page) {
  await page.waitForSelector(".app-shell", { timeout: 25000 });
  await page.waitForSelector(".conversation", { timeout: 25000 });
}

async function waitForApp(page) {
  await waitForShell(page);
  await page.waitForTimeout(900);
}

async function newLoggedInPage(browser, token, label, options = {}) {
  const {
    viewport = { width: 1280, height: 820 },
    mobile = false,
    deviceScaleFactor = 1,
  } = options;
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor,
    reducedMotion: "reduce",
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  await context.addInitScript(
    ({ storedToken }) => {
      localStorage.setItem("paopao_token", storedToken);
    },
    { storedToken: token },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  trackPage(page, label);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);
  return { context, page };
}

/**
 * 心情入口：`.mood-entry` 里 aria-label 带「心情」的那个。
 * 桌面在底部 dock、手机在「我」页的功能卡；好友心情入口是另一个类，不会误点。
 */
const moodEntry = (page) =>
  page.locator('.mood-entry[aria-label*="心情"]').filter({ visible: true }).first();

const friendsEntry = (page) =>
  page
    .locator('.friends-mood-entry, [data-testid="friends-mood-entry"]')
    .filter({ visible: true })
    .first();

const picker = (page) => page.locator('[data-testid="mood-picker"]');
const moodOptions = (page) => picker(page).locator(".mood-option");
const historyRoot = (page) => page.locator('[data-testid="mood-history"]');
const historyDays = (page) =>
  page.locator('[data-testid="mood-history"] .mood-history-day');
const historyStats = (page) => page.locator('[data-testid="mood-history-stats"]');
const noteInput = (page) => page.locator('[data-testid="mood-note-input"]');
const noteCounter = (page) => page.locator('[data-testid="mood-note-counter"]');
const noteSave = (page) => page.locator('[data-testid="mood-note-save"]');
const ownMoodTags = (page) =>
  page.locator(".me-button .avatar-mood").filter({ visible: true });
const chatSub = (page) => page.locator(".chat-sub").first();
const messageBubbles = (page) => page.locator(".message-bubble");

async function openMoodPicker(page) {
  await moodEntry(page).click();
  await picker(page).waitFor({ state: "visible", timeout: 12000 });
  await page.waitForTimeout(450);
}

/**
 * 关闭弹窗：优先点 Modal 的「关闭」按钮，找不到再按 Esc。
 * 两个 context 都可能同时开弹窗，所以先等目标元素消失再继续。
 */
async function closeModal(page, testId) {
  const target = page.locator(`[data-testid="${testId}"]`).first();
  const dialog = target.locator('xpath=ancestor::*[@role="dialog"]');
  const closeButton = dialog.getByRole("button", { name: "关闭" }).first();
  if ((await closeButton.count()) > 0 && (await closeButton.isVisible().catch(() => false))) {
    await closeButton.click().catch(async () => {
      await page.keyboard.press("Escape");
    });
  } else {
    await page.keyboard.press("Escape");
  }
  await page.locator(`[data-testid="${testId}"]`).waitFor({
    state: "detached",
    timeout: 12000,
  });
  await page.waitForTimeout(250);
}

const closeMoodPicker = (page) => closeModal(page, "mood-picker");

async function waitPickerOptions(page, expected, label) {
  await waitFor(
    async () => (await moodOptions(page).count()) === expected,
    `${label}（期望 ${expected} 个 .mood-option）`,
  );
}

async function chooseMood(page, key) {
  const label = labelOf(key);
  await picker(page)
    .locator(`.mood-option[aria-label="选择心情：${label}"]`)
    .click();
  await picker(page).waitFor({ state: "detached", timeout: 12000 });
  await page.waitForTimeout(800);
}

async function fillNote(page, text) {
  await noteInput(page).fill(text);
  await page.waitForTimeout(250);
}

function conversationRow(page, name) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
}

async function openConversation(page, name) {
  await conversationRow(page, name).click();
  await waitFor(
    async () => {
      const title = (await page.locator(".chat-name").first().innerText()) ?? "";
      return title.includes(name);
    },
    `打开与「${name}」的会话`,
  );
  await page.waitForTimeout(700);
}

async function waitOwnMood(page, label, timeout = 12000) {
  // 桌面左栏改版后，dock 头像下方的心情标签被收进「心情入口」（native.css §15：
  // 名字 / 简介 / 心情标签都收进 tooltip 和设置页），自己是否设置了心情以
  // `.mood-entry` 的 aria-label 为准：`今天的心情：<label>，点击更换`。
  await waitFor(async () => {
    const ariaLabel = (await moodEntry(page).getAttribute("aria-label")) ?? "";
    return ariaLabel.includes(label);
  }, `心情入口显示「${label}」`, timeout);
}

async function waitOwnMoodGone(page, timeout = 12000) {
  await waitFor(
    async () =>
      ((await moodEntry(page).getAttribute("aria-label")) ?? "") ===
      "设置今天的心情",
    "心情入口回到未设置状态",
    timeout,
  );
}

async function waitMoodEntryLabel(page, expected) {
  await waitFor(async () => {
    const ariaLabel = (await moodEntry(page).getAttribute("aria-label")) ?? "";
    return ariaLabel.includes(expected);
  }, `侧栏心情入口的 aria-label 包含「${expected}」`);
}

async function waitPeerMoodInList(page, name, label) {
  // 会话列表的心情统一显示为名字后面的 emoji（.conversation-mood，title/aria-label
  // 带「心情：<label>」），头像下方的标签只在 ≥38px 的其它位置出现。
  await waitFor(async () => {
    const tags = conversationRow(page, name).locator(".conversation-mood");
    if ((await tags.count()) === 0) return false;
    return ((await tags.first().getAttribute("title")) ?? "").includes(label);
  }, `好友会话列表显示「${label}」`);
}

async function waitChatSubMatch(page, pattern, label) {
  await waitFor(
    async () => pattern.test(await chatSub(page).innerText()),
    label,
  );
}

async function waitChatSubNotMatch(page, pattern, label) {
  await waitFor(
    async () => !pattern.test(await chatSub(page).innerText()),
    label,
  );
}

async function bubbleCount(page, text) {
  return page.locator(".message-bubble", { hasText: text }).count();
}

async function openFriendsMood(page) {
  await friendsEntry(page).click();
  const panel = page.locator('[data-testid="friends-mood"]');
  await panel.waitFor({ state: "visible", timeout: 12000 });
  await page.waitForTimeout(450);
  return panel;
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

await mkdir(shotsDir, { recursive: true });
console.log(`心情 2.0 e2e → ${base}`);

// 契约自检：brief §1 冻结的 20 种 / 四类数量。先确认本地读取的是冻结版本。
check(MOODS.length === 20, `shared/moods.ts 心情目录共 20 种（实际 ${MOODS.length}）`);
for (const category of MOOD_CATEGORIES) {
  check(
    categoryCount(category.id) === CATEGORY_EXPECTED[category.id],
    `分类「${category.label}」有 ${CATEGORY_EXPECTED[category.id]} 种心情`,
  );
}
check(
  MOOD_CATEGORIES.map((category) => category.id).join(",") === "joy,calm,low,angry",
  "分类顺序为 开心 / 平静 / 低落 / 烦躁",
);
check(MOOD_HISTORY_DAYS === 14, "心情日历窗口为 14 天");
check(MOOD_NOTE_MAX === 30, "心情配文上限为 30 字");

const linAuth = await login(DEMO.lin);
const suAuth = await login(DEMO.su);
console.log("已通过 API 登录林一 / 苏晚");

await resetMood(linAuth.token);
await resetMood(suAuth.token);

const linBootstrap = await bootstrapOf(linAuth.token);
const suBootstrap = await bootstrapOf(suAuth.token);
const linId = linBootstrap.me.id;
const suId = suBootstrap.me.id;
const linConversation = directWith(linBootstrap, "苏晚");
const suConversation = directWith(suBootstrap, "林一");
check(Boolean(linConversation), "林一和苏晚有单聊会话（演示 seed）");
check(Boolean(suConversation), "苏晚和林一有单聊会话（演示 seed）");
check(
  linConversation.couple?.active === true || linConversation.isPartner === true,
  "林一和苏晚是情侣关系（关系空间可用）",
);
check(!linBootstrap.me.mood, "重置后林一没有心情");
check(!suBootstrap.me.mood, "重置后苏晚没有心情");
check(
  !peerMoodApi(linBootstrap, "苏晚"),
  "重置后苏晚的心情没有出现在林一的 bootstrap 里",
);

const browser = await chromium.launch({ headless: true });
const pages = [];
let pageA = null;
let pageB = null;
let mobilePage = null;
let mobileContext = null;
let contextA = null;
let contextB = null;

try {
  // ═════════════════ 1. 桌面入口 + 20 种心情 ═════════════════
  console.log("\n▶ 1. 桌面心情入口与 20 种心情");
  ({ context: contextA, page: pageA } = await newLoggedInPage(
    browser,
    linAuth.token,
    "lin",
  ));
  pages.push(pageA);
  ({ context: contextB, page: pageB } = await newLoggedInPage(
    browser,
    suAuth.token,
    "su",
  ));
  pages.push(pageB);

  await openMoodPicker(pageA);
  check(
    (await picker(pageA).getAttribute("data-testid")) === "mood-picker",
    "心情入口打开选择器（data-testid=mood-picker）",
  );
  await waitPickerOptions(pageA, 20, "默认显示全部心情");
  check(
    (await picker(pageA).locator(".mood-empty").count()) === 1,
    "没有心情时显示 .mood-empty 空状态",
  );
  const placeholder = (await noteInput(pageA).getAttribute("placeholder")) ?? "";
  check(
    placeholder === "说一句，让朋友更懂你（可选）",
    `配文输入框 placeholder 正确（实际：${placeholder}）`,
  );
  check(
    (await noteCounter(pageA).innerText()).trim() === `0/${MOOD_NOTE_MAX}`,
    "配文计数器初始为 0/30",
  );
  for (const category of MOOD_CATEGORIES) {
    check(
      (await pageA.locator(`[data-testid="mood-category-${category.id}"]`).count()) === 1,
      `分类筛选按钮存在：${category.emoji}${category.label}`,
    );
  }
  check(
    (await pageA.locator('[data-testid="mood-category-all"]').count()) === 1,
    '分类筛选按钮存在：全部（data-testid="mood-category-all"）',
  );
  check(
    (await pageA.locator('.mood-option[aria-label="选择心情：兴奋"]').count()) === 1,
    "20 种心情里有新增的「兴奋」",
  );
  await screenshot(pageA, "shots/mood-picker.png");

  // ═════════════════ 2. 分类筛选 ═════════════════
  console.log("\n▶ 2. 分类筛选");
  const filterTo = async (id, expectedCount, label) => {
    await pageA.locator(`[data-testid="mood-category-${id}"]`).click();
    await waitPickerOptions(pageA, expectedCount, `筛选「${label}」`);
    check(
      (await moodOptions(pageA).count()) === expectedCount,
      `筛选「${label}」后显示 ${expectedCount} 个心情`,
    );
  };
  await pageA.locator('[data-testid="mood-category-low"]').click();
  await waitPickerOptions(pageA, 7, "筛选低落");
  check((await moodOptions(pageA).count()) === 7, "点「低落」后显示 7 个心情");
  check(
    (await moodOptions(pageA).first().getAttribute("aria-label")) ===
      `选择心情：${labelOf(KEY.lost)}`,
    "低落分组第一项是「失落」",
  );
  await screenshot(pageA, "shots/mood-category-low.png");
  await filterTo("angry", CATEGORY_EXPECTED.angry, "烦躁");
  await filterTo("joy", CATEGORY_EXPECTED.joy, "开心");
  await filterTo("calm", CATEGORY_EXPECTED.calm, "平静");
  await pageA.locator('[data-testid="mood-category-all"]').click();
  await waitPickerOptions(pageA, 20, "再点全部");
  check((await moodOptions(pageA).count()) === 20, "点「全部」后恢复 20 个心情");

  // ═════════════════ 3. 选新心情「兴奋」，好友实时看到 ═════════════════
  console.log("\n▶ 3. 选择新心情「兴奋」");
  await chooseMood(pageA, KEY.excited);
  await waitOwnMood(pageA, labelOf(KEY.excited));
  check(
    (await pageA.locator(".mood-entry .mood-entry-emoji").innerText()).includes(
      emojiOf(KEY.excited),
    ),
    "心情入口的 emoji 是 🥳",
  );
  await waitMoodEntryLabel(pageA, labelOf(KEY.excited));
  check(true, "侧栏心情入口显示当前心情「兴奋」");
  await screenshot(pageA, "shots/mood-own.png");

  await waitPeerMoodInList(pageB, "林一", labelOf(KEY.excited));
  check(true, "好友会话列表头像下方实时看到「兴奋」");
  await openConversation(pageB, "林一");
  await waitChatSubMatch(pageB, new RegExp(labelOf(KEY.excited)), "聊天头部 .chat-sub 出现「兴奋」");
  check(true, "好友聊天头部 .chat-sub 出现好友心情「兴奋」");
  await screenshot(pageB, "shots/mood-friend.png");

  // ═════════════════ 4. 配文 ═════════════════
  console.log("\n▶ 4. 配文（上限 / 计数器 / 选择时提交 / 好友可见）");
  await openMoodPicker(pageA);
  check(
    (await picker(pageA).locator(".mood-current").count()) === 1,
    "重新打开选择器显示当前心情卡 .mood-current",
  );
  check(
    (await picker(pageA).locator(".mood-option.selected").count()) === 1,
    "当前心情项带 .selected",
  );
  await pageA.getByRole("button", { name: /取消心情/ }).first().click();
  await picker(pageA).waitFor({ state: "detached", timeout: 12000 });
  await pageA.waitForTimeout(500);
  await waitOwnMoodGone(pageA);
  check(true, "取消「兴奋」后自己的头像下方不再有心情");

  await openMoodPicker(pageA);
  await waitPickerOptions(pageA, 20, "取消后重新打开选择器");
  await fillNote(pageA, "一".repeat(MOOD_NOTE_MAX + 1));
  await waitFor(
    async () => chars(await noteInput(pageA).inputValue()) === MOOD_NOTE_MAX,
    `配文输入超过 30 字被截断到 ${MOOD_NOTE_MAX} 字`,
    4000,
  );
  check(
    chars(await noteInput(pageA).inputValue()) === MOOD_NOTE_MAX,
    "配文输入超过 30 字会被截断到 30 字",
  );
  check(
    (await noteCounter(pageA).innerText()).trim() === `30/${MOOD_NOTE_MAX}`,
    "截断后计数器显示 30/30",
  );
  await fillNote(pageA, NOTE_TIRED);
  check(
    (await noteCounter(pageA).innerText()).trim() === `${chars(NOTE_TIRED)}/${MOOD_NOTE_MAX}`,
    "输入「今天有点累」后计数器显示 5/30",
  );
  // 没有心情时选心情，会把当前输入一并提交。
  await chooseMood(pageA, KEY.tired);
  await waitOwnMood(pageA, labelOf(KEY.tired));
  check(true, "选心情时一并提交配文（疲惫 + 今天有点累）");

  await waitPeerMoodInList(pageB, "林一", labelOf(KEY.tired));
  await waitChatSubMatch(
    pageB,
    new RegExp(`${emojiOf(KEY.tired)}[^\\n]*${labelOf(KEY.tired)}`),
    "好友聊天头部出现「😪 疲惫」",
  );
  await waitChatSubMatch(
    pageB,
    new RegExp(NOTE_TIRED),
    "好友聊天头部 .chat-sub 出现配文「今天有点累」",
  );
  check(true, "好友聊天头部显示心情 + 配文");
  const suAfterNote = await bootstrapOf(suAuth.token);
  const linForSu = peerMoodApi(suAfterNote, "林一");
  check(Boolean(linForSu), "好友 bootstrap 里能看到林一的心情");
  check(linForSu?.note === NOTE_TIRED, "好友 bootstrap 里能看到配文「今天有点累」");

  // 好友头像预览里的配文（.avatar-preview-mood-note）。
  await pageB.locator(".chat-head .avatar").first().click();
  const avatarPreview = pageB.locator('[data-testid="avatar-preview"]');
  await avatarPreview.waitFor({ state: "visible", timeout: 12000 });
  await pageB.waitForTimeout(400);
  check(
    (await pageB.locator(".avatar-preview-mood-note").count()) === 1,
    "好友头像预览里显示配文行 .avatar-preview-mood-note",
  );
  check(
    ((await pageB.locator(".avatar-preview-mood-note").first().innerText()) ?? "").includes(
      NOTE_TIRED,
    ),
    "好友头像预览显示配文「今天有点累」",
  );
  await screenshot(pageB, "shots/mood-avatar-preview.png");
  await pageB.locator('[data-testid="avatar-preview-close"]').click();
  await avatarPreview.waitFor({ state: "detached", timeout: 12000 });

  // ═════════════════ 5. 心情日历 / 连续记录 / 最常出现 ═════════════════
  console.log("\n▶ 5. 心情日历（14 天 / 今天有记录 / 连续记录）");
  await openMoodPicker(pageA);
  await historyRoot(pageA).waitFor({ state: "visible", timeout: 12000 });
  await waitFor(
    async () => (await historyDays(pageA).count()) === MOOD_HISTORY_DAYS,
    `心情日历渲染 ${MOOD_HISTORY_DAYS} 天`,
  );
  check(
    (await historyDays(pageA).count()) === MOOD_HISTORY_DAYS,
    `心情日历有 ${MOOD_HISTORY_DAYS} 个 .mood-history-day`,
  );
  // brief §3.2：今天那一天是 span.mood-history-day.today
  const todayLocator = pageA.locator(
    '[data-testid="mood-history"] .mood-history-day.today',
  );
  await waitFor(
    async () => (await todayLocator.count()) === 1,
    "心情日历里「今天」带 .today 标记",
  );
  check(true, "心情日历里「今天」带 .today 标记");
  const todayText = await todayLocator.first().innerText();
  check(todayText.includes(emojiOf(KEY.tired)), "今天有记录（emoji 为 😪）");
  const todayTitle = (await todayLocator.first().getAttribute("title")) ?? "";
  check(
    todayTitle.includes(labelOf(KEY.tired)) && todayTitle.includes(NOTE_TIRED),
    `今天那天的 title 带心情和配文（实际：${todayTitle}）`,
  );
  await historyStats(pageA).waitFor({ state: "visible", timeout: 12000 });
  const statsText = (await historyStats(pageA).innerText()).replace(/\s+/g, " ");
  const streakMatch = statsText.match(/连续记录\s*(\d+)\s*天/);
  check(Boolean(streakMatch), `历史统计出现「连续记录 N 天」（实际：${statsText}）`);
  check(Number(streakMatch[1]) >= 1, `连续记录天数 >= 1（实际 ${streakMatch[1]}）`);
  const recordedMatch =
    statsText.match(/近\s*\d+\s*天\s*记录\s*(\d+)\s*天/) ??
    statsText.match(/记录\s*(\d+)\s*天/);
  check(Boolean(recordedMatch), `历史统计出现「记录 N 天」（实际：${statsText}）`);
  check(Number(recordedMatch[1]) >= 1, `近 14 天记录天数 >= 1（实际 ${recordedMatch[1]}）`);
  check(statsText.includes("最常"), "历史统计出现「最常」心情");
  await screenshot(pageA, "shots/mood-history-desktop.png");
  await closeMoodPicker(pageA);

  // ═════════════════ 6. 更新配文 ═════════════════
  console.log("\n▶ 6. 更新配文（不关闭弹窗，好友实时更新）");
  await openMoodPicker(pageA);
  await fillNote(pageA, NOTE_BETTER);
  await noteSave(pageA).waitFor({ state: "visible", timeout: 12000 });
  check(
    ((await noteSave(pageA).innerText()) ?? "").includes("更新配文"),
    "改配文后出现「更新配文」按钮",
  );
  check(
    /重新计时/.test((await picker(pageA).innerText()).replace(/\s+/g, " ")),
    "弹窗内提示「更新配文会重新计时」",
  );
  // 「更新配文」是异步 PUT：先挂响应监听再点击，避免用本地计数器（输入时就已 10/30）误判完成。
  const noteSaveResponse = pageA.waitForResponse(
    (response) =>
      response.url().includes("/api/me/mood") &&
      response.request().method() === "PUT",
    { timeout: 15000 },
  );
  await noteSave(pageA).click();
  const noteSaveResult = await noteSaveResponse;
  check(noteSaveResult.status() === 200, "PUT /api/me/mood 更新配文返回 200");
  await waitFor(
    async () =>
      (await noteCounter(pageA).innerText()).trim() ===
      `${chars(NOTE_BETTER)}/${MOOD_NOTE_MAX}`,
    "更新配文后计数器更新",
  );
  check(true, `更新配文后计数器显示 ${chars(NOTE_BETTER)}/30`);
  check(
    (await picker(pageA).count()) === 1,
    "更新配文成功后选择器不关闭",
  );
  // 等 App 用服务端返回的 user 刷新当前心情卡 + 出现「配文已更新」确认。
  await waitFor(async () => {
    if ((await picker(pageA).locator(".mood-current-note").count()) === 0) return false;
    const text = (await picker(pageA).locator(".mood-current-note").innerText()) ?? "";
    return text.includes(NOTE_BETTER);
  }, "更新配文后当前心情卡显示新配文");
  await waitFor(
    async () =>
      ((await picker(pageA).locator(".mood-note-saved").innerText()) ?? "").includes(
        "配文已更新",
      ),
    "更新配文后出现「配文已更新」确认",
  );
  check(true, "更新配文后出现「配文已更新」确认");
  const currentText = (await picker(pageA).locator(".mood-current").innerText()).replace(
    /\s+/g,
    " ",
  );
  check(
    currentText.includes(labelOf(KEY.tired)) && currentText.includes(NOTE_BETTER),
    "当前心情卡显示新配文",
  );
  await screenshot(pageA, "shots/mood-note.png");
  await closeMoodPicker(pageA);

  await waitChatSubMatch(pageB, new RegExp(NOTE_BETTER), "好友聊天头部实时更新新配文");
  check(true, "好友侧实时看到更新后的配文");
  const suAfterUpdate = await bootstrapOf(suAuth.token);
  check(
    peerMoodApi(suAfterUpdate, "林一")?.note === NOTE_BETTER,
    "好友 bootstrap 里配文已更新",
  );

  // ═════════════════ 7. 好友心情面板 + 一键关心 ═════════════════
  console.log("\n▶ 7. 好友心情面板（低落排前面 + 一键关心）");
  // 林一换成「失落」+ 配文，作为「需要关心」的好友。
  await openMoodPicker(pageA);
  await chooseMood(pageA, KEY.lost);
  await waitOwnMood(pageA, labelOf(KEY.lost));
  await openMoodPicker(pageA);
  await fillNote(pageA, NOTE_TIRED);
  await noteSave(pageA).waitFor({ state: "visible", timeout: 12000 });
  const lostNoteResponse = pageA.waitForResponse(
    (response) =>
      response.url().includes("/api/me/mood") &&
      response.request().method() === "PUT",
    { timeout: 15000 },
  );
  await noteSave(pageA).click();
  check((await lostNoteResponse).status() === 200, "PUT /api/me/mood 保存关心场景配文返回 200");
  await waitFor(async () => {
    if ((await picker(pageA).locator(".mood-current-note").count()) === 0) return false;
    return ((await picker(pageA).locator(".mood-current-note").innerText()) ?? "").includes(
      NOTE_TIRED,
    );
  }, "保存后当前心情卡显示「今天有点累」");
  await closeMoodPicker(pageA);
  await waitOwnMood(pageA, labelOf(KEY.lost));
  // 好友侧 bootstrap 也拿到「失落 + 今天有点累」后再开面板。
  await waitFor(
    async () =>
      peerMoodApi(await bootstrapOf(suAuth.token), "林一")?.note === NOTE_TIRED,
    "好友 bootstrap 拿到「失落 + 今天有点累」",
  );
  check(true, "林一设置为「失落 + 今天有点累」（需要关心）");

  // 林一打开与苏晚的会话，方便接收关心消息。
  await openConversation(pageA, "苏晚");
  const careBubblesBefore = await bubbleCount(pageA, CARE_TEXT);

  const friendsPanel = await openFriendsMood(pageB);
  check(
    (await friendsPanel.count()) >= 1,
    "苏晚从侧栏打开好友心情面板（data-testid=friends-mood）",
  );
  const negativeGroup = pageB.locator('.friends-mood-group[data-tone="negative"]');
  await negativeGroup.first().waitFor({ state: "visible", timeout: 12000 });
  check(
    (await negativeGroup.count()) >= 1,
    "「此刻需要一句关心」组存在（data-tone=negative）",
  );
  check(
    /需要一句关心/.test((await negativeGroup.first().innerText()).replace(/\s+/g, " ")),
    "negative 组标题是「此刻需要一句关心」",
  );
  const linRow = pageB.locator(`.friends-mood-row[data-peer-id="${linId}"]`);
  await linRow.waitFor({ state: "visible", timeout: 12000 });
  check(true, "林一出现在好友心情面板的 negative 组里");
  check(
    (await negativeGroup.locator(`.friends-mood-row[data-peer-id="${linId}"]`).count()) >= 1,
    "林一那一行在 negative 组内",
  );
  // 面板数据来自 bootstrap，等这一行也带上配文再断言，避免读到的还是上一轮数据。
  await waitFor(
    async () => ((await linRow.innerText()) ?? "").includes(NOTE_TIRED),
    "好友心情面板林一那一行出现配文",
  );
  const linRowText = (await linRow.innerText()).replace(/\s+/g, " ");
  check(linRowText.includes(labelOf(KEY.lost)), "林一那一行显示心情「失落」");
  check(linRowText.includes(NOTE_TIRED), "林一那一行显示配文「今天有点累」");
  await pageB.locator(`[data-testid="care-${linId}"]`).waitFor({
    state: "visible",
    timeout: 12000,
  });
  check(
    (await pageB.locator(`[data-testid="care-${linId}"]`).count()) >= 1,
    "林一那一行有「关心一下」按钮",
  );
  // 陈默没有心情，不应出现在面板里。
  const chenConversation = linBootstrap.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer.name === "陈默",
  );
  if (chenConversation) {
    check(
      (await pageB.locator(`.friends-mood-row[data-peer-id="${chenConversation.peer.id}"]`).count()) === 0,
      "没有心情的好友（陈默）不出现在好友心情面板",
    );
  }
  await screenshot(pageB, "shots/mood-friends-desktop.png");

  await pageB.locator(`[data-testid="care-${linId}"]`).click();
  await pageB.waitForTimeout(300);
  const presets = pageB.locator(`[data-testid^="care-preset-${linId}-"]`);
  await waitFor(async () => (await presets.count()) === 4, "展开 4 个关心预设");
  check((await presets.count()) === 4, "展开 4 个关心预设芯片");
  check(
    ((await presets.first().innerText()) ?? "").includes(CARE_TEXT),
    `第一个预设是「${CARE_TEXT}」，与契约 §3.3 一致`,
  );
  await presets.first().click();
  await waitFor(
    async () => (await linRow.getAttribute("data-sent")) === "true",
    "发送关心后该行 data-sent=true",
  );
  check(true, "发送关心后该行标记 data-sent=true");
  check(
    /已送达/.test((await linRow.innerText()).replace(/\s+/g, " ")),
    "发送后该行显示「已送达」",
  );
  await waitFor(
    async () => (await bubbleCount(pageA, CARE_TEXT)) > careBubblesBefore,
    "林一页面收到关心消息",
  );
  check(true, `林一页面收到关心消息「${CARE_TEXT}」`);
  await closeModal(pageB, "friends-mood");
  await pageB.waitForTimeout(300);

  // ═════════════════ 8. 关系空间：对方此刻心情 + 发个抱抱 ═════════════════
  console.log("\n▶ 8. 关系空间 couple-mood + 发个抱抱");
  // 苏晚设置「平静」，林一的关系空间应显示 TA 此刻心情。
  await openMoodPicker(pageB);
  await chooseMood(pageB, KEY.calm);
  await waitOwnMood(pageB, labelOf(KEY.calm));
  check(true, "苏晚设置为「平静」");
  await pageA.locator('[data-testid="relationship-panel"]').first().waitFor({
    state: "visible",
    timeout: 12000,
  });
  check(true, "林一右侧关系空间面板可见");
  const coupleMood = pageA.locator('[data-testid="couple-mood"]');
  await coupleMood.first().waitFor({ state: "visible", timeout: 12000 });
  check((await coupleMood.count()) >= 1, "关系空间有 couple-mood 卡片");
  await waitFor(
    async () => ((await coupleMood.innerText()) ?? "").includes(labelOf(KEY.calm)),
    "关系空间显示对方此刻心情「平静」",
  );
  check(true, "关系空间显示对方此刻心情「平静」");
  await screenshot(pageA, "shots/mood-couple-space.png");

  // 苏晚也打开和林一的会话，确认她那边看到林一的「失落 + 配文」。
  await openConversation(pageB, "林一");
  const suCoupleMood = pageB.locator('[data-testid="couple-mood"]');
  await suCoupleMood.waitFor({ state: "visible", timeout: 12000 });
  await waitFor(
    async () => ((await suCoupleMood.innerText()) ?? "").includes(labelOf(KEY.lost)),
    "苏晚的关系空间显示林一的心情「失落」",
  );
  await waitFor(
    async () => ((await suCoupleMood.innerText()) ?? "").includes(NOTE_TIRED),
    "苏晚的关系空间显示林一的配文",
  );
  check(true, "苏晚的关系空间显示林一的心情 + 配文");
  await screenshot(pageB, "shots/mood-couple-space-peer.png");

  const hugBubblesBefore = await bubbleCount(pageB, CARE_TEXT);
  await pageA.locator('[data-testid="couple-mood-care"]').click();
  await waitFor(
    async () => (await bubbleCount(pageB, CARE_TEXT)) > hugBubblesBefore,
    "苏晚页面收到「发个抱抱」消息",
  );
  check(true, `苏晚页面收到关系空间发来的「${CARE_TEXT}」`);

  // ═════════════════ 9. 更换 / 取消 / 重新设置 ═════════════════
  console.log("\n▶ 9. 12 小时内更换 → 取消（配文消失，历史保留）→ 重新设置");
  await openMoodPicker(pageA);
  await waitFor(
    async () =>
      ((await picker(pageA).locator(".mood-current").innerText()) ?? "").includes(
        labelOf(KEY.lost),
      ),
    "更换前当前心情卡显示「失落」",
  );
  const beforeReplace = (await picker(pageA).locator(".mood-current").innerText()).replace(
    /\s+/g,
    " ",
  );
  check(beforeReplace.includes(labelOf(KEY.lost)), "更换前当前心情是「失落」");
  await chooseMood(pageA, KEY.loved);
  await waitOwnMood(pageA, labelOf(KEY.loved));
  check(true, "12 小时内更换为「心动」");
  await waitChatSubMatch(pageB, new RegExp(labelOf(KEY.loved)), "好友聊天头部实时更新为「心动」");

  await openMoodPicker(pageA);
  check(
    (await picker(pageA).locator(".mood-current").count()) === 1,
    "取消前当前心情卡存在",
  );
  await pageA.getByRole("button", { name: /取消心情/ }).first().click();
  await picker(pageA).waitFor({ state: "detached", timeout: 12000 });
  await pageA.waitForTimeout(700);
  await waitOwnMoodGone(pageA);
  check(true, "主动取消后自己的头像下方心情消失");
  await waitMoodEntryLabel(pageA, "设置今天的心情");
  check(true, "侧栏心情入口回到未设置状态");
  await waitChatSubNotMatch(
    pageB,
    new RegExp(labelOf(KEY.loved)),
    "取消后好友聊天头部不再显示心情",
  );
  check(true, "好友侧实时移除心情");

  await openMoodPicker(pageA);
  await waitPickerOptions(pageA, 20, "取消后重新打开选择器");
  check(
    (await picker(pageA).locator(".mood-empty").count()) === 1,
    "取消后重新打开显示 .mood-empty（配文一起消失）",
  );
  check(
    (await picker(pageA).locator(".mood-current").count()) === 0,
    "取消后不再显示当前心情卡",
  );
  check(
    (await noteInput(pageA).inputValue()) === "",
    "取消后配文输入框清空",
  );
  const linAfterCancel = await bootstrapOf(linAuth.token);
  check(!linAfterCancel.me.mood, "取消后 /api/bootstrap 里林一没有心情和配文");
  // 历史会累积（脚本可重复跑），这里只验证「取消不清空历史」：窗口内仍有记录。
  const linHistoryAfterCancel = await historyOf(linAuth.token, 2);
  check(
    linHistoryAfterCancel.days.length === 2 &&
      linHistoryAfterCancel.days.some((day) => Boolean(day.mood)),
    "取消心情不清空历史（窗口内仍有记录）",
  );
  await closeMoodPicker(pageA);

  // 取消后重新设置。
  await openMoodPicker(pageA);
  await chooseMood(pageA, KEY.happy);
  await waitOwnMood(pageA, labelOf(KEY.happy));
  check(true, "取消后可以重新设置心情「开心」");

  // ═════════════════ 10. 到期自动隐藏 ═════════════════
  console.log("\n▶ 10. 12 小时到期自动隐藏（缩短 expiresAt 模拟）");
  await pageA.route("**/api/bootstrap", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (data.me?.mood) data.me.mood.expiresAt = Date.now() + 2500;
    await route.fulfill({ response, json: data });
  });
  await pageA.reload({ waitUntil: "domcontentloaded" });
  await waitForShell(pageA);
  await pageA.waitForTimeout(150);
  await waitMoodEntryLabel(pageA, labelOf(KEY.happy));
  check(true, "刷新后、到期前侧栏心情入口仍是「开心」");
  await waitFor(
    async () =>
      ((await moodEntry(pageA).getAttribute("aria-label")) ?? "") ===
      "设置今天的心情",
    "4 秒后自己的心情自动消失（心情入口回到未设置）",
    10000,
  );
  check(true, "到期后自己的心情自动消失");
  await waitMoodEntryLabel(pageA, "设置今天的心情");
  check(true, "到期后侧栏心情入口回到未设置状态");
  await screenshot(pageA, "shots/mood-expired.png");
  check(
    Boolean((await bootstrapOf(linAuth.token)).me.mood),
    "到期只是前端计时模拟，服务端数据仍有效（用于接下来手机端）",
  );
  await pageA.unroute("**/api/bootstrap");

  // 好友侧：聊天头部 / 会话头像的心情也到点消失。
  await pageB.route("**/api/bootstrap", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (data.me?.mood) data.me.mood.expiresAt = Date.now() + 5000;
    for (const conversation of data.conversations ?? []) {
      if (conversation.peer?.mood) conversation.peer.mood.expiresAt = Date.now() + 5000;
    }
    await route.fulfill({ response, json: data });
  });
  await pageB.reload({ waitUntil: "domcontentloaded" });
  await waitForShell(pageB);
  await pageB.waitForTimeout(150);
  await openConversation(pageB, "林一");
  await waitChatSubMatch(pageB, new RegExp(labelOf(KEY.happy)), "到期前好友聊天头部显示「开心」");
  check(true, "到期前好友聊天头部仍显示「开心」");
  await waitFor(
    async () => !new RegExp(labelOf(KEY.happy)).test(await chatSub(pageB).innerText()),
    "好友聊天头部的心情到点自动消失",
    12000,
  );
  check(true, "到期后好友聊天头部的心情自动消失");
  await waitOwnMoodGone(pageB, 12000);
  check(true, "到期后好友自己的心情标签也自动消失");
  await screenshot(pageB, "shots/mood-expired-friend.png");
  await pageB.unroute("**/api/bootstrap");

  // ═════════════════ 11. 手机 390×844 ═════════════════
  console.log("\n▶ 11. 手机 390×844（我页入口 / 分类 / 历史 / 好友心情面板）");
  ({
    context: mobileContext,
    page: mobilePage,
  } = await newLoggedInPage(browser, suAuth.token, "mobile", {
    viewport: { width: 390, height: 844 },
    mobile: true,
    deviceScaleFactor: 2,
  }));
  pages.push(mobilePage);

  await mobilePage.locator('.sidebar-tab[data-tab="me"]').click();
  await mobilePage.waitForTimeout(500);
  await moodEntry(mobilePage).waitFor({ state: "visible", timeout: 12000 });
  check(true, "手机「我」页能看到心情入口");
  const mobileFriendsEntry = friendsEntry(mobilePage);
  await mobileFriendsEntry.waitFor({ state: "visible", timeout: 12000 });
  check(
    ((await mobileFriendsEntry.innerText()) ?? "").includes("好友心情"),
    "手机「我」页有好友心情入口",
  );
  await mobileFriendsEntry.click();
  await mobilePage
    .locator('[data-testid="friends-mood"]')
    .waitFor({ state: "visible", timeout: 12000 });
  await mobilePage.waitForTimeout(500);
  const mobileLinRow = mobilePage.locator(
    `.friends-mood-row[data-peer-id="${linId}"]`,
  );
  await mobileLinRow.waitFor({ state: "visible", timeout: 12000 });
  check(
    (await mobileLinRow.count()) >= 1,
    "手机好友心情面板能看到林一",
  );
  await screenshot(mobilePage, "shots/mood-friends.png");
  await closeModal(mobilePage, "friends-mood");
  await mobilePage.waitForTimeout(400);

  await mobilePage.locator('.sidebar-tab[data-tab="me"]').click();
  await mobilePage.waitForTimeout(400);
  await moodEntry(mobilePage).click();
  await picker(mobilePage).waitFor({ state: "visible", timeout: 12000 });
  await mobilePage.waitForTimeout(500);
  await waitPickerOptions(mobilePage, 20, "手机端默认显示全部心情");
  check((await moodOptions(mobilePage).count()) === 20, "手机选择器默认 20 个心情");
  await mobilePage.locator('[data-testid="mood-category-low"]').click();
  await waitPickerOptions(mobilePage, 7, "手机端筛选低落");
  check((await moodOptions(mobilePage).count()) === 7, "手机端分类筛选可用（低落 7 个）");
  await historyRoot(mobilePage).waitFor({ state: "visible", timeout: 12000 });
  await waitFor(
    async () => (await historyDays(mobilePage).count()) === MOOD_HISTORY_DAYS,
    `手机端心情日历渲染 ${MOOD_HISTORY_DAYS} 天`,
  );
  check(
    (await historyDays(mobilePage).count()) === MOOD_HISTORY_DAYS,
    "手机端心情日历 14 天完整显示",
  );
  const mobileStatsText = (await historyStats(mobilePage).innerText()).replace(/\s+/g, " ");
  check(/连续记录\s*\d+\s*天/.test(mobileStatsText), "手机端历史统计可见");
  const overflow = await historyRoot(mobilePage).evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  check(
    overflow.scrollWidth <= overflow.clientWidth + 2,
    `手机端历史条不横向溢出（scrollWidth ${overflow.scrollWidth} / clientWidth ${overflow.clientWidth}）`,
  );
  const pickerBox = await picker(mobilePage).boundingBox();
  check(
    Boolean(pickerBox) && pickerBox.width <= 390,
    "手机端心情选择器不超出 390px 视口",
  );
  await screenshot(mobilePage, "shots/mood-mobile.png");
  await screenshot(mobilePage, "shots/mood-history.png", historyRoot(mobilePage));
  await mobilePage.locator('[data-testid="mood-category-all"]').click();
  await waitPickerOptions(mobilePage, 20, "手机端恢复全部");
  await closeModal(mobilePage, "mood-picker");

  // ═════════════════ 收尾：清理心情 + 控制台错误 ═════════════════
  console.log("\n▶ 收尾");
  await resetMood(linAuth.token).catch(() => undefined);
  await resetMood(suAuth.token).catch(() => undefined);

  if (consoleErrors.length > 0) {
    console.error(`\n❌ 控制台/页面错误 ${consoleErrors.length} 条：`);
    for (const error of consoleErrors) console.error(`   - ${error}`);
    process.exitCode = 1;
  } else {
    check(true, "全程无 pageerror / 非 favicon console error");
  }

  if (process.exitCode !== 1) {
    console.log(`\n✅ 心情 2.0 e2e 通过：${checks.length} 项断言`);
    console.log(`   截图 ${shots.length} 张：`);
    for (const shot of shots) console.log(`   - ${shot}`);
  }
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告 ${warnings.length} 条：`);
    for (const warning of warnings) console.log(`   - ${warning}`);
  }
} catch (error) {
  console.error(`\n❌ 心情 2.0 e2e 失败：${error?.stack ?? error}`);
  if (checks.length > 0) {
    console.error(`   失败前已通过 ${checks.length} 项断言：`);
    for (const name of checks) console.error(`   ✔ ${name}`);
  }
  for (const [index, page] of pages.entries()) {
    await page
      .screenshot({ path: path.join(shotsDir, `mood-failure-${index + 1}.png`) })
      .catch(() => undefined);
  }
  if (consoleErrors.length > 0) {
    console.error(`   控制台/页面错误 ${consoleErrors.length} 条：`);
    for (const error of consoleErrors) console.error(`   - ${error}`);
  }
  process.exitCode = 1;
} finally {
  await mobileContext?.close().catch(() => undefined);
  await contextA?.close().catch(() => undefined);
  await contextB?.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}
