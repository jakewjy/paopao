/**
 * T5 · 永久回归：AI 助手「撤回消息」上下文隔离
 *
 * 契约：
 *  - AI_USER_ASSISTANT_SPEC §5.3 步骤 2 / §8.1：撤回的消息不触发 AI 回复；
 *  - T6 独立验证观察（2026-11-13）：撤回后**下一条普通消息**触发 AI 回复时，模型上下文里
 *    不得再出现已撤回消息的原文（buildChatMessages 需过滤 recalledAt；仅自己删除/清空同样不进上下文）。
 *
 * 自包含：自带假 OpenAI 兼容模型（只监听 127.0.0.1，返回"收到的上下文"便于断言）+ 自带隔离服务端
 * （独立端口 / 独立 SQLite / 不碰 .data/ai.json 真实 Key）。不依赖浏览器，~10s 跑完。
 *
 * 用法（仓库根目录）：
 *   node scripts/test-t5-ai-context-recall.mjs
 *   可选：T5_CTX_PORT（默认自动找空闲端口）、T5_CTX_STATIC_DIR（默认 dsh-scratchpad/team-t5-dist）
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import WebSocket from "ws";

const ROOT = process.cwd();
const STATIC_DIR = path.resolve(process.env.T5_CTX_STATIC_DIR ?? "dsh-scratchpad/team-t5-dist");
const DB_PATH = path.resolve(process.env.T5_CTX_DB ?? ".data/team-t5-ctx.db");
const LOG_DIR = path.resolve("dsh-scratchpad/team-t5/evidence");
const UNIQUE = `ZQX${Date.now().toString(36).toUpperCase()}`;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "✔" : "✖"} ${name}${ok ? "" : ` — ${detail}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/* ── 假 OpenAI 兼容模型：记录每次请求的 messages，回复里回显模型看到的全部上下文 ── */
const captured = [];
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    try {
      const parsed = JSON.parse(body);
      captured.push(parsed);
    } catch {}
    // 慢速分支：用于验证「模型已开始生成后才撤回」的窗口。
    let slow = false;
    try {
      const messages = JSON.parse(body).messages ?? [];
      slow = messages.some((m) => String(m.content ?? "").includes("慢速撤回测试"));
    } catch {}
    const finish = () => {
    // 回显「模型看到的全部 user/assistant 内容」，这样上下文里若有撤回原文，回复里必然出现。
    let echo = "收到。";
    try {
      const messages = JSON.parse(body).messages ?? [];
      echo = messages
        .filter((m) => m.role !== "system")
        .map((m) => String(m.content))
        .join(" / ");
    } catch {}
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: echo.slice(0, 500) } }] }));
    };
    if (slow) setTimeout(finish, 700);
    else finish();
  });
});
await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
const mockPort = mock.address().port;

/* ── 隔离服务端 ── */
const port = Number(process.env.T5_CTX_PORT ?? 0) || (await freePort());
const BASE = `http://127.0.0.1:${port}`;
if (!existsSync(path.join(STATIC_DIR, "index.html"))) {
  console.error(`静态构建不存在：${STATIC_DIR}（先 BUILD_OUT=dsh-scratchpad/team-t5-dist node scripts/build.mjs）`);
  process.exit(2);
}
await mkdir(LOG_DIR, { recursive: true });
await rm(DB_PATH, { force: true });
await rm(`${DB_PATH}-shm`, { force: true });
await rm(`${DB_PATH}-wal`, { force: true });
const serverLog = [];
const child = spawn(process.execPath, ["server/src/index.ts"], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(port),
    DB_PATH,
    STATIC_DIR,
    // 强制无真实 Key：env 假 Key + 指向本机 mock；AI_CONFIG_PATH 指向不存在的文件防止读到 .data/ai.json
    AI_CONFIG_PATH: "/tmp/t5-ctx-no-ai.json",
    AI_API_KEY: "sk-t5-local-mock-000000",
    AI_API_URL: `http://127.0.0.1:${mockPort}/v1`,
    AI_MODEL: "mock-model",
    AI_USER_CHAT_DAILY: "20",
    AI_USER_QUERY_DAILY: "10",
    AI_USER_REPLY_DELAY_MS: "80",
    AI_USER_MIN_GAP_MS: "50",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
child.stdout.on("data", (d) => serverLog.push(String(d)));
child.stderr.on("data", (d) => serverLog.push(String(d)));

async function fetchJson(token, method, pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

let socket = null;
try {
  // 等服务端就绪
  let ready = false;
  for (let i = 0; i < 60 && !ready; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/version`);
      ready = res.ok;
    } catch {
      await sleep(200);
    }
  }
  if (!ready) throw new Error(`服务端未启动：${serverLog.join("").slice(-800)}`);

  const phone = `165${String(Date.now()).slice(-8)}`;
  const reg = await fetchJson(null, "POST", "/api/auth/register", { phone, name: "T5上下文探针", password: "t5-ctx-123" });
  if (reg.status !== 200) throw new Error(`注册失败 ${reg.status}`);
  const token = reg.data.token;
  await fetchJson(token, "POST", "/api/me/onboarding-seen", {});

  const aiStatus = await fetchJson(token, "GET", "/api/ai/user/status");
  check("AI 助手可用（假模型已配置）", aiStatus.status === 200 && aiStatus.data.available === true, JSON.stringify(aiStatus.data).slice(0, 160));
  const convId = aiStatus.data.conversationId;
  check("拿到 AI 单聊会话", typeof convId === "string" && convId.length > 0);

  const events = [];
  socket = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  socket.on("message", (raw) => {
    try {
      events.push(JSON.parse(String(raw)));
    } catch {}
  });
  const wsSend = (payload) => socket.send(JSON.stringify(payload));
  const messages = async () => (await fetchJson(token, "GET", `/api/conversations/${convId}/messages?limit=50`)).data.messages ?? [];
  const waitAck = async (predicate, timeoutMs = 6000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = events.find(predicate);
      if (found) {
        events.splice(events.indexOf(found), 1);
        return found;
      }
      await sleep(60);
    }
    return null;
  };
  const waitAiReply = async (knownIds, timeoutMs = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const list = await messages();
      const found = list.find((m) => m.senderId === "u_ai_assistant" && !knownIds.has(m.id));
      if (found) return found;
      await sleep(120);
    }
    return null;
  };

  // 1) 发一条带唯一关键词的消息，收到 ack 后立刻撤回
  const keyword = `门牌号${UNIQUE}`;
  wsSend({ type: "message:send", conversationId: convId, content: `请记住我的${keyword}是42号` });
  const ack = await waitAck((e) => e.type === "message:ack" && String(e.message?.content ?? "").includes(UNIQUE));
  check("消息发送并收到 ack", Boolean(ack?.message?.id), JSON.stringify(ack).slice(0, 120));
  const recalledId = ack?.message?.id;
  if (recalledId) {
    const recalled = await fetchJson(token, "POST", `/api/messages/${recalledId}/recall`, {});
    check("撤回成功", recalled.status === 200, `${recalled.status} ${JSON.stringify(recalled.data).slice(0, 120)}`);
  }
  await sleep(600);
  const knownIds = new Set((await messages()).map((m) => m.id));
  const prematureReply = (await messages()).find((m) => m.senderId === "u_ai_assistant");
  check("撤回的消息不触发 AI 回复（§8.1）", !prematureReply, prematureReply ? `AI 回复：${String(prematureReply.content).slice(0, 60)}` : "");

  // 2) 下一条普通消息：模型上下文 / AI 回复都不得包含撤回消息的原文
  const capturedBefore = captured.length;
  wsSend({ type: "message:send", conversationId: convId, content: "我们继续聊点别的吧，今天天气不错" });
  const reply = await waitAiReply(knownIds);
  check("下一条普通消息能正常得到 AI 回复", Boolean(reply?.content), `captured=${captured.length - capturedBefore}`);
  const replyText = String(reply?.content ?? "");
  check("AI 回复中不含撤回消息的唯一关键词", !replyText.includes(UNIQUE) && !replyText.includes("42号"), replyText.slice(0, 160));
  // 模型实际收到的上下文（不是只看回复文本）
  const newRequests = captured.slice(capturedBefore);
  const contextText = JSON.stringify(newRequests);
  check("模型请求上下文不含撤回消息原文", newRequests.length > 0 && !contextText.includes(UNIQUE) && !contextText.includes("42号"), `新请求 ${newRequests.length} 次；含关键词=${contextText.includes(UNIQUE)}`);
  // 反向 sanity：撤回之后的新消息确实进了上下文（证明检查不是空跑）
  check("撤回后的新消息确实进入了模型上下文", contextText.includes("今天天气不错"), "新请求里未找到最新消息");

  // 3) 「仅自己删除」的消息同样不应进入模型上下文（getMessages 在 SQL 层排除 message_deletions）
  const keyword2 = `已删内容${UNIQUE}`;
  wsSend({ type: "message:send", conversationId: convId, content: `这是我删掉的${keyword2}` });
  const ack2 = await waitAck((e) => e.type === "message:ack" && String(e.message?.content ?? "").includes(keyword2));
  const deletedId = ack2?.message?.id;
  check("仅自己删除：消息发送并收到 ack", Boolean(deletedId));
  if (deletedId) {
    const del = await fetchJson(token, "POST", `/api/conversations/${convId}/messages/delete`, { messageIds: [deletedId] });
    check("仅自己删除：删除成功", del.status === 200, `${del.status}`);
  }
  await sleep(300);
  const capturedBefore2 = captured.length;
  wsSend({ type: "message:send", conversationId: convId, content: "再说一件完全无关的事：晚饭吃什么" });
  const knownIds2 = new Set((await messages()).map((m) => m.id));
  const reply2 = await waitAiReply(knownIds2);
  check("仅自己删除后仍能正常对话", Boolean(reply2?.content));
  const newRequests2 = captured.slice(capturedBefore2);
  const contextText2 = JSON.stringify(newRequests2);
  check("模型请求上下文不含「仅自己删除」的消息原文", newRequests2.length > 0 && !contextText2.includes(keyword2), `新请求 ${newRequests2.length} 次；含关键词=${contextText2.includes(keyword2)}`);
  check("仅自己删除后的新消息确实进入上下文", contextText2.includes("晚饭吃什么"), "新请求里未找到最新消息");
  // 4) 模型已开始生成后才撤回：回复不应再发到聊天（in-flight 窗口）
  {
    const before = new Set((await messages()).map((m) => m.id));
    wsSend({ type: "message:send", conversationId: convId, content: "慢速撤回测试：我这条马上撤回" });
    await sleep(180); // 此时 buildReply 已过校验、mock 还在生成（700ms）
    const list = await messages();
    const mine = [...list].reverse().find((m) => String(m.content ?? "").includes("慢速撤回测试"));
    check("慢速用例：拿到正在生成中的消息 id", Boolean(mine?.id));
    if (mine?.id) await fetchJson(token, "POST", `/api/messages/${mine.id}/recall`, {});
    await sleep(1600);
    const after = await messages();
    const newAi = after.filter((m) => m.senderId === "u_ai_assistant" && !before.has(m.id));
    check("生成期间撤回：不再把引用该消息的回复发出来", newAi.length === 0, newAi.map((m) => String(m.content).slice(0, 60)).join(" | "));
  }
} catch (error) {
  check("脚本执行", false, error.message);
} finally {
  try {
    socket?.close();
  } catch {}
  child.kill("SIGTERM");
  mock.close();
  await sleep(200);
  const logText = serverLog.join("");
  await import("node:fs/promises").then((fs) => fs.writeFile(path.join(LOG_DIR, "ai-context-recall.log"), `${results.map((r) => `${r.ok ? "PASS" : "FAIL"} ${r.name}${r.detail ? " :: " + r.detail : ""}`).join("\n")}\n\n--- server log ---\n${logText}`).catch(() => {}));
  await rm(DB_PATH, { force: true }).catch(() => {});
  await rm(`${DB_PATH}-shm`, { force: true }).catch(() => {});
  await rm(`${DB_PATH}-wal`, { force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n[T5 AI 撤回上下文隔离] ${results.length - failed.length}/${results.length} 通过`);
console.log(`证据日志：dsh-scratchpad/team-t5/evidence/ai-context-recall.log`);
process.exit(failed.length ? 1 : 0);
