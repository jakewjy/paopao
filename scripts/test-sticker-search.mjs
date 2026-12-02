/**
 * Online sticker search regression test.
 *
 * Requires network access from the server (the demo searches public sticker
 * pages). Run against a fresh-ish demo database:
 *
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-sticker-search.mjs
 *   BASE_URL=http://127.0.0.1:8787 node scripts/test-sticker-search.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const consoleErrors = [];
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};

const track = (page, label) => {
  page.on("pageerror", (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${label} console: ${message.text()}`);
  });
};

/**
 * 记录某一页发出的 /api/sticker-search 搜索请求（缩略图 / import 请求不算）。
 * 用来断言「本地图库快路径」和「结果缓存」真的没有请求服务端。
 */
const trackSearchApi = (page) => {
  const calls = [];
  page.on("request", (request) => {
    try {
      const url = new URL(request.url());
      if (url.pathname === "/api/sticker-search") {
        calls.push(url.searchParams.get("q") ?? "");
      }
    } catch {
      // data: / blob: 等非 http 请求没有 URL 语义，忽略即可。
    }
  });
  return calls;
};

/** 等 ChatView 挂载时预热的本地图库索引写进 localStorage。 */
async function waitForLocalLibraryIndex(page) {
  const ready = await page
    .waitForFunction(
      () => {
        try {
          const raw = localStorage.getItem("paopao:stickerLibraryIndex");
          if (!raw) return false;
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed.entries) && parsed.entries.length >= 12;
        } catch {
          return false;
        }
      },
      undefined,
      { timeout: 25000 },
    )
    .then(() => true)
    .catch(() => false);
  check(ready, "ChatView should prime the sticker library index into localStorage");
  return ready;
}

/** 等搜索网格出现结果且骨架消失（本地快路径应当几乎立即满足）。 */
async function waitForSearchGrid(page, timeout = 25000) {
  return page
    .waitForFunction(
      () => {
        const cells = document.querySelectorAll(".sticker-search-cell");
        return cells.length > 0 && !document.querySelector(".sticker-search-skeleton");
      },
      undefined,
      { timeout },
    )
    .then(() => true)
    .catch(() => false);
}

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForTimeout(300);
  const enter = page.getByRole("button", { name: /进入泡泡/ });
  if (await enter.count()) await enter.click().catch(() => undefined);
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(800);
}

/**
 * 打开表情面板（兼容「表情包」独立按钮被收进「表情」面板的新版输入条）。
 *
 * 手机紧凑布局里，输入条获得焦点后会临时收起「AI 帮写」按钮（既有 CSS：
 * `.composer:focus-within > .icon-btn.ai-entry-btn { display:none }`），
 * 表情按钮因此会左移约 33px。Playwright 的鼠标 click 在 mousedown → focus
 * 布局变化之后才结算落点，第一次点击会落空（真实手指点击按 touchstart 定位，
 * 不受影响）。这是与表情搜索无关的既有行为，这里补一次重试。
 */
async function openStickerPanel(page) {
  const packToggle = page.locator('button[data-sticker-toggle][title="表情包"]');
  const toggle = (await packToggle.isVisible().catch(() => false))
    ? packToggle
    : page.locator('button[data-sticker-toggle][title="表情"]');
  await toggle.click();
  const opened = await page
    .waitForSelector(".sticker-panel", { timeout: 1500 })
    .then(() => true)
    .catch(() => false);
  if (!opened) {
    await toggle.click();
    await page.waitForSelector(".sticker-panel", { timeout: 10000 });
  }
  await page.waitForTimeout(500);
}

async function openChat(page, peerName) {
  const named = page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first();
  const target = (await named.count()) ? named : page.locator(".conversation").first();
  await target.click();
  await page.waitForTimeout(700);
}

const ctxA = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const a = await ctxA.newPage();
track(a, "苏晚");
const aSearchCalls = trackSearchApi(a);
await login(a, "苏晚");
await openChat(a, "林一");
// ChatView 挂载时会后台预热本地图库索引；等它落盘后，「零请求」断言才有意义。
const localIndexPrimed = await waitForLocalLibraryIndex(a);

await openStickerPanel(a);
await a.getByRole("tab", { name: "搜索", exact: true }).click();
await a.waitForSelector(".sticker-search-cell", { timeout: 25000 });
await a.waitForTimeout(900);

const initialCount = await a.locator(".sticker-search-cell").count();
check(initialCount >= 12, `default search should show the hot library (>=12), got ${initialCount}`);
const initialBadges = await a.locator(".sticker-search-badge").count();
check(initialBadges === initialCount, `default results should all be hot-library picks (badges ${initialBadges}/${initialCount})`);
const suggestionTexts = await a.locator(".sticker-search-suggestions .sticker-chip").allInnerTexts();
check(suggestionTexts.some((text) => text.includes("热梗")), "search suggestions should include a 热梗 chip");
check(
  suggestionTexts.some((text) => /哭哭马|丝瓜汤|吗喽|背手负鼠|养龙虾/.test(text)),
  `suggestions should include current hot-meme keywords, got ${suggestionTexts.join("/")}`,
);
// 新增断言：本地图库索引已就绪时，打开搜索 tab 的默认热梗视图不该再请求搜索接口。
check(
  localIndexPrimed && aSearchCalls.length === 0,
  `primed default search view must not call /api/sticker-search, got ${JSON.stringify(aSearchCalls)}`,
);
await a.screenshot({ path: "shots/stickers-11-search.png" });

// 新增断言：点「图库精确命中」的热梗 chip 完全走本地索引，不该请求搜索接口。
const callsBeforeHotChip = aSearchCalls.length;
await a
  .locator(".sticker-search-suggestions .sticker-chip")
  .filter({ hasText: "背手负鼠" })
  .first()
  .click();
const hotChipReady = await waitForSearchGrid(a, 20000);
const hotChipCells = await a.locator(".sticker-search-cell").count();
check(hotChipReady && hotChipCells > 0, `hot library chip should render results, got ${hotChipCells}`);
check(
  aSearchCalls.length === callsBeforeHotChip,
  `library-exact hot chip must not call /api/sticker-search, got ${aSearchCalls
    .slice(callsBeforeHotChip)
    .join("/")}`,
);

// 新增断言：图库里没有的在线关键词——第一次真的请求一次，第二次必须命中
// 10 分钟结果缓存、零请求（公网一次 1.5~6s，重复搜索不该再等）。
const callsBeforeOnline = aSearchCalls.length;
await a.locator(".sticker-search-form input").fill("晚安");
await a.getByRole("button", { name: "搜索", exact: true }).click();
const onlineGridReady = await waitForSearchGrid(a, 30000);
check(onlineGridReady, "searching an online-only keyword should render results");
check(
  aSearchCalls.length === callsBeforeOnline + 1,
  `first online keyword search should call /api/sticker-search once, got ${
    aSearchCalls.length - callsBeforeOnline
  }`,
);
const callsAfterFirstOnline = aSearchCalls.length;
await a.getByRole("button", { name: "搜索", exact: true }).click();
await a.waitForTimeout(800);
check(
  aSearchCalls.length === callsAfterFirstOnline,
  `repeating the same online keyword should be served from the result cache, got ${
    aSearchCalls.length - callsAfterFirstOnline
  } extra call(s)`,
);

// Search a safe, concrete keyword and make sure the grid refreshes.
await a.locator(".sticker-search-form input").fill("猫咪");
await a.getByRole("button", { name: "搜索", exact: true }).click();
await a.waitForTimeout(600);
await a.waitForFunction(
  () => {
    const cells = document.querySelectorAll(".sticker-search-cell");
    return cells.length >= 3 && !document.querySelector(".sticker-search-skeleton");
  },
  undefined,
  { timeout: 25000 },
);
const catCount = await a.locator(".sticker-search-cell").count();
check(catCount >= 3, `keyword search should return results, got ${catCount}`);
const catBadges = await a.locator(".sticker-search-badge").count();
check(catBadges >= 1, `keyword search should hit the hot library (badges ${catBadges}/${catCount})`);

const thumbsLoaded = await a
  .locator(".sticker-search-cell img")
  .first()
  .evaluate(
    (img) =>
      new Promise((resolve) => {
        if (img.complete) {
          resolve(img.naturalWidth > 0);
          return;
        }
        img.addEventListener("load", () => resolve(img.naturalWidth > 0), { once: true });
        img.addEventListener("error", () => resolve(false), { once: true });
        setTimeout(() => resolve(img.naturalWidth > 0), 15000);
      }),
  )
  .catch(() => false);
check(thumbsLoaded, "search thumbnails (including hot-library ones) should load through the server proxy");
await a.waitForTimeout(1200);
await a.screenshot({ path: "shots/stickers-12-search-cats.png" });

// Tap a result: server imports it, then the existing sticker pipeline sends it.
await a.locator(".sticker-search-cell").first().click();
await a.waitForTimeout(2200);
const messageImage = await a
  .locator(".chat .sticker-image img")
  .last()
  .evaluate((img) => ({ width: img.naturalWidth, height: img.naturalHeight }))
  .catch(() => null);
check(Boolean(messageImage && messageImage.width > 0), "imported web sticker should render in the sender's chat");
await a.screenshot({ path: "shots/stickers-13-search-sent.png" });

// The other user receives the same imported sticker.
const ctxB = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const b = await ctxB.newPage();
track(b, "林一");
await login(b, "林一");
await openChat(b, "苏晚");
await b.waitForTimeout(1500);
const received = await b
  .locator(".chat .sticker-image img")
  .last()
  .evaluate((img) => ({ width: img.naturalWidth, height: img.naturalHeight }))
  .catch(() => null);
check(Boolean(received && received.width > 0), "the partner should receive and render the imported web sticker");
await b.screenshot({ path: "shots/stickers-14-search-receiver.png" });

// Mobile: the third tab must fit and render.
const ctxM = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const m = await ctxM.newPage();
track(m, "mobile");
await login(m, "苏晚");
await openChat(m, "林一");
await openStickerPanel(m);
await m.getByRole("tab", { name: "搜索", exact: true }).click();
await m.waitForSelector(".sticker-search-cell", { timeout: 25000 });
await m.waitForTimeout(700);
const mobileCount = await m.locator(".sticker-search-cell").count();
check(mobileCount >= 9, `mobile search should show results, got ${mobileCount}`);
await m.screenshot({ path: "shots/stickers-15-search-mobile.png" });

console.log(
  JSON.stringify(
    {
      base,
      initialCount,
      catCount,
      thumbsLoaded,
      messageImage,
      received,
      mobileCount,
      localIndexPrimed,
      searchApiCalls: aSearchCalls,
      consoleErrors,
      errors,
    },
    null,
    2,
  ),
);
await browser.close();
if (errors.length || consoleErrors.length) process.exitCode = 1;
