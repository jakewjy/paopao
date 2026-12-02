/**
 * 键盘交互 · 端到端回归（规则见 KEYBOARD_SPEC.md）。
 *
 * 覆盖：
 *  1. 侧栏搜索框真的显示 ⌘ K / Ctrl K，点按 / 快捷键都能打开搜索面板；
 *  2. 搜索面板：分组（会话 / 聊天记录 / 功能）、筛选、清空、无结果态、10 条上限、
 *     聊天记录组的骨架行与命中行、键盘 ↑↓/Home/End/Enter/Esc、
 *     输入焦点不丢、关闭后焦点回到原处；
 *  3. ⌘, 设置、⌘/ 与 ? 快捷键帮助、⌘B 折叠侧栏、⌥⌘↑/↓ 切换会话；
 *  4. Esc 逐层返回：消息菜单 → 回复条 → 输入框待处理状态，单栏最后回会话列表；
 *  5. 输入框：Enter 发送、Shift+Enter 换行、空输入框 ↑ 编辑自己上一条文本消息；
 *  6. 输入法组词期间（isComposing）所有快捷键都不触发；输入框里打字不会误开面板；
 *  7. 会话列表方向键 / Home / End 焦点移动，焦点环可见；
 *  8. 深色主题 + 毛玻璃主题截图；手机 390×844 点按搜索框可用、无横向溢出、键帽隐藏；
 *  9. 全程零 pageerror / console error。
 *
 * 使用（先起独立测试服务，别碰 8787 线上库）：
 *   STATIC_DIR="$PWD/.cache/kb-dist" PORT=18971 DB_PATH="$PWD/.data/kb-test.db" \
 *     node server/src/index.ts &
 *   BASE_URL=http://127.0.0.1:18971 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-keyboard.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:8787";
const shotsDir = "shots";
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

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForSelector(".conversation", { timeout: 15000 });
  await page.waitForTimeout(600);
}

async function screenshot(page, file) {
  const path = `${shotsDir}/${file}`;
  await page.screenshot({ path, fullPage: false });
  shots.push(path);
}

async function modifierKey(page) {
  return page.evaluate(() =>
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? "Meta" : "Control",
  );
}

function humanMod(modifier) {
  return modifier === "Meta" ? "⌘" : "Ctrl";
}

async function press(page, keys) {
  await page.keyboard.press(keys);
}

async function openPalette(page, modifier) {
  await press(page, `${modifier}+K`);
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "visible", timeout: 4000 });
}

async function closePalette(page) {
  await page.keyboard.press("Escape");
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 4000 });
}

async function paletteLabels(page) {
  return page.$$eval('[data-testid="palette-item"]', (items) =>
    items.map((item) => {
      const label = item.querySelector(".palette-item-label");
      return (label?.textContent ?? "").replace(/\s+/g, " ").trim();
    }),
  );
}

async function paletteTotal(page) {
  return page.locator('[data-testid="palette-item"]').count();
}

async function paletteCountText(page) {
  return (
    (await page
      .locator('[data-testid="palette-count"]')
      .innerText()
      .catch(() => "")) ?? ""
  ).trim();
}

async function activeConversationName(page) {
  return page.evaluate(() => {
    const row = document.querySelector(".conversation.active");
    const name = row?.querySelector(".conversation-name");
    if (!name) return "";
    const clone = name.cloneNode(true);
    clone
      .querySelectorAll(".couple-chip, .pin-chip, .mute-chip, .priority-chip, .group-chip, .conversation-mood, .ai-user-badge")
      .forEach((element) => element.remove());
    return (clone.textContent ?? "").trim();
  });
}

async function chatHeadName(page) {
  return page.evaluate(() => {
    const node = document.querySelector(".chat-head .chat-name");
    if (!node) return "";
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(
        // 2026-11-13：会话列表顶部新增「泡泡 AI 助手」行后，聊天头部名字后面会带
        // `.ai-user-badge`（"AI" 角标）；按名字比较前必须和其他 chip 一样剥掉。
        ".group-chip, .couple-chip, .relationship-chip, .pin-chip, .mute-chip, .priority-chip, .chat-name-chip, .ai-user-badge, .couple-nickname-chip, .chat-intimacy-badge",
      )
      .forEach((element) => element.remove());
    return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
  });
}

async function conversationNames(page) {
  return page.$$eval(".conversation .conversation-name", (nodes) =>
    nodes.map((node) => {
      const clone = node.cloneNode(true);
      clone
        .querySelectorAll(".couple-chip, .pin-chip, .mute-chip, .priority-chip, .group-chip, .conversation-mood, .ai-user-badge")
        .forEach((element) => element.remove());
      return (clone.textContent ?? "").trim();
    }),
  );
}

async function sendMessage(page, text) {
  const composer = page.locator(".composer textarea");
  await composer.click();
  await composer.fill(text);
  await page.keyboard.press("Enter");
  await page
    .locator(".message-row.own .message-bubble")
    .filter({ hasText: text })
    .first()
    .waitFor({ state: "visible", timeout: 6000 });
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

console.log(`\n键盘交互 E2E · 目标服务 ${base}\n`);

// 演示账号登录，token 直接写进浏览器 localStorage。
const lin = await login("13800000001");
check(lin.user.name === "林一", "演示账号林一登录成功");

let browser;
try {
  browser = await chromium.launch({ headless: true });

  // =========================================================================
  // 1. 桌面 1440×960
  // =========================================================================
  const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await desktopContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const page = await desktopContext.newPage();
  trackPage(page, "desktop");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);

  const modifier = await modifierKey(page);
  const modLabel = humanMod(modifier);
  const searchBox = page.locator(".search-box");
  check(await searchBox.isVisible(), "侧栏搜索框可见");

  const searchText = ((await searchBox.innerText()) ?? "").replace(/\s+/g, " ").trim();
  check(
    searchText.includes("搜索会话") && searchText.includes(`${modLabel} K`),
    `搜索框同时显示用途与快捷键（实际「${searchText}」）`,
  );

  // ---------------------------------------------------------------- 搜索面板
  await openPalette(page, modifier);
  await page.waitForTimeout(650);
  await screenshot(page, "keyboard-palette.png");
  check(
    await page.locator('[data-testid="search-palette"]').isVisible(),
    `${modLabel} K 打开搜索面板`,
  );
  check(
    await page.evaluate(() =>
      document.activeElement?.matches('[data-testid="palette-input"]') === true,
    ),
    "打开后面板输入框自动获得焦点",
  );

  const groupTitles = await page.$$eval(".palette-group-title", (nodes) =>
    nodes.map((node) => (node.textContent ?? "").replace(/\d+/g, "").trim()),
  );
  check(
    groupTitles.includes("会话") &&
      groupTitles.includes("功能") &&
      !groupTitles.includes("聊天记录"),
    `空查询按「会话 / 功能」分组、不显示聊天记录组（实际 ${groupTitles.join(" / ")}）`,
  );

  const ariaState = await page.evaluate(() => {
    const input = document.querySelector('[data-testid="palette-input"]');
    const list = document.querySelector('[data-testid="palette-list"]');
    const activeId = input?.getAttribute("aria-activedescendant");
    return {
      role: input?.getAttribute("role"),
      expanded: input?.getAttribute("aria-expanded"),
      listRole: list?.getAttribute("role"),
      activeId,
      activeExists: Boolean(activeId && document.getElementById(activeId)),
    };
  });
  check(
    ariaState.role === "combobox" &&
      ariaState.expanded === "true" &&
      ariaState.listRole === "listbox" &&
      ariaState.activeExists,
    "搜索面板有无障碍的 combobox / listbox / aria-activedescendant 关系",
  );

  const total = await paletteTotal(page);
  check(total === 10, `空查询最多列 10 条结果（实际 ${total} 条）`);
  const countText = await paletteCountText(page);
  check(
    /显示 10 个 · 共 \d+ 个结果/.test(countText),
    `结果超出上限时页脚给出总数（实际「${countText}」）`,
  );

  // 键盘上下选择
  let labels = await paletteLabels(page);
  check(
    (await page.locator('[data-testid="palette-item"][data-active="true"]').count()) === 1,
    "默认选中第一条结果",
  );
  await press(page, "ArrowDown");
  check(
    await page.evaluate(() => {
      const input = document.querySelector('[data-testid="palette-input"]');
      const id = input?.getAttribute("aria-activedescendant");
      return document.getElementById(id ?? "")?.getAttribute("data-active") === "true";
    }),
    "↓ 键把选中项移到下一条并同步 aria-activedescendant",
  );
  await press(page, "ArrowUp");
  check(
    (await page.locator('[data-testid="palette-item"]').first().getAttribute("data-active")) ===
      "true",
    "↑ 回到第一条结果",
  );
  await page.locator('[data-testid="palette-input"]').evaluate((element) => {
    const input = element;
    input.setSelectionRange(0, 0);
  });
  await press(page, "End");
  const afterEnd = await page.evaluate(() => {
    const input = document.querySelector('[data-testid="palette-input"]');
    const activeId = input?.getAttribute("aria-activedescendant");
    return {
      activeFirst: activeId === "palette-item-0",
      caretAtEnd: input?.selectionEnd === input?.value.length,
    };
  });
  check(
    afterEnd.activeFirst && afterEnd.caretAtEnd,
    "输入框里的 End 只移动光标，不劫持结果选中（符合输入框直觉）",
  );

  // 筛选 + 高亮
  await page.locator('[data-testid="palette-input"]').fill("苏晚");
  await page.waitForTimeout(120);
  labels = await paletteLabels(page);
  check(
    labels.length === 1 && labels[0].includes("苏晚"),
    `输入「苏晚」只筛出目标会话（实际 ${labels.length} 条：${labels.join(" / ")}）`,
  );
  check(
    (await page.locator('.palette-item mark').count()) >= 1,
    "命中的关键词用 <mark> 高亮",
  );
  check(
    (await paletteCountText(page)).includes("1 个结果"),
    "结果数量同步到页脚",
  );

  // 清空按钮
  await page.locator(".palette-clear").click();
  await page.waitForTimeout(100);
  check(
    (await page.locator('[data-testid="palette-input"]').inputValue()) === "" &&
      (await paletteTotal(page)) === 10,
    "清空按钮恢复完整结果列表",
  );

  // Esc 关闭并归还焦点
  await closePalette(page);
  check(
    (await page.locator('[data-testid="search-palette"]').count()) === 0,
    "Esc 关闭搜索面板",
  );

  const composer = page.locator(".composer textarea");
  await composer.click();
  await openPalette(page, modifier);
  await page.keyboard.press("Escape");
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 4000 });
  check(
    await page.evaluate(() =>
      document.activeElement?.tagName === "TEXTAREA" &&
      Boolean(document.activeElement?.closest(".composer")),
    ),
    "关闭面板后焦点回到原来的输入框",
  );

  // Esc 在输入框里不应被全局 Esc 抢走（只关闭面板）
  check(await page.locator(".chat-head").isVisible(), "关闭面板后仍停留在聊天页");

  // ---------------------------------------------------------------- 打开会话
  await page.locator(".conversation").first().click();
  await page.waitForTimeout(300);
  const assistantName = await chatHeadName(page);
  const names = await conversationNames(page);
  // 2026-11-13：会话列表首行现在是「泡泡 AI 助手」（README：AI 助手固定在文件传输助手上方），
  // 断言改成「点首行后聊天头 == 列表首行名」，不再写死文件传输助手。
  check(names[0] === assistantName, "点会话列表首行后聊天头 == 列表首行名");

  await openPalette(page, modifier);
  await page.locator('[data-testid="palette-input"]').fill("苏晚");
  await page.waitForTimeout(120);
  await page.keyboard.press("Enter");
  await page
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 4000 });
  await page.waitForTimeout(400);
  check((await chatHeadName(page)) === "苏晚", "Enter 打开搜索面板里选中的会话");
  check((await activeConversationName(page)) === "苏晚", "会话列表选中态同步到苏晚");

  // ---------------------------------------------------------------- 输入框发送 / 换行
  const beforeOwnCount = await page.locator(".message-row.own").count();
  await sendMessage(page, "键盘测试 A");
  check(
    (await page.locator(".message-row.own").count()) === beforeOwnCount + 1,
    "Enter 仍然发送消息（没有被键盘层破坏）",
  );

  await composer.click();
  await composer.fill("第一行");
  await press(page, "Shift+Enter");
  await composer.type("第二行");
  check(
    (await composer.inputValue()).includes("\n"),
    "Shift + Enter 在输入框内换行",
  );
  await composer.fill("");
  await page.waitForTimeout(200);

  // ---------------------------------------------------------------- Esc 逐层
  const ownBubble = page.locator(".message-row.own .message-bubble").last();
  await ownBubble.click({ button: "right" });
  await page.locator(".message-menu").waitFor({ state: "visible", timeout: 3000 });
  const ownCountWithMenu = await page.locator(".message-row.own").count();
  await page.keyboard.press("Escape");
  await page.locator(".message-menu").waitFor({ state: "hidden", timeout: 3000 });
  check(
    (await page.locator(".message-row.own").count()) === ownCountWithMenu,
    "Esc 关闭消息菜单，不会连带切走聊天",
  );

  await ownBubble.click({ button: "right" });
  await page.locator(".message-menu").waitFor({ state: "visible", timeout: 3000 });
  await page.locator(".message-menu").getByText("引用").click();
  await page
    .locator('[data-testid="composer-reply"]')
    .waitFor({ state: "visible", timeout: 3000 });
  await page.keyboard.press("Escape");
  await page
    .locator('[data-testid="composer-reply"]')
    .waitFor({ state: "hidden", timeout: 3000 });
  check(
    (await page.locator(".chat-head").isVisible()) &&
      (await chatHeadName(page)) === "苏晚",
    "Esc 取消引用后仍停在同一个聊天",
  );

  // ---------------------------------------------------------------- ↑ 编辑上一条
  await composer.click();
  await press(page, "ArrowUp");
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "编辑消息" })
    .waitFor({ state: "visible", timeout: 3000 });
  check(
    await page.locator(".modal-overlay").getByText("编辑消息").first().isVisible(),
    "空输入框按 ↑ 打开自己上一条文本消息的编辑弹窗",
  );
  const editField = page.locator(".modal-overlay textarea, .modal-overlay .code-input").first();
  check(
    (await editField.inputValue().catch(() => "")).includes("键盘测试 A"),
    "编辑弹窗里带出上一条消息的内容",
  );

  // ---------------------------------------------------------------- 设置 / 帮助
  await page.keyboard.press("Escape");
  await page
    .locator(".modal-overlay")
    .waitFor({ state: "hidden", timeout: 3000 });
  await press(page, `${modifier}+,`);
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "设置" })
    .waitFor({ state: "visible", timeout: 4000 });
  check(
    await page.locator(".modal-overlay").getByText("设置").first().isVisible(),
    `${modLabel} , 打开设置弹窗`,
  );
  check(
    await page.locator('[data-testid="settings-shortcuts"]').isVisible(),
    "设置里有「键盘快捷键」入口",
  );
  await page.locator('[data-testid="settings-shortcuts"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await screenshot(page, "keyboard-settings-entry.png");

  await press(page, "Escape");
  await page.locator(".modal-overlay").waitFor({ state: "hidden", timeout: 3000 });

  await press(page, `${modifier}+/`);
  await page.locator('[data-testid="shortcut-help"]').waitFor({ state: "visible", timeout: 4000 });
  const rowCount = await page.locator('[data-testid="shortcut-row"]').count();
  const helpGroups = await page.$$eval(".shortcut-group h3", (nodes) =>
    nodes.map((node) => (node.textContent ?? "").trim()),
  );
  check(rowCount >= 18, `快捷键帮助列出全部条目（实际 ${rowCount} 条）`);
  check(
    ["全局", "会话列表", "输入与发送", "搜索面板", "弹窗与浮层"].every((title) =>
      helpGroups.includes(title),
    ),
    `快捷键帮助按 5 个场景分组（实际 ${helpGroups.join(" / ")}）`,
  );
  await page.waitForTimeout(700);
  await screenshot(page, "keyboard-shortcut-help.png");
  await press(page, "Escape");
  await page
    .locator('[data-testid="shortcut-help"]')
    .waitFor({ state: "hidden", timeout: 3000 });

  // ? 在输入框外打开帮助，在输入框里只输入问号。
  // 2026-11-13：聊天头部名字后面新增了可点的「亲密度 · 送礼物」徽章（.chat-intimacy-badge），
  // 点 .chat-name 的中心会命中该徽章并打开送礼弹窗（输入框被聚焦，? 被 blockingOverlay 拦下）。
  // 这里改点不承载任何交互的 .chat-sub（状态行）来移走输入框焦点。
  await page.locator(".chat-head .chat-sub").click();
  await page.keyboard.press("Shift+Slash");
  await page.locator('[data-testid="shortcut-help"]').waitFor({ state: "visible", timeout: 3000 });
  check(true, "输入框外按 ? 打开快捷键帮助");
  await page.keyboard.press("Escape");
  await page.locator('[data-testid="shortcut-help"]').waitFor({ state: "hidden", timeout: 3000 });

  await composer.click();
  await composer.type("?");
  check(
    (await page.locator('[data-testid="shortcut-help"]').count()) === 0 &&
      (await composer.inputValue()) === "?",
    "输入框里打 ? 只输入问号，不弹帮助",
  );
  await composer.fill("");

  // ---------------------------------------------------------------- 输入法组词
  await composer.click();
  await composer.fill("输入法测试");
  const ownBeforeComposing = await page.locator(".message-row.own").count();
  await dispatchComposingKey(page, ".composer textarea", "Enter");
  await page.waitForTimeout(250);
  check(
    (await page.locator(".message-row.own").count()) === ownBeforeComposing &&
      (await composer.inputValue()) === "输入法测试",
    "输入法组词中的 Enter 不会发送消息",
  );
  await composer.fill("");

  await openPalette(page, modifier);
  await dispatchComposingKey(page, '[data-testid="palette-input"]', "Escape");
  await page.waitForTimeout(150);
  check(
    await page.locator('[data-testid="search-palette"]').isVisible(),
    "输入法组词中的 Esc 不会关掉搜索面板",
  );
  await closePalette(page);

  // ---------------------------------------------------------------- 搜索面板执行功能
  await openPalette(page, modifier);
  await page.locator('[data-testid="palette-input"]').fill("设置");
  await page.waitForTimeout(120);
  await page.keyboard.press("Enter");
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "设置" })
    .waitFor({ state: "visible", timeout: 4000 });
  check(
    await page.locator(".modal-overlay").getByText("设置").first().isVisible(),
    "搜索面板 Enter 执行「设置」功能项",
  );
  await page.keyboard.press("Escape");
  await page.locator(".modal-overlay").waitFor({ state: "hidden", timeout: 3000 });

  // ---------------------------------------------------------------- 空结果
  await openPalette(page, modifier);
  await page.locator('[data-testid="palette-input"]').fill("zzzz-不存在");
  // 聊天记录是异步搜索（220ms 防抖）：结果回来之前先显示骨架行，回来后才进空态。
  await page
    .locator('[data-testid="palette-empty"]')
    .waitFor({ state: "visible", timeout: 5000 });
  check(true, "没有匹配结果时显示空状态");
  check(
    (await page.locator('[data-testid="palette-messages-error"]').count()) === 0,
    "空结果不是请求失败（聊天记录组没有错误行）",
  );
  check((await paletteCountText(page)) === "0 个结果", "空状态页脚显示 0 个结果");
  await screenshot(page, "keyboard-palette-empty.png");
  await closePalette(page);

  // ---------------------------------------------------------------- 聊天记录分组
  await openPalette(page, modifier);
  await page.locator('[data-testid="palette-input"]').fill("爬山");
  // 220ms 防抖期间先出现骨架行，服务端结果回来后才出现可选的聊天记录行。
  await page
    .locator('[data-testid="palette-messages-loading"]')
    .waitFor({ state: "visible", timeout: 3000 });
  const messageItem = page.locator('[data-testid="palette-message-item"]').first();
  await messageItem.waitFor({ state: "visible", timeout: 5000 });
  const messageGroupTitles = await page.$$eval(".palette-group-title", (nodes) =>
    nodes.map((node) => (node.textContent ?? "").replace(/\d+/g, "").trim()),
  );
  check(
    messageGroupTitles.includes("聊天记录"),
    `聊天记录命中时出现「聊天记录」分组（实际 ${messageGroupTitles.join(" / ")}）`,
  );
  check(
    (await messageItem.getAttribute("data-kind")) === "message" &&
      Boolean(await messageItem.getAttribute("data-message-id")),
    "聊天记录结果行带 data-kind=message 与消息 id",
  );
  check(
    (await page.locator('[data-testid="palette-message-item"] mark').count()) >= 1,
    "聊天记录摘要里的命中关键词用 <mark> 高亮",
  );
  // 「爬山」只存在于群聊历史里，会话 / 功能都命中不了，所以第一条就是聊天记录行：
  // 键盘选中项与 aria-activedescendant 必须同步到它（Enter 跳转由 test-search 覆盖）。
  check(
    (await messageItem.getAttribute("data-active")) === "true" &&
      (await page.evaluate(() => {
        const item = document.querySelector(
          '[data-testid="palette-message-item"][data-active="true"]',
        );
        const input = document.querySelector('[data-testid="palette-input"]');
        return Boolean(
          item && item.id === input?.getAttribute("aria-activedescendant"),
        );
      })),
    "键盘选中聊天记录结果并同步 aria-activedescendant",
  );
  await screenshot(page, "keyboard-palette-messages.png");
  await page.locator(".palette-clear").click();
  await page.waitForTimeout(120);
  await closePalette(page);

  // ---------------------------------------------------------------- 会话列表导航
  const firstRow = page.locator(".conversation").first();
  await firstRow.focus();
  await press(page, "ArrowDown");
  check(
    await page.evaluate((firstText) => {
      const focused = document.activeElement;
      return (
        focused?.classList.contains("conversation") === true &&
        focused.querySelector(".conversation-name")?.textContent !== firstText
      );
    }, assistantName),
    "会话列表 ↓ 把焦点移到下一行",
  );
  const focusRing = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return { style: style.outlineStyle, width: style.outlineWidth };
  });
  check(
    focusRing.style !== "none" && focusRing.width !== "0px",
    `键盘焦点有可见焦点环（outline ${focusRing.style} ${focusRing.width}）`,
  );
  await press(page, "End");
  check(
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".conversation")];
      return document.activeElement === rows[rows.length - 1];
    }),
    "End 把焦点移到最后一行",
  );
  await press(page, "Home");
  check(
    await page.evaluate(() => document.activeElement === document.querySelector(".conversation")),
    "Home 把焦点移回第一行",
  );
  await press(page, "Enter");
  await page.waitForTimeout(400);
  check(
    (await chatHeadName(page)) === assistantName,
    "回车打开焦点所在的会话",
  );

  // ---------------------------------------------------------------- ⌘B / ⌥⌘↑↓
  const sidebar = page.locator(".sidebar");
  check(!(await sidebar.evaluate((element) => element.classList.contains("collapsed"))), "初始侧栏展开");
  await press(page, `${modifier}+B`);
  await page.waitForTimeout(200);
  check(
    await sidebar.evaluate((element) => element.classList.contains("collapsed")),
    `${modLabel} B 折叠会话列表`,
  );
  await press(page, `${modifier}+B`);
  await page.waitForTimeout(200);
  check(
    !(await sidebar.evaluate((element) => element.classList.contains("collapsed"))),
    `${modLabel} B 再按一次展开会话列表`,
  );

  // 不在输入框时：更直觉的 ⌥↑ / ⌥↓（Windows Alt+↑/↓）。
  await page.locator(".chat-head .chat-name").click();
  const orderBefore = await conversationNames(page);
  const activeBefore = await activeConversationName(page);
  const activeIndex = orderBefore.indexOf(activeBefore);
  check(activeIndex >= 0, `当前会话在列表里（${activeBefore}）`);
  const nextExpected = orderBefore[(activeIndex + 1) % orderBefore.length];
  await press(page, "Alt+ArrowDown");
  await page.waitForTimeout(400);
  check(
    (await activeConversationName(page)) === nextExpected,
    `Alt+↓ 从「${activeBefore}」切到下一个会话「${nextExpected}」`,
  );

  // 焦点在输入框里时，⌥↑ 属于文字编辑；要切会话得加主修饰键（⌘ / Ctrl）。
  await composer.click();
  await press(page, "Alt+ArrowUp");
  await page.waitForTimeout(300);
  check(
    (await activeConversationName(page)) === nextExpected,
    "输入框里按 Alt+↑ 只移动光标，不误切会话",
  );
  await press(page, `${modifier}+Alt+ArrowUp`);
  await page.waitForTimeout(400);
  check(
    (await activeConversationName(page)) === activeBefore,
    `${modLabel} ⌥↑ 在输入框里也能切回上一个会话`,
  );

  // ---------------------------------------------------------------- 深色 / 毛玻璃截图
  const darkContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await darkContext.addInitScript(
    ({ token, modifier }) => {
      localStorage.setItem("paopao_token", token);
      localStorage.setItem("paopao-appearance", "dark");
      localStorage.setItem("paopao-theme", "glass");
      void modifier;
    },
    { token: lin.token, modifier },
  );
  const dark = await darkContext.newPage();
  trackPage(dark, "glass-dark");
  await dark.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(dark);
  await press(dark, `${modifier}+K`);
  await dark.locator('[data-testid="search-palette"]').waitFor({ state: "visible", timeout: 4000 });
  const darkColors = await dark.evaluate(() => {
    const card = document.querySelector(".palette-card");
    const input = document.querySelector('[data-testid="palette-input"]');
    return {
      cardBg: card ? getComputedStyle(card).backgroundColor : "",
      inputColor: input ? getComputedStyle(input).color : "",
    };
  });
  check(
    darkColors.cardBg !== "rgba(0, 0, 0, 0)" && darkColors.inputColor !== "",
    `深色 / 毛玻璃主题下面板有实际底色与文字色（${darkColors.cardBg}）`,
  );
  await screenshot(dark, "keyboard-palette-glass-dark.png");
  await press(dark, "Escape");
  await press(dark, `${modifier}+/`);
  await dark.locator('[data-testid="shortcut-help"]').waitFor({ state: "visible", timeout: 4000 });
  await dark.waitForTimeout(700);
  await screenshot(dark, "keyboard-shortcut-help-glass-dark.png");
  await darkContext.close();

  // ---------------------------------------------------------------- 手机 390×844
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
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
    .waitFor({ state: "visible", timeout: 4000 });
  check(true, "手机上点搜索框打开搜索面板（不依赖键盘）");
  const mobileOverflow = await mobile.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  check(mobileOverflow, "手机搜索面板无横向溢出");
  const mobileKbdDisplay = await mobile.evaluate(() => {
    const kbd = document.querySelector(".palette-kbd");
    return kbd ? getComputedStyle(kbd).display : "missing";
  });
  check(mobileKbdDisplay === "none", `触屏设备隐藏键盘提示（display: ${mobileKbdDisplay}）`);
  await screenshot(mobile, "keyboard-palette-mobile.png");
  await mobile.locator(".palette-overlay").tap({ position: { x: 8, y: 8 } });
  await mobile
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 4000 });
  check(true, "手机点遮罩关闭搜索面板");
  await mobileContext.close();

  // ---------------------------------------------------------------- 结束
  check(errors.length === 0, `全程零 pageerror / console error（${errors.length} 条）`);
  await desktopContext.close();
} finally {
  if (browser) await browser.close().catch(() => undefined);
}

console.log(`\n全部通过：${checks.length} 项检查`);
console.log(`截图：${shots.join("、")}`);
if (errors.length > 0) {
  console.error("浏览器错误：", errors);
  process.exitCode = 1;
}
