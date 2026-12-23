import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";

async function login(phone: string): Promise<{ token: string; user: any }> {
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
    return registered.json() as Promise<{ token: string; user: any }>;
  }
  if (response.status === 403) {
    const passwordLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password: TEST_PASSWORD }),
    });
    assert.equal(passwordLogin.status, 200);
    return passwordLogin.json() as Promise<{ token: string; user: any }>;
  }
  assert.equal(response.status, 200);
  return response.json() as Promise<{ token: string; user: any }>;
}

async function get(token: string, pathname: string): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

async function post(token: string, pathname: string, body: unknown): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return response.json();
}

async function patch(
  token: string,
  pathname: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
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

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-conversation-settings-"));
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

test("direct and group conversations can be muted per member", async () => {
  const a = await login("13700000101");
  const b = await login("13700000102");
  const c = await login("13700000103");
  const direct = await post(a.token, "/api/conversations", { phone: "13700000102" });
  const conversationId = direct.conversation.id;
  assert.equal(direct.conversation.muted, false);

  // 打开免打扰：只有自己生效，对方看到的仍然是正常提醒。
  const muted = await patch(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { muted: true },
  );
  assert.equal(muted.status, 200);
  const mutedBody = (await muted.json()) as any;
  assert.equal(mutedBody.conversation.muted, true);
  assert.equal(mutedBody.conversation.muteUntil, undefined);

  // 会话列表第一条固定是「文件传输助手」，这里按 id 找目标会话。
  const aBootstrap = await get(a.token, "/api/bootstrap");
  assert.equal(
    aBootstrap.conversations.find((item: any) => item.id === conversationId)
      .muted,
    true,
  );
  const bBootstrap = await get(b.token, "/api/bootstrap");
  assert.equal(
    bBootstrap.conversations.find((item: any) => item.id === conversationId)
      .muted,
    false,
  );

  // 免打扰不吞消息：未读数照常累计，客户端只是改用小红点显示。
  await post(b.token, `/api/conversations/${conversationId}/messages`, {
    content: "在吗",
  });
  const afterMessage = await get(a.token, "/api/bootstrap");
  assert.equal(
    afterMessage.conversations.find((item: any) => item.id === conversationId)
      .unreadCount,
    1,
  );

  // 限时免打扰返回结束时间；过期时间会被拒绝。
  const until = Date.now() + 60 * 60 * 1000;
  const timed = await patch(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { muted: true, muteUntil: until },
  );
  assert.equal(timed.status, 200);
  const timedBody = (await timed.json()) as any;
  assert.equal(timedBody.conversation.muted, true);
  assert.equal(timedBody.conversation.muteUntil, Math.floor(until));

  const past = await patch(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { muted: true, muteUntil: Date.now() - 1000 },
  );
  assert.equal(past.status, 400);

  // 关闭免打扰。
  const off = await patch(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { muted: false },
  );
  assert.equal(off.status, 200);
  assert.equal(((await off.json()) as any).conversation.muted, false);

  // 不是会话成员不能改这个会话的设置；接口统一按“会话不存在”处理，避免泄露会话 id。
  const outsider = await login("13700000104");
  const forbidden = await patch(
    outsider.token,
    `/api/conversations/${conversationId}/settings`,
    { muted: true },
  );
  assert.ok(
    forbidden.status === 403 || forbidden.status === 404,
    `expected 403/404, got ${forbidden.status}`,
  );

  // 群聊同理：每个人的免打扰状态互相独立。
  const group = await post(a.token, "/api/groups", {
    name: "免打扰测试群",
    memberIds: [b.user.id, c.user.id],
  });
  const groupId = group.conversation.id;
  const groupMuted = await patch(
    b.token,
    `/api/conversations/${groupId}/settings`,
    { muted: true },
  );
  assert.equal(groupMuted.status, 200);
  assert.equal(((await groupMuted.json()) as any).conversation.muted, true);
  const groupA = await get(a.token, "/api/bootstrap");
  const groupB = await get(b.token, "/api/bootstrap");
  assert.equal(
    groupA.conversations.find((item: any) => item.id === groupId).muted,
    false,
  );
  assert.equal(
    groupB.conversations.find((item: any) => item.id === groupId).muted,
    true,
  );
});

test("mute changes are pushed to the user's other devices", async () => {
  const a = await login("13700000105");
  const b = await login("13700000106");
  const direct = await post(a.token, "/api/conversations", {
    phone: "13700000106",
  });
  const conversationId = direct.conversation.id;
  const ws = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${encodeURIComponent(a.token)}`,
  );
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const updated = waitFor(ws, "conversation:updated");
  const response = await patch(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { muted: true, muteUntil: Date.now() + 8 * 60 * 60 * 1000 },
  );
  assert.equal(response.status, 200);
  await updated;
  ws.close();
});

function connect(token: string): Promise<WebSocket> {
  const ws = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${encodeURIComponent(token)}`,
  );
  return new Promise<WebSocket>((resolve, reject) => {
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function expectNoEvent(
  ws: WebSocket,
  type: string,
  timeout = 500,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      resolve();
    }, timeout);
    const handler = (raw: WebSocket.RawData) => {
      const event = JSON.parse(raw.toString());
      if (event.type === type) {
        clearTimeout(timer);
        ws.off("message", handler);
        reject(new Error(`unexpected ${type}`));
      }
    };
    ws.on("message", handler);
  });
}

test("mark unread sets one badge without rewinding the read watermark", async () => {
  const a = await login("13700000110");
  const b = await login("13700000111");
  const created = await post(a.token, "/api/conversations", {
    phone: "13700000111",
  });
  const conversationId = created.conversation.id;
  const sent = await post(b.token, `/api/conversations/${conversationId}/messages`, {
    content: "稍后看",
  });
  const seq = Number(sent.message.seq);

  // 先正常读掉：阅读水位到最新一条，未读清零。
  await post(a.token, `/api/conversations/${conversationId}/read`, { seq });
  let list = await get(a.token, "/api/bootstrap");
  let conversation = list.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(conversation.unreadCount, 0);
  assert.equal(conversation.markedUnread, false);
  assert.equal(conversation.lastReadSeq, seq);

  // 标为未读：只补 1 个未读显示，不倒退 lastReadSeq，也不影响对方的列表。
  const marked = await post(
    a.token,
    `/api/conversations/${conversationId}/unread`,
    {},
  );
  assert.equal(marked.conversation.unreadCount, 1);
  assert.equal(marked.conversation.markedUnread, true);
  assert.equal(marked.conversation.lastReadSeq, seq);
  const peerList = await get(b.token, "/api/bootstrap");
  const peerConversation = peerList.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(peerConversation.unreadCount, 0);
  assert.equal(peerConversation.markedUnread, false);

  // 再次打开后清掉标记。
  await post(a.token, `/api/conversations/${conversationId}/read`, { seq });
  list = await get(a.token, "/api/bootstrap");
  conversation = list.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(conversation.unreadCount, 0);
  assert.equal(conversation.markedUnread, false);
});

test("mark unread is pushed to the same user's other windows, not the peer", async () => {
  const a = await login("13700000120");
  const b = await login("13700000121");
  const created = await post(a.token, "/api/conversations", {
    phone: "13700000121",
  });
  const conversationId = created.conversation.id;
  await post(b.token, `/api/conversations/${conversationId}/messages`, {
    content: "等等我细看",
  });
  const a1 = await connect(a.token);
  const a2 = await connect(a.token);
  const peer = await connect(b.token);
  try {
    const first = waitFor(a1, "conversation:unread");
    const second = waitFor(a2, "conversation:unread");
    const peerSilent = expectNoEvent(peer, "conversation:unread");
    await post(a.token, `/api/conversations/${conversationId}/unread`, {});
    await Promise.all([first, second, peerSilent]);
  } finally {
    a1.close();
    a2.close();
    peer.close();
  }
});

test("file transfer assistant cannot be marked unread", async () => {
  const a = await login("13700000130");
  const list = await get(a.token, "/api/bootstrap");
  const assistant = list.conversations.find(
    (item: any) => item.kind === "assistant",
  );
  const response = await fetch(
    `${base}/api/conversations/${assistant.id}/unread`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(response.status, 400);
});
