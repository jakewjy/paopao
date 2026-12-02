/**
 * 密保问题回归（浏览器端）：
 * 1. 注册后在「设置 → 密保问题」里用「自己出题」保存 1 道题（少于 1 道会被拦）；
 * 2. 切到预设题，只勾 2 道时保存会被「至少 3 道」拦下；
 * 3. 退出登录 → 忘记密码默认走密保通道 → 答错一次 401、答对后直接进入应用；
 * 4. 旧密码失效、新密码可以登录，重置前拿到的 token 也失效。
 *
 * 运行前先启动一个独立服务（建议独立数据库）：
 *   PORT=8918 DB_PATH="$PWD/.data/security-questions-test.db" node server/src/index.ts
 * 然后：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" PAOPAO_BASE=http://127.0.0.1:8918 \
 *     node scripts/test-security-questions.mjs
 */
import path from "node:path";
import process from "node:process";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(process.cwd(), ".playwright-browsers");
const { chromium } = await import("playwright");

const base = process.env.PAOPAO_BASE ?? "http://127.0.0.1:8918";
const phone = `135${String(Date.now()).slice(-8)}`;
const oldPassword = "sq-old-1";
const newPassword = "sq-new-2";
const question = "我的第一只宠物叫什么？";
const answer = "小白";

let failures = 0;
function check(label, condition, detail = "") {
  if (!condition) failures += 1;
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}

/** 2026-11-13 起新注册账号会先弹「只属于你们两个人的空间」引导，先进入正常模式再测其它功能。 */
async function dismissOnboarding(page) {
  const skip = page.getByRole("button", { name: "先进入正常模式" });
  if ((await skip.count()) > 0 && (await skip.isVisible().catch(() => false))) {
    await skip.click();
    await page
      .waitForSelector(".onboarding", { state: "detached", timeout: 8000 })
      .catch(() => undefined);
  }
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));

async function postJson(url, body) {
  const response = await fetch(`${base}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

try {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "注册新账号" }).click();
  await page.locator('input[autocomplete="nickname"]').fill("密保回归");
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[autocomplete="new-password"]').nth(0).fill(oldPassword);
  await page.locator('input[autocomplete="new-password"]').nth(1).fill(oldPassword);
  await page.getByRole("button", { name: /注册并进入/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await dismissOnboarding(page);
  check("注册并进入", true);

  const tokenBeforeReset = await page.evaluate(() =>
    localStorage.getItem("paopao_token"),
  );

  // 设置 → 密保问题 → 自己出题，保存 1 道。
  await page.locator(".me-button").click();
  await page.waitForSelector(".modal-overlay");
  await page.waitForTimeout(500);
  // 用稳定的分组 class 定位：登录密码分组里也提到「密保问题」，不能再按文本筛 section。
  const securityRow = page.locator(".settings-group.security-settings").first();
  await securityRow.getByRole("button", { name: "设置" }).click();
  await page.waitForSelector(".security-editor");
  check(
    "预设题库至少有 8 道题",
    (await page.locator(".security-preset").count()) >= 8,
  );

  await page.getByRole("tab", { name: /自己出题/ }).click();
  await page.waitForSelector(".security-custom-row");
  const customInputs = page.locator(".security-custom-row input");
  await customInputs.nth(0).fill(question);
  await customInputs.nth(1).fill(answer);
  await page.getByRole("button", { name: "保存密保问题" }).click();
  await page.waitForSelector(".security-editor .settings-password-hint", {
    timeout: 8000,
  });
  check(
    "自己出题 1 道可以保存",
    (await page.locator(".security-editor .settings-password-hint").innerText()).includes(
      "已保存 1 道题",
    ),
  );

  // 预设模式少于 3 道：前端就拦住，不发请求。
  await page.getByRole("tab", { name: /用预设问题/ }).click();
  const boxes = page.locator(".security-preset input[type='checkbox']");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const presetAnswers = page.locator(".security-answer");
  await presetAnswers.nth(0).fill("杭州");
  await presetAnswers.nth(1).fill("育才小学");
  await page.getByRole("button", { name: "保存密保问题" }).click();
  await page.waitForSelector(".security-editor .form-error");
  check(
    "预设题少于 3 道有提示",
    (await page.locator(".security-editor .form-error").innerText()).includes(
      "至少要选 3 道",
    ),
  );

  // 退出登录，走忘记密码的密保通道。
  await page.locator(".modal-card").getByRole("button", { name: "退出登录" }).click();
  await page.waitForSelector(".auth-card");
  await page.getByRole("button", { name: "忘记密码？" }).click();
  await page.waitForSelector(".auth-segments");
  check(
    "忘记密码默认是密保问题通道",
    (await page.locator(".auth-segments button.active").innerText()).includes("密保问题"),
  );

  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.getByRole("button", { name: "获取我的密保问题" }).click();
  await page.waitForSelector('input[placeholder="当时的答案"]', { timeout: 8000 });
  check(
    "按手机号取回自己设置的问题",
    (await page.locator(".auth-form label").filter({ hasText: question }).count()) === 1,
  );

  const resetInputs = page.locator(".auth-form input[autocomplete='new-password']");
  await resetInputs.nth(0).fill(newPassword);
  await resetInputs.nth(1).fill(newPassword);

  // 先答错：401，页面还停在忘记密码，不会写 token。
  await page.locator('input[placeholder="当时的答案"]').fill("小黑");
  const wrongResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/security/reset") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /重置并进入/ }).click();
  check("答错密保返回 401", (await wrongResponse).status() === 401);
  await page.waitForSelector(".auth-form .form-error");
  check(
    "答错有提示",
    (await page.locator(".auth-form .form-error").innerText()).includes(
      "密保问题答案不正确",
    ),
  );

  // 答对：直接进入应用。
  await page.locator('input[placeholder="当时的答案"]').fill(answer);
  const okResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/security/reset") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /重置并进入/ }).click();
  check("答对密保返回 200", (await okResponse).status() === 200);
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  check("重置后自动登录进入应用", true);

  const tokenAfterReset = await page.evaluate(() =>
    localStorage.getItem("paopao_token"),
  );
  check("重置后拿到新的 token", Boolean(tokenAfterReset) && tokenAfterReset !== tokenBeforeReset);

  // 服务端断言：旧 token 失效、旧密码失效、新密码可登录。
  const stale = await fetch(`${base}/api/me`, {
    headers: { Authorization: `Bearer ${tokenBeforeReset}` },
  });
  check("重置前的 token 已失效", stale.status === 401, `${stale.status}`);

  const oldLogin = await postJson("/api/auth/login", {
    phone,
    password: oldPassword,
  });
  check("旧密码登录失败", oldLogin.status === 401, `${oldLogin.status}`);
  const newLogin = await postJson("/api/auth/login", {
    phone,
    password: newPassword,
  });
  check("新密码可以登录", newLogin.status === 200, `${newLogin.status}`);

  check("页面无 JS 异常", pageErrors.length === 0, pageErrors.join(" | "));
} catch (error) {
  failures += 1;
  console.error("测试中断：", error);
} finally {
  await browser.close();
  if (failures > 0) process.exitCode = 1;
  else console.log("ALL_SECURITY_QUESTION_CHECKS_PASS");
}
