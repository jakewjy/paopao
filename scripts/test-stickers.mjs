/**
 * Sticker regression test: built-in packs, the sticker studio, custom
 * sticker sending, receiver rendering and the mobile picker.
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-stickers.mjs
 *   BASE_URL=http://127.0.0.1:8787 node scripts/test-stickers.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};
const consoleErrors = [];
const trackErrors = (page, label) => {
  page.on("pageerror", (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${label} console: ${message.text()}`);
  });
};

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  // 演示账号卡片会自动登录；兼容仍需点「进入泡泡」的旧流程。
  await page.waitForTimeout(300);
  const enter = page.getByRole("button", { name: /进入泡泡/ });
  if (await enter.count()) {
    await enter.click().catch(() => undefined);
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
}

async function openChat(page, peerName) {
  await page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first()
    .click();
  await page.waitForTimeout(800);
}

const contextA = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const a = await contextA.newPage();
trackErrors(a, "林一");
await login(a, "林一");
await openChat(a, "苏晚");

// 1. The picker shows every pack and a full first pack.
// 2026-11-30 起表情包入口并入「表情」面板的「表情包」标签页（composer 上独立的
// 「表情包」按钮已下线），先开「表情」再切到「表情包」标签。
await a.locator('button[data-sticker-toggle][title="表情"]').click();
await a.waitForSelector(".sticker-panel");
await a.waitForTimeout(500);
await a.getByRole("tab", { name: "表情包", exact: true }).click();
await a.waitForTimeout(400);
await a.locator(".sticker-panel .sticker-chip").filter({ hasText: "日常小事" }).click();
await a.waitForTimeout(250);
const packChips = await a.locator(".sticker-panel .sticker-chips").first().locator(".sticker-chip").count();
const stickerCells = await a.locator(".sticker-panel .sticker-cell").count();
check(packChips >= 6, `expected at least 6 pack chips (recent/mine + 5 packs), got ${packChips}`);
check(stickerCells >= 16, `expected at least 16 stickers in the default pack, got ${stickerCells}`);
await a.screenshot({ path: "shots/stickers-01-picker.png" });

// 2. Emoji tab contains more than the old fixed dozen.
await a.getByRole("tab", { name: "表情", exact: true }).click();
await a.waitForTimeout(300);
const emojiCount = await a.locator(".sticker-panel .sticker-emoji").count();
check(emojiCount >= 24, `expected a full emoji grid, got ${emojiCount}`);
await a.screenshot({ path: "shots/stickers-02-emoji.png" });

// 3. Create a custom sticker in the studio and send it.
await a.getByRole("tab", { name: "表情包", exact: true }).click();
await a.locator(".sticker-panel .sticker-chip").filter({ hasText: "我的" }).click();
await a.waitForTimeout(300);
await a.locator(".sticker-create").click();
await a.waitForSelector(".modal-card", { timeout: 8000 });
await a.waitForTimeout(500);
await a.screenshot({ path: "shots/stickers-03-studio.png" });

await a.locator(".sticker-studio-emojis button").nth(6).click();
await a.locator("#sticker-caption").fill("今晚见面");
await a.waitForTimeout(400);
await a.screenshot({ path: "shots/stickers-04-studio-filled.png" });

const before = await a.evaluate(async () => {
  const token = localStorage.getItem("paopao_token");
  const response = await fetch("/api/stickers", {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const data = await response.json();
  return (data.stickers ?? []).length;
});

await a.getByRole("button", { name: "保存并发送" }).click();
await a.waitForSelector(".modal-card", { state: "detached", timeout: 15000 });
await a.waitForTimeout(1800);

const after = await a.evaluate(async () => {
  const token = localStorage.getItem("paopao_token");
  const response = await fetch("/api/stickers", {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const data = await response.json();
  return (data.stickers ?? []).length;
});
check(after === before + 1, `custom sticker count should grow by 1 (before ${before}, after ${after})`);

const customImage = await a
  .locator(".chat .sticker-image img")
  .last()
  .evaluate((img) => ({ width: img.naturalWidth, height: img.naturalHeight }))
  .catch(() => null);
check(Boolean(customImage && customImage.width > 0 && customImage.height > 0), "custom sticker image should load in the sender's chat");
await a.screenshot({ path: "shots/stickers-05-chat-custom.png" });

// 4. Send a built-in sticker, rendered from the shared catalog.
await a.locator('button[data-sticker-toggle][title="表情"]').click();
await a.waitForSelector(".sticker-panel");
await a.waitForTimeout(400);
await a.getByRole("tab", { name: "表情包", exact: true }).click();
await a.waitForTimeout(300);
await a.locator(".sticker-panel .sticker-chip").filter({ hasText: "日常小事" }).click();
await a.waitForTimeout(250);
const builtinBefore = await a.locator(".chat .chat-sticker").count();
await a.getByRole("button", { name: "发送表情 早安" }).click();
await a.waitForTimeout(1400);
const builtinAfter = await a.locator(".chat .chat-sticker").count();
check(builtinAfter === builtinBefore + 1, `built-in sticker message should render (before ${builtinBefore}, after ${builtinAfter})`);
await a.screenshot({ path: "shots/stickers-06-chat-builtin.png" });

// 5. Mobile picker + studio entry.
const contextM = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const m = await contextM.newPage();
trackErrors(m, "mobile");
await login(m, "林一");
await openChat(m, "苏晚");
await m.locator('button[data-sticker-toggle][title="表情"]').click();
await m.waitForSelector(".sticker-panel");
await m.waitForTimeout(500);
await m.screenshot({ path: "shots/stickers-07-mobile-picker.png" });
await m.getByRole("tab", { name: "表情包", exact: true }).click();
await m.waitForTimeout(400);
check((await m.locator(".sticker-panel .sticker-cell").count()) > 0, "mobile picker should render stickers");
await m.screenshot({ path: "shots/stickers-08-mobile-pack.png" });
await m.locator(".sticker-panel .sticker-chip").filter({ hasText: "我的" }).click();
await m.waitForTimeout(400);
await m.locator(".sticker-create").click();
await m.waitForSelector(".modal-card", { timeout: 8000 });
await m.waitForTimeout(500);
await m.screenshot({ path: "shots/stickers-09-mobile-studio.png" });
await m.locator(".modal-card .modal-head button").click();

// 6. The partner receives both sticker messages and can render them.
const contextB = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const b = await contextB.newPage();
trackErrors(b, "苏晚");
await login(b, "苏晚");
await openChat(b, "林一");
await b.waitForTimeout(2200);
const receivedCustom = await b
  .locator(".chat .sticker-image img")
  .last()
  .evaluate((img) => ({ width: img.naturalWidth, height: img.naturalHeight }))
  .catch(() => null);
check(Boolean(receivedCustom && receivedCustom.width > 0), "partner should receive and render the custom sticker");
const receivedBuiltin = await b.locator(".chat .chat-sticker").count();
check(receivedBuiltin > 0, "partner should receive and render built-in stickers");
await b.screenshot({ path: "shots/stickers-10-receiver.png" });

const result = {
  base,
  packChips,
  stickerCells,
  emojiCount,
  customStickerCount: { before, after },
  customImage,
  receivedCustom,
  receivedBuiltin,
  consoleErrors,
  errors,
};
console.log(JSON.stringify(result, null, 2));
await browser.close();
if (errors.length || consoleErrors.length) process.exitCode = 1;
