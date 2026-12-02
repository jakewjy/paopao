import { _electron as electron } from "playwright";
import { rmSync } from "node:fs";
import path from "node:path";
const root = process.cwd();
const dataDir = path.join(root, ".electron-debug-read");
rmSync(dataDir, { recursive: true, force: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;
env.PAOPAO_PORT = "17992";
const app = await electron.launch({
  executablePath: path.join(root, "release/泡泡.app/Contents/MacOS/Electron"),
  args: ["--no-sandbox", "--disable-gpu"], env, timeout: 30000,
});
async function login(page, phone) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(700);
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(700);
}
const a = await app.firstWindow();
await login(a, "13800000001");
await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("new-chat-window")?.click());
await new Promise(r => setTimeout(r, 1200));
const b = app.windows().find(p => p !== a);
await login(b, "13800000002");
await a.locator(".composer textarea").fill("读回执调试");
await a.locator(".composer textarea").press("Enter");
await b.waitForSelector("text=读回执调试", { timeout: 8000 });
await new Promise(r => setTimeout(r, 2500));
const aStatus = await a.locator(".message-status").last().textContent().catch(() => null);
const bData = await b.evaluate(async () => {
  const token = localStorage.getItem("paopao_token");
  const res = await fetch("/api/bootstrap", { headers: { Authorization: `Bearer ${token}` } });
  return res.json();
});
const convo = bData.conversations.find(c => c.peer.id === "u_lin");
const msgs = bData.messages?.[convo.id] ?? [];
console.log(JSON.stringify({ aStatus, bLastReadSeq: convo.lastReadSeq, bUnread: convo.unreadCount, bCount: msgs.length, bLast: msgs.at(-1)?.content }, null, 2));
await app.close();
