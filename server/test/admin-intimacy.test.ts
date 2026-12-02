/**
 * 审核员调整亲密度服务端单测（ADMIN_INTIMACY_SPEC.md / shared/gifts.ts）。
 *
 * 覆盖：
 *  - 权限：非管理员访问三个亲密度接口一律 403（文案复用审核中心），且不写任何数据；
 *  - 当前亲密度：初始 0 / Lv.1；不要求是好友也能看、能调；
 *  - 增加：total 累加、等级换算、审计行（谁 / 哪两个人 / 方式 / 数值 / 前后值 / 备注）；
 *  - 恢复：可升可降、恢复到 0、当前值相同时 400「不需要恢复」；
 *  - 封顶：add 超过 99999 按上限封顶，审计里的 amount 是实际增加量；到顶后 400；
 *  - 校验：方式 / 两个人 / 数值 / 备注的顺序与文案逐条（复用 shared 校验函数）；
 *  - 无副作用：不写 gifts / 消息 / 金币流水 / gift_intimacy_daily，也不改变双方余额；
 *  - 不占礼物每日上限：审核员加 50 后照样能送 +10 的礼物（todayGained 从 10 开始算）；
 *  - 实时：好友双方各自收到 intimacy:updated（各自视角、reason、正负 delta）；
 *    不是好友时双方都不推；
 *  - 最近调整：按时间倒序、before 游标翻页不重不漏；
 *  - 限流：一分钟内超过 ADMIN_INTIMACY_PER_MINUTE 次 → 429。
 *
 * 测试用 .data/admin-intimacy-backend-*.db 临时库 + 8831 端口（可用
 * ADMIN_INTIMACY_TEST_PORT 覆盖，被占用时回退随机端口），不碰 .data/dev.db 和 8787/8788。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import { adjustAdminIntimacy, giftCoins } from "../src/db.ts";
import { AI_ASSISTANT_USER_ID } from "../../shared/aiUser.ts";
import {
  ADMIN_INTIMACY_MAX,
  ADMIN_INTIMACY_PER_MINUTE,
  GIFT_DAILY_CAP,
  giftPairKey,
  intimacyStatus,
} from "../../shared/gifts.ts";

const TEST_PASSWORD = "test-pass-123";
const TEST_PORT = Number(process.env.ADMIN_INTIMACY_TEST_PORT ?? 8831);

const workspaceRoot = path.resolve(import.meta.dirname, "../..");
const tmpDir = path.join(workspaceRoot, ".data");
mkdirSync(tmpDir, { recursive: true });
const TEST_DB = path.join(
  tmpDir,
  `admin-intimacy-backend-${process.pid}-${Date.now()}.db`,
);

type Account = {
  token: string;
  user: { id: string; name: string; phone: string };
};

let app: ReturnType<typeof createApp>;
let base = "";
let userSeq = 0;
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

/** 注册一个全新账号（每个用例用全新账号，避免限流 / 亲密度互相污染）。 */
async function registerFresh(name: string): Promise<Account> {
  userSeq += 1;
  const phone = `136${String(20_000_000 + userSeq).padStart(8, "0")}`;
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  const payload: any = await response.json();
  assert.equal(response.status, 200, `注册失败：${JSON.stringify(payload)}`);
  return payload as Account;
}

/** 注册一个全新账号并直接提权成审核员（避免共用演示审核员撞 60 次/分钟限流）。 */
async function registerFreshAdmin(name: string): Promise<Account> {
  const account = await registerFresh(name);
  app.db
    .prepare("UPDATE users SET is_admin = 1 WHERE id = ?")
    .run(account.user.id);
  return account;
}

/** 一次失败请求前后逐项对比的状态快照（证明校验前拦截 / 事务回滚）。 */
function stateOf(userIds: string[], pairKey: string): {
  total: number;
  audits: number;
  gifts: number;
  daily: number;
  accounts: boolean[];
  transactions: number[];
  messages: number;
} {
  const counts = dbCounts();
  return {
    total: Number(
      (
        app.db
          .prepare("SELECT total FROM gift_intimacy WHERE pair_key = ?")
          .get(pairKey) as any
      )?.total ?? 0,
    ),
    audits: counts.audits,
    gifts: counts.gifts,
    daily: counts.daily,
    accounts: userIds.map((userId) =>
      Boolean(
        app.db
          .prepare("SELECT 1 AS ok FROM coin_accounts WHERE user_id = ?")
          .get(userId),
      ),
    ),
    transactions: userIds.map(
      (userId) =>
        (
          app.db
            .prepare(
              "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ?",
            )
            .get(userId) as any
        )?.n ?? 0,
    ),
    messages: counts.messages,
  };
}

function dbCounts(): {
  audits: number;
  gifts: number;
  daily: number;
  messages: number;
} {
  return {
    audits:
      (app.db.prepare("SELECT COUNT(*) AS n FROM intimacy_adjustments").get() as any)
        ?.n ?? 0,
    gifts: (app.db.prepare("SELECT COUNT(*) AS n FROM gifts").get() as any)?.n ?? 0,
    daily:
      (
        app.db
          .prepare("SELECT COUNT(*) AS n FROM gift_intimacy_daily")
          .get() as any
      )?.n ?? 0,
    messages:
      (
        app.db
          .prepare("SELECT COUNT(*) AS n FROM messages WHERE type = 'gift'")
          .get() as any
      )?.n ?? 0,
  };
}

/** 直接建一条单聊会话（好友 = 有 direct 会话；测试库里不跑加好友流程）。 */
function befriend(aId: string, bId: string): string {
  const conversationId = `c_admin_intimacy_${randomUUID()}`;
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

async function makePair(label = "亲密度"): Promise<{
  a: Account;
  b: Account;
  pairKey: string;
}> {
  const a = await registerFresh(`${label}甲`);
  const b = await registerFresh(`${label}乙`);
  return { a, b, pairKey: giftPairKey(a.user.id, b.user.id) };
}

function pairUrl(aId: string, bId: string): string {
  return `/api/admin/intimacy/pair?userA=${encodeURIComponent(aId)}&userB=${encodeURIComponent(bId)}`;
}

function adjust(
  token: string,
  body: unknown,
): Promise<{ status: number; body: any }> {
  return api(token, "POST", "/api/admin/intimacy", body);
}

function history(
  token: string,
  query = "",
): Promise<{ status: number; body: any }> {
  return api(token, "GET", `/api/admin/intimacy/adjustments${query}`);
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
    await listen(TEST_PORT);
  } catch {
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
/* 1. 权限                                                                      */
/* -------------------------------------------------------------------------- */

test("权限：非管理员访问三个亲密度接口一律 403，且不写任何数据", async () => {
  const normal = await registerFresh("普通用户");
  const { a, b, pairKey } = await makePair("权限");
  const before = stateOf([a.user.id, b.user.id], pairKey);

  const pairResponse = await api(normal.token, "GET", pairUrl(a.user.id, b.user.id));
  assert.equal(pairResponse.status, 403);
  assert.equal(pairResponse.body.error, "只有审核员可以访问审核中心");

  const adjustResponse = await adjust(normal.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 10,
  });
  assert.equal(adjustResponse.status, 403);
  assert.equal(adjustResponse.body.error, "只有审核员可以访问审核中心");

  const historyResponse = await history(normal.token);
  assert.equal(historyResponse.status, 403);
  assert.equal(historyResponse.body.error, "只有审核员可以访问审核中心");

  assert.deepEqual(stateOf([a.user.id, b.user.id], pairKey), before);
});

/* -------------------------------------------------------------------------- */
/* 2. 当前亲密度（不要求好友）                                                  */
/* -------------------------------------------------------------------------- */

test("当前亲密度：初始 0 / Lv.1；不是好友也能看；排序稳定、字段完整", async () => {
  const admin = await registerFreshAdmin("审核员A");
  const { a, b } = await makePair("初始");

  const response = await api(admin.token, "GET", pairUrl(a.user.id, b.user.id));
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const pair = response.body.pair;
  assert.equal(pair.pairKey, giftPairKey(a.user.id, b.user.id));
  assert.ok(pair.userA.id < pair.userB.id, "userA / userB 应按 user id 排序");
  assert.deepEqual(
    [pair.userA.id, pair.userB.id].sort(),
    [a.user.id, b.user.id].sort(),
  );
  assert.equal(pair.userA.phone.length, 11);
  assert.equal(pair.total, 0);
  assert.equal(pair.level, 1);
  assert.equal(pair.levelName, "初识");
  assert.equal(pair.levelIcon, "🌱");
  assert.equal(pair.nextLevelAt, 20);
  assert.equal(pair.remaining, 20);
  assert.equal(pair.progress, 0);
  assert.equal(pair.todayGained, 0);
  assert.equal(pair.dailyCap, GIFT_DAILY_CAP);
  assert.equal(pair.friend, false, "没有单聊会话时不是好友");
  assert.equal(pair.blocked, false);
  assert.equal(pair.maxTotal, ADMIN_INTIMACY_MAX);

  // 换顺序请求，pairKey / 排序保持一致。
  const reversed = await api(admin.token, "GET", pairUrl(b.user.id, a.user.id));
  assert.equal(reversed.status, 200);
  assert.equal(reversed.body.pair.pairKey, pair.pairKey);
  assert.equal(reversed.body.pair.userA.id, pair.userA.id);

  // 参数校验。
  const missing = await api(admin.token, "GET", "/api/admin/intimacy/pair?userA=" + a.user.id);
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, "请选择两个人");
  const same = await api(admin.token, "GET", pairUrl(a.user.id, a.user.id));
  assert.equal(same.status, 400);
  assert.equal(same.body.error, "不能选择同一个人");
  const ghost = await api(admin.token, "GET", pairUrl(a.user.id, "u_ghost"));
  assert.equal(ghost.status, 404);
  assert.equal(ghost.body.error, "用户不存在");
  const ai = await api(admin.token, "GET", pairUrl(a.user.id, AI_ASSISTANT_USER_ID));
  assert.equal(ai.status, 404);
  assert.equal(ai.body.error, "用户不存在");
});

/* -------------------------------------------------------------------------- */
/* 3. 增加亲密度 + 审计                                                         */
/* -------------------------------------------------------------------------- */

test("增加亲密度：201、累计与等级正确、审计齐备、没有任何礼物 / 金币 / 消息副作用", async () => {
  const admin = await registerFreshAdmin("审核员B");
  const { a, b, pairKey } = await makePair("增加");
  const before = stateOf([a.user.id, b.user.id], pairKey);

  const response = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 50,
    note: "客服补偿  漏加的礼物",
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const result = response.body;
  assert.equal(result.adjustment.mode, "add");
  assert.equal(result.adjustment.amount, 50);
  assert.equal(result.adjustment.beforeTotal, 0);
  assert.equal(result.adjustment.afterTotal, 50);
  assert.equal(result.adjustment.note, "客服补偿 漏加的礼物", "备注应折叠连续空白");
  assert.equal(result.adjustment.adminUserId, admin.user.id);
  assert.equal(result.adjustment.adminName, admin.user.name);
  assert.equal(result.pair.total, 50);
  assert.equal(result.pair.level, 2);
  assert.equal(result.pair.levelName, "熟络");
  assert.equal(result.pair.todayGained, 0, "审核员调整不占礼物每日上限");

  // gift_intimacy 落库（双向一个数）。
  const row = app.db
    .prepare("SELECT * FROM gift_intimacy WHERE pair_key = ?")
    .get(pairKey) as any;
  assert.ok(row);
  assert.equal(row.total, 50);
  assert.deepEqual([row.user_a, row.user_b].sort(), [a.user.id, b.user.id].sort());

  // 审计行。
  const audit = app.db
    .prepare("SELECT * FROM intimacy_adjustments WHERE id = ?")
    .get(result.adjustment.id) as any;
  assert.ok(audit);
  assert.equal(audit.admin_user_id, admin.user.id);
  assert.equal(audit.pair_key, pairKey);
  assert.equal(audit.mode, "add");
  assert.equal(audit.amount, 50);
  assert.equal(audit.before_total, 0);
  assert.equal(audit.after_total, 50);
  assert.equal(audit.note, "客服补偿 漏加的礼物");

  // 无副作用：礼物 / 礼物消息 / 金币账户与流水 / 每日礼物累计都不变。
  const after = stateOf([a.user.id, b.user.id], pairKey);
  assert.equal(after.gifts, before.gifts);
  assert.equal(after.messages, before.messages);
  assert.equal(after.daily, before.daily);
  assert.deepEqual(after.accounts, before.accounts);
  assert.deepEqual(after.transactions, before.transactions);
  assert.equal(after.audits, before.audits + 1);

  // 双方礼物总览里都不出现对方（不是好友），也没有礼物记录。
  const summaryA = await api(a.token, "GET", "/api/gifts/summary");
  assert.equal(summaryA.status, 200);
  assert.equal(summaryA.body.friends.length, 0);
  assert.equal(summaryA.body.recent.length, 0);
});

/* -------------------------------------------------------------------------- */
/* 4. 恢复亲密度                                                                */
/* -------------------------------------------------------------------------- */

test("恢复亲密度：可升可降、可恢复到 0；当前值相同时 400，不值得写审计", async () => {
  const admin = await registerFreshAdmin("审核员C");
  const { a, b, pairKey } = await makePair("恢复");

  const up = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 30,
  });
  assert.equal(up.status, 201);

  // 恢复（升）：50 → 500。
  const raised = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "restore",
    amount: 500,
    note: "找回历史值",
  });
  assert.equal(raised.status, 201, JSON.stringify(raised.body));
  assert.equal(raised.body.pair.total, 500);
  assert.equal(raised.body.adjustment.mode, "restore");
  assert.equal(raised.body.adjustment.amount, 500);
  assert.equal(raised.body.adjustment.beforeTotal, 30);
  assert.equal(raised.body.adjustment.afterTotal, 500);
  assert.equal(raised.body.pair.level, 5);
  assert.equal(raised.body.pair.levelName, "知己");

  // 恢复（降）：500 → 120。
  const lowered = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "restore",
    amount: 120,
    note: "多改了，恢复回去",
  });
  assert.equal(lowered.status, 201, JSON.stringify(lowered.body));
  assert.equal(lowered.body.pair.total, 120);
  assert.equal(lowered.body.adjustment.beforeTotal, 500);

  // 恢复到当前值：400，且不写审计。
  const auditsBefore = dbCounts().audits;
  const same = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "restore",
    amount: 120,
  });
  assert.equal(same.status, 400);
  assert.equal(same.body.error, "这对用户的亲密度已经是 120 了，不需要恢复");
  assert.equal(dbCounts().audits, auditsBefore);

  // 恢复到 0：保留 gift_intimacy 行，total=0，等级回 Lv.1。
  const zero = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "restore",
    amount: 0,
  });
  assert.equal(zero.status, 201, JSON.stringify(zero.body));
  assert.equal(zero.body.pair.total, 0);
  assert.equal(zero.body.pair.level, 1);
  const row = app.db
    .prepare("SELECT total FROM gift_intimacy WHERE pair_key = ?")
    .get(pairKey) as any;
  assert.equal(row.total, 0);

  // 历史记录按时间倒序（最新一条是 restore 0）。
  const list = await history(admin.token, "?limit=5");
  assert.equal(list.status, 200);
  assert.equal(list.body.adjustments[0].mode, "restore");
  assert.equal(list.body.adjustments[0].afterTotal, 0);
});

/* -------------------------------------------------------------------------- */
/* 5. 封顶                                                                      */
/* -------------------------------------------------------------------------- */

test("封顶：add 超过 99999 按上限封顶，审计 amount 是实际增加量；到顶后 400", async () => {
  const admin = await registerFreshAdmin("审核员D");
  const { a, b } = await makePair("封顶");

  const first = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: ADMIN_INTIMACY_MAX - 10,
  });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.pair.total, ADMIN_INTIMACY_MAX - 10);

  const capped = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 50,
  });
  assert.equal(capped.status, 201, JSON.stringify(capped.body));
  assert.equal(capped.body.pair.total, ADMIN_INTIMACY_MAX);
  assert.equal(capped.body.adjustment.amount, 10, "实际只加了 10");
  assert.equal(capped.body.adjustment.beforeTotal, ADMIN_INTIMACY_MAX - 10);
  assert.equal(capped.body.adjustment.afterTotal, ADMIN_INTIMACY_MAX);

  const auditsBefore = dbCounts().audits;
  const full = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 1,
  });
  assert.equal(full.status, 400);
  assert.equal(full.body.error, "这对用户的亲密度已达上限，无法继续增加");
  assert.equal(dbCounts().audits, auditsBefore);
});

/* -------------------------------------------------------------------------- */
/* 6. 校验顺序与文案                                                            */
/* -------------------------------------------------------------------------- */

test("校验：方式 / 两个人 / 数值 / 备注逐条；失败时状态不变", async () => {
  const admin = await registerFreshAdmin("审核员E");
  const { a, b, pairKey } = await makePair("校验");
  const before = stateOf([a.user.id, b.user.id], pairKey);

  const cases: Array<{ body: any; status: number; error: string }> = [
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "x", amount: 1 },
      status: 400,
      error: "调整方式不正确",
    },
    {
      body: { userBId: b.user.id, mode: "add", amount: 1 },
      status: 400,
      error: "请选择两个人",
    },
    {
      body: { userAId: a.user.id, userBId: a.user.id, mode: "add", amount: 1 },
      status: 400,
      error: "不能选择同一个人",
    },
    {
      body: { userAId: "u_ghost", userBId: b.user.id, mode: "add", amount: 1 },
      status: 404,
      error: "用户不存在",
    },
    {
      body: {
        userAId: AI_ASSISTANT_USER_ID,
        userBId: b.user.id,
        mode: "add",
        amount: 1,
      },
      status: 404,
      error: "用户不存在",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add", amount: 0 },
      status: 400,
      error: "一次至少增加 1 点亲密度",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add", amount: -5 },
      status: 400,
      error: "一次至少增加 1 点亲密度",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add", amount: 1.5 },
      status: 400,
      error: "亲密度必须是整数",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add", amount: "abc" },
      status: 400,
      error: "亲密度格式不正确",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add", amount: "" },
      status: 400,
      error: "请输入要增加的亲密度",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add" },
      status: 400,
      error: "请输入要增加的亲密度",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add", amount: ADMIN_INTIMACY_MAX + 1 },
      status: 400,
      error: `一次最多调整 ${ADMIN_INTIMACY_MAX} 点亲密度`,
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "restore", amount: -1 },
      status: 400,
      error: "亲密度不能小于 0",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "restore", amount: 1.5 },
      status: 400,
      error: "亲密度必须是整数",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "restore" },
      status: 400,
      error: "请输入要恢复到的亲密度",
    },
    {
      body: { userAId: a.user.id, userBId: b.user.id, mode: "add", amount: 1, note: "字".repeat(31) },
      status: 400,
      error: "备注最多 30 个字",
    },
  ];

  for (const item of cases) {
    const response = await adjust(admin.token, item.body);
    assert.equal(
      response.status,
      item.status,
      `${JSON.stringify(item.body)} → ${JSON.stringify(response.body)}`,
    );
    assert.equal(response.body.error, item.error);
  }
  assert.deepEqual(stateOf([a.user.id, b.user.id], pairKey), before);

  // 30 字备注合法；纯空白备注按无备注处理。
  const thirty = "字".repeat(30);
  const ok = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 1,
    note: thirty,
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.adjustment.note, thirty);
  const blank = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 1,
    note: "   ",
  });
  assert.equal(blank.status, 201);
  assert.equal(blank.body.adjustment.note, "");
});

/* -------------------------------------------------------------------------- */
/* 7. 不占礼物每日上限                                                          */
/* -------------------------------------------------------------------------- */

test("不占礼物每日上限：审核员 +50 后，双方照常能送 +10 的礼物", async () => {
  const admin = await registerFreshAdmin("审核员F");
  const { a, b, pairKey } = await makePair("日上限");
  befriend(a.user.id, b.user.id);

  // 先给 A 充点币（送礼物要花 50）。
  giftCoins(app.db, admin.user.id, a.user.id, 300, "测试充值");

  const added = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 50,
  });
  assert.equal(added.status, 201);
  assert.equal(added.body.pair.todayGained, 0);

  const sent = await api(a.token, "POST", "/api/gifts/send", {
    toUserId: b.user.id,
    giftId: "rose",
    note: "审核员加过亲密度，照常送",
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.intimacy.total, 60);
  assert.equal(sent.body.intimacy.todayGained, 10);
  assert.equal(sent.body.intimacy.todayRemaining, GIFT_DAILY_CAP - 10);

  const dailyRow = app.db
    .prepare("SELECT gained FROM gift_intimacy_daily WHERE pair_key = ?")
    .get(pairKey) as any;
  assert.equal(dailyRow.gained, 10, "每日累计只算礼物，不算审核员调整");
});

/* -------------------------------------------------------------------------- */
/* 8. 实时推送                                                                  */
/* -------------------------------------------------------------------------- */

test("实时：好友双方各自收到 intimacy:updated（各自视角、reason、正负 delta）", async () => {
  const admin = await registerFreshAdmin("审核员G");
  const { a, b } = await makePair("实时");
  befriend(a.user.id, b.user.id);

  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  const added = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 30,
  });
  assert.equal(added.status, 201);

  const eventA = await socketA.next("intimacy:updated");
  assert.equal(eventA.reason, "admin_add");
  assert.equal(eventA.delta, 30);
  assert.equal(eventA.giftFromUserId, admin.user.id);
  assert.equal(eventA.friend.userId, b.user.id);
  assert.equal(eventA.friend.total, 30);

  const eventB = await socketB.next("intimacy:updated");
  assert.equal(eventB.reason, "admin_add");
  assert.equal(eventB.delta, 30);
  assert.equal(eventB.friend.userId, a.user.id);
  assert.equal(eventB.friend.total, 30);

  // 恢复调低：delta 为负数，客户端只认 friend 快照，不会因为负数出错。
  const restored = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "restore",
    amount: 5,
  });
  assert.equal(restored.status, 201);

  const loweredA = await socketA.next(
    "intimacy:updated",
    (event: any) => event.reason === "admin_restore",
  );
  assert.equal(loweredA.delta, -25);
  assert.equal(loweredA.friend.total, 5);
  const loweredB = await socketB.next(
    "intimacy:updated",
    (event: any) => event.reason === "admin_restore",
  );
  assert.equal(loweredB.delta, -25);
  assert.equal(loweredB.friend.total, 5);
});

test("实时：不是好友时双方都不收到 intimacy:updated（亲密度保留但界面无入口）", async () => {
  const admin = await registerFreshAdmin("审核员H");
  const { a, b } = await makePair("非好友实时");
  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  const response = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 10,
  });
  assert.equal(response.status, 201);
  await sleep(150);
  assert.equal(
    socketA.buffered().some((event: any) => event.type === "intimacy:updated"),
    false,
  );
  assert.equal(
    socketB.buffered().some((event: any) => event.type === "intimacy:updated"),
    false,
  );
});

/* -------------------------------------------------------------------------- */
/* 9. 最近调整（分页）                                                          */
/* -------------------------------------------------------------------------- */

test("最近调整：按时间倒序、before 游标翻页不重不漏、含双方与审核员昵称", async () => {
  const admin = await registerFreshAdmin("审核员I");
  const { a, b } = await makePair("分页");
  // 历史接口是全局的（不按审核员过滤）：先清掉其它用例的审计行，
  // 分页断言只看到本用例的 3 笔。
  app.db.exec("DELETE FROM intimacy_adjustments");
  const baseTime = Date.now() + 60_000;

  for (let index = 1; index <= 3; index += 1) {
    adjustAdminIntimacy(
      app.db,
      admin.user.id,
      a.user.id,
      b.user.id,
      "add",
      10 * index,
      `第 ${index} 笔`,
      baseTime + index * 1000,
    );
  }

  const first = await history(admin.token, "?limit=2");
  assert.equal(first.status, 200);
  assert.equal(first.body.adjustments.length, 2);
  assert.equal(first.body.adjustments[0].note, "第 3 笔");
  assert.equal(first.body.adjustments[1].note, "第 2 笔");
  assert.ok(first.body.before);
  assert.equal(first.body.adjustments[0].adminName, admin.user.name);
  assert.deepEqual(
    [first.body.adjustments[0].userAName, first.body.adjustments[0].userBName].sort(),
    [a.user.name, b.user.name].sort(),
  );

  const second = await history(
    admin.token,
    `?limit=2&before=${first.body.before}`,
  );
  assert.equal(second.status, 200);
  assert.equal(second.body.adjustments.length, 1);
  assert.equal(second.body.adjustments[0].note, "第 1 笔");
  assert.equal(second.body.before, undefined);

  // 两页拼起来正好是 3 条，无重复。
  const ids = [
    ...first.body.adjustments.map((item: any) => item.id),
    ...second.body.adjustments.map((item: any) => item.id),
  ];
  assert.equal(new Set(ids).size, 3);
});

/* -------------------------------------------------------------------------- */
/* 10. 限流                                                                     */
/* -------------------------------------------------------------------------- */

test(`限流：一分钟内超过 ${ADMIN_INTIMACY_PER_MINUTE} 次 → 429`, async () => {
  const admin = await registerFreshAdmin("审核员J");
  const { a, b } = await makePair("限流");

  for (let index = 0; index < ADMIN_INTIMACY_PER_MINUTE; index += 1) {
    const response = await adjust(admin.token, {
      userAId: a.user.id,
      userBId: b.user.id,
      mode: "add",
      amount: 1,
    });
    assert.equal(
      response.status,
      201,
      `第 ${index + 1} 次应该成功：${JSON.stringify(response.body)}`,
    );
  }

  const limited = await adjust(admin.token, {
    userAId: a.user.id,
    userBId: b.user.id,
    mode: "add",
    amount: 1,
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error, "调整亲密度太频繁了，休息一下");
  assert.equal(
    Number(
      (
        app.db
          .prepare("SELECT total FROM gift_intimacy WHERE pair_key = ?")
          .get(giftPairKey(a.user.id, b.user.id)) as any
      )?.total ?? 0,
    ),
    ADMIN_INTIMACY_PER_MINUTE,
  );
});

/* -------------------------------------------------------------------------- */
/* 11. 等级换算与共享纯函数                                                       */
/* -------------------------------------------------------------------------- */

test("等级换算：调整后 level / levelName / 进度与 shared.intimacyStatus 完全一致", async () => {
  const admin = await registerFreshAdmin("审核员K");
  const { a, b } = await makePair("等级");
  for (const amount of [20, 40, 80, 160, 300, 600, 400]) {
    const response = await adjust(admin.token, {
      userAId: a.user.id,
      userBId: b.user.id,
      mode: "add",
      amount,
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const total = response.body.pair.total;
    const status = intimacyStatus(total);
    assert.equal(response.body.pair.level, status.level);
    assert.equal(response.body.pair.levelName, status.levelName);
    assert.equal(response.body.pair.levelIcon, status.levelIcon);
    assert.equal(response.body.pair.progress, status.progress);
    assert.equal(response.body.pair.remaining, status.remaining);
    assert.equal(response.body.pair.nextLevelAt, status.nextLevelAt);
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
