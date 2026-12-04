/**
 * 小程序联机对战：五子棋 / 国际象棋 / 井字棋 / 四子棋 / 黑白棋 /
 * 斗兽棋 / 泡泡乒乓的房间、快速匹配和好友邀请。
 *
 * 房间只存在内存里——联机棋局是「开一局、下一局」的短会话，不要求跨重启恢复；
 * 结束后会把胜负写进 mini_game_records，排行榜和最近在玩都从库里读。
 *
 * 服务端是权威状态：每一手都用 shared/ 下对应的规则模块校验，
 * 客户端只负责把棋盘画出来。
 */

import { randomInt } from "node:crypto";
import {
  applyChessMove,
  chessStatus,
  createInitialChessState,
  generateChessMoves,
  parseChessMove,
  sameChessMove,
  type ChessState,
} from "../../shared/chess.ts";
import {
  GOMOKU_CELLS,
  createGomokuBoard,
  findGomokuWin,
  isGomokuFull,
  placeGomokuStone,
  type GomokuBoard,
  type GomokuStone,
} from "../../shared/gomoku.ts";
import {
  CONNECT4_COLS,
  createConnect4Board,
  dropConnect4,
  findConnect4Win,
  isConnect4Full,
  otherConnect4Stone,
  type Connect4Board,
} from "../../shared/connect4.ts";
import {
  TICTACTOE_CELLS,
  createTicTacToeBoard,
  findTicTacToeWin,
  isTicTacToeFull,
  placeTicTacToe,
  type TicTacToeBoard,
} from "../../shared/tictactoe.ts";
import {
  applyReversiMove,
  createReversiState,
  legalReversiMoves,
  otherReversiStone,
  reversiStatus,
  type ReversiState,
} from "../../shared/reversi.ts";
import {
  type MiniGameId,
  type MiniGameLobbySnapshot,
  type MiniGamePlayer,
  type MiniGameRoomView,
  type MiniGameSide,
  type OnlineMiniGameId,
} from "../../shared/miniapps.ts";
import {
  JUNGLE_CELLS,
  applyJungleMove,
  createJungleState,
  jungleLegalMoves,
  type JungleState,
} from "../../shared/jungle.ts";
import {
  PONG_TICK_MS,
  createPingPongState,
  resetPingPong,
  setPongTarget,
  stepPingPong,
  type PingPongState,
} from "../../shared/pingpong.ts";
import {
  EMPIRE_SIDE_LABEL,
  EmpireStrikesError,
  applyEmpireStrikesAction,
  createEmpireStrikesGame,
  empireStrikesView,
  type EmpireAction,
  type EmpireGameState,
  type EmpireSide,
} from "../../shared/empireStrikes.ts";
import { AppError } from "./errors.ts";
import { grantCoinsSafe } from "./coins.ts";
import {
  createMiniGameRecordCharged,
  evaluateMiniGameAchievements,
  getUserById,
} from "./db.ts";
import type { DB } from "./db.ts";

export type OnlineGameId = OnlineMiniGameId;

type GameRoom = {
  id: string;
  code: string;
  gameId: OnlineGameId;
  hostId: string;
  guestId: string | null;
  /** 创建房间时邀请的好友，仅用于提醒，不影响凭房间码加入。 */
  invitedId: string | null;
  inviteExpiresAt: number | null;
  status: "waiting" | "playing" | "finished";
  sides: Record<string, MiniGameSide>;
  board: GomokuBoard;
  chess: ChessState;
  tictactoe: TicTacToeBoard;
  connect4: Connect4Board;
  reversi: ReversiState;
  jungle: JungleState;
  pingpong: PingPongState;
  /** 帝国反击：服务端权威状态（含战争迷雾原始信息，视图按玩家裁剪）。 */
  empireStrikes: EmpireGameState | null;
  /** 实时游戏（乒乓）的服务端心跳；其它游戏为 null。 */
  tickTimer: NodeJS.Timeout | null;
  moveCount: number;
  winnerId: string | null;
  winnerSide: MiniGameSide | null;
  reason: string | null;
  rematchVotes: Set<string>;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  lastActivityAt: number;
  /** 掉线中的玩家；重连后客户端发 game:present 把它清掉。 */
  disconnected: Set<string>;
  forfeitTimer: NodeJS.Timeout | null;
};

type MiniGameOutgoing = {
  type: string;
  [key: string]: unknown;
};

export type MiniGameTransport = {
  sendToUser(userId: string, payload: MiniGameOutgoing): void;
  broadcastAll(payload: MiniGameOutgoing): void;
  isOnline(userId: string): boolean;
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const WAITING_TTL = 30 * 60 * 1000;
const FINISHED_TTL = 20 * 60 * 1000;
const INVITE_TTL = 10 * 60 * 1000;
/** 对局中掉线宽限：超时判掉线方负。测试里可以用环境变量调短。 */
const DISCONNECT_FORFEIT_MS = Math.max(
  3_000,
  Number(process.env.PAOPAO_GAME_DISCONNECT_MS ?? 90_000),
);

const ONLINE_GAME_IDS: readonly OnlineGameId[] = [
  "gomoku",
  "chess",
  "tictactoe",
  "connect4",
  "reversi",
  "jungle",
  "pong",
  "empirestrikes",
];

function normalizeGameId(value: unknown): OnlineGameId {
  const id = String(value ?? "");
  if (!ONLINE_GAME_IDS.includes(id as OnlineGameId)) {
    throw new AppError(400, "这个游戏不支持联机");
  }
  return id as OnlineGameId;
}

function oppositeSide(side: MiniGameSide): MiniGameSide {
  return side === "black" ? "white" : "black";
}

function sideToStone(side: MiniGameSide): GomokuStone {
  return side === "black" ? 1 : 2;
}

function publicPlayer(db: DB, userId: string): MiniGamePlayer {
  const user = getUserById(db, userId);
  if (!user) {
    return { id: userId, name: "已注销用户", avatarColor: "#94A3B8" };
  }
  return {
    id: user.id,
    name: user.name,
    avatarColor: user.avatarColor,
    avatarUrl: user.avatarUrl,
  };
}

export class MiniGameService {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly queues: Record<OnlineGameId, string[]> = {
    gomoku: [],
    chess: [],
    tictactoe: [],
    connect4: [],
    reversi: [],
    jungle: [],
    pong: [],
    empirestrikes: [],
  };
  private readonly sweeper: NodeJS.Timeout | null;

  private readonly db: DB;
  private readonly transport: MiniGameTransport;

  constructor(db: DB, transport: MiniGameTransport) {
    this.db = db;
    this.transport = transport;
    this.sweeper = setInterval(() => this.sweep(), 10_000);
    this.sweeper.unref?.();
  }

  close(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    for (const room of this.rooms.values()) {
      if (room.forfeitTimer) clearTimeout(room.forfeitTimer);
      this.stopPongLoop(room);
    }
    this.rooms.clear();
    for (const gameId of Object.keys(this.queues) as OnlineGameId[]) {
      this.queues[gameId] = [];
    }
  }

  snapshot(): MiniGameLobbySnapshot {
    const queued = Object.values(this.queues).reduce(
      (total, queue) => total + queue.length,
      0,
    );
    let live = 0;
    for (const room of this.rooms.values()) {
      if (room.status === "playing") live += 1;
    }
    return {
      queued,
      live,
      queues: {
        gomoku: this.queues.gomoku.length,
        chess: this.queues.chess.length,
        tictactoe: this.queues.tictactoe.length,
        connect4: this.queues.connect4.length,
        reversi: this.queues.reversi.length,
        jungle: this.queues.jungle.length,
        pong: this.queues.pong.length,
        empirestrikes: this.queues.empirestrikes.length,
      },
      rooms: this.rooms.size,
    };
  }

  /**
   * WebSocket 连上后调用：如果用户还有没下完的联机局，把房间补回去。
   *
   * 这里刻意不取消掉线判负的计时器——用户可能只是重连上了聊天页，
   * 并没有回到棋盘。客户端真正打开联机页面后会发 game:present，
   * 那才表示「人回来了」，服务端再把掉线状态和倒计时清掉。
   */
  resume(userId: string): void {
    const room = this.activeRoomOf(userId);
    if (!room) return;
    this.sendRoom(room, userId);
  }

  /** WebSocket 断开（该用户最后一个标签页）：掉线宽限、清理排队。 */
  handleDisconnect(userId: string): void {
    let queueChanged = false;
    for (const gameId of Object.keys(this.queues) as OnlineGameId[]) {
      const before = this.queues[gameId].length;
      this.queues[gameId] = this.queues[gameId].filter((id) => id !== userId);
      if (this.queues[gameId].length !== before) queueChanged = true;
    }
    if (queueChanged) this.broadcastLobby();

    for (const room of this.rooms.values()) {
      if (room.status !== "playing") continue;
      if (room.hostId !== userId && room.guestId !== userId) continue;
      const opponent = this.opponentOf(room, userId);
      if (opponent) {
        this.transport.sendToUser(opponent, {
          type: "game:opponent",
          roomId: room.id,
          userId,
          online: false,
        });
      }
      room.disconnected.add(userId);
      if (room.forfeitTimer) clearTimeout(room.forfeitTimer);
      // 帝国反击是长局（10 回合），掉线宽限期放松到至少 5 分钟，允许缓慢重连。
      const graceMs =
        room.gameId === "empirestrikes"
          ? Math.max(DISCONNECT_FORFEIT_MS, 5 * 60_000)
          : DISCONNECT_FORFEIT_MS;
      room.forfeitTimer = setTimeout(() => {
        room.forfeitTimer = null;
        if (room.status !== "playing") return;
        // 只有仍然处于掉线状态的玩家才会被判负；回来过的已经不在集合里。
        if (!room.disconnected.has(userId)) return;
        const winner = this.opponentOf(room, userId);
        if (winner) this.finishRoom(room, winner, "disconnect");
        else this.finishRoom(room, null, "disconnect");
      }, graceMs);
      room.forfeitTimer.unref?.();
    }
  }

  handleEvent(userId: string, type: string, event: any): void {
    switch (type) {
      case "game:queue":
        this.joinQueue(userId, normalizeGameId(event.gameId));
        return;
      case "game:queue-cancel":
        this.cancelQueue(userId, normalizeGameId(event.gameId));
        return;
      case "game:create": {
        const gameId = normalizeGameId(event.gameId);
        const inviteUserId =
          typeof event.inviteUserId === "string" ? event.inviteUserId : null;
        this.createRoom(userId, gameId, inviteUserId);
        return;
      }
      case "game:invite":
        this.inviteFriend(
          userId,
          String(event.roomId ?? ""),
          String(event.inviteUserId ?? ""),
        );
        return;
      case "game:join":
        this.joinRoom(userId, String(event.code ?? ""));
        return;
      case "game:move":
        this.playMove(userId, String(event.roomId ?? ""), event);
        return;
      case "game:resign":
        this.resign(userId, String(event.roomId ?? ""));
        return;
      case "game:rematch":
        this.rematch(userId, String(event.roomId ?? ""));
        return;
      case "game:leave":
        this.leaveRoom(userId, String(event.roomId ?? ""));
        return;
      case "game:sync":
        this.syncRoom(userId, String(event.roomId ?? ""));
        return;
      case "game:present":
        this.markPresent(userId, String(event.roomId ?? ""));
        return;
      case "game:invite-decline":
        this.declineInvite(userId, String(event.roomId ?? ""));
        return;
      default:
        throw new AppError(400, `未知游戏事件：${type}`);
    }
  }

  // ---------- 房间与匹配 ----------

  private activeRoomOf(userId: string): GameRoom | null {
    for (const room of this.rooms.values()) {
      if (room.status === "finished") continue;
      if (room.hostId === userId || room.guestId === userId) return room;
    }
    return null;
  }

  private opponentOf(room: GameRoom, userId: string): string | null {
    if (room.hostId === userId) return room.guestId;
    if (room.guestId === userId) return room.hostId;
    return null;
  }

  private code(): string {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      let code = "";
      for (let index = 0; index < 5; index += 1) {
        code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      }
      let taken = false;
      for (const room of this.rooms.values()) {
        if (room.code === code) {
          taken = true;
          break;
        }
      }
      if (!taken) return code;
    }
    return `G${Date.now().toString(36).slice(-4).toUpperCase()}`;
  }

  private newRoom(
    gameId: OnlineGameId,
    hostId: string,
    invitedId: string | null,
  ): GameRoom {
    const now = Date.now();
    const room: GameRoom = {
      id: `gr_${now.toString(36)}_${randomInt(1_000_000).toString(36)}`,
      code: this.code(),
      gameId,
      hostId,
      guestId: null,
      invitedId,
      inviteExpiresAt: invitedId ? now + INVITE_TTL : null,
      status: "waiting",
      // 棋类先手方（五子棋黑、国际象棋白）给房主，邀请/房间码进来的人执另一方。
      sides: { [hostId]: gameId === "chess" ? "white" : "black" },
      board: createGomokuBoard(),
      chess: createInitialChessState(),
      tictactoe: createTicTacToeBoard(),
      connect4: createConnect4Board(),
      reversi: createReversiState(),
      jungle: createJungleState(),
      pingpong: resetPingPong(),
      empireStrikes:
        gameId === "empirestrikes"
          ? createEmpireStrikesGame(randomInt(2 ** 31))
          : null,
      tickTimer: null,
      moveCount: 0,
      winnerId: null,
      winnerSide: null,
      reason: null,
      rematchVotes: new Set(),
      createdAt: now,
      startedAt: null,
      endedAt: null,
      lastActivityAt: now,
      disconnected: new Set<string>(),
      forfeitTimer: null,
    };
    this.rooms.set(room.id, room);
    return room;
  }

  private joinQueue(userId: string, gameId: OnlineGameId): void {
    const active = this.activeRoomOf(userId);
    if (active) throw new AppError(400, "你还有一局没结束，先下完那一局吧");
    for (const id of Object.keys(this.queues) as OnlineGameId[]) {
      this.queues[id] = this.queues[id].filter((queued) => queued !== userId);
    }
    this.queues[gameId].push(userId);
    this.transport.sendToUser(userId, {
      type: "game:queued",
      gameId,
      position: this.queues[gameId].length,
    });

    if (this.queues[gameId].length >= 2) {
      const first = this.queues[gameId].shift()!;
      const second = this.queues[gameId].shift()!;
      this.startMatchedRoom(first, second, gameId);
    }
    this.broadcastLobby();
  }

  private cancelQueue(userId: string, gameId: OnlineGameId): void {
    this.queues[gameId] = this.queues[gameId].filter((id) => id !== userId);
    this.transport.sendToUser(userId, { type: "game:queue-canceled", gameId });
    this.broadcastLobby();
  }

  private startMatchedRoom(
    first: string,
    second: string,
    gameId: OnlineGameId,
  ): void {
    const room = this.newRoom(gameId, first, null);
    this.seatGuest(room, second);
    this.transport.sendToUser(first, {
      type: "game:matched",
      gameId,
      roomId: room.id,
      opponent: publicPlayer(this.db, second),
    });
    this.transport.sendToUser(second, {
      type: "game:matched",
      gameId,
      roomId: room.id,
      opponent: publicPlayer(this.db, first),
    });
    this.sendRoom(room, first);
    this.sendRoom(room, second);
  }

  private createRoom(
    userId: string,
    gameId: OnlineGameId,
    inviteUserId: string | null,
  ): void {
    const active = this.activeRoomOf(userId);
    if (active) {
      // 重复点「创建房间」时把原房间还给他，不叠出好几个空房间。
      // 如果这次是带着好友来的「邀战」，顺便把好友邀请进这个等待房间。
      if (
        inviteUserId &&
        inviteUserId !== userId &&
        active.hostId === userId &&
        active.status === "waiting"
      ) {
        this.inviteFriend(userId, active.id, inviteUserId);
      }
      this.sendRoom(active, userId);
      return;
    }
    let invited: string | null = null;
    if (inviteUserId && inviteUserId !== userId) {
      if (!getUserById(this.db, inviteUserId)) {
        throw new AppError(404, "想邀请的人不存在");
      }
      invited = inviteUserId;
    }
    const room = this.newRoom(gameId, userId, invited);
    this.sendRoom(room, userId);
    if (invited) {
      this.transport.sendToUser(invited, {
        type: "game:invite",
        roomId: room.id,
        code: room.code,
        gameId,
        from: publicPlayer(this.db, userId),
        expiresAt: room.inviteExpiresAt,
      });
    }
    this.broadcastLobby();
  }

  /** 在已经建好的等待房间里邀请在线好友，不用重新建房。 */
  private inviteFriend(hostId: string, roomId: string, inviteUserId: string): void {
    const room = this.rooms.get(roomId);
    if (!room || room.hostId !== hostId) {
      throw new AppError(404, "房间不存在或已经结束");
    }
    if (room.status !== "waiting") {
      throw new AppError(409, "对局已经开始，不能再邀请");
    }
    if (!inviteUserId || inviteUserId === hostId) {
      throw new AppError(400, "请选择一位好友");
    }
    if (!getUserById(this.db, inviteUserId)) {
      throw new AppError(404, "这位好友不存在");
    }
    room.invitedId = inviteUserId;
    room.inviteExpiresAt = Date.now() + INVITE_TTL;
    room.lastActivityAt = Date.now();
    this.transport.sendToUser(inviteUserId, {
      type: "game:invite",
      roomId: room.id,
      code: room.code,
      gameId: room.gameId,
      from: publicPlayer(this.db, hostId),
      expiresAt: room.inviteExpiresAt,
    });
    this.sendRoom(room, hostId);
  }

  private seatGuest(room: GameRoom, guestId: string): void {
    room.guestId = guestId;
    room.sides[guestId] = oppositeSide(room.sides[room.hostId]);
    room.status = "playing";
    room.startedAt = Date.now();
    room.lastActivityAt = room.startedAt;
    room.inviteExpiresAt = null;
    room.rematchVotes.clear();
    room.winnerId = null;
    room.winnerSide = null;
    room.reason = null;
    this.broadcastLobby();
    this.startPongLoop(room);
  }

  private joinRoom(userId: string, rawCode: string): void {
    const code = rawCode.trim().toUpperCase();
    if (!code) throw new AppError(400, "请输入房间码");
    const room = [...this.rooms.values()].find((item) => item.code === code);
    if (!room) throw new AppError(404, "房间不存在或已结束");

    if (room.hostId === userId || room.guestId === userId) {
      this.sendRoom(room, userId);
      return;
    }

    const active = this.activeRoomOf(userId);
    if (active) throw new AppError(400, "你还有一局没结束，先下完那一局吧");

    if (room.status === "waiting") {
      if (!this.transport.isOnline(room.hostId)) {
        throw new AppError(409, "房主暂时不在线，稍后再试");
      }
      this.seatGuest(room, userId);
      this.sendRoom(room, room.hostId);
      this.sendRoom(room, userId);
      this.transport.sendToUser(room.hostId, {
        type: "game:started",
        roomId: room.id,
        opponent: publicPlayer(this.db, userId),
      });
      this.transport.sendToUser(userId, {
        type: "game:started",
        roomId: room.id,
        opponent: publicPlayer(this.db, room.hostId),
      });
      return;
    }
    throw new AppError(409, "房间已满或对局已经结束");
  }

  private syncRoom(userId: string, roomId: string): void {
    const room = roomId
      ? this.rooms.get(roomId) ?? null
      : this.activeRoomOf(userId);
    if (!room) return;
    if (room.hostId !== userId && room.guestId !== userId) return;
    this.markPresent(userId, room.id);
    this.startPongLoop(room);
    this.sendRoom(room, userId);
  }

  /**
   * 客户端回到联机页面：取消掉线判负、恢复对手的在线状态。
   * 不返回房间视图，避免和 game:room / game:sync 重复推送。
   */
  private markPresent(userId: string, roomId: string): void {
    const room = roomId
      ? this.rooms.get(roomId) ?? null
      : this.activeRoomOf(userId);
    if (!room || room.status === "finished") return;
    if (room.hostId !== userId && room.guestId !== userId) return;
    const wasDisconnected = room.disconnected.delete(userId);
    if (room.forfeitTimer) {
      clearTimeout(room.forfeitTimer);
      room.forfeitTimer = null;
    }
    room.lastActivityAt = Date.now();
    if (!wasDisconnected) return;
    const opponent = this.opponentOf(room, userId);
    if (opponent) {
      this.transport.sendToUser(opponent, {
        type: "game:opponent",
        roomId: room.id,
        userId,
        online: true,
      });
    }
  }

  private declineInvite(userId: string, roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room || room.invitedId !== userId) return;
    if (room.status !== "waiting") return;
    room.invitedId = null;
    room.inviteExpiresAt = null;
    this.transport.sendToUser(room.hostId, {
      type: "game:invite-declined",
      roomId: room.id,
      by: publicPlayer(this.db, userId),
    });
  }

  // ---------- 对局 ----------

  private playMove(userId: string, roomId: string, event: any): void {
    const room = this.rooms.get(roomId);
    if (!room) throw new AppError(404, "房间不存在或已结束");
    this.markPresent(userId, room.id);
    if (room.status !== "playing") throw new AppError(409, "对局还没开始");
    if (room.hostId !== userId && room.guestId !== userId) {
      throw new AppError(403, "你不在这个房间里");
    }
    if (room.gameId === "pong") {
      const side = room.sides[userId];
      if (!side) throw new AppError(403, "你不在这个房间里");
      const x = Number(event.x);
      if (!Number.isFinite(x)) throw new AppError(400, "球拍位置不正确");
      room.pingpong = setPongTarget(room.pingpong, side, x);
      room.lastActivityAt = Date.now();
      return;
    }

    if (room.gameId === "empirestrikes") {
      const state = room.empireStrikes;
      if (!state) throw new AppError(409, "对局还没准备好");
      const side: EmpireSide =
        room.sides[userId] === "black" ? "empire" : "rebel";
      const action = event.move as EmpireAction | undefined;
      if (
        !action ||
        typeof action !== "object" ||
        typeof (action as { t?: unknown }).t !== "string"
      ) {
        throw new AppError(400, "行动格式不正确");
      }
      // 认输不限制回合（原版引擎允许任意时刻投降）；其余行动按通用回合校验。
      if (action.t !== "concede" && this.turnUserId(room) !== userId) {
        throw new AppError(409, "还没轮到你");
      }
      try {
        applyEmpireStrikesAction(state, side, action);
      } catch (error) {
        if (error instanceof EmpireStrikesError) {
          throw new AppError(409, error.message);
        }
        throw error;
      }
      room.moveCount += 1;
      room.lastActivityAt = Date.now();
      if (state.phase === "over") {
        const winnerSide: MiniGameSide | null =
          state.winner === "draw"
            ? null
            : state.winner === "empire"
              ? "black"
              : "white";
        const winnerId = winnerSide
          ? this.playerOfSide(room, winnerSide)
          : null;
        const reason =
          state.winner === "draw"
            ? state.endReason.includes("10 回合")
              ? "round-limit"
              : "draw"
            : state.endReason.includes("投降")
              ? "resign"
              : state.endReason.includes("基地")
                ? "base-captured"
                : state.endReason.includes("任务")
                  ? "objectives"
                  : "victory";
        this.finishRoom(room, winnerId, reason);
        return;
      }
      this.broadcastRoom(room);
      return;
    }

    if (this.turnUserId(room) !== userId) {
      throw new AppError(409, "还没轮到你");
    }

    if (room.gameId === "jungle") {
      const from = Number(event.from);
      const to = Number(event.to);
      if (
        !Number.isInteger(from) ||
        !Number.isInteger(to) ||
        from < 0 ||
        to < 0 ||
        from >= JUNGLE_CELLS ||
        to >= JUNGLE_CELLS
      ) {
        throw new AppError(400, "走子位置不正确");
      }
      const next = applyJungleMove(room.jungle, from, to);
      if (!next) throw new AppError(409, "这步棋不合规则");
      room.jungle = next;
      room.moveCount += 1;
      room.lastActivityAt = Date.now();
      if (next.over) {
        const winner = next.winner
          ? this.playerOfSide(room, next.winner === 1 ? "black" : "white")
          : null;
        this.finishRoom(room, winner, next.reason ?? "draw");
        return;
      }
      this.broadcastRoom(room);
      return;
    }

    if (room.gameId === "gomoku") {
      const index = Number(event.index);
      if (!Number.isInteger(index) || index < 0 || index >= GOMOKU_CELLS) {
        throw new AppError(400, "落子位置不正确");
      }
      const side = room.sides[userId];
      const next = placeGomokuStone(room.board, index, sideToStone(side));
      if (!next) throw new AppError(409, "这里已经有棋子了");
      room.board = next;
      room.moveCount += 1;
      room.lastActivityAt = Date.now();
      const win = findGomokuWin(room.board, index);
      if (win) {
        this.finishRoom(room, userId, "five-in-a-row");
        return;
      }
      if (isGomokuFull(room.board)) {
        this.finishRoom(room, null, "board-full");
        return;
      }
      this.broadcastRoom(room);
      return;
    }

    if (room.gameId === "tictactoe") {
      const index = Number(event.index);
      if (!Number.isInteger(index) || index < 0 || index >= TICTACTOE_CELLS) {
        throw new AppError(400, "落子位置不正确");
      }
      const side = room.sides[userId];
      const next = placeTicTacToe(room.tictactoe, index, sideToStone(side));
      if (!next) throw new AppError(409, "这里已经有棋子了");
      room.tictactoe = next;
      room.moveCount += 1;
      room.lastActivityAt = Date.now();
      const win = findTicTacToeWin(room.tictactoe, index);
      if (win) {
        this.finishRoom(room, userId, "three-in-a-row");
        return;
      }
      if (isTicTacToeFull(room.tictactoe)) {
        this.finishRoom(room, null, "board-full");
        return;
      }
      this.broadcastRoom(room);
      return;
    }

    if (room.gameId === "connect4") {
      const column = Number(event.index);
      if (!Number.isInteger(column) || column < 0 || column >= CONNECT4_COLS) {
        throw new AppError(400, "请选择一列落子");
      }
      const side = room.sides[userId];
      const drop = dropConnect4(room.connect4, column, sideToStone(side));
      if (!drop) throw new AppError(409, "这一列已经满了");
      room.connect4 = drop.board;
      room.moveCount += 1;
      room.lastActivityAt = Date.now();
      const win = findConnect4Win(room.connect4, drop.index);
      if (win) {
        this.finishRoom(room, userId, "four-in-a-row");
        return;
      }
      if (isConnect4Full(room.connect4)) {
        this.finishRoom(room, null, "board-full");
        return;
      }
      this.broadcastRoom(room);
      return;
    }

    if (room.gameId === "reversi") {
      const index = Number(event.index);
      if (!Number.isInteger(index) || index < 0 || index >= 64) {
        throw new AppError(400, "落子位置不正确");
      }
      const next = applyReversiMove(room.reversi, index);
      if (!next) throw new AppError(409, "这一步不能翻转任何棋子");
      room.reversi = next;
      room.moveCount += 1;
      room.lastActivityAt = Date.now();
      const status = reversiStatus(room.reversi);
      if (status.over) {
        if (status.winner) {
          const winnerId = this.playerOfSide(
            room,
            status.winner === 1 ? "black" : "white",
          );
          this.finishRoom(room, winnerId, status.reason ?? "most-discs");
        } else {
          this.finishRoom(room, null, "draw");
        }
        return;
      }
      this.broadcastRoom(room);
      return;
    }

    const move = parseChessMove(event.move);
    if (!move) throw new AppError(400, "走子格式不正确");
    const legal = generateChessMoves(room.chess).find((candidate) =>
      sameChessMove(candidate, move),
    );
    if (!legal) throw new AppError(409, "这步棋不合规则");
    room.chess = applyChessMove(room.chess, legal);
    room.moveCount += 1;
    room.lastActivityAt = Date.now();
    const status = chessStatus(room.chess);
    if (status.over) {
      if (status.winner) {
        const winnerId = this.playerOfSide(
          room,
          status.winner === "w" ? "white" : "black",
        );
        this.finishRoom(room, winnerId, status.reason ?? "checkmate");
      } else {
        this.finishRoom(room, null, status.reason ?? "draw");
      }
      return;
    }
    this.broadcastRoom(room);
  }

  private resign(userId: string, roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.status !== "playing") return;
    if (room.hostId !== userId && room.guestId !== userId) return;
    // 帝国反击：先把「投降」写进引擎状态，结算画面才能拿到 winner/endReason；
    // 布防阶段（setup）原版引擎不允许投降，此时只结束房间。
    if (room.gameId === "empirestrikes") {
      const state = room.empireStrikes;
      const side: EmpireSide =
        room.sides[userId] === "black" ? "empire" : "rebel";
      if (state && state.phase === "play") {
        try {
          applyEmpireStrikesAction(state, side, { t: "concede" });
        } catch (error) {
          if (!(error instanceof EmpireStrikesError)) throw error;
        }
      }
    }
    const winner = this.opponentOf(room, userId);
    this.finishRoom(room, winner, "resign");
  }

  private leaveRoom(userId: string, roomId: string): void {
    const room = roomId
      ? this.rooms.get(roomId) ?? null
      : this.activeRoomOf(userId);
    if (!room) return;
    if (room.hostId !== userId && room.guestId !== userId) return;

    if (room.status === "playing") {
      const winner = this.opponentOf(room, userId);
      this.finishRoom(room, winner, "leave");
      // 离开的人不再看结果，把房间从列表里挪走；对手保留终局画面。
      this.removePlayer(room, userId);
      this.sendClosed(room, userId);
      return;
    }

    if (room.status === "waiting") {
      this.rooms.delete(room.id);
      this.sendClosed(room, userId);
      this.broadcastLobby();
      return;
    }

    // 已结束：双方都离开后删除房间；先走的人不再收到推送。
    this.removePlayer(room, userId);
    this.sendClosed(room, userId);
    if (!room.hostId && !room.guestId) {
      this.rooms.delete(room.id);
    }
    this.broadcastLobby();
  }

  private removePlayer(room: GameRoom, userId: string): void {
    if (room.forfeitTimer) {
      clearTimeout(room.forfeitTimer);
      room.forfeitTimer = null;
    }
    this.stopPongLoop(room);
    if (room.hostId === userId) room.hostId = "";
    if (room.guestId === userId) room.guestId = "";
    delete room.sides[userId];
  }

  private sendClosed(room: GameRoom, userId: string): void {
    this.transport.sendToUser(userId, { type: "game:closed", roomId: room.id });
  }

  private rematch(userId: string, roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) throw new AppError(404, "房间不存在或已结束");
    if (room.status !== "finished") throw new AppError(409, "对局还没结束");
    if (room.hostId !== userId && room.guestId !== userId) {
      throw new AppError(403, "你不在这个房间里");
    }
    room.rematchVotes.add(userId);
    const players = [room.hostId, room.guestId].filter(Boolean);
    if (room.rematchVotes.size >= 2 && players.length === 2) {
      this.resetRoom(room);
      this.broadcastRoom(room);
      return;
    }
    this.broadcastRoom(room);
  }

  private resetRoom(room: GameRoom): void {
    const hostSide = oppositeSide(room.sides[room.hostId]);
    room.sides[room.hostId] = hostSide;
    if (room.guestId) room.sides[room.guestId] = oppositeSide(hostSide);
    // 阵营映射固定 black=帝国 / white=反抗军；重开新局按交换后的座位重新建局。
    room.empireStrikes =
      room.gameId === "empirestrikes"
        ? createEmpireStrikesGame(randomInt(2 ** 31))
        : null;
    room.board = createGomokuBoard();
    room.chess = createInitialChessState();
    room.tictactoe = createTicTacToeBoard();
    room.connect4 = createConnect4Board();
    room.reversi = createReversiState();
    room.jungle = createJungleState();
    room.pingpong = resetPingPong();
    room.moveCount = 0;
    room.winnerId = null;
    room.winnerSide = null;
    room.reason = null;
    room.rematchVotes.clear();
    room.status = "playing";
    room.startedAt = Date.now();
    room.endedAt = null;
    room.lastActivityAt = room.startedAt;
    if (room.forfeitTimer) {
      clearTimeout(room.forfeitTimer);
      room.forfeitTimer = null;
    }
    this.stopPongLoop(room);
    this.startPongLoop(room);
  }

  private stopPongLoop(room: GameRoom): void {
    if (!room.tickTimer) return;
    clearInterval(room.tickTimer);
    room.tickTimer = null;
  }

  /**
   * 乒乓球是唯一一个服务端持续推进的对局：30Hz 固定步长，
   * 客户端只上报球拍目标位置，不参与物理计算。
   */
  private startPongLoop(room: GameRoom): void {
    if (room.gameId !== "pong" || room.status !== "playing") return;
    if (room.tickTimer) return;
    room.tickTimer = setInterval(() => {
      if (room.gameId !== "pong" || room.status !== "playing") {
        this.stopPongLoop(room);
        return;
      }
      const result = stepPingPong(room.pingpong, PONG_TICK_MS / 1000);
      room.pingpong = result.state;
      if (result.scored) room.moveCount += 1;
      if (result.finished) {
        const side = result.state.winner === 2 ? "white" : "black";
        this.finishRoom(room, this.playerOfSide(room, side), "score-limit");
        return;
      }
      this.broadcastRoom(room);
    }, PONG_TICK_MS);
    room.tickTimer.unref?.();
  }

  private finishRoom(
    room: GameRoom,
    winnerId: string | null,
    reason: string,
  ): void {
    if (room.status !== "playing") return;
    room.status = "finished";
    room.winnerId = winnerId;
    room.winnerSide = winnerId ? room.sides[winnerId] ?? null : null;
    room.reason = reason;
    room.endedAt = Date.now();
    room.lastActivityAt = room.endedAt;
    room.rematchVotes.clear();
    if (room.forfeitTimer) {
      clearTimeout(room.forfeitTimer);
      room.forfeitTimer = null;
    }
    this.stopPongLoop(room);
    this.recordRoomResult(room);
    this.broadcastRoom(room, "game:over");
    this.broadcastLobby();
  }

  private recordRoomResult(room: GameRoom): void {
    if (!room.startedAt || !room.gameId) return;
    const durationMs = Math.max(
      1_000,
      (room.endedAt ?? Date.now()) - room.startedAt,
    );
    for (const playerId of [room.hostId, room.guestId]) {
      if (!playerId) continue;
      const opponentId =
        room.hostId === playerId ? room.guestId : room.hostId;
      const result = room.winnerId
        ? room.winnerId === playerId
          ? "win"
          : "loss"
        : "draw";
      try {
        createMiniGameRecordCharged(
          this.db,
          playerId,
          {
            gameId: room.gameId as MiniGameId,
            variant: "classic",
            mode: "online",
            result,
            score: result === "win" ? 3 : result === "draw" ? 1 : 0,
            durationMs,
            detail:
              room.gameId === "empirestrikes"
                ? `联机帝国反击 · ${
                    EMPIRE_SIDE_LABEL[
                      room.sides[playerId] === "black" ? "empire" : "rebel"
                    ]
                  } · ${room.empireStrikes?.round ?? 1} 回合`
                : room.gameId === "pong"
                  ? `联机乒乓 · ${room.pingpong.score.black}:${room.pingpong.score.white}`
                  : room.gameId === "jungle"
                    ? `联机斗兽棋 · ${room.moveCount} 步`
                    : `联机对战 · ${room.moveCount} 手`,
          },
          opponentId,
        );
        // 成就判定：发币 / 系统消息失败不影响战绩（房间场景无余额广播）。
        try {
          const newlyUnlocked = evaluateMiniGameAchievements(
            this.db,
            playerId,
            room.gameId,
          );
          for (const achievement of newlyUnlocked) {
            grantCoinsSafe(this.db, null, playerId, "game_achievement", {
              amount: achievement.reward,
              ref: `achv:${achievement.id}`,
              detail: `成就「${achievement.label}」：${achievement.description}`,
            });
          }
        } catch (error) {
          console.warn("联机对局成就判定失败（不影响战绩）", error);
        }
      } catch (error) {
        // 战绩写入失败不能把棋局搞崩，联机体验优先。
        console.error("写入小程序战绩失败", error);
      }
    }
  }

  // ---------- 视图 ----------

  private turnUserId(room: GameRoom): string | null {
    if (room.status !== "playing") return null;
    if (room.gameId === "pong") return null;
    let side: MiniGameSide;
    if (room.gameId === "empirestrikes") {
      const state = room.empireStrikes;
      if (!state) return null;
      // 布防阶段只有反抗军（白）能选秘密基地；开战后按引擎的回合方。
      side =
        state.phase === "setup"
          ? "white"
          : state.turn === "empire"
            ? "black"
            : "white";
    } else if (room.gameId === "chess") {
      side = room.chess.turn === "w" ? "white" : "black";
    } else if (room.gameId === "reversi") {
      side = room.reversi.turn === 1 ? "black" : "white";
    } else if (room.gameId === "jungle") {
      side = room.jungle.turn === 1 ? "black" : "white";
    } else {
      side = room.moveCount % 2 === 0 ? "black" : "white";
    }
    return this.playerOfSide(room, side);
  }

  /** 当前该哪一方走；结束后也保留最后一手的行棋方。 */
  private sideToMove(room: GameRoom): MiniGameSide {
    if (room.gameId === "pong") return "black";
    if (room.gameId === "empirestrikes") {
      const state = room.empireStrikes;
      if (!state) return "white";
      return state.phase === "setup"
        ? "white"
        : state.turn === "empire"
          ? "black"
          : "white";
    }
    if (room.gameId === "chess") {
      return room.chess.turn === "w" ? "white" : "black";
    }
    if (room.gameId === "reversi") {
      return room.reversi.turn === 1 ? "black" : "white";
    }
    if (room.gameId === "jungle") {
      return room.jungle.turn === 1 ? "black" : "white";
    }
    return room.moveCount % 2 === 0 ? "black" : "white";
  }

  private gameState(
    room: GameRoom,
    userId: string,
  ): MiniGameRoomView["state"] {
    switch (room.gameId) {
      case "chess":
        return room.chess;
      case "tictactoe":
        return room.tictactoe;
      case "connect4":
        return room.connect4;
      case "reversi":
        return room.reversi;
      case "jungle":
        return room.jungle;
      case "pong":
        return room.pingpong;
      case "empirestrikes": {
        const state = room.empireStrikes;
        // 新房间/重开局都会建好 state；兜底返回空棋盘，避免给客户端 undefined。
        if (!state) return createGomokuBoard();
        const side: EmpireSide =
          room.sides[userId] === "black" ? "empire" : "rebel";
        return empireStrikesView(state, side);
      }
      case "gomoku":
      default:
        return room.board;
    }
  }

  private playerOfSide(room: GameRoom, side: MiniGameSide): string | null {
    for (const [playerId, playerSide] of Object.entries(room.sides)) {
      if (playerSide === side) return playerId;
    }
    return null;
  }

  private roomView(room: GameRoom, userId: string): MiniGameRoomView {
    const host = room.hostId ? publicPlayer(this.db, room.hostId) : null;
    const guest = room.guestId ? publicPlayer(this.db, room.guestId) : null;
    const online: Record<string, boolean> = {};
    if (room.hostId) online[room.hostId] = this.transport.isOnline(room.hostId);
    if (room.guestId) online[room.guestId] = this.transport.isOnline(room.guestId);
    const turnUserId = this.turnUserId(room);
    return {
      id: room.id,
      code: room.code,
      gameId: room.gameId,
      status: room.status,
      host:
        host ?? {
          id: room.hostId || "removed",
          name: "已离开",
          avatarColor: "#94A3B8",
        },
      guest,
      mySide: room.sides[userId] ?? null,
      hostSide: room.hostId ? room.sides[room.hostId] ?? null : null,
      guestSide: room.guestId ? room.sides[room.guestId] ?? null : null,
      turnSide: turnUserId
        ? room.sides[turnUserId] ?? null
        : this.sideToMove(room),
      state: this.gameState(room, userId),
      moveCount: room.moveCount,
      winnerSide: room.winnerSide,
      reason: room.reason,
      rematchVotes: [...room.rematchVotes],
      online,
      createdAt: room.createdAt,
      startedAt: room.startedAt,
      endedAt: room.endedAt,
    };
  }

  private sendRoom(room: GameRoom, userId: string): void {
    if (!userId) return;
    this.transport.sendToUser(userId, {
      type: "game:room",
      room: this.roomView(room, userId),
    });
  }

  private broadcastRoom(room: GameRoom, type = "game:state"): void {
    for (const playerId of [room.hostId, room.guestId]) {
      if (!playerId) continue;
      this.transport.sendToUser(playerId, {
        type,
        room: this.roomView(room, playerId),
      });
    }
  }

  private broadcastLobby(): void {
    this.transport.broadcastAll({
      type: "game:lobby",
      lobby: this.snapshot(),
    });
  }

  private sweep(): void {
    const now = Date.now();
    for (const [roomId, room] of this.rooms) {
      if (room.status === "playing") {
        // 两位玩家都不在线且没有待处理的定时器：留一个宽限，不要立刻判负。
        continue;
      }
      if (
        room.status === "waiting" &&
        now - room.lastActivityAt > WAITING_TTL
      ) {
        this.rooms.delete(roomId);
        for (const playerId of [room.hostId, room.guestId]) {
          if (playerId) this.sendClosed(room, playerId);
        }
      }
      if (
        room.status === "finished" &&
        now - (room.endedAt ?? room.lastActivityAt) > FINISHED_TTL
      ) {
        this.stopPongLoop(room);
        this.rooms.delete(roomId);
      }
    }
    for (const gameId of Object.keys(this.queues) as OnlineGameId[]) {
      const participants = this.queues[gameId];
      if (!participants.length) continue;
      const kept = participants.filter((id) => this.transport.isOnline(id));
      if (kept.length !== participants.length) {
        this.queues[gameId] = kept;
        this.broadcastLobby();
      }
    }
  }
}

export { DISCONNECT_FORFEIT_MS };
