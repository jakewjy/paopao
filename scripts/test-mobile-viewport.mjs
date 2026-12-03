/**
 * iOS 26 Safari 软键盘「可视视口平移」回归测试。
 *
 * 背景（用户线上问题）：
 *   iPhone 16 Pro（CSS 视口 402×874）在聊天页弹键盘时，iOS Safari 把可视视口
 *   在布局视口里整体向下平移（visualViewport.offsetTop ≈ 260），但只同步了
 *   visualViewport.height 的旧实现没有把这个平移同步到固定定位层：
 *   position: fixed 的聊天页仍按布局视口绘制，于是整页被顶到屏幕上方——
 *   聊天头消失、输入框悬在屏幕中部（≈ y=270）、下方一大块黑底，
 *   最下面是 Safari 浮动地址栏 + 键盘。
 *
 * 修复契约（本测试断言的对象）：
 *   1. <html data-keyboard="open">、--app-height="538px"、--app-offset-top="260px"；
 *   2. :root[data-keyboard="open"][data-viewport-shift="true"] .app-shell 用
 *      transform: translate3d(0, var(--app-offset-top), 0) 把外壳平移回可视视口，
 *      并成为 .chat / 弹窗等 fixed 层的包含块；
 *   3. .chat 的布局矩形在可视视口坐标里 top≈0、height≈538、bottom≈538，
 *      composer 底部贴着可视视口底，聊天头在可视视口顶部可见；
 *   4. iOS 26 已知 bug：收键盘后 visualViewport.height 恢复 874 但 offsetTop
 *      残留 260 —— 此时 data-keyboard="closed"，外壳不能残留位移；
 *   5. offsetTop=0 的普通键盘场景保持既有行为（只变矮、不平移）；
 *   6. 桌面 1440×900 不出现任何 y 位移；
 *   7. iPad 横屏双栏（1024×768，data-two-pane=true）键盘弹出 + 可视视口平移时，
 *      外壳同样要平移回可视视口（2026-11-12 用户真机反馈：原来只给单栏补偿，
 *      iPad 整个双栏外壳被顶上去，聊天头出屏、输入条悬空、键盘上方露黑带）；
 *   8. iOS 聚焦输入框时系统会自己把页面往上滚（visualViewport 看不到的滚动、
 *      量还不固定，滚动量让输入条远离键盘 → 大空档，反复补滚 → 卡/闪）：
 *      输入框聚焦期间应用要把页面滚动钉回 0，失焦后不再干预。
 *
 * 说明：Chromium 没有真实软键盘，这里用 context.addInitScript 覆写
 * window.visualViewport 的 height / offsetTop，并注入
 * window.__setFakeViewport(height, offsetTop) 来模拟键盘弹出、平移、收起
 * （同时派发 window resize + visualViewport resize/scroll，和真机事件顺序一致）。
 *
 * 覆盖范围（共 95 条断言）：
 *   - P1 主场景 39 条：键盘弹出 + visualViewport 平移、普通键盘、iOS 26 收键盘
 *     offsetTop 残留、桌面无平移；
 *   - P2 键盘态弹层 49 条：消息长按菜单、头像预览（createPortal→body）、
 *     捏合缩放守卫（scale=2 不能当键盘平移）、搜索面板、高弹窗、
 *     iPad 竖屏双栏 / iPad 横屏双栏都要应用外壳平移、桌面双栏不应用、
 *     iOS 聚焦时系统自己滚页面 → 输入期间把页面滚动钉回 0；
 *   - 另有 6 条模拟器自检 + 1 条「全程无控制台错误」。
 *
 * 用法：
 *   BASE=http://127.0.0.1:8807 node scripts/test-mobile-viewport.mjs
 *   TAG=before-p2 BASE=http://127.0.0.1:8832 node scripts/test-mobile-viewport.mjs
 *   TAG=after-p2  BASE=http://127.0.0.1:8833 node scripts/test-mobile-viewport.mjs
 *
 * 环境变量：
 *   BASE  服务地址，默认 http://127.0.0.1:8807
 *   TAG   截图/报告文件名前缀，默认 "run"（建议 before / after）
 *   OUT   输出目录，默认 dsh-scratchpad/mobile-viewport-verify/<TAG>
 *   PLAYWRIGHT_BROWSERS_PATH 由调用方指定（本机 .playwright-browsers）
 *
 * 输出：每一条断言的实际值 / 期望值、失败明细、JSON 报告、
 *       以及「布局视口截图」和「用户看到的可视视口截图」（#root 平移模拟）。
 *       全部通过时 exit code 0；任何断言失败 / 控制台错误时 exit code 1。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8807";
const tag = process.env.TAG ?? "run";
const outDir = path.resolve(
  process.env.OUT ?? path.join("dsh-scratchpad", "mobile-viewport-verify", tag),
);

const UA = {
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  ipad:
    "Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
};

const IPHONE = {
  name: "iphone-16-pro",
  viewport: { width: 402, height: 874 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 3,
  userAgent: UA.iphone,
};

const DESKTOP = {
  name: "desktop-1440x900",
  viewport: { width: 1440, height: 900 },
};

const KEYBOARD_HEIGHT = 538; // 874 - 336（iPhone 16 Pro 中文键盘 + 浮动地址栏）
const KEYBOARD_OFFSET_TOP = 260; // iOS Safari 把可视视口在布局视口内下移的距离
const LAYOUT_HEIGHT = 874;
// iPad 横屏 1024×768：中文键盘约占 390，可视高度 ≈ 378；键盘弹出时可视视口下移 ≈ 200
// （用户真机截图里聊天头被切掉、输入条上方露出约 200px 黑带，按此量级复现）。
const IPAD_APP_HEIGHT = 378;
const IPAD_OFFSET_TOP = 200;

// ---------------------------------------------------------------------------
// 断言收集：不中途 throw，先收集全部结果，修复前基线也能看到完整红条。
// ---------------------------------------------------------------------------
const checks = [];
const consoleErrors = [];
const screenshots = [];
const states = {};

function check(name, pass, detail) {
  checks.push({ name, pass, ...(pass ? {} : { detail }) });
  return pass;
}

function near(name, actual, expected, tolerance) {
  const ok =
    typeof actual === "number" &&
    Number.isFinite(actual) &&
    Math.abs(actual - expected) <= tolerance;
  return check(
    name,
    ok,
    `actual=${format(actual)}，期望 ${expected}±${tolerance}`,
  );
}

function eq(name, actual, expected) {
  return check(
    name,
    actual === expected,
    `actual=${format(actual)}，期望 ${format(expected)}`,
  );
}

function ge(name, actual, min) {
  const ok = typeof actual === "number" && Number.isFinite(actual) && actual >= min;
  return check(name, ok, `actual=${format(actual)}，期望 ≥ ${min}`);
}

function le(name, actual, max) {
  const ok = typeof actual === "number" && Number.isFinite(actual) && actual <= max;
  return check(name, ok, `actual=${format(actual)}，期望 ≤ ${max}`);
}

function format(value) {
  return JSON.stringify(value);
}

// 浮点矩形统一四舍五入到 0.1，报告更好读，比较仍用原始值。
const round1 = (value) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.round(value * 10) / 10
    : value;

/** 把 computed transform 解析成平移分量，兼容 none / matrix / matrix3d。 */
function parseTransform(value) {
  if (!value || value === "none") return { kind: "none", tx: 0, ty: 0 };
  let match = /^matrix3d\((.+)\)$/.exec(value);
  if (match) {
    const parts = match[1].split(",").map(Number);
    return { kind: "matrix3d", tx: parts[12], ty: parts[13] };
  }
  match = /^matrix\((.+)\)$/.exec(value);
  if (match) {
    const parts = match[1].split(",").map(Number);
    return { kind: "matrix", tx: parts[4], ty: parts[5] };
  }
  return { kind: "unknown", tx: Number.NaN, ty: Number.NaN, raw: value };
}

// ---------------------------------------------------------------------------
// 页面内采集器：一次 evaluate 把断言需要的几何信息全拿回来。
// ---------------------------------------------------------------------------
function collectState() {
  const rectOf = (selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      height: rect.height,
      width: rect.width,
    };
  };
  const rootStyle = getComputedStyle(document.documentElement);
  const shell = document.querySelector(".app-shell");
  const shellStyle = shell ? getComputedStyle(shell) : null;
  const parse = (value) => {
    if (!value || value === "none") return { kind: "none", tx: 0, ty: 0 };
    let match = /^matrix3d\((.+)\)$/.exec(value);
    if (match) {
      const parts = match[1].split(",").map(Number);
      return { kind: "matrix3d", tx: parts[12], ty: parts[13] };
    }
    match = /^matrix\((.+)\)$/.exec(value);
    if (match) {
      const parts = match[1].split(",").map(Number);
      return { kind: "matrix", tx: parts[4], ty: parts[5] };
    }
    return { kind: "unknown", tx: Number.NaN, ty: Number.NaN, raw: value };
  };
  const dataset = document.documentElement.dataset;
  return {
    keyboard: dataset.keyboard ?? null,
    viewportShift: dataset.viewportShift ?? null,
    device: dataset.device ?? null,
    platform: dataset.platform ?? null,
    cssVars: {
      appHeight: rootStyle.getPropertyValue("--app-height").trim(),
      appWidth: rootStyle.getPropertyValue("--app-width").trim(),
      appOffsetTop: rootStyle.getPropertyValue("--app-offset-top").trim(),
      appOffsetLeft: rootStyle.getPropertyValue("--app-offset-left").trim(),
      keyboardInset: rootStyle.getPropertyValue("--keyboard-inset").trim(),
    },
    shell: {
      transform: shellStyle ? shellStyle.transform : null,
      transformParsed: shellStyle ? parse(shellStyle.transform) : null,
      rect: rectOf(".app-shell"),
    },
    chat: rectOf(".chat"),
    chatHead: rectOf(".chat-head"),
    composerWrap: rectOf(".composer-wrap"),
    messageScroll: rectOf(".message-scroll"),
    visualViewport: window.visualViewport
      ? {
          width: window.visualViewport.width,
          height: window.visualViewport.height,
          offsetTop: window.visualViewport.offsetTop,
          offsetLeft: window.visualViewport.offsetLeft,
          scale: window.visualViewport.scale,
        }
      : null,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    fakeViewportApi: typeof window.__setFakeViewport === "function",
  };
}

// ---------------------------------------------------------------------------
// 浏览器里注入的伪 visualViewport：height / offsetTop 可写 + 派发事件。
// ---------------------------------------------------------------------------
function installFakeVisualViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;

  // 坑：addInitScript 在 document-start 执行，此时移动端模拟的 <meta name="viewport">
  // 还没生效，window.innerHeight 会是「未缩放布局宽度」下的超大值（本机实测 2131，
  // 而不是 874）。所以不能用 document-start 的 innerHeight 当假高度初值，
  // 必须用 VisualViewport 原型上真实 getter 兜底（每次读取时取当前真实值），
  // 只有在 __setFakeViewport() 之后才用我们写的假值覆盖。
  const prototype = Object.getPrototypeOf(viewport);
  const readReal = (name, fallback) => {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      if (descriptor?.get) return descriptor.get.call(viewport);
    } catch {
      /* 老浏览器拿不到原型 getter 时用 fallback */
    }
    return fallback;
  };
  const realHeight = () => readReal("height", window.innerHeight);
  const realOffsetTop = () => readReal("offsetTop", 0);
  const realScale = () => readReal("scale", 1);

  let fakeHeight = null;
  let fakeOffsetTop = null;
  let fakeScale = null;
  Object.defineProperty(viewport, "height", {
    configurable: true,
    get: () => fakeHeight ?? realHeight(),
  });
  Object.defineProperty(viewport, "offsetTop", {
    configurable: true,
    get: () => fakeOffsetTop ?? realOffsetTop(),
  });
  // 捏合缩放：iOS 上 scale>1 时 visualViewport 也会变矮/偏移，但那是缩放不是键盘，
  // 修复逻辑必须用 scale<=1.01 把两者区分开（这里为「捏合缩放守卫」场景提供假值）。
  Object.defineProperty(viewport, "scale", {
    configurable: true,
    get: () => fakeScale ?? realScale(),
  });
  window.__setFakeViewport = (height, offsetTop = 0, scale = 1) => {
    fakeHeight = height;
    fakeOffsetTop = offsetTop;
    fakeScale = scale;
    // 真机上键盘动画期间 window 只会偶尔收到 resize，visualViewport 会收到
    // resize + scroll；三个都派发，覆盖旧实现（只监听 resize）和新实现（含 scroll）。
    window.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("scroll"));
    return { height: fakeHeight, offsetTop: fakeOffsetTop, scale: fakeScale };
  };
  window.__getFakeViewport = () => ({
    height: fakeHeight ?? realHeight(),
    offsetTop: fakeOffsetTop ?? realOffsetTop(),
    scale: fakeScale ?? realScale(),
  });
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
await mkdir(outDir, { recursive: true });

async function screenshot(page, name) {
  const file = path.join(outDir, name);
  await page.screenshot({ path: file });
  screenshots.push(file);
  return file;
}

const browser = await chromium.launch({ headless: true });

/** 登录演示账号 → 打开第一个会话 → 聚焦输入框，返回页面。 */
async function openChat(context, label) {
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    consoleErrors.push(`${label}: pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${label}: console.error: ${message.text()}`);
    }
  });
  await page.goto(base, { waitUntil: "networkidle" });
  // 快照构建和服务端 build.json 可能不同步而弹出「发现新版本」浮层；它和本测试
  // 无关，且是 fixed 层，会挡住截图，这里只为了截图干净把它隐藏（不影响断言）。
  await page.addStyleTag({ content: ".update-pill{display:none !important}" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(500);
  // 打开「有消息的普通会话」：侧栏最前面的「泡泡 AI 助手」（.ai-user）和
  // 「文件传输助手」（.assistant）都没有 .message-row，后面的长按菜单 /
  // 头像预览用例需要真实消息行，所以逐个试到有消息为止。
  // 用 DOM click：AI 宠物会漫游到会话行上方，Playwright 的命中测试会被它
  // （或它上面的浮层）挡住；这里只关心打开聊天页，点击命中由其它用例覆盖。
  const chatCandidates = page.locator(
    ".conversation:not(.ai-user):not(.assistant)",
  );
  const chatCandidateCount = await chatCandidates.count();
  for (let index = 0; index < chatCandidateCount; index += 1) {
    await chatCandidates.nth(index).evaluate((el) => el.click());
    await page.waitForTimeout(500);
    if ((await page.locator(".message-row").count()) > 0) break;
  }
  await page.waitForTimeout(500);
  await page.locator(".composer textarea").focus();
  await page.waitForTimeout(200);
  return page;
}

/** 模拟 Safari 把可视视口整体下移：给 #root 加 -offsetTop 的位移，截图后再移除。
 *  真机上用户看到的正是「布局视口内容向上平移 offsetTop」后的这一屏。 */
async function captureUserView(page, offsetTop, name) {
  // 真机 Safari 里，可视视口以外的页面区域会露出纯黑底色；这里一起模拟，
  // 让「下方一大块黑底」这个用户症状在截图里也能看见。
  const handle = await page.addStyleTag({
    content: [
      `#root{transform:translateY(-${offsetTop}px) !important}`,
      "html,body{background:#000 !important}",
    ].join("\n"),
  });
  await page.waitForTimeout(250);
  const file = await screenshot(page, name);
  await handle.evaluate((element) => element.remove());
  await page.waitForTimeout(100);
  return file;
}


// ---------------------------------------------------------------------------
// 键盘态弹层（P2 回归）辅助：伪视口、可视视口截图、弹层几何、返回列表
// ---------------------------------------------------------------------------
async function setFakeViewport(page, height, offsetTop = 0, scale = 1) {
  await page.evaluate(
    ([h, o, sc]) => window.__setFakeViewport(h, o, sc),
    [height, offsetTop, scale],
  );
  await page.waitForTimeout(500);
}

/** 只截「用户看到的可视视口」：clip 用布局坐标 y=offsetTop..offsetTop+app-height。 */
async function shotVisualViewport(page, name, width = IPHONE.viewport.width) {
  const file = path.join(outDir, name);
  await page.screenshot({
    path: file,
    clip: {
      x: 0,
      y: KEYBOARD_OFFSET_TOP,
      width,
      height: KEYBOARD_HEIGHT,
    },
  });
  screenshots.push(file);
  return file;
}

/** 读弹层几何：rect 是布局视口坐标，可视视口坐标 = rect - offsetTop。 */
function readOverlayGeometry(page, selectors) {
  return page.evaluate((selectorList) => {
    const round = (value) => Math.round(value * 10) / 10;
    const rect = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return {
        top: round(r.top),
        bottom: round(r.bottom),
        left: round(r.left),
        right: round(r.right),
        height: round(r.height),
        width: round(r.width),
      };
    };
    const style = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const s = getComputedStyle(element);
      return {
        position: s.position,
        display: s.display,
        maxHeight: s.maxHeight,
        height: s.height,
        top: s.top,
        bottom: s.bottom,
        transform: s.transform,
        overflow: s.overflow,
        zIndex: s.zIndex,
      };
    };
    const parseTransform = (value) => {
      if (!value || value === "none") return { kind: "none", tx: 0, ty: 0 };
      let match = /^matrix3d\((.+)\)$/.exec(value);
      if (match) {
        const parts = match[1].split(",").map(Number);
        return { kind: "matrix3d", tx: parts[12], ty: parts[13] };
      }
      match = /^matrix\((.+)\)$/.exec(value);
      if (match) {
        const parts = match[1].split(",").map(Number);
        return { kind: "matrix", tx: parts[4], ty: parts[5] };
      }
      return { kind: "unknown", tx: Number.NaN, ty: Number.NaN, raw: value };
    };
    const html = document.documentElement;
    const shell = document.querySelector(".app-shell");
    const shellStyle = shell ? getComputedStyle(shell) : null;
    return {
      keyboard: html.dataset.keyboard ?? null,
      viewportShift: html.dataset.viewportShift ?? null,
      twoPane: html.dataset.twoPane ?? null,
      device: html.dataset.device ?? null,
      input: html.dataset.input ?? null,
      vv: window.visualViewport
        ? {
            width: window.visualViewport.width,
            height: window.visualViewport.height,
            offsetTop: window.visualViewport.offsetTop,
            offsetLeft: window.visualViewport.offsetLeft,
            scale: window.visualViewport.scale,
          }
        : null,
      appHeight: getComputedStyle(html).getPropertyValue("--app-height").trim(),
      appOffsetTop: getComputedStyle(html)
        .getPropertyValue("--app-offset-top")
        .trim(),
      shell: shellStyle
        ? {
            transform: shellStyle.transform,
            parsed: parseTransform(shellStyle.transform),
            rect: rect(".app-shell"),
          }
        : null,
      rects: Object.fromEntries(
        selectorList.map((selector) => [selector, rect(selector)]),
      ),
      styles: Object.fromEntries(
        selectorList.map((selector) => [selector, style(selector)]),
      ),
      activeElement: document.activeElement
        ? document.activeElement.tagName.toLowerCase()
        : null,
    };
  }, selectors);
}

/** 手机聊天页 → 回会话列表（弹层场景之间切换用）。 */
async function leaveChatToList(page) {
  await setFakeViewport(page, LAYOUT_HEIGHT, 0);
  const back = page.locator('button[aria-label="返回"]').first();
  if ((await back.count()) > 0 && (await back.isVisible().catch(() => false))) {
    await back.click().catch(() => {});
    await page.waitForTimeout(600);
  }
}

try {
  // =========================================================================
  // 场景 1/2/3：iPhone 16 Pro（402×874）竖屏聊天页
  // =========================================================================
  const iphoneContext = await browser.newContext({
    viewport: IPHONE.viewport,
    hasTouch: IPHONE.hasTouch,
    isMobile: IPHONE.isMobile,
    deviceScaleFactor: IPHONE.deviceScaleFactor,
    userAgent: IPHONE.userAgent,
  });
  await iphoneContext.addInitScript(installFakeVisualViewport);
  const page = await openChat(iphoneContext, "iphone");

  // 基础识别：确认伪视口钩子生效（否则后面的断言没有意义）。
  const baseline = await page.evaluate(() => ({
    api: typeof window.__setFakeViewport === "function",
    fake: window.__getFakeViewport ? window.__getFakeViewport() : null,
    vv: window.visualViewport
      ? { height: window.visualViewport.height, offsetTop: window.visualViewport.offsetTop }
      : null,
    innerHeight: window.innerHeight,
    device: document.documentElement.dataset.device,
    platform: document.documentElement.dataset.platform,
    keyboard: document.documentElement.dataset.keyboard,
  }));
  states.baseline = baseline;
  eq("模拟器：伪 visualViewport 钩子已注入", baseline.api, true);
  near(
    "模拟器：初始可视高度 = 布局高度（未弹键盘）",
    baseline.fake?.height,
    LAYOUT_HEIGHT,
    0,
  );
  eq("模拟器：iPhone UA 被识别为 phone 设备", baseline.device, "phone");
  eq("模拟器：iPhone UA 被识别为 ios 平台", baseline.platform, "ios");
  eq("模拟器：初始未弹键盘 data-keyboard=closed", baseline.keyboard, "closed");
  eq("模拟器：初始 visualViewport.offsetTop=0", baseline.vv?.offsetTop, 0);

  // -----------------------------------------------------------------------
  // 场景 1：键盘弹出 + iOS Safari 可视视口下移 260（用户报障的核心场景）
  // -----------------------------------------------------------------------
  await page.evaluate(
    ([height, offsetTop]) => window.__setFakeViewport(height, offsetTop),
    [KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP],
  );
  await page.waitForTimeout(500);
  const open = await page.evaluate(collectState);
  states.keyboardOpenShifted = open;

  eq("场景1：键盘弹出 data-keyboard=open", open.keyboard, "open");
  near(
    "场景1：模拟键盘弹出后 visualViewport.height=538",
    open.visualViewport?.height,
    KEYBOARD_HEIGHT,
    0,
  );
  near(
    "场景1：模拟 Safari 可视视口下移 260",
    open.visualViewport?.offsetTop,
    KEYBOARD_OFFSET_TOP,
    0,
  );
  eq("场景1：--app-height=538px", open.cssVars.appHeight, "538px");
  eq("场景1：--app-offset-top=260px", open.cssVars.appOffsetTop, "260px");

  // 外壳必须按 offsetTop 平移，并成为 fixed 层的包含块。
  near(
    "场景1：.app-shell 只平移 y=260",
    open.shell?.transformParsed?.ty,
    KEYBOARD_OFFSET_TOP,
    0.5,
  );
  near(
    "场景1：.app-shell 水平不位移 x≈0",
    open.shell?.transformParsed?.tx,
    0,
    0.5,
  );
  check(
    "场景1：.app-shell 有非 none 的 transform",
    open.shell?.transformParsed?.kind !== "none",
    `computed transform=${format(open.shell?.transform)}`,
  );

  // .chat 的布局矩形在「可视视口坐标」里应当正好是 0..538。
  near(
    "场景1：.chat top - offsetTop ≈ 0（聊天页贴住可视视口顶部）",
    open.chat ? open.chat.top - KEYBOARD_OFFSET_TOP : null,
    0,
    2,
  );
  near("场景1：.chat height ≈ 538（等于可视视口高度）", round1(open.chat?.height), 538, 2);
  near(
    "场景1：.chat bottom - offsetTop ≈ 538（聊天页贴住可视视口底部）",
    open.chat ? open.chat.bottom - KEYBOARD_OFFSET_TOP : null,
    538,
    2,
  );
  near(
    "场景1：.composer-wrap 底部贴着可视视口底（≤538）",
    open.composerWrap ? open.composerWrap.bottom - KEYBOARD_OFFSET_TOP : null,
    538,
    2,
  );
  near(
    "场景1：.composer-wrap 底部不低于可视视口底 10px（≥528）",
    open.composerWrap ? open.composerWrap.bottom - KEYBOARD_OFFSET_TOP : null,
    538,
    10,
  );

  // 聊天头必须留在可视视口内，否则说明整页还被顶着。
  ge(
    "场景1：.chat-head 顶部在可视视口内（top - offsetTop ≥ 0）",
    open.chatHead ? open.chatHead.top - KEYBOARD_OFFSET_TOP : null,
    0,
  );
  ge("场景1：.chat-head 高度 ≥ 44（没有被压扁）", round1(open.chatHead?.height), 44);

  await screenshot(page, `${tag}-01-keyboard-open-layoutviewport.png`);
  await captureUserView(
    page,
    KEYBOARD_OFFSET_TOP,
    `${tag}-02-keyboard-open-userview.png`,
  );

  // -----------------------------------------------------------------------
  // 场景 2：普通键盘（offsetTop=0）——只变矮、不平移，不能回退既有行为
  // -----------------------------------------------------------------------
  await page.evaluate(
    ([height]) => window.__setFakeViewport(height, 0),
    [KEYBOARD_HEIGHT],
  );
  await page.waitForTimeout(500);
  const openNoShift = await page.evaluate(collectState);
  states.keyboardOpenNoShift = openNoShift;

  eq("场景2：offsetTop=0 时 data-keyboard 仍为 open", openNoShift.keyboard, "open");
  eq("场景2：--app-height=538px", openNoShift.cssVars.appHeight, "538px");
  eq("场景2：--app-offset-top=0px", openNoShift.cssVars.appOffsetTop, "0px");
  near(
    "场景2：.app-shell 无 y 位移（ty≈0）",
    openNoShift.shell?.transformParsed?.ty,
    0,
    0.5,
  );
  near("场景2：.chat top ≈ 0（不平移）", openNoShift.chat?.top, 0, 2);
  near("场景2：.chat height ≈ 538", round1(openNoShift.chat?.height), 538, 2);
  near(
    "场景2：.composer-wrap 底部贴着可视视口底（≤538）",
    openNoShift.composerWrap?.bottom,
    538,
    2,
  );
  near(
    "场景2：.composer-wrap 底部不低于可视视口底 10px（≥528）",
    openNoShift.composerWrap?.bottom,
    538,
    10,
  );
  ge("场景2：.chat-head 顶部在可视视口内（top ≥ 0）", openNoShift.chatHead?.top, 0);
  ge("场景2：.chat-head 高度 ≥ 44", round1(openNoShift.chatHead?.height), 44);
  await screenshot(page, `${tag}-03-keyboard-open-no-shift.png`);

  // -----------------------------------------------------------------------
  // 场景 3：iOS 26 已知 bug —— 收键盘后 height 恢复 874，但 offsetTop 残留 260
  // -----------------------------------------------------------------------
  await page.locator(".composer textarea").blur();
  await page.waitForTimeout(200);
  await page.evaluate(
    ([height, offsetTop]) => window.__setFakeViewport(height, offsetTop),
    [LAYOUT_HEIGHT, KEYBOARD_OFFSET_TOP],
  );
  await page.waitForTimeout(500);
  const closedStale = await page.evaluate(collectState);
  states.keyboardClosedStaleShift = closedStale;

  eq("场景3：收键盘后 data-keyboard=closed", closedStale.keyboard, "closed");
  near(
    "场景3：收键盘后 visualViewport.height 恢复 874",
    closedStale.visualViewport?.height,
    LAYOUT_HEIGHT,
    0,
  );
  near(
    "场景3：offsetTop 残留 260（模拟 iOS 26 bug）",
    closedStale.visualViewport?.offsetTop,
    KEYBOARD_OFFSET_TOP,
    0,
  );
  near(
    "场景3：残留 offsetTop 时 .app-shell 不能残留 y 位移（ty≈0）",
    closedStale.shell?.transformParsed?.ty,
    0,
    0.5,
  );
  near("场景3：.chat top ≈ 0（没有被顶上去）", closedStale.chat?.top, 0, 2);
  near(
    "场景3：.chat 恢复满高 ≈ 874",
    round1(closedStale.chat?.height),
    LAYOUT_HEIGHT,
    2,
  );
  ge("场景3：.chat-head 可见（top ≥ 0）", closedStale.chatHead?.top, 0);
  ge("场景3：.chat-head 高度 ≥ 44", round1(closedStale.chatHead?.height), 44);
  near(
    "场景3：.composer-wrap 底部落在 874 内",
    closedStale.composerWrap?.bottom,
    LAYOUT_HEIGHT,
    2,
  );
  await screenshot(page, `${tag}-04-keyboard-closed-stale-offset.png`);

  await iphoneContext.close();

  // =========================================================================
  // 场景 4：桌面 1440×900 —— 不出现 --app-offset-top 位移
  // =========================================================================
  const desktopContext = await browser.newContext({
    viewport: DESKTOP.viewport,
  });
  const desktopPage = await openChat(desktopContext, "desktop");
  const desktop = await desktopPage.evaluate(collectState);
  states.desktop = desktop;

  eq("场景4：桌面 data-keyboard=closed", desktop.keyboard, "closed");
  check(
    "场景4：桌面 --app-offset-top 为空或 0px",
    desktop.cssVars.appOffsetTop === "" || desktop.cssVars.appOffsetTop === "0px",
    `actual=${format(desktop.cssVars.appOffsetTop)}，期望 "" 或 "0px"`,
  );
  near(
    "场景4：桌面 .app-shell 无 y 位移（ty≈0）",
    desktop.shell?.transformParsed?.ty,
    0,
    0.5,
  );
  // 桌面外壳是「原生铺满」设计（native.css: @media min-width 920px 下 margin:0），
  // 所以 top≈0 是正确的；关键是不能被键盘平移逻辑顶成 ±offsetTop。
  near(
    "场景4：桌面 .app-shell 顶边贴住窗口（top≈0，未被平移）",
    desktop.shell?.rect?.top,
    0,
    2,
  );
  eq("场景4：桌面识别为 desktop", desktop.device, "desktop");
  await screenshot(desktopPage, `${tag}-05-desktop.png`);
  await desktopContext.close();

  // =========================================================================
  // 场景 5：键盘态弹层（P2 回归）
  //   5a 消息长按菜单 / 5b 头像预览 / 5c 捏合缩放守卫 /
  //   5d 搜索面板 / 5e 高弹窗（朋友圈发布器）
  // =========================================================================
  const overlayContext = await browser.newContext({
    viewport: IPHONE.viewport,
    hasTouch: IPHONE.hasTouch,
    isMobile: IPHONE.isMobile,
    deviceScaleFactor: IPHONE.deviceScaleFactor,
    userAgent: IPHONE.userAgent,
  });
  await overlayContext.addInitScript(installFakeVisualViewport);
  try {
    const ov = await openChat(overlayContext, "overlay");
    // 文件传输助手会话没有普通消息行/头像时，换一个好友会话再测。
    if ((await ov.locator(".message-row").count()) === 0) {
      const back = ov.locator('button[aria-label="返回"]').first();
      if ((await back.count()) > 0) {
        await back.click().catch(() => {});
        await ov.waitForTimeout(500);
      }
      const friend = ov.locator(".conversation:not(.assistant)").first();
      if ((await friend.count()) > 0) {
        await friend.click();
        await ov.waitForTimeout(650);
      }
      await ov.locator(".composer textarea").focus().catch(() => {});
    }

    // ---------------------------------------------------------------------
    // 场景 5a：消息长按菜单 —— 键盘态不能落进键盘覆盖区
    // ---------------------------------------------------------------------
    await setFakeViewport(ov, KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP);
    const menuOpened = await ov.evaluate(() => {
      const row = document.querySelector(".message-row");
      if (!row) return false;
      const send = (type) =>
        row.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerType: "touch",
            pointerId: 7,
            isPrimary: true,
            // 真机上手指坐标是「可视视口坐标」；键盘态屏幕中部约 y=300。
            clientX: 200,
            clientY: 300,
          }),
        );
      send("pointerdown");
      window.__menuRelease = () => send("pointerup");
      return true;
    });
    await ov.waitForTimeout(700);
    await ov.evaluate(() => window.__menuRelease?.());
    await ov.waitForTimeout(350);
    const menuState = await readOverlayGeometry(ov, [".message-menu"]);
    states.messageMenuKeyboard = menuState;
    const menuRect = menuState.rects[".message-menu"];
    check(
      "场景5a：长按后消息菜单出现",
      Boolean(menuOpened && menuRect),
      menuOpened ? "未找到 .message-menu（长按未触发？）" : "当前会话没有 .message-row",
    );
    if (menuRect) {
      eq("场景5a：键盘态 data-keyboard=open", menuState.keyboard, "open");
      ge(
        "场景5a：菜单 top - offsetTop ≥ 0（在可视视口内）",
        menuRect.top - KEYBOARD_OFFSET_TOP,
        0,
      );
      le(
        "场景5a：菜单 bottom - offsetTop ≤ 538+2（不落进键盘覆盖区）",
        menuRect.bottom - KEYBOARD_OFFSET_TOP,
        540,
      );
    }
    await shotVisualViewport(ov, `${tag}-p2-01-message-menu.png`);
    await ov.keyboard.press("Escape");
    await ov.waitForTimeout(400);

    // ---------------------------------------------------------------------
    // 场景 5b：头像预览（createPortal 到 body 的 fixed 层，必须跟着平移）
    // ---------------------------------------------------------------------
    await ov.locator(".composer textarea").focus().catch(() => {});
    await setFakeViewport(ov, KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP);
    const avatarOpened = await ov.evaluate(() => {
      const target = document.querySelector('[data-avatar-viewable="true"]');
      if (!target) return false;
      target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      // iOS 上点按钮不会让输入框失焦；Chromium 程序化点击后补聚焦，保持键盘态。
      document.querySelector(".composer textarea")?.focus();
      return true;
    });
    // 头像预览组件打开后会把焦点移到关闭按钮（AvatarPreview: closeRef.focus），
    // Chromium 里这会立刻收起键盘。本场景要验证的是审计报告的「键盘仍保持弹出时
    // 打开头像预览」——真机上键盘未收起（或收起动画中）时，preview 是 portal 到
    // body 的 fixed 层，不跟外壳平移就会顶出可视区。这里重新聚焦输入框并再派发一次
    // 视口事件，让 data-keyboard 保持 open，再读几何。
    await ov.waitForTimeout(600);
    await ov.evaluate(() => {
      document.querySelector(".composer textarea")?.focus();
    });
    await setFakeViewport(ov, KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP);
    await ov.waitForTimeout(300);
    const avatarState = await readOverlayGeometry(ov, [
      ".avatar-preview",
      ".avatar-preview-close",
    ]);
    states.avatarPreviewKeyboard = avatarState;
    const avatarRect = avatarState.rects[".avatar-preview"];
    const avatarClose = avatarState.rects[".avatar-preview-close"];
    check(
      "场景5b：键盘态打开头像预览",
      Boolean(avatarOpened && avatarRect),
      avatarOpened ? "未找到 .avatar-preview" : "当前会话没有 [data-avatar-viewable=true]",
    );
    if (avatarRect) {
      eq("场景5b：键盘态 data-keyboard=open", avatarState.keyboard, "open");
      near(
        "场景5b：头像预览 top - offsetTop ≈ 0（顶部含关闭按钮不再被顶出屏幕）",
        avatarRect.top - KEYBOARD_OFFSET_TOP,
        0,
        2,
      );
      near(
        "场景5b：头像预览 height ≈ 538（等于可视视口高度）",
        avatarRect.height,
        KEYBOARD_HEIGHT,
        2,
      );
      near(
        "场景5b：头像预览 bottom - offsetTop ≈ 538",
        avatarRect.bottom - KEYBOARD_OFFSET_TOP,
        KEYBOARD_HEIGHT,
        2,
      );
      if (avatarClose) {
        ge(
          "场景5b：关闭按钮 top - offsetTop ≥ 0（在可视视口内）",
          avatarClose.top - KEYBOARD_OFFSET_TOP,
          0,
        );
        le(
          "场景5b：关闭按钮 bottom - offsetTop ≤ 538+2（在可视视口内）",
          avatarClose.bottom - KEYBOARD_OFFSET_TOP,
          540,
        );
      } else {
        check("场景5b：头像预览关闭按钮存在", false, "未找到 .avatar-preview-close");
      }
    }
    await shotVisualViewport(ov, `${tag}-p2-02-avatar-preview.png`);
    await ov.keyboard.press("Escape");
    await ov.waitForTimeout(450);

    // ---------------------------------------------------------------------
    // 场景 5c：捏合缩放守卫 —— scale=2 + height=437 看起来像键盘，其实是缩放
    // ---------------------------------------------------------------------
    await ov.locator(".composer textarea").focus().catch(() => {});
    await setFakeViewport(ov, 437, KEYBOARD_OFFSET_TOP, 2);
    const pinchState = await readOverlayGeometry(ov, [".app-shell", ".chat"]);
    states.pinchZoomGuard = pinchState;
    eq(
      "场景5c：scale=2 时 data-viewport-shift=false（不把缩放当键盘平移）",
      pinchState.viewportShift,
      "false",
    );
    near(
      "场景5c：捏合缩放时 .app-shell 无 y 位移（ty≈0）",
      pinchState.shell?.parsed?.ty,
      0,
      0.5,
    );
    eq(
      "场景5c：捏合缩放时不会把 --app-offset-top 用在定位上（--app-offset-top 仍为 260px 只作记录）",
      pinchState.appOffsetTop,
      `${KEYBOARD_OFFSET_TOP}px`,
    );
    await screenshot(ov, `${tag}-p2-03-pinch-zoom-guard.png`);
    await setFakeViewport(ov, LAYOUT_HEIGHT, 0, 1);

    // ---------------------------------------------------------------------
    // 场景 5d：搜索面板 —— .palette-card 不能被外壳裁掉底部
    // ---------------------------------------------------------------------
    await leaveChatToList(ov);
    const searchBox = ov.locator(".search-box").first();
    check(
      "场景5d：会话列表出现搜索入口",
      (await searchBox.count()) > 0,
      "未找到 .search-box",
    );
    if ((await searchBox.count()) > 0) {
      await searchBox.click();
      await ov.waitForTimeout(650);
    }
    const paletteInput = ov.locator(".palette-input").first();
    if ((await paletteInput.count()) > 0) {
      await paletteInput.focus();
      await ov.waitForTimeout(200);
    }
    await setFakeViewport(ov, KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP);
    const paletteState = await readOverlayGeometry(ov, [
      ".palette-overlay",
      ".palette-card",
    ]);
    states.paletteKeyboard = paletteState;
    const paletteCard = paletteState.rects[".palette-card"];
    check("场景5d：键盘态搜索面板出现", Boolean(paletteCard), "未找到 .palette-card");
    if (paletteCard) {
      eq("场景5d：键盘态 data-keyboard=open", paletteState.keyboard, "open");
      ge(
        "场景5d：.palette-card top - offsetTop ≥ -2（顶部不被裁）",
        paletteCard.top - KEYBOARD_OFFSET_TOP,
        -2,
      );
      le(
        "场景5d：.palette-card bottom - offsetTop ≤ 538+2（底部不被外壳裁）",
        paletteCard.bottom - KEYBOARD_OFFSET_TOP,
        540,
      );
      le(
        "场景5d：.palette-card height ≤ 538+2（完整落在可视视口内）",
        paletteCard.height,
        540,
      );
    }
    await shotVisualViewport(ov, `${tag}-p2-04-palette.png`);
    await ov.keyboard.press("Escape");
    await ov.waitForTimeout(500);

    // ---------------------------------------------------------------------
    // 场景 5e：高弹窗（朋友圈发布器，自然高度 641px > 可视高度 538）
    // ---------------------------------------------------------------------
    await setFakeViewport(ov, LAYOUT_HEIGHT, 0);
    const discoverTab = ov.locator('.sidebar-tab[data-tab="discover"]').first();
    check(
      "场景5e：发现页入口存在",
      (await discoverTab.count()) > 0,
      "未找到 .sidebar-tab[data-tab=discover]",
    );
    if ((await discoverTab.count()) > 0) {
      await discoverTab.click();
      await ov.waitForTimeout(700);
    }
    const momentsEntry = ov.locator(".discover-link.discover-card-head").first();
    if ((await momentsEntry.count()) > 0) {
      await momentsEntry.click();
      await ov.waitForTimeout(900);
    }
    const writeButton = ov.locator(".moments-publish, .moments-hero-write").first();
    if ((await writeButton.count()) > 0) {
      await writeButton.click();
      await ov.waitForTimeout(800);
    }
    const modalTextarea = ov.locator(".modal-card textarea").first();
    const modalPresent = (await modalTextarea.count()) > 0;
    check(
      "场景5e：打开朋友圈发布弹窗（自然高度 > 600px）",
      modalPresent,
      "未找到 .modal-card textarea（入口变化？）",
    );
    if (modalPresent) {
      await modalTextarea.focus();
      await ov.waitForTimeout(250);
      await setFakeViewport(ov, KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP);
      const modalState = await readOverlayGeometry(ov, [
        ".modal-overlay",
        ".modal-card",
      ]);
      states.tallModalKeyboard = modalState;
      const modalCard = modalState.rects[".modal-card"];
      check("场景5e：.modal-card 存在", Boolean(modalCard), "未找到 .modal-card");
      if (modalCard) {
        eq("场景5e：键盘态 data-keyboard=open", modalState.keyboard, "open");
        ge(
          "场景5e：.modal-card top - offsetTop ≥ -2（顶部不被裁）",
          modalCard.top - KEYBOARD_OFFSET_TOP,
          -2,
        );
        le(
          "场景5e：.modal-card bottom - offsetTop ≤ 538+2（底部不被裁）",
          modalCard.bottom - KEYBOARD_OFFSET_TOP,
          540,
        );
        le(
          "场景5e：.modal-card height ≤ 538+2（max-height 跟 --app-height 走）",
          modalCard.height,
          540,
        );
      }
      await shotVisualViewport(ov, `${tag}-p2-05-tall-modal.png`);
      await ov.keyboard.press("Escape");
      await ov.waitForTimeout(400);
    }
  } catch (error) {
    checks.push({
      name: "场景5：键盘态弹层场景组执行异常",
      pass: false,
      detail: error?.stack ?? String(error),
    });
  } finally {
    await overlayContext.close();
  }

  // =========================================================================
  // 场景 6：iPad / 双栏 —— 竖屏与横屏都是双栏，都要应用外壳平移；桌面不应用
  // =========================================================================
  try {
    // 6a. iPad 768×1024 竖屏：触屏 → 仍应应用平移
    //     2026-11-30 起 product 决策（shared/device.ts）：平板竖屏 768/810/820
    //     ≥700 即双栏（列表 300 + 聊天同屏），不再是「大号手机」单栏。
    //     无论单栏/双栏，键盘弹出 + 可视视口平移时外壳都必须平移回可视视口。
    const ipadPortraitContext = await browser.newContext({
      viewport: { width: 768, height: 1024 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
      userAgent: UA.ipad,
    });
    await ipadPortraitContext.addInitScript(installFakeVisualViewport);
    const ipadPortraitPage = await openChat(ipadPortraitContext, "ipad-portrait");
    await setFakeViewport(ipadPortraitPage, KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP);
    const ipadPortrait = await readOverlayGeometry(ipadPortraitPage, [
      ".app-shell",
      ".chat",
    ]);
    states.ipadPortraitKeyboard = ipadPortrait;
    eq(
      "场景6a：iPad 768 平板竖屏走双栏（data-two-pane=true）",
      ipadPortrait.twoPane,
      "true",
    );
    eq("场景6a：键盘态 data-keyboard=open", ipadPortrait.keyboard, "open");
    near(
      "场景6a：双栏也应用外壳平移 ty≈260",
      ipadPortrait.shell?.parsed?.ty,
      KEYBOARD_OFFSET_TOP,
      0.5,
    );
    near(
      "场景6a：.chat 可视坐标 top≈0",
      (ipadPortrait.rects[".chat"]?.top ?? null) - KEYBOARD_OFFSET_TOP,
      0,
      2,
    );
    await shotVisualViewport(
      ipadPortraitPage,
      `${tag}-p2-06-ipad-portrait.png`,
      768,
    );
    await ipadPortraitContext.close();

    // 6b. iPad 1024×768 横屏：双栏 + 触屏 → 也要应用平移
    //     2026-11-12 用户真机反馈：iPadOS 横屏弹键盘时同样把可视视口整体下移，
    //     原实现只给单栏补偿，双栏外壳被顶上去（聊天头出屏、输入条悬空、下方黑带）。
    const ipadLandscapeContext = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
      userAgent: UA.ipad,
    });
    await ipadLandscapeContext.addInitScript(installFakeVisualViewport);
    const ipadLandscapePage = await openChat(
      ipadLandscapeContext,
      "ipad-landscape",
    );
    await setFakeViewport(
      ipadLandscapePage,
      IPAD_APP_HEIGHT,
      IPAD_OFFSET_TOP,
    );
    const ipadLandscape = await readOverlayGeometry(ipadLandscapePage, [
      ".app-shell",
      ".chat",
      ".chat-head",
      ".composer-wrap",
    ]);
    states.ipadLandscapeKeyboard = ipadLandscape;
    eq(
      "场景6b：iPad 1024 是双栏（data-two-pane=true）",
      ipadLandscape.twoPane,
      "true",
    );
    eq("场景6b：键盘态 data-keyboard=open", ipadLandscape.keyboard, "open");
    eq("场景6b：data-input=touch", ipadLandscape.input, "touch");
    eq(
      "场景6b：双栏键盘态 data-viewport-shift=true",
      ipadLandscape.viewportShift,
      "true",
    );
    near(
      "场景6b：双栏也应用外壳平移 ty≈200",
      ipadLandscape.shell?.parsed?.ty,
      IPAD_OFFSET_TOP,
      0.5,
    );
    near(
      "场景6b：外壳 top 贴住可视视口顶",
      ipadLandscape.shell?.rect?.top,
      IPAD_OFFSET_TOP,
      1.5,
    );
    near(
      "场景6b：.chat 可视坐标 top≈0",
      (ipadLandscape.rects[".chat"]?.top ?? null) - IPAD_OFFSET_TOP,
      0,
      2,
    );
    near(
      "场景6b：.chat-head 可视坐标 top≈0（聊天头可见）",
      (ipadLandscape.rects[".chat-head"]?.top ?? null) - IPAD_OFFSET_TOP,
      0,
      2,
    );
    near(
      "场景6b：composer 底部贴可视视口底",
      (ipadLandscape.rects[".composer-wrap"]?.bottom ?? null) - IPAD_OFFSET_TOP,
      IPAD_APP_HEIGHT,
      2,
    );
    near(
      "场景6b：.chat 高度=可视高度",
      ipadLandscape.rects[".chat"]?.height,
      IPAD_APP_HEIGHT,
      2,
    );
    await ipadLandscapePage.screenshot({
      path: path.join(outDir, `${tag}-p2-07-ipad-landscape.png`),
      clip: {
        x: 0,
        y: IPAD_OFFSET_TOP,
        width: 1024,
        height: IPAD_APP_HEIGHT,
      },
    });
    screenshots.push(
      path.join(outDir, `${tag}-p2-07-ipad-landscape.png`),
    );
    await ipadLandscapeContext.close();

    // 6c. 桌面 1440×900：双栏 + 无触屏 → 不应用平移
    const desktopGateContext = await browser.newContext({
      viewport: DESKTOP.viewport,
    });
    const desktopGatePage = await openChat(desktopGateContext, "desktop-gate");
    const desktopGate = await readOverlayGeometry(desktopGatePage, [
      ".app-shell",
    ]);
    states.desktopTwoPaneGate = desktopGate;
    eq(
      "场景6c：桌面 1440 是双栏（data-two-pane=true）",
      desktopGate.twoPane,
      "true",
    );
    eq(
      "场景6c：桌面无软键盘（data-keyboard=closed）",
      desktopGate.keyboard,
      "closed",
    );
    near(
      "场景6c：桌面不出现 y 位移（ty≈0）",
      desktopGate.shell?.parsed?.ty,
      0,
      0.5,
    );
    await screenshot(desktopGatePage, `${tag}-p2-08-desktop-gate.png`);
    await desktopGateContext.close();
  } catch (error) {
    checks.push({
      name: "场景6：iPad/双栏场景组执行异常",
      pass: false,
      detail: error?.stack ?? String(error),
    });
  }

  // =========================================================================
  // 场景 7：iOS 聚焦输入框时系统「自己滚页面」→ 输入期间把页面滚动钉回 0
  // =========================================================================
  try {
    const scrollPinContext = await browser.newContext({
      viewport: IPHONE.viewport,
      hasTouch: IPHONE.hasTouch,
      isMobile: IPHONE.isMobile,
      deviceScaleFactor: IPHONE.deviceScaleFactor,
      userAgent: IPHONE.userAgent,
    });
    await scrollPinContext.addInitScript(installFakeVisualViewport);
    const scrollPinPage = await openChat(scrollPinContext, "scroll-pin");
    await setFakeViewport(scrollPinPage, KEYBOARD_HEIGHT, KEYBOARD_OFFSET_TOP);
    // 模拟 iOS focus 后把页面往上滚 431px：页面本身不可滚（overflow: clip），
    // 但真实 iOS 能在没有可滚内容时也把页面滚出文档底部；所以这里伪造
    // window.scrollY 并拦下 scrollTo，验证应用会主动钉回 0。
    const pinInitial = await scrollPinPage.evaluate(() => {
      window.__pinCalls = [];
      let fakeScrollY = 431;
      Object.defineProperty(window, "scrollY", {
        configurable: true,
        get: () => fakeScrollY,
      });
      Object.defineProperty(window, "pageYOffset", {
        configurable: true,
        get: () => fakeScrollY,
      });
      const original = window.scrollTo.bind(window);
      window.scrollTo = (...args) => {
        window.__pinCalls.push(args);
        fakeScrollY = 0;
        original(...args);
      };
      // 注意：dispatch 会同步触发应用的 scroll 监听 → 立刻钉回 0，
      // 所以先记下发 dispatch 前的值再断言。
      const initial = fakeScrollY;
      window.dispatchEvent(new Event("scroll"));
      return { initial };
    });
    await scrollPinPage.waitForTimeout(600);
    const pinned = await scrollPinPage.evaluate(() => ({
      calls: window.__pinCalls ? window.__pinCalls.slice(0, 5) : [],
      scrollY: window.scrollY,
      editing: document.activeElement
        ? document.activeElement.tagName.toLowerCase()
        : null,
    }));
    eq("场景7：模拟系统滚页面后 scrollY=431", pinInitial.initial, 431);
    check(
      "场景7：输入框聚焦期间自动 scrollTo(0, 0) 钉回顶部",
      pinned.calls.length > 0 && pinned.scrollY === 0,
      `calls=${format(pinned.calls)}，scrollY=${pinned.scrollY}`,
    );
    eq("场景7：钉滚动期间输入框仍保持聚焦", pinned.editing, "textarea");
    // 失焦 + 收键盘：不应残留位移
    await scrollPinPage.evaluate(() => {
      const area = document.querySelector(".composer textarea");
      if (area instanceof HTMLElement) area.blur();
    });
    await setFakeViewport(scrollPinPage, LAYOUT_HEIGHT, 0);
    await scrollPinPage.waitForTimeout(500);
    const afterPin = await scrollPinPage.evaluate(() => ({
      keyboard: document.documentElement.dataset.keyboard,
      shift: document.documentElement.dataset.viewportShift,
    }));
    eq("场景7：失焦 + 收键盘后 data-keyboard=closed", afterPin.keyboard, "closed");
    eq(
      "场景7：失焦 + 收键盘后 data-viewport-shift=false",
      afterPin.shift,
      "false",
    );
    await screenshot(scrollPinPage, `${tag}-p2-09-scroll-pin.png`);
    await scrollPinContext.close();
  } catch (error) {
    checks.push({
      name: "场景7：页面滚动钉回场景组执行异常",
      pass: false,
      detail: error?.stack ?? String(error),
    });
  }
} catch (error) {
  checks.push({
    name: "执行流程异常中断",
    pass: false,
    detail: error?.stack ?? String(error),
  });
} finally {
  await browser.close();
}

// 控制台错误：一处都不允许。
check(
  "全程无 pageerror / console.error",
  consoleErrors.length === 0,
  consoleErrors.length > 0 ? consoleErrors.join(" | ") : undefined,
);

const failed = checks.filter((item) => !item.pass);
const passed = checks.length - failed.length;

// 记录被测构建的版本信息（服务端 /api/version 读 STATIC_DIR/build.json），便于报告追溯。
let buildInfo = null;
try {
  const response = await fetch(`${base}/api/version`);
  if (response.ok) buildInfo = await response.json();
} catch {
  /* 旧服务没有 /api/version 时忽略，不影响结论 */
}

const report = {
  tag,
  base,
  buildInfo,
  generatedAt: new Date().toISOString(),
  total: checks.length,
  passed,
  failed: failed.length,
  checks,
  consoleErrors,
  screenshots,
  states,
};
await writeFile(
  path.join(outDir, `report-${tag}.json`),
  `${JSON.stringify(report, null, 2)}\n`,
);

for (const item of checks) {
  if (item.pass) {
    console.log(`  ✓ ${item.name}`);
  } else {
    console.log(`  ✗ ${item.name}\n      ${item.detail}`);
  }
}
console.log("");
if (buildInfo) {
  console.log(`被测构建：${buildInfo.id}（builtAt ${buildInfo.builtAt}）`);
}
console.log(`断言：${passed}/${checks.length} 通过，${failed.length} 失败`);
console.log(`截图：${outDir}`);
for (const file of screenshots) console.log(`  - ${file}`);
console.log(`报告：${path.join(outDir, `report-${tag}.json`)}`);
if (consoleErrors.length > 0) {
  console.log("控制台错误：");
  for (const message of consoleErrors) console.log(`  - ${message}`);
}
console.log(
  failed.length === 0 && consoleErrors.length === 0
    ? `\nTEST RESULT: PASS ✅（${tag}）`
    : `\nTEST RESULT: FAIL ❌（${tag}，${failed.length} 条断言失败，${consoleErrors.length} 个控制台错误）`,
);
process.exitCode = failed.length === 0 && consoleErrors.length === 0 ? 0 : 1;
