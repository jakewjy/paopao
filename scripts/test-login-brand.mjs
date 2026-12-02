/**
 * 登录页 · 泡泡 logo 头图 + 演示账号入口撤销（2026-11-12）回归。
 *
 * 需求原话：「将登录页面的这个部分取消改为泡泡的logo。」
 * 契约：
 *  1. 公网访客（普通浏览器）在登录页只看得到泡泡的 logo 头图，看不到
 *     「演示账号 · 一键进入」和任何 1380000000x 账号卡片；
 *  2. 演示账号能力没有被删：用「用验证码登录」+ 123456 仍然能进入；
 *  3. 只有内部演示（地址加 ?demo=1）和 Playwright 等自动化浏览器才渲染演示卡片，
 *     历史回归脚本不用逐个改；
 *  4. 桌面左栏品牌区、登录卡头图、手机首屏都用同一枚「心泡」logo；
 *  5. 手机 390×844 一屏放得下登录按钮、无横向溢出；深色 / 浅色 / 8 套主题都不变形；
 *  6. 首屏关键 CSS（内联）在 app.css 还没下载时就能把 logo 头图画对。
 *
 * 运行前先启动服务（建议独立数据库，别写演示库）：
 *   PORT=8907 DB_PATH="$PWD/.data/login-brand-test.db" node server/src/index.ts
 * 然后：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-login-brand.mjs
 * 也可以用 PAOPAO_BASE 指向别的地址。
 */
import path from "node:path";
import process from "node:process";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(process.cwd(), ".playwright-browsers");
const { chromium } = await import("playwright");

const base = (process.env.PAOPAO_BASE ?? "http://127.0.0.1:8907").replace(/\/$/, "");

let failures = 0;
const checks = [];
function check(label, condition, detail = "") {
  if (!condition) failures += 1;
  checks.push({ label, ok: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}

/** 普通浏览器（模拟真实访客）：把自动化的 navigator.webdriver 藏掉。 */
async function visitorContext(options) {
  const context = await browser.newContext(options);
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", {
      get: () => false,
      configurable: true,
    });
  });
  return context;
}

const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const watch = (page, tag, { ignoreConsole } = {}) => {
  page.on("pageerror", (error) => pageErrors.push(`${tag}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (ignoreConsole?.test(message.text())) return;
    pageErrors.push(`${tag}: ${message.text()}`);
  });
};

try {
  /* 1. 普通访客 · 手机 390×844：只有 logo 头图，没有演示账号，一屏放得下登录按钮 */
  {
    const context = await visitorContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    watch(page, "visitor-mobile");
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".auth-card", { timeout: 15_000 });
    await page.waitForTimeout(300);
    const state = await page.evaluate(() => {
      const logo = document.querySelector(".auth-brandmark-logo")?.getBoundingClientRect();
      const rail = document.querySelector(".auth-brand");
      const submit = document.querySelector(".auth-submit")?.getBoundingClientRect();
      return {
        demoBlocks: document.querySelectorAll(".demo-block").length,
        demoAccounts: document.querySelectorAll(".demo-account").length,
        logoWidth: logo ? Math.round(logo.width) : 0,
        logoVisible: Boolean(logo && logo.width > 40 && logo.height > 40),
        railHidden: !rail || getComputedStyle(rail).display === "none",
        submitInFirstScreen: Boolean(submit && submit.bottom <= window.innerHeight),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        subtitle: document.querySelector(".auth-sub")?.textContent ?? "",
        altLabel: document.querySelector(".auth-alt span")?.textContent ?? "",
      };
    });
    check("普通访客看不到「演示账号 · 一键进入」", state.demoBlocks === 0 && state.demoAccounts === 0, JSON.stringify(state));
    check("登录卡顶部是泡泡 logo 头图（≥50px）", state.logoVisible && state.logoWidth >= 50, `logo=${state.logoWidth}px`);
    check("手机不再重复显示页头的小 logo", state.railHidden);
    check("手机一屏放得下登录按钮", state.submitInFirstScreen);
    check("手机没有横向溢出", !state.overflowX);
    check("副标题不再提演示账号卡片", !state.subtitle.includes("演示账号"), state.subtitle);
    check("演示账号/旧账号入口文案改为「还没设置密码？」", state.altLabel === "还没设置密码？", state.altLabel);
    await page.screenshot({ path: "shots/login-brand-mobile.png" });
    await context.close();
  }

  /* 2. 演示账号能力保留：普通访客用「验证码登录」+ 123456 仍能进入 */
  {
    const context = await visitorContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    watch(page, "visitor-code-login");
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".auth-card", { timeout: 15_000 });
    await page.locator('input[name="tel"]').fill("13800000001");
    await page.getByRole("button", { name: "用验证码登录" }).click();
    await page.locator('input[name="code"]').fill("123456");
    await page.locator("button.auth-submit").click();
    const entered = await page
      .waitForSelector(".app-shell", { timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    check("普通访客仍可用验证码 123456 登录演示账号（能力没删）", entered);
    await context.close();
  }

  /* 3. 自动化环境（历史回归脚本）仍渲染演示卡片，一键进入仍可用 */
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();
    watch(page, "automation");
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".auth-card", { timeout: 15_000 });
    const cards = await page.locator(".demo-account").count();
    check("自动化环境保留演示账号入口（历史脚本兼容）", cards >= 3, `${cards} 张卡片`);
    await page.locator(".demo-account").first().click();
    const entered = await page
      .waitForSelector(".app-shell", { timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    check("自动化一键进入仍然可用", entered);
    await context.close();
  }

  /* 4. 内部演示开关 ?demo=1：普通浏览器也能拿到演示卡片 */
  {
    const context = await visitorContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();
    watch(page, "demo-flag");
    await page.goto(`${base}/?demo=1`, { waitUntil: "networkidle" });
    await page.waitForSelector(".auth-card", { timeout: 15_000 });
    await page.waitForTimeout(300);
    const cards = await page.locator(".demo-account").count();
    check("地址加 ?demo=1 恢复演示账号卡片（内部演示用）", cards >= 3, `${cards} 张卡片`);
    await context.close();
  }

  /* 5. 桌面 1440×960：左栏品牌区 + 登录卡头图两枚 logo 一致，且没有演示账号 */
  {
    const context = await visitorContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    watch(page, "visitor-desktop");
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".auth-card", { timeout: 15_000 });
    await page.waitForTimeout(300);
    const state = await page.evaluate(() => ({
      logos: document.querySelectorAll(".paopao-logo").length,
      railMark: Boolean(document.querySelector(".auth-brand .paopao-logo")),
      cardMark: Boolean(document.querySelector(".auth-brandmark .paopao-logo")),
      demoBlocks: document.querySelectorAll(".demo-block").length,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
    }));
    check("桌面：品牌区与登录卡头图用同一枚泡泡 logo", state.logos === 2 && state.railMark && state.cardMark, JSON.stringify(state));
    check("桌面：没有演示账号区块", state.demoBlocks === 0);
    check("桌面：没有横向溢出", !state.overflowX);
    await page.screenshot({ path: "shots/login-brand-desktop.png" });
    await context.close();
  }

  /* 6. 深色 + 8 套主题：logo 头图都在、都没有横向溢出 */
  {
    const themes = ["default", "glass", "paper", "midnight", "sakura", "mint", "sunset", "mono"];
    const broken = [];
    for (const theme of themes) {
      for (const appearance of ["light", "dark"]) {
        const context = await visitorContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
          colorScheme: appearance,
        });
        await context.addInitScript(
          ([themeId, mode]) => {
            try {
              localStorage.setItem("paopao-theme", themeId);
              localStorage.setItem("paopao-appearance", mode);
            } catch {
              /* 隐私模式忽略 */
            }
          },
          [theme, appearance],
        );
        const page = await context.newPage();
        watch(page, `theme-${theme}-${appearance}`);
        await page.goto(`${base}/`, { waitUntil: "networkidle" });
        await page.waitForSelector(".auth-card", { timeout: 15_000 });
        await page.waitForTimeout(200);
        const state = await page.evaluate(() => {
          const logo = document.querySelector(".auth-brandmark-logo")?.getBoundingClientRect();
          return {
            hero: Boolean(logo && logo.width > 40),
            demo: document.querySelectorAll(".demo-block").length,
            overflowX: document.documentElement.scrollWidth > window.innerWidth,
          };
        });
        if (!state.hero || state.demo !== 0 || state.overflowX) {
          broken.push({ theme, appearance, ...state });
        }
        await context.close();
      }
    }
    check("8 套主题 × 深浅色：logo 头图正常、无演示账号、无横向溢出", broken.length === 0, JSON.stringify(broken));
  }

  /* 7. 首屏关键 CSS：阻断 app.css 后仍能把 logo 头图画对（不能先裸奔） */
  {
    const context = await visitorContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    // 这一步故意阻断 app.css，浏览器会为被拦截的请求记一条资源加载失败：
    // 那是测试手段本身造成的，不算页面错误。
    watch(page, "critical-css", { ignoreConsole: /app\.css|ERR_FAILED|Failed to load resource/ });
    await page.route("**/assets/app.css*", (route) => route.abort());
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".auth-card", { timeout: 15_000 });
    await page.waitForTimeout(400);
    const state = await page.evaluate(() => {
      const card = document.querySelector(".auth-card");
      const logo = document.querySelector(".auth-brandmark-logo")?.getBoundingClientRect();
      return {
        cardDisplay: card ? getComputedStyle(card).display : null,
        logoWidth: logo ? Math.round(logo.width) : 0,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    check(
      "阻断 app.css 时内联关键 CSS 仍把登录页画好",
      state.cardDisplay === "flex" && state.logoWidth === 54 && !state.overflowX,
      JSON.stringify(state),
    );
    await context.close();
  }
} finally {
  await browser.close();
}

check("全程 0 pageerror / console.error", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));

console.log(
  `\n登录页品牌头图回归：${checks.length - failures}/${checks.length} 项通过` +
    (failures ? `，${failures} 项失败` : ""),
);
process.exit(failures ? 1 : 0);
