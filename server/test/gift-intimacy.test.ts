/**
 * 好友礼物 + 亲密度服务端单测（契约 dsh-scratchpad/gift-intimacy-contract.md §6.1）。
 *
 * 覆盖 9 组用例：
 *  1. 送礼成功：201、余额 −price、coin_transactions（reason=gift_send / ref 唯一）、
 *     gifts 落库、gift_intimacy.total、gift_intimacy_daily 当天、礼物消息 type="gift"
 *     且 content 可被 parseGiftMessageContent 解析（total / level 正确）；
 *  2. 双向累计：A→B 与 B→A 同一个 pair_key、total 相加，summary 两个方向一致；
 *  3. 校验错误：§3.3 表格 1–10 的顺序 / 状态码 / 文案逐条；失败时余额、gifts、
 *     亲密度、消息数都不变（事务回滚，含 402 时连新手礼账户也不该留下）；
 *  4. 每日上限：remaining 不足两条文案都覆盖；跨天（传 now + 24h）可继续；
 *     INTIMACY_MAX_TOTAL 封顶；
 *  5. 等级换算：20 → Lv.2、60 → Lv.3、1200 → Lv.7（纯函数 + 送礼后快照）；
 *  6. 好友口径：非好友 / AI 账号 / 自己 / 拉黑（两个方向）逐个拒绝；
 *  7. summary / friend detail：好友排序（total 降序）、direction、recent / detail
 *     条数上限、非好友看 detail 400、无好友 summary 正常空列表；
 *  8. 实时：送礼人收到 coins:updated（gift_send / delta=−price）与 intimacy:updated；
 *     收礼人收到 message:new（type=gift）与 intimacy:updated（total 正确），且不加币；
 *  9. 限流：一分钟内超过 GIFT_SEND_PER_MINUTE 次 → 429。
 *
 * 测试用 .data/gift-backend-*.db 临时库 + 8829 端口（可用 GIFT_TEST_PORT 覆盖，
 * 被占用时回退随机端口），不碰 .data/dev.db 和 8787/8788。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { AppError } from "../src/errors.ts";
import { createApp } from "../src/http.ts";
import {
  getGiftFriendDetail,
  getGiftSummary,
  giftFriendSnapshot,
  sendGift,
} from "../src/db.ts";
import { AI_ASSISTANT_USER_ID } from "../../shared/aiUser.ts";
import { COIN_NEW_USER_GIFT } from "../../shared/coins.ts";
import {
  GIFT_DAILY_CAP,
  GIFT_HISTORY_PAGE_SIZE,
  GIFT_RECENT_MAX,
  GIFT_SEND_PER_MINUTE,
  INTIMACY_MAX_TOTAL,
  giftDayKey,
  giftPairKey,
  intimacyStatus,
  parseGiftMessageContent,
  validateGiftNote,
} from "../../shared/gifts.ts";

const TEST_PASSWORD = "test-pass-123";
const GIFT_TEST_PORT = Number(process.env.GIFT_TEST_PORT ?? 8829);

const workspaceRoot = path.resolve(import.meta.dirname, "../..");
const tmpDir = path.join(workspaceRoot, ".data");
mkdirSync(tmpDir, { recursive: true });
const TEST_DB = path.join(tmpDir, `gift-backend-${process.pid}-${Date.now()}.db`);

type Account = {
  token: string;
  user: { id: string; name: string; phone: string };
};

let app: ReturnType<typeof createApp>;
let base = "";
let userSeq = 0;
let adminCache: Account | null = null;
const openSockets: TestSocket[] = [];

type TestSocket = {
  ws: WebSocket;
  next: (
    type: string,
    predicate?: (event: any) => boolean,
    timeout?: number,
  ) => Promise<any>;
  buffered: () => any[];
  close: () => void;
};

/* -------------------------------------------------------------------------- */
/* 基础工具                                                                    */
/* -------------------------------------------------------------------------- */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function api(
  token: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let parsed: any = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw;
    }
  }
  return { status: response.status, body: parsed };
}

/** 注册一个全新账号（每个用例用全新账号，避免每日上限 / 亲密度互相污染）。 */
async function registerFresh(name: string): Promise<Account> {
  userSeq += 1;
  const phone = `137${String(10_000_000 + userSeq).padStart(8, "0")}`;
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  const payload: any = await response.json();
  assert.equal(
    response.status,
    200,
    `注册失败：${JSON.stringify(payload)}`,
  );
  return payload as Account;
}

/** 演示环境验证码登录（种子账号 u_lin / u_su / u_admin 用）。 */
async function loginCode(phone: string): Promise<Account> {
  const response = await api("", "POST", "/api/auth/login", {
    phone,
    code: "123456",
  });
  assert.equal(
    response.status,
    200,
    `验证码登录失败（${phone}）：${JSON.stringify(response.body)}`,
  );
  return response.body as Account;
}

/** 种子库自带的审核员 u_admin：充值时用它（系统发放，不扣自己余额）。 */
async function adminAccount(): Promise<Account> {
  if (adminCache) return adminCache;
  adminCache = await loginCode("13800000004");
  return adminCache;
}

/** 审核员送币充值（收币人懒创建账户，带 50 新手礼）。 */
async function topUp(
  admin: Account,
  userId: string,
  amount: number,
): Promise<void> {
  const response = await api(admin.token, "POST", "/api/admin/coins/gifts", {
    toUserId: userId,
    amount,
  });
  assert.equal(
    response.status,
    201,
    `充值失败：${JSON.stringify(response.body)}`,
  );
}

/** 直接建一条单聊会话（好友 = 有 direct 会话；测试库里不跑加好友流程）。 */
function befriend(aId: string, bId: string): string {
  const conversationId = `c_gift_test_${randomUUID()}`;
  const now = Date.now();
  app.db
    .prepare("INSERT INTO conversations (id, direct_key, created_at) VALUES (?, ?, ?)")
    .run(conversationId, giftPairKey(aId, bId), now);
  for (const userId of [aId, bId]) {
    app.db
      .prepare(
        `INSERT INTO conversation_members
         (conversation_id, user_id, last_read_seq, role, joined_at)
         VALUES (?, ?, 0, 'member', ?)`,
      )
      .run(conversationId, userId, now);
  }
  return conversationId;
}

async function makeFriendPair(
  label = "礼物测试",
): Promise<{
  a: Account;
  b: Account;
  conversationId: string;
  pairKey: string;
}> {
  const a = await registerFresh(`${label}甲`);
  const b = await registerFresh(`${label}乙`);
  const conversationId = befriend(a.user.id, b.user.id);
  return { a, b, conversationId, pairKey: giftPairKey(a.user.id, b.user.id) };
}

function countRows(sql: string, ...params: any[]): number {
  const row = app.db.prepare(sql).get(...params) as any;
  return Number(row?.n ?? 0);
}

function readAccount(userId: string): any | null {
  return (
    (app.db.prepare("SELECT * FROM coin_accounts WHERE user_id = ?").get(userId) as any) ??
    null
  );
}

function readIntimacyRow(pairKey: string): any | null {
  return (
    (app.db
      .prepare("SELECT * FROM gift_intimacy WHERE pair_key = ?")
      .get(pairKey) as any) ?? null
  );
}

function readDailyRows(pairKey: string): any[] {
  return app.db
    .prepare("SELECT * FROM gift_intimacy_daily WHERE pair_key = ?")
    .all(pairKey) as any[];
}

/** 一次失败请求前后逐项对比的状态快照（证明事务回滚 / 校验前拦截）。 */
function giftState(
  pairKey: string,
  conversationId: string,
  userIds: string[],
): {
  gifts: number;
  intimacy: number;
  daily: number;
  messages: number;
  balances: Array<number | null>;
  accounts: boolean[];
  transactions: number[];
} {
  return {
    gifts: countRows("SELECT COUNT(*) AS n FROM gifts WHERE pair_key = ?", pairKey),
    intimacy: Number(readIntimacyRow(pairKey)?.total ?? 0),
    daily: readDailyRows(pairKey).reduce(
      (sum, row) => sum + Number(row.gained ?? 0),
      0,
    ),
    messages: countRows(
      "SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?",
      conversationId,
    ),
    balances: userIds.map((userId) => readAccount(userId)?.balance ?? null),
    accounts: userIds.map((userId) => Boolean(readAccount(userId))),
    transactions: userIds.map((userId) =>
      countRows(
        "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?",
        userId,
      ),
    ),
  };
}

function expectAppError(fn: () => unknown, status: number, message: string): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof AppError, `应抛 AppError，实际：${String(error)}`);
    assert.equal(error.status, status, `状态码不对：${error.message}`);
    assert.equal(error.message, message);
    return true;
  });
}

function giftSend(
  token: string,
  body: unknown,
): Promise<{ status: number; body: any }> {
  return api(token, "POST", "/api/gifts/send", body);
}

async function giftSummary(token: string): Promise<any> {
  const response = await api(token, "GET", "/api/gifts/summary");
  assert.equal(response.status, 200);
  return response.body;
}

async function giftDetail(token: string, userId: string): Promise<any> {
  return api(token, "GET", `/api/gifts/friends/${encodeURIComponent(userId)}`);
}

/* -------------------------------------------------------------------------- */
/* WebSocket 测试工具                                                          */
/* -------------------------------------------------------------------------- */

function createSocket(token: string): TestSocket {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${token}`);
  const buffer: any[] = [];
  const waiters: Array<{
    type: string;
    predicate?: (event: any) => boolean;
    resolve: (event: any) => void;
    timer: NodeJS.Timeout;
  }> = [];

  ws.on("message", (raw) => {
    let event: any;
    try {
      event = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const index = waiters.findIndex(
      (waiter) =>
        waiter.type === event.type &&
        (!waiter.predicate || waiter.predicate(event)),
    );
    if (index >= 0) {
      const [waiter] = waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(event);
      return;
    }
    buffer.push(event);
  });

  const next = (
    type: string,
    predicate?: (event: any) => boolean,
    timeout = 5000,
  ): Promise<any> => {
    const index = buffer.findIndex(
      (event) => event.type === type && (!predicate || predicate(event)),
    );
    if (index >= 0) {
      const [event] = buffer.splice(index, 1);
      return Promise.resolve(event);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const position = waiters.findIndex((waiter) => waiter.timer === timer);
        if (position >= 0) waiters.splice(position, 1);
        reject(new Error(`等待 ${type} 超时`));
      }, timeout);
      waiters.push({ type, predicate, resolve, timer });
    });
  };

  return {
    ws,
    next,
    buffered: () => buffer.slice(),
    close: () => {
      try {
        ws.close();
      } catch {
        // 关闭失败不影响用例结论
      }
    },
  };
}

async function openSocket(token: string): Promise<TestSocket> {
  const socket = createSocket(token);
  openSockets.push(socket);
  await socket.next("ready");
  return socket;
}

function listen(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      app.server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      app.server.off("error", onError);
      resolve();
    };
    app.server.once("error", onError);
    app.server.once("listening", onListening);
    app.server.listen(port, "127.0.0.1");
  });
}

/* -------------------------------------------------------------------------- */
/* 生命周期                                                                    */
/* -------------------------------------------------------------------------- */

test.before(async () => {
  app = createApp({ dbPath: TEST_DB });
  try {
    await listen(GIFT_TEST_PORT);
  } catch {
    // 端口被占用时回退随机端口。
    await listen(0);
  }
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.afterEach(() => {
  for (const socket of openSockets.splice(0)) socket.close();
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(TEST_DB + suffix, { force: true });
  }
});

/* -------------------------------------------------------------------------- */
/* 1. 送礼成功 + 审计 + 明细 + 礼物消息                                          */
/* -------------------------------------------------------------------------- */

test("送礼成功：201、扣币、gifts / 亲密度 / 当日累计 / 礼物消息齐备且 content 可解析", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair();
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300); // 50 新手礼 + 300 = 350

  const before = await giftSummary(a.token);
  assert.equal(before.balance, 350);
  assert.equal(before.coinName, "泡泡币");
  assert.equal(before.dailyCap, GIFT_DAILY_CAP);

  const sent = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "rose",
    note: "今天也想你",
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const result = sent.body;

  // 返回的礼物记录：direction 固定 sent，价格 / 亲密度来自服务端礼物目录。
  assert.equal(result.gift.direction, "sent");
  assert.match(result.gift.id, /^gift_/);
  assert.equal(result.gift.giftId, "rose");
  assert.equal(result.gift.giftName, "玫瑰");
  assert.equal(result.gift.emoji, "🌹");
  assert.equal(result.gift.price, 50);
  assert.equal(result.gift.intimacy, 10);
  assert.equal(result.gift.note, "今天也想你");
  assert.equal(result.gift.fromUserId, a.user.id);
  assert.equal(result.gift.fromName, a.user.name);
  assert.equal(result.gift.toUserId, b.user.id);
  assert.equal(result.gift.toName, b.user.name);

  // 余额扣掉 price。
  assert.equal(result.balance, 300);
  assert.equal(result.coinName, "泡泡币");

  // 亲密度快照。
  assert.equal(result.intimacy.total, 10);
  assert.equal(result.intimacy.level, 1);
  assert.equal(result.intimacy.levelName, "初识");
  assert.equal(result.intimacy.levelIcon, "🌱");
  assert.equal(result.intimacy.nextLevelAt, 20);
  assert.equal(result.intimacy.todayGained, 10);
  assert.equal(result.intimacy.todayRemaining, GIFT_DAILY_CAP - 10);
  assert.equal(result.intimacy.dailyCap, GIFT_DAILY_CAP);
  assert.equal(result.intimacy.userId, b.user.id);
  assert.equal(result.intimacy.name, b.user.name);

  // 礼物消息：type=gift、sender=送礼人、写进同一条单聊，content 可被 parseGiftMessageContent 解析。
  assert.match(result.message.id, /^m_/);
  assert.equal(result.message.type, "gift");
  assert.equal(result.message.senderId, a.user.id);
  assert.equal(result.message.conversationId, conversationId);
  assert.equal(result.message.seq, 1);
  const content = parseGiftMessageContent(result.message.content);
  assert.ok(content, "礼物消息 content 应该能被 parseGiftMessageContent 解析");
  assert.equal(content.giftId, "rose");
  assert.equal(content.giftName, "玫瑰");
  assert.equal(content.emoji, "🌹");
  assert.equal(content.price, 50);
  assert.equal(content.intimacy, 10);
  assert.equal(content.note, "今天也想你");
  assert.equal(content.total, 10);
  assert.equal(content.level, 1);
  assert.equal(content.levelName, "初识");
  assert.equal(content.levelIcon, "🌱");

  // messages 表里的行。
  const messageRow = app.db
    .prepare("SELECT * FROM messages WHERE id = ?")
    .get(result.message.id) as any;
  assert.ok(messageRow, "messages 缺少礼物消息行");
  assert.equal(messageRow.type, "gift");
  assert.equal(messageRow.sender_id, a.user.id);
  assert.equal(messageRow.conversation_id, conversationId);
  assert.equal(messageRow.content, result.message.content);

  // gifts 表里的行。
  const giftRow = app.db
    .prepare("SELECT * FROM gifts WHERE id = ?")
    .get(result.gift.id) as any;
  assert.ok(giftRow, "gifts 缺少礼物记录");
  assert.equal(giftRow.pair_key, pairKey);
  assert.equal(giftRow.from_user_id, a.user.id);
  assert.equal(giftRow.to_user_id, b.user.id);
  assert.equal(giftRow.gift_id, "rose");
  assert.equal(giftRow.price, 50);
  assert.equal(giftRow.intimacy, 10);
  assert.equal(giftRow.note, "今天也想你");
  assert.equal(giftRow.conversation_id, conversationId);
  assert.equal(giftRow.message_id, result.message.id);
  assert.equal(giftRow.created_at, result.gift.createdAt);

  // 扣币流水：reason=gift_send、ref 指向礼物 id、detail 带礼物名和收礼人展示名。
  const transactions = app.db
    .prepare(
      "SELECT * FROM coin_transactions WHERE user_id = ? AND reason = 'gift_send'",
    )
    .all(a.user.id) as any[];
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0].amount, -50);
  assert.equal(transactions[0].balance_after, 300);
  assert.equal(transactions[0].detail, `送出礼物「玫瑰」给 ${b.user.name}`);
  assert.equal(transactions[0].ref, `gift:${result.gift.id}`);
  // 唯一引用索引：同一个 ref 不可能出现第二笔。
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ? AND ref = ?",
      a.user.id,
      `gift:${result.gift.id}`,
    ),
    1,
  );
  const accountRow = readAccount(a.user.id);
  assert.equal(accountRow.balance, 300);
  assert.equal(accountRow.lifetime_spent, 50);
  // 送礼不占每日任务 / 今日赚币上限。
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_daily WHERE user_id = ? AND reason = 'gift_send'",
      a.user.id,
    ),
    0,
  );

  // 亲密度表：一对好友一行，双向 key，total = intimacy。
  const intimacyRow = readIntimacyRow(pairKey);
  assert.ok(intimacyRow);
  assert.equal(Number(intimacyRow.total), 10);
  const [low, high] = [a.user.id, b.user.id].sort();
  assert.equal(intimacyRow.user_a, low);
  assert.equal(intimacyRow.user_b, high);

  // 当日累计：gained = intimacy（跨天由 giftDayKey 决定）。
  const dailyRows = readDailyRows(pairKey);
  assert.equal(dailyRows.length, 1);
  assert.equal(Number(dailyRows[0].gained), 10);
  assert.equal(dailyRows[0].day, giftDayKey());

  // 收礼人：不加币、不写流水、不建账户。
  assert.equal(readAccount(b.user.id), null);
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?",
      b.user.id,
    ),
    0,
  );

  // 送礼人 summary：余额 / 收送计数 / 好友亲密度 / 最近礼物。
  const summary = await giftSummary(a.token);
  assert.equal(summary.balance, 300);
  assert.equal(summary.sentCount, 1);
  assert.equal(summary.receivedCount, 0);
  assert.equal(summary.friends.length, 1);
  assert.equal(summary.friends[0].userId, b.user.id);
  assert.equal(summary.friends[0].total, 10);
  assert.equal(summary.recent.length, 1);
  assert.equal(summary.recent[0].id, result.gift.id);
  assert.equal(summary.recent[0].direction, "sent");

  // 收礼人 summary：收到 1 件；礼物面板和金币中心同口径，首次打开会懒创建账户
  // 并发 50 新手礼（送礼本身仍然不给收礼人加币）。
  const receiverSummary = await giftSummary(b.token);
  assert.equal(receiverSummary.balance, COIN_NEW_USER_GIFT);
  assert.equal(receiverSummary.sentCount, 0);
  assert.equal(receiverSummary.receivedCount, 1);
  assert.equal(receiverSummary.friends.length, 1);
  assert.equal(receiverSummary.friends[0].total, 10);
  assert.equal(receiverSummary.recent[0].direction, "received");
  assert.equal(receiverSummary.recent[0].fromName, a.user.name);
  // 懒创建的账户只有新手礼那一笔流水，礼物本身没有给收礼人加币。
  assert.equal(readAccount(b.user.id).balance, COIN_NEW_USER_GIFT);
  const receiverTransactions = app.db
    .prepare("SELECT * FROM coin_transactions WHERE user_id = ?")
    .all(b.user.id) as any[];
  assert.equal(receiverTransactions.length, 1);
  assert.equal(receiverTransactions[0].reason, "new_user_gift");

  // friend detail：亲密度 + 双向合并的历史。
  const detail = await giftDetail(a.token, b.user.id);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.friend.total, 10);
  assert.equal(detail.body.records.length, 1);
  assert.equal(detail.body.records[0].direction, "sent");

  // 消息搜索摘要：礼物消息按 [礼物] 处理，不把 JSON 当摘要。
  const search = await api(
    a.token,
    "GET",
    `/api/search/messages?q=${encodeURIComponent("玫瑰")}`,
  );
  assert.equal(search.status, 200);
  const hit = search.body.hits.find(
    (item: any) => item.message.id === result.message.id,
  );
  assert.ok(hit, "搜索应该能命中礼物消息");
  assert.equal(hit.snippet, "[礼物]");
  assert.equal(hit.message.type, "gift");
});

/* -------------------------------------------------------------------------- */
/* 2. 双向累计（种子账号 u_lin ↔ u_su）                                          */
/* -------------------------------------------------------------------------- */

test("双向累计：B 回送 A 同一个 pair_key、total 相加，双方 summary 一致", async () => {
  const lin = await loginCode("13800000001");
  const su = await loginCode("13800000002");
  const admin = await adminAccount();
  await topUp(admin, lin.user.id, 300); // 350
  await topUp(admin, su.user.id, 100); // 150
  const pairKey = giftPairKey(lin.user.id, su.user.id);

  const forward = await giftSend(lin.token, {
    toUserId: su.user.id,
    giftId: "rose",
    note: "晚晚",
  });
  assert.equal(forward.status, 201);
  assert.equal(forward.body.intimacy.total, 10);

  // B 回送 A：同一个累计数继续加（candy +4），空白备注按无备注处理。
  const back = await giftSend(su.token, {
    toUserId: lin.user.id,
    giftId: "candy",
    note: "   ",
  });
  assert.equal(back.status, 201, JSON.stringify(back.body));
  assert.equal(back.body.intimacy.total, 14);
  assert.equal(back.body.gift.note, "");
  assert.equal(back.body.gift.direction, "sent");
  assert.equal(back.body.balance, 130);

  // 两条礼物记录同一个 pair_key，但方向相反。
  const rows = app.db
    .prepare("SELECT * FROM gifts WHERE pair_key = ? ORDER BY created_at ASC")
    .all(pairKey) as any[];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].from_user_id, lin.user.id);
  assert.equal(rows[1].from_user_id, su.user.id);
  assert.equal(rows[0].pair_key, rows[1].pair_key);

  // 一对好友只有一行 gift_intimacy。
  assert.equal(
    countRows("SELECT COUNT(*) AS n FROM gift_intimacy WHERE pair_key = ?", pairKey),
    1,
  );
  assert.equal(Number(readIntimacyRow(pairKey)?.total), 14);
  assert.equal(
    readDailyRows(pairKey).reduce((sum, row) => sum + Number(row.gained), 0),
    14,
  );

  // 双方 summary 看到同一个累计值。
  const linSummary = await giftSummary(lin.token);
  const suSummary = await giftSummary(su.token);
  assert.equal(
    linSummary.friends.find((friend: any) => friend.userId === su.user.id).total,
    14,
  );
  assert.equal(
    suSummary.friends.find((friend: any) => friend.userId === lin.user.id).total,
    14,
  );

  // 送礼人视角 sent / 收礼人视角 received，条数一致。
  const linRecent = linSummary.recent.filter(
    (record: any) => record.giftId === "rose" || record.giftId === "candy",
  );
  assert.equal(linRecent.length, 2);
  const linRose = linRecent.find((record: any) => record.giftId === "rose");
  const linCandy = linRecent.find((record: any) => record.giftId === "candy");
  assert.equal(linRose.direction, "sent");
  assert.equal(linCandy.direction, "received");

  const suDetail = await giftDetail(su.token, lin.user.id);
  assert.equal(suDetail.status, 200);
  assert.equal(suDetail.body.friend.total, 14);
  assert.equal(suDetail.body.records.length, 2);
  assert.deepEqual(
    suDetail.body.records.map((record: any) => record.direction),
    ["sent", "received"],
  );
  assert.equal(suDetail.body.records[0].giftId, "candy");
  assert.equal(suDetail.body.records[1].giftId, "rose");
});

/* -------------------------------------------------------------------------- */
/* 3. 校验错误：顺序 / 状态码 / 文案 + 事务回滚                                  */
/* -------------------------------------------------------------------------- */

test("校验错误：§3.3 表格逐条（顺序 / 状态码 / 文案），失败不改变任何状态", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("校验");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300); // 350
  const stranger = await registerFresh("校验路人");
  const userIds = [a.user.id, b.user.id];

  const assertRejected = async (
    label: string,
    body: unknown,
    status: number,
    message: string,
  ) => {
    const before = giftState(pairKey, conversationId, userIds);
    const response = await giftSend(a.token, body);
    assert.equal(response.status, status, `${label}：状态码不对`);
    assert.equal(response.body.error, message, `${label}：错误文案不对`);
    assert.deepEqual(
      giftState(pairKey, conversationId, userIds),
      before,
      `${label}：失败请求不应该改变余额 / 礼物 / 亲密度 / 消息`,
    );
  };

  // 1. 收礼人必填（空串 / 空白 / 非字符串）。
  await assertRejected("缺 toUserId", { giftId: "rose" }, 400, "请选择要送礼物的好友");
  await assertRejected(
    "空白 toUserId",
    { toUserId: "   ", giftId: "rose" },
    400,
    "请选择要送礼物的好友",
  );
  await assertRejected(
    "非字符串 toUserId",
    { toUserId: 123, giftId: "rose" },
    400,
    "请选择要送礼物的好友",
  );

  // 2. 礼物必须存在（在「自己 / 用户存在」之前判断）。
  await assertRejected("缺 giftId", { toUserId: b.user.id }, 400, "这个礼物不存在");
  await assertRejected(
    "不存在的 giftId",
    { toUserId: b.user.id, giftId: "not_a_gift" },
    400,
    "这个礼物不存在",
  );
  await assertRejected(
    "礼物校验先于「不能送自己」",
    { toUserId: a.user.id, giftId: "not_a_gift" },
    400,
    "这个礼物不存在",
  );

  // 3. 不能给自己送。
  await assertRejected(
    "送给自己",
    { toUserId: a.user.id, giftId: "rose" },
    400,
    "不能给自己送礼物",
  );

  // 4. 目标用户必须存在。
  await assertRejected(
    "用户不存在",
    { toUserId: "u_not_exist_gift", giftId: "rose" },
    404,
    "用户不存在",
  );

  // 5. AI 系统账号（在「是不是好友」之前判断：AI 根本没有和普通用户的单聊）。
  await assertRejected(
    "给 AI 助手送礼",
    { toUserId: AI_ASSISTANT_USER_ID, giftId: "rose" },
    400,
    "不能给 AI 助手送礼物",
  );

  // 6. 非好友。
  await assertRejected(
    "非好友",
    { toUserId: stranger.user.id, giftId: "rose" },
    400,
    "只能给好友送礼物",
  );

  // 7. 拉黑（任意方向）。
  app.db
    .prepare("INSERT INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)")
    .run(a.user.id, b.user.id, Date.now());
  await assertRejected(
    "我拉黑了对方",
    { toUserId: b.user.id, giftId: "rose" },
    403,
    "你们之间暂时无法互送礼物",
  );
  app.db.prepare("DELETE FROM blocks").run();
  app.db
    .prepare("INSERT INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)")
    .run(b.user.id, a.user.id, Date.now());
  await assertRejected(
    "对方拉黑了我",
    { toUserId: b.user.id, giftId: "rose" },
    403,
    "你们之间暂时无法互送礼物",
  );
  app.db.prepare("DELETE FROM blocks").run();

  // 8. 祝福语超长（文案与 shared 校验函数一致）。
  const longNote = "字".repeat(31);
  assert.equal(validateGiftNote(longNote), "祝福语最多 30 个字");
  await assertRejected(
    "祝福语 31 字",
    { toUserId: b.user.id, giftId: "rose", note: longNote },
    400,
    "祝福语最多 30 个字",
  );

  // 9-a. 当天剩余不够：先送一件玫瑰（+10），再把当日累计改成「上限 - 5」。
  const first = await giftSend(a.token, { toUserId: b.user.id, giftId: "rose" });
  assert.equal(first.status, 201);
  app.db
    .prepare(
      "UPDATE gift_intimacy_daily SET gained = ? WHERE pair_key = ? AND day = ?",
    )
    .run(GIFT_DAILY_CAP - 5, pairKey, giftDayKey());
  await assertRejected(
    "剩余 5 点，送 +10 的玫瑰",
    { toUserId: b.user.id, giftId: "rose" },
    400,
    "今天还能增加 5 点亲密度，换一件小一点的礼物吧",
  );
  // 9-b. 今天已加满。
  app.db
    .prepare(
      "UPDATE gift_intimacy_daily SET gained = ? WHERE pair_key = ? AND day = ?",
    )
    .run(GIFT_DAILY_CAP, pairKey, giftDayKey());
  await assertRejected(
    "当天加满",
    { toUserId: b.user.id, giftId: "rose" },
    400,
    "今天和 TA 的亲密度已经加满了，明天再送吧",
  );

  // 10. 余额不足 402：全新好友对、两个人都还没开过金币账户。
  const poor = await makeFriendPair("余额不足");
  const poorBefore = giftState(
    poor.pairKey,
    poor.conversationId,
    [poor.a.user.id, poor.b.user.id],
  );
  const cake = await giftSend(poor.a.token, {
    toUserId: poor.b.user.id,
    giftId: "cake", // 88 币 / +18 亲密度（在每日上限之内，能走到扣币）
  });
  assert.equal(cake.status, 402);
  // 新手礼 50 → 还差 38 币（沿用现有文案）。
  assert.equal(cake.body.error, "还差 38 币，去赚一点再来");
  assert.deepEqual(
    giftState(poor.pairKey, poor.conversationId, [
      poor.a.user.id,
      poor.b.user.id,
    ]),
    poorBefore,
    "402 应该整笔回滚（连懒创建的新手礼账户都不留）",
  );
  assert.equal(readAccount(poor.a.user.id), null);
});

/* -------------------------------------------------------------------------- */
/* 4. 每日上限 / 跨天 / INTIMACY_MAX_TOTAL 封顶                                  */
/* -------------------------------------------------------------------------- */

test(`每日上限：今天加满 ${GIFT_DAILY_CAP}；跨天可继续；INTIMACY_MAX_TOTAL 封顶`, async () => {
  const { a, b, pairKey } = await makeFriendPair("上限");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 3000); // 3050
  const base = Date.parse("2026-03-01T12:00:00+08:00"); // 固定的北京时间自然日
  const day = giftDayKey(base);

  // 先送 20 朵玫瑰：累计 / 当日 +200，今天还剩 100，城堡（+104）放不下。
  for (let index = 0; index < 20; index += 1) {
    const sent = sendGift(
      app.db,
      a.user.id,
      b.user.id,
      "rose",
      `第 ${index + 1} 朵`,
      base + index * 1000,
    );
    assert.equal(sent.total, (index + 1) * 10);
  }
  expectAppError(
    () => sendGift(app.db, a.user.id, b.user.id, "castle", "", base + 20_000),
    400,
    "今天还能增加 100 点亲密度，换一件小一点的礼物吧",
  );
  assert.equal(readAccount(a.user.id).balance, 3050 - 20 * 50);

  // 再送 10 朵玫瑰正好 +100：当日累计 = GIFT_DAILY_CAP（300）。
  for (let index = 20; index < 30; index += 1) {
    const sent = sendGift(
      app.db,
      a.user.id,
      b.user.id,
      "rose",
      `第 ${index + 1} 朵`,
      base + index * 1000,
    );
    assert.equal(sent.total, (index + 1) * 10);
  }
  assert.equal(Number(readIntimacyRow(pairKey)?.total), GIFT_DAILY_CAP);
  assert.equal(
    readDailyRows(pairKey).find((row) => row.day === day).gained,
    GIFT_DAILY_CAP,
  );

  // 今天加满后再送：明确文案。
  expectAppError(
    () => sendGift(app.db, a.user.id, b.user.id, "daisy", "", base + 40_000),
    400,
    "今天和 TA 的亲密度已经加满了，明天再送吧",
  );

  // 跨天（now + 24h）可以继续，当天从 0 重新累计。
  const nextDay = sendGift(
    app.db,
    a.user.id,
    b.user.id,
    "rose",
    "第二天",
    base + 24 * 60 * 60 * 1000,
  );
  assert.equal(nextDay.total, GIFT_DAILY_CAP + 10);
  assert.equal(nextDay.todayGained, 10);

  // INTIMACY_MAX_TOTAL 封顶：99990 + 10 → 99999（不会溢出上限）。
  app.db
    .prepare("UPDATE gift_intimacy SET total = ? WHERE pair_key = ?")
    .run(INTIMACY_MAX_TOTAL - 9, pairKey);
  const day2 = base + 2 * 24 * 60 * 60 * 1000;
  const capped = sendGift(app.db, a.user.id, b.user.id, "rose", "", day2);
  assert.equal(capped.total, INTIMACY_MAX_TOTAL);
  const snapshot = giftFriendSnapshot(app.db, a.user.id, b.user.id, day2 + 1000);
  assert.ok(snapshot);
  assert.equal(snapshot.total, INTIMACY_MAX_TOTAL);
  assert.equal(snapshot.level, 7);
  assert.equal(snapshot.nextLevelAt, null);
  const content = parseGiftMessageContent(capped.message.content);
  assert.ok(content);
  assert.equal(content.total, INTIMACY_MAX_TOTAL);
  assert.equal(content.level, 7);

  // 封顶后照常能送（不报错），只是总数不再增长。
  const afterCap = sendGift(
    app.db,
    a.user.id,
    b.user.id,
    "daisy",
    "",
    day2 + 24 * 60 * 60 * 1000,
  );
  assert.equal(afterCap.total, INTIMACY_MAX_TOTAL);
  assert.equal(Number(readIntimacyRow(pairKey)?.total), INTIMACY_MAX_TOTAL);
});

/* -------------------------------------------------------------------------- */
/* 5. 等级换算                                                                  */
/* -------------------------------------------------------------------------- */

test("等级换算：20→Lv.2、60→Lv.3、1200→Lv.7（纯函数 + 送礼后快照）", async () => {
  // 纯函数口径（唯一事实来源 shared/gifts.ts）。
  assert.equal(intimacyStatus(0).level, 1);
  assert.equal(intimacyStatus(0).levelName, "初识");
  assert.equal(intimacyStatus(19).level, 1);
  assert.equal(intimacyStatus(20).level, 2);
  assert.equal(intimacyStatus(20).levelName, "熟络");
  assert.equal(intimacyStatus(59).level, 2);
  assert.equal(intimacyStatus(60).level, 3);
  assert.equal(intimacyStatus(60).levelName, "默契");
  assert.equal(intimacyStatus(140).level, 4);
  assert.equal(intimacyStatus(300).level, 5);
  assert.equal(intimacyStatus(600).level, 6);
  const top = intimacyStatus(1200);
  assert.equal(top.level, 7);
  assert.equal(top.levelName, "灵魂之交");
  assert.equal(top.nextLevelAt, null);
  assert.equal(top.remaining, 0);
  assert.equal(top.progress, 1);

  const { a, b, pairKey } = await makeFriendPair("等级");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 3000);
  const base = Date.parse("2026-05-01T09:00:00+08:00");

  // 20 → Lv.2 熟络。
  sendGift(app.db, a.user.id, b.user.id, "rose", "", base);
  sendGift(app.db, a.user.id, b.user.id, "rose", "", base + 1000);
  let snapshot = giftFriendSnapshot(app.db, a.user.id, b.user.id, base + 2000);
  assert.ok(snapshot);
  assert.equal(snapshot.total, 20);
  assert.equal(snapshot.level, 2);
  assert.equal(snapshot.levelName, "熟络");
  assert.equal(snapshot.nextLevelAt, 60);

  // 60 → Lv.3 默契。
  app.db
    .prepare("UPDATE gift_intimacy SET total = 50 WHERE pair_key = ?")
    .run(pairKey);
  const third = sendGift(app.db, a.user.id, b.user.id, "rose", "", base + 3000);
  assert.equal(third.total, 60);
  snapshot = giftFriendSnapshot(app.db, a.user.id, b.user.id, base + 4000);
  assert.ok(snapshot);
  assert.equal(snapshot.level, 3);
  assert.equal(snapshot.levelName, "默契");

  // 1200 → Lv.7 灵魂之交，消息 content 也是 7 级。
  app.db
    .prepare("UPDATE gift_intimacy SET total = 1190 WHERE pair_key = ?")
    .run(pairKey);
  const last = sendGift(app.db, a.user.id, b.user.id, "rose", "", base + 5000);
  assert.equal(last.total, 1200);
  snapshot = giftFriendSnapshot(app.db, a.user.id, b.user.id, base + 6000);
  assert.ok(snapshot);
  assert.equal(snapshot.level, 7);
  assert.equal(snapshot.levelName, "灵魂之交");
  assert.equal(snapshot.levelIcon, "👑");
  assert.equal(snapshot.nextLevelAt, null);
  assert.equal(snapshot.progress, 1);
  const content = parseGiftMessageContent(last.message.content);
  assert.ok(content);
  assert.equal(content.total, 1200);
  assert.equal(content.level, 7);
  assert.equal(content.levelName, "灵魂之交");

  // detail 函数返回同一份等级。
  const detail = getGiftFriendDetail(app.db, a.user.id, b.user.id, base + 6000);
  assert.equal(detail.friend.level, 7);
  assert.equal(detail.records.length, 4);
});

/* -------------------------------------------------------------------------- */
/* 6. 好友口径                                                                  */
/* -------------------------------------------------------------------------- */

test("好友口径：非好友 / AI 账号 / 自己 / 拉黑（两个方向）逐个拒绝", async () => {
  const a = await registerFresh("口径甲");
  const b = await registerFresh("口径乙");
  const conversationId = befriend(a.user.id, b.user.id);
  const stranger = await registerFresh("口径路人");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300);
  const pairKey = giftPairKey(a.user.id, b.user.id);

  const rejected = async (
    label: string,
    token: string,
    body: unknown,
    status: number,
    message: string,
  ) => {
    const before = giftState(pairKey, conversationId, [a.user.id, b.user.id]);
    const response = await giftSend(token, body);
    assert.equal(response.status, status, `${label}：状态码不对`);
    assert.equal(response.body.error, message, `${label}：文案不对`);
    assert.deepEqual(
      giftState(pairKey, conversationId, [a.user.id, b.user.id]),
      before,
      `${label}：不应该产生任何写入`,
    );
  };

  await rejected(
    "非好友",
    a.token,
    { toUserId: stranger.user.id, giftId: "rose" },
    400,
    "只能给好友送礼物",
  );
  await rejected(
    "AI 助手",
    a.token,
    { toUserId: AI_ASSISTANT_USER_ID, giftId: "rose" },
    400,
    "不能给 AI 助手送礼物",
  );
  await rejected(
    "自己",
    a.token,
    { toUserId: a.user.id, giftId: "rose" },
    400,
    "不能给自己送礼物",
  );

  // 我拉黑对方 → 两个方向都送不了。
  app.db
    .prepare("INSERT INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)")
    .run(a.user.id, b.user.id, Date.now());
  await rejected(
    "我拉黑了 TA（我送）",
    a.token,
    { toUserId: b.user.id, giftId: "rose" },
    403,
    "你们之间暂时无法互送礼物",
  );
  await rejected(
    "我拉黑了 TA（TA 送）",
    b.token,
    { toUserId: a.user.id, giftId: "rose" },
    403,
    "你们之间暂时无法互送礼物",
  );

  // 反向拉黑：TA 拉黑我 → 两个方向同样不行。
  app.db.prepare("DELETE FROM blocks").run();
  app.db
    .prepare("INSERT INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)")
    .run(b.user.id, a.user.id, Date.now());
  await rejected(
    "TA 拉黑了我（我送）",
    a.token,
    { toUserId: b.user.id, giftId: "rose" },
    403,
    "你们之间暂时无法互送礼物",
  );
  await rejected(
    "TA 拉黑了我（TA 送）",
    b.token,
    { toUserId: a.user.id, giftId: "rose" },
    403,
    "你们之间暂时无法互送礼物",
  );

  // 非好友看不到亲密度详情。
  const detail = await giftDetail(a.token, stranger.user.id);
  assert.equal(detail.status, 400);
  assert.equal(detail.body.error, "只能查看好友的亲密度");
  // 不存在 / AI 账号同样按「不是好友」处理。
  const ghostDetail = await giftDetail(a.token, "u_not_exist_gift");
  assert.equal(ghostDetail.status, 400);
  assert.equal(ghostDetail.body.error, "只能查看好友的亲密度");
  const aiDetail = await giftDetail(a.token, AI_ASSISTANT_USER_ID);
  assert.equal(aiDetail.status, 400);
  assert.equal(aiDetail.body.error, "只能查看好友的亲密度");
});

/* -------------------------------------------------------------------------- */
/* 7. summary / friend detail                                                   */
/* -------------------------------------------------------------------------- */

test("summary / friend detail：排序、direction、条数上限、非好友 400、空列表", async () => {
  const a = await registerFresh("汇总甲");
  const b = await registerFresh("汇总乙");
  const c = await registerFresh("汇总丙");
  const conversationId = befriend(a.user.id, b.user.id);
  befriend(a.user.id, c.user.id);
  const pairKey = giftPairKey(a.user.id, b.user.id);
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 2000); // 2050
  await topUp(admin, b.user.id, 100); // 150
  const base = Date.parse("2026-04-01T10:00:00+08:00");

  // A→B 玫瑰 +10；B→A 星星糖 +4；A→C 小雏菊 +2。
  sendGift(app.db, a.user.id, b.user.id, "rose", "", base);
  sendGift(app.db, b.user.id, a.user.id, "candy", "", base + 1000);
  sendGift(app.db, a.user.id, c.user.id, "daisy", "", base + 2000);

  const summary = await giftSummary(a.token);
  // 好友排序：total 降序（B 14 > C 2）。
  assert.equal(summary.friends.length, 2);
  assert.equal(summary.friends[0].userId, b.user.id);
  assert.equal(summary.friends[0].total, 14);
  assert.equal(summary.friends[1].userId, c.user.id);
  assert.equal(summary.friends[1].total, 2);
  assert.equal(summary.sentCount, 2);
  assert.equal(summary.receivedCount, 1);

  // recent：时间倒序，direction 相对当前用户。
  assert.equal(summary.recent.length, 3);
  assert.deepEqual(
    summary.recent.map((record: any) => record.direction),
    ["sent", "received", "sent"],
  );
  assert.equal(summary.recent[0].toUserId, c.user.id);
  assert.equal(summary.recent[0].giftId, "daisy");
  assert.equal(summary.recent[1].fromUserId, b.user.id);
  assert.equal(summary.recent[1].giftId, "candy");
  assert.equal(summary.recent[2].toUserId, b.user.id);
  assert.equal(summary.recent[2].giftId, "rose");

  // 和 B 的 detail：两个方向合并，时间倒序。
  const detail = await giftDetail(a.token, b.user.id);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.friend.total, 14);
  assert.equal(detail.body.friend.todayGained, 0); // 历史日期，不是「今天」
  assert.equal(detail.body.records.length, 2);
  assert.deepEqual(
    detail.body.records.map((record: any) => record.direction),
    ["received", "sent"],
  );
  assert.equal(detail.body.records[0].giftId, "candy");
  assert.equal(detail.body.records[1].giftId, "rose");

  // B 视角：同一对好友，方向相反。
  const bDetail = await giftDetail(b.token, a.user.id);
  assert.equal(bDetail.status, 200);
  assert.equal(bDetail.body.friend.total, 14);
  assert.deepEqual(
    bDetail.body.records.map((record: any) => record.direction),
    ["sent", "received"],
  );

  // recent / history 条数上限：再送 21 件小雏菊（+2/件，当天 56 ≤ 100）。
  for (let index = 0; index < 21; index += 1) {
    sendGift(
      app.db,
      a.user.id,
      b.user.id,
      "daisy",
      "",
      base + 10_000 + index * 1000,
    );
  }
  assert.equal(Number(readIntimacyRow(pairKey)?.total), 14 + 42);
  const bigSummary = await giftSummary(a.token);
  assert.equal(bigSummary.recent.length, GIFT_RECENT_MAX);
  const bigDetail = await giftDetail(a.token, b.user.id);
  assert.equal(bigDetail.body.records.length, GIFT_HISTORY_PAGE_SIZE);
  assert.equal(
    Number(
      (app.db.prepare("SELECT COUNT(*) AS n FROM gifts WHERE pair_key = ?").get(pairKey) as any)
        .n,
    ),
    2 + 21,
  );

  // 非好友看 detail → 400。
  const stranger = await registerFresh("汇总路人");
  const strangerDetail = await giftDetail(a.token, stranger.user.id);
  assert.equal(strangerDetail.status, 400);
  assert.equal(strangerDetail.body.error, "只能查看好友的亲密度");

  // 没有好友的用户：summary 正常空列表、不报错；礼物面板懒创建账户与金币中心同口径。
  const lonely = await registerFresh("无友");
  const lonelySummary = await giftSummary(lonely.token);
  assert.deepEqual(lonelySummary.friends, []);
  assert.deepEqual(lonelySummary.recent, []);
  assert.equal(lonelySummary.sentCount, 0);
  assert.equal(lonelySummary.receivedCount, 0);
  assert.equal(lonelySummary.balance, COIN_NEW_USER_GIFT);
  assert.equal(lonelySummary.coinName, "泡泡币");
  assert.equal(lonelySummary.dailyCap, GIFT_DAILY_CAP);
  assert.equal(readAccount(lonely.user.id).balance, COIN_NEW_USER_GIFT);

  // 直接调用导出的 DB 函数，和 HTTP 结果一致。
  const directSummary = getGiftSummary(app.db, a.user.id, base + 100_000);
  assert.equal(directSummary.sentCount, 2 + 21);
  assert.equal(directSummary.receivedCount, 1);
  const directDetail = getGiftFriendDetail(
    app.db,
    a.user.id,
    b.user.id,
    base + 100_000,
  );
  assert.equal(directDetail.friend.total, 14 + 42);
  assert.equal(
    directDetail.records.length,
    GIFT_HISTORY_PAGE_SIZE,
  );
});

/* -------------------------------------------------------------------------- */
/* 7.5 礼物面板懒创建金币账户（与金币中心同口径）                                */
/* -------------------------------------------------------------------------- */

test("礼物面板懒创建金币账户：新账号首次 summary 余额 = 50 新手礼，重复调用不重复发", async () => {
  const newcomer = await registerFresh("礼物面板新号");
  // 从未打开金币中心、也没送过礼：账户还不存在、没有流水。
  assert.equal(readAccount(newcomer.user.id), null);
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?",
      newcomer.user.id,
    ),
    0,
  );

  // 首次打开礼物面板：和金币中心同口径懒创建账户，并发 50 新手礼。
  const first = await giftSummary(newcomer.token);
  assert.equal(first.balance, COIN_NEW_USER_GIFT);
  assert.equal(first.coinName, "泡泡币");
  assert.deepEqual(first.friends, []);
  assert.deepEqual(first.recent, []);
  const account = readAccount(newcomer.user.id);
  assert.ok(account, "礼物面板应该懒创建金币账户");
  assert.equal(account.balance, COIN_NEW_USER_GIFT);
  assert.equal(account.lifetime_earned, COIN_NEW_USER_GIFT);
  const transactions = app.db
    .prepare("SELECT * FROM coin_transactions WHERE user_id = ?")
    .all(newcomer.user.id) as any[];
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0].reason, "new_user_gift");
  assert.equal(transactions[0].amount, COIN_NEW_USER_GIFT);

  // 重复打开礼物面板：不重复发新手礼。
  const second = await giftSummary(newcomer.token);
  assert.equal(second.balance, COIN_NEW_USER_GIFT);
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?",
      newcomer.user.id,
    ),
    1,
    "重复打开礼物面板不能重复发新手礼",
  );
  assert.equal(readAccount(newcomer.user.id).balance, COIN_NEW_USER_GIFT);

  // 和金币中心口径一致。
  const coins = await api(newcomer.token, "GET", "/api/coins/summary");
  assert.equal(coins.status, 200);
  assert.equal(coins.body.balance, COIN_NEW_USER_GIFT);
});

/* -------------------------------------------------------------------------- */
/* 8. 实时推送                                                                  */
/* -------------------------------------------------------------------------- */

test("实时：送礼人收到 coins:updated + intimacy:updated；收礼人收到 message:new + intimacy:updated", async () => {
  const { a, b } = await makeFriendPair("实时");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300); // 350

  const senderSocket = await openSocket(a.token);
  const receiverSocket = await openSocket(b.token);

  const sent = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "rose",
    note: "实时推一下",
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.balance, 300);

  // 送礼人：余额变化（delta=−price、reason=gift_send、label=送出礼物）。
  const coinsEvent = await senderSocket.next(
    "coins:updated",
    (event: any) => event.reason === "gift_send",
  );
  assert.equal(coinsEvent.delta, -50);
  assert.equal(coinsEvent.balance, 300);
  assert.equal(coinsEvent.reason, "gift_send");
  assert.equal(coinsEvent.label, "送出礼物");

  // 送礼人：亲密度事件（自己的视角）。
  const senderIntimacy = await senderSocket.next("intimacy:updated");
  assert.equal(senderIntimacy.delta, 10);
  assert.equal(senderIntimacy.giftFromUserId, a.user.id);
  assert.equal(senderIntimacy.friend.userId, b.user.id);
  assert.equal(senderIntimacy.friend.total, 10);
  assert.equal(senderIntimacy.friend.level, 1);

  // 收礼人：新消息（type=gift）。
  const messageEvent = await receiverSocket.next("message:new");
  assert.equal(messageEvent.message.id, sent.body.message.id);
  assert.equal(messageEvent.message.type, "gift");
  assert.equal(messageEvent.message.senderId, a.user.id);

  // 收礼人：亲密度事件（TA 的视角，friend 是送礼人）。
  const receiverIntimacy = await receiverSocket.next("intimacy:updated");
  assert.equal(receiverIntimacy.delta, 10);
  assert.equal(receiverIntimacy.giftFromUserId, a.user.id);
  assert.equal(receiverIntimacy.friend.userId, a.user.id);
  assert.equal(receiverIntimacy.friend.total, 10);
  assert.equal(receiverIntimacy.friend.level, 1);

  // 收礼人不加币：不应该收到 coins:updated。
  await sleep(120);
  assert.equal(
    receiverSocket
      .buffered()
      .some((event: any) => event.type === "coins:updated"),
    false,
    "收礼人不应该收到 coins:updated（礼物不是转账）",
  );
  assert.equal(readAccount(b.user.id), null);
});

/* -------------------------------------------------------------------------- */
/* 9. 限流                                                                      */
/* -------------------------------------------------------------------------- */

test(`限流：一分钟内超过 ${GIFT_SEND_PER_MINUTE} 次 → 429「送礼物太频繁了，休息一下」`, async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("限流");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 500); // 550

  // 小雏菊 10 币 / +2 亲密度：20 次 = 200 币、+40 亲密度（不撞每日上限）。
  for (let index = 0; index < GIFT_SEND_PER_MINUTE; index += 1) {
    const response = await giftSend(a.token, {
      toUserId: b.user.id,
      giftId: "daisy",
    });
    assert.equal(
      response.status,
      201,
      `第 ${index + 1} 次应该成功：${JSON.stringify(response.body)}`,
    );
  }
  assert.equal(readAccount(a.user.id).balance, 550 - 20 * 10);
  assert.equal(
    countRows("SELECT COUNT(*) AS n FROM gifts WHERE pair_key = ?", pairKey),
    GIFT_SEND_PER_MINUTE,
  );

  // 第 21 次：限流兜底（在参数校验 / 事务之前直接 429）。
  const limited = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "daisy",
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error, "送礼物太频繁了，休息一下");
  assert.equal(readAccount(a.user.id).balance, 550 - 200);
  assert.equal(
    countRows("SELECT COUNT(*) AS n FROM gifts WHERE pair_key = ?", pairKey),
    GIFT_SEND_PER_MINUTE,
  );
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?",
      conversationId,
    ),
    GIFT_SEND_PER_MINUTE,
  );
});

/* -------------------------------------------------------------------------- */
/* 临时库清理                                                                  */
/* -------------------------------------------------------------------------- */

test("临时库清理：测试数据库文件在 .data 下（不碰 dev.db）", () => {
  assert.ok(TEST_DB.includes(`${path.sep}.data${path.sep}`));
  assert.ok(!TEST_DB.endsWith("dev.db"));
  assert.ok(existsSync(TEST_DB));
});
