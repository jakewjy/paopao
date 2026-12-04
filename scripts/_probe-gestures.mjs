// 临时探针：验证 VRM 背手/叉腰/摸头 + Live2D 手势/眼神跟随（用完可删）
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const out = "dsh-scratchpad/pet3d-probe";
mkdirSync(out, { recursive: true });
const exe = process.env.HOME + "/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-gpu-sandbox"],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const p = await ctx.newPage();
const errs = [];
p.on("pageerror", (e) => errs.push("pageerror: " + e.message.slice(0, 180)));
p.on("console", (m) => { if (m.type() === "error") errs.push("console: " + m.text().slice(0, 180)); });

await p.goto("http://127.0.0.1:8788/", { waitUntil: "networkidle" });
await p.waitForTimeout(800);
await p.locator(".demo-account").first().click();
await p.waitForSelector("#paopao-pet3d", { timeout: 20000 });
await p.waitForTimeout(2500);

async function petShot(name) {
  const bb = await p.evaluate(() => {
    const el = document.querySelector("#paopao-pet3d")?.shadowRoot?.querySelector("#pet");
    const r = el?.getBoundingClientRect();
    return r ? { x: Math.max(0, r.x - 6), y: Math.max(0, r.y - 6), width: r.width + 12, height: r.height + 12 } : null;
  });
  if (bb) await p.screenshot({ path: `${out}/${name}.png`, clip: bb });
  console.log("shot", name);
}

// —— VRM 手势 ——
for (const slug of ["violet", "agnes"]) {
  await p.evaluate((s) => window.PAOPAO_PET3D.selectCharacter(s), slug);
  await p.waitForTimeout(3200);
  await petShot(`${slug}-idle`);
  await p.evaluate((s) => window.PAOPAO_PET3D.action(s), "behind");
  await p.waitForTimeout(1100);
  await petShot(`${slug}-behind`);
  await p.waitForTimeout(7000);
  await p.evaluate((s) => window.PAOPAO_PET3D.action(s), "hip");
  await p.waitForTimeout(1100);
  await petShot(`${slug}-hip`);
  await p.evaluate((s) => window.PAOPAO_PET3D.action(s), "pat");
  await p.waitForTimeout(700);
  await petShot(`${slug}-pat`);
}

// —— Live2D 手势 + 眼神 ——
for (const slug of ["hiyori", "haru", "chitose", "epsilon", "miara"]) {
  await p.evaluate((s) => window.PAOPAO_PET3D.selectCharacter(s), slug);
  await p.waitForTimeout(3000);
  await petShot(`${slug}-idle`);
  // 眼神跟随：把鼠标移到宠物右侧
  const box = await p.evaluate(() => {
    const r = document.querySelector("#paopao-pet3d")?.shadowRoot?.querySelector("#pet")?.getBoundingClientRect();
    return r ? { x: r.x + r.width, y: r.y + r.height * 0.15 } : null;
  });
  if (box) await p.mouse.move(box.x + 120, box.y);
  await p.waitForTimeout(900);
  await petShot(`${slug}-look`);
  await p.evaluate((s) => window.PAOPAO_PET3D.action(s), "wave");
  await p.waitForTimeout(1200);
  await petShot(`${slug}-gesture`);
}

console.log("JS 报错:", errs.length ? [...new Set(errs)].slice(0, 6).join("\n") : "无");
await browser.close();
