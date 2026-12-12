import { randomUUID } from "node:crypto";

/**
 * 匿名聊天（初版）：照 Omegle 式随机聊天的通用做法实现。
 *
 * - 服务端只做内存匹配和转发：没有数据库、没有会话表、不落盘任何消息；
 * - 对方只看到随机昵称，拿不到 userId / 头像 / 资料；
 * - 一方点「换一个 / 结束」或断线，房间立刻销毁、聊天内容消失。
 *
 * 参考的开源实现（MIT）：AldoIs/Anonymous-Random-Chat，
 * 流程为 落地页 → 等待 → 聊天，带随机别名、限流、敏感词过滤。
 */

type Payload = { type: string; [key: string]: unknown };

type Room = {
  id: string;
  a: string;
  b: string;
  createdAt: number;
};

const ADJECTIVES = [
  "温柔",
  "快乐",
  "安静",
  "勇敢",
  "好奇",
  "元气",
  "月光",
  "星星",
  "棉花",
  "薄荷",
];

const ANIMALS = [
  "小鹿",
  "狐狸",
  "猫咪",
  "企鹅",
  "兔子",
  "鲸鱼",
  "水獭",
  "猫头鹰",
  "海豚",
  "柴犬",
];

const BANNED_WORDS = ["加微信", "微信号", "广告", "诈骗", "spam"];

const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;
const MAX_LENGTH = 500;

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

export class AnonymousChatService {
  private readonly waiting: string[] = [];
  private readonly rooms = new Map<string, Room>();
  private readonly roomOf = new Map<string, string>();
  private readonly aliases = new Map<string, string>();
  private readonly sentAt = new Map<string, number[]>();
  private readonly send: (userId: string, payload: Payload) => void;

  constructor(send: (userId: string, payload: Payload) => void) {
    // Node 的 TS strip-only 模式不支持构造器参数属性，必须显式赋值。
    this.send = send;
  }

  /** 进入匹配队列；队列里已有别人就立刻凑一对。 */
  find(userId: string): void {
    const roomId = this.roomOf.get(userId);
    if (roomId) {
      const room = this.rooms.get(roomId);
      const peerId = room ? this.peerOf(room, userId) : null;
      if (room && peerId) {
        this.send(userId, {
          type: "anon:matched",
          roomId,
          selfAlias: this.aliasOf(userId),
          peerAlias: this.aliasOf(peerId),
        });
        return;
      }
      // 房间数据不一致时清掉，重新排队。
      this.leave(userId, false);
    }

    const existingIndex = this.waiting.indexOf(userId);
    if (existingIndex >= 0) this.waiting.splice(existingIndex, 1);

    const peerIndex = this.waiting.findIndex((id) => id !== userId);
    if (peerIndex < 0) {
      this.waiting.push(userId);
      this.send(userId, {
        type: "anon:waiting",
        selfAlias: this.aliasOf(userId),
        position: this.waiting.length,
      });
      return;
    }

    const peerId = this.waiting.splice(peerIndex, 1)[0]!;
    const room: Room = {
      id: `anon_${randomUUID()}`,
      a: peerId,
      b: userId,
      createdAt: Date.now(),
    };
    this.rooms.set(room.id, room);
    this.roomOf.set(peerId, room.id);
    this.roomOf.set(userId, room.id);

    this.send(peerId, {
      type: "anon:matched",
      roomId: room.id,
      selfAlias: this.aliasOf(peerId),
      peerAlias: this.aliasOf(userId),
    });
    this.send(userId, {
      type: "anon:matched",
      roomId: room.id,
      selfAlias: this.aliasOf(userId),
      peerAlias: this.aliasOf(peerId),
    });
  }

  /** 只把消息转给对方；服务端不保存，也不把真实身份带过去。 */
  sendMessage(userId: string, raw: unknown): void {
    const roomId = this.roomOf.get(userId);
    const room = roomId ? this.rooms.get(roomId) : null;
    const peerId = room ? this.peerOf(room, userId) : null;
    if (!room || !peerId) {
      this.send(userId, { type: "anon:error", message: "先匹配到人才能发消息" });
      return;
    }

    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) return;
    if (text.length > MAX_LENGTH) {
      this.send(userId, {
        type: "anon:error",
        message: `一次最多发 ${MAX_LENGTH} 个字`,
      });
      return;
    }
    const lower = text.toLowerCase();
    if (BANNED_WORDS.some((word) => lower.includes(word))) {
      this.send(userId, { type: "anon:error", message: "消息里有不合适的内容" });
      return;
    }

    const now = Date.now();
    const recent = (this.sentAt.get(userId) ?? []).filter(
      (time) => now - time < RATE_WINDOW_MS,
    );
    if (recent.length >= RATE_LIMIT) {
      this.send(userId, { type: "anon:error", message: "说得太快啦，歇一会儿" });
      return;
    }
    recent.push(now);
    this.sentAt.set(userId, recent);

    this.send(peerId, {
      type: "anon:message",
      roomId: room.id,
      text,
      at: now,
      alias: this.aliasOf(userId),
    });
  }

  /** 换一个：结束当前会话并立刻重新排队。 */
  next(userId: string): void {
    this.leave(userId, false);
    this.find(userId);
  }

  /** 主动结束：回到初始页，对方收到离开提示。 */
  stop(userId: string): void {
    this.leave(userId, true);
    this.send(userId, { type: "anon:stopped" });
  }

  /** 用户完全下线（所有设备断开）时收尾。 */
  disconnect(userId: string): void {
    this.leave(userId, true);
    this.aliases.delete(userId);
    this.sentAt.delete(userId);
  }

  close(): void {
    this.waiting.length = 0;
    this.rooms.clear();
    this.roomOf.clear();
    this.aliases.clear();
    this.sentAt.clear();
  }

  /** 仅测试用：当前内存状态，便于断言匹配/清理是否正确。 */
  snapshot() {
    return {
      waiting: [...this.waiting],
      rooms: [...this.rooms.values()].map((room) => ({ ...room })),
      aliases: [...this.aliases.entries()],
    };
  }

  private peerOf(room: Room, userId: string): string | null {
    if (room.a === userId) return room.b;
    if (room.b === userId) return room.a;
    return null;
  }

  private leave(userId: string, notifySelf: boolean): void {
    const index = this.waiting.indexOf(userId);
    if (index >= 0) this.waiting.splice(index, 1);

    const roomId = this.roomOf.get(userId);
    if (!roomId) {
      if (notifySelf) this.send(userId, { type: "anon:stopped" });
      return;
    }
    const room = this.rooms.get(roomId);
    this.roomOf.delete(userId);
    this.rooms.delete(roomId);
    if (!room) return;

    const peerId = this.peerOf(room, userId);
    if (peerId) {
      this.roomOf.delete(peerId);
      this.send(peerId, { type: "anon:partner-left", roomId });
    }
    if (notifySelf) this.send(userId, { type: "anon:stopped", roomId });
  }

  private aliasOf(userId: string): string {
    const existing = this.aliases.get(userId);
    if (existing) return existing;
    const used = new Set(this.aliases.values());
    let alias = "";
    do {
      alias = `${pick(ADJECTIVES)}${pick(ANIMALS)}${Math.floor(Math.random() * 90 + 10)}`;
    } while (used.has(alias));
    this.aliases.set(userId, alias);
    return alias;
  }
}
