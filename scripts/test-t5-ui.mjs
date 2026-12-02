/**
 * T5 · UI 探针 A：金币中心 / 礼物与亲密度 / 小程序 hub（含 61 款入口点击 + 商店购买）
 *
 * 用法：
 *   BASE_URL=http://127.0.0.1:8860 node dsh-scratchpad/team-t5/probe-ui-a.mjs
 *
 * 断言失败不中断，最后汇总；截图存 shots/audit-t5-*.png。
 */
import { chromium } from "playwright";
import { createReport } from "../dsh-scratchpad/audit-kit.mjs";
import { MINI_GAMES } from "../shared/miniapps.ts";
import { COIN_PREMIUM_GAMES as PREMIUM } from "../shared/coins.ts";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8860").replace(/\/$/, "");
const report = createReport("T5 UI 探针 A");
const errors = [];

/* ═══════════════════════ 工具 ═══════════════════════ */
async function apiRaw(token, method, pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function apiOk(token, method, pathname, body) {
  const r = await apiRaw(token, method, pathname, body);
  if (r.status >= 400) throw new Error(`${method} ${pathname} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
async function apiLogin(phone) {
  const r = await apiRaw(null, "POST", "/api/auth/login", { phone, code: "123456" });
  if (r.status !== 200) throw new Error(`登录 ${phone} 失败 ${r.status}`);
  return r.data;
}
async function register(phone, name) {
  const r = await apiRaw(null, "POST", "/api/auth/register", { phone, name, password: "t5-probe-123" });
  if (r.status !== 200) {
    const l = await apiRaw(null, "POST", "/api/auth/login", { phone, password: "t5-probe-123" });
    return l.data;
  }
  await apiOk(r.data.token, "POST", "/api/me/onboarding-seen", {});
  return r.data;
}

let browser;
const pages = [];
const pageErrors = [];
async function openApp(token, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: Boolean(options.isMobile),
    hasTouch: Boolean(options.hasTouch),
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
  });
  await context.addInitScript(
    ({ token: value, appearance, extra }) => {
      try {
        localStorage.setItem("paopao_token", value);
        localStorage.setItem("paopao-appearance", appearance ?? "light");
        for (const [key, item] of Object.entries(extra ?? {})) localStorage.setItem(key, String(item));
      } catch {}
    },
    { token, appearance: options.appearance ?? "light", extra: options.extraStorage },
  );
  const page = await context.newPage();
  pages.push(page);
  page.on("pageerror", (e) => pageErrors.push(`[${options.label ?? "page"}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("Failed to load resource")) pageErrors.push(`[${options.label ?? "page"}] console: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) pageErrors.push(`[${options.label ?? "page"}] HTTP ${r.status()} ${r.url()}`);
  });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 25000 });
  await page.waitForTimeout(options.settle ?? 900);
  return page;
}

const isVisible = async (page, selector, timeout = 0) => {
  try {
    const locator = page.locator(selector).first();
    if (timeout) await locator.waitFor({ state: "visible", timeout });
    return await locator.isVisible();
  } catch {
    return false;
  }
};
const waitVisible = async (page, selector, timeout = 5000) => {
  try {
    await page.locator(selector).first().waitFor({ state: "visible", timeout });
    return true;
  } catch {
    return false;
  }
};
const text = async (page, selector) => (await page.locator(selector).first().textContent().catch(() => "")) ?? "";
const count = (page, selector) => page.locator(selector).count();
/** DOM click：绕过宠物 / 浮层命中测试，专门验证「按钮有没有接到 handler」。 */
async function domClick(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    el.click();
    return true;
  }, selector);
}
async function shot(page, name) {
  const path = `shots/audit-t5-${name}.png`;
  await page.screenshot({ path });
  return path;
}
/** 侧栏金币胶囊 → 金币中心 */
async function openCoinCenter(page) {
  if (await isVisible(page, '[data-testid="coin-center"]')) return true;
  const clicked = await domClick(page, '[data-testid="coin-balance"]');
  if (!clicked) return false;
  return waitVisible(page, '[data-testid="coin-center"]', 5000);
}
/** 打开小程序 hub：底部快捷栏「打开小程序」→ 发现页入口兜底 */
async function openMiniApps(page) {
  if (await isVisible(page, '[data-testid="miniapps-hub"]')) return true;
  const selectors = ['.sidebar-foot [aria-label="打开小程序"]', '[aria-label="打开小程序"]', '[data-testid="dock-mini"]'];
  for (const selector of selectors) {
    if ((await count(page, selector)) > 0 && (await domClick(page, selector))) {
      if (await waitVisible(page, '[data-testid="miniapps-hub"]', 8000)) return true;
    }
  }
  const discover = page.locator('.sidebar-tab[data-tab="discover"]').first();
  if (await discover.count()) {
    await discover.click({ force: true }).catch(() => {});
    await page.waitForTimeout(400);
    if (await domClick(page, '[aria-label="打开小程序"]')) {
      if (await waitVisible(page, '[data-testid="miniapps-hub"]', 8000)) return true;
    }
  }
  return false;
}
async function openConversation(page, name) {
  const row = page.locator(".conversation", { hasText: name }).first();
  if (!(await row.count())) return false;
  await row.click({ force: true }).catch(() => {});
  await page.waitForTimeout(500);
  return true;
}

/* ═══════════════════════ 启动 & 账号 ═══════════════════════ */
browser = await chromium.launch({ headless: true });
const lin = await apiLogin("13800000001");
const su = await apiLogin("13800000002");
const chen = await apiLogin("13800000003");
const admin = await apiLogin("13800000004");

/* 给林一补足金币：小程序入口全量点击前先把 7 款付费游戏全部解锁 */
{
  const sum = await apiOk(lin.token, "GET", "/api/coins/summary");
  const owned = new Set(sum.premiumGames.filter((g) => g.owned).map((g) => g.gameId));
  const need = sum.premiumGames.filter((g) => !owned.has(g.gameId)).reduce((acc, g) => acc + g.price, 0);
  if (sum.balance < need) {
    await apiOk(admin.token, "POST", "/api/admin/coins/gifts", {
      toUserId: lin.user.id,
      amount: need - sum.balance + 200,
      note: "T5 UI 探针补币",
    });
  }
  for (const game of sum.premiumGames) {
    if (owned.has(game.gameId)) continue;
    const r = await apiRaw(lin.token, "POST", `/api/miniapps/${game.gameId}/unlock`, {});
    if (r.status >= 400) report.check(`解锁 ${game.gameId} 供入口检查`, false, `${r.status} ${JSON.stringify(r.data)}`);
  }
}

/* ═══════════════════════ 1. 金币中心 ═══════════════════════ */
{
  const page = await openApp(chen.token, { label: "coin" });
  const opened = await openCoinCenter(page);
  report.check("金币中心：侧栏胶囊可打开", opened);
  if (opened) {
    const summary = await apiOk(chen.token, "GET", "/api/coins/summary");
    const balanceText = (await text(page, '[data-testid="coin-balance-value"]')).replace(/[^0-9]/g, "");
    report.check("金币中心：余额大数字与接口一致", Number(balanceText) === summary.balance, `页面 ${balanceText} / 接口 ${summary.balance}`);
    // 任务分区：5 组
    const groupCount = await count(page, ".coin-task-group");
    report.check("金币中心：每日任务按 5 组分区", groupCount === 5, `实际 ${groupCount} 组`);
    const taskCards = await count(page, '[data-testid^="coin-task-"]:not([data-testid^="coin-task-progress-"])');
    report.check("金币中心：任务卡数量 = 规则数", taskCards === summary.rules.length, `卡片 ${taskCards} / 规则 ${summary.rules.length}`);
    // 签到
    const checkin = page.locator('[data-testid="coin-checkin"]');
    if (await checkin.count()) {
      const before = await apiOk(chen.token, "GET", "/api/coins/summary");
      if (!before.checkin.checkedInToday) {
        await checkin.first().click({ force: true });
        await page.waitForTimeout(900);
        const after = await apiOk(chen.token, "GET", "/api/coins/summary");
        report.check("金币中心：签到成功（接口 checkedInToday=true）", after.checkin.checkedInToday === true);
        report.check("金币中心：签到后余额 +10", after.balance === before.balance + 10, `${before.balance} → ${after.balance}`);
        report.check("金币中心：签到达按钮变「已签到」", /已签到/.test(await text(page, '[data-testid="coin-checkin"]')));
        report.check("金币中心：连续签到天数文案出现", /连续\s*\d+\s*天/.test(await text(page, '[data-testid="coin-checkin-streak"]')));
      } else {
        report.check("金币中心：已签到状态展示", /已签到/.test(await text(page, '[data-testid="coin-checkin"]')));
      }
    } else {
      report.check("金币中心：出现签到按钮", false);
    }
    // 明细
    const txCount = await count(page, '[data-testid="coin-tx-item"]');
    report.check("金币中心：明细列表有条目", txCount > 0, `${txCount} 条`);
    report.check("金币中心：明细含「第一次见面礼」", (await text(page, '[data-testid="coin-tx-list"]')).includes("见面礼"));
    // 命名
    const coinInput = page.locator('[data-testid="coin-name-input"]').first();
    const avatarInput = page.locator('[data-testid="avatar-name-input"]').first();
    if ((await coinInput.count()) && (await avatarInput.count())) {
      await coinInput.fill("审计币");
      await avatarInput.fill("审计泡");
      await page.locator('[data-testid="coin-name-save"]').first().click({ force: true });
      await page.waitForTimeout(1000);
      const renamed = await apiOk(chen.token, "GET", "/api/coins/summary");
      report.check("金币中心：改名保存成功", renamed.coinName === "审计币" && renamed.avatarName === "审计泡", `${renamed.coinName}/${renamed.avatarName}`);
      // 侧栏胶囊文案跟随
      await page.locator('[data-testid="coin-center-close"]').first().click({ force: true }).catch(() => {});
      await page.waitForTimeout(600);
      report.check("金币中心：侧栏胶囊同步新币名", (await text(page, ".sidebar, .app-shell")).includes("审计币"));
      // 恢复默认
      await openCoinCenter(page);
      await page.locator('[data-testid="coin-name-input"]').first().fill("");
      await page.locator('[data-testid="avatar-name-input"]').first().fill("");
      await page.locator('[data-testid="coin-name-save"]').first().click({ force: true });
      await page.waitForTimeout(900);
      const restored = await apiOk(chen.token, "GET", "/api/coins/summary");
      report.check("金币中心：清空恢复默认名", restored.coinName === "泡泡币" && restored.avatarName === "小泡泡", `${restored.coinName}/${restored.avatarName}`);
    } else {
      report.check("金币中心：找到命名输入框", false);
    }
    await shot(page, "coin-center-desktop");
    await page.locator('[data-testid="coin-center-close"]').first().click({ force: true }).catch(() => {});
  }
  // 手机 + 深色
  const mobile = await openApp(chen.token, {
    label: "coin-mobile",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    appearance: "dark",
  });
  const mobileOpened = (await isVisible(mobile, '[data-testid="coin-center"]')) || (await (async () => {
    // 手机端入口在「我」页 / 底部，先点「我」
    await mobile.locator('.sidebar-tab[data-tab="me"]').first().click({ force: true }).catch(() => {});
    await mobile.waitForTimeout(400);
    return (await domClick(mobile, '[data-testid="coin-balance"]')) && (await waitVisible(mobile, '[data-testid="coin-center"]', 5000));
  })());
  report.check("金币中心：手机端能打开", Boolean(mobileOpened));
  if (mobileOpened) {
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    report.check("金币中心：手机端无横向溢出", overflow <= 1, `溢出 ${overflow}px`);
    await shot(mobile, "coin-center-mobile-dark");
  }
}

/* ═══════════════════════ 2. 礼物与亲密度 ═══════════════════════ */
{
  const page = await openApp(lin.token, { label: "gift" });
  const conv = await openConversation(page, "苏晚");
  report.check("礼物：打开和苏晚的单聊", conv);
  const summary = await apiOk(lin.token, "GET", "/api/gifts/summary");
  const friend = summary.friends.find((f) => f.userId === su.user.id);
  const giftBtn = page.locator('[aria-label="送礼物"]').first();
  report.check("礼物：单聊头部有礼物按钮", (await giftBtn.count()) > 0);
  if ((await giftBtn.count()) > 0) {
    await giftBtn.click({ force: true });
    const boxOpened = await waitVisible(page, '[data-testid="gift-box"]', 5000);
    report.check("礼物：礼物中心弹窗打开", boxOpened);
    if (boxOpened) {
      report.check("礼物：好友列表非空", (await count(page, '[data-testid="gift-friend-item"]')) > 0);
      report.check("礼物：礼物网格 10 件", (await count(page, '[data-testid="gift-item"]')) === 10, `实际 ${await count(page, '[data-testid="gift-item"]')}`);
      const balanceText = (await text(page, '[data-testid="gift-balance"]')).replace(/[^0-9]/g, "");
      report.check("礼物：余额显示与接口一致", Number(balanceText) === summary.balance, `页面 ${balanceText} / 接口 ${summary.balance}`);
      report.check("礼物：和 TA 的今日剩余额度显示", (await text(page, '[data-testid="gift-today-remaining"]')).length > 0);
      // 选玫瑰送出
      const rose = page.locator('[data-testid="gift-item"]', { hasText: "玫瑰" }).first();
      if (await rose.count()) {
        await rose.click({ force: true });
        await page.waitForTimeout(300);
        const note = page.locator('[data-testid="gift-note"]').first();
        if (await note.count()) await note.fill("T5 UI 探针");
        const before = await apiOk(lin.token, "GET", "/api/gifts/summary");
        await page.locator('[data-testid="gift-send"]').first().click({ force: true });
        await page.waitForTimeout(1500);
        const after = await apiOk(lin.token, "GET", "/api/gifts/summary");
        const afterFriend = after.friends.find((f) => f.userId === su.user.id);
        report.check("礼物：送出后余额 −50", after.balance === before.balance - 50, `${before.balance} → ${after.balance}`);
        report.check("礼物：送出后亲密度增加 10", afterFriend.total === (friend?.total ?? 0) + 10, `${friend?.total} → ${afterFriend.total}`);
        report.check("礼物：弹窗提示成功", (await text(page, ".notice, .toast, [data-testid='gift-box']")).includes("玫瑰") || (await page.locator(".toast").count()) > 0);
      }
      await shot(page, "gift-box");
      await page.locator('[data-testid="gift-box-close"]').first().click({ force: true }).catch(() => {});
      await page.waitForTimeout(500);
      // 聊天里出现礼物卡片
      report.check("礼物：聊天里出现礼物卡片", (await count(page, '[data-testid="gift-message"]')) > 0, `${await count(page, '[data-testid="gift-message"]')} 张`);
    }
  }
  // 手机 + 深色
  const mobile = await openApp(lin.token, {
    label: "gift-mobile",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    appearance: "dark",
  });
  await openConversation(mobile, "苏晚");
  const mobileBtn = mobile.locator('[aria-label="送礼物"]').first();
  let mobileOk = false;
  if (await mobileBtn.count()) {
    await mobileBtn.click({ force: true });
    mobileOk = await waitVisible(mobile, '[data-testid="gift-box"]', 5000);
  }
  report.check("礼物：手机端打开礼物中心", mobileOk);
  if (mobileOk) {
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    report.check("礼物：手机端无横向溢出", overflow <= 1, `溢出 ${overflow}px`);
    await shot(mobile, "gift-mobile-dark");
  }
}

/* ═══════════════════════ 3. 小程序 hub + 61 款入口 ═══════════════════════ */
{
  const page = await openApp(lin.token, { label: "mini" });
  const hubOpened = await openMiniApps(page);
  report.check("小程序：hub 能打开", hubOpened);
  if (hubOpened) {
    // hub 先渲染骨架再出卡片：轮询等第一张卡
    for (let i = 0; i < 40 && (await count(page, ".mini-card")) === 0; i += 1) await page.waitForTimeout(250);
    const cardCount = await count(page, ".mini-card");
    report.check("小程序：全部卡片 = 61 款", cardCount === 61, `实际 ${cardCount}`);
    const shopCount = await count(page, ".mini-shop-card");
    report.check("小程序：商店 = 7 款付费游戏", shopCount === 7, `实际 ${shopCount}`);
    // 分类筛选
    const categoryButtons = page.locator(".mini-category, .mini-filter, .mini-chip");
    const categoryCount = await categoryButtons.count();
    report.check("小程序：存在分类筛选按钮", categoryCount > 0, `${categoryCount} 个`);
    // 搜索
    const search = page.locator('.miniapps-hub input[type="search"], .miniapps-hub input[placeholder*="搜"]').first();
    if (await search.count()) {
      await search.fill("扫雷");
      await page.waitForTimeout(600);
      const hit = await count(page, ".mini-card");
      report.check("小程序：搜索「扫雷」过滤到 1 款", hit === 1, `实际 ${hit}`);
      await search.fill("");
      await page.waitForTimeout(400);
    } else {
      report.check("小程序：找到搜索框", false, "未找到输入框");
    }
    // 61 款入口点击 → 游戏页 → 返回 hub
    const failed = [];
    for (const game of MINI_GAMES) {
      const selector = `.mini-card-${game.id} .mini-card-cover-btn`;
      const clicked = await domClick(page, selector);
      if (!clicked) {
        failed.push(`${game.id}(卡片缺失)`);
        continue;
      }
      const opened = await waitVisible(page, `[data-testid="mini-game-${game.id}"]`, 5000);
      if (!opened) {
        failed.push(`${game.id}(点了没反应)`);
        // 兜底：确认还在 hub 还是已经离开
        const stillHub = await isVisible(page, '[data-testid="miniapps-hub"]');
        if (!stillHub) {
          await page.keyboard.press("Escape").catch(() => {});
          await page.waitForTimeout(300);
        }
        continue;
      }
      const back = await domClick(page, '.miniapps-back[aria-label="返回小程序"]');
      if (!back) failed.push(`${game.id}(无返回按钮)`);
      const backOk = await waitVisible(page, '[data-testid="miniapps-hub"]', 5000);
      if (!backOk) failed.push(`${game.id}(返回首页失败)`);
    }
    report.check(`小程序：${MINI_GAMES.length} 款入口点击 + 返回首页全部正常`, failed.length === 0, failed.slice(0, 12).join(", "));
    // 回聊天
    const backChat = await domClick(page, '.miniapps-back[aria-label="返回聊天"]');
    report.check("小程序：hub 返回聊天按钮可用", backChat);
  }
  // 商店购买流程（全新账号 P）
  const fresh = await register(`166${String(Date.now()).slice(-8)}`, "T5购买探针");
  // 先拉一次金币 summary 触发展懒创建（新手礼 50），余额 50 < 59 用于余额不足断言
  await apiOk(fresh.token, "GET", "/api/coins/summary");
  const shop = await openApp(fresh.token, { label: "shop" });
  const shopHub = await openMiniApps(shop);
  report.check("商店：全新账号能打开小程序", shopHub);
  if (shopHub) {
    const shopVisible = await waitVisible(shop, '[data-testid="miniapps-shop"]', 8000);
    report.check("商店：商店区块出现", shopVisible);
    for (let i = 0; i < 40 && (await count(shop, '[data-testid^="game-buy-"]')) === 0; i += 1) await shop.waitForTimeout(250);
    const buyBtn = shop.locator('[data-testid="game-buy-tetris"]').first();
    report.check("商店：未拥有游戏有购买按钮", (await buyBtn.count()) > 0);
    if (await buyBtn.count()) {
      await buyBtn.click({ force: true });
      await shop.waitForTimeout(900);
      const shortfallShown = await isVisible(shop, '[data-testid="game-unlock-shortfall"]');
      const pageText = (await shop.locator(".modal-card").first().textContent().catch(() => "")) ?? "";
      report.check("商店：余额不足时弹解锁说明（还差 N 币）", shortfallShown || /还差\s*\d+/.test(pageText), pageText.slice(0, 140));
      const earnShown = (await count(shop, '[data-testid="game-unlock-earn"]')) > 0;
      report.check("商店：余额不足有「去金币中心赚币」引导", earnShown);
      await shot(shop, "miniapps-shop-shortfall");
      // 关闭短弹层
      const closeBtn = shop.locator('.modal-card .icon-btn[aria-label="关闭"]').first();
      if (await closeBtn.count()) await closeBtn.click({ force: true }).catch(() => {});
      else await shop.keyboard.press("Escape").catch(() => {});
      await shop.waitForTimeout(500);
      // 点「去金币中心赚币」应打开金币中心
      if (earnShown) {
        // 重新点一次购买拿回弹层再点引导按钮
        await buyBtn.click({ force: true });
        await shop.waitForTimeout(700);
        const earn = shop.locator('[data-testid="game-unlock-earn"]').first();
        if (await earn.count()) {
          await earn.click({ force: true });
          const coinOpened = await waitVisible(shop, '[data-testid="coin-center"]', 6000);
          report.check("商店：点「去金币中心赚币」打开金币中心", coinOpened);
          const coinClose = shop.locator('[data-testid="coin-center-close"]').first();
          if (await coinClose.count()) await coinClose.click({ force: true }).catch(() => {});
          await shop.waitForTimeout(500);
        }
        const closeBtn2 = shop.locator('.modal-card .icon-btn[aria-label="关闭"]').first();
        if (await closeBtn2.count()) await closeBtn2.click({ force: true }).catch(() => {});
        await shop.waitForTimeout(400);
      }
    }
    // 补够后购买 39 币数独
    await apiOk(admin.token, "POST", "/api/admin/coins/gifts", { toUserId: fresh.user.id, amount: 100, note: "T5 购买探针补币" });
    await shop.reload({ waitUntil: "domcontentloaded" });
    await shop.waitForSelector(".app-shell", { timeout: 20000 });
    await shop.waitForTimeout(1100);
    await openMiniApps(shop);
    await waitVisible(shop, '[data-testid="miniapps-shop"]', 8000);
    for (let i = 0; i < 40 && (await count(shop, '[data-testid="game-buy-sudoku"]')) === 0; i += 1) await shop.waitForTimeout(250);
    const buySudoku = shop.locator('[data-testid="game-buy-sudoku"]').first();
    if (await buySudoku.count()) {
      await buySudoku.click({ force: true });
      const confirmDialog = await waitVisible(shop, '[data-testid="game-unlock-confirm"]', 5000);
      report.check("商店：余额充足时弹解锁确认弹窗", confirmDialog);
      if (confirmDialog) {
        // game-unlock-confirm 本身就是确认按钮
        await shop.locator('[data-testid="game-unlock-confirm"]').first().click({ force: true });
        await shop.waitForTimeout(1500);
        const owned = await apiOk(fresh.token, "GET", "/api/coins/summary");
        report.check("商店：购买数独成功（接口 owned=true）", owned.premiumGames.find((g) => g.gameId === "sudoku")?.owned === true);
        // 契约：解锁成功后直接进入该游戏
        const enteredGame = await waitVisible(shop, '[data-testid="mini-game-sudoku"]', 6000);
        report.check("商店：解锁成功后直接进入游戏", enteredGame);
        if (enteredGame) {
          await domClick(shop, '.miniapps-back[aria-label="返回小程序"]');
          await waitVisible(shop, '[data-testid="miniapps-hub"]', 6000);
        }
        for (let i = 0; i < 40 && (await count(shop, '.mini-card')) === 0; i += 1) await shop.waitForTimeout(250);
        const ownedBadge = await waitVisible(shop, '[data-testid="game-owned-sudoku"]', 6000);
        report.check("商店：回到 hub 后商店显示「已拥有」", ownedBadge);
        report.check("商店：购买后锁消失", (await count(shop, '[data-testid="game-locked-sudoku"]')) === 0);
        await shot(shop, "miniapps-shop-owned");
        // 刷新后仍已拥有
        await shop.reload({ waitUntil: "domcontentloaded" });
        await shop.waitForSelector(".app-shell", { timeout: 20000 });
        await shop.waitForTimeout(1100);
        await openMiniApps(shop);
        for (let i = 0; i < 60 && (await count(shop, '[data-testid="game-owned-sudoku"]')) === 0; i += 1) await shop.waitForTimeout(250);
        report.check("商店：刷新后仍显示「已拥有」", (await count(shop, '[data-testid="game-owned-sudoku"]')) > 0);
        report.check("商店：刷新后全部小程序卡片里数独不带锁", (await count(shop, '[data-testid="game-locked-sudoku"]')) === 0);
      }
    } else {
      report.check("商店：找到数独购买按钮", false);
    }
  }
}

/* ═══════════════════════ 汇总 ═══════════════════════ */
report.check("全程无 pageerror / console.error / 5xx", pageErrors.length === 0, pageErrors.slice(0, 6).join(" | "));
const passed = report.summary();
if (pageErrors.length) console.log("页面错误：\n" + pageErrors.slice(0, 12).join("\n"));
for (const page of pages) await page.context().close().catch(() => {});
await browser.close().catch(() => {});
process.exit(passed ? 0 : 1);
