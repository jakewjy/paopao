import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";

// 需要一个独立数据库的服务器：
//   PORT=8792 DB_PATH=.data/docx-test.db node server/src/index.ts
const base = process.env.BASE ?? "http://127.0.0.1:8792";
const docxPath = path.resolve("scripts/fixtures/docx-preview.docx");
const legacyDocPath = path.resolve("scripts/fixtures/legacy-sample.doc");

const browser = await chromium.launch({ headless: true });
const errors = [];

async function login(page) {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  // 用接口登录，避免登录页 UI 改版影响预览回归。
  await page.evaluate(async () => {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "13800000001", code: "123456" }),
    });
    const data = await response.json();
    if (!response.ok || !data.token) {
      throw new Error(data.error ?? "演示账号登录失败");
    }
    localStorage.setItem("paopao_token", data.token);
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) })
    .first()
    .click();
  await page.waitForTimeout(400);
}

async function sendFile(page, filePath) {
  await page.locator('[data-testid="file-input"]').setInputFiles(filePath);
  const name = path.basename(filePath);
  const card = page
    .locator('[data-testid="file-message"]')
    .filter({ has: page.locator(".file-name", { hasText: name }) })
    .last();
  await card.waitFor({ timeout: 15000 });
  return card;
}

// ---------- 桌面端：docx 正常渲染 ----------
const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await login(page);
const card = await sendFile(page, docxPath);
await card.locator('[data-testid="file-open"]').click();

const preview = page.locator('[data-testid="file-preview-docx"]');
await preview.waitFor({ timeout: 15000 });
await page
  .locator('[data-testid="file-preview-docx-loading"]')
  .waitFor({ state: "detached", timeout: 15000 });

// docx-preview 排出来的真页面：标题、正文、表格、页眉都要在
const pages = page.locator('[data-testid="file-preview-docx"] .docx-wrapper section.docx');
assert.ok((await pages.count()) >= 1, "至少要排出 1 页");

// 翻页 / 缩放工具条
const pageLabel = page.locator('[data-testid="docx-page"]');
assert.match(await pageLabel.innerText(), /^1 \/ \d+$/, "页数标签没有出现");
await page.locator('[data-testid="docx-zoom-in"]').click();
await page.waitForTimeout(150);
assert.equal(
  await page.locator('[data-testid="docx-zoom-reset"]').innerText(),
  "110%",
  "docx 放大按钮没有生效",
);
await page.locator('[data-testid="docx-zoom-reset"]').click();
await page.waitForTimeout(150);
assert.equal(
  await page.locator('[data-testid="docx-zoom-reset"]').innerText(),
  "100%",
  "docx 重置缩放没有生效",
);
const body = await page.locator('[data-testid="file-preview-docx"]').innerText();
assert.match(body, /泡泡 docx 预览测试/);
assert.match(body, /这是一段用来验证在线预览的正文/);
assert.match(body, /正文 \/ 标题/);
assert.match(body, /泡泡 · 文件预览页眉/);
assert.match(body, /泡泡 · 第 1 页/, "页脚也要排出来");
// Word 的项目符号是 Symbol 私用区字符；macOS 上必须换成普通 • 否则显示方框
const bullets = await page.evaluate(() => {
  const root = document.querySelector('[data-testid="file-preview-docx"]');
  const css = Array.from(root.querySelectorAll("style"))
    .map((style) => style.textContent)
    .join("\n");
  const paragraph = Array.from(root.querySelectorAll("p")).find((item) =>
    item.textContent.includes("第一项"),
  );
  return {
    hasPrivateUse: /[\uF000-\uF0FF]/.test(css),
    marker: paragraph ? getComputedStyle(paragraph, "::before").content : "",
  };
});
assert.equal(bullets.hasPrivateUse, false, "私用区字符应已换成普通符号");
assert.match(bullets.marker, /•/);
// 图片也要渲染出来（不能是空 <img>）
const imageCount = await page
  .locator('[data-testid="file-preview-docx"] img')
  .count();
assert.ok(imageCount >= 1, "文档里的图片应该渲染成 <img>");
const imageSrc = await page
  .locator('[data-testid="file-preview-docx"] img')
  .first()
  .getAttribute("src");
assert.match(imageSrc ?? "", /^data:image\//, "图片应内联为 data URL");

await page.screenshot({ path: "shots/72-file-preview-docx.png" });
await page.keyboard.press("Escape");
await page.locator('[data-testid="file-preview"]').waitFor({ state: "detached" });

// ---------- 旧版 .doc：仍然走「不支持在线预览 + 下载」 ----------
const legacyCard = await sendFile(page, legacyDocPath);
await legacyCard.locator('[data-testid="file-open"]').click();
const fallback = page.locator('[data-testid="file-preview-fallback"]');
await fallback.waitFor({ timeout: 10000 });
assert.match(await fallback.innerText(), /暂不支持在线预览/);
assert.ok(await page.locator('[data-testid="file-preview-fallback-download"]').isVisible());
await page.keyboard.press("Escape");
await page.locator('[data-testid="file-preview"]').waitFor({ state: "detached" });

assert.deepEqual(errors, [], `不应有页面异常: ${errors.join("; ")}`);
console.log("OK 桌面端 docx 预览通过");

// ---------- 手机端：不把页面撑出横向滚动 ----------
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const phone = await mobile.newPage();
phone.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
await login(phone);
const phoneCard = phone
  .locator('[data-testid="file-message"]')
  .filter({ has: phone.locator(".file-name", { hasText: "docx-preview.docx" }) })
  .last();
await phoneCard.locator('[data-testid="file-open"]').click();
await phone.locator('[data-testid="file-preview-docx"]').waitFor({ timeout: 15000 });
await phone
  .locator('[data-testid="file-preview-docx-loading"]')
  .waitFor({ state: "detached", timeout: 15000 });
const overflow = await phone.evaluate(
  () => document.documentElement.scrollWidth - window.innerWidth,
);
assert.ok(overflow <= 1, `手机端不应横向溢出，实际超出 ${overflow}px`);
await phone.screenshot({ path: "shots/72-file-preview-docx-mobile.png" });

assert.deepEqual(errors, [], `不应有页面异常: ${errors.join("; ")}`);
console.log("OK 手机端 docx 预览通过");
await browser.close();
