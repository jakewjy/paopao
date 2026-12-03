import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto("http://127.0.0.1:8787", { waitUntil: "networkidle" });
await page.waitForTimeout(900);
const card = page.getByRole("button", { name: /林一/ }).first();
if (await card.count()) { await card.click(); await page.waitForTimeout(1200); }
await page.waitForSelector(".app-shell");
await page.screenshot({ path: "/tmp/m0.png" });
console.log("visible texts:", (await page.locator("body").innerText()).replace(/\n+/g, " | ").slice(0, 600));
console.log("--- tabs:", await page.locator(".mobile-nav button, .dock button, nav button, [role=tab]").allInnerTexts());
console.log("--- 小程序 nodes:", await page.locator("text=小程序").count());
await browser.close();
