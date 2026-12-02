/**
 * 提醒中心浏览器回归：
 * - 新功能公告红点、全部已读（截图 reminder-01）
 * - 纪念日一键开启每年提醒（截图 reminder-02）
 * - 自定义提醒创建、到点弹出提醒并写回服务端（截图 reminder-03/04）
 * - 特别关心：免打扰也提醒、未读汇总、打开会话后清零（截图 reminder-05）
 * - 审核员发布更新，在线用户实时收到（截图 reminder-06）
 * - 移动端布局（截图 reminder-07）
 *
 * 建议用独立的临时数据库启动服务，避免污染演示数据：
 *   PORT=8911 DB_PATH=/tmp/paopao-reminders-e2e.db node server/src/index.ts
 *   BASE_URL=http://127.0.0.1:8911 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-reminders.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8911";
const SHOTS = "shots";
const results = {};
const errors = [];

async function apiLogin(phone) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (!response.ok) {
    throw new Error(`登录 ${phone} 失败：${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function api(token, method, pathname, body) {
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${method} ${pathname} -> ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

function localInput(timestamp) {
  const date = new Date(timestamp);
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function loginPage(browser, phone, viewport = { width: 1440, height: 960 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${phone}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${phone}: ${message.text()}`);
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  // 登录页有两个版本：旧的「进入泡泡」入口和现在的密码/验证码表单；演示账号
  // 还可以直接点卡片进（本机演示库）。三种入口都兼容，测试不因登录页改版而失效。
  const demo = page.locator(".demo-account", { hasText: phone });
  if (await demo.count()) {
    await demo.first().click();
  } else {
    const codeLogin = page.getByRole("button", { name: /用验证码登录/ });
    if (await codeLogin.count()) await codeLogin.click();
    await page.locator('input[inputmode="tel"]').fill(phone);
    await page.locator('input[inputmode="numeric"]').fill("123456");
    await page.locator("button.auth-submit").click();
  }
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(900);
  return { context, page };
}

async function bellBadge(page) {
  const badge = page.locator(".reminder-bell-badge");
  if ((await badge.count()) === 0) return 0;
  return Number((await badge.textContent()).replace(/\D/g, "")) || 0;
}

async function apiMessage(token, conversationId, content) {
  return api(token, "POST", `/api/conversations/${conversationId}/messages`, {
    content,
    clientMsgId: `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
}

const browser = await chromium.launch({ headless: true });
const linLogin = await apiLogin("13800000001");
const chenLogin = await apiLogin("13800000003");
const adminLogin = await apiLogin("13800000004");

const {
  context: linContext,
  page: lin,
} = await loginPage(browser, "13800000001");
const { context: adminContext, page: admin } = await loginPage(
  browser,
  "13800000004",
);

// ---------- 1. 公告红点与全部已读 ----------
assert((await bellBadge(lin)) === 3, "登录后铃铛应显示 3 条未读更新");
await lin.locator(".reminder-bell").click();
await lin.waitForSelector(".reminder-center");
assert(
  (await lin.locator(".announcement-card.unread").count()) === 3,
  "提醒中心应有 3 条未读公告",
);
await lin.screenshot({ path: `${SHOTS}/reminder-01-updates.png` });

await lin.getByRole("button", { name: "全部标为已读" }).click();
await lin.waitForTimeout(700);
assert((await bellBadge(lin)) === 0, "全部已读后铃铛红点应消失");
results.updatesRead = true;

// ---------- 2. 纪念日每年提醒 ----------
await lin.getByRole("tab", { name: /我的提醒/ }).click();
await lin.waitForSelector(".anniversary-card");
await lin.screenshot({ path: `${SHOTS}/reminder-02-anniversary.png` });
await lin.getByRole("button", { name: "开启每年提醒" }).click();
await lin.waitForSelector(".reminder-list", { timeout: 5000 });
assert(
  (await lin.locator(".reminder-list").innerText()).includes("每年"),
  "纪念日提醒应标记为每年重复",
);
assert(
  await lin.getByRole("button", { name: "关闭提醒" }).count(),
  "开启后按钮应变成关闭提醒",
);
results.anniversaryReminder = true;

// ---------- 3. 自定义提醒到点 ----------
const title = `e2e 提醒 ${Date.now().toString().slice(-6)}`;
await lin.getByRole("button", { name: "新建提醒" }).click();
await lin.locator('.reminder-form input[placeholder*="苏晚买周年礼物"]').fill(title);
await lin
  .locator('.reminder-form input[type="datetime-local"]')
  .fill(localInput(Date.now() + 5000));
await lin.screenshot({ path: `${SHOTS}/reminder-03-form.png` });
await lin.getByRole("button", { name: "创建提醒" }).click();
await lin.waitForTimeout(800);
assert(
  (await lin.locator(".reminder-list").innerText()).includes(title),
  "新建的提醒应出现在列表里",
);
await lin.waitForFunction(
  (needle) => document.querySelector(".toast")?.textContent?.includes(needle),
  title,
  { timeout: 30000 },
);
assert(
  (await lin.locator(".toast").textContent()).includes("⏰ 提醒"),
  "到点后应弹出提醒 toast",
);
await lin.screenshot({ path: `${SHOTS}/reminder-04-fired.png` });

const centerAfterFire = await api(linLogin.token, "GET", "/api/reminder-center");
const fired = centerAfterFire.center.reminders.find((item) => item.title === title);
assert(fired?.lastFiredAt, "到点提醒应写回服务端的 lastFiredAt");
results.reminderFired = true;

// ---------- 4. 特别关心 ----------
await lin.locator('.modal-card .icon-btn[aria-label="关闭"]').click();
await lin.waitForTimeout(300);
const linBootstrap = await api(linLogin.token, "GET", "/api/bootstrap");
const chenConversation = linBootstrap.conversations.find(
  (item) => item.kind === "direct" && item.peer.id === chenLogin.user.id,
);
assert(chenConversation, "林一应该和陈默有单聊");
await lin.locator(".conversation", { hasText: "陈默" }).click();
await lin.waitForTimeout(500);
await lin.locator('button[aria-label="更多"]').click();
await lin.locator(".popover button", { hasText: "消息免打扰" }).click();
await lin.waitForSelector(".conversation-settings");
await lin.locator('button[aria-label="开启特别关心"]').click();
await lin.waitForTimeout(500);
await lin.screenshot({ path: `${SHOTS}/reminder-08-priority-setting.png` });
await lin.locator('button[aria-label="开启消息免打扰"]').click();
await lin.waitForTimeout(400);
await lin.getByRole("button", { name: "完成" }).click();
await lin.waitForTimeout(400);
assert(
  (await lin.locator(".conversation .priority-chip").count()) > 0,
  "会话列表应出现特别关心星标",
);

// 切到别的会话再收消息，模拟「没在看特别关心的人」。
await lin.locator(".conversation", { hasText: "苏晚" }).first().click();
await lin.waitForTimeout(600);
await apiMessage(chenLogin.token, chenConversation.id, "特别关心的消息，免打扰也要提醒");
await lin.waitForTimeout(900);
await lin.locator(".reminder-bell").click();
await lin.getByRole("tab", { name: /特别关心/ }).click();
await lin.waitForTimeout(400);
const priorityText = await lin.locator(".priority-list").innerText();
assert(priorityText.includes("陈默"), "特别关心列表应包含陈默");
assert(priorityText.includes("1 条消息还没读"), "应显示未读汇总");
assert((await bellBadge(lin)) === 1, "特别关心未读应计入铃铛角标");
await lin.screenshot({ path: `${SHOTS}/reminder-05-priority.png` });

await lin.locator(".priority-row").click();
await lin.waitForTimeout(1500);
assert(
  (await bellBadge(lin)) === 0,
  "打开会话读完消息后，特别关心未读应从铃铛清掉",
);
results.priority = true;

// ---------- 5. 审核员发布更新，在线用户实时收到 ----------
await admin.locator(".reminder-bell").click();
await admin.getByRole("button", { name: "发布更新" }).click();
await admin.locator('.reminder-publish input[placeholder="0.4.0"]').fill("0.4.0");
await admin
  .locator('.reminder-publish input[placeholder*="这次更新"]')
  .fill("提醒中心正式上线");
await admin
  .locator(".reminder-publish textarea")
  .fill("侧栏铃铛汇聚更新与提醒\n特别关心支持免打扰例外");
await admin.getByRole("button", { name: "发布并提醒所有人" }).click();
await admin.waitForTimeout(900);
assert(
  (await admin.locator(".announcement-card").first().innerText()).includes(
    "提醒中心正式上线",
  ),
  "发布者应立刻看到新公告",
);

await lin.waitForFunction(
  () => document.querySelector(".toast")?.textContent?.includes("泡泡更新"),
  null,
  { timeout: 8000 },
);
await lin.waitForTimeout(500);
assert((await bellBadge(lin)) === 1, "发布后在线用户铃铛应出现 1 条未读");
await lin.locator(".reminder-bell").click();
await lin.getByRole("tab", { name: /更新/ }).click();
await lin.waitForTimeout(500);
assert(
  (await lin.locator(".announcement-card").first().innerText()).includes(
    "提醒中心正式上线",
  ),
  "在线用户应实时收到公告",
);
await lin.screenshot({ path: `${SHOTS}/reminder-06-admin-publish.png` });
results.publish = true;

// ---------- 6. 移动端 ----------
const mobile = await loginPage(browser, "13800000002", {
  width: 390,
  height: 844,
});
await mobile.page.locator(".reminder-bell").click();
await mobile.page.waitForSelector(".reminder-center");
await mobile.page.waitForTimeout(500);
await mobile.page.screenshot({ path: `${SHOTS}/reminder-07-mobile.png` });
results.mobile = true;

// ---------- 收尾 ----------
assert(errors.length === 0, `页面报错：${errors.join(" | ")}`);
console.log(JSON.stringify(results, null, 2));
await browser.close();
