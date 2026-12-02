/**
 * UI 走查截图：登录 → 会话 → 聊天 → 朋友圈 → 附近 → 设置 → 提醒中心，桌面 + 手机。
 * 用法：node scripts/shot-audit.mjs [输出目录前缀]
 */
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const prefix = process.argv[2] ?? "shots/audit";
const base = "http://127.0.0.1:8787/";
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];

async function demoLogin(page) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
}

const desktop = await browser.newPage({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
desktop.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
desktop.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await desktop.goto(base, { waitUntil: "networkidle" });
await desktop.screenshot({ path: `${prefix}-01-login.png` });
await demoLogin(desktop);
await desktop.screenshot({ path: `${prefix}-02-chat.png` });

const couple = desktop.locator(".conversation", { hasText: "苏晚" }).first();
if (await couple.count()) {
  await couple.click();
  await desktop.waitForTimeout(700);
  await desktop.screenshot({ path: `${prefix}-03-couple-chat.png` });
}

await desktop.getByRole("button", { name: /朋友圈/ }).first().click().catch(() => {});
await desktop.waitForTimeout(1100);
await desktop.screenshot({ path: `${prefix}-04-moments.png` });
if (await desktop.locator(".moments-view .close, .moments-view button[aria-label='关闭']").count()) {
  await desktop.locator(".moments-view .close, .moments-view button[aria-label='关闭']").first().click();
  await desktop.waitForTimeout(500);
}

await desktop.locator(".me-button").click();
await desktop.waitForTimeout(600);
await desktop.screenshot({ path: `${prefix}-05-settings.png` });
await desktop.keyboard.press("Escape").catch(() => {});
await desktop.waitForTimeout(400);

const mobile = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
mobile.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
await mobile.goto(base, { waitUntil: "networkidle" });
await mobile.screenshot({ path: `${prefix}-06-mobile-login.png` });
await mobile.locator(".demo-account").first().click();
await mobile.waitForSelector(".app-shell", { timeout: 20000 });
await mobile.waitForTimeout(800);
await mobile.screenshot({ path: `${prefix}-07-mobile-list.png` });
await mobile.locator(".conversation").first().click();
await mobile.waitForTimeout(800);
await mobile.screenshot({ path: `${prefix}-08-mobile-chat.png` });

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
