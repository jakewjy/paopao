/**
 * 设置页修改密码回归：输错一次「当前密码」后，必须还能用正确的当前密码继续改。
 *
 * 之前的 bug：前端 request() 把所有 401 都当成「登录失效」并清掉 token，
 * 而 /api/auth/password 的 401 含义是「当前密码不正确」。结果输错一次后
 * 重试会变成「登录已失效，请重新登录」，密码永远改不成。
 *
 * 运行前先启动服务：pnpm dev
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-password-settings.mjs
 */
import path from "node:path";
import process from "node:process";

// 仓库自带的 Chromium 放在 .playwright-browsers；没设过环境变量时用它。
process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(process.cwd(), ".playwright-browsers");
const { chromium } = await import("playwright");

const base = process.env.PAOPAO_BASE ?? "http://127.0.0.1:8787";
const phone = `137${String(Date.now()).slice(-8)}`;
const oldPassword = "old-pass-123";
const newPassword = "new-pass-456";

let failures = 0;
function check(label, condition, detail = "") {
  if (!condition) failures += 1;
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));
let sessionToken = null;

try {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "注册新账号" }).click();
  await page.locator('input[autocomplete="nickname"]').fill("改密回归");
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[autocomplete="new-password"]').nth(0).fill(oldPassword);
  await page.locator('input[autocomplete="new-password"]').nth(1).fill(oldPassword);
  await page.getByRole("button", { name: /注册并进入/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  check("注册并进入", true);

  // 2026-11-12 起新注册用户会先看到「邀请另一半」onboarding 全屏首屏（ONBOARDING_INVITE_SPEC.md）；
  // 不跳过它会盖住整个主界面，后续点 .me-button 会被拦截。这里按产品给的次按钮进入正常模式。
  const onboarding = page.locator('.onboarding[data-step="invite"]');
  if (await onboarding.count()) {
    await page.getByRole("button", { name: /先进入正常模式/ }).click();
    await page.waitForTimeout(800);
    check("新用户 onboarding 首屏可跳过进入正常模式", (await page.locator(".onboarding").count()) === 0);
  }

  const tokenBefore = await page.evaluate(() => localStorage.getItem("paopao_token"));
  sessionToken = tokenBefore;
  check("本地已有登录 token", Boolean(tokenBefore));

  await page.locator(".me-button").click();
  await page.waitForSelector(".modal-overlay");
  await page.waitForTimeout(600);
  await page.locator(".modal-card").getByRole("button", { name: "修改" }).click();
  await page.waitForSelector(".settings-password-form");

  const inputs = page.locator(".settings-password-form input");
  check("改密表单有三个输入框", (await inputs.count()) === 3, `${await inputs.count()}`);

  // 1. 先输错当前密码
  await inputs.nth(0).fill("definitely-wrong");
  await inputs.nth(1).fill(newPassword);
  await inputs.nth(2).fill(newPassword);
  const badResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/password") &&
      response.request().method() === "POST",
  );
  await page.locator(".modal-card").getByRole("button", { name: "更新密码" }).click();
  check("错误当前密码返回 401", (await badResponse).status() === 401);
  await page.waitForSelector(".settings-password-form .form-error");
  check(
    "错误当前密码有提示",
    (await page.locator(".settings-password-form .form-error").innerText()).includes(
      "当前密码不正确",
    ),
  );

  // 关键断言：401 不应该清掉登录态，否则用户被静默踢下线。
  const tokenAfterBad = await page.evaluate(() => localStorage.getItem("paopao_token"));
  check("输错当前密码后登录 token 仍在", tokenAfterBad === tokenBefore);

  // 2. 用正确的当前密码重试，应该直接成功
  await inputs.nth(0).fill(oldPassword);
  const goodResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/password") &&
      response.request().method() === "POST",
  );
  await page.locator(".modal-card").getByRole("button", { name: "更新密码" }).click();
  check("重试修改密码成功", (await goodResponse).status() === 200);
  // 改密成功后服务端会换一代会话（旧 token 立即失效），App 会用新 token 重新 bootstrap，
  // 设置弹窗会短暂卸载重挂，所以成功反馈以 App 级 toast 为准（内联 hint 是加分项）。
  let passwordFeedback = "";
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await page.waitForTimeout(150);
    passwordFeedback = [
      ...(await page.locator(".toast").allInnerTexts()),
      ...(await page.locator(".settings-password-hint").allInnerTexts()),
    ].join(" | ");
    if (/密码已更新|登录密码已更新/.test(passwordFeedback)) break;
  }
  check("成功提示新密码生效", /密码已更新|登录密码已更新/.test(passwordFeedback), passwordFeedback);
  // 旧 token 已被服务端作废；后续清理 / 退出都用新 token。
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(500);
  sessionToken = await page.evaluate(() => localStorage.getItem("paopao_token"));
  check("改密后本地 token 已换成新 token", sessionToken && sessionToken !== tokenBefore);

  // 3. 用新密码重新登录，验证真的落库了
  await page.locator(".modal-card").getByRole("button", { name: "退出登录" }).click();
  await page.waitForSelector(".auth-card");
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[autocomplete="current-password"]').fill(newPassword);
  await page.locator(".auth-submit").click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  check("新密码可以登录", true);

  // 4. 旧密码必须失效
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

console.log(failures === 0 ? "ALL_PASSWORD_CHECKS_PASS" : `PASSWORD_FAILURES=${failures}`);
process.exit(failures === 0 ? 0 : 1);
