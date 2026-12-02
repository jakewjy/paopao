import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import {
  FRIEND_REMARK_MAX,
  GROUP_NAME_MAX,
} from "../../shared/contacts.ts";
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
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-contacts-test-"));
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

test("friend remarks only change the owner's view", async () => {
  const a = await login("13600000001");
  const b = await login("13600000002");
  const outsider = await login("13600000003");
  const direct = await post(a.token, "/api/conversations", {
    phone: "13600000002",
  });
  const conversationId = direct.conversation.id;
  assert.equal(direct.conversation.peer.name, b.user.name);

  const saved = await patch(
    a.token,
    `/api/conversations/${conversationId}/remark`,
    { remark: "  小晚  " },
  );
  assert.equal(saved.status, 200);
  const savedBody = (await saved.json()) as any;
  assert.equal(savedBody.conversation.peer.name, "小晚");
  assert.equal(savedBody.conversation.peer.remark, "小晚");
  // 原始昵称仍然保留，客户端设置备注时用来提示。
  assert.equal(savedBody.conversation.peer.nickname, b.user.name);

  const aBootstrap = await get(a.token, "/api/bootstrap");
  const aConversation = aBootstrap.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(aConversation.peer.name, "小晚");

  // 对方和其他人都看不到这条备注。
  const bBootstrap = await get(b.token, "/api/bootstrap");
  const bConversation = bBootstrap.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.equal(bConversation.peer.name, a.user.name);
  assert.equal(bConversation.peer.remark, undefined);
  assert.equal(bConversation.peer.nickname, undefined);

  const outsiderPatch = await patch(
    outsider.token,
    `/api/conversations/${conversationId}/remark`,
    { remark: "越权备注" },
  );
  assert.equal(outsiderPatch.status, 403);

  // 群成员列表、朋友圈里也按备注显示。
  const group = await post(a.token, "/api/groups", {
    name: "备注测试群",
    memberIds: [b.user.id],
  });
  const groupInfo = await get(a.token, `/api/groups/${group.conversation.id}`);
  const member = groupInfo.group.members.find((item: any) => item.id === b.user.id);
  assert.equal(member.name, "小晚");
  assert.equal(member.nickname, b.user.name);

  const moment = await post(b.token, "/api/moments", {
    content: "备注测试动态",
  });
  const feed = await get(a.token, "/api/moments");
  const entry = feed.moments.find((item: any) => item.id === moment.moment.id);
  assert.equal(entry.author.name, "小晚");
  assert.equal(entry.author.nickname, b.user.name);

  // 清空备注（只填空格也算清空）：恢复对方昵称。
  const cleared = await patch(
    a.token,
    `/api/conversations/${conversationId}/remark`,
    { remark: "   " },
  );
  assert.equal(cleared.status, 200);
  const clearedBody = (await cleared.json()) as any;
  assert.equal(clearedBody.conversation.peer.name, b.user.name);
  assert.equal(clearedBody.conversation.peer.remark, undefined);

  // 备注最多 20 个字；群聊不能设置备注。
  const tooLong = await patch(
    a.token,
    `/api/conversations/${conversationId}/remark`,
    { remark: "字".repeat(FRIEND_REMARK_MAX + 1) },
  );
  assert.equal(tooLong.status, 400);
  const groupRemark = await patch(
    a.token,
    `/api/conversations/${group.conversation.id}/remark`,
    { remark: "群备注" },
  );
  assert.equal(groupRemark.status, 400);
});

test("a friend remark also shows in calls and couple state", async () => {
  const a = await login("13600000011");
  const b = await login("13600000012");
  const direct = await post(a.token, "/api/conversations", {
    phone: "13600000012",
  });
  const conversationId = direct.conversation.id;
  await patch(a.token, `/api/conversations/${conversationId}/remark`, {
    remark: "阿晚",
  });
  await patch(b.token, `/api/conversations/${conversationId}/remark`, {
    remark: "阿林",
  });

  // 通话事件里的名字按各自的备注显示。
  const ws = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${encodeURIComponent(a.token)}`,
  );
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const wsB = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${encodeURIComponent(b.token)}`,
  );
  await new Promise<void>((resolve, reject) => {
    wsB.once("open", () => resolve());
    wsB.once("error", reject);
  });
  const ringing = waitFor(ws, "call:ringing");
  const incoming = waitFor(wsB, "call:incoming");
  ws.send(
    JSON.stringify({
      type: "call:invite",
      conversationId,
      callType: "audio",
    }),
  );
  assert.equal((await ringing).peer.name, "阿晚");
  assert.equal((await incoming).fromUser.name, "阿林");
  ws.close();
  wsB.close();

  // 情侣空间里的另一半也用备注名显示。
  const invite = await post(a.token, "/api/couple/invite", {});
  const bound = await post(b.token, "/api/couple/bind", { code: invite.code });
  assert.equal(bound.couple.active, true);
  const couple = await get(a.token, "/api/couple");
  assert.equal(couple.couple.partner.name, "阿晚");
  assert.equal(couple.couple.partner.nickname, b.user.name);
});

test("only the owner can rename a group and members see it immediately", async () => {
  const a = await login("13600000021");
  const b = await login("13600000022");
  const c = await login("13600000023");
  const group = await post(a.token, "/api/groups", {
    name: "旧群名",
    memberIds: [b.user.id, c.user.id],
  });
  const groupId = group.conversation.id;
  const inviteCode = (await get(a.token, `/api/groups/${groupId}`)).group
    .inviteCode;

  // 群成员不能改名；群主可以，但名称要满足 1–30 个字。
  const memberRename = await patch(b.token, `/api/groups/${groupId}`, {
    name: "成员改的名字",
  });
  assert.equal(memberRename.status, 403);
  const empty = await patch(a.token, `/api/groups/${groupId}`, { name: "   " });
  assert.equal(empty.status, 400);
  const tooLong = await patch(a.token, `/api/groups/${groupId}`, {
    name: "字".repeat(GROUP_NAME_MAX + 1),
  });
  assert.equal(tooLong.status, 400);

  const wsB = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${encodeURIComponent(b.token)}`,
  );
  await new Promise<void>((resolve, reject) => {
    wsB.once("open", () => resolve());
    wsB.once("error", reject);
  });
  const updated = waitFor(wsB, "conversation:updated");
  const renamed = await patch(a.token, `/api/groups/${groupId}`, {
    name: "  新群名  ",
  });
  assert.equal(renamed.status, 200);
  const renamedBody = (await renamed.json()) as any;
  assert.equal(renamedBody.group.name, "新群名");
  assert.equal(renamedBody.changed, true);
  await updated;

  // 其他成员立刻拿到新名字，最后一条是系统提示；邀请码保持不变。
  const bBootstrap = await get(b.token, "/api/bootstrap");
  const bGroup = bBootstrap.conversations.find(
    (item: any) => item.id === groupId,
  );
  assert.equal(bGroup.peer.name, "新群名");
  assert.equal(bGroup.lastMessage.type, "system");
  assert.match(bGroup.lastMessage.content, /修改群名为“新群名”/);

  const info = await get(a.token, `/api/groups/${groupId}`);
  assert.equal(info.group.name, "新群名");
  assert.equal(info.group.inviteCode, inviteCode);

  // 改成相同的名字不算一次修改，不产生新的系统消息。
  const messageCountBefore = (
    await get(b.token, `/api/conversations/${groupId}/messages`)
  ).messages.length;
  const same = await patch(a.token, `/api/groups/${groupId}`, {
    name: "新群名",
  });
  assert.equal(same.status, 200);
  assert.equal(((await same.json()) as any).changed, false);
  const messageCountAfter = (
    await get(b.token, `/api/conversations/${groupId}/messages`)
  ).messages.length;
  assert.equal(messageCountAfter, messageCountBefore);

  wsB.close();
});
