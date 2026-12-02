/**
 * 恋爱空间（情侣专属）· 独立端到端验收 —— LOVE_SPACE_SPEC.md §8.2
 *
 * 覆盖（编号与 spec §8.2 一一对应）：
 *  1. 独立端口（18955/18956）+ 临时 DB（.data/love-verify.db）+ 独立静态构建（.cache/love-verify-build），
 *     不碰 8788 / 用户正在用的库；全程零 pageerror / console error（忽略 favicon）。
 *  2. 林一（13800000001）与苏晚（13800000002，demo 已绑定情侣，纪念日 2025-05-20）双上下文；
 *     陈默（13800000003）无情侣关系，用于锁定页。
 *  3. 桌面 1440×900：侧栏「恋爱」→ 页面打开、页头「在一起的第 N 天」、4 个 tab 切换、
 *     报告数字（demo 种子 4 条 + 本脚本经 API 追加 12 条）、全部 / 最近 30 天切换（30d ≤ all）。
 *  4. 默契测试全链路：林一开始 → 8 题全选第一个 → 苏晚答题（全选第一个）→ 100 分 / 天造地设 /
 *     逐题匹配；系统消息出现在两人聊天里；历史出现一轮。
 *  5. 海报：4 个模板切换 canvas 非空白（toDataURL 长度阈值）、保存图片触发 download
 *     （文件名含「第 N 天」）、深色模板文字浅色（canvas 取样 + shared 色值亮度）。
 *  6. 打卡：林一打卡（想你 / 北京）→ 苏晚实时看到 + toast → 苏晚打卡（上海）→
 *     距离 1067 公里、一起连续 1 天、日历今天双人、当天再改心情不新增（API 校验 createdAt）。
 *  7. 移动端 390×844：发现页入口 → 恋爱空间全流程 + 截图；深色模式截图；减少动效无无限动画。
 *  8. 无情侣账号（陈默）→ 锁定页 + 「去绑定情侣关系」；接口 409 + LOVE_SPACE_REQUIRED_ERROR。
 *  9. 截图统一落 shots/love-*.png（带场景命名，便于 Lead 选图）。
 *
 * 契约：shared/love.ts 是唯一文案来源，本脚本直接 import 常量 / 纯函数，不写死产品文案。
 * 数据：报告数字不写死，全部用 /api/love/report 的返回值 + 本脚本已知的种子消息集合计算后比对；
 *       30 天区间只断言「≤ 全部区间」这类关系，避免和别的增量耦合。
 *
 * 测试环境（脚本自管，无需手动起服务）：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-love-space.mjs
 *
 * 可选环境变量：
 *   LOVE_E2E_PORT=18955          指定端口（默认自动在 18955/18956/18957 里挑空闲的）
 *   LOVE_E2E_SKIP_BUILD=1        跳过构建（用已有 .cache/love-verify-build，调试用）
 *   LOVE_E2E_EXTERNAL_SERVER=1   不 spawn 服务，直接连 BASE_URL（调试用）
 *   LOVE_E2E_KEEP_BROWSER=1      结束后不关浏览器（调试用）
 *   --only=quiz,poster / --only=7,8   只跑指定段（0/1/2/4 前置段始终执行），阶段二复跑用：
 *     段号：0 环境 / 1 登录 / 2 报告种子 / 3 API / 4 浏览器 / 5 入口 / 6 报告 / 7 默契
 *           8 海报 / 9 打卡 / 10 锁定页 / 11 手机+深色 / 12 汇总
 *
 * 只改测试脚本，不改产品代码；测试发现的 bug 由 tests-e2e 汇报给 Lead。
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { chromium } from "playwright";
import {
  LOVE_CITIES,
  LOVE_CHECKIN_ACTION,
  LOVE_CHECKIN_BOTH_DAYS,
  LOVE_CHECKIN_CALENDAR_DAYS,
  LOVE_CHECKIN_CALENDAR_TITLE,
  LOVE_CHECKIN_CITY_MAX,
  LOVE_CHECKIN_DISTANCE,
  LOVE_CHECKIN_DONE,
  LOVE_CHECKIN_MOODS,
  LOVE_CHECKIN_MY_STREAK,
  LOVE_CHECKIN_NOTE_MAX,
  LOVE_CHECKIN_NOT_YET,
  LOVE_CHECKIN_PARTNER_NOT_YET,
  LOVE_CHECKIN_SUBTITLE,
  LOVE_CHECKIN_TITLE,
  LOVE_CHECKIN_TOGETHER_STREAK,
  LOVE_CHECKIN_UPDATE,
  LOVE_POSTER_HEIGHT,
  LOVE_POSTER_STORAGE_KEY,
  LOVE_POSTER_TEMPLATES,
  LOVE_POSTER_TEXTS,
  LOVE_POSTER_TITLE_MAX,
  LOVE_POSTER_WIDTH,
  LOVE_QUIZ_AGAIN,
  LOVE_QUIZ_DIFFERENT,
  LOVE_QUIZ_HISTORY_LIMIT,
  LOVE_QUIZ_INTRO,
  LOVE_QUIZ_MATCHED,
  LOVE_QUIZ_NO_HISTORY,
  LOVE_QUIZ_QUESTIONS,
  LOVE_QUIZ_RESULT_LEAD,
  LOVE_QUIZ_ROUND_SIZE,
  LOVE_QUIZ_START,
  LOVE_QUIZ_SUBMIT,
  LOVE_QUIZ_TITLE,
  LOVE_QUIZ_WAITING,
  LOVE_QUIZ_WAITING_BODY,
  LOVE_REPORT_KEYWORDS,
  LOVE_REPORT_PREVIEW_MAX,
  LOVE_REPORT_RANGES,
  LOVE_REPORT_TITLE,
  LOVE_SPACE_DOCK_LABEL,
  LOVE_SPACE_EYEBROW,
  LOVE_SPACE_LOCK_ACTION,
  LOVE_SPACE_LOCK_BODY,
  LOVE_SPACE_LOCK_TITLE,
  LOVE_SPACE_NAME,
  LOVE_SPACE_REQUIRED_ERROR,
  LOVE_SPACE_TAGLINE,
  LOVE_TABS,
  loveAnniversaryInfo,
  loveCityDistance,
  loveDayKey,
  loveDaysLabel,
  loveDistanceLabel,
  loveEventToast,
  loveHourLabel,
  lovePosterFileName,
  loveQuizQuestion,
  loveQuizQuestionIdsForRound,
  loveQuizTierFor,
  loveReachedMilestones,
  loveRecentDays,
  loveReplyLabel,
  loveWeekdayLabel,
} from "../shared/love.ts";

/* ════════════════════════════════════════════════════════════════════════════
 * 一、配置与常量
 * ════════════════════════════════════════════════════════════════════════════ */

const SHOTS_DIR = "shots";
const DEMO_CODE = "123456";
const DEMO = {
  lin: { phone: "13800000001", name: "林一", id: "u_lin" },
  su: { phone: "13800000002", name: "苏晚", id: "u_su" },
  chen: { phone: "13800000003", name: "陈默", id: "u_chen" },
};
/** demo 种子关系（server/src/db.ts seedIfEmpty）：纪念日固定 2025-05-20。 */
const DEMO_ANNIVERSARY = "2025-05-20";
/** demo 种子里林一 ↔ 苏晚单聊的 4 条文本消息（§8.2「报告数字（种子 4 条）」）。 */
const DEMO_SEED_MESSAGES = [
  { from: "lin", text: "晚晚，今天下班一起吃饭吗？" },
  { from: "su", text: "好呀，我想吃那家小馆。" },
  { from: "lin", text: "那我订位，七点见。" },
  { from: "su", text: "好，等你。" },
];

/**
 * 报告数据补充消息（Lead 要求：让报告里的关键词 / emoji / 回复速度 / 最长一条都有数据）。
 * 覆盖 LOVE_REPORT_KEYWORDS 全部 6 个关键词、多个 emoji、一条长消息、双方交替（制造回复间隔）。
 */
const REPORT_EXTRA_MESSAGES = [
  { from: "lin", text: "晚安，今天也想你 🥰" },
  { from: "su", text: "晚安呀，爱你 ✨" },
  { from: "lin", text: "早安，起床吃饭啦 🌤" },
  { from: "su", text: "早上好，昨天梦到你了哈哈" },
  { from: "lin", text: "哈哈，我中午吃了面 🍜" },
  { from: "su", text: "想你想到吃不下饭" },
  { from: "lin", text: "爱你，晚上视频" },
  { from: "su", text: "好呀，吃饭了吗？" },
  {
    from: "lin",
    text: "今天路过我们第一次见面的那家咖啡店，突然就很想你，想起你点的那杯拿铁，还有我们坐过的那个靠窗的位置。",
  },
  { from: "su", text: "我也想再去一次 ☕" },
  { from: "lin", text: "那这周末一起去吧 🌙" },
  { from: "su", text: "晚安，爱你 🥰" },
];

/** `--only=quiz,poster` / `--only=7,8`：只跑指定段（0/1/2/4 作为前置始终执行）。 */
const PHASE_ALIASES = {
  env: "0",
  login: "1",
  seed: "2",
  api: "3",
  browser: "4",
  entry: "5",
  report: "6",
  quiz: "7",
  poster: "8",
  checkin: "9",
  lock: "10",
  mobile: "11",
  summary: "12",
};
const ONLY_RAW = [
  ...process.argv
    .filter((argument) => argument.startsWith("--only="))
    .map((argument) => argument.slice("--only=".length)),
  process.env.LOVE_E2E_ONLY ?? "",
]
  .join(",")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);
const ONLY = new Set(ONLY_RAW.map((item) => PHASE_ALIASES[item] ?? item));
/** 不论 --only 选了什么，这 4 段都必须先跑（起服务 / 登录 / 写报告种子 / 开浏览器）。 */
const PREREQUISITE_PHASES = new Set(["0", "1", "2", "4"]);

const PORT_CANDIDATES = [
  Number(process.env.LOVE_E2E_PORT) || 18955,
  18955,
  18956,
  18957,
];
const EXTERNAL_SERVER = process.env.LOVE_E2E_EXTERNAL_SERVER === "1";
const SKIP_BUILD = process.env.LOVE_E2E_SKIP_BUILD === "1";
const KEEP_BROWSER = process.env.LOVE_E2E_KEEP_BROWSER === "1";

const STATIC_DIR = path.resolve(process.env.LOVE_E2E_STATIC_DIR ?? ".cache/love-verify-build");
const DB_PATH = path.resolve(process.env.LOVE_E2E_DB_PATH ?? ".data/love-verify.db");
const LOG_DIR = path.resolve(".cache/love-e2e-logs");
const SERVER_LOG_PATH = path.join(LOG_DIR, "server.log");
const REPORT_JSON_PATH = path.join(LOG_DIR, "report.json");

let base = (process.env.BASE_URL ?? "").replace(/\/+$/, "");
let PORT = Number(process.env.LOVE_E2E_PORT) || 0;
let server = null;
let serverStartedAt = Date.now();
const runStartedAt = Date.now();
/** 本轮验证用的静态构建（.cache/love-verify-build/build.json）。 */
let buildInfo = null;

/* ════════════════════════════════════════════════════════════════════════════
 * 二、断言 / 记录 / 阶段
 * ════════════════════════════════════════════════════════════════════════════ */

const checks = [];
const failures = [];
const warnings = [];
const shots = [];
const errors = [];
let currentPhase = "启动";
let currentPhasePage = null;
let phaseFailShotTaken = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const truncate = (value, max = 240) => {
  const text = normalize(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
};
const jsonText = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 记录一个断言；失败不抛错，交给末尾汇总，方便一次跑完拿到全部失败点。 */
function check(condition, name, detail) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
    return true;
  }
  const message = detail ? `${name}（${detail}）` : name;
  failures.push(`[${currentPhase}] ${message}`);
  console.log(`  ✘ ${message}`);
  return false;
}

/** 期望值 / 实际值都写进失败信息（任务要求：每步失败要能定位）。 */
function checkEqual(actual, expected, name) {
  const ok = jsonText(actual) === jsonText(expected);
  return check(
    ok,
    name,
    ok ? undefined : `期望 ${jsonText(expected)}，实际 ${jsonText(actual)}`,
  );
}

function checkMatch(value, regex, name) {
  const actual = normalize(value);
  return check(regex.test(actual), name, `期望匹配 ${regex}，实际「${truncate(actual)}」`);
}

function checkIncludes(haystack, needle, name) {
  const hay = normalize(haystack);
  const expected = normalize(needle);
  return check(
    hay.includes(expected),
    name,
    `期望包含「${truncate(expected, 120)}」，实际「${truncate(hay)}」`,
  );
}

function checkNotIncludes(haystack, needle, name) {
  const hay = normalize(haystack);
  const expected = normalize(needle);
  return check(
    !hay.includes(expected),
    name,
    `期望不包含「${truncate(expected, 120)}」，实际「${truncate(hay)}」`,
  );
}

function warn(message) {
  warnings.push(`[${currentPhase}] ${message}`);
  console.warn(`  ⚠ ${message}`);
}

function section(title) {
  console.log(`\n── ${title} ──`);
}

const slug = (value) =>
  normalize(value)
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "step";

/**
 * 阶段包装：单个阶段抛错不阻断后续阶段（阶段一大量断言依赖未实现功能，需要一次看到全貌）；
 * 阶段内出现失败时自动截现场图，失败信息里带截图路径。
 */
async function phase(name, page, fn) {
  currentPhase = name;
  currentPhasePage = page ?? null;
  phaseFailShotTaken = false;
  if (ONLY.size > 0) {
    const number = /^(\d+)\./.exec(name)?.[1];
    if (!PREREQUISITE_PHASES.has(number) && !ONLY.has(number)) {
      console.log(`\n── ${name} ──（--only 未选中，跳过）`);
      return;
    }
  }
  const failuresBefore = failures.length;
  section(name);
  try {
    await fn();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`[${name}] 阶段中断：${detail}`);
    console.log(`  ✘ 阶段中断：${detail}`);
  }
  if (failures.length > failuresBefore && currentPhasePage && !phaseFailShotTaken) {
    const file = path.join(SHOTS_DIR, `love-fail-${slug(name)}.png`);
    try {
      await currentPhasePage.screenshot({ path: file, timeout: 8000 });
      shots.push(file);
      phaseFailShotTaken = true;
      console.log(`  📸 本阶段有失败，现场截图：${file}`);
    } catch {
      // 页面可能已经关闭，忽略。
    }
  }
}

/** 等 AI 宠物的一次性气泡（打招呼 / 提示 / 通知）自动收起，避免盖住交付截图内容。 */
async function waitPetBubblesQuiet(page, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const busy = await page
      .evaluate(() => {
        const selectors = [".ai-pet-say", ".ai-pet-hint", ".ai-pet-notif"];
        return selectors.some((selector) => {
          const element = document.querySelector(selector);
          if (!element) return false;
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            Number(style.opacity) > 0.2 &&
            rect.width > 2 &&
            rect.height > 2
          );
        });
      })
      .catch(() => false);
    if (!busy) return;
    await sleep(300);
  }
}

/** 记录实拍截图（统一放 shots/，命名 love-*.png）。 */
async function shot(page, file, options = {}) {
  const target = path.join(SHOTS_DIR, file);
  await waitPetBubblesQuiet(page);
  await page.screenshot({ path: target, ...options });
  shots.push(target);
  console.log(`  📸 ${target}`);
  return target;
}

/* ════════════════════════════════════════════════════════════════════════════
 * 三、HTTP / API helpers
 * ════════════════════════════════════════════════════════════════════════════ */

async function apiRawOn(origin, pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  let response;
  try {
    response = await fetch(`${origin}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new Error(
      `API ${method} ${origin}${pathname} 请求失败（服务未启动 / 已崩溃？）：${error instanceof Error ? error.message : error}`,
    );
  }
  const data = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, data };
}

async function apiRaw(pathname, options) {
  return apiRawOn(base, pathname, options);
}

async function api(pathname, options = {}) {
  const result = await apiRaw(pathname, options);
  if (!result.ok) {
    throw new Error(
      `API ${options.method ?? "GET"} ${pathname} 返回 ${result.status}: ${truncate(jsonText(result.data), 300)}`,
    );
  }
  return result.data;
}

async function login(phone, code = DEMO_CODE) {
  const data = await api("/api/auth/login", {
    method: "POST",
    body: { phone, code },
  });
  if (!data?.token || !data?.user) {
    throw new Error(`登录失败 ${phone}: ${truncate(jsonText(data), 300)}`);
  }
  return { token: data.token, user: data.user };
}

const loginOn = (origin, phone) =>
  apiRawOn(origin, "/api/auth/login", {
    method: "POST",
    body: { phone, code: DEMO_CODE },
  }).then((result) => {
    if (!result.ok || !result.data?.token) {
      throw new Error(`登录失败 ${phone}: ${result.status} ${truncate(jsonText(result.data), 300)}`);
    }
    return { token: result.data.token, user: result.data.user };
  });

const bootstrapOn = (origin, token) => apiOn(origin, "/api/bootstrap", { token });

async function apiOn(origin, pathname, options = {}) {
  const result = await apiRawOn(origin, pathname, options);
  if (!result.ok) {
    throw new Error(
      `API ${options.method ?? "GET"} ${pathname} 返回 ${result.status}: ${truncate(jsonText(result.data), 300)}`,
    );
  }
  return result.data;
}

function findDirect(snapshot, peerId) {
  return (snapshot?.conversations ?? []).find(
    (item) => item.kind === "direct" && item.peer?.id === peerId,
  );
}

async function getLoveSpace(token) {
  const data = await api("/api/love/space", { token });
  return data.space;
}

async function getLoveReport(token, range = "all") {
  const data = await api(`/api/love/report?range=${range}`, { token });
  return data.report;
}

/** 轮询直到 predicate 成立（用于等待 API 状态 / UI 实时刷新）。 */
async function waitForValue(label, fn, predicate, { timeout = 10000, interval = 200 } = {}) {
  const deadline = Date.now() + timeout;
  let lastValue;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      lastValue = await fn();
      if (predicate(lastValue)) return lastValue;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(
    `超时等待「${label}」${lastError ? `（最后一次错误：${lastError.message}）` : ""}；最后值：${truncate(jsonText(lastValue), 400)}`,
  );
}

/* ════════════════════════════════════════════════════════════════════════════
 * 四、独立环境：端口选择 / 构建 / 服务生命周期
 * ════════════════════════════════════════════════════════════════════════════ */

async function isServerUp(origin) {
  try {
    const response = await fetch(`${origin}/api/version`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function portPids(port) {
  try {
    return execFileSync("lsof", ["-ti", `tcp:${port}`], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

function processCommand(pid) {
  try {
    return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

async function canListen(port) {
  if (portPids(port).length > 0) return false;
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once("error", () => resolve(false));
    tester.once("listening", () => tester.close(() => resolve(true)));
    tester.listen(port, "127.0.0.1");
  });
}

/**
 * 选一个空闲端口。18955/18956 是本脚本专用端口：如果上次验证的服务还残留（node server/src/index.ts），
 * 先结束它；其它进程占用则换下一个端口，绝不误杀。
 */
async function selectPort() {
  for (const port of PORT_CANDIDATES) {
    if (await canListen(port)) return port;
    const stale = portPids(port).filter((pid) => processCommand(pid).includes("server/src/index.ts"));
    if (stale.length > 0) {
      console.log(`  端口 ${port} 有上次验证残留服务（pid=${stale.join(",")}），先结束它`);
      for (const pid of stale) {
        try {
          process.kill(Number(pid), "SIGTERM");
        } catch {
          // 已退出。
        }
      }
      for (let tick = 0; tick < 40; tick += 1) {
        if (await canListen(port)) return port;
        await sleep(200);
      }
    }
  }
  throw new Error(
    `端口 ${PORT_CANDIDATES.join("/")} 都被占用，无法启动验证服务；先手动结束占用进程或设置 LOVE_E2E_PORT`,
  );
}

function buildStatic() {
  if (SKIP_BUILD || EXTERNAL_SERVER) {
    if (!existsSync(path.join(STATIC_DIR, "index.html"))) {
      throw new Error(
        `LOVE_E2E_SKIP_BUILD=1 但构建产物不存在：${STATIC_DIR}/index.html；先执行 ` +
          `BUILD_OUT=${path.relative(process.cwd(), STATIC_DIR)} node scripts/build.mjs`,
      );
    }
    console.log(`  跳过构建，使用已有产物 ${path.relative(process.cwd(), STATIC_DIR)}`);
    return;
  }
  console.log(
    `  构建独立静态产物（BUILD_OUT=${path.relative(process.cwd(), STATIC_DIR)}，不覆盖 dist/）`,
  );
  const result = spawnSync(process.execPath, ["scripts/build.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, BUILD_OUT: path.relative(process.cwd(), STATIC_DIR) },
    encoding: "utf8",
    timeout: 180000,
  });
  if (result.status !== 0) {
    const tail = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim().slice(-2500);
    throw new Error(`前端构建失败（exit ${result.status}）：\n${tail}`);
  }
}

async function startOwnServer() {
  if (!existsSync(path.join(STATIC_DIR, "index.html"))) {
    throw new Error(`构建产物不存在：${STATIC_DIR}/index.html`);
  }
  // 每次验证都从 demo 种子开始：先删旧临时库（下次启动天然清理）。
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${DB_PATH}${suffix}`, { force: true });
  }
  console.log(
    `  启动独立验证服务：PORT=${PORT} DB=${path.relative(process.cwd(), DB_PATH)} ` +
      `STATIC=${path.relative(process.cwd(), STATIC_DIR)}`,
  );
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DB_PATH,
      STATIC_DIR,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  child.stdout.on("data", (chunk) => (log.text += chunk.toString()));
  child.stderr.on("data", (chunk) => (log.text += chunk.toString()));
  child.once("exit", (code) => {
    log.text += `\n[exit ${code}]`;
  });
  const startedAt = Date.now();
  while (Date.now() - startedAt < 40000) {
    if (child.exitCode !== null) {
      await writeFile(SERVER_LOG_PATH, log.text).catch(() => undefined);
      throw new Error(`验证服务提前退出（code=${child.exitCode}）：\n${log.text.slice(-2500)}`);
    }
    if (await isServerUp(base)) {
      serverStartedAt = Date.now();
      await writeFile(SERVER_LOG_PATH, log.text).catch(() => undefined);
      return { child, log };
    }
    await sleep(200);
  }
  await writeFile(SERVER_LOG_PATH, log.text).catch(() => undefined);
  throw new Error(`验证服务启动超时（40s）：\n${log.text.slice(-2500)}`);
}

async function stopOwnServer() {
  if (!server) return;
  try {
    if (server.child.exitCode === null) {
      server.child.kill("SIGTERM");
      const exited = await Promise.race([
        once(server.child, "exit").then(() => true),
        sleep(8000).then(() => false),
      ]);
      if (!exited && server.child.exitCode === null) server.child.kill("SIGKILL");
    }
  } catch {
    // 清理失败不影响结论。
  }
  await writeFile(SERVER_LOG_PATH, server.log.text).catch(() => undefined);
  server = null;
}

/* ════════════════════════════════════════════════════════════════════════════
 * 五、浏览器 / 选择器 helpers
 * ════════════════════════════════════════════════════════════════════════════ */

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

/** 选择器候选：字符串 = CSS；{testid}/{role,name}/{text}/{css,hasText,index}。 */
function buildLocator(scope, candidate) {
  if (typeof candidate === "string") return scope.locator(candidate);
  if (candidate.testid) return scope.locator(`[data-testid="${candidate.testid}"]`);
  if (candidate.role) {
    return scope.getByRole(candidate.role, {
      name: candidate.name,
      exact: candidate.exact ?? false,
    });
  }
  if (candidate.text) {
    return scope.getByText(candidate.text, { exact: candidate.exact ?? false });
  }
  if (candidate.css) {
    const locator = scope.locator(
      candidate.css,
      candidate.hasText !== undefined ? { hasText: candidate.hasText } : undefined,
    );
    return candidate.index !== undefined ? locator.nth(candidate.index) : locator;
  }
  throw new Error(`无效的选择器候选：${jsonText(candidate)}`);
}

function describeCandidate(candidate) {
  if (typeof candidate === "string") return candidate;
  if (candidate.testid) return `[data-testid="${candidate.testid}"]`;
  if (candidate.role) return `role=${candidate.role}[name=${candidate.name}]`;
  if (candidate.text) return `text=${candidate.text}`;
  return jsonText(candidate);
}

/** 找到第一个可见的候选元素；找不到抛出带候选清单的定位错误。 */
async function pick(scope, candidates, label, { timeout = 6000, optional = false } = {}) {
  const deadline = Date.now() + timeout;
  let matchedCount = 0;
  while (Date.now() < deadline) {
    for (const candidate of candidates) {
      try {
        const locator = buildLocator(scope, candidate);
        const count = await locator.count();
        if (count === 0) continue;
        matchedCount = Math.max(matchedCount, count);
        for (let index = 0; index < Math.min(count, 4); index += 1) {
          const item = locator.nth(index);
          if (await item.isVisible().catch(() => false)) return item;
        }
      } catch {
        // 某些候选（如 role name 正则）在元素不存在时会抛错，继续找下一个。
      }
    }
    await sleep(100);
  }
  if (optional) return null;
  throw new Error(
    `找不到「${label}」。候选选择器：${candidates.map(describeCandidate).join(" 或 ")}` +
      `${matchedCount ? `；命中 ${matchedCount} 个但均不可见` : ""}`,
  );
}

async function clickCandidate(scope, candidates, label, options = {}) {
  const locator = await pick(scope, candidates, label, options);
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  await locator.click({ timeout: options.clickTimeout ?? 6000 });
  return locator;
}

async function bodyText(page) {
  return normalize(await page.evaluate(() => document.body?.innerText ?? ""));
}

async function elementText(locator) {
  return normalize(await locator.innerText().catch(() => ""));
}

/** 轮询页面 body 文本，直到包含期望文案（实时刷新 / toast 用）。 */
async function waitBodyContains(page, expected, label, { timeout = 10000 } = {}) {
  const deadline = Date.now() + timeout;
  let last = "";
  while (Date.now() < deadline) {
    last = await bodyText(page).catch(() => "");
    if (last.includes(normalize(expected))) return last;
    await sleep(150);
  }
  throw new Error(`超时等待「${label}」：期望页面包含「${truncate(expected, 120)}」；实际「${truncate(last, 300)}」`);
}

/** 轮询恋爱空间页面根节点文本（避免被侧栏 / 聊天里的同名字样误命中）。 */
async function waitLoveRootContains(page, expected, label, { timeout = 12000 } = {}) {
  const deadline = Date.now() + timeout;
  let last = "";
  while (Date.now() < deadline) {
    last = await loveRootText(page).catch(() => "");
    if (last.includes(normalize(expected))) return last;
    await sleep(200);
  }
  throw new Error(
    `超时等待「${label}」：期望恋爱空间页包含「${truncate(expected, 120)}」；实际「${truncate(last, 300)}」`,
  );
}

const numberFrom = (text) => {
  const match = /-?\d[\d,]*/.exec(String(text ?? ""));
  return match ? Number(match[0].replace(/,/g, "")) : null;
};

/* ════════════════════════════════════════════════════════════════════════════
 * 六、恋爱空间页面 helpers（选择器都带多级回退，最终以 data-testid 为准）
 * ════════════════════════════════════════════════════════════════════════════ */

const loveRootCandidates = () => [
  { testid: "love-space" },
  { css: ".love-space" },
  { css: ".love-page" },
  { css: ".love-view" },
  { css: ".app-shell.love-open .love-page" },
  // 最后兜底：整页容器（LoveSpaceView 的根通常是 app-shell 的直接子元素）。
  { css: ".app-shell.love-open > :not(.sidebar):not(.chat):not(.info-panel)" },
];

async function loveRoot(page, { timeout = 10000 } = {}) {
  return pick(page, loveRootCandidates(), "恋爱空间页面根节点（data-testid=love-space）", { timeout });
}

async function loveRootText(page) {
  const root = await loveRoot(page);
  return elementText(root);
}

/** 入口候选（§2 入口：桌面快捷栏 / 收起图标条 / 手机发现页 tile / 关系面板入口卡 / ⌘K）。 */
function entryCandidates(via) {
  if (via === "panel") {
    return [
      { testid: "love-panel-entry" },
      { css: '[data-testid="relationship-panel"] button', hasText: LOVE_SPACE_NAME },
      { css: ".couple-panel button", hasText: LOVE_SPACE_NAME },
      { css: ".relationship-panel button", hasText: LOVE_SPACE_NAME },
    ];
  }
  if (via === "discover") {
    return [
      { testid: "love-discover-tile" },
      { css: ".discover-tile", hasText: LOVE_SPACE_NAME },
      { css: ".discover-tiles button", hasText: LOVE_SPACE_NAME },
      { css: ".sidebar-page[data-page='discover'] button", hasText: LOVE_SPACE_NAME },
    ];
  }
  if (via === "rail") {
    return [
      { testid: "love-rail" },
      { css: '.rail-discover button[aria-label*="恋爱"]' },
      { css: '.rail-discover button[title*="恋爱"]' },
      { css: ".rail-discover button", hasText: LOVE_SPACE_DOCK_LABEL },
    ];
  }
  return [
    { testid: "love-dock" },
    { css: ".sidebar-dock button", hasText: LOVE_SPACE_DOCK_LABEL },
    { css: `.sidebar-dock button[aria-label*="${LOVE_SPACE_NAME}"]` },
    { css: `.sidebar-dock button[aria-label*="${LOVE_SPACE_DOCK_LABEL}"]` },
    { css: `.sidebar-foot button`, hasText: LOVE_SPACE_DOCK_LABEL },
  ];
}

async function waitLovePageOpen(page) {
  const root = await loveRoot(page);
  // 骨架屏 → 内容：优先看 data-loading，退化用短暂等待。
  await page
    .waitForFunction(
      () => {
        const element = document.querySelector('[data-testid="love-space"], .love-space, .love-page, .love-view');
        if (!element) return false;
        return element.getAttribute("data-loading") !== "true";
      },
      { timeout: 8000 },
    )
    .catch(() => undefined);
  await sleep(350);
  return root;
}

async function openLoveSpace(page, { via = "dock" } = {}) {
  if (await loveRoot(page, { timeout: 500 }).then(() => true).catch(() => false)) {
    return waitLovePageOpen(page);
  }
  await clickCandidate(page, entryCandidates(via), `「${LOVE_SPACE_NAME}」入口（via=${via}）`);
  return waitLovePageOpen(page);
}

async function closeLoveSpace(page) {
  const root = await loveRoot(page, { timeout: 1500 }).catch(() => null);
  if (!root) return;
  await page.keyboard.press("Escape");
  await page
    .waitForFunction(
      () => {
        const element = document.querySelector('[data-testid="love-space"], .love-space, .love-page, .love-view');
        if (!element) return true;
        const style = window.getComputedStyle(element);
        return element.offsetParent === null || style.display === "none" || style.visibility === "hidden";
      },
      { timeout: 6000 },
    )
    .catch(() => undefined);
  await sleep(300);
}

function tabCandidates(tab) {
  return [
    { testid: `love-tab-${tab.id}` },
    { role: "tab", name: tab.label },
    { css: '[role="tab"]', hasText: tab.label },
    { css: ".love-tab", hasText: tab.label },
    { css: ".love-tabs button", hasText: tab.label },
  ];
}

function tabContentCandidates(tab) {
  switch (tab.id) {
    case "report":
      return [
        { testid: "love-report-total" },
        { text: LOVE_REPORT_TITLE },
        { text: "我们说过的话" },
        { css: ".love-report" },
      ];
    case "quiz":
      return [
        { testid: "love-quiz-intro" },
        { testid: "love-quiz-start" },
        { testid: "love-quiz-question" },
        { testid: "love-quiz-score" },
        { text: LOVE_QUIZ_START },
        { text: LOVE_QUIZ_INTRO },
        { css: ".love-quiz" },
      ];
    case "poster":
      return [
        { testid: "love-poster-canvas" },
        { css: "canvas" },
        { text: LOVE_POSTER_TEXTS[0] },
        { css: ".love-poster" },
      ];
    default:
      return [
        { testid: "love-checkin-submit" },
        { testid: "love-checkin-mine" },
        { text: LOVE_CHECKIN_TITLE },
        { text: LOVE_CHECKIN_ACTION },
        { css: ".love-checkin" },
      ];
  }
}

async function openLoveTab(page, tab) {
  const root = await loveRoot(page);
  const locator = await pick(root, tabCandidates(tab), `「${tab.label}」tab`, { timeout: 6000 });
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  await locator.click();
  await pick(root, tabContentCandidates(tab), `「${tab.label}」内容区`, { timeout: 8000 });
  // spec §3：tablist 键盘可达 → 点击后当前 tab 的 aria-selected 必须是 true。
  const selected = await locator.getAttribute("aria-selected").catch(() => null);
  checkEqual(selected, "true", `切换「${tab.label}」后 aria-selected=true`);
  await sleep(250);
}

/** 从页面报告卡里按标题抓数字（data-testid 缺失时的行为级兜底）。 */
async function numbersInCardByHeading(page, heading) {
  return page.evaluate((target) => {
    const nodes = [...document.querySelectorAll("body *")].filter(
      (element) => element.childElementCount === 0 && (element.textContent ?? "").trim() === target,
    );
    const headingNode = nodes[0];
    if (!headingNode) return null;
    let node = headingNode.parentElement;
    for (let depth = 0; depth < 7 && node; depth += 1, node = node.parentElement) {
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      const numbers = (text.match(/\d[\d,]*/g) ?? []).map((item) => Number(item.replace(/,/g, "")));
      if (numbers.length >= 2) return { text: text.slice(0, 500), numbers: numbers.slice(0, 12) };
    }
    return null;
  }, heading);
}

const MOOD = (id) => LOVE_CHECKIN_MOODS.find((mood) => mood.id === id);
const CITY = (name) => LOVE_CITIES.find((city) => city.name === name);

/* ════════════════════════════════════════════════════════════════════════════
 * 七、主流程
 * ════════════════════════════════════════════════════════════════════════════ */

await mkdir(SHOTS_DIR, { recursive: true });
await mkdir(LOG_DIR, { recursive: true });
if (ONLY.size > 0) {
  console.log(`--only 已启用：只跑段 ${[...ONLY].sort((a, b) => a - b).join(",")}（0/1/2/4 前置段始终执行）`);
}

let browser = null;
const contexts = [];
let cleanupDone = false;

const lin = {};
const su = {};
const chen = {};
let conversationId = "";
const sentExtras = []; // 记录每条补充消息的发送时间，用于计算报告期望值。

async function createPage({ token = null, label, viewport, mobile = false, storage = {}, reducedMotion = null }) {
  const context = await browser.newContext({
    viewport: viewport ?? { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 3 : 2,
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
    ...(reducedMotion ? { reducedMotion } : {}),
  });
  contexts.push(context);
  if (token || Object.keys(storage).length > 0) {
    await context.addInitScript(
      ({ storedToken, extra }) => {
        if (storedToken) localStorage.setItem("paopao_token", storedToken);
        for (const [key, value] of Object.entries(extra ?? {})) {
          localStorage.setItem(key, value);
        }
      },
      { storedToken: token, extra: storage },
    );
  }
  const page = await context.newPage();
  trackPage(page, label);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  return { context, page };
}

async function waitForApp(page, { timeout = 20000 } = {}) {
  await page.waitForSelector(".app-shell", { timeout });
  await page.waitForSelector(".conversation", { timeout });
  await page.waitForTimeout(600);
}

/** 打开指定名字的会话（桌面会话列表）。 */
async function openConversation(page, name) {
  const row = page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
  if ((await row.count()) === 0) throw new Error(`会话列表里找不到「${name}」`);
  await row.click();
  await page.waitForFunction(
    (target) => (document.querySelector(".chat-name")?.textContent ?? "").includes(target),
    name,
    { timeout: 10000 },
  );
  await page.waitForTimeout(500);
}

// ⌘K 在真实浏览器里是 Meta+K（本机 macOS）。
const PALETTE_OPEN_KEYS = process.platform === "darwin" ? "Meta+k" : "Control+k";

async function settle() {
  // 让 React 完成一次渲染 + 请求 → 状态更新。
  await sleep(250);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 主流程开始
 * ──────────────────────────────────────────────────────────────────────────── */

try {
  /* ══════════════ 0. 独立环境（§8.2-1） ══════════════ */
  await phase("0. 独立环境：临时构建 + 临时库 + 独立端口（§8.2-1）", null, async () => {
    if (EXTERNAL_SERVER) {
      base = (base || "http://127.0.0.1:18955").replace(/\/+$/, "");
      check(await isServerUp(base), `外部验证服务可达（${base}）`);
      check(!/:878[78]\b/.test(base), `不连用户预览服务 8787/8788（实际 ${base}）`);
    } else {
      PORT = await selectPort();
      base = `http://127.0.0.1:${PORT}`;
      check([18955, 18956, 18957].includes(PORT), `使用本脚本专用端口 ${PORT}（不与 8788 冲突）`);
      buildStatic();
      check(true, `独立静态构建完成（BUILD_OUT=${path.relative(process.cwd(), STATIC_DIR)}，不覆盖 dist/）`);
      server = await startOwnServer();
      check(true, `验证服务启动成功（${base}，DB=${path.relative(process.cwd(), DB_PATH)}）`);
    }
    check(!/:878[78]\b/.test(base), `不碰用户正在用的 8787/8788（实际 ${base}）`);
    check(
      DB_PATH.endsWith(".data/love-verify.db"),
      `使用独立临时库 .data/love-verify.db（实际 ${path.relative(process.cwd(), DB_PATH)}）`,
    );
    // 记录构建时间戳 / build id，最后写进汇总（复验时可对照代码冻结时间）。
    try {
      buildInfo = JSON.parse(await readFile(path.join(STATIC_DIR, "build.json"), "utf8"));
      buildInfo = { id: String(buildInfo.id ?? ""), builtAt: String(buildInfo.builtAt ?? "") };
      check(Boolean(buildInfo.id && buildInfo.builtAt), `静态构建 build.json 可读（id=${buildInfo.id}，builtAt=${buildInfo.builtAt}）`);
    } catch (error) {
      check(false, "读取静态构建 build.json", `期望 ${STATIC_DIR}/build.json，实际：${error.message}`);
    }
    const version = await api("/api/version");
    check(Boolean(version?.id), `GET /api/version 正常（build id=${truncate(version?.id, 40)}）`);
    if (buildInfo) {
      checkEqual(version?.id, buildInfo.id, "GET /api/version 的 id = 静态构建 build.json 的 id（同一份产物）");
    }
  });

  /* ══════════════ 1. 三账号登录 + demo 情侣种子（§8.2-2 / §8.2-8 前置） ══════════════ */
  await phase("1. 登录与 demo 情侣种子（§8.2-2）", null, async () => {
    Object.assign(lin, await login(DEMO.lin.phone));
    Object.assign(su, await login(DEMO.su.phone));
    Object.assign(chen, await login(DEMO.chen.phone));
    checkEqual(lin.user?.name, DEMO.lin.name, "林一（13800000001）验证码登录成功");
    checkEqual(su.user?.name, DEMO.su.name, "苏晚（13800000002）验证码登录成功");
    checkEqual(chen.user?.name, DEMO.chen.name, "陈默（13800000003）验证码登录成功");

    const linBoot = await bootstrapOn(base, lin.token);
    const couple =
      linBoot?.couple ??
      (linBoot?.relationships ?? []).find((item) => item.mode === "couple") ??
      null;
    check(Boolean(couple?.active), "demo 种子：林一 ↔ 苏晚 情侣关系 active");
    checkEqual(couple?.mode, "couple", "demo 种子：关系 mode=couple（只有情侣开放恋爱空间）");
    checkEqual(couple?.partner?.id, su.user.id, "demo 种子：情侣对象是苏晚");
    checkEqual(couple?.anniversary, DEMO_ANNIVERSARY, "demo 种子：纪念日 2025-05-20");

    const suBoot = await bootstrapOn(base, su.token);
    check(
      Boolean(suBoot?.couple?.active) || (suBoot?.relationships ?? []).some((item) => item.mode === "couple" && item.active),
      "demo 种子：苏晚侧也读到情侣关系",
    );
    const chenBoot = await bootstrapOn(base, chen.token);
    check(
      !(chenBoot?.couple?.active ?? false) &&
        !(chenBoot?.relationships ?? []).some((item) => item.mode === "couple" && item.active),
      "demo 种子：陈默没有情侣关系（用于锁定页）",
    );

    const conversation = findDirect(linBoot, su.user.id);
    check(Boolean(conversation?.id), "demo 种子：林一 ↔ 苏晚 有单聊会话");
    if (conversation?.id) conversationId = conversation.id;
  });

  /* ══════════════ 2. 报告数据种子：API 补 12 条文本消息（Lead 追加要求） ══════════════ */
  await phase("2. 报告数据种子：API 追加 12 条文本消息（覆盖关键词 / emoji / 回复间隔）", null, async () => {
    if (!conversationId) throw new Error("缺少林一 ↔ 苏晚单聊会话 id，无法写入报告种子消息");
    const initialPage = await api(`/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`, {
      token: lin.token,
    });
    const initialCount = (initialPage?.messages ?? []).length;
    checkEqual(initialCount, DEMO_SEED_MESSAGES.length, "种子消息：单聊里初始只有 demo 的 4 条");

    for (const message of REPORT_EXTRA_MESSAGES) {
      const sender = message.from === "lin" ? lin : su;
      const sentAt = Date.now();
      await api(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
        method: "POST",
        token: sender.token,
        body: {
          content: message.text,
          clientMsgId: `love-e2e-${sentAt}-${Math.random().toString(36).slice(2, 8)}`,
        },
      });
      sentExtras.push({ ...message, sentAt });
      await sleep(120);
    }
    checkEqual(sentExtras.length, REPORT_EXTRA_MESSAGES.length, "补充消息：12 条全部发送成功");

    const finalPage = await api(`/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`, {
      token: lin.token,
    });
    const texts = (finalPage?.messages ?? []).map((item) => item.content);
    for (const message of REPORT_EXTRA_MESSAGES) {
      check(texts.includes(message.text), `消息写入数据库：「${truncate(message.text, 24)}」`);
    }
  });

  /* ══════════════ 3. /api/love/* 契约与数据自检（阶段二逐条修复的定位依据） ══════════════ */
  await phase("3. /api/love/* 契约自检（§5；报告数字以接口真值为准，不写死）", null, async () => {
    const space = await getLoveSpace(lin.token);
    check(Boolean(space), "GET /api/love/space 返回 space");
    checkEqual(space?.available, true, "林一 Space available=true");
    checkEqual(space?.info?.partner?.id, su.user.id, "Space.info.partner = 苏晚");
    checkEqual(space?.info?.anniversary, DEMO_ANNIVERSARY, "Space.info.anniversary = 2025-05-20");
    check(
      typeof space?.info?.days === "number" && space.info.days >= 1,
      `Space.info.days 是正整数（实际 ${jsonText(space?.info?.days)}）`,
    );

    const reportAll = await getLoveReport(lin.token, "all");
    const report30 = await getLoveReport(lin.token, "30d");
    check(Boolean(reportAll?.hasMessages), "报告：hasMessages=true（有 4 条 demo 消息 + 12 条补充消息）");
    checkEqual(reportAll?.range, "all", "报告 all：range=all");
    checkEqual(report30?.range, "30d", "报告 30d：range=30d");

    // 期望值：demo 种子 + 本脚本补充消息（同一条会话，双方各半左右）。
    const knownMessages = [
      ...DEMO_SEED_MESSAGES.map((item) => ({ ...item, sentAt: serverStartedAt - 3 * 3600 * 1000 })),
      ...sentExtras,
    ];
    const expectedTotal = knownMessages.length;
    check(
      reportAll.totalMessages >= DEMO_SEED_MESSAGES.length + sentExtras.length,
      `报告总数 ≥ demo 4 条 + 补充 ${sentExtras.length} 条（实际 ${reportAll.totalMessages}）`,
    );
    checkEqual(reportAll.totalMessages, expectedTotal, "报告总数 = 已知消息总数（接口与写入条数一致）");
    checkEqual(
      reportAll.myMessages + reportAll.partnerMessages,
      reportAll.totalMessages,
      "报告：我的 + TA 的消息数 = 总数（无遗漏 / 无重复）",
    );
    check(
      reportAll.myMessages >= 2 + Math.floor(sentExtras.length / 2),
      `报告：我的消息数 ≥ demo 2 条 + 补充的一半（实际 ${reportAll.myMessages}）`,
    );
    check(
      reportAll.partnerMessages >= 2 + Math.floor(sentExtras.length / 2),
      `报告：TA 的消息数 ≥ demo 2 条 + 补充的一半（实际 ${reportAll.partnerMessages}）`,
    );
    checkEqual(reportAll.daysTogether, space.info.days, "报告：daysTogether = 关系总天数");
    checkEqual(report30.daysTogether, reportAll.daysTogether, "报告 30d：daysTogether 仍是关系总天数（§3.1）");
    check(
      reportAll.activeDays >= 1,
      `报告：活跃天数 ≥ 1（实际 ${reportAll.activeDays}）`,
    );
    checkEqual(reportAll.firstMessagePreview, DEMO_SEED_MESSAGES[0].text, "报告：第一句话 = demo 种子的第一条消息");
    check(
      Array.from(reportAll.firstMessagePreview ?? "").length <= LOVE_REPORT_PREVIEW_MAX,
      `报告：第一句话 ≤ ${LOVE_REPORT_PREVIEW_MAX} 个码点（实际 ${Array.from(reportAll.firstMessagePreview ?? "").length}）`,
    );
    checkEqual(reportAll.truncated, false, `报告：消息量未超采样上限，truncated=false`);
    checkEqual(reportAll.sampleSize, expectedTotal, "报告：文本样本数 = 已知消息总数");

    // 微信关键词：任何一条已知消息命中词表就算一次（口径与 spec §5.1 一致）。
    for (const keyword of LOVE_REPORT_KEYWORDS) {
      const expectedCount = knownMessages.filter((message) =>
        keyword.words.some((word) => message.text.includes(word)),
      ).length;
      const actual = (reportAll.keywords ?? []).find((item) => item.id === keyword.id)?.count ?? 0;
      checkEqual(actual, expectedCount, `报告关键词「${keyword.label}」计数（命中 ${expectedCount} 条消息）`);
    }

    // emoji：🥰 至少 2 次；Top 3 有数据。
    const heartEyes = (reportAll.topEmoji ?? []).find((item) => String(item.emoji).includes("🥰"));
    check(
      Boolean(heartEyes) && heartEyes.count >= 2,
      `报告 emoji Top：🥰 ≥ 2 次（实际 ${jsonText(heartEyes)}）`,
    );
    checkEqual((reportAll.topEmoji ?? []).length, 3, "报告 emoji Top：最多 3 个（§5.1）");

    // 最长一条：取已知消息里码点最多的那条。
    const charLength = (value) => Array.from(String(value ?? "")).length;
    const longest = knownMessages.reduce(
      (best, item) => (charLength(item.text) > charLength(best.text) ? item : best),
      knownMessages[0],
    );
    checkEqual(reportAll.longestMessageChars, charLength(longest.text), "报告：最长一条字数 = 补充的长消息字数");
    checkEqual(reportAll.longestMessageFrom, "me", "报告：最长一条来自我（林一）");

    // 回复速度：4 条 demo 种子已经构成回复；补充消息交替发送。
    check(
      reportAll.myMedianReplyMinutes !== null,
      `报告：我的中位回复间隔有数据（实际 ${jsonText(reportAll.myMedianReplyMinutes)}）`,
    );
    check(
      reportAll.partnerMedianReplyMinutes !== null,
      `报告：TA 的中位回复间隔有数据（实际 ${jsonText(reportAll.partnerMedianReplyMinutes)}）`,
    );
    check(
      typeof reportAll.fastestReplySeconds === "number" && reportAll.fastestReplySeconds >= 0,
      `报告：最快一次回复秒数有数据（实际 ${jsonText(reportAll.fastestReplySeconds)}）`,
    );

    // 30 天 ≤ 全部：只断言关系，不和固定数字耦合。
    check(
      report30.totalMessages <= reportAll.totalMessages,
      `报告 30d：totalMessages ≤ all（${report30.totalMessages} ≤ ${reportAll.totalMessages}）`,
    );
    check(
      report30.myMessages <= reportAll.myMessages && report30.partnerMessages <= reportAll.partnerMessages,
      "报告 30d：双方消息数都 ≤ all 区间",
    );
    check(
      typeof reportAll.busiestHour === "number" && reportAll.busiestHour >= 0 && reportAll.busiestHour <= 23,
      `报告：最常聊的小时是 0–23 的数字（实际 ${jsonText(reportAll.busiestHour)}）`,
    );
    check(
      typeof reportAll.busiestWeekday === "number" && reportAll.busiestWeekday >= 0 && reportAll.busiestWeekday <= 6,
      `报告：最常聊的星期是 0–6 的数字（实际 ${jsonText(reportAll.busiestWeekday)}）`,
    );
    check(
      typeof reportAll.lateNightMessages === "number" && reportAll.lateNightMessages >= 0,
      `报告：凌晨消息数 ≥ 0（实际 ${jsonText(reportAll.lateNightMessages)}）`,
    );

    // 无情侣关系：space 200 + available=false；写接口 409 + LOVE_SPACE_REQUIRED_ERROR（§5）。
    const chenSpace = await getLoveSpace(chen.token);
    checkEqual(chenSpace?.available, false, "陈默 Space available=false（锁定页数据）");
    checkEqual(chenSpace?.info, null, "陈默 Space.info=null");
    const chenReport = await apiRaw("/api/love/report?range=all", { token: chen.token });
    checkEqual(chenReport.status, 409, "陈默 GET /api/love/report → 409");
    checkEqual(chenReport.data?.error, LOVE_SPACE_REQUIRED_ERROR, "陈默 report 409 文案 = LOVE_SPACE_REQUIRED_ERROR");
    const chenQuiz = await apiRaw("/api/love/quiz", { method: "POST", token: chen.token, body: {} });
    checkEqual(chenQuiz.status, 409, "陈默 POST /api/love/quiz → 409");
    checkEqual(chenQuiz.data?.error, LOVE_SPACE_REQUIRED_ERROR, "陈默 quiz 409 文案 = LOVE_SPACE_REQUIRED_ERROR");
    const chenCheckin = await apiRaw("/api/love/checkin", {
      method: "POST",
      token: chen.token,
      body: { moodId: LOVE_CHECKIN_MOODS[0].id },
    });
    checkEqual(chenCheckin.status, 409, "陈默 POST /api/love/checkin → 409");
    checkEqual(chenCheckin.data?.error, LOVE_SPACE_REQUIRED_ERROR, "陈默 checkin 409 文案 = LOVE_SPACE_REQUIRED_ERROR");
  });

  /* ══════════════ 4. 浏览器：登录（林一 UI 一键登录 + 苏晚 token 注入） ══════════════ */
  let linPage = null;
  let suPage = null;
  await phase("4. 双浏览器上下文：林一真实 UI 登录 + 苏晚独立上下文（§8.2-2）", null, async () => {
    browser = await chromium.launch({ headless: true });

    // 林一：走真实的「演示账号一键进入」登录路径（验证码 123456），拿回来的 token 同时给 API 用。
    const linContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    contexts.push(linContext);
    linPage = await linContext.newPage();
    trackPage(linPage, "lin-desktop");
    await linPage.goto(base, { waitUntil: "domcontentloaded" });
    await linPage.waitForSelector(".auth-shell", { timeout: 20000 });
    const demoCard = linPage.locator(".demo-account").filter({ hasText: DEMO.lin.phone }).first();
    await demoCard.waitFor({ state: "visible", timeout: 10000 });
    await demoCard.click();
    await waitForApp(linPage);
    const uiToken = await linPage.evaluate(() => localStorage.getItem("paopao_token"));
    check(Boolean(uiToken), "林一：演示账号一键登录（验证码 123456）成功进入应用");
    if (uiToken) lin.uiToken = uiToken;

    // 苏晚：独立 browser context，注入 API 登录 token（相互不共享 localStorage / cookie）。
    const suCreated = await createPage({ token: su.token, label: "su-desktop" });
    suPage = suCreated.page;
    await waitForApp(suPage);
    const suToken = await suPage.evaluate(() => localStorage.getItem("paopao_token"));
    checkEqual(suToken, su.token, "苏晚：独立 context 注入 token 后进入应用（与林一互不影响）");
    check(
      await linPage.evaluate(() => localStorage.getItem("paopao_token")) !== suToken,
      "双上下文 token 不同（真实两个账号）",
    );

    // 桌面默认会话：确保林一当前打开的是和苏晚的单聊（报告 / 系统消息断言依赖）。
    await openConversation(linPage, DEMO.su.name);
    await shot(linPage, "love-baseline-chat-desktop.png");
  });

  /* ══════════════ 5. 桌面入口 + 页头 + 4 tab（§8.2-3、§2、§3） ══════════════ */
  let loveSpaceForUi = null;
  await phase("5. 桌面 1440×900：侧栏「恋爱」入口 + 页头 + tab 切换（§2 / §3 / §8.2-3）", linPage, async () => {
    loveSpaceForUi = await getLoveSpace(lin.token);
    const expectedDaysLabel = loveDaysLabel(loveSpaceForUi.info.days);
    const anniversaryInfo = loveAnniversaryInfo(loveSpaceForUi.info.anniversary, Date.now());
    check(Boolean(anniversaryInfo), "页头倒计时：能用 loveAnniversaryInfo 算出下一个纪念日");

    // —— §2 入口①：桌面侧栏底部快捷栏「恋爱」——
    await openLoveSpace(linPage, { via: "dock" });
    check(true, "侧栏快捷栏「恋爱」入口可以打开恋爱空间整页视图");

    // client-ui polish：dock 有 8 格入口（含管理员 9 格），「恋爱」标签用 9px 字号且不能被省略号截断。
    const dockMetrics = await linPage.evaluate(() => {
      const button = document.querySelector('.sidebar-dock [data-testid="love-dock"]');
      const label = button?.querySelector(".discover-label");
      if (!button || !label) return null;
      const style = window.getComputedStyle(label);
      return {
        text: (label.textContent ?? "").trim(),
        fontSize: Number.parseFloat(style.fontSize),
        textOverflow: style.textOverflow,
        scrollWidth: label.scrollWidth,
        clientWidth: label.clientWidth,
        visible: label.getBoundingClientRect().width > 0,
      };
    });
    check(Boolean(dockMetrics), "侧栏快捷栏「恋爱」按钮上有 .discover-label 标签");
    if (dockMetrics) {
      checkEqual(dockMetrics.text, LOVE_SPACE_DOCK_LABEL, `dock 标签文案 = ${LOVE_SPACE_DOCK_LABEL}`);
      // 第十轮 dock 重构（dock.css）把快捷键标签统一成 11px 正字号，不再用 9px 压缩；
      // 这里只断言「现在还在可控范围、没有被压回 8px 或放大到破版」。
      check(
        dockMetrics.fontSize >= 10.5 && dockMetrics.fontSize <= 13,
        `dock 标签字号在 10.5–13px（dock.css 设计 11px；实际 ${dockMetrics.fontSize}px）`,
      );
      check(
        dockMetrics.visible && dockMetrics.scrollWidth <= dockMetrics.clientWidth + 1,
        `dock 标签「${LOVE_SPACE_DOCK_LABEL}」没有被省略/截断（scrollWidth ${dockMetrics.scrollWidth} ≤ clientWidth ${dockMetrics.clientWidth}，textOverflow=${dockMetrics.textOverflow}）`,
      );
    }
    await shot(linPage, "love-entry-dock.png");
    await closeLoveSpace(linPage);

    // —— §2 入口②：桌面收起后的图标条 ——
    await clickCandidate(
      linPage,
      [{ css: '[aria-label="收起会话列表"]' }, { role: "button", name: /收起会话列表|收起/ }],
      "收起会话列表按钮",
    );
    await linPage.waitForSelector(".sidebar.collapsed", { timeout: 6000 }).catch(() => undefined);
    const railEntry = await pick(linPage, entryCandidates("rail"), "收起图标条「恋爱」按钮", { timeout: 6000 });
    await railEntry.click();
    await waitLovePageOpen(linPage);
    check(true, "收起图标条「恋爱」入口可以打开恋爱空间（§2）");
    await shot(linPage, "love-entry-rail.png");
    await closeLoveSpace(linPage);
    await clickCandidate(
      linPage,
      [{ css: '[aria-label="展开会话列表"]' }, { role: "button", name: /展开会话列表|展开/ }],
      "展开会话列表按钮",
    );
    await linPage.waitForFunction(() => !document.querySelector(".sidebar.collapsed"), { timeout: 6000 }).catch(() => undefined);

    // —— §2 入口③：关系面板里的「恋爱空间」入口卡（仅情侣生效）——
    await openConversation(linPage, DEMO.su.name);
    await pick(
      linPage,
      [{ testid: "relationship-panel" }, { css: ".relationship-panel" }],
      "右侧关系面板",
      { timeout: 8000 },
    );
    // 顺手版之后桌面信息栏默认收起（App 的 info-panel-collapsed 默认 true），
    // 关系面板是「右侧细轨」；入口卡只存在于展开态，这里先点 rail 展开。
    const collapsedRail = linPage.locator(
      '[data-testid="relationship-panel"].collapsed .panel-rail-expand',
    );
    if (await collapsedRail.count()) {
      await collapsedRail.first().click();
      await linPage.waitForFunction(
        () => !document.querySelector('[data-testid="relationship-panel"]')?.classList.contains("collapsed"),
        { timeout: 6000 },
      ).catch(() => undefined);
      await sleep(300);
    }
    await clickCandidate(
      linPage,
      [
        { testid: "love-panel-entry-action" },
        { testid: "love-panel-entry" },
        { css: '[data-testid="relationship-panel"] button', hasText: LOVE_SPACE_NAME },
      ],
      "关系面板的「恋爱空间」入口卡",
    );
    await waitLovePageOpen(linPage);
    check(true, "关系面板「恋爱空间」入口卡可以打开恋爱空间（§2）");
    await shot(linPage, "love-entry-panel.png");
    await closeLoveSpace(linPage);

    // —— §2 入口④：⌘K 功能搜索 command love-space ——
    await linPage.keyboard.press(PALETTE_OPEN_KEYS);
    let palette = await pick(linPage, [{ testid: "search-palette" }], "⌘K 搜索面板", {
      timeout: 3000,
      optional: true,
    });
    if (!palette) {
      await clickCandidate(
        linPage,
        [{ css: ".search-box" }, { role: "button", name: /搜索/ }],
        "侧栏搜索框（⌘K 退路）",
      );
      palette = await pick(linPage, [{ testid: "search-palette" }], "⌘K 搜索面板", { timeout: 5000 });
    }
    const paletteInput = await pick(
      linPage,
      [{ testid: "palette-input" }, { css: ".palette-input" }],
      "⌘K 搜索输入框",
      { timeout: 4000 },
    );
    await paletteInput.fill("恋爱");
    await sleep(450);
    const paletteItem = await pick(
      linPage,
      [
        { css: '[data-testid="palette-item"]', hasText: LOVE_SPACE_NAME },
        { css: '[data-testid="palette-item"]', hasText: "恋爱" },
      ],
      `⌘K 搜索结果里的「${LOVE_SPACE_NAME}」`,
      { timeout: 6000 },
    );
    await shot(linPage, "love-entry-palette.png");
    await paletteItem.click();
    await waitLovePageOpen(linPage);
    check(true, "⌘K 搜索「恋爱」可以打开恋爱空间（command love-space，§2）");
    await closeLoveSpace(linPage);

    // —— 后续断言统一走侧栏快捷栏 ——
    await openLoveSpace(linPage, { via: "dock" });
    const root = await loveRoot(linPage);

    const text = await elementText(root);
    checkIncludes(text, LOVE_SPACE_NAME, "页头显示「恋爱空间」");
    checkIncludes(text, LOVE_SPACE_EYEBROW, `页头显示眉题 ${LOVE_SPACE_EYEBROW}`);
    checkIncludes(text, DEMO.su.name, "页头显示另一半名字「苏晚」");
    // LOVE_SPACE_TAGLINE 不是 §3 页面结构里强制的文案：有则记录，不做失败断言。
    if (!text.includes(LOVE_SPACE_TAGLINE)) warn(`页头没有 tagline「${LOVE_SPACE_TAGLINE}」（spec §3 未强制，不算失败）`);
    checkIncludes(text, expectedDaysLabel, `关系横幅显示「${expectedDaysLabel}」`);
    if (anniversaryInfo) {
      checkIncludes(text, anniversaryInfo.label, `关系横幅显示纪念日倒计时「${anniversaryInfo.label}」`);
    }

    // 数字胶囊（报告句数 / 上次默契分 / 一起打卡天数）——以接口真值断言。
    const preview = loveSpaceForUi.report;
    check(Boolean(preview), "Space.report 预览存在（关系横幅数字胶囊数据源）");
    if (preview) {
      checkIncludes(text, String(preview.totalMessages), `关系横幅含报告句数 ${preview.totalMessages}`);
    }


    // 4 个 tab：role=tablist、文案来自 shared/love.ts。
    const tabs = root.locator('[role="tab"]');
    checkEqual(await tabs.count(), LOVE_TABS.length, `tab 数量 = ${LOVE_TABS.length}（role=tab）`);
    const tabTexts = (await tabs.allInnerTexts().catch(() => [])).map(normalize);
    for (const tab of LOVE_TABS) {
      check(
        tabTexts.some((item) => item.includes(tab.label)),
        `tab「${tab.label}」存在（实际 ${jsonText(tabTexts)}）`,
      );
    }
    const tablist = await pick(root, [{ testid: "love-tablist" }, { role: "tablist" }, { css: ".love-tabs" }], "tablist 容器", { timeout: 4000 });
    check(Boolean(tablist), "tab 容器 role=tablist（键盘可达的前置）");

    await shot(linPage, "love-report-desktop.png");

    // 逐个 tab 切换（切到哪个 tab 拉哪个数据）。
    for (const tab of LOVE_TABS) {
      await openLoveTab(linPage, tab);
      check(true, `切换到「${tab.label}」tab 且内容区加载成功`);
      if (tab.id === "quiz") await shot(linPage, "love-quiz-intro.png");
      // 海报模板截图统一在 §8 里出（避免同一文件名拍两次）。
      if (tab.id === "checkin") await shot(linPage, "love-checkin-desktop.png");
    }

    // Esc 关闭：回到聊天（§2「关闭：页面左上返回按钮 / Esc，回到聊天」）。
    await openLoveTab(linPage, LOVE_TABS[0]);
    await closeLoveSpace(linPage);
    const closed = await loveRoot(linPage, { timeout: 1200 }).then(() => false).catch(() => true);
    check(closed, "Esc 关闭恋爱空间后页面退出（回到聊天）");
    const chatVisible = await linPage.locator(".chat, [data-testid='chat']").first().isVisible().catch(() => false);
    check(chatVisible, "关闭恋爱空间后聊天页可见");

    // 再次打开，做报告断言用。
    await openLoveSpace(linPage, { via: "dock" });
    await waitLovePageOpen(linPage);
  });

  /* ══════════════ 6. 恋爱报告（§3.1 / §8.2-3） ══════════════ */
  await phase("6. 恋爱报告：数字 / 习惯 / 表达 / 回复速度 / 30 天切换（§3.1 / §8.2-3）", linPage, async () => {
    const reportAll = await getLoveReport(lin.token, "all");
    const report30 = await getLoveReport(lin.token, "30d");

    await openLoveTab(linPage, LOVE_TABS[0]);
    const root = await loveRoot(linPage);
    const text = await elementText(root);
    checkIncludes(text, "我们说过的话", "报告页有「我们说过的话」卡片（§3.1）");
    if (!text.includes(LOVE_REPORT_TITLE)) warn(`报告页没有标题「${LOVE_REPORT_TITLE}」（spec §3.1 未强制用该常量做标题）`);

    // 区间切换控件。
    for (const range of ["all", "30d"]) {
      const rangeDef = LOVE_REPORT_RANGES.find((item) => item.id === range);
      const rangeLocator = await pick(
        root,
        [
          { testid: `love-report-range-${range}` },
          { role: "tab", name: rangeDef.label },
          { css: ".love-report-range button", hasText: rangeDef.label },
          { css: ".love-range-tab", hasText: rangeDef.label },
          { text: rangeDef.label },
        ],
        `报告区间「${rangeDef.label}」`,
        { timeout: 5000 },
      );
      check(Boolean(rangeLocator), `报告区间切换控件「${rangeDef.label}」存在`);
    }

    // 数字：data-testid 优先；缺失时按「我们说过的话」卡片内的数字做行为级兜底。
    const totalLocator = await pick(
      root,
      [{ testid: "love-report-total" }, { css: ".love-report-total" }],
      "报告总数节点",
      { timeout: 2500, optional: true },
    );
    if (totalLocator) {
      checkEqual(numberFrom(await elementText(totalLocator)), reportAll.totalMessages, "报告卡：总消息数 = 接口 totalMessages");
    } else {
      const card = await numbersInCardByHeading(linPage, "我们说过的话");
      check(
        Boolean(card) && card.numbers.includes(reportAll.totalMessages),
        "报告卡「我们说过的话」显示总消息数（data-testid 缺失，按卡片数字兜底）",
        `期望数字 ${reportAll.totalMessages}，实际 ${jsonText(card)}`,
      );
    }
    for (const [id, expected, label] of [
      ["love-report-mine", reportAll.myMessages, "我的消息数"],
      ["love-report-partner", reportAll.partnerMessages, "TA 的消息数"],
    ]) {
      const locator = await pick(root, [{ testid: id }], `${label}节点`, { timeout: 1800, optional: true });
      if (locator) {
        checkEqual(numberFrom(await elementText(locator)), expected, `报告卡：${label} = ${expected}`);
      } else {
        checkIncludes(text, String(expected), `报告卡显示${label} ${expected}（data-testid=${id} 缺失）`);
      }
    }

    // 聊天习惯 / 表达 / 回复速度的文案（数字都由接口真值映射到 shared 纯函数）。
    checkIncludes(text, loveHourLabel(reportAll.busiestHour), `报告：最常聊的小时文案「${loveHourLabel(reportAll.busiestHour)}」`);
    checkIncludes(text, loveWeekdayLabel(reportAll.busiestWeekday), `报告：最常聊的星期文案「${loveWeekdayLabel(reportAll.busiestWeekday)}」`);
    checkIncludes(text, DEMO_SEED_MESSAGES[0].text.slice(0, LOVE_REPORT_PREVIEW_MAX), "报告：显示第一句话预览");
    for (const keyword of LOVE_REPORT_KEYWORDS) {
      const entry = (reportAll.keywords ?? []).find((item) => item.id === keyword.id);
      if (!entry || entry.count <= 0) continue;
      checkIncludes(text, `${keyword.label}`, `报告：关键词「${keyword.label}」出现`);
      checkIncludes(text, `${entry.count} 次`, `报告：关键词「${keyword.label}」计数显示「${entry.count} 次」`);
    }
    check(
      (reportAll.topEmoji ?? []).length === 0 || text.includes(String(reportAll.topEmoji[0].emoji)),
      `报告：显示 Top emoji（期望含 ${jsonText(reportAll.topEmoji?.[0]?.emoji)}）`,
    );
    checkIncludes(text, loveReplyLabel(reportAll.myMedianReplyMinutes), `报告：我的中位回复间隔文案「${loveReplyLabel(reportAll.myMedianReplyMinutes)}」`);
    checkIncludes(text, loveReplyLabel(reportAll.partnerMedianReplyMinutes), `报告：TA 的中位回复间隔文案「${loveReplyLabel(reportAll.partnerMedianReplyMinutes)}」`);
    checkIncludes(text, String(reportAll.longestMessageChars), `报告：最长一条字数 ${reportAll.longestMessageChars} 有展示`);

    // client-ui polish：「平均每天」服务端只保留 1 位小数（16/542 → 0），UI 要显示「不到 0.1」而不是「0」。
    const averagePerDay = reportAll.averageMessagesPerDay;
    if (reportAll.totalMessages > 0 && Number.isFinite(averagePerDay) && averagePerDay < 1) {
      checkIncludes(
        text,
        "不到 0.1",
        `报告：平均每天 ${averagePerDay} 条（服务端 1 位小数）显示「不到 0.1 条」而不是「0 条」`,
      );
    } else {
      checkIncludes(text, "平均每天", "报告：显示「平均每天」卡片");
    }
    checkNotIncludes(text, "基于最近", "报告：未截断时不显示「基于最近 N 条文字消息」说明");

    // 30 天切换：重新拉 /api/love/report?range=30d，数字 ≤ all。
    const range30 = await pick(
      root,
      [
        { testid: "love-report-range-30d" },
        { role: "tab", name: "最近 30 天" },
        { css: ".love-report-range button", hasText: "最近 30 天" },
        { text: "最近 30 天", exact: true },
      ],
      "报告区间「最近 30 天」",
      { timeout: 5000 },
    );
    await range30.click();
    await sleep(700);
    const total30Locator = await pick(
      root,
      [{ testid: "love-report-total" }, { css: ".love-report-total" }],
      "报告 30d 总数节点",
      { timeout: 2500, optional: true },
    );
    if (total30Locator) {
      const shown = numberFrom(await elementText(total30Locator));
      checkEqual(shown, report30.totalMessages, "报告 30d：UI 总数 = 接口 30d totalMessages");
      check(shown === null || shown <= reportAll.totalMessages, `报告 30d：UI 总数 ≤ all（${shown} ≤ ${reportAll.totalMessages}）`);
    } else {
      check(report30.totalMessages <= reportAll.totalMessages, `报告 30d：totalMessages ≤ all（${report30.totalMessages} ≤ ${reportAll.totalMessages}）`);
    }
    checkEqual(report30.daysTogether, reportAll.daysTogether, "报告 30d：页头天数仍是关系总天数");
    await shot(linPage, "love-report-30d.png");

    // 切回全部（后续截图 / 断言使用可预期的状态）。
    const rangeAll = await pick(
      root,
      [
        { testid: "love-report-range-all" },
        { role: "tab", name: "全部" },
        { css: ".love-report-range button", hasText: "全部" },
      ],
      "报告区间「全部」",
      { timeout: 5000 },
    );
    await rangeAll.click();
    await sleep(500);
  });

  /* ══════════════ 7. 情侣默契测试全链路（§3.2 / §8.2-4） ══════════════ */
  await phase("7. 默契测试：开始 → 双方答题 → 100 分结果 → 系统消息 + 历史（§3.2 / §8.2-4）", linPage, async () => {
    const spaceBefore = await getLoveSpace(lin.token);
    checkEqual(spaceBefore.quiz?.current, null, "默契测试：进入时没有进行中的一轮");
    checkEqual((spaceBefore.quiz?.history ?? []).length, 0, "默契测试：历史为空");

    // 不依赖上一段是否把页面留在恋爱空间（--only 分段复跑时也能单独跑）。
    await openLoveSpace(linPage, { via: "dock" });
    await openLoveTab(linPage, LOVE_TABS[1]);
    let text = await loveRootText(linPage);
    checkIncludes(text, LOVE_QUIZ_INTRO, "默契测试：介绍卡文案 LOVE_QUIZ_INTRO");
    checkIncludes(text, LOVE_QUIZ_NO_HISTORY, "默契测试：历史为空时显示「还没有完成过一轮」");

    // 林一开始一轮。
    await clickCandidate(
      linPage,
      [
        { testid: "love-quiz-start" },
        { role: "button", name: LOVE_QUIZ_START },
        { role: "button", name: /开始/ },
        { css: ".love-quiz-start" },
      ],
      `「${LOVE_QUIZ_START}」按钮`,
    );
    const round = await waitForValue(
      "quiz.current 出现",
      () => getLoveSpace(lin.token),
      (space) => Boolean(space.quiz?.current),
      { timeout: 10000 },
    );
    const current = round.quiz.current;
    const expectedQuestionIds = loveQuizQuestionIdsForRound(0);
    checkEqual(current?.questionIds?.length, LOVE_QUIZ_ROUND_SIZE, `一轮 ${LOVE_QUIZ_ROUND_SIZE} 题`);
    check(
      (current?.questionIds ?? []).every((id) => Boolean(loveQuizQuestion(id))),
      "一轮 8 题的题目 id 全部来自 shared/love.ts 题库",
    );
    checkEqual(current?.questionIds, expectedQuestionIds, "题目 id = loveQuizQuestionIdsForRound(0)（轮转抽题）");
    checkEqual(current?.index, 1, "轮次 index = 1（从 1 开始）");
    checkEqual(current?.status, "open", "新开一轮 status=open");
    checkEqual(current?.mySubmitted, false, "新开一轮：我未作答");
    checkEqual(current?.partnerSubmitted, false, "新开一轮：对方未作答");
    checkEqual(current?.result, undefined, "对方未交卷前不返回 result（答案不泄露）");

    // 开始一轮是异步请求：先等答题界面渲染出来（「正在开始…」→ 第 1 题）。
    await waitLoveRootContains(linPage, "第 1", "林一答题界面出现（第 1 题）", { timeout: 10000 });
    await waitForValue(
      "林一答题界面进度为第 1 / 8 题",
      () => loveRootText(linPage).catch(() => ""),
      (value) => progressAfter(value, 1, LOVE_QUIZ_ROUND_SIZE),
      { timeout: 8000 },
    );

    // 林一逐题作答（全选第一个），每答一题验证进度文案与题干。
    const total = current.questionIds.length;
    for (let index = 0; index < total; index += 1) {
      const questionId = current.questionIds[index];
      const question = loveQuizQuestion(questionId);
      const progress = new RegExp(`第\\s*${index + 1}\\s*/\\s*${total}\\s*题`);
      const rootTextNow = await loveRootText(linPage);
      checkMatch(rootTextNow, progress, `答题进度：第 ${index + 1} / ${total} 题`);
      checkIncludes(rootTextNow, question.text, `第 ${index + 1} 题题干来自 shared 题库`);
      if (index === 0) await shot(linPage, "love-quiz-question.png");

      const option = question.options[0];
      await clickCandidate(
        linPage,
        [
          { css: `[data-testid="love-quiz-option"][data-option-id="${option.id}"]` },
          { css: `[data-option-id="${option.id}"]` },
          { css: ".love-quiz-option", index: 0 },
          { role: "button", name: new RegExp(escapeRegExp(option.label)) },
          { css: ".love-quiz-options button", index: 0 },
        ],
        `第 ${index + 1} 题的选项 ${option.id}（${option.label}）`,
      );
      await settle();

      if (index < total - 1) {
        // 若有实现是「选中自动下一题」，这里就不再点「下一题」。
        const advanced = progressAfter(await loveRootText(linPage), index + 2, total);
        if (!advanced) {
          await clickCandidate(
            linPage,
            [
              { testid: "love-quiz-next" },
              { role: "button", name: /下一题|下一步/ },
              { css: ".love-quiz-next" },
            ],
            "「下一题」按钮",
          );
          await waitForValue(
            `第 ${index + 2} 题出现`,
            () => loveRootText(linPage).catch(() => ""),
            (value) => progressAfter(value, index + 2, total),
            { timeout: 6000 },
          );
        }
      }
    }

    // 提交答案。
    await clickCandidate(
      linPage,
      [
        { testid: "love-quiz-submit" },
        { role: "button", name: LOVE_QUIZ_SUBMIT },
        { css: ".love-quiz-submit" },
      ],
      `「${LOVE_QUIZ_SUBMIT}」按钮`,
    );
    await settle();
    const afterSubmit = await waitForValue(
      "我提交后状态",
      () => getLoveSpace(lin.token),
      (space) => space.quiz?.current?.mySubmitted === true,
      { timeout: 10000 },
    );
    checkEqual(afterSubmit.quiz.current.mySubmitted, true, "林一提交后：mySubmitted=true");
    checkEqual(afterSubmit.quiz.current.partnerSubmitted, false, "林一提交后：partnerSubmitted=false");
    checkEqual(afterSubmit.quiz.current.result, undefined, "林一提交后、对方未交卷前仍拿不到 result");

    text = await loveRootText(linPage);
    checkIncludes(text, LOVE_QUIZ_WAITING, "林一提交后显示等待对方文案 LOVE_QUIZ_WAITING");
    checkIncludes(text, LOVE_QUIZ_WAITING_BODY, "林一提交后显示等待说明 LOVE_QUIZ_WAITING_BODY");
    await shot(linPage, "love-quiz-waiting.png");

    // 苏晚独立上下文：打开恋爱空间 → 默契测试 → 同样全选第一个。
    await openLoveSpace(suPage, { via: "dock" });
    await openLoveTab(suPage, LOVE_TABS[1]);
    let suText = await loveRootText(suPage);
    checkMatch(suText, /第\s*1\s*\/\s*8\s*题/, "苏晚看到答题界面且进度为第 1 / 8 题（未作答状态）");
    for (let index = 0; index < total; index += 1) {
      const question = loveQuizQuestion(current.questionIds[index]);
      checkIncludes(await loveRootText(suPage), question.text, `苏晚第 ${index + 1} 题题干正确`);
      await clickCandidate(
        suPage,
        [
          { css: `[data-testid="love-quiz-option"][data-option-id="a"]` },
          { css: `[data-option-id="a"]` },
          { css: ".love-quiz-option", index: 0 },
          { css: ".love-quiz-options button", index: 0 },
        ],
        `苏晚第 ${index + 1} 题的选项 a`,
      );
      await settle();
      if (index < total - 1) {
        const advanced = progressAfter(await loveRootText(suPage), index + 2, total);
        if (!advanced) {
          await clickCandidate(
            suPage,
            [
              { testid: "love-quiz-next" },
              { role: "button", name: /下一题|下一步/ },
              { css: ".love-quiz-next" },
            ],
            "苏晚「下一题」按钮",
          );
          await waitForValue(
            `苏晚第 ${index + 2} 题出现`,
            () => loveRootText(suPage).catch(() => ""),
            (value) => progressAfter(value, index + 2, total),
            { timeout: 6000 },
          );
        }
      }
    }
    // 林一页留着「等 TA 答完」；苏晚交卷瞬间 WS 会广播 quiz-done，
    // toast 只显示几秒，所以监听必须在点击提交之前挂上。
    const expectedQuizToast = loveEventToast("quiz-done", DEMO.su.name, { score: 100 });
    const quizToastWatcher = waitBodyContains(linPage, expectedQuizToast, "林一收到默契分 toast", {
      timeout: 25000,
    })
      .then(() => true)
      .catch(() => false);

    await clickCandidate(
      suPage,
      [
        { testid: "love-quiz-submit" },
        { role: "button", name: LOVE_QUIZ_SUBMIT },
        { css: ".love-quiz-submit" },
      ],
      `苏晚「${LOVE_QUIZ_SUBMIT}」按钮`,
    );

    const done = await waitForValue(
      "双方交卷后 result",
      () => getLoveSpace(su.token),
      (space) => space.quiz?.current?.status === "done",
      { timeout: 12000 },
    );
    const result = done.quiz.current.result;
    const expectedTier = loveQuizTierFor(100);
    checkEqual(result?.score, 100, "默契分 = 100（双方都选第一个）");
    checkEqual(result?.matched, LOVE_QUIZ_ROUND_SIZE, `逐题匹配数 = ${LOVE_QUIZ_ROUND_SIZE}`);
    checkEqual(result?.total, LOVE_QUIZ_ROUND_SIZE, `总题数 = ${LOVE_QUIZ_ROUND_SIZE}`);
    checkEqual(result?.tierTitle, expectedTier.title, `档位标题 = ${expectedTier.title}`);
    checkEqual(result?.tierSubtitle, expectedTier.subtitle, `档位副标题 = ${expectedTier.subtitle}`);
    checkEqual(result?.tierEmoji, expectedTier.emoji, `档位 emoji = ${expectedTier.emoji}`);
    checkEqual(result?.details?.length, LOVE_QUIZ_ROUND_SIZE, "逐题比对 detail 条数 = 8");
    checkEqual(
      (result?.details ?? []).every((item) => item.matched === true),
      true,
      "逐题比对：8 题全部 matched=true",
    );
    checkEqual((result?.details ?? []).map((item) => item.questionId), expectedQuestionIds, "逐题比对顺序 = 本轮题目顺序");

    // 苏晚页面结果渲染。
    suText = await waitLoveRootContains(suPage, expectedTier.title, "苏晚页出现默契分结果（天造地设）", {
      timeout: 12000,
    });
    checkIncludes(suText, LOVE_QUIZ_RESULT_LEAD, `结果页显示「${LOVE_QUIZ_RESULT_LEAD}」`);
    checkIncludes(suText, expectedTier.title, `结果页显示档位「${expectedTier.title}」`);
    checkIncludes(suText, expectedTier.subtitle, `结果页显示档位说明「${expectedTier.subtitle}」`);
    checkIncludes(suText, LOVE_QUIZ_MATCHED, `结果页显示逐题匹配文案「${LOVE_QUIZ_MATCHED}」`);
    checkNotIncludes(suText, LOVE_QUIZ_DIFFERENT, "全对时结果页不出现「答案不一样」");
    const matchedNodes = await suPage.locator('[data-testid="love-quiz-detail"][data-matched="true"]').count();
    checkEqual(matchedNodes, LOVE_QUIZ_ROUND_SIZE, "结果页 8 个 detail 节点 data-matched=true");
    const again = await pick(
      suPage,
      [
        { testid: "love-quiz-again" },
        { role: "button", name: LOVE_QUIZ_AGAIN },
      ],
      `「${LOVE_QUIZ_AGAIN}」按钮`,
      { timeout: 4000 },
    );
    check(Boolean(again), `结果页有「${LOVE_QUIZ_AGAIN}」按钮`);
    await shot(suPage, "love-quiz-result.png");

    // 历史口径（server-api 契约）：current 是「最新一轮」（open / done 都算），history 排除 current。
    // 所以首轮刚答完：current.status=done、history 为空；点「再来一轮」后 history 才出现这一轮。
    const linDone = await getLoveSpace(lin.token);
    checkEqual(linDone.quiz?.current?.status, "done", "林一视角：current 是刚答完的一轮（status=done）");
    checkEqual(linDone.quiz?.history?.length, 0, "首轮答完后 history 为空（current 不重复计入历史）");
    checkEqual(linDone.quiz?.lastScore, 100, "Space.quiz.lastScore = 100（关系横幅数字胶囊）");
    checkEqual(LOVE_QUIZ_HISTORY_LIMIT, 10, `历史保留轮数契约 = 10（LOVE_QUIZ_HISTORY_LIMIT=${LOVE_QUIZ_HISTORY_LIMIT}）`);

    // 林一实时刷新出结果（对方交卷后 WS 广播 quiz-done）。
    const linResultText = await waitLoveRootContains(
      linPage,
      expectedTier.title,
      "林一实时收到结果（天造地设）",
      { timeout: 15000 },
    );
    checkIncludes(linResultText, String(100), "林一实时结果页显示默契分 100");
    checkIncludes(linResultText, expectedTier.title, "林一实时结果页显示档位");
    await shot(linPage, "love-quiz-result-lin.png");
    check(await quizToastWatcher, `林一收到 quiz-done toast「${expectedQuizToast}」（页面打开时实时提示，§6）`);

    // 系统消息：双方聊天里都能看到「默契分：100 分 · 天造地设」（§3.2）。
    await closeLoveSpace(linPage);
    await openConversation(linPage, DEMO.su.name);
    const chatText = normalize(await linPage.locator(".chat, [data-testid='chat']").first().innerText().catch(() => ""));
    checkIncludes(chatText, "默契分", "林一聊天里出现系统消息（含「默契分」）");
    checkIncludes(chatText, String(100), "林一聊天系统消息含 100 分");
    checkIncludes(chatText, expectedTier.title, `林一聊天系统消息含档位「${expectedTier.title}」`);

    await closeLoveSpace(suPage);
    await openConversation(suPage, DEMO.lin.name).catch(async () => {
      // 苏晚侧会话列表里林一可能叫别的备注；用第一个会话兜底。
      await suPage.locator(".conversation").first().click();
      await sleep(600);
    });
    const suChatText = normalize(await suPage.locator(".chat, [data-testid='chat']").first().innerText().catch(() => ""));
    checkIncludes(suChatText, "默契分", "苏晚聊天里也能看到系统消息（含「默契分」）");
    checkIncludes(suChatText, expectedTier.title, "苏晚聊天系统消息含档位");

    // 再来一轮（§3.2）：林一重新打开恋爱空间 → 默契测试 tab → 点「再来一轮」。
    await openLoveSpace(linPage, { via: "dock" });
    await openLoveTab(linPage, LOVE_TABS[1]);
    await clickCandidate(
      linPage,
      [
        { testid: "love-quiz-again" },
        { role: "button", name: LOVE_QUIZ_AGAIN },
        { css: ".love-quiz-again" },
      ],
      `「${LOVE_QUIZ_AGAIN}」按钮`,
    );
    const afterAgain = await waitForValue(
      "再来一轮：新 current open",
      () => getLoveSpace(lin.token),
      (space) => space.quiz?.current?.status === "open" && space.quiz.current.index === 2,
      { timeout: 10000 },
    );
    checkEqual(afterAgain.quiz.current.index, 2, "再来一轮：新 current.index = 2");
    checkEqual(afterAgain.quiz.history?.length, 1, "再来一轮后历史记录 = 1 轮");
    checkEqual(afterAgain.quiz.history?.[0]?.score, 100, "历史第一轮分数 = 100");
    checkEqual(afterAgain.quiz.history?.[0]?.tierTitle, expectedTier.title, "历史第一轮档位 = 天造地设");
    checkEqual(afterAgain.quiz.lastScore, 100, "再来一轮后 lastScore 仍 = 100（历史最近一次）");
    const rotatedIds = loveQuizQuestionIdsForRound(1);
    checkEqual(afterAgain.quiz.current.questionIds, rotatedIds, "再来一轮题号轮转 = loveQuizQuestionIdsForRound(1)");
    // 点「再来一轮」后 UI 从结果页切到答题页，历史卡在答题页底部；等一次渲染再数。
    await linPage
      .waitForFunction(
        () =>
          document.querySelectorAll('[data-testid="love-quiz-history-item"]').length >= 1 ||
          /第\s*1\s*\/\s*8\s*题/.test(document.body?.innerText ?? ""),
        { timeout: 10000 },
      )
      .catch(() => undefined);
    const historyNodes = await linPage
      .locator('[data-testid="love-quiz-history-item"]')
      .count()
      .catch(() => 0);
    const historyCardText = normalize(
      await linPage
        .locator('[data-testid="love-quiz-history-item"]')
        .first()
        .innerText()
        .catch(() => ""),
    );
    check(
      historyNodes >= 1,
      "默契测试页历史列表出现上一轮",
      `期望 ≥1 个 [data-testid="love-quiz-history-item"]，实际 ${historyNodes} 个（历史卡文案「${truncate(historyCardText)}」）`,
    );
    checkIncludes(historyCardText, String(100), "历史卡里上一轮分数 = 100");
    await shot(linPage, "love-quiz-history.png");
  });

  /* ═════════════＝ 8. 纪念日海报（§3.3 / §8.2-5） ══════════════ */
  await phase("8. 纪念日海报：4 模板 canvas / 深色取样 / 保存下载 / 记住模板（§3.3 / §8.2-5）", linPage, async () => {
    const space = await getLoveSpace(lin.token);
    const days = space.info.days;
    await openLoveSpace(linPage, { via: "dock" });
    await openLoveTab(linPage, LOVE_TABS[2]);

    const canvasLocator = await pick(
      linPage,
      [
        { testid: "love-poster-canvas" },
        { css: ".love-poster canvas" },
        { css: "canvas" },
      ],
      "海报 canvas",
      { timeout: 8000 },
    );
    const canvasSize = await canvasLocator.evaluate((element) => ({
      width: element.width,
      height: element.height,
    })).catch(() => ({ width: 0, height: 0 }));
    checkEqual(canvasSize.width, LOVE_POSTER_WIDTH, `canvas 宽 = ${LOVE_POSTER_WIDTH}（§3.3）`);
    checkEqual(canvasSize.height, LOVE_POSTER_HEIGHT, `canvas 高 = ${LOVE_POSTER_HEIGHT}（3:4）`);

    const dataUrlLength = () => canvasLocator.evaluate((element) => element.toDataURL("image/png").length);
    const initialLength = await dataUrlLength();
    check(initialLength > 5000, `canvas 初始非空白（toDataURL 长度 ${initialLength} > 5000）`);

    // 4 个模板：点选即重绘、非空白、记住模板。
    const templateIds = [];
    for (const template of LOVE_POSTER_TEMPLATES) {
      templateIds.push(template.id);
      await clickCandidate(
        linPage,
        [
          { testid: `love-poster-template-${template.id}` },
          { role: "button", name: template.label },
          { css: ".love-poster-template", hasText: template.label },
          { css: ".love-poster-templates button", hasText: template.label },
        ],
        `海报模板「${template.label}」`,
        { timeout: 6000 },
      );
      await sleep(400);
      const length = await dataUrlLength();
      check(length > 5000, `模板「${template.label}」canvas 非空白（长度 ${length}）`);
      const stored = await linPage.evaluate((key) => localStorage.getItem(key), LOVE_POSTER_STORAGE_KEY);
      checkEqual(stored, template.id, `点选模板后 localStorage[${LOVE_POSTER_STORAGE_KEY}] = ${template.id}`);
      await shot(linPage, `love-poster-${template.id}.png`);

      // 深色底模板（starry / distance）：canvas 取样证明背景深、文字浅（§3.3 保真要求）。
      if (template.id === "starry" || template.id === "distance") {
        const hexToRgb = (hex) => {
          const value = hex.replace("#", "");
          return [
            Number.parseInt(value.slice(0, 2), 16),
            Number.parseInt(value.slice(2, 4), 16),
            Number.parseInt(value.slice(4, 6), 16),
          ];
        };
        const bg = hexToRgb(template.background[0]);
        const ink = hexToRgb(template.ink);
        const sample = await canvasLocator.evaluate(
          (element, { bgRgb, inkRgb }) => {
            const context = element.getContext("2d");
            const { width, height } = element;
            const image = context.getImageData(0, 0, width, height).data;
            const close = (index, rgb, tolerance) =>
              Math.abs(image[index] - rgb[0]) <= tolerance &&
              Math.abs(image[index + 1] - rgb[1]) <= tolerance &&
              Math.abs(image[index + 2] - rgb[2]) <= tolerance;
            const corner = { r: image[0], g: image[1], b: image[2] };
            let inkPixels = 0;
            for (let y = 0; y < height; y += 4) {
              for (let x = 0; x < width; x += 4) {
                const index = (y * width + x) * 4;
                if (close(index, inkRgb, 40)) inkPixels += 1;
              }
            }
            const bgClose =
              Math.abs(corner.r - bgRgb[0]) <= 60 &&
              Math.abs(corner.g - bgRgb[1]) <= 60 &&
              Math.abs(corner.b - bgRgb[2]) <= 60;
            return { corner, inkPixels, bgClose };
          },
          { bgRgb: bg, inkRgb: ink },
        );
        check(sample.bgClose, `模板「${template.label}」canvas 左上角背景 ≈ ${template.background[0]}（实际 ${jsonText(sample.corner)}）`);
        check(sample.inkPixels > 30, `模板「${template.label}」canvas 取样到文字墨色 ${template.ink}（${sample.inkPixels} 个采样像素）`);
        const luminance = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        check(luminance(bg) < 0.35, `模板「${template.label}」背景是深色（亮度 ${luminance(bg).toFixed(2)} < 0.35）`);
        check(luminance(ink) > 0.55, `模板「${template.label}」文字是浅色（亮度 ${luminance(ink).toFixed(2)} > 0.55）`);
      }
    }
    checkEqual(templateIds, LOVE_POSTER_TEMPLATES.map((item) => item.id), "4 个模板全部可切换");

    // client-ui polish：海报天数里程碑（第 520 天等）点一下就把海报天数换成那一天，可「回到今天」。
    const milestones = loveReachedMilestones(days);
    if (milestones.length === 0) {
      warn(`在一起 ${days} 天还没到第 100 天里程碑，跳过里程碑点击断言`);
    } else {
      const milestone = milestones[0];
      const beforeMilestone = await dataUrlLength();
      const milestoneChip = await pick(
        linPage,
        [
          { role: "button", name: `第 ${milestone.days} 天` },
          { css: ".love-chip", hasText: `第 ${milestone.days} 天` },
        ],
        `海报里程碑「第 ${milestone.days} 天」`,
        { timeout: 5000 },
      );
      await milestoneChip.click();
      await sleep(600);
      checkEqual(
        await milestoneChip.getAttribute("aria-pressed").catch(() => null),
        "true",
        `点里程碑「第 ${milestone.days} 天」后 aria-pressed=true（天数已覆盖）`,
      );
      const afterMilestone = await dataUrlLength();
      check(afterMilestone !== beforeMilestone, "点里程碑后 canvas 重绘（toDataURL 变化）");
      checkIncludes(
        await loveRootText(linPage),
        `第 ${milestone.days} 天`,
        `海报页显示覆盖后的天数「第 ${milestone.days} 天」`,
      );
      // 端到端证明：此时保存的文件名天数 = 里程碑天数。
      const milestoneTemplateId =
        (await linPage.evaluate((key) => localStorage.getItem(key), LOVE_POSTER_STORAGE_KEY)) ??
        LOVE_POSTER_TEMPLATES[0].id;
      const expectedMilestoneFile = lovePosterFileName({
        myName: lin.user?.name ?? DEMO.lin.name,
        partnerName: su.user?.name ?? DEMO.su.name,
        days: milestone.days,
        templateId: milestoneTemplateId,
      });
      const saveBtnForMilestone = await pick(
        linPage,
        [{ testid: "love-poster-save" }, { role: "button", name: /保存图片|保存/ }],
        "「保存图片」按钮（里程碑天数）",
        { timeout: 5000 },
      );
      let milestoneDownload = null;
      try {
        const downloadPromise = linPage.waitForEvent("download", { timeout: 15000 });
        await saveBtnForMilestone.click();
        milestoneDownload = await downloadPromise;
      } catch (error) {
        check(false, "里程碑天数保存图片触发 download", `等待 download 超时：${error.message}`);
      }
      if (milestoneDownload) {
        checkEqual(
          milestoneDownload.suggestedFilename(),
          expectedMilestoneFile,
          `里程碑天数下载文件名 = ${expectedMilestoneFile}`,
        );
        const milestoneFile = path.join(SHOTS_DIR, "love-poster-milestone-520.png");
        await milestoneDownload.saveAs(milestoneFile).catch(() => undefined);
        if (existsSync(milestoneFile)) {
          shots.push(milestoneFile);
          console.log(`  📸 ${milestoneFile}`);
        }
      }
      await shot(linPage, "love-poster-milestone.png");
      // 回到今天：天数恢复关系总天数。
      const backToToday = await pick(
        linPage,
        [
          { role: "button", name: "回到今天" },
          { css: ".love-chip", hasText: "回到今天" },
        ],
        "「回到今天」按钮",
        { timeout: 4000, optional: true },
      );
      if (backToToday) {
        await backToToday.click();
        await sleep(500);
        const chips = await linPage.$$eval(".love-chip", (nodes) =>
          nodes.map((node) => ({ text: (node.textContent ?? "").trim(), pressed: node.getAttribute("aria-pressed") })),
        );
        const pressedMilestone = chips.find((chip) => chip.pressed === "true");
        check(
          !pressedMilestone || !/^第 \d+ 天$/.test(pressedMilestone.text),
          "点「回到今天」后里程碑不再处于选中态（天数回到今天）",
          `实际选中：${truncate(jsonText(pressedMilestone))}`,
        );
      }
      checkIncludes(await loveRootText(linPage), `第 ${milestone.days} 天`, "回到今天后里程碑列表仍显示可达天数");
    }

    // 自定义标题 + 预设文案（§3.3）。
    const titleInput = await pick(
      linPage,
      [
        { testid: "love-poster-title" },
        { css: ".love-poster-title input" },
        { css: ".love-poster-form input" },
        { css: ".love-poster input[type='text']" },
      ],
      "海报标题输入框",
      { timeout: 4000, optional: true },
    );
    if (titleInput) {
      const before = await dataUrlLength();
      const customTitle = "我们的第 520 天";
      await titleInput.fill(customTitle.slice(0, LOVE_POSTER_TITLE_MAX));
      await sleep(500);
      const after = await dataUrlLength();
      check(after !== before, "自定义标题后 canvas 重新绘制（toDataURL 变化）");
      const maxLengthAttr = await titleInput.getAttribute("maxlength").catch(() => null);
      check(
        maxLengthAttr === null || Number(maxLengthAttr) <= LOVE_POSTER_TITLE_MAX,
        `标题输入限制 ≤ ${LOVE_POSTER_TITLE_MAX} 字（maxlength=${maxLengthAttr ?? "未设置（由代码截断）"}）`,
      );
      const preset = await pick(
        linPage,
        [
          { testid: "love-poster-title-preset" },
          { css: ".love-poster-presets button" },
          { role: "button", name: LOVE_POSTER_TEXTS[0] },
        ],
        "海报预设文案按钮",
        { timeout: 3000, optional: true },
      );
      if (preset) {
        await preset.click();
        await sleep(400);
        const value = await titleInput.inputValue();
        checkEqual(value, LOVE_POSTER_TEXTS[0], "点预设文案后标题 = LOVE_POSTER_TEXTS[0]");
      } else {
        checkIncludes(await loveRootText(linPage), LOVE_POSTER_TEXTS[0], "海报页显示预设文案 LOVE_POSTER_TEXTS[0]");
      }
    } else {
      check(false, "海报标题输入框存在（自定义标题 ≤14 字）", "找不到标题输入框候选选择器");
    }

    // 保存图片：canvas.toBlob → a[download]，文件名含「第 N 天」（§3.3 / §8.2-5）。
    const currentTemplateId = (await linPage.evaluate((key) => localStorage.getItem(key), LOVE_POSTER_STORAGE_KEY)) ?? LOVE_POSTER_TEMPLATES[0].id;
    const expectedFileName = lovePosterFileName({
      myName: lin.user?.name ?? DEMO.lin.name,
      partnerName: su.user?.name ?? DEMO.su.name,
      days,
      templateId: currentTemplateId,
    });
    const saveButton = await pick(
      linPage,
      [
        { testid: "love-poster-save" },
        { role: "button", name: /保存图片|保存/ },
        { css: ".love-poster-save" },
      ],
      "「保存图片」按钮",
      { timeout: 5000 },
    );
    let download = null;
    try {
      const downloadPromise = linPage.waitForEvent("download", { timeout: 15000 });
      await saveButton.click();
      download = await downloadPromise;
    } catch (error) {
      check(false, "点「保存图片」触发 download", `等待 download 超时：${error.message}`);
    }
    if (download) {
      const fileName = download.suggestedFilename();
      check(
        fileName.includes(`第${days}天`),
        `下载文件名含「第${days}天」（实际「${fileName}」）`,
      );
      checkEqual(fileName, expectedFileName, "下载文件名 = lovePosterFileName(...)（§3.3）");
      const savedFile = path.join(SHOTS_DIR, "love-poster-download.png");
      await download.saveAs(savedFile).catch(() => undefined);
      if (existsSync(savedFile)) {
        shots.push(savedFile);
        console.log(`  📸 ${savedFile}`);
      }
    }

    // 分享按钮：navigator.canShare({files}) 不可用时隐藏（§3.3）。
    const canShare = await linPage.evaluate(() => typeof navigator.canShare === "function");
    const shareButton = await pick(
      linPage,
      [
        { testid: "love-poster-share" },
        { role: "button", name: /分享/ },
      ],
      "「分享」按钮",
      { timeout: 1200, optional: true },
    );
    if (canShare) {
      check(Boolean(shareButton), "浏览器支持 Web Share 时「分享」按钮可见");
    } else {
      check(shareButton === null, "浏览器不支持 Web Share 时隐藏「分享」按钮");
    }

    // 记住上次模板：刷新后重新进海报页，仍是我最后选的模板（§3.3）。
    const lastTemplateId = await linPage.evaluate((key) => localStorage.getItem(key), LOVE_POSTER_STORAGE_KEY);
    await linPage.reload({ waitUntil: "domcontentloaded" });
    await waitForApp(linPage);
    await openLoveSpace(linPage, { via: "dock" });
    await openLoveTab(linPage, LOVE_TABS[2]);
    const storedAfterReload = await linPage.evaluate((key) => localStorage.getItem(key), LOVE_POSTER_STORAGE_KEY);
    checkEqual(storedAfterReload, lastTemplateId, "刷新后 localStorage 仍记住上次模板");
    const canvasAfterReload = await pick(
      linPage,
      [{ testid: "love-poster-canvas" }, { css: ".love-poster canvas" }, { css: "canvas" }],
      "刷新后海报 canvas",
      { timeout: 6000 },
    );
    check(Boolean(canvasAfterReload), "刷新后海报页 canvas 仍正常渲染");
  });

  /* ══════════════ 9. 异地恋打卡（§3.4 / §8.2-6） ══════════════ */
  await phase("9. 异地恋打卡：双人今日卡 / 实时 / 距离 1067 / 日历 / 当天改不新增（§3.4 / §8.2-6）", linPage, async () => {
    const spaceBefore = await getLoveSpace(lin.token);
    checkEqual(spaceBefore.checkin?.today?.mine, null, "打卡：林一今天还没打卡");
    checkEqual(spaceBefore.checkin?.today?.partner, null, "打卡：苏晚今天还没打卡");
    const today = loveDayKey(Date.now());
    checkEqual(spaceBefore.checkin?.day, today, `打卡「今天」= 北京时间自然日 ${today}`);

    // 林一打开打卡 tab。
    await openLoveSpace(linPage, { via: "dock" });
    await openLoveTab(linPage, LOVE_TABS[3]);
    let text = await loveRootText(linPage);
    checkIncludes(text, LOVE_CHECKIN_TITLE, `打卡页标题「${LOVE_CHECKIN_TITLE}」`);
    checkIncludes(text, LOVE_CHECKIN_SUBTITLE, `打卡页副标题「${LOVE_CHECKIN_SUBTITLE}」`);
    checkIncludes(text, LOVE_CHECKIN_NOT_YET, "我的今日卡显示「今天还没打卡」");
    checkIncludes(text, LOVE_CHECKIN_PARTNER_NOT_YET, "TA 的今日卡显示「TA 今天还没打卡」");
    checkIncludes(text, LOVE_CHECKIN_TOGETHER_STREAK, `显示「${LOVE_CHECKIN_TOGETHER_STREAK}」`);
    checkIncludes(text, LOVE_CHECKIN_MY_STREAK, `显示「${LOVE_CHECKIN_MY_STREAK}」`);
    checkIncludes(text, LOVE_CHECKIN_BOTH_DAYS, `显示「${LOVE_CHECKIN_BOTH_DAYS}」`);
    checkIncludes(text, LOVE_CHECKIN_CALENDAR_TITLE, `显示「${LOVE_CHECKIN_CALENDAR_TITLE}」`);

    // 心情 6 个 / 城市下拉 / 配文 ≤30 字 / 日历 30 格。
    for (const mood of LOVE_CHECKIN_MOODS) {
      await pick(
        linPage,
        [
          { testid: `love-checkin-mood-${mood.id}` },
          { css: `[data-mood-id="${mood.id}"]` },
          { role: "button", name: new RegExp(escapeRegExp(mood.label)) },
          { css: ".love-checkin-mood", hasText: mood.label },
        ],
        `打卡心情「${mood.label}」按钮`,
        { timeout: 4000 },
      ).catch(() => {
        check(false, `心情按钮「${mood.label}」（${mood.emoji}）存在`, "找不到心情按钮候选");
        return null;
      });
    }
    const citySelect = await pick(
      linPage,
      [
        { testid: "love-checkin-city" },
        { css: 'select[name="city"]' },
        { css: ".love-checkin-city select" },
        { css: ".love-checkin-form select" },
      ],
      "打卡城市下拉框",
      { timeout: 5000 },
    ).catch(() => null);
    if (citySelect) {
      const options = await citySelect.evaluate((element) =>
        [...element.options].map((option) => option.value || option.textContent.trim()),
      );
      const cityNames = LOVE_CITIES.map((city) => city.name);
      const missing = cityNames.filter((name) => !options.includes(name));
      checkEqual(missing.length, 0, `城市下拉包含 LOVE_CITIES 全部 ${LOVE_CITIES.length} 个城市`);
    } else {
      check(false, "打卡城市下拉框存在", "找不到 select 候选选择器");
    }
    const noteInput = await pick(
      linPage,
      [
        { testid: "love-checkin-note" },
        { css: ".love-checkin-note textarea" },
        { css: ".love-checkin-form textarea" },
        { css: ".love-checkin-form input[type='text']" },
      ],
      "打卡配文输入框",
      { timeout: 5000 },
    ).catch(() => null);
    if (noteInput) {
      const maxLengthAttr = await noteInput.getAttribute("maxlength").catch(() => null);
      check(
        maxLengthAttr === null || Number(maxLengthAttr) <= LOVE_CHECKIN_NOTE_MAX,
        `配文输入限制 ≤ ${LOVE_CHECKIN_NOTE_MAX} 字（maxlength=${maxLengthAttr ?? "未设置（由代码截断）"}）`,
      );
    } else {
      check(false, "打卡配文输入框存在", "找不到配文输入候选选择器");
    }
    const calendarCells = () => calendarCellCount(linPage);
    checkEqual(await calendarCells(), LOVE_CHECKIN_CALENDAR_DAYS, `打卡日历 ${LOVE_CHECKIN_CALENDAR_DAYS} 格`);
    await shot(linPage, "love-checkin-empty.png");

    // 苏晚也打开打卡页，用于验证「林一打卡 → 苏晚实时看到」。
    await openLoveSpace(suPage, { via: "dock" });
    await openLoveTab(suPage, LOVE_TABS[3]);
    checkIncludes(await loveRootText(suPage), LOVE_CHECKIN_PARTNER_NOT_YET, "苏晚页：TA（林一）今天还没打卡");

    // 林一打卡：想你 / 北京 / 配文。
    const linMood = MOOD("miss");
    const beijing = CITY("北京");
    await clickCandidate(
      linPage,
      [
        { testid: `love-checkin-mood-${linMood.id}` },
        { css: `[data-mood-id="${linMood.id}"]` },
        { role: "button", name: new RegExp(escapeRegExp(linMood.label)) },
      ],
      `林一选择心情「${linMood.label}」`,
    );
    await citySelect.selectOption({ label: beijing.name }).catch(async () => {
      await citySelect.selectOption(beijing.name);
    });
    await noteInput.fill("今天也想你");
    // 对方的 toast 只显示几秒：在点击打卡之前就挂上 body 文本监听，避免竞态。
    // 注意：WS 事件契约是 { kind, actorId, actorName }（§6，无 moodLabel），
    // 所以文案按 loveEventToast("checkin", 名字) =「林一 打卡了」断言；带心情只是实现加分项。
    const expectedCheckinToast = loveEventToast("checkin", DEMO.lin.name);
    const checkinToastWatcher = waitBodyContains(suPage, expectedCheckinToast, "苏晚收到打卡 toast", {
      timeout: 25000,
    })
      .then(() => true)
      .catch(() => false);
    await clickCandidate(
      linPage,
      [
        { testid: "love-checkin-submit" },
        { role: "button", name: LOVE_CHECKIN_ACTION },
        { role: "button", name: LOVE_CHECKIN_UPDATE },
        { css: ".love-checkin-submit" },
      ],
      `打卡按钮「${LOVE_CHECKIN_ACTION}」`,
    );
    const linCheckinSpace = await waitForValue(
      "林一打卡写入",
      () => getLoveSpace(lin.token),
      (space) => Boolean(space.checkin?.today?.mine),
      { timeout: 10000 },
    );
    const linCheckin = linCheckinSpace.checkin.today.mine;
    checkEqual(linCheckin.moodId, linMood.id, "林一打卡心情 = miss（想你）");
    checkEqual(linCheckin.moodLabel, linMood.label, "林一打卡心情文案 = 想你");
    checkEqual(linCheckin.city, beijing.name, "林一打卡城市 = 北京");
    checkEqual(linCheckin.note, "今天也想你", "林一打卡配文正确");
    checkEqual(linCheckin.day, today, "林一打卡日期 = 今天（北京时间）");
    const linAfterSubmitText = await waitLoveRootContains(
      linPage,
      LOVE_CHECKIN_UPDATE,
      `打卡后进入编辑态（「${LOVE_CHECKIN_UPDATE}」）`,
      { timeout: 10000 },
    );
    check(true, `打卡后进入已打卡 / 编辑态（「${LOVE_CHECKIN_UPDATE}」按钮）`);
    checkIncludes(linAfterSubmitText, linMood.label, "打卡后我的卡片显示心情「想你」");
    checkIncludes(linAfterSubmitText, beijing.name, "打卡后我的卡片显示城市「北京」");
    await shot(linPage, "love-checkin-mine.png");

    // 苏晚实时看到林一打卡 + toast（§3.4 / §6）。
    const suRealtimeText = await waitLoveRootContains(
      suPage,
      linMood.label,
      "苏晚实时看到林一打卡心情「想你」",
      { timeout: 15000 },
    );
    checkIncludes(suRealtimeText, beijing.name, "苏晚实时看到林一的打卡城市「北京」");
    const gotCheckinToast = await checkinToastWatcher;
    check(gotCheckinToast, `苏晚收到打卡 toast「${expectedCheckinToast}」`);
    await shot(suPage, "love-checkin-realtime.png");

    // 苏晚打卡：开心 / 上海。
    const suMood = MOOD("happy");
    const shanghai = CITY("上海");
    await clickCandidate(
      suPage,
      [
        { testid: `love-checkin-mood-${suMood.id}` },
        { css: `[data-mood-id="${suMood.id}"]` },
        { role: "button", name: new RegExp(escapeRegExp(suMood.label)) },
      ],
      `苏晚选择心情「${suMood.label}」`,
    );
    const suCitySelect = await pick(
      suPage,
      [
        { testid: "love-checkin-city" },
        { css: ".love-checkin-city select" },
        { css: ".love-checkin-form select" },
        { css: "select" },
      ],
      "苏晚打卡城市下拉框",
      { timeout: 5000 },
    );
    await suCitySelect.selectOption({ label: shanghai.name }).catch(async () => {
      await suCitySelect.selectOption(shanghai.name);
    });
    const suNoteInput = await pick(
      suPage,
      [
        { testid: "love-checkin-note" },
        { css: ".love-checkin-note textarea" },
        { css: ".love-checkin-form textarea" },
        { css: ".love-checkin-form input[type='text']" },
      ],
      "苏晚打卡配文输入框",
      { timeout: 5000 },
    );
    await suNoteInput.fill("在上海等你");
    await clickCandidate(
      suPage,
      [
        { testid: "love-checkin-submit" },
        { role: "button", name: LOVE_CHECKIN_ACTION },
        { role: "button", name: LOVE_CHECKIN_UPDATE },
        { css: ".love-checkin-submit" },
      ],
      "苏晚打卡按钮",
    );
    const bothSpace = await waitForValue(
      "苏晚打卡写入 + 双方都打卡",
      () => getLoveSpace(lin.token),
      (space) => Boolean(space.checkin?.today?.both),
      { timeout: 12000 },
    );
    const checkinBoth = bothSpace.checkin;
    const expectedDistance = loveCityDistance(beijing.name, shanghai.name);
    checkEqual(expectedDistance, 1067, "北京 ↔ 上海 距离纯函数 = 1067（§8.1 / §8.2-6）");
    checkEqual(checkinBoth.distanceKm, expectedDistance, "打卡距离 = 1067 公里");
    checkEqual(checkinBoth.cities?.mine, beijing.name, "距离口径：我的城市 = 北京");
    checkEqual(checkinBoth.cities?.partner, shanghai.name, "距离口径：TA 的城市 = 上海");
    checkEqual(checkinBoth.myStreak, 1, "我的连续打卡 = 1 天");
    checkEqual(checkinBoth.partnerStreak, 1, "TA 的连续打卡 = 1 天");
    checkEqual(checkinBoth.togetherStreak, 1, "一起连续打卡 = 1 天");
    check(checkinBoth.bothDays >= 1, `最近 30 天一起打卡天数 ≥ 1（实际 ${checkinBoth.bothDays}）`);
    checkEqual(checkinBoth.calendar?.length, LOVE_CHECKIN_CALENDAR_DAYS, `日历返回 ${LOVE_CHECKIN_CALENDAR_DAYS} 天`);
    const calendarToday = (checkinBoth.calendar ?? []).at(-1);
    checkEqual(calendarToday?.day, today, "日历最后一天 = 今天");
    checkEqual(calendarToday?.both, true, "日历今天：双方都打卡（both=true）");
    checkEqual(calendarToday?.mine?.moodId, linMood.id, "日历今天：我的心情 = miss");
    checkEqual(calendarToday?.partner?.moodId, suMood.id, "日历今天：TA 的心情 = happy");

    // UI：距离文案、一起连续 1 天、日历今天双人。
    const distanceLabel = loveDistanceLabel(expectedDistance);
    const linCheckinText = await waitLoveRootContains(linPage, distanceLabel, "林一 UI 实时显示距离", {
      timeout: 12000,
    });
    check(true, `林一 UI 显示距离「${distanceLabel}」`);
    checkIncludes(linCheckinText, LOVE_CHECKIN_DISTANCE, `林一 UI 显示「${LOVE_CHECKIN_DISTANCE}」`);
    await waitLoveRootContains(suPage, distanceLabel, "苏晚 UI 显示距离", { timeout: 12000 });
    check(true, `苏晚 UI 显示距离「${distanceLabel}」`);
    const todayCell = await readCalendarState(linPage, today);
    checkEqual(todayCell, "both", "林一 UI 日历今天 = 双方都打卡（data-state=both）");
    await shot(linPage, "love-checkin-both.png");

    // 当天改心情：不新增记录（createdAt 不变、updatedAt 更新）。
    const beforeEdit = (await getLoveSpace(lin.token)).checkin.today.mine;
    const editedMood = MOOD("happy");
    await clickCandidate(
      linPage,
      [
        { testid: `love-checkin-mood-${editedMood.id}` },
        { css: `[data-mood-id="${editedMood.id}"]` },
        { role: "button", name: new RegExp(escapeRegExp(editedMood.label)) },
      ],
      `林一改选心情「${editedMood.label}」`,
    );
    await clickCandidate(
      linPage,
      [
        { testid: "love-checkin-submit" },
        { role: "button", name: LOVE_CHECKIN_UPDATE },
        { role: "button", name: LOVE_CHECKIN_ACTION },
        { css: ".love-checkin-submit" },
      ],
      `更新打卡按钮「${LOVE_CHECKIN_UPDATE}」`,
    );
    const afterEditSpace = await waitForValue(
      "当天更新打卡生效",
      () => getLoveSpace(lin.token),
      (space) => space.checkin?.today?.mine?.moodId === editedMood.id,
      { timeout: 10000 },
    );
    const afterEdit = afterEditSpace.checkin.today.mine;
    checkEqual(afterEdit.createdAt, beforeEdit.createdAt, "当天更新打卡：createdAt 不变（不新增记录，只 upsert）");
    check(afterEdit.updatedAt >= beforeEdit.updatedAt, `当天更新打卡：updatedAt 更新（${beforeEdit.updatedAt} → ${afterEdit.updatedAt}）`);
    checkEqual(afterEditSpace.checkin.calendar?.length, LOVE_CHECKIN_CALENDAR_DAYS, "更新后日历仍是 30 天（没有多出一条记录）");
    checkEqual(afterEditSpace.checkin.today.both, true, "更新后今天仍是双方都打卡");
    const afterEditText = await waitLoveRootContains(
      linPage,
      editedMood.label,
      `更新打卡后我的卡片显示新心情「${editedMood.label}」`,
      { timeout: 8000 },
    );
    check(
      afterEditText.includes(LOVE_CHECKIN_UPDATE) || afterEditText.includes(LOVE_CHECKIN_DONE),
      `当天已打卡后按钮进入编辑态（「${LOVE_CHECKIN_UPDATE}」/「${LOVE_CHECKIN_DONE}」）`,
      `实际未出现：${truncate(afterEditText)}`,
    );
  });

  /* ══════════════ 10. 无情侣账号锁定页（§2 / §3 / §8.2-8） ══════════════ */
  let chenPage = null;
  await phase("10. 无情侣账号（陈默）锁定页 + 去绑定情侣关系（§2 / §8.2-8）", null, async () => {
    const created = await createPage({ token: chen.token, label: "chen-desktop" });
    chenPage = created.page;
    await waitForApp(chenPage);
    // 关系面板跟着「当前会话」走：先打开和林一的单聊，锁定页操作后的面板才有绑定入口（截图更有意义）。
    await openConversation(chenPage, DEMO.lin.name);

    // 锁定的 API 口径已在阶段 3 断言；这里验证 UI。
    await openLoveSpace(chenPage, { via: "dock" });
    const text = await loveRootText(chenPage);
    checkIncludes(text, LOVE_SPACE_LOCK_TITLE, `锁定页标题「${LOVE_SPACE_LOCK_TITLE}」`);
    checkIncludes(text, LOVE_SPACE_LOCK_BODY, `锁定页说明「${LOVE_SPACE_LOCK_BODY}」`);
    checkIncludes(text, LOVE_SPACE_LOCK_ACTION, `锁定页按钮「${LOVE_SPACE_LOCK_ACTION}」`);
    await shot(chenPage, "love-lock.png");

    const action = await pick(
      chenPage,
      [
        { testid: "love-lock-action" },
        { role: "button", name: LOVE_SPACE_LOCK_ACTION },
        { css: ".love-lock button" },
        { css: ".love-lock-action" },
      ],
      `「${LOVE_SPACE_LOCK_ACTION}」按钮`,
      { timeout: 5000 },
    );

    /** 断点击前后：遮罩 / 抽屉里的关系面板是否真的可见（不是只在 DOM 里）。 */
    const drawerState = () =>
      chenPage.evaluate(() => {
        const visible = (element) => {
          if (!element) return false;
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            Number(style.opacity) > 0.2 &&
            rect.width > 2 &&
            rect.height > 2
          );
        };
        const describe = (selector) => {
          const element = document.querySelector(selector);
          if (!element) return `${selector} 不存在`;
          const style = window.getComputedStyle(element);
          return `${selector} display=${style.display} visibility=${style.visibility} opacity=${style.opacity}`;
        };
        return {
          overlayVisible: visible(document.querySelector(".drawer-overlay")),
          panelVisible: visible(
            document.querySelector('.drawer [data-testid="relationship-panel"]') ??
              document.querySelector(".drawer .couple-panel"),
          ),
          loveLockVisible: visible(document.querySelector('[data-testid="love-lock"]')),
          diagnostic: [
            `app-shell class=${document.querySelector(".app-shell")?.className ?? ""}`,
            describe(".drawer-overlay"),
            describe(".drawer"),
            describe('[data-testid="relationship-panel"]'),
          ].join("；"),
        };
      });

    await action.click();
    await sleep(800);
    const opened = await drawerState();
    check(
      opened.overlayVisible,
      "锁定页「去绑定情侣关系」打开关系空间抽屉遮罩（.drawer-overlay 可见）",
      opened.overlayVisible ? undefined : `按钮已点击但遮罩不可见 —— ${opened.diagnostic}`,
    );
    check(
      opened.panelVisible,
      "关系空间抽屉里的 [data-testid=relationship-panel] 可见（不是只在 DOM 里）",
      opened.panelVisible ? undefined : `遮罩后面的关系面板不可见 —— ${opened.diagnostic}`,
    );
    await shot(chenPage, "love-lock-bind-panel.png");

    // Esc 关闭抽屉后回到锁定页（§2：叠层关闭后不应该把整页也退掉）。
    await chenPage.keyboard.press("Escape");
    await sleep(600);
    const closed = await drawerState();
    check(!closed.overlayVisible, "Esc 关闭关系空间抽屉（遮罩消失）", closed.diagnostic);
    check(closed.loveLockVisible, "关闭抽屉后回到恋爱空间锁定页（love-lock 仍可见）", closed.diagnostic);
    await shot(chenPage, "love-lock-after-close.png");
  });

  /* ══════════════ 11. 手机端 390×844 + 深色 + 减少动效（§8.2-7） ══════════════ */
  await phase("11. 移动端 390×844 发现页入口 + 深色模式 + 减少动效（§8.2-7）", null, async () => {
    // —— 11.1 手机端：发现页 → 恋爱空间 → 全部 tab ——
    const mobileCreated = await createPage({
      token: lin.token,
      label: "lin-mobile",
      viewport: { width: 390, height: 844 },
      mobile: true,
    });
    const mobilePage = mobileCreated.page;
    await waitForApp(mobilePage);

    await clickCandidate(
      mobilePage,
      [
        { css: '.sidebar-tab[data-tab="discover"]' },
        { css: '.sidebar-tabs [data-tab="discover"]' },
        { role: "button", name: "发现" },
      ],
      "手机底部「发现」tab",
    );
    await sleep(600);
    const discoverText = await bodyText(mobilePage);
    checkIncludes(discoverText, LOVE_SPACE_NAME, "手机发现页显示「恋爱空间」入口卡片");
    await shot(mobilePage, "love-mobile-discover.png");

    await openLoveSpace(mobilePage, { via: "discover" });
    const spaceForMobile = await getLoveSpace(lin.token);
    const mobileRoot = await loveRoot(mobilePage);
    check(Boolean(mobileRoot), "手机发现页「恋爱空间」tile 能打开整页视图");
    const mobileText = await elementText(mobileRoot);
    checkIncludes(mobileText, LOVE_SPACE_NAME, "手机恋爱空间页头显示标题");
    checkIncludes(
      mobileText,
      loveDaysLabel(spaceForMobile.info.days),
      "手机恋爱空间页头显示在一起天数",
    );

    const overflow = await mobilePage.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    check(
      overflow.documentWidth <= overflow.innerWidth + 1,
      `手机 390×844 无横向溢出（scrollWidth ${overflow.documentWidth} ≤ innerWidth ${overflow.innerWidth}）`,
    );

    for (const tab of LOVE_TABS) {
      await openLoveTab(mobilePage, tab);
      check(true, `手机端切换到「${tab.label}」tab 正常加载`);
      if (tab.id === "report") await shot(mobilePage, "love-report-mobile.png");
      if (tab.id === "checkin") await shot(mobilePage, "love-checkin-mobile.png");
    }
    const mobileReportText = await loveRootText(mobilePage).catch(() => "");
    checkIncludes(mobileReportText, LOVE_CHECKIN_TITLE, "手机端打卡页文案正常（全流程可达）");
    const overflowAfter = await mobilePage.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    check(
      overflowAfter.documentWidth <= overflowAfter.innerWidth + 1,
      `手机端全 tab 走完仍无横向溢出（${overflowAfter.documentWidth} ≤ ${overflowAfter.innerWidth}）`,
    );

    // —— 11.2 深色模式截图 ——
    const darkCreated = await createPage({
      token: lin.token,
      label: "lin-dark",
      storage: { "paopao-appearance": "dark" },
    });
    const darkPage = darkCreated.page;
    await waitForApp(darkPage);
    await openLoveSpace(darkPage, { via: "dock" });
    const darkAppearance = await darkPage.evaluate(() => ({
      appearance: document.documentElement.getAttribute("data-appearance"),
      resolved: document.documentElement.getAttribute("data-resolved-appearance"),
    }));
    checkEqual(darkAppearance.appearance, "dark", "深色模式：html[data-appearance=dark]");
    checkEqual(darkAppearance.resolved, "dark", "深色模式：data-resolved-appearance=dark");
    const darkBackground = await darkPage.evaluate(() => {
      const root = document.querySelector('[data-testid="love-space"], .love-space, .love-page, .love-view');
      let node = root;
      while (node) {
        const color = window.getComputedStyle(node).backgroundColor;
        const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(color);
        if (match && (match[4] === undefined || Number(match[4]) > 0.5)) {
          return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), color };
        }
        node = node.parentElement;
      }
      return null;
    });
    check(Boolean(darkBackground), "深色模式：恋爱空间有实际底色（不是全透明）");
    if (darkBackground) {
      const luminance =
        (0.2126 * darkBackground.r + 0.7152 * darkBackground.g + 0.0722 * darkBackground.b) / 255;
      check(luminance < 0.5, `深色模式：页面底色是深色（亮度 ${luminance.toFixed(2)} < 0.5，${darkBackground.color}）`);
    }
    await shot(darkPage, "love-dark.png");

    // —— 11.3 减少动效（prefers-reduced-motion: reduce）不报错 / 无无限动画 ——
    const reducedCreated = await createPage({
      token: lin.token,
      label: "lin-reduced-motion",
      reducedMotion: "reduce",
    });
    const reducedPage = reducedCreated.page;
    await waitForApp(reducedPage);
    await openLoveSpace(reducedPage, { via: "dock" });
    for (const tab of LOVE_TABS) {
      await openLoveTab(reducedPage, tab);
      check(true, `减少动效下「${tab.label}」tab 正常加载`);
    }
    const infiniteAnimations = await reducedPage.evaluate(() => {
      const root = document.querySelector('[data-testid="love-space"], .love-space, .love-page, .love-view');
      const animations = root ? root.getAnimations({ subtree: true }) : document.getAnimations();
      return animations.filter((animation) => {
        const timing = animation.effect?.getTiming?.();
        return timing?.iterations === Infinity;
      }).length;
    });
    checkEqual(infiniteAnimations, 0, "减少动效：恋爱空间内没有无限循环动画");
    await shot(reducedPage, "love-reduced-motion.png");
  });

  /* ══════════════ 12. 收尾：零 console error + 截图清单（§8.2-1 / §8.2-9） ══════════════ */
  await phase("12. 全程零 pageerror / console error + 截图清单（§8.2-1 / §8.2-9）", linPage, async () => {
    check(
      errors.length === 0,
      "全程零 pageerror / console error",
      errors.length ? errors.slice(0, 8).join(" | ") : undefined,
    );
    check(shots.length >= 10, `截图数量 ≥ 10（实际 ${shots.length}）`);
    const badName = shots.filter((item) => !/^shots\/love-.*\.png$/.test(item));
    checkEqual(badName.length, 0, `截图都落在 shots/love-*.png（异常：${jsonText(badName)}）`);
  });
} finally {
  await cleanup();
}

/** 收尾（可重入）：关浏览器上下文、停自管服务；SIGINT/SIGTERM 也会走这里。 */
async function cleanup() {
  if (cleanupDone) return;
  cleanupDone = true;
  if (!KEEP_BROWSER) {
    for (const context of contexts) {
      await context.close().catch(() => undefined);
    }
    if (browser) await browser.close().catch(() => undefined);
  }
  await stopOwnServer();
}

// 终端里 Ctrl+C / 被 kill 时也要把自管服务收掉，避免 18955 端口残留。
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    console.warn(`\n收到 ${signal}，正在清理自管服务…`);
    cleanup().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  });
}

/* ════════════════════════════════════════════════════════════════════════════
 * 八、汇总报告
 * ════════════════════════════════════════════════════════════════════════════ */

/** 打卡日历格子数（兼容 data-testid / 常见 class）。 */
async function calendarCellCount(page) {
  const root = await loveRoot(page).catch(() => page);
  const candidates = [
    '[data-testid="love-checkin-day"]',
    ".love-checkin-day",
    ".love-calendar-day",
    ".checkin-calendar > *",
  ];
  for (const selector of candidates) {
    const count = await root.locator(selector).count().catch(() => 0);
    if (count > 0) return count;
  }
  return 0;
}

/** 读某天日历格的三态：both / mine / partner / none。 */
async function readCalendarState(page, day) {
  const root = await loveRoot(page).catch(() => page);
  const candidates = [
    `[data-testid="love-checkin-day"][data-day="${day}"]`,
    `[data-testid="love-checkin-day"][data-date="${day}"]`,
    `.love-checkin-day[data-day="${day}"]`,
  ];
  for (const selector of candidates) {
    const locator = root.locator(selector).first();
    if ((await locator.count().catch(() => 0)) === 0) continue;
    const state = await locator.getAttribute("data-state").catch(() => null);
    if (state) return state;
    const classes = await locator.getAttribute("class").catch(() => "");
    if (/both|full/.test(classes ?? "")) return "both";
    if (/mine/.test(classes ?? "")) return "mine";
    if (/partner/.test(classes ?? "")) return "partner";
    if (/empty|none/.test(classes ?? "")) return "none";
  }
  // 最后兜底：整页里带今天 data-day 的节点 class 检查。
  const generic = await page.evaluate((targetDay) => {
    const element = document.querySelector(`[data-day="${targetDay}"], [data-date="${targetDay}"]`);
    return element ? element.className || null : null;
  }, day).catch(() => null);
  if (generic) {
    if (/both|full/.test(generic)) return "both";
    if (/mine/.test(generic)) return "mine";
    if (/partner/.test(generic)) return "partner";
    if (/empty|none/.test(generic)) return "none";
  }
  return null;
}

/** 进度文案辅助：判断 root 文本里是否出现「第 i / total 题」。 */
function progressAfter(text, index, total) {
  const pattern = new RegExp(`第\\s*${index}\\s*/\\s*${total}\\s*题`);
  return pattern.test(normalize(text));
}

const summary = {
  base,
  port: PORT,
  dbPath: path.relative(process.cwd(), DB_PATH),
  staticDir: path.relative(process.cwd(), STATIC_DIR),
  build: buildInfo,
  startedAt: new Date(runStartedAt).toISOString(),
  finishedAt: new Date().toISOString(),
  passed: checks.length,
  failed: failures.length,
  failures,
  warnings,
  shots,
  errors,
};
await writeFile(REPORT_JSON_PATH, `${JSON.stringify(summary, null, 2)}\n`).catch(() => undefined);

console.log(`\n${failures.length === 0 ? "✔ 全部通过" : "✘ 存在失败"}`);
console.log(`通过 ${checks.length} 项，失败 ${failures.length} 项，截图 ${shots.length} 张`);
if (failures.length > 0) {
  console.log("\n失败明细：");
  for (const failure of failures) console.log(`  - ${failure}`);
}
if (warnings.length > 0) {
  console.log("\n说明：");
  for (const warning of warnings) console.log(`  - ${warning}`);
}
console.log(`\n截图：\n  ${shots.join("\n  ")}`);
console.log(
  `\n静态构建：id=${buildInfo?.id ?? "?"} builtAt=${buildInfo?.builtAt ?? "?"}（BUILD_OUT=${path.relative(process.cwd(), STATIC_DIR)}）`,
);
console.log(`服务日志：${path.relative(process.cwd(), SERVER_LOG_PATH)}`);
console.log(`报告 JSON：${path.relative(process.cwd(), REPORT_JSON_PATH)}`);
console.log(`临时库（保留供定位，下次启动自动删除）：${path.relative(process.cwd(), DB_PATH)}`);

process.exitCode = failures.length === 0 ? 0 : 1;
