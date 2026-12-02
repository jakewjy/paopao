import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright";

/**
 * 文件在线预览端到端回归：
 * 林一给苏晚发送 PDF / TXT / WAV / MP4 / XLSX / PPTX / 损坏的 XLSX，
 * 苏晚点文件卡片在应用内直接预览；PDF 用内置阅读器、TXT 显示文本、
 * WAV 显示播放器、MP4 显示视频、XLSX 显示表格和 sheet 切换、图片可缩放旋转；
 * PPTX 与损坏的 XLSX 显示降级说明与下载入口；预览里能下载、Esc 能关闭；
 * 移动端 390px 不横向溢出。
 *
 * 需要先启动 8787 服务（生产构建 dist/ 已就绪）：
 *   HOST=0.0.0.0 DB_PATH=.data/paopao.db pnpm start
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-file-preview.mjs
 *
 * 说明：PDF 预览依赖 Chromium 内置阅读器，这里用 channel: "chromium" 的新版
 * headless（自带 PDF 阅读器）；旧的 headless shell 会走“浏览器不支持”降级分支。
 * 视频用 scripts/fixtures/preview-sample.mp4（1 秒、32 KB 的 CC0 花朵样片），
 * 避免测试依赖外网或系统 ffmpeg。
 */

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const errors = [];
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-preview-"));

/** 生成一个最小但合法的 PDF（Chrome 内置阅读器能正常显示）。 */
function buildPdf() {
  const content = "BT /F1 22 Tf 64 760 Td (PaoPao file preview) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** 生成 1 秒 440Hz 的 WAV，用来验证音频预览。 */
function buildWav() {
  const sampleRate = 8000;
  const samples = sampleRate;
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.round(
      Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 0.2 * 32767,
    );
    data.writeInt16LE(value, index * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** 生成一张渐变 PNG，验证“以文件发送的图片”也能预览。 */
function buildPng(width, height) {
  const crcTable = new Uint32Array(256).map((_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
  });
  const crc32 = (buffer) => {
    let crc = 0xffffffff;
    for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeBuffer = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
    return Buffer.concat([length, typeBuffer, data, crc]);
  };
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    for (let x = 0; x < width; x += 1) {
      const offset = row + 1 + x * 3;
      raw[offset] = Math.round(246 - (x / width) * 70);
      raw[offset + 1] = Math.round(232 - (y / height) * 120);
      raw[offset + 2] = Math.round(224 - (x / width) * 80);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const TEXT = "会议纪要\n\n1. PDF、图片、视频、音频和文本都可以在聊天里直接预览。\n2. Office 文档与压缩包仍然下载后查看。\n";
const FILES = [
  { name: "产品计划-2026.pdf", bytes: buildPdf() },
  { name: "会议纪要.txt", bytes: Buffer.from(TEXT, "utf8") },
  { name: "语音备忘.wav", bytes: buildWav() },
  {
    name: "预览视频.mp4",
    bytes: readFileSync(path.join(process.cwd(), "scripts/fixtures/preview-sample.mp4")),
  },
  {
    name: "预算样表.xlsx",
    bytes: readFileSync(path.join(process.cwd(), "scripts/fixtures/preview-sample.xlsx")),
  },
  {
    name: "坏表格.xlsx",
    bytes: Buffer.from("this is not a zip package", "utf8"),
  },
  {
    name: "演示文稿.pptx",
    bytes: Buffer.concat([
      Buffer.from("PK\x03\x04", "binary"),
      Buffer.from("paopao-pptx-preview-fallback"),
    ]),
  },
  { name: "封面图.png", bytes: buildPng(480, 300) },
];
for (const file of FILES) {
  file.path = path.join(tmp, file.name);
  writeFileSync(file.path, file.bytes);
}

const browser = await chromium.launch({ headless: true, channel: "chromium" });

async function makePage(phone, label, viewport = { width: 1440, height: 960 }) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror ${label}: ${error.message}`));
  page.on("requestfailed", (request) => {
    errors.push(
      `requestfailed ${label}: ${request.url().slice(0, 140)} ${request.failure()?.errorText ?? ""}`,
    );
  });
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console ${label}: ${message.text()}`);
  });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  // 直接用接口登录再注入 token，避免登录页改版（密保问题 / 登录方式切换）
  // 让文件预览回归跟着一起挂；这里只验证登录后的文件链路。
  await page.evaluate(async (targetPhone) => {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: targetPhone, code: "123456" }),
    });
    const data = await response.json();
    if (!response.ok || !data.token) {
      throw new Error(data.error ?? "演示账号登录失败");
    }
    localStorage.setItem("paopao_token", data.token);
  }, phone);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(800);
  return { context, page };
}

/** 演示账号的昵称可能被改过，按手机号从会话接口解析当前昵称再点会话。 */
async function peerName(page, phone) {
  return page.evaluate(async (targetPhone) => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch("/api/conversations", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) return null;
    const data = await response.json();
    const list = Array.isArray(data) ? data : (data.conversations ?? []);
    const match = list.find(
      (item) => item.kind !== "group" && item.peer?.phone === targetPhone,
    );
    return match?.peer?.name ?? null;
  }, phone);
}

const cardFor = (page, name) =>
  page.locator('[data-testid="file-message"]', { hasText: name }).last();

const closePreview = async (page) => {
  await page.keyboard.press("Escape");
  await page.locator('[data-testid="file-preview"]').waitFor({ state: "detached" });
};

try {
  const a = await makePage("13800000001", "A-林一");
  const b = await makePage("13800000002", "B-苏晚");
  await b.page.waitForTimeout(1000);

  const suName = await peerName(a.page, "13800000002");
  const linName = await peerName(b.page, "13800000001");
  assert.ok(suName, "林一的会话列表里没有苏晚");
  assert.ok(linName, "苏晚的会话列表里没有林一");
  await a.page
    .locator(".conversation", { hasText: suName })
    .first()
    .evaluate((element) => element.click());
  await a.page.waitForTimeout(500);
  await b.page
    .locator(".conversation", { hasText: linName })
    .first()
    .evaluate((element) => element.click());
  await b.page.waitForTimeout(500);

  const before = await b.page.locator('[data-testid="file-message"]').count();
  await a.page.setInputFiles(
    '[data-testid="file-input"]',
    FILES.map((file) => file.path),
  );
  await b.page.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="file-message"]').length >= expected,
    before + FILES.length,
    { timeout: 40000 },
  );
  await b.page.waitForTimeout(800);
  for (const file of FILES) {
    assert.equal(
      (await cardFor(b.page, file.name).count()) > 0,
      true,
      `B 没有收到文件卡片：${file.name}`,
    );
  }

  // PDF：内置阅读器 + 预览内下载
  await cardFor(b.page, "产品计划-2026.pdf")
    .locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  await b.page.locator('[data-testid="file-preview"]').waitFor();
  const pdfFrame = b.page.locator('[data-testid="file-preview-pdf"]');
  await pdfFrame.waitFor({ timeout: 10000 });
  assert.match(await pdfFrame.getAttribute("src"), /^blob:/);
  await b.page.waitForTimeout(1200);
  await b.page.screenshot({ path: "shots/69-file-preview-pdf.png" });

  const [previewDownload] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 15000 }),
    b.page.locator('[data-testid="file-preview-download"]').click(),
  ]);
  assert.equal(previewDownload.suggestedFilename(), "产品计划-2026.pdf");
  assert.deepEqual(
    readFileSync(await previewDownload.path()),
    FILES[0].bytes,
    "预览里下载的 PDF 与原文件不一致",
  );
  await closePreview(b.page);

  // TXT：文本预览
  await cardFor(b.page, "会议纪要.txt").locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  const textPre = b.page.locator('[data-testid="file-preview-text"]');
  await textPre.waitFor({ timeout: 10000 });
  const textContent = await textPre.textContent();
  assert.ok(textContent?.includes("会议纪要"), `文本预览内容缺失：${textContent}`);
  assert.ok(textContent?.includes("Office 文档与压缩包"), "文本预览内容被截断");
  await b.page.waitForTimeout(500);
  await b.page.screenshot({ path: "shots/69-file-preview-text.png" });
  await closePreview(b.page);

  // WAV：音频播放器
  await cardFor(b.page, "语音备忘.wav").locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  const audio = b.page.locator('[data-testid="file-preview-audio"]');
  await audio.waitFor({ timeout: 10000 });
  await b.page.waitForFunction(
    () =>
      document.querySelector('[data-testid="file-preview-audio"]')?.readyState >= 1,
    undefined,
    { timeout: 10000 },
  );
  await closePreview(b.page);

  // MP4：视频播放器
  await cardFor(b.page, "预览视频.mp4").locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  const video = b.page.locator('[data-testid="file-preview-video"]');
  await video.waitFor({ timeout: 10000 });
  await b.page.waitForFunction(
    () =>
      document.querySelector('[data-testid="file-preview-video"]')?.readyState >= 1,
    undefined,
    { timeout: 10000 },
  );
  await b.page.waitForTimeout(500);
  await b.page.screenshot({ path: "shots/69-file-preview-video.png" });
  await closePreview(b.page);

  // XLSX：解析成表格，多工作表可切换
  await cardFor(b.page, "预算样表.xlsx").locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  const xlsx = b.page.locator('[data-testid="file-preview-xlsx"]');
  await xlsx.waitFor({ timeout: 15000 });
  const xlsxText = await xlsx.innerText();
  assert.match(xlsxText, /泡泡 · 2026 文件预览样表/, "xlsx 标题没有渲染");
  assert.match(xlsxText, /¥128,000/, "xlsx 数字格式没有生效");
  assert.match(xlsxText, /32\.0%/, "xlsx 百分比格式没有生效");
  assert.equal(
    await b.page.locator(".xlsx-tab").count(),
    3,
    "xlsx 的三个工作表 tab 没有出现",
  );
  await b.page.waitForTimeout(500);
  await b.page.screenshot({ path: "shots/69-file-preview-xlsx.png" });
  await b.page.locator('[data-testid="xlsx-tab-1"]').click();
  await b.page.waitForTimeout(300);
  assert.match(await xlsx.innerText(), /OOXML 解包与样式解析/, "切换工作表后内容不对");
  await closePreview(b.page);

  // 坏掉的 xlsx：降级说明 + 下载
  await cardFor(b.page, "坏表格.xlsx").locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  const xlsxError = b.page.locator('[data-testid="file-preview-xlsx-error"]');
  await xlsxError.waitFor({ timeout: 10000 });
  assert.match(await xlsxError.textContent(), /表格/);
  const [xlsxErrorDownload] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 15000 }),
    b.page.locator('[data-testid="file-preview-fallback-download"]').click(),
  ]);
  assert.equal(xlsxErrorDownload.suggestedFilename(), "坏表格.xlsx");
  await closePreview(b.page);

  // PPTX：仍然走「暂不支持在线预览 + 下载」
  await cardFor(b.page, "演示文稿.pptx").locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  const fallback = b.page.locator('[data-testid="file-preview-fallback"]');
  await fallback.waitFor({ timeout: 10000 });
  assert.match(await fallback.textContent(), /暂不支持在线预览/);
  await b.page.waitForTimeout(500);
  await b.page.screenshot({ path: "shots/69-file-preview-fallback.png" });
  const [fallbackDownload] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 15000 }),
    b.page.locator('[data-testid="file-preview-fallback-download"]').click(),
  ]);
  assert.equal(fallbackDownload.suggestedFilename(), "演示文稿.pptx");
  await closePreview(b.page);

  // PNG：图片预览 + 缩放 / 旋转
  await cardFor(b.page, "封面图.png").locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  const image = b.page.locator('[data-testid="file-preview-image"]');
  await image.waitFor({ timeout: 10000 });
  await b.page.waitForFunction(
    () =>
      document.querySelector('[data-testid="file-preview-image"]')?.naturalWidth > 0,
    undefined,
    { timeout: 10000 },
  );
  assert.equal(
    await image.evaluate((element) => element.naturalWidth),
    480,
    "图片预览尺寸不正确",
  );
  await b.page.locator('[data-testid="image-zoom-in"]').click();
  await b.page.waitForTimeout(250);
  assert.equal(
    await b.page.locator('[data-testid="image-zoom-reset"]').innerText(),
    "125%",
    "图片放大按钮没有生效",
  );
  assert.match(
    await image.evaluate((element) => element.style.transform),
    /scale\(1\.25\)/,
  );
  await b.page.locator('[data-testid="image-rotate"]').click();
  await b.page.waitForTimeout(250);
  assert.match(
    await image.evaluate((element) => element.style.transform),
    /rotate\(90deg\)/,
    "图片旋转没有生效",
  );
  await b.page.locator('[data-testid="image-zoom-reset"]').click();
  await b.page.waitForTimeout(250);
  assert.equal(
    await b.page.locator('[data-testid="image-zoom-reset"]').innerText(),
    "100%",
    "重置缩放没有生效",
  );
  await b.page.waitForTimeout(400);
  await b.page.screenshot({ path: "shots/69-file-preview-image.png" });
  await closePreview(b.page);

  // 卡片上的下载按钮仍然是一步下载，且不会打开预览
  const [cardDownload] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 15000 }),
    cardFor(b.page, "产品计划-2026.pdf").locator('[data-testid="file-download"]').click(),
  ]);
  assert.equal(cardDownload.suggestedFilename(), "产品计划-2026.pdf");
  assert.equal(await b.page.locator('[data-testid="file-preview"]').count(), 0);

  await b.page.screenshot({ path: "shots/69-file-preview-cards.png" });

  // 移动端
  const mobile = await makePage("13800000002", "mobile-苏晚", {
    width: 390,
    height: 844,
  });
  const mobilePeer = await peerName(mobile.page, "13800000001");
  assert.ok(mobilePeer, "移动端会话列表里没有林一");
  await mobile.page
    .locator(".conversation", { hasText: mobilePeer })
    .first()
    .evaluate((element) => element.click());
  await mobile.page.waitForTimeout(600);
  await cardFor(mobile.page, "产品计划-2026.pdf")
    .locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  await mobile.page.locator('[data-testid="file-preview"]').waitFor();
  await mobile.page.waitForTimeout(1200);
  const overflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `移动端预览横向溢出 ${overflow}px`);
  await mobile.page.screenshot({ path: "shots/69-file-preview-mobile.png" });

  // 手机端的 xlsx：表格在内部横向滚动，页面本身不能溢出
  await mobile.page.keyboard.press("Escape");
  await mobile.page
    .locator('[data-testid="file-preview"]')
    .waitFor({ state: "detached" });
  await cardFor(mobile.page, "预算样表.xlsx")
    .locator('[data-testid="file-open"]')
    .evaluate((element) => element.click());
  await mobile.page.locator('[data-testid="file-preview-xlsx"]').waitFor({ timeout: 15000 });
  await mobile.page.waitForTimeout(500);
  const mobileXlsxOverflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(mobileXlsxOverflow <= 2, `手机端 xlsx 横向溢出 ${mobileXlsxOverflow}px`);
  await mobile.page.screenshot({ path: "shots/69-file-preview-mobile-xlsx.png" });
  await mobile.context.close();

  assert.deepEqual(errors, [], `浏览器报错：\n${errors.join("\n")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        received: FILES.map((file) => file.name),
        screenshots: [
          "shots/69-file-preview-pdf.png",
          "shots/69-file-preview-text.png",
          "shots/69-file-preview-video.png",
          "shots/69-file-preview-xlsx.png",
          "shots/69-file-preview-fallback.png",
          "shots/69-file-preview-image.png",
          "shots/69-file-preview-cards.png",
          "shots/69-file-preview-mobile.png",
          "shots/69-file-preview-mobile-xlsx.png",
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
