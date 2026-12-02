import assert from "node:assert/strict";
import { chromium } from "playwright";

/**
 * 消息菜单布局回归（2026-11-13）：
 * 菜单卡片必须装得下顶部那一排 5 个回应按钮，并且整张卡片留在视口内。
 *
 * 背景：controls-responsive.css 的大屏控件缩放把菜单宽度按旧基准 156px 放大，
 * 1440 窗口下只有 170px，扣掉内边距放不下 190px 的回应行，第 5 个 emoji
 * 溢出到卡片右边缘外面（用户截图反馈「这里超出限制了」）。
 *
 * 需要一台已构建、带演示数据的服务器：
 *   PORT=8850 DB_PATH=.data/dev.db STATIC_DIR=dist node server/src/index.ts
 * 运行：
 *   BASE=http://127.0.0.1:8850 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-message-menu-layout.mjs
 */
const base = process.env.BASE ?? "http://127.0.0.1:8788";
const browser = await chromium.launch({ headless: true });
const errors = [];
const failures = [];

function check(name, fn) {
  try {
    fn();
    console.log(`✔ ${name}`);
  } catch (error) {
    failures.push(`${name} → ${error.message}`);
    console.log(`✘ ${name} → ${error.message}`);
  }
}

function watch(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/WebSocket|Failed to load resource|net::ERR/i.test(message.text())) return;
    errors.push(`${label} console: ${message.text()}`);
  });
}

async function openChat(size, label, options = {}) {
  const context = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: 1,
    hasTouch: Boolean(options.mobile),
    isMobile: Boolean(options.mobile),
  });
  const page = await context.newPage();
  watch(page, label);
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForSelector(".demo-account", { timeout: 20000 });
  await page.locator(".demo-account").nth(0).click();
  await page.waitForSelector(".app-shell");
  await page.locator(".conversation").filter({ hasText: "苏晚" }).first().click();
  await page.waitForTimeout(500);
  return page;
}

async function openMenu(page, options = {}) {
  const rows = page.locator(".message-row");
  const count = await rows.count();
  assert.ok(count > 0, "会话里没有消息，无法打开消息菜单");
  const row = rows.nth(count - 1);
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  assert.ok(box, "消息行不可见");
  if (options.mobile) {
    const point = {
      pointerType: "touch",
      pointerId: 1,
      isPrimary: true,
      clientX: box.x + box.width - 12,
      clientY: box.y + box.height - 6,
    };
    await row.dispatchEvent("pointerdown", { ...point, bubbles: true });
    await page.waitForTimeout(700);
    await row.dispatchEvent("pointerup", { ...point, bubbles: true });
  } else {
    // 故意点在消息行靠右 / 靠下的位置，顺带验证菜单会被夹回视口内。
    await page.mouse.click(box.x + box.width - 6, box.y + box.height - 3, {
      button: "right",
    });
  }
  const menu = page.locator('[data-testid="message-menu"]');
  await menu.waitFor({ timeout: 4000 });
  await page.waitForTimeout(220);
  return page.evaluate(() => {
    const menuEl = document.querySelector('[data-testid="message-menu"]');
    const emojiEl = menuEl.querySelector(".message-menu-emoji");
    const buttons = [...menuEl.querySelectorAll(".message-menu-emoji-btn")];
    const rect = menuEl.getBoundingClientRect();
    const last = buttons.at(-1).getBoundingClientRect();
    return {
      viewport: { w: innerWidth, h: innerHeight },
      ctlScale: Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--ctl-scale"),
      ) || 1,
      box: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
      emoji: {
        clientWidth: emojiEl.clientWidth,
        scrollWidth: emojiEl.scrollWidth,
        right: emojiEl.getBoundingClientRect().right,
      },
      lastEmojiRight: last.right,
      menuRight: rect.right,
    };
  });
}

const cases = [
  { label: "桌面 1024", size: { w: 1024, h: 768 } },
  { label: "桌面 1440", size: { w: 1440, h: 960 } },
  { label: "大屏 2240", size: { w: 2240, h: 1300 } },
  { label: "窄桌面 920（贴右边）", size: { w: 920, h: 600 } },
  { label: "手机 390", size: { w: 390, h: 844 }, mobile: true },
];

for (const item of cases) {
  const page = await openChat(item.size, item.label, item);
  const info = await openMenu(page, item);
  // 菜单宽度 = 224 * --ctl-scale；手机（≤520px）按 apple.css 的 216。
  const expectedWidth = item.mobile ? 216 : 224 * info.ctlScale;
  check(`${item.label}｜卡片宽度 ${expectedWidth.toFixed(1)}px（实际 ${info.box.width.toFixed(1)}px）`, () => {
    assert.ok(
      Math.abs(info.box.width - expectedWidth) < 1.5,
      `宽度应为 ${expectedWidth.toFixed(1)}px，实际 ${info.box.width.toFixed(1)}px`,
    );
  });
  check(`${item.label}｜一排 5 个回应按钮装得下（不溢出卡片）`, () => {
    assert.ok(
      info.emoji.scrollWidth <= info.emoji.clientWidth + 1,
      `回应行 ${info.emoji.scrollWidth}px > 卡片内容区 ${info.emoji.clientWidth}px`,
    );
    assert.ok(
      info.lastEmojiRight <= info.menuRight + 0.5,
      `第 5 个回应按钮右边 ${info.lastEmojiRight.toFixed(1)} 跑到卡片右边 ${info.menuRight.toFixed(1)} 外面`,
    );
  });
  check(`${item.label}｜整张菜单留在视口内`, () => {
    assert.ok(info.box.left >= 0 && info.box.top >= 0, "菜单左/上被裁掉");
    assert.ok(
      info.box.right <= info.viewport.w + 0.5,
      `菜单右边 ${info.box.right.toFixed(1)} > 视口宽 ${info.viewport.w}`,
    );
    assert.ok(
      info.box.bottom <= info.viewport.h + 0.5,
      `菜单下边 ${info.box.bottom.toFixed(1)} > 视口高 ${info.viewport.h}`,
    );
  });
  if (!item.mobile) await page.keyboard.press("Escape");
  await page.context().close();
}

assert.equal(errors.length, 0, `页面报错：\n${errors.join("\n")}`);
assert.equal(
  failures.length,
  0,
  `消息菜单布局回归失败：\n${failures.map((line) => `  - ${line}`).join("\n")}`,
);
console.log("OK 消息菜单布局：5 个视口下回应行都不溢出、菜单都在视口内");
await browser.close();
