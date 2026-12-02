/**
 * 2026-11-11 第二轮综合审计的回归测试（server 侧修复）。
 *
 * 覆盖 7 组修复，每组都能在修复前稳定复现：
 * 1. 已读回执隐私闸门：普通单聊 / 关系关闭回执时，服务端不下发 peerReadSeq、
 *    也不把 conversation:read 广播给对方；自己的其它设备仍能同步。
 * 2. 图片 / 语音 / 文件转发：复制一份媒体再发（修复前必然 400），
 *    且原消息撤回后转发副本仍可下载。
 * 3. 注销账号后的群主交接：群主注销后，最早加入的成员接任，群仍可改名 / 加人。
 * 4. 账号存储配额：媒体 + 朋友圈 + 在途分片会话统一计数，单请求 / 朋友圈 / complete
 *    都要复核；连开多个大文件会话不能再放大配额。
 * 5. Web Push 退订只能退自己的订阅。
 * 6. 他人 User 序列化脱敏：会话 peer / 群成员 / 朋友圈作者 / 关系对象 / 附近的人打招呼
 *    不再携带手机号和「是否已设密码 / 是否管理员」；按号搜索保留手机号回显（调用者自己输入）。
 * 7. 静态文件：robots.txt / favicon.ico 正常返回；缺失的带扩展名文件 404，
 *    不再回退成 SPA 的 index.html。
 *
 * 全部用临时 DB + 临时 mediaDir + 随机测试手机号，不碰 .data / 8787。
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp, __setPushEndpointValidatorForTests } from "../src/http.ts";
import { listPushSubscriptions } from "../src/db.ts";
import { MAX_ACCOUNT_MEDIA_BYTES } from "../../shared/fileTransfer.ts";
// 离线测试：订阅夹具用不解析的假域名（push.example.com），跳过真实 DNS 校验。
__setPushEndpointValidatorForTests(async () => {});

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";
let mediaDir = "";
let staticDir = "";

const TEST_PASSWORD = "audit2-pass-123";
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
const patch = (token: string, pathname: string, body: unknown = {}) =>
  api(token, "PATCH", pathname, body);
const del = (token: string, pathname: string) =>
  api(token, "DELETE", pathname, undefined);

let phoneSeq = 0;
function nextPhone(): string {
  phoneSeq += 1;
  return `1994${String(phoneSeq).padStart(7, "0")}`;
}

type Account = { token: string; id: string; name: string; phone: string };

/** 注册一个全新账号（带密码，后续登录 / 注销都用它）。 */
async function newAccount(name = "审计用户"): Promise<Account> {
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
async function directConversation(
  token: string,
  peerPhone: string,
): Promise<string> {
  const result = await post(token, "/api/conversations", { phone: peerPhone });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.conversation.id;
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

/** 确认在窗口期内没有出现某类事件（用于断言「不应该下发」）。 */
function expectNoEvent(ws: WebSocket, type: string, ms = 700): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      resolve();
    }, ms);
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
      reject(new Error(`unexpected ${type}: ${JSON.stringify(event)}`));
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

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-audit2-"));
  staticDir = path.join(tmp, "static");
  mediaDir = path.join(tmp, "media");
  mkdirSync(path.join(staticDir, "assets"), { recursive: true });
  mkdirSync(mediaDir, { recursive: true });
  writeFileSync(path.join(staticDir, "index.html"), "<html>paopao</html>");
  writeFileSync(path.join(staticDir, "assets", "app.js"), "console.log('ok')");
  writeFileSync(path.join(staticDir, "robots.txt"), "User-agent: *\nAllow: /\n");
  writeFileSync(path.join(staticDir, "favicon.ico"), "fake-ico");

  app = createApp({
    dbPath: path.join(tmp, "test.db"),
    staticDir,
    mediaDir,
  });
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

/* ══════════════════ 1. 已读回执隐私闸门 ══════════════════ */

test("已读回执：只有生效关系开启回执时才下发给对方", async () => {
  const a = await newAccount("已读甲");
  const b = await newAccount("已读乙");
  const invited = await post(a.token, "/api/couple/invite", {});
  assert.equal(invited.status, 200);
  const bound = await post(b.token, "/api/couple/bind", {
    code: invited.data.code,
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  const conversationId = await directConversation(a.token, b.phone);

  const wsA = await openSocket(a.token);
  const wsB1 = await openSocket(b.token);
  const wsB2 = await openSocket(b.token);

  // A 发一条，B 读到；开启回执时 A 应该实时收到 conversation:read。
  const sent = await post(
    a.token,
    `/api/conversations/${conversationId}/messages`,
    { content: "回执测试 1", clientMsgId: "read-1" },
  );
  assert.equal(sent.status, 200);
  const readEvent = waitFor(wsA, "conversation:read");
  const ownDeviceEvent = waitFor(wsB2, "conversation:read");
  await post(b.token, `/api/conversations/${conversationId}/read`, {
    seq: sent.data.message.seq,
  });
  const received = await readEvent;
  assert.equal(received.userId, b.id);
  assert.equal(received.seq, sent.data.message.seq);
  await ownDeviceEvent;

  const bootstrapA = await get(a.token, "/api/bootstrap");
  const coupleConversation = bootstrapA.data.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(coupleConversation.isPartner, true);
  assert.equal(coupleConversation.peerReadSeq, sent.data.message.seq);

  // 关系里关掉回执：服务端不再把对方的阅读进度下发。
  const disabled = await patch(a.token, "/api/relationships/settings", {
    mode: "couple",
    readReceipts: false,
  });
  assert.equal(disabled.status, 200);

  const afterDisable = await get(a.token, "/api/bootstrap");
  const hidden = afterDisable.data.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(hidden.peerReadSeq, 0, "关闭回执后不能下发对方已读水位");

  const second = await post(
    a.token,
    `/api/conversations/${conversationId}/messages`,
    { content: "回执测试 2", clientMsgId: "read-2" },
  );
  const noEvent = expectNoEvent(wsA, "conversation:read");
  const ownDeviceStillSyncs = waitFor(wsB2, "conversation:read");
  await post(b.token, `/api/conversations/${conversationId}/read`, {
    seq: second.data.message.seq,
  });
  await noEvent;
  const ownSync = await ownDeviceStillSyncs;
  assert.equal(ownSync.userId, b.id);

  const afterRead = await get(a.token, "/api/bootstrap");
  const stillHidden = afterRead.data.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(stillHidden.peerReadSeq, 0);

  await Promise.all([closeSocket(wsA), closeSocket(wsB1), closeSocket(wsB2)]);
});

test("已读回执：普通单聊不下发对方阅读进度", async () => {
  const a = await newAccount("普通甲");
  const b = await newAccount("普通乙");
  const conversationId = await directConversation(a.token, b.phone);
  const wsA = await openSocket(a.token);

  const sent = await post(
    a.token,
    `/api/conversations/${conversationId}/messages`,
    { content: "普通单聊", clientMsgId: "plain-1" },
  );
  const noEvent = expectNoEvent(wsA, "conversation:read");
  await post(b.token, `/api/conversations/${conversationId}/read`, {
    seq: sent.data.message.seq,
  });
  await noEvent;

  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.data.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(conversation.isPartner, false);
  assert.equal(conversation.peerReadSeq, 0);

  await closeSocket(wsA);
});

/* ══════════════════ 2. 媒体消息转发 ══════════════════ */

async function uploadImage(
  token: string,
  conversationId: string,
  name = "audit.png",
): Promise<{ mediaId: string }> {
  const response = await fetch(
    `${base}/api/conversations/${encodeURIComponent(conversationId)}/media?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "image/png",
      },
      body: TEST_PNG,
    },
  );
  if (response.status !== 200) {
    assert.fail(`upload image failed: ${await response.text()}`);
  }
  const data = (await response.json()) as { media: { id: string } };
  return { mediaId: data.media.id };
}

test("图片消息可以转发，副本独立于原消息（原消息撤回后仍可下载）", async () => {
  const a = await newAccount("转发甲");
  const b = await newAccount("转发乙");
  const c = await newAccount("转发丙");
  const sourceConversation = await directConversation(a.token, b.phone);
  const targetConversation = await directConversation(a.token, c.phone);

  // 1) 自己发的图片：先上传再发消息。
  const uploaded = await uploadImage(a.token, sourceConversation);
  const sent = await post(
    a.token,
    `/api/conversations/${sourceConversation}/messages`,
    {
      type: "image",
      content: JSON.stringify({ mediaId: uploaded.mediaId, width: 1, height: 1 }),
      clientMsgId: "img-1",
    },
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  const messageId = sent.data.message.id;

  // 2) 转到和 C 的会话：修复前这里 400「媒体文件不存在或不属于当前会话」。
  const forwarded = await post(
    a.token,
    `/api/conversations/${sourceConversation}/messages/forward`,
    { messageIds: [messageId], targetConversationIds: [targetConversation] },
  );
  assert.equal(forwarded.status, 200, JSON.stringify(forwarded.data));
  const copy = forwarded.data.messages[0];
  assert.equal(copy.type, "image");
  const copyContent = JSON.parse(copy.content);
  assert.notEqual(copyContent.mediaId, uploaded.mediaId, "转发要复制媒体而不是复用原 id");

  // 3) C 能下载副本；原消息撤回后副本仍然在。
  const downloaded = await fetch(`${base}/api/media/${copyContent.mediaId}`, {
    headers: { Authorization: `Bearer ${c.token}` },
  });
  assert.equal(downloaded.status, 200);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), TEST_PNG);

  const recalled = await post(
    a.token,
    `/api/messages/${messageId}/recall`,
    {},
  );
  assert.equal(recalled.status, 200, JSON.stringify(recalled.data));
  const originalGone = await fetch(`${base}/api/media/${uploaded.mediaId}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(originalGone.status, 404, "撤回要删掉原媒体");
  const copyAlive = await fetch(`${base}/api/media/${copyContent.mediaId}`, {
    headers: { Authorization: `Bearer ${c.token}` },
  });
  assert.equal(copyAlive.status, 200, "转发副本不能跟着原消息一起消失");

  // 4) 转发别人发的图片也要成功（以前归属校验只认 senderId）。
  const uploadedByB = await uploadImage(b.token, sourceConversation);
  const sentByB = await post(
    b.token,
    `/api/conversations/${sourceConversation}/messages`,
    {
      type: "image",
      content: JSON.stringify({ mediaId: uploadedByB.mediaId, width: 1, height: 1 }),
      clientMsgId: "img-2",
    },
  );
  const forwardPeerImage = await post(
    a.token,
    `/api/conversations/${sourceConversation}/messages/forward`,
    {
      messageIds: [sentByB.data.message.id],
      targetConversationIds: [targetConversation],
    },
  );
  assert.equal(forwardPeerImage.status, 200, JSON.stringify(forwardPeerImage.data));
});

/* ══════════════════ 3. 注销账号后的群主交接 ══════════════════ */

test("群主注销账号后，群主身份交给最早加入的成员，群仍可管理", async () => {
  const owner = await newAccount("群主注销");
  const second = await newAccount("接任甲");
  const third = await newAccount("接任乙");
  // 建群只能邀请好友：先各自建立单聊。
  await directConversation(owner.token, second.phone);
  await directConversation(owner.token, third.phone);
  const created = await post(owner.token, "/api/groups", {
    name: "注销交接群",
    memberIds: [second.id, third.id],
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const groupId = created.data.conversation.id;

  const removed = await del(owner.token, "/api/account");
  assert.equal(removed.status, 200, JSON.stringify(removed.data));

  const group = await get(second.token, `/api/groups/${groupId}`);
  assert.equal(group.status, 200, JSON.stringify(group.data));
  assert.equal(group.data.group.ownerId, second.id, "群主应交给最早加入的剩余成员");

  const renamed = await patch(second.token, `/api/groups/${groupId}`, {
    name: "接任后的群名",
  });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));

  const fourth = await newAccount("新成员");
  const added = await post(second.token, `/api/groups/${groupId}/members`, {
    userIds: [fourth.id],
  });
  assert.equal(added.status, 200, JSON.stringify(added.data));
});

/* ══════════════════ 4. 账号存储配额 ══════════════════ */

async function assistantConversationId(token: string): Promise<string> {
  const bootstrap = await get(token, "/api/bootstrap");
  const assistant = bootstrap.data.conversations.find(
    (item: any) => item.kind === "assistant",
  );
  assert.ok(assistant, "bootstrap 里应有文件传输助手会话");
  return assistant.id;
}

function insertFakeMedia(
  ownerId: string,
  conversationId: string,
  size: number,
): string {
  const id = `media_fake_${Math.random().toString(36).slice(2)}`;
  app.db
    .prepare(
      `INSERT INTO media (id, owner_id, conversation_id, mime, size, file_path, created_at)
       VALUES (?, ?, ?, 'image/png', ?, ?, ?)`,
    )
    .run(id, ownerId, conversationId, size, path.join(mediaDir, `${id}.png`), Date.now());
  return id;
}

function insertFakeMomentMedia(ownerId: string, size: number): string {
  const id = `mimg_fake_${Math.random().toString(36).slice(2)}`;
  app.db
    .prepare(
      `INSERT INTO moment_media (id, moment_id, owner_id, mime, size, file_path, created_at)
       VALUES (?, NULL, ?, 'image/png', ?, ?, ?)`,
    )
    .run(id, ownerId, size, path.join(mediaDir, "moments", `${id}.png`), Date.now());
  return id;
}

function insertFakeOpenUpload(
  ownerId: string,
  conversationId: string,
  size: number,
): string {
  const id = `up_fake_${Math.random().toString(36).slice(2)}`;
  const now = Date.now();
  app.db
    .prepare(
      `INSERT INTO upload_sessions
         (id, owner_id, conversation_id, name, mime, size, chunk_size, status, created_at, updated_at)
       VALUES (?, ?, ?, 'fake.bin', 'application/octet-stream', ?, 5242880, 'open', ?, ?)`,
    )
    .run(id, ownerId, conversationId, size, now, now);
  return id;
}

async function smallImageUpload(
  token: string,
  conversationId: string,
): Promise<Result> {
  const response = await fetch(
    `${base}/api/conversations/${encodeURIComponent(conversationId)}/media?name=small.png`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "image/png",
      },
      body: TEST_PNG,
    },
  );
  const text = await response.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

test("账号存储配额：朋友圈媒体与在途分片会话都计入，单请求上传也被拦", async () => {
  const user = await newAccount("配额用户");
  const peer = await newAccount("配额好友");
  // 用普通单聊验证配额：文件传输助手不占账号配额（只受磁盘剩余空间约束），
  // 拿助手会话当样本会得到 200，这里要验证的是普通会话的 5GB 配额。
  const conversationId = await directConversation(user.token, peer.phone);
  // 留的余量必须小于测试图片字节数（68B），否则小图刚好塞得下。
  const nearLimit = MAX_ACCOUNT_MEDIA_BYTES - 32;

  // 已落库的聊天媒体占满配额。
  const fakeMedia = insertFakeMedia(user.id, conversationId, nearLimit);
  const blockedByMedia = await smallImageUpload(user.token, conversationId);
  assert.equal(blockedByMedia.status, 400);
  assert.match(String(blockedByMedia.data?.error ?? ""), /账号文件空间不足/);
  app.db.prepare("DELETE FROM media WHERE id = ?").run(fakeMedia);

  // 朋友圈媒体也计入。
  const fakeMomentMedia = insertFakeMomentMedia(user.id, nearLimit);
  const blockedByMoment = await smallImageUpload(user.token, conversationId);
  assert.equal(blockedByMoment.status, 400);
  assert.match(String(blockedByMoment.data?.error ?? ""), /账号文件空间不足/);
  app.db.prepare("DELETE FROM moment_media WHERE id = ?").run(fakeMomentMedia);

  // 在途分片上传会话也计入：不能再靠连开几个大文件会话绕过 5GB。
  const fakeUpload = insertFakeOpenUpload(user.id, conversationId, nearLimit);
  const init = await post(user.token, "/api/uploads", {
    conversationId,
    name: "big.bin",
    size: 1024 * 1024,
  });
  assert.equal(init.status, 400, JSON.stringify(init.data));
  assert.match(String(init.data?.error ?? ""), /账号文件空间不足/);
  app.db.prepare("DELETE FROM upload_sessions WHERE id = ?").run(fakeUpload);

  // 清空后恢复正常。
  const allowed = await smallImageUpload(user.token, conversationId);
  assert.equal(allowed.status, 200, JSON.stringify(allowed.data));
});

/* ══════════════════ 5. Web Push 退订越权 ══════════════════ */

function pushSubscription(endpoint: string) {
  return {
    endpoint,
    keys: { p256dh: "BOrEUq0-tBv2V2zT6Hn3Zk7Z0f0", auth: "Yl0f3x9l8r7k" },
  };
}

test("Web Push 退订只能退自己的订阅", async () => {
  const a = await newAccount("推送甲");
  const b = await newAccount("推送乙");
  const endpointA = `https://push.example.com/sub/a-${Date.now()}`;
  const endpointB = `https://push.example.com/sub/b-${Date.now()}`;

  assert.equal((await post(a.token, "/api/push/subscribe", pushSubscription(endpointA))).status, 200);
  assert.equal((await post(b.token, "/api/push/subscribe", pushSubscription(endpointB))).status, 200);

  const cross = await post(b.token, "/api/push/unsubscribe", { endpoint: endpointA });
  assert.equal(cross.status, 404, "不能注销别人的订阅");
  assert.equal(listPushSubscriptions(app.db, a.id).length, 1, "A 的订阅必须还在");

  const own = await post(a.token, "/api/push/unsubscribe", { endpoint: endpointA });
  assert.equal(own.status, 200);
  assert.equal(listPushSubscriptions(app.db, a.id).length, 0);
});

/* ══════════════════ 6. 他人 User 脱敏 ══════════════════ */

test("会话 peer / 群成员 / 朋友圈作者 / 关系对象不再携带他人手机号等敏感字段", async () => {
  const a = await newAccount("脱敏甲");
  const b = await newAccount("脱敏乙");
  const c = await newAccount("脱敏丙");
  // A 与 B、C 都是好友。
  await directConversation(a.token, b.phone);
  await directConversation(a.token, c.phone);
  // A、B 绑定情侣关系。
  const invited = await post(a.token, "/api/couple/invite", {});
  assert.equal(
    (await post(b.token, "/api/couple/bind", { code: invited.data.code })).status,
    200,
  );

  const group = await post(b.token, "/api/groups", {
    name: "脱敏群",
    memberIds: [a.id, c.id],
  });
  assert.equal(group.status, 200, JSON.stringify(group.data));
  const groupId = group.data.conversation.id;

  const bootstrap = await get(a.token, "/api/bootstrap");
  const groupSummary = bootstrap.data.conversations.find(
    (item: any) => item.id === groupId,
  );
  assert.ok(groupSummary);
  for (const member of groupSummary.members) {
    assert.equal(member.phone, "", `群成员不应带手机号：${member.name}`);
    assert.equal(member.hasPassword, false);
    assert.equal(member.isAdmin, false);
  }
  const friendPeer = bootstrap.data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === b.id,
  );
  assert.ok(friendPeer);
  assert.equal(friendPeer.peer.phone, "", "会话 peer 不应带手机号");

  const relationships = await get(a.token, "/api/relationships");
  const couple = relationships.data.relationships.find(
    (item: any) => item.active && item.partner?.id === b.id,
  );
  assert.ok(couple);
  assert.equal(couple.partner.phone, "");

  // 朋友圈作者：B 发一条，A 在好友动态里看到。
  const moment = await post(b.token, "/api/moments", {
    content: "脱敏朋友圈",
  });
  assert.equal(moment.status, 200, JSON.stringify(moment.data));
  const moments = await get(a.token, "/api/moments");
  const hit = moments.data.moments.find(
    (item: any) => item.author?.id === b.id && item.content === "脱敏朋友圈",
  );
  assert.ok(hit, "好友朋友圈应该可见");
  assert.equal(hit.author.phone, "", "朋友圈作者不应带手机号");
  assert.equal(hit.author.isAdmin, false);

  // 附近的人：打招呼后的会话 peer 也不能带手机号。
  await api(a.token, "PUT", "/api/nearby/me", {
    visible: true,
    lat: 39.996,
    lng: 116.4802,
  });
  // 北京演示账号集中在望京一带，用同一片坐标才能刷到人。
  const nearby = await get(a.token, "/api/nearby?lat=39.996&lng=116.4802");
  assert.equal(nearby.status, 200, JSON.stringify(nearby.data));
  const person = nearby.data.people[0];
  assert.ok(person, "北京种子位置应该能刷到演示账号");
  assert.equal(person.demo, true, "种子账号必须标成演示数据，不能和真人混排");
  const greeted = await post(a.token, `/api/nearby/${person.id}/greet`, {});
  assert.equal(greeted.status, 200, JSON.stringify(greeted.data));
  assert.equal(greeted.data.conversation.peer.phone, "");

  // 按手机号搜索保留手机号回显（调用者自己输入的），但不回显是否设密 / 管理员。
  const searched = await get(a.token, `/api/users/search?phone=${b.phone}`);
  assert.equal(searched.status, 200, JSON.stringify(searched.data));
  assert.equal(searched.data.user.phone, b.phone);
  assert.equal(searched.data.user.hasPassword, false);
  assert.equal(searched.data.user.isAdmin, false);
});

/* ══════════════════ 7. 静态文件 ══════════════════ */

test("robots.txt / favicon.ico 正常返回，缺失的带扩展名文件 404 而不是 SPA HTML", async () => {
  const robots = await fetch(`${base}/robots.txt`);
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get("content-type") ?? "", /text\/plain/);
  assert.match(await robots.text(), /User-agent: \*/);

  const favicon = await fetch(`${base}/favicon.ico`);
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get("content-type") ?? "", /image\/x-icon/);

  const missing = await fetch(`${base}/sitemap.xml`);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), "Not found");

  const deepLink = await fetch(`${base}/some/deep/link`);
  assert.equal(deepLink.status, 200);
  assert.equal(await deepLink.text(), "<html>paopao</html>");

  assert.ok(existsSync(path.join(staticDir, "robots.txt")));
});
