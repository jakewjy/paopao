/** 走查各类弹窗与浮层：设置、加好友、建群、群信息、会话设置、举报、审核中心、相册。 */
import { chromium } from "playwright";
const dark = process.argv.includes("--dark");
const prefix = dark ? "shots/modal-dark" : "shots/modal-light";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
if (dark) await ctx.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(900);

// 加好友
await page.getByRole("button", { name: "添加好友" }).first().click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${prefix}-add.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// 建群
await page.getByRole("button", { name: "发起群聊" }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${prefix}-group-create.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// 设置
await page.locator(".me-button").click();
await page.waitForTimeout(700);
await page.screenshot({ path: `${prefix}-settings.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// 群聊 → 群信息
const group = page.locator(".conversation", { hasText: "周末小分队" }).first();
if (await group.count()) {
  await group.click();
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "更多" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "群信息" }).first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${prefix}-group-info.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
