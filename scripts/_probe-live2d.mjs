// 临时探针：验证 Live2D 角色在桌宠里能渲染、有动作变化（用完可删）
import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";

const out = "dsh-scratchpad/pet3d-probe";
mkdirSync(out, { recursive: true });
const h = (b) => createHash("sha1").update(b).digest("hex").slice(0, 12);
const exe = process.env.HOME + "/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

const b = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-gpu-sandbox"],
});
const ctx = await b.newContext({ viewport: { width: 1440, height: 960 } });
const p = await ctx.newPage();
const errs = [], bad = [];
p.on("pageerror", (e) => errs.push("pageerror: " + e.message.slice(0, 160)));
p.on("console", (m) => { if (m.type() === "error") errs.push("console: " + m.text().slice(0, 160)); });
p.on("response", (r) => { if (r.status() >= 400) bad.push(r.status() + " " + r.url().slice(-70)); });

await p.goto("http://127.0.0.1:8788/", { waitUntil: "networkidle" });
await p.waitForTimeout(800);
await p.locator(".demo-account").first().click();
await p.waitForSelector("#paopao-pet3d", { timeout: 20000 });
await p.waitForTimeout(2500);

const chars = await p.evaluate(() => window.PAOPAO_PET3D.characters());
const l2d = chars.filter((c) => ["hiyori", "haru", "chitose", "epsilon", "miara"].includes(c.slug));
console.log("角色总数:", chars.length, "| Live2D 已注册:", l2d.map((c) => c.slug).join(", "));

function l2dStats(name, withHash) {
  // 读 PIXI 画布像素，判断是否真的画了东西；withHash 时返回像素哈希用于判动
  return p.evaluate(({ slug, withHash }) => {
    const sr = document.querySelector("#paopao-pet3d")?.shadowRoot;
    const cv = sr?.querySelector("canvas.pet-l2d");
    if (!cv) return { err: "no .pet-l2d canvas" };
    const gl = cv.getContext("webgl2") || cv.getContext("webgl");
    if (!gl) return { err: "no gl" };
    const w = gl.drawingBufferWidth, hh = gl.drawingBufferHeight;
    const px = new Uint8Array(w * hh * 4);
    gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let sum = 0, n = 0, opaque = 0;
    for (let i = 0; i < px.length; i += 4 * 61) {
      if (px[i + 3] > 8) { opaque++; sum += (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000; n++; }
    }
    let hash = "";
    if (withHash) {
      let acc = 0;
      for (let i = 0; i < px.length; i += 997 * 4) acc = (acc * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) | 0;
      hash = String(acc);
    }
    return { slug, w, hh, opaque, avg: n ? Math.round(sum / n) : 0, hash };
  }, { slug: name, withHash });
}

for (const slug of ["hiyori", "haru", "chitose", "epsilon", "miara"]) {
  const ok = await p.evaluate((s) => window.PAOPAO_PET3D.selectCharacter(s), slug);
  await p.waitForTimeout(3200);
  const cur = await p.evaluate(() => window.PAOPAO_PET3D.current?.slug);
  const s1 = await l2dStats(slug, true);
  await p.waitForTimeout(1200);
  const s2 = await l2dStats(slug, true);
  const bb = await p.evaluate(() => {
    const el = document.querySelector("#paopao-pet3d")?.shadowRoot?.querySelector("#pet");
    const r = el?.getBoundingClientRect();
    return r ? { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: r.width + 16, height: r.height + 16 } : null;
  });
  console.log(`${slug}: select=${ok} cur=${cur} px=${JSON.stringify({ ...s1, hash: undefined })} 动了=${s1.hash !== s2.hash}`);
  if (bb) await p.screenshot({ path: `${out}/l2d-${slug}.png`, clip: bb });
}

console.log("404/5xx:", bad.length ? [...new Set(bad)].slice(0, 8).join(" | ") : "无");
console.log("JS 报错:", errs.length ? [...new Set(errs)].slice(0, 6).join("\n") : "无");
await b.close();
