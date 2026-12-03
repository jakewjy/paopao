// 小程序大厅多端兼容验证：桌面 / 平板 / 手机多种宽度下截图 + 溢出 + hero 背景中性度检查。
import fs from "node:fs";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8788";
const OUT = "shots/hub-check";
fs.mkdirSync(OUT, { recursive: true });

const cases = [
  { name: "desk-1440", width: 1440, height: 900, mobile: false },
  { name: "desk-1280", width: 1280, height: 800, mobile: false },
  { name: "desk-1024", width: 1024, height: 768, mobile: false },
  { name: "tab-768", width: 768, height: 1024, mobile: true },
  { name: "phone-430", width: 430, height: 932, mobile: true },
  { name: "phone-390", width: 390, height: 844, mobile: true },
  { name: "phone-360", width: 360, height: 740, mobile: true },
];

const browser = await chromium.launch({ headless: true });
const report = [];

/** 从 backgroundImage 字符串里抠出所有 rgb() 并算最大饱和度，用来判断「还是不是彩色底」。 */
function maxSaturation(bg) {
  const found = bg.match(/rgba?\(([^)]+)\)/g) ?? [];
  let max = 0;
  for (const item of found) {
    const [r, g, b, a] = item
      .replace(/rgba?\(|\)/g, "")
      .split(",")
      .map((v) => Number(v.trim()));
    if (a === 0) continue;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    max = Math.max(max, mx === 0 ? 0 : (mx - mn) / mx);
  }
  return Number(max.toFixed(3));
}

for (const c of cases) {
  const ctx = await browser.newContext({
    viewport: { width: c.width, height: c.height },
    deviceScaleFactor: 1,
    isMobile: c.mobile,
    hasTouch: c.mobile,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const demo = page.getByRole("button", { name: /林一/ }).first();
  if (await demo.count()) {
    await demo.click();
    await page.waitForSelector(".app-shell", { timeout: 20000 });
    await page.waitForTimeout(700);
  }

  // 桌面走侧边栏「打开小程序」，窄屏先切到「发现」再从卡片进
  const direct = page.locator('[aria-label="打开小程序"]:visible').first();
  if (!(await direct.count())) {
    const discover = page.getByRole("button", { name: /^发现/ }).first();
    if (await discover.count()) {
      await discover.click();
      await page.waitForTimeout(700);
    }
  }
  await page.locator('[aria-label="打开小程序"]:visible').first().click({ timeout: 15000 });
  await page.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 20000 });
  await page.waitForTimeout(1000);

  const metrics = await page.evaluate(() => {
    const hero = document.querySelector(".mini-hero");
    const heroCS = hero ? getComputedStyle(hero) : null;
    const h2 = document.querySelector(".mini-hero-copy h2");
    const docW = document.documentElement.scrollWidth;
    const viewW = window.innerWidth;
    const overflow = [];
    document.querySelectorAll(".miniapps-view *").forEach((el) => {
      // SVG 内部图形会按 viewBox 超出容器，但容器 overflow:hidden 已经裁掉，不算真溢出
      if (el.ownerSVGElement) return;
      // 封面插画容器自带 overflow:hidden，内部装饰越界同样不算
      if (el.closest(".mini-cover")) return;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      if (r.right > viewW + 1.5 || r.left < -1.5) {
        overflow.push({
          tag: el.tagName,
          cls: String(el.className).slice(0, 48),
          left: Math.round(r.left),
          right: Math.round(r.right),
        });
      }
    });
    return {
      docW,
      viewW,
      hScroll: docW > viewW + 1,
      heroBg: heroCS?.backgroundImage ?? "",
      heroColor: heroCS?.color ?? "",
      heroTitleSize: h2 ? getComputedStyle(h2).fontSize : null,
      heroTitleColor: h2 ? getComputedStyle(h2).color : null,
      heroRect: hero ? { w: Math.round(hero.getBoundingClientRect().width), h: Math.round(hero.getBoundingClientRect().height) } : null,
      overflow: overflow.slice(0, 6),
      overflowCount: overflow.length,
      tileVisible: (() => {
        const art = document.querySelector(".mini-hero-art");
        if (!art) return false;
        const cs = getComputedStyle(art);
        return cs.display !== "none" && art.getBoundingClientRect().width > 0;
      })(),
    };
  });

  // 截 hero + 首屏卡片
  await page.screenshot({ path: `${OUT}/${c.name}.png` });
  const heroBox = await page.locator(".mini-hero").boundingBox();
  if (heroBox) {
    await page.screenshot({
      path: `${OUT}/${c.name}-hero.png`,
      clip: {
        x: Math.max(0, heroBox.x - 4),
        y: Math.max(0, heroBox.y - 4),
        width: Math.min(c.width, heroBox.width + 8),
        height: Math.min(heroBox.height + 8, 720),
      },
    });
  }

  report.push({
    case: c.name,
    size: `${c.width}x${c.height}`,
    ...metrics,
    heroMaxSaturation: maxSaturation(metrics.heroBg),
    consoleErrors: errors.slice(0, 3),
  });
  await ctx.close();
}

fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.map(({ overflow, ...rest }) => rest), null, 2));
console.log("\n溢出明细：");
for (const r of report) if (r.overflowCount) console.log(r.case, r.overflowCount, JSON.stringify(r.overflow.slice(0, 4)));
await browser.close();
