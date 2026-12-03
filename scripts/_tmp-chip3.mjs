import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });

const probe = () => {
  const parse = (s) => {
    s = s.trim();
    let m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = s.match(/^color\(srgb\s+([^)]+)\)$/);
    if (m) {
      const p = m[1].split(/[\s\/]+/).filter(Boolean).map(Number);
      return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 };
    }
    return null;
  };
  const lum = (c) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const over = (top, bot) => ({
    r: top.r * top.a + bot.r * (1 - top.a),
    g: top.g * top.a + bot.g * (1 - top.a),
    b: top.b * top.a + bot.b * (1 - top.a),
    a: 1,
  });
  const ratio = (x, y) => {
    const a = lum(x), b = lum(y);
    const [hi, lo] = a > b ? [a, b] : [b, a];
    return (hi + 0.05) / (lo + 0.05);
  };

  const chip = document.querySelector(".message-row.own .file-warn");
  const chipColor = parse(getComputedStyle(chip).color);
  const chipBg = parse(getComputedStyle(chip).backgroundColor);

  // 往上找不透明背景，逐层合成
  let layers = [];
  let node = chip.parentElement;
  let base = null;
  while (node) {
    const cs = getComputedStyle(node);
    const bg = parse(cs.backgroundColor);
    if (bg && bg.a > 0) {
      layers.push(bg);
      if (bg.a >= 0.999) break;
    }
    node = node.parentElement;
  }
  // 自底向上合成
  base = { r: 255, g: 255, b: 255, a: 1 };
  for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
  const chipSurface = over(chipBg, base);
  const textOnChip = over(chipColor, chipSurface);
  return {
    chipColor: getComputedStyle(chip).color,
    chipBg: getComputedStyle(chip).backgroundColor,
    base: `rgb(${base.r.toFixed(0)},${base.g.toFixed(0)},${base.b.toFixed(0)})`,
    surface: `rgb(${chipSurface.r.toFixed(0)},${chipSurface.g.toFixed(0)},${chipSurface.b.toFixed(0)})`,
    fraction: +ratio(textOnChip, chipSurface).toFixed(2),
    fontPx: getComputedStyle(chip).fontSize,
    weight: getComputedStyle(chip).fontWeight,
  };
};

for (const [label, appearance, theme] of [
  ["浅色·默认蓝气泡", "light", "default"],
  ["深色·石墨", "dark", "graphite"],
]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(([a, t]) => {
    window.localStorage.setItem("paopao-appearance", a);
    window.localStorage.setItem("paopao-theme", t);
  }, [appearance, theme]);
  await page.goto("http://127.0.0.1:8805", { waitUntil: "networkidle" });
  await page.locator(".demo-account", { hasText: "13800000001" }).first().click();
  await page.waitForSelector(".app-shell");
  await page.locator(".conversation-list .conversation", { hasText: "文件传输助手" }).first().click();
  await page.waitForTimeout(800);
  const r = await page.evaluate(probe);
  console.log(label, r);
  await page
    .locator(".message-row.own .message-bubble")
    .last()
    .screenshot({ path: `/Users/jakewang/WorkBuddy/2026-12-02-15-29-40/paopao/shots/chip-${appearance === "light" ? "light" : "graphite"}.png` });
  await ctx.close();
}
await browser.close();
