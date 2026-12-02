/**
 * 贴纸 / 图片 / 文件气泡「边框」回归测试。
 *
 * 背景（2026-11-11）：毛玻璃主题下，自己的贴纸四角露出一圈深蓝色渐变描边
 * （亮色模式下看起来像黑框）。根因是主题层「自己的气泡」规则特异性高于
 * `.message-bubble.media-bubble { background: transparent }`，把气泡底色画到了
 * 22% 圆角的贴纸卡片后面。修复见 app/src/styles.css 里的 `.message-bubble.media-bubble`
 * 高优先级复位。
 *
 * 本脚本逐主题 / 逐气泡材质 / 逐深浅色检查：
 *   - 自己的贴纸（媒体气泡）必须是完全透明：无背景、无背景图、无阴影；
 *   - 对方的贴纸气泡同样必须透明；
 *   - 图片 / 文件消息（同为媒体气泡）必须透明；
 *   - 语音气泡（.bubble-art 媒体气泡）的材质必须保留，不能被复位误伤。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-sticker-frame.mjs
 *   BASE_URL=http://127.0.0.1:8790 node scripts/test-sticker-frame.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
await mkdir("shots", { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(`assert: ${message}`);
};

const THEMES = ["default", "glass", "paper", "mint", "sakura", "sunset", "mono", "midnight"];
const SKINS = ["classic", "metal"];

function trackErrors(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
}

async function login(page, name) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForTimeout(300);
  const enter = page.getByRole("button", { name: /进入泡泡/ });
  if (await enter.count()) await enter.click().catch(() => undefined);
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(900);
}

async function openChat(page, peerName) {
  const named = page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peerName }) })
    .first();
  // 演示账号的会话列表可能被别的测试改过：找不到指定的人就退回到第一个单聊。
  const target = (await named.count()) ? named : page.locator(".conversation").first();
  await target.click();
  await page.waitForTimeout(800);
}

async function ensureStickerMessage(page) {
  if ((await page.locator(".chat .chat-sticker, .chat .sticker-image").count()) > 0) return;
  await page.locator('button[data-sticker-toggle]').first().click();
  await page.waitForSelector(".sticker-panel", { timeout: 8000 });
  await page.waitForTimeout(700);
  const packTab = page.getByRole("tab", { name: "表情包", exact: true });
  if (await packTab.count()) await packTab.click().catch(() => undefined);
  await page.waitForTimeout(400);
  const chip = page.locator(".sticker-panel .sticker-chip").filter({ hasText: "日常小事" }).first();
  if (await chip.count()) await chip.click();
  await page.waitForTimeout(400);
  await page.locator(".sticker-panel .sticker-cell-button").first().click();
  await page.waitForTimeout(1600);
}

const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
  colorScheme: "light",
});
const page = await context.newPage();
trackErrors(page, "贴纸气泡");
await login(page, "林一");
await openChat(page, "苏晚");
await ensureStickerMessage(page);
check((await page.locator(".chat .chat-sticker, .chat .sticker-image").count()) > 0, "聊天里应至少有一个表情消息");

// 真实贴纸气泡 + 合成气泡（图片 / 文件 / 对方贴纸 / 语音）逐个主题检查。
const matrix = await page.evaluate(
  ({ themes, skins }) => {
    const root = document.documentElement;
    const rows = Array.from(document.querySelectorAll(".message-row.own"));
    const ownRow = rows.reverse().find((r) => r.querySelector(".chat-sticker, .sticker-image"));
    const realBubble = ownRow?.querySelector(".message-bubble");
    const scroll = document.querySelector(".message-scroll");
    if (!realBubble || !scroll) return { error: "找不到贴纸消息 / 消息滚动区" };

    const makeBubble = (rowClass, mediaClass) => {
      const row = document.createElement("div");
      row.className = `message-row ${rowClass}`;
      row.style.display = "none";
      const stack = document.createElement("div");
      stack.className = "message-stack";
      const bubble = document.createElement("div");
      bubble.className = `message-bubble media-bubble${mediaClass ? ` ${mediaClass}` : ""}`;
      bubble.textContent = "x";
      stack.appendChild(bubble);
      row.appendChild(stack);
      scroll.appendChild(row);
      return { row, bubble };
    };
    const synthetic = {
      ownImageFile: makeBubble("own", ""),
      otherSticker: makeBubble("other", ""),
      voice: makeBubble("own", "bubble-art"),
    };

    const read = (el) => {
      void el.offsetWidth;
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, img: s.backgroundImage, shadow: s.boxShadow };
    };
    const transparent = (v) => v.bg === "rgba(0, 0, 0, 0)" && v.img === "none" && v.shadow === "none";

    const results = [];
    for (const theme of themes) {
      if (theme === "default") root.removeAttribute("data-skin");
      else root.setAttribute("data-skin", theme);
      for (const skin of skins) {
        if (skin === "classic") root.removeAttribute("data-bskin");
        else root.setAttribute("data-bskin", skin);
        for (const appearance of ["light", "dark"]) {
          root.setAttribute("data-appearance", appearance);
          root.setAttribute("data-resolved-appearance", appearance);
          const real = read(realBubble);
          const imageFile = read(synthetic.ownImageFile.bubble);
          const other = read(synthetic.otherSticker.bubble);
          const voice = read(synthetic.voice.bubble);
          results.push({ theme, skin, appearance, real, imageFile, other, voice });
          if (!transparent(real)) {
            results.at(-1).error = `自己的贴纸气泡有底色/描边：bg=${real.bg} img=${real.img.slice(0, 60)} shadow=${real.shadow.slice(0, 60)}`;
          } else if (!transparent(imageFile)) {
            results.at(-1).error = `图片/文件气泡有底色：bg=${imageFile.bg} img=${imageFile.img.slice(0, 60)}`;
          } else if (!transparent(other)) {
            results.at(-1).error = `对方贴纸气泡有底色：bg=${other.bg} img=${other.img.slice(0, 60)}`;
          } else if (
            theme === "glass" &&
            voice.bg === "rgba(0, 0, 0, 0)" &&
            voice.img === "none"
          ) {
            // 语音气泡靠 .bubble-art 拿材质（经典材质是纯色底，其它材质是渐变底），
            // 复位不能把它一起抹平：底色和背景图不能同时为空。
            results.at(-1).error = `语音气泡材质被误伤：bg=${voice.bg} img=${voice.img}`;
          }
        }
      }
    }
    for (const item of Object.values(synthetic)) item.row.remove();
    return { results };
  },
  { themes: THEMES, skins: SKINS },
);

if (matrix.error) {
  errors.push(`matrix: ${matrix.error}`);
} else {
  for (const row of matrix.results) {
    check(!row.error, `${row.theme}/${row.skin}/${row.appearance}：${row.error ?? ""}`);
  }
}

// 截图：这次 bug 的两种典型外观（亮色 = 「黑框」最明显，深色）。
await page.evaluate(() => {
  const root = document.documentElement;
  root.setAttribute("data-skin", "glass");
  root.setAttribute("data-bskin", "metal");
  root.setAttribute("data-appearance", "light");
  root.setAttribute("data-resolved-appearance", "light");
});
await page.waitForTimeout(400);
for (const appearance of ["light", "dark"]) {
  await page.evaluate((appearance) => {
    document.documentElement.setAttribute("data-appearance", appearance);
    document.documentElement.setAttribute("data-resolved-appearance", appearance);
  }, appearance);
  await page.waitForTimeout(300);
  const row = page
    .locator(".message-row.own")
    .filter({ has: page.locator(".chat-sticker, .sticker-image") })
    .last();
  await row.screenshot({ path: `shots/sticker-frame-${appearance}.png` }).catch(() => undefined);
}

await browser.close();

const result = {
  base,
  checks: matrix.results?.length ?? 0,
  failed: errors.length,
  errors,
};
console.log(JSON.stringify(result, null, 2));
if (errors.length) process.exitCode = 1;
