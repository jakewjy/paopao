/**
 * 好友送礼附赠泡泡币服务端单测
 * （契约 dsh-scratchpad/gift-coin-transfer-contract.md §八，共 12 组）。
 *
 * 覆盖：
 *  1. 附赠成功：礼物价扣费 + 真实转账、双方流水 reason="friend_gift"、gifts.coin_amount、
 *     消息 content.coinAmount、lifetime_spent / lifetime_earned、不写 coin_daily、今日赚币不变；
 *  2. 不附赠（省略 / 0 / 空串）：行为与旧版逐项一致（收礼人余额 / 流水 0 变化）；
 *  3. 附赠金额校验 7 类文案逐条 + 失败全回滚（礼物 / 亲密度 / 消息 / 余额 / 流水 / 账户）；
 *  4. 好友口径：非好友 / 自己 / AI / 拉黑双向 / 用户不存在；
 *  5. 送礼人每日送出上限 1314：1314 通过、再 1 失败、跨天恢复；
 *  6. 收礼人每日收到上限 1314：A 送 B 1314、C 送 B 1 失败、跨天恢复；
 *  7. 余额不足：礼物价 402 / 价够但附赠不够 402（整笔回滚，礼物价不扣）；
 *  8. 对方余额上限：余额改到 COIN_MAX_BALANCE-10，附赠 10 过、再附赠 1 → 400 且回滚；
 *  9. 收礼人首次收附赠：懒创建 = 50 新手礼 + 附赠；失败不留下账户；
 * 10. summary.coinSentToday / coinSentRemaining：送前 / 送后 / 跨天；
 * 11. WebSocket：送礼人**一条** coins:updated（delta 合计）、收礼人 friend_gift + message:new；
 * 12. 兼容：老库 ensureColumn 迁移、老 gifts 行 coinAmount=0、旧 6 参 sendGift 正常。
 *
 * 临时库 .data/gift-coins-backend-*.db + 端口 8830（可用 GIFT_COINS_TEST_PORT 覆盖，
 * 被占用时回退随机端口），不碰 .data/dev.db 和 8787/8788 服务。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { WebSocket } from "ws";
import { AppError } from "../src/errors.ts";
import { createApp } from "../src/http.ts";
import {
  getGiftFriendDetail,
  getGiftSummary,
  openDb,
  sendGift,
} from "../src/db.ts";
import { AI_ASSISTANT_USER_ID } from "../../shared/aiUser.ts";
import {
  COIN_FRIEND_GIFT_REASON,
  COIN_MAX_BALANCE,
  COIN_NEW_USER_GIFT,
} from "../../shared/coins.ts";
import {
  GIFT_COIN_DAILY_CAP,
  GIFT_COIN_MAX,
  GIFT_COIN_MIN,
  giftMessageSummary,
  giftPairKey,
  parseGiftMessageContent,
  validateGiftCoinAmount,
} from "../../shared/gifts.ts";

const TEST_PASSWORD = "test-pass-123";
const GIFT_COINS_TEST_PORT = Number(process.env.GIFT_COINS_TEST_PORT ?? 8830);
const DAY_MS = 24 * 60 * 60 * 1000;

const workspaceRoot = path.resolve(import.meta.dirname, "../..");
const tmpDir = path.join(workspaceRoot, ".data");
mkdirSync(tmpDir, { recursive: true });
const TEST_DB = path.join(
  tmpDir,
  `gift-coins-backend-${process.pid}-${Date.now()}.db`,
);
const LEGACY_DB = path.join(
  tmpDir,
  `gift-coins-legacy-${process.pid}-${Date.now()}.db`,
);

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

/** 注册一个全新账号（每组用例用全新账号，避免每日上限 / 亲密度互相污染）。 */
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

/** 演示环境验证码登录（种子账号 u_admin 用）。 */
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

/** 种子库自带的审核员 u_admin：充值用它（系统发放，不扣自己余额）。 */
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
  const conversationId = `c_gift_coin_test_${randomUUID()}`;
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
  label = "附赠测试",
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

/**
 * 一次失败请求前后逐项对比的状态快照（证明事务回滚 / 校验前拦截）：
 * 礼物 / 亲密度 / 消息 / 双方余额 / 账户 / 流水数 / 附赠合计 / friend_gift 流水与每日汇总。
 */
function giftState(
  pairKey: string,
  conversationId: string,
  userIds: string[],
): {
  gifts: number;
  giftsCoinSum: number;
  intimacy: number;
  daily: number;
  messages: number;
  balances: Array<number | null>;
  accounts: boolean[];
  transactions: number[];
  friendGiftTransactions: number;
  friendGiftDaily: number;
} {
  const placeholders = userIds.map(() => "?").join(",");
  return {
    gifts: countRows("SELECT COUNT(*) AS n FROM gifts WHERE pair_key = ?", pairKey),
    giftsCoinSum: Number(
      (
        app.db
          .prepare(
            "SELECT COALESCE(SUM(coin_amount), 0) AS n FROM gifts WHERE pair_key = ?",
          )
          .get(pairKey) as any
      )?.n ?? 0,
    ),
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
    friendGiftTransactions: countRows(
      `SELECT COUNT(*) AS n FROM coin_transactions
        WHERE reason = ? AND user_id IN (${placeholders})`,
      COIN_FRIEND_GIFT_REASON,
      ...userIds,
    ),
    friendGiftDaily: countRows(
      `SELECT COUNT(*) AS n FROM coin_daily
        WHERE reason = ? AND user_id IN (${placeholders})`,
      COIN_FRIEND_GIFT_REASON,
      ...userIds,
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

function readFriendGiftTransactions(userId: string): any[] {
  return app.db
    .prepare(
      `SELECT * FROM coin_transactions
        WHERE user_id = ? AND reason = ?
        ORDER BY created_at ASC, rowid ASC`,
    )
    .all(userId, COIN_FRIEND_GIFT_REASON) as any[];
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
    await listen(GIFT_COINS_TEST_PORT);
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
  for (const file of [TEST_DB, LEGACY_DB]) {
    for (const suffix of ["", "-wal", "-shm"]) {
      rmSync(file + suffix, { force: true });
    }
  }
});

/* -------------------------------------------------------------------------- */
/* 1. 附赠成功：转账 + 双方流水 + 审计 + 礼物消息                                 */
/* -------------------------------------------------------------------------- */

test("1. 附赠成功：扣价+转账、双方流水、coin_amount、消息 coinAmount、不占每日赚币", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("附赠成功");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 1000); // 50 新手礼 + 1000 = 1050
  const coinsBefore = await api(a.token, "GET", "/api/coins/summary");
  assert.equal(coinsBefore.status, 200);
  assert.equal(coinsBefore.body.balance, 1050);

  const sent = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "rose",
    note: "附赠一点心意",
    coinAmount: 520,
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const result = sent.body;

  // 响应：GiftSendResult 带 coinAmount；礼物记录也带 coinAmount。
  assert.equal(result.coinAmount, 520);
  assert.equal(result.gift.coinAmount, 520);
  assert.equal(result.gift.giftId, "rose");
  assert.equal(result.gift.price, 50);
  assert.equal(result.balance, 480); // 1050 − 50（礼物价）− 520（附赠）
  assert.equal(result.coinName, "泡泡币");
  assert.equal(result.intimacy.total, 10);

  // 送礼人：余额 / lifetime_spent 计入礼物价 + 附赠。
  const senderAccount = readAccount(a.user.id);
  assert.equal(senderAccount.balance, 480);
  assert.equal(senderAccount.lifetime_spent, 570);
  assert.equal(senderAccount.lifetime_earned, 1050);

  // 送礼人礼物价流水（旧逻辑不变）。
  const giftSendTx = app.db
    .prepare(
      "SELECT * FROM coin_transactions WHERE user_id = ? AND reason = 'gift_send'",
    )
    .all(a.user.id) as any[];
  assert.equal(giftSendTx.length, 1);
  assert.equal(giftSendTx[0].amount, -50);
  assert.equal(giftSendTx[0].balance_after, 1000);
  assert.equal(giftSendTx[0].ref, `gift:${result.gift.id}`);

  // 送礼人附赠流水：reason=friend_gift、金额 / 余额 / detail / ref。
  const senderFriendTx = readFriendGiftTransactions(a.user.id);
  assert.equal(senderFriendTx.length, 1);
  assert.equal(senderFriendTx[0].amount, -520);
  assert.equal(senderFriendTx[0].balance_after, 480);
  assert.equal(
    senderFriendTx[0].detail,
    `送礼附赠「玫瑰」给 ${b.user.name}`,
  );
  assert.equal(senderFriendTx[0].ref, `friend_gift:${result.gift.id}`);

  // 收礼人：懒创建账户 = 50 新手礼 + 520 附赠；lifetime_earned 同步。
  const receiverAccount = readAccount(b.user.id);
  assert.ok(receiverAccount, "收礼人首次收附赠应懒创建金币账户");
  assert.equal(receiverAccount.balance, COIN_NEW_USER_GIFT + 520);
  assert.equal(receiverAccount.lifetime_earned, COIN_NEW_USER_GIFT + 520);
  assert.equal(receiverAccount.lifetime_spent, 0);
  const receiverTx = app.db
    .prepare(
      "SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY created_at ASC, rowid ASC",
    )
    .all(b.user.id) as any[];
  assert.deepEqual(
    receiverTx.map((row) => row.reason),
    ["new_user_gift", COIN_FRIEND_GIFT_REASON],
  );
  assert.equal(receiverTx[1].amount, 520);
  assert.equal(receiverTx[1].balance_after, COIN_NEW_USER_GIFT + 520);
  assert.equal(receiverTx[1].detail, `来自好友「${a.user.name}」的礼物附赠`);
  assert.equal(receiverTx[1].ref, `friend_gift:${result.gift.id}:received`);

  // 两条 ref 各自唯一（同一笔礼物不会重复记账）。
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE ref = ?",
      `friend_gift:${result.gift.id}`,
    ),
    1,
  );
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE ref = ?",
      `friend_gift:${result.gift.id}:received`,
    ),
    1,
  );

  // gifts.coin_amount 落库。
  const giftRow = app.db
    .prepare("SELECT * FROM gifts WHERE id = ?")
    .get(result.gift.id) as any;
  assert.ok(giftRow);
  assert.equal(giftRow.coin_amount, 520);
  assert.equal(giftRow.price, 50);
  assert.equal(giftRow.pair_key, pairKey);

  // 礼物消息 content.coinAmount + 共享摘要。
  const content = parseGiftMessageContent(result.message.content);
  assert.ok(content);
  assert.equal(content.coinAmount, 520);
  assert.equal(giftMessageSummary(content), "[礼物] 玫瑰 · 附赠 520 泡泡币");
  const messageRow = app.db
    .prepare("SELECT * FROM messages WHERE conversation_id = ? AND type = 'gift'")
    .get(conversationId) as any;
  assert.ok(messageRow);
  assert.equal(messageRow.id, result.message.id);

  // 不写 coin_daily：附赠不是任务收入，双方都没有 friend_gift 的每日汇总。
  for (const userId of [a.user.id, b.user.id]) {
    assert.equal(
      countRows(
        "SELECT COUNT(*) AS n FROM coin_daily WHERE user_id = ? AND reason = ?",
        userId,
        COIN_FRIEND_GIFT_REASON,
      ),
      0,
    );
  }
  // 今日「赚币」不变（只有新手礼，不含附赠）。
  const coinsAfter = await api(a.token, "GET", "/api/coins/summary");
  assert.equal(coinsAfter.status, 200);
  assert.equal(coinsAfter.body.todayEarned, coinsBefore.body.todayEarned);
  assert.equal(coinsAfter.body.balance, 480);

  // summary / detail / 收礼人 summary 都能看到 coinAmount。
  const summary = await giftSummary(a.token);
  assert.equal(summary.balance, 480);
  assert.equal(summary.coinSentToday, 520);
  assert.equal(summary.coinSentRemaining, GIFT_COIN_DAILY_CAP - 520);
  assert.equal(summary.recent[0].id, result.gift.id);
  assert.equal(summary.recent[0].coinAmount, 520);
  const detail = await giftDetail(a.token, b.user.id);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.records[0].coinAmount, 520);
  const receiverSummary = await giftSummary(b.token);
  assert.equal(receiverSummary.balance, COIN_NEW_USER_GIFT + 520);
  assert.equal(receiverSummary.recent[0].coinAmount, 520);
  assert.equal(receiverSummary.recent[0].direction, "received");

  // 收礼人金币明细：reason=friend_gift、label「好友互赠」、detail 指向送礼好友。
  const receiverLedger = await api(
    b.token,
    "GET",
    "/api/coins/transactions?limit=10",
  );
  assert.equal(receiverLedger.status, 200);
  const friendGiftItem = receiverLedger.body.items.find(
    (item: any) => item.reason === COIN_FRIEND_GIFT_REASON,
  );
  assert.ok(friendGiftItem, "收礼人金币明细应该有好友互赠");
  assert.equal(friendGiftItem.label, "好友互赠");
  assert.equal(friendGiftItem.amount, 520);
  assert.equal(friendGiftItem.balanceAfter, COIN_NEW_USER_GIFT + 520);
  assert.equal(friendGiftItem.detail, `来自好友「${a.user.name}」的礼物附赠`);
});

/* -------------------------------------------------------------------------- */
/* 2. 不附赠（省略 / 0 / 空串）                                                  */
/* -------------------------------------------------------------------------- */

test("2. 不附赠（省略 / 0 / 空串）：行为与旧版逐项一致，收礼人 0 变化", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("不附赠");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300); // 350

  const bodies = [
    { label: "省略", body: { toUserId: b.user.id, giftId: "rose" } },
    { label: "0", body: { toUserId: b.user.id, giftId: "rose", coinAmount: 0 } },
    { label: "空串", body: { toUserId: b.user.id, giftId: "rose", coinAmount: "" } },
  ];
  let expectedBalance = 350;
  for (const item of bodies) {
    const response = await giftSend(a.token, item.body);
    assert.equal(
      response.status,
      201,
      `${item.label}：${JSON.stringify(response.body)}`,
    );
    expectedBalance -= 50;
    assert.equal(response.body.coinAmount, 0, `${item.label}：coinAmount 应为 0`);
    assert.equal(response.body.gift.coinAmount, 0);
    assert.equal(response.body.balance, expectedBalance);
    const content = parseGiftMessageContent(response.body.message.content);
    assert.ok(content);
    assert.equal(content.coinAmount, 0);
    assert.equal(giftMessageSummary(content), "[礼物] 玫瑰");
  }

  // 三件礼物都落库，但 coin_amount 全是 0。
  assert.equal(
    countRows("SELECT COUNT(*) AS n FROM gifts WHERE pair_key = ?", pairKey),
    3,
  );
  assert.equal(
    Number(
      (
        app.db
          .prepare(
            "SELECT COALESCE(SUM(coin_amount), 0) AS n FROM gifts WHERE pair_key = ?",
          )
          .get(pairKey) as any
      ).n,
    ),
    0,
  );
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?",
      conversationId,
    ),
    3,
  );

  // 收礼人：没有账户、没有流水、没有币。
  assert.equal(readAccount(b.user.id), null);
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?",
      b.user.id,
    ),
    0,
  );

  // 送礼人只有三笔礼物价流水，没有 friend_gift。
  const senderTx = app.db
    .prepare("SELECT * FROM coin_transactions WHERE user_id = ?")
    .all(a.user.id) as any[];
  assert.equal(senderTx.filter((row) => row.reason === "gift_send").length, 3);
  assert.equal(readFriendGiftTransactions(a.user.id).length, 0);
  assert.equal(readAccount(a.user.id).lifetime_spent, 150);

  // summary：今日附赠 0 / 剩余满额。
  const summary = await giftSummary(a.token);
  assert.equal(summary.coinSentToday, 0);
  assert.equal(summary.coinSentRemaining, GIFT_COIN_DAILY_CAP);
});

/* -------------------------------------------------------------------------- */
/* 3. 附赠金额校验文案逐条 + 失败全回滚                                          */
/* -------------------------------------------------------------------------- */

test("3. 附赠金额校验：§五 7 类文案逐条，失败前后礼物/亲密度/消息/余额/流水全不变", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("附赠校验");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300); // 350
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
      `${label}：失败请求不应该改变余额 / 礼物 / 亲密度 / 消息 / 流水`,
    );
  };

  // 非法：类型 / 小数 / 负数 / 超上限。
  await assertRejected(
    "abc",
    { toUserId: b.user.id, giftId: "rose", coinAmount: "abc" },
    400,
    "附赠泡泡币格式不正确",
  );
  await assertRejected(
    "对象",
    { toUserId: b.user.id, giftId: "rose", coinAmount: { bad: 1 } },
    400,
    "附赠泡泡币格式不正确",
  );
  await assertRejected(
    "1.5",
    { toUserId: b.user.id, giftId: "rose", coinAmount: 1.5 },
    400,
    "附赠泡泡币必须是整数",
  );
  await assertRejected(
    "-1",
    { toUserId: b.user.id, giftId: "rose", coinAmount: -1 },
    400,
    "附赠泡泡币不能小于 0",
  );
  await assertRejected(
    "1315",
    { toUserId: b.user.id, giftId: "rose", coinAmount: 1315 },
    400,
    `一次最多附赠 ${GIFT_COIN_MAX} 泡泡币`,
  );

  // NaN 不能走 JSON（会变 null），直接调 db 层确认是「格式不正确」。
  expectAppError(
    () =>
      sendGift(app.db, a.user.id, b.user.id, "rose", "", Date.now(), Number.NaN),
    400,
    "附赠泡泡币格式不正确",
  );
  // 与共享校验函数逐条对账（唯一事实来源）。
  assert.equal(validateGiftCoinAmount("abc"), "附赠泡泡币格式不正确");
  assert.equal(validateGiftCoinAmount(1.5), "附赠泡泡币必须是整数");
  assert.equal(validateGiftCoinAmount(-1), "附赠泡泡币不能小于 0");
  assert.equal(validateGiftCoinAmount(1315), "一次最多附赠 1314 泡泡币");
  assert.equal(validateGiftCoinAmount(undefined), null);
  assert.equal(validateGiftCoinAmount(null), null);
  assert.equal(validateGiftCoinAmount(""), null);
  assert.equal(validateGiftCoinAmount("   "), null);
  assert.equal(validateGiftCoinAmount(0), null);
  assert.equal(validateGiftCoinAmount("0"), null);
  assert.equal(validateGiftCoinAmount(1), null);
  assert.equal(validateGiftCoinAmount(1314), null);

  // 合法边界（空 / 0 / 空白 / "0"）：201 且 coinAmount = 0，收礼人完全不变。
  const legalBodies = [
    { label: "缺省", body: { toUserId: b.user.id, giftId: "daisy" } },
    { label: "null", body: { toUserId: b.user.id, giftId: "daisy", coinAmount: null } },
    { label: "空串", body: { toUserId: b.user.id, giftId: "daisy", coinAmount: "" } },
    { label: "空白", body: { toUserId: b.user.id, giftId: "daisy", coinAmount: "   " } },
    { label: "0", body: { toUserId: b.user.id, giftId: "daisy", coinAmount: 0 } },
    { label: '"0"', body: { toUserId: b.user.id, giftId: "daisy", coinAmount: "0" } },
  ];
  for (const item of legalBodies) {
    const response = await giftSend(a.token, item.body);
    assert.equal(
      response.status,
      201,
      `${item.label}：${JSON.stringify(response.body)}`,
    );
    assert.equal(response.body.coinAmount, 0, `${item.label} 应该是 0`);
  }
  assert.equal(readAccount(b.user.id), null);
  assert.equal(readFriendGiftTransactions(a.user.id).length, 0);
  // 非法请求全被拦在事务之前，余额只扣了 6 件小雏菊的礼物价（6 × 10）。
  assert.equal(readAccount(a.user.id).lifetime_spent, 6 * 10);
});

/* -------------------------------------------------------------------------- */
/* 4. 好友口径                                                                  */
/* -------------------------------------------------------------------------- */

test("4. 好友口径：非好友 / 自己 / AI / 拉黑双向 / 用户不存在", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("附赠口径");
  const stranger = await registerFresh("附赠路人");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300);
  const userIds = [a.user.id, b.user.id];

  const rejected = async (
    label: string,
    body: unknown,
    status: number,
    message: string,
  ) => {
    const before = giftState(pairKey, conversationId, userIds);
    const response = await giftSend(a.token, body);
    assert.equal(response.status, status, `${label}：状态码不对`);
    assert.equal(response.body.error, message, `${label}：文案不对`);
    assert.deepEqual(
      giftState(pairKey, conversationId, userIds),
      before,
      `${label}：不应该产生任何写入`,
    );
  };

  // 2. 礼物不存在在「自己 / 用户存在」之前。
  await rejected(
    "礼物不存在",
    { toUserId: b.user.id, giftId: "not_a_gift", coinAmount: 100 },
    400,
    "这个礼物不存在",
  );
  // 3. 送自己。
  await rejected(
    "自己",
    { toUserId: a.user.id, giftId: "rose", coinAmount: 100 },
    400,
    "不能给自己送礼物",
  );
  // 4. 用户不存在 → 404。
  await rejected(
    "用户不存在",
    { toUserId: "u_not_exist_gift_coin", giftId: "rose", coinAmount: 100 },
    404,
    "用户不存在",
  );
  // 5. AI 账号。
  await rejected(
    "AI 助手",
    { toUserId: AI_ASSISTANT_USER_ID, giftId: "rose", coinAmount: 100 },
    400,
    "不能给 AI 助手送礼物",
  );
  // 6. 非好友。
  await rejected(
    "非好友",
    { toUserId: stranger.user.id, giftId: "rose", coinAmount: 100 },
    400,
    "只能给好友送礼物",
  );

  // 7. 拉黑：任一方向都不能互送，附赠也一样。
  app.db
    .prepare("INSERT INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)")
    .run(a.user.id, b.user.id, Date.now());
  await rejected(
    "我拉黑了 TA",
    { toUserId: b.user.id, giftId: "rose", coinAmount: 100 },
    403,
    "你们之间暂时无法互送礼物",
  );
  app.db.prepare("DELETE FROM blocks").run();
  app.db
    .prepare("INSERT INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)")
    .run(b.user.id, a.user.id, Date.now());
  await rejected(
    "TA 拉黑了我",
    { toUserId: b.user.id, giftId: "rose", coinAmount: 100 },
    403,
    "你们之间暂时无法互送礼物",
  );
  app.db.prepare("DELETE FROM blocks").run();

  // 余额 / 收礼人账户都没被这些失败请求碰过。
  assert.equal(readAccount(a.user.id).balance, 350);
  assert.equal(readAccount(b.user.id), null);
});

/* -------------------------------------------------------------------------- */
/* 5. 送礼人每日送出上限                                                        */
/* -------------------------------------------------------------------------- */

test("5. 送礼人每日送出上限：1314 通过、再 1 失败、跨天恢复", async () => {
  const { a, b } = await makeFriendPair("送出上限");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 3000); // 3050
  const base = Date.parse("2026-03-01T12:00:00+08:00"); // 固定北京时间自然日

  // 单次附赠上限 1314 正好能用满当天额度。
  const first = sendGift(app.db, a.user.id, b.user.id, "rose", "封顶", base, 1314);
  assert.equal(first.coinAmount, 1314);
  assert.equal(first.record.coinAmount, 1314);
  assert.equal(first.balance, 3050 - 50 - 1314);
  assert.equal(readAccount(b.user.id).balance, COIN_NEW_USER_GIFT + 1314);

  // 再送 1：先送后收都过不了「我自己今天送出」这一条。
  expectAppError(
    () => sendGift(app.db, a.user.id, b.user.id, "rose", "", base + 1000, 1),
    400,
    `今天最多赠送 ${GIFT_COIN_DAILY_CAP} 泡泡币，明天再来吧`,
  );
  // 失败整笔回滚：礼物价没扣、没有新礼物 / 流水、双方余额不变。
  assert.equal(readAccount(a.user.id).balance, 3050 - 50 - 1314);
  assert.equal(readAccount(b.user.id).balance, COIN_NEW_USER_GIFT + 1314);
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM gifts WHERE from_user_id = ? AND coin_amount > 0",
      a.user.id,
    ),
    1,
  );
  assert.equal(readFriendGiftTransactions(a.user.id).length, 1);

  const atCap = getGiftSummary(app.db, a.user.id, base + 2000);
  assert.equal(atCap.coinSentToday, 1314);
  assert.equal(atCap.coinSentRemaining, 0);

  // 跨天（+24h）额度恢复。
  const nextDayTs = base + DAY_MS;
  const nextDay = sendGift(app.db, a.user.id, b.user.id, "rose", "", nextDayTs, 1);
  assert.equal(nextDay.coinAmount, 1);
  const nextDaySummary = getGiftSummary(app.db, a.user.id, nextDayTs + 1000);
  assert.equal(nextDaySummary.coinSentToday, 1);
  assert.equal(nextDaySummary.coinSentRemaining, GIFT_COIN_DAILY_CAP - 1);
});

/* -------------------------------------------------------------------------- */
/* 6. 收礼人每日收到上限                                                        */
/* -------------------------------------------------------------------------- */

test("6. 收礼人每日收到上限：A 送 B 1314、C 送 B 1 失败、跨天恢复", async () => {
  const a = await registerFresh("收礼上限甲");
  const b = await registerFresh("收礼上限乙");
  const c = await registerFresh("收礼上限丙");
  befriend(a.user.id, b.user.id);
  befriend(c.user.id, b.user.id);
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 3000);
  await topUp(admin, c.user.id, 3000);
  const base = Date.parse("2026-04-01T12:00:00+08:00");

  // A 把 B 今天的收到额度占满。
  const filled = sendGift(app.db, a.user.id, b.user.id, "rose", "", base, 1314);
  assert.equal(filled.coinAmount, 1314);
  assert.equal(readAccount(b.user.id).balance, COIN_NEW_USER_GIFT + 1314);

  // C 再送 1：收礼上限。
  expectAppError(
    () => sendGift(app.db, c.user.id, b.user.id, "rose", "", base + 1000, 1),
    400,
    "对方今天收到的泡泡币已达上限，明天再送吧",
  );
  // 整笔回滚：C 的礼物价没扣、B 余额不变、没有 C 的 friend_gift 流水。
  assert.equal(readAccount(c.user.id).balance, 3050);
  assert.equal(readAccount(b.user.id).balance, COIN_NEW_USER_GIFT + 1314);
  assert.equal(readFriendGiftTransactions(c.user.id).length, 0);
  assert.equal(
    countRows("SELECT COUNT(*) AS n FROM gifts WHERE from_user_id = ?", c.user.id),
    0,
  );

  // 跨天：C 可以正常送 1，B 的收到额度过期重置。
  const nextDay = sendGift(
    app.db,
    c.user.id,
    b.user.id,
    "rose",
    "第二天",
    base + DAY_MS,
    1,
  );
  assert.equal(nextDay.coinAmount, 1);
  assert.equal(readAccount(b.user.id).balance, COIN_NEW_USER_GIFT + 1315);
});

/* -------------------------------------------------------------------------- */
/* 7. 余额不足                                                                  */
/* -------------------------------------------------------------------------- */

test("7. 余额不足：礼物价 402 / 附赠不够 402，整笔回滚", async () => {
  const admin = await adminAccount();

  // 7-a 礼物价都不够（附带 coinAmount 也一样，先报礼物价 402）。
  const poor = await makeFriendPair("余额不足");
  const poorUserIds = [poor.a.user.id, poor.b.user.id];
  const poorBefore = giftState(poor.pairKey, poor.conversationId, poorUserIds);
  const priceShort = await giftSend(poor.a.token, {
    toUserId: poor.b.user.id,
    giftId: "cake", // 88 币 > 50 新手礼
    coinAmount: 100,
  });
  assert.equal(priceShort.status, 402);
  assert.equal(priceShort.body.error, "还差 38 币，去赚一点再来");
  assert.deepEqual(
    giftState(poor.pairKey, poor.conversationId, poorUserIds),
    poorBefore,
    "402 应该整笔回滚（含懒创建的新手礼账户）",
  );
  assert.equal(readAccount(poor.a.user.id), null);
  assert.equal(readAccount(poor.b.user.id), null);

  // 7-b 礼物价够、附赠不够：N = 附赠 − 扣完礼物价后的余额。
  const pair = await makeFriendPair("附赠不够");
  await topUp(admin, pair.a.user.id, 100); // 150
  const userIds = [pair.a.user.id, pair.b.user.id];
  const before = giftState(pair.pairKey, pair.conversationId, userIds);
  const coinShort = await giftSend(pair.a.token, {
    toUserId: pair.b.user.id,
    giftId: "rose", // 50
    coinAmount: 120, // 扣完礼物价剩 100 → 还差 20
  });
  assert.equal(coinShort.status, 402);
  assert.equal(coinShort.body.error, "还差 20 币，去赚一点再来");
  assert.deepEqual(
    giftState(pair.pairKey, pair.conversationId, userIds),
    before,
    "礼物价和附赠都要整笔回滚",
  );
  assert.equal(readAccount(pair.a.user.id).balance, 150);
  assert.equal(readAccount(pair.a.user.id).lifetime_spent, 0);
  assert.equal(readAccount(pair.b.user.id), null);
});

/* -------------------------------------------------------------------------- */
/* 8. 对方余额上限                                                              */
/* -------------------------------------------------------------------------- */

test("8. 对方余额上限：COIN_MAX_BALANCE 边界与回滚", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("余额上限");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300); // 350
  await topUp(admin, b.user.id, 100); // 150
  // 直接把收礼人余额改到上限差 10（测边界，不靠真实赚币）。
  app.db
    .prepare("UPDATE coin_accounts SET balance = ? WHERE user_id = ?")
    .run(COIN_MAX_BALANCE - 10, b.user.id);

  // 附赠 10 正好到达上限：允许。
  const boundary = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "daisy",
    coinAmount: 10,
  });
  assert.equal(boundary.status, 201, JSON.stringify(boundary.body));
  assert.equal(boundary.body.coinAmount, 10);
  assert.equal(readAccount(b.user.id).balance, COIN_MAX_BALANCE);
  assert.equal(readAccount(a.user.id).balance, 350 - 10 - 10);

  // 再附赠 1：超过上限 → 400，整笔回滚。
  const userIds = [a.user.id, b.user.id];
  const before = giftState(pairKey, conversationId, userIds);
  const rejected = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "candy",
    coinAmount: 1,
  });
  assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
  assert.equal(rejected.body.error, "对方金币余额已达上限，无法继续赠送");
  assert.deepEqual(
    giftState(pairKey, conversationId, userIds),
    before,
    "余额上限失败必须整笔回滚（礼物价 / 礼物 / 流水都不留）",
  );
  assert.equal(readAccount(b.user.id).balance, COIN_MAX_BALANCE);
  assert.equal(readAccount(a.user.id).balance, 330);
  assert.equal(readAccount(a.user.id).lifetime_spent, 20);
});

/* -------------------------------------------------------------------------- */
/* 9. 收礼人首次收附赠（懒创建账户）                                              */
/* -------------------------------------------------------------------------- */

test("9. 收礼人首次收附赠：懒创建 = 50 新手礼 + 附赠；失败不留下账户", async () => {
  const { a, b } = await makeFriendPair("懒创建");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 1000); // 1050
  assert.equal(readAccount(b.user.id), null);

  const sent = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "rose",
    coinAmount: 520,
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const account = readAccount(b.user.id);
  assert.ok(account);
  assert.equal(account.balance, COIN_NEW_USER_GIFT + 520);
  assert.equal(account.lifetime_earned, COIN_NEW_USER_GIFT + 520);
  const tx = app.db
    .prepare(
      "SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY created_at ASC, rowid ASC",
    )
    .all(b.user.id) as any[];
  assert.deepEqual(
    tx.map((row) => row.reason),
    ["new_user_gift", COIN_FRIEND_GIFT_REASON],
  );
  // 新手礼照旧写 coin_daily；附赠不写。
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_daily WHERE user_id = ? AND reason = 'new_user_gift'",
      b.user.id,
    ),
    1,
  );
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_daily WHERE user_id = ? AND reason = ?",
      b.user.id,
      COIN_FRIEND_GIFT_REASON,
    ),
    0,
  );

  // 失败场景（送礼人余额不够附赠）：懒创建的收礼人账户必须一起回滚。
  const poor = await makeFriendPair("懒创建失败");
  await topUp(admin, poor.a.user.id, 100); // 150
  const before = readAccount(poor.b.user.id);
  assert.equal(before, null);
  const failed = await giftSend(poor.a.token, {
    toUserId: poor.b.user.id,
    giftId: "rose",
    coinAmount: 120, // 扣完礼物价剩 100，还差 20
  });
  assert.equal(failed.status, 402);
  assert.equal(failed.body.error, "还差 20 币，去赚一点再来");
  assert.equal(readAccount(poor.b.user.id), null, "失败时不能留下收礼人账户");
  assert.equal(
    countRows(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?",
      poor.b.user.id,
    ),
    0,
    "失败时不能留下收礼人新手礼流水",
  );
});

/* -------------------------------------------------------------------------- */
/* 10. summary.coinSentToday / coinSentRemaining                                */
/* -------------------------------------------------------------------------- */

test("10. summary：coinSentToday / coinSentRemaining 送前 / 送后 / 跨天", async () => {
  const { a, b } = await makeFriendPair("汇总附赠");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 1000); // 1050

  const before = await giftSummary(a.token);
  assert.equal(before.coinGiftMin, GIFT_COIN_MIN);
  assert.equal(before.coinGiftMax, GIFT_COIN_MAX);
  assert.equal(before.coinGiftDailyCap, GIFT_COIN_DAILY_CAP);
  assert.equal(before.coinSentToday, 0);
  assert.equal(before.coinSentRemaining, GIFT_COIN_DAILY_CAP);

  const sent = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "rose",
    coinAmount: 520,
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const after = await giftSummary(a.token);
  assert.equal(after.coinSentToday, 520);
  assert.equal(after.coinSentRemaining, GIFT_COIN_DAILY_CAP - 520);

  // 跨天：昨天的附赠不再计入今天的额度（直接传 now 给 db 层）。
  const tomorrow = Date.now() + DAY_MS;
  const nextDay = getGiftSummary(app.db, a.user.id, tomorrow);
  assert.equal(nextDay.coinSentToday, 0);
  assert.equal(nextDay.coinSentRemaining, GIFT_COIN_DAILY_CAP);

  // 第二天送 100 后再看：今天 100 / 剩余 1214。
  sendGift(app.db, a.user.id, b.user.id, "daisy", "", tomorrow, 100);
  const dayAfter = getGiftSummary(app.db, a.user.id, tomorrow + 1000);
  assert.equal(dayAfter.coinSentToday, 100);
  assert.equal(dayAfter.coinSentRemaining, GIFT_COIN_DAILY_CAP - 100);
});

/* -------------------------------------------------------------------------- */
/* 11. WebSocket                                                               */
/* -------------------------------------------------------------------------- */

test("11. WebSocket：送礼人一条合并 coins:updated；收礼人 friend_gift + message:new", async () => {
  const { a, b } = await makeFriendPair("实时附赠");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 1000); // 1050

  const senderSocket = await openSocket(a.token);
  const receiverSocket = await openSocket(b.token);

  const sent = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "rose",
    note: "实时附赠",
    coinAmount: 520,
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.balance, 480);

  // 送礼人：**一条** coins:updated，delta = −(price + coinAmount)。
  const senderCoins = await senderSocket.next(
    "coins:updated",
    (event: any) => event.reason === "gift_send",
  );
  assert.equal(senderCoins.delta, -570);
  assert.equal(senderCoins.balance, 480);
  assert.equal(senderCoins.reason, "gift_send");
  assert.equal(senderCoins.label, "送出礼物");
  const senderIntimacy = await senderSocket.next("intimacy:updated");
  assert.equal(senderIntimacy.delta, 10);
  assert.equal(senderIntimacy.friend.total, 10);

  // 收礼人：coins:updated（friend_gift / 好友互赠 / +520）+ message:new + intimacy:updated。
  const receiverCoins = await receiverSocket.next(
    "coins:updated",
    (event: any) => event.reason === COIN_FRIEND_GIFT_REASON,
  );
  assert.equal(receiverCoins.delta, 520);
  assert.equal(receiverCoins.balance, COIN_NEW_USER_GIFT + 520);
  assert.equal(receiverCoins.label, "好友互赠");
  const messageEvent = await receiverSocket.next("message:new");
  assert.equal(messageEvent.message.id, sent.body.message.id);
  assert.equal(messageEvent.message.type, "gift");
  const receiverContent = parseGiftMessageContent(messageEvent.message.content);
  assert.ok(receiverContent);
  assert.equal(receiverContent.coinAmount, 520);
  const receiverIntimacy = await receiverSocket.next("intimacy:updated");
  assert.equal(receiverIntimacy.delta, 10);
  assert.equal(receiverIntimacy.friend.userId, a.user.id);
  assert.equal(receiverIntimacy.friend.total, 10);

  // 送礼人只收到一条 coins:updated（没有第二条附赠事件）。
  await sleep(150);
  assert.equal(
    senderSocket.buffered().filter((event) => event.type === "coins:updated").length,
    0,
    "送礼人只应该有 1 条合并后的 coins:updated",
  );

  // 不附赠：送礼人 coins:updated 只含礼物价；收礼人完全没有 coins:updated。
  const plain = await giftSend(a.token, {
    toUserId: b.user.id,
    giftId: "daisy",
  });
  assert.equal(plain.status, 201, JSON.stringify(plain.body));
  const plainCoins = await senderSocket.next(
    "coins:updated",
    (event: any) => event.reason === "gift_send",
  );
  assert.equal(plainCoins.delta, -10);
  assert.equal(plainCoins.balance, 470);
  await sleep(150);
  assert.equal(
    receiverSocket
      .buffered()
      .filter((event) => event.type === "coins:updated").length,
    0,
    "没有附赠时收礼人不应该收到 coins:updated",
  );
});

/* -------------------------------------------------------------------------- */
/* 12. 兼容：老库迁移 / 老 gifts 行 / 旧 6 参调用                                */
/* -------------------------------------------------------------------------- */

test("12. 兼容：老库 ensureColumn 迁移、老 gifts 行 coinAmount=0、旧 6 参 sendGift", async () => {
  const { a, b, conversationId, pairKey } = await makeFriendPair("兼容");
  const admin = await adminAccount();
  await topUp(admin, a.user.id, 300);

  // a) 旧 6 参调用（不传 now 之后的附赠金额）：行为与引入附赠前一致。
  const legacyCall = sendGift(app.db, a.user.id, b.user.id, "daisy", "老调用");
  assert.equal(legacyCall.coinAmount, 0);
  assert.equal(legacyCall.recipientBalance, null);
  assert.equal(legacyCall.record.coinAmount, 0);
  assert.equal(readAccount(b.user.id), null);

  // b) 老 gifts 行（INSERT 不写 coin_amount，走 DEFAULT 0）在 summary / detail 里 coinAmount=0。
  const legacyRowId = `gift_legacy_${randomUUID()}`;
  const legacyCreatedAt = Date.now() - 5000;
  app.db
    .prepare(
      `INSERT INTO gifts
       (id, pair_key, from_user_id, to_user_id, gift_id, price, intimacy,
        note, conversation_id, message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      legacyRowId,
      pairKey,
      a.user.id,
      b.user.id,
      "rose",
      50,
      10,
      "老记录",
      conversationId,
      `m_legacy_${randomUUID()}`,
      legacyCreatedAt,
    );
  const legacyStored = app.db
    .prepare("SELECT * FROM gifts WHERE id = ?")
    .get(legacyRowId) as any;
  assert.equal(Number(legacyStored.coin_amount), 0);
  const summary = await giftSummary(a.token);
  const legacyRecord = summary.recent.find((record: any) => record.id === legacyRowId);
  assert.ok(legacyRecord, "summary 应该包含老礼物行");
  assert.equal(legacyRecord.coinAmount, 0);
  const detail = await giftDetail(a.token, b.user.id);
  const legacyInDetail = detail.body.records.find(
    (record: any) => record.id === legacyRowId,
  );
  assert.ok(legacyInDetail);
  assert.equal(legacyInDetail.coinAmount, 0);

  // c) 真正的老库迁移：手工建一个没有 coin_amount 的 gifts 表，openDb 后补列且老行默认 0。
  const legacyDb = new DatabaseSync(LEGACY_DB);
  legacyDb.exec(`
    CREATE TABLE gifts (
      id TEXT PRIMARY KEY,
      pair_key TEXT NOT NULL,
      from_user_id TEXT NOT NULL,
      to_user_id TEXT NOT NULL,
      gift_id TEXT NOT NULL,
      price INTEGER NOT NULL,
      intimacy INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      conversation_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  legacyDb
    .prepare(
      `INSERT INTO gifts
       (id, pair_key, from_user_id, to_user_id, gift_id, price, intimacy,
        note, conversation_id, message_id, created_at)
       VALUES ('gift_legacy_old_db', 'u_lin:u_su', 'u_lin', 'u_su', 'rose', 50, 10, '', 'c_lin_su', 'm_old', 1)`,
    )
    .run();
  legacyDb.close();

  const migrated = openDb(LEGACY_DB);
  try {
    const columns = migrated.prepare("PRAGMA table_info(gifts)").all() as any[];
    const coinColumn = columns.find((column) => column.name === "coin_amount");
    assert.ok(coinColumn, "老库的 gifts 表应被 ensureColumn 补上 coin_amount");
    assert.equal(coinColumn.notnull, 1);
    assert.equal(String(coinColumn.dflt_value), "0");
    const oldRow = migrated
      .prepare("SELECT * FROM gifts WHERE id = 'gift_legacy_old_db'")
      .get() as any;
    assert.ok(oldRow, "迁移不能丢老数据");
    assert.equal(Number(oldRow.coin_amount), 0);

    // 老行能被 summary / detail 正常读出 coinAmount=0。
    const oldSummary = getGiftSummary(migrated, "u_lin");
    const oldGift = oldSummary.recent.find(
      (record: any) => record.id === "gift_legacy_old_db",
    );
    assert.ok(oldGift, "迁移后的老礼物应出现在 summary.recent");
    assert.equal(oldGift.coinAmount, 0);
    const oldDetail = getGiftFriendDetail(migrated, "u_lin", "u_su");
    const oldDetailGift = oldDetail.records.find(
      (record: any) => record.id === "gift_legacy_old_db",
    );
    assert.ok(oldDetailGift);
    assert.equal(oldDetailGift.coinAmount, 0);
  } finally {
    migrated.close();
  }
});

/* -------------------------------------------------------------------------- */
/* 临时库清理                                                                  */
/* -------------------------------------------------------------------------- */

test("临时库清理：测试数据库文件在 .data 下（不碰 dev.db）", () => {
  assert.ok(TEST_DB.includes(`${path.sep}.data${path.sep}`));
  assert.ok(!TEST_DB.endsWith("dev.db"));
  assert.ok(existsSync(TEST_DB));
});
