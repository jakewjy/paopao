import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import { createSticker, createUser, MESSAGE_PAGE_MAX, resolveLegacyDbPath } from "../src/db.ts";
import {
  MESSAGE_RECALL_WINDOW_MS,
  MESSAGE_TEXT_MAX,
} from "../../shared/messages.ts";
import { MAX_FILE_BYTES } from "../../shared/fileTransfer.ts";
import { STICKER_LIMITS } from "../../shared/stickers.ts";
import type { StickerSearchProvider } from "../src/stickerSearch.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

/** 用来验证静态资源压缩；要大于服务端的 1KB 压缩阈值。 */
const BIG_JS = `/* compress me */\n${'console.log("paopao");\n'.repeat(120)}`;

/** Deterministic stand-in for the public web sticker search (no network). */
const fakeStickerSearch: StickerSearchProvider = {
  async search(query: string) {
    return [
      {
        id: "ds_1111111122222222",
        title: `${query}表情`,
        thumbUrl: "/api/sticker-search/thumb/ds_1111111122222222",
        source: "test",
      },
      {
        id: "ds_3333333344444444",
        title: "测试网络表情二",
        thumbUrl: "/api/sticker-search/thumb/ds_3333333344444444",
        source: "test",
      },
    ];
  },
  async getThumb(id: string) {
    if (id === "ds_1111111122222222" || id === "ds_3333333344444444") {
      return { mime: "image/png", buffer: TEST_PNG, title: "猫表情", source: "test" };
    }
    return null;
  },
  async getSticker(id: string) {
    if (id === "ds_1111111122222222") {
      return { mime: "image/png", buffer: TEST_PNG, title: "猫表情", source: "test" };
    }
    if (id === "ds_3333333344444444") {
      return { mime: "image/png", buffer: TEST_PNG, title: "测试网络表情二", source: "test" };
    }
    return null;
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
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-test-"));
  const staticDir = path.join(tmp, "static");
  mkdirSync(path.join(staticDir, "assets"), { recursive: true });
  mkdirSync(path.join(staticDir, "icons"), { recursive: true });
  writeFileSync(path.join(staticDir, "index.html"), "<html>ok</html>");
  writeFileSync(path.join(staticDir, "assets", "app.js"), "console.log('ok')");
  writeFileSync(path.join(staticDir, "assets", "big.js"), BIG_JS);
  // PWA 安装 / 图标缓存回归用：manifest + 两张图标。
  writeFileSync(
    path.join(staticDir, "manifest.webmanifest"),
    JSON.stringify({ name: "泡泡", icons: [] }),
  );
  writeFileSync(path.join(staticDir, "icons", "icon-192.png"), TEST_PNG);
  writeFileSync(
    path.join(staticDir, "icons", "apple-touch-icon-180.png"),
    TEST_PNG,
  );
  app = createApp({
    dbPath: path.join(tmp, "test.db"),
    staticDir,
    stickerSearch: fakeStickerSearch,
  });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("demo seed exposes a coupled conversation and a normal conversation", async () => {
  const { token, user } = await login("13800000001");
  const data = await get(token, "/api/bootstrap");
  assert.equal(user.name, "林一");
  assert.equal(data.couple.active, true);
  assert.equal(data.couple.partner.id, "u_su");
  assert.equal(data.couple.days >= 1, true);
  assert.equal(data.conversations.length, 4);
  // 文件传输助手固定置顶，且是每个账号自己的单成员会话。
  const assistant = data.conversations[0];
  assert.equal(assistant.kind, "assistant");
  assert.equal(assistant.peer.name, "文件传输助手");
  assert.equal(assistant.memberCount, 1);
  assert.equal(assistant.peer.id, "assistant:u_lin");
  assert.equal(assistant.isPartner, false);
  assert.equal(assistant.couple.active, false);
  const couple = data.conversations.find((item: any) => item.isPartner);
  const friend = data.conversations.find(
    (item: any) => item.kind === "direct" && !item.isPartner,
  );
  const group = data.conversations.find((item: any) => item.kind === "group");
  assert.equal(group.peer.name, "周末小分队");
  assert.equal(group.memberCount, 3);
  assert.ok(couple);
  assert.ok(friend);
  assert.equal(friend.couple.active, false);
  assert.equal(couple.peerReadSeq, 2);
});

test("anniversary drives the days-in-love counter", async () => {
  const a = await login("13800000001");
  const before = await get(a.token, "/api/couple");
  assert.ok(before.couple.days > 1);

  const response = await fetch(`${base}/api/couple/settings`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ anniversary: "2025-01-01" }),
  });
  assert.equal(response.status, 200);
  const after = await get(a.token, "/api/couple");
  assert.ok(after.couple.days > before.couple.days);

  await fetch(`${base}/api/couple/settings`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ anniversary: "2025-05-20" }),
  });
});

test("messages, unread counts and read receipts stay consistent", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const before = await get(a.token, "/api/bootstrap");
  const couple = before.conversations.find((item: any) => item.isPartner);

  const sent = await post(a.token, `/api/conversations/${couple.id}/messages`, {
    content: "测试消息",
    clientMsgId: "test-msg-1",
  });
  assert.equal(sent.message.seq, 5);

  const duplicate = await post(a.token, `/api/conversations/${couple.id}/messages`, {
    content: "测试消息",
    clientMsgId: "test-msg-1",
  });
  assert.equal(duplicate.message.id, sent.message.id);

  const bData = await get(b.token, "/api/bootstrap");
  const bCouple = bData.conversations.find((item: any) => item.id === couple.id);
  assert.equal(bCouple.unreadCount, 2);

  await post(b.token, `/api/conversations/${couple.id}/read`, { seq: 5 });
  const after = await get(a.token, "/api/bootstrap");
  const aCouple = after.conversations.find((item: any) => item.id === couple.id);
  assert.equal(aCouple.peerReadSeq, 5);
});

test("messages can be recalled within five minutes and leave a tombstone", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const data = await get(a.token, "/api/bootstrap");
  const conversation = data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === "u_su",
  );
  assert.ok(conversation);
  const messagesPath = `/api/conversations/${conversation.id}/messages`;

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  const sent = await post(a.token, messagesPath, {
    content: "这条消息稍后会撤回",
    clientMsgId: "recall-msg-1",
  });
  assert.ok(sent.message.id);

  // 撤回会实时通知双方（发送者的其它设备也需要同步成墓碑）。
  const recallA = waitFor(wsA, "message:recalled");
  const recallB = waitFor(wsB, "message:recalled");
  const recalled = await post(
    a.token,
    `/api/messages/${sent.message.id}/recall`,
    {},
  );
  assert.equal(recalled.message.id, sent.message.id);
  assert.equal(recalled.message.content, "");
  assert.ok(recalled.message.recalledAt >= sent.message.createdAt);
  const eventA = await recallA;
  const eventB = await recallB;
  assert.equal(eventA.message.id, sent.message.id);
  assert.equal(eventB.message.id, sent.message.id);
  assert.equal(eventB.message.content, "");

  // 刷新后仍然是墓碑，原文字已经从消息体里消失。
  const history = await get(a.token, `${messagesPath}?limit=100`);
  const persisted = history.messages.find(
    (item: any) => item.id === sent.message.id,
  );
  assert.ok(persisted);
  assert.equal(persisted.content, "");
  assert.equal(persisted.recalledAt, recalled.message.recalledAt);

  const bAfter = await get(b.token, "/api/bootstrap");
  const bConversation = bAfter.conversations.find(
    (item: any) => item.id === conversation.id,
  );
  assert.equal(bConversation.lastMessage.id, sent.message.id);
  assert.equal(bConversation.lastMessage.content, "");
  assert.ok(bConversation.lastMessage.recalledAt);

  // 重复撤回是幂等的。
  const again = await post(
    a.token,
    `/api/messages/${sent.message.id}/recall`,
    {},
  );
  assert.equal(again.message.recalledAt, recalled.message.recalledAt);

  // 只有发送者可以撤回；对方撤回会被拒绝。
  const others = await post(a.token, messagesPath, {
    content: "这条由林一发送",
    clientMsgId: "recall-msg-2",
  });
  const forbidden = await postRaw(
    b.token,
    `/api/messages/${others.message.id}/recall`,
    {},
  );
  assert.equal(forbidden.status, 403);
  assert.match(
    ((await forbidden.json()) as { error: string }).error,
    /自己发送/,
  );

  // 超过 5 分钟（以服务端时间为准）不能再撤回。
  const expired = await post(a.token, messagesPath, {
    content: "这条已经超过五分钟",
    clientMsgId: "recall-msg-3",
  });
  app.db
    .prepare("UPDATE messages SET created_at = ? WHERE id = ?")
    .run(Date.now() - MESSAGE_RECALL_WINDOW_MS - 1000, expired.message.id);
  const tooLate = await postRaw(
    a.token,
    `/api/messages/${expired.message.id}/recall`,
    {},
  );
  assert.equal(tooLate.status, 400);
  assert.match(
    ((await tooLate.json()) as { error: string }).error,
    /5 分钟/,
  );

  const missing = await postRaw(
    a.token,
    "/api/messages/m_missing/recall",
    {},
  );
  assert.equal(missing.status, 404);

  // 图片撤回后，旧媒体链接也不能再下载原图。
  const upload = await fetch(
    `${base}/api/conversations/${conversation.id}/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "image/png",
      },
      body: TEST_PNG,
    },
  );
  assert.equal(upload.status, 200);
  const imageMedia = (await upload.json()) as any;
  const image = await post(a.token, messagesPath, {
    type: "image",
    content: JSON.stringify({
      mediaId: imageMedia.media.id,
      width: 1,
      height: 1,
    }),
    clientMsgId: "recall-image-1",
  });
  const visibleBefore = await fetch(
    `${base}/api/media/${imageMedia.media.id}`,
    { headers: { Authorization: `Bearer ${b.token}` } },
  );
  assert.equal(visibleBefore.status, 200);
  await post(a.token, `/api/messages/${image.message.id}/recall`, {});
  for (const token of [a.token, b.token]) {
    const hidden = await fetch(
      `${base}/api/media/${imageMedia.media.id}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(hidden.status, 404);
  }

  wsA.close();
  wsB.close();
});

test("group message recall reaches every member and is sender-only", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");
  const data = await get(a.token, "/api/bootstrap");
  const group = data.conversations.find(
    (item: any) => item.kind === "group" && item.peer.name === "周末小分队",
  );
  assert.ok(group);
  const messagesPath = `/api/conversations/${group.id}/messages`;

  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  const wsC = new WebSocket(`${base.replace("http", "ws")}/ws?token=${c.token}`);
  await Promise.all([waitFor(wsB, "ready"), waitFor(wsC, "ready")]);

  const sent = await post(a.token, messagesPath, {
    content: "群里发错了，马上撤回",
    clientMsgId: "group-recall-1",
  });
  const permitted = await postRaw(
    b.token,
    `/api/messages/${sent.message.id}/recall`,
    {},
  );
  assert.equal(permitted.status, 403);

  const recallB = waitFor(wsB, "message:recalled");
  const recallC = waitFor(wsC, "message:recalled");
  await post(a.token, `/api/messages/${sent.message.id}/recall`, {});
  const eventB = await recallB;
  const eventC = await recallC;
  assert.equal(eventB.message.id, sent.message.id);
  assert.equal(eventC.message.id, sent.message.id);
  assert.equal(eventB.message.content, "");
  assert.ok(eventB.message.recalledAt);

  const history = await get(c.token, `${messagesPath}?limit=100`);
  const tombstone = history.messages.find(
    (item: any) => item.id === sent.message.id,
  );
  assert.ok(tombstone);
  assert.equal(tombstone.content, "");
  assert.ok(tombstone.recalledAt);

  wsB.close();
  wsC.close();
});

test("couple unbind and rebind with a different partner", async () => {
  const a = await login("13800000001");
  const c = await login("13800000003");

  await post(a.token, "/api/couple/unbind", {});
  const unbound = await get(a.token, "/api/couple");
  assert.equal(unbound.couple.active, false);

  const invite = await post(a.token, "/api/couple/invite", {});
  assert.equal(invite.code.length, 6);
  const bound = await post(c.token, "/api/couple/bind", { code: invite.code });
  assert.equal(bound.couple.active, true);
  assert.equal(bound.couple.partner.id, "u_lin");

  const data = await get(a.token, "/api/bootstrap");
  assert.equal(data.couple.partner.id, "u_chen");
  const created = data.conversations.find((item: any) => item.peer.id === "u_chen");
  assert.ok(created);
  assert.equal(created.isPartner, true);

  await post(c.token, "/api/couple/unbind", {});
});

test("rebinding the same person inside the cooldown is rejected", async () => {
  const a = await login("13800000001");
  const c = await login("13800000003");
  const invite = await post(a.token, "/api/couple/invite", {});
  const response = await postRaw(c.token, "/api/couple/bind", {
    code: invite.code,
  });
  assert.equal(response.status, 400);
  const body = (await response.json()) as { error: string };
  assert.match(body.error, /7 天/);
});

test("static assets are served with no-cache and HEAD is supported", async () => {
  const get = await fetch(`${base}/`);
  assert.equal(get.status, 200);
  assert.equal(await get.text(), "<html>ok</html>");

  const head = await fetch(`${base}/`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");

  const asset = await fetch(`${base}/assets/app.js`);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get("cache-control"), "no-cache");

  // 前端用来判断自己是不是最新构建；测试环境没有 build.json，返回 id:null。
  const version = await fetch(`${base}/api/version`);
  assert.equal(version.status, 200);
  assert.equal((await version.json()).id, null);

  // 带扩展名的越权路径不能回退成 SPA 入口：既不该读到包内容，也不该返回 200 HTML。
  const traversal = await fetch(`${base}/../package.json`, {
    headers: { "x-test": "traversal" },
  });
  assert.equal(traversal.status, 404);
  assert.equal(await traversal.text(), "Not found");
});

test("PWA icons and manifest revalidate unless the URL is content-versioned", async () => {
  // 图标和 manifest 的 URL 是固定的（/icons/icon-192.png、/manifest.webmanifest）。
  // 换图标时文件名不变，如果给一天（甚至 stale 一周）的缓存，浏览器 / iOS 主屏幕
  // 会一直显示旧图标 —— 2026-11-12 换「双泡」后 iPhone 还是旧「心泡」就是这个坑。
  // 所以：没版本号 → no-cache 每次校验；构建注入 ?v=<内容哈希> → immutable 长缓存。
  for (const pathname of [
    "/icons/icon-192.png",
    "/icons/apple-touch-icon-180.png",
    "/manifest.webmanifest",
  ]) {
    const response = await fetch(`${base}${pathname}`);
    assert.equal(response.status, 200, pathname);
    assert.equal(
      response.headers.get("cache-control"),
      "no-cache",
      `${pathname} 必须每次回源校验`,
    );
  }

  const versioned = await fetch(`${base}/icons/icon-192.png?v=test1234`);
  assert.equal(versioned.status, 200);
  assert.equal(
    versioned.headers.get("cache-control"),
    "public, max-age=31536000, immutable",
  );

  const manifest = await fetch(`${base}/manifest.webmanifest`);
  assert.match(
    manifest.headers.get("content-type") ?? "",
    /^application\/manifest\+json/,
  );

  // 未版本化图标仍支持条件请求：回源只是 304，不会每次都传整个文件。
  const first = await fetch(`${base}/icons/icon-192.png`);
  const etag = first.headers.get("etag");
  assert.ok(etag);
  const cached = await fetch(`${base}/icons/icon-192.png`, {
    headers: { "if-none-match": etag },
  });
  assert.equal(cached.status, 304);
});

test("missing hashed assets are 404 instead of falling back to the SPA shell", async () => {
  // 部署后旧页面会请求上一版的 chunk-<hash>。以前这里回退成 index.html
  // （200 + HTML），浏览器当 ES module 解析失败，页面会卡在启动页。
  const missing = await fetch(`${base}/assets/chunk-DOESNOTEXIST.js`);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), "Not found");
});

test("unversioned static assets answer conditional requests with 304", async () => {
  const first = await fetch(`${base}/assets/app.js`);
  assert.equal(first.status, 200);
  const etag = first.headers.get("etag");
  const lastModified = first.headers.get("last-modified");
  assert.ok(etag);
  assert.ok(lastModified);

  const byEtag = await fetch(`${base}/assets/app.js`, {
    headers: { "if-none-match": etag },
  });
  assert.equal(byEtag.status, 304);
  assert.equal(await byEtag.text(), "");

  const byDate = await fetch(`${base}/assets/app.js`, {
    headers: { "if-modified-since": lastModified },
  });
  assert.equal(byDate.status, 304);
});

test("static assets are compressed according to Accept-Encoding", async () => {
  const gzip = await fetch(`${base}/assets/big.js`, {
    headers: { "accept-encoding": "gzip" },
  });
  assert.equal(gzip.status, 200);
  assert.equal(gzip.headers.get("content-encoding"), "gzip");
  assert.match(gzip.headers.get("vary") ?? "", /Accept-Encoding/);
  assert.equal(await gzip.text(), BIG_JS);

  // 明确要求不压缩时发原文件，避免把压缩字节发给不支持的客户端。
  const identity = await fetch(`${base}/assets/big.js`, {
    headers: { "accept-encoding": "identity" },
  });
  assert.equal(identity.status, 200);
  assert.equal(identity.headers.get("content-encoding"), null);
  assert.equal(await identity.text(), BIG_JS);

  // HEAD 也要带上与 GET 一致的压缩响应头。
  const head = await fetch(`${base}/assets/big.js`, {
    method: "HEAD",
    headers: { "accept-encoding": "gzip" },
  });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-encoding"), "gzip");
  assert.equal(await head.text(), "");
});

test("admin accounts are hidden from phone search for normal users", async () => {
  const adminPhone = "19900000077";
  const created = createUser(app.db, adminPhone, "搜索测试管理员");
  app.db
    .prepare("UPDATE users SET is_admin = 1 WHERE id = ?")
    .run(created.id);

  const normal = await login("13800000001");
  const hidden = await fetch(
    `${base}/api/users/search?phone=${adminPhone}`,
    { headers: { Authorization: `Bearer ${normal.token}` } },
  );
  assert.equal(hidden.status, 404);

  // 本机验证码登录管理员（没有设置密码），管理员之间仍然可以互相搜索。
  const admin = await login("13800000004");
  const visible = await fetch(
    `${base}/api/users/search?phone=${adminPhone}`,
    { headers: { Authorization: `Bearer ${admin.token}` } },
  );
  assert.equal(visible.status, 200);
  const body = (await visible.json()) as { user: { name: string } };
  assert.equal(body.user.name, "搜索测试管理员");
});

test("admin user stats are admin-only and count real joins", async () => {
  const normal = await login("13800000001");
  const denied = await fetch(`${base}/api/moderation/stats`, {
    headers: { Authorization: `Bearer ${normal.token}` },
  });
  assert.equal(denied.status, 403);

  const admin = await login("13800000004");
  const before = await get(admin.token, "/api/moderation/stats");
  const phone = "19900000066";
  createUser(app.db, phone, "统计新用户");
  const after = await get(admin.token, "/api/moderation/stats");

  assert.equal(after.stats.totalUsers, before.stats.totalUsers + 1);
  assert.equal(after.stats.today, before.stats.today + 1);
  assert.equal(after.stats.demoUsers, before.stats.demoUsers);
  assert.equal(after.stats.daily.length, 30);
  assert.ok(after.stats.daily.at(-1).count >= 1);
  assert.ok(Array.isArray(after.stats.recent));
  assert.ok(
    after.stats.recent.every((user: any) => !/^\d{11}$/.test(user.phone)),
    "recent users must expose masked phone numbers only",
  );
  assert.ok(after.stats.groups >= 1);
});

test("admin can list all users, start a chat with anyone and read group messages", async () => {
  const admin = await login("13800000004");
  const target = await login("19900000091");

  // 全量 + 分页：以前管理端只拿最近 20 个，新注册的人不一定看得到。
  const all = await get(admin.token, "/api/admin/users?limit=200");
  assert.equal(all.users.length, all.total);
  assert.ok(all.total >= 2);
  const first = await get(admin.token, "/api/admin/users?limit=2&offset=0");
  const second = await get(admin.token, "/api/admin/users?limit=2&offset=2");
  assert.equal(first.users.length, 2);
  assert.notEqual(first.users[0].id, second.users[0].id);

  // 直接开聊：重复点「发消息」复用同一个会话。
  const chat = await post(
    admin.token,
    `/api/admin/users/${target.user.id}/chat`,
    {},
  );
  assert.ok(chat.conversationId);
  const again = await post(
    admin.token,
    `/api/admin/users/${target.user.id}/chat`,
    {},
  );
  assert.equal(again.conversationId, chat.conversationId);

  // 群聊只读视图：列表 + 消息（带发送者昵称）。
  const groups = await get(admin.token, "/api/admin/groups");
  assert.ok(groups.groups.length >= 1);
  const group = groups.groups[0];
  const page = await get(
    admin.token,
    `/api/admin/groups/${group.id}/messages?limit=10`,
  );
  assert.ok(Array.isArray(page.messages));
  assert.ok(
    page.messages.every((message: any) => typeof message.senderName === "string"),
  );

  // 非管理员一律 403。
  for (const pathname of [
    "/api/admin/users",
    "/api/admin/groups",
    `/api/admin/groups/${group.id}/messages`,
  ]) {
    const response = await fetch(`${base}${pathname}`, {
      headers: { Authorization: `Bearer ${target.token}` },
    });
    assert.equal(response.status, 403, `${pathname} must be admin-only`);
  }
});

test("moderation queue shows the content of a reported message", async () => {
  const admin = await login("13800000004");
  const row = app.db
    .prepare(
      "SELECT m.id, m.sender_id FROM messages m WHERE m.type = 'text' AND length(m.content) > 0 LIMIT 1",
    )
    .get() as any;
  assert.ok(row, "种子数据里应该有一条文本消息");
  app.db
    .prepare(
      "INSERT INTO reports (id, reporter_id, target_type, target_id, reason, created_at, status) VALUES (?,?,?,?,?,?,?)",
    )
    .run("r_test_content", row.sender_id, "message", row.id, "测试举报", Date.now(), "open");
  const queue = await get(admin.token, "/api/moderation/queue");
  const report = queue.queue.reports.find(
    (item: any) => item.id === "r_test_content",
  );
  assert.ok(report, "举报应该出现在队列里");
  assert.equal(report.message.id, row.id);
  assert.ok(report.message.content.length > 0);
  assert.ok(report.message.senderName.length > 0);
});

test("admin can search users, reset a password (kicking old sessions) and edit profiles", async () => {
  const phone = "19900000042";
  const target = await login(phone); // 新手机号会自动用测试密码注册
  const admin = await login("13800000004");

  const denied = await fetch(`${base}/api/admin/users?q=${phone}`, {
    headers: { Authorization: `Bearer ${target.token}` },
  });
  assert.equal(denied.status, 403);

  const found = await get(admin.token, `/api/admin/users?q=${phone}`);
  assert.equal(found.users.length, 1);
  assert.equal(found.users[0].id, target.user.id);
  assert.equal(found.users[0].hasPassword, true);

  const profileResponse = await fetch(
    `${base}/api/admin/users/${target.user.id}/profile`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "管理员改的名", bio: "客服处理" }),
    },
  );
  assert.equal(profileResponse.status, 200);
  const profile = (await profileResponse.json()) as any;
  assert.equal(profile.user.name, "管理员改的名");
  assert.equal(profile.user.bio, "客服处理");

  const resetResponse = await fetch(
    `${base}/api/admin/users/${target.user.id}/reset-password`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(resetResponse.status, 200);
  const reset = (await resetResponse.json()) as any;
  assert.equal(reset.temporary, true);
  assert.ok(reset.password && reset.password.length >= 12);

  // 旧 token（会话版本 0）立即失效，旧密码也登录不了。
  const oldToken = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${target.token}` },
  });
  assert.equal(oldToken.status, 401);

  const oldLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: TEST_PASSWORD }),
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: reset.password }),
  });
  assert.equal(newLogin.status, 200);
  const newToken = (await newLogin.json()) as { token: string };
  const bootstrap = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${newToken.token}` },
  });
  assert.equal(bootstrap.status, 200);

  const codeLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(codeLogin.status, 403);

  // 管理员不能通过这个接口重置另一个管理员，也不能把密码设得太弱。
  const resetAdmin = await fetch(
    `${base}/api/admin/users/${admin.user.id}/reset-password`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(resetAdmin.status, 403);

  const weak = await fetch(
    `${base}/api/admin/users/${target.user.id}/reset-password`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "123" }),
    },
  );
  assert.equal(weak.status, 400);
});

test("admin can ban/unban users, clear moods, and announcements are admin-only", async () => {
  const phone = "19900000043";
  const target = await login(phone);
  const admin = await login("13800000004");

  const moodResponse = await fetch(`${base}/api/me/mood`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${target.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ mood: "happy" }),
  });
  assert.equal(moodResponse.status, 200);

  const before = await get(admin.token, `/api/admin/users?q=${phone}`);
  assert.equal(before.users[0].hasMood, true);
  assert.equal(before.users[0].disabled, false);

  const clearMood = await fetch(
    `${base}/api/admin/users/${target.user.id}/clear-mood`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(clearMood.status, 200);
  const cleared = (await clearMood.json()) as any;
  assert.equal(cleared.user.hasMood, false);

  const ban = await fetch(
    `${base}/api/admin/users/${target.user.id}/status`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ disabled: true, reason: "测试封禁" }),
    },
  );
  assert.equal(ban.status, 200);
  const banned = (await ban.json()) as any;
  assert.equal(banned.user.disabled, true);
  assert.equal(banned.user.disabledReason, "测试封禁");

  // 封禁后旧 token 失效，密码登录被拒。
  const oldToken = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${target.token}` },
  });
  assert.equal(oldToken.status, 401);
  const bannedLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: TEST_PASSWORD }),
  });
  assert.equal(bannedLogin.status, 403);

  const unban = await fetch(
    `${base}/api/admin/users/${target.user.id}/status`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ disabled: false }),
    },
  );
  assert.equal(unban.status, 200);
  const unbanned = (await unban.json()) as any;
  assert.equal(unbanned.user.disabled, false);

  const relogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: TEST_PASSWORD }),
  });
  assert.equal(relogin.status, 200);

  // 管理员账号不能被封禁。
  const banAdmin = await fetch(
    `${base}/api/admin/users/${admin.user.id}/status`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ disabled: true }),
    },
  );
  assert.equal(banAdmin.status, 403);

  // 普通用户不能发布公告（以前这个接口漏了管理员校验）。
  const normal = await login("13800000001");
  const publish = await fetch(`${base}/api/announcements`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${normal.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      version: "test",
      title: "测试公告",
      items: ["不应该成功"],
    }),
  });
  assert.equal(publish.status, 403);
});

test("temporary bans carry a deadline, show it at login, and expire by themselves", async () => {
  const phone = "19900000046";
  const target = await login(phone);
  const admin = await login("13800000004");

  const ban = await postRaw(admin.token, `/api/admin/users/${target.user.id}/status`, {
    disabled: true,
    reason: "临时封禁测试",
    minutes: 60,
  });
  assert.equal(ban.status, 200);
  const banned = (await ban.json()) as any;
  assert.equal(banned.user.disabled, true);
  assert.equal(banned.user.disabledReason, "临时封禁测试");
  assert.equal(typeof banned.user.disabledUntil, "number");
  const remainingMinutes = Math.round(
    (banned.user.disabledUntil - Date.now()) / 60_000,
  );
  assert.equal(remainingMinutes, 60);

  // 登录被拒，提示里带「自动解封」的时间。
  const denied = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: TEST_PASSWORD }),
  });
  assert.equal(denied.status, 403);
  const deniedBody = (await denied.json()) as any;
  assert.match(String(deniedBody.error), /账号已被管理员封禁/);
  assert.match(String(deniedBody.error), /自动解封/);

  // 把到期时间改到过去：不用等一小时，懒解除后就能登录。
  app.db
    .prepare("UPDATE users SET disabled_until = ? WHERE id = ?")
    .run(Date.now() - 1000, target.user.id);
  const after = await get(admin.token, `/api/admin/users?q=${phone}`);
  assert.equal(after.users[0].disabled, false);
  assert.equal(after.users[0].disabledUntil, null);
  const relogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: TEST_PASSWORD }),
  });
  assert.equal(relogin.status, 200);

  // 管理员不能靠「永久封禁」绕过自己的账号。
  const banAdmin = await postRaw(admin.token, `/api/admin/users/${admin.user.id}/status`, {
    disabled: true,
    minutes: 60,
  });
  assert.equal(banAdmin.status, 403);
});

test("tester accounts are counted separately from real users and can be reclassified", async () => {
  const admin = await login("13800000004");
  // 测试号段（13900000xxx）自动识别为测试员；普通手机号默认真人。
  const testerPhone = "13900000171";
  const tester = await login(testerPhone);
  const realPhone = "18800000171";
  const real = await login(realPhone);

  const testerView = await get(
    admin.token,
    `/api/admin/users?q=${testerPhone}`,
  );
  assert.equal(testerView.users[0].tester, true);
  assert.equal(testerView.users[0].testerOverride, null);
  const realView = await get(admin.token, `/api/admin/users?q=${realPhone}`);
  assert.equal(realView.users[0].tester, false);

  const before = (await get(admin.token, "/api/moderation/stats")).stats;
  assert.ok(before.testerUsers >= 1);
  assert.ok(before.recentTesters.some((row: any) => row.id === tester.user.id));
  assert.ok(!before.recent.some((row: any) => row.id === tester.user.id));
  assert.ok(!before.recentTesters.some((row: any) => row.id === real.user.id));

  // 手动改成真人：从测试员统计移到真人统计。
  const reclassify = await postRaw(
    admin.token,
    `/api/admin/users/${tester.user.id}/tester`,
    { tester: false },
  );
  assert.equal(reclassify.status, 200);
  const reclassified = (await reclassify.json()) as any;
  assert.equal(reclassified.user.tester, false);
  assert.equal(reclassified.user.testerOverride, false);
  const after = (await get(admin.token, "/api/moderation/stats")).stats;
  assert.equal(after.testerUsers, before.testerUsers - 1);
  assert.ok(after.recent.some((row: any) => row.id === tester.user.id));

  // 恢复自动识别：又回到测试员。
  const restore = await postRaw(
    admin.token,
    `/api/admin/users/${tester.user.id}/tester`,
    { tester: null },
  );
  assert.equal(restore.status, 200);
  const restored = (await restore.json()) as any;
  assert.equal(restored.user.tester, true);
  assert.equal(restored.user.testerOverride, null);

  // 普通用户不能改身份。
  const denied = await postRaw(tester.token, `/api/admin/users/${tester.user.id}/tester`, {
    tester: false,
  });
  assert.equal(denied.status, 403);
});

test("admin can force-unbind a couple, and only admins can call it", async () => {
  const a = await login("19900000044");
  const b = await login("19900000045");
  const admin = await login("13800000004");

  const invite = await post(a.token, "/api/couple/invite", {});
  const bound = await post(b.token, "/api/couple/bind", {
    code: invite.code,
  });
  assert.equal(bound.couple.active, true);

  const denied = await fetch(
    `${base}/api/admin/users/${a.user.id}/unbind-couple`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${b.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(denied.status, 403);

  const response = await fetch(
    `${base}/api/admin/users/${a.user.id}/unbind-couple`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as any;
  assert.equal(body.user.partnerName, null);

  const state = await get(b.token, "/api/couple");
  assert.equal(state.couple.active, false);

  // 已经解除后再解一次会提示没有绑定。
  const again = await fetch(
    `${base}/api/admin/users/${a.user.id}/unbind-couple`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(again.status, 400);
});

test("websocket delivers messages and read receipts in real time", async () => {
  // 用一对新账号并绑定情侣关系，避免受前面「解除绑定 + 7 天冷却」用例影响。
  // 已读回执只在关系开启时下发（RELATIONSHIP_MODES_SPEC「任一方关闭双方都看不到」），
  // 服务端闸门由 db.areReadReceiptsVisible 统一判断。
  const phoneA = `199${String(Date.now()).slice(-8)}`;
  const phoneB = `199${String(Date.now() + 1).slice(-8)}`;
  const a = await login(phoneA);
  const b = await login(phoneB);
  assert.ok(a.user && b.user);
  const invite = await post(a.token, "/api/couple/invite", {});
  const bound = await post(b.token, "/api/couple/bind", { code: invite.code });
  assert.equal(bound.couple.active, true);
  const conversation = await post(a.token, "/api/conversations", {
    phone: phoneB,
  });
  const conversationId = conversation.conversation.id;

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  const ackPromise = waitFor(wsA, "message:ack");
  const echoPromise = waitFor(wsA, "message:new");
  const incomingPromise = waitFor(wsB, "message:new");
  wsA.send(
    JSON.stringify({
      type: "message:send",
      conversationId,
      content: "实时消息",
      clientMsgId: "ws-msg-1",
    }),
  );
  const ack = await ackPromise;
  const echo = await echoPromise;
  const incoming = await incomingPromise;
  assert.ok(ack.message.seq > 0);
  assert.equal(echo.message.id, ack.message.id);
  assert.equal(incoming.message.content, "实时消息");

  const readPromise = waitFor(wsA, "conversation:read");
  wsB.send(
    JSON.stringify({
      type: "conversation:read",
      conversationId,
      seq: ack.message.seq,
    }),
  );
  const read = await readPromise;
  assert.equal(read.userId, b.user.id);
  assert.equal(read.seq, ack.message.seq);

  wsA.close();
  wsB.close();
});

test("call signaling relays invite, accept, offer and hangup", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.peer.id === "u_su",
  );

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  const incomingPromise = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "video",
    }),
  );
  const incoming = await incomingPromise;
  assert.equal(incoming.fromUser.id, "u_lin");
  assert.equal(incoming.callType, "video");

  const acceptedPromise = waitFor(wsA, "call:accepted");
  wsB.send(JSON.stringify({ type: "call:accept", callId: incoming.callId }));
  await acceptedPromise;

  const offerPromise = waitFor(wsB, "webrtc:offer");
  wsA.send(
    JSON.stringify({
      type: "webrtc:offer",
      callId: incoming.callId,
      sdp: { type: "offer", sdp: "v=0\r\n" },
    }),
  );
  const offer = await offerPromise;
  assert.equal(offer.sdp.type, "offer");

  const recordPromise = waitFor(wsB, "message:new");
  const endedPromise = waitFor(wsB, "call:ended");
  wsA.send(JSON.stringify({ type: "call:end", callId: incoming.callId }));
  const ended = await endedPromise;
  assert.equal(ended.reason, "hangup");

  // 挂断后会话里要留一条通话记录，发起方是主叫，时长从接听开始算。
  const recordEvent = await recordPromise;
  const record = recordEvent.message;
  assert.equal(record.type, "call");
  assert.equal(record.senderId, "u_lin");
  const recordContent = JSON.parse(record.content);
  assert.equal(recordContent.callType, "video");
  assert.equal(recordContent.status, "answered");
  assert.ok(recordContent.duration >= 0 && recordContent.duration <= 5);

  const history = await get(a.token, `/api/conversations/${conversation.id}/messages?limit=50`);
  const persisted = history.messages.find((item: any) => item.id === record.id);
  assert.ok(persisted, "call record should be persisted in message history");
  assert.equal(persisted.type, "call");
  assert.deepEqual(JSON.parse(persisted.content), recordContent);

  wsA.close();
  wsB.close();
});

test("crossed calls tell both sides the other party is busy", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.peer.id === "u_su",
  );

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  // A 的呼叫先到，B 还在响铃；B 紧接着也发起呼叫，模拟双方同时互打。
  const incomingB = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "video",
    }),
  );
  const incoming = await incomingB;

  // 后发起的一方要看到「对方忙」，而不是被说成「你正在通话中」。
  const busyError = waitFor(wsB, "error");
  wsB.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "video",
    }),
  );
  const busy = await busyError;
  assert.equal(busy.requestType, "call:invite");
  assert.match(busy.message, /对方忙/);

  // B 忙线时客户端自动拒接：A 收到带 busy 原因的 call:rejected，
  // 而不是和「对方主动拒绝」一样的普通事件。
  const rejectedA = waitFor(wsA, "call:rejected");
  const recordA = waitFor(wsA, "message:new");
  wsB.send(
    JSON.stringify({
      type: "call:reject",
      callId: incoming.callId,
      reason: "busy",
    }),
  );
  const rejected = await rejectedA;
  assert.equal(rejected.callId, incoming.callId);
  assert.equal(rejected.reason, "busy");

  // 通话记录写「忙线未接」，不能写成对方主动拒绝。
  const recordEvent = await recordA;
  const record = JSON.parse(recordEvent.message.content);
  assert.equal(record.status, "busy");
  assert.equal(record.callType, "video");

  // 拒接后通话已经清理，双方都能重新发起，不会卡在忙线里。
  const incomingAgain = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "audio",
    }),
  );
  const again = await incomingAgain;
  // call:ended 只发给对方的连接（发起挂断的那条连接不回给自己）。
  const endedB = waitFor(wsB, "call:ended");
  wsA.send(JSON.stringify({ type: "call:end", callId: again.callId }));
  assert.equal((await endedB).callId, again.callId);

  wsA.close();
  wsB.close();
});

test("calling someone already in a call tells the caller the other party is busy", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");

  const bootstrapA = await get(a.token, "/api/bootstrap");
  const conversationAB = bootstrapA.conversations.find(
    (item: any) => item.peer.id === "u_su",
  );
  const bootstrapC = await get(c.token, "/api/bootstrap");
  const conversationCA = bootstrapC.conversations.find(
    (item: any) => item.peer.id === "u_lin",
  );

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  const wsC = new WebSocket(`${base.replace("http", "ws")}/ws?token=${c.token}`);
  await Promise.all([
    waitFor(wsA, "ready"),
    waitFor(wsB, "ready"),
    waitFor(wsC, "ready"),
  ]);

  // 林一和苏晚先接通；陈默这时呼叫林一，必须收到「对方忙」而不是静默失败。
  const incomingB = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversationAB.id,
      callType: "video",
    }),
  );
  const incoming = await incomingB;
  const acceptedA = waitFor(wsA, "call:accepted");
  wsB.send(JSON.stringify({ type: "call:accept", callId: incoming.callId }));
  await acceptedA;

  const busyC = waitFor(wsC, "error");
  wsC.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversationCA.id,
      callType: "audio",
    }),
  );
  const busy = await busyC;
  assert.equal(busy.requestType, "call:invite");
  assert.match(busy.message, /对方忙/);

  // 收尾：主叫挂断，被叫收到 call:ended（call:ended 不回给发起挂断的连接）。
  const endedB = waitFor(wsB, "call:ended");
  wsA.send(JSON.stringify({ type: "call:end", callId: incoming.callId }));
  assert.equal((await endedB).callId, incoming.callId);

  wsA.close();
  wsB.close();
  wsC.close();
});

test("rtc config requires login and always returns usable ice servers", async () => {
  const anonymous = await fetch(`${base}/api/rtc-config`);
  assert.equal(anonymous.status, 401);

  const a = await login("13800000001");
  const config = await get(a.token, "/api/rtc-config");
  assert.ok(Array.isArray(config.iceServers) && config.iceServers.length > 0);
  const urls = config.iceServers.flatMap((server: any) => server.urls);
  assert.ok(urls.some((url: string) => url.startsWith("stun:")));
  // 测试环境没有配置 TURN，不能假装有中继。
  assert.equal(config.relay, false);
  assert.ok(config.expiresAt > Date.now());
});

test("call accept/hangup reach the other devices of both users", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.peer.id === "u_su",
  );

  const socketUrl = `${base.replace("http", "ws")}/ws?token=`;
  const wsA = new WebSocket(`${socketUrl}${a.token}`);
  const wsA2 = new WebSocket(`${socketUrl}${a.token}`);
  const wsB = new WebSocket(`${socketUrl}${b.token}`);
  const wsB2 = new WebSocket(`${socketUrl}${b.token}`);
  await Promise.all(
    [wsA, wsA2, wsB, wsB2].map((ws) => waitFor(ws, "ready")),
  );

  const incomingB = waitFor(wsB, "call:incoming");
  const incomingB2 = waitFor(wsB2, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "video",
    }),
  );
  const ringB = await incomingB;
  const ringB2 = await incomingB2;
  assert.equal(ringB2.callId, ringB.callId);

  // 一台设备接听后，同一账号的其它设备也要收到 accepted（用来停止响铃），
  // 呼叫方的其它设备同样要收到。
  const acceptedA = waitFor(wsA, "call:accepted");
  const acceptedA2 = waitFor(wsA2, "call:accepted");
  const acceptedB2 = waitFor(wsB2, "call:accepted");
  wsB.send(JSON.stringify({ type: "call:accept", callId: ringB.callId }));
  const [accepted1, accepted2, acceptedOther] = await Promise.all([
    acceptedA,
    acceptedA2,
    acceptedB2,
  ]);
  assert.equal(accepted1.callId, ringB.callId);
  assert.equal(accepted2.callId, ringB.callId);
  assert.equal(acceptedOther.callId, ringB.callId);

  // 挂断后，双方所有设备都要收到 call:ended，不能只在当前连接上关掉。
  const endedA2 = waitFor(wsA2, "call:ended");
  const endedB = waitFor(wsB, "call:ended");
  const endedB2 = waitFor(wsB2, "call:ended");
  wsA.send(JSON.stringify({ type: "call:end", callId: ringB.callId }));
  const [endA2, endB, endB2] = await Promise.all([endedA2, endedB, endedB2]);
  for (const ended of [endA2, endB, endB2]) {
    assert.equal(ended.callId, ringB.callId);
    assert.equal(ended.reason, "hangup");
  }

  for (const ws of [wsA, wsA2, wsB, wsB2]) ws.close();
});

test("screen share signaling is relayed inside a video call and rejected for audio", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.peer.id === "u_su",
  );

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  // 视频通话：开始/停止共享都只转发给会话里的另一个人。
  const incomingPromise = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "video",
    }),
  );
  const incoming = await incomingPromise;
  const acceptedPromise = waitFor(wsA, "call:accepted");
  wsB.send(JSON.stringify({ type: "call:accept", callId: incoming.callId }));
  await acceptedPromise;

  const screenBPromise = waitFor(wsB, "call:screen");
  wsA.send(
    JSON.stringify({
      type: "call:screen",
      callId: incoming.callId,
      sharing: true,
    }),
  );
  const screenB = await screenBPromise;
  assert.equal(screenB.fromUserId, "u_lin");
  assert.equal(screenB.callId, incoming.callId);
  assert.equal(screenB.sharing, true);

  // 同一通 1:1 通话也只允许一个人共享。
  const conflictPromise = waitFor(wsB, "error");
  wsB.send(
    JSON.stringify({
      type: "call:screen",
      callId: incoming.callId,
      sharing: true,
    }),
  );
  const conflict = await conflictPromise;
  assert.equal(conflict.requestType, "call:screen");
  assert.match(conflict.message, /林一 正在共享屏幕/);

  // 共享者自己停止，另一端才会收到 sharing=false。
  const stoppedPromise = waitFor(wsB, "call:screen");
  wsA.send(
    JSON.stringify({
      type: "call:screen",
      callId: incoming.callId,
      sharing: false,
    }),
  );
  const stopped = await stoppedPromise;
  assert.equal(stopped.fromUserId, "u_lin");
  assert.equal(stopped.sharing, false);

  wsA.send(JSON.stringify({ type: "call:end", callId: incoming.callId }));
  await waitFor(wsB, "call:ended");

  // 语音通话没有视频轨，服务端直接拒绝共享屏幕，但不会结束通话。
  const audioIncomingPromise = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "audio",
    }),
  );
  const audioIncoming = await audioIncomingPromise;
  const audioAcceptedPromise = waitFor(wsA, "call:accepted");
  wsB.send(JSON.stringify({ type: "call:accept", callId: audioIncoming.callId }));
  await audioAcceptedPromise;

  const errorPromise = waitFor(wsA, "error");
  wsA.send(
    JSON.stringify({
      type: "call:screen",
      callId: audioIncoming.callId,
      sharing: true,
    }),
  );
  const error = await errorPromise;
  assert.equal(error.requestType, "call:screen");
  assert.match(error.message, /语音通话不支持共享屏幕/);

  wsA.send(JSON.stringify({ type: "call:end", callId: audioIncoming.callId }));
  await waitFor(wsB, "call:ended");
  wsA.close();
  wsB.close();
});


test("blocking is one-way: blocker can send, blocked cannot, both keep the conversation", async () => {
  const a = await login("13800000001");
  const c = await login("13800000003");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.peer.id === "u_chen",
  );
  assert.ok(conversation);

  const blocked = await post(a.token, "/api/blocks", { userId: "u_chen" });
  assert.equal(blocked.ok, true);

  // 微信式单向拉黑：拉黑方仍然能发消息。
  const send = await postRaw(a.token, `/api/conversations/${conversation.id}/messages`, {
    content: "还能发吗",
    clientMsgId: "block-1",
  });
  assert.equal(send.status, 200, await send.clone().text());

  // 被拉黑方不能发，错误文案里要有「拉黑」。
  const reply = await postRaw(c.token, `/api/conversations/${conversation.id}/messages`, {
    content: "被拦住了",
    clientMsgId: "block-2",
  });
  assert.equal(reply.status, 403);
  assert.match(((await reply.json()) as any).error, /拉黑/);

  // 双方会话都保留，summary 上带拉黑方向字段（仅 true 时出现）。
  const afterA = await get(a.token, "/api/bootstrap");
  const summaryA = afterA.conversations.find((item: any) => item.peer.id === "u_chen");
  assert.ok(summaryA, "拉黑方会话不应消失");
  assert.equal(summaryA.blockedByMe, true);
  assert.equal(summaryA.blockedByPeer, undefined);

  const afterC = await get(c.token, "/api/bootstrap");
  const summaryC = afterC.conversations.find((item: any) => item.peer.id === "u_lin");
  assert.ok(summaryC, "被拉黑方会话不应消失");
  assert.equal(summaryC.blockedByPeer, true);
  assert.equal(summaryC.blockedByMe, undefined);

  // 被拉黑方仍然可以读这段单聊的历史。
  const read = await fetch(
    `${base}/api/conversations/${conversation.id}/messages`,
    { headers: { Authorization: `Bearer ${c.token}` } },
  );
  assert.equal(read.status, 200);

  // 只有「对方拉黑了我」才拦住发起聊天：拉黑方可以，被拉黑方不行。
  const createByBlocker = await postRaw(a.token, "/api/conversations", {
    phone: "13800000003",
  });
  assert.equal(createByBlocker.status, 200);
  const createByBlocked = await postRaw(c.token, "/api/conversations", {
    phone: "13800000001",
  });
  assert.equal(createByBlocked.status, 403);
  assert.match(((await createByBlocked.json()) as any).error, /拉黑/);

  // 解除拉黑后双向恢复。
  const unblock = await fetch(`${base}/api/blocks/${c.user.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(unblock.status, 200);
  const restoredA = await postRaw(a.token, `/api/conversations/${conversation.id}/messages`, {
    content: "解除后还能发",
    clientMsgId: "block-3",
  });
  assert.equal(restoredA.status, 200);
  const restoredC = await postRaw(c.token, `/api/conversations/${conversation.id}/messages`, {
    content: "解除后也能发",
    clientMsgId: "block-4",
  });
  assert.equal(restoredC.status, 200);
  const afterUnblock = await get(a.token, "/api/bootstrap");
  const restoredSummary = afterUnblock.conversations.find(
    (item: any) => item.peer.id === "u_chen",
  );
  assert.equal(restoredSummary.blockedByMe, undefined);
});

test("deleting an account removes the direct conversation from the peer", async () => {
  const a = await login("13800000001");
  const d = await login("13900000009");
  const conversation = await post(a.token, "/api/conversations", {
    phone: "13900000009",
  });
  assert.ok(conversation.conversation);

  const remove = await fetch(`${base}/api/account`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${d.token}` },
  });
  assert.equal(remove.status, 200);

  const after = await get(a.token, "/api/bootstrap");
  assert.equal(
    after.conversations.some((item: any) => item.peer.id === d.user.id),
    false,
  );
});

test("caller can end a ringing call without a callId", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.peer.id === "u_su",
  );
  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  const incomingPromise = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "audio",
    }),
  );
  await incomingPromise;

  const recordPromise = waitFor(wsB, "message:new");
  const endedPromise = waitFor(wsB, "call:ended");
  wsA.send(JSON.stringify({ type: "call:end", callId: "" }));
  const ended = await endedPromise;
  assert.equal(ended.reason, "hangup");

  const record = (await recordPromise).message;
  assert.equal(record.type, "call");
  const recordContent = JSON.parse(record.content);
  assert.equal(recordContent.callType, "audio");
  assert.equal(recordContent.status, "cancelled");
  assert.equal(recordContent.duration, 0);

  wsA.close();
  wsB.close();
});

test("rejecting a call writes a rejected call record", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.peer.id === "u_su",
  );
  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  const incomingPromise = waitFor(wsB, "call:incoming");
  wsA.send(
    JSON.stringify({
      type: "call:invite",
      conversationId: conversation.id,
      callType: "video",
    }),
  );
  const incoming = await incomingPromise;

  const recordPromise = waitFor(wsA, "message:new");
  const rejectedPromise = waitFor(wsA, "call:rejected");
  const errors: any[] = [];
  wsA.on("message", (raw) => {
    const event = JSON.parse(raw.toString());
    if (event.type === "error") errors.push(event);
  });
  wsB.send(JSON.stringify({ type: "call:reject", callId: incoming.callId }));
  await rejectedPromise;

  const record = (await recordPromise).message;
  assert.equal(record.type, "call");
  assert.equal(record.senderId, "u_lin");
  const recordContent = JSON.parse(record.content);
  assert.equal(recordContent.callType, "video");
  assert.equal(recordContent.status, "rejected");
  assert.equal(recordContent.duration, 0);

  // 拒接后，浏览器可能刚好发出一个迟到的 ICE；不能回 404 覆盖拒接原因。
  wsA.send(
    JSON.stringify({
      type: "webrtc:ice",
      callId: incoming.callId,
      candidate: { candidate: "candidate:1 1 udp 1 127.0.0.1 1 typ host" },
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(errors.length, 0, "late ICE should be ignored after reject");

  wsA.close();
  wsB.close();
});

test("group call rings members, relays mesh signaling and records duration", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const group = bootstrap.conversations.find(
    (item: any) => item.kind === "group" && item.peer.name === "周末小分队",
  );
  assert.ok(group);

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  const wsC = new WebSocket(`${base.replace("http", "ws")}/ws?token=${c.token}`);
  await Promise.all([
    waitFor(wsA, "ready"),
    waitFor(wsB, "ready"),
    waitFor(wsC, "ready"),
  ]);

  const ringingPromise = waitFor(wsA, "gcall:ringing");
  const incomingBPromise = waitFor(wsB, "gcall:incoming");
  const incomingCPromise = waitFor(wsC, "gcall:incoming");
  wsA.send(
    JSON.stringify({
      type: "gcall:invite",
      conversationId: group.id,
      callType: "video",
    }),
  );
  const ringing = await ringingPromise;
  const incomingB = await incomingBPromise;
  const incomingC = await incomingCPromise;
  assert.equal(incomingB.fromUser.id, "u_lin");
  assert.equal(incomingB.groupName, "周末小分队");
  assert.equal(incomingC.callType, "video");

  const acceptedBPromise = waitFor(wsB, "gcall:accepted");
  const joinedAPromise = waitFor(wsA, "gcall:participant-joined");
  wsB.send(JSON.stringify({ type: "gcall:accept", callId: ringing.callId }));
  const acceptedB = await acceptedBPromise;
  assert.deepEqual(
    acceptedB.participants.map((user: any) => user.id),
    ["u_lin"],
  );
  const joinedA = await joinedAPromise;
  assert.equal(joinedA.user.id, "u_su");

  // 后加入的人向已加入的人发 offer；服务端只转发给目标成员。
  const offerAPromise = waitFor(wsA, "gcall:offer");
  wsB.send(
    JSON.stringify({
      type: "gcall:offer",
      callId: ringing.callId,
      toUserId: "u_lin",
      sdp: { type: "offer", sdp: "v=0\r\n" },
    }),
  );
  const offerA = await offerAPromise;
  assert.equal(offerA.fromUserId, "u_su");
  assert.equal(offerA.fromUser.id, "u_su");
  assert.equal(offerA.sdp.type, "offer");

  const answerBPromise = waitFor(wsB, "gcall:answer");
  wsA.send(
    JSON.stringify({
      type: "gcall:answer",
      callId: ringing.callId,
      toUserId: "u_su",
      sdp: { type: "answer", sdp: "v=0\r\n" },
    }),
  );
  await answerBPromise;

  const acceptedCPromise = waitFor(wsC, "gcall:accepted");
  const joinedAPromise2 = waitFor(wsA, "gcall:participant-joined");
  const joinedBPromise = waitFor(wsB, "gcall:participant-joined");
  wsC.send(JSON.stringify({ type: "gcall:accept", callId: ringing.callId }));
  const acceptedC = await acceptedCPromise;
  assert.deepEqual(
    acceptedC.participants.map((user: any) => user.id).sort(),
    ["u_lin", "u_su"],
  );
  assert.equal((await joinedAPromise2).user.id, "u_chen");
  assert.equal((await joinedBPromise).user.id, "u_chen");

  const leftAPromise = waitFor(wsA, "gcall:participant-left");
  wsB.send(JSON.stringify({ type: "gcall:leave", callId: ringing.callId }));
  assert.equal((await leftAPromise).userId, "u_su");

  // B 走后剩 A/C；C 再走只剩一人，群通话自动结束并落记录。
  const recordPromise = waitFor(wsA, "message:new");
  const endedPromise = waitFor(wsA, "gcall:ended");
  wsC.send(JSON.stringify({ type: "gcall:leave", callId: ringing.callId }));
  const ended = await endedPromise;
  assert.equal(ended.reason, "hangup");
  const recordEvent = await recordPromise;
  const record = recordEvent.message;
  assert.equal(record.type, "call");
  assert.equal(record.senderId, "u_lin");
  const recordContent = JSON.parse(record.content);
  assert.equal(recordContent.group, true);
  assert.equal(recordContent.callType, "video");
  assert.equal(recordContent.status, "answered");
  assert.equal(recordContent.participants, 3);
  assert.ok(recordContent.duration >= 0);

  const history = await get(a.token, `/api/conversations/${group.id}/messages?limit=50`);
  assert.ok(history.messages.some((item: any) => item.id === record.id && item.type === "call"));

  wsA.close();
  wsB.close();
  wsC.close();
});

test("group call screen share tracks one sharer, rejects a second and clears on leave", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const group = bootstrap.conversations.find(
    (item: any) => item.kind === "group" && item.peer.name === "周末小分队",
  );
  assert.ok(group);

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  const wsC = new WebSocket(`${base.replace("http", "ws")}/ws?token=${c.token}`);
  await Promise.all([
    waitFor(wsA, "ready"),
    waitFor(wsB, "ready"),
    waitFor(wsC, "ready"),
  ]);

  const ringingPromise = waitFor(wsA, "gcall:ringing");
  const incomingBPromise = waitFor(wsB, "gcall:incoming");
  const incomingCPromise = waitFor(wsC, "gcall:incoming");
  wsA.send(
    JSON.stringify({
      type: "gcall:invite",
      conversationId: group.id,
      callType: "video",
    }),
  );
  const ringing = await ringingPromise;
  await incomingBPromise;
  await incomingCPromise;

  const acceptedBPromise = waitFor(wsB, "gcall:accepted");
  wsB.send(JSON.stringify({ type: "gcall:accept", callId: ringing.callId }));
  await acceptedBPromise;

  // B 开始共享：房间里的其他成员和 B 自己都会收到状态。
  const screenAPromise = waitFor(wsA, "gcall:screen");
  const screenBPromise = waitFor(wsB, "gcall:screen");
  wsB.send(
    JSON.stringify({
      type: "gcall:screen",
      callId: ringing.callId,
      sharing: true,
    }),
  );
  const screenA = await screenAPromise;
  const screenB = await screenBPromise;
  assert.equal(screenA.userId, "u_su");
  assert.equal(screenA.sharing, true);
  assert.equal(screenB.userId, "u_su");
  assert.equal(screenB.sharing, true);

  // C 在共享开始后才接听：accepted 里要带 screenSharer，客户端才能直接展示。
  const acceptedCPromise = waitFor(wsC, "gcall:accepted");
  wsC.send(JSON.stringify({ type: "gcall:accept", callId: ringing.callId }));
  const acceptedC = await acceptedCPromise;
  assert.equal(acceptedC.screenSharer, "u_su");

  // 同一时间只允许一个共享者。
  const conflictPromise = waitFor(wsC, "error");
  wsC.send(
    JSON.stringify({
      type: "gcall:screen",
      callId: ringing.callId,
      sharing: true,
    }),
  );
  const conflict = await conflictPromise;
  assert.equal(conflict.requestType, "gcall:screen");
  assert.match(conflict.message, /苏晚 正在共享屏幕/);

  // 共享者退出：其余成员收到 sharing=false 和 participant-left。
  const stoppedAPromise = waitFor(wsA, "gcall:screen");
  const leftAPromise = waitFor(wsA, "gcall:participant-left");
  const stoppedCPromise = waitFor(wsC, "gcall:screen");
  wsB.send(JSON.stringify({ type: "gcall:leave", callId: ringing.callId }));
  const stoppedA = await stoppedAPromise;
  const stoppedC = await stoppedCPromise;
  assert.equal(stoppedA.userId, "u_su");
  assert.equal(stoppedA.sharing, false);
  assert.equal(stoppedC.sharing, false);
  assert.equal((await leftAPromise).userId, "u_su");

  wsA.close();
  wsC.close();
  wsB.close();
});

test("group call ends and records a missed call when everyone rejects", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");
  const bootstrap = await get(a.token, "/api/bootstrap");
  const group = bootstrap.conversations.find(
    (item: any) => item.kind === "group" && item.peer.name === "周末小分队",
  );
  assert.ok(group);

  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${a.token}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${b.token}`);
  const wsC = new WebSocket(`${base.replace("http", "ws")}/ws?token=${c.token}`);
  await Promise.all([
    waitFor(wsA, "ready"),
    waitFor(wsB, "ready"),
    waitFor(wsC, "ready"),
  ]);

  const ringingPromise = waitFor(wsA, "gcall:ringing");
  const incomingBPromise = waitFor(wsB, "gcall:incoming");
  const incomingCPromise = waitFor(wsC, "gcall:incoming");
  wsA.send(
    JSON.stringify({
      type: "gcall:invite",
      conversationId: group.id,
      callType: "audio",
    }),
  );
  const ringing = await ringingPromise;
  await incomingBPromise;
  await incomingCPromise;

  const endedPromise = waitFor(wsA, "gcall:ended");
  const recordPromise = waitFor(wsA, "message:new");
  wsB.send(JSON.stringify({ type: "gcall:reject", callId: ringing.callId }));
  wsC.send(JSON.stringify({ type: "gcall:reject", callId: ringing.callId }));
  const ended = await endedPromise;
  assert.equal(ended.reason, "no-answer");

  const record = (await recordPromise).message;
  assert.equal(record.type, "call");
  const content = JSON.parse(record.content);
  assert.equal(content.group, true);
  assert.equal(content.callType, "audio");
  assert.equal(content.status, "missed");
  assert.equal(content.participants, 1);
  assert.equal(content.duration, 0);

  wsA.close();
  wsB.close();
  wsC.close();
});

test("group chat supports create, message, invite and leave", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const d = await login("13900000021");

  const created = await post(a.token, "/api/groups", {
    name: "测试群",
    memberIds: [b.user.id, d.user.id],
  });
  const group = created.conversation;
  assert.equal(group.kind, "group");
  assert.equal(group.peer.name, "测试群");
  assert.equal(group.memberCount, 3);

  await post(a.token, `/api/conversations/${group.id}/messages`, {
    type: "text",
    content: "群里第一条消息",
    clientMsgId: "group-msg-1",
  });
  const bData = await get(b.token, "/api/bootstrap");
  const bGroup = bData.conversations.find((item: any) => item.id === group.id);
  assert.ok(bGroup);
  assert.equal(bGroup.unreadCount, 1);

  const e = await login("13900000022");
  const invite = await post(a.token, `/api/groups/${group.id}/members`, {
    userIds: [e.user.id],
  });
  assert.equal(invite.ok, true);
  const eData = await get(e.token, "/api/bootstrap");
  assert.equal(
    eData.conversations.some((item: any) => item.id === group.id),
    true,
  );

  await fetch(`${base}/api/groups/${group.id}/members/me`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${e.token}` },
  });
  const eAfter = await get(e.token, "/api/bootstrap");
  assert.equal(
    eAfter.conversations.some((item: any) => item.id === group.id),
    false,
  );

  await fetch(`${base}/api/groups/${group.id}/members/me`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${a.token}` },
  });
  const info = await get(b.token, `/api/groups/${group.id}`);
  assert.equal(info.group.ownerId, "u_su");
  const aAfter = await get(a.token, "/api/bootstrap");
  assert.equal(
    aAfter.conversations.some((item: any) => item.id === group.id),
    false,
  );
});

test("image and voice uploads are scoped to conversation members", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const c = await login("13800000003");
  const data = await get(a.token, "/api/bootstrap");
  const conversation = data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === "u_su",
  );

  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
    "base64",
  );
  const uploadImage = await fetch(
    `${base}/api/conversations/${conversation.id}/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "image/png",
      },
      body: png,
    },
  );
  assert.equal(uploadImage.status, 200);
  const imageMedia = (await uploadImage.json()) as any;
  assert.equal(imageMedia.media.mime, "image/png");

  const imageMessage = await post(
    a.token,
    `/api/conversations/${conversation.id}/messages`,
    {
      type: "image",
      content: JSON.stringify({
        mediaId: imageMedia.media.id,
        width: 1,
        height: 1,
      }),
      clientMsgId: "image-msg-1",
    },
  );
  assert.equal(imageMessage.message.type, "image");
  assert.match(imageMessage.message.content, /mediaId/);

  const imageFetch = await fetch(
    `${base}/api/media/${imageMedia.media.id}`,
    { headers: { Authorization: `Bearer ${b.token}` } },
  );
  assert.equal(imageFetch.status, 200);
  assert.equal(imageFetch.headers.get("content-type"), "image/png");

  const forbidden = await fetch(
    `${base}/api/media/${imageMedia.media.id}`,
    { headers: { Authorization: `Bearer ${c.token}` } },
  );
  assert.equal(forbidden.status, 403);

  const voiceBytes = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  const uploadVoice = await fetch(
    `${base}/api/conversations/${conversation.id}/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "audio/webm;codecs=opus",
      },
      body: voiceBytes,
    },
  );
  assert.equal(uploadVoice.status, 200);
  const voiceMedia = (await uploadVoice.json()) as any;

  const voiceMessage = await post(
    a.token,
    `/api/conversations/${conversation.id}/messages`,
    {
      type: "voice",
      content: JSON.stringify({
        mediaId: voiceMedia.media.id,
        duration: 2.4,
      }),
      clientMsgId: "voice-msg-1",
    },
  );
  assert.equal(voiceMessage.message.type, "voice");

  const badUpload = await fetch(
    `${base}/api/conversations/${conversation.id}/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "image/png",
      },
      body: Buffer.from("not a png"),
    },
  );
  assert.equal(badUpload.status, 400);
});

test("profile text and avatar can be updated", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
    "base64",
  );

  const profile = await fetch(`${base}/api/me`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "林一同学", bio: "今天也想你。" }),
  });
  assert.equal(profile.status, 200);
  const profileData = (await profile.json()) as any;
  assert.equal(profileData.user.name, "林一同学");

  const avatar = await fetch(`${base}/api/me/avatar`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "image/png",
    },
    body: png,
  });
  assert.equal(avatar.status, 200);
  const avatarData = (await avatar.json()) as any;
  assert.match(avatarData.user.avatarUrl, /^\/api\/avatars\/u_lin\?v=/);

  const publicAvatar = await fetch(`${base}${avatarData.user.avatarUrl}`);
  assert.equal(publicAvatar.status, 200);
  assert.equal(publicAvatar.headers.get("content-type"), "image/png");

  const bData = await get(b.token, "/api/bootstrap");
  const peer = bData.conversations.find(
    (item: any) => item.peer.id === "u_lin",
  )?.peer;
  assert.ok(peer);
  assert.equal(peer.avatarUrl, avatarData.user.avatarUrl);
  assert.equal(peer.name, "林一同学");

  const badAvatar = await fetch(`${base}/api/me/avatar`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "image/png",
    },
    body: Buffer.from("not an image"),
  });
  assert.equal(badAvatar.status, 400);
});

test("group invite code lets a new user join and chat", async () => {
  const a = await login("13800000001");
  const info = await get(a.token, "/api/groups/c_weekend");
  assert.equal(info.group.inviteCode, "CLASS1");

  const friend = await login("13900000088");
  const joined = await post(friend.token, "/api/groups/join", {
    code: "class1",
  });
  assert.equal(joined.conversation.kind, "group");
  assert.equal(joined.conversation.peer.name, "周末小分队");
  assert.ok(
    joined.conversation.members.some((member: any) => member.id === friend.user.id),
  );

  const again = await post(friend.token, "/api/groups/join", {
    code: "CLASS1",
  });
  assert.equal(again.conversation.id, joined.conversation.id);

  const message = await post(friend.token, "/api/conversations/c_weekend/messages", {
    content: "新同学报到",
    clientMsgId: "test-join-chat",
  });
  assert.equal(message.message.content, "新同学报到");

  const bad = await postRaw(friend.token, "/api/groups/join", {
    code: "NOPE99",
  });
  assert.equal(bad.status, 404);
});

test("new users register with a nickname and their own password", async () => {
  const phone = "13900000077";
  const password = "new-pass-123";
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "新同学", password }),
  });
  assert.equal(response.status, 200);
  const data = (await response.json()) as any;
  assert.equal(data.user.name, "新同学");
  assert.equal(data.user.phone, phone);
  assert.equal(data.user.hasPassword, true);

  const duplicate = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "另一个", password }),
  });
  assert.equal(duplicate.status, 409);

  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password }),
  });
  assert.equal(loginResponse.status, 200);
  const loginData = (await loginResponse.json()) as any;
  assert.equal(loginData.user.id, data.user.id);

  // 正式账号设置密码后，不能再用固定验证码登录。
  const codeLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(codeLogin.status, 403);

  // 注册必须设置密码，不能只凭演示验证码建号。
  const noPassword = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "13900000076", name: "无密码", code: "123456" }),
  });
  assert.equal(noPassword.status, 400);
});

test("users can register with their own password and sign in", async () => {
  const phone = "13900000066";
  const password = "paopao-2026";
  const registerResponse = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "密码用户", password }),
  });
  assert.equal(registerResponse.status, 200);
  const registered = (await registerResponse.json()) as any;
  assert.equal(registered.user.hasPassword, true);

  const wrong = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: "wrong-password" }),
  });
  assert.equal(wrong.status, 401);

  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password }),
  });
  assert.equal(loginResponse.status, 200);
  const loggedIn = (await loginResponse.json()) as any;
  assert.equal(loggedIn.user.id, registered.user.id);
  assert.equal(loggedIn.user.hasPassword, true);

  // 已设置密码的正式账号不能再拿演示验证码登录
  const codeLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(codeLogin.status, 403);

  const badChange = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${loggedIn.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      currentPassword: "not-the-password",
      newPassword: "paopao-2027",
    }),
  });
  assert.equal(badChange.status, 401);

  const change = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${loggedIn.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      currentPassword: password,
      newPassword: "paopao-2027",
    }),
  });
  assert.equal(change.status, 200);

  const oldLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password }),
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: "paopao-2027" }),
  });
  assert.equal(newLogin.status, 200);
});

test("registration rejects weak passwords", async () => {
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone: "13900000065",
      name: "弱密码",
      password: "123",
    }),
  });
  assert.equal(response.status, 400);
});

test("legacy passwordless accounts can use the demo code until they set a password", async () => {
  const phone = "13900000073";
  const legacyUser = createUser(app.db, phone, "旧账号");
  assert.equal(legacyUser.hasPassword, false);

  const codeLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(codeLogin.status, 200);
  const legacy = (await codeLogin.json()) as any;
  assert.equal(legacy.user.hasPassword, false);

  const setPassword = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${legacy.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      currentPassword: "",
      newPassword: "legacy-pass-1",
    }),
  });
  assert.equal(setPassword.status, 200);

  const codeAgain = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(codeAgain.status, 403);

  const passwordLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: "legacy-pass-1" }),
  });
  assert.equal(passwordLogin.status, 200);
});

test("forgot password only works on the server machine and replaces the old password", async () => {
  const phone = "13900000058";
  const oldPassword = "forgot-old-1";
  const newPassword = "forgot-new-2";
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "忘记密码", password: oldPassword }),
  });
  assert.equal(registered.status, 200);

  const reset = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}/api/auth/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  // 先把账号的密码失败次数打满，确认重置会顺手清掉锁定。
  for (let index = 0; index < 8; index += 1) {
    const wrong = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password: `wrong-${index}` }),
    });
    assert.equal(wrong.status, 401);
  }
  const lockedLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: oldPassword }),
  });
  assert.equal(lockedLogin.status, 429);

  // 隧道 / 公网请求（Cloudflare 会带 cf-connecting-ip）不能自助重置：
  // 验证码是公开的 123456，否则任何人都能接管别人的账号。
  const remote = await reset(
    { phone, code: "123456", password: newPassword },
    { "cf-connecting-ip": "203.0.113.9" },
  );
  assert.equal(remote.status, 403);

  // 别的网页从浏览器里 POST 到 127.0.0.1 时 Origin 与 Host 不一致，也要拒绝。
  const crossOrigin = await reset(
    { phone, code: "123456", password: newPassword },
    { Origin: "https://evil.example" },
  );
  assert.equal(crossOrigin.status, 403);

  const wrongCode = await reset({ phone, code: "000000", password: newPassword });
  assert.equal(wrongCode.status, 401);

  const weak = await reset({ phone, code: "123456", password: "123" });
  assert.equal(weak.status, 400);

  const missing = await reset({
    phone: "13900000059",
    code: "123456",
    password: newPassword,
  });
  assert.equal(missing.status, 404);

  const ok = await reset({ phone, code: "123456", password: newPassword });
  assert.equal(ok.status, 200);
  const resetData = (await ok.json()) as any;
  assert.equal(resetData.user.phone, phone);
  assert.equal(resetData.user.hasPassword, true);

  // 返回的 token 直接可用（等同一次「重置并登录」）。
  const bootstrap = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${resetData.token}` },
  });
  assert.equal(bootstrap.status, 200);

  const oldLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: oldPassword }),
  });
  assert.equal(oldLogin.status, 401);

  // 新密码可登录，而且之前打满的失败计数已经清空。
  const newLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: newPassword }),
  });
  assert.equal(newLogin.status, 200);

  // 重置之后验证码通道仍然关闭，不会因为找回密码而重新打开。
  const codeLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(codeLogin.status, 403);
});

test("forgot password is rate limited per phone", async () => {
  const phone = "13900000057";
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "限流", password: "rate-limit-1" }),
  });
  assert.equal(registered.status, 200);

  const statuses: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    const response = await fetch(`${base}/api/auth/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, code: "000000", password: "rate-limit-2" }),
    });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
});

test("recovery code lets a legacy account without security questions reset on the public internet", async () => {
  const phone = "13900000090";
  const oldPassword = "recovery-old-1";
  const newPassword = "recovery-new-2";
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "老账号找回", password: oldPassword }),
  });
  assert.equal(registered.status, 200);
  const { token: oldToken, user } = (await registered.json()) as {
    token: string;
    user: { id: string };
  };

  // 老账号的真实状态：没有密保问题，密保通道 400；公网验证码通道 403。
  const questions = await fetch(
    `${base}/api/auth/security/questions?phone=${phone}`,
  );
  assert.equal(questions.status, 200);
  assert.deepEqual(await questions.json(), { mode: null, questions: [] });
  const securityReset = await fetch(`${base}/api/auth/security/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: newPassword, answers: [] }),
  });
  assert.equal(securityReset.status, 400);
  const demoReset = await fetch(`${base}/api/auth/reset`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-connecting-ip": "203.0.113.9",
    },
    body: JSON.stringify({ phone, code: "123456", password: newPassword }),
  });
  assert.equal(demoReset.status, 403);

  const admin = await login("13800000004");
  const issue = (targetId: string, token = admin.token) =>
    fetch(`${base}/api/admin/users/${targetId}/recovery-code`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });

  // 普通用户不能给自己发码；管理员可以，且码只显示一次。
  assert.equal((await issue(user.id, oldToken)).status, 403);
  const firstIssue = await issue(user.id);
  assert.equal(firstIssue.status, 200);
  const first = (await firstIssue.json()) as {
    user: { id: string };
    code: string;
    expiresAt: number;
  };
  assert.equal(first.user.id, user.id);
  assert.match(first.code, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  assert.ok(first.expiresAt > Date.now());

  // 再发一次会把旧码作废；数据库里只有 scrypt 哈希，没有明文。
  const secondIssue = await issue(user.id);
  assert.equal(secondIssue.status, 200);
  const second = (await secondIssue.json()) as {
    code: string;
    expiresAt: number;
  };
  assert.notEqual(second.code, first.code);
  const rows = app.db
    .prepare(
      "SELECT code_hash FROM password_recovery_codes WHERE user_id = ? ORDER BY created_at ASC",
    )
    .all(user.id) as Array<{ code_hash: string }>;
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(row.code_hash.startsWith("scrypt$"));
    assert.equal(row.code_hash.includes(first.code), false);
    assert.equal(row.code_hash.includes(second.code), false);
  }

  const resetWith = (body: unknown) =>
    fetch(`${base}/api/auth/recovery/reset`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // 带 Cloudflare 头 = 公网请求：恢复码通道本来就该公网可用。
        "cf-connecting-ip": "203.0.113.9",
      },
      body: JSON.stringify(body),
    });

  // 作废的旧码、随便编的码、弱密码、未注册手机号。
  const revoked = await resetWith({
    phone,
    code: first.code,
    password: newPassword,
  });
  assert.equal(revoked.status, 401);
  const wrong = await resetWith({
    phone,
    code: "ZZZZZ-ZZZZZ",
    password: newPassword,
  });
  assert.equal(wrong.status, 401);
  const weak = await resetWith({
    phone,
    code: second.code,
    password: "123",
  });
  assert.equal(weak.status, 400);
  const missing = await resetWith({
    phone: "13900000089",
    code: second.code,
    password: newPassword,
  });
  assert.equal(missing.status, 404);

  // 正确码：重置成功、直接拿到新 token；旧 token / 旧密码立刻失效。
  const reset = await resetWith({
    phone,
    code: second.code.toLowerCase(), // 大小写不敏感
    password: newPassword,
  });
  assert.equal(reset.status, 200);
  const resetBody = (await reset.json()) as { token: string; user: any };
  assert.equal(resetBody.user.id, user.id);

  const oldBootstrap = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${oldToken}` },
  });
  assert.equal(oldBootstrap.status, 401);
  const oldLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: oldPassword }),
  });
  assert.equal(oldLogin.status, 401);
  const newLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: newPassword }),
  });
  assert.equal(newLogin.status, 200);
  const newBootstrap = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${resetBody.token}` },
  });
  assert.equal(newBootstrap.status, 200);

  // 同一个码不能重放。
  const replay = await resetWith({
    phone,
    code: second.code,
    password: "recovery-new-3",
  });
  assert.equal(replay.status, 401);

  // 管理员账号不能通过这个入口发码（仍走服务器脚本）。
  assert.equal((await issue(admin.user.id)).status, 403);
});

test("other password changes revoke outstanding recovery codes", async () => {
  const phone = "13900000093";
  const oldPassword = "recovery-revoke-1";
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "恢复码作废", password: oldPassword }),
  });
  assert.equal(registered.status, 200);
  const { user } = (await registered.json()) as { user: { id: string } };

  const admin = await login("13800000004");
  const issued = await fetch(
    `${base}/api/admin/users/${user.id}/recovery-code`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(issued.status, 200);
  const { code } = (await issued.json()) as { code: string };

  // 管理员用临时密码重置后，之前发出去、还没用的恢复码必须一起作废。
  const adminReset = await fetch(
    `${base}/api/admin/users/${user.id}/reset-password`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    },
  );
  assert.equal(adminReset.status, 200);

  const attempted = await fetch(`${base}/api/auth/recovery/reset`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-connecting-ip": "203.0.113.12",
    },
    body: JSON.stringify({ phone, code, password: "recovery-revoke-2" }),
  });
  assert.equal(attempted.status, 401);
});

test("recovery code reset is rate limited per phone", async () => {
  const phone = "13900000092";
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "恢复码限流", password: "recovery-rate-1" }),
  });
  assert.equal(registered.status, 200);

  const statuses: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    const response = await fetch(`${base}/api/auth/recovery/reset`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "203.0.113.10",
      },
      body: JSON.stringify({
        phone,
        code: "AAAAA-AAAAA",
        password: "recovery-rate-2",
      }),
    });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
});


test("changing the password is rate limited like login", async () => {  const { token } = await login("13900000072");
  const statuses: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    const response = await fetch(`${base}/api/auth/password`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        currentPassword: `wrong-${i}`,
        newPassword: "another-pass-1",
      }),
    });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, Array(8).fill(401));

  const blocked = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      currentPassword: TEST_PASSWORD,
      newPassword: "another-pass-1",
    }),
  });
  assert.equal(blocked.status, 429);
});

test("null JSON bodies return 400 instead of 500", async () => {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "null",
  });
  assert.equal(response.status, 400);
});

test("renaming the app migrates the legacy database file", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "paopao-migrate-"));
  try {
    const legacy = path.join(dir, "shuangban.db");
    const current = path.join(dir, "paopao.db");
    writeFileSync(legacy, "db");
    writeFileSync(`${legacy}-wal`, "wal");
    writeFileSync(`${legacy}-shm`, "shm");

    assert.equal(resolveLegacyDbPath(current, legacy), current);
    assert.equal(readFileSync(current, "utf8"), "db");
    assert.equal(readFileSync(`${current}-wal`, "utf8"), "wal");
    assert.equal(readFileSync(`${current}-shm`, "utf8"), "shm");
    assert.equal(existsSync(legacy), false);

    // 新库已存在时不会覆盖，也不会动旧库
    writeFileSync(legacy, "old");
    assert.equal(resolveLegacyDbPath(current, legacy), current);
    assert.equal(readFileSync(current, "utf8"), "db");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("built-in stickers and file messages work end to end", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");

  const stickerResponse = await postRaw(
    a.token,
    "/api/conversations/c_lin_su/messages",
    {
      type: "sticker",
      clientMsgId: "test-sticker-1",
      content: JSON.stringify({ kind: "builtin", stickerId: "daily_1" }),
    },
  );
  assert.equal(stickerResponse.status, 200);
  const sticker = (await stickerResponse.json()) as any;
  assert.equal(sticker.message.type, "sticker");

  const fileBody = Buffer.from("hello from a file message");
  const upload = await fetch(
    `${base}/api/conversations/c_lin_su/media?name=${encodeURIComponent("同学测试.txt")}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "text/plain",
      },
      body: fileBody,
    },
  );
  assert.equal(upload.status, 200);
  const media = (await upload.json()) as any;
  assert.equal(media.media.name, "同学测试.txt");

  const fileResponse = await postRaw(
    a.token,
    "/api/conversations/c_lin_su/messages",
    {
      type: "file",
      clientMsgId: "test-file-1",
      content: JSON.stringify({
        mediaId: media.media.id,
        name: "同学测试.txt",
      }),
    },
  );
  assert.equal(fileResponse.status, 200);
  const fileMessage = (await fileResponse.json()) as any;
  assert.equal(fileMessage.message.type, "file");
  assert.match(fileMessage.message.content, /同学测试\.txt/);

  const download = await fetch(`${base}/api/media/${media.media.id}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), fileBody.toString());

  const custom = await fetch(`${base}/api/stickers?name=${encodeURIComponent("自定义")}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "image/png",
    },
    body: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  assert.equal(custom.status, 200);
  const customData = (await custom.json()) as any;
  assert.equal(customData.sticker.name, "自定义");
});

const STICKER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

async function uploadSticker(
  token: string,
  options: { name?: string; mime?: string; body?: Buffer<ArrayBuffer> } = {},
): Promise<Response> {
  const name = options.name ? `?name=${encodeURIComponent(options.name)}` : "";
  return fetch(`${base}/api/stickers${name}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": options.mime ?? "image/png",
    },
    body: options.body ?? STICKER_PNG,
  });
}

let stickerState:
  | {
      stickerId: string;
      conversationId: string;
      tokenA: string;
      tokenB: string;
      tokenC: string;
    }
  | undefined;

test("custom stickers are private until sent into a conversation", async () => {
  const a = await login("13900000101");
  const b = await login("13900000102");
  const c = await login("13900000103");

  const created = await post(a.token, "/api/conversations", {
    phone: b.user.phone,
  });
  const conversationId = created.conversation.id;
  assert.ok(conversationId);

  const upload = await uploadSticker(a.token, { name: "  测试表情  " });
  assert.equal(upload.status, 200);
  const { sticker } = (await upload.json()) as any;
  assert.match(sticker.id, /^stk_/);
  assert.equal(sticker.name, "测试表情");
  assert.equal(sticker.url, `/api/stickers/${sticker.id}/file`);
  assert.equal(typeof sticker.createdAt, "number");

  const list = await get(a.token, "/api/stickers");
  assert.equal(list.stickers.length, 1);
  assert.equal(list.stickers[0].id, sticker.id);
  assert.equal(list.stickers[0].url, sticker.url);

  const ownerFile = await fetch(`${base}${sticker.url}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(ownerFile.status, 200);
  assert.equal(ownerFile.headers.get("content-type"), "image/png");
  assert.equal(
    ownerFile.headers.get("cache-control"),
    "private, max-age=3600",
  );
  assert.equal(
    Buffer.from(await ownerFile.arrayBuffer()).equals(STICKER_PNG),
    true,
  );

  const head = await fetch(`${base}${sticker.url}`, {
    method: "HEAD",
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(STICKER_PNG.length));
  assert.equal(await head.text(), "");

  // The partner has not received this sticker yet; a third user never will.
  const partnerFile = await fetch(`${base}${sticker.url}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(partnerFile.status, 403);
  const strangerFile = await fetch(`${base}${sticker.url}`, {
    headers: { Authorization: `Bearer ${c.token}` },
  });
  assert.equal(strangerFile.status, 403);
  assert.equal((await get(b.token, "/api/stickers")).stickers.length, 0);

  // An empty name falls back to the default; the list is newest-first.
  const unnamed = await uploadSticker(a.token, { name: "   " });
  assert.equal(unnamed.status, 200);
  const second = ((await unnamed.json()) as any).sticker;
  assert.equal(second.name, "我的表情");
  const listAfter = await get(a.token, "/api/stickers");
  assert.equal(listAfter.stickers.length, 2);
  assert.equal(listAfter.stickers[0].id, second.id);

  const removedSecond = await fetch(`${base}/api/stickers/${second.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(removedSecond.status, 200);
  assert.deepEqual(await removedSecond.json(), { ok: true });
  assert.equal((await get(a.token, "/api/stickers")).stickers.length, 1);

  stickerState = {
    stickerId: sticker.id,
    conversationId,
    tokenA: a.token,
    tokenB: b.token,
    tokenC: c.token,
  };
});

test("sticker messages validate content and grant recipients file access", async () => {
  assert.ok(stickerState);
  const { stickerId, conversationId, tokenA, tokenB, tokenC } = stickerState;
  const messagesPath = `/api/conversations/${conversationId}/messages`;

  const sent = await post(tokenA, messagesPath, {
    type: "sticker",
    content: JSON.stringify({ kind: "custom", stickerId }),
    clientMsgId: "sticker-msg-1",
  });
  assert.equal(sent.message.type, "sticker");
  assert.deepEqual(JSON.parse(sent.message.content), {
    kind: "custom",
    stickerId,
  });

  const recipientList = await get(tokenB, messagesPath);
  const received = recipientList.messages.find(
    (message: any) => message.id === sent.message.id,
  );
  assert.ok(received);
  assert.equal(received.type, "sticker");
  assert.deepEqual(JSON.parse(received.content), {
    kind: "custom",
    stickerId,
  });

  const recipientFile = await fetch(
    `${base}/api/stickers/${stickerId}/file`,
    { headers: { Authorization: `Bearer ${tokenB}` } },
  );
  assert.equal(recipientFile.status, 200);
  assert.equal(recipientFile.headers.get("content-type"), "image/png");

  const strangerFile = await fetch(
    `${base}/api/stickers/${stickerId}/file`,
    { headers: { Authorization: `Bearer ${tokenC}` } },
  );
  assert.equal(strangerFile.status, 403);

  // The recipient can forward a sticker that is now visible to them.
  const forwarded = await post(tokenB, messagesPath, {
    type: "sticker",
    content: JSON.stringify({ kind: "custom", stickerId }),
    clientMsgId: "sticker-msg-2",
  });
  assert.equal(forwarded.message.type, "sticker");

  // Built-in stickers only have to exist in the shared catalog.
  const builtin = await post(tokenA, messagesPath, {
    type: "sticker",
    content: JSON.stringify({ kind: "builtin", stickerId: "daily_1" }),
    clientMsgId: "sticker-builtin-1",
  });
  assert.equal(builtin.message.type, "sticker");
  assert.deepEqual(JSON.parse(builtin.message.content), {
    kind: "builtin",
    stickerId: "daily_1",
  });

  const invalid: Array<{ label: string; content: string; error: RegExp }> = [
    {
      label: "unknown builtin id",
      content: JSON.stringify({ kind: "builtin", stickerId: "daily_999" }),
      error: /表情不存在/,
    },
    {
      label: "invalid kind",
      content: JSON.stringify({ kind: "emoji", stickerId: "daily_1" }),
      error: /表情消息格式不正确/,
    },
    {
      label: "missing sticker id",
      content: JSON.stringify({ kind: "builtin" }),
      error: /表情消息格式不正确/,
    },
    {
      label: "broken json",
      content: "not-json",
      error: /表情消息格式不正确/,
    },
    {
      label: "unknown custom sticker",
      content: JSON.stringify({ kind: "custom", stickerId: "stk_missing" }),
      error: /表情不存在/,
    },
  ];
  for (const item of invalid) {
    const response = await postRaw(tokenA, messagesPath, {
      type: "sticker",
      content: item.content,
      clientMsgId: `sticker-bad-${item.label}`,
    });
    assert.equal(response.status, 400, item.label);
    const body = (await response.json()) as { error: string };
    assert.match(body.error, item.error, item.label);
  }

  // Real-time delivery accepts the sticker message type too.
  const wsA = new WebSocket(`${base.replace("http", "ws")}/ws?token=${tokenA}`);
  const wsB = new WebSocket(`${base.replace("http", "ws")}/ws?token=${tokenB}`);
  await Promise.all([waitFor(wsA, "ready"), waitFor(wsB, "ready")]);

  const ackPromise = waitFor(wsA, "message:ack");
  const incomingPromise = waitFor(wsB, "message:new");
  wsA.send(
    JSON.stringify({
      type: "message:send",
      conversationId,
      messageType: "sticker",
      content: JSON.stringify({ kind: "builtin", stickerId: "couple_1" }),
      clientMsgId: "ws-sticker-1",
    }),
  );
  const ack = await ackPromise;
  const incoming = await incomingPromise;
  assert.equal(ack.message.type, "sticker");
  assert.equal(incoming.message.type, "sticker");
  assert.deepEqual(JSON.parse(incoming.message.content), {
    kind: "builtin",
    stickerId: "couple_1",
  });

  wsA.close();
  wsB.close();
});

test("sticker deletion is owner-only and removes the stored file", async () => {
  assert.ok(stickerState);
  const { stickerId, tokenA, tokenB, tokenC } = stickerState;

  const forbidden = await fetch(`${base}/api/stickers/${stickerId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenC}` },
  });
  assert.equal(forbidden.status, 403);

  const missing = await fetch(`${base}/api/stickers/stk_missing`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(missing.status, 404);

  const removed = await fetch(`${base}/api/stickers/${stickerId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { ok: true });
  assert.equal((await get(tokenA, "/api/stickers")).stickers.length, 0);

  // Gone for everyone, including members who could read it before.
  for (const token of [tokenA, tokenB, tokenC]) {
    const file = await fetch(`${base}/api/stickers/${stickerId}/file`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(file.status, 404);
  }

  const again = await fetch(`${base}/api/stickers/${stickerId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(again.status, 404);
});

test("sticker uploads validate mime, size, name and the per-account limit", async () => {
  const e = await login("13900000105");

  const empty = await uploadSticker(e.token, { body: Buffer.alloc(0) });
  assert.equal(empty.status, 400);
  assert.match(((await empty.json()) as any).error, /文件为空/);

  const badMagic = await uploadSticker(e.token, {
    body: Buffer.from("not a png at all"),
  });
  assert.equal(badMagic.status, 400);
  assert.match(((await badMagic.json()) as any).error, /文件内容与类型不一致/);

  const badMime = await uploadSticker(e.token, { mime: "image/gif" });
  assert.equal(badMime.status, 400);
  assert.match(((await badMime.json()) as any).error, /只支持/);

  const oversize = await uploadSticker(e.token, {
    body: Buffer.concat([STICKER_PNG, Buffer.alloc(2 * 1024 * 1024)]),
  });
  assert.equal(oversize.status, 413);
  assert.match(((await oversize.json()) as any).error, /2MB/);

  const unnamed = await uploadSticker(e.token);
  assert.equal(unnamed.status, 200);
  assert.equal(((await unnamed.json()) as any).sticker.name, "我的表情");

  const longName = "很".repeat(30);
  const truncated = await uploadSticker(e.token, { name: longName });
  assert.equal(truncated.status, 200);
  const truncatedSticker = ((await truncated.json()) as any).sticker;
  assert.equal(truncatedSticker.name, longName.slice(0, 20));
  assert.equal(truncatedSticker.name.length, 20);

  // Fill the account to the cap with DB rows (real uploads would be slow).
  let count = (await get(e.token, "/api/stickers")).stickers.length;
  assert.equal(count, 2);
  while (count < STICKER_LIMITS.maxCustom) {
    createSticker(
      app.db,
      e.user.id,
      `批量${count}`,
      "image/png",
      1,
      path.join(tmp, "unused-sticker-file"),
    );
    count += 1;
  }
  const overCap = await uploadSticker(e.token);
  assert.equal(overCap.status, 400);
  assert.match(
    ((await overCap.json()) as any).error,
    new RegExp(`自定义表情最多 ${STICKER_LIMITS.maxCustom} 个`),
  );
});

test("deleting an account removes its sticker files", async () => {
  const f = await login("13900000106");
  const upload = await uploadSticker(f.token, { name: "账号清理" });
  assert.equal(upload.status, 200);
  const sticker = ((await upload.json()) as any).sticker;

  const row = app.db
    .prepare("SELECT file_path FROM stickers WHERE id = ?")
    .get(sticker.id) as any;
  assert.ok(row);
  assert.equal(existsSync(row.file_path), true);

  const removed = await fetch(`${base}/api/account`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${f.token}` },
  });
  assert.equal(removed.status, 200);
  assert.equal(existsSync(row.file_path), false);

  // The sticker row is removed by the users FK cascade as well.
  const leftover = app.db
    .prepare("SELECT COUNT(*) AS n FROM stickers WHERE id = ?")
    .get(sticker.id) as any;
  assert.equal(Number(leftover.n), 0);

  const a = await login("13900000101");
  const file = await fetch(`${base}/api/stickers/${sticker.id}/file`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(file.status, 404);
});

test("file messages support many document formats including executables", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");

  const cases = [
    {
      name: "季度汇报.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      expectedMime:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    },
    {
      name: "设计稿.pages",
      // 浏览器对 .pages 常给 octet-stream，服务端仍应按扩展名纠正类型。
      mime: "application/octet-stream",
      expectedMime: "application/vnd.apple.pages",
    },
    {
      name: "素材包.7z",
      mime: "application/x-7z-compressed",
      expectedMime: "application/x-7z-compressed",
    },
    {
      name: "笔记.md",
      mime: "text/markdown",
      expectedMime: "text/markdown",
    },
    {
      name: "产品演示.mkv",
      mime: "video/x-matroska",
      expectedMime: "video/x-matroska",
    },
    {
      name: "README",
      mime: "application/octet-stream",
      expectedMime: "application/octet-stream",
    },
  ];

  for (const item of cases) {
    const upload = await fetch(
      `${base}/api/conversations/c_lin_su/media?name=${encodeURIComponent(item.name)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${a.token}`,
          "Content-Type": item.mime,
        },
        body: Buffer.from(`paopao file fixture: ${item.name}`),
      },
    );
    assert.equal(upload.status, 200, `${item.name} 应该能上传`);
    const media = (await upload.json()) as any;
    assert.equal(media.media.name, item.name);
    assert.equal(media.media.mime, item.expectedMime);

    const message = await post(
      a.token,
      "/api/conversations/c_lin_su/messages",
      {
        type: "file",
        content: JSON.stringify({ mediaId: media.media.id, name: item.name }),
        clientMsgId: `file-format-${item.name}`,
      },
    );
    assert.equal(message.message.type, "file");
    assert.match(message.message.content, /"name":/);

    const download = await fetch(`${base}/api/media/${media.media.id}`, {
      headers: { Authorization: `Bearer ${b.token}` },
    });
    assert.equal(download.status, 200);
    // 文件消息不能以 inline 返回，避免 html/svg 被当页面渲染。
    assert.match(
      download.headers.get("content-disposition") ?? "",
      /^attachment/,
    );
    assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  }

  // 文件名里的路径分隔符/控制字符会被清洗，不会落成接收端本地路径。
  const traversed = await fetch(
    `${base}/api/conversations/c_lin_su/media?name=${encodeURIComponent("../../秘密.txt")}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "text/plain",
      },
      body: Buffer.from("traversal fixture"),
    },
  );
  assert.equal(traversed.status, 200);
  const traversedMedia = (await traversed.json()) as any;
  assert.equal(traversedMedia.media.name.includes("/"), false);
  const traversalMessage = await post(
    a.token,
    "/api/conversations/c_lin_su/messages",
    {
      type: "file",
      content: JSON.stringify({
        mediaId: traversedMedia.media.id,
        name: "../../秘密.txt",
      }),
      clientMsgId: "file-format-traversal",
    },
  );
  assert.equal(traversalMessage.message.type, "file");
  const traversalContent = JSON.parse(traversalMessage.message.content);
  assert.equal(traversalContent.name.includes("/"), false);
  assert.equal(traversalContent.name.endsWith(".txt"), true);

  // 可执行文件 / 安装包也照收（产品策略：任何格式都能发），下载仍是 attachment + nosniff。
  for (const item of [
    { name: "病毒.exe", expectedMime: "application/vnd.microsoft.portable-executable" },
    { name: "安装包.dmg", expectedMime: "application/x-apple-diskimage" },
    { name: "脚本.ps1", expectedMime: "text/plain" },
    { name: "奇怪格式.xyzzy", expectedMime: "application/octet-stream" },
    // 边界：大写扩展名、带空格/括号的中文名、没有扩展名的文件都得原样收下，
    // 否则用户拿到的是被改名或干脆发不出去的「冷门格式」。
    { name: "X.EXE", expectedMime: "application/vnd.microsoft.portable-executable" },
    { name: "安装 包 v1.2.pkg", expectedMime: "application/vnd.apple.installer+xml" },
    { name: "简历-final(1).msi", expectedMime: "application/x-msi" },
    { name: "无扩展名文件", expectedMime: "application/octet-stream" },
  ]) {
    const uploaded = await fetch(
      `${base}/api/conversations/c_lin_su/media?name=${encodeURIComponent(item.name)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${a.token}`,
          "Content-Type": "application/octet-stream",
        },
        body: Buffer.from("MZ executable fixture"),
      },
    );
    assert.equal(uploaded.status, 200, `${item.name} 应该能上传`);
    const uploadedMedia = ((await uploaded.json()) as any).media;
    assert.equal(uploadedMedia.name, item.name);
    assert.equal(uploadedMedia.mime, item.expectedMime);

    const fileDownload = await fetch(`${base}/api/media/${uploadedMedia.id}`, {
      headers: { Authorization: `Bearer ${a.token}` },
    });
    assert.equal(fileDownload.status, 200);
    assert.match(
      fileDownload.headers.get("content-disposition") ?? "",
      /^attachment/,
      `${item.name} 必须按附件下载，不能在浏览器里被当成页面`,
    );
    assert.equal(fileDownload.headers.get("x-content-type-options"), "nosniff");
  }
});

/** 从 bootstrap 里取当前账号的文件传输助手会话（拿不到就直接失败）。 */
async function assistantConversation(token: string): Promise<any> {
  const data = await get(token, "/api/bootstrap");
  const assistant = data.conversations.find(
    (item: any) => item.kind === "assistant",
  );
  assert.ok(assistant, "bootstrap 里应该有文件传输助手会话");
  assert.equal(data.conversations[0].id, assistant.id, "助手会话应该固定置顶");
  return assistant;
}

test("file transfer assistant conversation is created lazily and idempotent", async () => {
  const a = await login("13800000001");
  const data = await get(a.token, "/api/bootstrap");
  const assistants = data.conversations.filter(
    (item: any) => item.kind === "assistant",
  );
  assert.equal(assistants.length, 1);
  const assistant = assistants[0];
  assert.equal(assistant.peer.name, "文件传输助手");
  assert.equal(assistant.peer.id, "assistant:u_lin");
  assert.equal(assistant.peer.bio, "给自己发文件，换设备继续下载");
  assert.equal(assistant.memberCount, 1);
  assert.equal(assistant.peerReadSeq, 0);
  assert.equal(assistant.isPartner, false);
  assert.equal(assistant.couple.active, false);
  assert.equal(assistant.muted, false);
  assert.equal(assistant.unreadCount, 0);
  assert.equal(assistant.lastMessage, null);

  // 再次 bootstrap 拿到的还是同一个会话（direct_key 唯一，不重复建）。
  const second = await get(a.token, "/api/bootstrap");
  const again = second.conversations.filter(
    (item: any) => item.kind === "assistant",
  );
  assert.equal(again.length, 1);
  assert.equal(again[0].id, assistant.id);
  const row = app.db
    .prepare("SELECT kind FROM conversations WHERE direct_key = ?")
    .get("assistant:u_lin") as any;
  assert.equal(row.kind, "assistant");
});

test("file transfer assistant accepts a file upload and a file message", async () => {
  const a = await login("13800000001");
  const assistant = await assistantConversation(a.token);
  const pdf = Buffer.from("%PDF-1.4\npaopao file transfer fixture\n%%EOF");
  const upload = await fetch(
    `${base}/api/conversations/${assistant.id}/media?name=${encodeURIComponent("给自己的资料.pdf")}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "application/pdf",
      },
      body: pdf,
    },
  );
  assert.equal(upload.status, 200);
  const media = (await upload.json()) as any;
  assert.equal(media.media.name, "给自己的资料.pdf");
  assert.equal(media.media.mime, "application/pdf");
  assert.equal(media.media.size, pdf.length);

  const sent = await post(
    a.token,
    `/api/conversations/${assistant.id}/messages`,
    {
      type: "file",
      content: JSON.stringify({
        mediaId: media.media.id,
        name: "给自己的资料.pdf",
        mime: media.media.mime,
        size: media.media.size,
      }),
      clientMsgId: "file-transfer-pdf-1",
    },
  );
  assert.equal(sent.message.type, "file");
  const content = JSON.parse(sent.message.content);
  assert.equal(content.mediaId, media.media.id);
  assert.equal(content.name, "给自己的资料.pdf");
  assert.equal(content.mime, "application/pdf");
  assert.equal(content.size, pdf.length);

  // 会话摘要跟着更新，并且助手仍然在第一位。
  const after = await get(a.token, "/api/bootstrap");
  assert.equal(after.conversations[0].id, assistant.id);
  assert.equal(after.conversations[0].lastMessage.id, sent.message.id);

  // 同一账号换设备也能继续下载（媒体按会话成员鉴权）。
  const downloaded = await fetch(`${base}/api/media/${media.media.id}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(downloaded.status, 200);
  assert.equal(Buffer.from(await downloaded.arrayBuffer()).equals(pdf), true);
});

test("file transfer assistant conversations and media are isolated per account", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const linAssistant = await assistantConversation(a.token);
  const suAssistant = await assistantConversation(b.token);
  assert.notEqual(suAssistant.id, linAssistant.id);
  assert.equal(suAssistant.peer.id, "assistant:u_su");

  // 互相看不到对方的助手会话。
  const suBootstrap = await get(b.token, "/api/bootstrap");
  assert.equal(
    suBootstrap.conversations.some(
      (item: any) => item.id === linAssistant.id,
    ),
    false,
  );
  const linBootstrap = await get(a.token, "/api/bootstrap");
  assert.equal(
    linBootstrap.conversations.some(
      (item: any) => item.id === suAssistant.id,
    ),
    false,
  );

  const upload = await fetch(
    `${base}/api/conversations/${linAssistant.id}/media?name=${encodeURIComponent("私密资料.txt")}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "text/plain",
      },
      body: Buffer.from("only 林一 can read this"),
    },
  );
  assert.equal(upload.status, 200);
  const media = (await upload.json()) as any;

  const foreignMessages = await fetch(
    `${base}/api/conversations/${linAssistant.id}/messages`,
    { headers: { Authorization: `Bearer ${b.token}` } },
  );
  assert.equal(foreignMessages.status, 403);
  const foreignMedia = await fetch(`${base}/api/media/${media.media.id}`, {
    headers: { Authorization: `Bearer ${b.token}` },
  });
  assert.equal(foreignMedia.status, 403);
  // 林一自己可以下载。
  const ownMedia = await fetch(`${base}/api/media/${media.media.id}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(ownMedia.status, 200);
  assert.equal(await ownMedia.text(), "only 林一 can read this");
});

test("messages in one account's transfer assistant are not visible to others", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const suAssistant = await assistantConversation(b.token);
  const sent = await post(
    b.token,
    `/api/conversations/${suAssistant.id}/messages`,
    {
      content: "苏晚给自己的备忘",
      clientMsgId: "file-transfer-private-1",
    },
  );
  assert.equal(sent.message.type, "text");

  const linBootstrap = await get(a.token, "/api/bootstrap");
  assert.equal(
    linBootstrap.conversations.some(
      (item: any) => item.id === suAssistant.id,
    ),
    false,
  );
  // 林一自己的助手会话里不会出现苏晚的消息。
  const linAssistant = await assistantConversation(a.token);
  const linHistory = await get(
    a.token,
    `/api/conversations/${linAssistant.id}/messages?limit=100`,
  );
  assert.equal(
    linHistory.messages.some((item: any) => item.id === sent.message.id),
    false,
  );
  // 苏晚自己的助手会话里能看到。
  const suHistory = await get(
    b.token,
    `/api/conversations/${suAssistant.id}/messages?limit=100`,
  );
  assert.equal(
    suHistory.messages.some((item: any) => item.id === sent.message.id),
    true,
  );
});

test("single-request media upload accepts files above the old 50MB limit", async () => {
  const a = await login("13800000001");
  const assistant = await assistantConversation(a.token);
  // 51MB 走原单请求链路也能通过，旧链路不回归。
  // （>60MB 的单请求受 MAX_MEDIA 限制，客户端会自动改走分片；助手不设 200MB 上限、
  //  超过 200MB 的 init 放行在 uploads.test.ts 的分片用例里覆盖。）
  const size = 51 * 1024 * 1024;
  assert.ok(size <= MAX_FILE_BYTES);
  const body = Buffer.alloc(size, 7);
  const response = await fetch(
    `${base}/api/conversations/${assistant.id}/media?name=${encodeURIComponent("超过旧上限.zip")}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${a.token}`,
        "Content-Type": "application/octet-stream",
      },
      body,
    },
  );
  assert.equal(response.status, 200);
  const media = ((await response.json()) as any).media;
  assert.equal(media.size, size);
  assert.equal(media.name, "超过旧上限.zip");
});

test("file transfer assistant accepts executables and installers", async () => {
  const a = await login("13800000001");
  const assistant = await assistantConversation(a.token);
  for (const name of ["病毒.exe", "安装包.dmg", "脚本.ps1"]) {
    const uploaded = await fetch(
      `${base}/api/conversations/${assistant.id}/media?name=${encodeURIComponent(name)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${a.token}`,
          "Content-Type": "application/octet-stream",
        },
        body: Buffer.from("MZ executable fixture"),
      },
    );
    assert.equal(uploaded.status, 200, `${name} 应该能上传`);
    const media = ((await uploaded.json()) as any).media;
    assert.equal(media.name, name);
    assert.ok(media.size > 0);
    // 下载仍按附件返回，文件名保留原样，浏览器不会把它当页面打开。
    const download = await fetch(`${base}/api/media/${media.id}`, {
      headers: { Authorization: `Bearer ${a.token}` },
    });
    assert.equal(download.status, 200);
    assert.match(
      download.headers.get("content-disposition") ?? "",
      /^attachment/,
    );
  }
});

test("web sticker search returns proxied results and imports them into chat", async () => {
  const fresh = await login("13900000123");
  const peer = await login("13800000001");
  const conversation = await post(fresh.token, "/api/conversations", {
    phone: "13800000001",
  });

  const unauthorized = await fetch(`${base}/api/sticker-search?q=cat`);
  assert.equal(unauthorized.status, 401);

  const empty = await fetch(`${base}/api/sticker-search?q=`, {
    headers: { Authorization: `Bearer ${fresh.token}` },
  });
  assert.equal(empty.status, 400);

  const blocked = await fetch(
    `${base}/api/sticker-search?q=${encodeURIComponent("色情")}`,
    { headers: { Authorization: `Bearer ${fresh.token}` } },
  );
  assert.equal(blocked.status, 400);

  const search = await fetch(`${base}/api/sticker-search?q=${encodeURIComponent("猫")}`, {
    headers: { Authorization: `Bearer ${fresh.token}` },
  });
  assert.equal(search.status, 200);
  const found = (await search.json()) as any;
  assert.equal(found.query, "猫");
  assert.equal(found.results.length, 2);
  assert.match(found.results[0].thumbUrl, /^\/api\/sticker-search\/thumb\//);

  const thumb = await fetch(`${base}${found.results[0].thumbUrl}`);
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get("content-type"), "image/png");
  assert.ok((await thumb.arrayBuffer()).byteLength > 0);

  const imported = await post(fresh.token, "/api/sticker-search/import", {
    id: found.results[0].id,
  });
  assert.ok(imported.sticker.id);
  assert.equal(imported.sticker.name, "猫表情");
  const list = await get(fresh.token, "/api/stickers");
  assert.equal(list.stickers.length, 1);
  assert.equal(list.stickers[0].id, imported.sticker.id);

  const sent = await post(
    fresh.token,
    `/api/conversations/${conversation.conversation.id}/messages`,
    {
      type: "sticker",
      clientMsgId: "test-search-sticker-send",
      content: JSON.stringify({
        kind: "custom",
        stickerId: imported.sticker.id,
      }),
    },
  );
  assert.equal(sent.message.type, "sticker");

  const peerReadsFile = await fetch(
    `${base}/api/stickers/${imported.sticker.id}/file`,
    { headers: { Authorization: `Bearer ${peer.token}` } },
  );
  assert.equal(peerReadsFile.status, 200);
  assert.equal(peerReadsFile.headers.get("content-type"), "image/png");

  const missing = await postRaw(fresh.token, "/api/sticker-search/import", {
    id: "ds_ffffffffffffffff",
  });
  assert.equal(missing.status, 404);
});

test("text messages accept the shared character limit and reject one more", async () => {
  const a = await login("13800000001");
  const data = await get(a.token, "/api/bootstrap");
  const conversation = data.conversations.find(
    (item: any) => item.kind === "direct",
  );
  assert.ok(conversation);
  const messagesPath = `/api/conversations/${conversation.id}/messages`;

  // 正好 5000 字：放行，内容原样落库。
  const atLimit = "字".repeat(MESSAGE_TEXT_MAX);
  const accepted = await postRaw(a.token, messagesPath, {
    content: atLimit,
    clientMsgId: "text-limit-ok",
  });
  assert.equal(accepted.status, 200);
  const saved = (await accepted.json()) as any;
  assert.equal(saved.message.content.length, MESSAGE_TEXT_MAX);

  // 5001 字：400，并且提示里带上新的上限数字。
  const tooLong = await postRaw(a.token, messagesPath, {
    content: "字".repeat(MESSAGE_TEXT_MAX + 1),
    clientMsgId: "text-limit-too-long",
  });
  assert.equal(tooLong.status, 400);
  const failure = (await tooLong.json()) as any;
  assert.match(failure.error, new RegExp(String(MESSAGE_TEXT_MAX)));

  // 按码点计数：5000 个 emoji 算 5000 字，不该因为 UTF-16 长度 10000 被拒。
  const emojis = await postRaw(a.token, messagesPath, {
    content: "👍".repeat(MESSAGE_TEXT_MAX),
    clientMsgId: "text-limit-emoji",
  });
  assert.equal(emojis.status, 200);
});

test("messages can be pulled after a seq for reconnect resync", async () => {
  const a = await login("13800000001");
  const data = await get(a.token, "/api/bootstrap");
  const conversation = data.conversations.find(
    (item: any) => item.kind === "direct",
  );
  assert.ok(conversation);
  const path = `/api/conversations/${conversation.id}/messages`;

  const first = await post(a.token, path, {
    content: "补拉-1",
    clientMsgId: `after-seq-1-${Date.now()}`,
  });
  const second = await post(a.token, path, {
    content: "补拉-2",
    clientMsgId: `after-seq-2-${Date.now()}`,
  });

  const after = await get(a.token, `${path}?after_seq=${first.message.seq}&limit=100`);
  assert.ok(after.messages.length >= 1);
  assert.equal(after.messages.at(-1).seq, second.message.seq);
  assert.ok(
    after.messages.every((message: any) => message.seq > first.message.seq),
    "只返回游标之后的消息",
  );
  assert.ok(
    after.messages.every(
      (message: any, index: number) =>
        index === 0 || message.seq > after.messages[index - 1].seq,
    ),
    "按 seq 升序返回",
  );

  const empty = await get(a.token, `${path}?after_seq=${second.message.seq}`);
  assert.deepEqual(empty.messages, []);

  const bad = await fetch(`${base}${path}?after_seq=abc`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(bad.status, 400);
});

test("chat history pages backwards with a before cursor", async () => {
  const a = await login("13910100001");
  const b = await login("13910100002");
  const created = await post(a.token, "/api/conversations", {
    phone: "13910100002",
  });
  assert.equal(created.conversation.peer.id, b.user.id);
  const path = `/api/conversations/${created.conversation.id}/messages`;

  // 造 105 条历史，刚好比一页（100 条）多 5 条。
  const total = 105;
  for (let index = 1; index <= total; index += 1) {
    await post(a.token, path, {
      content: `翻页测试 ${index}`,
      clientMsgId: `history-page-${index}`,
    });
  }

  // 不传 before：返回最新一页，默认上限 100 条，并告诉客户端前面还有没有。
  const latest = await get(a.token, path);
  assert.equal(latest.messages.length, MESSAGE_PAGE_MAX);
  assert.equal(latest.hasMore, true);
  assert.equal(latest.messages.at(-1).content, `翻页测试 ${total}`);
  assert.ok(
    latest.messages.every(
      (message: any, index: number) =>
        index === 0 || message.seq > latest.messages[index - 1].seq,
    ),
    "每页仍按 seq 升序返回",
  );

  // limit 再大也被服务端压到 100，避免一次拉爆内存。
  const capped = await get(a.token, `${path}?limit=500`);
  assert.equal(capped.messages.length, MESSAGE_PAGE_MAX);

  // 以最早一条的 seq 为游标一直往前翻，直到 hasMore=false。
  const seen = new Set<string>(latest.messages.map((message: any) => message.id));
  let cursor = latest.messages[0].seq as number;
  let page = latest;
  let pages = 0;
  while (page.hasMore && pages < 10) {
    const older = await get(a.token, `${path}?limit=40&before=${cursor}`);
    assert.ok(older.messages.length > 0);
    assert.ok(
      older.messages.every((message: any) => message.seq < cursor),
      "只返回游标之前的消息",
    );
    if (older.hasMore) assert.equal(older.messages.length, 40);
    for (const message of older.messages) {
      assert.equal(seen.has(message.id), false, "翻页不能重复返回同一条");
      seen.add(message.id);
    }
    cursor = older.messages[0].seq;
    page = older;
    pages += 1;
  }
  assert.equal(page.hasMore, false, "翻到最早一页时 hasMore 要变成 false");
  assert.equal(seen.size, total, `应该正好翻到 ${total} 条`);
  assert.equal(page.messages[0].content, "翻页测试 1");

  // 非法的 before 明确报错，而不是静默回退成最新一页。
  for (const invalid of ["abc", "0", "-3"]) {
    const response = await fetch(`${base}${path}?before=${invalid}`, {
      headers: { Authorization: `Bearer ${a.token}` },
    });
    assert.equal(response.status, 400, `before=${invalid} 应该 400`);
  }
});

test("security questions: 1 custom or 3 presets, then public self-service reset", async () => {
  const phone = "13900000081";
  const oldPassword = "security-old-1";
  const newPassword = "security-new-2";
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "密保", password: oldPassword }),
  });
  assert.equal(registered.status, 200);
  const { token } = (await registered.json()) as { token: string };

  const putSet = (body: unknown) =>
    fetch(`${base}/api/security-questions`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

  // 用户自己出题：0 道拒绝，1 道通过。
  assert.equal((await putSet({ mode: "custom", items: [] })).status, 400);
  const custom = await putSet({
    mode: "custom",
    items: [{ prompt: "我小学同桌叫什么？", answer: "王小明" }],
  });
  assert.equal(custom.status, 200);
  const customBody = (await custom.json()) as any;
  assert.equal(customBody.mode, "custom");
  assert.equal(customBody.questions.length, 1);

  // 系统预设题：2 道拒绝，3 道通过；答案里的标点 / 空格在比较时会被归一化。
  const tooFew = await putSet({
    mode: "preset",
    items: [
      { presetId: "birth_city", answer: "杭州" },
      { presetId: "first_school", answer: "育才小学" },
    ],
  });
  assert.equal(tooFew.status, 400);
  const preset = await putSet({
    mode: "preset",
    items: [
      { presetId: "birth_city", answer: " 杭州。" },
      { presetId: "first_school", answer: "育才小学" },
      { presetId: "first_pet", answer: "小白" },
    ],
  });
  assert.equal(preset.status, 200);
  const presetBody = (await preset.json()) as any;
  assert.equal(presetBody.questions.length, 3);

  // 接口只下发题干和 id，任何形式的答案都不能出现在响应里。
  const lookup = await fetch(
    `${base}/api/auth/security/questions?phone=${phone}`,
    { headers: { "cf-connecting-ip": "203.0.113.9" } },
  );
  assert.equal(lookup.status, 200);
  const lookupBody = (await lookup.json()) as any;
  assert.equal(lookupBody.mode, "preset");
  assert.equal(lookupBody.questions.length, 3);
  const serialized = JSON.stringify(lookupBody);
  for (const secret of ["杭州", "育才", "小白", "answer_hash"]) {
    assert.equal(serialized.includes(secret), false, `响应不应该包含 ${secret}`);
  }

  const ids = lookupBody.questions.map((question: any) => question.id);
  const answers = (wrongAt = -1) => [
    { id: ids[0], answer: " 杭州 " },
    { id: ids[1], answer: "育才小学！" },
    { id: ids[2], answer: wrongAt === 2 ? "小黑" : "小白" },
  ];
  const resetCall = (body: unknown) =>
    fetch(`${base}/api/auth/security/reset`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // 带 Cloudflare 头 = 公网请求；密保问题通道本来就该对公网开放。
        "cf-connecting-ip": "203.0.113.9",
      },
      body: JSON.stringify(body),
    });

  const wrong = await resetCall({
    phone,
    password: newPassword,
    answers: answers(2),
  });
  assert.equal(wrong.status, 401);
  const partial = await resetCall({
    phone,
    password: newPassword,
    answers: [{ id: ids[0], answer: "杭州" }],
  });
  assert.equal(partial.status, 401);

  const ok = await resetCall({ phone, password: newPassword, answers: answers() });
  assert.equal(ok.status, 200);
  const resetted = (await ok.json()) as any;
  assert.ok(resetted.token);
  assert.equal(resetted.user.phone, phone);

  // 重置会踢掉旧会话；旧密码失效、新密码可登录。
  const stale = await fetch(`${base}/api/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(stale.status, 401);
  const oldLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: oldPassword }),
  });
  assert.equal(oldLogin.status, 401);
  const newLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, password: newPassword }),
  });
  assert.equal(newLogin.status, 200);

  // 没设置密保的账号走这条通道要明确拒绝，而不是当成「免费重置」。
  const bare = "13900000082";
  const bareRegister = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: bare, name: "没密保", password: oldPassword }),
  });
  assert.equal(bareRegister.status, 200);
  const bareReset = await resetCall({ phone: bare, password: newPassword, answers: [] });
  assert.equal(bareReset.status, 400);
  const missingPhone = await resetCall({
    phone: "13900000089",
    password: newPassword,
    answers: [],
  });
  assert.equal(missingPhone.status, 404);
});

test("security question reset is rate limited per phone", async () => {
  const phone = "13900000083";
  const password = "security-rate-1";
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: "限流", password }),
  });
  assert.equal(registered.status, 200);
  const { token } = (await registered.json()) as { token: string };
  const saved = await fetch(`${base}/api/security-questions`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      mode: "custom",
      items: [{ prompt: "我出生的城市？", answer: "杭州" }],
    }),
  });
  assert.equal(saved.status, 200);
  const savedBody = (await saved.json()) as any;
  const id = savedBody.questions[0].id;

  const reset = () =>
    fetch(`${base}/api/auth/security/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone,
        password: "security-rate-2",
        answers: [{ id, answer: "上海" }],
      }),
    });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await reset()).status, 401, `第 ${attempt + 1} 次错误答案应是 401`);
  }
  assert.equal((await reset()).status, 429);
});

test("admin can mute a user: reading still works, sending is blocked until unmuted", async () => {
  const admin = await login("13800000004");
  const target = await login("19900000092");
  const chat = await post(
    admin.token,
    `/api/admin/users/${target.user.id}/chat`,
    {},
  );
  const send = (token: string, content: string) =>
    fetch(`${base}/api/conversations/${chat.conversationId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ content, clientMsgId: `c_${content}` }),
    });

  assert.equal((await send(target.token, "禁言前")).status, 200);

  const muted = await post(
    admin.token,
    `/api/admin/users/${target.user.id}/mute`,
    { muted: true, minutes: 60, reason: "测试禁言" },
  );
  assert.equal(muted.user.muted, true);
  assert.ok(muted.user.mutedUntil > Date.now());

  const blocked = await send(target.token, "禁言后");
  assert.equal(blocked.status, 403);
  const blockedBody = (await blocked.json()) as { error: string };
  assert.match(blockedBody.error, /禁言/);
  assert.match(blockedBody.error, /测试禁言/);

  // 还能读消息、还能登录。
  const read = await get(
    target.token,
    `/api/conversations/${chat.conversationId}/messages`,
  );
  assert.ok(Array.isArray(read.messages));
  const boot = await get(target.token, "/api/bootstrap");
  assert.equal(boot.me.id, target.user.id);

  // 管理员不受影响。
  assert.equal((await send(admin.token, "管理员还能说")).status, 200);

  // 解除后恢复发送。
  await post(admin.token, `/api/admin/users/${target.user.id}/mute`, {
    muted: false,
  });
  assert.equal((await send(target.token, "解禁后")).status, 200);

  // 普通用户不能禁言别人。
  const denied = await fetch(`${base}/api/admin/users/${admin.user.id}/mute`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${target.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ muted: true }),
  });
  assert.equal(denied.status, 403);
});


test("admin can join a group and talk in it, normal users cannot", async () => {
  const admin = await login("13800000004");
  const groups = await get(admin.token, "/api/admin/groups");
  const group =
    groups.groups.find((item: any) => !item.joined) ?? groups.groups[0];
  assert.ok(group, "测试库里应该有群");

  const joined = await post(
    admin.token,
    `/api/admin/groups/${group.id}/join`,
    {},
  );
  assert.equal(joined.conversationId, group.id);
  assert.equal(joined.alreadyMember, false);

  // 幂等：再点一次不会重复加入、也不会再插系统消息。
  const again = await post(
    admin.token,
    `/api/admin/groups/${group.id}/join`,
    {},
  );
  assert.equal(again.alreadyMember, true);

  // 加入后会话列表里有这个群，并且可以正常发言。
  const boot = await get(admin.token, "/api/bootstrap");
  assert.ok(
    boot.conversations.some((item: any) => item.id === group.id),
    "加入后会话列表应该包含这个群",
  );
  const sent = await post(
    admin.token,
    `/api/conversations/${group.id}/messages`,
    { content: "管理员来了", clientMsgId: "c_admin_join" },
  );
  assert.equal(sent.message.content, "管理员来了");

  // 普通用户不能走管理员入口进群。
  const normal = await login("13800000001");
  const denied = await fetch(`${base}/api/admin/groups/${group.id}/join`, {
    method: "POST",
    headers: { Authorization: `Bearer ${normal.token}` },
  });
  assert.equal(denied.status, 403);
});

test("server strips photo EXIF even when the client does not", async () => {
  const a = await login("13800000001");
  // 客户端已经会剥 EXIF，但接口能被直接调用，所以服务端必须再剥一次。
  const exif = Buffer.from("Exif\0\0MM\0*GPS 31.2304,121.4737 iPhone 15 Pro", "latin1");
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(exif.length + 2, 2);
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app1,
    exif,
    Buffer.from([0xff, 0xd9]),
  ]);

  const upload = await fetch(`${base}/api/conversations/c_lin_su/media`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "image/jpeg",
    },
    body: jpeg,
  });
  assert.equal(upload.status, 200);
  const media = (await upload.json()) as any;
  assert.ok(
    media.media.size < jpeg.length,
    `落库大小应小于原始 ${jpeg.length}，实到 ${media.media.size}`,
  );

  const download = await fetch(`${base}/api/media/${media.media.id}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(download.status, 200);
  const stored = Buffer.from(await download.arrayBuffer());
  assert.equal(stored.length, media.media.size);
  assert.ok(!stored.includes(Buffer.from("Exif\0\0", "latin1")), "不该留下 EXIF 段");
  assert.ok(!stored.includes(Buffer.from("31.2304", "latin1")), "不该留下坐标");
  // 像素段还在：JPEG 头尾没被剪掉。
  assert.equal(stored[0], 0xff);
  assert.equal(stored[1], 0xd8);
  assert.equal(stored[stored.length - 1], 0xd9);
});
