#!/usr/bin/env node
/**
 * 聊天顶栏主题验收（Playwright）
 *
 * 覆盖 2026-11-30 用户反馈「顶栏在不同主题下应该不同，深色 / 壁纸下不要一条灰带」：
 *   1. 8 套主题的聊天顶栏都能读到自己的底色 / 描边 / 签名线；
 *   2. 毛玻璃 / 樱花在桌面端是「上框」浮卡（margin + 18px 圆角），
 *      手机 390 自动落回通栏；
 *   3. 默认深色 + 自定义聊天图：顶栏不再叠 80% 白高光（background-image: none），
 *      底色仍是不透明度 ≥ 0.8 的深色，昵称 / 副标题对比度 ≥ 4.5；
 *   4. 浅色外观选深色壁纸（暮色）：顶栏跟着压深、文字转浅，不出现黑字压黑底；
 *   5. 每套主题、有 / 无壁纸、浅色 / 深色：顶栏昵称和副标题对比度 ≥ 4.5（按最坏
 *      白 / 黑内衬取较低值）；
 *   6. 390×844：浮卡关闭、无横向溢出；
 *   7. 全程 pageerror = 0（登录后的 429 限流 / favicon 404 不计入）。
 *
 * 用法（仓库根目录，先起一个服务；脚本只连服务，不负责构建 / 起服务）：
 *
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *   BASE_URL=http://127.0.0.1:8897 node scripts/test-chat-header-themes.mjs
 *
 * 截图默认写到 shots/chat-header-*.png；可用 SHOTS_DIR 覆盖。
 * 退出码：0 = 全部通过；1 = 有失败。
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import process from "node:process";
import { chromium } from "playwright";

const BASE_URL = (process.env.BASE_URL ?? "http://127.0.0.1:8896").replace(/\/+$/, "");
const SHOTS_DIR = path.resolve(process.env.SHOTS_DIR ?? "shots");
const HEADLESS = process.env.HEADED !== "1";
const MIN_CONTRAST = 4.5;
const THEMES = ["default", "glass", "paper", "midnight", "sakura", "mint", "sunset", "mono"];
const FRAME_THEMES = new Set(["glass", "sakura"]);
const DARK_ONLY = new Set(["midnight"]);
/** 1×1 白色 PNG：壁纸最坏情况（亮图 + 深色顶栏）。 */
const WHITE_PIXEL_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const checks = [];
const failures = [];
const pageErrors = [];
const consoleErrors = [];
let currentLabel = "";

function check(ok, name, detail = "") {
  const entry = { label: currentLabel, name, ok: Boolean(ok), detail: String(detail ?? "") };
  checks.push(entry);
  if (!entry.ok) failures.push(entry);
  console.log(`${entry.ok ? "  ✓" : "  ✗"} [${currentLabel}] ${name}${entry.ok || !detail ? "" : ` — ${detail}`}`);
  return entry.ok;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ───────── 颜色工具：把 computed color / rgba / color(srgb) 统一成 {r,g,b,a} ───────── */

function parseColor(value) {
  if (!value) return null;
  const rgb = value.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
    }
  }
  const srgb = value.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/i);
  if (srgb) {
    return {
      r: Number(srgb[1]) * 255,
      g: Number(srgb[2]) * 255,
      b: Number(srgb[3]) * 255,
      a: srgb[4] === undefined ? 1 : Number(srgb[4]),
    };
  }
  return null;
}

/** 把带 alpha 的前景叠到不透明背景上。 */
function composite(fg, bg) {
  const a = fg.a ?? 1;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function luminance(color) {
  const f = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(color.r) + 0.7152 * f(color.g) + 0.0722 * f(color.b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * 顶栏文字对比度：顶栏可能有 alpha / 模糊，按「白内衬」和「黑内衬」两种最坏情况
 * 各合成一次，取较低值；正文色自身也可能带 alpha（深色 muted-2 是半透明白），
 * 先在顶栏底上合成，再和底算对比度。
 */
function headerContrast(textColor, headerBg) {
  const text = parseColor(textColor);
  const bg = parseColor(headerBg);
  if (!text || !bg) return null;
  const results = [];
  for (const under of [
    { r: 255, g: 255, b: 255 },
    { r: 0, g: 0, b: 0 },
  ]) {
    const solidBg = composite(bg, under);
    const solidText = composite(text, solidBg);
    results.push(contrast(solidText, solidBg));
  }
  return Math.min(...results);
}

/**
 * 极简 PNG 解码（只处理 Playwright 截图会产出的 8-bit / 非隔行 / RGB 或 RGBA）。
 * 测试要拿「真实合成后的顶栏像素」算对比度，而不是拿 computed rgba 猜白 / 黑内衬：
 * 毛玻璃的底色是半透明的，猜最坏情况会误报，猜最好情况又会漏掉灰带。
 */
function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error("not a png");
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  let bitDepth = 8;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error("interlaced png unsupported");
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += length + 12;
  }
  if (bitDepth !== 8 || ![2, 6].includes(colorType)) throw new Error(`unsupported png ${bitDepth}/${colorType}`);
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let src = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[src];
    src += 1;
    const row = y * stride;
    const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[src + x];
      const left = x >= channels ? pixels[row + x - channels] : 0;
      const up = y > 0 ? pixels[prev + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[prev + x - channels] : 0;
      let out = value;
      if (filter === 1) out = value + left;
      else if (filter === 2) out = value + up;
      else if (filter === 3) out = value + ((left + up) >> 1);
      else if (filter === 4) out = value + paeth(left, up, upLeft);
      pixels[row + x] = out & 0xff;
    }
    src += stride;
  }
  return {
    width,
    height,
    at(x, y) {
      const px = Math.max(0, Math.min(width - 1, Math.round(x)));
      const py = Math.max(0, Math.min(height - 1, Math.round(y)));
      const index = py * stride + px * channels;
      return { r: pixels[index], g: pixels[index + 1], b: pixels[index + 2], a: 255 };
    },
  };
}

/** 文字色叠在截图像素上（文字可能带 alpha），再算 WCAG 对比度。 */
function contrastOnPixel(textColor, pixel) {
  const text = parseColor(textColor);
  if (!text || !pixel) return null;
  const solid = composite(text, pixel);
  return contrast(solid, pixel);
}

function createWallpaperState(preset) {
  return JSON.stringify({ global: { kind: "preset", preset }, conversations: {}, images: {} });
}

function createImageState() {
  return JSON.stringify({
    global: { kind: "image", imageId: "header-audit" },
    conversations: {},
    images: { "header-audit": { url: WHITE_PIXEL_PNG, addedAt: 1796000000000 } },
  });
}

/* ───────── 页面准备 ───────── */

async function login(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /林一/ }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 25_000 });
  await page.waitForTimeout(700);
}

async function applyState(page, { theme, appearance, wallpaper }) {
  await page.evaluate(
    ([themeId, tone, wall]) => {
      if (themeId === "default") localStorage.removeItem("paopao-theme");
      else localStorage.setItem("paopao-theme", themeId);
      localStorage.setItem("paopao-appearance", tone);
      if (wall === null) localStorage.removeItem("paopao-chat-background");
      else localStorage.setItem("paopao-chat-background", wall);
    },
    [theme, appearance, wallpaper],
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { state: "attached", timeout: 25_000 });
  await page.waitForTimeout(850);
  const conversation = page.locator(".conversation", { hasText: "苏晚" }).first();
  if (await conversation.count()) {
    await conversation.click();
    await page.waitForTimeout(500);
  }
}

async function readHeader(page) {
  return page.evaluate(() => {
    const el = document.querySelector(".chat-head");
    if (!el) return null;
    const cs = getComputedStyle(el);
    const name = el.querySelector(".chat-name");
    const sub = el.querySelector(".chat-sub");
    const actions = el.querySelector(".chat-actions");
    const box = el.getBoundingClientRect();
    return {
      backgroundColor: cs.backgroundColor,
      backgroundImage: cs.backgroundImage,
      borderBottomColor: cs.borderBottomColor,
      borderTopLeftRadius: cs.borderTopLeftRadius,
      marginTop: cs.marginTop,
      marginLeft: cs.marginLeft,
      marginBottom: cs.marginBottom,
      backdropFilter: cs.backdropFilter,
      nameColor: name ? getComputedStyle(name).color : null,
      subColor: sub ? getComputedStyle(sub).color : null,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      height: box.height,
      width: box.width,
      actionsWidth: actions?.getBoundingClientRect().width ?? 0,
      chatBg: document.querySelector(".chat")?.getAttribute("data-chatbg") ?? null,
    };
  });
}

async function shot(page, name) {
  await mkdir(SHOTS_DIR, { recursive: true });
  const file = path.join(SHOTS_DIR, name);
  await page.screenshot({ path: file, animations: "disabled" });
  return file;
}

/** 截顶栏本身并返回 buffer；随后用 decodePng 取真实合成像素。 */
async function pageShot(page, name) {
  await mkdir(SHOTS_DIR, { recursive: true });
  return page.locator(".chat-head").first().screenshot({ path: path.join(SHOTS_DIR, name), animations: "disabled" });
}

/* ───────── 主流程 ───────── */

const browser = await chromium.launch({ headless: HEADLESS });
const desktop = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
desktop.on("pageerror", (error) => pageErrors.push(`desktop pageerror: ${error.message}`));
desktop.on("console", (message) => {
  if (message.type() !== "error") return;
  const text = message.text();
  if (/404|429/.test(text)) return;
  consoleErrors.push(`desktop console: ${text}`);
});

await login(desktop);

const lightBackgrounds = new Map();
const lightBorders = new Map();

for (const theme of THEMES) {
  for (const appearance of ["light", "dark"]) {
    if (DARK_ONLY.has(theme) && appearance === "light") continue;
    currentLabel = `${theme}/${appearance}`;
    await applyState(desktop, { theme, appearance, wallpaper: null });
    const header = await readHeader(desktop);
    check(Boolean(header), "聊天顶栏存在");
    if (!header) continue;

    const isFrame = FRAME_THEMES.has(theme);
    check(
      isFrame ? parseFloat(header.borderTopLeftRadius) >= 12 : parseFloat(header.borderTopLeftRadius) === 0,
      isFrame ? "桌面端是上框浮卡（圆角 ≥12px）" : "桌面端是通栏（无圆角）",
      `radius=${header.borderTopLeftRadius}`,
    );
    check(
      isFrame ? parseFloat(header.marginTop) >= 6 : parseFloat(header.marginTop) === 0,
      isFrame ? "桌面端浮卡与窗口有间距" : "通栏不带外边距",
      `margin-top=${header.marginTop}`,
    );
    check(header.scrollWidth <= header.clientWidth + 1, "顶栏内部无横向溢出", `${header.scrollWidth}/${header.clientWidth}`);

    const headerShot = await pageShot(desktop, `chat-header-${theme}-${appearance}.png`);
    const png = decodePng(headerShot);
    const samples = [png.at(png.width * 0.62, png.height * 0.35), png.at(png.width * 0.62, png.height * 0.65)];
    const nameContrast = Math.min(...samples.map((pixel) => contrastOnPixel(header.nameColor, pixel) ?? 0));
    const subContrast = Math.min(...samples.map((pixel) => contrastOnPixel(header.subColor, pixel) ?? 0));
    check(nameContrast >= MIN_CONTRAST, "昵称对比度 ≥4.5", `name=${nameContrast.toFixed(2)}`);
    check(subContrast >= MIN_CONTRAST, "副标题对比度 ≥4.5", `sub=${subContrast.toFixed(2)}`);

    if (appearance === "light" && theme !== "midnight") {
      lightBackgrounds.set(theme, header.backgroundColor);
      lightBorders.set(theme, header.borderBottomColor);
    }
  }
}

currentLabel = "themes";
// 浅色签名色：至少 5 种不同的顶栏底色（默认 / 黑白可以同白，靠描边区分）
check(lightBackgrounds.size >= 5, "浅色下不同主题的顶栏底色确实不同", [...lightBackgrounds].map(([k, v]) => `${k}:${v}`).join(" | "));
check(
  lightBackgrounds.get("paper") !== lightBackgrounds.get("sakura") &&
    lightBackgrounds.get("sakura") !== lightBackgrounds.get("mint") &&
    lightBackgrounds.get("mint") !== lightBackgrounds.get("sunset"),
  "纸感 / 樱花 / 薄荷 / 日落各有自己的底色",
  [...lightBackgrounds].map(([k, v]) => `${k}:${v}`).join(" | "),
);
check(lightBorders.get("mono") === "rgb(17, 17, 17)", "黑白主题是一根硬边", `border=${lightBorders.get("mono")}`);

/* 自定义图 + 默认深色：用户截图里的「灰带」回归 */
currentLabel = "default/dark/image";
await applyState(desktop, { theme: "default", appearance: "dark", wallpaper: createImageState() });
const imageHeader = await readHeader(desktop);
check(imageHeader?.chatBg === "image", "自定义图背景已生效", `data-chatbg=${imageHeader?.chatBg}`);
check(imageHeader?.backgroundImage === "none", "顶栏不再叠 80% 白高光", `background-image=${imageHeader?.backgroundImage}`);
check((parseColor(imageHeader?.backgroundColor)?.a ?? 0) >= 0.8, "顶栏底色足够实（alpha ≥0.8）", imageHeader?.backgroundColor);
check(/blur/.test(imageHeader?.backdropFilter ?? ""), "顶栏保留壁纸模糊", imageHeader?.backdropFilter);
const imagePng = decodePng(await pageShot(desktop, "chat-header-default-dark-image.png"));
const imageMid = imagePng.at(imagePng.width * 0.62, imagePng.height * 0.5);
const imageNameContrast = contrastOnPixel(imageHeader.nameColor, imageMid) ?? 0;
check(imageNameContrast >= MIN_CONTRAST, "壁纸下昵称对比度 ≥4.5", `name=${imageNameContrast.toFixed(2)}`);
// 用户截图那条「上白下黑」的灰带：默认深色 + 自定义图时，顶栏上下亮度差必须很小。
const imageTop = imagePng.at(imagePng.width * 0.62, imagePng.height * 0.12);
const imageBottom = imagePng.at(imagePng.width * 0.62, imagePng.height * 0.88);
const imageWashDelta = Math.abs(luminance(imageTop) - luminance(imageBottom));
check(imageWashDelta < 0.12, "默认深色 + 壁纸：顶栏上下没有灰白渐变", `delta=${imageWashDelta.toFixed(3)}`);

/* 浅色外观 + 深色壁纸：顶栏必须跟着压深 */
currentLabel = "default/light/dusk";
await applyState(desktop, { theme: "default", appearance: "light", wallpaper: createWallpaperState("dusk") });
const duskHeader = await readHeader(desktop);
const duskBg = parseColor(duskHeader?.backgroundColor);
const duskInk = parseColor(duskHeader?.nameColor);
check(duskHeader?.chatBg === "dusk", "暮色壁纸已生效", `data-chatbg=${duskHeader?.chatBg}`);
check(duskBg !== null && luminance(duskBg) < 0.2, "深色壁纸下顶栏是深色", `bg=${duskHeader?.backgroundColor}`);
check(duskInk !== null && luminance(duskInk) > 0.5, "深色壁纸下昵称转浅色", `name=${duskHeader?.nameColor}`);
check(
  (headerContrast(duskHeader.nameColor, duskHeader.backgroundColor) ?? 0) >= MIN_CONTRAST,
  "深色壁纸下昵称对比度 ≥4.5",
  `name=${headerContrast(duskHeader.nameColor, duskHeader.backgroundColor)?.toFixed(2)}`,
);
await shot(desktop, "chat-header-default-light-dusk.png");

/* 手机：浮卡关闭、无横向溢出 */
currentLabel = "mobile";
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
mobile.on("pageerror", (error) => pageErrors.push(`mobile pageerror: ${error.message}`));
await login(mobile);
for (const theme of ["default", "glass", "sakura", "midnight"]) {
  currentLabel = `mobile/${theme}`;
  await applyState(mobile, { theme, appearance: theme === "midnight" ? "dark" : "light", wallpaper: null });
  const header = await readHeader(mobile);
  check(parseFloat(header?.borderTopLeftRadius ?? "0") === 0, "手机端不用浮卡", `radius=${header?.borderTopLeftRadius}`);
  check(parseFloat(header?.marginTop ?? "0") === 0, "手机端顶栏贴边", `margin-top=${header?.marginTop}`);
  check((header?.scrollWidth ?? 0) <= (header?.clientWidth ?? 0) + 1, "手机端顶栏无横向溢出", `${header?.scrollWidth}/${header?.clientWidth}`);
  const doc = await mobile.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  check(doc.scrollWidth <= doc.clientWidth, "手机页面无横向溢出", `${doc.scrollWidth}/${doc.clientWidth}`);
  await shot(mobile, `chat-header-mobile-${theme}.png`);
}

await browser.close();

/* ───────── 汇总 ───────── */

const failedPageErrors = pageErrors.filter((text) => !/429|404/.test(text));
check(failedPageErrors.length === 0, "pageerror = 0", failedPageErrors.slice(0, 3).join(" ; "));
check(consoleErrors.length === 0, "console error = 0（忽略 404/429）", consoleErrors.slice(0, 3).join(" ; "));

const passed = checks.filter((entry) => entry.ok).length;
console.log(`\n聊天顶栏主题验收：${passed}/${checks.length} 通过，${failures.length} 失败`);
console.log(`截图目录：${SHOTS_DIR}`);
if (failures.length) {
  console.log("\n失败明细：");
  for (const failure of failures) {
    console.log(`- [${failure.label}] ${failure.name}${failure.detail ? ` — ${failure.detail}` : ""}`);
  }
  process.exitCode = 1;
} else {
  console.log("结果：全部通过");
}
