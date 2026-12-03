/**
 * 文件传输助手 E2E 回归（对应 FILE_TRANSFER_ASSISTANT_SPEC.md「E2E」一节）。
 *
 * 覆盖 11 条：
 *  1. 林一登录 → 侧栏第一条是「文件传输助手」（data-testid="assistant-conversation"）；
 *  2. 打开助手 → 上传说明卡可见，含「单个文件不限大小」（助手不设单文件上限，只受
 *     服务器磁盘空间限制）/ 9 个 / PDF、Word、ZIP / exe 等关键文案；
 *  3. 一次选 PDF + PPTX + ZIP + MP4（4 个）→ 4 张文件卡片；侧栏预览出现「［文件］」；
 *  4. .exe 照样发出（不再按扩展名拦截），只给一句「确认来源」提示，文件卡片带「可执行」标签；
 *  5. 普通单聊仍受 200MB 限制：给苏晚发 MAX_FILE_BYTES+1 的稀疏文件被客户端拦下
 *     （助手不拦，助手能传多大由独立的大文件 E2E 脚本验证）；
 *  6. 一次选 10 个 txt → 只发 9 个并出现「一次最多发送 9 个文件」提示；
 *  7. 刷新页面：助手会话和文件都还在；下载 PDF，字节与源文件一致；
 *  8. 同一账号第二个浏览器上下文：打开助手能看到第 3 步的文件，并实时收到新发的 ZIP
 *     （换设备链路，第二设备再下载 ZIP 逐字节比对）；
 *  9. 苏晚登录：自己的助手会话没有林一的文件，会话数是自己的，不串号；
 * 10. 390×844 手机端：助手会话、说明卡、文件卡片无横向溢出；
 * 11. 截图落盘 shots/file-transfer-01-sidebar.png … -05-mobile.png（另附补充截图）。
 *
 * 运行方式：必须用独立端口 + 独立数据库，不要打 8787 的演示库（会污染演示数据）：
 *   node scripts/build.mjs
 *   rm -f .data/file-transfer-test.db*
 *   PORT=8801 DB_PATH=$PWD/.data/file-transfer-test.db node server/src/index.ts &
 *   BASE_URL=http://127.0.0.1:8801 \
 *     PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-file-transfer-assistant.mjs
 *   # 跑完 kill 掉 8801 的服务进程
 *
 * 登录方式：演示账号手机号 + 演示验证码 123456（仅服务器本机 127.0.0.1 允许，
 * 需要干净数据库：演示账号没设密码才能走验证码通道）；登录后等 .app-shell。
 * 数据库必须是全新的，否则「说明卡 + 空会话 + 精确文件数」断言会被上次运行的数据污染。
 */
import assert from "node:assert/strict";
import {
  closeSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {
  MAX_FILE_BYTES,
  MAX_FILE_SIZE_LABEL,
  MAX_FILES_PER_PICK,
  UNLIMITED_FILE_SIZE_LABEL,
} from "../shared/fileTransfer.ts";

// 仓库自带的 Chromium 放在 .playwright-browsers；调用方没显式设置时用它。
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(
  process.cwd(),
  ".playwright-browsers",
);
const { chromium } = await import("playwright");

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const SHOTS = path.join(process.cwd(), "shots");
const PHONE_LIN = "13800000001";
const PHONE_SU = "13800000002";
const DEMO_CODE = "123456";

const DESKTOP = { viewport: { width: 1440, height: 960 } };
const DESKTOP_SECOND = { viewport: { width: 1280, height: 900 } };
const MOBILE = { viewport: { width: 390, height: 844 } };

const errors = [];
const screenshots = [];
const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-file-transfer-"));
mkdirSync(SHOTS, { recursive: true });

// ---------------------------------------------------------------------------
// 测试文件：第 3 步的 4 个文件 + exe + 超限文件 + 10 个 txt + 换设备 ZIP。
// 字节内容都有稳定特征，便于下载后逐字节比对。
// ---------------------------------------------------------------------------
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
      Buffer.from("paopao-pptx-file-transfer-2026"),
    ]),
  },
  {
    name: "素材包.zip",
    bytes: Buffer.concat([
      Buffer.from("PK\x03\x04", "binary"),
      Buffer.from("paopao-zip-file-transfer-2026"),
    ]),
  },
  {
    name: "演示视频.mp4",
    bytes: Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from("ftypmp42"),
      Buffer.from("paopao-mp4-file-transfer-2026"),
    ]),
  },
];
const EXE_FILE = { name: "危险程序.exe", bytes: Buffer.from("MZ blocked fixture") };
const BIG_FILE = {
  // 普通会话上限来自 shared 常量（200MB）；多 1 字节刚好越线。
  // 文件传输助手不设上限，所以这个文件只在这里的「苏晚单聊」里验证拦截。
  // 用稀疏文件造大小，不要 Buffer.alloc(200MB)：只占元数据、不真占内存和磁盘。
  name: `超大文件-${MAX_FILE_SIZE_LABEL}+1.bin`,
};
const TXT_FILES = Array.from({ length: MAX_FILES_PER_PICK + 1 }, (_, index) => ({
  name: `笔记-${String(index + 1).padStart(2, "0")}.txt`,
  bytes: Buffer.from(`paopao file transfer txt fixture ${index + 1}\n`, "utf8"),
}));
const ZIP_SECOND_DEVICE = {
  name: "换设备验证.zip",
  bytes: Buffer.concat([
    Buffer.from("PK\x03\x04", "binary"),
    Buffer.from("paopao-second-device-zip-fixture-2026"),
  ]),
};

const ALL_FIXTURES = [...FILES, EXE_FILE, ...TXT_FILES, ZIP_SECOND_DEVICE];
for (const file of ALL_FIXTURES) {
  file.path = path.join(tmp, file.name);
  writeFileSync(file.path, file.bytes);
}

/** 稀疏文件：先建空文件再把大小 ftruncate 到目标值，内容全 0 但几乎不占磁盘。 */
function createSparseFile(filePath, size) {
  const fd = openSync(filePath, "w");
  try {
    ftruncateSync(fd, size);
  } finally {
    closeSync(fd);
  }
}

BIG_FILE.path = path.join(tmp, BIG_FILE.name);
createSparseFile(BIG_FILE.path, MAX_FILE_BYTES + 1);

// ---------------------------------------------------------------------------
// 通用工具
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

function fileCards(page) {
  return page.locator('[data-testid="file-message"]');
}

async function countFileCards(page) {
  return await page.locator('[data-testid="file-message"]').count();
}

/** 等文件卡片数量刚好等于 expected（比 >= 更适合做精确条数断言）。 */
async function waitFileCards(page, expected, timeout = 60000) {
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

async function assertHasFileCard(page, fileName, label) {
  const card = page.locator('[data-testid="file-message"]', { hasText: fileName });
  assert.ok(
    (await card.count()) >= 1,
    `${label}：没有找到文件卡片「${fileName}」`,
  );
}

/** 点文件卡片里的下载按钮，等下载落盘并逐字节比对。 */
async function downloadAndCompare(page, card, fileName, expectedBytes, label) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20000 }),
    card.locator('[data-testid="file-download"]').click(),
  ]);
  assert.equal(
    download.suggestedFilename(),
    fileName,
    `${label}：下载文件名不对`,
  );
  const downloadedPath = await download.path();
  assert.ok(downloadedPath, `${label}：下载没有落盘`);
  assert.deepEqual(
    readFileSync(downloadedPath),
    expectedBytes,
    `${label}：下载内容与源文件不一致`,
  );
}

const assistantRow = (page) =>
  page.locator('[data-testid="assistant-conversation"]').first();

/** 断言侧栏第一条固定是文件传输助手。 */
async function assertAssistantFirst(page, label) {
  const rows = page.locator(".conversation-list .conversation");
  await rows
    .first()
    .waitFor({ state: "visible", timeout: 20000 });
  assert.equal(
    await page.locator('[data-testid="assistant-conversation"]').count(),
    1,
    `${label}：侧栏应有且只有一个 assistant-conversation`,
  );
  // 泡泡 AI 助手可用时固定在文件传输助手**上方**（APP_README「泡泡 AI 助手」）。
  // 不可用时文件传输助手就是第一条；两种布局都接受，但两者之外不能再有行插在顶部。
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

/** 打开文件传输助手会话，等说明卡出现。 */
async function openAssistant(page) {
  await assistantRow(page).click();
  await page.waitForSelector('[data-testid="chat"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="file-transfer-info"]', {
    timeout: 20000,
  });
  await page.waitForTimeout(400);
}

// ---------------------------------------------------------------------------
// 登录：演示账号手机号 + 验证码 123456
// 新版登录页默认是「密码登录」，先切到验证码通道；兜底用本机演示账号卡
// （卡片内部就是 onCodeLogin(phone, "123456")，和验证码登录同一条链路）。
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
// 浏览器
// ---------------------------------------------------------------------------
const browser = await chromium.launch({ headless: true });
let lastPage = null;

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
    if (message.type() === "error") {
      errors.push(`console ${label}: ${message.text()}`);
    }
  });
  await login(page, phone, label);
  return { context, page };
}

try {
  // =========================================================================
  // 1. 林一登录：侧栏第一条是「文件传输助手」
  // =========================================================================
  step("1. 林一登录，检查侧栏第一条是文件传输助手");
  const a = await makePage(PHONE_LIN, "A-林一", DESKTOP);
  await assertAssistantFirst(a.page, "A-林一");
  const linConversationCount = await a.page
    .locator(".conversation-list .conversation")
    .count();
  // 泡泡 AI 助手可用时会多一行固定会话（在文件传输助手之上），不能写死 4。
  const aiRows = await a.page
    .locator('[data-testid="ai-user-conversation"]')
    .count();
  assert.equal(
    linConversationCount,
    4 + aiRows,
    `林一应有 4 个会话（情侣 / 陈默 / 周末小分队 / 助手）+ ${aiRows} 个 AI 助手行，实际 ${linConversationCount}`,
  );
  await shot(a.page, "file-transfer-01-sidebar.png");

  // =========================================================================
  // 2. 打开助手：说明卡 + 关键文案
  // =========================================================================
  step("2. 打开文件传输助手，检查上传说明卡");
  await openAssistant(a.page);
  assert.equal(
    await a.page.locator('[data-testid="file-transfer-info"]').count(),
    1,
    "上传说明卡应该只有一个",
  );
  const infoCard = a.page.locator('[data-testid="file-transfer-info"]');
  await infoCard.waitFor({ state: "visible", timeout: 15000 });
  const infoText = await visibleText(infoCard);
  assert.ok(infoText.includes("文件传输助手"), `说明卡缺少标题：${infoText}`);
  assert.ok(
    infoText.includes("把文件拖到这里"),
    "说明卡缺少拖拽提示",
  );

  const limitSizeText = await visibleText(
    a.page.locator('[data-testid="file-transfer-limit-size"]'),
  );
  assert.match(
    limitSizeText,
    new RegExp(`单个文件\\s*${UNLIMITED_FILE_SIZE_LABEL}`),
    `助手单文件上限文案应为「${UNLIMITED_FILE_SIZE_LABEL}」：${limitSizeText}`,
  );
  assert.ok(
    limitSizeText.includes("磁盘"),
    `助手「不限大小」应说明只受磁盘空间限制：${limitSizeText}`,
  );
  assert.ok(
    !limitSizeText.includes(MAX_FILE_SIZE_LABEL),
    `助手说明卡不应再出现普通会话上限 ${MAX_FILE_SIZE_LABEL}：${limitSizeText}`,
  );

  const limitCountText = await visibleText(
    a.page.locator('[data-testid="file-transfer-limit-count"]'),
  );
  assert.match(
    limitCountText,
    new RegExp(`一次最多选择\\s*${MAX_FILES_PER_PICK}\\s*个文件`),
    `一次选择上限文案不对：${limitCountText}`,
  );

  const formatsText = await visibleText(
    a.page.locator('[data-testid="file-transfer-formats"]'),
  );
  for (const keyword of ["文档", "图片", "音视频", "压缩包", "代码", "PDF", "Word", "ZIP"]) {
    assert.ok(
      formatsText.includes(keyword),
      `支持格式说明缺少「${keyword}」`,
    );
  }

  const allFormatsText = await visibleText(
    a.page.locator('[data-testid="file-transfer-formats-all"]'),
  );
  assert.match(allFormatsText, /任何格式/i, `「任何格式都能发」文案缺失：${allFormatsText}`);
  assert.match(allFormatsText, /exe/i, `格式说明缺少 exe：${allFormatsText}`);
  const execWarnText = await visibleText(
    a.page.locator('[data-testid="file-transfer-exec-warning"]'),
  );
  assert.match(execWarnText, /确认来源/, `可执行文件提示缺失：${execWarnText}`);

  // 聊天头部副标题、回形针 title、输入框 placeholder 与说明卡同一口径。
  const chatSubText = await visibleText(a.page.locator(".chat-sub"));
  assert.ok(
    chatSubText.includes("单文件不限大小"),
    `聊天头部副标题应写明「单文件不限大小」：${chatSubText}`,
  );
  assert.match(
    chatSubText,
    new RegExp(`一次最多\\s*${MAX_FILES_PER_PICK}\\s*个`),
    `聊天头部副标题缺少「一次最多 ${MAX_FILES_PER_PICK} 个」：${chatSubText}`,
  );
  assert.ok(
    !chatSubText.includes(MAX_FILE_SIZE_LABEL),
    `聊天头部副标题不应再出现普通会话上限 ${MAX_FILE_SIZE_LABEL}：${chatSubText}`,
  );
  const attachTitle =
    (await a.page.locator('[data-testid="attach-file"]').getAttribute("title")) ??
    "";
  assert.ok(attachTitle.includes("发送文件"), `回形针 title 不对：${attachTitle}`);
  assert.ok(
    attachTitle.includes(UNLIMITED_FILE_SIZE_LABEL),
    `回形针 title 应写明「${UNLIMITED_FILE_SIZE_LABEL}」：${attachTitle}`,
  );
  assert.match(
    attachTitle,
    new RegExp(`${MAX_FILES_PER_PICK}\\s*个`),
    `回形针 title 缺少一次 ${MAX_FILES_PER_PICK} 个：${attachTitle}`,
  );
  const composerPlaceholder = await a.page
    .locator(".composer textarea")
    .first()
    .getAttribute("placeholder");
  assert.ok(
    (composerPlaceholder ?? "").includes("给自己发个文件"),
    `助手输入框 placeholder 不对：${composerPlaceholder}`,
  );

  // 助手会话没有通话/举报/黑名单等无意义入口。
  assert.equal(
    await a.page.getByRole("button", { name: "语音通话" }).count(),
    0,
    "助手会话不应再有语音通话按钮",
  );
  assert.equal(
    await a.page.getByRole("button", { name: "视频通话" }).count(),
    0,
    "助手会话不应再有视频通话按钮",
  );
  assert.equal(
    await a.page.getByRole("button", { name: "更多" }).count(),
    0,
    "助手会话不应再有「更多」菜单",
  );

  // 空会话文案 + 空底部说明卡都在消息区，避免「空白一片」。
  const emptyScrollText = await visibleText(a.page.locator(".message-scroll"));
  assert.ok(
    emptyScrollText.includes("选个文件发给自己吧"),
    `空会话文案不对：${emptyScrollText.slice(0, 120)}`,
  );
  const before4 = await countFileCards(a.page);
  assert.equal(
    before4,
    0,
    "全新数据库里助手会话应该没有文件；请先 rm -f .data/file-transfer-test.db* 用干净库跑",
  );
  await shot(a.page, "file-transfer-02-info.png");

  // =========================================================================
  // 3. 一次选 PDF + PPTX + ZIP + MP4（4 个）
  // =========================================================================
  step("3. 一次选择 PDF/PPTX/ZIP/MP4 四个文件");
  await a.page.setInputFiles(
    '[data-testid="file-input"]',
    FILES.map((file) => file.path),
  );
  await waitFileCards(a.page, 4);
  assert.equal(await countFileCards(a.page), 4, "应发出 4 张文件卡片");
  for (const file of FILES) {
    await assertHasFileCard(a.page, file.name, "A-林一");
  }
  const previewAfterFiles = await visibleText(
    assistantRow(a.page).locator(".conversation-preview"),
  );
  assert.match(
    previewAfterFiles,
    /［文件］/,
    `侧栏预览应出现「［文件］」，实际：${previewAfterFiles}`,
  );
  await shot(a.page, "file-transfer-03-files.png");

  // =========================================================================
  // 4. .exe 不再被拦截，正常发出（只提示确认来源）
  // =========================================================================
  step("4. 发送 .exe 应成功并给出「确认来源」提示");
  const beforeExe = await countFileCards(a.page);
  await a.page.setInputFiles('[data-testid="file-input"]', [EXE_FILE.path]);
  const exeToast = await waitToast(a.page, /确认来源/, "exe 提示");
  await a.page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="file-message"]').length ===
      expected,
    beforeExe + 1,
    { timeout: 15000 },
  );
  assert.ok(
    await a.page
      .locator('[data-testid="file-message"]')
      .last()
      .locator(".file-warn")
      .isVisible(),
    ".exe 文件卡片应显示「可执行」标签",
  );

  // =========================================================================
  // 5. 普通单聊仍有 200MB 上限；助手不设上限（助手 >200MB 由大文件 E2E 覆盖）
  // =========================================================================
  step(`5. 普通单聊发送 ${MAX_FILE_SIZE_LABEL}+1 字节仍应被拦下`);
  // 切到和「苏晚」的单聊：助手会话现在不拦超大文件，普通会话仍是 200MB 上限。
  await a.page
    .locator(".conversation-list .conversation", { hasText: "苏晚" })
    .first()
    .click();
  await a.page.waitForSelector('[data-testid="chat"]', { timeout: 20000 });
  await a.page.waitForTimeout(400);
  const directCardsBefore = await countFileCards(a.page);
  await a.page.setInputFiles('[data-testid="file-input"]', [BIG_FILE.path]);
  const bigToast = await waitToast(
    a.page,
    new RegExp(`文件不能超过\\s*${MAX_FILE_SIZE_LABEL}`),
    `${MAX_FILE_SIZE_LABEL} 上限`,
  );
  assert.ok(
    bigToast.includes(MAX_FILE_SIZE_LABEL),
    `普通会话超限 toast 文案不对：${bigToast}`,
  );
  await a.page.waitForTimeout(700);
  assert.equal(
    await countFileCards(a.page),
    directCardsBefore,
    "超限文件不应在普通单聊生成文件消息",
  );
  // 回到助手，后续步骤继续在助手会话里验证。
  await openAssistant(a.page);
  assert.equal(
    await countFileCards(a.page),
    beforeExe,
    "助手会话里原有文件数不应变化",
  );

  // =========================================================================
  // 6. 一次选 10 个 txt → 只发 9 个
  // =========================================================================
  step("6. 一次选择 10 个 txt，只应发送前 9 个");
  await a.page.setInputFiles(
    '[data-testid="file-input"]',
    TXT_FILES.map((file) => file.path),
  );
  const limitToast = await waitToast(
    a.page,
    new RegExp(`一次最多发送\\s*${MAX_FILES_PER_PICK}\\s*个文件`),
    "一次最多 9 个",
  );
  await waitFileCards(a.page, beforeExe + MAX_FILES_PER_PICK);
  assert.equal(
    await countFileCards(a.page),
    beforeExe + MAX_FILES_PER_PICK,
    `10 个文件应只发送前 ${MAX_FILES_PER_PICK} 个`,
  );
  for (const file of TXT_FILES.slice(0, MAX_FILES_PER_PICK)) {
    await assertHasFileCard(a.page, file.name, "A-林一-txt");
  }
  const droppedFile = TXT_FILES[MAX_FILES_PER_PICK];
  assert.equal(
    await a.page
      .locator('[data-testid="file-message"]', { hasText: droppedFile.name })
      .count(),
    0,
    `第 10 个文件「${droppedFile.name}」不应被发送`,
  );

  // =========================================================================
  // 7. 刷新页面：会话/文件都在；下载 PDF 字节一致
  // =========================================================================
  step("7. 刷新页面，检查持久化并下载第一个 PDF");
  const beforeRefresh = await countFileCards(a.page);
  await a.page.reload({ waitUntil: "networkidle" });
  await readyApp(a.page, "A-刷新后");
  await assertAssistantFirst(a.page, "A-刷新后");
  await openAssistant(a.page);
  await waitFileCards(a.page, beforeRefresh);
  assert.equal(
    await countFileCards(a.page),
    beforeRefresh,
    "刷新后文件数量应保持不变",
  );
  const pdfCard = a.page
    .locator('[data-testid="file-message"]', { hasText: FILES[0].name })
    .first();
  await downloadAndCompare(
    a.page,
    pdfCard,
    FILES[0].name,
    FILES[0].bytes,
    "A-刷新后下载 PDF",
  );

  // =========================================================================
  // 8. 同账号第二设备：看到已有文件 + 实时收到新 ZIP + 下载校验
  // =========================================================================
  step("8. 同一账号第二个浏览器上下文：历史文件 + 实时新 ZIP");
  const b = await makePage(PHONE_LIN, "B-林一-第二设备", DESKTOP_SECOND);
  await assertAssistantFirst(b.page, "B-林一-第二设备");
  await openAssistant(b.page);
  await waitFileCards(b.page, beforeRefresh);
  for (const file of FILES) {
    await assertHasFileCard(b.page, file.name, "B-第二设备");
  }
  const beforeSecondDeviceZip = await countFileCards(b.page);
  const beforeDeviceZip = await countFileCards(a.page);
  await a.page.setInputFiles('[data-testid="file-input"]', [
    ZIP_SECOND_DEVICE.path,
  ]);
  await waitFileCards(a.page, beforeDeviceZip + 1);
  // 第二设备不刷新页面，只靠实时推送就能收到。
  await waitFileCards(b.page, beforeSecondDeviceZip + 1);
  const totalFileCount = await countFileCards(a.page);
  assert.equal(
    await countFileCards(b.page),
    totalFileCount,
    "第二设备收到的文件数应与第一设备一致",
  );
  await assertHasFileCard(b.page, ZIP_SECOND_DEVICE.name, "B-实时推送");
  const secondDeviceZipCard = b.page
    .locator('[data-testid="file-message"]', { hasText: ZIP_SECOND_DEVICE.name })
    .first();
  await downloadAndCompare(
    b.page,
    secondDeviceZipCard,
    ZIP_SECOND_DEVICE.name,
    ZIP_SECOND_DEVICE.bytes,
    "B-第二设备下载 ZIP",
  );
  await shot(b.page, "file-transfer-04-second-device.png");

  // =========================================================================
  // 9. 苏晚登录：自己的助手会话没有林一的文件，会话数不串号
  // =========================================================================
  step("9. 苏晚登录，检查账号隔离");
  const c = await makePage(PHONE_SU, "C-苏晚", DESKTOP_SECOND);
  await assertAssistantFirst(c.page, "C-苏晚");
  const suConversationCount = await c.page
    .locator(".conversation-list .conversation")
    .count();
  const suAiRows = await c.page
    .locator('[data-testid="ai-user-conversation"]')
    .count();
  assert.equal(
    suConversationCount,
    3 + suAiRows,
    `苏晚应有自己的 3 个会话（情侣 / 周末小分队 / 助手）+ ${suAiRows} 个 AI 助手行，实际 ${suConversationCount}`,
  );
  assert.notEqual(
    suConversationCount,
    linConversationCount,
    "苏晚的会话数应与林一不同（陈默的单聊只在林一那边）",
  );
  await openAssistant(c.page);
  assert.equal(
    await countFileCards(c.page),
    0,
    "苏晚的助手会话不应看到林一发的任何文件",
  );
  const suPageText = await c.page.evaluate(() => document.body.innerText);
  const linFileNames = [...FILES, ...TXT_FILES, ZIP_SECOND_DEVICE].map(
    (file) => file.name,
  );
  for (const fileName of linFileNames) {
    assert.ok(
      !suPageText.includes(fileName),
      `苏晚页面出现了林一的文件名「${fileName}」（账号串号）`,
    );
  }
  const suPreview = await visibleText(
    assistantRow(c.page).locator(".conversation-preview"),
  );
  assert.ok(
    suPreview.includes("暂无文件"),
    `苏晚的空助手会话预览应是 BIO，实际：${suPreview}`,
  );
  await shot(c.page, "file-transfer-07-susan-isolation.png");
  await c.context.close();

  // =========================================================================
  // 10/11. 390×844 手机端：无横向溢出 + 截图
  // =========================================================================
  step("10/11. 390×844 手机端检查横向溢出并截图");
  const m = await makePage(PHONE_LIN, "M-林一-手机端", MOBILE);
  await assertAssistantFirst(m.page, "M-手机端");
  await openAssistant(m.page);
  await waitFileCards(m.page, totalFileCount);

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

  // 先滚到顶部截说明卡，再滚到底部截文件卡片。
  await m.page.locator(".message-scroll").evaluate((element) => {
    element.scrollTop = 0;
  });
  await shot(m.page, "file-transfer-05-mobile.png");
  await m.page.locator(".message-scroll").evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await shot(m.page, "file-transfer-06-mobile-files.png");
  await m.context.close();

  // =========================================================================
  // 收尾：0 console/pageerror
  // =========================================================================
  step("检查 console / pageerror（应为 0）");
  assert.deepEqual(errors, [], `浏览器出现报错：\n${errors.join("\n")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        baseUrl: BASE,
        login: { phoneLin: PHONE_LIN, phoneSu: PHONE_SU, code: DEMO_CODE },
        conversationCounts: {
          lin: linConversationCount,
          su: suConversationCount,
        },
        fileCounts: {
          afterFourFiles: 4,
          beforeRefresh,
          afterSecondDeviceZip: totalFileCount,
          susanAssistant: 0,
        },
        toasts: { exeToast, bigToast, limitToast },
        screenshots,
        mobileOverflowPx: overflow,
        consoleErrors: errors,
      },
      null,
      2,
    ),
  );
} catch (error) {
  if (lastPage) {
    await lastPage
      .screenshot({ path: path.join(SHOTS, "_file-transfer-failure.png") })
      .catch(() => {});
    console.error("失败现场截图：shots/_file-transfer-failure.png");
  }
  console.error("\n❌ 文件传输助手 E2E 失败：", error?.message ?? error);
  throw error;
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
