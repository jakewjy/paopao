/**
 * 朋友圈点赞可见性端到端测试。
 *
 * 产品规则（服务端实现，前端只负责渲染过滤后的 likedBy）：
 * - 普通查看者只能看到「自己 + 与自己互为好友（有单聊会话且未拉黑）」的人的点赞；
 * - 动态作者看自己的动态、管理员看任何动态都是全量点赞；
 * - 好友动态 / 全站广场 / 个人朋友圈 / 单条详情规则一致；
 * - 自己的点赞永远在列表里（显示为「我」）；
 * - 点赞 / 取消赞的实时事件也按接收者过滤（不能把隐藏的赞实时推给不该看的人）。
 *
 * 演示种子数据（全新数据库）：林一 13800000001 与苏晚、陈默是好友（单聊）；
 * 苏晚与陈默互相不是好友，所以彼此的赞不可见。
 *
 * 独立环境（不重建 dist，避免影响并行会话）：
 *   cp -R dist dsh-scratchpad/moment-like-dist
 *   rm -f .data/moment-like-e2e.db*
 *   PORT=18933 DB_PATH="$PWD/.data/moment-like-e2e.db" \
 *     STATIC_DIR="$PWD/dsh-scratchpad/moment-like-dist" node server/src/index.ts
 *   （18933 被占用时改用 18934，并用 BASE_URL=http://127.0.0.1:18934 覆盖默认值）
 *
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:18933 node scripts/test-moment-like-visibility.mjs
 *
 * 产出：shots/moment-like-01-author-sees-all.png ~ -05-mobile.png（外加手机端点赞名单特写）。
 * 任一 check 失败或出现 pageerror / console error 时以非零退出码结束。
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

// 默认独立端口 18933；被占用时改用 18934 并设置 BASE_URL 覆盖。
const base = process.env.BASE_URL ?? "http://127.0.0.1:18933";
const stamp = Date.now().toString().slice(-6);
const postText = `点赞可见性验证 ${stamp}`;
const publicText = `广场点赞可见性 ${stamp}`;
const strangerName = "广场陌生人";
const strangerPassword = "paopao-moment-like-test";

await mkdir("shots", { recursive: true });

// ---------- 测试脚手架 ----------

const browser = await chromium.launch({ headless: true });
const checks = [];
const failures = [];
const consoleErrors = [];
const shots = [];

/** 记录一条断言；失败计入 failures，最后非零退出。 */
const check = (condition, message) => {
  checks.push({ message, ok: Boolean(condition) });
  if (!condition) failures.push(message);
};

/** 收集 pageerror / console error（任何一条都算失败）。 */
const trackErrors = (page, label) => {
  page.on("pageerror", (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${label} console: ${message.text()}`);
  });
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function snap(target, path) {
  await target.screenshot({ path });
  shots.push(path);
}

/**
 * 截图前隐藏和「点赞可见性」无关的常驻浮层（桌面宠物、版本更新提示），
 * 让点赞名单在证据截图里不被遮挡；不影响任何断言。
 */
async function hideUnrelatedOverlays(page) {
  await page.addStyleTag({
    content: ".ai-pet,.update-pill,.toast{display:none!important}",
  });
  await page.waitForTimeout(150);
}

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  // 登录页演示账号卡片：点一下直接进入。若该版没有一键进入，再点提交按钮兜底。
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForTimeout(600);
  if ((await page.locator(".app-shell").count()) === 0) {
    await page
      .getByRole("button", { name: /进入泡泡|登录/ })
      .first()
      .click()
      .catch(() => undefined);
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  // 留一点时间让 WebSocket 连上，实时断言依赖它。
  await page.waitForTimeout(1500);
}

/** 用 /api/auth/register 注册随机新账号并写入 token，再刷新进入应用（参考 test-moments.mjs）。 */
async function loginFreshAccount(page, name) {
  const phone = `139${String(Date.now()).slice(-8)}`;
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const ok = await page.evaluate(
    async ({ phone, password, name }) => {
      if (!localStorage.getItem("paopao_token")) {
        const response = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone, password, name }),
        });
        if (!response.ok) return false;
        const data = await response.json();
        localStorage.setItem("paopao_token", data.token);
      }
      return true;
    },
    { phone, password: strangerPassword, name },
  );
  check(ok, "新注册账号应该能通过 /api/auth/register 拿到 token");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(1500);
  return phone;
}

async function openMoments(page) {
  // 手机单栏的入口在底部「发现」页；桌面双栏直接点侧栏发现链接。
  const discoverTab = page.locator('.sidebar-tab[data-tab="discover"]');
  if ((await discoverTab.count()) > 0 && (await discoverTab.isVisible())) {
    await discoverTab.click();
    await page.waitForTimeout(300);
  }
  await page.locator(".discover-link").first().click();
  await page.waitForSelector(".moments-view", { timeout: 10000 });
  await page.waitForTimeout(1200);
}

/** 用动态文本定位卡片（动态内容唯一，避免点到种子动态）。 */
function cardOf(page, text) {
  return page.locator(".moment-card").filter({ hasText: text }).first();
}

async function waitForCard(page, text, timeout = 15000) {
  const card = cardOf(page, text);
  await card.waitFor({ state: "visible", timeout });
  return card;
}

/** 读某条动态的点赞名单文案；没有 .moment-likes 时返回空串。 */
async function likesText(page, text) {
  return page.evaluate((needle) => {
    const card = [...document.querySelectorAll(".moment-card")].find((item) =>
      item.textContent?.includes(needle),
    );
    if (!card) return null;
    return card.querySelector(".moment-likes")?.textContent ?? "";
  }, text);
}

async function waitForLikes(page, text, mode, timeout = 10000) {
  // 超时不算脚本中断，交给调用方继续收集后面所有断言。
  try {
    await page.waitForFunction(
      ({ text, mode }) => {
        const card = [...document.querySelectorAll(".moment-card")].find(
          (item) => item.textContent?.includes(text),
        );
        if (!card) return false;
        const likes = card.querySelector(".moment-likes")?.textContent ?? "";
        if (mode === "only-self") return likes.includes("我");
        if (mode === "author-both") return likes.includes("苏晚") && likes.includes("陈默");
        if (mode === "has-su") return likes.includes("苏晚");
        return false;
      },
      { text, mode },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 页面内带 token 的 API 调用（发布公开动态、点赞等）。 */
async function apiFetch(page, path, options = {}) {
  return page.evaluate(
    async ({ path, method, body }) => {
      const token = localStorage.getItem("paopao_token");
      const response = await fetch(path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text };
      }
      return { ok: response.ok, status: response.status, data };
    },
    { path, method: options.method ?? "GET", body: options.body },
  );
}

const contexts = [];
const newContext = async (options) => {
  const context = await browser.newContext(options);
  contexts.push(context);
  return context;
};

let result = null;
const startedAt = Date.now();

try {
  // ---------- 1. 林一（作者）发布一条普通好友可见的文字动态 ----------
  const contextA = await newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
  });
  const a = await contextA.newPage();
  trackErrors(a, "林一");
  await login(a, "林一");
  await openMoments(a);
  check(await a.locator(".moments-view").isVisible(), "林一应该能打开朋友圈");

  await a.locator(".moments-publish").first().click();
  await a.waitForSelector(".moment-compose-field textarea", { timeout: 8000 });
  await a.locator(".moment-compose-field textarea").fill(postText);
  await a.waitForTimeout(300);
  await a.getByRole("button", { name: "发布", exact: true }).click();
  await a
    .waitForSelector(".modal-card", { state: "detached", timeout: 30000 })
    .catch(() => undefined);
  await a.waitForTimeout(1500);

  const authorCard = await waitForCard(a, postText);
  const momentId = await authorCard.getAttribute("data-moment-id");
  check(Boolean(momentId), "林一发布的动态应该出现在好友动态列表里");
  await snap(a.locator(".moments-view"), "shots/moment-like-00-published.png");

  // ---------- 2. 苏晚登录并点赞 ----------
  const contextB = await newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
  });
  const b = await contextB.newPage();
  trackErrors(b, "苏晚");
  await login(b, "苏晚");
  await openMoments(b);
  const suCard = await waitForCard(b, postText);
  await suCard.locator(".moment-like").click();
  await waitForLikes(b, postText, "only-self");
  const suOwnLikes = await likesText(b, postText);
  check(suOwnLikes !== null, "苏晚应该能看到林一的这条动态");
  check((suOwnLikes ?? "").includes("我"), `苏晚点赞后自己的赞应显示为「我」，实际：${suOwnLikes}`);
  check(
    !(suOwnLikes ?? "").includes("苏晚"),
    `苏晚自己的赞应显示「我」而不是全名，实际：${suOwnLikes}`,
  );

  // 作者实时看到苏晚的赞（验证实时事件对作者全量）。
  await waitForLikes(a, postText, "has-su", 10000);
  const authorLikesAfterSu = await likesText(a, postText);
  check(
    (authorLikesAfterSu ?? "").includes("苏晚"),
    `作者应实时看到苏晚的赞，实际：${authorLikesAfterSu}`,
  );

  // ---------- 3. 陈默登录：看不到苏晚的赞（两人互非好友） ----------
  const contextC = await newContext({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 2,
  });
  const c = await contextC.newPage();
  trackErrors(c, "陈默");
  await login(c, "陈默");
  await openMoments(c);
  const chenCard = await waitForCard(c, postText);
  const chenLikesBefore = await likesText(c, postText);
  check(chenLikesBefore !== null, "陈默应该能看到林一的这条动态");
  check(
    !(chenLikesBefore ?? "").includes("苏晚"),
    `陈默不应该看到苏晚的赞（两人不是好友），实际：${chenLikesBefore}`,
  );
  check(
    (await chenCard.locator(".moment-likes").count()) === 0,
    "陈默视角下隐藏的赞不应渲染任何名单占位",
  );

  // 陈默自己点赞：只显示「我」。
  await chenCard.locator(".moment-like").click();
  await waitForLikes(c, postText, "only-self");
  const chenLikesAfter = await likesText(c, postText);
  check((chenLikesAfter ?? "").includes("我"), `陈默点赞后自己的赞应显示「我」，实际：${chenLikesAfter}`);
  check(
    !(chenLikesAfter ?? "").includes("苏晚"),
    `陈默看不到苏晚的赞，点赞后实际：${chenLikesAfter}`,
  );
  await snap(chenCard, "shots/moment-like-02-friend-sees-only-self.png");
  // 补一张整页截图，让证据里能看出这是陈默的页面（顶部 hero 显示当前账号）。
  await hideUnrelatedOverlays(c);
  await snap(c, "shots/moment-like-02b-friend-chen-viewport.png");

  // ---------- 4. 实时：苏晚页面等 2 秒仍看不到陈默；作者实时看到两人 ----------
  await sleep(2000);
  const suRealtimeLikes = await likesText(b, postText);
  check(
    (suRealtimeLikes ?? "").includes("我"),
    `苏晚页面的点赞名单应保留自己的赞，实际：${suRealtimeLikes}`,
  );
  check(
    !(suRealtimeLikes ?? "").includes("陈默"),
    `苏晚页面等 2 秒后仍不应出现陈默的赞（实时事件按接收者过滤），实际：${suRealtimeLikes}`,
  );
  await snap(cardOf(b, postText), "shots/moment-like-03-realtime-filtered.png");
  // 补一张整页截图，证据里能看出这是苏晚的页面（顶部 hero 显示当前账号）。
  await hideUnrelatedOverlays(b);
  await snap(b, "shots/moment-like-03b-realtime-su-viewport.png");

  await waitForLikes(a, postText, "author-both", 10000);
  const authorLikesFinal = await likesText(a, postText);
  check(
    (authorLikesFinal ?? "").includes("苏晚") && (authorLikesFinal ?? "").includes("陈默"),
    `作者应实时看到苏晚、陈默两人的赞，实际：${authorLikesFinal}`,
  );
  await snap(cardOf(a, postText), "shots/moment-like-01-author-sees-all.png");

  // ---------- 4b. 刷新页面走的是拉取接口（/api/moments），规则必须和实时事件一致 ----------
  await b.reload({ waitUntil: "networkidle" });
  await b.waitForSelector(".app-shell", { timeout: 20000 });
  await b.waitForTimeout(1200);
  await openMoments(b);
  await waitForCard(b, postText);
  await waitForLikes(b, postText, "only-self");
  const suAfterReload = await likesText(b, postText);
  check(
    (suAfterReload ?? "").includes("我") && !(suAfterReload ?? "").includes("陈默"),
    `苏晚刷新后（拉取接口）仍只应看到自己的赞，实际：${suAfterReload}`,
  );

  await a.reload({ waitUntil: "networkidle" });
  await a.waitForSelector(".app-shell", { timeout: 20000 });
  await a.waitForTimeout(1200);
  await openMoments(a);
  await waitForLikes(a, postText, "author-both", 10000);
  const authorAfterReload = await likesText(a, postText);
  check(
    (authorAfterReload ?? "").includes("苏晚") && (authorAfterReload ?? "").includes("陈默"),
    `作者刷新后（拉取接口）仍应看到苏晚、陈默两人的赞，实际：${authorAfterReload}`,
  );

  // ---------- 5. 全站广场：陌生人看不到非好友的赞，自己点赞显示「我」 ----------
  // 林一用接口发布一条公开动态（isPublic），苏晚、陈默分别点赞。
  const publishResponse = await apiFetch(a, "/api/moments", {
    method: "POST",
    body: { content: publicText, isPublic: true },
  });
  check(publishResponse.ok, `林一应该能发布公开动态，HTTP ${publishResponse.status}`);
  const publicMoment = publishResponse.data?.moment;
  check(Boolean(publicMoment?.id), "公开动态应该返回 moment.id");
  check(Boolean(publicMoment?.isPublic), "公开动态的 isPublic 应该为 true");

  if (publicMoment?.id) {
    const likePath = `/api/moments/${encodeURIComponent(publicMoment.id)}/like`;
    const suLike = await apiFetch(b, likePath, { method: "POST" });
    const chenLike = await apiFetch(c, likePath, { method: "POST" });
    check(suLike.ok, `苏晚应该能给公开动态点赞，HTTP ${suLike.status}`);
    check(chenLike.ok, `陈默应该能给公开动态点赞，HTTP ${chenLike.status}`);
  }

  const contextD = await newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
  });
  const d = await contextD.newPage();
  trackErrors(d, "广场陌生人");
  const strangerPhone = await loginFreshAccount(d, strangerName);
  await openMoments(d);

  // 切到「全站广场」。
  await d.getByRole("tab", { name: /全站广场/ }).click();
  await d.waitForTimeout(1200);
  const strangerCard = await waitForCard(d, publicText);
  check(Boolean(strangerCard), "陌生人应该能在全站广场看到林一的公开动态");

  const strangerLikesBefore = await likesText(d, publicText);
  check(
    !(strangerLikesBefore ?? "").includes("苏晚") && !(strangerLikesBefore ?? "").includes("陈默"),
    `广场陌生人不应看到作者好友（苏晚 / 陈默）的赞，实际：${strangerLikesBefore}`,
  );
  check(
    (await strangerCard.locator(".moment-likes").count()) === 0,
    "陌生人视角下隐藏的赞不应渲染任何名单占位",
  );

  await strangerCard.locator(".moment-like").click();
  await waitForLikes(d, publicText, "only-self");
  const strangerLikesAfter = await likesText(d, publicText);
  check(
    (strangerLikesAfter ?? "").includes("我"),
    `陌生人点赞后自己的赞应显示「我」，实际：${strangerLikesAfter}`,
  );
  check(
    !(strangerLikesAfter ?? "").includes("苏晚") && !(strangerLikesAfter ?? "").includes("陈默"),
    `陌生人点赞后仍不应看到作者好友的赞，实际：${strangerLikesAfter}`,
  );
  await hideUnrelatedOverlays(d);
  await snap(strangerCard, "shots/moment-like-04-square-stranger.png");

  // 陌生人刷新后（拉取接口）仍然看不到作者好友的赞。
  await d.reload({ waitUntil: "networkidle" });
  await d.waitForSelector(".app-shell", { timeout: 20000 });
  await d.waitForTimeout(1200);
  await openMoments(d);
  await waitForCard(d, publicText);
  await waitForLikes(d, publicText, "only-self");
  const strangerAfterReload = await likesText(d, publicText);
  check(
    (strangerAfterReload ?? "").includes("我") &&
      !(strangerAfterReload ?? "").includes("苏晚") &&
      !(strangerAfterReload ?? "").includes("陈默"),
    `陌生人刷新后（拉取接口）仍只应看到自己的赞，实际：${strangerAfterReload}`,
  );

  // ---------- 6. 手机 390×844（作者视角）：多人点赞名单不横向溢出 ----------
  const contextE = await newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const e = await contextE.newPage();
  trackErrors(e, "手机林一");
  await login(e, "林一");
  await openMoments(e);
  check(await e.locator(".moments-view").isVisible(), "手机端应该能打开朋友圈");
  const mobileCard = await waitForCard(e, postText);
  await waitForLikes(e, postText, "author-both", 10000);
  const mobileLikes = await likesText(e, postText);
  check(
    (mobileLikes ?? "").includes("苏晚") && (mobileLikes ?? "").includes("陈默"),
    `手机端作者应看到两人的赞，实际：${mobileLikes}`,
  );

  await mobileCard.scrollIntoViewIfNeeded();
  await e.waitForTimeout(400);
  const layout = await e.evaluate(() => ({
    documentScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  check(
    layout.documentScrollWidth <= layout.innerWidth + 1,
    `手机端朋友圈不应横向溢出（document.scrollWidth=${layout.documentScrollWidth} > innerWidth=${layout.innerWidth}）`,
  );
  check(
    layout.bodyScrollWidth <= layout.innerWidth + 1,
    `手机端朋友圈 body 不应横向溢出（body.scrollWidth=${layout.bodyScrollWidth} > innerWidth=${layout.innerWidth}）`,
  );
  const likesBox = await mobileCard.locator(".moment-likes").boundingBox();
  check(Boolean(likesBox), "手机端应渲染点赞名单");
  if (likesBox) {
    check(
      likesBox.x >= -1 && likesBox.x + likesBox.width <= layout.innerWidth + 1,
      `手机端点赞名单不应超出视口（x=${likesBox.x}, width=${likesBox.width}, innerWidth=${layout.innerWidth}）`,
    );
  }
  await hideUnrelatedOverlays(e);
  await snap(e, "shots/moment-like-05-mobile.png");
  await snap(mobileCard, "shots/moment-like-06-mobile-likes.png");

  // ---------- 收尾 ----------
  check(consoleErrors.length === 0, `不应出现 pageerror / console error：${consoleErrors.join(" | ")}`);

  result = {
    base,
    postText,
    publicText,
    momentId,
    publicMomentId: publicMoment?.id ?? null,
    strangerPhone,
    checks: {
      total: checks.length,
      passed: checks.filter((item) => item.ok).length,
      failed: failures.length,
    },
    failures,
    consoleErrors,
    screenshots: shots,
    durationMs: Date.now() - startedAt,
    ok: failures.length === 0 && consoleErrors.length === 0,
  };
} catch (error) {
  failures.push(`执行中断：${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  result = {
    base,
    postText,
    publicText,
    checks: {
      total: checks.length,
      passed: checks.filter((item) => item.ok).length,
      failed: failures.length,
    },
    failures,
    consoleErrors,
    screenshots: shots,
    durationMs: Date.now() - startedAt,
    ok: false,
  };
} finally {
  await browser.close().catch(() => undefined);
}

console.log(JSON.stringify(result, null, 2));
if (!result?.ok) process.exitCode = 1;
