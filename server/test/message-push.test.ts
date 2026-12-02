import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { generateVAPIDKeys } from "web-push";
import { WebSocket } from "ws";
import { AI_ASSISTANT_USER_ID } from "../../shared/aiUser.ts";
import { createApp } from "../src/http.ts";
import { createSystemMessage, listPushSubscriptions } from "../src/db.ts";
import {
  __flushPushForTests,
  __setPushTransportForTests,
  notifyMessagePush,
  savePushSubscription,
  type PushSubscriptionInput,
} from "../src/push.ts";
import type { Message, MessageType, User } from "../src/types.ts";

/**
 * 离线消息 Web Push 测试（CONTRACT §3.3）：
 * - 不访问外网：所有发送都通过 __setPushTransportForTests 换成假 transport；
 * - 不碰真实数据：临时目录 + 独立 DB + 独立 VAPID 配置文件；
 * - 走真实 HTTP / WebSocket 链路（发消息 → realtime.broadcastMessage → 推送旁路），
 *   只有推送末端的网络发送被替换掉。
 */

const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-message-push-test-"));

/** 测试用 VAPID 密钥（进程内固定）；PUSH_CONFIG_FILE 指到临时目录，不写共享 .data。 */
const envKeys = generateVAPIDKeys();
process.env.PUSH_CONFIG_FILE = path.join(tmp, "push.json");
process.env.VAPID_PUBLIC_KEY = envKeys.publicKey;
process.env.VAPID_PRIVATE_KEY = envKeys.privateKey;
process.env.VAPID_SUBJECT = "mailto:message-push-test@paopao.local";

const TEST_PASSWORD = "message-push-123";

let app: ReturnType<typeof createApp>;
let base = "";
let phoneSeq = 0;
const sockets: WebSocket[] = [];

type TestUser = { id: string; phone: string; token: string; user: User };
type ApiResult = { status: number; data: any };

type Delivered = {
  endpoint: string;
  payload: Record<string, any>;
  ttl: number;
};

/** 假 transport 收到的推送；每个用例前清空。 */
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

/** 推送服务返回 404/410：模拟浏览器已经注销了订阅。 */
function pushServiceError(statusCode: number): Error {
  return Object.assign(new Error(`push service ${statusCode}`), { statusCode });
}

/**
 * 假订阅：p256dh 用真实 P-256 公钥（服务端校验收订阅时会校验格式），
 * endpoint 只在本机断言里出现，不会真的请求。
 */
function fakeSubscription(): PushSubscriptionInput {
  const userKey = generateVAPIDKeys();
  return {
    endpoint: `https://push.example.test/msg/${randomBytes(8).toString("hex")}`,
    keys: {
      p256dh: userKey.publicKey,
      auth: randomBytes(16).toString("base64url"),
    },
  };
}

/** 直接写 DB 加订阅：推送链路只关心订阅数据，不走 HTTP 减少无关噪音。 */
function subscribe(user: TestUser): PushSubscriptionInput {
  const subscription = fakeSubscription();
  savePushSubscription(app.db, user.id, subscription);
  return subscription;
}

/* ────────────────────────── HTTP / WS 工具 ────────────────────────── */

async function api(
  method: "GET" | "POST" | "PATCH",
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
  const phone = `1371000${String(phoneSeq).padStart(4, "0")}`;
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
  type?: MessageType,
): Promise<Message> {
  const result = await api(
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content, ...(type ? { type } : {}) },
    sender.token,
  );
  assert.equal(result.status, 200, `发送消息失败：${JSON.stringify(result.data)}`);
  return result.data.message as Message;
}

async function setConversationSettings(
  user: TestUser,
  conversationId: string,
  body: Record<string, unknown>,
): Promise<void> {
  const result = await api(
    "PATCH",
    `/api/conversations/${encodeURIComponent(conversationId)}/settings`,
    body,
    user.token,
  );
  assert.equal(result.status, 200, `保存会话设置失败：${JSON.stringify(result.data)}`);
}

async function blockUser(user: TestUser, targetId: string): Promise<void> {
  const result = await api("POST", "/api/blocks", { userId: targetId }, user.token);
  assert.equal(result.status, 200, `拉黑失败：${JSON.stringify(result.data)}`);
}

async function connect(user: TestUser): Promise<WebSocket> {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${user.token}`);
  sockets.push(ws);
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

function reportAway(ws: WebSocket, away: boolean): void {
  ws.send(JSON.stringify({ type: "presence:away", away }));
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

function fakeMessage(
  conversationId: string,
  senderId: string,
  type: MessageType,
  content: string,
): Message {
  return {
    id: `m_${randomUUID()}`,
    conversationId,
    seq: 1,
    senderId,
    type,
    content,
    createdAt: Date.now(),
  };
}

/* ────────────────────────── 生命周期 ────────────────────────── */

test.before(async () => {
  app = createApp({ dbPath: path.join(tmp, "message-push-test.db") });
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
  // 用例结束时把 fire-and-forget 的推送任务收干净，避免串到下一个用例。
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

test("离线收件人收到 1 条消息推送：payload / tag / url / TTL 符合契约", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);
  const bobSubscription = subscribe(bob);
  // 发送者自己也订阅了推送：不能给自己推（否则一条消息两种提醒）。
  subscribe(alice);

  await sendMessage(alice, conversationId, "在吗");
  await __flushPushForTests();

  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].endpoint, bobSubscription.endpoint);
  assert.equal(delivered[0].ttl, 3600);
  assert.deepEqual(delivered[0].payload, {
    kind: "message",
    title: "阿离",
    body: "在吗",
    conversationId,
    tag: `paopao-${conversationId}`,
    url: `/?c=${encodeURIComponent(conversationId)}`,
    silent: false,
  });
});

test("收件人在线且活跃（有非 away 连接）→ 不推送（页面内通知负责）", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);
  subscribe(bob);
  await connect(bob);
  assert.equal(app.realtime.isOnline(bob.id), true);
  assert.equal(app.realtime.isAway(bob.id), false);

  await sendMessage(alice, conversationId, "在线就不推");
  await __flushPushForTests();

  assert.equal(delivered.length, 0);
});

test("收件人在线但所有连接都 away（锁屏 / 切后台）→ 仍然推送", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);
  const bobSubscription = subscribe(bob);
  const ws = await connect(bob);

  // 锁屏 / 切后台 3 分钟后客户端上报 away:true。
  reportAway(ws, true);
  await waitUntil(() => app.realtime.isAway(bob.id), "bob 进入 away");
  await sendMessage(alice, conversationId, "锁屏时也要提醒");
  await __flushPushForTests();

  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].endpoint, bobSubscription.endpoint);
  assert.equal(delivered[0].payload.body, "锁屏时也要提醒");

  // 回到前台（away:false）后恢复「不推」，避免同一条消息重复提醒。
  reportAway(ws, false);
  await waitUntil(() => !app.realtime.isAway(bob.id), "bob 回到前台");
  await sendMessage(alice, conversationId, "回到前台就不推");
  await __flushPushForTests();
  assert.equal(delivered.length, 1);
});

test("免打扰会话不推送；特别关心 + 免打扰照推", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);
  subscribe(bob);

  await setConversationSettings(bob, conversationId, { muted: true });
  await sendMessage(alice, conversationId, "免打扰的消息");
  await __flushPushForTests();
  assert.equal(delivered.length, 0, "免打扰且非特别关心不应推送");

  await setConversationSettings(bob, conversationId, { muted: true, priority: true });
  await sendMessage(alice, conversationId, "特别关心的消息");
  await __flushPushForTests();
  assert.equal(delivered.length, 1, "特别关心应穿透免打扰");
  assert.equal(delivered[0].payload.body, "特别关心的消息");
});

test("群聊：推给其它离线成员、不推发送者，标题群名 / 副标题发送者", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const carol = await registerUser("卡罗");
  const groupId = await createGroup(alice, "周末小分队", [bob, carol]);
  const bobSubscription = subscribe(bob);
  const carolSubscription = subscribe(carol);
  const aliceSubscription = subscribe(alice);

  await sendMessage(alice, groupId, "周六爬山吗");
  await __flushPushForTests();

  assert.equal(delivered.length, 2);
  assert.deepEqual(
    delivered.map((item) => item.endpoint).sort(),
    [bobSubscription.endpoint, carolSubscription.endpoint].sort(),
  );
  assert.ok(
    delivered.every((item) => item.endpoint !== aliceSubscription.endpoint),
    "发送者不应收到自己的消息推送",
  );
  for (const item of delivered) {
    assert.equal(item.payload.kind, "message");
    assert.equal(item.payload.title, "周末小分队");
    assert.equal(item.payload.subtitle, "阿离");
    assert.equal(item.payload.body, "周六爬山吗");
    assert.equal(item.payload.conversationId, groupId);
    assert.equal(item.payload.tag, `paopao-${groupId}`);
    assert.equal(item.payload.url, `/?c=${encodeURIComponent(groupId)}`);
    assert.equal(item.ttl, 3600);
  }
});

test("AI 账号收件人不推送：即使残留了订阅数据也跳过", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  // 真实群聊不允许拉 AI 账号（createGroup 会拒绝），直接写成员行模拟异常 / 历史数据。
  const groupId = await createGroup(alice, "含 AI 的群", [bob]);
  app.db
    .prepare(
      `INSERT INTO conversation_members (conversation_id, user_id, last_read_seq, joined_at)
       VALUES (?, ?, 0, ?)`,
    )
    .run(groupId, AI_ASSISTANT_USER_ID, Date.now());
  const aiSubscription = fakeSubscription();
  savePushSubscription(app.db, AI_ASSISTANT_USER_ID, aiSubscription);
  const bobSubscription = subscribe(bob);

  await sendMessage(alice, groupId, "AI 也在群里");
  await __flushPushForTests();

  assert.deepEqual(
    delivered.map((item) => item.endpoint),
    [bobSubscription.endpoint],
    "AI 账号不应收到消息推送",
  );
});

test("收件人拉黑了发送者：群消息不推给拉黑者，其它成员照推", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const carol = await registerUser("卡罗");
  const groupId = await createGroup(alice, "拉黑测试群", [bob, carol]);
  const bobSubscription = subscribe(bob);
  const carolSubscription = subscribe(carol);
  await blockUser(bob, alice.id);

  await sendMessage(alice, groupId, "拉黑我的人别收到提醒");
  await __flushPushForTests();

  assert.equal(delivered.length, 1, "只有没拉黑发送者的成员收到推送");
  assert.equal(delivered[0].endpoint, carolSubscription.endpoint);
  assert.ok(delivered.every((item) => item.endpoint !== bobSubscription.endpoint));
});

test("system / call 类型不触发消息推送（来电已有专门推送）", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);
  subscribe(bob);

  // 系统消息：走 createSystemMessage 造一条真实数据，再走同一个广播入口。
  const systemMessage = createSystemMessage(app.db, conversationId, "阿离 创建了群聊");
  app.realtime.broadcastMessage(systemMessage);
  await __flushPushForTests();
  assert.equal(delivered.length, 0, "system 消息不应推送");

  const callMessage: Message = {
    id: `m_${randomUUID()}`,
    conversationId,
    seq: 99,
    senderId: alice.id,
    type: "call",
    content: JSON.stringify({ callType: "audio", status: "ended", duration: 8 }),
    createdAt: Date.now(),
  };
  app.realtime.broadcastMessage(callMessage);
  await __flushPushForTests();
  assert.equal(delivered.length, 0, "call 消息不应推送");
});

test("消息摘要：各类消息占位文案、140 字截断、免打扰底线在推送函数内也生效", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);
  subscribe(bob);

  const cases: Array<{ type: MessageType; content: string; body: string }> = [
    { type: "text", content: "  今晚   一起吃火锅吗  ", body: "今晚 一起吃火锅吗" },
    { type: "image", content: JSON.stringify({ mediaId: "media_x" }), body: "[图片]" },
    { type: "voice", content: JSON.stringify({ mediaId: "media_x" }), body: "[语音]" },
    { type: "sticker", content: JSON.stringify({ stickerId: "sticker_x" }), body: "[表情]" },
    {
      type: "file",
      content: JSON.stringify({ mediaId: "media_x", name: "方案.pdf" }),
      body: "[文件]方案.pdf",
    },
    { type: "poll", content: JSON.stringify({ pollId: "poll_x" }), body: "[投票]" },
    {
      type: "chat_record",
      content: JSON.stringify({ title: "阿离和鲍勃的聊天记录", sourceKind: "direct", entries: [] }),
      body: "[聊天记录]",
    },
    {
      type: "gift",
      content: JSON.stringify({
        giftId: "rose",
        giftName: "玫瑰",
        emoji: "🌹",
        price: 50,
        intimacy: 10,
        note: "",
        total: 10,
        level: 1,
        levelName: "初见",
        levelIcon: "",
      }),
      body: "[礼物]玫瑰",
    },
  ];
  for (const item of cases) {
    notifyMessagePush(app.db, {
      toUserId: bob.id,
      fromUser: alice.user,
      message: fakeMessage(conversationId, alice.id, item.type, item.content),
      muted: false,
      priority: false,
    });
    await __flushPushForTests();
  }
  assert.deepEqual(
    delivered.map((item) => item.payload.body),
    cases.map((item) => item.body),
  );

  // 超长文本截到 140 字符（含省略号）。
  notifyMessagePush(app.db, {
    toUserId: bob.id,
    fromUser: alice.user,
    message: fakeMessage(conversationId, alice.id, "text", "长".repeat(200)),
    muted: false,
    priority: false,
  });
  await __flushPushForTests();
  const longBody = String(delivered[delivered.length - 1].payload.body);
  assert.equal(Array.from(longBody).length, 140);
  assert.ok(longBody.endsWith("…"));

  // 推送函数自己的免打扰底线：muted 且非 priority 时直接不发。
  const beforeMuted = delivered.length;
  notifyMessagePush(app.db, {
    toUserId: bob.id,
    fromUser: alice.user,
    message: fakeMessage(conversationId, alice.id, "text", "免打扰不推"),
    muted: true,
    priority: false,
  });
  await __flushPushForTests();
  assert.equal(delivered.length, beforeMuted);
});

test("收件人没有推送订阅：静默跳过，消息主流程照常完成", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);

  const message = await sendMessage(alice, conversationId, "没有订阅也照常发");
  await __flushPushForTests();

  assert.ok(message.id);
  assert.equal(delivered.length, 0);
  // 消息照常落库、对方照常能拉到。
  const history = await api(
    "GET",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    undefined,
    bob.token,
  );
  assert.equal(history.status, 200);
  assert.ok(
    (history.data.messages as Message[]).some((item) => item.id === message.id),
    "消息应当正常写入并读回",
  );
});

test("推送发送失败只打日志：消息主流程正常、临时错误不删订阅", async () => {
  const alice = await registerUser("阿离");
  const bob = await registerUser("鲍勃");
  const conversationId = await openDirect(alice, bob);
  subscribe(bob);
  __setPushTransportForTests(async () => {
    throw new Error("network down");
  });

  const message = await sendMessage(alice, conversationId, "推送挂了消息也要到");
  await __flushPushForTests();

  assert.ok(message.id);
  assert.equal(listPushSubscriptions(app.db, bob.id).length, 1, "网络错误不应删订阅");
});

test("推送服务返回 404/410：消息推送链路仍会清理失效订阅", async () => {
  const alice = await registerUser("阿离");
  for (const statusCode of [404, 410]) {
    const bob = await registerUser(`鲍勃${statusCode}`);
    const conversationId = await openDirect(alice, bob);
    subscribe(bob);
    __setPushTransportForTests(async () => {
      throw pushServiceError(statusCode);
    });

    const message = await sendMessage(alice, conversationId, `${statusCode} 也要正常发`);
    await __flushPushForTests();

    assert.ok(message.id);
    assert.equal(
      listPushSubscriptions(app.db, bob.id).length,
      0,
      `${statusCode} 应当删除失效订阅`,
    );
  }
});
