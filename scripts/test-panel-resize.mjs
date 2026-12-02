/**
 * 左右两栏宽度可拖拽调节（桌面双栏）· 独立端到端验证。
 *
 * 独立于实现者自测：冻结构建 + 全新 DB 上从零跑一遍交互，覆盖
 *   1. 1440×960 默认态与手柄可见性（aria / role / label / 几何位置 / 默认 304·320）；
 *   2. 鼠标拖拽：左右手柄实时改宽、聊天区同比收窄、拖动中 data-resizing + 关过渡、松手恢复；
 *   3. 持久化：localStorage paopao:sidebar-width / paopao:panel-width 与像素一致，刷新保留；
 *   4. 双击 / Enter 复位 304·320；键盘 ←→ ±24（左右方向相反）、Home / End 到最小 / 最大、aria 同步；
 *   5. 范围限制：左 264–420、右 272–460；两栏都拉满时聊天区仍 ≥400px、无横向溢出；
 *   6. 窗口缩放回收：1440 拖宽 → 1024×768 宽度收进合法范围、无横向溢出，回 1440 仍可用；
 *   7. 折叠互动：⌘B/Ctrl+B 收起左侧手柄消失、展开恢复自定义宽度；右栏「收起」→ 窄条 → 展开恢复；
 *   8. 响应式：390×844 无手柄；1024×768 左柄显示 / 右柄隐藏；≥1180 右柄恢复；
 *   9. 关系模式回归：自定义宽度下打开未绑定会话，关系面板 4 张模式卡正常、右手柄可用、文案不裁切；
 *  10. 视觉截图（默认 / 拖宽 / 深色 / 毛玻璃 / 手机 / 平板），全程零 pageerror / console error。
 *
 * 另含 P1 修复回归（resize.css 末尾 920–1179px 媒体查询）：
 *  - 1024×768 下左手柄可用、拖拽真的改变 `.sidebar` 实际宽度、手柄始终贴合栏边缘；
 *  - 「1024 拖宽 → 切到 1440」宽度连续、不跳变。
 *
 * Usage（先起独立测试服务，不要打 8787 线上库）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-panel-resize.mjs
 *
 *   BASE_URL=http://127.0.0.1:18938 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-panel-resize.mjs
 *
 * 示例独立服务（冻结构建 + 全新 DB）：
 *   BUILD_OUT=.cache/panel-resize-verify-build node scripts/build.mjs
 *   STATIC_DIR=$PWD/.cache/panel-resize-verify-build PORT=18938 \
 *     DB_PATH=$PWD/.data/panel-resize-verify.db node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:18938";
const shotsDir = "shots";
const demoPhone = "13800000001";
const demoCode = "123456";
const isMac = process.platform === "darwin";
const MOD = isMac ? "Meta" : "Control";
const GIF = "panel-resize-lead-";

const SIDEBAR = { default: 304, min: 264, max: 420 };
const PANEL = { default: 320, min: 272, max: 460 };
const CHAT_MIN = 400;
const STEP = 24;
/** 宽度过渡 0.26s；统一用 waitForFunction 等 DOM 数值到位，这里只做兜底。 */
const SETTLE = 350;

await mkdir(shotsDir, { recursive: true });

const checks = [];
const shots = [];
const errors = [];
const warnings = [];
const findings = [];

function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

function finding(severity, title, detail) {
  findings.push({ severity, title, detail });
  console.warn(`\n  ❗[${severity}] ${title}\n     ${detail.replace(/\n/g, "\n     ")}`);
}

function approx(actual, expected, tolerance = 1.5) {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
}

/** 过滤浏览器自身的无害噪声（缺 favicon 的 404），其余 pageerror / console error 一律算失败。 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

async function login() {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone: demoPhone, code: demoCode }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`登录失败 ${demoPhone}: ${JSON.stringify(data)}`);
  return data;
}

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForSelector(".conversation", { timeout: 15000 });
  await page.waitForTimeout(800);
}

async function screenshot(page, file) {
  const path = `${shotsDir}/${file}`;
  await page.screenshot({ path, fullPage: false });
  shots.push(path);
}

/**
 * 一次性读出所有和两栏宽度相关的 DOM 事实：
 * 几何、aria、CSS 变量、localStorage、data-* 状态、横向溢出。
 */
async function measure(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      };
    };
    const handle = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return { exists: false, visible: false };
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        exists: true,
        visible:
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0,
        display: style.display,
        width: rect.width,
        height: rect.height,
        x: rect.x,
        left: rect.left,
        right: rect.right,
        centerX: rect.x + rect.width / 2,
        centerY: rect.y + rect.height / 2,
        ariaNow: Number(el.getAttribute("aria-valuenow")),
        ariaMin: Number(el.getAttribute("aria-valuemin")),
        ariaMax: Number(el.getAttribute("aria-valuemax")),
        role: el.getAttribute("role"),
        orientation: el.getAttribute("aria-orientation"),
        label: el.getAttribute("aria-label"),
        tabIndex: el.tabIndex,
      };
    };
    const shell = document.querySelector(".app-shell");
    const shellStyle = shell ? getComputedStyle(shell) : null;
    const sidebarEl = document.querySelector(".sidebar");
    const panelEl = document.querySelector(".couple-panel");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      shell: box(".app-shell"),
      sidebar: box(".sidebar"),
      chat: box(".chat"),
      panel: box('[data-testid="relationship-panel"]'),
      left: handle('[data-testid="sidebar-resizer"]'),
      right: handle('[data-testid="panel-resizer"]'),
      resizing: shell?.getAttribute("data-resizing") ?? null,
      sidebarCollapsed: shell?.getAttribute("data-sidebar-collapsed") ?? null,
      panelCollapsed: shell?.getAttribute("data-panel-collapsed") ?? null,
      vars: {
        sidebar: shellStyle?.getPropertyValue("--sidebar-w").trim() ?? "",
        panel: shellStyle?.getPropertyValue("--panel-w").trim() ?? "",
      },
      transitions: {
        sidebar: sidebarEl ? getComputedStyle(sidebarEl).transitionProperty : "",
        panel: panelEl ? getComputedStyle(panelEl).transitionProperty : "",
      },
      stored: {
        sidebar: localStorage.getItem("paopao:sidebar-width"),
        panel: localStorage.getItem("paopao:panel-width"),
      },
      modePicker: {
        count: document.querySelectorAll(".mode-picker").length,
        cards: document.querySelectorAll(".mode-picker .mode-card").length,
        cardIds: [...document.querySelectorAll(".mode-picker .mode-card")].map((card) =>
          card.getAttribute("data-testid"),
        ),
        title: document.querySelector('[data-testid="relationship-panel"] h2')?.textContent ?? null,
      },
      overflow: {
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
        innerWidth: window.innerWidth,
      },
      activeConversation:
        document.querySelector(".conversation.active .conversation-name")?.textContent?.trim() ??
        null,
      conversationCount: document.querySelectorAll(".conversation").length,
    };
  });
}

async function waitWidths(page, expected) {
  // 阈值必须紧（栏宽最终是整数像素）：松到 1.5 会在 0.26s 宽度过渡的尾段就放行，
  // 随后立刻读到的 rect 还差 1–2px，localStorage 断言会假失败。
  await page.waitForFunction(
    (exp) => {
      const width = (selector) => {
        const el = document.querySelector(selector);
        return el ? el.getBoundingClientRect().width : Number.NaN;
      };
      if (exp.sidebar != null && Math.abs(width(".sidebar") - exp.sidebar) > 0.6) return false;
      if (
        exp.panel != null &&
        Math.abs(width('[data-testid="relationship-panel"]') - exp.panel) > 0.6
      ) {
        return false;
      }
      if (exp.chat != null && Math.abs(width(".chat") - exp.chat) > 0.6) return false;
      return true;
    },
    expected,
    { timeout: 6000 },
  );
  await page.waitForTimeout(50);
  return measure(page);
}

/** 拖动手柄：按下 → 移动 deltaX →（可选 mid 检查）→ 松开。 */
async function dragHandle(page, testId, deltaX, { during } = {}) {
  const locator = page.locator(`[data-testid="${testId}"]`);
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  const box = await locator.boundingBox();
  if (!box) throw new Error(`无法拖动 ${testId}：手柄不可见`);
  const fromX = box.x + box.width / 2;
  const fromY = box.y + box.height / 2;
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page
    .waitForFunction(
      () => document.querySelector(".app-shell")?.getAttribute("data-resizing") === "true",
      null,
      { timeout: 3000 },
    )
    .catch(() => undefined);
  await page.mouse.move(fromX + deltaX, fromY, { steps: 10 });
  if (during) await during();
  await page.mouse.up();
  await page
    .waitForFunction(
      () => document.querySelector(".app-shell")?.getAttribute("data-resizing") !== "true",
      null,
      { timeout: 3000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(SETTLE);
}

async function pressKeys(page, testId, keys) {
  await page.locator(`[data-testid="${testId}"]`).focus();
  for (const key of keys) await page.keyboard.press(key);
}

/** 键盘调整后：aria 立即变、像素宽度带过渡，统一等两者都到位。 */
async function waitKeyboardResult(page, testId, expected, elementSelector) {
  await page.waitForFunction(
    ({ testId, expected }) => {
      const el = document.querySelector(`[data-testid="${testId}"]`);
      return el ? Number(el.getAttribute("aria-valuenow")) === expected : false;
    },
    { testId, expected },
    { timeout: 5000 },
  );
  await page.waitForFunction(
    ({ selector, expected }) => {
      const el = document.querySelector(selector);
      return el ? Math.abs(el.getBoundingClientRect().width - expected) <= 0.6 : false;
    },
    { selector: elementSelector, expected },
    { timeout: 5000 },
  );
  await page.waitForTimeout(50);
  return measure(page);
}

/** 左柄 → .sidebar；右柄 → 关系面板。 */
function elementForSide(side) {
  return side === "left" ? ".sidebar" : '[data-testid="relationship-panel"]';
}

function handleId(side) {
  return side === "left" ? "sidebar-resizer" : "panel-resizer";
}

function assertStored(measured, side, label) {
  const key = side === "left" ? "sidebar" : "panel";
  const width = Math.round(measured[key].width);
  check(
    measured.stored[key] === String(width),
    `${label}：localStorage paopao:${key}-width=${width}px（实际 ${measured.stored[key]}）`,
  );
}

async function assertHandle(measured, side, expected, label) {
  const handle = side === "left" ? measured.left : measured.right;
  const spec = side === "left" ? SIDEBAR : PANEL;
  check(handle.exists && handle.visible, `${label}：手柄可见`);
  check(handle.role === "separator", `${label}：role="separator"`);
  check(handle.orientation === "vertical", `${label}：aria-orientation="vertical"`);
  check(
    handle.label === (side === "left" ? "调整会话列表宽度" : "调整右侧信息栏宽度"),
    `${label}：aria-label 正确（${handle.label}）`,
  );
  check(handle.ariaNow === expected, `${label}：aria-valuenow=${expected}（实际 ${handle.ariaNow}）`);
  check(handle.ariaMin === spec.min, `${label}：aria-valuemin=${spec.min}`);
  check(handle.ariaMax <= spec.max && handle.ariaMax >= spec.min, `${label}：aria-valuemax 在合法范围（${handle.ariaMax}）`);
  check(handle.tabIndex === 0, `${label}：可键盘聚焦（tabIndex=0）`);
}

function assertNoHorizontalOverflow(measured, label) {
  check(
    measured.overflow.documentWidth <= measured.overflow.innerWidth,
    `${label}：无横向溢出（scrollWidth ${measured.overflow.documentWidth} ≤ ${measured.overflow.innerWidth}）`,
  );
}

function assertHandleInsideShell(measured, side, label) {
  const handle = side === "left" ? measured.left : measured.right;
  check(
    handle.left >= measured.shell.left - 1 && handle.right <= measured.shell.right + 1,
    `${label}：手柄在应用外壳内`,
  );
}

console.log(`\n左右两栏宽度调节 E2E · 目标服务 ${base}\n`);

// ---------------------------------------------------------------------------
// 准备：API 验证码登录 demo 账号，拿 token 注入 localStorage（本机记住登录态）。
// ---------------------------------------------------------------------------
const session = await login();
check(session.user?.name === "林一", "演示账号林一（13800000001）验证码登录成功");
const token = session.token;

let browser;
const contexts = [];
try {
  browser = await chromium.launch({ headless: true });

  // =========================================================================
  // 1. 桌面 1440×960：默认宽度、手柄可见性、aria 语义、几何位置
  // =========================================================================
  const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(desktopContext);
  await desktopContext.addInitScript((value) => {
    localStorage.setItem("paopao_token", value);
  }, token);
  const page = await desktopContext.newPage();
  trackPage(page, "desktop-1440");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);

  let state = await measure(page);
  check(Math.abs(state.viewport.width - 1440) <= 0, "视口为 1440×960");
  check(state.shell !== null && state.shell.width > 0, "应用外壳渲染");
  check(state.conversationCount >= 3, "会话列表有数据（页面正常渲染）");

  await assertHandle(state, "left", SIDEBAR.default, "默认态左柄");
  await assertHandle(state, "right", PANEL.default, "默认态右柄");
  check(Math.abs(state.sidebar.width - SIDEBAR.default) <= 1.5, `默认 .sidebar 宽 304px（实际 ${state.sidebar.width.toFixed(1)}）`);
  check(Math.abs(state.panel.width - PANEL.default) <= 1.5, `默认右面板宽 320px（实际 ${state.panel.width.toFixed(1)}）`);
  check(state.vars.sidebar === "304px", `--sidebar-w 默认 304px（实际 ${state.vars.sidebar}）`);
  check(state.vars.panel === "320px", `--panel-w 默认 320px（实际 ${state.vars.panel}）`);
  check(state.resizing === null, "默认没有 data-resizing");
  check(Math.abs(state.chat.width - (state.shell.width - SIDEBAR.default - PANEL.default - 2)) <= 2, `默认聊天区宽度合理（${state.chat.width.toFixed(1)}）`);
  assertStored(state, "left", "默认态");
  assertStored(state, "right", "默认态");
  check(
    Math.abs(state.left.centerX - state.sidebar.right) <= 1.5,
    "左柄中心压在会话列表右边缘上",
  );
  check(
    Math.abs(state.right.centerX - state.panel.left) <= 1.5,
    "右柄中心压在右侧面板左边缘上",
  );
  assertNoHorizontalOverflow(state, "默认 1440");
  await screenshot(page, `${GIF}01-default-1440.png`);

  // =========================================================================
  // 2. 鼠标拖拽：左柄 +80、右柄 -120；拖动中 data-resizing / 无过渡；松手恢复
  // =========================================================================
  await dragHandle(page, "sidebar-resizer", 80, {
    during: async () => {
      const during = await measure(page);
      check(during.resizing === "true", "拖左柄过程中 .app-shell[data-resizing=true]");
      check(during.transitions.sidebar === "none", "拖左柄过程中 .sidebar 无宽度过渡");
      check(during.left.ariaNow === 384, `拖左柄过程中 aria-valuenow 实时到 384（实际 ${during.left.ariaNow}）`);
      check(Math.abs(during.sidebar.width - 384) <= 1.5, `拖左柄过程中 .sidebar 实时到 384px（实际 ${during.sidebar.width.toFixed(1)}）`);
    },
  });
  state = await waitWidths(page, { sidebar: 384, chat: 790 - 80, panel: PANEL.default });
  check(Math.abs(state.sidebar.width - 384) <= 1.5, `左柄右拖 +80：.sidebar 同比增加到 384px（实际 ${state.sidebar.width.toFixed(1)}）`);
  check(Math.abs(state.chat.width - 710) <= 1.5, `左柄右拖 +80：.chat 相应变窄到 710px（实际 ${state.chat.width.toFixed(1)}）`);
  check(Math.abs(state.panel.width - PANEL.default) <= 1.5, "左柄拖拽不影响右面板宽度");
  check(state.resizing === null, "松手后 data-resizing 消失");
  check(state.transitions.sidebar !== "none", "松手后 .sidebar 宽度过渡恢复");
  check(state.left.ariaNow === 384, "松手后左柄 aria-valuenow=384");
  assertStored(state, "left", "左柄拖后");

  await dragHandle(page, "panel-resizer", -120, {
    during: async () => {
      const during = await measure(page);
      check(during.resizing === "true", "拖右柄过程中 .app-shell[data-resizing=true]");
      check(during.transitions.panel === "none", "拖右柄过程中右面板无宽度过渡");
      check(during.right.ariaNow === 440, `拖右柄过程中 aria-valuenow 实时到 440（实际 ${during.right.ariaNow}）`);
      check(Math.abs(during.panel.width - 440) <= 1.5, `拖右柄过程中右面板实时到 440px（实际 ${during.panel.width.toFixed(1)}）`);
    },
  });
  state = await waitWidths(page, { sidebar: 384, panel: 440, chat: 790 - 80 - 120 });
  check(Math.abs(state.panel.width - 440) <= 1.5, `右柄左拖 -120：右面板变宽到 440px（实际 ${state.panel.width.toFixed(1)}）`);
  check(Math.abs(state.chat.width - 590) <= 1.5, `右柄左拖 -120：.chat 相应变窄到 590px（实际 ${state.chat.width.toFixed(1)}）`);
  check(Math.abs(state.sidebar.width - 384) <= 1.5, "右柄拖拽不影响会话列表宽度");
  check(state.right.ariaNow === 440, "松手后右柄 aria-valuenow=440");
  assertStored(state, "right", "右柄拖后");
  await screenshot(page, `${GIF}02-widened-1440.png`);

  // =========================================================================
  // 3. 持久化：localStorage 与像素一致；刷新后保留
  // =========================================================================
  state = await measure(page);
  assertStored(state, "left", "持久化前");
  assertStored(state, "right", "持久化前");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(page);
  state = await waitWidths(page, { sidebar: 384, panel: 440 });
  check(Math.abs(state.sidebar.width - 384) <= 1.5, `刷新后左栏保持 384px（实际 ${state.sidebar.width.toFixed(1)}）`);
  check(Math.abs(state.panel.width - 440) <= 1.5, `刷新后右栏保持 440px（实际 ${state.panel.width.toFixed(1)}）`);
  check(state.left.ariaNow === 384, "刷新后左柄 aria-valuenow=384");
  check(state.right.ariaNow === 440, "刷新后右柄 aria-valuenow=440");
  assertStored(state, "left", "刷新后");
  assertStored(state, "right", "刷新后");
  check(Math.abs(state.left.centerX - state.sidebar.right) <= 1.5, "刷新后左柄仍贴合栏边缘");
  check(Math.abs(state.right.centerX - state.panel.left) <= 1.5, "刷新后右柄仍贴合栏边缘");

  // =========================================================================
  // 4. 双击 / Enter 复位 + 键盘 ←→ / Home / End
  // =========================================================================
  const activeBeforeKeys = state.activeConversation;
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  state = await waitWidths(page, { sidebar: SIDEBAR.default });
  check(Math.abs(state.sidebar.width - SIDEBAR.default) <= 1.5, `双击左柄复位 304px（实际 ${state.sidebar.width.toFixed(1)}）`);
  check(state.left.ariaNow === SIDEBAR.default, "双击复位后左柄 aria-valuenow=304");
  assertStored(state, "left", "双击左柄复位后");
  await page.locator('[data-testid="panel-resizer"]').dblclick();
  state = await waitWidths(page, { panel: PANEL.default });
  check(Math.abs(state.panel.width - PANEL.default) <= 1.5, `双击右柄复位 320px（实际 ${state.panel.width.toFixed(1)}）`);
  check(state.right.ariaNow === PANEL.default, "双击复位后右柄 aria-valuenow=320");
  assertStored(state, "right", "双击右柄复位后");

  // Enter 复位：先拖出自定义宽度
  await pressKeys(page, "sidebar-resizer", ["ArrowRight", "ArrowRight"]);
  state = await waitKeyboardResult(page, "sidebar-resizer", SIDEBAR.default + STEP * 2, ".sidebar");
  check(Math.abs(state.sidebar.width - 352) <= 1.5, "键盘 ArrowRight×2 后左栏 352px");
  await pressKeys(page, "panel-resizer", ["ArrowLeft", "ArrowLeft"]);
  state = await waitKeyboardResult(page, "panel-resizer", PANEL.default + STEP * 2, elementForSide("right"));
  check(Math.abs(state.panel.width - 368) <= 1.5, "键盘 ArrowLeft×2 后右栏 368px（右柄方向相反：向左变宽）");
  await page.keyboard.press("Enter");
  state = await waitKeyboardResult(page, "panel-resizer", PANEL.default, elementForSide("right"));
  check(Math.abs(state.panel.width - PANEL.default) <= 1.5, "右柄聚焦按 Enter 复位 320px");
  await page.locator('[data-testid="sidebar-resizer"]').focus();
  await page.keyboard.press("Enter");
  state = await waitKeyboardResult(page, "sidebar-resizer", SIDEBAR.default, ".sidebar");
  check(Math.abs(state.sidebar.width - SIDEBAR.default) <= 1.5, "左柄聚焦按 Enter 复位 304px");
  check(state.left.ariaNow === SIDEBAR.default && state.right.ariaNow === PANEL.default, "Enter 复位后两柄 aria 同步 304/320");
  assertStored(state, "left", "Enter 复位后");
  assertStored(state, "right", "Enter 复位后");

  // 键盘 ←→：左柄 ArrowRight 变宽、ArrowLeft 变窄；每次 ±24
  await page.locator('[data-testid="sidebar-resizer"]').focus();
  for (const [key, expected] of [
    ["ArrowRight", 328],
    ["ArrowRight", 352],
    ["ArrowLeft", 328],
    ["ArrowLeft", 304],
  ]) {
    await page.keyboard.press(key);
    state = await waitKeyboardResult(page, "sidebar-resizer", expected, ".sidebar");
    check(
      Math.abs(state.sidebar.width - expected) <= 1.5 && state.left.ariaNow === expected,
      `左柄 ${key} → ${expected}px（实际 ${state.sidebar.width.toFixed(1)}，aria ${state.left.ariaNow}）`,
    );
  }
  await page.keyboard.press("Home");
  state = await waitKeyboardResult(page, "sidebar-resizer", SIDEBAR.min, ".sidebar");
  check(state.sidebar.width - SIDEBAR.min <= 1.5 && state.left.ariaNow === SIDEBAR.min, "左柄 Home → 最小 264px");
  await page.keyboard.press("End");
  state = await waitKeyboardResult(page, "sidebar-resizer", SIDEBAR.max, ".sidebar");
  check(state.sidebar.width - SIDEBAR.max <= 1.5 && state.left.ariaNow === SIDEBAR.max, "左柄 End → 最大 420px");
  await page.keyboard.press("ArrowLeft");
  state = await waitKeyboardResult(page, "sidebar-resizer", SIDEBAR.max - STEP, ".sidebar");
  check(state.sidebar.width - (SIDEBAR.max - STEP) <= 1.5, "左柄 ArrowLeft → 396px");

  // 右柄 ←→：ArrowLeft 变宽、ArrowRight 变窄；每次 ±24
  await page.locator('[data-testid="panel-resizer"]').focus();
  for (const [key, expected] of [
    ["ArrowLeft", 344],
    ["ArrowLeft", 368],
    ["ArrowRight", 344],
    ["ArrowRight", 320],
  ]) {
    await page.keyboard.press(key);
    state = await waitKeyboardResult(page, "panel-resizer", expected, elementForSide("right"));
    check(
      Math.abs(state.panel.width - expected) <= 1.5 && state.right.ariaNow === expected,
      `右柄 ${key} → ${expected}px（实际 ${state.panel.width.toFixed(1)}，aria ${state.right.ariaNow}）`,
    );
  }
  await page.keyboard.press("Home");
  state = await waitKeyboardResult(page, "panel-resizer", PANEL.min, elementForSide("right"));
  check(state.panel.width - PANEL.min <= 1.5 && state.right.ariaNow === PANEL.min, "右柄 Home → 最小 272px");
  await page.keyboard.press("End");
  state = await waitKeyboardResult(page, "panel-resizer", PANEL.max, elementForSide("right"));
  check(state.panel.width - PANEL.max <= 1.5 && state.right.ariaNow === PANEL.max, "右柄 End → 最大 460px");
  await page.keyboard.press("ArrowRight");
  state = await waitKeyboardResult(page, "panel-resizer", PANEL.max - STEP, elementForSide("right"));
  check(state.panel.width - (PANEL.max - STEP) <= 1.5, "右柄 ArrowRight → 436px");
  check(
    state.activeConversation === activeBeforeKeys,
    "键盘调整宽度没有误触全局方向键快捷键（当前会话不变）",
  );
  await page.waitForTimeout(SETTLE);

  // =========================================================================
  // 5. 范围限制：拖到极窄 / 极宽；两栏同时拉满时聊天区 ≥400px、无横向溢出
  // =========================================================================
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  await page.locator('[data-testid="panel-resizer"]').dblclick();
  await waitWidths(page, { sidebar: SIDEBAR.default, panel: PANEL.default });

  await dragHandle(page, "sidebar-resizer", 400);
  state = await waitWidths(page, { sidebar: SIDEBAR.max });
  check(Math.abs(state.sidebar.width - SIDEBAR.max) <= 1.5, `左柄拖到极宽停在 420px（≤420，实际 ${state.sidebar.width.toFixed(1)}）`);
  check(state.left.ariaNow === SIDEBAR.max, "左柄极宽时 aria-valuenow=420");
  await dragHandle(page, "sidebar-resizer", -400);
  state = await waitWidths(page, { sidebar: SIDEBAR.min });
  check(Math.abs(state.sidebar.width - SIDEBAR.min) <= 1.5, `左柄拖到极窄停在 264px（实际 ${state.sidebar.width.toFixed(1)}）`);
  check(state.left.ariaNow === SIDEBAR.min, "左柄极窄时 aria-valuenow=264");

  await dragHandle(page, "panel-resizer", -400);
  state = await waitWidths(page, { panel: PANEL.max });
  check(Math.abs(state.panel.width - PANEL.max) <= 1.5, `右柄拖到极宽停在 460px（≤460，实际 ${state.panel.width.toFixed(1)}）`);
  check(state.right.ariaNow === PANEL.max, "右柄极宽时 aria-valuenow=460");
  await dragHandle(page, "panel-resizer", 400);
  state = await waitWidths(page, { panel: PANEL.min });
  check(Math.abs(state.panel.width - PANEL.min) <= 1.5, `右柄拖到极窄停在 272px（实际 ${state.panel.width.toFixed(1)}）`);
  check(state.right.ariaNow === PANEL.min, "右柄极窄时 aria-valuenow=272");

  // P2 修复回归：侧栏拉到最小 264px 时，群会话行的时间戳不能越过行右缘
  // （修复前 .conversation-top 的 min-content > 可用宽度，时间戳被侧栏 overflow:hidden 裁半截；
  //  修复后名字列可收缩 + 省略号，时间戳完整）。若哪天又回归，这里会记为 P2 warning 并保留证据。
  const minWidthClip = await page.evaluate(() => {
    const sidebar = document.querySelector(".sidebar");
    const sidebarRight = sidebar.getBoundingClientRect().right;
    return [...document.querySelectorAll(".conversation")]
      .map((row) => {
        const time = row.querySelector(".conversation-time");
        const name = row.querySelector(".conversation-name");
        if (!time || !name) return null;
        const rowRight = row.getBoundingClientRect().right;
        const timeRect = time.getBoundingClientRect();
        const overflowPx = timeRect.right - rowRight;
        if (overflowPx <= 0.5) return null;
        return {
          name: name.textContent.trim(),
          timeText: time.textContent.trim(),
          overflowPx: +overflowPx.toFixed(1),
          timeRight: +timeRect.right.toFixed(1),
          sidebarRight: +sidebarRight.toFixed(1),
        };
      })
      .filter(Boolean);
  });
  await screenshot(page, `${GIF}08-sidebar-min-264.png`);
  if (minWidthClip.length) {
    finding(
      "P2",
      "侧栏拉到最小 264px 时群会话行的时间戳被裁切（回归）",
      `${minWidthClip
        .map((item) => `「${item.name}」时间戳「${item.timeText}」越过行右缘 ${item.overflowPx}px`)
        .join("；")}；侧栏右缘 x=${minWidthClip[0].sidebarRight}，overflow:hidden 把文字裁掉半截。` +
        "属最小宽度 264px 暴露的既有行内布局问题（.conversation-top 的 min-content 宽度 > 可用宽度），" +
        "不阻塞功能、不影响横向溢出；建议给 .conversation-top/.conversation-bottom 补 min-width:0，或把左栏最小宽度提高到 ≥272px。",
    );
    warn(`侧栏最小 264px：${minWidthClip.length} 行时间戳越过行右缘（详见报告 P2）`);
  } else {
    check(true, "侧栏最小 264px 时会话行时间戳未被裁切（P2 修复回归）");
    const minWidthReadability = await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".conversation")];
      const times = rows
        .map((row) => {
          const time = row.querySelector(".conversation-time");
          if (!time) return null;
          const rowRect = row.getBoundingClientRect();
          const timeRect = time.getBoundingClientRect();
          return {
            name: row.querySelector(".conversation-name")?.textContent?.trim() ?? "",
            text: time.textContent?.trim() ?? "",
            horizontallyClipped: time.scrollWidth > time.clientWidth + 1,
            outsideRow:
              timeRect.right > rowRect.right + 0.5 || timeRect.left < rowRect.left - 0.5,
          };
        })
        .filter(Boolean);
      const badTimes = times.filter(
        (item) => item.horizontallyClipped || item.outsideRow,
      );
      const name = document.querySelector(".conversation .conversation-name");
      const nameStyle = name ? getComputedStyle(name) : null;
      return {
        total: times.length,
        badTimes,
        nameMinWidth: nameStyle?.minWidth ?? null,
        nameFlexShrink: nameStyle?.flexShrink ?? null,
        nameOverflow: nameStyle?.overflow ?? null,
        nameTextOverflow: nameStyle?.textOverflow ?? null,
      };
    });
    check(
      minWidthReadability.badTimes.length === 0,
      `侧栏最小 264px 时全部 ${minWidthReadability.total} 个时间戳完整可读（不越界 / 不横向截断）`,
    );
    check(
      minWidthReadability.nameMinWidth === "0px" &&
        minWidthReadability.nameFlexShrink !== "0",
      `侧栏最小 264px 时名字列可收缩（min-width=${minWidthReadability.nameMinWidth}、flex-shrink=${minWidthReadability.nameFlexShrink}）`,
    );
    check(
      minWidthReadability.nameOverflow === "hidden" &&
        minWidthReadability.nameTextOverflow === "ellipsis",
      `名字超长时走省略号（overflow=${minWidthReadability.nameOverflow}、text-overflow=${minWidthReadability.nameTextOverflow}）`,
    );
  }

  // 两栏都拉到 End（键盘）：420 + 460，聊天区必须还有 ≥400px
  await page.locator('[data-testid="sidebar-resizer"]').focus();
  await page.keyboard.press("End");
  await waitKeyboardResult(page, "sidebar-resizer", SIDEBAR.max, ".sidebar");
  await page.locator('[data-testid="panel-resizer"]').focus();
  await page.keyboard.press("End");
  state = await waitKeyboardResult(page, "panel-resizer", PANEL.max, elementForSide("right"));
  check(Math.abs(state.sidebar.width - SIDEBAR.max) <= 1.5, "两栏拉满：左栏 420px");
  check(Math.abs(state.panel.width - PANEL.max) <= 1.5, "两栏拉满：右栏 460px");
  check(state.chat.width >= CHAT_MIN, `两栏拉满：聊天区仍 ≥400px（实际 ${state.chat.width.toFixed(1)}）`);
  check(state.chat.width - CHAT_MIN >= 0, "两栏拉满：聊天区没有被挤到 0");
  check(state.left.ariaMax === SIDEBAR.max && state.right.ariaMax === PANEL.max, "两栏拉满后 aria-valuemax 仍为 420/460");
  assertHandleInsideShell(state, "left", "两栏拉满");
  assertHandleInsideShell(state, "right", "两栏拉满");
  assertNoHorizontalOverflow(state, "两栏拉满");

  // =========================================================================
  // 6. 窗口缩放回收：1440 拉满 → 1024×768 → 回 1440 仍可用
  // =========================================================================
  check(state.sidebar.width > 400 && state.panel.width > 400, "窗口缩小前两栏都处于自定义宽态");
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(900);
  state = await measure(page);
  check(state.viewport.width === 1024, "视口切到 1024×768");
  check(state.left.visible, "1024×768：左手柄仍显示（≥920 双栏）");
  check(!state.right.visible, "1024×768：右手柄不显示（右栏本身隐藏）");
  check(state.panel === null || state.panel.width === 0 || state.right.display === "none", "1024×768：右侧面板隐藏");
  check(
    state.left.ariaNow >= SIDEBAR.min && state.left.ariaNow <= SIDEBAR.max,
    `1024×768：左栏宽度收进合法范围（${state.left.ariaNow}px）`,
  );
  check(
    state.right.ariaNow >= PANEL.min && state.right.ariaNow <= PANEL.max,
    `1024×768：右栏宽度收进合法范围（${state.right.ariaNow}px）`,
  );
  check(
    Number(state.vars.sidebar.replace("px", "")) >= SIDEBAR.min &&
      Number(state.vars.sidebar.replace("px", "")) <= SIDEBAR.max,
    `1024×768：--sidebar-w 在合法范围（${state.vars.sidebar}）`,
  );
  check(
    Number(state.vars.panel.replace("px", "")) >= PANEL.min &&
      Number(state.vars.panel.replace("px", "")) <= PANEL.max,
    `1024×768：--panel-w 在合法范围（${state.vars.panel}）`,
  );
  assertNoHorizontalOverflow(state, "1024×768");

  check(state.chat.width >= CHAT_MIN, `1024×768：聊天区仍 ≥400px（实际 ${state.chat.width.toFixed(1)}）`);

  // P1 修复回归（resize.css 920–1179 媒体查询）：1024 下左栏必须真的跟随 --sidebar-w，
  // 手柄贴合栏边缘、拖拽生效，而不是只改 aria / localStorage。
  check(
    Math.abs(state.sidebar.width - state.left.ariaNow) <= 1.5,
    `1024×768：.sidebar 实际宽度跟随状态（实际 ${state.sidebar.width.toFixed(1)}px / aria ${state.left.ariaNow}px）`,
  );
  check(
    Math.abs(state.left.centerX - state.sidebar.right) <= 1.5,
    `1024×768：左手柄贴合会话列表边缘（错位 ${(state.left.centerX - state.sidebar.right).toFixed(1)}px）`,
  );
  check(
    Math.abs(Number(state.vars.sidebar.replace("px", "")) - state.sidebar.width) <= 1.5,
    `1024×768：--sidebar-w 与 .sidebar 实际宽度一致（${state.vars.sidebar}）`,
  );

  // 1024×768 下拉宽 60px：真实栏宽同步增加、手柄继续贴边（修复前只会改 aria、栏宽不动）
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  await waitWidths(page, { sidebar: SIDEBAR.default });
  const tabletGrew = SIDEBAR.default + 60;
  await dragHandle(page, "sidebar-resizer", 60);
  state = await waitWidths(page, { sidebar: tabletGrew });
  check(
    Math.abs(state.sidebar.width - tabletGrew) <= 1.5,
    `1024×768：拖左手柄 +60 真实改宽（304 → ${state.sidebar.width.toFixed(1)}px）`,
  );
  check(state.left.ariaNow === tabletGrew, `1024×768：拖拽后 aria-valuenow=${tabletGrew}`);
  check(
    Math.abs(state.left.centerX - state.sidebar.right) <= 1.5,
    "1024×768：拖拽后左手柄仍贴合栏边缘",
  );
  assertNoHorizontalOverflow(state, "1024×768 拖拽后");
  const widthBeforeWiden = state.sidebar.width;

  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForTimeout(900);
  state = await measure(page);
  check(state.viewport.width === 1440, "视口回到 1440×960");
  check(
    Math.abs(state.sidebar.width - widthBeforeWiden) <= 1.5,
    `1024 拖宽 → 切到 1440：宽度连续不跳变（${widthBeforeWiden.toFixed(1)} → ${state.sidebar.width.toFixed(1)}px）`,
  );
  check(
    Math.abs(state.left.centerX - state.sidebar.right) <= 1.5,
    "回到 1440：左手柄仍贴合栏边缘",
  );
  check(state.left.visible && state.right.visible, "回到 1440：左右手柄恢复显示");
  check(
    state.left.ariaNow >= SIDEBAR.min && state.left.ariaNow <= SIDEBAR.max,
    `回到 1440：左栏宽度仍合法（${state.left.ariaNow}px）`,
  );
  check(
    state.right.ariaNow >= PANEL.min && state.right.ariaNow <= PANEL.max,
    `回到 1440：右栏宽度仍合法（${state.right.ariaNow}px）`,
  );
  // 复位后拖一下确认仍然可用
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  await page.locator('[data-testid="panel-resizer"]').dblclick();
  await waitWidths(page, { sidebar: SIDEBAR.default, panel: PANEL.default });
  await dragHandle(page, "sidebar-resizer", 40);
  state = await waitWidths(page, { sidebar: SIDEBAR.default + 40 });
  check(Math.abs(state.sidebar.width - (SIDEBAR.default + 40)) <= 1.5, "回到 1440 后拖拽仍可用（304→344）");
  assertNoHorizontalOverflow(state, "回到 1440");
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  await waitWidths(page, { sidebar: SIDEBAR.default });

  // =========================================================================
  // 7. 折叠互动：⌘B/Ctrl+B 收起左侧；右栏「收起」→ 窄条 → 展开
  // =========================================================================
  await pressKeys(page, "sidebar-resizer", ["ArrowRight", "ArrowRight"]);
  await waitKeyboardResult(page, "sidebar-resizer", 352, ".sidebar");
  await pressKeys(page, "panel-resizer", ["ArrowLeft", "ArrowLeft"]);
  state = await waitKeyboardResult(page, "panel-resizer", 368, elementForSide("right"));

  await page.keyboard.press(`${MOD}+b`);
  await waitWidths(page, { sidebar: 68 });
  state = await measure(page);
  check(state.sidebarCollapsed === "true", "⌘B/Ctrl+B 收起左侧（data-sidebar-collapsed=true）");
  check(!state.left.visible, "左侧收起后左手柄不显示");
  check(
    state.left.exists === false || state.left.display === "none",
    "左侧收起后左手柄从布局中移除（条件渲染）",
  );
  await page.keyboard.press(`${MOD}+b`);
  state = await waitWidths(page, { sidebar: 352 });
  check(state.sidebarCollapsed === null, "再次 ⌘B/Ctrl+B 展开左侧");
  check(state.left.visible, "展开后左手柄恢复显示");
  check(Math.abs(state.sidebar.width - 352) <= 1.5, `展开后恢复收起前自定义宽度 352px（实际 ${state.sidebar.width.toFixed(1)}）`);
  check(state.left.ariaNow === 352, "展开后左柄 aria-valuenow=352");

  const collapsePanelButton = page.locator(
    '[data-testid="relationship-panel"] button[aria-label^="收起"]',
  );
  check((await collapsePanelButton.count()) === 1, "右栏头部有「收起」按钮（aria-label^=收起）");
  await collapsePanelButton.click();
  await waitWidths(page, { panel: 58 });
  state = await measure(page);
  check(state.panelCollapsed === "true", "右栏收起（data-panel-collapsed=true）");
  check(!state.right.visible, "右栏收起后右手柄不显示");
  const rail = page.locator(".panel-rail-expand");
  check((await rail.count()) === 1, "右栏收起后出现窄条展开按钮");
  await rail.click();
  state = await waitWidths(page, { panel: 368 });
  check(state.panelCollapsed === null, "右栏展开（data-panel-collapsed 清除）");
  check(state.right.visible, "右栏展开后右手柄恢复显示");
  check(Math.abs(state.panel.width - 368) <= 1.5, `右栏展开后恢复收起前自定义宽度 368px（实际 ${state.panel.width.toFixed(1)}）`);
  check(state.right.ariaNow === 368, "右栏展开后右柄 aria-valuenow=368");
  check(state.left.ariaNow === 352, "左栏自定义宽度在右栏折叠互动中不受影响");

  // 复位，让后面的响应式 / 关系模式从默认态开始
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  await page.locator('[data-testid="panel-resizer"]').dblclick();
  await waitWidths(page, { sidebar: SIDEBAR.default, panel: PANEL.default });

  // =========================================================================
  // 8. 响应式：手机 390 / 平板 1024 / 1180 断点
  // =========================================================================
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(900);
  // 手机截图取会话列表页：若当前停在聊天页（chat-open），先点「返回」，
  // 会话列表页同样不能出现手柄。
  const mobileBack = page.locator('.chat-head button[aria-label="返回"]');
  if (await mobileBack.isVisible().catch(() => false)) {
    await mobileBack.click();
    await page.waitForTimeout(700);
  }
  state = await measure(page);
  check(
    !(await page.locator(".app-shell").getAttribute("class"))?.includes("chat-open"),
    "390×844：处于会话列表页（非 chat-open）",
  );
  check(state.viewport.width === 390, "视口切到手机 390×844");
  check(!state.left.visible, "390×844：左手柄不显示");
  check(!state.right.visible, "390×844：右手柄不显示");
  check(state.left.display === "none" && state.right.display === "none", "390×844：两柄 display:none");
  check(state.conversationCount >= 3, "390×844：会话列表正常渲染");
  assertNoHorizontalOverflow(state, "390×844");
  await screenshot(page, `${GIF}05-mobile-390.png`);

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(900);
  state = await measure(page);
  check(state.left.visible, "1024×768：左手柄显示");
  check(!state.right.visible, "1024×768：右手柄不显示");
  check(state.panel === null || state.panel.width === 0, "1024×768：右侧面板本身隐藏");
  check(
    Math.abs(state.sidebar.width - state.left.ariaNow) <= 1.5,
    `1024×768：左栏实际宽度跟随 --sidebar-w（${state.sidebar.width.toFixed(1)}px / aria ${state.left.ariaNow}px）`,
  );
  check(
    Math.abs(state.left.centerX - state.sidebar.right) <= 1.5,
    "1024×768：左手柄贴合栏边缘",
  );
  assertNoHorizontalOverflow(state, "1024×768 响应式");
  await screenshot(page, `${GIF}06-tablet-1024.png`);

  await page.setViewportSize({ width: 1179, height: 800 });
  await page.waitForTimeout(800);
  state = await measure(page);
  check(state.left.visible, "1179×800：左手柄显示");
  check(!state.right.visible, "1179×800：右手柄不显示（差 1px 到断点）");
  check(
    Math.abs(state.sidebar.width - state.left.ariaNow) <= 1.5,
    `1179×800：左栏实际宽度跟随 --sidebar-w（${state.sidebar.width.toFixed(1)}px / aria ${state.left.ariaNow}px）`,
  );
  check(
    Math.abs(state.left.centerX - state.sidebar.right) <= 1.5,
    "1179×800：左手柄贴合栏边缘",
  );
  assertNoHorizontalOverflow(state, "1179×800");

  await page.setViewportSize({ width: 1180, height: 800 });
  await page.waitForTimeout(900);
  state = await measure(page);
  check(state.left.visible, "1180×800：左手柄显示");
  check(state.right.visible, "1180×800：右手柄恢复显示（≥1180 断点）");
  check(state.panel !== null && state.panel.width >= PANEL.min, `1180×800：右侧面板宽度 ≥272px（实际 ${state.panel?.width.toFixed(1)}）`);
  assertNoHorizontalOverflow(state, "1180×800");

  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForTimeout(900);
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  await page.locator('[data-testid="panel-resizer"]').dblclick();
  state = await waitWidths(page, { sidebar: SIDEBAR.default, panel: PANEL.default });
  check(state.left.visible && state.right.visible, "回到 1440：两柄恢复且宽度复位");

  // =========================================================================
  // 9. 关系模式回归：自定义宽度下打开未绑定会话（陈默），面板正常且手柄可用
  // =========================================================================
  await pressKeys(page, "sidebar-resizer", ["ArrowRight", "ArrowRight"]);
  await waitKeyboardResult(page, "sidebar-resizer", 352, ".sidebar");
  await pressKeys(page, "panel-resizer", ["ArrowLeft", "ArrowLeft"]);
  await waitKeyboardResult(page, "panel-resizer", 368, elementForSide("right"));

  const chenRow = page.locator(".conversation").filter({ hasText: "陈默" }).first();
  check((await chenRow.count()) === 1, "会话列表里有「陈默」");
  await chenRow.click();
  await page.waitForTimeout(900);
  state = await measure(page);
  check(state.modePicker.title === "关系模式", `打开未绑定会话后右栏标题为「关系模式」（实际 ${state.modePicker.title}）`);
  check(state.modePicker.cards === 4, `关系模式面板显示 4 张模式卡（实际 ${state.modePicker.cards}）`);
  check(
    ["mode-card-couple", "mode-card-bro", "mode-card-bestie", "mode-card-family"].every((id) =>
      state.modePicker.cardIds.includes(id),
    ),
    "4 张模式卡的 data-testid 齐全",
  );
  check(state.right.visible && state.right.ariaNow === 368, "关系模式下面右手柄仍在且为自定义宽度 368px");

  const modeClipping = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="relationship-panel"]');
    const panelRect = panel.getBoundingClientRect();
    const cards = [...panel.querySelectorAll(".mode-picker .mode-card")];
    const texts = [...panel.querySelectorAll(".bind-hero p, .panel-note, .mode-card-text b, .mode-card-text small")];
    const outside = (el) => {
      const rect = el.getBoundingClientRect();
      return rect.left < panelRect.left - 1 || rect.right > panelRect.right + 1;
    };
    return {
      panelWidth: panelRect.width,
      panelScrollWidth: panel.scrollWidth,
      panelClientWidth: panel.clientWidth,
      innerScrollWidth: panel.querySelector(".couple-panel-inner")?.scrollWidth ?? 0,
      innerClientWidth: panel.querySelector(".couple-panel-inner")?.clientWidth ?? 0,
      cardsOutside: cards.filter(outside).map((card) => card.getAttribute("data-testid")),
      textsOutside: texts.filter(outside).map((el) => el.className),
      textsOverflowing: texts
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
      visibleTexts: texts.length,
    };
  });
  check(modeClipping.textsOutside.length === 0, `关系面板提示文案没有被裁到面板外（检查 ${modeClipping.visibleTexts} 处文本）`);
  check(modeClipping.cardsOutside.length === 0, "关系模式 4 张卡都在面板可视范围内");
  check(
    modeClipping.panelScrollWidth <= modeClipping.panelClientWidth + 1,
    `关系面板无横向溢出（scrollWidth ${modeClipping.panelScrollWidth} ≤ ${modeClipping.panelClientWidth}）`,
  );
  check(modeClipping.textsOverflowing.length === 0, "关系面板文本没有横向截断");

  // 关系模式面板打开时右手柄仍可拖拽（向左 60px → 428px）
  await dragHandle(page, "panel-resizer", -60);
  state = await waitWidths(page, { panel: 428 });
  check(Math.abs(state.panel.width - 428) <= 1.5, `关系模式下面拖右手柄仍可用（368→428px，实际 ${state.panel.width.toFixed(1)}）`);
  check(state.right.ariaNow === 428, "关系模式下面右柄 aria-valuenow=428");
  check(state.modePicker.cards === 4, "拖宽后关系模式 4 张卡仍在");
  await screenshot(page, `${GIF}07-relationship-modes.png`);

  // 面板拉到最窄 272px，确认文案 / 卡片仍不裁切
  await page.locator('[data-testid="panel-resizer"]').focus();
  await page.keyboard.press("Home");
  state = await waitKeyboardResult(page, "panel-resizer", PANEL.min, elementForSide("right"));
  const narrowClipping = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="relationship-panel"]');
    const panelRect = panel.getBoundingClientRect();
    const cards = [...panel.querySelectorAll(".mode-picker .mode-card")];
    return {
      panelWidth: panelRect.width,
      scrollWidth: panel.scrollWidth,
      clientWidth: panel.clientWidth,
      cardsOutside: cards.filter((card) => {
        const rect = card.getBoundingClientRect();
        return rect.left < panelRect.left - 1 || rect.right > panelRect.right + 1;
      }).length,
      modePickerRight: document.querySelector(".mode-picker")?.getBoundingClientRect().right,
    };
  });
  check(Math.abs(narrowClipping.panelWidth - PANEL.min) <= 1.5, `右栏最窄 272px（实际 ${narrowClipping.panelWidth.toFixed(1)}）`);
  check(narrowClipping.cardsOutside === 0, "最窄宽度下 4 张模式卡仍不裁切");
  check(
    narrowClipping.scrollWidth <= narrowClipping.clientWidth + 1,
    `最窄宽度下关系面板无横向溢出（scrollWidth ${narrowClipping.scrollWidth} ≤ ${narrowClipping.clientWidth}）`,
  );

  // 复位并回到默认会话
  await page.locator('[data-testid="panel-resizer"]').dblclick();
  await page.locator('[data-testid="sidebar-resizer"]').dblclick();
  await waitWidths(page, { sidebar: SIDEBAR.default, panel: PANEL.default });

  // =========================================================================
  // 10. 视觉：深色 / 毛玻璃主题下双栏与手柄（新窗口，互不污染 localStorage）
  // =========================================================================
  const darkContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(darkContext);
  await darkContext.addInitScript((value) => {
    localStorage.setItem("paopao_token", value);
    localStorage.setItem("paopao-appearance", "dark");
  }, token);
  const darkPage = await darkContext.newPage();
  trackPage(darkPage, "dark-1440");
  await darkPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(darkPage);
  const darkState = await measure(darkPage);
  check(
    (await darkPage.evaluate(() => document.documentElement.getAttribute("data-appearance"))) === "dark",
    "深色外观生效（data-appearance=dark）",
  );
  await assertHandle(darkState, "left", SIDEBAR.default, "深色下左柄");
  await assertHandle(darkState, "right", PANEL.default, "深色下右柄");
  assertNoHorizontalOverflow(darkState, "深色 1440");
  await screenshot(darkPage, `${GIF}03-dark-1440.png`);

  const glassContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  contexts.push(glassContext);
  await glassContext.addInitScript((value) => {
    localStorage.setItem("paopao_token", value);
    localStorage.setItem("paopao-theme", "glass");
    localStorage.setItem("paopao-appearance", "dark");
  }, token);
  const glassPage = await glassContext.newPage();
  trackPage(glassPage, "glass-1440");
  await glassPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(glassPage);
  const glassState = await measure(glassPage);
  check(
    (await glassPage.evaluate(() => document.documentElement.getAttribute("data-skin"))) === "glass",
    "毛玻璃主题生效（data-skin=glass）",
  );
  await assertHandle(glassState, "left", SIDEBAR.default, "毛玻璃下左柄");
  await assertHandle(glassState, "right", PANEL.default, "毛玻璃下右柄");
  // 毛玻璃下也确认真的能拖动
  await dragHandle(glassPage, "sidebar-resizer", 48);
  const glassDragged = await waitWidths(glassPage, { sidebar: 352 });
  check(Math.abs(glassDragged.sidebar.width - 352) <= 1.5, "毛玻璃主题下拖拽仍然生效（304→352）");
  assertNoHorizontalOverflow(glassDragged, "毛玻璃 1440");
  await screenshot(glassPage, `${GIF}04-glass-1440.png`);

  await darkContext.close();
  await glassContext.close();

  // =========================================================================
  // 11. 收尾：零 pageerror / console error + 汇总
  // =========================================================================
  check(
    errors.length === 0,
    `全程零 pageerror / console error${
      errors.length ? `：${errors.slice(0, 5).join(" | ")}` : ""
    }`,
  );

  console.log(`\n✔ 全部 ${checks.length} 项检查通过`);
  console.log(`截图 ${shots.length} 张：\n  ${shots.join("\n  ")}`);
  if (warnings.length) {
    console.log(`\n⚠ ${warnings.length} 条 warning：\n  ${warnings.join("\n  ")}`);
  }
  if (findings.length) {
    console.log("\n❗需要人工确认的问题：");
    for (const item of findings) console.log(`  [${item.severity}] ${item.title}`);
  }
} finally {
  // 自清理：本测试只读服务端数据、不写 DB；关掉所有浏览器上下文即可重复运行。
  for (const context of contexts) {
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
}
