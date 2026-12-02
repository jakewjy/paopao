import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);
writeFileSync("/tmp/test-image.png", png);

const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const errors = [];
const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  permissions: ["camera", "microphone"],
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator('input[inputmode="tel"]').fill("13800000001");
await page.locator('input[inputmode="numeric"]').fill("123456");
await page.getByRole("button", { name: /进入泡泡/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(700);

await page.locator(".conversation", { hasText: "周末小分队" }).click();
await page.waitForTimeout(700);
const header = await page.locator(".chat-sub").textContent();
const callButtons = await page.locator('.chat-actions [aria-label="视频通话"]').count();
await page.screenshot({ path: "shots/16-group-chat.png" });

// Send a text message.
await page.locator(".composer textarea").fill("群里的图片和语音测试");
await page.locator(".composer textarea").press("Enter");
await page.waitForTimeout(800);

// Send an image.
await page.locator('input[type="file"]').setInputFiles("/tmp/test-image.png");
await page.waitForTimeout(1500);
const imageCount = await page.locator(".image-message").count();

// Record and send a short voice message.
await page.getByRole("button", { name: "发送语音" }).click();
await page.waitForTimeout(1200);
await page.getByRole("button", { name: "结束录音并发送" }).click();
await page.waitForTimeout(2000);
const voiceCount = await page.locator(".voice-message").count();
await page.screenshot({ path: "shots/17-group-media.png" });

// Group info modal.
await page.getByRole("button", { name: "更多" }).click();
await page.getByRole("button", { name: "群信息", exact: true }).click();
await page.waitForSelector(".group-info-head");
await page.waitForTimeout(700);
const members = await page.locator(".group-member").count();
await page.screenshot({ path: "shots/18-group-info.png" });
await page.locator(".modal-head .icon-btn").click();

console.log(JSON.stringify({ header, callButtons, imageCount, voiceCount, members, errors }, null, 2));
await browser.close();
