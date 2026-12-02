/** 情侣模式：聊天 + 右侧空间。 */
import { chromium } from "playwright";
const dark = process.argv.includes("--dark");
const prefix = dark ? "shots/couple-dark" : "shots/couple-light";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
if (dark) await ctx.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
const page = await ctx.newPage();
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(800);
const couple = page.locator(".conversation", { hasText: "苏晚" }).first();
if (await couple.count()) {
  await couple.click();
} else {
  await page.locator(".conversation").first().click();
}
await page.waitForTimeout(900);
await page.screenshot({ path: `${prefix}.png` });
await browser.close();
