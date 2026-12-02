import { chromium } from "playwright";

/**
 * 好友头像点击预览的端到端回归。
 *
 * 覆盖：
 * - 聊天头部头像 → 大图预览（名字、签名、Esc/遮罩/关闭按钮）
 * - 聊天气泡旁的头像（自己发的消息）
 * - 会话列表点头像只预览、不切换会话
 * - 群聊头像显示「群头像」和成员数
 * - 焦点：键盘 Enter 打开、Tab 留在预览里、关闭后回到头像
 * - 预览盖在弹窗上时，Esc 先关预览，不把下面的弹窗一起关掉
 * - 上传头像后，预览显示真实图片
 * - 手机 390px 布局不横向溢出
 */

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const ICON_PNG =
  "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";

const errors = [];
const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const browser = await chromium.launch({ headless: true });

async function login(phoneName, viewport, mobile = false) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${phoneName} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${phoneName} console: ${message.text()}`);
  });
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(phoneName) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);
  return { context, page };
}

async function openConversation(page, name) {
  const row = page.locator(".conversation", { hasText: name }).first();
  await row.click();
  await page.waitForTimeout(500);
  return row;
}

async function chatName(page) {
  return page.locator(".chat-name").evaluate((element) => {
    const text = Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? "")
      .join("")
      .trim();
    return text || element.textContent?.trim() || "";
  });
}

async function openPreviewByHeader(page) {
  await page.locator(".chat-head .avatar").click();
  await page.waitForSelector('[data-testid="avatar-preview"]');
  await page.waitForTimeout(500);
}

const desktop = await login("林一", { width: 1440, height: 960 });
const page = desktop.page;

// 1. 头部头像：打开、内容、Esc 关闭、焦点归还。
await openConversation(page, "苏晚");
const activeName = await chatName(page);
check(activeName === "苏晚", `active chat should be 苏晚, got ${activeName}`);
await page.locator(".chat-head .avatar").focus();
await page.keyboard.press("Enter");
await page.waitForSelector('[data-testid="avatar-preview"]');
await page.waitForTimeout(450);
check((await page.locator(".avatar-preview-name").textContent()) === "苏晚", "preview name should match peer");
check((await page.locator(".avatar-preview-title").textContent())?.includes("好友头像"), "title should say 好友头像");
check((await page.locator('[data-testid="avatar-preview-bio"]').count()) === 1, "preview should show peer bio");
check((await page.evaluate(() => document.body.style.overflow)) === "hidden", "body scroll should lock while preview open");
check(
  (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === "avatar-preview-close",
  "close button should take focus",
);
await page.keyboard.press("Tab");
check(
  (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) ===
    "avatar-preview-moments",
  "Tab should move to the moments action, not out of the preview",
);
await page.keyboard.press("Tab");
check(
  (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) ===
    "avatar-preview-close",
  "Tab should cycle inside the preview",
);
await page.keyboard.press("Escape");
await page.waitForTimeout(450);
check((await page.locator('[data-testid="avatar-preview"]').count()) === 0, "Esc should close preview");
check((await page.evaluate(() => document.body.style.overflow)) === "", "body scroll should be restored");
check(
  (await page.evaluate(() => document.activeElement?.className?.includes("avatar-viewable"))) === true,
  "focus should return to the avatar",
);

// 2. 遮罩和关闭按钮。
await openPreviewByHeader(page);
await page.locator('[data-testid="avatar-preview"]').click({ position: { x: 24, y: 300 } });
await page.waitForTimeout(400);
check((await page.locator('[data-testid="avatar-preview"]').count()) === 0, "backdrop click should close preview");
await openPreviewByHeader(page);
await page.locator('[data-testid="avatar-preview-close"]').click();
await page.waitForTimeout(400);
check((await page.locator('[data-testid="avatar-preview"]').count()) === 0, "close button should close preview");

// 3. 消息气泡旁自己的头像。
await page.locator(".composer textarea").fill("头像预览回归");
await page.locator(".composer textarea").press("Enter");
await page.waitForSelector(".message-row.own .avatar");
await page.locator(".message-row.own .avatar").last().click();
await page.waitForTimeout(500);
check((await page.locator('[data-testid="avatar-preview"]').count()) === 1, "own message avatar should open preview");
check((await page.locator(".avatar-preview-name").textContent()) === "林一", "own avatar preview should show me");
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// 4. 会话列表点头像：只预览，不切换会话。
// 只挑「有真实头像」的普通会话：文件传输助手排在最前且用的是
// AssistantAvatar（没有 .avatar），群聊/苏晚也不是这一步要验证的对象。
const otherRow = page
  .locator(".conversation")
  .filter({ has: page.locator(".avatar") })
  .filter({ hasNotText: "群聊" })
  .filter({ hasNotText: "苏晚" })
  .first();
const otherName = await otherRow.locator(".conversation-name").evaluate((element) => {
  return (element.childNodes[0]?.textContent ?? element.textContent ?? "").trim();
});
await otherRow.locator(".avatar").click();
await page.waitForTimeout(500);
check((await page.locator('[data-testid="avatar-preview"]').count()) === 1, "sidebar avatar should open preview");
check((await page.locator(".avatar-preview-name").textContent()) === otherName, "sidebar preview should show that peer");
check((await chatName(page)) === "苏晚", "sidebar avatar click should not switch conversation");
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// 5. 群头像。
await openConversation(page, "周末小分队");
await page.waitForTimeout(400);
await openPreviewByHeader(page);
check((await page.locator(".avatar-preview-title").textContent())?.includes("群头像"), "group preview title");
check((await page.locator('[data-testid="avatar-preview-bio"]').textContent())?.includes("位成员"), "group preview should show member count");
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
await openConversation(page, "苏晚");

// 6. 预览盖在弹窗上：Esc 只关预览。
await page.locator(".chat-actions .icon-btn").last().click();
await page.locator(".popover button", { hasText: "消息免打扰" }).click();
await page.waitForSelector(".modal-card");
await page.waitForTimeout(350);
await page.locator(".conversation-settings-head .avatar").click();
await page.waitForTimeout(450);
check((await page.locator('[data-testid="avatar-preview"]').count()) === 1, "preview should open above modal");
await page.keyboard.press("Escape");
await page.waitForTimeout(450);
check((await page.locator('[data-testid="avatar-preview"]').count()) === 0, "Esc should close the preview");
check((await page.locator(".modal-card").count()) === 1, "Esc should keep the underlying modal open");
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
check((await page.locator(".modal-card").count()) === 0, "second Esc should close the modal");

// 7. 上传头像后预览显示真实图片。
await page.locator(".me-button").click();
await page.waitForSelector(".settings-profile");
await page.locator('.settings-profile input[type="file"]').setInputFiles({
  name: "avatar.png",
  mimeType: "image/png",
  buffer: Buffer.from(ICON_PNG, "base64"),
});
await page.waitForSelector(".settings-profile .avatar img", { timeout: 10000 });
await page.waitForTimeout(500);
await page.getByRole("button", { name: "关闭" }).click();
await page.waitForTimeout(600);
check((await page.locator(".message-row.own .avatar img").count()) >= 1, "own message avatar should show uploaded image");
// 等「头像已更新」toast 消失再截图，避免盖住预览底部提示。
await page.waitForTimeout(3200);
await page.locator(".message-row.own .avatar").last().click();
await page.waitForTimeout(500);
check((await page.locator('[data-testid="avatar-preview-circle"] img').count()) === 1, "preview should show uploaded image");
check(
  (await page.locator('[data-testid="avatar-preview-circle"] img').evaluate((element) => element.naturalWidth > 0)) === true,
  "preview image should load",
);
await page.screenshot({ path: "shots/avatar-preview-desktop-image.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(450);

// 8. 手机 390px：苏晚看到林一刚上传的头像。
const mobile = await login("苏晚", { width: 390, height: 844 }, true);
await openConversation(mobile.page, "林一");
await mobile.page.locator(".chat-head .avatar").click();
await mobile.page.waitForSelector('[data-testid="avatar-preview"]');
await mobile.page.waitForTimeout(600);
check((await mobile.page.locator('[data-testid="avatar-preview-circle"] img').count()) === 1, "mobile preview should show image");
check(
  (await mobile.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)) === true,
  "mobile preview should not overflow horizontally",
);
await mobile.page.screenshot({ path: "shots/avatar-preview-mobile-image.png" });
await mobile.page.keyboard.press("Escape");
await mobile.page.waitForTimeout(400);
check((await mobile.page.locator('[data-testid="avatar-preview"]').count()) === 0, "mobile Esc should close preview");
await mobile.context.close();

await desktop.context.close();
await browser.close();

const summary = { baseUrl: BASE_URL, failures, errors };
console.log(JSON.stringify(summary, null, 2));
if (failures.length || errors.length) process.exitCode = 1;
