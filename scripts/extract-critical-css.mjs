/**
 * 抽取「登录页真正用到的 CSS」→ app/src/critical-login.css
 *
 * 背景：app.css 是 723KB 的合并样式（聊天/朋友圈/小程序/主题全在里面），
 * 登录页实际只用到其中几个百分点。把这一小段规则内联进 index.html 后，
 * 首访不用等 88KB br 的样式表就能把登录页画对；完整 app.css 只作为
 * 低优先级后台加载，登录之后的聊天界面仍然由它接管。
 *
 * 用法（先 pnpm build，再起一个本机服务）：
 *   PORT=8902 STATIC_DIR=$PWD/dist node server/src/index.ts &
 *   node scripts/extract-critical-css.mjs            # 默认 BASE=http://127.0.0.1:8787
 *   BASE=http://127.0.0.1:8902 node scripts/extract-critical-css.mjs
 *
 * 原理：Playwright 打开登录页，遍历「手机/桌面 × 浅色/深色 × 登录/注册/忘记密码/验证码登录」
 * 全部界面状态，用 CDP 的 CSS rule usage 记录哪些规则被命中；再把命中的规则
 * （连同外层 @media）按原顺序抽出来。app.css 变了要重新跑一次。
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const CSS_FILE = path.resolve(process.env.CSS_FILE ?? "dist/assets/app.css");
const OUT_FILE = path.resolve(process.env.OUT ?? "app/src/critical-login.css");

const cssText = readFileSync(CSS_FILE, "utf8");

/** 简单的 CSS 结构解析：只切分顶层规则和 at-rule，offset 用原文位置。 */
function parseNodes(text, from = 0, to = text.length) {
  const nodes = [];
  let i = from;
  const skipTrivia = () => {
    while (i < to) {
      if (/\s/.test(text[i])) i++;
      else if (text.startsWith("/*", i)) {
        const close = text.indexOf("*/", i + 2);
        i = close < 0 ? to : close + 2;
      } else break;
    }
  };
  const scanToBlockOrSemicolon = (j) => {
    let quote = "";
    let parens = 0;
    while (j < to) {
      const c = text[j];
      if (quote) {
        if (c === "\\") j += 2;
        else if (c === quote) {
          quote = "";
          j++;
        } else j++;
        continue;
      }
      if (c === '"' || c === "'") {
        quote = c;
        j++;
        continue;
      }
      if (text.startsWith("/*", j)) {
        const close = text.indexOf("*/", j + 2);
        j = close < 0 ? to : close + 2;
        continue;
      }
      if (c === "(") parens++;
      else if (c === ")") parens = Math.max(0, parens - 1);
      else if (parens === 0 && (c === "{" || c === ";")) return j;
      j++;
    }
    return -1;
  };
  const matchingBrace = (open) => {
    let depth = 1;
    let quote = "";
    let j = open + 1;
    while (j < to) {
      const c = text[j];
      if (quote) {
        if (c === "\\") j += 2;
        else if (c === quote) {
          quote = "";
          j++;
        } else j++;
        continue;
      }
      if (c === '"' || c === "'") {
        quote = c;
        j++;
        continue;
      }
      if (text.startsWith("/*", j)) {
        const close = text.indexOf("*/", j + 2);
        j = close < 0 ? to : close + 2;
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) return j;
      }
      j++;
    }
    return to - 1;
  };

  while (true) {
    skipTrivia();
    if (i >= to) break;
    const start = i;
    const stop = scanToBlockOrSemicolon(i);
    if (stop < 0) break;
    if (text[stop] === ";") {
      nodes.push({
        kind: "statement",
        start,
        end: stop + 1,
        text: text.slice(start, stop + 1),
      });
      i = stop + 1;
      continue;
    }
    const close = matchingBrace(stop);
    const nodeText = text.slice(start, close + 1);
    const name = /^@([a-zA-Z-]+)/.exec(nodeText)?.[1]?.toLowerCase() ?? "";
    const node = {
      kind: name ? "atrule" : "rule",
      name,
      start,
      end: close + 1,
      blockStart: stop,
      blockEnd: close,
      text: nodeText,
    };
    if (name && text[stop] === "{") {
      node.children = parseNodes(text, stop + 1, close);
    }
    nodes.push(node);
    i = close + 1;
  }
  return nodes;
}

function intersects(used, start, end) {
  // used 已排序，二分找第一个 end > start 的区间
  let lo = 0;
  let hi = used.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (used[mid].end <= start) lo = mid + 1;
    else hi = mid - 1;
  }
  return lo < used.length && used[lo].start < end && used[lo].end > start;
}

const ANIMATION_PROPS = /(?:^|;|\})\s*(?:animation(?:-name)?|transition(?:-property)?)\s*:\s*([^;}]+)/g;

function animationsIn(text, names) {
  for (const match of text.matchAll(ANIMATION_PROPS)) {
    for (const token of match[1].split(",")) {
      const name = token.trim().split(/\s+/)[0];
      if (name && !/^[0-9.]+(?:s|ms)?$/.test(name)) names.add(name);
    }
  }
}

function extract(used) {
  const nodes = parseNodes(cssText);
  const included = [];
  const animationNames = new Set();
  let usedRules = 0;
  let totalRules = 0;
  let topAtRules = 0;
  let hitAtRules = 0;

  const includedRules = (node) => {
    if (node.kind === "rule") {
      totalRules++;
      if (intersects(used, node.start, node.end)) {
        usedRules++;
        animationsIn(node.text, animationNames);
        included.push(node);
      }
      return;
    }
    if (node.kind === "statement") return;
    const hasChildren = Array.isArray(node.children);
    if (!hasChildren) return;
    // 只在内部有命中规则时才保留整个 at-rule（@media/@supports/@layer）
    const childHit = node.children.some((child) => {
      if (child.kind === "rule") return intersects(used, child.start, child.end);
      return (
        child.children?.some((grand) =>
          grand.kind === "rule"
            ? intersects(used, grand.start, grand.end)
            : false,
        ) ?? false
      );
    });
    topAtRules++;
    if (childHit) {
      hitAtRules++;
      included.push(node);
      for (const child of node.children) {
        if (child.kind === "rule") {
          usedRules++;
          animationsIn(child.text, animationNames);
        }
      }
    }
  };

  for (const node of nodes) includedRules(node);

  // 动画 / 字体 / 自定义属性：被关键规则引用到的延后补齐
  const extras = [];
  for (const node of nodes) {
    if (node.kind !== "atrule") continue;
    if (/^@keyframes$/.test(node.name)) {
      const name = /^@keyframes\s+([^\s{]+)/.exec(node.text)?.[1];
      if (name && animationNames.has(name)) extras.push(node);
    } else if (
      /^@(font-face|property|counter-style|font-feature-values|page)$/
        .test(node.name)
    ) {
      extras.push(node);
    }
  }

  const pieces = [];
  const seen = new Set();
  for (const node of [...included, ...extras].sort((a, b) => a.start - b.start)) {
    if (seen.has(node.start)) continue;
    seen.add(node.start);
    pieces.push(node.text);
  }
  console.log(
    `[extract] 顶层 at-rule ${topAtRules} 个，命中 ${hitAtRules} 个`,
  );
  return { text: pieces.join("\n"), usedRules, totalRules, pieces: pieces.length };
}

// ---------- 1. 采集登录页各状态实际命中的规则 ----------
const usedRanges = [];
const sheets = new Map();
const browser = await chromium.launch({ headless: true });

const scenarios = [
  { name: "mobile-light", viewport: { width: 390, height: 844 }, dark: false },
  { name: "mobile-dark", viewport: { width: 390, height: 844 }, dark: true },
  { name: "desktop-light", viewport: { width: 1440, height: 900 }, dark: false },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, dark: true },
];

async function collectForScenario(scenario) {
  const context = await browser.newContext({
    viewport: scenario.viewport,
    deviceScaleFactor: scenario.name.startsWith("mobile") ? 3 : 1,
    isMobile: scenario.name.startsWith("mobile"),
    hasTouch: scenario.name.startsWith("mobile"),
    colorScheme: scenario.dark ? "dark" : "light",
  });
  // 登录页对普通访客不显示「演示账号 · 一键进入」卡片（只有 ?demo=1 或自动化
  // 浏览器才显示）。抽取首屏 CSS 时要按真实访客看到的界面取，别把内部演示区块的样式也内联进首屏。
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", {
      get: () => false,
      configurable: true,
    });
  });
  const page = await context.newPage();
  const client = await context.newCDPSession(page);
  client.on("CSS.styleSheetAdded", (event) => {
    sheets.set(event.header.styleSheetId, event.header.sourceURL ?? "");
  });
  await client.send("DOM.enable");
  await client.send("CSS.enable");
  await client.send("Network.enable");
  await client.send("Network.setCacheDisabled", { cacheDisabled: true });
  await client.send("CSS.startRuleUsageTracking");

  const settle = async () => {
    await page.waitForTimeout(250);
  };
  const clickText = async (text) => {
    const el = page.getByText(text, { exact: true }).first();
    if (await el.count()) {
      await el.click({ timeout: 5000 }).catch(() => {});
      await settle();
    }
  };

  await page.goto(BASE + "/", { waitUntil: "load", timeout: 60_000 });
  await page.waitForSelector(".auth-card", { state: "visible", timeout: 30_000 });
  // app.css 用 media="print" 加载、onload 切成 all；必须等切换完成，否则规则不会被记为命中
  await page
    .waitForFunction(
      () =>
        [...document.styleSheets].some(
          (sheet) =>
            sheet.href?.includes("/assets/app.css") &&
            sheet.media.mediaText === "all",
        ),
      null,
      { timeout: 10_000 },
    )
    .catch(() => console.warn("[collect] 警告：app.css 的 media 没切到 all"));
  await settle();
  // 覆盖：注册 / 忘记密码 / 验证码登录 三种表单形态 + 焦点态
  await page.locator("input").first().click().catch(() => {});
  await settle();
  await clickText("注册新账号");
  await clickText("登录");
  await clickText("忘记密码?");
  await page.goto(BASE + "/", { waitUntil: "load", timeout: 60_000 });
  await page.waitForSelector(".auth-card", { state: "visible", timeout: 30_000 });
  await clickText("用验证码登录");
  await settle();

  const { ruleUsage } = await client.send("CSS.stopRuleUsageTracking");
  const appSheetIds = new Set(
    [...sheets.entries()]
      .filter(([, url]) => url.includes("/assets/app.css"))
      .map(([id]) => id),
  );
  let count = 0;
  for (const rule of ruleUsage) {
    if (!rule.used || !appSheetIds.has(rule.styleSheetId)) continue;
    usedRanges.push({ start: rule.startOffset, end: rule.endOffset });
    count++;
  }
  await context.close();
  return count;
}

for (const scenario of scenarios) {
  const n = await collectForScenario(scenario);
  console.log(`[collect] ${scenario.name}: ${n} 条规则命中`);
}
await browser.close();

// 合并 + 排序（同一规则在多个场景重复出现时合并区间）
usedRanges.sort((a, b) => a.start - b.start || a.end - b.end);
const merged = [];
for (const range of usedRanges) {
  const last = merged[merged.length - 1];
  if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
  else merged.push({ ...range });
}
console.log(
  `[collect] 去重后 ${merged.length} 段命中区间；app.css ${cssText.length} 字符`,
);

// ---------- 2. 抽取并写文件 ----------
const result = extract(merged);
const header =
  "/* 自动生成：scripts/extract-critical-css.mjs —— 登录页首屏用到的 CSS 规则。\n" +
  " * 改完 app.css / 登录页样式后重新生成：pnpm build && node scripts/extract-critical-css.mjs\n" +
  " * 不要手改这个文件。 */\n";
writeFileSync(OUT_FILE, header + result.text + "\n");
const bytes = Buffer.byteLength(header + result.text + "\n");
console.log(
  `[write] ${path.relative(process.cwd(), OUT_FILE)}: ${(bytes / 1024).toFixed(1)}KB ` +
    `(app.css 的 ${((bytes / Buffer.byteLength(cssText)) * 100).toFixed(1)}%)，` +
    `命中 ${result.usedRules}/${result.totalRules} 条规则，${result.pieces} 个输出块`,
);
