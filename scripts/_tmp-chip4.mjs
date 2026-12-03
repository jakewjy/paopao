import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const out = "/Users/jakewang/WorkBuddy/2026-12-02-15-29-40/paopao/shots";

for (const [tag, appearance, theme] of [
  ["light-default", "light", "default"],
  ["dark-graphite", "dark", "graphite"],
]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  await page.addInitScript(([a, t]) => {
    window.localStorage.setItem("paopao-appearance", a);
    window.localStorage.setItem("paopao-theme", t);
  }, [appearance, theme]);
  await page.goto("http://127.0.0.1:8805", { waitUntil: "networkidle" });
  await page.locator(".demo-account", { hasText: "13800000001" }).first().click();
  await page.waitForSelector(".app-shell");
  await page.locator(".conversation-list .conversation", { hasText: "文件传输助手" }).first().click();
  await page.waitForTimeout(700);
  const rows = page.locator(".message-row.own");
  const n = await rows.count();
  for (let i = Math.max(0, n - 3); i < n; i++) {
    await rows.nth(i).locator(".message-bubble").screenshot({ path: `${out}/chip4-${tag}-${i}.png` });
  }
  console.log(tag, "rows", n);
  await ctx.close();
}
await browser.close();
