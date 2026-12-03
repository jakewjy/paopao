import { chromium } from "playwright";
const SHOTS = "/Users/jakewang/WorkBuddy/2026-12-02-15-29-40/paopao/shots";

function lum(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function parse(str) {
  const m = str.match(/rgba?\(([^)]+)\)/);
  const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
  return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 };
}
function over(top, bottom) {
  return top.rgb.map((c, i) => c * top.a + bottom.rgb[i] * (1 - top.a));
}
function ratio(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const browser = await chromium.launch({ headless: true });
for (const [label, appearance, theme] of [
  ["light-blue", "light", "default"],
  ["graphite-dark", "dark", "graphite"],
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
  await page.waitForTimeout(900);
  await page.locator(".message-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.waitForTimeout(300);

  const data = await page.evaluate(() => {
    const chip = document.querySelector(".message-row.own .file-warn");
    const bubble = document.querySelector(".message-row.own .message-bubble");
    const cs = getComputedStyle(chip);
    const bs = getComputedStyle(bubble);
    return { chipColor: cs.color, chipBg: cs.backgroundColor, bubbleBg: bs.backgroundColor, text: chip.textContent };
  });
  const chipColor = parse(data.chipColor);
  const bubble = parse(data.bubbleBg);
  const chipBg = over(parse(data.chipBg), bubble);
  console.log(
    label,
    "| chip text:", data.chipColor,
    "| effective chip bg:", chipBg.map((v) => Math.round(v)).join(","),
    "| contrast:", ratio(chipColor.rgb, chipBg).toFixed(2)
  );
  const bubbleEl = page.locator(".message-row.own .message-bubble").last();
  await bubbleEl.screenshot({ path: `${SHOTS}/chip-${label}.png` });
  await ctx.close();
}
await browser.close();
