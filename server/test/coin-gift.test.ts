/**
 * 审核员送币服务端单测（dsh-scratchpad/coin-gift-contract.md §五 5.1 / COIN_GIFT_SPEC.md）。
 *
 * 覆盖：
 *  - 权限：非管理员访问三个送币接口一律 403（文案复用审核中心）；
 *  - 送币成功：201、收币人 50 新手礼 + 赠送金额、审核员自己余额不变；
 *  - 审计：coin_gifts 落库（谁 / 给谁 / 多少 / 备注 / 时间），收币人明细
 *    reason='admin_gift'、label='审核员赠送'、备注写进 detail、ref 指回审计 id；
 *    送币不写 coin_daily（不占每日任务上限、不进「今日赚币」）；
 *  - 金额校验：0 / -1 / 1.5 / 1000000 / "abc" / 空 / 缺省 → 400，文案与 shared 完全一致；
 *  - 目标校验：缺 toUserId → 400；不存在的用户 / 系统 AI 账号 → 404「用户不存在」；
 *  - 备注：31 字 400、30 字通过；空白备注按无备注处理；
 *  - 余额上限：对方余额 9,999,999 时 400，正好补到上限时允许；
 *  - 送币面板余额接口：未开通账户 balance=0 且不会提前发新手礼；开通后返回真实余额；
 *  - 最近送出：按 created_at 倒序，before 游标翻页不重不漏；
 *  - 实时推送：收币人 WebSocket 收到 coins:updated { reason:"admin_gift", label:"审核员赠送", delta }；
 *  - 送给自己：允许，自己余额也加币并留审计。
 *
 * 测试用 .data/coin-gift-backend-*.db 临时库 + 8827 端口（被占用时回退随机端口），
 * 不碰 .data/dev.db 和 8787/8788。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import { giftCoins } from "../src/db.ts";
import { AI_ASSISTANT_USER_ID } from "../../shared/aiUser.ts";
import {
  COIN_ADMIN_GIFT_REASON,
  COIN_GIFT_MAX,
  COIN_GIFT_MIN,
  COIN_GIFT_NOTE_MAX,
  COIN_MAX_BALANCE,
  COIN_NEW_USER_GIFT,
  validateCoinGiftAmount,
  validateCoinGiftNote,
} from "../../shared/coins.ts";

const TEST_PASSWORD = "test-pass-123";
const COIN_GIFT_TEST_PORT = Number(process.env.COIN_GIFT_TEST_PORT ?? 8827);

const workspaceRoot = path.resolve(import.meta.dirname, "../..");
const tmpDir = path.join(workspaceRoot, ".data");
mkdirSync(tmpDir, { recursive: true });
const TEST_DB = path.join(
  tmpDir,
  `coin-gift-backend-${process.pid}-${Date.now()}.db`,
);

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
  close: () => void;
};

/* -------------------------------------------------------------------------- */
/* 基础工具                                                                    */
/* -------------------------------------------------------------------------- */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
        name: `送币测试 ${phone.slice(-4)}`,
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

/** 每个用例用全新账号，避免每日上限 / 账户状态互相污染。 */
async function loginFresh(): Promise<{ token: string; user: any }> {
  userSeq += 1;
  const phone = `139${String(10_000_000 + userSeq).padStart(8, "0")}`;
  return login(phone);
}

/** 新建一个账号并直接提权成审核员（契约 §5.1 指定的提权方式）。 */
async function loginFreshAdmin(): Promise<{ token: string; user: any }> {
  const account = await loginFresh();
  app.db
    .prepare("UPDATE users SET is_admin = 1 WHERE id = ?")
    .run(account.user.id);
  return account;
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

async function coinSummary(token: string): Promise<any> {
  const response = await api(token, "GET", "/api/coins/summary");
  assert.equal(response.status, 200);
  return response.body;
}

async function coinTransactions(token: string, limit = 50): Promise<any> {
  const response = await api(token, "GET", `/api/coins/transactions?limit=${limit}`);
  assert.equal(response.status, 200);
  return response.body;
}

/** 送币接口（POST /api/admin/coins/gifts）：统一走 HTTP，验证真实路由行为。 */
function postGift(
  token: string,
  body: unknown,
): Promise<{ status: number; body: any }> {
  return api(token, "POST", "/api/admin/coins/gifts", body);
}

/** 读取收币人账户行（不存在时返回 null）。 */
function readCoinAccount(userId: string): any | null {
  return (
    (app.db
      .prepare("SELECT * FROM coin_accounts WHERE user_id = ?")
      .get(userId) as any) ?? null
  );
}

function countCoinGifts(userId?: string): number {
  const row = (
    userId === undefined
      ? app.db.prepare("SELECT COUNT(*) AS n FROM coin_gifts").get()
      : app.db
          .prepare("SELECT COUNT(*) AS n FROM coin_gifts WHERE to_user_id = ?")
          .get(userId)
  ) as any;
  return Number(row?.n ?? 0);
}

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

test.before(async () => {
  app = createApp({ dbPath: TEST_DB });
  try {
    await listen(COIN_GIFT_TEST_PORT);
  } catch {
    // 端口被占用（例如 Lead 的 8827 演示服务）时回退随机端口。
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
/* 权限                                                                        */
/* -------------------------------------------------------------------------- */

test("非管理员：三个送币接口一律 403，文案复用审核中心权限提示", async () => {
  const normal = await loginFresh();
  const target = await loginFresh();

  const forbidden = "只有审核员可以访问审核中心";

  const create = await postGift(normal.token, {
    toUserId: target.user.id,
    amount: 1,
  });
  assert.equal(create.status, 403);
  assert.equal(create.body.error, forbidden);

  const history = await api(normal.token, "GET", "/api/admin/coins/gifts");
  assert.equal(history.status, 403);
  assert.equal(history.body.error, forbidden);

  const balance = await api(
    normal.token,
    "GET",
    `/api/admin/users/${target.user.id}/coins`,
  );
  assert.equal(balance.status, 403);
  assert.equal(balance.body.error, forbidden);

  // 非管理员尝试也绝不能真的加币 / 留审计。
  assert.equal(readCoinAccount(target.user.id), null);
  assert.equal(countCoinGifts(target.user.id), 0);
});

/* -------------------------------------------------------------------------- */
/* 送币成功 + 审计 + 明细                                                       */
/* -------------------------------------------------------------------------- */

test("送 100 币：201、对方 150（新手礼 50 + 100）、审核员余额不变、审计与明细完整", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  // 先打开一次金币中心，取得审核员自己的基线余额（50 新手礼）。
  const beforeAdmin = await coinSummary(admin.token);
  assert.equal(beforeAdmin.balance, COIN_NEW_USER_GIFT);

  const sent = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 100,
    note: "客服补偿",
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.balance, COIN_NEW_USER_GIFT + 100);
  assert.equal(sent.body.coinName, "泡泡币");

  // 返回的审计记录字段齐全。
  const gift = sent.body.gift;
  assert.equal(typeof gift.id, "string");
  assert.match(gift.id, /^cg_/);
  assert.equal(gift.fromUserId, admin.user.id);
  assert.equal(gift.fromName, admin.user.name);
  assert.equal(gift.toUserId, target.user.id);
  assert.equal(gift.toName, target.user.name);
  assert.equal(gift.amount, 100);
  assert.equal(gift.note, "客服补偿");
  assert.equal(typeof gift.createdAt, "number");

  // 收币人：50 新手礼 + 100 = 150；新手礼只发一次。
  const targetSummary = await coinSummary(target.token);
  assert.equal(targetSummary.balance, 150);
  assert.equal(targetSummary.lifetimeEarned, 150);
  assert.equal(targetSummary.newUserGift.claimed, true);
  // 送币是系统发放，不算「今天赚的」，也不占每日任务上限。
  assert.equal(targetSummary.todayEarned, 0);
  assert.equal(
    targetSummary.rules.some((rule: any) => rule.id === "admin_gift"),
    false,
    "admin_gift 不能混进赚币规则列表",
  );

  // 审核员自己余额不变（系统发放，不扣自己的币）。
  const afterAdmin = await coinSummary(admin.token);
  assert.equal(afterAdmin.balance, beforeAdmin.balance);
  const adminTx = await coinTransactions(admin.token);
  assert.equal(adminTx.items.length, 1);
  assert.equal(adminTx.items[0].reason, "new_user_gift");

  // 收币人明细：reason=admin_gift、label=审核员赠送、备注进 detail、ref 指回审计 id。
  const targetTx = await coinTransactions(target.token);
  const giftTx = targetTx.items.find(
    (item: any) => item.reason === COIN_ADMIN_GIFT_REASON,
  );
  assert.ok(giftTx, "收币人明细里缺少 admin_gift");
  assert.equal(giftTx.amount, 100);
  assert.equal(giftTx.balanceAfter, 150);
  assert.equal(giftTx.label, "审核员赠送");
  assert.match(String(giftTx.detail), new RegExp(admin.user.name));
  assert.match(String(giftTx.detail), /客服补偿/);
  const txRow = app.db
    .prepare(
      "SELECT ref FROM coin_transactions WHERE user_id = ? AND reason = 'admin_gift'",
    )
    .get(target.user.id) as any;
  assert.equal(txRow.ref, `admin_gift:${gift.id}`);

  // coin_gifts 审计行与返回值一致。
  const auditRow = app.db
    .prepare("SELECT * FROM coin_gifts WHERE id = ?")
    .get(gift.id) as any;
  assert.ok(auditRow, "coin_gifts 缺少审计行");
  assert.equal(auditRow.from_user_id, admin.user.id);
  assert.equal(auditRow.to_user_id, target.user.id);
  assert.equal(auditRow.amount, 100);
  assert.equal(auditRow.note, "客服补偿");
  assert.equal(auditRow.created_at, gift.createdAt);

  // 送币不写 coin_daily：不占每日任务上限，也不进「今日赚币」。
  const dailyRow = app.db
    .prepare(
      "SELECT COUNT(*) AS n FROM coin_daily WHERE user_id = ? AND reason = 'admin_gift'",
    )
    .get(target.user.id) as any;
  assert.equal(Number(dailyRow.n), 0);

  // 最近送出接口能看到这一笔（倒序第一条就是刚送的）。
  const history = await api(admin.token, "GET", "/api/admin/coins/gifts");
  assert.equal(history.status, 200);
  assert.equal(history.body.gifts[0].id, gift.id);
  assert.equal(history.body.gifts[0].toName, target.user.name);
  assert.equal(history.body.gifts[0].amount, 100);
  assert.equal(history.body.gifts[0].note, "客服补偿");
});

/* -------------------------------------------------------------------------- */
/* 单次金额上限边界                                                             */
/* -------------------------------------------------------------------------- */

test("单次上限边界：999999 通过、1000000 400", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  const maxSent = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: COIN_GIFT_MAX,
  });
  assert.equal(maxSent.status, 201);
  assert.equal(maxSent.body.gift.amount, COIN_GIFT_MAX);
  assert.equal(maxSent.body.balance, COIN_NEW_USER_GIFT + COIN_GIFT_MAX);

  const overSent = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: COIN_GIFT_MAX + 1,
  });
  assert.equal(overSent.status, 400);
  assert.equal(overSent.body.error, `一次最多送 ${COIN_GIFT_MAX} 币`);
});

/* -------------------------------------------------------------------------- */
/* 金额 / 目标 / 备注校验                                                       */
/* -------------------------------------------------------------------------- */

test("金额校验：0 / -1 / 1.5 / 1000000 / \"abc\" / 空 / 缺省 → 400，文案与 shared 一致", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  const cases: Array<{ raw: unknown; expected: string; label: string }> = [
    { raw: 0, expected: "一次至少送 1 币", label: "0 币" },
    { raw: -1, expected: "一次至少送 1 币", label: "-1 币" },
    { raw: 1.5, expected: "金额必须是整数", label: "1.5 币" },
    {
      raw: COIN_GIFT_MAX + 1,
      expected: `一次最多送 ${COIN_GIFT_MAX} 币`,
      label: "最多 + 1 币",
    },
    { raw: "abc", expected: "金额格式不正确", label: "非数字" },
    { raw: "", expected: "请输入要送出的金额", label: "空字符串" },
    { raw: undefined, expected: "请输入要送出的金额", label: "缺省" },
  ];

  for (const item of cases) {
    // 先确认 shared 校验函数返回同一份文案（契约唯一事实来源）。
    assert.equal(
      validateCoinGiftAmount(item.raw),
      item.expected,
      `${item.label} 的 shared 校验文案不对`,
    );
    const response = await postGift(admin.token, {
      toUserId: target.user.id,
      amount: item.raw,
    });
    assert.equal(response.status, 400, `${item.label} 应该 400`);
    assert.equal(response.body.error, item.expected, `${item.label} 的错误文案不对`);
  }

  // 所有非法金额都被挡在事务之前：目标连金币账户都不该被创建。
  assert.equal(readCoinAccount(target.user.id), null);
  assert.equal(countCoinGifts(target.user.id), 0);
});

test("目标校验：缺 toUserId → 400；不存在 / 系统 AI 账号 → 404 用户不存在", async () => {
  const admin = await loginFreshAdmin();
  const normal = await loginFresh();

  // 没选人：先提示选人，而不是金额。
  const missing = await postGift(admin.token, { amount: 1 });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, "请选择要送币的成员");
  const blank = await postGift(admin.token, { toUserId: "   ", amount: 1 });
  assert.equal(blank.status, 400);
  assert.equal(blank.body.error, "请选择要送币的成员");

  // 目标不存在。
  const ghost = await postGift(admin.token, {
    toUserId: "u_not_exist_coin_gift",
    amount: 1,
  });
  assert.equal(ghost.status, 404);
  assert.equal(ghost.body.error, "用户不存在");

  // 系统 AI 账号（is_ai=1）不是真人，不能收币；先确认种子确实建了 AI 账号。
  const aiRow = app.db
    .prepare("SELECT id, is_ai FROM users WHERE id = ?")
    .get(AI_ASSISTANT_USER_ID) as any;
  assert.ok(aiRow, "测试库里应该有泡泡 AI 助手账号");
  assert.equal(Number(aiRow.is_ai), 1);
  const ai = await postGift(admin.token, {
    toUserId: AI_ASSISTANT_USER_ID,
    amount: 1,
  });
  assert.equal(ai.status, 404);
  assert.equal(ai.body.error, "用户不存在");

  // 缺人 / 目标非法时都不能给正常用户乱加币。
  assert.equal(readCoinAccount(normal.user.id), null);
  assert.equal(countCoinGifts(normal.user.id), 0);
});

test("备注：31 字 400、30 字通过并写进明细；空白备注按无备注处理", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  const longNote = "字".repeat(COIN_GIFT_NOTE_MAX + 1);
  assert.equal(
    validateCoinGiftNote(longNote),
    `备注最多 ${COIN_GIFT_NOTE_MAX} 个字`,
  );
  const tooLong = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 1,
    note: longNote,
  });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.error, `备注最多 ${COIN_GIFT_NOTE_MAX} 个字`);
  assert.equal(readCoinAccount(target.user.id), null);

  // 正好 30 个字：合法，清洗后原样保留并写进对方明细。
  const exactNote = "一".repeat(COIN_GIFT_NOTE_MAX);
  assert.equal(validateCoinGiftNote(exactNote), null);
  const accepted = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 2,
    note: exactNote,
  });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.gift.note, exactNote);
  const tx = await coinTransactions(target.token);
  const giftTx = tx.items.find(
    (item: any) => item.reason === COIN_ADMIN_GIFT_REASON,
  );
  assert.ok(giftTx);
  assert.match(String(giftTx.detail), new RegExp(exactNote));

  // 只有空白字符的备注 = 没备注：detail 只有「来自审核员」，不会拖空格。
  const blankNote = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 3,
    note: "   ",
  });
  assert.equal(blankNote.status, 201);
  assert.equal(blankNote.body.gift.note, "");
  const after = await coinTransactions(target.token);
  const blankTx = after.items.find(
    (item: any) => item.reason === COIN_ADMIN_GIFT_REASON && item.amount === 3,
  );
  assert.ok(blankTx);
  assert.equal(blankTx.detail, `来自审核员「${admin.user.name}」`);
});

/* -------------------------------------------------------------------------- */
/* 余额上限                                                                    */
/* -------------------------------------------------------------------------- */

test("余额上限：对方已达 9,999,999 时 400；正好补到上限时允许", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  // 先开通账户（50 新手礼），再把余额直接推到上限。
  await coinSummary(target.token);
  app.db
    .prepare(
      "UPDATE coin_accounts SET balance = ?, lifetime_earned = ? WHERE user_id = ?",
    )
    .run(COIN_MAX_BALANCE, COIN_MAX_BALANCE, target.user.id);
  const giftsBefore = countCoinGifts(target.user.id);
  const txBefore = (await coinTransactions(target.token)).items.length;

  const capped = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 1,
  });
  assert.equal(capped.status, 400);
  assert.equal(capped.body.error, "对方金币余额已达上限，无法继续赠送");
  assert.equal(readCoinAccount(target.user.id).balance, COIN_MAX_BALANCE);
  assert.equal(countCoinGifts(target.user.id), giftsBefore);
  assert.equal((await coinTransactions(target.token)).items.length, txBefore);

  // 差 1 币到上限时送 1 币：允许，正好补满。
  app.db
    .prepare("UPDATE coin_accounts SET balance = ? WHERE user_id = ?")
    .run(COIN_MAX_BALANCE - 1, target.user.id);
  const fitting = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 1,
  });
  assert.equal(fitting.status, 201);
  assert.equal(fitting.body.balance, COIN_MAX_BALANCE);
  assert.equal(readCoinAccount(target.user.id).balance, COIN_MAX_BALANCE);
});

/* -------------------------------------------------------------------------- */
/* 送币面板看对方余额                                                           */
/* -------------------------------------------------------------------------- */

test("对方余额接口：未开通账户 balance=0 且不发新手礼；开通后返回真实余额；不存在 404", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  // 只是看一眼余额：不能创建账户，更不能提前把 50 新手礼发掉。
  const fresh = await api(
    admin.token,
    "GET",
    `/api/admin/users/${target.user.id}/coins`,
  );
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.userId, target.user.id);
  assert.equal(fresh.body.balance, 0);
  assert.equal(fresh.body.coinName, "泡泡币");
  assert.equal(readCoinAccount(target.user.id), null);
  assert.equal((await coinTransactions(target.token)).items.length, 0);

  // 送 20 币：懒创建账户时正常发新手礼 → 50 + 20 = 70。
  const sent = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 20,
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.balance, 70);
  const after = await api(
    admin.token,
    "GET",
    `/api/admin/users/${target.user.id}/coins`,
  );
  assert.equal(after.status, 200);
  assert.equal(after.body.balance, 70);

  // 目标不存在 / AI 账号 → 404。
  const ghost = await api(
    admin.token,
    "GET",
    "/api/admin/users/u_not_exist_coin_gift/coins",
  );
  assert.equal(ghost.status, 404);
  assert.equal(ghost.body.error, "用户不存在");
  const ai = await api(
    admin.token,
    "GET",
    `/api/admin/users/${AI_ASSISTANT_USER_ID}/coins`,
  );
  assert.equal(ai.status, 404);
  assert.equal(ai.body.error, "用户不存在");
});

/* -------------------------------------------------------------------------- */
/* 实时推送                                                                    */
/* -------------------------------------------------------------------------- */

test("收币人实时收到 coins:updated：reason=admin_gift、label=审核员赠送、delta=金额", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  const socket = await openSocket(target.token);
  const sent = await postGift(admin.token, {
    toUserId: target.user.id,
    amount: 7,
    note: "直播补偿",
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.balance, COIN_NEW_USER_GIFT + 7);

  const event = await socket.next(
    "coins:updated",
    (payload: any) => payload.reason === COIN_ADMIN_GIFT_REASON,
  );
  assert.equal(event.delta, 7);
  assert.equal(event.balance, COIN_NEW_USER_GIFT + 7);
  assert.equal(event.reason, "admin_gift");
  assert.equal(event.label, "审核员赠送");

  // 再等一小会儿：送币不能给自己的设备也推「余额减少」之类的假事件。
  await sleep(80);
  assert.equal(socket.ws.readyState, WebSocket.OPEN);
});

/* -------------------------------------------------------------------------- */
/* 送给自己                                                                    */
/* -------------------------------------------------------------------------- */

test("可以送给自己：自己余额也会加币，并留下审计与明细", async () => {
  const admin = await loginFreshAdmin();
  await coinSummary(admin.token); // 50 新手礼

  const sent = await postGift(admin.token, {
    toUserId: admin.user.id,
    amount: 30,
    note: "自我测试",
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.gift.fromUserId, admin.user.id);
  assert.equal(sent.body.gift.toUserId, admin.user.id);
  assert.equal(sent.body.gift.toName, admin.user.name);
  // 系统发放：自己作为收币人也能拿到这 30 币。
  assert.equal(sent.body.balance, COIN_NEW_USER_GIFT + 30);

  const summary = await coinSummary(admin.token);
  assert.equal(summary.balance, COIN_NEW_USER_GIFT + 30);
  const tx = await coinTransactions(admin.token);
  const giftTx = tx.items.find(
    (item: any) => item.reason === COIN_ADMIN_GIFT_REASON,
  );
  assert.ok(giftTx);
  assert.equal(giftTx.amount, 30);
  assert.match(String(giftTx.detail), /自我测试/);

  // 审计记录一样要写。
  const audit = app.db
    .prepare("SELECT * FROM coin_gifts WHERE id = ?")
    .get(sent.body.gift.id) as any;
  assert.ok(audit);
  assert.equal(audit.from_user_id, admin.user.id);
  assert.equal(audit.to_user_id, admin.user.id);
  assert.equal(audit.amount, 30);
});

/* -------------------------------------------------------------------------- */
/* 最近送出：倒序 + 游标分页                                                    */
/* -------------------------------------------------------------------------- */

test("最近送出：按 created_at 倒序，before 游标翻页不重不漏", async () => {
  const admin = await loginFreshAdmin();
  const target = await loginFresh();

  // 本用例最后执行：清空历史（避免被前面用例的实时记录干扰），
  // 再用注入的 now 造 5 笔时间严格递增的送币记录，翻页结果完全确定。
  app.db.prepare("DELETE FROM coin_gifts").run();
  const origin = Date.parse("2027-06-01T12:00:00+08:00");
  const created: any[] = [];
  for (let index = 1; index <= 5; index += 1) {
    created.push(
      giftCoins(
        app.db,
        admin.user.id,
        target.user.id,
        index,
        index === 5 ? "最后一笔" : `第 ${index} 笔`,
        origin + index * 1000,
      ).gift,
    );
  }

  const first = await api(
    admin.token,
    "GET",
    "/api/admin/coins/gifts?limit=2",
  );
  assert.equal(first.status, 200);
  assert.equal(first.body.gifts.length, 2);
  // 时间倒序：最新（5 币）在最前。
  assert.equal(first.body.gifts[0].amount, 5);
  assert.equal(first.body.gifts[1].amount, 4);
  assert.ok(first.body.gifts[0].createdAt > first.body.gifts[1].createdAt);
  assert.equal(first.body.before, first.body.gifts[1].createdAt);
  assert.equal(first.body.gifts[1].fromName, admin.user.name);
  assert.equal(first.body.gifts[1].toName, target.user.name);

  const second = await api(
    admin.token,
    "GET",
    `/api/admin/coins/gifts?limit=2&before=${first.body.before}`,
  );
  assert.equal(second.status, 200);
  assert.equal(second.body.gifts.length, 2);
  assert.equal(second.body.gifts[0].amount, 3);
  assert.equal(second.body.gifts[1].amount, 2);
  assert.ok(second.body.gifts[0].createdAt < first.body.before);

  const third = await api(
    admin.token,
    "GET",
    `/api/admin/coins/gifts?limit=2&before=${second.body.before}`,
  );
  assert.equal(third.status, 200);
  assert.equal(third.body.gifts.length, 1);
  assert.equal(third.body.gifts[0].amount, 1);
  // 不足一页 = 没有更早的数据，不再返回游标。
  assert.equal(third.body.before, undefined);

  // 三页拼起来刚好 5 条、不重不漏。
  const ids = new Set(
    [...first.body.gifts, ...second.body.gifts, ...third.body.gifts].map(
      (gift: any) => gift.id,
    ),
  );
  assert.equal(ids.size, 5);
  for (const gift of created) assert.ok(ids.has(gift.id));
});

/* -------------------------------------------------------------------------- */
/* 临时库清理                                                                  */
/* -------------------------------------------------------------------------- */

test("临时库清理：测试数据库文件在 .data 下（不碰 dev.db）", () => {
  assert.ok(TEST_DB.includes(`${path.sep}.data${path.sep}`));
  assert.ok(!TEST_DB.endsWith("dev.db"));
  assert.ok(existsSync(TEST_DB));
});
