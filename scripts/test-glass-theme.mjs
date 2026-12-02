/**
 * 毛玻璃主题验收（Playwright 端到端）。
 *
 * 覆盖 dsh-scratchpad/glass-theme-contract.md 第 5 节 1–8 条：
 *   1. 登录页预置毛玻璃：html[data-skin=glass] / .auth-card 有 blur / body 有渐变背景 / 无横向溢出
 *   2. 登录 → 设置 → 主题：分组与 radiogroup 存在（8 套主题）→ 点「毛玻璃」→ 属性 / localStorage /
 *      .app-shell blur / .sidebar 与 .chat 背景 alpha<1
 *   3. 刷新后仍是毛玻璃（持久化，且首屏就带 data-skin）
 *   4. 深色 + 毛玻璃：--ink 为浅色、body 深色、.app-shell 半透明深色
 *   5. 手机 390×844：无横向滚动、玻璃层仍在
 *   6. 点回「默认」：data-skin 移除、localStorage 清掉、backdrop-filter 回到 none
 *   7. 低端机模拟（touch + deviceMemory/hardwareConcurrency=2）：data-perf=low 且
 *      .app-shell 的 backdrop-filter 为 none
 *   8. 控制台零 error + 六张截图落盘
 *
 * 用法（所有命令都在项目根目录执行）：
 *
 *   # 终端 1：独立端口 + 独立测试库（先删掉旧库，保证演示账号是全新种子数据）
 *   rm -f .data/glass-test.db*
 *   PORT=8896 DB_PATH="$PWD/.data/glass-test.db" node server/src/index.ts
 *
 *   # 终端 2：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *   node scripts/test-glass-theme.mjs
 *
 * 可用 BASE_URL 覆盖默认地址（例如端口被占用时换 8895）：
 *   PORT=8895 DB_PATH="$PWD/.data/glass-test.db" node server/src/index.ts
 *   BASE_URL=http://127.0.0.1:8895 node scripts/test-glass-theme.mjs
 *
 * 脚本只连接服务，不负责启动/构建；dist/ 由 `node scripts/build.mjs --watch` 自动重建。
 */
import { mkdir, stat } from "node:fs/promises";
import { chromium } from "playwright";

const base = (process.env.BASE_URL ?? "http://127.0.0.1:8896").replace(/\/+$/, "");
const shotsDir = "shots";
const screenshotPaths = [
  `${shotsDir}/glass-login.png`,
  `${shotsDir}/glass-light.png`,
  `${shotsDir}/glass-settings.png`,
  `${shotsDir}/glass-dark.png`,
  `${shotsDir}/glass-mobile.png`,
  `${shotsDir}/glass-reset.png`,
];

// 手机上下文用固定 UA，保证设备识别稳定（与 scripts/test-device.mjs 一致）。
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";

const checks = [];
const failures = [];
const consoleErrors = [];

/** 记录一条断言；失败时把「实际值」一起打印出来，方便直接对照修复。 */
function check(ok, name, detail = "") {
  const entry = { name, ok: Boolean(ok), detail: String(detail ?? "") };
  checks.push(entry);
  if (!entry.ok) failures.push(entry);
  if (entry.ok) {
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}`);
    if (entry.detail) console.log(`      实际：${entry.detail}`);
  }
  return entry.ok;
}

/** 绑定某个页面上下文里的控制台错误（error 级别 + 未捕获异常）。 */
function trackConsole(page, label) {
  page.on("pageerror", (error) =>
    consoleErrors.push(`${label} pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(`${label} console: ${message.text()}`);
    }
  });
}

// ---------------------------------------------------------------------------
// 颜色 / 样式工具
// ---------------------------------------------------------------------------

/** 解析 computed style 里的 rgb()/rgba()/hex 颜色，返回 { r, g, b, a }。 */
function parseColor(value) {
  if (!value || typeof value !== "string") return null;
  const text = value.trim();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const rgb = text.match(/rgba?\(([^)]+)\)/i);
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).filter(Boolean);
    const channel = (part, scale) => {
      const number = Number.parseFloat(part);
      if (!Number.isFinite(number)) return 0;
      return part.includes("%") ? (number / 100) * scale : number;
    };
    const alphaRaw = parts[3];
    let alpha = 1;
    if (alphaRaw !== undefined) {
      const number = Number.parseFloat(alphaRaw);
      alpha = Number.isFinite(number)
        ? alphaRaw.includes("%")
          ? number / 100
          : number
        : 1;
    }
    return {
      r: channel(parts[0], 255),
      g: channel(parts[1], 255),
      b: channel(parts[2], 255),
      a: alpha,
    };
  }
  const hex = text.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) {
      digits = digits
        .split("")
        .map((part) => part + part)
        .join("");
    }
    const number = (index) => Number.parseInt(digits.slice(index, index + 2), 16);
    return {
      r: number(0),
      g: number(2),
      b: number(4),
      a: digits.length === 8 ? number(6) / 255 : 1,
    };
  }
  return null;
}

/** 相对亮度（0 黑 → 1 白）；无法解析时返回 null。 */
function luminanceOf(value) {
  const color = parseColor(value);
  if (!color) return null;
  const linear = [color.r, color.g, color.b].map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function backdropOf(node) {
  if (!node) return "none";
  return node.backdropFilter || node.webkitBackdropFilter || "none";
}

function hasBlur(node) {
  return /blur\(/i.test(backdropOf(node));
}

function isBackdropNone(node) {
  return backdropOf(node).trim().toLowerCase() === "none";
}

/**
 * 外壳磨砂层：glass.css 为避免 backdrop-filter 给 #root 造出定位上下文，
 * 把 blur 放在 .app-shell::before 上；验收看 .app-shell 或其 ::before 任一含 blur。
 */
function hasShellBlur(inspect) {
  return hasBlur(inspect.appShell) || hasBlur(inspect.appShellBefore);
}

/** 默认主题 / 低端机降级时，外壳本体和 ::before 磨砂层都不应再有 backdrop-filter。 */
function shellHasNoBackdrop(inspect) {
  return isBackdropNone(inspect.appShell) && isBackdropNone(inspect.appShellBefore);
}

/** 依次找第一个背景 alpha<1 的层（外壳本体透明时看 ::before 磨砂层）。 */
function firstTranslucent(...nodes) {
  for (const node of nodes) {
    const layer = translucentOf(node);
    if (layer.alpha !== null) return layer;
  }
  return { alpha: null, source: "元素不存在" };
}

/**
 * 判断一个元素的背景是否「半透明」（alpha < 1）：
 * 先看 background-color，再看 background-image 里的渐变 rgba。
 */
function translucentOf(node) {
  if (!node) return { alpha: null, source: "元素不存在" };
  const color = parseColor(node.backgroundColor);
  if (color && color.a < 1) {
    return { alpha: color.a, source: `background-color: ${node.backgroundColor}` };
  }
  const gradientColors = [...String(node.backgroundImage ?? "").matchAll(/rgba?\([^)]*\)/gi)]
    .map((match) => parseColor(match[0]))
    .filter(Boolean);
  const translucent = gradientColors.find((entry) => entry.a < 1);
  if (translucent) {
    return {
      alpha: translucent.a,
      source: `background-image 里的 rgba：${node.backgroundImage.slice(0, 120)}`,
    };
  }
  return {
    alpha: color ? color.a : null,
    source: `background-color: ${node.backgroundColor}；background-image: ${String(
      node.backgroundImage,
    ).slice(0, 120)}`,
  };
}

function hasGradient(inspect) {
  return (inspect.gradientSources ?? []).some((source) =>
    /gradient/i.test(source.backgroundImage ?? ""),
  );
}

function gradientSummary(inspect) {
  return (inspect.gradientSources ?? [])
    .map((source) => `${source.source}: ${String(source.backgroundImage).slice(0, 90)}`)
    .join(" | ");
}

/** 页面整体是否是深色底：html/body 的实色背景，或 --paper token，任一足够深即可。 */
function darkBackgroundEvidence(inspect) {
  const evidence = [];
  for (const [label, node] of [
    ["html", inspect.html],
    ["body", inspect.body],
  ]) {
    if (!node) continue;
    const color = parseColor(node.backgroundColor);
    if (color && color.a >= 0.5) {
      const luminance = luminanceOf(node.backgroundColor);
      evidence.push({ label, color: node.backgroundColor, luminance });
      if (luminance !== null && luminance < 0.45) return { dark: true, evidence };
    }
  }
  const paper = inspect.tokens?.paper;
  if (paper?.rgb) {
    const luminance = luminanceOf(paper.rgb);
    evidence.push({ label: "--paper", color: paper.rgb, luminance });
    if (luminance !== null && luminance < 0.3) return { dark: true, evidence };
  }
  return { dark: false, evidence };
}

// ---------------------------------------------------------------------------
// 页面探针：一次 evaluate 取回脚本需要的全部计算样式
// ---------------------------------------------------------------------------

function readStyles(page) {
  return page.evaluate(() => {
    const root = document.documentElement;

    const nodeInfo = (element) => {
      if (!element) return null;
      const style = window.getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        backdropFilter: style.backdropFilter || "none",
        webkitBackdropFilter: style.webkitBackdropFilter || "none",
        color: style.color,
        borderTopColor: style.borderTopColor,
      };
    };

    const pseudoBackground = (element, which) => {
      if (!element) return "none";
      return window.getComputedStyle(element, which).backgroundImage;
    };

    // 自定义属性是「原样文本」（可能是 hex / rgba()），用探针元素解析成 rgb 再返回。
    const resolveColor = (value) => {
      if (!value) return null;
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;left:-9999px;top:0;width:0;height:0";
      probe.style.color = value;
      document.body.appendChild(probe);
      const resolved = window.getComputedStyle(probe).color;
      probe.remove();
      return resolved;
    };
    const token = (name) => {
      const raw = window.getComputedStyle(root).getPropertyValue(name).trim();
      return { raw, rgb: raw ? resolveColor(raw) : null };
    };

    const gradientSources = [];
    const pushGradient = (source, backgroundImage) => {
      if (backgroundImage && backgroundImage !== "none") {
        gradientSources.push({ source, backgroundImage });
      }
    };
    pushGradient("html", window.getComputedStyle(root).backgroundImage);
    pushGradient("body", window.getComputedStyle(document.body).backgroundImage);
    pushGradient("body::before", pseudoBackground(document.body, "::before"));
    pushGradient("body::after", pseudoBackground(document.body, "::after"));
    const authScreen = document.querySelector(".auth-screen");
    pushGradient(".auth-screen", authScreen ? window.getComputedStyle(authScreen).backgroundImage : "none");
    pushGradient(
      ".auth-screen::before",
      authScreen ? pseudoBackground(authScreen, "::before") : "none",
    );

    const pseudoInfo = (element, which) => {
      if (!element) return null;
      const style = window.getComputedStyle(element, which);
      return {
        content: style.content,
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        backdropFilter: style.backdropFilter || "none",
        webkitBackdropFilter: style.webkitBackdropFilter || "none",
        color: style.color,
        borderTopColor: style.borderTopColor,
      };
    };

    const shell = document.querySelector(".app-shell");
    const sidebar = document.querySelector(".sidebar");
    const chat = document.querySelector(".chat");
    const authCard = document.querySelector(".auth-card");
    const modal = document.querySelector(".modal-card");

    const clientWidth = root.clientWidth;
    const overflowX = Math.max(
      root.scrollWidth - clientWidth,
      document.body.scrollWidth - clientWidth,
    );

    return {
      skin: root.getAttribute("data-skin"),
      appearance: root.getAttribute("data-appearance"),
      colorScheme: root.style.colorScheme,
      perf: root.dataset.perf ?? null,
      storedTheme: window.localStorage.getItem("paopao-theme"),
      storedAppearance: window.localStorage.getItem("paopao-appearance"),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      overflowX,
      html: nodeInfo(root),
      body: nodeInfo(document.body),
      appShell: nodeInfo(shell),
      // glass.css 把外壳的磨砂放在 ::before 上（避免 backdrop-filter 给 #root
      // 造出新的定位上下文、把 fixed 弹窗困在外壳里），所以验收同时看伪元素。
      appShellBefore: pseudoInfo(shell, "::before"),
      sidebar: nodeInfo(sidebar),
      chat: nodeInfo(chat),
      authCard: nodeInfo(authCard),
      modal: nodeInfo(modal),
      tokens: {
        ink: token("--ink"),
        paper: token("--paper"),
        surface: token("--surface"),
        cream: token("--cream"),
      },
      gradientSources,
    };
  });
}

// ---------------------------------------------------------------------------
// 页面操作
// ---------------------------------------------------------------------------

async function login(page) {
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(700);
}

/** 打开设置弹窗，等「主题」分组出现。 */
async function openSettings(page) {
  await page.locator(".me-button").first().click();
  await page.waitForSelector(".settings-group.theme-settings", { timeout: 10000 });
  await page.waitForTimeout(450);
}

async function closeSettings(page) {
  const close = page.locator(".modal-head .icon-btn").first();
  if (await close.count()) {
    await close.click();
  } else {
    await page.keyboard.press("Escape");
  }
  await page.waitForSelector(".modal-card", { state: "detached", timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(350);
}

/** 桌面端打开第一个会话，让截图里能看到聊天区。 */
async function openFirstConversation(page) {
  const conversation = page.locator(".conversation").first();
  if ((await conversation.count()) === 0) return false;
  await conversation.click();
  await page.waitForSelector(".chat", { timeout: 10000 });
  await page.waitForTimeout(650);
  return true;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

await mkdir(shotsDir, { recursive: true });

// ---------- 0. 预检：服务必须已经启动（不由脚本构建/启动） ----------
let serviceReady = false;
try {
  const response = await fetch(`${base}/`);
  serviceReady = response.ok;
  if (!response.ok) {
    console.error(`[glass-theme] 预检失败：GET ${base}/ 返回 HTTP ${response.status}`);
  }
} catch (error) {
  console.error(`[glass-theme] 预检失败：无法访问 ${base}（${error.message}）`);
}
if (!serviceReady) {
  console.error(
    `[glass-theme] 请先启动独立测试服务：\n` +
      `  rm -f .data/glass-test.db*\n` +
      `  PORT=8896 DB_PATH="$PWD/.data/glass-test.db" node server/src/index.ts\n` +
      `若 8896 被占用，换端口后用 BASE_URL=http://127.0.0.1:8895 node scripts/test-glass-theme.mjs`,
  );
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const startedAt = Date.now();

try {
  // ---------- 1. 登录页：预置 paopao-theme=glass 后加载 ----------
  console.log("\n[1/8] 登录页毛玻璃（预置 localStorage）");
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      colorScheme: "light",
      locale: "zh-CN",
    });
    const page = await context.newPage();
    trackConsole(page, "登录页");
    // 用 addInitScript 在页面脚本执行前写入，模拟「上次选了毛玻璃」的用户。
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("paopao-theme", "glass");
      } catch {
        /* ignore */
      }
    });
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".auth-card", { timeout: 20000 });
    await page.waitForTimeout(500);

    const inspect = await readStyles(page);
    check(inspect.skin === "glass", "登录页 html[data-skin=glass]", `data-skin=${inspect.skin}`);
    check(
      inspect.storedTheme === "glass",
      "登录页 localStorage.paopao-theme=glass",
      `实际 ${inspect.storedTheme}`,
    );
    check(
      inspect.authCard !== null,
      "登录页存在 .auth-card",
      inspect.authCard ? "" : "找不到 .auth-card",
    );
    check(
      hasBlur(inspect.authCard),
      "登录页 .auth-card 的 backdrop-filter 含 blur",
      `.auth-card backdrop-filter=${backdropOf(inspect.authCard)}`,
    );
    check(
      hasGradient(inspect),
      "登录页 body（含伪元素）有渐变背景",
      gradientSummary(inspect),
    );
    check(
      inspect.overflowX <= 1,
      "登录页无横向溢出",
      `scrollWidth - clientWidth = ${inspect.overflowX}px`,
    );
    await page.screenshot({ path: screenshotPaths[0] });
    await context.close();
  }

  // ---------- 2. 登录 → 设置 → 主题分组 → 切换毛玻璃 ----------
  console.log("\n[2/8] 登录 → 设置 → 主题切换");
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    colorScheme: "light",
    locale: "zh-CN",
  });
  const page = await context.newPage();
  trackConsole(page, "桌面");
  await login(page);

  // 默认主题：不应该有 data-skin，也不该存值。
  const initial = await readStyles(page);
  check(initial.skin === null, "默认主题下 html 没有 data-skin", `data-skin=${initial.skin}`);
  check(
    initial.storedTheme === null,
    "默认主题下 localStorage 没有 paopao-theme",
    `实际 ${initial.storedTheme}`,
  );
  check(
    shellHasNoBackdrop(initial),
    "默认主题 .app-shell（含 ::before）没有 backdrop-filter",
    `.app-shell=${backdropOf(initial.appShell)}；::before=${backdropOf(initial.appShellBefore)}`,
  );
  const opened = await openFirstConversation(page);
  check(opened, "登录后能打开第一个会话（截图需要聊天区）", "找不到 .conversation");

  await openSettings(page);
  const group = page.locator(".settings-group.theme-settings");
  check((await group.count()) === 1, "设置里有 section.settings-group.theme-settings");
  const groupTitle = (await group.locator(".settings-row b").first().textContent())?.trim();
  check(groupTitle === "主题", "主题分组标题是「主题」", `实际「${groupTitle}」`);

  const radiogroup = group.locator('[role="radiogroup"][aria-label="主题"]');
  check(
    (await radiogroup.count()) === 1,
    '存在 [role="radiogroup"][aria-label="主题"]',
  );
  check(
    (await radiogroup.locator("button.theme-choice").count()) === 8,
    "主题分组有 8 张 button.theme-choice 卡片（默认 / 毛玻璃 / 纸感 / 极夜 / 樱花 / 薄荷 / 日落 / 黑白）",
  );
  check(
    (await radiogroup.locator(".theme-choice-preview").count()) === 8,
    "8 张卡片都有 .theme-choice-preview 缩略图",
  );
  check(
    (await radiogroup.locator(".theme-choice-label").count()) === 8,
    "8 张卡片都有 .theme-choice-label",
  );
  check(
    (await group.getByRole("radio", { name: "默认" }).count()) === 1,
    "存在可访问名为「默认」的 radio",
  );
  check(
    (await group.getByRole("radio", { name: "毛玻璃" }).count()) === 1,
    "存在可访问名为「毛玻璃」的 radio",
  );
  const defaultCard = group.locator("button.theme-choice").first();
  check(
    (await defaultCard.getAttribute("class"))?.includes("active") &&
      (await defaultCard.getAttribute("aria-checked")) === "true",
    "初始选中「默认」（active + aria-checked）",
    `class=${await defaultCard.getAttribute("class")} aria-checked=${await defaultCard.getAttribute(
      "aria-checked",
    )}`,
  );

  await group.getByRole("radio", { name: "毛玻璃" }).click();
  await page.waitForTimeout(500);
  const glass = await readStyles(page);
  check(glass.skin === "glass", "点「毛玻璃」后 html[data-skin=glass]", `data-skin=${glass.skin}`);
  check(
    glass.storedTheme === "glass",
    "点「毛玻璃」后 localStorage.paopao-theme=glass",
    `实际 ${glass.storedTheme}`,
  );
  check(
    hasShellBlur(glass),
    "毛玻璃下 .app-shell 玻璃层 backdrop-filter 含 blur（.app-shell 或 ::before）",
    `.app-shell=${backdropOf(glass.appShell)}；::before=${backdropOf(glass.appShellBefore)}`,
  );
  const sidebarLayer = translucentOf(glass.sidebar);
  check(
    sidebarLayer.alpha !== null && sidebarLayer.alpha < 1,
    "毛玻璃下 .sidebar 背景半透明（alpha < 1）",
    `alpha=${sidebarLayer.alpha}（${sidebarLayer.source}）`,
  );
  const chatLayer = translucentOf(glass.chat);
  check(
    chatLayer.alpha !== null && chatLayer.alpha < 1,
    "毛玻璃下 .chat 背景半透明（alpha < 1）",
    `alpha=${chatLayer.alpha}（${chatLayer.source}）`,
  );
  check(hasGradient(glass), "应用内 body（含伪元素）有渐变背景", gradientSummary(glass));
  const glassCard = group.getByRole("radio", { name: "毛玻璃" });
  check(
    (await glassCard.getAttribute("aria-checked")) === "true" &&
      (await glassCard.getAttribute("class"))?.includes("active"),
    "「毛玻璃」卡片变为选中态",
    `class=${await glassCard.getAttribute("class")} aria-checked=${await glassCard.getAttribute(
      "aria-checked",
    )}`,
  );

  // 设置弹窗里的主题卡片：截图（滚到主题分组）
  await group.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  await page.screenshot({ path: screenshotPaths[2] });

  await closeSettings(page);
  await page.waitForTimeout(450);
  await page.screenshot({ path: screenshotPaths[1] });

  // ---------- 3. 刷新后仍是毛玻璃 ----------
  console.log("\n[3/8] 刷新持久化");
  await page.reload({ waitUntil: "domcontentloaded" });
  // applyStoredTheme() 在 createRoot 之前执行，DOMContentLoaded 时属性就应该已经就位。
  const firstPaintSkin = await page.evaluate(() =>
    document.documentElement.getAttribute("data-skin"),
  );
  check(
    firstPaintSkin === "glass",
    "刷新首屏（DOMContentLoaded）就带 data-skin=glass，不闪默认主题",
    `data-skin=${firstPaintSkin}`,
  );
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(700);
  const reloaded = await readStyles(page);
  check(reloaded.skin === "glass", "刷新后 html[data-skin=glass]", `data-skin=${reloaded.skin}`);
  check(
    reloaded.storedTheme === "glass",
    "刷新后 localStorage.paopao-theme 仍是 glass",
    `实际 ${reloaded.storedTheme}`,
  );
  check(
    hasShellBlur(reloaded),
    "刷新后 .app-shell 玻璃层仍有 blur",
    `.app-shell=${backdropOf(reloaded.appShell)}；::before=${backdropOf(reloaded.appShellBefore)}`,
  );

  // ---------- 4. 深色 + 毛玻璃 ----------
  console.log("\n[4/8] 深色 + 毛玻璃");
  await openSettings(page);
  await page.getByRole("radio", { name: "深色" }).click();
  await page.waitForTimeout(500);
  const dark = await readStyles(page);
  check(
    dark.appearance === "dark",
    "切到深色后 html[data-appearance=dark]",
    `data-appearance=${dark.appearance}`,
  );
  check(dark.skin === "glass", "深色下仍是毛玻璃（data-skin=glass）", `data-skin=${dark.skin}`);
  const inkLuminance = luminanceOf(dark.tokens.ink?.rgb);
  check(
    inkLuminance !== null && inkLuminance > 0.6,
    "深色玻璃 --ink 为浅色（亮度 > 0.6）",
    `--ink=${dark.tokens.ink?.raw} → ${dark.tokens.ink?.rgb}，亮度=${inkLuminance}`,
  );
  const darkBody = darkBackgroundEvidence(dark);
  check(
    darkBody.dark,
    "深色玻璃下 body 为深色底",
    darkBody.evidence
      .map((entry) => `${entry.label}=${entry.color}（亮度=${entry.luminance}）`)
      .join("；"),
  );
  // .app-shell 本体 background: transparent，磨砂色在 ::before 上，取第一个半透明层判断。
  const shellLayer = firstTranslucent(dark.appShellBefore, dark.appShell);
  const shellLuminance = luminanceOf(
    dark.appShellBefore?.backgroundColor ?? dark.appShell?.backgroundColor,
  );
  check(
    shellLayer.alpha !== null && shellLayer.alpha < 1,
    "深色玻璃 .app-shell 磨砂层背景半透明（alpha < 1）",
    `alpha=${shellLayer.alpha}（${shellLayer.source}）`,
  );
  check(
    shellLuminance !== null && shellLuminance < 0.5,
    "深色玻璃 .app-shell 是深色半透明层",
    `背景=${dark.appShellBefore?.backgroundColor}，亮度=${shellLuminance}`,
  );
  await closeSettings(page);
  await page.waitForTimeout(450);
  await page.screenshot({ path: screenshotPaths[3] });

  // ---------- 5. 切回默认主题 ----------
  console.log("\n[5/8] 切回「默认」");
  await openSettings(page);
  await page.getByRole("radio", { name: "默认" }).click();
  await page.waitForTimeout(500);
  const reset = await readStyles(page);
  const resetSkin = reset.skin;
  check(resetSkin === null, "切回默认后 html 移除 data-skin", `data-skin=${resetSkin}`);
  check(
    reset.storedTheme === null || reset.storedTheme === "default",
    "切回默认后 localStorage 为 default 或已删除",
    `实际 ${reset.storedTheme}`,
  );
  check(
    shellHasNoBackdrop(reset),
    "切回默认后 .app-shell（含 ::before）的 backdrop-filter 回到 none",
    `.app-shell=${backdropOf(reset.appShell)}；::before=${backdropOf(reset.appShellBefore)}`,
  );
  const resetCard = page.locator(".settings-group.theme-settings button.theme-choice").first();
  check(
    (await resetCard.getAttribute("aria-checked")) === "true",
    "切回默认后「默认」卡片为选中态",
    `aria-checked=${await resetCard.getAttribute("aria-checked")}`,
  );
  // 顺手把外观切回浅色，让「切回默认」截图是常规 Apple 浅色界面。
  await page.getByRole("radio", { name: "浅色" }).click();
  await page.waitForTimeout(450);
  await closeSettings(page);
  await page.waitForTimeout(450);
  await page.screenshot({ path: screenshotPaths[5] });
  await context.close();

  // ---------- 6. 手机 390 × 844 ----------
  console.log("\n[6/8] 手机 390 × 844");
  {
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent: IPHONE_UA,
      colorScheme: "light",
      locale: "zh-CN",
    });
    const mobile = await mobileContext.newPage();
    trackConsole(mobile, "手机");
    await mobile.addInitScript(() => {
      try {
        window.localStorage.setItem("paopao-theme", "glass");
      } catch {
        /* ignore */
      }
    });
    await mobile.goto(`${base}/`, { waitUntil: "networkidle" });
    await mobile.locator(".demo-account").first().click();
    await mobile.waitForSelector(".app-shell", { timeout: 20000 });
    await mobile.waitForTimeout(800);
    await openFirstConversation(mobile);

    const inspect = await readStyles(mobile);
    check(inspect.skin === "glass", "手机端玻璃层仍在（data-skin=glass）", `data-skin=${inspect.skin}`);
    check(
      inspect.overflowX <= 1,
      "手机 390px 无横向滚动",
      `scrollWidth - clientWidth = ${inspect.overflowX}px`,
    );
    check(
      hasShellBlur(inspect),
      "手机端 .app-shell 玻璃层 backdrop-filter 含 blur",
      `.app-shell=${backdropOf(inspect.appShell)}；::before=${backdropOf(inspect.appShellBefore)}`,
    );
    check(hasGradient(inspect), "手机端 body（含伪元素）有渐变背景", gradientSummary(inspect));
    const mobileChat = translucentOf(inspect.chat);
    check(
      mobileChat.alpha === null || mobileChat.alpha < 1,
      "手机端聊天区背景为半透明",
      `alpha=${mobileChat.alpha}（${mobileChat.source}）`,
    );
    await mobile.screenshot({ path: screenshotPaths[4] });
    await mobileContext.close();
  }

  // ---------- 7. 低端机降级 ----------
  console.log("\n[7/8] 低端机模拟（touch + 2GB / 2 核）");
  {
    const lowContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      userAgent: IPHONE_UA,
      colorScheme: "light",
      locale: "zh-CN",
    });
    const low = await lowContext.newPage();
    trackConsole(low, "低端机");
    await low.addInitScript(() => {
      try {
        window.localStorage.setItem("paopao-theme", "glass");
      } catch {
        /* ignore */
      }
      // device.ts 的 detectPerformance：触屏 + (deviceMemory<=3 或 cores<=2) → low
      Object.defineProperty(navigator, "deviceMemory", {
        configurable: true,
        get: () => 2,
      });
      Object.defineProperty(navigator, "hardwareConcurrency", {
        configurable: true,
        get: () => 2,
      });
    });
    await low.goto(`${base}/`, { waitUntil: "networkidle" });
    await low.locator(".demo-account").first().click();
    await low.waitForSelector(".app-shell", { timeout: 20000 });
    await low.waitForTimeout(800);
    // 等设备识别把 data-perf 写到 <html>（initDevice 在首帧就会执行，这里留出余量）。
    await low
      .waitForFunction(
        () => document.documentElement.dataset.perf === "low",
        undefined,
        { timeout: 8000 },
      )
      .catch(() => {});

    const inspect = await readStyles(low);
    check(
      inspect.perf === "low",
      "低端机 html[data-perf=low]",
      `data-perf=${inspect.perf}（deviceMemory/hardwareConcurrency 已模拟为 2）`,
    );
    check(
      shellHasNoBackdrop(inspect),
      "低端机 .app-shell（含 ::before）的 backdrop-filter 为 none（玻璃降级）",
      `.app-shell=${backdropOf(inspect.appShell)}；::before=${backdropOf(inspect.appShellBefore)}`,
    );
    const layers = [
      ["sidebar", inspect.sidebar],
      ["chat", inspect.chat],
    ];
    const blurry = layers.filter(([, node]) => node && !isBackdropNone(node));
    check(
      blurry.length === 0,
      "低端机 .sidebar / .chat 也不加 backdrop-filter",
      blurry.map(([name, node]) => `${name}=${backdropOf(node)}`).join("；"),
    );
    // 降级的关键是「不透明底色」：模糊关掉后不能还是半透明，否则会直接透出磨砂背景。
    const lowSidebar = translucentOf(inspect.sidebar);
    const lowChat = translucentOf(inspect.chat);
    check(
      lowSidebar.alpha !== null && lowSidebar.alpha >= 0.99,
      "低端机 .sidebar 换回不透明底色",
      `alpha=${lowSidebar.alpha}（${lowSidebar.source}）`,
    );
    check(
      lowChat.alpha !== null && lowChat.alpha >= 0.99,
      "低端机 .chat 换回不透明底色",
      `alpha=${lowChat.alpha}（${lowChat.source}）`,
    );
    // 降级后仍应是毛玻璃主题（只是不模糊），属性不应丢失。
    check(
      inspect.skin === "glass",
      "低端机仍保留 data-skin=glass（降级而非回退默认主题）",
      `data-skin=${inspect.skin}`,
    );
    await lowContext.close();
  }

  // ---------- 8. 控制台零 error + 截图落盘 ----------
  console.log("\n[8/8] 控制台错误与截图");
  check(
    consoleErrors.length === 0,
    "全程控制台无 error / 未捕获异常",
    consoleErrors.join(" | "),
  );

  const screenshotResults = [];
  for (const path of screenshotPaths) {
    try {
      const info = await stat(path);
      screenshotResults.push({ path, bytes: info.size });
      check(info.size > 0, `截图已生成：${path}`, info.size > 0 ? "" : "文件为空");
    } catch {
      screenshotResults.push({ path, bytes: 0 });
      check(false, `截图已生成：${path}`, "文件不存在");
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: failures.length === 0,
        base,
        durationMs: Date.now() - startedAt,
        checks: checks.length,
        passed: checks.length - failures.length,
        failed: failures.length,
        failures,
        consoleErrors,
        screenshots: screenshotResults,
      },
      null,
      2,
    ),
  );
} catch (error) {
  failures.push({ name: "脚本执行异常", detail: error?.stack ?? String(error) });
  console.error("\n[glass-theme] 脚本执行异常：", error);
  console.log(
    JSON.stringify(
      {
        ok: false,
        base,
        checks: checks.length,
        passed: checks.length - failures.length,
        failed: failures.length,
        failures,
        consoleErrors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close().catch(() => {});
}

if (failures.length > 0) {
  console.error(`\n[glass-theme] 共 ${failures.length} 项断言失败：`);
  for (const failure of failures) {
    console.error(`  ✗ ${failure.name}${failure.detail ? `\n      实际：${failure.detail}` : ""}`);
  }
  process.exit(1);
}
console.log("\n[glass-theme] 全部断言通过 ✅");
