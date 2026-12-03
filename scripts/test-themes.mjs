/**
 * 多主题皮肤验收（Playwright 端到端）。
 *
 * 覆盖 dsh-scratchpad/themes-contract.md 第 5 节 1–7 条：
 *   1. 登录后设置 →「主题」分组：8 张卡片、label 与注册表（themes.ts）一致、栅格无横向滚动；
 *   2. 逐主题点击：<html data-skin=id>、localStorage.paopao-theme、body 主题背景、
 *      .app-shell 背景/描边、无新增 console error，桌面截图 shots/themes-<id>-light.png
 *      （「极夜」固定深色，截图 themes-midnight-dark.png）；
 *   3. 「跟随外观」的 7 套主题切深色：--ink 为浅色、主题背景为暗色，截图 themes-<id>-dark.png；
 *   3b. 深浅色联动：固定深色「极夜」同步压深 html color-scheme 与 meta theme-color，adaptive 主题跟随外观；
 *   3c. 启动画面（splash）：首屏内联脚本按已存主题设置 data-skin + --splash-*（midnight 不白闪）；
 *   4. 切回「默认」：data-skin 移除、localStorage 清空、界面回到 Apple 纯色，截图 themes-default.png；
 *   5. 手机 390×844：主题栅格 2 列、无横向滚动，4 套主题截图 themes-mobile-<id>.png；
 *   6. 主题图库截图 shots/themes-gallery.png；
 *   7. 每套主题抽样对比度：.primary-btn 文字/背景 ≥ 3.0、--ink 对 --surface ≥ 4.5；
 *   8. 深色情侣会话 own 气泡白字对比度 ≥ 4.5（--couple-bubble token，5 套深色主题 + midnight）；
 *   9. mono 主题小程序 hero / 游戏封面灰度化。
 *
 * 用法（所有命令都在项目根目录执行）：
 *
 *   # 终端 1：独立端口 + 独立测试库 + Lead 冻结的多主题构建目录（避免并行会话重建 dist 的竞态）
 *   rm -f .data/themes-test.db*
 *   PORT=8896 DB_PATH="$PWD/.data/themes-test.db" STATIC_DIR="$PWD/dsh-scratchpad/themes-dist" \
 *     node server/src/index.ts
 *
 *   # 终端 2：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *   node scripts/test-themes.mjs
 *
 * 可用 BASE_URL 覆盖默认地址（例如端口被占用时换 8895）：
 *   PORT=8895 DB_PATH="$PWD/.data/themes-test.db" STATIC_DIR="$PWD/dsh-scratchpad/themes-dist" \
 *     node server/src/index.ts
 *   BASE_URL=http://127.0.0.1:8895 node scripts/test-themes.mjs
 *
 * 脚本只连接服务、不负责启动/构建；截图全部落在 shots/themes-*.png。
 * 失败时打印「主题 id + 断言名 + 期望 + 实际」，最后 exit 1。
 */
import { mkdir, stat } from "node:fs/promises";
import { chromium } from "playwright";

const base = (process.env.BASE_URL ?? "http://127.0.0.1:8896").replace(/\/+$/, "");
const shotsDir = "shots";

/**
 * 期望值取自契约 §1 / app/src/themes.ts 的 THEMES 注册表：
 * id / 中文 label / hint / 外观支持（adaptive 跟随深浅色，dark 固定深色）。
 * 脚本不 import TS，注册表若调整（新增主题、改 label）需同步这里。
 */
const THEMES = [
  { id: "default", label: "默认", hint: "Apple 纯色", tone: "adaptive" },
  { id: "glass", label: "毛玻璃", hint: "中性磨砂", tone: "adaptive" },
  { id: "paper", label: "纸感", hint: "暖纸墨蓝", tone: "adaptive" },
  { id: "midnight", label: "极夜", hint: "星空深蓝", tone: "dark" },
  { id: "sakura", label: "樱花", hint: "柔粉玫瑰", tone: "adaptive" },
  { id: "mint", label: "薄荷", hint: "鼠尾草绿", tone: "adaptive" },
  { id: "sunset", label: "日落", hint: "蜜桃陶土", tone: "adaptive" },
  { id: "mono", label: "黑白", hint: "编辑灰阶", tone: "adaptive" },
];

/** theme.css / themes.css 的「主题引擎」只作用于这 6 套（毛玻璃由 glass.css 自己接管）。 */
const ENGINE_THEME_IDS = new Set(["paper", "midnight", "sakura", "mint", "sunset", "mono"]);

/** 手机截图至少 3 套；这里取视觉差异最大的 4 套。 */
const MOBILE_SHOT_IDS = ["paper", "midnight", "sakura", "mint"];

/**
 * 深色主题的情侣会话强调底（themes.css 第 11 节 `--couple-bubble`）：
 * 不定义时回落到 `--couple`；mono 深色用「白底黑字」反转，不定义该 token。
 */
const COUPLE_BUBBLE = {
  paper: "#a06070",
  midnight: "#c14a6f",
  sakura: "#c04a6e",
  mint: "#9c5a6c",
  sunset: "#b0565f",
};
const COUPLE_BUBBLE_THEMES = ["paper", "midnight", "sakura", "mint", "sunset", "mono"];

/** 深色外观下逐套验证的主题（全部 adaptive：默认、毛玻璃 + 5 套新主题，共 7 套）。 */
const ADAPTIVE_THEME_IDS = THEMES.filter((theme) => theme.tone === "adaptive").map(
  (theme) => theme.id,
);

const labelOf = (id) => THEMES.find((theme) => theme.id === id)?.label ?? id;

// 手机上下文用固定 UA，保证设备识别稳定（与 scripts/test-device.mjs 一致）。
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";

// ---------------------------------------------------------------------------
// 断言与日志
// ---------------------------------------------------------------------------

const checks = [];
const failures = [];
const consoleErrors = [];
const screenshotPaths = [];
/** 实测对比度记录（写入最终 JSON，文档与汇报引用同一组数字）。 */
const measurements = [];

/** 当前正在验收的主题 id：失败信息里带上它，方便定位是哪套主题。 */
let currentTheme = null;

/**
 * 记录一条断言。
 * @param {boolean} ok
 * @param {string} name 断言名（动词 + 对象，能独立读懂）
 * @param {{expected?: string, actual?: string, theme?: string|null}} detail
 */
function check(ok, name, { expected = "", actual = "", theme = currentTheme } = {}) {
  const entry = {
    theme: theme ?? "",
    name,
    ok: Boolean(ok),
    expected: String(expected ?? ""),
    actual: String(actual ?? ""),
  };
  checks.push(entry);
  if (!ok) failures.push(entry);

  const where = entry.theme ? `[${entry.theme}] ` : "";
  if (entry.ok) {
    console.log(`  ✓ ${where}${name}`);
  } else {
    console.log(`  ✗ ${where}${name}`);
    if (entry.expected) console.log(`      期望：${entry.expected}`);
    console.log(`      实际：${entry.actual || "（空）"}`);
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

const errorCount = () => consoleErrors.length;

/** 从「切换前记录的点」取出新增的 console error，用于逐主题断言「无 console error」。 */
function errorsSince(mark) {
  return consoleErrors.slice(mark);
}

// ---------------------------------------------------------------------------
// 颜色 / 对比度工具（WCAG 2.x 相对亮度）
// ---------------------------------------------------------------------------

/**
 * 解析 computed style 里的颜色：rgb()/rgba()/hex/color(srgb ...)。
 * 返回 { r, g, b, a }（r/g/b 为 0–255 浮点）。
 */
function parseColor(value) {
  if (!value || typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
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

  // Chrome 对 color-mix()/color() 的计算值可能序列化成 color(srgb r g b / a)。
  const srgb = text.match(/color\(\s*srgb\s+([^)]+)\)/i);
  if (srgb) {
    const parts = srgb[1].split(/[\s/]+/).filter(Boolean);
    const channel = (part) => {
      const number = Number.parseFloat(part);
      if (!Number.isFinite(number)) return 0;
      return part.includes("%") ? Number.parseFloat(part) / 100 : number;
    };
    const alpha = parts[3] !== undefined ? Number.parseFloat(parts[3]) : 1;
    return {
      r: channel(parts[0]) * 255,
      g: channel(parts[1]) * 255,
      b: channel(parts[2]) * 255,
      a: Number.isFinite(alpha) ? alpha : 1,
    };
  }
  return null;
}

/** 相对亮度（0 黑 → 1 白）；无法解析时返回 null。 */
function luminanceOf(color) {
  const parsed = typeof color === "string" ? parseColor(color) : color;
  if (!parsed) return null;
  const linear = [parsed.r, parsed.g, parsed.b].map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/** 两个不透明颜色的对比度（1–21）。 */
function contrastRatio(foreground, background) {
  const fg = typeof foreground === "string" ? parseColor(foreground) : foreground;
  const bg = typeof background === "string" ? parseColor(background) : background;
  if (!fg || !bg) return null;
  const lighter = Math.max(luminanceOf(fg), luminanceOf(bg));
  const darker = Math.min(luminanceOf(fg), luminanceOf(bg));
  return (lighter + 0.05) / (darker + 0.05);
}

/** alpha 合成：foreground 叠在 background 上，返回不透明颜色。 */
function compositeOver(foreground, background) {
  const fg = typeof foreground === "string" ? parseColor(foreground) : foreground;
  const bg = typeof background === "string" ? parseColor(background) : background;
  if (!fg || !bg) return null;
  const alpha = fg.a ?? 1;
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  };
}

function rgbToCss(color) {
  if (!color) return "?";
  const round = (value) => Math.round(value);
  if ((color.a ?? 1) < 1) {
    return `rgba(${round(color.r)}, ${round(color.g)}, ${round(color.b)}, ${color.a})`;
  }
  return `rgb(${round(color.r)}, ${round(color.g)}, ${round(color.b)})`;
}

/** 从 computed background-image 里抽出所有颜色（用于渐变按钮 / 渐变背景的采样）。 */
function colorsOfBackgroundImage(backgroundImage) {
  if (!backgroundImage || backgroundImage === "none") return [];
  const matches = String(backgroundImage).match(/rgba?\([^)]*\)|color\(\s*srgb[^)]*\)/gi) ?? [];
  return matches.map((item) => parseColor(item)).filter(Boolean);
}

// ---------------------------------------------------------------------------
// 页面探针：一次 evaluate 取回断言需要的全部计算样式
// ---------------------------------------------------------------------------

function readPageState(page) {
  return page.evaluate(() => {
    const root = document.documentElement;

    const nodeInfo = (element) => {
      if (!element) return null;
      const style = window.getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        borderTopColor: style.borderTopColor,
        borderTopWidth: style.borderTopWidth,
        borderTopStyle: style.borderTopStyle,
        boxShadow: style.boxShadow,
        color: style.color,
        colorScheme: style.colorScheme,
      };
    };

    const pseudoInfo = (element, which) => {
      if (!element) return null;
      const style = window.getComputedStyle(element, which);
      return {
        content: style.content,
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        backdropFilter: style.backdropFilter || style.webkitBackdropFilter || "none",
        borderTopColor: style.borderTopColor,
        boxShadow: style.boxShadow,
      };
    };

    // 自定义属性是「原样文本」（可能是 hex / rgba() / 渐变），颜色用探针元素解析成 rgb。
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
    /** 统一把「任意颜色写法」规范成 computed 的 rgb()/rgba() 字符串，便于比较。 */
    const normalizeColor = (value) => resolveColor(value);

    const getRawToken = (name) =>
      window.getComputedStyle(root).getPropertyValue(name).trim();
    const token = (name) => {
      const raw = getRawToken(name);
      return { raw, rgb: raw && !/(gradient|url)\(/i.test(raw) ? resolveColor(raw) : null };
    };

    const shell = document.querySelector(".app-shell");
    const bodyStyle = window.getComputedStyle(document.body);
    const shellStyle = shell ? window.getComputedStyle(shell) : null;

    // ---- 主题引擎变量是否真的作用到了 body / .app-shell（契约 §3）----
    const wallRaw = getRawToken("--theme-wall");
    const shellRaw = getRawToken("--theme-shell");
    const shellBorderRaw = getRawToken("--theme-shell-border");
    const themeTokenUsage = {
      wall: wallRaw
        ? /(gradient|url)\(/i.test(wallRaw)
          ? /gradient|url/i.test(String(bodyStyle.backgroundImage)) &&
            bodyStyle.backgroundImage !== "none"
          : normalizeColor(bodyStyle.backgroundColor) === normalizeColor(wallRaw)
        : null,
      shell: shellRaw
        ? /gradient/i.test(shellRaw)
          ? Boolean(shellStyle) && shellStyle.backgroundImage !== "none"
          : Boolean(shellStyle) &&
            normalizeColor(shellStyle.backgroundColor) === normalizeColor(shellRaw)
        : null,
      shellBorder: shellBorderRaw
        ? Boolean(shellStyle) &&
          normalizeColor(shellStyle.borderTopColor) === normalizeColor(shellBorderRaw)
        : null,
    };
    const themeTokens = {
      wall: { raw: wallRaw },
      shell: { raw: shellRaw },
      shellBorder: { raw: shellBorderRaw },
      ring: { raw: getRawToken("--theme-ring") },
      overlay: { raw: getRawToken("--theme-overlay") },
    };

    // ---- 主题图库 ----
    const group = document.querySelector(".settings-group.theme-settings");
    const grid = group ? group.querySelector(".theme-choices") : null;
    const cards = group ? [...group.querySelectorAll("button.theme-choice")] : [];
    const gridStyle = grid ? window.getComputedStyle(grid) : null;
    const themeGallery = group
      ? {
          groupExists: true,
          radiogroup: Boolean(group.querySelector('[role="radiogroup"][aria-label="主题"]')),
          gridClientWidth: grid ? grid.clientWidth : 0,
          gridScrollWidth: grid ? grid.scrollWidth : 0,
          gridTemplateColumns: gridStyle ? gridStyle.gridTemplateColumns : "",
          // 设置分组「主题」行右侧的「当前：<label> · <hint>（固定深色/跟随深浅色）」说明。
          // 注意：分组里第一个 .settings-row 是后加的「聊天背景」行（最高优先级说明），
          // 必须按 <b>主题</b> 定位主题行，不能用 querySelector 取第一个。
          settingsDescription:
            [...(group?.querySelectorAll(".settings-row") ?? [])]
              .find((row) => row.querySelector("b")?.textContent?.trim() === "主题")
              ?.querySelector("small")
              ?.textContent?.trim() ?? "",
          cards: cards.map((card) => {
            const preview = card.querySelector(".theme-choice-preview");
            const previewClass = preview
              ? [...preview.classList].find((name) =>
                  name.startsWith("theme-choice-preview-"),
                ) ?? null
              : null;
            const rect = card.getBoundingClientRect();
            const previewStyle = preview ? window.getComputedStyle(preview) : null;
            return {
              previewClass,
              label: card.querySelector(".theme-choice-label b")?.textContent?.trim() ?? "",
              hint: card.querySelector(".theme-choice-label small")?.textContent?.trim() ?? "",
              ariaLabel: card.getAttribute("aria-label"),
              ariaChecked: card.getAttribute("aria-checked"),
              active: card.classList.contains("active"),
              rect: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
              previewSignature: previewStyle
                ? `${previewStyle.backgroundColor}|${previewStyle.backgroundImage}`
                : "（没有 .theme-choice-preview）",
            };
          }),
        }
      : { groupExists: false, cards: [] };

    const modal = document.querySelector(".modal-card");
    const modalStyle = modal ? window.getComputedStyle(modal) : null;
    const modalOverflowX = modal ? Math.max(0, modal.scrollWidth - modal.clientWidth) : 0;

    // ---- 主按钮（.primary-btn）对比度采样 ----
    // 真实页面上主按钮分布在弹窗里，为了「每套主题都能量到」这里临时插入一个
    // 同 class 的探针按钮，量到的就是当前主题下 .primary-btn 的计算样式本身。
    const buttonProbe = document.createElement("button");
    buttonProbe.type = "button";
    buttonProbe.className = "primary-btn";
    buttonProbe.textContent = "对比度采样";
    buttonProbe.style.cssText =
      "position:fixed;left:-9999px;top:0;visibility:hidden;pointer-events:none";
    document.body.appendChild(buttonProbe);
    const buttonStyle = window.getComputedStyle(buttonProbe);
    const primaryButton = {
      exists: true,
      color: buttonStyle.color,
      backgroundColor: buttonStyle.backgroundColor,
      backgroundImage: buttonStyle.backgroundImage,
      borderTopColor: buttonStyle.borderTopColor,
    };
    buttonProbe.remove();

    const clientWidth = root.clientWidth;
    const overflowX = Math.max(
      root.scrollWidth - clientWidth,
      document.body.scrollWidth - clientWidth,
    );

    return {
      skin: root.getAttribute("data-skin"),
      appearance: root.getAttribute("data-appearance"),
      inlineColorScheme: root.style.colorScheme,
      colorScheme: window.getComputedStyle(root).colorScheme,
      storedTheme: window.localStorage.getItem("paopao-theme"),
      storedAppearance: window.localStorage.getItem("paopao-appearance"),
      // 浏览器状态栏颜色（appearance.ts 维护，固定深色主题需同步压深）
      themeColorMeta:
        document.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      overflowX,
      modalOverflowX,
      html: nodeInfo(root),
      body: nodeInfo(document.body),
      appShell: nodeInfo(shell),
      appShellBefore: pseudoInfo(shell, "::before"),
      appShellAfter: pseudoInfo(shell, "::after"),
      // 登录页（契约 §2：登录页/启动页也要按主题渲染）
      authShell: nodeInfo(document.querySelector(".auth-shell")),
      authCard: nodeInfo(document.querySelector(".auth-card")),
      tokens: {
        ink: token("--ink"),
        paper: token("--paper"),
        surface: token("--surface"),
        surface2: token("--surface-2"),
        cream: token("--cream"),
        blue: token("--blue"),
        accent: token("--accent"),
        couple: token("--couple"),
        coupleBubble: token("--couple-bubble"),
      },
      themeTokens,
      themeTokenUsage,
      themeGallery,
      modal: modal
        ? {
            exists: true,
            scrollWidth: modal.scrollWidth,
            clientWidth: modal.clientWidth,
            overflowX: modalOverflowX,
            ...(modalStyle ? { background: modalStyle.backgroundColor } : {}),
          }
        : { exists: false },
      primaryButton,
    };
  });
}

/** 读取情侣会话里「自己」的消息气泡：背景强调底 + 白色文字（用于深色对比度回归）。 */
function readCoupleBubble(page) {
  return page.evaluate(() => {
    const chat = document.querySelector(".chat.is-couple");
    const bubbles = chat
      ? [...chat.querySelectorAll(".message-row.own .message-bubble:not(.failed)")]
      : [];
    const bubble = bubbles[0];
    const rootStyle = window.getComputedStyle(document.documentElement);
    const style = bubble ? window.getComputedStyle(bubble) : null;
    const chatStyle = chat ? window.getComputedStyle(chat) : null;
    return {
      chatExists: Boolean(chat),
      count: bubbles.length,
      color: style ? style.color : null,
      backgroundColor: style ? style.backgroundColor : null,
      backgroundImage: style ? style.backgroundImage : null,
      chatBackgroundColor: chatStyle ? chatStyle.backgroundColor : null,
      // 主题层定义的深色情侣气泡 token 原样文本（mono 应为空，回落到 --couple）
      coupleBubbleToken: rootStyle.getPropertyValue("--couple-bubble").trim(),
      coupleToken: rootStyle.getPropertyValue("--couple").trim(),
    };
  });
}

/** 把 body / 外壳的计算样式压成可比较的字符串签名，用于「和默认主题不同 / 回到默认」断言。 */
function bodySignature(state) {
  return [state.body?.backgroundColor, state.body?.backgroundImage].join("|");
}

function shellSignature(state) {
  return [
    state.appShell?.backgroundColor,
    state.appShell?.backgroundImage,
    state.appShell?.borderTopColor,
    state.appShell?.boxShadow,
    state.appShellBefore?.backgroundColor,
    state.appShellBefore?.backgroundImage,
  ].join("|");
}

/** 页面整体是否深色底：html/body 的实色背景、body 渐变里的深色停靠点、--paper token 任一足够深。 */
function darkBackgroundEvidence(state) {
  const evidence = [];

  const consider = (label, color) => {
    const parsed = typeof color === "string" ? parseColor(color) : color;
    if (!parsed || parsed.a < 0.5) return false;
    const luminance = luminanceOf(parsed);
    evidence.push({ label, color: rgbToCss(parsed), luminance });
    return luminance !== null && luminance < 0.3;
  };

  for (const [label, node] of [
    ["html", state.html],
    ["body", state.body],
  ]) {
    if (!node) continue;
    if (consider(`${label}.backgroundColor`, node.backgroundColor)) return { dark: true, evidence };
    const gradientColors = colorsOfBackgroundImage(node.backgroundImage);
    const darkStop = gradientColors.find((color) => {
      if (color.a < 0.5) return false;
      const luminance = luminanceOf(color);
      evidence.push({
        label: `${label}.backgroundImage`,
        color: rgbToCss(color),
        luminance,
      });
      return luminance !== null && luminance < 0.3;
    });
    if (darkStop) return { dark: true, evidence };
  }

  const paper = state.tokens?.paper?.rgb;
  if (paper) {
    const luminance = luminanceOf(paper);
    evidence.push({ label: "--paper", color: paper, luminance });
    if (luminance !== null && luminance < 0.3) return { dark: true, evidence };
  }
  return { dark: false, evidence };
}

function evidenceSummary(evidence) {
  return evidence
    .slice(-8)
    .map((entry) => `${entry.label}=${entry.color}（亮度=${entry.luminance?.toFixed?.(3) ?? "?"}）`)
    .join("；");
}

/**
 * 正文对比度：--ink 对 --surface。
 * 玻璃主题的 --surface 是半透明，这里按「surface 叠在 --paper 上的合成色」近似
 * （忽略了背景墙渐变在卡片后面的细微变化），所以是保守近似值。
 */
function textContrast(state) {
  const ink = parseColor(state.tokens?.ink?.rgb ?? "");
  const surface = parseColor(state.tokens?.surface?.rgb ?? "");
  const paper = parseColor(state.tokens?.paper?.rgb ?? "") ?? {
    r: 255,
    g: 255,
    b: 255,
    a: 1,
  };
  if (!ink || !surface) return null;
  const surfaceComposite = surface.a < 1 ? compositeOver(surface, paper) : surface;
  const inkComposite = ink.a < 1 ? compositeOver(ink, surfaceComposite) : ink;
  return {
    ratio: contrastRatio(inkComposite, surfaceComposite),
    ink: state.tokens.ink.raw,
    surface: state.tokens.surface.raw,
    composite: surface.a < 1 ? rgbToCss(surfaceComposite) : null,
  };
}

/**
 * 主按钮对比度：.primary-btn 的文字色对其背景色。
 * 背景可能是纯色，也可能是渐变（取渐变里每个可见色停靠点，按最差的一个算）。
 * 半透明背景按「叠在 --surface 上」近似。
 */
function primaryButtonContrast(state) {
  const button = state.primaryButton;
  if (!button?.exists) return null;
  const text = parseColor(button.color);
  if (!text) return null;

  const surface = parseColor(state.tokens?.surface?.rgb ?? "") ?? {
    r: 255,
    g: 255,
    b: 255,
    a: 1,
  };
  const paper = parseColor(state.tokens?.paper?.rgb ?? "") ?? {
    r: 255,
    g: 255,
    b: 255,
    a: 1,
  };
  const surfaceComposite = surface.a < 1 ? compositeOver(surface, paper) : surface;

  const backgroundCandidates = [];
  const background = parseColor(button.backgroundColor);
  if (background && background.a > 0.01) backgroundCandidates.push(background);
  for (const color of colorsOfBackgroundImage(button.backgroundImage)) {
    if (color.a > 0.01) backgroundCandidates.push(color);
  }
  if (backgroundCandidates.length === 0) return null;

  let worst = null;
  for (const candidate of backgroundCandidates) {
    const composited = candidate.a < 1 ? compositeOver(candidate, surfaceComposite) : candidate;
    const textColor = text.a < 1 ? compositeOver(text, composited) : text;
    const ratio = contrastRatio(textColor, composited);
    if (ratio === null) continue;
    if (!worst || ratio < worst.ratio) {
      worst = { ratio, background: rgbToCss(composited), text: rgbToCss(textColor) };
    }
  }
  return worst;
}

// ---------------------------------------------------------------------------
// 页面操作
// ---------------------------------------------------------------------------

/** 确认服务与冻结构建已就绪：/ 可访问、/assets/app.js 是 200 的 JS。 */
async function preflight() {
  try {
    const rootResponse = await fetch(`${base}/`);
    check(
      rootResponse.ok,
      "预检：GET / 返回 200",
      { expected: "200", actual: `HTTP ${rootResponse.status}`, theme: null },
    );
    const jsResponse = await fetch(`${base}/assets/app.js`);
    const contentType = jsResponse.headers.get("content-type") ?? "";
    check(
      jsResponse.ok,
      "预检：GET /assets/app.js 返回 200",
      { expected: "200", actual: `HTTP ${jsResponse.status}`, theme: null },
    );
    check(
      /javascript/i.test(contentType),
      "预检：/assets/app.js 的 Content-Type 是 JavaScript",
      { expected: "包含 javascript", actual: contentType, theme: null },
    );
  } catch (error) {
    check(false, "预检：能访问测试服务", {
      expected: `可访问 ${base}`,
      actual: error.message,
      theme: null,
    });
  }

  if (failures.length > 0) {
    console.error(
      `\n[themes] 预检失败：请先在另一个终端启动独立测试服务（用 Lead 冻结的构建目录）：\n` +
        `  rm -f .data/themes-test.db*\n` +
        `  PORT=8896 DB_PATH="$PWD/.data/themes-test.db" STATIC_DIR="$PWD/dsh-scratchpad/themes-dist" node server/src/index.ts\n` +
        `若 8896 被占用，换端口后用 BASE_URL=http://127.0.0.1:8895 node scripts/test-themes.mjs`,
    );
    process.exit(1);
  }
}

async function login(page) {
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(700);
}

/** 桌面端打开第一个会话，让主题截图里能看到聊天区。 */
async function openFirstConversation(page) {
  const conversation = page.locator(".conversation").first();
  if ((await conversation.count()) === 0) return false;
  await conversation.click();
  await page.waitForSelector(".chat", { timeout: 10000 });
  await page.waitForTimeout(650);
  return true;
}

/** 打开设置弹窗，等「主题」分组出现（桌面 / 手机通用）。 */
async function openSettings(page) {
  const entry = page.locator(".me-button:visible").first();
  await entry.click();
  await page.waitForSelector(".settings-group.theme-settings", { timeout: 10000 });
  await page.locator(".settings-group.theme-settings").scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(450);
}

async function closeSettings(page) {
  const close = page.locator('.modal-head button[aria-label="关闭"]').first();
  if (await close.count()) {
    await close.click().catch(async () => {
      await page.keyboard.press("Escape");
    });
  } else {
    await page.keyboard.press("Escape");
  }
  await page
    .waitForSelector(".settings-group.theme-settings", { state: "detached", timeout: 8000 })
    .catch(() => {});
  await page.waitForTimeout(400);
}

/**
 * 手机端打开设置：底部标签栏没有固定的「设置」按钮，要先切到「我」标签，
 * 再点账号卡（.me-button.me-card）打开设置弹窗。
 */
async function openMobileSettings(page) {
  const meTab = page.locator('.sidebar-tab[data-tab="me"]');
  if ((await meTab.count()) > 0) {
    await meTab.click().catch(() => {});
    await page.waitForTimeout(300);
  }
  await page.locator(".me-button:visible").first().click();
  await page.waitForSelector(".settings-group.theme-settings", { timeout: 10000 });
  await page.locator(".settings-group.theme-settings").scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(450);
}

/** 点主题卡并等待 <html data-skin> 与 localStorage 同步（CSS / React 都在这一拍生效）。 */
async function selectTheme(page, id) {
  const label = labelOf(id);
  const group = page.locator(".settings-group.theme-settings");
  await group.getByRole("radio", { name: label, exact: true }).click();
  await page.waitForFunction(
    (themeId) => {
      const skin = document.documentElement.getAttribute("data-skin");
      return themeId === "default" ? skin === null : skin === themeId;
    },
    id,
    { timeout: 8000 },
  );
  await page.waitForFunction(
    (themeId) => {
      const stored = window.localStorage.getItem("paopao-theme");
      return themeId === "default" ? stored === null : stored === themeId;
    },
    id,
    { timeout: 8000 },
  );
  await page.waitForTimeout(450);
}

/** 点外观分段控件（跟随系统 / 浅色 / 深色）。 */
async function selectAppearance(page, label) {
  await page
    .locator(".settings-group.appearance-settings")
    .getByRole("radio", { name: label, exact: true })
    .click();
  await page.waitForTimeout(450);
}

/** 截图并登记（最终统一检查文件落盘）。 */
async function screenshot(page, path) {
  await page.screenshot({ path });
  if (!screenshotPaths.includes(path)) screenshotPaths.push(path);
}

// ---------------------------------------------------------------------------
// 单套主题的断言
// ---------------------------------------------------------------------------

/**
 * 浅色外观（midnight 在浅色外观下也应是固定深色）下的逐主题断言。
 * @param {object} state readPageState 的结果
 * @param {object} baseline 默认主题的基线签名
 * @param {{id:string,label:string,tone:string}} theme
 * @param {number} consoleMark 切换前 console error 的数量
 */
function assertThemeLight(state, baseline, theme, consoleMark) {
  currentTheme = theme.id;

  check(state.skin === (theme.id === "default" ? null : theme.id), "html[data-skin] 与注册表 id 一致", {
    expected: theme.id === "default" ? "无 data-skin" : `data-skin="${theme.id}"`,
    actual: `data-skin=${state.skin}`,
  });
  check(
    state.storedTheme === (theme.id === "default" ? null : theme.id),
    "localStorage.paopao-theme 与注册表 id 一致",
    {
      expected: theme.id === "default" ? "已删除" : theme.id,
      actual: state.storedTheme ?? "null（已删除）",
    },
  );

  // body 背景：默认主题回到基线；其它主题必须有该主题的背景墙（且与默认不同）。
  if (theme.id === "default") {
    check(
      bodySignature(state) === baseline.bodySignature,
      "默认主题 body 背景保持基线（Apple 纯色）",
      { expected: baseline.bodySignature, actual: bodySignature(state) },
    );
  } else {
    check(
      bodySignature(state) !== baseline.bodySignature,
      "body 应用了该主题背景（与默认不同）",
      { expected: `≠ ${baseline.bodySignature}`, actual: bodySignature(state) },
    );
  }

  // 主题引擎：--theme-wall → body 背景（契约 §3）；毛玻璃由 glass.css 自己接管，不查这些变量。
  if (ENGINE_THEME_IDS.has(theme.id)) {
    check(
      state.themeTokens.wall.raw.length > 0,
      "--theme-wall 已定义",
      { expected: "非空", actual: state.themeTokens.wall.raw.slice(0, 120) },
    );
    check(
      state.themeTokenUsage.wall === true,
      "--theme-wall 已作用到 body 背景",
      {
        expected: "body.background = var(--theme-wall)",
        actual: `usage=${state.themeTokenUsage.wall}；body=${state.body.backgroundImage.slice(0, 120)}`,
      },
    );
    check(
      state.themeTokens.shell.raw.length > 0,
      "--theme-shell 已定义",
      { expected: "非空", actual: state.themeTokens.shell.raw.slice(0, 120) },
    );
    check(
      state.themeTokenUsage.shell === true,
      "--theme-shell 已作用到 .app-shell 背景",
      {
        expected: "app-shell.background = var(--theme-shell)",
        actual: `usage=${state.themeTokenUsage.shell}；app-shell=${state.appShell?.backgroundColor}`,
      },
    );
    check(
      state.themeTokens.shellBorder.raw.length > 0,
      "--theme-shell-border 已定义",
      { expected: "非空", actual: state.themeTokens.shellBorder.raw },
    );
    check(
      state.themeTokenUsage.shellBorder === true,
      "--theme-shell-border 已作用到 .app-shell 描边",
      {
        expected: "app-shell.border-top-color = var(--theme-shell-border)",
        actual: `usage=${state.themeTokenUsage.shellBorder}；border-top-color=${state.appShell?.borderTopColor}`,
      },
    );
    check(
      parseFloat(state.appShell?.borderTopWidth ?? "0") >= 1,
      ".app-shell 有 1px 描边",
      { expected: "border-top-width ≥ 1px", actual: state.appShell?.borderTopWidth },
    );
  }

  // 外壳背景 / 描边与默认不同（毛玻璃等非引擎主题用这条兜底）；默认主题则必须回到基线。
  if (theme.id === "default") {
    check(
      shellSignature(state) === baseline.shellSignature,
      "默认主题 .app-shell 背景/描边保持基线",
      {
        expected: baseline.shellSignature.slice(0, 140),
        actual: shellSignature(state).slice(0, 140),
      },
    );
  } else {
    check(
      shellSignature(state) !== baseline.shellSignature,
      ".app-shell 背景/描边应用了该主题（与默认不同）",
      {
        expected: `≠ ${baseline.shellSignature.slice(0, 140)}`,
        actual: shellSignature(state).slice(0, 140),
      },
    );
  }

  // 深色 / 浅色基调：固定深色的极夜单独断言，其余主题在浅色外观下应是深色字。
  const inkLuminance = luminanceOf(state.tokens.ink?.rgb);
  if (theme.tone !== "dark") {
    check(inkLuminance !== null && inkLuminance < 0.5, "浅色外观下 --ink 为深色（亮度 < 0.5）", {
      expected: "< 0.5",
      actual: `--ink=${state.tokens.ink?.raw} → ${state.tokens.ink?.rgb}，亮度=${inkLuminance?.toFixed(3)}`,
    });
  }

  if (theme.tone === "dark") {
    const evidence = darkBackgroundEvidence(state);
    check(evidence.dark, "固定深色主题在浅色外观下仍为深色背景", {
      expected: "主题背景亮度 < 0.3",
      actual: evidenceSummary(evidence.evidence),
    });
    check(
      inkLuminance !== null && inkLuminance > 0.6,
      "固定深色主题 --ink 为浅色（亮度 > 0.6）",
      { expected: "> 0.6", actual: `${state.tokens.ink?.raw}，亮度=${inkLuminance?.toFixed(3)}` },
    );
  }

  // 固定深色主题会同步压深浏览器 color-scheme 与 theme-color；adaptive 主题跟随外观。
  const expectedScheme = theme.tone === "dark" ? "dark" : "light";
  check((state.colorScheme ?? "").includes(expectedScheme), "浅色外观下 html color-scheme 正确", {
    expected: expectedScheme,
    actual: state.colorScheme,
  });
  const metaLuminance = luminanceOf(state.themeColorMeta);
  if (theme.tone === "dark") {
    check(metaLuminance !== null && metaLuminance < 0.3, "固定深色主题同步压深 meta[name=theme-color]", {
      expected: "亮度 < 0.3",
      actual: `${state.themeColorMeta}（亮度=${metaLuminance?.toFixed(3)}）`,
    });
  } else {
    check(metaLuminance !== null && metaLuminance > 0.5, "浅色外观下 meta[name=theme-color] 为浅色", {
      expected: "亮度 > 0.5",
      actual: `${state.themeColorMeta}（亮度=${metaLuminance?.toFixed(3)}）`,
    });
  }

  // 对比度（契约 §5.7）
  const text = textContrast(state);
  check(text !== null && text.ratio !== null && text.ratio >= 4.5, "--ink 对 --surface 对比度 ≥ 4.5", {
    expected: "≥ 4.5",
    actual: text
      ? `${text.ratio?.toFixed(2)}（--ink=${text.ink}，--surface=${text.surface}${
          text.composite ? `，半透明 surface 合成后 ${text.composite}` : ""
        }）`
      : "找不到 --ink / --surface 颜色",
  });

  const button = primaryButtonContrast(state);
  check(button !== null && button.ratio >= 3.0, ".primary-btn 文字/背景对比度 ≥ 3.0", {
    expected: "≥ 3.0",
    actual: button
      ? `${button.ratio.toFixed(2)}（文字 ${button.text} / 背景 ${button.background}）`
      : "找不到 .primary-btn 或背景色",
  });

  measurements.push({
    theme: theme.id,
    mode: theme.tone === "dark" ? "light-appearance(fixed-dark)" : "light-appearance",
    inkSurface: text?.ratio ?? null,
    primaryButton: button?.ratio ?? null,
  });

  // 逐主题的 console error
  const newErrors = errorsSince(consoleMark);
  check(newErrors.length === 0, "切换主题过程无新增 console error", {
    expected: "0 条",
    actual: newErrors.length > 0 ? newErrors.join(" | ") : "0 条",
  });
}

/**
 * 深色外观下的逐主题断言：--ink 变浅、主题背景变暗、对比度仍达标。
 */
function assertThemeDark(state, theme, consoleMark) {
  currentTheme = theme.id;

  check(state.appearance === "dark", "html[data-appearance=dark]", {
    expected: "dark",
    actual: state.appearance,
  });
  const expectedSkin = theme.id === "default" ? null : theme.id;
  check(
    state.skin === expectedSkin,
    theme.id === "default" ? "深色外观下保持默认主题（无 data-skin）" : "html[data-skin] 保持当前主题",
    {
      expected: expectedSkin ?? "无 data-skin",
      actual: state.skin ?? "无 data-skin",
    },
  );
  check(
    state.storedTheme === expectedSkin,
    theme.id === "default"
      ? "深色外观下默认主题不写 localStorage.paopao-theme"
      : "localStorage.paopao-theme 保持当前主题",
    {
      expected: expectedSkin ?? "null（已删除）",
      actual: state.storedTheme ?? "null（已删除）",
    },
  );

  const inkLuminance = luminanceOf(state.tokens.ink?.rgb);
  check(inkLuminance !== null && inkLuminance > 0.6, "深色外观下 --ink 为浅色（亮度 > 0.6）", {
    expected: "> 0.6",
    actual: `--ink=${state.tokens.ink?.raw} → ${state.tokens.ink?.rgb}，亮度=${inkLuminance?.toFixed(3)}`,
  });

  const evidence = darkBackgroundEvidence(state);
  check(evidence.dark, "深色外观下主题背景为暗色（亮度 < 0.3）", {
    expected: "主题背景亮度 < 0.3",
    actual: evidenceSummary(evidence.evidence),
  });

  check((state.colorScheme ?? "").includes("dark"), "深色外观下 html color-scheme=dark", {
    expected: "dark",
    actual: state.colorScheme,
  });
  const metaLuminance = luminanceOf(state.themeColorMeta);
  check(metaLuminance !== null && metaLuminance < 0.3, "深色外观下 meta[name=theme-color] 为深色", {
    expected: "亮度 < 0.3",
    actual: `${state.themeColorMeta}（亮度=${metaLuminance?.toFixed(3)}）`,
  });

  const text = textContrast(state);
  check(text !== null && text.ratio !== null && text.ratio >= 4.5, "深色下 --ink 对 --surface 对比度 ≥ 4.5", {
    expected: "≥ 4.5",
    actual: text
      ? `${text.ratio?.toFixed(2)}（--ink=${text.ink}，--surface=${text.surface}${
          text.composite ? `，半透明 surface 合成后 ${text.composite}` : ""
        }）`
      : "找不到 --ink / --surface 颜色",
  });

  const button = primaryButtonContrast(state);
  check(button !== null && button.ratio >= 3.0, "深色下 .primary-btn 文字/背景对比度 ≥ 3.0", {
    expected: "≥ 3.0",
    actual: button
      ? `${button.ratio.toFixed(2)}（文字 ${button.text} / 背景 ${button.background}）`
      : "找不到 .primary-btn 或背景色",
  });

  measurements.push({
    theme: theme.id,
    mode: "dark-appearance",
    inkSurface: text?.ratio ?? null,
    primaryButton: button?.ratio ?? null,
  });

  const newErrors = errorsSince(consoleMark);
  check(newErrors.length === 0, "深色切换过程无新增 console error", {
    expected: "0 条",
    actual: newErrors.length > 0 ? newErrors.join(" | ") : "0 条",
  });
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

await mkdir(shotsDir, { recursive: true });

console.log("\n[1/12] 服务预检");
await preflight();

const browser = await chromium.launch({ headless: true });
const startedAt = Date.now();

try {
  // -------------------------------------------------------------------------
  // [2/12] 登录页首屏：已存主题在登录页就生效（契约 §2）
  // -------------------------------------------------------------------------
  console.log("\n[2/12] 登录页首屏主题（预置 localStorage 后加载）");
  for (const id of ["paper", "midnight"]) {
    const theme = THEMES.find((entry) => entry.id === id);
    currentTheme = id;
    const loginContext = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      colorScheme: "light",
      locale: "zh-CN",
    });
    const loginPage = await loginContext.newPage();
    trackConsole(loginPage, `登录页-${id}`);
    // 模拟「上次选了这套主题」的用户：页面脚本执行前写入偏好。
    await loginPage.addInitScript((themeId) => {
      try {
        window.localStorage.setItem("paopao-theme", themeId);
      } catch {
        /* 隐私模式忽略 */
      }
    }, id);
    await loginPage.goto(`${base}/`, { waitUntil: "networkidle" });
    await loginPage.waitForSelector(".auth-card", { timeout: 20000 });
    await loginPage.waitForTimeout(450);

    const state = await readPageState(loginPage);
    check(state.skin === id, "登录页 html[data-skin] 按已存主题渲染", {
      expected: id,
      actual: state.skin,
    });
    check(state.storedTheme === id, "登录页保留 localStorage.paopao-theme", {
      expected: id,
      actual: state.storedTheme,
    });
    check(state.authCard !== null, "登录页存在 .auth-card");
    check(
      state.themeTokens.wall.raw.length > 0 && state.themeTokenUsage.wall === true,
      "登录页 body 应用主题背景墙",
      {
        expected: "--theme-wall 已定义并作用到 body",
        actual: `wall=${state.themeTokens.wall.raw.slice(0, 90)}；usage=${state.themeTokenUsage.wall}`,
      },
    );
    check(
      state.authShell !== null &&
        state.authShell.backgroundImage !== "none" &&
        state.authShell.backgroundImage === state.body.backgroundImage,
      "登录页 .auth-shell 与 body 使用同一主题背景墙",
      {
        expected: state.body.backgroundImage.slice(0, 140),
        actual: state.authShell?.backgroundImage?.slice(0, 140) ?? "找不到 .auth-shell",
      },
    );
    const inkLuminance = luminanceOf(state.tokens.ink?.rgb);
    if (theme.tone === "dark") {
      const evidence = darkBackgroundEvidence(state);
      check(evidence.dark, "登录页固定深色主题为深色背景", {
        expected: "主题背景亮度 < 0.3",
        actual: evidenceSummary(evidence.evidence),
      });
      check(
        inkLuminance !== null && inkLuminance > 0.6,
        "登录页固定深色主题 --ink 为浅色",
        { expected: "> 0.6", actual: `${state.tokens.ink?.raw}，亮度=${inkLuminance?.toFixed(3)}` },
      );
    } else {
      check(inkLuminance !== null && inkLuminance < 0.5, "登录页浅色主题 --ink 为深色", {
        expected: "< 0.5",
        actual: `${state.tokens.ink?.raw}，亮度=${inkLuminance?.toFixed(3)}`,
      });
    }
    await loginContext.close();
  }
  currentTheme = null;
  const loginErrors = consoleErrors.filter((entry) => entry.startsWith("登录页-"));
  check(loginErrors.length === 0, "登录页预置主题渲染无 console error", {
    expected: "0 条",
    actual: loginErrors.length > 0 ? loginErrors.join(" | ") : "0 条",
    theme: null,
  });

  // -------------------------------------------------------------------------
  // [3/12] 启动画面（splash）：首屏内联脚本按已存主题设置，midnight 不白闪
  // -------------------------------------------------------------------------
  console.log("\n[3/12] 启动画面随主题（阻断 app.js，只看 index.html 内联首屏）");
  for (const id of ["paper", "midnight", "default"]) {
    currentTheme = id === "default" ? null : id;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      colorScheme: "light",
      locale: "zh-CN",
    });
    const splashPage = await context.newPage();
    // 启动画面只依赖 index.html 的内联脚本 / 内联样式，这里把应用 JS 全部挡住，
    // 保证读到的是「React 挂载前」的首屏，而不是应用跑起来之后的界面。
    // 注意：构建后的 script src 带 `?v=<buildId>`，glob 匹配会漏掉查询串，这里用正则匹配路径。
    await splashPage.route(/\/assets\/app\.js/, (route) => route.abort());
    await splashPage.addInitScript((themeId) => {
      try {
        window.localStorage.setItem("paopao-appearance", "light");
        if (themeId === "default") window.localStorage.removeItem("paopao-theme");
        else window.localStorage.setItem("paopao-theme", themeId);
      } catch {
        /* 隐私模式忽略 */
      }
    }, id);
    await splashPage.goto(`${base}/`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await splashPage.waitForTimeout(500);

    const splash = await splashPage.evaluate(() => {
      const root = document.documentElement;
      const rootStyle = window.getComputedStyle(root);
      const splashEl = document.querySelector(".boot-splash");
      const splashStyle = splashEl ? window.getComputedStyle(splashEl) : null;
      return {
        skin: root.getAttribute("data-skin"),
        splashBgToken: rootStyle.getPropertyValue("--splash-bg").trim(),
        splashInkToken: rootStyle.getPropertyValue("--splash-ink").trim(),
        htmlBackgroundColor: rootStyle.backgroundColor,
        colorScheme: rootStyle.colorScheme,
        splashExists: Boolean(splashEl),
        splashColor: splashStyle ? splashStyle.color : null,
        // app.js 被阻断后 React 不应该已经挂载：有 .auth-shell 就说明读到的不是首屏。
        appMounted: Boolean(document.querySelector(".auth-shell, .app-shell")),
      };
    });

    if (id === "default") {
      check(splash.skin === null, "默认主题启动画面 html 无 data-skin（不变量）", {
        expected: "无 data-skin",
        actual: `data-skin=${splash.skin}`,
      });
      check(splash.splashBgToken === "", "默认主题启动画面不写 --splash-* 变量（沿用原浅色）", {
        expected: "空",
        actual: splash.splashBgToken || "（空）",
      });
      const bgLuminance = luminanceOf(splash.htmlBackgroundColor);
      check(bgLuminance !== null && bgLuminance > 0.5, "默认主题启动画面仍是原 Apple 浅色底", {
        expected: "亮度 > 0.5",
        actual: `${splash.htmlBackgroundColor}（亮度=${bgLuminance?.toFixed(3)}）`,
      });
    } else {
      const expectedBg = id === "paper" ? "#f2ece1" : "#06080f";
      check(splash.skin === id, "启动画面 html[data-skin] 按已存主题设置", {
        expected: id,
        actual: `data-skin=${splash.skin}`,
      });
      check(
        splash.splashExists && !splash.appMounted,
        "启动画面 .boot-splash 在应用 JS 加载前存在（React 未挂载）",
        { expected: "存在 .boot-splash 且无 .auth-shell", actual: `splash=${splash.splashExists} appMounted=${splash.appMounted}` },
      );
      check(splash.splashBgToken.toLowerCase() === expectedBg, "启动画面 --splash-bg 与主题底色一致", {
        expected: expectedBg,
        actual: splash.splashBgToken,
      });
      const bgLuminance = luminanceOf(splash.htmlBackgroundColor);
      if (id === "midnight") {
        check(
          bgLuminance !== null && bgLuminance < 0.3,
          "启动画面 midnight 为深色底（不白闪）",
          {
            expected: "亮度 < 0.3",
            actual: `${splash.htmlBackgroundColor}（亮度=${bgLuminance?.toFixed(3)}）`,
          },
        );
        check((splash.colorScheme ?? "").includes("dark"), "启动画面 midnight 的 color-scheme 为 dark", {
          expected: "dark",
          actual: splash.colorScheme,
        });
      } else {
        check(
          bgLuminance !== null && bgLuminance > 0.5,
          "启动画面 paper 为暖纸浅色底",
          {
            expected: "亮度 > 0.5",
            actual: `${splash.htmlBackgroundColor}（亮度=${bgLuminance?.toFixed(3)}）`,
          },
        );
      }
      const inkLuminance = luminanceOf(splash.splashColor);
      check(
        id === "midnight"
          ? inkLuminance !== null && inkLuminance > 0.6
          : inkLuminance !== null && inkLuminance < 0.5,
        "启动画面文字色与主题深浅一致",
        {
          expected: id === "midnight" ? "亮度 > 0.6" : "亮度 < 0.5",
          actual: `${splash.splashColor}（亮度=${inkLuminance?.toFixed(3)}）`,
        },
      );
    }
    await context.close();
  }
  currentTheme = null;

  // -------------------------------------------------------------------------
  // [4/12] 登录 + 默认主题基线
  // -------------------------------------------------------------------------
  console.log("\n[4/12] 登录与默认主题基线");
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    colorScheme: "light",
    locale: "zh-CN",
  });
  const page = await context.newPage();
  trackConsole(page, "桌面");
  await login(page);

  const initial = await readPageState(page);
  check(initial.skin === null, "登录后初始为默认主题（无 data-skin）", {
    expected: "无 data-skin",
    actual: `data-skin=${initial.skin}`,
  });
  check(initial.storedTheme === null, "默认主题不写 localStorage.paopao-theme", {
    expected: "null",
    actual: initial.storedTheme,
  });
  check(
    initial.overflowX <= 1,
    "默认主题桌面端无横向溢出",
    { expected: "≤ 1px", actual: `${initial.overflowX}px` },
  );

  const opened = await openFirstConversation(page);
  check(opened, "打开第一个会话（后续截图需要聊天区）", {
    expected: "有会话可打开",
    actual: opened ? "" : "找不到 .conversation",
  });

  // 基线：之后所有「与默认不同 / 回到默认」都拿这里比。
  const baselineState = await readPageState(page);
  const baseline = {
    bodySignature: bodySignature(baselineState),
    shellSignature: shellSignature(baselineState),
  };

  // -------------------------------------------------------------------------
  // [5/12] 设置 → 主题图库：8 张卡片
  // -------------------------------------------------------------------------
  console.log("\n[5/12] 设置 → 主题图库（8 张卡片）");
  currentTheme = null;
  await openSettings(page);
  let galleryState = await readPageState(page);
  check(galleryState.themeGallery.groupExists, "设置里有 section.settings-group.theme-settings");
  check(galleryState.themeGallery.radiogroup, '存在 [role="radiogroup"][aria-label="主题"]');
  check(galleryState.themeGallery.cards.length === 8, "主题分组有 8 张 button.theme-choice 卡片", {
    expected: "8 张",
    actual: `${galleryState.themeGallery.cards.length} 张`,
  });

  // label / hint / 预览类名与注册表一一对应；缩略图配色互不相同。
  const actualIds = galleryState.themeGallery.cards
    .map((card) => card.previewClass?.replace("theme-choice-preview-", "") ?? "?")
    .filter(Boolean);
  check(
    actualIds.length === 8 && new Set(actualIds).size === 8,
    "8 张卡片各带一个唯一的 theme-choice-preview-<id> 缩略图",
    { expected: THEMES.map((theme) => theme.id).join(","), actual: actualIds.join(",") },
  );
  for (const theme of THEMES) {
    const card = galleryState.themeGallery.cards.find(
      (entry) => entry.previewClass === `theme-choice-preview-${theme.id}`,
    );
    check(Boolean(card), `存在 ${theme.id} 主题卡`, {
      expected: "1 张",
      actual: card ? "" : "找不到",
      theme: theme.id,
    });
    if (!card) continue;
    check(card.label === theme.label, "卡片 label 与注册表一致", {
      expected: theme.label,
      actual: card.label,
      theme: theme.id,
    });
    check(card.hint === theme.hint, "卡片 hint 与注册表一致", {
      expected: theme.hint,
      actual: card.hint,
      theme: theme.id,
    });
    check(card.ariaLabel === theme.label, "卡片可访问名与 label 一致", {
      expected: theme.label,
      actual: card.ariaLabel,
      theme: theme.id,
    });
  }
  const uniquePreviewSignatures = new Set(
    galleryState.themeGallery.cards.map((card) => card.previewSignature),
  );
  check(uniquePreviewSignatures.size === 8, "8 张缩略图配色互不相同（能一眼区分）", {
    expected: "8 种不同配色",
    actual: `${uniquePreviewSignatures.size} 种`,
  });
  const activeCards = galleryState.themeGallery.cards.filter(
    (card) => card.active && card.ariaChecked === "true",
  );
  check(
    activeCards.length === 1 && activeCards[0]?.label === "默认",
    "初始只有「默认」卡片是选中态（active + aria-checked=true）",
    {
      expected: "1 张，label=默认",
      actual: `${activeCards.length} 张：${activeCards.map((card) => card.label).join(",")}`,
    },
  );
  check(
    galleryState.themeGallery.gridScrollWidth <= galleryState.themeGallery.gridClientWidth + 1,
    "桌面端主题栅格无横向滚动",
    {
      expected: "scrollWidth ≤ clientWidth",
      actual: `scrollWidth=${galleryState.themeGallery.gridScrollWidth}，clientWidth=${galleryState.themeGallery.gridClientWidth}`,
    },
  );
  check(galleryState.overflowX <= 1, "桌面端主题设置页无横向溢出", {
    expected: "≤ 1px",
    actual: `${galleryState.overflowX}px`,
  });

  // -------------------------------------------------------------------------
  // [6/12] 逐主题切换（浅色外观；极夜固定深色）
  // -------------------------------------------------------------------------
  console.log("\n[6/12] 逐主题切换 + 桌面截图");
  const lightStates = new Map();
  for (const theme of THEMES) {
    currentTheme = theme.id;
    const consoleMark = errorCount();
    if (!galleryState.themeGallery.groupExists) break;

    // 第一轮设置已经打开；后续每轮截图后重新打开设置。
    await selectTheme(page, theme.id);
    const state = await readPageState(page);
    lightStates.set(theme.id, state);

    // 选中态：当前卡片 active + aria-checked=true。
    const activeLabel = state.themeGallery.cards
      .filter((card) => card.active)
      .map((card) => card.label)
      .join(",");
    check(activeLabel === theme.label, "当前主题卡为选中态（active）", {
      expected: theme.label,
      actual: activeLabel || "（无选中卡）",
    });

    // 设置分组说明随当前主题变化：「当前：<label> · <hint>（固定深色/跟随深浅色）」。
    const description = state.themeGallery.settingsDescription;
    const descriptionOk =
      theme.id === "default"
        ? description.includes("默认") && description.includes("8 套")
        : description.includes(theme.label) &&
          description.includes(theme.hint) &&
          description.includes(theme.tone === "dark" ? "固定深色" : "跟随深浅色");
    check(descriptionOk, "设置分组说明随当前主题更新", {
      expected:
        theme.id === "default"
          ? "包含「默认」「8 套」"
          : `包含「${theme.label}」「${theme.hint}」和「${
              theme.tone === "dark" ? "固定深色" : "跟随深浅色"
            }」`,
      actual: description,
    });

    // mono 的小程序页：hero 背景与游戏封面收成灰阶（themes.css 第 12 节）。
    if (theme.id === "mono") {
      const mini = await page.evaluate(() => {
        const cover = document.createElement("div");
        cover.className = "mini-cover";
        const hero = document.createElement("div");
        hero.className = "mini-hero";
        document.body.append(cover, hero);
        const coverStyle = window.getComputedStyle(cover);
        const heroStyle = window.getComputedStyle(hero);
        const result = {
          coverFilter: coverStyle.filter,
          heroBackgroundImage: heroStyle.backgroundImage,
          heroBackgroundColor: heroStyle.backgroundColor,
        };
        cover.remove();
        hero.remove();
        return result;
      });
      check(/grayscale\(1\)/i.test(mini.coverFilter), "mono 主题小程序游戏封面灰度化（filter: grayscale(1)）", {
        expected: "filter 含 grayscale(1)",
        actual: mini.coverFilter,
      });
      const heroColors = colorsOfBackgroundImage(mini.heroBackgroundImage);
      const saturatedHeroColors = heroColors.filter((color) => {
        if (color.a < 0.2) return false;
        const spread = Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b);
        return spread > 6;
      });
      check(
        heroColors.length > 0 && saturatedHeroColors.length === 0,
        "mono 主题小程序 hero 背景为灰阶（不含彩色 RGB）",
        {
          expected: "所有渐变颜色 R=G=B",
          actual:
            heroColors.length > 0
              ? `采样 ${heroColors.length} 色，彩色 ${saturatedHeroColors.length} 个：${saturatedHeroColors
                  .slice(0, 3)
                  .map((color) => rgbToCss(color))
                  .join(",")}`
              : `没有渐变背景（${mini.heroBackgroundImage}）`,
        },
      );
    }

    assertThemeLight(state, baseline, theme, consoleMark);

    // 截图：默认主题的「切换中」截图沿用 themes-default-light.png，
    // midnight 固定深色出 -dark，其余出 -light。
    const shotPath =
      theme.id === "midnight"
        ? `${shotsDir}/themes-midnight-dark.png`
        : `${shotsDir}/themes-${theme.id}-light.png`;
    await closeSettings(page);
    await screenshot(page, shotPath);

    await openSettings(page);
    galleryState = await readPageState(page);
  }

  // -------------------------------------------------------------------------
  // [7/12] 深色外观：adaptive 主题逐套验证
  // -------------------------------------------------------------------------
  console.log("\n[7/12] 深色外观（adaptive 主题逐套验证）");
  currentTheme = null;
  await selectAppearance(page, "深色");
  const darkAppearance = await readPageState(page);
  check(darkAppearance.appearance === "dark", "切到深色后 html[data-appearance=dark]", {
    expected: "dark",
    actual: darkAppearance.appearance,
  });

  for (const id of ADAPTIVE_THEME_IDS) {
    currentTheme = id;
    const consoleMark = errorCount();
    await selectTheme(page, id);
    const state = await readPageState(page);
    assertThemeDark(state, { id, label: labelOf(id), tone: "adaptive" }, consoleMark);

    // 极夜切换后继续切其它主题，外观「深色」仍然生效（契约 §2）。
    if (id === "midnight") {
      const lightMidnight = lightStates.get("midnight");
      check(
        lightMidnight?.tokens.ink?.raw === state.tokens.ink?.raw,
        "极夜在浅色/深色外观下 token 一致（固定深色）",
        {
          expected: lightMidnight?.tokens.ink?.raw,
          actual: state.tokens.ink?.raw,
          theme: "midnight",
        },
      );
    }

    await closeSettings(page);
    await screenshot(page, `${shotsDir}/themes-${id}-dark.png`);
    await openSettings(page);
  }

  // -------------------------------------------------------------------------
  // [8/12] 深色情侣会话 own 气泡对比度（--couple-bubble）
  // -------------------------------------------------------------------------
  console.log("\n[8/12] 深色情侣会话气泡对比度（--couple-bubble）");
  currentTheme = null;
  await closeSettings(page);
  const coupleConversation = page.locator(".conversation", { hasText: "苏晚" }).first();
  check((await coupleConversation.count()) > 0, "会话列表里能找到情侣会话（苏晚）", {
    expected: "1 个会话",
    actual: `${await coupleConversation.count()} 个`,
  });
  if (await coupleConversation.count()) {
    await coupleConversation.click();
    await page.waitForTimeout(700);
  }
  check((await page.locator(".chat.is-couple").count()) > 0, "打开情侣会话后存在 .chat.is-couple");

  for (const id of COUPLE_BUBBLE_THEMES) {
    currentTheme = id;
    const consoleMark = errorCount();
    await openSettings(page);
    await selectTheme(page, id);
    await closeSettings(page);
    const bubble = await readCoupleBubble(page);
    check(bubble.chatExists, "当前仍是情侣会话（.chat.is-couple）", {
      expected: "存在 .chat.is-couple",
      actual: bubble.chatExists ? "" : "找不到 .chat.is-couple",
    });
    check(bubble.count > 0, "情侣会话里有「自己」发出的消息气泡", {
      expected: "≥ 1 个",
      actual: `${bubble.count} 个`,
    });
    if (bubble.count === 0) continue;

    // token：5 套深色主题显式定义 --couple-bubble；mono 深色用白底黑字反转，不定义。
    if (COUPLE_BUBBLE[id]) {
      check(
        bubble.coupleBubbleToken.toLowerCase() === COUPLE_BUBBLE[id],
        "--couple-bubble token 与期望一致",
        { expected: COUPLE_BUBBLE[id], actual: bubble.coupleBubbleToken },
      );
      const expectedBackground = parseColor(COUPLE_BUBBLE[id]);
      const actualBackground = parseColor(bubble.backgroundColor ?? "");
      check(
        expectedBackground !== null &&
          actualBackground !== null &&
          rgbToCss(actualBackground) === rgbToCss(expectedBackground),
        "own 气泡背景使用 --couple-bubble",
        {
          expected: rgbToCss(expectedBackground),
          actual: bubble.backgroundColor,
        },
      );
    } else {
      check(bubble.coupleBubbleToken === "", "mono 深色不定义 --couple-bubble（白底黑字反转）", {
        expected: "空（回落到 --couple）",
        actual: bubble.coupleBubbleToken || "（空）",
      });
    }

    // 白字压深色强调底：文字色 / 背景色都取页面计算样式，半透明按聊天底色合成。
    const text = parseColor(bubble.color ?? "");
    const background = parseColor(bubble.backgroundColor ?? "");
    const chatBackground =
      parseColor(bubble.chatBackgroundColor ?? "") ?? { r: 255, g: 255, b: 255, a: 1 };
    const compositedBackground =
      background && background.a < 1 ? compositeOver(background, chatBackground) : background;
    const compositedText =
      text && compositedBackground && text.a < 1 ? compositeOver(text, compositedBackground) : text;
    const ratio =
      compositedText && compositedBackground ? contrastRatio(compositedText, compositedBackground) : null;
    check(ratio !== null && ratio >= 4.5, "深色情侣会话 own 气泡白字对比度 ≥ 4.5", {
      expected: "≥ 4.5",
      actual:
        ratio !== null
          ? `${ratio.toFixed(2)}（文字 ${compositedText ? rgbToCss(compositedText) : bubble.color} / 背景 ${
              compositedBackground ? rgbToCss(compositedBackground) : bubble.backgroundColor
            }）`
          : "找不到气泡文字色 / 背景色",
    });
    measurements.push({
      theme: id,
      mode: "dark-couple-bubble",
      inkSurface: null,
      primaryButton: null,
      coupleBubble: ratio,
    });

    const newErrors = errorsSince(consoleMark);
    check(newErrors.length === 0, "深色情侣气泡验证过程无新增 console error", {
      expected: "0 条",
      actual: newErrors.length > 0 ? newErrors.join(" | ") : "0 条",
    });
  }
  currentTheme = null;
  // 后续「切回浅色」需要设置弹窗重新打开。
  await openSettings(page);

  // 深色下切回浅色，确认外观仍可独立切换（主题与外观正交）。
  currentTheme = null;
  await selectAppearance(page, "浅色");
  const lightAgain = await readPageState(page);
  check(lightAgain.appearance === "light", "深色验证后可以切回浅色外观", {
    expected: "light",
    actual: lightAgain.appearance,
  });

  // -------------------------------------------------------------------------
  // [9/12] 切回默认主题：回到 Apple 纯色
  // -------------------------------------------------------------------------
  console.log("\n[9/12] 切回默认主题");
  currentTheme = "default";
  await selectTheme(page, "default");
  const reset = await readPageState(page);
  check(reset.skin === null, "切回默认后 html 移除 data-skin", {
    expected: "无 data-skin",
    actual: `data-skin=${reset.skin}`,
  });
  check(reset.storedTheme === null, "切回默认后 localStorage.paopao-theme 已清空", {
    expected: "null",
    actual: reset.storedTheme ?? "null（已删除）",
  });
  check(reset.appearance === "light", "切回默认时外观仍是浅色", {
    expected: "light",
    actual: reset.appearance,
  });
  check(
    bodySignature(reset) === baseline.bodySignature,
    "默认主题 body 背景回到基线（纯色）",
    { expected: baseline.bodySignature, actual: bodySignature(reset) },
  );
  check(
    shellSignature(reset) === baseline.shellSignature,
    "默认主题 .app-shell 背景/描边回到基线",
    {
      expected: baseline.shellSignature.slice(0, 140),
      actual: shellSignature(reset).slice(0, 140),
    },
  );
  const resetActive = reset.themeGallery.cards
    .filter((card) => card.active && card.ariaChecked === "true")
    .map((card) => card.label)
    .join(",");
  check(resetActive === "默认", "切回默认后「默认」卡片为选中态", {
    expected: "默认",
    actual: resetActive || "（无选中卡）",
  });
  currentTheme = null;

  await closeSettings(page);
  await screenshot(page, `${shotsDir}/themes-default.png`);

  // -------------------------------------------------------------------------
  // [10/12] 主题图库截图
  // -------------------------------------------------------------------------
  console.log("\n[10/12] 主题图库截图");
  await openSettings(page);
  const galleryGroup = page.locator(".settings-group.theme-settings");
  await galleryGroup.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  let galleryShot = false;
  try {
    await galleryGroup.screenshot({ path: `${shotsDir}/themes-gallery.png` });
    screenshotPaths.push(`${shotsDir}/themes-gallery.png`);
    galleryShot = true;
  } catch (error) {
    console.warn(`  · 主题分组元素截图失败（${error.message}），退回整页截图`);
    await screenshot(page, `${shotsDir}/themes-gallery.png`);
    galleryShot = true;
  }
  check(galleryShot, "已生成主题图库截图 shots/themes-gallery.png");
  await closeSettings(page);
  await context.close();

  // -------------------------------------------------------------------------
  // [11/12] 手机 390 × 844：主题栅格 2 列 + 4 套主题截图
  // -------------------------------------------------------------------------
  console.log("\n[11/12] 手机 390 × 844");
  {
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      userAgent: IPHONE_UA,
      colorScheme: "light",
      locale: "zh-CN",
    });
    const mobile = await mobileContext.newPage();
    trackConsole(mobile, "手机");
    await mobile.goto(`${base}/`, { waitUntil: "networkidle" });
    await mobile.locator(".demo-account").first().click();
    await mobile.waitForSelector(".app-shell", { timeout: 20000 });
    await mobile.waitForTimeout(800);

    // 手机端设置入口：底部「我」标签 → 账号卡。
    await openMobileSettings(mobile);

    const state = await readPageState(mobile);
    const columns = state.themeGallery.gridTemplateColumns
      .split(/\s+/)
      .filter((value) => value.length > 0).length;
    check(state.themeGallery.cards.length === 8, "手机端主题分组仍有 8 张卡片", {
      expected: "8 张",
      actual: `${state.themeGallery.cards.length} 张`,
    });
    check(columns === 2, "手机端主题栅格为 2 列", {
      expected: "2 列",
      actual: `${columns} 列（grid-template-columns=${state.themeGallery.gridTemplateColumns}）`,
    });
    const rows = new Set(state.themeGallery.cards.map((card) => card.rect.y));
    check(rows.size === 4, "手机端 8 张卡片排成 4 行 × 2 列", {
      expected: "4 行",
      actual: `${rows.size} 行`,
    });
    check(
      state.themeGallery.gridScrollWidth <= state.themeGallery.gridClientWidth + 1,
      "手机端主题栅格无横向滚动",
      {
        expected: "scrollWidth ≤ clientWidth",
        actual: `scrollWidth=${state.themeGallery.gridScrollWidth}，clientWidth=${state.themeGallery.gridClientWidth}`,
      },
    );
    check(state.overflowX <= 1, "手机端主题设置页无横向滚动", {
      expected: "≤ 1px",
      actual: `${state.overflowX}px`,
    });
    check(state.modalOverflowX <= 1, "手机端设置弹窗内部无横向滚动", {
      expected: "≤ 1px",
      actual: `${state.modalOverflowX}px`,
    });

    await closeSettings(mobile);
    for (const id of MOBILE_SHOT_IDS) {
      currentTheme = id;
      const consoleMark = errorCount();
      await openMobileSettings(mobile);
      await selectTheme(mobile, id);
      const themeState = await readPageState(mobile);
      check(themeState.skin === id, "手机端 data-skin 切换生效", {
        expected: id,
        actual: themeState.skin,
      });
      check(themeState.overflowX <= 1, "手机端该主题下无横向滚动", {
        expected: "≤ 1px",
        actual: `${themeState.overflowX}px`,
      });
      const newErrors = errorsSince(consoleMark);
      check(newErrors.length === 0, "手机端切换主题无新增 console error", {
        expected: "0 条",
        actual: newErrors.length > 0 ? newErrors.join(" | ") : "0 条",
      });
      await closeSettings(mobile);
      // 回到「消息」列表再截图，避免只拍到设置面板。
      await mobile.locator('.sidebar-tab[data-tab="messages"]').click().catch(() => {});
      await mobile.waitForTimeout(500);
      await screenshot(mobile, `${shotsDir}/themes-mobile-${id}.png`);
    }
    currentTheme = null;
    await mobileContext.close();
  }

  // -------------------------------------------------------------------------
  // [12/12] 控制台 + 截图落盘汇总
  // -------------------------------------------------------------------------
  console.log("\n[12/12] 控制台错误与截图落盘");

  check(consoleErrors.length === 0, "全程控制台无 error / 未捕获异常", {
    expected: "0 条",
    actual: consoleErrors.length > 0 ? consoleErrors.join(" | ") : "0 条",
    theme: null,
  });

  const expectedScreenshots = [
    // 逐主题桌面截图（浅色外观；极夜固定深色）
    `${shotsDir}/themes-default-light.png`,
    `${shotsDir}/themes-glass-light.png`,
    `${shotsDir}/themes-paper-light.png`,
    `${shotsDir}/themes-midnight-dark.png`,
    `${shotsDir}/themes-sakura-light.png`,
    `${shotsDir}/themes-mint-light.png`,
    `${shotsDir}/themes-sunset-light.png`,
    `${shotsDir}/themes-mono-light.png`,
    // 深色外观截图（adaptive 7 套）
    `${shotsDir}/themes-default-dark.png`,
    `${shotsDir}/themes-glass-dark.png`,
    `${shotsDir}/themes-paper-dark.png`,
    `${shotsDir}/themes-sakura-dark.png`,
    `${shotsDir}/themes-mint-dark.png`,
    `${shotsDir}/themes-sunset-dark.png`,
    `${shotsDir}/themes-mono-dark.png`,
    // 切回默认 + 图库
    `${shotsDir}/themes-default.png`,
    `${shotsDir}/themes-gallery.png`,
    // 手机截图（至少 3 套）
    ...MOBILE_SHOT_IDS.map((id) => `${shotsDir}/themes-mobile-${id}.png`),
  ];
  const screenshotResults = [];
  for (const path of expectedScreenshots) {
    try {
      const info = await stat(path);
      screenshotResults.push({ path, bytes: info.size });
      check(info.size > 0, `截图已生成且非空：${path}`, {
        expected: "文件 > 0 字节",
        actual: info.size > 0 ? `${info.size} 字节` : "0 字节",
        theme: null,
      });
    } catch {
      screenshotResults.push({ path, bytes: 0 });
      check(false, `截图已生成且非空：${path}`, {
        expected: "文件存在",
        actual: "文件不存在",
        theme: null,
      });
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
        // 失败项带主题 id / 期望 / 实际，方便直接定位
        failures,
        consoleErrors,
        // 每套主题的实测对比度（WCAG 比值），文档引用这组数字
        measurements,
        screenshots: screenshotResults,
      },
      null,
      2,
    ),
  );
} catch (error) {
  failures.push({
    theme: currentTheme ?? "",
    name: "脚本执行异常",
    ok: false,
    expected: "流程完整执行",
    actual: error?.stack ?? String(error),
  });
  console.error("\n[themes] 脚本执行异常：", error);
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
  console.error(`\n[themes] 共 ${failures.length} 项断言失败：`);
  for (const failure of failures) {
    console.error(
      `  ✗ ${failure.theme ? `[${failure.theme}] ` : ""}${failure.name}` +
        `${failure.expected ? `\n      期望：${failure.expected}` : ""}` +
        `\n      实际：${failure.actual || "（空）"}`,
    );
  }
  process.exit(1);
}
console.log("\n[themes] 全部断言通过 ✅");
