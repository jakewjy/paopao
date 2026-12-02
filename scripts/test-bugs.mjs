import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const errors = [];

async function newPage(phone, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${phone}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("500")) {
      errors.push(`${phone} console: ${message.text()}`);
    }
  });
  await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  if (options.expectError) {
    await page.waitForSelector(".boot-error-text", { timeout: 10000 });
    return page;
  }
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(600);
  return page;
}

// 1. Settings confirm state resets after closing and reopening.
const a = await newPage("13800000001");
await a.locator(".me-button").click();
await a.waitForSelector(".modal-card");
await a.getByRole("button", { name: /注销账号/ }).click();
await a.waitForSelector(".confirm-box.full");
await a.locator(".modal-head .icon-btn").click();
await a.waitForTimeout(300);
await a.locator(".me-button").click();
await a.waitForSelector(".modal-card");
const confirmAfterReopen = await a.locator(".confirm-box.full").count();
await a.locator(".modal-head .icon-btn").click();

// 2. Bootstrap failure shows a recoverable error screen.
const failing = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const failPage = await failing.newPage();
await failPage.route("**/api/bootstrap", (route) =>
  route.fulfill({
    status: 500,
    contentType: "application/json",
    body: JSON.stringify({ error: "服务器维护中" }),
  }),
);
await failPage.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await failPage.locator('input[inputmode="tel"]').fill("13800000001");
await failPage.locator('input[inputmode="numeric"]').fill("123456");
await failPage.getByRole("button", { name: /进入泡泡/ }).click();
await failPage.waitForSelector(".boot-error-text", { timeout: 10000 });
const bootError = await failPage.locator(".boot-error-text").textContent();
await failPage.unroute("**/api/bootstrap");
await failPage.getByRole("button", { name: "重新连接" }).click();
await failPage.waitForSelector(".app-shell", { timeout: 15000 });
const recovered = await failPage.locator(".app-shell").count();

// 3. A brand-new conversation appears for an online peer in real time.
const d = await newPage("13900000011");
const dHadConversation = await d.locator(".conversation").count();
await a.locator(".sidebar-title-row .icon-btn").click();
await a.locator(".modal-card input").fill("13900000011");
await a.getByRole("button", { name: "查找" }).click();
await a.waitForSelector(".found-user");
await a.getByRole("button", { name: /开始聊天/ }).click();
await a.waitForTimeout(500);
await a.locator(".composer textarea").fill("你好，新朋友");
await a.locator(".composer textarea").press("Enter");
await d.waitForSelector(".conversation", { timeout: 8000 });
await d.waitForTimeout(800);
const dConversations = await d.locator(".conversation").count();
const dPeer = await d.locator(".conversation-name").first().textContent();

console.log(
  JSON.stringify(
    { confirmAfterReopen, bootError, recovered, dHadConversation, dConversations, dPeer, errors },
    null,
    2,
  ),
);
await browser.close();
