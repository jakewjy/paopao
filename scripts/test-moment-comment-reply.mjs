/**
 * 朋友圈「评论直接回复」端到端回归。
 *
 * 覆盖：
 * - 评论旁「回复」按钮 → 输入框变成「回复 苏晚：」+ 回复标签，可取消
 * - 发送后显示「我 回复 苏晚：内容」，被回复的人实时收到「林一 回复了你的评论」toast
 * - 被回复人不是动态作者也能收到提示；回复提示优先于「评论了你的动态」
 * - 对方视角显示「林一 回复 我：内容」
 * - 点「评论」按钮 / Esc / 取消按钮都会清掉回复对象，草稿保留
 * - 删除被回复的评论后，回复仍在、仍显示「回复 苏晚」，页面不崩
 * - 手机 390px 回复按钮可点、不横向溢出
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:18900 node scripts/test-moment-comment-reply.mjs
 *
 * 建议用独立端口和独立数据库跑，避免测试动态留在演示库里：
 *   PORT=18900 DB_PATH="$PWD/.data/moment-reply-test.db" node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:18900";
const stamp = Date.now().toString().slice(-6);
const momentText = `评论回复测试动态 ${stamp}`;
const commentText = `这是苏晚的评论 ${stamp}`;
const replyTextA = `林一回复苏晚 ${stamp}`;
const replyTextB = `苏晚回复林一 ${stamp}`;
const plainText = `改成普通评论 ${stamp}`;

await mkdir("shots", { recursive: true });

const failures = [];
const errors = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}
function trackErrors(page, label) {
  page.on("pageerror", (error) =>
    errors.push(`${label} pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
}

const browser = await chromium.launch({ headless: true });

async function login(name, viewport, mobile = false) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  trackErrors(page, name);
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  // 演示账号点一下直接进入；没有一键登录时再点提交按钮。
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
  await page.waitForTimeout(900);
  return { context, page };
}

/** 桌面侧栏 / 手机「发现」页两种入口都能打开朋友圈。 */
async function openMoments(page) {
  const discoverTab = page.locator('.sidebar-tab[data-tab="discover"]');
  if ((await discoverTab.count()) > 0 && (await discoverTab.isVisible())) {
    await discoverTab.click();
    await page.waitForTimeout(400);
  }
  const entry = page.locator(".discover-link").first();
  if ((await entry.count()) > 0) {
    await entry.click();
  } else {
    await page.getByLabel("打开朋友圈").first().click();
  }
  await page.waitForSelector(".moments-view", { timeout: 15000 });
  await page.waitForTimeout(1200);
}

async function apiCall(page, pathname, options) {
  return page.evaluate(
    async ({ pathname, options }) => {
      const token = localStorage.getItem("paopao_token");
      const response = await fetch(pathname, {
        ...options,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(options?.headers ?? {}),
        },
      });
      const data = await response.json().catch(() => ({}));
      return { status: response.status, data };
    },
    { pathname, options },
  );
}

/** 输入框当前占位符，用来确认「回复 X：」/ 普通评论切换。 */
async function placeholderOf(card) {
  return card.locator(".moment-comment-form input").getAttribute("placeholder");
}

const desktopA = await login("林一", { width: 1440, height: 960 });
const a = desktopA.page;
const desktopB = await login("苏晚", { width: 1440, height: 960 });
const b = desktopB.page;

// ---------- 1. 准备一条新动态和一条苏晚的评论 ----------

const created = await apiCall(a, "/api/moments", {
  method: "POST",
  body: JSON.stringify({ content: momentText }),
});
check(created.status === 200, `林一 should create a moment (${created.status})`);
const momentId = created.data?.moment?.id;
check(Boolean(momentId), "create moment should return an id");

const commented = await apiCall(b, `/api/moments/${momentId}/comments`, {
  method: "POST",
  body: JSON.stringify({ content: commentText }),
});
check(commented.status === 200, `苏晚 should comment (${commented.status})`);
check(
  commented.data?.comment?.replyTo === undefined,
  "plain comment should not carry replyTo",
);

// ---------- 2. 林一在朋友圈里回复苏晚的评论 ----------

await openMoments(a);
const card = a.locator(".moment-card").filter({ hasText: momentText }).first();
check((await card.count()) === 1, "author should see the new moment");
const targetRow = card.locator(".moment-comment").filter({ hasText: commentText }).first();
await targetRow.waitFor({ state: "visible", timeout: 10000 });
check(
  (await targetRow.locator(".moment-comment-reply").count()) === 1,
  "every comment row should offer a 回复 button",
);
check(
  (await targetRow.locator(".moment-comment-reply").getAttribute("aria-label")) ===
    "回复 苏晚 的评论",
  "reply button should name the comment author in its aria-label",
);
await targetRow.hover();
await a.screenshot({ path: "shots/moment-reply-01-reply-button.png" });

await targetRow.locator(".moment-comment-reply").click();
await a.waitForSelector(".moment-comment-replying", { timeout: 8000 });
await a.waitForTimeout(200);
const chipText = (await card.locator(".moment-comment-replying").innerText()).replace(/\s+/g, " ");
check(chipText.includes("回复") && chipText.includes("苏晚"), `reply chip should name 苏晚, got ${chipText}`);
check(
  (await placeholderOf(card)) === "回复 苏晚：",
  "input placeholder should switch to 回复 苏晚：",
);
check(
  await card.locator(".moment-comment-form input").evaluate((element) => element === document.activeElement),
  "reply should focus the comment input",
);
await a.screenshot({ path: "shots/moment-reply-02-replying.png" });

const toastOnB = b.waitForFunction(
  () => document.querySelector(".toast")?.textContent?.includes("林一 回复了你的评论"),
  null,
  { timeout: 15000 },
);
await card.locator(".moment-comment-form input").fill(replyTextA);
check(
  await card.locator(".moment-comment-send").isEnabled(),
  "send should be enabled once the reply has content",
);
await card.locator(".moment-comment-send").click();
await card
  .locator(".moment-comment")
  .filter({ hasText: replyTextA })
  .first()
  .waitFor({ state: "visible", timeout: 10000 });
await toastOnB;
check(true, "reply target should receive a realtime 回复了你的评论 toast");
await a.waitForTimeout(400);
await a.screenshot({ path: "shots/moment-reply-03-replied.png" });

const replyRowA = card.locator(".moment-comment").filter({ hasText: replyTextA }).first();
const replyRowAText = (await replyRowA.innerText()).replace(/\s+/g, " ");
check(
  /我\s*回复\s*苏晚\s*：/.test(replyRowAText),
  `reply row should render 我 回复 苏晚：, got ${replyRowAText}`,
);
check(
  (await replyRowA.locator(".moment-comment-reply-label").count()) === 1,
  "reply row should carry the 回复 label",
);
check(
  (await card.locator(".moment-comment-replying").count()) === 0,
  "reply chip should disappear after sending",
);

// ---------- 3. 苏晚视角：看到「林一 回复 我」并回一条 ----------

await openMoments(b);
const cardB = b.locator(".moment-card").filter({ hasText: momentText }).first();
check((await cardB.count()) === 1, "苏晚 should see the moment");
const replyRowB = cardB.locator(".moment-comment").filter({ hasText: replyTextA }).first();
await replyRowB.waitFor({ state: "visible", timeout: 10000 });
const replyRowBText = (await replyRowB.innerText()).replace(/\s+/g, " ");
check(
  /林一\s*回复\s*我\s*：/.test(replyRowBText),
  `reply target should see 林一 回复 我：, got ${replyRowBText}`,
);
await b.screenshot({ path: "shots/moment-reply-04-target-view.png" });

// 苏晚回复林一的这条回复（回复的回复也平铺，不做楼中楼）。
await replyRowB.locator(".moment-comment-reply").click();
await b.waitForSelector(".moment-comment-replying", { timeout: 8000 });
check(
  (await placeholderOf(cardB)) === "回复 林一：",
  "replying to a reply should target its author",
);
const toastOnA = a.waitForFunction(
  () => document.querySelector(".toast")?.textContent?.includes("苏晚 回复了你的评论"),
  null,
  { timeout: 15000 },
);
await cardB.locator(".moment-comment-form input").fill(replyTextB);
await cardB.locator(".moment-comment-send").click();
await cardB
  .locator(".moment-comment")
  .filter({ hasText: replyTextB })
  .first()
  .waitFor({ state: "visible", timeout: 10000 });
await toastOnA;
check(true, "non-author reply target should also receive the 回复 toast");
const replyRowB2 = cardB.locator(".moment-comment").filter({ hasText: replyTextB }).first();
const replyRowB2Text = (await replyRowB2.innerText()).replace(/\s+/g, " ");
check(
  /我\s*回复\s*林一\s*：/.test(replyRowB2Text),
  `author of a reply should render 我 回复 林一：, got ${replyRowB2Text}`,
);

// 作者林一也实时看到苏晚的回馈，并看到「苏晚 回复 我」。
await a.waitForFunction(
  (text) =>
    [...document.querySelectorAll(".moment-card")].some((item) =>
      item.textContent?.includes(text),
    ),
  replyTextB,
  { timeout: 10000 },
);
const replyRowA2 = card.locator(".moment-comment").filter({ hasText: replyTextB }).first();
const replyRowA2Text = (await replyRowA2.innerText()).replace(/\s+/g, " ");
check(
  /苏晚\s*回复\s*我\s*：/.test(replyRowA2Text),
  `reply target should see 苏晚 回复 我：, got ${replyRowA2Text}`,
);
await a.screenshot({ path: "shots/moment-reply-05-both-sides.png" });

// ---------- 4. 取消回复：回到普通评论，显示不再带「回复」 ----------

const cancelRow = card.locator(".moment-comment").filter({ hasText: commentText }).first();
await cancelRow.locator(".moment-comment-reply").click();
await a.waitForSelector(".moment-comment-replying", { timeout: 8000 });
check(
  (await placeholderOf(card)) === "回复 苏晚：",
  "reply chip should show before cancelling",
);
await a.locator(".moment-comment-replying .moment-comment-reply-cancel").click();
await a.waitForSelector(".moment-comment-replying", { state: "detached", timeout: 8000 });
check(
  (await placeholderOf(card)) === "评论 这条动态…",
  "cancelling reply should restore the plain comment placeholder",
);
await card.locator(".moment-comment-form input").fill(plainText);
await card.locator(".moment-comment-send").click();
const plainRow = card.locator(".moment-comment").filter({ hasText: plainText }).first();
await plainRow.waitFor({ state: "visible", timeout: 10000 });
const plainRowText = (await plainRow.innerText()).replace(/\s+/g, " ");
check(
  (await plainRow.locator(".moment-comment-reply-label").count()) === 0,
  "comment sent after cancelling should not render the 回复 label",
);
check(
  /我\s*：/.test(plainRowText) && !/回复\s+苏晚/.test(plainRowText),
  `plain comment should keep the A：内容 form, got ${plainRowText}`,
);

// Esc / 评论按钮也会收起回复态。
await cancelRow.locator(".moment-comment-reply").click();
await a.waitForSelector(".moment-comment-replying", { timeout: 8000 });
await a.locator(".moment-comment-form input").press("Escape");
await a.waitForSelector(".moment-comment-replying", { state: "detached", timeout: 8000 });
check(
  (await card.locator(".moment-comment-form").count()) === 0,
  "Escape should close the reply input",
);
const commentAction = card.locator(".moment-action").filter({ hasText: "评论" }).first();
await commentAction.click();
await a.waitForSelector(".moment-comment-form", { timeout: 8000 });
check(
  (await card.locator(".moment-comment-replying").count()) === 0,
  "opening the comment input from the action button should not keep a reply target",
);
await commentAction.click();
await a.waitForSelector(".moment-comment-form", { state: "detached", timeout: 8000 });

// ---------- 5. 删除被回复的评论：回复保留，展示退化成还带名字 ----------

const targetRowAgain = card.locator(".moment-comment").filter({ hasText: commentText }).first();
await targetRowAgain.locator(".moment-comment-delete").click({ force: true });
await targetRowAgain.waitFor({ state: "detached", timeout: 10000 });
const replyRowStill = card.locator(".moment-comment").filter({ hasText: replyTextA }).first();
check(
  (await replyRowStill.count()) === 1,
  "deleting the replied comment should keep the reply",
);
const replyStillText = (await replyRowStill.innerText()).replace(/\s+/g, " ");
check(
  /我\s*回复\s*苏晚\s*：/.test(replyStillText),
  `reply to a deleted comment should keep 回复 苏晚, got ${replyStillText}`,
);
await a.screenshot({ path: "shots/moment-reply-06-deleted-target.png" });

// ---------- 6. 手机 390px：回复按钮可点、不横向溢出 ----------

const mobile = await login("陈默", { width: 390, height: 844 }, true);
const c = mobile.page;
await openMoments(c);
const cardC = c.locator(".moment-card").filter({ hasText: momentText }).first();
check((await cardC.count()) === 1, "mobile friend should see the moment");
const mobileRow = cardC.locator(".moment-comment").first();
await mobileRow.waitFor({ state: "visible", timeout: 10000 });
check(
  (await mobileRow.locator(".moment-comment-reply").count()) === 1,
  "mobile comment row should expose the 回复 button",
);
await mobileRow.locator(".moment-comment-reply").click();
await c.waitForSelector(".moment-comment-replying", { timeout: 8000 });
check(
  (await placeholderOf(cardC)).startsWith("回复 "),
  "mobile reply should switch the placeholder",
);
check(
  await c.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  "mobile moments should not overflow horizontally while replying",
);
await c.screenshot({ path: "shots/moment-reply-07-mobile.png" });
await c.locator(".moment-comment-replying .moment-comment-reply-cancel").click();
await c.waitForSelector(".moment-comment-replying", { state: "detached", timeout: 8000 });
check(
  (await placeholderOf(cardC)).startsWith("评论 "),
  "mobile cancel should restore the plain placeholder",
);
await mobile.context.close();

await desktopA.context.close();
await desktopB.context.close();
await browser.close();

console.log(
  JSON.stringify(
    {
      baseUrl: BASE_URL,
      momentId,
      momentText,
      commentText,
      replyTextA,
      replyTextB,
      plainText,
      failures,
      errors,
    },
    null,
    2,
  ),
);
if (failures.length || errors.length) process.exitCode = 1;
