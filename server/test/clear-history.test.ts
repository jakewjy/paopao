import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

/**
 * 「清空聊天记录」服务端契约测试（对应 .cache/clear-history-contract.md 第 2 节）。
 *
 * 语义：只清操作者自己的视图——消息本身保留，其他成员的聊天记录 / 未读 / 已读回执
 * 完全不变；清空之后的新消息（seq > clearedSeq）照常可见、照常搜索。
 * 这里用独立临时库 + 真实 HTTP / WebSocket，覆盖水位过滤、列表预览、未读、
 * 搜索、翻页、幂等、404/403、多端广播、bootstrap 和对方视角不受影响。
 */

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";

type Account = { token: string; user: any };

/** 独立手机号段，避免和演示种子账号、其他测试文件互相影响。 */
const PHONES = {
  a: "13800009001",
  b: "13800009002",
  outsider: "13800009006",
  searchA: "13800009004",
  searchB: "13800009005",
  deviceA: "13800009007",
  deviceB: "13800009008",
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 复用 conversation-settings.test.ts 的登录写法：验证码 → 注册 → 密码登录。 */
async function login(phone: string): Promise<Account> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (response.status === 404) {
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone,
        name: `测试 ${phone.slice(-4)}`,
        password: TEST_PASSWORD,
      }),
    });
    assert.equal(registered.status, 200);
    return registered.json() as Promise<Account>;
  }
  if (response.status === 403) {
    const passwordLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password: TEST_PASSWORD }),
    });
    assert.equal(passwordLogin.status, 200);
    return passwordLogin.json() as Promise<Account>;
  }
  assert.equal(response.status, 200);
  return response.json() as Promise<Account>;
}

async function api(
  token: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${base}${pathname}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function getJson(token: string, pathname: string): Promise<any> {
  const response = await api(token, "GET", pathname);
  assert.equal(
    response.status,
    200,
    `GET ${pathname} 期望 200，实际 ${response.status}：${await response.clone().text()}`,
  );
  return response.json();
}

async function postJson(
  token: string,
  pathname: string,
  body?: unknown,
): Promise<any> {
  const response = await api(token, "POST", pathname, body ?? {});
  assert.equal(
    response.status,
    200,
    `POST ${pathname} 期望 200，实际 ${response.status}：${await response.clone().text()}`,
  );
  return response.json();
}

async function openDirect(token: string, phone: string): Promise<string> {
  const body = await postJson(token, "/api/conversations", { phone });
  return body.conversation.id;
}

async function send(
  token: string,
  conversationId: string,
  content: string,
): Promise<any> {
  const body = await postJson(
    token,
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content },
  );
  return body.message;
}

/** 清空聊天记录：返回 { cleared, clearedSeq, conversation }。 */
async function clearHistory(
  token: string,
  conversationId: string,
): Promise<any> {
  return postJson(
    token,
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/clear`,
    {},
  );
}

async function listMessages(
  token: string,
  conversationId: string,
  query = "",
): Promise<any> {
  return getJson(
    token,
    `/api/conversations/${encodeURIComponent(conversationId)}/messages${query}`,
  );
}

async function searchHits(token: string, keyword: string): Promise<any[]> {
  const body = await getJson(
    token,
    `/api/search/messages?q=${encodeURIComponent(keyword)}`,
  );
  return body.hits as any[];
}

/** 会话列表里找指定会话；找不到直接断言失败，顺手把错误信息说清楚。 */
function findConversation(conversations: any[], conversationId: string): any {
  const found = conversations.find((item) => item.id === conversationId);
  assert.ok(found, `会话列表里缺少 ${conversationId}`);
  return found;
}

function waitFor(ws: WebSocket, type: string, timeout = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      reject(new Error(`timeout waiting for ${type}`));
    }, timeout);
    const handler = (raw: WebSocket.RawData) => {
      const event = JSON.parse(raw.toString());
      if (event.type === type) {
        clearTimeout(timer);
        ws.off("message", handler);
        resolve(event);
      }
    };
    ws.on("message", handler);
  });
}

async function openSocket(token: string): Promise<WebSocket> {
  const ws = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${encodeURIComponent(token)}`,
  );
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return ws;
}

/** 收集一个连接上收到的所有事件，用来断言「没收到」。 */
function recordEvents(ws: WebSocket): any[] {
  const events: any[] = [];
  ws.on("message", (raw: WebSocket.RawData) => {
    try {
      events.push(JSON.parse(raw.toString()));
    } catch {
      // 非 JSON 帧忽略。
    }
  });
  return events;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-clear-history-"));
  app = createApp({ dbPath: path.join(tmp, "test.db") });
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", resolve),
  );
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

let accountA: Account;
let accountB: Account;
/** 双人单聊：后面多个用例按顺序复用，模拟真实会话不断有新消息。 */
let directId = "";
/** 主会话当前已清空到的 seq 水位，跨用例跟踪。 */
let mainClearedSeq = 0;

test("1. 清空后本人看不到消息（cleared/clearedSeq 正确），对方仍能看到全部", async () => {
  accountA = await login(PHONES.a);
  accountB = await login(PHONES.b);
  directId = await openDirect(accountA.token, PHONES.b);

  const m1 = await send(accountA.token, directId, "你好，第一条");
  const m2 = await send(accountA.token, directId, "你好，第二条");
  const m3 = await send(accountB.token, directId, "在吗，第一条");
  const m4 = await send(accountB.token, directId, "在吗，第二条");
  const maxSeq = m4.seq;

  const before = await listMessages(accountA.token, directId);
  assert.deepEqual(
    before.messages.map((item: any) => item.seq),
    [m1.seq, m2.seq, m3.seq, m4.seq],
  );
  assert.equal(before.hasMore, false);

  const result = await clearHistory(accountA.token, directId);
  assert.equal(result.cleared, 4, "cleared 应该是全部 4 条消息");
  assert.equal(result.clearedSeq, maxSeq);
  assert.equal(result.conversation.id, directId);
  assert.equal(result.conversation.clearedSeq, maxSeq);
  assert.equal(result.conversation.lastMessage, null);
  assert.equal(result.conversation.unreadCount, 0);

  // 本人：聊天页空态，不能被 before 游标翻出旧消息。
  const aAfter = await listMessages(accountA.token, directId);
  assert.deepEqual(aAfter.messages, []);
  assert.equal(aAfter.hasMore, false);

  // 对方：一条不少，顺序不变。
  const bAfter = await listMessages(accountB.token, directId);
  assert.deepEqual(
    bAfter.messages.map((item: any) => item.id),
    [m1.id, m2.id, m3.id, m4.id],
  );
  assert.equal(bAfter.hasMore, false);

  mainClearedSeq = maxSeq;
});

test("2. 本人 summary 预览清空、未读清零、clearedSeq 正确；对方 summary 不变", async () => {
  const aList = await getJson(accountA.token, "/api/conversations");
  const aConversation = findConversation(aList.conversations, directId);
  assert.equal(aConversation.clearedSeq, mainClearedSeq);
  assert.equal(aConversation.lastMessage, null);
  assert.equal(aConversation.unreadCount, 0);
  assert.equal(aConversation.lastReadSeq, mainClearedSeq);

  const bList = await getJson(accountB.token, "/api/conversations");
  const bConversation = findConversation(bList.conversations, directId);
  assert.equal(bConversation.clearedSeq, 0);
  assert.ok(bConversation.lastMessage, "对方的预览不能被清空");
  assert.equal(bConversation.lastMessage.content, "在吗，第二条");
  // 对方没读过 A 的两条消息：未读数保持 2，清空不影响。
  assert.equal(bConversation.unreadCount, 2);
  assert.equal(bConversation.lastReadSeq, 0);
});

test("3. 清空后新消息照常收到，向前翻页不返回已清空消息且 hasMore=false", async () => {
  const fresh = await send(accountB.token, directId, "清空后的新消息");
  assert.ok(fresh.seq > mainClearedSeq);

  const page = await listMessages(accountA.token, directId);
  assert.deepEqual(
    page.messages.map((item: any) => item.id),
    [fresh.id],
  );
  assert.equal(page.hasMore, false);

  // before 往前翻页：比新消息更早的都在水位以下，返回空且没有更多。
  const earlier = await listMessages(
    accountA.token,
    directId,
    `?before=${fresh.seq}`,
  );
  assert.deepEqual(earlier.messages, []);
  assert.equal(earlier.hasMore, false);

  // 断线重连补拉同样不能把已清空的消息补回来。
  const replay = await listMessages(
    accountA.token,
    directId,
    "?after_seq=0",
  );
  assert.deepEqual(
    replay.messages.map((item: any) => item.id),
    [fresh.id],
  );

  // 预览跟着新消息走：清空不是拉黑，新消息仍然更新列表预览。
  const aList = await getJson(accountA.token, "/api/conversations");
  const aConversation = findConversation(aList.conversations, directId);
  assert.equal(aConversation.lastMessage.id, fresh.id);
});

test("4. 搜索：清空者不再命中被清空的消息，对方仍命中", async () => {
  const searchA = await login(PHONES.searchA);
  const searchB = await login(PHONES.searchB);
  const searchDirectId = await openDirect(searchA.token, PHONES.searchB);
  const keyword = `清空搜索关键词-${Date.now()}`;
  await send(searchA.token, searchDirectId, keyword);

  const beforeA = await searchHits(searchA.token, keyword);
  assert.equal(beforeA.length, 1);
  assert.equal(beforeA[0].conversationId, searchDirectId);
  const beforeB = await searchHits(searchB.token, keyword);
  assert.equal(beforeB.length, 1);

  const result = await clearHistory(searchA.token, searchDirectId);
  assert.equal(result.cleared, 1);

  assert.deepEqual(await searchHits(searchA.token, keyword), []);
  const afterB = await searchHits(searchB.token, keyword);
  assert.equal(afterB.length, 1);
  assert.equal(afterB[0].message.content, keyword);

  // 清空之后的新消息仍然可以被搜索命中。
  await send(searchB.token, searchDirectId, keyword);
  const afterNew = await searchHits(searchA.token, keyword);
  assert.equal(afterNew.length, 1);
  assert.equal(afterNew[0].conversationId, searchDirectId);
});

test("5. 幂等：没有新消息再清空 cleared=0、水位不变；有新消息只计新增条数", async () => {
  // 用例 3 之后有一条未清空的新消息：这次清空只应统计 1 条。
  const first = await clearHistory(accountA.token, directId);
  assert.equal(first.cleared, 1);
  assert.equal(first.clearedSeq, mainClearedSeq + 1);
  mainClearedSeq = first.clearedSeq;

  // 没有新消息时再点一次：200、cleared=0、水位不变。
  const repeat = await clearHistory(accountA.token, directId);
  assert.equal(repeat.cleared, 0);
  assert.equal(repeat.clearedSeq, mainClearedSeq);
  assert.equal(repeat.conversation.clearedSeq, mainClearedSeq);

  // 对方继续发两条：二次清空只统计新增的 2 条。
  const n1 = await send(accountB.token, directId, "新增-1");
  const n2 = await send(accountB.token, directId, "新增-2");
  assert.equal(n2.seq, n1.seq + 1);
  const second = await clearHistory(accountA.token, directId);
  assert.equal(second.cleared, 2);
  assert.equal(second.clearedSeq, n2.seq);
  mainClearedSeq = second.clearedSeq;

  const page = await listMessages(accountA.token, directId);
  assert.deepEqual(page.messages, []);
  assert.equal(page.hasMore, false);
});

test("6. 会话不存在 404、非成员 403", async () => {
  const missing = await api(
    accountA.token,
    "POST",
    "/api/conversations/c_not_exists/messages/clear",
    {},
  );
  assert.equal(missing.status, 404);

  const outsider = await login(PHONES.outsider);
  const forbidden = await api(
    outsider.token,
    "POST",
    `/api/conversations/${encodeURIComponent(directId)}/messages/clear`,
    {},
  );
  assert.equal(forbidden.status, 403);
});

test("8. 清空后 bootstrap 反映水位：clearedSeq / lastMessage / unreadCount 正确", async () => {
  // 顺序说明：先跑 6（鉴权），再跑 8/9，最后跑 7（WebSocket 独立账号），用例编号跟契约对齐。
  const bootstrap = await getJson(accountA.token, "/api/bootstrap");
  const conversation = findConversation(bootstrap.conversations, directId);
  assert.equal(conversation.clearedSeq, mainClearedSeq);
  assert.equal(conversation.lastMessage, null);
  assert.equal(conversation.unreadCount, 0);

  // 三种会话 summary 都带 clearedSeq：文件传输助手（assistant）默认 0。
  const assistant = bootstrap.conversations.find(
    (item: any) => item.kind === "assistant",
  );
  assert.ok(assistant, "bootstrap 里应该有文件传输助手会话");
  assert.equal(assistant.clearedSeq, 0);
});

test("9. 清空不影响对方的未读与已读回执", async () => {
  // A 发两条，B 全部已读到 seq 9；随后 A 再发一条，制造 B 的 1 条未读。
  const readA = await send(accountA.token, directId, "已读回执-1");
  await send(accountA.token, directId, "已读回执-2");
  const readBody = await postJson(
    accountB.token,
    `/api/conversations/${encodeURIComponent(directId)}/read`,
    { seq: readA.seq + 1 },
  );
  assert.equal(readBody.seq, readA.seq + 1);

  const unreadMessage = await send(accountA.token, directId, "对方未读-1");

  const bBeforeList = await getJson(accountB.token, "/api/conversations");
  const bBefore = findConversation(bBeforeList.conversations, directId);
  assert.equal(bBefore.unreadCount, 1);
  assert.equal(bBefore.lastReadSeq, readBody.seq);
  assert.equal(bBefore.lastMessage.id, unreadMessage.id);

  const result = await clearHistory(accountA.token, directId);
  assert.equal(result.cleared, 3, "A 清掉自己发的三条");
  assert.equal(result.clearedSeq, unreadMessage.seq);
  mainClearedSeq = result.clearedSeq;

  // A：未读清零、预览清空。A/B 这里只是普通单聊（没有绑定关系），按已读回执的
  // 隐私契约服务端不下发 peerReadSeq；对方自己的 lastReadSeq 不受清空影响（下一段断言）。
  const aList = await getJson(accountA.token, "/api/conversations");
  const aConversation = findConversation(aList.conversations, directId);
  assert.equal(aConversation.unreadCount, 0);
  assert.equal(aConversation.lastMessage, null);
  assert.equal(aConversation.clearedSeq, mainClearedSeq);
  assert.equal(aConversation.peerReadSeq, 0);

  // B：未读、已读回执、预览、水位全部不变。
  const bAfterList = await getJson(accountB.token, "/api/conversations");
  const bAfter = findConversation(bAfterList.conversations, directId);
  assert.equal(bAfter.unreadCount, 1);
  assert.equal(bAfter.lastReadSeq, readBody.seq);
  assert.equal(bAfter.clearedSeq, 0);
  assert.equal(bAfter.lastMessage.id, unreadMessage.id);
});

test("10. 群聊同样支持清空：不退出群聊，其他成员视图不受影响", async () => {
  const group = await postJson(accountA.token, "/api/groups", {
    name: "清空群聊测试",
    memberIds: [accountB.user.id],
  });
  const groupId = group.conversation.id;
  // 建群本身会写一条系统消息，所以下面用「总消息数」而不是硬编码 3 条。
  const g1 = await send(accountA.token, groupId, "群消息-1");
  const g2 = await send(accountB.token, groupId, "群消息-2");
  const g3 = await send(accountA.token, groupId, "群消息-3");
  const maxSeq = g3.seq;

  const before = await listMessages(accountA.token, groupId);
  const total = before.messages.length;
  assert.ok(total >= 3, `群聊里至少有 3 条普通消息，实际 ${total}`);
  assert.equal(before.messages.at(-1).id, g3.id);
  assert.equal(before.hasMore, false);

  const result = await clearHistory(accountA.token, groupId);
  assert.equal(result.cleared, total, "系统消息也要一起清掉");
  assert.equal(result.clearedSeq, maxSeq);
  assert.equal(result.conversation.kind, "group");
  assert.equal(result.conversation.clearedSeq, maxSeq);
  assert.equal(result.conversation.memberCount, 2);

  const aAfter = await listMessages(accountA.token, groupId);
  assert.deepEqual(aAfter.messages, []);
  assert.equal(aAfter.hasMore, false);

  const bAfter = await listMessages(accountB.token, groupId);
  assert.equal(bAfter.messages.length, total);
  assert.equal(bAfter.messages.at(-1).id, g3.id);
  assert.ok(
    bAfter.messages.some((item: any) => item.id === g1.id),
    "对方仍能看到群里的全部消息",
  );

  // 会话还在列表里（不退出群聊），只是 A 的预览清空。
  const aList = await getJson(accountA.token, "/api/conversations");
  const aGroup = findConversation(aList.conversations, groupId);
  assert.equal(aGroup.clearedSeq, maxSeq);
  assert.equal(aGroup.lastMessage, null);
  const bList = await getJson(accountB.token, "/api/conversations");
  const bGroup = findConversation(bList.conversations, groupId);
  assert.equal(bGroup.clearedSeq, 0);
  assert.equal(bGroup.lastMessage.id, g3.id);
});

test("7. 多端广播：本人的其他连接收到 conversation:updated，对方收不到", async () => {
  const deviceA = await login(PHONES.deviceA);
  const deviceB = await login(PHONES.deviceB);
  const conversationId = await openDirect(deviceA.token, PHONES.deviceB);
  await send(deviceA.token, conversationId, "设备同步-1");
  await send(deviceB.token, conversationId, "设备同步-2");

  const wsA1 = await openSocket(deviceA.token);
  const wsA2 = await openSocket(deviceA.token);
  const wsB = await openSocket(deviceB.token);
  try {
    const bEvents = recordEvents(wsB);
    const updatedA1 = waitFor(wsA1, "conversation:updated");
    const updatedA2 = waitFor(wsA2, "conversation:updated");

    const result = await clearHistory(deviceA.token, conversationId);
    assert.equal(result.cleared, 2);

    // 同账号的两条连接都收到刷新事件（另一台设备靠 clearedSeq 变化同步清空）。
    assert.equal((await updatedA1).type, "conversation:updated");
    assert.equal((await updatedA2).type, "conversation:updated");

    // 对方连接不该收到这个事件。
    await sleep(300);
    assert.equal(
      bEvents.filter((event) => event.type === "conversation:updated").length,
      0,
    );
  } finally {
    wsA1.close();
    wsA2.close();
    wsB.close();
  }
});
