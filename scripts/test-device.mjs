/**
 * 多设备识别与自适应回归测试。
 *
 * 覆盖：桌面 / 笔记本 / 窄窗口 / 平板竖屏 / 平板横屏 / iPhone 竖屏横屏 /
 * Android 小屏 / 手机横屏超宽；检查 <html data-*>、单双栏、横向溢出、
 * 登录页横屏收起品牌区、设置页「本机设备」、拖窗口跨 920 保持会话、
 * 以及模拟软键盘弹出后 app-shell 和输入框是否跟着变矮。
 *
 * 用法：
 *   pnpm dev                       # 另开一个终端
 *   node scripts/test-device.mjs
 *   BASE=http://127.0.0.1:8790 node scripts/test-device.mjs
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8787";

const UA = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1",
  ipad:
    "Mozilla/5.0 (iPad; CPU OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
};

const cases = [
  {
    name: "desktop-1440",
    viewport: { width: 1440, height: 900 },
    expect: { device: "desktop", input: "pointer", twoPane: "true", platform: "macos" },
    label: "Mac · Chrome",
  },
  {
    name: "laptop-1024",
    viewport: { width: 1024, height: 700 },
    expect: { device: "desktop", input: "pointer", twoPane: "true", viewport: "laptop" },
    label: "Mac · Chrome",
  },
  {
    name: "narrow-800",
    viewport: { width: 800, height: 900 },
    expect: { device: "desktop", input: "pointer", twoPane: "false", viewport: "tablet" },
    label: "Mac · Chrome",
  },
  {
    name: "ipad-768",
    viewport: { width: 768, height: 1024 },
    hasTouch: true,
    userAgent: UA.ipad,
    // 2026-11-13 I-01：iPad/平板 ≥700px 起双栏（原 920 断点只认宽度会把竖屏 iPad
    // 当大号手机）。这是本轮交互改动的**预期变更**，测试同步为 true。
    expect: { device: "tablet", input: "touch", twoPane: "true", platform: "ios" },
    label: "iPad · Safari",
  },
  {
    name: "ipad-land-1024",
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
    userAgent: UA.ipad,
    expect: { device: "tablet", input: "touch", twoPane: "true", orientation: "landscape" },
    label: "iPad · Safari",
  },
  {
    name: "iphone-390",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent: UA.iphone,
    deviceScaleFactor: 3,
    expect: { device: "phone", input: "touch", twoPane: "false", viewport: "compact" },
    label: "iPhone · Safari",
  },
  {
    name: "iphone-se-320",
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
    userAgent: UA.iphone,
    deviceScaleFactor: 2,
    expect: { device: "phone", input: "touch", twoPane: "false", viewport: "compact" },
    label: "iPhone · Safari",
  },
  {
    name: "iphone-land-844",
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
    userAgent: UA.iphone,
    deviceScaleFactor: 3,
    expect: {
      device: "phone",
      input: "touch",
      twoPane: "false",
      orientation: "landscape",
      compactHeight: "true",
    },
    label: "iPhone · Safari",
    landscapeLogin: true,
  },
  {
    name: "iphone-promax-land-932",
    viewport: { width: 932, height: 430 },
    hasTouch: true,
    isMobile: true,
    userAgent: UA.iphone,
    deviceScaleFactor: 3,
    expect: { device: "phone", twoPane: "false", compactHeight: "true" },
    label: "iPhone · Safari",
  },
  {
    name: "android-360",
    viewport: { width: 360, height: 740 },
    hasTouch: true,
    isMobile: true,
    userAgent: UA.android,
    deviceScaleFactor: 2.75,
    expect: { device: "phone", input: "touch", twoPane: "false", viewport: "compact" },
    label: "Pixel 7 · Chrome",
  },
];

const browser = await chromium.launch({ headless: true });
const consoleErrors = [];

async function pageFor(item) {
  const context = await browser.newContext({
    viewport: item.viewport,
    hasTouch: Boolean(item.hasTouch),
    isMobile: Boolean(item.isMobile),
    ...(item.userAgent ? { userAgent: item.userAgent } : {}),
    ...(item.deviceScaleFactor ? { deviceScaleFactor: item.deviceScaleFactor } : {}),
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => consoleErrors.push(`${item.name}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${item.name}: ${message.text()}`);
    }
  });
  return { context, page };
}

async function readData(page) {
  return page.evaluate(() => ({ ...document.documentElement.dataset }));
}

const summary = [];

for (const item of cases) {
  console.log(`▶ ${item.name}`);
  const { context, page } = await pageFor(item);
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);

  const login = await page.evaluate(() => ({
    data: { ...document.documentElement.dataset },
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    brand: document.querySelector(".auth-brand")
      ? getComputedStyle(document.querySelector(".auth-brand")).display
      : "missing",
  }));
  for (const [key, value] of Object.entries(item.expect)) {
    assert.equal(login.data[key], value, `${item.name}: data-${key}`);
  }
  assert.equal(login.overflow, 0, `${item.name}: 登录页横向溢出`);
  if (item.expect.orientation === "landscape" && item.expect.device === "phone") {
    assert.equal(login.brand, "none", `${item.name}: 横屏应收起品牌区`);
  }
  await page.screenshot({ path: `shots/device-${item.name}-login.png` });

  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(500);

  const list = await page.evaluate(() => {
    const root = document.documentElement;
    const chat = document.querySelector(".chat");
    const chatStyle = chat ? getComputedStyle(chat) : null;
    return {
      data: { ...root.dataset },
      overflow: root.scrollWidth - window.innerWidth,
      chatDisplay: chatStyle?.display ?? "missing",
      shellHeight: Math.round(
        document.querySelector(".app-shell").getBoundingClientRect().height,
      ),
    };
  });
  assert.equal(list.overflow, 0, `${item.name}: 会话列表横向溢出`);
  if (list.data.twoPane === "true") {
    assert.notEqual(list.chatDisplay, "none", `${item.name}: 双栏时聊天区应可见`);
  } else {
    assert.equal(list.chatDisplay, "none", `${item.name}: 单栏时先显示列表`);
  }
  if (list.data.twoPane === "false") {
    assert.equal(
      list.shellHeight,
      item.viewport.height,
      `${item.name}: 单栏 shell 应占满视觉视口`,
    );
  }
  await page.screenshot({ path: `shots/device-${item.name}-list.png` });

  // 选名字最长的会话：聊天头最挤，窄屏最容易把状态 chip 挤到通话按钮上。
  // 文件传输助手是特殊会话（没有通话/更多按钮），不参与这项检查。
  const longestIndex = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".conversation")];
    let index = 0;
    let longest = -1;
    rows.forEach((row, i) => {
      if (row.classList.contains("assistant")) return;
      const text = row.querySelector(".conversation-name")?.textContent ?? "";
      if (text.length > longest) {
        longest = text.length;
        index = i;
      }
    });
    return index;
  });
  await page.locator(".conversation").nth(longestIndex).click();
  await page.waitForTimeout(450);

  const chat = await page.evaluate(() => {
    const root = document.documentElement;
    const chat = document.querySelector(".chat").getBoundingClientRect();
    const composer = document
      .querySelector(".composer-wrap")
      .getBoundingClientRect();
    return {
      data: { ...root.dataset },
      chatOpen: document.querySelector(".app-shell").classList.contains("chat-open"),
      chatWidth: Math.round(chat.width),
      chatHeight: Math.round(chat.height),
      composerBottom: Math.round(composer.bottom),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      overflow: root.scrollWidth - window.innerWidth,
    };
  });
  assert.equal(chat.overflow, 0, `${item.name}: 聊天页横向溢出`);
  const header = await page.evaluate(() => {
    const title = document.querySelector(".chat-title").getBoundingClientRect();
    const actions = document
      .querySelector(".chat-actions")
      .getBoundingClientRect();
    const head = document.querySelector(".chat-head");
    return {
      titleRight: title.right,
      actionsLeft: actions.left,
      internalOverflow: head.scrollWidth - head.clientWidth,
      name: document.querySelector(".chat-name").textContent?.trim() ?? "",
    };
  });
  assert.ok(
    header.titleRight <= header.actionsLeft + 1,
    `${item.name}: 聊天头名字不能盖住按钮（${header.name}）`,
  );
  assert.equal(
    header.internalOverflow,
    0,
    `${item.name}: 聊天头不能有内部横向溢出`,
  );
  if (item.expect.device === "phone") {
    const hintDisplay = await page.evaluate(() => {
      const hint = document.querySelector(".composer-hint");
      return hint ? getComputedStyle(hint).display : "missing";
    });
    assert.equal(
      hintDisplay,
      "none",
      `${item.name}: 手机上不应显示 Enter/Shift 键盘提示`,
    );
  }
  if (chat.data.twoPane === "false") {
    assert.equal(chat.chatOpen, true, `${item.name}: 单栏打开会话后应进入聊天页`);
    assert.equal(chat.chatWidth, chat.viewportWidth, `${item.name}: 聊天页应满宽`);
    assert.ok(
      chat.composerBottom <= chat.viewportHeight + 1,
      `${item.name}: 输入框不能超出屏幕`,
    );
  }
  await page.screenshot({ path: `shots/device-${item.name}-chat.png` });

  // 设置页「本机设备」：识别结果和当前环境一致，且能复制诊断信息
  if (chat.data.twoPane === "false") {
    await page.locator(".chat-head .icon-btn.mobile-only").click();
    await page.waitForTimeout(300);
    // 手机单栏的入口在底部标签栏「我」页，桌面双栏仍在侧栏底部。
    await page.locator('.sidebar-tab[data-tab="me"]').click();
    await page.waitForTimeout(250);
  }
  await page.locator(".me-button").click();
  await page.waitForSelector(".device-settings");
  await page.locator(".device-settings").scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const deviceText = await page.locator(".device-settings").innerText();
  assert.ok(
    deviceText.includes(item.label),
    `${item.name}: 设置页设备名应为 ${item.label}，实际：${deviceText}`,
  );
  assert.ok(
    deviceText.includes(`${item.viewport.width} × ${item.viewport.height}`),
    `${item.name}: 设置页应显示当前视口尺寸`,
  );
  await page.screenshot({ path: `shots/device-${item.name}-settings.png` });
  await page.getByRole("button", { name: "复制本机设备信息" }).click();
  const copied = await page.evaluate(() =>
    navigator.clipboard.readText().catch(() => ""),
  );
  assert.match(copied, /泡泡 · 本机设备信息/, `${item.name}: 复制诊断信息`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  summary.push({ name: item.name, data: chat.data, deviceText });
  await context.close();
}

// 拖窗口跨过 920：正在看的会话不能弹回列表
{
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => consoleErrors.push(`resize: ${error.message}`));
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(400);
  await page.locator(".conversation").first().click();
  await page.waitForTimeout(350);

  const read = () =>
    page.evaluate(() => ({
      twoPane: document.documentElement.dataset.twoPane,
      chatOpen: document
        .querySelector(".app-shell")
        .classList.contains("chat-open"),
      chatDisplay: getComputedStyle(document.querySelector(".chat")).display,
      sidebarDisplay: getComputedStyle(
        document.querySelector(".sidebar"),
      ).display,
      chatWidth: Math.round(
        document.querySelector(".chat").getBoundingClientRect().width,
      ),
    }));

  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForTimeout(350);
  const narrow = await read();
  assert.equal(narrow.twoPane, "false", "缩窄后应变成单栏");
  assert.equal(narrow.chatOpen, true, "缩窄后应继续停在聊天页");
  assert.equal(narrow.chatDisplay, "flex", "缩窄后聊天页应可见");
  assert.equal(narrow.sidebarDisplay, "none", "缩窄后应隐藏会话列表");
  assert.equal(narrow.chatWidth, 800, "缩窄后聊天页应满宽");

  await page.setViewportSize({ width: 1200, height: 900 });
  await page.waitForTimeout(350);
  const wide = await read();
  assert.equal(wide.twoPane, "true", "拉宽后应恢复双栏");
  assert.equal(wide.chatOpen, false, "拉宽后应清掉手机端的覆盖状态");
  assert.equal(wide.sidebarDisplay, "flex", "拉宽后应显示会话列表");
  assert.equal(wide.chatDisplay, "flex", "拉宽后应显示聊天区");
  summary.push({ name: "resize-crossing", narrow, wide });
  await context.close();
}

// 模拟 iOS 软键盘：visualViewport 变矮后，shell 和输入框要跟到键盘上方
{
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
    userAgent: UA.iphone,
  });
  await context.addInitScript(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let fakeHeight = window.innerHeight;
    Object.defineProperty(viewport, "height", {
      configurable: true,
      get: () => fakeHeight,
    });
    window.__setFakeViewport = (height) => {
      fakeHeight = height;
      window.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("resize"));
    };
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => consoleErrors.push(`keyboard: ${error.message}`));
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(400);
  await page.locator(".conversation").first().click();
  await page.waitForTimeout(400);
  await page.locator(".composer textarea").focus();
  await page.evaluate(() => window.__setFakeViewport(524));
  await page.waitForTimeout(400);

  const open = await page.evaluate(() => ({
    keyboard: document.documentElement.dataset.keyboard,
    appHeight: getComputedStyle(document.documentElement)
      .getPropertyValue("--app-height")
      .trim(),
    shellHeight: Math.round(
      document.querySelector(".app-shell").getBoundingClientRect().height,
    ),
    chatHeight: Math.round(
      document.querySelector(".chat").getBoundingClientRect().height,
    ),
    composerBottom: Math.round(
      document.querySelector(".composer-wrap").getBoundingClientRect().bottom,
    ),
    scrollDistance: (() => {
      const list = document.querySelector(".message-scroll");
      return Math.round(
        list.scrollHeight - list.scrollTop - list.clientHeight,
      );
    })(),
  }));
  assert.equal(open.keyboard, "open", "键盘弹出后 data-keyboard 应为 open");
  assert.equal(open.appHeight, "524px", "键盘弹出后应使用真实可视高度");
  assert.equal(open.shellHeight, 524, "键盘弹出后 shell 应跟着变矮");
  assert.equal(open.chatHeight, 524, "键盘弹出后聊天页应跟着变矮");
  assert.ok(open.composerBottom <= 524, "键盘弹出后输入框应在键盘上方");
  assert.ok(
    open.scrollDistance <= 4,
    `键盘弹出后原本在底部就应继续贴着最新消息（距离 ${open.scrollDistance}px）`,
  );
  await page.screenshot({ path: "shots/device-iphone-keyboard.png" });

  await page.locator(".composer textarea").blur();
  await page.evaluate(() => window.__setFakeViewport(844));
  await page.waitForTimeout(450);
  const closed = await page.evaluate(() => ({
    keyboard: document.documentElement.dataset.keyboard,
    shellHeight: Math.round(
      document.querySelector(".app-shell").getBoundingClientRect().height,
    ),
  }));
  assert.equal(closed.keyboard, "closed", "收键盘后 data-keyboard 应恢复");
  assert.equal(closed.shellHeight, 844, "收键盘后 shell 应恢复满高");
  summary.push({ name: "soft-keyboard", open, closed });
  await context.close();
}

await browser.close();

if (consoleErrors.length > 0) {
  console.error("控制台错误：", consoleErrors);
  process.exitCode = 1;
}

console.log(
  JSON.stringify(
    {
      cases: summary.length,
      devices: summary.map((item) => item.name),
      errors: consoleErrors,
    },
    null,
    2,
  ),
);
console.log("设备识别与自适应回归通过 ✅");
