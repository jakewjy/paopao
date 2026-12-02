import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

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
    close: () => ws.close(),
  };
}

async function openSocket(token: string): Promise<GameSocket> {
  const socket = createGameSocket(token);
  await socket.next("ready");
  return socket;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-empire-strikes-test-"));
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

test("empire strikes: online 1v1 fog of war, movements, concede, records and rematch", async () => {
  const a = await login("13720000101");
  const b = await login("13720000102");
  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);

  try {
    // A 建房：房主固定执黑 = 帝国，B 加入后执白 = 反抗军。
    socketA.send({ type: "game:create", gameId: "empirestrikes" });
    const waiting = await socketA.next(
      "game:room",
      (event) => event.room.status === "waiting",
    );
    assert.equal(waiting.room.gameId, "empirestrikes");
    assert.equal(waiting.room.mySide, "black");
    assert.equal(waiting.room.state.you, "empire");

    socketB.send({ type: "game:join", code: waiting.room.code });
    const roomA = await socketA.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    const roomB = await socketB.next(
      "game:room",
      (event) => event.room.status === "playing",
    );
    const roomId = roomA.room.id;
    assert.equal(roomA.room.mySide, "black");
    assert.equal(roomB.room.mySide, "white");
    // 战争迷雾：双方各自拿到 you 视角。
    assert.equal(roomA.room.state.you, "empire");
    assert.equal(roomB.room.state.you, "rebel");
    assert.equal(roomA.room.state.phase, "setup");
    assert.equal(roomB.room.state.phase, "setup");
    // 布防阶段：反抗军先手选基地，此时双方都还不知道基地在哪。
    assert.equal(roomA.room.turnSide, "white");
    assert.equal(roomA.room.state.rebelBase, null);
    assert.equal(roomB.room.state.rebelBase, null);

    // setup 阶段帝国不能行动（只有反抗军能选基地）。
    socketA.send({ type: "game:move", roomId, move: { t: "pass" } });
    const setupError = await socketA.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.match(setupError.message, /还没轮到你/);

    // B（反抗军）选秘密基地 → 对局进入 play，帝国先手。
    socketB.send({
      type: "game:move",
      roomId,
      move: { t: "base", hex: "2,7" },
    });
    const playA = await socketA.next(
      "game:state",
      (event) => event.room.state.phase === "play",
    );
    const playB = await socketB.next(
      "game:state",
      (event) => event.room.state.phase === "play",
    );
    // 迷雾：帝国拿不到未暴露的基地；反抗军能看到自己的基地。
    assert.equal(playA.room.state.rebelBase, null);
    assert.equal(playA.room.state.baseRevealed, false);
    assert.equal(playB.room.state.rebelBase, "2,7");
    assert.equal(playA.room.state.turn, "empire");
    assert.equal(playA.room.turnSide, "black");
    // 帝国视野里看不到反抗军单位（基地驻军藏在迷雾里）。
    assert.equal(
      playA.room.state.units.some((unit: any) => unit.side === "rebel"),
      false,
    );

    // A（帝国）激活一支舰队。
    const unit = playA.room.state.units.find(
      (item: any) => item.side === "empire" && item.cls === "space",
    );
    assert.ok(unit);
    socketA.send({
      type: "game:move",
      roomId,
      move: { t: "activate", unit: unit.id },
    });
    const activeA = await socketA.next(
      "game:state",
      (event) => event.room.state.active?.unitId === unit.id,
    );
    const activeB = await socketB.next(
      "game:state",
      (event) => event.room.state.active?.side === "empire",
    );
    assert.equal(activeA.room.moveCount, 2);
    assert.equal(activeB.room.moveCount, 2);
    // 迷雾：反抗军只知道对方激活了舰队，拿不到具体单位 id。
    assert.equal(activeB.room.state.active.unitId, undefined);

    // 移动到可达格（避开反抗军视野，方便验证迷雾）。
    const reachable = Object.keys(activeA.room.state.reachable as Record<string, number>);
    assert.ok(reachable.length > 0);
    const rebelVisible = new Set(activeB.room.state.vis as string[]);
    const dest =
      reachable.find((key) => !rebelVisible.has(key)) ?? reachable[0];
    socketA.send({ type: "game:move", roomId, move: { t: "move", to: dest } });
    const movedA = await socketA.next(
      "game:state",
      (event) => event.room.moveCount === 3,
    );
    const movedB = await socketB.next(
      "game:state",
      (event) => event.room.moveCount === 3,
    );
    const movedUnit = movedA.room.state.units.find(
      (item: any) => item.id === unit.id,
    );
    assert.ok(movedUnit);
    assert.equal(movedUnit.hex, dest);
    // 迷雾：反抗军看不到帝国未被侦察到的舰队。
    assert.equal(
      movedB.room.state.units.some((item: any) => item.id === unit.id),
      false,
    );
    assert.equal((movedB.room.state.vis as string[]).includes(dest), false);

    // 非法行动：帝国回合里反抗军行动 → 409 错误事件。
    socketB.send({ type: "game:move", roomId, move: { t: "pass" } });
    const turnError = await socketB.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.match(turnError.message, /还没轮到你/);

    // 认输不受回合限制：B 投降 → 帝国（黑）胜。
    socketB.send({ type: "game:move", roomId, move: { t: "concede" } });
    const overA = await socketA.next("game:over");
    const overB = await socketB.next("game:over");
    assert.equal(overA.room.status, "finished");
    assert.equal(overA.room.winnerSide, "black");
    assert.equal(overA.room.reason, "resign");
    assert.equal(overA.room.state.phase, "over");
    assert.equal(overA.room.state.winner, "empire");
    assert.match(overA.room.state.endReason, /投降/);
    assert.equal(overB.room.winnerSide, "black");
    assert.equal(overB.room.state.you, "rebel");
    assert.equal(overB.room.state.winner, "empire");

    // 战绩：胜方赢一场，负方记一负，detail 简洁。
    const overviewA = await get(a.token, "/api/miniapps/overview");
    const statA = overviewA.overview.stats.find(
      (stat: any) => stat.gameId === "empirestrikes",
    );
    assert.ok(statA);
    assert.equal(statA.plays, 1);
    assert.equal(statA.wins, 1);
    const overviewB = await get(b.token, "/api/miniapps/overview");
    const statB = overviewB.overview.stats.find(
      (stat: any) => stat.gameId === "empirestrikes",
    );
    assert.ok(statB);
    assert.equal(statB.plays, 1);
    assert.equal(statB.losses, 1);
    const recentA = overviewA.overview.recent.find(
      (record: any) => record.gameId === "empirestrikes",
    );
    assert.ok(recentA);
    assert.match(recentA.detail, /联机帝国反击/);
    assert.match(recentA.detail, /帝国/);

    // 再来一局：双方投票后重开，黑白交换。
    socketA.send({ type: "game:rematch", roomId });
    await socketA.next(
      "game:state",
      (event) => event.room.rematchVotes.length === 1,
    );
    socketB.send({ type: "game:rematch", roomId });
    const nextA = await socketA.next(
      "game:state",
      (event) =>
        event.room.status === "playing" &&
        event.room.rematchVotes.length === 0 &&
        event.room.state.phase === "setup",
    );
    const nextB = await socketB.next(
      "game:state",
      (event) =>
        event.room.status === "playing" &&
        event.room.rematchVotes.length === 0 &&
        event.room.state.phase === "setup",
    );
    assert.equal(nextA.room.mySide, "white");
    assert.equal(nextB.room.mySide, "black");
    assert.equal(nextA.room.state.you, "rebel");
    assert.equal(nextB.room.state.you, "empire");
    assert.equal(nextA.room.state.rebelBase, null);
  } finally {
    socketA.close();
    socketB.close();
  }
});

test("empire strikes: rejects non-members, missing rooms and malformed actions", async () => {
  const a = await login("13720000111");
  const b = await login("13720000112");
  const outsider = await login("13720000113");
  const socketA = await openSocket(a.token);
  const socketB = await openSocket(b.token);
  const socketC = await openSocket(outsider.token);

  try {
    socketA.send({ type: "game:create", gameId: "empirestrikes" });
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
    const roomId = roomA.room.id;

    // 不在房间里的人不能行动。
    socketC.send({ type: "game:move", roomId, move: { t: "pass" } });
    const memberError = await socketC.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.equal(memberError.message, "你不在这个房间里");

    // 房间不存在。
    socketA.send({
      type: "game:move",
      roomId: "gr_not_exists",
      move: { t: "pass" },
    });
    const missingError = await socketA.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.equal(missingError.message, "房间不存在或已结束");

    // 行动格式不对。
    socketA.send({ type: "game:move", roomId, move: { t: 123 } });
    const formatError = await socketA.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.equal(formatError.message, "行动格式不正确");

    // 引擎规则错误（非候选基地）→ 409 中文错误提示。
    socketB.send({
      type: "game:move",
      roomId,
      move: { t: "base", hex: "9,9" },
    });
    const ruleError = await socketB.next(
      "error",
      (event) => event.requestType === "game:move",
    );
    assert.match(ruleError.message, /候选基地/);

    // 合法选基地后反抗军点「认输」（客户端走 game:resign）：引擎状态同步为 over。
    socketB.send({
      type: "game:move",
      roomId,
      move: { t: "base", hex: "0,3" },
    });
    await socketA.next(
      "game:state",
      (event) => event.room.state.phase === "play",
    );
    socketB.send({ type: "game:resign", roomId });
    const resignOver = await socketA.next("game:over");
    assert.equal(resignOver.room.reason, "resign");
    assert.equal(resignOver.room.winnerSide, "black");
    assert.equal(resignOver.room.state.phase, "over");
    assert.equal(resignOver.room.state.winner, "empire");

    // 终局后离开房间，服务端通知房间已关闭。
    socketB.send({ type: "game:leave", roomId });
    const closed = await socketB.next("game:closed");
    assert.equal(closed.roomId, roomId);
  } finally {
    socketA.close();
    socketB.close();
    socketC.close();
  }
});
