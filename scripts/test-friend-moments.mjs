import { chromium } from "playwright";

/**
 * 「点好友头像 → 查看 TA 的朋友圈」端到端回归。
 *
 * 覆盖：
 * - 聊天头部头像 → 头像预览 → 查看朋友圈 → 只显示该好友的动态
 * - 返回按钮回到进入前的视图（聊天 / 朋友圈 / 附近的人）
 * - 朋友圈信息流里点作者头像进入个人朋友圈，再返回普通朋友圈
 * - 普通朋友圈的范围切换、发布入口在个人页隐藏
 * - 自己的头像进入「我的朋友圈」
 * - 群头像没有朋友圈入口
 * - 陌生人（附近的人）只能看到「公开动态」空态说明
 * - 手机 390px 布局不横向溢出
 */

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:8787";

const errors = [];
const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const browser = await chromium.launch({ headless: true });

async function login(name, viewport, mobile = false) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${name} console: ${message.text()}`);
  });
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);
  return { context, page };
}

async function openChat(page, peer) {
  await page.locator(".conversation", { hasText: peer }).first().click();
  await page.waitForSelector(".chat-head");
  await page.waitForTimeout(500);
}

async function openPreviewByHeader(page) {
  await page.locator(".chat-head .avatar").click();
  await page.waitForSelector('[data-testid="avatar-preview"]');
  await page.waitForTimeout(500);
}

async function openProfileMoments(page) {
  await page.locator('[data-testid="avatar-preview-moments"]').click();
  await page.waitForSelector(".moments-view.profile");
  await page.waitForTimeout(700);
}

async function profileTitle(page) {
  return (await page.locator(".moments-head-title h1").textContent())?.trim() ?? "";
}

async function isBackVisible(page) {
  return page.locator(".moments-back").isVisible();
}

const desktop = await login("林一", { width: 1440, height: 960 });
const page = desktop.page;

// 1. 聊天头部头像 → 预览里的「查看朋友圈」。
await openChat(page, "苏晚");
await openPreviewByHeader(page);
check(
  (await page.locator('[data-testid="avatar-preview-moments"]').count()) === 1,
  "friend avatar preview should show the moments action",
);
check(
  (await page.locator('[data-testid="avatar-preview-moments"]').innerText()).includes(
    "查看朋友圈",
  ),
  "moments action should be labelled 查看朋友圈",
);
await page.screenshot({ path: "shots/friend-moments-preview-action.png" });

// 2. 个人朋友圈：只显示苏晚的动态，隐藏范围切换 / 发布入口，桌面也有返回按钮。
await openProfileMoments(page);
check((await profileTitle(page)) === "苏晚 的朋友圈", "profile title should name the friend");
check(
  (await page.locator(".moments-profile-chip").innerText()).includes("好友"),
  "friend profile should show the 好友 chip",
);
check((await page.locator(".moments-scope-bar").count()) === 0, "profile should hide scope tabs");
check((await page.locator(".moments-publish").count()) === 0, "profile should hide publish");
check(await isBackVisible(page), "profile should expose a back button on desktop");
check(
  (await page.locator(".moments-back").getAttribute("aria-label")) === "返回聊天",
  "back label should return to chat",
);
const authors = await page.locator(".moment-author").allTextContents();
check(authors.length > 0, "profile should list the friend's moments");
check(
  authors.every((name) => name.trim() === "苏晚"),
  `profile should only contain 苏晚 moments, got ${JSON.stringify(authors)}`,
);
await page.screenshot({ path: "shots/friend-moments-profile.png" });

// 3. 返回聊天。
await page.locator(".moments-back").click();
await page.waitForTimeout(600);
check((await page.locator(".moments-view").count()) === 0, "back should leave the profile moments");
check(await page.locator(".chat-head").isVisible(), "back should return to the chat");

// 4. 从普通朋友圈点作者头像进入，返回普通朋友圈。
await page.getByRole("button", { name: /打开朋友圈/ }).click();
await page.waitForSelector(".moments-view:not(.profile)");
await page.waitForTimeout(900);
await page.locator(".moment-card > .avatar").first().click();
await page.waitForSelector('[data-testid="avatar-preview"]');
await page.waitForTimeout(400);
await openProfileMoments(page);
check(
  (await page.locator(".moments-back").getAttribute("aria-label")) === "返回朋友圈",
  "profile opened from moments should return to moments",
);
await page.locator(".moments-back").click();
await page.waitForSelector(".moments-view:not(.profile)");
await page.waitForTimeout(600);
check(
  (await page.locator(".moments-scope-bar").count()) === 1,
  "returning from profile should show the main moments feed",
);

// 5. 退出朋友圈，群头像没有朋友圈入口。
await openChat(page, "苏晚");
await openChat(page, "周末小分队");
await openPreviewByHeader(page);
check(
  (await page.locator('[data-testid="avatar-preview-moments"]').count()) === 0,
  "group avatar preview should not offer moments",
);
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// 6. 附近的人不是好友：只能看到公开动态的说明。
await page.getByRole("button", { name: "打开附近的人" }).click();
await page.waitForSelector(".nearby-view");
await page.waitForSelector(".nearby-person .avatar");
await page.locator(".nearby-person .avatar").first().click();
await page.waitForSelector('[data-testid="avatar-preview-moments"]');
const strangerName = (await page.locator(".avatar-preview-name").textContent())?.trim();
await openProfileMoments(page);
check(
  (await profileTitle(page)) === `${strangerName} 的朋友圈`,
  "stranger profile should name the near-by user",
);
check(
  (await page.locator(".moments-profile-chip").innerText()).includes("公开动态"),
  "stranger profile should show the public-only chip",
);
check(
  (await page.locator(".moments-empty p").innerText()).includes("看不到 TA 的朋友圈"),
  "stranger profile should explain that only public moments are visible",
);
check(
  (await page.locator(".moments-back").getAttribute("aria-label")) === "返回附近的人",
  "stranger profile should return to nearby",
);
await page.screenshot({ path: "shots/friend-moments-stranger.png" });
await page.locator(".moments-back").click();
await page.waitForTimeout(600);
check(
  await page.locator(".nearby-view").isVisible(),
  "stranger back should return to the nearby view",
);

// 7. 自己的头像：「我的朋友圈」。
await openChat(page, "苏晚");
await page.locator(".composer textarea").fill(`我的朋友圈入口 ${Date.now()}`);
await page.locator(".composer textarea").press("Enter");
await page.waitForTimeout(700);
await page.locator(".message-row.own .avatar").last().click();
await page.waitForSelector('[data-testid="avatar-preview-moments"]');
await openProfileMoments(page);
check((await profileTitle(page)) === "林一 的朋友圈", "self profile title");
check(
  (await page.locator(".moments-profile-chip").innerText()).includes("我的朋友圈"),
  "self profile chip",
);
await page.locator(".moments-back").click();
await page.waitForTimeout(600);

// 8. 手机 390px：预览里的入口可点，个人朋友圈不横向溢出。
const mobile = await login("林一", { width: 390, height: 844 }, true);
await openChat(mobile.page, "苏晚");
await openPreviewByHeader(mobile.page);
check(
  (await mobile.page.locator('[data-testid="avatar-preview-moments"]').count()) === 1,
  "mobile preview should show the moments action",
);
await mobile.page.screenshot({ path: "shots/friend-moments-mobile-preview.png" });
await openProfileMoments(mobile.page);
check((await profileTitle(mobile.page)) === "苏晚 的朋友圈", "mobile profile title");
check(
  (await mobile.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)) ===
    true,
  "mobile profile should not overflow horizontally",
);
check(await isBackVisible(mobile.page), "mobile profile should show the back button");
await mobile.page.screenshot({ path: "shots/friend-moments-mobile-profile.png" });
await mobile.page.locator(".moments-back").click();
await mobile.page.waitForTimeout(600);
check(
  await mobile.page.locator(".chat-head").isVisible(),
  "mobile back should return to the chat",
);
await mobile.context.close();

await desktop.context.close();
await browser.close();

const summary = { baseUrl: BASE_URL, failures, errors };
console.log(JSON.stringify(summary, null, 2));
if (failures.length || errors.length) process.exitCode = 1;
