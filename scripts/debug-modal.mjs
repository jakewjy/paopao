import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator('input[inputmode="tel"]').fill("13800000001");
await page.locator('input[inputmode="numeric"]').fill("123456");
await page.getByRole("button", { name: /进入泡泡/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(500);
await page.locator(".conversation", { hasText: "周末小分队" }).click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "更多" }).click();
await page.getByRole("button", { name: "群信息", exact: true }).click();
await page.waitForTimeout(1000);
const info = await page.evaluate(() => {
  const out = {};
  for (const sel of [".app-shell", ".modal-overlay", ".modal-card", ".group-info-head", ".chat"]) {
    const el = document.querySelector(sel);
    if (!el) { out[sel] = null; continue; }
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    out[sel] = { rect: { x: r.x, y: r.y, w: r.width, h: r.height }, z: cs.zIndex, pos: cs.position, opacity: cs.opacity, bg: cs.backgroundColor, filter: cs.filter, transform: cs.transform, overflow: cs.overflow, display: cs.display };
  }
  const center = document.elementFromPoint(720, 480);
  out.atCenter = center ? { tag: center.tagName, cls: center.className } : null;
  return out;
});
console.log(JSON.stringify(info, null, 2));
await page.screenshot({ path: "shots/19-modal-debug.png" });
await browser.close();
