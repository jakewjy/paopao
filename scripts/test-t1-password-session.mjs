/**
 * T1 回归：改密 / 重置密码后旧会话必须立即失效（SECURITY.md「账号与会话」第 4 条），
 * 且当前设备通过服务端下发的新 token 保持登录。
 *
 * 覆盖（对应 Lead 的 ①–⑥）：
 *  ① /api/auth/password 改密成功后，改密前的 tokenA 打 /api/me = 401；
 *  ② 改密响应里的新 token 打 /api/me = 200（当前设备不掉线）；
 *  ③ 无密码账号「设置密码」同样让旧 token 401；
 *  ④ /api/auth/reset（本机演示验证码找回）后旧 token 401、返回的新 token 200；
 *  ⑤ 对照组：/api/auth/security/reset（密保找回）旧 token 401（行为保持）；
 *  ⑥ 前端：设置里改密成功后不出现「登录已失效」、不跳登录页、刷新后仍登录，
 *     localStorage 里的 token 已换成服务端下发的新 token；旧 token 服务端 401。
 *
 * 依赖隔离服务端（默认 8821 / .data/team-t1.db）：
 *   PORT=8821 DB_PATH="$PWD/.data/team-t1.db" STATIC_DIR="$PWD/dsh-scratchpad/team-t1-dist" node server/src/index.ts
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" DB_PATH="$PWD/.data/team-t1.db" \
 *     BASE_URL=http://127.0.0.1:8821 node scripts/test-t1-password-session.mjs
 *
 * ③「设置密码」需要无密码账号：注册接口必然带密码，所以脚本直接用 node:sqlite 把测试账号的
 * password_hash 清空（只动本文件创建的一次性测试手机号，不碰演示账号 / 用户数据）。
 */
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(process.cwd(), ".playwright-browsers");
const { chromium } = await import("playwright");

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8821";
const DB_PATH = process.env.DB_PATH ?? path.join(process.cwd(), ".data/team-t1.db");

let pass = 0;
let fail = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function api(method, pathname, { token, body, headers = {} } = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { status: response.status, data };
}

function randomPhone() {
  // 13 号段 + 9 位随机数 = 11 位手机号，避免与演示账号 / 既有测试数据冲突。
  return `13${Math.floor(100_000_000 + Math.random() * 899_999_999)}`;
}

const password = "t1-old-pass-123";
const nextPassword = "t1-new-pass-456";
const finalPassword = "t1-final-pass-789";

/** 无密码账号：注册后直接把 password_hash 清空（只针对本脚本刚创建的一次性手机号）。 */
function clearPasswordHash(phone) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    db.prepare("UPDATE users SET password_hash = NULL WHERE phone = ?").run(phone);
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------- API 断言
// ① + ② + ③：无密码账号 → 设置密码 → 再改密
{
  const phone = randomPhone();
  const registered = await api("POST", "/api/auth/register", {
    body: { phone, name: "T1改密", password },
  });
  check("准备：注册测试账号", registered.status === 200, `status=${registered.status}`);
  clearPasswordHash(phone);

  const codeLogin = await api("POST", "/api/auth/login", { body: { phone, code: "123456" } });
  const passwordlessToken = codeLogin.data.token;
  check(
    "③-准备：清空密码后可用演示验证码登录（旧账号语义）",
    codeLogin.status === 200 && Boolean(passwordlessToken),
    `status=${codeLogin.status}`,
  );

  // ③ 设置密码（hasPassword=false 时 currentPassword 传空）
  const setPassword = await api("POST", "/api/auth/password", {
    token: passwordlessToken,
    body: { currentPassword: "", newPassword: nextPassword },
  });
  check("③ 设置密码成功并返回新 token", setPassword.status === 200 && Boolean(setPassword.data.token), `status=${setPassword.status}`);
  const tokenAfterSet = setPassword.data.token;
  const oldAfterSet = await api("GET", "/api/me", { token: passwordlessToken });
  check("③ 设置密码后旧 token 立即失效（401）", oldAfterSet.status === 401, `status=${oldAfterSet.status}`);
  const newAfterSet = await api("GET", "/api/me", { token: tokenAfterSet });
  check("③ 设置密码返回的新 token 可用（200）", newAfterSet.status === 200, `status=${newAfterSet.status}`);
  const codeAfterSet = await api("POST", "/api/auth/login", { body: { phone, code: "123456" } });
  check("③ 设置密码后验证码登录关闭（403）", codeAfterSet.status === 403, `status=${codeAfterSet.status}`);

  // ① + ② 修改密码
  const change = await api("POST", "/api/auth/password", {
    token: tokenAfterSet,
    body: { currentPassword: nextPassword, newPassword: finalPassword },
  });
  check("① 改密成功并返回新 token", change.status === 200 && Boolean(change.data.token), `status=${change.status}`);
  const tokenAfterChange = change.data.token;
  const oldAfterChange = await api("GET", "/api/me", { token: tokenAfterSet });
  check("① 改密前 tokenA 立即失效（/api/me = 401）", oldAfterChange.status === 401, `status=${oldAfterChange.status}`);
  const newAfterChange = await api("GET", "/api/me", { token: tokenAfterChange });
  check("② 改密返回的新 token 可用（/api/me = 200）", newAfterChange.status === 200, `status=${newAfterChange.status}`);
  const oldLogin = await api("POST", "/api/auth/login", { body: { phone, password: nextPassword } });
  const newLogin = await api("POST", "/api/auth/login", { body: { phone, password: finalPassword } });
  check("① 旧密码不能登录（401）", oldLogin.status === 401, `status=${oldLogin.status}`);
  check("① 新密码可以登录（200）", newLogin.status === 200, `status=${newLogin.status}`);
}

// ④ /api/auth/reset（本机演示验证码找回）后旧 token 失效
{
  const phone = randomPhone();
  const registered = await api("POST", "/api/auth/register", {
    body: { phone, name: "T1找回", password },
  });
  const tokenB = registered.data.token;
  check("④-准备：注册并登录", registered.status === 200 && Boolean(tokenB));

  const reset = await api("POST", "/api/auth/reset", {
    body: { phone, code: "123456", password: nextPassword },
  });
  check("④ 演示验证码重置成功并返回新 token", reset.status === 200 && Boolean(reset.data.token), `status=${reset.status}`);
  const stale = await api("GET", "/api/me", { token: tokenB });
  check("④ 重置后旧 token 立即失效（/api/me = 401）", stale.status === 401, `status=${stale.status}`);
  const fresh = await api("GET", "/api/me", { token: reset.data.token });
  check("④ 重置返回的新 token 可用（200）", fresh.status === 200, `status=${fresh.status}`);
  const oldLogin = await api("POST", "/api/auth/login", { body: { phone, password } });
  check("④ 重置后旧密码不能登录（401）", oldLogin.status === 401, `status=${oldLogin.status}`);
}

// ⑤ 对照组：密保重置保持「旧 token 401」
{
  const phone = randomPhone();
  const registered = await api("POST", "/api/auth/register", {
    body: { phone, name: "T1密保", password },
  });
  const tokenC = registered.data.token;
  const answers = ["杭州", "育才小学", "小白"];
  const saved = await api("PUT", "/api/security-questions", {
    token: tokenC,
    body: {
      mode: "preset",
      items: [
        { presetId: "birth_city", answer: answers[0] },
        { presetId: "first_school", answer: answers[1] },
        { presetId: "first_pet", answer: answers[2] },
      ],
    },
  });
  check("⑤-准备：保存 3 道预设密保", saved.status === 200, `status=${saved.status}`);
  const lookup = await api("GET", `/api/auth/security/questions?phone=${phone}`);
  const resetAnswers = (lookup.data.questions ?? []).map((question, index) => ({
    id: question.id,
    answer: answers[index],
  }));
  const reset = await api("POST", "/api/auth/security/reset", {
    body: { phone, answers: resetAnswers, password: nextPassword },
  });
  check("⑤ 密保重置成功", reset.status === 200 && Boolean(reset.data.token), `status=${reset.status}`);
  const stale = await api("GET", "/api/me", { token: tokenC });
  check("⑤ 对照组：密保重置后旧 token 401（保持原行为）", stale.status === 401, `status=${stale.status}`);
}

// ---------------------------------------------------------------- 前端 ⑥
{
  const phone = randomPhone();
  const registered = await api("POST", "/api/auth/register", {
    body: { phone, name: "T1前端改密", password },
  });
  const login = await api("POST", "/api/auth/login", { body: { phone, password } });
  const { token, user } = login.data;
  // 跳过 onboarding 首屏（本测试只关注改密链路）。
  await api("POST", "/api/me/onboarding-seen", { token });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await context.addInitScript(
    ({ token: rawToken, user: rawUser }) => {
      // 只在没有登录态时注入种子（刷新页面时不能把已经换新的 token 覆盖回旧的）。
      if (localStorage.getItem("paopao_token")) return;
      localStorage.setItem("paopao_token", rawToken);
      localStorage.setItem(
        "paopao_accounts",
        JSON.stringify({
          version: 1,
          accounts: [
            {
              id: rawUser.id,
              phone: rawUser.phone,
              name: rawUser.name,
              avatarColor: rawUser.avatarColor ?? "#4b5563",
              token: rawToken,
              savedAt: Date.now(),
              lastUsedAt: Date.now(),
            },
          ],
        }),
      );
    },
    { token, user },
  );
  const page = await context.newPage();
  // 第二台「设备」：改密前用同一个旧 token 打开，用来验证旧设备被踢下线。
  const staleContext = await browser.newContext({ viewport: { width: 1024, height: 800 } });
  await staleContext.addInitScript(
    ({ token: rawToken, user: rawUser }) => {
      if (localStorage.getItem("paopao_token")) return;
      localStorage.setItem("paopao_token", rawToken);
      localStorage.setItem(
        "paopao_accounts",
        JSON.stringify({
          version: 1,
          accounts: [
            { id: rawUser.id, phone: rawUser.phone, name: rawUser.name, avatarColor: rawUser.avatarColor ?? "#4b5563", token: rawToken, savedAt: Date.now(), lastUsedAt: Date.now() },
          ],
        }),
      );
    },
    { token, user },
  );
  const stalePage = await staleContext.newPage();
  await stalePage.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await stalePage.waitForSelector(".app-shell", { timeout: 20000 });
  await stalePage.waitForTimeout(800);
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  try {
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".app-shell", { timeout: 20000 });
    await page.waitForTimeout(1200);

    await page.locator(".me-button").click();
    await page.waitForSelector(".modal-card", { timeout: 5000 });
    await page.waitForTimeout(400);
    // 「登录密码」行点「修改」
    const passwordRow = page.locator(".settings-group", { hasText: "登录密码" }).first();
    await passwordRow.getByRole("button", { name: /修改|设置/ }).first().click();
    await page.waitForSelector(".settings-password-form", { timeout: 5000 });
    const inputs = page.locator(".settings-password-form input");
    check("⑥ 改密表单出现（当前密码 + 新密码 + 确认）", (await inputs.count()) === 3, `${await inputs.count()} inputs`);
    await inputs.nth(0).fill(password);
    await inputs.nth(1).fill(nextPassword);
    await inputs.nth(2).fill(nextPassword);
    const responsePromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/auth/password") && response.request().method() === "POST",
    );
    await page.locator(".settings-password-form").getByRole("button", { name: /更新密码/ }).click();
    const response = await responsePromise;
    const payload = await response.json().catch(() => ({}));
    check("⑥ 改密接口 200 且返回新 token", response.status() === 200 && Boolean(payload.token), `status=${response.status()}`);
    const newToken = payload.token;

    // 修改密码成功后服务端换了一代会话，App 会用新 token 重新 bootstrap；
    // 期间可能短暂出现 booting 遮罩（设置弹窗随之卸载重挂），所以成功反馈以 App 级 toast 为准，
    // 内联 hint 是加分项而不是必现项。
    let feedback = "";
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await page.waitForTimeout(150);
      const toast = await page.locator(".toast").allInnerTexts();
      const hint = await page.locator(".settings-password-hint").allInnerTexts();
      feedback = [...toast, ...hint].join(" | ");
      if (/密码已更新|登录密码已更新/.test(feedback)) break;
    }
    check("⑥ 显示「登录密码已更新」成功反馈", /密码已更新|登录密码已更新/.test(feedback), feedback);

    // 这里最容易复现旧 bug：改密后紧接着的请求若还用旧 token 会被 401 踢回登录页。
    await page.waitForSelector(".app-shell", { timeout: 15000 });
    await page.waitForTimeout(2000);
    const shellCount = await page.locator(".app-shell").count();
    const authCount = await page.locator(".auth-card").count();
    const modalCount = await page.locator(".modal-card").count();
    const errorText = await page.locator(".form-error").allInnerTexts();
    check("⑥ 改密后仍在应用内（没有跳登录页）", shellCount === 1 && authCount === 0, `shell=${shellCount} auth=${authCount}`);
    check("⑥ 改密后设置弹窗仍在（不会被关掉）", modalCount === 1, `modal=${modalCount}`);
    check(
      "⑥ 改密后没有出现「登录已失效」错误",
      !errorText.some((text) => /登录已失效|重新登录/.test(text)),
      JSON.stringify(errorText),
    );

    const storedToken = await page.evaluate(() => localStorage.getItem("paopao_token"));
    check("⑥ 本地 token 已换成服务端下发的新 token", storedToken === newToken, `stored=${String(storedToken).slice(0, 12)} new=${String(newToken).slice(0, 12)}`);
    const oldTokenCheck = await api("GET", "/api/me", { token });
    check("⑥ 改密前的旧 token 服务端 401", oldTokenCheck.status === 401, `status=${oldTokenCheck.status}`);

    // 刷新后仍登录（token 持久化正确）
    await page.reload({ waitUntil: "domcontentloaded" });
    try {
      await page.waitForSelector(".app-shell", { timeout: 20000 });
    } catch (reloadError) {
      const state = await page.evaluate(() => ({
        shell: document.querySelectorAll(".app-shell").length,
        auth: document.querySelectorAll(".auth-card").length,
        boot: document.querySelectorAll(".boot-screen").length,
        text: (document.body.innerText ?? "").replace(/\s+/g, " ").slice(0, 220),
        token: (localStorage.getItem("paopao_token") ?? "").slice(0, 16),
      }));
      throw new Error(`reload 后没有进入 app-shell：${JSON.stringify(state)} / ${reloadError.message}`);
    }
    await page.waitForTimeout(1200);
    const authAfterReload = await page.locator(".auth-card").count();
    const meId = await page.evaluate(async () => {
      const raw = localStorage.getItem("paopao_token");
      const response = await fetch("/api/me", { headers: { Authorization: `Bearer ${raw}` } });
      if (!response.ok) return { status: response.status };
      const data = await response.json();
      return { status: response.status, id: data.user?.id };
    });
    check("⑥ 刷新后仍登录且 /api/me 200", authAfterReload === 0 && meId.status === 200, `auth=${authAfterReload} status=${meId.status}`);
    check("⑥ 刷新后仍是同一账号", meId.id === user.id, `${meId.id} vs ${user.id}`);
    // 旧设备（改密前的 token）刷新后必须被踢回登录页，且本地 token 被清掉。
    await stalePage.reload({ waitUntil: "domcontentloaded" });
    try {
      await stalePage.waitForSelector(".auth-card", { timeout: 15000 });
      const staleToken = await stalePage.evaluate(() => localStorage.getItem("paopao_token"));
      check("⑥ 旧设备（旧 token 标签页）刷新后被踢回登录页", true);
      check("⑥ 旧设备本地 token 已被清掉", staleToken === null, String(staleToken));
    } catch (staleError) {
      check("⑥ 旧设备（旧 token 标签页）刷新后被踢回登录页", false, staleError.message);
    }
    check("⑥ 全程无 pageerror / console.error", errors.length === 0, errors.join(" | "));
  } catch (error) {
    check("⑥ 前端改密流程执行完成", false, error.message);
  } finally {
    await browser.close();
  }
}

console.log(`\n[test-t1-password-session] ${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  console.log("失败项：");
  for (const item of failures) console.log(` - ${item}`);
  process.exitCode = 1;
}
