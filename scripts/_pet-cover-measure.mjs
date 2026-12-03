// 临时脚本：量出宠物在本周最火区域的真实包围盒，判断是否压住卡片 / 拦截点击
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
    localStorage.setItem(`paopao-ai-pet-v1:${uid}`, JSON.stringify({ roam: true, voice: { enabled: false } }));
  },
  [login.token, login.user?.id],
);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".app-shell", { timeout: 20000 });
await page.locator('.sidebar-foot [aria-label="打开小程序"]').click();
await page.waitForSelector('[data-testid="miniapps-view"]');
await page.waitForTimeout(1500);

const snap = await page.evaluate(() => {
  const root = document.querySelector(".ai-pet");
  const visible = [];
  if (root) {
    for (const el of root.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 20 && r.height > 20 && getComputedStyle(el).visibility !== "hidden") {
        visible.push({ cls: String(el.className).slice(0, 60), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
  }
  const cards = [...document.querySelectorAll(".mini-card-cover-wrap")].map((n) => {
    const r = n.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), label: n.closest("a,button,li,article,div")?.textContent?.slice(0, 6) ?? "" };
  });
  const petNode = document.querySelector('[data-testid="ai-pet"]');
  const hits = cards.map((c) => {
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    const top = document.elementFromPoint(cx, cy);
    return { card: c, topIsPet: Boolean(top && petNode && petNode.contains(top)), top: top?.className?.toString().slice(0, 40) ?? null };
  });
  const pe = petNode ? getComputedStyle(petNode).pointerEvents : null;
  const rootPe = root ? getComputedStyle(root).pointerEvents : null;
  return { visible: visible.slice(0, 12), cards: cards.length, hits: hits.filter((h) => h.topIsPet), pe, rootPe };
});
console.log(JSON.stringify(snap, null, 2));
await browser.close();
