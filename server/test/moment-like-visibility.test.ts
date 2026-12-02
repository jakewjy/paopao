import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

/**
 * 朋友圈点赞可见性（共同好友）契约测试。
 *
 * 产品规则（需求原话：「点赞只能看到朋友圈里互相有朋友的人的点赞。」）：
 *  - 普通查看者只看得到「自己 + 和自己互为好友（有单聊会话且未拉黑）的人」的点赞；
 *  - 动态作者看自己的动态、管理员看任何动态，都返回全量点赞；
 *  - 好友动态、全站广场、个人朋友圈、单条详情共用同一套过滤；
 *  - 实时事件 moment:updated 的点赞名单也按接收者过滤；
 *  - 自己的点赞永远在 likedBy 里（客户端靠它判断已赞），隐藏的点赞不占位、
 *    但也不会泄露名字；评论列表本次不变。
 *
 * 独立临时 DB + 真实 HTTP / WebSocket，不碰 .data 和 8787/8788。
 */

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "moment-like-pass-123";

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
        name: `测试${phone.slice(-4)}`,
        password: TEST_PASSWORD,
      }),
    });
    assert.equal(registered.status, 200);
    return registered.json() as Promise<{ token: string; user: any }>;
  }
  if (response.status === 403) {
    // 已经设置过密码的测试账号，改用密码登录。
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
  assert.equal(response.status, 200, `GET ${pathname} should be 200`);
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

function waitFor(ws: WebSocket, type: string, timeout = 5000): Promise<any> {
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

function idsOf(moment: any): string[] {
  return moment.likedBy.map((user: any) => user.id);
}

function sorted(values: string[]): string[] {
  return [...values].sort();
}

function findMoment(page: any, momentId: string): any {
  return page.moments.find((item: any) => item.id === momentId);
}

async function like(
  token: string,
  momentId: string,
): Promise<{ moment: any; liked: boolean }> {
  const result = await post(token, `/api/moments/${momentId}/like`, {});
  assert.notEqual(result?.liked, undefined, "like response should include liked");
  return result;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-moment-like-test-"));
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

test("friend feed hides non-friend likes; author and admin see all", async () => {
  // 演示种子账号：林一和苏晚、陈默都是好友；苏晚和陈默互相不是好友。
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");
  const admin = await login("13800000004");

  const created = await post(lin.token, "/api/moments", {
    content: "点赞可见性：好友动态",
  });
  const momentId: string = created.moment.id;

  const suLike = await like(su.token, momentId);
  assert.deepEqual(idsOf(suLike.moment), [su.user.id]);

  // 陈默和苏晚不是好友：点赞成功，但列表里只有自己。
  const chenLike = await like(chen.token, momentId);
  assert.deepEqual(idsOf(chenLike.moment), [chen.user.id]);

  const suView = await get(su.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(suView.moment), [su.user.id]);
  const chenView = await get(chen.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(chenView.moment), [chen.user.id]);

  // 好友信息流、个人朋友圈和单条详情共用同一套过滤。
  const chenFeed = await get(chen.token, "/api/moments");
  assert.deepEqual(idsOf(findMoment(chenFeed, momentId)), [chen.user.id]);
  const chenProfile = await get(chen.token, `/api/users/${lin.user.id}/moments`);
  assert.deepEqual(idsOf(findMoment(chenProfile, momentId)), [chen.user.id]);

  // 作者看自己的动态、管理员审核，都拿到全量点赞名单。
  const authorView = await get(lin.token, `/api/moments/${momentId}`);
  assert.deepEqual(
    sorted(idsOf(authorView.moment)),
    sorted([su.user.id, chen.user.id]),
  );
  const adminView = await get(admin.token, `/api/moments/${momentId}`);
  assert.deepEqual(
    sorted(idsOf(adminView.moment)),
    sorted([su.user.id, chen.user.id]),
  );

  // 取消自己的赞后，陈默看不到任何点赞（苏晚的赞对他不可见）。
  const unliked = await post(chen.token, `/api/moments/${momentId}/like`, {});
  assert.equal(unliked.liked, false);
  assert.deepEqual(idsOf(unliked.moment), []);
});

test("square likes from strangers stay hidden until they become friends", async () => {
  const aPhone = "13700000101";
  const bPhone = "13700000102";
  const cPhone = "13700000103";
  const author = await login(aPhone);
  const b = await login(bPhone);
  const c = await login(cPhone);

  const created = await post(author.token, "/api/moments", {
    content: "点赞可见性：广场动态",
    isPublic: true,
  });
  const momentId: string = created.moment.id;

  // 陌生人 b 一开始看不到任何点赞。
  const bBefore = await get(b.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(bBefore.moment), []);

  const bLike = await like(b.token, momentId);
  assert.deepEqual(idsOf(bLike.moment), [b.user.id]);
  const cLike = await like(c.token, momentId);
  assert.deepEqual(idsOf(cLike.moment), [c.user.id]);

  // b 和 c 互相不是好友：各自只看到自己的赞；广场信息流同样过滤。
  const bView = await get(b.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(bView.moment), [b.user.id]);
  const bSquare = await get(b.token, "/api/moments?scope=all");
  assert.deepEqual(idsOf(findMoment(bSquare, momentId)), [b.user.id]);

  // 作者看自己的动态：陌生人的赞也看得到。
  const authorView = await get(author.token, `/api/moments/${momentId}`);
  assert.deepEqual(
    sorted(idsOf(authorView.moment)),
    sorted([b.user.id, c.user.id]),
  );

  // b、c 互加好友后，b 立即能看到 c 的赞（好友关系实时生效，无需额外配置）。
  await post(c.token, "/api/conversations", { phone: bPhone });
  const bAfterFriend = await get(b.token, `/api/moments/${momentId}`);
  assert.deepEqual(
    sorted(idsOf(bAfterFriend.moment)),
    sorted([b.user.id, c.user.id]),
  );
});

test("realtime like events are filtered per recipient", async () => {
  const aPhone = "13700000201";
  const bPhone = "13700000202";
  const cPhone = "13700000203";
  const author = await login(aPhone);
  const b = await login(bPhone);
  const c = await login(cPhone);
  // 作者 a 同时是 b、c 的好友；b 和 c 互相不是好友。
  await post(author.token, "/api/conversations", { phone: bPhone });
  await post(author.token, "/api/conversations", { phone: cPhone });

  const wsAuthor = new WebSocket(`${base.replace("http", "ws")}/ws?token=${author.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  const wsC = new WebSocket(`${base.replace("http", "ws")}/ws?token=${c.token}`);
  await Promise.all([
    waitFor(wsAuthor, "ready"),
    waitFor(wsB, "ready"),
    waitFor(wsC, "ready"),
  ]);

  const created = await post(author.token, "/api/moments", {
    content: "点赞可见性：实时事件",
  });
  const momentId: string = created.moment.id;

  // b 点赞：作者拿到全量（含 b），b 自己看到自己，c 看不到 b 的赞。
  const authorEvent = waitFor(wsAuthor, "moment:updated");
  const bEvent = waitFor(wsB, "moment:updated");
  const cEvent = waitFor(wsC, "moment:updated");
  await like(b.token, momentId);
  const [authorEvt, bEvt, cEvt] = await Promise.all([
    authorEvent,
    bEvent,
    cEvent,
  ]);
  assert.equal(authorEvt.reason, "like");
  assert.equal(authorEvt.actor.id, b.user.id);
  assert.deepEqual(idsOf(authorEvt.moment), [b.user.id]);
  assert.deepEqual(idsOf(bEvt.moment), [b.user.id]);
  assert.deepEqual(idsOf(cEvt.moment), []);

  // c 再点赞：作者看到两位好友，b 仍只看到自己，c 只看到自己。
  const authorEvent2 = waitFor(wsAuthor, "moment:updated");
  const bEvent2 = waitFor(wsB, "moment:updated");
  const cEvent2 = waitFor(wsC, "moment:updated");
  await like(c.token, momentId);
  const [authorEvt2, bEvt2, cEvt2] = await Promise.all([
    authorEvent2,
    bEvent2,
    cEvent2,
  ]);
  assert.deepEqual(
    sorted(idsOf(authorEvt2.moment)),
    sorted([b.user.id, c.user.id]),
  );
  assert.deepEqual(idsOf(bEvt2.moment), [b.user.id]);
  assert.deepEqual(idsOf(cEvt2.moment), [c.user.id]);

  wsAuthor.close();
  wsB.close();
  wsC.close();
});

test("a blocked liker disappears from the viewer's like list", async () => {
  const aPhone = "13700000301";
  const bPhone = "13700000302";
  const cPhone = "13700000303";
  const viewer = await login(aPhone);
  const liker = await login(bPhone);
  const momentAuthor = await login(cPhone);
  // 查看者 a 和点赞人 b、作者 c 都是好友；b 和 c 不是好友（c 发公开动态让 b 能点赞）。
  await post(viewer.token, "/api/conversations", { phone: bPhone });
  await post(viewer.token, "/api/conversations", { phone: cPhone });

  const created = await post(momentAuthor.token, "/api/moments", {
    content: "点赞可见性：拉黑",
    isPublic: true,
  });
  const momentId: string = created.moment.id;
  const likeResult = await like(liker.token, momentId);
  assert.deepEqual(idsOf(likeResult.moment), [liker.user.id]);

  // 拉黑前：查看者能看到好友 b 的赞。
  const before = await get(viewer.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(before.moment), [liker.user.id]);

  const blocked = await post(viewer.token, "/api/blocks", {
    userId: liker.user.id,
  });
  assert.equal(blocked.ok, true);

  // 拉黑后：好友关系即时失效，b 的赞从查看者列表里消失。
  const after = await get(viewer.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(after.moment), []);

  // 作者仍然看得到全量；被拉黑的人自己的赞也不受影响。
  const authorView = await get(momentAuthor.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(authorView.moment), [liker.user.id]);
  const likerView = await get(liker.token, `/api/moments/${momentId}`);
  assert.deepEqual(idsOf(likerView.moment), [liker.user.id]);
});
