/**
 * 多设备登录会话（user_sessions）的契约测试。
 *
 * 多设备同步的前提是「同一账号可以在多台设备同时在线」，而安全的前提是
 * 「每一台都能单独下线，不用改密码把其它设备一起踢掉」。这两条互为表里，
 * 所以这里逐条锁住：
 *
 *  1. 同一账号登录两次 = 两条会话，两条 token 都能用；
 *  2. 下线其中一台 → 那台立刻 401，另一台照常；
 *  3. 「下线其它设备」保留当前这台；
 *  4. 不能下线别人的会话（404，不暴露存在性）；
 *  5. 升级兼容：改造前签发的老 token（没有 sid）仍然可用；
 *  6. IP 回给前端时打码，UA 不外泄。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import { signToken } from "../src/auth.ts";
import { deviceLabelFromUserAgent, maskIp } from "../src/deviceInfo.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";

type LoginResult = { token: string; user: any };

async function login(
  phone: string,
  ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
): Promise<LoginResult> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": ua },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (response.status === 404) {
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": ua },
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
    // 设过密码的账号不能再走固定验证码，用密码登录。
    const passwordLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": ua },
      body: JSON.stringify({ phone, password: TEST_PASSWORD }),
    });
    assert.equal(passwordLogin.status, 200);
    return passwordLogin.json() as Promise<LoginResult>;
  }
  assert.equal(response.status, 200);
  return response.json() as Promise<LoginResult>;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function listSessions(token: string) {
  const response = await fetch(`${base}/api/sessions`, { headers: auth(token) });
  assert.equal(response.status, 200);
  return (await response.json()) as {
    sessions: any[];
    currentSessionId: string | null;
  };
}

async function me(token: string) {
  const response = await fetch(`${base}/api/me`, { headers: auth(token) });
  return response.status;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-sessions-"));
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

test("同一账号多设备登录：各自独立成会话，都能正常用", async () => {
  const phone = "13800000021";
  const phoneLogin = await login(
    phone,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1",
  );
  const macLogin = await login(
    phone,
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  );

  assert.equal(await me(phoneLogin.token), 200);
  assert.equal(await me(macLogin.token), 200);

  const list = await listSessions(macLogin.token);
  const mine = list.sessions.filter((item) => !item.revoked);
  assert.equal(mine.length, 2, "两台设备应该是两条活跃会话");
  assert.ok(list.currentSessionId, "应当能识别当前设备");
  assert.equal(
    mine.filter((item) => item.current).length,
    1,
    "有且只有一条是「本机」",
  );
  const labels = mine.map((item) => item.label).sort();
  assert.ok(labels.includes("iPhone · Safari"), `设备标签应该认出来：${labels}`);
  assert.ok(labels.includes("Mac · Chrome"), `设备标签应该认出来：${labels}`);
  // IP 必须打码，不能把完整出口 IP 回给前端。
  for (const item of mine) {
    assert.ok(!/\d+\.\d+\.\d+\.\d+/.test(item.ip), `IP 应打码：${item.ip}`);
    assert.equal(item.userAgent, undefined, "不回传完整 UA");
  }
});

test("下线单台设备：那台立即 401，另一台不受影响", async () => {
  const phone = "13800000022";
  const a = await login(phone, "Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36");
  const b = await login(phone, "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36");

  const listA = await listSessions(a.token);
  const listB = await listSessions(b.token);
  const sidA = listA.currentSessionId!;
  const sidB = listB.currentSessionId!;
  assert.notEqual(sidA, sidB);

  // 用 B 把 A 下线。
  const revoked = await fetch(`${base}/api/sessions/${encodeURIComponent(sidA)}`, {
    method: "DELETE",
    headers: auth(b.token),
  });
  assert.equal(revoked.status, 200);
  const payload = (await revoked.json()) as any;
  assert.equal(payload.current, false, "下线的不是当前设备");

  assert.equal(await me(a.token), 401, "被下线的设备必须立刻失效");
  assert.equal(await me(b.token), 200, "另一台设备必须照常可用");

  const after = await listSessions(b.token);
  const active = after.sessions.filter((item) => !item.revoked);
  assert.equal(active.length, 1);
  assert.equal(active[0].id, sidB);
});

test("下线当前设备：返回 current，前端据此回登录页", async () => {
  const phone = "13800000023";
  const a = await login(phone);
  const list = await listSessions(a.token);
  const sid = list.currentSessionId!;

  const response = await fetch(`${base}/api/sessions/${encodeURIComponent(sid)}`, {
    method: "DELETE",
    headers: auth(a.token),
  });
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as any).current, true);
  assert.equal(await me(a.token), 401);
});

test("一键下线其它设备：保留当前这台", async () => {
  const phone = "13800000024";
  const phoneSession = await login(phone, "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Mobile Safari/604.1");
  const padSession = await login(phone, "Mozilla/5.0 (iPad; CPU OS 17_0) Version/17.0 Mobile Safari/604.1");
  const macSession = await login(phone, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126.0 Safari/537.36");

  const response = await fetch(`${base}/api/sessions/revoke-others`, {
    method: "POST",
    headers: auth(macSession.token),
  });
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.equal(body.revoked, 2, "另外两台应该被下线");

  assert.equal(await me(macSession.token), 200, "当前设备保留");
  assert.equal(await me(phoneSession.token), 401);
  assert.equal(await me(padSession.token), 401);
});

test("不能下线别人的设备，也不能探测别人的会话 id", async () => {
  const owner = await login("13800000025");
  const other = await login("13800000026");
  const ownerList = await listSessions(owner.token);
  const ownerSid = ownerList.currentSessionId!;

  const stolen = await fetch(
    `${base}/api/sessions/${encodeURIComponent(ownerSid)}`,
    { method: "DELETE", headers: auth(other.token) },
  );
  assert.equal(stolen.status, 404, "别人的会话应该 404，而不是 403（不暴露存在性）");
  assert.equal(await me(owner.token), 200, "不能被别人踢下线");

  const random = await fetch(`${base}/api/sessions/sess_not_a_real_one`, {
    method: "DELETE",
    headers: auth(other.token),
  });
  assert.equal(random.status, 404);
});

test("升级兼容：改造前签发的老 token（无 sid）仍然可用", async () => {
  const account = await login("13800000027");
  const legacy = signToken(account.user.id, 0);
  assert.equal(await me(legacy), 200, "老 token 不应该因为升级被踢下线");

  // 老 token 无法「保留当前设备」，所以不给它一键下线别人的能力。
  const response = await fetch(`${base}/api/sessions/revoke-others`, {
    method: "POST",
    headers: auth(legacy),
  });
  assert.equal(response.status, 400);
});

test("未登录不能看设备列表", async () => {
  const response = await fetch(`${base}/api/sessions`);
  assert.equal(response.status, 401);
});

test("设备标签与 IP 打码的纯函数行为", () => {
  assert.equal(
    deviceLabelFromUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1",
    ),
    "iPhone · Safari",
  );
  assert.equal(
    deviceLabelFromUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    ),
    "Mac · Chrome",
  );
  assert.equal(
    deviceLabelFromUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36"),
    "Android 手机 · Safari",
  );
  assert.equal(deviceLabelFromUserAgent(""), "未知设备");
  assert.equal(deviceLabelFromUserAgent(undefined), "未知设备");

  // 文档保留 IP：测试不依赖真实服务器 IP（公开仓库里真实 IP 已脱敏）。
  assert.equal(maskIp("203.0.113.10"), "203.0.*.*");
  // IPv4-mapped IPv6 按 IPv4 打码（不是打成 ffff:…），但照样打码。
  assert.equal(maskIp("::ffff:127.0.0.1"), "127.0.*.*");
  assert.equal(maskIp("2001:db8:85a3::8a2e:370:7334"), "2001:db8:*:*");
  assert.equal(maskIp(""), "");
  assert.equal(maskIp("不是IP"), "*");
});

test("同一台设备重复登录：列表合并成一行，且标签页之间不互相踢", async () => {
  const phone = "13800000028";
  const macUa =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126.0 Safari/537.36";
  const first = await login(phone, macUa);
  const second = await login(phone, macUa);
  const third = await login(phone, macUa);

  // 同一台机器开多个标签页是正常用法：三条会话都该活着，不该互相挤下线。
  assert.equal(await me(first.token), 200);
  assert.equal(await me(second.token), 200);
  assert.equal(await me(third.token), 200);

  // 但列表里只应该出现「一台设备」这一行，避免十几条同名记录分不清。
  const list = await listSessions(third.token);
  const active = list.sessions.filter((item) => !item.revoked);
  assert.equal(active.length, 1, `同一台设备只该占一行，实际 ${active.length}`);
  assert.equal(active[0].sessions, 3, `这一行应该合并了 3 条登录，实际 ${active[0].sessions}`);
  assert.equal(active[0].current, true);

  // 下线这一行 = 整组下线（否则另一个标签页还能继续收消息）。
  const response = await fetch(
    `${base}/api/sessions/${encodeURIComponent(active[0].id)}`,
    { method: "DELETE", headers: auth(third.token) },
  );
  assert.equal(response.status, 200);
  assert.equal(await me(first.token), 401);
  assert.equal(await me(third.token), 401, "下线当前设备后自己也应失效");
});
