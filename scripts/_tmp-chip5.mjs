import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
for (const [tag, appearance, theme] of [["light","light","default"],["dark","dark","graphite"]]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(([a,t]) => {
    localStorage.setItem("paopao-appearance", a);
    localStorage.setItem("paopao-theme", t);
  }, [appearance, theme]);
  await page.goto("http://127.0.0.1:8805", { waitUntil: "networkidle" });
  await page.locator(".demo-account", { hasText: "13800000001" }).first().click();
  await page.waitForSelector(".app-shell");
  await page.locator(".conversation-list .conversation", { hasText: "文件传输助手" }).first().click();
  await page.waitForTimeout(600);
  const info = await page.evaluate(() => {
    const el = [...document.querySelectorAll(".file-warn")].pop();
    const cs = getComputedStyle(el);
    const before = getComputedStyle(el, "::before");
    const bubble = el.closest(".message-bubble");
    return {
      text: el.textContent, color: cs.color, bg: cs.backgroundColor,
      fontSize: cs.fontSize, width: el.getBoundingClientRect().width,
      beforeContent: before.content, beforeColor: before.color, beforeWidth: before.width,
      bubbleColor: getComputedStyle(bubble).color, bubbleBg: getComputedStyle(bubble).backgroundColor,
    };
  });
  console.log(tag, JSON.stringify(info, null, 1));
  await ctx.close();
}
await browser.close();
