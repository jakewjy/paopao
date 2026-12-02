import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import type { LinkPreviewProvider } from "../src/linkPreview.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);
/** 只要满足“ftyp”魔数就能通过上传校验。 */
const TEST_MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from("ftypisom", "latin1"),
  Buffer.alloc(64, 1),
]);

const fakeLinkPreview: LinkPreviewProvider = {
  async preview(url: string) {
    if (url.includes("fail.example")) throw new Error("链接打开失败");
    return {
      url,
      title: "示例文章标题",
      description: "这是一段示例摘要",
      site: "example.com",
      thumbRemoteUrl: "https://example.com/thumb.png",
    };
  },
  async fetchThumb() {
    return { mime: "image/png", buffer: TEST_PNG };
  },
};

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

async function getRaw(token: string, pathname: string): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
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

async function uploadMedia(
  token: string,
  mime: string,
  body: Buffer | string,
  query = "",
): Promise<any> {
  const response = await fetch(`${base}/api/moments/media${query}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": mime },
    body: body as any,
  });
  return { status: response.status, ...(await response.json().catch(() => ({}))) };
}

async function uploadImage(token: string, query = ""): Promise<any> {
  const result = await uploadMedia(token, "image/png", TEST_PNG, query);
  assert.equal(result.status, 200);
  return result.media;
}

async function uploadVideo(token: string, duration = 8): Promise<any> {
  const result = await uploadMedia(
    token,
    "video/mp4",
    TEST_MP4,
    `?duration=${duration}&width=720&height=1280`,
  );
  assert.equal(result.status, 200);
  return result.media;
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

function expectNoEvent(ws: WebSocket, type: string, timeout = 600): Promise<void> {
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

async function makeFriendPair(
  phoneA: string,
  phoneB: string,
): Promise<[{ token: string; user: any }, { token: string; user: any }]> {
  const a = await login(phoneA);
  const b = await login(phoneB);
  await post(a.token, "/api/conversations", { phone: phoneB });
  return [a, b];
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-moments-pro-"));
  app = createApp({
    dbPath: path.join(tmp, "test.db"),
    linkPreview: fakeLinkPreview,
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

test("video posts upload, publish and serve with a poster", async () => {
  const [lin, su] = await makeFriendPair("13900000061", "13900000062");

  const wrongMagic = await uploadMedia(
    lin.token,
    "video/mp4",
    Buffer.from("not a real video at all"),
    "?duration=8",
  );
  assert.equal(wrongMagic.status, 400);
  const badDuration = await uploadMedia(
    lin.token,
    "video/mp4",
    TEST_MP4,
    "?duration=999",
  );
  assert.equal(badDuration.status, 400);

  const video = await uploadVideo(lin.token, 8);
  assert.equal(video.kind, "video");
  assert.equal(video.duration, 8);
  const poster = await uploadImage(lin.token, "?kind=poster");
  const withImages = await postRaw(lin.token, "/api/moments", {
    content: "图片和视频不能一起发",
    mediaIds: [poster.id],
    video: { mediaId: video.id, duration: 8 },
  });
  assert.equal(withImages.status, 400);

  const created = await post(lin.token, "/api/moments", {
    content: "一段测试视频",
    video: { mediaId: video.id, posterId: poster.id, duration: 8 },
  });
  assert.equal(created.moment.status, "published");
  assert.equal(created.moment.media.length, 1);
  assert.equal(created.moment.media[0].kind, "video");
  assert.equal(created.moment.media[0].duration, 8);
  assert.ok(created.moment.media[0].posterUrl);

  const videoFile = await getRaw(su.token, created.moment.media[0].url);
  assert.equal(videoFile.status, 200);
  assert.equal(videoFile.headers.get("content-type"), "video/mp4");
  const posterFile = await getRaw(su.token, created.moment.media[0].posterUrl);
  assert.equal(posterFile.status, 200);
  assert.equal(posterFile.headers.get("content-type"), "image/png");

  // 非好友看不到视频和封面。
  const stranger = await login("13900000063");
  const deniedVideo = await getRaw(stranger.token, created.moment.media[0].url);
  assert.equal(deniedVideo.status, 403);
});

test("link cards resolve safely, store a thumbnail and reject media mixes", async () => {
  const [lin, su] = await makeFriendPair("13900000064", "13900000065");

  for (const url of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "http://127.0.0.1/secret",
    "http://localhost:8787/x",
    "http://10.0.0.5/x",
    "http://169.254.169.254/latest/meta-data",
  ]) {
    const response = await postRaw(lin.token, "/api/moments/link-preview", {
      url,
    });
    assert.equal(response.status, 400, `expected 400 for ${url}`);
  }

  const preview = await post(lin.token, "/api/moments/link-preview", {
    url: "https://example.com/article",
  });
  assert.equal(preview.preview.title, "示例文章标题");
  assert.equal(preview.preview.site, "example.com");

  const created = await post(lin.token, "/api/moments", {
    content: "分享一篇文章",
    linkUrl: "https://example.com/article",
  });
  assert.equal(created.moment.status, "published");
  assert.equal(created.moment.link.title, "示例文章标题");
  assert.equal(created.moment.link.description, "这是一段示例摘要");
  assert.ok(created.moment.link.thumbUrl);
  const thumb = await getRaw(su.token, created.moment.link.thumbUrl);
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get("content-type"), "image/png");

  const image = await uploadImage(lin.token);
  const mixed = await postRaw(lin.token, "/api/moments", {
    content: "链接和图片",
    linkUrl: "https://example.com/article",
    mediaIds: [image.id],
  });
  assert.equal(mixed.status, 400);

  // 抓不到页面时退化成域名卡片，不阻塞发布。
  const fallback = await post(lin.token, "/api/moments", {
    content: "打不开的链接",
    linkUrl: "https://fail.example/404",
  });
  assert.equal(fallback.moment.status, "published");
  assert.equal(fallback.moment.link.title, "fail.example");
});

test("per-post audience limits who can see, fetch, like and comment", async () => {
  const [lin, su] = await makeFriendPair("13900000081", "13900000082");
  const outsider = await login("13900000083");
  // 让 outsiders 成为好友但不在这条动态的可见名单里。
  await post(lin.token, "/api/conversations", { phone: "13900000083" });

  const includePost = await post(lin.token, "/api/moments", {
    content: "只给苏晚看",
    visibility: "include",
    audienceIds: [su.user.id],
  });
  const momentId = includePost.moment.id;
  assert.equal(includePost.moment.visibility, "include");
  assert.equal(includePost.moment.audienceCount, 1);

  const suFeed = await get(su.token, "/api/moments");
  assert.ok(suFeed.moments.some((item: any) => item.id === momentId));
  const outsiderFeed = await get(outsider.token, "/api/moments");
  assert.equal(outsiderFeed.moments.some((item: any) => item.id === momentId), false);
  const outsiderGet = await getRaw(outsider.token, `/api/moments/${momentId}`);
  assert.equal(outsiderGet.status, 403);
  const outsiderLike = await postRaw(
    outsider.token,
    `/api/moments/${momentId}/like`,
    {},
  );
  assert.equal(outsiderLike.status, 403);
  const outsiderComment = await postRaw(
    outsider.token,
    `/api/moments/${momentId}/comments`,
    { content: "看不到还评论" },
  );
  assert.equal(outsiderComment.status, 403);

  // 实时广播只发给可见的人。
  const wsSu = new WebSocket(`${base.replace("http", "ws")}/ws?token=${su.token}`);
  const wsOut = new WebSocket(
    `${base.replace("http", "ws")}/ws?token=${outsider.token}`,
  );
  await Promise.all([waitFor(wsSu, "ready"), waitFor(wsOut, "ready")]);
  const suEvent = waitFor(wsSu, "moment:new");
  const outIgnored = expectNoEvent(wsOut, "moment:new", 700);
  await post(lin.token, "/api/moments", {
    content: "只给苏晚的实时动态",
    visibility: "include",
    audienceIds: [su.user.id],
  });
  const event = await suEvent;
  assert.equal(event.moment.content, "只给苏晚的实时动态");
  await outIgnored;
  wsSu.close();
  wsOut.close();

  // 不给谁看：默认公开，唯独排除苏晚。
  const excludePost = await post(lin.token, "/api/moments", {
    content: "苏晚看不到",
    visibility: "exclude",
    audienceIds: [su.user.id],
  });
  const suFeed2 = await get(su.token, "/api/moments");
  assert.equal(
    suFeed2.moments.some((item: any) => item.id === excludePost.moment.id),
    false,
  );
  const outsiderFeed2 = await get(outsider.token, "/api/moments");
  assert.ok(
    outsiderFeed2.moments.some((item: any) => item.id === excludePost.moment.id),
  );

  const bystander = await login("13900000084");
  const notFriend = await postRaw(lin.token, "/api/moments", {
    content: "选陌生人",
    visibility: "include",
    audienceIds: [bystander.user.id],
  });
  assert.equal(notFriend.status, 400);
});

test("unseen count respects per-post audience", async () => {
  const [lin, su] = await makeFriendPair("13900000091", "13900000092");
  await post(su.token, "/api/moments", { content: "公开动态" });
  let bootstrap = await get(lin.token, "/api/bootstrap");
  assert.equal(bootstrap.moments.unseenCount, 1);
  await post(lin.token, "/api/moments/seen", {});
  await post(su.token, "/api/moments", {
    content: "对林一不可见",
    visibility: "exclude",
    audienceIds: [lin.user.id],
  });
  bootstrap = await get(lin.token, "/api/bootstrap");
  assert.equal(bootstrap.moments.unseenCount, 0);
  await post(su.token, "/api/moments", { content: "又一条公开动态" });
  bootstrap = await get(lin.token, "/api/bootstrap");
  assert.equal(bootstrap.moments.unseenCount, 1);
});

test("three-day visibility hides older posts from friends but not the author", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  const image = await uploadImage(su.token);
  const created = await post(su.token, "/api/moments", {
    content: "五天前的动态",
    mediaIds: [image.id],
  });
  const momentId = created.moment.id;
  const old = Date.now() - 5 * 24 * 60 * 60 * 1000;
  app.db.prepare("UPDATE moments SET created_at = ? WHERE id = ?").run(old, momentId);

  let linFeed = await get(lin.token, "/api/moments");
  assert.ok(linFeed.moments.some((item: any) => item.id === momentId));

  const settings = await patch(su.token, "/api/moments/settings", {
    visibility: "3d",
  });
  assert.equal(settings.status, 200);
  assert.equal((await settings.json() as any).settings.visibility, "3d");

  linFeed = await get(lin.token, "/api/moments");
  assert.equal(linFeed.moments.some((item: any) => item.id === momentId), false);
  const denied = await getRaw(lin.token, `/api/moments/${momentId}`);
  assert.equal(denied.status, 403);
  const deniedImage = await getRaw(lin.token, image.url);
  assert.equal(deniedImage.status, 403);

  const suFeed = await get(su.token, "/api/moments");
  assert.ok(suFeed.moments.some((item: any) => item.id === momentId));

  for (const bad of ["10y", "toString", "all "]) {
    const invalid = await patch(su.token, "/api/moments/settings", {
      visibility: bad,
    });
    assert.equal(invalid.status, 400, `expected 400 for ${bad}`);
  }
  await patch(su.token, "/api/moments/settings", { visibility: "all" });
});

test("friend groups can be managed and used for audience selection", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");
  const stranger = await login("13900000101");

  const created = await post(lin.token, "/api/moments/groups", {
    name: "老朋友",
    memberIds: [su.user.id, chen.user.id],
  });
  assert.equal(created.group.name, "老朋友");
  assert.equal(created.group.members.length, 2);
  const groupId = created.group.id;

  const list = await get(lin.token, "/api/moments/groups");
  assert.ok(list.groups.some((item: any) => item.id === groupId));

  const updated = await patch(lin.token, `/api/moments/groups/${groupId}`, {
    name: "周末球友",
    memberIds: [chen.user.id],
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json() as any).group.name, "周末球友");

  const invalid = await postRaw(lin.token, "/api/moments/groups", {
    name: "陌生人",
    memberIds: [stranger.user.id],
  });
  assert.equal(invalid.status, 400);
  const blockedName = await postRaw(lin.token, "/api/moments/groups", {
    name: "博彩群",
    memberIds: [su.user.id],
  });
  assert.equal(blockedName.status, 422);

  const removed = await fetch(`${base}/api/moments/groups/${groupId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${lin.token}` },
  });
  assert.equal(removed.status, 200);
  assert.equal((await get(lin.token, "/api/moments/groups")).groups.length, 0);
});

test("text moderation blocks moments, comments and group names", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  const blockedMoment = await postRaw(lin.token, "/api/moments", {
    content: "有人想一起博彩吗",
  });
  assert.equal(blockedMoment.status, 422);
  const published = await post(lin.token, "/api/moments", {
    content: "正常动态",
  });
  const blockedComment = await postRaw(
    su.token,
    `/api/moments/${published.moment.id}/comments`,
    { content: "加我一起 刷 单" },
  );
  assert.equal(blockedComment.status, 422);
  const blockedGroup = await postRaw(lin.token, "/api/moments/groups", {
    name: "办假证",
    memberIds: [su.user.id],
  });
  assert.equal(blockedGroup.status, 422);

  const logs = app.db
    .prepare("SELECT COUNT(*) AS n FROM moderation_items WHERE status = 'blocked'")
    .get() as any;
  assert.ok(Number(logs.n) >= 3);
});

test("manual review gates media posts until an admin approves them", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const admin = await login("13800000004");

  const forbidden = await postRaw(admin.token, "/api/moderation/settings", {
    reviewRequired: true,
  });
  // 审核设置只接受 PATCH。
  assert.notEqual(forbidden.status, 200);
  const settings = await patch(admin.token, "/api/moderation/settings", {
    reviewRequired: true,
  });
  assert.equal(settings.status, 200);
  const nonAdmin = await patch(lin.token, "/api/moderation/settings", {
    reviewRequired: false,
  });
  assert.equal(nonAdmin.status, 403);
  const nonAdminQueue = await getRaw(lin.token, "/api/moderation/queue");
  assert.equal(nonAdminQueue.status, 403);

  const image = await uploadImage(lin.token);
  const pending = await post(lin.token, "/api/moments", {
    content: "待审核的图片动态",
    mediaIds: [image.id],
  });
  assert.equal(pending.moment.status, "pending");
  const momentId = pending.moment.id;

  const suFeed = await get(su.token, "/api/moments");
  assert.equal(suFeed.moments.some((item: any) => item.id === momentId), false);
  const suGet = await getRaw(su.token, `/api/moments/${momentId}`);
  assert.equal(suGet.status, 403);
  const linFeed = await get(lin.token, "/api/moments");
  const own = linFeed.moments.find((item: any) => item.id === momentId);
  assert.equal(own.status, "pending");
  const adminMedia = await getRaw(admin.token, image.url);
  assert.equal(adminMedia.status, 200);

  const bootstrap = await get(admin.token, "/api/bootstrap");
  assert.ok(bootstrap.moments.moderation.pendingCount >= 1);

  const queue = await get(admin.token, "/api/moderation/queue");
  assert.ok(queue.queue.pending.some((item: any) => item.moment.id === momentId));
  assert.equal(queue.queue.reviewRequired, true);

  const wsSu = new WebSocket(`${base.replace("http", "ws")}/ws?token=${su.token}`);
  await waitFor(wsSu, "ready");
  const approvedEvent = waitFor(wsSu, "moment:new");
  const approved = await post(
    admin.token,
    `/api/moderation/moments/${momentId}/approve`,
    {},
  );
  assert.equal(approved.moment.status, "published");
  const event = await approvedEvent;
  assert.equal(event.moment.id, momentId);
  const suFeed2 = await get(su.token, "/api/moments");
  assert.ok(suFeed2.moments.some((item: any) => item.id === momentId));

  // 第二条：审核不通过，作者能看到原因，好友看不到。
  const image2 = await uploadImage(lin.token);
  const pending2 = await post(lin.token, "/api/moments", {
    content: "会被下架的图片动态",
    mediaIds: [image2.id],
  });
  const rejected = await post(
    admin.token,
    `/api/moderation/moments/${pending2.moment.id}/reject`,
    { reason: "图片不清晰，请重新上传" },
  );
  assert.equal(rejected.moment.status, "rejected");
  assert.equal(rejected.moment.reviewReason, "图片不清晰，请重新上传");
  const suFeed3 = await get(su.token, "/api/moments");
  assert.equal(
    suFeed3.moments.some((item: any) => item.id === pending2.moment.id),
    false,
  );
  const linFeed2 = await get(lin.token, "/api/moments");
  const ownRejected = linFeed2.moments.find(
    (item: any) => item.id === pending2.moment.id,
  );
  assert.equal(ownRejected.status, "rejected");

  wsSu.close();
  await patch(admin.token, "/api/moderation/settings", {
    reviewRequired: false,
  });
});

test("reports on moments and comments are handled by admins", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");
  const admin = await login("13800000004");

  const created = await post(lin.token, "/api/moments", {
    content: "会被举报的动态",
  });
  const momentId = created.moment.id;

  const selfReport = await postRaw(lin.token, "/api/reports", {
    targetType: "moment",
    targetId: momentId,
    reason: "自己的动态",
  });
  assert.equal(selfReport.status, 400);
  const first = await postRaw(su.token, "/api/reports", {
    targetType: "moment",
    targetId: momentId,
    reason: "广告营销",
  });
  assert.equal(first.status, 200);
  const duplicate = await postRaw(su.token, "/api/reports", {
    targetType: "moment",
    targetId: momentId,
    reason: "再举报一次",
  });
  assert.equal(duplicate.status, 409);

  const nonAdmin = await getRaw(su.token, "/api/moderation/queue");
  assert.equal(nonAdmin.status, 403);
  let queue = await get(admin.token, "/api/moderation/queue");
  const report = queue.queue.reports.find(
    (item: any) => item.targetId === momentId,
  );
  assert.ok(report);
  assert.equal(report.moment.id, momentId);

  // 先测试“忽略”：动态保留，举报关闭。
  const ignored = await post(
    admin.token,
    `/api/moderation/reports/${report.id}/resolve`,
    { action: "ignore" },
  );
  assert.equal(ignored.report.status, "handled");
  const stillThere = await getRaw(su.token, `/api/moments/${momentId}`);
  assert.equal(stillThere.status, 200);

  // 再举报一条评论，管理员删除评论。
  const comment = await post(su.token, `/api/moments/${momentId}/comments`, {
    content: "一句会被举报的评论",
  });
  const commentReport = await postRaw(chen.token, "/api/reports", {
    targetType: "moment_comment",
    targetId: comment.comment.id,
    reason: "引战",
  });
  assert.equal(commentReport.status, 200);
  queue = await get(admin.token, "/api/moderation/queue");
  const pendingCommentReport = queue.queue.reports.find(
    (item: any) => item.targetType === "moment_comment",
  );
  assert.ok(pendingCommentReport);
  const removedComment = await post(
    admin.token,
    `/api/moderation/reports/${pendingCommentReport.id}/resolve`,
    { action: "remove" },
  );
  assert.equal(removedComment.report.status, "handled");
  const momentAfterComment = await get(su.token, `/api/moments/${momentId}`);
  assert.equal(momentAfterComment.moment.comments.length, 0);

  // 举报动态并删除：动态、媒体和评论一起消失。
  const image = await uploadImage(lin.token);
  const withImage = await post(lin.token, "/api/moments", {
    content: "带图会被删除的动态",
    mediaIds: [image.id],
  });
  assert.ok(withImage.moment, `publish failed: ${JSON.stringify(withImage)}`);
  await postRaw(su.token, "/api/reports", {
    targetType: "moment",
    targetId: withImage.moment.id,
    reason: "违规图片",
  });
  queue = await get(admin.token, "/api/moderation/queue");
  const imageReport = queue.queue.reports.find(
    (item: any) => item.targetId === withImage.moment.id,
  );
  assert.ok(imageReport);
  await post(admin.token, `/api/moderation/reports/${imageReport.id}/resolve`, {
    action: "remove",
  });
  const gone = await getRaw(su.token, `/api/moments/${withImage.moment.id}`);
  assert.equal(gone.status, 404);
  const mediaGone = await getRaw(lin.token, image.url);
  assert.equal(mediaGone.status, 404);
});
