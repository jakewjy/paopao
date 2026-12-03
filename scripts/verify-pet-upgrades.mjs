/**
 * 宠物四连升级验证（本会话临时脚本，不并入常规回归）：
 *  1. 问 AI：点开「问问我」→ 输入 + 提交（stub /api/ai/pet/ask）→ 回答渲染；
 *  2. 手机打字：390×844 聚焦输入框 → data-typing=true + is-typing 类；
 *  3. 打游戏隐藏：进小程序开一局 → data-game=true + is-game-hidden 类，退出恢复；
 *  4. 连点彩蛋：快速点 3 下 → 冒出爱心 .ai-pet-heart。
 */
import { chromium } from "playwright";

const BASE = "http://127.0.0.1:8831";
const PHONE = "13800009999";
const PASSWORD = "abc12345";
const checks = [];
const failures = [];
function check(cond, name, detail) {
  (cond ? checks : failures).push(detail ? `${name}（${detail}）` : name);
  console.log(`${cond ? "  ✔" : "  ✘"} ${name}${detail ? `（${detail}）` : ""}`);
}

async function login() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone: PHONE, password: PASSWORD }),
  });
  const data = await res.json();
  if (!data.token || !data.user) throw new Error(`登录失败 ${res.status}`);
  return data;
}

const { token, user } = await login();
const userId = user.id;

const browser = await chromium.launch({ headless: true });

async function newPage(viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => failures.push(`pageerror: ${e.message}`));
  await page.addInitScript(
    ({ t, uid }) => {
      localStorage.setItem("paopao_token", t);
      // 关掉 3D 桌宠，否则 html[data-pet3d=on] 会隐藏 2D 宠物（本次验证针对 2D 小泡泡）。
      localStorage.setItem("paopao-pet3d-enabled", "0");
      localStorage.setItem(
        `paopao-ai-pet-v1:${uid}`,
        JSON.stringify({
          v: 1,
          hidden: false,
          size: "m",
          skin: "bubble",
          quietUntil: 0,
          chatter: false,
          gender: "female",
          roam: false,
          pos: null,
        }),
      );
      // 语音关闭 + 单击走快捷卡（否则桌面单击会进语音面板）。
      localStorage.setItem(
        `paopao-ai-pet-voice-v1:${uid}`,
        JSON.stringify({
          v: 1,
          enabled: false,
          autoListen: false,
          clickAction: "card",
          voiceURI: null,
          rate: 1,
          pitch: 1,
          announce: false,
          gender: "female",
        }),
      );
    },
    { t: token, uid: userId },
  );
  return { ctx, page };
}

async function dismissOnboarding(page) {
  const skip = page.locator(".onboarding-btn-secondary").first();
  if ((await skip.count()) > 0) {
    await skip.click();
    await page.waitForTimeout(600);
  }
}

// ---- 1. 桌面：问 AI ----
{
  const { ctx, page } = await newPage({ width: 1280, height: 800 });
  // stub 宠物问答，返回固定答案，避免依赖本地模型
  await page.route("**/api/ai/pet/ask", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ answer: "我是小泡泡，一只会说话的桌面宠物～" }),
    });
  });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="ai-pet"]', { timeout: 15000 });
  await dismissOnboarding(page);
  check(true, "登录后宠物出现");

  await page.click('[data-testid="ai-pet"]');
  await page.waitForSelector('[data-testid="ai-pet-ask-entry"]', { timeout: 5000 });
  check(true, "快捷卡出现「问问我」入口");

  await page.click('[data-testid="ai-pet-ask-entry"]');
  await page.waitForSelector('[data-testid="ai-pet-ask-input"]', { timeout: 5000 });
  check(true, "问 AI 视图出现输入框");
  check(
    (await page.locator('[data-testid="ai-pet-ask-image"]').count()) === 1,
    "有「发照片」按钮",
  );
  check(
    (await page.locator('[data-testid="ai-pet-ask-doc"]').count()) === 1,
    "有「传文档」按钮",
  );

  await page.fill('[data-testid="ai-pet-ask-input"]', "你好，你是谁？");
  await page.click('[data-testid="ai-pet-ask-send"]');
  await page.waitForSelector(".ai-pet-ask-answer-text", { timeout: 5000 });
  const answer = await page.textContent(".ai-pet-ask-answer-text");
  check(
    answer?.includes("小泡泡"),
    "提交后渲染 AI 回答",
    `回答=${answer}`,
  );
  await page.screenshot({ path: "shots/ai-pet/upgrade-ask.png" });
  await ctx.close();
}

// ---- 2. 手机打字适配 ----
{
  const { ctx, page } = await newPage({ width: 390, height: 844 });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="ai-pet"]', { timeout: 15000 });
  await dismissOnboarding(page);
  const root = page.locator(".ai-pet");
  check(
    (await root.getAttribute("data-typing")) !== "true",
    "初始（未聚焦）data-typing 不为 true",
  );
  // 聚焦聊天输入框（先打开「文件传输助手」会话，否则手机端没有输入框）
  const assistantBtn = page.locator("button.conversation.assistant").first();
  if ((await assistantBtn.count()) > 0) {
    await assistantBtn.click();
    await page.waitForTimeout(800);
  }
  const input = page.locator('textarea[placeholder="发文件…"]').first();
  if ((await input.count()) === 0) {
    check(false, "找不到输入框（跳过打字适配）");
  } else {
    await input.focus();
    await page.waitForTimeout(300);
    check(
      (await root.getAttribute("data-typing")) === "true",
      "聚焦输入框后 data-typing=true",
    );
    check(
      (await root.getAttribute("class"))?.includes("is-typing") ?? false,
      "聚焦后带 is-typing 类",
    );
    await page.screenshot({ path: "shots/ai-pet/upgrade-typing.png" });
  }
  await ctx.close();
}

// ---- 3. 打游戏隐藏 ----
{
  const { ctx, page } = await newPage({ width: 1280, height: 800 });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="ai-pet"]', { timeout: 15000 });
  await dismissOnboarding(page);
  // 打开小程序入口
  const miniEntry = page.locator('[aria-label="打开小程序"]').first();
  if ((await miniEntry.count()) === 0) {
    check(false, "找不到小程序入口（跳过游戏隐藏验证）");
  } else {
    await miniEntry.click();
    await page.waitForSelector('[data-testid="miniapps-view"]', { timeout: 5000 });
    // 点热门第一个游戏卡（打开即 activeMiniGameId → inGame=true）
    const card = page.locator('[data-testid="mini-trend-gomoku"]').first();
    if ((await card.count()) === 0) {
      check(false, "找不到热门游戏卡（跳过游戏隐藏验证）");
    } else {
      await card.click();
      await page.waitForTimeout(800);
      const root = page.locator(".ai-pet");
      check(
        (await root.getAttribute("data-game")) === "true",
        "打开游戏后 data-game=true",
      );
      check(
        (await root.getAttribute("class"))?.includes("is-game-hidden") ?? false,
        "打开游戏后带 is-game-hidden 类",
      );
      await page.screenshot({ path: "shots/ai-pet/upgrade-game.png" });
    }
  }
  await ctx.close();
}

// ---- 4. 连点彩蛋 ----
{
  const { ctx, page } = await newPage({ width: 1280, height: 800 });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="ai-pet"]', { timeout: 15000 });
  await dismissOnboarding(page);
  const pet = page.locator('[data-testid="ai-pet"]');
  // 快速点 3 下（间隔 < 3s）
  await pet.click();
  await page.waitForTimeout(120);
  await pet.click();
  await page.waitForTimeout(120);
  await pet.click();
  await page.waitForTimeout(200);
  const hearts = await page.locator(".ai-pet-heart").count();
  check(hearts > 0, "快速连点 3 下冒出爱心", `爱心数=${hearts}`);
  await ctx.close();
}

await browser.close();

console.log(`\n==== 结果：通过 ${checks.length}，失败 ${failures.length} ====`);
if (failures.length) {
  console.log("失败项：");
  for (const f of failures) console.log(`  ✘ ${f}`);
  process.exit(1);
}
