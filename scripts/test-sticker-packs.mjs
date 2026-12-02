/**
 * End-to-end regression for WeChat-style custom sticker packs:
 * create a pack from album files, manage cover/content, move singles into it,
 * change sticker settings, send from the custom pack and check mobile layout.
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8790 node scripts/test-sticker-packs.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8790";
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};
const consoleErrors = [];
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

function svgFile(name, bg, accent, glyph) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
  <rect width="512" height="512" rx="96" fill="${bg}"/>
  <circle cx="256" cy="232" r="132" fill="${accent}" opacity="0.9"/>
  <text x="256" y="294" text-anchor="middle" font-size="170" font-family="Apple Color Emoji, sans-serif">${glyph}</text>
</svg>`;
  return { name, mimeType: "image/svg+xml", buffer: Buffer.from(svg) };
}

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  // Demo account cards log in immediately; an older flow also exposes the
  // "进入泡泡" submit button if the auto-login has not navigated yet.
  await page.waitForTimeout(300);
  const enter = page.getByRole("button", { name: /进入泡泡/ });
  if (await enter.count()) {
    await enter.click().catch(() => undefined);
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
}

async function openChat(page, peerName) {
  const chatName = page.locator(".chat-name", { hasText: peerName });
  if (await chatName.isVisible().catch(() => false)) return;
  await page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first()
    .click();
  await page.waitForTimeout(800);
}

// 新版输入条把「表情包」独立按钮收进了「表情」按钮的面板里；
// 旧布局两者都在。两种布局都兼容，面板打开后切到「表情包」页。
async function openStickerPanel(page) {
  const packToggle = page.locator(
    'button[data-sticker-toggle][title="表情包"]',
  );
  if (await packToggle.isVisible().catch(() => false)) {
    await packToggle.click();
  } else {
    await page.locator('button[data-sticker-toggle][title="表情"]').click();
    await page.waitForSelector(".sticker-panel");
    await page.getByRole("tab", { name: "表情包", exact: true }).click();
  }
  await page.waitForSelector(".sticker-panel");
  await page.waitForTimeout(400);
}

async function openManager(page) {
  await openStickerPanel(page);
  await page.locator('[data-testid="sticker-manage"]').click();
  await page.waitForSelector('[data-testid="sticker-manager"]');
  await page.waitForTimeout(600);
}

const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
const page = await context.newPage();
trackErrors(page, "desktop");
await login(page, "林一");
await openChat(page, "苏晚");

await openManager(page);
check(
  (await page.locator('[data-testid="sticker-manager-home"]').count()) === 1,
  "manager should open on the home view",
);
await page.screenshot({ path: "shots/sticker-packs-01-manager-home.png" });

// 1. Create a pack from three album files.
await page.locator('[data-testid="sticker-pack-new"]').click();
await page.waitForSelector('[data-testid="sticker-manager-create"]');
await page.locator('[data-testid="sticker-pack-name"]').fill("周末猫猫");
await page.locator('[data-testid="sticker-pack-files"]').setInputFiles([
  svgFile("橘猫.svg", "#FFE4C7", "#F59E0B", "🐱"),
  svgFile("黑猫.svg", "#E0E7FF", "#6366F1", "🐈‍⬛"),
  svgFile("奶牛猫.svg", "#F1F5F9", "#334155", "😺"),
]);
await page.waitForFunction(
  () => document.querySelectorAll(".sticker-draft").length === 3,
  null,
  { timeout: 8000 },
);
await page.waitForTimeout(400);
await page.screenshot({ path: "shots/sticker-packs-02-create.png" });

// Pick the second image as the cover before uploading.
await page.locator(".sticker-draft-pick").nth(1).click();
await page.locator('[data-testid="sticker-pack-submit"]').click();
await page.waitForSelector('[data-testid="sticker-manager-pack"]', {
  timeout: 20000,
});
await page.waitForFunction(
  () => document.querySelectorAll('[data-testid="sticker-manager-pack"] .sticker-manager-cell').length >= 3,
  null,
  { timeout: 20000 },
);
await page.waitForTimeout(900);
const packName = await page.locator(".sticker-pack-hero-copy h3").innerText();
check(packName === "周末猫猫", `pack name should be 周末猫猫, got ${packName}`);
const coverBadges = await page
  .locator('[data-testid="sticker-manager-pack"] .sticker-manager-cover-badge')
  .count();
check(coverBadges === 1, `pack should show one cover badge, got ${coverBadges}`);
await page.screenshot({ path: "shots/sticker-packs-03-pack-detail.png" });

// 2. Add a fourth sticker to the existing pack.
await page.locator('[data-testid="sticker-pack-add-input"]').setInputFiles([
  svgFile("三花.svg", "#FCE7F3", "#DB2777", "🐈"),
]);
await page.waitForFunction(
  () => document.querySelectorAll('[data-testid="sticker-manager-pack"] .sticker-manager-cell').length >= 4,
  null,
  { timeout: 20000 },
);
await page.waitForTimeout(700);
const packStickerCount = await page
  .locator('[data-testid="sticker-manager-pack"] .sticker-manager-cell')
  .count();
check(packStickerCount === 4, `pack should contain 4 stickers, got ${packStickerCount}`);

// 3. Change the cover to another sticker.
await page.locator('[data-testid="sticker-manager-pack"] .sticker-manager-cell').last().click();
await page.getByRole("button", { name: "设为封面" }).click();
await page.waitForTimeout(900);
const coverAfter = await page
  .locator('[data-testid="sticker-manager-pack"] .sticker-manager-cell.is-selected')
  .count();
check(coverAfter === 0, "selection should clear after setting the cover");

// 4. Add a single sticker and move it into the pack with the batch action.
await page.getByRole("button", { name: "全部表情" }).click();
await page.waitForSelector('[data-testid="sticker-manager-home"]');
await page.locator('[data-testid="sticker-single-input"]').setInputFiles([
  svgFile("单张.svg", "#DCFCE7", "#16A34A", "🌿"),
]);
await page.waitForFunction(
  () => document.querySelectorAll('[data-testid="sticker-manager-home"] .sticker-manager-cell').length >= 1,
  null,
  { timeout: 20000 },
);
await page.waitForTimeout(800);
await page.locator('[data-testid="sticker-manager-home"] .sticker-manager-cell').first().click();
await page.locator(".sticker-move-select select").selectOption({ label: "周末猫猫" });
await page.waitForTimeout(1200);
const singlesAfterMove = await page
  .locator('[data-testid="sticker-manager-home"] .sticker-manager-cell')
  .count();
check(singlesAfterMove === 0, `single grid should be empty after moving into pack, got ${singlesAfterMove}`);

// 5. Settings: keep the panel open after sending and hide recents.
await page.locator('[data-testid="sticker-manager-settings-link"]').click();
await page.waitForSelector('[data-testid="sticker-manager-settings"]');
await page.locator('[data-testid="sticker-setting-autoclose"]').click();
await page.waitForTimeout(800);
const autoCloseChecked = await page
  .locator('[data-testid="sticker-setting-autoclose"]')
  .getAttribute("aria-checked");
check(autoCloseChecked === "false", "auto-close setting should be off");
await page.screenshot({ path: "shots/sticker-packs-04-settings.png" });
await page.locator(".modal-card .modal-head button[aria-label='关闭']").click();
await page.waitForTimeout(500);

// 6. The custom pack appears in the chat picker and sends while keeping the panel open.
await openStickerPanel(page);
await page.waitForSelector(".sticker-panel");
await page.waitForTimeout(1000);
const customChip = page.locator('[data-testid^="sticker-chip-spk_"]').first();
check((await customChip.count()) === 1, "custom pack chip should appear in picker");
await customChip.click();
await page.waitForTimeout(600);
const pickerPackCells = await page
  .locator(".sticker-panel .sticker-cell")
  .count();
check(pickerPackCells >= 5, `picker should show all 5 pack stickers, got ${pickerPackCells}`);
await page.screenshot({ path: "shots/sticker-packs-05-picker-pack.png" });
const messagesBefore = await page.locator(".chat .sticker-image").count();
await page.locator(".sticker-panel .sticker-cell-button").first().click();
await page.waitForTimeout(1200);
const messagesAfter = await page.locator(".chat .sticker-image").count();
check(
  messagesAfter === messagesBefore + 1,
  `sending from custom pack should add a message (before ${messagesBefore}, after ${messagesAfter})`,
);
check(
  (await page.locator(".sticker-panel").count()) === 1,
  "sticker panel should stay open when auto-close is off",
);
await page.screenshot({ path: "shots/sticker-packs-06-sent-open-panel.png" });

// 7. Re-enable auto-close and confirm the panel closes after one tap.
await page.locator('[data-testid="sticker-manage"]').click();
await page.waitForSelector('[data-testid="sticker-manager"]');
await page.locator('[data-testid="sticker-manager-settings-link"]').click();
await page.waitForSelector('[data-testid="sticker-manager-settings"]');
await page.locator('[data-testid="sticker-setting-autoclose"]').click();
await page.waitForTimeout(700);
await page.locator(".modal-card .modal-head button[aria-label='关闭']").click();
await page.waitForTimeout(500);
await openStickerPanel(page);
await page.waitForSelector(".sticker-panel");
await page.waitForTimeout(800);
await page.locator('[data-testid^="sticker-chip-spk_"]').first().click();
await page.waitForTimeout(300);
await page.locator(".sticker-panel .sticker-cell-button").first().click();
await page.waitForTimeout(800);
check(
  (await page.locator(".sticker-panel").count()) === 0,
  "sticker panel should close when auto-close is on",
);

// 8. The stored pack/settings are visible through the API too.
const apiState = await page.evaluate(async () => {
  const token = localStorage.getItem("paopao_token");
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const [packs, stickers, settings] = await Promise.all([
    fetch("/api/sticker-packs", { headers }).then((response) => response.json()),
    fetch("/api/stickers", { headers }).then((response) => response.json()),
    fetch("/api/sticker-settings", { headers }).then((response) => response.json()),
  ]);
  return {
    packCount: packs.packs?.length ?? 0,
    packStickerCount: (stickers.stickers ?? []).filter((item) => item.packId)
      .length,
    settings: settings.settings,
  };
});
check(apiState.packCount === 1, "API should report one custom pack");
check(apiState.packStickerCount === 5, "API should report 5 pack stickers");
check(apiState.settings.autoCloseAfterSend === true, "auto-close should be on");

// 9. Mobile layout: manager, create and settings must fit 390px.
const mobileContext = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const mobile = await mobileContext.newPage();
trackErrors(mobile, "mobile");
await login(mobile, "林一");
await openChat(mobile, "苏晚");
await openManager(mobile);
const mobileOverflow = await mobile.evaluate(
  () => document.documentElement.scrollWidth - window.innerWidth,
);
check(mobileOverflow <= 1, `mobile manager should not overflow, got ${mobileOverflow}`);
await mobile.screenshot({ path: "shots/sticker-packs-07-mobile-manager.png" });
await mobile.locator('[data-testid="sticker-pack-new"]').click();
await mobile.waitForSelector('[data-testid="sticker-manager-create"]');
await mobile.screenshot({ path: "shots/sticker-packs-08-mobile-create.png" });
const mobileCreateOverflow = await mobile.evaluate(
  () => document.documentElement.scrollWidth - window.innerWidth,
);
check(
  mobileCreateOverflow <= 1,
  `mobile create view should not overflow, got ${mobileCreateOverflow}`,
);
await mobile.locator(".modal-card .modal-head button[aria-label='关闭']").click();
await mobile.waitForTimeout(400);

const result = {
  base,
  packName,
  coverBadges,
  packStickerCount,
  pickerPackCells,
  messages: { before: messagesBefore, after: messagesAfter },
  apiState,
  overflow: { manager: mobileOverflow, create: mobileCreateOverflow },
  consoleErrors,
  errors,
};
console.log(JSON.stringify(result, null, 2));
await browser.close();
if (errors.length || consoleErrors.length) process.exitCode = 1;
