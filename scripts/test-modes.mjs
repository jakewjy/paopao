import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const errors = [];

async function login(phone) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${phone}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(700);
  return page;
}

const a = await login("13800000001");
const b = await login("13800000002");
const c = await login("13800000003");

// Couple mode: text -> read receipt.
await a.locator(".conversation", { hasText: "苏晚" }).click();
await a.locator(".composer textarea").fill("情侣模式测试");
await a.locator(".composer textarea").press("Enter");
await b.waitForSelector("text=情侣模式测试", { timeout: 8000 });
await b.waitForTimeout(900);
const coupleStatus = await a.locator(".message-status").last().textContent().catch(() => null);

// Normal mode: no read receipt.
await a.locator(".conversation", { hasText: "陈默" }).click();
await a.waitForTimeout(400);
await a.locator(".composer textarea").fill("正常模式测试");
await a.locator(".composer textarea").press("Enter");
await c.waitForSelector("text=正常模式测试", { timeout: 8000 });
await c.waitForTimeout(900);
const normalStatus = await a.locator(".message-status").count();
const normalChatTheme = await a.locator(".chat").getAttribute("data-theme");

// Couple mode: image message.
await a.locator(".conversation", { hasText: "苏晚" }).click();
await a.waitForTimeout(400);
await a.locator('input[type="file"][accept="image/*"]').last().setInputFiles("/tmp/demo-mountain.jpg");
await a.waitForTimeout(1500);
const aImage = await a.locator(".image-message").count();
const bImage = await b.locator(".image-message").count();
const imageStatus = await a.locator(".message-status").last().textContent().catch(() => null);

// Theme sync to partner.
await a.locator(".theme-swatch", { hasText: "深海" }).click();
await a.waitForTimeout(700);
const bTheme = await b.locator(".chat").getAttribute("data-theme");

// Call buttons: direct/couple have them; group does not.
const coupleCall = await a.locator('.chat-actions [aria-label="视频通话"]').count();
await a.locator(".conversation", { hasText: "周末小分队" }).click();
await a.waitForTimeout(400);
const groupCall = await a.locator('.chat-actions [aria-label="视频通话"]').count();

console.log(
  JSON.stringify(
    { coupleStatus, normalStatus, normalChatTheme, aImage, bImage, imageStatus, bTheme, coupleCall, groupCall, errors },
    null,
    2,
  ),
);
await browser.close();
