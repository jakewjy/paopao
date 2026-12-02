/**
 * 手机键盘「先跑到上面再弹回来」专项回归。
 *
 * 现象（iPhone 真机）：点开聊天输入框时，输入条先窜到屏幕上方，再弹回键盘上沿。
 * 根因：iOS 的键盘动画分两步——先把可视视口在布局视口里整体下移（offsetTop > 0），
 * 可视高度随后才缩到最终值。旧实现要等 keyboardInset ≥ 阈值（data-keyboard=open）
 * 才做补偿，前几帧里 fixed 的聊天页已经被可视视口平移顶上去；等高度缩到位、
 * 补偿生效，输入条才「弹回」键盘上沿。
 *
 * 本脚本按真机的两阶段顺序覆写 visualViewport（先平移、后缩高度），断言：
 *   - 平移一出现（哪怕键盘高度还没缩到位）外壳就跟着平移、高度同步收；
 *   - 整个过程输入条始终贴着「可视视口底」，不会先跑到屏幕上方；
 *   - 键盘收起 / iOS 26 offsetTop 残留 / 捏合缩放 / 瞬时脏数据都不会误触发平移；
 *   - 外壳 / body 被 `overflow: clip` 锁住，Safari 聚焦输入框时滚不动外壳。
 *
 * 用法：BASE=http://127.0.0.1:8821 PLAYWRIGHT_BROWSERS_PATH=$PWD/.playwright-browsers \
 *       node scripts/test-mobile-keyboard-focus.mjs
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8080";
const outDir = path.resolve(
  process.env.OUT ?? "dsh-scratchpad/mobile-keyboard-focus",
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
const near = (actual, expected, tolerance = 3) =>
  Math.abs(actual - expected) <= tolerance;
/** 输入条「贴着可视视口底」：底部留白（键盘态 6px / 普通态 12px）以内都算。 */
const composerGluedTo = (composer, viewportHeight) =>
  Boolean(
    composer &&
      composer.visualBottom <= viewportHeight + 1 &&
      composer.visualBottom >= viewportHeight - 18 &&
      composer.visualTop > 0,
  );

/** 布局视口 874，键盘最终把可视视口缩到 538 并下移 260（iPhone 16 Pro 量级）。 */
const LAYOUT_HEIGHT = 874;
const FINAL_HEIGHT = 538;
const FINAL_OFFSET = 260;

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 402, height: LAYOUT_HEIGHT },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 3,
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
  window.__setVvp = (height, offsetTop, scale = 1) => {
    fake = { height, offsetTop, scale };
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

/** 读外壳 / 输入条 / 头部相对「可视视口」的几何。 */
const geometry = (page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const offsetTop = viewport.offsetTop;
    const height = viewport.height;
    const shell = document.querySelector(".app-shell");
    const chat = document.querySelector(".chat");
    const header = document.querySelector(".chat-head");
    const composer = document.querySelector(".composer");
    const rect = (element) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return {
        layoutTop: Math.round(box.top),
        layoutBottom: Math.round(box.bottom),
        height: Math.round(box.height),
        // 屏幕（可视视口）坐标：布局坐标减去可视视口的平移量
        visualTop: Math.round(box.top - offsetTop),
        visualBottom: Math.round(box.bottom - offsetTop),
      };
    };
    return {
      visualViewport: {
        height: Math.round(height),
        offsetTop: Math.round(offsetTop),
      },
      dataset: {
        keyboard: root.dataset.keyboard,
        shift: root.dataset.viewportShift,
      },
      appHeight: getComputedStyle(root).getPropertyValue("--app-height").trim(),
      shellTransform: shell ? getComputedStyle(shell).transform : null,
      shellOverflow: shell ? getComputedStyle(shell).overflow : null,
      bodyOverflow: getComputedStyle(document.body).overflow,
      chatHeight: chat ? Math.round(chat.getBoundingClientRect().height) : null,
      header: rect(header),
      composer: rect(composer),
      docOverflowX:
        (document.scrollingElement ?? root).scrollWidth -
        (document.scrollingElement ?? root).clientWidth,
    };
  });

const setVvp = async (page, height, offsetTop, scale = 1) => {
  await page.evaluate(
    ([h, o, s]) => window.__setVvp(h, o, s),
    [height, offsetTop, scale],
  );
  await page.waitForTimeout(120);
};

await page.goto(base, { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(650);

// 打开一个有消息的会话（聊天页才有输入条）
const conversations = page.locator(".conversation");
const total = await conversations.count();
let chatOpened = false;
for (let index = 0; index < total; index += 1) {
  await conversations.nth(index).click();
  await page.waitForTimeout(420);
  if (await page.locator(".message-row").count()) {
    chatOpened = true;
    break;
  }
  const back = page.locator('button[aria-label="返回"]');
  if (await back.count()) {
    await back.first().click();
    await page.waitForTimeout(320);
  }
}
check("能打开有消息的聊天页", chatOpened);

// 聚焦输入框：真机上这一步会触发键盘动画
await page.locator(".composer textarea").focus();
await page.waitForTimeout(120);

// ---------------------------------------------------------------------------
// 1. 键盘动画第一阶段：可视视口先平移，高度只缩了一小部分
//    （旧实现要等高度缩到阈值才补偿，这几帧输入条会被顶到屏幕上方）
// ---------------------------------------------------------------------------
const phases = [
  // iOS 有时先只平移可视视口、高度几乎没变：不给补偿的话整页会被顶上去，
  // 输入条先窜到屏幕上方，等高度缩到位才弹回来。
  { height: LAYOUT_HEIGHT, offsetTop: 300, name: "只平移 300 / 高度还没缩" },
  { height: 800, offsetTop: 300, name: "平移 300 / 高度 800（动画早期）" },
  { height: 700, offsetTop: 420, name: "平移 420 / 高度 700" },
  { height: 620, offsetTop: 480, name: "平移 480 / 高度 620" },
  { height: FINAL_HEIGHT, offsetTop: FINAL_OFFSET, name: "最终态 538 / 260" },
];
for (const phase of phases) {
  await setVvp(page, phase.height, phase.offsetTop);
  const info = await geometry(page);
  check(
    `${phase.name}：data-viewport-shift=true（平移先出现也要补偿）`,
    info.dataset.shift === "true",
    JSON.stringify(info.dataset),
  );
  check(
    `${phase.name}：--app-height=${phase.height}px`,
    info.appHeight === `${phase.height}px`,
    info.appHeight,
  );
  check(
    `${phase.name}：外壳按 offsetTop 平移`,
    new RegExp(`matrix\\(1, 0, 0, 1, 0, ${phase.offsetTop}\\)`).test(
      info.shellTransform ?? "",
    ),
    info.shellTransform,
  );
  check(
    `${phase.name}：输入条始终贴着可视视口底（=${phase.height}）`,
    composerGluedTo(info.composer, phase.height),
    JSON.stringify(info.composer),
  );
  check(
    `${phase.name}：聊天头贴在可视化区域顶部`,
    info.header && near(info.header.visualTop, 0, 3),
    JSON.stringify(info.header),
  );
  check(
    `${phase.name}：聊天页高度 = 可视高度`,
    info.chatHeight === phase.height,
    `chatHeight=${info.chatHeight}`,
  );
}

await page.screenshot({
  path: path.join(outDir, "01-keyboard-animation-phase.png"),
});

// 最终态下再触发一次（iOS 可能补一次修正），位置不能变
await setVvp(page, FINAL_HEIGHT, FINAL_OFFSET);
const settled = await geometry(page);
check(
  "最终态重复上报后输入条位置不变",
  composerGluedTo(settled.composer, FINAL_HEIGHT),
  JSON.stringify(settled.composer),
);
check(
  "最终态 data-keyboard=open",
  settled.dataset.keyboard === "open",
  JSON.stringify(settled.dataset),
);

// ---------------------------------------------------------------------------
// 2. 收起键盘：回到布局视口，不再平移
// ---------------------------------------------------------------------------
await page.evaluate(() => document.activeElement?.blur());
await page.evaluate(() => window.__clearVvp());
await page.waitForTimeout(350);
const closed = await geometry(page);
check(
  "收键盘后 data-viewport-shift=false",
  closed.dataset.shift === "false",
  JSON.stringify(closed.dataset),
);
check(
  "收键盘后外壳无平移",
  closed.shellTransform === "none",
  closed.shellTransform,
);
check(
  "收键盘后输入条回到屏幕底部",
  composerGluedTo(closed.composer, LAYOUT_HEIGHT),
  JSON.stringify(closed.composer),
);

// ---------------------------------------------------------------------------
// 3. iOS 26 收键盘后 offsetTop 残留：不能把界面顶下去
// ---------------------------------------------------------------------------
await setVvp(page, LAYOUT_HEIGHT, 260);
const stale = await geometry(page);
check(
  "offsetTop 残留（键盘已收起）时不触发平移",
  stale.dataset.shift === "false" && stale.shellTransform === "none",
  JSON.stringify({ dataset: stale.dataset, transform: stale.shellTransform }),
);
check(
  "offsetTop 残留时输入条仍在屏幕底部（不因残留数据被挪动）",
  stale.composer && near(stale.composer.layoutBottom, 862, 6),
  JSON.stringify(stale.composer),
);

// ---------------------------------------------------------------------------
// 4. 瞬时脏数据：可视高度报 0 时不能把聊天区压成 0（输入条就不能闪到顶部）
// ---------------------------------------------------------------------------
await page.evaluate(() => window.__clearVvp());
await page.waitForTimeout(250);
await page.locator(".composer textarea").focus();
await setVvp(page, 0, 0);
const bogus = await geometry(page);
check(
  "可视高度报 0 的瞬时脏数据被忽略（--app-height 落回布局高度）",
  bogus.appHeight === `${LAYOUT_HEIGHT}px`,
  bogus.appHeight,
);
check(
  "脏数据帧输入条没有被挤到顶部",
  composerGluedTo(bogus.composer, LAYOUT_HEIGHT),
  JSON.stringify(bogus.composer),
);
await page.evaluate(() => window.__clearVvp());
await page.waitForTimeout(250);

// ---------------------------------------------------------------------------
// 5. 捏合缩放不当作键盘平移
// ---------------------------------------------------------------------------
await page.locator(".composer textarea").focus();
await setVvp(page, 437, 260, 2);
const zoomed = await geometry(page);
check(
  "捏合缩放（scale=2）不触发平移",
  zoomed.dataset.shift === "false" &&
    (zoomed.shellTransform === "none" || zoomed.shellTransform === null),
  JSON.stringify({
    dataset: zoomed.dataset,
    transform: zoomed.shellTransform,
  }),
);
await page.evaluate(() => {
  document.activeElement?.blur?.();
  window.__clearVvp();
});
await page.waitForTimeout(300);

// ---------------------------------------------------------------------------
// 6. 外壳 / body 被 overflow:clip 锁住：Safari 聚焦输入框时滚不动外壳
// ---------------------------------------------------------------------------
const lock = await page.evaluate(() => {
  const shell = document.querySelector(".app-shell");
  const before = {
    shellOverflow: getComputedStyle(shell).overflow,
    bodyOverflow: getComputedStyle(document.body).overflow,
  };
  shell.scrollTop = 500;
  const afterShellScroll = shell.scrollTop;
  return { ...before, afterShellScroll };
});
check(
  "手机外壳 overflow=clip（不再是可被 Safari 滚动的 hidden）",
  lock.shellOverflow === "clip",
  lock.shellOverflow,
);
check(
  "外壳程序化滚动无效（scrollTop 保持 0）",
  lock.afterShellScroll === 0,
  String(lock.afterShellScroll),
);
check(
  "有 app-shell 时 body overflow=clip",
  lock.bodyOverflow === "clip",
  lock.bodyOverflow,
);
check("页面没有横向溢出", (await geometry(page)).docOverflowX <= 1);
check("全程无 pageerror / console.error", errors.length === 0, errors.slice(0, 3).join(" | "));

const failed = checks.filter((item) => !item.pass);
await writeFile(
  path.join(outDir, "report.json"),
  JSON.stringify(
    { passed: checks.length - failed.length, failed, checks },
    null,
    2,
  ),
);
console.log(
  `\n${checks.length - failed.length}/${checks.length} 项通过，${failed.length} 项失败`,
);
console.log(`报告：${path.join(outDir, "report.json")}`);
await browser.close();
if (failed.length) {
  for (const item of failed) {
    console.error(`✗ ${item.name}${item.detail ? ` — ${item.detail}` : ""}`);
  }
  process.exitCode = 1;
} else {
  console.log("键盘聚焦动画回归通过 ✅");
}
