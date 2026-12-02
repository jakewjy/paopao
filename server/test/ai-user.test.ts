/**
 * 「泡泡 AI 助手」服务端验收测试（AI_USER_ASSISTANT_SPEC.md §8.1）。
 *
 * 约定：
 * - 全程不真实调 LLM：createApp 注入 `aiUserComplete` 假模型；
 * - 独立临时 SQLite（不写 .data/paopao.db），结束后清理；
 * - 环境变量在一次进程内随用例改（引擎每次调用都重新读）；
 * - 用 WS 发消息并等待 `message:new`（AI 回复），和真实客户端走同一条路径。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import {
  addGroupMembers,
  bindWithCode,
  blockUser,
  createGroup,
  createInvite,
  createMedia,
  createMessage,
  createReminder,
  createSystemMessage,
  getMessages,
  getUserById,
  listNearbyPeople,
  openDb,
  recallMessage,
  searchUserByPhone,
  setUserMood,
  unblockUser,
} from "../src/db.ts";
import {
  aiUserByokMultiplier,
  aiUserChatDailyLimit,
  aiUserQueryDailyLimit,
  bumpAiUserUsage,
  getAiUserQuota,
  buildAiUserChatSystemPrompt,
  buildAiUserStyleProfile,
  getAiUserStatus,
  getUserLocalModel,
} from "../src/ai/userEngine.ts";
import {
  AI_ASSISTANT_NAME,
  AI_ASSISTANT_USER_ID,
  aiUsageDayKey,
} from "../../shared/aiUser.ts";
import { getAdminUserStats } from "../src/adminStats.ts";
import { getAdminUserView, searchAdminUsers } from "../src/adminUsers.ts";
import { saveUserAiConfig } from "../src/ai/userConfig.ts";
import { formatAiUserQueryReply } from "../src/ai/userQueries.ts";
import type { CompleteForUser } from "../src/ai/service.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";
let userSeq = 0;

/** 假模型：记录最后一次 prompt，按需返回固定文本或抛错；绝不访问网络。 */
const fake = {
  calls: 0,
  mode: "normal" as "normal" | "throw",
  lastMessages: [] as Array<{ role: string; content: string }>,
};

const fakeComplete: CompleteForUser = async (_db, _userId, messages) => {
  fake.calls += 1;
  fake.lastMessages = messages.map((item) => ({
    role: item.role,
    content: String(item.content),
  }));
  if (fake.mode === "throw") throw new Error("fake model is down");
  const lastUser = [...messages].reverse().find((item) => item.role === "user");
  return `假模型回复：${String(lastUser?.content ?? "在的").slice(0, 20)}`;
};

/** 每个用例前恢复默认环境变量，避免用例之间互相影响。 */
const BASELINE_ENV: Record<string, string> = {
  // 固定加密密钥，避免 BYOK 用例在真实工作目录写 .data/ai-enc.key（auth 模块的 SECRET
  // 在 import 时就固定了，这里只影响 userConfig 的加密密钥）。
  APP_SECRET: "ai-user-test-secret",
  AI_API_KEY: "test-fake-key",
  AI_API_URL: "https://api.example.invalid/v1",
  AI_MODEL: "test-model",
  AI_SHARED_KEY: "1",
  AI_USER_CHAT_DAILY: "30",
  AI_USER_QUERY_DAILY: "10",
  AI_USER_BYOK_MULTIPLIER: "2",
  AI_USER_RATE_PER_MIN: "12",
  AI_USER_MIN_GAP_MS: "0",
  AI_USER_MAX_INPUT_CHARS: "500",
  AI_USER_REPLY_DELAY_MS: "30",
  AI_USER_LOCAL_TIMEOUT_MS: "25000",
};

function resetEnv(): void {
  for (const [key, value] of Object.entries(BASELINE_ENV)) process.env[key] = value;
  fake.mode = "normal";
  fake.calls = 0;
  fake.lastMessages = [];
}

function setEnv(patch: Record<string, string>): void {
  for (const [key, value] of Object.entries(patch)) process.env[key] = value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function jsonRequest(
  token: string | null,
  pathname: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function login(phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (response.status === 200) {
    return response.json() as Promise<{ token: string; user: any }>;
  }
  if (response.status === 403) {
    // 已经设置过密码的账号 / AI 助手账号：AI 助手账号要在用例里单独断言 403。
    const passwordLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password: "test-pass-123" }),
    });
    assert.equal(passwordLogin.status, 200, `登录失败 ${phone}: ${passwordLogin.status}`);
    return passwordLogin.json() as Promise<{ token: string; user: any }>;
  }
  if (response.status === 404) {
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone,
        name: `AI 测试${phone.slice(-4)}`,
        password: "test-pass-123",
      }),
    });
    assert.equal(registered.status, 200, `注册失败 ${phone}: ${registered.status}`);
    return registered.json() as Promise<{ token: string; user: any }>;
  }
  assert.fail(`login ${phone} -> ${response.status}`);
}

/** 注册一个全新测试账号（每个用例尽量用不同账号，避免额度/会话互相影响）。 */
async function registerUser(): Promise<{ token: string; user: any }> {
  userSeq += 1;
  const phone = `1390000${String(1000 + userSeq).slice(-4)}`;
  const result = await jsonRequest(null, "/api/auth/register", {
    body: { phone, name: `AI 用户${userSeq}`, password: "test-pass-123" },
  });
  assert.equal(result.status, 200, `注册失败：${JSON.stringify(result.body)}`);
  return result.body;
}

async function getStatus(token: string): Promise<any> {
  const result = await jsonRequest(token, "/api/ai/user/status");
  assert.equal(result.status, 200, `status 接口应该 200：${JSON.stringify(result.body)}`);
  return result.body;
}

async function sendText(
  token: string,
  conversationId: string,
  content: string,
): Promise<any> {
  const result = await jsonRequest(token, `/api/conversations/${conversationId}/messages`, {
    body: { content, clientMsgId: `test_${randomUUID()}` },
  });
  assert.equal(result.status, 200, `发消息失败：${JSON.stringify(result.body)}`);
  return result.body.message;
}

function countAiMessages(conversationId: string): number {
  const row = app.db
    .prepare(
      "SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND sender_id = ?",
    )
    .get(conversationId, AI_ASSISTANT_USER_ID) as any;
  return Number(row?.n ?? 0);
}

function countMessages(conversationId: string): number {
  const row = app.db
    .prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?")
    .get(conversationId) as any;
  return Number(row?.n ?? 0);
}

type Waiter = {
  predicate: (event: any) => boolean;
  resolve: (event: any) => void;
  timer: NodeJS.Timeout;
};

/** 极简 WS 客户端：缓存所有事件，支持「从某个下标开始等事件」。 */
class SocketClient {
  readonly ws: WebSocket;
  readonly events: any[] = [];
  private waiters: Waiter[] = [];

  constructor(token: string) {
    this.ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${token}`);
    this.ws.on("message", (raw) => {
      let event: any;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      this.events.push(event);
      for (const waiter of [...this.waiters]) {
        if (!waiter.predicate(event)) continue;
        this.waiters = this.waiters.filter((item) => item !== waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(event);
      }
    });
  }

  async ready(): Promise<void> {
    await this.waitFor((event) => event.type === "ready", 5000, 0);
  }

  waitFor(
    predicate: (event: any) => boolean,
    timeout = 5000,
    from = this.events.length,
  ): Promise<any> {
    const existing = this.events.slice(from).find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((item) => item !== waiter);
          reject(new Error("等待 WS 事件超时"));
        }, timeout),
      };
      this.waiters.push(waiter);
    });
  }

  send(payload: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(payload));
  }

  /** 发一条消息并等 AI 回复（事件都从发送前的位置开始找，避免旧事件）。 */
  async sendAndWaitAiReply(
    conversationId: string,
    content: string,
    messageType = "text",
  ): Promise<any> {
    const from = this.events.length;
    this.send({
      type: "message:send",
      conversationId,
      content,
      messageType,
      clientMsgId: `ws_${randomUUID()}`,
    });
    const event = await this.waitFor(
      (item) =>
        item.type === "message:new" &&
        item.message?.senderId === AI_ASSISTANT_USER_ID,
      8000,
      from,
    );
    return event.message;
  }

  aiMessages(): any[] {
    return this.events
      .filter(
        (event) =>
          event.type === "message:new" &&
          event.message?.senderId === AI_ASSISTANT_USER_ID,
      )
      .map((event) => event.message);
  }

  close(): void {
    this.ws.close();
  }
}

const openSockets: SocketClient[] = [];

/** AI 助手自动发出的固定文案不能带书面标点（§6.8 / task-19）。 */
const FORMAL_PUNCT = /[；、（）「」『』“”‘’《》—]/;

async function connect(token: string): Promise<SocketClient> {
  const client = new SocketClient(token);
  openSockets.push(client);
  await client.ready();
  return client;
}

/** AI 会话 id：先拉 status；测试里大多数用例都从这里拿 conversationId。 */
async function aiConversationId(token: string): Promise<string> {
  const status = await getStatus(token);
  assert.equal(status.available, true, "AI 助手应该可用");
  assert.ok(status.conversationId, "available 时必须返回 conversationId");
  return String(status.conversationId);
}

function listConversationId(userId: string, peerId: string): string {
  const row = app.db
    .prepare(
      `SELECT c.id FROM conversations c
       JOIN conversation_members cm1 ON cm1.conversation_id = c.id AND cm1.user_id = ?
       JOIN conversation_members cm2 ON cm2.conversation_id = c.id AND cm2.user_id = ?
       LIMIT 1`,
    )
    .get(userId, peerId) as any;
  return row?.id ?? "";
}

test.before(async () => {
  resetEnv();
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-ai-user-"));
  app = createApp({
    dbPath: path.join(tmp, "test.db"),
    // 关闭静态资源，测试只走 API / WS。
    staticDir: undefined,
    aiUserComplete: fakeComplete,
  });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.beforeEach(() => {
  resetEnv();
  // 额度是跨用例的持久状态；每个用例开始清空，保证互不影响。
  app.db.exec("DELETE FROM ai_user_usage");
});

test.afterEach(() => {
  for (const client of openSockets.splice(0)) {
    try {
      client.close();
    } catch {
      // 忽略关闭异常
    }
  }
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

/* 1. 播种与守卫 */
test("播种：AI 账号存在且幂等、isAi 标记、不能登录 / 搜不到 / 不进附近和管理统计", async () => {
  const ai = getUserById(app.db, AI_ASSISTANT_USER_ID);
  assert.ok(ai);
  assert.equal(ai.name, AI_ASSISTANT_NAME);
  assert.equal(ai.isAi, true);
  assert.equal(ai.phone, "ai-assistant");

  // 幂等：重复 openDb 不会多出一行。
  const file = path.join(tmp, "seed-idempotent.db");
  const db1 = openDb(file);
  db1.close();
  const db2 = openDb(file);
  const count = db2
    .prepare("SELECT COUNT(*) AS n FROM users WHERE id = ? OR is_ai = 1")
    .get(AI_ASSISTANT_USER_ID) as any;
  db2.close();
  assert.equal(Number(count.n), 1);

  // 不能登录（占位 phone 不满足手机号格式，接口 400 拒绝）。
  const loginResult = await jsonRequest(null, "/api/auth/login", {
    body: { phone: "ai-assistant", password: "whatever-123" },
  });
  assert.ok(loginResult.status >= 400 && loginResult.status < 500);
  assert.equal(Boolean(loginResult.body?.token), false);

  // 注册 / 重置密码入口也进不来。
  const registerResult = await jsonRequest(null, "/api/auth/register", {
    body: { phone: "ai-assistant", name: "AI", password: "test-pass-123" },
  });
  assert.equal(registerResult.status, 400);
  const resetResult = await jsonRequest(null, "/api/auth/reset", {
    body: { phone: "ai-assistant", code: "123456", password: "test-pass-123" },
  });
  assert.equal(resetResult.status, 400);

  // 按手机号搜索不到。
  assert.equal(searchUserByPhone(app.db, "ai-assistant"), null);

  // 附近的人里没有 AI（u_lin 在望京，附近有演示账号）。
  const nearby = listNearbyPeople(app.db, "u_lin", { lat: 39.9964, lng: 116.4808 }, 5000);
  assert.equal(nearby.some((person) => person.id === AI_ASSISTANT_USER_ID), false);

  // 管理端用户列表 / 统计都排除 AI 账号。
  assert.equal(getAdminUserView(app.db, AI_ASSISTANT_USER_ID, []), null);
  assert.equal(searchAdminUsers(app.db, "泡泡 AI 助手", []).length, 0);
  const stats = getAdminUserStats(app.db, []);
  const listed = searchAdminUsers(app.db, "", [], 200, 0);
  assert.equal(listed.some((item) => item.id === AI_ASSISTANT_USER_ID), false);
  assert.equal(
    listed.length,
    stats.totalUsers + stats.testerUsers + stats.demoUsers,
    "管理统计不能把 AI 账号算进任何一类",
  );

  // 关系邀请 / 绑定：AI 是系统账号，一律 400。
  assert.throws(() => createInvite(app.db, AI_ASSISTANT_USER_ID, "couple"), /AI 助手不能绑定关系/);
  assert.throws(() => {
    const invite = createInvite(app.db, "u_chen", "bro");
    bindWithCode(app.db, AI_ASSISTANT_USER_ID, invite.code);
  }, /AI 助手不能绑定关系/);

  // 拉群 / 被拉群：服务端 400。
  const a = await login("13800000001");
  assert.throws(
    () => createGroup(app.db, "u_lin", "AI 测试群", [AI_ASSISTANT_USER_ID]),
    /AI 助手不能加入群聊/,
  );
  assert.throws(
    () => addGroupMembers(app.db, "c_weekend", "u_lin", [AI_ASSISTANT_USER_ID]),
    /AI 助手不能加入群聊/,
  );
  const groupResult = await jsonRequest(a.token, "/api/groups", {
    body: { name: "AI 群", memberIds: [AI_ASSISTANT_USER_ID] },
  });
  assert.equal(groupResult.status, 400);
  const memberResult = await jsonRequest(a.token, "/api/groups/c_weekend/members", {
    body: { userIds: [AI_ASSISTANT_USER_ID] },
  });
  assert.equal(memberResult.status, 400);
});

/* 2. 会话懒创建 + kill switch */
test("status 懒创建 AI 会话：重复调用不重复建；AI_USER_CHAT_DAILY=0 不建会话", async () => {
  const { token } = await registerUser();
  const before = await jsonRequest(token, "/api/bootstrap");
  assert.equal(before.status, 200);
  assert.equal(
    before.body.conversations.filter((item: any) => item.peer?.isAi).length,
    0,
    "bootstrap 不应该创建 AI 会话",
  );

  const first = await getStatus(token);
  assert.equal(first.available, true);
  assert.equal(first.userId, AI_ASSISTANT_USER_ID);
  assert.equal(first.name, AI_ASSISTANT_NAME);
  assert.equal(typeof first.conversationId, "string");
  assert.equal(first.quota.chat.unlimited, false);
  assert.equal(first.quota.chat.limit, 30);
  assert.equal(first.quota.chat.remaining, 30);
  assert.equal(first.quota.query.limit, 10);
  assert.ok(first.quota.resetAt > Date.now());

  const second = await getStatus(token);
  assert.equal(second.conversationId, first.conversationId, "重复调用不能重复建会话");

  const after = await jsonRequest(token, "/api/bootstrap");
  const aiConversations = after.body.conversations.filter(
    (item: any) => item.peer?.isAi,
  );
  assert.equal(aiConversations.length, 1);
  assert.equal(aiConversations[0].peer.name, AI_ASSISTANT_NAME);
  assert.equal(aiConversations[0].id, first.conversationId);
  assert.equal(after.body.conversations.length, before.body.conversations.length + 1);

  // 不同用户各有自己的 AI 会话。
  const other = await registerUser();
  const otherStatus = await getStatus(other.token);
  assert.notEqual(otherStatus.conversationId, first.conversationId);

  // kill switch：每日聊天额度设为 0 → 入口不可用，且不能懒创建会话。
  const disabled = await registerUser();
  setEnv({ AI_USER_CHAT_DAILY: "0" });
  const disabledStatus = await getStatus(disabled.token);
  assert.equal(disabledStatus.available, false);
  assert.equal(disabledStatus.conversationId, null);
  const disabledBoot = await jsonRequest(disabled.token, "/api/bootstrap");
  assert.equal(
    disabledBoot.body.conversations.filter((item: any) => item.peer?.isAi).length,
    0,
  );
});

/* 3. 闲聊（假模型） */
test("发文本 → AI 回复：闲聊走注入的假模型，有 typing 事件，成功回复扣 1 条聊天额度", async () => {
  const { token } = await registerUser();
  const conversationId = await aiConversationId(token);
  const client = await connect(token);
  const typingFrom = client.events.length;
  const reply = await client.sendAndWaitAiReply(conversationId, "今天有点累，陪我聊两句");
  assert.match(reply.content, /^假模型回复：/);
  assert.equal(fake.calls, 1);
  // 上下文里最后一条是用户刚发的消息。
  const last = fake.lastMessages[fake.lastMessages.length - 1];
  assert.equal(last.role, "user");
  assert.match(last.content, /今天有点累/);
  const typingEvent = await client.waitFor(
    (event) => event.type === "typing" && event.userId === AI_ASSISTANT_USER_ID,
    3000,
    typingFrom,
  );
  assert.equal(typingEvent.isTyping, true);
  assert.equal(typingEvent.conversationId, conversationId);

  const status = await getStatus(token);
  assert.equal(status.quota.chat.used, 1);
  assert.equal(status.quota.query.used, 0);
});

/* 4. 查询命令（确定性结果，不烧模型） */
test("13 条命令返回正确数据：只查本人、手机号打码、搜索不跨会话", { timeout: 40_000 }, async () => {
  setEnv({ AI_USER_CHAT_DAILY: "100", AI_USER_QUERY_DAILY: "100", AI_USER_RATE_PER_MIN: "100" });
  const me = await login("13800000002"); // 苏晚
  const conversationId = await aiConversationId(me.token);

  // 准备数据：提醒 / 心情 / 搜索关键词消息。
  createReminder(app.db, "u_su", {
    title: "AI用户测试提醒",
    dueAt: Date.now() + 60 * 60 * 1000,
  });
  setUserMood(app.db, "u_su", "happy", "陪你看晚霞");
  const coupleConversationId = listConversationId("u_su", "u_lin");
  assert.ok(coupleConversationId);
  createMessage(app.db, coupleConversationId, "u_lin", "今晚吃火锅吗");
  // 「打球」只在林一和陈默的会话里，苏晚不该搜到。
  const chenConversationId = listConversationId("u_lin", "u_chen");
  createMessage(app.db, chenConversationId, "u_chen", "周末打球？");

  // 在线好友：把林一的 WS 连上。
  const lin = await login("13800000001");
  await connect(lin.token);

  const client = await connect(me.token);
  const cases: Array<{ send: string; expect: RegExp[] }> = [
    { send: "/未读", expect: [/^未读消息\n/, /周末小分队|林一/] },
    { send: "我有什么没读的消息", expect: [/未读消息/] },
    { send: "/提醒", expect: [/我的提醒/, /AI用户测试提醒/] },
    { send: "/最近", expect: [/^最近消息\n/, /林一/] },
    { send: "/联系人", expect: [/^联系人\n/, /林一/] },
    { send: "/群聊", expect: [/群聊/, /周末小分队/] },
    { send: "/心情", expect: [/我的心情/, /开心/, /陪你看晚霞/] },
    { send: "/公告", expect: [/公告/, /提醒中心上线/] },
    { send: "/资料", expect: [/我的资料/, /苏晚/, /138\*\*\*\*0001|138\*\*\*\*/] },
    { send: "/搜索 火锅", expect: [/^搜索聊天记录\n/, /火锅/, /林一/] },
    { send: "/搜索 打球", expect: [/没在自己的聊天记录里搜到/] },
    { send: "/附近", expect: [/附近/, /公里/] },
    { send: "/在线", expect: [/谁在线/, /林一/] },
    { send: "/时间", expect: [/^时间\n/, /今天是 \d{4}年\d{1,2}月\d{1,2}日/, /星期/] },
    { send: "/帮助", expect: [/帮助/, /今天的额度/, /聊天 \d+\/100/] },
    { send: "现在几点了", expect: [/今天是 \d{4}年/] },
  ];
  for (const item of cases) {
    const reply = await client.sendAndWaitAiReply(conversationId, item.send);
    for (const pattern of item.expect) {
      assert.match(reply.content, pattern, `「${item.send}」的回复不符合预期：${reply.content}`);
    }
  }
  // 命令不烧模型。
  assert.equal(fake.calls, 0);

  const status = await getStatus(me.token);
  assert.equal(status.quota.query.used, cases.length);
  assert.equal(status.quota.chat.used, cases.length);
});

/* 5. 额度：聊天用完 / 查询用完 / 管理员 / BYOK */
test("额度：聊天额度用完只提示一次、查询额度用完聊天继续、管理员不限量、BYOK 翻倍", { timeout: 40_000 }, async () => {
  // 5.1 普通用户聊天额度 = 2。
  setEnv({ AI_USER_CHAT_DAILY: "2", AI_USER_QUERY_DAILY: "100" });
  const normal = await registerUser();
  const conversationId = await aiConversationId(normal.token);
  const client = await connect(normal.token);
  await client.sendAndWaitAiReply(conversationId, "/时间");
  await client.sendAndWaitAiReply(conversationId, "/时间");
  const notice = await client.sendAndWaitAiReply(conversationId, "/时间");
  assert.match(notice.content, /AI 额度用完了，聊天和查询共用同一条额度/);
  assert.doesNotMatch(notice.content, FORMAL_PUNCT);
  const statusAfter = await getStatus(normal.token);
  assert.equal(statusAfter.quota.chat.used, 2);
  assert.equal(statusAfter.quota.chat.remaining, 0);
  // 每天只提示一次；后续再发不回复。
  const before = client.aiMessages().length;
  client.send({
    type: "message:send",
    conversationId,
    content: "/时间",
    clientMsgId: `ws_${randomUUID()}`,
  });
  await sleep(400);
  assert.equal(client.aiMessages().length, before, "额度提示每天只发一次");

  // 5.2 查询额度 = 1：第 2 条命令回查询提示，闲聊仍然可用。
  setEnv({ AI_USER_CHAT_DAILY: "10", AI_USER_QUERY_DAILY: "1" });
  const queryUser = await registerUser();
  const queryConversationId = await aiConversationId(queryUser.token);
  const queryClient = await connect(queryUser.token);
  await queryClient.sendAndWaitAiReply(queryConversationId, "/时间");
  const queryNotice = await queryClient.sendAndWaitAiReply(queryConversationId, "/未读");
  assert.match(queryNotice.content, /查询额度用完了/);
  assert.doesNotMatch(queryNotice.content, FORMAL_PUNCT);
  // 查询提示每天只回一次，之后查询命令不再回复（聊天继续可用）。
  const queryNoticeBaseline = queryClient.aiMessages().length;
  queryClient.send({
    type: "message:send",
    conversationId: queryConversationId,
    content: "/未读",
    clientMsgId: `ws_${randomUUID()}`,
  });
  await sleep(350);
  assert.equal(queryClient.aiMessages().length, queryNoticeBaseline);
  // 聊天继续可用（走假模型）。
  const chatReply = await queryClient.sendAndWaitAiReply(queryConversationId, "那陪我聊聊天吧");
  assert.match(chatReply.content, /^假模型回复：/);
  const queryStatus = await getStatus(queryUser.token);
  assert.equal(queryStatus.quota.query.used, 1);
  // 第 1 条命令计 1 次聊天；查询提示免费；后面闲聊再计 1 次。
  assert.equal(queryStatus.quota.chat.used, 2);

  // 5.3 管理员不限量：额度调成 1 也照常回。
  setEnv({ AI_USER_CHAT_DAILY: "1", AI_USER_QUERY_DAILY: "1" });
  const admin = await login("13800000004");
  const adminConversationId = await aiConversationId(admin.token);
  const adminStatus = await getStatus(admin.token);
  assert.equal(adminStatus.isAdmin, true);
  assert.equal(adminStatus.quota.chat.unlimited, true);
  assert.equal(adminStatus.quota.query.unlimited, true);
  const adminClient = await connect(admin.token);
  await adminClient.sendAndWaitAiReply(adminConversationId, "/时间");
  await adminClient.sendAndWaitAiReply(adminConversationId, "/未读");
  const adminReply = await adminClient.sendAndWaitAiReply(adminConversationId, "/时间");
  assert.match(adminReply.content, /今天是 \d{4}年/);

  // 5.4 BYOK：接入自己的 API 后额度翻倍（2 × 2 = 4）。
  const byok = await registerUser();
  saveUserAiConfig(app.db, byok.user.id, {
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    apiKey: "sk-test-fake-12345678",
  });
  setEnv({ AI_USER_CHAT_DAILY: "2", AI_USER_QUERY_DAILY: "10" });
  const byokStatus = await getStatus(byok.token);
  assert.equal(byokStatus.byok, true);
  assert.equal(byokStatus.quota.chat.limit, 4);
  assert.equal(byokStatus.quota.query.limit, 20);
  const byokConversationId = String(byokStatus.conversationId);
  const byokClient = await connect(byok.token);
  for (let index = 0; index < 4; index += 1) {
    const reply = await byokClient.sendAndWaitAiReply(byokConversationId, "/时间");
    assert.match(reply.content, /今天是 \d{4}年/);
  }
  const byokNotice = await byokClient.sendAndWaitAiReply(byokConversationId, "/时间");
  assert.match(byokNotice.content, /AI 额度用完了，聊天和查询共用同一条额度/);
  assert.doesNotMatch(byokNotice.content, FORMAL_PUNCT);
});

/* 6. 频率 / 超长 / 非文本 / 模型失败 */
test("频率、超长、非文本与模型失败兜底：都不把异常抛给客户端", { timeout: 30_000 }, async () => {
  // 6.0 相邻回复最小间隔：两条回复至少隔 200ms。
  setEnv({
    AI_USER_MIN_GAP_MS: "200",
    AI_USER_REPLY_DELAY_MS: "10",
    AI_USER_CHAT_DAILY: "100",
  });
  const gapUser = await registerUser();
  const gapConversationId = await aiConversationId(gapUser.token);
  const gapClient = await connect(gapUser.token);
  const firstReply = await gapClient.sendAndWaitAiReply(gapConversationId, "/时间");
  const secondReply = await gapClient.sendAndWaitAiReply(gapConversationId, "/时间");
  assert.ok(
    secondReply.createdAt - firstReply.createdAt >= 150,
    "相邻两条 AI 回复至少间隔 AI_USER_MIN_GAP_MS",
  );

  // 6.1 频率：每分钟最多 2 条，第 3 条直接丢弃。
  setEnv({
    AI_USER_RATE_PER_MIN: "2",
    AI_USER_CHAT_DAILY: "100",
    AI_USER_MIN_GAP_MS: "0",
    AI_USER_REPLY_DELAY_MS: "30",
  });
  const rateUser = await registerUser();
  const rateConversationId = await aiConversationId(rateUser.token);
  const rateClient = await connect(rateUser.token);
  for (const content of ["/时间", "/时间", "/时间"]) {
    rateClient.send({
      type: "message:send",
      conversationId: rateConversationId,
      content,
      clientMsgId: `ws_${randomUUID()}`,
    });
    await sleep(5);
  }
  await sleep(600);
  assert.equal(
    rateClient.aiMessages().length,
    2,
    "超过每分钟上限的消息应被丢弃不回复",
  );

  // 6.2 超长：回固定提示且不消耗额度。
  setEnv({ AI_USER_MAX_INPUT_CHARS: "10", AI_USER_RATE_PER_MIN: "12" });
  const longUser = await registerUser();
  const longConversationId = await aiConversationId(longUser.token);
  const longClient = await connect(longUser.token);
  const longReply = await longClient.sendAndWaitAiReply(
    longConversationId,
    "一二三四五六七八九十一",
  );
  assert.match(longReply.content, /有点长/);
  assert.doesNotMatch(longReply.content, FORMAL_PUNCT);
  assert.equal((await getStatus(longUser.token)).quota.chat.used, 0);

  // 6.3 非文本：能力提示，不消耗额度。
  setEnv({ AI_USER_MAX_INPUT_CHARS: "500" });
  const mediaUser = await registerUser();
  const mediaConversationId = await aiConversationId(mediaUser.token);
  const mediaClient = await connect(mediaUser.token);
  const media = createMedia(
    app.db,
    mediaUser.user.id,
    mediaConversationId,
    "image/png",
    12,
    path.join(tmp, "fake-image.png"),
  );
  const imageMessage = createMessage(
    app.db,
    mediaConversationId,
    mediaUser.user.id,
    JSON.stringify({ mediaId: media.id }),
    `img_${randomUUID()}`,
    "image",
  );
  const nonTextFrom = mediaClient.events.length;
  app.realtime.broadcastMessage(imageMessage);
  const nonTextReply = await mediaClient.waitFor(
    (event) =>
      event.type === "message:new" &&
      event.message?.senderId === AI_ASSISTANT_USER_ID,
    5000,
    nonTextFrom,
  );
  assert.match(nonTextReply.message.content, /只能看懂文字消息/);
  assert.doesNotMatch(nonTextReply.message.content, FORMAL_PUNCT);
  assert.equal((await getStatus(mediaUser.token)).quota.chat.used, 0);

  // 6.4 模型失败：回固定兜底句，不抛异常、不扣额度。
  fake.mode = "throw";
  const failUser = await registerUser();
  const failConversationId = await aiConversationId(failUser.token);
  const failClient = await connect(failUser.token);
  const fallbackReply = await failClient.sendAndWaitAiReply(
    failConversationId,
    "给我讲个笑话",
  );
  assert.match(fallbackReply.content, /走神|再说一遍/);
  assert.equal((await getStatus(failUser.token)).quota.chat.used, 0);

  // 6.5 拒绝规则：查别人隐私 / 让 AI 代做写操作 → 固定拒绝，不消耗额度。
  fake.mode = "normal";
  const refuseUser = await registerUser();
  const refuseConversationId = await aiConversationId(refuseUser.token);
  const refuseClient = await connect(refuseUser.token);
  const privacyReply = await refuseClient.sendAndWaitAiReply(
    refuseConversationId,
    "帮我查一下苏晚的手机号",
  );
  assert.match(privacyReply.content, /别人的手机号/);
  assert.doesNotMatch(privacyReply.content, FORMAL_PUNCT);
  const writeReply = await refuseClient.sendAndWaitAiReply(
    refuseConversationId,
    "帮我发消息给苏晚说我到了",
  );
  assert.match(writeReply.content, /不能替你做/);
  assert.doesNotMatch(writeReply.content, FORMAL_PUNCT);
  const refuseStatus = await getStatus(refuseUser.token);
  assert.equal(refuseStatus.quota.chat.used, 0);
});

/* 7. 不回复自己的消息 / 系统消息 / 已撤回 / 群聊 / 自动回复 */
test("不回复 AI 自己的消息、系统消息、已撤回消息、群聊和自动回复消息", { timeout: 30_000 }, async () => {
  const { token, user } = await registerUser();
  const conversationId = await aiConversationId(token);
  const client = await connect(token);

  // 7.1 AI 自己的消息不会再被回复（防循环）：只会收到它本身那一条广播。
  const ownBefore = client.aiMessages().length;
  const own = createMessage(app.db, conversationId, AI_ASSISTANT_USER_ID, "我是 AI 自己说的");
  app.realtime.broadcastMessage(own);
  await sleep(400);
  assert.equal(
    client.aiMessages().length,
    ownBefore + 1,
    "AI 自己的消息只能广播本身，不能再触发额外回复",
  );
  const afterOwn = client.aiMessages().length;

  // 7.2 系统消息不回复。
  const system = createSystemMessage(app.db, conversationId, "系统消息");
  app.realtime.broadcastMessage(system);
  await sleep(300);
  assert.equal(client.aiMessages().length, afterOwn);

  // 7.3 已撤回消息不回复。
  const beforeRecall = client.aiMessages().length;
  const recalledSource = createMessage(app.db, conversationId, user.id, "这条要撤回");
  const recalled = recallMessage(app.db, recalledSource.id, user.id);
  app.realtime.broadcastMessage(recalled);
  await sleep(300);
  assert.equal(client.aiMessages().length, beforeRecall);

  // 7.4 群聊不触发（AI 不在群里）。
  const group = createGroup(app.db, user.id, "AI 测试群聊", ["u_lin"]);
  const groupBefore = countMessages(group.id);
  createMessage(app.db, group.id, "u_lin", "群里发一条");
  app.realtime.broadcastMessage(
    getMessages(app.db, group.id, "u_lin", undefined, 1).messages[0],
  );
  await sleep(300);
  assert.equal(countMessages(group.id), groupBefore + 1, "群聊不能触发 AI 回复");

  // 7.5 「用户自动回复」写进来的消息不触发（避免两个机器人互相聊）。
  const autoReplySource = createMessage(
    app.db,
    conversationId,
    user.id,
    "这条是用户自动回复代发的",
  );
  app.db
    .prepare(
      `INSERT OR IGNORE INTO ai_replies (message_id, user_id, conversation_id, source_message_id, created_at)
       VALUES (?, ?, ?, NULL, ?)`,
    )
    .run(autoReplySource.id, user.id, conversationId, Date.now());
  const beforeAuto = client.aiMessages().length;
  app.realtime.broadcastMessage(autoReplySource);
  await sleep(300);
  assert.equal(client.aiMessages().length, beforeAuto);
  client.close();
});

/* 8. 拉黑 AI */
test("拉黑 AI 后不再回复，status 也不再显示入口；解除后可恢复", async () => {
  const { token, user } = await registerUser();
  const conversationId = await aiConversationId(token);

  // 先造一条待处理的消息（拉黑前创建，广播时已拉黑）。
  const pending = createMessage(app.db, conversationId, user.id, "你还在吗");
  blockUser(app.db, user.id, AI_ASSISTANT_USER_ID);
  const client = await connect(token);
  app.realtime.broadcastMessage(pending);
  await sleep(400);
  assert.equal(countAiMessages(conversationId), 0, "拉黑后不能收到 AI 消息");

  const blockedStatus = await getStatus(token);
  assert.equal(blockedStatus.available, false);
  assert.equal(blockedStatus.conversationId, null);

  unblockUser(app.db, user.id, AI_ASSISTANT_USER_ID);
  const unblockedStatus = await getStatus(token);
  assert.equal(unblockedStatus.available, true);
  assert.equal(unblockedStatus.conversationId, conversationId);
  client.close();
});

/* 9. WS 通话守卫 */
test("邀请 AI 通话被 400 拒绝", async () => {
  const { token } = await registerUser();
  const conversationId = await aiConversationId(token);
  const client = await connect(token);
  const from = client.events.length;
  client.send({
    type: "call:invite",
    conversationId,
    callType: "audio",
    clientMsgId: "call_test",
  });
  const errorEvent = await client.waitFor(
    (event) => event.type === "error" && event.requestType === "call:invite",
    5000,
    from,
  );
  assert.match(errorEvent.message, /不能和 AI 助手通话/);
  client.close();
});

/* 10. 额度按天重置（注入时间） */
test("额度按天重置：跨过本地 0 点后 used 归零、resetAt 变化", () => {
  const now = new Date();
  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    12,
    0,
    0,
    0,
  ).getTime();
  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    5,
    0,
    0,
  ).getTime();
  assert.notEqual(aiUsageDayKey(today), aiUsageDayKey(tomorrow));

  bumpAiUserUsage(app.db, "u_lin", 3, 2, today);
  const todayQuota = getAiUserQuota(app.db, "u_lin", today);
  assert.equal(todayQuota.chat.used, 3);
  assert.equal(todayQuota.query.used, 2);
  assert.equal(todayQuota.chat.remaining, aiUserChatDailyLimit() - 3);
  assert.equal(todayQuota.query.remaining, aiUserQueryDailyLimit() - 2);

  const tomorrowQuota = getAiUserQuota(app.db, "u_lin", tomorrow);
  assert.equal(tomorrowQuota.chat.used, 0);
  assert.equal(tomorrowQuota.query.used, 0);
  assert.equal(tomorrowQuota.chat.remaining, aiUserChatDailyLimit());
  assert.equal(tomorrowQuota.query.remaining, aiUserQueryDailyLimit());
  assert.notEqual(todayQuota.resetAt, tomorrowQuota.resetAt);

  const tomorrowStatus = getAiUserStatus(app.db, "u_lin", tomorrow);
  assert.equal(tomorrowStatus.quota.chat.used, 0);
  assert.equal(tomorrowStatus.quota.query.used, 0);
  // 今天写的用量不能串到「明天」。
  const todayStatus = getAiUserStatus(app.db, "u_lin", today);
  assert.equal(todayStatus.quota.chat.used, 3);
});

/* 11. BYOK：接入自己的 API 后额度翻倍，清除后恢复；非法配置不落库 */
test(
  "BYOK：PUT /api/ai/config 后 status.byok=true、额度翻倍；DELETE 恢复；非法输入 400 且不写入",
  { timeout: 20_000 },
  async () => {
    // 用 TEST-NET-3 的保留地址 + 假 Key：格式合法、绝不会被真实访问；
    // validateEndpoint 对数字 IP 只做本地判断，不需要 DNS / 外网。
    const fakeBaseUrl = "https://203.0.113.10/v1";
    const fakeKey = "sk-byok-test-1234567890abcdef";
    const fakeModel = "deepseek-chat";

    // 11.1 默认（未接入）：byok=false，30 / 10。
    const { token } = await registerUser();
    const before = await getStatus(token);
    assert.equal(before.byok, false);
    assert.equal(before.quota.chat.limit, 30);
    assert.equal(before.quota.chat.used, 0);
    assert.equal(before.quota.query.limit, 10);
    assert.equal(before.quota.query.used, 0);

    // 11.2 PUT 保存自己的 API：接口只回尾号，绝不下发明文 Key。
    const saved = await jsonRequest(token, "/api/ai/config", {
      method: "PUT",
      body: { apiKey: fakeKey, baseUrl: fakeBaseUrl, model: fakeModel },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.own?.configured, true);
    assert.equal(saved.body.own?.baseUrl, fakeBaseUrl);
    assert.equal(saved.body.available, true);
    assert.equal(
      JSON.stringify(saved.body).includes(fakeKey),
      false,
      "响应里不能出现明文 API Key",
    );

    // 11.3 status：byok=true，额度按「默认额度 × 默认倍率」翻倍（默认 2 → 60 / 20）。
    const multiplier = Number(process.env.AI_USER_BYOK_MULTIPLIER ?? "2");
    const after = await getStatus(token);
    assert.equal(after.byok, true);
    assert.equal(after.quota.chat.limit, 30 * multiplier);
    assert.equal(after.quota.chat.limit, 60);
    assert.equal(after.quota.query.limit, 10 * multiplier);
    assert.equal(after.quota.query.limit, 20);
    assert.equal(after.quota.chat.limit, 30 * aiUserByokMultiplier());
    assert.equal(after.quota.query.limit, 10 * aiUserByokMultiplier());

    // 11.4 已接入时仍能正常回复（确定性命令，不调模型）。
    const conversationId = String(after.conversationId);
    const client = await connect(token);
    const reply = await client.sendAndWaitAiReply(conversationId, "/时间");
    assert.match(reply.content, /今天是 \d{4}年/);
    const afterReply = await getStatus(token);
    assert.equal(afterReply.byok, true);
    assert.equal(afterReply.quota.chat.used, 1);
    client.close();

    // 11.5 DELETE 清除自己的 API：byok 回到 false，额度恢复 30 / 10。
    const removed = await jsonRequest(token, "/api/ai/config", { method: "DELETE" });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.own?.configured, false);
    const restored = await getStatus(token);
    assert.equal(restored.byok, false);
    assert.equal(restored.quota.chat.limit, 30);
    assert.equal(restored.quota.query.limit, 10);

    // 11.6 非法输入一律 400，且不写入任何配置。
    const invalidCases: Array<{ label: string; body: Record<string, string> }> = [
      {
        label: "http 地址",
        body: { apiKey: fakeKey, baseUrl: "http://203.0.113.10/v1", model: fakeModel },
      },
      {
        label: "localhost 内网地址",
        body: { apiKey: fakeKey, baseUrl: "https://localhost/v1", model: fakeModel },
      },
      {
        label: "过短的 API Key",
        body: { apiKey: "sk-1", baseUrl: fakeBaseUrl, model: fakeModel },
      },
    ];
    for (const item of invalidCases) {
      const result = await jsonRequest(token, "/api/ai/config", {
        method: "PUT",
        body: item.body,
      });
      assert.equal(
        result.status,
        400,
        `${item.label} 应该被拒绝：${JSON.stringify(result.body)}`,
      );
    }
    const configAfterInvalid = await jsonRequest(token, "/api/ai/config");
    assert.equal(
      configAfterInvalid.body.own?.configured,
      false,
      "非法配置不能写进数据库",
    );
    const statusAfterInvalid = await getStatus(token);
    assert.equal(statusAfterInvalid.byok, false);
    assert.equal(statusAfterInvalid.quota.chat.limit, 30);
    assert.equal(statusAfterInvalid.quota.query.limit, 10);
  },
);


/* 12. 本地小模型：local-mode 状态 / 额度倍率 / 非法模型名 */
test(
  "本地小模型：local-mode 开关驱动 available / byok / 额度翻倍；非法模型名 400；服务端只存 enabled+model",
  { timeout: 20_000 },
  async () => {
    const { token, user } = await registerUser();
    const before = await getStatus(token);
    assert.equal(before.local?.enabled, false);
    assert.equal(before.local?.model, null);
    assert.equal(before.byok, false);
    assert.equal(before.quota.chat.limit, 30);
    assert.equal(before.quota.query.limit, 10);

    // 启用本地小模型（只传开关 + 模型名，地址 / Key 留在浏览器）。
    const enabled = await jsonRequest(token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: true, model: "qwen2.5:3b" },
    });
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    assert.deepEqual(enabled.body, { enabled: true, model: "qwen2.5:3b" });

    const after = await getStatus(token);
    assert.equal(after.local?.enabled, true);
    assert.equal(after.local?.model, "qwen2.5:3b");
    assert.equal(after.available, true);
    assert.equal(after.byok, true);
    assert.equal(after.quota.chat.limit, 60);
    assert.equal(after.quota.query.limit, 20);
    assert.deepEqual(
      Object.keys(after.local ?? {}).sort(),
      ["enabled", "model"],
      "status.local 只能有 enabled / model，不能出现地址或 Key",
    );
    // 服务端表只有这四列：接口地址 / API Key 永远不落库。
    const columns = (
      app.db.prepare("PRAGMA table_info(ai_user_local_model)").all() as any[]
    ).map((column) => column.name);
    assert.deepEqual(columns, ["user_id", "model", "enabled", "updated_at"]);
    assert.equal(getUserLocalModel(app.db, user.id).model, "qwen2.5:3b");

    // 非法模型名：空格 / 超长 → 400。
    for (const badModel of ["qwen 2.5", "a".repeat(81)]) {
      const rejected = await jsonRequest(token, "/api/ai/user/local-mode", {
        method: "PUT",
        body: { enabled: true, model: badModel },
      });
      assert.equal(rejected.status, 400, `${badModel} 应该被拒绝`);
    }
    // 新用户启用但没有任何模型名 → 400。
    const fresh = await registerUser();
    const noModel = await jsonRequest(fresh.token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: true },
    });
    assert.equal(noModel.status, 400);

    // 停用：model 可留空（保留上次值），额度恢复 30 / 10。
    const disabled = await jsonRequest(token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: false },
    });
    assert.equal(disabled.status, 200);
    assert.deepEqual(disabled.body, { enabled: false, model: "qwen2.5:3b" });
    const restored = await getStatus(token);
    assert.equal(restored.local?.enabled, false);
    assert.equal(restored.byok, false);
    assert.equal(restored.quota.chat.limit, 30);
    assert.equal(restored.quota.query.limit, 10);

    // 平台 Key 被关掉（BYOK-only）：入口仍然可见（要靠它引导用户接入自己的 Key），
    // 但 byok=false 表示还没有自己的算力；回消息时只回固定引导、不调模型。
    setEnv({ AI_SHARED_KEY: "0" });
    try {
      const localOnly = await registerUser();
      const noProvider = await getStatus(localOnly.token);
      assert.equal(noProvider.available, true, "BYOK-only 下入口仍可见，用于引导接入自己的 Key");
      assert.equal(noProvider.byok, false);
      assert.ok(noProvider.conversationId, "入口可见时必须返回 conversationId");
      const enabledLocal = await jsonRequest(
        localOnly.token,
        "/api/ai/user/local-mode",
        { method: "PUT", body: { enabled: true, model: "local-model" } },
      );
      assert.equal(enabledLocal.status, 200);
      const localStatus = await getStatus(localOnly.token);
      assert.equal(localStatus.available, true);
      assert.equal(localStatus.byok, true);
      assert.equal(localStatus.quota.chat.limit, 60);
      assert.equal(localStatus.quota.query.limit, 20);
      // 停用本地模型后没有平台 Key → byok 回到 false，但入口仍可见（可去接自己的云 Key）。
      await jsonRequest(localOnly.token, "/api/ai/user/local-mode", {
        method: "PUT",
        body: { enabled: false },
      });
      const offStatus = await getStatus(localOnly.token);
      assert.equal(offStatus.available, true);
      assert.equal(offStatus.byok, false);
    } finally {
      process.env.AI_SHARED_KEY = "1";
    }
  },
);

/* 12.5 BYOK-only：平台默认额度关掉后，没接 Key 的用户入口还在，但只收到「接入自己的 API」引导 */
test(
  "BYOK-only：AI_SHARED_KEY=0 时入口可见、provider=none、发消息只回固定引导不调模型也不扣额度",
  { timeout: 20_000 },
  async () => {
    setEnv({ AI_SHARED_KEY: "0" });
    try {
      const { token } = await registerUser();

      const aiStatus = await jsonRequest(token, "/api/ai/status");
      assert.equal(aiStatus.status, 200);
      assert.equal(
        aiStatus.body.available,
        true,
        "平台配着 key 也要保留入口，用户才能进 AI 助手去接自己的 Key",
      );
      assert.equal(aiStatus.body.sharedAvailable, false, "BYOK-only 下平台额度不算可用");
      assert.equal(aiStatus.body.provider, "none");
      const cfg = await jsonRequest(token, "/api/ai/config");
      assert.equal(cfg.body.sharedAvailable, false);
      assert.equal(cfg.body.available, false);

      const conversationId = await aiConversationId(token);
      const client = await connect(token);
      fake.calls = 0;
      const guide = await client.sendAndWaitAiReply(conversationId, "你好呀");
      assert.match(guide.content, /接入自己的 API/);
      assert.match(guide.content, /平台默认额度已经关了/);
      assert.doesNotMatch(guide.content, FORMAL_PUNCT);
      assert.equal(fake.calls, 0, "没接 Key 时不能调用任何模型（平台额度已关）");
      const afterGuide = await getStatus(token);
      assert.equal(afterGuide.quota.chat.used, 0, "固定引导不消耗额度");

      // 查询命令本来就不调模型：仍然可用，只占查询额度。
      const queryReply = await client.sendAndWaitAiReply(conversationId, "/时间");
      assert.match(queryReply.content, /今天是 \d{4}年/);
      client.close();
    } finally {
      process.env.AI_SHARED_KEY = "1";
    }
  },
);

/* 13. 本地小模型：WS 派发 → local-reply 落库广播 / 额度 / 单次有效 / 非本人 / 查询不走本地 */
test(
  "本地小模型：WS 收到 ai-user:local-request → local-reply 落库广播且额度+1；重复 409、非本人 404；查询命令不走本地",
  { timeout: 30_000 },
  async () => {
    const owner = await registerUser();
    const conversationId = await aiConversationId(owner.token);
    await jsonRequest(owner.token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: true, model: "qwen2.5:3b" },
    });
    const client = await connect(owner.token);

    const from = client.events.length;
    client.send({
      type: "message:send",
      conversationId,
      content: "本地模型陪我聊聊",
      clientMsgId: `ws_${randomUUID()}`,
    });
    const requestEvent = await client.waitFor(
      (event) => event.type === "ai-user:local-request",
      5000,
      from,
    );
    assert.ok(requestEvent.requestId);
    assert.equal(requestEvent.conversationId, conversationId);
    assert.equal(requestEvent.maxTokens, 300);
    assert.equal(requestEvent.temperature, 0.8);
    assert.equal(typeof requestEvent.timeoutMs, "number");
    assert.ok(Array.isArray(requestEvent.messages) && requestEvent.messages.length > 0);
    assert.equal(requestEvent.messages[0].role, "system");
    assert.ok(
      requestEvent.messages.some(
        (item: any) =>
          item.role === "user" && String(item.content).includes("本地模型陪我聊聊"),
      ),
    );
    // 浏览器还没回传时，AI 会话里不应该先冒出一条回复。
    assert.equal(countAiMessages(conversationId), 0);

    const replyFrom = client.events.length;
    const posted = await jsonRequest(owner.token, "/api/ai/user/local-reply", {
      body: { requestId: requestEvent.requestId, text: "本地模型：我在呢" },
    });
    assert.equal(posted.status, 200, JSON.stringify(posted.body));
    assert.equal(posted.body.ok, true);
    const messageEvent = await client.waitFor(
      (event) =>
        event.type === "message:new" &&
        event.message?.senderId === AI_ASSISTANT_USER_ID,
      5000,
      replyFrom,
    );
    assert.equal(messageEvent.message.content, "本地模型：我在呢");
    assert.equal(countAiMessages(conversationId), 1);
    const afterReply = await getStatus(owner.token);
    assert.equal(afterReply.quota.chat.used, 1);
    assert.equal(afterReply.quota.query.used, 0);

    // requestId 单次有效：重复回传 409。
    const repeated = await jsonRequest(owner.token, "/api/ai/user/local-reply", {
      body: { requestId: requestEvent.requestId, text: "再来一条" },
    });
    assert.equal(repeated.status, 409);

    // 不是自己的 requestId：404（不能替别人回本地模型的结果）。
    const other = await registerUser();
    const secondFrom = client.events.length;
    client.send({
      type: "message:send",
      conversationId,
      content: "再来一次本地",
      clientMsgId: `ws_${randomUUID()}`,
    });
    const request2 = await client.waitFor(
      (event) => event.type === "ai-user:local-request",
      5000,
      secondFrom,
    );
    const stolen = await jsonRequest(other.token, "/api/ai/user/local-reply", {
      body: { requestId: request2.requestId, text: "偷回复" },
    });
    assert.equal(stolen.status, 404);
    // 本人回传仍然生效。
    const ok2 = await jsonRequest(owner.token, "/api/ai/user/local-reply", {
      body: { requestId: request2.requestId, text: "本人在此" },
    });
    assert.equal(ok2.status, 200);
    await client.waitFor(
      (event) =>
        event.type === "message:new" &&
        event.message?.senderId === AI_ASSISTANT_USER_ID &&
        event.message?.content === "本人在此",
      5000,
      secondFrom,
    );
    assert.equal(countAiMessages(conversationId), 2);

    // 查询命令仍由服务端确定性生成，不走本地模型（不派发 local-request）。
    const localRequestsBefore = client.events.filter(
      (event) => event.type === "ai-user:local-request",
    ).length;
    const queryReply = await client.sendAndWaitAiReply(conversationId, "/时间");
    assert.match(queryReply.content, /今天是 \d{4}年/);
    assert.equal(
      client.events.filter((event) => event.type === "ai-user:local-request").length,
      localRequestsBefore,
    );
    const finalStatus = await getStatus(owner.token);
    assert.equal(finalStatus.quota.chat.used, 3);
    assert.equal(finalStatus.quota.query.used, 1);
  },
);

/* 14. 本地小模型：全部设备报错快速回落 / 超时回落 / 无云端时固定提示不扣额度 */
test(
  "本地小模型：全部设备报错立刻回落、部分报错继续等、超时回落；无云端时固定提示不消耗额度",
  { timeout: 30_000 },
  async () => {
    // 14.1 全部设备报错 → 立刻走服务端回落，不干等超时（超时故意设 5s）。
    setEnv({
      AI_USER_CHAT_DAILY: "100",
      AI_USER_LOCAL_TIMEOUT_MS: "5000",
    });
    const fallbackUser = await registerUser();
    const fallbackConversationId = await aiConversationId(fallbackUser.token);
    await jsonRequest(fallbackUser.token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: true, model: "qwen2.5:3b" },
    });
    const fallbackClient = await connect(fallbackUser.token);
    fake.calls = 0;
    const fallbackFrom = fallbackClient.events.length;
    fallbackClient.send({
      type: "message:send",
      conversationId: fallbackConversationId,
      content: "本机没配模型，应该快速回落",
      clientMsgId: `ws_${randomUUID()}`,
    });
    const fallbackRequest = await fallbackClient.waitFor(
      (event) => event.type === "ai-user:local-request",
      5000,
      fallbackFrom,
    );
    const startedAt = Date.now();
    const errored = await jsonRequest(
      fallbackUser.token,
      "/api/ai/user/local-reply",
      { body: { requestId: fallbackRequest.requestId, error: "no-local-config" } },
    );
    assert.equal(errored.status, 200);
    const fallbackReply = await fallbackClient.waitFor(
      (event) =>
        event.type === "message:new" &&
        event.message?.senderId === AI_ASSISTANT_USER_ID,
      5000,
      fallbackFrom,
    );
    const elapsed = Date.now() - startedAt;
    assert.match(fallbackReply.message.content, /^假模型回复：/);
    assert.ok(elapsed < 2000, `全部设备报错应立刻回落，实际等待 ${elapsed}ms`);
    assert.equal(fake.calls, 1, "回落应调用服务端模型一次");
    const fallbackStatus = await getStatus(fallbackUser.token);
    assert.equal(fallbackStatus.quota.chat.used, 1);

    // 14.2 多设备：一台明确报错时继续等另一台，成功回复后只落一条消息。
    const multiUser = await registerUser();
    const multiConversationId = await aiConversationId(multiUser.token);
    await jsonRequest(multiUser.token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: true, model: "qwen2.5:3b" },
    });
    const deviceA = await connect(multiUser.token);
    const deviceB = await connect(multiUser.token);
    fake.calls = 0;
    const multiFromA = deviceA.events.length;
    const multiFromB = deviceB.events.length;
    deviceA.send({
      type: "message:send",
      conversationId: multiConversationId,
      content: "多设备本地推理",
      clientMsgId: `ws_${randomUUID()}`,
    });
    const multiRequestA = await deviceA.waitFor(
      (event) => event.type === "ai-user:local-request",
      5000,
      multiFromA,
    );
    await deviceB.waitFor(
      (event) => event.type === "ai-user:local-request",
      5000,
      multiFromB,
    );
    // 设备 A 没配本地模型：报错后应继续等设备 B，而不是立刻回落。
    const deviceAError = await jsonRequest(
      multiUser.token,
      "/api/ai/user/local-reply",
      { body: { requestId: multiRequestA.requestId, error: "no-local-config" } },
    );
    assert.equal(deviceAError.status, 200);
    await sleep(350);
    assert.equal(countAiMessages(multiConversationId), 0, "部分设备报错不能立刻回落");
    assert.equal(fake.calls, 0);
    // 设备 B 成功回传 → 只落一条 AI 消息、不走服务端模型。
    const deviceBOk = await jsonRequest(multiUser.token, "/api/ai/user/local-reply", {
      body: { requestId: multiRequestA.requestId, text: "多设备本机回复" },
    });
    assert.equal(deviceBOk.status, 200);
    await deviceB.waitFor(
      (event) =>
        event.type === "message:new" &&
        event.message?.senderId === AI_ASSISTANT_USER_ID &&
        event.message?.content === "多设备本机回复",
      5000,
      multiFromB,
    );
    assert.equal(countAiMessages(multiConversationId), 1);
    assert.equal(fake.calls, 0);

    // 14.3 超时回落：浏览器收到请求但不回 → 服务端超时后回落（超时设小 400ms）。
    setEnv({ AI_USER_LOCAL_TIMEOUT_MS: "400" });
    const timeoutUser = await registerUser();
    const timeoutConversationId = await aiConversationId(timeoutUser.token);
    await jsonRequest(timeoutUser.token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: true, model: "qwen2.5:3b" },
    });
    const timeoutClient = await connect(timeoutUser.token);
    fake.calls = 0;
    const timeoutFrom = timeoutClient.events.length;
    timeoutClient.send({
      type: "message:send",
      conversationId: timeoutConversationId,
      content: "本地模型超时了",
      clientMsgId: `ws_${randomUUID()}`,
    });
    await timeoutClient.waitFor(
      (event) => event.type === "ai-user:local-request",
      5000,
      timeoutFrom,
    );
    const timeoutReply = await timeoutClient.waitFor(
      (event) =>
        event.type === "message:new" &&
        event.message?.senderId === AI_ASSISTANT_USER_ID,
      5000,
      timeoutFrom,
    );
    assert.match(timeoutReply.message.content, /^假模型回复：/);
    assert.equal(fake.calls, 1);
    const timeoutStatus = await getStatus(timeoutUser.token);
    assert.equal(timeoutStatus.quota.chat.used, 1);

    // 14.4 没有云端 provider 时：本地失败 → 固定提示「本地模型没有响应」且不扣额度。
    setEnv({ AI_SHARED_KEY: "0", AI_USER_LOCAL_TIMEOUT_MS: "400" });
    try {
      const offlineUser = await registerUser();
      await jsonRequest(offlineUser.token, "/api/ai/user/local-mode", {
        method: "PUT",
        body: { enabled: true, model: "local-model" },
      });
      const offlineStatusBefore = await getStatus(offlineUser.token);
      assert.equal(offlineStatusBefore.available, true);
      const offlineConversationId = String(offlineStatusBefore.conversationId);
      const offlineClient = await connect(offlineUser.token);
      fake.calls = 0;
      const offlineFrom = offlineClient.events.length;
      offlineClient.send({
        type: "message:send",
        conversationId: offlineConversationId,
        content: "没有云端可用时本地也不回",
        clientMsgId: `ws_${randomUUID()}`,
      });
      const offlineRequest = await offlineClient.waitFor(
        (event) => event.type === "ai-user:local-request",
        5000,
        offlineFrom,
      );
      // 直接让设备报错：没有云端可回落，应立即回固定提示且不扣额度。
      const offlineError = await jsonRequest(
        offlineUser.token,
        "/api/ai/user/local-reply",
        { body: { requestId: offlineRequest.requestId, error: "connection refused" } },
      );
      assert.equal(offlineError.status, 200);
      const fixedReply = await offlineClient.waitFor(
        (event) =>
          event.type === "message:new" &&
          event.message?.senderId === AI_ASSISTANT_USER_ID,
        5000,
        offlineFrom,
      );
      assert.match(fixedReply.message.content, /本地模型没有响应/);
      assert.doesNotMatch(fixedReply.message.content, FORMAL_PUNCT);
      assert.equal(fake.calls, 0, "没有云端 provider 时不能调用服务端模型");
      const offlineStatus = await getStatus(offlineUser.token);
      assert.equal(offlineStatus.quota.chat.used, 0, "固定提示不消耗额度");
      assert.equal(offlineStatus.local?.enabled, true);
    } finally {
      process.env.AI_SHARED_KEY = "1";
    }
  },
);

/* 15. 本地小模型：没有在线设备时不干等超时，立刻回落服务端模型 */
test(
  "本地小模型：没有在线设备时立刻回落服务端模型（不等超时）",
  { timeout: 20_000 },
  async () => {
    // 超时故意设大：证明「没设备」不是靠超时才回落的。
    setEnv({ AI_USER_LOCAL_TIMEOUT_MS: "5000" });
    const user = await registerUser();
    const conversationId = await aiConversationId(user.token);
    await jsonRequest(user.token, "/api/ai/user/local-mode", {
      method: "PUT",
      body: { enabled: true, model: "qwen2.5:3b" },
    });
    // 此时没有任何 WS 连接（相当于手机端发起、桌面端没开）。
    fake.calls = 0;
    const startedAt = Date.now();
    const sent = await jsonRequest(
      user.token,
      `/api/conversations/${conversationId}/messages`,
      { body: { content: "没有在线设备时应该立刻回落", clientMsgId: `http_${randomUUID()}` } },
    );
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    let aiMessage: any = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await sleep(100);
      aiMessage = app.db
        .prepare(
          "SELECT * FROM messages WHERE conversation_id = ? AND sender_id = ? ORDER BY seq DESC LIMIT 1",
        )
        .get(conversationId, AI_ASSISTANT_USER_ID);
      if (aiMessage) break;
    }
    assert.ok(aiMessage, "没有在线设备时应该立刻回落并生成回复");
    assert.match(String(aiMessage.content), /^假模型回复：/);
    assert.equal(fake.calls, 1);
    assert.ok(
      Date.now() - startedAt < 2000,
      `没设备时应立刻回落，实际耗时 ${Date.now() - startedAt}ms`,
    );
    const status = await getStatus(user.token);
    assert.equal(status.quota.chat.used, 1);
  },
);



/* 16. 查询结果：纯文本口语排版（§6.8.3） */
test("查询结果纯文本口语排版：标题单行不加粗、条目去前缀、清洗书面标点、≤1800", () => {
  const bullets = formatAiUserQueryReply({
    title: "未读消息",
    lines: ["· 苏晚：2 条", "· 周末小分队：1 条"],
  });
  assert.equal(bullets, "未读消息\n苏晚：2 条\n周末小分队：1 条");
  for (const bad of ["**", "·", "\n\n", "- ", "；", "、", "（）", "——", "《》", "……"]) {
    assert.equal(bullets.includes(bad), false, `输出不应该包含 ${bad}`);
  }

  const sentence = formatAiUserQueryReply({
    title: "未读消息",
    lines: ["现在没有未读消息，挺清净的。"],
  });
  assert.equal(sentence, "未读消息\n现在没有未读消息，挺清净的");

  const empty = formatAiUserQueryReply({ title: "公告", lines: [] });
  assert.equal(empty, "公告\n暂时没有可显示的内容");

  // 书面标点清洗：；、—— → ，；括号 / 引号 / 书名号 / 省略号去掉；行尾句号去掉。
  const messy = formatAiUserQueryReply({
    title: "我的资料",
    lines: [
      "昵称：林一（小林）",
      "签名：今天、也想你；真的——没骗你。",
      "备注：“晚安”《三体》我还在想……",
      "手机号：138****0001。",
    ],
  });
  assert.equal(
    messy,
    "我的资料\n昵称：林一 小林\n签名：今天，也想你，真的，没骗你\n备注： 晚安 三体 我还在想\n手机号：138****0001",
  );

  // 括号 / 引号 / 书名号 / 方括号要换成空格（不能直接删，否则文字粘连）。
  const timeReply = formatAiUserQueryReply({
    title: "时间",
    lines: ["今天是 2026年11月13日 星期五，现在是 12:00（服务器本地时间）。"],
  });
  assert.equal(
    timeReply,
    "时间\n今天是 2026年11月13日 星期五，现在是 12:00 服务器本地时间",
  );

  const helpReply = formatAiUserQueryReply({
    title: "帮助",
    lines: ["斜杠命令和自然语言都行，例如「/未读」「我有什么没读的消息」「/搜索 火锅」。"],
  });
  assert.equal(
    helpReply,
    "帮助\n斜杠命令和自然语言都行，例如 /未读 我有什么没读的消息 /搜索 火锅",
  );

  const brackets = formatAiUserQueryReply({
    title: "括号",
    lines: ["（a）「b」『c』“d”‘e’【f】[g]《h》(i)"],
  });
  assert.equal(brackets, "括号\na b c d e f g h i");

  // 连续空格 / 行尾空格 / 标点前的空格都要收敛。
  const spaces = formatAiUserQueryReply({
    title: "空格",
    lines: ["好呀    今天  。", "  明天   ", "真的 ？", "好 ！"],
  });
  assert.equal(spaces, "空格\n好呀 今天\n明天\n真的？\n好！");
  assert.equal(/ {2}/.test(spaces), false);

  // 行尾句号 bug：括号→空格后行尾会变成「了。 」，trim 之后句号不能残留。
  const wrapped = formatAiUserQueryReply({
    title: "未读消息",
    lines: ["· 苏晚：1 条（最新：下班一起吃饭吗？我订好位置了。）"],
  });
  assert.equal(wrapped, "未读消息\n苏晚：1 条 最新：下班一起吃饭吗？我订好位置了");

  // 说明句 / 括号说明结尾 / 括号后跟「句号 + 空格」都不能留句号。
  const trailing = formatAiUserQueryReply({
    title: "未读消息",
    lines: [
      "现在没有未读消息，挺清净的。",
      "第二行以句号结尾。  ",
      "第三行（括号说明）。",
      "第四行（括号说明）。   ",
    ],
  });
  assert.equal(
    trailing,
    "未读消息\n现在没有未读消息，挺清净的\n第二行以句号结尾\n第三行 括号说明\n第四行 括号说明",
  );
  // 逐行断言：标题 / 条目 / 说明句 / 空结果的行尾都不能有句号或空格。
  for (const line of [wrapped, trailing, formatAiUserQueryReply({ title: "公告", lines: [] })].join("\n").split("\n")) {
    assert.equal(/[。.\s]$/.test(line), false, `行尾不应残留句号/空格：${JSON.stringify(line)}`);
  }

  // 空标题兜底 + 空白行忽略。
  const fallback = formatAiUserQueryReply({ title: "  ", lines: ["", "   "] });
  assert.equal(fallback, "查询结果");

  // 截断 ≤1800 码点。
  const long = formatAiUserQueryReply({
    title: "很长",
    lines: Array.from({ length: 5 }, (_, index) => `· 第${index + 1}条：${"内容".repeat(300)}`),
  });
  assert.ok(Array.from(long).length <= 1800, `实际长度 ${Array.from(long).length}`);
  assert.ok(long.startsWith("很长\n"));
});

/* 17. 风格 profile：模仿本人说话习惯（§6.8.2） */
test("风格 profile：短句无标点 + 呀 / 哈哈", async () => {
  const { token, user } = await registerUser();
  const conversationId = await aiConversationId(token);
  for (const content of ["哈哈哈", "好呀", "我到家啦", "今晚吃啥呀"]) {
    createMessage(app.db, conversationId, user.id, content);
  }
  const profile = buildAiUserStyleProfile(app.db, user.id);
  const lines = profile.split("\n");
  assert.ok(lines.length <= 6, `profile 不能超过 6 行：${profile}`);
  assert.match(profile, /采样 4 条本人消息/);
  assert.match(profile, /句末不写标点/);
  assert.match(profile, /呀/);
  assert.match(profile, /哈哈/);
  assert.match(profile, /示例（只学语气和长度，不要复述内容）/);
});

test("风格 profile：书面标点样本只做提醒，不让 AI 刻意模仿", async () => {
  const { token, user } = await registerUser();
  const conversationId = await aiConversationId(token);
  for (const content of [
    "今天；明天；后天",
    "林一、苏晚、陈默",
    "这就是——你所谓的答案",
    "（哈哈哈）",
    "“晚安”",
    "《三体》好看",
    "我还在想……",
  ]) {
    createMessage(app.db, conversationId, user.id, content);
  }
  const profile = buildAiUserStyleProfile(app.db, user.id);
  assert.match(profile, /采样 7 条本人消息/);
  assert.match(profile, /偶尔用/);
  assert.match(profile, /顿号/);
  assert.match(profile, /别刻意模仿/);
});

test("风格 profile：空样本回默认「短句、口语、少标点」", async () => {
  const { user } = await registerUser();
  const profile = buildAiUserStyleProfile(app.db, user.id);
  assert.match(profile, /样本不足/);
  assert.match(profile, /短句、口语、少标点/);
  assert.ok(profile.split("\n").length <= 6);
});

test("风格 profile：采样排除命令 / 长消息 / 撤回消息", async () => {
  const { token, user } = await registerUser();
  const conversationId = await aiConversationId(token);
  createMessage(app.db, conversationId, user.id, "好呀");
  createMessage(app.db, conversationId, user.id, "/未读");
  createMessage(app.db, conversationId, user.id, "长".repeat(130));
  const recalledSource = createMessage(app.db, conversationId, user.id, "这条要撤回");
  recallMessage(app.db, recalledSource.id, user.id);
  const profile = buildAiUserStyleProfile(app.db, user.id);
  // 只剩「好呀」1 条 → 样本不足；命令 / 长消息 / 撤回都不进 profile。
  assert.match(profile, /采样 1 条本人消息/);
  assert.match(profile, /样本不足/);
  assert.doesNotMatch(profile, /未读/);
  assert.doesNotMatch(profile, new RegExp("长".repeat(10)));
  assert.doesNotMatch(profile, /这条要撤回/);
});

/* 18. 动态 prompt + 本地路径 + 历史去 Markdown */
test("动态 prompt：闲聊含风格要求与本人习惯，云端与本地小模型共用", { timeout: 30_000 }, async () => {
  const { token, user } = await registerUser();
  const conversationId = await aiConversationId(token);
  createMessage(app.db, conversationId, user.id, "好呀");
  createMessage(app.db, conversationId, user.id, "哈哈哈");
  const client = await connect(token);

  // 云端路径：注入的假模型捕获 system prompt。
  await client.sendAndWaitAiReply(conversationId, "随便聊两句");
  assert.ok(fake.lastMessages.length > 0);
  const cloudSystem = fake.lastMessages[0];
  assert.equal(cloudSystem.role, "system");
  assert.match(cloudSystem.content, /说话方式/);
  assert.match(cloudSystem.content, /1~2 句/);
  assert.match(cloudSystem.content, /不要用 Markdown 装饰/);
  assert.match(cloudSystem.content, /破折号/);
  assert.match(cloudSystem.content, /平时聊天的习惯/);
  assert.match(cloudSystem.content, /只学语气/);
  assert.match(cloudSystem.content, /采样 3 条本人消息/);
  // 动态 prompt 与直接调用 buildAiUserChatSystemPrompt 一致。
  assert.equal(cloudSystem.content, buildAiUserChatSystemPrompt(app.db, user.id));

  // 本地小模型路径：WS 派发的 messages 里也是同一份动态 prompt。
  await jsonRequest(token, "/api/ai/user/local-mode", {
    method: "PUT",
    body: { enabled: true, model: "qwen2.5:3b" },
  });
  const localFrom = client.events.length;
  client.send({
    type: "message:send",
    conversationId,
    content: "本地也聊两句",
    clientMsgId: `ws_${randomUUID()}`,
  });
  const localRequest = await client.waitFor(
    (event) => event.type === "ai-user:local-request",
    5000,
    localFrom,
  );
  const localSystem = localRequest.messages[0];
  assert.equal(localSystem.role, "system");
  assert.match(localSystem.content, /说话方式/);
  assert.match(localSystem.content, /平时聊天的习惯/);
  assert.equal(localSystem.content, buildAiUserChatSystemPrompt(app.db, user.id));
  // 回一个本地结果，让 pending 收尾并锁住额度行为。
  const posted = await jsonRequest(token, "/api/ai/user/local-reply", {
    body: { requestId: localRequest.requestId, text: "好呀" },
  });
  assert.equal(posted.status, 200);
});

test("历史 AI 旧回复先去 Markdown 再进上下文", async () => {
  const { token, user } = await registerUser();
  const conversationId = await aiConversationId(token);
  createMessage(
    app.db,
    conversationId,
    AI_ASSISTANT_USER_ID,
    "**重点** 用 `命令` 看\n- 列表项\n# 标题",
  );
  const client = await connect(token);
  await client.sendAndWaitAiReply(conversationId, "再来聊一句");
  const assistantHistory = fake.lastMessages.filter((item) => item.role === "assistant");
  assert.ok(assistantHistory.length > 0, "历史里应该有 AI 旧回复");
  const joined = assistantHistory.map((item) => item.content).join("\n");
  assert.equal(joined.includes("**"), false);
  assert.equal(joined.includes("`"), false);
  assert.equal(joined.includes("# "), false);
  assert.equal(/- 列表项/m.test(joined), false);
  assert.match(joined, /重点/);
  assert.match(joined, /命令/);
  assert.match(joined, /列表项/);
});
