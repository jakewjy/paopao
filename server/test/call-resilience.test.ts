/**
 * 通话稳定性（服务端）测试：
 *
 * 1. 已接通的 1:1 通话，一方 WebSocket 瞬断（手机切后台 / 锁屏 / Wi-Fi↔流量切换）
 *    后，只要在 `CALL_DISCONNECT_GRACE_MS` 内重连，通话不能被立刻挂断；
 * 2. 超过宽限期仍没回来，才按「中断」收尾，对方收到 `call:ended{reason:"offline"}`，
 *    会话里记录 interrupted；
 * 3. 离线呼叫的 `call:ringing` 用 `peerCanReceivePush` 告诉主叫「对方到底能不能
 *    收到离线来电提醒」，避免主叫看到「已发送来电提醒」但对方其实没开推送。
 *
 * 用独立临时库 + 独立端口（listen(0)），不碰 .data/paopao.db。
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
  __resetPushConfigForTests,
  __setPushTransportForTests,
  savePushSubscription,
} from "../src/push.ts";

const TEST_PASSWORD = "test-pass-123";
/** 宽限期压缩到 1.2s，测试不用真等默认的 10s。 */
const DISCONNECT_GRACE_MS = 1200;

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const savedEnv = new Map<string, string | undefined>();

function overrideEnv(name: string, value: string): void {
  if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
  process.env[name] = value;
}

function restoreEnv(): void {
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** 接住 Web Push（测试不访问外网），断言「关掉页面后有没有收到来电推送」。 */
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
  assert.equal(response.status, 200, `GET ${pathname} 失败`);
  return response.json();
}

async function findDirectConversation(token: string, peerId: string): Promise<any> {
  const bootstrap = await get(token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === peerId,
  );
  assert.ok(conversation, `演示数据里找不到和 ${peerId} 的单聊`);
  return conversation;
}

type Waiter = {
  type: string;
  resolve: (event: any) => void;
  timer: NodeJS.Timeout;
};

/** 测试用 WebSocket 客户端：缓冲收到的消息再按类型取，避免丢早期事件。 */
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

async function closeClients(...clients: TestClient[]): Promise<void> {
  await Promise.all(clients.map((client) => client.close()));
  await sleep(100);
}

/** 发起并接通一通 1:1 通话，返回双方和 callId。 */
async function establishCall(
  a: { token: string },
  b: { token: string },
): Promise<{ wsA: TestClient; wsB: TestClient; callId: string }> {
  const conversation = await findDirectConversation(a.token, "u_su");
  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  const ringingPromise = wsA.waitFor("call:ringing");
  const incomingPromise = wsB.waitFor("call:incoming");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "audio",
  });
  const ringing = await ringingPromise;
  const incoming = await incomingPromise;
  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: incoming.callId });
  assert.equal((await acceptedPromise).callId, ringing.callId);
  await sleep(100);
  return { wsA, wsB, callId: ringing.callId };
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-call-resilience-"));
  overrideEnv("CALL_DISCONNECT_GRACE_MS", String(DISCONNECT_GRACE_MS));
  // 推送的 VAPID 密钥写到临时目录；发送实现换成内存丢弃，测试不访问外网。
  overrideEnv("PUSH_CONFIG_FILE", path.join(tmp, "push.json"));
  __resetPushConfigForTests();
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

test("接通的通话断线后在宽限期内重连，不会被中断", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const { wsA, wsB, callId } = await establishCall(a, b);

  // 手机切后台 / 网络瞬断：B 的连接断开。
  await wsB.close();
  await sleep(400);
  assert.equal(
    wsA.has("call:ended"),
    false,
    `宽限期内不该结束通话：${JSON.stringify(wsA.all())}`,
  );

  // 重连（宽限期内）：应该继续刚才的通话，而不是收到 call:ended。
  const wsB2 = await connect(b.token);
  await sleep(DISCONNECT_GRACE_MS + 800);
  assert.equal(
    wsA.has("call:ended"),
    false,
    `重连后宽限定时器应被取消：${JSON.stringify(wsA.all())}`,
  );

  // 收尾：主叫挂断，对方收到 hangup。
  const endedPromise = wsB2.waitFor("call:ended");
  wsA.send({ type: "call:end", callId });
  assert.equal((await endedPromise).callId, callId);
  await closeClients(wsA, wsB2);
});

test("断线超过宽限仍未回来：对方收到 call:ended(offline)，记录为中断", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const { wsA, wsB, callId } = await establishCall(a, b);

  const closedAt = Date.now();
  await wsB.close();
  const ended = await wsA.waitFor("call:ended", 5_000);
  assert.equal(ended.callId, callId);
  assert.equal(ended.reason, "offline");
  assert.ok(
    Date.now() - closedAt >= DISCONNECT_GRACE_MS - 150,
    `call:ended 应在宽限期之后才到达，实际 ${Date.now() - closedAt}ms`,
  );

  const recordEvent = await wsA.waitFor("message:new", 3_000);
  const record = JSON.parse(recordEvent.message.content);
  assert.equal(record.status, "interrupted");
  assert.equal(record.callType, "audio");

  await closeClients(wsA);
});

test("被叫在响铃中掉线：来电保留并发推送，重新上线后补送并可接听", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await findDirectConversation(a.token, "u_su");
  // 被叫已开启离线来电提醒（有推送订阅），掉线时才收得到推送。
  savePushSubscription(app.db, "u_su", {
    endpoint: "https://push.example.test/u_su-ringing",
    keys: { p256dh: "p256dh-u_su", auth: "auth-u_su" },
  });
  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  const ringingPromise = wsA.waitFor("call:ringing");
  const incomingPromise = wsB.waitFor("call:incoming");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "video",
  });
  const ringing = await ringingPromise;
  const incoming = await incomingPromise;
  assert.equal(incoming.callId, ringing.callId);
  assert.notEqual(ringing.peerOffline, true, "被叫在线时不是离线来电");

  // 被叫在响铃时关掉页面 / 锁屏：不能立刻结束，主叫继续响铃。
  await wsB.close();
  await sleep(300);
  assert.equal(
    wsA.has("call:ended"),
    false,
    `被叫掉线不该立刻结束来电：${JSON.stringify(wsA.all())}`,
  );

  // 同时补一条来电推送，让页面已经关掉的用户也能被系统通知叫回来。
  const pushes = await takePushPayloads();
  const callPush = pushes.find(
    (payload: any) => payload.kind === "call" && payload.callId === ringing.callId,
  );
  assert.ok(callPush, "被叫响铃中掉线应补发一条来电推送");

  // 重新打开 App（新连接）：上线补送同一通来电，可以正常接听。
  const wsB2 = await connect(b.token);
  const delivered = await wsB2.waitFor("call:incoming");
  assert.equal(delivered.callId, ringing.callId);
  assert.equal(delivered.offline, true);

  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB2.send({ type: "call:accept", callId: delivered.callId });
  assert.equal((await acceptedPromise).callId, ringing.callId);

  const endedPromise = wsB2.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: ringing.callId });
  assert.equal((await endedPromise).reason, "hangup");
  await closeClients(wsA, wsB2);
});

test("媒体一直没连通就挂断：记录写「未能接通」，时长 0", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const { wsA, wsB, callId } = await establishCall(a, b);

  // 接通看门狗失败：客户端带 reason:"failed" 挂断（双方都点过接听）。
  const recordPromise = wsA.waitFor("message:new", 4_000);
  wsA.send({ type: "call:end", callId, reason: "failed" });
  const record = JSON.parse((await recordPromise).message.content);
  assert.equal(record.status, "failed");
  assert.equal(record.duration, 0, "没接通就不能记成有时长");

  await closeClients(wsA, wsB);
});

test("离线呼叫时 peerCanReceivePush 如实告诉主叫对方能不能收到提醒", async () => {
  const a = await login("13800000001");
  const conversation = await findDirectConversation(a.token, "u_chen");
  const wsA = await connect(a.token);

  // 对方离线且没有推送订阅：不能承诺「已发送来电提醒」。
  const firstRinging = wsA.waitFor("call:ringing");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "audio",
  });
  const ringingWithoutPush = await firstRinging;
  assert.equal(ringingWithoutPush.peerOffline, true);
  assert.equal(ringingWithoutPush.peerCanReceivePush, false);
  wsA.send({ type: "call:end", callId: ringingWithoutPush.callId });
  await sleep(100);

  // 对方开启离线来电提醒（有推送订阅）之后：主叫可以显示「已发送提醒」。
  savePushSubscription(app.db, "u_chen", {
    endpoint: "https://push.example.test/u_chen",
    keys: { p256dh: "p256dh-u_chen", auth: "auth-u_chen" },
  });
  const secondRinging = wsA.waitFor("call:ringing");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "audio",
  });
  const ringingWithPush = await secondRinging;
  assert.equal(ringingWithPush.peerOffline, true);
  assert.equal(ringingWithPush.peerCanReceivePush, true);
  wsA.send({ type: "call:end", callId: ringingWithPush.callId });
  await sleep(100);

  await __flushPushForTests();
  await closeClients(wsA);
});
