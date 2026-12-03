import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1080, height: 800 }, deviceScaleFactor: 1 })).newPage();
await page.goto("http://127.0.0.1:8787", { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
const info = await page.evaluate(() => {
  const hits = [...document.querySelectorAll("[class*=pet]")].slice(0, 30).map((el) => ({
    cls: el.className.toString().slice(0, 70),
    r: (({x,y,width,height}) => ({x:Math.round(x),y:Math.round(y),w:Math.round(width),h:Math.round(height)}))(el.getBoundingClientRect()),
  }));
  return { hits, bodyStart: document.body.innerText.slice(0, 60) };
});
console.log(JSON.stringify(info, null, 1));
await browser.close();
