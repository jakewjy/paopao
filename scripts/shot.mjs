import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

await mkdir("shots", { recursive: true });
const browser = await chromium.launch({ headless: true });
const errors = [];

async function login(page) {
  await page.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
  await page.screenshot({ path: "shots/01-login.png", fullPage: false });
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(900);
}

const desktop = await browser.newPage({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
desktop.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
desktop.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});
await login(desktop);
await desktop.screenshot({ path: "shots/02-desktop-chat.png" });

await desktop.locator(".conversation", { hasText: "陈默" }).click();
await desktop.waitForTimeout(500);
await desktop.screenshot({ path: "shots/03-desktop-normal.png" });

await desktop.locator(".me-button").click();
await desktop.waitForTimeout(300);
await desktop.screenshot({ path: "shots/04-settings.png" });
await desktop.getByRole("button", { name: "关闭" }).click();

const mobile = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
mobile.on("pageerror", (error) => errors.push(`mobile pageerror: ${error.message}`));
await mobile.goto("http://127.0.0.1:8787/", { waitUntil: "networkidle" });
await mobile.screenshot({ path: "shots/05-mobile-login.png" });
await mobile.getByRole("button", { name: /进入泡泡/ }).click();
await mobile.waitForSelector(".sidebar", { timeout: 15000 });
await mobile.waitForTimeout(700);
await mobile.screenshot({ path: "shots/06-mobile-list.png" });
await mobile.locator(".conversation", { hasText: "苏晚" }).click();
await mobile.waitForTimeout(700);
await mobile.screenshot({ path: "shots/07-mobile-chat.png" });

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
