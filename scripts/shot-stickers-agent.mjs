/**
 * Sticker UI 验收截图（Apple HIG 改造）。
 * 覆盖：表情包面板 / 表情 emoji / 搜索 / 表情工坊 / 聊天内表情消息，浅色 + 深色。
 *
 * 用法：node scripts/shot-stickers-agent.mjs
 */
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const BASE = "http://127.0.0.1:8787/";
const OUT = "shots";
const PREFIX = "agent-stickers";

await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];

function watch(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
}

async function enterChat(page) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(700);
  await page.locator(".conversation").first().click();
  await page.waitForTimeout(600);
}

async function openPicker(page, tab) {
  const trigger = page.getByRole("button", { name: tab === "emoji" ? "表情" : "表情包", exact: true }).first();
  await trigger.click();
  await page.waitForSelector(".sticker-panel");
  await page.waitForTimeout(650);
}

async function switchTab(page, name) {
  await page.locator(".sticker-tab", { hasText: name }).first().click();
  await page.waitForTimeout(650);
}

async function closePickerIfOpen(page) {
  const panel = page.locator(".sticker-panel");
  if (await panel.count()) {
    const close = panel.locator(".sticker-panel-close");
    if (await close.count()) {
      await close.click();
      await panel.waitFor({ state: "detached", timeout: 5000 });
    }
  }
}

async function openStudio(page) {
  await closePickerIfOpen(page);
  await openPicker(page, "stickers");
  const picker = page.locator(".sticker-panel");
  await picker.locator(".sticker-chip", { hasText: "我的" }).first().click();
  await page.waitForTimeout(300);
  await page.locator(".sticker-create").first().click();
  await page.waitForSelector(".sticker-studio");
  await page.waitForTimeout(900);
}

async function capture(page, name) {
  await page.screenshot({ path: `${OUT}/${PREFIX}-${name}.png` });
}

async function scrollStudioControls(page) {
  const body = page.locator(".modal-body");
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(450);
}

async function shootLight() {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
  });
  watch(page, "light");
  await enterChat(page);

  // 表情面板 - 表情包
  await openPicker(page, "stickers");
  await capture(page, "01-light-stickers");

  // 表情面板 - emoji
  await switchTab(page, "表情");
  await capture(page, "02-light-emoji");

  // 表情面板 - 搜索
  await switchTab(page, "搜索");
  await page.waitForTimeout(1200);
  await capture(page, "03-light-search");
  await page.locator(".sticker-search-form input").focus();
  await page.waitForTimeout(350);
  await capture(page, "03b-light-search-focus");

  // 工坊
  await openStudio(page);
  await capture(page, "04-light-studio");
  await page.locator(".sticker-palette").nth(3).click();
  await page.locator(".sticker-pattern", { hasText: "波浪" }).click();
  await scrollStudioControls(page);
  await capture(page, "04b-light-studio-controls");
  await page.locator(".sticker-studio-mode", { hasText: "照片贴纸" }).click();
  await page.waitForTimeout(500);
  await capture(page, "05-light-studio-photo");

  // 聊天中的表情消息
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  const stickerMessage = page.locator(".message-bubble.media-bubble .chat-sticker").first();
  if (await stickerMessage.count()) {
    await stickerMessage.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await stickerMessage.screenshot({ path: `${OUT}/${PREFIX}-06-light-chat-sticker.png` });
  }
  await page.close();
}

async function shootDark() {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
  });
  watch(page, "dark");
  await page.addInitScript(() => {
    localStorage.setItem("paopao-appearance", "dark");
  });
  await enterChat(page);

  await openPicker(page, "stickers");
  await capture(page, "07-dark-stickers");

  await switchTab(page, "表情");
  await capture(page, "08-dark-emoji");

  await switchTab(page, "搜索");
  await page.waitForTimeout(1200);
  await capture(page, "09-dark-search");

  await openStudio(page);
  await capture(page, "10-dark-studio");
  await page.locator(".sticker-palette").nth(3).click();
  await page.locator(".sticker-pattern", { hasText: "波浪" }).click();
  await scrollStudioControls(page);
  await capture(page, "10b-dark-studio-controls");
  await page.close();
}

await shootLight();
await shootDark();

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
