import assert from "node:assert/strict";
import { chromium } from "playwright";

/**
 * P1 前端回归（Phase 1）：
 * 引用回复 / Reaction / 编辑 / 收藏 / 仅自己删除 / 手机端长按菜单。
 *
 * 需要独立数据库的服务器：
 *   PORT=8840 DB_PATH=.data/p1-ui-test.db node server/src/index.ts
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" BASE=http://127.0.0.1:8840 \
 *     node scripts/test-p1-ui.mjs
 */
const base = process.env.BASE ?? "http://127.0.0.1:8840";
const browser = await chromium.launch({ headless: true });
const errors = [];

function watch(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/WebSocket|Failed to load resource|net::ERR/i.test(message.text())) return;
    errors.push(`${label} console: ${message.text()}`);
  });
}

async function login(index, peer, label, options = {}) {
  const context = await browser.newContext({
    viewport: options.mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    deviceScaleFactor: 2,
    hasTouch: Boolean(options.mobile),
    isMobile: Boolean(options.mobile),
  });
  const page = await context.newPage();
  watch(page, label);
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForSelector(".demo-account");
  await page.locator(".demo-account").nth(index).click();
  await page.waitForSelector(".app-shell");
  await page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peer }) })
    .first()
    .click();
  await page.waitForTimeout(500);
  return page;
}

const a = await login(0, "苏晚", "A");
const b = await login(1, "林一", "B");

const baseline = `P1 基线 ${Date.now()}`;
await a.locator(".composer textarea").fill(baseline);
await a.locator(".composer textarea").press("Enter");
const aBaseline = a.locator(".message-row").filter({ has: a.locator(".message-text", { hasText: baseline }) }).last();
const bBaseline = b.locator(".message-row").filter({ has: b.locator(".message-text", { hasText: baseline }) }).last();
await bBaseline.waitFor({ timeout: 8000 });

// B 先发一条，供 A 引用（确保是「对方消息」）
const targetText = `引用目标 ${Date.now()}`;
await b.locator(".composer textarea").fill(targetText);
await b.locator(".composer textarea").press("Enter");
const aTarget = a.locator(".message-row").filter({ has: a.locator(".message-text", { hasText: targetText }) }).last();
await aTarget.waitFor({ timeout: 8000 });

// 1) 引用对方的消息
await aTarget.click({ button: "right" });
await a.waitForSelector('[data-testid="message-menu"]');
const otherMenu = (await a.locator('[data-testid="message-menu"]').innerText()).replace(/\s+/g, " ");
assert.ok(otherMenu.includes("引用"), "对方消息菜单里应该有引用");
assert.ok(!otherMenu.includes("编辑"), "对方消息不能编辑");
assert.ok(!otherMenu.includes("撤回"), "对方消息不能撤回");
await a.screenshot({ path: "shots/p1-other-menu.png" });
await a.getByRole("menuitem", { name: "引用" }).click();
assert.match((await a.locator('[data-testid="composer-reply"]').innerText()), new RegExp(targetText.slice(0, 6)));
const quoted = `引用回复 ${Date.now()}`;
await a.locator(".composer textarea").fill(quoted);
await a.locator(".composer textarea").press("Enter");
await b.locator(".message-reply-ref", { hasText: targetText }).last().waitFor({ timeout: 8000 });
assert.equal(await b.locator(".message-reply-ref").count() > 0, true);
await b.screenshot({ path: "shots/p1-quote.png" });

// 2) 编辑自己的消息
await aBaseline.click({ button: "right" });
await a.getByRole("menuitem", { name: "编辑" }).click();
await a.waitForSelector('[data-testid="message-edit-input"]');
const edited = `${baseline}（已编辑）`;
await a.locator('[data-testid="message-edit-input"]').fill(edited);
await a.locator('[data-testid="message-edit-save"]').click();
await b.locator(".message-text", { hasText: edited }).waitFor({ timeout: 8000 });
assert.equal(await b.locator(".message-edited").count() > 0, true);
await b.screenshot({ path: "shots/p1-edited.png" });

// 3) Reaction：B 给 A 的消息点 👍，A 看到；再点一次取消
const bEdited = b.locator(".message-row").filter({ has: b.locator(".message-text", { hasText: edited }) }).last();
await bEdited.click({ button: "right" });
await b.waitForSelector('[data-testid="message-menu"]');
await b.locator(".message-menu-emoji-btn").first().click();
const aEdited = a.locator(".message-row").filter({ has: a.locator(".message-text", { hasText: edited }) }).last();
await aEdited.locator(".message-reaction").first().waitFor({ timeout: 8000 });
assert.equal(await aEdited.locator(".message-reaction").count(), 1);
// B 是回应的人，再点自己的胶囊即取消；A 侧同步消失。
await bEdited.locator(".message-reaction").first().click();
await a.waitForTimeout(900);
assert.equal(await aEdited.locator(".message-reaction").count(), 0);

// 4) 收藏 / 取消收藏
await bEdited.click({ button: "right" });
await b.getByRole("menuitem", { name: "收藏" }).click();
await b.locator(".toast", { hasText: "已收藏" }).waitFor({ timeout: 5000 });
await bEdited.click({ button: "right" });
await b.getByRole("menuitem", { name: "取消收藏" }).click();
await b.locator(".toast", { hasText: "已取消收藏" }).waitFor({ timeout: 5000 });

// 5) 仅自己删除：B 看不到，A 还在
await bBaseline.click({ button: "right" });
b.once("dialog", (dialog) => dialog.accept());
await b.getByRole("menuitem", { name: "仅自己删除" }).click();
await b.waitForTimeout(800);
assert.equal(await b.locator(".message-text", { hasText: baseline }).count(), 0);
assert.equal(await a.locator(".message-text", { hasText: baseline }).count(), 1);
assert.match(await b.locator(".toast").last().innerText(), /已从本机删除/);

// 6) 手机端长按对方消息也能出菜单
const mobile = await login(0, "苏晚", "mobile", { mobile: true });
const mobileRow = mobile.locator(".message-row.other").first();
const box = await mobileRow.boundingBox();
assert.ok(box, "手机端没有消息气泡");
await mobileRow.dispatchEvent("pointerdown", {
  pointerType: "touch",
  pointerId: 1,
  isPrimary: true,
  clientX: box.x + 20,
  clientY: box.y + 20,
  bubbles: true,
});
await mobile.waitForTimeout(700);
await mobileRow.dispatchEvent("pointerup", {
  pointerType: "touch",
  pointerId: 1,
  isPrimary: true,
  clientX: box.x + 20,
  clientY: box.y + 20,
  bubbles: true,
});
await mobile.waitForSelector('[data-testid="message-menu"]', { timeout: 3000 });
await mobile.screenshot({ path: "shots/p1-mobile-menu.png" });

assert.equal(errors.length, 0, errors.join("\n"));
console.log("OK P1 前端：引用 / Reaction / 编辑 / 收藏 / 仅自己删除 / 手机长按 全部通过");
await browser.close();
