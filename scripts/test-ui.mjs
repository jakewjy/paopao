import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8787";

const browser = await chromium.launch({ headless: true });
const errors = [];
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(`desktop: ${error.message}`));
await page.goto(`${base}/`, { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(600);

// 添加好友入口：侧栏头部现在是独立的「添加好友」icon-btn（原 sidebar-title-row .icon-btn 已变）。
await page.getByRole("button", { name: "添加好友" }).click();
// 添加好友弹窗现在同时含群邀请码输入框，手机号框用 placeholder 精确定位。
await page.getByPlaceholder("输入对方的手机号").fill("13800000003");
await page.getByRole("button", { name: "查找" }).click();
await page.waitForSelector(".found-user");
await page.screenshot({ path: "shots/10-add-friend.png" });
await page.getByRole("button", { name: /开始聊天/ }).click();
await page.waitForTimeout(700);
const activeName = await page.locator(".chat-name").textContent();

const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const m = await mobile.newPage();
m.on("pageerror", (error) => errors.push(`mobile: ${error.message}`));
await m.goto(`${base}/`, { waitUntil: "networkidle" });
await m.locator(".demo-account").first().click();
await m.waitForSelector(".sidebar");
await m.locator(".conversation", { hasText: "苏晚" }).click();
await m.waitForTimeout(600);
// exact: true —— 模糊匹配会同时命中 composer 的「更多功能」（composer-plus）导致 strict violation。
await m.getByRole("button", { name: "更多", exact: true }).click();
await m.getByRole("button", { name: "我们的空间" }).click();
await m.waitForSelector(".drawer .couple-panel");
await m.waitForTimeout(400);
await m.screenshot({ path: "shots/11-mobile-couple-drawer.png" });

console.log(JSON.stringify({ activeName, errors }, null, 2));
await browser.close();
