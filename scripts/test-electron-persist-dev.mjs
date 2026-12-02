import { _electron as electron } from "playwright";
import { rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-persist-data");
rmSync(dataDir, { recursive: true, force: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;
env.PAOPAO_PORT = "17878";

async function launch() {
  return electron.launch({
    args: [path.join(root, "electron-app"), "--no-sandbox", "--disable-gpu"],
    env,
    timeout: 30000,
  });
}

const first = await launch();
const firstPage = await first.firstWindow();
await firstPage.waitForLoadState("domcontentloaded");
await firstPage.waitForTimeout(800);
await firstPage.locator('input[inputmode="tel"]').fill("13800000001");
await firstPage.locator('input[inputmode="numeric"]').fill("123456");
await firstPage.getByRole("button", { name: /进入泡泡/ }).click();
await firstPage.waitForSelector(".app-shell");
await firstPage.waitForTimeout(500);
const firstUrl = firstPage.url();
await first.close();
await new Promise((resolve) => setTimeout(resolve, 700));

const second = await launch();
const secondPage = await second.firstWindow();
await secondPage.waitForLoadState("domcontentloaded");
await secondPage.waitForTimeout(1200);
const hasApp = await secondPage.locator(".app-shell").count();
const loginInput = await secondPage.locator('input[inputmode="tel"]').count();
const chat = await secondPage.locator(".chat-name").textContent().catch(() => null);
const secondUrl = secondPage.url();
console.log(JSON.stringify({ firstUrl, secondUrl, hasApp, loginInput, chat }, null, 2));
await second.close();
