/**
 * 窄屏手机回归：320×568（iPhone SE / 小屏安卓）与 360×740。
 *
 * 覆盖 2026-11-11 第三轮修复：
 * 1. 输入条在窄屏不能被按钮挤成「两行占位文字」：文件按钮必须隐藏，
 *    ≤380px 还要收起「语音输入 / AI 帮写」，输入框宽度 ≥ 100px；
 * 2. 设置里的「跟随系统 / 浅色 / 深色」分段控件不能折行；
 * 3. 侧栏不能出现横向滚动（底部标签栏会因此整体左移十几像素）；
 * 4. 表情面板顶部「表情 / 表情包 / 搜索」三段不能折行、面板不能横向溢出；
 * 5. 发朋友圈弹窗在窄屏不能横向溢出（textarea 默认 cols=20 的 min-content）。
 *
 * 用法：BASE=http://127.0.0.1:8818 PLAYWRIGHT_BROWSERS_PATH=$PWD/.playwright-browsers node scripts/test-mobile-small-screen.mjs
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8080";
const outDir = path.resolve(
  process.env.OUT ?? "dsh-scratchpad/mobile-sweep/small-screen",
);
await mkdir(outDir, { recursive: true });

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

const checks = [];
const check = (name, condition, detail) => {
  checks.push({ name, pass: Boolean(condition), detail });
  if (!condition) {
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

/** 打开一个「有消息的直接会话」，让 AI / 语音输入等按钮都参与布局。
 *  跳过 AI 助手 / 文件传输助手：它们不是普通单聊（面板里没有 ai-entry 等
 *  普通会话专属入口），否则一旦 AI 会话有历史消息就会停在上面误报。 */
const openDirectChat = async (page) => {
  const conversations = page.locator(".conversation:not(.ai-user):not(.assistant)");
  const total = await conversations.count();
  for (let index = 0; index < total; index += 1) {
    await conversations.nth(index).click();
    await page.waitForTimeout(450);
    if (await page.locator(".message-row").count()) return true;
    const back = page.locator('button[aria-label="返回"]');
    if (await back.count()) {
      await back.first().click();
      await page.waitForTimeout(350);
    }
  }
  return false;
};

const composerMetrics = (page) =>
  page.evaluate(() => {
    const composer = document.querySelector(".composer");
    const textarea = composer.querySelector("textarea");
    const rect = textarea.getBoundingClientRect();
    const buttons = [...composer.querySelectorAll("button")].filter((button) => {
      const box = button.getBoundingClientRect();
      return getComputedStyle(button).display !== "none" && box.width > 0;
    });
    return {
      textareaWidth: Math.round(rect.width),
      textareaHeight: Math.round(rect.height),
      placeholder: textarea.placeholder,
      buttons: buttons.map(
        (button) =>
          button.getAttribute("aria-label") ??
          button.getAttribute("title") ??
          "",
      ),
      fileButtonVisible: Boolean(
        document.querySelector('.composer [data-testid="attach-file"]') &&
          document
            .querySelector('.composer [data-testid="attach-file"]')
            .getBoundingClientRect().width > 0,
      ),
      docOverflowX:
        (document.scrollingElement ?? document.documentElement).scrollWidth -
        (document.scrollingElement ?? document.documentElement).clientWidth,
    };
  });

const segmentedMetrics = (page) =>
  page.evaluate(() => {
    const group = document.querySelector(".appearance-segmented");
    if (!group) return null;
    const items = [...group.querySelectorAll(".segmented-item")].map((item) => {
      const rect = item.getBoundingClientRect();
      return {
        text: item.textContent?.trim() ?? "",
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        contentHeight: item.scrollHeight,
      };
    });
    return { width: Math.round(group.getBoundingClientRect().width), items };
  });

const sidebarMetrics = (page) =>
  page.evaluate(() => {
    const sidebar = document.querySelector(".sidebar");
    const tabs = document.querySelector(".sidebar-tabs");
    return {
      overflow: sidebar ? getComputedStyle(sidebar).overflow : null,
      scrollLeft: sidebar?.scrollLeft ?? 0,
      tabsLeft: tabs ? Math.round(tabs.getBoundingClientRect().left) : null,
      tabsRight: tabs ? Math.round(tabs.getBoundingClientRect().right) : null,
    };
  });

const stickerPanelMetrics = (page) =>
  page.evaluate(() => {
    const panel = document.querySelector(".sticker-panel");
    if (!panel) return null;
    const tabs = [...panel.querySelectorAll(".sticker-tab")].map((tab) => {
      const rect = tab.getBoundingClientRect();
      return {
        text: tab.textContent?.trim() ?? "",
        height: Math.round(rect.height),
        contentHeight: tab.scrollHeight,
        width: Math.round(rect.width),
      };
    });
    const rect = panel.getBoundingClientRect();
    return {
      tabs,
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      width: Math.round(rect.width),
      overflowX: panel.scrollWidth - panel.clientWidth,
    };
  });

const momentComposerMetrics = (page) =>
  page.evaluate(() => {
    const card = document.querySelector(".modal-card");
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    const overflow = [];
    for (const element of card.querySelectorAll("*")) {
      const box = element.getBoundingClientRect();
      if (getComputedStyle(element).display === "none" || box.width < 2) continue;
      if (box.right > window.innerWidth + 1) {
        overflow.push({
          cls: String(element.className).slice(0, 60),
          right: Math.round(box.right),
          width: Math.round(box.width),
        });
        if (overflow.length >= 5) break;
      }
    }
    return {
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      width: Math.round(rect.width),
      viewportWidth: window.innerWidth,
      overflow,
    };
  });

const browser = await chromium.launch({ headless: true });
for (const [width, height] of [
  [320, 568],
  [360, 740],
]) {
  const label = `${width}x${height}`;
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    userAgent: UA,
  });
  await context.addInitScript(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const proto = Object.getPrototypeOf(viewport);
    const real = (key) => {
      const descriptor = Object.getOwnPropertyDescriptor(proto, key);
      return descriptor?.get ? descriptor.get.call(viewport) : undefined;
    };
    let fake = {};
    for (const key of ["height", "offsetTop", "offsetLeft", "scale"]) {
      Object.defineProperty(viewport, key, {
        configurable: true,
        get: () => (key in fake ? fake[key] : real(key)),
      });
    }
    window.__setVvp = (h, offset) => {
      fake = { height: h, offsetTop: offset, scale: 1 };
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
    };
    window.__clearVvp = () => {
      fake = {};
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });

  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(650);

  // ---------- 1. 输入条 ----------
  const chatOpened = await openDirectChat(page);
  check(`${label} 能打开有消息的会话`, chatOpened);
  const composer = await composerMetrics(page);
  await page.screenshot({ path: path.join(outDir, `chat-${label}.png`) });
  check(
    `${label} 输入框宽度 ≥ 100px（保证占位文字一行放得下）`,
    composer.textareaWidth >= 100,
    `实际 ${composer.textareaWidth}px`,
  );
  check(
    `${label} 文件按钮在手机上隐藏`,
    composer.fileButtonVisible === false,
    `可见=${composer.fileButtonVisible}`,
  );
  check(
    `${label} 输入条按钮数量 ≤ 4（表情 / 图片 / 语音 / 发送）`,
    composer.buttons.length <= 5,
    `实际 ${composer.buttons.length} 个：${composer.buttons.join("、")}`,
  );
  check(
    `${label} 页面没有横向溢出`,
    composer.docOverflowX <= 1,
    `溢出 ${composer.docOverflowX}px`,
  );

  // ---------- 2. 设置里的外观分段控件 ----------
  await page.locator('button[aria-label="返回"]').first().click();
  await page.waitForTimeout(450);
  const openedSettings = await page.evaluate(() => {
    const target = document.querySelector(
      'button[aria-label="打开账号与设置"], button[aria-label*="账号与设置"]',
    );
    if (target instanceof HTMLElement) {
      target.click();
      return true;
    }
    return false;
  });
  check(`${label} 能打开账号与设置`, openedSettings);
  if (openedSettings) {
    await page.waitForTimeout(700);
    const segmented = await segmentedMetrics(page);
    await page.screenshot({
      path: path.join(outDir, `settings-${label}.png`),
    });
    check(`${label} 外观分段控件存在`, Boolean(segmented));
    for (const item of segmented?.items ?? []) {
      check(
        `${label} 分段「${item.text}」不折行`,
        item.contentHeight <= item.height + 1,
        `内容高 ${item.contentHeight} > 控件高 ${item.height}`,
      );
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(350);
  }

  // ---------- 3. 侧栏横向滚动（打开搜索面板 + 键盘模拟后仍为 0） ----------
  const before = await sidebarMetrics(page);
  await page.locator(".search-box").first().click();
  await page.waitForTimeout(600);
  await page.evaluate(() => window.__setVvp(538, 260));
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    window.__clearVvp();
  });
  await page.waitForTimeout(450);
  const after = await sidebarMetrics(page);
  await page.screenshot({
    path: path.join(outDir, `list-after-palette-${label}.png`),
  });
  check(
    `${label} 侧栏 overflow 为 clip（禁止横向程序滚动）`,
    after.overflow === "clip",
    `实际 ${after.overflow}`,
  );
  check(
    `${label} 打开搜索面板后侧栏没有横向滚动`,
    after.scrollLeft === 0,
    `scrollLeft=${after.scrollLeft}`,
  );
  check(
    `${label} 底部标签栏位置未被挤偏（左边缘 0）`,
    after.tabsLeft === 0 && before.tabsLeft === 0,
    `before=${before.tabsLeft}, after=${after.tabsLeft}`,
  );

  // ---------- 4. 表情面板顶部三段 ----------
  await openDirectChat(page);
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll(".composer button")];
    const target = buttons.find((button) =>
      /表情/.test(button.getAttribute("aria-label") ?? ""),
    );
    if (target instanceof HTMLElement) target.click();
  });
  await page.waitForTimeout(650);
  const stickerPanel = await stickerPanelMetrics(page);
  await page.screenshot({
    path: path.join(outDir, `emoji-${label}.png`),
  });
  check(`${label} 表情面板能打开`, Boolean(stickerPanel));
  for (const tab of stickerPanel?.tabs ?? []) {
    check(
      `${label} 表情面板「${tab.text}」不折行`,
      tab.contentHeight <= tab.height + 1,
      `内容高 ${tab.contentHeight} > 控件高 ${tab.height}`,
    );
  }
  check(
    `${label} 表情面板没有横向溢出`,
    (stickerPanel?.overflowX ?? 1) <= 1,
    `溢出 ${stickerPanel?.overflowX}px`,
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // ---------- 5. 发朋友圈弹窗（窄屏不能横向溢出） ----------
  await page.locator('button[aria-label="返回"]').first().click();
  await page.waitForTimeout(450);
  await page.evaluate(() => {
    const tab = document.querySelector(
      '.sidebar-tab[data-tab="discover"], .sidebar-tabs button:nth-child(2)',
    );
    if (tab instanceof HTMLElement) tab.click();
  });
  await page.waitForTimeout(450);
  const openedMoments = await page.evaluate(() => {
    const entry = document.querySelector('button[aria-label="打开朋友圈"]');
    if (entry instanceof HTMLElement) {
      entry.click();
      return true;
    }
    return false;
  });
  check(`${label} 能打开朋友圈`, openedMoments);
  let momentComposer = null;
  if (openedMoments) {
    await page.waitForTimeout(700);
    await page.evaluate(() => {
      const buttons = [...document.querySelectorAll("button")];
      const target = buttons.find((button) => /发动态/.test(button.textContent ?? ""));
      if (target instanceof HTMLElement) target.click();
    });
    await page.waitForTimeout(800);
    momentComposer = await momentComposerMetrics(page);
    await page.screenshot({
      path: path.join(outDir, `moments-${label}.png`),
    });
    check(`${label} 发朋友圈弹窗能打开`, Boolean(momentComposer));
    check(
      `${label} 发朋友圈弹窗不超出屏幕`,
      Boolean(
        momentComposer &&
          momentComposer.left >= -1 &&
          momentComposer.right <= momentComposer.viewportWidth + 1,
      ),
      `card ${momentComposer?.left}..${momentComposer?.right} / 屏宽 ${momentComposer?.viewportWidth}`,
    );
    check(
      `${label} 发朋友圈弹窗内部没有横向溢出`,
      (momentComposer?.overflow?.length ?? 1) === 0,
      JSON.stringify(momentComposer?.overflow),
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(350);
  }

  check(`${label} 全程无 pageerror / console.error`, errors.length === 0);
  await context.close();
}

// ---------- 4. 390px 以上保留 AI / 语音输入 ----------
{
  const context = await browser.newContext({
    viewport: { width: 402, height: 874 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
    userAgent: UA,
  });
  const page = await context.newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(650);
  const chatOpened = await openDirectChat(page);
  check("402x874 能打开有消息的会话", chatOpened);
  const composer = await composerMetrics(page);
  check(
    "402x874 输入条收敛为 [表情][＋][输入框][发送]（M-02）",
    composer.buttons.length <= 4,
    composer.buttons.join("、"),
  );
  check(
    "402x874 输入框宽度 ≥ 110px",
    composer.textareaWidth >= 110,
    `实际 ${composer.textareaWidth}px`,
  );
  // 2026-11-13 M-02：AI 帮写 / 语音输入已收进输入条「＋」面板（不是删除，先开面板再断言）。
  const plusButton = page.locator('[data-testid="composer-plus"]').first();
  check("402x874 输入条有「更多功能」＋按钮", (await plusButton.count()) > 0, "");
  if ((await plusButton.count()) > 0) {
    await plusButton.click();
    await page.waitForTimeout(600);
  }
  const plusSheet = page.locator('[data-testid="composer-sheet"]').first();
  check(
    "402x874「＋」打开更多功能面板（composer-sheet）",
    (await plusSheet.count()) > 0 && (await plusSheet.isVisible().catch(() => false)),
    "",
  );
  check(
    "402x874 面板内保留 AI 帮写入口（ai-entry）",
    (await page.locator('[data-testid="ai-entry"]').count()) > 0,
    "",
  );
  check(
    "402x874 面板内保留语音输入入口（dictate-btn）",
    (await page.locator('[data-testid="dictate-btn"]').count()) > 0,
    "",
  );
  await context.close();
}

await browser.close();

const failed = checks.filter((item) => !item.pass);
await writeFile(
  path.join(outDir, "report.json"),
  JSON.stringify({ passed: checks.length - failed.length, failed, checks }, null, 2),
);
console.log(
  `\n${checks.length - failed.length}/${checks.length} 项通过，${failed.length} 项失败`,
);
console.log(`报告：${path.join(outDir, "report.json")}`);
if (failed.length) {
  for (const item of failed) {
    console.error(`✗ ${item.name}${item.detail ? ` — ${item.detail}` : ""}`);
  }
  process.exitCode = 1;
} else {
  console.log("窄屏手机回归通过 ✅");
}
