import { chromium } from "playwright";
const base = "http://127.0.0.1:18888";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto(base, { waitUntil: "networkidle" });
await page.locator('input[inputmode="tel"]').fill("13800000001");
await page.locator('input[inputmode="numeric"]').fill("123456");
await page.getByRole("button", { name: /进入/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(700);
await page.locator(".conversation").filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) }).first().click();
await page.waitForTimeout(500);

// Sticker picker
await page.getByRole("button", { name: "表情包" }).click();
await page.waitForSelector(".sticker-panel");
const stickerOptions = await page.locator(".sticker-pick").count();
await page.locator(".sticker-pick").first().click();
await page.waitForTimeout(800);
const stickerCount = await page.locator(".chat-sticker").count();
const stickerBubble = await page.locator(".message-bubble .chat-sticker").count();

// File attachment
await page.locator('input[data-testid="file-input"]').setInputFiles("/tmp/测试文件.txt");
await page.waitForTimeout(2500);
const fileCount = await page.locator(".file-message").count();
const fileText = await page.locator(".file-message").first().textContent().catch(() => null);
const toast = await page.locator(".toast").textContent().catch(() => null);
await page.screenshot({ path: "shots/39-sticker-file.png" });

console.log(JSON.stringify({ stickerOptions, stickerCount, stickerBubble, fileCount, fileText: fileText?.slice(0, 80), toast, errors }, null, 2));
await browser.close();
