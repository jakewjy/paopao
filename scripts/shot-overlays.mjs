/** 浮层走查：图片查看器、通话、toast。 */
import { chromium } from "playwright";
const dark = process.argv.includes("--dark");
const prefix = dark ? "shots/overlay-dark" : "shots/overlay-light";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
if (dark) await ctx.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(900);
// 打开一张图片
const img = page.locator(".image-message img, .message-bubble.media-bubble img").first();
if (await img.count()) {
  await img.click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${prefix}-lightbox.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
}
// 语音通话（对方离线时也会出现拨号浮层）
await page.getByRole("button", { name: "语音通话" }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: `${prefix}-call.png` });
console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
