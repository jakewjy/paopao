/**
 * 左右两栏折叠端到端测试：
 * 左栏展开 ↔ 图标窄条（保留未读红点和主要入口）→ 窄条里直接开会话 →
 * 右栏展开 ↔ 竖向窄条 → 刷新后保持 → ⌘B / Ctrl+B 快捷键 →
 * 手机端强制整屏、不出现窄条和折叠按钮。
 *
 * 宽度不写死在脚本里：展开宽度跟随设计变量（--sidebar-w / --panel-w），
 * 收起宽度只断言“明显变窄且窄条内容可用”，换主题不会误报。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-collapse.mjs
 *   BASE_URL=http://127.0.0.1:8897 node scripts/test-collapse.mjs
 *
 * 建议用独立端口和全新数据库启动服务，避免演示库里的历史未读影响断言：
 *   PORT=8897 DB_PATH="$PWD/.data/collapse-test.db" node server/src/index.ts
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";

await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];

function track(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
}

async function login(context, phone) {
  const page = await context.newPage();
  track(page, phone);
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(phone) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
  return page;
}

const width = (page, selector) =>
  page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().width));
const style = (page, selector, property) =>
  page.locator(selector).evaluate((el, prop) => getComputedStyle(el)[prop], property);
const near = (actual, expected, label, tolerance = 1) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}：期望 ≈${expected}px，实际 ${actual}px`,
  );

const desktop = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const lin = await login(desktop, "13800000001");

// 1. 初始是展开的，两份内容只显示一份。
const sidebarExpanded = await width(lin, ".sidebar");
const panelExpanded = await width(lin, ".couple-panel");
assert.ok(sidebarExpanded >= 280, `侧栏展开宽度异常：${sidebarExpanded}px`);
assert.ok(panelExpanded >= 280, `信息栏展开宽度异常：${panelExpanded}px`);

// 如果设计变量存在，展开宽度应跟变量一致（换主题只改变量）。
const cssVars = await lin.evaluate(() => {
  const root = getComputedStyle(document.documentElement);
  return {
    sidebar: parseFloat(root.getPropertyValue("--sidebar-w")) || null,
    panel: parseFloat(root.getPropertyValue("--panel-w")) || null,
  };
});
if (cssVars.sidebar) near(sidebarExpanded, cssVars.sidebar, "侧栏展开宽度与 --sidebar-w");
if (cssVars.panel) near(panelExpanded, cssVars.panel, "信息栏展开宽度与 --panel-w");

assert.equal(await style(lin, ".sidebar-rail", "visibility"), "hidden", "展开时窄条应隐藏");
assert.equal(await lin.locator(".sidebar-toggle-btn").isVisible(), true, "展开时应有收起按钮");

// 停在群聊，让苏晚发来的消息成为未读。
await lin.locator(".conversation", { hasText: "周末小分队" }).click();
await lin.waitForTimeout(400);

const suContext = await browser.newContext({ viewport: { width: 1200, height: 900 } });
const su = await login(suContext, "13800000002");
await su.locator(".conversation", { hasText: "林一" }).first().click();
await su.waitForTimeout(400);
await su.locator(".composer textarea").fill("晚点一起吃饭吗？");
await su.locator(".send-btn").click();
await lin.waitForSelector(".unread-badge", { timeout: 10000 });

// 2. 收起左栏：只剩窄条，未读红点还在。
await lin.locator(".sidebar-toggle-btn").click();
await lin.waitForTimeout(600);
const sidebarCollapsed = await width(lin, ".sidebar");
assert.ok(sidebarCollapsed >= 56 && sidebarCollapsed <= 88, `收起宽度异常：${sidebarCollapsed}px`);
assert.ok(
  sidebarCollapsed < sidebarExpanded - 150,
  `收起后应明显变窄：${sidebarExpanded} → ${sidebarCollapsed}`,
);
assert.equal(await style(lin, ".sidebar-rail", "visibility"), "visible", "收起后窄条应显示");
assert.equal(await style(lin, ".sidebar-full", "visibility"), "hidden", "收起后完整列表应隐藏");
assert.equal(await lin.locator(".sidebar-toggle-btn").isVisible(), false, "收起后头部按钮随列表隐藏");

const railUnread = await lin.locator(".rail-unread").count();
assert.ok(railUnread >= 1, "窄条上要保留未读红点");
const railTitles = await lin
  .locator(".rail-conversation")
  .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("title") ?? ""));
assert.ok(
  railTitles.some((title) => title.startsWith("苏晚") && title.includes("未读")),
  `窄条会话提示应带未读：${railTitles.join(" | ")}`,
);
assert.equal(await lin.locator(".rail-btn.moments").count(), 1, "窄条保留朋友圈入口");
assert.equal(await lin.locator(".rail-btn.nearby").count(), 1, "窄条保留附近的人入口");
assert.equal(await lin.locator(".rail-me").count(), 1, "窄条保留设置入口");
await lin.screenshot({ path: "shots/collapse-01-sidebar.png" });

// 3. 在窄条里直接开会话：聊天切换，侧栏保持收起，未读清零。
await lin.locator('.rail-conversation[title^="苏晚"]').click();
await lin.waitForTimeout(800);
assert.match(await lin.locator(".chat-name").innerText(), /苏晚/, "窄条点击应打开对应会话");
assert.equal(await width(lin, ".sidebar"), sidebarCollapsed, "开会话不应自动展开侧栏");
await lin.waitForFunction(() => document.querySelectorAll(".rail-unread").length === 0, null, {
  timeout: 8000,
});

// 4. 收起右栏：变成竖向窄条，聊天区变宽。
const chatBefore = await width(lin, ".chat");
await lin.locator(".couple-panel-actions button").first().click();
await lin.waitForTimeout(600);
const panelCollapsed = await width(lin, ".couple-panel");
assert.ok(panelCollapsed >= 48 && panelCollapsed <= 72, `信息栏收起宽度异常：${panelCollapsed}px`);
assert.ok(
  panelCollapsed < panelExpanded - 150,
  `信息栏收起后应明显变窄：${panelExpanded} → ${panelCollapsed}`,
);
assert.match(await lin.locator(".panel-rail-title").innerText(), /我们的空间/, "竖排标题");
assert.ok((await width(lin, ".chat")) > chatBefore + 150, "收起后聊天区应明显变宽");
await lin.screenshot({ path: "shots/collapse-02-both.png" });

// 5. 刷新后保持上次的折叠状态。
await lin.reload({ waitUntil: "networkidle" });
await lin.waitForSelector(".app-shell", { timeout: 20000 });
await lin.waitForTimeout(900);
assert.equal(await width(lin, ".sidebar"), sidebarCollapsed, "刷新后侧栏仍收起");
assert.equal(await width(lin, ".couple-panel"), panelCollapsed, "刷新后信息栏仍收起");
assert.equal(
  await lin.evaluate(() => localStorage.getItem("paopao:sidebar-collapsed")),
  "1",
  "侧栏偏好写入 localStorage",
);

// 6. ⌘B / Ctrl+B 切换左栏。
const shortcut = process.platform === "darwin" ? "Meta+b" : "Control+b";
await lin.keyboard.press(shortcut);
await lin.waitForTimeout(500);
assert.equal(await width(lin, ".sidebar"), sidebarExpanded, "快捷键展开侧栏");
await lin.keyboard.press(shortcut);
await lin.waitForTimeout(500);
assert.equal(await width(lin, ".sidebar"), sidebarCollapsed, "快捷键收起侧栏");

// 7. 竖条本身就是展开按钮。
await lin.locator(".panel-rail-expand").click();
await lin.waitForTimeout(500);
assert.equal(await width(lin, ".couple-panel"), panelExpanded, "点击竖条展开信息栏");
await lin.locator(".rail-brand").click();
await lin.waitForTimeout(500);
assert.equal(await width(lin, ".sidebar"), sidebarExpanded, "点击品牌标展开会话列表");
await lin.screenshot({ path: "shots/collapse-03-expanded.png" });

// 8. 手机端：折叠偏好被忽略，仍是整屏列表，窄条和折叠按钮都不出现。
const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
});
await mobileContext.addInitScript(() => {
  localStorage.setItem("paopao:sidebar-collapsed", "1");
  localStorage.setItem("paopao:info-panel-collapsed", "1");
});
const mobile = await login(mobileContext, "13800000001");
if ((await mobile.locator(".app-shell.chat-open").count()) > 0) {
  await mobile.getByRole("button", { name: "返回" }).first().click();
  await mobile.waitForTimeout(400);
}
const shellWidth = await width(mobile, ".app-shell");
assert.ok(
  (await width(mobile, ".sidebar")) >= shellWidth - 4,
  `手机端侧栏应占满应用宽度：shell ${shellWidth}px`,
);
assert.equal(await style(mobile, ".sidebar-full", "visibility"), "visible", "手机端完整列表可见");
assert.equal(await style(mobile, ".sidebar-rail", "display"), "none", "手机端不显示窄条");
assert.equal(
  await style(mobile, ".sidebar-toggle-btn", "display"),
  "none",
  "手机端不显示折叠按钮",
);
await mobile.screenshot({ path: "shots/collapse-04-mobile.png" });

assert.deepEqual(errors, [], `控制台不应有报错：${errors.join("; ")}`);
console.log(
  JSON.stringify(
    {
      ok: true,
      sidebar: [sidebarExpanded, sidebarCollapsed],
      panel: [panelExpanded, panelCollapsed],
      railUnread,
      railTitles,
      screenshots: [
        "shots/collapse-01-sidebar.png",
        "shots/collapse-02-both.png",
        "shots/collapse-03-expanded.png",
        "shots/collapse-04-mobile.png",
      ],
      errors,
    },
    null,
    2,
  ),
);

await browser.close();
