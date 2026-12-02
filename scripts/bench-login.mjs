/**
 * 登录页性能基准。
 *
 * 模拟手机弱网 + 4 倍 CPU 降速，分别测量：
 *   1. 首次打开登录页：FCP、登录表单可交互时间、首屏下载字节数；
 *   2. 点演示账号「进入泡泡」到聊天主界面出现的时间。
 *
 * 用法（先 `pnpm build && pnpm start`，另开一个终端）：
 *   node scripts/bench-login.mjs
 *   BASE=http://127.0.0.1:8787 node scripts/bench-login.mjs
 *
 * Playwright 浏览器不在默认缓存目录时：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/bench-login.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const SETTLE_MS = Number(process.env.SETTLE_MS ?? 2500);

/** 手机网络近似值：Lighthouse 的 Slow 4G / Fast 3G。 */
const profiles = {
  "slow-4g": { download: (1.6 * 1024 * 1024) / 8, upload: (750 * 1024) / 8, latency: 150, cpu: 4 },
  "fast-3g": { download: (1.0 * 1024 * 1024) / 8, upload: (500 * 1024) / 8, latency: 300, cpu: 4 },
  local: { download: -1, upload: -1, latency: 0, cpu: 1 },
};

const browser = await chromium.launch({ headless: true });
const rows = [];

async function measure(name, profile, settleMs) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("favicon")) {
      errors.push(message.text());
    }
  });

  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (profile.download > 0) {
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      downloadThroughput: profile.download,
      uploadThroughput: profile.upload,
      latency: profile.latency,
    });
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });

  await page.addInitScript(() => {
    window.__paints = {};
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__paints[entry.name] = entry.startTime;
      }
    }).observe({ type: "paint", buffered: true });
  });

  const started = Date.now();
  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await page.waitForSelector(".auth-card", { state: "visible", timeout: 60_000 });
  const authVisibleMs = Date.now() - started;
  const firstPhase = await page.evaluate(() => {
    const paints = window.__paints ?? {};
    const resources = performance.getEntriesByType("resource");
    return {
      fcpMs: Math.round(paints["first-contentful-paint"] ?? -1),
      transferBytes: resources.reduce((sum, entry) => sum + entry.transferSize, 0),
    };
  });

  if (settleMs > 0) await page.waitForTimeout(settleMs);

  const resourceCount = await page.evaluate(
    () => performance.getEntriesByType("resource").length,
  );
  const clickStarted = Date.now();
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { state: "visible", timeout: 60_000 });
  const loginToAppMs = Date.now() - clickStarted;
  const loginBytes = await page.evaluate(
    (before) =>
      performance
        .getEntriesByType("resource")
        .slice(before)
        .reduce((sum, entry) => sum + entry.transferSize, 0),
    resourceCount,
  );

  await context.close();
  return {
    场景: settleMs > 0 ? `${name}（停留 ${settleMs}ms）` : name,
    首屏FCP: `${firstPhase.fcpMs}ms`,
    登录页可交互: `${authVisibleMs}ms`,
    点登录到聊天: `${loginToAppMs}ms`,
    首屏下载: `${Math.round(firstPhase.transferBytes / 1024)}KB`,
    登录后下载: `${Math.round(loginBytes / 1024)}KB`,
    错误: errors.length ? errors.join("; ") : "无",
  };
}

for (const [name, profile] of Object.entries(profiles)) {
  rows.push(await measure(name, profile, 0));
  if (name !== "local") rows.push(await measure(name, profile, SETTLE_MS));
}

await browser.close();
console.table(rows);
if (rows.some((row) => row.错误 !== "无")) process.exitCode = 1;
