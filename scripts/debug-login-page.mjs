import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
await page.goto("http://127.0.0.1:18888", { waitUntil: "networkidle" });
await page.waitForTimeout(1000);
console.log(await page.locator("body").innerText());
console.log(await page.getByRole("button").allTextContents());
await page.screenshot({ path: "shots/debug-login.png" });
await browser.close();
