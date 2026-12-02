/**
 * 一次性恢复码回归（老账号忘记密码 → 管理员发码 → 用户自己重置）。
 *
 * 背景：生产库里 2026-11-11 之前注册的老账号没有任何密保问题，公网「忘记密码」
 * 的密保通道 400、演示验证码通道 403，老用户全部卡死。本脚本覆盖新增的
 * 「恢复码」通道，以及公网页面不再展示必然 403 的「演示验证码」tab。
 *
 * 运行前先构建并启动服务（建议独立数据库，且监听 0.0.0.0 以便模拟公网页面）：
 *   node scripts/build.mjs
 *   HOST=0.0.0.0 PORT=8921 DB_PATH="$PWD/.data/recovery-code-test.db" \
 *     STATIC_DIR="$PWD/dist" node server/src/index.ts
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     PAOPAO_BASE=http://127.0.0.1:8921 node scripts/test-recovery-code.mjs
 *
 * PAOPAO_PUBLIC_BASE：用局域网地址模拟「公网访客打开页面」（127.0.0.1 会被前端
 * 认成本机，从而显示只对本机开放的演示验证码 tab）。不传时自动取本机局域网 IP；
 * 取不到就退回 PAOPAO_BASE，并跳过公网专属断言。
 */
import os from "node:os";
import path from "node:path";
import process from "node:process";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(
  process.cwd(),
  ".playwright-browsers",
);
const { chromium } = await import("playwright");

const base = process.env.PAOPAO_BASE ?? "http://127.0.0.1:8921";

function lanBase() {
  if (process.env.PAOPAO_PUBLIC_BASE) return process.env.PAOPAO_PUBLIC_BASE;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        const url = new URL(base);
        return `${url.protocol}//${address.address}:${url.port}`;
      }
    }
  }
  return base;
}
const publicBase = lanBase();
const publicIsSimulated = new URL(publicBase).hostname !== "127.0.0.1" &&
  new URL(publicBase).hostname !== "localhost";

let failures = 0;
function check(label, condition, detail = "") {
  if (!condition) failures += 1;
  console.log(
    `${condition ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`,
  );
}

async function api(pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

const stamp = String(Date.now()).slice(-8);
const phone = `136${stamp}`;
const secondPhone = `137${stamp}`;
const thirdPhone = `138${stamp}`;
const oldPassword = "recovery-old-1";
const newPassword = "recovery-new-2";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const publicPage = await context.newPage();
const pageErrors = [];
publicPage.on("pageerror", (error) => pageErrors.push(error.message));

try {
  /* ── 1. 准备一个「老账号」：有密码、没有密保 ───────────────────────── */
  const registered = await api("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ phone, name: "老账号找回", password: oldPassword }),
  });
  check("注册老账号", registered.status === 200, String(registered.status));
  const oldToken = registered.body?.token ?? "";
  const userId = registered.body?.user?.id ?? "";

  const questions = await api(
    `/api/auth/security/questions?phone=${encodeURIComponent(phone)}`,
  );
  check(
    "老账号没有密保问题",
    questions.status === 200 &&
      questions.body?.mode === null &&
      questions.body?.questions?.length === 0,
    JSON.stringify(questions.body),
  );

  const securityReset = await api("/api/auth/security/reset", {
    method: "POST",
    body: JSON.stringify({ phone, password: newPassword, answers: [] }),
  });
  check(
    "密保通道对老账号返回 400",
    securityReset.status === 400,
    String(securityReset.status),
  );

  const demoReset = await api("/api/auth/reset", {
    method: "POST",
    headers: { "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({ phone, code: "123456", password: newPassword }),
  });
  check(
    "公网演示验证码通道仍然 403",
    demoReset.status === 403,
    String(demoReset.status),
  );

  /* ── 2. 管理员生成恢复码 ───────────────────────────────────────────── */
  const adminLogin = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ phone: "13800000004", code: "123456" }),
  });
  check(
    "审核员本机验证码登录",
    adminLogin.status === 200 && Boolean(adminLogin.body?.token),
    String(adminLogin.status),
  );
  const adminToken = adminLogin.body?.token ?? "";
  const issued = await api(`/api/admin/users/${encodeURIComponent(userId)}/recovery-code`, {
    method: "POST",
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({}),
  });
  const code = issued.body?.code ?? "";
  check("管理员生成恢复码", issued.status === 200, String(issued.status));
  check(
    "恢复码格式 XXXXX-XXXXX",
    /^[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(code),
    code,
  );
  check(
    "恢复码 24 小时过期",
    Number(issued.body?.expiresAt) - Date.now() > 23 * 60 * 60 * 1000,
    new Date(Number(issued.body?.expiresAt)).toISOString(),
  );

  /* ── 3. 公网页面：没有必然 403 的演示验证码 tab ─────────────────────── */
  await publicPage.goto(publicBase, { waitUntil: "networkidle" });
  await publicPage.waitForSelector(".auth-card");
  await publicPage.getByRole("button", { name: "忘记密码？" }).click();
  await publicPage.waitForSelector(".auth-back");
  const tabs = await publicPage.getByRole("tab").allInnerTexts();
  if (publicIsSimulated) {
    check(
      "公网忘记密码页只有密保问题 / 恢复码",
      tabs.length === 2 &&
        tabs[0] === "密保问题" &&
        tabs[1] === "恢复码",
      JSON.stringify(tabs),
    );
    check(
      "公网页面不出现演示验证码入口",
      (await publicPage.locator(".auth-segments").innerText()).includes(
        "演示验证码",
      ) === false,
      JSON.stringify(tabs),
    );
  } else {
    console.log(
      "SKIP  公网专属断言（PAOPAO_PUBLIC_BASE 仍是回环地址，无法模拟公网页面）",
    );
  }

  await publicPage.locator('input[inputmode="tel"]').fill(phone);
  await publicPage.getByRole("button", { name: "获取我的密保问题" }).click();
  await publicPage.waitForSelector(".auth-lookup-hint");
  const missingHint = await publicPage.locator(".auth-lookup-hint").innerText();
  check("密保缺失提示引导恢复码", missingHint.includes("恢复码"), missingHint);
  const switchButton = publicPage.getByRole("button", { name: "改用恢复码" });
  check("密保缺失时提供「改用恢复码」", (await switchButton.count()) === 1);
  await switchButton.click();
  const recoveryTab = publicPage.getByRole("tab", { name: "恢复码" });
  check(
    "切到恢复码通道",
    (await recoveryTab.getAttribute("aria-selected")) === "true",
  );

  const recoveryInput = publicPage.locator('input[name="recovery-code"]');
  check("恢复码输入框存在", (await recoveryInput.count()) === 1);
  const newPasswords = publicPage.locator(
    ".auth-form input[autocomplete='new-password']",
  );
  await newPasswords.nth(0).fill(newPassword);
  await newPasswords.nth(1).fill(newPassword);
  await recoveryInput.fill("AAAAA-AAAAA");
  const wrongResponse = publicPage.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/recovery/reset") &&
      response.request().method() === "POST",
  );
  await publicPage.getByRole("button", { name: /重置并进入/ }).click();
  check("错误恢复码返回 401", (await wrongResponse).status() === 401);
  await publicPage.waitForSelector(".auth-form .form-error");
  check(
    "错误恢复码有统一提示",
    (await publicPage.locator(".auth-form .form-error").innerText()).includes(
      "恢复码",
    ),
  );

  await recoveryInput.fill(code);
  await publicPage.getByRole("button", { name: /重置并进入/ }).click();
  await publicPage.waitForSelector(".app-shell", { timeout: 20000 });
  check("恢复码重置成功并直接进入应用", true);
  await publicPage.screenshot({
    path: path.join(process.cwd(), "shots", "recovery-code-after-reset.png"),
  });

  /* ── 4. 旧密码 / 旧 token / 重放 ───────────────────────────────────── */
  const oldBootstrap = await api("/api/bootstrap", {
    headers: { Authorization: `Bearer ${oldToken}` },
  });
  check("旧 token 立即失效", oldBootstrap.status === 401, String(oldBootstrap.status));

  const oldLogin = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ phone, password: oldPassword }),
  });
  check("旧密码失效", oldLogin.status === 401, String(oldLogin.status));

  const newLogin = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ phone, password: newPassword }),
  });
  check("新密码可以登录", newLogin.status === 200, String(newLogin.status));

  const replay = await api("/api/auth/recovery/reset", {
    method: "POST",
    headers: { "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({ phone, code, password: "recovery-new-3" }),
  });
  check("同一个恢复码不能重放", replay.status === 401, String(replay.status));

  /* ── 5. 审核工作台 UI：生成恢复码并由用户侧核销 ───────────────────────── */
  await api("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      phone: secondPhone,
      name: "后台发码",
      password: "second-old-pass",
    }),
  });
  const adminPage = await context.newPage();
  adminPage.on("pageerror", (error) => pageErrors.push(error.message));
  await adminPage.goto(base, { waitUntil: "networkidle" });
  await adminPage.waitForSelector(".auth-card");
  await adminPage.getByRole("button", { name: "用验证码登录" }).click();
  await adminPage.locator('input[inputmode="tel"]').fill("13800000004");
  await adminPage.getByRole("button", { name: "获取验证码" }).click();
  await adminPage.locator(".auth-submit").click();
  await adminPage.waitForSelector(".app-shell", { timeout: 20000 });

  await adminPage.waitForSelector('[data-testid="admin-workbench"]', {
    state: "visible",
    timeout: 20000,
  });
  check(
    "审核员登录后直接进入审核工作台",
    await adminPage.locator('[data-testid="admin-workbench"]').isVisible(),
  );
  await adminPage.locator('[data-testid="admin-nav-users"]').click();
  await adminPage.waitForSelector('[data-testid="admin-users"]', {
    state: "visible",
    timeout: 15000,
  });
  await adminPage.locator('input[name="admin-user-search"]').fill(secondPhone);
  await adminPage
    .locator('[data-testid="admin-users"] button[type="submit"]')
    .click();
  await adminPage.waitForSelector(".admin-users-actions", { timeout: 10000 });
  const issueButton = adminPage
    .locator('.admin-users-actions button:has-text("生成恢复码")')
    .first();
  check("用户管理有「生成恢复码」按钮", (await issueButton.count()) === 1);
  await issueButton.click();
  await adminPage.waitForSelector('[data-testid="confirm-ok"]');
  await adminPage.locator('[data-testid="confirm-ok"]').click();
  await adminPage.waitForTimeout(800);
  const codeTexts = await adminPage.locator("code").allInnerTexts();
  const uiCode = codeTexts
    .map((value) => value.trim())
    .find((value) => /^[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(value));
  check("审核工作台显示恢复码", Boolean(uiCode), uiCode ?? JSON.stringify(codeTexts));
  await adminPage.screenshot({
    path: path.join(process.cwd(), "shots", "recovery-code-admin-issued.png"),
  });

  if (uiCode) {
    const used = await api("/api/auth/recovery/reset", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.9" },
      body: JSON.stringify({
        phone: secondPhone,
        code: uiCode,
        password: "second-new-pass",
      }),
    });
    check("后台生成的恢复码可用于重置", used.status === 200, String(used.status));
  }

  /* ── 6. 限流 ───────────────────────────────────────────────────────── */
  await api("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      phone: thirdPhone,
      name: "恢复码限流",
      password: "third-old-pass",
    }),
  });
  const statuses = [];
  for (let index = 0; index < 6; index += 1) {
    const response = await api("/api/auth/recovery/reset", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.11" },
      body: JSON.stringify({
        phone: thirdPhone,
        code: "AAAAA-AAAAA",
        password: "third-new-pass",
      }),
    });
    statuses.push(response.status);
  }
  check(
    "连续 6 次错误恢复码第 6 次 429",
    JSON.stringify(statuses) === JSON.stringify([401, 401, 401, 401, 401, 429]),
    JSON.stringify(statuses),
  );

  check("页面无 JS 异常", pageErrors.length === 0, pageErrors.join(" | "));
} finally {
  await context.close();
  await browser.close();
}

console.log(failures === 0 ? "\n全部通过" : `\n${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
