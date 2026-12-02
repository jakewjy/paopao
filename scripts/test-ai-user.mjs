/**
 * 「泡泡 AI 助手」（把 AI 做成一个用户 + 普通用户额度限制）· 浏览器 E2E 验收
 * 契约见 AI_USER_ASSISTANT_SPEC.md §六 data-testid / §八 验收。
 *
 * 覆盖 spec §8.2 的 10 条（全部用本地假 OpenAI 兼容模型，不碰真实模型 / 真实 Key）：
 *   1. 登录演示账号 → 侧栏 ai-user-conversation 出现且固定在「文件传输助手」上方 → 点进 ai-user-chat；
 *   2. 头部 ai-user-badge / ai-user-quota（聊天 0/3 · 查询 0/1，数值来自服务端额度而非写死）；
 *   3. 欢迎卡 ai-user-intro + 命令 chip；点「未读」chip 只填入 /未读、不自动发送；
 *   4. 发送 /未读 → 正在输入 → AI 回复气泡（含未读数据：苏晚 1 条）；
 *   5. 发闲聊 → 假模型固定文本回复，头部聊天额度 used 增加；
 *   6. /搜索 小馆 → 命中本人已有聊天记录（种子消息「好呀，我想吃那家小馆。」）；
 *   7. 低额度（AI_USER_CHAT_DAILY=3）用完后出现 ai-user-limit-banner + ai-user-input-locked，
 *      再也不能产生新的 AI 回复；
 *   8. AI 会话内没有 ai-entry（✦ 帮写）、没有 AI 自动回复菜单、没有语音 / 视频通话按钮；
 *   9. 桌面 1440×900 + 手机 390×844 截图，全程 0 console error；
 *  10. 端到端写独立端口 + 独立 SQLite（.data/ai-user-e2e.db），绝不碰演示库 / 生产实例；
 *  11. BYOK 追加（spec §六点五 / §6.5.5）：AI 会话头部 ai-user-api-entry → 弹窗当前是「平台默认额度」
 *      → Kimi 预设自动填好（只断言、不保存）→ 切「自定义」用数字保留 IP + 假 Key 保存 →
 *      ai-user-byok-chip 出现、头部额度 ×AI_USER_BYOK_MULTIPLIER（3/1 → 6/2，动态读不写死 60/20）
 *      → 重开弹窗显示「你自己的 API · Key 尾号」→「改用平台额度」→ chip 消失、额度恢复原值；
 *      不点「测试连接」、全程不访问外网 / 真实 Key；
 *  12. 本地小模型追加（spec §六点六 / §6.6.4）：用 Playwright 路由拦截本机 Ollama
 *      （http://127.0.0.1:11434/v1/**，含 CORS 头 / GET models / POST chat/completions），
 *      弹窗切「本地小模型」Tab → Ollama 预设自动填好 → 检测连接列出模型 → 保存 →
 *      chip「本地模型」+ 额度 ×BYOK 倍率 → 发闲聊走浏览器直连（断言拦截到的 model + messages 角色）
 *      → 本地文本落成 AI 气泡、不回落服务端模型 → 停用后 chip 消失、额度恢复；不装真实 Ollama；
 *  13. 真人化风格追加（spec §六点八 / §6.8.4）：假模型读请求里最后一条 user 消息——明确要
 *      Markdown / 列表 / 步骤 时才回 Markdown（保留 §6.7 渲染能力用例），日常闲聊回纯文本短句；
 *      云端与本地 Ollama 两条路径的 system prompt 都含「说话方式」「不要用 Markdown 装饰」「破折号」+
 *      「平时聊天的习惯」风格 profile；`/未读` 查询回复改成纯文本（无 `**` / `- ` / 禁标点，标题与
 *      条目按行）；XSS / 普通会话 / BYOK / 本地小模型旧用例保持。
 *
 * 为什么自带服务生命周期 + 假模型：
 *   - 会往 ai_user_usage 扣额度、往 AI 会话发消息，绝不能写用户正在用的 .data/paopao.db；
 *   - 真实模型不确定、还烧真 Key 的额度，验收必须可控。用本地 http mock 返回固定文本，
 *     通过 AI_API_KEY / AI_API_URL / AI_MODEL 把服务端 AI 指过去（mock 只监听 127.0.0.1）。
 *
 * 用法（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs
 *
 * 可选环境变量：
 *   AI_USER_E2E_PORT=18975            独立服务端口（不要用 8787 生产实例）
 *   AI_USER_E2E_MOCK_PORT=0           假模型服务端口，0 = 自动分配（只监听 127.0.0.1）
 *   AI_USER_E2E_SKIP_BUILD=1          不重新构建，直接用已有 .cache/ai-user-e2e-dist
 *   AI_USER_E2E_KEEP_DB=1             结束后保留 .data/ai-user-e2e.db（排查用）
 *   AI_USER_CHAT_DAILY / AI_USER_QUERY_DAILY   E2E 低额度（默认 3 / 1）
 *   AI_USER_BYOK_MULTIPLIER           BYOK 额度倍率（默认 2；断言动态读，不写死 60/20）
 *
 * 注意：脚本每次默认重新构建前端（BUILD_OUT 到 .cache/），避免验收时用到旧构建；
 * 实现还没完成时跑会在「侧栏出现 ai-user-conversation」处失败，这是预期。
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import {
  AI_ASSISTANT_NAME,
  AI_USER_COMMANDS,
  AI_USER_WELCOME_LINES,
} from "../shared/aiUser.ts";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.AI_USER_E2E_PORT ?? 18975);
const base = `http://127.0.0.1:${PORT}`;
const shotsDir = "shots";
const staticDir = path.resolve(
  process.env.AI_USER_E2E_STATIC_DIR ?? ".cache/ai-user-e2e-dist",
);
const dbPath = path.resolve(process.env.AI_USER_E2E_DB_PATH ?? ".data/ai-user-e2e.db");
const logDir = path.resolve(".cache/ai-user-e2e-logs");
const serverLogPath = path.join(logDir, "server.log");
const mockRequestsPath = path.join(logDir, "mock-model-requests.json");
const aiConfigPath = path.join(logDir, "ai.json");
const skipBuild = process.env.AI_USER_E2E_SKIP_BUILD === "1";
const keepDb = process.env.AI_USER_E2E_KEEP_DB === "1";

/** 低额度环境：3 条聊天额度正好能在几步内用完，1 条查询额度验证「查询额度」独立计数。 */
const CHAT_DAILY = Number(process.env.AI_USER_CHAT_DAILY ?? 3);
const QUERY_DAILY = Number(process.env.AI_USER_QUERY_DAILY ?? 1);
/** BYOK 用户的额度倍率（默认 2，与 shared/aiUser.ts 一致）；断言动态算，不写死 60/20。 */
const BYOK_MULTIPLIER = Number(process.env.AI_USER_BYOK_MULTIPLIER ?? 2);
/** 回复延迟 / 最小间隔调小，验收跑得快；仍然足够捕获「正在输入」。 */
const REPLY_DELAY_MS = 80;
const MIN_GAP_MS = 50;

/** 假模型：只监听本机，不访问任何真实服务。 */
const FAKE_KEY = "sk-e2e-fake-ai-user-000000000000000000";
const MOCK_MODEL = "mock-chat";
/**
 * 假模型返回策略（spec §六点八）：
 *  - 请求里最后一条 user 消息**明确要 Markdown / 列表 / 步骤 / 清单 / 代码**时，回这段 Markdown
 *    （保留 §6.7 的渲染能力用例：加粗 / 列表 / 引用 / 代码块 / 表格 / 链接 / 括号链接）；
 *  - 日常闲聊回 1~2 句纯文本短句、少书面标点（`**` 等格式装饰不应出现）。
 */
const MOCK_MARKDOWN_REPLY = [
  "**收到啦**",
  "",
  "- 第一点",
  "- 第二点",
  "",
  "> 引用一句",
  "",
  "```js",
  "console.log(1)",
  "```",
  "",
  "| 列A | 列B |",
  "|---|---|",
  "| 1 | 2 |",
  "",
  "[官网](https://paopao0515.com)",
  "",
  // 链接 URL 里带成对括号：解析不能把 href 截断、也不能留下多余的 `)`。
  "[wiki](https://en.wikipedia.org/wiki/Foo_(bar))",
].join("\n");
/** 日常闲聊：1~2 句、少书面标点（服务端 cleanChatReply 原样落库）。 */
const MOCK_PLAIN_REPLY = "今天有点累就早点歇着吧";
const LOCAL_PLAIN_REPLY = "嗯我在呢 你也早点歇着";
/** 明确要求 Markdown 的触发词（大小写不敏感，命中任一才回 Markdown）。 */
const MARKDOWN_REQUEST_TERMS = ["markdown", "列表", "步骤", "清单", "代码"];

/** 请求里最后一条 user 消息（服务端 prompt 场景据此判断要不要 Markdown）。 */
function lastUserMessageText(messages) {
  if (!Array.isArray(messages)) return "";
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const item = messages[index];
    if (item?.role === "user" && typeof item.content === "string") return item.content;
  }
  return "";
}

/** 用户是否明确要求 Markdown / 列表 / 步骤（只有明确要求才用格式）。 */
function wantsMarkdown(messages) {
  const text = lastUserMessageText(messages).toLowerCase();
  return MARKDOWN_REQUEST_TERMS.some((term) => text.includes(term.toLowerCase()));
}
/** XSS 触发词：模型请求里出现它就返回危险文本（只用于安全验收，正常闲聊不受影响）。 */
const XSS_TRIGGER = "XSS安全测试";
const XSS_PAYLOAD = [
  "**安全测试**",
  "",
  "<script>window.__xss = 1</script>",
  '<img src="x" onerror="window.__xss = 2">',
  "[x](javascript:alert(1))",
  "",
  "普通文字结尾",
].join("\n");
/**
 * BYOK 表单：
 *  - Kimi 预设只断言「地址 / 模型自动填好」，不保存（域名保存会触发服务端 DNS 解析，环境可能 flaky）；
 *  - 真正保存用数字保留 IP（TEST-NET-3，服务端只做本地校验、不联网），后端测试同样用它；
 *  - 假 Key 长度合法、不会用于任何真实请求。
 */
const KIMI_BASE_URL = "https://api.moonshot.cn/v1";
const KIMI_MODEL = "moonshot-v1-8k";
const BYOK_BASE_URL = "https://203.0.113.10/v1";
const BYOK_MODEL = "mock-model";
const FAKE_BYOK_KEY = "sk-e2e-byok-0123456789abcdef0123456789";
/**
 * 本地小模型：用 Playwright 路由拦截本机 Ollama（不需要真的安装 / 启动 Ollama），
 * 地址/模型与 spec §6.6.3 的 Ollama 预设一致；服务端只登记 enabled + model。
 */
const LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";
const LOCAL_MODEL = "qwen2.5:3b";
const LOCAL_DETECTED_MODELS = ["qwen2.5:3b", "llama3:8b"];
/** 本地模型的回复同样是 Markdown（spec §6.7：AI 助手所有文本消息都按 Markdown 渲染）。 */
const LOCAL_REPLY = [
  "**本地小模型收到啦**",
  "",
  "- 本地第一点",
  "- 本地第二点",
  "",
  "```js",
  "console.log(1)",
  "```",
  "",
  "| 列A | 列B |",
  "|---|---|",
  "| 1 | 2 |",
].join("\n");
/** 本地推理超时调小：真出问题时快速回落 / 失败，不让验收卡 25 秒。 */
const LOCAL_TIMEOUT_MS = 8000;
/** 林一 / 苏晚 / 陈默：演示账号（验证码 123456），额度按用户各自独立。 */
const DEMO_LIN = "13800000001";
const DEMO_SU = "13800000002";
const DEMO_CHEN = "13800000003";
/** 「附近的人」演示账号：额度全新，专门用来拍手机端 Markdown 截图（不影响陈默的 BYOK 额度断言）。 */
const DEMO_NEARBY = "13900000001";
/** 苏晚本人聊天记录里的种子消息：「好呀，我想吃那家小馆。」→ /搜索 小馆 必须命中。 */
const SEARCH_KEYWORD = "小馆";
const SEARCH_EXPECT = "我想吃那家小馆";
/** AI 会话里本不应出现的入口。 */
const FORBIDDEN_CALL_TITLES = ["语音通话", "视频通话"];

await mkdir(shotsDir, { recursive: true });
await mkdir(logDir, { recursive: true });

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const checks = [];
const failures = [];
const warnings = [];
const shots = [];
const errors = [];
const contexts = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(name, ok, detail = "") {
  const passed = Boolean(ok);
  checks.push({ name, ok: passed, detail });
  if (!passed) failures.push(`${name}${detail ? ` · ${detail}` : ""}`);
  console.log(`  ${passed ? "✓" : "✗"} ${name}${detail ? ` · ${detail}` : ""}`);
  return passed;
}

/** 不通过就中断当前阶段（后续步骤依赖它，继续跑只会产生噪音）。 */
function must(name, ok, detail = "") {
  if (!check(name, ok, detail)) {
    throw new Error(`前置条件未满足：${name}${detail ? `（${detail}）` : ""}`);
  }
}

function warn(message) {
  warnings.push(message);
  console.warn(`  ⚠ ${message}`);
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

async function screenshot(page, file) {
  const shotPath = `${shotsDir}/${file}`;
  await page.screenshot({ path: shotPath, fullPage: false });
  shots.push(shotPath);
}

async function textOf(locator) {
  try {
    if ((await locator.count()) === 0) return "";
    return (await locator.first().innerText()).replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

async function isVisible(locator) {
  return locator.first().isVisible().catch(() => false);
}

async function phase(title, fn) {
  console.log(`\n── ${title} ──`);
  try {
    await fn();
  } catch (error) {
    failures.push(`${title} 中断：${error.message}`);
    console.error(`  ✘ ${title} 中断：${error.message}`);
  }
}

function quotaNumbers(text) {
  const chat = text.match(/聊天\s*(\d+)\s*\/\s*(\d+)/);
  const query = text.match(/查询\s*(\d+)\s*\/\s*(\d+)/);
  return {
    chatUsed: chat ? Number(chat[1]) : null,
    chatLimit: chat ? Number(chat[2]) : null,
    queryUsed: query ? Number(query[1]) : null,
    queryLimit: query ? Number(query[2]) : null,
  };
}

/* ══════════════════════════ 假 OpenAI 兼容模型服务 ══════════════════════════ */

/**
 * 本地假模型：
 *  - POST /v1/chat/completions（也接受任何以 /chat/completions 结尾的路径）→ 固定文本；
 *  - 请求带 response_format=json_object 时返回 JSON（内容里同时给 reply/content/text，
 *    兼容实现里可能用到的字段名）；
 *  - 只监听 127.0.0.1，记录每次请求的 path / Authorization / model，用于断言
 *    「服务端真的指到了本地假模型、没有用真实 Key」。
 */
function startMockModelServer() {
  const mock = { server: null, port: 0, address: "", requests: [] };
  const requestHandler = (req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
      if (body.length > 2_000_000) req.destroy();
    });
    req.on("end", () => {
      const url = req.url ?? "";
      if (req.method !== "POST" || !/\/chat\/completions\/?$/.test(url)) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "mock 只支持 POST /chat/completions" } }));
        return;
      }
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch {
        // 非法 JSON 也照常回，别让 E2E 卡在模型服务上。
      }
      const jsonMode = parsed?.response_format?.type === "json_object";
      const requestMessages = Array.isArray(parsed?.messages) ? parsed.messages : [];
      const xssTriggered = requestMessages.some(
        (item) =>
          typeof item?.content === "string" &&
          item.content.includes(XSS_TRIGGER),
      );
      // 默认回纯文本短句；只有用户明确要求 Markdown/列表/步骤（或 XSS 用例）才回格式化文本。
      const markdownRequested = wantsMarkdown(requestMessages);
      const replyText = xssTriggered
        ? XSS_PAYLOAD
        : markdownRequested
          ? MOCK_MARKDOWN_REPLY
          : MOCK_PLAIN_REPLY;
      const systemPrompt = requestMessages.find(
        (item) => item?.role === "system" && typeof item.content === "string",
      )?.content ?? "";
      const content = jsonMode
        ? JSON.stringify({
            reply: replyText,
            content: replyText,
            text: replyText,
          })
        : replyText;
      mock.requests.push({
        at: Date.now(),
        path: url,
        authorization: req.headers.authorization ?? "",
        model: typeof parsed?.model === "string" ? parsed.model : null,
        jsonMode,
        xssTriggered,
        markdownRequested,
        systemPrompt,
        lastUserMessage: lastUserMessageText(requestMessages),
        messageCount: Array.isArray(parsed?.messages) ? parsed.messages.length : 0,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-e2e-mock",
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: parsed?.model ?? MOCK_MODEL,
          choices: [
            { index: 0, message: { role: "assistant", content }, finish_reason: "stop" },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    });
  };
  return new Promise((resolve, reject) => {
    mock.server = http.createServer(requestHandler);
    mock.server.once("error", reject);
    mock.server.listen(Number(process.env.AI_USER_E2E_MOCK_PORT ?? 0), "127.0.0.1", () => {
      const address = mock.server.address();
      mock.port = typeof address === "object" && address ? address.port : 0;
      mock.address =
        typeof address === "object" && address ? String(address.address) : "127.0.0.1";
      resolve(mock);
    });
  });
}

async function stopMockModelServer(mock) {
  if (!mock?.server) return;
  await writeFile(mockRequestsPath, `${JSON.stringify(mock.requests, null, 2)}\n`).catch(
    () => undefined,
  );
  await new Promise((resolve) => {
    try {
      mock.server.closeAllConnections?.();
      mock.server.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

function buildStatic() {
  if (skipBuild) {
    console.log(
      `  AI_USER_E2E_SKIP_BUILD=1：不重新构建，使用已有 ${path.relative(process.cwd(), staticDir)}`,
    );
    return;
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    console.log("  没有已有构建，先构建独立静态产物");
  }
  console.log(
    `  构建独立静态产物 → ${path.relative(process.cwd(), staticDir)}（BUILD_OUT，不覆盖 dist/）`,
  );
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, BUILD_OUT: path.relative(process.cwd(), staticDir) },
    stdio: ["ignore", "ignore", "inherit"],
  });
}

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

function listPortPids() {
  try {
    return execFileSync("lsof", ["-ti", `tcp:${PORT}`], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 上一轮验证残留的服务先结束掉（只针对本脚本自己的端口，绝不动 8787 / 8788）。 */
async function endExistingServerOnPort() {
  if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
  const initialPids = listPortPids();
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp(base))) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 已有验证服务残留（pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // 已经退出。
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids().length === 0) return true;
    await sleep(200);
  }
  for (const pid of listPortPids()) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // 已经退出。
    }
  }
  return !(await isServerUp(base));
}

async function startOwnServer(mock) {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动验证服务（先手动结束占用进程）`);
  }
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(
      `构建产物不存在：${path.join(staticDir, "index.html")}；` +
        `请先执行 BUILD_OUT=${path.relative(process.cwd(), staticDir)} node scripts/build.mjs`,
    );
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }

  const mockUrl = `http://127.0.0.1:${mock.port}/v1`;
  // 再写一份假配置文件兜底：即使环境变量读取顺序变了，也绝不会读到真实的 .data/ai.json。
  await writeFile(
    aiConfigPath,
    JSON.stringify({ apiKey: FAKE_KEY, baseUrl: mockUrl, model: MOCK_MODEL, timeoutMs: 5000 }),
  );
  const env = { ...process.env };
  // 别让父进程 / 本机真实密钥渗进验证服务。
  for (const key of Object.keys(env)) {
    if (key.startsWith("AI_") && key !== "AI_USER_CHAT_DAILY" && key !== "AI_USER_QUERY_DAILY") {
      delete env[key];
    }
  }
  Object.assign(env, {
    PORT: String(PORT),
    HOST: "127.0.0.1",
    DB_PATH: dbPath,
    STATIC_DIR: staticDir,
    AI_CONFIG_PATH: aiConfigPath,
    AI_API_KEY: FAKE_KEY,
    AI_API_URL: mockUrl,
    AI_MODEL: MOCK_MODEL,
    AI_TIMEOUT_MS: "5000",
    AI_USER_CHAT_DAILY: String(CHAT_DAILY),
    AI_USER_QUERY_DAILY: String(QUERY_DAILY),
    AI_USER_BYOK_MULTIPLIER: String(BYOK_MULTIPLIER),
    AI_USER_LOCAL_TIMEOUT_MS: String(LOCAL_TIMEOUT_MS),
    AI_USER_REPLY_DELAY_MS: String(REPLY_DELAY_MS),
    AI_USER_MIN_GAP_MS: String(MIN_GAP_MS),
  });
  console.log(
    `  启动独立验证服务：PORT=${PORT} DB=${path.relative(process.cwd(), dbPath)} ` +
      `STATIC=${path.relative(process.cwd(), staticDir)}`,
  );
  console.log(`  服务端 AI 指向本地假模型：${mockUrl}（model=${MOCK_MODEL}，假 Key）`);
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  child.stdout.on("data", (chunk) => (log.text += chunk.toString()));
  child.stderr.on("data", (chunk) => (log.text += chunk.toString()));
  child.once("exit", (code) => {
    log.text += `\n[exit ${code}]`;
  });
  const startedAt = Date.now();
  while (Date.now() - startedAt < 30000) {
    if (child.exitCode !== null) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      throw new Error(`验证服务提前退出（code=${child.exitCode}）：\n${log.text.slice(-2000)}`);
    }
    if (await isServerUp(base)) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      return { child, log, mockUrl };
    }
    await sleep(200);
  }
  await writeFile(serverLogPath, log.text).catch(() => undefined);
  throw new Error(`验证服务启动超时：\n${log.text.slice(-2000)}`);
}

async function stopOwnServer(server) {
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
  await writeFile(serverLogPath, server.log.text).catch(() => undefined);
}

/* ══════════════════════════ HTTP helpers ══════════════════════════ */

async function apiRaw(pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, data };
}

async function api(pathname, options = {}) {
  const result = await apiRaw(pathname, options);
  if (!result.ok) {
    throw new Error(
      `API ${options.method ?? "GET"} ${pathname} 返回 ${result.status}: ${JSON.stringify(result.data)}`,
    );
  }
  return result.data;
}

async function login(phone, code = "123456") {
  const data = await api("/api/auth/login", { method: "POST", body: { phone, code } });
  if (!data?.token || !data?.user) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return data;
}

async function aiUserStatus(token) {
  return api("/api/ai/user/status", { token });
}

/* ══════════════════════════ 浏览器 helpers ══════════════════════════ */

async function openAppContext(token, { label, width, height, mobile = false }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    hasTouch: mobile,
    isMobile: mobile,
  });
  contexts.push(context);
  await context.addInitScript((activeToken) => {
    localStorage.setItem("paopao_token", activeToken);
    localStorage.setItem("paopao-appearance", "light");
    localStorage.removeItem("paopao-theme");
  }, token);
  const page = await context.newPage();
  trackPage(page, label);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForSelector(".conversation", { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  return page;
}

function aiChatRoot(page) {
  return page.locator('[data-testid="ai-user-chat"]').first();
}

async function waitForAiRow(page) {
  const row = page.locator('[data-testid="ai-user-conversation"]').first();
  await row.waitFor({ state: "visible", timeout: 25000 });
  return row;
}

async function openAiChat(page) {
  const row = await waitForAiRow(page);
  await row.click();
  const root = aiChatRoot(page);
  await root.waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(700);
  return root;
}

async function aiChatTexts(page, side) {
  return page
    .locator(`[data-testid="ai-user-chat"] .message-row.${side} .message-text`)
    .allInnerTexts()
    .catch(() => []);
}

async function quotaText(page) {
  return textOf(page.locator('[data-testid="ai-user-quota"]'));
}

async function waitForQuota(page, matcher, timeout = 12000) {
  const deadline = Date.now() + timeout;
  let text = await quotaText(page);
  while (Date.now() < deadline) {
    text = await quotaText(page);
    if (matcher(text)) return text;
    await sleep(150);
  }
  return text;
}

async function waitForChatUsedAbove(page, before, timeout = 12000) {
  const deadline = Date.now() + timeout;
  let parsed = quotaNumbers(await quotaText(page));
  while (Date.now() < deadline) {
    parsed = quotaNumbers(await quotaText(page));
    if (parsed.chatUsed !== null && before !== null && parsed.chatUsed > before) return parsed;
    await sleep(150);
  }
  return parsed;
}

async function sendChat(page, text) {
  const area = page.locator('[data-testid="ai-user-chat"] .composer textarea').first();
  await area.waitFor({ state: "visible", timeout: 8000 });
  await area.click();
  await area.fill(text);
  await area.press("Enter");
}

/** 额度用完后输入区可能被禁用 / 移除；失败时返回 false，不抛错。 */
async function trySendChat(page, text) {
  try {
    const area = page.locator('[data-testid="ai-user-chat"] .composer textarea').first();
    if ((await area.count()) === 0) return false;
    if (await area.isDisabled().catch(() => true)) return false;
    await area.click();
    await area.fill(text);
    await area.press("Enter");
    return true;
  } catch {
    return false;
  }
}

async function composerIsLocked(page) {
  const area = page.locator('[data-testid="ai-user-chat"] .composer textarea').first();
  if ((await area.count()) === 0) return true;
  if (await area.isDisabled().catch(() => true)) return true;
  const sendBtn = page.locator('[data-testid="ai-user-chat"] .send-btn').first();
  if ((await sendBtn.count()) > 0 && (await sendBtn.isDisabled().catch(() => false))) return true;
  return false;
}

async function waitForTyping(page, timeout = 4000) {
  return page
    .waitForSelector('[data-testid="ai-user-chat"] .typing-row, [data-testid="ai-user-chat"] .typing-text', {
      state: "visible",
      timeout,
    })
    .then(() => true)
    .catch(() => false);
}

async function waitForReply(page, beforeOtherCount, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let texts = [];
  while (Date.now() < deadline) {
    texts = await aiChatTexts(page, "other");
    if (texts.length > beforeOtherCount) return texts[texts.length - 1];
    await sleep(120);
  }
  return null;
}

async function openChatMoreMenu(page) {
  const more = page
    .locator('[data-testid="ai-user-chat"] button[title="更多"], [data-testid="ai-user-chat"] button[aria-label="更多"]')
    .first();
  if ((await more.count()) === 0) return false;
  await more.click();
  await page.waitForTimeout(250);
  return true;
}

async function closeChatMoreMenu(page) {
  const menuButton = page
    .locator('[data-testid="ai-user-chat"] button[title="更多"], [data-testid="ai-user-chat"] button[aria-label="更多"]')
    .first();
  if (await menuButton.isVisible().catch(() => false)) {
    await menuButton.click().catch(() => undefined);
    await page.waitForTimeout(200);
  }
  if (await isVisible(page.locator('[data-testid="ai-user-chat"] .popover'))) {
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(200);
  }
}

/**
 * 用 Playwright 路由拦截本机 Ollama（不需要真的安装 / 启动 Ollama，也不访问外网）：
 *  - OPTIONS 预检：回 CORS 头（Playwright 的 fulfill 通常直接给主请求放行，但按契约兜住预检，
 *    若浏览器带 access-control-request-private-network 也回 allow-private-network）；
 *  - GET /v1/models：回两个本地模型；
 *  - POST /v1/chat/completions：记录请求体（model + messages），回固定文本。
 * 返回的 intercepted 用于断言「浏览器真的直连了本地服务、请求体带 system/user」。
 */
async function mockLocalOllama(page) {
  const intercepted = { models: 0, chat: [], options: 0, other: [] };
  const corsHeaders = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "access-control-max-age": "600",
  };
  await page.route("http://127.0.0.1:11434/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (method === "OPTIONS") {
      intercepted.options += 1;
      const headers = { ...corsHeaders };
      const requestedPrivate =
        request.headers()["access-control-request-private-network"];
      if (requestedPrivate) headers["access-control-allow-private-network"] = "true";
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (method === "GET" && url.pathname.endsWith("/models")) {
      intercepted.models += 1;
      await route.fulfill({
        status: 200,
        headers: { ...corsHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          object: "list",
          data: LOCAL_DETECTED_MODELS.map((id) => ({ id })),
        }),
      });
      return;
    }
    if (method === "POST" && url.pathname.endsWith("/chat/completions")) {
      let body = null;
      try {
        body = request.postDataJSON();
      } catch {
        body = null;
      }
      const requestMessages = Array.isArray(body?.messages) ? body.messages : [];
      const systemPrompt = requestMessages.find(
        (item) => item?.role === "system" && typeof item.content === "string",
      )?.content ?? "";
      const replyContent = wantsMarkdown(requestMessages)
        ? LOCAL_REPLY
        : LOCAL_PLAIN_REPLY;
      intercepted.chat.push({
        url: request.url(),
        body,
        systemPrompt,
        lastUserMessage: lastUserMessageText(requestMessages),
      });
      await route.fulfill({
        status: 200,
        headers: { ...corsHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          id: "mock-local",
          object: "chat.completion",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: replyContent },
              finish_reason: "stop",
            },
          ],
        }),
      });
      return;
    }
    intercepted.other.push({ method, path: url.pathname });
    await route.fulfill({
      status: 200,
      headers: { ...corsHeaders, "content-type": "application/json" },
      body: "{}",
    });
  });
  return intercepted;
}

async function sendSuToLinMessage(suToken, content) {
  const list = await api("/api/conversations", { token: suToken });
  const conversation = (list.conversations ?? []).find((item) => item?.peer?.id === "u_lin");
  if (!conversation?.id) return null;
  const sent = await api(`/api/conversations/${encodeURIComponent(conversation.id)}/messages`, {
    method: "POST",
    token: suToken,
    body: { content, clientMsgId: `e2e-unread-${Date.now()}` },
  });
  return sent?.message ?? null;
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let mock = null;
let server = null;
let browser = null;
let lin = null;
let su = null;
let chen = null;
let demoDbPath = null;

console.log(`\n泡泡 AI 助手 · 浏览器 E2E · 目标服务 ${base}\n`);
console.log("说明：全部走本地假模型；低额度环境 AI_USER_CHAT_DAILY=" +
  `${CHAT_DAILY} / AI_USER_QUERY_DAILY=${QUERY_DAILY} / AI_USER_REPLY_DELAY_MS=${REPLY_DELAY_MS}` +
  ` / AI_USER_BYOK_MULTIPLIER=${BYOK_MULTIPLIER}\n`);

try {
  /* ── 0. 构建 / 假模型 / 独立验证服务 / 演示账号 ─────────────────────── */
  await phase("0. 环境准备：独立构建 + 独立库 + 本地假模型", async () => {
    check("不使用生产实例端口 8787", PORT !== 8787, `PORT=${PORT}`);
    demoDbPath = path.resolve(".data/paopao.db");
    check(
      "使用独立 SQLite（不是演示库 .data/paopao.db）",
      dbPath !== demoDbPath,
      path.relative(process.cwd(), dbPath),
    );
    buildStatic();

    mock = await startMockModelServer();
    check("假模型服务已启动且只监听 127.0.0.1", mock.address === "127.0.0.1", `${mock.address}:${mock.port}`);
    server = await startOwnServer(mock);
    // 启动日志走 pipe 是异步的：给「数据库 xxx」这一行一点时间落地，避免误报。
    let logConfirmed = false;
    for (let tick = 0; tick < 30 && !logConfirmed; tick += 1) {
      logConfirmed = server.log.text.includes(dbPath);
      if (!logConfirmed) await sleep(100);
    }
    check(
      "验证服务日志确认用的是独立数据库",
      logConfirmed,
      path.relative(process.cwd(), dbPath),
    );
    check("独立数据库文件已创建", existsSync(dbPath));

    const version = await api("/api/version");
    let builtId = null;
    try {
      builtId = JSON.parse(await readFile(path.join(staticDir, "build.json"), "utf8")).id;
    } catch {
      // 构建产物缺失时后面会失败。
    }
    check(
      "验证服务加载的是本次独立构建产物（build id 一致）",
      Boolean(version?.id) && version.id === builtId,
      `build id=${version?.id ?? "?"}`,
    );

    // 服务端 AI 必须指向本地假模型：平台默认 Key 可用（AI_API_KEY 假 Key 生效）。
    const legacyAi = await api("/api/ai/status", { token: (await login(DEMO_LIN)).token });
    check("服务端 AI 使用平台假 Key（sharedAvailable=true）", legacyAi.sharedAvailable === true);

    lin = await login(DEMO_LIN);
    su = await login(DEMO_SU);
    chen = await login(DEMO_CHEN);
    check("演示账号林一验证码登录成功", lin.user?.name === "林一", lin.user?.name);
    check("演示账号苏晚验证码登录成功", su.user?.name === "苏晚", su.user?.name);
    check("演示账号陈默验证码登录成功", chen.user?.name === "陈默", chen.user?.name);

    // 用陈默验证 AI 状态接口契约（不消耗额度），同时给手机端留一个「会话已存在」的账号。
    let status = null;
    try {
      status = await aiUserStatus(chen.token);
    } catch (error) {
      status = null;
      warn(`GET /api/ai/user/status 不可用：${error.message}`);
    }
    check("GET /api/ai/user/status 可用", Boolean(status), status ? "" : "接口不可用（后端 AI 助手未完成时会是这个结果）");
    if (status) {
      check("AI 助手可用（available=true）", status.available === true, JSON.stringify({ available: status.available, byok: status.byok, isAdmin: status.isAdmin }));
      check("AI 账号名正确", status.name === AI_ASSISTANT_NAME, status.name);
      check("返回 AI 单聊会话 id（懒创建）", Boolean(status.conversationId), String(status.conversationId));
      check(
        "聊天额度来自服务端环境变量（limit=" + CHAT_DAILY + "）",
        status.quota?.chat?.limit === CHAT_DAILY && status.quota?.chat?.used === 0,
        JSON.stringify(status.quota?.chat),
      );
      check(
        "查询额度来自服务端环境变量（limit=" + QUERY_DAILY + "）",
        status.quota?.query?.limit === QUERY_DAILY && status.quota?.query?.used === 0,
        JSON.stringify(status.quota?.query),
      );
      check(
        "额度重置时间在未来 24h 内",
        typeof status.quota?.resetAt === "number" &&
          status.quota.resetAt > Date.now() &&
          status.quota.resetAt <= Date.now() + 25 * 3600 * 1000,
        new Date(status.quota?.resetAt ?? 0).toISOString(),
      );
    }

    // 造未读场景：苏晚给林一发一条消息（林一还没登录浏览器，这条会变成未读）。
    const seeded = await sendSuToLinMessage(su.token, "下班一起吃饭吗？我订好位置了。");
    check("苏晚给林一发一条消息（给 /未读 造数据）", Boolean(seeded?.id), seeded?.content ?? "失败");

    browser = await chromium.launch({
      headless: true,
      args: ["--force-color-profile=srgb", "--font-render-hinting=none"],
    });
  });

  /* ── 1. 桌面：侧栏入口 → 聊天页 → 欢迎卡 / chip → 查询 → 闲聊 → 额度 ── */
  await phase("1. 桌面 1440×900：入口 / 头部 / 欢迎卡 / 命令 chip", async () => {
    const page = await openAppContext(lin.token, {
      label: "desktop",
      width: 1440,
      height: 900,
    });

    const aiRow = await waitForAiRow(page);
    check("侧栏出现 AI 助手会话（ai-user-conversation）", true);
    check("AI 会话行显示「泡泡 AI 助手」", (await textOf(aiRow)).includes(AI_ASSISTANT_NAME), await textOf(aiRow));
    const fileRow = page.locator('[data-testid="assistant-conversation"]').first();
    const aiBox = await aiRow.boundingBox();
    const fileBox = await fileRow.boundingBox();
    check(
      "AI 会话固定在「文件传输助手」上方",
      Boolean(aiBox && fileBox && aiBox.y + aiBox.height <= fileBox.y + 1),
      `ai.y=${aiBox?.y ?? "?"} / 文件助手.y=${fileBox?.y ?? "?"}`,
    );
    await screenshot(page, "ai-user-01-entry.png");

    // 点进 AI 会话
    await openAiChat(page);
    check("点击 AI 会话进入聊天页（ai-user-chat）", await isVisible(aiChatRoot(page)));
    check(
      "聊天页标题是「泡泡 AI 助手」",
      (await textOf(page.locator('[data-testid="ai-user-chat"] .chat-name'))).includes(AI_ASSISTANT_NAME),
      await textOf(page.locator('[data-testid="ai-user-chat"] .chat-name')),
    );
    const badge = page.locator('[data-testid="ai-user-badge"]');
    check("头部有 AI 角标（ai-user-badge）", await isVisible(badge), await textOf(badge));
    check("AI 角标文案含 AI", /AI/i.test(await textOf(badge)), await textOf(badge));

    const quotaReady = await waitForQuota(
      page,
      (text) => /聊天\s*0\s*\/\s*\d+/.test(text) && /查询\s*0\s*\/\s*\d+/.test(text),
      12000,
    );
    const quota0 = quotaNumbers(quotaReady);
    check(
      `头部额度显示「聊天 0/${CHAT_DAILY} · 查询 0/${QUERY_DAILY}」`,
      quota0.chatUsed === 0 && quota0.chatLimit === CHAT_DAILY && quota0.queryUsed === 0 && quota0.queryLimit === QUERY_DAILY,
      quotaReady,
    );

    const note = page.locator('[data-testid="ai-user-note"]');
    check("有「只能看你自己的数据」常驻提示条（ai-user-note）", await isVisible(note), await textOf(note));
    check(
      "提示条说明数据范围 / 重置",
      /数据/.test(await textOf(note)) && /额度|重置/.test(await textOf(note)),
      await textOf(note),
    );

    const intro = page.locator('[data-testid="ai-user-intro"]');
    check(
      "空会话有欢迎卡（ai-user-intro）",
      await isVisible(intro),
      (await textOf(intro)).slice(0, 80),
    );
    check(
      "欢迎卡文案与契约一致",
      (await textOf(intro)).includes(AI_USER_WELCOME_LINES[0].slice(0, 12)),
      (await textOf(intro)).slice(0, 80),
    );
    const chipIds = await page
      .locator('[data-testid^="ai-user-command-"]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")));
    check(
      "命令 chip 数量与 AI_USER_COMMANDS 一致",
      chipIds.length === AI_USER_COMMANDS.length,
      `${chipIds.length}/${AI_USER_COMMANDS.length}`,
    );
    const expectedChipIds = AI_USER_COMMANDS.map((command) => `ai-user-command-${command.id}`);
    check(
      "13 个命令 chip 全部按契约渲染",
      expectedChipIds.every((id) => chipIds.includes(id)),
      `缺：${expectedChipIds.filter((id) => !chipIds.includes(id)).join(",") || "无"}`,
    );

    // 隐藏不适用入口（spec §6.1 / §8.2.8）
    check(
      "AI 会话内没有 ✦ AI 帮写入口（ai-entry）",
      (await page.locator('[data-testid="ai-entry"]').count()) === 0,
    );
    const callButtons = page.locator(
      FORBIDDEN_CALL_TITLES.map(
        (title) => `button[title="${title}"], button[aria-label="${title}"]`,
      ).join(", "),
    );
    check("AI 会话内没有「语音通话 / 视频通话」按钮", (await callButtons.count()) === 0);
    const menuOpened = await openChatMoreMenu(page);
    check(
      "AI 会话菜单里没有「AI 自动回复」（menu-ai-auto-reply）",
      (await page.locator('[data-testid="menu-ai-auto-reply"]').count()) === 0,
    );
    if (menuOpened) {
      const menuText = await textOf(page.locator('[data-testid="ai-user-chat"] .popover'));
      if (/举报|设置备注|多选消息|AI 接管/.test(menuText)) {
        warn(`AI 会话「更多」菜单仍有不适用入口（spec §6.1）：${menuText.slice(0, 120)}`);
      }
      await closeChatMoreMenu(page);
    } else {
      warn("AI 会话里没找到「更多」菜单：spec §6.1 要求保留置顶 / 免打扰 / 背景 / 样式 / 清空 / 拉黑");
    }

    // 命令 chip：点了只填进输入框，不自动发送
    const chips = page.locator('[data-testid^="ai-user-command-"]');
    check("命令 chip 可见", await isVisible(chips));
    const rowCountBeforeChip = await page.locator('[data-testid="ai-user-chat"] .message-row').count();
    await page.locator('[data-testid="ai-user-command-unread"]').click();
    await page.waitForTimeout(300);
    const composer = page.locator('[data-testid="ai-user-chat"] .composer textarea').first();
    const unreadDraft = await composer.inputValue().catch(() => "");
    check("点「未读」chip 后输入框填入 /未读", unreadDraft === "/未读", `实际：${JSON.stringify(unreadDraft)}`);
    const rowCountAfterChip = await page.locator('[data-testid="ai-user-chat"] .message-row').count();
    check("点 chip 不会自动发送消息", rowCountAfterChip === rowCountBeforeChip, `${rowCountBeforeChip}→${rowCountAfterChip}`);

    await page.locator('[data-testid="ai-user-command-search"]').click();
    await page.waitForTimeout(250);
    const searchDraft = await composer.inputValue().catch(() => "");
    const searchCursor = await composer
      .evaluate((element) => ({
        length: element.value.length,
        selectionStart: element.selectionStart,
      }))
      .catch(() => null);
    check("点「搜消息」chip 填入 /搜索", /^\/搜索\s*$/.test(searchDraft), JSON.stringify(searchDraft));
    check(
      "「搜消息」chip 把光标放到末尾",
      Boolean(searchCursor && searchCursor.selectionStart === searchCursor.length),
      JSON.stringify(searchCursor),
    );
    await composer.fill("");

    await screenshot(page, "ai-user-02-welcome.png");

    /* ── 查询：/未读（确定性结果、不烧模型）────────────────────────── */
    const otherBeforeQuery = (await aiChatTexts(page, "other")).length;
    const mockBeforeQuery = mock.requests.length;
    const queryStartedAt = Date.now();
    await sendChat(page, "/未读");
    const typingSeen = await waitForTyping(page, 4000);
    if (!typingSeen) {
      warn(`没捕获到「正在输入」（AI_USER_REPLY_DELAY_MS=${REPLY_DELAY_MS}，窗口很短）`);
    }
    const unreadReply = await waitForReply(page, otherBeforeQuery, 15000);
    must("发送 /未读 后 15s 内收到 AI 回复", Boolean(unreadReply), unreadReply ?? "超时未收到");
    check("AI 回复是未读查询结果（含「未读」）", /未读/.test(unreadReply ?? ""), (unreadReply ?? "").slice(0, 120));
    check(
      "AI 回复含本人未读数据（提到苏晚）",
      /苏晚/.test(unreadReply ?? ""),
      (unreadReply ?? "").slice(0, 160),
    );
    // spec §6.8：查询结果改成纯文本口语排版（标题单独一行 + 一条一行，无 Markdown / 禁标点）。
    const queryBubble = page
      .locator('[data-testid="ai-user-chat"] .message-row.other [data-testid="ai-markdown"]')
      .last();
    const queryRaw = await queryBubble.innerText().catch(() => "");
    const queryText = queryRaw.replace(/\s+/g, " ").trim();
    const queryLines = queryRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    check("查询回复仍走 ai-markdown 安全容器（内容为纯文本）", await isVisible(queryBubble));
    check(
      "查询回复没有 Markdown 装饰（** / - 列表 / 反引号）",
      !queryText.includes("**") &&
        !queryLines.some((line) => line.startsWith("- ")) &&
        !queryText.includes("`"),
      queryText.slice(0, 120),
    );
    check(
      "查询回复不含禁标点（；、——（）《》…… 等）",
      !/[；、—–]|[（）()]|[《》〈〉]|[“”"'「」『』【】]|…/.test(queryText),
      queryText.slice(0, 160),
    );
    check("查询标题单独一行（未读消息）", queryLines[0] === "未读消息", queryLines[0] ?? "");
    check(
      "查询条目一条一行、没有 · 前缀",
      queryLines.length >= 2 && queryLines.slice(1).every((line) => !line.startsWith("·")),
      JSON.stringify(queryLines.slice(0, 3)),
    );
    check(
      "查询每行结尾没有句号",
      queryLines.every((line) => !line.endsWith("。") && !line.endsWith(".")),
      JSON.stringify(queryLines.slice(0, 3)),
    );
    check(
      "查询气泡里没有 strong / li（纯文本）",
      (await queryBubble.locator("strong, li").count()) === 0,
    );
    await screenshot(page, "ai-user-style-02-query.png");
    check(
      "/未读 查询不调用模型（确定性结果）",
      mock.requests.length === mockBeforeQuery,
      `${mockBeforeQuery}→${mock.requests.length}`,
    );
    check("查询回复耗时 < 15s", Date.now() - queryStartedAt < 15000, `${Date.now() - queryStartedAt}ms`);
    const quotaAfterQuery = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return parsed.queryUsed === 1 && parsed.queryLimit === QUERY_DAILY;
      },
      12000,
    );
    const parsedAfterQuery = quotaNumbers(quotaAfterQuery);
    check("头部查询额度变成 1/1", parsedAfterQuery.queryUsed === 1, quotaAfterQuery);
    const statusAfterQuery = await aiUserStatus(lin.token);
    check(
      "服务端额度：查询 used=1（查询同时占 1 条聊天额度）",
      statusAfterQuery.quota.query.used === 1 && statusAfterQuery.quota.chat.used === 1,
      JSON.stringify(statusAfterQuery.quota),
    );
    await screenshot(page, "ai-user-03-unread-reply.png");

    /* ── 闲聊：走假模型，回复固定文本 ─────────────────────────────── */
    const otherBeforeChat = (await aiChatTexts(page, "other")).length;
    const mockBeforeChat = mock.requests.length;
    const chatQuotaBefore = quotaNumbers(await quotaText(page)).chatUsed;
    await sendChat(page, "今天有点累，陪我聊两句吧。");
    const chatStartedAt = Date.now();
    const chatReply = await waitForReply(page, otherBeforeChat, 15000);
    must("发送闲聊后 15s 内收到 AI 回复", Boolean(chatReply), chatReply ?? "超时未收到");
    const chatBubble = page
      .locator('[data-testid="ai-user-chat"] .message-row.other [data-testid="ai-markdown"]')
      .last();
    check("闲聊回复仍走 ai-markdown 安全渲染容器", await isVisible(chatBubble));
    check(
      "闲聊默认纯文本短句（1~2 句、不出现格式装饰）",
      (chatReply ?? "").includes(MOCK_PLAIN_REPLY) &&
        (await chatBubble.locator("strong, ul, ol, pre, table").count()) === 0,
      (chatReply ?? "").slice(0, 100),
    );
    check(
      "闲聊回复不含 Markdown 符号与书面标点",
      !/\*\*|`|^\s*-\s/m.test(chatReply ?? "") &&
        !/[；、—–（）()《》〈〉“”"「」『』…]/.test(chatReply ?? ""),
      (chatReply ?? "").slice(0, 120),
    );
    // spec §6.8.2：动态 system prompt = 人设/边界 + 说话方式 + 本人「平时聊天的习惯」profile。
    const casualRequest = [...mock.requests]
      .reverse()
      .find((request) => (request.lastUserMessage ?? "").includes("今天有点累"));
    must("假模型收到了闲聊请求（可断言动态 system prompt）", Boolean(casualRequest), "未找到对应模型请求");
    check(
      "system prompt 含「说话方式」风格指令",
      (casualRequest?.systemPrompt ?? "").includes("说话方式"),
    );
    check(
      "system prompt 明确「不要用 Markdown 装饰」与「破折号」",
      (casualRequest?.systemPrompt ?? "").includes("不要用 Markdown 装饰") &&
        (casualRequest?.systemPrompt ?? "").includes("破折号"),
    );
    check(
      "system prompt 含本人「平时聊天的习惯」风格 profile",
      (casualRequest?.systemPrompt ?? "").includes("平时聊天的习惯") &&
        /采样 \d+ 条本人消息/.test(casualRequest?.systemPrompt ?? ""),
      (casualRequest?.systemPrompt ?? "").slice(-140),
    );
    await screenshot(page, "ai-user-style-01-casual.png");
    check(
      "闲聊确实调用了一次本地假模型",
      mock.requests.length === mockBeforeChat + 1,
      `${mockBeforeChat}→${mock.requests.length}`,
    );
    check("闲聊回复耗时 < 15s", Date.now() - chatStartedAt < 15000, `${Date.now() - chatStartedAt}ms`);
    const parsedAfterChat = await waitForChatUsedAbove(page, chatQuotaBefore, 12000);
    check(
      "头部聊天额度 used 增加",
      chatQuotaBefore !== null && parsedAfterChat.chatUsed !== null && parsedAfterChat.chatUsed > chatQuotaBefore,
      `${chatQuotaBefore}→${parsedAfterChat.chatUsed}（${await quotaText(page)}）`,
    );
    const statusAfterChat = await aiUserStatus(lin.token);
    check(
      "服务端额度：闲聊后聊天 used 比查询后多 1",
      statusAfterChat.quota.chat.used === statusAfterQuery.quota.chat.used + 1,
      JSON.stringify(statusAfterChat.quota.chat),
    );
    await screenshot(page, "ai-user-04-chat-reply.png");

    /* ── 低额度耗尽：banner + 输入区锁定 + 不再回复 ─────────────────── */
    let statusNow = await aiUserStatus(lin.token);
    let extraSends = 0;
    const modelCallsBeforeLoop = mock.requests.length;
    while (statusNow.quota.chat.used < CHAT_DAILY && extraSends < 6) {
      const otherBefore = (await aiChatTexts(page, "other")).length;
      await sendChat(page, `再聊一句吧（第 ${extraSends + 1} 条）。`);
      const reply = await waitForReply(page, otherBefore, 15000);
      must(`补发闲聊 ${extraSends + 1} 后收到回复`, Boolean(reply), reply ?? "超时未收到");
      check(
        `补发闲聊 ${extraSends + 1} 调用本地假模型`,
        mock.requests.length > modelCallsBeforeLoop + extraSends,
        `${mock.requests.length} 次`,
      );
      extraSends += 1;
      await sleep(400);
      statusNow = await aiUserStatus(lin.token);
    }
    check(
      "聊天额度已用满（used = limit）",
      statusNow.quota.chat.used === CHAT_DAILY && statusNow.quota.chat.remaining === 0,
      JSON.stringify(statusNow.quota.chat),
    );

    const banner = page.locator('[data-testid="ai-user-limit-banner"]');
    await banner
      .first()
      .waitFor({ state: "visible", timeout: 12000 })
      .catch(() => undefined);
    if (!(await isVisible(banner))) {
      // 兜底：再发一条，服务端额度用完会回固定提示（每天一次），前端收到后应刷新出提示条。
      await trySendChat(page, "还在吗？");
      await sleep(1500);
      await banner
        .first()
        .waitFor({ state: "visible", timeout: 10000 })
        .catch(() => undefined);
    }
    const bannerText = await textOf(banner);
    check("额度用完后出现 ai-user-limit-banner", await isVisible(banner), bannerText);
    check(
      "提示条写明「今日 AI 额度已用完，明天 0 点重置」",
      /额度/.test(bannerText) && /(0\s*点|明天)/.test(bannerText),
      bannerText,
    );
    const locked = page.locator('[data-testid="ai-user-input-locked"]');
    check("额度用完后输入区有 ai-user-input-locked 标记", (await locked.count()) > 0);
    check("额度用完后输入框 / 发送按钮已禁用", await composerIsLocked(page));

    const statusAtLimit = await aiUserStatus(lin.token);
    check(
      "服务端额度保持 used=limit、remaining=0",
      statusAtLimit.quota.chat.used === CHAT_DAILY && statusAtLimit.quota.chat.remaining === 0,
      JSON.stringify(statusAtLimit.quota.chat),
    );

    const otherBeforeLocked = (await aiChatTexts(page, "other")).length;
    const modelCallsAtLimit = mock.requests.length;
    await trySendChat(page, "额度用完还能发吗？");
    await sleep(2000);
    const otherTextsAfterLocked = await aiChatTexts(page, "other");
    const newTexts = otherTextsAfterLocked.slice(otherBeforeLocked);
    check(
      "额度用完后不再产生新的 AI 回复",
      newTexts.every((text) => /额度|用完/.test(text)) && mock.requests.length === modelCallsAtLimit,
      `新增 ${newTexts.length} 条：${newTexts.join(" | ").slice(0, 120)}`,
    );
    await screenshot(page, "ai-user-05-limit.png");
  });

  /* ── 2. /搜索：命中本人聊天记录（用苏晚，额度各自独立）───────────── */
  await phase("2. /搜索 小馆：命中本人已有聊天记录", async () => {
    const page = await openAppContext(su.token, {
      label: "search",
      width: 1440,
      height: 900,
    });
    await openAiChat(page);
    check("苏晚也能看到 AI 会话入口并进入聊天页", await isVisible(aiChatRoot(page)));

    const otherBeforeSearch = (await aiChatTexts(page, "other")).length;
    const mockBeforeSearch = mock.requests.length;
    const startedAt = Date.now();
    await sendChat(page, `/搜索 ${SEARCH_KEYWORD}`);
    const searchReply = await waitForReply(page, otherBeforeSearch, 15000);
    must("发送 /搜索 后 15s 内收到 AI 回复", Boolean(searchReply), searchReply ?? "超时未收到");
    check(
      "搜索结果命中本人聊天记录（含种子消息原文「我想吃那家小馆」）",
      (searchReply ?? "").includes(SEARCH_EXPECT),
      (searchReply ?? "").slice(0, 200),
    );
    check(
      "搜索回复带着关键词小馆",
      (searchReply ?? "").includes(SEARCH_KEYWORD),
      (searchReply ?? "").slice(0, 160),
    );
    check(
      "搜索结果不是「没找到」的兜底文案",
      !/没(?:有)?(?:找|搜)到|未找到|没有命中/.test(searchReply ?? ""),
      (searchReply ?? "").slice(0, 160),
    );
    check(
      "/搜索 查询不调用模型（确定性结果）",
      mock.requests.length === mockBeforeSearch,
      `${mockBeforeSearch}→${mock.requests.length}`,
    );
    check("搜索回复耗时 < 15s", Date.now() - startedAt < 15000, `${Date.now() - startedAt}ms`);
    // 前端收到 AI 消息后防抖 500ms 才刷新额度：这里等 UI 真的更新，别抢跑。
    const searchQuotaText = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return parsed.queryUsed !== null && parsed.queryUsed === 1 && parsed.queryLimit === QUERY_DAILY;
      },
      12000,
    );
    check(
      "苏晚的查询额度变成 1/1（每人额度独立）",
      quotaNumbers(searchQuotaText).queryUsed === 1,
      searchQuotaText,
    );
    const suStatus = await aiUserStatus(su.token);
    check(
      "服务端额度：苏晚 query used=1、聊天 used=1（查询同时占聊天额度）",
      suStatus.quota.query.used === 1 && suStatus.quota.chat.used === 1,
      JSON.stringify(suStatus.quota),
    );
    await screenshot(page, "ai-user-06-search.png");

    // ── Markdown 能力保留（spec §6.7）：只有用户明确要求时才用格式，前端仍安全渲染 ──
    const otherBeforeMarkdown = (await aiChatTexts(page, "other")).length;
    const mockBeforeMarkdown = mock.requests.length;
    await sendChat(page, "用 Markdown 列 3 条建议");
    const markdownReply = await waitForReply(page, otherBeforeMarkdown, 15000);
    must("明确要求 Markdown 后 15s 内收到 AI 回复", Boolean(markdownReply), markdownReply ?? "超时未收到");
    const markdownRequest = [...mock.requests]
      .reverse()
      .find((request) => (request.lastUserMessage ?? "").includes("Markdown"));
    check(
      "明确要求 Markdown 时假模型返回 Markdown（请求带触发词）",
      Boolean(markdownRequest?.markdownRequested) &&
        mock.requests.length === mockBeforeMarkdown + 1,
      `markdownRequested=${String(markdownRequest?.markdownRequested)} / 调用 ${mockBeforeMarkdown}→${mock.requests.length}`,
    );
    const mdBubble = page
      .locator('[data-testid="ai-user-chat"] .message-row.other [data-testid="ai-markdown"]')
      .last();
    check("明确要求后 AI 气泡仍渲染 Markdown（ai-markdown 容器）", await isVisible(mdBubble));
    check(
      "Markdown 含加粗 strong",
      (await mdBubble.locator("strong").count()) >= 1,
      `${await mdBubble.locator("strong").count()} 个`,
    );
    check(
      "Markdown 含列表 ul > li（≥2）",
      (await mdBubble.locator("ul > li").count()) >= 2,
      `${await mdBubble.locator("ul > li").count()} 项`,
    );
    check(
      "Markdown 含引用 blockquote",
      (await mdBubble.locator("blockquote").count()) >= 1,
    );
    check(
      "Markdown 含围栏代码块 pre > code",
      (await mdBubble.locator("pre > code").count()) >= 1,
      await textOf(mdBubble.locator("pre > code")),
    );
    check(
      "Markdown 含表格 table",
      (await mdBubble.locator("table").count()) >= 1,
    );
    const officialLink = mdBubble.locator('a[href="https://paopao0515.com"]');
    check(
      "Markdown 官网链接渲染成 a[href]",
      (await officialLink.count()) === 1,
      `${await officialLink.count()} 个`,
    );
    check(
      "Markdown 外链 rel 含 noopener",
      ((await officialLink.first().getAttribute("rel")) ?? "").includes("noopener"),
      String(await officialLink.first().getAttribute("rel")),
    );
    const wikiLink = mdBubble.locator(
      'a[href="https://en.wikipedia.org/wiki/Foo_(bar)"]',
    );
    check(
      "成对括号的合法链接 href 完整",
      (await wikiLink.count()) === 1,
      `${await wikiLink.count()} 个 / ${String(await wikiLink.first().getAttribute("href"))}`,
    );
    check(
      "成对括号链接只剩文字 wiki、不残留 `)`",
      (await textOf(wikiLink.first())) === "wiki" &&
        !(await textOf(mdBubble)).includes("wiki)"),
      `wiki=${JSON.stringify(await textOf(wikiLink.first()))}`,
    );
    await screenshot(page, "ai-user-style-03-markdown.png");

    // ── XSS 安全：假模型返回 script / img onerror / javascript: 链接，只能当纯文本 ──
    const otherBeforeXss = (await aiChatTexts(page, "other")).length;
    const mockBeforeXss = mock.requests.length;
    await sendChat(page, XSS_TRIGGER);
    const xssReply = await waitForReply(page, otherBeforeXss, 15000);
    must("XSS 用例：危险文本 15s 内收到 AI 回复", Boolean(xssReply), xssReply ?? "超时未收到");
    check(
      "假模型确实按触发词返回了 XSS 文本",
      mock.requests.slice(mockBeforeXss).some((request) => request.xssTriggered),
      `新增 ${mock.requests.length - mockBeforeXss} 次模型请求`,
    );
    const xssBubble = page
      .locator('[data-testid="ai-user-chat"] .message-row.other [data-testid="ai-markdown"]')
      .last();
    check("危险文本仍按 Markdown 容器渲染（内容当纯文本）", await isVisible(xssBubble));
    check(
      "危险 <script> 不执行：window.__xss 未定义",
      (await page.evaluate(() => window.__xss)) === undefined,
    );
    check(
      "AI 气泡内没有生成 <script> 元素",
      (await page.locator('[data-testid="ai-user-chat"] script').count()) === 0,
    );
    check(
      "原始 <img onerror> 不会生成图片元素",
      (await xssBubble.locator("img").count()) === 0,
    );
    check(
      "javascript: 链接不会生成危险 href",
      (await page.locator('[data-testid="ai-user-chat"] a[href^="javascript:"]').count()) === 0,
    );
    const unsafeLinkText = xssBubble.locator(".md-link-text");
    check(
      "javascript: 链接渲染为纯文本标签 x",
      (await unsafeLinkText.count()) >= 1 && (await textOf(unsafeLinkText)) === "x",
      await textOf(unsafeLinkText),
    );
    check(
      "非法链接没有残留 `)` / javascript: 文本",
      !(await textOf(xssBubble)).includes(")") &&
        !(await textOf(xssBubble)).includes("javascript:"),
      (await textOf(xssBubble)).slice(0, 160),
    );
    check(
      "危险标签按纯文本原样显示（能看到 script 原文）",
      (await textOf(xssBubble)).includes("window.__xss"),
      (await textOf(xssBubble)).slice(0, 160),
    );

    // ── 普通会话消息仍是纯文本：不出现 ai-markdown ──
    const linConversation = page
      .locator(".conversation")
      .filter({ has: page.locator(".conversation-name", { hasText: "林一" }) });
    await linConversation.first().click();
    await page.waitForSelector('[data-testid="chat"]', { timeout: 10000 });
    await page.waitForTimeout(700);
    check(
      "普通会话消息气泡不出现 ai-markdown（纯文本）",
      (await page.locator('[data-testid="chat"] [data-testid="ai-markdown"]').count()) === 0,
    );
    check(
      "普通会话文本气泡仍是纯文本 span.message-text",
      (await page.locator('[data-testid="chat"] .message-row .message-text').count()) > 0,
    );
  });

  /* ── 3. 手机 390×844：入口 / 聊天页 / 不横向溢出 ─────────────────── */
  await phase("3. 手机 390×844：入口与聊天页布局", async () => {
    const page = await openAppContext(chen.token, {
      label: "mobile",
      width: 390,
      height: 844,
      mobile: true,
    });
    const aiRow = await waitForAiRow(page);
    check("手机端侧栏出现 AI 助手会话", await isVisible(aiRow));
    const fileRow = page.locator('[data-testid="assistant-conversation"]').first();
    const aiBox = await aiRow.boundingBox();
    const fileBox = await fileRow.boundingBox().catch(() => null);
    check(
      "手机端 AI 会话仍在「文件传输助手」上方",
      Boolean(aiBox && fileBox && aiBox.y + aiBox.height <= fileBox.y + 1),
      `ai.y=${aiBox?.y ?? "?"} / 文件助手.y=${fileBox?.y ?? "?"}`,
    );
    await screenshot(page, "ai-user-07-mobile-entry.png");

    await openAiChat(page);
    check("手机端进入 AI 聊天页（ai-user-chat）", await isVisible(aiChatRoot(page)));
    check("手机端头部有 AI 角标", await isVisible(page.locator('[data-testid="ai-user-badge"]')));
    const mobileQuota = await waitForQuota(page, (text) => /聊天\s*0\s*\//.test(text), 12000);
    check("手机端头部显示额度", /聊天/.test(mobileQuota), mobileQuota);
    check("手机端欢迎卡可见", await isVisible(page.locator('[data-testid="ai-user-intro"]')));
    const noOverflow = await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1;
    });
    check("手机端 AI 聊天页无横向溢出", noOverflow);
    await screenshot(page, "ai-user-08-mobile-chat.png");

    // ── 手机端 Markdown 排版：代码块 / 表格不撑破 390 宽度（用全新额度账号，不影响陈默 BYOK 断言）──
    const nearby = await login(DEMO_NEARBY);
    const mdMobile = await openAppContext(nearby.token, {
      label: "md-mobile",
      width: 390,
      height: 844,
      mobile: true,
    });
    await openAiChat(mdMobile);
    const otherBeforeMdMobile = (await aiChatTexts(mdMobile, "other")).length;
    await sendChat(mdMobile, "给我一段 Markdown 看看排版。");
    const mdMobileReply = await waitForReply(mdMobile, otherBeforeMdMobile, 15000);
    must("手机端 Markdown 闲聊 15s 内收到 AI 回复", Boolean(mdMobileReply), mdMobileReply ?? "超时未收到");
    const mdMobileBubble = mdMobile.locator('[data-testid="ai-markdown"]').last();
    check("手机端 AI 回复按 Markdown 渲染（ai-markdown）", await isVisible(mdMobileBubble));
    check(
      "手机端 Markdown 含代码块与表格",
      (await mdMobileBubble.locator("pre > code").count()) > 0 &&
        (await mdMobileBubble.locator("table").count()) > 0,
      `pre>code=${await mdMobileBubble.locator("pre > code").count()} / table=${await mdMobileBubble.locator("table").count()}`,
    );
    const mdMobileOverflow = await mdMobile.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1;
    });
    check("手机端代码块 / 表格不撑破 390 宽度（页面无横向溢出）", mdMobileOverflow);
    await screenshot(mdMobile, "ai-user-md-03-mobile.png");
  });

  /* ── 4. BYOK：接入自己的 API / 本地小模型，额度翻倍（spec §六点五 / §六点六）── */
  await phase("4. BYOK：接入自己的 API / 本地小模型，额度翻倍", async () => {
    const page = await openAppContext(chen.token, {
      label: "byok",
      width: 1440,
      height: 900,
    });
    await openAiChat(page);

    // 陈默的额度没有被前面用例消耗，BYOK 前应是环境默认 3 / 1。
    const quotaBeforeByok = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return (
          parsed.chatLimit === CHAT_DAILY &&
          parsed.queryLimit === QUERY_DAILY &&
          parsed.chatUsed === 0
        );
      },
      12000,
    );
    check(
      `BYOK 前头部额度是环境默认值（聊天 0/${CHAT_DAILY} · 查询 0/${QUERY_DAILY}）`,
      Boolean(quotaBeforeByok),
      quotaBeforeByok,
    );
    const configBefore = await api("/api/ai/config", { token: chen.token });
    check("BYOK 前服务端没有用户自己的 API", configBefore.own?.configured === false);
    const introApi = page.locator('[data-testid="ai-user-intro-api"]');
    check(
      "空会话欢迎卡有「接入自己的 API」文字入口（ai-user-intro-api）",
      (await introApi.count()) > 0 && (await textOf(introApi)).includes("接入自己的 API"),
      await textOf(introApi),
    );

    // 1) 头部入口打开弹窗；弹窗有入场动画，等 ≥900ms 再断言 / 截图。
    const apiEntry = page.locator('[data-testid="ai-user-api-entry"]');
    check("AI 会话头部有「接入自己的 API」入口（ai-user-api-entry）", await isVisible(apiEntry));
    await apiEntry.click();
    const apiModal = page.locator('[data-testid="ai-user-api-modal"]');
    await apiModal.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(1000);
    check("打开「接入自己的 API」弹窗（ai-user-api-modal）", await isVisible(apiModal));
    const currentBefore = await textOf(page.locator('[data-testid="ai-user-api-current"]'));
    check("弹窗当前来源显示「平台默认额度」", currentBefore.includes("平台默认额度"), currentBefore);
    check(
      "弹窗有「测试连接」按钮（只断言存在，不点击、不访问外网）",
      (await page.locator('[data-testid="ai-user-api-test"]').count()) === 1,
    );

    // 2) Kimi 预设：只断言自动填好、不保存（保存域名会触发服务端 DNS 解析，环境可能 flaky）。
    await page.locator('[data-testid="ai-user-api-provider-kimi"]').click();
    await page.waitForTimeout(300);
    const baseInput = page.locator('[data-testid="ai-user-api-base-url"]');
    const modelInput = page.locator('[data-testid="ai-user-api-model"]');
    check(
      "选 Kimi 预设自动填好接口地址",
      (await baseInput.inputValue()) === KIMI_BASE_URL,
      await baseInput.inputValue(),
    );
    check(
      "选 Kimi 预设自动填好模型名",
      (await modelInput.inputValue()) === KIMI_MODEL,
      await modelInput.inputValue(),
    );
    check(
      "预设模式下地址 / 模型只读（不给填错的机会）",
      (await baseInput.evaluate((element) => element.readOnly)) === true &&
        (await modelInput.evaluate((element) => element.readOnly)) === true,
    );
    check(
      "只选预设不会保存（服务端仍是平台默认额度）",
      (await api("/api/ai/config", { token: chen.token })).own?.configured === false,
    );
    await screenshot(page, "ai-user-byok-01-modal.png");

    // 3) 切「自定义」：用数字保留 IP 保存（服务端只本地校验、不做 DNS、不联网）。
    await page.locator('[data-testid="ai-user-api-provider-custom"]').click();
    await page.waitForTimeout(300);
    check(
      "切「自定义」后地址 / 模型可编辑",
      (await baseInput.evaluate((element) => element.readOnly)) === false,
    );
    await baseInput.fill(BYOK_BASE_URL);
    await modelInput.fill(BYOK_MODEL);
    await page.locator('[data-testid="ai-user-api-key"]').fill(FAKE_BYOK_KEY);
    await page.locator('[data-testid="ai-user-api-save"]').click();
    await apiModal.waitFor({ state: "hidden", timeout: 15000 });

    const configSaved = await api("/api/ai/config", { token: chen.token });
    check(
      "保存后服务端已接入自己的 API（configured=true）",
      configSaved.own?.configured === true,
      JSON.stringify(configSaved.own ?? null),
    );
    check(
      "服务端保存的接口地址 / 模型正确",
      configSaved.own?.baseUrl === BYOK_BASE_URL && configSaved.own?.model === BYOK_MODEL,
      `${configSaved.own?.baseUrl ?? "?"} / ${configSaved.own?.model ?? "?"}`,
    );
    check(
      "保存响应不回明文 Key、只回尾号",
      !JSON.stringify(configSaved).includes(FAKE_BYOK_KEY) &&
        String(configSaved.own?.keyHint ?? "").includes("****"),
      String(configSaved.own?.keyHint ?? "无尾号"),
    );

    const byokChip = page.locator('[data-testid="ai-user-byok-chip"]');
    await byokChip.waitFor({ state: "visible", timeout: 12000 });
    check(
      "接入后 AI 会话头部出现「自带 API」chip（ai-user-byok-chip）",
      await isVisible(byokChip),
      await textOf(byokChip),
    );

    const expectedChatLimit = CHAT_DAILY * BYOK_MULTIPLIER;
    const expectedQueryLimit = QUERY_DAILY * BYOK_MULTIPLIER;
    const quotaByok = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return parsed.chatLimit === expectedChatLimit && parsed.queryLimit === expectedQueryLimit;
      },
      12000,
    );
    check(
      `接入后头部额度翻倍（聊天 0/${expectedChatLimit} · 查询 0/${expectedQueryLimit}）`,
      Boolean(quotaByok),
      quotaByok,
    );
    const statusByok = await aiUserStatus(chen.token);
    check(
      "服务端 status：byok=true 且额度按 AI_USER_BYOK_MULTIPLIER 翻倍",
      statusByok.byok === true &&
        statusByok.quota.chat.limit === expectedChatLimit &&
        statusByok.quota.query.limit === expectedQueryLimit,
      JSON.stringify({ byok: statusByok.byok, quota: statusByok.quota }),
    );
    await screenshot(page, "ai-user-byok-02-saved.png");

    // 4) BYOK 下查询仍是确定性结果、不调模型，额度按翻倍后的上限正常扣减。
    const otherBeforeByokQuery = (await aiChatTexts(page, "other")).length;
    const mockBeforeByokQuery = mock.requests.length;
    await sendChat(page, "/未读");
    const byokReply = await waitForReply(page, otherBeforeByokQuery, 15000);
    must("BYOK 下发送 /未读 后 15s 内收到 AI 回复", Boolean(byokReply), byokReply ?? "超时未收到");
    check(
      "BYOK 下 /未读 仍走确定性查询（回复含「未读」、不调模型）",
      /未读/.test(byokReply ?? "") && mock.requests.length === mockBeforeByokQuery,
      `${(byokReply ?? "").slice(0, 80)} · 模型调用 ${mockBeforeByokQuery}→${mock.requests.length}`,
    );
    const quotaAfterByokQuery = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return parsed.chatUsed === 1 && parsed.queryUsed === 1;
      },
      12000,
    );
    check(
      `BYOK 下扣 1 条后头部额度显示 1/${expectedChatLimit} · 1/${expectedQueryLimit}`,
      Boolean(quotaAfterByokQuery),
      quotaAfterByokQuery,
    );
    const statusByokUsed = await aiUserStatus(chen.token);
    check(
      "服务端 status：BYOK used=1/1、remaining 按翻倍上限扣减",
      statusByokUsed.quota.chat.used === 1 &&
        statusByokUsed.quota.query.used === 1 &&
        statusByokUsed.quota.chat.remaining === expectedChatLimit - 1 &&
        statusByokUsed.quota.query.remaining === expectedQueryLimit - 1,
      JSON.stringify(statusByokUsed.quota),
    );

    // 5) 重开弹窗：显示自己的 API + Key 尾号；「改用平台额度」后 chip 消失、额度恢复原上限。
    await apiEntry.click();
    await apiModal.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(1000);
    const currentSaved = await textOf(page.locator('[data-testid="ai-user-api-current"]'));
    check(
      "重开弹窗显示「你自己的 API」与 Key 尾号",
      currentSaved.includes("你自己的 API") && /Key 尾号/.test(currentSaved),
      currentSaved,
    );
    check(
      "重开弹窗回显保存的地址 / 模型",
      (await baseInput.inputValue()) === BYOK_BASE_URL &&
        (await modelInput.inputValue()) === BYOK_MODEL,
      `${await baseInput.inputValue()} / ${await modelInput.inputValue()}`,
    );
    await page.locator('[data-testid="ai-user-api-clear"]').click();
    await page.waitForTimeout(500);
    const clearNotice = await textOf(page.locator('[data-testid="ai-user-api-notice"]'));
    check("点「改用平台额度」给出成功提示", /已改用平台默认额度/.test(clearNotice), clearNotice);
    await page.keyboard.press("Escape");
    await apiModal.waitFor({ state: "hidden", timeout: 10000 });
    await page.waitForTimeout(300);
    check(
      "改用平台额度后「自带 API」chip 消失",
      (await page.locator('[data-testid="ai-user-byok-chip"]').count()) === 0,
    );
    const quotaCleared = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return parsed.chatLimit === CHAT_DAILY && parsed.queryLimit === QUERY_DAILY;
      },
      12000,
    );
    check(
      `改正后头部额度回到原上限（聊天 1/${CHAT_DAILY} · 查询 1/${QUERY_DAILY}，不再翻倍）`,
      Boolean(quotaCleared) && quotaNumbers(quotaCleared).chatUsed === 1,
      quotaCleared,
    );
    const statusCleared = await aiUserStatus(chen.token);
    check(
      "服务端 status：byok=false、额度恢复默认上限",
      statusCleared.byok === false &&
        statusCleared.quota.chat.limit === CHAT_DAILY &&
        statusCleared.quota.query.limit === QUERY_DAILY,
      JSON.stringify({ byok: statusCleared.byok, quota: statusCleared.quota }),
    );
    check(
      "改用平台额度后服务端不再保留用户自己的 API",
      (await api("/api/ai/config", { token: chen.token })).own?.configured === false,
    );
    await screenshot(page, "ai-user-byok-03-cleared.png");

    /* ── 6) 本地小模型（浏览器直连）：Playwright 拦截 Ollama，不装真实服务、不访问外网 ── */
    const intercepted = await mockLocalOllama(page);
    check("本地模型拦截器已就位（page.route 127.0.0.1:11434）", intercepted !== null);
    await apiEntry.click();
    await apiModal.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(1000);
    check(
      "重开弹窗默认停在「云 API」Tab（原云 BYOK 流程不受影响）",
      (await page.locator('[data-testid="ai-user-api-tab-cloud"]').getAttribute("aria-selected")) === "true",
    );
    await page.locator('[data-testid="ai-user-api-tab-local"]').click();
    await page.waitForTimeout(300);
    check(
      "切到「本地小模型」Tab",
      (await page.locator('[data-testid="ai-user-api-tab-local"]').getAttribute("aria-selected")) === "true",
    );
    const localEndpointInput = page.locator('[data-testid="ai-user-api-local-endpoint"]');
    const localModelInput = page.locator('[data-testid="ai-user-api-local-model"]');
    check(
      "本地 Tab 默认 Ollama 预设地址自动填好",
      (await localEndpointInput.inputValue()) === LOCAL_BASE_URL,
      await localEndpointInput.inputValue(),
    );
    await page.locator('[data-testid="ai-user-api-local-preset-ollama"]').click();
    await page.waitForTimeout(200);
    check(
      "选 Ollama 预设自动填好模型名",
      (await localModelInput.inputValue()) === LOCAL_MODEL,
      await localModelInput.inputValue(),
    );
    await screenshot(page, "ai-user-local-01-tab.png");

    // 检测连接：浏览器 GET {base}/models（被上面的 route 拦截）
    await page.locator('[data-testid="ai-user-api-local-detect"]').click();
    await page
      .waitForFunction(
        () => {
          const node = document.querySelector('[data-testid="ai-user-api-local-status"]');
          return Boolean(node && (node.textContent ?? "").includes("连接成功"));
        },
        undefined,
        { timeout: 10000 },
      )
      .catch(() => undefined);
    const detectText = await textOf(page.locator('[data-testid="ai-user-api-local-status"]'));
    check(
      "检测连接成功并列出本地模型数量",
      /连接成功/.test(detectText) && detectText.includes(String(LOCAL_DETECTED_MODELS.length)),
      detectText,
    );
    check("检测走了浏览器 GET /models（被拦截）", intercepted.models >= 1, `GET /models ${intercepted.models} 次`);
    await screenshot(page, "ai-user-local-02-detected.png");

    // 保存：服务端只收 enabled + model；地址 / Key 只留在本机 localStorage
    await page.locator('[data-testid="ai-user-api-local-save"]').click();
    await apiModal.waitFor({ state: "hidden", timeout: 15000 });
    const localChip = page.locator('[data-testid="ai-user-byok-chip"]');
    await localChip.waitFor({ state: "visible", timeout: 12000 });
    check("启用本地模型后 chip 文案变成「本地模型」", (await textOf(localChip)) === "本地模型", await textOf(localChip));
    const quotaLocal = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return parsed.chatLimit === expectedChatLimit && parsed.queryLimit === expectedQueryLimit;
      },
      12000,
    );
    check(
      `启用本地模型后额度按倍率翻倍（聊天 /${expectedChatLimit} · 查询 /${expectedQueryLimit}）`,
      Boolean(quotaLocal),
      quotaLocal,
    );
    const statusLocal = await aiUserStatus(chen.token);
    check(
      "服务端 status.local：enabled=true、model 正确",
      statusLocal.local?.enabled === true && statusLocal.local?.model === LOCAL_MODEL,
      JSON.stringify(statusLocal.local ?? null),
    );
    check(
      "服务端只存 enabled+model（不含本地地址 / Key）",
      !JSON.stringify(statusLocal).includes("11434"),
      JSON.stringify(statusLocal.local ?? null),
    );
    const localStored = await page.evaluate(() => localStorage.getItem("paopao-local-model"));
    check(
      "本地地址只写在本机 localStorage（paopao-local-model）",
      typeof localStored === "string" && localStored.includes("11434") && localStored.includes(LOCAL_MODEL),
      String(localStored ?? "").slice(0, 140),
    );
    await screenshot(page, "ai-user-local-03-saved.png");

    // 发「明确要 Markdown」的消息：服务端 WS 派发 → 页面直连本地模型 → local-reply → 落库广播
    const otherBeforeLocal = (await aiChatTexts(page, "other")).length;
    const chatUsedBeforeLocal = quotaNumbers(await quotaText(page)).chatUsed;
    const modelCallsBeforeLocal = mock.requests.length;
    await sendChat(page, "用 Markdown 列 3 条看看");
    const localReply = await waitForReply(page, otherBeforeLocal, 20000);
    must("本地模型闲聊 20s 内收到 AI 回复气泡", Boolean(localReply), localReply ?? "超时未收到");
    check(
      "回复文本来自本地小模型（Markdown 渲染出「本地小模型收到啦」）",
      (localReply ?? "").includes("本地小模型收到啦"),
      (localReply ?? "").slice(0, 120),
    );
    const localMarkdown = page
      .locator('[data-testid="ai-user-chat"] .message-row.other [data-testid="ai-markdown"]')
      .last();
    check(
      "本地模型回复同样按 Markdown 渲染（含列表 / 代码块 / 表格）",
      (await localMarkdown.locator("ul > li").count()) >= 2 &&
        (await localMarkdown.locator("pre > code").count()) >= 1 &&
        (await localMarkdown.locator("table").count()) >= 1,
      `li=${await localMarkdown.locator("ul > li").count()} / pre=${await localMarkdown.locator("pre > code").count()}`,
    );
    check(
      "浏览器确实直连了本地模型（POST /chat/completions 1 次，被拦截）",
      intercepted.chat.length === 1,
      `${intercepted.chat.length} 次 / other=${JSON.stringify(intercepted.other)}`,
    );
    const localRequest = intercepted.chat[0]?.body ?? {};
    check("本地聊天请求带正确 model", localRequest.model === LOCAL_MODEL, String(localRequest.model ?? "无"));
    const localRoles = Array.isArray(localRequest.messages)
      ? localRequest.messages.map((item) => item?.role)
      : [];
    check(
      "派发的 messages 含 system + user 角色",
      localRoles.includes("system") && localRoles.includes("user"),
      localRoles.join(","),
    );
    check(
      "派发的 user 消息含刚才的「Markdown」要求",
      JSON.stringify(localRequest.messages ?? []).includes("Markdown"),
    );
    // spec §6.8.2：本地小模型路径与云端共用同一份动态 system prompt。
    check(
      "本地 Ollama 派发的 messages[0] 是动态 system prompt（说话方式）",
      localRoles[0] === "system" &&
        (intercepted.chat[0]?.systemPrompt ?? "").includes("说话方式"),
      localRoles.slice(0, 2).join(","),
    );
    check(
      "本地派发的 system prompt 含「平时聊天的习惯」profile 与「不要用 Markdown 装饰」",
      (intercepted.chat[0]?.systemPrompt ?? "").includes("平时聊天的习惯") &&
        (intercepted.chat[0]?.systemPrompt ?? "").includes("不要用 Markdown 装饰") &&
        (intercepted.chat[0]?.systemPrompt ?? "").includes("破折号"),
      (intercepted.chat[0]?.systemPrompt ?? "").slice(-120),
    );
    check(
      "本地回复没有回落服务端模型（假模型调用数不变）",
      mock.requests.length === modelCallsBeforeLocal,
      `${modelCallsBeforeLocal}→${mock.requests.length}`,
    );
    const parsedAfterLocal = await waitForChatUsedAbove(page, chatUsedBeforeLocal, 12000);
    check(
      "本地闲聊消耗 1 条聊天额度",
      chatUsedBeforeLocal !== null && parsedAfterLocal.chatUsed === chatUsedBeforeLocal + 1,
      `${chatUsedBeforeLocal}→${parsedAfterLocal.chatUsed}（${await quotaText(page)}）`,
    );
    await screenshot(page, "ai-user-local-04-reply.png");

    // 停用：重开弹窗 → 本地 Tab → 停用 → chip 消失、额度恢复
    await apiEntry.click();
    await apiModal.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(1000);
    await page.locator('[data-testid="ai-user-api-tab-local"]').click();
    await page.waitForTimeout(300);
    await page.locator('[data-testid="ai-user-api-local-clear"]').click();
    await page.waitForTimeout(500);
    check(
      "点「停用」给出成功提示",
      /已停用本地小模型/.test(await textOf(page.locator('[data-testid="ai-user-api-local-status"]'))),
      await textOf(page.locator('[data-testid="ai-user-api-local-status"]')),
    );
    await page.keyboard.press("Escape");
    await apiModal.waitFor({ state: "hidden", timeout: 10000 });
    await page.waitForTimeout(300);
    check(
      "停用后「本地模型」chip 消失",
      (await page.locator('[data-testid="ai-user-byok-chip"]').count()) === 0,
    );
    const quotaLocalCleared = await waitForQuota(
      page,
      (text) => {
        const parsed = quotaNumbers(text);
        return parsed.chatLimit === CHAT_DAILY && parsed.queryLimit === QUERY_DAILY;
      },
      12000,
    );
    check(
      `停用后额度恢复原上限（聊天 /${CHAT_DAILY} · 查询 /${QUERY_DAILY}）`,
      Boolean(quotaLocalCleared),
      quotaLocalCleared,
    );
    const statusLocalCleared = await aiUserStatus(chen.token);
    check(
      "服务端 status：local.enabled=false、byok=false",
      statusLocalCleared.local?.enabled === false && statusLocalCleared.byok === false,
      JSON.stringify({ local: statusLocalCleared.local ?? null, byok: statusLocalCleared.byok }),
    );
    check(
      "停用后本机 localStorage 配置已清",
      (await page.evaluate(() => localStorage.getItem("paopao-local-model"))) === null,
    );

    // 7) 手机 390×844 弹窗：云 Tab 截图 + 本地 Tab 无横向溢出
    const mobilePage = await openAppContext(chen.token, {
      label: "byok-mobile",
      width: 390,
      height: 844,
      mobile: true,
    });
    await openAiChat(mobilePage);
    await mobilePage.locator('[data-testid="ai-user-api-entry"]').click();
    const mobileModal = mobilePage.locator('[data-testid="ai-user-api-modal"]');
    await mobileModal.waitFor({ state: "visible", timeout: 10000 });
    await mobilePage.waitForTimeout(1000);
    check("手机端能打开「接入自己的 API」弹窗", await isVisible(mobileModal));
    const mobileOverflow = await mobilePage.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1;
    });
    check("手机端 BYOK 弹窗无横向溢出", mobileOverflow);
    await screenshot(mobilePage, "ai-user-byok-04-mobile-modal.png");
    await mobilePage.locator('[data-testid="ai-user-api-tab-local"]').click();
    await mobilePage.waitForTimeout(1000);
    check(
      "手机端「本地小模型」Tab 可打开",
      (await mobilePage.locator('[data-testid="ai-user-api-tab-local"]').getAttribute("aria-selected")) === "true" &&
        (await mobilePage.locator('[data-testid="ai-user-api-local-endpoint"]').count()) > 0,
    );
    const mobileLocalOverflow = await mobilePage.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1;
    });
    check("手机端「本地小模型」Tab 无横向溢出", mobileLocalOverflow);
    await screenshot(mobilePage, "ai-user-local-05-mobile.png");
  });

  /* ── 5. 全局：0 console error + 假模型安全校验 ───────────────────── */
  await phase("5. 全局校验：0 报错 + 假模型安全", async () => {
    check(
      `全程 0 条 pageerror / console error（忽略 favicon）`,
      errors.length === 0,
      errors.length ? `\n${errors.slice(0, 10).join("\n")}` : "",
    );
    check("假模型至少收到一次闲聊调用（证明走的是本地假模型）", mock.requests.length >= 1, `${mock.requests.length} 次`);
    check(
      "假模型只收到 /chat/completions 请求",
      mock.requests.length > 0 &&
        mock.requests.every((request) => /\/chat\/completions\/?$/.test(request.path)),
      mock.requests.map((request) => request.path).join(", ") || "无请求",
    );
    check(
      "假模型收到的全是 E2E 假 Key（没有真实 Key 泄露）",
      mock.requests.length > 0 &&
        mock.requests.every((request) => request.authorization === `Bearer ${FAKE_KEY}`),
      `示例：${mock.requests[0]?.authorization ?? "无请求"}`,
    );
    check(
      "服务端请求的模型名是 mock-chat",
      mock.requests.length > 0 && mock.requests.every((request) => request.model === MOCK_MODEL),
      [...new Set(mock.requests.map((request) => request.model))].join(", ") || "无请求",
    );
    check("E2E 没有写入演示库（独立 DB 断言）", dbPath !== demoDbPath);
  });
} finally {
  console.log("\n── 清理 ──");
  for (const context of contexts) {
    await context.close().catch(() => undefined);
  }
  if (browser) await browser.close().catch(() => undefined);
  await stopOwnServer(server);
  await stopMockModelServer(mock);
  if (!keepDb) {
    for (const suffix of ["", "-shm", "-wal"]) {
      await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
    }
    console.log("  已清理 .data/ai-user-e2e.db（AI_USER_E2E_KEEP_DB=1 可保留）");
  }
  console.log(`  服务端日志：${serverLogPath}`);
  console.log(`  假模型请求记录：${mockRequestsPath}`);

  const passed = checks.filter((item) => item.ok).length;
  if (shots.length > 0) {
    console.log(`\n截图（${shots.length} 张）：\n  ${shots.join("\n  ")}`);
  }
  if (warnings.length > 0) {
    console.log(`\n⚠ 警告（${warnings.length} 条）：\n  ${warnings.join("\n  ")}`);
  }
  if (errors.length > 0) {
    console.log(`\n页面错误（pageerror / console error）：\n  ${errors.slice(0, 20).join("\n  ")}`);
  }
  const failed = checks.length - passed;
  console.log(
    `\n${failed === 0 ? "✔ 全部通过" : "✘ 未通过"}：` +
      `${passed}/${checks.length} 项检查通过，失败 ${failed} 项，` +
      `截图 ${shots.length} 张，页面错误 ${errors.length} 条`,
  );
  if (failed > 0) {
    console.log("失败项：");
    for (const item of checks.filter((entry) => !entry.ok)) {
      console.log(`  ✗ ${item.name}${item.detail ? ` · ${item.detail}` : ""}`);
    }
    process.exitCode = 1;
  }
}
