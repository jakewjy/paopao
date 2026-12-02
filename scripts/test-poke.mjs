/**
 * 拍一拍（双击单聊好友头像 / 群聊成员头像）· 永久端到端回归
 * 契约：POKE_SPEC.md §1–§6（第一轮单聊 + 第二轮群聊）+ shared/pokes.ts
 *
 * 覆盖：
 *   A. 桌面 1440×900 双账号（林一 / 苏晚）：
 *      - 双击「消息气泡旁好友头像」/「聊天头部好友头像」→ 拍的人头像 avatar-poked 抖动（截图）、
 *        双方聊天里各出现且仅一条「“林一” 拍了拍 “苏晚”」、只发一次 POST、刷新后历史仍在；
 *      - 被拍者正在会话里：轻提示「“林一” 拍了拍你」+ navigator.vibrate([15,30,15])；拍人者不震动。
 *      - 单击好友头像：双击窗口内不产生 poke，约 450ms 后打开头像预览，Esc 可关；
 *        键盘 Enter 立即打开预览且不拍；双击单聊里自己的头像不拍；
 *        群头部群头像 / AI 助手 / 文件传输助手头像不产生 poke（原行为不变；群成员头像第二轮起可拍，见 G）。
 *      - 会话列表：B 不在该会话时被拍 → 未读 +1、预览 [拍一拍]、会话置顶；点开后未读清零。
 *      - 连点 / 两次快速双击：不产生重复 poke、不弹预览、无 pageerror；冷却 429 只弹 service 文案。
 *      - 旧功能抽查：单聊文本发送/接收、右键消息菜单、群聊文本发送、会话未读。
 *   B. 手机 390×844（hasTouch）：连续 tap 双击生效、只出一条、无横向溢出。
 *   C. prefers-reduced-motion：消息照常出现、头像不播抖动动画。
 *   D. 深色模式：拍一拍文案可读（截图）。
 *   E. 服务端对抗（HTTP 直调 + 真实 WebSocket 旁证）：
 *      200 落库字段；2 秒内第二次 429 且不落库；双方 WS 各收到且仅收到一次 message:new；
 *      群聊 / AI 助手 / 文件传输助手 400；非成员 404；被拉黑 403；被禁言 403（与发消息同文案）；
 *      撤回 / 编辑 / 转发 / 合并转发全部拒绝；搜索搜不到；引用摘要 [拍一拍]；
 *      被拍者离线 bootstrap lastMessage.type=poke 且未读 +1；恋爱报告总句数不包含 poke；
 *      推送正文口径（shared/pokes.ts 的 formatPokeNotice 被拍者视角；服务端单测另行证明推送链路）。
 *   G. 第二轮：群聊拍一拍（自建三人群 林一/苏晚/陈默）：
 *      双击群成员消息头像 → 三端同一句「“A” 拍了拍 “B”」；被拍者那行加粗（.is-for-me，font-weight≥600）
 *      + 轻提示「“A” 拍了拍你」+ 震动 + 未读 +1；旁观者不弹提示 / 不震动 / 未读 0；三端各只多一条；
 *      双击自己的消息头像 → 「“A” 拍了拍 自己」（自己不带引号）且自己那行加粗、旁观者未读不变；
 *      群头部群头像双击不拍、群成员头像单击 120ms 未开预览 / 约 450ms 打开；
 *      B 不在群聊被拍 → 群预览 [拍一拍] + 未读 +1、点开清零；刷新后历史仍在；
 *      手机 390×844 触屏双击 / 深色加粗可读 / prefers-reduced-motion 不抖动；
 *      API 对抗：群聊缺 toUserId 400、target 非群成员 400、拍自己 200、非成员 404、禁言 403、
 *      单聊无 body 旧调用 200 拍对方且 target 被忽略、全体成员各自历史可见、只有被拍者未读 +1。
 *   H. 自定义拍一拍内容（微信式被拍后缀）：设置页保存「小肩膀」→ 双方文案带自定义内容、
 *      被拍者轻提示「拍了拍你的小肩膀」、历史快照不随后缀变化、恢复默认回到原文案；
 *   J. 第四轮：好友专属文案 + 入口可见性：设置页「拍一拍」是第一个分组、搜索可命中；
 *      单聊「⋯」菜单 → 拍一拍文案 给林一设「小蛮腰」→ 双方文案 / 快照 / 轻提示不带引导；
 *      设置页摘要「已为 1 位好友设置专属文案」；恢复默认回落到默认文案，
 *      未设任何自定义文案时被拍轻提示带「设置 → 拍一拍」引导；
 *   I. 全程 pageerror / console.error / 5xx = 0；仅「故意触发冷却 429」的隔离页允许出现
 *      浏览器资源 429 日志，其它错误一律算失败。
 *
 * 环境变量：
 *   BASE_URL                 被测服务（默认 http://127.0.0.1:8787）
 *   PLAYWRIGHT_BROWSERS_PATH 必须指向仓库内 .playwright-browsers
 *   POKE_SHOT_DIR            截图目录（默认 shots/poke）
 *   POKE_VERBOSE=1           逐条打印通过的断言（默认只打印失败项，保持 CI 输出干净）
 *
 * 前置：**建议全新 DB**（脚本按「唯一的新 poke 一条条加」设计，也兼容复用 DB，但全新 DB 数字最干净）。
 *   rm -f .data/team-poke-v.db*
 *   PORT=18833 DB_PATH="$PWD/.data/team-poke-v.db" STATIC_DIR="$PWD/dsh-scratchpad/poke-v-dist" \
 *     node server/src/index.ts &
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" BASE_URL=http://127.0.0.1:18833 \
 *     node scripts/test-poke.mjs
 *
 * 会写数据的地方：会以演示账号发少量普通消息 / 拍一拍，并临时创建一个名字带时间戳的三人群
 * （林一/苏晚/陈默）用于群聊用例；对抗段会临时「陈默拉黑林一」「管理员禁言陈默」并在 finally 里恢复
 * （演示情侣关系不受影响）。
 *
 * 退出码：0 = 全部通过；1 = 有断言失败 / 非预期 pageerror / console.error / 5xx / HTTP 直调异常。
 */
import { mkdir } from "node:fs/promises";
import process from "node:process";
import { chromium } from "playwright";
import { WebSocket } from "ws";
import {
  POKE_COOLDOWN_MESSAGE,
  POKE_PREVIEW_TEXT,
  POKE_SELF_LABEL,
  POKE_TARGET_NOT_MEMBER_MESSAGE,
  POKE_TARGET_REQUIRED_MESSAGE,
  POKE_UNSUPPORTED_MESSAGE,
  formatPokeNotice,
  formatPokeText,
  parsePokeMessageContent,
} from "../shared/pokes.ts";

const BASE_URL = (process.env.BASE_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const SHOT_DIR = process.env.POKE_SHOT_DIR ?? "shots/poke";
const DESKTOP_VIEWPORT = { width: 1440, height: 900 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const POKE_SEL = '[data-testid="poke-message"]';
const PREVIEW_SEL = '[data-testid="avatar-preview"]';
const STARTED_AT = Date.now();
/** POKE_VERBOSE=1 时逐条打印通过的断言（默认只打印失败项，保持 CI 输出干净）。 */
const VERBOSE = process.env.POKE_VERBOSE === "1";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ────────────────────────── 断言 / 汇总 ────────────────────────── */

const checks = [];
const browserErrors = [];
const screenshots = [];
const httpTrace = [];

function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  checks.push({ name, ok, detail });
  if (!ok) console.log(`  ✖ ${name}${detail ? ` — ${detail}` : ""}`);
  else if (VERBOSE) console.log(`  ✔ ${name}`);
  return ok;
}

/** 跑一个可能抛错的小段：抛错记成失败，不中断整轮（便于一次收集全部问题）。 */
async function step(name, fn) {
  try {
    return await fn();
  } catch (error) {
    check(name, false, error?.message ?? String(error));
    return null;
  }
}

function noteHttp(label, result, expectedStatus) {
  httpTrace.push({ label, status: result.status });
  if (!expectedStatus.includes(result.status)) {
    check(`HTTP ${label} 状态在预期内`, false, `期望 ${expectedStatus.join("/")}，实际 ${result.status} ${JSON.stringify(result.data).slice(0, 200)}`);
    return false;
  }
  return true;
}

/* ────────────────────────── HTTP 工具 ────────────────────────── */

async function apiLogin(phone) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`登录 ${phone} 失败：${response.status} ${JSON.stringify(data)}`);
  return data;
}

/** 返回 { status, data }；网络异常不吞，交给 step() 记失败。 */
async function api(method, pathname, { token, body } = {}) {
  const response = await fetch(`${BASE_URL}${pathname}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

async function bootstrap(token) {
  const result = await api("GET", "/api/bootstrap", { token });
  if (result.status !== 200) throw new Error(`bootstrap ${result.status}`);
  return result.data;
}

function conversationById(boot, id) {
  return boot.conversations.find((item) => item.id === id);
}

async function historyPokes(token, conversationId) {
  const result = await api("GET", `/api/conversations/${conversationId}/messages?limit=200`, { token });
  if (result.status !== 200) throw new Error(`history ${result.status}`);
  return result.data.messages.filter((message) => message.type === "poke");
}

async function loveTotalMessages(token) {
  const result = await api("GET", "/api/love/report", { token });
  if (result.status !== 200) throw new Error(`love report ${result.status}`);
  return result.data.report.totalMessages;
}

/* ────────────────────────── 浏览器工具 ────────────────────────── */

async function seedSession(context, login) {
  await context.addInitScript(
    ({ token, user }) => {
      try {
        localStorage.setItem("paopao_token", token);
        const now = Date.now();
        localStorage.setItem(
          "paopao_accounts",
          JSON.stringify({
            version: 1,
            accounts: [
              {
                id: user.id,
                phone: user.phone,
                name: user.name,
                avatarColor: user.avatarColor ?? "#4b5563",
                ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
                token,
                savedAt: now,
                lastUsedAt: now,
              },
            ],
          }),
        );
      } catch {
        /* 隐私模式忽略 */
      }
    },
    { token: login.token, user: login.user },
  );
}

/** 记录 navigator.vibrate 调用（桌面无震动硬件，用桩验证「被拍端确实调用了」）。 */
const VIBRATE_STUB = () => {
  window.__pokeVibrations = [];
  try {
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: (pattern) => {
        window.__pokeVibrations.push(pattern);
        return true;
      },
    });
  } catch {
    /* 个别环境不可重定义时忽略 */
  }
};

function trackPage(page, label) {
  page.__pokeRequests = 0;
  /** 每个 poke 请求发起的时间戳：冷却 429 用例要按「离上一次请求」精确计时。 */
  page.__pokeRequestTimes = [];
  page.on("pageerror", (error) => {
    browserErrors.push({ label, kind: "pageerror", text: error.message });
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    browserErrors.push({ label, kind: "console.error", text: message.text() });
  });
  page.on("response", (response) => {
    if (response.status() >= 500) {
      browserErrors.push({ label, kind: "http5xx", text: `${response.status()} ${response.url()}` });
    }
    // 404 也带 URL 记下来：资源丢失时能直接看到是哪个文件 / 接口（比只看 console 文案可定位）。
    if (response.status() === 404) {
      browserErrors.push({ label, kind: "http404", text: `404 ${response.url()}` });
    }
  });
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    if (!/\/api\/conversations\/[^/]+\/pokes$/.test(new URL(request.url()).pathname)) return;
    page.__pokeRequests += 1;
    page.__pokeRequestTimes.push(Date.now());
  });
}

/** 打开一个已注入登录态的页面；options 里可带 mobile / dark / reducedMotion。 */
async function openSession(browser, login, label, options = {}) {
  const context = await browser.newContext({
    viewport: options.mobile ? MOBILE_VIEWPORT : options.viewport ?? DESKTOP_VIEWPORT,
    deviceScaleFactor: options.mobile ? 2 : 1,
    isMobile: Boolean(options.mobile),
    hasTouch: Boolean(options.mobile),
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme: options.dark ? "dark" : "light",
    reducedMotion: options.reducedMotion ? "reduce" : "no-preference",
  });
  await seedSession(context, login);
  await context.addInitScript(VIBRATE_STUB);
  const page = await context.newPage();
  trackPage(page, label);
  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(options.settle ?? 1000);
  return { context, page };
}

function conversationRow(page, name) {
  return page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) });
}

async function openConversation(page, name, settle = 650) {
  await conversationRow(page, name).first().click();
  await page.waitForTimeout(settle);
}

async function chatName(page) {
  return ((await page.locator(".chat-name").first().textContent()) ?? "").trim();
}

async function waitPokeCount(page, count, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ((await page.locator(POKE_SEL).count()) === count) return true;
    await wait(100);
  }
  return false;
}

async function pokeCount(page) {
  return page.locator(POKE_SEL).count();
}

/** 某条消息行里的头像（按正文定位，避开系统消息 / 他人消息的干扰）。 */
function messageAvatar(page, own, text) {
  return page
    .locator(`.message-row.${own ? "own" : "other"}`)
    .filter({ hasText: text })
    .locator(".avatar")
    .last();
}

/** 最后一条拍一拍的展示状态：文案 / class / computed font-weight。 */
async function lastPokeState(page) {
  return page.locator(POKE_SEL).last().evaluate((element) => ({
    text: (element.textContent ?? "").trim(),
    className: element.className,
    fontWeight: window.getComputedStyle(element).fontWeight,
  }));
}

async function waitForToast(page, needle, timeout = 5000) {
  return page
    .waitForFunction(
      (text) => (document.querySelector(".toast")?.textContent ?? "").includes(text),
      needle,
      { timeout },
    )
    .then(() => true)
    .catch(() => false);
}

async function readToastText(page) {
  return (await page.locator(".toast").count())
    ? ((await page.locator(".toast").first().textContent()) ?? "")
    : "";
}

/** 某用户视角下指定会话的未读数（服务端口径）。 */
async function serverUnread(token, conversationId) {
  const boot = await bootstrap(token);
  return conversationById(boot, conversationId)?.unreadCount ?? 0;
}

/** 某用户视角下指定会话的 lastMessage.type。 */
async function serverLastMessageType(token, conversationId) {
  const boot = await bootstrap(token);
  return conversationById(boot, conversationId)?.lastMessage?.type ?? null;
}

async function shot(page, name) {
  const path = `${SHOT_DIR}/${name}`;
  await page.screenshot({ path });
  screenshots.push(path);
  return path;
}

/** 双击窗口内的「单击」延迟预览断言用：是否在 ms 内出现预览。 */
async function previewAppearsWithin(page, ms) {
  try {
    await page.waitForSelector(PREVIEW_SEL, { timeout: ms, state: "attached" });
    return true;
  } catch {
    return false;
  }
}

async function closePreview(page) {
  if (await page.locator(PREVIEW_SEL).count()) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
  }
}

/** 对元素派发两次真实 DOM click（用于「自己的头像 / 群成员头像」这类第一次点击就会打开预览的场景）。 */
async function doubleDomClick(locator) {
  await locator.evaluate((element) => {
    element.click();
    element.click();
  });
}

/** 打开一条直连 WebSocket 并收集事件；等待 ready 后返回。 */
async function openSocket(token, label) {
  const url = new URL(BASE_URL);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.search = `?token=${encodeURIComponent(token)}`;
  const socket = new WebSocket(url.toString());
  const events = [];
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} WebSocket 未收到 ready`)), 6000);
    socket.on("message", (raw) => {
      try {
        const event = JSON.parse(raw.toString());
        events.push(event);
        if (event.type === "ready") {
          clearTimeout(timer);
          resolve();
        }
      } catch {
        /* 非 JSON 帧忽略 */
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  await ready;
  return { socket, events };
}

async function waitSocketPoke(events, pokeId, timeout = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const hits = events.filter(
      (event) => event.type === "message:new" && event.message?.id === pokeId,
    );
    if (hits.length) return hits.length;
    await wait(100);
  }
  return 0;
}

/* ══════════════════════════════════════════════════════════════════════════
   0. 数据准备
   ══════════════════════════════════════════════════════════════════════════ */
await mkdir(SHOT_DIR, { recursive: true });
console.log(`[test-poke] 被测服务：${BASE_URL}；截图目录：${SHOT_DIR}`);

const lin = await apiLogin("13800000001");
const su = await apiLogin("13800000002");
const chen = await apiLogin("13800000003");
const admin = await apiLogin("13800000004");

const bootLin = await bootstrap(lin.token);
const bootSu = await bootstrap(su.token);
const convLinSu =
  bootLin.conversations.find((item) => item.kind === "direct" && item.peer?.name === "苏晚") ??
  bootLin.conversations.find((item) => item.id === "c_lin_su");
const convChenLin = bootLin.conversations.find(
  (item) => item.kind === "direct" && item.peer?.name === "陈默",
);
const convGroup = bootLin.conversations.find((item) => item.kind === "group");
const convAssistant = bootLin.conversations.find((item) => item.kind === "assistant");
const aiStatus = await api("GET", "/api/ai/user/status", { token: lin.token });
check("前置：演示数据有「林一 ↔ 苏晚」单聊", Boolean(convLinSu), convLinSu?.id ?? "缺失");
check("前置：演示数据有群聊", Boolean(convGroup), convGroup?.id ?? "缺失");
check("前置：演示数据有文件传输助手会话", Boolean(convAssistant), convAssistant?.id ?? "缺失");
check("前置：陈默 ↔ 林一单聊存在", Boolean(convChenLin), convChenLin?.id ?? "缺失");
check(
  "前置：AI 助手可用并拿到单聊会话 id",
  aiStatus.status === 200 && aiStatus.data?.available === true && Boolean(aiStatus.data?.conversationId),
  JSON.stringify(aiStatus.data)?.slice(0, 200),
);
if (!convLinSu || !convGroup || !convAssistant || !convChenLin) {
  console.log(JSON.stringify({ baseUrl: BASE_URL, failures: checks.filter((item) => !item.ok), errors: [] }, null, 2));
  process.exit(1);
}
const convAi = aiStatus.data?.conversationId ?? null;

// 造一点历史：好友消息（给消息气泡旁好友头像）、自己的消息（自己的头像）、群消息、陈默侧消息。
const stamp = Date.now();
await api("POST", `/api/conversations/${convLinSu.id}/messages`, {
  token: su.token,
  body: { content: "晚上一起吃饭吗？（poke-v 数据准备）", clientMsgId: `pokev_seed_su_${stamp}` },
});
await api("POST", `/api/conversations/${convLinSu.id}/messages`, {
  token: lin.token,
  body: { content: "好呀，我定位置。（poke-v 数据准备）", clientMsgId: `pokev_seed_lin_${stamp}` },
});
await api("POST", `/api/conversations/${convGroup.id}/messages`, {
  token: su.token,
  body: { content: "群里的探针消息（poke-v 数据准备）", clientMsgId: `pokev_seed_group_${stamp}` },
});
await api("POST", `/api/conversations/${convChenLin.id}/messages`, {
  token: lin.token,
  body: { content: "手机端探针前的消息（poke-v 数据准备）", clientMsgId: `pokev_seed_chen_${stamp}` },
});

/* ══════════════════════════════════════════════════════════════════════════
   A. 桌面双账号 UI
   ══════════════════════════════════════════════════════════════════════════ */
const browser = await chromium.launch({ headless: true });

const sessionA = await openSession(browser, lin, "A");
const sessionB = await openSession(browser, su, "B");
// C 是「林一」的第三台设备：只用于「冷却 429」用例；错误按 label 单独统计，不污染 A/B。
const sessionC = await openSession(browser, lin, "C");
const pageA = sessionA.page;
const pageB = sessionB.page;
const pageC = sessionC.page;

function splitBrowserErrors() {
  const buckets = { A: [], B: [], C: [], D: [], E: [], F: [] };
  for (const entry of browserErrors) (buckets[entry.label] ??= []).push(entry);
  return buckets;
}

await step("A/B/C 打开林一 ↔ 苏晚单聊", async () => {
  await openConversation(pageA, "苏晚");
  await openConversation(pageB, "林一");
  await openConversation(pageC, "苏晚");
  check("A 打开的是与苏晚的单聊", (await chatName(pageA)).includes("苏晚"), await chatName(pageA));
  check("B 打开的是与林一的单聊", (await chatName(pageB)).includes("林一"), await chatName(pageB));
  check("A 侧会话列表有可拍的好友消息头像", (await pageA.locator('.message-row.other .avatar[data-poke="true"]').count()) >= 1);
  check("A 侧聊天头部好友头像可拍", (await pageA.locator('.chat-head .avatar[data-poke="true"]').count()) === 1);
  const header = pageA.locator('.chat-head .avatar[data-poke="true"]').first();
  check(
    "可拍头像 title / aria-label 带「双击拍一拍」",
    ((await header.getAttribute("title")) ?? "").includes("双击拍一拍") &&
      ((await header.getAttribute("aria-label")) ?? "").includes("双击拍一拍"),
  );
});

// 旧功能抽查 1：普通单聊文本发送 / 接收；右键消息菜单。
await step("旧功能：单聊文本发送/接收 + 右键消息菜单", async () => {
  const text = `回归探针：普通消息 ${stamp}`;
  await pageA.locator(".composer textarea").fill(text);
  await pageA.locator(".composer textarea").press("Enter");
  const ownMessage = pageA.locator(".message-row.own", { hasText: text }).last();
  await ownMessage.waitFor({ timeout: 5000 });
  check("A 侧发出普通文本消息（气泡出现）", (await ownMessage.count()) === 1);
  const bReceived = await pageB
    .locator(".message-row.other", { hasText: text })
    .last()
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check("B 侧实时收到普通文本消息", bReceived);

  await pageA.locator(".message-row.other").last().click({ button: "right" });
  const menuShown = await pageA
    .locator('[data-testid="message-menu"]')
    .first()
    .waitFor({ timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  check("右键好友消息弹出消息菜单", menuShown);
  if (menuShown) {
    await pageA.keyboard.press("Escape");
    await pageA.waitForTimeout(350);
    check("Esc 关闭消息菜单", (await pageA.locator('[data-testid="message-menu"]').count()) === 0);
  }
  await closePreview(pageA);
});

// 基线：拍一拍条数 / 被拍者未读 / 恋爱报告口径。
const basePokes = await pokeCount(pageA);
const basePokesB = await pokeCount(pageB);
const baseLoveTotal = await loveTotalMessages(lin.token);
const baseHistoryPokes = (await historyPokes(su.token, convLinSu.id)).length;
check("基线：A/B 当前会话历史一致", basePokes === basePokesB, `A=${basePokes} B=${basePokesB}`);
check("基线：服务端历史 poke 条数 = A 侧渲染条数", baseHistoryPokes === basePokes, `history=${baseHistoryPokes} dom=${basePokes}`);

/* ── A1. 双击消息气泡旁头像 ── */
await step("A1 双击消息头像：抖动 + 双方各一条 + 轻提示/震动", async () => {
  const avatar = pageA.locator('.message-row.other .avatar[data-poke="true"]').last();
  await avatar.scrollIntoViewIfNeeded();
  await wait(250);
  await avatar.dblclick();
  // dblclick 返回时动画刚开始，同一帧读 class + transform，避免慢机器上 420ms 动画已结束导致误报。
  const shake = await avatar.evaluate((element) => ({
    poked: element.classList.contains("avatar-poked"),
    transform: window.getComputedStyle(element).transform,
  }));
  check("A 侧被双击头像出现 avatar-poked 抖动 class", shake.poked, JSON.stringify(shake));
  check("抖动动画确实在位移（computed transform ≠ none）", shake.transform !== "none", shake.transform);
  await shot(pageA, "v-desktop-shake.png");
  // 元素位置要在点击后量：Playwright 的 dblclick 可能把消息滚动到视口里，旧坐标会截到空白。
  const avatarBox = await avatar.boundingBox();
  if (avatarBox) {
    const zoomPath = `${SHOT_DIR}/v-desktop-shake-zoom.png`;
    await pageA.screenshot({
      path: zoomPath,
      clip: {
        x: Math.max(0, avatarBox.x - 20),
        y: Math.max(0, avatarBox.y - 20),
        width: avatarBox.width + 40,
        height: avatarBox.height + 40,
      },
    });
    screenshots.push(zoomPath);
  }
  check(
    "双击消息头像不打开头像预览",
    (await pageA.locator(PREVIEW_SEL).count()) === 0,
  );
  await wait(120);
  check("一次双击只发一次 poke 请求", pageA.__pokeRequests === 1, `requests=${pageA.__pokeRequests}`);
  check("A 侧聊天出现一条拍一拍", await waitPokeCount(pageA, basePokes + 1));
  const textA = ((await pageA.locator(POKE_SEL).last().textContent()) ?? "").trim();
  check("A 侧文案是「“林一” 拍了拍 “苏晚”」", textA === formatPokeText("林一", "苏晚"), textA);
  check(
    "A 侧新消息带 is-fresh 入场动画",
    ((await pageA.locator(POKE_SEL).last().getAttribute("class")) ?? "").includes("is-fresh"),
  );
  check(
    "拍一拍不是消息气泡（不在 .message-row / 多选包裹层里）",
    await pageA
      .locator(POKE_SEL)
      .last()
      .evaluate((element) => !element.closest(".message-row") && !element.closest(".message-select-wrap")),
  );
  await pageA.locator(POKE_SEL).last().click({ button: "right" });
  await wait(250);
  check("右键拍一拍不弹消息菜单", (await pageA.locator('[data-testid="message-menu"]').count()) === 0);
  await pageA.keyboard.press("Escape");

  check("B 侧实时收到同一条拍一拍", await waitPokeCount(pageB, basePokes + 1));
  const textB = ((await pageB.locator(POKE_SEL).last().textContent()) ?? "").trim();
  check("B 侧文案同样是「“林一” 拍了拍 “苏晚”」", textB === formatPokeText("林一", "苏晚"), textB);

  const toastShown = await pageB
    .waitForFunction(
      () => (document.querySelector(".toast")?.textContent ?? "").includes("拍了拍你"),
      null,
      { timeout: 5000 },
    )
    .then(() => true)
    .catch(() => false);
  const toastText = (await pageB.locator(".toast").count()) ? ((await pageB.locator(".toast").first().textContent()) ?? "") : "";
  check("B 正看着会话：轻提示「“林一” 拍了拍你」", toastShown && toastText.includes("“林一” 拍了拍你"), toastText);
  const vibrationsB = await pageB.evaluate(() => window.__pokeVibrations ?? []);
  check("B 被拍：navigator.vibrate([15,30,15])", JSON.stringify(vibrationsB) === "[[15,30,15]]", JSON.stringify(vibrationsB));
  const vibrationsA = await pageA.evaluate(() => window.__pokeVibrations ?? []);
  check("A（拍人者）自己不震动", vibrationsA.length === 0, JSON.stringify(vibrationsA));
  check(
    "B 正在会话里时不累计未读",
    (await conversationRow(pageB, "林一").first().locator(".unread-badge").count()) === 0,
  );
  check(
    "A 侧会话列表预览变成 [拍一拍]",
    ((await conversationRow(pageA, "苏晚").first().textContent()) ?? "").includes(POKE_PREVIEW_TEXT),
  );
  await wait(700);
  check("等待 WS/HTTP 双写到齐后仍只有一条", (await pageA.locator(POKE_SEL).count()) === basePokes + 1);
  await shot(pageA, "v-desktop-a-poke-message.png");
  await shot(pageB, "v-desktop-b-toast.png");
});

/* ── A2. 双击聊天头部头像（需等服务端 2s 冷却） ── */
await step("A2 双击聊天头部头像：同样生效、只一条", async () => {
  await wait(2200);
  const before = pageA.__pokeRequests;
  const header = pageA.locator('.chat-head .avatar[data-poke="true"]').first();
  await header.dblclick();
  await wait(80);
  check("聊天头部头像双击出现 avatar-poked", await header.evaluate((element) => element.classList.contains("avatar-poked")));
  await wait(120);
  check("第二次拍一拍只发一次请求", pageA.__pokeRequests === before + 1, `requests=${pageA.__pokeRequests}`);
  check("A 侧出现第二条拍一拍", await waitPokeCount(pageA, basePokes + 2));
  check("B 侧也收到第二条", await waitPokeCount(pageB, basePokes + 2));
  check(
    "双击聊天头部头像不打开预览",
    (await pageA.locator(PREVIEW_SEL).count()) === 0,
  );
  check(
    "两条文案都正确",
    ((await pageA.locator(POKE_SEL).last().textContent()) ?? "").trim() === formatPokeText("林一", "苏晚"),
  );
});

/* ── A3. 单击延迟预览 / 键盘 Enter ── */
await step("A3 单击头像：窗口内不拍、约 450ms 后打开预览；Enter 立即预览且不拍", async () => {
  const before = pageA.__pokeRequests;
  const avatar = pageA.locator('.message-row.other .avatar[data-poke="true"]').last();
  await avatar.click();
  const early = await previewAppearsWithin(pageA, 120);
  check("单击 120ms 内预览还没打开（450ms 双击窗口生效）", early === false);
  const opened = await previewAppearsWithin(pageA, 2500);
  check("单击约 450ms 后仍打开头像预览", opened);
  check("单击预览不产生拍一拍请求", pageA.__pokeRequests === before, `requests=${pageA.__pokeRequests}`);
  await shot(pageA, "v-desktop-single-click-preview.png");
  await closePreview(pageA);
  check("Esc 可关闭头像预览", (await pageA.locator(PREVIEW_SEL).count()) === 0);

  const started = Date.now();
  await pageA.locator('.chat-head .avatar[data-poke="true"]').first().focus();
  await pageA.keyboard.press("Enter");
  const enterOpened = await previewAppearsWithin(pageA, 1200);
  check(
    "键盘 Enter 立即打开预览（不走 450ms 延迟、不拍一拍）",
    enterOpened && Date.now() - started < 300 && pageA.__pokeRequests === before,
    `elapsed=${Date.now() - started}ms requests=${pageA.__pokeRequests}`,
  );
  await closePreview(pageA);
});

/* ── A4. 自己的头像 / 群聊 / AI / 文件传输助手不可拍 ── */
await step("A4 不可拍头像：自己的 / 群聊 / AI / 文件传输助手（原行为不变）", async () => {
  // 自己的头像：没有 data-poke，双击仍是原来的「立即预览」。
  const ownAvatar = pageA.locator(".message-row.own .avatar").last();
  check("自己的消息头像没有拍一拍标记", (await pageA.locator('.message-row.own .avatar[data-poke="true"]').count()) === 0);
  const beforeOwn = pageA.__pokeRequests;
  await doubleDomClick(ownAvatar);
  const ownPreview = await previewAppearsWithin(pageA, 1500);
  check("双击自己的头像不产生拍一拍，仍是立即预览", ownPreview && pageA.__pokeRequests === beforeOwn);
  await closePreview(pageA);

  // 群聊（第二轮契约）：群头部是「群头像」不可拍；成员头像可拍（双击 = 拍该成员，
  // 由下方「第二轮：群聊拍一拍」专项块覆盖），单击仍是原来的约 450ms 延时预览。
  await openConversation(pageA, "周末小分队");
  check("群聊头部头像没有拍一拍标记", (await pageA.locator('.chat-head [data-poke="true"]').count()) === 0);
  const groupMemberAvatar = pageA.locator('.message-row.other .avatar[data-poke="true"]').first();
  check(
    "群聊成员消息头像可拍（第二轮契约 data-poke=true）",
    (await groupMemberAvatar.count()) === 1,
  );
  // 消息气泡旁 30px 头像按既有规则「不进 Tab 序列」，所以 title 一定有、aria-label 可能没有
  // （只有可 Tab 聚焦的头像才渲染 aria-label）；聊天头部 28px 头像由 Avatar 的 focusable 保留 aria-label。
  // 这里对消息头像断言 title，并允许 aria-label 缺省或在带时也包含提示。
  const memberAvatarTitle = (await groupMemberAvatar.getAttribute("title")) ?? "";
  const memberAvatarAria = await groupMemberAvatar.getAttribute("aria-label");
  check(
    "群聊成员头像 title 带「双击拍一拍」（不可 Tab 聚焦时 aria-label 允许缺省）",
    memberAvatarTitle.includes("双击拍一拍") &&
      (memberAvatarAria === null || memberAvatarAria.includes("双击拍一拍")),
    JSON.stringify({ memberAvatarTitle, memberAvatarAria }),
  );
  const groupHeader = pageA.locator(".chat-head .avatar").first();
  const groupStarted = Date.now();
  await groupHeader.click();
  const groupPreview = await previewAppearsWithin(pageA, 1500);
  check(
    "群聊（群头部）头像单击立即打开预览（原行为不变、无延迟）",
    groupPreview && Date.now() - groupStarted < 300,
    `elapsed=${Date.now() - groupStarted}ms`,
  );
  await closePreview(pageA);
  // 不再双击群成员头像：第二轮起那是「拍该成员」，专项块里覆盖，避免干扰第一轮单聊计数。
  // 旧功能抽查 2：群聊正常消息发送。
  await pageA.locator(".composer textarea").fill(`群聊回归探针 ${stamp}`);
  await pageA.locator(".composer textarea").press("Enter");
  const groupMessage = pageA.locator(".message-row.own", { hasText: `群聊回归探针 ${stamp}` }).last();
  const groupSent = await groupMessage.waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
  check("群聊正常发送文本消息", groupSent);
  check("群聊里没有拍一拍消息", (await pageA.locator(POKE_SEL).count()) === 0);

  // AI 助手。
  await pageA.locator(".conversation.ai-user").first().click();
  await pageA.waitForTimeout(1100);
  check("AI 助手会话没有可拍头像", (await pageA.locator('[data-poke="true"]').count()) === 0);
  const beforeAi = pageA.__pokeRequests;
  const aiAvatar = pageA.locator(".chat-head .ai-user-avatar").first();
  if (await aiAvatar.count()) {
    await aiAvatar.dblclick();
    await pageA.waitForTimeout(500);
  }
  check("双击 AI 助手头像不产生拍一拍", pageA.__pokeRequests === beforeAi);
  await closePreview(pageA);

  // 文件传输助手。
  await openConversation(pageA, "文件传输助手");
  check("文件传输助手没有可拍头像", (await pageA.locator('.chat-head [data-poke="true"]').count()) === 0);
  const beforeAssistant = pageA.__pokeRequests;
  const assistantAvatar = pageA.locator(".chat-head .assistant-avatar").first();
  if (await assistantAvatar.count()) {
    await assistantAvatar.dblclick();
    await pageA.waitForTimeout(500);
  }
  check("双击文件传输助手头像不产生拍一拍", pageA.__pokeRequests === beforeAssistant);
  await closePreview(pageA);
  await openConversation(pageA, "苏晚");
});

/* ── A5. 刷新后历史仍在 ── */
await step("A5 刷新页面后拍一拍历史仍在", async () => {
  await pageA.reload({ waitUntil: "domcontentloaded" });
  await pageA.waitForSelector(".app-shell", { timeout: 20000 });
  await pageA.waitForTimeout(1200);
  await openConversation(pageA, "苏晚");
  check("刷新 + 重新进入会话后拍一拍历史仍在", await waitPokeCount(pageA, basePokes + 2, 6000));
  const texts = await pageA.locator(POKE_SEL).evaluateAll((elements) =>
    elements.map((element) => (element.textContent ?? "").trim()),
  );
  check(
    "刷新后每条文案仍是「“林一” 拍了拍 “苏晚”」",
    texts.every((text) => text === formatPokeText("林一", "苏晚")),
    JSON.stringify(texts.slice(-3)),
  );

  // 文案口径：昵称取双方「当前展示名」（备注优先），历史消息跟着当前展示名走。
  const remark = await api("PATCH", `/api/conversations/${convLinSu.id}/remark`, {
    token: lin.token,
    body: { remark: "晚晚" },
  });
  if (noteHttp("设置好友备注", remark, [200])) {
    // 备注接口成功后 A 页面会收到 conversation:updated → 列表名即时更新；刷新一次更稳。
    await pageA.reload({ waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".app-shell", { timeout: 20000 });
    await pageA.waitForTimeout(1200);
    await openConversation(pageA, "晚晚");
    check("设置备注后聊天头部显示备注名", (await chatName(pageA)).includes("晚晚"), await chatName(pageA));
    check(
      "历史拍一拍文案跟着当前展示名（备注优先）",
      ((await pageA.locator(POKE_SEL).last().textContent()) ?? "").trim() === formatPokeText("林一", "晚晚"),
      (await pageA.locator(POKE_SEL).last().textContent()) ?? "",
    );
    const cleared = await api("PATCH", `/api/conversations/${convLinSu.id}/remark`, {
      token: lin.token,
      body: { remark: "" },
    });
    check("收尾：清除好友备注", cleared.status === 200, `status=${cleared.status}`);
    await pageA.reload({ waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".app-shell", { timeout: 20000 });
    await pageA.waitForTimeout(1200);
    await openConversation(pageA, "苏晚");
    check(
      "清除备注后文案恢复为「苏晚」",
      ((await pageA.locator(POKE_SEL).last().textContent()) ?? "").trim() === formatPokeText("林一", "苏晚"),
      (await pageA.locator(POKE_SEL).last().textContent()) ?? "",
    );
  }
});

/* ── A6. 连点 / 两次快速双击：不重复、不弹预览 ── */
await step("A6 连点 / 连续三次双击：不重复出消息、不弹预览、无异常", async () => {
  await wait(2100); // 服务端 2s 冷却
  const before = pageA.__pokeRequests;
  const beforeCount = await pokeCount(pageA);
  const avatar = pageA.locator('.chat-head .avatar[data-poke="true"]').first();
  // 用 DOM click 同步连点：避免 Playwright 逐次点击的 actionability 开销把「连点」拖成慢速单击。
  const burst = (count) =>
    avatar.evaluate((element, times) => {
      for (let index = 0; index < times; index += 1) element.click();
    }, count);

  // ① 连点 4 下（两次双击的节奏，同一帧内派发）。
  await burst(4);
  await pageA.waitForTimeout(900);
  check(
    "连点 4 下只发一次请求（1.2s 节流内后续点击被丢弃）",
    pageA.__pokeRequests === before + 1,
    `requests=${pageA.__pokeRequests}`,
  );
  check("连点 4 下只新增一条拍一拍", (await pokeCount(pageA)) === beforeCount + 1);
  check("连点 4 下不弹头像预览", (await pageA.locator(PREVIEW_SEL).count()) === 0);

  // ② 紧接着「双击三下」（3 次双击 / 6 次点击，同一帧内派发，全部在 1.2s 节流窗口内）。
  const afterBurstRequests = pageA.__pokeRequests;
  const afterBurstCount = await pokeCount(pageA);
  await burst(6);
  await pageA.waitForTimeout(800);
  check(
    "连续三次双击不重复发请求（1.2s 节流丢弃）",
    pageA.__pokeRequests === afterBurstRequests,
    `requests=${pageA.__pokeRequests}`,
  );
  check("连续三次双击不新增拍一拍", (await pokeCount(pageA)) === afterBurstCount);
  check("连续三次双击不弹头像预览", (await pageA.locator(PREVIEW_SEL).count()) === 0);
  await closePreview(pageA);
});

/* ── A7. 会话列表未读 + 置顶；同一会话里紧接冷却 429（故意触发，隔离页 C） ── */
await step("A7 B 不在会话时被拍：未读 +1 / 预览 [拍一拍] / 会话置顶；冷却 429 只弹服务端文案", async () => {
  // B 先在群里发一条消息，让群聊成为列表最新，便于验证「被拍后浮到最上面」。
  await openConversation(pageB, "周末小分队");
  await pageB.locator(".composer textarea").fill(`B 在群里说话 ${stamp}`);
  await pageB.locator(".composer textarea").press("Enter");
  await pageB.waitForTimeout(700);
  const linRow = conversationRow(pageB, "林一").first();
  const unreadBefore = (await linRow.locator(".unread-badge").count())
    ? Number(((await linRow.locator(".unread-badge").first().textContent()) ?? "0").trim())
    : 0;
  check("B 切走后「林一」会话未读为 0（基线）", unreadBefore === 0, `unread=${unreadBefore}`);

  // C 是林一的另一台设备：先拍一条（成功），1.3s 内再拍第二条（服务端 2s 冷却中 → 429）。
  await wait(2200);
  const beforeC = await pokeCount(pageC);
  const cHeader = pageC.locator('.chat-head .avatar[data-poke="true"]').first();
  const cRequestsBefore = pageC.__pokeRequests;
  await cHeader.dblclick();
  await pageC.waitForTimeout(400);
  check("C（林一另一台设备）拍成功：自身出现一条拍一拍", (await pokeCount(pageC)) === beforeC + 1);
  check("C 拍成功只发一次请求", pageC.__pokeRequests === cRequestsBefore + 1, `requests=${pageC.__pokeRequests}`);
  // 客户端 1.2s 节流按「上一次请求发起」计时；服务端 2s 冷却按 created_at。
  // 取第一次请求真正发出的时间作锚点，等到 1450ms：既过客户端节流，又离服务端冷却结束还有余量。
  const firstRequestAt = Math.max(...pageC.__pokeRequestTimes);
  const sinceRequest = Date.now() - firstRequestAt;
  if (sinceRequest < 1450) await pageC.waitForTimeout(1450 - sinceRequest);
  await cHeader.dblclick();
  const toastShown = await pageC
    .waitForFunction(
      () => (document.querySelector(".toast")?.textContent ?? "").includes("拍得太快啦"),
      null,
      { timeout: 5000 },
    )
    .then(() => true)
    .catch(() => false);
  const toastText = (await pageC.locator(".toast").count()) ? ((await pageC.locator(".toast").first().textContent()) ?? "") : "";
  check(
    "冷却中再次拍：轻提示服务端文案「拍得太快啦，歇一下再拍」",
    toastShown && toastText.includes(POKE_COOLDOWN_MESSAGE),
    toastText,
  );
  check("冷却请求确实发出（客户端 1.2s 节流已过）", pageC.__pokeRequests === cRequestsBefore + 2, `requests=${pageC.__pokeRequests}`);
  await pageC.waitForTimeout(600);
  check("429 之后 C 侧没有新增拍一拍消息", (await pokeCount(pageC)) === beforeC + 1);

  check("C 拍成功后 A 侧实时收到第四条", await waitPokeCount(pageA, basePokes + 4, 6000));

  const rowText = (await conversationRow(pageB, "林一").first().textContent()) ?? "";
  check("B 不在会话时：会话列表预览 [拍一拍]", rowText.includes(POKE_PREVIEW_TEXT), rowText);
  const badge = conversationRow(pageB, "林一").first().locator(".unread-badge").first();
  const unreadAfter = (await badge.count()) ? Number(((await badge.textContent()) ?? "0").trim()) : 0;
  check("B 不在会话时：未读 +1", unreadAfter === unreadBefore + 1, `unread=${unreadAfter}`);
  const names = await pageB
    .locator(".conversation .conversation-name")
    .evaluateAll((elements) => elements.map((element) => (element.textContent ?? "").trim()));
  const linIndex = names.findIndex((name) => name.includes("林一"));
  const groupIndex = names.findIndex((name) => name.includes("周末小分队"));
  check(
    "B 不在会话时：被拍的「林一」会话浮到最上面（群聊之上）",
    linIndex >= 0 && groupIndex >= 0 && linIndex < groupIndex,
    names.join(" | "),
  );
  const toastStill = (await pageB.locator(".toast").count()) ? ((await pageB.locator(".toast").first().textContent()) ?? "") : "";
  check("B 不在会话时不弹「拍了拍你」轻提示", !toastStill.includes("拍了拍你"), toastStill);
  await shot(pageB, "v-unread-list.png");

  // B 回到会话：未读清零、历史里有四条新拍一拍。
  await openConversation(pageB, "林一");
  await pageB.waitForTimeout(900);
  check(
    "B 回到会话后未读清零",
    (await conversationRow(pageB, "林一").first().locator(".unread-badge").count()) === 0,
  );
  check("B 回到会话后历史里有四条新拍一拍", await waitPokeCount(pageB, basePokes + 4, 6000));
});

/* ══════════════════════════════════════════════════════════════════════════
   B. 手机 390×844 触屏
   ══════════════════════════════════════════════════════════════════════════ */
await step("B1 手机 390×844 hasTouch：连续 tap 双击生效、无横向溢出", async () => {
  const mobile = await openSession(browser, chen, "D", { mobile: true });
  const pageD = mobile.page;
  await openConversation(pageD, "林一");
  check("手机端打开陈默 ↔ 林一单聊", (await chatName(pageD)).includes("林一"), await chatName(pageD));
  const before = await pokeCount(pageD);
  const header = pageD.locator('.chat-head .avatar[data-poke="true"]').first();
  check("手机端聊天头部好友头像可拍", (await header.count()) === 1);
  await header.tap();
  await pageD.waitForTimeout(70);
  await header.tap();
  await pageD.waitForTimeout(150);
  check(
    "手机连续 tap 出现 avatar-poked",
    await header.evaluate((element) => element.classList.contains("avatar-poked")),
  );
  check("手机触屏双击只发一次请求", pageD.__pokeRequests === 1, `requests=${pageD.__pokeRequests}`);
  check("手机触屏双击出现一条拍一拍", await waitPokeCount(pageD, before + 1));
  check(
    "手机端拍一拍文案是「“陈默” 拍了拍 “林一”」",
    ((await pageD.locator(POKE_SEL).last().textContent()) ?? "").trim() === formatPokeText("陈默", "林一"),
    (await pageD.locator(POKE_SEL).last().textContent()) ?? "",
  );
  const overflow = await pageD.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("手机 390 宽无横向溢出", overflow <= 1, `overflow=${overflow}px`);
  await shot(pageD, "v-mobile-poke.png");
  await mobile.context.close();
});

/* ══════════════════════════════════════════════════════════════════════════
   C. prefers-reduced-motion
   ══════════════════════════════════════════════════════════════════════════ */
await step("C1 prefers-reduced-motion：不抖但消息正常", async () => {
  await wait(2200); // 距 C 页面最后一次成功拍（A7）> 2s
  const reduced = await openSession(browser, lin, "E", { reducedMotion: true });
  const pageE = reduced.page;
  await openConversation(pageE, "苏晚");
  const before = await pokeCount(pageE);
  const header = pageE.locator('.chat-head .avatar[data-poke="true"]').first();
  await header.dblclick();
  const reducedState = await header.evaluate((element) => ({
    poked: element.classList.contains("avatar-poked"),
    animationName: window.getComputedStyle(element).animationName,
  }));
  check(
    "减动效：avatar-poked 存在但动画被关闭（不抖动）",
    reducedState.poked && reducedState.animationName === "none",
    JSON.stringify(reducedState),
  );
  check("减动效：拍一拍消息仍然出现", await waitPokeCount(pageE, before + 1));
  const messageAnimation = await pageE
    .locator(POKE_SEL)
    .last()
    .evaluate((element) => window.getComputedStyle(element).animationName);
  check("减动效：消息入场动画也被关闭", messageAnimation === "none", `animationName=${messageAnimation}`);
  await shot(pageE, "v-reduced-motion.png");
  await reduced.context.close();
});

/* ══════════════════════════════════════════════════════════════════════════
   D. 深色模式
   ══════════════════════════════════════════════════════════════════════════ */
await step("D1 深色模式：拍一拍文案可读", async () => {
  const dark = await openSession(browser, lin, "F", { dark: true });
  const pageF = dark.page;
  await openConversation(pageF, "苏晚");
  const appearance = await pageF.evaluate(() => document.documentElement.getAttribute("data-resolved-appearance"));
  check("深色模式生效（data-resolved-appearance=dark）", appearance === "dark", `appearance=${appearance}`);
  const count = await pokeCount(pageF);
  check("深色模式历史里拍一拍渲染出来", count >= basePokes + 5, `count=${count}`);
  const color = await pageF
    .locator(POKE_SEL)
    .last()
    .evaluate((element) => window.getComputedStyle(element).color);
  check("深色下拍一拍文案颜色可读", Boolean(color) && color !== "rgba(0, 0, 0, 0)", color);
  await shot(pageF, "v-dark-poke.png");
  await dark.context.close();
});

/* ══════════════════════════════════════════════════════════════════════════
   H. 自定义拍一拍内容（微信式「朋友拍了拍我的____」）
   ══════════════════════════════════════════════════════════════════════════ */

/** 打开「账号与设置」弹窗（SettingsModal）。 */
async function openSettingsModal(page) {
  const opener = page.locator('[aria-label="打开账号与设置"]').first();
  await opener.scrollIntoViewIfNeeded().catch(() => undefined);
  await opener.click();
  await page.waitForSelector(".modal-card", { timeout: 8000 });
  await page.waitForTimeout(500);
}

/** 关掉设置弹窗（Modal 的 × 按钮）。 */
async function closeSettingsModal(page) {
  const close = page.locator('.modal-card .icon-btn[aria-label="关闭"]').first();
  if (await close.count()) await close.click();
  await page.waitForTimeout(400);
}

/** 等到「最后一条拍一拍」文案包含某段文字；返回最终文案。 */
async function waitPokeText(page, needle, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const text = ((await page.locator(POKE_SEL).last().textContent()) ?? "").trim();
    if (text.includes(needle)) return text;
    await wait(120);
  }
  return "";
}

await wait(2200); // 服务端冷却：距 E 段最后一次拍一拍 > 2s

await step("H1 设置页给苏晚设置自定义内容「小肩膀」并保存", async () => {
  await openSettingsModal(pageB);
  const section = pageB.locator('[data-testid="settings-poke"]');
  check("设置页存在「拍一拍」分组", (await section.count()) === 1);
  await section.scrollIntoViewIfNeeded();
  await pageB.locator('[data-testid="settings-poke-toggle"]').click();
  const input = pageB.locator('[data-testid="poke-suffix-input"]');
  await input.waitFor({ timeout: 3000 });
  check("设置页输入框里有「被拍时显示」字段", Boolean(await input.getAttribute("placeholder")), await input.getAttribute("placeholder"));
  await input.fill("小肩膀");
  const preview = ((await pageB.locator('[data-testid="poke-suffix-preview"]').textContent()) ?? "").trim();
  check("输入时实时预览带自定义内容", preview.includes("拍了拍你的小肩膀"), preview);
  await pageB.locator('[data-testid="poke-suffix-save"]').click();
  await pageB.waitForTimeout(700);
  const meAfter = await api("GET", "/api/me", { token: su.token });
  check("保存后 /api/me 回显 pokeSuffix = 小肩膀", meAfter.data?.user?.pokeSuffix === "小肩膀", String(meAfter.data?.user?.pokeSuffix));
  await shot(pageB, "h-settings-poke.png");
  await closeSettingsModal(pageB);

  // 重新加载应用，让 me 状态拿到新后缀，再打开设置确认配置回显。
  await pageB.reload({ waitUntil: "domcontentloaded" });
  await pageB.waitForSelector(".app-shell", { timeout: 20000 });
  await pageB.waitForTimeout(1200);
  await openConversation(pageB, "林一");
  await openSettingsModal(pageB);
  const rowText = ((await pageB.locator('[data-testid="settings-poke"]').textContent()) ?? "").trim();
  check("重新加载后设置页显示已保存的自定义内容", rowText.includes("拍了拍你的小肩膀"), rowText);
  await closeSettingsModal(pageB);
});

await step("H2 A 拍 B：双方聊天显示「…的小肩膀」，B 收到「拍了拍你的小肩膀」轻提示", async () => {
  await openConversation(pageA, "苏晚");
  await wait(2200); // 距 H1 前可能存在的拍 > 2s
  const pokeResult = await api("POST", `/api/conversations/${encodeURIComponent(convLinSu.id)}/pokes`, { token: lin.token });
  check("带自定义内容的拍一拍请求 200", pokeResult.status === 200, `status=${pokeResult.status}`);
  const content = parsePokeMessageContent(String(pokeResult.data?.message?.content ?? ""));
  check("消息正文快照 toSuffix = 小肩膀", content?.toSuffix === "小肩膀", JSON.stringify(content));
  const expected = formatPokeText(lin.user.name, su.user.name, "小肩膀");
  const textA = await waitPokeText(pageA, "的小肩膀");
  check("A 侧聊天显示自定义文案", textA === expected, textA);
  await openConversation(pageB, "林一");
  const textB = await waitPokeText(pageB, "的小肩膀");
  check("B 侧实时收到同一条自定义文案", textB === expected, textB);
  check("B 被拍：轻提示「拍了拍你的小肩膀」", await waitForToast(pageB, "拍了拍你的小肩膀"), await readToastText(pageB));
  await shot(pageA, "h-desktop-suffix-a.png");
  await shot(pageB, "h-desktop-suffix-b.png");
});

await step("H3 改后缀为「小脑袋」：历史仍是「小肩膀」，新拍一拍用新后缀", async () => {
  const changed = await api("PATCH", "/api/me/poke-suffix", { token: su.token, body: { suffix: "小脑袋" } });
  check("修改后缀接口 200", changed.status === 200, `status=${changed.status}`);
  await wait(2200);
  const pokeResult = await api("POST", `/api/conversations/${encodeURIComponent(convLinSu.id)}/pokes`, { token: lin.token });
  const content = parsePokeMessageContent(String(pokeResult.data?.message?.content ?? ""));
  check("新拍一拍快照 toSuffix = 小脑袋", content?.toSuffix === "小脑袋", JSON.stringify(content));
  await openConversation(pageA, "苏晚");
  const newest = await waitPokeText(pageA, "的小脑袋");
  check("A 侧最新一条拍一拍显示新后缀", newest === formatPokeText(lin.user.name, su.user.name, "小脑袋"), newest);
  check(
    "历史里仍保留旧的「…的小肩膀」（快照不随后缀变化）",
    (await pageA.locator(POKE_SEL).filter({ hasText: "的小肩膀" }).count()) >= 1,
  );
  await shot(pageA, "h-desktop-suffix-history.png");
});

await step("H4 恢复默认 + 超长后缀拒绝：拍一拍回到「拍了拍 苏晚」", async () => {
  const tooLong = await api("PATCH", "/api/me/poke-suffix", {
    token: su.token,
    body: { suffix: "字".repeat(20) },
  });
  check("超过 16 个字的自定义内容被拒绝（400）", tooLong.status === 400, `status=${tooLong.status}`);
  const cleared = await api("PATCH", "/api/me/poke-suffix", { token: su.token, body: { suffix: "" } });
  check("恢复默认接口 200 且 pokeSuffix 为空", cleared.status === 200 && cleared.data?.user?.pokeSuffix === "", JSON.stringify(cleared.data?.user?.pokeSuffix));
  await wait(2200);
  const pokeResult = await api("POST", `/api/conversations/${encodeURIComponent(convLinSu.id)}/pokes`, { token: lin.token });
  const content = parsePokeMessageContent(String(pokeResult.data?.message?.content ?? ""));
  check("恢复默认后拍一拍正文没有 toSuffix", content?.toSuffix === undefined, JSON.stringify(content));
  await openConversation(pageA, "苏晚");
  const defaultText = await waitPokeText(pageA, "拍了拍");
  check("A 侧回到默认文案", defaultText === formatPokeText(lin.user.name, su.user.name), defaultText);
});


/* ── 浏览器阶段结束：拆分错误、关闭浏览器 ── */
await browser.close();
const buckets = splitBrowserErrors();
const A_errors = [...buckets.A, ...buckets.B];
const C_errors = buckets.C.filter(
  (entry) => !(entry.kind === "console.error" && /429/.test(entry.text)),
);
check("[错误统计] A/B 桌面全程 pageerror / console.error / 5xx = 0", A_errors.length === 0, JSON.stringify(A_errors.slice(0, 5)));
check(
  "[错误统计] 冷却 429 隔离页：除故意触发的 429 资源日志外 pageerror / console.error / 5xx = 0",
  C_errors.length === 0,
  JSON.stringify(C_errors.slice(0, 5)),
);
check("[错误统计] 手机端 pageerror / console.error / 5xx = 0", buckets.D.length === 0, JSON.stringify(buckets.D.slice(0, 5)));
check("[错误统计] 减动效页 pageerror / console.error / 5xx = 0", buckets.E.length === 0, JSON.stringify(buckets.E.slice(0, 5)));
check("[错误统计] 深色页 pageerror / console.error / 5xx = 0", buckets.F.length === 0, JSON.stringify(buckets.F.slice(0, 5)));

/* ══════════════════════════════════════════════════════════════════════════
   G. 第二轮：群聊拍一拍（自建三人群：林一 / 苏晚 / 陈默）
   ══════════════════════════════════════════════════════════════════════════ */
const groupStamp = Date.now();
const groupName = `拍一拍验证群 ${groupStamp}`;
const gMsgA = `A 的群消息 ${groupStamp}`;
const gMsgB = `B 的群消息 ${groupStamp}`;
const gMsgC = `C 的群消息 ${groupStamp}`;
let groupConversation = null;

await step("G0 自建三人群 + 三人各发一条消息（产生群成员头像）", async () => {
  const created = await api("POST", "/api/groups", {
    token: lin.token,
    body: { name: groupName, memberIds: [su.user.id, chen.user.id] },
  });
  if (!noteHttp("创建三人群", created, [200])) throw new Error(`建群失败：${JSON.stringify(created.data)}`);
  groupConversation = created.data?.conversation;
  check(
    "三人群创建成功（林一/苏晚/陈默 3 名成员）",
    Boolean(groupConversation?.id) && (groupConversation?.members?.length ?? 0) === 3,
    JSON.stringify(groupConversation?.members?.map((member) => member.name)),
  );
  const groupId = groupConversation.id;
  for (const [session, content, tag] of [
    [lin, gMsgA, "lin"],
    [su, gMsgB, "su"],
    [chen, gMsgC, "chen"],
  ]) {
    const sent = await api("POST", `/api/conversations/${groupId}/messages`, {
      token: session.token,
      body: { content, clientMsgId: `pokev_group_${tag}_${groupStamp}` },
    });
    check(`群消息已发送（${tag} 的消息）`, sent.status === 200, `status=${sent.status}`);
  }
  // 注意：不要在这里往「林一 ↔ 苏晚」单聊里补普通消息——E3 的恋爱报告总句数基线在 A 段开头
  // 就取好了，多一条普通文本会让「拍一拍不算一句话」的断言被无关消息污染（G3 切到 B 的单聊
  // 只用于「离开群聊」，用现成会话即可，不需要新消息）。
});

const groupBrowser = await chromium.launch({ headless: true });
const sessionGA = await openSession(groupBrowser, lin, "GA");
const sessionGB = await openSession(groupBrowser, su, "GB");
const sessionGC = await openSession(groupBrowser, chen, "GC");
const pageGA = sessionGA.page;
const pageGB = sessionGB.page;
const pageGC = sessionGC.page;

await step("G1 三端打开群聊：成员头像可拍、群头部群头像不可拍", async () => {
  for (const page of [pageGA, pageGB, pageGC]) await openConversation(page, groupName);
  check(
    "三端都进入群聊视图（.chat.is-group）",
    (await pageGA.locator(".chat.is-group").count()) === 1 &&
      (await pageGB.locator(".chat.is-group").count()) === 1 &&
      (await pageGC.locator(".chat.is-group").count()) === 1,
  );
  check(
    "A 侧群成员头像可拍（他人消息 ≥2、自己的消息 ≥1）",
    (await pageGA.locator('.message-row.other .avatar[data-poke="true"]').count()) >= 2 &&
      (await pageGA.locator('.message-row.own .avatar[data-poke="true"]').count()) >= 1,
  );
  check(
    "群头部群头像不可拍（无 data-poke）",
    (await pageGA.locator('.chat-head [data-poke="true"]').count()) === 0,
  );
});

const groupBase = {
  A: await pokeCount(pageGA),
  B: await pokeCount(pageGB),
  C: await pokeCount(pageGC),
};
check("基线：三端群聊历史里的拍一拍条数一致", groupBase.A === groupBase.B && groupBase.B === groupBase.C, JSON.stringify(groupBase));

/* ── G2. A 双击 B 的消息头像 ── */
await step("G2 A 双击 B 的消息头像：三端同一句 / B 加粗+轻提示+震动 / 旁观者安静 / 各只多一条", async () => {
  const bAvatar = messageAvatar(pageGA, false, gMsgB);
  check("A 侧按消息定位到 B 的头像", (await bAvatar.count()) === 1);
  const requestsBefore = pageGA.__pokeRequests;
  await bAvatar.dblclick();
  const shake = await bAvatar.evaluate((element) => ({
    poked: element.classList.contains("avatar-poked"),
    transform: window.getComputedStyle(element).transform,
  }));
  check("A 双击群成员头像出现 avatar-poked 抖动", shake.poked, JSON.stringify(shake));
  check("A 抖动动画在位移（transform ≠ none）", shake.transform !== "none", shake.transform);
  await shot(pageGA, "v-group-shake.png");
  await wait(400);
  check("A 一次双击只发一次请求", pageGA.__pokeRequests === requestsBefore + 1, `requests=${pageGA.__pokeRequests}`);
  check("A 侧群聊出现一条拍一拍", await waitPokeCount(pageGA, groupBase.A + 1));
  check("B 侧实时收到同一条", await waitPokeCount(pageGB, groupBase.B + 1));
  check("C（旁观者）实时收到同一条", await waitPokeCount(pageGC, groupBase.C + 1));

  const expected = formatPokeText("林一", "苏晚");
  const aState = await lastPokeState(pageGA);
  check(
    "A（拍人者）看到「“林一” 拍了拍 “苏晚”」正常灰字",
    aState.text === expected && !aState.className.includes("is-for-me") && Number(aState.fontWeight) < 600,
    JSON.stringify(aState),
  );
  const bState = await lastPokeState(pageGB);
  check("B（被拍者）看到同一句且加粗（.is-for-me）", bState.text === expected && bState.className.includes("is-for-me"), JSON.stringify(bState));
  check("B 被拍那行 computed font-weight ≥ 600", Number(bState.fontWeight) >= 600, bState.fontWeight);
  const cState = await lastPokeState(pageGC);
  check(
    "C（旁观者）看到同一句、正常灰字不加粗",
    cState.text === expected && !cState.className.includes("is-for-me") && Number(cState.fontWeight) < 600,
    JSON.stringify(cState),
  );

  const bToastShown = await waitForToast(pageGB, "“林一” 拍了拍你");
  check("B 被拍：轻提示「“林一” 拍了拍你」", bToastShown, await readToastText(pageGB));
  const vibB = await pageGB.evaluate(() => window.__pokeVibrations ?? []);
  check("B 被拍：navigator.vibrate([15,30,15])", JSON.stringify(vibB) === "[[15,30,15]]", JSON.stringify(vibB));
  check("A（拍人者）不震动", (await pageGA.evaluate(() => (window.__pokeVibrations ?? []).length)) === 0);
  check("C（旁观者）不震动", (await pageGC.evaluate(() => (window.__pokeVibrations ?? []).length)) === 0);
  check("C 旁观者不弹「拍了拍你」轻提示", !(await readToastText(pageGC)).includes("拍了拍你"), await readToastText(pageGC));
  check(
    "B 正在群聊里被拍：群未读不累计",
    (await conversationRow(pageGB, groupName).first().locator(".unread-badge").count()) === 0,
  );
  check(
    "C 旁观者群未读不变",
    (await conversationRow(pageGC, groupName).first().locator(".unread-badge").count()) === 0,
  );
  check(
    "A 侧群会话列表预览 [拍一拍]",
    ((await conversationRow(pageGA, groupName).first().textContent()) ?? "").includes(POKE_PREVIEW_TEXT),
  );
  await wait(700);
  check(
    "A/B/C 三端都只有一条新拍一拍（WS+HTTP 去重）",
    (await pokeCount(pageGA)) === groupBase.A + 1 &&
      (await pokeCount(pageGB)) === groupBase.B + 1 &&
      (await pokeCount(pageGC)) === groupBase.C + 1,
  );
  await shot(pageGA, "v-group-a-observer.png");
  await shot(pageGB, "v-group-b-for-me.png");
});

/* ── G3. A 双击自己的消息头像（拍自己） ── */
await step("G3 A 双击自己的消息头像：拍自己「自己」/ 自己那行加粗 / 旁观者未读不变 / 刷新仍在", async () => {
  await wait(2200);
  // B、C 离开群聊：用来验证「拍自己时旁观者未读不变」。
  await openConversation(pageGB, "林一");
  await openConversation(pageGC, "林一");
  await openConversation(pageGA, groupName);
  const requestsBefore = pageGA.__pokeRequests;
  const countBefore = await pokeCount(pageGA);
  const ownAvatar = messageAvatar(pageGA, true, gMsgA);
  check("A 侧按消息定位到自己的头像", (await ownAvatar.count()) === 1);
  await ownAvatar.dblclick();
  await wait(400);
  check("A 拍自己只发一次请求", pageGA.__pokeRequests === requestsBefore + 1, `requests=${pageGA.__pokeRequests}`);
  check("A 侧出现拍自己那条", await waitPokeCount(pageGA, countBefore + 1));
  const selfState = await lastPokeState(pageGA);
  check(
    "拍自己文案 = 「“林一” 拍了拍 自己」（自己不带引号）",
    selfState.text === `“林一” 拍了拍 ${POKE_SELF_LABEL}`,
    selfState.text,
  );
  check("A 拍自己时自己也是被拍者 → 那行加粗", selfState.className.includes("is-for-me"), selfState.className);
  check("A 拍自己那行 computed font-weight ≥ 600", Number(selfState.fontWeight) >= 600, selfState.fontWeight);
  check("A 拍自己不震动", (await pageGA.evaluate(() => (window.__pokeVibrations ?? []).length)) === 0);
  check("A 拍自己不弹「拍了拍你」轻提示", !(await readToastText(pageGA)).includes("拍了拍你"), await readToastText(pageGA));
  check(
    "B（离开群聊的旁观者）群未读不变",
    (await conversationRow(pageGB, groupName).first().locator(".unread-badge").count()) === 0,
  );
  check(
    "C（在单聊的旁观者）群未读不变",
    (await conversationRow(pageGC, groupName).first().locator(".unread-badge").count()) === 0,
  );

  // 刷新后历史仍在（群聊拍自己那条也能落库/历史可见）。
  await pageGA.reload({ waitUntil: "domcontentloaded" });
  await pageGA.waitForSelector(".app-shell", { timeout: 20000 });
  await pageGA.waitForTimeout(1200);
  await openConversation(pageGA, groupName);
  check("刷新 + 重新进入群聊后拍自己历史仍在", await waitPokeCount(pageGA, countBefore + 1, 6000));
  const persisted = await lastPokeState(pageGA);
  check("刷新后最后一条仍是拍自己文案", persisted.text === `“林一” 拍了拍 ${POKE_SELF_LABEL}`, persisted.text);
  await shot(pageGA, "v-group-self-poke.png");
});

/* ── G4. B 不在群聊时被拍：预览 / 未读 +1 / 旁观者未读 0 ── */
await step("G4 B 不在群聊时被拍：群预览 [拍一拍] / 未读 +1 / 旁观者 C 未读 0", async () => {
  // B/C 还在单聊（G3 切走），A 在群聊。
  await openConversation(pageGA, groupName);
  await wait(2200);
  const countBeforeA = await pokeCount(pageGA);
  const requestsBefore = pageGA.__pokeRequests;
  const bRowBefore = conversationRow(pageGB, groupName).first();
  const bBadgeBefore = (await bRowBefore.locator(".unread-badge").count())
    ? Number(((await bRowBefore.locator(".unread-badge").first().textContent()) ?? "0").trim())
    : 0;
  await messageAvatar(pageGA, false, gMsgB).dblclick();
  await wait(1200);
  check("A 再次拍 B 请求成功", pageGA.__pokeRequests === requestsBefore + 1);
  check("A 端出现第四条群拍一拍", await waitPokeCount(pageGA, countBeforeA + 1));

  const bRow = conversationRow(pageGB, groupName).first();
  const bRowText = (await bRow.textContent()) ?? "";
  check("B 不在群聊被拍：群会话预览 [拍一拍]", bRowText.includes(POKE_PREVIEW_TEXT), bRowText);
  const bBadge = bRow.locator(".unread-badge").first();
  const bBadgeAfter = (await bBadge.count()) ? Number(((await bBadge.textContent()) ?? "0").trim()) : 0;
  check("B 不在群聊被拍：群未读 +1", bBadgeAfter === bBadgeBefore + 1, `${bBadgeBefore} -> ${bBadgeAfter}`);
  check("B 不在群聊被拍：不弹「拍了拍你」轻提示", !(await readToastText(pageGB)).includes("拍了拍你"), await readToastText(pageGB));
  check(
    "C 旁观者群未读仍为 0",
    (await conversationRow(pageGC, groupName).first().locator(".unread-badge").count()) === 0,
  );
  await shot(pageGB, "v-group-unread.png");

  // B / C 回到群聊：未读清零，历史里能看到三条新拍一拍（G2 + G3 + G4）。
  await openConversation(pageGB, groupName);
  await openConversation(pageGC, groupName);
  await wait(600);
  check(
    "B 回到群聊：未读清零 + 历史里三条新拍一拍都在",
    (await conversationRow(pageGB, groupName).first().locator(".unread-badge").count()) === 0 &&
      (await pokeCount(pageGB)) === groupBase.B + 3,
  );
  check(
    "C 回到群聊：旁观者历史里也有三条、未读 0",
    (await pokeCount(pageGC)) === groupBase.C + 3 &&
      (await conversationRow(pageGC, groupName).first().locator(".unread-badge").count()) === 0,
  );
});

/* ── G5. 群头部群头像 / 群成员头像单双击手势 ── */
await step("G5 群头部群头像双击不拍；群成员头像单击 120ms 未开、约 300ms 打开预览", async () => {
  await openConversation(pageGA, groupName);
  const requestsBeforeHeader = pageGA.__pokeRequests;
  await doubleDomClick(pageGA.locator(".chat-head .avatar").first());
  await pageGA.waitForTimeout(600);
  check(
    "双击群头部群头像不产生拍一拍",
    pageGA.__pokeRequests === requestsBeforeHeader,
    `requests=${pageGA.__pokeRequests}`,
  );
  await closePreview(pageGA);

  const requestsBeforePreview = pageGA.__pokeRequests;
  const memberAvatar = messageAvatar(pageGA, false, gMsgB);
  await memberAvatar.click();
  await wait(120);
  check(
    "群聊里单击成员头像 120ms 时预览还没打开（450ms 双击窗口）",
    (await pageGA.locator(PREVIEW_SEL).count()) === 0,
  );
  const previewOpened = await previewAppearsWithin(pageGA, 2500);
  check(
    "群聊里单击成员头像约 450ms 后仍打开头像预览",
    previewOpened && pageGA.__pokeRequests === requestsBeforePreview,
  );
  await closePreview(pageGA);
  check("双击群头像/单击成员头像都没有产生拍一拍", pageGA.__pokeRequests === requestsBeforeHeader, `requests=${pageGA.__pokeRequests}`);
});

/* ── G6. 手机 390×844 群聊触屏双击 ── */
await step("G6 手机 390×844 群聊触屏双击生效、无横向溢出", async () => {
  const mobile = await openSession(groupBrowser, chen, "GD", { mobile: true });
  await openConversation(mobile.page, groupName);
  const before = await pokeCount(mobile.page);
  const avatar = messageAvatar(mobile.page, false, gMsgA);
  await avatar.tap();
  await mobile.page.waitForTimeout(70);
  await avatar.tap();
  await mobile.page.waitForTimeout(150);
  check(
    "手机群聊连续 tap 双击出现 avatar-poked",
    await avatar.evaluate((element) => element.classList.contains("avatar-poked")),
  );
  check("手机群聊双击只发一次请求", mobile.page.__pokeRequests === 1, `requests=${mobile.page.__pokeRequests}`);
  check("手机群聊双击出现一条拍一拍", await waitPokeCount(mobile.page, before + 1));
  const mobileState = await lastPokeState(mobile.page);
  check(
    "手机群聊拍一拍文案 = 「“陈默” 拍了拍 “林一”」（旁观者视角正常灰字）",
    mobileState.text === formatPokeText("陈默", "林一") && !mobileState.className.includes("is-for-me"),
    JSON.stringify(mobileState),
  );
  const overflow = await mobile.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("手机 390 宽无横向溢出", overflow <= 1, `overflow=${overflow}px`);
  await shot(mobile.page, "v-group-mobile.png");
  await mobile.context.close();
});

/* ── G7. prefers-reduced-motion（群聊） ── */
await step("G7 prefers-reduced-motion：群聊拍一拍不抖动但消息正常", async () => {
  await wait(2200); // 陈默上一条群拍（G6）冷却
  const reduced = await openSession(groupBrowser, chen, "GE", { reducedMotion: true });
  await openConversation(reduced.page, groupName);
  const before = await pokeCount(reduced.page);
  const avatar = messageAvatar(reduced.page, false, gMsgB);
  await avatar.dblclick();
  const state = await avatar.evaluate((element) => ({
    poked: element.classList.contains("avatar-poked"),
    animationName: window.getComputedStyle(element).animationName,
  }));
  check(
    "减动效：群聊 avatar-poked 存在但动画被关闭（不抖动）",
    state.poked && state.animationName === "none",
    JSON.stringify(state),
  );
  check("减动效：群聊拍一拍消息仍然出现", await waitPokeCount(reduced.page, before + 1));
  const messageAnimation = await reduced.page
    .locator(POKE_SEL)
    .last()
    .evaluate((element) => window.getComputedStyle(element).animationName);
  check("减动效：群聊消息入场动画也被关闭", messageAnimation === "none", messageAnimation);
  await shot(reduced.page, "v-group-reduced.png");
  await reduced.context.close();
});

/* ── G8. 深色模式（群聊，被拍我加粗可读） ── */
await step("G8 深色模式群聊：被拍我加粗且可读", async () => {
  const dark = await openSession(groupBrowser, su, "GF", { dark: true });
  await openConversation(dark.page, groupName);
  const appearance = await dark.page.evaluate(() =>
    document.documentElement.getAttribute("data-resolved-appearance"),
  );
  check("深色模式生效（data-resolved-appearance=dark）", appearance === "dark", `appearance=${appearance}`);
  const forMe = dark.page.locator(`${POKE_SEL}.is-for-me`);
  check("深色群聊里「被拍我」那行存在", (await forMe.count()) >= 1, `count=${await forMe.count()}`);
  const darkState = await forMe.last().evaluate((element) => ({
    fontWeight: window.getComputedStyle(element).fontWeight,
    color: window.getComputedStyle(element).color,
  }));
  check(
    "深色下「被拍我」加粗且颜色可读",
    Number(darkState.fontWeight) >= 600 && Boolean(darkState.color) && darkState.color !== "rgba(0, 0, 0, 0)",
    JSON.stringify(darkState),
  );
  await shot(dark.page, "v-group-dark.png");
  await dark.context.close();
});

await groupBrowser.close();
const groupErrors = browserErrors.filter((entry) => entry.label.startsWith("G"));
check(
  "[错误统计] 群聊三端 + 手机 + 减动效 + 深色 pageerror / console.error / 5xx = 0",
  groupErrors.length === 0,
  JSON.stringify(groupErrors.slice(0, 5)),
);

/* ── G9. 群聊服务端对抗（HTTP 直调 + WS / 未读 / 历史旁证） ── */
await step("G9 群聊 API 对抗：缺 target / 非成员 target / 拍自己 / 非成员 404 / 单聊兼容", async () => {
  const groupId = groupConversation?.id;
  if (!groupId) throw new Error("群聊未创建");
  await wait(2100); // 冷却（林一上一条成功拍 = G4）

  const missing = await api("POST", `/api/conversations/${groupId}/pokes`, { token: lin.token });
  if (noteHttp("群聊缺 toUserId", missing, [400])) {
    check("群聊缺 toUserId 400 文案 = 请说明要拍谁", missing.data?.error === POKE_TARGET_REQUIRED_MESSAGE, String(missing.data?.error));
  }
  const notMember = await api("POST", `/api/conversations/${groupId}/pokes`, {
    token: lin.token,
    body: { toUserId: admin.user.id },
  });
  if (noteHttp("群聊 target 非成员", notMember, [400])) {
    check("群聊 target 非成员 400 文案 = 只能拍群里的成员哦", notMember.data?.error === POKE_TARGET_NOT_MEMBER_MESSAGE, String(notMember.data?.error));
  }
  const outsider = await api("POST", `/api/conversations/${groupId}/pokes`, {
    token: admin.token,
    body: { toUserId: su.user.id },
  });
  if (noteHttp("非成员拍群", outsider, [404])) {
    check("非成员拍群 404 文案 = 会话不存在", outsider.data?.error === "会话不存在", String(outsider.data?.error));
  }

  // 单聊旧调用（无 body）：200 且固定拍对方。
  const singleNoBody = await api("POST", `/api/conversations/${convLinSu.id}/pokes`, { token: lin.token });
  if (noteHttp("单聊无 body", singleNoBody, [200])) {
    const content = parsePokeMessageContent(String(singleNoBody.data?.message?.content ?? ""));
    check("单聊无 body 旧调用 200 且拍对方（toUserId = 苏晚）", content?.toUserId === su.user.id, JSON.stringify(content));
  }

  // 单聊传 target：被忽略，仍拍对方（等 2s 冷却）。
  await wait(2100);
  const singleIgnored = await api("POST", `/api/conversations/${convLinSu.id}/pokes`, {
    token: lin.token,
    body: { toUserId: chen.user.id },
  });
  if (noteHttp("单聊传 target", singleIgnored, [200])) {
    const content = parsePokeMessageContent(String(singleIgnored.data?.message?.content ?? ""));
    check(
      "单聊传 target 被忽略（仍拍对方苏晚）",
      content?.toUserId === su.user.id && content?.toName === "苏晚",
      JSON.stringify(content),
    );
  }

  // 群聊拍自己：200，content.toUserId = 自己。
  await wait(2100);
  const selfGroup = await api("POST", `/api/conversations/${groupId}/pokes`, {
    token: lin.token,
    body: { toUserId: lin.user.id },
  });
  if (noteHttp("群聊拍自己", selfGroup, [200])) {
    const content = parsePokeMessageContent(String(selfGroup.data?.message?.content ?? ""));
    check(
      "群聊拍自己 200 且 content.toUserId = 自己",
      content?.toUserId === lin.user.id && content?.toName === "林一" && content?.fromName === "林一",
      JSON.stringify(content),
    );
  }
});

await step("G10 群聊被拍未读口径 + WS 广播到全体 / 三端历史可见", async () => {
  const groupId = groupConversation?.id;
  if (!groupId) throw new Error("群聊未创建");
  await wait(2100);
  const unreadBefore = {
    lin: await serverUnread(lin.token, groupId),
    su: await serverUnread(su.token, groupId),
    chen: await serverUnread(chen.token, groupId),
  };
  const socketLinGroup = await openSocket(lin.token, "GLin");
  const socketSuGroup = await openSocket(su.token, "GSu");
  const socketChenGroup = await openSocket(chen.token, "GChen");
  try {
    const pokeToB = await api("POST", `/api/conversations/${groupId}/pokes`, {
      token: lin.token,
      body: { toUserId: su.user.id },
    });
    if (!noteHttp("群聊拍 B", pokeToB, [200])) return;
    const pokeId = pokeToB.data?.message?.id;
    const content = parsePokeMessageContent(String(pokeToB.data?.message?.content ?? ""));
    check("群聊拍成员返回 content.toUserId = 苏晚", content?.toUserId === su.user.id, JSON.stringify(content));
    await wait(600);
    const hits = {
      lin: await waitSocketPoke(socketLinGroup.events, pokeId),
      su: await waitSocketPoke(socketSuGroup.events, pokeId),
      chen: await waitSocketPoke(socketChenGroup.events, pokeId),
    };
    check("群聊拍一拍的 message:new 广播给全体成员（含旁观者与发送者其它设备）", hits.lin >= 1 && hits.su >= 1 && hits.chen >= 1, JSON.stringify(hits));

    const unreadAfter = {
      lin: await serverUnread(lin.token, groupId),
      su: await serverUnread(su.token, groupId),
      chen: await serverUnread(chen.token, groupId),
    };
    check("被拍者 B bootstrap 未读 +1", unreadAfter.su === unreadBefore.su + 1, `${unreadBefore.su} -> ${unreadAfter.su}`);
    check("拍人者 A 未读不变", unreadAfter.lin === unreadBefore.lin, `${unreadBefore.lin} -> ${unreadAfter.lin}`);
    check("旁观者 C 未读不变", unreadAfter.chen === unreadBefore.chen, `${unreadBefore.chen} -> ${unreadAfter.chen}`);
    check("三方 bootstrap 的群 lastMessage.type 都是 poke", (await serverLastMessageType(lin.token, groupId)) === "poke" && (await serverLastMessageType(su.token, groupId)) === "poke" && (await serverLastMessageType(chen.token, groupId)) === "poke");
    // 三方历史接口都能看到这条 poke（离线推送「只推被拍者」由 server/test/poke.test.ts 8b 证明；
    // 这里用「全体广播但只有被拍者未读 +1」做接口旁证）。
    for (const [label, session] of [["A", lin], ["B", su], ["C", chen]]) {
      const history = await api("GET", `/api/conversations/${groupId}/messages?limit=200`, { token: session.token });
      check(
        `${label} 的历史里能看到这条群拍一拍`,
        history.status === 200 && (history.data?.messages ?? []).some((item) => item.id === pokeId && item.type === "poke"),
      );
    }
  } finally {
    socketLinGroup.socket.close();
    socketSuGroup.socket.close();
    socketChenGroup.socket.close();
  }
});

await step("G11 群聊被禁言：403 与发群消息同文案（管理员禁言陈默，finally 解除）", async () => {
  const groupId = groupConversation?.id;
  if (!groupId) throw new Error("群聊未创建");
  let muted = false;
  try {
    const mute = await api("POST", `/api/admin/users/${chen.user.id}/mute`, {
      token: admin.token,
      body: { muted: true, minutes: 5, reason: "poke-v 群聊回归取证" },
    });
    muted = mute.status === 200;
    check("前置：管理员成功禁言陈默", muted, `status=${mute.status}`);
    if (!muted) return;
    const poke = await api("POST", `/api/conversations/${groupId}/pokes`, {
      token: chen.token,
      body: { toUserId: lin.user.id },
    });
    const message = await api("POST", `/api/conversations/${groupId}/messages`, {
      token: chen.token,
      body: { content: "群聊禁言对照消息" },
    });
    if (noteHttp("被禁言后群拍", poke, [403]) && noteHttp("被禁言后发群消息（对照）", message, [403])) {
      check("被禁言：群聊拍一拍 403", true);
      check(
        "被禁言：群聊拍一拍与发群消息同文案（唯一发送入口统一拦截）",
        poke.data?.error === message.data?.error && String(poke.data?.error ?? "").includes("禁言"),
        `poke=${poke.data?.error} message=${message.data?.error}`,
      );
    }
  } finally {
    if (muted) {
      const unmute = await api("POST", `/api/admin/users/${chen.user.id}/mute`, {
        token: admin.token,
        body: { muted: false },
      });
      check("收尾：管理员解除陈默禁言", unmute.status === 200, `status=${unmute.status}`);
    }
  }
});

/* ══════════════════════════════════════════════════════════════════════════
   E. 服务端对抗（HTTP 直调 + 真实 WebSocket）
   ══════════════════════════════════════════════════════════════════════════ */
await wait(2100); // 距减动效页最后一次成功拍 > 2s（冷却按 sender 全局）

let pokeMessage = null;
const socketLin = await openSocket(lin.token, "Lin");
const socketSu = await openSocket(su.token, "Su");
try {
  await step("E1 拍一拍成功：200 + 字段契约 + 双方 WS 各一次 message:new", async () => {
    const unreadBefore = conversationById(await bootstrap(su.token), convLinSu.id)?.unreadCount ?? 0;
    const historyBefore = await historyPokes(su.token, convLinSu.id);
    const lastSeq = historyBefore.length ? Math.max(...historyBefore.map((item) => item.seq)) : 0;

    const result = await api("POST", `/api/conversations/${convLinSu.id}/pokes`, { token: lin.token });
    if (!noteHttp("POST poke", result, [200])) return;
    pokeMessage = result.data?.message;
    check("成功返回 message 对象", Boolean(pokeMessage?.id));
    check("type = poke", pokeMessage?.type === "poke", pokeMessage?.type);
    check("senderId = 拍的人（林一）", pokeMessage?.senderId === lin.user.id, pokeMessage?.senderId);
    check("conversationId 正确", pokeMessage?.conversationId === convLinSu.id, pokeMessage?.conversationId);
    check("seq 递增（> 历史最大 seq）", Number(pokeMessage?.seq) > lastSeq, `seq=${pokeMessage?.seq} last=${lastSeq}`);
    check("clientMsgId 以 poke_ 开头", String(pokeMessage?.clientMsgId ?? "").startsWith("poke_"), pokeMessage?.clientMsgId);
    const content = parsePokeMessageContent(String(pokeMessage?.content ?? ""));
    check("content 是合法 PokeMessageContent JSON", Boolean(content), String(pokeMessage?.content));
    check(
      "content 的 toUserId / toName / fromName 正确",
      content?.toUserId === su.user.id && content?.toName === "苏晚" && content?.fromName === "林一",
      JSON.stringify(content),
    );

    const linHits = await waitSocketPoke(socketLin.events, pokeMessage?.id);
    const suHits = await waitSocketPoke(socketSu.events, pokeMessage?.id);
    check("拍人者（含其其它设备）WS 收到 message:new", linHits >= 1, `hits=${linHits}`);
    check("被拍者 WS 收到 message:new", suHits >= 1, `hits=${suHits}`);
    check("双方都只收到一次（不去重前不重复广播）", linHits === 1 && suHits === 1, `lin=${linHits} su=${suHits}`);

    // 双方历史接口都能看到这条 poke（不依赖客户端渲染）。
    const linHistory = await api("GET", `/api/conversations/${convLinSu.id}/messages?limit=200`, { token: lin.token });
    const suHistory = await api("GET", `/api/conversations/${convLinSu.id}/messages?limit=200`, { token: su.token });
    check(
      "双方历史接口都能看到这条 poke",
      [linHistory, suHistory].every(
        (result) =>
          result.status === 200 &&
          (result.data?.messages ?? []).some((item) => item.id === pokeMessage?.id && item.type === "poke"),
      ),
    );

    // 被拍者离线视角（Su 的浏览器已关，只有一条直连 WS，不产生已读）：未读 +1、lastMessage.type=poke。
    const suBootAfter = await bootstrap(su.token);
    const suConvAfter = conversationById(suBootAfter, convLinSu.id);
    check("被拍者 bootstrap 未读 +1", Number(suConvAfter?.unreadCount) === unreadBefore + 1, `${unreadBefore} -> ${suConvAfter?.unreadCount}`);
    check("被拍者 bootstrap lastMessage.type = poke", suConvAfter?.lastMessage?.type === "poke", suConvAfter?.lastMessage?.type);
  });

  await step("E2 2 秒内第二次拍：429 且不落库、不广播", async () => {
    const before = (await historyPokes(su.token, convLinSu.id)).length;
    const wsBefore = socketSu.events.filter((event) => event.type === "message:new" && event.message?.type === "poke").length;
    const result = await api("POST", `/api/conversations/${convLinSu.id}/pokes`, { token: lin.token });
    if (!noteHttp("POST poke 冷却", result, [429])) return;
    check("冷却错误文案 = 拍得太快啦，歇一下再拍", result.data?.error === POKE_COOLDOWN_MESSAGE, String(result.data?.error));
    await wait(500);
    const after = (await historyPokes(su.token, convLinSu.id)).length;
    check("冷却请求不落库（历史 poke 条数不变）", after === before, `${before} -> ${after}`);
    const wsAfter = socketSu.events.filter((event) => event.type === "message:new" && event.message?.type === "poke").length;
    check("冷却请求不广播（WS poke 事件不增加）", wsAfter === wsBefore, `${wsBefore} -> ${wsAfter}`);
  });

  await step("E2b 并发 8 个拍一拍请求：只成功 1 条、其余 429、不重复落库", async () => {
    await wait(2100); // 冷却按 sender 全局，先等上一条冷却过去
    const before = (await historyPokes(su.token, convLinSu.id)).length;
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        api("POST", `/api/conversations/${convLinSu.id}/pokes`, { token: lin.token }),
      ),
    );
    const statuses = results.map((result) => result.status).sort((a, b) => a - b);
    const okCount = results.filter((result) => result.status === 200).length;
    const coolCount = results.filter((result) => result.status === 429).length;
    check("并发 8 个请求只成功 1 个（BEGIN IMMEDIATE + 库内冷却）", okCount === 1, statuses.join(","));
    check("并发其余 7 个全部 429", coolCount === 7, statuses.join(","));
    check("并发后只新增 1 条 poke（不重复落库）", (await historyPokes(su.token, convLinSu.id)).length === before + 1);
  });

  await step("E3 撤回 / 编辑 / 转发 / 合并转发 / 搜索 / 引用摘要", async () => {
    const pokeId = pokeMessage?.id;

    const recall = await api("POST", `/api/messages/${pokeId}/recall`, { token: lin.token });
    if (noteHttp("撤回 poke", recall, [400])) {
      check("撤回被拒绝：这条消息不能撤回", recall.data?.error === "这条消息不能撤回", String(recall.data?.error));
    }
    const edit = await api("PATCH", `/api/messages/${pokeId}`, { token: lin.token, body: { content: "改一下" } });
    if (noteHttp("编辑 poke", edit, [400])) {
      check("编辑被拒绝：这条消息不能编辑", edit.data?.error === "这条消息不能编辑", String(edit.data?.error));
    }
    const forward = await api("POST", `/api/conversations/${convLinSu.id}/messages/forward`, {
      token: lin.token,
      body: { messageIds: [pokeId], targetConversationIds: [convChenLin.id] },
    });
    if (noteHttp("转发 poke", forward, [400])) {
      check("转发被拒绝：这类消息不能转发", forward.data?.error === "这类消息不能转发", String(forward.data?.error));
    }
    const forwardRecord = await api("POST", `/api/conversations/${convLinSu.id}/messages/forward-record`, {
      token: lin.token,
      body: { messageIds: [pokeId], targetConversationIds: [convChenLin.id] },
    });
    if (noteHttp("合并转发 poke", forwardRecord, [400])) {
      check("合并转发被拒绝：这类消息不能转成聊天记录", forwardRecord.data?.error === "这类消息不能转成聊天记录", String(forwardRecord.data?.error));
    }

    const searchPoke = await api("GET", `/api/search/messages?q=${encodeURIComponent("拍了拍")}`, { token: lin.token });
    if (noteHttp("搜索 拍了拍", searchPoke, [200])) {
      const hits = searchPoke.data?.hits ?? [];
      check("消息搜索搜不到拍一拍", hits.every((hit) => hit.message?.type !== "poke"), `hits=${hits.length}`);
    }
    const searchJson = await api("GET", "/api/search/messages?q=toUserId", { token: lin.token });
    if (noteHttp("搜索 toUserId", searchJson, [200])) {
      check("消息搜索搜不到 poke JSON 正文", (searchJson.data?.hits ?? []).every((hit) => hit.message?.type !== "poke"));
    }

    // 恋爱报告「总句数」不把拍一拍算成一句话：基线之后本会话只多了 poke（普通文本探针都在基线之前），
    // 所以报告总句数必须不变。先比报告，再加「引用」这条普通文本消息（它会 +1，反向自证口径）。
    const loveTotal = await loveTotalMessages(lin.token);
    check("恋爱报告总句数不受拍一拍影响", loveTotal === baseLoveTotal, `${baseLoveTotal} -> ${loveTotal}`);

    const reply = await api("POST", `/api/conversations/${convLinSu.id}/messages`, {
      token: lin.token,
      body: { content: "引用拍一幕的探针消息", replyToId: pokeId },
    });
    if (noteHttp("引用 poke", reply, [200])) {
      check("引用摘要 = [拍一拍]", reply.data?.message?.replyTo?.preview === POKE_PREVIEW_TEXT, JSON.stringify(reply.data?.message?.replyTo));
    }
    const loveTotalAfterText = await loveTotalMessages(lin.token);
    check("恋爱报告对普通文本消息正常 +1（口径自证）", loveTotalAfterText === loveTotal + 1, `${loveTotal} -> ${loveTotalAfterText}`);
  });

  await step("E4 群聊缺 toUserId / AI 助手 / 文件传输助手 400；非成员 404", async () => {
    // 第二轮契约：群聊必须带 body.toUserId（缺了是「请说明要拍谁」，不再是「只能拍好友哦」）。
    const groupNoBody = await api("POST", `/api/conversations/${convGroup.id}/pokes`, { token: lin.token });
    if (noteHttp("群聊缺 toUserId", groupNoBody, [400])) {
      check(
        "群聊缺 toUserId 400 文案 = 请说明要拍谁",
        groupNoBody.data?.error === POKE_TARGET_REQUIRED_MESSAGE,
        String(groupNoBody.data?.error),
      );
    }
    const assistant = await api("POST", `/api/conversations/${convAssistant.id}/pokes`, { token: lin.token });
    if (noteHttp("文件传输助手拍一拍", assistant, [400])) {
      check("文件传输助手 400 文案 = 只能拍好友哦", assistant.data?.error === POKE_UNSUPPORTED_MESSAGE, String(assistant.data?.error));
    }
    if (convAi) {
      const ai = await api("POST", `/api/conversations/${convAi}/pokes`, { token: lin.token });
      if (noteHttp("AI 助手拍一拍", ai, [400])) {
        check("AI 助手 400 文案 = 只能拍好友哦", ai.data?.error === POKE_UNSUPPORTED_MESSAGE, String(ai.data?.error));
      }
    } else {
      check("AI 助手拍一拍 400（无法构造 AI 会话）", false, "缺少 convAi");
    }
    const stranger = await api("POST", `/api/conversations/${convLinSu.id}/pokes`, { token: admin.token });
    if (noteHttp("非成员拍一拍", stranger, [404])) {
      check("非成员 404 文案 = 会话不存在", stranger.data?.error === "会话不存在", String(stranger.data?.error));
    }
  });

  await step("E5 被对方拉黑：403 与发消息同文案（陈默拉黑林一，finally 恢复）", async () => {
    let blocked = false;
    try {
      const block = await api("POST", "/api/blocks", { token: chen.token, body: { userId: lin.user.id } });
      blocked = block.status === 200;
      check("前置：陈默成功拉黑林一", blocked, `status=${block.status}`);
      if (!blocked) return;
      const result = await api("POST", `/api/conversations/${convChenLin.id}/pokes`, { token: lin.token });
      if (noteHttp("被拉黑后拍一拍", result, [403])) {
        check("被拉黑 403 文案 = 对方已将你拉黑，消息无法发送", result.data?.error === "对方已将你拉黑，消息无法发送", String(result.data?.error));
      }
    } finally {
      if (blocked) {
        const unblock = await api("DELETE", `/api/blocks/${lin.user.id}`, { token: chen.token });
        check("收尾：陈默解除拉黑林一", unblock.status === 200, `status=${unblock.status}`);
      }
    }
  });

  await step("E6 被管理员禁言：403 与发消息同文案（管理员禁言陈默，finally 解除）", async () => {
    let muted = false;
    try {
      const mute = await api("POST", `/api/admin/users/${chen.user.id}/mute`, {
        token: admin.token,
        body: { muted: true, minutes: 5, reason: "poke-v 回归取证" },
      });
      muted = mute.status === 200;
      check("前置：管理员成功禁言陈默", muted, `status=${mute.status}`);
      if (!muted) return;
      const poke = await api("POST", `/api/conversations/${convChenLin.id}/pokes`, { token: chen.token });
      const message = await api("POST", `/api/conversations/${convChenLin.id}/messages`, {
        token: chen.token,
        body: { content: "禁言对照消息" },
      });
      if (noteHttp("被禁言后拍一拍", poke, [403]) && noteHttp("被禁言后发消息（对照）", message, [403])) {
        check("被禁言：拍一拍 403", true);
        check(
          "被禁言：拍一拍与发消息同文案（唯一发送入口统一拦截）",
          poke.data?.error === message.data?.error && String(poke.data?.error ?? "").includes("禁言"),
          `poke=${poke.data?.error} message=${message.data?.error}`,
        );
      }
    } finally {
      if (muted) {
        const unmute = await api("POST", `/api/admin/users/${chen.user.id}/mute`, {
          token: admin.token,
          body: { muted: false },
        });
        check("收尾：管理员解除陈默禁言", unmute.status === 200, `status=${unmute.status}`);
      }
    }
  });

  await step("E7 离线推送正文口径（被拍者视角；服务端单测另行证明推送链路）", async () => {
    const content = parsePokeMessageContent(String(pokeMessage?.content ?? ""));
    const noticeForReceiver = formatPokeNotice(content, su.user.id);
    const noticeForSenderOtherDevice = formatPokeNotice(content, lin.user.id);
    check("被拍者视角推送正文 = 「“林一” 拍了拍你」", noticeForReceiver === "“林一” 拍了拍你", noticeForReceiver);
    check(
      "拍人者其它设备视角 = 完整文案「“林一” 拍了拍 “苏晚”」",
      noticeForSenderOtherDevice === formatPokeText("林一", "苏晚"),
      noticeForSenderOtherDevice,
    );
  });
} finally {
  try {
    socketLin.socket.close();
    socketSu.socket.close();
  } catch {
    /* 忽略 */
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   J. 第四轮：好友专属拍一拍文案 + 入口可见性（设置分组提位 / 被拍 toast 引导）
   ══════════════════════════════════════════════════════════════════════════ */
{
  const jBrowser = await chromium.launch({ headless: true });
  try {
    const sessionJB = await openSession(jBrowser, su, "JB");
    const sessionJA = await openSession(jBrowser, lin, "JA");
    const pageJB = sessionJB.page;
    const pageJA = sessionJA.page;

    await step("J0 前置：清空苏晚的全局后缀与全部专属文案", async () => {
      const resetGlobal = await api("PATCH", "/api/me/poke-suffix", {
        token: su.token,
        body: { suffix: "" },
      });
      check("前置：全局后缀清空", resetGlobal.status === 200, `status=${resetGlobal.status}`);
      const resetOverride = await api("PUT", `/api/me/poke-overrides/${encodeURIComponent(lin.user.id)}`, {
        token: su.token,
        body: { suffix: "" },
      });
      check("前置：专属文案清空", resetOverride.status === 200, `status=${resetOverride.status}`);
      await wait(2200); // 距前面段落最后一次拍 > 2s
    });

    await step("J1 设置页「拍一拍」提到「资料与隐私」第一位，搜索「专属文案」能找到", async () => {
      await openSettingsModal(pageJB);
      const firstGroupTestid = await pageJB.locator(".settings-group").first().getAttribute("data-testid");
      check("「拍一拍」是设置页第一个分组", firstGroupTestid === "settings-poke", String(firstGroupTestid));
      const search = pageJB.locator('[data-testid="settings-search"]');
      await search.fill("专属文案");
      await pageJB.waitForTimeout(300);
      const pokeVisible = await pageJB.locator('[data-testid="settings-poke"]').isVisible();
      check("搜索「专属文案」能命中拍一拍分组", pokeVisible);
      await search.fill("");
      await pageJB.waitForTimeout(200);
      await closeSettingsModal(pageJB);
    });

    await step("J2 单聊「⋯」菜单 → 拍一拍文案：给林一设专属「小蛮腰」", async () => {
      await openConversation(pageJB, "林一");
      await pageJB.locator('.chat-head button[aria-label="更多"]').first().click();
      await pageJB.waitForTimeout(200);
      const menuItem = pageJB.locator('[data-testid="menu-poke-override"]');
      check("单聊菜单里有「拍一拍文案」", (await menuItem.count()) === 1);
      await menuItem.click();
      const input = pageJB.locator('[data-testid="poke-override-input"]');
      await input.waitFor({ timeout: 3000 });
      await input.fill("小蛮腰");
      const preview = ((await pageJB.locator('[data-testid="poke-override-preview"]').textContent()) ?? "").trim();
      check("专属文案实时预览带双方名字", preview.includes("“林一” 拍了拍 “苏晚” 的小蛮腰"), preview);
      await pageJB.locator('[data-testid="poke-override-save"]').click();
      await pageJB.waitForTimeout(700);
      const list = await api("GET", "/api/me/poke-overrides", { token: su.token });
      check(
        "保存后 /api/me/poke-overrides 回显专属文案",
        list.data?.overrides?.length === 1 && list.data.overrides[0].peerUserId === lin.user.id && list.data.overrides[0].suffix === "小蛮腰",
        JSON.stringify(list.data?.overrides),
      );
      await pageJB.locator('.modal-foot button', { hasText: "完成" }).click();
      await pageJB.waitForTimeout(200);
    });

    await step("J3 林一拍苏晚：双方显示专属「小蛮腰」，轻提示不带设置引导", async () => {
      const pokeResult = await api("POST", `/api/conversations/${encodeURIComponent(convLinSu.id)}/pokes`, { token: lin.token });
      check("拍一拍请求 200", pokeResult.status === 200, `status=${pokeResult.status}`);
      const content = parsePokeMessageContent(String(pokeResult.data?.message?.content ?? ""));
      check("消息正文快照 toSuffix = 小蛮腰（好友专属优先）", content?.toSuffix === "小蛮腰", JSON.stringify(content));
      const expected = formatPokeText(lin.user.name, su.user.name, "小蛮腰");
      const textB = await waitPokeText(pageJB, "的小蛮腰");
      check("B 侧聊天显示专属文案", textB === expected, textB);
      await openConversation(pageJA, "苏晚");
      const textA = await waitPokeText(pageJA, "的小蛮腰");
      check("A 侧聊天显示同一条专属文案", textA === expected, textA);
      check("B 被拍：轻提示「拍了拍你的小蛮腰」", await waitForToast(pageJB, "拍了拍你的小蛮腰"), await readToastText(pageJB));
      const toastText = await readToastText(pageJB);
      check("已设专属文案时不追加设置引导", !toastText.includes("拍一拍文案可在 设置"), toastText);
      await shot(pageJB, "j-desktop-override-b.png");
    });

    await step("J4 设置页摘要显示「已为 1 位好友设置专属文案」", async () => {
      await openSettingsModal(pageJB);
      const summary = ((await pageJB.locator('[data-testid="settings-poke-override-summary"]').textContent()) ?? "").trim();
      check("设置页拍一拍分组显示专属文案摘要", summary.includes("已为 1 位好友设置专属文案"), summary);
      await shot(pageJB, "j-settings-override-summary.png");
      await closeSettingsModal(pageJB);
    });

    await step("J5 恢复默认：回落到默认文案，被拍轻提示带「设置 → 拍一拍」引导", async () => {
      await openConversation(pageJB, "林一");
      await pageJB.locator('.chat-head button[aria-label="更多"]').first().click();
      await pageJB.waitForTimeout(200);
      await pageJB.locator('[data-testid="menu-poke-override"]').click();
      const resetBtn = pageJB.locator('[data-testid="poke-override-reset"]');
      await resetBtn.waitFor({ timeout: 3000 });
      check("恢复默认按钮可用（已有专属文案）", await resetBtn.isEnabled());
      await resetBtn.click();
      await pageJB.waitForTimeout(700);
      const list = await api("GET", "/api/me/poke-overrides", { token: su.token });
      check("恢复默认后专属列表为空", (list.data?.overrides?.length ?? -1) === 0, JSON.stringify(list.data?.overrides));
      await pageJB.locator('.modal-foot button', { hasText: "完成" }).click();
      await pageJB.waitForTimeout(200);
      await wait(2200);
      const pokeResult = await api("POST", `/api/conversations/${encodeURIComponent(convLinSu.id)}/pokes`, { token: lin.token });
      const content = parsePokeMessageContent(String(pokeResult.data?.message?.content ?? ""));
      check("恢复默认后正文没有 toSuffix", content?.toSuffix === undefined, JSON.stringify(content));
      const textB = await waitPokeText(pageJB, "拍了拍");
      check("B 侧回到默认文案", textB === formatPokeText(lin.user.name, su.user.name), textB);
      check("B 被拍：轻提示回到「拍了拍你」", await waitForToast(pageJB, "拍了拍你"), await readToastText(pageJB));
      const toastText = await readToastText(pageJB);
      check("未设置任何自定义文案时轻提示带设置引导", toastText.includes("拍一拍文案可在 设置"), toastText);
      await shot(pageJB, "j-desktop-hint-toast.png");
    });
  } finally {
    await jBrowser.close();
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   F. 汇总
   ══════════════════════════════════════════════════════════════════════════ */
const failedChecks = checks.filter((item) => !item.ok);
const unexpectedBrowserErrors = browserErrors.filter(
  // 唯一允许的日志：冷却隔离页（label=C）故意触发 429 时浏览器的资源加载错误。
  (entry) => !(entry.label === "C" && entry.kind === "console.error" && /429/.test(entry.text)),
);
const httpUnexpected = httpTrace.filter((item) => item.status >= 500);
const summary = {
  baseUrl: BASE_URL,
  shotDir: SHOT_DIR,
  durationMs: Date.now() - STARTED_AT,
  checks: checks.length,
  passed: checks.length - failedChecks.length,
  failures: failedChecks.map((item) => ({ name: item.name, detail: item.detail })),
  errors: unexpectedBrowserErrors.map((item) => `${item.label} ${item.kind}: ${item.text}`),
  http5xx: httpUnexpected,
  screenshots,
  httpTrace,
};
console.log(`\n[test-poke] ${summary.passed}/${summary.checks} 通过；耗时 ${summary.durationMs}ms`);
if (failedChecks.length) {
  console.log("失败项：");
  for (const item of failedChecks) console.log(` - ${item.name}${item.detail ? `: ${item.detail}` : ""}`);
}
console.log(JSON.stringify(summary, null, 2));
if (summary.failures.length || summary.errors.length || summary.http5xx.length) process.exitCode = 1;
