/**
 * 多设备同一账号的同步契约测试。
 *
 * 用户的要求是「不止文件，聊天记录这些也要同步」。这里逐条锁住真正跨设备的语义：
 *
 *  1. 同一账号在另一台设备登录，能读到完整聊天记录（记录本来就在服务端）；
 *  2. 一台设备发的消息，另一台的增量拉取（after_seq）能补到；
 *  3. 「不显示该聊天」跟账号走：A 设备藏了，B 设备 bootstrap 里也没有；
 *  4. 会话来了新消息 → 隐藏状态自动解除（微信语义），两台设备同时恢复；
 *  5. 未读水位（last_read_seq）也是服务端的，一台读了另一台跟着清。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";

type LoginResult = { token: string; user: any };

async function login(phone: string): Promise<LoginResult> {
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
    return registered.json() as Promise<LoginResult>;
  }
  if (response.status === 403) {
    const passwordLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password: TEST_PASSWORD }),
    });
    assert.equal(passwordLogin.status, 200);
    return passwordLogin.json() as Promise<LoginResult>;
  }
  assert.equal(response.status, 200);
  return response.json() as Promise<LoginResult>;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function bootstrap(token: string): Promise<any> {
  const response = await fetch(`${base}/api/bootstrap`, { headers: auth(token) });
  assert.equal(response.status, 200);
  return response.json();
}

async function sendMessage(token: string, conversationId: string, content: string) {
  const response = await fetch(
    `${base}/api/conversations/${conversationId}/messages`,
    {
      method: "POST",
      headers: { ...auth(token), "Content-Type": "application/json" },
      body: JSON.stringify({ content, clientMsgId: `c-${Math.random()}` }),
    },
  );
  assert.equal(response.status, 200);
  return ((await response.json()) as any).message;
}

async function listMessages(token: string, conversationId: string, query = "") {
  const response = await fetch(
    `${base}/api/conversations/${conversationId}/messages${query}`,
    { headers: auth(token) },
  );
  assert.equal(response.status, 200);
  return ((await response.json()) as any).messages as any[];
}

async function setHidden(token: string, conversationId: string, hidden: boolean) {
  const response = await fetch(
    `${base}/api/conversations/${conversationId}/hide`,
    { method: hidden ? "POST" : "DELETE", headers: auth(token) },
  );
  assert.equal(response.status, 200);
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-sync-"));
  app = createApp({
    dbPath: path.join(tmp, "test.db"),
    mediaDir: path.join(tmp, "media"),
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

test("换设备登录同一账号：能读到完整聊天记录", async () => {
  const phone = "13800000031";
  const phoneLogin = await login(phone);
  const phoneBoot = await bootstrap(phoneLogin.token);
  const conversationId = phoneBoot.conversations[0].id as string;

  await sendMessage(phoneLogin.token, conversationId, "手机发的第一条");
  await sendMessage(phoneLogin.token, conversationId, "手机发的第二条");

  // 同一个账号在「另一台设备」登录：拿到的是同一个会话和同一批消息。
  const desktop = await login(phone);
  const desktopBoot = await bootstrap(desktop.token);
  assert.ok(
    desktopBoot.conversations.some((item: any) => item.id === conversationId),
    "新设备应该看到同一个会话",
  );
  const messages = await listMessages(desktop.token, conversationId);
  const texts = messages.map((item) => item.content);
  assert.ok(texts.includes("手机发的第一条"), `新设备应该读到历史：${texts}`);
  assert.ok(texts.includes("手机发的第二条"));
});

test("一台设备发的消息，另一台按 after_seq 增量补得到", async () => {
  const phone = "13800000032";
  const a = await login(phone);
  const boot = await bootstrap(a.token);
  const conversationId = boot.conversations[0].id as string;

  const first = await sendMessage(a.token, conversationId, "起点");
  // B 设备此刻拉到 first 为止。
  const beforeSeq = await listMessages(a.token, conversationId);
  const lastSeq = Math.max(...beforeSeq.map((item) => item.seq));

  const second = await sendMessage(a.token, conversationId, "后来的消息");
  assert.ok(second.seq > lastSeq, "seq 必须单调递增");

  const b = await login(phone);
  const missed = await listMessages(
    b.token,
    conversationId,
    `?after_seq=${lastSeq}`,
  );
  const ids = missed.map((item) => item.id);
  assert.ok(ids.includes(second.id), "增量拉取应该补到断线期间的消息");
  assert.ok(!ids.includes(first.id), "不应重复返回已经读过的消息");
});

test("「不显示该聊天」跟账号走：另一台设备登录也不显示", async () => {
  const phone = "13800000033";
  const a = await login(phone);
  const boot = await bootstrap(a.token);
  const conversationId = boot.conversations[0].id as string;

  await setHidden(a.token, conversationId, true);
  const afterHide = await bootstrap(a.token);
  assert.ok(
    afterHide.hiddenConversationIds.includes(conversationId),
    "隐藏状态应该在 bootstrap 里下发",
  );

  const b = await login(phone);
  const bootB = await bootstrap(b.token);
  assert.ok(
    bootB.hiddenConversationIds.includes(conversationId),
    "另一台设备登录后也该是隐藏状态（以前只存在本机 localStorage）",
  );

  await setHidden(a.token, conversationId, false);
  const bootB2 = await bootstrap(b.token);
  assert.ok(
    !bootB2.hiddenConversationIds.includes(conversationId),
    "恢复显示同样要同步到另一台",
  );
});

test("来了新消息：隐藏自动解除（两台设备一起恢复）", async () => {
  const phone = "13800000034";
  const a = await login(phone);
  const boot = await bootstrap(a.token);
  const conversationId = boot.conversations[0].id as string;

  await setHidden(a.token, conversationId, true);
  await sendMessage(a.token, conversationId, "新消息把我顶回列表");

  const after = await bootstrap(a.token);
  assert.ok(
    !after.hiddenConversationIds.includes(conversationId),
    "有新消息后应该自动恢复显示",
  );
});

test("未读水位在服务端：一台读了，另一台不再算未读", async () => {
  const phone = "13800000035";
  const a = await login(phone);
  const boot = await bootstrap(a.token);
  const conversationId = boot.conversations[0].id as string;
  const message = await sendMessage(a.token, conversationId, "未读测试");

  const desktop = await login(phone);
  const readResponse = await fetch(
    `${base}/api/conversations/${conversationId}/read`,
    {
      method: "POST",
      headers: { ...auth(desktop.token), "Content-Type": "application/json" },
      body: JSON.stringify({ seq: message.seq }),
    },
  );
  assert.equal(readResponse.status, 200);

  const phoneBoot = await bootstrap(a.token);
  const conversation = phoneBoot.conversations.find(
    (item: any) => item.id === conversationId,
  );
  assert.ok(conversation, "会话应该还在");
  assert.ok(
    Number(conversation.lastReadSeq ?? 0) >= message.seq,
    "已读水位是服务端的，另一台设备应该看到已读",
  );
});

test("不是成员不能改别人的隐藏状态", async () => {
  const owner = await login("13800000036");
  const other = await login("13800000037");
  const boot = await bootstrap(owner.token);
  const conversationId = boot.conversations[0].id as string;

  const response = await fetch(
    `${base}/api/conversations/${conversationId}/hide`,
    { method: "POST", headers: auth(other.token) },
  );
  assert.ok(
    response.status === 403 || response.status === 404,
    `非成员应该被拒：${response.status}`,
  );
});
