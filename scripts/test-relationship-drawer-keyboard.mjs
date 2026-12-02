/**
 * 关系空间抽屉 × iOS 软键盘 × 粘贴邀请码 · 专项回归
 *
 * 锁定用户 iPhone 真机反馈的两个 bug（RED → Lead 修复后应转 GREEN）：
 *
 *  Bug 1（抽屉不吃软键盘高度）
 *    .drawer-overlay / .drawer 是 position:fixed 层。iOS 弹键盘时 layout viewport
 *    仍是 874，只有 visualViewport 变矮（538）、有时还会整体下移（offsetTop > 0）。
 *    当前只有 `.app-shell` 在 [data-viewport-shift="true"] 时加 transform（变成
 *    fixed 层的包含块）才让抽屉收口；键盘只缩高度、offsetTop=0 的真机形态下
 *    （data-keyboard=open + data-viewport-shift=false）抽屉仍是整屏 874。
 *    用户聚焦面板底部的 .code-input 时，面板滚到底也救不回来：输入框 bottom≈844
 *    落在键盘下面，键盘上方只剩 iOS 原生 ↑↓✓ 表单辅助浮条叠在卡片上，长按不到
 *    真正的输入框（无法粘贴）。
 *
 *  Bug 2（整段邀请语粘贴不进去）
 *    .code-input 只有 maxLength=6 + onChange slice(0,6)，没有 onPaste 处理。
 *    从微信复制整段邀请语「我在泡泡里给你留了一个位置——邀请码：GH34JK（24 小时内
 *    有效）」粘贴时只截到前 6 个汉字（「我在泡泡里给」），永远绑不上。
 *
 * 参照 scripts/test-mobile-keyboard-focus.mjs 的 fake visualViewport / check / 截图 /
 * 报告风格；参照 scripts/test-relationship-modes.mjs 的「打开关系空间抽屉」路径。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-relationship-drawer-keyboard.mjs
 *   BASE=http://127.0.0.1:8788 ...（默认 8788）
 *
 * 输出：
 *   shots/relationship-drawer-keyboard-*.png
 *   .cache/relationship-drawer-keyboard/report.json
 *   退出码：全部通过 0 / 有失败 1。
 *
 * 只读：不绑定 / 不解绑任何关系，不写 8788 的数据库。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = (process.env.BASE ?? "http://127.0.0.1:8788").replace(/\/$/, "");
const shotsDir = path.resolve(process.env.SHOTS_DIR ?? "shots");
const reportDir = path.resolve(
  process.env.REPORT_DIR ?? ".cache/relationship-drawer-keyboard",
);
const reportPath = path.join(reportDir, "report.json");
await mkdir(shotsDir, { recursive: true });
await mkdir(reportDir, { recursive: true });

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

/** 布局视口 402×874（iPhone 16 Pro 量级）。 */
const LAYOUT_WIDTH = 402;
const LAYOUT_HEIGHT = 874;
/** iOS 键盘最终把可视视口缩到 538 并整体下移 260。 */
const FINAL_HEIGHT = 538;
const FINAL_OFFSET = 260;
/** iOS 键盘上方原生 ↑↓✓ 表单辅助浮条占的高度：输入框必须再往上留这么多。 */
const NATIVE_ACCESSORY_BAR = 56;
/** 整段邀请语（微信里复制出来的真实形态）。 */
const INVITE_MESSAGE =
  "我在泡泡里给你留了一个位置——邀请码：GH34JK（24 小时内有效）";
const EXPECTED_CODE_FROM_MESSAGE = "GH34JK";

const shots = [];
const checks = [];
const notes = [];
const ignoredConsoleErrors = [];

const note = (message) => {
  notes.push(message);
  console.log(`  · ${message}`);
};

const check = (name, condition, detail) => {
  const pass = Boolean(condition);
  checks.push({ name, pass, detail: detail === undefined ? null : detail });
  if (pass) {
    console.log(`  ✔ ${name}`);
  } else {
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
  return pass;
};

const near = (actual, expected, tolerance = 3) =>
  Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;

const shot = async (page, name) => {
  const file = path.join(shotsDir, `relationship-drawer-keyboard-${name}.png`);
  shots.push(file);
  await page.screenshot({ path: file });
  return file;
};

/**
 * fake visualViewport：只覆写原型 getter，保留真正的 visualViewport 对象，
 * 这样 app 里 addEventListener("resize"/"scroll") 仍然有效（真机是原生派发的）。
 */
const installFakeVisualViewport = () => {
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
};

const isBenignConsoleError = (text, url) => {
  // favicon 404 之类静态资源缺失，与本次验收无关。
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  // 当前构建里客户端会请求礼物汇总接口，服务端没有该接口（404，既有无关问题）。
  if (/Failed to load resource/i.test(text) && /\/api\/gifts\/summary/.test(url)) {
    return true;
  }
  return false;
};

/** 读抽屉 / 输入框 / 面板相对「可视视口」的几何。 */
const geometry = (page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    const offsetTop = Math.round(vv.offsetTop ?? 0);
    const vvHeight = Math.round(vv.height ?? window.innerHeight);
    const q = (selector) => document.querySelector(selector);
    const box = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        layoutTop: Math.round(rect.top),
        layoutBottom: Math.round(rect.bottom),
        height: Math.round(rect.height),
        width: Math.round(rect.width),
        // 屏幕（可视视口）坐标：布局坐标减去可视视口平移量
        visualTop: Math.round(rect.top - offsetTop),
        visualBottom: Math.round(rect.bottom - offsetTop),
        position: style.position,
        overflowY: style.overflowY,
      };
    };
    const panel = q(".drawer .relationship-panel");
    const codeInput = q(".drawer .code-input");
    return {
      visualViewport: { height: vvHeight, offsetTop, layoutHeight: window.innerHeight },
      keyboardTopLayout: offsetTop + vvHeight,
      dataset: {
        keyboard: root.dataset.keyboard ?? null,
        shift: root.dataset.viewportShift ?? null,
        device: root.dataset.device ?? null,
        platform: root.dataset.platform ?? null,
        browser: root.dataset.browser ?? null,
        input: root.dataset.input ?? null,
      },
      appHeight: getComputedStyle(root).getPropertyValue("--app-height").trim(),
      appOffsetTop: getComputedStyle(root)
        .getPropertyValue("--app-offset-top")
        .trim(),
      activeClassName:
        document.activeElement?.className?.toString?.() ??
        document.activeElement?.tagName ??
        null,
      overlay: box(q(".drawer-overlay")),
      drawer: box(q(".drawer")),
      panel: panel
        ? {
            ...box(panel),
            scrollTop: Math.round(panel.scrollTop),
            scrollHeight: Math.round(panel.scrollHeight),
            clientHeight: Math.round(panel.clientHeight),
          }
        : null,
      inner: box(q(".drawer .couple-panel-inner")),
      codeInput: codeInput
        ? {
            ...box(codeInput),
            value: codeInput.value,
            maxLength: codeInput.maxLength,
            placeholder: codeInput.placeholder,
          }
        : null,
      inputCard: box(q(".drawer .bind-row")),
      panelText: (panel?.textContent ?? "").slice(0, 400),
    };
  });

let browser;
const startedAt = new Date().toISOString();
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: LAYOUT_WIDTH, height: LAYOUT_HEIGHT },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
    userAgent: UA,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.addInitScript(installFakeVisualViewport);

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push({ kind: "pageerror", text: error.message, url: "" }));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    const url = message.location?.()?.url ?? "";
    if (isBenignConsoleError(text, url)) {
      ignoredConsoleErrors.push({ text, url });
      return;
    }
    errors.push({ kind: "console", text, url });
  });

  const setVvp = async (height, offsetTop, scale = 1) => {
    await page.evaluate(
      ([h, o, s]) => window.__setVvp(h, o, s),
      [height, offsetTop, scale],
    );
    await page.waitForTimeout(180);
  };
  const clearVvp = async () => {
    await page.evaluate(() => window.__clearVvp());
    await page.waitForTimeout(320);
  };
  const blurActive = async () => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.waitForTimeout(120);
  };

  // -------------------------------------------------------------------------
  // 0. 登录 demo 账号 林一（13800000001），打开和陈默的单聊
  // -------------------------------------------------------------------------
  await page.goto(base, { waitUntil: "networkidle" });
  const demoLin = page.locator(".demo-account").filter({ hasText: "13800000001" });
  check(
    "登录页存在 demo 账号 林一（13800000001）",
    (await demoLin.count()) > 0,
    `count=${await demoLin.count()}`,
  );
  await demoLin.first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(900);
  check(
    "登录成功并进入会话列表",
    (await page.locator(".app-shell").count()) === 1 &&
      (await page.locator(".conversation").count()) > 0,
    `conversations=${await page.locator(".conversation").count()}`,
  );

  const chenConversation = page.locator(".conversation").filter({ hasText: "陈默" });
  check(
    "会话列表有「陈默」（未绑定单聊）",
    (await chenConversation.count()) > 0,
    `count=${await chenConversation.count()}`,
  );
  await chenConversation.first().click();
  await page.waitForSelector(".chat-head");
  await page.waitForTimeout(650);

  // -------------------------------------------------------------------------
  // 1. 打开「关系空间」抽屉
  // -------------------------------------------------------------------------
  await page.locator('.chat-head button[aria-label="更多"]').first().click();
  await page.waitForTimeout(300);
  const relationshipEntry = page.getByRole("button", { name: /关系空间/ });
  check(
    "聊天「更多」菜单里有「关系空间」入口",
    (await relationshipEntry.count()) > 0,
    `count=${await relationshipEntry.count()}`,
  );
  await relationshipEntry.first().click();
  await page.waitForSelector(".drawer-overlay", { state: "visible" });
  await page.waitForTimeout(600);
  await page.locator(".drawer .relationship-panel").waitFor({ state: "visible" });

  const opened = await geometry(page);
  check(
    "关系空间抽屉已打开（.drawer-overlay + .drawer + 面板可见）",
    Boolean(opened.overlay && opened.drawer && opened.panel),
    JSON.stringify({ overlay: opened.overlay, drawer: opened.drawer }),
  );
  check(
    "抽屉里存在邀请码输入框 .drawer .code-input",
    Boolean(opened.codeInput),
    JSON.stringify(opened.codeInput),
  );
  check(
    "未绑定单聊的抽屉显示「输入对方的邀请码」区块",
    /输入对方的邀请码/.test(opened.panelText),
    opened.panelText.slice(0, 120),
  );
  check(
    "抽屉遮罩是 position:fixed 层（键盘高度问题的根源）",
    opened.overlay?.position === "fixed",
    opened.overlay?.position,
  );

  // 选一个可用的关系模式（demo seed 里林一的情侣模式已被苏晚占用 → 情侣卡 disabled，
  // 这时按用户「选一个模式再绑定」的同一操作路径选第一个可用模式，并在报告里注明）。
  const coupleCard = page.locator('.drawer [data-testid="mode-card-couple"]');
  const firstEnabledCard = page
    .locator(".drawer .mode-card:not([disabled])")
    .first();
  let selectedModeTestId = null;
  const coupleDisabled =
    (await coupleCard.count()) > 0 && (await coupleCard.isDisabled());
  if (coupleDisabled) {
    note(
      "情侣模式卡已被「苏晚」占用（disabled），改按同一路径选择第一个可用模式；" +
        "本组断言只依赖「输入对方的邀请码」输入框，与模式无关。",
    );
    await firstEnabledCard.click();
  } else {
    await coupleCard.click();
  }
  await page.waitForTimeout(300);
  const selectedCard = page.locator(".drawer .mode-card.selected").first();
  if ((await selectedCard.count()) > 0) {
    selectedModeTestId = await selectedCard.getAttribute("data-testid");
  }
  check("已选中一个可用的关系模式（模式卡 selected）", Boolean(selectedModeTestId), selectedModeTestId);

  // 面板滚到底：没有键盘时输入框应该整个落在布局视口内
  await page.evaluate(() => {
    const panel = document.querySelector(".drawer .relationship-panel");
    if (panel) panel.scrollTop = panel.scrollHeight;
  });
  await page.waitForTimeout(350);
  const scrolled = await geometry(page);
  check(
    "面板可纵向滚动（内容高于抽屉）",
    scrolled.panel && scrolled.panel.scrollHeight > scrolled.panel.clientHeight,
    JSON.stringify({
      scrollHeight: scrolled.panel?.scrollHeight,
      clientHeight: scrolled.panel?.clientHeight,
    }),
  );
  check(
    "面板滚到底时输入框在可视区内（无键盘基线）",
    scrolled.codeInput &&
      scrolled.codeInput.visualTop >= 0 &&
      scrolled.codeInput.visualBottom <= LAYOUT_HEIGHT - 1,
    JSON.stringify(scrolled.codeInput),
  );
  await shot(page, "01-drawer-open");
  const geometryNormal = scrolled;

  // -------------------------------------------------------------------------
  // 2. 模拟 iOS 键盘（任务规定形态）：layout 874 不变，
  //    visualViewport 538 / offsetTop 260；两阶段（先平移、后缩高度）。
  //    输入框在聚焦后（真机 iOS 会自动把它滚上来）必须完整落在键盘上方，
  //    并给原生 ↑↓✓ 浮条留 ≥56px。
  // -------------------------------------------------------------------------
  const codeInput = page.locator(".drawer .code-input");
  await codeInput.focus();
  await page.waitForTimeout(180);
  check(
    "输入框已聚焦（.code-input 为 activeElement）",
    (await page.evaluate(() => document.activeElement?.className)) === "code-input",
    await page.evaluate(() => document.activeElement?.className ?? null),
  );

  // 2a. 第一阶段：可视视口只整体平移、高度还没缩到位
  await setVvp(800, 260);
  const phaseA = await geometry(page);
  check(
    "两阶段键盘动画：平移先出现时 data-viewport-shift=true",
    phaseA.dataset.shift === "true",
    JSON.stringify(phaseA.dataset),
  );
  check(
    "两阶段键盘动画：--app-height 先跟到 800px",
    near(parseFloat(phaseA.appHeight), 800, 2),
    phaseA.appHeight,
  );
  check(
    "两阶段键盘动画：中间帧抽屉遮罩已跟着收（不滞留在 874）",
    near(phaseA.overlay?.height, 800, 3) &&
      phaseA.overlay.visualBottom <= 800 + 2,
    JSON.stringify(phaseA.overlay),
  );

  // 2b. 最终态：538 / 260
  await setVvp(FINAL_HEIGHT, FINAL_OFFSET);
  await page.waitForTimeout(320);
  const k1 = await geometry(page);
  const keyboardTopK1 = FINAL_OFFSET + FINAL_HEIGHT; // 798（布局坐标）
  check(
    "键盘态 data-keyboard=open（可视视口 538）",
    k1.dataset.keyboard === "open",
    JSON.stringify(k1.dataset),
  );
  check(
    "键盘态 data-viewport-shift=true（offsetTop=260）",
    k1.dataset.shift === "true",
    JSON.stringify(k1.dataset),
  );
  check(
    "键盘态 --app-height=538px（可视高度已写入 CSS 变量）",
    near(parseFloat(k1.appHeight), FINAL_HEIGHT, 2),
    k1.appHeight,
  );
  check(
    `键盘态抽屉遮罩高度≈${FINAL_HEIGHT}（收口到可视视口，不再是布局视口 874）`,
    near(k1.overlay?.height, FINAL_HEIGHT, 3),
    JSON.stringify(k1.overlay),
  );
  check(
    "键盘态抽屉遮罩不越过键盘上沿（bottom ≤ offsetTop+538）",
    k1.overlay && k1.overlay.layoutBottom <= keyboardTopK1 + 1,
    JSON.stringify({
      overlayBottom: k1.overlay?.layoutBottom,
      keyboardTopLayout: keyboardTopK1,
    }),
  );
  check(
    `键盘态抽屉高度≈${FINAL_HEIGHT}`,
    near(k1.drawer?.height, FINAL_HEIGHT, 3),
    JSON.stringify(k1.drawer),
  );
  // 真机 iOS 在键盘弹出时会把聚焦的输入框滚进可视区。这里显式模拟「面板已经
  // 滚到最大可滚动位置」——用户截图里「面板滚到底也救不回来」的最优情况，
  // 再断言输入框是否还能完整落在键盘上方（给原生 ↑↓✓ 浮条留 56px）。
  await page.evaluate(() => {
    const panel = document.querySelector(".drawer .relationship-panel");
    if (panel) panel.scrollTop = panel.scrollHeight;
  });
  await page.waitForTimeout(300);
  const k1Scrolled = await geometry(page);
  check(
    "键盘态面板已滚到最大可滚动位置",
    k1Scrolled.panel &&
      Math.abs(
        k1Scrolled.panel.scrollTop -
          (k1Scrolled.panel.scrollHeight - k1Scrolled.panel.clientHeight),
      ) <= 2,
    JSON.stringify(k1Scrolled.panel),
  );
  check(
    "键盘态面板滚到底后输入框仍在面板可视范围内（可达、未被裁掉）",
    k1Scrolled.codeInput &&
      k1Scrolled.codeInput.layoutBottom <=
        (k1Scrolled.panel?.layoutBottom ?? 0) + 1 &&
      k1Scrolled.codeInput.layoutTop >= (k1Scrolled.panel?.layoutTop ?? 0) - 1,
    JSON.stringify({
      input: k1Scrolled.codeInput,
      panel: k1Scrolled.panel,
    }),
  );
  check(
    "键盘态输入框完整落在键盘上方，并为 iOS 原生 ↑↓✓ 浮条留 ≥56px（面板滚到底也救不回来）",
    k1Scrolled.codeInput &&
      k1Scrolled.codeInput.visualTop >= 0 &&
      k1Scrolled.codeInput.visualBottom <=
        FINAL_HEIGHT - NATIVE_ACCESSORY_BAR + 1,
    JSON.stringify({
      input: k1Scrolled.codeInput,
      panel: {
        scrollTop: k1Scrolled.panel?.scrollTop,
        clientHeight: k1Scrolled.panel?.clientHeight,
        scrollHeight: k1Scrolled.panel?.scrollHeight,
      },
      limitVisualBottom: FINAL_HEIGHT - NATIVE_ACCESSORY_BAR,
    }),
  );
  await shot(page, "02-keyboard-pan-offset260");

  // -------------------------------------------------------------------------
  // 3. 真机另一种（更常见的）键盘形态：offsetTop 不残留（=0），
  //    只缩 visualViewport 高度。此时 data-keyboard=open 但 data-viewport-shift=false，
  //    fixed 抽屉没有 transform 包含块可依 → 仍是布局视口整屏 874，输入框 bottom≈844
  //    落在键盘下面，这正是用户截图里的样子。
  // -------------------------------------------------------------------------
  await blurActive();
  await clearVvp();
  const restoredBeforeK2 = await geometry(page);
  check(
    "键盘收起后 data-keyboard 回到 closed",
    restoredBeforeK2.dataset.keyboard === "closed",
    JSON.stringify(restoredBeforeK2.dataset),
  );
  await codeInput.focus();
  await page.waitForTimeout(180);
  await setVvp(FINAL_HEIGHT, 0);
  await page.waitForTimeout(320);
  const k2 = await geometry(page);
  const keyboardTopK2 = 0 + FINAL_HEIGHT; // 538（布局坐标）
  check(
    "offsetTop=0 键盘态 data-keyboard=open（真机常见形态）",
    k2.dataset.keyboard === "open",
    JSON.stringify(k2.dataset),
  );
  check(
    "offsetTop=0 键盘态抽屉遮罩不整屏（高度≈538，不再 874）",
    near(k2.overlay?.height, FINAL_HEIGHT, 3),
    JSON.stringify({
      overlay: k2.overlay,
      dataset: k2.dataset,
    }),
  );
  check(
    "offsetTop=0 键盘态抽屉遮罩不越过键盘上沿（bottom ≤ 0+538）",
    k2.overlay && k2.overlay.layoutBottom <= keyboardTopK2 + 1,
    JSON.stringify({
      overlayBottom: k2.overlay?.layoutBottom,
      keyboardTopLayout: keyboardTopK2,
    }),
  );
  check(
    `offsetTop=0 键盘态抽屉高度≈${FINAL_HEIGHT}`,
    near(k2.drawer?.height, FINAL_HEIGHT, 3),
    JSON.stringify(k2.drawer),
  );
  // 同 K1：模拟真机 iOS 把输入框滚进可视区 → 面板滚到最大可滚动位置后再量。
  await page.evaluate(() => {
    const panel = document.querySelector(".drawer .relationship-panel");
    if (panel) panel.scrollTop = panel.scrollHeight;
  });
  await page.waitForTimeout(300);
  const k2Scrolled = await geometry(page);
  check(
    "offsetTop=0 键盘态面板已滚到最大可滚动位置",
    k2Scrolled.panel &&
      Math.abs(
        k2Scrolled.panel.scrollTop -
          (k2Scrolled.panel.scrollHeight - k2Scrolled.panel.clientHeight),
      ) <= 2,
    JSON.stringify(k2Scrolled.panel),
  );
  check(
    "offsetTop=0 键盘态面板滚到底后输入框仍在面板可视范围内（可达、未被裁掉）",
    k2Scrolled.codeInput &&
      k2Scrolled.codeInput.layoutBottom <=
        (k2Scrolled.panel?.layoutBottom ?? 0) + 1 &&
      k2Scrolled.codeInput.layoutTop >= (k2Scrolled.panel?.layoutTop ?? 0) - 1,
    JSON.stringify({
      input: k2Scrolled.codeInput,
      panel: k2Scrolled.panel,
    }),
  );
  check(
    "offsetTop=0 键盘态输入框完整落在键盘上方，并留 ≥56px 浮条空间",
    k2Scrolled.codeInput &&
      k2Scrolled.codeInput.visualTop >= 0 &&
      k2Scrolled.codeInput.visualBottom <=
        FINAL_HEIGHT - NATIVE_ACCESSORY_BAR + 1,
    JSON.stringify({
      input: k2Scrolled.codeInput,
      limitVisualBottom: FINAL_HEIGHT - NATIVE_ACCESSORY_BAR,
    }),
  );
  await shot(page, "03-keyboard-offset0");

  // -------------------------------------------------------------------------
  // 4. 收起键盘：抽屉应该恢复整屏（874），输入框回到可视区内
  // -------------------------------------------------------------------------
  await blurActive();
  await clearVvp();
  await page.waitForTimeout(320);
  const restored = await geometry(page);
  check(
    "收键盘后 data-keyboard=closed、data-viewport-shift=false",
    restored.dataset.keyboard === "closed" && restored.dataset.shift === "false",
    JSON.stringify(restored.dataset),
  );
  check(
    "收键盘后抽屉遮罩恢复布局视口高度（≈874）",
    near(restored.overlay?.height, LAYOUT_HEIGHT, 3) &&
      near(restored.overlay?.visualTop, 0, 3),
    JSON.stringify(restored.overlay),
  );
  check(
    "收键盘后 --app-height 恢复 874px",
    near(parseFloat(restored.appHeight), LAYOUT_HEIGHT, 2),
    restored.appHeight,
  );
  check(
    "收键盘后输入框回到可视区内",
    restored.codeInput &&
      restored.codeInput.visualTop >= 0 &&
      restored.codeInput.visualBottom <= LAYOUT_HEIGHT - 1,
    JSON.stringify(restored.codeInput),
  );
  await shot(page, "04-keyboard-closed");

  // -------------------------------------------------------------------------
  // 5. 粘贴邀请码
  //    5a. 整段邀请语 → 期望只提取出 GH34JK（当前被 slice(0,6) 截成前 6 个汉字 → 失败）
  //    5b. 纯码 AB12CD → 必须正常（防止修复把正常路径弄坏）
  // -------------------------------------------------------------------------
  await page.evaluate(() => {
    const panel = document.querySelector(".drawer .relationship-panel");
    if (panel) panel.scrollTop = panel.scrollHeight;
  });
  await page.waitForTimeout(250);

  const writeClipboard = async (text) => {
    await page.evaluate(async (value) => {
      await navigator.clipboard.writeText(value);
    }, text);
    await page.waitForTimeout(120);
    return page.evaluate(() => navigator.clipboard.readText());
  };

  const pasteIntoCodeInput = async (text) => {
    const readBack = await writeClipboard(text);
    check(
      `剪贴板已写入（readback 一致）：${text === INVITE_MESSAGE ? "整段邀请语" : text}`,
      readBack === text,
      JSON.stringify(readBack),
    );
    await codeInput.fill("");
    await codeInput.click({ force: true });
    await page.waitForTimeout(120);
    await page.keyboard.press("Meta+V");
    await page.waitForTimeout(350);
    return page.evaluate(
      () => document.querySelector(".drawer .code-input")?.value ?? null,
    );
  };

  const pasteFullValue = await pasteIntoCodeInput(INVITE_MESSAGE);
  check(
    `粘贴整段邀请语后只保留邀请码 ${EXPECTED_CODE_FROM_MESSAGE}（当前会截成前 6 个汉字）`,
    pasteFullValue === EXPECTED_CODE_FROM_MESSAGE,
    JSON.stringify({
      actual: pasteFullValue,
      expected: EXPECTED_CODE_FROM_MESSAGE,
    }),
  );
  await shot(page, "05-paste-invite-message");

  const pastePureValue = await pasteIntoCodeInput("AB12CD");
  check(
    "粘贴纯邀请码 AB12CD 正常（正常路径不能被修复弄坏）",
    pastePureValue === "AB12CD",
    JSON.stringify({ actual: pastePureValue, expected: "AB12CD" }),
  );
  await shot(page, "06-paste-pure-code");

  // -------------------------------------------------------------------------
  // 6. 全程 0 pageerror / 非白名单 console.error
  // -------------------------------------------------------------------------
  check(
    "全程 0 pageerror",
    errors.filter((item) => item.kind === "pageerror").length === 0,
    errors
      .filter((item) => item.kind === "pageerror")
      .slice(0, 3)
      .map((item) => item.text)
      .join(" | "),
  );
  check(
    "全程无非白名单 console.error（favicon / 既有无关 404 已白名单）",
    errors.filter((item) => item.kind === "console").length === 0,
    errors
      .filter((item) => item.kind === "console")
      .slice(0, 3)
      .map((item) => `${item.text} @ ${item.url}`)
      .join(" | "),
  );

  // -------------------------------------------------------------------------
  // 7. 结构化报告
  // -------------------------------------------------------------------------
  const failed = checks.filter((item) => !item.pass);
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        script: "scripts/test-relationship-drawer-keyboard.mjs",
        base,
        startedAt,
        finishedAt: new Date().toISOString(),
        viewport: {
          layoutWidth: LAYOUT_WIDTH,
          layoutHeight: LAYOUT_HEIGHT,
          keyboardVisualHeight: FINAL_HEIGHT,
          keyboardOffsetTop: FINAL_OFFSET,
          nativeAccessoryBar: NATIVE_ACCESSORY_BAR,
          userAgent: UA,
        },
        result: {
          total: checks.length,
          passed: checks.length - failed.length,
          failed: failed.length,
          green: failed.length === 0,
        },
        checks,
        failedChecks: failed,
        geometry: {
          normal: geometryNormal,
          keyboardPhaseA: phaseA,
          keyboardPanOffset260: k1Scrolled,
          keyboardPanOffset260BeforeScroll: k1,
          keyboardOffset0: k2Scrolled,
          keyboardOffset0BeforeScroll: k2,
          restoredAfterKeyboard: restored,
        },
        selectedModeTestId,
        inviteMessage: INVITE_MESSAGE,
        pasteResults: {
          fullMessage: pasteFullValue,
          pureCode: pastePureValue,
        },
        screenshots: shots,
        consoleErrors: errors,
        ignoredConsoleErrors,
        notes,
      },
      null,
      2,
    ),
  );
  console.log(
    `\n${checks.length - failed.length}/${checks.length} 项通过，${failed.length} 项失败`,
  );
  console.log(`报告：${reportPath}`);
  if (failed.length) {
    for (const item of failed) {
      console.error(`✗ ${item.name}${item.detail ? ` — ${item.detail}` : ""}`);
    }
    process.exitCode = 1;
  } else {
    console.log("关系空间抽屉 · 键盘 · 粘贴邀请码 回归通过 ✅");
    process.exitCode = 0;
  }
} catch (error) {
  // 脚本自身/环境异常也要给出结构化失败，而不是裸崩溃。
  check("脚本执行未中断（无未捕获异常）", false, String(error?.stack ?? error));
  const failed = checks.filter((item) => !item.pass);
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        script: "scripts/test-relationship-drawer-keyboard.mjs",
        base,
        startedAt,
        finishedAt: new Date().toISOString(),
        result: {
          total: checks.length,
          passed: checks.length - failed.length,
          failed: failed.length,
          green: false,
        },
        checks,
        screenshots: shots,
        ignoredConsoleErrors,
        notes,
        fatalError: String(error?.stack ?? error),
      },
      null,
      2,
    ),
  );
  console.error(`\n脚本执行失败：${error?.stack ?? error}`);
  console.error(`报告：${reportPath}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
}
