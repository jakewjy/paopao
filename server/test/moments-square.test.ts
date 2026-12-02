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
const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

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
        name: `广场 ${phone.slice(-4)}`,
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

async function uploadMomentImage(
  token: string,
): Promise<{ response: Response; media: any }> {
  const response = await fetch(
    `${base}/api/moments/media?width=1200&height=900`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "image/png",
      },
      body: TEST_PNG,
    },
  );
  const data = (await response.json().catch(() => ({}))) as any;
  return { response, media: data.media };
}

function ids(page: any): string[] {
  return page.moments.map((moment: any) => moment.id);
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-moments-square-"));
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

test("public moments appear in the square for strangers, private ones do not", async () => {
  const a = await login("13600000201");
  const b = await login("13600000202");
  const c = await login("13600000203");
  // A 和 C 是好友（有单聊），B 和谁都不是好友。
  await post(a.token, "/api/conversations", { phone: "13600000203" });

  const publicMoment = await post(a.token, "/api/moments", {
    content: "公开到广场的动态",
    isPublic: true,
  });
  assert.equal(publicMoment.moment.isPublic, true);
  assert.equal(publicMoment.moment.visibility, "all");

  const privateMoment = await post(a.token, "/api/moments", {
    content: "只给好友看的动态",
  });
  assert.equal(privateMoment.moment.isPublic, false);

  // 陌生人 B：好友流看不到，广场能看到公开动态。
  const bFriends = await get(b.token, "/api/moments");
  assert.deepEqual(ids(bFriends), []);
  const bSquare = await get(b.token, "/api/moments?scope=all");
  assert.deepEqual(ids(bSquare), [publicMoment.moment.id]);
  assert.equal(bSquare.scope, "all");

  // B 可以在广场里查看、点赞、评论公开动态。
  const single = await get(b.token, `/api/moments/${publicMoment.moment.id}`);
  assert.equal(single.moment.id, publicMoment.moment.id);
  const liked = await post(
    b.token,
    `/api/moments/${publicMoment.moment.id}/like`,
    {},
  );
  assert.ok(liked.moment.likedBy.some((user: any) => user.id === b.user.id));
  const commented = await post(
    b.token,
    `/api/moments/${publicMoment.moment.id}/comments`,
    { content: "广场评论" },
  );
  assert.equal(commented.comment.content, "广场评论");

  // 非公开动态即使知道 id 也打不开，也不能操作。
  const hidden = await fetch(`${base}/api/moments/${privateMoment.moment.id}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(hidden.status, 403);
  const hiddenLike = await fetch(
    `${base}/api/moments/${privateMoment.moment.id}/like`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${b.token}` },
    },
  );
  assert.equal(hiddenLike.status, 403);

  // 好友 C：两种信息流都能看到公开动态，但好友流里只有公开那条（非公开那条也在，
  // 因为它是「全部好友可见」）。
  const cFriends = await get(c.token, "/api/moments");
  assert.ok(ids(cFriends).includes(publicMoment.moment.id));
  assert.ok(ids(cFriends).includes(privateMoment.moment.id));
  const cSquare = await get(c.token, "/api/moments?scope=all");
  assert.ok(ids(cSquare).includes(publicMoment.moment.id));

  // 广场里的陌生人动态不计入好友朋友圈的未读红点。
  const bBootstrap = await get(b.token, "/api/bootstrap");
  assert.equal(bBootstrap.moments.unseenCount, 0);

  // 公开动态不能和「部分可见 / 不给谁看」同时使用。
  const invalid = await fetch(`${base}/api/moments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      content: "冲突的设置",
      visibility: "include",
      audienceIds: [c.user.id],
      isPublic: true,
    }),
  });
  assert.equal(invalid.status, 400);
});

test("feed scope is persisted and square respects blocks", async () => {
  const a = await login("13600000211");
  const b = await login("13600000212");

  const initial = await get(a.token, "/api/moments/settings");
  assert.equal(initial.settings.feedScope, "friends");

  const updated = await patch(a.token, "/api/moments/settings", {
    feedScope: "all",
  });
  assert.equal(updated.status, 200);
  assert.equal(((await updated.json()) as any).settings.feedScope, "all");
  const bootstrap = await get(a.token, "/api/bootstrap");
  assert.equal(bootstrap.moments.feedScope, "all");

  const invalid = await patch(a.token, "/api/moments/settings", {
    feedScope: "everyone",
  });
  assert.equal(invalid.status, 400);

  // 可见范围设置仍然可以单独更新，不会被 feedScope 覆盖。
  const visibility = await patch(a.token, "/api/moments/settings", {
    visibility: "3d",
  });
  const visibilityBody = (await visibility.json()) as any;
  assert.equal(visibilityBody.settings.visibility, "3d");
  assert.equal(visibilityBody.settings.feedScope, "all");

  // B 发一条公开动态，A 能在广场看到；A 拉黑 B 后，广场里不再出现 B。
  const moment = await post(b.token, "/api/moments", {
    content: "B 的公开动态",
    isPublic: true,
  });
  const before = await get(a.token, "/api/moments?scope=all");
  assert.ok(ids(before).includes(moment.moment.id));

  await post(a.token, "/api/blocks", { userId: b.user.id });
  const after = await get(a.token, "/api/moments?scope=all");
  assert.equal(ids(after).includes(moment.moment.id), false);
  const blockedSingle = await fetch(`${base}/api/moments/${moment.moment.id}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(blockedSingle.status, 403);
});

test("public moment media is readable by any registered user", async () => {
  const a = await login("13600000221");
  const b = await login("13600000222");

  const publicUpload = await uploadMomentImage(a.token);
  assert.equal(publicUpload.response.status, 200);
  const publicMoment = await post(a.token, "/api/moments", {
    content: "公开图片",
    mediaIds: [publicUpload.media.id],
    isPublic: true,
  });
  const strangerRead = await fetch(`${base}${publicUpload.media.url}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(strangerRead.status, 200);
  assert.equal(publicMoment.moment.media.length, 1);

  const privateUpload = await uploadMomentImage(a.token);
  const privateMoment = await post(a.token, "/api/moments", {
    content: "好友图片",
    mediaIds: [privateUpload.media.id],
  });
  assert.equal(privateMoment.moment.isPublic, false);
  const strangerDenied = await fetch(`${base}${privateUpload.media.url}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(strangerDenied.status, 403);
});

test("square respects the author's history visibility window", async () => {
  const a = await login("13600000231");
  const b = await login("13600000232");
  const moment = await post(a.token, "/api/moments", {
    content: "四天前的公开动态",
    isPublic: true,
  });
  const id = moment.moment.id;
  app.db
    .prepare("UPDATE moments SET created_at = ? WHERE id = ?")
    .run(Date.now() - 4 * 24 * 60 * 60 * 1000, id);

  const visibleBefore = await get(b.token, "/api/moments?scope=all");
  assert.ok(ids(visibleBefore).includes(id));

  await patch(a.token, "/api/moments/settings", { visibility: "3d" });
  const hiddenAfter = await get(b.token, "/api/moments?scope=all");
  assert.equal(ids(hiddenAfter).includes(id), false);
  const direct = await fetch(`${base}/api/moments/${id}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(direct.status, 403);

  // 作者自己仍然能看到。
  const authorFeed = await get(a.token, "/api/moments");
  assert.ok(ids(authorFeed).includes(id));
});
