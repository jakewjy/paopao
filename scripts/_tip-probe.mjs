import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1080, height: 800 }, deviceScaleFactor: 1 });
await page.goto("http://127.0.0.1:8787", { waitUntil: "networkidle" });
await page.waitForTimeout(600);
const found = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("body *").forEach((el) => {
    const t = (el.textContent || "").trim();
    if (!t || t.length > 40) return;
    const cs = getComputedStyle(el);
    if (cs.position !== "fixed" && cs.position !== "absolute") return;
    const r = el.getBoundingClientRect();
    if (r.top > 300 || r.width < 40 || r.height < 14) return;
    if (cs.visibility === "hidden" || cs.opacity === "0") return;
    out.push({ cls: el.className?.toString().slice(0, 60), t, top: Math.round(r.top), left: Math.round(r.left) });
  });
  return out.slice(0, 12);
});
console.log(JSON.stringify(found, null, 1));
await browser.close();
