import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import {
  CHAT_RECORD_ENTRIES_MAX,
  parseChatRecordContent,
} from "../../shared/chatRecords.ts";

/**
 * 「转聊天记录」（合并转发）服务端契约测试。
 *
 * 对应契约 .cache/chat-record-contract.md：
 *  - 多选一段聊天 → 合并成一条 type="chat_record" 消息发给目标会话；
 *  - 记录里是转发那一刻的快照：发送者名字、类型、正文、时间；图片/语音/文件复制媒体；
 *  - 原消息之后被撤回/删除，记录照常可看；记录本身不能撤回、不能再次转成记录；
 *  - 越权（不在源会话 / 不在目标会话 / 拿别的会话的消息）全部拒绝。
 *
 * 独立临时 DB + 临时 mediaDir + 真实 HTTP / WebSocket，不碰 .data / 8787。
 */

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";
let mediaDir = "";

const TEST_PASSWORD = "chat-record-pass-123";
const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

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
const del = (token: string, pathname: string) =>
  api(token, "DELETE", pathname, undefined);

let phoneSeq = 0;
function nextPhone(): string {
  phoneSeq += 1;
  return `1977${String(phoneSeq).padStart(7, "0")}`;
}

type Account = { token: string; id: string; name: string; phone: string };

async function newAccount(name = "记录用户"): Promise<Account> {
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

/** 用手机号建（或复用）单聊，返回会话 id。 */
async function directConversation(token: string, peerPhone: string): Promise<string> {
  const result = await post(token, "/api/conversations", { phone: peerPhone });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.conversation.id;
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

async function uploadImage(token: string, conversationId: string): Promise<{ mediaId: string }> {
  const response = await fetch(
    `${base}/api/conversations/${encodeURIComponent(conversationId)}/media?name=record.png`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/png" },
      body: TEST_PNG,
    },
  );
  const text = await response.text();
  assert.equal(response.status, 200, `upload image: ${text}`);
  const data = JSON.parse(text) as { media: { id: string } };
  return { mediaId: data.media.id };
}

async function sendImage(
  token: string,
  conversationId: string,
  mediaId: string,
): Promise<any> {
  const result = await post(
    token,
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      type: "image",
      content: JSON.stringify({ mediaId, width: 1, height: 1 }),
    },
  );
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.message;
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

function parseRecord(message: any) {
  assert.equal(message.type, "chat_record", `期望 chat_record，实际 ${message.type}`);
  const content = parseChatRecordContent(message.content);
  assert.ok(content, `聊天记录 content 解析失败：${message.content}`);
  return content;
}

async function getMessages(token: string, conversationId: string): Promise<any[]> {
  const result = await get(
    token,
    `/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`,
  );
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.messages;
}

async function getConversationSummary(token: string, conversationId: string): Promise<any> {
  const result = await get(token, "/api/bootstrap");
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.conversations.find((item: any) => item.id === conversationId);
}

/* ────────────────────────── WebSocket 工具 ────────────────────────── */

function waitFor(ws: WebSocket, type: string, timeout = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      reject(new Error(`timeout waiting for ${type}`));
    }, timeout);
    const handler = (raw: WebSocket.RawData) => {
      let event: any;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (event.type !== type) return;
      clearTimeout(timer);
      ws.off("message", handler);
      resolve(event);
    };
    ws.on("message", handler);
  });
}

async function openSocket(token: string): Promise<WebSocket> {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${token}`);
  await waitFor(ws, "ready");
  return ws;
}

function closeSocket(ws: WebSocket): Promise<void> {
  return new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once("close", () => resolve());
    ws.close();
  });
}

/* ────────────────────────── 生命周期 ────────────────────────── */

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-chat-record-"));
  mediaDir = path.join(tmp, "media");
  app = createApp({ dbPath: path.join(tmp, "test.db"), mediaDir });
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

/* ══════════════════ 1. 单聊：快照内容、顺序、标题 ══════════════════ */

test("单聊转聊天记录：标题、发送者名字、每条时间、按发生顺序快照", async () => {
  const a = await newAccount("记录甲");
  const b = await newAccount("记录乙");
  const c = await newAccount("记录丙");
  const source = await directConversation(a.token, b.phone);
  const target = await directConversation(a.token, c.phone);

  const m1 = await sendText(a.token, source, "今天吃什么");
  const m2 = await sendText(b.token, source, "火锅？");
  const m3 = await sendText(a.token, source, "行，六点");

  // 故意乱序传入，服务端应按 seq 重新排成聊天顺序。
  const forwarded = await forwardRecord(
    a.token,
    source,
    [m3.id, m1.id, m2.id],
    [target],
  );
  assert.equal(forwarded.status, 200, JSON.stringify(forwarded.data));
  assert.equal(forwarded.data.messages.length, 1);
  const record = forwarded.data.messages[0];
  assert.equal(record.conversationId, target);
  assert.equal(record.senderId, a.id);
  assert.equal(record.type, "chat_record");

  const content = parseRecord(record);
  assert.equal(content.title, `${a.name}和${b.name}的聊天记录`);
  assert.equal(content.sourceKind, "direct");
  assert.deepEqual(
    content.entries.map((entry) => entry.content),
    ["今天吃什么", "火锅？", "行，六点"],
  );
  assert.deepEqual(
    content.entries.map((entry) => entry.senderId),
    [a.id, b.id, a.id],
  );
  assert.deepEqual(
    content.entries.map((entry) => entry.senderName),
    [a.name, b.name, a.name],
  );
  // 每条都带原始发送时间，且按时间升序（查看器靠它显示「谁、什么时候」）。
  const times = content.entries.map((entry) => entry.createdAt);
  assert.ok(times.every((time) => Number.isFinite(time) && time > 0));
  assert.deepEqual([...times].sort((x, y) => x - y), times);
  assert.deepEqual(
    content.entries.map((entry) => entry.createdAt),
    [m1.createdAt, m2.createdAt, m3.createdAt],
  );

  // 接收方 C 能读到这条记录；会话列表 lastMessage 也是它。
  const cMessages = await getMessages(c.token, target);
  assert.equal(cMessages.filter((message) => message.type === "chat_record").length, 1);
  const summary = await getConversationSummary(c.token, target);
  assert.equal(summary.lastMessage.type, "chat_record");

  // 不是目标会话成员的人看不到。
  const outsider = await newAccount("记录外人");
  const forbidden = await get(
    outsider.token,
    `/api/conversations/${encodeURIComponent(target)}/messages`,
  );
  assert.ok(
    forbidden.status === 403 || forbidden.status === 404,
    `非成员应被拒绝，实际 ${forbidden.status}`,
  );
});

/* ══════════════════ 2. 快照：原消息撤回后记录不变 ══════════════════ */

test("原消息撤回后，聊天记录里的内容仍然是快照", async () => {
  const a = await newAccount("快照甲");
  const b = await newAccount("快照乙");
  const c = await newAccount("快照丙");
  const source = await directConversation(a.token, b.phone);
  const target = await directConversation(a.token, c.phone);

  const m1 = await sendText(a.token, source, "这条要撤");
  const m2 = await sendText(b.token, source, "这条也撤");
  const forwarded = await forwardRecord(a.token, source, [m1.id, m2.id], [target]);
  assert.equal(forwarded.status, 200, JSON.stringify(forwarded.data));
  const recordId = forwarded.data.messages[0].id;

  // 5 分钟内撤回两条原消息。
  const recalled1 = await post(a.token, `/api/messages/${m1.id}/recall`);
  assert.equal(recalled1.status, 200, JSON.stringify(recalled1.data));
  const recalled2 = await post(b.token, `/api/messages/${m2.id}/recall`);
  assert.equal(recalled2.status, 200, JSON.stringify(recalled2.data));

  // 源会话里是撤回墓碑；目标会话里的记录快照不受影响。
  const sourceMessages = await getMessages(a.token, source);
  assert.ok(sourceMessages.every((message) => message.recalledAt));
  const targetMessages = await getMessages(c.token, target);
  const record = targetMessages.find((message) => message.id === recordId);
  assert.ok(record, "记录消息应该还在");
  const content = parseRecord(record);
  assert.deepEqual(
    content.entries.map((entry) => entry.content),
    ["这条要撤", "这条也撤"],
  );

  // 记录本身不能撤回（不是可撤回类型），避免「合并转发后再毁尸灭迹」。
  const recallRecord = await post(a.token, `/api/messages/${recordId}/recall`);
  assert.equal(recallRecord.status, 400);

  // 引用记录时，摘要显示「[聊天记录]」而不是 JSON。
  const cReply = await post(c.token, `/api/conversations/${target}/messages`, {
    content: "收到",
    replyToId: recordId,
  });
  assert.equal(cReply.status, 200, JSON.stringify(cReply.data));
  assert.equal(cReply.data.message.replyTo.preview, "[聊天记录]");
});

/* ══════════════════ 3. 媒体：复制一份，原消息撤回后副本仍在 ══════════════════ */

test("聊天记录里的图片复制一份：原消息撤回后记录里的图片仍可加载", async () => {
  const a = await newAccount("媒体甲");
  const b = await newAccount("媒体乙");
  const c = await newAccount("媒体丙");
  const source = await directConversation(a.token, b.phone);
  const target = await directConversation(a.token, c.phone);

  const uploaded = await uploadImage(a.token, source);
  const imageMessage = await sendImage(a.token, source, uploaded.mediaId);
  const textMessage = await sendText(b.token, source, "看这张");

  const forwarded = await forwardRecord(
    a.token,
    source,
    [textMessage.id, imageMessage.id],
    [target],
  );
  assert.equal(forwarded.status, 200, JSON.stringify(forwarded.data));
  const content = parseRecord(forwarded.data.messages[0]);
  assert.equal(content.entries.length, 2);
  const imageEntry = content.entries.find((entry) => entry.type === "image");
  assert.ok(imageEntry);
  const copied = JSON.parse(imageEntry.content) as { mediaId: string };
  assert.ok(copied.mediaId);
  assert.notEqual(copied.mediaId, uploaded.mediaId, "记录里的图片应该是复制的新媒体");

  // C 能下载复制出来的图片，内容一致。
  const downloaded = await fetch(`${base}/api/media/${copied.mediaId}`, {
    headers: { Authorization: `Bearer ${c.token}` },
  });
  assert.equal(downloaded.status, 200);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), TEST_PNG);

  // 原图撤回：原媒体 404，记录里的副本仍然 200。
  const recalled = await post(a.token, `/api/messages/${imageMessage.id}/recall`);
  assert.equal(recalled.status, 200, JSON.stringify(recalled.data));
  const originalGone = await fetch(`${base}/api/media/${uploaded.mediaId}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(originalGone.status, 404);
  const copyAlive = await fetch(`${base}/api/media/${copied.mediaId}`, {
    headers: { Authorization: `Bearer ${c.token}` },
  });
  assert.equal(copyAlive.status, 200, "原消息撤回不能连坐记录里的副本");
});

/* ══════════════════ 4. 群聊：标题用群名，发送者用各自名字 ══════════════════ */

test("群聊转聊天记录：标题是群名，条目保留每个成员的发送者", async () => {
  const a = await newAccount("群记录甲");
  const b = await newAccount("群记录乙");
  const c = await newAccount("群记录丙");
  await directConversation(a.token, b.phone);
  await directConversation(a.token, c.phone);
  const created = await post(a.token, "/api/groups", {
    name: "火锅小分队",
    memberIds: [b.id, c.id],
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const groupId = created.data.conversation.id;

  const m1 = await sendText(b.token, groupId, "周六吃火锅");
  const m2 = await sendText(c.token, groupId, "我带饮料");
  const target = await directConversation(a.token, c.phone);
  const forwarded = await forwardRecord(a.token, groupId, [m1.id, m2.id], [target]);
  assert.equal(forwarded.status, 200, JSON.stringify(forwarded.data));
  const content = parseRecord(forwarded.data.messages[0]);
  assert.equal(content.title, "火锅小分队的聊天记录");
  assert.equal(content.sourceKind, "group");
  assert.deepEqual(
    content.entries.map((entry) => [entry.senderName, entry.content]),
    [
      [b.name, "周六吃火锅"],
      [c.name, "我带饮料"],
    ],
  );
});

/* ══════════════════ 5. 参数校验与越权 ══════════════════ */

test("转聊天记录参数校验：空选择 / 撤回消息 / 不可转发类型 / 跨会话 / 非成员", async () => {
  const a = await newAccount("校验甲");
  const b = await newAccount("校验乙");
  const c = await newAccount("校验丙");
  const source = await directConversation(a.token, b.phone);
  const target = await directConversation(a.token, c.phone);
  const outsider = await newAccount("校验外人");
  const outsiderTarget = await directConversation(outsider.token, c.phone);

  const m1 = await sendText(a.token, source, "有效消息");
  const m2 = await sendText(a.token, source, "要撤回的消息");
  const recalled = await post(a.token, `/api/messages/${m2.id}/recall`);
  assert.equal(recalled.status, 200);

  // 没选消息。
  const empty = await forwardRecord(a.token, source, [], [target]);
  assert.equal(empty.status, 400);
  // 没选目标。
  const noTarget = await forwardRecord(a.token, source, [m1.id], []);
  assert.equal(noTarget.status, 400);
  // 撤回的消息不能转。
  const recalledTarget = await forwardRecord(a.token, source, [m2.id], [target]);
  assert.equal(recalledTarget.status, 400);
  // 跨会话的消息 id：404（这条消息不属于源会话）。
  const crossConversation = await directConversation(a.token, c.phone);
  const otherMessage = await sendText(a.token, crossConversation, "另一个会话");
  const cross = await forwardRecord(a.token, source, [otherMessage.id], [target]);
  assert.equal(cross.status, 404);
  // 不在源会话里（外人拿别人会话 id）。
  const noSource = await forwardRecord(outsider.token, source, [m1.id], [outsiderTarget]);
  assert.ok(
    noSource.status === 403 || noSource.status === 404,
    `非源会话成员应被拒绝，实际 ${noSource.status}`,
  );
  // 目标会话里有一个人不是成员（a 不在 b-c 会话里时不能发给它）。
  const bTarget = await directConversation(b.token, c.phone);
  const noTargetMember = await forwardRecord(a.token, source, [m1.id], [bTarget]);
  assert.ok(
    noTargetMember.status === 403 || noTargetMember.status === 404,
    `目标会话非成员应被拒绝，实际 ${noTargetMember.status}`,
  );
  // 最大条数：超过上限时按上限截断，不整单失败。
  const many: string[] = [];
  for (let index = 0; index < CHAT_RECORD_ENTRIES_MAX + 5; index += 1) {
    const message = await sendText(a.token, source, `批量消息 ${index}`);
    many.push(message.id);
  }
  const capped = await forwardRecord(a.token, source, many, [target]);
  assert.equal(capped.status, 200, JSON.stringify(capped.data));
  const cappedContent = parseRecord(capped.data.messages[0]);
  assert.equal(cappedContent.entries.length, CHAT_RECORD_ENTRIES_MAX);
});

/* ══════════════════ 6. WebSocket：目标会话成员实时收到记录 ══════════════════ */

test("转聊天记录后，目标会话成员的 WebSocket 立刻收到 chat_record 消息", async () => {
  const a = await newAccount("实时甲");
  const b = await newAccount("实时乙");
  const c = await newAccount("实时丙");
  const source = await directConversation(a.token, b.phone);
  const target = await directConversation(a.token, c.phone);
  const m1 = await sendText(a.token, source, "实时消息");

  const socket = await openSocket(c.token);
  try {
    const wait = waitFor(socket, "message:new", 5000);
    const forwarded = await forwardRecord(a.token, source, [m1.id], [target]);
    assert.equal(forwarded.status, 200, JSON.stringify(forwarded.data));
    const event = await wait;
    assert.equal(event.message.type, "chat_record");
    assert.equal(event.message.conversationId, target);
    assert.equal(event.message.id, forwarded.data.messages[0].id);
  } finally {
    await closeSocket(socket);
  }
});

/* ══════════════════ 7. 客户端不能伪造 chat_record ══════════════════ */

test("普通发消息接口不接受 chat_record 类型（防止伪造发送者快照）", async () => {
  const a = await newAccount("伪造甲");
  const b = await newAccount("伪造乙");
  const conversation = await directConversation(a.token, b.phone);
  const forgedContent = JSON.stringify({
    title: "伪造的聊天记录",
    sourceKind: "direct",
    entries: [
      {
        senderId: b.id,
        senderName: b.name,
        senderAvatarColor: "#112233",
        type: "text",
        content: "我从来没说过这句话",
        createdAt: Date.now(),
      },
    ],
  });
  const result = await post(a.token, `/api/conversations/${conversation}/messages`, {
    type: "chat_record",
    content: forgedContent,
  });
  assert.equal(result.status, 200);
  // HTTP 入口会把未知类型降级成普通文字：接收方看到的是原文，而不是一张「记录」卡片。
  assert.equal(result.data.message.type, "text");
  assert.equal(result.data.message.content, forgedContent);
});
