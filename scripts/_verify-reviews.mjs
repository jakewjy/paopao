// 临时验证：推荐功能 UI（口碑面板 / 推荐流 / 卡片角标 / 弹窗 / 全屏按钮）。
// 运行：BASE_URL=http://127.0.0.1:8788 node scripts/_verify-reviews.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8788";
const GAME_ID = "2048";
const GAME_NAME = "2048";

const browser = await chromium.launch({ headless: true });
const consoleErrors = [];
const page = await (
  await browser.newContext({ viewport: { width: 1440, height: 1000 } })
).newPage();
page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("Failed to load resource")) {
    consoleErrors.push(m.text());
  }
});

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const card = page.getByRole("button", { name: new RegExp(name) }).first();
  if (await card.count()) {
    await card.click();
    await page.waitForTimeout(700);
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
}

async function openMiniApps(page) {
  const back = page.getByRole("button", { name: "返回" });
  if (await back.count()) {
    await back.first().click();
    await page.waitForTimeout(300);
  }
  const discover = page.getByRole("button", { name: "发现", exact: true });
  if (await discover.count()) {
    await discover.first().click();
    await page.waitForTimeout(300);
  }
  await page.getByRole("button", { name: "打开小程序" }).first().click();
  await page.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 10000 });
  await page.waitForTimeout(500);
}

await login(page, "林一");

// ---------- 1. API 层：连玩 3 局 → streak 邀请 ----------
const token = await page.evaluate(() => localStorage.getItem("paopao_token"));
assert.ok(token, "登录 token 应存在");
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

let lastPrompt = null;
for (let i = 0; i < 3; i += 1) {
  const res = await fetch(`${base}/api/miniapps/records`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      gameId: GAME_ID,
      mode: "solo",
      result: "complete",
      score: 500 + i,
    }),
  });
  assert.equal(res.status, 201, `第 ${i + 1} 局战绩上报应成功`);
  const data = await res.json();
  lastPrompt = data.reviewPrompt ?? null;
}
assert.ok(lastPrompt, "连玩 3 局应触发评价邀请");
assert.equal(lastPrompt.reason, "streak");
console.log("✓ API：连玩 3 局触发 streak 邀请，plays =", lastPrompt.plays);

// ---------- 2. API 层：提交评价 ----------
const reviewRes = await fetch(`${base}/api/miniapps/reviews`, {
  method: "POST",
  headers,
  body: JSON.stringify({ gameId: GAME_ID, stars: 5, comment: "验证脚本：经典耐玩，越玩越上头" }),
});
assert.equal(reviewRes.status, 200);
const reviewData = await reviewRes.json();
assert.equal(reviewData.summary.count >= 1, true);
assert.equal(reviewData.review.stars, 5);
console.log("✓ API：评价提交成功，聚合 =", reviewData.summary.average, "分 /", reviewData.summary.count, "人");

// ---------- 3. UI：大厅推荐流 + 卡片角标 ----------
await openMiniApps(page);
await page.waitForSelector('[data-testid="miniapps-recommend"]', { timeout: 10000 });
const stripText = await page.locator('[data-testid="miniapps-recommend"]').innerText();
assert.ok(stripText.includes("大家在推荐"), "推荐流标题应显示");
assert.ok(stripText.includes(GAME_NAME), `推荐流应包含 ${GAME_NAME}`);
await page.screenshot({ path: "shots/_reviews-01-hub.png" });
console.log("✓ UI：大厅「大家在推荐」出现并含目标游戏");

const ratingBadges = await page.locator(".mini-card-rating").count();
assert.ok(ratingBadges >= 1, "目录卡片应显示评分角标");
console.log("✓ UI：目录卡片评分角标 =", ratingBadges, "个");

// ---------- 4. UI：游戏页口碑面板 + 写评价弹窗 + 全屏按钮 ----------
await page.getByRole("button", { name: `打开${GAME_NAME}` }).first().click();
await page.waitForSelector(`[data-testid="mini-game-${GAME_ID}"]`, { timeout: 10000 });
await page.waitForSelector('[data-testid="mini-game-reviews"]', { timeout: 10000 });
const panelText = await page.locator('[data-testid="mini-game-reviews"]').innerText();
assert.ok(panelText.includes("玩家口碑"), "侧栏口碑面板应显示");
assert.ok(panelText.includes("验证脚本"), "面板应列出刚才那条评价");
await page.screenshot({ path: "shots/_reviews-02-panel.png" });
console.log("✓ UI：游戏页口碑面板展示评价列表");

// 全屏按钮（桌面端）
const fsBtn = page.locator('[data-testid="mini-game-fullscreen"]');
assert.equal(await fsBtn.count(), 1, "桌面端应有全屏按钮");
assert.ok((await fsBtn.innerText()).includes("全屏"));
await fsBtn.click();
await page.waitForTimeout(600);
const fsActive = await page.evaluate(() => Boolean(document.fullscreenElement));
assert.equal(fsActive, true, "点击后应进入全屏");
await page.screenshot({ path: "shots/_reviews-03-fullscreen.png" });
await page.evaluate(() => document.exitFullscreen());
await page.waitForTimeout(400);
console.log("✓ UI：全屏进入 / 退出正常");

// 打开写评价弹窗并更新为 4 星
await page.locator('[data-testid="mini-review-open"]').click();
await page.waitForSelector('[data-testid="mini-review-comment"]', { timeout: 10000 });
const composerText = await page.locator(".modal-card").innerText();
assert.ok(composerText.includes("改改你之前写的推荐"), "手动入口应预填上次评价提示");
await page.locator(".mr-star-pick").nth(3).click(); // 4 星
await page.locator('[data-testid="mini-review-comment"]').fill("验证脚本：改评 4 星，群体推荐流生效");
await page.locator('[data-testid="mini-review-submit"]').click();
await page.waitForTimeout(900);
await page.screenshot({ path: "shots/_reviews-04-composer.png" });
console.log("✓ UI：弹窗改评 4 星提交成功");

// 改评后聚合应变为 4 星（本地 dev 库只有这条）
const after = await fetch(`${base}/api/miniapps/reviews?gameId=${GAME_ID}`, { headers });
const afterData = await after.json();
assert.equal(afterData.review.mine.stars, 4, "改评后我那条应为 4 星");
console.log("✓ API：改评生效，mine.stars =", afterData.review.mine.stars);

// ---------- 5. console 零错误 ----------
assert.deepEqual(consoleErrors, [], "全程不应有 console error");
console.log("✓ console 全程零错误");

await browser.close();
console.log("\n全部验证通过 ✅");
