import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

/**
 * 照片拖拽 / 待确认 / 批量上传 / 大图预览的端到端回归。
 *
 * 覆盖：
 * 1. 拖入照片只进入待发送区，不确认就不发送；
 * 2. 待发送区可以先点缩略图预览，也可以移除单张；
 * 3. 确认后一次性发送，接收方实时收到；
 * 4. 拖入非照片文件不再只提示：进入文件待发送区，不确认不发送（文件拖拽见 test-file-drag.mjs）；
 * 5. 多张照片并行上传（用慢速路由测最大并发），且消息顺序稳定；
 * 6. 大 JPEG 会在客户端先压缩，上传体积明显小于原图；
 * 7. 原有的“发送图片”按钮改为进入待发送区，不再立即发送；
 * 8. 点击聊天图片打开预览，焦点、保存、Esc、移动端都正常。
 *
 * 建议用一个带全新演示数据的独立服务，避免污染 .data/paopao.db：
 *   rm -f .data/photo-drag-test.db*
 *   STATIC_DIR=/tmp/drag-dist PORT=18888 DB_PATH=.data/photo-drag-test.db \
 *     node server/src/index.ts
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:18888 node scripts/test-photo-drag.mjs
 *
 * 默认 BASE_URL 为 http://127.0.0.1:8787，与其它浏览器测试一致。
 */

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const SHOTS = path.join(process.cwd(), "shots");
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-photo-drag-"));
const pickerPng = path.join(tmp, "picker-photo.png");
const bigJpeg = path.join(tmp, "large-photo.jpg");

// 1x1 PNG，用于验证“发送图片”按钮也会进入待发送区。
writeFileSync(
  pickerPng,
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
    "base64",
  ),
);

const errors = [];
const browser = await chromium.launch({ headless: true });

async function makePage(name, label, viewport = { width: 1440, height: 960 }) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror ${label}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console ${label}: ${message.text()}`);
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator(".demo-account", { hasText: name }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(900);
  return { context, page };
}

async function openChat(page, peer) {
  await page
    .locator(".conversation", {
      has: page.locator(".conversation-name", { hasText: new RegExp(`^${peer}$`) }),
    })
    .first()
    .click();
  await page.waitForTimeout(700);
}

/** 在页面里造 N 张真实 PNG，并触发 dragenter/dragover，保持 DataTransfer 到 drop。 */
async function startPhotoDrag(page, count, prefix) {
  await page.evaluate(
    async ({ count, prefix }) => {
      const dataTransfer = new DataTransfer();
      for (let index = 0; index < count; index += 1) {
        const canvas = document.createElement("canvas");
        canvas.width = 360;
        canvas.height = 240;
        const context = canvas.getContext("2d");
        const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
        gradient.addColorStop(0, index % 2 === 0 ? "#e0527a" : "#1f2a44");
        gradient.addColorStop(1, index % 2 === 0 ? "#f7b267" : "#64748b");
        context.fillStyle = gradient;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "rgba(255,255,255,.92)";
        context.font = "700 34px sans-serif";
        context.fillText(`待确认照片 ${index + 1}`, 72, 132);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        const file = new File([blob], `${prefix}-${index + 1}.png`, {
          type: "image/png",
        });
        dataTransfer.items.add(file);
      }
      window.__photoTestDataTransfer = dataTransfer;
      const chat = document.querySelector(".chat");
      for (const type of ["dragenter", "dragover"]) {
        chat.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer,
          }),
        );
      }
    },
    { count, prefix },
  );
}

async function finishDrop(page) {
  await page.evaluate(() => {
    const chat = document.querySelector(".chat");
    chat.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: window.__photoTestDataTransfer,
      }),
    );
  });
}

async function waitForImages(page, expected, timeout = 25000) {
  await page.waitForFunction(
    (count) => document.querySelectorAll(".image-message").length >= count,
    expected,
    { timeout },
  );
}

async function waitForDraft(page, count) {
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="photo-draft-item"]').length === expected,
    count,
    { timeout: 10000 },
  );
}

async function waitForDraftReady(page) {
  await page.waitForFunction(
    () => {
      const button = document.querySelector('[data-testid="photo-draft-send"]');
      return Boolean(button && !button.disabled);
    },
    null,
    { timeout: 20000 },
  );
}

const lightboxSelector = '[data-testid="image-lightbox"]';

try {
  const a = await makePage("林一", "A-林一");
  const b = await makePage("苏晚", "B-苏晚");
  await openChat(a.page, "苏晚");
  await openChat(b.page, "林一");

  const startA = await a.page.locator(".image-message").count();
  const startB = await b.page.locator(".image-message").count();

  // 1) 拖入 1 张照片：只进入待发送区，不确认就不发送
  await startPhotoDrag(a.page, 1, "待确认");
  const overlay = a.page.locator('[data-testid="drop-overlay"]');
  await overlay.waitFor({ state: "visible", timeout: 5000 });
  await a.page.locator(".chat").screenshot({
    path: path.join(SHOTS, "photo-drag-01-overlay.png"),
  });

  await finishDrop(a.page);
  const draft = a.page.locator('[data-testid="photo-draft"]');
  await draft.waitFor({ state: "visible", timeout: 5000 });
  await waitForDraft(a.page, 1);
  assert.equal(
    await a.page.locator(".image-message").count(),
    startA,
    "未确认时不应该出现图片消息",
  );
  assert.equal(
    await b.page.locator(".image-message").count(),
    startB,
    "未确认时接收方不应该收到图片",
  );
  assert.match(
    (await a.page.locator('[data-testid="photo-draft-send"]').textContent()) ?? "",
    /发送 1 张照片/,
    "待发送区确认按钮文案异常",
  );

  await a.page.locator(".chat").screenshot({
    path: path.join(SHOTS, "photo-drag-03-staged.png"),
  });

  // 待发送照片可以先预览
  await a.page.locator(".photo-draft-thumb").first().click();
  const pendingLightbox = a.page.locator(lightboxSelector);
  await pendingLightbox.waitFor({ state: "visible", timeout: 5000 });
  await a.page.waitForTimeout(220);
  await a.page.screenshot({ path: path.join(SHOTS, "photo-drag-02-pending-preview.png") });
  await a.page.keyboard.press("Escape");
  await pendingLightbox.waitFor({ state: "detached", timeout: 5000 });
  await a.page.waitForFunction(
    () => {
      const image = document.querySelector(".photo-draft-thumb img");
      return Boolean(image && image.complete && image.naturalWidth > 0);
    },
    null,
    { timeout: 5000 },
  );
  await a.page.waitForTimeout(250);

  // 确认后才发送
  await waitForDraftReady(a.page);
  await a.page.locator('[data-testid="photo-draft-send"]').click();
  await waitForImages(a.page, startA + 1);
  await waitForImages(b.page, startB + 1);
  await draft.waitFor({ state: "detached", timeout: 5000 });
  await a.page.waitForTimeout(260);
  await a.page.locator(".chat").screenshot({
    path: path.join(SHOTS, "photo-drag-04-sent.png"),
  });

  // 2) 接收方点击图片：焦点、保存、Esc、焦点恢复
  await b.page.locator(".image-message").last().click();
  const lightbox = b.page.locator(lightboxSelector);
  await lightbox.waitFor({ state: "visible", timeout: 5000 });
  const previewImage = await lightbox.locator("img").evaluate((image) => ({
    complete: image.complete,
    width: image.naturalWidth,
    height: image.naturalHeight,
  }));
  assert.deepEqual(
    {
      complete: previewImage.complete,
      width: previewImage.width > 0,
      height: previewImage.height > 0,
    },
    { complete: true, width: true, height: true },
    "预览图没有正常加载",
  );
  await b.page.waitForFunction(
    () =>
      Boolean(
        document
          .querySelector('[data-testid="image-lightbox"]')
          ?.contains(document.activeElement),
      ),
    null,
    { timeout: 3000 },
  );
  const focusOnOpen = await b.page.evaluate(() => ({
    inDialog: Boolean(
      document
        .querySelector('[data-testid="image-lightbox"]')
        ?.contains(document.activeElement),
    ),
    closeButton: document.activeElement?.classList.contains("close") ?? false,
  }));
  assert.deepEqual(
    focusOnOpen,
    { inDialog: true, closeButton: true },
    "预览打开后焦点没有落在关闭按钮上",
  );
  await b.page.keyboard.press("Tab");
  assert.equal(
    await b.page.evaluate(() =>
      Boolean(
        document
          .querySelector('[data-testid="image-lightbox"]')
          ?.contains(document.activeElement),
      ),
    ),
    true,
    "Tab 焦点跑到了预览层之外",
  );
  const [download] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 10000 }),
    b.page.locator('[data-testid="image-save"]').click(),
  ]);
  assert.match(download.suggestedFilename(), /\.png$/, "保存下来的图片扩展名不正确");
  assert.match(
    (await b.page.locator('[data-testid="image-save"]').textContent()) ?? "",
    /已保存/,
    "保存后按钮没有反馈",
  );
  await b.page.waitForTimeout(260);
  await b.page.screenshot({ path: path.join(SHOTS, "photo-drag-05-preview.png") });
  await b.page.keyboard.press("Escape");
  await lightbox.waitFor({ state: "detached", timeout: 5000 });
  assert.equal(
    await b.page.evaluate(
      () => document.activeElement?.classList.contains("image-message") ?? false,
    ),
    true,
    "关闭预览后焦点没有回到图片",
  );

  // 3) 两张进入待发送区，移除一张，再确认发送剩下的
  const beforeRemoveA = await a.page.locator(".image-message").count();
  const beforeRemoveB = await b.page.locator(".image-message").count();
  await startPhotoDrag(a.page, 2, "移除测试");
  await a.page.locator('[data-testid="drop-overlay"]').waitFor({ state: "visible" });
  await finishDrop(a.page);
  await waitForDraft(a.page, 2);
  await a.page.locator(".photo-draft-remove").first().click();
  await waitForDraft(a.page, 1);
  await waitForDraftReady(a.page);
  await a.page.locator('[data-testid="photo-draft-send"]').click();
  await waitForImages(a.page, beforeRemoveA + 1);
  await waitForImages(b.page, beforeRemoveB + 1);

  // 4) 非照片文件不再只提示：进入文件待发送区（文件行），不确认不发送
  const beforeFileA = await a.page.locator('[data-testid="file-message"]').count();
  const beforeFileB = await b.page.locator('[data-testid="file-message"]').count();
  await a.page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["hello"], "说明.txt", { type: "text/plain" }));
    const chat = document.querySelector(".chat");
    for (const type of ["dragenter", "dragover", "drop"]) {
      chat.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
      );
    }
  });
  const fileDraftItem = a.page.locator('[data-testid="file-draft-item"]');
  await fileDraftItem.first().waitFor({ state: "visible", timeout: 5000 });
  assert.equal(
    await fileDraftItem.count(),
    1,
    "非照片文件应该进入文件待发送区",
  );
  assert.equal(
    await a.page.locator('[data-testid="photo-draft-item"]').count(),
    0,
    "非照片文件不应进入照片缩略图区",
  );
  assert.match(
    (await a.page.locator('[data-testid="photo-draft"]').textContent()) ?? "",
    /1 个文件待发送/,
    "文件待发送区标题异常",
  );
  assert.equal(
    await a.page.locator('[data-testid="file-message"]').count(),
    beforeFileA,
    "未确认时不应该发送文件",
  );
  assert.equal(
    await b.page.locator('[data-testid="file-message"]').count(),
    beforeFileB,
    "未确认时接收方不应该收到文件",
  );
  // 清空，避免影响后续照片步骤
  await a.page.locator(".photo-draft-clear").click();
  await a.page
    .locator('[data-testid="photo-draft"]')
    .waitFor({ state: "detached", timeout: 5000 });
  assert.equal(
    await a.page.locator('[data-testid="file-message"]').count(),
    beforeFileA,
    "清空待发送区后不应该发送文件",
  );

  // 5) “发送图片”按钮也先进入待发送区
  const beforePickerA = await a.page.locator(".image-message").count();
  const beforePickerB = await b.page.locator(".image-message").count();
  await a.page.setInputFiles('.composer input[accept="image/*"]', pickerPng);
  await draft.waitFor({ state: "visible", timeout: 5000 });
  await waitForDraft(a.page, 1);
  assert.equal(
    await a.page.locator(".image-message").count(),
    beforePickerA,
    "选择图片后不应立即发送",
  );
  await waitForDraftReady(a.page);
  await a.page.locator('[data-testid="photo-draft-send"]').click();
  await waitForImages(a.page, beforePickerA + 1);
  await waitForImages(b.page, beforePickerB + 1);

  // 6) 并行上传：故意让每个上传慢 450ms，3 张应该同时在飞
  const mediaRoute = /\/api\/conversations\/[^/]+\/media/;
  let activeUploads = 0;
  let maxActiveUploads = 0;
  const uploadSizes = [];
  await a.page.route(mediaRoute, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    activeUploads += 1;
    maxActiveUploads = Math.max(maxActiveUploads, activeUploads);
    uploadSizes.push(route.request().postDataBuffer()?.length ?? 0);
    await new Promise((resolve) => setTimeout(resolve, 450));
    await route.continue();
    activeUploads -= 1;
  });

  const beforeParallelA = await a.page.locator(".image-message").count();
  const beforeParallelB = await b.page.locator(".image-message").count();
  await startPhotoDrag(a.page, 3, "并行上传");
  await a.page.locator('[data-testid="drop-overlay"]').waitFor({ state: "visible" });
  await finishDrop(a.page);
  await waitForDraft(a.page, 3);
  await waitForDraftReady(a.page);
  const parallelStartedAt = Date.now();
  await a.page.locator('[data-testid="photo-draft-send"]').click();
  await waitForImages(a.page, beforeParallelA + 3);
  await waitForImages(b.page, beforeParallelB + 3);
  const parallelMs = Date.now() - parallelStartedAt;
  assert.ok(
    maxActiveUploads >= 2,
    `照片上传没有并行：最大并发 ${maxActiveUploads}`,
  );

  // 7) 大 JPEG 上传前会被压缩，上传体积应明显小于原图
  const big = await a.page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2200;
    canvas.height = 1500;
    const context = canvas.getContext("2d");
    const imageData = context.createImageData(canvas.width, canvas.height);
    let seed = 123456789;
    for (let index = 0; index < imageData.data.length; index += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      imageData.data[index] = seed & 255;
      imageData.data[index + 1] = (seed >> 8) & 255;
      imageData.data[index + 2] = (seed >> 16) & 255;
      imageData.data[index + 3] = 255;
    }
    context.putImageData(imageData, 0, 0);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.94),
    );
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return { base64: btoa(binary), size: blob.size };
  });
  assert.ok(big.size > 2.5 * 1024 * 1024, `测试用的 JPEG 不够大：${big.size}`);
  writeFileSync(bigJpeg, Buffer.from(big.base64, "base64"));
  const beforeBigA = await a.page.locator(".image-message").count();
  const beforeBigB = await b.page.locator(".image-message").count();
  await a.page.setInputFiles('.composer input[accept="image/*"]', bigJpeg);
  await draft.waitFor({ state: "visible", timeout: 5000 });
  await waitForDraft(a.page, 1);
  await waitForDraftReady(a.page);
  const uploadsBeforeBig = uploadSizes.length;
  await a.page.locator('[data-testid="photo-draft-send"]').click();
  await waitForImages(a.page, beforeBigA + 1);
  await waitForImages(b.page, beforeBigB + 1);
  assert.ok(
    uploadSizes.length > uploadsBeforeBig,
    "没有捕获到大图上传请求",
  );
  const uploadedBigSize = uploadSizes[uploadSizes.length - 1];
  assert.ok(
    uploadedBigSize < big.size * 0.85,
    `大图没有被压缩：原图 ${big.size}，上传 ${uploadedBigSize}`,
  );
  await a.page.unroute(mediaRoute);

  // 8) 移动端：进入待发送区、确认、预览不溢出
  const mobilePhotoPath = path.join(tmp, "mobile-photo.png");
  const mobilePhotoBase64 = await a.page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 420;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
    gradient.addColorStop(0, "#e0527a");
    gradient.addColorStop(1, "#f7b267");
    context.fillStyle = gradient;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "rgba(255,255,255,.92)";
    context.font = "700 42px sans-serif";
    context.fillText("手机端待发送", 150, 230);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  });
  writeFileSync(mobilePhotoPath, Buffer.from(mobilePhotoBase64, "base64"));

  const mobile = await makePage("苏晚", "mobile-苏晚", {
    width: 390,
    height: 844,
  });
  await openChat(mobile.page, "林一");
  const mobileBefore = await mobile.page.locator(".image-message").count();
  await mobile.page.setInputFiles('.composer input[accept="image/*"]', mobilePhotoPath);
  await mobile.page.locator('[data-testid="photo-draft"]').waitFor({
    state: "visible",
    timeout: 5000,
  });
  await mobile.page.locator(".chat").screenshot({
    path: path.join(SHOTS, "photo-drag-06-mobile-staged.png"),
  });
  await waitForDraftReady(mobile.page);
  await mobile.page.locator('[data-testid="photo-draft-send"]').click();
  await waitForImages(mobile.page, mobileBefore + 1);
  await mobile.page.locator(".image-message").first().click();
  const mobileLightbox = mobile.page.locator(lightboxSelector);
  await mobileLightbox.waitFor({ state: "visible", timeout: 5000 });
  const mobileBox = await mobileLightbox.locator(".photo-lightbox-stage img").boundingBox();
  assert.ok(mobileBox, "移动端预览图没有渲染");
  assert.ok(mobileBox.width <= 390 + 1, `移动端预览图过宽：${mobileBox.width}`);
  assert.ok(mobileBox.height <= 844 + 1, `移动端预览图过高：${mobileBox.height}`);
  const overflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 1, `移动端出现横向溢出：${overflow}px`);
  await mobile.page.locator(".photo-lightbox-action.close").click();
  await mobileLightbox.waitFor({ state: "detached", timeout: 5000 });
  await mobile.context.close();

  assert.deepEqual(errors, [], `浏览器报错：\n${errors.join("\n")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        stagedBeforeSend: { sender: startA, receiver: startB },
        maxActiveUploads,
        parallelUploadMs: parallelMs,
        uploadSizes,
        largeJpeg: {
          original: big.size,
          uploaded: uploadedBigSize,
          ratio: Number((uploadedBigSize / big.size).toFixed(3)),
        },
        previewImage,
        mobilePreview: {
          width: Math.round(mobileBox.width),
          height: Math.round(mobileBox.height),
        },
        errors,
      },
      null,
      2,
    ),
  );

  await a.context.close();
  await b.context.close();
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
