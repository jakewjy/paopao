import { _electron as electron } from "playwright";
import { rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
rmSync(path.join(root, ".electron-test-data"), { recursive: true, force: true });
const app = await electron.launch({
  args: [path.join(root, "electron-app"), "--no-sandbox", "--disable-gpu"],
  env: (() => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    env.PAOPAO_DATA_DIR = path.join(root, ".electron-test-data");
    return env;
  })(),
  timeout: 30000,
});
app.on("window", () => console.log("new window"));
const page = await app.firstWindow();
page.on("console", (message) => {
  if (message.type() === "error") console.log("console error:", message.text());
});
page.on("pageerror", (error) => console.log("pageerror:", error.message));
await page.waitForLoadState("domcontentloaded");
await page.waitForTimeout(1500);
const title = await page.title();
const url = page.url();
const loginVisible = await page.getByRole("button", { name: /进入泡泡/ }).count();
await page.screenshot({ path: "shots/25-electron-login.png" });
await page.locator('input[inputmode="tel"]').fill("13800000001");
await page.locator('input[inputmode="numeric"]').fill("123456");
await page.getByRole("button", { name: /进入泡泡/ }).click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(700);
const chatTitle = await page.locator(".chat-name").textContent();
await page.screenshot({ path: "shots/26-electron-app.png" });
console.log(JSON.stringify({ title, url, loginVisible, chatTitle }, null, 2));
await app.close();
