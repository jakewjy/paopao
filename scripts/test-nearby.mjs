/**
 * 附近的人端到端测试：
 * 侧栏入口 → 列表按距离排序 → 切换范围 → 更换演示地点 →
 * 关闭可见后好友那边立刻消失 → 重新出现 → 打招呼打开会话 →
 * 移动端布局可用。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-nearby.mjs
 *   BASE_URL=http://127.0.0.1:8898 node scripts/test-nearby.mjs
 *
 * 建议用独立端口和全新数据库启动服务，避免上一次打招呼留下的会话影响断言：
 *   PORT=8898 DB_PATH="$PWD/.data/nearby-test.db" node server/src/index.ts
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8898";

await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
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

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForTimeout(600);
  if ((await page.locator(".app-shell").count()) === 0) {
    await page
      .getByRole("button", { name: /进入泡泡|登录/ })
      .first()
      .click()
      .catch(() => undefined);
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
}

/** 把演示账号恢复到望京的默认位置，方便重复运行脚本。 */
async function resetNearby(page, lat, lng) {
  await page.evaluate(
    async ({ lat, lng }) => {
      const token = localStorage.getItem("paopao_token");
      await fetch("/api/nearby/me", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ lat, lng, label: "北京 · 望京", visible: true }),
      });
    },
    { lat, lng },
  );
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(700);
}

async function openNearby(page) {
  await page.getByRole("button", { name: "打开附近的人" }).first().click();
  await page.waitForSelector('[data-testid="nearby-view"]', {
    timeout: 10000,
  });
  await page.waitForTimeout(700);
}

function personCard(page, name) {
  return page.locator(".nearby-person").filter({ hasText: name });
}

async function waitListCount(page, count) {
  const started = Date.now();
  while (Date.now() - started < 10000) {
    const actual = await page.locator(".nearby-person").count();
    if (actual === count) return;
    await page.waitForTimeout(150);
  }
  assert.fail(`附近列表人数没有变成 ${count}`);
}

async function waitPerson(page, name, present = true) {
  const started = Date.now();
  while (Date.now() - started < 10000) {
    const count = await personCard(page, name).count();
    if ((count > 0) === present) return;
    await page.waitForTimeout(150);
  }
  assert.fail(`${name} 的显示状态没有变成 ${present ? "出现" : "消失"}`);
}

(async () => {
  const contextA = await browser.newContext({
    viewport: { width: 1280, height: 860 },
  });
  const contextB = await browser.newContext({
    viewport: { width: 1280, height: 860 },
  });
  const contextMobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const pageMobile = await contextMobile.newPage();
  trackErrors(pageA, "lin");
  trackErrors(pageB, "su");
  trackErrors(pageMobile, "chen");

  try {
    await login(pageA, "林一");
    await login(pageB, "苏晚");
    await resetNearby(pageA, 39.9964, 116.4808);
    await resetNearby(pageB, 39.9972, 116.4759);

    // ---------- 1. 入口、距离排序和隐私说明 ----------
    await openNearby(pageA);
    await pageA.waitForSelector('[data-testid="nearby-list"]');
    await waitListCount(pageA, 7);

    const first = pageA.locator(".nearby-person").first();
    assert.match(await first.innerText(), /顾南/);
    assert.match(await first.innerText(), /70m/);
    assert.match(
      await pageA.locator(".nearby-visibility").innerText(),
      /你正出现在附近的人里/,
    );
    assert.equal(
      await pageA.locator('[data-testid="nearby-person"]').filter({ hasText: "林一" }).count(),
      0,
      "自己的资料不应该出现在列表里",
    );
    assert.equal(
      await pageA.locator("text=泡泡审核").count(),
      0,
      "审核账号不应该出现在附近的人里",
    );
    await pageA.screenshot({ path: "shots/nearby-desktop.png" });

    // ---------- 2. 切换范围 ----------
    await pageA.locator('[data-testid="nearby-radius-1000"]').click();
    await pageA.waitForTimeout(900);
    await waitPerson(pageA, "小满", false);
    await waitPerson(pageA, "苏晚", true);
    assert.match(
      await pageA.locator(".nearby-count").innerText(),
      /5 人/,
    );

    await pageA.locator('[data-testid="nearby-radius-5000"]').click();
    await pageA.waitForTimeout(900);
    await waitPerson(pageA, "小满", true);

    // ---------- 3. 城市与商圈：上海 → 陆家嘴 ----------
    await pageA.locator('[data-testid="nearby-location-button"]').click();
    await pageA.waitForSelector(".nearby-locate-btn");
    // 等弹窗 0.2s 入场动画结束再截图，避免截到半透明状态。
    await pageA.waitForTimeout(450);
    await pageA.screenshot({ path: "shots/nearby-location.png" });

    await pageA.locator('[data-testid="nearby-city-shanghai"]').click();
    await pageA.waitForTimeout(250);
    await pageA.screenshot({ path: "shots/nearby-cities.png" });
    await pageA.locator('[data-testid="nearby-preset-lujiazui"]').click();
    await pageA.waitForTimeout(1200);
    assert.match(
      await pageA.locator(".nearby-location-main").innerText(),
      /上海 · 陆家嘴/,
    );
    await waitPerson(pageA, "江屿", true);
    await waitPerson(pageA, "顾南", false);
    await pageA.screenshot({ path: "shots/nearby-shanghai.png" });

    // 切回北京 · 望京，后面继续用北京演示账号验证可见性和打招呼。
    await pageA.locator('[data-testid="nearby-location-button"]').click();
    await pageA.waitForTimeout(300);
    await pageA.locator('[data-testid="nearby-city-beijing"]').click();
    await pageA.waitForTimeout(250);
    await pageA.locator('[data-testid="nearby-preset-wangjing"]').click();
    await pageA.waitForTimeout(1200);
    await waitPerson(pageA, "顾南", true);
    await waitListCount(pageA, 7);

    // ---------- 4. 更换位置：三里屯 ----------
    await pageA.locator('[data-testid="nearby-location-button"]').click();
    await pageA.waitForTimeout(300);
    await pageA.locator('[data-testid="nearby-preset-sanlitun"]').click();
    await pageA.waitForTimeout(1200);
    assert.match(
      await pageA.locator(".nearby-location-main").innerText(),
      /三里屯/,
    );
    await waitPerson(pageA, "木木", true);
    await waitPerson(pageA, "顾南", false);

    // 回到望京，后面的可见性测试沿用演示账号的默认位置。
    await pageA.locator('[data-testid="nearby-location-button"]').click();
    await pageA.waitForTimeout(300);
    await pageA.locator('[data-testid="nearby-city-beijing"]').click();
    await pageA.waitForTimeout(250);
    await pageA.locator('[data-testid="nearby-preset-wangjing"]').click();
    await pageA.waitForTimeout(1200);
    await waitPerson(pageA, "顾南", true);

    // ---------- 5. 关闭可见：好友那边立刻看不到 ----------
    await pageA.locator('[data-testid="nearby-visibility-toggle"]').click();
    await pageA.waitForTimeout(800);
    assert.match(
      await pageA.locator(".nearby-visibility").innerText(),
      /你还没有出现在附近的人里/,
    );
    await pageA.screenshot({ path: "shots/nearby-hidden.png" });

    await openNearby(pageB);
    await waitPerson(pageB, "苏晚", false);
    await waitPerson(pageB, "顾南", true);
    assert.equal(
      await pageB.locator(".nearby-person").filter({ hasText: "林一" }).count(),
      0,
      "隐藏后好友列表里不应出现林一",
    );

    // 重新打开可见，好友刷新后又能看到。
    await pageA.locator('[data-testid="nearby-visibility-toggle"]').click();
    await pageA.waitForTimeout(800);
    assert.match(
      await pageA.locator(".nearby-visibility").innerText(),
      /你正出现在附近的人里/,
    );
    await pageB.getByRole("button", { name: "刷新附近的人" }).click();
    await pageB.waitForTimeout(1000);
    await waitPerson(pageB, "林一", true);

    // ---------- 6. 打招呼：打开会话并带上第一条招呼语 ----------
    const gu = personCard(pageA, "顾南");
    const action = gu.getByRole("button");
    const label = await action.innerText();
    await action.click();
    await pageA.waitForSelector(".chat", { timeout: 10000 });
    await pageA.waitForTimeout(900);
    assert.equal(
      await pageA.locator(".conversation").filter({ hasText: "顾南" }).count(),
      1,
      "打招呼后侧栏应该出现和顾南的会话",
    );
    if (label.includes("打招呼")) {
      await pageA.waitForSelector(".message-text", { timeout: 8000 });
      assert.match(
        await pageA.locator(".message-scroll").innerText(),
        /嗨，在附近看到你，打个招呼～/,
      );
    }
    await pageA.screenshot({ path: "shots/nearby-chat.png" });

    // ---------- 7. 移动端 ----------
    await login(pageMobile, "陈默");
    await openNearby(pageMobile);
    await pageMobile.waitForSelector('[data-testid="nearby-list"]');
    const box = await pageMobile
      .locator('[data-testid="nearby-view"]')
      .boundingBox();
    assert.ok(box && box.width === 390, "移动端附近页面应铺满屏幕");
    await pageMobile.screenshot({ path: "shots/nearby-mobile.png" });

    // 移动端也要能选城市和商圈。
    await pageMobile.locator('[data-testid="nearby-location-button"]').click();
    await pageMobile.waitForSelector(".nearby-city-tabs");
    await pageMobile.waitForTimeout(450);
    await pageMobile.screenshot({ path: "shots/nearby-mobile-cities.png" });

    assert.deepEqual(consoleErrors, [], consoleErrors.join("\n"));
    console.log("nearby e2e ok");
  } finally {
    await contextA.close();
    await contextB.close();
    await contextMobile.close();
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  console.error(consoleErrors.join("\n"));
  process.exit(1);
});
