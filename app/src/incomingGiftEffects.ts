/**
 * 收礼方礼物特效队列（2026-12-02）。
 *
 * 过去送礼特效只在「送出成功」这条链路上播放，收礼人只能看到一条礼物消息、
 * 看不到动画。这里把「待播放」和「已播放」都记在本机（按账号隔离的
 * localStorage），覆盖两种场景：
 *  1. 对方送礼时我正在别的会话 / 别的页面 → 消息到 WS 后入队，点回那个会话再播；
 *  2. 对方送礼时我没打开 App → 打开会话拉历史时扫出未播的礼物再播。
 *
 * 去重靠 messageId：一旦开始播放就写进 seen，切会话、刷新、重复拉历史都不会
 * 再播第二次。待播队列有上限，避免长时间不用 App 后堆一大串动画。
 */

import { parseGiftMessageContent } from "../../shared/gifts.ts";
import type { Message } from "./types.ts";

export type PendingGiftEffect = {
  messageId: string;
  conversationId: string;
  giftId: string;
  note: string;
  intimacy: number;
  senderName: string;
};

/** 最多留 24 条待播；再多就只播最近的一批（见 collectUnseenGiftEffects）。 */
const PENDING_LIMIT = 24;
/** 已播 id 上限：足够覆盖长期聊天，又不让 localStorage 无限变大。 */
const SEEN_LIMIT = 400;

function pendingKey(userId: string): string {
  return `paopao:gift-fx-pending:${userId}`;
}

function seenKey(userId: string): string {
  return `paopao:gift-fx-seen:${userId}`;
}

function readIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

/** 按账号读出待播队列；隐私模式 / 坏数据都退化成空队列，绝不影响聊天。 */
export function loadPendingGiftEffects(userId: string): PendingGiftEffect[] {
  try {
    const raw = localStorage.getItem(pendingKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is PendingGiftEffect =>
        Boolean(
          item &&
            typeof item === "object" &&
            typeof (item as PendingGiftEffect).messageId === "string" &&
            typeof (item as PendingGiftEffect).conversationId === "string" &&
            typeof (item as PendingGiftEffect).giftId === "string",
        ),
      )
      .slice(-PENDING_LIMIT);
  } catch {
    return [];
  }
}

export function savePendingGiftEffects(
  userId: string,
  pending: PendingGiftEffect[],
): void {
  try {
    localStorage.setItem(
      pendingKey(userId),
      JSON.stringify(pending.slice(-PENDING_LIMIT)),
    );
  } catch {
    /* 隐私模式 / 存储写满：只在本次会话内保留队列 */
  }
}

export function loadSeenGiftEffects(userId: string): string[] {
  try {
    return readIds(localStorage.getItem(seenKey(userId))).slice(-SEEN_LIMIT);
  } catch {
    return [];
  }
}

export function saveSeenGiftEffects(userId: string, seen: string[]): void {
  try {
    localStorage.setItem(seenKey(userId), JSON.stringify(seen.slice(-SEEN_LIMIT)));
  } catch {
    /* 忽略 */
  }
}

/** 一条礼物消息 → 一条待播请求；非礼物 / 老版本脏数据返回 null。 */
export function giftEffectFromMessage(
  message: Message,
  meId: string,
  senderName: string,
): PendingGiftEffect | null {
  if (message.type !== "gift" || message.senderId === meId) return null;
  const content = parseGiftMessageContent(message.content);
  if (!content?.giftId) return null;
  return {
    messageId: message.id,
    conversationId: message.conversationId,
    giftId: content.giftId,
    note: content.note ?? "",
    intimacy: Math.max(0, Math.floor(content.intimacy ?? 0)),
    senderName: senderName || "好友",
  };
}

/**
 * 打开会话拉历史后，从这批消息里挑出还没播过的礼物。
 *
 * 只补最近的 3 条，更早的静默标记为已播：用户离线很久再回来时，不能一进聊天
 * 就连放十几个动画。已经在待播队列里的不重复入队。
 */
export function collectUnseenGiftEffects(
  messages: Message[],
  meId: string,
  senderName: string,
  seenIds: Set<string>,
  pendingIds: Set<string>,
): { queue: PendingGiftEffect[]; skipIds: string[] } {
  const candidates = messages
    .filter(
      (message) =>
        message.type === "gift" &&
        message.senderId !== meId &&
        !message.recalledAt &&
        !seenIds.has(message.id) &&
        !pendingIds.has(message.id),
    )
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  // 最近的一批按「新 → 旧」播放：刚离线回来先看到最后送的那件礼物。
  const recent = candidates.slice(-3);
  const queue = recent
    .slice()
    .reverse()
    .map((message) => giftEffectFromMessage(message, meId, senderName))
    .filter((item): item is PendingGiftEffect => Boolean(item));
  return {
    queue,
    skipIds: candidates.slice(0, Math.max(0, candidates.length - 3)).map((m) => m.id),
  };
}
