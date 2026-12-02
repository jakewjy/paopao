import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
const before = await page.evaluate(() => document.documentElement.getAttribute("data-appearance"));
await page.locator(".auth-appearance").click();
await page.waitForTimeout(300);
const after = await page.evaluate(() => ({
  attr: document.documentElement.getAttribute("data-appearance"),
  stored: localStorage.getItem("paopao-appearance"),
}));
await page.screenshot({ path: "shots/login-toggled-dark.png" });
console.log(JSON.stringify({ before, after, errors }, null, 2));
await browser.close();
