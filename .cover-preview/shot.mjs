import { chromium } from "playwright";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 2 });
await page.goto("file://" + process.cwd() + "/.cover-preview/index.html");
await page.waitForTimeout(600);
await page.screenshot({ path: ".cover-preview/covers.png", fullPage: true });
await browser.close();
console.log("ok");
