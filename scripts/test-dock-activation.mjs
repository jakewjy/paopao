/**
 * 桌面侧栏底部快捷栏（dock）「整行点不进去」回归。
 *
 * 用户反馈（2026-11-12 晚，Safari Web App）：截图里朋友圈 / 附近的人 / 小程序 /
 * 心情 / 好友心情 / 我 整行入口都点不进去。同一台机器当晚还报过「提醒中心 × 点不动」，
 * 那次的根因是 WebKit 偶尔只派发 pointerdown、不补发 click。dock 入口原先只挂 onClick，
 * 一旦 click 被浏览器丢掉，一整行就是「按下有反馈、抬手没反应」。
 * 兜底层 app/src/dockActivation.ts 会在 click 没来时补一次；本脚本守住它。
 *
 * 覆盖：
 *   A. 正常点击：每个入口都进得去（一次点击只开一层，不重复触发）
 *   B. 模拟丢 click（只派发 pointerdown + pointerup，不派发 click）：兜底后仍进得去
 *   C. 右键 / Ctrl+单击 / 按下后拖走：不触发
 *   D. 键盘 Enter：照常触发（原生 click 路径）
 *   E. 手机单栏 390×844：不渲染这条快捷栏（兜底层不能影响手机标签栏）
 *
 * 用法（先起一个已构建的服务）：
 *   BASE_URL=http://127.0.0.1:8801 \
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *   node scripts/test-dock-activation.mjs
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:8801";
const shotDir = process.env.SHOT_DIR ?? "shots/dock-activation";
await mkdir(shotDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const failures = [];
let checks = 0;

function check(condition, message) {
  checks += 1;
  if (!condition) failures.push(message);
}

async function openApp({ width = 1470, height = 918 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    locale: "zh-CN",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const demo = page.locator(".demo-account").first();
  if (await demo.count()) await demo.click();
  await page.waitForSelector(".app-shell", { timeout: 30_000 });
  await page.waitForTimeout(1200);
  return { context, page, errors };
}

/** 快捷栏里当前可见的入口：label → 中心点坐标。 */
async function dockEntries(page) {
  return page.evaluate(() => {
    const foot = document.querySelector(".sidebar-foot.sidebar-dock");
    if (!foot) return [];
    return [...foot.querySelectorAll("button")]
      .map((button) => {
        const rect = button.getBoundingClientRect();
        return {
          label: (button.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 8),
          aria: button.getAttribute("aria-label") ?? "",
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          width: rect.width,
          height: rect.height,
        };
      })
      .filter((item) => item.width > 2 && item.height > 2);
  });
}

/** 各入口点开后的「到了哪儿」判定，全部用稳定 DOM 标记，不看文案。 */
const TARGETS = [
  {
    name: "朋友圈",
    match: (item) => item.label.startsWith("朋友圈"),
    state: () => ({
      view: Boolean(document.querySelector(".moments-view")),
      modals: [...document.querySelectorAll(".modal-overlay")].length,
    }),
    ok: (state) => state.view && state.modals === 0,
  },
  {
    name: "附近的人",
    match: (item) => item.label.startsWith("附近"),
    state: () => ({
      view: Boolean(document.querySelector(".nearby-view")),
      modals: [...document.querySelectorAll(".modal-overlay")].length,
    }),
    ok: (state) => state.view && state.modals === 0,
  },
  {
    name: "小程序",
    match: (item) => item.label.startsWith("小程序"),
    state: () => ({
      view: Boolean(document.querySelector(".miniapps-view")),
      modals: [...document.querySelectorAll(".modal-overlay")].length,
    }),
    ok: (state) => state.view && state.modals === 0,
  },
  {
    name: "心情",
    match: (item) => item.label.startsWith("心情") || item.aria.includes("心情"),
    state: () => ({
      title: document.querySelector(".modal-card .modal-head h2")?.textContent?.trim() ?? "",
      modals: [...document.querySelectorAll(".modal-overlay")].length,
    }),
    ok: (state) => state.modals === 1 && state.title.includes("心情"),
  },
  {
    name: "好友心情",
    match: (item) => item.label.startsWith("好友心情") || item.aria.includes("好友心情"),
    state: () => ({
      title: document.querySelector(".modal-card .modal-head h2")?.textContent?.trim() ?? "",
      modals: [...document.querySelectorAll(".modal-overlay")].length,
    }),
    ok: (state) => state.modals === 1 && state.title.includes("好友心情"),
  },
  {
    name: "我",
    match: (item) => item.label.endsWith("我") || item.aria.includes("账号与设置"),
    state: () => ({
      title: document.querySelector(".modal-card .modal-head h2")?.textContent?.trim() ?? "",
      modals: [...document.querySelectorAll(".modal-overlay")].length,
    }),
    ok: (state) => state.modals === 1 && state.title.includes("账号与设置"),
  },
];

/** 模拟「浏览器把这次 click 丢了」：只派发 pointerdown + pointerup。 */
async function dispatchDroppedClick(page, x, y) {
  await page.evaluate(
    ({ x, y }) => {
      const target =
        document.elementFromPoint(x, y) ??
        document.querySelector(".sidebar-foot.sidebar-dock button");
      if (!target) return;
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 7,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        clientX: x,
        clientY: y,
      };
      target.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1 }));
      target.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
    },
    { x, y },
  );
}

/** 真实鼠标点击；返回是否触发了目标。 */
async function realClickAndWait(page, x, y, target) {
  await page.mouse.click(x, y);
  await page.waitForTimeout(420);
  return page.evaluate(target.state) ;
}

/** 重新打开 App（每个用例都从干净状态开始，避免上一个弹窗挡住下一个）。 */
async function freshPage(context) {
  await context.close();
  return openApp();
}

/* ---------------- A. 正常点击：每个入口一次点击就进得去 ---------------- */
{
  let { context, page, errors } = await openApp();
  const entries = await dockEntries(page);
  check(entries.length >= 6, `桌面快捷栏应至少有 6 个可见入口，实际 ${entries.length}`);
  await page.screenshot({ path: `${shotDir}/dock.png` });

  for (const target of TARGETS) {
    const item = entries.find((entry) => target.match(entry));
    check(Boolean(item), `快捷栏缺少入口「${target.name}」`);
    if (!item) continue;
    const state = await realClickAndWait(page, item.x, item.y, target);
    check(target.ok(state), `正常点击「${target.name}」应进入对应页面/弹窗，实际 ${JSON.stringify(state)}`);
    ({ context, page, errors } = await freshPage(context));
    if (errors.length) check(false, `正常点击阶段出现错误：${errors.slice(0, 2).join(" / ")}`);
  }
  await context.close();
}

/* ---------------- B. 丢 click：兜底层补一次仍然进得去 ---------------- */
{
  let { context, page } = await openApp();
  for (const target of TARGETS) {
    const entries = await dockEntries(page);
    const item = entries.find((entry) => target.match(entry));
    if (!item) continue;
    await dispatchDroppedClick(page, item.x, item.y);
    await page.waitForTimeout(420);
    const state = await page.evaluate(target.state);
    check(
      target.ok(state),
      `click 被浏览器丢掉时「${target.name}」应仍能进入（兜底层），实际 ${JSON.stringify(state)}`,
    );
    ({ context, page } = await freshPage(context));
  }
  await context.close();
}

/* ---------------- C. 右键 / Ctrl+单击 / 拖走 不应触发 ---------------- */
{
  const { context, page } = await openApp();
  const moments = (await dockEntries(page)).find((entry) =>
    entry.label.startsWith("朋友圈"),
  );
  assert(moments, "找不到朋友圈入口");

  await page.mouse.click(moments.x, moments.y, { button: "right" });
  await page.waitForTimeout(320);
  check(
    !(await page.evaluate(() => Boolean(document.querySelector(".moments-view")))),
    "右键点快捷栏不应打开朋友圈",
  );

  // Ctrl+单击（macOS 右键语义）。用合成事件，避免 Playwright 的修饰键组合差异。
  await page.evaluate(
    ({ x, y }) => {
      const target = document.elementFromPoint(x, y);
      if (!target) return;
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 9,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        ctrlKey: true,
        clientX: x,
        clientY: y,
      };
      target.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1 }));
      target.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
    },
    { x: moments.x, y: moments.y },
  );
  await page.waitForTimeout(320);
  check(
    !(await page.evaluate(() => Boolean(document.querySelector(".moments-view")))),
    "Ctrl+单击快捷栏不应打开朋友圈（macOS 右键语义）",
  );

  // 按下后拖到外面再松手 = 取消。
  await page.mouse.move(moments.x, moments.y);
  await page.mouse.down();
  await page.mouse.move(moments.x + 260, moments.y - 180, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(320);
  check(
    !(await page.evaluate(() => Boolean(document.querySelector(".moments-view")))),
    "按下后拖走再松手不应打开朋友圈",
  );
  await context.close();
}

/* ---------------- D. 键盘 Enter 照常触发 ---------------- */
{
  const { context, page } = await openApp();
  const moments = (await dockEntries(page)).find((entry) =>
    entry.label.startsWith("朋友圈"),
  );
  const focusInfo = await page.evaluate(() => {
    const foot = document.querySelector(".sidebar-foot.sidebar-dock");
    const button = foot?.querySelector("button");
    if (!button) return false;
    button.focus();
    return document.activeElement === button;
  });
  check(focusInfo, "快捷栏入口应可聚焦");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(420);
  check(
    await page.evaluate(() => Boolean(document.querySelector(".moments-view"))),
    "键盘 Enter 应能打开朋友圈",
  );
  check(Boolean(moments), "快捷栏缺少朋友圈入口");
  await context.close();
}

/* ---------------- F. 收起窄条：同一套兜底 ---------------- */
{
  const { context, page } = await openApp();
  const collapsed = await page.evaluate(() => {
    const toggle = document.querySelector(".sidebar-toggle-btn");
    if (!toggle) return false;
    toggle.click();
    return true;
  });
  check(collapsed, "应能收起侧栏（找到折叠按钮）");
  await page.waitForTimeout(500);
  const railPoint = await page.evaluate(() => {
    const rail = document.querySelector(".sidebar-rail");
    if (!rail) return null;
    const button = [...rail.querySelectorAll("button")].find((item) =>
      (item.getAttribute("aria-label") ?? "").includes("朋友圈"),
    );
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return {
      visible: rect.width > 0 && rect.height > 0,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  });
  check(Boolean(railPoint?.visible), "收起窄条应可见");
  if (railPoint?.visible) {
    await dispatchDroppedClick(page, railPoint.x, railPoint.y);
    await page.waitForTimeout(420);
    check(
      await page.evaluate(() => Boolean(document.querySelector(".moments-view"))),
      "收起窄条：click 被丢掉时「朋友圈」入口也应能打开",
    );
  }
  await context.close();
}

/* ---------------- E. 手机单栏：不渲染快捷栏 ---------------- */
{
  const { context, page } = await openApp({ width: 390, height: 844 });
  const mobile = await page.evaluate(() => ({
    dock: document.querySelector(".sidebar-foot.sidebar-dock")?.getBoundingClientRect().width ?? 0,
    tabs: Boolean(document.querySelector(".sidebar-tabs")),
  }));
  check(mobile.dock === 0, `手机单栏不应渲染桌面快捷栏（宽度 ${mobile.dock}）`);
  check(mobile.tabs, "手机单栏应有「消息/发现/我」标签栏");
  await page.screenshot({ path: `${shotDir}/mobile.png` });
  await context.close();
}

await browser.close();
console.log(
  JSON.stringify(
    { checks, failures: failures.slice(0, 20), note: `${failures.length} 项失败 / ${checks} 项断言` },
    null,
    1,
  ),
);
process.exit(failures.length > 0 ? 1 : 0);
