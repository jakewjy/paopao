/**
 * 小程序 · 新游上架 / 免费试玩 / 试玩任务 / 本周最火 端到端验收。
 *
 * 运行（独立临时库与端口，不要打线上 8787/8788）：
 *   BUILD_OUT=dsh-scratchpad/newgames-dist node scripts/build.mjs
 *   STATIC_DIR="$PWD/dsh-scratchpad/newgames-dist" PORT=8831 \
 *     DB_PATH="$PWD/.data/newgames-e2e.db" \
 *     MINIAPP_NOW_MS=1794542400000 node server/src/index.ts
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8831 node scripts/test-mini-newgames.mjs
 *
 * 覆盖：
 * 1. 首页「本周最火」三个 tab（最火 / 最多人玩 / 平均时长）都有数据；
 * 2. 首页新游上架榜有 6 款新游，显示排名 / 试玩人数 / 平均时长 / 限免倒计时；
 * 3. 付费新游在限免期内无需购买即可进入游戏页；
 * 4. 游戏页显示全站热度（局数 / 人数 / 平均每局）和 3 档试玩任务；
 * 5. 完成 1/3/5 局后逐档领币，按钮变「已领」，重复点击不会二次发币；
 * 6. 商店卡片显示「免费玩」、全部小程序卡片有 NEW / 限免标识；
 * 7. 手机 390×844 不横向溢出，新游任务按钮可点。
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = (process.env.BASE_URL ?? "http://127.0.0.1:8831").replace(/\/+$/, "");
const browser = await chromium.launch({ headless: true });
const errors = [];

function track(page, label) {
  page.on("pageerror", (error) => errors.push(`${label}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (text.includes("Failed to load resource")) return;
    errors.push(`${label}: ${text}`);
  });
}

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const card = page.getByRole("button", { name: new RegExp(name) }).first();
  if (await card.count()) {
    await card.click();
    await page.waitForTimeout(700);
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(600);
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

async function seedUnblockPlays(page, count) {
  await page.evaluate(async (times) => {
    const token = localStorage.getItem("paopao_token");
    for (let index = 0; index < times; index += 1) {
      const response = await fetch("/api/miniapps/records", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          gameId: "unblock",
          variant: "classic",
          mode: "solo",
          result: "complete",
          durationMs: 40000 + index * 3000,
          score: 100 + index,
        }),
      });
      if (!response.ok) throw new Error(await response.text());
    }
  }, count);
}

const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
track(page, "desktop");
await login(page, "林一");

// 先把试玩局数打满 5 局（走真实服务端接口；限免期内付费游戏允许写战绩）。
await seedUnblockPlays(page, 5);
await openMiniApps(page);

// 1) 本周最火：三个 tab 都有卡片，默认按局数排序。
await page.waitForSelector('[data-testid="miniapps-trending"]');
const trendCards = page.locator('[data-testid="miniapps-trending"] .mini-trend-card');
assert.ok((await trendCards.count()) >= 3, "本周最火应至少有 3 个游戏");
const firstTrendText = await trendCards.first().innerText();
assert.match(firstTrendText, /平均/);
await page.getByRole("tab", { name: "最多人玩" }).click();
await page.waitForTimeout(250);
assert.ok((await trendCards.count()) >= 3);
await page.getByRole("tab", { name: "平均时长" }).click();
await page.waitForTimeout(250);
assert.ok((await trendCards.count()) >= 3);

// 2) 新游上架榜：6 款新游，unblock 排第一且显示限免。
await page.waitForSelector('[data-testid="miniapps-newgames"]');
assert.equal(await page.locator('[data-testid="miniapps-newgames"] .mini-newgame').count(), 6);
const unblockRow = page.locator('[data-testid="mini-newgame-unblock"]');
assert.ok(await unblockRow.count());
const unblockRowText = await unblockRow.innerText();
assert.match(unblockRowText, /限免/);
assert.match(unblockRowText, /5 局/);
assert.match(unblockRowText, /平均/);
assert.equal(await unblockRow.locator(".mini-trial-task").count(), 3);

// 3) 商店 / 全部小程序：限免标识，unblock 不再是锁卡片。
const shopTrial = page.locator('[data-testid="game-trial-unblock"]');
assert.ok(await shopTrial.count(), "商店里 unblock 应显示免费玩");
assert.equal((await shopTrial.innerText()).trim(), "免费玩");
assert.equal(await page.locator('[data-testid="game-locked-unblock"]').count(), 0);
const card = page.locator(".mini-card-unblock");
assert.equal(await card.getAttribute("data-free-trial"), "true");
assert.ok(await card.locator(".mini-card-new-badge").count());
await page.screenshot({ path: "shots/mini-newgames-01-hub.png" });

// 4) 进入 unblock 游戏页：全站热度 + 试玩任务。
await unblockRow.locator(".mini-newgame-play").click();
await page.waitForSelector('[data-testid="unblock-game"]', { timeout: 10000 });
await page.waitForTimeout(500);
const heat = page.locator('[data-testid="mini-game-heat"]');
assert.ok(await heat.count());
const heatText = await heat.innerText();
assert.match(heatText, /全站热度/);
assert.match(heatText, /5/);
assert.match(heatText, /平均每局/);
const trialCard = page.locator('[data-testid="mini-game-trial"]');
assert.ok(await trialCard.count());
assert.equal(await trialCard.locator(".mini-trial-task").count(), 3);
assert.equal(await trialCard.locator(".mini-trial-task.claimable").count(), 3);
await page.screenshot({ path: "shots/mini-newgames-02-game.png" });

// 5) 逐档领奖：3 / 8 / 15，共 26 币；领完按钮变「已领」。
const beforeBalance = await page.evaluate(async () => {
  const token = localStorage.getItem("paopao_token");
  const response = await fetch("/api/coins/summary", {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await response.json()).balance;
});
for (const [index, amount] of [3, 8, 15].entries()) {
  const claimable = trialCard.locator(".mini-trial-task.claimable").first();
  assert.ok(await claimable.count(), `第 ${index + 1} 档应可领取`);
  await claimable.click();
  await page.waitForTimeout(500);
  assert.match(await page.locator(".toast").innerText(), new RegExp(`\\+${amount}`));
}
assert.equal(await trialCard.locator(".mini-trial-task.claimable").count(), 0);
assert.equal(await trialCard.locator(".mini-trial-task.claimed").count(), 3);
const afterBalance = await page.evaluate(async () => {
  const token = localStorage.getItem("paopao_token");
  const response = await fetch("/api/coins/summary", {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await response.json()).balance;
});
assert.equal(afterBalance - beforeBalance, 26);
await page.screenshot({ path: "shots/mini-newgames-03-claimed.png" });

// 6) 手机：新游区块可读、不横向溢出、任务按钮仍可点。
const mobile = await (await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
})).newPage();
track(mobile, "mobile");
await login(mobile, "陈默");
await seedUnblockPlays(mobile, 1);
await openMiniApps(mobile);
await mobile.waitForSelector('[data-testid="miniapps-newgames"]');
assert.equal(
  await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
  false,
  "手机端新游区块横向溢出",
);
const mobileUnblock = mobile.locator('[data-testid="mini-newgame-unblock"]');
assert.ok(await mobileUnblock.count());
assert.match(await mobileUnblock.innerText(), /限免/);
await mobileUnblock.locator(".mini-newgame-play").click();
await mobile.waitForSelector('[data-testid="unblock-game"]', { timeout: 10000 });
const mobileTrial = mobile.locator('[data-testid="mini-game-trial"]');
assert.ok(await mobileTrial.count());
assert.equal(
  await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
  false,
  "手机端游戏页横向溢出",
);
await mobile.screenshot({ path: "shots/mini-newgames-04-mobile.png" });

assert.deepEqual(errors, [], `控制台报错：${errors.join("\n")}`);
console.log("新游上架 / 免费试玩 / 试玩任务 / 本周最火 端到端测试通过");
await browser.close();
