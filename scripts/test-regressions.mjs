import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const errors = [];

async function login(phone, viewport = { width: 1440, height: 960 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${phone}: ${error.message}`));
  await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);
  return page;
}

// 1. Anniversary updates the day counter in both the panel and chat header.
const a = await login("13800000001");
const headerBefore = await a.locator(".chat-sub").textContent();
const daysBefore = Number((await a.locator(".days-number").textContent()).trim());
await a.locator('input[type="date"]').fill("2025-01-01");
await a.waitForTimeout(900);
const daysAfter = Number((await a.locator(".days-number").textContent()).trim());
const headerAfter = await a.locator(".chat-sub").textContent();
await a.locator('input[type="date"]').fill("2025-05-20");
await a.waitForTimeout(500);

// 2. The other partner receives the unbind system message without reload.
const b = await login("13800000002");
await a.locator(".unbind-btn").click();
await a.getByRole("button", { name: "确定解除" }).click();
await b.waitForSelector("text=情侣绑定已解除", { timeout: 8000 });
const systemText = await b.locator(".system-message").last().textContent();

// 3. Tablet drawer has a visible close button.
const tablet = await login("13800000003", { width: 1024, height: 800 });
await tablet
  .locator(".conversation")
  .filter({ has: tablet.locator(".conversation-name", { hasText: "林一" }) })
  .first()
  .click();
await tablet.waitForTimeout(400);
await tablet.getByRole("button", { name: "更多" }).click();
await tablet.getByRole("button", { name: "情侣空间" }).click();
await tablet.waitForSelector(".drawer");
const closeVisible = await tablet.locator(".drawer .modal-head, .drawer .couple-panel-head .icon-btn").count();
await tablet.locator(".drawer .couple-panel-head .icon-btn").click();
await tablet.waitForTimeout(300);
const drawerClosed = await tablet.locator(".drawer").count();

console.log(
  JSON.stringify(
    { headerBefore, daysBefore, daysAfter, headerAfter, systemText, closeVisible, drawerClosed, errors },
    null,
    2,
  ),
);
await browser.close();
