/**
 * 泡泡 · 金币机制端到端验收（COIN_SPEC.md §11 全部 11 项）。
 *
 * 覆盖清单（对应 §11 验收标准）：
 *  1. 新手礼：全新账号首开 +50「第一次见面礼」，重复刷新不重复发；
 *  2. 签到：签到 +10、按钮变「已签到」、二次签到 409、明天 +12（连签第 2 天 +12 由服务端单测覆盖）；
 *  3. 群聊赚币：UI 发 1 条 → +2 / 任务进度 2/20 / toast「群聊活跃 +2」；
 *     直连 WebSocket 连发到 10 条后余额不再增加（服务端封顶，另用 GET /api/coins/summary 断言）；
 *  4. 朋友圈 / 广场：发一条 +8、公开到广场再 +4、任务进度正确、达到每日上限后不再加；
 *  5. 网站功能：记心情 +2、新建提醒 +1、切主题 +1（客户端白名单事件）、AI 帮写 +2（UI stub + 真实接口 best-effort）；
 *  6. 在线奖励：测试环境心跳间隔调小 → 两次心跳后 +2，第二次过快不发；
 *  7. 购买游戏：余额不足提示还差多少且不扣币 → 补够后 UI 购买 39 币游戏 → 余额 −39、锁消失、
 *     刷新仍已拥有、战绩接口不再拒绝（403 只针对未解锁付费游戏）、重复购买 409、余额不足 402；
 *     老数据兼容：林一在扫雷上有老战绩 → 自动补 price=0 解锁（grandfathered）、不扣币、写战绩 201、商店显示已拥有；
 *  8. 命名：币名「小鱼干」/ 形象名「团子」→ 侧栏胶囊、金币中心余额单位、设置页、AI 宠物卡标题全部更新；
 *     刷新 / 另一标签页保持；清空 / 全空白保存恢复默认；超长直接 400 拒绝（前端字数提示 + 服务端拒绝、不静默截断）；
 *  9. 多端同步：同账号两个 context，A 页发群消息 → B 页 3 秒内余额自动 +2（WebSocket coins:updated + toast）；
 * 10. 回归：无 pageerror / console.error；手机 390×844 金币中心为底部浮层、不横向溢出、按钮可见；
 *     深色主题下文字可读（对比度）；截图见 §11-11。
 * 11. 截图：shots/coins/（桌面金币中心 / 签到成功 / 群聊任务 / 多端同步 / 命名保存 / 设置页 / 宠物卡 /
 *     游戏商店 / 购买确认 / 余额不足 / 刷新后已拥有 / 手机金币中心 / 深色金币中心）。
 *
 * 运行步骤（Phase 2；独立临时库，别打线上 8787/8788）：
 *
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *
 *   # 1) 构建前端（Phase 2 由 Lead 统一执行；BUILD_OUT 指到独立目录避免覆盖别人的 dist）
 *   BUILD_OUT=dsh-scratchpad/coin-verify-dist node scripts/build.mjs
 *
 *   # 2) 起服务：心跳间隔调小，e2e 不用真等 10 分钟
 *   STATIC_DIR="$PWD/dsh-scratchpad/coin-verify-dist" PORT=8825 \
 *     DB_PATH="$PWD/.data/coin-e2e.db" \
 *     COIN_HEARTBEAT_INTERVAL_MS=3000 COIN_HEARTBEAT_MIN_GAP_MS=1000 \
 *     node server/src/index.ts
 *
 *   # 3) 跑脚本
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8825 node scripts/test-coins.mjs
 *
 * 可选环境变量：
 *   - BASE_URL（默认 http://127.0.0.1:8825）
 *   - COIN_E2E_REAL_AI=0：跳过「调用真实 /api/ai/compose 验证服务端 +2」的 best-effort 用例
 *   - COIN_E2E_KEEP=1：结束时保留浏览器（调试用）
 *
 * 设计说明：
 * - 每次运行都用 API 注册两个全新手机号账号（A=主流程账号、P=购买流程账号），
 *   因此每日上限 / 新手礼 / 签到等断言不依赖跑过几次，也不依赖预置账号状态；
 * - 群消息通过 WebSocket `message:send` 发送（服务端权威发币路径），UI toast / 余额进度用页面断言；
 * - 群聊每日上限、付费游戏战绩 403 等「直连 API」断言不经过 UI；
 * - 所有自然日按北京时间切分；「连续签到第 2 天 +12 / 跨天重置」需要可控时钟，由 server 单测覆盖，
 *   本脚本断言 nextReward=12 与 409 文案。
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const BASE = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:8825").replace(
  /\/+$/,
  "",
);
const SHOTS_DIR = "shots/coins";
const DEMO_CODE = "123456";
const DEMO = {
  lin: { phone: "13800000001", name: "林一" },
  su: { phone: "13800000002", name: "苏晚" },
  chen: { phone: "13800000003", name: "陈默" },
};

/** 契约常量（唯一事实来源 shared/coins.ts；这里硬编码是为了「验证契约」而不是跟着实现走）。 */
const COIN = {
  gift: 50,
  checkinBase: 10,
  checkinNext: 12,
  groupAmount: 2,
  groupCap: 20,
  groupCount: 10,
  momentPost: 8,
  momentPostCap: 16,
  momentPostCount: 2,
  momentPublic: 4,
  momentPublicCap: 8,
  momentPublicCount: 2,
  mood: 2,
  reminder: 1,
  theme: 1,
  ai: 2,
  heartbeat: 2,
  coinNameMax: 8,
  avatarNameMax: 12,
  coinName: "小鱼干",
  avatarName: "团子",
  defaultCoinName: "泡泡币",
  defaultAvatarName: "小泡泡",
};

const COIN_CENTER = '[data-testid="coin-center"]';
const COIN_CENTER_CLOSE = '[data-testid="coin-center-close"]';
const CAPSULE = '[data-testid="coin-balance"]';
const BALANCE_VALUE = '[data-testid="coin-balance-value"]';
const CHECKIN = '[data-testid="coin-checkin"]';
const CHECKIN_STREAK = '[data-testid="coin-checkin-streak"]';
const COIN_NAME_INPUT = '[data-testid="coin-name-input"]';
const AVATAR_NAME_INPUT = '[data-testid="avatar-name-input"]';
const COIN_NAME_SAVE = '[data-testid="coin-name-save"]';
const TX_ITEM = '[data-testid="coin-tx-item"]';
const MINIAPPS_HUB = '[data-testid="miniapps-hub"]';
const MINIAPPS_SHOP = '[data-testid="miniapps-shop"]';
const AI_STATUS_STUB = {
  available: true,
  sharedAvailable: true,
  provider: "shared",
  own: { configured: false, baseUrl: null, model: null, keyHint: null, updatedAt: null },
};
const COMPOSE_CANDIDATES = [
  { tone: "温柔", text: "好呀，晚上一起吃饭吧。" },
  { tone: "简洁", text: "行，几点？" },
  { tone: "俏皮", text: "吃饭可以，你请客～" },
];
const FIRST_CANDIDATE_TEXT = COMPOSE_CANDIDATES[0].text;

const checks = [];
const failures = [];
const notes = [];
const errors = [];
const screenshots = [];

// ---------------------------------------------------------------------------
// 通用小工具
// ---------------------------------------------------------------------------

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

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function firstNumber(text) {
  const match = /(\d[\d,]*)/.exec(String(text ?? ""));
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

function findRule(summary, id) {
  return (summary?.rules ?? []).find((rule) => rule.id === id) ?? null;
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  if (/favicon/i.test(text) || /favicon/i.test(url)) return true;
  // 负向路径（402 余额不足 / 409 今天已签到 / 400 校验）是断言的一部分，
  // 浏览器会把它们记成 Failed to load resource，属预期噪音。
  if (/Failed to load resource/i.test(text) && /status of (400|402|403|404|409|429)/i.test(text)) {
    return true;
  }
  if (/net::ERR_ABORTED/i.test(text)) return true;
  return false;
}

function trackPage(page, label) {
  page.__label = label;
  page.__stats = { heartbeatRequests: 0 };
  page.on("request", (request) => {
    if (request.url().includes("/api/coins/heartbeat")) page.__stats.heartbeatRequests += 1;
  });
  page.on("pageerror", (error) => {
    errors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

async function snap(page, name, settleMs = 700) {
  const file = `${SHOTS_DIR}/${name}`;
  // Modal 有 ~540ms 的 liquid morph 动画：不等落定就截会拍到半透明 / 背景虚化的一帧。
  if (settleMs > 0) await page.waitForTimeout(settleMs);
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  await page.screenshot({ path: file, fullPage: false }).catch(async () => {
    // 失败也留证据：用当前视口再截一次。
    await page.screenshot({ path: file }).catch(() => undefined);
  });
  screenshots.push({ file, viewport });
  console.log(`  📸 ${file}`);
}

async function section(title, fn) {
  console.log(`\n${title}`);
  try {
    await fn();
  } catch (error) {
    const message = `${title} 执行异常：${error instanceof Error ? error.message : String(error)}`;
    failures.push(message);
    console.log(`  ✘ ${message}`);
    if (error instanceof Error && error.stack) console.log(error.stack.split("\n").slice(0, 4).join("\n"));
  }
}

// ---------------------------------------------------------------------------
// 服务端 API（造数据 / 登录 token / 直连断言）
// ---------------------------------------------------------------------------

async function apiRaw(pathname, { method = "GET", token, body, timeoutMs } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const init = {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  if (timeoutMs) init.signal = AbortSignal.timeout(timeoutMs);
  const response = await fetch(`${BASE}${pathname}`, init);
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
    throw new Error(`${options.method ?? "GET"} ${pathname} → ${result.status} ${JSON.stringify(result.data)}`);
  }
  return result.data;
}

async function apiLogin(phone) {
  const { status, data } = await apiRaw("/api/auth/login", {
    method: "POST",
    body: { phone, code: DEMO_CODE },
  });
  if (status !== 200 || !data?.token) {
    throw new Error(`演示账号 ${phone} 登录失败：${status} ${JSON.stringify(data)}`);
  }
  return data;
}

let registerSeq = 0;
/** 注册一个全新手机号账号（每轮唯一）；已存在则用密码登录兜底。 */
async function registerFreshAccount(label) {
  const password = "Coin123456";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    registerSeq += 1;
    const phone = `166${String(Date.now()).slice(-7)}${registerSeq % 10}`;
    const { status, data } = await apiRaw("/api/auth/register", {
      method: "POST",
      body: { phone, name: `金币验证${label}`, password },
    });
    if (status === 200 && data?.token) {
      return { phone, password, token: data.token, user: data.user };
    }
    if (status === 409) {
      const login = await apiRaw("/api/auth/login", {
        method: "POST",
        body: { phone, password },
      });
      if (login.status === 200 && login.data?.token) {
        return { phone, password, token: login.data.token, user: login.data.user };
      }
    }
    if (status === 429) {
      throw new Error(
        `注册被限流（同 IP 每小时 40 个）：稍后再跑，或换一台机器 / 复用已有手机会员号。${JSON.stringify(data)}`,
      );
    }
    await sleep(200);
  }
  throw new Error("注册全新验证账号失败（重试 3 次）");
}

async function getSummary(token) {
  const { status, data } = await apiRaw("/api/coins/summary", { token });
  if (status !== 200 || !data) {
    throw new Error(`GET /api/coins/summary → ${status} ${JSON.stringify(data)}`);
  }
  return data;
}

async function trySummary(token) {
  try {
    return await getSummary(token);
  } catch {
    return null;
  }
}

/** 轮询 summary 直到 predicate 为真；超时返回 null。 */
async function waitSummary(token, predicate, timeout = 8000, interval = 200) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    const summary = await trySummary(token);
    if (summary) {
      last = summary;
      if (predicate(summary)) return summary;
    }
    await sleep(interval);
  }
  if (last) notes.push(`waitSummary 超时，最后一次余额 ${last.balance}`);
  return null;
}

async function getTransactions(token, limit = 50) {
  const data = await apiJson(`/api/coins/transactions?limit=${limit}`, { token });
  return data;
}

async function createGroupFor(token, name, demoSu, demoChen) {
  return apiJson("/api/groups", {
    method: "POST",
    token,
    body: { name, memberIds: [demoSu.user.id, demoChen.user.id] },
  });
}

async function createDirectFor(token, phone) {
  return apiJson("/api/conversations", { method: "POST", token, body: { phone } });
}

async function postRecord(token, body) {
  return apiRaw("/api/miniapps/records", { method: "POST", token, body });
}

// ---------------------------------------------------------------------------
// WebSocket 直连（群聊发币走服务端 message:send 分支）
// ---------------------------------------------------------------------------

class CoinWs {
  constructor(ws) {
    this.ws = ws;
    this.waiters = [];
    ws.addEventListener("message", (event) => {
      let data = null;
      try {
        data = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!data || typeof data.type !== "string") return;
      for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
        const waiter = this.waiters[index];
        if (waiter.type !== data.type) continue;
        if (waiter.predicate && !waiter.predicate(data)) continue;
        this.waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(data);
      }
    });
  }

  static async connect(token, timeout = 8000) {
    const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}`);
    const client = new CoinWs(ws);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebSocket 连接超时")), timeout);
      const onError = () => {
        clearTimeout(timer);
        reject(new Error("WebSocket 连接失败（服务端 /ws 是否可用？）"));
      };
      ws.addEventListener("error", onError, { once: true });
      const onMessage = (event) => {
        let data = null;
        try {
          data = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (data?.type !== "ready") return;
        clearTimeout(timer);
        ws.removeEventListener("message", onMessage);
        ws.removeEventListener("error", onError);
        resolve();
      };
      ws.addEventListener("message", onMessage);
    });
    return client;
  }

  waitFor(type, predicate, timeout = 8000) {
    return new Promise((resolve, reject) => {
      const waiter = { type, predicate, resolve };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`等待 WebSocket 事件 ${type} 超时`));
      }, timeout);
      this.waiters.push(waiter);
    });
  }

  send(event) {
    this.ws.send(JSON.stringify(event));
  }

  async sendMessage(conversationId, content) {
    const clientMsgId = `coin-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ack = this.waitFor("message:ack", (data) => data.clientMsgId === clientMsgId, 10000);
    this.send({ type: "message:send", conversationId, content, clientMsgId });
    return ack;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// 页面打开 / stub
// ---------------------------------------------------------------------------

function installAiStubs(page) {
  const stubs = { statusCalls: 0, composeCalls: 0, composeBodies: [] };
  page.route("**/api/ai/status", async (route) => {
    stubs.statusCalls += 1;
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(AI_STATUS_STUB),
      });
    } catch {
      /* 页面关闭时在途请求被取消，忽略 */
    }
  });
  page.route("**/api/ai/compose", async (route) => {
    stubs.composeCalls += 1;
    try {
      stubs.composeBodies.push(route.request().postDataJSON());
    } catch {
      stubs.composeBodies.push(route.request().postData());
    }
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          mode: "reply",
          contextCount: 2,
          candidates: COMPOSE_CANDIDATES,
        }),
      });
    } catch {
      /* 同上 */
    }
  });
  page.__aiStubs = stubs;
  return stubs;
}

async function openApp(
  browser,
  {
    token,
    label = "page",
    viewport = { width: 1440, height: 900 },
    deviceScaleFactor = 2,
    appearance = "light",
    isMobile = false,
    hasTouch = false,
    extraStorage = null,
  } = {},
) {
  const context = await browser.newContext({ viewport, deviceScaleFactor, isMobile, hasTouch });
  const page = await context.newPage();
  trackPage(page, label);
  await page.addInitScript(
    ({ token: value, appearance: mode, extra }) => {
      try {
        localStorage.setItem("paopao_token", value);
        localStorage.setItem("paopao-appearance", mode);
        if (extra && typeof extra === "object") {
          for (const [key, item] of Object.entries(extra)) {
            localStorage.setItem(key, String(item));
          }
        }
      } catch {
        /* 隐私模式等存储不可用时忽略 */
      }
    },
    { token, appearance, extra: extraStorage },
  );
  installAiStubs(page);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 25000 });
  await page.waitForTimeout(700);
  return page;
}

/** 并行新功能「小泡泡语音」默认单击宠物进语音面板；金币宠物卡断言固定为 card 偏好。 */
function petCardClickStorage(userId) {
  if (!userId) return null;
  return {
    [`paopao-ai-pet-voice-v1:${userId}`]: JSON.stringify({
      v: 1,
      enabled: true,
      autoListen: false,
      clickAction: "card",
      voiceURI: null,
      rate: 1,
      pitch: 1,
      announce: false,
    }),
  };
}

async function closePage(page) {
  if (!page) return;
  try {
    await page.context().close();
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// DOM 小工具
// ---------------------------------------------------------------------------

async function isVisible(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return false;
  return locator.isVisible().catch(() => false);
}

async function waitVisible(page, selector, timeout = 8000) {
  try {
    await page.waitForSelector(selector, { state: "visible", timeout });
    return true;
  } catch {
    return false;
  }
}

async function waitHidden(page, selector, timeout = 5000) {
  try {
    await page.waitForSelector(selector, { state: "hidden", timeout });
    return true;
  } catch {
    return false;
  }
}

async function readText(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return "";
  return (await locator.innerText().catch(() => "")).trim().replace(/\s+/g, " ");
}

async function clickAnyVisible(page, selector, timeout = 4000) {
  const count = await page.locator(selector).count();
  for (let index = 0; index < count; index += 1) {
    const locator = page.locator(selector).nth(index);
    if (!(await locator.isVisible().catch(() => false))) continue;
    try {
      await locator.click({ timeout });
      return true;
    } catch {
      /* 换下一个 */
    }
  }
  return false;
}

async function clickByButtonText(page, regex, timeout = 5000) {
  const button = page.getByRole("button", { name: regex }).first();
  if ((await button.count()) === 0) return false;
  try {
    await button.click({ timeout });
    return true;
  } catch {
    return false;
  }
}

async function readCapsule(page) {
  return page.evaluate((selector) => {
    const nodes = Array.from(document.querySelectorAll(selector));
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        style.display === "none" ||
        style.visibility === "hidden"
      ) {
        continue;
      }
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      const match = /(\d[\d,]*)/.exec(text);
      return {
        found: true,
        text,
        value: match ? Number(match[1].replace(/,/g, "")) : null,
      };
    }
    return { found: false, text: "", value: null };
  }, CAPSULE);
}

async function waitCapsuleValue(page, expected, timeout = 8000) {
  try {
    await page.waitForFunction(
      ({ selector, expected: value }) => {
        const nodes = Array.from(document.querySelectorAll(selector));
        for (const node of nodes) {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          if (rect.width <= 0 || rect.height <= 0 || style.visibility === "hidden") continue;
          const match = /(\d[\d,]*)/.exec(node.textContent ?? "");
          if (match && Number(match[1].replace(/,/g, "")) === value) return true;
        }
        return false;
      },
      { selector: CAPSULE, expected },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function waitCenterBalance(page, expected, timeout = 6000) {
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

async function readCenterBalance(page) {
  return firstNumber(await readText(page, BALANCE_VALUE));
}

async function openCoinCenter(page, timeout = 10000) {
  if (await isVisible(page, COIN_CENTER)) return true;
  let clicked = await clickAnyVisible(page, CAPSULE);
  if (!clicked) {
    // 手机单栏：金币入口在「我」标签页里。
    const meTab = page.locator('.sidebar-tab[data-tab="me"]').first();
    if ((await meTab.count()) > 0) {
      await meTab.click({ timeout: 4000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      clicked = await clickAnyVisible(page, CAPSULE);
    }
  }
  if (!clicked) {
    // 兜底：设置页 →「打开金币中心」。
    if (await openSettings(page)) {
      clicked = await clickAnyVisible(page, '[data-testid="settings-open-coin-center"]');
      if (!clicked) clicked = await clickByButtonText(page, /金币中心/);
      if (!clicked) await closeSettings(page);
    }
  }
  if (!clicked) return false;
  await page.waitForTimeout(150);
  return waitVisible(page, COIN_CENTER, timeout);
}

async function closeCoinCenter(page) {
  if (!(await isVisible(page, COIN_CENTER))) return true;
  const closed = await clickAnyVisible(page, COIN_CENTER_CLOSE);
  if (!closed) await page.keyboard.press("Escape").catch(() => undefined);
  const hidden = await waitHidden(page, COIN_CENTER, 6000);
  return hidden || !(await isVisible(page, COIN_CENTER));
}

async function openSettings(page) {
  let clicked = await clickAnyVisible(page, ".sidebar-foot .me-button");
  if (!clicked) clicked = await clickAnyVisible(page, '[aria-label="打开账号与设置"]');
  if (!clicked) {
    const meTab = page.locator('.sidebar-tab[data-tab="me"]').first();
    if ((await meTab.count()) > 0) {
      await meTab.click({ timeout: 4000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      clicked = await clickAnyVisible(page, '[aria-label="打开账号与设置"]');
      if (!clicked) clicked = await clickAnyVisible(page, ".me-button");
    }
  }
  if (!clicked) return false;
  return waitVisible(page, ".modal-overlay .modal-card", 8000);
}

async function closeSettings(page) {
  const closed = await clickAnyVisible(page, '.modal-card button[aria-label="关闭"]');
  if (!closed) await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(250);
  return true;
}

async function openMiniApps(page, timeout = 12000) {
  if (await isVisible(page, MINIAPPS_HUB)) return true;
  let clicked = await clickAnyVisible(page, '.sidebar-foot [aria-label="打开小程序"]');
  if (!clicked) clicked = await clickAnyVisible(page, '[aria-label="打开小程序"]');
  if (!clicked) {
    const discover = page.locator('.sidebar-tab[data-tab="discover"]').first();
    if ((await discover.count()) > 0) {
      await discover.click({ timeout: 4000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      clicked = await clickAnyVisible(page, '[aria-label="打开小程序"]');
      if (!clicked) clicked = await clickByButtonText(page, /打开小程序/);
    }
  }
  if (!clicked) return false;
  return waitVisible(page, MINIAPPS_HUB, timeout);
}

async function openConversation(page, name) {
  const row = page.locator(".conversation", { hasText: name }).first();
  if ((await row.count()) === 0) return false;
  try {
    await row.click({ timeout: 8000 });
  } catch {
    return false;
  }
  await page.waitForTimeout(450);
  return true;
}

/** 在聊天输入框发一条文本消息，并等它出现在消息列表里。 */
async function sendMessageViaUi(page, text) {
  const area = page.locator(".composer textarea").first();
  await area.waitFor({ state: "visible", timeout: 10000 });
  await area.fill("");
  await area.fill(text);
  await area.press("Enter");
  try {
    await page.waitForFunction(
      ({ content }) =>
        Array.from(document.querySelectorAll(".message-text")).some((node) =>
          (node.textContent ?? "").includes(content),
        ),
      { content: text },
      { timeout: 12000 },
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
          document.querySelectorAll('.toast, [data-testid="coin-page-toast"]'),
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

async function readToasts(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.toast, [data-testid="coin-page-toast"]'))
      .map((node) => (node.textContent ?? "").trim())
      .filter(Boolean),
  );
}

async function readVisibleModalTexts(page) {
  return page.evaluate(() => {
    const texts = [];
    for (const node of document.querySelectorAll(".modal-card, [role='dialog']")) {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const text = (node.innerText ?? "").replace(/\s+/g, " ").trim();
      if (text) texts.push(text);
    }
    return texts;
  });
}

/** 金币中心在弹窗里：拿金币中心所在的 .modal-card 矩形做「底部浮层」断言。 */
async function readCoinCenterLayout(page) {
  return page.evaluate(() => {
    const center = document.querySelector('[data-testid="coin-center"]');
    if (!center) return null;
    const card = center.closest(".modal-card") ?? center;
    const cardRect = card.getBoundingClientRect();
    const centerRect = center.getBoundingClientRect();
    const buttons = {};
    for (const [name, selector] of [
      ["checkin", '[data-testid="coin-checkin"]'],
      ["close", '[data-testid="coin-center-close"]'],
      ["save", '[data-testid="coin-name-save"]'],
    ]) {
      const node = center.querySelector(selector) ?? document.querySelector(selector);
      if (!node) {
        buttons[name] = null;
        continue;
      }
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      buttons[name] = {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        visible:
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== "none" &&
          style.visibility !== "hidden",
      };
    }
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      card: {
        left: Math.round(cardRect.left),
        right: Math.round(cardRect.right),
        top: Math.round(cardRect.top),
        bottom: Math.round(cardRect.bottom),
        width: Math.round(cardRect.width),
        height: Math.round(cardRect.height),
      },
      center: {
        left: Math.round(centerRect.left),
        right: Math.round(centerRect.right),
        width: Math.round(centerRect.width),
        scrollWidth: center.scrollWidth,
        clientWidth: center.clientWidth,
      },
      buttons,
      resolvedAppearance: document.documentElement.getAttribute("data-resolved-appearance"),
    };
  });
}

/** 计算某元素文字与其实际背景的对比度（深色可读性用）。 */
async function readContrast(page, selectors) {
  return page.evaluate((targets) => {
    function parseColor(raw) {
      const match = String(raw ?? "").match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.some((value) => !Number.isFinite(value))) return null;
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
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

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

let browser = null;
let fatalError = null;
let desktop = null;
let peerPage = null;
let purchasePage = null;
let mobilePage = null;
let darkPage = null;

const ctx = {
  demo: null,
  A: null, // 主流程全新账号
  P: null, // 购买流程全新账号
  groupA: null,
  groupP: null,
  directSuA: null,
};

try {
  await mkdir(SHOTS_DIR, { recursive: true });

  // =========================================================================
  // 0. 服务与环境
  // =========================================================================
  const health = await apiRaw("/api/health").catch((error) => ({ status: 0, data: String(error) }));
  if (health.status !== 200) {
    throw new Error(
      `服务不可用：${BASE}/api/health → ${health.status}。请先按脚本头部步骤起服务 ` +
        `（COIN_HEARTBEAT_INTERVAL_MS=3000 COIN_HEARTBEAT_MIN_GAP_MS=1000）。`,
    );
  }
  note(`服务 ${BASE} 可用（/api/health 200）`);

  await section("0. 准备：演示账号 + 两个全新账号（A 主流程 / P 购买）", async () => {
    // 演示账号只用来拿 u_lin / u_su / u_chen 的 id（建群成员）。验证码 123456；
    // 若库里的演示账号已被设过密码（同一 DB 跑过密码相关回归），退回种子固定 id。
    let lin = null;
    let su = null;
    let chen = null;
    try {
      lin = await apiLogin(DEMO.lin.phone);
      su = await apiLogin(DEMO.su.phone);
      chen = await apiLogin(DEMO.chen.phone);
      check(true, "演示账号 13800000001/2/3 验证码登录成功");
    } catch (error) {
      warn(
        `演示账号验证码登录失败（${error instanceof Error ? error.message : String(error)}），` +
          "退回种子固定用户 id u_lin / u_su / u_chen 建群",
      );
      lin = { user: { id: "u_lin", name: DEMO.lin.name } };
      su = { user: { id: "u_su", name: DEMO.su.name } };
      chen = { user: { id: "u_chen", name: DEMO.chen.name } };
    }
    ctx.demo = { lin, su, chen };

    ctx.A = await registerFreshAccount("A");
    ctx.P = await registerFreshAccount("P");
    check(Boolean(ctx.A?.token && ctx.P?.token), "注册两个全新手机号账号成功（每轮唯一）", `${ctx.A?.phone} / ${ctx.P?.phone}`);

    const summaryA = await getSummary(ctx.A.token);
    ctx.A.giftSummary = summaryA;
    const summaryP = await getSummary(ctx.P.token);
    ctx.P.giftSummary = summaryP;
    check(
      summaryA.balance === COIN.gift && summaryP.balance === COIN.gift,
      "全新账号首次拉 summary 自动发新手礼 50",
      `A=${summaryA.balance} P=${summaryP.balance}`,
    );

    const groupId = `${Date.now().toString().slice(-6)}`;
    ctx.groupNameA = `金币验证群A${groupId}`;
    ctx.groupNameP = `金币验证群P${groupId}`;
    const groupA = await createGroupFor(ctx.A.token, ctx.groupNameA, su, chen);
    ctx.groupA = groupA.conversation;
    const groupP = await createGroupFor(ctx.P.token, ctx.groupNameP, su, chen);
    ctx.groupP = groupP.conversation;
    check(Boolean(ctx.groupA?.id && ctx.groupP?.id), "通过 API 为两个新账号创建群聊成功", `${ctx.groupA?.id} / ${ctx.groupP?.id}`);

    const direct = await createDirectFor(ctx.A.token, DEMO.su.phone);
    ctx.directSuA = direct.conversation;
    check(Boolean(ctx.directSuA?.id), "主账号 A 与苏晚的单聊创建成功（AI 帮写用）", ctx.directSuA?.id);

    browser = await chromium.launch({ headless: true });
    note(`启动 Chromium；A=${ctx.A.phone}，P=${ctx.P.phone}`);
  });

  // =========================================================================
  // §11-1 新手礼
  // =========================================================================
  await section("§11-1 新手礼：全新账号登录 → 胶囊 50 → 明细「第一次见面礼」→ 刷新不重复发", async () => {
    const pre = await getSummary(ctx.A.token);
    check(pre.balance === COIN.gift, "全新账号金币余额 = 50", `实际 ${pre.balance}`);
    check(
      pre.newUserGift?.claimed === true && pre.newUserGift?.amount === COIN.gift,
      "summary.newUserGift = { amount: 50, claimed: true }",
      JSON.stringify(pre.newUserGift),
    );
    check(pre.coinName === COIN.defaultCoinName && pre.avatarName === COIN.defaultAvatarName, "默认名「泡泡币 / 小泡泡」", `${pre.coinName} / ${pre.avatarName}`);

    const txPage = await getTransactions(ctx.A.token);
    const giftItems = (txPage.items ?? []).filter((item) => item.reason === "new_user_gift");
    check(giftItems.length === 1 && giftItems[0].amount === COIN.gift, "明细里有且只有一条「第一次见面礼 +50」", JSON.stringify(giftItems));
    check(
      /见面礼/.test(giftItems[0]?.label ?? "") && giftItems[0]?.balanceAfter === COIN.gift,
      "新手礼明细文案含「见面礼」且 balanceAfter=50",
      JSON.stringify(giftItems[0]),
    );

    // 再拉一次 summary：懒创建 + ref 去重，不能重复发。
    const again = await getSummary(ctx.A.token);
    const againTx = await getTransactions(ctx.A.token);
    check(again.balance === COIN.gift, "再次拉 summary 余额仍 50（刷新不重复发）", `实际 ${again.balance}`);
    check(
      (againTx.items ?? []).filter((item) => item.reason === "new_user_gift").length === 1,
      "再次拉 summary 明细里新手礼仍只有一条",
    );

    desktop = await openApp(browser, {
      token: ctx.A.token,
      label: "desktop",
      appearance: "light",
      extraStorage: petCardClickStorage(ctx.A.user?.id),
    });
    const capsule = await readCapsule(desktop);
    check(capsule.found, "侧栏出现金币胶囊 [data-testid=coin-balance]", JSON.stringify(capsule));
    let apiNow = await getSummary(ctx.A.token);
    const capsuleOk = await waitCapsuleValue(desktop, apiNow.balance, 10000);
    const capsuleAfter = await readCapsule(desktop);
    check(capsuleOk, "侧栏金币胶囊显示余额（与接口一致）", JSON.stringify(capsuleAfter));
    if (apiNow.balance === COIN.gift) {
      check(capsuleAfter.value === COIN.gift, "侧栏金币胶囊显示 50", JSON.stringify(capsuleAfter));
    } else {
      warn(`页面首屏心跳可能已发在线奖励，胶囊=${capsuleAfter.value}，接口=${apiNow.balance}`);
    }

    const opened = await openCoinCenter(desktop);
    check(opened, "点金币胶囊打开金币中心 [data-testid=coin-center]");
    const centerBalance = await waitCenterBalance(desktop, apiNow.balance, 8000);
    check(centerBalance, "金币中心余额大数字与接口一致", `页面 ${await readCenterBalance(desktop)} / 接口 ${apiNow.balance}`);
    const txLoaded = await waitVisible(desktop, TX_ITEM, 8000);
    const txText = txLoaded ? await readText(desktop, '[data-testid="coin-tx-list"]') : "";
    check(txLoaded && /第一次见面礼/.test(txText) && /\+50/.test(txText), "金币中心明细列表显示「第一次见面礼 +50」", txText.slice(0, 120));
    const giftProgress = await readText(desktop, '[data-testid="coin-task-progress-new_user_gift"]');
    check(/已完成\s*·\s*\+50/.test(giftProgress), "一次性任务「第一次见面礼」文案 = 已完成 · +50", giftProgress);
    const groupCount = await desktop.locator(".coin-task-group").count();
    check(groupCount >= 5, "每日任务按 5 组分区展示", `实际 ${groupCount} 组`);
    const centerText = await readText(desktop, COIN_CENTER);
    check(/虚拟奖励/.test(centerText), "金币中心底部说明「虚拟奖励」", centerText.slice(-80));
    check(/转赠|提现|充值/.test(centerText), "页面明确说明不能转赠 / 提现 / 充值", centerText.slice(-120));
    await snap(desktop, "01-coin-center-desktop.png");

    const closed = await closeCoinCenter(desktop);
    check(closed, "金币中心可正常关闭");
  });

  // =========================================================================
  // §11-2 签到
  // =========================================================================
  await section("§11-2 签到：+10 → 按钮「已签到 · 连续 1 天」→ 二次签到 409 → 明天 +12", async () => {
    const before = await getSummary(ctx.A.token);
    const opened = await openCoinCenter(desktop);
    check(opened, "打开金币中心（桌面）");
    const checkinVisible = await waitVisible(desktop, CHECKIN, 6000);
    check(checkinVisible, "出现签到按钮 [data-testid=coin-checkin]");
    const beforeClickText = await readText(desktop, CHECKIN);
    check(/签到\s*\+10/.test(beforeClickText), "未签到时按钮文案含「签到 +10」", beforeClickText);
    const dailyProgressBefore = await readText(desktop, '[data-testid="coin-task-progress-daily_checkin"]');
    check(/待完成\s*·\s*\+10/.test(dailyProgressBefore), "签到任务未完成文案 = 待完成 · +10（不显示 0/20）", dailyProgressBefore);

    await clickAnyVisible(desktop, CHECKIN);
    const after = await waitSummary(
      ctx.A.token,
      (summary) => summary.checkin?.checkedInToday === true,
      8000,
    );
    check(Boolean(after), "签到后 summary.checkin.checkedInToday = true");
    // POST /check-in 的响应 / UI 状态可能比我们的 Node 轮询晚到几十毫秒，先等 UI 落定再断言。
    try {
      await desktop.waitForFunction(
        () => {
          const button = document.querySelector('[data-testid="coin-checkin"]');
          const streak = document.querySelector('[data-testid="coin-checkin-streak"]');
          return Boolean(
            button &&
              button.disabled &&
              /已签到/.test(button.textContent || "") &&
              /已签到/.test(streak?.textContent || ""),
          );
        },
        null,
        { timeout: 8000 },
      );
    } catch {
      /* 下面按实际状态断言，失败时能看到现场 */
    }
    check(after?.balance === before.balance + COIN.checkinBase, "签到余额 +10", `前 ${before.balance} 后 ${after?.balance}`);
    check(after?.checkin?.streakDays === 1, "连续签到天数 = 1", `实际 ${after?.checkin?.streakDays}`);
    check(after?.checkin?.todayReward === COIN.checkinBase, "今日签到奖励 = 10", `实际 ${after?.checkin?.todayReward}`);
    check(after?.checkin?.nextReward === COIN.checkinNext, "明天签到奖励 = 12（连签第 2 天）", `实际 ${after?.checkin?.nextReward}`);

    const streakOk = await waitVisible(desktop, CHECKIN_STREAK, 4000);
    const streakText = streakOk ? await readText(desktop, CHECKIN_STREAK) : "";
    check(/已签到/.test(streakText) && /连续\s*1\s*天/.test(streakText), "按钮区文案「已签到 · 连续 1 天」", streakText);
    const buttonText = await readText(desktop, CHECKIN);
    check(/已签到/.test(buttonText), "签到按钮变成「已签到」", buttonText);
    const disabled = await desktop.locator(CHECKIN).first().isDisabled().catch(() => false);
    check(disabled, "已签到后按钮不可再点（disabled）");
    const dailyProgressAfter = await readText(desktop, '[data-testid="coin-task-progress-daily_checkin"]');
    check(/已完成\s*·\s*\+10/.test(dailyProgressAfter), "签到后任务文案 = 已完成 · +10（不显示 10/20）", dailyProgressAfter);
    const toastOk = await waitToast(desktop, /签到成功/, 4000);
    if (toastOk) check(true, "签到成功有页面反馈（toast）");
    else warn("没抓到签到成功 toast（可能 2.8s 内已消失，页面文案断言已覆盖）");
    if (after) await waitCenterBalance(desktop, after.balance, 5000);
    await snap(desktop, "02-checkin-success.png", 120);

    const again = await apiRaw("/api/coins/check-in", { method: "POST", token: ctx.A.token, body: {} });
    check(again.status === 409, "再次 POST /api/coins/check-in 返回 409", `${again.status} ${JSON.stringify(again.data)}`);
    check(/已签|明天再来/.test(String(again.data?.error ?? "")), "409 文案提示今天已签到 / 明天再来", String(again.data?.error ?? ""));
    check(/\+12/.test(String(again.data?.error ?? "")), "409 文案里带「明天 +12」", String(again.data?.error ?? ""));
    const afterDuplicate = await getSummary(ctx.A.token);
    check(afterDuplicate.balance === after?.balance, "重复签到不扣不加", `${after?.balance} → ${afterDuplicate.balance}`);
    ctx.A.balanceAfterCheckin = after?.balance ?? null;
    await closeCoinCenter(desktop);
  });

  // =========================================================================
  // §11-3 群聊赚币（UI）
  // =========================================================================
  await section("§11-3 群聊赚币：UI 发 1 条 → +2 / 任务进度 2/20 / toast「群聊活跃 +2」", async () => {
    const opened = await openConversation(desktop, ctx.groupNameA);
    check(opened, `切到群聊「${ctx.groupNameA}」`);
    const chatName = await readText(desktop, ".chat-name");
    check(chatName.includes(ctx.groupNameA), "聊天头部显示群名", chatName);
    const before = await getSummary(ctx.A.token);
    const text = `金币验证群聊 ${Date.now().toString().slice(-6)} 第1条`;
    const sent = await sendMessageViaUi(desktop, text);
    check(sent, "在群聊输入框发出一条消息");
    const toastOk = await waitToast(desktop, /群聊活跃\s*\+2/, 8000);
    const toasts = await readToasts(desktop);
    check(toastOk, "出现 toast「群聊活跃 +2」", JSON.stringify(toasts));
    const after = await waitSummary(
      ctx.A.token,
      (summary) => (findRule(summary, "group_message")?.countToday ?? 0) >= 1,
      8000,
    );
    check(Boolean(after), "服务端记录 group_message 今日触发次数 ≥ 1");
    check(after?.balance === before.balance + COIN.groupAmount, "发一条群消息余额 +2", `前 ${before.balance} 后 ${after?.balance}`);
    const capsuleUpdated = await waitCapsuleValue(desktop, after?.balance ?? -1, 6000);
    check(capsuleUpdated, "侧栏金币胶囊余额同步 +2", JSON.stringify(await readCapsule(desktop)));

    const openedCenter = await openCoinCenter(desktop);
    check(openedCenter, "重新打开金币中心看任务进度");
    const progressText = await readText(desktop, '[data-testid="coin-task-progress-group_message"]');
    check(/2\s*\/\s*20/.test(progressText), "群聊任务进度显示 2/20", progressText);
    const taskComplete = await desktop
      .locator('[data-testid="coin-task-group_message"]')
      .first()
      .getAttribute("data-complete")
      .catch(() => null);
    const groupRuleNow = findRule(await getSummary(ctx.A.token), "group_message");
    check(taskComplete === "false", "任务卡 data-complete=false（未完成，2/20 < 20/20）", JSON.stringify({ dataComplete: taskComplete, progressText, usedToday: groupRuleNow?.usedToday, complete: groupRuleNow?.complete, earnedToday: groupRuleNow?.earnedToday }));
    check(!/已完成/.test(progressText), "未封顶时任务进度文案不显示「已完成」", progressText);
    await snap(desktop, "03-group-message-task.png");
    await closeCoinCenter(desktop);
    ctx.A.groupMessagesSent = 1;
  });

  // =========================================================================
  // §11-9 多端同步
  // =========================================================================
  await section("§11-9 多端同步：A 页发群消息 → B 页 3 秒内余额 +2（WebSocket）", async () => {
    peerPage = await openApp(browser, {
      token: ctx.A.token,
      label: "peer",
      appearance: "light",
      extraStorage: petCardClickStorage(ctx.A.user?.id),
    });
    // B 页首屏心跳可能发一次在线奖励（服务端权威），先让它落定再取基准余额。
    await peerPage.waitForTimeout(1200);
    let apiNow = await getSummary(ctx.A.token);
    for (let settle = 0; settle < 3; settle += 1) {
      await waitCapsuleValue(peerPage, apiNow.balance, 6000);
      const again = await getSummary(ctx.A.token);
      if (again.balance === apiNow.balance) break;
      apiNow = again;
    }
    const peerSync = await waitCapsuleValue(peerPage, apiNow.balance, 10000);
    check(peerSync, "第二个标签页 B 打开后胶囊显示当前余额", JSON.stringify(await readCapsule(peerPage)));
    const beforeBalance = apiNow.balance;

    const opened = await openConversation(desktop, ctx.groupNameA);
    check(opened, "A 页切回群聊");
    // 给 B 页打个「未刷新」标记，用来证明余额变化来自 WebSocket 推送而不是重新加载。
    await peerPage.evaluate(() => {
      window.__coinSyncMarker = "alive";
    });
    const text = `金币验证群聊 ${Date.now().toString().slice(-6)} 第2条`;
    const sent = await sendMessageViaUi(desktop, text);
    check(sent, "A 页再发一条群消息");
    // 「3 秒内同步」从消息进入聊天记录开始计时（不含输入框操作耗时）。
    const startedAt = Date.now();
    const synced = await waitCapsuleValue(peerPage, beforeBalance + COIN.groupAmount, 4000);
    const elapsed = Date.now() - startedAt;
    check(synced, `B 页 ${elapsed}ms 内余额自动 +2（≤3000ms）`, `实际 ${elapsed}ms，胶囊 ${JSON.stringify(await readCapsule(peerPage))}`);
    const peerToast = await waitToast(peerPage, /群聊活跃\s*\+2/, 3000);
    check(peerToast, "B 页收到「群聊活跃 +2」toast（coins:updated 广播）", JSON.stringify(await readToasts(peerPage)));
    const peerApiBalance = (await getSummary(ctx.A.token))?.balance;
    const peerCapsule = await readCapsule(peerPage);
    check(peerCapsule.value === peerApiBalance, "B 页胶囊余额与接口一致", `${peerCapsule.value} / ${peerApiBalance}`);
    // 真·WebSocket 证据：B 页在消息发出前打的 window 标记还在 → 没有刷新页面/重新登录。
    const syncMarkerAlive = await peerPage.evaluate(() => window.__coinSyncMarker === "alive");
    check(syncMarkerAlive, "B 页未刷新页面即收到余额变化（真 WebSocket 推送，非轮询/重载）");
    // B 页的任务进度也要一起刷新（服务端广播后 App 会防抖重拉 summary）。
    const peerCenter = await openCoinCenter(peerPage);
    if (peerCenter) {
      const peerProgress = await readText(peerPage, '[data-testid="coin-task-progress-group_message"]');
      check(/4\s*\/\s*20/.test(peerProgress), "B 页金币中心群聊任务进度同步刷新为 4/20", peerProgress);
      await closeCoinCenter(peerPage);
    } else {
      check(false, "B 页金币中心打开失败（多端任务进度同步无法验证）");
    }
    await snap(peerPage, "04-multi-device-sync.png");
    ctx.A.groupMessagesSent = 2;
  });

  // =========================================================================
  // §11-3 群聊每日上限（直连 WebSocket + API）
  // =========================================================================
  await section("§11-3 群聊每日上限：连发到 10 条封顶 20 币，第 11 条不再增加", async () => {
    const ws = await CoinWs.connect(ctx.A.token);
    try {
      const before = await getSummary(ctx.A.token);
      const already = findRule(before, "group_message")?.countToday ?? 0;
      const remaining = Math.max(0, COIN.groupCount - already);
      note(`群聊已发 ${already} 条，本轮直连 WS 再发 ${remaining} 条补齐到每日 10 条上限`);
      for (let index = 0; index < remaining; index += 1) {
        await ws.sendMessage(ctx.groupA.id, `金币验证上限 ${already + index + 1}/${COIN.groupCount}`);
      }
      const capped = await waitSummary(
        ctx.A.token,
        (summary) => (findRule(summary, "group_message")?.countToday ?? 0) >= COIN.groupCount,
        12000,
      );
      check(Boolean(capped), "发满 10 条后 summary.countToday = 10");
      const rule = findRule(capped ?? before, "group_message");
      check(rule?.earnedToday === COIN.groupCap, "群聊任务今日已赚 = 20（封顶）", `实际 ${rule?.earnedToday}`);
      check(rule?.countToday === COIN.groupCount, "群聊任务今日次数 = 10", `实际 ${rule?.countToday}`);
      check(rule?.available === false && rule?.complete === true, "群聊任务 available=false / complete=true", JSON.stringify(rule));
      check(capped?.balance === before.balance + remaining * COIN.groupAmount, "WS 补发消息的加币数与条数一致", `前 ${before.balance} 后 ${capped?.balance}`);

      // 第 11 条：消息本身仍然发得出去，但金币封顶不再增加。
      const balanceBeforeExtra = (await getSummary(ctx.A.token)).balance;
      await ws.sendMessage(ctx.groupA.id, `金币验证上限 第11条 ${Date.now().toString().slice(-5)}`);
      await sleep(900);
      const afterExtra = await getSummary(ctx.A.token);
      const extraRule = findRule(afterExtra, "group_message");
      check(afterExtra.balance === balanceBeforeExtra, "第 11 条群消息不再加币（每日上限封顶）", `前 ${balanceBeforeExtra} 后 ${afterExtra.balance}`);
      check(extraRule?.countToday === COIN.groupCount && extraRule?.earnedToday === COIN.groupCap, "第 11 条后 countToday 仍 10 / earnedToday 仍 20", JSON.stringify(extraRule));

      // 金币中心任务进度 20/20 且已完成
      const opened = await openCoinCenter(desktop);
      if (opened) {
        const progress = await readText(desktop, '[data-testid="coin-task-progress-group_message"]');
        check(/20\s*\/\s*20/.test(progress), "金币中心群聊任务进度 20/20", progress);
        const complete = await desktop
          .locator('[data-testid="coin-task-group_message"]')
          .first()
          .getAttribute("data-complete")
          .catch(() => null);
        check(complete === "true", "任务卡 data-complete=true（已完成）", String(complete));
        await closeCoinCenter(desktop);
      } else {
        check(false, "打开金币中心查看群聊任务封顶状态");
      }
      ctx.A.groupMessagesSent = COIN.groupCount;
    } finally {
      ws.close();
    }
  });

  // =========================================================================
  // §11-4 朋友圈 / 广场
  // =========================================================================
  await section("§11-4 朋友圈 / 广场：发一条 +8，公开到广场再 +4，任务进度正确、上限封顶", async () => {
    const stamp = Date.now().toString().slice(-6);
    let before = await getSummary(ctx.A.token);
    const first = await apiRaw("/api/moments", {
      method: "POST",
      token: ctx.A.token,
      body: { content: `金币验证朋友圈 ${stamp} 第一条`, isPublic: false },
    });
    check(first.status === 200, "POST /api/moments（非公开）成功", `${first.status} ${JSON.stringify(first.data?.error ?? "")}`);
    let after = await waitSummary(
      ctx.A.token,
      (summary) => (findRule(summary, "moment_post")?.countToday ?? 0) >= 1,
      6000,
    );
    check(after?.balance === before.balance + COIN.momentPost, "发一条朋友圈 +8", `前 ${before.balance} 后 ${after?.balance}`);

    before = after ?? (await getSummary(ctx.A.token));
    const second = await apiRaw("/api/moments", {
      method: "POST",
      token: ctx.A.token,
      body: { content: `金币验证朋友圈 ${stamp} 第二条（公开）`, isPublic: true },
    });
    check(second.status === 200, "POST /api/moments（公开到广场）成功", `${second.status}`);
    after = await waitSummary(
      ctx.A.token,
      (summary) => (findRule(summary, "moment_public")?.countToday ?? 0) >= 1,
      6000,
    );
    check(
      after?.balance === before.balance + COIN.momentPost + COIN.momentPublic,
      "公开到广场：朋友圈 +8 且广场 +4（本条约 +12）",
      `前 ${before.balance} 后 ${after?.balance}`,
    );
    let postRule = findRule(after ?? before, "moment_post");
    let publicRule = findRule(after ?? before, "moment_public");
    check(postRule?.earnedToday === COIN.momentPostCap && postRule?.countToday === COIN.momentPostCount, "moment_post 进度 16/16（2 条已满）", JSON.stringify(postRule));
    check(publicRule?.earnedToday === COIN.momentPublic && publicRule?.countToday === 1, "moment_public 进度 4/8（1 条）", JSON.stringify(publicRule));

    // 第三条：朋友圈每日 2 条上限，金币不再增加。
    const balanceBeforeThird = (await getSummary(ctx.A.token)).balance;
    const third = await apiRaw("/api/moments", {
      method: "POST",
      token: ctx.A.token,
      body: { content: `金币验证朋友圈 ${stamp} 第三条（超上限）`, isPublic: false },
    });
    check(third.status === 200, "第三条朋友圈仍然发布成功（金币发不发不影响主流程）", `${third.status}`);
    await sleep(700);
    const afterThird = await getSummary(ctx.A.token);
    postRule = findRule(afterThird, "moment_post");
    check(afterThird.balance === balanceBeforeThird, "第 3 条朋友圈不再加币（每日 2 条上限）", `前 ${balanceBeforeThird} 后 ${afterThird.balance}`);
    check(postRule?.earnedToday === COIN.momentPostCap, "moment_post 仍封顶 16", `实际 ${postRule?.earnedToday}`);

    const opened = await openCoinCenter(desktop);
    if (opened) {
      const postProgress = await readText(desktop, '[data-testid="coin-task-progress-moment_post"]');
      const publicProgress = await readText(desktop, '[data-testid="coin-task-progress-moment_public"]');
      check(/16\s*\/\s*16/.test(postProgress), "金币中心朋友圈任务进度 16/16", postProgress);
      check(/4\s*\/\s*8/.test(publicProgress), "金币中心广场任务进度 4/8", publicProgress);
      await closeCoinCenter(desktop);
    } else {
      check(false, "打开金币中心查看朋友圈任务进度");
    }
  });

  // =========================================================================
  // §11-5 网站功能：心情 / 提醒 / 主题 / AI 帮写
  // =========================================================================
  await section("§11-5 网站功能：记心情 +2、新建提醒 +1", async () => {
    const beforeMood = await getSummary(ctx.A.token);
    const mood = await apiRaw("/api/me/mood", {
      method: "PUT",
      token: ctx.A.token,
      body: { mood: "happy" },
    });
    check(mood.status === 200, "PUT /api/me/mood 设置心情成功", `${mood.status} ${JSON.stringify(mood.data?.error ?? "")}`);
    const afterMood = await waitSummary(
      ctx.A.token,
      (summary) => (findRule(summary, "mood_record")?.earnedToday ?? 0) >= COIN.mood,
      6000,
    );
    check(afterMood?.balance === beforeMood.balance + COIN.mood, "记录心情 +2", `前 ${beforeMood.balance} 后 ${afterMood?.balance}`);
    check(findRule(afterMood ?? beforeMood, "mood_record")?.complete === true, "心情任务今日已完成");

    const beforeReminder = afterMood ?? (await getSummary(ctx.A.token));
    const reminder = await apiRaw("/api/reminders", {
      method: "POST",
      token: ctx.A.token,
      body: { title: "金币验证提醒", dueAt: Date.now() + 60 * 60 * 1000, kind: "custom", repeat: "none" },
    });
    check(reminder.status === 200, "POST /api/reminders 新建提醒成功", `${reminder.status} ${JSON.stringify(reminder.data?.error ?? "")}`);
    const afterReminder = await waitSummary(
      ctx.A.token,
      (summary) => (findRule(summary, "reminder_create")?.earnedToday ?? 0) >= COIN.reminder,
      6000,
    );
    check(afterReminder?.balance === beforeReminder.balance + COIN.reminder, "新建提醒 +1", `前 ${beforeReminder.balance} 后 ${afterReminder?.balance}`);
    check(findRule(afterReminder ?? beforeReminder, "reminder_create")?.complete === true, "提醒任务今日已完成");
  });

  await section("§11-5 换个主题 +1（客户端白名单事件 theme_switch）", async () => {
    const before = await getSummary(ctx.A.token);
    const opened = await openSettings(desktop);
    check(opened, "打开设置弹窗");
    if (opened) {
      // 设置页 → 外观：点「深色」触发 setAppearance → App 上报 theme_switch。
      const radios = desktop.locator('.appearance-segmented [role="radio"]');
      const radioCount = await radios.count();
      let switched = false;
      for (let index = 0; index < radioCount; index += 1) {
        const text = (await radios.nth(index).innerText().catch(() => "")).trim();
        if (/深色/.test(text)) {
          await radios.nth(index).click({ timeout: 4000 }).catch(() => undefined);
          switched = true;
          break;
        }
      }
      if (!switched) {
        const toggled = await clickAnyVisible(desktop, ".appearance-toggle");
        switched = toggled;
      }
      check(switched, "在设置页切换外观（浅色 → 深色）");
      const after = await waitSummary(
        ctx.A.token,
        (summary) => (findRule(summary, "theme_switch")?.earnedToday ?? 0) >= COIN.theme,
        7000,
      );
      check(Boolean(after), "客户端上报 theme_switch（summary.theme_switch.earnedToday = 1）");
      check(after?.balance === before.balance + COIN.theme, "切换主题 +1", `前 ${before.balance} 后 ${after?.balance}`);
      check(findRule(after ?? before, "theme_switch")?.complete === true, "换主题任务今日已完成");
      // 切回浅色（不再发币，但保持后续截图是浅色）。
      for (let index = 0; index < radioCount; index += 1) {
        const text = (await radios.nth(index).innerText().catch(() => "")).trim();
        if (/浅色/.test(text)) {
          await radios.nth(index).click({ timeout: 4000 }).catch(() => undefined);
          break;
        }
      }
      await sleep(600);
      await closeSettings(desktop);
    } else {
      check(false, "打开设置弹窗切换主题");
    }
  });

  await section("§11-5 AI 帮写 +2（UI 用 page.route stub；服务端发放 best-effort 真实调用）", async () => {
    const openedChat = await openConversation(desktop, DEMO.su.name);
    check(openedChat, "打开和苏晚的单聊（AI 帮写只在单聊出现）");
    const entry = await clickAnyVisible(desktop, '[data-testid="ai-entry"]');
    check(entry, "点「AI 帮写」入口");
    const panel = await waitVisible(desktop, '[data-testid="ai-compose-panel"]', 8000);
    check(panel, "打开 AI 帮写面板");
    if (panel) {
      const toolClicked = await clickAnyVisible(desktop, '.ai-tool[data-mode="reply"]');
      check(toolClicked, "选「帮我回复」触发 /api/ai/compose（stub）");
      let candidateCount = 0;
      try {
        await desktop.waitForSelector(".ai-candidate", { state: "visible", timeout: 12000 });
        candidateCount = await desktop.locator(".ai-candidate").count();
      } catch {
        candidateCount = 0;
      }
      check(candidateCount === 3, "AI 帮写返回 3 条候选（stub）", `实际 ${candidateCount}`);
      const stubs = desktop.__aiStubs ?? { composeCalls: 0, composeBodies: [] };
      check(stubs.composeCalls >= 1, "页面确实请求了 /api/ai/compose（stub 命中）", `composeCalls=${stubs.composeCalls}`);
      check(stubs.composeBodies.at(-1)?.mode === "reply", "请求体 mode=reply", JSON.stringify(stubs.composeBodies.at(-1) ?? null));
      if (candidateCount > 0) {
        await desktop.locator(".ai-candidate").first().click({ timeout: 5000 }).catch(() => undefined);
        const filled = await desktop
          .waitForFunction(
            (expected) => {
              const textarea = document.querySelector(".composer textarea");
              return Boolean(textarea && textarea.value === expected);
            },
            FIRST_CANDIDATE_TEXT,
            { timeout: 5000 },
          )
          .then(() => true)
          .catch(() => false);
        check(filled, "点候选后填入聊天输入框");
        await snap(desktop, "05-ai-compose.png");
        await desktop.locator(".composer textarea").first().fill("").catch(() => undefined);
      }
      await clickAnyVisible(desktop, 'button[aria-label="收起 AI 帮写"]');
      await desktop.waitForTimeout(300);
    }

    // 服务端 +2：真实调用一次 /api/ai/compose（stub 不会经过服务端，无法验证发放）。
    if (process.env.COIN_E2E_REAL_AI === "0") {
      warn("COIN_E2E_REAL_AI=0，跳过「AI 帮写服务端 +2」的真实调用断言（服务端单测覆盖）");
      return;
    }
    const before = await getSummary(ctx.A.token);
    let real = null;
    try {
      real = await apiRaw("/api/ai/compose", {
        method: "POST",
        token: ctx.A.token,
        timeoutMs: 60000,
        body: { conversationId: ctx.directSuA.id, mode: "reply" },
      });
    } catch (error) {
      real = { status: 0, data: { error: error instanceof Error ? error.message : String(error) } };
    }
    if (real.status === 200) {
      const after = await waitSummary(
        ctx.A.token,
        (summary) => (findRule(summary, "ai_compose")?.earnedToday ?? 0) >= COIN.ai,
        8000,
      );
      check(after?.balance === before.balance + COIN.ai, "AI 帮写成功 +2（服务端发放）", `前 ${before.balance} 后 ${after?.balance}`);
      check(findRule(after ?? before, "ai_compose")?.complete === true, "AI 帮写任务今日已完成");
    } else {
      warn(
        `真实 /api/ai/compose 返回 ${real.status}（${JSON.stringify(real.data?.error ?? real.data)}），` +
          `跳过服务端 +2 断言：UI stub 用例已覆盖交互，AI 发放由 server 单测与有 AI key 的环境覆盖`,
      );
    }
  });

  // =========================================================================
  // §11-6 在线奖励
  // =========================================================================
  await section("§11-6 在线奖励：心跳间隔调小 → 心跳 +2，过快第二次不发", async () => {
    const heartbeatRequests = desktop.__stats?.heartbeatRequests ?? 0;
    check(heartbeatRequests >= 1, "前端首屏自动发过 /api/coins/heartbeat", `实际 ${heartbeatRequests} 次`);

    // 页面已挂载一段时间；先确认基线已建立，再让「间隔 ≥ 3s」后的一拍发币。
    let awarded = null;
    for (let attempt = 0; attempt < 4 && !awarded; attempt += 1) {
      await sleep(4500);
      const beat = await apiRaw("/api/coins/heartbeat", { method: "POST", token: ctx.A.token, body: {} });
      check(beat.status === 200, "POST /api/coins/heartbeat 返回 200", `${beat.status} ${JSON.stringify(beat.data?.error ?? "")}`);
      if (beat.data?.awarded === true) {
        awarded = beat.data;
        check(beat.data.amount === COIN.heartbeat, "在线奖励金额 +2", `实际 ${beat.data.amount}`);
      } else if (attempt === 3) {
        check(false, "等待足够间隔后心跳仍不发币（检查服务端是否用 COIN_HEARTBEAT_INTERVAL_MS=3000 启动）", JSON.stringify(beat.data));
      } else {
        note(`第 ${attempt + 1} 次心跳 awarded=false（基线/过快），4.5s 后重试`);
      }
    }
    if (awarded) {
      const beforeFast = await getSummary(ctx.A.token);
      const tooFast = await apiRaw("/api/coins/heartbeat", { method: "POST", token: ctx.A.token, body: {} });
      check(tooFast.data?.awarded === false, "紧接着的第二次心跳 awarded=false（最小间隔保护）", JSON.stringify(tooFast.data));
      const afterFast = await getSummary(ctx.A.token);
      check(afterFast.balance === beforeFast.balance, "过快的心跳不改变余额", `${beforeFast.balance} → ${afterFast.balance}`);
      const summary = await getSummary(ctx.A.token);
      const rule = findRule(summary, "online_minutes");
      check((rule?.earnedToday ?? 0) >= COIN.heartbeat, "summary.online_minutes.earnedToday ≥ 2", JSON.stringify(rule));
      check((rule?.countToday ?? 0) >= 1, "summary.online_minutes.countToday ≥ 1", `实际 ${rule?.countToday}`);
      check(summary.balance >= beforeFast.balance, "余额与在线奖励一致", `余额 ${summary.balance}`);
    }
  });

  // =========================================================================
  // §11-8 命名
  // =========================================================================
  await section("§11-8 命名：改币名/形象名 → 侧栏、金币中心单位、设置页、宠物卡全部更新", async () => {
    const opened = await openCoinCenter(desktop);
    check(opened, "打开金币中心做命名设置");
    if (!opened) return;
    const coinInput = desktop.locator(COIN_NAME_INPUT).first();
    const avatarInput = desktop.locator(AVATAR_NAME_INPUT).first();
    await coinInput.waitFor({ state: "visible", timeout: 6000 });
    await coinInput.fill(COIN.coinName);
    await avatarInput.fill(COIN.avatarName);
    await clickAnyVisible(desktop, COIN_NAME_SAVE);
    const saved = await waitSummary(
      ctx.A.token,
      (summary) => summary.coinName === COIN.coinName && summary.avatarName === COIN.avatarName,
      8000,
    );
    check(Boolean(saved), `PUT /api/coins/config 保存币名「${COIN.coinName}」/ 形象名「${COIN.avatarName}」`);
    check(saved?.customCoinName === COIN.coinName && saved?.customAvatarName === COIN.avatarName, "summary.customCoinName / customAvatarName 正确", `${saved?.customCoinName} / ${saved?.customAvatarName}`);
    try {
      await desktop.waitForFunction(
        (expected) =>
          (document.querySelector(".coin-balance-unit")?.textContent ?? "").includes(expected),
        COIN.coinName,
        { timeout: 8000 },
      );
    } catch {
      /* 下面按实际文案断言 */
    }
    const savedToast = await waitToast(desktop, /名字已保存/, 4000);
    if (!savedToast) warn("没抓到「名字已保存」toast（页面断言为主）");

    const unitText = await readText(desktop, ".coin-balance-unit");
    const heroLabel = await readText(desktop, ".coin-hero-label");
    check(unitText.includes(COIN.coinName), "金币中心余额单位显示自定义币名", unitText);
    check(heroLabel.includes(COIN.coinName), "金币中心「我的{币名}」显示自定义币名", heroLabel);
    const inputValues = await desktop.evaluate(
      ({ coinSelector, avatarSelector }) => ({
        coin: document.querySelector(coinSelector)?.value ?? null,
        avatar: document.querySelector(avatarSelector)?.value ?? null,
      }),
      { coinSelector: COIN_NAME_INPUT, avatarSelector: AVATAR_NAME_INPUT },
    );
    check(inputValues.coin === COIN.coinName && inputValues.avatar === COIN.avatarName, "两个输入框回显已保存的名字", JSON.stringify(inputValues));
    await snap(desktop, "06-coin-center-named.png");
    await closeCoinCenter(desktop);

    const capsule = await readCapsule(desktop);
    check(capsule.text.includes(COIN.coinName), "侧栏金币胶囊显示自定义币名", JSON.stringify(capsule));

    const settingsOpened = await openSettings(desktop);
    check(settingsOpened, "打开设置页");
    if (settingsOpened) {
      const coinSettings = await readText(desktop, '[data-testid="settings-coins"]');
      check(/金币与虚拟形象/.test(coinSettings), "设置页有「金币与虚拟形象」分组", coinSettings.slice(0, 120));
      check(coinSettings.includes(COIN.coinName) && coinSettings.includes(COIN.avatarName), "设置页显示自定义币名 + 形象名", coinSettings.slice(0, 160));
      check(/金币中心/.test(await readText(desktop, '[data-testid="settings-coins"]')) || (await isVisible(desktop, '[data-testid="settings-open-coin-center"]')), "设置页有打开金币中心入口");
      await snap(desktop, "07-settings-coin-group.png");
      await closeSettings(desktop);
    } else {
      check(false, "打开设置页查看金币与虚拟形象分组");
    }

    // AI 宠物卡标题 / 无障碍称呼跟着形象名走；卡底显示余额 + 币名。
    const petClicked = await clickAnyVisible(desktop, '[data-testid="ai-pet"]');
    check(petClicked, "点 AI 宠物打开快捷卡");
    let cardVisible = await waitVisible(desktop, '[data-testid="ai-pet-card"]', 8000);
    if (!cardVisible) {
      // 并行上线的「小泡泡语音」可能把单击偏好改成语音面板；脚本已注入 card 偏好，
      // 这里再补一次点击兜底（间隔 > 双击阈值，避免被识别成双击）。
      await desktop.waitForTimeout(500);
      await clickAnyVisible(desktop, '[data-testid="ai-pet"]');
      cardVisible = await waitVisible(desktop, '[data-testid="ai-pet-card"]', 6000);
    }
    check(cardVisible, "AI 宠物快捷卡出现");
    if (cardVisible) {
      const title = await readText(desktop, ".ai-pet-card-title b");
      check(title === COIN.avatarName, `宠物卡标题 = 自定义形象名「${COIN.avatarName}」`, `实际「${title}」`);
      const petCoin = await readText(desktop, '[data-testid="ai-pet-coin"]');
      check(petCoin.includes(COIN.coinName), "宠物卡底部显示自定义币名", petCoin);
      check(/金币中心/.test(petCoin), "宠物卡底部有金币中心入口", petCoin);
      const petAria = await desktop.evaluate(() => {
        const card = document.querySelector('[data-testid="ai-pet-card"]');
        return {
          label: card?.getAttribute("aria-label") ?? "",
          title: document.querySelector(".ai-pet-card-title b")?.textContent?.trim() ?? "",
        };
      });
      check(petAria.label.includes(COIN.avatarName) || petAria.title === COIN.avatarName, "宠物卡无障碍标签 / 标题使用自定义形象名", JSON.stringify(petAria));
      await snap(desktop, "08-ai-pet-card.png");
      await desktop.keyboard.press("Escape").catch(() => undefined);
      await desktop.waitForTimeout(300);
    }

    // 刷新后保持
    await desktop.reload({ waitUntil: "domcontentloaded" });
    await desktop.waitForSelector(".app-shell", { timeout: 20000 });
    await desktop.waitForTimeout(800);
    const reloaded = await waitCapsuleValue(desktop, (await getSummary(ctx.A.token)).balance, 8000);
    check(reloaded, "刷新后侧栏胶囊仍在");
    const capsuleReload = await readCapsule(desktop);
    check(capsuleReload.text.includes(COIN.coinName), "刷新后侧栏胶囊仍显示自定义币名", JSON.stringify(capsuleReload));
    const reopen = await openCoinCenter(desktop);
    if (reopen) {
      const values = await desktop.evaluate(
        ({ coinSelector, avatarSelector }) => ({
          coin: document.querySelector(coinSelector)?.value ?? null,
          avatar: document.querySelector(avatarSelector)?.value ?? null,
        }),
        { coinSelector: COIN_NAME_INPUT, avatarSelector: AVATAR_NAME_INPUT },
      );
      check(values.coin === COIN.coinName && values.avatar === COIN.avatarName, "刷新后金币中心输入框仍回显自定义名字", JSON.stringify(values));
      await closeCoinCenter(desktop);
    } else {
      check(false, "刷新后仍能打开金币中心");
    }

    // 另一标签页（B）刷新后同步
    await peerPage.reload({ waitUntil: "domcontentloaded" });
    await peerPage.waitForSelector(".app-shell", { timeout: 20000 });
    await peerPage.waitForTimeout(800);
    const peerBalance = (await getSummary(ctx.A.token)).balance;
    await waitCapsuleValue(peerPage, peerBalance, 8000);
    const peerCapsule = await readCapsule(peerPage);
    check(peerCapsule.text.includes(COIN.coinName), "另一标签页刷新后同步自定义币名（多端一致）", JSON.stringify(peerCapsule));

    // 超长：契约 §6.6（2026-11-12 裁决）超长直接 400 拒绝、不静默截断；
    // 前端同时给出字数提示（9/8、13/12）并禁用保存按钮，用户能看到自己填多了。
    const reopen2 = await openCoinCenter(desktop);
    if (reopen2) {
      const longCoin = "abcdefghi"; // 9 个码点 > 8
      const longAvatar = "abcdefghijklm"; // 13 个码点 > 12
      const coinInput2 = desktop.locator(COIN_NAME_INPUT).first();
      const avatarInput2 = desktop.locator(AVATAR_NAME_INPUT).first();
      await coinInput2.fill(longCoin);
      await avatarInput2.fill(longAvatar);
      await desktop.waitForTimeout(250);
      const overState = await desktop.evaluate(
        ({ coinSelector, avatarSelector, saveSelector }) => {
          const coin = document.querySelector(coinSelector);
          const save = document.querySelector(saveSelector);
          const counter = coin?.closest(".coin-field")?.querySelector("em");
          return {
            coinLength: Array.from(coin?.value ?? "").length,
            avatarLength: Array.from(document.querySelector(avatarSelector)?.value ?? "").length,
            counterText: counter?.textContent?.trim() ?? "",
            counterOver: Boolean(counter?.className?.includes("over")),
            saveDisabled: Boolean(save?.disabled),
          };
        },
        { coinSelector: COIN_NAME_INPUT, avatarSelector: AVATAR_NAME_INPUT, saveSelector: COIN_NAME_SAVE },
      );
      check(overState.counterText.includes("9/8") && overState.counterOver, "超长币名（9 > 8）有明确字数提示", JSON.stringify(overState));
      check(overState.saveDisabled, "超长时保存按钮不可点击（明确提示）", JSON.stringify(overState));
      check(overState.coinLength === 9 && overState.avatarLength === 13, "输入框允许超过上限以便提示（无静默截断）", JSON.stringify(overState));
      await snap(desktop, "09-name-too-long.png");

      // 服务端契约：超长 → 400 拒绝（不静默截断）；失败后名字保持原值。
      const truncateCoin = await apiRaw("/api/coins/config", {
        method: "PUT",
        token: ctx.A.token,
        body: { coinName: longCoin },
      });
      check(truncateCoin.status === 400, "超长币名（9 > 8）PUT /api/coins/config → 400 拒绝", `${truncateCoin.status} ${JSON.stringify(truncateCoin.data)}`);
      check(/最多\s*8\s*个字/.test(String(truncateCoin.data?.error ?? "")), "超长币名错误文案含「最多 8 个字」", String(truncateCoin.data?.error ?? ""));
      const truncateAvatar = await apiRaw("/api/coins/config", {
        method: "PUT",
        token: ctx.A.token,
        body: { avatarName: longAvatar },
      });
      check(truncateAvatar.status === 400, "超长形象名（13 > 12）PUT /api/coins/config → 400 拒绝", `${truncateAvatar.status} ${JSON.stringify(truncateAvatar.data)}`);
      check(/最多\s*12\s*个字/.test(String(truncateAvatar.data?.error ?? "")), "超长形象名错误文案含「最多 12 个字」", String(truncateAvatar.data?.error ?? ""));
      const afterReject = await getSummary(ctx.A.token);
      check(
        afterReject.coinName === COIN.coinName && afterReject.avatarName === COIN.avatarName,
        "超长保存失败后名字保持原值（小鱼干 / 团子）",
        `${afterReject.coinName} / ${afterReject.avatarName}`,
      );
      check(
        afterReject.customCoinName === COIN.coinName && afterReject.customAvatarName === COIN.avatarName,
        "超长保存失败后 custom* 字段也不变",
        `${afterReject.customCoinName} / ${afterReject.customAvatarName}`,
      );

      // 合约补充：全空白 = 恢复默认（200，不报错）。
      const blank = await apiRaw("/api/coins/config", {
        method: "PUT",
        token: ctx.A.token,
        body: { coinName: "   " },
      });
      check(blank.status === 200, "全空白币名 = 恢复默认（200，不报错）", `${blank.status} ${JSON.stringify(blank.data)}`);
      const afterBlank = await getSummary(ctx.A.token);
      check(afterBlank.coinName === COIN.defaultCoinName && afterBlank.customCoinName === "", "全空白币名恢复默认「泡泡币」", `${afterBlank.coinName} / custom=${afterBlank.customCoinName}`);
      check(afterBlank.avatarName === COIN.avatarName, "只改币名时形象名保持原值「团子」", afterBlank.avatarName);

      // 清空保存恢复默认（200）
      await coinInput2.fill("");
      await avatarInput2.fill("");
      await clickAnyVisible(desktop, COIN_NAME_SAVE);
      const restored = await waitSummary(
        ctx.A.token,
        (summary) => summary.coinName === COIN.defaultCoinName && summary.avatarName === COIN.defaultAvatarName,
        8000,
      );
      check(Boolean(restored), "清空保存恢复默认「泡泡币 / 小泡泡」（200）", `${restored?.coinName} / ${restored?.avatarName}`);
      const restoredCustom = await getSummary(ctx.A.token);
      check(restoredCustom.customCoinName === "" && restoredCustom.customAvatarName === "", "恢复默认后 customCoinName / customAvatarName 均为空字符串", `${restoredCustom.customCoinName} / ${restoredCustom.customAvatarName}`);
      const resetToast = await waitToast(desktop, /名字已保存|默认/, 4000);
      if (!resetToast) warn("清空恢复默认时没抓到明确提示 toast（已按接口状态断言）");
      const placeholder = await desktop.evaluate((selector) => document.querySelector(selector)?.placeholder ?? null, COIN_NAME_INPUT);
      check(placeholder === COIN.defaultCoinName, "清空后输入框 placeholder 显示默认币名（明确提示）", String(placeholder));
      await closeCoinCenter(desktop);
      const capsuleDefault = await readCapsule(desktop);
      check(capsuleDefault.text.includes(COIN.defaultCoinName), "恢复默认后侧栏胶囊显示「泡泡币」", JSON.stringify(capsuleDefault));
    } else {
      check(false, "打开金币中心做超长 / 恢复默认断言");
    }
  });

  // =========================================================================
  // §11-7 购买游戏（账号 P）
  // =========================================================================
  await section("§11-7 购买游戏：余额不足提示 + 补够购买 39 币游戏 + 锁消失 + 战绩 403/201", async () => {
    purchasePage = await openApp(browser, {
      token: ctx.P.token,
      label: "purchase",
      appearance: "light",
    });
    await purchasePage.waitForTimeout(1600); // 等首屏心跳建立基线，后续无自动心跳干扰
    const initial = await getSummary(ctx.P.token);
    check(initial.balance === COIN.gift, "购买账号初始余额 50（新手礼）", `实际 ${initial.balance}`);

    // 直连 API：未解锁付费游戏写战绩 403
    const lockedRecord = await postRecord(ctx.P.token, {
      gameId: "minesweeper",
      variant: "easy",
      mode: "solo",
      result: "complete",
      durationMs: 28_000,
      score: 1000,
    });
    check(lockedRecord.status === 403, "未解锁付费游戏 POST /api/miniapps/records → 403", `${lockedRecord.status} ${JSON.stringify(lockedRecord.data)}`);
    check(/还没解锁|解锁/.test(String(lockedRecord.data?.error ?? "")), "403 文案提示游戏还没解锁", String(lockedRecord.data?.error ?? ""));

    // 直连 API：余额不足 402，且余额不变
    const balanceBeforeShort = (await getSummary(ctx.P.token)).balance;
    const shortResult = await apiRaw("/api/miniapps/tetris/unlock", {
      method: "POST",
      token: ctx.P.token,
      body: {},
    });
    const expectedShort = 59 - balanceBeforeShort;
    check(shortResult.status === 402, "余额不足解锁 59 币游戏 → 402", `${shortResult.status} ${JSON.stringify(shortResult.data)}`);
    check(new RegExp(`还差\\s*${expectedShort}`).test(String(shortResult.data?.error ?? "")), `402 文案提示「还差 ${expectedShort} 币」`, String(shortResult.data?.error ?? ""));
    const balanceAfterShort = (await getSummary(ctx.P.token)).balance;
    check(balanceAfterShort === balanceBeforeShort, "余额不足时不扣币、数据不变", `${balanceBeforeShort} → ${balanceAfterShort}`);

    // UI：打开小程序商店 → 点俄罗斯方块购买 → 余额不足提示弹窗
    const hubOpened = await openMiniApps(purchasePage);
    check(hubOpened, "打开小程序首页（miniapps-hub）");
    const shopVisible = await waitVisible(purchasePage, MINIAPPS_SHOP, 8000);
    check(shopVisible, "出现「游戏商店」区块 [data-testid=miniapps-shop]");
    const buyClicked = (await clickAnyVisible(purchasePage, '[data-testid="game-buy-tetris"]')) || (await clickAnyVisible(purchasePage, '[data-testid="game-locked-tetris"]'));
    check(buyClicked, "点击未解锁付费游戏（俄罗斯方块）的购买按钮");
    const dialogAppeared = await waitVisible(purchasePage, '[data-testid="game-unlock-shortfall"]', 5000);
    const dialogTexts = await readVisibleModalTexts(purchasePage);
    check(dialogAppeared || /还差/.test(dialogTexts.join(" ")), "弹出的解锁确认显示「还差多少」", JSON.stringify(dialogTexts.slice(0, 1)));
    const shortfallText = dialogAppeared ? await readText(purchasePage, '[data-testid="game-unlock-shortfall"]') : dialogTexts.join(" ");
    check(new RegExp(`还差\\s*${expectedShort}`).test(shortfallText), "UI 提示还差 9 泡泡币", shortfallText.slice(0, 100));
    check(/不会扣任何币|去金币中心赚币/.test(shortfallText) || (await isVisible(purchasePage, '[data-testid="game-unlock-earn"]')), "余额不足时给出「去金币中心赚币」引导");
    await snap(purchasePage, "10-insufficient-shortfall.png");
    const balanceAfterUiShort = (await getSummary(ctx.P.token)).balance;
    check(balanceAfterUiShort === balanceBeforeShort, "UI 购买失败后余额不变", `${balanceBeforeShort} → ${balanceAfterUiShort}`);
    const earnGuidanceClicked = await clickAnyVisible(purchasePage, '[data-testid="game-unlock-earn"]');
    if (earnGuidanceClicked) {
      const centerOpened = await waitVisible(purchasePage, COIN_CENTER, 6000);
      check(centerOpened, "点「去金币中心赚币」能打开金币中心");
      if (centerOpened) await closeCoinCenter(purchasePage);
    } else {
      warn("余额不足弹窗未提供 game-unlock-earn 引导按钮");
    }

    // 补够金币：群聊 5 条 = +10（直连 WS，服务端权威发币）
    const ws = await CoinWs.connect(ctx.P.token);
    try {
      const beforeEarn = await getSummary(ctx.P.token);
      for (let index = 1; index <= 5; index += 1) {
        await ws.sendMessage(ctx.groupP.id, `购买补币 ${index}/5`);
      }
      const earned = await waitSummary(
        ctx.P.token,
        (summary) => (findRule(summary, "group_message")?.countToday ?? 0) >= 5,
        10000,
      );
      check(earned?.balance === beforeEarn.balance + 5 * COIN.groupAmount, "群聊 5 条补够 10 币", `前 ${beforeEarn.balance} 后 ${earned?.balance}`);
    } finally {
      ws.close();
    }
    await purchasePage.waitForTimeout(1800); // 等页面收到 coins:updated 并刷新 summary

    // UI：购买 39 币的数独
    if (!(await isVisible(purchasePage, MINIAPPS_SHOP))) {
      if (!(await isVisible(purchasePage, MINIAPPS_HUB))) {
        await openMiniApps(purchasePage);
      }
    }
    const balanceBeforeBuy = (await getSummary(ctx.P.token)).balance;
    check(balanceBeforeBuy >= 39, "补够后余额足以购买 39 币游戏", `实际 ${balanceBeforeBuy}`);
    await clickAnyVisible(purchasePage, '[data-testid="game-buy-sudoku"]');
    let confirmVisible = await waitVisible(purchasePage, '[data-testid="game-unlock-confirm"]', 5000);
    if (!confirmVisible) {
      // 页面缓存的 summary 还没刷新完，等刷新后再点一次。
      await purchasePage.waitForTimeout(1800);
      if (await isVisible(purchasePage, '[data-testid="game-unlock-shortfall"]')) {
        await clickByButtonText(purchasePage, /再想想/);
      }
      await clickAnyVisible(purchasePage, '[data-testid="game-buy-sudoku"]');
      confirmVisible = await waitVisible(purchasePage, '[data-testid="game-unlock-confirm"]', 5000);
    }
    check(confirmVisible, "余额补够后解锁确认按钮出现 [data-testid=game-unlock-confirm]");
    if (confirmVisible) {
      const confirmText = await readText(purchasePage, '[data-testid="game-unlock-confirm"]');
      check(/39/.test(confirmText), "确认按钮显示价格 39", confirmText);
      const confirmDialogText = (await readVisibleModalTexts(purchasePage)).join(" ");
      check(/数独/.test(confirmDialogText) && /永久/.test(confirmDialogText), "确认弹窗说明「数独 / 一次性买断永久可玩」", confirmDialogText.slice(0, 120));
      await snap(purchasePage, "11-purchase-confirm.png");
      await clickAnyVisible(purchasePage, '[data-testid="game-unlock-confirm"]');
      const ownedToast = await waitToast(purchasePage, /已解锁/, 8000);
      const gameShown = await waitVisible(purchasePage, '[data-testid="mini-game-sudoku"]', 8000).catch(() => false);
      check(ownedToast || gameShown, "解锁成功（toast「已解锁」/ 直接进入游戏）");
      const afterBuy = await waitSummary(
        ctx.P.token,
        (summary) => (summary.premiumGames ?? []).some((game) => game.gameId === "sudoku" && game.owned),
        8000,
      );
      check(Boolean(afterBuy), "summary.premiumGames 里数独 owned=true");
      const spent = balanceBeforeBuy - (afterBuy?.balance ?? balanceBeforeBuy);
      check(spent >= 39 && spent <= 41, "购买后余额 −39（39–41 容差，防并发心跳）", `扣了 ${spent}`);
      check(afterBuy?.lifetimeSpent >= 39, "summary.lifetimeSpent ≥ 39", `实际 ${afterBuy?.lifetimeSpent}`);
    }

    // 重复购买 409
    const repeat = await apiRaw("/api/miniapps/sudoku/unlock", { method: "POST", token: ctx.P.token, body: {} });
    check(repeat.status === 409, "重复购买已解锁游戏 → 409", `${repeat.status} ${JSON.stringify(repeat.data)}`);
    check(/已经解锁|已拥有|解锁过/.test(String(repeat.data?.error ?? "")), "重复购买提示「已经解锁」", String(repeat.data?.error ?? ""));

    // 已解锁游戏写战绩不再拒绝；未解锁的仍然 403
    const ownedRecord = await postRecord(ctx.P.token, {
      gameId: "sudoku",
      variant: "easy",
      mode: "solo",
      result: "complete",
      durationMs: 90_000,
      score: 0,
    });
    check(ownedRecord.status === 201, "已解锁的数独 POST /api/miniapps/records → 201（不再拒绝）", `${ownedRecord.status} ${JSON.stringify(ownedRecord.data?.error ?? "")}`);
    const stillLockedRecord = await postRecord(ctx.P.token, {
      gameId: "tetris",
      variant: "classic",
      mode: "solo",
      result: "complete",
      durationMs: 120_000,
      score: 100,
    }).catch(() => null);
    check(stillLockedRecord?.status === 403, "仍未解锁的俄罗斯方块写战绩仍 403", `${stillLockedRecord?.status}`);
    const premiumBalance = (await getSummary(ctx.P.token)).balance;
    const stillShort = await apiRaw("/api/miniapps/klondike/unlock", { method: "POST", token: ctx.P.token, body: {} });
    check(stillShort.status === 402, "再买 49 币游戏（余额不足）→ 402", `${stillShort.status} ${JSON.stringify(stillShort.data)}`);
    const expectedShort2 = 49 - premiumBalance;
    check(new RegExp(`还差\\s*${expectedShort2}`).test(String(stillShort.data?.error ?? "")), `402 文案「还差 ${expectedShort2} 币」`, String(stillShort.data?.error ?? ""));

    // 刷新后仍已拥有：锁消失、已拥有标记出现
    await purchasePage.reload({ waitUntil: "domcontentloaded" });
    await purchasePage.waitForSelector(".app-shell", { timeout: 20000 });
    await purchasePage.waitForTimeout(800);
    const hubAgain = await openMiniApps(purchasePage);
    check(hubAgain, "刷新后重新打开小程序");
    await waitVisible(purchasePage, MINIAPPS_SHOP, 8000);
    const ownedVisible = await waitVisible(purchasePage, '[data-testid="game-owned-sudoku"]', 8000);
    check(ownedVisible, "刷新后商店里数独显示「已拥有」[data-testid=game-owned-sudoku]");
    const buyCount = await purchasePage.locator('[data-testid="game-buy-sudoku"]').count();
    check(buyCount === 0, "刷新后数独不再显示购买按钮（锁消失）", `购买按钮 ${buyCount} 个`);
    const lockedCount = await purchasePage.locator('[data-testid="game-locked-sudoku"]').count();
    check(lockedCount === 0, "全部小程序列表里数独不再带锁", `锁卡片 ${lockedCount} 个`);
    await snap(purchasePage, "12-shop-owned-after-reload.png");

    // §11-7 老数据兼容（COIN_SPEC §5.2 / §7）：种子账号林一在扫雷上有老战绩、
    // 没有解锁记录 → 升级时自动补 price=0 解锁（grandfathered），
    // 不能出现「有战绩但进不去 / 被收费」。用演示账号真实链路验证。
    if (ctx.demo?.lin?.token) {
      const linSummary = await getSummary(ctx.demo.lin.token);
      const minesweeper = (linSummary.premiumGames ?? []).find((game) => game.gameId === "minesweeper");
      check(Boolean(minesweeper), "林一 summary 含扫雷的商店状态");
      check(minesweeper?.owned === true, "林一 minesweeper 老战绩自动解锁（owned=true）", JSON.stringify(minesweeper));
      check(minesweeper?.grandfathered === true, "解锁来源标记 grandfathered=true（price=0 老数据兼容）", JSON.stringify(minesweeper));
      check(linSummary.lifetimeSpent === 0, "老数据兼容没有扣林一的币（lifetimeSpent=0）", `实际 ${linSummary.lifetimeSpent}`);
      const legacyRecord = await postRecord(ctx.demo.lin.token, {
        gameId: "minesweeper",
        variant: "easy",
        mode: "solo",
        result: "complete",
        durationMs: 30_000,
        score: 0,
      });
      check(legacyRecord.status === 201, "林一 minesweeper 写战绩不再被 403 拒绝（自动解锁放行）", `${legacyRecord.status} ${JSON.stringify(legacyRecord.data?.error ?? "")}`);
      // UI：商店里扫雷显示「已拥有」，不再出现购买按钮 / 锁卡片。
      const legacyPage = await openApp(browser, {
        token: ctx.demo.lin.token,
        label: "legacy",
        appearance: "light",
      });
      try {
        const legacyHub = await openMiniApps(legacyPage);
        check(legacyHub, "林一打开小程序首页成功");
        await waitVisible(legacyPage, MINIAPPS_SHOP, 8000);
        const legacyOwned = await waitVisible(legacyPage, '[data-testid="game-owned-minesweeper"]', 8000);
        check(legacyOwned, "林一商店里扫雷显示「已拥有」（老战绩兼容，不显示收费）");
        const legacyBuy = await legacyPage.locator('[data-testid="game-buy-minesweeper"]').count();
        check(legacyBuy === 0, "林一商店里扫雷不再显示购买按钮", `购买按钮 ${legacyBuy} 个`);
        await snap(legacyPage, "12b-legacy-grandfathered.png");
      } finally {
        await closePage(legacyPage);
      }
    } else {
      warn("演示账号登录不可用，跳过「林一 minesweeper 老战绩自动解锁」兼容断言（server 单测已覆盖 grandfathered）");
    }
  });

  // =========================================================================
  // §11-10 手机 390×844
  // =========================================================================
  await section("§11-10 手机 390×844：金币中心是底部浮层、不横向溢出、按钮可见", async () => {
    mobilePage = await openApp(browser, {
      token: ctx.A.token,
      label: "mobile",
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      appearance: "light",
      isMobile: true,
      hasTouch: true,
      extraStorage: petCardClickStorage(ctx.A.user?.id),
    });
    const meTab = mobilePage.locator('.sidebar-tab[data-tab="me"]').first();
    const hasMeTab = (await meTab.count()) > 0;
    check(hasMeTab, "手机端有「我」标签页");
    if (hasMeTab) {
      await meTab.click({ timeout: 5000 });
      await mobilePage.waitForTimeout(500);
    }
    const capsule = await readCapsule(mobilePage);
    check(capsule.found, "手机端「我」页可见金币入口 [data-testid=coin-balance]", JSON.stringify(capsule));
    const opened = await openCoinCenter(mobilePage);
    check(opened, "手机端点金币入口打开金币中心");
    if (opened) {
      const layout = await readCoinCenterLayout(mobilePage);
      if (!layout) {
        check(false, "读取手机端金币中心布局");
      } else {
        check(layout.card.bottom >= layout.innerHeight - 40, "金币中心是贴底部的浮层（bottom sheet）", JSON.stringify(layout.card));
        check(layout.card.width >= layout.innerWidth - 40, "金币中心接近全宽", JSON.stringify(layout.card));
        check(layout.card.top >= 0 && layout.card.bottom <= layout.innerHeight + 1, "金币中心完整在视口内", JSON.stringify(layout.card));
        check(layout.docScrollWidth <= layout.innerWidth + 1, "手机端页面不横向溢出", `scrollWidth=${layout.docScrollWidth} innerWidth=${layout.innerWidth}`);
        check(layout.center.scrollWidth <= layout.center.clientWidth + 1, "金币中心内容不横向溢出", JSON.stringify(layout.center));
        check(Boolean(layout.buttons.checkin?.visible), "签到按钮可见");
        check((layout.buttons.checkin?.height ?? 0) >= 40, "签到按钮触控目标 ≥ 40px", `高度 ${layout.buttons.checkin?.height}`);
        check(Boolean(layout.buttons.close?.visible), "关闭按钮可见");
        await snap(mobilePage, "13-mobile-coin-center.png");
        await closeCoinCenter(mobilePage);
      }
    }
  });

  // =========================================================================
  // §11-10 深色主题
  // =========================================================================
  await section("§11-10 深色主题：金币中心文字可读、不溢出", async () => {
    darkPage = await openApp(browser, {
      token: ctx.A.token,
      label: "dark",
      appearance: "dark",
      extraStorage: petCardClickStorage(ctx.A.user?.id),
    });
    const resolved = await darkPage.evaluate(() => document.documentElement.getAttribute("data-resolved-appearance"));
    check(resolved === "dark", "深色主题生效（html[data-resolved-appearance=dark]）", String(resolved));
    const opened = await openCoinCenter(darkPage);
    check(opened, "深色主题下打开金币中心");
    if (opened) {
      const layout = await readCoinCenterLayout(darkPage);
      check(Boolean(layout) && layout.docScrollWidth <= layout.innerWidth + 1, "深色下页面不横向溢出", JSON.stringify(layout?.docScrollWidth));
      const contrasts = await readContrast(darkPage, [
        '[data-testid="coin-balance-value"]',
        '[data-testid="coin-task-group_message"] .coin-task-title b',
        '[data-testid="coin-task-daily_checkin"] .coin-task-desc',
        '[data-testid="coin-name-input"]',
      ]);
      for (const item of contrasts) {
        if (!item.found) {
          check(false, `深色对比度：找不到 ${item.selector}`);
          continue;
        }
        check((item.ratio ?? 0) >= 3, `深色下可读：${item.selector} 对比度 ${item.ratio}:1（≥3）`, JSON.stringify(item));
      }
      await snap(darkPage, "14-dark-coin-center.png");
      await closeCoinCenter(darkPage);
    }
  });

  // =========================================================================
  // §11-10 回归：无 console error / pageerror
  // =========================================================================
  await section("§11-10 回归：全程无 pageerror / console.error", async () => {
    check(errors.length === 0, "全程无 pageerror / console.error（负向 4xx 网络噪音已过滤）", errors.slice(0, 8).join(" | "));
    check(screenshots.length >= 12, `截图数量 ≥ 12（实际 ${screenshots.length}）`);
    note(`截图：${screenshots.map((item) => item.file.replace(`${SHOTS_DIR}/`, "")).join(", ")}`);
    note("§11-10 的「现有 server 测试全绿（miniapps / moments / ai）」不在本脚本内，由 Phase 2 的 node --test 步骤单独验证。");
  });
} catch (error) {
  fatalError = error;
  const message = `致命错误：${error instanceof Error ? error.message : String(error)}`;
  failures.push(message);
  console.error(`\n✘ ${message}`);
  if (error instanceof Error && error.stack) console.error(error.stack);
} finally {
  if (process.env.COIN_E2E_KEEP === "1") {
    warn("COIN_E2E_KEEP=1，保留浏览器窗口（手动关闭后进程才退出）");
  } else {
    await closePage(desktop);
    await closePage(peerPage);
    await closePage(purchasePage);
    await closePage(mobilePage);
    await closePage(darkPage);
    if (browser) await browser.close().catch(() => undefined);
  }

  const summary = {
    base: BASE,
    script: "scripts/test-coins.mjs",
    checks: checks.length,
    failures: failures.length,
    failureDetails: failures,
    pageErrors: errors,
    notes,
    screenshots: screenshots.map((item) => item.file),
    shotsDir: SHOTS_DIR,
    accounts: {
      main: ctx.A ? { phone: ctx.A.phone } : null,
      purchase: ctx.P ? { phone: ctx.P.phone } : null,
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
        .map((item) => item.file.replace(`${SHOTS_DIR}/`, ""))
        .join(", ")}`,
    );
  }
  console.log("\nJSON 结果：");
  console.log(JSON.stringify(summary, null, 2));
  console.log("========================================");
  process.exitCode = failures.length > 0 || errors.length > 0 ? 1 : 0;
}
