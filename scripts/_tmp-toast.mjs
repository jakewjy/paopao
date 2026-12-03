import { chromium } from "playwright";
import { writeFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = mkdtempSync(path.join(os.tmpdir(), "toast-"));
const p = path.join(tmp, "x.exe");
writeFileSync(p, Buffer.from("MZ"));
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
await page.goto("http://127.0.0.1:8805", { waitUntil: "networkidle" });
await page.locator(".demo-account", { hasText: "13800000001" }).first().click();
await page.waitForSelector(".app-shell");
await page.locator(".conversation-list .conversation", { hasText: "文件传输助手" }).first().click();
await page.waitForTimeout(800);
await page.evaluate(() => {
  window.__toasts = [];
  new MutationObserver(() => {
    document.querySelectorAll(".toast").forEach((el) => {
      const t = (el.textContent ?? "").trim();
      if (t && window.__toasts[window.__toasts.length - 1] !== t) window.__toasts.push(t);
    });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
});
await page.setInputFiles('[data-testid="file-input"]', [p]);
await page.waitForTimeout(2500);
console.log(JSON.stringify(await page.evaluate(() => window.__toasts), null, 2));
await browser.close();
