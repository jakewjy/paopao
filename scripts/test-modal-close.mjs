/**
 * 弹窗关闭按钮回归（提醒中心右上角 ×）。
 *
 * 背景（用户报障）：Safari Web App 里点提醒中心右上角 × 没反应，只有点空白才能退出。
 * 根因：× 只依赖 click（按下→抬起必须都落在按钮上，且不被浏览器丢），
 * 而点空白走的是遮罩 mousedown；Safari Web App / 窗口激活首击等场景会把 click
 * 丢掉时，遮罩照常能关、× 看起来就「点不动」。
 * 修复：× 按下（pointerdown）就关，和遮罩一个手势语义；键盘仍走 click。
 *
 * 断言（共 26 条）：
 *  1. 真实鼠标点击 × 关闭；
 *  2. 只派发 pointerdown（模拟 click 被丢）也能关闭；
 *  3. 键盘 Enter 激活 × 关闭（无 pointerdown，走 click）；
 *  4. 点遮罩空白关闭，且不把 click 穿透到下层会话 / 按钮；
 *  5. Esc 关闭；
 *  6. 弹窗内部按钮（页签）正常工作，不会被误关；
 *  7. 关闭后 700ms 内弹窗不会自己重新打开，关 × 不漏 click 到 document；
 *  8. 设置弹窗（共用 Modal）点 × 也能关；
 *  9. 右键点 × 不关闭；从卡片拖到遮罩松手不关闭；右键点遮罩空白不关闭；
 * 10. 右键遮罩后键盘 Enter 激活弹窗内页签不误关、页签能切；
 * 11. 遮罩按下后拖进卡片松手不关闭；
 * 12. 桌面 1470×918 深色（用户环境）与手机 390×844 单栏都通过。
 *
 * 用法：
 *   pnpm dev（或先起一个 8788 的 dev 服务，演示账号 13800000001 / 验证码 123456）
 *   node scripts/test-modal-close.mjs
 *   BASE_URL=http://127.0.0.1:8788 node scripts/test-modal-close.mjs
 */
import { chromium } from "playwright";

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:8788";
const SHOTS = process.env.SHOT_DIR ?? "dsh-scratchpad/modal-close-fix";
const PHONE = process.env.PHONE ?? "13800000001";

const failures = [];
const errors = [];
let checks = 0;
function check(condition, message) {
  checks += 1;
  if (!condition) failures.push(message);
}

const browser = await chromium.launch({ headless: true });

async function login(viewport, { dark = false, mobile = false } = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    colorScheme: dark ? "dark" : "light",
    hasTouch: mobile,
    isMobile: mobile,
  });
  if (dark) {
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("paopao-appearance", "dark");
      } catch {}
    });
  }
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // 静态资源的 404（图标 / 表情 CDN 等）与关闭按钮回归无关，不当失败。
    const url = message.location()?.url ?? "";
    if (/\b404\b/.test(message.text()) && url) return;
    errors.push(`console: ${message.text()}`);
  });
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(800);
  const demo = page.locator(".demo-account", { hasText: PHONE });
  if (await demo.count()) {
    await demo.first().click();
  } else {
    await page.getByRole("button", { name: /用验证码登录/ }).click();
    await page.locator('input[inputmode="tel"]').fill(PHONE);
    await page.locator('input[inputmode="numeric"]').fill("123456");
    await page.locator("button.auth-submit").click();
  }
  await page.waitForSelector(".app-shell", { timeout: 30000 });
  await page.waitForTimeout(900);
  return { context, page };
}

async function openCenter(page) {
  // 上一场景若断言失败（弹窗没关掉），先点遮罩收尾，避免后续场景被遮罩挡住。
  if (await isOpen(page)) {
    await page.mouse.click(40, 300);
    await waitClosed(page);
  }
  await page.locator(".reminder-bell").click();
  await page.waitForSelector(".reminder-center", { timeout: 15000 });
  await page.waitForTimeout(700);
}

async function isOpen(page) {
  return (await page.locator(".reminder-center").count()) > 0;
}

async function waitClosed(page, timeout = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (!(await isOpen(page))) return true;
    await page.waitForTimeout(80);
  }
  return false;
}

const closeButton = (page) =>
  page.locator('.modal-card .icon-btn[aria-label="关闭"]');

async function runDesktopSuite() {
  const { context, page } = await login({ width: 1470, height: 918 }, { dark: true });
  await page.screenshot({ path: `${SHOTS}/00-shell-dark.png` });

  // 1. 真实鼠标点击 ×
  await openCenter(page);
  await closeButton(page).click();
  check(await waitClosed(page), "真实点击 × 后弹窗应关闭");

  // 2. 只派发 pointerdown（模拟 Safari 把 click 丢掉）
  await openCenter(page);
  await page.evaluate(() => {
    const button = document.querySelector(
      '.modal-card .icon-btn[aria-label="关闭"]',
    );
    button.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        isPrimary: true,
        pointerType: "mouse",
      }),
    );
  });
  check(await waitClosed(page), "只有 pointerdown（click 被丢）时 × 也应关闭");

  // 3. 键盘 Enter 激活 ×（无 pointerdown，走 click）
  await openCenter(page);
  await closeButton(page).focus();
  const focused = await page.evaluate(
    () =>
      document.activeElement ===
      document.querySelector('.modal-card .icon-btn[aria-label="关闭"]'),
  );
  check(focused, "× 应能获得键盘焦点");
  await page.keyboard.press("Enter");
  check(await waitClosed(page), "键盘 Enter 激活 × 后弹窗应关闭");

  // 4. 点遮罩空白（并且不能把 click 穿透到下面的会话 / 按钮）
  await openCenter(page);
  await page.evaluate(() => {
    window.__blankProbe = [];
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target;
        window.__blankProbe.push({
          tag: target?.tagName ?? "",
          cls:
            typeof target?.className === "string"
              ? target.className
              : String(target?.getAttribute?.("class") ?? ""),
        });
      },
      false,
    );
  });
  await page.mouse.click(40, 300);
  check(await waitClosed(page), "点击遮罩空白后弹窗应关闭");
  await page.waitForTimeout(300);
  const blankStray = (
    await page.evaluate(() => window.__blankProbe ?? [])
  ).filter((item) => !String(item.cls).includes("modal-overlay"));
  check(
    blankStray.length === 0,
    `点空白关闭不应把 click 穿透到下层界面，实际：${JSON.stringify(blankStray)}`,
  );

  // 5. Esc
  await openCenter(page);
  await page.keyboard.press("Escape");
  check(await waitClosed(page), "Esc 后弹窗应关闭");

  // 6. 弹窗内部按钮正常（切页签不误关）
  await openCenter(page);
  await page.getByRole("tab", { name: /我的提醒/ }).click();
  await page.waitForTimeout(500);
  const tabActive = await page.evaluate(() => {
    const tab = Array.from(document.querySelectorAll(".reminder-tab")).find(
      (element) => element.textContent?.includes("我的提醒"),
    );
    return tab?.getAttribute("aria-selected") === "true";
  });
  check(tabActive, "点「我的提醒」页签应切换内容");
  check(await isOpen(page), "点弹窗内部按钮不应把弹窗关掉");
  await page.screenshot({ path: `${SHOTS}/01-tab-switched-dark.png` });

  // 7. 点 × 关闭后 600ms 内不能被重新打开
  await page.evaluate(() => {
    window.__clickProbe = [];
    // 冒泡阶段：如果点击穿透到弹窗下面的界面，会一路冒泡到 document；
    // 修复后 window 捕获阶段的「吃掉一次 click」会先把它拦下。
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target;
        window.__clickProbe.push({
          tag: target?.tagName ?? "",
          cls:
            typeof target?.className === "string"
              ? target.className
              : String(target?.getAttribute?.("class") ?? ""),
          connected: Boolean(target?.isConnected),
        });
      },
      false,
    );
  });
  await closeButton(page).click();
  check(await waitClosed(page), "点 × 后弹窗应关闭（点击穿透探针场景）");
  await page.waitForTimeout(700);
  check(!(await isOpen(page)), "关闭后 700ms 内弹窗不应自己重新打开");
  const strayClicks = await page.evaluate(() => window.__clickProbe ?? []);
  check(
    strayClicks.length === 0,
    `关 × 不应把 click 穿透到弹窗下面的元素，实际：${JSON.stringify(strayClicks)}`,
  );

  await page.screenshot({ path: `${SHOTS}/02-closed-dark.png` });

  // 8. 其它弹窗（设置）共用同一个 Modal，× 同样要能关
  const modifier = process.platform === "darwin" ? "Meta" : "Control";
  await page.keyboard.press(`${modifier}+,`);
  await page
    .locator(".modal-overlay")
    .filter({ hasText: "设置" })
    .waitFor({ state: "visible", timeout: 6000 });
  check(
    (await page.locator('.modal-card .icon-btn[aria-label="关闭"]').count()) > 0,
    "设置弹窗应有右上角关闭按钮",
  );
  await page.locator('.modal-card .icon-btn[aria-label="关闭"]').last().click();
  let settingsClosed = false;
  const settingsStarted = Date.now();
  while (Date.now() - settingsStarted < 3000) {
    if ((await page.locator(".modal-overlay").count()) === 0) {
      settingsClosed = true;
      break;
    }
    await page.waitForTimeout(80);
  }
  check(settingsClosed, "设置弹窗点 × 后应关闭");

  // 9. 边界：右键点 × 不关闭；从卡片里拖到遮罩上松手不应误关
  await openCenter(page);
  const xBox = await closeButton(page).boundingBox();
  await page.mouse.click(xBox.x + xBox.width / 2, xBox.y + xBox.height / 2, {
    button: "right",
  });
  await page.waitForTimeout(500);
  check(await isOpen(page), "右键点 × 不应关闭弹窗");
  const cardBox = await page.locator(".modal-card").boundingBox();
  await page.mouse.move(
    cardBox.x + cardBox.width / 2,
    cardBox.y + cardBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(40, 300, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  check(await isOpen(page), "从弹窗里拖到遮罩上松手不应关闭弹窗");
  await page.keyboard.press("Escape");
  check(await waitClosed(page), "Esc 收尾关闭");

  // 10. 遮罩右键按下后，键盘激活弹窗内按钮不应误关（overlayPressRef 残留回归）
  await openCenter(page);
  await page.mouse.click(40, 300, { button: "right" });
  await page.waitForTimeout(300);
  const rightClickKeepsOpen = await isOpen(page);
  check(rightClickKeepsOpen, "右键点遮罩空白不应关闭弹窗");
  // 修复前的构建右键也会关；重新打开继续验证后面的「键盘激活不误关」。
  if (!rightClickKeepsOpen) await openCenter(page);
  await page.getByRole("tab", { name: /我的提醒/ }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check(await isOpen(page), "右键遮罩后键盘激活页签不应误关弹窗");
  const keyboardTabSwitched = await page.evaluate(() => {
    const tab = Array.from(document.querySelectorAll(".reminder-tab")).find(
      (element) => element.textContent?.includes("我的提醒"),
    );
    return tab?.getAttribute("aria-selected") === "true";
  });
  check(keyboardTabSwitched, "键盘激活页签应正常切换内容");

  // 11. 遮罩按下后拖进卡片再松手：不算点空白，不应关闭
  await page.mouse.move(40, 300);
  await page.mouse.down();
  await page.waitForTimeout(120);
  // 修复前的构建在 mousedown 那一下就关掉弹窗了（没有卡片可拖），这里要能继续跑完。
  const dragCardBox = await page
    .locator(".modal-card")
    .boundingBox()
    .catch(() => null);
  if (dragCardBox) {
    await page.mouse.move(
      dragCardBox.x + dragCardBox.width / 2,
      dragCardBox.y + dragCardBox.height / 2,
      { steps: 8 },
    );
  }
  await page.mouse.up();
  await page.waitForTimeout(400);
  check(await isOpen(page), "遮罩按下后拖进卡片松手不应关闭弹窗");
  await page.keyboard.press("Escape");
  check(await waitClosed(page), "Esc 收尾关闭");

  await context.close();
}

async function runMobileSuite() {
  const { context, page } = await login({ width: 390, height: 844 }, { mobile: true });
  await openCenter(page);
  check(await isOpen(page), "手机端应能打开提醒中心");
  await page.screenshot({ path: `${SHOTS}/03-mobile-open.png` });

  // 手机上 × 同样要能点（底部抽屉态先做收起动画再关闭）
  await closeButton(page).click();
  check(await waitClosed(page, 4000), "手机端点击 × 后弹窗应关闭");

  // 只有 pointerdown 也要关
  await openCenter(page);
  await page.evaluate(() => {
    const button = document.querySelector(
      '.modal-card .icon-btn[aria-label="关闭"]',
    );
    button.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        isPrimary: true,
        pointerType: "touch",
      }),
    );
  });
  check(await waitClosed(page, 4000), "手机端只有 pointerdown 时 × 也应关闭");
  await page.screenshot({ path: `${SHOTS}/04-mobile-closed.png` });
  await context.close();
}

try {
  await runDesktopSuite();
  await runMobileSuite();
} finally {
  await browser.close();
}

check(errors.length === 0, `页面报错：${errors.join(" | ")}`);
console.log(JSON.stringify({ checks, failures }, null, 2));
if (failures.length) {
  console.error(`✗ ${failures.length}/${checks} 条断言失败`);
  for (const failure of failures) console.error("  - " + failure);
  process.exit(1);
}
console.log(`✓ ${checks}/${checks} 通过`);
