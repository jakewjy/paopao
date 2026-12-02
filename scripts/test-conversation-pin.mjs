/**
 * 会话置顶 · 端到端回归（并行开发契约见 dsh-scratchpad/pin-contract.md，重点 §1 / §3 / §5）。
 *
 * 覆盖：
 *  1. 桌面 1440×960：右键会话 → .conversation-menu 浮层 →「置顶聊天」；
 *     置顶行有 .pinned / data-pinned="true" / .pin-chip，排到助手之后的第一位（置顶组）。
 *  2. 排序：文件传输助手永远第一 → 置顶组（按最后一条消息时间倒序）→ 普通组；
 *     每一步都和 /api/bootstrap 返回的顺序比对，确保客户端排序与服务端权威一致。
 *  3. 刷新后置顶保持；同一账号第二个浏览器上下文通过 conversation:updated 实时刷新排序。
 *  4. 聊天页「⋯」菜单显示「取消置顶」并取消；聊天头部「置顶」标签出现 / 消失。
 *  5. 会话设置弹窗（群聊）「置顶聊天」开关：打开 / 关闭都能立即改变排序。
 *  6. 账号隔离：林一（13800000001）置顶只影响自己；苏晚（13800000002）的 pinned 与顺序不变。
 *  7. 文件传输助手不可置顶：右键没有菜单、没有 pin chip；API PATCH → 400。
 *  8. 手机 390×844：长按「陈默」450ms+ 弹出菜单、不会误进会话、菜单不超出视口；
 *     点击置顶后排到助手之后。重复运行前会清空林一的置顶。
 *  9. 深色 + 毛玻璃主题（localStorage: paopao-theme=glass / paopao-appearance=dark）
 *     下截图置顶行与会话菜单，人工检查可读性。
 * 10. 全程收集 pageerror / console error，结尾断言为零；结束时取消本次测试留下的所有置顶。
 *
 * Usage（先启动独立测试服务，不要打 8787 线上库）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-conversation-pin.mjs
 *
 *   BASE_URL=http://127.0.0.1:18920 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-conversation-pin.mjs
 *
 * 示例独立服务（冻结构建 + 全新 DB）：
 *   STATIC_DIR=/tmp/pin-build/dist PORT=18920 DB_PATH=/tmp/pin-verify.db \
 *     node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:8787";
const shotsDir = "shots";
const assistantName = "文件传输助手";
const demoCode = "123456";

await mkdir(shotsDir, { recursive: true });

const checks = [];
const shots = [];
const errors = [];

function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function warn(message) {
  console.warn(`  ⚠ ${message}`);
}

/**
 * 过滤浏览器自身的无害噪声（缺 favicon 的 404），
 * 其余 pageerror / console error 一律视为失败。
 */
function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) =>
    errors.push(`[${label}] pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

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
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, code }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  }
  return data;
}

const bootstrap = (token) => api("/api/bootstrap", { token });

function setPinned(conversationId, pinned, token) {
  return api(`/api/conversations/${encodeURIComponent(conversationId)}/settings`, {
    method: "PATCH",
    token,
    body: { pinned },
  });
}

/** 取消林一名下所有置顶（置顶是个人设置，只动林一，不碰别人）。 */
async function clearAllPins(token) {
  const snapshot = await bootstrap(token).catch(() => null);
  if (!snapshot) return;
  for (const conversation of snapshot.conversations) {
    if (conversation.kind === "assistant" || !conversation.pinned) continue;
    await setPinned(conversation.id, false, token).catch(() => undefined);
  }
  const after = await bootstrap(token).catch(() => null);
  if (after?.conversations.some((item) => item.pinned)) {
    warn("清理置顶状态后仍有置顶会话，请人工确认");
  }
}

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForSelector(".conversation", { timeout: 15000 });
  await page.waitForTimeout(800);
}

/**
 * 读出侧栏可见的会话行顺序（助手 + 其余，按 DOM 顺序）。
 * 名字里可能混着 chip / 手机端心情 emoji，先克隆再摘掉，保证只比较名字。
 */
async function conversationNames(page) {
  return page.$$eval(".conversation", (rows) =>
    rows.map((row) => {
      const source = row.querySelector(".conversation-name");
      if (!source) return "";
      const clone = source.cloneNode(true);
      clone
        .querySelectorAll(
          ".conversation-mood, .pin-chip, .priority-chip, .mute-chip, .group-chip, .couple-chip",
        )
        .forEach((element) => element.remove());
      return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
    }),
  );
}

function rowByName(page, name) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
}

async function rowState(row) {
  return row.evaluate((element) => {
    const rows = [
      ...(element.parentElement?.querySelectorAll(".conversation") ?? []),
    ];
    return {
      pinnedClass: element.classList.contains("pinned"),
      dataPinned: element.getAttribute("data-pinned"),
      pinChip: element.querySelectorAll(".pin-chip").length,
      index: rows.indexOf(element),
    };
  });
}

function indexOfName(names, name) {
  return names.findIndex((item) => item === name);
}

async function waitRowPinned(page, name, pinned, timeout = 8000) {
  await page.waitForFunction(
    ({ name, pinned }) => {
      const row = [...document.querySelectorAll(".conversation")].find(
        (element) => element.textContent?.includes(name),
      );
      if (!row) return false;
      const isPinned =
        row.getAttribute("data-pinned") === "true" ||
        row.classList.contains("pinned");
      return pinned ? isPinned : !isPinned;
    },
    { name, pinned },
    { timeout },
  );
}

async function expectRowPinned(row, label) {
  const state = await rowState(row);
  check(state.pinnedClass, `${label}：行有 .pinned`);
  check(state.dataPinned === "true", `${label}：行有 data-pinned="true"`);
  check(state.pinChip === 1, `${label}：行有 .pin-chip`);
  return state;
}

async function expectRowUnpinned(row, label) {
  const state = await rowState(row);
  check(!state.pinnedClass, `${label}：行没有 .pinned`);
  check(state.dataPinned !== "true", `${label}：行没有 data-pinned="true"`);
  check(state.pinChip === 0, `${label}：行没有 .pin-chip`);
  return state;
}

/** 客户端侧栏顺序必须和 /api/bootstrap（服务端权威排序）完全一致。 */
async function expectOrder(page, token, label) {
  const snapshot = await bootstrap(token);
  const expected = snapshot.conversations.map((item) => item.peer.name);
  const actual = await conversationNames(page);
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${label}：侧栏顺序与 /api/bootstrap 一致（${actual.join(" → ")}）`,
  );
  return { boot: snapshot, expected, actual };
}

/**
 * 等 toast 出现并包含指定文案（连续操作时旧 toast 可能还在，必须等文案切过来）。
 */
async function expectToast(page, text) {
  const toast = page.locator(".toast");
  const matched = await toast
    .filter({ hasText: text })
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  const content = ((await toast.innerText().catch(() => "")) ?? "")
    .replace(/\s+/g, " ")
    .trim();
  check(matched, `toast 显示「${text}」（实际「${content}」）`);
}

async function screenshot(page, file) {
  const path = `${shotsDir}/${file}`;
  await page.screenshot({ path, fullPage: false });
  shots.push(path);
}

async function openContextMenu(page, row, name) {
  await row.click({ button: "right" });
  await page
    .locator(".conversation-menu")
    .waitFor({ state: "visible", timeout: 3000 })
    .catch(() => undefined);
  check(
    (await page.locator(".conversation-menu:visible").count()) > 0,
    `右键「${name}」弹出 .conversation-menu`,
  );
  return page.locator(".conversation-menu");
}

/** 手机长按：pointerdown → 等 650ms（> 450ms 阈值）→ pointerup。 */
async function longPressRow(page, row, label) {
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  if (!box) throw new Error(`长按「${label}」失败：会话行不可见`);
  const point = {
    pointerType: "touch",
    pointerId: 1,
    isPrimary: true,
    button: 0,
    buttons: 1,
    clientX: Math.round(box.x + box.width / 2),
    clientY: Math.round(box.y + box.height / 2),
  };
  await row.dispatchEvent("pointerdown", point);
  await page.waitForTimeout(650);
  await row.dispatchEvent("pointerup", { ...point, buttons: 0 });
  await page
    .locator(".conversation-menu")
    .waitFor({ state: "visible", timeout: 3000 })
    .catch(() => undefined);
  check(
    (await page.locator(".conversation-menu:visible").count()) > 0,
    `长按「${label}」450ms+ 弹出 .conversation-menu`,
  );
  return { menu: page.locator(".conversation-menu"), point };
}

console.log(`\n会话置顶 E2E · 目标服务 ${base}\n`);

// ---------------------------------------------------------------------------
// 准备：API 登录两个演示账号，清空林一的旧置顶（可重复运行），
// 并先给「陈默」置顶，用来验证置顶组内部的排序与真实挪位。
// ---------------------------------------------------------------------------
const lin = await login("13800000001");
const su = await login("13800000002");
check(lin.user.name === "林一", "林一（13800000001）验证码登录成功");
check(su.user.name === "苏晚", "苏晚（13800000002）验证码登录成功");
const linToken = lin.token;
const suToken = su.token;

const suBaseline = await bootstrap(suToken);
const suBaselineIds = suBaseline.conversations.map((item) => item.id);

await clearAllPins(linToken);
const bootStart = await bootstrap(linToken);
check(
  bootStart.conversations.every((item) => item.pinned === false),
  "起始状态：林一的会话都没有置顶（可重复运行）",
);
check(bootStart.conversations[0]?.kind === "assistant", "文件传输助手始终第一");
check(
  bootStart.conversations.every((item) => typeof item.pinned === "boolean"),
  "/api/bootstrap 的每个会话都带 pinned 布尔字段",
);
const baselineNames = bootStart.conversations.map((item) => item.peer.name);

const conversationsApi = await api("/api/conversations", { token: linToken });
check(
  Array.isArray(conversationsApi.conversations) &&
    conversationsApi.conversations.every(
      (item) => typeof item.pinned === "boolean",
    ),
  "GET /api/conversations 也带 pinned 布尔字段",
);

const suConversation = bootStart.conversations.find(
  (item) => item.kind === "direct" && item.peer.name === "苏晚",
);
const chenConversation = bootStart.conversations.find(
  (item) => item.kind === "direct" && item.peer.name === "陈默",
);
const groupConversation = bootStart.conversations.find(
  (item) => item.kind === "group",
);
const assistantConversation = bootStart.conversations.find(
  (item) => item.kind === "assistant",
);
check(
  Boolean(
    suConversation &&
      chenConversation &&
      groupConversation &&
      assistantConversation,
  ),
  "演示数据齐全：苏晚 / 陈默 / 群聊 / 文件传输助手",
);
const suName = suConversation.peer.name;
const chenName = chenConversation.peer.name;
const groupName = groupConversation.peer.name;

// API 预置：陈默置顶。置顶组内按最后一条消息时间倒序，苏晚（更新）应排在陈默前面。
await setPinned(chenConversation.id, true, linToken);
const bootChenPinned = await bootstrap(linToken);
check(
  bootChenPinned.conversations[1]?.peer.name === chenName,
  `API 置顶「${chenName}」后排到助手之后`,
);
check(
  bootChenPinned.conversations[1]?.pinned === true,
  "服务端返回置顶会话 pinned=true",
);

let browser;
let mobileContext;
let glassContext;
try {
  browser = await chromium.launch({ headless: true });

  // =========================================================================
  // 1. 桌面 1440×960：主账号窗口 A，校验初始状态与菜单当前状态
  // =========================================================================
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  await desktopContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, linToken);
  const page = await desktopContext.newPage();
  trackPage(page, "desktop-A");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);

  await expectOrder(page, linToken, "桌面初始列表");
  check(
    (await conversationNames(page))[0] === assistantName,
    "侧栏第一行是文件传输助手",
  );
  await expectRowPinned(
    rowByName(page, chenName),
    `${chenName}（API 预置置顶）`,
  );

  // 菜单要显示会话当前状态；Esc 能关闭浮层。
  let menu = await openContextMenu(page, rowByName(page, chenName), chenName);
  check(
    (await menu.locator(".conversation-menu-title").innerText()).includes(
      chenName,
    ),
    "会话菜单标题显示会话名",
  );
  check(
    (await menu.getByRole("menuitem", { name: "取消置顶", exact: true }).count()) ===
      1,
    "已置顶会话的菜单显示「取消置顶」",
  );
  await page.keyboard.press("Escape");
  await menu
    .waitFor({ state: "hidden", timeout: 3000 })
    .catch(() => undefined);
  check(
    (await page.locator(".conversation-menu:visible").count()) === 0,
    "Esc 关闭会话菜单",
  );

  // =========================================================================
  // 2. 多端：同一账号第二个浏览器上下文 B，在 A 置顶之前先加载好
  // =========================================================================
  const secondContext = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  await secondContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, linToken);
  const pageB = await secondContext.newPage();
  trackPage(pageB, "desktop-B");
  await pageB.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(pageB);
  await waitRowPinned(pageB, chenName, true);
  check(
    (await conversationNames(pageB))[1] === chenName,
    "第二个窗口初始也看到陈默在置顶组",
  );

  // =========================================================================
  // 3. 桌面右键「苏晚」→ 置顶：位置 / 标记 / 持久化 / 多端实时
  // =========================================================================
  menu = await openContextMenu(page, rowByName(page, suName), suName);
  check(
    (await menu.getByRole("menuitem", { name: "置顶聊天", exact: true }).count()) ===
      1,
    "未置顶会话的菜单显示「置顶聊天」",
  );
  await screenshot(page, "pin-01-desktop-context-menu.png");
  await menu
    .getByRole("menuitem", { name: "置顶聊天", exact: true })
    .click();
  await expectToast(page, `已置顶「${suName}」`);
  await waitRowPinned(page, suName, true);
  await expectRowPinned(rowByName(page, suName), `${suName}（右键置顶后）`);

  let names = await conversationNames(page);
  check(names[0] === assistantName, "置顶后文件传输助手仍然第一");
  check(names[1] === suName, `置顶后「${suName}」排在助手之后第一位`);
  check(
    names[2] === chenName,
    "置顶组内按最后一条消息时间倒序：苏晚排在陈默前",
  );
  const pinnedBoot = (await expectOrder(page, linToken, "置顶后桌面列表")).boot;
  check(
    pinnedBoot.conversations[1]?.peer.name === suName &&
      pinnedBoot.conversations[1]?.pinned === true,
    "服务端已持久化苏晚置顶并排第一",
  );
  await screenshot(page, "pin-02-desktop-pinned.png");

  // 多端同步：B 不刷新，靠 conversation:updated 实时刷新排序。
  await waitRowPinned(pageB, suName, true, 8000);
  const namesB = await conversationNames(pageB);
  check(
    namesB[0] === assistantName && namesB[1] === suName,
    "同账号第二个窗口实时刷新排序（无需手动刷新）",
  );
  await screenshot(pageB, "pin-03-desktop-multi-device.png");

  // =========================================================================
  // 4. 账号隔离：林一置顶不影响苏晚
  // =========================================================================
  const suAfter = await bootstrap(suToken);
  check(
    suAfter.conversations.every((item) => item.pinned === false),
    "苏晚的会话列表没有任何置顶（只影响自己）",
  );
  check(
    JSON.stringify(suAfter.conversations.map((item) => item.id)) ===
      JSON.stringify(suBaselineIds),
    "苏晚的会话顺序不受林一置顶影响",
  );
  const suSideLin = suAfter.conversations.find(
    (item) => item.kind === "direct" && item.peer.name === "林一",
  );
  check(
    Boolean(suSideLin) && suSideLin.pinned === false,
    "苏晚看「林一」的会话仍然未置顶",
  );

  // =========================================================================
  // 5. 刷新后置顶保持
  // =========================================================================
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForApp(page);
  await waitRowPinned(page, suName, true);
  await expectRowPinned(rowByName(page, suName), `刷新后${suName}`);
  names = await conversationNames(page);
  check(
    names[0] === assistantName && names[1] === suName,
    "刷新后苏晚仍在置顶组第一位（助手之后）",
  );
  await expectOrder(page, linToken, "刷新后桌面列表");
  await screenshot(page, "pin-04-desktop-after-refresh.png");

  // =========================================================================
  // 6. 聊天页「⋯」：显示置顶标签 → 取消置顶 → 回普通组
  // =========================================================================
  await rowByName(page, suName).click();
  await page.waitForFunction(
    (name) =>
      document.querySelector(".chat-name")?.textContent?.includes(name) ??
      false,
    suName,
    { timeout: 5000 },
  );
  check(
    (await page.locator(".chat .chat-name .pin-chip").count()) === 1,
    "聊天头部显示「置顶」标签",
  );
  await screenshot(page, "pin-05-chat-head-pinned.png");

  const moreButton = page
    .locator(".chat-actions")
    .getByRole("button", { name: "更多" });
  await moreButton.click();
  const popover = page.locator(".popover");
  await popover.waitFor({ state: "visible", timeout: 3000 });
  check(
    (await popover
      .getByRole("button", { name: "取消置顶", exact: true })
      .count()) === 1,
    "聊天「⋯」菜单显示「取消置顶」",
  );
  await screenshot(page, "pin-06-chat-more-menu.png");
  await popover
    .getByRole("button", { name: "取消置顶", exact: true })
    .click();
  await expectToast(page, `已取消置顶「${suName}」`);
  await waitRowPinned(page, suName, false);
  await expectRowUnpinned(rowByName(page, suName), `取消后${suName}`);

  names = await conversationNames(page);
  const pinnedCountAfterCancel = (await bootstrap(linToken)).conversations.filter(
    (item) => item.pinned,
  ).length;
  check(
    indexOfName(names, suName) === 1 + pinnedCountAfterCancel,
    "取消置顶后苏晚回到普通组第一位（置顶组之后）",
  );
  await page.waitForFunction(
    () => !document.querySelector(".chat-name .pin-chip"),
    null,
    { timeout: 5000 },
  );
  check(true, "取消后聊天头部「置顶」标签消失");

  await moreButton.click();
  await popover.waitFor({ state: "visible", timeout: 3000 });
  check(
    (await popover
      .getByRole("button", { name: "置顶聊天", exact: true })
      .count()) === 1,
    "取消后「⋯」菜单恢复显示「置顶聊天」",
  );
  await moreButton.click();
  await popover
    .waitFor({ state: "hidden", timeout: 3000 })
    .catch(() => undefined);

  // B 也实时看到取消。
  await waitRowPinned(pageB, suName, false, 8000);
  check(true, "第二个窗口实时看到取消置顶");

  // =========================================================================
  // 7. 会话设置弹窗（群聊）「置顶聊天」开关 → 排序变化
  // =========================================================================
  // 先把 API 预置的陈默取消，恢复普通顺序，让群聊置顶能真正挪位。
  await setPinned(chenConversation.id, false, linToken);
  await waitRowPinned(page, chenName, false);
  names = await conversationNames(page);
  check(
    JSON.stringify(names) === JSON.stringify(baselineNames),
    "取消陈默置顶后恢复初始顺序",
  );

  await rowByName(page, groupName).click();
  await page.waitForFunction(
    (name) =>
      document.querySelector(".chat-name")?.textContent?.includes(name) ?? false,
    groupName,
    { timeout: 5000 },
  );
  await moreButton.click();
  await popover.waitFor({ state: "visible", timeout: 3000 });
  await popover
    .getByRole("button", { name: /消息免打扰|免打扰已开启/ })
    .click();
  await page.waitForSelector(".conversation-settings", { timeout: 5000 });
  // 等弹窗的 morph 展开动画结束，避免点击穿透。
  await page.waitForTimeout(500);
  const settingsDialog = page.getByRole("dialog", { name: "群聊免打扰" });
  await settingsDialog
    .waitFor({ state: "visible", timeout: 3000 })
    .catch(() => undefined);
  check(
    (await settingsDialog.count()) === 1,
    "群聊「会话设置」弹窗打开",
  );

  const pinSettingRow = settingsDialog.locator(".conversation-settings-row.pin-setting");
  check((await pinSettingRow.count()) === 1, "设置弹窗有「置顶聊天」一行");
  const pinSettingText = (await pinSettingRow.innerText()).replace(/\s+/g, " ");
  check(
    pinSettingText.includes("置顶聊天") && pinSettingText.includes("只对自己生效"),
    "置顶说明文案正确",
  );
  const switchOnButton = settingsDialog.getByRole("button", {
    name: "开启置顶聊天",
  });
  check(
    (await switchOnButton.count()) === 1 &&
      (await switchOnButton.getAttribute("aria-pressed")) === "false",
    "置顶开关初始为关闭（aria-pressed=false）",
  );
  await screenshot(page, "pin-07-settings-modal-pin-off.png");

  await switchOnButton.click();
  await expectToast(page, `已置顶「${groupName}」`);
  const switchOffButton = settingsDialog.getByRole("button", {
    name: "取消置顶聊天",
  });
  await switchOffButton
    .waitFor({ state: "visible", timeout: 5000 })
    .catch(() => undefined);
  check(
    (await switchOffButton.getAttribute("aria-pressed")) === "true",
    "置顶开关切到开启（aria-pressed=true）",
  );
  await waitRowPinned(page, groupName, true);
  names = await conversationNames(page);
  check(
    names[0] === assistantName && names[1] === groupName,
    "设置弹窗置顶后群聊排到助手之后第一位",
  );
  await screenshot(page, "pin-08-settings-modal-pin-on.png");

  await switchOffButton.click();
  await expectToast(page, `已取消置顶「${groupName}」`);
  await settingsDialog
    .getByRole("button", { name: "开启置顶聊天" })
    .waitFor({ state: "visible", timeout: 5000 })
    .catch(() => undefined);
  await waitRowPinned(page, groupName, false);
  names = await conversationNames(page);
  check(
    JSON.stringify(names) === JSON.stringify(baselineNames),
    "弹窗内取消置顶后恢复初始顺序",
  );
  await settingsDialog.getByRole("button", { name: "完成" }).click();
  await page
    .locator(".conversation-settings")
    .waitFor({ state: "hidden", timeout: 5000 })
    .catch(() => undefined);

  // =========================================================================
  // 8. 文件传输助手不可置顶：右键无菜单 + API 400
  // =========================================================================
  const assistant = page.locator(
    '[data-testid="assistant-conversation"], .conversation.assistant',
  ).first();
  await assistant.click({ button: "right" });
  await page.waitForTimeout(700);
  check(
    (await page.locator(".conversation-menu:visible").count()) === 0,
    "右键文件传输助手不出现会话菜单",
  );
  check(
    (await assistant.locator(".pin-chip").count()) === 0,
    "文件传输助手行没有置顶标记",
  );

  const assistantPatch = await apiRaw(
    `/api/conversations/${encodeURIComponent(assistantConversation.id)}/settings`,
    { method: "PATCH", token: linToken, body: { pinned: true } },
  );
  check(
    assistantPatch.status === 400,
    `API 置顶文件传输助手返回 400（实际 ${assistantPatch.status}）`,
  );
  check(
    String(assistantPatch.data?.error ?? "").includes("文件传输助手"),
    "400 文案说明文件传输助手不用置顶",
  );
  const emptyPatch = await apiRaw(
    `/api/conversations/${encodeURIComponent(groupConversation.id)}/settings`,
    { method: "PATCH", token: linToken, body: {} },
  );
  check(emptyPatch.status === 400, "空设置 body 返回 400");

  // =========================================================================
  // 9. 手机 390×844：长按菜单 → 置顶生效且不误进会话 → 再长按取消
  // =========================================================================
  const bootBeforeMobile = await bootstrap(linToken);
  check(
    bootBeforeMobile.conversations.every((item) => item.pinned === false),
    "进入手机阶段前所有置顶已清理",
  );
  mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  await mobileContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, linToken);
  const mobile = await mobileContext.newPage();
  trackPage(mobile, "mobile-390");
  await mobile.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(mobile);
  await mobile.waitForTimeout(400);
  await expectOrder(mobile, linToken, "手机初始列表");
  check(
    (await conversationNames(mobile))[0] === assistantName,
    "手机列表第一行也是文件传输助手",
  );

  const mobileRow = rowByName(mobile, chenName);
  const longPress = await longPressRow(mobile, mobileRow, chenName);
  const mobileMenu = longPress.menu;
  check(
    (await mobileMenu.locator(".conversation-menu-title").innerText()).includes(
      chenName,
    ),
    "手机长按菜单标题显示会话名",
  );
  check(
    (await mobileMenu
      .getByRole("menuitem", { name: "置顶聊天", exact: true })
      .count()) === 1,
    "手机长按菜单显示「置顶聊天」",
  );

  // 长按后紧接着的 click 必须被拦截，不能同时打开会话。
  await mobileRow.dispatchEvent("click", {
    ...longPress.point,
    buttons: 0,
  });
  await mobile.waitForTimeout(350);
  const shellClass =
    (await mobile.locator(".app-shell").getAttribute("class")) ?? "";
  check(
    !shellClass.split(/\s+/).includes("chat-open"),
    "长按后不会误进入会话（app-shell 没有 chat-open）",
  );
  check(
    !(await mobile.locator(".chat").isVisible().catch(() => false)),
    "长按后聊天页保持关闭",
  );

  const mobileMenuBox = await mobileMenu.boundingBox();
  check(Boolean(mobileMenuBox), "手机会话菜单可见");
  if (mobileMenuBox) {
    check(
      mobileMenuBox.x >= 7.5 &&
        mobileMenuBox.y >= 7.5 &&
        mobileMenuBox.x + mobileMenuBox.width <= 390 - 7.5 &&
        mobileMenuBox.y + mobileMenuBox.height <= 844 - 7.5,
      `手机会话菜单不超出 390×844 视口（x=${Math.round(mobileMenuBox.x)}, y=${Math.round(
        mobileMenuBox.y,
      )}, w=${Math.round(mobileMenuBox.width)}, h=${Math.round(
        mobileMenuBox.height,
      )}）`,
    );
  }
  await screenshot(mobile, "pin-09-mobile-longpress-menu.png");

  await mobileMenu
    .getByRole("menuitem", { name: "置顶聊天", exact: true })
    .click();
  await expectToast(mobile, `已置顶「${chenName}」`);
  await waitRowPinned(mobile, chenName, true);
  await expectRowPinned(rowByName(mobile, chenName), `手机置顶后${chenName}`);
  names = await conversationNames(mobile);
  check(
    names[0] === assistantName && names[1] === chenName,
    "手机置顶后陈默排到助手之后第一位",
  );
  await screenshot(mobile, "pin-10-mobile-pinned.png");

  // 再长按：菜单显示「取消置顶」；点空白能关掉菜单。
  const secondMenu = (await longPressRow(
    mobile,
    rowByName(mobile, chenName),
    chenName,
  )).menu;
  check(
    (await secondMenu
      .getByRole("menuitem", { name: "取消置顶", exact: true })
      .count()) === 1,
    "再长按时菜单显示「取消置顶」",
  );
  await mobile.evaluate(() => {
    document.body.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
    );
  });
  await secondMenu
    .waitFor({ state: "hidden", timeout: 3000 })
    .catch(() => undefined);
  check(
    (await mobile.locator(".conversation-menu:visible").count()) === 0,
    "点空白关闭手机会话菜单",
  );

  const thirdMenu = (await longPressRow(
    mobile,
    rowByName(mobile, chenName),
    chenName,
  )).menu;
  await thirdMenu
    .getByRole("menuitem", { name: "取消置顶", exact: true })
    .click();
  await expectToast(mobile, `已取消置顶「${chenName}」`);
  await waitRowPinned(mobile, chenName, false);
  names = await conversationNames(mobile);
  check(
    JSON.stringify(names) === JSON.stringify(baselineNames),
    "手机取消置顶后恢复初始顺序",
  );
  await mobileContext.close();
  mobileContext = undefined;

  // =========================================================================
  // 10. 深色 + 毛玻璃：置顶行与会话菜单可读性截图
  // =========================================================================
  await setPinned(suConversation.id, true, linToken);
  glassContext = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  await glassContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
    localStorage.setItem("paopao-theme", "glass");
    localStorage.setItem("paopao-appearance", "dark");
  }, linToken);
  const glassPage = await glassContext.newPage();
  trackPage(glassPage, "dark-glass");
  await glassPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(glassPage);
  check(
    (await glassPage.evaluate(() =>
      document.documentElement.getAttribute("data-skin"),
    )) === "glass",
    "毛玻璃主题已生效（data-skin=glass）",
  );
  check(
    (await glassPage.evaluate(() =>
      document.documentElement.getAttribute("data-appearance"),
    )) === "dark",
    "深色外观已生效（data-appearance=dark）",
  );
  await waitRowPinned(glassPage, suName, true);
  await expectOrder(glassPage, linToken, "深色毛玻璃列表");
  await expectRowPinned(
    rowByName(glassPage, suName),
    `深色毛玻璃置顶行${suName}`,
  );
  const glassMenu = await openContextMenu(
    glassPage,
    rowByName(glassPage, suName),
    suName,
  );
  check(await glassMenu.isVisible(), "深色毛玻璃下会话菜单可见");
  check(
    (await glassMenu
      .getByRole("menuitem", { name: "取消置顶", exact: true })
      .count()) === 1,
    "深色毛玻璃下菜单显示当前置顶状态",
  );
  await screenshot(glassPage, "pin-11-dark-glass-pinned.png");
  await glassContext.close();
  glassContext = undefined;
  await setPinned(suConversation.id, false, linToken);

  // =========================================================================
  // 11. 收尾：零报错 + 汇总
  // =========================================================================
  check(
    errors.length === 0,
    `全程零 pageerror / console error${
      errors.length ? `：${errors.slice(0, 5).join(" | ")}` : ""
    }`,
  );
  console.log(`\n✔ 全部 ${checks.length} 项检查通过`);
  console.log(`截图 ${shots.length} 张：\n  ${shots.join("\n  ")}`);
} finally {
  // 自清理：取消本次测试可能留下的置顶，保证可重复运行、不污染演示数据。
  try {
    await clearAllPins(linToken);
  } catch (error) {
    warn(`清理置顶状态失败：${error instanceof Error ? error.message : error}`);
  }
  for (const context of [mobileContext, glassContext]) {
    if (!context) continue;
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
}
