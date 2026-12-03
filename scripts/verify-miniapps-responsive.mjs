/** 小程序页多端校验：横向溢出 + hero 布局占位 + 截图。 */
import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE || "http://127.0.0.1:8788";
const OUT = "shots/miniapps-responsive";
fs.mkdirSync(OUT, { recursive: true });

const cases = [
  { name: "phone-360", width: 360, height: 780 },
  { name: "phone-393", width: 393, height: 852 },
  { name: "phone-430", width: 430, height: 932 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "tablet-1024", width: 1024, height: 768 },
  { name: "laptop-1280", width: 1280, height: 800 },
  { name: "desktop-1512", width: 1512, height: 900 },
];

const browser = await chromium.launch({ headless: true });
const report = [];

for (const c of cases) {
  const page = await browser.newPage({ viewport: { width: c.width, height: c.height } });
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(400);

  // 打开小程序页（侧栏 rail / dock / 发现卡片都带这个 aria-label）
  const discoverTab = page.locator('[data-tab="discover"]:visible').first();
  if (await discoverTab.count()) {
    await discoverTab.click();
    await page.waitForTimeout(400);
  }
  const entry = page.locator('button[aria-label="打开小程序"]:visible').first();
  await entry.click();
  await page.waitForSelector(".mini-hero", { timeout: 8000 });
  await page.waitForTimeout(500);

  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const hero = document.querySelector(".mini-hero");
    const copy = document.querySelector(".mini-hero-copy");
    const art = document.querySelector(".mini-hero-art");
    const actions = document.querySelector(".mini-hero-actions");
    const stats = document.querySelector(".mini-hero-stats");
    const r = (el) => (el ? el.getBoundingClientRect().toJSON() : null);
    const clipped = [...document.querySelectorAll(".mini-hero h2, .mini-hero p, .mini-hero-stats span, .mini-hero-actions button")]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        const parent = el.parentElement.getBoundingClientRect();
        return box.right > parent.right + 1 || box.left < parent.left - 1 || el.scrollWidth > el.clientWidth + 1;
      })
      .map((el) => el.className || el.tagName);
    return {
      scrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      overflowX: doc.scrollWidth - window.innerWidth,
      hero: r(hero),
      copy: r(copy),
      art: r(art),
      actions: r(actions),
      stats: r(stats),
      actionsWrapped: actions ? actions.getBoundingClientRect().height > 56 : null,
      clipped,
      heroBg: hero ? getComputedStyle(hero).backgroundImage.slice(0, 120) : null,
    };
  });

  await page.screenshot({ path: `${OUT}/${c.name}.png`, fullPage: false });
  report.push({ ...c, ...metrics });
  await page.close();
}

fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
for (const r of report) {
  console.log(
    `${r.name.padEnd(14)} overflow=${String(r.overflowX).padStart(3)} hero=${Math.round(r.hero.width)}x${Math.round(r.hero.height)} art=${r.art ? Math.round(r.art.width) + "x" + Math.round(r.art.height) : "hidden"} actions="${Math.round(r.actions.width)}x${Math.round(r.actions.height)}" clipped=${r.clipped.length ? r.clipped.join(",") : "-"}`
  );
}
await browser.close();
