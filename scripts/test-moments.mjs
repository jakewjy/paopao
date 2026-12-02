/**
 * 朋友圈端到端测试：
 * 入口红点 → 发布文字/图片/位置 → 好友实时收到 → 点赞评论双向同步 →
 * 删除动态实时消失 → 非好友看不到 → 移动端发布。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-moments.mjs
 *   BASE_URL=http://127.0.0.1:8787 node scripts/test-moments.mjs
 *
 * 建议用独立端口和独立数据库跑，避免测试动态留在演示库里：
 *   PORT=8899 DB_PATH="$PWD/.data/moments-test.db" node server/src/index.ts
 */
import zlib from "node:zlib";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const stamp = Date.now().toString().slice(-6);
const postText = `周末去了山里，云海翻得像海 ${stamp}`;
await mkdir("shots", { recursive: true });

// ---------- 生成测试图片（不依赖仓库里的二进制素材） ----------

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/** 一张 900×700 的渐变“照片”，带一个柔光圆和底部色块，用来验证图片网格。 */
function makePhotoPng(baseColor) {
  const width = 900;
  const height = 700;
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  const cx = width * 0.34;
  const cy = height * 0.42;
  const radius = height * 0.16;
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const t = y / height;
      const u = x / width;
      const light = 0.48 + 0.5 * (1 - t) + 0.1 * u;
      let r = baseColor[0] * light;
      let g = baseColor[1] * light;
      let b = baseColor[2] * light;
      const distance = Math.hypot(x - cx, y - cy);
      if (distance < radius) {
        const k = 0.55 * (1 - distance / radius);
        r = r * (1 - k) + 255 * k;
        g = g * (1 - k) + 255 * k;
        b = b * (1 - k) + 255 * k;
      }
      const offset = row + 1 + x * 3;
      raw[offset] = Math.max(0, Math.min(255, Math.round(r)));
      raw[offset + 1] = Math.max(0, Math.min(255, Math.round(g)));
      raw[offset + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const photos = [
  { name: "photo-1.png", mimeType: "image/png", buffer: makePhotoPng([236, 120, 140]) },
  { name: "photo-2.png", mimeType: "image/png", buffer: makePhotoPng([90, 120, 160]) },
  { name: "photo-3.png", mimeType: "image/png", buffer: makePhotoPng([210, 160, 90]) },
];

// ---------- 测试脚手架 ----------

const browser = await chromium.launch({ headless: true });
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};
const consoleErrors = [];
const trackErrors = (page, label) => {
  page.on("pageerror", (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${label} console: ${message.text()}`);
  });
};

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  // 演示账号点一下直接进入；如果这版还没接一键登录，再点提交按钮。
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
}

/** 用接口登录一个随机新账号，再刷新页面；用来验证“非好友看不到朋友圈”。 */
async function loginFreshAccount(page) {
  const phone = `139${String(Date.now()).slice(-8)}`;
  const password = "paopao-moments-test";
  await page.goto(base, { waitUntil: "domcontentloaded" });
  // 这版注册需要密码；注册成功会直接返回 token。
  const ok = await page.evaluate(async ({ phone, password }) => {
    if (!localStorage.getItem("paopao_token")) {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, password, name: "新朋友" }),
      });
      if (!response.ok) return false;
      const data = await response.json();
      localStorage.setItem("paopao_token", data.token);
    }
    return true;
  }, { phone, password });
  check(ok, "fresh account should be able to register");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(800);
}

async function openMoments(page) {
  // 手机单栏的发现入口在底部标签栏「发现」页；桌面双栏是侧栏竖排入口。
  const discoverTab = page.locator('.sidebar-tab[data-tab="discover"]');
  if ((await discoverTab.count()) > 0 && (await discoverTab.isVisible())) {
    await discoverTab.click();
    await page.waitForTimeout(300);
  }
  await page.locator(".discover-link").first().click();
  await page.waitForSelector(".moments-view", { timeout: 10000 });
  await page.waitForTimeout(1200);
}

// ---------- 1. 林一登录，入口显示新动态红点 ----------

const contextA = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const a = await contextA.newPage();
trackErrors(a, "林一");
await login(a, "林一");

const unseen = await a.evaluate(async () => {
  const token = localStorage.getItem("paopao_token");
  const response = await fetch("/api/bootstrap", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json();
  return data.moments?.unseenCount ?? 0;
});
if (unseen > 0) {
  const badgeText = await a.locator(".discover-badge").textContent();
  check(Number(badgeText) === unseen, `sidebar badge should show ${unseen} unseen moments, got ${badgeText}`);
} else {
  check((await a.locator(".discover-badge").count()) === 0, "badge should be hidden when there is nothing new");
}
await a.screenshot({ path: "shots/moments-01-sidebar-entry.png" });

// ---------- 2. 打开朋友圈，红点清零，看到好友的种子动态 ----------

await openMoments(a);
check((await a.locator(".discover-badge").count()) === 0, "opening moments should clear the unread badge");
const seedCards = await a.locator(".moment-card").count();
check(seedCards >= 3, `expected seeded friend moments, got ${seedCards}`);
await a.screenshot({ path: "shots/moments-02-feed.png" });

// ---------- 3. 苏晚先登录（聊天页），记录红点基线 ----------

const contextB = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const b = await contextB.newPage();
trackErrors(b, "苏晚");
await login(b, "苏晚");
const badgeBefore = await b.locator(".discover-badge").count()
  ? Number(await b.locator(".discover-badge").textContent())
  : 0;

// ---------- 4. 发布文字 + 3 张图片 + 位置 ----------

await a.locator(".moments-publish").click();
await a.waitForSelector(".modal-card", { timeout: 8000 });
await a.locator(".moment-compose-field textarea").fill(
  `${postText}\n下次带你一起。`,
);
await a.locator(".moment-compose-location input").fill("莫干山 · 云上草原");
await a.getByTestId("moment-file-input").setInputFiles(photos);
await a.waitForFunction(
  () => document.querySelectorAll(".moment-compose-tile").length === 3,
  null,
  { timeout: 15000 },
);
await a.waitForTimeout(600);
await a.screenshot({ path: "shots/moments-03-composer.png" });
await a.getByRole("button", { name: "发布", exact: true }).click();
await a.waitForSelector(".modal-card", { state: "detached", timeout: 30000 });
await a.waitForTimeout(1800);

const myCard = a.locator(".moment-card").filter({ hasText: postText }).first();
const momentId = await myCard.getAttribute("data-moment-id");
check(Boolean(momentId), "published moment should appear at the top of the feed");
check((await myCard.locator(".moment-photo").count()) === 3, "published moment should show 3 photos");
check((await myCard.locator(".moment-location").textContent())?.includes("莫干山"), "location should render");
await myCard.locator(".moment-photo img").first().waitFor({ state: "visible", timeout: 10000 });
const photoLoaded = await myCard
  .locator(".moment-photo img")
  .first()
  .evaluate((img) => img.naturalWidth > 0);
check(photoLoaded, "moment photo should load with auth token");
await a.screenshot({ path: "shots/moments-04-published.png" });

// ---------- 5. 苏晚实时收到红点，打开后能看到 3 张图 ----------

await b.waitForFunction(
  (before) => {
    const badge = document.querySelector(".discover-badge");
    return badge ? Number(badge.textContent) > before : false;
  },
  badgeBefore,
  { timeout: 10000 },
);
const badgeAfter = Number(await b.locator(".discover-badge").textContent());
check(badgeAfter > badgeBefore, `friend badge should grow in realtime (${badgeBefore} → ${badgeAfter})`);
await b.screenshot({ path: "shots/moments-05-friend-badge.png" });

await openMoments(b);
const friendCard = b.locator(".moment-card").filter({ hasText: postText }).first();
check((await friendCard.count()) === 1, "friend should see the new moment");
check((await friendCard.locator(".moment-photo").count()) === 3, "friend should see all 3 photos");
await friendCard.locator(".moment-photo img").first().waitFor({ state: "visible", timeout: 10000 });
const friendPhotoLoaded = await friendCard
  .locator(".moment-photo img")
  .first()
  .evaluate((img) => img.naturalWidth > 0);
check(friendPhotoLoaded, "friend should be able to load the photo");
await b.screenshot({ path: "shots/moments-06-friend-feed.png" });

// ---------- 6. 好友点赞 + 评论，作者实时收到 ----------

await friendCard.locator(".moment-like").click();
await b.waitForFunction(
  (text) => {
    const card = [...document.querySelectorAll(".moment-card")].find((item) =>
      item.textContent?.includes(text),
    );
    return Boolean(card?.querySelector(".moment-like.liked"));
  },
  postText,
  { timeout: 8000 },
);
await friendCard.locator(".moment-action").filter({ hasText: "评论" }).click();
await friendCard.locator(".moment-comment-form input").fill("也太好看了，下次带我");
await friendCard.locator(".moment-comment-send").click();
await b.waitForFunction(
  (text) => {
    const card = [...document.querySelectorAll(".moment-card")].find((item) =>
      item.textContent?.includes(text),
    );
    return Boolean(card?.textContent?.includes("也太好看了"));
  },
  postText,
  { timeout: 8000 },
);
await b.screenshot({ path: "shots/moments-07-friend-interaction.png" });

await a.waitForFunction(
  () => document.querySelector(".toast")?.textContent?.includes("评论了你的动态"),
  null,
  { timeout: 10000 },
);
const ownerCard = a.locator(".moment-card").filter({ hasText: postText }).first();
await a.waitForFunction(
  (text) => {
    const card = [...document.querySelectorAll(".moment-card")].find((item) =>
      item.textContent?.includes(text),
    );
    return Boolean(card?.textContent?.includes("苏晚") && card?.textContent?.includes("也太好看了"));
  },
  postText,
  { timeout: 10000 },
);
check((await ownerCard.locator(".moment-like.liked").count()) === 0, "author should not be marked as liking their own post");
await a.screenshot({ path: "shots/moments-08-owner-updated.png" });

// ---------- 7. 作者删除动态，好友实时消失 ----------

a.once("dialog", (dialog) => dialog.accept());
await ownerCard.locator(".moment-delete").click();
await a.waitForSelector(`[data-moment-id="${momentId}"]`, { state: "detached", timeout: 10000 });
await b.waitForSelector(`[data-moment-id="${momentId}"]`, { state: "detached", timeout: 10000 });
check(true, "deleted moment should disappear for both author and friend");
await b.screenshot({ path: "shots/moments-09-after-delete.png" });

// ---------- 8. 非好友看不到朋友圈内容 ----------

const contextD = await browser.newContext({
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
});
const d = await contextD.newPage();
trackErrors(d, "陌生人");
await loginFreshAccount(d);
await openMoments(d);
check((await d.locator(".moment-card").count()) === 0, "stranger's feed should be empty");
check((await d.locator(".moments-empty").count()) === 1, "stranger should see the empty state");
await d.screenshot({ path: "shots/moments-10-stranger-empty.png" });

// ---------- 9. 移动端入口、浏览与发布 ----------

const contextC = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const c = await contextC.newPage();
trackErrors(c, "陈默手机");
await login(c, "陈默");
await c.screenshot({ path: "shots/moments-11-mobile-entry.png" });
await openMoments(c);
check((await c.locator(".moments-view").isVisible()), "moments view should open on mobile");
check((await c.locator(".moment-card").count()) > 0, "mobile feed should show friend moments");
await c.screenshot({ path: "shots/moments-12-mobile-feed.png" });

const mobileText = `今天球场三缺一 ${stamp}`;
await c.locator(".moments-publish").click();
await c.waitForSelector(".modal-card", { timeout: 8000 });
await c.locator(".moment-compose-field textarea").fill(mobileText);
await c.waitForTimeout(300);
await c.screenshot({ path: "shots/moments-13-mobile-composer.png" });
await c.getByRole("button", { name: "发布", exact: true }).click();
await c.waitForSelector(".modal-card", { state: "detached", timeout: 20000 });
await c.waitForTimeout(1200);
const mobileCard = c.locator(".moment-card").filter({ hasText: mobileText }).first();
check((await mobileCard.count()) === 1, "mobile publish should appear in the feed");
await c.screenshot({ path: "shots/moments-14-mobile-published.png" });

// 返回聊天后聊天区仍可用
await c.locator(".moments-back").click();
await c.waitForTimeout(500);
check((await c.locator(".moments-view").count()) === 0, "back button should leave the moments view");
await c.screenshot({ path: "shots/moments-15-mobile-back.png" });

const result = {
  base,
  postText,
  momentId,
  unseenAtStart: unseen,
  seedCards,
  badge: { before: badgeBefore, after: badgeAfter },
  photos: photos.length,
  consoleErrors,
  errors,
};
console.log(JSON.stringify(result, null, 2));
await browser.close();
if (errors.length || consoleErrors.length) process.exitCode = 1;
