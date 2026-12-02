import assert from "node:assert/strict";
import { chromium } from "playwright";

// 先启动独立测试服务器，避免污染开发库：
// PORT=8790 DB_PATH=.data/recall-ui-test.db node server/src/index.ts
const base = process.env.BASE ?? "http://127.0.0.1:8790";
const browser = await chromium.launch({ headless: true });
const errors = [];

async function pageFor(demoIndex) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").nth(demoIndex).click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(500);
  return page;
}

async function openConversation(page, name) {
  const conversation = page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
  await conversation.click();
  await page.waitForTimeout(350);
}

const a = await pageFor(0); // 林一
const b = await pageFor(1); // 苏晚
await openConversation(a, "苏晚");
await openConversation(b, "林一");

const text = `撤回测试 ${Date.now()}`;
await a.locator(".composer textarea").fill(text);
await a.locator(".composer textarea").press("Enter");
await b.locator(".message-text", { hasText: text }).first().waitFor({ timeout: 5000 });
console.log("消息已送达双方");

const ownRow = a.locator(".message-row.own").last();
const messageId = await ownRow.getAttribute("data-message-id");
assert.ok(messageId, "own message should have a server id");
await ownRow.click({ button: "right" });
await a.waitForSelector('[data-testid="message-menu"]');
await a.waitForTimeout(600);
await a.screenshot({ path: "shots/recall-menu.png" });

await a.getByRole("menuitem", { name: "撤回" }).click();
const aTombstoneRow = a.locator(`[data-recalled-message-id="${messageId}"]`);
const bTombstoneRow = b.locator(`[data-recalled-message-id="${messageId}"]`);
await aTombstoneRow.waitFor({ timeout: 5000 });
await bTombstoneRow.waitFor({ timeout: 5000 });

const aTombstone = await aTombstoneRow.innerText();
const bTombstone = await bTombstoneRow.innerText();
assert.match(aTombstone, /撤回一条消息/);
assert.match(bTombstone, /撤回一条消息/);
await a.waitForFunction((value) => !document.body.innerText.includes(value), text);
await b.waitForFunction((value) => !document.body.innerText.includes(value), text);

const aPreview = await a.locator(".conversation.active .conversation-preview").innerText();
const bPreview = await b.locator(".conversation.active .conversation-preview").innerText();
assert.match(aPreview, /撤回一条消息/);
assert.match(bPreview, /撤回一条消息/);

await a.screenshot({ path: "shots/recall-a.png" });
await b.screenshot({ path: "shots/recall-b.png" });

// 刷新后从服务端历史恢复墓碑，而不是恢复原文。
await a.reload({ waitUntil: "networkidle" });
await a.waitForSelector(".app-shell");
await openConversation(a, "苏晚");
await a.locator(`[data-recalled-message-id="${messageId}"]`).waitFor({ timeout: 5000 });
assert.equal(await a.getByText(text, { exact: true }).count(), 0);
assert.match(
  await a.locator(".conversation.active .conversation-preview").innerText(),
  /撤回一条消息/,
);

console.log(JSON.stringify({ aTombstone, bTombstone, aPreview, bPreview, errors }, null, 2));
await browser.close();
