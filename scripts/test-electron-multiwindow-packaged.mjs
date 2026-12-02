import { _electron as electron } from "playwright";
import { rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-multiwindow-packaged");
rmSync(dataDir, { recursive: true, force: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;
env.PAOPAO_PORT = "17991";

const app = await electron.launch({
  executablePath: path.join(root, "release/泡泡.app/Contents/MacOS/Electron"),
  args: ["--no-sandbox", "--disable-gpu"],
  env,
  timeout: 30000,
});
const errors = [];

async function login(page, phone) {
  page.on("pageerror", (error) => errors.push(`${phone}: ${error.message}`));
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
  Menu.getApplicationMenu()?.getMenuItemById("new-chat-window")?.click();
});
await new Promise((resolve) => setTimeout(resolve, 1200));
const pages = app.windows();
if (pages.length < 2) throw new Error(`expected 2 windows, got ${pages.length}`);
const b = pages.find((page) => page !== a) ?? pages[1];
await login(b, "13800000002");

await a.locator(".composer textarea").fill("打包版多窗口-林一");
await a.locator(".composer textarea").press("Enter");
await b.waitForSelector("text=打包版多窗口-林一", { timeout: 8000 });
await b.locator(".composer textarea").fill("打包版多窗口-苏晚");
await b.locator(".composer textarea").press("Enter");
await a.waitForSelector("text=打包版多窗口-苏晚", { timeout: 8000 });
await a.waitForTimeout(600);
const aName = await a.locator(".me-button b").textContent();
const bName = await b.locator(".me-button b").textContent();
const status = await a.locator(".message-status").last().textContent().catch(() => null);
console.log(JSON.stringify({ aName, bName, status, errors }, null, 2));
await app.close();
