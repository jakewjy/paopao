import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8788";
const out = "dsh-scratchpad/compat-verify";
await mkdir(`${out}/desktop`, { recursive: true });
await mkdir(`${out}/mobile`, { recursive: true });

const browser = await chromium.launch({ headless: true });
const errors = [];

async function shoot(ctxOpts, tag, fn) {
  const ctx = await browser.newContext(ctxOpts);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${tag}: ${e.message}`));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(`${tag} console: ${m.text()}`);
  });
  await fn(p, tag);
  await ctx.close();
}

const deskBase = { viewport: { width: 1440, height: 960 } };
const mobBase = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};

async function login(p) {
  await p.goto(`${base}/`, { waitUntil: "networkidle" });
  await p.locator(".demo-account").first().click();
  await p.waitForSelector(".app-shell", { timeout: 20000 });
  await p.waitForTimeout(1000);
}

// 1. 桌面浅色 + 深色
await shoot(deskBase, "desktop-light", async (p) => {
  await login(p);
  await p.screenshot({ path: `${out}/desktop/01-main-light.png` });
});
await shoot(deskBase, "desktop-dark", async (p) => {
  await p.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
  await login(p);
  await p.screenshot({ path: `${out}/desktop/02-main-dark.png` });
});

// 2. 桌面新主题（毛玻璃 / 午夜）——验证品牌标与新主题注册表联动
await shoot(deskBase, "desktop-glass", async (p) => {
  await p.addInitScript(() => localStorage.setItem("paopao-theme", "glass"));
  await login(p);
  await p.screenshot({ path: `${out}/desktop/03-main-glass.png` });
});
await shoot(deskBase, "desktop-midnight", async (p) => {
  await p.addInitScript(() => localStorage.setItem("paopao-theme", "midnight"));
  await login(p);
  await p.screenshot({ path: `${out}/desktop/04-main-midnight.png` });
});

// 3. 手机浅色 + 深色 + 聊天页
await shoot(mobBase, "mobile-light", async (p) => {
  await login(p);
  await p.screenshot({ path: `${out}/mobile/01-list-light.png` });
  await p.locator(".conversation").first().click();
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${out}/mobile/02-chat-light.png` });
});
await shoot(mobBase, "mobile-dark", async (p) => {
  await p.addInitScript(() => localStorage.setItem("paopao-appearance", "dark"));
  await login(p);
  await p.screenshot({ path: `${out}/mobile/03-list-dark.png` });
});
await shoot(mobBase, "mobile-midnight", async (p) => {
  await p.addInitScript(() => localStorage.setItem("paopao-theme", "midnight"));
  await login(p);
  await p.screenshot({ path: `${out}/mobile/04-list-midnight.png` });
});

// 4. 手机键盘弹出 + 桌面窄窗口（400px 竖条）
await shoot(mobBase, "mobile-keyboard", async (p) => {
  await login(p);
  await p.locator(".conversation").first().click();
  await p.waitForTimeout(600);
  await p.locator(".composer textarea").click();
  await p.waitForTimeout(900);
  await p.screenshot({ path: `${out}/mobile/05-chat-keyboard.png` });
});
await shoot({ viewport: { width: 420, height: 820 } }, "desktop-narrow", async (p) => {
  await login(p);
  await p.screenshot({ path: `${out}/desktop/05-narrow-420.png` });
});

await browser.close();
console.log(JSON.stringify({ errors }, null, 2));
console.log("截图完成 →", out);
