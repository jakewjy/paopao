/** 手机尺寸走查：登录、会话、聊天、设置、朋友圈。 */
import { chromium, devices } from "playwright";
const dark = process.argv.includes("--dark");
const prefix = dark ? "shots/mobile-dark" : "shots/mobile-light";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 3 });
if (dark) await ctx.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.waitForTimeout(500);
await page.screenshot({ path: `${prefix}-login.png` });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(900);
await page.screenshot({ path: `${prefix}-list.png` });
await page.locator(".conversation").first().click();
await page.waitForTimeout(700);
await page.screenshot({ path: `${prefix}-chat.png` });
await page.locator(".chat-head .icon-btn.mobile-only").click();
await page.waitForTimeout(500);
// 设置：手机的“我的”入口在底部标签栏
await page.locator('.sidebar-tab[data-tab="me"]').click();
await page.waitForTimeout(400);
const me = page.locator(".me-button");
if (await me.count()) {
  await me.click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${prefix}-settings.png` });
}
console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
