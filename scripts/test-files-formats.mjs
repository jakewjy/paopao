import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

/**
 * 文件消息「更多格式」端到端回归：
 * 林一给苏晚发送 PDF / PPTX / Pages / 7Z / MP4，苏晚实时收到文件卡片并下载；
 * .exe 也能发（不再按扩展名拦截，只提示确认来源）；图片消息不回归；侧栏显示［文件］。
 *
 * 建议用独立端口和独立数据库跑，避免影响演示服务：
 *   mkdir -p /tmp/paopao-e2e/db && cp -R dist /tmp/paopao-e2e/dist
 *   cd /tmp/paopao-e2e && PORT=8799 DB_PATH=/tmp/paopao-e2e/db/paopao.db \
 *     node <repo>/server/src/index.ts
 *   BASE_URL=http://127.0.0.1:8799 PLAYWRIGHT_BROWSERS_PATH=... \
 *     node scripts/test-files-formats.mjs
 */

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const errors = [];
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-formats-"));

const FILES = [
  {
    name: "产品计划-2026.pdf",
    bytes: Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n",
    ),
  },
  {
    name: "季度汇报.pptx",
    bytes: Buffer.concat([
      Buffer.from("PK\x03\x04", "binary"),
      Buffer.from("paopao-pptx-fixture-2026"),
    ]),
  },
  {
    name: "设计稿.pages",
    bytes: Buffer.from("paopao-pages-fixture-2026"),
  },
  {
    name: "素材包.7z",
    bytes: Buffer.concat([
      Buffer.from("7z\xbc\xaf\x27\x1c", "binary"),
      Buffer.from("paopao-7z-fixture"),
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
const exePath = path.join(tmp, "小工具-1.0.exe");
writeFileSync(exePath, Buffer.from("MZ installer fixture"));
const pngPath = path.join(tmp, "回归图片.png");
writeFileSync(
  pngPath,
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
    "base64",
  ),
);

const browser = await chromium.launch({ headless: true });
const contextSettings = { viewport: { width: 1440, height: 960 }, acceptDownloads: true };

async function makePage(phone, label, settings = contextSettings) {
  const context = await browser.newContext(settings);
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

  await a.page.locator(".conversation", { hasText: "苏晚" }).first().click();
  await a.page.waitForTimeout(600);
  await b.page
    .locator(".conversation")
    .filter({ has: b.page.locator(".conversation-name", { hasText: /^林一$/ }) })
    .first()
    .click();
  await b.page.waitForTimeout(600);

  const beforeCount = await b.page.locator('[data-testid="file-message"]').count();

  await a.page.setInputFiles(
    '[data-testid="file-input"]',
    FILES.map((file) => file.path),
  );

  const expected = beforeCount + FILES.length;
  await a.page.waitForFunction(
    (count) => document.querySelectorAll('[data-testid="file-message"]').length >= count,
    expected,
    { timeout: 40000 },
  );
  await b.page.waitForFunction(
    (count) => document.querySelectorAll('[data-testid="file-message"]').length >= count,
    expected,
    { timeout: 40000 },
  );
  await b.page.waitForTimeout(600);

  for (const file of FILES) {
    const card = b.page.locator('[data-testid="file-message"]', { hasText: file.name });
    assert.equal(await card.count() >= 1, true, `B 没有收到：${file.name}`);
  }

  const chatWithLin = b.page
    .locator(".conversation")
    .filter({ has: b.page.locator(".conversation-name", { hasText: /^林一$/ }) })
    .first();
  const previewText = await chatWithLin.locator(".conversation-preview").textContent();
  assert.ok(previewText?.includes("［文件］"), `侧栏预览异常：${previewText}`);

  // 下载 PDF 并逐字节比对
  const pdfCard = b.page
    .locator('[data-testid="file-message"]', { hasText: FILES[0].name })
    .last();
  const [download] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 15000 }),
    pdfCard.locator('[data-testid="file-download"]').click(),
  ]);
  assert.equal(download.suggestedFilename(), FILES[0].name);
  const downloadedPath = await download.path();
  assert.ok(downloadedPath, "下载没有落盘");
  assert.deepEqual(readFileSync(downloadedPath), FILES[0].bytes);

  // 图片消息不回归
  await a.page.setInputFiles('.composer input[accept="image/*"]', pngPath);
  await b.page.waitForSelector(".image-message", { timeout: 20000 });
  const images = await b.page.locator(".image-message").count();
  assert.ok(images >= 1, "接收方没有收到图片消息");

  // .exe 照样能发：只弹一句「确认来源」，接收方多一张文件卡片
  await a.page.setInputFiles('[data-testid="file-input"]', exePath);
  await a.page.waitForSelector(".toast", { timeout: 8000 });
  const toastText = await a.page.locator(".toast").textContent();
  assert.match(toastText ?? "", /确认来源/);
  await b.page.waitForFunction(
    (count) =>
      document.querySelectorAll('[data-testid="file-message"]').length === count,
    expected + 1,
    { timeout: 20000 },
  );
  const afterExe = await b.page.locator('[data-testid="file-message"]').count();
  assert.equal(afterExe, expected + 1, ".exe 应该正常生成文件消息");

  await b.page.screenshot({ path: "shots/39-file-formats.png" });
  await a.page.screenshot({ path: "shots/39-file-formats-sender.png" });

  // 移动端不横向溢出
  const mobile = await makePage("13800000002", "mobile-苏晚", {
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
  });
  await mobile.page.waitForTimeout(400);
  await mobile.page
    .locator(".conversation")
    .filter({ has: mobile.page.locator(".conversation-name", { hasText: /^林一$/ }) })
    .first()
    .click();
  await mobile.page.waitForTimeout(800);
  const overflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `移动端横向溢出 ${overflow}px`);
  await mobile.page.screenshot({ path: "shots/40-file-formats-mobile.png" });
  await mobile.context.close();

  assert.deepEqual(errors, [], `浏览器报错：\n${errors.join("\n")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        received: FILES.map((file) => file.name),
        previewText,
        toastText,
        images,
        screenshots: [
          "shots/39-file-formats.png",
          "shots/39-file-formats-sender.png",
          "shots/40-file-formats-mobile.png",
        ],
        errors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
