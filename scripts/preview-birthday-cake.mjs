/**
 * 「氧惢生日快乐」聊天特效 · 预览页截图 / 冒烟
 *
 * 做三件事：
 * 1. 构建预览页（preview/birthday-cake/dist，真实组件 + 真实样式）；
 * 2. 起一个只服务 preview 目录的静态服务（端口 18950，跑完关掉）；
 * 3. 用 Playwright 在浅色 / 深色 / 手机 390×844 三个环境里发送口令，
 *    按演出时间点截图到 shots/birthday-cake/，并断言：
 *    - 发送口令后浮层出现、标题是「氧惢生日快乐」、蛋糕 SVG 与 canvas 都在；
 *    - canvas 上有彩色像素（烟花真的在放）；
 *    - 非口令消息（「生日快乐」）不触发这场大特效；
 *    - 约 8 秒后浮层自动卸载、canvas 收尾，不留残影；
 *    - 全程没有 console error / pageerror。
 *
 * Usage（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/preview-birthday-cake.mjs
 */
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
if (!existsSync(path.join(root, "scripts", "build-birthday-preview.mjs"))) {
  throw new Error(`请在仓库根目录运行（当前 ${root}）`);
}
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const localBrowsers = path.join(root, ".playwright-browsers");
  if (existsSync(localBrowsers)) process.env.PLAYWRIGHT_BROWSERS_PATH = localBrowsers;
}
const { chromium, webkit } = await import("playwright");

const PORT = Number(process.env.PREVIEW_PORT ?? 18950);
const URL_BASE = `http://127.0.0.1:${PORT}/preview/birthday-cake/index.html`;
const SHOT_DIR = path.join(root, "shots", "birthday-cake");
await mkdir(SHOT_DIR, { recursive: true });

/* ---------- 1. 构建预览页 ---------- */

const build = spawnSync(
  process.execPath,
  [path.join(root, "scripts", "build-birthday-preview.mjs")],
  { cwd: root, stdio: "inherit" },
);
if (build.status !== 0) throw new Error("预览页构建失败");

/* ---------- 2. 静态服务 ---------- */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", URL_BASE);
    let filePath = path.join(root, decodeURIComponent(url.pathname));
    // 只允许读仓库里的文件；预览页只用到 preview/ 和 app/src/ 的资源。
    if (!filePath.startsWith(root)) {
      response.writeHead(403).end("forbidden");
      return;
    }
    const info = await stat(filePath).catch(() => null);
    if (!info) {
      response.writeHead(404).end("not found");
      return;
    }
    if (info.isDirectory()) filePath = path.join(filePath, "index.html");
    const body = await readFile(filePath);
    response.writeHead(200, {
      "content-type": MIME[path.extname(filePath)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(body);
  } catch (error) {
    response.writeHead(500).end(String(error));
  }
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

/* ---------- 3. 截图 + 断言 ---------- */

const failures = [];
const errors = [];
const evidence = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const browser = await chromium.launch({ headless: true });

async function openPage(contextOptions, label) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
  await page.goto(URL_BASE, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="preview-chat"]', { timeout: 10000 });
  return { context, page };
}

async function sendScript(page, text = "氧惢生日快乐") {
  const input = page.locator(".pv-input");
  await input.fill(text);
  await input.press("Enter");
}

async function canvasStats(page) {
  const canvas = page.locator(".birthday-fx-canvas");
  if ((await canvas.count()) === 0) return { lit: 0, colored: 0 };
  return canvas.evaluate((node) => {
    const context = node.getContext("2d");
    if (!context || node.width === 0) return { lit: 0, colored: 0 };
    const { data } = context.getImageData(0, 0, node.width, node.height);
    let lit = 0;
    let colored = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] === 0) continue;
      lit += 1;
      const max = Math.max(data[index], data[index + 1], data[index + 2]);
      const min = Math.min(data[index], data[index + 1], data[index + 2]);
      if (max - min > 40 && max > 96) colored += 1;
    }
    return { lit, colored };
  });
}

async function snapshot(page, name) {
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) });
  evidence.push(`${name}.png`);
}

/* ---------- A. 桌面浅色：完整演出 ---------- */
{
  const { context, page } = await openPage(
    { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 },
    "desktop-light",
  );

  await snapshot(page, "preview-desktop-light-0-idle");

  // 非口令消息不触发。
  await sendScript(page, "生日快乐");
  await page.waitForTimeout(600);
  check(
    (await page.locator('[data-testid="birthday-cake"]').count()) === 0,
    "「生日快乐」不应该触发生日大特效（那是普通烟花的口令）",
  );

  // 真口令：立即出现浮层。
  await sendScript(page);
  await page.waitForSelector('[data-testid="birthday-cake"]', { timeout: 4000 });
  const title = (await page.locator(".birthday-fx-title").innerText()).replace(/\s+/g, "");
  check(
    title === "氧惢生日快乐",
    `标题应该逐字显示用户发的口令「氧惢生日快乐」，实际「${title}」`,
  );
  check(
    (await page.locator(".birthday-fx-cake svg, svg.birthday-fx-cake").count()) >= 1 ||
      (await page.locator("svg.birthday-fx-cake").count()) === 1,
    "应该有生日蛋糕 SVG",
  );
  check(
    (await page.locator(".bd-candle").count()) === 5,
    "蛋糕上应该有 5 根蜡烛",
  );

  await page.waitForTimeout(900);
  await snapshot(page, "preview-desktop-light-1-char");
  const atChar = await canvasStats(page);
  check(atChar.colored > 200, `第一发烟花应该已经炸开，彩色像素 ${atChar.colored}`);

  await page.waitForTimeout(1100);
  await snapshot(page, "preview-desktop-light-2-cake");
  await page.waitForTimeout(1300);
  await snapshot(page, "preview-desktop-light-3-peak");
  const peak = await canvasStats(page);
  check(peak.colored > 500, `演出中段应该有很多彩色火星，实际 ${peak.colored}`);

  await page.waitForTimeout(1500);
  await snapshot(page, "preview-desktop-light-4-finale");

  // 浮层不能拦点击：输框还能继续输入。
  const input = page.locator(".pv-input");
  await input.fill("演出时还能输入");
  check(
    (await input.inputValue()) === "演出时还能输入",
    "演出播放时预览输入框应该仍然可用",
  );
  await input.fill("");

  // 演完自动卸载。
  await page.waitForTimeout(3800);
  check(
    (await page.locator('[data-testid="birthday-cake"]').count()) === 0,
    "约 7.8 秒后生日浮层应该自动卸载",
  );
  await snapshot(page, "preview-desktop-light-5-clean");
  await context.close();
}

/* ---------- B. 桌面深色：中段截图 ---------- */
{
  const { context, page } = await openPage(
    { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 },
    "desktop-dark",
  );
  await page.getByRole("button", { name: "切到深色" }).click();
  await page.waitForTimeout(250);
  await page.getByRole("button", { name: "发送口令" }).click();
  await page.waitForTimeout(2500);
  await snapshot(page, "preview-desktop-dark-peak");
  const stats = await canvasStats(page);
  check(stats.colored > 400, `深色模式演出中段应该有彩色火星，实际 ${stats.colored}`);
  await page.waitForTimeout(5600);
  await context.close();
}

/* ---------- C. 手机 390×844：完整一帧 ---------- */
{
  const { context, page } = await openPage(
    {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    },
    "mobile",
  );
  await page.getByRole("button", { name: "发送口令" }).click();
  await page.waitForTimeout(2400);
  await snapshot(page, "preview-mobile-peak");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  check(overflow <= 2, `手机端不应该横向溢出，实际多出 ${overflow}px`);
  await page.waitForTimeout(5600);
  await context.close();
}

/* ---------- D. 减少动态效果：静态构图 ---------- */
{
  const { context, page } = await openPage(
    {
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
    },
    "reduced",
  );
  await page.getByRole("button", { name: "发送口令" }).click();
  await page.waitForTimeout(600);
  check(
    (await page.locator('[data-testid="birthday-cake"][data-reduced="true"]').count()) === 1,
    "减少动态效果时浮层应该带 data-reduced=true",
  );
  check(
    (await page.locator(".birthday-fx-canvas").count()) === 0,
    "减少动态效果时不挂 canvas（不放烟花）",
  );
  await snapshot(page, "preview-reduced-motion");
  await page.waitForTimeout(2800);
  await context.close();
}

/* ---------- E. WebKit（Safari / macOS Web App）：标题必须真的画出来 ---------- */
console.log("\n── E. WebKit（Safari）标题可见性 ──");
{
  const wkBrowser = await webkit.launch({ headless: true });
  const context = await wkBrowser.newContext({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`webkit pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`webkit console: ${message.text()}`);
  });
  await page.goto(URL_BASE, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="preview-chat"]', { timeout: 10000 });

  const titleBright = async () => {
    const box = await page.locator(".birthday-fx-title").boundingBox();
    if (!box) return 0;
    const buffer = await page.screenshot({ clip: box, type: "png" });
    return page.evaluate(async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context2d = canvas.getContext("2d");
      context2d.drawImage(image, 0, 0);
      const { data } = context2d.getImageData(0, 0, canvas.width, canvas.height);
      let bright = 0;
      for (let index = 0; index < data.length; index += 4) {
        const red = data[index];
        const green = data[index + 1];
        const blue = data[index + 2];
        if (red > 180 && green > 100 && blue < 215 && red + green > 320) bright += 1;
      }
      return bright;
    }, buffer.toString("base64"));
  };

  await page.getByRole("button", { name: "发送口令" }).click();
  await page.waitForTimeout(900);
  const earlyBright = await titleBright();
  check(
    earlyBright > 200,
    `WebKit（Safari）逐字入场时标题就应该画出来，亮色像素 ${earlyBright}`,
  );

  await page.waitForTimeout(1400);
  const fullBright = await titleBright();
  check(
    fullBright > 800,
    `WebKit（Safari）里整行标题应该可见，亮色像素 ${fullBright}`,
  );
  await page.screenshot({ path: path.join(SHOT_DIR, "preview-webkit-peak.png") });
  evidence.push("preview-webkit-peak.png");
  await context.close();
  await wkBrowser.close();
}

await browser.close();
server.close();

/* ---------- 汇总 ---------- */

console.log(`\n截图 ${evidence.length} 张 → ${path.relative(root, SHOT_DIR)}/`);
for (const file of evidence) console.log(`  · ${file}`);

if (errors.length > 0) {
  console.error("\n页面错误：");
  for (const error of errors) console.error(`  ✗ ${error}`);
  failures.push(...errors);
}

if (failures.length > 0) {
  console.error("\nFAIL");
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}

console.log("\nPASS 氧惢生日快乐聊天特效预览");
