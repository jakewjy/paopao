/**
 * 临时探针：验证 pet-widget 新增 2D sprite 角色「奶油双马尾」(girlcream)。
 * 1. 桌宠抽屉里出现第 11 张皮肤卡；
 * 2. selectCharacter('girlcream') 后 canvas 里渲染出立绘（非黑屏、有像素）；
 * 3. idle 两帧循环（offset 变化）；
 * 4. 截图人工检查。
 * 用法：BASE=http://127.0.0.1:8788 node scripts/_pet3d-probe.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8788";
const out = process.env.OUT ?? "dsh-scratchpad/pet3d-probe";

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push("console: " + m.text());
});

await page.goto(base + "/", { waitUntil: "networkidle" });
await page.locator(".demo-account").first().click();
await page.waitForSelector(".app-shell");
await page.waitForTimeout(2500); // 等桌宠 boot + VRM 加载

// 1. 皮肤抽屉
const api = await page.evaluate(() => {
  const p = window.PAOPAO_PET3D;
  if (!p) return { ok: false };
  return { ok: true, chars: p.characters?.() ?? null, current: p.current?.slug ?? null };
});
console.log("PAOPAO_PET3D:", JSON.stringify({ ok: api.ok, current: api.current, charCount: api.chars?.length, names: api.chars?.map((c) => c.name).join(",") }));

// 打开抽屉截图（卡片应有 11 张）
await page.evaluate(() => window.PAOPAO_PET3D?.openSkins?.());
await page.waitForTimeout(400);
const drawer = page.locator("#drawer.is-open .skin-card");
const cardCount = await drawer.count();
console.log("皮肤卡片数:", cardCount);
await page.screenshot({ path: `${out}/01-drawer.png` });

// 2. 点「奶油双马尾」卡片 → 等图集加载
await page.evaluate(() => window.PAOPAO_PET3D?.selectCharacter("girlcream"));
await page.waitForTimeout(2200);
const after = await page.evaluate(() => {
  const p = window.PAOPAO_PET3D;
  return { current: p?.current?.slug ?? null, debug: p?.debug?.() ?? null };
});
console.log("切换后:", JSON.stringify(after));

// 3. canvas 像素检查（非空白）
const canvasInfo = await page.evaluate(() => {
  const cv = document.querySelector("#pet canvas") || document.querySelector("canvas");
  if (!cv) return { hasCanvas: false };
  try {
    const gl = cv.getContext("webgl2") || cv.getContext("webgl");
    if (!gl) return { hasCanvas: true, readable: false };
    const px = new Uint8Array(4 * 100);
    // 取中心附近区域读像素需要 preserveDrawingBuffer；渲染器没开——改用覆盖判断
    return { hasCanvas: true, readable: false, w: cv.width, h: cv.height };
  } catch (e) {
    return { hasCanvas: true, readable: false, err: String(e) };
  }
});
console.log("canvas:", JSON.stringify(canvasInfo));

// 4. 关抽屉，截桌宠本体（idle）
await page.evaluate(() => window.PAOPAO_PET3D?.setScale?.(1.15, true));
await page.waitForTimeout(600);
await page.screenshot({ path: `${out}/02-girlcream-idle.png` });

// 5. 让她跳一下（jumping 帧）再截图
await page.evaluate(() => window.PAOPAO_PET3D?.ask?.("跳一下"));
await page.waitForTimeout(250);
await page.screenshot({ path: `${out}/03-girlcream-jump.png` });

// 6. 打招呼（waving 帧）
await page.waitForTimeout(900);
await page.evaluate(() => window.PAOPAO_PET3D?.ask?.("挥挥手"));
await page.waitForTimeout(350);
await page.screenshot({ path: `${out}/04-girlcream-wave.png` });

console.log("errors:", errors.length ? errors.slice(0, 6) : "无");
await browser.close();
