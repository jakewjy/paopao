/**
 * 多人派对房间：你画我猜 / 狼人杀。
 *
 * 房间只在内存里，和 1v1 小程序棋局分开：玩家数量、阶段计时、私密身份和
 * 实时画板都不是「甲乙双方」模型，硬塞进 MiniGameService 会让两边都变形。
 */

import { randomInt, randomUUID } from "node:crypto";
import {
  DRAW_GUESS_WORDS,
  PARTY_LIMITS,
  drawWordMask,
  normalizePartyGuess,
  pickDrawWord,
  type DrawStroke,
  type PartyChatMessage,
  type PartyGameId,
  type PartyRoomView,
  type PartyRoomStatus,
  type WerewolfDeath,
  type WerewolfRole,
  type WerewolfWinner,
} from "../../shared/party.ts";
import type { MiniGameId } from "../../shared/miniapps.ts";
import {
  createUnoDeck,
  isUnoWild,
  unoCanPlay,
  unoCardLabel,
  unoDrawCount,
  UNO_COLORS,
  type UnoCard,
  type UnoColor,
} from "../../shared/uno.ts";
import {
  pickUndercoverPair,
  undercoverCountFor,
  type UndercoverRole,
  type UndercoverWinner,
} from "../../shared/undercover.ts";
import {
  shuffleTriviaQuestions,
  type TriviaQuestion,
} from "../../shared/trivia.ts";
import {
  bingoLines,
  createBingoCard,
} from "../../shared/bingo.ts";
import {
  battleshipCellKey,
  createBattleshipFleet,
  type BattleshipShip,
} from "../../shared/battleship.ts";
import {
  createDoudizhuDeck,
  doudizhuBeats,
  parseDoudizhuPattern,
  shuffleDoudizhu,
  sortDoudizhuCards,
  type DoudizhuCard,
  type DoudizhuPattern,
} from "../../shared/doudizhu.ts";
import type { DB } from "./db.ts";
import { createMiniGameRecordCharged, evaluateMiniGameAchievements, getUserById } from "./db.ts";
import { grantCoinsSafe } from "./coins.ts";
import { AppError } from "./errors.ts";

export type PartyTransport = {
  sendToUser(userId: string, payload: { type: string; [key: string]: unknown }): void;
  isOnline(userId: string): boolean;
};

type PartyMember = {
  id: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  ready: boolean;
  online: boolean;
  score: number;
  alive: boolean;
  role: WerewolfRole | null;
  actionTarget: string | null;
  voteTarget: string | null;
  guessed: boolean;
  seerResult: { targetId: string; role: WerewolfRole } | null;
  /** 斗地主手牌。 */
  hand: DoudizhuCard[];
  bid: boolean | null;
  unoHand: UnoCard[];
  undercoverRole: UndercoverRole | null;
  undercoverWord: string | null;
  triviaAnswer: number | null;
  bingoCard: number[][];
  bingoMarked: number[];
};

type DrawState = {
  drawerId: string;
  word: string;
  strokes: DrawStroke[];
  currentStroke: DrawStroke | null;
  guessedIds: string[];
  revealedWord: string | null;
  usedWords: string[];
};

type WerewolfState = {
  phase: "night" | "day" | "vote" | "ended";
  day: number;
  deaths: WerewolfDeath[];
  winner: WerewolfWinner | null;
};

type DoudizhuLastPlay = {
  playerId: string;
  cards: DoudizhuCard[];
  pattern: DoudizhuPattern;
};

type UnoState = {
  phase: "playing" | "ended";
  currentColor: UnoColor;
  currentTurnId: string | null;
  direction: 1 | -1;
  deck: UnoCard[];
  discard: UnoCard[];
  winnerId: string | null;
  lastAction: string;
  revealedHands: Record<string, UnoCard[]> | null;
};

type UndercoverEliminated = {
  id: string;
  name: string;
  role: UndercoverRole;
  word: string;
};

type UndercoverState = {
  phase: "describe" | "vote" | "ended";
  round: number;
  aliveIds: string[];
  eliminated: UndercoverEliminated[];
  winner: UndercoverWinner | null;
  votes: Record<string, string>;
  revealed: UndercoverEliminated[] | null;
  roles: Record<string, UndercoverRole>;
  words: Record<string, string>;
};

type TriviaState = {
  phase: "question" | "reveal" | "ended";
  round: number;
  totalRounds: number;
  questions: TriviaQuestion[];
  answers: Record<string, number>;
  scores: Record<string, number>;
  revealedIndex: number | null;
  winnerId: string | null;
};

type BingoState = {
  phase: "playing" | "ended";
  called: number[];
  last: number | null;
  winnerId: string | null;
};

type BattleshipState = {
  phase: "battle" | "ended";
  currentTurnId: string;
  winnerId: string | null;
  ships: Record<string, BattleshipShip[]>;
  shots: Array<{ by: string; target: string; row: number; col: number; hit: boolean }>;
  lastShot: { by: string; row: number; col: number; hit: boolean } | null;
};

type DoudizhuState = {
  phase: "bidding" | "playing" | "ended";
  landlordId: string | null;
  currentTurnId: string | null;
  bidTurnId: string | null;
  bidCount: number;
  bottomCards: DoudizhuCard[];
  lastPlay: DoudizhuLastPlay | null;
  passCount: number;
  winner: "landlord" | "farmers" | null;
  revealedHands: Record<string, DoudizhuCard[]> | null;
};

type PartyRoom = {
  id: string;
  code: string;
  gameId: PartyGameId;
  hostId: string;
  status: PartyRoomStatus;
  players: PartyMember[];
  minPlayers: number;
  maxPlayers: number;
  phase: string;
  phaseLabel: string;
  phaseEndsAt: number | null;
  round: number;
  totalRounds: number;
  chat: PartyChatMessage[];
  draw: DrawState | null;
  werewolf: WerewolfState | null;
  doudizhu: DoudizhuState | null;
  uno: UnoState | null;
  undercover: UndercoverState | null;
  trivia: TriviaState | null;
  bingo: BingoState | null;
  battleship: BattleshipState | null;
  winner: string | null;
  revision: number;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  timer: NodeJS.Timeout | null;
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const WAITING_TTL = 30 * 60 * 1000;
const FINISHED_TTL = 20 * 60 * 1000;
const DRAW_ROUND_MS = 60_000;
const DRAW_REVEAL_MS = 5_000;
const WOLF_NIGHT_MS = 30_000;
const WOLF_DAY_MS = 45_000;
const WOLF_VOTE_MS = 30_000;
const DIZHU_BID_MS = 15_000;
const DIZHU_TURN_MS = 45_000;
const MAX_CHAT = 60;
const MAX_STROKES = 240;

function partyGameId(value: unknown): PartyGameId {
  const id = String(value ?? "");
  if (
    id === "drawguess" ||
    id === "werewolf" ||
    id === "doudizhu" ||
    id === "uno" ||
    id === "undercover" ||
    id === "trivia" ||
    id === "bingo" ||
    id === "battleship"
  ) {
    return id;
  }
  throw new AppError(400, "这个派对游戏不存在");
}

function partyCode(): string {
  let code = "";
  for (let index = 0; index < 5; index += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

function roleLabel(role: WerewolfRole): string {
  if (role === "wolf") return "狼人";
  if (role === "seer") return "预言家";
  return "村民";
}

function shuffle<T>(items: T[]): T[] {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index -= 1) {
    const target = randomInt(index + 1);
    [list[index], list[target]] = [list[target], list[index]];
  }
  return list;
}

export class PartyGameService {
  private readonly rooms = new Map<string, PartyRoom>();
  private readonly queues = new Map<PartyGameId, string[]>();
  private readonly sweeper: NodeJS.Timeout;
  private readonly db: DB;
  private readonly transport: PartyTransport;

  constructor(db: DB, transport: PartyTransport) {
    this.db = db;
    this.transport = transport;
    this.sweeper = setInterval(() => this.sweep(), 15_000);
    this.sweeper.unref?.();
  }

  close(): void {
    clearInterval(this.sweeper);
    for (const room of this.rooms.values()) {
      if (room.timer) clearTimeout(room.timer);
    }
    this.rooms.clear();
    this.queues.clear();
  }

  /** WebSocket 重连后把还在房间里的状态补回去。 */
  resume(userId: string): void {
    const room = this.activeRoomOf(userId);
    if (!room) return;
    this.broadcast(room);
  }

  handleDisconnect(userId: string): void {
    this.removeFromQueues(userId);
    for (const room of this.rooms.values()) {
      const member = this.memberOf(room, userId);
      if (!member) continue;
      member.online = false;
      this.broadcast(room);
    }
  }

  handleEvent(userId: string, type: string, event: any): void {
    switch (type) {
      case "game:party-create": {
        this.createRoom(userId, partyGameId(event.gameId));
        return;
      }
      case "game:party-join": {
        this.joinRoom(userId, String(event.code ?? ""));
        return;
      }
      case "game:party-leave": {
        this.leaveRoom(userId, String(event.roomId ?? ""));
        return;
      }
      case "game:party-quick": {
        this.quickMatch(userId, partyGameId(event.gameId));
        return;
      }
      case "game:party-quick-cancel": {
        this.cancelQuick(userId, partyGameId(event.gameId));
        return;
      }
      case "game:party-rematch": {
        this.rematch(userId, String(event.roomId ?? ""));
        return;
      }
      case "game:party-ready": {
        this.toggleReady(userId, String(event.roomId ?? ""));
        return;
      }
      case "game:party-start": {
        this.startRoom(userId, String(event.roomId ?? ""));
        return;
      }
      case "game:party-chat": {
        this.chat(userId, String(event.roomId ?? ""), String(event.text ?? ""));
        return;
      }
      case "game:party-draw": {
        this.draw(userId, String(event.roomId ?? ""), event);
        return;
      }
      case "game:party-undo": {
        this.undo(userId, String(event.roomId ?? ""));
        return;
      }
      case "game:party-action": {
        this.action(userId, String(event.roomId ?? ""), event.targetId);
        return;
      }
      case "game:party-bid": {
        this.bid(userId, String(event.roomId ?? ""), Boolean(event.call));
        return;
      }
      case "game:party-play": {
        this.playCards(
          userId,
          String(event.roomId ?? ""),
          Array.isArray(event.cardIds) ? event.cardIds.map(String) : [],
        );
        return;
      }
      case "game:party-pass": {
        this.passDoudizhu(userId, String(event.roomId ?? ""));
        return;
      }
      case "game:party-uno-play": {
        this.playUno(
          userId,
          String(event.roomId ?? ""),
          String(event.cardId ?? ""),
          event.color === undefined ? undefined : String(event.color),
        );
        return;
      }
      case "game:party-uno-draw": {
        this.drawUno(userId, String(event.roomId ?? ""));
        return;
      }
      case "game:party-trivia-answer": {
        this.answerTrivia(userId, String(event.roomId ?? ""), Number(event.index));
        return;
      }
      case "game:party-bingo-mark": {
        this.markBingo(userId, String(event.roomId ?? ""), Number(event.number));
        return;
      }
      case "game:party-battleship-fire": {
        this.fireBattleship(
          userId,
          String(event.roomId ?? ""),
          Number(event.row),
          Number(event.col),
        );
        return;
      }
      case "game:party-sync": {
        const room = this.activeRoomOf(userId);
        if (room) this.sendRoom(room, userId);
        return;
      }
      default:
        throw new AppError(400, `未知派对事件：${type}`);
    }
  }

  // ---------- 房间 ----------

  private createRoom(userId: string, gameId: PartyGameId): void {
    this.removeFromQueues(userId);
    if (this.activeRoomOf(userId)) {
      throw new AppError(400, "你已经在一个派对房间里了");
    }
    const limits = PARTY_LIMITS[gameId];
    const now = Date.now();
    const room: PartyRoom = {
      id: `pr_${randomUUID().slice(0, 10)}`,
      code: this.code(),
      gameId,
      hostId: userId,
      status: "waiting",
      players: [],
      minPlayers: limits.min,
      maxPlayers: limits.max,
      phase: "waiting",
      phaseLabel: "等待玩家加入",
      phaseEndsAt: null,
      round: 0,
      totalRounds: 3,
      chat: [],
      draw: null,
      werewolf: null,
      doudizhu: null,
      uno: null,
      undercover: null,
      trivia: null,
      bingo: null,
      battleship: null,
      winner: null,
      revision: 0,
      createdAt: now,
      startedAt: null,
      endedAt: null,
      timer: null,
    };
    const member = this.makeMember(userId);
    if (!member) throw new AppError(404, "用户不存在");
    room.players.push(member);
    this.rooms.set(room.id, room);
    this.system(
      room,
      `房间已创建，${member.name} 是房主。把房间码发给朋友，满 ${limits.min} 人就能开始。`,
    );
    this.sendRoom(room, userId);
  }

  private joinRoom(userId: string, rawCode: string): void {
    this.removeFromQueues(userId);
    const code = rawCode.trim().toUpperCase();
    if (!code) throw new AppError(400, "请输入房间码");
    const room = [...this.rooms.values()].find((item) => item.code === code);
    if (!room) throw new AppError(404, "房间不存在或已结束");
    if (this.activeRoomOf(userId)?.id === room.id) {
      this.sendRoom(room, userId);
      return;
    }
    if (this.activeRoomOf(userId)) {
      throw new AppError(400, "你先离开当前派对房间再加入");
    }
    if (room.status !== "waiting") throw new AppError(409, "对局已经开始，观战暂未开放");
    if (room.players.length >= room.maxPlayers) {
      throw new AppError(409, "房间已经满员");
    }
    const member = this.makeMember(userId);
    if (!member) throw new AppError(404, "用户不存在");
    room.players.push(member);
    this.system(room, `${member.name} 加入了房间`);
    this.broadcast(room);
  }

  private quickMatch(userId: string, gameId: PartyGameId): void {
    if (this.activeRoomOf(userId)) {
      throw new AppError(400, "你已经在一个派对房间里了");
    }
    this.removeFromQueues(userId);
    const limits = PARTY_LIMITS[gameId];
    const queue = this.queues.get(gameId) ?? [];
    if (!queue.includes(userId)) queue.push(userId);
    this.queues.set(gameId, queue);
    this.sendQueueStatus(gameId);
    if (queue.length < limits.min) return;
    const matched = queue.splice(0, limits.min);
    this.queues.set(gameId, queue);
    this.sendQueueStatus(gameId);
    const first = matched[0];
    this.createRoomWithoutQueue(first, gameId);
    const room = this.activeRoomOf(first);
    if (!room) return;
    for (const playerId of matched.slice(1)) {
      const member = this.makeMember(playerId);
      if (!member) continue;
      room.players.push(member);
      this.system(room, `${member.name} 通过快速匹配加入`);
    }
    // 匹配房直接开局，不等房主手动点开始。
    this.startRoom(first, room.id);
  }

  private createRoomWithoutQueue(userId: string, gameId: PartyGameId): void {
    this.createRoom(userId, gameId);
  }

  private cancelQuick(userId: string, gameId: PartyGameId): void {
    const queue = this.queues.get(gameId);
    if (!queue) return;
    const next = queue.filter((id) => id !== userId);
    this.queues.set(gameId, next);
    this.transport.sendToUser(userId, {
      type: "game:party-queue",
      gameId,
      size: next.length,
      needed: PARTY_LIMITS[gameId].min,
      canceled: true,
    });
    this.sendQueueStatus(gameId);
  }

  private removeFromQueues(userId: string): void {
    for (const [gameId, queue] of this.queues) {
      if (!queue.includes(userId)) continue;
      const next = queue.filter((id) => id !== userId);
      this.queues.set(gameId, next);
      this.sendQueueStatus(gameId);
    }
  }

  private sendQueueStatus(gameId: PartyGameId): void {
    const queue = this.queues.get(gameId) ?? [];
    for (const userId of queue) {
      this.transport.sendToUser(userId, {
        type: "game:party-queue",
        gameId,
        size: queue.length,
        needed: PARTY_LIMITS[gameId].min,
      });
    }
  }

  private rematch(userId: string, roomId: string): void {
    const room = this.requireRoom(roomId);
    this.requireMember(room, userId);
    if (room.hostId !== userId) throw new AppError(403, "只有房主可以再来一局");
    if (room.status !== "finished") throw new AppError(409, "本局还没有结束");
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    room.status = "waiting";
    room.startedAt = null;
    room.endedAt = null;
    room.winner = null;
    room.phase = "waiting";
    room.phaseLabel = "等待玩家加入";
    room.phaseEndsAt = null;
    room.round = 0;
    room.draw = null;
    room.werewolf = null;
    room.doudizhu = null;
    room.uno = null;
    room.undercover = null;
    room.trivia = null;
    room.bingo = null;
    room.battleship = null;
    for (const player of room.players) {
      player.ready = false;
      player.score = 0;
      player.alive = true;
      player.actionTarget = null;
      player.voteTarget = null;
      player.guessed = false;
      player.seerResult = null;
      player.hand = [];
      player.bid = null;
      player.unoHand = [];
      player.undercoverRole = null;
      player.undercoverWord = null;
      player.triviaAnswer = null;
      player.bingoCard = [];
      player.bingoMarked = [];
    }
    this.system(room, "房主发起了再来一局，回到等待房间。");
    this.broadcast(room);
  }

  private toggleReady(userId: string, roomId: string): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    if (room.status !== "waiting") return;
    member.ready = !member.ready;
    this.broadcast(room);
  }

  private startRoom(userId: string, roomId: string): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    if (room.hostId !== userId) throw new AppError(403, "只有房主可以开始");
    if (room.status !== "waiting") throw new AppError(409, "对局已经开始了");
    if (room.players.length < room.minPlayers) {
      throw new AppError(409, `至少需要 ${room.minPlayers} 人才能开始`);
    }
    room.status = "playing";
    room.startedAt = Date.now();
    room.winner = null;
    for (const player of room.players) {
      player.ready = false;
      player.score = 0;
      player.alive = true;
      player.actionTarget = null;
      player.voteTarget = null;
      player.guessed = false;
      player.seerResult = null;
      player.hand = [];
      player.bid = null;
      player.unoHand = [];
      player.undercoverRole = null;
      player.undercoverWord = null;
      player.triviaAnswer = null;
      player.bingoCard = [];
      player.bingoMarked = [];
    }
    if (room.gameId === "drawguess") {
      room.totalRounds = 3;
      this.startDrawRound(room);
    } else if (room.gameId === "doudizhu") {
      this.startDoudizhu(room);
    } else if (room.gameId === "uno") {
      this.startUno(room);
    } else if (room.gameId === "undercover") {
      this.startUndercover(room);
    } else if (room.gameId === "trivia") {
      this.startTrivia(room);
    } else if (room.gameId === "bingo") {
      this.startBingo(room);
    } else if (room.gameId === "battleship") {
      this.startBattleship(room);
    } else {
      this.startWerewolf(room);
    }
  }

  private leaveRoom(userId: string, roomId: string): void {
    this.removeFromQueues(userId);
    const room = roomId
      ? this.rooms.get(roomId) ?? null
      : this.activeRoomOf(userId);
    if (!room) return;
    const index = room.players.findIndex((player) => player.id === userId);
    if (index < 0) return;
    const member = room.players[index];
    room.players.splice(index, 1);
    this.transport.sendToUser(userId, {
      type: "game:party-closed",
      roomId: room.id,
    });
    if (room.players.length === 0) {
      this.cleanupRoom(room);
      return;
    }
    if (room.hostId === userId) room.hostId = room.players[0].id;
    if (room.status === "playing") {
      this.system(room, `${member.name} 离开了房间，本局中止`);
      this.finishRoom(room, "有玩家离开，本局中止", false);
      return;
    }
    this.system(room, `${member.name} 离开了房间`);
    this.broadcast(room);
  }

  private chat(userId: string, roomId: string, rawText: string): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    const text = rawText.trim().slice(0, 120);
    if (!text) return;
    if (room.gameId === "werewolf" && room.status === "playing") {
      if (!member.alive) return;
      if (room.werewolf?.phase === "night") return;
    }
    if (room.status === "playing" && room.gameId === "drawguess" && room.draw) {
      if (room.draw.drawerId === userId) {
        this.pushChat(room, "chat", text, member);
        this.broadcast(room);
        return;
      }
      if (this.guessed(room, userId)) {
        this.pushChat(room, "chat", "我已经猜对啦，等这一轮结束～", member);
        this.broadcast(room);
        return;
      }
      if (normalizePartyGuess(text) === normalizePartyGuess(room.draw.word)) {
        this.handleCorrectGuess(room, member);
        return;
      }
      this.pushChat(room, "guess", text, member);
      this.broadcast(room);
      return;
    }
    this.pushChat(room, "chat", text, member);
    this.broadcast(room);
  }

  private draw(userId: string, roomId: string, event: any): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    if (room.gameId !== "drawguess" || room.status !== "playing" || !room.draw) return;
    if (room.draw.drawerId !== userId) return;
    const points = Array.isArray(event.points)
      ? event.points
          .map((point: any) => ({
            x: Math.max(0, Math.min(1, Number(point?.x))),
            y: Math.max(0, Math.min(1, Number(point?.y))),
          }))
          .filter((point: any) => Number.isFinite(point.x) && Number.isFinite(point.y))
          .slice(0, 80)
      : [];
    if (!points.length) return;
    const color = typeof event.color === "string" ? event.color.slice(0, 24) : "#111827";
    const width = Math.max(1, Math.min(30, Number(event.width) || 4));
    const tool = event.tool === "eraser" ? "eraser" : "pen";
    const done = Boolean(event.done);
    if (!room.draw.currentStroke) {
      room.draw.currentStroke = {
        id: `ds_${randomUUID().slice(0, 8)}`,
        userId,
        color,
        width,
        tool,
        points: [],
      };
    }
    const stroke = room.draw.currentStroke;
    stroke.points.push(...points);
    if (stroke.points.length > 5000) stroke.points.length = 5000;
    for (const player of room.players) {
      this.transport.sendToUser(player.id, {
        type: "game:party-draw",
        roomId: room.id,
        strokeId: stroke.id,
        userId,
        color,
        width,
        tool,
        points,
        done,
      });
    }
    if (done) {
      room.draw.strokes.push(stroke);
      if (room.draw.strokes.length > MAX_STROKES) {
        room.draw.strokes.splice(0, room.draw.strokes.length - MAX_STROKES);
      }
      room.draw.currentStroke = null;
      room.revision += 1;
      // 笔画完成后广播一次房间快照，重连/新加入的玩家能补全整幅画。
      this.broadcast(room);
      return;
    }
    room.revision += 1;
    void member;
  }

  private undo(userId: string, roomId: string): void {
    const room = this.requireRoom(roomId);
    this.requireMember(room, userId);
    if (room.gameId !== "drawguess" || room.status !== "playing" || !room.draw) return;
    if (room.draw.drawerId !== userId) return;
    room.draw.strokes.pop();
    room.draw.currentStroke = null;
    this.broadcast(room);
  }

  private action(userId: string, roomId: string, rawTarget: unknown): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    if (room.gameId === "undercover") {
      this.undercoverVote(userId, roomId, String(rawTarget ?? ""));
      return;
    }
    if (room.gameId !== "werewolf" || room.status !== "playing" || !room.werewolf) {
      return;
    }
    const phase = room.werewolf.phase;
    if (phase !== "night" && phase !== "vote") return;
    if (!member.alive) throw new AppError(409, "你已经出局了");
    const targetId = String(rawTarget ?? "");
    const target = room.players.find((player) => player.id === targetId);
    if (!target || !target.alive) throw new AppError(400, "请选择还活着的玩家");
    if (phase === "vote") {
      if (target.id === userId) throw new AppError(400, "不能投自己");
      member.voteTarget = target.id;
      this.broadcast(room);
      const alive = room.players.filter((player) => player.alive);
      if (alive.every((player) => player.voteTarget)) this.resolveVote(room);
      return;
    }
    if (member.role === "wolf") {
      if (target.role === "wolf") throw new AppError(400, "狼人不能刀自己人");
    } else if (member.role === "seer") {
      if (target.id === userId) throw new AppError(400, "预言家不能验自己");
    } else {
      throw new AppError(400, "村民夜里没有行动");
    }
    member.actionTarget = target.id;
    this.broadcast(room);
    const wolves = room.players.filter((player) => player.alive && player.role === "wolf");
    const seer = room.players.find((player) => player.alive && player.role === "seer");
    if (
      wolves.every((player) => player.actionTarget) &&
      (!seer || seer.actionTarget)
    ) {
      this.resolveNight(room);
    }
  }

  // ---------- 你画我猜 ----------

  private startDrawRound(room: PartyRoom): void {
    room.round += 1;
    const drawer = room.players[(room.round - 1) % room.players.length];
    const used = room.draw?.usedWords ?? [];
    const word = pickDrawWord(used);
    used.push(word);
    room.draw = {
      drawerId: drawer.id,
      word,
      strokes: [],
      currentStroke: null,
      guessedIds: [],
      revealedWord: null,
      usedWords: used,
    };
    room.phase = "drawing";
    room.phaseLabel = `第 ${room.round}/${room.totalRounds} 轮 · ${drawer.name} 画画`;
    room.phaseEndsAt = Date.now() + DRAW_ROUND_MS;
    this.schedule(room, DRAW_ROUND_MS, () => this.finishDrawRound(room));
    this.system(room, `第 ${room.round} 轮开始，画手是 ${drawer.name}。`);
    this.broadcast(room);
  }

  private guessed(room: PartyRoom, userId: string): boolean {
    return room.draw?.guessedIds.includes(userId) ?? false;
  }

  private handleCorrectGuess(room: PartyRoom, member: PartyMember): void {
    if (!room.draw || room.draw.guessedIds.includes(member.id)) return;
    room.draw.guessedIds.push(member.id);
    member.guessed = true;
    member.score += 100;
    const drawer = this.memberOf(room, room.draw.drawerId);
    if (drawer) drawer.score += 40;
    this.pushChat(room, "correct", `${member.name} 猜对了！`, undefined);
    const guessers = room.players.filter((player) => player.id !== room.draw?.drawerId);
    if (guessers.every((player) => room.draw?.guessedIds.includes(player.id))) {
      this.finishDrawRound(room);
      return;
    }
    this.broadcast(room);
  }

  private finishDrawRound(room: PartyRoom): void {
    if (!room.draw || room.phase !== "drawing") return;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    room.draw.revealedWord = room.draw.word;
    room.phase = "reveal";
    room.phaseLabel = "本轮结束，答案揭晓";
    room.phaseEndsAt = Date.now() + DRAW_REVEAL_MS;
    this.system(room, `本轮答案：${room.draw.word}`);
    this.schedule(room, DRAW_REVEAL_MS, () => {
      if (room.round >= room.totalRounds) {
        this.finishRoom(room, "你画我猜全部完成", true);
      } else {
        this.startDrawRound(room);
      }
    });
    this.broadcast(room);
  }

  // ---------- 斗地主 ----------

  private startDoudizhu(room: PartyRoom): void {
    room.doudizhu = {
      phase: "bidding",
      landlordId: null,
      currentTurnId: null,
      bidTurnId: null,
      bidCount: 0,
      bottomCards: [],
      lastPlay: null,
      passCount: 0,
      winner: null,
      revealedHands: null,
    };
    this.dealDoudizhu(room);
    this.system(room, "发牌完成，请依次叫地主。");
    this.startDoudizhuBidding(room, true);
  }

  private dealDoudizhu(room: PartyRoom): void {
    if (!room.doudizhu) return;
    const deck = shuffleDoudizhu(createDoudizhuDeck());
    room.players.forEach((player, index) => {
      player.hand = sortDoudizhuCards(deck.slice(index * 17, (index + 1) * 17));
      player.bid = null;
    });
    room.doudizhu.bottomCards = deck.slice(51, 54);
    room.doudizhu.lastPlay = null;
    room.doudizhu.passCount = 0;
    room.doudizhu.landlordId = null;
    room.doudizhu.winner = null;
    room.doudizhu.bidCount = 0;
    room.doudizhu.phase = "bidding";
  }

  private startDoudizhuBidding(room: PartyRoom, pickRandom = false): void {
    if (!room.doudizhu) return;
    const state = room.doudizhu;
    state.phase = "bidding";
    state.bidCount = 0;
    const start = pickRandom
      ? room.players[randomInt(room.players.length)]
      : room.players[(room.players.findIndex((p) => p.id === state.bidTurnId) + 1) % room.players.length];
    state.bidTurnId = start.id;
    state.currentTurnId = start.id;
    room.phase = "bidding";
    room.phaseLabel = `叫地主 · 轮到 ${start.name}`;
    this.schedule(room, DIZHU_BID_MS, () => {
      if (!room.doudizhu || room.doudizhu.phase !== "bidding") return;
      const current = this.memberOf(room, room.doudizhu.bidTurnId ?? "");
      if (current) this.handleDoudizhuBid(room, current, false);
    });
    this.broadcast(room);
  }

  private bid(userId: string, roomId: string, call: boolean): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    if (room.gameId !== "doudizhu" || !room.doudizhu) return;
    if (room.doudizhu.phase !== "bidding") throw new AppError(409, "现在不能叫地主");
    if (room.doudizhu.bidTurnId !== userId) throw new AppError(409, "还没轮到你叫地主");
    this.handleDoudizhuBid(room, member, call);
  }

  private handleDoudizhuBid(
    room: PartyRoom,
    member: PartyMember,
    call: boolean,
  ): void {
    const state = room.doudizhu;
    if (!state || state.phase !== "bidding" || state.bidTurnId !== member.id) return;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    member.bid = call;
    if (call) {
      state.landlordId = member.id;
      state.phase = "playing";
      member.hand = sortDoudizhuCards([...member.hand, ...state.bottomCards]);
      state.currentTurnId = member.id;
      state.lastPlay = null;
      state.passCount = 0;
      room.phase = "playing";
      room.phaseLabel = `出牌 · 轮到 ${member.name}`;
      this.system(room, `${member.name} 叫地主成功，成为地主，获得三张底牌。`);
      this.scheduleDoudizhuTurn(room);
      this.broadcast(room);
      return;
    }
    state.bidCount += 1;
    this.system(room, `${member.name} 不叫`);
    if (state.bidCount >= 3) {
      this.dealDoudizhu(room);
      this.system(room, "三家都不叫，重新发牌。");
      this.startDoudizhuBidding(room, true);
      return;
    }
    const index = room.players.findIndex((player) => player.id === member.id);
    const next = room.players[(index + 1) % room.players.length];
    state.bidTurnId = next.id;
    state.currentTurnId = next.id;
    room.phaseLabel = `叫地主 · 轮到 ${next.name}`;
    this.schedule(room, DIZHU_BID_MS, () => {
      if (!room.doudizhu || room.doudizhu.phase !== "bidding") return;
      const current = this.memberOf(room, room.doudizhu.bidTurnId ?? "");
      if (current) this.handleDoudizhuBid(room, current, false);
    });
    this.broadcast(room);
  }

  private nextDoudizhuPlayer(room: PartyRoom, userId: string): PartyMember {
    const index = room.players.findIndex((player) => player.id === userId);
    return room.players[(index + 1) % room.players.length];
  }

  private scheduleDoudizhuTurn(room: PartyRoom): void {
    if (!room.doudizhu || room.doudizhu.phase !== "playing") return;
    const current = this.memberOf(room, room.doudizhu.currentTurnId ?? "");
    if (!current) return;
    room.phaseLabel = `出牌 · 轮到 ${current.name}`;
    this.schedule(room, DIZHU_TURN_MS, () => {
      if (!room.doudizhu || room.doudizhu.phase !== "playing") return;
      if (room.doudizhu.currentTurnId !== current.id) return;
      if (room.doudizhu.lastPlay) {
        this.system(room, `${current.name} 超时，自动不要。`);
        this.passDoudizhuInternal(room, current);
      } else {
        const card = current.hand[current.hand.length - 1];
        if (card) {
          this.playDoudizhuCards(room, current, [card]);
        }
      }
    });
  }

  private playCards(userId: string, roomId: string, cardIds: string[]): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    if (room.gameId !== "doudizhu" || !room.doudizhu) return;
    if (room.doudizhu.phase !== "playing") throw new AppError(409, "现在不能出牌");
    if (room.doudizhu.currentTurnId !== userId) throw new AppError(409, "还没轮到你");
    const unique = [...new Set(cardIds)];
    if (!unique.length) throw new AppError(400, "先选牌");
    const selected = member.hand.filter((card) => unique.includes(card.id));
    if (selected.length !== unique.length) throw new AppError(409, "手牌已经变了，请重新选");
    const pattern = parseDoudizhuPattern(selected);
    if (!pattern) throw new AppError(400, "这组牌不符合斗地主牌型");
    if (room.doudizhu.lastPlay) {
      if (!doudizhuBeats(pattern, room.doudizhu.lastPlay.pattern)) {
        throw new AppError(409, "这手牌压不过上家");
      }
    }
    this.playDoudizhuCards(room, member, selected);
  }

  private playDoudizhuCards(
    room: PartyRoom,
    member: PartyMember,
    cards: DoudizhuCard[],
  ): void {
    const state = room.doudizhu;
    if (!state || state.phase !== "playing") return;
    const pattern = parseDoudizhuPattern(cards);
    if (!pattern) return;
    const ids = new Set(cards.map((card) => card.id));
    member.hand = member.hand.filter((card) => !ids.has(card.id));
    state.lastPlay = { playerId: member.id, cards, pattern };
    state.passCount = 0;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    this.system(room, `${member.name} 出牌：${pattern.label}`);
    if (member.hand.length === 0) {
      this.finishDoudizhu(
        room,
        state.landlordId === member.id ? "landlord" : "farmers",
        member,
      );
      return;
    }
    state.currentTurnId = this.nextDoudizhuPlayer(room, member.id).id;
    this.scheduleDoudizhuTurn(room);
    this.broadcast(room);
  }

  private passDoudizhu(userId: string, roomId: string): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    if (room.gameId !== "doudizhu" || !room.doudizhu) return;
    if (room.doudizhu.phase !== "playing") throw new AppError(409, "现在不能不要");
    if (room.doudizhu.currentTurnId !== userId) throw new AppError(409, "还没轮到你");
    if (!room.doudizhu.lastPlay) throw new AppError(409, "你是先手，必须出牌");
    this.passDoudizhuInternal(room, member);
  }

  private passDoudizhuInternal(room: PartyRoom, member: PartyMember): void {
    const state = room.doudizhu;
    if (!state || state.phase !== "playing" || !state.lastPlay) return;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    state.passCount += 1;
    this.system(room, `${member.name} 不要`);
    if (state.passCount >= 2) {
      const leader = state.lastPlay.playerId;
      state.lastPlay = null;
      state.passCount = 0;
      state.currentTurnId = leader;
      this.scheduleDoudizhuTurn(room);
      this.broadcast(room);
      return;
    }
    state.currentTurnId = this.nextDoudizhuPlayer(room, member.id).id;
    this.scheduleDoudizhuTurn(room);
    this.broadcast(room);
  }

  private finishDoudizhu(
    room: PartyRoom,
    winner: "landlord" | "farmers",
    lastPlayer: PartyMember,
  ): void {
    if (!room.doudizhu) return;
    room.doudizhu.phase = "ended";
    room.doudizhu.winner = winner;
    room.doudizhu.revealedHands = Object.fromEntries(
      room.players.map((player) => [player.id, player.hand]),
    );
    this.system(
      room,
      winner === "landlord"
        ? `${lastPlayer.name} 出完手牌，地主获胜！`
        : "农民出完手牌，农民获胜！",
    );
    this.finishRoom(room, winner === "landlord" ? "地主获胜" : "农民获胜", true);
  }

  // ---------- UNO ----------

  private startUno(room: PartyRoom): void {
    const deck = shuffle(createUnoDeck());
    const hands: Record<string, UnoCard[]> = {};
    for (const player of room.players) {
      hands[player.id] = deck.splice(0, 7);
    }
    let top = deck.shift()!;
    let guard = 0;
    while (isUnoWild(top) && guard < 20) {
      deck.push(top);
      top = deck.shift()!;
      guard += 1;
    }
    for (const player of room.players) {
      player.unoHand = hands[player.id] ?? [];
    }
    const starter = room.players[randomInt(room.players.length)];
    room.uno = {
      phase: "playing",
      currentColor: top.color === "wild" ? "red" : top.color,
      currentTurnId: starter.id,
      direction: 1,
      deck,
      discard: [top],
      winnerId: null,
      lastAction: "开局",
      revealedHands: null,
    };
    room.phase = "playing";
    room.phaseLabel = `UNO · 轮到 ${starter.name}`;
    this.system(room, "UNO 开局，每人 7 张牌。");
    this.schedule(room, DIZHU_TURN_MS, () => this.autoUnoDraw(room));
    this.broadcast(room);
  }

  private isUnoColor(value: unknown): value is UnoColor {
    return (UNO_COLORS as readonly string[]).includes(String(value));
  }

  private nextUnoPlayer(room: PartyRoom, fromId: string, steps = 1): PartyMember {
    const index = room.players.findIndex((player) => player.id === fromId);
    const direction = room.uno?.direction ?? 1;
    const next =
      (index + direction * steps + room.players.length * 4) % room.players.length;
    return room.players[next];
  }

  private drawUnoCards(room: PartyRoom, target: PartyMember, count: number): void {
    const state = room.uno;
    if (!state) return;
    for (let draw = 0; draw < count; draw += 1) {
      if (!state.deck.length) {
        const top = state.discard.pop();
        if (!top) break;
        const rest = state.discard.splice(0);
        state.deck = shuffle(rest.map((card) => ({ ...card, id: `${card.id}-r${draw}` })));
        state.discard = [top];
      }
      const card = state.deck.shift();
      if (!card) break;
      target.unoHand.push(card);
    }
  }

  private autoUnoDraw(room: PartyRoom): void {
    const state = room.uno;
    if (!state || state.phase !== "playing" || !state.currentTurnId) return;
    const current = this.memberOf(room, state.currentTurnId);
    if (!current) return;
    this.drawUnoForPlayer(room, current, "超时自动摸牌");
  }

  private drawUnoForPlayer(
    room: PartyRoom,
    member: PartyMember,
    reason: string,
  ): void {
    const state = room.uno;
    if (!state) return;
    this.drawUnoCards(room, member, 1);
    state.lastAction = `${member.name} 摸了一张牌`;
    this.system(room, state.lastAction);
    const next = this.nextUnoPlayer(room, member.id);
    state.currentTurnId = next.id;
    room.phaseLabel = `UNO · 轮到 ${next.name}`;
    this.schedule(room, DIZHU_TURN_MS, () => this.autoUnoDraw(room));
    this.broadcast(room);
  }

  private playUno(
    userId: string,
    roomId: string,
    cardId: string,
    color?: string,
  ): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    const state = room.uno;
    if (!state || state.phase !== "playing") throw new AppError(409, "现在不能出牌");
    if (state.currentTurnId !== userId) throw new AppError(409, "还没轮到你");
    const card = member.unoHand.find((item) => item.id === cardId);
    if (!card) throw new AppError(409, "手牌已经变了，请重新选择");
    const top = state.discard[state.discard.length - 1];
    if (!top) throw new AppError(409, "牌堆状态异常");
    if (!unoCanPlay(card, state.currentColor, top)) {
      throw new AppError(409, "这张牌不能出");
    }
    if (isUnoWild(card) && !this.isUnoColor(color)) {
      throw new AppError(400, "万能牌需要选择颜色");
    }
    const index = member.unoHand.findIndex((item) => item.id === card.id);
    member.unoHand.splice(index, 1);
    state.discard.push(card);
    state.currentColor = this.isUnoColor(color)
      ? color
      : card.color === "wild"
        ? state.currentColor
        : card.color;
    state.lastAction = `${member.name} 出了 ${unoCardLabel(card)}`;
    this.system(room, state.lastAction);
    if (!member.unoHand.length) {
      this.finishUno(room, member);
      return;
    }
    let next = this.nextUnoPlayer(room, member.id);
    if (card.rank === "reverse") {
      state.direction = state.direction === 1 ? -1 : 1;
      if (room.players.length === 2) {
        next = member;
      } else {
        next = this.nextUnoPlayer(room, member.id);
      }
      this.system(room, "方向反转！");
    } else if (card.rank === "skip") {
      this.system(room, `${next.name} 被跳过`);
      next = this.nextUnoPlayer(room, next.id);
    } else if (card.rank === "draw2" || card.rank === "wild4") {
      const count = unoDrawCount(card);
      this.system(room, `${next.name} 摸 ${count} 张并跳过`);
      this.drawUnoCards(room, next, count);
      next = this.nextUnoPlayer(room, next.id);
    }
    state.currentTurnId = next.id;
    room.phaseLabel = `UNO · 轮到 ${next.name}`;
    this.schedule(room, DIZHU_TURN_MS, () => this.autoUnoDraw(room));
    this.broadcast(room);
  }

  private drawUno(userId: string, roomId: string): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    const state = room.uno;
    if (!state || state.phase !== "playing") throw new AppError(409, "现在不能摸牌");
    if (state.currentTurnId !== userId) throw new AppError(409, "还没轮到你");
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    this.drawUnoForPlayer(room, member, "摸牌");
  }

  private finishUno(room: PartyRoom, winner: PartyMember): void {
    const state = room.uno;
    if (!state) return;
    state.phase = "ended";
    state.winnerId = winner.id;
    state.revealedHands = Object.fromEntries(
      room.players.map((player) => [player.id, player.unoHand]),
    );
    this.system(room, `${winner.name} 出完了最后一张牌，UNO！`);
    this.finishRoom(room, `${winner.name} 赢下 UNO`, true);
  }

  // ---------- 谁是卧底 ----------

  private startUndercover(room: PartyRoom): void {
    const pair = pickUndercoverPair();
    const undercoverCount = undercoverCountFor(room.players.length);
    const roles: Record<string, UndercoverRole> = {};
    const words: Record<string, string> = {};
    const shuffled = shuffle(room.players);
    for (const player of room.players) {
      player.undercoverRole = "civilian";
      player.undercoverWord = pair.civilian;
    }
    for (const player of shuffled.slice(0, undercoverCount)) {
      player.undercoverRole = "undercover";
      player.undercoverWord = pair.undercover;
    }
    for (const player of room.players) {
      roles[player.id] = player.undercoverRole ?? "civilian";
      words[player.id] = player.undercoverWord ?? pair.civilian;
    }
    room.undercover = {
      phase: "describe",
      round: 1,
      aliveIds: room.players.map((player) => player.id),
      eliminated: [],
      winner: null,
      votes: {},
      revealed: null,
      roles,
      words,
    };
    room.phase = "describe";
    room.phaseLabel = "第 1 轮 · 描述你的词";
    this.system(
      room,
      "谁是卧底开始：每个人看到自己的词，轮流用一句话描述，不要直接说出词。",
    );
    this.schedule(room, 45_000, () => this.startUndercoverVote(room));
    this.broadcast(room);
  }

  private startUndercoverVote(room: PartyRoom): void {
    const state = room.undercover;
    if (!state || state.phase === "ended") return;
    state.phase = "vote";
    state.votes = {};
    for (const player of room.players) player.voteTarget = null;
    room.phase = "vote";
    room.phaseLabel = `第 ${state.round} 轮 · 投票`;
    this.system(room, "描述结束，开始投票找出卧底。");
    this.schedule(room, 30_000, () => this.resolveUndercoverVote(room));
    this.broadcast(room);
  }

  private undercoverVote(userId: string, roomId: string, targetId: string): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    const state = room.undercover;
    if (!state || state.phase !== "vote") throw new AppError(409, "现在不是投票时间");
    if (!state.aliveIds.includes(userId)) throw new AppError(409, "你已经出局了");
    if (targetId === userId) throw new AppError(400, "不能投自己");
    if (!state.aliveIds.includes(targetId)) throw new AppError(400, "只能投存活玩家");
    state.votes[userId] = targetId;
    member.voteTarget = targetId;
    this.broadcast(room);
    const alive = room.players.filter((player) => state.aliveIds.includes(player.id));
    if (alive.every((player) => state.votes[player.id])) {
      this.resolveUndercoverVote(room);
    }
  }

  private resolveUndercoverVote(room: PartyRoom): void {
    const state = room.undercover;
    if (!state || state.phase !== "vote") return;
    const counts = new Map<string, number>();
    for (const target of Object.values(state.votes)) {
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
    let max = 0;
    let eliminatedId: string | null = null;
    let tied = false;
    for (const [target, count] of counts) {
      if (count > max) {
        max = count;
        eliminatedId = target;
        tied = false;
      } else if (count === max) {
        tied = true;
      }
    }
    if (tied || !eliminatedId) {
      this.system(room, "投票平票，本轮无人出局。");
    } else {
      const player = this.memberOf(room, eliminatedId);
      if (player) {
        state.aliveIds = state.aliveIds.filter((id) => id !== eliminatedId);
        player.alive = false;
        const record = {
          id: player.id,
          name: player.name,
          role: state.roles[player.id] ?? "civilian",
          word: state.words[player.id] ?? "",
        };
        state.eliminated.push(record);
        this.system(
          room,
          `${player.name} 被放逐，身份是${record.role === "undercover" ? "卧底" : "平民"}。`,
        );
      }
    }
    const aliveUndercover = state.aliveIds.filter(
      (id) => state.roles[id] === "undercover",
    ).length;
    const aliveCivilians = state.aliveIds.length - aliveUndercover;
    if (aliveUndercover === 0) {
      state.phase = "ended";
      state.winner = "civilians";
      state.revealed = room.players.map((player) => ({
        id: player.id,
        name: player.name,
        role: state.roles[player.id] ?? "civilian",
        word: state.words[player.id] ?? "",
      }));
      this.system(room, "所有卧底都已出局，平民获胜！");
      this.finishRoom(room, "平民获胜", true);
      return;
    }
    if (state.aliveIds.length <= 2) {
      state.phase = "ended";
      state.winner = "undercover";
      state.revealed = room.players.map((player) => ({
        id: player.id,
        name: player.name,
        role: state.roles[player.id] ?? "civilian",
        word: state.words[player.id] ?? "",
      }));
      this.system(room, "卧底活到了最后，卧底获胜！");
      this.finishRoom(room, "卧底获胜", true);
      return;
    }
    state.round += 1;
    state.phase = "describe";
    state.votes = {};
    for (const player of room.players) player.voteTarget = null;
    room.phase = "describe";
    room.phaseLabel = `第 ${state.round} 轮 · 描述你的词`;
    this.system(room, `进入第 ${state.round} 轮描述。`);
    this.schedule(room, 45_000, () => this.startUndercoverVote(room));
    this.broadcast(room);
  }

  // ---------- 知识问答 ----------

  private startTrivia(room: PartyRoom): void {
    const questions = shuffleTriviaQuestions().slice(0, 5);
    const scores: Record<string, number> = {};
    for (const player of room.players) {
      scores[player.id] = 0;
      player.triviaAnswer = null;
    }
    room.trivia = {
      phase: "question",
      round: 1,
      totalRounds: questions.length,
      questions,
      answers: {},
      scores,
      revealedIndex: null,
      winnerId: null,
    };
    room.phase = "playing";
    this.startTriviaQuestion(room);
  }

  private startTriviaQuestion(room: PartyRoom): void {
    const state = room.trivia;
    if (!state) return;
    state.phase = "question";
    state.answers = {};
    state.revealedIndex = null;
    for (const player of room.players) player.triviaAnswer = null;
    room.phaseLabel = `第 ${state.round}/${state.totalRounds} 题 · 选择答案`;
    this.schedule(room, 15_000, () => this.revealTrivia(room));
    this.broadcast(room);
  }

  private answerTrivia(userId: string, roomId: string, rawIndex: number): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    const state = room.trivia;
    if (!state || state.phase !== "question") throw new AppError(409, "现在不能答题");
    const index = Math.floor(rawIndex);
    if (index < 0 || index > 3) throw new AppError(400, "请选择有效答案");
    if (state.answers[userId] !== undefined) return;
    state.answers[userId] = index;
    member.triviaAnswer = index;
    this.broadcast(room);
    if (room.players.every((player) => state.answers[player.id] !== undefined)) {
      this.revealTrivia(room);
    }
  }

  private revealTrivia(room: PartyRoom): void {
    const state = room.trivia;
    if (!state || state.phase !== "question") return;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    const question = state.questions[state.round - 1];
    if (!question) return;
    state.phase = "reveal";
    state.revealedIndex = question.answer;
    for (const player of room.players) {
      if (state.answers[player.id] === question.answer) {
        state.scores[player.id] = (state.scores[player.id] ?? 0) + 100;
      }
    }
    room.phaseLabel = "公布答案";
    this.system(room, `正确答案：${question.options[question.answer]}`);
    this.schedule(room, 4_000, () => this.nextTriviaQuestion(room));
    this.broadcast(room);
  }

  private nextTriviaQuestion(room: PartyRoom): void {
    const state = room.trivia;
    if (!state) return;
    if (state.round >= state.totalRounds) {
      this.finishTrivia(room);
      return;
    }
    state.round += 1;
    this.startTriviaQuestion(room);
  }

  private finishTrivia(room: PartyRoom): void {
    const state = room.trivia;
    if (!state) return;
    state.phase = "ended";
    let winnerId: string | null = null;
    let best = -1;
    for (const [playerId, score] of Object.entries(state.scores)) {
      if (score > best) {
        best = score;
        winnerId = playerId;
      }
    }
    state.winnerId = winnerId;
    const winner = winnerId ? this.memberOf(room, winnerId) : null;
    this.system(room, winner ? `${winner.name} 拿下知识问答第一名！` : "知识问答结束");
    this.finishRoom(room, winner ? `${winner.name} 赢得知识问答` : "知识问答结束", true);
  }

  // ---------- 宾果 ----------

  private startBingo(room: PartyRoom): void {
    for (const player of room.players) {
      player.bingoCard = createBingoCard();
      player.bingoMarked = [0];
    }
    room.bingo = {
      phase: "playing",
      called: [],
      last: null,
      winnerId: null,
    };
    room.phase = "playing";
    room.phaseLabel = "宾果 · 等叫号";
    this.system(room, "宾果开始！听到自己的号码就点一下，先连成一条线获胜。");
    this.schedule(room, 2_500, () => this.drawBingo(room));
    this.broadcast(room);
  }

  private drawBingo(room: PartyRoom): void {
    const state = room.bingo;
    if (!state || state.phase !== "playing") return;
    const calledSet = new Set(state.called);
    const remaining = Array.from({ length: 75 }, (_, index) => index + 1).filter(
      (number) => !calledSet.has(number),
    );
    if (!remaining.length) {
      this.finishBingo(room, null);
      return;
    }
    const number = remaining[Math.floor(Math.random() * remaining.length)];
    state.called.push(number);
    state.last = number;
    this.system(room, `叫号：${number}`);
    this.schedule(room, 3_800, () => this.drawBingo(room));
    this.broadcast(room);
  }

  private markBingo(userId: string, roomId: string, number: number): void {
    const room = this.requireRoom(roomId);
    const member = this.requireMember(room, userId);
    const state = room.bingo;
    if (!state || state.phase !== "playing") throw new AppError(409, "本局已经结束");
    if (!Number.isInteger(number) || !state.called.includes(number)) {
      throw new AppError(400, "这个号码还没有被叫到");
    }
    if (!member.bingoCard.some((row) => row.includes(number))) {
      throw new AppError(409, "你的宾果卡上没有这个号码");
    }
    if (member.bingoMarked.includes(number)) return;
    member.bingoMarked.push(number);
    const line = bingoLines(member.bingoCard, member.bingoMarked);
    if (line.length) {
      this.finishBingo(room, member);
      return;
    }
    this.broadcast(room);
  }

  private finishBingo(room: PartyRoom, winner: PartyMember | null): void {
    const state = room.bingo;
    if (!state) return;
    state.phase = "ended";
    state.winnerId = winner?.id ?? null;
    if (winner) {
      this.system(room, `${winner.name} 连成宾果线，获胜！`);
      this.finishRoom(room, `${winner.name} 宾果获胜`, true);
      return;
    }
    this.system(room, "所有号码都叫完了，本局无人宾果。");
    this.finishRoom(room, "宾果结束", true);
  }

  // ---------- 海战 ----------

  private startBattleship(room: PartyRoom): void {
    const ships: Record<string, BattleshipShip[]> = {};
    for (const player of room.players) ships[player.id] = createBattleshipFleet();
    const starter = room.players[randomInt(room.players.length)];
    room.battleship = {
      phase: "battle",
      currentTurnId: starter.id,
      winnerId: null,
      ships,
      shots: [],
      lastShot: null,
    };
    room.phase = "battle";
    room.phaseLabel = `海战 · 轮到 ${starter.name}`;
    this.system(room, "海战开始！点击对手海域开火，先击沉对方全部战舰获胜。");
    this.broadcast(room);
  }

  private fireBattleship(userId: string, roomId: string, row: number, col: number): void {
    const room = this.requireRoom(roomId);
    this.requireMember(room, userId);
    const state = room.battleship;
    if (!state || state.phase !== "battle") throw new AppError(409, "本局已经结束");
    if (state.currentTurnId !== userId) throw new AppError(409, "还没轮到你开火");
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0 || row >= 10 || col >= 10) {
      throw new AppError(400, "落点不在棋盘内");
    }
    const target = room.players.find((player) => player.id !== userId);
    const opponent = target ?? room.players[0];
    if (state.shots.some((shot) => shot.by === userId && shot.row === row && shot.col === col)) {
      throw new AppError(409, "这个位置已经打过了");
    }
    const targetShips = state.ships[opponent.id] ?? [];
    const hit = targetShips.some((ship) =>
      ship.cells.some((cell) => cell.row === row && cell.col === col),
    );
    state.shots.push({ by: userId, target: opponent.id, row, col, hit });
    state.lastShot = { by: userId, row, col, hit };
    this.system(room, `${this.memberOf(room, userId)?.name ?? "玩家"} ${hit ? "命中" : "未命中"} ${String.fromCharCode(65 + col)}${row + 1}`);
    const hitKeys = new Set(
      state.shots
        .filter((shot) => shot.by === userId && shot.target === opponent.id && shot.hit)
        .map((shot) => battleshipCellKey(shot.row, shot.col)),
    );
    const allSunk = targetShips.length > 0 && targetShips.every((ship) =>
      ship.cells.every((cell) => hitKeys.has(battleshipCellKey(cell.row, cell.col))),
    );
    if (allSunk) {
      state.phase = "ended";
      state.winnerId = userId;
      const winner = this.memberOf(room, userId);
      this.system(room, `${winner?.name ?? "玩家"} 击沉全部战舰，获胜！`);
      this.finishRoom(room, `${winner?.name ?? "玩家"} 赢得海战`, true);
      return;
    }
    state.currentTurnId = opponent.id;
    room.phaseLabel = `海战 · 轮到 ${opponent.name}`;
    this.broadcast(room);
  }

  // ---------- 狼人杀 ----------

  private startWerewolf(room: PartyRoom): void {
    const count = room.players.length;
    const roles: WerewolfRole[] = ["wolf", "wolf", "seer"];
    while (roles.length < count) roles.push("villager");
    const shuffled = shuffle(roles);
    room.players.forEach((player, index) => {
      player.role = shuffled[index];
      player.alive = true;
      player.actionTarget = null;
      player.voteTarget = null;
      player.seerResult = null;
    });
    room.werewolf = {
      phase: "night",
      day: 1,
      deaths: [],
      winner: null,
    };
    room.round = 1;
    room.phase = "night";
    room.phaseLabel = "第 1 天 · 天黑请闭眼";
    room.phaseEndsAt = Date.now() + WOLF_NIGHT_MS;
    this.schedule(room, WOLF_NIGHT_MS, () => this.resolveNight(room));
    this.system(room, "游戏开始。你的身份已经私发，夜晚请行动。");
    this.broadcast(room);
  }

  private startWerewolfDay(room: PartyRoom): void {
    if (!room.werewolf) return;
    room.werewolf.phase = "day";
    room.phase = "day";
    room.phaseLabel = `第 ${room.werewolf.day} 天 · 白天讨论`;
    room.phaseEndsAt = Date.now() + WOLF_DAY_MS;
    for (const player of room.players) {
      player.actionTarget = null;
      player.voteTarget = null;
    }
    this.schedule(room, WOLF_DAY_MS, () => this.startWerewolfVote(room));
    this.broadcast(room);
  }

  private startWerewolfVote(room: PartyRoom): void {
    if (!room.werewolf) return;
    room.werewolf.phase = "vote";
    room.phase = "vote";
    room.phaseLabel = `第 ${room.werewolf.day} 天 · 投票放逐`;
    room.phaseEndsAt = Date.now() + WOLF_VOTE_MS;
    for (const player of room.players) player.voteTarget = null;
    this.schedule(room, WOLF_VOTE_MS, () => this.resolveVote(room));
    this.broadcast(room);
  }

  private resolveNight(room: PartyRoom): void {
    if (!room.werewolf || room.werewolf.phase !== "night") return;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    const wolves = room.players.filter((player) => player.alive && player.role === "wolf");
    const targets = wolves
      .map((player) => player.actionTarget)
      .filter((id): id is string => Boolean(id));
    const counts = new Map<string, number>();
    for (const id of targets) counts.set(id, (counts.get(id) ?? 0) + 1);
    let killedId: string | null = null;
    let best = 0;
    for (const [id, count] of counts) {
      if (count > best) {
        best = count;
        killedId = id;
      }
    }
    const seer = room.players.find((player) => player.alive && player.role === "seer");
    if (seer?.actionTarget) {
      const target = this.memberOf(room, seer.actionTarget);
      if (target?.role) {
        seer.seerResult = { targetId: target.id, role: target.role };
      }
    }
    if (killedId) {
      const victim = this.memberOf(room, killedId);
      if (victim?.alive) {
        victim.alive = false;
        room.werewolf.deaths.push({
          id: victim.id,
          name: victim.name,
          role: null,
          at: "night",
        });
        this.system(room, `天亮了。昨晚 ${victim.name} 出局。`);
      }
    } else {
      this.system(room, "天亮了。昨晚是平安夜。");
    }
    for (const player of room.players) player.actionTarget = null;
    if (this.checkWerewolfEnd(room)) return;
    room.werewolf.day += 1;
    this.startWerewolfDay(room);
  }

  private resolveVote(room: PartyRoom): void {
    if (!room.werewolf || room.werewolf.phase !== "vote") return;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    const counts = new Map<string, number>();
    for (const player of room.players) {
      if (!player.alive || !player.voteTarget) continue;
      counts.set(player.voteTarget, (counts.get(player.voteTarget) ?? 0) + 1);
    }
    let max = 0;
    let tied = false;
    let targetId: string | null = null;
    for (const count of counts.values()) max = Math.max(max, count);
    for (const [id, count] of counts) {
      if (count !== max) continue;
      if (targetId) tied = true;
      else targetId = id;
    }
    if (!tied && targetId) {
      const victim = this.memberOf(room, targetId);
      if (victim?.alive) {
        victim.alive = false;
        room.werewolf.deaths.push({
          id: victim.id,
          name: victim.name,
          role: victim.role,
          at: "vote",
        });
        this.system(
          room,
          `${victim.name} 被投票放逐，身份是${roleLabel(victim.role ?? "villager")}。`,
        );
      }
    } else {
      this.system(room, "投票平票，今天没有人被放逐。");
    }
    for (const player of room.players) player.voteTarget = null;
    if (this.checkWerewolfEnd(room)) return;
    this.startWerewolfNight(room);
  }

  private startWerewolfNight(room: PartyRoom): void {
    if (!room.werewolf) return;
    room.werewolf.phase = "night";
    room.phase = "night";
    room.phaseLabel = `第 ${room.werewolf.day + 1} 天 · 天黑请闭眼`;
    room.phaseEndsAt = Date.now() + WOLF_NIGHT_MS;
    for (const player of room.players) {
      player.actionTarget = null;
      player.voteTarget = null;
    }
    this.schedule(room, WOLF_NIGHT_MS, () => this.resolveNight(room));
    this.broadcast(room);
  }

  private checkWerewolfEnd(room: PartyRoom): boolean {
    if (!room.werewolf) return true;
    const wolves = room.players.filter((player) => player.alive && player.role === "wolf");
    const others = room.players.filter((player) => player.alive && player.role !== "wolf");
    if (wolves.length === 0) {
      room.werewolf.winner = "villagers";
      this.finishRoom(room, "村民阵营获胜", true);
      return true;
    }
    if (wolves.length >= others.length) {
      room.werewolf.winner = "wolves";
      this.finishRoom(room, "狼人阵营获胜", true);
      return true;
    }
    return false;
  }

  // ---------- 结束 / 视图 ----------

  private finishRoom(room: PartyRoom, winner: string, record: boolean): void {
    if (room.status === "finished") return;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    room.status = "finished";
    room.phase = "ended";
    room.phaseLabel = "本局结束";
    room.phaseEndsAt = null;
    room.winner = winner;
    room.endedAt = Date.now();
    for (const player of room.players) player.online = this.transport.isOnline(player.id);
    if (record) this.recordRoomResult(room);
    this.system(room, winner);
    this.broadcast(room);
  }

  private recordRoomResult(room: PartyRoom): void {
    if (!room.startedAt) return;
    const durationMs = Math.max(1000, (room.endedAt ?? Date.now()) - room.startedAt);
    for (const player of room.players) {
      let result: "win" | "loss" | "draw" | "complete" = "complete";
      let score = player.score;
      if (room.gameId === "werewolf") {
        const wolvesWin = room.werewolf?.winner === "wolves";
        const playerIsWolf = player.role === "wolf";
        result = wolvesWin === playerIsWolf ? "win" : "loss";
        score = result === "win" ? 3 : 0;
      } else if (room.gameId === "doudizhu") {
        const landlordWin = room.doudizhu?.winner === "landlord";
        const playerIsLandlord =
          room.doudizhu?.landlordId !== null &&
          room.doudizhu?.landlordId === player.id;
        result = landlordWin === playerIsLandlord ? "win" : "loss";
        score = result === "win" ? 3 : 0;
      } else if (room.gameId === "uno") {
        result = room.uno?.winnerId === player.id ? "win" : "loss";
        score = result === "win" ? 3 : 0;
      } else if (room.gameId === "undercover") {
        const undercoverWin = room.undercover?.winner === "undercover";
        const playerIsUndercover =
          room.undercover?.roles[player.id] === "undercover";
        result = undercoverWin === playerIsUndercover ? "win" : "loss";
        score = result === "win" ? 3 : 0;
      } else if (room.gameId === "trivia") {
        result = room.trivia?.winnerId === player.id ? "win" : "loss";
        score = room.trivia?.scores[player.id] ?? 0;
      } else if (room.gameId === "bingo") {
        result = room.bingo?.winnerId === player.id ? "win" : "loss";
        score = result === "win" ? 3 : 0;
      } else if (room.gameId === "battleship") {
        result = room.battleship?.winnerId === player.id ? "win" : "loss";
        score = result === "win" ? 3 : 0;
      }
      try {
        createMiniGameRecordCharged(
          this.db,
          player.id,
          {
            gameId: room.gameId as MiniGameId,
            variant: "classic",
            mode: "online",
            result,
            score,
            durationMs,
            detail: `${room.gameId === "drawguess" ? "你画我猜" : "狼人杀"} · ${score} 分`,
          },
        );
        // 成就判定：发币 / 系统消息失败不影响战绩（派对场景无余额广播）。
        try {
          const newlyUnlocked = evaluateMiniGameAchievements(
            this.db,
            player.id,
            room.gameId,
          );
          for (const achievement of newlyUnlocked) {
            grantCoinsSafe(this.db, null, player.id, "game_achievement", {
              amount: achievement.reward,
              ref: `achv:${achievement.id}`,
              detail: `成就「${achievement.label}」：${achievement.description}`,
            });
          }
        } catch (error) {
          console.warn("派对对局成就判定失败（不影响战绩）", error);
        }
      } catch (error) {
        console.error("写入派对游戏战绩失败", error);
      }
    }
  }

  private publicPlayer(room: PartyRoom, member: PartyMember): PartyRoomView["players"][number] {
    return {
      id: member.id,
      name: member.name,
      avatarColor: member.avatarColor,
      avatarUrl: member.avatarUrl,
      online: this.transport.isOnline(member.id),
      ready: member.ready,
      score: member.score,
      ...(room.gameId === "werewolf" ? { alive: member.alive } : {}),
    };
  }

  private view(room: PartyRoom, userId: string): PartyRoomView {
    const member = this.memberOf(room, userId);
    const draw = room.draw
      ? {
          drawerId: room.draw.drawerId,
          word: room.draw.drawerId === userId ? room.draw.word : null,
          wordMask: drawWordMask(room.draw.word),
          strokes: room.draw.strokes,
          guessedIds: room.draw.guessedIds,
          round: room.round,
          totalRounds: room.totalRounds,
          revealedWord:
            room.phase === "reveal" || room.status === "finished"
              ? room.draw.revealedWord
              : null,
        }
      : null;
    const werewolf = room.werewolf
      ? {
          phase: room.werewolf.phase,
          day: room.werewolf.day,
          aliveIds: room.players.filter((player) => player.alive).map((player) => player.id),
          deaths: room.werewolf.deaths,
          votes: Object.fromEntries(
            room.players
              .filter((player) => player.voteTarget)
              .map((player) => [player.voteTarget!, 1]),
          ) as Record<string, number>,
          winner: room.werewolf.winner,
        }
      : null;
    const self: PartyRoomView["self"] = {};
    if (member) {
      if (room.gameId === "drawguess" && room.draw) {
        self.isDrawer = room.draw.drawerId === member.id;
        self.drawWord = self.isDrawer ? room.draw.word : null;
        self.guessed = room.draw.guessedIds.includes(member.id);
      }
      if (room.gameId === "werewolf" && member.role) {
        self.role = member.role;
        self.teammates =
          member.role === "wolf"
            ? room.players
                .filter((player) => player.id !== member.id && player.role === "wolf")
                .map((player) => player.id)
            : [];
        self.actionTarget = member.actionTarget;
        self.voteTargetId = member.voteTarget;
        self.seerResult = member.seerResult;
      }
    }
    // 投票计数按当前票数重新聚合，避免用 1 当票数。
    if (werewolf) {
      const counts: Record<string, number> = {};
      for (const player of room.players) {
        if (!player.voteTarget) continue;
        counts[player.voteTarget] = (counts[player.voteTarget] ?? 0) + 1;
      }
      werewolf.votes = counts;
    }
    const uno = room.uno
      ? {
          phase: room.uno.phase,
          currentColor: room.uno.currentColor,
          topCard: room.uno.discard[room.uno.discard.length - 1] ?? null,
          deckCount: room.uno.deck.length,
          discardCount: room.uno.discard.length,
          currentTurnId: room.uno.currentTurnId,
          direction: room.uno.direction,
          handCounts: Object.fromEntries(
            room.players.map((player) => [player.id, player.unoHand.length]),
          ),
          winnerId: room.uno.winnerId,
          lastAction: room.uno.lastAction,
          revealedHands:
            room.uno.phase === "ended" ? room.uno.revealedHands : null,
        }
      : null;
    const battleship = room.battleship
      ? {
          phase: room.battleship.phase,
          currentTurnId: room.battleship.currentTurnId,
          winnerId: room.battleship.winnerId,
          myShots:
            member
              ? room.battleship.shots
                  .filter((shot) => shot.by === member.id)
                  .map(({ row, col, hit }) => ({ row, col, hit }))
              : [],
          incomingShots:
            member
              ? room.battleship.shots
                  .filter((shot) => shot.target === member.id)
                  .map(({ row, col, hit }) => ({ row, col, hit }))
              : [],
          myShips: member ? room.battleship.ships[member.id] ?? [] : [],
          revealedShips:
            room.battleship.phase === "ended" ? room.battleship.ships : null,
          lastShot: room.battleship.lastShot,
        }
      : null;
    const bingo = room.bingo
      ? {
          phase: room.bingo.phase,
          called: room.bingo.called,
          last: room.bingo.last,
          winnerId: room.bingo.winnerId,
          marks: Object.fromEntries(
            room.players.map((player) => [player.id, player.bingoMarked]),
          ),
        }
      : null;
    const trivia = room.trivia
      ? {
          phase: room.trivia.phase,
          round: room.trivia.round,
          totalRounds: room.trivia.totalRounds,
          question: (() => {
            const question = room.trivia.questions[room.trivia.round - 1];
            if (!question) return null;
            return {
              id: question.id,
              question: question.question,
              options: question.options,
            };
          })(),
          answeredIds: Object.keys(room.trivia.answers),
          revealedIndex:
            room.trivia.phase === "reveal" || room.trivia.phase === "ended"
              ? room.trivia.revealedIndex
              : null,
          scores: room.trivia.scores,
          winnerId: room.trivia.winnerId,
        }
      : null;
    const undercover = room.undercover
      ? {
          phase: room.undercover.phase,
          round: room.undercover.round,
          aliveIds: room.undercover.aliveIds,
          eliminated: room.undercover.eliminated,
          winner: room.undercover.winner,
          votes: room.undercover.votes,
          revealed:
            room.undercover.phase === "ended" ? room.undercover.revealed : null,
        }
      : null;
    const doudizhu = room.doudizhu
      ? {
          phase: room.doudizhu.phase,
          landlordId: room.doudizhu.landlordId,
          currentTurnId: room.doudizhu.currentTurnId,
          lastPlay: room.doudizhu.lastPlay,
          passCount: room.doudizhu.passCount,
          bottomCards:
            room.doudizhu.phase === "bidding" ? null : room.doudizhu.bottomCards,
          handCounts: Object.fromEntries(
            room.players.map((player) => [player.id, player.hand.length]),
          ),
          bidPasses: room.doudizhu.bidCount,
          winner: room.doudizhu.winner,
          revealedHands:
            room.doudizhu.phase === "ended"
              ? room.doudizhu.revealedHands
              : null,
        }
      : null;
    if (member && room.gameId === "doudizhu") {
      self.hand = member.hand;
      self.bid = member.bid;
    }
    if (member && room.gameId === "uno") {
      self.unoHand = member.unoHand;
    }
    if (member && room.gameId === "undercover") {
      self.undercoverRole = member.undercoverRole ?? undefined;
      self.undercoverWord = member.undercoverWord ?? undefined;
    }
    if (member && room.gameId === "trivia") {
      self.triviaAnswer = member.triviaAnswer;
    }
    if (member && room.gameId === "bingo") {
      self.bingoCard = member.bingoCard;
    }
    return {
      id: room.id,
      code: room.code,
      gameId: room.gameId,
      hostId: room.hostId,
      status: room.status,
      players: room.players.map((player) => this.publicPlayer(room, player)),
      minPlayers: room.minPlayers,
      maxPlayers: room.maxPlayers,
      phase: room.phase,
      phaseLabel: room.phaseLabel,
      phaseEndsAt: room.phaseEndsAt,
      round: room.round,
      totalRounds: room.totalRounds,
      chat: room.chat,
      draw,
      werewolf,
      doudizhu,
      uno,
      undercover,
      trivia,
      bingo,
      battleship,
      self,
      winner: room.winner,
      revision: (room.revision += 1),
    };
  }

  private sendRoom(room: PartyRoom, userId: string): void {
    const member = this.memberOf(room, userId);
    if (!member) return;
    this.transport.sendToUser(userId, {
      type: "game:party-room",
      room: this.view(room, userId),
    });
  }

  private broadcast(room: PartyRoom): void {
    room.revision += 1;
    for (const player of room.players) {
      this.transport.sendToUser(player.id, {
        type: "game:party-room",
        room: this.view(room, player.id),
      });
    }
  }

  private schedule(room: PartyRoom, ms: number, callback: () => void): void {
    if (room.timer) clearTimeout(room.timer);
    room.phaseEndsAt = Date.now() + ms;
    room.timer = setTimeout(() => {
      room.timer = null;
      callback();
    }, ms);
    room.timer.unref?.();
  }

  private system(room: PartyRoom, text: string): void {
    this.pushChat(room, "system", text);
  }

  private pushChat(
    room: PartyRoom,
    kind: PartyChatMessage["kind"],
    text: string,
    member?: PartyMember,
  ): void {
    room.chat.push({
      id: `pc_${randomUUID().slice(0, 8)}`,
      kind,
      ...(member ? { userId: member.id, name: member.name } : {}),
      text,
      at: Date.now(),
    });
    if (room.chat.length > MAX_CHAT) {
      room.chat.splice(0, room.chat.length - MAX_CHAT);
    }
  }

  private makeMember(userId: string): PartyMember | null {
    const user = getUserById(this.db, userId);
    if (!user) return null;
    return {
      id: user.id,
      name: user.name,
      avatarColor: user.avatarColor,
      avatarUrl: user.avatarUrl,
      ready: false,
      online: this.transport.isOnline(user.id),
      score: 0,
      alive: true,
      role: null,
      actionTarget: null,
      voteTarget: null,
      guessed: false,
      seerResult: null,
      hand: [],
      bid: null,
      unoHand: [],
      undercoverRole: null,
      undercoverWord: null,
      triviaAnswer: null,
      bingoCard: [],
      bingoMarked: [],
    };
  }

  private code(): string {
    let code = partyCode();
    while ([...this.rooms.values()].some((room) => room.code === code)) {
      code = partyCode();
    }
    return code;
  }

  private requireRoom(roomId: string): PartyRoom {
    const room = this.rooms.get(roomId);
    if (!room) throw new AppError(404, "房间不存在或已结束");
    return room;
  }

  private requireMember(room: PartyRoom, userId: string): PartyMember {
    const member = this.memberOf(room, userId);
    if (!member) throw new AppError(403, "你不在这个房间里");
    return member;
  }

  private memberOf(room: PartyRoom, userId: string): PartyMember | null {
    return room.players.find((player) => player.id === userId) ?? null;
  }

  private activeRoomOf(userId: string): PartyRoom | null {
    for (const room of this.rooms.values()) {
      if (room.players.some((player) => player.id === userId)) return room;
    }
    return null;
  }

  private cleanupRoom(room: PartyRoom): void {
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    this.rooms.delete(room.id);
  }

  private sweep(): void {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      if (room.status === "playing") continue;
      const ttl = room.status === "waiting" ? WAITING_TTL : FINISHED_TTL;
      const at = room.status === "waiting" ? room.createdAt : room.endedAt ?? room.createdAt;
      if (now - at > ttl) this.cleanupRoom(room);
    }
  }
}
