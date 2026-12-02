// 《帝国反击》小程序端到端回归：双浏览器建房/加入 → 反抗军选基地 → 帝国激活移动 →
// 认输结算 → 战绩/排行榜落库 → 再来一局；同时覆盖移动端布局与 JS 异常。
//
// 前置：先起一个测试服务（不要污染开发库）：
//   rm -f .data/empire-e2e.db*
//   PORT=8897 DB_PATH="$PWD/.data/empire-e2e.db" node server/src/index.ts &
//   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
//     BASE_URL=http://127.0.0.1:8897 node scripts/test-empire-strikes.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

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
}

async function openMiniApps(page) {
  const back = page.getByRole("button", { name: "返回", exact: true });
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

const contextA = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const contextB = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const pageA = await contextA.newPage();
const pageB = await contextB.newPage();
track(pageA, "empire");
track(pageB, "rebel");

try {
  await login(pageA, "林一");
  await login(pageB, "苏晚");
  await openMiniApps(pageA);
  await openMiniApps(pageB);

  // 1) 打开帝国反击，创建房间
  await openGame(pageA, "帝国反击");
  await pageA.waitForSelector('[data-testid="es-game"]', { timeout: 10000 });
  await pageA.screenshot({ path: "shots/mini-empire-01-lobby.png" });
  await pageA.getByRole("button", { name: "创建房间" }).click();
  await pageA.waitForSelector(".online-code strong", { timeout: 15000 });
  const roomCode = (await pageA.locator(".online-code strong").first().innerText()).trim();
  assert.match(roomCode, /^[A-Z0-9]{5}$/, `房间码格式异常：${roomCode}`);
  console.log("房间码:", roomCode);
  await pageA.screenshot({ path: "shots/mini-empire-02-waiting.png" });

  // 2) 对手加入
  await openGame(pageB, "帝国反击");
  await pageB.waitForSelector('[data-testid="es-game"]', { timeout: 10000 });
  await pageB.locator('input[placeholder="例如 K7M4Q"]').fill(roomCode);
  await pageB.getByRole("button", { name: "加入", exact: true }).click();

  await pageA.waitForSelector('[data-testid="es-board"]', { timeout: 15000 });
  await pageB.waitForSelector('[data-testid="es-board"]', { timeout: 15000 });
  console.log("双端进入战场");

  // 3) 反抗军（后手）选秘密基地；帝国等待
  const basePick = pageB.locator('[data-testid^="es-basepick-"]').first();
  await basePick.waitFor({ timeout: 15000 });
  const candidateCount = await pageB.locator('[data-testid^="es-basepick-"]').count();
  assert.ok(candidateCount >= 5, `候选基地数量异常：${candidateCount}`);
  await basePick.click();
  await pageB.waitForTimeout(900);
  await pageA.waitForSelector('[data-testid="es-pass"]', { timeout: 15000 });
  const empireTurn = (await pageA.locator('[data-testid="es-turn-label"]').innerText()).trim();
  assert.match(empireTurn, /你的行动回合|帝国/, `选基地后应轮到帝国，实际：${empireTurn}`);
  await pageA.locator('[data-testid^="es-activate-"]').first().waitFor({ timeout: 10000 });
  console.log("布防完成，轮到:", empireTurn);
  await pageA.screenshot({ path: "shots/mini-empire-03-empire-turn.png" });

  // 4) 帝国激活舰队并移动
  const activate = pageA.locator('[data-testid^="es-activate-"]').first();
  await activate.waitFor({ timeout: 10000 });
  await activate.click();
  await pageA.waitForSelector('[data-testid="es-endact"]', { timeout: 10000 });
  const reachable = pageA.locator(".es-hex.is-reach").first();
  await reachable.waitFor({ timeout: 10000 });
  const reachCount = await pageA.locator(".es-hex.is-reach").count();
  assert.ok(reachCount > 0, "激活后没有可达格");
  await reachable.click();
  await pageA.waitForTimeout(900);
  console.log("帝国移动成功，可达格:", reachCount);
  await pageA.screenshot({ path: "shots/mini-empire-04-moved.png" });

  // 5) 结束激活 → 结束指挥，交给反抗军
  await pageA.locator('[data-testid="es-endact"]').click();
  await pageA.waitForTimeout(700);
  const pass = pageA.locator('[data-testid="es-pass"]');
  if (await pass.count()) {
    await pass.click();
    await pageA.waitForTimeout(800);
  }

  // 6) 反抗军认输 → 双端结算
  await pageB.locator('[data-testid="es-concede"]').click();
  const confirm = pageB.locator('[data-testid="es-concede-confirm"]');
  if (await confirm.count()) await confirm.click();
  await pageA.waitForSelector('[data-testid="es-result"]', { timeout: 20000 });
  await pageB.waitForSelector('[data-testid="es-result"]', { timeout: 20000 });
  const resultA = (await pageA.locator('[data-testid="es-result"]').innerText()).trim();
  const resultB = (await pageB.locator('[data-testid="es-result"]').innerText()).trim();
  console.log("帝国端结算:", resultA.replace(/\s+/g, " ").slice(0, 60));
  console.log("反抗军端结算:", resultB.replace(/\s+/g, " ").slice(0, 60));
  assert.match(resultA, /胜利|赢/, "认输后帝国端应显示胜利");
  assert.match(resultB, /失败|输/, "认输后反抗军端应显示失败");
  await pageA.screenshot({ path: "shots/mini-empire-05-result.png" });

  // 7) 战绩落库（含对手，联机胜场）
  const stats = await pageA.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch("/api/miniapps/overview", {
      headers: { Authorization: `Bearer ${token}` },
    });
    return response.json();
  });
  const stat = (stats.overview?.stats ?? []).find((item) => item.gameId === "empirestrikes");
  assert.ok(stat, "我的战绩里没有帝国反击");
  assert.ok(stat.wins >= 1, `帝国端应至少 1 胜，实际 ${stat.wins}`);
  const losses = await pageB.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch("/api/miniapps/overview", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await response.json();
    return (data.overview?.stats ?? []).find((item) => item.gameId === "empirestrikes")?.losses ?? 0;
  });
  assert.ok(losses >= 1, `反抗军端应至少 1 负，实际 ${losses}`);
  console.log("战绩:", `胜 ${stat.wins} / 总局 ${stat.plays}`, "对手失败数:", losses);

  // 8) 再来一局：双方投票后回到布防
  const rematchA = pageA.locator('[data-testid="es-rematch"]');
  const rematchB = pageB.locator('[data-testid="es-rematch"]');
  if ((await rematchA.count()) && (await rematchB.count())) {
    await rematchA.click();
    await pageA.waitForTimeout(600);
    await rematchB.click();
    await pageB.waitForTimeout(1200);
    await pageB.waitForSelector('[data-testid="es-board"]', { timeout: 15000 });
    const rematchState = await pageB.evaluate(() => {
      const view = document.querySelector('[data-testid="es-turn-label"]');
      return view ? view.textContent?.trim() : "";
    });
    console.log("再来一局后:", rematchState);
    await pageA.screenshot({ path: "shots/mini-empire-06-rematch.png" });
  } else {
    console.log("（结算卡没有再来一局按钮，跳过）");
  }

  // 9) 移动端布局
  await pageB.setViewportSize({ width: 390, height: 844 });
  await pageB.waitForTimeout(800);
  await pageB.screenshot({ path: "shots/mini-empire-07-mobile.png" });
  const overflow = await pageB.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert.equal(overflow, false, "移动端出现横向溢出");
} finally {
  await browser.close();
}
assert.deepEqual(consoleErrors, [], `页面 JS 异常：${consoleErrors.join(" | ")}`);
console.log("\n✓ 帝国反击 E2E 全部通过");
