// 小程序中心真实卡片截图：看列表里 96px 缩略图的实际观感。
import fs from "node:fs";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
fs.mkdirSync("shots", { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1340, height: 1080 }, deviceScaleFactor: 2 })).newPage();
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
await page.waitForTimeout(1000);

await page.mouse.move(5, 5);
  await page.waitForTimeout(200);
  await page.screenshot({ path: "shots/miniapps-hub.png" });

// 往下滚，把排行榜/更多游戏的车头也拍进来
await page.mouse.move(700, 600);
await page.mouse.wheel(0, 620);
await page.waitForTimeout(600);
await page.mouse.move(5, 5);
  await page.waitForTimeout(200);
  await page.screenshot({ path: "shots/miniapps-hub-2.png" });

console.log("shots ok");
await browser.close();
