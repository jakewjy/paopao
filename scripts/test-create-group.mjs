import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const errors = [];

async function login(phone) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${phone}: ${error.message}`));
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

await a.getByRole("button", { name: "发起群聊" }).click();
await a.waitForSelector(".modal-card");
await a.locator('.modal-card input').fill("夜宵搭子");
await a.locator(".group-pick", { hasText: "苏晚" }).click();
await a.locator(".group-pick", { hasText: "陈默" }).click();
await a.getByRole("button", { name: /创建群聊/ }).click();
await a.waitForTimeout(1200);

const chatName = await a.locator(".chat-name").textContent();
const chatSub = await a.locator(".chat-sub").textContent();
const sidebarHasGroup = await a.locator(".conversation", { hasText: "夜宵搭子" }).count();
await b.waitForSelector('.conversation:has-text("夜宵搭子")', { timeout: 8000 });
const bHasGroup = await b.locator(".conversation", { hasText: "夜宵搭子" }).count();
await a.screenshot({ path: "shots/20-created-group.png" });

console.log(JSON.stringify({ chatName, chatSub, sidebarHasGroup, bHasGroup, errors }, null, 2));
await browser.close();
