/**
 * 连续消息间距回归测试（2026-11-11）。
 *
 * 背景：用户反馈「连着发送消息，之间要隔一段距离」。实测连发 3 条气泡的相邻间距是 **0px**，
 * 三条消息直接贴成一个色块。根因不是数值太小，而是选择器指错了地方——每条消息外面还有一层
 * 包日期分隔的 `.message-unit` 包裹 div，`.message-row + .message-row` 永远命中不到，
 * native.css 里写的 3px / 12px 从未生效。修复见 app/src/native.css 与
 * app/src/components/ChatView.tsx（包裹层加 `.message-unit`）。
 *
 * 本脚本用林一 ↔ 陈默两个演示账号现发消息，断言：
 *   - 每条消息都有 `.message-unit` 包裹层，`.message-row` 自身 margin-top 必须是 0；
 *   - 换人（对方 → 自己）间距 16px、同人连发 10px（容差 0.6px，防小数像素）；
 *   - 桌面 1440×960 与手机 390×844 都是这个值；
 *   - 全程无 pageerror / console error。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-message-spacing.mjs
 *   BASE_URL=http://127.0.0.1:8788 node scripts/test-message-spacing.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = (process.env.BASE_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const SAME_GAP = 10;
const CHANGE_GAP = 16;
const TOLERANCE = 0.6;

await mkdir("shots", { recursive: true });

const errors = [];
const checks = [];
function check(condition, message, detail) {
  checks.push({ ok: Boolean(condition), message, detail });
  if (!condition) errors.push(`${message}${detail ? `（${detail}）` : ""}`);
}

async function apiLogin(phone) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (!response.ok) throw new Error(`login ${phone} → ${response.status} ${await response.text()}`);
  return response.json();
}

const [lin, chen] = await Promise.all([apiLogin("13800000001"), apiLogin("13800000003")]);

const browser = await chromium.launch({ headless: true });

function trackErrors(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/favicon/i.test(message.text())) return;
    errors.push(`${label} console: ${message.text()}`);
  });
}

async function openChat(page, token, peerName) {
  const context = page.context();
  await context.addInitScript(({ token }) => localStorage.setItem("paopao_token", token), {
    token,
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 });
  await page.locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first()
    .click();
  await page.waitForFunction(
    (target) => document.querySelector(".chat-name")?.textContent?.includes(target) ?? false,
    peerName,
    { timeout: 15000 },
  );
  await page.waitForTimeout(500);
}

async function send(page, text) {
  const composer = page.locator(".composer textarea").last();
  await composer.click();
  await composer.fill(text);
  await composer.press("Enter");
  await page.waitForTimeout(260);
}

/** 量最后 5 条消息：text 用来定位本次连发的 4 条，gap 用真实盒子差。 */
function measureLastMessages(page) {
  return page.evaluate(() => {
    const units = [...document.querySelectorAll(".message-scroll .message-unit")].slice(-8);
    return units.map((unit) => {
      // 2026-11-13：多选功能在 unit 与 row 之间插入了 .message-select-wrap，
      // 直接子级查询会失配；这里改用后代查询，包裹层语义改由 closest(".message-unit") 断言。
      const row = unit.querySelector(".message-row");
      const box = unit.getBoundingClientRect();
      const rowStyle = row ? getComputedStyle(row) : null;
      return {
        text: (unit.querySelector(".message-text")?.textContent ?? "").trim(),
        own: unit.querySelector(".message-row.own") !== null,
        unitTop: +box.top.toFixed(2),
        unitBottom: +box.bottom.toFixed(2),
        unitMarginTop: getComputedStyle(unit).marginTop,
        hasRow: Boolean(row),
        rowMarginTop: rowStyle?.marginTop ?? null,
        rowInsideUnit: row ? row.closest(".message-unit") === unit : false,
      };
    });
  });
}

const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
  colorScheme: "light",
});
const linPage = await context.newPage();
trackErrors(linPage, "lin(desktop)");
await openChat(linPage, lin.token, "陈默");

// 陈默发一条，形成「换人」边界；再用林一连发 3 条，形成「同人」边界。
const stamp = Date.now().toString(36);
const fromLin = [1, 2, 3].map((index) => `间距测试·自己${index}·${stamp}`);

const chenContext = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 1,
});
const chenPage = await chenContext.newPage();
trackErrors(chenPage, "chen");
await openChat(chenPage, chen.token, "林一");
const chenText = `间距测试·对方·${stamp}`;
await send(chenPage, chenText);
await chenPage.waitForTimeout(400);

for (const text of fromLin) {
  await send(linPage, text);
}
await linPage.waitForTimeout(900);

const measured = await measureLastMessages(linPage);

// 找到本次连发窗口：陈默那条 + 林一 3 条（取最后一次出现，避免旧数据干扰）。
const tail = measured;
let start = -1;
for (let index = tail.length - 1; index >= 0; index -= 1) {
  if (tail[index].text === chenText) {
    start = index;
    break;
  }
}
check(start >= 0, "找到陈默刚发的「换人」边界消息", `text=${chenText}`);
if (start >= 0) {
  const window = tail.slice(start, start + 4);
  check(window.length === 4, "找到本次连发的 4 条消息", `found=${window.length}`);
  for (const item of window) {
    check(item.hasRow, `「${item.text}」有 .message-row`, item.text);
    check(
      item.rowInsideUnit,
      `「${item.text}」包裹在 .message-unit 里`,
      String(item.rowInsideUnit),
    );
    check(item.rowMarginTop === "0px", `「${item.text}」.message-row 自身 margin-top 为 0`, String(item.rowMarginTop));
  }
  const gaps = window.slice(1).map((item, index) => +(item.unitTop - window[index].unitBottom).toFixed(2));
  check(
    Math.abs(gaps[0] - CHANGE_GAP) <= TOLERANCE,
    `换人间距应为 ${CHANGE_GAP}px`,
    `实测 ${gaps[0]}px`,
  );
  for (const [index, gap] of gaps.slice(1).entries()) {
    check(
      Math.abs(gap - SAME_GAP) <= TOLERANCE,
      `连发第 ${index + 1}→${index + 2} 条间距应为 ${SAME_GAP}px`,
      `实测 ${gap}px`,
    );
    check(gap > 0, `连发第 ${index + 1}→${index + 2} 条不能贴在一起`, `实测 ${gap}px`);
  }
  check(
    Math.abs(window[1].unitMarginTop.replace("px", "") - CHANGE_GAP) <= TOLERANCE,
    `换人包裹层 margin-top 应为 ${CHANGE_GAP}px`,
    String(window[1].unitMarginTop),
  );
  check(
    Math.abs(window[2].unitMarginTop.replace("px", "") - SAME_GAP) <= TOLERANCE,
    `同人包裹层 margin-top 应为 ${SAME_GAP}px`,
    String(window[2].unitMarginTop),
  );
}

await linPage.locator(".chat").first().screenshot({ path: "shots/msg-spacing-desktop.png" });

// ---------- 手机端：同一批消息，不重复发送 ----------
const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  colorScheme: "light",
});
const mobilePage = await mobileContext.newPage();
trackErrors(mobilePage, "lin(mobile)");
await openChat(mobilePage, lin.token, "陈默");
await mobilePage.waitForTimeout(400);
const mobileMeasured = await measureLastMessages(mobilePage);
let mobileStart = -1;
for (let index = mobileMeasured.length - 1; index >= 0; index -= 1) {
  if (mobileMeasured[index].text === chenText) {
    mobileStart = index;
    break;
  }
}
check(mobileStart >= 0, "手机端找到本次连发的边界消息", `text=${chenText}`);
const mobileTail = mobileStart >= 0 ? mobileMeasured.slice(mobileStart, mobileStart + 4) : [];
if (mobileTail.length === 4) {
  const unitGaps = mobileTail.slice(1).map((item, index) => +(item.unitTop - mobileTail[index].unitBottom).toFixed(2));
  check(
    Math.abs(unitGaps[0] - CHANGE_GAP) <= TOLERANCE,
    "手机端换人间距应为 16px",
    `实测 ${unitGaps[0]}px`,
  );
  for (const [index, gap] of unitGaps.slice(1).entries()) {
    check(
      Math.abs(gap - SAME_GAP) <= TOLERANCE,
      `手机端连发第 ${index + 1}→${index + 2} 条间距应为 ${SAME_GAP}px`,
      `实测 ${gap}px`,
    );
  }
} else {
  errors.push(`手机端没有量到 4 条消息（found=${mobileTail.length}）`);
}
await mobilePage.screenshot({ path: "shots/msg-spacing-mobile.png" });

await browser.close();

const result = {
  base,
  checks: checks.length,
  passed: checks.filter((item) => item.ok).length,
  failed: errors.length,
  errors,
  measured: measured.map(({ text, own, unitMarginTop, rowMarginTop }) => ({
    text,
    own,
    unitMarginTop,
    rowMarginTop,
  })),
};
console.log(JSON.stringify(result, null, 2));
if (errors.length) process.exitCode = 1;
