/**
 * 手机侧边滑动（iOS 式）回归测试。
 *
 * 覆盖：
 * - 左边缘右滑 = 退出当前页：聊天 → 会话列表、朋友圈 → 回列表、
 *   附近的人 / 小程序 → 回列表；
 * - 右边缘左滑 = 往右看：会话列表 → 朋友圈、和某个人的聊天 → TA 的朋友圈
 *   （返回回到刚才的聊天）、群聊 → 群信息；
 * - 「我」页右边缘左滑没有右侧内容，不应该有反应；
 * - 弹层（设置等）打开时侧滑不生效，交给弹层自己的关闭按钮；
 * - 滑动过程中边缘浮出提示箭头，取消手势不会触发跳转；
 * - 桌面双栏（不启用）派发同样的触摸事件不应有任何跳转。
 *
 * 用法：
 *   pnpm dev                       # 另开一个终端
 *   node scripts/test-edge-swipe.mjs
 *   BASE=http://127.0.0.1:8791 node scripts/test-edge-swipe.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium, devices } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8787";
const shotDir = "shots";
await mkdir(shotDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const failures = [];
const summary = {};

function check(condition, message) {
  if (condition) return;
  failures.push(message);
  console.error(`✗ ${message}`);
}

/** 在页面里用合成 TouchEvent 模拟一次边缘滑动。 */
async function gesture(page, { fromX, fromY, toX, toY, steps = 6 }) {
  await page.evaluate(
    async ({ fromX, fromY, toX, toY, steps }) => {
      const target = document.elementFromPoint(fromX, fromY) ?? document.body;
      const touchAt = (x, y) =>
        new Touch({
          identifier: 1,
          target,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          screenX: x,
          screenY: y,
        });
      const fire = (type, x, y) => {
        const touch = touchAt(x, y);
        const list = type === "touchend" ? [] : [touch];
        target.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            touches: list,
            targetTouches: list,
            changedTouches: [touch],
          }),
        );
      };
      fire("touchstart", fromX, fromY);
      for (let i = 1; i <= steps; i += 1) {
        fire(
          "touchmove",
          fromX + ((toX - fromX) * i) / steps,
          fromY + ((toY - fromY) * i) / steps,
        );
        await new Promise((resolve) => setTimeout(resolve, 18));
      }
      fire("touchend", toX, toY);
    },
    { fromX, fromY, toX, toY, steps },
  );
  await page.waitForTimeout(700);
}

/** 从屏幕左边缘向右滑（退出）。 */
const swipeBack = (page, width) =>
  gesture(page, { fromX: 6, fromY: 330, toX: 150, toY: 334 });

/** 从屏幕右边缘向左滑（往右看）。 */
const swipeForward = (page, width) =>
  gesture(page, { fromX: width - 6, fromY: 330, toX: width - 170, toY: 334 });

async function login(page) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  await page.waitForTimeout(1500);
}

/**
 * 打开一个「真实好友」的单聊。
 * 2026-11-13：会话列表首行改成「泡泡 AI 助手」、第二行是「文件传输助手」（assistant），
 * 两者都没有可看的个人朋友圈，原来用 .conversation.nth(1) 会让 C/G 段误判；
 * 这里固定选苏晚（演示账号里的真实好友），找不到再退回第一个非 assistant/ai 会话。
 */
async function openPeerChat(page) {
  const su = page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: "苏晚" }) })
    .first();
  if (await su.count()) {
    await su.click();
  } else {
    const peerRow = page
      .locator(".conversation:not(.assistant):not(.ai-user)")
      .first();
    await peerRow.click();
  }
  await page.waitForTimeout(900);
}

// ---------- 手机：完整的侧滑链路 ----------
{
  const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  const width = page.viewportSize()?.width ?? 390;
  await login(page);

  // A. 聊天页：左边缘右滑 → 会话列表（选真实好友，不用 assistant / AI 会话）
  await openPeerChat(page);
  check((await page.locator(".app-shell.chat-open").count()) === 1, "A: 应已打开聊天页");
  await swipeBack(page, width);
  check(
    (await page.locator(".app-shell.chat-open").count()) === 0,
    "A: 聊天页左边缘右滑应回到会话列表",
  );

  // B. 会话列表：右边缘左滑 → 朋友圈
  await page.locator('.sidebar-tab[data-tab="messages"]').click();
  await page.waitForTimeout(400);
  await swipeForward(page, width);
  check(
    (await page.locator(".moments-view").isVisible().catch(() => false)) === true,
    "B: 会话列表右边缘左滑应打开朋友圈",
  );
  await page.screenshot({ path: `${shotDir}/swipe-forward-moments.png` });
  await page.locator(".moments-back").click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(800);

  // C. 聊天页：右边缘左滑 → 这个人的朋友圈，返回后回到聊天
  await page.locator('.sidebar-tab[data-tab="messages"]').click();
  await page.waitForTimeout(400);
  await openPeerChat(page);
  // 2026-11-13：聊天头部名字后面现在跟「情侣 / 亲密度 Lv / 置顶 / 免打扰」等 chip，
  // innerText 会把它们拼进名字里；只取纯文本节点用于和朋友圈标题比对。
  const peer = await page
    .locator(".chat-name")
    .evaluate((element) => {
      const clone = element.cloneNode(true);
      clone
        .querySelectorAll(
          ".couple-chip, .pin-chip, .mute-chip, .group-chip, .priority-chip, .ai-user-badge, .chat-intimacy-badge, .couple-nickname-chip, .chat-name-chip",
        )
        .forEach((node) => node.remove());
      return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
    })
    .catch(() => "");
  await swipeForward(page, width);
  const profileMoments = await page.evaluate(() => ({
    open: Boolean(document.querySelector(".moments-view.profile")),
    title: document.querySelector(".moments-head-title h1")?.textContent ?? "",
  }));
  check(profileMoments.open, "C: 聊天页右边缘左滑应打开这个人的朋友圈");
  check(
    peer.length === 0 || profileMoments.title.includes(peer),
    `C: 应打开「${peer}」的朋友圈，实际标题 ${profileMoments.title}`,
  );
  await page.screenshot({ path: `${shotDir}/swipe-person-moments.png` });
  await page.locator(".moments-back").click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(800);
  check(
    (await page.locator(".app-shell.chat-open").count()) === 1,
    "C: 从这个人的朋友圈返回应回到刚才的聊天",
  );
  await page.locator(".chat-head .icon-btn.mobile-only").click().catch(() => {});
  await page.waitForTimeout(500);

  // D. 朋友圈：左边缘右滑 → 返回
  await page.locator('.sidebar-tab[data-tab="discover"]').click();
  await page.waitForTimeout(900);
  await page.locator('.discover-card .discover-link').first().click();
  await page.waitForTimeout(1200);
  check((await page.locator(".moments-view").count()) === 1, "D: 应已打开朋友圈");
  await swipeBack(page, width);
  check((await page.locator(".moments-view").count()) === 0, "D: 朋友圈左边缘右滑应返回");

  // E. 附近的人：左边缘右滑 → 返回
  await page.locator('.sidebar-tab[data-tab="discover"]').click();
  await page.waitForTimeout(500);
  await page.locator(".discover-tile.nearby").click();
  await page.waitForTimeout(1200);
  check(
    await page.locator(".nearby-view").isVisible().catch(() => false),
    "E: 应已打开附近的人",
  );
  await swipeBack(page, width);
  check((await page.locator(".nearby-view").count()) === 0, "E: 附近的人左边缘右滑应返回");

  // F. 小程序：左边缘右滑 → 返回
  await page.locator('.sidebar-tab[data-tab="discover"]').click();
  await page.waitForTimeout(500);
  await page.locator(".discover-games .discover-card-head").click();
  await page.waitForTimeout(1200);
  check(
    await page.locator(".miniapps-view").isVisible().catch(() => false),
    "F: 应已打开小程序",
  );
  await swipeBack(page, width);
  check((await page.locator(".miniapps-view").count()) === 0, "F: 小程序左边缘右滑应返回");

  // G. 群聊：右边缘左滑 → 群信息
  await page.locator('.sidebar-tab[data-tab="messages"]').click();
  await page.waitForTimeout(500);
  const groupRow = page
    .locator(".conversation")
    .filter({ has: page.locator(".group-chip") })
    .first();
  if ((await groupRow.count()) > 0) {
    await groupRow.click();
    await page.waitForTimeout(900);
    await swipeForward(page, width);
    check(
      (await page.locator(".modal-overlay").count()) === 1,
      "G: 群聊右边缘左滑应打开群信息",
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    await page.locator(".chat-head .icon-btn.mobile-only").click().catch(() => {});
    await page.waitForTimeout(400);
  } else {
    console.warn("跳过 G：演示数据里没有群聊");
  }

  // H. 滑动过程出现提示箭头；取消手势不跳转
  await page.locator('.sidebar-tab[data-tab="messages"]').click();
  await page.waitForTimeout(500);
  const hint = await page.evaluate(async () => {
    const target = document.elementFromPoint(window.innerWidth - 6, 330) ?? document.body;
    const start = new Touch({
      identifier: 2, target, clientX: window.innerWidth - 6, clientY: 330,
      pageX: window.innerWidth - 6, pageY: 330,
    });
    target.dispatchEvent(
      new TouchEvent("touchstart", {
        bubbles: true, cancelable: true,
        touches: [start], targetTouches: [start], changedTouches: [start],
      }),
    );
    const mid = new Touch({
      identifier: 2, target, clientX: window.innerWidth - 70, clientY: 331,
      pageX: window.innerWidth - 70, pageY: 331,
    });
    target.dispatchEvent(
      new TouchEvent("touchmove", {
        bubbles: true, cancelable: true,
        touches: [mid], targetTouches: [mid], changedTouches: [mid],
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 180));
    const element = document.querySelector(".edge-swipe-hint");
    const seen = element
      ? { opacity: Number(getComputedStyle(element).opacity), side: element.dataset.side }
      : null;
    target.dispatchEvent(
      new TouchEvent("touchcancel", {
        bubbles: true, cancelable: true,
        touches: [], targetTouches: [], changedTouches: [mid],
      }),
    );
    return seen;
  });
  check(Boolean(hint), "H: 应渲染侧滑提示箭头");
  check(
    hint !== null && hint.opacity > 0.2,
    `H: 滑动中提示箭头应可见，实际透明度 ${hint?.opacity}`,
  );
  check(hint?.side === "forward", `H: 提示箭头方向应为 forward，实际 ${hint?.side}`);
  await page.waitForTimeout(500);
  check((await page.locator(".moments-view").count()) === 0, "H: 取消手势不应触发跳转");

  // I. 弹层打开时侧滑不生效
  await page.locator('.sidebar-tab[data-tab="me"]').click();
  await page.waitForTimeout(500);
  await page.locator(".me-hero").click();
  await page.waitForTimeout(900);
  check((await page.locator(".modal-overlay").count()) === 1, "I: 设置弹层应已打开");
  await swipeBack(page, width);
  check(
    (await page.locator(".modal-overlay").count()) === 1,
    "I: 弹层打开时左边缘右滑不应关掉弹层（交给弹层自己的按钮）",
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);

  // J. 「我」页右边缘左滑没有右侧内容
  await page.locator('.sidebar-tab[data-tab="me"]').click();
  await page.waitForTimeout(500);
  await swipeForward(page, width);
  check((await page.locator(".moments-view").count()) === 0, "J: 我页右边缘左滑不应跳转");

  check(errors.length === 0, `手机端不应有页面错误：${errors.join(" | ")}`);
  summary.mobile = { peer, profileMoments, errors };
  await context.close();
}

// ---------- 桌面：不启用侧滑 ----------
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await login(page);
  await gesture(page, { fromX: 6, fromY: 400, toX: 160, toY: 404 });
  await gesture(page, { fromX: 1434, fromY: 400, toX: 1280, toY: 404 });
  summary.desktop = await page.evaluate(() => ({
    moments: document.querySelectorAll(".moments-view").length,
    tabs: document.querySelectorAll(".sidebar-tabs").length,
  }));
  check(summary.desktop.moments === 0, "桌面端（不启用）派发侧滑触摸不应打开朋友圈");
  await context.close();
}

await browser.close();
console.log(JSON.stringify({ base, summary, failures }, null, 2));
if (failures.length > 0) {
  console.error(`\n${failures.length} 项断言失败`);
  process.exit(1);
}
console.log("\n侧边滑动全部通过 ✓");
