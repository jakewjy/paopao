/**
 * 朋友圈自动定位端到端测试：
 * 授权定位 → 自动填入地点 → 发布后卡片/接口都带位置 →
 * 手动输入不被迟到的定位结果覆盖 → 清除/重新定位 → 拒绝权限时的提示 →
 * 移动端发布框布局。
 *
 * 第三方反查接口在测试里用固定响应替换，避免依赖外网。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8899 node scripts/test-moments-location.mjs
 *
 * 建议用独立端口和独立数据库跑：
 *   PORT=8899 DB_PATH="$PWD/.data/moments-location-test.db" node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8899";
const stamp = Date.now().toString().slice(-6);
const postText = `自动定位测试 ${stamp}`;
const place = {
  label: "杭州市 · 西湖区",
  city: "杭州市",
  district: "西湖区",
  country: "中华人民共和国",
  source: "bigdatacloud",
};

await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};
const consoleErrors = [];
const trackErrors = (page, label) => {
  page.on("pageerror", (error) =>
    consoleErrors.push(`${label} pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${label} console: ${message.text()}`);
    }
  });
};

async function login(page) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button").filter({ hasText: "林一" }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(800);
}

async function openComposer(page) {
  // 先确保在朋友圈页面；已经在的话不再点侧栏入口。
  if ((await page.locator(".moments-view").count()) === 0) {
    await page.getByRole("button", { name: "打开朋友圈" }).click();
    await page.waitForSelector(".moments-view", { timeout: 10000 });
    await page.waitForTimeout(700);
  }
  await page.locator(".moments-publish").click();
  await page.waitForSelector(".modal-card", { timeout: 8000 });
}

async function closeComposer(page) {
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.waitForSelector(".modal-card", { state: "detached", timeout: 8000 });
}

async function mockReverse(page, state) {
  await page.route("**/api/geo/reverse**", async (route) => {
    state.calls += 1;
    if (state.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ place }),
    });
  });
}

// ---------- 1. 授权定位：打开弹窗后自动填入 ----------

const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
  permissions: ["geolocation"],
  geolocation: { latitude: 30.259, longitude: 120.13 },
  locale: "zh-CN",
});
const page = await context.newPage();
trackErrors(page, "林一");
const reverseState = { calls: 0, delayMs: 0 };
await mockReverse(page, reverseState);
await login(page);
await openComposer(page);

const locationInput = page.getByTestId("moment-location-input");
await page.waitForSelector('.moment-compose-location[data-status="located"]', {
  timeout: 15000,
});
check(
  (await locationInput.inputValue()) === place.label,
  `auto location should be "${place.label}"`,
);
check(
  (await page.locator(".moment-locate-hint").innerText()).includes("已自动定位"),
  "located hint should be visible",
);
check(reverseState.calls >= 1, "reverse geocode endpoint should be called");
await page.screenshot({ path: "shots/moments-location-01-auto.png" });

await page.locator(".moment-compose-field textarea").fill(postText);
await page.getByRole("button", { name: "发布", exact: true }).click();
await page.waitForSelector(".modal-card", { state: "detached", timeout: 30000 });
await page.waitForTimeout(1500);

const card = page.locator(".moment-card").filter({ hasText: postText }).first();
check(Boolean(await card.count()), "published moment should appear in the feed");
check(
  (await card.locator(".moment-location").textContent())?.includes("杭州市"),
  "published moment should render the auto location",
);
const momentId = await card.getAttribute("data-moment-id");
const storedLocation = await page.evaluate(async (id) => {
  const token = localStorage.getItem("paopao_token");
  const response = await fetch(`/api/moments/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const data = await response.json();
  return data.moment?.location ?? null;
}, momentId);
check(
  storedLocation === place.label,
  `server should store the auto location, got ${storedLocation}`,
);
await page.screenshot({ path: "shots/moments-location-02-published.png" });

// ---------- 2. 手动输入优先：迟到的定位结果不能盖掉用户内容 ----------

reverseState.delayMs = 1200;
await openComposer(page);
// 等定位请求真的发出去，再手动输入，验证迟到的结果会被丢弃。
await page.waitForSelector(
  '.moment-compose-location[data-status="locating"]',
  { timeout: 10000 },
);
await locationInput.fill("莫干山 · 云上草原");
await page.waitForTimeout(1700);
check(
  (await locationInput.inputValue()) === "莫干山 · 云上草原",
  "manual location must not be overwritten by a late auto result",
);
check(
  (await page.locator(".moment-locate-hint").count()) === 0,
  "manual edit should clear the auto hint",
);
await page.screenshot({ path: "shots/moments-location-03-manual.png" });

// ---------- 3. 清除后不会被自动回填；点“重新定位”才覆盖 ----------

await page.getByRole("button", { name: "清除位置" }).click();
await page.waitForTimeout(1600);
check(
  (await locationInput.inputValue()) === "",
  "cleared location should stay empty",
);
check(
  (await page.locator(".moment-compose-location").getAttribute("data-status")) ===
    "idle",
  "cleared location should return to idle",
);
await page.getByRole("button", { name: "自动定位" }).click();
await page.waitForSelector('.moment-compose-location[data-status="located"]', {
  timeout: 15000,
});
check(
  (await locationInput.inputValue()) === place.label,
  "explicit locate should fill the location again",
);
await closeComposer(page);

// ---------- 4. 拒绝定位权限：给提示，但仍可手动填写 ----------

const deniedContext = await browser.newContext({
  viewport: { width: 1200, height: 900 },
  locale: "zh-CN",
});
const denied = await deniedContext.newPage();
trackErrors(denied, "拒绝定位");
await login(denied);
await openComposer(denied);
await denied.waitForSelector(".moment-locate-hint", { timeout: 15000 });
const deniedHint = await denied.locator(".moment-locate-hint").innerText();
check(deniedHint.includes("定位权限"), `denied hint should explain permission, got ${deniedHint}`);
const deniedInput = denied.getByTestId("moment-location-input");
check(
  (await deniedInput.inputValue()) === "",
  "denied location should leave the input empty",
);
await deniedInput.fill("手动填写的位置");
await denied.waitForTimeout(300);
check(
  (await deniedInput.inputValue()) === "手动填写的位置",
  "manual input should work when location permission is denied",
);
await denied.screenshot({ path: "shots/moments-location-04-denied.png" });

// ---------- 5. 移动端：自动定位后布局不挤压 ----------

const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  permissions: ["geolocation"],
  geolocation: { latitude: 30.259, longitude: 120.13 },
  locale: "zh-CN",
});
const mobile = await mobileContext.newPage();
trackErrors(mobile, "移动端");
await mockReverse(mobile, { calls: 0, delayMs: 0 });
await login(mobile);
await openComposer(mobile);
await mobile.waitForSelector(
  '.moment-compose-location[data-status="located"]',
  { timeout: 15000 },
);
check(
  (await mobile.getByTestId("moment-location-input").inputValue()) === place.label,
  "mobile auto location should fill the input",
);
const overflow = await mobile.locator(".moment-compose-location").evaluate((node) => {
  const row = node.getBoundingClientRect();
  const input = node.querySelector("input")?.getBoundingClientRect();
  return input ? input.width < 80 || input.right > row.right + 1 : true;
});
check(!overflow, "mobile location row should keep enough room for the input");
await mobile.screenshot({ path: "shots/moments-location-05-mobile.png" });

check(consoleErrors.length === 0, `console errors: ${consoleErrors.join(" | ")}`);
await browser.close();

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(
  JSON.stringify(
    {
      ok: true,
      postText,
      momentId,
      storedLocation,
      screenshots: [
        "shots/moments-location-01-auto.png",
        "shots/moments-location-02-published.png",
        "shots/moments-location-03-manual.png",
        "shots/moments-location-04-denied.png",
        "shots/moments-location-05-mobile.png",
      ],
    },
    null,
    2,
  ),
);
