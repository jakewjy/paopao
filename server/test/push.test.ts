import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { generateVAPIDKeys } from "web-push";
import { createApp, __setPushEndpointValidatorForTests } from "../src/http.ts";
import { listPushSubscriptions } from "../src/db.ts";
// 离线测试：订阅夹具用不解析的假域名，把真实 DNS 校验换成直通。
__setPushEndpointValidatorForTests(async () => {});
import {
  __buildPushRequestForTests,
  __flushPushForTests,
  __resetPushConfigForTests,
  __setPushTransportForTests,
  getPushPublicKey,
  isPushEnabled,
  notifyCallPush,
  notifyMissedCallPush,
  removePushSubscription,
  savePushSubscription,
  sendTestPush,
  type PushSubscriptionInput,
} from "../src/push.ts";
import type { User } from "../src/types.ts";

/**
 * Web Push 测试：
 * - 不访问外网：所有发送都通过 __setPushTransportForTests 换成假 transport；
 * - 不碰真实数据：临时目录 + 独立 DB；
 * - VAPID 优先用测试环境变量，另有一个用例验证 PUSH_CONFIG_FILE 持久化 / 重启复用。
 */

const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-push-test-"));

/** 测试用的 VAPID 密钥（进程内固定，方便断言公钥接口）。 */
const envKeys = generateVAPIDKeys();
const envConfigFile = path.join(tmp, "push-env.json");
const generatedConfigFile = path.join(tmp, "push-generated.json");

process.env.PUSH_CONFIG_FILE = envConfigFile;
process.env.VAPID_PUBLIC_KEY = envKeys.publicKey;
process.env.VAPID_PRIVATE_KEY = envKeys.privateKey;
process.env.VAPID_SUBJECT = "mailto:push-test@paopao.local";

const MAIN_PHONE = "13900009901";
const OTHER_PHONE = "13900009902";
const TEST_PASSWORD = "push-test-123";

let app: ReturnType<typeof createApp>;
let base = "";
let token = "";
let userId = "";
let otherToken = "";
let otherUserId = "";

type ApiResult = { status: number; data: any };

async function register(phone: string): Promise<{ token: string; user: User }> {
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone,
      name: `推送 ${phone.slice(-4)}`,
      password: TEST_PASSWORD,
    }),
  });
  assert.equal(response.status, 200, "注册测试账号失败");
  return (await response.json()) as { token: string; user: User };
}

async function api(
  method: "GET" | "POST",
  pathname: string,
  body?: unknown,
  authToken: string | null = token,
): Promise<ApiResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data: any = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { status: response.status, data };
}

/**
 * 假订阅：p256dh 用一对真实 P-256 公钥（web-push 加密要求是合法 EC 点），
 * auth 用 16 字节随机数的 base64url；endpoint 只在本机断言里出现，不会真的请求。
 * 2026-11-30：订阅接口现在会做真实 DNS 校验，假域名（push.example.test）过不了，
 * 离线测试用 __setPushEndpointValidatorForTests 换成直通的校验器。
 */
function fakeSubscription(endpoint?: string): PushSubscriptionInput {
  const userKey = generateVAPIDKeys();
  return {
    endpoint:
      endpoint ??
      `https://push.example.test/sub/${randomBytes(8).toString("hex")}`,
    keys: {
      p256dh: userKey.publicKey,
      auth: randomBytes(16).toString("base64url"),
    },
  };
}

function fakeFromUser(): User {
  return {
    id: "u_push_from",
    phone: "13900009999",
    name: "苏晚",
    avatarColor: "#FF2D55",
    bio: "",
    hasPassword: true,
    onboardingSeen: true,
  };
}

/** 推送服务返回 404/410：模拟浏览器已经注销了订阅。 */
function pushServiceError(statusCode: number): Error {
  return Object.assign(new Error(`push service ${statusCode}`), { statusCode });
}

test.before(async () => {
  app = createApp({ dbPath: path.join(tmp, "push-test.db") });
  await new Promise<void>((resolve) => {
    app.server.listen(0, "127.0.0.1", resolve);
  });
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
  const main = await register(MAIN_PHONE);
  token = main.token;
  userId = main.user.id;
  const other = await register(OTHER_PHONE);
  otherToken = other.token;
  otherUserId = other.user.id;
});

test.after(async () => {
  __setPushTransportForTests(null);
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("推送配置接口返回 VAPID 公钥与启用状态", async () => {
  assert.equal(isPushEnabled(), true);
  assert.equal(getPushPublicKey(), envKeys.publicKey);

  const result = await api("GET", "/api/push/config");
  assert.equal(result.status, 200);
  assert.equal(result.data.enabled, true);
  assert.equal(result.data.publicKey, envKeys.publicKey);
});

test("web-push 能生成带 VAPID 授权头、TTL 和加密 body 的请求", () => {
  const subscription = fakeSubscription();
  const payload = JSON.stringify({
    kind: "call",
    title: "📞 苏晚 来电",
    body: "邀请你视频通话 · 点击打开泡泡接听",
  });
  const details = __buildPushRequestForTests(subscription, payload, 120);

  assert.equal(details.method, "POST");
  assert.equal(details.endpoint, subscription.endpoint);
  // VAPID：aes128gcm 下的标准形式是 "vapid t=<jwt>, k=<公钥>"。
  assert.match(String(details.headers.Authorization), /^vapid t=.+, k=.+/);
  assert.equal(String(details.headers.TTL), "120");
  assert.equal(details.headers["Content-Encoding"], "aes128gcm");
  assert.ok(Number(details.headers["Content-Length"]) > 0);
  assert.ok(details.body instanceof Buffer);
  assert.ok(details.body.length > 0);
});

test("VAPID 密钥持久化到 PUSH_CONFIG_FILE 并在重启后复用", () => {
  const saved = {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
    subject: process.env.VAPID_SUBJECT,
    configFile: process.env.PUSH_CONFIG_FILE,
  };
  const restore = (key: string, value: string | undefined): void => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  try {
    // 没有环境变量时：首次使用生成密钥并落盘。
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
    process.env.PUSH_CONFIG_FILE = generatedConfigFile;
    __resetPushConfigForTests();

    const firstPublicKey = getPushPublicKey();
    assert.ok(firstPublicKey && firstPublicKey.length > 20);
    assert.equal(isPushEnabled(), true);

    const parsed = JSON.parse(readFileSync(generatedConfigFile, "utf8")) as {
      publicKey: string;
      privateKey: string;
      subject: string;
    };
    assert.equal(parsed.publicKey, firstPublicKey);
    assert.ok(parsed.privateKey.length > 20);
    assert.equal(parsed.subject, "mailto:paopao@paopao.app");
    // 私钥文件权限必须是 0600。
    assert.equal(statSync(generatedConfigFile).mode & 0o777, 0o600);

    // 模拟服务重启：清掉进程内缓存后应该重新读到同一把公钥。
    __resetPushConfigForTests();
    assert.equal(getPushPublicKey(), firstPublicKey);

    // 环境变量仍然优先于密钥文件（临时切回 env，确认不走文件）。
    process.env.VAPID_PUBLIC_KEY = envKeys.publicKey;
    process.env.VAPID_PRIVATE_KEY = envKeys.privateKey;
    process.env.VAPID_SUBJECT = "mailto:push-test@paopao.local";
    __resetPushConfigForTests();
    assert.equal(getPushPublicKey(), envKeys.publicKey);
  } finally {
    restore("VAPID_PUBLIC_KEY", saved.publicKey);
    restore("VAPID_PRIVATE_KEY", saved.privateKey);
    restore("VAPID_SUBJECT", saved.subject);
    restore("PUSH_CONFIG_FILE", saved.configFile);
    __resetPushConfigForTests();
  }
});

test("订阅接口：新增 / 重复订阅更新 / 注销 / 鉴权与参数校验", async () => {
  const subscription = fakeSubscription();

  let result = await api("POST", "/api/push/subscribe", subscription);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { ok: true });
  let rows = listPushSubscriptions(app.db, userId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].endpoint, subscription.endpoint);
  assert.equal(rows[0].p256dh, subscription.keys.p256dh);

  // 同一个 endpoint 再订阅一次（浏览器轮换了密钥）：更新而不是新增。
  const rotated = fakeSubscription(subscription.endpoint);
  result = await api("POST", "/api/push/subscribe", rotated);
  assert.equal(result.status, 200);
  rows = listPushSubscriptions(app.db, userId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].p256dh, rotated.keys.p256dh);
  assert.equal(rows[0].authKey, rotated.keys.auth);

  // 未登录要 401。
  const anonymous = await api("POST", "/api/push/subscribe", fakeSubscription(), null);
  assert.equal(anonymous.status, 401);

  // 非法 endpoint / 密钥一律 400。
  const invalidBodies: unknown[] = [
    { endpoint: "http://push.example.test/not-https", keys: subscription.keys },
    { endpoint: "not a url", keys: subscription.keys },
    { endpoint: subscription.endpoint, keys: {} },
    { endpoint: subscription.endpoint, keys: { p256dh: "", auth: "" } },
    { endpoint: subscription.endpoint, keys: { p256dh: "not base64!", auth: "ok" } },
  ];
  for (const body of invalidBodies) {
    const invalid = await api("POST", "/api/push/subscribe", body);
    assert.equal(invalid.status, 400, `应当拒绝非法订阅：${JSON.stringify(body)}`);
  }

  // 注销后再查已删干净；未登录注销也要 401。
  result = await api("POST", "/api/push/unsubscribe", { endpoint: subscription.endpoint });
  assert.equal(result.status, 200);
  assert.equal(listPushSubscriptions(app.db, userId).length, 0);
  const anonymousUnsubscribe = await api(
    "POST",
    "/api/push/unsubscribe",
    { endpoint: subscription.endpoint },
    null,
  );
  assert.equal(anonymousUnsubscribe.status, 401);
});

test("sendTestPush：无订阅返回 0，有订阅返回成功条数", async () => {
  assert.equal(await sendTestPush(app.db, userId), 0);

  const subscriptions = [fakeSubscription(), fakeSubscription()];
  for (const subscription of subscriptions) {
    savePushSubscription(app.db, userId, subscription);
  }
  // 另一个账号的订阅不能被算进来。
  savePushSubscription(app.db, otherUserId, fakeSubscription());

  const delivered: string[] = [];
  __setPushTransportForTests(async (delivery) => {
    delivered.push(delivery.endpoint);
  });
  try {
    const sent = await sendTestPush(app.db, userId);
    assert.equal(sent, 2);
    assert.deepEqual(delivered.sort(), subscriptions.map((item) => item.endpoint).sort());
  } finally {
    __setPushTransportForTests(null);
  }

  for (const subscription of subscriptions) {
    removePushSubscription(app.db, userId, subscription.endpoint);
  }
  for (const row of listPushSubscriptions(app.db, otherUserId)) {
    removePushSubscription(app.db, otherUserId, row.endpoint);
  }
});

test("推送服务返回 404/410 时删除失效订阅，其它错误保留订阅", async () => {
  for (const statusCode of [404, 410]) {
    const subscription = fakeSubscription();
    savePushSubscription(app.db, userId, subscription);
    __setPushTransportForTests(async () => {
      throw pushServiceError(statusCode);
    });
    try {
      const sent = await sendTestPush(app.db, userId);
      assert.equal(sent, 0);
      assert.equal(
        listPushSubscriptions(app.db, userId).length,
        0,
        `${statusCode} 应当删除订阅`,
      );
    } finally {
      __setPushTransportForTests(null);
    }
  }

  // 500 / 网络错误只是这次没发出去，订阅要保留（可能只是推送服务临时抖动）。
  const subscription = fakeSubscription();
  savePushSubscription(app.db, userId, subscription);
  __setPushTransportForTests(async () => {
    throw pushServiceError(500);
  });
  try {
    const sent = await sendTestPush(app.db, userId);
    assert.equal(sent, 0);
    assert.equal(listPushSubscriptions(app.db, userId).length, 1);
  } finally {
    __setPushTransportForTests(null);
    removePushSubscription(app.db, userId, subscription.endpoint);
  }
});

test("来电 / 未接来电推送的 payload 与 TTL 符合契约", async () => {
  const subscription = fakeSubscription();
  savePushSubscription(app.db, userId, subscription);
  const seen: Array<{ payload: any; ttl: number; endpoint: string }> = [];
  __setPushTransportForTests(async (delivery) => {
    seen.push({
      payload: JSON.parse(delivery.payload),
      ttl: delivery.ttl,
      endpoint: delivery.endpoint,
    });
  });
  const fromUser = fakeFromUser();

  try {
    // 1:1 来电：fire-and-forget，调用后不 await 发送本身。
    notifyCallPush(app.db, {
      toUserId: userId,
      fromUser,
      callType: "video",
      conversationId: "c_push_1",
      callId: "call_push_1",
    });
    await __flushPushForTests();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].endpoint, subscription.endpoint);
    assert.equal(seen[0].ttl, 120);
    assert.deepEqual(seen[0].payload, {
      kind: "call",
      title: "📞 苏晚 来电",
      body: "邀请你视频通话 · 点击打开泡泡接听",
      callId: "call_push_1",
      conversationId: "c_push_1",
      callType: "video",
      tag: "paopao-call-call_push_1",
    });

    // 未接来电：TTL 更长，tag 按会话去重。
    notifyMissedCallPush(app.db, {
      toUserId: userId,
      fromUser,
      callType: "audio",
      conversationId: "c_push_1",
    });
    await __flushPushForTests();
    assert.equal(seen.length, 2);
    assert.equal(seen[1].ttl, 600);
    assert.deepEqual(seen[1].payload, {
      kind: "missed-call",
      title: "未接来电 · 苏晚",
      body: "语音通话 · 点击打开泡泡回拨",
      conversationId: "c_push_1",
      callType: "audio",
      tag: "paopao-missed-c_push_1",
    });

    // 群通话：title 用群名。
    notifyCallPush(app.db, {
      toUserId: userId,
      fromUser,
      callType: "audio",
      conversationId: "c_push_group",
      callId: "call_push_group",
      groupName: "周末小分队",
    });
    await __flushPushForTests();
    assert.equal(seen.length, 3);
    assert.equal(seen[2].ttl, 120);
    assert.equal(seen[2].payload.title, "周末小分队 群语音通话");
    assert.equal(seen[2].payload.tag, "paopao-call-call_push_group");

    // 测试推送：TTL 60。
    const sent = await sendTestPush(app.db, userId);
    assert.equal(sent, 1);
    assert.equal(seen.length, 4);
    assert.equal(seen[3].ttl, 60);
    assert.deepEqual(seen[3].payload, {
      kind: "test",
      title: "泡泡推送测试",
      body: "离线提醒已开启（来电 + 新消息）",
      tag: "paopao-test",
    });
  } finally {
    __setPushTransportForTests(null);
    removePushSubscription(app.db, userId, subscription.endpoint);
  }
});

test("推送发送失败不会抛到通话主流程（notify* 是 fire-and-forget）", async () => {
  const subscription = fakeSubscription();
  savePushSubscription(app.db, userId, subscription);
  __setPushTransportForTests(async () => {
    throw new Error("network down");
  });
  try {
    assert.doesNotThrow(() =>
      notifyCallPush(app.db, {
        toUserId: userId,
        fromUser: fakeFromUser(),
        callType: "audio",
        conversationId: "c_push_2",
      }),
    );
    assert.doesNotThrow(() =>
      notifyMissedCallPush(app.db, {
        toUserId: userId,
        fromUser: fakeFromUser(),
        callType: "video",
        conversationId: "c_push_2",
      }),
    );
    await __flushPushForTests();
    // 网络错误不删订阅。
    assert.equal(listPushSubscriptions(app.db, userId).length, 1);
  } finally {
    __setPushTransportForTests(null);
    removePushSubscription(app.db, userId, subscription.endpoint);
  }
});

test("POST /api/push/test 返回成功条数（无订阅时 sent=0）", async () => {
  const empty = await api("POST", "/api/push/test");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data, { ok: true, sent: 0 });

  const subscription = fakeSubscription();
  savePushSubscription(app.db, userId, subscription);
  __setPushTransportForTests(async () => {
    // 成功送达。
  });
  try {
    const result = await api("POST", "/api/push/test", undefined, otherToken);
    // otherToken 没有订阅，替主账号测一次。
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { ok: true, sent: 0 });

    const mainResult = await api("POST", "/api/push/test");
    assert.equal(mainResult.status, 200);
    assert.deepEqual(mainResult.data, { ok: true, sent: 1 });
  } finally {
    __setPushTransportForTests(null);
    removePushSubscription(app.db, userId, subscription.endpoint);
  }
});
