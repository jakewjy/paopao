// 诊断：宠物为何不漫游（临时脚本）
import { chromium } from "playwright";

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
    if (!localStorage.getItem(`paopao-ai-pet-v1:${uid}`)) {
      localStorage.setItem(
        `paopao-ai-pet-v1:${uid}`,
        JSON.stringify({ roam: true, voice: { enabled: false } }),
      );
    }
  },
  [login.token, login.user?.id],
);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".app-shell", { timeout: 20000 });
await page.locator('.sidebar-foot [aria-label="打开小程序"]').click();
await page.waitForSelector('[data-testid="miniapps-view"]');
await page.waitForTimeout(500);

const read = () =>
  page.evaluate(() => {
    const root = document.querySelector(".ai-pet");
    const anchor = document.querySelector(".ai-pet-anchor");
    const a = anchor?.getBoundingClientRect();
    const notice = document.querySelector('[data-testid="ai-pet-notification"]');
    return {
      roaming: root?.getAttribute("data-roaming") ?? null,
      gliding: root?.getAttribute("data-gliding") ?? null,
      cls: root?.className ?? null,
      anchor: a ? { x: Math.round(a.x), y: Math.round(a.y) } : null,
      noticeText: notice ? notice.textContent?.slice(0, 40) : null,
      quiet: root?.getAttribute("data-quiet") ?? null,
      hidden: root?.getAttribute("data-hidden") ?? null,
      game: root?.getAttribute("data-game") ?? null,
      docVis: document.visibilityState,
      hasFocus: document.hasFocus(),
      active: document.activeElement?.tagName +
        "." + (document.activeElement?.className || ""),
      petNodeCount: document.querySelectorAll('[data-testid="ai-pet"]').length,
      petRect: (() => {
        const b = document.querySelector('[data-testid="ai-pet"]');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y) };
      })(),
      rootRect: (() => {
        const r = root?.getBoundingClientRect();
        return r ? { x: Math.round(r.x), y: Math.round(r.y) } : null;
      })(),
    };
  });

const rows = [];
for (let i = 0; i < 40; i += 1) {
  rows.push(await read());
  await page.waitForTimeout(800);
}
console.log(JSON.stringify(rows.filter((r, i) => i === 0 || JSON.stringify(r) !== JSON.stringify(rows[i - 1])), null, 2));
await browser.close();
