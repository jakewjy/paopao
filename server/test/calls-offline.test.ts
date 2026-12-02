/**
 * 离线来电（1:1 + 群通话）服务端行为测试。
 *
 * 覆盖契约 .cache/call-offline-contract.md 里的服务端部分：
 * - 呼叫离线用户不再直接报错，而是照常响铃并把 `peerOffline/ringExpiresAt` 告诉主叫；
 * - 被叫在响铃期间上线（打开 App / 断线重连）会收到补送的 `call:incoming`（`offline:true`）并能接听；
 * - 离线响铃超时后主叫收到 `call:ended{reason:"timeout"}`，会话里留下一条 missed 通话记录；
 * - 群通话可以邀请离线成员，成员上线后补送 `gcall:incoming` 并能 accept 加入。
 *
 * 用独立的临时库 + 独立端口（listen(0)），不碰 .data/paopao.db，也不影响正在跑的服务。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import {
  __flushPushForTests,
  __setPushTransportForTests,
  savePushSubscription,
} from "../src/push.ts";

const TEST_PASSWORD = "test-pass-123";
/** 把离线响铃压到 1.2s，超时用例不用真等默认的 90s。 */
const OFFLINE_RING_TIMEOUT_MS = 1200;
/** sweepCalls 每 5s 扫一次，等 timeout 要给足一个扫描周期。 */
const SWEEP_WAIT_MS = 12_000;

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

/** 本文件要覆盖的环境变量，结束后原样恢复，避免影响同进程里其它测试。 */
const savedEnv = new Map<string, string | undefined>();

function overrideEnv(name: string, value: string): void {
  if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
  process.env[name] = value;
}

function clearEnv(name: string): void {
  if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
  delete process.env[name];
}

function restoreEnv(): void {
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
}

async function login(phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (response.status === 404) {
    // 登录不再隐式建号；测试遇到新手机号时用固定测试密码补注册。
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
  assert.equal(response.status, 200, `GET ${pathname} 失败`);
  return response.json();
}

/** 取演示数据里与某个用户（或某个群）的会话。 */
async function findConversation(
  token: string,
  match: (conversation: any) => boolean,
): Promise<any> {
  const bootstrap = await get(token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(match);
  assert.ok(conversation, "演示数据里找不到对应会话");
  return conversation;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 用假的发送实现接住 Web Push，避免测试真的请求推送服务；
 * notifyCallPush / notifyMissedCallPush 是 fire-and-forget 的，用 takePushPayloads 等它跑完。
 */
const pushDeliveries: Array<{ endpoint: string; payload: string; ttl: number }> = [];
let pushCursor = 0;

async function takePushPayloads(): Promise<any[]> {
  await __flushPushForTests();
  const payloads = pushDeliveries
    .slice(pushCursor)
    .map((delivery) => JSON.parse(delivery.payload));
  pushCursor = pushDeliveries.length;
  return payloads;
}

/** 给某个用户登记一条推送订阅（endpoint/keys 是假的，发送已被替换成内存收集）。 */
function subscribePush(userId: string): void {
  savePushSubscription(app.db, userId, {
    endpoint: `https://push.example.test/${userId}`,
    keys: { p256dh: `p256dh-${userId}`, auth: `auth-${userId}` },
  });
}

type Waiter = {
  type: string;
  resolve: (event: any) => void;
  timer: NodeJS.Timeout;
};

/**
 * 测试用 WebSocket 客户端：把收到的消息先缓冲下来再按类型取。
 *
 * 上线补送的来电是在连接握手后立刻推过来的，如果先 await ready 再挂
 * waitFor("call:incoming")，事件可能已经触发过了。先缓冲再按需取就没有这个竞态。
 */
class TestClient {
  readonly ws: WebSocket;
  private readonly buffered: any[] = [];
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
      const index = this.waiters.findIndex((waiter) => waiter.type === event.type);
      if (index === -1) {
        this.buffered.push(event);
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

  /** 等某类事件；已经缓冲过的直接返回。 */
  waitFor(type: string, timeout = 5_000): Promise<any> {
    const index = this.buffered.findIndex((event) => event.type === type);
    if (index !== -1) return Promise.resolve(this.buffered.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { type, resolve, timer: undefined as never };
      waiter.timer = setTimeout(() => {
        const position = this.waiters.indexOf(waiter);
        if (position !== -1) this.waiters.splice(position, 1);
        reject(
          new Error(
            `等待 ${type} 超时；已收到：${this.buffered.map((event) => event.type).join(", ") || "（空）"}`,
          ),
        );
      }, timeout);
      this.waiters.push(waiter);
    });
  }

  /** 是否收到过某类事件（只看还没被取走的）。 */
  has(type: string): boolean {
    return this.buffered.some((event) => event.type === type);
  }

  all(): any[] {
    return [...this.buffered];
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

/** 关闭连接后留一点时间让服务端处理 close（清掉内存里的通话），避免污染下一个用例。 */
async function closeClients(...clients: TestClient[]): Promise<void> {
  await Promise.all(clients.map((client) => client.close()));
  await sleep(100);
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-calls-offline-"));
  // 离线响铃 1.2s；在线/群通话保持默认 60s，断言时不受宿主环境变量影响。
  overrideEnv("CALL_OFFLINE_RING_TIMEOUT_MS", String(OFFLINE_RING_TIMEOUT_MS));
  clearEnv("CALL_RING_TIMEOUT_MS");
  clearEnv("GCALL_RING_TIMEOUT_MS");
  // 推送的 VAPID 密钥写到临时目录，避免污染工作区的 .data/push.json。
  overrideEnv("PUSH_CONFIG_FILE", path.join(tmp, "push.json"));
  // 推送的发送实现换成内存收集，测试不访问外网。
  __setPushTransportForTests(async (delivery) => {
    pushDeliveries.push(delivery);
  });
  app = createApp({ dbPath: path.join(tmp, "test.db") });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  __setPushTransportForTests(null);
  restoreEnv();
  rmSync(tmp, { recursive: true, force: true });
});

test("呼叫离线用户不报错，对方上线后补送 call:incoming 并可接听", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await findConversation(
    a.token,
    (item: any) => item.kind === "direct" && item.peer.id === "u_su",
  );

  const wsA = await connect(a.token);
  subscribePush("u_su");
  const ringingPromise = wsA.waitFor("call:ringing");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "video",
  });
  const ringing = await ringingPromise;

  // 不再返回「对方不在线」的 409，而是照常响铃并告诉主叫对方离线。
  assert.equal(ringing.peerOffline, true);
  assert.equal(ringing.callType, "video");
  assert.ok(Number.isFinite(ringing.ringExpiresAt), "ringExpiresAt 应是 epoch ms");
  assert.ok(
    ringing.ringExpiresAt - Date.now() <= OFFLINE_RING_TIMEOUT_MS,
    "离线响铃截止时间应使用 CALL_OFFLINE_RING_TIMEOUT_MS",
  );
  assert.equal(
    wsA.has("error"),
    false,
    `呼叫离线用户不该收到错误：${JSON.stringify(wsA.all())}`,
  );

  // 离线来电同时发 Web Push（这里用假 transport 接住发送）。
  const pushes = await takePushPayloads();
  const callPush = pushes.find(
    (payload: any) => payload.kind === "call" && payload.callId === ringing.callId,
  );
  assert.ok(callPush, "离线呼叫应给被叫发一条来电推送");
  assert.equal(callPush.conversationId, conversation.id);
  assert.equal(callPush.callType, "video");

  // B 在响铃期间打开 App：上线补送会把还在响的来电推过来。
  const wsB = await connect(b.token);
  const incoming = await wsB.waitFor("call:incoming");
  assert.equal(incoming.callId, ringing.callId);
  assert.equal(incoming.offline, true);
  assert.equal(incoming.callType, "video");
  assert.equal(incoming.fromUser.id, "u_lin");
  assert.equal(incoming.conversationId, conversation.id);

  // 接听后主叫收到 accepted，WebRTC 信令照常转发（离线接听不是只发个事件）。
  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: incoming.callId });
  const accepted = await acceptedPromise;
  assert.equal(accepted.callId, ringing.callId);

  const offerPromise = wsB.waitFor("webrtc:offer");
  wsA.send({
    type: "webrtc:offer",
    callId: ringing.callId,
    sdp: { type: "offer", sdp: "v=0\r\n" },
  });
  const offer = await offerPromise;
  assert.equal(offer.sdp.type, "offer");

  const endedPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: ringing.callId });
  const ended = await endedPromise;
  assert.equal(ended.reason, "hangup");

  await closeClients(wsA, wsB);
});

test("离线响铃超时：主叫收到 call:ended timeout，会话里留下 missed 记录", async () => {
  const a = await login("13800000001");
  const conversation = await findConversation(
    a.token,
    (item: any) => item.kind === "direct" && item.peer.id === "u_chen",
  );

  const wsA = await connect(a.token);
  subscribePush("u_chen");
  const ringingPromise = wsA.waitFor("call:ringing");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "audio",
  });
  const ringing = await ringingPromise;
  assert.equal(ringing.peerOffline, true);

  // 被叫（u_chen）全程不连 WS：到点由 sweepCalls 收尾。
  const ended = await wsA.waitFor("call:ended", SWEEP_WAIT_MS);
  assert.equal(ended.callId, ringing.callId);
  assert.equal(ended.reason, "timeout");

  // 被叫全程离线：除了来电推送，超时还要补一条「未接来电」推送。
  const pushes = await takePushPayloads();
  const missedPush = pushes.find(
    (payload: any) =>
      payload.kind === "missed-call" && payload.conversationId === conversation.id,
  );
  assert.ok(missedPush, "被叫全程离线时，超时应发一条未接来电推送");
  assert.equal(missedPush.callType, "audio");

  // 超时后会话里要留一条「未接听」通话记录。
  const history = await get(
    a.token,
    `/api/conversations/${conversation.id}/messages?limit=20`,
  );
  const missed = history.messages
    .filter((message: any) => message.type === "call")
    .map((message: any) => ({ message, record: JSON.parse(message.content) }))
    .find((item: any) => item.record.status === "missed");
  assert.ok(missed, "响铃超时后应写入一条 missed 通话记录");
  assert.equal(missed.record.callType, "audio");
  assert.equal(missed.message.senderId, "u_lin");

  await closeClients(wsA);
});

test("在线呼叫旧行为不变：call:ringing 多两个字段，来电/接听/挂断照旧", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await findConversation(
    a.token,
    (item: any) => item.kind === "direct" && item.peer.id === "u_su",
  );

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  const ringingPromise = wsA.waitFor("call:ringing");
  const incomingPromise = wsB.waitFor("call:incoming");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "video",
  });
  const [ringing, incoming] = await Promise.all([ringingPromise, incomingPromise]);

  assert.equal(ringing.peerOffline, false);
  assert.ok(ringing.ringExpiresAt - Date.now() > 50_000, "在线响铃默认 60s");
  assert.ok(ringing.ringExpiresAt - Date.now() <= 60_000);
  assert.equal(incoming.callId, ringing.callId);
  assert.notEqual(incoming.offline, true, "在线直发的来电不带离线补送标记");
  assert.equal(incoming.fromUser.id, "u_lin");

  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: incoming.callId });
  assert.equal((await acceptedPromise).callId, ringing.callId);

  const endedPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: ringing.callId });
  assert.equal((await endedPromise).reason, "hangup");

  await closeClients(wsA, wsB);
});

test("未配置环境变量时离线响铃默认保留 90s", async () => {
  const a = await login("13800000001");
  const conversation = await findConversation(
    a.token,
    (item: any) => item.kind === "direct" && item.peer.id === "u_chen",
  );

  const wsA = await connect(a.token);
  // 用默认值发起：离线来电应该比在线（60s）留得更久。
  clearEnv("CALL_OFFLINE_RING_TIMEOUT_MS");
  try {
    const ringingPromise = wsA.waitFor("call:ringing");
    wsA.send({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "audio",
    });
    const ringing = await ringingPromise;
    assert.equal(ringing.peerOffline, true);
    const remaining = ringing.ringExpiresAt - Date.now();
    assert.ok(
      remaining > 85_000 && remaining <= 90_000,
      `离线响铃默认应为 90s，实际还剩 ${remaining}ms`,
    );
    wsA.send({ type: "call:end", callId: ringing.callId });
    await sleep(100);
  } finally {
    // 恢复本文件其它用例用的小超时，after 钩子会还原成宿主原值。
    overrideEnv("CALL_OFFLINE_RING_TIMEOUT_MS", String(OFFLINE_RING_TIMEOUT_MS));
  }

  await closeClients(wsA);
});

test("群通话可邀请离线成员，成员上线后补送 gcall:incoming 并可加入", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const group = await findConversation(
    a.token,
    (item: any) => item.kind === "group" && item.peer.name === "周末小分队",
  );

  const wsA = await connect(a.token);
  const ringingPromise = wsA.waitFor("gcall:ringing");
  wsA.send({
    type: "gcall:invite",
    conversationId: group.id,
    callType: "video",
  });
  const ringing = await ringingPromise;
  assert.equal(ringing.groupName, "周末小分队");
  assert.equal(
    wsA.has("error"),
    false,
    `邀请离线成员不该报错：${JSON.stringify(wsA.all())}`,
  );

  // 两个离线成员（u_su / u_chen）各收到一条群通话推送，标题带群名。
  const pushes = await takePushPayloads();
  const groupPushes = pushes.filter(
    (payload: any) => payload.kind === "call" && payload.callId === ringing.callId,
  );
  assert.equal(groupPushes.length, 2, "两个离线成员都应收到群通话推送");
  for (const payload of groupPushes) {
    assert.match(payload.title, /周末小分队/);
    assert.equal(payload.conversationId, group.id);
  }

  // B（u_su）此刻不在线，但仍在被邀请名单里；上线后补送群来电。
  const wsB = await connect(b.token);
  const incoming = await wsB.waitFor("gcall:incoming");
  assert.equal(incoming.callId, ringing.callId);
  assert.equal(incoming.offline, true);
  assert.equal(incoming.groupName, "周末小分队");
  assert.equal(incoming.fromUser.id, "u_lin");
  assert.equal(incoming.memberCount, 3);

  const acceptedPromise = wsB.waitFor("gcall:accepted");
  const joinedPromise = wsA.waitFor("gcall:participant-joined");
  wsB.send({ type: "gcall:accept", callId: incoming.callId });
  const [accepted, joined] = await Promise.all([acceptedPromise, joinedPromise]);
  assert.deepEqual(
    accepted.participants.map((user: any) => user.id),
    ["u_lin"],
  );
  assert.equal(joined.user.id, "u_su");

  // 发起人挂断结束整通群通话，所有成员收到 gcall:ended。
  const endedPromise = wsB.waitFor("gcall:ended");
  wsA.send({ type: "gcall:leave", callId: ringing.callId });
  const ended = await endedPromise;
  assert.equal(ended.callId, ringing.callId);

  await closeClients(wsA, wsB);
});
