/**
 * 拍一拍（POKE_SPEC.md §6「服务端单测」）验收。
 *
 * 链路是真的：临时目录 + 独立 DB + 真实 HTTP / WebSocket，只有 Web Push
 * 末端用假 transport 替换（和 message-push.test.ts 一致，不访问外网）。
 *
 * 覆盖契约（第一轮单聊 + 第二轮群聊）：
 * 1. 成功：200 / type=poke / 正文 JSON / 昵称快照 / seq 递增 / 落库；
 * 2. 双方历史 + 被拍者 bootstrap lastMessage.type=poke、未读 +1；
 * 3. 双方 WebSocket 都收到 message:new；
 * 4. 2 秒冷却 429 且不落库；sendPoke(..., now) 注入 2 秒后可继续（全局按 sender）；
 * 5. AI 助手 / 文件传输助手 400；非成员 404；单聊被拉黑 403；
 * 5b. 被禁言账号 403 且不落库（status / message 与发消息完全一致）；管理员豁免；
 * 5c. 群聊拍成员 / 拍自己成功：三人历史可见、只有被拍者未读 +1、群会话 lastMessage=poke；
 * 5d. 群聊参数校验（缺 target 400 / target 非群成员 400）、群聊不受单聊拉黑影响、
 *     单聊忽略 target（旧调用兼容）；
 * 6. 不可撤回 / 不可编辑 / 不可转发 / 不可转聊天记录；
 * 7. 引用摘要 [拍一拍]；消息搜索搜不到 poke；
 * 8. 离线推送正文「“A” 拍了拍你」；在线活跃时不推；
 * 8b. 群聊离线推送只给被拍者（旁观者不推、在线活跃被拍者也不推）；
 * 9. 恋爱报告总句数不包含 poke。
 * 附加：AI 助手查询摘要显示 [拍一拍]（server/src/ai/userQueries.ts）。
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { generateVAPIDKeys } from "web-push";
import { WebSocket } from "ws";
import {
  POKE_COOLDOWN_MESSAGE,
  POKE_COOLDOWN_MS,
  POKE_OVERRIDE_PEER_MESSAGE,
  POKE_PREVIEW_TEXT,
  POKE_SUFFIX_MAX,
  POKE_TARGET_NOT_MEMBER_MESSAGE,
  POKE_TARGET_REQUIRED_MESSAGE,
  POKE_UNSUPPORTED_MESSAGE,
  formatPokeNotice,
  formatPokeText,
  formatSelfPokeText,
  parsePokeMessageContent,
  pokeSuffixLength,
  sanitizePokeSuffix,
} from "../../shared/pokes.ts";
import { runAiUserQuery } from "../src/ai/userQueries.ts";
import {
  clearUserMute,
  getOrCreateAiAssistantConversation,
  getOrCreateAssistantConversation,
  getPeer,
  replyPreviewOf,
  setUserMuted,
} from "../src/db.ts";
import { createApp } from "../src/http.ts";
import { getLoveReport } from "../src/love.ts";
import { sendPoke } from "../src/pokes.ts";
import {
  __flushPushForTests,
  __setPushTransportForTests,
  savePushSubscription,
  type PushSubscriptionInput,
} from "../src/push.ts";
import type { Message, User } from "../src/types.ts";

/* ────────────────────────── 隔离环境 ────────────────────────── */

const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-poke-test-"));
const envKeys = generateVAPIDKeys();
process.env.PUSH_CONFIG_FILE = path.join(tmp, "push.json");
process.env.VAPID_PUBLIC_KEY = envKeys.publicKey;
process.env.VAPID_PRIVATE_KEY = envKeys.privateKey;
process.env.VAPID_SUBJECT = "mailto:poke-test@paopao.local";

const TEST_PASSWORD = "poke-test-123";
/** 只能拍好友哦 / 拍得太快啦，歇一下再拍 */
const BLOCKED_MESSAGE = "对方已将你拉黑，消息无法发送";

let app: ReturnType<typeof createApp>;
let base = "";
let phoneSeq = 0;
const sockets: WebSocket[] = [];

type TestUser = { id: string; phone: string; token: string; user: User };
type ApiResult = { status: number; data: any };
type WsEvent = { type?: string; message?: Message } & Record<string, unknown>;

type Delivered = {
  endpoint: string;
  payload: Record<string, any>;
  ttl: number;
};

/** 假推送 transport 收到的推送；每个用例前清空。 */
let delivered: Delivered[] = [];

function installTransport(): void {
  delivered = [];
  __setPushTransportForTests(async (delivery) => {
    delivered.push({
      endpoint: delivery.endpoint,
      payload: JSON.parse(delivery.payload) as Record<string, any>,
      ttl: delivery.ttl,
    });
  });
}

/** 假订阅：p256dh 用真实 P-256 公钥（服务端会校验格式），endpoint 只在断言里出现。 */
function fakeSubscription(): PushSubscriptionInput {
  const keys = generateVAPIDKeys();
  return {
    endpoint: `https://push.example.test/poke/${randomBytes(8).toString("hex")}`,
    keys: { p256dh: keys.publicKey, auth: randomBytes(16).toString("base64url") },
  };
}

function subscribe(user: TestUser): PushSubscriptionInput {
  const subscription = fakeSubscription();
  savePushSubscription(app.db, user.id, subscription);
  return subscription;
}

/* ────────────────────────── HTTP / WS 工具 ────────────────────────── */

async function api(
  method: "GET" | "POST" | "PATCH" | "PUT",
  pathname: string,
  body?: unknown,
  token?: string,
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data: any = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { status: response.status, data };
}

async function registerUser(name: string): Promise<TestUser> {
  phoneSeq += 1;
  const phone = `1372000${String(phoneSeq).padStart(4, "0")}`;
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  assert.equal(response.status, 200, `注册测试账号失败：${name}`);
  const data = (await response.json()) as { token: string; user: User };
  return { id: data.user.id, phone, token: data.token, user: data.user };
}

async function openDirect(from: TestUser, to: TestUser): Promise<string> {
  const result = await api("POST", "/api/conversations", { phone: to.phone }, from.token);
  assert.equal(result.status, 200, `创建单聊失败：${JSON.stringify(result.data)}`);
  return String(result.data.conversation.id);
}

async function createGroup(
  owner: TestUser,
  name: string,
  members: TestUser[],
): Promise<string> {
  const result = await api(
    "POST",
    "/api/groups",
    { name, memberIds: members.map((member) => member.id) },
    owner.token,
  );
  assert.equal(result.status, 200, `创建群聊失败：${JSON.stringify(result.data)}`);
  return String(result.data.conversation.id);
}

async function sendMessage(
  sender: TestUser,
  conversationId: string,
  content: string,
  extra: Record<string, unknown> = {},
): Promise<Message> {
  const result = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content, ...extra },
    sender.token,
  );
  assert.equal(result.status, 200, `发送消息失败：${JSON.stringify(result.data)}`);
  return result.data.message as Message;
}

async function poke(user: TestUser, conversationId: string): Promise<ApiResult> {
  return api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/pokes`,
    undefined,
    user.token,
  );
}

/** 期待成功的拍一拍：返回落库后的完整 Message。 */
async function pokeOk(user: TestUser, conversationId: string): Promise<Message> {
  const result = await poke(user, conversationId);
  assert.equal(result.status, 200, `拍一拍失败：${JSON.stringify(result.data)}`);
  return result.data.message as Message;
}

/** 群聊拍一拍（带 body `{ toUserId }`）：指定拍谁。 */
async function pokeTo(
  user: TestUser,
  conversationId: string,
  toUserId: string,
): Promise<ApiResult> {
  return api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/pokes`,
    { toUserId },
    user.token,
  );
}

/** 期待成功的群聊拍一拍：返回落库后的完整 Message。 */
async function pokeToOk(
  user: TestUser,
  conversationId: string,
  toUserId: string,
): Promise<Message> {
  const result = await pokeTo(user, conversationId, toUserId);
  assert.equal(
    result.status,
    200,
    `群聊拍一拍失败：${JSON.stringify(result.data)}`,
  );
  return result.data.message as Message;
}

function assertAppError(
  fn: () => unknown,
  status: number,
  message: string,
): void {
  assert.throws(
    fn,
    (error: any) => {
      assert.equal(error?.status, status, `期望 ${status}，实际 ${error?.status}`);
      assert.equal(error?.message, message);
      return true;
    },
  );
}

function pokeRowCount(conversationId: string): number {
  const row = app.db
    .prepare(
      "SELECT COUNT(*) AS total FROM messages WHERE conversation_id = ? AND type = 'poke'",
    )
    .get(conversationId) as { total: number };
  return Number(row.total);
}

function totalMessageCount(conversationId: string): number {
  const row = app.db
    .prepare("SELECT COUNT(*) AS total FROM messages WHERE conversation_id = ?")
    .get(conversationId) as { total: number };
  return Number(row.total);
}

async function connect(user: TestUser, sink: WsEvent[]): Promise<WebSocket> {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${user.token}`);
  sockets.push(ws);
  ws.on("message", (raw) => {
    try {
      sink.push(JSON.parse(raw.toString()) as WsEvent);
    } catch {
      // 忽略非 JSON 帧
    }
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("等待 WS ready 超时")), 5000);
    ws.on("message", (raw) => {
      let event: any;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (event.type !== "ready") return;
      clearTimeout(timer);
      resolve();
    });
    ws.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return ws;
}

async function waitUntil(
  predicate: () => boolean,
  label: string,
  timeout = 4000,
): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeout) throw new Error(`等待超时：${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** 建立情侣关系（用真实邀请码 / 绑定接口，不伪造 DB 行）。 */
async function bindCouple(a: TestUser, b: TestUser): Promise<void> {
  const invite = await api("POST", "/api/relationships/invite", { mode: "couple" }, a.token);
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  const bound = await api(
    "POST",
    "/api/relationships/bind",
    { code: invite.data.code },
    b.token,
  );
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  assert.equal(bound.data.relationship.mode, "couple");
}

async function bootstrap(user: TestUser): Promise<any> {
  const result = await api("GET", "/api/bootstrap", undefined, user.token);
  assert.equal(result.status, 200, `bootstrap 失败：${JSON.stringify(result.data)}`);
  return result.data;
}

function conversationIn(data: any, conversationId: string): any {
  return (data.conversations as any[]).find((item) => item.id === conversationId);
}

/* ────────────────────────── 生命周期 ────────────────────────── */

test.before(async () => {
  app = createApp({ dbPath: path.join(tmp, "poke-test.db") });
  await new Promise<void>((resolve) => {
    app.server.listen(0, "127.0.0.1", resolve);
  });
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.beforeEach(() => {
  installTransport();
});

test.afterEach(async () => {
  await __flushPushForTests();
  __setPushTransportForTests(null);
});

test.after(async () => {
  __setPushTransportForTests(null);
  for (const ws of sockets) ws.close();
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

/* ────────────────────────── 用例 ────────────────────────── */

test("1. 拍一拍成功：落库 type=poke、正文 JSON / 昵称快照正确、seq 递增", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);
  const text = await sendMessage(alice, conversationId, "在吗");
  assert.equal(pokeRowCount(conversationId), 0);

  const message = await pokeOk(alice, conversationId);

  assert.equal(message.type, "poke");
  assert.equal(message.conversationId, conversationId);
  assert.equal(message.senderId, alice.id);
  assert.equal(message.seq, text.seq + 1, "seq 在会话内继续递增");
  assert.match(String(message.clientMsgId), /^poke_[0-9a-f-]{36}$/);
  assert.ok(message.createdAt >= text.createdAt);

  // 正文是 shared/pokes.ts 的 PokeMessageContent：被拍者 = 对方，nickname 快照 = 双方当前昵称。
  assert.deepEqual(JSON.parse(message.content), {
    toUserId: bob.id,
    toName: bob.user.name,
    fromName: alice.user.name,
  });
  assert.deepEqual(parsePokeMessageContent(message.content), {
    toUserId: bob.id,
    toName: bob.user.name,
    fromName: alice.user.name,
  });

  // 真的落库了，不是只回了个对象。
  const row = app.db
    .prepare("SELECT * FROM messages WHERE id = ?")
    .get(message.id) as any;
  assert.ok(row, "poke 消息应当写入 messages 表");
  assert.equal(row.type, "poke");
  assert.equal(row.sender_id, alice.id);
  assert.equal(row.conversation_id, conversationId);
  assert.equal(row.client_msg_id, message.clientMsgId);
  assert.equal(Number(row.created_at), message.createdAt);
  assert.equal(pokeRowCount(conversationId), 1);
});

test("2. 双方历史都能看到；被拍者 bootstrap 的 lastMessage 是 poke、未读 +1", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);
  await sendMessage(alice, conversationId, "晚上好");

  const bobBefore = conversationIn(await bootstrap(bob), conversationId);
  assert.equal(bobBefore.lastMessage.type, "text");
  assert.equal(bobBefore.unreadCount, 1);

  const message = await pokeOk(alice, conversationId);

  // 被拍者（bob）：会话列表最后一条变成 poke，未读 +1。
  const bobAfter = conversationIn(await bootstrap(bob), conversationId);
  assert.equal(bobAfter.lastMessage.type, "poke");
  assert.equal(bobAfter.lastMessage.id, message.id);
  assert.equal(bobAfter.unreadCount, bobBefore.unreadCount + 1);
  assert.equal(parsePokeMessageContent(bobAfter.lastMessage.content)?.toUserId, bob.id);

  // 拍的人（alice）自己的会话列表也以这条 poke 收尾。
  const aliceAfter = conversationIn(await bootstrap(alice), conversationId);
  assert.equal(aliceAfter.lastMessage.type, "poke");
  assert.equal(aliceAfter.lastMessage.id, message.id);

  // 双方拉历史都能看到同一条 poke。
  for (const user of [alice, bob]) {
    const history = await api(
      "GET",
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      undefined,
      user.token,
    );
    assert.equal(history.status, 200);
    const found = (history.data.messages as Message[]).find(
      (item) => item.id === message.id,
    );
    assert.ok(found, `${user.user.name} 的历史里应当有这条 poke`);
    assert.equal(found.type, "poke");
  }
});

test("3. WebSocket：双方都收到 message:new，message.type = poke", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);
  const aliceEvents: WsEvent[] = [];
  const bobEvents: WsEvent[] = [];
  await connect(alice, aliceEvents);
  await connect(bob, bobEvents);

  const message = await pokeOk(alice, conversationId);

  const pokeEventIn = (events: WsEvent[]): WsEvent | undefined =>
    events.find(
      (event) => event.type === "message:new" && event.message?.type === "poke",
    );
  await waitUntil(() => Boolean(pokeEventIn(aliceEvents)), "alice 收到 message:new");
  await waitUntil(() => Boolean(pokeEventIn(bobEvents)), "bob 收到 message:new");

  for (const event of [pokeEventIn(aliceEvents), pokeEventIn(bobEvents)]) {
    assert.ok(event?.message);
    assert.equal(event.message.id, message.id);
    assert.equal(event.message.conversationId, conversationId);
    assert.equal(event.message.senderId, alice.id);
    assert.equal(parsePokeMessageContent(event.message.content)?.toUserId, bob.id);
  }
});

test("4. 冷却：2 秒内第二次请求 429 且不落库；注入 now +2 秒后可继续（按 sender 全局）", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const carol = await registerUser("另一个好友卡罗");
  const conversationId = await openDirect(alice, bob);
  const anotherConversationId = await openDirect(alice, carol);

  const first = await pokeOk(alice, conversationId);
  assert.equal(pokeRowCount(conversationId), 1);
  assert.equal(totalMessageCount(conversationId), 1);

  // HTTP 直调第二次：真实时间下必然还在 2 秒冷却里。
  const second = await poke(alice, conversationId);
  assert.equal(second.status, 429);
  assert.equal(second.data.error, POKE_COOLDOWN_MESSAGE);
  assert.equal(pokeRowCount(conversationId), 1, "冷却期内的请求不能落库");
  assert.equal(totalMessageCount(conversationId), 1);

  // sendPoke 注入时间：先确认「差 1 毫秒」仍然 429，再确认整 2 秒可以继续。
  // 第二轮后签名是 (db, conversationId, fromUserId, targetUserId?, now?)：单聊 target 传 undefined。
  assertAppError(
    () =>
      sendPoke(
        app.db,
        conversationId,
        alice.id,
        undefined,
        first.createdAt + POKE_COOLDOWN_MS - 1,
      ),
    429,
    POKE_COOLDOWN_MESSAGE,
  );
  assert.equal(pokeRowCount(conversationId), 1, "被冷却拦下的请求不能落库");

  const resumed = sendPoke(
    app.db,
    conversationId,
    alice.id,
    undefined,
    first.createdAt + POKE_COOLDOWN_MS,
  );
  assert.equal(resumed.type, "poke");
  assert.equal(resumed.seq, first.seq + 1);
  assert.equal(pokeRowCount(conversationId), 2);

  // 冷却是「同一帐号全局」：换一个会话也照样拦。
  assertAppError(
    () =>
      sendPoke(
        app.db,
        anotherConversationId,
        alice.id,
        undefined,
        resumed.createdAt + 1,
      ),
    429,
    POKE_COOLDOWN_MESSAGE,
  );
  assert.equal(pokeRowCount(anotherConversationId), 0);
  const other = sendPoke(
    app.db,
    anotherConversationId,
    alice.id,
    undefined,
    resumed.createdAt + POKE_COOLDOWN_MS,
  );
  assert.equal(other.conversationId, anotherConversationId);
  assert.equal(pokeRowCount(anotherConversationId), 1);
});

test("5. AI 助手 / 文件传输助手 400；非成员 404；单聊被拉黑 403", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const carol = await registerUser("路人卡罗");

  // AI 助手（direct 会话 + users.is_ai）：400 只能拍好友哦。
  const aiConversationId = getOrCreateAiAssistantConversation(app.db, alice.id);
  const aiPoke = await poke(alice, aiConversationId);
  assert.equal(aiPoke.status, 400);
  assert.equal(aiPoke.data.error, POKE_UNSUPPORTED_MESSAGE);
  assert.equal(pokeRowCount(aiConversationId), 0);

  // 文件传输助手（kind = assistant）：同样 400。
  const assistantConversationId = getOrCreateAssistantConversation(app.db, alice.id);
  const assistantPoke = await poke(alice, assistantConversationId);
  assert.equal(assistantPoke.status, 400);
  assert.equal(assistantPoke.data.error, POKE_UNSUPPORTED_MESSAGE);

  // 非成员：路由预检按 404 处理，不暴露会话存在性。
  const conversationId = await openDirect(alice, bob);
  const outsiderPoke = await poke(carol, conversationId);
  assert.equal(outsiderPoke.status, 404);
  assert.equal(outsiderPoke.data.error, "会话不存在");
  assert.equal(pokeRowCount(conversationId), 0);
  // DB 层直调同样拦（绕过 HTTP 预检也不能写）。
  assertAppError(
    () => sendPoke(app.db, conversationId, carol.id),
    403,
    "你不在这个会话里",
  );

  // 不存在的会话：404 会话不存在。
  const missing = await poke(alice, `c_${randomUUID()}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.data.error, "会话不存在");
  assertAppError(
    () => sendPoke(app.db, `c_${randomUUID()}`, alice.id),
    404,
    "会话不存在",
  );

  // 对方拉黑我：403，文案和发消息一致。
  const block = await api("POST", "/api/blocks", { userId: alice.id }, bob.token);
  assert.equal(block.status, 200, `拉黑失败：${JSON.stringify(block.data)}`);
  const blockedPoke = await poke(alice, conversationId);
  assert.equal(blockedPoke.status, 403);
  assert.equal(blockedPoke.data.error, BLOCKED_MESSAGE);
  assert.equal(pokeRowCount(conversationId), 0, "被拉黑时不能落库");
});

test("5b. 禁言：被禁言账号拍一拍 403 且不落库（文案与发消息一致），管理员豁免", async () => {
  const alice = await registerUser("被禁言阿离");
  const bob = await registerUser("好友鲍勃");
  const conversationId = await openDirect(alice, bob);
  // 管理端禁言最终就是写 users 的 muted_* 三列；直接写库省一次管理员登录。
  setUserMuted(app.db, alice.id, Date.now() + 60 * 60 * 1000, "测试禁言");

  // 基准：同一账号「发普通消息」的禁言错误，拍一拍的错误必须和它完全一致。
  const sendDenied = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content: "禁言期间说话" },
    alice.token,
  );
  assert.equal(sendDenied.status, 403);
  assert.match(String(sendDenied.data.error), /你已被管理员禁言/);
  assert.match(String(sendDenied.data.error), /测试禁言/);
  assert.equal(totalMessageCount(conversationId), 0, "禁言时普通消息也没落库");

  // 拍一拍：403 + 与发消息相同的文案，且不落库。
  const pokeDenied = await poke(alice, conversationId);
  assert.equal(pokeDenied.status, 403);
  assert.equal(pokeDenied.data.error, sendDenied.data.error);
  assert.equal(pokeRowCount(conversationId), 0, "被禁言时不能写 poke");
  assert.equal(totalMessageCount(conversationId), 0);

  // 绕过 HTTP 直调 sendPoke 也一样拦。
  assert.throws(
    () => sendPoke(app.db, conversationId, alice.id),
    (error: any) =>
      error?.status === 403 && error.message === sendDenied.data.error,
  );
  assert.equal(pokeRowCount(conversationId), 0);

  // 管理员豁免：即使账号上有禁言行，管理员仍能拍（和 createMessage 的豁免口径一致）。
  const admin = await registerUser("审核员阿明");
  app.db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(admin.id);
  const adminConversationId = await openDirect(admin, bob);
  setUserMuted(app.db, admin.id, null, "管理员禁言行");
  const adminPoke = await poke(admin, adminConversationId);
  assert.equal(adminPoke.status, 200, JSON.stringify(adminPoke.data));
  assert.equal(adminPoke.data.message.type, "poke");

  // 解除禁言后恢复拍一拍。
  clearUserMute(app.db, alice.id);
  const after = await pokeOk(alice, conversationId);
  assert.equal(after.type, "poke");
  assert.equal(pokeRowCount(conversationId), 1);
});

test("5c. 群聊：拍成员 / 拍自己成功；三人历史可见、只有被拍者未读 +1、群会话 lastMessage=poke", async () => {
  const alice = await registerUser("群主阿离");
  const bob = await registerUser("成员鲍勃");
  const carol = await registerUser("成员卡罗");
  const groupId = await createGroup(alice, "拍一拍三人群", [bob, carol]);
  // 基准：建群系统提示等可能影响未读口径，先记录再比增量。
  const before = {
    alice: conversationIn(await bootstrap(alice), groupId).unreadCount,
    bob: conversationIn(await bootstrap(bob), groupId).unreadCount,
    carol: conversationIn(await bootstrap(carol), groupId).unreadCount,
  };

  // 1) A 拍 B：成功，内容 toUserId=B；群里三个人历史都能看到。
  const toBob = await pokeToOk(alice, groupId, bob.id);
  assert.equal(toBob.type, "poke");
  assert.deepEqual(parsePokeMessageContent(toBob.content), {
    toUserId: bob.id,
    toName: bob.user.name,
    fromName: alice.user.name,
  });
  for (const user of [alice, bob, carol]) {
    const history = await api(
      "GET",
      `/api/conversations/${encodeURIComponent(groupId)}/messages`,
      undefined,
      user.token,
    );
    assert.equal(history.status, 200);
    const found = (history.data.messages as Message[]).find(
      (item) => item.id === toBob.id,
    );
    assert.ok(found, `${user.user.name} 的群历史里应当有这条 poke`);
    assert.equal(found.type, "poke");
  }

  // 只有被拍者 B 未读 +1；A（拍的人）/ C（旁观者）未读不变。
  const afterBobPoke = {
    alice: conversationIn(await bootstrap(alice), groupId).unreadCount,
    bob: conversationIn(await bootstrap(bob), groupId).unreadCount,
    carol: conversationIn(await bootstrap(carol), groupId).unreadCount,
  };
  assert.equal(afterBobPoke.bob, before.bob + 1, "被拍者未读 +1");
  assert.equal(afterBobPoke.alice, before.alice, "拍的人未读不变");
  assert.equal(afterBobPoke.carol, before.carol, "旁观者未读不变");

  // 所有人的会话列表 lastMessage 都是这条 poke（群照常浮到最上面）。
  for (const user of [alice, bob, carol]) {
    const entry = conversationIn(await bootstrap(user), groupId);
    assert.equal(entry.lastMessage.type, "poke");
    assert.equal(entry.lastMessage.id, toBob.id);
  }

  // 2) A 拍自己：内容 toUserId = A，toName = A 的昵称；别人未读不再加。
  //    同一 sender 2 秒冷却，用注入时间跳过等待（只验落库 / 内容 / 未读口径）。
  const toSelf = sendPoke(
    app.db,
    groupId,
    alice.id,
    alice.id,
    toBob.createdAt + POKE_COOLDOWN_MS,
  );
  assert.equal(toSelf.type, "poke");
  assert.deepEqual(parsePokeMessageContent(toSelf.content), {
    toUserId: alice.id,
    toName: alice.user.name,
    fromName: alice.user.name,
  });
  assert.equal(toSelf.seq, toBob.seq + 1);
  const afterSelf = {
    alice: conversationIn(await bootstrap(alice), groupId).unreadCount,
    bob: conversationIn(await bootstrap(bob), groupId).unreadCount,
    carol: conversationIn(await bootstrap(carol), groupId).unreadCount,
  };
  assert.equal(afterSelf.bob, afterBobPoke.bob, "拍自己不增加旁观者未读");
  assert.equal(afterSelf.carol, afterBobPoke.carol);
  assert.equal(afterSelf.alice, afterBobPoke.alice, "拍自己也不给自己加未读");
  const historyAfterSelf = await api(
    "GET",
    `/api/conversations/${encodeURIComponent(groupId)}/messages`,
    undefined,
    alice.token,
  );
  assert.ok(
    (historyAfterSelf.data.messages as Message[]).some(
      (item) => item.id === toSelf.id && item.type === "poke",
    ),
    "拍自己的消息也进历史",
  );
});

test("5d. 群聊参数校验：缺 target 400 / 非群成员 400；单聊忽略 target；群聊不受单聊拉黑影响", async () => {
  const alice = await registerUser("群主阿离");
  const bob = await registerUser("成员鲍勃");
  const carol = await registerUser("成员卡罗");
  const outsider = await registerUser("群外戴夫");
  const groupId = await createGroup(alice, "拍一拍校验群", [bob, carol]);

  // 缺 toUserId（无 body / 空对象 / 非字符串）：400 请说明要拍谁，不落库。
  const noBody = await poke(alice, groupId);
  assert.equal(noBody.status, 400);
  assert.equal(noBody.data.error, POKE_TARGET_REQUIRED_MESSAGE);
  assert.equal(noBody.data.error, "请说明要拍谁");
  const emptyBody = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(groupId)}/pokes`,
    {},
    alice.token,
  );
  assert.equal(emptyBody.status, 400);
  assert.equal(emptyBody.data.error, POKE_TARGET_REQUIRED_MESSAGE);
  const badType = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(groupId)}/pokes`,
    { toUserId: 123 },
    alice.token,
  );
  assert.equal(badType.status, 400);
  assert.equal(badType.data.error, POKE_TARGET_REQUIRED_MESSAGE);
  assertAppError(
    () => sendPoke(app.db, groupId, alice.id, ""),
    400,
    POKE_TARGET_REQUIRED_MESSAGE,
  );
  assert.equal(pokeRowCount(groupId), 0);

  // target 不是本群成员：400 只能拍群里的成员哦。
  const outsiderTarget = await pokeTo(alice, groupId, outsider.id);
  assert.equal(outsiderTarget.status, 400);
  assert.equal(outsiderTarget.data.error, POKE_TARGET_NOT_MEMBER_MESSAGE);
  assert.equal(outsiderTarget.data.error, "只能拍群里的成员哦");
  assertAppError(
    () => sendPoke(app.db, groupId, alice.id, outsider.id),
    400,
    POKE_TARGET_NOT_MEMBER_MESSAGE,
  );
  assert.equal(pokeRowCount(groupId), 0);

  // 单聊：忽略调用方传的 target（传别人 id 也还是拍对方）。
  const directId = await openDirect(alice, bob);
  const directIgnored = await pokeToOk(alice, directId, carol.id);
  assert.equal(
    parsePokeMessageContent(directIgnored.content)?.toUserId,
    bob.id,
    "单聊 target 被忽略，固定拍对方",
  );
  // 旧「无 body」调用（target=undefined）保持可用；冷却用注入时间跳过。
  const legacy = sendPoke(
    app.db,
    directId,
    alice.id,
    undefined,
    directIgnored.createdAt + POKE_COOLDOWN_MS,
  );
  assert.equal(parsePokeMessageContent(legacy.content)?.toUserId, bob.id);
  assert.equal(legacy.seq, directIgnored.seq + 1);

  // 群聊不受单聊单向拉黑影响：bob 拉黑 alice 后，alice 仍能在群里拍 bob。
  const block = await api("POST", "/api/blocks", { userId: alice.id }, bob.token);
  assert.equal(block.status, 200, `拉黑失败：${JSON.stringify(block.data)}`);
  const groupBlocked = sendPoke(
    app.db,
    groupId,
    alice.id,
    bob.id,
    directIgnored.createdAt + POKE_COOLDOWN_MS * 2,
  );
  assert.equal(groupBlocked.type, "poke");
  assert.equal(parsePokeMessageContent(groupBlocked.content)?.toUserId, bob.id);
  // 但单聊里「对方拉黑我」仍然 403（第一轮口径不变；拉黑校验先于冷却）。
  assertAppError(
    () =>
      sendPoke(
        app.db,
        directId,
        alice.id,
        undefined,
        groupBlocked.createdAt + POKE_COOLDOWN_MS,
      ),
    403,
    BLOCKED_MESSAGE,
  );
  assert.equal(pokeRowCount(groupId), 1);
  assert.equal(pokeRowCount(directId), 2);
});

test("6. 不可撤回 / 不可编辑 / 不可转发 / 不可转聊天记录", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);
  const message = await pokeOk(alice, conversationId);

  const recall = await api(
    "POST",
    `/api/messages/${encodeURIComponent(message.id)}/recall`,
    undefined,
    alice.token,
  );
  assert.equal(recall.status, 400);
  assert.equal(recall.data.error, "这条消息不能撤回");

  const edit = await api(
    "PATCH",
    `/api/messages/${encodeURIComponent(message.id)}`,
    { content: "把拍一拍改成一句话" },
    alice.token,
  );
  assert.equal(edit.status, 400);
  assert.equal(edit.data.error, "这条消息不能编辑");

  const forward = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/forward`,
    { messageIds: [message.id], targetConversationIds: [conversationId] },
    alice.token,
  );
  assert.equal(forward.status, 400);
  assert.equal(forward.data.error, "这类消息不能转发");

  const forwardRecord = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/forward-record`,
    { messageIds: [message.id], targetConversationIds: [conversationId] },
    alice.token,
  );
  assert.equal(forwardRecord.status, 400);
  assert.equal(forwardRecord.data.error, "这类消息不能转成聊天记录");

  // 被拒绝的操作一个都不改原始消息。
  const row = app.db
    .prepare("SELECT * FROM messages WHERE id = ?")
    .get(message.id) as any;
  assert.equal(row.type, "poke");
  assert.equal(row.content, message.content);
  assert.equal(row.recalled_at, null);
  assert.equal(row.edited_at, null);
});

test("7. 引用拍一拍 preview = [拍一拍]；消息搜索搜不到 poke", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);
  const message = await pokeOk(alice, conversationId);

  // db 层的统一摘要。
  assert.equal(replyPreviewOf("poke", message.content), POKE_PREVIEW_TEXT);
  assert.equal(POKE_PREVIEW_TEXT, "[拍一拍]");

  // 引用它的新消息：replyTo.preview 是 [拍一拍]，不是 JSON 正文。
  const reply = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content: "回应一下", replyToId: message.id },
    alice.token,
  );
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  const replyMessage = reply.data.message as Message;
  assert.equal(replyMessage.replyTo?.messageId, message.id);
  assert.equal(replyMessage.replyTo?.type, "poke");
  assert.equal(replyMessage.replyTo?.preview, POKE_PREVIEW_TEXT);

  // 搜索不该命中 poke：正文 JSON 里虽然有昵称，但 poke 不在可搜类型白名单里。
  const byName = await api(
    "GET",
    `/api/search/messages?q=${encodeURIComponent(alice.user.name)}`,
    undefined,
    bob.token,
  );
  assert.equal(byName.status, 200);
  assert.equal(byName.data.hits.length, 0, "poke 正文里的昵称不能被搜到");
  assert.ok(
    (byName.data.hits as any[]).every((hit) => hit.message.id !== message.id),
  );

  const byPokeText = await api(
    "GET",
    `/api/search/messages?q=${encodeURIComponent("拍了拍")}`,
    undefined,
    bob.token,
  );
  assert.equal(byPokeText.status, 200);
  assert.equal(byPokeText.data.hits.length, 0);
});

test("8. 离线推送正文含「拍了拍你」；收件人在线活跃时不推", async () => {
  // 收件人离线：推 1 条，正文是「“A” 拍了拍你」。
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);
  const bobSubscription = subscribe(bob);
  subscribe(alice); // 发送者自己的订阅不该收到自己的 poke 推送

  const message = await pokeOk(alice, conversationId);
  await __flushPushForTests();

  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].endpoint, bobSubscription.endpoint);
  assert.equal(delivered[0].ttl, 3600);
  assert.equal(delivered[0].payload.kind, "message");
  assert.equal(delivered[0].payload.title, alice.user.name);
  assert.equal(delivered[0].payload.body, `“${alice.user.name}” 拍了拍你`);
  assert.ok(String(delivered[0].payload.body).includes("拍了拍你"));
  assert.equal(delivered[0].payload.conversationId, conversationId);
  assert.equal(delivered[0].payload.tag, `paopao-${conversationId}`);
  assert.ok(!String(delivered[0].payload.body).includes("toUserId"), "不能推送原始 JSON");
  assert.ok(message.id);

  // 收件人在线且活跃：交给页面内通知与轻提示，不重复推系统通知。
  const carol = await registerUser("拍者卡罗");
  const dave = await registerUser("被拍戴夫");
  const secondConversationId = await openDirect(carol, dave);
  subscribe(dave);
  const daveEvents: WsEvent[] = [];
  await connect(dave, daveEvents);
  await pokeOk(carol, secondConversationId);
  await __flushPushForTests();
  assert.equal(delivered.length, 1, "在线活跃的收件人不应收到推送");
  await waitUntil(
    () =>
      daveEvents.some(
        (event) => event.type === "message:new" && event.message?.type === "poke",
      ),
    "在线收件人收到 WebSocket 消息",
  );
});

test("8b. 群聊离线推送只给被拍者：旁观者不推、在线活跃的被拍者也不推", async () => {
  // 群 1：B、C 都离线且都订阅了推送；A 拍 B → 只有 B 收到 1 条「“A” 拍了拍你」。
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const carol = await registerUser("旁观卡罗");
  const groupId = await createGroup(alice, "群推送测试群", [bob, carol]);
  const bobSubscription = subscribe(bob);
  subscribe(carol);

  await pokeToOk(alice, groupId, bob.id);
  await __flushPushForTests();

  assert.equal(delivered.length, 1, "只有被拍者收到群聊拍一拍推送");
  assert.equal(delivered[0].endpoint, bobSubscription.endpoint);
  assert.equal(delivered[0].payload.kind, "message");
  assert.equal(delivered[0].payload.title, "群推送测试群");
  assert.equal(delivered[0].payload.subtitle, alice.user.name);
  assert.equal(delivered[0].payload.body, `“${alice.user.name}” 拍了拍你`);
  assert.equal(delivered[0].payload.tag, `paopao-${groupId}`);
  assert.equal(delivered[0].payload.url, `/?c=${encodeURIComponent(groupId)}`);

  // 群 2：被拍者在线活跃且订阅，旁观者离线且订阅；A 拍 B → 谁都不推。
  const dave = await registerUser("拍者戴夫");
  const erin = await registerUser("被拍艾琳");
  const frank = await registerUser("旁观弗兰克");
  const secondGroupId = await createGroup(dave, "群推送测试群2", [erin, frank]);
  subscribe(erin);
  subscribe(frank);
  const erinEvents: WsEvent[] = [];
  await connect(erin, erinEvents);

  await pokeToOk(dave, secondGroupId, erin.id);
  await __flushPushForTests();
  assert.equal(
    delivered.length,
    1,
    "在线活跃的被拍者由页面内通知负责，旁观者不是被拍者，都不推",
  );
  // WS 广播照常给所有人（被拍者能实时看到 message:new）。
  await waitUntil(
    () =>
      erinEvents.some(
        (event) =>
          event.type === "message:new" && event.message?.type === "poke",
      ),
    "在线被拍者收到群聊 WebSocket 消息",
  );
});

test("9. 恋爱报告总句数不包含 poke", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  await bindCouple(alice, bob);
  const conversationId = await openDirect(alice, bob);
  await sendMessage(alice, conversationId, "第一句正经话");
  const message = await pokeOk(alice, conversationId);
  assert.equal(message.type, "poke");

  // 数据里确实同时有普通消息和 poke，但报告口径要把 poke 排除。
  // 绑定情侣关系本身会写系统提示，所以按类型分组断言，而不是只减 1。
  const counts = app.db
    .prepare(
      `SELECT
         COUNT(*) AS all_rows,
         SUM(CASE WHEN type = 'poke' THEN 1 ELSE 0 END) AS poke_rows,
         SUM(CASE WHEN type = 'system' THEN 1 ELSE 0 END) AS system_rows,
         SUM(CASE WHEN type NOT IN ('system', 'poke') THEN 1 ELSE 0 END) AS talk_rows
       FROM messages WHERE conversation_id = ? AND recalled_at IS NULL`,
    )
    .get(conversationId) as {
    all_rows: number;
    poke_rows: number;
    system_rows: number;
    talk_rows: number;
  };
  assert.equal(Number(counts.poke_rows), 1);
  assert.ok(Number(counts.talk_rows) >= 1);
  assert.equal(
    Number(counts.talk_rows) + Number(counts.poke_rows) + Number(counts.system_rows),
    Number(counts.all_rows),
  );

  const report = getLoveReport(app.db, alice.id, "all", Date.now());
  assert.equal(report.hasMessages, true);
  assert.equal(report.totalMessages, Number(counts.talk_rows), "poke 不算一句话");
  assert.equal(report.textMessages, 1);
  assert.equal(report.myMessages, 1);
  assert.equal(report.partnerMessages, 0);

  // space 预览用同一套 MESSAGE_FILTER。
  const space = await api("GET", "/api/love/space", undefined, alice.token);
  assert.equal(space.status, 200, JSON.stringify(space.data));
  assert.equal(space.data.space.report.totalMessages, Number(counts.talk_rows));
});

test("+ AI 助手查询摘要：最近一条 poke 显示 [拍一拍]，不念 JSON", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);
  await pokeOk(alice, conversationId);

  const unread = runAiUserQuery(app.db, bob.id, "unread", "", { now: Date.now() });
  assert.equal(unread.title, "未读消息");
  const line = unread.lines.find((item) => item.includes(alice.user.name));
  assert.ok(line, `未读列表里应当有这个会话：${JSON.stringify(unread.lines)}`);
  assert.ok(line.includes(`（最新：${POKE_PREVIEW_TEXT}）`), line);
  assert.ok(!unread.lines.some((item) => item.includes("toUserId")));

  const recent = runAiUserQuery(app.db, bob.id, "recent", "", { now: Date.now() });
  assert.ok(recent.lines.some((item) => item.includes(POKE_PREVIEW_TEXT)));
  assert.ok(recent.lines.every((item) => !item.includes("toUserId")));

  // 顺带说明文案口径：客户端 / 服务端共用的格式化函数。
  assert.equal(
    formatPokeText(alice.user.name, bob.user.name),
    `“${alice.user.name}” 拍了拍 “${bob.user.name}”`,
  );
});

/* ────────────────────────── 自定义拍一拍内容（微信式「朋友拍了拍我的____」） ────────────────────────── */

test("10. 自定义拍一拍内容：保存 / 回显 / 清洗 / 长度校验 / 恢复默认 / 不在用户资料里泄露", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");

  // 默认是空字符串（= 用默认文案）。
  const initial = await api("GET", "/api/me", undefined, bob.token);
  assert.equal(initial.status, 200);
  assert.equal(initial.data.user.pokeSuffix, "");

  // 保存：首尾空白 / 连续空白 / 控制字符会清洗，顺手输入的「的」会被去掉。
  const saved = await api("PATCH", "/api/me/poke-suffix", { suffix: "  的  小脑袋 \n " }, bob.token);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.user.pokeSuffix, "小脑袋");

  // 回显：/api/me 能看到。
  const meAgain = await api("GET", "/api/me", undefined, bob.token);
  assert.equal(meAgain.data.user.pokeSuffix, "小脑袋");

  // 长度上限按 Unicode 码点算：超一个字就 400。
  const tooLong = await api(
    "PATCH",
    "/api/me/poke-suffix",
    { suffix: "字".repeat(POKE_SUFFIX_MAX + 1) },
    bob.token,
  );
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.data.error, `拍一拍内容最多 ${POKE_SUFFIX_MAX} 个字`);

  // 类型不对直接 400。
  const wrongType = await api("PATCH", "/api/me/poke-suffix", { suffix: 123 }, bob.token);
  assert.equal(wrongType.status, 400);
  assert.equal(wrongType.data.error, "拍一拍内容格式不正确");

  // 恢复默认：传空字符串。
  const cleared = await api("PATCH", "/api/me/poke-suffix", { suffix: "" }, bob.token);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.user.pokeSuffix, "");

  // 别人拿到的用户资料里没有 pokeSuffix（只在本人设置页回显；别人看消息正文快照）。
  const conversationId = await openDirect(alice, bob);
  const aliceBoot = await bootstrap(alice);
  const peer = aliceBoot.conversations.find((item: any) => item.id === conversationId)?.peer;
  assert.ok(peer);
  assert.equal(peer.pokeSuffix, undefined);

  // 纯函数口径（设置页 / 文案共用）。
  assert.equal(sanitizePokeSuffix("  的  小脑袋 \n "), "小脑袋");
  assert.equal(sanitizePokeSuffix("肩膀"), "肩膀");
  assert.equal(pokeSuffixLength("👍小脑袋"), 4);
  assert.equal(pokeSuffixLength(""), 0);
});

test("11. 拍一拍文案快照：被拍者后缀 / 被拍者视角通知 / 历史不随后缀变化", async () => {
  const alice = await registerUser("拍者阿离");
  const bob = await registerUser("被拍鲍勃");
  const conversationId = await openDirect(alice, bob);

  // B 设置了自定义内容，A 拍 B：正文带快照，双方历史都带。
  const setBob = await api("PATCH", "/api/me/poke-suffix", { suffix: "小脑袋" }, bob.token);
  assert.equal(setBob.status, 200, JSON.stringify(setBob.data));
  const message = await pokeOk(alice, conversationId);
  const content = parsePokeMessageContent(message.content);
  assert.equal(content?.toSuffix, "小脑袋");
  assert.equal(
    formatPokeText(content!.fromName, content!.toName, content!.toSuffix),
    `“${alice.user.name}” 拍了拍 “${bob.user.name}” 的小脑袋`,
  );
  // 被拍者视角：通知 / 轻提示。
  assert.equal(
    formatPokeNotice(content, bob.id),
    `“${alice.user.name}” 拍了拍你的小脑袋`,
  );
  // 拍人者自己的其它设备看到完整文案。
  assert.equal(
    formatPokeNotice(content, alice.id),
    `“${alice.user.name}” 拍了拍 “${bob.user.name}” 的小脑袋`,
  );

  // B 后来把后缀改成「肩膀」：已经拍过的那条历史不跟着变。
  const changed = await api("PATCH", "/api/me/poke-suffix", { suffix: "肩膀" }, bob.token);
  assert.equal(changed.status, 200);
  const history = await api(
    "GET",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=50`,
    undefined,
    bob.token,
  );
  const stored = (history.data.messages as Message[]).find((item) => item.id === message.id);
  assert.ok(stored);
  assert.equal(parsePokeMessageContent(stored.content)?.toSuffix, "小脑袋");

  // 新拍一条（注入 now 跳过 2 秒冷却）：带新后缀。
  const newer = sendPoke(app.db, conversationId, alice.id, null, Date.now() + POKE_COOLDOWN_MS);
  assert.equal(parsePokeMessageContent(newer.content)?.toSuffix, "肩膀");

  // 默认（没设置后缀）时仍是老文案，且老消息没有 toSuffix 字段时渲染不炸。
  const carol = await registerUser("拍者卡罗");
  const dave = await registerUser("被拍戴夫");
  const plainConversation = await openDirect(carol, dave);
  const plain = await pokeOk(carol, plainConversation);
  const plainContent = parsePokeMessageContent(plain.content)!;
  assert.equal(plainContent.toSuffix, undefined);
  assert.equal(
    formatPokeText(plainContent.fromName, plainContent.toName, plainContent.toSuffix),
    `“${carol.user.name}” 拍了拍 “${dave.user.name}”`,
  );
  assert.equal(
    formatPokeNotice(plainContent, dave.id),
    `“${carol.user.name}” 拍了拍你`,
  );
});

test("12. 群聊 / 拍自己也会带上被拍者的自定义后缀", async () => {
  const alice = await registerUser("群里的阿离");
  const bob = await registerUser("群里的鲍勃");
  const carol = await registerUser("群里的卡罗");
  const groupId = await createGroup(alice, "拍一拍后缀群", [bob, carol]);
  const setBob = await api("PATCH", "/api/me/poke-suffix", { suffix: "肩膀" }, bob.token);
  assert.equal(setBob.status, 200);

  // 群聊里 A 拍 B：B 的后缀快照进正文，所有人都能渲染。
  const toBob = await pokeToOk(alice, groupId, bob.id);
  const toBobContent = parsePokeMessageContent(toBob.content)!;
  assert.equal(toBobContent.toSuffix, "肩膀");
  assert.equal(
    formatPokeText(toBobContent.fromName, toBobContent.toName, toBobContent.toSuffix),
    `“${alice.user.name}” 拍了拍 “${bob.user.name}” 的肩膀`,
  );
  assert.equal(
    formatPokeNotice(toBobContent, bob.id),
    `“${alice.user.name}” 拍了拍你的肩膀`,
  );

  // 群聊里 B 拍自己：取自己的后缀，被拍者位置显示「自己」。
  const selfPoke = await pokeToOk(bob, groupId, bob.id);
  const selfContent = parsePokeMessageContent(selfPoke.content)!;
  assert.equal(selfContent.toUserId, bob.id);
  assert.equal(selfContent.toSuffix, "肩膀");
  assert.equal(
    formatSelfPokeText(selfContent.fromName, selfContent.toSuffix),
    `“${bob.user.name}” 拍了拍 自己 的肩膀`,
  );
});

test("13. 好友专属文案：保存 / 清洗 / 列表 / 长度与目标校验 / 删除（只影响自己）", async () => {
  const alice = await registerUser("专属阿离");
  const bob = await registerUser("专属鲍勃");
  const carol = await registerUser("专属卡罗");

  // 初始列表为空。
  const empty = await api("GET", "/api/me/poke-overrides", undefined, bob.token);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.overrides, []);

  // 保存：清洗（空白 / 前缀「的」）与全局后缀同一口径。
  const saved = await api(
    "PUT",
    `/api/me/poke-overrides/${alice.id}`,
    { suffix: "  的  小蛮腰 \n " },
    bob.token,
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.overrides, [{ peerUserId: alice.id, suffix: "小蛮腰" }]);

  // 两次写入可能落在同一毫秒，稍等 5ms 让 updated_at 有先后（列表按更新时间倒序）。
  await new Promise((resolve) => setTimeout(resolve, 5));

  // 列表回显 + 追加第二位好友（按更新时间倒序）。
  const savedCarol = await api(
    "PUT",
    `/api/me/poke-overrides/${carol.id}`,
    { suffix: "小脸蛋" },
    bob.token,
  );
  assert.equal(savedCarol.status, 200);
  const list = await api("GET", "/api/me/poke-overrides", undefined, bob.token);
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.overrides, [
    { peerUserId: carol.id, suffix: "小脸蛋" },
    { peerUserId: alice.id, suffix: "小蛮腰" },
  ]);

  // 别人（alice）的列表不受影响。
  const aliceList = await api("GET", "/api/me/poke-overrides", undefined, alice.token);
  assert.deepEqual(aliceList.data.overrides, []);

  // 长度上限与全局口径一致。
  const tooLong = await api(
    "PUT",
    `/api/me/poke-overrides/${alice.id}`,
    { suffix: "字".repeat(POKE_SUFFIX_MAX + 1) },
    bob.token,
  );
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.data.error, `拍一拍内容最多 ${POKE_SUFFIX_MAX} 个字`);

  // 类型不对 400。
  const wrongType = await api(
    "PUT",
    `/api/me/poke-overrides/${alice.id}`,
    { suffix: 123 },
    bob.token,
  );
  assert.equal(wrongType.status, 400);
  assert.equal(wrongType.data.error, "拍一拍内容格式不正确");

  // 目标校验：自己 / 不存在的人 / AI 助手都 400（这些都不能被拍）。
  for (const badPeer of [bob.id, `u_${randomUUID()}`]) {
    const bad = await api(
      "PUT",
      `/api/me/poke-overrides/${badPeer}`,
      { suffix: "小脑袋" },
      bob.token,
    );
    assert.equal(bad.status, 400, `badPeer=${badPeer}`);
    assert.equal(bad.data.error, POKE_OVERRIDE_PEER_MESSAGE);
  }
  const aiConversationId = getOrCreateAiAssistantConversation(app.db, bob.id);
  const aiPeer = getPeer(app.db, aiConversationId, bob.id);
  const aiBad = await api(
    "PUT",
    `/api/me/poke-overrides/${aiPeer.id}`,
    { suffix: "小脑袋" },
    bob.token,
  );
  assert.equal(aiBad.status, 400);
  assert.equal(aiBad.data.error, POKE_OVERRIDE_PEER_MESSAGE);

  // 删除：传空字符串，列表回到剩余项。
  const cleared = await api(
    "PUT",
    `/api/me/poke-overrides/${alice.id}`,
    { suffix: "" },
    bob.token,
  );
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.data.overrides, [
    { peerUserId: carol.id, suffix: "小脸蛋" },
  ]);
});

test("14. 文案解析顺序：好友专属 > 全局后缀 > 默认；快照不随后续修改变化（单聊 + 群聊 + 拍自己）", async () => {
  const alice = await registerUser("顺序阿离");
  const bob = await registerUser("顺序鲍勃");
  const carol = await registerUser("顺序卡罗");

  // B 设全局「小脑袋」+ 给 A 专属「小蛮腰」。
  const setGlobal = await api("PATCH", "/api/me/poke-suffix", { suffix: "小脑袋" }, bob.token);
  assert.equal(setGlobal.status, 200);
  const setOverride = await api(
    "PUT",
    `/api/me/poke-overrides/${alice.id}`,
    { suffix: "小蛮腰" },
    bob.token,
  );
  assert.equal(setOverride.status, 200, JSON.stringify(setOverride.data));

  // 单聊：A 拍 B → 专属优先；C 拍 B → 全局。
  const ab = await openDirect(alice, bob);
  const cb = await openDirect(carol, bob);
  // 冷却按 sender 全局 2 秒：后面的直调统一用递增注入时钟，互不撞 429。
  let clock = Date.now() + POKE_COOLDOWN_MS;
  const nextNow = () => (clock += POKE_COOLDOWN_MS);
  const aPokesB = await pokeOk(alice, ab);
  const aContent = parsePokeMessageContent(aPokesB.content)!;
  assert.equal(aContent.toSuffix, "小蛮腰");
  const cPokesB = sendPoke(app.db, cb, carol.id, null, nextNow());
  const cContent = parsePokeMessageContent(cPokesB.content)!;
  assert.equal(cContent.toSuffix, "小脑袋");

  // 群聊：同一对好友在群里也走专属；别人拍 B 走全局；B 拍自己走全局（没有自己对自己专属）。
  const groupId = await createGroup(alice, "专属顺序群", [bob, carol]);
  const groupAB = sendPoke(app.db, groupId, alice.id, bob.id, nextNow());
  assert.equal(parsePokeMessageContent(groupAB.content)?.toSuffix, "小蛮腰");
  const groupCB = sendPoke(app.db, groupId, carol.id, bob.id, nextNow());
  assert.equal(parsePokeMessageContent(groupCB.content)?.toSuffix, "小脑袋");
  const selfPoke = sendPoke(app.db, groupId, bob.id, bob.id, nextNow());
  assert.equal(parsePokeMessageContent(selfPoke.content)?.toSuffix, "小脑袋");

  // 快照：改专属后历史那条不跟着变，新拍一条用新文案。
  const changed = await api(
    "PUT",
    `/api/me/poke-overrides/${alice.id}`,
    { suffix: "小鼻尖" },
    bob.token,
  );
  assert.equal(changed.status, 200);
  const history = await api(
    "GET",
    `/api/conversations/${encodeURIComponent(ab)}/messages?limit=50`,
    undefined,
    bob.token,
  );
  const stored = (history.data.messages as Message[]).find((item) => item.id === aPokesB.id);
  assert.ok(stored);
  assert.equal(parsePokeMessageContent(stored.content)?.toSuffix, "小蛮腰");
  const newer = sendPoke(app.db, ab, alice.id, null, nextNow());
  assert.equal(parsePokeMessageContent(newer.content)?.toSuffix, "小鼻尖");

  // 删除专属：回落到全局「小脑袋」。
  const deleted = await api(
    "PUT",
    `/api/me/poke-overrides/${alice.id}`,
    { suffix: "" },
    bob.token,
  );
  assert.equal(deleted.status, 200);
  const afterDelete = sendPoke(app.db, ab, alice.id, null, nextNow());
  assert.equal(parsePokeMessageContent(afterDelete.content)?.toSuffix, "小脑袋");

  // 全局也恢复默认：回到无后缀文案（老消息没有 toSuffix 时渲染不炸的口径不变）。
  const resetGlobal = await api("PATCH", "/api/me/poke-suffix", { suffix: "" }, bob.token);
  assert.equal(resetGlobal.status, 200);
  const plain = sendPoke(app.db, ab, alice.id, null, nextNow());
  const plainContent = parsePokeMessageContent(plain.content)!;
  assert.equal(plainContent.toSuffix, undefined);
  assert.equal(
    formatPokeText(plainContent.fromName, plainContent.toName, plainContent.toSuffix),
    `“${alice.user.name}” 拍了拍 “${bob.user.name}”`,
  );
});
