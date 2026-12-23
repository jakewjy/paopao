import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { WebSocket } from "ws";
import { openDb, setConversationPinned } from "../src/db.ts";
import { AppError } from "../src/errors.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";
let dbPath = "";

const TEST_PASSWORD = "test-pass-123";

async function startApp(): Promise<void> {
  app = createApp({ dbPath });
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", resolve),
  );
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
}

async function stopApp(): Promise<void> {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
}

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

async function post(
  token: string,
  pathname: string,
  body: unknown,
): Promise<any> {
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

async function patchJson(
  token: string,
  pathname: string,
  body: unknown,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** bootstrap 里的会话列表（顺序由服务端 listConversations 决定）。 */
async function conversations(token: string): Promise<any[]> {
  const data = await get(token, "/api/bootstrap");
  return data.conversations;
}

function conversationOf(list: any[], conversationId: string): any {
  const found = list.find((item) => item.id === conversationId);
  assert.ok(found, `会话列表里应该有 ${conversationId}`);
  return found;
}

function ids(list: any[]): string[] {
  return list.map((item) => item.id as string);
}

/** 把某个会话里所有消息的时间改成固定值，让排序断言不受真实时钟影响。 */
function setMessageTimestamp(
  conversationId: string,
  createdAt: number,
): void {
  app.db
    .prepare("UPDATE messages SET created_at = ? WHERE conversation_id = ?")
    .run(createdAt, conversationId);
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

/** 一段时间内没收到指定事件才算通过（用来断言「没有推给别人」）。 */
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

async function connect(token: string): Promise<WebSocket> {
  const ws = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${encodeURIComponent(token)}`,
  );
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return ws;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-conversation-pin-"));
  dbPath = path.join(tmp, "test.db");
  await startApp();
});

test.after(async () => {
  await stopApp();
  rmSync(tmp, { recursive: true, force: true });
});

test("direct conversations can be pinned and unpinned per user", async () => {
  const a = await login("13700000201");
  const b = await login("13700000202");
  const created = await post(a.token, "/api/conversations", {
    phone: "13700000202",
  });
  const conversationId = created.conversation.id;
  assert.equal(created.conversation.pinned, false);

  // 置顶：返回的 conversation 带 pinned，自己的列表也更新。
  const pin = await patchJson(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { pinned: true },
  );
  assert.equal(pin.status, 200);
  assert.equal(pin.body.conversation.id, conversationId);
  assert.equal(pin.body.conversation.pinned, true);
  assert.equal(
    conversationOf(await conversations(a.token), conversationId).pinned,
    true,
  );

  // 只影响自己：对方的会话列表里仍然是未置顶。
  assert.equal(
    conversationOf(await conversations(b.token), conversationId).pinned,
    false,
  );

  // 取消置顶。
  const unpin = await patchJson(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { pinned: false },
  );
  assert.equal(unpin.status, 200);
  assert.equal(unpin.body.conversation.pinned, false);
  assert.equal(
    conversationOf(await conversations(a.token), conversationId).pinned,
    false,
  );

  // 置顶可以和免打扰 / 特别关心同一次提交，返回最新状态。
  const combined = await patchJson(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { pinned: true, muted: true, priority: true },
  );
  assert.equal(combined.status, 200);
  assert.equal(combined.body.conversation.pinned, true);
  assert.equal(combined.body.conversation.muted, true);
  assert.equal(combined.body.conversation.priority, true);

  // 非成员：HTTP 层沿用「会话不存在」语义（403 / 404 都算拒绝，避免泄露 id）；
  // db 层契约规定的是 403，直接调用 setConversationPinned 验证。
  const outsider = await login("13700000203");
  const forbidden = await patchJson(
    outsider.token,
    `/api/conversations/${conversationId}/settings`,
    { pinned: true },
  );
  assert.ok(
    forbidden.status === 403 || forbidden.status === 404,
    `expected 403/404, got ${forbidden.status}`,
  );
  assert.throws(
    () => setConversationPinned(app.db, conversationId, outsider.user.id, true),
    (error: unknown) => error instanceof AppError && error.status === 403,
  );

  // 会话不存在：404。
  const missing = await patchJson(
    a.token,
    "/api/conversations/c_not_exists/settings",
    { pinned: true },
  );
  assert.equal(missing.status, 404);
});

test("assistant conversation rejects pinning and empty bodies are rejected", async () => {
  const a = await login("13700000204");
  const list = await conversations(a.token);
  const assistant = list[0];
  assert.equal(assistant.kind, "assistant");
  assert.equal(assistant.pinned, false);

  // 文件传输助手固定第一，不允许置顶。
  const rejected = await patchJson(
    a.token,
    `/api/conversations/${assistant.id}/settings`,
    { pinned: true },
  );
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error, "文件传输助手固定在最上面，不用置顶");

  const after = await conversations(a.token);
  assert.equal(after[0].id, assistant.id);
  assert.equal(after[0].pinned, false);

  // 没有任何可保存的设置字段 → 400。
  const empty = await patchJson(
    a.token,
    `/api/conversations/${assistant.id}/settings`,
    {},
  );
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error, "没有需要保存的设置");

  // 只带 muteUntil 但没带 muted / pinned / priority，同样算空设置。
  const onlyUntil = await patchJson(
    a.token,
    `/api/conversations/${assistant.id}/settings`,
    { muteUntil: Date.now() + 60_000 },
  );
  assert.equal(onlyUntil.status, 400);
});

test("pinned conversations sort after the assistant and above normal ones", async () => {
  const a = await login("13700000210");
  const b = await login("13700000211");
  const c = await login("13700000212");
  const d = await login("13700000213");
  const e = await login("13700000214");

  const directA = await post(a.token, "/api/conversations", {
    phone: "13700000211",
  });
  const directB = await post(a.token, "/api/conversations", {
    phone: "13700000212",
  });
  const directC = await post(a.token, "/api/conversations", {
    phone: "13700000213",
  });
  // 没有消息的会话：排序时按最后一条消息时间 0 处理。
  const directE = await post(a.token, "/api/conversations", {
    phone: "13700000214",
  });
  const group = await post(a.token, "/api/groups", {
    name: "置顶排序测试群",
    memberIds: [b.user.id, c.user.id],
  });

  const convA = directA.conversation.id;
  const convB = directB.conversation.id;
  const convC = directC.conversation.id;
  const convE = directE.conversation.id;
  const convD = group.conversation.id;

  const stamp = Date.now() - 10 * 60 * 1000;
  await post(a.token, `/api/conversations/${convA}/messages`, { content: "A" });
  await post(a.token, `/api/conversations/${convB}/messages`, { content: "B" });
  await post(a.token, `/api/conversations/${convC}/messages`, { content: "C" });
  await post(a.token, `/api/conversations/${convD}/messages`, { content: "D" });
  setMessageTimestamp(convA, stamp + 1_000);
  setMessageTimestamp(convB, stamp + 3_000);
  setMessageTimestamp(convC, stamp + 2_000);
  setMessageTimestamp(convD, stamp + 500);

  const pinA = await patchJson(
    a.token,
    `/api/conversations/${convA}/settings`,
    { pinned: true },
  );
  assert.equal(pinA.status, 200);
  const pinB = await patchJson(
    a.token,
    `/api/conversations/${convB}/settings`,
    { pinned: true },
  );
  assert.equal(pinB.status, 200);

  const list = await conversations(a.token);
  const assistantId = list[0].id;
  assert.equal(list[0].kind, "assistant", "助手永远第一");
  assert.equal(conversationOf(list, assistantId).pinned, false);
  // 助手 → 置顶组（B 3000 → A 1000）→ 普通组（C 2000 → D 500 → E 无消息）。
  assert.deepEqual(ids(list), [assistantId, convB, convA, convC, convD, convE]);
  assert.equal(conversationOf(list, convB).pinned, true);
  assert.equal(conversationOf(list, convA).pinned, true);
  assert.equal(conversationOf(list, convC).pinned, false);
  assert.equal(conversationOf(list, convD).pinned, false);
  assert.equal(conversationOf(list, convE).lastMessage, null);

  // 取消 A 的置顶后回到普通组，按最后一条消息时间插在 C 之后、D 之前。
  const unpinA = await patchJson(
    a.token,
    `/api/conversations/${convA}/settings`,
    { pinned: false },
  );
  assert.equal(unpinA.status, 200);
  const after = await conversations(a.token);
  assert.deepEqual(ids(after), [
    assistantId,
    convB,
    convC,
    convA,
    convD,
    convE,
  ]);
});

test("pinning a group only changes my own list", async () => {
  const a = await login("13700000220");
  const b = await login("13700000221");
  const c = await login("13700000222");
  const group = await post(a.token, "/api/groups", {
    name: "置顶个人设置群",
    memberIds: [b.user.id, c.user.id],
  });
  const groupId = group.conversation.id;
  assert.equal(group.conversation.pinned, false);

  const beforeB = ids(await conversations(b.token));
  assert.equal(conversationOf(await conversations(b.token), groupId).pinned, false);

  const pin = await patchJson(
    a.token,
    `/api/conversations/${groupId}/settings`,
    { pinned: true },
  );
  assert.equal(pin.status, 200);
  assert.equal(pin.body.conversation.kind, "group");
  assert.equal(pin.body.conversation.pinned, true);
  assert.equal(
    conversationOf(await conversations(a.token), groupId).pinned,
    true,
  );

  // 群成员完全无感：pinned 不变，列表顺序也不变。
  const afterB = await conversations(b.token);
  const afterC = await conversations(c.token);
  assert.equal(conversationOf(afterB, groupId).pinned, false);
  assert.equal(conversationOf(afterC, groupId).pinned, false);
  assert.deepEqual(ids(afterB), beforeB);
});

test("pin changes are pushed only to the user's own devices", async () => {
  const a = await login("13700000230");
  const b = await login("13700000231");
  const created = await post(a.token, "/api/conversations", {
    phone: "13700000231",
  });
  const conversationId = created.conversation.id;

  const wsA1 = await connect(a.token);
  const wsA2 = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    const a1Updated = waitFor(wsA1, "conversation:updated");
    const a2Updated = waitFor(wsA2, "conversation:updated");
    const bSilent = expectNoEvent(wsB, "conversation:updated");
    const response = await patchJson(
      a.token,
      `/api/conversations/${conversationId}/settings`,
      { pinned: true },
    );
    assert.equal(response.status, 200);
    // 同一账号的两个窗口都要收到；对方一个都不该收到。
    await Promise.all([a1Updated, a2Updated, bSilent]);
  } finally {
    wsA1.close();
    wsA2.close();
    wsB.close();
  }
});

test("pin state survives a server restart", async () => {
  const a = await login("13700000240");
  const b = await login("13700000241");
  const created = await post(a.token, "/api/conversations", {
    phone: "13700000241",
  });
  const conversationId = created.conversation.id;
  assert.equal(
    conversationOf(await conversations(b.token), conversationId).pinned,
    false,
  );
  const pinned = await patchJson(
    a.token,
    `/api/conversations/${conversationId}/settings`,
    { pinned: true },
  );
  assert.equal(pinned.status, 200);

  await stopApp();
  await startApp();

  // 重启后重新登录（token 重新签发），置顶状态还在。
  const again = await login("13700000240");
  const list = await conversations(again.token);
  assert.equal(conversationOf(list, conversationId).pinned, true);
  assert.equal(list[0].kind, "assistant");

  // 重启后取消置顶同样落库。
  const unpin = await patchJson(
    again.token,
    `/api/conversations/${conversationId}/settings`,
    { pinned: false },
  );
  assert.equal(unpin.status, 200);
  assert.equal(
    conversationOf(await conversations(again.token), conversationId).pinned,
    false,
  );

  // 重启不会把置顶状态串到对方身上。
  const bAgain = await login("13700000241");
  assert.equal(
    conversationOf(await conversations(bAgain.token), conversationId).pinned,
    false,
  );
});

test("new and legacy databases both get the pinned column", () => {
  // 新库：建表定义里就有 pinned，默认 0、非空。
  const freshPath = path.join(tmp, "fresh-pin.db");
  const fresh = openDb(freshPath);
  try {
    const cols = fresh
      .prepare("PRAGMA table_info(conversation_members)")
      .all() as any[];
    const pinned = cols.find((col) => col.name === "pinned");
    assert.ok(pinned, "新库的 conversation_members 应该有 pinned 列");
    assert.equal(Number(pinned.dflt_value), 0);
    assert.equal(Number(pinned.notnull), 1);
    assert.ok(
      cols.some((col) => col.name === "marked_unread"),
      "新库的 conversation_members 应该有 marked_unread 列",
    );
  } finally {
    fresh.close();
  }

  // 老库：建表时还没有 pinned，openDb 迁移区要自动补齐，存量成员行按未置顶处理。
  const legacyPath = path.join(tmp, "legacy-pin.db");
  const legacy = new DatabaseSync(legacyPath);
  legacy.exec(`
    CREATE TABLE conversation_members (
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_read_seq INTEGER NOT NULL DEFAULT 0,
      role TEXT NOT NULL DEFAULT 'member',
      muted INTEGER NOT NULL DEFAULT 0,
      muted_until INTEGER,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    );
  `);
  legacy
    .prepare(
      `INSERT INTO conversation_members
       (conversation_id, user_id, last_read_seq, role, muted, joined_at)
       VALUES (?, ?, 0, 'member', 0, ?)`,
    )
    .run("c_legacy", "u_legacy", 1);
  legacy.close();

  const migrated = openDb(legacyPath);
  try {
    const cols = migrated
      .prepare("PRAGMA table_info(conversation_members)")
      .all() as any[];
    assert.ok(
      cols.some((col) => col.name === "pinned"),
      "老库的 conversation_members 应该自动补出 pinned 列",
    );
    assert.ok(
      cols.some((col) => col.name === "marked_unread"),
      "老库的 conversation_members 应该自动补出 marked_unread 列",
    );
    const row = migrated
      .prepare(
        "SELECT pinned, marked_unread FROM conversation_members WHERE conversation_id = 'c_legacy'",
      )
      .get() as any;
    assert.equal(Number(row.pinned), 0, "存量成员行默认未置顶");
    assert.equal(Number(row.marked_unread), 0, "存量成员行默认不是标为未读");
  } finally {
    migrated.close();
  }
});
