/**
 * 键盘交互 · 新手友好 / 操作直觉 / 边界 bug 审计（规格见 KEYBOARD_SPEC.md）。
 *
 * 和 scripts/test-keyboard.mjs 的分工：
 * - test-keyboard.mjs 测「键盘能不能用」（主流程 + 视觉 / 主题 / 手机）；
 * - 本脚本测「新手会不会用、操作是否符合直觉、边界会不会出 bug」：
 *   可见的帮助入口、弹窗焦点契约、背景滚动锁、按住不放、草稿不丢、
 *   Tab 循环、点击空白后 Esc、小程序 / 朋友圈里的按键归属、
 *   Windows 键位（Ctrl）、单栏 Esc 分层、窄条模式入口等。
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:18971 \
 *     PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-keyboard-audit.mjs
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
  if (!response.ok) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return data;
}

async function waitForApp(page) {
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForSelector(".conversation", { timeout: 15000 });
  await page.waitForTimeout(600);
}

async function screenshot(page, file) {
  await page.screenshot({ path: `${shotsDir}/${file}`, fullPage: false });
  shots.push(`${shotsDir}/${file}`);
}

async function modifierKey(page) {
  return page.evaluate(() =>
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? "Meta" : "Control",
  );
}

const palette = (page) => page.locator('[data-testid="search-palette"]');
const help = (page) => page.locator('[data-testid="shortcut-help"]');

async function openPalette(page, modifier) {
  await page.keyboard.press(`${modifier}+K`);
  await palette(page).waitFor({ state: "visible", timeout: 4000 });
}

async function closePalette(page) {
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "hidden", timeout: 4000 });
}

async function fillPalette(page, text) {
  await page.locator('[data-testid="palette-input"]').fill(text);
  await page.waitForTimeout(120);
}

async function activeInfo(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    return {
      tag: active?.tagName ?? "",
      testid: active?.getAttribute?.("data-testid") ?? "",
      className: typeof active?.className === "string" ? active.className : "",
      inModal: Boolean(active?.closest?.(".modal-overlay")),
      inPalette: Boolean(active?.closest?.('[data-testid="search-palette"]')),
      inSearchBox: Boolean(active?.closest?.(".search-box")),
      isBody: active === document.body,
    };
  });
}

/**
 * 派发一次「老式输入法」的 keydown：isComposing=false 但 keyCode=229。
 * Safari / 部分输入法确认候选词时会这样发，快捷键不能误触。
 */
async function dispatchLegacyComposingKey(page, selector, key) {
  await page.evaluate(
    ({ selector, key }) => {
      const target = document.querySelector(selector) ?? document.body;
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "keyCode", { get: () => 229 });
      target.dispatchEvent(event);
    },
    { selector, key },
  );
}

async function dispatchRepeatCombo(page, modifier) {
  await page.evaluate((mod) => {
    const event = new KeyboardEvent("keydown", {
      key: "k",
      code: "KeyK",
      metaKey: mod === "Meta",
      ctrlKey: mod === "Control",
      bubbles: true,
      cancelable: true,
      repeat: true,
    });
    document.body.dispatchEvent(event);
  }, modifier);
}

console.log(`\n键盘交互 · 新手 / 直觉 / 边界审计 · 目标服务 ${base}\n`);

const lin = await login("13800000001");
check(lin.user.name === "林一", "演示账号林一登录成功");

let browser;
try {
  browser = await chromium.launch({ headless: true });

  // =========================================================================
  // A. 桌面主窗口
  // =========================================================================
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await desktop.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const page = await desktop.newPage();
  trackPage(page, "desktop");
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(page);

  const modifier = await modifierKey(page);
  const modLabel = modifier === "Meta" ? "⌘" : "Ctrl";

  // ---- A1. 新手可见入口：侧栏「?」按钮 ----
  const helpButton = page.locator(".sidebar-head-actions .shortcut-help-toggle");
  check(await helpButton.isVisible(), "侧栏头部有可见的「?」快捷键入口（不用背快捷键）");
  const helpButtonTitle = await helpButton.getAttribute("title");
  check(
    Boolean(helpButtonTitle) && helpButtonTitle.includes(modLabel),
    `快捷键入口的悬停提示带键位（实际「${helpButtonTitle}」）`,
  );
  await helpButton.click();
  await help(page).waitFor({ state: "visible", timeout: 4000 });
  check(await page.locator('[data-testid="shortcut-basics"]').isVisible(), "帮助面板有「新手先记两个」引导");
  const basicsText = ((await page.locator('[data-testid="shortcut-basics"]').innerText()) ?? "")
    .replace(/\s+/g, " ");
  check(
    basicsText.includes("Esc") && /⌘K|Ctrl K/.test(basicsText),
    "新手引导直接告诉用户先记哪两个键",
  );
  const alternateRow = page.locator('[data-testid="shortcut-row"]').filter({ hasText: "切换到上一个会话" });
  check(
    (await alternateRow.locator(".shortcut-or").count()) >= 1,
    "帮助里同时列出「⌥↑」与输入框里的「⌥⌘↑」备选键位",
  );
  await page.waitForTimeout(1000);
  await screenshot(page, "keyboard-help-beginner.png");
  await page.keyboard.press("Escape");
  await help(page).waitFor({ state: "hidden", timeout: 3000 });
  const afterHelpClose = await activeInfo(page);
  check(
    !afterHelpClose.isBody &&
      (afterHelpClose.className.includes("shortcut-help-toggle") || afterHelpClose.inSearchBox),
    "关闭帮助后焦点回到打开它的按钮，不会掉到页面开头",
  );

  // ---- A2. 搜索面板页脚的「全部快捷键」 ----
  await page.locator(".search-box").click();
  await palette(page).waitFor({ state: "visible", timeout: 4000 });
  const lockWhileOpen = await page.evaluate(() => document.body.style.overflow);
  check(lockWhileOpen === "hidden", "搜索面板打开时锁住背景滚动");

  await page.locator('[data-testid="palette-shortcut-help"]').click();
  await help(page).waitFor({ state: "visible", timeout: 4000 });
  check(
    (await palette(page).count()) === 0,
    "面板页脚「全部快捷键」能直接打开帮助（新手不用记 ⌘/）",
  );
  await page.keyboard.press("Escape");
  await help(page).waitFor({ state: "hidden", timeout: 3000 });
  const overflowAfterClose = await page.evaluate(() => document.body.style.overflow);
  check(overflowAfterClose !== "hidden", "关闭面板后恢复背景滚动");
  const afterFooterClose = await activeInfo(page);
  check(
    afterFooterClose.inSearchBox,
    "从页脚打开帮助再关闭，焦点回到搜索框（操作路径闭环）",
  );

  // ---- A3. Esc 在「焦点被点走」时也能关面板 ----
  await openPalette(page, modifier);
  await page.locator(".palette-group-title").first().click();
  const afterTitleClick = await activeInfo(page);
  check(
    afterTitleClick.testid !== "palette-input" && afterTitleClick.tag !== "INPUT",
    `点击面板空白分组标题后焦点不在输入框里（实际 ${afterTitleClick.tag} ${afterTitleClick.testid}）`,
  );
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "hidden", timeout: 3000 });
  check(true, "焦点不在输入框时，Esc 仍然能关闭搜索面板");

  // ---- A4. 按住不放不闪开闪关 ----
  await openPalette(page, modifier);
  await dispatchRepeatCombo(page, modifier === "Meta" ? "Meta" : "Control");
  await page.waitForTimeout(150);
  check(await palette(page).isVisible(), "按住 ⌘K 不放时重复键不会把面板又关上");
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "hidden", timeout: 3000 });

  // ---- A5. 草稿不丢、查询不残留 ----
  const composer = page.locator(".composer textarea");
  await composer.click();
  await composer.fill("草稿不要丢");
  await openPalette(page, modifier);
  await fillPalette(page, "苏晚");
  await closePalette(page);
  check(
    (await composer.inputValue()) === "草稿不要丢",
    "打开 / 关闭搜索面板不会清掉聊天草稿",
  );
  await openPalette(page, modifier);
  const reusedQuery = await page.locator('[data-testid="palette-input"]').inputValue();
  check(reusedQuery === "", "再次打开搜索面板时查询词已清空");
  await closePalette(page);
  await composer.fill("");

  // ---- A6. Tab 能离开输入框去按面板里的按钮；↑↓ 仍然选结果 ----
  await openPalette(page, modifier);
  await page.keyboard.press("Tab");
  const tabTarget = await page.evaluate(() => {
    const active = document.activeElement;
    return {
      inPalette: Boolean(active?.closest('[data-testid="search-palette"]')),
      isInput: active?.matches('[data-testid="palette-input"]') === true,
      tag: active?.tagName ?? "",
      testid: active?.getAttribute?.("data-testid") ?? "",
    };
  });
  check(
    tabTarget.inPalette && !tabTarget.isInput && tabTarget.tag === "BUTTON",
    `Tab 能把焦点从输入框移到面板里的按钮（实际 ${tabTarget.tag} ${tabTarget.testid}）`,
  );
  await check(
    await page.locator('[data-testid="palette-input"]').focus().then(() => true),
    "焦点可以重新回到输入框",
  );
  await page.keyboard.press("ArrowDown");
  const afterDown = await page.evaluate(
    () => document.querySelector('[data-testid="palette-item"][data-active="true"]')?.id,
  );
  check(afterDown === "palette-item-1", "↑↓ 仍然用于在结果之间选择");
  await page.keyboard.press("Escape");
  await palette(page).waitFor({ state: "hidden", timeout: 3000 });

  // ---- A7. 功能项打开弹窗：焦点进入弹窗，不落在背后的输入框 ----
  await page.locator(".search-box").click();
  await palette(page).waitFor({ state: "visible", timeout: 4000 });
  await fillPalette(page, "添加好友");
  await page.keyboard.press("Enter");
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "添加好友" })
    .waitFor({ state: "visible", timeout: 4000 });
  const afterAddOpen = await activeInfo(page);
  check(
    afterAddOpen.inModal && afterAddOpen.tag === "INPUT",
    `「添加好友」打开后焦点进入弹窗输入框（实际 ${afterAddOpen.tag} inModal=${afterAddOpen.inModal}）`,
  );
  await page.keyboard.press("Escape");
  await page.locator(".modal-overlay").waitFor({ state: "hidden", timeout: 3000 });
  const afterAddClose = await activeInfo(page);
  check(!afterAddClose.isBody, "关闭弹窗后焦点有去处，不会掉到 body");
  await page.waitForTimeout(150);

  // ---- A8. 弹窗打开时 ⌘K 不越过 ----
  await page.keyboard.press(`${modifier}+,`);
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "设置" })
    .waitFor({ state: "visible", timeout: 4000 });
  await page.keyboard.press(`${modifier}+K`);
  await page.waitForTimeout(200);
  check((await palette(page).count()) === 0, "设置弹窗打开时 ⌘K 不会叠出搜索面板");
  await page.keyboard.press("Escape");
  await page.locator(".modal-overlay").waitFor({ state: "hidden", timeout: 3000 });

  // ---- A9. 小程序里 ? 属于游戏，不弹帮助 ----
  await openPalette(page, modifier);
  await fillPalette(page, "小程序");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-testid="miniapps-view"]', { timeout: 5000 });
  await page.keyboard.press("Shift+Slash");
  await page.waitForTimeout(250);
  check((await help(page).count()) === 0, "小程序里按 ? 不会弹出快捷键帮助（按键归游戏）");
  await openPalette(page, modifier);
  await fillPalette(page, "苏晚");
  await page.keyboard.press("Enter");
  await palette(page).waitFor({ state: "hidden", timeout: 3000 });
  await page.waitForTimeout(300);

  // ---- A10. 朋友圈里方向键不把人拽回聊天 ----
  await openPalette(page, modifier);
  await fillPalette(page, "朋友圈");
  await page.keyboard.press("Enter");
  await page.locator(".moments-view").waitFor({ state: "visible", timeout: 6000 });
  const momentsOpen = await page.locator(".app-shell.moments-open").count();
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press(`${modifier}+Alt+ArrowDown`);
  await page.waitForTimeout(300);
  check(
    momentsOpen === 1 &&
      (await page.locator(".moments-view").isVisible()) &&
      (await page.locator(".app-shell.moments-open").count()) === 1,
    "朋友圈里按 ⌥↑ / ⌥⌘↑ 不会切换到会话（视角不被打断）",
  );
  await openPalette(page, modifier);
  await fillPalette(page, "苏晚");
  await page.keyboard.press("Enter");
  await palette(page).waitFor({ state: "hidden", timeout: 3000 });
  await page.waitForTimeout(300);
  check((await page.locator(".moments-view").count()) === 0, "从朋友圈用搜索回到聊天");

  // ---- A11. 窄条模式也有帮助入口 ----
  await page.keyboard.press(`${modifier}+B`);
  await page.waitForTimeout(250);
  const railHelp = page.locator(".rail-btn.shortcut-help-toggle");
  check(await railHelp.isVisible(), "会话列表收成窄条后，「?」快捷键入口仍在");
  await railHelp.click();
  await help(page).waitFor({ state: "visible", timeout: 4000 });
  await page.keyboard.press("Escape");
  await help(page).waitFor({ state: "hidden", timeout: 3000 });
  await page.keyboard.press(`${modifier}+B`);
  await page.waitForTimeout(250);

  // ---- A12. 弹窗里的 Tab 不会跑出弹窗（键盘新手最容易被困住的地方） ----
  await helpButton.click();
  await help(page).waitFor({ state: "visible", timeout: 4000 });
  await page.waitForTimeout(300);
  let stayedInside = true;
  for (let index = 0; index < 24; index += 1) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() =>
      Boolean(document.activeElement?.closest(".modal-overlay")),
    );
    if (!inside) {
      stayedInside = false;
      break;
    }
  }
  for (let index = 0; index < 3; index += 1) {
    await page.keyboard.press("Shift+Tab");
    const inside = await page.evaluate(() =>
      Boolean(document.activeElement?.closest(".modal-overlay")),
    );
    if (!inside) stayedInside = false;
  }
  check(stayedInside, "弹窗内 Tab / Shift + Tab 循环，不会把焦点丢到背后的页面");
  await page.keyboard.press("Escape");
  await help(page).waitFor({ state: "hidden", timeout: 3000 });

  // ---- A13. 桌面设置弹窗：焦点真的进弹窗（隐藏上传框不能把焦点留在背后） ----
  await page.keyboard.press(`${modifier}+,`);
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "设置" })
    .waitFor({ state: "visible", timeout: 4000 });
  await page.waitForTimeout(300);
  const settingsFocus = await page.evaluate(() => {
    const active = document.activeElement;
    return {
      inModal: Boolean(active?.closest(".modal-overlay")),
      tag: active?.tagName ?? "",
      type: active?.getAttribute?.("type") ?? "",
      hidden: active?.hidden === true,
      inComposer: Boolean(active?.closest(".composer")),
    };
  });
  check(
    settingsFocus.inModal &&
      settingsFocus.tag !== "BODY" &&
      !settingsFocus.hidden &&
      !settingsFocus.inComposer,
    `设置弹窗打开后焦点在弹窗里，不留在聊天输入框（实际 ${settingsFocus.tag}${settingsFocus.type ? "/" + settingsFocus.type : ""}）`,
  );
  await page.keyboard.press("Escape");
  await page.locator(".modal-overlay").waitFor({ state: "hidden", timeout: 3000 });

  // ---- A14. 叠两层弹窗：一次 Esc 只关最上层（朋友圈发布器 + 选歌） ----
  await openPalette(page, modifier);
  await fillPalette(page, "朋友圈");
  await page.keyboard.press("Enter");
  await page.locator(".moments-view").waitFor({ state: "visible", timeout: 6000 });
  await page.locator(".moments-publish").click();
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "发朋友圈" })
    .waitFor({ state: "visible", timeout: 4000 });
  await page.locator('[data-testid="moment-music-entry"]').click();
  await page.locator('[data-testid="music-picker"]').waitFor({ state: "visible", timeout: 4000 });
  check((await page.locator(".modal-overlay").count()) === 2, "朋友圈发布器 + 选歌同时叠了两层弹窗");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(450);
  check(
    (await page.locator(".modal-overlay").count()) === 1 &&
      (await page.locator(".modal-overlay").filter({ hasText: "发朋友圈" }).count()) === 1,
    "叠两层时 Esc 只关最上层（选歌），发布器还在",
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  check((await page.locator(".modal-overlay").count()) === 0, "再按一次 Esc 关掉发布器");
  await openPalette(page, modifier);
  await fillPalette(page, "苏晚");
  await page.keyboard.press("Enter");
  await palette(page).waitFor({ state: "hidden", timeout: 3000 });
  await page.waitForTimeout(350);

  // ---- A15. 引用 + 消息菜单同时开着：Esc 只关菜单，引用保留 ----
  const composerArea = page.locator(".composer textarea");
  await composerArea.click();
  await composerArea.fill("引用交互测试");
  await page.keyboard.press("Enter");
  await page
    .locator(".message-row.own .message-bubble")
    .filter({ hasText: "引用交互测试" })
    .first()
    .waitFor({ state: "visible", timeout: 6000 });
  const ownLast = page.locator(".message-row.own .message-bubble").last();
  await ownLast.click({ button: "right" });
  await page.locator(".message-menu").waitFor({ state: "visible", timeout: 3000 });
  await page.locator(".message-menu").getByText("引用").click();
  await page
    .locator('[data-testid="composer-reply"]')
    .waitFor({ state: "visible", timeout: 3000 });
  await ownLast.click({ button: "right" });
  await page.locator(".message-menu").waitFor({ state: "visible", timeout: 3000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  check(
    (await page.locator(".message-menu").count()) === 0 &&
      (await page.locator('[data-testid="composer-reply"]').count()) === 1,
    "引用状态下按 Esc 只关消息菜单，引用条保留",
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  check(
    (await page.locator('[data-testid="composer-reply"]').count()) === 0,
    "再按 Esc 才取消引用",
  );

  // ---- A16. 聊天头部「更多」弹层能按 Esc 关闭 ----
  await page.locator('.chat-head button[aria-label="更多"]').click();
  await page.locator(".popover").waitFor({ state: "visible", timeout: 3000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  check(
    (await page.locator(".popover").count()) === 0 &&
      (await page.locator(".app-shell.chat-open").count()) === 1,
    "聊天头部「更多」弹层按 Esc 关闭，不会把人退回列表",
  );

  // ---- A17. 输入查询后选中项回到第一条；面板焦点不在输入框时 ? 不会藏在面板下面 ----
  await openPalette(page, modifier);
  for (let index = 0; index < 5; index += 1) await page.keyboard.press("ArrowDown");
  await fillPalette(page, "看");
  const firstAfterQuery = await page.evaluate(
    () => document.querySelector('[data-testid="palette-item"][data-active="true"]')?.id,
  );
  check(
    firstAfterQuery === "palette-item-0",
    `输入查询后选中项回到第一条（实际 ${firstAfterQuery}）`,
  );
  await page.locator(".palette-group-title").first().click();
  await page.keyboard.press("Shift+Slash");
  await page.locator('[data-testid="shortcut-help"]').waitFor({ state: "visible", timeout: 4000 });
  await page.waitForTimeout(200);
  check(
    (await palette(page).count()) === 0 && (await help(page).isVisible()),
    "焦点不在面板输入框时按 ?，会先关面板再打开帮助（不会藏在面板下面）",
  );
  await page.keyboard.press("Escape");
  await help(page).waitFor({ state: "hidden", timeout: 3000 });

  // ---- A18. 折叠窄条也有 ↑↓/Home/End 导航 ----
  await page.keyboard.press(`${modifier}+B`);
  await page.waitForTimeout(300);
  const railRows = page.locator(".rail-conversation");
  await railRows.first().focus();
  await page.keyboard.press("ArrowDown");
  const railSecondFocused = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".rail-conversation")];
    return document.activeElement === rows[1];
  });
  check(railSecondFocused, "窄条里 ↓ 把焦点移到下一个会话");
  await page.keyboard.press("End");
  check(
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".rail-conversation")];
      return document.activeElement === rows[rows.length - 1];
    }),
    "窄条里 End 跳到最后一个会话",
  );
  await page.keyboard.press("Home");
  check(
    await page.evaluate(
      () => document.activeElement === document.querySelector(".rail-conversation"),
    ),
    "窄条里 Home 回到第一个会话",
  );
  await page.keyboard.press(`${modifier}+B`);
  await page.waitForTimeout(300);

  // ---- A19. 老式输入法 keyCode 229：聊天不误发、弹窗不误关 ----
  await composerArea.click();
  await composerArea.fill("输入法兼容测试");
  const beforeLegacy = await page.locator(".message-row.own").count();
  await dispatchLegacyComposingKey(page, ".composer textarea", "Enter");
  await page.waitForTimeout(250);
  check(
    (await page.locator(".message-row.own").count()) === beforeLegacy &&
      (await composerArea.inputValue()) === "输入法兼容测试",
    "keyCode 229 的 Enter 不会把未选完的文字发出去",
  );
  await composerArea.fill("");
  await page.keyboard.press(`${modifier}+/`);
  await help(page).waitFor({ state: "visible", timeout: 4000 });
  await page.waitForTimeout(200);
  await dispatchLegacyComposingKey(page, "body", "Escape");
  await page.waitForTimeout(250);
  check(await help(page).isVisible(), "keyCode 229 的 Esc 不会关掉弹窗（交给输入法）");
  await page.keyboard.press("Escape");
  await help(page).waitFor({ state: "hidden", timeout: 3000 });

  await desktop.close();

  // =========================================================================
  // B. Windows 键位（Ctrl）——模拟非 mac 平台
  // =========================================================================
  const winContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await winContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
    // Chromium 每次访问 navigator.userAgentData 都会返回新对象，必须连 getter 一起换掉。
    Object.defineProperty(navigator, "platform", { get: () => "Win32" });
    Object.defineProperty(navigator, "userAgentData", {
      configurable: true,
      get: () => ({ platform: "Windows", brands: [], mobile: false }),
    });
  }, lin.token);
  const winPage = await winContext.newPage();
  trackPage(winPage, "windows");
  await winPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(winPage);
  const winSearchText = ((await winPage.locator(".search-box").innerText()) ?? "").replace(/\s+/g, " ");
  check(
    winSearchText.includes("Ctrl") && winSearchText.includes("K") && !winSearchText.includes("⌘"),
    `Windows / Linux 上搜索框显示 Ctrl K（实际「${winSearchText}」）`,
  );
  await winPage.keyboard.press("Control+K");
  await winPage
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "visible", timeout: 4000 });
  check(true, "Windows 上 Ctrl+K 打开搜索面板");
  await winPage.keyboard.press("Escape");
  await winPage
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 3000 });
  await winPage.keyboard.press("Meta+K");
  await winPage.waitForTimeout(250);
  check(
    (await winPage.locator('[data-testid="search-palette"]').count()) === 0,
    "Windows 上 ⌘K（Meta）不会误开面板",
  );
  const winHelpTitle = await winPage
    .locator(".sidebar-head-actions .shortcut-help-toggle")
    .getAttribute("title");
  await winPage.keyboard.press("Control+/");
  await winPage
    .locator('[data-testid="shortcut-help"]')
    .waitFor({ state: "visible", timeout: 4000 });
  await winPage.waitForTimeout(400);
  const winHelpText = ((await winPage.locator('[data-testid="shortcut-help"]').innerText()) ?? "")
    .replace(/\s+/g, " ");
  check(
    !/[⌘⌥⇧]/.test(winHelpText),
    "Windows 上帮助面板全部显示 Ctrl / Alt / Shift，没有 mac 符号",
  );
  await winPage.keyboard.press("Escape");
  await winPage.locator(".modal-overlay").waitFor({ state: "hidden", timeout: 3000 });
  const winCollapseTitle = await winPage
    .locator(".sidebar-toggle-btn")
    .getAttribute("title");
  check(
    Boolean(winCollapseTitle) && winCollapseTitle.includes("Ctrl"),
    `Windows 上折叠侧栏的提示显示 Ctrl（实际「${winCollapseTitle}」）`,
  );
  check(
    Boolean(winHelpTitle) && winHelpTitle.includes("Ctrl"),
    `Windows 上快捷键入口提示显示 Ctrl（实际「${winHelpTitle}」）`,
  );
  await winContext.close();

  // =========================================================================
  // C. 单栏（窄窗口）：Esc 先收回复、再返回列表；⌘B 无效
  // =========================================================================
  const narrow = await browser.newContext({ viewport: { width: 900, height: 900 } });
  await narrow.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const narrowPage = await narrow.newPage();
  trackPage(narrowPage, "narrow");
  await narrowPage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(narrowPage);
  await narrowPage.locator(".conversation").nth(1).click();
  await narrowPage.waitForTimeout(600);
  check(
    await narrowPage.locator(".app-shell.chat-open").isVisible().catch(() => false),
    "窄窗口进入聊天页（单栏 chat-open）",
  );
  const ownBubble = narrowPage.locator(".message-row.own .message-bubble").last();
  await ownBubble.click({ button: "right" });
  await narrowPage.locator(".message-menu").waitFor({ state: "visible", timeout: 3000 });
  const quoteItem = narrowPage.locator(".message-menu").getByText("引用");
  if (await quoteItem.count()) {
    await quoteItem.click();
    await narrowPage
      .locator('[data-testid="composer-reply"]')
      .waitFor({ state: "visible", timeout: 3000 });
    await narrowPage.keyboard.press("Escape");
    await narrowPage
      .locator('[data-testid="composer-reply"]')
      .waitFor({ state: "hidden", timeout: 3000 });
    check(
      await narrowPage.locator(".app-shell.chat-open").isVisible().catch(() => false),
      "单栏里 Esc 只取消引用，不会顺手把人退回会话列表",
    );
  } else {
    console.log("  · 当前消息没有「引用」项，跳过引用 Esc 检查");
    await narrowPage.keyboard.press("Escape");
  }
  await narrowPage.keyboard.press("Escape");
  await narrowPage.waitForTimeout(350);
  check(
    (await narrowPage.locator(".app-shell.chat-open").count()) === 0,
    "单栏里再按一次 Esc 才返回会话列表（分层返回）",
  );
  const narrowModifier = await modifierKey(narrowPage);
  await narrowPage.keyboard.press(`${narrowModifier}+B`);
  await narrowPage.waitForTimeout(250);
  check(
    !(await narrowPage.locator(".sidebar").evaluate((el) => el.classList.contains("collapsed"))),
    "单栏里 ⌘B 不会把会话列表折成窄条（忽略）",
  );
  await narrow.close();

  // =========================================================================
  // D. 手机（触屏）：弹窗不自动弹软键盘；点搜索框 → 点结果能开会话
  // =========================================================================
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  await mobile.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const mobilePage = await mobile.newPage();
  trackPage(mobilePage, "mobile");
  await mobilePage.goto(base, { waitUntil: "domcontentloaded" });
  await waitForApp(mobilePage);
  await mobilePage.locator('.sidebar-tab[data-tab="me"]').tap();
  await mobilePage.waitForTimeout(300);
  await mobilePage.locator('.me-button, .me-card').first().tap();
  await mobilePage.locator(".modal-overlay").waitFor({ state: "visible", timeout: 4000 });
  await mobilePage.waitForTimeout(500);
  const mobileActive = await activeInfo(mobilePage);
  check(
    mobileActive.inModal &&
      mobileActive.tag === "BUTTON" &&
      mobileActive.tag !== "INPUT" &&
      mobileActive.tag !== "TEXTAREA",
    `触屏打开设置弹窗：焦点进入弹窗按钮但不弹软键盘（${mobileActive.tag} inModal=${mobileActive.inModal}）`,
  );
  await mobilePage.keyboard.press("Escape").catch(() => undefined);
  await mobilePage
    .locator(".modal-overlay")
    .waitFor({ state: "hidden", timeout: 3000 })
    .catch(() => undefined);
  await mobilePage.locator('.sidebar-tab[data-tab="messages"]').tap();
  await mobilePage.waitForTimeout(250);
  await mobilePage.locator(".search-box").tap();
  await mobilePage
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "visible", timeout: 4000 });
  const mobileKeyOnly = await mobilePage.evaluate(() => {
    const details = [...document.querySelectorAll(".palette-item-detail-keyonly")];
    return {
      count: details.length,
      visible: details.filter(
        (element) => getComputedStyle(element).display !== "none",
      ).length,
    };
  });
  check(
    mobileKeyOnly.count >= 1 && mobileKeyOnly.visible === 0,
    "手机搜索面板里「键盘快捷键 ⌘/」这类键位提示已隐藏",
  );
  const mobileFirstItem = mobilePage.locator('[data-testid="palette-item"]').first();
  await mobileFirstItem.tap();
  await mobilePage
    .locator('[data-testid="search-palette"]')
    .waitFor({ state: "hidden", timeout: 4000 });
  check(true, "手机上点搜索框 → 点结果能打开会话");
  await mobile.close();

  // ---- 收尾 ----
  check(errors.length === 0, `全程零 pageerror / console error（${errors.length} 条）`);
} finally {
  if (browser) await browser.close().catch(() => undefined);
}

console.log(`\n全部通过：${checks.length} 项检查`);
console.log(`截图：${shots.join("、")}`);
if (errors.length > 0) {
  console.error("浏览器错误：", errors);
  process.exitCode = 1;
}

