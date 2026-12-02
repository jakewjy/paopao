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
  await page.waitForTimeout(600);
  return page;
}

const a = await login("13800000001");
await a.locator(".me-button").click();
await a.waitForSelector(".settings-profile");
await a.locator(".settings-edit input").first().fill("林一同学");
await a.locator(".settings-edit input").nth(1).fill("今天也想你。");
await a.getByRole("button", { name: /保存资料/ }).click();
await a.waitForTimeout(500);
const nameSaved = await a.locator(".me-button b").textContent();

await a.locator('.settings-profile input[type="file"]').setInputFiles("/tmp/demo-avatar.jpg");
await a.waitForTimeout(1200);
const avatarImage = await a.locator(".me-button .avatar img").count();
await a.getByRole("button", { name: "关闭" }).click();
await a.waitForTimeout(500);
await a.screenshot({ path: "shots/23-profile-avatar.png" });

const b = await login("13800000002");
const peerName = await b.locator(".conversation-name", { hasText: "林一" }).first().textContent();
const bAvatarImage = await b.locator(".conversation .avatar img").first().count();

// Couple chat image send.
await a.locator(".conversation", { hasText: "苏晚" }).click();
await a.waitForTimeout(400);
await a.locator('input[type="file"]').last().setInputFiles("/tmp/demo-avatar.jpg");
await a.waitForTimeout(1500);
const coupleImage = await a.locator(".image-message").count();

console.log(JSON.stringify({ nameSaved, avatarImage, peerName, bAvatarImage, coupleImage, errors }, null, 2));
await browser.close();
