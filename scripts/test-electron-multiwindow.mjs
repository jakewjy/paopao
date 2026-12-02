import { _electron as electron } from "playwright";
import { rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-multiwindow-data");
rmSync(dataDir, { recursive: true, force: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;
env.PAOPAO_PORT = "17990";

const app = await electron.launch({
  args: [path.join(root, "electron-app"), "--no-sandbox", "--disable-gpu"],
  env,
  timeout: 30000,
});
const errors = [];

async function login(page, phone) {
  page.on("pageerror", (error) => errors.push(`${phone}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(700);
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(600);
}

const a = await app.firstWindow();
await login(a, "13800000001");

await app.evaluate(({ Menu }) => {
  const item = Menu.getApplicationMenu()?.getMenuItemById("new-chat-window");
  item?.click();
});
await new Promise((resolve) => setTimeout(resolve, 1200));
const windows = app.windows();
if (windows.length < 2) throw new Error(`expected 2 windows, got ${windows.length}`);
const b = windows.find((page) => page !== a) ?? windows[1];
await login(b, "13800000002");

const aName = await a.locator(".me-button b").textContent();
const bName = await b.locator(".me-button b").textContent();

await a.locator(".composer textarea").fill("多窗口测试-林一发");
await a.locator(".composer textarea").press("Enter");
await b.waitForSelector("text=多窗口测试-林一发", { timeout: 8000 });
const bSaw = await b.locator("text=多窗口测试-林一发").count();

await b.locator(".composer textarea").fill("多窗口测试-苏晚回");
await b.locator(".composer textarea").press("Enter");
await a.waitForSelector("text=多窗口测试-苏晚回", { timeout: 8000 });
const aSaw = await a.locator("text=多窗口测试-苏晚回").count();

await a.waitForTimeout(700);
const aStatus = await a.locator(".message-status").last().textContent().catch(() => null);
await a.screenshot({ path: "shots/28-desktop-two-windows-a.png" });
await b.screenshot({ path: "shots/29-desktop-two-windows-b.png" });

console.log(JSON.stringify({ aName, bName, bSaw, aSaw, aStatus, errors }, null, 2));
await app.close();
