/**
 * 表情搜索性能基准（修复前/后对比用）。
 *
 * 用 CDP 把浏览器网络限制成「跨境高延迟 + 弱网」（默认 300ms RTT / 400KB/s 下行），
 * 走一遍真实用户路径：打开表情面板 → 搜索 tab（默认热梗）→ 点热梗 chips →
 * 搜一个图库里没有的词（走在线搜索）→ 关掉重开 → 再搜同一个词。
 *
 * 每个阶段记录「首个结果格出现」「结果格齐」「缩略图全部加载」的时间，
 * 以及该阶段发出的 /api/sticker-search 请求数、缩略图请求数、下载字节数。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8899 node scripts/bench-sticker-search.mjs --label baseline
 *
 *   # 不模拟弱网（本机全速）：
 *   ... node scripts/bench-sticker-search.mjs --label local --no-throttle
 *
 * 结果写到 dsh-scratchpad/sticker-bench/<label>.json，并在终端打印摘要。
 */
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const hasFlag = (name) => args.includes(`--${name}`);

const base = process.env.BASE_URL ?? "http://127.0.0.1:8899";
const label = getArg("label", "run");
const throttled = !hasFlag("no-throttle");
const latency = Number(getArg("latency", 300));
const downKbps = Number(getArg("down", 400)); // KB/s，400 ≈ 3.2Mbps，接近 Weak 4G
const outDir = "dsh-scratchpad/sticker-bench";
await mkdir(outDir, { recursive: true });
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 1,
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send("Network.enable");
if (throttled) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency,
    downloadThroughput: downKbps * 1024,
    uploadThroughput: Math.round((downKbps * 1024) / 3),
  });
}

/* ----------------------------- 网络统计 ----------------------------- */
const seen = new Map(); // requestId -> { url, type, bytes, doneAt }
cdp.on("Network.responseReceived", (event) => {
  seen.set(event.requestId, {
    url: event.response.url,
    type: event.type,
    bytes: 0,
    doneAt: 0,
  });
});
cdp.on("Network.loadingFinished", (event) => {
  const item = seen.get(event.requestId);
  if (!item) return;
  item.bytes = event.encodedDataLength;
  item.doneAt = Date.now();
});
let phaseStart = Date.now();
function startPhase() {
  phaseStart = Date.now();
}
function takePhase() {
  const items = [...seen.values()].filter((item) => item.doneAt >= phaseStart);
  const searchApi = items.filter((item) => /\/api\/sticker-search(\?|$)/.test(item.url));
  const thumbs = items.filter((item) => item.url.includes("/api/sticker-search/thumb/"));
  const library = items.filter((item) => item.url.includes("/api/sticker-library"));
  return {
    requests: items.length,
    searchApiCalls: searchApi.length,
    thumbRequests: thumbs.length,
    libraryIndexCalls: library.length,
    requestsKB: Math.round(items.reduce((sum, item) => sum + (item.bytes || 0), 0) / 1024),
    lastRequestMs: items.length ? Date.now() - phaseStart : 0,
  };
}

/* ------------------------------- 流程 ------------------------------- */
async function login() {
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.waitForSelector(".app-shell, .auth-card", { timeout: 90000 });
  if (await page.locator(".app-shell").count()) return;
  await page.getByRole("button", { name: /林一/ }).first().click();
  await page.waitForTimeout(400);
  const enter = page.getByRole("button", { name: /进入泡泡/ });
  if (await enter.count()) await enter.click().catch(() => undefined);
  await page.waitForSelector(".app-shell", { timeout: 90000 });
}

async function openFirstChat() {
  await page.locator(".conversation").first().waitFor({ timeout: 45000 });
  await page.locator(".conversation").first().click();
  await page.waitForSelector(".chat", { timeout: 45000 });
  await page.waitForTimeout(400);
}

async function openPanel() {
  await page.locator('button[data-sticker-toggle][title="表情"]').click();
  await page.waitForSelector(".sticker-panel", { timeout: 45000 });
}

async function gotoSearchTab() {
  await page.getByRole("tab", { name: "搜索", exact: true }).click();
  await page.waitForSelector(".sticker-search-form", { timeout: 45000 });
}

/** 等待搜索结果：首个格子、格子数量、缩略图全部加载。 */
async function measureGrid({ expectCells = 1, cellTimeout = 60000, thumbTimeout = 30000 } = {}) {
  const t0 = Date.now();
  await page.waitForFunction(
    (min) => document.querySelectorAll(".sticker-search-cell").length >= min,
    expectCells,
    { timeout: cellTimeout, polling: 50 },
  );
  const firstCellMs = Date.now() - t0;
  const gridReadyMs = await page
    .waitForFunction(
      () => {
        const cells = document.querySelectorAll(".sticker-search-cell");
        return cells.length > 0 && !document.querySelector(".sticker-search-skeleton")
          ? cells.length
          : false;
      },
      undefined,
      { timeout: cellTimeout, polling: 100 },
    )
    .then(() => Date.now() - t0)
    .catch(() => null);
  const thumbs = await page
    .evaluate(
      async (timeout) => {
        const deadline = performance.now() + timeout;
        while (performance.now() < deadline) {
          const imgs = [...document.querySelectorAll(".sticker-search-cell img")];
          if (imgs.length > 0 && imgs.every((img) => img.complete)) {
            return { count: imgs.length, loaded: imgs.filter((img) => img.naturalWidth > 0).length };
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const imgs = [...document.querySelectorAll(".sticker-search-cell img")];
        return {
          count: imgs.length,
          loaded: imgs.filter((img) => img.naturalWidth > 0).length,
          timedOut: true,
        };
      },
      thumbTimeout,
    )
    .catch(() => ({ count: 0, loaded: 0, timedOut: true }));
  return { firstCellMs, gridReadyMs, thumbsMs: Date.now() - t0, thumbs };
}

const results = {};
const totalStart = Date.now();

await login();
await openFirstChat();
await page.keyboard.press("Escape").catch(() => undefined);

// 1) 打开表情面板
{
  const t0 = Date.now();
  await openPanel();
  results.panelOpenMs = Date.now() - t0;
}

// 2) 首次进入「搜索」tab（默认展示热梗图库）
{
  startPhase();
  const t0 = Date.now();
  await gotoSearchTab();
  const grid = await measureGrid();
  results.initialSearch = { tabToCellsMs: Date.now() - t0, ...grid, ...takePhase() };
  await page.screenshot({ path: "shots/bench-sticker-initial.png" });
}

// 3) 点一个热梗精选关键词（图库精确命中）
{
  const chip = page.locator(".sticker-search-suggestions .sticker-chip").nth(2);
  const chipText = (await chip.innerText().catch(() => "")).trim();
  startPhase();
  const t0 = Date.now();
  await chip.click();
  await page.waitForTimeout(100);
  const grid = await measureGrid();
  results.hotChip = { chip: chipText, tabToCellsMs: Date.now() - t0, ...grid, ...takePhase() };
}

// 4) 搜一个图库里没有的词（走在线搜索）
{
  startPhase();
  const t0 = Date.now();
  await page.locator(".sticker-search-form input").fill("晚安");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  const grid = await measureGrid();
  results.liveSearch = { query: "晚安", tabToCellsMs: Date.now() - t0, ...grid, ...takePhase() };
  await page.screenshot({ path: "shots/bench-sticker-live.png" });
}

// 5) 关闭面板 → 重新打开 → 再进搜索 tab（模拟用户第二次使用）
{
  await page.locator(".sticker-panel-close").click();
  await page.waitForTimeout(300);
  await openPanel();
  startPhase();
  const t0 = Date.now();
  await gotoSearchTab();
  const grid = await measureGrid({ thumbTimeout: 20000 });
  results.reopen = { tabToCellsMs: Date.now() - t0, ...grid, ...takePhase() };
}

// 6) 再搜一次同一个词（结果缓存是否生效）
{
  startPhase();
  const t0 = Date.now();
  await page.locator(".sticker-search-form input").fill("晚安");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.waitForTimeout(300);
  const grid = await measureGrid({ thumbTimeout: 20000 });
  results.repeatSearch = { tabToCellsMs: Date.now() - t0, ...grid, ...takePhase() };
}

results.meta = {
  base,
  label,
  throttled,
  latencyMs: throttled ? latency : 0,
  downloadKBps: throttled ? downKbps : null,
  totalMs: Date.now() - totalStart,
};
await writeFile(`${outDir}/${label}.json`, `${JSON.stringify(results, null, 2)}\n`);

const fmt = (value) => (value === null || value === undefined ? "—" : `${value}`);
console.log(
  `\n=== 表情搜索基准 · ${label} · ${base} · ${
    throttled ? `弱网 ${latency}ms RTT / ${downKbps}KB/s` : "全速"
  } ===`,
);
for (const key of ["initialSearch", "hotChip", "liveSearch", "reopen", "repeatSearch"]) {
  const item = results[key];
  if (!item) continue;
  console.log(
    `${key.padEnd(13)} 首格 ${fmt(item.firstCellMs)}ms（含切 tab 共 ${fmt(item.tabToCellsMs)}ms） · ` +
      `格子齐 ${fmt(item.gridReadyMs)}ms · 图全 ${fmt(item.thumbsMs)}ms · ` +
      `API ${item.searchApiCalls} 次 · 缩略图 ${item.thumbRequests} 次 · ${item.requestsKB}KB`,
  );
}
console.log(`panelOpenMs ${results.panelOpenMs}ms · 结果已写入 ${outDir}/${label}.json\n`);

await browser.close();
