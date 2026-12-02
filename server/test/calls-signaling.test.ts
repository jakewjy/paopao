/**
 * 方案 D（通话接通提速）的服务端测试：
 * 1. `call:invite` 支持客户端预生成 callId（省掉「等 call:ringing 才发 offer」的一个 RTT）；
 * 2. 非法/缺失/与已有通话冲突时回退服务端 `call_${randomUUID()}`，绝不覆盖已有通话；
 * 3. 客户端 invite 后立刻发 offer 时，被叫收包顺序保证是 `call:incoming` → `webrtc:offer`；
 * 4. 旧客户端不传 callId 的行为完全不变。
 *
 * 用独立临时库 + listen(0) 独立端口，不碰 .data/paopao.db，也不影响正在跑的服务。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

const TEST_PASSWORD = "test-pass-123";
/** 服务端认可的客户端 callId 格式：call_ + uuid v4。 */
const CALL_ID_PATTERN =
  /^call_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

function clientCallId(): string {
  return `call_${randomUUID()}`;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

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

async function register(
  phone: string,
  name: string,
): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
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
  assert.equal(response.status, 200, `POST ${pathname} 失败`);
  return response.json();
}

/** 取演示数据里与某个用户的直聊会话。 */
async function directConversation(token: string, peerId: string): Promise<any> {
  const bootstrap = await get(token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === peerId,
  );
  assert.ok(conversation, `找不到与 ${peerId} 的直聊会话`);
  return conversation;
}

type Waiter = {
  type: string;
  resolve: (event: any) => void;
  timer: NodeJS.Timeout;
};

/**
 * 测试用 WS 客户端：按到达顺序记录所有事件，再按类型取出。
 * `all` 保留完整顺序，用来断言「先 call:incoming 再 webrtc:offer」。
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

  waitFor(type: string, timeout = 5_000): Promise<any> {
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

  hasError(): boolean {
    return this.all.some((event) => event.type === "error");
  }

  eventTypes(): string[] {
    return this.all.map((event) => event.type);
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

/** 关闭连接后给服务端一点时间处理 close（清掉内存里的通话），避免污染下一个用例。 */
async function closeClients(...clients: TestClient[]): Promise<void> {
  await Promise.all(clients.map((client) => client.close()));
  await sleep(100);
}

/** 本文件要覆盖的环境变量，结束后原样恢复，避免影响其它测试。 */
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

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-calls-signaling-"));
  // 离线来电会触发 Web Push；VAPID 密钥写临时目录，不读/写工作区 .data/push.json。
  overrideEnv("PUSH_CONFIG_FILE", path.join(tmp, "push.json"));
  app = createApp({ dbPath: path.join(tmp, "test.db") });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  restoreEnv();
  rmSync(tmp, { recursive: true, force: true });
});

test("采用客户端预生成的 callId：ringing / incoming 是同一个 id", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await directConversation(a.token, "u_su");

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  const id = clientCallId();
  const ringingPromise = wsA.waitFor("call:ringing");
  const incomingPromise = wsB.waitFor("call:incoming");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "video",
    callId: id,
  });
  const [ringing, incoming] = await Promise.all([ringingPromise, incomingPromise]);

  assert.equal(ringing.callId, id, "call:ringing 应回客户端约定的 callId");
  assert.equal(incoming.callId, id, "call:incoming 也应使用同一个 callId");
  assert.equal(incoming.callType, "video");
  assert.equal(wsA.hasError(), false);

  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: id });
  assert.equal((await acceptedPromise).callId, id);

  const endedPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: id });
  assert.equal((await endedPromise).reason, "hangup");

  await closeClients(wsA, wsB);
});

test("缺失/非法的 callId 回退到服务端生成的 call_<uuid>", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await directConversation(a.token, "u_su");

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  const cases: Array<[string, unknown]> = [
    ["缺失", undefined],
    ["空串", ""],
    ["格式不对", "call_123"],
    ["不是 call_ 前缀", `uuid_${randomUUID()}`],
    ["非字符串", 42],
    ["uuid 里混入非法字符", "call_00000000-0000-0000-0000-00000000000Z"],
  ];
  for (const [label, callId] of cases) {
    const ringingPromise = wsA.waitFor("call:ringing");
    const incomingPromise = wsB.waitFor("call:incoming");
    wsA.send({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "audio",
      ...(callId === undefined ? {} : { callId }),
    });
    const [ringing, incoming] = await Promise.all([ringingPromise, incomingPromise]);

    assert.match(ringing.callId, CALL_ID_PATTERN, `${label}：应回退生成合法 callId`);
    if (typeof callId === "string" && callId) {
      assert.notEqual(ringing.callId, callId, `${label}：不能直接采用非法 callId`);
    }
    assert.equal(incoming.callId, ringing.callId, `${label}：incoming 与 ringing 一致`);

    // 主叫取消响铃，清理这一通再看下一个子用例。
    const endedPromise = wsB.waitFor("call:ended");
    wsA.send({ type: "call:end", callId: ringing.callId });
    assert.equal((await endedPromise).reason, "hangup");
  }

  assert.equal(wsA.hasError(), false, `不该收到错误：${JSON.stringify(wsA.all)}`);
  await closeClients(wsA, wsB);
});

test("客户端 callId 与已有通话冲突时回退，且不覆盖已有通话", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");
  const d = await register("13911112222", "测试丁");
  const conversationAB = await directConversation(a.token, "u_su");
  const created = await post(c.token, "/api/conversations", {
    phone: d.user.phone,
  });
  const conversationCD = created.conversation;
  assert.ok(conversationCD?.id, "应能创建 陈默 ↔ 测试丁 的直聊会话");

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  const wsC = await connect(c.token);
  const wsD = await connect(d.token);

  // 第一通：A → B，使用 callId = conflictId，保持响铃中（不接听）。
  const conflictId = clientCallId();
  const ringingAPromise = wsA.waitFor("call:ringing");
  const incomingBPromise = wsB.waitFor("call:incoming");
  wsA.send({
    type: "call:invite",
    conversationId: conversationAB.id,
    callType: "video",
    callId: conflictId,
  });
  const [ringingA, incomingB] = await Promise.all([
    ringingAPromise,
    incomingBPromise,
  ]);
  assert.equal(ringingA.callId, conflictId);
  assert.equal(incomingB.callId, conflictId);

  // 第二通：C → D 故意复用同一个 callId，服务端必须回退生成新 id。
  const ringingCPromise = wsC.waitFor("call:ringing");
  wsC.send({
    type: "call:invite",
    conversationId: conversationCD.id,
    callType: "audio",
    callId: conflictId,
  });
  const ringingC = await ringingCPromise;
  assert.notEqual(ringingC.callId, conflictId, "冲突的 callId 不能被复用");
  assert.match(ringingC.callId, CALL_ID_PATTERN);
  const incomingD = await wsD.waitFor("call:incoming");
  assert.equal(incomingD.callId, ringingC.callId);

  // 第一通仍然完好：B 接听后 A 能收到 accepted（说明没被第二通覆盖/删掉）。
  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: conflictId });
  const accepted = await acceptedPromise;
  assert.equal(accepted.callId, conflictId);

  // 清理两通通话。
  const endedPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: conflictId });
  await endedPromise;
  const endedDPromise = wsD.waitFor("call:ended");
  wsC.send({ type: "call:end", callId: ringingC.callId });
  await endedDPromise;

  assert.equal(wsA.hasError(), false);
  assert.equal(wsC.hasError(), false);
  await closeClients(wsA, wsB, wsC, wsD);
});

test("被叫先收 call:incoming，再收主叫紧跟着发出的 webrtc:offer", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await directConversation(a.token, "u_su");

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  // 方案 D 的关键路径：不等 call:ringing，连发 invite + offer。
  const id = clientCallId();
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "video",
    callId: id,
  });
  wsA.send({
    type: "webrtc:offer",
    callId: id,
    sdp: { type: "offer", sdp: "v=0\r\n" },
  });

  const incoming = await wsB.waitFor("call:incoming");
  const offer = await wsB.waitFor("webrtc:offer");
  assert.equal(incoming.callId, id);
  assert.equal(offer.callId, id);
  assert.equal(offer.sdp.type, "offer");
  assert.equal(offer.fromUserId, "u_lin");

  const types = wsB.eventTypes();
  const incomingIndex = types.indexOf("call:incoming");
  const offerIndex = types.indexOf("webrtc:offer");
  assert.ok(incomingIndex !== -1 && offerIndex !== -1);
  assert.ok(
    incomingIndex < offerIndex,
    `被叫收包顺序应为 call:incoming → webrtc:offer，实际：${types.join(" → ")}`,
  );

  // 清理：主叫取消还在响的呼叫。
  const endedPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: id });
  assert.equal((await endedPromise).reason, "hangup");

  assert.equal(wsA.hasError(), false);
  await closeClients(wsA, wsB);
});

test("旧客户端不传 callId：服务端生成 id，在线接听流程照旧", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await directConversation(a.token, "u_su");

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

  assert.match(ringing.callId, CALL_ID_PATTERN, "旧客户端应拿到服务端生成的 callId");
  assert.equal(incoming.callId, ringing.callId);
  assert.equal(incoming.fromUser.id, "u_lin");

  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: incoming.callId });
  assert.equal((await acceptedPromise).callId, ringing.callId);

  const endedPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: ringing.callId });
  assert.equal((await endedPromise).reason, "hangup");
  assert.equal(wsA.hasError(), false);

  await closeClients(wsA, wsB);
});

test("invite 带 early:true 时，call:incoming.early 透传为 true（方案 B 能力协商）", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await directConversation(a.token, "u_su");

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  const id = clientCallId();
  const ringingPromise = wsA.waitFor("call:ringing");
  const incomingPromise = wsB.waitFor("call:incoming");
  wsA.send({
    type: "call:invite",
    conversationId: conversation.id,
    callType: "video",
    callId: id,
    early: true,
  });
  const [ringing, incoming] = await Promise.all([ringingPromise, incomingPromise]);

  assert.equal(ringing.callId, id);
  // call:ringing 的语义不变（不新增 early），只有被叫的 call:incoming 带能力声明。
  assert.equal(ringing.early, undefined);
  assert.equal(incoming.callId, id);
  assert.equal(incoming.early, true, "被叫应收到主叫的 early 能力声明");

  // early 只影响被叫是否提前协商；接听/挂断仍走同一套事件。
  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: id });
  assert.equal((await acceptedPromise).callId, id);
  const endedPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: id });
  assert.equal((await endedPromise).reason, "hangup");

  assert.equal(wsA.hasError(), false);
  await closeClients(wsA, wsB);
});

test("旧客户端不带 early（或传非 true 值）时 incoming.early === false，接听流程不变", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const conversation = await directConversation(a.token, "u_su");

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  const cases: Array<[string, Record<string, unknown>]> = [
    ["不带 early 字段", {}],
    ["early 是非布尔真值", { early: "true" }],
    ["early 显式 false", { early: false }],
  ];
  for (const [label, extra] of cases) {
    const id = clientCallId();
    const ringingPromise = wsA.waitFor("call:ringing");
    const incomingPromise = wsB.waitFor("call:incoming");
    wsA.send({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "audio",
      callId: id,
      ...extra,
    });
    const [ringing, incoming] = await Promise.all([
      ringingPromise,
      incomingPromise,
    ]);
    assert.equal(ringing.callId, id);
    assert.equal(incoming.callId, id);
    assert.equal(incoming.early, false, `${label}：被叫应拿到 early:false`);

    // 旧行为回归：接听后主叫收到 accepted，挂断后对方收到 ended。
    const acceptedPromise = wsA.waitFor("call:accepted");
    wsB.send({ type: "call:accept", callId: ringing.callId });
    assert.equal((await acceptedPromise).callId, ringing.callId);
    const endedPromise = wsB.waitFor("call:ended");
    wsA.send({ type: "call:end", callId: ringing.callId });
    assert.equal((await endedPromise).reason, "hangup");
  }

  assert.equal(wsA.hasError(), false);
  await closeClients(wsA, wsB);
});

test("离线来电补送也携带 early：主叫声明 true / 旧主叫 false", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");
  const conversationB = await directConversation(a.token, "u_su");
  const conversationC = await directConversation(a.token, "u_chen");

  const wsA = await connect(a.token);

  // 场景 1：B 离线，主叫声明 early:true → B 上线补送 early:true。
  const idB = clientCallId();
  const ringingBPromise = wsA.waitFor("call:ringing");
  wsA.send({
    type: "call:invite",
    conversationId: conversationB.id,
    callType: "video",
    callId: idB,
    early: true,
  });
  const ringingB = await ringingBPromise;
  assert.equal(ringingB.peerOffline, true);

  const wsB = await connect(b.token);
  const incomingB = await wsB.waitFor("call:incoming");
  assert.equal(incomingB.callId, idB);
  assert.equal(incomingB.offline, true);
  assert.equal(incomingB.early, true, "离线补送也要带主叫的 early 声明");

  const acceptedPromise = wsA.waitFor("call:accepted");
  wsB.send({ type: "call:accept", callId: idB });
  assert.equal((await acceptedPromise).callId, idB);
  const endedBPromise = wsB.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: idB });
  assert.equal((await endedBPromise).reason, "hangup");
  await closeClients(wsB);

  // 场景 2：C 离线，旧主叫不带 early → C 上线补送 early:false。
  const idC = clientCallId();
  const ringingCPromise = wsA.waitFor("call:ringing");
  wsA.send({
    type: "call:invite",
    conversationId: conversationC.id,
    callType: "audio",
    callId: idC,
  });
  const ringingC = await ringingCPromise;
  assert.equal(ringingC.peerOffline, true);

  const wsC = await connect(c.token);
  const incomingC = await wsC.waitFor("call:incoming");
  assert.equal(incomingC.callId, idC);
  assert.equal(incomingC.offline, true);
  assert.equal(incomingC.early, false);

  // 主叫取消还在响的离线呼叫。
  const endedCPromise = wsC.waitFor("call:ended");
  wsA.send({ type: "call:end", callId: idC });
  assert.equal((await endedCPromise).reason, "hangup");

  assert.equal(wsA.hasError(), false);
  await closeClients(wsA, wsC);
});

