/** 界面冒烟：发消息、表情面板、朋友圈发布器、外观切换、手机返回。 */
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ headless: true });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
const results = {};

await page.goto(`${base}/`, { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.locator(".conversation").first().click();
await page.waitForTimeout(600);

const input = page.locator(".composer textarea");
await input.fill(`UI 冒烟 ${Date.now()}`);
await page.locator(".send-btn").click();
await page.waitForTimeout(700);
results.sentBubble = await page.locator(".message-row.own .message-text").last().textContent();

// M-02 改版后桌面（≥920px，native.css）composer 上不再有独立的「表情包」按钮，
// 表情包入口收进「表情」面板的 tab：点「表情」→ 面板打开 → 切「表情包」tab。
await page.getByRole("button", { name: "表情", exact: true }).click();
await page.waitForTimeout(500);
await page.locator(".sticker-tab", { hasText: "表情包" }).click();
await page.waitForTimeout(400);
results.stickerPanel = await page.locator(".sticker-panel").isVisible();
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

await page.getByRole("button", { name: /打开朋友圈/ }).click();
await page.waitForTimeout(800);
results.momentsVisible = await page.locator(".moments-view").isVisible();
await page.locator(".moments-publish").click().catch(async () => {
  await page.getByRole("button", { name: /发动态/ }).click();
});
await page.waitForTimeout(600);
results.composerVisible = await page.locator(".moment-composer, .modal-card").first().isVisible();
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const m = await mobile.newPage();
m.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
await m.goto(`${base}/`, { waitUntil: "networkidle" });
await m.locator(".demo-account").first().click();
await m.waitForSelector(".app-shell");
await m.locator(".conversation").first().click();
await m.waitForTimeout(600);
results.mobileChatOpen = await m.locator(".app-shell.chat-open").count();
await m.locator(".chat-head .icon-btn.mobile-only").click();
await m.waitForTimeout(500);
results.mobileBackToList = await m.locator(".sidebar").isVisible();

console.log(JSON.stringify({ results, errors }, null, 2));
await browser.close();
