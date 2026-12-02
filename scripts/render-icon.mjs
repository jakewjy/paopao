/**
 * 把 `build/icon-source.svg` 光栅化成 `build/icon-render-2048.png`（全出血方形，2048×2048）。
 *
 * 单独抽成一个脚本，是因为 Python 没有可靠的 SVG 渲染器：
 * `scripts/build-icons.py` 只在 SVG 比这张渲染图新（或渲染图不存在）时调用它，
 * 平时重装图标只靠 Pillow，不需要开浏览器。
 *
 * 用法：
 *   node scripts/render-icon.mjs
 *
 * 需要 Playwright（仓库 devDependency）和 Chromium。浏览器默认找仓库里的
 * `.playwright-browsers`，也可以用 PLAYWRIGHT_BROWSERS_PATH 指定。
 */

import { existsSync } from "node:fs";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const source = path.join(root, "build/icon-source.svg");
const target = path.join(root, "build/icon-render-2048.png");

if (!existsSync(source)) {
  console.error(`找不到图标源文件：${source}`);
  process.exit(1);
}

// 必须在 import playwright 之前指定浏览器目录：playwright 在模块加载时就会解析路径。
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const bundled = path.join(root, ".playwright-browsers");
  if (existsSync(bundled)) process.env.PLAYWRIGHT_BROWSERS_PATH = bundled;
}
const { chromium } = await import("playwright");

const svg = readFileSync(source, "utf8");
const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html, body { margin: 0; padding: 0; background: transparent; }
  svg { display: block; width: 1024px; height: 1024px; }
</style></head><body>${svg}</body></html>`;

const browser = await chromium.launch({ args: ["--force-color-profile=srgb"] });
try {
  const page = await browser.newPage({
    viewport: { width: 1024, height: 1024 },
    // 2 倍渲染再交给 Python 缩小，边缘比 1 倍渲染更干净。
    deviceScaleFactor: 2,
  });
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForTimeout(100);
  const buffer = await page.screenshot({
    clip: { x: 0, y: 0, width: 1024, height: 1024 },
    type: "png",
  });
  writeFileSync(target, buffer);
  console.log(`✓ ${path.relative(root, target)}  2048×2048`);
} finally {
  await browser.close();
}
