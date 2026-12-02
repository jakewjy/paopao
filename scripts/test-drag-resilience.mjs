import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";

/**
 * 拖拽照片「发送卡住」的端到端回归。
 *
 * 背景（2026-11-11）：公网实例上拖照片进聊天 → 点「发送」后待发送区一直停在
 * 「发送中…」，40 秒以上没有任何进度，用户没办法重试或取消。原因是：
 *  1. 上传用的是不带超时的 fetch：隧道/弱网一卡住，await 永远不返回；
 *  2. 待发送区只有「发送中…」，没有进度、没有耗时、没有取消按钮；
 *  3. 深色模式下待发送区是硬编码白底，文字几乎看不见。
 *
 * 本脚本覆盖：
 *  1. 上传请求卡死 → 空闲超时（20s）后自动恢复：按钮回到「发送», 条目标红可重试,
 *     toast 提示超时，随后重试能真正发出去；
 *  2. 发送中「取消」→ 5 秒内恢复，条目不标红，取消后重试成功；
 *  3. 发送中能看到进度/耗时，并且有取消按钮；
 *  4. 深色模式下待发送区和拖拽遮罩都是深色底、浅色字（不再白底隐身）；
 *  5. 正常拖拽 → 确认发送 → 对方实时收到，回归主链路。
 *
 * 建议用独立数据库起一个全新服务（避免污染 .data/paopao.db）：
 *   rm -f .data/drag-resilience-test.db*
 *   STATIC_DIR=dist PORT=18896 DB_PATH=.data/drag-resilience-test.db node server/src/index.ts
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:18896 node scripts/test-drag-resilience.mjs
 *
 * 默认 BASE_URL 为 http://127.0.0.1:8787，与其它浏览器测试一致。
 */

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const SHOTS = path.join(process.cwd(), "shots");
const MEDIA_ROUTE = /\/api\/conversations\/[^/]+\/media/;
const IDLE_TIMEOUT_MS = 20_000;

const SELECTOR = {
  chat: '[data-testid="chat"]',
  overlay: '[data-testid="drop-overlay"]',
  tray: '[data-testid="photo-draft"]',
  photoItem: '[data-testid="photo-draft-item"]',
  send: '[data-testid="photo-draft-send"]',
  cancel: '[data-testid="photo-draft-cancel"]',
  title: ".photo-draft-title",
  hint: ".photo-draft-hint",
  toast: ".toast",
  imageMessage: ".image-message",
};

const shots = [];
const groups = [];
const errors = [];
const browser = await chromium.launch({ headless: true });

function shotPath(name) {
  const target = path.join(SHOTS, `drag-resilience-${name}.png`);
  shots.push(`shots/drag-resilience-${name}.png`);
  return target;
}

function startGroup(id, name) {
  const group = { id, name, ok: false };
  groups.push(group);
  return group;
}

async function makePage(name, label, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 960 },
  });
  if (options.dark) {
    // 在页面脚本执行前写好外观，避免首屏闪一下再切深色。
    await context.addInitScript(() => {
      window.localStorage.setItem("paopao-appearance", "dark");
    });
  }
  const page = await context.newPage();
  page.on("pageerror", (error) =>
    errors.push(`pageerror ${label}: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console ${label}: ${message.text()}`);
    }
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator(".demo-account", { hasText: name }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(900);
  return { context, page };
}

async function openChat(page, peer) {
  await page
    .locator(".conversation", {
      has: page.locator(".conversation-name", {
        hasText: new RegExp(`^${peer}$`),
      }),
    })
    .first()
    .click();
  await page.waitForTimeout(700);
}

/** 在页面里造一张真实 PNG，派发 drop；返回照片名字方便断言。 */
async function dropPhoto(page, name = "卡住测试.png") {
  await page.evaluate(async ({ name }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 400;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, 640, 400);
    gradient.addColorStop(0, "#2b6cb0");
    gradient.addColorStop(1, "#e0527a");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 640, 400);
    context.fillStyle = "rgba(255,255,255,.94)";
    context.font = "700 34px sans-serif";
    context.fillText(name, 60, 210);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([blob], name, { type: "image/png" }));
    window.__dragResilienceDT = dataTransfer;
    const chat = document.querySelector('[data-testid="chat"]');
    for (const type of ["dragenter", "dragover"]) {
      chat.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
      );
    }
    chat.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
    );
  }, { name });
}

async function waitForTray(page, count = 1) {
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll('[data-testid="photo-draft-item"]').length ===
      expected,
    count,
    { timeout: 15000 },
  );
  // 照片准备（解码 / 压缩）完成后确认按钮才可用。
  await page.waitForFunction(
    () => {
      const button = document.querySelector('[data-testid="photo-draft-send"]');
      return Boolean(button && !button.disabled);
    },
    null,
    { timeout: 20000 },
  );
}

async function waitForTrayGone(page, timeout = 30000) {
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="photo-draft"]'),
    null,
    { timeout },
  );
}

async function waitForToast(page, pattern, timeout = 10000) {
  await page.waitForFunction(
    (source) => {
      const toasts = Array.from(document.querySelectorAll(".toast"));
      return toasts.some((toast) =>
        new RegExp(source).test(toast.textContent ?? ""),
      );
    },
    pattern.source,
    { timeout },
  );
  return page.evaluate((source) => {
    const toasts = Array.from(document.querySelectorAll(".toast"));
    const hit = toasts.find((toast) =>
      new RegExp(source).test(toast.textContent ?? ""),
    );
    return (hit?.textContent ?? "").trim();
  }, pattern.source);
}

async function sendState(page) {
  return page.evaluate(() => {
    const tray = document.querySelector('[data-testid="photo-draft"]');
    const button = document.querySelector('[data-testid="photo-draft-send"]');
    const cancel = document.querySelector('[data-testid="photo-draft-cancel"]');
    return {
      trayVisible: Boolean(tray),
      title: (document.querySelector(".photo-draft-title")?.textContent ?? "")
        .trim(),
      hint: (document.querySelector(".photo-draft-hint")?.textContent ?? "")
        .trim(),
      sendText: (button?.textContent ?? "").trim(),
      sendDisabled: button ? button.disabled : null,
      cancelVisible: Boolean(cancel),
      errorItems: document.querySelectorAll(
        '[data-testid="photo-draft-item"].error',
      ).length,
      spinnerItems: document.querySelectorAll(".photo-draft-spinner").length,
    };
  });
}

async function counts(page) {
  return page.evaluate(() => ({
    imageMessages: document.querySelectorAll(".image-message").length,
  }));
}

/**
 * 把上传请求挂起，模拟「隧道/弱网卡死」。
 *
 * route 不 resolve 的话 Playwright 会一直 hold 住请求；这里用一个闸门
 * 让测试能主动放行或放弃，避免 handler 挂到页面关闭以后。
 */
async function stallUploads(page) {
  const pending = [];
  const handler = async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue().catch(() => {});
      return;
    }
    await new Promise((resolve) => {
      pending.push({ route, release: resolve });
    });
    // 请求可能已经被 XHR.abort() 取消，continue 失败是预期内的。
    await route.continue().catch(() => {});
  };
  await page.route(MEDIA_ROUTE, handler);
  return {
    pendingCount: () => pending.length,
    /** 放行所有挂起的上传（用于「超时后重试成功」这类场景）。 */
    async releaseAll() {
      for (const item of pending.splice(0)) item.release();
      await page.waitForTimeout(120);
    },
    /** 卸载拦截；挂起的请求直接取消。 */
    async uninstall() {
      await page.unroute(MEDIA_ROUTE, handler);
      for (const item of pending.splice(0)) item.release();
      await page.waitForTimeout(120);
    },
  };
}

try {
  const a = await makePage("林一", "A-林一");
  const b = await makePage("苏晚", "B-苏晚");
  await openChat(a.page, "苏晚");
  await openChat(b.page, "林一");
  await a.page.screenshot({ path: shotPath("00-chat-light") });

  // ---------------------------------------------------------------------
  // 1) 上传卡死 → 空闲超时后自动恢复 → 重试成功
  // ---------------------------------------------------------------------
  const group1 = startGroup(1, "上传卡死 → 空闲超时恢复 → 重试成功");
  const stalled = await stallUploads(a.page);
  await dropPhoto(a.page, "超时测试.png");
  await waitForTray(a.page, 1);
  await a.page.locator(SELECTOR.send).first().click();
  await a.page.waitForFunction(
    () =>
      Boolean(
        document.querySelector('[data-testid="photo-draft-send"]')?.disabled,
      ),
    null,
    { timeout: 5000 },
  );
  const sending = await sendState(a.page);
  assert.match(sending.title, /正在发送/, `发送中标题异常：${sending.title}`);
  assert.equal(sending.cancelVisible, true, "发送中没有「取消」按钮");
  await a.page.screenshot({ path: shotPath("01-sending") });

  // 空闲超时（20s）后应该自己恢复，不再无限停在「发送中…」。
  await a.page.waitForFunction(
    () =>
      !document.querySelector('[data-testid="photo-draft-cancel"]') &&
      Boolean(document.querySelector('[data-testid="photo-draft"]')),
    null,
    { timeout: IDLE_TIMEOUT_MS + 25_000 },
  );
  const recovered = await sendState(a.page);
  assert.equal(recovered.cancelVisible, false, "超时后仍然显示取消按钮");
  assert.equal(recovered.sendDisabled, false, "超时后确认按钮仍然禁用");
  assert.match(
    recovered.hint,
    /上次发送失败|\d+ 张照片上次发送失败/,
    `超时后没有失败提示：${recovered.hint}`,
  );
  assert.equal(recovered.errorItems, 1, "超时后失败照片没有标红");
  const timeoutToast = await waitForToast(a.page, /上传超时|网络卡住/);
  await a.page.screenshot({ path: shotPath("02-timeout-recovered") });
  assert.equal(
    await a.page.locator(SELECTOR.imageMessage).count(),
    0,
    "超时的照片不应该出现在聊天里",
  );

  // 重试：放行上传后应该真的发出去，并且对方实时收到。
  await stalled.uninstall();
  const bBefore = await counts(b.page);
  await a.page.locator(SELECTOR.send).first().click();
  await waitForTrayGone(a.page);
  await b.page.waitForFunction(
    (expected) =>
      document.querySelectorAll(".image-message").length >= expected,
    bBefore.imageMessages + 1,
    { timeout: 20000 },
  );
  await a.page.waitForFunction(
    () => document.querySelectorAll(".image-message").length >= 1,
    null,
    { timeout: 20000 },
  );
  group1.ok = true;
  group1.details = {
    sendingTitle: sending.title,
    recoveredHint: recovered.hint,
    timeoutToast: timeoutToast.trim(),
    retried: true,
  };

  // ---------------------------------------------------------------------
  // 2) 发送中「取消」→ 立即恢复、不标红、可重试
  // ---------------------------------------------------------------------
  const group2 = startGroup(2, "发送中取消 → 立刻恢复 → 重试成功");
  const stalled2 = await stallUploads(a.page);
  await dropPhoto(a.page, "取消测试.png");
  await waitForTray(a.page, 1);
  await a.page.locator(SELECTOR.send).first().click();
  await a.page.waitForSelector(SELECTOR.cancel, { timeout: 5000 });
  const cancelStartedAt = Date.now();
  await a.page.locator(SELECTOR.cancel).click();
  await a.page.waitForFunction(
    () => !document.querySelector('[data-testid="photo-draft-cancel"]'),
    null,
    { timeout: 6000 },
  );
  const cancelElapsed = Date.now() - cancelStartedAt;
  assert.ok(cancelElapsed < 6000, `取消后恢复太慢：${cancelElapsed}ms`);
  const cancelled = await sendState(a.page);
  assert.equal(cancelled.sendDisabled, false, "取消后确认按钮仍然禁用");
  assert.equal(cancelled.errorItems, 0, "取消发送后不应该把照片标红");
  assert.match(cancelled.title, /1 张照片待发送/, `取消后标题异常：${cancelled.title}`);
  const cancelToast = await waitForToast(a.page, /已取消发送/);
  await a.page.screenshot({ path: shotPath("03-cancelled") });

  await stalled2.uninstall();
  const bBefore2 = await counts(b.page);
  await a.page.locator(SELECTOR.send).first().click();
  await waitForTrayGone(a.page);
  await b.page.waitForFunction(
    (expected) =>
      document.querySelectorAll(".image-message").length >= expected,
    bBefore2.imageMessages + 1,
    { timeout: 20000 },
  );
  group2.ok = true;
  group2.details = { cancelElapsed, cancelToast: cancelToast.trim() };

  // ---------------------------------------------------------------------
  // 3) 慢上传：发送中能看到进度/耗时，按钮禁用但有取消
  // ---------------------------------------------------------------------
  const group3 = startGroup(3, "慢上传时显示进度与耗时");
  const slow = await stallUploads(a.page);
  await dropPhoto(a.page, "慢上传.png");
  await waitForTray(a.page, 1);
  const bBefore3 = await counts(b.page);
  await a.page.locator(SELECTOR.send).first().click();
  await a.page.waitForTimeout(2200);
  const slowState = await sendState(a.page);
  assert.equal(slowState.sendDisabled, true, "慢上传时确认按钮没有禁用");
  assert.equal(slowState.cancelVisible, true, "慢上传时没有取消按钮");
  assert.match(
    `${slowState.title} ${slowState.hint}`,
    /正在发送|已上传|已用 \d+ 秒|等待服务器确认/,
    `慢上传时看不到进度：${slowState.title} / ${slowState.hint}`,
  );
  await a.page.screenshot({ path: shotPath("04-progress") });
  await slow.releaseAll();
  await waitForTrayGone(a.page);
  await b.page.waitForFunction(
    (expected) =>
      document.querySelectorAll(".image-message").length >= expected,
    bBefore3.imageMessages + 1,
    { timeout: 20000 },
  );
  await slow.uninstall();
  group3.ok = true;
  group3.details = { title: slowState.title, hint: slowState.hint };

  // ---------------------------------------------------------------------
  // 4) 深色模式：待发送区 / 拖拽遮罩不再是白底
  // ---------------------------------------------------------------------
  const group4 = startGroup(4, "深色模式待发送区可见");
  const dark = await makePage("林一", "D-林一-深色", { dark: true });
  await openChat(dark.page, "苏晚");
  const darkAppearance = await dark.page.evaluate(
    () => document.documentElement.getAttribute("data-appearance"),
  );
  assert.equal(darkAppearance, "dark", "深色上下文没有生效");

  // 先造一次拖入，让遮罩出现，量遮罩卡片的底色。
  await dark.page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 200;
    canvas.getContext("2d").fillRect(0, 0, 320, 200);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File([blob], "深色遮罩.png", { type: "image/png" }),
    );
    window.__darkDT = dataTransfer;
    const chat = document.querySelector('[data-testid="chat"]');
    for (const type of ["dragenter", "dragover"]) {
      chat.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
      );
    }
  });
  await dark.page.waitForSelector(SELECTOR.overlay, { timeout: 5000 });
  const overlayColors = await dark.page.evaluate(() => {
    const luminance = (value) => {
      const numbers = (value.match(/[\d.]+/g) ?? ["0", "0", "0"]).map(Number);
      return (
        (0.2126 * numbers[0] + 0.7152 * numbers[1] + 0.0722 * numbers[2]) / 255
      );
    };
    const dropCard = document.querySelector(".chat-drop-card");
    const drop = document.querySelector(".chat-drop");
    const strong = document.querySelector(".chat-drop-card strong");
    return {
      cardBg: getComputedStyle(dropCard).backgroundColor,
      cardLuminance: luminance(getComputedStyle(dropCard).backgroundColor),
      overlayBg: getComputedStyle(drop).backgroundColor,
      overlayLuminance: luminance(getComputedStyle(drop).backgroundColor),
      titleColor: getComputedStyle(strong).color,
      titleLuminance: luminance(getComputedStyle(strong).color),
    };
  });
  assert.ok(
    overlayColors.cardLuminance < 0.35,
    `深色模式拖拽遮罩仍是浅底：${overlayColors.cardBg}`,
  );
  assert.ok(
    overlayColors.titleLuminance > 0.5,
    `深色模式拖拽遮罩标题不是浅色字：${overlayColors.titleColor}`,
  );
  await dark.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("05-dark-overlay"),
  });

  await dark.page.evaluate(() => {
    const chat = document.querySelector('[data-testid="chat"]');
    chat.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: window.__darkDT,
      }),
    );
  });
  await waitForTray(dark.page, 1);
  const darkTray = await dark.page.evaluate(() => {
    const luminance = (value) => {
      const numbers = (value.match(/[\d.]+/g) ?? ["0", "0", "0"]).map(Number);
      return (
        (0.2126 * numbers[0] + 0.7152 * numbers[1] + 0.0722 * numbers[2]) / 255
      );
    };
    const tray = document.querySelector('[data-testid="photo-draft"]');
    const title = document.querySelector(".photo-draft-title");
    const hint = document.querySelector(".photo-draft-hint");
    return {
      trayBg: getComputedStyle(tray).backgroundColor,
      trayLuminance: luminance(getComputedStyle(tray).backgroundColor),
      titleColor: getComputedStyle(title).color,
      titleLuminance: luminance(getComputedStyle(title).color),
      hintColor: getComputedStyle(hint).color,
      hintLuminance: luminance(getComputedStyle(hint).color),
    };
  });
  assert.ok(
    darkTray.trayLuminance < 0.35,
    `深色模式待发送区仍是浅底：${darkTray.trayBg}`,
  );
  assert.ok(
    darkTray.titleLuminance > 0.5,
    `深色模式标题不是浅色字：${darkTray.titleColor}`,
  );
  assert.ok(
    darkTray.hintLuminance > 0.35,
    `深色模式提示文字太暗：${darkTray.hintColor}`,
  );
  await dark.page.locator(SELECTOR.chat).screenshot({
    path: shotPath("06-dark-tray"),
  });
  await dark.page.locator(SELECTOR.send).first().click();
  await waitForTrayGone(dark.page);
  group4.ok = true;
  group4.details = { overlayColors, darkTray };

  // ---------------------------------------------------------------------
  // 5) 移动端：深色等待发送区不横向溢出（拖拽本身是桌面入口，这里只看布局）
  // ---------------------------------------------------------------------
  const group5 = startGroup(5, "手机 390 深色待发送区不溢出");
  const mobile = await makePage("苏晚", "M-苏晚-手机", {
    dark: true,
    viewport: { width: 390, height: 844 },
  });
  // 2026-11-13：会话列表首行是「泡泡 AI 助手」（.conversation.ai-user），聊天容器是
  // [data-testid="ai-user-chat"] 而不是 [data-testid="chat"]，原来点 first() 会让下面的
  // dispatchEvent 命中 null。这里固定打开真实好友「林一」的单聊。
  await openChat(mobile.page, "林一");
  await mobile.page.waitForTimeout(600);
  await mobile.page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 400;
    canvas.getContext("2d").fillRect(0, 0, 640, 400);
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File([blob], "手机深色.png", { type: "image/png" }),
    );
    const chat = document.querySelector('[data-testid="chat"]');
    chat.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
    );
  });
  await waitForTray(mobile.page, 1);
  const mobileOverflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(mobileOverflow <= 1, `手机待发送区横向溢出：${mobileOverflow}px`);
  const mobileTrayBg = await mobile.page.evaluate(
    () => getComputedStyle(document.querySelector('[data-testid="photo-draft"]'))
      .backgroundColor,
  );
  await mobile.page.screenshot({ path: shotPath("07-dark-mobile") });
  await mobile.context.close();
  group5.ok = true;
  group5.details = { mobileOverflow, mobileTrayBg };

  assert.deepEqual(errors, [], `浏览器报错：\n${errors.join("\n")}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        baseUrl: BASE,
        groups,
        screenshots: shots,
        errors,
      },
      null,
      2,
    ),
  );

  await a.context.close();
  await b.context.close();
  await dark.context.close();
} finally {
  await browser.close();
}
