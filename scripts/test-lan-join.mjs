import { chromium } from "playwright";

const base = "http://192.168.11.87:8787";
const browser = await chromium.launch({ headless: true });
const errors = [];

async function login(phone, name) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(700);
  return page;
}

const host = await login("13800000001", "host");
const classmate = await login("13900000123", "classmate");

// New user joins the seeded group with the invite code.
await classmate.getByRole("button", { name: "添加好友" }).first().click();
await classmate.waitForSelector(".join-group");
const hasJoin = await classmate.locator(".join-group").count();
await classmate.locator(".join-group .code-input").fill("CLASS1");
await classmate.getByRole("button", { name: "加入", exact: true }).click();
await classmate.waitForSelector(".chat-name");
await classmate.waitForTimeout(600);
const groupName = await classmate.locator(".chat-name").textContent();
const groupSub = await classmate.locator(".chat-sub").textContent();
const memberCount = await classmate.locator(".group-member").count().catch(() => 0);

await classmate.locator(".composer textarea").fill("同学 D 已加入群聊");
await classmate.locator(".composer textarea").press("Enter");
await host.waitForSelector("text=同学 D 已加入群聊", { timeout: 8000 });
const hostSaw = await host.locator("text=同学 D 已加入群聊").count();

await classmate.screenshot({ path: "shots/30-lan-classmate-joined.png" });
await host.screenshot({ path: "shots/31-lan-host-sees-classmate.png" });

console.log(JSON.stringify({ hasJoin, groupName, groupSub, memberCount, hostSaw, errors }, null, 2));
await browser.close();
