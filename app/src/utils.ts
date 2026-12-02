import type { CallRecord } from "../../shared/callRecords.ts";
import type { Conversation } from "./types.ts";

export function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (diffDays === 0) {
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  }
  if (diffDays === 1) return "昨天";
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatClock(timestamp: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(timestamp));
}

export function dayKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function dayLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "昨天";
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, "0");
  const seconds = Math.floor(totalSeconds % 60)
    .toString()
    .padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** 通话记录标题：单聊 / 群聊分开。 */
export function callRecordTitle(record: CallRecord): string {
  if (record.group) return record.callType === "video" ? "群视频通话" : "群语音通话";
  return record.callType === "video" ? "视频通话" : "语音通话";
}

/** 通话记录气泡里的一行状态文案；时间点由消息本身的时间展示。 */
export function callRecordSummary(record: CallRecord): string {
  const people = record.group ? ` · ${record.participants ?? 1} 人` : "";
  switch (record.status) {
    case "answered":
      return `通话时长 ${formatDuration(record.duration)}${people}`;
    case "missed":
      return "未接听";
    case "rejected":
      return "已拒绝";
    case "busy":
      return "忙线未接";
    case "failed":
      return "未能接通";
    case "cancelled":
      return "已取消";
    case "interrupted":
      return record.duration > 0
        ? `通话中断 · ${formatDuration(record.duration)}${people}`
        : "通话中断";
    default:
      return "通话记录";
  }
}

export function truncate(text: string, length = 26): string {
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

/** 心情剩余时间：还剩 11 小时 58 分钟 / 还剩 3 分钟 / 即将消失。 */
export function formatMoodRemaining(expiresAt: number, now = Date.now()): string {
  const diff = expiresAt - now;
  if (diff <= 0) return "即将消失";
  const totalMinutes = Math.ceil(diff / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `还剩 ${hours} 小时 ${minutes} 分钟` : `还剩 ${hours} 小时`;
  }
  return `还剩 ${minutes} 分钟`;
}

/** 朋友圈里的相对时间：刚刚 / 12 分钟前 / 3 小时前 / 昨天 21:30 / 4 天前。 */
export function formatRelative(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 2 * day) return `昨天 ${formatClock(timestamp)}`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  return formatTime(timestamp);
}


/** 会话当前是否处于免打扰：限时免打扰到期后自动失效，不依赖服务端再刷新一次。 */
export function isConversationMuted(
  conversation: Pick<Conversation, "muted" | "muteUntil">,
  now = Date.now(),
): boolean {
  if (!conversation.muted) return false;
  return conversation.muteUntil === undefined || conversation.muteUntil > now;
}

/** 免打扰状态文案：永久免打扰 / 免打扰至今天 18:30。 */
export function muteStatusLabel(
  conversation: Pick<Conversation, "muted" | "muteUntil">,
  now = Date.now(),
): string {
  if (!isConversationMuted(conversation, now)) return "消息免打扰已关闭";
  if (conversation.muteUntil === undefined) return "永久免打扰";
  return `免打扰至 ${formatMuteUntil(conversation.muteUntil, now)}`;
}

/** 限时免打扰的结束时间：今天 18:30 / 明天 09:00 / 11月12日 09:00。 */
export function formatMuteUntil(timestamp: number, now = Date.now()): string {
  const target = new Date(timestamp);
  const today = new Date(now);
  const startOfToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  ).getTime();
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const diffDays = Math.round((startOfTarget - startOfToday) / 86_400_000);
  const clock = formatClock(timestamp);
  if (diffDays === 0) return `今天 ${clock}`;
  if (diffDays === 1) return `明天 ${clock}`;
  return `${target.getMonth() + 1}月${target.getDate()}日 ${clock}`;
}
