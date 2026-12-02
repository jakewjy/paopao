/**
 * 内置表情包 1000 张回归：每个包都能打开、每包 50 张、文案不被截断、
 * 新表情能正常发到聊天里（自己 + 对方），手机端不横向溢出。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-sticker-catalog.mjs
 *   BASE_URL=http://127.0.0.1:8790 node scripts/test-sticker-catalog.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};
const consoleErrors = [];
const trackErrors = (page, label) => {
  page.on("pageerror", (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${label} console: ${message.text()}`);
  });
};

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForTimeout(300);
  const enter = page.getByRole("button", { name: /进入泡泡/ });
  if (await enter.count()) await enter.click().catch(() => undefined);
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
}

async function openChat(page, peerName) {
  const named = page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first();
  const target = (await named.count()) ? named : page.locator(".conversation").first();
  await target.click();
  await page.waitForTimeout(800);
}

/** 打开表情面板并切到「表情包」页（兼容新旧两版输入条）。 */
async function openStickerPanel(page) {
  const packToggle = page.locator('button[data-sticker-toggle][title="表情包"]');
  if (await packToggle.isVisible().catch(() => false)) {
    await packToggle.click();
  } else {
    await page.locator('button[data-sticker-toggle][title="表情"]').click();
    await page.getByRole("tab", { name: "表情包", exact: true }).click();
  }
  await page.waitForSelector(".sticker-panel");
  await page.waitForTimeout(500);
}

const EXPECTED_PACKS = 20;
const EXPECTED_PER_PACK = 50;

const desktop = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const page = await desktop.newPage();
trackErrors(page, "desktop");
await login(page, "林一");
await openChat(page, "苏晚");
await openStickerPanel(page);

const BUILTIN_CHIP = ".sticker-chips .sticker-chip[data-pack-kind='builtin']";
const chips = await page.evaluate(() =>
  Array.from(document.querySelectorAll(".sticker-chips .sticker-chip[data-pack-kind='builtin']")).map(
    (chip) => chip.textContent?.trim() ?? "",
  ),
);
check(chips.length === EXPECTED_PACKS, `内置表情包应有 ${EXPECTED_PACKS} 套，实际 ${chips.length} 套：${chips.join(" / ")}`);

let totalCells = 0;
const clipping = [];
const packDetails = [];
for (let index = 0; index < chips.length; index += 1) {
  const chip = page.locator(BUILTIN_CHIP).nth(index);
  await chip.click();
  await page.waitForTimeout(220);
  const cells = page.locator(".sticker-grid .sticker-cell");
  const count = await cells.count();
  totalCells += count;
  const problems = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".sticker-grid .sticker-cell")).flatMap((cell) => {
      const art = cell.querySelector(".sticker-art");
      const caption = cell.querySelector(".sticker-art__caption");
      const emoji = cell.querySelector(".sticker-art__emoji");
      const out = [];
      if (!art) out.push("缺少 .sticker-art");
      if (!emoji?.textContent?.trim()) out.push("缺少 emoji");
      if (caption) {
        if (caption.scrollWidth > caption.clientWidth + 1) {
          out.push(`文案被截断：${caption.textContent}`);
        }
      } else if (art?.getAttribute("aria-label")?.includes("表情")) {
        out.push("缺少文案 pill");
      }
      return out;
    }),
  );
  clipping.push(...problems.map((problem) => `${chips[index]} / ${problem}`));
  check(count === EXPECTED_PER_PACK, `「${chips[index]}」应有 ${EXPECTED_PER_PACK} 张，实际 ${count}`);
  packDetails.push({ pack: chips[index], cells: count, problems: problems.length });
  if (index < 3) {
    await page.screenshot({ path: `shots/sticker-catalog-${String(index + 1).padStart(2, "0")}.png` });
  }
}
check(totalCells === EXPECTED_PACKS * EXPECTED_PER_PACK, `内置表情总数应为 ${EXPECTED_PACKS * EXPECTED_PER_PACK}，实际 ${totalCells}`);
check(clipping.length === 0, `有 ${clipping.length} 条文案被截断/缺失：${clipping.slice(0, 8).join("；")}`);

// 从「热梗速递」发一张，确认聊天里能渲染（消息只存 id，客户端重建卡片）。
const before = await page.locator(".chat .chat-sticker").count();
const hotChip = page.locator(BUILTIN_CHIP).nth(5);
await hotChip.click();
await page.waitForTimeout(300);
const firstCaption = await page
  .locator(".sticker-grid .sticker-cell .sticker-art__caption")
  .first()
  .textContent();
await page.locator(".sticker-grid .sticker-cell-button").first().click();
await page.waitForTimeout(1500);
const after = await page.locator(".chat .chat-sticker").count();
check(after === before + 1, `新包表情应能发送到聊天（before ${before}, after ${after}）`);
const sentCaption = await page
  .locator(".chat .chat-sticker .sticker-art__caption")
  .last()
  .textContent()
  .catch(() => null);
check(sentCaption === firstCaption, `聊天里渲染的文案应与面板一致（${firstCaption} vs ${sentCaption}）`);
await page.screenshot({ path: "shots/sticker-catalog-sent.png" });

// 手机端：新包能打开、无横向溢出。
const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const mobile = await mobileContext.newPage();
trackErrors(mobile, "mobile");
await login(mobile, "林一");
await openChat(mobile, "苏晚");
await mobile.locator('button[data-sticker-toggle][title="表情"]').click();
await mobile.waitForSelector(".sticker-panel");
await mobile.getByRole("tab", { name: "表情包", exact: true }).click();
await mobile.waitForTimeout(500);
const mobileOverflow = await mobile.evaluate(() => {
  const panel = document.querySelector(".sticker-panel");
  return {
    panel: panel ? panel.scrollWidth - panel.clientWidth : null,
    body: document.body.scrollWidth - window.innerWidth,
    firstPackCells: document.querySelectorAll(".sticker-grid .sticker-cell").length,
  };
});
check(mobileOverflow.panel <= 0, `手机端表情面板横向溢出 ${mobileOverflow.panel}px`);
check(mobileOverflow.body <= 0, `手机端页面横向溢出 ${mobileOverflow.body}px`);
check(mobileOverflow.firstPackCells === EXPECTED_PER_PACK, `手机端默认包应有 ${EXPECTED_PER_PACK} 张，实际 ${mobileOverflow.firstPackCells}`);
await mobile.screenshot({ path: "shots/sticker-catalog-mobile.png" });

const result = {
  base,
  packs: chips.length,
  stickers: totalCells,
  packsWithClippedCaptions: clipping.length,
  mobile: mobileOverflow,
  consoleErrors,
  errors,
  packDetails,
};
console.log(JSON.stringify(result, null, 2));
await browser.close();
if (errors.length || consoleErrors.length) process.exitCode = 1;
