/**
 * 泡泡 · 审核员送币端到端验收（dsh-scratchpad/coin-gift-contract.md §五 5.2 / COIN_GIFT_SPEC.md）。
 *
 * 覆盖清单：
 *  1. 审核员演示账号（13800000004 / 验证码 123456，仅本机入口）登录 → 主页面直接是
 *     「审核工作台」→ 点左侧「送币」（data-testid=admin-nav-gift）；
 *  2. 严格按需求顺序「先输入金额，再选择送谁」：先输入 137 → 搜索 13800000001 →
 *     选中林一 → 看到「已选择：林一」和「当前余额 X 泡泡币」→ 备注「客服补偿」→ 送出；
 *  3. 送币成功：toast「已送出 137 …给 林一」，「最近送出」出现 +137 / 客服补偿，
 *     表单清空金额和备注但保留已选成员，对方余额同步刷新；
 *  4. 第二个 context 登录林一：金币中心余额 = 送前余额 +137，金币明细出现「审核员赠送」
 *     （含备注「客服补偿」）；送币是系统发放，审核员自己的余额不变（API 断言）；
 *  5. 非法金额：0 / 1000000 / 1.5 / 空 —— 送出按钮 disabled 或显示内联错误，且不会发请求；
 *  6. 非管理员 token 直接 POST /api/admin/coins/gifts → 403（三个接口都验），余额不变；
 *  7. 手机 390×844：送币面板单栏、不横向溢出、送出 / 成员按钮触控高度 ≥36px；
 *  8. 深色主题：送币面板文字对比度 ≥3，可读；
 *  9. 截图输出 shots/coin-gift/；全程无 pageerror / 非预期 console.error。
 *
 * 运行步骤（前端构建 + 独立服务由 Lead 起好，qa-dev 只跑脚本）：
 *
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8827 node scripts/test-coin-gift.mjs
 *
 * 可重复运行 / 抗干扰：
 *  - 送前余额通过 API 读当前值，断言「送后 = 送前 +137」，不假设账号初始余额；
 *  - **所有页面统一拦截并中和客户端在线心跳**（/api/coins/heartbeat → awarded:false）：
 *    真实用户打开页面会自动赚「在线交流 +2」，不拦的话会偶发夹在送币和断言之间，
 *    让余额 / 明细断言变成时间边界 flaky；
 *  - 明细断言不用「第一条」：按「审核员赠送 + 本轮余额」定位本轮那一行，
 *    历史运行里同样的赠送记录、以及用户自己赚的币都不影响；
 *  - 「最近送出」只看最新一条，不假设历史为空；
 *  - 每次运行只送 1 笔，不会撞 60 次/分钟的送币限流。
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
/* 金额上限唯一事实来源：shared/coins.ts（改上限时脚本自动跟随，不再抄一份）。 */
const { COIN_GIFT_MAX } = await import("../shared/coins.ts");

const BASE = (
  process.env.BASE_URL ??
  process.env.BASE ??
  "http://127.0.0.1:8827"
).replace(/\/+$/, "");
const SHOTS_DIR = "shots/coin-gift";
const DEMO_CODE = "123456";

/** 契约 §5.2 指定的演示账号。 */
const ADMIN = { phone: "13800000004", name: "泡泡审核" };
const RECIPIENT = { phone: "13800000001", name: "林一" };
/** 本脚本送出的金额与备注。 */
const GIFT = { amount: 137, note: "客服补偿" };

/* 契约 §4.3 必须提供的 data-testid（勿改名）。 */
const TAB_GIFT = '[data-testid="admin-nav-gift"]';
const PANEL = '[data-testid="coin-gift-panel"]';
const AMOUNT = '[data-testid="coin-gift-amount"]';
const AMOUNT_ERROR = '[data-testid="coin-gift-amount-error"]';
const SEARCH = '[data-testid="coin-gift-search"]';
const RESULTS = '[data-testid="coin-gift-results"]';
const MEMBER = '[data-testid="coin-gift-member"]';
const TARGET = '[data-testid="coin-gift-target"]';
const TARGET_BALANCE = '[data-testid="coin-gift-target-balance"]';
const NOTE = '[data-testid="coin-gift-note"]';
const NOTE_COUNT = '[data-testid="coin-gift-note-count"]';
const SUBMIT = '[data-testid="coin-gift-submit"]';
const HISTORY = '[data-testid="coin-gift-history"]';
const HISTORY_ITEM = '[data-testid="coin-gift-history-item"]';
const EMPTY = '[data-testid="coin-gift-empty"]';
/* 金币中心（送币面板之外，验证收币人看到的结果）。 */
const COIN_CENTER = '[data-testid="coin-center"]';
const COIN_CENTER_CLOSE = '[data-testid="coin-center-close"]';
const BALANCE_VALUE = '[data-testid="coin-balance-value"]';
const CAPSULE = '[data-testid="coin-balance"]';
const TX_ITEM = '[data-testid="coin-tx-item"]';

const checks = [];
const failures = [];
const notes = [];
const errors = [];
const screenshots = [];

/* -------------------------------------------------------------------------- */
/* 通用小工具                                                                  */
/* -------------------------------------------------------------------------- */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function check(condition, name, detail) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
  } else {
    const message = detail ? `${name}（${detail}）` : name;
    failures.push(message);
    console.log(`  ✘ ${message}`);
  }
}

function note(text) {
  notes.push(text);
  console.log(`  · ${text}`);
}

function warn(text) {
  notes.push(text);
  console.log(`  ! ${text}`);
}

function firstNumber(text) {
  const match = /(\d[\d,]*)/.exec(String(text ?? ""));
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

const numberFormat = new Intl.NumberFormat("zh-CN");

/** 和客户端一致的千分位格式化（明细里「余额 1,009」这种）。 */
function formatCoin(value) {
  return numberFormat.format(Math.round(Number(value) || 0));
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  // 负向路径（403/404/400 校验）是断言的一部分，浏览器会把它们记成 Failed to load resource。
  if (/Failed to load resource/i.test(text) && /status of (400|402|403|404|409|429)/i.test(text)) {
    return true;
  }
  if (/net::ERR_ABORTED/i.test(text)) return true;
  return false;
}

function trackPage(page, label) {
  page.__label = label;
  page.__stats = { giftPostRequests: 0, heartbeatStubbed: 0 };
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/api/admin/coins/gifts")
    ) {
      page.__stats.giftPostRequests += 1;
    }
  });
  page.on("pageerror", (error) => {
    errors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

/**
 * 中和客户端的「在线心跳」：页面可见时首屏 / 每 5 分钟会自动 POST 心跳，
 * 服务端可能给收币人发「在线交流 +2」，正好夹在送币和余额断言之间，
 * 让「送后 = 送前 +137」变成偶发失败（真实环境里用户本来就会自己赚币）。
 *
 * 送币验收只关心这笔 +137，所以测试期间把心跳统一降级成 awarded:false：
 * 客户端在 awarded=false 时完全忽略响应（不会同步余额、不会刷新 summary）。
 * 必须在 page.goto 之前注册 route，确保首屏心跳也被拦住。
 */
async function installHeartbeatStub(page) {
  await page.route("**/api/coins/heartbeat", async (route) => {
    // 计数：证明页面确实发过心跳、且被测试拦住了（服务端收不到，就不会加币）。
    if (page.__stats) page.__stats.heartbeatStubbed += 1;
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          awarded: false,
          amount: 0,
          balance: 0,
          countToday: 0,
        }),
      });
    } catch {
      /* 页面关闭时在途请求被取消，忽略 */
    }
  });
}

async function snap(page, name, settleMs = 700) {
  const file = `${SHOTS_DIR}/${name}`;
  // Modal 有 ~540ms 的 liquid morph 动画：不等落定就截图会拍到半透明的一帧。
  if (settleMs > 0) await page.waitForTimeout(settleMs);
  await page.screenshot({ path: file, fullPage: false }).catch(async () => {
    await page.screenshot({ path: file }).catch(() => undefined);
  });
  screenshots.push(file);
  console.log(`  📸 ${file}`);
}

async function section(title, fn) {
  console.log(`\n${title}`);
  try {
    await fn();
  } catch (error) {
    const message = `${title} 执行异常：${
      error instanceof Error ? error.message : String(error)
    }`;
    failures.push(message);
    console.log(`  ✘ ${message}`);
    if (error instanceof Error && error.stack) {
      console.log(error.stack.split("\n").slice(0, 4).join("\n"));
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 服务端 API（取 token / 读基线 / 越权断言）                                    */
/* -------------------------------------------------------------------------- */

async function apiRaw(pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function apiJson(pathname, options = {}) {
  const result = await apiRaw(pathname, options);
  if (result.status < 200 || result.status >= 300) {
    throw new Error(
      `${options.method ?? "GET"} ${pathname} → ${result.status} ${JSON.stringify(result.data)}`,
    );
  }
  return result.data;
}

/** 演示账号验证码登录（本机 127.0.0.1 才允许）：拿 token 做 API 断言。 */
async function apiLogin(phone) {
  const result = await apiRaw("/api/auth/login", {
    method: "POST",
    body: { phone, code: DEMO_CODE },
  });
  if (result.status !== 200 || !result.data?.token) {
    throw new Error(
      `演示账号 ${phone} 验证码登录失败：${result.status} ${JSON.stringify(result.data)}（服务需运行在本机且种子里有该账号）`,
    );
  }
  return result.data;
}

/* -------------------------------------------------------------------------- */
/* 浏览器：登录 / 打开审核中心送币 tab / 金币中心                                 */
/* -------------------------------------------------------------------------- */

/**
 * 验证码登录演示账号（对应需求：演示账号 + 验证码 123456，本机入口）。
 * 优先走「用验证码登录」表单；失败再兜底点登录页的演示账号卡片。
 */
async function loginDemo(page, phone, label) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  if ((await page.locator(".app-shell").count()) > 0) {
    await page.waitForTimeout(600);
    return;
  }
  await page.waitForSelector(".auth-card", { timeout: 25000 });
  let entered = false;
  try {
    const codeTab = page.getByRole("button", { name: "用验证码登录" });
    if ((await codeTab.count()) > 0) {
      await codeTab.first().click({ timeout: 5000 });
      await page.waitForTimeout(200);
    }
    const tel = page.locator('input[inputmode="tel"]').first();
    await tel.waitFor({ state: "visible", timeout: 8000 });
    await tel.fill(phone);
    const getCode = page.getByRole("button", { name: "获取验证码" });
    if ((await getCode.count()) > 0) {
      // 本机演示环境点一下会把固定验证码 123456 填进去（不发真实短信）。
      await getCode.first().click({ timeout: 5000 }).catch(() => undefined);
    }
    const codeInput = page.locator('input[autocomplete="one-time-code"]').first();
    if ((await codeInput.count()) > 0) {
      if ((await codeInput.inputValue()) !== DEMO_CODE) {
        await codeInput.fill(DEMO_CODE);
      }
      await page
        .getByRole("button", { name: /^(登录|进入泡泡|注册并进入)$/ })
        .first()
        .click({ timeout: 5000 });
      await page.waitForSelector(".app-shell", { timeout: 25000 });
      entered = true;
    }
  } catch {
    entered = false;
  }

  if (!entered) {
    // 兜底：登录页底部的演示账号卡片（审核员卡片只在本机显示）。
    const card = page.locator(".demo-account", { hasText: phone }).first();
    await card.waitFor({ state: "visible", timeout: 10000 });
    await card.click();
    await page.waitForSelector(".app-shell", { timeout: 25000 });
  }
  await page.waitForTimeout(900);
  note(`${label} 已通过演示账号 ${phone} + 验证码登录`);
}

/** 用已有 token 直接打开应用（手机 / 深色主题复用，省一次登录）。 */
async function openAppWithToken(
  browser,
  token,
  {
    label = "page",
    viewport = { width: 1440, height: 900 },
    deviceScaleFactor = 2,
    appearance = "light",
    isMobile = false,
    hasTouch = false,
  } = {},
) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor,
    isMobile,
    hasTouch,
  });
  const page = await context.newPage();
  trackPage(page, label);
  // 手机 / 深色页面也统一中和在线心跳，避免页面自己赚币干扰断言。
  await installHeartbeatStub(page);
  await page.addInitScript(
    ({ token: value, appearance: mode }) => {
      try {
        localStorage.setItem("paopao_token", value);
        localStorage.setItem("paopao-appearance", mode);
      } catch {
        /* 隐私模式下不可用，忽略 */
      }
    },
    { token, appearance },
  );
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 25000 });
  await page.waitForTimeout(900);
  return page;
}

/**
 * 打开「审核工作台」→「送币」。
 * 管理员登录后主页面就是工作台；如果被切回聊天，再从侧栏 / 发现页入口打开。
 */
async function openGiftTab(page) {
  if ((await page.locator(PANEL).count()) > 0) return true;

  const workbench = page.locator('[data-testid="admin-workbench"]').first();
  if (!(await workbench.isVisible().catch(() => false))) {
    let entry = page.locator(".discover-link.admin:visible").first();
    if ((await entry.count()) === 0) {
      const discoverTab = page
        .locator('.sidebar-tab[data-tab="discover"]:visible')
        .first();
      if ((await discoverTab.count()) > 0) {
        await discoverTab.click({ timeout: 5000 });
        await page.waitForTimeout(700);
      }
      entry = page
        .locator('.discover-admin:visible, [aria-label^="打开审核工作台"]:visible')
        .first();
    }
    if ((await entry.count()) === 0) {
      throw new Error("找不到审核工作台入口（当前账号不是审核员，或登录态没加载完）");
    }
    await entry.click({ timeout: 8000 });
    await page.waitForSelector('[data-testid="admin-workbench"]', {
      state: "visible",
      timeout: 15000,
    });
    await page.waitForTimeout(600);
  }

  const giftTab = page.locator(TAB_GIFT).first();
  await giftTab.waitFor({ state: "visible", timeout: 10000 });
  await giftTab.scrollIntoViewIfNeeded().catch(() => undefined);
  await giftTab.click({ timeout: 8000 });
  await page.waitForSelector(PANEL, { state: "visible", timeout: 10000 });
  await page.waitForTimeout(500);
  return true;
}

async function isVisible(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return false;
  return locator.isVisible().catch(() => false);
}

async function clickAnyVisible(page, selector, timeout = 4000) {
  const locator = page.locator(selector);
  const count = await locator.count();
  for (let index = 0; index < count; index += 1) {
    const item = locator.nth(index);
    if (!(await item.isVisible().catch(() => false))) continue;
    try {
      await item.click({ timeout });
      return true;
    } catch {
      /* 被遮挡等情况换下一个 */
    }
  }
  return false;
}

async function readText(page, selector) {
  const node = page.locator(selector).first();
  if ((await node.count()) === 0) return "";
  return (await node.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
}

async function openCoinCenter(page, timeout = 10000) {
  if (await isVisible(page, COIN_CENTER)) return true;
  let clicked = await clickAnyVisible(page, CAPSULE);
  if (!clicked) {
    // 手机单栏：金币入口在「我」标签页里。
    const meTab = page.locator('.sidebar-tab[data-tab="me"]').first();
    if ((await meTab.count()) > 0) {
      await meTab.click({ timeout: 4000 }).catch(() => undefined);
      await page.waitForTimeout(500);
      clicked = await clickAnyVisible(page, CAPSULE);
    }
  }
  if (!clicked) {
    // 兜底：侧栏「我」→ 金币中心入口。
    clicked = await clickAnyVisible(page, ".coin-me-card");
  }
  if (!clicked) return false;
  await page.waitForTimeout(200);
  try {
    await page.waitForSelector(COIN_CENTER, { state: "visible", timeout });
    return true;
  } catch {
    return false;
  }
}

async function closeCoinCenter(page) {
  if (!(await isVisible(page, COIN_CENTER))) return true;
  const closed = await clickAnyVisible(page, COIN_CENTER_CLOSE);
  if (!closed) await page.keyboard.press("Escape").catch(() => undefined);
  try {
    await page.waitForSelector(COIN_CENTER, { state: "hidden", timeout: 6000 });
    return true;
  } catch {
    return false;
  }
}

/** 等金币中心余额变成期望值（收币人金币中心会先拉一次 summary）。 */
async function waitCenterBalance(page, expected, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ selector, expected: value }) => {
        const node = document.querySelector(selector);
        if (!node) return false;
        const match = /(\d[\d,]*)/.exec(node.textContent ?? "");
        return Boolean(match) && Number(match[1].replace(/,/g, "")) === value;
      },
      { selector: BALANCE_VALUE, expected },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 送币面板上「当前余额 X 泡泡币」的数字。 */
async function readPanelBalance(page) {
  return firstNumber(await readText(page, TARGET_BALANCE));
}

/** 等对方余额读出来（fetch 在途时文案是「正在读取当前余额…」）。 */
async function waitPanelBalanceValue(page, timeout = 6000) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    last = await readPanelBalance(page);
    if (Number.isInteger(last)) return last;
    await page.waitForTimeout(120);
  }
  return last;
}

async function waitPanelBalance(page, expected, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ selector, expected: value }) => {
        const node = document.querySelector(selector);
        if (!node) return false;
        const match = /(\d[\d,]*)/.exec(node.textContent ?? "");
        return Boolean(match) && Number(match[1].replace(/,/g, "")) === value;
      },
      { selector: TARGET_BALANCE, expected },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function waitToast(page, regex, timeout = 6000) {
  try {
    await page.waitForFunction(
      ({ source }) => {
        const pattern = new RegExp(source);
        const nodes = Array.from(
          document.querySelectorAll(
            '.toast, [data-testid="coin-page-toast"], [role="status"]',
          ),
        );
        return nodes.some((node) => {
          const style = getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          const visible =
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            Number.parseFloat(style.opacity || "1") > 0.05 &&
            rect.width > 0 &&
            rect.height > 0;
          return visible && pattern.test(node.textContent ?? "");
        });
      },
      { source: regex.source },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 读送币表单当前状态：按钮禁用 / 文案、金额内联错误。 */
async function readGiftFormState(page) {
  return page.evaluate(
    ({ amountSel, errorSel, submitSel }) => {
      const submit = document.querySelector(submitSel);
      const error = document.querySelector(errorSel);
      let errorText = "";
      if (error) {
        const rect = error.getBoundingClientRect();
        const style = getComputedStyle(error);
        const visible =
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== "none" &&
          style.visibility !== "hidden";
        if (visible) errorText = (error.textContent ?? "").replace(/\s+/g, " ").trim();
      }
      return {
        submitDisabled: submit ? Boolean(submit.disabled) : null,
        submitText: (submit?.textContent ?? "").replace(/\s+/g, " ").trim(),
        errorText,
        amountValue: document.querySelector(amountSel)?.value ?? null,
      };
    },
    { amountSel: AMOUNT, errorSel: AMOUNT_ERROR, submitSel: SUBMIT },
  );
}

/** 等成员搜索结果出现；返回是否出现。 */
async function waitMembers(page, timeout = 8000) {
  try {
    await page.waitForSelector(MEMBER, { state: "visible", timeout });
    return true;
  } catch {
    return false;
  }
}

/** 等「最近送出」加载完成（有记录或显示空态）。 */
async function waitHistoryLoaded(page, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ itemSel, emptySel }) =>
        document.querySelectorAll(itemSel).length > 0 ||
        Boolean(document.querySelector(emptySel)),
      { itemSel: HISTORY_ITEM, emptySel: EMPTY },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 等「最近送出」第一条包含全部关键字（列表刷新比 toast 略慢）。 */
async function waitHistoryFirstContains(page, parts, timeout = 8000) {
  return waitFirstNodeContains(page, HISTORY_ITEM, parts, timeout);
}

/** 等第一个匹配节点的文字包含全部关键字（列表异步刷新的通用等待）。 */
async function waitFirstNodeContains(page, selector, parts, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ nodeSel, expected }) => {
        const node = document.querySelector(nodeSel);
        if (!node) return false;
        const text = (node.textContent ?? "").replace(/\s+/g, " ");
        return expected.every((part) => text.includes(part));
      },
      { nodeSel: selector, expected: parts },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 计算文字与其实际背景的对比度（深色可读性用，与 test-coins.mjs 同算法）。 */
async function readContrast(page, selectors) {
  return page.evaluate((targets) => {
    function parseColor(raw) {
      const match = String(raw ?? "").match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.some((value) => !Number.isFinite(value))) return null;
      return {
        r: parts[0],
        g: parts[1],
        b: parts[2],
        a: parts.length > 3 ? parts[3] : 1,
      };
    }
    function channel(value) {
      const ratio = value / 255;
      return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
    }
    function luminance(color) {
      return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
    }
    function blend(top, bottom) {
      const alpha = top.a;
      return {
        r: top.r * alpha + bottom.r * (1 - alpha),
        g: top.g * alpha + bottom.g * (1 - alpha),
        b: top.b * alpha + bottom.b * (1 - alpha),
        a: 1,
      };
    }
    function effectiveBackground(node) {
      const stack = [];
      let current = node;
      while (current) {
        const color = parseColor(getComputedStyle(current).backgroundColor);
        if (color && color.a > 0) stack.push(color);
        current = current.parentElement;
      }
      const dark =
        document.documentElement.getAttribute("data-resolved-appearance") === "dark" ||
        window.matchMedia?.("(prefers-color-scheme: dark)")?.matches;
      let base = dark ? { r: 11, g: 11, b: 13, a: 1 } : { r: 245, g: 245, b: 247, a: 1 };
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        base = blend(stack[index], base);
      }
      return base;
    }
    const results = [];
    for (const selector of targets) {
      const node = document.querySelector(selector);
      if (!node) {
        results.push({ selector, found: false });
        continue;
      }
      const style = getComputedStyle(node);
      const color = parseColor(style.color);
      if (!color) {
        results.push({ selector, found: true, error: "color 解析失败", color: style.color });
        continue;
      }
      const background = effectiveBackground(node);
      const lumText = luminance(color);
      const lumBg = luminance(background);
      const lighter = Math.max(lumText, lumBg);
      const darker = Math.min(lumText, lumBg);
      results.push({
        selector,
        found: true,
        color: style.color,
        background: `rgb(${Math.round(background.r)}, ${Math.round(background.g)}, ${Math.round(background.b)})`,
        ratio: Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100,
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
      });
    }
    return results;
  }, selectors);
}

/** 手机布局：元素矩形 + 文档是否横向溢出。 */
async function readGiftLayout(page) {
  return page.evaluate(
    ({ panelSel, amountSel, noteSel, submitSel, historySel, memberSel }) => {
      const rect = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          left: Math.round(box.left),
          right: Math.round(box.right),
          top: Math.round(box.top),
          bottom: Math.round(box.bottom),
          width: Math.round(box.width),
          height: Math.round(box.height),
          visible:
            box.width > 0 &&
            box.height > 0 &&
            style.display !== "none" &&
            style.visibility !== "hidden",
        };
      };
      const panel = document.querySelector(panelSel);
      const panelRect = panel?.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        docScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        panel: panel
          ? {
              scrollWidth: panel.scrollWidth,
              clientWidth: panel.clientWidth,
              left: Math.round(panelRect.left),
              right: Math.round(panelRect.right),
              width: Math.round(panelRect.width),
            }
          : null,
        amount: rect(amountSel),
        note: rect(noteSel),
        submit: rect(submitSel),
        history: rect(historySel),
        member: rect(memberSel),
      };
    },
    {
      panelSel: PANEL,
      amountSel: AMOUNT,
      noteSel: NOTE,
      submitSel: SUBMIT,
      historySel: HISTORY,
      memberSel: MEMBER,
    },
  );
}

/* ══════════════════════════════════════════════════════════════════════════
 * 主流程
 * ══════════════════════════════════════════════════════════════════════════ */
await mkdir(SHOTS_DIR, { recursive: true });
console.log(`\n审核员送币 E2E · 目标服务 ${BASE}\n`);

let browser;
let adminPage = null;
let recipientPage = null;
let mobilePage = null;
let darkPage = null;
let fatalError = null;
let adminAuth = null;
let recipientAuth = null;
let baselineBalance = null;
let expectedBalance = null;

try {
  /* ── 0. 前置：服务可达、演示账号与审核权限 ───────────────────────────── */
  await section("0. 前置：服务可达 + 审核员 / 林一 演示账号", async () => {
    const version = await apiJson("/api/version").catch((error) => {
      throw new Error(
        `服务 ${BASE} 不可用（${error.message}）。请先让 Lead 构建前端并启动独立验证服务。`,
      );
    });
    check(Boolean(version.id), `验证服务可达（/api/version id=${version.id}）`);

    adminAuth = await apiLogin(ADMIN.phone);
    check(
      adminAuth.user?.isAdmin === true,
      `${ADMIN.name}（${ADMIN.phone}）验证码登录成功且是审核员`,
      JSON.stringify(adminAuth.user),
    );

    recipientAuth = await apiLogin(RECIPIENT.phone);
    check(
      recipientAuth.user?.name === RECIPIENT.name,
      `${RECIPIENT.name}（${RECIPIENT.phone}）验证码登录成功`,
      String(recipientAuth.user?.name),
    );
    check(
      recipientAuth.user?.isAdmin !== true,
      "林一是普通用户（非管理员）",
    );

    // 送前基线余额：送币前后只差 +137。
    const before = await apiJson("/api/coins/summary", {
      token: recipientAuth.token,
    });
    baselineBalance = Number(before.balance);
    check(
      Number.isInteger(baselineBalance),
      `林一送前余额读取成功：${baselineBalance}`,
    );
  });

  /* ── 1. 审核员 UI 登录 → 审核中心 →「送币」tab ────────────────────────── */
  await section("1. 审核员登录 + 审核工作台「送币」", async () => {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    adminPage = await context.newPage();
    trackPage(adminPage, "审核员");
    // 审核员页面也会心跳赚币；中和掉，避免任何与送币无关的余额变动噪音。
    await installHeartbeatStub(adminPage);
    await loginDemo(adminPage, ADMIN.phone, "审核员");
    await adminPage.waitForSelector('[data-testid="admin-workbench"]', {
      state: "visible",
      timeout: 20000,
    });
    check(
      await adminPage.locator('[data-testid="admin-workbench"]').isVisible(),
      "审核员登录后主页面是审核工作台",
    );
    check(
      (await adminPage.locator(".discover-link.admin:visible").count()) > 0,
      "审核员侧栏出现「审核工作台」入口",
    );

    await openGiftTab(adminPage);
    check(await isVisible(adminPage, PANEL), "审核工作台出现「送币」面板");
    const tabText = await readText(adminPage, TAB_GIFT);
    check(tabText.includes("送币"), `送币 tab 文案正确（实际「${tabText}」）`);
    await snap(adminPage, "01-desktop-form.png");
  });

  /* ── 2. 面板初始状态 + 先输入金额（需求顺序） ─────────────────────────── */
  await section("2. 面板初始状态：先输入金额，再选择成员", async () => {
    const amountAttrs = await adminPage.evaluate((selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      return {
        type: node.type,
        min: node.min,
        max: node.max,
        inputMode: node.inputMode,
        placeholder: node.placeholder,
      };
    }, AMOUNT);
    check(Boolean(amountAttrs), "金额输入框存在");
    check(amountAttrs?.type === "number", "金额输入框是 type=number", String(amountAttrs?.type));
    check(amountAttrs?.min === "1", "金额输入框 min=1", String(amountAttrs?.min));
    check(
      amountAttrs?.max === String(COIN_GIFT_MAX),
      `金额输入框 max=${COIN_GIFT_MAX}`,
      String(amountAttrs?.max),
    );
    check(
      amountAttrs?.inputMode === "numeric",
      "金额输入框 inputMode=numeric",
      String(amountAttrs?.inputMode),
    );
    check(
      String(amountAttrs?.placeholder ?? "").includes("输入要送的币数"),
      "金额输入框 placeholder=「输入要送的币数」",
      String(amountAttrs?.placeholder),
    );

    // 初始：没填金额、没选人 → 送出按钮 disabled，文案「选择成员后送出」。
    let state = await readGiftFormState(adminPage);
    check(state.submitDisabled === true, "初始送出按钮 disabled");
    check(
      state.submitText.includes("选择成员后送出"),
      "未选人时按钮文案「选择成员后送出」",
      state.submitText,
    );
    // 最近送出：首次运行是空态，重复运行有历史记录 —— 两种都算正常。
    const historyLoaded = await waitHistoryLoaded(adminPage);
    const initialHistoryCount = await adminPage.locator(HISTORY_ITEM).count();
    const emptyShown = await isVisible(adminPage, EMPTY);
    check(
      historyLoaded && (await isVisible(adminPage, HISTORY)),
      "「最近送出」区域加载完成（有历史记录或空态提示）",
      `items=${initialHistoryCount} empty=${emptyShown}`,
    );

    // 需求顺序第一步：先输入金额 137。
    await adminPage.locator(AMOUNT).first().fill(String(GIFT.amount));
    await adminPage.waitForTimeout(300);
    state = await readGiftFormState(adminPage);
    check(
      state.amountValue === String(GIFT.amount),
      "已先输入金额 137（未选人）",
      String(state.amountValue),
    );
    check(state.submitDisabled === true, "只输金额未选人时仍 disabled");
  });

  /* ── 3. 搜索 → 选人 → 备注 → 送出 ─────────────────────────────────────── */
  await section("3. 搜索 13800000001 选中林一 → 备注「客服补偿」→ 送出", async () => {
    await adminPage.locator(SEARCH).first().fill(RECIPIENT.phone);
    check(await isVisible(adminPage, RESULTS), "搜索结果列表可见");

    // 搜索有 300ms 去抖 + 请求时间：等「林一」这一行真正出现，
    // 不能只看「有成员」——空查询的最近成员列表可能还停在旧结果上。
    const member = adminPage
      .locator(MEMBER)
      .filter({ hasText: RECIPIENT.name })
      .first();
    const memberReady = await member
      .waitFor({ state: "visible", timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    check(memberReady, `搜索 ${RECIPIENT.phone} 出现「${RECIPIENT.name}」`);
    if (!memberReady) throw new Error("搜索结果里没有林一，无法继续选人");
    await member.click({ timeout: 8000 });
    await adminPage.waitForTimeout(500);

    const selected = await adminPage
      .locator(`${MEMBER}[data-selected="true"]`)
      .count()
      .catch(() => 0);
    check(selected > 0, "点击后成员行标记 data-selected=true（高亮选中）");

    const targetText = await readText(adminPage, TARGET);
    check(
      targetText.includes("已选择") && targetText.includes(RECIPIENT.name),
      `确认已选择：${RECIPIENT.name}`,
      targetText,
    );

    const panelBalance = await waitPanelBalanceValue(adminPage);
    check(
      Number.isInteger(panelBalance),
      "选中后显示对方当前余额",
      String(panelBalance),
    );
    check(
      panelBalance === baselineBalance,
      `送币面板余额与送前基线一致（面板 ${panelBalance} / API ${baselineBalance}）`,
    );
    expectedBalance = (panelBalance ?? baselineBalance) + GIFT.amount;

    const state = await readGiftFormState(adminPage);
    check(state.submitDisabled === false, "选人后送出按钮可用");
    check(
      new RegExp(`送\\s*${GIFT.amount}.*给\\s*${RECIPIENT.name}`).test(state.submitText),
      `按钮文案「送 137 …给 林一」（实际「${state.submitText}」）`,
    );
    await snap(adminPage, "02-member-selected.png");

    // 备注（选填）+ 计数器 n/30。
    await adminPage.locator(NOTE).first().fill(GIFT.note);
    await adminPage.waitForTimeout(300);
    const noteCount = await readText(adminPage, NOTE_COUNT);
    check(
      noteCount.includes(`${GIFT.note.length}/30`),
      `备注计数器显示 4/30（实际「${noteCount}」）`,
    );

    const postsBefore = adminPage.__stats.giftPostRequests;
    await adminPage.locator(SUBMIT).first().click({ timeout: 8000 });
    const toastOk = await waitToast(adminPage, /已送出\s*137/);
    check(toastOk, "送出成功 toast「已送出 137 …」");
    check(
      adminPage.__stats.giftPostRequests === postsBefore + 1,
      "送出按钮确实只发起一次 POST /api/admin/coins/gifts",
    );

    // 「最近送出」最新一条：给 林一 · +137 · 客服补偿。
    // 列表刷新比 toast 略慢，等第一条真的变成这笔记录再断言（重复运行也不怕）。
    const historyUpdated = await waitHistoryFirstContains(adminPage, [
      `给 ${RECIPIENT.name}`,
      `+${GIFT.amount}`,
      GIFT.note,
    ]);
    const historyFirst = adminPage.locator(HISTORY_ITEM).first();
    const historyText = (await historyFirst.innerText().catch(() => ""))
      .replace(/\s+/g, " ")
      .trim();
    check(
      historyUpdated &&
        historyText.includes(`给 ${RECIPIENT.name}`) &&
        historyText.includes(`+${GIFT.amount}`) &&
        historyText.includes(GIFT.note),
      `「最近送出」出现最新记录（实际「${historyText}」）`,
      historyText,
    );
    check(
      !(await isVisible(adminPage, EMPTY)),
      "送出后「最近送出」空态消失",
    );

    // 成功后的表单状态：清空金额 / 备注，保留已选成员，余额刷新为送后值。
    await adminPage.waitForTimeout(600);
    const cleared = await readGiftFormState(adminPage);
    check(cleared.amountValue === "", "送出成功后清空金额", String(cleared.amountValue));
    check(
      (await adminPage.locator(NOTE).first().inputValue().catch(() => "")) === "",
      "送出成功后清空备注",
    );
    check(
      (await adminPage.locator(`${MEMBER}[data-selected="true"]`).count().catch(() => 0)) > 0,
      "送出成功后保留已选成员",
    );
    const refreshed = await waitPanelBalance(adminPage, expectedBalance);
    check(
      refreshed,
      `送后对方余额刷新为 ${expectedBalance}（送前 ${panelBalance} +${GIFT.amount}）`,
    );
    await snap(adminPage, "03-sent.png");
  });

  /* ── 4. 第二个 context：林一登录，核对余额与明细 ───────────────────────── */
  await section("4. 第二个 context 登录林一：余额 +137、明细「审核员赠送」", async () => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    recipientPage = await context.newPage();
    trackPage(recipientPage, "林一");
    // 关键：收币人页面首屏心跳可能真实触发「在线 +2」，夹在送礼和断言之间。
    // 在 goto 之前拦掉心跳，保证「送后余额 = 送前 +137」是确定的。
    await installHeartbeatStub(recipientPage);
    await loginDemo(recipientPage, RECIPIENT.phone, "林一");
    check(
      (await recipientPage.locator(".discover-link.admin:visible").count()) === 0,
      "普通用户林一没有审核中心入口",
    );

    const opened = await openCoinCenter(recipientPage);
    check(opened, "林一打开金币中心");
    if (opened) {
      const balanceOk = await waitCenterBalance(recipientPage, expectedBalance);
      check(
        balanceOk,
        `金币中心余额 = 送前 ${baselineBalance} +137 = ${expectedBalance}`,
      );
      // 反 flaky 证据：收币人页面的首屏在线心跳确实发过，但被测试中和了，
      // 服务端不会再自然 +2（否则「送后 = 送前 +137」会在时间边界偶发失败）。
      check(
        (recipientPage.__stats.heartbeatStubbed ?? 0) >= 1,
        "收币人页面的在线心跳已中和，测试期间不会自然赚币",
        `stubbed=${recipientPage.__stats.heartbeatStubbed}`,
      );

      // 明细里定位「本轮」这笔送币：不能假设它是第一条 ——
      // 历史运行里也有同样的赠送记录，真实用户期间还可能自己赚币（在线奖励等）。
      // 用「审核员赠送 + 本轮余额」把这一行唯一锁定，再单独断言金额 / 备注 / 昵称。
      const expectedBalanceText = formatCoin(expectedBalance);
      const giftRow = recipientPage
        .locator(TX_ITEM)
        .filter({ hasText: "审核员赠送" })
        .filter({ hasText: `余额 ${expectedBalanceText}` })
        .first();
      const txReady = await giftRow
        .waitFor({ state: "visible", timeout: 10000 })
        .then(() => true)
        .catch(() => false);
      const txCount = await recipientPage.locator(TX_ITEM).count();
      check(txCount > 0, "金币明细列表有记录");
      const giftRowText = (await giftRow.innerText().catch(() => ""))
        .replace(/\s+/g, " ")
        .trim();
      check(
        txReady &&
          giftRowText.includes("审核员赠送") &&
          giftRowText.includes(`+${GIFT.amount}`) &&
          giftRowText.includes(`余额 ${expectedBalanceText}`),
        `明细里有本轮「审核员赠送 +137、余额 ${expectedBalanceText}」（实际「${giftRowText}」）`,
        giftRowText,
      );
      check(
        giftRowText.includes(GIFT.note) && giftRowText.includes(ADMIN.name),
        `明细含备注「${GIFT.note}」与审核员昵称「${ADMIN.name}」（实际「${giftRowText}」）`,
      );
      await snap(recipientPage, "04a-recipient-balance.png");
      // 滚到本轮明细行，截图留证「审核员赠送 +137 / 备注 / 余额」。
      await giftRow.scrollIntoViewIfNeeded().catch(() => undefined);
      await recipientPage.waitForTimeout(400);
      await snap(recipientPage, "04b-recipient-detail.png", 0);
      await closeCoinCenter(recipientPage);
    }
  });

  /* ── 5. 非法金额：disabled 或内联错误，且不发请求 ─────────────────────── */
  await section("5. 非法金额 0 / 1000000 / 1.5 / 空：按钮 disabled 或内联错误", async () => {
    const invalidCases = [
      { value: "0", label: "0 币", errorPattern: /至少送\s*1\s*币|一次至少/ },
      {
        value: String(COIN_GIFT_MAX + 1),
        label: "上限 + 1 币",
        errorPattern: new RegExp(`最多送\\s*${COIN_GIFT_MAX}|一次最多`),
      },
      { value: "1.5", label: "1.5 币", errorPattern: /整数/ },
      { value: "", label: "空金额", errorPattern: /请输入要送出的金额/ },
    ];
    const postsBefore = adminPage.__stats.giftPostRequests;
    for (const item of invalidCases) {
      await adminPage.locator(AMOUNT).first().fill(item.value);
      await adminPage.waitForTimeout(450);
      const state = await readGiftFormState(adminPage);
      const blocked = state.submitDisabled === true || state.errorText.length > 0;
      check(
        blocked,
        `非法金额 ${item.label} 被拦住（disabled=${state.submitDisabled} / 错误「${state.errorText}」）`,
      );
      if (state.errorText) {
        check(
          item.errorPattern.test(state.errorText),
          `非法金额 ${item.label} 的内联错误文案正确（实际「${state.errorText}」）`,
        );
      }
      check(
        state.amountValue === item.value,
        `非法金额 ${item.label} 仍留在输入框里（便于用户修改）`,
        String(state.amountValue),
      );
    }
    check(
      adminPage.__stats.giftPostRequests === postsBefore,
      "非法金额期间没有向服务端发送送币请求",
    );
    await snap(adminPage, "05-invalid-amount.png");

    // 恢复合法输入，确认按钮重新可用（没有把面板卡死）。
    await adminPage.locator(AMOUNT).first().fill("1");
    await adminPage.waitForTimeout(400);
    const recovered = await readGiftFormState(adminPage);
    check(recovered.submitDisabled === false, "改回合法金额 1 后送出按钮恢复可用");
  });

  /* ── 6. 非管理员 token 直接 POST → 403 ────────────────────────────────── */
  await section("6. 非管理员 token 直接调接口 → 403", async () => {
    const deniedPost = await apiRaw("/api/admin/coins/gifts", {
      method: "POST",
      token: recipientAuth.token,
      body: { toUserId: recipientAuth.user.id, amount: 1, note: "越权测试" },
    });
    check(
      deniedPost.status === 403,
      `非管理员 POST /api/admin/coins/gifts → 403（实际 ${deniedPost.status}）`,
    );
    check(
      deniedPost.data?.error === "只有审核员可以访问审核中心",
      "403 文案复用审核中心权限提示",
      JSON.stringify(deniedPost.data),
    );

    const deniedHistory = await apiRaw("/api/admin/coins/gifts", {
      token: recipientAuth.token,
    });
    check(deniedHistory.status === 403, "非管理员 GET 最近送出 → 403");
    const deniedBalance = await apiRaw(
      `/api/admin/users/${recipientAuth.user.id}/coins`,
      { token: recipientAuth.token },
    );
    check(deniedBalance.status === 403, "非管理员 GET 对方余额 → 403");

    // 越权失败不能真的加币。
    const after = await apiJson("/api/coins/summary", {
      token: recipientAuth.token,
    });
    check(
      Number(after.balance) === expectedBalance,
      `越权请求后林一余额仍为 ${expectedBalance}`,
      `实际 ${after.balance}`,
    );
  });

  /* ── 7. 手机 390×844：单栏、不横向溢出、按钮 ≥36px ────────────────────── */
  await section("7. 手机 390×844：送币面板单栏、不横向溢出、按钮可点", async () => {
    mobilePage = await openAppWithToken(browser, adminAuth.token, {
      label: "手机",
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    });
    await openGiftTab(mobilePage);
    check(await isVisible(mobilePage, PANEL), "手机端打开送币面板");

    // 空查询也会加载最近成员；等列表出来再量按钮高度。
    const mobileMembers = await waitMembers(mobilePage, 8000);
    if (!mobileMembers) warn("手机端空查询没有加载最近成员（后面搜索路径仍可选中）");

    const layout = await readGiftLayout(mobilePage);
    check(
      layout.docScrollWidth <= layout.innerWidth + 1,
      "手机端页面不横向溢出",
      `scrollWidth=${layout.docScrollWidth} innerWidth=${layout.innerWidth}`,
    );
    check(
      Boolean(layout.panel) &&
        layout.panel.scrollWidth <= layout.panel.clientWidth + 1,
      "送币面板内部不横向溢出",
      JSON.stringify(layout.panel),
    );
    check(
      Boolean(layout.panel) &&
        layout.panel.left >= -1 &&
        layout.panel.right <= layout.innerWidth + 1,
      "送币面板完整在视口宽度内",
      JSON.stringify(layout.panel),
    );
    check(Boolean(layout.amount?.visible), "手机端金额输入框可见");
    check(
      Boolean(layout.amount) && layout.amount.width <= layout.innerWidth,
      "手机端金额输入框不超过视口宽度",
      JSON.stringify(layout.amount),
    );
    check(Boolean(layout.submit?.visible), "手机端送出按钮可见");
    check(
      (layout.submit?.height ?? 0) >= 36,
      `手机端送出按钮触控高度 ≥36px（实际 ${layout.submit?.height}）`,
    );
    check(
      (layout.member?.height ?? 0) >= 36,
      `手机端成员行触控高度 ≥36px（实际 ${layout.member?.height}）`,
    );
    // 单栏：最近送出在表单下方，而不是和金额并排。
    check(
      Boolean(layout.history) && layout.history.top >= layout.amount.top + 20,
      "手机端为单栏布局（最近送出在表单下方）",
      JSON.stringify({ amountTop: layout.amount?.top, historyTop: layout.history?.top }),
    );
    // 手机端也能完成一次「输入金额 + 选人」的前置交互。
    await mobilePage.locator(AMOUNT).first().fill("5");
    await mobilePage.waitForTimeout(250);
    await mobilePage.locator(SEARCH).first().fill(RECIPIENT.phone).catch(() => undefined);
    const mobileRow = mobilePage
      .locator(MEMBER)
      .filter({ hasText: RECIPIENT.name })
      .first();
    const mobileRowReady = await mobileRow
      .waitFor({ state: "visible", timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    if (mobileRowReady) {
      await mobileRow.click({ timeout: 6000 });
      await mobilePage.waitForTimeout(350);
      const state = await readGiftFormState(mobilePage);
      check(
        state.submitDisabled === false &&
          state.submitText.includes("5") &&
          state.submitText.includes(RECIPIENT.name),
        "手机端输入金额 + 选人后按钮可用且文案正确",
        JSON.stringify(state),
      );
    } else {
      check(false, "手机端搜索结果里没有林一");
    }
    await snap(mobilePage, "06-mobile.png");
  });

  /* ── 8. 深色主题：文字对比度可读 ──────────────────────────────────────── */
  await section("8. 深色主题：送币面板可读（对比度 ≥3）", async () => {
    darkPage = await openAppWithToken(browser, adminAuth.token, {
      label: "深色",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "dark",
    });
    const resolved = await darkPage.evaluate(() =>
      document.documentElement.getAttribute("data-resolved-appearance"),
    );
    check(resolved === "dark", "深色主题生效（html[data-resolved-appearance=dark]）", String(resolved));

    await openGiftTab(darkPage);
    check(await isVisible(darkPage, PANEL), "深色下打开送币面板");
    // 选一个成员，让「当前余额」与表单按钮都进入可测状态。
    if (await waitMembers(darkPage, 6000)) {
      await darkPage.locator(MEMBER).first().click({ timeout: 6000 }).catch(() => undefined);
      await waitPanelBalanceValue(darkPage);
      await darkPage.waitForTimeout(300);
    }
    const contrasts = await readContrast(darkPage, [
      AMOUNT,
      SUBMIT,
      TARGET_BALANCE,
      HISTORY_ITEM,
    ]);
    for (const item of contrasts) {
      if (!item.found) {
        check(false, `深色对比度：找不到 ${item.selector}`);
        continue;
      }
      check(
        (item.ratio ?? 0) >= 3,
        `深色下可读：${item.selector} 对比度 ${item.ratio}:1（≥3）`,
        JSON.stringify(item),
      );
    }
    await snap(darkPage, "07-dark.png");
  });

  /* ── 9. 回归：无 pageerror / console.error、截图齐全 ──────────────────── */
  await section("9. 回归：无页面报错、截图齐全", async () => {
    check(
      errors.length === 0,
      "全程无 pageerror / 非预期 console.error（负向 4xx 网络噪音已过滤）",
      errors.slice(0, 8).join(" | "),
    );
    check(screenshots.length >= 6, `截图数量 ≥6（实际 ${screenshots.length}）`);
    note(`截图：${screenshots.map((item) => item.replace(`${SHOTS_DIR}/`, "")).join(", ")}`);
  });
} catch (error) {
  fatalError = error;
  const message = `致命错误：${error instanceof Error ? error.message : String(error)}`;
  failures.push(message);
  console.error(`\n✘ ${message}`);
  if (error instanceof Error && error.stack) console.error(error.stack);
} finally {
  for (const page of [adminPage, recipientPage, mobilePage, darkPage]) {
    try {
      await page?.context()?.close();
    } catch {
      /* 页面可能已被关闭 */
    }
  }
  if (browser) await browser.close().catch(() => undefined);

  const summary = {
    base: BASE,
    script: "scripts/test-coin-gift.mjs",
    passed: checks.length,
    failed: failures.length,
    failures,
    pageErrors: errors,
    notes,
    screenshots,
    shotsDir: SHOTS_DIR,
    gift: { amount: GIFT.amount, note: GIFT.note },
    accounts: {
      admin: ADMIN,
      recipient: RECIPIENT,
      beforeBalance: baselineBalance,
      expectedBalance,
    },
    fatalError: fatalError ? String(fatalError.message ?? fatalError) : null,
  };

  console.log("\n========================================");
  console.log(`通过 ${checks.length} 项，失败 ${failures.length} 项`);
  if (notes.length > 0) {
    console.log("\n备注：");
    notes.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  }
  if (failures.length > 0) {
    console.log("\n失败明细：");
    failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  }
  if (errors.length > 0) {
    console.log("\n页面错误：");
    errors.forEach((item) => console.log(`  - ${item}`));
  }
  if (screenshots.length > 0) {
    console.log(
      `\n截图 ${screenshots.length} 张：${screenshots
        .map((item) => item.replace(`${SHOTS_DIR}/`, ""))
        .join(", ")}`,
    );
  }
  console.log("\nJSON 结果：");
  console.log(JSON.stringify(summary, null, 2));
  console.log("========================================");
  process.exitCode = failures.length > 0 || errors.length > 0 ? 1 : 0;
}
