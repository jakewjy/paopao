import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

/**
 * 文件消息端到端回归：
 * 林一（A）给苏晚（B）发送 PDF / XLSX / MP4，B 实时收到文件卡片，
 * 点击下载拿回原文件；.exe 被拦截；侧栏显示［文件］预览。
 *
 * 需要先启动 8787 服务（生产构建 dist/ 已就绪）：
 *   HOST=0.0.0.0 DB_PATH=.data/paopao.db pnpm start
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-files.mjs
 */

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const errors = [];
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-files-"));

const FILES = [
  {
    name: "产品计划-2026.pdf",
    bytes: Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n",
    ),
  },
  {
    name: "预算表 终版.xlsx",
    bytes: Buffer.concat([
      Buffer.from("PK\x03\x04", "binary"),
      Buffer.from("paopao-xlsx-fixture-2026"),
    ]),
  },
  {
    name: "演示视频.mp4",
    bytes: Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from("ftypmp42"),
      Buffer.from("paopao-mp4-fixture"),
    ]),
  },
];

for (const file of FILES) {
  file.path = path.join(tmp, file.name);
  writeFileSync(file.path, file.bytes);
}
const exePath = path.join(tmp, "危险程序.exe");
writeFileSync(exePath, Buffer.from("MZ paopao exe fixture"));

const browser = await chromium.launch({ headless: true });

async function makePage(phone, label) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror ${label}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console ${label}: ${message.text()}`);
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入|注册并进入/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(800);
  return { context, page };
}

try {
  const a = await makePage("13800000001", "A-林一");
  const b = await makePage("13800000002", "B-苏晚");
  await b.page.waitForTimeout(1200);

  // A 打开与苏晚的聊天
  await a.page.locator(".conversation", { hasText: "苏晚" }).first().click();
  await a.page.waitForTimeout(600);
  // B 打开与林一的聊天，保持实时接收
  await b.page.locator(".conversation", { hasText: "林一" }).first().click();
  await b.page.waitForTimeout(600);

  const beforeCount = await b.page.locator('[data-testid="file-message"]').count();

  // A 一次选择 3 个文件
  await a.page.setInputFiles(
    '[data-testid="file-input"]',
    FILES.map((file) => file.path),
  );

  // A 侧乐观插入
  await a.page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="file-message"]').length >= expected,
    beforeCount + FILES.length,
    { timeout: 30000 },
  );

  // B 侧实时收到
  await b.page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="file-message"]').length >= expected,
    beforeCount + FILES.length,
    { timeout: 30000 },
  );
  await b.page.waitForTimeout(500);

  for (const file of FILES) {
    const cards = b.page.locator('[data-testid="file-message"]', { hasText: file.name });
    assert.equal(await cards.count() >= 1, true, `B 没有收到文件卡片：${file.name}`);
  }

  // 侧栏预览
  const previewText = await b.page
    .locator(".conversation", { hasText: "林一" })
    .locator(".conversation-preview")
    .textContent();
  assert.ok(
    previewText?.includes("［文件］"),
    `侧栏预览没有显示文件：${previewText}`,
  );

  // 下载第一个 PDF 并与原字节比对
  const firstCard = b.page
    .locator('[data-testid="file-message"]', { hasText: FILES[0].name })
    .last();
  const [download] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 15000 }),
    firstCard.locator('[data-testid="file-download"]').click(),
  ]);
  assert.equal(download.suggestedFilename(), FILES[0].name);
  const downloadedPath = await download.path();
  assert.ok(downloadedPath, "下载没有落盘");
  assert.deepEqual(readFileSync(downloadedPath), FILES[0].bytes);

  // .exe 被客户端拦截，且不会新增卡片
  await a.page.setInputFiles('[data-testid="file-input"]', exePath);
  await a.page.waitForSelector(".toast", { timeout: 8000 });
  const toastText = await a.page.locator(".toast").textContent();
  assert.match(toastText ?? "", /不支持/);
  await a.page.waitForTimeout(800);
  const afterExeCount = await b.page.locator('[data-testid="file-message"]').count();
  assert.equal(afterExeCount, beforeCount + FILES.length, ".exe 不应产生文件消息");

  await b.page.screenshot({ path: "shots/35-file-messages.png", fullPage: false });
  await a.page.screenshot({ path: "shots/35-file-messages-sender.png", fullPage: false });

  // 移动端不溢出
  const mobile = await makePage("13800000002", "mobile-苏晚");
  await mobile.page.setViewportSize({ width: 390, height: 844 });
  await mobile.page.waitForTimeout(400);
  await mobile.page.locator(".conversation", { hasText: "林一" }).first().click();
  await mobile.page.waitForTimeout(600);
  const overflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `移动端横向溢出 ${overflow}px`);
  await mobile.page.screenshot({ path: "shots/36-file-messages-mobile.png" });
  await mobile.context.close();

  assert.deepEqual(errors, [], `浏览器报错：\n${errors.join("\n")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        received: FILES.map((file) => file.name),
        previewText,
        toastText,
        screenshots: [
          "shots/35-file-messages.png",
          "shots/35-file-messages-sender.png",
          "shots/36-file-messages-mobile.png",
        ],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
