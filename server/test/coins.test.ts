/**
 * 金币机制服务端单测（COIN_SPEC.md §4 / §6 / §7 / §9 / §11 服务端部分）。
 *
 * 覆盖：新手礼只发一次、签到连签与重复 409、聊天 / 朋友圈 / 心情 / 提醒 / AI /
 * 通话的发放 hook、每日上限与跨天重置、ref 去重、心跳间隔与上限、解锁
 * 402/409/400/404、付费战绩 403 与解锁后放行、命名校验（400/422/恢复默认）、
 * 明细分页、余额永不为负与原子性、老数据兼容迁移、coins:updated 多端广播。
 *
 * 测试用 .data/coin-backend-*.db 临时库 + 8826 端口（被占用时回退随机端口），
 * 不碰 .data/dev.db 和 8787/8788。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import {
  awardCoins,
  checkInCoins,
  createMedia,
  getCoinSummary,
  getOrCreateAiAssistantConversation,
  getOrCreateAssistantConversation,
  getOrCreateCoinAccount,
  isMiniGameUnlocked,
  listCoinTransactions,
  openDb,
  readMiniGameUsageSeconds,
  reportAiAssistantUsage,
  reportMiniGameUsage,
  spendCoins,
  unlockMiniGame,
} from "../src/db.ts";
import { COIN_EARN_RULES, COIN_PREMIUM_GAMES } from "../../shared/coins.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const TEST_PASSWORD = "test-pass-123";
const COIN_TEST_PORT = Number(process.env.COIN_TEST_PORT ?? 8826);

const workspaceRoot = path.resolve(import.meta.dirname, "../..");
const tmpDir = path.join(workspaceRoot, ".data");
mkdirSync(tmpDir, { recursive: true });
const TEST_DB = path.join(tmpDir, `coin-backend-${process.pid}-${Date.now()}.db`);

let app: ReturnType<typeof createApp>;
let base = "";
let userSeq = 0;
let fakeAi: Server | null = null;
const openSockets: TestSocket[] = [];

type TestSocket = {
  ws: WebSocket;
  send: (payload: Record<string, unknown>) => void;
  next: (
    type: string,
    predicate?: (event: any) => boolean,
    timeout?: number,
  ) => Promise<any>;
  close: () => void;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 给定时间戳那天「北京时间 12:00」的时间戳。
 * AI 助手使用时长用例用可控时钟累计（30 / 60 秒一拍），从北京时间正午开始
 * 就不会因为测试恰好跨过 0 点导致当天记录换行、断言随机失败。
 */
function beijingNoon(timestamp: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const pick = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  // 北京时间 12:00 = UTC 04:00。
  return Date.UTC(pick("year"), pick("month") - 1, pick("day"), 4, 0, 0);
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
        name: `金币测试 ${phone.slice(-4)}`,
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

/** 每个用例用全新账号，避免每日上限 / 签到状态互相污染。 */
async function loginFresh(): Promise<{ token: string; user: any }> {
  userSeq += 1;
  const phone = `139${String(10_000_000 + userSeq).padStart(8, "0")}`;
  return login(phone);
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

function ruleOf(summary: any, id: string): any {
  const rule = summary.rules.find((item: any) => item.id === id);
  assert.ok(rule, `缺少规则 ${id}`);
  return rule;
}

function premiumOf(summary: any, gameId: string): any {
  const game = summary.premiumGames.find((item: any) => item.gameId === gameId);
  assert.ok(game, `缺少付费游戏 ${gameId}`);
  return game;
}

function createSocket(token: string): TestSocket {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${token}`);
  const buffer: any[] = [];
  const waiters: Array<{
    type: string;
    predicate?: (event: any) => boolean;
    resolve: (event: any) => void;
    reject: (error: Error) => void;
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
      waiters.push({ type, predicate, resolve, reject, timer });
    });
  };

  return {
    ws,
    send: (payload) => ws.send(JSON.stringify(payload)),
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
  // 心跳间隔调小，端到端 / 单测不用真等 10 分钟。
  process.env.COIN_HEARTBEAT_INTERVAL_MS = "150";
  process.env.COIN_HEARTBEAT_MIN_GAP_MS = "40";
  // 内容审核在测试里保持开启，验证命名 422。
  process.env.MODERATION_MODE = "on";
  process.env.MODERATION_EXTRA_WORDS = "";
  // AI 帮写用例：假的 OpenAI 兼容服务，绝不访问真实模型。
  fakeAi = createServer((req, res) => {
    req.on("data", () => {});
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "假模型润色后的消息" } }],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => fakeAi!.listen(0, "127.0.0.1", resolve));
  const fakeAiPort = (fakeAi!.address() as AddressInfo).port;
  process.env.AI_API_KEY = "test-fake-key";
  process.env.AI_API_URL = `http://127.0.0.1:${fakeAiPort}/v1`;
  process.env.AI_MODEL = "test-model";
  process.env.AI_SHARED_KEY = "1";

  app = createApp({ dbPath: TEST_DB });
  try {
    await listen(COIN_TEST_PORT);
  } catch {
    // 端口被别的进程占用（例如另一个终端也在跑金币测试）时回退随机端口。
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
  await new Promise<void>((resolve) => fakeAi?.close(() => resolve()) ?? resolve());
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(TEST_DB + suffix, { force: true });
  }
});

/* -------------------------------------------------------------------------- */
/* 新手礼 / 签到                                                               */
/* -------------------------------------------------------------------------- */

test("新手礼：懒创建账户只发一次，summary 结构完整", async () => {
  const a = await loginFresh();
  const summary = await coinSummary(a.token);
  assert.equal(summary.balance, 50);
  assert.equal(summary.lifetimeEarned, 50);
  assert.equal(summary.lifetimeSpent, 0);
  // 一次性新手礼不算「今天赚的」；今日任务从 0 开始。
  assert.equal(summary.todayEarned, 0);
  assert.deepEqual(summary.newUserGift, { amount: 50, claimed: true });
  assert.equal(summary.coinName, "泡泡币");
  assert.equal(summary.avatarName, "小泡泡");
  assert.equal(summary.customCoinName, "");
  assert.equal(summary.customAvatarName, "");
  assert.equal(summary.defaultCoinName, "泡泡币");
  assert.equal(summary.defaultAvatarName, "小泡泡");
  assert.equal(summary.coinNameMax, 8);
  assert.equal(summary.avatarNameMax, 12);
  assert.equal(summary.checkin.checkedInToday, false);
  assert.equal(summary.checkin.streakDays, 0);
  assert.equal(summary.checkin.todayReward, 10);
  assert.equal(summary.checkin.nextReward, 12);
  // summary 必须把 COIN_EARN_RULES 里所有「非隐藏」规则都带上；
  // 节日福利 / 节日任务标了 hidden，走金币中心的节日卡片，不计入这里。
  assert.equal(
    summary.rules.length,
    COIN_EARN_RULES.filter((rule) => !rule.hidden).length,
  );
  // 「小程序玩满 1 小时」也是时长任务：新手从 0 秒 / 3600 秒开始，靠服务端累计。
  const miniGameHourRule = ruleOf(summary, "mini_game_hour");
  assert.equal(miniGameHourRule.amount, 10);
  assert.equal(miniGameHourRule.dailyCap, 30);
  assert.equal(miniGameHourRule.complete, false);
  assert.equal(miniGameHourRule.progressSeconds, 0);
  assert.equal(miniGameHourRule.goalSeconds, 60 * 60);
  // 「AI 助手用满 1 小时」是时长任务：新手从 0/3600 秒开始，靠服务端累计。
  const aiHourRule = ruleOf(summary, "ai_assistant_hour");
  assert.equal(aiHourRule.amount, 10);
  assert.equal(aiHourRule.dailyCap, 10);
  assert.equal(aiHourRule.complete, false);
  assert.equal(aiHourRule.progressSeconds, 0);
  assert.equal(aiHourRule.goalSeconds, 60 * 60);
  const giftRule = ruleOf(summary, "new_user_gift");
  assert.equal(giftRule.complete, true);
  assert.equal(giftRule.available, false);
  assert.equal(giftRule.earnedToday, 50);
  assert.equal(summary.premiumGames.length, COIN_PREMIUM_GAMES.length);
  for (const game of summary.premiumGames) assert.equal(game.owned, false);
  assert.equal(typeof summary.generatedAt, "number");

  // 再次打开金币中心不会重复发新手礼。
  const again = await coinSummary(a.token);
  assert.equal(again.balance, 50);
  const tx = await api(a.token, "GET", "/api/coins/transactions");
  assert.equal(tx.status, 200);
  assert.equal(tx.body.items.length, 1);
  assert.equal(tx.body.items[0].amount, 50);
  assert.equal(tx.body.items[0].reason, "new_user_gift");
  assert.equal(tx.body.items[0].label, "第一次见面礼");
  assert.equal(tx.body.items[0].balanceAfter, 50);
});

test("签到：连签 +10→+12、重复签到 409、跨天连续与中断归零", async () => {
  const a = await loginFresh();
  const first = await api(a.token, "POST", "/api/coins/check-in", {});
  assert.equal(first.status, 200);
  assert.equal(first.body.awarded, true);
  assert.equal(first.body.amount, 10);
  assert.equal(first.body.streakDays, 1);
  assert.equal(first.body.balance, 60);
  assert.equal(first.body.summary.balance, 60);
  assert.equal(first.body.summary.checkin.checkedInToday, true);
  assert.equal(first.body.summary.checkin.streakDays, 1);
  assert.equal(first.body.summary.checkin.todayReward, 10);
  assert.equal(first.body.summary.checkin.nextReward, 12);

  const duplicate = await api(a.token, "POST", "/api/coins/check-in", {});
  assert.equal(duplicate.status, 409);
  assert.match(String(duplicate.body.error), /明天/);
  assert.match(String(duplicate.body.error), /\+12/);
  assert.equal((await coinSummary(a.token)).balance, 60);

  // 跨天：用注入 now 模拟北京时间第二天（真实日期由 coinDayKey 保证）。
  const tomorrow = Date.now() + DAY_MS;
  const day2 = checkInCoins(app.db, a.user.id, tomorrow);
  assert.equal(day2.awarded, true);
  assert.equal(day2.streakDays, 2);
  assert.equal(day2.amount, 12);
  assert.equal(day2.balance, 72);
  const summary2 = getCoinSummary(app.db, a.user.id, tomorrow);
  assert.equal(summary2.checkin.checkedInToday, true);
  assert.equal(summary2.checkin.streakDays, 2);
  assert.equal(summary2.checkin.nextReward, 14);
  // 当天已签过：直接调 db 也 409。
  assert.throws(
    () => checkInCoins(app.db, a.user.id, tomorrow + 60_000),
    (error: any) => error.status === 409,
  );

  // 中断一天后连签归零，重新从第 1 天 +10 起步。
  const afterGap = checkInCoins(app.db, a.user.id, tomorrow + 2 * DAY_MS);
  assert.equal(afterGap.streakDays, 1);
  assert.equal(afterGap.amount, 10);
  // 流水里每天一条（ref checkin:<day> 唯一定位）。
  const daily = listCoinTransactions(app.db, a.user.id, { limit: 50 }).items.filter(
    (item) => item.reason === "daily_checkin",
  );
  assert.equal(daily.length, 3);
  for (const item of daily) assert.match(item.detail ?? "", /连续签到 \d+ 天/);
});

/* -------------------------------------------------------------------------- */
/* 在线交流：群聊 / 及时回复 / 语音 / 文件传输助手 / 通话                        */
/* -------------------------------------------------------------------------- */

test("群聊活跃：WS 发消息发币、每日 20 币封顶、coins:updated 广播到多端", async () => {
  const a = await loginFresh();
  const b = await loginFresh();
  const group = await api(a.token, "POST", "/api/groups", {
    name: "金币测试群",
    memberIds: [b.user.id],
  });
  assert.equal(group.status, 200);
  const conversationId = group.body.conversation.id;

  const socketA = await openSocket(a.token);
  const secondDevice = await openSocket(a.token);

  socketA.send({
    type: "message:send",
    conversationId,
    content: "大家好，今天天气不错",
    clientMsgId: "coin-group-1",
  });
  const ack = await socketA.next("message:ack");
  assert.ok(ack.message?.id);

  const updated = await socketA.next(
    "coins:updated",
    (event: any) => event.reason === "group_message",
  );
  assert.equal(updated.delta, 2);
  assert.equal(updated.balance, 52);
  assert.equal(updated.label, "群聊活跃");
  // 同账号另一台设备也收到同一条余额变化（多端同步）。
  const mirrored = await secondDevice.next(
    "coins:updated",
    (event: any) => event.reason === "group_message",
  );
  assert.equal(mirrored.balance, 52);
  assert.equal(mirrored.delta, 2);

  // 再发 9 条：累计 10 条 → 20 币封顶。
  for (let index = 2; index <= 10; index += 1) {
    socketA.send({
      type: "message:send",
      conversationId,
      content: `第 ${index} 条群消息`,
      clientMsgId: `coin-group-${index}`,
    });
    await socketA.next("message:ack", (event: any) => event.clientMsgId === `coin-group-${index}`);
  }
  // 第 11 条消息本身还是要发出去，但不再加币。
  socketA.send({
    type: "message:send",
    conversationId,
    content: "第 11 条群消息",
    clientMsgId: "coin-group-11",
  });
  await socketA.next("message:ack", (event: any) => event.clientMsgId === "coin-group-11");

  let summary = await coinSummary(a.token);
  assert.equal(summary.balance, 70);
  const rule = ruleOf(summary, "group_message");
  assert.equal(rule.earnedToday, 20);
  assert.equal(rule.countToday, 10);
  assert.equal(rule.available, false);
  assert.equal(rule.complete, true);
  assert.equal(summary.todayEarned, 20);
});

test("及时回复好友：5 分钟内回复 +3，同一对方消息只发一次", async () => {
  const a = await loginFresh();
  const b = await loginFresh();
  const conversation = await api(a.token, "POST", "/api/conversations", {
    phone: b.user.phone,
  });
  assert.equal(conversation.status, 200);
  const conversationId = conversation.body.conversation.id;

  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  // b 先给 a 发一条消息。
  socketB.send({
    type: "message:send",
    conversationId,
    content: "在吗？",
    clientMsgId: "coin-quick-b1",
  });
  await socketB.next("message:ack", (event: any) => event.clientMsgId === "coin-quick-b1");
  await socketA.next(
    "message:new",
    (event: any) => event.message?.clientMsgId === "coin-quick-b1",
  );

  // a 5 分钟内回复 → quick_reply +3。
  socketA.send({
    type: "message:send",
    conversationId,
    content: "在的，怎么啦",
    clientMsgId: "coin-quick-a1",
  });
  await socketA.next("message:ack", (event: any) => event.clientMsgId === "coin-quick-a1");
  const updated = await socketA.next(
    "coins:updated",
    (event: any) => event.reason === "quick_reply",
  );
  assert.equal(updated.delta, 3);
  assert.equal(updated.balance, 53);

  // 再回一条（上一条是我自己发的）→ 不再算「及时回复」。
  socketA.send({
    type: "message:send",
    conversationId,
    content: "你说话呀",
    clientMsgId: "coin-quick-a2",
  });
  await socketA.next("message:ack", (event: any) => event.clientMsgId === "coin-quick-a2");
  const summary = await coinSummary(a.token);
  assert.equal(summary.balance, 53);
  assert.equal(ruleOf(summary, "quick_reply").earnedToday, 3);
  assert.equal(ruleOf(summary, "quick_reply").countToday, 1);
});

test("语音消息 +2、文件传输助手 +2", async () => {
  const a = await loginFresh();
  const b = await loginFresh();
  const conversation = await api(a.token, "POST", "/api/conversations", {
    phone: b.user.phone,
  });
  const conversationId = conversation.body.conversation.id;
  // 语音消息只校验 media 记录归属，不读取真实文件；测试里直接落一条媒体行。
  const media = createMedia(
    app.db,
    a.user.id,
    conversationId,
    "audio/webm",
    2048,
    path.join(tmpDir, "coin-fake-voice.webm"),
  );
  const socket = await openSocket(a.token);
  socket.send({
    type: "message:send",
    conversationId,
    messageType: "voice",
    content: JSON.stringify({ mediaId: media.id, duration: 3 }),
    clientMsgId: "coin-voice-1",
  });
  await socket.next("message:ack", (event: any) => event.clientMsgId === "coin-voice-1");
  const voice = await socket.next(
    "coins:updated",
    (event: any) => event.reason === "voice_message",
  );
  assert.equal(voice.delta, 2);
  assert.equal(voice.balance, 52);

  // 文件传输助手（kind='assistant'）发内容 → file_assistant +2。
  const assistantConversationId = getOrCreateAssistantConversation(app.db, a.user.id);
  socket.send({
    type: "message:send",
    conversationId: assistantConversationId,
    content: "把这份文件传到我的另一个设备",
    clientMsgId: "coin-file-1",
  });
  await socket.next("message:ack", (event: any) => event.clientMsgId === "coin-file-1");
  const file = await socket.next(
    "coins:updated",
    (event: any) => event.reason === "file_assistant",
  );
  assert.equal(file.delta, 2);
  assert.equal(file.balance, 54);

  const summary = await coinSummary(a.token);
  assert.equal(summary.balance, 54);
  assert.equal(ruleOf(summary, "voice_message").earnedToday, 2);
  assert.equal(ruleOf(summary, "file_assistant").earnedToday, 2);
});

test("打一通电话：call:invite 成功 +3，每天只发一次", async () => {
  const a = await loginFresh();
  const b = await loginFresh();
  const conversation = await api(a.token, "POST", "/api/conversations", {
    phone: b.user.phone,
  });
  const conversationId = conversation.body.conversation.id;
  const socket = await openSocket(a.token);

  socket.send({ type: "call:invite", conversationId, callType: "audio" });
  const ringing = await socket.next("call:ringing");
  assert.ok(ringing.callId);
  const updated = await socket.next(
    "coins:updated",
    (event: any) => event.reason === "call_start",
  );
  assert.equal(updated.delta, 3);
  assert.equal(updated.balance, 53);
  socket.send({ type: "call:end", callId: ringing.callId });
  await sleep(80);

  // 同一天第二通电话：通话本身成功发起，但币不再增加（每天 1 次）。
  socket.send({ type: "call:invite", conversationId, callType: "video" });
  const ringing2 = await socket.next("call:ringing");
  socket.send({ type: "call:end", callId: ringing2.callId });
  await sleep(100);

  const summary = await coinSummary(a.token);
  assert.equal(summary.balance, 53);
  assert.equal(ruleOf(summary, "call_start").earnedToday, 3);
  assert.equal(ruleOf(summary, "call_start").available, false);
});

/* -------------------------------------------------------------------------- */
/* 分享生活 / 功能体验                                                          */
/* -------------------------------------------------------------------------- */

test("朋友圈 +8、公开到广场 +4，各自按每日上限封顶", async () => {
  const a = await loginFresh();
  const first = await api(a.token, "POST", "/api/moments", {
    content: "今天天气很好，出来走走",
    isPublic: true,
  });
  assert.equal(first.status, 200);
  let summary = await coinSummary(a.token);
  assert.equal(summary.balance, 62); // 50 + 8 + 4
  assert.equal(summary.todayEarned, 12);
  assert.equal(ruleOf(summary, "moment_post").earnedToday, 8);
  assert.equal(ruleOf(summary, "moment_public").earnedToday, 4);

  const second = await api(a.token, "POST", "/api/moments", {
    content: "第二条朋友圈，也公开到广场",
    isPublic: true,
  });
  assert.equal(second.status, 200);
  summary = await coinSummary(a.token);
  assert.equal(summary.balance, 74); // 50 + 16 + 8
  assert.equal(ruleOf(summary, "moment_post").earnedToday, 16);
  assert.equal(ruleOf(summary, "moment_post").complete, true);
  assert.equal(ruleOf(summary, "moment_public").earnedToday, 8);
  assert.equal(ruleOf(summary, "moment_public").complete, true);

  // 第三条：朋友圈发了但当天已达上限，不再加币。
  const third = await api(a.token, "POST", "/api/moments", {
    content: "第三条朋友圈",
    isPublic: true,
  });
  assert.equal(third.status, 200);
  assert.equal((await coinSummary(a.token)).balance, 74);

  // 不公开到广场只拿朋友圈的 +8。
  const quiet = await loginFresh();
  const quietPost = await api(quiet.token, "POST", "/api/moments", {
    content: "只给好友看的朋友圈",
    isPublic: false,
  });
  assert.equal(quietPost.status, 200);
  const quietSummary = await coinSummary(quiet.token);
  assert.equal(quietSummary.balance, 58);
  assert.equal(ruleOf(quietSummary, "moment_post").earnedToday, 8);
  assert.equal(ruleOf(quietSummary, "moment_public").earnedToday, 0);
});

test("心情 +2、提醒 +1、客户端白名单事件只有 theme_switch", async () => {
  const a = await loginFresh();
  const mood = await api(a.token, "PUT", "/api/me/mood", { mood: "happy" });
  assert.equal(mood.status, 200);
  const reminder = await api(a.token, "POST", "/api/reminders", {
    title: "喝水",
    kind: "custom",
    repeat: "none",
    dueAt: Date.now() + 60 * 60 * 1000,
  });
  assert.equal(reminder.status, 200);

  const theme = await api(a.token, "POST", "/api/coins/events", {
    event: "theme_switch",
  });
  assert.equal(theme.status, 200);
  assert.equal(theme.body.awarded, true);
  assert.equal(theme.body.amount, 1);
  assert.equal(theme.body.reason, "theme_switch");
  assert.equal(theme.body.label, "换个主题");
  // 每天 1 次：重复触发返回 awarded:false。
  const again = await api(a.token, "POST", "/api/coins/events", {
    event: "theme_switch",
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.awarded, false);
  assert.equal(again.body.amount, 0);
  // 未知事件 400。
  const unknown = await api(a.token, "POST", "/api/coins/events", {
    event: "give_me_all_the_coins",
  });
  assert.equal(unknown.status, 400);
  assert.match(String(unknown.body.error), /不支持/);

  const summary = await coinSummary(a.token);
  assert.equal(summary.balance, 54); // 50 + 2 + 1 + 1
  assert.equal(ruleOf(summary, "mood_record").earnedToday, 2);
  assert.equal(ruleOf(summary, "reminder_create").earnedToday, 1);
  assert.equal(ruleOf(summary, "theme_switch").earnedToday, 1);
});

test("在线心跳：最小间隔、每满间隔 +2、每日 12 币封顶", async () => {
  const a = await loginFresh();
  const first = await api(a.token, "POST", "/api/coins/heartbeat", {});
  assert.equal(first.status, 200);
  // 第一拍只建基线，不直接发币。
  assert.equal(first.body.awarded, false);
  assert.equal(first.body.amount, 0);
  assert.equal(first.body.balance, 50);

  // 间隔太短（< COIN_HEARTBEAT_MIN_GAP_MS=40）→ 直接忽略。
  const tooSoon = await api(a.token, "POST", "/api/coins/heartbeat", {});
  assert.equal(tooSoon.body.awarded, false);

  await sleep(200);
  const granted = await api(a.token, "POST", "/api/coins/heartbeat", {});
  assert.equal(granted.body.awarded, true);
  assert.equal(granted.body.amount, 2);
  assert.equal(granted.body.balance, 52);
  assert.equal(granted.body.countToday, 1);
  const immediatelyAgain = await api(a.token, "POST", "/api/coins/heartbeat", {});
  assert.equal(immediatelyAgain.body.awarded, false);

  // 继续在线：拿满 6 次（12 币）后封顶。
  for (let index = 0; index < 10; index += 1) {
    await sleep(170);
    await api(a.token, "POST", "/api/coins/heartbeat", {});
  }
  const summary = await coinSummary(a.token);
  assert.equal(summary.balance, 62);
  const rule = ruleOf(summary, "online_minutes");
  assert.equal(rule.earnedToday, 12);
  assert.equal(rule.countToday, 6);
  assert.equal(rule.complete, true);
  // 封顶后再心跳：不再加币，也不重复写流水。
  await sleep(170);
  const capped = await api(a.token, "POST", "/api/coins/heartbeat", {});
  assert.equal(capped.body.awarded, false);
  assert.equal(capped.body.amount, 0);
  assert.equal(capped.body.balance, 62);
  assert.equal(capped.body.countToday, 6);
});

/* -------------------------------------------------------------------------- */
/* AI 助手使用时长（每天累计满 1 小时 +10 币）                                  */
/* -------------------------------------------------------------------------- */

test("AI 助手使用时长：服务端按上报间隔累计、resume 不计离开、满 1 小时 +10、跨天重置", async () => {
  const a = await loginFresh();
  const conversationId = getOrCreateAiAssistantConversation(app.db, a.user.id);
  const base = beijingNoon(Date.now());

  // 不是 AI 助手会话 → 400，且不写任何时长。
  assert.throws(
    () => reportAiAssistantUsage(app.db, a.user.id, "c_not_ai"),
    /AI 助手/,
  );

  // 第一拍 resume 只建立基线，不直接给时长。
  const first = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
    resume: true,
    now: base,
  });
  assert.equal(first.secondsToday, 0);
  assert.equal(first.goalSeconds, 60 * 60);
  assert.equal(first.awarded, false);
  assert.equal(first.complete, false);

  // 30 秒后 +30；再过 60 秒 +60（服务端按两次上报的时间差累计）。
  const second = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
    now: base + 30_000,
  });
  assert.equal(second.secondsToday, 30);
  const third = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
    now: base + 90_000,
  });
  assert.equal(third.secondsToday, 90);

  // 一次上报隔了 10 分钟（比如断网 / 页面卡住后才回来）：单次封顶 60 秒，不能一次刷满。
  const cappedJump = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
    now: base + 690_000,
  });
  assert.equal(cappedJump.secondsToday, 150);
  assert.equal(cappedJump.awarded, false);

  // 离开后回来（resume）：只重置基线，离开的这段时间不算「使用」。
  const resumed = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
    resume: true,
    now: base + 750_000,
  });
  assert.equal(resumed.secondsToday, 150);

  // 继续每 60 秒一拍，累计到 1 小时：150 + 58×60 = 3630 → 封顶 3600 → 发 10 币。
  let cursor = base + 750_000;
  let last = resumed;
  for (let index = 0; index < 58; index += 1) {
    cursor += 60_000;
    last = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
      now: cursor,
    });
  }
  assert.equal(last.secondsToday, 60 * 60);
  assert.equal(last.awarded, true);
  assert.equal(last.amount, 10);
  assert.equal(last.balance, 60); // 50 新手礼 + 10
  assert.equal(last.complete, true);

  // 每天 1 次：再上报不重复发。
  cursor += 60_000;
  const extra = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
    now: cursor,
  });
  assert.equal(extra.awarded, false);
  assert.equal(extra.amount, 0);
  assert.equal(extra.balance, 60);

  const summary = getCoinSummary(app.db, a.user.id);
  const rule = ruleOf(summary, "ai_assistant_hour");
  assert.equal(rule.earnedToday, 10);
  assert.equal(rule.countToday, 1);
  assert.equal(rule.complete, true);
  assert.equal(rule.usedToday, true);
  assert.equal(rule.progressSeconds, 60 * 60);
  assert.equal(rule.goalSeconds, 60 * 60);
  // 明细里有一笔 reason=ai_assistant_hour 的收入。
  const tx = listCoinTransactions(app.db, a.user.id, { limit: 50 });
  assert.ok(tx.items.some((item) => item.reason === "ai_assistant_hour" && item.amount === 10));

  // 跨天：第二个自然日从 0 重新累计，可以再拿一次。
  const nextDayBase = base + DAY_MS;
  const day2First = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
    resume: true,
    now: nextDayBase,
  });
  assert.equal(day2First.secondsToday, 0);
  assert.equal(day2First.complete, false);
  let cursor2 = nextDayBase;
  let day2Last = day2First;
  for (let index = 0; index < 60; index += 1) {
    cursor2 += 60_000;
    day2Last = reportAiAssistantUsage(app.db, a.user.id, conversationId, {
      now: cursor2,
    });
  }
  assert.equal(day2Last.awarded, true);
  assert.equal(day2Last.amount, 10);
  assert.equal(day2Last.balance, 70);
});

test("AI 助手使用时长接口：会话校验、按上报累计发 10 币并广播 coins:updated", async () => {
  const a = await loginFresh();
  // 目标调小（2 秒）+ 上报间隔封顶 60 秒：HTTP 用例不用真等 1 小时。
  process.env.AI_ASSISTANT_HOUR_GOAL_SECONDS = "2";
  process.env.AI_ASSISTANT_PING_CAP_MS = "60000";
  try {
    // 先建出 AI 助手单聊会话（测试环境配置了假 AI，status.available=true）。
    const status = await api(a.token, "GET", "/api/ai/user/status");
    assert.equal(status.status, 200);
    assert.equal(status.body.available, true);
    const conversationId = String(status.body.conversationId ?? "");
    assert.ok(conversationId);

    // 缺少会话 / 传一个非 AI 会话 → 400。
    const missing = await api(a.token, "POST", "/api/coins/ai-assistant-usage", {});
    assert.equal(missing.status, 400);
    const wrong = await api(a.token, "POST", "/api/coins/ai-assistant-usage", {
      conversationId: "c_not_ai",
    });
    assert.equal(wrong.status, 400);
    assert.match(String(wrong.body.error), /AI 助手/);

    // 监听 coins:updated，确认发币时广播原因 / 文案。
    const socket = await openSocket(a.token);

    const first = await api(a.token, "POST", "/api/coins/ai-assistant-usage", {
      conversationId,
      resume: true,
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.secondsToday, 0);
    assert.equal(first.body.awarded, false);

    await sleep(1200);
    const second = await api(a.token, "POST", "/api/coins/ai-assistant-usage", {
      conversationId,
    });
    // 已经累计到至少 1 秒；正常不会在这一拍就发币（目标 2 秒）。
    assert.ok(second.body.secondsToday >= 1);

    // 继续上报直到发币（轮询而不是死等固定拍数：整套测试并行跑时计时器可能被拖慢，
    // 但无论哪一拍凑满目标，服务端都只应发一次、金额都是 10）。
    let last = second;
    for (let index = 0; index < 5; index += 1) {
      if (last.body.awarded) break;
      await sleep(1400);
      last = await api(a.token, "POST", "/api/coins/ai-assistant-usage", {
        conversationId,
      });
    }
    assert.equal(last.body.awarded, true);
    assert.equal(last.body.amount, 10);
    assert.equal(last.body.balance, 60);
    assert.equal(last.body.complete, true);
    assert.equal(last.body.goalSeconds, 2);
    assert.equal(last.body.secondsToday, 2);

    const event = await socket.next(
      "coins:updated",
      (payload: any) => payload.reason === "ai_assistant_hour",
    );
    assert.equal(event.delta, 10);
    assert.equal(event.label, "AI 助手用满 1 小时");

    const summary = await coinSummary(a.token);
    const rule = ruleOf(summary, "ai_assistant_hour");
    assert.equal(rule.earnedToday, 10);
    assert.equal(rule.complete, true);
    assert.equal(rule.progressSeconds, 2);
    assert.equal(rule.goalSeconds, 2);

    // 每天 1 次：再上报不再加币。
    await sleep(1200);
    const again = await api(a.token, "POST", "/api/coins/ai-assistant-usage", {
      conversationId,
    });
    assert.equal(again.body.awarded, false);
    assert.equal(again.body.amount, 0);
    assert.equal(again.body.balance, 60);
  } finally {
    delete process.env.AI_ASSISTANT_HOUR_GOAL_SECONDS;
    delete process.env.AI_ASSISTANT_PING_CAP_MS;
  }
});

test("AI 助手时长接口：AI 不可用时 400 且不写时长、同一用户 1 分钟最多 20 次上报", async () => {
  // 入口被 kill switch（AI_USER_CHAT_DAILY=0）关掉时：前端不会出现 AI 会话，
  // 直接调接口也不该继续攒时长。
  const a = await loginFresh();
  const status = await api(a.token, "GET", "/api/ai/user/status");
  const conversationId = String(status.body.conversationId ?? "");
  assert.ok(conversationId);
  process.env.AI_USER_CHAT_DAILY = "0";
  try {
    const blocked = await api(a.token, "POST", "/api/coins/ai-assistant-usage", {
      conversationId,
      resume: true,
    });
    assert.equal(blocked.status, 400);
    assert.match(String(blocked.body.error), /AI 助手/);
    // 被拒绝的上报不写时长：进度仍是 0。
    const blockedSummary = await coinSummary(a.token);
    assert.equal(ruleOf(blockedSummary, "ai_assistant_hour").progressSeconds, 0);
  } finally {
    delete process.env.AI_USER_CHAT_DAILY;
  }

  // 限流：同一用户 1 分钟最多 20 次（用全新账号，避免上面被拒绝那一拍的计数干扰）。
  const b = await loginFresh();
  const bStatus = await api(b.token, "GET", "/api/ai/user/status");
  const bConversationId = String(bStatus.body.conversationId ?? "");
  assert.ok(bConversationId);
  let lastStatus = 0;
  let lastBody: any = null;
  for (let index = 0; index < 21; index += 1) {
    const response = await api(b.token, "POST", "/api/coins/ai-assistant-usage", {
      conversationId: bConversationId,
      resume: true,
    });
    lastStatus = response.status;
    lastBody = response.body;
    if (index < 20) assert.equal(response.status, 200);
  }
  assert.equal(lastStatus, 429);
  assert.match(String(lastBody?.error), /频繁/);
});

/* -------------------------------------------------------------------------- */
/* 小程序玩小游戏时长（每满 1 小时 +10 币，每天最多 3 小时 = 30 币）              */
/* -------------------------------------------------------------------------- */

test("小程序玩小游戏时长：按上报间隔累计、resume 不计离开、每满 1 小时 +10（每天最多 3 小时）、跨天重置", async () => {
  const a = await loginFresh();
  const userId = a.user.id;
  const gameId = "2048";
  const base = beijingNoon(Date.now());

  // 不是小游戏 → 抛错，且不写任何时长。
  assert.throws(() => reportMiniGameUsage(app.db, userId, "not_a_game"), /小游戏/);
  assert.equal(readMiniGameUsageSeconds(app.db, userId, base), 0);

  // 第一拍 resume 只建立基线，不直接给时长。
  const first = reportMiniGameUsage(app.db, userId, gameId, {
    resume: true,
    now: base,
  });
  assert.equal(first.secondsToday, 0);
  assert.equal(first.secondsThisHour, 0);
  assert.equal(first.goalSeconds, 60 * 60);
  assert.equal(first.maxHoursToday, 3);
  assert.equal(first.hoursToday, 0);
  assert.equal(first.awarded, false);
  assert.equal(first.amount, 0);
  assert.equal(first.balance, 50); // 新手礼
  assert.equal(first.complete, false);

  // 30 秒后 +30；再过 60 秒 +60（服务端按两次上报的时间差累计）。
  const second = reportMiniGameUsage(app.db, userId, gameId, {
    now: base + 30_000,
  });
  assert.equal(second.secondsToday, 30);
  assert.equal(second.secondsThisHour, 30);
  const third = reportMiniGameUsage(app.db, userId, gameId, {
    now: base + 90_000,
  });
  assert.equal(third.secondsToday, 90);

  // 离开 10 分钟再回来（resume）：离开的这段时间不算「在玩」。
  let cursor = base + 690_000;
  const resumed = reportMiniGameUsage(app.db, userId, gameId, {
    resume: true,
    now: cursor,
  });
  assert.equal(resumed.secondsToday, 90);
  assert.equal(resumed.secondsThisHour, 90);
  assert.equal(resumed.hoursToday, 0);

  // 之后每 60 秒一拍，累计到第 1 个整点（3600 秒）→ 第 1 次发 10 币。
  // 90 + 58×60 = 3570，再补 30 秒正好 3600，避免整点被跨过导致口径歧义。
  for (let index = 0; index < 58; index += 1) {
    cursor += 60_000;
    reportMiniGameUsage(app.db, userId, gameId, { now: cursor });
  }
  cursor += 30_000;
  const firstAward = reportMiniGameUsage(app.db, userId, gameId, {
    now: cursor,
  });
  assert.equal(firstAward.secondsToday, 60 * 60);
  assert.equal(firstAward.awarded, true);
  assert.equal(firstAward.amount, 10);
  assert.equal(firstAward.balance, 60); // 50 新手礼 + 10
  assert.equal(firstAward.hoursToday, 1);
  assert.equal(firstAward.complete, false); // 每天最多 3 小时，才领 1 小时

  // 继续每 60 秒一拍到 7200 秒 → 第 2 次发 10：每满 1 小时都能再领，不是每天只发一次。
  let last = firstAward;
  for (let index = 0; index < 60; index += 1) {
    cursor += 60_000;
    last = reportMiniGameUsage(app.db, userId, gameId, { now: cursor });
  }
  assert.equal(last.secondsToday, 2 * 60 * 60);
  assert.equal(last.awarded, true);
  assert.equal(last.amount, 10);
  assert.equal(last.balance, 70);
  assert.equal(last.hoursToday, 2);
  assert.equal(last.complete, false);

  // 到 10800 秒 → 第 3 次发 10，达到每天 3 小时上限。
  for (let index = 0; index < 60; index += 1) {
    cursor += 60_000;
    last = reportMiniGameUsage(app.db, userId, gameId, { now: cursor });
  }
  assert.equal(last.secondsToday, 3 * 60 * 60);
  assert.equal(last.awarded, true);
  assert.equal(last.amount, 10);
  assert.equal(last.balance, 80);
  assert.equal(last.hoursToday, 3);
  assert.equal(last.maxHoursToday, 3);
  assert.equal(last.complete, true);

  // 领满后再上报：不再发币、余额不变（每天最多 3 次）。
  for (let index = 0; index < 3; index += 1) {
    cursor += 60_000;
    const capped = reportMiniGameUsage(app.db, userId, gameId, { now: cursor });
    assert.equal(capped.awarded, false);
    assert.equal(capped.amount, 0);
    assert.equal(capped.balance, 80);
    assert.equal(capped.hoursToday, 3);
    assert.equal(capped.secondsToday, 3 * 60 * 60); // 单日累计封顶 10800 秒
  }
  assert.equal(readMiniGameUsageSeconds(app.db, userId, cursor), 3 * 60 * 60);

  // 金币中心 summary：今日已领 30 币 / 3 次、已完成。
  const summary = getCoinSummary(app.db, userId);
  const rule = ruleOf(summary, "mini_game_hour");
  assert.equal(rule.label, "小程序玩满 1 小时");
  assert.equal(rule.amount, 10);
  assert.equal(rule.dailyCap, 30);
  assert.equal(rule.earnedToday, 30);
  assert.equal(rule.countToday, 3);
  assert.equal(rule.complete, true);
  // 明细里有 3 笔 reason=mini_game_hour / amount=10 的收入。
  const awards = listCoinTransactions(app.db, userId, { limit: 50 }).items.filter(
    (item) => item.reason === "mini_game_hour",
  );
  assert.equal(awards.length, 3);
  for (const award of awards) assert.equal(award.amount, 10);

  // 跨天：第二个自然日从 0 重新累计，可以再拿一次。
  const nextDayBase = base + DAY_MS;
  const day2First = reportMiniGameUsage(app.db, userId, gameId, {
    resume: true,
    now: nextDayBase,
  });
  assert.equal(day2First.secondsToday, 0);
  assert.equal(day2First.secondsThisHour, 0);
  assert.equal(day2First.hoursToday, 0);
  assert.equal(day2First.complete, false);
  assert.equal(readMiniGameUsageSeconds(app.db, userId, nextDayBase), 0);
  cursor = nextDayBase;
  let day2Last = day2First;
  for (let index = 0; index < 60; index += 1) {
    cursor += 60_000;
    day2Last = reportMiniGameUsage(app.db, userId, gameId, { now: cursor });
  }
  assert.equal(day2Last.secondsToday, 60 * 60);
  assert.equal(day2Last.awarded, true);
  assert.equal(day2Last.amount, 10);
  assert.equal(day2Last.balance, 90);
  assert.equal(day2Last.hoursToday, 1);
});

test("小程序玩小游戏时长接口：游戏校验、按上报累计发 10 币并广播 coins:updated", async () => {
  const a = await loginFresh();
  // 目标调小（2 秒 / 每天最多 2 小时）+ 上报间隔封顶 60 秒：HTTP 用例不用真等 1 小时。
  process.env.MINI_GAME_HOUR_GOAL_SECONDS = "2";
  process.env.MINI_GAME_HOUR_MAX_HOURS = "2";
  process.env.MINI_GAME_PING_CAP_MS = "60000";
  try {
    // 缺少游戏 id / 传一个非小游戏 → 400。
    const missing = await api(a.token, "POST", "/api/coins/minigame-usage", {});
    assert.equal(missing.status, 400);
    assert.match(String(missing.body.error), /缺少游戏 id/);
    const wrong = await api(a.token, "POST", "/api/coins/minigame-usage", {
      gameId: "not_a_game",
    });
    assert.equal(wrong.status, 400);
    assert.match(String(wrong.body.error), /这不是一个小游戏/);

    // 监听 coins:updated，确认发币时广播原因 / 文案。
    const socket = await openSocket(a.token);

    const first = await api(a.token, "POST", "/api/coins/minigame-usage", {
      gameId: "2048",
      resume: true,
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.secondsToday, 0);
    assert.equal(first.body.secondsThisHour, 0);
    assert.equal(first.body.awarded, false);
    assert.equal(first.body.goalSeconds, 2);
    assert.equal(first.body.maxHoursToday, 2);
    assert.equal(first.body.hoursToday, 0);
    assert.equal(first.body.complete, false);

    // 真实间隔上报：目标 2 秒时第 2 拍左右凑满并发 10 币。
    await sleep(1200);
    let last = await api(a.token, "POST", "/api/coins/minigame-usage", {
      gameId: "2048",
    });
    for (let index = 0; index < 8; index += 1) {
      if (last.body.awarded) break;
      await sleep(1400);
      last = await api(a.token, "POST", "/api/coins/minigame-usage", {
        gameId: "2048",
      });
    }
    assert.equal(last.body.awarded, true);
    assert.equal(last.body.amount, 10);
    assert.equal(last.body.balance, 60);
    assert.equal(last.body.hoursToday, 1);
    assert.equal(last.body.maxHoursToday, 2);
    assert.equal(last.body.complete, false);
    assert.equal(last.body.goalSeconds, 2);

    const event = await socket.next(
      "coins:updated",
      (payload: any) => payload.reason === "mini_game_hour",
    );
    assert.equal(event.delta, 10);
    assert.equal(event.label, "小程序玩满 1 小时");

    // 继续上报到第 2 次发币（每天最多 2 小时的测试口径）：每满 1 小时都能重复领。
    for (let index = 0; index < 8; index += 1) {
      if (last.body.hoursToday >= 2) break;
      await sleep(1400);
      last = await api(a.token, "POST", "/api/coins/minigame-usage", {
        gameId: "2048",
      });
    }
    assert.equal(last.body.awarded, true);
    assert.equal(last.body.amount, 10);
    assert.equal(last.body.balance, 70);
    assert.equal(last.body.hoursToday, 2);
    assert.equal(last.body.complete, true);

    // 领满后再上报不重复发币。
    await sleep(1200);
    const again = await api(a.token, "POST", "/api/coins/minigame-usage", {
      gameId: "2048",
    });
    assert.equal(again.body.awarded, false);
    assert.equal(again.body.amount, 0);
    assert.equal(again.body.balance, 70);
    assert.equal(again.body.hoursToday, 2);
    assert.equal(again.body.complete, true);

    // summary 里今日已领 20 币、任务已完成（测试口径下上限 2 小时 = 20 币）。
    const summary = await coinSummary(a.token);
    const rule = ruleOf(summary, "mini_game_hour");
    assert.equal(rule.earnedToday, 20);
    assert.equal(rule.countToday, 2);
    assert.equal(rule.complete, true);
    assert.equal(rule.goalSeconds, 2);
  } finally {
    delete process.env.MINI_GAME_HOUR_GOAL_SECONDS;
    delete process.env.MINI_GAME_HOUR_MAX_HOURS;
    delete process.env.MINI_GAME_PING_CAP_MS;
  }
});

/* -------------------------------------------------------------------------- */
/* 游戏商店                                                                    */
/* -------------------------------------------------------------------------- */

test("解锁游戏：404/400/402/409 与按局收费后的战绩放行", async () => {
  const a = await loginFresh();

  // 2026-12-03 起全部游戏按局收费：未买断也能玩，第一局按实时热度扣费
  //（新库里没人玩过数独 → 冷门档 1 币），首局还顺带解锁 first_play 成就 +5。
  const first = await api(a.token, "POST", "/api/miniapps/records", {
    gameId: "sudoku",
    mode: "solo",
    result: "complete",
  });
  assert.equal(first.status, 201);
  assert.equal(first.body.record.charged, 1);
  let summary = await coinSummary(a.token);
  assert.equal(summary.balance, 57); // 50 + 3（玩一局）- 1（按局费）+ 5（成就）

  // 免费游戏同样按局扣费：2048 有演示种子战绩（近 7 天多人玩过）→ 19 币档。
  const free = await api(a.token, "POST", "/api/miniapps/records", {
    gameId: "2048",
    mode: "solo",
    result: "complete",
    score: 128,
  });
  assert.equal(free.status, 201);
  assert.equal(free.body.record.charged, 19);
  summary = await coinSummary(a.token);
  assert.equal(summary.balance, 41); // 57 - 19 + 3
  assert.equal(ruleOf(summary, "mini_game").earnedToday, 6);

  // 不存在的游戏 404；免费游戏不需要购买 400。
  assert.equal(
    (await api(a.token, "POST", "/api/miniapps/not-a-game/unlock", {})).status,
    404,
  );
  const freeUnlock = await api(a.token, "POST", "/api/miniapps/2048/unlock", {});
  assert.equal(freeUnlock.status, 400);
  assert.match(String(freeUnlock.body.error), /免费/);

  // 余额不足 402：带「还差 X」且不扣币、不写解锁记录。
  app.db
    .prepare("UPDATE coin_accounts SET balance = 20 WHERE user_id = ?")
    .run(a.user.id);
  const poor = await api(a.token, "POST", "/api/miniapps/tetris/unlock", {});
  assert.equal(poor.status, 402);
  assert.match(String(poor.body.error), /还差 39 币/);
  summary = await coinSummary(a.token);
  assert.equal(summary.balance, 20);
  assert.equal(premiumOf(summary, "tetris").owned, false);

  // 解锁数独 39 币：余额归零、写入负数明细、商店变为已拥有。
  app.db
    .prepare("UPDATE coin_accounts SET balance = 39 WHERE user_id = ?")
    .run(a.user.id);
  const unlock = await api(a.token, "POST", "/api/miniapps/sudoku/unlock", {});
  assert.equal(unlock.status, 200);
  assert.equal(unlock.body.gameId, "sudoku");
  assert.equal(unlock.body.price, 39);
  assert.equal(unlock.body.owned, true);
  assert.equal(unlock.body.balance, 0);
  assert.equal(premiumOf(unlock.body.summary, "sudoku").owned, true);
  summary = await coinSummary(a.token);
  assert.equal(summary.balance, 0);
  assert.equal(summary.lifetimeSpent, 59); // 按局扣费 1 + 19 + 买断 39
  assert.equal(premiumOf(summary, "sudoku").owned, true);
  const page = await api(a.token, "GET", "/api/coins/transactions");
  const unlockTx = page.body.items.find((item: any) => item.reason === "game_unlock");
  assert.ok(unlockTx);
  assert.equal(unlockTx.amount, -39);
  assert.equal(unlockTx.balanceAfter, 0);
  assert.equal(unlockTx.label, "解锁游戏");

  // 重复解锁 409，余额与数据都不变。
  const duplicate = await api(a.token, "POST", "/api/miniapps/sudoku/unlock", {});
  assert.equal(duplicate.status, 409);
  assert.match(String(duplicate.body.error), /已经解锁/);
  assert.equal((await coinSummary(a.token)).balance, 0);

  // 买断过的游戏按局免费（grandfathered），mini_game 继续 +3。
  const allowed = await api(a.token, "POST", "/api/miniapps/records", {
    gameId: "sudoku",
    mode: "solo",
    result: "complete",
    durationMs: 30_000,
  });
  assert.equal(allowed.status, 201);
  assert.equal(allowed.body.record.charged, undefined);
  summary = await coinSummary(a.token);
  assert.equal(summary.balance, 3);
  assert.equal(ruleOf(summary, "mini_game").earnedToday, 9);
});

/* -------------------------------------------------------------------------- */
/* 命名                                                                        */
/* -------------------------------------------------------------------------- */

test("命名：保存 / 清空恢复默认 / 超长 400 / 审核 422 / 格式 400", async () => {
  const a = await loginFresh();
  const saved = await api(a.token, "PUT", "/api/coins/config", {
    coinName: "小鱼干",
    avatarName: "团子",
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.coinName, "小鱼干");
  assert.equal(saved.body.avatarName, "团子");
  assert.equal(saved.body.customCoinName, "小鱼干");
  assert.equal(saved.body.customAvatarName, "团子");

  let summary = await coinSummary(a.token);
  assert.equal(summary.coinName, "小鱼干");
  assert.equal(summary.avatarName, "团子");
  assert.equal(summary.customCoinName, "小鱼干");
  assert.equal(summary.customAvatarName, "团子");

  // 清空 = 恢复默认；只改传入的字段。
  const cleared = await api(a.token, "PUT", "/api/coins/config", { coinName: "" });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.coinName, "泡泡币");
  assert.equal(cleared.body.customCoinName, "");
  assert.equal(cleared.body.avatarName, "团子");
  const blank = await api(a.token, "PUT", "/api/coins/config", {
    avatarName: "   ",
  });
  assert.equal(blank.status, 200);
  assert.equal(blank.body.avatarName, "小泡泡");
  summary = await coinSummary(a.token);
  assert.equal(summary.customCoinName, "");
  assert.equal(summary.customAvatarName, "");
  assert.equal(summary.coinName, "泡泡币");
  assert.equal(summary.avatarName, "小泡泡");

  // 超长（按码点算）返回 400。
  const longCoin = await api(a.token, "PUT", "/api/coins/config", {
    coinName: "一二三四五六七八九",
  });
  assert.equal(longCoin.status, 400);
  assert.match(String(longCoin.body.error), /最多 8/);
  const longAvatar = await api(a.token, "PUT", "/api/coins/config", {
    avatarName: "一二三四五六七八九十一二三",
  });
  assert.equal(longAvatar.status, 400);
  assert.match(String(longAvatar.body.error), /最多 12/);
  // 审核不通过 422。
  const banned = await api(a.token, "PUT", "/api/coins/config", {
    coinName: "六合彩",
  });
  assert.equal(banned.status, 422);
  assert.ok(String(banned.body.error).length > 0);
  // 类型不对 400。
  const badType = await api(a.token, "PUT", "/api/coins/config", {
    coinName: 123,
  });
  assert.equal(badType.status, 400);
  assert.match(String(badType.body.error), /格式/);

  // emoji 按 1 个码点算，不算超长。
  const emoji = await api(a.token, "PUT", "/api/coins/config", {
    coinName: "🫧🫧🫧",
  });
  assert.equal(emoji.status, 200);
  assert.equal(emoji.body.coinName, "🫧🫧🫧");
});

/* -------------------------------------------------------------------------- */
/* 明细分页 / 账本一致性                                                        */
/* -------------------------------------------------------------------------- */

test("金币明细分页：before 游标取更早一页，limit 收口 1–50", async () => {
  const a = await loginFresh();
  const uid = a.user.id;
  const start = Date.parse("2027-04-01T12:00:00+08:00");
  // 先在 start 时刻懒创建账户（新手礼那条流水，时间上最旧）。
  getOrCreateCoinAccount(app.db, uid, start);
  // 每天一条 group_message：25 天 = 25 条流水 + 新手礼 1 条。
  for (let index = 0; index < 25; index += 1) {
    const result = awardCoins(app.db, uid, "group_message", {
      now: start + (index + 1) * DAY_MS,
    });
    assert.equal(result?.awarded, true);
  }

  const first = listCoinTransactions(app.db, uid, { limit: 10 });
  assert.equal(first.items.length, 10);
  assert.ok(first.before);
  const second = listCoinTransactions(app.db, uid, { limit: 10, before: first.before });
  assert.equal(second.items.length, 10);
  assert.ok(second.before);
  assert.ok(second.items[0].createdAt < first.before!);
  const third = listCoinTransactions(app.db, uid, { limit: 10, before: second.before });
  assert.equal(third.items.length, 6); // 26 - 20
  assert.equal(third.before, undefined);
  const ids = new Set(
    [...first.items, ...second.items, ...third.items].map((item) => item.id),
  );
  assert.equal(ids.size, 26);
  // 流水金额之和 = 余额（没有花币），最后一页最老一条是新手礼。
  const account = getOrCreateCoinAccount(app.db, uid, start);
  const all = listCoinTransactions(app.db, uid, { limit: 50 }).items;
  assert.equal(
    all.reduce((sum, item) => sum + item.amount, 0),
    account.balance,
  );
  assert.equal(all[all.length - 1].reason, "new_user_gift");

  // HTTP：limit=5 正常分页；非法 limit 收口（>50 按 50）。
  const httpFirst = await api(a.token, "GET", "/api/coins/transactions?limit=5");
  assert.equal(httpFirst.status, 200);
  assert.equal(httpFirst.body.items.length, 5);
  assert.ok(httpFirst.body.before);
  const httpSecond = await api(
    a.token,
    "GET",
    `/api/coins/transactions?limit=5&before=${httpFirst.body.before}`,
  );
  assert.equal(httpSecond.body.items.length, 5);
  assert.ok(httpSecond.body.items[0].createdAt < httpFirst.body.before);
  const clamped = await api(a.token, "GET", "/api/coins/transactions?limit=999");
  assert.equal(clamped.body.items.length, 26);
  assert.equal(clamped.body.before, undefined);
});

test("跨天封顶重置、ref 去重、余额永不为负与原子性", async () => {
  const a = await loginFresh();
  const uid = a.user.id;
  const base = Date.parse("2027-03-01T12:00:00+08:00");

  // 同一天发 12 条群消息：只发 10 次（每日 20 币封顶）。
  let awarded = 0;
  for (let index = 0; index < 12; index += 1) {
    if (awardCoins(app.db, uid, "group_message", { now: base + index * 1000 })?.awarded) {
      awarded += 1;
    }
  }
  assert.equal(awarded, 10);
  assert.equal(
    awardCoins(app.db, uid, "group_message", { now: base + 100_000 })?.awarded,
    false,
  );
  // 北京时间第二天上限重置。
  assert.equal(
    awardCoins(app.db, uid, "group_message", { now: base + DAY_MS })?.awarded,
    true,
  );

  // 唯一引用去重：同一个 ref 只记一笔。
  const ref = "coin-test:dedupe:1";
  const firstRef = awardCoins(app.db, uid, "moment_post", { now: base, ref });
  assert.equal(firstRef?.awarded, true);
  const duplicateRef = awardCoins(app.db, uid, "moment_post", {
    now: base + 1000,
    ref,
  });
  assert.equal(duplicateRef?.awarded, false);
  assert.equal(duplicateRef?.amount, 0);

  const account = getOrCreateCoinAccount(app.db, uid, base);
  const transactions = listCoinTransactions(app.db, uid, { limit: 50 }).items;
  assert.equal(
    transactions.reduce((sum, item) => sum + item.amount, 0),
    account.balance,
  );

  // 余额不足直接 402：余额、流水都不变（原子回滚）。
  const balanceBefore = account.balance;
  const txCountBefore = transactions.length;
  assert.throws(
    () => spendCoins(app.db, uid, { amount: balanceBefore + 1, reason: "game_unlock" }),
    (error: any) => error.status === 402,
  );
  assert.equal(getOrCreateCoinAccount(app.db, uid, base).balance, balanceBefore);
  assert.equal(
    listCoinTransactions(app.db, uid, { limit: 50 }).items.length,
    txCountBefore,
  );

  // 同一 ref 花币只扣一次。
  const spendFirst = spendCoins(app.db, uid, {
    amount: 5,
    reason: "game_unlock",
    ref: "coin-test:spend:1",
    now: base,
  });
  const spendSecond = spendCoins(app.db, uid, {
    amount: 5,
    reason: "game_unlock",
    ref: "coin-test:spend:1",
    now: base,
  });
  assert.equal(spendFirst.spent, true);
  assert.equal(spendSecond.spent, false);
  assert.equal(spendSecond.duplicate, true);
  assert.equal(getOrCreateCoinAccount(app.db, uid, base).balance, balanceBefore - 5);

  // 解锁余额不足：402 且不写解锁记录、不扣币（同一事务回滚）。
  const poor = await loginFresh();
  assert.throws(
    () => unlockMiniGame(app.db, poor.user.id, "tetris"),
    (error: any) => error.status === 402,
  );
  assert.equal(isMiniGameUnlocked(app.db, poor.user.id, "tetris"), false);
  assert.equal(getOrCreateCoinAccount(app.db, poor.user.id).balance, 50);
});

/* -------------------------------------------------------------------------- */
/* 老数据兼容 / AI 帮写                                                         */
/* -------------------------------------------------------------------------- */

test("老数据兼容：有付费游戏战绩没有解锁记录 → 补 price=0（grandfathered）", async () => {
  const legacyPath = path.join(
    tmpDir,
    `coin-backend-legacy-${process.pid}-${Date.now()}.db`,
  );
  try {
    const before = openDb(legacyPath);
    const now = Date.now();
    before
      .prepare(
        "INSERT INTO users (id, phone, name, avatar_color, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run("u_legacy", "13998765432", "老用户", "#FF2D55", now);
    before
      .prepare(
        `INSERT INTO mini_game_records
         (id, user_id, game_id, variant, mode, result, score, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("rec_legacy_sudoku", "u_legacy", "sudoku", "", "solo", "complete", 0, now);
    // 免费游戏战绩不应该被当成付费解锁。
    before
      .prepare(
        `INSERT INTO mini_game_records
         (id, user_id, game_id, variant, mode, result, score, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("rec_legacy_2048", "u_legacy", "2048", "", "solo", "complete", 128, now);
    before.close();

    // 重开一次走 openDb 末尾的兼容迁移。
    const reopened = openDb(legacyPath);
    try {
      assert.equal(isMiniGameUnlocked(reopened, "u_legacy", "sudoku"), true);
      assert.equal(isMiniGameUnlocked(reopened, "u_legacy", "tetris"), false);
      const summary = getCoinSummary(reopened, "u_legacy", now);
      const sudoku = summary.premiumGames.find((game: any) => game.gameId === "sudoku");
      assert.equal(sudoku?.owned, true);
      assert.equal(sudoku?.grandfathered, true);
      const tetris = summary.premiumGames.find((game: any) => game.gameId === "tetris");
      assert.equal(tetris?.owned, false);
      // 迁移补的记录是 price=0，不扣币。
      assert.equal(summary.balance, 50);
      assert.equal(summary.lifetimeSpent, 0);
    } finally {
      reopened.close();
    }
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) {
      rmSync(legacyPath + suffix, { force: true });
    }
  }
});

test("AI 帮写：成功一次 +2（每天 1 次）", async () => {
  const a = await loginFresh();
  const b = await loginFresh();
  const conversation = await api(a.token, "POST", "/api/conversations", {
    phone: b.user.phone,
  });
  const conversationId = conversation.body.conversation.id;
  const composed = await api(a.token, "POST", "/api/ai/compose", {
    conversationId,
    mode: "polish",
    draft: "你好呀",
  });
  assert.equal(composed.status, 200);
  assert.equal(composed.body.text, "假模型润色后的消息");
  let summary = await coinSummary(a.token);
  assert.equal(summary.balance, 52);
  assert.equal(ruleOf(summary, "ai_compose").earnedToday, 2);
  assert.equal(ruleOf(summary, "ai_compose").complete, true);

  // 第二次 AI 帮写仍然成功，但当天不再加币。
  const second = await api(a.token, "POST", "/api/ai/compose", {
    conversationId,
    mode: "polish",
    draft: "再来一次",
  });
  assert.equal(second.status, 200);
  summary = await coinSummary(a.token);
  assert.equal(summary.balance, 52);
  assert.equal(ruleOf(summary, "ai_compose").countToday, 1);
});

test("临时库清理：测试数据库文件在 .data 下（不碰 dev.db）", () => {
  assert.ok(TEST_DB.includes(`${path.sep}.data${path.sep}`));
  assert.ok(!TEST_DB.endsWith("dev.db"));
  assert.ok(existsSync(TEST_DB));
});
