/**
 * 心情目录：前后端共用。
 *
 * 服务端只保存心情的稳定 key（例如 "happy"）、可选配文和两个时间戳，具体的中文名、
 * emoji、分类和配色都从这里取；这样界面和接口不会出现“服务端认识、客户端不认识”的分叉。
 *
 * 心情 2.0（2026-11-11）：
 * - 目录从 7 种扩到 20 种，并且按「开心 / 平静 / 低落 / 烦躁」分类；
 * - 新增可选的一句話配文（MOOD_NOTE_MAX 个字，内容审核后随心情一起下发）；
 * - 新增心情历史 / 连续记录 / 最常出现心情的数据结构；
 * - 原有 7 个 key 的 label / emoji / 配色全部保持不变，老数据库和历史记录不需要迁移。
 */

/** 心情的情绪倾向：朋友侧用 negative 决定谁需要一句关心。 */
export type MoodTone = "positive" | "neutral" | "negative";

/** 四个心情分类；选择器分组、好友心情排序都按这个顺序。 */
export const MOOD_CATEGORIES = [
  { id: "joy", label: "开心", emoji: "☀️", tone: "positive" },
  { id: "calm", label: "平静", emoji: "🌿", tone: "neutral" },
  { id: "low", label: "低落", emoji: "🌧️", tone: "negative" },
  { id: "angry", label: "烦躁", emoji: "🔥", tone: "negative" },
] as const;

export type MoodCategory = (typeof MOOD_CATEGORIES)[number];
export type MoodCategoryId = MoodCategory["id"];

/**
 * 心情目录。
 *
 * 前 7 个是 1.0 就有的心情，key / label / emoji / 配色保持原样；
 * 新增的 13 个只扩充目录，不影响老数据。
 */
export const MOODS = [
  // ---------- 开心 ----------
  {
    key: "happy",
    label: "开心",
    emoji: "😊",
    category: "joy",
    color: "#96640F",
    background: "#FDF1D6",
    accent: "#D99A2B",
  },
  {
    key: "hopeful",
    label: "期待",
    emoji: "🤩",
    category: "joy",
    color: "#0E6684",
    background: "#E1F4FA",
    accent: "#3AA6C4",
  },
  {
    key: "excited",
    label: "兴奋",
    emoji: "🥳",
    category: "joy",
    color: "#A21CAF",
    background: "#FBE8FA",
    accent: "#D96BDB",
  },
  {
    key: "loved",
    label: "心动",
    emoji: "🥰",
    category: "joy",
    color: "#BE123C",
    background: "#FDE8EF",
    accent: "#F472A6",
  },
  {
    key: "content",
    label: "满足",
    emoji: "😌",
    category: "joy",
    color: "#166534",
    background: "#E7F6EC",
    accent: "#4ADE80",
  },
  {
    key: "proud",
    label: "得意",
    emoji: "😎",
    category: "joy",
    color: "#0F766E",
    background: "#E3F5F2",
    accent: "#2DD4BF",
  },

  // ---------- 平静 ----------
  {
    key: "calm",
    label: "平静",
    emoji: "🙂",
    category: "calm",
    color: "#334155",
    background: "#EEF2F7",
    accent: "#94A3B8",
  },
  {
    key: "relaxed",
    label: "放松",
    emoji: "🍃",
    category: "calm",
    color: "#3F6212",
    background: "#F0F6E3",
    accent: "#A3C957",
  },
  {
    key: "bored",
    label: "无聊",
    emoji: "😐",
    category: "calm",
    color: "#57534E",
    background: "#F1EFEC",
    accent: "#A8A29E",
  },
  {
    key: "focused",
    label: "专注",
    emoji: "🧐",
    category: "calm",
    color: "#1D4ED8",
    background: "#E8EEFD",
    accent: "#93B4F8",
  },

  // ---------- 低落 ----------
  {
    key: "lost",
    label: "失落",
    emoji: "😔",
    category: "low",
    color: "#475569",
    background: "#E9EEF4",
    accent: "#7B8CA3",
  },
  {
    key: "tired",
    label: "疲惫",
    emoji: "😪",
    category: "low",
    color: "#6B5E50",
    background: "#F3EEE7",
    accent: "#A38D74",
  },
  {
    key: "cry",
    label: "想哭",
    emoji: "😢",
    category: "low",
    color: "#4338CA",
    background: "#EAE8FC",
    accent: "#7770DE",
  },
  {
    key: "overwhelmed",
    label: "崩溃",
    emoji: "😫",
    category: "low",
    color: "#9F1239",
    background: "#FDE7EB",
    accent: "#D95575",
  },
  {
    key: "lonely",
    label: "孤独",
    emoji: "🥲",
    category: "low",
    color: "#6D28D9",
    background: "#F1EAFE",
    accent: "#A78BFA",
  },
  {
    key: "anxious",
    label: "焦虑",
    emoji: "😰",
    category: "low",
    color: "#1E40AF",
    background: "#E8EEFC",
    accent: "#7C9BF2",
  },
  {
    key: "sick",
    label: "不舒服",
    emoji: "🤒",
    category: "low",
    color: "#9A3412",
    background: "#FDECE5",
    accent: "#F0875F",
  },

  // ---------- 烦躁 ----------
  {
    key: "angry",
    label: "生气",
    emoji: "😠",
    category: "angry",
    color: "#B91C1C",
    background: "#FEE7E5",
    accent: "#E05B4E",
  },
  {
    key: "annoyed",
    label: "烦躁",
    emoji: "😤",
    category: "angry",
    color: "#C2410C",
    background: "#FFEDE4",
    accent: "#FB923C",
  },
  {
    key: "speechless",
    label: "无语",
    emoji: "😑",
    category: "angry",
    color: "#4B5563",
    background: "#EDEFF2",
    accent: "#9CA3AF",
  },
] as const;

export type MoodDefinition = (typeof MOODS)[number];
export type MoodKey = MoodDefinition["key"];

/**
 * 下发给客户端的心情展示信息（不含这次设置的时间）。
 *
 * 好友侧、历史日历、选择器预览都用同一份结构，客户端不需要再维护第二份
 * key → 文案 / 配色映射。
 */
export type MoodBadge = {
  key: MoodKey;
  label: string;
  emoji: string;
  category: MoodCategoryId;
  categoryLabel: string;
  tone: MoodTone;
  color: string;
  background: string;
  accent: string;
};

/** 当前心情：展示信息 + 可选配文 + 这次设置的时间。 */
export type UserMood = MoodBadge & {
  /** 可选的一句话配文（≤ MOOD_NOTE_MAX 个字），和心情一样只给好友看。 */
  note?: string;
  /** 设置心情的时间。 */
  setAt: number;
  /** 自动消失的时间（setAt + 12 小时）。 */
  expiresAt: number;
};

/** 心情日历里的一天。没有记录时 mood / setAt 都是 null。 */
export type MoodHistoryDay = {
  /** 服务器本地日历日，格式 YYYY-MM-DD。 */
  day: string;
  /** 这一天最后一次设置的心情；没有记录时为 null。 */
  mood: MoodBadge | null;
  note: string | null;
  setAt: number | null;
};

/** 心情日历的汇总统计。 */
export type MoodHistoryStats = {
  /** 本次窗口天数（1–MOOD_HISTORY_MAX_DAYS）。 */
  windowDays: number;
  /** 窗口内有记录的天数（同一天多次设置只算一天）。 */
  recordedDays: number;
  /** 连续记录天数：今天还没记录时从昨天往前算，避免早上打开就归零。 */
  streak: number;
  /** 窗口内出现最多的一天一种心情；没有记录时为 null。 */
  topMood: (MoodBadge & { count: number }) | null;
};

export type MoodHistory = {
  /** 从早到晚排列，最后一天是今天。 */
  days: MoodHistoryDay[];
  stats: MoodHistoryStats;
};

/** 心情从设置那一刻起保留 12 小时。 */
export const MOOD_DURATION_MS = 12 * 60 * 60 * 1000;

/** 一句话配文最多 30 个字；按 Unicode 字符数算，emoji 算 1 个。 */
export const MOOD_NOTE_MAX = 30;

/** 心情日历默认展示最近 14 天。 */
export const MOOD_HISTORY_DAYS = 14;

/** 接口允许请求的最大天数，避免一次拉太多历史。 */
export const MOOD_HISTORY_MAX_DAYS = 60;

const MOOD_BY_KEY = new Map<string, MoodDefinition>(
  MOODS.map((mood) => [mood.key, mood] as const),
);

const CATEGORY_BY_ID = new Map<string, MoodCategory>(
  MOOD_CATEGORIES.map((category) => [category.id, category] as const),
);

export function findMood(key: unknown): MoodDefinition | null {
  return typeof key === "string" ? MOOD_BY_KEY.get(key) ?? null : null;
}

export function isMoodKey(key: unknown): key is MoodKey {
  return findMood(key) !== null;
}

export function findMoodCategory(id: unknown): MoodCategory | null {
  return typeof id === "string" ? CATEGORY_BY_ID.get(id) ?? null : null;
}

/** 把目录里的定义转成下发结构；categoryLabel / tone 也在这里补齐。 */
export function moodBadge(definition: MoodDefinition): MoodBadge {
  const category = findMoodCategory(definition.category);
  return {
    key: definition.key,
    label: definition.label,
    emoji: definition.emoji,
    category: definition.category,
    categoryLabel: category?.label ?? "心情",
    tone: category?.tone ?? "neutral",
    color: definition.color,
    background: definition.background,
    accent: definition.accent,
  };
}

/** 按分类分组，给心情选择器的分类筛选和分组展示用。 */
export function moodGroups(): Array<{
  category: MoodCategory;
  moods: MoodDefinition[];
}> {
  return MOOD_CATEGORIES.map((category) => ({
    category,
    moods: MOODS.filter((mood) => mood.category === category.id),
  }));
}

/** 低落 / 烦躁归为“需要关心”；朋友心情面板据此把 TA 排到前面。 */
export function moodNeedsCare(
  mood: Pick<MoodBadge, "tone"> | null | undefined,
): boolean {
  return mood?.tone === "negative";
}

/** 按 Unicode 字符数数配文长度（emoji 算 1 个），前后端用同一套口径。 */
export function countMoodChars(text: string): number {
  return [...text].length;
}

/**
 * 清洗配文：只保留单行文本，折叠空白，去掉控制字符。
 *
 * 这里不做长度截断（服务端超长要返回 400、客户端输入框自己限制），
 * 也不做内容审核（服务端在接口层用 moderation.ts 统一处理）。
 */
export function sanitizeMoodNote(input: unknown): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2060\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
