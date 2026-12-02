/**
 * 桌面侧栏 dock「恋爱」入口回归探针（Bug: familiar.css 残留 display:none 隐藏入口）。
 * 检查：≥920px 时 7 个入口都可见、不溢出、点击能打开恋爱空间；1440 / 1280 / 深色 / 大字号截图；
 *       手机 390 不渲染 dock（走发现页 tile）。
 */
import { chromium, openAppAs } from "../dsh-scratchpad/audit-kit.mjs";

const browser = await chromium.launch({ headless: true });
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "✔" : "✖"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
};

async function inspect(page, label) {
  const info = await page.evaluate(() => {
    const dock = document.querySelector(".sidebar-dock");
    const buttons = [...document.querySelectorAll(".sidebar-dock > button")];
    const box = dock?.getBoundingClientRect();
    return {
      dockBox: box ? { w: Math.round(box.width), h: Math.round(box.height) } : null,
      buttons: buttons.map((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          label: el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 12),
          visible: rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden",
          w: Math.round(rect.width),
          h: Math.round(rect.height),
          // 看标签是否被省略（按钮自身有绝对定位角标，scrollWidth 不适合当溢出判据）
          labelCut: (() => {
            const label = el.querySelector(".discover-label, .me-dock-label");
            if (!label) return false;
            return label.scrollWidth > label.clientWidth + 1;
          })(),
        };
      }),
    };
  });
  const hidden = info.buttons.filter((item) => !item.visible);
  const overflow = info.buttons.filter((item) => item.labelCut);
  check(`${label}：dock 入口 7 个渲染`, info.buttons.length === 7, JSON.stringify(info.buttons.map((b) => b.label)));
  check(`${label}：全部入口可见（含恋爱）`, hidden.length === 0, JSON.stringify(hidden));
  check(`${label}：标签都没有被截断`, overflow.length === 0, JSON.stringify(overflow));
  return info;
}

async function verifyDesktop(viewport, { dark = false, large = false } = {}) {
  const tag = `${viewport.width}${dark ? "-dark" : ""}${large ? "-large" : ""}`;
  const { page, context, errors } = await openAppAs(browser, "13800000001", { viewport });
  if (dark) {
    await page.evaluate(() => localStorage.setItem("paopao-appearance", "dark"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".app-shell", { timeout: 20000 });
    await page.waitForTimeout(1000);
  }
  if (large) {
    await page.evaluate(() => document.documentElement.setAttribute("data-familiar-size", "large"));
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(400);
  await inspect(page, tag);
  const love = page.locator('[data-testid="love-dock"]');
  check(`${tag}：恋爱入口可见`, await love.isVisible());
  await page.locator(".sidebar-dock").screenshot({ path: `shots/audit-t4-dock-${tag}-after.png` }).catch(() => {});
  await page.screenshot({ path: `shots/audit-t4-home-${tag}-after.png` });
  await love.click();
  await page.waitForTimeout(1200);
  const lovePage = await page.locator('[data-testid="love-space"]').count();
  check(`${tag}：点恋爱入口能打开恋爱空间`, lovePage === 1, String(lovePage));
  await page.screenshot({ path: `shots/audit-t4-love-${tag}-after.png` });
  check(`${tag}：0 pageerror/console.error`, errors.length === 0, JSON.stringify(errors).slice(0, 300));
  await context.close();
}

await verifyDesktop({ width: 1440, height: 900 });
await verifyDesktop({ width: 1280, height: 800 });
await verifyDesktop({ width: 1440, height: 900 }, { dark: true });
await verifyDesktop({ width: 1440, height: 900 }, { large: true });

// 手机：不渲染 dock，恋爱空间在发现页 tile
const mobile = await openAppAs(browser, "13800000001", {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const mobileInfo = await mobile.page.evaluate(() => ({
  dock: document.querySelectorAll(".sidebar-dock").length,
  loveTile: document.querySelectorAll('[data-testid="love-discover-tile"]').length,
}));
check("手机 390：不渲染桌面 dock", mobileInfo.dock === 0, JSON.stringify(mobileInfo));
check("手机 390：发现页有恋爱空间 tile", mobileInfo.loveTile >= 1);
await mobile.page.locator('.sidebar-tab[data-tab="discover"]').click().catch(() => {});
await mobile.page.waitForTimeout(700);
await mobile.page.screenshot({ path: "shots/audit-t4-mobile-discover-after.png" });
await mobile.page.locator('[data-testid="love-discover-tile"]').click();
await mobile.page.waitForTimeout(1000);
check("手机 390：点 tile 能打开恋爱空间", (await mobile.page.locator('[data-testid="love-space"]').count()) === 1);
await mobile.page.screenshot({ path: "shots/audit-t4-mobile-love-after.png" });
check("手机：0 pageerror/console.error", mobile.errors.length === 0, JSON.stringify(mobile.errors).slice(0, 300));
await mobile.context.close();

const failed = results.filter((item) => !item.ok);
console.log(`\n[dock 恋爱入口] ${results.length - failed.length}/${results.length} 通过`);
if (failed.length) for (const item of failed) console.log(` - ${item.name}${item.detail ? `: ${item.detail}` : ""}`);
await browser.close();
process.exit(failed.length ? 1 : 0);
