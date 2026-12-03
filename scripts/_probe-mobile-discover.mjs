import { chromium } from "playwright";
const base = process.env.BASE_URL ?? "http://127.0.0.1:8788";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.goto(base, { waitUntil: "networkidle" });
await page.waitForTimeout(900);
const card = page.getByRole("button", { name: /林一/ }).first();
if (await card.count()) { await card.click(); await page.waitForSelector(".app-shell"); await page.waitForTimeout(800); }
await page.getByRole("button", { name: /^发现/ }).first().click();
await page.waitForTimeout(900);
const labels = await page.evaluate(() => [...document.querySelectorAll("[aria-label]")].map(b => b.getAttribute("aria-label")).filter(Boolean));
console.log(JSON.stringify([...new Set(labels)].slice(0, 50), null, 1));
await page.screenshot({ path: "shots/_probe-mobile-discover.png" });
await browser.close();
