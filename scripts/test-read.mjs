import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const errors = [];

async function makePage(phone) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror ${phone}: ${error.message}`));
  await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(800);
  return { context, page };
}

const a = await makePage("13800000001");
const b = await makePage("13800000002");
await b.page.waitForTimeout(1200);

const before = await a.page.locator(".message-status").last().textContent().catch(() => null);
await a.page.screenshot({ path: "shots/08-read-before.png" });

await a.page.locator(".composer textarea").fill("测试一下：你看到这条消息了吗？");
await a.page.locator(".composer textarea").press("Enter");
await b.page.waitForSelector("text=测试一下：你看到这条消息了吗？", { timeout: 8000 });
await b.page.waitForTimeout(1200);

const after = await a.page.locator(".message-status").last().textContent().catch(() => null);
const duplicateCount = await a.page
  .locator(".message-text", { hasText: "测试一下：你看到这条消息了吗？" })
  .count();
const banner = await a.page.locator(".read-banner").textContent().catch(() => null);
await a.page.screenshot({ path: "shots/09-read-after.png" });

// Toggle read receipts off from the couple panel.
await a.page.locator('.couple-panel .switch').click();
await a.page.waitForTimeout(500);
const statusWhenOff = await a.page.locator(".message-status").count();
const bannerWhenOff = await a.page.locator(".read-banner").count();
await a.page.locator('.couple-panel .switch').click();
await a.page.waitForTimeout(400);

// Normal mode: no read status should be rendered.
await a.page.locator(".conversation", { hasText: "陈默" }).click();
await a.page.waitForTimeout(500);
await a.page.locator(".composer textarea").fill("周末几点？");
await a.page.locator(".composer textarea").press("Enter");
await a.page.waitForTimeout(900);
const normalStatus = await a.page.locator(".message-status").count();

console.log(JSON.stringify({ before, after, duplicateCount, banner, statusWhenOff, bannerWhenOff, normalStatus, errors }, null, 2));
await browser.close();
