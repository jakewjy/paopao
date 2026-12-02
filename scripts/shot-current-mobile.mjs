import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
await page.goto("http://127.0.0.1:18888", { waitUntil: "networkidle" });
await page.locator('input[inputmode="tel"]').fill("13800000001");
await page.locator('input[inputmode="numeric"]').fill("123456");
await page.getByRole("button", { name: /进入/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(700);
await page.locator(".conversation").filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) }).first().click();
await page.waitForTimeout(500);
await page.screenshot({ path: "shots/41-current-mobile-chat.png" });
const composer = await page.locator(".composer").boundingBox();
const buttons = await page.locator(".composer > button").count();
const overflow = await page.evaluate(() => {
  const c = document.querySelector(".composer");
  return c ? c.scrollWidth > c.clientWidth : null;
});
await page.getByRole("button", { name: "表情" }).click();
await page.waitForTimeout(400);
if (await page.getByRole("tab", { name: /表情包/ }).count()) {
  await page.getByRole("tab", { name: /表情包/ }).click();
}
await page.waitForTimeout(300);
await page.screenshot({ path: "shots/42-current-mobile-sticker.png" });
console.log(JSON.stringify({ composer, buttons, overflow }, null, 2));
await browser.close();
