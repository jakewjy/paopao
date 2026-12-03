import { chromium } from "playwright";
const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const b = await chromium.launch({ headless: true });
const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
await p.goto(base, { waitUntil: "networkidle" });
const card = p.getByRole("button", { name: /林一/ }).first();
if (await card.count()) { await card.click(); await p.waitForSelector(".app-shell", { timeout: 20000 }); await p.waitForTimeout(500); }
const d = p.getByRole("button", { name: "发现", exact: true });
if (await d.count()) { await d.first().click(); await p.waitForTimeout(300); }
await p.getByRole("button", { name: "打开小程序" }).first().click();
await p.waitForSelector('[data-testid="miniapps-hub"]', { timeout: 15000 });
await p.waitForTimeout(600);
const info = await p.evaluate(() => {
  const c = document.querySelector(".mini-cover");
  const cs = getComputedStyle(c);
  const kids = [...c.querySelectorAll("*")].slice(0, 6).map((k) => {
    const kcs = getComputedStyle(k);
    return { cls: k.className?.baseVal ?? k.className, bg: kcs.backgroundColor, fill: kcs.fill, tag: k.tagName };
  });
  return { bgImg: cs.backgroundImage.slice(0, 260), bgColor: cs.backgroundColor, kids };
});
console.log(JSON.stringify(info, null, 1));
await b.close();
