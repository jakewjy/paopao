import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
for (const [tag, appearance, theme] of [["light", "light", "default"], ["dark", "dark", "graphite"]]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(([a, t]) => {
    localStorage.setItem("paopao-appearance", a);
    localStorage.setItem("paopao-theme", t);
  }, [appearance, theme]);
  await page.goto("http://127.0.0.1:8805", { waitUntil: "networkidle" });
  await page.locator(".demo-account", { hasText: "13800000001" }).first().click();
  await page.waitForSelector(".app-shell");
  await page.locator(".conversation-list .conversation", { hasText: "文件传输助手" }).first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `shots/review-${tag}.png` });
  const info = await page.evaluate(() => ({
    staticOpen: document.querySelectorAll('[data-testid="file-open-static"]').length,
    clickableOpen: document.querySelectorAll('[data-testid="file-open"]').length,
    placeholder: document.querySelector(".composer textarea")?.placeholder,
    cardHint: document.querySelector(".file-assistant-card li")?.textContent?.trim(),
  }));
  console.log(tag, JSON.stringify(info));
  await ctx.close();
}
await browser.close();
