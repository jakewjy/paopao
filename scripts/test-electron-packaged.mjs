import { _electron as electron } from "playwright";
import { rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-packaged-data");
rmSync(dataDir, { recursive: true, force: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;

const app = await electron.launch({
  executablePath: path.join(root, "release/泡泡.app/Contents/MacOS/Electron"),
  args: ["--no-sandbox", "--disable-gpu"],
  env,
  timeout: 30000,
});
const page = await app.firstWindow();
page.on("pageerror", (error) => console.log("pageerror:", error.message));
await page.waitForLoadState("domcontentloaded");
await page.waitForTimeout(1200);
const title = await page.title();
await page.locator('input[inputmode="tel"]').fill("13800000001");
await page.locator('input[inputmode="numeric"]').fill("123456");
await page.getByRole("button", { name: /进入泡泡/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(700);
const chat = await page.locator(".chat-name").textContent();
await page.screenshot({ path: "shots/27-packaged-app.png" });
console.log(JSON.stringify({ title, chat, url: page.url() }, null, 2));
await app.close();
