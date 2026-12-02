import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

/**
 * 「爱你」大爱心特效回归（2026-12-01）。
 *
 * 覆盖：
 * - 只输入不发送 → 没有特效；发送含「爱你」的消息 → 一颗大爱心 + 粉色泛光 + 粒子
 * - 大爱心占屏足够大、SVG 心跳动画在跑、canvas 真的画出了粉色粒子
 * - 每次发送都触发：1.2s 内连发两条「爱你」，第二次仍会重启（data-run 自增）
 * - 其它情话（想你）仍然走原来的小爱心，不抢主角
 * - 接收方（对方发来「爱你」）也能看到同一场演出
 * - 手机 390×844 + 系统「减少动态效果」：静态大爱心、没有 canvas 粒子
 * - 演出结束自动卸载；0 console error / pageerror
 */

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const SHOT_DIR = process.env.SHOT_DIR ?? "shots/love-effect";

const failures = [];
const errors = [];
let checks = 0;
function check(condition, message, detail) {
  checks += 1;
  if (condition) {
    console.log(`  ✔ ${message}`);
    return true;
  }
  const text = detail ? `${message}（${detail}）` : message;
  failures.push(text);
  console.log(`  ✘ ${text}`);
  return false;
}

await mkdir(SHOT_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true });

async function openApp({
  label,
  viewport,
  mobile = false,
  reducedMotion = false,
  name,
  target,
}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 3 : 2,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);
  const conversation = page.locator(".conversation", { hasText: target }).first();
  await conversation.click();
  await page.waitForSelector('[data-testid="chat"]', { timeout: 10000 });
  await page.waitForTimeout(500);
  return { context, page };
}

async function sendText(page, text) {
  const composer = page.locator(".composer textarea");
  await composer.fill(text);
  await composer.press("Enter");
}

async function canvasStats(page) {
  return page
    .locator('[data-testid="comic-effect"] canvas')
    .evaluate((canvas) => {
      const context = canvas.getContext("2d");
      if (!context) return { width: canvas.width, height: canvas.height, lit: 0, pink: 0 };
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let lit = 0;
      let pink = 0;
      for (let index = 0; index < data.length; index += 4) {
        if (data[index + 3] === 0) continue;
        lit += 1;
        // 粉色 / 玫红：红通道明显高于绿通道。
        if (data[index] > 150 && data[index] > data[index + 1] * 1.25) pink += 1;
      }
      return { width: canvas.width, height: canvas.height, lit, pink };
    });
}

const layer = (page) => page.locator('[data-testid="comic-effect"]');

/* ---------- A. 桌面：完整演出 + 每次发送都触发 ---------- */
console.log("\n── A. 桌面：大爱心 + 每次发送都触发 ──");
{
  const { context, page } = await openApp({
    label: "desktop",
    viewport: { width: 1440, height: 960 },
    name: "林一",
    target: "苏晚",
  });

  check((await layer(page).count()) === 0, "打开会话时不应该有残留特效");

  const composer = page.locator(".composer textarea");
  await composer.fill("爱你");
  await page.waitForTimeout(450);
  check((await layer(page).count()) === 0, "只输入不发送不应触发大爱心");

  await composer.press("Enter");
  await layer(page).waitFor({ state: "visible", timeout: 5000 });
  check(
    (await layer(page).getAttribute("data-kind")) === "love",
    "发送「爱你」应该触发 love 特效",
  );
  check((await layer(page).getAttribute("data-run")) === "1", "第一场演出应该是 run=1");

  const layerStyle = await layer(page).evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      pointerEvents: style.pointerEvents,
      position: style.position,
      zIndex: style.zIndex,
    };
  });
  check(layerStyle.pointerEvents === "none", "大爱心层不能拦截点击");
  check(layerStyle.position === "absolute", "大爱心层应该绝对定位在聊天框上");
  check(Number(layerStyle.zIndex) >= 20, "大爱心层应该盖在消息和输入框上方");

  const chatBox = await page.locator('[data-testid="chat"]').boundingBox();
  const layerBox = await layer(page).boundingBox();
  check(
    Boolean(chatBox && layerBox) &&
      Math.abs(chatBox.x - layerBox.x) <= 2 &&
      Math.abs(chatBox.y - layerBox.y) <= 2 &&
      Math.abs(chatBox.width - layerBox.width) <= 2 &&
      Math.abs(chatBox.height - layerBox.height) <= 2,
    "大爱心层应该和聊天框完全重合",
  );

  const heart = page.locator(".comic-love-heart");
  check((await heart.count()) === 1, "应该渲染一颗 SVG 大爱心");
  const heartStyle = await heart.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      filter: style.filter,
    };
  });
  check(
    heartStyle.animationName === "comic-love-beat" &&
      heartStyle.animationDuration === "3.4s",
    "大爱心应该跑 3.4s 的心跳动画",
    JSON.stringify(heartStyle),
  );
  check(heartStyle.filter.includes("drop-shadow"), "大爱心应该有柔光阴影");

  const stageBox = await page.locator(".comic-love-stage").boundingBox();
  check(
    Boolean(stageBox) && stageBox.width >= 400 && stageBox.height >= 340,
    "桌面端大爱心要足够大（≥400×340）",
    stageBox ? `${Math.round(stageBox.width)}×${Math.round(stageBox.height)}` : "null",
  );

  await page.waitForTimeout(750);
  const stats = await canvasStats(page);
  check(stats.lit > 1000, "canvas 应该画出粒子", JSON.stringify(stats));
  check(stats.pink > 500, "粒子应该以粉色小爱心为主", JSON.stringify(stats));
  await page.screenshot({ path: `${SHOT_DIR}/desktop-burst.png` });

  await layer(page).waitFor({ state: "detached", timeout: 6000 });
  check((await layer(page).count()) === 0, "演出结束应该自动卸载，不留残影");

  // 1.2s 节流内连发两条「爱你」：第二次仍然要重启动画，不能被吞掉。
  await sendText(page, "爱你");
  await layer(page).waitFor({ state: "visible", timeout: 5000 });
  const firstRun = Number(await layer(page).getAttribute("data-run"));
  await sendText(page, "我也爱你");
  await page.waitForTimeout(220);
  const secondRun = Number(await layer(page).getAttribute("data-run"));
  check(
    secondRun === firstRun + 1,
    "1.2s 内再发「爱你」也要重启演出（run +1）",
    `${firstRun} → ${secondRun}`,
  );
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOT_DIR}/desktop-every-send.png` });
  await layer(page).waitFor({ state: "detached", timeout: 6000 });

  // 其它情话仍然是原来的小爱心。
  await sendText(page, "想你了");
  await layer(page).waitFor({ state: "visible", timeout: 5000 });
  check(
    (await layer(page).getAttribute("data-kind")) === "hearts",
    "「想你了」仍走原来的小爱心，不抢大爱心",
  );

  await context.close();
}

/* ---------- B. 接收方：对方发来的「爱你」也放大爱心 ---------- */
console.log("\n── B. 接收方也能看到 ──");
{
  const sender = await openApp({
    label: "sender",
    viewport: { width: 1280, height: 900 },
    name: "林一",
    target: "苏晚",
  });
  const receiver = await openApp({
    label: "receiver",
    viewport: { width: 1280, height: 900 },
    name: "苏晚",
    target: "林一",
  });

  const receiverLayer = receiver.page.locator('[data-testid="comic-effect"]');
  // 接收方可能还在播上一条消息的其它彩蛋（比如上一段测试留下的「想你了」），
  // 先等它播完，避免把 run 的基线和这一条混淆。
  if ((await receiverLayer.count()) > 0) {
    await receiverLayer.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  }

  await sendText(sender.page, "今天也爱你");
  await receiver.page
    .locator('[data-testid="comic-effect"][data-kind="love"]')
    .waitFor({ state: "visible", timeout: 6000 });
  check(true, "对方发来「爱你」时，接收方也能看到大爱心");
  const receiverRun = Number(await receiverLayer.getAttribute("data-run"));
  await receiver.page.waitForTimeout(1000);
  const receiverRunLater = Number(await receiverLayer.getAttribute("data-run"));
  check(
    receiverRun === receiverRunLater,
    "接收方同一条消息只播一轮，不会反复重播",
    `${receiverRun} → ${receiverRunLater}`,
  );
  await receiver.page.waitForTimeout(900);
  await receiver.page.screenshot({ path: `${SHOT_DIR}/receiver.png` });

  await sender.context.close();
  await receiver.context.close();
}

/* ---------- C. 手机 + 减少动态效果 ---------- */
console.log("\n── C. 手机 + 减少动态效果 ──");
{
  const { context, page } = await openApp({
    label: "mobile-reduced",
    viewport: { width: 390, height: 844 },
    mobile: true,
    reducedMotion: true,
    name: "林一",
    target: "苏晚",
  });

  await sendText(page, "爱你");
  await layer(page).waitFor({ state: "visible", timeout: 5000 });
  check(
    (await layer(page).getAttribute("data-kind")) === "love",
    "手机端同样触发大爱心",
  );
  check(
    (await layer(page).locator("canvas").count()) === 0,
    "减少动效时不渲染 canvas 粒子",
  );
  const heartStyle = await page.locator(".comic-love-heart").evaluate((element) => {
    const style = getComputedStyle(element);
    return { animationName: style.animationName, opacity: style.opacity };
  });
  check(heartStyle.animationName === "none", "减少动效时大爱心不弹跳");
  check(Number(heartStyle.opacity) >= 0.9, "减少动效时大爱心应该清晰可见");

  const stageBox = await page.locator(".comic-love-stage").boundingBox();
  check(
    Boolean(stageBox) &&
      stageBox.width >= 210 &&
      stageBox.x >= 0 &&
      stageBox.x + stageBox.width <= 390,
    "手机端大爱心足够大且不溢出",
    stageBox
      ? `x=${Math.round(stageBox.x)} w=${Math.round(stageBox.width)}`
      : "null",
  );
  await page.screenshot({ path: `${SHOT_DIR}/mobile-reduced.png` });

  await context.close();
}

check(errors.length === 0, "全程 0 console error / pageerror", errors.join(" | "));

await browser.close();

console.log(`\n${checks - failures.length}/${checks} 项通过`);
if (failures.length) {
  console.log(`失败 ${failures.length} 项：`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
