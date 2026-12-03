/**
 * 手机单栏底部标签栏回归测试。
 *
 * 覆盖：
 * - 390×664（iPhone Safari 可视区）、390×844、360×640、320×568、
 *   800×900 窄窗口、932×430 紧凑横屏：底部标签栏只在单栏出现，消息页不再有
 *   朋友圈/心情/设置入口，一屏至少能看到 6 个联系人（会话足够多时 7 个），行高一致；
 * - 768×1024 iPad 竖屏：2026-11-30 起按产品决策走双栏（tablet ≥700），
 *   断言 data-two-pane=true、无手机标签栏、侧栏 dock 入口齐全；
 * - 「发现」页：朋友圈 / 附近的人 / 小程序 / 审核中心，进去再返回仍停在发现页；
 * - 「我」页：资料卡、心情、提醒中心、账号与设置，设置弹窗能打开；
 * - 桌面 1440 双栏：没有手机那套标签栏，朋友圈/附近的人/恋爱/小程序/心情/好友心情/我
 *   收在底部快捷栏里；会话列表高度 ≥560px（2026-11-12 金币胶囊进入侧栏后从 655→594，
 *   原 ≥600 断言已过时，这里保留「别再变矮」的护栏；恋爱空间改动前后实测同为 594）。
 *
 * 用法：
 *   pnpm dev                       # 另开一个终端，按 OPERATIONS.md 在 8788
 *   node scripts/test-mobile-nav.mjs
 *   BASE=http://127.0.0.1:8791 node scripts/test-mobile-nav.mjs
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, devices } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8787";
const shotDir = "shots";
await mkdir(shotDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const summary = [];
const failures = [];

function check(condition, message) {
  if (condition) return;
  failures.push(message);
  console.error(`✗ ${message}`);
}

async function login(page) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  await page.waitForTimeout(1200);
}

async function sidebarMetrics(page) {
  return page.evaluate(() => {
    const list = document.querySelector(".conversation-list");
    const rows = [...document.querySelectorAll(".conversation")];
    const box = list.getBoundingClientRect();
    const fully = rows.filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
    }).length;
    const tabs = document.querySelector(".sidebar-tabs");
    const tabBox = tabs ? tabs.getBoundingClientRect() : null;
    const heights = [...new Set(rows.map((row) => Math.round(row.getBoundingClientRect().height)))];
    return {
      tabs: tabs ? getComputedStyle(tabs).display : "missing",
      tabLabels: tabs ? [...tabs.querySelectorAll(".sidebar-tab-label")].map((node) => node.textContent) : [],
      tabBottomGap: tabBox ? Math.round(innerHeight - tabBox.bottom) : null,
      discover: (() => {
        const node = document.querySelector(".sidebar-discover");
        return node ? getComputedStyle(node).display : "missing";
      })(),
      foot: (() => {
        const node = document.querySelector(".sidebar-foot");
        return node ? getComputedStyle(node).display : "missing";
      })(),
      brand: (() => {
        const node = document.querySelector(".sidebar-head");
        return node ? getComputedStyle(node).display : "missing";
      })(),
      total: rows.length,
      fullyVisible: fully,
      rowHeights: heights,
      overflowX: document.documentElement.scrollWidth > innerWidth,
      moodInline: document.querySelectorAll(".conversation .conversation-mood").length,
      moodUnderAvatar: document.querySelectorAll(".conversation .avatar-mood").length,
    };
  });
}

async function openDiscover(page) {
  await page.locator('.sidebar-tab[data-tab="discover"]').click();
  await page.waitForTimeout(320);
}

async function singlePaneScenario(name, contextOptions, expect = {}) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await login(page);

  const metrics = await sidebarMetrics(page);
  await page.screenshot({ path: `${shotDir}/mobile-nav-${name}-messages.png` });

  check(metrics.tabs === "flex", `${name}: 单栏应显示底部标签栏，实际 ${metrics.tabs}`);
  check(
    metrics.tabLabels.join("/") === "消息/发现/我",
    `${name}: 标签栏应为 消息/发现/我，实际 ${metrics.tabLabels.join("/")}`,
  );
  check(metrics.tabBottomGap === 0, `${name}: 标签栏应贴底，实际距底 ${metrics.tabBottomGap}px`);
  check(metrics.discover === "missing", `${name}: 手机消息页不应再有发现竖排入口`);
  check(metrics.foot === "missing", `${name}: 手机消息页不应再有心情/我 底部块`);
  check(metrics.brand === "none", `${name}: 手机端品牌头部应让位给会话列表`);
  check(metrics.overflowX === false, `${name}: 不应出现横向溢出`);
  check(
    metrics.moodUnderAvatar === 0,
    `${name}: 手机列表不应再用头像下方心情标签撑高行（${metrics.moodUnderAvatar} 个）`,
  );
  if (metrics.total >= 7) {
    check(
      metrics.fullyVisible >= (expect.minVisible ?? 6),
      `${name}: 一屏应至少完整显示 ${expect.minVisible ?? 6} 个会话，实际 ${metrics.fullyVisible}/${metrics.total}`,
    );
    check(
      metrics.rowHeights.length === 1,
      `${name}: 会话行高应一致，实际 ${metrics.rowHeights.join("/")}`,
    );
  }

  // 发现页：朋友圈动态预览 + 附近的人 / 情侣空间 + 小程序游戏封面墙
  await openDiscover(page);
  await page.waitForTimeout(1500);
  const discover = await page.evaluate(() => {
    const panel = document.querySelector('.sidebar-page[data-page="discover"]');
    const text = panel.innerText;
    return {
      display: getComputedStyle(panel).display,
      text,
      tiles: [...panel.querySelectorAll(".discover-tile")].map((node) =>
        node.innerText.replace(/\s+/g, " ").trim(),
      ),
      hasMomentsCard: Boolean(panel.querySelector(".discover-card .discover-moment, .discover-card .discover-empty, .discover-card .discover-skeleton")),
      momentsRows: panel.querySelectorAll(".discover-moment").length,
      gameCount: panel.querySelectorAll(".discover-game").length,
      gameCovers: panel.querySelectorAll(".discover-game .mini-cover").length,
      adminCards: panel.querySelectorAll(".discover-admin").length,
      panelOverflowX: panel.scrollWidth - panel.clientWidth,
      cardCount: panel.querySelectorAll(".discover-card").length,
      active: document.querySelector(".sidebar-pages")?.getAttribute("data-active"),
    };
  });
  check(discover.display === "flex", `${name}: 发现页应可见，实际 ${discover.display}`);
  check(discover.active === "discover", `${name}: 当前标签应为发现`);
  check(discover.panelOverflowX <= 0, `${name}: 发现页不应横向溢出（${discover.panelOverflowX}px）`);
  check(
    ["朋友圈", "附近的人", "玩一玩"].every((label) => discover.text.includes(label)),
    `${name}: 发现页缺少内容模块`,
  );
  check(
    // 关系空间：支持情侣 / 兄弟 / 闺蜜 / 家人，没绑定时显示入口名
    discover.tiles.some((text) =>
      ["关系空间", "情侣空间", "兄弟空间", "闺蜜空间", "家人空间", "在一起", "段关系"].some(
        (label) => text.includes(label),
      ),
    ),
    `${name}: 发现页缺少关系空间卡片`,
  );
  check(discover.hasMomentsCard, `${name}: 朋友圈卡片应有动态预览/空状态`);
  // 2026-11-12 新增恋爱空间：发现页小卡片变成 3 张（附近的人 / 情侣空间 / 恋爱空间）。
  check(
    discover.tiles.length === 3,
    `${name}: 应有三个小卡片（附近的人 + 情侣空间 + 恋爱空间），实际 ${discover.tiles.length}`,
  );
  check(
    discover.tiles.some((text) => text.includes("恋爱空间")),
    `${name}: 发现页缺少恋爱空间卡片`,
  );
  check(
    discover.gameCount >= 8,
    `${name}: 玩一玩至少 8 款游戏，实际 ${discover.gameCount}`,
  );
  check(
    discover.gameCovers === discover.gameCount,
    `${name}: 每款游戏都应有封面（${discover.gameCovers}/${discover.gameCount}）`,
  );
  await page.screenshot({ path: `${shotDir}/mobile-nav-${name}-discover.png` });

  // 发现 → 朋友圈 → 返回，应该还停在发现页
  await page.locator('.sidebar-page[data-page="discover"] .discover-link').first().click();
  await page.waitForTimeout(1000);
  const momentsVisible = await page.locator(".moments-view").isVisible().catch(() => false);
  check(momentsVisible, `${name}: 从发现页应能打开朋友圈`);
  await page.screenshot({ path: `${shotDir}/mobile-nav-${name}-moments.png` });
  await page.waitForSelector(".moments-back", { state: "visible", timeout: 5000 });
  await page.locator(".moments-back").click();
  await page.waitForTimeout(600);
  const backTo = await page.evaluate(() =>
    document.querySelector(".sidebar-pages")?.getAttribute("data-active"),
  );
  check(backTo === "discover", `${name}: 从朋友圈返回后应停在发现页，实际 ${backTo}`);

  // 我 页：资料卡 + 今天的心情 / 提醒中心两张功能卡 + 账号列表
  await page.locator('.sidebar-tab[data-tab="me"]').click();
  await page.waitForTimeout(400);
  const me = await page.evaluate(() => {
    const panel = document.querySelector('.sidebar-page[data-page="me"]');
    return {
      display: getComputedStyle(panel).display,
      texts: [...panel.querySelectorAll(".menu-row, .mood-entry, .me-tile")].map((node) =>
        node.textContent.replace(/\s+/g, " ").trim(),
      ),
      hasProfile: Boolean(panel.querySelector(".me-button.me-hero")),
      hasStats: Boolean(panel.querySelector(".me-hero-meta")),
      hasRecent: Boolean(panel.querySelector(".me-recent")),
      accountRows: panel.querySelectorAll(".menu-row").length,
      tileCount: panel.querySelectorAll(".me-tile").length,
      connection: document.querySelector(".me-connection")?.textContent?.trim() ?? "",
      active: document.querySelector(".sidebar-pages")?.getAttribute("data-active"),
      overflowX: panel.scrollWidth - panel.clientWidth,
    };
  });
  check(me.display === "flex", `${name}: 我的页面应可见，实际 ${me.display}`);
  check(me.hasProfile, `${name}: 我的页面应有资料卡`);
  check(me.hasStats, `${name}: 资料卡应有好友/群聊统计`);
  check(me.hasRecent, `${name}: 我的页面应有最近常聊卡片`);
  check(me.accountRows >= 2, `${name}: 账号列表应有账号设置等入口，实际 ${me.accountRows} 行`);
  check(me.tileCount === 2, `${name}: 应有心情 / 提醒中心两张功能卡，实际 ${me.tileCount}`);
  check(me.texts.some((text) => text.includes("心情")), `${name}: 我的页面缺心情入口`);
  check(me.texts.some((text) => text.includes("提醒中心")), `${name}: 我的页面缺提醒中心`);
  check(me.texts.some((text) => text.includes("账号与设置")), `${name}: 我的页面缺设置入口`);
  check(me.connection.includes("连接"), `${name}: 我的页面应显示连接状态`);
  check(me.active === "me", `${name}: 当前标签应为我`);
  check(me.overflowX <= 0, `${name}: 我的页面不应横向溢出（${me.overflowX}px）`);
  await page.screenshot({ path: `${shotDir}/mobile-nav-${name}-me.png` });

  // 设置弹窗
  await page.locator('.sidebar-page[data-page="me"] .menu-row').first().click();
  await page.waitForTimeout(800);
  check(
    (await page.locator(".modal-card").count()) === 1,
    `${name}: 从我的页面应能打开设置弹窗`,
  );
  await page.screenshot({ path: `${shotDir}/mobile-nav-${name}-settings.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);

  // 回消息页，标签状态正确
  await page.locator('.sidebar-tab[data-tab="messages"]').click();
  await page.waitForTimeout(320);
  const backToMessages = await page.evaluate(() =>
    document.querySelector(".sidebar-pages")?.getAttribute("data-active"),
  );
  check(backToMessages === "messages", `${name}: 应能切回消息页`);
  check(errors.length === 0, `${name}: 不应有页面错误 ${errors.join(" | ")}`);

  summary.push({
    name,
    metrics,
    discover: { tiles: discover.tiles, games: discover.gameCount, moments: discover.momentsRows },
    me: me.texts,
    errors,
  });
  await context.close();
}

await singlePaneScenario(
  "iphone13",
  { ...devices["iPhone 13"], deviceScaleFactor: 2 },
  { minVisible: 7 },
);
await singlePaneScenario("phone844", {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
await singlePaneScenario("android360", {
  viewport: { width: 360, height: 640 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
await singlePaneScenario("se320", {
  viewport: { width: 320, height: 568 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
// iPad 768×1024 竖屏：2026-11-30 产品决策（shared/device.ts）——平板竖屏
// ≥700 即双栏（列表 300 + 聊天同屏），底部手机标签栏消失，入口改由侧栏 dock 承担。
// （原「ipad768 单栏标签栏」场景随该决策过时，改为双栏断言。）
{
  const context = await browser.newContext({
    viewport: { width: 768, height: 1024 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await login(page);
  const ipad = await page.evaluate(() => {
    const dock = document.querySelector(".sidebar-dock");
    const dockItems = [...document.querySelectorAll(".sidebar-dock > button")];
    return {
      twoPane: document.documentElement.getAttribute("data-two-pane"),
      device: document.documentElement.getAttribute("data-device"),
      tabs: document.querySelectorAll(".sidebar-tabs").length,
      dock: dock ? getComputedStyle(dock).display : "missing",
      dockLabels: dockItems.map((node) => node.querySelector(".discover-label")?.textContent ?? ""),
      overflowX: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check(
    ipad.twoPane === "true",
    `iPad 768 竖屏应走双栏（data-two-pane=true），实际 ${ipad.twoPane}`,
  );
  check(ipad.device === "tablet", `iPad 768 竖屏应识别为 tablet，实际 ${ipad.device}`);
  check(ipad.tabs === 0, "iPad 768 竖屏双栏不应渲染手机底部标签栏");
  check(ipad.dock === "flex", `iPad 768 竖屏双栏应有侧栏 dock，实际 ${ipad.dock}`);
  check(
    ["朋友圈", "附近的人", "小程序", "心情"].every((label) => ipad.dockLabels.includes(label)),
    `iPad 768 竖屏 dock 缺少入口，实际 ${ipad.dockLabels.join("/")}`,
  );
  check(ipad.overflowX === false, "iPad 768 竖屏双栏不应横向溢出");
  check(errors.length === 0, `iPad 768 竖屏双栏不应有页面错误：${errors.join(" | ")}`);
  await page.screenshot({ path: `${shotDir}/mobile-nav-ipad768-twopane.png` });
  summary.push({ name: "ipad768-twopane", ...ipad });
  await context.close();
}
await singlePaneScenario("narrow800", { viewport: { width: 800, height: 900 }, deviceScaleFactor: 2 });
await singlePaneScenario(
  "promax-landscape",
  {
    viewport: { width: 932, height: 430 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
  // 横屏只有 430px 高，能看到 4 个会话就算合格（竖屏才是 6–7 个）。
  { minVisible: 4 },
);

// 深色模式
{
  const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
  await login(page);
  await page.screenshot({ path: `${shotDir}/mobile-nav-dark-messages.png` });
  await openDiscover(page);
  await page.screenshot({ path: `${shotDir}/mobile-nav-dark-discover.png` });
  await page.locator('.sidebar-tab[data-tab="me"]').click();
  await page.waitForTimeout(320);
  await page.screenshot({ path: `${shotDir}/mobile-nav-dark-me.png` });
  await context.close();
}

// 桌面双栏：底部快捷栏（不是手机那套页签），会话列表拿到更多高度
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await login(page);
  const desktop = await page.evaluate(() => {
    const dock = document.querySelector(".sidebar-dock");
    const list = document.querySelector(".conversation-list");
    const dockItems = [...document.querySelectorAll(".sidebar-dock > button")];
    return {
      tabs: document.querySelectorAll(".sidebar-tabs").length,
      dock: dock ? getComputedStyle(dock).display : "missing",
      dockHeight: dock ? Math.round(dock.getBoundingClientRect().height) : null,
      dockLabels: dockItems.map((node) => node.querySelector(".discover-label")?.textContent ?? ""),
      discoverLinks: document.querySelectorAll(".sidebar-dock .discover-link").length,
      moodEntryVisible: Boolean(document.querySelector(".sidebar-dock .mood-entry")?.offsetParent),
      meButtonVisible: Boolean(document.querySelector(".sidebar-foot .me-button")?.offsetParent),
      listHeight: Math.round(list.getBoundingClientRect().height),
      legacyDiscover: document.querySelectorAll(".sidebar-discover").length,
      sidebarWidth: Math.round(document.querySelector(".sidebar").getBoundingClientRect().width),
      overflowX: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check(desktop.tabs === 0, "桌面双栏不应渲染手机底部标签栏");
  check(desktop.dock === "flex", `桌面双栏应有底部快捷栏，实际 ${desktop.dock}`);
  check(desktop.legacyDiscover === 0, "桌面双栏不应再有竖排发现入口");
  check(
    ["朋友圈", "附近的人", "小程序", "心情"].every((label) => desktop.dockLabels.includes(label)),
    `桌面快捷栏缺少入口，实际 ${desktop.dockLabels.join("/")}`,
  );
  check(desktop.discoverLinks >= 3, "桌面快捷栏发现入口不少于 3 个");
  check(desktop.moodEntryVisible, "桌面快捷栏心情入口可见");
  check(desktop.meButtonVisible, "桌面快捷栏 me-button 可见");
  // 2026-11-12 21:51 用户反馈「快捷栏太拥挤、好丑」后重构：6 个入口从单行 45px
  // 格子改成两行等宽网格（3 列 × 2 行，见 app/src/dock.css），标签恢复到 11px。
  // 高度从 67px 变成 115px，会话列表从 594px 变成 543px —— 护栏按新设计更新，
  // 继续防止底部区域再被越加越高。
  check(desktop.dockHeight !== null && desktop.dockHeight <= 124, `桌面快捷栏高度应 ≤ 124px，实际 ${desktop.dockHeight}`);
  check(
    desktop.listHeight >= 520,
    `1440×900 下会话列表高度应 ≥ 520px（重构后约 543px），实际 ${desktop.listHeight}`,
  );
  check(desktop.sidebarWidth === 304, `桌面侧栏宽度应保持 304px，实际 ${desktop.sidebarWidth}`);
  check(desktop.overflowX === false, "桌面双栏不应横向溢出");
  check(errors.length === 0, `桌面双栏不应有页面错误：${errors.join(" | ")}`);
  await page.screenshot({ path: `${shotDir}/mobile-nav-desktop1440.png` });
  summary.push({ name: "desktop1440", ...desktop });
  await context.close();
}

await browser.close();

console.log(JSON.stringify({ base, summary, failures }, null, 2));
if (failures.length > 0) {
  console.error(`\n${failures.length} 项断言失败`);
  process.exit(1);
}
console.log("\n全部通过 ✓");
