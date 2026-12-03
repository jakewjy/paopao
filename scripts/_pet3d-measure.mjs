// 临时脚本：量 3D 宠物（#paopao-pet3d Shadow DOM）在本周最火区域的真实尺寸、位置漂移与遮挡
import { chromium } from "playwright";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8831").replace(/\/$/, "");
const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ phone: "13800000001", code: "123456" }),
}).then((r) => r.json());

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(([tk]) => {
  localStorage.setItem("paopao_token", tk);
}, [login.token]);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".app-shell", { timeout: 20000 });
await page.locator('.sidebar-foot [aria-label="打开小程序"]').click();
await page.waitForSelector('[data-testid="miniapps-view"]');
await page.waitForTimeout(1200);

const probe = () =>
  page.evaluate(() => {
    const host = document.getElementById("paopao-pet3d");
    if (!host || host.hidden) return { mounted: false };
    const canvas = host.shadowRoot?.querySelector("canvas");
    const cr = canvas?.getBoundingClientRect();
    const inner = host.shadowRoot?.querySelector(".pet, .pet-wrap, .stage, .canvas-wrap, .canvasWrap");
    const ir = inner?.getBoundingClientRect();
    const petNode = host.shadowRoot?.querySelector(".pet-root, .pet, canvas") ?? canvas;
    const cards = [...document.querySelectorAll(".mini-card-cover-wrap")];
    const hits = [];
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (cr && r.right > cr.left && r.left < cr.right && r.bottom > cr.top && r.top < cr.bottom) {
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        hits.push({
          card: (c.closest("a,button,li,div")?.textContent ?? "").replace(/\s+/g, "").slice(0, 10),
          topIsPet: Boolean(top && (host.contains(top) || top.tagName === "PAOPAO-PET3D")),
        });
      }
    }
    return {
      mounted: true,
      canvas: cr && { x: Math.round(cr.x), y: Math.round(cr.y), w: Math.round(cr.width), h: Math.round(cr.height) },
      wrap: ir && { x: Math.round(ir.x), y: Math.round(ir.y), w: Math.round(ir.width), h: Math.round(ir.height) },
      cardOverlapCount: hits.length,
      hits,
      petTag: petNode?.tagName ?? null,
    };
  });

const samples = [];
for (let i = 0; i < 6; i += 1) {
  samples.push(await probe());
  if (i === 0) await page.screenshot({ path: "shots/pet3d-mini-t0.png" });
  await page.waitForTimeout(3000);
}
await page.screenshot({ path: "shots/pet3d-mini-t18.png" });
console.log(JSON.stringify(samples, null, 2));
await browser.close();
