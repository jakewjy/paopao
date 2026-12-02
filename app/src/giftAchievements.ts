/**
 * 礼物成就（2026-11-30）：由 `GET /api/gifts/achievements` 的统计推导，纯客户端规则。
 *
 * - 送出 / 收到各三档（1 / 10 / 50 份）；
 * - 解锁状态用 localStorage 记录「已提示过」的成就 id，只在第一次达成时弹提示；
 * - 文案刻意温和，不制造「必须送礼物」的压力（和这个 App 的整体气质一致）。
 */
import type { GiftUserStats } from "../../shared/gifts.ts";

export type GiftAchievementKind = "sent" | "received";

export type GiftAchievement = {
  id: string;
  kind: GiftAchievementKind;
  title: string;
  emoji: string;
  hint: string;
  goal: number;
  current: number;
  unlocked: boolean;
};

const STORAGE_KEY = "paopao:gift-achievements-seen";

const DEFS: Array<{
  id: string;
  kind: GiftAchievementKind;
  goal: number;
  title: string;
  emoji: string;
  hint: string;
}> = [
  { id: "sent-1", kind: "sent", goal: 1, title: "第一份心意", emoji: "🎀", hint: "送出第一份礼物" },
  { id: "sent-10", kind: "sent", goal: 10, title: "送礼常客", emoji: "🎁", hint: "累计送出 10 份礼物" },
  { id: "sent-50", kind: "sent", goal: 50, title: "心意制造机", emoji: "💝", hint: "累计送出 50 份礼物" },
  { id: "received-1", kind: "received", goal: 1, title: "被惦记着", emoji: "💌", hint: "收到第一份礼物" },
  { id: "received-10", kind: "received", goal: 10, title: "小有人气", emoji: "🌟", hint: "累计收到 10 份礼物" },
  { id: "received-50", kind: "received", goal: 50, title: "团宠本人", emoji: "👑", hint: "累计收到 50 份礼物" },
];

/** 从统计推导出全部成就（含未解锁的进度）。 */
export function giftAchievements(stats: GiftUserStats | null): GiftAchievement[] {
  return DEFS.map((def) => {
    const current = stats
      ? def.kind === "sent"
        ? stats.sent
        : stats.received
      : 0;
    return {
      ...def,
      current,
      unlocked: current >= def.goal,
    };
  });
}

/** 已解锁但还没提示过的成就（用于「解锁成就」轻提示）。 */
export function newlyUnlockedAchievements(
  stats: GiftUserStats | null,
): GiftAchievement[] {
  if (!stats) return [];
  const all = giftAchievements(stats);
  const seen = readSeen();
  return all.filter((item) => item.unlocked && !seen.includes(item.id));
}

/** 标记这些成就已经提示过。 */
export function markAchievementsSeen(ids: string[]): void {
  if (ids.length === 0) return;
  try {
    const seen = readSeen();
    const next = Array.from(new Set([...seen, ...ids]));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式忽略 */
  }
}

function readSeen(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/** 未解锁成就的占位图标（锁）——和其它 App 的成就面板一致。 */
export const GIFT_ACHIEVEMENT_EMOJI_FALLBACK = "🔒";
