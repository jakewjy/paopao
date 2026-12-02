/** 审核员视角：审核工作台。 */
import { chromium } from "playwright";
const dark = process.argv.includes("--dark");
const prefix = dark ? "shots/admin-dark" : "shots/admin-light";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
if (dark) await ctx.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator(".demo-account").nth(3).click();
await page.waitForSelector(".app-shell");
await page.waitForSelector("[data-testid=\"admin-workbench\"]", { state: "visible", timeout: 20000 });
await page.waitForTimeout(900);
await page.screenshot({ path: `${prefix}.png` });
console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
