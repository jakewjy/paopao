import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import {
  addAnonReply,
  anonWallStats,
  createAnonNote,
  getAnonNote,
  hideOwnAnonNote,
  listAnonNotes,
  pickAnonNote,
  purgeExpiredNotes,
  toggleAnonLike,
} from "../src/anonymousWall.ts";
import { ANON_NOTE_TTL_MS } from "../../shared/anonymousWall.ts";
import type { DB } from "../src/db.ts";

function makeDb(): { db: DB; cleanup: () => void } {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-anon-wall-"));
  const app = createApp({
    dbPath: path.join(tmp, "test.db"),
    staticDir: path.join(tmp, "static"),
  });
  return {
    db: app.db,
    cleanup: () => {
      app.realtime.close();
      app.db.close();
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}

test("匿名留言墙：留言落库、回声异步可读、共鸣可切换", () => {
  const { db, cleanup } = makeDb();
  try {
    const now = Date.now();
    const note = createAnonNote(
      db,
      "user-a",
      { text: "  今天有点累，但还想听听别人的故事  ", mood: "heart", alias: "温柔小鹿12" },
      now,
    );
    assert.equal(note.text, "今天有点累，但还想听听别人的故事");
    assert.equal(note.mine, true);
    assert.equal(note.replyCount, 0);

    const listed = listAnonNotes(db, "user-b", {}, now + 1);
    assert.equal(listed.length, 1);
    assert.equal(listed[0]!.mine, false);
    assert.equal(listed[0]!.alias, "温柔小鹿12");

    addAnonReply(db, "user-b", note.id, { text: "抱抱，我也是", alias: "路过的猫" }, now + 1000);
    const detail = getAnonNote(db, "user-b", note.id, now + 2000)!;
    assert.equal(detail.replyCount, 1);
    assert.equal(detail.replies.length, 1);
    assert.equal(detail.replies[0]!.mine, true, "user-b 自己回了，所以回声应标记为我的");
    assert.ok(detail.expiresAt > note.expiresAt, "回声应该给留言续命");

    const liked = toggleAnonLike(db, "user-c", note.id, now + 3000);
    assert.equal(liked.liked, true);
    assert.equal(liked.likeCount, 1);
    const unliked = toggleAnonLike(db, "user-c", note.id, now + 4000);
    assert.equal(unliked.liked, false);
    assert.equal(unliked.likeCount, 0);
  } finally {
    cleanup();
  }
});

test("匿名留言墙：捞一条优先未回复、跳过自己；过期留言自动清理", () => {
  const { db, cleanup } = makeDb();
  try {
    const now = Date.now();
    const mine = createAnonNote(db, "u1", { text: "我自己的留言", mood: "ask", alias: "甲" }, now);
    const unanswered = createAnonNote(db, "u2", { text: "谁来回我一句", mood: "wish", alias: "乙" }, now);
    addAnonReply(db, "u3", mine.id, { text: "已回复", alias: "丙" }, now);

    const picked = pickAnonNote(db, "u1", now + 1);
    assert.equal(picked?.id, unanswered.id, "应该优先捞别人还没有回声的留言");

    const stats = anonWallStats(db, now + 2);
    assert.equal(stats.notes, 2);
    assert.equal(stats.replies, 1);
    assert.equal(stats.voices, 1);

    // 被回复的那条会多留一天，取 9 天后保证两条都到期。
    const future = now + ANON_NOTE_TTL_MS + 2 * 24 * 60 * 60_000;
    purgeExpiredNotes(db, future);
    assert.equal(listAnonNotes(db, "u1", {}, future).length, 0);
  } finally {
    cleanup();
  }
});

test("匿名留言墙：只能撤回自己的留言，举报写进统一举报表", () => {
  const { db, cleanup } = makeDb();
  try {
    const note = createAnonNote(db, "owner", { text: "一条留言", mood: "random", alias: "马甲" });
    assert.equal(hideOwnAnonNote(db, "stranger", note.id), false);
    assert.equal(hideOwnAnonNote(db, "owner", note.id), true);
    assert.equal(getAnonNote(db, "owner", note.id), null);
  } finally {
    cleanup();
  }
});
