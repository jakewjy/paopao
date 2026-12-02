/** 验证外观切换：跟随系统 / 浅色 / 深色，刷新后保留。 */
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.locator(".me-button").click();
await page.waitForTimeout(700);

const state = () => page.evaluate(() => ({
  attr: document.documentElement.getAttribute("data-appearance"),
  stored: localStorage.getItem("paopao-appearance"),
  meta: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
}));

const log = { init: await state() };
await page.getByRole("radio", { name: "深色" }).click();
await page.waitForTimeout(350);
log.dark = await state();
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
log.afterReload = await state();
await page.locator(".me-button").click();
await page.waitForTimeout(500);
await page.getByRole("radio", { name: "浅色" }).click();
await page.waitForTimeout(350);
log.light = await state();
await page.getByRole("radio", { name: "跟随系统" }).click();
await page.waitForTimeout(350);
log.system = await state();
console.log(JSON.stringify({ log, errors }, null, 2));
await browser.close();
