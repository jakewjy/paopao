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
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);
  return page;
}

const a = await login("13800000001");
const c = await login("13800000003");

await a.locator(".unbind-btn").click();
await a.getByRole("button", { name: "确定解除" }).click();
await a.waitForTimeout(900);
const afterUnbind = await a.locator(".couple-panel").textContent();

await a.getByRole("button", { name: /生成邀请码/ }).click();
await a.waitForSelector(".invite-code");
const code = (await a.locator(".invite-code").textContent()).trim();
await a.screenshot({ path: "shots/14-bind-invite.png" });

await c.locator(".code-input").fill(code);
await c.getByRole("button", { name: "绑定", exact: true }).click();
await a.waitForTimeout(1200);
await c.waitForTimeout(900);
const aPanel = await a.locator(".couple-panel").textContent();
const cPanel = await c.locator(".couple-panel").textContent();
await c.screenshot({ path: "shots/15-bind-success.png" });

console.log(
  JSON.stringify(
    {
      code,
      unbindShowsBind: afterUnbind.includes("生成邀请码"),
      aBoundToChen: aPanel.includes("陈默"),
      cBoundToLin: cPanel.includes("我们的空间") && cPanel.includes("在一起的第 1 天"),
      errors,
    },
    null,
    2,
  ),
);
await browser.close();
