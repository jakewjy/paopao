import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 960 } })).newPage();
await page.goto("https://paopao0515.com", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
console.log("url:", page.url());
console.log("buttons:", await page.locator("button").allInnerTexts().then((a) => a.slice(0, 20)));
await page.screenshot({ path: "/tmp/live-login.png" });
await browser.close();
