/**
 * 附近的人 / 提醒中心截图：浅色 + 深色各一组。
 *
 * 运行：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *   node scripts/shot-nearby-reminders-agent.mjs
 */
import { chromium } from "playwright";

const BASE = "http://127.0.0.1:8787/";
const out = (name) => `shots/agent-${name}.png`;
const errors = [];

const browser = await chromium.launch({ headless: true });

async function openApp(mode) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
    colorScheme: mode,
  });
  if (mode === "dark") {
    await context.addInitScript(() =>
      localStorage.setItem("paopao-appearance", "dark"),
    );
  }
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`[${mode}] console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    errors.push(`[${mode}] pageerror: ${error.message}`);
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(700);
  return { context, page };
}

async function closeNearby(page) {
  await page.evaluate(() => {
    const back = document.querySelector(".nearby-back");
    if (back instanceof HTMLElement) back.click();
  });
  await page.waitForTimeout(500);
}

async function shoot(mode) {
  const { context, page } = await openApp(mode);

  await page.getByRole("button", { name: /打开附近的人/ }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: out(`nearby-${mode}`) });

  // 位置选择弹窗
  const locationButton = page.locator('[data-testid="nearby-location-button"]');
  if (await locationButton.count()) {
    await locationButton.click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: out(`nearby-picker-${mode}`) });
    await page.getByRole("button", { name: "关闭" }).click();
    await page.waitForTimeout(400);
  }

  await closeNearby(page);
  await page.locator(".reminder-bell").click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: out(`reminders-${mode}`) });

  // 我的提醒 tab
  await page.getByRole("tab", { name: /我的提醒/ }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: out(`reminders-tab-${mode}`) });

  // 新建提醒表单
  const create = page.getByRole("button", { name: "新建提醒" });
  if (await create.count()) {
    await create.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: out(`reminders-form-${mode}`) });
  }

  // 特别关心 tab
  await page.getByRole("tab", { name: /特别关心/ }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: out(`reminders-priority-${mode}`) });

  await context.close();
}

await shoot("light");
await shoot("dark");
await browser.close();

if (errors.length) {
  console.error("Console/page errors:\n" + errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log("No console errors. Screenshots written to shots/.");
}
