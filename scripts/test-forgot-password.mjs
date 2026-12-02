/**
 * 忘记密码回归：
 * 1. 注册一个账号，退出后在登录页点「忘记密码？」；
 * 2. 两次新密码不一致时本地就拦下来，不发请求；
 * 3. 验证码错误显示服务端提示，登录态不受影响；
 * 4. 验证码正确时重置成功并直接进入应用；
 * 5. 新密码可以登录、旧密码失效，之前失败次数不会把账号锁死；
 * 6. 带 cf-connecting-ip 的「隧道 / 公网」请求直接 403，不能拿公开的 123456 改别人密码。
 *
 * 运行前先启动服务（建议独立数据库）：
 *   PORT=8917 DB_PATH="$PWD/.data/forgot-password-test.db" node server/src/index.ts
 * 然后：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-forgot-password.mjs
 * 也可以用 PAOPAO_BASE 指向别的地址。
 */
import path from "node:path";
import process from "node:process";

// 仓库自带的 Chromium 放在 .playwright-browsers；没设过环境变量时用它。
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(process.cwd(), ".playwright-browsers");
const { chromium } = await import("playwright");

const base = process.env.PAOPAO_BASE ?? "http://127.0.0.1:8917";
const phone = `136${String(Date.now()).slice(-8)}`;
const oldPassword = "forgot-old-1";
const newPassword = "forgot-new-2";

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
let sessionToken = null;

try {
  // 0. 公网 / 隧道请求必须被拒绝（模拟 Cloudflare 的 cf-connecting-ip）。
  const remote = await fetch(`${base}/api/auth/reset`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-connecting-ip": "203.0.113.9",
    },
    body: JSON.stringify({ phone: "13800000001", code: "123456", password: "hijack-123" }),
  });
  check("隧道请求重置被拒（403）", remote.status === 403, `${remote.status}`);
  check(
    "403 提示说明只有本机可以重置",
    ((await remote.json()).error ?? "").includes("服务器本机"),
  );

  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "注册新账号" }).click();
  await page.locator('input[autocomplete="nickname"]').fill("找回密码");
  await page.locator('input[inputmode="tel"]').fill(phone);
  const registerPasswords = page.locator('input[autocomplete="new-password"]');
  await registerPasswords.nth(0).fill(oldPassword);
  await registerPasswords.nth(1).fill(oldPassword);
  await page.getByRole("button", { name: /注册并进入/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await dismissOnboarding(page);
  check("注册并进入", true);

  // 退出，回到登录页。
  await page.locator(".me-button").click();
  await page.waitForSelector(".modal-overlay");
  await page.locator(".modal-card").getByRole("button", { name: "退出登录" }).click();
  await page.waitForSelector(".auth-card");

  // 1. 登录页的「忘记密码？」入口。
  await page.getByRole("button", { name: "忘记密码？" }).click();
  check("进入忘记密码页", (await page.locator(".auth-back").count()) === 1);
  check(
    "标题变成重新设置登录密码",
    (await page.locator(".auth-card h2").innerText()).includes("重新设置登录密码"),
  );
  // 默认是密保问题通道；本用例测的是演示验证码通道，先切过去。
  await page.getByRole("tab", { name: "演示验证码" }).click();
  check(
    "本机提示里说明了重置范围",
    (await page.locator(".auth-note").innerText()).includes("127.0.0.1"),
  );

  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.getByRole("button", { name: "获取验证码" }).click();
  check(
    "获取验证码填入演示码",
    (await page.locator('input[autocomplete="one-time-code"]').inputValue()) === "123456",
  );

  // 2. 两次密码不一致：前端直接拦，不应该发请求。
  const resetInputs = page.locator(".auth-form input[autocomplete='new-password']");
  await resetInputs.nth(0).fill(newPassword);
  await resetInputs.nth(1).fill(`${newPassword}-typo`);
  await page.getByRole("button", { name: /重置并进入/ }).click();
  await page.waitForSelector(".auth-form .form-error");
  check(
    "两次密码不一致有提示",
    (await page.locator(".auth-form .form-error").innerText()).includes("不一致"),
  );

  // 3. 验证码错误：显示服务端提示，仍停在登录页。
  await resetInputs.nth(1).fill(newPassword);
  await page.locator('input[autocomplete="one-time-code"]').fill("000000");
  const wrongCodeResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/reset") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /重置并进入/ }).click();
  check("错误验证码返回 401", (await wrongCodeResponse).status() === 401);
  await page.waitForSelector(".auth-form .form-error");
  check(
    "错误验证码有提示",
    (await page.locator(".auth-form .form-error").innerText()).includes("验证码不正确"),
  );
  check("失败后仍无登录 token", (await page.evaluate(() => localStorage.getItem("paopao_token"))) === null);

  // 4. 正确验证码：重置成功直接进入应用。
  await page.getByRole("button", { name: "获取验证码" }).click();
  const resetResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/reset") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /重置并进入/ }).click();
  check("重置接口返回 200", (await resetResponse).status() === 200);
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  check("重置后自动登录", true);
  sessionToken = await page.evaluate(() => localStorage.getItem("paopao_token"));
  check("本地保存了新 token", Boolean(sessionToken));

  // 5. 新密码能登录，旧密码失效。
  await page.locator(".me-button").click();
  await page.waitForSelector(".modal-overlay");
  await page.locator(".modal-card").getByRole("button", { name: "退出登录" }).click();
  await page.waitForSelector(".auth-card");
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[autocomplete="current-password"]').fill(oldPassword);
  await page.locator(".auth-submit").click();
  await page.waitForSelector(".form-error", { timeout: 8000 });
  check(
    "旧密码登录失败",
    (await page.locator(".form-error").innerText()).includes("不正确"),
  );

  await page.locator('input[autocomplete="current-password"]').fill(newPassword);
  await page.locator(".auth-submit").click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  check("新密码可以登录", true);
  sessionToken = await page.evaluate(() => localStorage.getItem("paopao_token"));

  // 6. 返回登录也能回到正常登录页。
  check("页面无 JS 异常", pageErrors.length === 0, pageErrors.join(" | "));
} finally {
  // 尽力清理测试账号，避免污染本地演示数据。
  try {
    if (sessionToken) {
      const response = await fetch(`${base}/api/account`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      if (response.ok) console.log("清理测试账号完成");
    }
  } catch {
    // 清理是尽力而为。
  }
  await browser.close();
}

console.log(failures === 0 ? "ALL_FORGOT_PASSWORD_CHECKS_PASS" : `FORGOT_PASSWORD_FAILURES=${failures}`);
process.exit(failures === 0 ? 0 : 1);
