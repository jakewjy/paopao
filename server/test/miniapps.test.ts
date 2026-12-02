import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import {
  MINIAPPS_MAX_SCORE,
  findMiniGame,
  miniGameLaunchInfo,
} from "../../shared/miniapps.ts";
import { prepareMiniGameTrialClaim } from "../src/db.ts";
import { legalReversiMoves } from "../../shared/reversi.ts";
import { jungleLegalMoves } from "../../shared/jungle.ts";
import { unoCanPlay, type UnoCard } from "../../shared/uno.ts";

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

async function post(token: string, pathname: string, body: unknown): Promise<any> {
  return (await postRaw(token, pathname, body)).json();
}

/**
 * 付费小游戏（COIN_SPEC.md §5）：未解锁时 POST /api/miniapps/records 会 403。
 * 这个文件只测战绩 / 排行，直接写解锁记录跳过「攒金币」流程。
 */
function unlockPremiumGames(userId: string, gameIds: string[]): void {
  const insert = app.db.prepare(
    `INSERT OR IGNORE INTO game_unlocks (user_id, game_id, price, created_at)
     VALUES (?, ?, 0, ?)`,
  );
  for (const gameId of gameIds) insert.run(userId, gameId, Date.now());
}

type GameSocket = {
  ws: WebSocket;
  send: (payload: Record<string, unknown>) => void;
  next: (
    type: string,
    predicate?: (event: any) => boolean,
    timeout?: number,
  ) => Promise<any>;
  close: () => void;
};

function createGameSocket(token: string): GameSocket {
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
      const waiter = waiters.splice(index, 1)[0];
      clearTimeout(waiter.timer);
      waiter.resolve(event);
    } else {
      buffer.push(event);
    }
  });

  const next = (
    type: string,
    predicate?: (event: any) => boolean,
    timeout = 5000,
  ): Promise<any> => {
    const index = buffer.findIndex(
      (event) =>
        event.type === type && (!predicate || predicate(event)),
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
    close: () => ws.close(),
  };
}

async function openSocket(token: string): Promise<GameSocket> {
  const socket = createGameSocket(token);
  await socket.next("ready");
  return socket;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-miniapps-test-"));
  app = createApp({ dbPath: path.join(tmp, "test.db") });
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", resolve),
  );
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.afterEach(() => {
  // 新游窗口用例会临时固定「现在」，避免污染后续用例。
  delete process.env.MINIAPP_NOW_MS;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("small apps: overview, personal bests and leaderboards", async () => {
  const a = await login("13710000001");
  // 扫雷是付费游戏（39 币）：先模拟已解锁，再测跳过战绩 / 排行榜。
  unlockPremiumGames(a.user.id, ["minesweeper"]);
  const overview = await get(a.token, "/api/miniapps/overview");
  assert.ok(Array.isArray(overview.overview.stats));
  assert.equal(overview.overview.stats.length, 0);
  assert.equal(overview.overview.recent.length, 0);
  assert.ok(overview.overview.totals.players >= 4);
  assert.ok(overview.overview.totals.matches > 0);

  const board = await get(a.token, "/api/miniapps/leaderboard?gameId=2048");
  assert.equal(board.leaderboard.metric, "score");
  assert.ok(board.leaderboard.entries.length > 0);
  assert.equal(board.leaderboard.me, null);

  const missing = await fetch(`${base}/api/miniapps/leaderboard?gameId=nope`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(missing.status, 404);

  // 扫雷按用时排行：成绩由服务端收口，score 不参与排名。
  const mines = await postRaw(a.token, "/api/miniapps/records", {
    gameId: "minesweeper",
    variant: "easy",
    mode: "solo",
    result: "complete",
    durationMs: 28_000,
    score: 999_999,
  });
  assert.equal(mines.status, 201);
  const minesBody = await mines.json();
  assert.equal(minesBody.record.score, 0);
  assert.equal(minesBody.record.durationMs, 28_000);
  const minesBoard = await get(
    a.token,
    "/api/miniapps/leaderboard?gameId=minesweeper&variant=easy",
  );
  assert.equal(minesBoard.leaderboard.metric, "time");
  assert.equal(minesBoard.leaderboard.entries[0].userId, a.user.id);
  assert.equal(minesBoard.leaderboard.me.rank, 1);
  assert.equal(minesBoard.leaderboard.me.value, 28_000);

  // 2048 分数异常时按上限收口。
  const huge = await post(a.token, "/api/miniapps/records", {
    gameId: "2048",
    variant: "classic",
    mode: "solo",
    result: "complete",
    score: 9_999_999_999,
    durationMs: 60_000,
  });
  assert.equal(huge.record.score, MINIAPPS_MAX_SCORE);
  const scoreBoard = await get(a.token, "/api/miniapps/leaderboard?gameId=2048");
  assert.equal(scoreBoard.leaderboard.entries[0].userId, a.user.id);

  // 棋类只接受联机胜负；分数由服务端折算成 3 分。
  const chess = await post(a.token, "/api/miniapps/records", {
    gameId: "chess",
    variant: "classic",
    mode: "online",
    result: "win",
    score: 0,
  });
  assert.equal(chess.record.score, 3);
  const winBoard = await get(a.token, "/api/miniapps/leaderboard?gameId=chess");
  const mine = winBoard.leaderboard.entries.find(
    (entry: any) => entry.userId === a.user.id,
  );
  assert.equal(mine.value, 1);
  assert.equal(mine.wins, 1);
  assert.equal(mine.losses, 0);

  // 校验：不存在的游戏、单人游戏伪装联机、棋类伪装单人、未知模式。
  for (const body of [
    { gameId: "nope", mode: "solo", result: "complete" },
    { gameId: "minesweeper", mode: "online", result: "complete" },
    { gameId: "chess", mode: "solo", result: "win" },
    { gameId: "2048", mode: "alien", result: "complete" },
    { gameId: "2048", mode: "solo", result: "nonsense" },
  ]) {
    const response = await postRaw(a.token, "/api/miniapps/records", body);
    assert.equal(response.status, 400, JSON.stringify(body));
  }
});

test("small apps: new game board, free trial and trial task rewards", async () => {
  const MINI_DAY = 24 * 60 * 60 * 1000;
  // 纯函数边界：上架前不是新游；前 3 天免费；第 3 天起恢复付费；14 天后退出新游榜。
  const unblock = findMiniGame("unblock");
  assert.ok(unblock);
  assert.ok(unblock.launchedAt);
  const launchedAt = Date.parse(unblock.launchedAt);
  assert.equal(miniGameLaunchInfo(unblock, launchedAt - 1000)?.isNew, false);
  const duringTrial = miniGameLaunchInfo(unblock, launchedAt + 1000);
  assert.equal(duringTrial?.isNew, true);
  assert.equal(duringTrial?.freeTrial, true);
  const afterTrial = miniGameLaunchInfo(unblock, launchedAt + 3 * MINI_DAY);
  assert.equal(afterTrial?.isNew, true);
  assert.equal(afterTrial?.freeTrial, false);
  const afterNewWindow = miniGameLaunchInfo(unblock, launchedAt + 14 * MINI_DAY);
  assert.equal(afterNewWindow?.isNew, false);

  // 固定「现在」在上架后 1 小时：以后任何一天跑测试，限免 / 新游榜都仍然成立。
  process.env.MINIAPP_NOW_MS = String(launchedAt + 3 * 60 * 60 * 1000);

  const a = await login("13710000099");
  const before = await get(a.token, "/api/miniapps/overview");
  assert.ok(Array.isArray(before.overview.trending));
  for (const item of before.overview.trending) {
    assert.ok(item.plays > 0);
    assert.ok(item.players > 0);
    assert.ok(item.averageDurationMs === null || item.averageDurationMs > 0);
  }
  assert.ok(before.overview.trial.games.length >= 6);
  const trialIds = before.overview.trial.games.map((game: any) => game.gameId);
  assert.ok(trialIds.includes("unblock"));
  assert.ok(trialIds.includes("empirestrikes"));
  const beforeUnblock = before.overview.trial.games.find(
    (game: any) => game.gameId === "unblock",
  );
  assert.equal(beforeUnblock.freeTrial, true);
  assert.equal(beforeUnblock.myPlays, 0);
  assert.equal(beforeUnblock.claimableReward, 0);
  assert.equal(beforeUnblock.rank >= 1, true);
  assert.equal(beforeUnblock.tasks.length, 3);

  // 付费游戏在免费试玩期内不买也能写战绩（越权校验在服务端，不是前端藏按钮）。
  const first = await postRaw(a.token, "/api/miniapps/records", {
    gameId: "unblock",
    variant: "classic",
    mode: "solo",
    result: "complete",
    durationMs: 42_000,
  });
  assert.equal(first.status, 201);
  const after = await get(a.token, "/api/miniapps/overview");
  const afterUnblock = after.overview.trial.games.find(
    (game: any) => game.gameId === "unblock",
  );
  assert.equal(afterUnblock.myPlays, 1);
  assert.equal(afterUnblock.players, 1);
  assert.equal(afterUnblock.plays, 1);
  assert.equal(afterUnblock.averageDurationMs, 42_000);
  assert.equal(
    afterUnblock.tasks.find((task: any) => task.id === "play_1").claimable,
    true,
  );
  assert.equal(afterUnblock.claimableReward, 3);
  const trend = after.overview.trending.find(
    (item: any) => item.gameId === "unblock",
  );
  assert.ok(trend);
  assert.ok(trend.plays >= 1);
  assert.ok(trend.averageDurationMs >= 42_000);

  // 第一档领 3 币：新手礼 50 + 玩一局 3 + 试玩任务 3 = 56。
  const claimOne = await postRaw(a.token, "/api/miniapps/trial/claim", {
    gameId: "unblock",
    taskId: "play_1",
  });
  assert.equal(claimOne.status, 200);
  const claimOneBody = await claimOne.json();
  assert.equal(claimOneBody.awarded, true);
  assert.equal(claimOneBody.amount, 3);
  assert.equal(claimOneBody.balance, 56);
  assert.equal(
    claimOneBody.trial.games
      .find((game: any) => game.gameId === "unblock")
      .tasks.find((task: any) => task.id === "play_1").claimed,
    true,
  );

  // 同一档重复领 409；没完成的档位 400 且文案给出还差几局。
  const duplicate = await postRaw(a.token, "/api/miniapps/trial/claim", {
    gameId: "unblock",
    taskId: "play_1",
  });
  assert.equal(duplicate.status, 409);
  const tooEarly = await postRaw(a.token, "/api/miniapps/trial/claim", {
    gameId: "unblock",
    taskId: "play_3",
  });
  assert.equal(tooEarly.status, 400);
  assert.match((await tooEarly.json()).error, /还差 2 局/);

  // 再玩 2 局凑满 3 局，领第二档 8 币。
  for (let index = 0; index < 2; index += 1) {
    const response = await postRaw(a.token, "/api/miniapps/records", {
      gameId: "unblock",
      variant: "classic",
      mode: "solo",
      result: "complete",
      durationMs: 40_000 + index * 5_000,
    });
    assert.equal(response.status, 201);
  }
  const claimThree = await postRaw(a.token, "/api/miniapps/trial/claim", {
    gameId: "unblock",
    taskId: "play_3",
  });
  assert.equal(claimThree.status, 200);
  const claimThreeBody = await claimThree.json();
  assert.equal(claimThreeBody.amount, 8);
  assert.equal(claimThreeBody.balance, 70);

  // 金币中心能看到「新游试玩任务」的今日累计 11 币。
  const coins = await get(a.token, "/api/coins/summary");
  const rule = coins.rules.find((item: any) => item.id === "new_game_trial");
  assert.ok(rule);
  assert.equal(rule.earnedToday, 11);
  assert.equal(rule.group, "fun");

  // 免费试玩第 3 天结束后恢复付费墙：未购买再写战绩 403。
  process.env.MINIAPP_NOW_MS = String(launchedAt + 4 * MINI_DAY);
  const locked = await postRaw(a.token, "/api/miniapps/records", {
    gameId: "unblock",
    variant: "classic",
    mode: "solo",
    result: "complete",
    durationMs: 30_000,
  });
  assert.equal(locked.status, 403);

  // 新游窗口结束后不能再领，即使局数已经够。
  assert.throws(
    () =>
      prepareMiniGameTrialClaim(
        app.db,
        a.user.id,
        "unblock",
        "play_1",
        launchedAt + 15 * MINI_DAY,
      ),
    /已经结束/,
  );
});

test("small apps: online gomoku room, turns, win, records and rematch", async () => {
  const a = await login("13710000002");
  const b = await login("13710000003");
  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  try {
    socketA.send({ type: "game:create", gameId: "gomoku" });
    const waiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    assert.equal(waiting.room.host.id, a.user.id);
    assert.equal(waiting.room.guest, null);
    const code = waiting.room.code;
    assert.equal(code.length, 5);

    socketB.send({ type: "game:join", code });
    const roomA = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    const roomB = await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    assert.equal(roomA.room.mySide, "black");
    assert.equal(roomB.room.mySide, "white");
    assert.equal(roomA.room.turnSide, "black");

    // 黑棋天元；白棋立即收到同一份棋盘状态。
    socketA.send({ type: "game:move", roomId: roomA.room.id, index: 112 });
    const stateB = await socketB.next(
      "game:state",
      (event) => event.room.moveCount === 1,
    );
    assert.equal(stateB.room.state[112], 1);
    assert.equal(stateB.room.turnSide, "white");

    // 没轮到黑棋走时落子会被服务端拒绝。
    socketA.send({
      type: "game:move",
      roomId: roomA.room.id,
      index: 113,
    });
    const error = await socketA.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.match(error.message, /还没轮到你/);

    // 白棋落子后，黑棋再补四颗横向连五。
    socketB.send({ type: "game:move", roomId: roomA.room.id, index: 0 });
    await socketA.next(
      "game:state",
      (event) => event.room.moveCount === 2,
    );

    const blackMoves = [108, 109, 110, 111];
    for (let index = 0; index < blackMoves.length; index += 1) {
      socketA.send({
        type: "game:move",
        roomId: roomA.room.id,
        index: blackMoves[index],
      });
      if (index < blackMoves.length - 1) {
        const afterBlack = await socketB.next(
          "game:state",
          (event) => event.room.moveCount === 3 + index * 2,
        );
        assert.equal(afterBlack.room.state[blackMoves[index]], 1);
        socketB.send({
          type: "game:move",
          roomId: roomA.room.id,
          index: index + 1,
        });
        const afterWhite = await socketA.next(
          "game:state",
          (event) => event.room.moveCount === 4 + index * 2,
        );
        assert.equal(afterWhite.room.state[index + 1], 2);
      }
    }
    const finalOver = await socketA.next("game:over");
    assert.equal(finalOver.room.winnerSide, "black");
    assert.equal(finalOver.room.reason, "five-in-a-row");
    assert.equal(finalOver.room.status, "finished");
    const overB = await socketB.next("game:over");
    assert.equal(overB.room.winnerSide, "black");

    const overviewA = await get(a.token, "/api/miniapps/overview");
    const gomokuA = overviewA.overview.stats.find(
      (stat: any) => stat.gameId === "gomoku",
    );
    assert.ok(gomokuA.wins >= 1);
    const overviewB = await get(b.token, "/api/miniapps/overview");
    const gomokuB = overviewB.overview.stats.find(
      (stat: any) => stat.gameId === "gomoku",
    );
    assert.ok(gomokuB.losses >= 1);

    // 双方都点再来一局：棋盘清空、黑白交换。
    socketA.send({ type: "game:rematch", roomId: roomA.room.id });
    await socketA.next(
      "game:state",
      (event) => event.room.rematchVotes.length === 1,
    );
    socketB.send({ type: "game:rematch", roomId: roomA.room.id });
    const nextA = await socketA.next(
      "game:state",
      (event) => event.room.moveCount === 0 && event.room.status === "playing",
    );
    const nextB = await socketB.next(
      "game:state",
      (event) => event.room.moveCount === 0 && event.room.status === "playing",
    );
    assert.equal(nextA.room.mySide, "white");
    assert.equal(nextB.room.mySide, "black");
    assert.equal(nextA.room.state.every((cell: number) => cell === 0), true);

    // 认输后对手获胜。
    socketA.send({ type: "game:resign", roomId: roomA.room.id });
    const resignB = await socketB.next("game:over");
    assert.equal(resignB.room.winnerSide, "black");
    assert.equal(resignB.room.reason, "resign");
  } finally {
    socketA.close();
    socketB.close();
  }
});

test("small apps: reconnect present clears the opponent offline state", async () => {
  const a = await login("13710000006");
  const b = await login("13710000007");
  const socketA = await openSocket(a.token);
  let socketB = await openSocket(b.token);

  try {
    socketA.send({ type: "game:create", gameId: "gomoku" });
    const waiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    socketB.send({ type: "game:join", code: waiting.room.code });
    const roomA = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );

    socketB.close();
    const offline = await socketA.next("game:opponent");
    assert.equal(offline.userId, b.user.id);
    assert.equal(offline.online, false);

    socketB = await openSocket(b.token);
    // 重连后先把服务端补回来的房间收掉，再明确告诉它「我回到棋盘了」。
    await socketB.next(
      "game:room",
      (event) => event.room.id === roomA.room.id,
    );
    socketB.send({ type: "game:present", roomId: roomA.room.id });
    const online = await socketA.next("game:opponent");
    assert.equal(online.userId, b.user.id);
    assert.equal(online.online, true);

    // 对局仍然可以继续。
    socketA.send({ type: "game:move", roomId: roomA.room.id, index: 112 });
    const state = await socketB.next(
      "game:state",
      (event) => event.room.moveCount === 1,
    );
    assert.equal(state.room.state[112], 1);

    socketB.send({ type: "game:resign", roomId: roomA.room.id });
    const over = await socketA.next("game:over");
    assert.equal(over.room.winnerSide, "black");
  } finally {
    socketA.close();
    socketB.close();
  }
});

test("small apps: invite, chess move validation and quick match", async () => {
  const a = await login("13710000004");
  const b = await login("13710000005");
  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  try {
    // 建房时直接邀请在线好友。
    socketA.send({
      type: "game:create",
      gameId: "chess",
      inviteUserId: b.user.id,
    });
    const waiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    const invite = await socketB.next("game:invite");
    assert.equal(invite.code, waiting.room.code);
    assert.equal(invite.from.id, a.user.id);
    assert.equal(invite.gameId, "chess");

    socketB.send({ type: "game:join", code: invite.code });
    const roomA = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    assert.equal(roomA.room.hostSide, "white");
    assert.equal(roomA.room.guestSide, "black");

    // 白兵 e2-e4；黑棋收到棋盘。
    socketA.send({
      type: "game:move",
      roomId: roomA.room.id,
      move: { from: 12, to: 28 },
    });
    const stateB = await socketB.next(
      "game:state",
      (event) => event.room.moveCount === 1,
    );
    assert.equal(stateB.room.state.board[28]?.type, "p");
    assert.equal(stateB.room.state.board[28]?.color, "w");

    // 黑棋往自己王占据的格子里走——非法。
    socketB.send({
      type: "game:move",
      roomId: roomA.room.id,
      move: { from: 52, to: 60 },
    });
    const error = await socketB.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.match(error.message, /不合规则/);

    // 正常 e7-e5。
    socketB.send({
      type: "game:move",
      roomId: roomA.room.id,
      move: { from: 52, to: 36 },
    });
    const stateA = await socketA.next(
      "game:state",
      (event) => event.room.moveCount === 2,
    );
    assert.equal(stateA.room.state.board[36]?.type, "p");
    assert.equal(stateA.room.state.board[36]?.color, "b");

    socketB.send({ type: "game:resign", roomId: roomA.room.id });
    const over = await socketA.next("game:over");
    assert.equal(over.room.winnerSide, "white");
    await socketB.next("game:over");

    // 快速匹配：两个人都进队列后自动开局。
    socketA.send({ type: "game:queue", gameId: "chess" });
    socketB.send({ type: "game:queue", gameId: "chess" });
    const matchedA = await socketA.next("game:matched");
    const matchedB = await socketB.next("game:matched");
    assert.ok(matchedA.opponent.id === b.user.id);
    assert.ok(matchedB.opponent.id === a.user.id);
    assert.equal(matchedA.roomId, matchedB.roomId);
    const queueRoomA = await socketA.next(
      "game:room",
      (event) =>
        event.room.status === "playing" &&
        event.room.id === matchedA.roomId,
    );
    const queueRoomB = await socketB.next(
      "game:room",
      (event) =>
        event.room.status === "playing" &&
        event.room.id === matchedB.roomId,
    );
    assert.equal(queueRoomA.room.id, queueRoomB.room.id);

    // 清理房间。
    socketA.send({ type: "game:leave", roomId: queueRoomA.room.id });
    await socketB.next("game:over");
  } finally {
    socketA.close();
    socketB.close();
  }
});

test("small apps: new games, friend leaderboard and partner levels", async () => {
  const a = await login("13710000008");
  const b = await login("13710000009");
  await post(a.token, "/api/conversations", { phone: b.user.phone });
  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  try {
    // 井字棋：A（X）先手，三连获胜。
    socketA.send({ type: "game:create", gameId: "tictactoe" });
    const waiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    socketB.send({ type: "game:join", code: waiting.room.code });
    const roomA = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    assert.equal(roomA.room.gameId, "tictactoe");

    const play = async (
      sender: GameSocket,
      receiver: GameSocket,
      index: number,
      nextCount: number,
    ) => {
      sender.send({ type: "game:move", roomId: roomA.room.id, index });
      return receiver.next(
        "game:state",
        (event) => event.room.moveCount === nextCount,
      );
    };
    await play(socketA, socketB, 0, 1);
    await play(socketB, socketA, 3, 2);
    await play(socketA, socketB, 1, 3);
    await play(socketB, socketA, 4, 4);
    socketA.send({ type: "game:move", roomId: roomA.room.id, index: 2 });
    const ticOverA = await socketA.next("game:over");
    const ticOverB = await socketB.next("game:over");
    assert.equal(ticOverA.room.winnerSide, "black");
    assert.equal(ticOverA.room.reason, "three-in-a-row");
    assert.equal(ticOverB.room.winnerSide, "black");
    socketA.send({ type: "game:leave", roomId: roomA.room.id });
    socketB.send({ type: "game:leave", roomId: roomA.room.id });
    await new Promise((resolve) => setTimeout(resolve, 60));

    // 四子棋：A 在 0 列连落四子，B 在 1 列配合。
    socketA.send({ type: "game:create", gameId: "connect4" });
    const c4Waiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    socketB.send({ type: "game:join", code: c4Waiting.room.code });
    const c4Room = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    for (let index = 0; index < 3; index += 1) {
      socketA.send({ type: "game:move", roomId: c4Room.room.id, index: 0 });
      await socketB.next(
        "game:state",
        (event) => event.room.moveCount === index * 2 + 1,
      );
      socketB.send({ type: "game:move", roomId: c4Room.room.id, index: 1 });
      await socketA.next(
        "game:state",
        (event) => event.room.moveCount === index * 2 + 2,
      );
    }
    socketA.send({ type: "game:move", roomId: c4Room.room.id, index: 0 });
    const c4Over = await socketA.next("game:over");
    assert.equal(c4Over.room.winnerSide, "black");
    assert.equal(c4Over.room.reason, "four-in-a-row");
    await socketB.next("game:over");

    // 黑白棋：黑棋先下，白棋跟一手，然后认输。
    socketA.send({ type: "game:create", gameId: "reversi" });
    const rvWaiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    socketB.send({ type: "game:join", code: rvWaiting.room.code });
    const rvRoom = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    socketA.send({ type: "game:move", roomId: rvRoom.room.id, index: 19 });
    const rvStateB = await socketB.next(
      "game:state",
      (event) => event.room.moveCount === 1,
    );
    assert.equal(rvStateB.room.state.turn, 2);
    const whiteMove = legalReversiMoves(
      rvStateB.room.state.board,
      2,
    )[0];
    socketB.send({ type: "game:move", roomId: rvRoom.room.id, index: whiteMove });
    const rvStateA = await socketA.next(
      "game:state",
      (event) => event.room.moveCount === 2,
    );
    assert.equal(rvStateA.room.state.moves, 2);
    socketB.send({ type: "game:resign", roomId: rvRoom.room.id });
    const rvOver = await socketA.next("game:over");
    assert.equal(rvOver.room.winnerSide, "black");
    await socketB.next("game:over");

    // 好友等级：A/B 已经一起玩过 3 种游戏，搭档等级上升。
    const social = await get(a.token, "/api/miniapps/social");
    const friend = social.social.friends.find(
      (item: any) => item.user.id === b.user.id,
    );
    assert.ok(friend, "B should be in A's friend list");
    assert.ok(friend.pair.matches >= 3);
    assert.ok(friend.partnerLevel.level >= 2);
    assert.ok(friend.level.level >= 1);
    assert.ok(
      social.social.recentOpponents.some(
        (item: any) => item.user.id === b.user.id,
      ),
    );

    // 好友榜只包含自己 + 好友，不包含演示种子用户。
    const friendBoard = await get(
      a.token,
      "/api/miniapps/leaderboard?gameId=tictactoe&scope=friends",
    );
    assert.equal(friendBoard.leaderboard.scope, "friends");
    assert.ok(friendBoard.leaderboard.entries.length >= 1);
    assert.ok(
      friendBoard.leaderboard.entries.every(
        (entry: any) =>
          entry.userId === a.user.id || entry.userId === b.user.id,
      ),
    );
    assert.equal(friendBoard.leaderboard.entries[0].userId, a.user.id);
    assert.ok(friendBoard.leaderboard.entries[0].level >= 1);

    const allBoard = await get(
      a.token,
      "/api/miniapps/leaderboard?gameId=tictactoe&scope=all",
    );
    assert.equal(allBoard.leaderboard.scope, "all");
  } finally {
    socketA.close();
    socketB.close();
  }
});

test("small apps: jungle chess and real-time pong rooms", async () => {
  const a = await login("13710000010");
  const b = await login("13710000011");
  // 俄罗斯方块是付费游戏（59 币）：先模拟已解锁，再测单人分数上报。
  unlockPremiumGames(a.user.id, ["tetris"]);
  await post(a.token, "/api/conversations", { phone: b.user.phone });
  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  try {
    // 斗兽棋：建房、加入、走一步、认输。
    socketA.send({ type: "game:create", gameId: "jungle" });
    const jWaiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    socketB.send({ type: "game:join", code: jWaiting.room.code });
    const jRoomA = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    assert.equal(jRoomA.room.gameId, "jungle");
    assert.equal(jRoomA.room.state.board.length, 63);
    assert.equal(jRoomA.room.state.turn, 1);
    const firstMove = jungleLegalMoves(jRoomA.room.state)[0];
    assert.ok(firstMove);
    socketA.send({
      type: "game:move",
      roomId: jRoomA.room.id,
      from: firstMove.from,
      to: firstMove.to,
    });
    const jState = await socketB.next("game:state");
    assert.equal(jState.room.moveCount, 1);
    assert.equal(jState.room.state.turn, 2);
    assert.equal(jState.room.state.board[firstMove.to], firstMove.piece);
    socketB.send({ type: "game:resign", roomId: jRoomA.room.id });
    const jOver = await socketA.next("game:over");
    assert.equal(jOver.room.winnerSide, "black");
    await socketB.next("game:over");

    // 乒乓：房间启动服务端 tick，球拍输入会被写入状态，认输结束。
    socketA.send({ type: "game:create", gameId: "pong" });
    const pWaiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    socketB.send({ type: "game:join", code: pWaiting.room.code });
    const pRoom = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    assert.equal(pRoom.room.gameId, "pong");
    assert.ok(pRoom.room.state.ball);
    assert.ok(pRoom.room.state.paddles);
    socketA.send({ type: "game:move", roomId: pRoom.room.id, x: 24 });
    // tick 会持续广播 game:state，等到球拍接近目标、tick 前进即可。
    let pState = await socketA.next("game:state");
    for (let index = 0; index < 20; index += 1) {
      if (pState.room.state.tick >= 2 && pState.room.state.paddles.black < 50) {
        break;
      }
      pState = await socketA.next("game:state");
    }
    assert.ok(pState.room.state.tick >= 1);
    assert.ok(pState.room.state.paddles.black < 50);
    socketB.send({ type: "game:resign", roomId: pRoom.room.id });
    const pOver = await socketA.next("game:over");
    assert.equal(pOver.room.winnerSide, "black");
    await socketB.next("game:over");

    const overview = await get(b.token, "/api/miniapps/overview");
    const jungle = overview.overview.stats.find(
      (item: any) => item.gameId === "jungle",
    );
    assert.ok(jungle.plays >= 1);
    const pongStat = overview.overview.stats.find(
      (item: any) => item.gameId === "pong",
    );
    assert.ok(pongStat.plays >= 1);

    // 俄罗斯方块走单人分数上报，排行榜口径是最高分。
    const tetris = await post(a.token, "/api/miniapps/records", {
      gameId: "tetris",
      variant: "classic",
      mode: "solo",
      result: "complete",
      score: 1234,
      durationMs: 45_000,
      detail: "消除 5 行 · Lv.2",
    });
    assert.equal(tetris.record.score, 1234);
    const tetrisBoard = await get(
      a.token,
      "/api/miniapps/leaderboard?gameId=tetris&variant=classic",
    );
    assert.equal(tetrisBoard.leaderboard.metric, "score");
    assert.equal(tetrisBoard.leaderboard.entries[0].value, 1234);

    const lobby = await get(a.token, "/api/miniapps/lobby");
    assert.equal(typeof lobby.queues.jungle, "number");
    assert.equal(typeof lobby.queues.pong, "number");
  } finally {
    socketA.close();
    socketB.close();
  }
});

test("party games: draw & guess and werewolf rooms", async () => {
  // 你画我猜：3 人建房、开始、猜对、实时笔迹。
  const drawUsers = await Promise.all([
    login("13710000021"),
    login("13710000022"),
    login("13710000023"),
  ]);
  const drawSockets = await Promise.all(drawUsers.map((user) => openSocket(user.token)));
  drawSockets[0].send({ type: "game:party-create", gameId: "drawguess" });
  const waiting = await drawSockets[0].next("game:party-room");
  assert.equal(waiting.room.status, "waiting");
  const drawCode = waiting.room.code;
  for (let index = 1; index < 3; index += 1) {
    drawSockets[index].send({ type: "game:party-join", code: drawCode });
    await drawSockets[index].next("game:party-room");
  }
  drawSockets[0].send({
    type: "game:party-start",
    roomId: waiting.room.id,
  });
  const startedPromise = Promise.all(
    drawSockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  const startedRooms = await Promise.race([
    startedPromise,
    drawSockets[0].next("error").then((event) => {
      throw new Error(`party error: ${JSON.stringify(event)}`);
    }),
  ]);
  const drawerIndex = startedRooms.findIndex(
    (event) => event.room.self.isDrawer === true,
  );
  assert.ok(drawerIndex >= 0);
  const word = startedRooms[drawerIndex].room.self.drawWord as string;
  assert.ok(word.length >= 2);
  assert.ok(startedRooms[drawerIndex].room.draw.strokes.length === 0);
  const drawerSocket = drawSockets[drawerIndex];
  const guesserIndex = drawerIndex === 0 ? 1 : 0;
  drawSockets[guesserIndex].send({
    type: "game:party-chat",
    roomId: startedRooms[guesserIndex].room.id,
    text: word,
  });
  const correct = await drawSockets[guesserIndex].next("game:party-room", (event) =>
    event.room.draw?.guessedIds.includes(drawUsers[guesserIndex].user.id),
  );
  // 画手的一笔会实时广播给猜词者。
  drawerSocket.send({
    type: "game:party-draw",
    roomId: correct.room.id,
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.2 },
    ],
    color: "#ff375f",
    width: 4,
    tool: "pen",
    done: true,
  });
  const strokeEvent = await drawSockets[guesserIndex].next("game:party-draw");
  assert.equal(strokeEvent.points.length, 2);
  // 所有猜词者都猜对后进入答案揭晓。
  for (let index = 0; index < 3; index += 1) {
    if (index === drawerIndex || index === guesserIndex) continue;
    drawSockets[index].send({
      type: "game:party-chat",
      roomId: startedRooms[index].room.id,
      text: word,
    });
  }
  const reveal = await drawSockets[0].next(
    "game:party-room",
    (event) => event.room.phase === "reveal",
  );
  assert.equal(reveal.room.draw.revealedWord, word);
  for (const socket of drawSockets) socket.close();

  // 狼人杀：6 人开局、身份私密、狼人/预言家同时行动后天亮。
  const wolfUsers = await Promise.all(
    Array.from({ length: 6 }, (_, index) => login(`1371000003${index}`)),
  );
  const wolfSockets = await Promise.all(wolfUsers.map((user) => openSocket(user.token)));
  wolfSockets[0].send({ type: "game:party-create", gameId: "werewolf" });
  const wolfWaiting = await wolfSockets[0].next("game:party-room");
  assert.equal(wolfWaiting.room.minPlayers, 6);
  const wolfCode = wolfWaiting.room.code;
  for (let index = 1; index < 6; index += 1) {
    wolfSockets[index].send({ type: "game:party-join", code: wolfCode });
    await wolfSockets[index].next("game:party-room");
  }
  wolfSockets[0].send({
    type: "game:party-start",
    roomId: wolfWaiting.room.id,
  });
  const nightRooms = await Promise.all(
    wolfSockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  assert.equal(nightRooms[0].room.phase, "night");
  const wolves: number[] = [];
  let seerIndex = -1;
  nightRooms.forEach((event, index) => {
    const role = event.room.self.role;
    if (role === "wolf") wolves.push(index);
    if (role === "seer") seerIndex = index;
  });
  assert.equal(wolves.length, 2);
  assert.ok(seerIndex >= 0);
  const villagerIndex = nightRooms.findIndex(
    (event) => event.room.self.role === "villager",
  );
  assert.ok(villagerIndex >= 0);
  const targetId = wolfUsers[villagerIndex].user.id;
  for (const index of wolves) {
    wolfSockets[index].send({
      type: "game:party-action",
      roomId: nightRooms[index].room.id,
      targetId,
    });
  }
  wolfSockets[seerIndex].send({
    type: "game:party-action",
    roomId: nightRooms[seerIndex].room.id,
    targetId: wolfUsers[wolves[0]].user.id,
  });
  const dayRoom = await wolfSockets[0].next(
    "game:party-room",
    (event) => event.room.werewolf?.phase === "day",
  );
  assert.equal(dayRoom.room.werewolf.deaths.length, 1);
  assert.equal(dayRoom.room.werewolf.deaths[0].id, targetId);
  assert.equal(dayRoom.room.werewolf.deaths[0].role, null);
  for (const socket of wolfSockets) socket.close();
});

test("party games: doudizhu bidding, playing and two passes", async () => {
  const users = await Promise.all([
    login("13710000041"),
    login("13710000042"),
    login("13710000043"),
  ]);
  const sockets = await Promise.all(users.map((user) => openSocket(user.token)));
  sockets[0].send({ type: "game:party-create", gameId: "doudizhu" });
  const waiting = await sockets[0].next("game:party-room");
  assert.equal(waiting.room.status, "waiting");
  assert.equal(waiting.room.minPlayers, 3);
  for (let index = 1; index < 3; index += 1) {
    sockets[index].send({ type: "game:party-join", code: waiting.room.code });
    await sockets[index].next("game:party-room");
  }
  sockets[0].send({
    type: "game:party-start",
    roomId: waiting.room.id,
  });
  const startedPromise = Promise.all(
    sockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  const started = await Promise.race([
    startedPromise,
    sockets[0].next("error").then((event) => {
      throw new Error(`doudizhu start error: ${JSON.stringify(event)}`);
    }),
  ]);
  assert.equal(started[0].room.doudizhu.phase, "bidding");
  for (const event of started) {
    assert.equal(event.room.self.hand.length, 17);
    assert.equal(event.room.doudizhu.bottomCards, null);
  }
  const bidTurn = started[0].room.doudizhu.currentTurnId;
  const bidderIndex = users.findIndex(
    (user) => user.user.id === bidTurn,
  );
  assert.ok(bidderIndex >= 0);
  sockets[bidderIndex].send({
    type: "game:party-bid",
    roomId: started[0].room.id,
    call: true,
  });
  const landlordRoom = await sockets[0].next(
    "game:party-room",
    (event) =>
      event.room.status === "playing" &&
      event.room.doudizhu?.phase === "playing",
  );
  assert.equal(landlordRoom.room.doudizhu.landlordId, bidTurn);
  assert.equal(landlordRoom.room.doudizhu.bottomCards.length, 3);
  const landlordSocket = sockets[bidderIndex];
  const landlordHand =
    landlordRoom.room.self.hand.length === 20
      ? landlordRoom.room.self.hand
      : (await landlordSocket.next(
          "game:party-room",
          (event) => event.room.self.hand?.length === 20,
        )).room.self.hand;
  assert.equal(landlordHand.length, 20);
  const card = landlordHand[landlordHand.length - 1];
  landlordSocket.send({
    type: "game:party-play",
    roomId: landlordRoom.room.id,
    cardIds: [card.id],
  });
  const played = await sockets[0].next(
    "game:party-room",
    (event) => event.room.doudizhu?.lastPlay?.cards.length === 1,
  );
  assert.equal(played.room.doudizhu.lastPlay.playerId, bidTurn);
  const nextIndex = (bidderIndex + 1) % 3;
  sockets[nextIndex].send({
    type: "game:party-pass",
    roomId: played.room.id,
  });
  const afterFirstPass = await sockets[0].next(
    "game:party-room",
    (event) => event.room.doudizhu?.passCount === 1,
  );
  const thirdIndex = (nextIndex + 1) % 3;
  sockets[thirdIndex].send({
    type: "game:party-pass",
    roomId: afterFirstPass.room.id,
  });
  const afterSecondPass = await sockets[0].next(
    "game:party-room",
    (event) =>
      event.room.doudizhu?.lastPlay === null &&
      event.room.doudizhu?.currentTurnId === bidTurn,
  );
  assert.equal(afterSecondPass.room.doudizhu.passCount, 0);
  for (const socket of sockets) socket.close();
});

test("party games: uno start, draw and quick match", async () => {
  const users = await Promise.all([
    login("13710000051"),
    login("13710000052"),
  ]);
  const sockets = await Promise.all(users.map((user) => openSocket(user.token)));
  sockets[0].send({ type: "game:party-create", gameId: "uno" });
  const waiting = await sockets[0].next("game:party-room");
  sockets[1].send({ type: "game:party-join", code: waiting.room.code });
  await sockets[1].next("game:party-room");
  sockets[0].send({ type: "game:party-start", roomId: waiting.room.id });
  const started = await Promise.all(
    sockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  for (const event of started) {
    assert.equal(event.room.uno.phase, "playing");
    assert.equal(event.room.self.unoHand.length, 7);
    assert.equal(event.room.uno.currentColor !== null, true);
  }
  const turn = started[0].room.uno.currentTurnId;
  const index = users.findIndex((user) => user.user.id === turn);
  assert.ok(index >= 0);
  const turnEvent = started[index];
  const hand = turnEvent.room.self.unoHand as UnoCard[];
  const playable = hand.find((card) =>
    unoCanPlay(
      card,
      turnEvent.room.uno.currentColor,
      turnEvent.room.uno.topCard,
    ),
  );
  assert.ok(playable, "至少有一张可出的牌");
  sockets[index].send({
    type: "game:party-uno-play",
    roomId: waiting.room.id,
    cardId: playable.id,
    ...(playable.color === "wild" ? { color: "blue" } : {}),
  });
  const played = await Promise.race([
    sockets[0].next(
      "game:party-room",
      (event) => event.room.uno?.phase === "playing" && event.room.uno.discardCount >= 2,
    ),
    sockets[0].next("error").then((event) => {
      throw new Error(`uno play error: ${JSON.stringify(event)}`);
    }),
  ]);
  assert.equal(played.room.uno.discardCount >= 2, true);
  const nextTurn = played.room.uno.currentTurnId;
  const nextIndex = users.findIndex((user) => user.user.id === nextTurn);
  assert.ok(nextIndex >= 0);
  sockets[nextIndex].send({
    type: "game:party-uno-draw",
    roomId: waiting.room.id,
  });
  const drawn = await sockets[0].next(
    "game:party-room",
    (event) =>
      event.room.uno?.phase === "playing" &&
      event.room.uno.lastAction.includes("摸"),
  );
  const handCounts = drawn.room.uno.handCounts as Record<string, number>;
  // 摸一张牌后总手牌数一定 +1。别硬编码 14：上家可能先出了 +2/+4，
  // 罚牌会让总手牌数变大；这里用「上一条 room 状态的总数 + 1」做断言。
  const beforeDraw = Object.values(
    played.room.uno.handCounts as Record<string, number>,
  ).reduce((sum, count) => sum + count, 0);
  assert.equal(
    Object.values(handCounts).reduce((sum, count) => sum + count, 0),
    beforeDraw + 1,
  );
  for (const socket of sockets) socket.close();
});

test("party games: quick match starts uno automatically", async () => {
  const users = await Promise.all([
    login("13710000061"),
    login("13710000062"),
  ]);
  const sockets = await Promise.all(users.map((user) => openSocket(user.token)));
  sockets[0].send({ type: "game:party-quick", gameId: "uno" });
  sockets[1].send({ type: "game:party-quick", gameId: "uno" });
  const rooms = await Promise.all(
    sockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  assert.equal(rooms[0].room.gameId, "uno");
  assert.equal(rooms[0].room.uno.phase, "playing");
  assert.equal(rooms[0].room.players.length, 2);
  for (const socket of sockets) socket.close();
});

test("party games: undercover assigns private words", async () => {
  const users = await Promise.all([
    login("13710000071"),
    login("13710000072"),
    login("13710000073"),
    login("13710000074"),
  ]);
  const sockets = await Promise.all(users.map((user) => openSocket(user.token)));
  sockets[0].send({ type: "game:party-create", gameId: "undercover" });
  const waiting = await sockets[0].next("game:party-room");
  for (let index = 1; index < 4; index += 1) {
    sockets[index].send({ type: "game:party-join", code: waiting.room.code });
    await sockets[index].next("game:party-room");
  }
  sockets[0].send({ type: "game:party-start", roomId: waiting.room.id });
  const started = await Promise.all(
    sockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  const undercoverCount = started.filter(
    (event) => event.room.self.undercoverRole === "undercover",
  ).length;
  assert.equal(undercoverCount, 1);
  for (const event of started) {
    assert.equal(event.room.undercover.phase, "describe");
    assert.ok(event.room.self.undercoverWord);
    assert.equal(event.room.undercover.revealed, null);
  }
  for (const socket of sockets) socket.close();
});

test("party games: trivia answers and reveal", async () => {
  const users = await Promise.all([
    login("13710000081"),
    login("13710000082"),
  ]);
  const sockets = await Promise.all(users.map((user) => openSocket(user.token)));
  sockets[0].send({ type: "game:party-create", gameId: "trivia" });
  const waiting = await sockets[0].next("game:party-room");
  sockets[1].send({ type: "game:party-join", code: waiting.room.code });
  await sockets[1].next("game:party-room");
  sockets[0].send({ type: "game:party-start", roomId: waiting.room.id });
  const started = await Promise.all(
    sockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  for (const event of started) {
    assert.equal(event.room.trivia.phase, "question");
    assert.equal(event.room.trivia.question.options.length, 4);
    assert.equal(event.room.trivia.revealedIndex, null);
  }
  sockets[0].send({
    type: "game:party-trivia-answer",
    roomId: waiting.room.id,
    index: 0,
  });
  sockets[1].send({
    type: "game:party-trivia-answer",
    roomId: waiting.room.id,
    index: 0,
  });
  const revealed = await sockets[0].next(
    "game:party-room",
    (event) => event.room.trivia?.phase === "reveal",
  );
  assert.equal(typeof revealed.room.trivia.revealedIndex, "number");
  assert.equal(
    Object.keys(revealed.room.trivia.scores as Record<string, number>).length,
    2,
  );
  for (const socket of sockets) socket.close();
});

test("party games: bingo deals cards and calls numbers", async () => {
  const users = await Promise.all([
    login("13710000091"),
    login("13710000092"),
  ]);
  const sockets = await Promise.all(users.map((user) => openSocket(user.token)));
  sockets[0].send({ type: "game:party-create", gameId: "bingo" });
  const waiting = await sockets[0].next("game:party-room");
  sockets[1].send({ type: "game:party-join", code: waiting.room.code });
  await sockets[1].next("game:party-room");
  sockets[0].send({ type: "game:party-start", roomId: waiting.room.id });
  const started = await Promise.all(
    sockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  for (const event of started) {
    assert.equal(event.room.bingo.phase, "playing");
    assert.equal(event.room.self.bingoCard.length, 5);
    assert.equal(event.room.self.bingoCard[2][2], 0);
  }
  const calledRoom = await sockets[0].next(
    "game:party-room",
    (event) => (event.room.bingo?.called.length ?? 0) >= 1,
    8000,
  );
  assert.equal(typeof calledRoom.room.bingo.last, "number");
  for (const socket of sockets) socket.close();
});

test("party games: battleship starts with two fleets and swaps turns on fire", async () => {
  const users = await Promise.all([
    login("13710000093"),
    login("13710000094"),
  ]);
  const sockets = await Promise.all(users.map((user) => openSocket(user.token)));
  sockets[0].send({ type: "game:party-create", gameId: "battleship" });
  const waiting = await sockets[0].next("game:party-room");
  sockets[1].send({ type: "game:party-join", code: waiting.room.code });
  await sockets[1].next("game:party-room");
  sockets[0].send({ type: "game:party-start", roomId: waiting.room.id });
  const started = await Promise.all(
    sockets.map((socket) =>
      socket.next("game:party-room", (event) => event.room.status === "playing"),
    ),
  );
  for (const event of started) {
    assert.equal(event.room.battleship.phase, "battle");
    assert.equal(event.room.battleship.myShips.length, 5);
  }
  const turnId = started[0].room.battleship.currentTurnId;
  const shooter = users.findIndex((user) => user.user.id === turnId);
  assert.ok(shooter >= 0);
  sockets[shooter].send({ type: "game:party-battleship-fire", roomId: waiting.room.id, row: 0, col: 0 });
  const fired = await sockets[shooter].next(
    "game:party-room",
    (event) => event.room.battleship?.lastShot?.row === 0,
  );
  assert.equal(fired.room.battleship.currentTurnId !== turnId, true);
  for (const socket of sockets) socket.close();
});
