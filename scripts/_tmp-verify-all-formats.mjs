/**
 * 临时验收脚本：文件传输助手现在应该「任何格式都能发」。
 * 覆盖 exe / dmg / pkg / ps1 / bat / 冷门扩展名 / 无扩展名 / 超大（走分片）。
 */
import assert from "node:assert/strict";
import {
  closeSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const BASE = "http://127.0.0.1:8805";
const SHOTS = "/Users/jakewang/WorkBuddy/2026-12-02-15-29-40/paopao/shots";
mkdirSync(SHOTS, { recursive: true });
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-allfmt-"));

const FIXTURES = [
  { name: "小工具 Setup 1.0.exe", bytes: Buffer.from("MZ paopao exe fixture") },
  { name: "Paopao-1.0-arm64.dmg", bytes: Buffer.from("koly paopao dmg fixture") },
  { name: "Paopao-1.0.pkg", bytes: Buffer.from("xar! paopao pkg fixture") },
  { name: "deploy.ps1", bytes: Buffer.from("Write-Host 'paopao'\n") },
  { name: "start.bat", bytes: Buffer.from("@echo off\r\n") },
  { name: "奇怪格式.xyzzy", bytes: Buffer.from("paopao obscure fixture") },
  { name: "README", bytes: Buffer.from("paopao no-extension fixture") },
  { name: "图标.cdr", bytes: Buffer.from("RIFF paopao coreldraw fixture") },
];
for (const file of FIXTURES) {
  file.path = path.join(tmp, file.name);
  writeFileSync(file.path, file.bytes);
}

// 35MB 稀疏 .msi：>30MB 走分片上传（也是这次要确认的链路）
const bigName = "大型安装包.msi";
const bigPath = path.join(tmp, bigName);
{
  const fd = openSync(bigPath, "w");
  ftruncateSync(fd, 35 * 1024 * 1024);
  closeSync(fd);
}

const errors = [];
const browser = await chromium.launch({ headless: true });

async function login(page) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector(".auth-card", { timeout: 25000 });
  const card = page.locator(".demo-account", { hasText: "13800000001" }).first();
  await card.waitFor({ state: "visible", timeout: 15000 });
  await card.click();
  await page.waitForSelector(".app-shell", { timeout: 25000 });
  await page.waitForTimeout(600);
}

const context = await browser.newContext({
  acceptDownloads: true,
  viewport: { width: 1280, height: 900 },
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await login(page);

// 打开文件传输助手
await page
  .locator(".conversation-list .conversation", { hasText: "文件传输助手" })
  .first()
  .click();
await page.waitForSelector('[data-testid="file-transfer-info"]', { timeout: 15000 });
const infoText = (await page.locator('[data-testid="file-transfer-info"]').innerText())
  .replace(/\s+/g, " ")
  .slice(0, 260);
console.log("说明卡:", infoText);

const cards = () => page.locator('[data-testid="file-message"]').count();
const before = await cards();

// 1) 一批冷门/可执行格式（8 个，正好在上限内）
await page.setInputFiles('[data-testid="file-input"]', FIXTURES.map((f) => f.path));
const toast = await page
  .waitForFunction(
    () => {
      const t = document.querySelector(".toast");
      return Boolean(t && /确认来源/.test(t.textContent ?? ""));
    },
    null,
    { timeout: 15000 },
  )
  .then(() => page.locator(".toast").innerText())
  .catch(() => "(无 toast)");
console.log("提示文案:", toast.replace(/\s+/g, " "));

await page.waitForFunction(
  (n) => document.querySelectorAll('[data-testid="file-message"]').length === n,
  before + FIXTURES.length,
  { timeout: 90000 },
);
const afterSmall = await cards();
assert.equal(afterSmall, before + FIXTURES.length, "8 个文件应全部发送成功");

const warnCount = await page.locator('[data-testid="file-message"] .file-warn').count();
console.log("带「可执行」标签的卡片数:", warnCount);
assert.ok(warnCount >= 5, `可执行标签数量不对：${warnCount}`);

// 2) 35MB msi 走分片
await page.setInputFiles('[data-testid="file-input"]', [bigPath]);
await page.waitForFunction(
  (n) => document.querySelectorAll('[data-testid="file-message"]').length === n,
  afterSmall + 1,
  { timeout: 240000 },
);
console.log("35MB .msi 分片上传成功");

// 3) 截图（浅色 + 深色）
await page.locator(".message-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(SHOTS, "all-file-formats-light.png") });

await page.evaluate(() => {
  localStorage.setItem(
    "paopao-theme-v2",
    JSON.stringify({ skin: "graphite", mode: "dark" }),
  );
});
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".app-shell", { timeout: 25000 });
await page
  .locator(".conversation-list .conversation", { hasText: "文件传输助手" })
  .first()
  .click();
await page.waitForTimeout(900);
await page.locator(".message-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(SHOTS, "all-file-formats-dark.png") });

console.log(
  JSON.stringify(
    { ok: true, sent: afterSmall - before + 1, warnCount, consoleErrors: errors },
    null,
    2,
  ),
);
assert.deepEqual(errors, [], "浏览器应有 0 报错");
await context.close();
await browser.close();
