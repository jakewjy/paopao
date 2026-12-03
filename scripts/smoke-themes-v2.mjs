/** 主题 v2 冒烟验证：预置 localStorage 主题 → 打开登录页 → 检查 data-skin + token 计算值。 */
import { chromium } from "playwright";

const base = "http://127.0.0.1:8896";

const CASES = [
  { id: "default", paper: "#f5f5f7", accent: "#007aff", expectSkin: null },
  { id: "mist", paper: "#f1f3f4", accent: "#4a6a96", expectSkin: "mist" },
  { id: "rose", paper: "#f3ebee", accent: "#b05670", expectSkin: "rose" },
  { id: "honey", paper: "#f4eee1", accent: "#b7893c", expectSkin: "honey" },
  { id: "graphite", paper: "#1b1b1e", accent: "#8fa5c0", expectSkin: "graphite" },
  { id: "midnight", paper: "#0d1117", accent: "#6d8fb5", expectSkin: "midnight" },
  { id: "obsidian", paper: "#141210", accent: "#c99a6a", expectSkin: "obsidian" },
];

const browser = await chromium.launch();
let pass = 0, fail = 0;

for (const c of CASES) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((id) => {
    try {
      if (id === "default") localStorage.removeItem("paopao-theme");
      else localStorage.setItem("paopao-theme", id);
    } catch {}
  }, c.id);

  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);

  const skin = await page.evaluate(() => document.documentElement.getAttribute("data-skin"));
  const vals = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return { paper: cs.getPropertyValue("--paper").trim(), blue: cs.getPropertyValue("--blue").trim() };
  });

  const skinOk = skin === c.expectSkin;
  const paperOk = vals.paper.toLowerCase() === c.paper.toLowerCase();
  const accentOk = vals.blue.toLowerCase() === c.accent.toLowerCase();
  const errOk = errors.length === 0;

  const ok = skinOk && paperOk && accentOk && errOk;
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${c.id.padEnd(9)} skin=${skin ?? "(无)"} paper=${vals.paper} blue=${vals.blue} consoleErr=${errors.length}`);
  if (!ok) {
    if (!skinOk) console.log(`   期望 skin=${c.expectSkin}`);
    if (!paperOk) console.log(`   期望 paper=${c.paper}`);
    if (!accentOk) console.log(`   期望 accent=${c.accent}`);
    if (!errOk) console.log(`   console: ${errors.slice(0, 3).join(" | ")}`);
  }

  // 截图几张有代表性的
  if (["mist", "rose", "graphite", "midnight"].includes(c.id)) {
    await page.screenshot({ path: `shots/themes-v2-${c.id}.png`, fullPage: false });
  }
  await ctx.close();
}

await browser.close();
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
