import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

/**
 * 微信式单向拉黑的契约测试。
 *
 * 拉黑方向定义：blocks 表 (user_id=拉黑者, blocked_id=被拉黑者)。
 *  - blockedByMe：我拉黑了对方 → 我仍可以发消息 / 转发 / 通话 / 回应；
 *  - blockedByPeer：对方拉黑了我 → 我不能发消息 / 转发 / 编辑 / 回应 / 通话；
 *  - 双方会话保留、历史可读可搜；拉黑仍然自动解绑关系（关系解绑另有测试覆盖）；
 *  - 朋友圈 / 附近 / 关系绑定继续用 isBlockedBetween 双向隐藏；群聊不受影响。
 *
 * 独立临时 DB + 真实 HTTP / WebSocket，不碰 .data 和 8787/8788。
 */

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "block-oneway-pass-123";

/* ────────────────────────── 通用请求工具 ────────────────────────── */

type Result = { status: number; data: any };

async function api(
  token: string | null,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<Result> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

const get = (token: string, pathname: string) => api(token, "GET", pathname);
const post = (token: string, pathname: string, body: unknown = {}) =>
  api(token, "POST", pathname, body);
const patch = (token: string, pathname: string, body: unknown = {}) =>
  api(token, "PATCH", pathname, body);
const del = (token: string, pathname: string) =>
  api(token, "DELETE", pathname, undefined);

let phoneSeq = 0;
function nextPhone(): string {
  phoneSeq += 1;
  return `1966${String(phoneSeq).padStart(7, "0")}`;
}

type Account = { token: string; id: string; name: string; phone: string };

async function newAccount(name: string): Promise<Account> {
  const phone = nextPhone();
  const result = await api(null, "POST", "/api/auth/register", {
    phone,
    name: `${name}${phone.slice(-4)}`,
    password: TEST_PASSWORD,
  });
  assert.equal(result.status, 200, `register ${phone}: ${JSON.stringify(result.data)}`);
  return {
    token: result.data.token,
    id: result.data.user.id,
    name: result.data.user.name,
    phone,
  };
}

/** 用手机号建（或复用）单聊，返回会话 summary。 */
async function directConversation(token: string, peerPhone: string): Promise<any> {
  const result = await post(token, "/api/conversations", { phone: peerPhone });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.conversation;
}

async function sendText(token: string, conversationId: string, content: string): Promise<any> {
  const result = await post(
    token,
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content },
  );
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.message;
}

async function getMessages(token: string, conversationId: string): Promise<any[]> {
  const result = await get(
    token,
    `/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`,
  );
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.messages;
}

async function bootstrap(token: string): Promise<any> {
  const result = await get(token, "/api/bootstrap");
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

async function block(token: string, targetId: string): Promise<void> {
  const result = await post(token, "/api/blocks", { userId: targetId });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}

async function unblock(token: string, targetId: string): Promise<void> {
  const result = await del(token, `/api/blocks/${encodeURIComponent(targetId)}`);
  assert.equal(result.status, 200, JSON.stringify(result.data));
}

async function searchHits(token: string, query: string): Promise<any[]> {
  const result = await get(
    token,
    `/api/search/messages?q=${encodeURIComponent(query)}`,
  );
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.hits;
}

async function createGroup(token: string, name: string, memberIds: string[]): Promise<any> {
  const result = await post(token, "/api/groups", { name, memberIds });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.conversation;
}

async function forward(
  token: string,
  sourceConversationId: string,
  messageIds: string[],
  targetConversationIds: string[],
): Promise<Result> {
  return post(
    token,
    `/api/conversations/${encodeURIComponent(sourceConversationId)}/messages/forward`,
    { messageIds, targetConversationIds },
  );
}

async function forwardRecord(
  token: string,
  sourceConversationId: string,
  messageIds: string[],
  targetConversationIds: string[],
): Promise<Result> {
  return post(
    token,
    `/api/conversations/${encodeURIComponent(sourceConversationId)}/messages/forward-record`,
    { messageIds, targetConversationIds },
  );
}

/* ────────────────────────── WebSocket 工具 ────────────────────────── */

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

type Waiter = {
  type: string;
  resolve: (event: any) => void;
  timer: NodeJS.Timeout;
};

/**
 * 测试用 WS 客户端：记录所有事件；断言「没收到某个事件」时用它检查 `all`，
 * 断言「收到某个事件」时用 waitFor（先查已到达的缓冲，再挂等待）。
 */
class TestClient {
  readonly ws: WebSocket;
  readonly all: any[] = [];
  private readonly pending: any[] = [];
  private readonly waiters: Waiter[] = [];

  constructor(token: string) {
    this.ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${token}`);
    this.ws.on("message", (raw) => {
      let event: any;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      this.all.push(event);
      const index = this.waiters.findIndex((waiter) => waiter.type === event.type);
      if (index === -1) {
        this.pending.push(event);
        return;
      }
      const [waiter] = this.waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(event);
    });
    this.ws.on("error", (error) => {
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.resolve({ type: "error", message: String(error) });
      }
    });
  }

  send(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  waitFor(type: string, timeout = 4_000): Promise<any> {
    const index = this.pending.findIndex((event) => event.type === type);
    if (index !== -1) return Promise.resolve(this.pending.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { type, resolve, timer: undefined as never };
      waiter.timer = setTimeout(() => {
        const position = this.waiters.indexOf(waiter);
        if (position !== -1) this.waiters.splice(position, 1);
        reject(
          new Error(
            `等待 ${type} 超时；已收到：${this.all.map((event) => event.type).join(", ") || "（空）"}`,
          ),
        );
      }, timeout);
      this.waiters.push(waiter);
    });
  }

  eventsOfType(type: string): any[] {
    return this.all.filter((event) => event.type === type);
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      this.ws.once("close", () => resolve());
      this.ws.close();
    });
  }
}

async function connect(token: string): Promise<TestClient> {
  const client = new TestClient(token);
  await client.waitFor("ready");
  return client;
}

async function closeClients(...clients: TestClient[]): Promise<void> {
  await Promise.all(clients.map((client) => client.close()));
  await sleep(50);
}

/* ────────────────────────── 生命周期 ────────────────────────── */

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-blocks-"));
  app = createApp({ dbPath: path.join(tmp, "test.db"), mediaDir: path.join(tmp, "media") });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

/* ══════════════════ 1. 单向发送 ══════════════════ */

test("单向发送：A 拉黑 B 后 A→B 仍 200，B→A 403，解除后恢复", async () => {
  const a = await newAccount("单向甲");
  const b = await newAccount("单向乙");
  const conversation = await directConversation(a.token, b.phone);
  const conversationId = conversation.id;

  await block(a.token, b.id);

  // 拉黑方照常发，被拉黑方能读到。
  const fromA = await sendText(a.token, conversationId, "拉黑后甲还能发");
  const bMessages = await getMessages(b.token, conversationId);
  assert.ok(
    bMessages.some((message: any) => message.id === fromA.id),
    "被拉黑方应该能读到拉黑方发来的消息",
  );

  // 被拉黑方发送被拒，文案固定。
  const fromB = await api(
    b.token,
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content: "乙也想发" },
  );
  assert.equal(fromB.status, 403);
  assert.equal(fromB.data.error, "对方已将你拉黑，消息无法发送");

  // 解除后双向恢复。
  await unblock(a.token, b.id);
  const restored = await sendText(b.token, conversationId, "解除后乙能发");
  assert.equal(restored.senderId, b.id);
});

/* ══════════════════ 2. 会话列表与方向字段 ══════════════════ */

test("会话列表：双方会话都保留，summary 按方向带 blockedByMe / blockedByPeer", async () => {
  const a = await newAccount("列表甲");
  const b = await newAccount("列表乙");
  const conversation = await directConversation(a.token, b.phone);
  const conversationId = conversation.id;
  await sendText(b.token, conversationId, "列表里的历史消息");

  await block(a.token, b.id);

  const aData = await bootstrap(a.token);
  const summaryA = aData.conversations.find((item: any) => item.id === conversationId);
  assert.ok(summaryA, "拉黑方的会话不能消失");
  assert.equal(summaryA.blockedByMe, true);
  assert.equal(summaryA.blockedByPeer, undefined);
  assert.equal(summaryA.kind, "direct");
  assert.equal(summaryA.lastMessage.content, "列表里的历史消息");

  const bData = await bootstrap(b.token);
  const summaryB = bData.conversations.find((item: any) => item.id === conversationId);
  assert.ok(summaryB, "被拉黑方的会话不能消失");
  assert.equal(summaryB.blockedByPeer, true);
  assert.equal(summaryB.blockedByMe, undefined);

  // GET /api/conversations 与 bootstrap 同源，也保留会话。
  const list = await get(a.token, "/api/conversations");
  assert.equal(list.status, 200);
  assert.ok(list.data.conversations.some((item: any) => item.id === conversationId));
});

/* ══════════════════ 3. 读取与搜索 ══════════════════ */

test("读取与搜索：拉黑后双方 GET messages 都 200，搜索仍能命中", async () => {
  const a = await newAccount("搜索甲");
  const b = await newAccount("搜索乙");
  const conversation = await directConversation(a.token, b.phone);
  const conversationId = conversation.id;
  const seeded = await sendText(b.token, conversationId, "单向拉黑搜索暗号北极星");

  await block(a.token, b.id);

  for (const token of [a.token, b.token]) {
    const messages = await getMessages(token, conversationId);
    assert.ok(
      messages.some((message: any) => message.id === seeded.id),
      "拉黑后双方都应该能读到历史消息",
    );
    const hits = await searchHits(token, "单向拉黑搜索暗号");
    assert.ok(
      hits.some((hit: any) => hit.message.id === seeded.id),
      "拉黑后双方都应该能搜到聊天记录",
    );
    const hit = hits.find((item: any) => item.message.id === seeded.id);
    assert.equal(hit.conversationId, conversationId);
  }
});

/* ══════════════════ 4. 双向互相拉黑 ══════════════════ */

test("双向互相拉黑：两边发送都 403，summary 同时带两个方向字段", async () => {
  const a = await newAccount("互黑甲");
  const b = await newAccount("互黑乙");
  const conversation = await directConversation(a.token, b.phone);
  const conversationId = conversation.id;

  await block(a.token, b.id);
  await block(b.token, a.id);

  const fromA = await api(
    a.token,
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content: "甲也被拦" },
  );
  assert.equal(fromA.status, 403);
  assert.equal(fromA.data.error, "对方已将你拉黑，消息无法发送");

  const fromB = await api(
    b.token,
    "POST",
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content: "乙也被拦" },
  );
  assert.equal(fromB.status, 403);
  assert.equal(fromB.data.error, "对方已将你拉黑，消息无法发送");

  for (const token of [a.token, b.token]) {
    const data = await bootstrap(token);
    const summary = data.conversations.find((item: any) => item.id === conversationId);
    assert.ok(summary);
    assert.equal(summary.blockedByMe, true);
    assert.equal(summary.blockedByPeer, true);
  }
});

/* ══════════════════ 5. 转发 / 转聊天记录 ══════════════════ */

test("转发与聊天记录：拉黑方可转发，被拉黑方 403 且文案区分", async () => {
  const a = await newAccount("转发甲");
  const b = await newAccount("转发乙");
  const conversation = await directConversation(a.token, b.phone);
  const target = conversation.id;
  const group = await createGroup(a.token, "转发源群", [b.id]);
  const groupId = group.id;
  const groupMessageA = await sendText(a.token, groupId, "甲在群里说的话");
  const groupMessageB = await sendText(b.token, groupId, "乙在群里说的话");

  await block(a.token, b.id);

  // 拉黑方 A 转发到和 B 的单聊：允许。
  const forwardedByA = await forward(a.token, groupId, [groupMessageA.id], [target]);
  assert.equal(forwardedByA.status, 200, JSON.stringify(forwardedByA.data));
  assert.equal(forwardedByA.data.messages.length, 1);
  assert.equal(forwardedByA.data.messages[0].conversationId, target);

  // 被拉黑方 B 转发到和 A 的单聊：403，文案是转发专用文案。
  const forwardedByB = await forward(b.token, groupId, [groupMessageB.id], [target]);
  assert.equal(forwardedByB.status, 403, JSON.stringify(forwardedByB.data));
  assert.equal(forwardedByB.data.error, "对方已将你拉黑，无法转发给 TA");

  // 转聊天记录同样单向放行。
  const recordByA = await forwardRecord(
    a.token,
    groupId,
    [groupMessageA.id, groupMessageB.id],
    [target],
  );
  assert.equal(recordByA.status, 200, JSON.stringify(recordByA.data));
  assert.equal(recordByA.data.messages[0].type, "chat_record");

  const recordByB = await forwardRecord(b.token, groupId, [groupMessageB.id], [target]);
  assert.equal(recordByB.status, 403, JSON.stringify(recordByB.data));
  assert.equal(recordByB.data.error, "对方已将你拉黑，无法转发给 TA");
});

/* ══════════════════ 6. 表情回应与编辑 ══════════════════ */

test("表情回应与编辑：被拉黑者 403，拉黑方照常", async () => {
  const a = await newAccount("回应甲");
  const b = await newAccount("回应乙");
  const conversation = await directConversation(a.token, b.phone);
  const conversationId = conversation.id;
  const messageA = await sendText(a.token, conversationId, "甲发的一条消息");
  const messageB = await sendText(b.token, conversationId, "乙发的一条消息");

  await block(a.token, b.id);

  // 被拉黑者不能回应拉黑者的消息。
  const reactionByB = await post(
    b.token,
    `/api/messages/${encodeURIComponent(messageA.id)}/reactions`,
    { emoji: "👍" },
  );
  assert.equal(reactionByB.status, 403);
  assert.equal(reactionByB.data.error, "对方已将你拉黑，无法回应消息");

  // 拉黑者可以回应被拉黑者的旧消息。
  const reactionByA = await post(
    a.token,
    `/api/messages/${encodeURIComponent(messageB.id)}/reactions`,
    { emoji: "👍" },
  );
  assert.equal(reactionByA.status, 200, JSON.stringify(reactionByA.data));

  // 被拉黑者不能编辑自己的消息；撤回不在此列（见 recallMessage 测试）。
  const editByB = await patch(
    b.token,
    `/api/messages/${encodeURIComponent(messageB.id)}`,
    { content: "乙想改一下" },
  );
  assert.equal(editByB.status, 403);
  assert.equal(editByB.data.error, "对方已将你拉黑，无法编辑消息");

  // 拉黑者编辑自己的消息正常。
  const editByA = await patch(
    a.token,
    `/api/messages/${encodeURIComponent(messageA.id)}`,
    { content: "甲改了自己的消息" },
  );
  assert.equal(editByA.status, 200, JSON.stringify(editByA.data));
  assert.equal(editByA.data.message.content, "甲改了自己的消息");
});

/* ══════════════════ 7. typing 方向 ══════════════════ */

test("typing 方向：被拉黑者 typing 不推给拉黑者，拉黑者 typing 照常推给对方", async () => {
  const a = await newAccount("输入甲");
  const b = await newAccount("输入乙");
  const conversation = await directConversation(a.token, b.phone);
  const conversationId = conversation.id;
  await block(a.token, b.id);

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    wsB.send({ type: "typing", conversationId, isTyping: true });
    await sleep(400);
    assert.equal(
      wsA.eventsOfType("typing").filter((event) => event.userId === b.id).length,
      0,
      "被拉黑者的 typing 不应推给拉黑者",
    );

    wsA.send({ type: "typing", conversationId, isTyping: true });
    const typing = await wsB.waitFor("typing");
    assert.equal(typing.userId, a.id);
    assert.equal(typing.isTyping, true);

    // 解除拉黑后，乙的 typing 恢复推送。
    await unblock(a.token, b.id);
    wsB.send({ type: "typing", conversationId, isTyping: false });
    const restored = await wsA.waitFor("typing");
    assert.equal(restored.userId, b.id);
  } finally {
    await closeClients(wsA, wsB);
  }
});

/* ══════════════════ 8. 1:1 通话 ══════════════════ */

test("1:1 通话：被拉黑者邀请 403，拉黑者照常响铃", async () => {
  const a = await newAccount("通话甲");
  const b = await newAccount("通话乙");
  const conversation = await directConversation(a.token, b.phone);
  const conversationId = conversation.id;
  await block(a.token, b.id);

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    // 被拉黑者 B 呼叫拉黑者 A：error 事件，文案固定。
    wsB.send({ type: "call:invite", conversationId, callType: "audio" });
    const error = await wsB.waitFor("error");
    assert.equal(error.requestType, "call:invite");
    assert.equal(error.message, "对方已将你拉黑，无法发起通话");
    assert.equal(wsA.eventsOfType("call:incoming").length, 0, "A 不应看到来电");

    // 拉黑者 A 呼叫被拉黑者 B：正常响铃。
    wsA.send({ type: "call:invite", conversationId, callType: "audio" });
    const ringing = await wsA.waitFor("call:ringing");
    const incoming = await wsB.waitFor("call:incoming");
    assert.equal(incoming.callId, ringing.callId);
    assert.equal(incoming.fromUser.id, a.id);

    // 收尾，避免通话状态残留。
    wsA.send({ type: "call:end", callId: ringing.callId });
    await wsB.waitFor("call:ended");
  } finally {
    await closeClients(wsA, wsB);
  }
});

/* ══════════════════ 9. 群聊不受影响 ══════════════════ */

test("群聊不受影响：拉黑双方都能在同一个群里发消息，群 summary 不带方向字段", async () => {
  const a = await newAccount("群聊甲");
  const b = await newAccount("群聊乙");
  const group = await createGroup(a.token, "不受影响群", [b.id]);
  const groupId = group.id;

  await block(a.token, b.id);

  const fromA = await sendText(a.token, groupId, "群里甲照常发");
  const fromB = await sendText(b.token, groupId, "群里乙也照常发");
  const messages = await getMessages(b.token, groupId);
  const ids = messages.map((message: any) => message.id);
  assert.ok(ids.includes(fromA.id));
  assert.ok(ids.includes(fromB.id));

  for (const token of [a.token, b.token]) {
    const data = await bootstrap(token);
    const summary = data.conversations.find((item: any) => item.id === groupId);
    assert.ok(summary);
    assert.equal(summary.kind, "group");
    assert.equal(summary.blockedByMe, undefined);
    assert.equal(summary.blockedByPeer, undefined);
  }
});

/* ══════════════════ 10. 实时刷新 ══════════════════ */

test("实时：拉黑与解除拉黑都向双方广播 conversation:updated", async () => {
  const a = await newAccount("实时甲");
  const b = await newAccount("实时乙");
  await directConversation(a.token, b.phone);

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    await block(a.token, b.id);
    await Promise.all([wsA.waitFor("conversation:updated"), wsB.waitFor("conversation:updated")]);

    await unblock(a.token, b.id);
    await Promise.all([wsA.waitFor("conversation:updated"), wsB.waitFor("conversation:updated")]);
  } finally {
    await closeClients(wsA, wsB);
  }
});
