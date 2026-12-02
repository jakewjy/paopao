import assert from "node:assert/strict";
import { chromium } from "playwright";

/**
 * 聊天记录翻页回归：
 *  - 打开会话先加载最近 100 条（不是以前的 50 条）；
 *  - 顶部「查看更早的消息」能继续往前翻，滚到顶部也会自动翻；
 *  - 翻页时视野不跳回顶部，翻到最早一页后入口消失、显示开场提示。
 *
 * 需要独立数据库的服务器（脚本会往库里补 220 条消息）：
 *   PORT=8796 DB_PATH=.data/history-paging-test.db node server/src/index.ts
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" BASE=http://127.0.0.1:8796 \
 *     node scripts/test-chat-history.mjs
 */

const base = process.env.BASE ?? "http://127.0.0.1:8796";
const SEEDED_MESSAGES = 220;
const TOTAL_MESSAGES = 4 + SEEDED_MESSAGES;
const PAGE_SIZE = 100;

async function jsonFetch(pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, options);
  const body = await response.json().catch(() => null);
  assert.equal(response.status, 200, `${pathname} -> ${response.status}`);
  return body;
}

async function seedHistory() {
  const { token } = await jsonFetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "13800000001", code: "123456" }),
  });
  const bootstrap = await jsonFetch("/api/bootstrap", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const couple = bootstrap.conversations.find((item) => item.isPartner);
  assert.ok(couple, "演示账号应该有一对情侣会话");
  const path = `/api/conversations/${couple.id}/messages`;

  // 演示数据自带 4 条，补到 224 条，跨过「一页 100 条」的边界。
  for (let seq = 5; seq <= TOTAL_MESSAGES; seq += 1) {
    await jsonFetch(path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        content: `历史补页 ${seq}`,
        clientMsgId: `history-page-${seq}`,
      }),
    });
  }
  return couple.id;
}

await seedHistory();
const browser = await chromium.launch({ headless: true });
const errors = [];

function watch(page) {
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/WebSocket|Failed to load resource|net::ERR/i.test(message.text())) return;
    errors.push(`console: ${message.text()}`);
  });
}

async function openCoupleChat(page) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").nth(0).click();
  await page.waitForSelector(".app-shell");
  await page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) })
    .first()
    .click();
  await page.waitForSelector(".message-row");
}

const rowCount = () =>
  document.querySelectorAll(".message-row:not(.typing-row)").length;

const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const page = await context.newPage();
watch(page);
await openCoupleChat(page);

// 1. 首屏加载最近 100 条，而不是原来的 50 条。
await page.waitForFunction(
  (expected) =>
    document.querySelectorAll(".message-row:not(.typing-row)").length === expected,
  PAGE_SIZE,
  { timeout: 15_000 },
);
assert.equal(await page.evaluate(rowCount), PAGE_SIZE);
assert.equal(
  await page.locator(".message-text").last().textContent(),
  `历史补页 ${TOTAL_MESSAGES}`,
  "首屏应该是最新的一页",
);

const moreButton = page.locator(".history-more button");
await moreButton.waitFor();
assert.match((await moreButton.textContent()) ?? "", /查看更早的消息/);

// 2. 点顶部入口：先记下滚动位置，翻页后不能跳回顶部。
await page.evaluate(() =>
  document.querySelector(".history-more button")?.click(),
);
await page.waitForFunction(
  (expected) =>
    document.querySelectorAll(".message-row:not(.typing-row)").length === expected,
  PAGE_SIZE * 2,
  { timeout: 15_000 },
);
const scrollAfterButton = await page.evaluate(
  () => document.querySelector(".message-scroll")?.scrollTop ?? 0,
);
assert.ok(scrollAfterButton > 100, "翻页后视野应该保持在原处");

// 3. 滚到顶部自动翻最后一页（还剩 24 条），入口消失并露出开场提示。
await page.evaluate(() => {
  const node = document.querySelector(".message-scroll");
  if (!node) return;
  node.scrollTop = 0;
  node.dispatchEvent(new Event("scroll"));
});
await page.waitForFunction(
  (expected) =>
    document.querySelectorAll(".message-row:not(.typing-row)").length === expected,
  TOTAL_MESSAGES,
  { timeout: 15_000 },
);
await page.waitForFunction(
  () => !document.querySelector(".history-more button"),
  undefined,
  { timeout: 5_000 },
);
assert.equal(
  await page.locator(".message-text").first().textContent(),
  "晚晚，今天下班一起吃饭吗？",
  "翻到底后能看到最早的一条",
);
assert.match(
  (await page.locator(".chat-day").textContent()) ?? "",
  /你们的故事从一句晚安开始/,
);
const scrollAfterAuto = await page.evaluate(
  () => document.querySelector(".message-scroll")?.scrollTop ?? 0,
);
assert.ok(scrollAfterAuto > 100, "自动翻页后视野也应该保持在原处");

// 全部翻出来后回到顶部截图：能看到最早的一条和开场提示。
await page.evaluate(() => {
  const node = document.querySelector(".message-scroll");
  if (!node) return;
  node.style.scrollBehavior = "auto";
  node.scrollTop = 0;
  node.style.scrollBehavior = "";
});
await page.waitForTimeout(300);
await page.screenshot({ path: "shots/chat-history-paging.png" });

// 4. 手机窄屏同样能翻页。
const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
});
const mobile = await mobileContext.newPage();
watch(mobile);
await openCoupleChat(mobile);
await mobile.waitForSelector(".history-more button", { timeout: 15_000 });
const mobileBox = await mobile.locator(".history-more button").boundingBox();
assert.ok(mobileBox && mobileBox.height >= 24, "手机端入口要可点按");
// 手机上滚到顶部会自动补页，一直补到没有更早的为止。
for (let attempt = 0; attempt < 4; attempt += 1) {
  const hasButton = await mobile.locator(".history-more button").count();
  if (!hasButton) break;
  await mobile.evaluate(() => {
    const node = document.querySelector(".message-scroll");
    if (!node) return;
    node.scrollTop = 0;
    node.dispatchEvent(new Event("scroll"));
  });
  await mobile.waitForTimeout(900);
}
await mobile.waitForFunction(
  (expected) =>
    document.querySelectorAll(".message-row:not(.typing-row)").length === expected,
  TOTAL_MESSAGES,
  { timeout: 15_000 },
);
await mobile.evaluate(() => {
  const node = document.querySelector(".message-scroll");
  if (!node) return;
  node.style.scrollBehavior = "auto";
  node.scrollTop = 0;
  node.style.scrollBehavior = "";
});
await mobile.waitForTimeout(300);
await mobile.screenshot({ path: "shots/chat-history-paging-mobile.png" });

assert.equal(errors.length, 0, errors.join("\n"));
console.log(
  `聊天记录翻页通过：首屏 ${PAGE_SIZE} 条 → 按钮翻到 ${PAGE_SIZE * 2} 条 → 滚顶补到 ${TOTAL_MESSAGES} 条；桌面和 390px 手机端正常`,
);

await browser.close();
