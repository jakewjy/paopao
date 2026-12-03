// 临时校验脚本：小程序主页上，漫游中的 AI 宠物是否遮挡卡片 / 拦截点击。
import { chromium } from "playwright";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8831").replace(/\/$/, "");
const PHONE = "13800000001";
const CODE = "123456";

const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ phone: PHONE, code: CODE }),
}).then((r) => r.json());
if (!login?.token) throw new Error(`登录失败 ${JSON.stringify(login)}`);
const token = login.token;
const userId = login.user?.id;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

await page.addInitScript(
  ([tk, uid]) => {
    localStorage.setItem("paopao_token", tk);
    if (!localStorage.getItem(`paopao-ai-pet-v1:${uid}`)) {
      localStorage.setItem(
        `paopao-ai-pet-v1:${uid}`,
        JSON.stringify({ roaming: true, voice: { enabled: false } }),
      );
    }
  },
  [token, userId],
);

await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".app-shell", { timeout: 20000 });
await page.waitForTimeout(800);
await page.locator('.sidebar-foot [aria-label="打开小程序"]').click({ timeout: 8000 });
await page.waitForSelector('[data-testid="miniapps-view"]', { timeout: 20000 });
await page.waitForTimeout(1200);

const samples = [];
for (let i = 0; i < 32; i += 1) {
  const snap = await page.evaluate(() => {
    const pet = document.querySelector('[data-testid="ai-pet"]');
    if (!pet) return { pet: null };
    const p = pet.getBoundingClientRect();
    const bubble = document.querySelector('[data-testid="ai-pet-notification"]');
    const cards = [
      ...document.querySelectorAll(
        '.miniapps-scroll .mini-card-cover-wrap, .miniapps-scroll .mini-card-body, .miniapps-scroll button, .miniapps-scroll a',
      ),
    ];
    const inView = cards
      .map((n) => ({ n, r: n.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < innerHeight);
    let worst = { area: 0, label: "" };
    let centreHit = null;
    for (const { r } of inView) {
      const w = Math.min(p.right, r.right) - Math.max(p.left, r.left);
      const h = Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top);
      const area = w > 0 && h > 0 ? w * h : 0;
      const ratio = area / (r.width * r.height || 1);
      if (ratio > worst.area) worst = { area: ratio, label: `${Math.round(r.width)}x${Math.round(r.height)}` };
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx > p.left && cx < p.right && cy > p.top && cy < p.bottom) {
        const top = document.elementFromPoint(cx, cy);
        if (top && pet.contains(top)) centreHit = { cx, cy };
      }
    }
    return {
      pet: { x: p.left, y: p.top, w: p.width, h: p.height },
      gliding: pet.dataset.gliding ?? null,
      anchorStyle: (() => {
        const a = document.querySelector(".ai-pet-anchor");
        if (!a) return null;
        const cs = getComputedStyle(a);
        return { left: cs.left, top: cs.top, transform: cs.transform };
      })(),
      bubble: bubble
        ? {
            pointerEvents: getComputedStyle(bubble).pointerEvents,
            visible: getComputedStyle(bubble).display !== "none",
          }
        : null,
      cardCount: inView.length,
      worstOverlap: Math.round(worst.area * 1000) / 1000,
      centreHit: Boolean(centreHit),
    };
  });
  samples.push(snap);
  await page.waitForTimeout(600);
}

const withPet = samples.filter((s) => s.pet);
const moved = new Set(withPet.map((s) => `${Math.round(s.pet.x)},${Math.round(s.pet.y)}`)).size;
const overlap = Math.max(...withPet.map((s) => s.worstOverlap));
const centreHits = withPet.filter((s) => s.centreHit).length;
const bubblePE = [...new Set(withPet.map((s) => s.bubble?.pointerEvents ?? "none"))];
console.log(
  JSON.stringify(
    {
      samples: samples.length,
      petVisible: withPet.length,
      distinctPositions: moved,
      cardCountSeen: Math.max(...withPet.map((s) => s.cardCount)),
      maxCardOverlapRatio: overlap,
      petCoveredCardCentreSamples: centreHits,
      bubblePointerEvents: bubblePE,
      glided: withPet.some((s) => s.gliding === "true"),
      consoleErrors: errors.slice(0, 5),
    },
    null,
    2,
  ),
);

await page.screenshot({ path: "shots/tmp-hub-overlap.png" });
await browser.close();
