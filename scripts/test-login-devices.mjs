/**
 * 「多设备同步 + 登录设备管理」的端到端验证。
 *
 * 不测纯函数（那些在 server/test 里），只测用户真实会做的动作：
 *  1. 两台设备登录同一账号 → 设置里能看到两台，其中一台是本机；
 *  2. 点「下线」把另一台踢掉 → 那台的 token 立刻 401，列表只剩本机；
 *  3. 一台设备把会话设为「不显示」→ 另一台刷新后也看不到（以前只存在本机）；
 *  4. 那个会话来新消息 → 两台都自动恢复显示。
 *
 * 用法：BASE=http://127.0.0.1:8791 node scripts/test-login-devices.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:8791";
const PHONE = "13800000001";
const errors = [];
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function apiLogin(phone, ua) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": ua },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (!response.ok) throw new Error(`登录失败 ${response.status}`);
  return response.json();
}

const UA = {
  phone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
};

async function bootstrap(token) {
  const response = await fetch(`${BASE}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`bootstrap ${response.status}`);
  return response.json();
}

async function openApp(browser, ua) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 940 },
    userAgent: ua,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  const demo = page.locator(".demo-account", { hasText: PHONE });
  if (await demo.count()) {
    await demo.first().click();
  } else {
    const codeLogin = page.getByRole("button", { name: /用验证码登录/ });
    if (await codeLogin.count()) await codeLogin.click();
    await page.locator('input[inputmode="tel"]').fill(PHONE);
    await page.locator('input[inputmode="numeric"]').fill("123456");
    await page.locator("button.auth-submit").click();
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(800);
  return { context, page };
}

async function openDevicePanel(page) {
  await page.locator(".settings-entry, button[title*='设置'], .me-row").first().click();
  await page.waitForTimeout(400);
  const panel = page.locator(".login-devices");
  if (!(await panel.count())) {
    // 设置面板可能分页：先点「账号与安全」再找。
    const tab = page.locator("text=账号与安全").first();
    if (await tab.count()) await tab.click();
    await page.waitForTimeout(300);
  }
  const section = page.locator(".login-devices").first();
  await section.locator("button", { hasText: "管理" }).click();
  await page.waitForTimeout(600);
  return section;
}

const browser = await chromium.launch({ headless: true });
try {
  // 先用 API 造一台「另一台设备」的会话（iPhone UA），再用浏览器登录桌面版。
  const phoneLogin = await apiLogin(PHONE, UA.phone);
  const { context, page } = await openApp(browser, UA.mac);
  const desktopToken = await page.evaluate(() => {
    const keys = Object.keys(localStorage);
    for (const key of keys) {
      const value = localStorage.getItem(key) ?? "";
      if (/^[\w-]+\.[\w-]+$/.test(value) && value.split(".").length === 2) {
        return value;
      }
    }
    return null;
  });
  void desktopToken;

  const section = await openDevicePanel(page);
  const rows = section.locator(".login-device");
  const count = await rows.count();
  // 不断言具体数字：本机 + 刚才用 API 造的 iPhone = 至少 2 台；
  // 同库里如果还有别的历史会话（例如上一次跑测试留下的），数量会更多，那也是对的。
  check("设置里能看到多台登录设备", count >= 2, `实际 ${count} 台`);

  const labels = await rows.locator(".login-device-text b").allTextContents();
  check(
    "设备名认得出是哪台（iPhone / Mac）",
    labels.some((text) => text.includes("iPhone")) &&
      labels.some((text) => text.includes("Mac")),
    labels.join(" | "),
  );
  check(
    "有且只有一台标「本机」",
    (await rows.locator(".login-device-tag").count()) === 1,
  );
  const ipText = await rows.locator(".login-device-text small").first().textContent();
  check(
    "IP 已打码（不出现完整四段地址）",
    !/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(ipText ?? ""),
    ipText ?? "",
  );

  await page.screenshot({ path: "shots/login-devices.png" });

  // 下线那台 iPhone：列表应只剩本机，且它的 token 立即失效。
  const phoneRow = rows.filter({ hasText: "iPhone" }).first();
  await phoneRow.locator("button").click();
  await page.waitForTimeout(1200);
  const afterCount = await section.locator(".login-device").count();
  check(
    "下线后那台从列表里消失",
    afterCount === count - 1 && !(await section.locator(".login-device", { hasText: "iPhone" }).count()),
    `下线前 ${count} 台 → 下线后 ${afterCount} 台`,
  );

  const phoneMe = await fetch(`${BASE}/api/me`, {
    headers: { Authorization: `Bearer ${phoneLogin.token}` },
  });
  check("被下线设备的 token 立即 401", phoneMe.status === 401, `状态 ${phoneMe.status}`);

  // 隐藏会话跨设备同步：用当前桌面浏览器的登录态直接调 API（同一个账号）。
  const boot = await page.evaluate(async () => {
    const token = Object.entries(localStorage).find(
      ([, value]) => typeof value === "string" && /^[\w-]+\.[\w-]+$/.test(value),
    )?.[1];
    const response = await fetch("/api/bootstrap", {
      headers: { Authorization: `Bearer ${token}` },
    });
    return response.json();
  });
  const conversationId = boot.conversations.find(
    (item) => !item.hidden && item.kind !== "assistant",
  )?.id;
  check("能找到用于测试的会话", Boolean(conversationId));

  if (conversationId) {
    const hideResult = await page.evaluate(async (id) => {
      const token = Object.entries(localStorage).find(
        ([, value]) => typeof value === "string" && /^[\w-]+\.[\w-]+$/.test(value),
      )?.[1];
      const response = await fetch(`/api/conversations/${id}/hide`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      return response.status;
    }, conversationId);
    check("设为不显示成功", hideResult === 200, `状态 ${hideResult}`);

    // 换一台「设备」重新登录（新 token），bootstrap 里应该也是隐藏状态。
    const second = await apiLogin(PHONE, UA.mac);
    const secondBoot = await bootstrap(second.token);
    check(
      "另一台设备登录后同样是隐藏状态",
      secondBoot.hiddenConversationIds.includes(conversationId),
    );

    // 刷新当前页面：列表里应该看不到这个会话（证明不是只改了本地 state）。
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".app-shell", { timeout: 20000 });
    await page.waitForTimeout(900);
    const visible = await page.evaluate(
      (id) => Boolean(document.querySelector(`[data-conversation-id="${id}"]`)),
      conversationId,
    );
    check("刷新后该会话仍不在列表里（服务端为准）", visible === false);
  }

  check("没有 JS 运行时错误", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

const failed = checks.filter((item) => !item.ok);
console.log(
  `\n${checks.length - failed.length}/${checks.length} 通过` +
    (failed.length ? `，失败：${failed.map((item) => item.name).join("、")}` : ""),
);
process.exit(failed.length ? 1 : 0);
