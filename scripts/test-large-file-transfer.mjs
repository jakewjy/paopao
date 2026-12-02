/**
 * 大文件传输 E2E（LARGE_FILE_TRANSFER_SPEC.md「E2E」一节）。
 *
 * 覆盖（对应 spec 第 1～8 条）：
 *  1. 250MB 稀疏文件（明显超过普通会话 200MB 上限）真实走 UI 分片上传，证明
 *     文件传输助手不设单文件上限：POST /api/uploads 1 次，
 *     PUT /api/uploads/:id/chunks/:i 的唯一分片数 = ceil(250MB/5MB) = 50，
 *     每片请求体 ≤ UPLOAD_CHUNK_SIZE，50 片字节合计 = BIG_SIZE；
 *  2. 分片失败重试：page.route 让第 7 片第一次 abort，断言最终仍上传成功，
 *     该片请求恰好 2 次（1 次失败 + 1 次重试，≤3 次重试），总请求 50+1 次；
 *  3. 250MB 文件卡片出现、大小文案「250 MB」；刷新页面后卡片仍在；
 *     （普通单聊仍受 200MB 限制由 test-file-transfer-assistant.mjs 覆盖）
 *  4. 下载：>50MB 走签名短链，Playwright download 落盘后流式计算 SHA-256 与稀疏源文件一致；
 *     curl 不带 Authorization 直接 GET 签名 URL 也能拿到完整字节；
 *  5. Range：curl 对签名 URL 发 Range: bytes=0-99 → 206 + Content-Range + 长度 100；
 *  6. 同账号第二个浏览器上下文能看到这张 250MB 文件卡片；
 *  7. 390×844 手机端无横向溢出、0 console/pageerror；
 *  8. 截图 shots/large-file-01-upload.png / -02-download.png / -03-mobile.png。
 *
 * 运行方式（独立端口 8803 + 独立库 + 构建快照，不要打 8787 演示库）：
 *   export PATH="$HOME/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   node scripts/build.mjs
 *   rsync -a --delete dist/ /tmp/paopao-large-file-dist/     # 防止并行会话重建 dist 把页面换掉
 *   rm -rf .data/large-file-e2e
 *   PORT=8803 \
 *     DB_PATH=$PWD/.data/large-file-e2e/large-file-test.db \
 *     STATIC_DIR=/tmp/paopao-large-file-dist \
 *     node server/src/index.ts &
 *   BASE_URL=http://127.0.0.1:8803 \
 *     PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-large-file-transfer.mjs
 *   # 跑完 kill 掉 8803；可选 rm -rf .data/large-file-e2e /tmp/paopao-large-file-dist
 *
 * 为什么 DB 放在子目录：服务端默认把媒体目录设在 DB 同级的 media/（见 http.ts
 * createApp），DB 放 .data/large-file-e2e/ 能让 250MB 分片与合并文件都落在
 * .data/large-file-e2e/media/，不污染 8787 演示服务共用的 .data/media/。
 *
 * 登录：演示账号手机号 + 演示验证码 123456（本机 127.0.0.1 允许），等 .app-shell。
 * 数据库必须干净：否则「助手空会话 + 文件卡片数」断言会被上次运行的数据污染。
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  createReadStream,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {
  LARGE_FILE_UPLOAD_NOTE,
  MAX_FILE_BYTES,
  UNLIMITED_FILE_SIZE_LABEL,
  UPLOAD_CHUNK_SIZE,
} from "../shared/fileTransfer.ts";

// 仓库自带的 Chromium 放在 .playwright-browsers；调用方没显式设置时用它。
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(
  process.cwd(),
  ".playwright-browsers",
);
const { chromium } = await import("playwright");

// 默认 8803（而不是各旧脚本的 8787）：250MB 用例绝不能误打演示库/演示服务。
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8803";
const SHOTS = path.join(process.cwd(), "shots");
const PHONE_LIN = "13800000001";
const DEMO_CODE = "123456";

const DESKTOP = { viewport: { width: 1440, height: 960 } };
const DESKTOP_SECOND = { viewport: { width: 1280, height: 900 } };
const MOBILE = { viewport: { width: 390, height: 844 } };

/**
 * 测试文件大小：250MB。刻意超过普通会话 200MB 上限，用来证明文件传输助手
 * 不设单文件上限（只受服务器磁盘剩余空间约束）。
 */
const BIG_SIZE = 250 * 1024 * 1024;
const BIG_LABEL = "250MB";
const CHUNK_COUNT = Math.ceil(BIG_SIZE / UPLOAD_CHUNK_SIZE);
/** 故意 aborted 的分片下标（避开第 0/最后一片，验证中间片重试）。 */
const RETRY_CHUNK_INDEX = 7;

const errors = [];
const expectedNetworkNoise = [];
const screenshots = [];
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-large-file-"));
mkdirSync(SHOTS, { recursive: true });

// ---------------------------------------------------------------------------
// 测试文件：250MB 稀疏文件（ftruncate），内容全 0。
// 用 Buffer.alloc(250MB) 会真吃 250MB 内存，没必要。
// ---------------------------------------------------------------------------
function createSparseFile(filePath, size) {
  const fd = openSync(filePath, "w");
  try {
    ftruncateSync(fd, size);
  } finally {
    closeSync(fd);
  }
}

assert.ok(
  BIG_SIZE > MAX_FILE_BYTES,
  `测试文件应大于普通会话上限 ${MAX_FILE_BYTES}，才能证明助手不设上限`,
);
const BIG_FILE = { name: `超大文件-${BIG_LABEL}.bin` };
BIG_FILE.path = path.join(tmp, BIG_FILE.name);
createSparseFile(BIG_FILE.path, BIG_SIZE);
assert.equal(statSync(BIG_FILE.path).size, BIG_SIZE, "250MB 稀疏文件大小不对");

// ---------------------------------------------------------------------------
// 浏览器侧工具
// ---------------------------------------------------------------------------
function step(message) {
  console.log(`\n▶ ${message}`);
}

async function shot(page, fileName) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(SHOTS, fileName) });
  screenshots.push(`shots/${fileName}`);
  console.log(`  📸 shots/${fileName}`);
}

function normalized(value) {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

async function visibleText(locator) {
  return normalized(await locator.innerText());
}

/** 大文件下载后流式算 SHA-256，避免把 250MB 读进内存。 */
async function sha256File(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/** 等 toast 出现并匹配指定文案；超时时把当前 toast 一并报出来方便定位。 */
async function waitToast(page, pattern, label) {
  try {
    await page.waitForFunction(
      (source) => {
        const toast = document.querySelector(".toast");
        return Boolean(toast && new RegExp(source).test(toast.textContent ?? ""));
      },
      pattern.source,
      { timeout: 15000 },
    );
  } catch {
    const seen = await page
      .locator(".toast")
      .allInnerTexts()
      .catch(() => []);
    throw new Error(
      `没有等到提示「${label}」（/${pattern.source}/）；当前 toast：${JSON.stringify(seen)}`,
    );
  }
  return normalized(await page.locator(".toast").innerText());
}

const fileCards = (page) => page.locator('[data-testid="file-message"]');

async function countFileCards(page) {
  return await page.locator('[data-testid="file-message"]').count();
}

async function waitFileCards(page, expected, timeout = 300000) {
  try {
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll('[data-testid="file-message"]').length === count,
      expected,
      { timeout },
    );
  } catch {
    const actual = await countFileCards(page).catch(() => "?");
    throw new Error(`等待文件卡片数为 ${expected} 超时，当前是 ${actual}`);
  }
}

const assistantRow = (page) =>
  page.locator('[data-testid="assistant-conversation"]').first();

async function assertAssistantFirst(page, label) {
  const rows = page.locator(".conversation-list .conversation");
  await rows.first().waitFor({ state: "visible", timeout: 20000 });
  assert.equal(
    await page.locator('[data-testid="assistant-conversation"]').count(),
    1,
    `${label}：侧栏应有且只有一个 assistant-conversation`,
  );
  // 泡泡 AI 助手可用时固定在文件传输助手**上方**；不可用时助手就是第一条。
  const firstTestId = await rows.first().getAttribute("data-testid");
  const assistantIndex = firstTestId === "ai-user-conversation" ? 1 : 0;
  const assistantRow = rows.nth(assistantIndex);
  assert.equal(
    await assistantRow.getAttribute("data-testid"),
    "assistant-conversation",
    `${label}：文件传输助手应固定在最上面（AI 助手行之后）`,
  );
  const assistantText = await visibleText(assistantRow);
  assert.ok(
    assistantText.includes("文件传输助手"),
    `${label}：顶部助手行不是文件传输助手（实际：${assistantText}）`,
  );
  if (assistantIndex === 1) {
    const aiText = await visibleText(rows.first());
    assert.ok(
      aiText.includes("AI"),
      `${label}：AI 助手行应在文件传输助手之上（实际：${aiText}）`,
    );
  }
}

async function openAssistant(page) {
  await assistantRow(page).click();
  await page.waitForSelector('[data-testid="chat"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="file-transfer-info"]', {
    timeout: 20000,
  });
  await page.waitForTimeout(400);
}

/** 说明卡：助手不设单文件上限（只受磁盘剩余空间限制）+ 分片上传说明。 */
async function assertInfoCard(page, label) {
  const info = page.locator('[data-testid="file-transfer-info"]');
  await info.waitFor({ state: "visible", timeout: 20000 });
  const infoText = await visibleText(info);
  assert.ok(
    infoText.includes(UNLIMITED_FILE_SIZE_LABEL),
    `${label}：说明卡没有「${UNLIMITED_FILE_SIZE_LABEL}」`,
  );
  assert.ok(
    infoText.includes(LARGE_FILE_UPLOAD_NOTE),
    `${label}：说明卡缺少分片上传说明（${LARGE_FILE_UPLOAD_NOTE}）`,
  );
  const limitSizeText = await visibleText(
    page.locator('[data-testid="file-transfer-limit-size"]'),
  );
  assert.match(
    limitSizeText,
    new RegExp(`单个文件\\s*${UNLIMITED_FILE_SIZE_LABEL}`),
    `${label}：单文件上限文案应为「${UNLIMITED_FILE_SIZE_LABEL}」：${limitSizeText}`,
  );
  assert.ok(
    limitSizeText.includes("磁盘"),
    `${label}：「不限大小」应说明只受磁盘空间限制：${limitSizeText}`,
  );
  const chatSubText = await visibleText(page.locator(".chat-sub"));
  assert.ok(
    chatSubText.includes("单文件不限大小"),
    `${label}：聊天头部副标题应写明「单文件不限大小」：${chatSubText}`,
  );
}

// ---------------------------------------------------------------------------
// 登录：演示账号手机号 + 验证码 123456
// ---------------------------------------------------------------------------
async function login(page, phone, label) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  if ((await page.locator(".app-shell").count()) > 0) {
    await readyApp(page, label);
    return;
  }
  await page.waitForSelector(".auth-card", { timeout: 25000 });
  let entered = false;

  try {
    const codeTab = page.getByRole("button", { name: "用验证码登录" });
    if ((await codeTab.count()) > 0) {
      await codeTab.first().click({ timeout: 5000 });
    }
    const tel = page.locator('input[inputmode="tel"]');
    if ((await tel.count()) > 0) {
      await tel.first().fill(phone);
      const fillCode = page.getByRole("button", { name: "获取验证码" });
      if ((await fillCode.count()) > 0) {
        await fillCode.first().click({ timeout: 5000 });
      }
      const codeInput = page.locator('input[autocomplete="one-time-code"]');
      if ((await codeInput.count()) > 0) {
        if ((await codeInput.first().inputValue()) !== DEMO_CODE) {
          await codeInput.first().fill(DEMO_CODE);
        }
        await page
          .getByRole("button", { name: /进入泡泡|注册并进入/ })
          .first()
          .click({ timeout: 5000 });
        await page.waitForSelector(".app-shell", { timeout: 25000 });
        entered = true;
      }
    }
  } catch {
    entered = false;
  }

  if (!entered) {
    const card = page.locator(".demo-account", { hasText: phone }).first();
    await card.waitFor({ state: "visible", timeout: 10000 });
    await card.click();
    await page.waitForSelector(".app-shell", { timeout: 25000 });
  }

  await readyApp(page, label);
}

async function readyApp(page, label) {
  await page.waitForSelector(".app-shell", { timeout: 25000 });
  await page.waitForSelector(".conversation-list", { timeout: 25000 });
  await page
    .waitForSelector('[data-testid="assistant-conversation"]', { timeout: 25000 })
    .catch(() => {
      throw new Error(`${label}：侧栏没有渲染 assistant-conversation`);
    });
  await page.waitForTimeout(700);
}

// ---------------------------------------------------------------------------
// 浏览器 + 请求统计
// ---------------------------------------------------------------------------
const browser = await chromium.launch({ headless: true });
let lastPage = null;

/**
 * 重试用例会故意 abort 一个分片，Chromium 必然打一条
 * 「Failed to load resource: net::ERR_FAILED」console error。
 * 给它一个很小的预算（最多 2 条、只在 250MB 上传窗口内、只吞网络级错误），
 * 其余 console error 照常判定失败；最终报告里单独列出这些预期噪音。
 */
let abortNoiseAllowance = 0;

async function makePage(phone, label, contextOptions = DESKTOP) {
  const context = await browser.newContext({
    acceptDownloads: true,
    ...contextOptions,
  });
  const page = await context.newPage();
  lastPage = page;
  page.on("pageerror", (error) =>
    errors.push(`pageerror ${label}: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (
      abortNoiseAllowance > 0 &&
      /Failed to load resource: net::ERR_(?:FAILED|ABORTED)/.test(text)
    ) {
      abortNoiseAllowance -= 1;
      expectedNetworkNoise.push(`console ${label}: ${text}`);
      return;
    }
    errors.push(`console ${label}: ${text}`);
  });
  await login(page, phone, label);
  return { context, page };
}

/** 只监听 A 页面的上传/下载请求，避免第二设备/手机端把计数搅乱。 */
const uploadStats = {
  init: 0,
  complete: 0,
  downloadUrl: 0,
  chunks: [],
};
/** 重试路由命中次数（第 RETRY_CHUNK_INDEX 片的请求次数）。放模块级，失败诊断也能读。 */
let retryHits = 0;

function watchUploadRequests(page) {
  page.on("request", (request) => {
    let pathname;
    try {
      pathname = new URL(request.url()).pathname;
    } catch {
      return;
    }
    if (request.method() === "POST" && pathname === "/api/uploads") {
      uploadStats.init += 1;
      return;
    }
    if (
      request.method() === "POST" &&
      /^\/api\/uploads\/[^/]+\/complete$/.test(pathname)
    ) {
      uploadStats.complete += 1;
      return;
    }
    if (
      request.method() === "POST" &&
      /^\/api\/media\/[^/]+\/download-url$/.test(pathname)
    ) {
      uploadStats.downloadUrl += 1;
      return;
    }
    const chunkMatch = pathname.match(/^\/api\/uploads\/[^/]+\/chunks\/(\d+)$/);
    if (chunkMatch && request.method() === "PUT") {
      // Chromium 的 CDP 请求头里没有 content-length，但 Playwright 能拿到 body，
      // 用 postDataBuffer().length 作为「分片请求体大小」的硬证据（每片 5MB，
      // 50 片合计 250MB，内存只是每片瞬时占用）。
      let bytes = 0;
      try {
        bytes = request.postDataBuffer()?.length ?? 0;
      } catch {
        bytes = 0;
      }
      uploadStats.chunks.push({ index: Number(chunkMatch[1]), bytes });
    }
  });
}

function expectedChunkSize(index) {
  const start = index * UPLOAD_CHUNK_SIZE;
  return Math.min(UPLOAD_CHUNK_SIZE, BIG_SIZE - start);
}

function diagnostics() {
  return {
    uploadStats: {
      init: uploadStats.init,
      complete: uploadStats.complete,
      downloadUrl: uploadStats.downloadUrl,
      chunkRequestCount: uploadStats.chunks.length,
      uniqueChunkCount: new Set(uploadStats.chunks.map((chunk) => chunk.index))
        .size,
      retriedChunkRequests: uploadStats.chunks.filter(
        (chunk) => chunk.index === RETRY_CHUNK_INDEX,
      ).length,
      retryHits,
      chunkBytes: uploadStats.chunks.map((chunk) => ({
        index: chunk.index,
        bytes: chunk.bytes,
      })),
    },
    expectedNetworkNoise,
    consoleErrors: errors,
    screenshots,
  };
}

try {
  // =========================================================================
  // 0. 林一登录 + 打开助手 + 说明卡（不限大小、分片说明） + 空会话
  // =========================================================================
  step("0. 林一登录，打开文件传输助手，检查「不限大小」说明卡");
  const a = await makePage(PHONE_LIN, "A-林一", DESKTOP);
  watchUploadRequests(a.page);
  await assertAssistantFirst(a.page, "A-林一");
  await openAssistant(a.page);
  await assertInfoCard(a.page, "A-林一");
  assert.equal(
    await countFileCards(a.page),
    0,
    "干净数据库里助手会话应该没有文件；请先 rm -rf .data/large-file-e2e 再跑",
  );

  const expectedSha256 = await sha256File(BIG_FILE.path);
  assert.equal(
    statSync(BIG_FILE.path).size,
    BIG_SIZE,
    "250MB 稀疏文件大小不对",
  );

  // =========================================================================
  // 1+2. 250MB 分片上传（超过普通会话 200MB 上限）+ 第 7 片第一次 abort 自动重试
  // =========================================================================
  step(
    `1+2. ${BIG_LABEL} 走 UI 分片上传（${CHUNK_COUNT} 片，第 ${RETRY_CHUNK_INDEX} 片首次 abort 验证重试）`,
  );
  // 只拦「目标分片」的 URL：其余 49 片完全不经过路由拦截（不拖慢 250MB 上传，
  // 也避免 Playwright 为 50 个 5MB 分片逐个转发 body）。request 事件照常全部上报。
  await a.page.route(
    new RegExp(`/api/uploads/[^/]+/chunks/${RETRY_CHUNK_INDEX}$`),
    async (route) => {
      if (route.request().method() !== "PUT") {
        await route.continue();
        return;
      }
      retryHits += 1;
      if (retryHits === 1) {
        await route.abort("failed");
        return;
      }
      await route.continue();
    },
  );
  abortNoiseAllowance = 2;

  const uploadStartedAt = Date.now();
  await a.page.setInputFiles('[data-testid="file-input"]', [BIG_FILE.path]);
  await waitFileCards(a.page, 1, 300000);
  const uploadMs = Date.now() - uploadStartedAt;
  abortNoiseAllowance = 0;
  console.log(`  ⏱️  ${BIG_LABEL} 分片上传耗时 ${(uploadMs / 1000).toFixed(1)}s`);

  // 分片请求数 = 50 个唯一分片；被 abort 的第 7 片会补一次重试 → 共 51 次 PUT。
  const uniqueChunks = new Set(uploadStats.chunks.map((chunk) => chunk.index));
  assert.equal(
    uniqueChunks.size,
    CHUNK_COUNT,
    `分片数应为 ceil(${BIG_LABEL}/5MB)=${CHUNK_COUNT}，实际 ${uniqueChunks.size}`,
  );
  for (let index = 0; index < CHUNK_COUNT; index += 1) {
    assert.ok(uniqueChunks.has(index), `缺少第 ${index} 片`);
  }
  assert.equal(
    uploadStats.chunks.length,
    CHUNK_COUNT + 1,
    `PUT 分片请求应为 ${CHUNK_COUNT} 次 + 1 次重试 = ${CHUNK_COUNT + 1} 次，实际 ${uploadStats.chunks.length}`,
  );
  const retriedChunkRequests = uploadStats.chunks.filter(
    (chunk) => chunk.index === RETRY_CHUNK_INDEX,
  );
  assert.equal(
    retriedChunkRequests.length,
    2,
    `第 ${RETRY_CHUNK_INDEX} 片应恰好请求 2 次（首次 abort + 重试 1 次），实际 ${retriedChunkRequests.length}`,
  );
  assert.equal(retryHits, 2, `重试路由命中应为 2 次，实际 ${retryHits}`);
  assert.equal(uploadStats.init, 1, `POST /api/uploads 应只调用 1 次，实际 ${uploadStats.init}`);
  assert.equal(
    uploadStats.complete,
    1,
    `POST /api/uploads/:id/complete 应只调用 1 次，实际 ${uploadStats.complete}`,
  );

  const maxChunkBytes = Math.max(...uploadStats.chunks.map((chunk) => chunk.bytes));
  assert.ok(
    maxChunkBytes > 0 && maxChunkBytes <= UPLOAD_CHUNK_SIZE,
    `分片请求体应 ≤ ${UPLOAD_CHUNK_SIZE} 字节，实际最大 ${maxChunkBytes}`,
  );
  for (const chunk of uploadStats.chunks) {
    assert.equal(
      chunk.bytes,
      expectedChunkSize(chunk.index),
      `第 ${chunk.index} 片大小应为 ${expectedChunkSize(chunk.index)} 字节，实际 ${chunk.bytes}`,
    );
  }
  // 每个唯一分片取一次字节数再求和（第 7 片有 2 次请求，按片去重）。
  const chunkBytesByIndex = new Map();
  for (const chunk of uploadStats.chunks) {
    chunkBytesByIndex.set(
      chunk.index,
      Math.max(chunkBytesByIndex.get(chunk.index) ?? 0, chunk.bytes),
    );
  }
  const chunkBytesSum = [...chunkBytesByIndex.values()].reduce(
    (total, bytes) => total + bytes,
    0,
  );
  assert.equal(
    chunkBytesSum,
    BIG_SIZE,
    `${CHUNK_COUNT} 个分片字节合计应为 ${BIG_SIZE}，实际 ${chunkBytesSum}`,
  );

  // 卡片与大小文案
  const bigCard = a.page
    .locator('[data-testid="file-message"]', { hasText: BIG_FILE.name })
    .first();
  assert.ok((await bigCard.count()) >= 1, "250MB 文件卡片没有出现");
  const bigCardText = await visibleText(bigCard);
  assert.ok(bigCardText.includes(BIG_FILE.name), `文件卡片缺少文件名：${bigCardText}`);
  // formatFileSize 会渲染成「250 MB」（数字与单位之间有空格）。
  const sizePattern = new RegExp(
    BIG_LABEL.replace(/(\d+)\s*([A-Za-z]+)/, "$1\\s*$2"),
  );
  assert.match(bigCardText, sizePattern, `文件卡片大小文案应含 250 MB：${bigCardText}`);
  const previewText = await visibleText(
    assistantRow(a.page).locator(".conversation-preview"),
  );
  assert.match(previewText, /［文件］/, `侧栏预览应出现「［文件］」：${previewText}`);
  await shot(a.page, "large-file-01-upload.png");

  // =========================================================================
  // 3. 刷新后 250MB 卡片仍在（大文件消息已持久化）
  // =========================================================================
  step("3. 刷新页面后 250MB 文件卡片仍在");
  await a.page.reload({ waitUntil: "networkidle" });
  await readyApp(a.page, "A-刷新后");
  await assertAssistantFirst(a.page, "A-刷新后");
  await openAssistant(a.page);
  await waitFileCards(a.page, 1);
  const refreshedCard = a.page
    .locator('[data-testid="file-message"]', { hasText: BIG_FILE.name })
    .first();
  assert.ok(
    (await refreshedCard.count()) >= 1,
    "刷新后 250MB 文件卡片不见了（消息没有持久化）",
  );

  // =========================================================================
  // 4. 下载：>50MB 走签名短链，download 落盘后 SHA-256 对比 + curl 无鉴权
  // =========================================================================
  step("4. 点击下载（签名短链），核对落盘字节 SHA-256 与无 Authorization 的 curl");
  const downloadUrlResponsePromise = a.page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /^\/api\/media\/[^/]+\/download-url$/.test(
        new URL(response.url()).pathname,
      ),
    { timeout: 30000 },
  );
  const downloadEventPromise = a.page.waitForEvent("download", {
    timeout: 300000,
  });
  await refreshedCard.locator('[data-testid="file-download"]').click();
  const [downloadUrlResponse, download] = await Promise.all([
    downloadUrlResponsePromise,
    downloadEventPromise,
  ]);
  assert.equal(
    downloadUrlResponse.status(),
    200,
    `POST download-url 应返回 200，实际 ${downloadUrlResponse.status()}`,
  );
  const downloadInfo = await downloadUrlResponse.json();
  assert.equal(
    typeof downloadInfo.url,
    "string",
    `download-url 没有返回 url：${JSON.stringify(downloadInfo)}`,
  );
  assert.match(
    downloadInfo.url,
    /^\/api\/media\/[^/]+\/signed\?token=/,
    `签名下载 URL 形状不对：${downloadInfo.url}`,
  );
  const signedUrl = new URL(downloadInfo.url, BASE).href;
  assert.equal(
    uploadStats.downloadUrl,
    1,
    `>50MB 下载应走 1 次 POST /api/media/:id/download-url（签名短链），实际 ${uploadStats.downloadUrl} 次`,
  );

  assert.equal(
    download.suggestedFilename(),
    BIG_FILE.name,
    "下载文件名应与原文件名一致",
  );
  const downloadFailure = await download.failure();
  assert.equal(downloadFailure, null, `下载失败：${downloadFailure}`);
  const downloadedPath = await download.path();
  assert.ok(downloadedPath, "下载没有落盘");
  assert.equal(
    statSync(downloadedPath).size,
    BIG_SIZE,
    "下载文件大小应与源文件一致",
  );
  const downloadedSha256 = await sha256File(downloadedPath);
  assert.equal(downloadedSha256, expectedSha256, "下载内容 SHA-256 与源文件不一致");
  await shot(a.page, "large-file-02-download.png");

  // 4b. curl 不带 Authorization 也能拿到完整字节（签名链接是公开短链）。
  const fullGet = execFileSync(
    "curl",
    ["-sS", "-o", "/dev/null", "-w", "%{http_code} %{size_download}", signedUrl],
    { encoding: "utf8", timeout: 180000 },
  ).trim();
  assert.equal(
    fullGet,
    `200 ${BIG_SIZE}`,
    `无 Authorization 的 curl 应返回完整文件，实际「${fullGet}」`,
  );

  // =========================================================================
  // 5. Range: bytes=0-99 → 206 + Content-Range + 长度 100
  // =========================================================================
  step("5. 签名短链 Range 请求应返回 206 + 100 字节");
  const rangeHeadersPath = path.join(tmp, "signed-range.headers");
  const rangeBodyPath = path.join(tmp, "signed-range.body");
  execFileSync(
    "curl",
    [
      "-sS",
      "-D",
      rangeHeadersPath,
      "-o",
      rangeBodyPath,
      "-H",
      "Range: bytes=0-99",
      signedUrl,
    ],
    { timeout: 60000 },
  );
  const rangeHeaders = readFileSync(rangeHeadersPath, "utf8");
  const rangeBody = readFileSync(rangeBodyPath);
  assert.match(rangeHeaders, /HTTP\/1\.[01] 206/i, `Range 请求没有返回 206：\n${rangeHeaders}`);
  assert.match(
    rangeHeaders,
    new RegExp(`content-range:\\s*bytes 0-99/${BIG_SIZE}`, "i"),
    `Content-Range 不对：\n${rangeHeaders}`,
  );
  assert.match(
    rangeHeaders,
    /accept-ranges:\s*bytes/i,
    `响应缺少 Accept-Ranges: bytes：\n${rangeHeaders}`,
  );
  assert.match(
    rangeHeaders,
    new RegExp(`content-disposition:\\s*attachment[^\\r\\n]*`, "i"),
    `签名下载应带 Content-Disposition: attachment：\n${rangeHeaders}`,
  );
  assert.equal(rangeBody.length, 100, `Range body 长度应为 100，实际 ${rangeBody.length}`);
  assert.deepEqual(
    [...new Set(rangeBody)],
    [0],
    "250MB 稀疏文件内容应全 0，Range 返回的不是全 0",
  );

  // =========================================================================
  // 6. 同账号第二设备能看到这张 250MB 卡片
  // =========================================================================
  step("6. 同一账号第二个浏览器上下文能看到 250MB 文件卡片");
  const b = await makePage(PHONE_LIN, "B-第二设备", DESKTOP_SECOND);
  await assertAssistantFirst(b.page, "B-第二设备");
  await openAssistant(b.page);
  await waitFileCards(b.page, 1);
  const secondCard = b.page
    .locator('[data-testid="file-message"]', { hasText: BIG_FILE.name })
    .first();
  assert.ok(
    (await secondCard.count()) >= 1,
    "第二设备没有看到 250MB 文件卡片",
  );
  const secondCardText = await visibleText(secondCard);
  assert.match(secondCardText, sizePattern, `第二设备卡片大小文案不对：${secondCardText}`);

  // =========================================================================
  // 7. 390×844 手机端无横向溢出
  // =========================================================================
  step("7. 390×844 手机端检查横向溢出");
  const m = await makePage(PHONE_LIN, "M-手机端", MOBILE);
  await assertAssistantFirst(m.page, "M-手机端");
  await openAssistant(m.page);
  await waitFileCards(m.page, 1);
  await assertInfoCard(m.page, "M-手机端");

  const overflow = await m.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 2, `手机端整页横向溢出 ${overflow}px`);
  const overflowingNodes = await m.page.evaluate(() => {
    const viewportWidth = window.innerWidth;
    const bad = [];
    for (const node of document.querySelectorAll(
      '[data-testid="file-transfer-info"], [data-testid="file-message"]',
    )) {
      const rect = node.getBoundingClientRect();
      if (rect.left < -1 || rect.right > viewportWidth + 1) {
        bad.push({
          testid: node.getAttribute("data-testid"),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          viewportWidth,
        });
      }
    }
    return bad;
  });
  assert.deepEqual(
    overflowingNodes,
    [],
    `手机端说明卡/文件卡片横向溢出：${JSON.stringify(overflowingNodes)}`,
  );
  await shot(m.page, "large-file-03-mobile.png");
  await m.context.close();

  // =========================================================================
  // 8. 0 console / pageerror（重试 abort 的预期网络噪音单独列出）
  // =========================================================================
  step("8. 检查 console / pageerror（除重试 abort 的网络噪音外应为 0）");
  assert.deepEqual(errors, [], `浏览器出现非预期报错：\n${errors.join("\n")}`);
  assert.ok(
    expectedNetworkNoise.length <= 2,
    `重试 abort 的预期网络噪音条数异常：${JSON.stringify(expectedNetworkNoise)}`,
  );

  console.log(
    JSON.stringify(
      {
        ok: true,
        baseUrl: BASE,
        file: { name: BIG_FILE.name, size: BIG_SIZE },
        chunks: {
          expected: CHUNK_COUNT,
          chunkSize: UPLOAD_CHUNK_SIZE,
          putRequests: uploadStats.chunks.length,
          uniqueChunks: uniqueChunks.size,
          retriedChunkIndex: RETRY_CHUNK_INDEX,
          retryHits,
        },
        requestStats: {
          init: uploadStats.init,
          complete: uploadStats.complete,
          downloadUrl: uploadStats.downloadUrl,
        },
        uploadMs,
        sha256: { source: expectedSha256, downloaded: downloadedSha256 },
        downloadSize: statSync(downloadedPath).size,
        signedCurl: { fullGet, rangeStatus: 206, rangeLength: rangeBody.length },
        assistantSizeLimit: UNLIMITED_FILE_SIZE_LABEL,
        mobileOverflowPx: overflow,
        screenshots,
        expectedNetworkNoise,
        consoleErrors: errors,
      },
      null,
      2,
    ),
  );
} catch (error) {
  if (lastPage) {
    await lastPage
      .screenshot({ path: path.join(SHOTS, "_large-file-failure.png") })
      .catch(() => {});
    console.error("失败现场截图：shots/_large-file-failure.png");
  }
  console.error(
    "诊断信息：",
    JSON.stringify(diagnostics(), null, 2),
  );
  console.error("\n❌ 大文件传输 E2E 失败：", error?.message ?? error);
  throw error;
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
