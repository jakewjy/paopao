/**
 * 朋友圈音乐卡片端到端测试：
 * 发布框选歌 → 搜索 → 生成草稿 → 发布 → 信息流卡片 → 听歌面板（官方跳转）→
 * 演示音源播放 → 移动端选歌与卡片。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-music.mjs
 *   BASE_URL=http://127.0.0.1:8899 node scripts/test-music.mjs
 *
 * 建议用独立端口和独立数据库跑，避免测试动态留在演示库里：
 *   PORT=8899 DB_PATH="$PWD/.data/music-test.db" STATIC_DIR="$PWD/dist" node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const stamp = Date.now().toString().slice(-6);
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
const consoleErrors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};
const trackErrors = (page, label) => {
  page.on("pageerror", (error) =>
    consoleErrors.push(`${label} pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${label} console: ${message.text()}`);
    }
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

async function openMoments(page) {
  const discover = page.locator('.discover-link[aria-label="打开朋友圈"]').first();
  if ((await discover.count()) && (await discover.isVisible())) {
    await discover.click();
  } else {
    // 移动端：底部「发现」页签 → 朋友圈入口。
    await page.getByRole("button", { name: /^发现/ }).first().click();
    await page.waitForTimeout(500);
    await page
      .locator('.discover-link[aria-label="打开朋友圈"]')
      .first()
      .waitFor({ state: "visible", timeout: 8000 });
    await page.locator('.discover-link[aria-label="打开朋友圈"]').first().click();
  }
  await page.waitForSelector(".moments-view", { timeout: 10000 });
  await page.waitForTimeout(1000);
}

async function openMusicPicker(page) {
  await page.locator(".moments-publish").click();
  await page.waitForSelector(".modal-card", { timeout: 8000 });
  await page.waitForTimeout(400);
  await page.locator('[data-testid="moment-music-entry"]').click();
  await page.waitForSelector('[data-testid="music-picker"]', { timeout: 8000 });
  await page.waitForTimeout(500);
}

async function pickSong(page, query, expected) {
  const input = page.locator('[data-testid="music-search-input"]');
  await input.fill(query);
  await page.waitForTimeout(500);
  const row = page
    .locator('[data-testid="music-pick-row"]')
    .filter({ hasText: expected })
    .first();
  await row.waitFor({ state: "visible", timeout: 8000 });
  await row.click();
  await page.waitForSelector('[data-testid="music-picker"]', { state: "detached", timeout: 8000 });
  await page.waitForTimeout(300);
}

async function publishAndFindCard(page, content, title) {
  await page.locator(".moment-compose-field textarea").fill(content);
  await page.waitForTimeout(250);
  await page.getByRole("button", { name: "发布", exact: true }).click();
  await page.waitForSelector(".modal-card", { state: "detached", timeout: 30000 });
  await page.waitForTimeout(1500);
  const card = page.locator(".moment-card").filter({ hasText: content }).first();
  await card.waitFor({ state: "visible", timeout: 15000 });
  const musicCard = card.locator('[data-testid="moment-music"]');
  await musicCard.waitFor({ state: "visible", timeout: 10000 });
  return { card, musicCard, title };
}

async function closeModal(page) {
  const close = page.locator('.modal-card button[aria-label="关闭"]').first();
  if ((await close.count()) === 0) return;
  await close.click();
  await page.waitForSelector(".modal-card", { state: "detached", timeout: 8000 });
  await page.waitForTimeout(300);
}

// ---------- 桌面：选歌 → 发布 → 卡片 → 官方跳转面板 ----------

const contextA = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const a = await contextA.newPage();
trackErrors(a, "林一");
await login(a, "林一");
await openMoments(a);

await a.locator(".moments-publish").click();
await a.waitForSelector(".modal-card", { timeout: 8000 });
await a.waitForTimeout(500);
check(
  (await a.locator('[data-testid="moment-music-entry"]').count()) === 1,
  "composer should expose a music entry",
);
await a.screenshot({ path: "shots/music-01-composer-entry.png" });

await a.locator('[data-testid="moment-music-entry"]').click();
await a.waitForSelector('[data-testid="music-picker"]', { timeout: 8000 });
await a.waitForTimeout(600);
const pickerRows = await a.locator('[data-testid="music-pick-row"]').count();
check(pickerRows >= 80, `music picker should list the whole catalog, got ${pickerRows} rows`);
const coverInfo = await a
  .locator('[data-testid="music-pick-row"] .album-art')
  .evaluateAll((elements) =>
    elements.map((element) => {
      const img = element.querySelector("img");
      return {
        seed: element.getAttribute("data-cover-seed") ?? "",
        kind: element.getAttribute("data-cover-kind") ?? "",
        svg: Boolean(element.querySelector("svg")),
        img: img
          ? { src: img.currentSrc || img.src, width: img.naturalWidth }
          : null,
      };
    }),
  );
check(coverInfo.length === pickerRows, "every picker row should render an album cover");
check(
  coverInfo.every((item) => item.svg || item.img),
  "every row should render a platform image or generated artwork",
);
const platformRows = coverInfo.filter((item) => item.kind === "platform");
const loadedCovers = coverInfo.filter((item) => item.img && item.img.width > 100);
check(
  platformRows.length >= 85,
  `expected platform album covers in the picker, got ${platformRows.length}`,
);
check(
  loadedCovers.length >= 10,
  `visible covers should actually load, got ${loadedCovers.length}`,
);
check(
  /gtimg\.cn\/music\/photo_new/.test(coverInfo[0].img?.src ?? ""),
  `first row should use the official cover CDN, got ${coverInfo[0].img?.src}`,
);
check(
  new Set(coverInfo.map((item) => item.seed)).size >= 10,
  `each song should get its own cover, got ${new Set(coverInfo.map((item) => item.seed)).size} distinct seeds`,
);
const pickerText = await a.locator('[data-testid="music-picker"]').textContent();
check(pickerText?.includes("晴天"), "picker should include 晴天");
check(pickerText?.includes("泡泡演示"), "picker should mark demo tracks");
await a.screenshot({ path: "shots/music-02-picker.png" });

// 平台筛选：三首演示音源，切回「全部」再搜歌手。
await a.locator('[data-testid="music-filter-demo"]').click();
await a.waitForTimeout(400);
const demoRows = await a.locator('[data-testid="music-pick-row"]').count();
check(demoRows === 3, `demo filter should show 3 tracks, got ${demoRows}`);
const demoNames = await a
  .locator('[data-testid="music-pick-row"] .music-pick-source')
  .allTextContents();
check(
  demoNames.every((name) => name.includes("泡泡演示")),
  "demo filter should only show demo tracks",
);
await a.locator('[data-testid="music-filter-all"]').click();
await a.waitForTimeout(300);

const searchInput = a.locator('[data-testid="music-search-input"]');
// 网易云封面兜底：消愁在 QQ 没有专辑 mid，应该走 music.126.net。
await searchInput.fill("消愁");
await a.waitForTimeout(600);
const xiaochouRow = a
  .locator('[data-testid="music-pick-row"]')
  .filter({ hasText: "消愁" })
  .first();
const xiaochouCover = xiaochouRow.locator(".album-art");
check(
  (await xiaochouCover.getAttribute("data-cover-kind")) === "platform",
  "消愁 should fall back to the NetEase platform cover",
);
const xiaochouLoaded = await xiaochouRow
  .locator(".album-art-img")
  .evaluate((img) => img.complete && img.naturalWidth > 0)
  .catch(() => false);
check(xiaochouLoaded, "消愁 NetEase cover should load");
const xiaochouSrc = (await xiaochouRow.locator(".album-art-img").getAttribute("src")) ?? "";
check(
  xiaochouSrc.includes("music.126.net"),
  `消愁 cover should use the NetEase CDN, got ${xiaochouSrc}`,
);

await searchInput.fill("周杰伦");
await a.waitForTimeout(600);
const filteredRows = await a.locator('[data-testid="music-pick-row"]').count();
check(filteredRows >= 3, `search by artist should find 3 songs, got ${filteredRows}`);
await a.screenshot({ path: "shots/music-03-picker-search.png" });

await a.locator('[data-testid="music-pick-row"]').first().click();
await a.waitForSelector('[data-testid="music-picker"]', { state: "detached", timeout: 8000 });
await a.waitForTimeout(400);
const draftText = await a.locator('[data-testid="moment-music-draft"]').textContent();
check(draftText?.includes("晴天"), "composer draft should show the picked song");
check(draftText?.includes("周杰伦"), "composer draft should show the artist");
check((await draftText?.includes("QQ音乐")) ?? false, "composer draft should show the source");
await a.locator(".moment-compose-field textarea").fill(`最近一直在单曲循环 ${stamp}`);
await a.waitForTimeout(300);
await a.screenshot({ path: "shots/music-04-composer-draft.png" });

const qingtianText = `最近一直在单曲循环 ${stamp}`;
await a.getByRole("button", { name: "发布", exact: true }).click();
await a.waitForSelector(".modal-card", { state: "detached", timeout: 30000 });
await a.waitForTimeout(1600);
const qingtianCard = a.locator(".moment-card").filter({ hasText: qingtianText }).first();
await qingtianCard.waitFor({ state: "visible", timeout: 15000 });
const qingtianMusic = qingtianCard.locator('[data-testid="moment-music"]');
await qingtianMusic.waitFor({ state: "visible", timeout: 10000 });
const qingtianCardText = await qingtianMusic.textContent();
check(qingtianCardText?.includes("晴天"), "feed card should show the song title");
check(qingtianCardText?.includes("周杰伦"), "feed card should show the artist");
check(qingtianCardText?.includes("QQ音乐"), "feed card should show the platform badge");
const feedCoverLoaded = await qingtianMusic
  .locator(".album-art-img")
  .evaluate((img) => img.complete && img.naturalWidth > 0);
check(feedCoverLoaded, "feed card should render the official album cover image");
await a.screenshot({ path: "shots/music-05-feed-card.png" });

await qingtianMusic.click();
await a.waitForSelector('[data-testid="music-player"]', { timeout: 8000 });
await a.waitForTimeout(500);
check(
  (await a.locator('[data-testid="music-player-audio"]').count()) === 0,
  "copyrighted song should not expose an in-app audio source",
);
const openLink = a.locator(".music-open-link");
check((await openLink.count()) === 1, "player should offer an official-platform link");
const href = (await openLink.getAttribute("href")) ?? "";
check(href.startsWith("https://y.qq.com/"), `official link should point at QQ music, got ${href}`);
const playerText = await a.locator('[data-testid="music-player"]').textContent();
check(playerText?.includes("版权"), "player should explain the copyright boundary");
const playerCoverLoaded = await a
  .locator('[data-testid="music-player"] .album-art.xl img')
  .evaluate((img) => img.complete && img.naturalWidth > 0);
check(playerCoverLoaded, "player should show the official album cover at large size");
const officialPlayer = a.locator('[data-testid="music-official-player"]');
check(
  (await officialPlayer.count()) === 1,
  "player should embed the official QQ music widget when a songid exists",
);
const officialSrc = (await officialPlayer.getAttribute("src")) ?? "";
check(
  officialSrc.includes("songid=97773"),
  `official widget should use the verified songid, got ${officialSrc}`,
);
const officialFrameText = await a
  .frameLocator('[data-testid="music-official-player"]')
  .locator("body")
  .innerText({ timeout: 20000 })
  .catch(() => "");
check(
  officialFrameText.includes("晴天"),
  `official widget should render the song title, got: ${officialFrameText.slice(0, 80)}`,
);
await a.waitForTimeout(700);
await a.screenshot({ path: "shots/music-06-player-platform.png" });
await closeModal(a);

// ---------- 桌面：演示音源可以真的播放 ----------

await openMusicPicker(a);
await pickSong(a, "夏日气泡", "夏日气泡");
const demoDraft = await a.locator('[data-testid="moment-music-draft"]').textContent();
check(demoDraft?.includes("泡泡演示"), "demo track should be labelled as 泡泡演示");
const demoText = `这段演示音源能播 ${stamp}`;
await publishAndFindCard(a, demoText, "夏日气泡");
await a.locator(".moment-card").filter({ hasText: demoText }).first()
  .locator('[data-testid="moment-music"]')
  .click();
await a.waitForSelector('[data-testid="music-player-audio"]', { timeout: 8000 });
await a.waitForFunction(
  () => {
    const audio = document.querySelector('[data-testid="music-player-audio"]');
    return Boolean(audio && audio.readyState >= 1);
  },
  null,
  { timeout: 15000 },
);
const audioInfo = await a.evaluate(() => {
  const audio = document.querySelector('[data-testid="music-player-audio"]');
  if (!audio) return null;
  return {
    duration: Number(audio.duration),
    readyState: audio.readyState,
    src: audio.getAttribute("src"),
  };
});
check(Boolean(audioInfo), "demo player should render an <audio> element");
check(
  Boolean(audioInfo && audioInfo.duration > 10 && audioInfo.duration < 30),
  `demo audio duration should be ~20s, got ${audioInfo?.duration}`,
);
check(
  audioInfo?.src === "/api/music/demo/summer.wav",
  `demo audio should use the local demo source, got ${audioInfo?.src}`,
);
const demoPlayerText = await a.locator('[data-testid="music-player"]').textContent();
check(demoPlayerText?.includes("演示音源"), "player should explain the demo source");
// 等 Modal 的展开动画结束再截图，否则会拍到透明的中间态。
await a.waitForTimeout(900);
await a.screenshot({ path: "shots/music-07-player-demo.png" });
await closeModal(a);

// ---------- 移动端：选歌、发布、卡片 ----------

const contextB = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const b = await contextB.newPage();
trackErrors(b, "陈默手机");
await login(b, "陈默");
await openMoments(b);
await b.locator(".moments-publish").click();
await b.waitForSelector(".modal-card", { timeout: 8000 });
await b.waitForTimeout(500);
await b.screenshot({ path: "shots/music-08-mobile-composer.png" });
await b.locator('[data-testid="moment-music-entry"]').click();
await b.waitForSelector('[data-testid="music-picker"]', { timeout: 8000 });
await b.waitForTimeout(600);
await b.screenshot({ path: "shots/music-09-mobile-picker.png" });
await pickSong(b, "演示", "晚风信号");
const mobileText = `手机上也分享一首 ${stamp}`;
await b.locator(".moment-compose-field textarea").fill(mobileText);
await b.waitForTimeout(250);
await b.getByRole("button", { name: "发布", exact: true }).click();
await b.waitForSelector(".modal-card", { state: "detached", timeout: 30000 });
await b.waitForTimeout(1500);
const mobileCard = b.locator(".moment-card").filter({ hasText: mobileText }).first();
await mobileCard.waitFor({ state: "visible", timeout: 15000 });
const mobileMusic = mobileCard.locator('[data-testid="moment-music"]');
await mobileMusic.waitFor({ state: "visible", timeout: 10000 });
const mobileTextContent = await mobileMusic.textContent();
check(mobileTextContent?.includes("晚风信号"), "mobile card should show the song");
await b.screenshot({ path: "shots/music-10-mobile-feed.png" });
await mobileMusic.click();
await b.waitForSelector('[data-testid="music-player"]', { timeout: 8000 });
await b.waitForTimeout(500);
check(
  (await b.locator('[data-testid="music-player-audio"]').count()) === 1,
  "mobile demo track should be playable",
);
await b.screenshot({ path: "shots/music-11-mobile-player.png" });

const result = {
  base,
  pickerRows,
  filteredRows,
  qingtianHref: href,
  demoAudio: audioInfo,
  consoleErrors,
  errors,
};
console.log(JSON.stringify(result, null, 2));
await browser.close();
if (errors.length || consoleErrors.length) process.exitCode = 1;
