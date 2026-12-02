/**
 * 提醒中心：新功能上线提醒、纪念日/自定义提醒、特别关心。
 *
 * 服务端和客户端共用这里的类型与日期计算，避免「下一年」在不同时区里
 * 算出不同的日期。所有时间戳都是毫秒。
 */

export const REMINDER_TITLE_MAX = 60;
export const REMINDER_NOTE_MAX = 200;
/** 提醒最多可以设到 10 年后，避免误输入年份把定时器撑爆。 */
export const REMINDER_MAX_AHEAD_MS = 10 * 365 * 24 * 60 * 60 * 1000;
/** 新建提醒最早只能设到「现在」，留 1 分钟宽限方便测试与补录。 */
export const REMINDER_PAST_GRACE_MS = 60 * 1000;

export const ANNOUNCEMENT_VERSION_MAX = 24;
export const ANNOUNCEMENT_TITLE_MAX = 60;
export const ANNOUNCEMENT_ITEMS_MAX = 8;
export const ANNOUNCEMENT_ITEM_MAX = 120;

export type ReminderKind = "custom" | "anniversary" | "birthday";
export type ReminderRepeat = "none" | "yearly";

export type Reminder = {
  id: string;
  title: string;
  note: string;
  kind: ReminderKind;
  repeat: ReminderRepeat;
  /** 第一次提醒的时间（年复一年的提醒以它为锚点保存月/日/时刻）。 */
  dueAt: number;
  /** 下一次应该提醒的时间：年复一年会顺延；已提醒的一次性提醒仍是 dueAt。 */
  nextAt: number;
  lastFiredAt?: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
};

/**
 * 公告受众：
 * - `all`：所有人可见的普通更新；
 * - `internal`：内部更新，只有管理员可见（普通用户看不到，也不计入未读）。
 */
export type AnnouncementAudience = "all" | "internal";

export type Announcement = {
  id: string;
  version: string;
  title: string;
  items: string[];
  audience: AnnouncementAudience;
  publishedAt: number;
  read: boolean;
  readAt?: number;
};

export type ReminderCenterCounts = {
  /** 未读的新功能公告数量。 */
  updates: number;
  /** 到点但还没提醒的提醒数量。 */
  reminders: number;
  /** 特别关心会话里的未读消息数量。 */
  priority: number;
  total: number;
};

export function addYears(timestamp: number, years: number): number {
  const date = new Date(timestamp);
  date.setFullYear(date.getFullYear() + years);
  return date.getTime();
}

/**
 * 从锚点时间开始，找出严格晚于 `after` 的下一次「每年同一天同一时刻」。
 * 2 月 29 日在平年会落到 3 月 1 日（JS Date 的行为），可以接受。
 */
export function nextYearlyAfter(anchor: number, after: number): number {
  let candidate = anchor;
  let guard = 0;
  while (candidate <= after && guard < 400) {
    candidate = addYears(candidate, 1);
    guard += 1;
  }
  return candidate;
}

/** 把提醒的下一次触发时间算出来（服务端返回、客户端显示都用这一份规则）。 */
export function computeNextAt(params: {
  dueAt: number;
  repeat: ReminderRepeat;
  lastFiredAt?: number;
  now?: number;
}): number {
  const { dueAt, repeat, lastFiredAt } = params;
  if (repeat !== "yearly") return dueAt;
  const lastFired = lastFiredAt ?? 0;
  let candidate = nextYearlyAfter(dueAt, lastFired);
  // 已经提醒过之后，错过多年的旧提醒不补发多轮，直接顺延到下一个未来时刻。
  if (lastFired > 0) {
    const now = params.now ?? Date.now();
    candidate = nextYearlyAfter(candidate, now);
  }
  return candidate;
}

/** 一次性提醒是否已经提醒过。 */
export function isReminderFired(reminder: Pick<Reminder, "repeat" | "dueAt" | "lastFiredAt">): boolean {
  return Boolean(reminder.lastFiredAt && reminder.lastFiredAt >= reminder.dueAt);
}

/** 提醒是否到了该弹通知的时间（年复一年的提醒按 nextAt 判断）。 */
export function isReminderDue(reminder: Reminder, now = Date.now()): boolean {
  if (!reminder.enabled) return false;
  if (reminder.nextAt > now) return false;
  if (reminder.repeat !== "yearly") {
    return !isReminderFired(reminder);
  }
  return !reminder.lastFiredAt || reminder.lastFiredAt < reminder.nextAt;
}

/**
 * 纪念日：取今年（或明年）的纪念日当天 09:00，作为提醒时间。
 * date 是 `YYYY-MM-DD`，按本地时区解释。
 */
export function nextAnniversaryAt(
  date: string,
  now = Date.now(),
  hour = 9,
): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return null;
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const current = new Date(now);
  let year = current.getFullYear();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidate = new Date(year, month, day, hour, 0, 0, 0).getTime();
    if (Number.isFinite(candidate) && candidate > now) return candidate;
    year += 1;
  }
  return null;
}

/** 距离下一次提醒还有多久，用于列表里的「3 天后」「2 小时后」。 */
export function formatReminderDistance(target: number, now = Date.now()): string {
  const diff = target - now;
  const abs = Math.abs(diff);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (abs < minute) return diff >= 0 ? "马上" : "刚刚过期";
  if (abs < hour) {
    const value = Math.max(1, Math.round(abs / minute));
    return diff >= 0 ? `${value} 分钟后` : `已过期 ${value} 分钟`;
  }
  if (abs < day) {
    const value = Math.round(abs / hour);
    return diff >= 0 ? `${value} 小时后` : `已过期 ${value} 小时`;
  }
  if (abs < 30 * day) {
    const value = Math.round(abs / day);
    return diff >= 0 ? `${value} 天后` : `已过期 ${value} 天`;
  }
  const value = Math.round(abs / (30 * day));
  return diff >= 0 ? `${value} 个月后` : `已过期 ${value} 个月`;
}
