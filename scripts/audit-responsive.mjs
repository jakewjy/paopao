/** 检查常见宽度下是否横向溢出、弹窗是否可用。 */
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const widths = [1440, 1180, 1024, 900, 768, 430, 390, 360];
const out = [];
for (const width of widths) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
  const loginOverflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(600);
  const listOverflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    sidebar: document.querySelector(".sidebar")?.getBoundingClientRect().width,
    shell: document.querySelector(".app-shell")?.getBoundingClientRect().width,
  }));
  await page.locator(".conversation").first().click();
  await page.waitForTimeout(500);
  const chatOverflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    chat: document.querySelector(".chat")?.getBoundingClientRect().toJSON(),
  }));
  out.push({ width, loginOverflow, listOverflow, chatOverflow });
  await page.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
