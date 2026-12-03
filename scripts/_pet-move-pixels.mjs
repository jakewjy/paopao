// 临时脚本：用像素快照判断宠物在小程序主页是否真的在动（漫游 + 动画）
import { chromium } from "playwright";
import { createHash } from "node:crypto";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8831").replace(/\/$/, "");
const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ phone: "13800000001", code: "123456" }),
}).then((r) => r.json());

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(
  ([tk, uid]) => {
    localStorage.setItem("paopao_token", tk);
    localStorage.setItem(
      `paopao-ai-pet-v1:${uid}`,
      JSON.stringify({ roam: true, voice: { enabled: false } }),
    );
  },
  [login.token, login.user?.id],
);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".app-shell", { timeout: 20000 });
await page.locator('.sidebar-foot [aria-label="打开小程序"]').click();
await page.waitForSelector('[data-testid="miniapps-view"]');
await page.waitForTimeout(1000);

const clip = { x: 940, y: 480, width: 500, height: 420 };
const hashes = [];
const boxes = [];
for (let i = 0; i < 10; i += 1) {
  const buf = await page.screenshot({ clip });
  hashes.push(createHash("md5").update(buf).digest("hex").slice(0, 8));
  boxes.push(
    await page.evaluate(() => {
      const m = document.querySelector(".pet-mascot");
      if (!m) return null;
      const r = m.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    }),
  );
  await page.waitForTimeout(2200);
}
console.log(JSON.stringify({ hashes, distinctHashes: new Set(hashes).size, boxes }, null, 2));
await page.screenshot({ path: "shots/tmp-hub-pet-full.png" });
await browser.close();
