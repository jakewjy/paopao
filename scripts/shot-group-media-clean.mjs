import { chromium } from "playwright";
const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
  permissions: ["microphone"],
});
const page = await context.newPage();
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator('input[inputmode="tel"]').fill("13800000001");
await page.locator('input[inputmode="numeric"]').fill("123456");
await page.getByRole("button", { name: /进入泡泡/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(700);
await page.locator(".conversation", { hasText: "周末小分队" }).click();
await page.waitForTimeout(700);
await page.locator(".composer textarea").fill("上次爬山的照片，还有一段语音。");
await page.locator(".composer textarea").press("Enter");
await page.waitForTimeout(600);
await page.locator('input[type="file"]').setInputFiles("/tmp/demo-mountain.jpg");
await page.waitForTimeout(1200);
await page.getByRole("button", { name: "发送语音" }).click();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "结束录音并发送" }).click();
await page.waitForTimeout(1800);
await page.screenshot({ path: "shots/22-group-media-clean.png" });
await browser.close();
