// 封面大图审核页：把每款游戏的封面按 320×200 渲染，用于逐张比对辨识度。
import fs from "node:fs";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1500, height: 1100 }, deviceScaleFactor: 2 })).newPage();
await page.goto(base, { waitUntil: "networkidle" });
await page.waitForTimeout(600);
const card = page.getByRole("button", { name: /林一/ }).first();
if (await card.count()) {
  await card.click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(600);
}
const discover = page.getByRole("button", { name: "发现", exact: true });
if (await discover.count()) {
  await discover.first().click();
  await page.waitForTimeout(300);
}
await page.getByRole("button", { name: "打开小程序" }).first().click();
await page.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 15000 });
await page.waitForTimeout(800);

/* 在页面内克隆所有封面，放大到 320×200 排成网格，避免受列表布局高度影响。 */
await page.evaluate(() => {
  const covers = [...document.querySelectorAll(".mini-cover")];
  const wrap = document.createElement("div");
  wrap.id = "cover-review";
  wrap.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:#0b0d12;overflow:auto;padding:16px;display:grid;grid-template-columns:repeat(5,320px);gap:14px;align-content:start;justify-content:center";
  covers.forEach((c) => {
    const cell = document.createElement("div");
    cell.style.cssText = "width:320px;height:200px;border-radius:16px;overflow:hidden;position:relative";
    const clone = c.cloneNode(true);
    /* 注意：先记下 --cover-a/--cover-b 等自定义属性，cssText 整体覆盖会把它们清空，
       导致所有封面丢掉渐变底、露出页面黑底，误判成「配色发灰」。 */
    const vars = [...c.style].filter((k) => k.startsWith("--")).map((k) => [k, c.style.getPropertyValue(k)]);
    clone.style.cssText = "position:absolute;inset:0;width:320px;height:200px;border-radius:16px";
    vars.forEach(([k, v]) => clone.style.setProperty(k, v));
    cell.appendChild(clone);
    wrap.appendChild(cell);
  });
  document.body.appendChild(wrap);
});
await page.waitForTimeout(700);
const count = await page.locator("#cover-review .mini-cover").count();
console.log("covers:", count);
const el = await page.locator("#cover-review");
await el.screenshot({ path: "shots/covers-review.png" });
await browser.close();
