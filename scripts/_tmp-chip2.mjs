import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.localStorage.setItem("paopao-appearance", "dark");
  window.localStorage.setItem("paopao-theme", "graphite");
});
await page.goto("http://127.0.0.1:8805", { waitUntil: "networkidle" });
await page.locator(".demo-account", { hasText: "13800000001" }).first().click();
await page.waitForSelector(".app-shell");
await page.locator(".conversation-list .conversation", { hasText: "文件传输助手" }).first().click();
await page.waitForTimeout(800);
console.log(await page.evaluate(() => {
  const chip = document.querySelector(".message-row.own .file-warn");
  const bub = chip.closest(".message-bubble");
  return { chip: getComputedStyle(chip).color, chipBg: getComputedStyle(chip).backgroundColor, bub: getComputedStyle(bub).backgroundColor };
}));
await browser.close();
