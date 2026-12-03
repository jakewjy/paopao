import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";

const out = "dsh-scratchpad/pet3d-probe";
mkdirSync(out, { recursive: true });
const h = (b) => createHash("sha1").update(b).digest("hex").slice(0, 12);

const b = await chromium.launch({ headless: true });
const ctx = await b.newContext({ viewport: { width: 1440, height: 960 } });
const p = await ctx.newPage();
const errs = [], bad = [];
p.on("pageerror", (e) => errs.push("pageerror: " + e.message));
p.on("console", (m) => { if (m.type() === "error") errs.push("console: " + m.text().slice(0, 200)); });
p.on("response", (r) => { if (r.status() >= 400) bad.push(r.status() + " " + r.url().replace("http://127.0.0.1:8788", "")); });

await p.goto("http://127.0.0.1:8788/", { waitUntil: "networkidle" });
await p.waitForTimeout(800);
await p.locator(".demo-account").first().click();
await p.waitForSelector(".app-shell", { timeout: 20000 });
await p.waitForSelector("#paopao-pet3d", { timeout: 20000 });
await p.waitForTimeout(2600);

const chars = await p.evaluate(() => window.PAOPAO_PET3D.characters());
console.log("角色总数:", chars.length, "| 含 girlcream:", chars.some((c) => c.slug === "girlcream"));
console.log("列表:", chars.map((c) => c.slug).join(", "));

await p.evaluate(() => window.PAOPAO_PET3D.openSkins());
await p.waitForTimeout(600);
const cards = await p.locator("#paopao-pet3d >>> .skin-card").count().catch(() => -1);
console.log("皮肤卡片数:", cards);
await p.screenshot({ path: `${out}/01-drawer.png` });

await p.evaluate(() => window.PAOPAO_PET3D.selectCharacter("girlcream"));
await p.waitForTimeout(3000);
console.log("current:", await p.evaluate(() => window.PAOPAO_PET3D.current?.slug));

// canvas 像素方差（判断非黑屏/非空白）
const variance = await p.evaluate(() => {
  const sr = document.querySelector("#paopao-pet3d")?.shadowRoot;
  const cv = sr?.querySelector("canvas");
  if (!cv) return null;
  const gl = cv.getContext("webgl2") || cv.getContext("webgl");
  if (!gl) return null;
  const w = gl.drawingBufferWidth, hh = gl.drawingBufferHeight;
  const px = new Uint8Array(w * hh * 4);
  gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let min = 255, max = 0, sum = 0, n = 0, opaque = 0;
  for (let i = 0; i < px.length; i += 4 * 97) {
    const a = px[i + 3];
    if (a > 8) { opaque++; const lum = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000; if (lum < min) min = lum; if (lum > max) max = lum; sum += lum; n++; }
  }
  return { w, hh, sampled: n, opaque, min: Math.round(min), max: Math.round(max), avg: n ? Math.round(sum / n) : 0 };
});
console.log("canvas 采样:", JSON.stringify(variance));

const pet = p.locator("#paopao-pet3d").locator("#pet").first();
const bb = await pet.boundingBox();
console.log("pet bbox:", bb && JSON.stringify({ w: Math.round(bb.width), h: Math.round(bb.height) }));
const s1 = await pet.screenshot(); await p.waitForTimeout(1600);
const s2 = await pet.screenshot(); await p.waitForTimeout(1600);
const s3 = await pet.screenshot();
console.log("帧哈希:", h(s1), h(s2), h(s3), "| 三帧全同:", h(s1) === h(s2) && h(s2) === h(s3));
await p.screenshot({ path: `${out}/02-girlcream-full.png` });
await pet.screenshot({ path: `${out}/03-girlcream-pet.png` });

console.log("404/5xx:", bad.length ? [...new Set(bad)].join(" | ") : "无");
console.log("JS 报错:", errs.length ? errs.slice(0, 5).join("\n") : "无");
await b.close();
