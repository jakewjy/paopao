import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import {
  MAX_FILE_BYTES,
  MAX_FILE_SIZE_LABEL,
} from "../shared/fileTransfer.ts";

/**
 * 文件拖拽进聊天区 · 待确认 · 统一发送的端到端回归（FILE_DRAG_SPEC.md §测试）。
 *
 * 覆盖 9 组用例：
 * 1. 拖入 PDF：遮罩出现 → 松手不发送 → 待发送区出现文件行 → 确认后对方实时收到；
 * 2. 一次拖入 PDF / DOCX / ZIP：按添加顺序进待发送区，确认后按顺序到达，下载字节一致；
 * 3. 超过单文件上限（shared/fileTransfer.ts 的 MAX_FILE_BYTES）、空文件：被拦截并提示；
 *    .exe 不再拦截（任何格式都能发），只提示「确认来源」，进待发送区后再移除；
 * 4. 混合拖入 1 张照片 + 1 个文件：分别进缩略图区和文件列表，确认后都到达；
 * 5. 移除单个文件、清空待发送区都正常，且不发送；
 * 6. 发送中再拖入被拒绝；上传 500 时失败行标红，重试成功；
 * 7. 拖到聊天区以外（侧栏 / 窗口空白）drop 被 preventDefault，页面不跳转；
 * 8. 照片回归：拖入照片仍先进入待发送区，不确认不发送；
 * 9. 移动端 390px 待发送区不横向溢出；回形针发送文件不回归。
 *
 * 用独立数据库和独立静态目录跑（避免污染线上库 / 被并发构建改写）：
 *   rm -f .data/file-drag-test.db*
 *   STATIC_DIR=<已验证的构建目录> PORT=18889 DB_PATH=$PWD/.data/file-drag-test.db \
 *     node server/src/index.ts
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:18889 node scripts/test-file-drag.mjs
 *
 * 单文件上限不写死：从 shared/fileTransfer.ts 读取 MAX_FILE_BYTES / MAX_FILE_SIZE_LABEL，
 * 与客户端拦截、服务端校验共用同一份数字。
 */

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const SHOTS = path.join(process.cwd(), "shots");
mkdirSync(SHOTS, { recursive: true });
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-file-drag-"));

const PDF_MIME = "application/pdf";
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const ZIP_MIME = "application/zip";
/** 超限夹具：比共享上限多 1MB，页面里按 size 分配，不上传。 */
const OVERSIZE_BYTES = MAX_FILE_BYTES + 1024 * 1024;

/** 真实 PDF 头，下载后逐字节比对。 */
function pdfBytes(marker) {
  return Buffer.from(
    `%PDF-1.4\n% paopao ${marker}\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`,
  );
}

/** DOCX / ZIP 都以 "PK" 开头。 */
function zipLikeBytes(marker) {
  return Buffer.concat([
    Buffer.from("PK\x03\x04", "binary"),
    Buffer.from(`paopao-${marker}-fixture`),
  ]);
}

const fixtures = {
  pdf: { name: "拖拽合同-2026.pdf", mime: PDF_MIME, bytes: pdfBytes("pdf-one") },
  orderPdf: { name: "顺序-01.pdf", mime: PDF_MIME, bytes: pdfBytes("order-01") },
  orderDocx: {
    name: "顺序-02.docx",
    mime: DOCX_MIME,
    bytes: zipLikeBytes("docx-02"),
  },
  orderZip: {
    name: "顺序-03.zip",
    mime: ZIP_MIME,
    bytes: zipLikeBytes("zip-03"),
  },
  mixedPdf: {
    name: "混合文件-说明.pdf",
    mime: PDF_MIME,
    bytes: pdfBytes("mixed-pdf"),
  },
  appendZip: {
    name: "追加-素材.zip",
    mime: ZIP_MIME,
    bytes: zipLikeBytes("append-zip"),
  },
  sendingPdf: {
    name: "发送中-批次.pdf",
    mime: PDF_MIME,
    bytes: pdfBytes("sending-batch"),
  },
  rejectedTxt: {
    name: "拖入被拒.txt",
    mime: "text/plain",
    bytes: Buffer.from("rejected while sending"),
  },
  retryPdf: {
    name: "重试文件.pdf",
    mime: PDF_MIME,
    bytes: pdfBytes("retry-me"),
  },
  outsideTxt: {
    name: "外部拖放.txt",
    mime: "text/plain",
    bytes: Buffer.from("outside chat drop"),
  },
  longName: {
    name: "这是一个特别特别长的文件名用于验证待发送区单行省略效果-2026-11-11.pdf",
    mime: PDF_MIME,
    bytes: pdfBytes("long-name"),
  },
  longNameZip: {
    name: "另一个很长很长的压缩包文件名用于验证移动端待发送区不横向溢出-2026-11-11.zip",
    mime: ZIP_MIME,
    bytes: zipLikeBytes("long-name-zip"),
  },
  paperclipPdf: {
    name: "回形针-报告.pdf",
    mime: PDF_MIME,
    bytes: pdfBytes("paperclip"),
  },
  exe: {
    name: "危险程序.exe",
    mime: "application/x-msdownload",
    bytes: Buffer.from("MZ blocked fixture"),
  },
  empty: {
    name: "空文件.txt",
    mime: "text/plain",
    bytes: Buffer.alloc(0),
  },
  oversized: {
    name: "超大文件.pdf",
    mime: PDF_MIME,
    bytes: Buffer.alloc(0),
    size: OVERSIZE_BYTES,
  },
};

const paperclipPath = path.join(tmp, fixtures.paperclipPdf.name);
writeFileSync(paperclipPath, fixtures.paperclipPdf.bytes);

const SELECTOR = {
  chat: ".chat",
  overlay: '[data-testid="drop-overlay"]',
  tray: '[data-testid="photo-draft"]',
  photoItem: '[data-testid="photo-draft-item"]',
  fileList: '[data-testid="file-draft-list"]',
  fileItem: '[data-testid="file-draft-item"]',
  fileRemove: '[data-testid="file-draft-remove"]',
  send: '[data-testid="photo-draft-send"]',
  clear: ".photo-draft-clear",
  toast: ".toast",
  fileMessage: '[data-testid="file-message"]',
  imageMessage: ".image-message",
};

const shots = [];
const groups = [];
const errors = [];
const browser = await chromium.launch({ headless: true });

function shotPath(name) {
  const target = path.join(SHOTS, `file-drag-${name}.png`);
  shots.push(`shots/file-drag-${name}.png`);
  return target;
}

async function makePage(name, label, viewport = { width: 1440, height: 960 }) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (error) =>
    errors.push(`pageerror ${label}: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console ${label}: ${message.text()}`);
    }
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
      has: page.locator(".conversation-name", {
        hasText: new RegExp(`^${peer}$`),
      }),
    })
    .first()
    .click();
  await page.waitForTimeout(700);
}

/** File 描述子：base64 保留真实字节；size 用于页面里造超限大文件；photo 造真实 PNG。 */
function descriptor(fixture) {
  const result = {
    name: fixture.name,
    mime: fixture.mime,
    base64: fixture.bytes.toString("base64"),
  };
  // 超限大文件不在 Node 里真造，只把大小传给页面，由页面 allocate。
  if (typeof fixture.size === "number") result.size = fixture.size;
  return result;
}

/**
 * 在页面里用 DataTransfer 造文件并触发 dragenter/dragover（遮罩出现），
 * drop 由 finishChatDrop 单独派发，方便断言「遮罩出现但还没松手」。
 */
async function dispatchChatDrag(page, descriptors) {
  await page.evaluate(async ({ descriptors }) => {
    function bytesFromBase64(base64) {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      return bytes;
    }

    async function photoBlob(marker) {
      const canvas = document.createElement("canvas");
      canvas.width = 360;
      canvas.height = 240;
      const context = canvas.getContext("2d");
      const gradient = context.createLinearGradient(
        0,
        0,
        canvas.width,
        canvas.height,
      );
      gradient.addColorStop(0, "#e0527a");
      gradient.addColorStop(1, "#f7b267");
      context.fillStyle = gradient;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "rgba(255,255,255,.92)";
      context.font = "700 34px sans-serif";
      context.fillText(marker ?? "拖拽照片", 60, 132);
      return await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
    }

    const dataTransfer = new DataTransfer();
    for (const descriptor of descriptors) {
      let blob;
      if (descriptor.photo) {
        blob = await photoBlob(descriptor.text);
      } else if (typeof descriptor.size === "number") {
        blob = new Blob([new Uint8Array(descriptor.size)], {
          type: descriptor.mime ?? "",
        });
      } else {
        blob = new Blob([bytesFromBase64(descriptor.base64)], {
          type: descriptor.mime ?? "",
        });
      }
      dataTransfer.items.add(
        new File([blob], descriptor.name, { type: descriptor.mime ?? "" }),
      );
    }
    window.__fileDragDataTransfer = dataTransfer;
    const chat = document.querySelector(".chat");
    if (!chat) throw new Error("找不到 .chat 元素");
    for (const type of ["dragenter", "dragover"]) {
      chat.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      );
    }
  }, { descriptors });
}

async function finishChatDrop(page) {
  await page.evaluate(() => {
    const chat = document.querySelector(".chat");
    if (!chat) throw new Error("找不到 .chat 元素");
    chat.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: window.__fileDragDataTransfer,
      }),
    );
  });
}

async function dragAndDrop(page, descriptors) {
  await dispatchChatDrag(page, descriptors);
  await finishChatDrop(page);
}

async function waitForToast(page, pattern, timeout = 8000) {
  await page.waitForFunction(
    (source) => {
      const toast = document.querySelector(".toast");
      if (!toast) return false;
      return new RegExp(source).test(toast.textContent ?? "");
    },
    pattern.source,
    { timeout },
  );
  return (await page.locator(SELECTOR.toast).first().textContent()) ?? "";
}

async function waitForFileRows(page, count, timeout = 12000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="file-draft-item"]').length ===
      expected,
    count,
    { timeout },
  );
}

async function waitForPhotoRows(page, count, timeout = 12000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="photo-draft-item"]').length ===
      expected,
    count,
    { timeout },
  );
}

async function waitForFileMessages(page, count, timeout = 30000) {
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="file-message"]').length >=
      expected,
    count,
    { timeout },
  );
}

async function waitForImageMessages(page, count, timeout = 30000) {
  await page.waitForFunction(
    (expected) => document.querySelectorAll(".image-message").length >= expected,
    count,
    { timeout },
  );
}

async function waitForDraftReady(page, timeout = 25000) {
  await page.waitForFunction(
    () => {
      const button = document.querySelector('[data-testid="photo-draft-send"]');
      return Boolean(button && !button.disabled);
    },
    null,
    { timeout },
  );
}

async function waitForTrayGone(page, timeout = 30000) {
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="photo-draft"]'),
    null,
    { timeout },
  );
}

async function waitForOverlayGone(page, timeout = 5000) {
  await page.waitForFunction(
    () => {
      const overlay = document.querySelector('[data-testid="drop-overlay"]');
      if (!overlay) return true;
      const style = getComputedStyle(overlay);
      return (
        style.display === "none" ||
        style.visibility === "hidden" ||
        overlay.getBoundingClientRect().height === 0
      );
    },
    null,
    { timeout },
  );
}

async function counts(page) {
  return page.evaluate(() => ({
    fileMessages: document.querySelectorAll('[data-testid="file-message"]')
      .length,
    imageMessages: document.querySelectorAll(".image-message").length,
  }));
}

async function trayText(page) {
  return (await page.locator(SELECTOR.tray).first().textContent()) ?? "";
}

async function sendLabel(page) {
  return (await page.locator(SELECTOR.send).first().textContent()) ?? "";
}

async function fileRowTexts(page) {
  return page.$$eval('[data-testid="file-draft-item"]', (nodes) =>
    nodes.map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim()),
  );
}

function startGroup(id, name) {
  const group = { id, name, ok: false };
  groups.push(group);
  return group;
}

try {
  const a = await makePage("林一", "A-林一");
  const b = await makePage("苏晚", "B-苏晚");
  await openChat(a.page, "苏晚");
  await openChat(b.page, "林一");

  let aCounts = await counts(a.page);
  let bCounts = await counts(b.page);

  // ---------------------------------------------------------------------
  // 1) 拖入 PDF：遮罩 → 松手不发送 → 待发送区 → 确认后对方实时收到
  // ---------------------------------------------------------------------
  const group1 = startGroup(1, "拖入 PDF → 确认 → 对方收到文件卡片");
  await dispatchChatDrag(a.page, [descriptor(fixtures.pdf)]);
  const overlay1 = a.page.locator(SELECTOR.overlay).first();
  await overlay1.waitFor({ state: "visible", timeout: 5000 });
  const overlayText =
    (await overlay1.locator(".chat-drop-card").textContent()) ?? "";
  assert.match(overlayText, /松手添加文件/, `遮罩标题异常：${overlayText}`);
  assert.match(overlayText, /照片先预览确认/, `遮罩说明异常：${overlayText}`);
  assert.match(overlayText, /文件确认后统一发送/, `遮罩说明异常：${overlayText}`);
  assert.match(
    overlayText,
    new RegExp(`单个不超过 ${MAX_FILE_SIZE_LABEL}`),
    `遮罩说明异常：${overlayText}`,
  );
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("01-overlay"),
  });

  await finishChatDrop(a.page);
  await a.page.locator(SELECTOR.tray).first().waitFor({
    state: "visible",
    timeout: 5000,
  });
  await waitForFileRows(a.page, 1);
  await waitForOverlayGone(a.page);
  assert.equal(
    (await counts(a.page)).fileMessages,
    aCounts.fileMessages,
    "未确认时发送方不应该出现文件消息",
  );
  assert.equal(
    (await counts(b.page)).fileMessages,
    bCounts.fileMessages,
    "未确认时接收方不应该收到文件消息",
  );

  const stagedTitle1 = await trayText(a.page);
  assert.match(stagedTitle1, /1 个文件待发送/, `待发送区标题异常：${stagedTitle1}`);
  const stagedRow1 = await a.page
    .locator(SELECTOR.fileItem)
    .first()
    .evaluate((node) => ({
      text: node.textContent ?? "",
      badge: node.querySelector(".file-badge")?.textContent ?? "",
      removeButtons: node.querySelectorAll('[data-testid="file-draft-remove"]')
        .length,
      previewButtons: node.querySelectorAll('[data-testid="file-open"]').length,
      editableFields: node.querySelectorAll("input, textarea").length,
      titledDescendant: Array.from(node.querySelectorAll("[title]")).some(
        (element) => element.getAttribute("title") === "拖拽合同-2026.pdf",
      ),
    }));
  assert.match(stagedRow1.text, /拖拽合同-2026\.pdf/, "文件行没有显示文件名");
  assert.match(stagedRow1.badge, /PDF/i, "文件行缺少扩展名徽标");
  assert.match(
    stagedRow1.text,
    /\d+(?:\.\d+)?\s?(?:B|KB|MB|GB)/,
    "文件行没有显示大小",
  );
  assert.equal(stagedRow1.removeButtons, 1, "文件行缺少移除按钮");
  assert.equal(stagedRow1.previewButtons, 0, "文件行不应该有预览入口");
  assert.equal(stagedRow1.editableFields, 0, "文件行不应该可编辑");
  assert.equal(
    stagedRow1.titledDescendant,
    true,
    "超长文件名没有用 title 暴露全名",
  );
  const firstSendLabel = await sendLabel(a.page);
  assert.match(firstSendLabel, /发送 1 个文件/, "确认按钮文案异常");
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("02-pdf-staged"),
  });

  await a.page.locator(SELECTOR.send).first().click();
  await waitForFileMessages(a.page, aCounts.fileMessages + 1);
  await waitForFileMessages(b.page, bCounts.fileMessages + 1);
  await waitForTrayGone(a.page);
  await b.page.waitForTimeout(300);
  const peerCard1 = await b.page
    .locator(SELECTOR.fileMessage)
    .last()
    .textContent();
  assert.match(peerCard1 ?? "", /拖拽合同-2026\.pdf/, "对方文件卡片名称异常");
  await b.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("03-pdf-sent"),
  });
  aCounts = await counts(a.page);
  bCounts = await counts(b.page);
  group1.ok = true;
  group1.details = {
    overlayText: overlayText.replace(/\s+/g, " ").trim(),
    stagedTitle: stagedTitle1.replace(/\s+/g, " ").trim(),
    sendLabel: firstSendLabel.trim(),
  };

  // ---------------------------------------------------------------------
  // 2) 一次拖入 3 种格式：顺序进待发送区，确认后按顺序到达，下载字节一致
  // ---------------------------------------------------------------------
  const group2 = startGroup(2, "PDF / DOCX / ZIP 三个文件按顺序到达");
  const orderFixtures = [
    fixtures.orderPdf,
    fixtures.orderDocx,
    fixtures.orderZip,
  ];
  const orderNames = orderFixtures.map((fixture) => fixture.name);
  const aBefore2 = await counts(a.page);
  const bBefore2 = await counts(b.page);
  await dragAndDrop(a.page, orderFixtures.map(descriptor));
  await waitForFileRows(a.page, 3);
  const stagedTitle2 = await trayText(a.page);
  assert.match(stagedTitle2, /3 个文件待发送/, `待发送区标题异常：${stagedTitle2}`);
  const stagedRows2 = await fileRowTexts(a.page);
  orderNames.forEach((name, index) => {
    assert.ok(
      stagedRows2[index]?.includes(name),
      `待发送区第 ${index + 1} 行不是 ${name}：${stagedRows2[index]}`,
    );
  });
  assert.match(await sendLabel(a.page), /发送 3 个文件/, "确认按钮文案异常");
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("04-multi-staged"),
  });

  await a.page.locator(SELECTOR.send).first().click();
  await waitForFileMessages(a.page, aBefore2.fileMessages + 3);
  await waitForFileMessages(b.page, bBefore2.fileMessages + 3);
  await waitForTrayGone(a.page);
  await b.page.waitForTimeout(300);
  const peerCards2 = await b.page.$$eval(
    '[data-testid="file-message"]',
    (nodes) => nodes.map((node) => node.textContent ?? ""),
  );
  const peerOrder2 = peerCards2.slice(-3);
  orderNames.forEach((name, index) => {
    assert.ok(
      peerOrder2[index]?.includes(name),
      `对方第 ${index + 1} 个文件卡片顺序错误，期望 ${name}，实际 ${peerOrder2[index]}`,
    );
  });
  const senderCards2 = await a.page.$$eval(
    '[data-testid="file-message"]',
    (nodes) => nodes.map((node) => node.textContent ?? ""),
  );
  orderNames.forEach((name, index) => {
    assert.ok(
      senderCards2.slice(-3)[index]?.includes(name),
      `发送方第 ${index + 1} 个文件卡片顺序错误，期望 ${name}`,
    );
  });
  const firstPeerCard = b.page
    .locator(SELECTOR.fileMessage, { hasText: fixtures.orderPdf.name })
    .last();
  const [download2] = await Promise.all([
    b.page.waitForEvent("download", { timeout: 15000 }),
    firstPeerCard.locator('[data-testid="file-download"]').click(),
  ]);
  assert.equal(download2.suggestedFilename(), fixtures.orderPdf.name);
  const downloaded2 = readFileSync(await download2.path());
  assert.deepEqual(
    downloaded2,
    fixtures.orderPdf.bytes,
    "对方下载的文件字节和原文件不一致",
  );
  await b.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("05-multi-sent"),
  });
  aCounts = await counts(a.page);
  bCounts = await counts(b.page);
  group2.ok = true;
  group2.details = {
    pendingOrder: stagedRows2,
    peerOrder: orderNames,
    downloadedBytes: downloaded2.length,
    expectedBytes: fixtures.orderPdf.bytes.length,
  };

  // ---------------------------------------------------------------------
  // 3) 超单文件上限 / .exe / 空文件：拦截并提示，不进入待发送区
  // ---------------------------------------------------------------------
  const group3 = startGroup(3, "超单文件上限 / .exe / 空文件被拦截");
  const aBefore3 = await counts(a.page);
  const bBefore3 = await counts(b.page);
  const rejected = [];
  const accepted = [];

  await dragAndDrop(a.page, [descriptor(fixtures.oversized)]);
  const oversizedToast = await waitForToast(
    a.page,
    new RegExp(`文件不能超过 ${MAX_FILE_SIZE_LABEL}`),
  );
  rejected.push({
    case: `${Math.round(OVERSIZE_BYTES / 1024 / 1024)}MB`,
    toast: oversizedToast.trim(),
  });
  await a.page.screenshot({ path: shotPath("06-oversize-toast") });
  await a.page.waitForTimeout(250);
  assert.equal(
    await a.page.locator(SELECTOR.fileItem).count(),
    0,
    "超过单文件上限的文件不应该进入待发送区",
  );

  // .exe 现在照常进入待发送区（任何格式都能发），只给一句来源提示；验证完移除，
  // 免得影响下面「全部被拒后不应出现待发送区」的断言。
  await dragAndDrop(a.page, [descriptor(fixtures.exe)]);
  const exeToast = await waitForToast(a.page, /确认来源/);
  accepted.push({ case: ".exe", toast: exeToast.trim() });
  await waitForFileRows(a.page, 1);
  await a.page.locator(SELECTOR.fileRemove).first().click();
  await a.page.waitForTimeout(250);
  assert.equal(
    await a.page.locator(SELECTOR.fileItem).count(),
    0,
    "移除后待发送区应为空",
  );

  await dragAndDrop(a.page, [descriptor(fixtures.empty)]);
  const emptyToast = await waitForToast(a.page, /空文件不能发送/);
  rejected.push({ case: "0 字节", toast: emptyToast.trim() });
  await a.page.waitForTimeout(250);
  assert.equal(
    await a.page.locator(SELECTOR.fileItem).count(),
    0,
    "空文件不应该进入待发送区",
  );
  assert.equal(
    await a.page.locator(SELECTOR.tray).count(),
    0,
    "全部被拒后不应该出现待发送区",
  );
  assert.equal(
    (await counts(a.page)).fileMessages,
    aBefore3.fileMessages,
    "被拒文件不应该发送出去",
  );
  assert.equal(
    (await counts(b.page)).fileMessages,
    bBefore3.fileMessages,
    "被拒文件不应该被对方收到",
  );
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("07-rejected"),
  });
  group3.ok = true;
  group3.details = { rejected, accepted };

  // ---------------------------------------------------------------------
  // 4) 混合拖入 1 张照片 + 1 个文件：分别进两个区，确认后都到达
  // ---------------------------------------------------------------------
  const group4 = startGroup(4, "照片 + 文件混合拖入后统一发送");
  const aBefore4 = await counts(a.page);
  const bBefore4 = await counts(b.page);
  await dragAndDrop(a.page, [
    { photo: true, name: "混合拖拽照片.png", mime: "image/png", text: "混合照片" },
    descriptor(fixtures.mixedPdf),
  ]);
  await waitForPhotoRows(a.page, 1);
  await waitForFileRows(a.page, 1);
  await waitForDraftReady(a.page);
  const mixedTitle = await trayText(a.page);
  assert.match(
    mixedTitle,
    /1 张照片\s*·\s*1 个文件待发送/,
    `混合待发送区标题异常：${mixedTitle}`,
  );
  assert.match(await sendLabel(a.page), /发送 2 项/, "混合确认按钮文案异常");
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("08-mixed-staged"),
  });

  await a.page.locator(SELECTOR.send).first().click();
  await waitForImageMessages(b.page, bBefore4.imageMessages + 1);
  await waitForFileMessages(b.page, bBefore4.fileMessages + 1);
  await waitForImageMessages(a.page, aBefore4.imageMessages + 1);
  await waitForFileMessages(a.page, aBefore4.fileMessages + 1);
  await waitForTrayGone(a.page);
  await b.page.waitForTimeout(350);
  const mixedTail = await b.page.$$eval(".chat .message-row", (rows) =>
    rows.slice(-2).map((row) => ({
      image: Boolean(row.querySelector(".image-message")),
      file: Boolean(row.querySelector('[data-testid="file-message"]')),
    })),
  );
  assert.deepEqual(
    mixedTail,
    [
      { image: true, file: false },
      { image: false, file: true },
    ],
    `混合发送后对方消息顺序异常：${JSON.stringify(mixedTail)}`,
  );
  await b.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("09-mixed-sent"),
  });
  aCounts = await counts(a.page);
  bCounts = await counts(b.page);
  group4.ok = true;
  group4.details = {
    stagedTitle: mixedTitle.replace(/\s+/g, " ").trim(),
    peerTail: mixedTail,
  };

  // ---------------------------------------------------------------------
  // 5) 追加、移除单个文件、清空待发送区，且不发送
  // ---------------------------------------------------------------------
  const group5 = startGroup(5, "移除 / 清空待发送区不发送");
  const aBefore5 = await counts(a.page);
  const bBefore5 = await counts(b.page);
  await dragAndDrop(a.page, [descriptor(fixtures.appendZip)]);
  await waitForFileRows(a.page, 1);
  await dragAndDrop(a.page, [descriptor(fixtures.pdf)]);
  await waitForFileRows(a.page, 2);
  assert.match(
    await trayText(a.page),
    /2 个文件待发送/,
    "待发送区追加后数量不对",
  );
  await a.page.locator(SELECTOR.fileRemove).first().click();
  await waitForFileRows(a.page, 1);
  const remainingRow = await fileRowTexts(a.page);
  assert.ok(
    remainingRow[0]?.includes(fixtures.pdf.name),
    `移除后剩余文件不对：${remainingRow[0]}`,
  );
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("10-remove-clear"),
  });
  await a.page.locator(SELECTOR.clear).click();
  await waitForTrayGone(a.page);
  assert.equal(
    (await counts(a.page)).fileMessages,
    aBefore5.fileMessages,
    "移除 / 清空后不应该发送文件",
  );
  assert.equal(
    (await counts(b.page)).fileMessages,
    bBefore5.fileMessages,
    "移除 / 清空后对方不应该收到文件",
  );
  group5.ok = true;
  group5.details = { remainingAfterRemove: remainingRow };

  // ---------------------------------------------------------------------
  // 6) 发送中再拖入被拒绝；上传 500 → 失败行标红 → 重试成功
  // ---------------------------------------------------------------------
  const group6 = startGroup(6, "发送中拖入被拒 + 失败重试");
  const mediaRoute = /\/api\/conversations\/[^/]+\/media/;
  let delayedUploads = 0;
  await a.page.route(mediaRoute, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    delayedUploads += 1;
    await new Promise((resolve) => setTimeout(resolve, 3500));
    await route.continue();
  });
  const bBefore6a = await counts(b.page);
  await dragAndDrop(a.page, [descriptor(fixtures.sendingPdf)]);
  await waitForFileRows(a.page, 1);
  await a.page.locator(SELECTOR.send).first().click();
  await a.page.waitForFunction(
    () => {
      const button = document.querySelector('[data-testid="photo-draft-send"]');
      return Boolean(
        button && button.disabled && (button.textContent ?? "").includes("发送中"),
      );
    },
    null,
    { timeout: 5000 },
  );
  const sendingState = await a.page.evaluate(() => {
    const button = document.querySelector('[data-testid="photo-draft-send"]');
    const clear = document.querySelector(".photo-draft-clear");
    const removes = Array.from(
      document.querySelectorAll('[data-testid="file-draft-remove"]'),
    );
    return {
      sendText: (button?.textContent ?? "").trim(),
      sendDisabled: button?.disabled ?? null,
      clearDisabled: clear ? clear.disabled : null,
      removeCount: removes.length,
      removesAllDisabled: removes.every((element) => element.disabled),
    };
  });
  assert.equal(sendingState.sendDisabled, true, "发送中确认按钮没有禁用");
  assert.match(sendingState.sendText, /发送中/, "发送中按钮文案异常");
  assert.notEqual(sendingState.clearDisabled, false, "发送中仍然可以清空待发送区");
  assert.ok(
    sendingState.removeCount === 0 || sendingState.removesAllDisabled,
    "发送中条目仍然可以移除",
  );
  await dragAndDrop(a.page, [descriptor(fixtures.rejectedTxt)]);
  const redropToast = await waitForToast(
    a.page,
    /文件正在发送，请稍候再添加/,
  );
  assert.equal(
    await a.page.locator(SELECTOR.fileItem).count(),
    1,
    "发送中拖入改变了当前批次",
  );
  await a.page.screenshot({ path: shotPath("11-sending-redrop") });
  await waitForFileMessages(b.page, bBefore6a.fileMessages + 1);
  await waitForTrayGone(a.page);
  aCounts = await counts(a.page);
  bCounts = await counts(b.page);
  assert.equal(
    await b.page
      .locator(SELECTOR.fileMessage, { hasText: fixtures.rejectedTxt.name })
      .count(),
    0,
    "发送中拖入的文件不应该被发送",
  );
  assert.equal(
    await a.page
      .locator(SELECTOR.fileMessage, { hasText: fixtures.rejectedTxt.name })
      .count(),
    0,
    "发送中拖入的文件不应该出现在发送方",
  );
  assert.ok(delayedUploads >= 1, "没有捕获到延迟上传请求");
  await a.page.unroute(mediaRoute);

  // 6b) 500 失败 → 标红保留 → 重试成功
  let failNextUpload = true;
  await a.page.route(mediaRoute, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    if (failNextUpload) {
      failNextUpload = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "服务器开小差了" }),
      });
      return;
    }
    await route.continue();
  });
  const aBefore6b = await counts(a.page);
  const bBefore6b = await counts(b.page);
  await dragAndDrop(a.page, [descriptor(fixtures.retryPdf)]);
  await waitForFileRows(a.page, 1);
  await a.page.locator(SELECTOR.send).first().click();
  const failureToast = await waitForToast(
    a.page,
    /有 1 个文件发送失败/,
    15000,
  );
  assert.match(
    failureToast,
    /服务器开小差了/,
    `失败提示没有带原因：${failureToast}`,
  );
  await waitForFileRows(a.page, 1);
  const failedRow = await a.page
    .locator(SELECTOR.fileItem)
    .first()
    .evaluate((node) => {
      const all = [node, ...Array.from(node.querySelectorAll("*"))];
      const reddish = all.some((element) => {
        const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(
          getComputedStyle(element).color || "",
        );
        if (!match) return false;
        const red = Number(match[1]);
        const green = Number(match[2]);
        const blue = Number(match[3]);
        return red >= 150 && red >= green + 40 && red >= blue + 40;
      });
      return {
        className: node.className,
        text: node.textContent ?? "",
        title: node.getAttribute("title") ?? "",
        titledDescendant: Array.from(node.querySelectorAll("[title]")).some(
          (element) => (element.getAttribute("title") ?? "").includes("服务器开小差了"),
        ),
        reddish,
      };
    });
  assert.ok(
    /error/i.test(failedRow.className) || failedRow.reddish,
    `失败文件行没有标红：${JSON.stringify(failedRow)}`,
  );
  assert.match(
    failedRow.text,
    /服务器开小差了/,
    "失败文件行行内文字没有显示失败原因",
  );
  assert.match(
    failedRow.title,
    /服务器开小差了/,
    `失败文件行 title 没有显示失败原因：${JSON.stringify(failedRow.title)}`,
  );
  assert.equal(
    (await counts(a.page)).fileMessages,
    aBefore6b.fileMessages,
    "失败的文件不应该出现在发送方",
  );
  assert.equal(
    (await counts(b.page)).fileMessages,
    bBefore6b.fileMessages,
    "失败的文件不应该被对方收到",
  );
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("12-retry-failed"),
  });

  await waitForDraftReady(a.page);
  await a.page.locator(SELECTOR.send).first().click();
  await waitForFileMessages(a.page, aBefore6b.fileMessages + 1);
  await waitForFileMessages(b.page, bBefore6b.fileMessages + 1);
  await waitForTrayGone(a.page);
  await b.page.waitForTimeout(300);
  const retryCard = await b.page
    .locator(SELECTOR.fileMessage, { hasText: fixtures.retryPdf.name })
    .last();
  assert.equal(await retryCard.count(), 1, "重试后对方没有收到文件");
  await b.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("13-retry-success"),
  });
  await a.page.unroute(mediaRoute);
  aCounts = await counts(a.page);
  bCounts = await counts(b.page);
  group6.ok = true;
  group6.details = {
    sendingState,
    redropToast: redropToast.trim(),
    failureToast: failureToast.trim(),
    failedRow: {
      className: failedRow.className,
      title: failedRow.title,
      titleShowsError: failedRow.title.includes("服务器开小差了"),
    },
    retried: true,
  };

  // ---------------------------------------------------------------------
  // 7) 拖到聊天区以外：drop 被 preventDefault，页面不跳转、不发送
  // ---------------------------------------------------------------------
  const group7 = startGroup(7, "聊天区外 drop 被 preventDefault");
  const urlBefore7 = a.page.url();
  const aBefore7 = await counts(a.page);
  const outside = await a.page.evaluate(() => {
    const results = [];
    const targets = [
      { name: "sidebar", element: document.querySelector(".sidebar") },
      { name: "window-blank", element: document.body },
    ].filter((target) => Boolean(target.element));
    for (const target of targets) {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File(["outside"], "外部拖放.txt", { type: "text/plain" }),
      );
      for (const type of ["dragover", "drop"]) {
        const event = new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        });
        const notPrevented = target.element.dispatchEvent(event);
        results.push({
          target: target.name,
          type,
          notPrevented,
          defaultPrevented: event.defaultPrevented,
        });
      }
    }
    return results;
  });
  for (const result of outside) {
    assert.equal(
      result.notPrevented,
      false,
      `聊天区外 ${result.target} 的 ${result.type} 没有被 preventDefault`,
    );
  }
  assert.equal(a.page.url(), urlBefore7, "聊天区外 drop 后页面地址改变了");
  await a.page.waitForTimeout(400);
  assert.equal(
    await a.page.locator(SELECTOR.overlay).count(),
    0,
    "聊天区外 drop 不应该显示遮罩",
  );
  assert.equal(
    await a.page.locator(SELECTOR.tray).count(),
    0,
    "聊天区外 drop 不应该进入待发送区",
  );
  assert.equal(
    (await counts(a.page)).fileMessages,
    aBefore7.fileMessages,
    "聊天区外 drop 不应该发送文件",
  );
  await a.page.screenshot({ path: shotPath("14-outside-drop") });
  group7.ok = true;
  group7.details = { events: outside, urlUnchanged: true };

  // ---------------------------------------------------------------------
  // 8) 照片回归：拖入照片仍先进待发送区，不确认不发送
  // ---------------------------------------------------------------------
  const group8 = startGroup(8, "照片拖拽回归");
  const aBefore8 = await counts(a.page);
  const bBefore8 = await counts(b.page);
  await dispatchChatDrag(a.page, [
    { photo: true, name: "照片回归.png", mime: "image/png", text: "照片回归" },
  ]);
  const overlay8 = a.page.locator(SELECTOR.overlay).first();
  await overlay8.waitFor({ state: "visible", timeout: 5000 });
  await finishChatDrop(a.page);
  await waitForPhotoRows(a.page, 1);
  await waitForOverlayGone(a.page);
  assert.equal(
    await a.page.locator(SELECTOR.fileItem).count(),
    0,
    "照片不应该进入文件待发送区",
  );
  assert.equal(
    (await counts(a.page)).imageMessages,
    aBefore8.imageMessages,
    "未确认时照片不应该发送",
  );
  assert.equal(
    (await counts(b.page)).imageMessages,
    bBefore8.imageMessages,
    "未确认时对方不应该收到照片",
  );
  const photoLabel = await sendLabel(a.page);
  assert.match(photoLabel, /发送 1 张照片/, "照片确认按钮文案异常");
  await a.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("15-photo-regression"),
  });
  await waitForDraftReady(a.page);
  await a.page.locator(SELECTOR.send).first().click();
  await waitForImageMessages(a.page, aBefore8.imageMessages + 1);
  await waitForImageMessages(b.page, bBefore8.imageMessages + 1);
  await waitForTrayGone(a.page);
  aCounts = await counts(a.page);
  bCounts = await counts(b.page);
  group8.ok = true;
  group8.details = { sendLabel: photoLabel.trim() };

  // ---------------------------------------------------------------------
  // 9) 移动端 390px：待发送区不横向溢出；回形针发送文件不回归
  // ---------------------------------------------------------------------
  const group9 = startGroup(9, "移动端待发送区不溢出 + 回形针发送");
  const mobile = await makePage("苏晚", "mobile-苏晚", {
    width: 390,
    height: 844,
  });
  const mobileUrlBefore = mobile.page.url();
  // 没有打开会话时也要兜底：聊天区外/空白处的文件拖放被 preventDefault，不报错、不显示遮罩。
  const mobileOutside = await mobile.page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File(["outside"], "外部拖放.txt", { type: "text/plain" }),
    );
    const results = [];
    for (const type of ["dragover", "drop"]) {
      const event = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      const notPrevented = document.body.dispatchEvent(event);
      results.push({ type, notPrevented });
    }
    return results;
  });
  for (const result of mobileOutside) {
    assert.equal(
      result.notPrevented,
      false,
      `未打开会话时聊天区外 ${result.type} 没有被 preventDefault`,
    );
  }
  assert.equal(
    mobile.page.url(),
    mobileUrlBefore,
    "未打开会话时聊天区外 drop 后页面地址改变了",
  );
  assert.equal(
    await mobile.page.locator(SELECTOR.overlay).count(),
    0,
    "未打开会话时不应该显示遮罩",
  );

  await openChat(mobile.page, "林一");
  const aBefore9 = await counts(a.page);
  await dragAndDrop(mobile.page, [
    descriptor(fixtures.longName),
    descriptor(fixtures.longNameZip),
  ]);
  await waitForFileRows(mobile.page, 2);
  const mobileOverflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(
    mobileOverflow <= 1,
    `移动端待发送区出现横向溢出：${mobileOverflow}px`,
  );
  const longRowInfo = await mobile.page
    .locator(SELECTOR.fileItem)
    .first()
    .evaluate((node) => {
      const nameElement = node.querySelector(".file-draft-name");
      return {
        title: nameElement?.getAttribute("title") ?? "",
        truncated: nameElement
          ? nameElement.scrollWidth > nameElement.clientWidth
          : false,
        text: node.textContent ?? "",
      };
    });
  assert.equal(
    longRowInfo.title,
    fixtures.longName.name,
    "超长文件名没有用 title 暴露全名",
  );
  assert.equal(longRowInfo.truncated, true, "超长文件名没有单行截断");
  await mobile.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("16-mobile-staged"),
  });
  await mobile.page.locator(SELECTOR.clear).click();
  await waitForTrayGone(mobile.page);

  // 回形针发送文件：立即上传发送，不进入待发送区。
  await mobile.page.setInputFiles('[data-testid="file-input"]', paperclipPath);
  await waitForFileMessages(
    a.page,
    aBefore9.fileMessages + 1,
    40000,
  );
  await mobile.page.waitForTimeout(400);
  assert.equal(
    await mobile.page.locator(SELECTOR.tray).count(),
    0,
    "回形针发送文件不应该进入待发送区",
  );
  const paperclipCard = await a.page
    .locator(SELECTOR.fileMessage, { hasText: fixtures.paperclipPdf.name })
    .last();
  assert.equal(
    (await paperclipCard.count()) >= 1,
    true,
    "回形针发送的文件没有到达对方",
  );
  const mobileOverflowAfter = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(
    mobileOverflowAfter <= 1,
    `移动端发送后出现横向溢出：${mobileOverflowAfter}px`,
  );
  await a.page.screenshot({ path: shotPath("17-mobile-paperclip") });
  await mobile.context.close();
  aCounts = await counts(a.page);
  bCounts = await counts(b.page);
  group9.ok = true;
  group9.details = {
    mobileOverflow,
    mobileOverflowAfter,
    outsideNoConversation: mobileOutside,
    paperclipReceived: fixtures.paperclipPdf.name,
  };

  // 故意触发的 500 上传会在浏览器控制台留一条网络错误；那是测试预期内的。
  const unexpectedErrors = errors.filter(
    (entry) => !/status of 500|Failed to load resource.*500/i.test(entry),
  );
  assert.deepEqual(
    unexpectedErrors,
    [],
    `浏览器报错：\n${unexpectedErrors.join("\n")}`,
  );

  console.log(
    JSON.stringify(
      {
        ok: true,
        baseUrl: BASE,
        groups,
        screenshots: shots,
        finalCounts: { sender: aCounts, receiver: bCounts },
        expectedConsoleErrorFiltered:
          errors.length - unexpectedErrors.length,
        errors: unexpectedErrors,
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
