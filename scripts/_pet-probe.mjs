import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1080, height: 800 }, deviceScaleFactor: 1 })).newPage();
await page.goto("http://127.0.0.1:8787", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
const info = await page.evaluate(() => {
  const bubble = document.querySelector('[class*="speech"]');
  const pet = document.querySelector('[class*="ai-pet"]');
  const rect = (el) => el ? el.getBoundingClientRect().toJSON() : null;
  return { bubble: rect(bubble), bubbleCls: bubble?.className, bubbleText: bubble?.textContent?.slice(0,40), pet: rect(pet), petCls: pet?.className };
});
console.log(JSON.stringify(info, null, 1));
await browser.close();
