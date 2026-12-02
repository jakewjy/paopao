/**
 * 朋友圈 v2 端到端测试：
 * 可见分组 / 三天可见 / 视频 / 链接卡片 / 文字审核 / 先审后发 / 举报处置。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-moments-pro.mjs
 *   BASE_URL=http://127.0.0.1:8899 node scripts/test-moments-pro.mjs
 *
 * 建议用独立端口和独立数据库跑（见 test-moments.mjs 头部说明）。
 * 视频由浏览器现场录制（MediaRecorder），链接卡片依赖外网；外网不可用时只记录 warning。
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const stamp = Date.now().toString().slice(-6);
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
const warnings = [];
const consoleErrors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};
const trackErrors = (page, label) => {
  page.on("pageerror", (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    // 文字审核拦截时浏览器会把 422 记成资源错误，这是预期行为。
    if (message.type() === "error" && !/status of 422/.test(message.text())) {
      consoleErrors.push(`${label} console: ${message.text()}`);
    }
  });
};

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
}

async function openMoments(page) {
  await page.locator(".discover-link").first().click();
  await page.waitForSelector(".moments-view", { timeout: 10000 });
  await page.waitForTimeout(1000);
}

async function api(page, pathname, options = {}) {
  return page.evaluate(
    async ({ pathname, options }) => {
      const token = localStorage.getItem("paopao_token");
      const response = await fetch(pathname, {
        ...options,
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      return { status: response.status, data: await response.json().catch(() => ({})) };
    },
    { pathname, options },
  );
}

/** 在浏览器里录一段 2 秒的 canvas 视频（webm），不依赖 ffmpeg。 */
async function recordWebm(page) {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(25);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.start();
    const start = performance.now();
    await new Promise((resolve) => {
      const tick = () => {
        const t = (performance.now() - start) / 1000;
        const gradient = ctx.createLinearGradient(0, 0, 640, 360);
        gradient.addColorStop(0, `hsl(${Math.floor(t * 90) % 360} 60% 58%)`);
        gradient.addColorStop(1, "#1f2a44");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.font = "40px sans-serif";
        ctx.fillText("泡泡朋友圈视频", 120, 195);
        if (t < 2) requestAnimationFrame(tick);
        else resolve();
      };
      tick();
    });
    recorder.stop();
    await new Promise((resolve) => {
      recorder.onstop = resolve;
    });
    const blob = new Blob(chunks, { type: "video/webm" });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

const contextA = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const a = await contextA.newPage();
trackErrors(a, "林一");
await login(a, "林一");

const contextB = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const admin = await contextB.newPage();
trackErrors(admin, "审核员");
await login(admin, "泡泡审核");

const contextC = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const su = await contextC.newPage();
trackErrors(su, "苏晚");
await login(su, "苏晚");

// ---------- 1. 审核员开启先审后发 ----------

await openMoments(admin);
await admin.locator(".discover-link.admin").click();
await admin.waitForSelector(".modal-card");
await admin.waitForTimeout(600);
const reviewOn = await admin.locator(".moderation-review-toggle .moment-switch.on").count();
if (!reviewOn) {
  await admin.locator(".moderation-review-toggle .moment-switch").click();
  await admin.waitForTimeout(500);
}
check(
  (await admin.locator(".moderation-review-toggle .moment-switch.on").count()) === 1,
  "admin should enable review-before-publish",
);
await admin.screenshot({ path: "shots/moments-pro-01-moderation.png" });
await admin.locator(".admin-workbench-back").click().catch(() => undefined);

// ---------- 2. 林一发一条“部分好友可见”的图片动态 ----------

await openMoments(a);
const pendingText = `只给苏晚看的审核动态 ${stamp}`;
await a.locator(".moments-publish").click();
await a.waitForSelector(".modal-card");
await a.locator(".moment-compose-field textarea").fill(pendingText);
await a.locator(".moment-compose-tools button", { hasText: "图片" }).click();
await a
  .getByTestId("moment-file-input")
  .setInputFiles({
    name: "audience.png",
    mimeType: "image/png",
    // 240×240 的粉色渐变 PNG，截图里比 1×1 透明像素更能看出图片卡片。
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAPAAAADwCAIAAACxN37FAAAFJklEQVR42u3c3VZUdRzH4d92cR2Vmr1cgHAHCJq1loqoHYRdQC+KxiVYnVsqbx6UKdZaCjjIFSQNaHUBZlfQHdCBIcww0AgDs/f//zxrH+haisPeXzYfh1lT/DN2PRoUO/1t4eP4OF3/OD2rAek44BRg0FBSPc01ApUetIZGcoBBg4YGDY3kAIMGDQ0aGiQHBg0aGjQ0SA4waDQ0aGiQHGDQoKHR0CA5wKBBQ4OGRnKAQYOGBg0NkgODBg0NGhokBxg0Gho0NEgOMGg0NGhokBxg0KCh0dAgOcCgQUODhkZygEGDhgYNDZIDgwYNTUTEG2On2v/Df1974Ixp6HJ5c+z0Ltb/0cbfvrj20Pnc3R2ane/4zB58zA/Xlj3rDBt0VXfc6l85adkaeo9H9tVQN75+TkbEi6/nnH8N3TFvdWPKjV9LH0TEX2YtOao+5cYH83LW866LQe9gPWfL+sBOmHVs+YOVIhybj9KuuWHWrtSmQ0M3O3h1uDLfQ66eiIjn3zxy1fzou/Jr3vCYj7twBp3Imm3a89CtBnFluPpfjccj4vm3tdzv0KsRmR8Hr5xL6CtzMPOrmXtyHEpozWuf0aCGtmab9jx0xY9U17y+6Swva6YNfWj0XPrff0YHNTRo6Ko5PHo+m890QEMnfuSz5vVNa+hUj8OXz+f4HenygIYGDV1ub2d5e1773Ac0dFJHzmte37TXQ5OSVcmRhiOXLlhzRBy5dMygQUOX6XB7br5Ja2iUtOQohXe+dHvefE6OGTRo6G4fbs/b3aQ1NEpacoBBd8K7X+iN7c9Pf3hfDpJSeH9oZLTk2H/vff6xvbZxlvoNGjQ0MlpDI6MlB+F56NS8/5n/EbZ/rvo1NDJaQyOjJQcYNOF5aDS0hkZDSw4waNDQaGg0tOQAgwYNjYbW0Gjoivvz+g9m2va5WtTQoKER0BoaAS05CM9Dp+aP7/y/sJ2ztBgaGgGtoRHQkmN3fv/+R5Pd9vwshkGDhkZA7+MdejUi1ePZDdXR2rMbj1O96JIDDV2lW5GbdIvbs4ZGPWvochxPb7pJr3t683Hal1tDo6Grd1tyk/7v9hyeh0Y9a+jSHSu37mQ+5pVbCzlc6AM5XdE7Oa9ZQ0MVB11EPsfKeI436ZXxhXwucS4N/epYzmzTy+MLWV3fHJMjn00vjy+E56FBQ1fsWJ74Kf3b80QtwyubXUO/OupJb7o+UcvzsmadHKluuj5R81oOm7ZmDZ3EUZ9MZ9P1yVrmV9P7ckRE/DZ5NyKOfjpc5U/hUURE9q8187Rd86yrvGYMuvqbtubweujt9jF1N6I4evFsFR7qfEThCub4eujXPZam7pX8yi1NzbtMm48eX9NbL+ZeRPSW71a9NDXv6mydHPzPemYiovfiUDkezJznMTR0J5Y0PRMRvSND3XsAcxHG7P2hO+rJ9ExE0TdyZn//0VlDlhx7urD7L3+xp8t+Mj3rVBv0/i+7iIi+kdOd+5gPQ1to6C4v+/bPseGdL/o+OfU6f/dBw4JdDg1dNr/e/qXVO7s0TdVyw4++waDR0KChQXKAQYOGRkOD5ACDBg0NGhrJAQYNGho0NEgODBo0NGhokBxg0Gho0NAgOcCg0dCgoUFygEGDhkZDg+QAgwYNDRoayQEGDRoaNDRIDgwaNDRoaJAcYNBoaNDQIDnAoEFDo6FBcoBBg4YGDY3kAIMGDQ0aGiQHBg0aGjQ0SA4MGjQ0aGiQHGDQaGjQ0CA5wKBBQ6OhQXKAQUNn/QtsGbi94oN7nwAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
await a.waitForSelector(".moment-compose-tile", { timeout: 10000 });
await a.locator(".moment-audience-toggle").click();
await a.locator(".moment-audience-modes button", { hasText: "部分好友可见" }).click();
await a.locator(".moment-friend-list label", { hasText: "苏晚" }).click();
await a.waitForTimeout(300);
await a.screenshot({ path: "shots/moments-pro-02-audience.png" });
await a.getByRole("button", { name: "发布", exact: true }).click();
await a.waitForSelector(".modal-card", { state: "detached", timeout: 30000 });
await a.waitForTimeout(1200);
const pendingCard = a.locator(".moment-card").filter({ hasText: pendingText }).first();
check((await pendingCard.count()) === 1, "author should see the pending moment");
check((await pendingCard.locator(".moment-status.pending").count()) === 1, "pending badge should show");
check((await pendingCard.locator(".moment-visibility").count()) === 1, "audience label should show for author");
await a.screenshot({ path: "shots/moments-pro-03-pending.png" });

// 苏晚此时看不到（还在审核）
await openMoments(su);
check(
  (await su.locator(".moment-card").filter({ hasText: pendingText }).count()) === 0,
  "friend should not see a pending moment",
);

// ---------- 3. 审核员通过 ----------

await admin.locator(".discover-link.admin").click();
await admin.waitForSelector(".moderation-card", { timeout: 15000 });
const pendingAdminCard = admin
  .locator(".moderation-card")
  .filter({ hasText: pendingText })
  .first();
check((await pendingAdminCard.count()) === 1, "pending item should appear in the review queue");
await admin.screenshot({ path: "shots/moments-pro-04-review-queue.png" });
await pendingAdminCard.getByRole("button", { name: "通过" }).click();
await admin.waitForTimeout(1200);
await admin.keyboard.press("Escape");

// 苏晚刷新后可见；陈默（不在可见名单）不可见
await su.locator(".discover-link").first().click();
await su.waitForTimeout(1200);
check(
  (await su.locator(".moment-card").filter({ hasText: pendingText }).count()) === 1,
  "selected friend should see the approved moment",
);
await su.screenshot({ path: "shots/moments-pro-05-friend-visible.png" });

const contextD = await browser.newContext({
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
});
const chen = await contextD.newPage();
trackErrors(chen, "陈默");
await login(chen, "陈默");
await openMoments(chen);
check(
  (await chen.locator(".moment-card").filter({ hasText: pendingText }).count()) === 0,
  "friends outside the audience must not see the moment",
);

// ---------- 4. 三天可见 ----------

await a.getByRole("button", { name: "朋友圈设置" }).click();
await a.waitForSelector(".modal-card");
await a.locator(".moment-visibility-option", { hasText: "最近三天" }).click();
await a.waitForTimeout(900);
await a.screenshot({ path: "shots/moments-pro-06-visibility.png" });
await a.keyboard.press("Escape");
await a.waitForTimeout(500);
check(
  (await a.locator(".moments-hero-foot").textContent()).includes("最近三天"),
  "hero should show the three-day visibility setting",
);
const settingsAfter = await api(a, "/api/moments/settings");
check(
  settingsAfter.data.settings?.visibility === "3d",
  "three-day visibility should persist on the server",
);

// ---------- 5. 创建好友分组，并在发布框里使用 ----------

await a.getByRole("button", { name: "朋友圈设置" }).click();
await a.waitForSelector(".modal-card");
await a.locator(".moment-settings-tabs button", { hasText: "我的分组" }).click();
await a.getByRole("button", { name: "新建分组" }).click();
await a.locator(".moment-group-form > input").fill(`周末搭子${stamp.slice(-3)}`);
await a.locator(".moment-group-picker label", { hasText: "苏晚" }).click();
await a.getByRole("button", { name: "保存", exact: true }).click();
await a.waitForTimeout(800);
check(
  (await a.locator(".moment-group-row").filter({ hasText: "周末搭子" }).count()) === 1,
  "group should be created in settings",
);
await a.screenshot({ path: "shots/moments-pro-07-groups.png" });
await a.keyboard.press("Escape");
const groupsAfter = await api(a, "/api/moments/groups");
check(
  groupsAfter.data.groups?.some((group) => group.name.startsWith("周末搭子")),
  "group should persist on the server",
);

// 发布框里能用分组勾选可见好友
await a.locator(".moments-publish").click();
await a.waitForSelector(".modal-card");
await a.locator(".moment-audience-toggle").click();
await a.locator(".moment-audience-modes button", { hasText: "部分好友可见" }).click();
await a.waitForTimeout(300);
const groupChip = a.locator(".moment-group-chips button").first();
check((await groupChip.count()) === 1, "group chip should be available in the composer");
if (await groupChip.count()) {
  await groupChip.click();
  await a.waitForTimeout(300);
  check(
    (await a.locator(".moment-audience-hint").textContent())?.includes("已选 1 人"),
    "clicking a group chip should select its members",
  );
}
await a.screenshot({ path: "shots/moments-pro-08-group-audience.png" });
await a.getByRole("button", { name: "取消", exact: true }).click();

// ---------- 6. 文字审核 ----------

await a.locator(".moments-publish").click();
await a.waitForSelector(".modal-card");
await a.locator(".moment-compose-field textarea").fill("想找人一起 博 彩 吗");
await a.getByRole("button", { name: "发布", exact: true }).click();
await a.waitForTimeout(1200);
check(
  (await a.locator(".form-error").count()) === 1,
  "blocked text should show a moderation error",
);
const blockMessage = await a.locator(".form-error").textContent();
check(
  Boolean(blockMessage && blockMessage.includes("赌博")),
  `moderation error should mention the category, got ${blockMessage}`,
);
await a.screenshot({ path: "shots/moments-pro-09-text-moderation.png" });
await a.getByRole("button", { name: "取消", exact: true }).click();

// ---------- 7. 视频动态 ----------

const videoBytes = await recordWebm(a);
const videoText = `一段现场录的视频 ${stamp}`;
await a.locator(".moments-publish").click();
await a.waitForSelector(".modal-card");
await a.locator(".moment-compose-field textarea").fill(videoText);
await a.locator(".moment-compose-tools button", { hasText: "视频" }).click();
await a
  .getByTestId("moment-video-input")
  .setInputFiles({ name: "clip.webm", mimeType: "video/webm", buffer: videoBytes });
await a.waitForSelector(".moment-video-draft", { timeout: 25000 });
await a.waitForTimeout(800);
check(
  (await a.locator(".moment-video-draft video").count()) === 1,
  "video preview should render in the composer",
);
await a.screenshot({ path: "shots/moments-pro-10-video-composer.png" });
await a.getByRole("button", { name: "发布", exact: true }).click();
await a.waitForSelector(".modal-card", { state: "detached", timeout: 40000 });
await a.waitForTimeout(1200);

// 审核员通过视频
await admin.locator(".discover-link.admin").click();
await admin.waitForSelector(".moderation-card", { timeout: 15000 });
const videoReview = admin.locator(".moderation-card").filter({ hasText: videoText }).first();
check((await videoReview.count()) === 1, "video should enter the review queue");
await videoReview.getByRole("button", { name: "通过" }).click();
await admin.waitForTimeout(1200);
await admin.keyboard.press("Escape");

await a.getByRole("button", { name: "刷新朋友圈" }).click();
await a.waitForTimeout(1500);
const videoCard = a.locator(".moment-card").filter({ hasText: videoText }).first();
check((await videoCard.locator("video").count()) === 1, "approved video should render in the feed");
await a.screenshot({ path: "shots/moments-pro-11-video-feed.png" });

// ---------- 8. 链接卡片（依赖外网，失败只记 warning） ----------

let linkCardCreated = false;
try {
  await a.locator(".moments-publish").click();
  await a.waitForSelector(".modal-card");
  await a.locator(".moment-compose-field textarea").fill(`分享一篇文章 ${stamp}`);
  await a.locator(".moment-compose-tools button", { hasText: "链接" }).click();
  await a.locator(".moment-link-input input").fill("https://example.com/");
  await a.getByRole("button", { name: "生成卡片" }).click();
  await a.waitForTimeout(3000);
  if (await a.locator(".moment-link-draft").count()) {
    await a.screenshot({ path: "shots/moments-pro-12-link-composer.png" });
    await a.getByRole("button", { name: "发布", exact: true }).click();
    await a.waitForSelector(".modal-card", { state: "detached", timeout: 30000 });
    await a.waitForTimeout(1200);
    linkCardCreated = true;
  } else {
    warnings.push("link preview unavailable (no external network?)");
    await a.keyboard.press("Escape");
  }
} catch (error) {
  warnings.push(`link card skipped: ${error.message}`);
  await a.keyboard.press("Escape").catch(() => undefined);
}
if (linkCardCreated) {
  check(
    (await a.locator(".moment-link").count()) >= 1,
    "published link card should render in the feed",
  );
  await a.screenshot({ path: "shots/moments-pro-13-link-feed.png" });
}

// ---------- 9. 举报处置 ----------

const targetCard = su.locator(".moment-card").filter({ hasText: videoText }).first();
check((await targetCard.count()) === 1, "friend should see the video moment for reporting");
await targetCard.locator(".moment-report").click();
await su.waitForSelector(".modal-card");
await su.locator(".reason-chip", { hasText: "违法违禁品" }).click();
await su.getByRole("button", { name: "提交举报" }).click();
await su.waitForTimeout(900);
await su.screenshot({ path: "shots/moments-pro-14-reported.png" });

await admin.locator(".discover-link.admin").click();
await admin.waitForSelector('[data-testid="admin-workbench"]', { state: "visible" });
await admin.locator('[data-testid="admin-nav-reports"]').click();
await admin.waitForTimeout(800);
const reportCard = admin.locator(".moderation-card").filter({ hasText: "违法违禁品" }).first();
check((await reportCard.count()) === 1, "report should appear in the admin reports tab");
await admin.screenshot({ path: "shots/moments-pro-15-reports.png" });
await reportCard.getByRole("button", { name: "忽略" }).click();
await admin.waitForTimeout(900);
check(
  (await admin.locator(".moderation-card").filter({ hasText: "违法违禁品" }).count()) === 0,
  "ignored report should leave the queue",
);
await admin.keyboard.press("Escape");

const result = {
  base,
  stamp,
  pendingText,
  videoText,
  linkCardCreated,
  warnings,
  consoleErrors,
  errors,
};
console.log(JSON.stringify(result, null, 2));
await browser.close();
if (errors.length || consoleErrors.length) process.exitCode = 1;
