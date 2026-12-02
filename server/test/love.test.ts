/**
 * 恋爱空间服务端验收（LOVE_SPACE_SPEC.md §8.1，node --test）。
 *
 * 覆盖：
 * 1. 权限：未登录 401；无情侣关系 space 锁定 / 写接口 409；兄弟关系不算；
 * 2. 报告：空会话空状态；4 条消息的统计口径（总量 / 双方 / 活跃天 / 第一句 /
 *    关键词 / emoji / 最长一条 / 回复速度 / 最常聊小时与星期）；消息类型分布；
 *    最近 30 天过滤；文本样本截断标记；
 * 3. 默契测试：开始一轮（8 题来自题库快照）、重复开始 409、校验 400、
 *    对方未交前看不到对方答案、双方交卷 100 分 / 天造地设 / 逐题比对 /
 *    系统消息 / WebSocket 广播 / 历史 / 再来一轮题号轮转；
 * 4. 打卡：心情 / 城市 / 配文校验、当天 upsert（一人一天一条）、跨天追加、
 *    三种连续天数、30 天日历、北京↔上海距离 1067、对方打卡广播；
 * 5. 实时：WebSocket 收到 love:updated 的 kind / actor / score；
 * 6. 老库迁移：没有三张新表的老库打开后自动建表、老数据不丢；
 * 7. 隔离：另一对情侣看不到；解绑后 space 锁定、写接口 409、历史数据保留。
 *
 * 时间注入：createApp({ now: () => clock }) 只影响恋爱空间接口，测试可把
 * clock 拨到固定时间验证「今天 / 最近 30 天 / 跨天」。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import {
  LOVE_CHECKIN_CALENDAR_DAYS,
  LOVE_CHECKIN_MOODS,
  LOVE_ERRORS,
  LOVE_QUIZ_QUESTIONS,
  LOVE_QUIZ_ROUND_SIZE,
  LOVE_REPORT_SAMPLE_LIMIT,
  LOVE_SPACE_REQUIRED_ERROR,
  loveDayKey,
  loveQuizQuestionIdsForRound,
  loveRecentDays,
  previousLoveDay,
  type LoveQuizAnswer,
  type LoveQuizOptionId,
} from "../../shared/love.ts";
import { getOrCreateDirectConversation, openDb } from "../src/db.ts";
import { createApp } from "../src/http.ts";
import { getLoveSpace, saveLoveCheckin } from "../src/love.ts";

const DAY = 24 * 60 * 60 * 1000;
/** 固定时钟：北京时间 2026-11-12（周四）20:00，避免测试受真实时间/时区影响。 */
const BASE_NOW = Date.parse("2026-11-12T20:00:00+08:00");
const TEST_PASSWORD = "test-pass-123";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";
/** 注入给恋爱空间接口的「当前时间」；测试里按需修改。 */
let clock = BASE_NOW;

type Account = { token: string; id: string; name: string; phone: string };

let phoneSeq = 0;

async function freshUser(prefix = "恋爱"): Promise<Account> {
  phoneSeq += 1;
  const phone = `1994${String(phoneSeq).padStart(7, "0")}`;
  const name = `${prefix}${phoneSeq}`;
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  assert.equal(response.status, 200, `register ${phone} failed`);
  const data = (await response.json()) as { token: string; user: { id: string } };
  return { token: data.token, id: data.user.id, name, phone };
}

async function request(
  token: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<{ status: number; data: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    data: (await response.json().catch(() => ({}))) as any,
  };
}

/** 建立情侣关系（用现有邀请码 / 绑定接口，不伪造 DB 行）。 */
async function bindCouple(a: Account, b: Account): Promise<{ bindingId: string }> {
  const invite = await request(a.token, "POST", "/api/relationships/invite", {
    mode: "couple",
  });
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  const bound = await request(b.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  assert.equal(bound.data.relationship.active, true);
  assert.equal(bound.data.relationship.mode, "couple");
  assert.ok(bound.data.relationship.partner);
  return { bindingId: String(bound.data.relationship.bindingId) };
}

/** 直接往 messages 表种消息（报告测试要求精确时间，走接口只能拿到真实 now）。 */
function seedMessages(
  conversationId: string,
  rows: ReadonlyArray<{
    senderId: string;
    content: string;
    createdAt: number;
    type?: string;
  }>,
): void {
  const maxRow = app.db
    .prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE conversation_id = ?")
    .get(conversationId) as { seq: number };
  let seq = Number(maxRow.seq);
  const statement = app.db.prepare(
    `INSERT INTO messages
       (id, conversation_id, seq, sender_id, type, content, client_msg_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
  );
  app.db.exec("BEGIN");
  try {
    for (const row of rows) {
      seq += 1;
      statement.run(
        `m_love_${randomUUID()}`,
        conversationId,
        seq,
        row.senderId,
        row.type ?? "text",
        row.content,
        row.createdAt,
      );
    }
    app.db.exec("COMMIT");
  } catch (error) {
    app.db.exec("ROLLBACK");
    throw error;
  }
}

/** 直接往 love_checkins 种历史打卡（连续天数 / 日历用例需要过去的日子）。 */
function seedCheckins(
  bindingId: string,
  rows: ReadonlyArray<{ userId: string; day: string; city?: string }>,
): void {
  const statement = app.db.prepare(
    `INSERT INTO love_checkins
       (binding_id, user_id, day, mood_id, note, city, created_at, updated_at)
     VALUES (?, ?, ?, 'miss', '', ?, ?, ?)`,
  );
  for (const row of rows) {
    statement.run(
      bindingId,
      row.userId,
      row.day,
      row.city ?? "",
      BASE_NOW,
      BASE_NOW,
    );
  }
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

async function connect(token: string): Promise<WebSocket> {
  const ws = new WebSocket(
    `${base.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}`,
  );
  const ready = waitFor(ws, "ready");
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  await ready;
  return ws;
}

function closeSockets(...sockets: (WebSocket | null | undefined)[]): void {
  for (const ws of sockets) {
    try {
      ws?.close();
    } catch {
      // 测试清理失败不影响断言。
    }
  }
}

/** 一整轮的答案：全部选同一个选项（E2E「每题选第 1 个」对应 a）。 */
function answersAll(
  questionIds: readonly string[],
  optionId: LoveQuizOptionId,
): LoveQuizAnswer[] {
  return questionIds.map((questionId) => ({ questionId, optionId }));
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-love-test-"));
  app = createApp({ dbPath: path.join(tmp, "test.db"), now: () => clock });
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

test("1. 权限：未登录 401、无情侣关系锁定页、兄弟关系不算、写接口 409 文案", async () => {
  // 未登录：恋爱空间所有接口都要登录。
  const anonymous = await fetch(`${base}/api/love/space`);
  assert.equal(anonymous.status, 401);

  const solo = await freshUser("单身");
  const locked = await request(solo.token, "GET", "/api/love/space");
  assert.equal(locked.status, 200);
  assert.deepEqual(locked.data.space, {
    available: false,
    info: null,
    report: null,
    quiz: null,
    checkin: null,
  });

  // 兄弟关系（mode = bro）不是情侣关系，不开放恋爱空间。
  const broA = await freshUser("兄弟甲");
  const broB = await freshUser("兄弟乙");
  const invite = await request(broA.token, "POST", "/api/relationships/invite", {
    mode: "bro",
  });
  assert.equal(invite.status, 200);
  const bound = await request(broB.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(bound.status, 200);
  assert.equal(bound.data.relationship.mode, "bro");
  for (const bro of [broA, broB]) {
    const space = await request(bro.token, "GET", "/api/love/space");
    assert.equal(space.status, 200);
    assert.equal(space.data.space.available, false);
  }

  // 报告 / 开始测试 / 打卡：409 + LOVE_SPACE_REQUIRED_ERROR。
  for (const [method, pathname] of [
    ["GET", "/api/love/report"],
    ["POST", "/api/love/quiz"],
    ["POST", "/api/love/checkin"],
  ] as const) {
    const response = await request(
      solo.token,
      method,
      pathname,
      method === "POST" ? {} : undefined,
    );
    assert.equal(response.status, 409, `${method} ${pathname}`);
    assert.equal(response.data.error, LOVE_SPACE_REQUIRED_ERROR);
  }
  // 提交答案也先被权限拦下（轮次存在性在权限之后才校验）。
  const submit = await request(
    solo.token,
    "POST",
    "/api/love/quiz/lq_missing/answers",
    { answers: [] },
  );
  assert.equal(submit.status, 409);
  assert.equal(submit.data.error, LOVE_SPACE_REQUIRED_ERROR);
});

test("2. 恋爱报告：没有会话 / 空会话都是空状态", async () => {
  clock = BASE_NOW;
  const a = await freshUser("空报告甲");
  const b = await freshUser("空报告乙");
  const relationship = await bindCouple(a, b);

  const before = await request(a.token, "GET", "/api/love/space");
  assert.equal(before.status, 200);
  const space = before.data.space;
  assert.equal(space.available, true);
  assert.equal(space.info.partner.id, b.id);
  assert.equal(space.info.partner.name, b.name);
  assert.equal(space.info.bindingId, relationship.bindingId);
  assert.ok(space.info.days >= 1);
  assert.equal(space.report.hasMessages, false);
  assert.equal(space.report.totalMessages, 0);
  assert.equal(space.report.activeDays, 0);
  assert.equal(space.quiz.current, null);
  assert.deepEqual(space.quiz.history, []);
  assert.equal(space.quiz.lastScore, null);
  assert.equal(space.checkin.today.mine, null);
  assert.equal(space.checkin.today.partner, null);
  assert.equal(space.checkin.calendar.length, LOVE_CHECKIN_CALENDAR_DAYS);
  assert.equal(space.checkin.day, loveDayKey(clock));

  const report = await request(a.token, "GET", "/api/love/report");
  assert.equal(report.status, 200);
  const data = report.data.report;
  assert.equal(data.range, "all");
  assert.equal(data.generatedAt, clock);
  assert.equal(data.hasMessages, false);
  assert.equal(data.totalMessages, 0);
  assert.equal(data.myMessages, 0);
  assert.equal(data.partnerMessages, 0);
  assert.equal(data.firstMessageAt, null);
  assert.equal(data.firstMessagePreview, "");
  assert.equal(data.lastMessageAt, null);
  assert.equal(data.activeDays, 0);
  assert.deepEqual(data.topEmoji, []);
  assert.deepEqual(data.keywords, []);
  assert.equal(data.myMedianReplyMinutes, null);
  assert.equal(data.partnerMedianReplyMinutes, null);
  assert.equal(data.fastestReplySeconds, null);
  assert.equal(data.daysTogether, space.info.days);
  // 绑定会默认写入当天的纪念日（尚未确认），所以空报告也带出纪念日字符串。
  assert.match(String(data.anniversary), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(data.anniversary, loveDayKey(Date.now()));

  // 会话已经建好但一条消息都没有：依旧空状态（range 也要回显）。
  const conversationId = getOrCreateDirectConversation(app.db, a.id, b.id);
  assert.ok(conversationId.length > 0);
  const empty = await request(a.token, "GET", "/api/love/report?range=30d");
  assert.equal(empty.status, 200);
  assert.equal(empty.data.report.range, "30d");
  assert.equal(empty.data.report.hasMessages, false);
});

test("3. 恋爱报告：4 条消息的统计口径", async () => {
  clock = BASE_NOW;
  const a = await freshUser("报告甲");
  const b = await freshUser("报告乙");
  await bindCouple(a, b);
  const conversationId = getOrCreateDirectConversation(app.db, a.id, b.id);
  const t0 = clock - 2 * 60 * 60 * 1000; // 北京时间 18:00，同一天
  seedMessages(conversationId, [
    { senderId: a.id, content: "晚安呀🌙", createdAt: t0 },
    { senderId: b.id, content: "晚安，今天也好想你🌙🥰", createdAt: t0 + 5 * 60_000 },
    { senderId: a.id, content: "哈哈哈晚安", createdAt: t0 + 15 * 60_000 },
    { senderId: b.id, content: "明天见", createdAt: t0 + 18 * 60_000 },
  ]);

  const response = await request(a.token, "GET", "/api/love/report");
  assert.equal(response.status, 200, JSON.stringify(response.data));
  const report = response.data.report;

  // 总量 / 双方 / 时间范围
  assert.equal(report.hasMessages, true);
  assert.equal(report.range, "all");
  assert.equal(report.totalMessages, 4);
  assert.equal(report.myMessages, 2);
  assert.equal(report.partnerMessages, 2);
  assert.equal(report.firstMessageAt, t0);
  assert.equal(report.lastMessageAt, t0 + 18 * 60_000);
  assert.equal(report.firstMessagePreview, "晚安呀🌙");

  // 聊天习惯：同一天、最常聊 18 点、周四、没有凌晨消息
  assert.equal(report.activeDays, 1);
  assert.equal(report.currentStreakDays, 1);
  assert.equal(report.longestStreakDays, 1);
  assert.equal(report.busiestHour, 18);
  // 2026-11-12 是周四；SQLite strftime('%w') 里 0 = 周日、4 = 周四。
  assert.equal(report.busiestWeekday, 4);
  assert.equal(report.lateNightMessages, 0);
  // 「全部」区间的平均每天 = 总消息数 / 在一起天数（daysTogether 由实现返回）。
  assert.equal(
    report.averageMessagesPerDay,
    Math.round((4 / report.daysTogether) * 10) / 10,
  );

  // 内容口径：文本 4 条、样本 4 条未截断、最长一条按码点算 11 个字来自 TA
  assert.equal(report.textMessages, 4);
  assert.equal(report.sampleSize, 4);
  assert.equal(report.truncated, false);
  assert.equal(report.longestMessageChars, 11);
  assert.equal(report.longestMessageFrom, "partner");
  assert.deepEqual(report.topEmoji, [
    { emoji: "🌙", count: 2 },
    { emoji: "🥰", count: 1 },
  ]);
  assert.deepEqual(
    report.keywords.map((keyword: any) => [keyword.id, keyword.count]),
    [
      ["goodnight", 3],
      ["miss", 1],
      ["laugh", 1],
    ],
  );
  // 回复速度：TA 的 (5 + 3) / 2 = 4 分钟；我的 10 分钟；最快 180 秒。
  assert.equal(report.partnerMedianReplyMinutes, 4);
  assert.equal(report.myMedianReplyMinutes, 10);
  assert.equal(report.fastestReplySeconds, 180);

  // 空间页预览与报告数字一致。
  const space = await request(a.token, "GET", "/api/love/space");
  assert.deepEqual(space.data.space.report, {
    totalMessages: 4,
    activeDays: 1,
    hasMessages: true,
  });

  // 双方视角对称（我 / TA 互换，但总量一致）。
  const partnerView = await request(b.token, "GET", "/api/love/report");
  assert.equal(partnerView.data.report.myMessages, 2);
  assert.equal(partnerView.data.report.partnerMessages, 2);
});

test("4. 恋爱报告：消息类型分布与非文本的「第一句话」", async () => {
  clock = BASE_NOW;
  const a = await freshUser("类型甲");
  const b = await freshUser("类型乙");
  await bindCouple(a, b);
  const conversationId = getOrCreateDirectConversation(app.db, a.id, b.id);
  const t0 = clock - 60 * 60 * 1000;
  seedMessages(conversationId, [
    { senderId: a.id, content: "media-image", type: "image", createdAt: t0 },
    { senderId: a.id, content: "在吗", createdAt: t0 + 60_000 },
    { senderId: b.id, content: "media-voice", type: "voice", createdAt: t0 + 120_000 },
    { senderId: b.id, content: "media-sticker", type: "sticker", createdAt: t0 + 180_000 },
    { senderId: b.id, content: "media-file", type: "file", createdAt: t0 + 240_000 },
    { senderId: a.id, content: "call-record", type: "call", createdAt: t0 + 300_000 },
  ]);

  const response = await request(a.token, "GET", "/api/love/report");
  assert.equal(response.status, 200);
  const report = response.data.report;
  assert.equal(report.totalMessages, 6);
  assert.equal(report.textMessages, 1);
  assert.equal(report.imageMessages, 1);
  assert.equal(report.voiceMessages, 1);
  assert.equal(report.stickerMessages, 1);
  assert.equal(report.fileMessages, 1);
  // call 不在 text/image/voice/sticker/file 里，算 other。
  assert.equal(report.otherMessages, 1);
  // 第一条是图片：预览用类型占位描述，不是 content 里的 media id。
  assert.equal(report.firstMessagePreview, "一张照片");
  assert.equal(report.firstMessageAt, t0);
  assert.equal(report.lastMessageAt, t0 + 300_000);
});

test("5. 恋爱报告：最近 30 天过滤，daysTogether 仍是关系总天数", async () => {
  clock = BASE_NOW;
  const a = await freshUser("区间甲");
  const b = await freshUser("区间乙");
  await bindCouple(a, b);
  const conversationId = getOrCreateDirectConversation(app.db, a.id, b.id);
  const oldAt = clock - 40 * DAY; // 40 天前：全部区间算，30 天区间不算
  const recentAt = clock - 60 * 60 * 1000;
  seedMessages(conversationId, [
    { senderId: a.id, content: "很久以前的晚安", createdAt: oldAt },
    { senderId: a.id, content: "今天想你", createdAt: recentAt },
    { senderId: b.id, content: "我也是", createdAt: recentAt + 60_000 },
  ]);

  const all = await request(a.token, "GET", "/api/love/report?range=all");
  assert.equal(all.status, 200);
  assert.equal(all.data.report.totalMessages, 3);
  assert.equal(all.data.report.myMessages, 2);
  assert.equal(all.data.report.partnerMessages, 1);
  assert.equal(all.data.report.activeDays, 2);
  // 40 天前和今天不连续：最长连续聊天 1 天。
  assert.equal(all.data.report.longestStreakDays, 1);
  assert.equal(all.data.report.currentStreakDays, 1);

  const recent = await request(a.token, "GET", "/api/love/report?range=30d");
  assert.equal(recent.status, 200);
  const report = recent.data.report;
  assert.equal(report.range, "30d");
  assert.equal(report.totalMessages, 2);
  assert.equal(report.myMessages, 1);
  assert.equal(report.partnerMessages, 1);
  assert.equal(report.activeDays, 1);
  assert.equal(report.firstMessageAt, recentAt);
  assert.equal(report.firstMessagePreview, "今天想你");
  // range 只筛消息，不改变关系总天数。
  assert.equal(report.daysTogether, all.data.report.daysTogether);
});

test("6. 恋爱报告：文本样本超过上限时标记 truncated 且只分析最近样本", async () => {
  clock = BASE_NOW;
  const a = await freshUser("截断甲");
  const b = await freshUser("截断乙");
  await bindCouple(a, b);
  const conversationId = getOrCreateDirectConversation(app.db, a.id, b.id);
  const start = clock - 2 * 60 * 60 * 1000;
  const total = LOVE_REPORT_SAMPLE_LIMIT + 1;
  const rows = Array.from({ length: total }, (_, index) => ({
    senderId: a.id,
    // 最旧一条带「晚安」（应被截掉）；最新一条带「想你」；其余刻意不含关键词。
    content:
      index === 0 ? "很久以前的晚安" : index === total - 1 ? "想你" : "嗯嗯",
    createdAt: start + index * 100,
  }));
  seedMessages(conversationId, rows);

  const response = await request(a.token, "GET", "/api/love/report");
  assert.equal(response.status, 200);
  const report = response.data.report;
  assert.equal(report.totalMessages, total);
  assert.equal(report.textMessages, total);
  assert.equal(report.truncated, true);
  assert.equal(report.sampleSize, LOVE_REPORT_SAMPLE_LIMIT);
  // 样本 = 最近 20000 条：最旧那条（唯一带「晚安」）被截掉，只剩最新的「想你」。
  assert.equal(
    report.keywords.find((keyword: any) => keyword.id === "goodnight")?.count ??
      0,
    0,
  );
  assert.equal(
    report.keywords.find((keyword: any) => keyword.id === "miss")?.count,
    1,
  );
  assert.equal(report.longestMessageChars, 2);
  assert.equal(report.longestMessageFrom, "me");
  // 同一个人连发不构成回复，样本全是文本也不改变「没有回复样本」。
  assert.equal(report.myMedianReplyMinutes, null);
  assert.equal(report.fastestReplySeconds, null);
});

test("7. 默契测试：开始一轮 + 题目快照 + 重复开始 409 + quiz-start 广播", async () => {
  clock = BASE_NOW;
  const a = await freshUser("测试甲");
  const b = await freshUser("测试乙");
  const relationship = await bindCouple(a, b);
  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    const eventA = waitFor(wsA, "love:updated");
    const eventB = waitFor(wsB, "love:updated");
    const started = await request(a.token, "POST", "/api/love/quiz");
    assert.equal(started.status, 200, JSON.stringify(started.data));
    const quiz = started.data.quiz;
    assert.equal(quiz.current.index, 1);
    assert.equal(quiz.current.status, "open");
    assert.equal(quiz.current.mySubmitted, false);
    assert.equal(quiz.current.partnerSubmitted, false);
    assert.deepEqual(quiz.current.myAnswers, []);
    assert.equal(quiz.current.result, undefined);
    assert.deepEqual(quiz.history, []);
    assert.equal(quiz.lastScore, null);
    assert.equal(quiz.current.startedAt, clock);

    // 题目：8 道、全部来自题库、按轮次轮转（第 1 轮 = loveQuizQuestionIdsForRound(0)）。
    assert.equal(quiz.current.questionIds.length, LOVE_QUIZ_ROUND_SIZE);
    const bankIds = new Set(LOVE_QUIZ_QUESTIONS.map((question) => question.id));
    for (const questionId of quiz.current.questionIds) {
      assert.ok(bankIds.has(questionId), `unknown question ${questionId}`);
    }
    assert.deepEqual(
      quiz.current.questionIds,
      loveQuizQuestionIdsForRound(0),
    );
    // 题目 id 快照落库，之后题库变动也不影响已开始的这一轮。
    const stored = app.db
      .prepare("SELECT question_ids FROM love_quiz_rounds WHERE id = ?")
      .get(quiz.current.id) as { question_ids: string };
    assert.deepEqual(
      JSON.parse(stored.question_ids),
      quiz.current.questionIds,
    );

    // 双方看到的是同一轮（题目快照一致），尚未作答状态一致。
    const partnerSpace = await request(b.token, "GET", "/api/love/space");
    assert.equal(partnerSpace.data.space.quiz.current.id, quiz.current.id);
    assert.deepEqual(
      partnerSpace.data.space.quiz.current.questionIds,
      quiz.current.questionIds,
    );

    // 实时：两个人都收到 quiz-start，actor 是发起人。
    const [startedA, startedB] = await Promise.all([eventA, eventB]);
    for (const event of [startedA, startedB]) {
      assert.equal(event.type, "love:updated");
      assert.equal(event.kind, "quiz-start");
      assert.equal(event.actorId, a.id);
      assert.equal(event.actorName, a.name);
    }

    // 已有未完成一轮：双方谁点都 409。
    for (const account of [a, b]) {
      const again = await request(account.token, "POST", "/api/love/quiz");
      assert.equal(again.status, 409);
      assert.equal(again.data.error, LOVE_ERRORS.quizOpen);
    }
    const rounds = app.db
      .prepare(
        "SELECT COUNT(*) AS count FROM love_quiz_rounds WHERE binding_id = ?",
      )
      .get(relationship.bindingId) as { count: number };
    assert.equal(Number(rounds.count), 1);
  } finally {
    closeSockets(wsA, wsB);
  }
});

test("8. 默契测试：校验 400、对方答案保密、双方交卷 100 分 + 系统消息 + 广播", async () => {
  clock = BASE_NOW;
  const a = await freshUser("交卷甲");
  const b = await freshUser("交卷乙");
  await bindCouple(a, b);
  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    const started = await request(a.token, "POST", "/api/love/quiz");
    assert.equal(started.status, 200);
    const round = started.data.quiz.current;
    const questionIds: string[] = round.questionIds;
    const roundId: string = round.id;
    const answerPath = `/api/love/quiz/${encodeURIComponent(roundId)}/answers`;

    // 参数校验：全部 400，文案来自 shared/love.ts（不在服务端另写一套）。
    const invalidCases: { body: unknown; error: string }[] = [
      { body: {}, error: "答案格式不正确" },
      { body: { answers: "not-an-array" }, error: "答案格式不正确" },
      { body: { answers: [] }, error: "还有题目没有回答" },
      {
        body: {
          answers: [...answersAll(questionIds, "a")].slice(0, 7),
        },
        error: "还有题目没有回答",
      },
      {
        body: {
          answers: [
            ...answersAll(questionIds, "a").slice(0, 7),
            { questionId: "not-in-this-round", optionId: "a" },
          ],
        },
        error: "答案里有不属于这一轮的题目",
      },
      {
        body: {
          answers: [
            ...answersAll(questionIds, "a").slice(0, 7),
            answersAll(questionIds, "a")[0],
          ],
        },
        error: "同一道题不能回答两次",
      },
      {
        body: {
          answers: questionIds.map((questionId) => ({
            questionId,
            optionId: "e",
          })),
        },
        error: "答案里有无效的选项",
      },
    ];
    for (const invalid of invalidCases) {
      const response = await request(b.token, "POST", answerPath, invalid.body);
      assert.equal(response.status, 400, JSON.stringify(invalid.body));
      assert.equal(response.data.error, invalid.error);
    }
    // 校验失败的提交不落库。
    const answersRows = app.db
      .prepare(
        "SELECT COUNT(*) AS count FROM love_quiz_answers WHERE round_id = ?",
      )
      .get(roundId) as { count: number };
    assert.equal(Number(answersRows.count), 0);

    // 甲先交（全选 a）：乙收到 quiz-answer；甲能看到自己答案，看不到乙的。
    const answerEvent = waitFor(wsB, "love:updated");
    const submitted = await request(a.token, "POST", answerPath, {
      answers: answersAll(questionIds, "a"),
    });
    assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
    const afterA = submitted.data.quiz;
    assert.equal(afterA.current.status, "open");
    assert.equal(afterA.current.mySubmitted, true);
    assert.equal(afterA.current.partnerSubmitted, false);
    assert.deepEqual(afterA.current.myAnswers, answersAll(questionIds, "a"));
    assert.equal(afterA.current.result, undefined);
    assert.deepEqual(afterA.history, []);

    const answerBroadcast = await answerEvent;
    assert.equal(answerBroadcast.kind, "quiz-answer");
    assert.equal(answerBroadcast.actorId, a.id);
    assert.equal(answerBroadcast.actorName, a.name);

    // 乙视角：知道「TA 答完了」但**拿不到任何选项**（response 里没有 optionId）。
    const partnerSpace = await request(b.token, "GET", "/api/love/space");
    const partnerQuiz = partnerSpace.data.space.quiz;
    assert.equal(partnerQuiz.current.mySubmitted, false);
    assert.equal(partnerQuiz.current.partnerSubmitted, true);
    assert.deepEqual(partnerQuiz.current.myAnswers, []);
    assert.equal(partnerQuiz.current.result, undefined);
    assert.ok(
      !JSON.stringify(partnerQuiz).includes("optionId"),
      "对方未提交前不能下发任何答案",
    );

    // 同一人重复提交 409；未完成的轮次仍然是 open。
    const duplicate = await request(a.token, "POST", answerPath, {
      answers: answersAll(questionIds, "a"),
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.error, LOVE_ERRORS.quizSubmitted);

    // 乙交卷（同样全选 a）：双方 100 分 / 天造地设 / 逐题匹配。
    const doneEvent = waitFor(wsA, "love:updated");
    const messageEvent = waitFor(wsA, "message:new");
    const finished = await request(b.token, "POST", answerPath, {
      answers: answersAll(questionIds, "a"),
    });
    assert.equal(finished.status, 200, JSON.stringify(finished.data));
    const doneQuiz = finished.data.quiz;
    assert.equal(doneQuiz.current.status, "done");
    assert.equal(doneQuiz.current.mySubmitted, true);
    assert.equal(doneQuiz.current.partnerSubmitted, true);
    const result = doneQuiz.current.result;
    assert.equal(result.score, 100);
    assert.equal(result.matched, 8);
    assert.equal(result.total, 8);
    assert.equal(result.tierId, "soul");
    assert.equal(result.tierTitle, "天造地设");
    assert.equal(result.tierSubtitle, "每一题都像提前对过答案");
    assert.equal(result.tierEmoji, "💞");
    assert.equal(result.finishedAt, clock);
    // lastScore = 最近一次已出分的分数：本轮刚 done 就已经是它自己（不是 null）。
    assert.equal(doneQuiz.lastScore, 100);
    assert.equal(result.details.length, 8);
    for (const detail of result.details) {
      assert.equal(detail.matched, true);
      assert.equal(detail.mine, "a");
      assert.equal(detail.partner, "a");
    }

    // 实时：quiz-done 带分数，actor 是后交卷的乙；系统消息也推到会话里。
    const [doneBroadcast, messageBroadcast] = await Promise.all([
      doneEvent,
      messageEvent,
    ]);
    assert.equal(doneBroadcast.kind, "quiz-done");
    assert.equal(doneBroadcast.actorId, b.id);
    assert.equal(doneBroadcast.actorName, b.name);
    assert.equal(doneBroadcast.score, 100);
    assert.equal(messageBroadcast.message.type, "system");
    assert.equal(
      messageBroadcast.message.content,
      "你们的默契分：100 分 · 天造地设",
    );

    // 系统消息确实写进了两个人单聊（DB + bootstrap 会话列表都能看到）。
    const conversationId = getOrCreateDirectConversation(app.db, a.id, b.id);
    const systemRow = app.db
      .prepare(
        `SELECT sender_id, type, content FROM messages
         WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1`,
      )
      .get(conversationId) as {
      sender_id: string;
      type: string;
      content: string;
    };
    assert.equal(systemRow.sender_id, "system");
    assert.equal(systemRow.type, "system");
    assert.equal(systemRow.content, "你们的默契分：100 分 · 天造地设");
    const bootstrap = await request(a.token, "GET", "/api/bootstrap");
    const direct = bootstrap.data.conversations.find(
      (conversation: any) =>
        conversation.kind === "direct" && conversation.peer?.id === b.id,
    );
    assert.ok(direct, "情侣单聊应该出现在会话列表");
    assert.equal(direct.lastMessage.type, "system");
    assert.equal(direct.lastMessage.content, "你们的默契分：100 分 · 天造地设");

    // 结果是双方的：甲刷新 space 也看到同一份结果。
    const aSpace = await request(a.token, "GET", "/api/love/space");
    assert.equal(aSpace.data.space.quiz.current.status, "done");
    assert.equal(aSpace.data.space.quiz.current.result.score, 100);
    // 契约：current = 最新一轮（done 也算），history 排除 current；
    // 但 lastScore 是「最近一次已出分」，本轮 done → 直接取 current.result.score（=100）。
    assert.deepEqual(aSpace.data.space.quiz.history, []);
    assert.equal(aSpace.data.space.quiz.lastScore, 100);

    // 已结束的轮次不能再提交（即使是没交过的人）。
    const afterDone = await request(b.token, "POST", answerPath, {
      answers: answersAll(questionIds, "a"),
    });
    assert.equal(afterDone.status, 409);
    assert.equal(afterDone.data.error, LOVE_ERRORS.quizFinished);
  } finally {
    closeSockets(wsA, wsB);
  }
});

test("9. 默契测试：再来一轮题号轮转，上一轮进入历史与上次分数", async () => {
  clock = BASE_NOW;
  const a = await freshUser("轮转甲");
  const b = await freshUser("轮转乙");
  await bindCouple(a, b);
  const firstStarted = await request(a.token, "POST", "/api/love/quiz");
  const firstRound = firstStarted.data.quiz.current;
  const firstPath = `/api/love/quiz/${encodeURIComponent(firstRound.id)}/answers`;
  assert.equal(
    (await request(a.token, "POST", firstPath, {
      answers: answersAll(firstRound.questionIds, "a"),
    })).status,
    200,
  );
  assert.equal(
    (await request(b.token, "POST", firstPath, {
      answers: answersAll(firstRound.questionIds, "a"),
    })).status,
    200,
  );

  // 首轮双方交完后：current = done，lastScore 已经等于本轮分数（不是 null）。
  const afterFirst = await request(a.token, "GET", "/api/love/space");
  assert.equal(afterFirst.data.space.quiz.current.status, "done");
  assert.equal(afterFirst.data.space.quiz.lastScore, 100);

  const secondStarted = await request(b.token, "POST", "/api/love/quiz");
  assert.equal(secondStarted.status, 200, JSON.stringify(secondStarted.data));
  const quiz = secondStarted.data.quiz;
  assert.equal(quiz.current.index, 2);
  assert.equal(quiz.current.status, "open");
  assert.deepEqual(quiz.current.questionIds, loveQuizQuestionIdsForRound(1));
  assert.notDeepEqual(quiz.current.questionIds, firstRound.questionIds);
  assert.equal(quiz.history.length, 1);
  assert.equal(quiz.history[0].id, firstRound.id);
  assert.equal(quiz.history[0].index, 1);
  assert.equal(quiz.history[0].score, 100);
  assert.equal(quiz.history[0].matched, 8);
  assert.equal(quiz.history[0].total, 8);
  assert.equal(quiz.history[0].tierTitle, "天造地设");
  assert.equal(quiz.history[0].finishedAt, clock);
  // 开新轮后 current 是 open，lastScore 回落到 history[0]，仍是 100。
  assert.equal(quiz.lastScore, 100);

  // 新轮次对双方都是「还没答」；上一轮的答案不会串进新轮。
  const mySpace = await request(a.token, "GET", "/api/love/space");
  assert.equal(mySpace.data.space.quiz.current.id, quiz.current.id);
  assert.equal(mySpace.data.space.quiz.current.mySubmitted, false);
  assert.deepEqual(mySpace.data.space.quiz.current.myAnswers, []);
});

test("10. 打卡：心情 / 城市 / 配文校验 + 当天 upsert 不新增记录 + 广播", async () => {
  clock = BASE_NOW;
  const a = await freshUser("打卡甲");
  const b = await freshUser("打卡乙");
  const relationship = await bindCouple(a, b);
  const wsB = await connect(b.token);
  try {
    // 参数校验（400，文案来自 shared/love.ts 的 LOVE_ERRORS）。
    const invalidCases: { body: unknown; error: string }[] = [
      { body: {}, error: LOVE_ERRORS.checkinMood },
      { body: { moodId: "nope" }, error: LOVE_ERRORS.checkinMood },
      { body: { moodId: 123 }, error: LOVE_ERRORS.checkinMood },
      {
        body: { moodId: "miss", note: "很".repeat(31) },
        error: `配文最多 30 个字`,
      },
      { body: { moodId: "miss", note: 123 }, error: "配文格式不正确" },
      { body: { moodId: "miss", city: "北京市" }, error: LOVE_ERRORS.checkinCity },
      { body: { moodId: "miss", city: 42 }, error: "城市格式不正确" },
    ];
    for (const invalid of invalidCases) {
      const response = await request(a.token, "POST", "/api/love/checkin", invalid.body);
      assert.equal(response.status, 400, JSON.stringify(invalid.body));
      assert.equal(response.data.error, invalid.error);
    }
    // 校验失败不落库。
    const emptyCount = app.db
      .prepare("SELECT COUNT(*) AS count FROM love_checkins WHERE binding_id = ?")
      .get(relationship.bindingId) as { count: number };
    assert.equal(Number(emptyCount.count), 0);

    // 甲打卡：配文去首尾空白并折叠空白；城市必须在 LOVE_CITIES 里。
    const event = waitFor(wsB, "love:updated");
    const first = await request(a.token, "POST", "/api/love/checkin", {
      moodId: "miss",
      note: "  今天   也想你  ",
      city: "北京",
    });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const summary = first.data.checkin;
    assert.equal(summary.day, loveDayKey(clock));
    assert.equal(summary.today.mine.moodId, "miss");
    assert.equal(summary.today.mine.moodEmoji, "🥰");
    assert.equal(summary.today.mine.moodLabel, "想你");
    assert.equal(summary.today.mine.note, "今天 也想你");
    assert.equal(summary.today.mine.city, "北京");
    assert.equal(summary.today.mine.createdAt, clock);
    assert.equal(summary.today.partner, null);
    assert.equal(summary.today.both, false);
    assert.equal(summary.myStreak, 1);
    assert.equal(summary.partnerStreak, 0);
    assert.equal(summary.togetherStreak, 0);
    assert.equal(summary.bothDays, 0);
    assert.deepEqual(summary.cities, { mine: "北京", partner: null });
    assert.equal(summary.distanceKm, null);
    assert.equal(summary.calendar.length, LOVE_CHECKIN_CALENDAR_DAYS);
    assert.equal(summary.calendar[LOVE_CHECKIN_CALENDAR_DAYS - 1].day, summary.day);
    assert.equal(summary.calendar[LOVE_CHECKIN_CALENDAR_DAYS - 1].mine.moodId, "miss");
    // 心情 id 全部来自 shared 契约。
    assert.ok(LOVE_CHECKIN_MOODS.some((mood) => mood.id === summary.today.mine.moodId));

    const checkinBroadcast = await event;
    assert.equal(checkinBroadcast.kind, "checkin");
    assert.equal(checkinBroadcast.actorId, a.id);
    assert.equal(checkinBroadcast.actorName, a.name);

    // 乙视角：能看到 TA 今天的打卡，但自己没打 → both=false。
    const partnerSpace = await request(b.token, "GET", "/api/love/space");
    assert.equal(partnerSpace.data.space.checkin.today.mine, null);
    assert.equal(partnerSpace.data.space.checkin.today.partner.moodId, "miss");
    assert.equal(partnerSpace.data.space.checkin.today.partner.city, "北京");
    assert.equal(partnerSpace.data.space.checkin.today.both, false);
    assert.equal(partnerSpace.data.space.checkin.myStreak, 0);
    assert.equal(partnerSpace.data.space.checkin.partnerStreak, 1);

    // 当天再改：走 UPDATE，不新增记录；created_at 保留、updated_at 变新。
    clock = BASE_NOW + 5 * 60_000;
    const updateEvent = waitFor(wsB, "love:updated");
    const second = await request(a.token, "POST", "/api/love/checkin", {
      moodId: "happy",
      note: "改一下",
      city: "上海",
    });
    assert.equal(second.status, 200);
    const updated = second.data.checkin;
    assert.equal(updated.today.mine.moodId, "happy");
    assert.equal(updated.today.mine.note, "改一下");
    assert.equal(updated.today.mine.city, "上海");
    assert.equal(updated.today.mine.createdAt, BASE_NOW);
    assert.equal(updated.today.mine.updatedAt, clock);
    assert.equal(updated.myStreak, 1);
    const updateBroadcast = await updateEvent;
    assert.equal(updateBroadcast.kind, "checkin");
    const rows = app.db
      .prepare(
        `SELECT COUNT(*) AS count, MIN(created_at) AS created_at
         FROM love_checkins WHERE binding_id = ? AND user_id = ?`,
      )
      .get(relationship.bindingId, a.id) as { count: number; created_at: number };
    assert.equal(Number(rows.count), 1);
    assert.equal(Number(rows.created_at), BASE_NOW);
  } finally {
    closeSockets(wsB);
  }
});

test("11. 打卡：30 天日历 / 三种连续天数 / 跨天追加 / 北京↔上海距离", async () => {
  clock = BASE_NOW;
  const a = await freshUser("坚持甲");
  const b = await freshUser("坚持乙");
  const relationship = await bindCouple(a, b);
  const today = loveDayKey(clock);
  const days = loveRecentDays(today, LOVE_CHECKIN_CALENDAR_DAYS);
  const yesterday = days[days.length - 2];
  const twoDaysAgo = days[days.length - 3];
  const threeDaysAgo = days[days.length - 4];
  assert.equal(previousLoveDay(today), yesterday);
  // 双方都打过：昨天、前天；甲多打一天大前天。
  seedCheckins(relationship.bindingId, [
    { userId: a.id, day: yesterday },
    { userId: b.id, day: yesterday },
    { userId: a.id, day: twoDaysAgo },
    { userId: b.id, day: twoDaysAgo },
    { userId: a.id, day: threeDaysAgo },
  ]);

  // 今天两人分别打卡：北京 / 上海。
  const first = await request(a.token, "POST", "/api/love/checkin", {
    moodId: "miss",
    city: "北京",
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.checkin.myStreak, 4);
  assert.equal(first.data.checkin.partnerStreak, 2);
  const second = await request(b.token, "POST", "/api/love/checkin", {
    moodId: "happy",
    city: "上海",
  });
  assert.equal(second.status, 200);
  const summary = second.data.checkin;

  // 连续天数：甲 4（今天 + 3 天前起连续 3 天）、乙 3、一起 3。
  assert.equal(summary.myStreak, 3);
  assert.equal(summary.partnerStreak, 4);
  assert.equal(summary.togetherStreak, 3);
  assert.equal(summary.bothDays, 3);
  assert.deepEqual(summary.cities, { mine: "上海", partner: "北京" });
  // 北京 ↔ 上海直线距离 = 1067 公里（spec §8.1）。
  assert.equal(summary.distanceKm, 1067);

  // 30 天日历旧 → 新、最后一项是今天；双方都打卡的格子 both=true。
  assert.equal(summary.calendar.length, LOVE_CHECKIN_CALENDAR_DAYS);
  assert.equal(summary.calendar[summary.calendar.length - 1].day, today);
  const byDay = new Map<string, any>(
    (summary.calendar as any[]).map(
      (entry: any) => [entry.day, entry] as [string, any],
    ),
  );
  assert.equal(byDay.get(today)?.both, true);
  assert.equal(byDay.get(yesterday)?.both, true);
  assert.equal(byDay.get(twoDaysAgo)?.both, true);
  const mineOnly = byDay.get(threeDaysAgo) as any;
  assert.equal(mineOnly.both, false);
  assert.equal(mineOnly.mine, null); // 乙视角：大前天自己没打
  assert.equal(mineOnly.partner.moodId, "miss"); // 大前天只有甲打了

  // 跨天追加：直接调用模块函数并把时间拨到明天（HTTP 只能打「今天」）。
  const tomorrow = loveDayKey(BASE_NOW + DAY);
  const tomorrowSummary = saveLoveCheckin(
    app.db,
    a.id,
    { moodId: "sleepy" },
    null,
    BASE_NOW + DAY,
  );
  assert.equal(tomorrowSummary.day, tomorrow);
  assert.equal(tomorrowSummary.myStreak, 5);
  assert.equal(tomorrowSummary.partnerStreak, 3);
  assert.equal(tomorrowSummary.togetherStreak, 3);
  // 明天的记录没填城市：距离仍然回退到最近一次填过的「北京」。
  assert.equal(tomorrowSummary.cities.mine, "北京");
  assert.equal(tomorrowSummary.distanceKm, 1067);
  const aRows = app.db
    .prepare(
      "SELECT COUNT(*) AS count FROM love_checkins WHERE binding_id = ? AND user_id = ?",
    )
    .get(relationship.bindingId, a.id) as { count: number };
  assert.equal(Number(aRows.count), 5); // 今天 + 昨天 + 前天 + 大前天 + 明天

  // 页头数字来自同一份摘要：注入时钟到明天，space 的打卡摘要跟着跨天。
  const space = getLoveSpace(app.db, a.id, BASE_NOW + DAY);
  assert.ok(space.checkin);
  assert.ok(space.checkin.today.mine);
  assert.equal(space.checkin.today.mine.moodId, "sleepy");
  assert.equal(space.checkin.myStreak, 5);
});

test("12. 隔离：另一对情侣看不到；解绑后锁定且历史数据保留", async () => {
  clock = BASE_NOW;
  const a = await freshUser("隔离甲");
  const b = await freshUser("隔离乙");
  const c = await freshUser("隔离丙");
  const d = await freshUser("隔离丁");
  const relationship = await bindCouple(a, b);
  await bindCouple(c, d);

  // 丙开始一轮：轮次 id 只属于丙/丁的 binding。
  const cQuiz = await request(c.token, "POST", "/api/love/quiz");
  assert.equal(cQuiz.status, 200);
  const cRoundId = cQuiz.data.quiz.current.id;
  assert.ok(cRoundId.length > 0);

  // 甲拿丙的轮次 id 提交：按「找不到这一轮」处理，不跨关系泄露。
  const crossSubmit = await request(
    a.token,
    "POST",
    `/api/love/quiz/${encodeURIComponent(cRoundId)}/answers`,
    { answers: [] },
  );
  assert.equal(crossSubmit.status, 404);
  assert.equal(crossSubmit.data.error, LOVE_ERRORS.quizNotFound);

  // 甲的 space 看不到丙/丁的任何默契测试 / 打卡数据。
  await request(a.token, "POST", "/api/love/checkin", {
    moodId: "miss",
    city: "北京",
  });
  const aSpace = await request(a.token, "GET", "/api/love/space");
  assert.equal(aSpace.data.space.available, true);
  assert.equal(aSpace.data.space.quiz.current, null);
  assert.equal(aSpace.data.space.checkin.today.mine.city, "北京");
  const cSpace = await request(c.token, "GET", "/api/love/space");
  assert.equal(cSpace.data.space.quiz.current.id, cRoundId);
  assert.equal(cSpace.data.space.checkin.today.mine, null);
  assert.equal(cSpace.data.space.checkin.today.partner, null);

  // 甲自己开一轮、然后解绑：space 锁定，写接口 409，但历史数据保留在库里。
  const aQuiz = await request(a.token, "POST", "/api/love/quiz");
  assert.equal(aQuiz.status, 200);
  const aRoundId = aQuiz.data.quiz.current.id;
  const unbind = await request(a.token, "POST", "/api/relationships/unbind", {
    mode: "couple",
  });
  assert.equal(unbind.status, 200);

  for (const account of [a, b]) {
    const locked = await request(account.token, "GET", "/api/love/space");
    assert.equal(locked.status, 200);
    assert.equal(locked.data.space.available, false);
    assert.equal(locked.data.space.info, null);
    const report = await request(account.token, "GET", "/api/love/report");
    assert.equal(report.status, 409);
    assert.equal(report.data.error, LOVE_SPACE_REQUIRED_ERROR);
  }
  const submitAfterUnbind = await request(
    a.token,
    "POST",
    `/api/love/quiz/${encodeURIComponent(aRoundId)}/answers`,
    { answers: [] },
  );
  assert.equal(submitAfterUnbind.status, 409);
  assert.equal(submitAfterUnbind.data.error, LOVE_SPACE_REQUIRED_ERROR);

  // 数据按 binding 保留（页面不可达，但不会删库）。
  const quizRows = app.db
    .prepare(
      "SELECT COUNT(*) AS count FROM love_quiz_rounds WHERE binding_id = ?",
    )
    .get(relationship.bindingId) as { count: number };
  assert.equal(Number(quizRows.count), 1);
  const checkinRows = app.db
    .prepare("SELECT COUNT(*) AS count FROM love_checkins WHERE binding_id = ?")
    .get(relationship.bindingId) as { count: number };
  assert.equal(Number(checkinRows.count), 1);
  // 丙/丁不受影响。
  const cSpaceAfter = await request(c.token, "GET", "/api/love/space");
  assert.equal(cSpaceAfter.data.space.available, true);
});

test("13. 老库迁移：没有三张新表的老库打开后自动建表且老数据不丢", async () => {
  const legacyPath = path.join(tmp, "legacy-love.db");
  const boundAt = Date.parse("2025-05-20T20:00:00+08:00");

  // 先按当前 schema 建库（会自动带上三张 love 表），再降级成「恋爱空间之前」的老库。
  const modern = openDb(legacyPath);
  modern
    .prepare(
      `INSERT INTO users (id, phone, name, avatar_color, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run("u_love_legacy_a", "19999991021", "老恋甲", "#112233", "", boundAt);
  modern
    .prepare(
      `INSERT INTO users (id, phone, name, avatar_color, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run("u_love_legacy_b", "19999991022", "老恋乙", "#445566", "", boundAt);
  modern
    .prepare(
      `INSERT INTO couple_bindings
         (id, user_low, user_high, status, mode, initiated_by, created_at, bound_at)
       VALUES ('b_love_legacy', 'u_love_legacy_a', 'u_love_legacy_b',
               'active', 'couple', 'u_love_legacy_a', ?, ?)`,
    )
    .run(boundAt, boundAt);
  modern.exec("DROP TABLE love_quiz_answers;");
  modern.exec("DROP TABLE love_quiz_rounds;");
  modern.exec("DROP TABLE love_checkins;");
  modern.close();

  // 真正要验证的：拿老库直接 openDb，自动建表。
  const db = openDb(legacyPath);
  try {
    const tables = new Set(
      (db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[]).map((row) => row.name),
    );
    for (const table of [
      "love_quiz_rounds",
      "love_quiz_answers",
      "love_checkins",
    ]) {
      assert.ok(tables.has(table), `missing table ${table}`);
    }
    // 老数据不丢：用户 + 绑定仍在，恋爱空间能正常读到关系摘要。
    const legacyUsers = db
      .prepare(
        `SELECT COUNT(*) AS count FROM users
         WHERE id IN ('u_love_legacy_a', 'u_love_legacy_b')`,
      )
      .get() as { count: number };
    assert.equal(Number(legacyUsers.count), 2);
    const space = getLoveSpace(db, "u_love_legacy_a", BASE_NOW);
    assert.equal(space.available, true);
    assert.equal(space.info?.partner.id, "u_love_legacy_b");
    assert.equal(space.info?.bindingId, "b_love_legacy");
    // 迁移后功能可用：打卡写入 / 读回。
    const summary = saveLoveCheckin(
      db,
      "u_love_legacy_a",
      { moodId: "miss", city: "北京" },
      null,
      BASE_NOW,
    );
    assert.ok(summary.today.mine);
    assert.equal(summary.today.mine.moodId, "miss");
    const rows = db
      .prepare("SELECT COUNT(*) AS count FROM love_checkins")
      .get() as { count: number };
    assert.equal(Number(rows.count), 1);
  } finally {
    db.close();
  }
});
