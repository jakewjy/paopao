/** 深色模式全屏体检：各主要页面里是否还有大面积浅色底。 */
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
await ctx.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
const page = await ctx.newPage();
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(700);

const scan = () => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.1) continue;
    const m = cs.backgroundColor.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) continue;
    const [r, g, b] = [+m[1], +m[2], +m[3]];
    const a = m[4] === undefined ? 1 : +m[4];
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const rect = el.getBoundingClientRect();
    if (a > 0.5 && lum > 0.75 && rect.width * rect.height > 5000) {
      out.push(`${el.tagName}.${String(el.className).slice(0, 40)} ${cs.backgroundColor} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
    }
  }
  return [...new Set(out)].slice(0, 25);
});
const r = {};
await page.getByRole("button", { name: /打开附近的人/ }).click();
await page.waitForTimeout(800);
r.nearby = await scan();
await page.getByRole("button", { name: /关闭|返回/ }).first().click().catch(()=>{});
await page.waitForTimeout(400);
await page.locator(".reminder-bell").click();
await page.waitForTimeout(700);
r.reminders = await scan();
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
await page.getByRole("button", { name: "添加好友" }).first().click();
await page.waitForTimeout(500);
r.addFriend = await scan();
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.getByRole("button", { name: "表情包" }).click();
await page.waitForTimeout(500);
r.stickers = await scan();
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.getByRole("button", { name: /打开朋友圈/ }).click();
await page.waitForTimeout(800);
r.moments = await scan();
console.log(JSON.stringify(r, null, 1));
await browser.close();
