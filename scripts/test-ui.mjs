import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const errors = [];
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(`desktop: ${error.message}`));
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.getByRole("button", { name: /进入泡泡/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(600);

await page.locator(".sidebar-title-row .icon-btn").click();
await page.locator(".modal-card input").fill("13800000003");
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
await m.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await m.getByRole("button", { name: /进入泡泡/ }).click();
await m.waitForSelector(".sidebar");
await m.locator(".conversation", { hasText: "苏晚" }).click();
await m.waitForTimeout(600);
await m.getByRole("button", { name: "更多" }).click();
await m.getByRole("button", { name: "我们的空间" }).click();
await m.waitForSelector(".drawer .couple-panel");
await m.waitForTimeout(400);
await m.screenshot({ path: "shots/11-mobile-couple-drawer.png" });

console.log(JSON.stringify({ activeName, errors }, null, 2));
await browser.close();
