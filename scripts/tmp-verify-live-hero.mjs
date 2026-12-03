import { chromium } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ headless: true });
const out = [];

async function run(label, viewport, isMobile) {
  const ctx = await browser.newContext({ viewport, isMobile: !!isMobile, hasTouch: !!isMobile, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    const card = page.getByRole("button", { name: /林一/ }).first();
    if (await card.count()) { await card.click(); await page.waitForTimeout(1200); }
    await page.waitForSelector(".app-shell", { timeout: 20000 });
    if (isMobile) {
      await page.locator("text=发现 >> visible=true").last().click({ force: true });
      await page.waitForTimeout(700);
      await page.locator("text=小程序 >> visible=true").first().click({ force: true });
    } else {
      const discover = page.getByRole("button", { name: "发现", exact: true });
      if (await discover.count()) { await discover.first().click(); await page.waitForTimeout(400); }
      await page.getByRole("button", { name: "打开小程序" }).first().click();
    }
    await page.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 15000 });
    await page.waitForTimeout(900);
    const info = await page.evaluate(() => {
      const hero = document.querySelector(".mini-hero");
      const cs = hero && getComputedStyle(hero);
      const r = hero && hero.getBoundingClientRect();
      const title = hero && hero.querySelector("h1,h2,h3,.mini-hero-title");
      const btns = [...document.querySelectorAll(".mini-hero button")].map((b) => {
        const br = b.getBoundingClientRect();
        return { t: b.innerText.replace(/\s+/g, " ").trim().slice(0, 10), w: Math.round(br.width), h: Math.round(br.height) };
      });
      return {
        cards: document.querySelectorAll(".mini-card").length,
        heroBg: cs?.backgroundImage.slice(0, 120),
        heroSize: r && { w: Math.round(r.width), h: Math.round(r.height) },
        titleFont: title && getComputedStyle(title).fontSize,
        titleLines: title && Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight || "1")),
        heroButtons: btns,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        minTouch: btns.length ? Math.min(...btns.map((b) => b.h)) : null,
        artVisible: !!document.querySelector(".mini-hero .mini-hero-art, .mini-hero .mini-cover-stack"),
      };
    });
    await page.screenshot({ path: `/tmp/live-${label}.png` });
    out.push({ label, ok: true, ...info, errs: errs.slice(0, 3) });
  } catch (e) {
    await page.screenshot({ path: `/tmp/live-${label}-fail.png` }).catch(() => {});
    out.push({ label, ok: false, error: String(e).slice(0, 200) });
  }
  await ctx.close();
}

await run("phone-390", { width: 390, height: 844 }, true);
await run("phone-360", { width: 360, height: 740 }, true);
await browser.close();
console.log(JSON.stringify(out, null, 2));
