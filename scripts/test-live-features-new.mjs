import { chromium } from "playwright";
const base = "https://organisms-cities-socks-ribbon.trycloudflare.com";
const browser = await chromium.launch({ headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const errors = [];
async function pageFor(phone) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, permissions: ["camera", "microphone"] });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${phone} pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${phone} console: ${m.text()}`); });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入/ }).click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(700);
  return page;
}
const a = await pageFor("13800000001");
const b = await pageFor("13800000002");
await a.locator(".conversation").filter({ has: a.locator(".conversation-name", { hasText: "苏晚" }) }).first().click();
await a.waitForTimeout(400);

// Sticker picker
await a.getByRole("button", { name: "表情包" }).click();
await a.waitForSelector(".sticker-panel");
const stickerCells = await a.locator(".sticker-cell-button").count();
await a.locator(".sticker-cell-button").first().click();
await a.waitForTimeout(700);
const stickers = await a.locator(".chat-sticker").count();

// File
await a.locator('input[data-testid="file-input"]').setInputFiles("/tmp/测试文件.txt");
await a.waitForTimeout(2000);
const files = await a.locator('[data-testid="file-message"]').count();

// Voice
await a.getByRole("button", { name: "发送语音" }).click();
await a.waitForTimeout(1200);
const rec = await a.locator(".recording-banner").count();
await a.getByRole("button", { name: "结束录音并发送" }).click();
await a.waitForTimeout(2500);
const voices = await a.locator(".voice-message").count();

// Call
await a.getByRole("button", { name: "视频通话" }).click();
await b.waitForSelector(".call-overlay", { timeout: 8000 });
await b.getByRole("button", { name: "接听" }).click();
await a.waitForSelector(".call-overlay.active", { timeout: 15000 });
const callControls = await a.locator(".call-controls .call-control").count();
await a.getByRole("button", { name: "挂断" }).click();
await a.waitForTimeout(400);

await a.screenshot({ path: "shots/40-current-features.png" });
console.log(JSON.stringify({ stickerCells, stickers, files, rec, voices, callControls, errors }, null, 2));
await browser.close();
