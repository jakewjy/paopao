import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { verifyTokenDetails } from "./auth.ts";
import {
  areReadReceiptsVisible,
  createCallMessage,
  createMessage,
  filterMomentLikesForViewer,
  getConversation,
  getMemberIds,
  getMomentBroadcastSnapshot,
  getPeer,
  getUserById,
  getUserDisabled,
  getUserSessionEpoch,
  isUserSessionActive,
  hasBlocked,
  isMember,
  listAdminIds,
  listConversationPushMembers,
  listMomentViewerIds,
  listPeerIds,
  markRead,
  quickReplyReferenceForMessage,
} from "./db.ts";
import type { DB } from "./db.ts";
import { grantCoinsSafe } from "./coins.ts";
import type { CoinUpdatedEvent } from "../../shared/coins.ts";
import type { CallRecordStatus } from "../../shared/callRecords.ts";
import type { PollState } from "../../shared/polls.ts";
import type { LoveEventKind } from "../../shared/love.ts";
import { AppError } from "./errors.ts";
import { AnonymousChatService } from "./anonymousChat.ts";
import { MiniGameService } from "./miniGames.ts";
import { PartyGameService } from "./partyGames.ts";
import {
  notifyCallPush,
  notifyMessagePush,
  notifyMissedCallPush,
  userHasPushSubscription,
} from "./push.ts";
import { createAutoReplyEngine, type AutoReplyEngine, type CompleteForUser } from "./ai/service.ts";
import { AI_ASSISTANT_USER_ID } from "../../shared/aiUser.ts";
import { parsePokeMessageContent } from "../../shared/pokes.ts";
import {
  createAiUserEngine,
  type AiUserEngine,
  type AiUserLocalReplyRequest,
  type AiUserLocalReplyResult,
} from "./ai/userEngine.ts";
import type {
  Announcement,
  CallType,
  CoupleState,
  MediaTranscript,
  Message,
  Moment,
  MomentComment,
  User,
} from "./types.ts";

type Socket = WebSocket & {
  userId?: string;
  /** 这条连接属于哪次登录（user_sessions.id）；下线某台设备时按它精确断开。 */
  sessionId?: string;
  isAlive?: boolean;
  /** 页面隐藏超过 3 分钟后由客户端上报；多端时只要有一端活跃就不算离开。 */
  away?: boolean;
};

type Call = {
  id: string;
  from: string;
  to: string;
  conversationId: string;
  callType: CallType;
  status: "ringing" | "accepted";
  createdAt: number;
  /** 发起时对方是否离线；离线来电保留更久（默认 90s），超时要补一条未接来电推送。 */
  offline: boolean;
  /**
   * 主叫声明支持「提前协商」（方案 B）：为 true 时被叫可以在响铃阶段就先建
   * PeerConnection、提前回 answer；旧客户端不带这个声明，被叫走旧的接听后再协商。
   */
  callerEarly: boolean;
  /** 响铃截止时间（epoch ms）；到时还没接就按超时处理。 */
  expiresAt: number;
  /** 离线来电被补送到被叫设备的时间；有值说明被叫确实收到过 call:incoming。 */
  deliveredAt?: number;
  /** 对方点接听的时间；用来算通话时长。 */
  startedAt?: number;
  /** 当前正在共享屏幕的一方；1:1 通话同一时间只允许一个人共享。 */
  screenSharer?: string;
};

/** 群通话：房间常驻，成员 accept 后加入，leave 后退出。 */
type GroupCall = {
  id: string;
  conversationId: string;
  from: string;
  callType: CallType;
  createdAt: number;
  /** 第一个“发起人以外”的成员加入的时间；群通话时长从这里算。 */
  connectedAt?: number;
  /** 当前在房间里的成员：userId -> 加入时间。 */
  joined: Map<string, number>;
  /** 已经响铃但还没接的成员。 */
  invited: Set<string>;
  /** 历史同时在线峰值（含发起人），用于通话记录。 */
  peakParticipants: number;
  /** 是否有发起人以外的成员加入过。 */
  hadGuests: boolean;
  /** 当前正在共享屏幕的成员；群通话里同一时间只允许一个人共享。 */
  screenSharer?: string;
};

const GROUP_CALL_LIMIT = 8;

/** 响铃超时从环境变量读取：每次 invite/sweep 时即时读，测试会设成很小的值。 */
function envRingTimeout(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 1:1 响铃时长：离线来电留得更久（默认 90s），在线被叫仍是 60s。 */
function callRingTimeoutMs(offline: boolean): number {
  return offline
    ? envRingTimeout("CALL_OFFLINE_RING_TIMEOUT_MS", 90_000)
    : envRingTimeout("CALL_RING_TIMEOUT_MS", 60_000);
}

/** 群通话响铃时长：一直没人接时保留 60s 再记为未接。 */
function groupCallRingTimeoutMs(): number {
  return envRingTimeout("GCALL_RING_TIMEOUT_MS", 60_000);
}

/**
 * 方案 D：客户端可以预生成 callId 随 `call:invite` 一起发来，省掉
 * 「等 call:ringing 才发 offer」的一个 WS RTT。格式固定成 call_<uuid>，
 * 避免客户端用奇怪 id 和群通话（gcall_）等命名混在一起。
 */
const CLIENT_CALL_ID_PATTERN =
  /^call_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 采用客户端自带的 callId（格式合法且内存里没被占用）；否则回退服务端生成。
 * 冲突时绝不覆盖已有通话：旧客户端/异常客户端最多退化成多等一个 RTT。
 */
function pickCallId(
  requested: unknown,
  calls: Map<string, Call>,
): string {
  const candidate = typeof requested === "string" ? requested.trim() : "";
  if (CLIENT_CALL_ID_PATTERN.test(candidate) && !calls.has(candidate)) {
    return candidate;
  }
  return `call_${randomUUID()}`;
}

/** 计时打点（bench 用）：CALL_DEBUG_TIMING=1 才输出，默认关闭且不改变协议。 */
function callTiming(label: string, detail: Record<string, unknown>): void {
  if (process.env.CALL_DEBUG_TIMING !== "1") return;
  try {
    console.log(`[call-timing] ${label}`, JSON.stringify({ at: Date.now(), ...detail }));
  } catch {
    // 日志失败不影响通话主流程
  }
}

/** 服务端推给客户端的事件；type 的取值见下方各 broadcast 方法。 */
type Outgoing = {
  /** 例：message:new / couple:updated / relationship-modes:updated / mood:updated / love:updated… */
  type: string;
  [key: string]: unknown;
};

/**
 * 一次「浏览器本地小模型推理」派发的等待状态。
 * 用户可能同时开着多个标签 / 多台设备：请求会推给所有在线连接，
 * 第一个成功回复生效；只有全部连接都明确报 error 时才立刻按失败处理。
 */
type LocalReplyWaiter = {
  userId: string;
  resolve: (result: AiUserLocalReplyResult) => void;
  timer: NodeJS.Timeout;
  /** 这次推给了几个在线连接。 */
  pushed: number;
  /** 已经明确回 error 的连接数。 */
  errored: number;
};

function safeSend(ws: WebSocket, payload: Outgoing): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function userOf(db: DB, id: string): User {
  const user = getUserById(db, id);
  if (!user) throw new AppError(404, "用户不存在");
  return user;
}

export class Realtime {
  private readonly wss = new WebSocketServer({
    noServer: true,
    // 2026-11-30 加固：单条 WS 消息上限 1MB（默认 100MB）。正常业务（在线状态/
    // 输入中/游戏落子/通话信令）都是几十字节级 JSON；超过直接断开，防内存放大。
    maxPayload: 1024 * 1024,
  });
  private readonly sockets = new Map<string, Set<Socket>>();
  private readonly calls = new Map<string, Call>();
  private readonly groupCalls = new Map<string, GroupCall>();
  private heartbeat: NodeJS.Timeout | null = null;
  private sweeper: NodeJS.Timeout | null = null;
  /** 自动挑事的定时检查（默认 2 分钟一次；有「会话空闲 + 频率上限」双重限制）。 */
  private provokeTimer: NodeJS.Timeout | null = null;
  /**
   * 已接通通话的「断线宽限」定时器：手机切后台、锁屏、Wi-Fi/流量切换会让
   * WebSocket 瞬断几百毫秒到几秒，立即挂断会表现成「通话总是中断」。
   * 断线后先等 CALL_DISCONNECT_GRACE_MS（默认 10s），期间重连就继续通话。
   */
  private readonly disconnectTimers = new Map<string, NodeJS.Timeout>();

  private readonly db: DB;
  /** 小程序的联机房间与匹配队列；和通话一样只存在内存里。 */
  readonly miniGames: MiniGameService;
  /** 多人派对房间：你画我猜 / 狼人杀。 */
  readonly partyGames: PartyGameService;
  /** 匿名聊天：纯内存匹配/转发，不碰数据库。 */
  readonly anonymousChats = new AnonymousChatService((userId, payload) =>
    this.sendToUser(userId, payload),
  );
  /** AI 自动回复：在线状态由本类提供，生成的消息也走本类的广播。 */
  readonly aiAutoReply: AutoReplyEngine;
  /** 「泡泡 AI 助手」用户：用户发消息给它时按额度 / 命令 / 闲聊回复。 */
  readonly aiUserEngine: AiUserEngine;
  /** 等浏览器本地小模型回复的请求：requestId -> pending。 */
  private readonly localReplyWaiters = new Map<string, LocalReplyWaiter>();

  /**
   * `aiUserOptions.completeForUser` 只给测试用：注入假模型，避免单元测试真实请求 LLM；
   * 生产路径不传，走默认的「用户自带 key / 平台 key」。
   */
  constructor(
    db: DB,
    aiUserOptions: { completeForUser?: CompleteForUser } = {},
  ) {
    this.db = db;
    this.miniGames = new MiniGameService(db, {
      sendToUser: (userId, payload) => this.sendToUser(userId, payload),
      broadcastAll: (payload) => this.broadcastAll(payload),
      isOnline: (userId) => this.isOnline(userId),
    });
    this.partyGames = new PartyGameService(db, {
      sendToUser: (userId, payload) => this.sendToUser(userId, payload),
      isOnline: (userId) => this.isOnline(userId),
    });
    this.aiAutoReply = createAutoReplyEngine(db, {
      isOnline: (userId) => this.isOnline(userId),
      isAway: (userId) => this.isAway(userId),
      send: (message) => this.broadcastMessage(message),
      log: (line) => console.log(`[ai] ${line}`),
    });
    this.aiUserEngine = createAiUserEngine(db, {
      isOnline: (userId) => this.isOnline(userId),
      send: (message) => this.broadcastMessage(message),
      // 和普通用户打字共用同一个 typing 事件格式，客户端按 userId 区分是谁在输入。
      typing: (conversationId, isTyping) =>
        this.broadcastToConversation(conversationId, {
          type: "typing",
          conversationId,
          userId: AI_ASSISTANT_USER_ID,
          isTyping,
        }),
      log: (line) => console.log(`[ai-user] ${line}`),
      completeForUser: aiUserOptions.completeForUser,
      // 本地小模型：把提示词推给该用户的在线浏览器，由浏览器直连本机服务推理后回传。
      requestLocalReply: (userId, payload) => this.requestLocalReply(userId, payload),
    });
  }

  attach(server: Server): void {
    server.on("upgrade", (req, socket, head) => this.handleUpgrade(req, socket, head));
    this.wss.on("connection", (ws: Socket) => this.handleConnection(ws));
    this.heartbeat = setInterval(() => {
      for (const set of this.sockets.values()) {
        for (const ws of set) {
          if (!ws.isAlive) {
            ws.terminate();
            continue;
          }
          ws.isAlive = false;
          try {
            ws.ping();
          } catch {
            ws.terminate();
          }
        }
      }
    }, 30_000);
    this.sweeper = setInterval(() => this.sweepCalls(), 5_000);
    this.provokeTimer = setInterval(
      () => this.aiAutoReply.tick(),
      Number(process.env.AI_PROVOKE_TICK_MS ?? 120_000),
    );
  }

  close(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.sweeper) clearInterval(this.sweeper);
    if (this.provokeTimer) clearInterval(this.provokeTimer);
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.disconnectTimers.clear();
    // 关闭服务时把还在等本地模型回复的请求按失败收尾，避免引擎一直挂着。
    for (const [requestId, waiter] of [...this.localReplyWaiters]) {
      this.localReplyWaiters.delete(requestId);
      clearTimeout(waiter.timer);
      waiter.resolve(null);
    }
    this.miniGames.close();
    this.partyGames.close();
    this.anonymousChats.close();
    for (const set of this.sockets.values()) {
      for (const ws of set) ws.close();
    }
    this.wss.close();
  }

  /** 广播给所有在线用户，用于小程序大厅人数这类全局事件。 */
  broadcastAll(payload: Outgoing): void {
    for (const set of this.sockets.values()) {
      for (const ws of set) safeSend(ws, payload);
    }
  }

  onlineUserIds(): string[] {
    return [...this.sockets.entries()]
      .filter(([, set]) => set.size > 0)
      .map(([id]) => id);
  }

  isOnline(userId: string): boolean {
    return (this.sockets.get(userId)?.size ?? 0) > 0;
  }

  /**
   * 本地小模型：把一次闲聊请求推给该用户的**所有在线设备**，等浏览器直连本地服务推理。
   *
   * - 没有在线连接 → 立刻返回 null（引擎会走回落 / 固定提示，不干等超时）；
   * - 任意设备回成功 → 立刻 resolve 结果，requestId 随即作废（多设备不会重复落消息）；
   * - 所有被推送的连接都回 error（如「本机没配本地模型」）→ 立刻 resolve null，不干等；
   * - 部分回 error、其余没回 → 继续等，最长 AI_USER_LOCAL_TIMEOUT_MS（引擎传入）。
   */
  requestLocalReply(
    userId: string,
    payload: AiUserLocalReplyRequest,
  ): Promise<AiUserLocalReplyResult> {
    const pushed = this.sockets.get(userId)?.size ?? 0;
    if (pushed === 0) return Promise.resolve(null);
    const timeoutMs = Math.max(1, Number(payload.timeoutMs) || 25_000);
    const requestId = `local_${randomUUID()}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const waiter = this.localReplyWaiters.get(requestId);
        if (waiter?.timer === timer) this.localReplyWaiters.delete(requestId);
        resolve(null);
      }, timeoutMs);
      // 单测进程不会被这个定时器挂住。
      timer.unref?.();
      this.localReplyWaiters.set(requestId, {
        userId,
        resolve,
        timer,
        pushed,
        errored: 0,
      });
      this.sendToUser(userId, {
        type: "ai-user:local-request",
        requestId,
        conversationId: payload.conversationId,
        messages: payload.messages,
        maxTokens: payload.maxTokens,
        temperature: payload.temperature,
        timeoutMs,
      });
    });
  }

  /**
   * 浏览器用 POST /api/ai/user/local-reply 回传结果。
   * text = null 表示该设备明确报错（没配置 / 本地服务失败），等其它设备或超时。
   * 返回 not-found（已处理 / 过期）或 not-owner（不是自己的请求）由路由映射成 409 / 404。
   */
  resolveLocalReply(
    userId: string,
    requestId: string,
    text: string | null,
  ): "ok" | "not-found" | "not-owner" {
    const waiter = this.localReplyWaiters.get(requestId);
    if (!waiter) return "not-found";
    if (waiter.userId !== userId) return "not-owner";
    if (text == null) {
      waiter.errored += 1;
      // 所有被推送的连接都明确报错 → 立刻回落，不用干等超时。
      if (waiter.errored >= waiter.pushed) {
        this.localReplyWaiters.delete(requestId);
        clearTimeout(waiter.timer);
        waiter.resolve(null);
      }
      return "ok";
    }
    // 第一个成功回复生效；pending 删掉后其它设备的重复回复会走 409。
    this.localReplyWaiters.delete(requestId);
    clearTimeout(waiter.timer);
    waiter.resolve({ text });
    return "ok";
  }

  /**
   * 在线但所有设备都处于「离开」（页面隐藏超过 3 分钟）。
   * AI 自动回复的触发条件是「离开」：单纯在线但人不在屏幕前也应该能代回。
   */
  isAway(userId: string): boolean {
    const set = this.sockets.get(userId);
    if (!set || set.size === 0) return false;
    for (const ws of set) {
      if (!ws.away) return false;
    }
    return true;
  }

  sendToUser(userId: string, payload: Outgoing): void {
    const set = this.sockets.get(userId);
    if (!set) return;
    for (const ws of set) safeSend(ws, payload);
  }

  /**
   * 发给这个用户的其它设备（跳过刚发起操作的那条连接）。
   * 通话接通/拒接/挂断时用：另一台设备/另一个标签页还在响铃或还显示通话中，
   * 需要同步关掉，否则看起来像「挂断了电话还在接听」。
   */
  sendToUserExcept(userId: string, except: Socket, payload: Outgoing): void {
    const set = this.sockets.get(userId);
    if (!set) return;
    for (const ws of set) {
      if (ws !== except) safeSend(ws, payload);
    }
  }

  /** 返回当前用户的在线 socket 数量（跨设备计数）。 */
  getDeviceCount(userId: string): number {
    return this.sockets.get(userId)?.size ?? 0;
  }

  /**
   * 下线某台设备：只断开属于这次登录的连接，其它设备不受影响。
   * 不这样做的话，用户点了「下线」，那台设备的页面还会继续收消息 ——
   * 只是下一次重连才 401，体验和安全都不成立。
   */
  disconnectSession(userId: string, sessionIds: string[]): void {
    const set = this.sockets.get(userId);
    if (!set || !sessionIds.length) return;
    const targets = new Set(sessionIds);
    for (const ws of [...set]) {
      if (!ws.sessionId || !targets.has(ws.sessionId)) continue;
      try {
        ws.close(4001, "session revoked");
      } catch {
        ws.terminate();
      }
    }
  }

  /** 管理员重置密码后强制断开这个用户所有在线连接，旧 token 同时失效。 */
  disconnectUser(userId: string): void {
    const set = this.sockets.get(userId);
    if (!set) return;
    for (const ws of [...set]) {
      try {
        ws.close(4001, "session revoked");
      } catch {
        ws.terminate();
      }
    }
  }

  broadcastToUsers(userIds: string[], payload: Outgoing): void {
    for (const userId of new Set(userIds)) this.sendToUser(userId, payload);
  }

  broadcastToConversation(
    conversationId: string,
    payload: Outgoing,
    exceptUserId?: string,
  ): void {
    const members = getMemberIds(this.db, conversationId);
    for (const userId of members) {
      if (userId !== exceptUserId) this.sendToUser(userId, payload);
    }
  }

  broadcastMessage(message: Message): void {
    // Send to the sender too: their other devices need the message, and the
    // sending tab de-dupes by clientMsgId/id.
    this.broadcastToConversation(message.conversationId, {
      type: "message:new",
      message,
    });
    // AI 自动回复：只对「本人不在线」的收件人生效，内部自己判断开关与额度，
    // 生成的消息会再走一次本方法（用 AI 消息 id 集合阻断循环）。
    this.aiAutoReply.afterMessage(message);
    // 「泡泡 AI 助手」用户：发给 AI 账号的消息由它决定查询 / 闲聊 / 额度提示；
    // AI 自己发出的回复也会走到这里，引擎里对 AI sender 直接 return（防循环）。
    this.aiUserEngine.afterMessage(message);
    // 收件人离线 / 锁屏时的系统通知旁路：fire-and-forget，失败不影响上面的投递。
    this.pushMessageNotifications(message);
  }

  /**
   * 新消息的离线 Web Push 旁路：收件人不在线（或所有连接都 away）时发系统通知。
   *
   * 规则（CONTRACT §3.2）：
   * - system / call 类型不推（来电已有 notifyCallPush 专门推送）；
   * - 拍一拍只推给 `content.toUserId`（被拍的人）：群聊旁观者离线也不推，避免一次拍一拍打扰全群；
   * - 排除发送者本人、AI 账号、拉黑了发送者的成员（单向拉黑）；
   * - 在线且有至少一个连接活跃 → 页面内通知负责，不重复推；
   * - 免打扰且不是特别关心 → 不推。
   *
   * 本方法整体 try/catch：broadcastMessage 是消息投递的唯一入口（普通 / AI /
   * 礼物 / 投票都走这里），推送任何异常都只打日志，绝不影响消息本身。
   */
  private pushMessageNotifications(message: Message): void {
    try {
      if (message.type === "system" || message.type === "call") return;
      const conversation = getConversation(this.db, message.conversationId);
      if (!conversation) return;
      // 发送者账号不存在（已注销）时没有可展示的昵称，不推。
      const sender = getUserById(this.db, message.senderId);
      if (!sender) return;
      // 一次查齐成员设置（免打扰 / 特别关心 / AI / 拉黑方向），避免群消息 N+1。
      const members = listConversationPushMembers(
        this.db,
        message.conversationId,
        message.senderId,
      );
      const groupName =
        conversation.kind === "group"
          ? conversation.name?.trim() || "群聊"
          : undefined;
      // 拍一拍只打扰被拍的人：群聊里旁观者即使离线 / away 也不推系统通知；
      // 拍自己时 target 就是发送者，下面的 sender 跳过会把它自然排除。
      const pokeTarget =
        message.type === "poke"
          ? (parsePokeMessageContent(message.content)?.toUserId ?? "")
          : null;
      for (const member of members) {
        if (member.userId === message.senderId) continue;
        if (pokeTarget !== null && member.userId !== pokeTarget) continue;
        if (member.isAi || member.blockedSender) continue;
        // 页面开着且没离开：页面内通知已经能弹出来，不再推系统通知。
        if (this.isOnline(member.userId) && !this.isAway(member.userId)) continue;
        if (member.muted && !member.priority) continue;
        notifyMessagePush(this.db, {
          toUserId: member.userId,
          fromUser: sender,
          message,
          groupName,
          muted: member.muted,
          priority: member.priority,
        });
      }
    } catch (error) {
      console.error("[push] 组装消息推送失败：", error);
    }
  }

  /** 撤回后广播墓碑消息：所有成员（含发送者其它设备）同步替换原消息。 */
  broadcastRecall(message: Message): void {
    this.broadcastToConversation(message.conversationId, {
      type: "message:recalled",
      message,
    });
  }

  /**
   * 消息被编辑：所有人同步换成新正文。
   * 编辑用的是 OOXML 之外最朴素的做法——直接替换，历史留在服务端按需查。
   */
  broadcastMessageUpdated(message: Message): void {
    this.broadcastToConversation(message.conversationId, {
      type: "message:updated",
      message,
    });
  }

  /** 表情回应变了：把这条消息的最新聚合整个推过去，客户端直接替换。 */
  broadcastReaction(message: Message, actorId: string, action: "add" | "remove"): void {
    this.broadcastToConversation(message.conversationId, {
      type: "message:reaction",
      conversationId: message.conversationId,
      messageId: message.id,
      reactions: message.reactions ?? [],
      actorId,
      action,
    });
  }

  /** 投票/结束投票后推最新投票状态。 */
  broadcastPoll(conversationId: string, messageId: string, poll: PollState): void {
    this.broadcastToConversation(conversationId, {
      type: "poll:updated",
      conversationId,
      messageId,
      poll,
    });
  }

  /** 定时消息：只推给作者自己的其它标签页/设备。 */
  broadcastScheduledUpdated(userId: string, conversationId: string): void {
    this.sendToUser(userId, {
      type: "scheduled:updated",
      conversationId,
    });
  }

  broadcastRead(
    conversationId: string,
    userId: string,
    seq: number,
  ): void {
    const event = {
      type: "conversation:read",
      conversationId,
      userId,
      seq,
      readAt: Date.now(),
    };
    // 对方的已读回执只在这段关系开启回执时才是「契约允许看见」的；
    // 关掉回执 / 普通单聊 / 群聊时，只同步自己的其它设备，不再广播给对方。
    if (areReadReceiptsVisible(this.db, conversationId, userId)) {
      this.broadcastToConversation(conversationId, event);
    } else {
      this.sendToUser(userId, event);
    }
  }

  /** 语音转文字结果：会话里的每个人都该马上看到同一份文字。 */
  broadcastTranscript(
    conversationId: string,
    transcript: MediaTranscript,
  ): void {
    this.broadcastToConversation(conversationId, {
      type: "message:transcript",
      conversationId,
      transcript,
    });
  }

  /**
   * 关系状态变化。事件名保留旧的 couple:updated（旧客户端兼容），
   * payload 里的 couple 是 RelationshipState，可能带 mode；解绑时是 { active: false, mode }。
   */
  broadcastCouple(userIds: string[], couple: CoupleState): void {
    this.broadcastToUsers(userIds, { type: "couple:updated", couple });
  }

  /**
   * 关系档案变化（新增 / 删除 / 被承接）：推给本人 + 对方，客户端收到后重新拉
   * bootstrap 拿到最新 archives（档案没有增量接口，bootstrap 是唯一数据源）。
   */
  broadcastRelationshipArchivesUpdated(userIds: string[]): void {
    this.broadcastToUsers(userIds, { type: "relationship-archives:updated" });
  }

  /**
   * 恋爱空间事件：只推给这一对情侣的两个账号（恋爱空间页打开时刷新 + toast）。
   * 报告是只读现算的，没有写操作，因此不广播；kind 的取值见 shared/love.ts 的
   * LoveEventKind，score 只在一轮默契测试双方都交卷时带上。
   */
  broadcastLove(
    userIds: string[],
    event: {
      kind: LoveEventKind;
      actorId: string;
      actorName: string;
      score?: number;
    },
  ): void {
    this.broadcastToUsers(userIds, { type: "love:updated", ...event });
  }

  /**
   * 自建关系模板变化（新建 / 改名 / 换图标颜色 / 删除）。
   * 只推给本人：同账号多窗口收到后重新拉 bootstrap，拿到最新的 customModes。
   */
  broadcastRelationshipModesUpdated(userId: string): void {
    this.broadcastToUsers([userId], { type: "relationship-modes:updated" });
  }

  broadcastConversationUpdated(userIds: string[]): void {
    this.broadcastToUsers(userIds, { type: "conversation:updated" });
  }

  broadcastUserUpdated(userId: string): void {
    this.broadcastToUsers(listPeerIds(this.db, userId), {
      type: "user:updated",
      userId,
    });
  }

  /**
   * 心情变化：好友需要马上在头像下方看到/移除，自己的其他标签页也要同步。
   * 客户端收到后重新拉一次 bootstrap，复用已有的资料同步逻辑。
   */
  broadcastMoodUpdated(userId: string): void {
    this.broadcastToUsers([userId, ...listPeerIds(this.db, userId)], {
      type: "user:updated",
      userId,
    });
  }

  /**
   * 金币余额变化：给本人所有在线设备推 coins:updated。
   * 同账号另一台设备 / 另一个标签页会立刻更新余额、任务进度并弹 toast；
   * 发放方（coins.ts 的 grantCoinsSafe）已经吞掉异常，这里只负责发。
   */
  broadcastCoins(userId: string, payload: CoinUpdatedEvent): void {
    this.sendToUser(userId, { ...payload });
  }

  broadcastSystemMessage(message: Message): void {
    this.broadcastToConversation(message.conversationId, {
      type: "message:new",
      message,
    });
  }

  /** 新动态只推给作者和“按可见范围能看到它”的好友。 */
  broadcastMoment(moment: Moment): void {
    this.broadcastToUsers(listMomentViewerIds(this.db, moment.id), {
      type: "moment:new",
      moment,
    });
  }

  /**
   * 点赞 / 评论变化。payload 里带上操作者和原因，关注自己动态的人
   * 可以直接提示“苏晚赞了你的动态”。
   * 入参只传 momentId：广播前重新取一份全量快照，再按每个接收者的视角过滤点赞名单
   * （共同好友可见），避免把操作者视角下已经过滤过的列表当成全量继续分发。
   */
  broadcastMomentUpdated(
    momentId: string,
    reason: "like" | "unlike" | "comment" | "comment_deleted",
    actor: User,
    comment?: MomentComment,
  ): void {
    const snapshot = getMomentBroadcastSnapshot(this.db, momentId);
    if (!snapshot) return;
    const viewerIds = new Set(listMomentViewerIds(this.db, momentId));
    // 没有点赞时所有人拿到同一份；有点赞才按接收者算共同好友，避免每条评论都多查一轮关系。
    const needsLikeFilter = snapshot.likedBy.length > 0;
    for (const viewerId of viewerIds) {
      // 只为在线接收者生成过滤后的 payload；离线用户下次拉取时同样按 TA 的视角过滤。
      if (!this.sockets.has(viewerId)) continue;
      this.sendToUser(viewerId, {
        type: "moment:updated",
        moment: needsLikeFilter
          ? filterMomentLikesForViewer(this.db, snapshot, viewerId)
          : snapshot,
        reason,
        actor,
        ...(comment ? { comment } : {}),
      });
    }
  }

  /** 删除前先算好可见人，删完就查不到受众了。 */
  broadcastMomentDeleted(momentId: string, viewerIds: string[]): void {
    this.broadcastToUsers(viewerIds, { type: "moment:deleted", momentId });
  }

  /** 审核结果只推给作者本人。 */
  broadcastMomentModerated(moment: Moment, reason?: string): void {
    this.sendToUser(moment.author.id, {
      type: "moment:moderated",
      moment,
      ...(reason ? { reason } : {}),
    });
  }

  /** 审核通过：好友收到一个新动态，作者端把“审核中”替换成正式动态。 */
  broadcastMomentApproved(moment: Moment): void {
    for (const userId of listMomentViewerIds(this.db, moment.id)) {
      if (userId === moment.author.id) {
        this.sendToUser(userId, {
          type: "moment:moderated",
          moment,
          reason: "approved",
        });
      } else {
        this.sendToUser(userId, { type: "moment:new", moment });
      }
    }
    this.broadcastModerationUpdated();
  }

  /** 审核中心数据变化：只通知管理员刷新角标和列表。 */
  broadcastModerationUpdated(): void {
    this.broadcastToUsers(listAdminIds(this.db), { type: "moderation:updated" });
  }

  /** 新功能公告：所有在线用户（发布者本人除外）收到一条提醒。 */
  broadcastAnnouncement(announcement: Announcement, exceptUserId?: string): void {
    for (const userId of this.sockets.keys()) {
      if (userId === exceptUserId) continue;
      this.sendToUser(userId, {
        type: "announcement:new",
        announcement: { ...announcement, read: false },
      });
    }
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    const details = verifyTokenDetails(url.searchParams.get("token"));
    const user = details ? getUserById(this.db, details.userId) : null;
    if (
      !details ||
      !user ||
      getUserDisabled(this.db, details.userId).disabled ||
      details.sessionEpoch !== getUserSessionEpoch(this.db, details.userId) ||
      // 设备被下线后，长连接也要能挂掉：下次重连就 401 了。
      (details.sessionId &&
        !isUserSessionActive(this.db, details.sessionId, details.userId))
    ) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws: Socket) => {
      ws.userId = details.userId;
      ws.sessionId = details.sessionId;
      this.wss.emit("connection", ws, req);
    });
  }

  private handleConnection(ws: Socket): void {
    const userId = ws.userId;
    if (!userId) {
      ws.close(1008, "unauthorized");
      return;
    }
    ws.isAlive = true;
    let set = this.sockets.get(userId);
    if (!set) {
      set = new Set();
      this.sockets.set(userId, set);
    }
    set.add(ws);
    // 断线宽限期里重连：取消「结束通话」的定时器，让接通的通话继续。
    const pendingEnd = this.disconnectTimers.get(userId);
    if (pendingEnd) {
      clearTimeout(pendingEnd);
      this.disconnectTimers.delete(userId);
    }
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    const peers = new Set(listPeerIds(this.db, userId));
    const onlinePeers = [...peers].filter((id) => this.isOnline(id));
    safeSend(ws, { type: "ready", userId });
    safeSend(ws, { type: "presence:init", userIds: onlinePeers });
    // 刚打开 App / 断线重连：把内存里还在响的来电补发过来（离线呼叫的上线兜底）。
    this.deliverPendingCalls(ws, userId);
    this.broadcastToUsers([...peers], { type: "presence", userId, online: true });
    // 断线重连后把没下完的联机棋局补回来。
    this.miniGames.resume(userId);
    this.partyGames.resume(userId);

    ws.on("message", (raw) => {
      let event: any;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        safeSend(ws, { type: "error", message: "消息格式不正确" });
        return;
      }
      this.handleEvent(ws, userId, event).catch((error: unknown) => {
        const message =
          error instanceof AppError ? error.message : "服务器开小差了，请稍后再试";
        safeSend(ws, {
          type: "error",
          message,
          requestType: event?.type,
          clientMsgId: event?.clientMsgId,
        });
      });
    });

    ws.on("close", () => {
      const current = this.sockets.get(userId);
      current?.delete(ws);
      if (!current || current.size === 0) {
        this.sockets.delete(userId);
        this.anonymousChats.disconnect(userId);
        this.broadcastToUsers([...peers], {
          type: "presence",
          userId,
          online: false,
        });
        this.miniGames.handleDisconnect(userId);
        this.partyGames.handleDisconnect(userId);
        this.endCallsForUser(userId);
      }
    });

    ws.on("error", () => {
      // close handler does the cleanup
    });
  }

  /**
   * 上线补送：被叫在响铃期间重新连上 WS（打开 App / 断线重连）时，
   * 把内存里还在响的来电补发给这条新连接（其它设备本来就在线，发起时已经收到过）。
   */
  private deliverPendingCalls(ws: Socket, userId: string): void {
    const now = Date.now();
    for (const call of this.calls.values()) {
      if (call.status !== "ringing" || call.to !== userId) continue;
      // 已经过了响铃截止时间的交给 sweepCalls 收尾，避免补送一个马上就消失的来电。
      if (now >= call.expiresAt) continue;
      safeSend(ws, {
        type: "call:incoming",
        callId: call.id,
        conversationId: call.conversationId,
        callType: call.callType,
        // 方案 B 能力协商：补送也带上主叫的 early 声明，被叫上线后据此决定是否提前协商。
        early: call.callerEarly,
        // 来电人按「接听方自己设置的备注」显示，和在线来电保持一致。
        fromUser: getPeer(this.db, call.conversationId, userId),
        // 这是对方离线时发起、上线后补送的来电。
        offline: true,
      });
      call.deliveredAt = call.deliveredAt ?? now;
    }
    for (const call of this.groupCalls.values()) {
      if (!call.invited.has(userId) || call.joined.has(userId)) continue;
      const conversation = getConversation(this.db, call.conversationId);
      safeSend(ws, {
        type: "gcall:incoming",
        callId: call.id,
        conversationId: call.conversationId,
        callType: call.callType,
        fromUser: userOf(this.db, call.from),
        groupName: conversation?.name?.trim() || "群聊",
        groupColor: conversation?.avatar_color || "#1F2A44",
        memberCount: getMemberIds(this.db, call.conversationId).length,
        participantCount: call.joined.size,
        offline: true,
      });
    }
  }

  private async handleEvent(ws: Socket, userId: string, event: any): Promise<void> {
    const type = String(event?.type ?? "");
    switch (type) {
      case "ping":
        safeSend(ws, { type: "pong" });
        return;
      // 匿名聊天：只转发随机昵称和文本，服务端不落盘。
      case "anon:find":
        this.anonymousChats.find(userId);
        return;
      case "anon:send":
        this.anonymousChats.sendMessage(userId, event.text);
        return;
      case "anon:next":
        this.anonymousChats.next(userId);
        return;
      case "anon:stop":
        this.anonymousChats.stop(userId);
        return;
      case "presence:away": {
        // 锁屏 / 切到别的 App / 页面隐藏超过 3 分钟后上报；回来时立刻上报 false。
        ws.away = Boolean(event.away);
        return;
      }
      case "message:send": {
        const conversationId = String(event.conversationId ?? "");
        const content = String(event.content ?? "");
        const messageType =
          event.messageType === "image" ||
          event.messageType === "voice" ||
          event.messageType === "sticker" ||
          event.messageType === "file"
            ? event.messageType
            : "text";
        const message = createMessage(
          this.db,
          conversationId,
          userId,
          content,
          String(event.clientMsgId ?? ""),
          messageType,
          {
            replyToId: event.replyToId ? String(event.replyToId) : undefined,
          },
        );
        safeSend(ws, {
          type: "message:ack",
          clientMsgId: event.clientMsgId,
          message,
        });
        this.broadcastMessage(message);
        // 聊天类金币发放：群聊活跃 / 及时回复 / 发语音 / 文件传输助手。
        // 发放失败只记日志，不影响消息本身（grantCoinsSafe 内部吞异常）。
        this.awardMessageCoins(message);
        return;
      }
      case "conversation:read": {
        const conversationId = String(event.conversationId ?? "");
        const result = markRead(
          this.db,
          conversationId,
          userId,
          Number(event.seq ?? 0),
        );
        if (result.changed) {
          this.broadcastRead(conversationId, userId, result.seq);
        }
        return;
      }
      case "typing": {
        const conversationId = String(event.conversationId ?? "");
        if (!isMember(this.db, conversationId, userId)) return;
        const payload = {
          type: "typing" as const,
          conversationId,
          userId,
          isTyping: Boolean(event.isTyping),
        };
        const conversation = getConversation(this.db, conversationId);
        if (conversation?.kind !== "direct") {
          this.broadcastToConversation(conversationId, payload, userId);
          return;
        }
        // 微信式单向拉黑：拉黑者的 typing 照常推给对方，
        // 但「拉黑发送者」的人不能再收到被拉黑者的 typing。
        for (const memberId of getMemberIds(this.db, conversationId)) {
          if (memberId === userId) continue;
          if (hasBlocked(this.db, memberId, userId)) continue;
          this.sendToUser(memberId, payload);
        }
        return;
      }
      case "call:invite":
        this.inviteCall(ws, userId, event);
        return;
      case "call:accept":
        this.acceptCall(ws, userId, String(event.callId ?? ""));
        return;
      case "call:reject":
        this.rejectCall(ws, userId, String(event.callId ?? ""), event);
        return;
      case "call:end":
        this.endCall(ws, userId, String(event.callId ?? ""), event);
        return;
      case "call:screen":
        this.shareCallScreen(ws, userId, event);
        return;
      case "gcall:invite":
        this.inviteGroupCall(ws, userId, event);
        return;
      case "gcall:accept":
        this.acceptGroupCall(ws, userId, String(event.callId ?? ""));
        return;
      case "gcall:reject":
        this.rejectGroupCall(ws, userId, String(event.callId ?? ""));
        return;
      case "gcall:leave":
        this.leaveGroupCall(ws, userId, String(event.callId ?? ""));
        return;
      case "gcall:offer":
      case "gcall:answer":
      case "gcall:ice":
        this.relayGroupSignal(ws, userId, type, event);
        return;
      case "gcall:screen":
        this.shareGroupScreen(ws, userId, event);
        return;
      case "webrtc:offer":
      case "webrtc:answer":
      case "webrtc:ice":
        this.relaySignal(ws, userId, type, event);
        return;
      default:
        if (type.startsWith("game:party-")) {
          this.partyGames.handleEvent(userId, type, event);
          return;
        }
        if (type.startsWith("game:")) {
          this.miniGames.handleEvent(userId, type, event);
          return;
        }
        throw new AppError(400, `未知事件：${type}`);
    }
  }

  /**
   * 聊天类金币发放（COIN_SPEC.md §4.2 / §4.6）：
   * - 群聊里发一条消息 → group_message；
   * - 发一条语音消息 → voice_message；
   * - 文件传输助手（kind='assistant'）发内容 → file_assistant；
   * - 单聊里 5 分钟内回复对方最后一条消息 → quick_reply（用对方消息 id 作唯一 ref，
   *   同一条消息重复回复只算一次）。
   *
   * 整个判定都包在 try/catch 里：金币只是奖励，任何异常都不能让消息发送失败。
   */
  private awardMessageCoins(message: Message): void {
    try {
      const conversation = getConversation(this.db, message.conversationId);
      if (!conversation) return;
      if (conversation.kind === "group") {
        grantCoinsSafe(this.db, this, message.senderId, "group_message");
      }
      if (message.type === "voice") {
        grantCoinsSafe(this.db, this, message.senderId, "voice_message");
      }
      if (conversation.kind === "assistant") {
        grantCoinsSafe(this.db, this, message.senderId, "file_assistant");
        return;
      }
      if (conversation.kind !== "direct") return;
      const peer = getPeer(this.db, message.conversationId, message.senderId);
      // 和 AI 助手 / AI 用户的单聊不算「回复好友」，避免被自动回复激励刷币。
      if (peer.isAi) return;
      const reference = quickReplyReferenceForMessage(
        this.db,
        message,
        Date.now(),
      );
      if (reference) {
        grantCoinsSafe(this.db, this, message.senderId, "quick_reply", {
          ref: `quick_reply:${reference}`,
          detail: "5 分钟内回复了对方",
        });
      }
    } catch (error) {
      console.warn("[coins] 聊天金币判定失败（不影响消息）", error);
    }
  }

  /**
   * 发起 1:1 通话。
   *
   * 整个处理保持同步（不要改成 await/批量发送）：方案 D 的客户端会在
   * `call:invite` 之后立刻发 `webrtc:offer`。同一连接的消息按到达顺序处理，
   * 这里必须先建好 Call 并把 `call:incoming` 推给被叫，才能保证被叫
   * 「先收来电、再收 offer」。
   */
  private inviteCall(ws: Socket, userId: string, event: any): void {
    const conversationId = String(event.conversationId ?? "");
    const callType: CallType = event.callType === "audio" ? "audio" : "video";
    if (!isMember(this.db, conversationId, userId)) {
      throw new AppError(403, "你不在这个会话里");
    }
    const conversation = getConversation(this.db, conversationId);
    if (!conversation || conversation.kind !== "direct") {
      throw new AppError(400, "群聊请发起群通话");
    }
    const peer = getPeer(this.db, conversationId, userId);
    // AI 助手是系统账号：不能和它通话（任何客户端绕过前端也 400）。
    if (peer.isAi) throw new AppError(400, "不能和 AI 助手通话");
    // 微信式单向拉黑：被拉黑者不能呼叫拉黑者；拉黑者仍可发起通话。
    if (hasBlocked(this.db, peer.id, userId)) {
      throw new AppError(403, "对方已将你拉黑，无法发起通话");
    }
    // 先判对方、再判自己：双方同时互打时，先到的呼叫会让后发起的一方也
    // 处于「通话中」，但对用户来说真正要显示的是对方忙，而不是
    // 「你正在通话中」（用户明明刚按下呼叫，会被这句话弄糊涂）。
    if (this.userInActiveCall(peer.id)) {
      throw new AppError(409, "对方忙，请稍后再拨");
    }
    if (this.userInActiveCall(userId)) {
      throw new AppError(409, "你正在通话中");
    }
    // 对方不在线也照样建通话：响铃期间对方上线就能接听（handleConnection 补送），
    // 同时给他发一条系统推送；推送不可用时靠「上线补送」兜底。
    const offline = !this.isOnline(peer.id);
    // 方案 B 的能力协商：只有客户端明确声明 early === true 才允许被叫提前协商；
    // 旧客户端不传（或传了非 true 的值）时按 false 处理，行为等同旧的接听后协商。
    const callerEarly = event.early === true;
    const now = Date.now();
    const expiresAt = now + callRingTimeoutMs(offline);
    // 方案 D：优先用客户端预生成的 callId（合法且未被占用），否则服务端生成。
    const id = pickCallId(event.callId, this.calls);
    callTiming("call:invite", {
      callId: id,
      from: userId,
      to: peer.id,
      offline,
      clientCallId: Boolean(event.callId),
      early: callerEarly,
    });
    const call: Call = {
      id,
      from: userId,
      to: peer.id,
      conversationId,
      callType,
      status: "ringing",
      createdAt: now,
      offline,
      callerEarly,
      expiresAt,
    };
    this.calls.set(id, call);
    safeSend(ws, {
      type: "call:ringing",
      callId: id,
      peer,
      callType,
      peerOffline: offline,
      ringExpiresAt: expiresAt,
      // 对方离线时顺带告诉主叫：对方到底有没有开启离线提醒。
      // 没有订阅时界面不应该承诺「已经提醒到对方」。
      ...(offline
        ? { peerCanReceivePush: userHasPushSubscription(this.db, peer.id) }
        : {}),
    });
    // 通话成功发起（含对方离线、响铃中）就算「打一通电话」。
    grantCoinsSafe(this.db, this, userId, "call_start");
    if (offline) {
      try {
        notifyCallPush(this.db, {
          toUserId: peer.id,
          fromUser: getPeer(this.db, conversationId, peer.id),
          callType,
          conversationId,
          callId: id,
        });
      } catch (error) {
        console.error("[call] 发送离线来电推送失败", error);
      }
      return;
    }
    this.sendToUser(peer.id, {
      type: "call:incoming",
      callId: id,
      conversationId,
      callType,
      // 方案 B 能力协商：主叫声明了 early 才让被叫提前协商；旧客户端收到 false 走旧路径。
      early: callerEarly,
      // 来电人按「接听方自己设置的备注」显示，和会话列表保持一致。
      fromUser: getPeer(this.db, conversationId, peer.id),
    });
  }

  private acceptCall(ws: Socket, userId: string, callId: string): void {
    const call = this.calls.get(callId);
    if (!call || call.to !== userId) throw new AppError(404, "通话不存在");
    call.status = "accepted";
    call.startedAt = call.startedAt ?? Date.now();
    callTiming("call:accept", {
      callId,
      by: userId,
      ringMs: call.startedAt - call.createdAt,
    });
    this.sendToUser(call.from, { type: "call:accepted", callId });
    this.sendToUserExcept(call.to, ws, { type: "call:accepted", callId });
  }

  /**
   * 拒接一通呼叫。
   *
   * `reason: "busy"` 是客户端在「正在通话/呼叫中」时自动拒接，不是用户主动
   * 拒绝：要把原因原样带回给呼叫方，界面显示「对方忙」而不是「对方拒绝了通话」。
   */
  private rejectCall(
    ws: Socket,
    userId: string,
    callId: string,
    event?: { reason?: unknown },
  ): void {
    const call = this.calls.get(callId);
    if (!call || (call.from !== userId && call.to !== userId)) {
      throw new AppError(404, "通话不存在");
    }
    const busy = event?.reason === "busy";
    const other = call.from === userId ? call.to : call.from;
    const payload = {
      type: "call:rejected",
      callId,
      ...(busy ? { reason: "busy" } : {}),
    };
    this.sendToUser(other, payload);
    this.sendToUserExcept(userId, ws, payload);
    this.recordCall(call, busy ? "busy" : "rejected");
    this.calls.delete(callId);
  }

  private endCall(
    ws: Socket,
    userId: string,
    callId: string,
    event?: { reason?: unknown },
  ): void {
    let call = callId ? this.calls.get(callId) : undefined;
    if (!call && !callId) {
      // The caller can cancel before the server's call:ringing arrives, so the
      // client may not know the generated callId yet. Fall back to the caller's
      // only ringing call.
      call = [...this.calls.values()].find(
        (item) => item.from === userId && item.status === "ringing",
      );
    }
    if (!call || (call.from !== userId && call.to !== userId)) {
      throw new AppError(404, "通话不存在");
    }
    const other = call.from === userId ? call.to : call.from;
    this.sendToUser(other, { type: "call:ended", callId: call.id, reason: "hangup" });
    this.sendToUserExcept(userId, ws, {
      type: "call:ended",
      callId: call.id,
      reason: "hangup",
    });
    // 客户端「接通看门狗」在媒体一直连不上时挂断会带 reason:"failed"：
    // 这通电话虽然双方都点了接听，但实际没接通，记录不能写成
    // 「通话时长 00:30」骗用户；按「未能接通」记、时长归零。
    const mediaFailed = event?.reason === "failed";
    const status: CallRecordStatus = mediaFailed
      ? "failed"
      : call.status === "accepted"
        ? "answered"
        : userId === call.from
          ? "cancelled"
          : "missed";
    if (mediaFailed) call.startedAt = undefined;
    this.recordCall(call, status);
    this.calls.delete(call.id);
  }

  /**
   * 写一条通话记录并推给会话双方。记录是附属功能：即使写库/推送失败，
   * 也不能影响挂断和断线清理本身，所以这里只记日志。
   */
  private recordCall(call: Call, status: CallRecordStatus): void {
    const duration = call.startedAt
      ? Math.max(0, Math.round((Date.now() - call.startedAt) / 1000))
      : 0;
    try {
      const message = createCallMessage(this.db, call.conversationId, call.from, {
        callType: call.callType,
        status,
        duration,
      });
      this.broadcastMessage(message);
    } catch (error) {
      console.error("[call] 写入通话记录失败", error);
    }
  }

  private relaySignal(ws: Socket, userId: string, type: string, event: any): void {
    const call = this.calls.get(String(event.callId ?? ""));
    if (!call) {
      // offer/answer/ICE 是尽力而为的信令：挂断或拒接后，浏览器仍可能
      // 刚好发出一个迟到的 candidate。此时通话已经删掉，静默丢弃即可，
      // 不能回一个 404 把“对方已拒绝”覆盖成“通话不存在”。
      if (type.startsWith("webrtc:")) return;
      throw new AppError(404, "通话不存在");
    }
    if (call.from !== userId && call.to !== userId) {
      throw new AppError(404, "通话不存在");
    }
    // 方案 A/D 的 bench 打点：offer/answer 转发时刻（默认不输出）。
    if (type === "webrtc:offer" || type === "webrtc:answer") {
      callTiming("call:signal", { type, callId: call.id, from: userId });
    }
    const other = call.from === userId ? call.to : call.from;
    this.sendToUser(other, {
      type,
      callId: call.id,
      fromUserId: userId,
      sdp: event.sdp,
      candidate: event.candidate,
    });
  }

  /** 1:1 通话里共享屏幕的开始/停止通知；用于对方展示「正在共享屏幕」。 */
  private shareCallScreen(_ws: Socket, userId: string, event: any): void {
    const call = this.calls.get(String(event.callId ?? ""));
    if (!call) return;
    if (call.from !== userId && call.to !== userId) {
      throw new AppError(404, "通话不存在");
    }
    if (call.callType !== "video") {
      throw new AppError(400, "语音通话不支持共享屏幕");
    }
    if (call.status !== "accepted") {
      throw new AppError(400, "通话接通后才能共享屏幕");
    }
    const sharing = Boolean(event.sharing);
    if (sharing) {
      if (call.screenSharer && call.screenSharer !== userId) {
        const holder = userOf(this.db, call.screenSharer);
        throw new AppError(409, `${holder.name} 正在共享屏幕`);
      }
      call.screenSharer = userId;
    } else {
      if (call.screenSharer !== userId) return;
      call.screenSharer = undefined;
    }
    const other = call.from === userId ? call.to : call.from;
    this.sendToUser(other, {
      type: "call:screen",
      callId: call.id,
      fromUserId: userId,
      sharing,
    });
  }

  // ---------------- 群通话 ----------------

  private activeGroupCallForConversation(conversationId: string): GroupCall | undefined {
    return [...this.groupCalls.values()].find(
      (item) => item.conversationId === conversationId,
    );
  }

  /** 是否已经在某通电话里（1:1 或群通话），用来防止同时接两通。 */
  private userInActiveCall(userId: string): boolean {
    for (const call of this.calls.values()) {
      if (call.from === userId || call.to === userId) return true;
    }
    for (const call of this.groupCalls.values()) {
      if (call.joined.has(userId)) return true;
    }
    return false;
  }

  private inviteGroupCall(ws: Socket, userId: string, event: any): void {
    const conversationId = String(event.conversationId ?? "");
    const callType: CallType = event.callType === "audio" ? "audio" : "video";
    if (!isMember(this.db, conversationId, userId)) {
      throw new AppError(403, "你不在这个群里");
    }
    const conversation = getConversation(this.db, conversationId);
    if (!conversation || conversation.kind !== "group") {
      throw new AppError(400, "群通话只能在群里发起");
    }
    if (this.userInActiveCall(userId)) {
      throw new AppError(409, "你正在通话中");
    }
    if (this.activeGroupCallForConversation(conversationId)) {
      throw new AppError(409, "群里正在通话中");
    }
    const memberIds = getMemberIds(this.db, conversationId);
    // 不在线也邀请：响铃期间上线就能加入（handleConnection 会补送 gcall:incoming），
    // 离线成员同时发系统推送。只有群里确实没有别人时才拒绝发起。
    const invited = memberIds.filter(
      (id) => id !== userId && !this.userInActiveCall(id),
    );
    if (invited.length === 0) {
      throw new AppError(409, "当前没有其他成员在线");
    }
    const groupName = conversation.name?.trim() || "群聊";
    const groupColor = conversation.avatar_color || "#1F2A44";
    const id = `gcall_${randomUUID()}`;
    const call: GroupCall = {
      id,
      conversationId,
      from: userId,
      callType,
      createdAt: Date.now(),
      joined: new Map([[userId, Date.now()]]),
      invited: new Set(invited),
      peakParticipants: 1,
      hadGuests: false,
    };
    this.groupCalls.set(id, call);

    safeSend(ws, {
      type: "gcall:ringing",
      callId: id,
      conversationId,
      callType,
      groupName,
      groupColor,
      participantCount: 1,
    });
    // 群通话成功发起同样算「打一通电话」。
    grantCoinsSafe(this.db, this, userId, "call_start");
    const fromUser = userOf(this.db, userId);
    for (const memberId of invited) {
      if (!this.isOnline(memberId)) {
        // 离线成员发系统推送；推送不可用时靠上线补送兜底。
        try {
          notifyCallPush(this.db, {
            toUserId: memberId,
            fromUser,
            callType,
            conversationId,
            callId: id,
            groupName,
          });
        } catch (error) {
          console.error("[gcall] 发送群通话推送失败", error);
        }
        continue;
      }
      this.sendToUser(memberId, {
        type: "gcall:incoming",
        callId: id,
        conversationId,
        callType,
        fromUser,
        groupName,
        groupColor,
        memberCount: memberIds.length,
        participantCount: 1,
      });
    }
  }

  private acceptGroupCall(ws: Socket, userId: string, callId: string): void {
    const call = this.groupCalls.get(callId);
    if (!call) throw new AppError(404, "群通话不存在");
    if (!call.invited.has(userId)) {
      if (call.joined.has(userId)) {
        // 重复 accept 时把现有成员再回一次，客户端不会重复建连接。
        const others = [...call.joined.keys()]
          .filter((id) => id !== userId)
          .map((id) => userOf(this.db, id));
        safeSend(ws, {
          type: "gcall:accepted",
          callId: call.id,
          conversationId: call.conversationId,
          callType: call.callType,
          participants: others,
          screenSharer: call.screenSharer,
        });
        return;
      }
      throw new AppError(403, "你不在这个群通话里");
    }
    if (this.userInActiveCall(userId)) {
      throw new AppError(409, "你正在通话中");
    }
    if (call.joined.size >= GROUP_CALL_LIMIT) {
      throw new AppError(409, `群通话最多 ${GROUP_CALL_LIMIT} 人`);
    }
    const now = Date.now();
    call.joined.set(userId, now);
    call.invited.delete(userId);
    call.hadGuests = true;
    call.connectedAt = call.connectedAt ?? now;
    call.peakParticipants = Math.max(call.peakParticipants, call.joined.size);

    const others = [...call.joined.keys()]
      .filter((id) => id !== userId)
      .map((id) => userOf(this.db, id));
    safeSend(ws, {
      type: "gcall:accepted",
      callId: call.id,
      conversationId: call.conversationId,
      callType: call.callType,
      participants: others,
      screenSharer: call.screenSharer,
    });
    const joinedUser = userOf(this.db, userId);
    for (const otherId of call.joined.keys()) {
      if (otherId === userId) continue;
      this.sendToUser(otherId, {
        type: "gcall:participant-joined",
        callId: call.id,
        user: joinedUser,
      });
    }
  }

  private rejectGroupCall(ws: Socket, userId: string, callId: string): void {
    const call = this.groupCalls.get(callId);
    if (!call) throw new AppError(404, "群通话不存在");
    if (call.joined.has(userId)) {
      this.leaveGroupCall(ws, userId, callId);
      return;
    }
    if (!call.invited.has(userId)) {
      throw new AppError(404, "群通话不存在");
    }
    call.invited.delete(userId);
    if (call.from !== userId) {
      this.sendToUser(call.from, {
        type: "gcall:rejected",
        callId: call.id,
        user: userOf(this.db, userId),
      });
    }
    // 所有人都不接：不用等 60 秒，直接结束。
    if (call.joined.size === 1 && call.invited.size === 0 && !call.hadGuests) {
      this.endGroupCall(call, "no-answer", "missed");
    }
  }

  private leaveGroupCall(ws: Socket, userId: string, callId: string): void {
    let call = callId ? this.groupCalls.get(callId) : undefined;
    if (!call && !callId) {
      // 和 1:1 一样，服务端还没回 callId 时按“自己唯一在打的群通话”找。
      call = [...this.groupCalls.values()].find(
        (item) => item.from === userId && item.joined.has(userId),
      );
    }
    if (!call) throw new AppError(404, "群通话不存在");
    if (!call.joined.has(userId)) {
      call.invited.delete(userId);
      this.sendToUser(userId, { type: "gcall:left", callId: call.id });
      return;
    }
    const wasInitiator = call.from === userId;
    call.joined.delete(userId);
    this.clearGroupScreenShare(call, userId);
    for (const otherId of call.joined.keys()) {
      this.sendToUser(otherId, {
        type: "gcall:participant-left",
        callId: call.id,
        userId,
      });
    }
    // 同一个账号的其它设备/标签页也要退出这通群通话，不能只在当前连接上关掉。
    this.sendToUser(userId, { type: "gcall:left", callId: call.id });
    if (call.joined.size === 0) {
      this.endGroupCall(call, "hangup", call.hadGuests ? "answered" : "cancelled");
      return;
    }
    // 发起人挂断 = 结束整通；只剩一个人时也没必要继续空等。
    if (wasInitiator || (call.joined.size === 1 && call.hadGuests)) {
      this.endGroupCall(call, "hangup", "answered");
    }
  }

  /** 结束整通群通话：通知房间里和还在响铃的人，落一条记录。 */
  private endGroupCall(
    call: GroupCall,
    reason: string,
    status: CallRecordStatus,
  ): void {
    const audience = new Set([...call.joined.keys(), ...call.invited]);
    for (const memberId of audience) {
      this.sendToUser(memberId, {
        type: "gcall:ended",
        callId: call.id,
        reason,
      });
    }
    this.recordGroupCall(call, status);
    this.groupCalls.delete(call.id);
  }

  private recordGroupCall(call: GroupCall, status: CallRecordStatus): void {
    const duration = call.connectedAt
      ? Math.max(0, Math.round((Date.now() - call.connectedAt) / 1000))
      : 0;
    try {
      const message = createCallMessage(this.db, call.conversationId, call.from, {
        callType: call.callType,
        status,
        duration,
        group: true,
        participants: call.peakParticipants,
      });
      this.broadcastMessage(message);
    } catch (error) {
      console.error("[gcall] 写入群通话记录失败", error);
    }
  }

  private relayGroupSignal(
    ws: Socket,
    userId: string,
    type: string,
    event: any,
  ): void {
    const call = this.groupCalls.get(String(event.callId ?? ""));
    if (!call) throw new AppError(404, "群通话不存在");
    const targetId = String(event.toUserId ?? "");
    if (!call.joined.has(userId) || !call.joined.has(targetId)) {
      throw new AppError(404, "群通话成员不存在");
    }
    if (targetId === userId) throw new AppError(400, "不能给自己发信令");
    this.sendToUser(targetId, {
      type,
      callId: call.id,
      fromUserId: userId,
      // offer 的接收方可能还没收到 participant-joined，带上发起者资料兜底。
      ...(type === "gcall:offer" ? { fromUser: userOf(this.db, userId) } : {}),
      sdp: event.sdp,
      candidate: event.candidate,
    });
  }

  /**
   * 群通话共享屏幕：同一时间只允许一个人共享，避免多个屏幕画面同时出现。
   * 服务端记住共享者，后加入的人能从 gcall:accepted 里直接拿到状态。
   */
  private shareGroupScreen(_ws: Socket, userId: string, event: any): void {
    const call = this.groupCalls.get(String(event.callId ?? ""));
    if (!call) throw new AppError(404, "群通话不存在");
    if (!call.joined.has(userId)) {
      throw new AppError(403, "你不在这个群通话里");
    }
    if (call.callType !== "video") {
      throw new AppError(400, "群语音通话不支持共享屏幕");
    }
    const sharing = Boolean(event.sharing);
    if (sharing) {
      if (call.screenSharer && call.screenSharer !== userId) {
        const holder = userOf(this.db, call.screenSharer);
        throw new AppError(409, `${holder.name} 正在共享屏幕`);
      }
      call.screenSharer = userId;
    } else {
      if (call.screenSharer !== userId) return;
      call.screenSharer = undefined;
    }
    for (const memberId of call.joined.keys()) {
      this.sendToUser(memberId, {
        type: "gcall:screen",
        callId: call.id,
        userId,
        sharing,
      });
    }
  }

  /** 共享者退出/掉线时，把共享状态清掉并通知其余成员。 */
  private clearGroupScreenShare(call: GroupCall, userId: string): void {
    if (call.screenSharer !== userId) return;
    call.screenSharer = undefined;
    for (const memberId of call.joined.keys()) {
      if (memberId === userId) continue;
      this.sendToUser(memberId, {
        type: "gcall:screen",
        callId: call.id,
        userId,
        sharing: false,
      });
    }
  }

  private endGroupCallsForUser(userId: string): void {
    for (const call of [...this.groupCalls.values()]) {
      if (call.joined.has(userId)) {
        const wasInitiator = call.from === userId;
        call.joined.delete(userId);
        this.clearGroupScreenShare(call, userId);
        for (const otherId of call.joined.keys()) {
          this.sendToUser(otherId, {
            type: "gcall:participant-left",
            callId: call.id,
            userId,
          });
        }
        if (call.joined.size === 0) {
          this.endGroupCall(
            call,
            "offline",
            call.hadGuests ? "interrupted" : "cancelled",
          );
        } else if (
          wasInitiator ||
          (call.joined.size === 1 && call.hadGuests)
        ) {
          this.endGroupCall(call, "offline", "interrupted");
        }
        continue;
      }
      if (call.invited.has(userId)) {
        call.invited.delete(userId);
        if (call.joined.size === 1 && call.invited.size === 0 && !call.hadGuests) {
          this.endGroupCall(call, "no-answer", "missed");
        }
      }
    }
  }

  /**
   * 用户断线（最后一条连接关闭）：群通话和还没接通的响铃立即收尾；
   * 已经接通的 1:1 通话给一个宽限期，等手机/网络重连后再决定是否结束。
   */
  private endCallsForUser(userId: string): void {
    this.endGroupCallsForUser(userId);
    this.endRingingCallsForUser(userId);
    this.scheduleAcceptedCallsEnd(userId);
  }

  /** 响铃中的通话断线立即结束：还没接通，没有继续等的意义。 */
  /**
   * 铃响中的通话断线：
   * - 主叫断线 = 发起人走了，取消这通呼叫；
   * - 被叫断线（锁屏 / 切后台 / 关掉页面）不能立刻结束：转成「离线来电」，
   *   保留到响铃截止，期间重连会补送 call:incoming；同时补发一条来电推送，
   *   让页面已经关掉的用户也能被系统通知叫回来。
   */
  private endRingingCallsForUser(userId: string): void {
    for (const [id, call] of this.calls) {
      if (call.status === "accepted") continue;
      if (call.from === userId) {
        this.sendToUser(call.to, { type: "call:ended", callId: id, reason: "offline" });
        this.recordCall(call, "cancelled");
        this.calls.delete(id);
        continue;
      }
      if (call.to === userId) {
        this.convertRingingCallToOffline(call);
      }
    }
  }

  /** 被叫在响铃中掉线：把在线来电转成离线来电，等对方重连或推送叫回来。 */
  private convertRingingCallToOffline(call: Call): void {
    if (call.offline) return;
    call.offline = true;
    // 被叫刚才确实看到过来电（call:incoming 已经发过），超时不再补「未接来电」推送。
    call.deliveredAt = call.deliveredAt ?? Date.now();
    call.expiresAt = Math.max(call.expiresAt, Date.now() + callRingTimeoutMs(true));
    try {
      notifyCallPush(this.db, {
        toUserId: call.to,
        fromUser: getPeer(this.db, call.conversationId, call.to),
        callType: call.callType,
        conversationId: call.conversationId,
        callId: call.id,
      });
    } catch (error) {
      console.error("[call] 发送掉线来电推送失败", error);
    }
  }

  /**
   * 已接通的 1:1 通话：断线后先等 `CALL_DISCONNECT_GRACE_MS`（默认 10s）。
   * 手机切后台 / 锁屏 / Wi-Fi↔流量切换的瞬断在宽限内重连就继续通话，
   * 只有一直没回来才按「通话中断」收尾。宽限期间媒体仍是 P2P，本来就不依赖 WS。
   */
  private scheduleAcceptedCallsEnd(userId: string): void {
    const involved = [...this.calls.values()].some(
      (call) =>
        call.status === "accepted" &&
        (call.from === userId || call.to === userId),
    );
    if (!involved) return;
    const grace = Math.max(
      0,
      Number(process.env.CALL_DISCONNECT_GRACE_MS ?? 10_000),
    );
    const existing = this.disconnectTimers.get(userId);
    if (existing) clearTimeout(existing);
    if (!Number.isFinite(grace) || grace === 0) {
      this.endAcceptedCallsForUser(userId);
      return;
    }
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(userId);
      // 宽限期内重连会清掉定时器；这里再兜一次「重连了就别挂」。
      if (this.isOnline(userId)) return;
      this.endAcceptedCallsForUser(userId);
    }, grace);
    timer.unref?.();
    this.disconnectTimers.set(userId, timer);
  }

  /** 宽限期结束仍离线：结束该用户所有已接通的 1:1 通话，记录为「中断」。 */
  private endAcceptedCallsForUser(userId: string): void {
    for (const [id, call] of this.calls) {
      if (call.status !== "accepted") continue;
      if (call.from !== userId && call.to !== userId) continue;
      const other = call.from === userId ? call.to : call.from;
      this.sendToUser(other, { type: "call:ended", callId: id, reason: "offline" });
      this.recordCall(call, "interrupted");
      this.calls.delete(id);
    }
  }


  private sweepCalls(): void {
    const now = Date.now();
    const groupTimeout = groupCallRingTimeoutMs();
    for (const call of [...this.groupCalls.values()]) {
      if (
        call.joined.size === 1 &&
        !call.hadGuests &&
        now - call.createdAt > groupTimeout
      ) {
        this.endGroupCall(call, "timeout", "missed");
      }
    }
    for (const [id, call] of this.calls) {
      if (call.status !== "ringing") continue;
      // 离线来电保留更久（默认 90s），在线被叫仍是 60s；超时值实时读环境变量。
      if (now - call.createdAt <= callRingTimeoutMs(call.offline)) continue;
      this.sendToUser(call.from, { type: "call:ended", callId: id, reason: "timeout" });
      this.sendToUser(call.to, { type: "call:ended", callId: id, reason: "timeout" });
      // 被叫全程离线（一次 call:incoming 都没收到过）才补一条未接来电推送；
      // 上线看过来电再超时的，不再重复打扰。
      if (call.offline && !call.deliveredAt) {
        try {
          notifyMissedCallPush(this.db, {
            toUserId: call.to,
            fromUser: getPeer(this.db, call.conversationId, call.to),
            callType: call.callType,
            conversationId: call.conversationId,
          });
        } catch (error) {
          console.error("[call] 发送未接来电推送失败", error);
        }
      }
      this.recordCall(call, "missed");
      this.calls.delete(id);
    }
  }
}
