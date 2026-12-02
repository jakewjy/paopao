import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { WebSocket } from "ws";
import { openDb } from "../src/db.ts";
import { createApp } from "../src/http.ts";

/**
 * 朋友圈评论「直接回复」的服务端测试。
 * 覆盖 MOMENT_COMMENT_REPLY_SPEC.md 第 9 节：普通评论无 replyTo、回复校验（跨动态 / 不存在 /
 * 空串）、不可见者 403、被回复评论删除后回复保留、原有删除权限、WebSocket 广播、内容校验，
 * 以及老库自动补列 / 新库建表的迁移行为。
 */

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
  assert.equal(response.status, 200);
  return response.json();
}

async function post(
  token: string,
  pathname: string,
  body: unknown,
): Promise<any> {
  const response = await postRaw(token, pathname, body);
  assert.equal(response.status, 200);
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

function deleteComment(
  token: string,
  momentId: string,
  commentId: string,
): Promise<Response> {
  return fetch(`${base}/api/moments/${momentId}/comments/${commentId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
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

function findMoment(feed: any, momentId: string): any {
  const moment = feed.moments.find((item: any) => item.id === momentId);
  assert.ok(moment, `feed 里应该能看到动态 ${momentId}`);
  return moment;
}

function findComment(moment: any, commentId: string): any {
  const comment = moment.comments.find((item: any) => item.id === commentId);
  assert.ok(comment, `动态里应该有评论 ${commentId}`);
  return comment;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-moment-reply-test-"));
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

// ---------- 数据层：新库建表 + 老库 ensureColumn 迁移 ----------

test("moment_comments 新库自带两列，老库由 ensureColumn 自动补列", async () => {
  // 新库（上面 createApp 打开的临时库）：CREATE TABLE 直接带两列，且没有外键。
  const columns = app.db
    .prepare("PRAGMA table_info(moment_comments)")
    .all() as any[];
  const names = new Set(columns.map((column) => String(column.name)));
  assert.ok(names.has("reply_to_comment_id"));
  assert.ok(names.has("reply_to_user_id"));
  for (const name of ["reply_to_comment_id", "reply_to_user_id"]) {
    const column = columns.find((item) => String(item.name) === name) as any;
    assert.equal(column.notnull, 0);
    assert.equal(column.dflt_value, null);
  }
  const foreignKeys = app.db
    .prepare("PRAGMA foreign_key_list(moment_comments)")
    .all() as any[];
  assert.equal(
    foreignKeys.some((key) =>
      ["reply_to_comment_id", "reply_to_user_id"].includes(String(key.from)),
    ),
    false,
  );

  // 老库：先手工建一张不带两列的 moment_comments，再 openDb 应补列且已有数据不受影响。
  const legacyDir = mkdtempSync(path.join(os.tmpdir(), "paopao-reply-legacy-"));
  const legacyPath = path.join(legacyDir, "legacy.db");
  try {
    const legacy = new DatabaseSync(legacyPath);
    legacy.exec(`
      CREATE TABLE moment_comments (
        id TEXT PRIMARY KEY,
        moment_id TEXT NOT NULL,
        author_id TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO moment_comments (id, moment_id, author_id, content, created_at)
      VALUES ('mcmt_legacy', 'moment_legacy', 'u_legacy', '老库里的评论', 1);
    `);
    legacy.close();

    const migrated = openDb(legacyPath);
    try {
      const migratedColumns = migrated
        .prepare("PRAGMA table_info(moment_comments)")
        .all() as any[];
      const migratedNames = new Set(
        migratedColumns.map((column) => String(column.name)),
      );
      assert.ok(migratedNames.has("reply_to_comment_id"));
      assert.ok(migratedNames.has("reply_to_user_id"));
      const row = migrated
        .prepare(
          `SELECT reply_to_comment_id, reply_to_user_id
           FROM moment_comments WHERE id = 'mcmt_legacy'`,
        )
        .get() as any;
      assert.equal(row.reply_to_comment_id, null);
      assert.equal(row.reply_to_user_id, null);
    } finally {
      migrated.close();
    }
  } finally {
    rmSync(legacyDir, { recursive: true, force: true });
  }
});

// ---------- 正常路径：普通评论 / 回复 / feed ----------

test("普通评论没有 replyTo，回复后 replyTo 正确并在 feed / 个人主页里保留", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  const created = await post(su.token, "/api/moments", {
    content: "评论回复测试：周末去哪",
  });
  const momentId = created.moment.id;

  const plain = await post(lin.token, `/api/moments/${momentId}/comments`, {
    content: " 我投动物园一票 ",
  });
  assert.equal(plain.comment.content, "我投动物园一票");
  assert.equal(plain.comment.author.id, "u_lin");
  assert.equal("replyTo" in plain.comment, false);

  const replied = await post(su.token, `/api/moments/${momentId}/comments`, {
    content: " 好呀，就动物园 ",
    replyToCommentId: plain.comment.id,
  });
  assert.equal(replied.comment.content, "好呀，就动物园");
  assert.equal(replied.comment.replyTo.commentId, plain.comment.id);
  assert.equal(replied.comment.replyTo.author.id, "u_lin");
  assert.equal(replied.comment.replyTo.author.name, "林一");
  // 写入后返回的 moment 里同一条评论也带 replyTo。
  assert.equal(
    findComment(replied.moment, replied.comment.id).replyTo.commentId,
    plain.comment.id,
  );

  // 重新拉 feed：回复还在、replyTo 完整；普通评论仍然没有 replyTo。
  const feed = await get(lin.token, "/api/moments");
  const moment = findMoment(feed, momentId);
  assert.equal(findComment(moment, plain.comment.id).replyTo, undefined);
  const hydrated = findComment(moment, replied.comment.id);
  assert.equal(hydrated.replyTo.commentId, plain.comment.id);
  assert.equal(hydrated.replyTo.author.id, "u_lin");
  assert.equal(hydrated.replyTo.author.name, "林一");

  // GET /api/users/:id/moments 同样带 replyTo。
  const profile = await get(lin.token, `/api/users/${su.user.id}/moments`);
  assert.equal(
    findComment(findMoment(profile, momentId), replied.comment.id).replyTo
      .commentId,
    plain.comment.id,
  );
});

// ---------- 回复校验 ----------

test("回复校验：跨动态 / 不存在的评论 400，空串按普通评论，内容校验照旧", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  const momentA = (
    await post(su.token, "/api/moments", { content: "回复校验 A" })
  ).moment;
  const momentB = (
    await post(su.token, "/api/moments", { content: "回复校验 B" })
  ).moment;
  const target = await post(lin.token, `/api/moments/${momentA.id}/comments`, {
    content: "A 下的评论",
  });

  // 回复另一条动态下的评论 → 400。
  const cross = await postRaw(
    lin.token,
    `/api/moments/${momentB.id}/comments`,
    { content: "跨动态回复", replyToCommentId: target.comment.id },
  );
  assert.equal(cross.status, 400);
  assert.equal(
    ((await cross.json()) as any).error,
    "回复的评论不存在或已删除",
  );

  // 回复不存在的评论 → 400。
  const missing = await postRaw(
    lin.token,
    `/api/moments/${momentA.id}/comments`,
    { content: "回复幽灵", replyToCommentId: "mcmt_does_not_exist" },
  );
  assert.equal(missing.status, 400);
  assert.equal(
    ((await missing.json()) as any).error,
    "回复的评论不存在或已删除",
  );

  // replyToCommentId 为空串 / 只有空格 = 普通评论。
  for (const raw of ["", "   "]) {
    const normal = await post(lin.token, `/api/moments/${momentA.id}/comments`, {
      content: `普通评论 ${raw.length}`,
      replyToCommentId: raw,
    });
    assert.equal("replyTo" in normal.comment, false);
  }

  // 回复内容同样走空内容 / 长度校验。
  const emptyReply = await postRaw(
    lin.token,
    `/api/moments/${momentA.id}/comments`,
    { content: "   ", replyToCommentId: target.comment.id },
  );
  assert.equal(emptyReply.status, 400);
  assert.equal(((await emptyReply.json()) as any).error, "评论不能为空");

  const longReply = await postRaw(
    lin.token,
    `/api/moments/${momentA.id}/comments`,
    { content: "字".repeat(201), replyToCommentId: target.comment.id },
  );
  assert.equal(longReply.status, 400);
  assert.equal(((await longReply.json()) as any).error, "评论最多 200 个字");
});

test("看不到动态的人回复 → 403", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");

  const created = (
    await post(su.token, "/api/moments", {
      content: "只给林一看的动态",
      visibility: "include",
      audienceIds: [lin.user.id],
    })
  ).moment;
  const linComment = await post(
    lin.token,
    `/api/moments/${created.id}/comments`,
    { content: "我能看到这条动态" },
  );

  const denied = await postRaw(
    chen.token,
    `/api/moments/${created.id}/comments`,
    { content: "我看不到但想回复", replyToCommentId: linComment.comment.id },
  );
  assert.equal(denied.status, 403);
  assert.equal(
    ((await denied.json()) as any).error,
    "这条动态仅对作者的好友可见",
  );
});

// ---------- 删除行为 ----------

test("删除被回复的评论后回复保留且仍带 replyTo", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  const created = (
    await post(lin.token, "/api/moments", { content: "删除被回复评论测试" })
  ).moment;
  const target = await post(su.token, `/api/moments/${created.id}/comments`, {
    content: "这条评论会被删",
  });
  const reply = await post(lin.token, `/api/moments/${created.id}/comments`, {
    content: "回复这条会被删的评论",
    replyToCommentId: target.comment.id,
  });

  // 被回复的评论作者删掉自己的评论。
  const deletedTarget = await deleteComment(
    su.token,
    created.id,
    target.comment.id,
  );
  assert.equal(deletedTarget.status, 200);

  // 回复不跟着删，且 replyTo 还在（展示退化成「回复 苏晚」但不会崩）。
  const feed = await get(su.token, "/api/moments");
  const moment = findMoment(feed, created.id);
  assert.equal(
    moment.comments.some((comment: any) => comment.id === target.comment.id),
    false,
  );
  const survived = findComment(moment, reply.comment.id);
  assert.equal(survived.replyTo.commentId, target.comment.id);
  assert.equal(survived.replyTo.author.id, "u_su");
  assert.equal(survived.replyTo.author.name, "苏晚");

  // 回复本身仍可被删除（动态作者可以删自己动态下的评论）。
  const deletedReply = await deleteComment(
    lin.token,
    created.id,
    reply.comment.id,
  );
  assert.equal(deletedReply.status, 200);
});

test("删除评论权限不回归：评论作者 / 动态作者 / 局外人", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const chen = await login("13800000003");

  const created = (
    await post(lin.token, "/api/moments", { content: "删除权限测试" })
  ).moment;
  const first = await post(su.token, `/api/moments/${created.id}/comments`, {
    content: "苏晚的评论一",
  });
  const second = await post(su.token, `/api/moments/${created.id}/comments`, {
    content: "苏晚的评论二",
  });

  // 陈默能看到这条动态，但既不是评论作者也不是动态作者 → 403。
  const foreign = await deleteComment(
    chen.token,
    created.id,
    first.comment.id,
  );
  assert.equal(foreign.status, 403);

  // 评论作者可以删自己的评论。
  const own = await deleteComment(su.token, created.id, first.comment.id);
  assert.equal(own.status, 200);
  const afterOwn = (await own.json()) as any;
  assert.equal(
    afterOwn.moment.comments.some(
      (comment: any) => comment.id === first.comment.id,
    ),
    false,
  );

  // 动态作者可以删自己动态下任何人的评论。
  const byOwner = await deleteComment(lin.token, created.id, second.comment.id);
  assert.equal(byOwner.status, 200);
});

// ---------- WebSocket 广播 ----------

test("WebSocket moment:updated 的 comment.replyTo 正确", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${lin.token}`);
  await waitFor(ws, "ready");
  try {
    const created = (
      await post(su.token, "/api/moments", { content: "实时回复测试" })
    ).moment;

    const commentPromise = waitFor(ws, "moment:updated");
    const suComment = await post(
      su.token,
      `/api/moments/${created.id}/comments`,
      { content: "苏晚自己的评论" },
    );
    const commentEvent = await commentPromise;
    assert.equal(commentEvent.reason, "comment");
    assert.equal(commentEvent.comment.id, suComment.comment.id);
    assert.equal(commentEvent.comment.replyTo, undefined);

    const replyPromise = waitFor(ws, "moment:updated");
    const reply = await post(lin.token, `/api/moments/${created.id}/comments`, {
      content: "林一的回复",
      replyToCommentId: suComment.comment.id,
    });
    const replyEvent = await replyPromise;
    assert.equal(replyEvent.reason, "comment");
    assert.equal(replyEvent.actor.id, "u_lin");
    assert.equal(replyEvent.comment.id, reply.comment.id);
    assert.equal(replyEvent.comment.replyTo.commentId, suComment.comment.id);
    assert.equal(replyEvent.comment.replyTo.author.id, "u_su");
    assert.equal(replyEvent.comment.replyTo.author.name, "苏晚");
    assert.equal(
      replyEvent.moment.comments.find(
        (comment: any) => comment.id === reply.comment.id,
      ).replyTo.commentId,
      suComment.comment.id,
    );

    // 删除被回复的评论：comment_deleted 广播照旧。
    const deleteTargetPromise = waitFor(ws, "moment:updated");
    assert.equal(
      (await deleteComment(su.token, created.id, suComment.comment.id)).status,
      200,
    );
    const deleteTargetEvent = await deleteTargetPromise;
    assert.equal(deleteTargetEvent.reason, "comment_deleted");
    assert.equal(deleteTargetEvent.comment.id, suComment.comment.id);

    // 删除回复本身：广播里的 comment 也带 replyTo（被回复评论已删仍保留）。
    const deleteReplyPromise = waitFor(ws, "moment:updated");
    assert.equal(
      (await deleteComment(lin.token, created.id, reply.comment.id)).status,
      200,
    );
    const deleteReplyEvent = await deleteReplyPromise;
    assert.equal(deleteReplyEvent.reason, "comment_deleted");
    assert.equal(deleteReplyEvent.comment.id, reply.comment.id);
    assert.equal(
      deleteReplyEvent.comment.replyTo.commentId,
      suComment.comment.id,
    );
    assert.equal(deleteReplyEvent.comment.replyTo.author.id, "u_su");
  } finally {
    ws.close();
  }
});
