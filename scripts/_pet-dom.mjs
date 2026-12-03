import { chromium } from "playwright";
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8831").replace(/\/$/, "");
const login = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: "13800000001", code: "123456" }) }).then(r => r.json());
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(([tk, uid]) => { localStorage.setItem("paopao_token", tk); localStorage.setItem(`paopao-ai-pet-v1:${uid}`, JSON.stringify({ roam: true, voice: { enabled: false } })); }, [login.token, login.user?.id]);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".app-shell", { timeout: 20000 });
await page.locator('.sidebar-foot [aria-label="打开小程序"]').click();
await page.waitForSelector('[data-testid="miniapps-view"]');
await page.waitForTimeout(1500);
console.log(await page.evaluate(() => {
  const roots = document.querySelectorAll(".ai-pet");
  const out = [];
  roots.forEach((root) => {
    const cs = getComputedStyle(root);
    const r = root.getBoundingClientRect();
    out.push({
      cls: root.className,
      display: cs.display, position: cs.position, w: r.width, h: r.height,
      html: root.outerHTML.slice(0, 600),
      kids: [...root.querySelectorAll("*")].slice(0, 8).map(k => {
        const kr = k.getBoundingClientRect();
        return { cls: String(k.className).slice(0,40), tag: k.tagName, w: Math.round(kr.width), h: Math.round(kr.height), x: Math.round(kr.x), y: Math.round(kr.y) };
      }),
    });
  });
  return JSON.stringify({ count: roots.length, out }, null, 2);
}));
await browser.close();
