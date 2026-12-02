/**
 * 注册后第一屏「邀请另一半」全链路 UI 探针（ONBOARDING_INVITE_SPEC）。
 * 覆盖：新注册账号首屏 → 生成邀请码（24h）→ 第二个账号输入邀请码绑定 →
 * 成功页（奖励 / 限定主题 / 情侣证书入口）→ 双方 onboardingSeen / 金币 / 主题；
 * 跳过路径 → 消息页邀请卡 → 刷新不再弹 → 点邀请卡再次打开。
 *
 * 全程自建新账号，可重复运行。
 *   PLAYWRIGHT_BROWSERS_PATH=... BASE_URL=http://127.0.0.1:8824 \
 *     node dsh-scratchpad/team-t4/probe-onboarding.mjs
 */
import { chromium, api, apiLogin, BASE, seedSession, shot } from "../dsh-scratchpad/audit-kit.mjs";

const stamp = Date.now().toString().slice(-6);
let seq = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? "✔" : "✖"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

async function register(prefix) {
  seq += 1;
  const phone = `199${stamp}${String(seq).padStart(2, "0")}`;
  const response = await fetch(`${BASE}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: `${prefix}${seq}`, password: "test-pass-123" }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`注册失败 ${response.status}: ${JSON.stringify(data)}`);
  return { token: data.token, user: data.user, phone };
}

const browser = await chromium.launch({ headless: true });
const errors = [];
async function openAs(account, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 960 },
    isMobile: Boolean(options.isMobile),
    hasTouch: Boolean(options.hasTouch),
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
  });
  await seedSession(context, { token: account.token, user: account.user });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 500) errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(1200);
  return { context, page };
}

async function onboardingInfo(page) {
  return page.evaluate(() => {
    const root = document.querySelector(".onboarding");
    return {
      exists: Boolean(root),
      step: root?.getAttribute("data-step") ?? null,
      text: root?.innerText?.slice(0, 600) ?? "",
    };
  });
}

const A = await register("首屏甲");
const a = await openAs(A);
console.log("== 1. A 注册后第一屏 ==");
const aOnboarding = await onboardingInfo(a.page);
check("A 打开后出现全屏首屏", aOnboarding.exists && aOnboarding.step === "invite", JSON.stringify(aOnboarding).slice(0, 200));
check(
  "主标题「只属于你们两个人的空间」",
  aOnboarding.text.replace(/\s+/g, "").includes("只属于你们两个人的空间"),
);
check("副标题提到情侣模式", aOnboarding.text.includes("邀请你的另一半"));
check("奖励卡「绑定即奖励 · 双方各得 15 泡泡币」", aOnboarding.text.includes("双方各得") && aOnboarding.text.includes("15"));
check("小字「绑定成功那一刻到账 · 注册不发放」", aOnboarding.text.includes("注册不发放"));
await a.page.screenshot({ path: "shots/audit-t4-onboarding-invite.png" });

console.log("== 2. A 生成邀请码（等待页） ==");
await a.page.getByRole("button", { name: "邀请另一半", exact: true }).click();
await a.page.waitForTimeout(1200);
const waitStep = await onboardingInfo(a.page);
check("进入等待页 data-step=wait", waitStep.step === "wait", JSON.stringify({ step: waitStep.step }));
const codeText = (await a.page.locator(".onboarding-code-value").textContent())?.replace(/\s+/g, "") ?? "";
check("等待页显示 6 位邀请码", /^[A-Z0-9]{6}$/.test(codeText), codeText);
check("等待页文案「把邀请发给另一半」", waitStep.text.includes("把邀请发给另一半"));
check("等待页有「复制邀请语」和「复制邀请码」", waitStep.text.includes("复制邀请语") && waitStep.text.includes("复制邀请码"));
check("24 小时内有效提示", waitStep.text.includes("24 小时"));
await a.page.screenshot({ path: "shots/audit-t4-onboarding-wait.png" });
const inviteApi = await api(A.token, "GET", "/api/bootstrap");
check("生成后 A 还没绑定关系", (inviteApi.relationships ?? []).length === 0);

console.log("== 3. B 注册 → 首屏输入邀请码 → 绑定成功 ==");
const B = await register("首屏乙");
const b = await openAs(B);
const bOnboarding = await onboardingInfo(b.page);
check("B 也出现首屏 invite", bOnboarding.exists && bOnboarding.step === "invite");
await b.page.getByRole("button", { name: "我已有邀请码" }).click();
await b.page.waitForTimeout(700);
const enterStep = await onboardingInfo(b.page);
check("B 进入输入邀请码页 data-step=enter", enterStep.step === "enter", JSON.stringify({ step: enterStep.step }));
await b.page.locator(".onboarding-code-input").fill(codeText);
await b.page.waitForTimeout(400);
await b.page.screenshot({ path: "shots/audit-t4-onboarding-enter.png" });
const submit = b.page.locator(".onboarding-actions button, .onboarding-btn-primary").filter({ hasText: /绑定/ });
check("B 有绑定按钮", (await submit.count()) > 0);
await submit.first().click();
await b.page.waitForTimeout(2000);
const success = await onboardingInfo(b.page);
check("B 绑定后进入成功页 data-step=success", success.step === "success", JSON.stringify({ step: success.step, text: success.text.slice(0, 120) }));
check("成功页文案「你们绑定了」", success.text.includes("绑定了"));
check("成功页显示 15 泡泡币奖励", success.text.includes("15"));
check("成功页显示限定主题「心泡」", success.text.includes("心泡"));
check("成功页有情侣证书入口", (await b.page.locator('[data-testid="onboarding-certificate-card"]').count()) === 1);
await b.page.screenshot({ path: "shots/audit-t4-onboarding-success.png" });

const bBootBeforeFinish = await api(B.token, "GET", "/api/bootstrap");
check("成功页停留期间 onboardingSeen 仍为 false（点进入后才持久化）",
  bBootBeforeFinish.me.onboardingSeen === false);
check("B 已是情侣关系", (bBootBeforeFinish.relationships ?? []).some((item) => item.active && item.mode === "couple"));
check("B 主题=限定 bonded", (bBootBeforeFinish.relationships ?? []).find((item) => item.mode === "couple")?.theme === "bonded",
  JSON.stringify((bBootBeforeFinish.relationships ?? []).find((item) => item.mode === "couple")?.theme));
const bCoins = await api(B.token, "GET", "/api/coins/transactions?limit=10").catch(() => null);
const bCoinTx = (bCoins?.items ?? []).find((item) => item.reason === "couple_bind" || item.label === "绑定另一半");
check("B 有一笔 couple_bind +15 流水", bCoinTx && bCoinTx.amount === 15, JSON.stringify(bCoinTx));

const aBoot = await api(A.token, "GET", "/api/bootstrap");
check("A 也已是情侣关系", (aBoot.relationships ?? []).some((item) => item.active && item.mode === "couple"));
check("A 主题也是限定 bonded（客户端 best-effort 已应用）",
  (aBoot.relationships ?? []).find((item) => item.mode === "couple")?.theme === "bonded",
  JSON.stringify((aBoot.relationships ?? []).find((item) => item.mode === "couple")?.theme));
const aCoins = await api(A.token, "GET", "/api/coins/transactions?limit=10").catch(() => null);
const aCoinTx = (aCoins?.items ?? []).find((item) => item.reason === "couple_bind" || item.label === "绑定另一半");
check("A 也有 couple_bind +15 流水", aCoinTx && aCoinTx.amount === 15, JSON.stringify(aCoinTx));

console.log("== 4. B 点「进入你们的空间」→ 主界面 + 刷新不再弹 ==");
await b.page.getByRole("button", { name: /进入你们的空间/ }).click();
await b.page.waitForTimeout(1500);
const bBootAfter = await api(B.token, "GET", "/api/bootstrap");
check("B 点「进入你们的空间」后 onboardingSeen=true", bBootAfter.me.onboardingSeen === true);
check("B 首屏关闭后进入主界面", (await onboardingInfo(b.page)).exists === false);
const bChat = await b.page.evaluate(() => document.querySelector(".chat-name")?.textContent ?? null);
check("B 自动打开和另一半的会话", Boolean(bChat && bChat.includes("首屏甲")), String(bChat));
await b.page.reload({ waitUntil: "domcontentloaded" });
await b.page.waitForSelector(".app-shell", { timeout: 20000 });
await b.page.waitForTimeout(1500);
check("B 刷新后不再弹首屏", (await onboardingInfo(b.page)).exists === false);
check("B 刷新后消息页没有邀请卡（已绑定情侣）", (await b.page.locator(".invite-partner-card").count()) === 0);

console.log("== 5. A 关闭等待页 → 不再弹，有情侣关系 ==");
// A 停在等待页：右上「关闭」（wait 步骤的 topbar 按钮文字）
const closeBtn = a.page.locator('.onboarding .onboarding-top-link, .onboarding button').filter({ hasText: "关闭" });
check("A 等待页有「关闭」", (await closeBtn.count()) > 0);
await closeBtn.first().click();
await a.page.waitForTimeout(1500);
check("A 关闭后首屏消失", (await onboardingInfo(a.page)).exists === false);
const aBoot2 = await api(A.token, "GET", "/api/bootstrap");
check("A 关闭后 onboardingSeen=true", aBoot2.me.onboardingSeen === true);
await a.page.reload({ waitUntil: "domcontentloaded" });
await a.page.waitForSelector(".app-shell", { timeout: 20000 });
await a.page.waitForTimeout(1200);
check("A 刷新后不再弹首屏", (await onboardingInfo(a.page)).exists === false);

console.log("== 6. 跳过路径：C → 先进入正常模式 → 邀请卡 → 点卡片再次打开 ==");
const C = await register("首屏丙");
const c = await openAs(C);
check("C 出现首屏", (await onboardingInfo(c.page)).exists);
await c.page.getByRole("button", { name: "先进入正常模式" }).click();
await c.page.waitForTimeout(1500);
check("C 跳过后进入主界面", (await onboardingInfo(c.page)).exists === false);
check("C 消息页出现「邀请另一半」卡片", (await c.page.locator(".invite-partner-card").count()) === 1);
const cBoot = await api(C.token, "GET", "/api/bootstrap");
check("C 跳过后 onboardingSeen=true", cBoot.me.onboardingSeen === true);
check("C 跳过后没有任何关系、没发奖", (cBoot.relationships ?? []).length === 0);
await c.page.reload({ waitUntil: "domcontentloaded" });
await c.page.waitForSelector(".app-shell", { timeout: 20000 });
await c.page.waitForTimeout(1200);
check("C 刷新后不再弹首屏", (await onboardingInfo(c.page)).exists === false);
check("C 刷新后邀请卡还在", (await c.page.locator(".invite-partner-card").count()) === 1);
// 2026-11-13 用户反馈「这里改的不要太占空间」：卡片必须保持紧凑——
// 高度不超过 56px（比一行会话 64px 矮）、副标题固定单行不折行撑高、标题不被省略。
const cardMetrics = await c.page.evaluate(() => {
  const card = document.querySelector(".invite-partner-card");
  const sub = card?.querySelector(".invite-partner-copy small");
  const title = card?.querySelector(".invite-partner-copy b");
  if (!card || !sub || !title) return null;
  const line = parseFloat(getComputedStyle(sub).lineHeight);
  return {
    height: Math.round(card.getBoundingClientRect().height * 10) / 10,
    subLines: Math.round(sub.getBoundingClientRect().height / line),
    subClipped: sub.scrollWidth > sub.clientWidth + 1,
    titleClipped: title.scrollWidth > title.clientWidth + 1,
  };
});
check(
  "邀请卡紧凑：高度 ≤ 56px",
  cardMetrics && cardMetrics.height > 0 && cardMetrics.height <= 56,
  JSON.stringify(cardMetrics),
);
check(
  "邀请卡副标题固定单行（不折行撑高）",
  cardMetrics && cardMetrics.subLines === 1,
  JSON.stringify(cardMetrics),
);
check("邀请卡标题完整（304px 侧栏内不被省略）", cardMetrics && cardMetrics.titleClipped === false, JSON.stringify(cardMetrics));
await c.page.locator(".invite-partner-card").click();
await c.page.waitForTimeout(1200);
const cReopen = await onboardingInfo(c.page);
check("C 点邀请卡能再次打开首屏", cReopen.exists && cReopen.step === "invite");
check("再次打开时可以关闭（有「关闭」按钮）", cReopen.text.includes("关闭") || (await c.page.locator('.onboarding .onboarding-top-link').filter({ hasText: "关闭" }).count()) > 0);
await c.page.screenshot({ path: "shots/audit-t4-onboarding-reopen.png" });

check("全程 0 pageerror / console.error / 5xx", errors.length === 0, JSON.stringify(errors).slice(0, 400));

const failed = results.filter((item) => !item.ok);
console.log(`\n[onboarding 邀请首屏] ${results.length - failed.length}/${results.length} 通过`);
if (failed.length) for (const item of failed) console.log(` - ${item.name}${item.detail ? `: ${item.detail}` : ""}`);

for (const handle of [a, b, c]) await handle.context.close();
await browser.close();
process.exit(failed.length ? 1 : 0);
