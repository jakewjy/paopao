import { chromium } from "playwright";

/**
 * 聊天框烟花彩蛋的端到端回归。
 *
 * 覆盖：
 * - 只输入不发送时没有特效；发送含关键词的消息后聊天框出现烟花
 * - 关键词：「烟花」「过生日」「生日快乐」「庆祝」等包含匹配
 * - 普通消息不触发；连续发送会重新开始一轮动画（data-run 自增）
 * - 只在本机触发、不拦截点击：特效播放时输入框还能继续输入
 * - 动画结束后 canvas 自己清空，不留残影
 * - 深色主题、手机 390px、系统「减少动态效果」三种环境都能看到效果
 * - 页面无 console error / pageerror
 */

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const SHOT_PREFIX = process.env.SHOT_PREFIX ?? "fireworks";

const errors = [];
const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const browser = await chromium.launch({ headless: true });

/** 读取 Fireworks canvas：灰色夜空和彩色火星分开统计。 */
async function canvasStats(page) {
  return page.locator('[data-testid="fireworks"] canvas').evaluate((canvas) => {
    const context = canvas.getContext("2d");
    if (!context || canvas.width === 0) {
      return { width: canvas.width, height: canvas.height, lit: 0, colored: 0 };
    }
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let lit = 0;
    let colored = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] === 0) continue;
      lit += 1;
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      // 夜色遮罩是中性灰（max≈min），彩色火星有明确色差。
      if (max - min > 42 && max > 96) colored += 1;
    }
    return { width: canvas.width, height: canvas.height, lit, colored };
  });
}

async function waitForCanvasClean(page, timeout = 9000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    const stats = await canvasStats(page);
    if (stats.lit === 0) return true;
    await page.waitForTimeout(200);
  }
  return false;
}

async function login({
  label,
  viewport,
  mobile = false,
  appearance,
  reducedMotion = false,
}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 3 : 2,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: appearance === "dark" ? "dark" : "light",
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
  });
  if (appearance) {
    await context.addInitScript((value) => {
      try {
        localStorage.setItem("paopao-appearance", value);
      } catch {
        /* 隐私模式忽略 */
      }
    }, appearance);
  }
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  // 登录页的演示卡片改成按名字展示（手机号不再进可达名称），按名字匹配。
  await page.getByRole("button", { name: /林一/ }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(600);
  // 文件传输助手固定置顶，它用 AssistantAvatar、也没有可点的好友头像，
  // 这里选一个普通会话，后面的「烟花层不挡头像点击」才有意义。
  // 文件传输助手（.assistant）与 AI 助手（.ai-user）都不是普通聊天视图：
  // 点它们不会出现 [data-testid="chat"]，这里选一个真正的普通会话。
  const normalConversations = page.locator(".conversation:not(.assistant):not(.ai-user)");
  check((await normalConversations.count()) > 0, `${label}: 应该至少有一个普通会话`);
  await normalConversations.first().click();
  await page.waitForSelector('[data-testid="chat"]', { timeout: 10000 });
  await page.waitForTimeout(500);
  return { context, page };
}

async function sendText(page, text, { clickSend = false } = {}) {
  const composer = page.locator(".composer textarea");
  await composer.fill(text);
  if (clickSend) {
    await page.locator(".composer .send-btn").click();
  } else {
    await composer.press("Enter");
  }
}

async function lastBubble(page) {
  return page.locator(".message-bubble").last().textContent();
}

// ---------- 1. 桌面浅色主题：完整行为 ----------
const desktop = await login({
  label: "desktop",
  viewport: { width: 1440, height: 960 },
});
const page = desktop.page;

const layer = page.locator('[data-testid="fireworks"]');
check((await layer.count()) === 1, "聊天框里应该有烟花画布层");
check((await layer.getAttribute("data-run")) === "0", "初始 data-run 应该是 0");

const layerStyle = await layer.evaluate((element) => {
  const style = getComputedStyle(element);
  return {
    pointerEvents: style.pointerEvents,
    position: style.position,
    zIndex: style.zIndex,
  };
});
check(layerStyle.pointerEvents === "none", "烟花层不能拦截点击");
check(layerStyle.position === "absolute", "烟花层应该绝对定位在聊天框上");
check(Number(layerStyle.zIndex) >= 20, "烟花层应该盖在消息和输入框上方");

const chatBox = await page.locator('[data-testid="chat"]').boundingBox();
const layerBox = await layer.boundingBox();
check(
  Boolean(chatBox && layerBox) &&
    Math.abs(chatBox.x - layerBox.x) <= 2 &&
    Math.abs(chatBox.y - layerBox.y) <= 2 &&
    Math.abs(chatBox.width - layerBox.width) <= 2 &&
    Math.abs(chatBox.height - layerBox.height) <= 2,
  "烟花层应该和聊天框完全重合",
);
check((await canvasStats(page)).lit === 0, "未触发前画布应该是空的");

// 只输入、不发送：没有特效。
await page.locator(".composer textarea").fill("烟花烟花");
await page.waitForTimeout(450);
check((await layer.getAttribute("data-run")) === "0", "只输入不发送不应触发烟花");
check((await canvasStats(page)).lit === 0, "只输入不发送时画布应保持空白");

// 发送触发词：动画开始，有彩色火星。
await page.locator(".composer textarea").press("Enter");
await page.waitForFunction(
  () =>
    Array.from(document.querySelectorAll(".message-bubble")).some((bubble) =>
      (bubble.textContent ?? "").includes("烟花烟花"),
    ),
  undefined,
  { timeout: 8000 },
);
await page.waitForTimeout(600);
check((await layer.getAttribute("data-run")) === "1", "发送触发词后 data-run 应该变成 1");
const playing = await canvasStats(page);
check(playing.colored > 500, `烟花播放时应该有大量彩色像素，实际 ${playing.colored}`);
check(playing.lit > 0, "烟花播放时画布不应为空");
check((await lastBubble(page))?.includes("烟花烟花"), "消息应该真的发出去");

// 覆盖层不拦截输入：播放中可以继续打字、点表情按钮。
await page.locator(".composer textarea").fill("播放时还能输入");
check(
  (await page.locator(".composer textarea").inputValue()) === "播放时还能输入",
  "烟花播放时输入框应该仍可用",
);
await page.locator(".composer textarea").fill("");
await page.locator(".chat-head .avatar").click();
await page.waitForSelector('[data-testid="avatar-preview"]', { timeout: 5000 });
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
await page.screenshot({ path: `shots/${SHOT_PREFIX}-desktop-light.png` });

check(await waitForCanvasClean(page), "动画结束后画布应该自动清空");
check((await layer.getAttribute("data-run")) === "1", "动画结束后 data-run 保持 1，便于再次触发");

// 不含关键词的普通消息不触发。
await sendText(page, "今天天气不错");
await page.waitForTimeout(500);
check((await layer.getAttribute("data-run")) === "1", "普通消息不应触发烟花");
check((await canvasStats(page)).lit === 0, "普通消息不应留下画布内容");

// 关键词是包含匹配：句子、标点、前后缀都不影响。
await sendText(page, "过生日啦");
await page.waitForTimeout(650);
check((await layer.getAttribute("data-run")) === "2", "「过生日啦」应该触发烟花");
check((await canvasStats(page)).colored > 400, "过生日关键词应该放出彩色烟花");

await sendText(page, "祝你生日快乐");
await page.waitForTimeout(650);
check((await layer.getAttribute("data-run")) === "3", "「生日快乐」应该触发烟花");
check((await canvasStats(page)).colored > 400, "生日快乐关键词应该放出彩色烟花");

await sendText(page, "今天一起庆祝吧");
await page.waitForTimeout(650);
check((await layer.getAttribute("data-run")) === "4", "「庆祝」应该触发烟花");
check((await canvasStats(page)).colored > 400, "庆祝关键词应该放出彩色烟花");

// 连续发送会在上一轮结束前重新开始一轮。
await sendText(page, "窗外在放烟花");
await page.waitForTimeout(350);
await sendText(page, "烟花");
await page.waitForTimeout(500);
check((await layer.getAttribute("data-run")) === "6", "再次发送应该重新开始一轮动画");
check((await canvasStats(page)).colored > 400, "重启动画后应该继续有烟花");
await page.screenshot({ path: `shots/${SHOT_PREFIX}-desktop-restart.png` });
await waitForCanvasClean(page);

// ---------- 2. 深色主题 ----------
const dark = await login({
  label: "dark",
  viewport: { width: 1440, height: 960 },
  appearance: "dark",
});
check(
  (await dark.page.evaluate(() => document.documentElement.getAttribute("data-appearance"))) ===
    "dark",
  "深色主题应该生效",
);
await sendText(dark.page, "祝你生日快乐");
await dark.page.waitForTimeout(700);
const darkStats = await canvasStats(dark.page);
check(darkStats.colored > 500, `深色主题应该看到彩色烟花，实际 ${darkStats.colored}`);
check(
  (await dark.page.locator('[data-testid="fireworks"]').getAttribute("data-run")) === "1",
  "深色主题也应该触发烟花",
);
await dark.page.screenshot({ path: `shots/${SHOT_PREFIX}-desktop-dark.png` });
await dark.context.close();

// ---------- 3. 手机 390px ----------
const mobile = await login({
  label: "mobile",
  viewport: { width: 390, height: 844 },
  mobile: true,
});
await sendText(mobile.page, "  过生日啦  ", { clickSend: true });
await mobile.page.waitForTimeout(650);
const mobileStats = await canvasStats(mobile.page);
check(mobileStats.colored > 300, `手机端应该有彩色烟花，实际 ${mobileStats.colored}`);
check(
  (await lastBubble(mobile.page))?.includes("过生日啦"),
  "手机端点发送按钮也应该发出消息",
);
check(
  (await mobile.page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  )) === true,
  "手机端烟花不应导致横向溢出",
);
const mobileLayerBox = await mobile.page.locator('[data-testid="fireworks"]').boundingBox();
const mobileChatBox = await mobile.page.locator('[data-testid="chat"]').boundingBox();
check(
  Boolean(mobileLayerBox && mobileChatBox) &&
    Math.abs(mobileLayerBox.width - mobileChatBox.width) <= 2 &&
    Math.abs(mobileLayerBox.height - mobileChatBox.height) <= 2,
  "手机端烟花层应该铺满聊天框",
);
await mobile.page.screenshot({ path: `shots/${SHOT_PREFIX}-mobile.png` });
await mobile.context.close();

// ---------- 4. 系统「减少动态效果」 ----------
const reduced = await login({
  label: "reduced-motion",
  viewport: { width: 1440, height: 960 },
  reducedMotion: true,
});
await sendText(reduced.page, "祝你生日快乐");
await reduced.page.waitForTimeout(500);
const reducedStats = await canvasStats(reduced.page);
check(
  reducedStats.colored > 200,
  `减少动态效果时仍应有一次静态烟花，实际 ${reducedStats.colored}`,
);
check(
  (await reduced.page.locator('[data-testid="fireworks"]').getAttribute("data-run")) === "1",
  "减少动态效果时也应该触发烟花",
);
await reduced.page.screenshot({ path: `shots/${SHOT_PREFIX}-reduced-motion.png` });
check(
  await waitForCanvasClean(reduced.page, 5000),
  "减少动态效果时动画应该更早结束并清空画布",
);
await reduced.context.close();

await desktop.context.close();
await browser.close();

const summary = { baseUrl: BASE_URL, failures, errors };
console.log(JSON.stringify(summary, null, 2));
if (failures.length || errors.length) process.exitCode = 1;
