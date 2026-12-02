/** 深色模式体检：找出仍然是大面积浅色块的元素。 */
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
await ctx.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
const page = await ctx.newPage();
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(800);

const scan = () => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.1) continue;
    const bg = cs.backgroundColor;
    const m = bg.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) continue;
    const [r, g, b] = [+m[1], +m[2], +m[3]];
    const a = m[4] === undefined ? 1 : +m[4];
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const rect = el.getBoundingClientRect();
    if (a > 0.5 && lum > 0.78 && rect.width * rect.height > 4000) {
      out.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), bg, w: Math.round(rect.width), h: Math.round(rect.height) });
    }
  }
  return out.slice(0, 40);
});

const results = { chat: await scan() };
await page.getByRole("button", { name: /打开朋友圈/ }).click();
await page.waitForTimeout(900);
results.moments = await scan();
await page.locator(".moments-view .close, .moments-view button[aria-label='关闭']").first().click().catch(()=>{});
await page.waitForTimeout(400);
await page.locator(".me-button").click();
await page.waitForTimeout(700);
results.settings = await scan();
console.log(JSON.stringify(results, null, 1));
await browser.close();
