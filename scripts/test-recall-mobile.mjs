import assert from "node:assert/strict";
import { chromium } from "playwright";

// 先启动独立测试服务器，避免污染开发库：
// PORT=8790 DB_PATH=.data/recall-ui-test.db node server/src/index.ts
const base = process.env.BASE ?? "http://127.0.0.1:8790";
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  hasTouch: true,
  isMobile: true,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});
await page.goto(base, { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(500);

await page
  .locator(".conversation")
  .filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) })
  .first()
  .click();
await page.waitForTimeout(350);

const text = `移动端长按撤回 ${Date.now()}`;
await page.locator(".composer textarea").fill(text);
await page.locator(".composer textarea").press("Enter");
await page.waitForSelector(`.message-row.own:has-text("${text}")`, { timeout: 5000 });
const row = page.locator(".message-row.own").last();
const messageId = await row.getAttribute("data-message-id");
assert.ok(messageId);
const box = await row.boundingBox();
assert.ok(box);
const point = {
  pointerType: "touch",
  pointerId: 1,
  isPrimary: true,
  button: 0,
  buttons: 1,
  clientX: box.x + box.width / 2,
  clientY: box.y + box.height / 2,
};
await row.dispatchEvent("pointerdown", point);
await page.waitForTimeout(650);
await row.dispatchEvent("pointerup", { ...point, buttons: 0 });
await page.waitForSelector('[data-testid="message-menu"]', { timeout: 3000 });
await page.screenshot({ path: "shots/recall-mobile-menu.png" });
await page.getByRole("menuitem", { name: "撤回" }).click();
const tombstone = page.locator(`[data-recalled-message-id="${messageId}"]`);
await tombstone.waitFor({ timeout: 5000 });
assert.match(await tombstone.innerText(), /撤回一条消息/);
await page.screenshot({ path: "shots/recall-mobile.png" });
console.log(JSON.stringify({ messageId, tombstone: await tombstone.innerText(), errors }, null, 2));
await browser.close();
