import assert from "node:assert/strict";
import { chromium } from "playwright";
import { MESSAGE_TEXT_MAX } from "../shared/messages.ts";

const base = process.env.BASE ?? "http://127.0.0.1:8791";
const browser = await chromium.launch({ headless: true });
const errors = [];

const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
let expectingRejection = false;
page.on("console", (m) => {
  if (m.type() !== "error") return;
  // 第 7 步是故意打一条会被拒的请求，浏览器会记一条 400 资源错误。
  if (expectingRejection) return;
  errors.push(`console: ${m.text()}`);
});

await page.goto(base, { waitUntil: "networkidle" });
await page.locator(".demo-account").nth(0).click();
await page.waitForSelector(".app-shell");

const conversation = page.locator(".conversation").filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) }).first();
await conversation.click();
await page.waitForTimeout(400);

const box = page.locator(".composer textarea");

// 1) 不到阈值不显示计数
await box.fill("短消息 " + "a".repeat(100));
assert.equal(await page.locator("[data-testid=composer-count]").count(), 0, "短消息不该显示计数");

// 2) 到 4500 字开始显示计数
await box.fill("字".repeat(4500));
await page.locator("[data-testid=composer-count]").waitFor({ timeout: 3000 });
assert.equal((await page.locator("[data-testid=composer-count]").innerText()).trim(), `4500/${MESSAGE_TEXT_MAX}`);

// 3) 5000 字：计数到顶并变红，再敲一个字进不来
await box.fill("字".repeat(MESSAGE_TEXT_MAX));
const count = page.locator("[data-testid=composer-count]");
assert.equal((await count.innerText()).trim(), `${MESSAGE_TEXT_MAX}/${MESSAGE_TEXT_MAX}`);
await page.waitForTimeout(250); // 颜色有 140ms 过渡，等它走完再取计算值
const colorAtLimit = await count.evaluate((el) => getComputedStyle(el).color);
assert.equal(colorAtLimit, "rgb(255, 59, 48)", "字数到顶应变红");
await box.focus();
await page.keyboard.type("X");
assert.equal((await box.inputValue()).length, MESSAGE_TEXT_MAX, "超过上限的输入必须被截断");
await page.screenshot({
  path: "shots/text-limit-composer.png",
  clip: { x: 0, y: 700, width: 1440, height: 260 },
});

// 4) 一次性粘贴 6000 字：截断到 5000，并提示一次
await box.fill("字".repeat(MESSAGE_TEXT_MAX + 1000));
assert.equal((await box.inputValue()).length, MESSAGE_TEXT_MAX, "粘贴超长文本必须截断");
const toast = page.locator(".toast");
await toast.waitFor({ timeout: 3000 });
assert.match(await toast.innerText(), new RegExp(`最多 ${MESSAGE_TEXT_MAX} 字`));

// 5) 5000 字能真的发出去（服务端同样放行）
const longText = "长消息" + "字".repeat(MESSAGE_TEXT_MAX - 3);
await box.fill(longText);
await box.press("Enter");
const bubble = page.locator(".message-row.own .message-text").last();
await bubble.waitFor({ timeout: 8000 });
assert.equal((await bubble.innerText()).length, MESSAGE_TEXT_MAX, "5000 字消息应完整发出");

// 6) 刷新后仍然是 5000 字（服务端落库，不是只在前端看起来正常）
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".app-shell");
await page.locator(".conversation").filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) }).first().click();
await page.waitForTimeout(600);
const persisted = page.locator(".message-row.own .message-text").last();
assert.equal((await persisted.innerText()).length, MESSAGE_TEXT_MAX, "刷新后长消息内容应完整");

// 7) 5001 字服务端必须拒绝（直接打接口）
expectingRejection = true;
const rejected = await page.evaluate(async (text) => {
  const token = localStorage.getItem("paopao_token");
  const conversations = await fetch("/api/bootstrap", { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
  const direct = conversations.conversations.find((c) => c.kind === "direct");
  const response = await fetch(`/api/conversations/${direct.id}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ content: text, clientMsgId: crypto.randomUUID() }),
  });
  return { status: response.status, body: await response.json() };
}, "字".repeat(MESSAGE_TEXT_MAX + 1));
assert.equal(rejected.status, 400, "服务端必须拒绝 5001 字");
assert.match(rejected.body.error, new RegExp(String(MESSAGE_TEXT_MAX)));

// 7.5) 表情插入仍走同一个草稿状态（addEmoji 改成读 ref 后回归一下）
await box.fill("");
await page.locator('button[title="表情"]').click();
await page.locator(".sticker-emoji-grid button").first().click();
const withEmoji = await box.inputValue();
assert.ok(withEmoji.length >= 1, "点表情应该插入输入框");
await page.locator('button[title="表情"]').click();
await box.fill("");

expectingRejection = false;
assert.deepEqual(errors, [], `不应有页面异常: ${errors.join("; ")}`);
console.log("OK 桌面端字数上限验证通过");

// 8) 手机布局：输入框上方的提示默认隐藏，接近上限时要能看到计数。
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const phone = await mobile.newPage();
phone.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
await phone.goto(base, { waitUntil: "networkidle" });
await phone.locator(".demo-account").nth(0).click();
await phone.waitForSelector(".app-shell");
await phone
  .locator(".conversation")
  .filter({ has: phone.locator(".conversation-name", { hasText: "苏晚" }) })
  .first()
  .click();
await phone.waitForTimeout(500);
const phoneBox = phone.locator(".composer textarea");
await phoneBox.fill("字".repeat(MESSAGE_TEXT_MAX));
const phoneCount = phone.locator("[data-testid=composer-count]");
await phoneCount.waitFor({ timeout: 3000 });
assert.equal((await phoneCount.innerText()).trim(), `${MESSAGE_TEXT_MAX}/${MESSAGE_TEXT_MAX}`);
assert.ok(await phoneCount.isVisible(), "手机端到达上限时也要显示计数");
await phone.screenshot({ path: "shots/text-limit-mobile.png" });

assert.deepEqual(errors, [], `不应有页面异常: ${errors.join("; ")}`);
console.log("OK 手机端字数上限验证通过");
await browser.close();
