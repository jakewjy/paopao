// 小程序端到端回归：第二批新增游戏、平台过滤、知识问答快速匹配。
// 说明：完整历史用例在迭代中压缩为高风险链路冒烟，保证上线前核心路径可重复验证。
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";

const PREMIUM_GAME_IDS = [
  "sudoku", "minesweeper", "bubble", "unblock", "mahjong",
  "klondike", "tetris",
];

/** 测试环境直接写入解锁记录，避免 UI 回归依赖金币余额；不影响产品逻辑。 */
async function unlockPremiumFor(name) {
  if (!process.env.E2E_DB_PATH) return;
  const db = new DatabaseSync(process.env.E2E_DB_PATH);
  try {
    const user = db.prepare("SELECT id FROM users WHERE name = ?").get(name);
    if (!user) return;
    const insert = db.prepare(
      "INSERT OR IGNORE INTO game_unlocks (user_id, game_id, price, created_at) VALUES (?, ?, 0, ?)",
    );
    for (const gameId of PREMIUM_GAME_IDS) {
      insert.run(user.id, gameId, Date.now());
    }
  } finally {
    db.close();
  }
}

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ headless: true });
const consoleErrors = [];
const track = (page, label) => {
  page.on("pageerror", (error) => consoleErrors.push(`${label}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (text.includes("Failed to load resource")) return;
    consoleErrors.push(`${label}: ${text}`);
  });
};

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
  if (process.env.E2E_DB_PATH) {
    await unlockPremiumFor(name);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".app-shell", { timeout: 20000 });
    await page.waitForTimeout(700);
  }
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

async function openGame(page, name) {
  if (!(await page.locator('[data-testid="miniapps-hub"]').count())) {
    const back = page.getByRole("button", { name: "返回小程序" });
    if (await back.count()) await back.first().click({ force: true });
    await page.waitForSelector('[data-testid="miniapps-hub"]');
  }
  await page.getByRole("button", { name: `打开${name}` }).click();
  await page.waitForTimeout(500);
}

const pageA = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
const pageB = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
track(pageA, "desktop");
track(pageB, "desktop-b");
await login(pageA, "林一");
await login(pageB, "苏晚");
await openMiniApps(pageA);

// 目录与分类
assert.equal(await pageA.locator(".mini-card").count(), 65);
assert.equal(await pageA.locator(".mini-card-mahjong .mini-card-platform").innerText(), "仅电脑");
await pageA.getByRole("tab", { name: "竞技" }).click();
await pageA.waitForTimeout(250);
assert.equal(await pageA.locator(".mini-card").count(), 40);
await pageA.getByRole("tab", { name: "派对" }).click();
await pageA.waitForTimeout(250);
assert.equal(await pageA.locator(".mini-card").count(), 8);
await pageA.getByRole("tab", { name: "全部" }).click();
await pageA.waitForTimeout(250);
await pageA.screenshot({ path: "shots/mini-01-hub.png" });

// 「描述找游戏」：说一句想玩什么样的，识别成具体游戏并直接进入
await pageA.locator('[data-testid="mini-describe-open"]').click();
await pageA.waitForSelector('[data-testid="mini-describe"]', { timeout: 10000 });
await pageA.locator('[data-testid="mini-describe-example-0"]').click();
const describeHits = pageA.locator('[data-testid^="mini-describe-hit-"]');
await describeHits.first().waitFor({ timeout: 10000 });
assert.ok((await describeHits.count()) >= 2, "描述识别至少给出 2 款游戏");
const FREE_GAME_IDS = [
  "gomoku", "chess", "tictactoe", "connect4", "reversi", "jungle",
  "empirestrikes", "bingo", "trivia", "uno", "werewolf", "undercover",
  "drawguess", "doudizhu", "battleship", "pong",
];
const hitTestIds = await describeHits.evaluateAll((els) =>
  els.map((el) => el.getAttribute("data-testid") ?? ""),
);
const firstFreeHit = hitTestIds
  .map((id) => id.replace("mini-describe-hit-", ""))
  .find((id) => FREE_GAME_IDS.includes(id));
assert.ok(firstFreeHit, `示例「想和朋友一起联机下棋」识别结果异常：${hitTestIds.join(",")}`);
await pageA.screenshot({ path: "shots/mini-describe-search.png" });
await pageA.locator(`[data-testid="mini-describe-hit-${firstFreeHit}"]`).click();
await pageA.waitForSelector(`[data-testid="mini-game-${firstFreeHit}"]`, { timeout: 10000 });
await pageA.getByRole("button", { name: /返回小程序/ }).first().click();
await pageA.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 10000 });

// 搜索框里直接描述（不是游戏名）：按描述识别兜底，而不是只回「没找到」
const searchInput = pageA.locator('[data-testid="mini-search-input"]');
await searchInput.fill("下棋");
await pageA.waitForSelector('[data-testid="mini-describe-banner"]', { timeout: 10000 });
assert.ok((await pageA.locator(".mini-card").count()) > 0, "描述兜底应有游戏卡片");
await pageA.screenshot({ path: "shots/mini-describe-fallback.png" });

// 认不出来的描述：给出引导文案（而不是空白）
await pageA.locator('[data-testid="mini-describe-open"]').click();
await pageA.waitForSelector('[data-testid="mini-describe"]', { timeout: 10000 });
await pageA.locator('[data-testid="mini-describe-input"]').fill("原神");
await pageA.waitForSelector('[data-testid="mini-describe-empty"]', { timeout: 10000 });
await pageA.screenshot({ path: "shots/mini-describe-empty.png" });
await pageA.getByRole("button", { name: "知道了" }).click();
await pageA.waitForTimeout(300);
await searchInput.fill("");
await pageA.waitForTimeout(300);

// 第二批单机 + 电脑限定麻将
for (const [name, testId] of [
  ["猜单词", "wordguess-game"],
  ["方块拼图", "blockpuzzle-game"],
  ["倒水排序", "watersort-game"],
  ["麻将连连看", "mahjong-game"],
  ["点灯", "lightsout-game"],
  ["帝国反击", "es-game"],
]) {
  await openGame(pageA, name);
  await pageA.waitForSelector(`[data-testid="${testId}"]`, { timeout: 10000 });
  assert.equal(
    await pageA.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
    false,
    `${name} 桌面横向溢出`,
  );
}

// 回归：已经在小游戏里时，再点侧栏「小程序」应该回到小程序首页
// （之前 App 只 setView("mini")，MiniAppsView 里的 activeId 不变，点了完全没反应）
await pageA.locator('button[aria-label="打开小程序"]:visible').first().click();
await pageA.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 10000 });

// 移动端：电脑限定游戏不出现
const mobile = await (await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
})).newPage();
track(mobile, "mobile");
await login(mobile, "陈默");
await openMiniApps(mobile);
assert.equal(await mobile.locator(".mini-card").count(), 64);
assert.equal(await mobile.locator(".mini-card-mahjong").count(), 0);
for (const [name, testId] of [
  ["猜单词", "wordguess-game"],
  ["方块拼图", "blockpuzzle-game"],
  ["倒水排序", "watersort-game"],
  ["点灯", "lightsout-game"],
]) {
  await openGame(mobile, name);
  await mobile.waitForSelector(`[data-testid="${testId}"]`, { timeout: 10000 });
  assert.equal(
    await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
    false,
    `手机端 ${name} 横向溢出`,
  );
}
await mobile.screenshot({ path: "shots/mini-53-mobile-batch2.png" });

// 平板 768：同样不下发仅电脑游戏
const tablet = await (await browser.newContext({
  viewport: { width: 768, height: 1024 },
  isMobile: true,
  hasTouch: true,
})).newPage();
track(tablet, "tablet");
await login(tablet, "苏晚");
await openMiniApps(tablet);
assert.equal(await tablet.locator(".mini-card").count(), 64);
assert.equal(await tablet.locator(".mini-card-mahjong").count(), 0);

// 第二批补充 6 款
for (const [name, testId] of [
  ["找单词", "wordsearch-game"],
  ["华容道", "unblock-game"],
  ["三消", "match3-game"],
]) {
  await openGame(pageA, name);
  await pageA.waitForSelector(`[data-testid="${testId}"]`, { timeout: 10000 });
}
await pageA.screenshot({ path: "shots/mini-55-batch2b.png" });
for (const [name, testId] of [
  ["小丑扑克", "jokerpoker-game"],
  ["怪潮幸存者", "survivor-game"],
  ["地铁规划", "metro-game"],
  ["田园拼图", "tileville-game"],
  ["幸运老虎机", "luckyslots-game"],
]) {
  await openGame(pageA, name);
  await pageA.waitForSelector(`[data-testid="${testId}"]`, { timeout: 10000 });
}
await pageA.screenshot({ path: "shots/mini-56-steam.png" });
for (const [name, testId] of [
  ["塔防", "towerdefense-game"],
  ["迷你高尔夫", "minigolf-game"],
  ["水果忍者", "fruitninja-game"],
  ["过马路", "crossy-game"],
  ["弹弓小鸟", "slingshot-game"],
  ["割绳子", "cutrope-game"],
  ["汉诺塔", "hanoi-game"],
]) {
  await openGame(pageA, name);
  await pageA.waitForSelector(`[data-testid="${testId}"]`, { timeout: 10000 });
}
await pageA.screenshot({ path: "shots/mini-57-round3.png" });
for (const [name, testId] of [
  ["海战", "battleship-game"],
  ["数谜", "kakuro-game"],
  ["猜颜色", "mastermind-game"],
  ["投篮", "basketball-game"],
  ["飞镖", "darts-game"],
  ["迷宫", "maze-game"],
  ["播棋", "mancala-game"],
]) {
  await pageA.reload({ waitUntil: "networkidle" });
  await pageA.waitForSelector(".app-shell", { timeout: 20000 });
  await openMiniApps(pageA);
  await openGame(pageA, name);
  await pageA.waitForSelector(`[data-testid="${testId}"]`, { timeout: 10000 });
}
await pageA.screenshot({ path: "shots/mini-60-final.png" });

// 知识问答：快速匹配两人开局
await openGame(pageA, "知识问答");
await openMiniApps(pageB);
await openGame(pageB, "知识问答");
await pageA.locator('[data-testid="party-quick"]').click();
await pageB.locator('[data-testid="party-quick"]').click();
await pageA.waitForSelector('[data-testid="trivia-options"]', { timeout: 10000 });
await pageB.waitForSelector('[data-testid="trivia-options"]', { timeout: 10000 });
assert.equal(await pageA.locator('[data-testid="trivia-options"] button').count(), 4);
await pageA.locator('[data-testid="trivia-options"] button').first().click();
await pageB.locator('[data-testid="trivia-options"] button').nth(1).click();
await pageA.waitForTimeout(600);
await pageA.screenshot({ path: "shots/mini-54-trivia.png" });

assert.deepEqual(consoleErrors, [], `控制台报错：${consoleErrors.join("\n")}`);
console.log("小程序端到端测试通过：65 个游戏（手机/平板 64，麻将仅电脑）、平台过滤与知识问答快速匹配");
await browser.close();
