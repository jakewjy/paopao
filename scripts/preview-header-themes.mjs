#!/usr/bin/env node
/**
 * 聊天顶栏主题预览（开发用）
 *
 * 作用：不用手点设置，一次生成 8 套主题浅 / 深顶栏的对照图，方便改完 CSS 后快速看效果。
 * 产物：screenshots/header-preview/
 *   - contact-light.png / contact-dark.png（整张对照图）
 *   - <theme>-<tone>.png（单条顶栏，2×）
 *
 * 用法：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *   BASE_URL=http://127.0.0.1:8896 node scripts/preview-header-themes.mjs
 *
 * 脚本只连服务，不负责构建 / 起服务；和 scripts/test-chat-header-themes.mjs 一样，
 * 需要先跑一个带演示账号的服务。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const BASE_URL = (process.env.BASE_URL ?? "http://127.0.0.1:8896").replace(/\/+$/, "");
const OUT_DIR = path.resolve(process.env.OUT_DIR ?? "dsh-scratchpad/header-preview");
const THEMES = [
  ["default", "默认", "通栏 · 正常白 / 深色"],
  ["glass", "毛玻璃", "上框浮卡 · 玻璃模糊"],
  ["paper", "纸感", "信笺抬头 · 暖纸 + 双线"],
  ["sakura", "樱花", "上框浮卡 · 近白底 + 玫瑰描边"],
  ["mint", "薄荷", "通栏 · 近白底 + 左下绿线"],
  ["sunset", "日落", "通栏 · 近白底 + 晚霞线"],
  ["mono", "黑白", "通栏 · 白 / 黑 + 1px 硬边"],
  ["midnight", "极夜", "星幕玻璃 · 极光下划线"],
];
const DARK_ONLY = new Set(["midnight"]);

const browser = await chromium.launch({ headless: process.env.HEADED !== "1" });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
await page.getByRole("button", { name: /林一/ }).first().click();
await page.waitForSelector(".app-shell", { timeout: 25_000 });
await page.waitForTimeout(800);

await mkdir(OUT_DIR, { recursive: true });
const shots = [];
for (const tone of ["light", "dark"]) {
  for (const [theme, label, hint] of THEMES) {
    if (DARK_ONLY.has(theme) && tone === "light") continue;
    await page.evaluate(
      ([id, appearance]) => {
        if (id === "default") localStorage.removeItem("paopao-theme");
        else localStorage.setItem("paopao-theme", id);
        localStorage.setItem("paopao-appearance", appearance);
        localStorage.removeItem("paopao-chat-background");
      },
      [theme, tone],
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".app-shell", { state: "attached", timeout: 25_000 });
    await page.waitForTimeout(850);
    const conversation = page.locator(".conversation", { hasText: "苏晚" }).first();
    if (await conversation.count()) {
      await conversation.click();
      await page.waitForTimeout(500);
    }
    const buffer = await page.locator(".chat > .chat-head").first().screenshot();
    const file = path.join(OUT_DIR, `${theme}-${tone}.png`);
    await writeFile(file, buffer);
    shots.push({ theme, label, hint, tone, data: `data:image/png;base64,${buffer.toString("base64")}` });
  }
}

const gallery = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
for (const tone of ["light", "dark"]) {
  const rows = shots.filter((shot) => shot.tone === tone);
  const dark = tone === "dark";
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px 36px 40px; background: ${dark ? "#141417" : "#f0f0f3"};
      color: ${dark ? "#f2f2f4" : "#1d1d1f"};
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif; }
    h1 { margin: 0 0 4px; font-size: 28px; letter-spacing: -.02em; }
    p { margin: 0 0 20px; color: ${dark ? "#9a9aa2" : "#8e8e93"}; font-size: 14px; }
    .row { display: grid; grid-template-columns: 166px minmax(0, 1fr); gap: 18px; align-items: center; margin: 0 0 14px; }
    .label { font-size: 16px; font-weight: 600; }
    .label small { display: block; margin-top: 3px; font-size: 10.5px; line-height: 1.4; font-weight: 400; color: ${dark ? "#9a9aa2" : "#8e8e93"}; }
    .shot { min-width: 0; }
    .shot.frame { padding: 10px 12px 4px; }
    .shot img { display: block; width: 100%; height: auto; }
    .shot.frame img { border-radius: 18px; box-shadow: 0 10px 26px rgba(0,0,0,.16); }
  </style>
  <h1>聊天顶栏 · ${dark ? "深色" : "浅色"}</h1>
  <p>正常底色 + 描边 / 浮卡 / 一条细签名线；只有毛玻璃和樱花是桌面「上框」。</p>
  ${rows.map((shot) => `<div class="row"><div class="label">${shot.label}<small>${shot.hint}</small></div><div class="shot${["glass", "sakura"].includes(shot.theme) ? " frame" : ""}"><img src="${shot.data}" alt="${shot.label}"></div></div>`).join("")}
  </html>`;
  await gallery.setContent(html, { waitUntil: "load" });
  const file = path.join(OUT_DIR, `contact-${tone}.png`);
  await gallery.screenshot({ path: file, fullPage: true, animations: "disabled" });
  console.log(`预览：${file}`);
}

await browser.close();
console.log(`单条顶栏截图：${OUT_DIR}/*.png`);
