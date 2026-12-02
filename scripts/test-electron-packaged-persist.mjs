import { _electron as electron } from "playwright";
import { rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-packaged-persist");
rmSync(dataDir, { recursive: true, force: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;

async function launch() {
  return electron.launch({
    executablePath: path.join(root, "release/泡泡.app/Contents/MacOS/Electron"),
    args: ["--no-sandbox", "--disable-gpu"],
    env,
    timeout: 30000,
  });
}

const first = await launch();
const firstPage = await first.firstWindow();
await firstPage.waitForLoadState("domcontentloaded");
await firstPage.waitForTimeout(800);
await firstPage.locator('input[inputmode="tel"]').fill("13800000002");
await firstPage.locator('input[inputmode="numeric"]').fill("123456");
await firstPage.getByRole("button", { name: /进入泡泡/ }).click();
await firstPage.waitForSelector(".app-shell");
await firstPage.waitForTimeout(400);
await first.close();
await new Promise((resolve) => setTimeout(resolve, 600));

const second = await launch();
const secondPage = await second.firstWindow();
await secondPage.waitForLoadState("domcontentloaded");
await secondPage.waitForTimeout(1000);
const hasApp = await secondPage.locator(".app-shell").count();
const loginInput = await secondPage.locator('input[inputmode="tel"]').count();
const me = await secondPage.locator(".me-button b").textContent().catch(() => null);
const url = secondPage.url();
console.log(JSON.stringify({ hasApp, loginInput, me, url }, null, 2));
await second.close();
