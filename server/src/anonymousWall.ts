import { createHash, randomUUID } from "node:crypto";
import {
  ANON_ALIAS_MAX,
  ANON_MOODS,
  ANON_NOTE_MAX,
  ANON_NOTE_MAX_TTL_MS,
  ANON_NOTE_TTL_MS,
  ANON_REPLY_EXTEND_MS,
  ANON_REPLY_MAX,
  anonMoodOf,
  type AnonymousMood,
  type AnonymousNote,
  type AnonymousNoteDetail,
  type AnonymousReply,
  type AnonymousStats,
} from "../../shared/anonymousWall.ts";
import type { DB } from "./db.ts";
import { AppError } from "./errors.ts";
import { moderateText } from "./moderation.ts";

/**
 * 匿名留言墙服务层。
 *
 * 与之前的「随机匹配聊天」不同：留言与回声都落库，任何人稍后再来看都能回，
 * 不依赖同时在线。服务端只保存 userId 的摘要（author_key），接口从不返回它。
 */

/** 同一用户每次登录得到同一个摘要；不反过来暴露 userId。 */
function authorKey(userId: string): string {
  return createHash("sha256").update(`anon-wall:${userId}`).digest("hex");
}

function cleanText(value: unknown, max: number, label: string): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!text) throw new AppError(400, `${label}不能是空的`);
  if ([...text].length > max) throw new AppError(400, `${label}最多 ${max} 个字`);
  const scan = moderateText(text);
  if (!scan.ok) throw new AppError(400, scan.reason ?? "内容里有不合适的词");
  return text;
}

function cleanAlias(value: unknown): string {
  const alias = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!alias || [...alias].length > ANON_ALIAS_MAX) return "匿名泡泡";
  return alias;
}

function noteFromRow(row: any, viewerKey: string, now: number): AnonymousNote {
  return {
    id: String(row.id),
    alias: String(row.alias),
    mood: anonMoodOf(row.mood),
    text: String(row.text),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    replyCount: Number(row.reply_count ?? 0),
    likeCount: Number(row.like_count ?? 0),
    liked: Boolean(row.liked),
    mine: String(row.author_key) === viewerKey,
  };
}

/** 顺手清掉过期留言（级联删回声 / 共鸣），避免墙被旧内容占满。 */
export function purgeExpiredNotes(db: DB, now = Date.now()): void {
  const expired = db
    .prepare("SELECT id FROM anon_notes WHERE expires_at <= ? AND hidden = 0")
    .all(now) as { id: string }[];
  for (const { id } of expired) {
    db.prepare("DELETE FROM anon_replies WHERE note_id = ?").run(id);
    db.prepare("DELETE FROM anon_likes WHERE note_id = ?").run(id);
    db.prepare("DELETE FROM anon_notes WHERE id = ?").run(id);
  }
}

export function createAnonNote(
  db: DB,
  userId: string,
  input: { text: unknown; mood: unknown; alias: unknown },
  now = Date.now(),
): AnonymousNote {
  const text = cleanText(input.text, ANON_NOTE_MAX, "留言");
  const mood: AnonymousMood = anonMoodOf(input.mood);
  const alias = cleanAlias(input.alias);
  const id = `an_${randomUUID()}`;
  db.prepare(
    `INSERT INTO anon_notes
      (id, author_key, alias, mood, text, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    authorKey(userId),
    alias,
    mood,
    text,
    now,
    now + ANON_NOTE_TTL_MS,
  );
  const row = db.prepare("SELECT * FROM anon_notes WHERE id = ?").get(id) as any;
  return noteFromRow(row, authorKey(userId), now);
}

export type AnonListOptions = {
  scope?: "all" | "mine" | "answered";
  mood?: AnonymousMood;
  limit?: number;
  before?: number;
};

/** 留言列表：默认最新在前；「只看有回声」用来优先看有人互动的内容。 */
export function listAnonNotes(
  db: DB,
  userId: string,
  options: AnonListOptions = {},
  now = Date.now(),
): AnonymousNote[] {
  purgeExpiredNotes(db, now);
  const key = authorKey(userId);
  const clauses = ["n.hidden = 0", "n.expires_at > ?"];
  const params: (string | number | null)[] = [now];
  if (options.scope === "mine") {
    clauses.push("n.author_key = ?");
    params.push(key);
  } else if (options.scope === "answered") {
    clauses.push("n.reply_count > 0");
  }
  if (options.mood && ANON_MOODS.some((item) => item.id === options.mood)) {
    clauses.push("n.mood = ?");
    params.push(options.mood);
  }
  const before = Number(options.before ?? 0);
  if (Number.isFinite(before) && before > 0) {
    clauses.push("n.created_at < ?");
    params.push(before);
  }
  const limit = Math.min(200, Math.max(1, Number(options.limit ?? 80) || 80));
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT n.*, EXISTS(
         SELECT 1 FROM anon_likes l WHERE l.note_id = n.id AND l.author_key = ?
       ) AS liked
       FROM anon_notes n
       WHERE ${clauses.join(" AND ")}
       ORDER BY n.created_at DESC
       LIMIT ?`,
    )
    .all(key, ...params) as any[];
  return rows.map((row) => noteFromRow(row, key, now));
}

/** 单条详情：留言 + 全部回声（按时间正序）。 */
export function getAnonNote(
  db: DB,
  userId: string,
  noteId: string,
  now = Date.now(),
): AnonymousNoteDetail | null {
  purgeExpiredNotes(db, now);
  const key = authorKey(userId);
  const row = db
    .prepare(
      `SELECT n.*, EXISTS(
         SELECT 1 FROM anon_likes l WHERE l.note_id = n.id AND l.author_key = ?
       ) AS liked
       FROM anon_notes n WHERE n.id = ? AND n.hidden = 0 AND n.expires_at > ?`,
    )
    .get(key, noteId, now) as any;
  if (!row) return null;

  const replies = (
    db
      .prepare(
        `SELECT * FROM anon_replies
         WHERE note_id = ? AND hidden = 0 ORDER BY created_at ASC`,
      )
      .all(noteId) as any[]
  ).map(
    (reply): AnonymousReply => ({
      id: String(reply.id),
      noteId: String(reply.note_id),
      alias: String(reply.alias),
      text: String(reply.text),
      createdAt: Number(reply.created_at),
      mine: String(reply.author_key) === key,
    }),
  );
  return { ...noteFromRow(row, key, now), replies };
}

/** 回一条回声：留言寿命延长一天，避免好留言很快沉下去。 */
export function addAnonReply(
  db: DB,
  userId: string,
  noteId: string,
  input: { text: unknown; alias: unknown },
  now = Date.now(),
): AnonymousReply {
  const text = cleanText(input.text, ANON_REPLY_MAX, "回声");
  const alias = cleanAlias(input.alias);
  const note = db
    .prepare("SELECT expires_at FROM anon_notes WHERE id = ? AND hidden = 0")
    .get(noteId) as { expires_at: number } | undefined;
  if (!note) throw new AppError(404, "这条留言已经漂走了");
  if (Number(note.expires_at) <= now) throw new AppError(404, "这条留言已经漂走了");

  const id = `ar_${randomUUID()}`;
  const key = authorKey(userId);
  db.prepare(
    `INSERT INTO anon_replies (id, note_id, author_key, alias, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, noteId, key, alias, text, now);
  db.prepare(
    `UPDATE anon_notes
       SET reply_count = reply_count + 1,
           expires_at = MIN(?, expires_at + ?)
     WHERE id = ?`,
  ).run(now + ANON_NOTE_MAX_TTL_MS, ANON_REPLY_EXTEND_MS, noteId);
  return { id, noteId, alias, text, createdAt: now, mine: true };
}

/** 共鸣（点赞）：同一人只能点一次，再点取消。 */
export function toggleAnonLike(
  db: DB,
  userId: string,
  noteId: string,
  now = Date.now(),
): { liked: boolean; likeCount: number } {
  const key = authorKey(userId);
  const note = db
    .prepare("SELECT id FROM anon_notes WHERE id = ? AND hidden = 0 AND expires_at > ?")
    .get(noteId, now);
  if (!note) throw new AppError(404, "这条留言已经漂走了");

  const existing = db
    .prepare("SELECT 1 FROM anon_likes WHERE note_id = ? AND author_key = ?")
    .get(noteId, key);
  if (existing) {
    db.prepare("DELETE FROM anon_likes WHERE note_id = ? AND author_key = ?").run(noteId, key);
    db.prepare("UPDATE anon_notes SET like_count = MAX(0, like_count - 1) WHERE id = ?").run(noteId);
    return { liked: false, likeCount: currentLikeCount(db, noteId) };
  }
  db.prepare("INSERT INTO anon_likes (note_id, author_key, created_at) VALUES (?, ?, ?)").run(
    noteId,
    key,
    now,
  );
  db.prepare("UPDATE anon_notes SET like_count = like_count + 1 WHERE id = ?").run(noteId);
  return { liked: true, likeCount: currentLikeCount(db, noteId) };
}

function currentLikeCount(db: DB, noteId: string): number {
  const row = db
    .prepare("SELECT like_count FROM anon_notes WHERE id = ?")
    .get(noteId) as { like_count: number } | undefined;
  return Number(row?.like_count ?? 0);
}

/**
 * 「捞一条」：优先捞还没有回声的留言（别人发的），像漂流瓶一样先倾听。
 * 用户量低时也能立刻有东西可回，不必等匹配。
 */
export function pickAnonNote(
  db: DB,
  userId: string,
  now = Date.now(),
): AnonymousNote | null {
  purgeExpiredNotes(db, now);
  const key = authorKey(userId);
  const row = db
    .prepare(
      `SELECT n.*, EXISTS(
         SELECT 1 FROM anon_likes l WHERE l.note_id = n.id AND l.author_key = ?
       ) AS liked
       FROM anon_notes n
       WHERE n.hidden = 0 AND n.expires_at > ? AND n.author_key != ? AND n.reply_count = 0
       ORDER BY RANDOM() LIMIT 1`,
    )
    .get(key, now, key) as any;
  if (!row) return null;
  return noteFromRow(row, key, now);
}

/** 撤回自己的留言；别人的留言只能举报，由审核中心处理。 */
export function hideOwnAnonNote(db: DB, userId: string, noteId: string): boolean {
  const result = db
    .prepare("UPDATE anon_notes SET hidden = 1 WHERE id = ? AND author_key = ?")
    .run(noteId, authorKey(userId));
  if (result.changes === 0) return false;
  // UI 承诺「回声也会一起消失」，这里必须真的删掉，否则统计会残留幽灵回声。
  db.prepare("DELETE FROM anon_replies WHERE note_id = ?").run(noteId);
  db.prepare("DELETE FROM anon_likes WHERE note_id = ?").run(noteId);
  return true;
}

/** 举报写入统一举报表，复用现有审核流程。 */
export function reportAnonNote(
  db: DB,
  reporterId: string,
  noteId: string,
  reason: string,
): void {
  const note = db.prepare("SELECT id FROM anon_notes WHERE id = ?").get(noteId);
  if (!note) throw new AppError(404, "这条留言不存在");
  const text = typeof reason === "string" ? reason.trim().slice(0, 200) : "";
  db.prepare(
    `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, created_at)
     VALUES (?, ?, 'anonymous_note', ?, ?, ?)`,
  ).run(`rep_${randomUUID()}`, reporterId, noteId, text || "匿名留言举报", Date.now());
}

export function anonWallStats(db: DB, now = Date.now()): AnonymousStats {
  purgeExpiredNotes(db, now);
  const notes = (
    db.prepare("SELECT COUNT(*) AS count FROM anon_notes WHERE hidden = 0 AND expires_at > ?").get(now) as any
  ).count;
  // 只统计「还挂在当前可见留言下」的回声；撤回/过期的留言不留幽灵数字。
  const replies = (
    db.prepare(
      `SELECT COUNT(*) AS count FROM anon_replies r
       JOIN anon_notes n ON n.id = r.note_id
       WHERE r.hidden = 0 AND n.hidden = 0 AND n.expires_at > ?`,
    ).get(now) as any
  ).count;
  const voices = (
    db.prepare(
      `SELECT COUNT(DISTINCT r.author_key) AS count FROM anon_replies r
       JOIN anon_notes n ON n.id = r.note_id
       WHERE r.hidden = 0 AND n.hidden = 0 AND n.expires_at > ?`,
    ).get(now) as any
  ).count;
  return {
    notes: Number(notes ?? 0),
    replies: Number(replies ?? 0),
    voices: Number(voices ?? 0),
  };
}
