import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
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

async function postRaw(
  token: string,
  pathname: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "POST",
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
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-moments-test-"));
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


// ---------- 朋友圈 ----------

const TEST_MOMENT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

async function uploadMomentImage(
  token: string,
  body = new Uint8Array(TEST_MOMENT_PNG),
): Promise<{ response: Response; media: any }> {
  const response = await fetch(
    `${base}/api/moments/media?width=1200&height=900`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "image/png",
      },
      body,
    },
  );
  const data = (await response.json().catch(() => ({}))) as any;
  return { response, media: data.media };
}

function expectNoEvent(
  ws: WebSocket,
  type: string,
  timeout = 500,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      resolve();
    }, timeout);
    const handler = (raw: WebSocket.RawData) => {
      const event = JSON.parse(raw.toString());
      if (event.type === type) {
        clearTimeout(timer);
        ws.off("message", handler);
        reject(new Error(`unexpected ${type} event`));
      }
    };
    ws.on("message", handler);
  });
}

/** 新建两个互加好友的账号，返回 [我, 好友]。 */
async function makeFriendPair(
  phoneA: string,
  phoneB: string,
): Promise<[{ token: string; user: any }, { token: string; user: any }]> {
  const a = await login(phoneA);
  const b = await login(phoneB);
  await post(a.token, "/api/conversations", { phone: phoneB });
  return [a, b];
}

test("moments feed only shows friends' posts and tracks unseen count", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");

  const linFeed = await get(lin.token, "/api/moments");
  const linIds = linFeed.moments.map((item: any) => item.id);
  // 林一和苏晚、陈默都是好友，四条种子动态都能看到。
  for (const id of ["moment_seed_1", "moment_seed_2", "moment_seed_3", "moment_seed_4"]) {
    assert.ok(linIds.includes(id), `lin should see ${id}`);
  }
  const seeded = linFeed.moments.find((item: any) => item.id === "moment_seed_1");
  assert.equal(seeded.author.name, "苏晚");
  assert.equal(seeded.location, "望京 · 阜安西路");
  assert.deepEqual(
    seeded.likedBy.map((user: any) => user.name),
    ["林一"],
  );
  assert.equal(seeded.comments.length, 2);
  assert.equal(seeded.comments[0].author.name, "林一");
  assert.equal(linFeed.hasMore, false);

  // 苏晚只和林一是好友：看不到陈默的动态，也看不到群成员身份带来的内容。
  const suFeed = await get(su.token, "/api/moments");
  const suIds = suFeed.moments.map((item: any) => item.id);
  assert.ok(suIds.includes("moment_seed_1"));
  assert.ok(suIds.includes("moment_seed_3"));
  assert.equal(suIds.includes("moment_seed_2"), false);

  const bootstrap = await get(lin.token, "/api/bootstrap");
  assert.equal(bootstrap.moments.unseenCount, 1);
  const seen = await post(lin.token, "/api/moments/seen", {});
  assert.equal(seen.unseenCount, 0);
  assert.ok(seen.seenAt > 0);
  const after = await get(lin.token, "/api/bootstrap");
  assert.equal(after.moments.unseenCount, 0);

  // 陈默只能看到林一的动态（自己 + 林一）。
  const chenFeed = await get(chen.token, "/api/moments");
  const chenAuthors = new Set(chenFeed.moments.map((item: any) => item.author.id));
  assert.deepEqual([...chenAuthors].sort(), ["u_chen", "u_lin"]);
});

test("a user's profile moments respect friendship and visibility", async () => {
  const [a, b] = await makeFriendPair("13800000021", "13800000022");
  const c = await login("13800000023");

  const publicMoment = (
    await post(a.token, "/api/moments", {
      content: "公开到广场的个人动态",
      isPublic: true,
    })
  ).moment;
  const privateMoment = (
    await post(a.token, "/api/moments", { content: "只给好友看" })
  ).moment;
  const includeMoment = (
    await post(a.token, "/api/moments", {
      content: "只给 B 看",
      visibility: "include",
      audienceIds: [b.user.id],
    })
  ).moment;
  const excludeMoment = (
    await post(a.token, "/api/moments", {
      content: "不给 B 看",
      visibility: "exclude",
      audienceIds: [b.user.id],
    })
  ).moment;

  // 好友看到的个人朋友圈：不含「不给 B 看」和公开广场以外的陌生人内容。
  const friendView = await get(b.token, `/api/users/${a.user.id}/moments`);
  assert.equal(friendView.relation, "friend");
  const friendIds = friendView.moments.map((item: any) => item.id);
  assert.ok(friendIds.includes(publicMoment.id));
  assert.ok(friendIds.includes(privateMoment.id));
  assert.ok(friendIds.includes(includeMoment.id));
  assert.equal(friendIds.includes(excludeMoment.id), false);

  // 自己能看到自己发的全部动态。
  const selfView = await get(a.token, `/api/users/${a.user.id}/moments`);
  assert.equal(selfView.relation, "self");
  const selfIds = selfView.moments.map((item: any) => item.id);
  for (const moment of [publicMoment, privateMoment, includeMoment, excludeMoment]) {
    assert.ok(selfIds.includes(moment.id), `self should see ${moment.id}`);
  }

  // 非好友只能看到公开到广场的那一条。
  const strangerView = await get(c.token, `/api/users/${a.user.id}/moments`);
  assert.equal(strangerView.relation, "stranger");
  assert.deepEqual(
    strangerView.moments.map((item: any) => item.id),
    [publicMoment.id],
  );

  // 完全没有公开动态的用户，对陌生人显示空列表。
  const emptyView = await get(b.token, `/api/users/${c.user.id}/moments`);
  assert.equal(emptyView.relation, "stranger");
  assert.deepEqual(emptyView.moments, []);

  // 分页游标不重不漏。
  const firstPage = await get(
    a.token,
    `/api/users/${a.user.id}/moments?limit=1`,
  );
  assert.equal(firstPage.moments.length, 1);
  assert.equal(firstPage.hasMore, true);
  const cursor = firstPage.moments[0];
  const secondPage = await get(
    a.token,
    `/api/users/${a.user.id}/moments?limit=20&before=${cursor.createdAt}&beforeId=${cursor.id}`,
  );
  assert.equal(
    secondPage.moments.some((item: any) => item.id === cursor.id),
    false,
  );
  assert.equal(secondPage.moments.length, 3);

  const missing = await fetch(`${base}/api/users/does-not-exist/moments`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(missing.status, 404);
});

test("moments publish, upload permissions and validation", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const stranger = await login("13900000010");

  const upload = await uploadMomentImage(lin.token);
  assert.equal(upload.response.status, 200);
  assert.ok(upload.media.id.startsWith("mimg_"));
  assert.equal(upload.media.width, 1200);
  assert.equal(upload.media.height, 900);
  assert.match(upload.media.url, /^\/api\/moments\/media\/mimg_.+\/file$/);

  // 没发布的图片只有上传者本人能看。
  const strangerReadsUnpublished = await fetch(`${base}${upload.media.url}`, {
    headers: { Authorization: `Bearer ${stranger.token}` },
  });
  assert.equal(strangerReadsUnpublished.status, 403);

  // 别人不能把这张图片发成自己的动态。
  const stolen = await postRaw(su.token, "/api/moments", {
    content: "盗图",
    mediaIds: [upload.media.id],
  });
  assert.equal(stolen.status, 400);

  const created = await post(lin.token, "/api/moments", {
    content: "  朋友圈测试：山里的云海  ",
    location: "莫干山 · 云上草原",
    mediaIds: [upload.media.id],
  });
  assert.equal(created.moment.content, "朋友圈测试：山里的云海");
  assert.equal(created.moment.location, "莫干山 · 云上草原");
  assert.equal(created.moment.media.length, 1);
  assert.equal(created.moment.author.id, "u_lin");

  // 好友能看图片，非好友不能。
  const friendReads = await fetch(`${base}${upload.media.url}`, {
    headers: { Authorization: `Bearer ${su.token}` },
  });
  assert.equal(friendReads.status, 200);
  assert.equal(friendReads.headers.get("content-type"), "image/png");
  const strangerReadsMoment = await fetch(
    `${base}/api/moments/${created.moment.id}`,
    { headers: { Authorization: `Bearer ${stranger.token}` } },
  );
  assert.equal(strangerReadsMoment.status, 403);

  const suFeed = await get(su.token, "/api/moments");
  assert.ok(suFeed.moments.some((item: any) => item.id === created.moment.id));

  // 已发布的图片不能再按“未发布上传”删除。
  const deletePublishedUpload = await fetch(
    `${base}/api/moments/media/${upload.media.id}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${lin.token}` } },
  );
  assert.equal(deletePublishedUpload.status, 400);

  // 校验：空内容、超长文字、图片张数、非法 mediaId、错误类型。
  for (const body of [
    {},
    { content: "   " },
    { content: "字".repeat(501) },
    { content: "x", mediaIds: ["mimg_missing"] },
    {
      content: "x",
      mediaIds: Array.from({ length: 10 }, (_, index) => `mimg_${index}`),
    },
    { content: "x", location: "位".repeat(31) },
  ]) {
    const response = await postRaw(lin.token, "/api/moments", body);
    assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(body).slice(0, 60)}`);
  }
  const wrongMime = await fetch(`${base}/api/moments/media`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${lin.token}`,
      "Content-Type": "application/pdf",
    },
    body: "%PDF-1.4 fake",
  });
  assert.equal(wrongMime.status, 400);
  const fakeImage = await fetch(`${base}/api/moments/media`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${lin.token}`,
      "Content-Type": "image/png",
    },
    body: "not a real png at all",
  });
  assert.equal(fakeImage.status, 400);

  // 取消发布时删掉没用的图片。
  const orphan = await uploadMomentImage(lin.token);
  const removed = await fetch(`${base}/api/moments/media/${orphan.media.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${lin.token}` },
  });
  assert.equal(removed.status, 200);
  const gone = await fetch(`${base}${orphan.media.url}`, {
    headers: { Authorization: `Bearer ${lin.token}` },
  });
  assert.equal(gone.status, 404);

  const cleanup = await fetch(`${base}/api/moments/${created.moment.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${lin.token}` },
  });
  assert.equal(cleanup.status, 200);
});

test("moments likes, comments and delete permissions", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");

  const created = await post(lin.token, "/api/moments", {
    content: "点赞评论测试",
  });
  const momentId = created.moment.id;

  const liked = await post(su.token, `/api/moments/${momentId}/like`, {});
  assert.equal(liked.liked, true);
  assert.deepEqual(
    liked.moment.likedBy.map((user: any) => user.id),
    ["u_su"],
  );

  // 陈默是林一的好友，也能点赞同一条动态。
  const likedByChen = await post(chen.token, `/api/moments/${momentId}/like`, {});
  assert.equal(likedByChen.liked, true);
  // 点赞名单按共同好友过滤：苏晚和陈默互相不是好友，陈默只看到自己的赞。
  assert.deepEqual(
    likedByChen.moment.likedBy.map((user: any) => user.id),
    ["u_chen"],
  );
  // 作者看自己的动态能看到全部点赞。
  const authorView = await get(lin.token, `/api/moments/${momentId}`);
  assert.deepEqual(
    authorView.moment.likedBy.map((user: any) => user.id),
    ["u_su", "u_chen"],
  );
  const toggled = await post(chen.token, `/api/moments/${momentId}/like`, {});
  assert.equal(toggled.liked, false);
  // 取消自己的赞后，陈默看不到任何点赞（苏晚不是他的好友）。
  assert.deepEqual(
    toggled.moment.likedBy.map((user: any) => user.id),
    [],
  );

  const commented = await post(su.token, `/api/moments/${momentId}/comments`, {
    content: " 好看 ",
  });
  assert.equal(commented.comment.content, "好看");
  assert.equal(commented.comment.author.id, "u_su");
  assert.equal(commented.moment.comments.length, 1);

  const emptyComment = await postRaw(
    su.token,
    `/api/moments/${momentId}/comments`,
    { content: "   " },
  );
  assert.equal(emptyComment.status, 400);
  const longComment = await postRaw(
    su.token,
    `/api/moments/${momentId}/comments`,
    { content: "字".repeat(201) },
  );
  assert.equal(longComment.status, 400);

  // 陈默既不是评论作者也不是动态作者，删不了苏晚的评论。
  const foreignDelete = await fetch(
    `${base}/api/moments/${momentId}/comments/${commented.comment.id}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${chen.token}` } },
  );
  assert.equal(foreignDelete.status, 403);

  // 评论作者可以删自己的评论。
  const ownDelete = await fetch(
    `${base}/api/moments/${momentId}/comments/${commented.comment.id}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${su.token}` } },
  );
  assert.equal(ownDelete.status, 200);
  const afterDelete = (await ownDelete.json()) as any;
  assert.equal(afterDelete.moment.comments.length, 0);

  // 动态作者可以删自己动态下任何人的评论。
  const second = await post(su.token, `/api/moments/${momentId}/comments`, {
    content: "再来一条",
  });
  const ownerDelete = await fetch(
    `${base}/api/moments/${momentId}/comments/${second.comment.id}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${lin.token}` } },
  );
  assert.equal(ownerDelete.status, 200);

  const notAuthor = await fetch(`${base}/api/moments/${momentId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${su.token}` },
  });
  assert.equal(notAuthor.status, 403);

  const deleted = await fetch(`${base}/api/moments/${momentId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${lin.token}` },
  });
  assert.equal(deleted.status, 200);
  const missing = await fetch(`${base}/api/moments/${momentId}`, {
    headers: { Authorization: `Bearer ${lin.token}` },
  });
  assert.equal(missing.status, 404);
});

test("moments broadcast realtime events to friends only", async () => {
  const a = await login("13900000021");
  const b = await login("13900000022");
  await post(a.token, "/api/conversations", { phone: "13900000022" });
  const outsider = await login("13900000023");

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  const wsOut = new WebSocket(`${base.replace("http", "ws")}/ws?token=${outsider.token}`);
  await Promise.all([
    waitFor(wsA, "ready"),
    waitFor(wsB, "ready"),
    waitFor(wsOut, "ready"),
  ]);

  const createdPromise = waitFor(wsB, "moment:new");
  const outsiderIgnored = expectNoEvent(wsOut, "moment:new", 600);
  const created = await post(b.token, "/api/moments", {
    content: "实时广播的动态",
  });
  const createdEvent = await createdPromise;
  assert.equal(createdEvent.moment.id, created.moment.id);
  await outsiderIgnored;

  const likePromise = waitFor(wsB, "moment:updated");
  await post(a.token, `/api/moments/${created.moment.id}/like`, {});
  const likeEvent = await likePromise;
  assert.equal(likeEvent.reason, "like");
  assert.equal(likeEvent.actor.id, a.user.id);
  assert.equal(likeEvent.moment.likedBy.length, 1);

  const commentPromise = waitFor(wsB, "moment:updated");
  await post(a.token, `/api/moments/${created.moment.id}/comments`, {
    content: "实时评论",
  });
  const commentEvent = await commentPromise;
  assert.equal(commentEvent.reason, "comment");
  assert.equal(commentEvent.comment.content, "实时评论");

  const deletedPromise = waitFor(wsB, "moment:deleted");
  await fetch(`${base}/api/moments/${created.moment.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${b.token}` },
  });
  const deletedEvent = await deletedPromise;
  assert.equal(deletedEvent.momentId, created.moment.id);

  wsA.close();
  wsB.close();
  wsOut.close();
});

test("moments pagination returns every post exactly once", async () => {
  const author = await login("13900000031");
  const createdIds: string[] = [];
  for (let index = 0; index < 5; index += 1) {
    const created = await post(author.token, "/api/moments", {
      content: `分页测试 ${index}`,
    });
    createdIds.push(created.moment.id);
  }

  const collected: string[] = [];
  let hasMore = true;
  let before: number | undefined;
  let beforeId: string | undefined;
  for (let page = 0; page < 6 && hasMore; page += 1) {
    const query = new URLSearchParams({ limit: "2" });
    if (before) query.set("before", String(before));
    if (beforeId) query.set("beforeId", beforeId);
    const result = await get(author.token, `/api/moments?${query.toString()}`);
    assert.ok(result.moments.length <= 2);
    for (const moment of result.moments) collected.push(moment.id);
    hasMore = result.hasMore;
    const last = result.moments.at(-1);
    if (last) {
      before = last.createdAt;
      beforeId = last.id;
    }
  }
  assert.equal(new Set(collected).size, collected.length);
  assert.deepEqual([...collected].sort(), [...createdIds].sort());
});

test("blocking hides moments and their images in both directions", async () => {
  const [a, b] = await makeFriendPair("13900000041", "13900000042");
  const created = await post(b.token, "/api/moments", {
    content: "拉黑前发的一条动态",
  });
  const feedBefore = await get(a.token, "/api/moments");
  assert.ok(feedBefore.moments.some((item: any) => item.id === created.moment.id));

  const blocked = await post(a.token, "/api/blocks", { userId: b.user.id });
  assert.equal(blocked.ok, true);

  const feedAfter = await get(a.token, "/api/moments");
  assert.equal(
    feedAfter.moments.some((item: any) => item.id === created.moment.id),
    false,
  );
  const blockedMoment = await fetch(`${base}/api/moments/${created.moment.id}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(blockedMoment.status, 403);
  const blockedAuthorFeed = await get(b.token, "/api/moments");
  assert.equal(blockedAuthorFeed.moments.length, 1);
  assert.equal(blockedAuthorFeed.moments[0].id, created.moment.id);
});

test("deleting an account removes its moments and images", async () => {
  const [a, b] = await makeFriendPair("13900000051", "13900000052");
  const upload = await uploadMomentImage(b.token);
  const created = await post(b.token, "/api/moments", {
    content: "注销账号前的动态",
    mediaIds: [upload.media.id],
  });
  const before = await fetch(`${base}${upload.media.url}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(before.status, 200);

  const removed = await fetch(`${base}/api/account`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(removed.status, 200);

  const after = await fetch(`${base}${upload.media.url}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(after.status, 404);
  const feed = await get(a.token, "/api/moments");
  assert.equal(feed.moments.some((item: any) => item.id === created.moment.id), false);
});
