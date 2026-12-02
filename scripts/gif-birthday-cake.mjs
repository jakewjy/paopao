/**
 * 「氧惢生日快乐」聊天特效 · 动态预览 GIF
 *
 * 用预览页的 autoplay 模式录一段真实播放过程：
 *   1. 构建预览页（真实组件 + 真实样式）；
 *   2. Playwright 录制 1080×760 的 webm（?autoplay=1&chrome=0，隐藏预览页工具栏）；
 *   3. 用 Playwright 自带的 ffmpeg 抽帧（10fps，缩到 840 宽）；
 *   4. 用 Pillow 合成 GIF → shots/birthday-cake/birthday-cake-preview.gif
 *
 * 需要：PLAYWRIGHT_BROWSERS_PATH（缺省回落仓库 .playwright-browsers）、
 *      带 Pillow 的 python（BC_PYTHON 指定，缺省 python3）。
 *
 * Usage（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *   BC_PYTHON="/path/to/python3" node scripts/gif-birthday-cake.mjs
 */
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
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
const { chromium } = await import("playwright");

const PORT = Number(process.env.BC_GIF_PORT ?? 18951);
const URL_BASE = `http://127.0.0.1:${PORT}/preview/birthday-cake/index.html`;
const VIDEO_DIR = path.join(root, ".cache", "birthday-cake-video");
const FRAMES_DIR = path.join(root, ".cache", "birthday-cake-frames");
const OUT_GIF = path.join(root, "shots", "birthday-cake", "birthday-cake-preview.gif");
const FPS = 8;
const WIDTH = 640;

mkdirSafe();
function mkdirSafe() {
  for (const dir of [VIDEO_DIR, FRAMES_DIR, path.dirname(OUT_GIF)]) {
    mkdir(dir, { recursive: true }).catch(() => undefined);
  }
}

/* ---------- 1. 构建 ---------- */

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
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", URL_BASE);
    let filePath = path.join(root, decodeURIComponent(url.pathname));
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

/* ---------- 3. 录屏 ---------- */

await rm(VIDEO_DIR, { recursive: true, force: true });
await rm(FRAMES_DIR, { recursive: true, force: true });
await mkdir(VIDEO_DIR, { recursive: true });
await mkdir(FRAMES_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1080, height: 760 },
  deviceScaleFactor: 1,
  recordVideo: { dir: VIDEO_DIR, size: { width: 1080, height: 760 } },
});
const page = await context.newPage();
page.on("pageerror", (error) => console.error("pageerror:", error.message));
await page.goto(`${URL_BASE}?autoplay=1&chrome=0`, { waitUntil: "networkidle" });
// React 挂载 + 自动播放 260ms + 8 秒演出，多留一点余量。
await page.waitForTimeout(10600);
const video = page.video();
await context.close();
const videoPath = await video.path();
await browser.close();
server.close();

console.log(`录屏：${path.relative(root, videoPath)}`);

/* ---------- 4. 抽帧 ---------- */

const ffmpeg = path.join(
  process.env.PLAYWRIGHT_BROWSERS_PATH ?? "",
  "ffmpeg-1013",
  process.platform === "darwin" ? "ffmpeg-mac" : "ffmpeg-linux",
);
if (!existsSync(ffmpeg)) throw new Error(`找不到 Playwright ffmpeg：${ffmpeg}`);

const frames = spawnSync(
  ffmpeg,
  [
    "-y",
    // 视频开头是页面加载，跳过前 0.95 秒（页面装配 / 侧栏收起）；只取演出主体。
    "-ss",
    "0.95",
    "-i",
    videoPath,
    "-t",
    "6.6",
    "-vf",
    `scale=${WIDTH}:-1:flags=lanczos`,
    // Playwright 自带的是精简版 ffmpeg（只有 scale/pad/crop 滤镜），
    // 采样率用输出选项 -r 控制，不能用 fps 滤镜。
    "-r",
    String(FPS),
    path.join(FRAMES_DIR, "frame-%03d.png"),
  ],
  { stdio: "inherit" },
);
if (frames.status !== 0) throw new Error("ffmpeg 抽帧失败");

const count = (await readdir(FRAMES_DIR)).length;
if (count === 0) throw new Error("抽帧结果为空");
console.log(`抽帧：${count} 张 → ${path.relative(root, FRAMES_DIR)}/`);

/* ---------- 5. 合成 GIF ---------- */

const python = process.env.BC_PYTHON ?? "python3";
const gif = spawnSync(
  python,
  [
    path.join(root, "scripts", "build-birthday-gif.py"),
    FRAMES_DIR,
    OUT_GIF,
    String(WIDTH),
    String(FPS),
    "80",
  ],
  { cwd: root, stdio: "inherit" },
);
if (gif.status !== 0) {
  throw new Error(`GIF 合成失败（可用 BC_PYTHON 指定带 Pillow 的 python）`);
}

console.log(`动态预览 → ${path.relative(root, OUT_GIF)}`);
