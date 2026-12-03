// 暗色模式下的 hero 校验（暗色本就用石墨底，确认与亮色一致、无彩色残留）。
import fs from "node:fs";
import { chromium } from "playwright";
const base = process.env.BASE_URL ?? "http://127.0.0.1:8788";
fs.mkdirSync("shots/hub-check", { recursive: true });
const browser = await chromium.launch({ headless: true });
for (const [name, w, h, mobile] of [["dark-1440", 1440, 900, false], ["dark-390", 390, 844, true]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: "dark", deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const demo = page.getByRole("button", { name: /林一/ }).first();
  if (await demo.count()) { await demo.click(); await page.waitForSelector(".app-shell"); await page.waitForTimeout(700); }
  if (!(await page.locator('[aria-label="打开小程序"]:visible').first().count())) {
    const d = page.getByRole("button", { name: /^发现/ }).first();
    if (await d.count()) { await d.click(); await page.waitForTimeout(700); }
  }
  await page.locator('[aria-label="打开小程序"]:visible').first().click();
  await page.waitForSelector('[data-testid="miniapps-hub"]');
  await page.waitForTimeout(900);
  const info = await page.evaluate(() => ({
    resolved: document.documentElement.dataset.resolvedAppearance,
    skin: document.documentElement.dataset.skin ?? null,
    heroBg: getComputedStyle(document.querySelector(".mini-hero")).backgroundImage,
    hScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));
  console.log(name, JSON.stringify(info));
  await page.screenshot({ path: `shots/hub-check/${name}.png` });
  await ctx.close();
}
await browser.close();
