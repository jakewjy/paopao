/**
 * 泡泡 · 好友礼物与亲密度（前后端唯一事实来源）。
 *
 * 产品规则（GIFT_INTIMACY_SPEC.md / dsh-scratchpad/gift-intimacy-contract.md）：
 * - 只有「好友」之间能互赠礼物：好友 = 有单聊会话、且彼此没有拉黑；不能送自己、不能送 AI 助手账号；
 * - 礼物用泡泡币买：价格由本文件的礼物目录写死，服务端权威扣费，余额不足整笔失败；
 * - 每送出一件礼物，给「这一对好友」增加对应亲密度：**双向累计**，A→B 和 B→A 加在同一个数上；
 * - 每对好友每天最多增加 GIFT_DAILY_CAP 点亲密度（按北京时间自然日，和金币每日上限同一口径），
 *   当天加满后不能再送（避免为了刷亲密度无限砸币）；
 * - 亲密度只增不减、不过期；等级由累计值换算，和关系模式（情侣 / 兄弟 / 闺蜜…）无关；
 * - 送礼会往单聊里写一条 `type: "gift"` 的礼物消息，content 是 GiftMessageContent JSON。
 */
import { coinDayKey } from "./coins.ts";

/* -------------------------------------------------------------------------- */
/* 礼物目录                                                                    */
/* -------------------------------------------------------------------------- */

export type GiftDefinition = {
  /** 稳定 id（存进 gifts 表，改 id 会破坏历史记录，不要改）。 */
  id: string;
  /** 展示名（2–4 字，礼物卡片和消息摘要里用）。 */
  name: string;
  /** 展示 emoji（卡片主视觉；不依赖图片资源）。 */
  emoji: string;
  /** 价格（泡泡币），服务端权威扣费。 */
  price: number;
  /** 送出后给这对好友增加的亲密度。 */
  intimacy: number;
  /** 卡片主色（固定 hex，深浅色主题下都用作点缀色 / 渐变起点）。 */
  accent: string;
  /** 卡片底色（浅色纸感，深色主题下客户端再混入 surface）。 */
  tint: string;
  /** 一句话文案（礼物卡片副标题）。 */
  caption: string;
};

/**
 * 礼物目录：按价格从低到高排，越贵的礼物亲密度越高（约 1 币 ≈ 0.2 亲密度）。
 * 首屏 10 件就够；以后加礼物往数组里追加即可，历史记录按 id 找名字。
 */
export const GIFT_CATALOG: readonly GiftDefinition[] = [
  {
    id: "daisy",
    name: "小雏菊",
    emoji: "🌼",
    price: 10,
    intimacy: 2,
    accent: "#E8A33D",
    tint: "#FFF6E3",
    caption: "路过花店时想起你",
  },
  {
    id: "candy",
    name: "星星糖",
    emoji: "🍬",
    price: 20,
    intimacy: 4,
    accent: "#E06A9B",
    tint: "#FFEBF3",
    caption: "分你一颗甜",
  },
  {
    id: "milktea",
    name: "热奶茶",
    emoji: "🧋",
    price: 30,
    intimacy: 6,
    accent: "#B07A4B",
    tint: "#F8EDDF",
    caption: "三分糖，去冰",
  },
  {
    id: "rose",
    name: "玫瑰",
    emoji: "🌹",
    price: 50,
    intimacy: 10,
    accent: "#D34E68",
    tint: "#FFE4E9",
    caption: "今天也很想你",
  },
  {
    id: "cake",
    name: "生日蛋糕",
    emoji: "🎂",
    price: 88,
    intimacy: 18,
    accent: "#C4824E",
    tint: "#FFF1DE",
    caption: "每个生日都想在场",
  },
  {
    id: "firework",
    name: "烟花",
    emoji: "🎆",
    price: 128,
    intimacy: 26,
    accent: "#7463D6",
    tint: "#EEEBFF",
    caption: "把今晚的夜空送给你",
  },
  {
    id: "heartbox",
    name: "心意礼盒",
    emoji: "💝",
    price: 188,
    intimacy: 38,
    accent: "#D1488C",
    tint: "#FFE5F2",
    caption: "里面装了一整颗心",
  },
  {
    id: "teddy",
    name: "抱抱熊",
    emoji: "🧸",
    price: 288,
    intimacy: 58,
    accent: "#A97C50",
    tint: "#F8ECDD",
    caption: "我不在的时候让它陪你",
  },
  {
    id: "castle",
    name: "泡泡城堡",
    emoji: "🏰",
    price: 520,
    intimacy: 104,
    accent: "#5B8DEF",
    tint: "#E7EFFF",
    caption: "给我们的关系盖一座城堡",
  },
  {
    id: "promise",
    name: "永恒之约",
    emoji: "💍",
    price: 1314,
    intimacy: 263,
    accent: "#C9A227",
    tint: "#FFF8DC",
    caption: "一生只送一次的那种",
  },
] as const;

/** 礼物 id → 目录；不存在返回 null（历史记录里的礼物可能已下架）。 */
export function giftById(id: string): GiftDefinition | null {
  return GIFT_CATALOG.find((gift) => gift.id === id) ?? null;
}

/** 按 id 取展示名；找不到时回退成礼物 id（历史消息容错）。 */
export function giftNameOf(id: string): string {
  return giftById(id)?.name ?? id;
}

/** 按 id 取 emoji；找不到时回退成通用礼物表情。 */
export function giftEmojiOf(id: string): string {
  return giftById(id)?.emoji ?? "🎁";
}

/** 最便宜的礼物价格 / 最贵的礼物价格（客户端做「还差多少币」文案与测试断言用）。 */
export const GIFT_MIN_PRICE = Math.min(...GIFT_CATALOG.map((g) => g.price));
export const GIFT_MAX_PRICE = Math.max(...GIFT_CATALOG.map((g) => g.price));

/* -------------------------------------------------------------------------- */
/* 祝福语与频次                                                                */
/* -------------------------------------------------------------------------- */

/** 祝福语最多几个字（按 Unicode 码点，中文 / emoji 都算 1 个）。 */
export const GIFT_NOTE_MAX = 30;

/**
 * 每对好友每天最多增加的亲密度（北京时间 0 点重置，和金币每日上限同口径）。
 * 2026-12-01 从 100 上调到 300：礼物单价 / 单件亲密度不变，只是每天能多送几件。
 */
export const GIFT_DAILY_CAP = 300;

/** 礼物面板里「和 TA 的最近礼物」最多返回多少条。 */
export const GIFT_HISTORY_PAGE_SIZE = 10;

/** 礼物总览里「最近礼物」最多返回多少条。 */
export const GIFT_RECENT_MAX = 20;

/** 送礼物限流：每人每分钟最多送多少件（防连点 / 脚本刷亲密度）。 */
export const GIFT_SEND_PER_MINUTE = 20;

/* -------------------------------------------------------------------------- */
/* 送礼附赠泡泡币（用户之间互赠；见 GIFT_COIN_TRANSFER_SPEC.md）                 */
/* -------------------------------------------------------------------------- */

/** 单次送礼最少附赠多少泡泡币（留空 / 0 表示不附赠）。 */
export const GIFT_COIN_MIN = 1;

/** 单次送礼最多附赠多少泡泡币（和礼物目录最贵的「永恒之约」同价）。 */
export const GIFT_COIN_MAX = 1_314;

/** 每个用户每个北京自然日最多送出 / 最多收到多少附赠泡泡币。 */
export const GIFT_COIN_DAILY_CAP = 1_314;

/**
 * 附赠金额归一：缺省 / 空串 / 非法 / 0 都归一成 0（= 不附赠）；
 * 合法数字向下取整。真正给用户看的错误文案走 validateGiftCoinAmount。
 */
export function normalizeGiftCoinAmount(raw: unknown): number {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw === "string" && raw.trim() === "") return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/**
 * 校验附赠金额：选填，空 / 0 合法；否则必须是 1–GIFT_COIN_MAX 的整数。
 * 返回错误文案（给用户看），合法返回 null。
 */
export function validateGiftCoinAmount(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  if (typeof raw !== "number" && typeof raw !== "string") {
    return "附赠泡泡币格式不正确";
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) return "附赠泡泡币格式不正确";
  if (!Number.isInteger(value)) return "附赠泡泡币必须是整数";
  if (value < 0) return "附赠泡泡币不能小于 0";
  if (value === 0) return null;
  if (value < GIFT_COIN_MIN) return `一次至少附赠 ${GIFT_COIN_MIN} 泡泡币`;
  if (value > GIFT_COIN_MAX) return `一次最多附赠 ${GIFT_COIN_MAX} 泡泡币`;
  return null;
}

/** 祝福语清洗：去首尾空白、折叠连续空白、去掉控制字符；不做静默截断。 */
export function normalizeGiftNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 校验祝福语：可以为空（选填）；超过 GIFT_NOTE_MAX 个字报错。返回错误文案 / null=合法。 */
export function validateGiftNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "祝福语格式不正确";
  const cleaned = normalizeGiftNote(raw);
  if (giftCharLength(cleaned) > GIFT_NOTE_MAX) {
    return `祝福语最多 ${GIFT_NOTE_MAX} 个字`;
  }
  return null;
}

/** 按码点数字数（一个汉字 / emoji 都算 1 个）。 */
export function giftCharLength(value: string): number {
  return Array.from(value).length;
}

/* -------------------------------------------------------------------------- */
/* 亲密度等级                                                                  */
/* -------------------------------------------------------------------------- */

export type IntimacyLevelSpec = {
  /** 1–7。 */
  level: number;
  /** 等级名（初识 / 熟络 / 默契 / 亲密 / 知己 / 挚友 / 灵魂之交）。 */
  name: string;
  /** 等级图标（emoji，聊天头部徽章和礼物面板用）。 */
  icon: string;
  /** 达到这一级所需的累计亲密度。 */
  start: number;
  /** 下一级起点；满级为 null。 */
  nextAt: number | null;
};

/**
 * 亲密度等级表（唯一事实来源，服务端不下发另一份）。
 * 阈值取整：0 / 20 / 60 / 140 / 300 / 600 / 1200，
 * 按礼物目录算，最便宜的小雏菊 +2，送 10 天（每天 5 朵）能到「熟络」。
 */
export const INTIMACY_LEVELS: readonly IntimacyLevelSpec[] = [
  { level: 1, name: "初识", icon: "🌱", start: 0, nextAt: 20 },
  { level: 2, name: "熟络", icon: "🌤️", start: 20, nextAt: 60 },
  { level: 3, name: "默契", icon: "✨", start: 60, nextAt: 140 },
  { level: 4, name: "亲密", icon: "💛", start: 140, nextAt: 300 },
  { level: 5, name: "知己", icon: "💖", start: 300, nextAt: 600 },
  { level: 6, name: "挚友", icon: "💎", start: 600, nextAt: 1200 },
  { level: 7, name: "灵魂之交", icon: "👑", start: 1200, nextAt: null },
] as const;

/** 亲密度满级后继续累计的上限（防止整数无限增长；到上限后照常能送，只是不再加）。 */
export const INTIMACY_MAX_TOTAL = 99999;

/**
 * 按累计亲密度换算等级 / 进度。
 * @returns level、等级名、当前等级起点、下一级起点（满级 null）、
 *          距下一级还差多少（满级 0）、当前等级内进度 0..1（满级 1，保留 2 位小数）。
 */
export function intimacyStatus(total: number): {
  total: number;
  level: number;
  levelName: string;
  levelIcon: string;
  currentLevelAt: number;
  nextLevelAt: number | null;
  remaining: number;
  progress: number;
} {
  const value = Math.max(0, Math.min(INTIMACY_MAX_TOTAL, Math.floor(Number(total) || 0)));
  let spec = INTIMACY_LEVELS[0];
  for (const candidate of INTIMACY_LEVELS) {
    if (value >= candidate.start) spec = candidate;
    else break;
  }
  const nextAt = spec.nextAt;
  if (nextAt === null) {
    return {
      total: value,
      level: spec.level,
      levelName: spec.name,
      levelIcon: spec.icon,
      currentLevelAt: spec.start,
      nextLevelAt: null,
      remaining: 0,
      progress: 1,
    };
  }
  const span = Math.max(1, nextAt - spec.start);
  const progress = Math.round(((value - spec.start) / span) * 100) / 100;
  return {
    total: value,
    level: spec.level,
    levelName: spec.name,
    levelIcon: spec.icon,
    currentLevelAt: spec.start,
    nextLevelAt: nextAt,
    remaining: Math.max(0, nextAt - value),
    progress: Math.max(0, Math.min(1, progress)),
  };
}

/** 完整等级名，例如「Lv.3 默契」；礼物卡片 / 聊天头部徽章直接用。 */
export function intimacyLevelLabel(level: number, levelName: string): string {
  return `Lv.${level} ${levelName}`;
}

/* -------------------------------------------------------------------------- */
/* 好友对与北京时间自然日                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 一对好友的稳定 key：两个 user id 排序后用 ":" 拼起来。
 * A→B 与 B→A 算同一对，亲密度累计到同一个数上。
 */
export function giftPairKey(a: string, b: string): string {
  const [low, high] = [String(a), String(b)].sort();
  return `${low}:${high}`;
}

/** 「今天」的键（北京时间自然日，和金币每日上限同一口径）。 */
export function giftDayKey(now: number = Date.now()): string {
  return coinDayKey(now);
}

function safeNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/* -------------------------------------------------------------------------- */
/* 数据结构（HTTP / WebSocket / 客户端共用）                                     */
/* -------------------------------------------------------------------------- */

/** 一对好友的亲密度快照（已按「当前查看者」套好备注名 / 头像）。 */
export type GiftFriendIntimacy = {
  /** 好友 user id。 */
  userId: string;
  /** 展示名：有备注时就是备注名。 */
  name: string;
  /** 头像底色（客户端的 monogram 头像用）。 */
  avatarColor: string;
  /** 自定义头像（有就显示图片）。 */
  avatarUrl?: string;
  /** 当前查看者给 TA 设置的备注（没设置为空）。 */
  remark?: string;
  /** 累计亲密度（双向累计）。 */
  total: number;
  /** 等级 1–7。 */
  level: number;
  levelName: string;
  levelIcon: string;
  /** 当前等级起点。 */
  currentLevelAt: number;
  /** 下一等级起点；满级 null。 */
  nextLevelAt: number | null;
  /** 距下一级还差多少；满级 0。 */
  remaining: number;
  /** 当前等级内进度 0..1。 */
  progress: number;
  /** 今天在这对好友上已经增加的亲密度。 */
  todayGained: number;
  /** 今天还能增加多少；0 = 今天加满了，今天不能再送。 */
  todayRemaining: number;
  /** 每天上限（= GIFT_DAILY_CAP，下发给客户端，文案不写死）。 */
  dailyCap: number;
};

/** 一条礼物记录（送礼 / 收礼）。 */
export type GiftRecord = {
  id: string;
  giftId: string;
  giftName: string;
  emoji: string;
  price: number;
  /** 这条礼物给这对好友增加的亲密度。 */
  intimacy: number;
  /** 送出这件礼物时附赠给收礼人的泡泡币；0 = 没有附赠（旧记录默认 0）。 */
  coinAmount: number;
  note: string;
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  /** 相对「当前查看者」的方向：sent = 我送的，received = 我收到的。 */
  direction: "sent" | "received";
  createdAt: number;
};

/** GET /api/gifts/summary 的响应：礼物中心首屏一次拿齐。 */
export type GiftSummary = {
  /** 我的金币名称（默认「泡泡币」，用户可自定义）。 */
  coinName: string;
  /** 我的当前余额。 */
  balance: number;
  /** 每对好友每天最多增加的亲密度。 */
  dailyCap: number;
  /** 全部好友（不含拉黑 / 不含 AI 账号），按累计亲密度从高到低。 */
  friends: GiftFriendIntimacy[];
  /** 我参与的最近礼物（送出的 + 收到的，按时间倒序，最多 GIFT_RECENT_MAX 条）。 */
  recent: GiftRecord[];
  /** 我一共送出过多少件礼物。 */
  sentCount: number;
  /** 我一共收到过多少件礼物。 */
  receivedCount: number;
  /** 单次最少附赠泡泡币（= GIFT_COIN_MIN）。 */
  coinGiftMin: number;
  /** 单次最多附赠泡泡币（= GIFT_COIN_MAX）。 */
  coinGiftMax: number;
  /** 每人每天送出 / 收到附赠的上限（= GIFT_COIN_DAILY_CAP）。 */
  coinGiftDailyCap: number;
  /** 我今天已经附赠出去的泡泡币合计（北京时间自然日）。 */
  coinSentToday: number;
  /** 我今天还能附赠出去多少；0 = 今天的赠送额度用完了。 */
  coinSentRemaining: number;
};

/** GET /api/gifts/friends/:userId 的响应。 */
export type GiftFriendDetail = {
  friend: GiftFriendIntimacy;
  /** 我和 TA 的最近礼物（两个方向合并，按时间倒序，最多 GIFT_HISTORY_PAGE_SIZE 条）。 */
  records: GiftRecord[];
};

/** POST /api/gifts/send 的请求体。 */
export type GiftSendInput = {
  /** 收礼好友的 user id。 */
  toUserId: string;
  /** 礼物 id（GIFT_CATALOG 里的 id）。 */
  giftId: string;
  /** 祝福语（选填，≤GIFT_NOTE_MAX 字）。 */
  note?: string;
  /**
   * 附赠给收礼人的泡泡币（选填）：0 / 省略 = 不附赠；
   * 否则必须是 1–GIFT_COIN_MAX 的整数，且受双方每日上限约束。
   * 礼物价照旧扣、附赠从送礼人余额转到收礼人余额（GIFT_COIN_TRANSFER_SPEC.md）。
   */
  coinAmount?: number;
};

/**
 * 礼物消息（`type: "gift"`）的 content 结构。
 * 送礼成功后服务端往单聊里写一条，双方聊天框都渲染成礼物卡片。
 */
export type GiftMessageContent = {
  giftId: string;
  giftName: string;
  emoji: string;
  price: number;
  /** 这条礼物增加的亲密度。 */
  intimacy: number;
  /** 送出时附赠给收礼人的泡泡币；0 = 没有附赠（老消息 / 老客户端容错）。 */
  coinAmount: number;
  note: string;
  /** 送出后这对好友的累计亲密度。 */
  total: number;
  /** 送出后的等级。 */
  level: number;
  levelName: string;
  levelIcon: string;
};

/** GET /api/gifts/achievements：我的礼物统计（礼物成就 / 头像徽章都用它）。 */
export type GiftUserStats = {
  sent: number;
  received: number;
  /** 收到最多的礼物（最多 3 个，按次数降序）。 */
  topReceived: Array<{ giftId: string; count: number }>;
};

/** GET /api/gifts/badges：某个用户「收到最多的礼物」徽章（头像旁边显示）。 */
export type GiftBadge = {
  count: number;
  giftId: string;
};

/** 礼物消息的最小形状（服务端返回 + 客户端插入聊天用；完整 Message 类型在 app/src/types.ts）。 */
export type GiftChatMessage = {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string;
  type: "gift";
  content: string;
  createdAt: number;
};

/** POST /api/gifts/send 的响应。 */
export type GiftSendResult = {
  /** 这条礼物记录（direction 固定 sent）。 */
  gift: GiftRecord;
  /** 已写入单聊的礼物消息（客户端直接插进消息列表，靠 id 去重）。 */
  message: GiftChatMessage;
  /** 送出后我和 TA 的亲密度快照。 */
  intimacy: GiftFriendIntimacy;
  /** 送出后我的余额。 */
  balance: number;
  /** 我的金币名称。 */
  coinName: string;
  /** 本次实际附赠给收礼人的泡泡币；0 = 没有附赠。 */
  coinAmount: number;
};

/** 亲密度变化时服务端通过 WebSocket 推给双方的事件（friend 已按收件人套好备注）。 */
export type IntimacyUpdatedEvent = {
  type: "intimacy:updated";
  /** 变化后的这对好友快照。 */
  friend: GiftFriendIntimacy;
  /** 本次变化量：送礼是礼物亲密度（正数）；审核员恢复亲密度时可能为负数。 */
  delta: number;
  /** 这次变化来自谁：送礼时是送礼人；审核员调整时是审核员（user id）。 */
  giftFromUserId: string;
  /** 变化来源；老事件（送礼）没有这个字段，按 "gift" 处理。 */
  reason?: "gift" | "admin_add" | "admin_restore";
};

/* -------------------------------------------------------------------------- */
/* 审核员调整亲密度（ADMIN_INTIMACY_SPEC.md）                                    */
/* -------------------------------------------------------------------------- */
// 亲密度本来只增不减；审核员是唯一例外：可以「增加」（补偿）或「恢复」
// （把累计值直接改成指定值，用于找回被误清 / 改坏的历史数据）。
// 两种方式都不产生礼物、不扣币、不写礼物消息，只改 gift_intimacy + 审计表。

/** 审核员「增加亲密度」一次至少加多少。 */
export const ADMIN_INTIMACY_ADD_MIN = 1;
/** 单次调整数值的上限，同时也是累计亲密度上限（= INTIMACY_MAX_TOTAL）。 */
export const ADMIN_INTIMACY_MAX = INTIMACY_MAX_TOTAL;
/** 调整备注最多几个字（只写审核记录，不进聊天）。 */
export const ADMIN_INTIMACY_NOTE_MAX = 30;
/** 审核中心「最近调整」每页条数。 */
export const ADMIN_INTIMACY_PAGE_SIZE = 20;
/** 调整限流：每个审核员每分钟最多调整多少次。 */
export const ADMIN_INTIMACY_PER_MINUTE = 60;

/** 审核员调整亲密度的两种方式。 */
export type AdminIntimacyMode = "add" | "restore";

/** 校验调整方式；合法返回 null。 */
export function validateAdminIntimacyMode(raw: unknown): string | null {
  return raw === "add" || raw === "restore" ? null : "调整方式不正确";
}

/**
 * 校验调整数值：
 * - add：1–ADMIN_INTIMACY_MAX 的整数（在原值上增加，超过上限按 INTIMACY_MAX_TOTAL 封顶）；
 * - restore：0–ADMIN_INTIMACY_MAX 的整数（直接恢复成这个累计值，可升可降）。
 * 返回错误文案（给审核员看），合法返回 null。
 */
export function validateAdminIntimacyAmount(
  mode: AdminIntimacyMode,
  raw: unknown,
): string | null {
  if (raw === undefined || raw === null) {
    return mode === "add" ? "请输入要增加的亲密度" : "请输入要恢复到的亲密度";
  }
  if (typeof raw !== "number" && typeof raw !== "string") {
    return "亲密度格式不正确";
  }
  if (typeof raw === "string" && raw.trim() === "") {
    return mode === "add" ? "请输入要增加的亲密度" : "请输入要恢复到的亲密度";
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) return "亲密度格式不正确";
  if (!Number.isInteger(value)) return "亲密度必须是整数";
  if (mode === "add" && value < ADMIN_INTIMACY_ADD_MIN) {
    return `一次至少增加 ${ADMIN_INTIMACY_ADD_MIN} 点亲密度`;
  }
  if (mode === "restore" && value < 0) return "亲密度不能小于 0";
  if (value > ADMIN_INTIMACY_MAX) {
    return `一次最多调整 ${ADMIN_INTIMACY_MAX} 点亲密度`;
  }
  return null;
}

/** 已通过校验的调整数值取整（兜底防御；服务端以 validateAdminIntimacyAmount 为准）。 */
export function normalizeAdminIntimacyAmount(raw: unknown): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** 备注清洗：去首尾空白、折叠连续空白、去掉控制字符；不做静默截断。 */
export function normalizeAdminIntimacyNote(raw: unknown): string {
  return normalizeGiftNote(raw);
}

/** 校验备注：可以为空（选填）；超过 ADMIN_INTIMACY_NOTE_MAX 个字报错。 */
export function validateAdminIntimacyNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "备注格式不正确";
  const cleaned = normalizeAdminIntimacyNote(raw);
  if (giftCharLength(cleaned) > ADMIN_INTIMACY_NOTE_MAX) {
    return `备注最多 ${ADMIN_INTIMACY_NOTE_MAX} 个字`;
  }
  return null;
}

/** 审核员视角的轻量用户（含完整手机号，仅审核员可见）。 */
export type AdminIntimacyUser = {
  id: string;
  name: string;
  phone: string;
  avatarColor: string;
  avatarUrl?: string;
  isAdmin: boolean;
};

/** POST /api/admin/intimacy 的请求体。 */
export type AdminIntimacyAdjustInput = {
  userAId: string;
  userBId: string;
  mode: AdminIntimacyMode;
  /** add = 增加多少点（1–ADMIN_INTIMACY_MAX）；restore = 恢复到的累计值（0–ADMIN_INTIMACY_MAX）。 */
  amount: number;
  /** 备注（选填，≤ADMIN_INTIMACY_NOTE_MAX 字，只写审核记录）。 */
  note?: string;
};

/**
 * 一对用户的亲密度快照（审核员视角）：
 * 不要求是好友、不套任何人的备注，只用于审核中心展示与调整。
 */
export type AdminIntimacyPair = {
  pairKey: string;
  /** 按 user id 排序后的第一个用户。 */
  userA: AdminIntimacyUser;
  /** 按 user id 排序后的第二个用户。 */
  userB: AdminIntimacyUser;
  total: number;
  level: number;
  levelName: string;
  levelIcon: string;
  currentLevelAt: number;
  nextLevelAt: number | null;
  remaining: number;
  progress: number;
  todayGained: number;
  dailyCap: number;
  /** 两人当前是否有单聊（好友）；不是好友也能调整，亲密度会保留。 */
  friend: boolean;
  /** 两人之间是否有任意方向拉黑。 */
  blocked: boolean;
  /** 累计亲密度上限（= ADMIN_INTIMACY_MAX）。 */
  maxTotal: number;
};

/** 一条审核员亲密度调整记录（审计用，不写聊天）。 */
export type AdminIntimacyAdjustment = {
  id: string;
  adminUserId: string;
  adminName: string;
  pairKey: string;
  userAId: string;
  userAName: string;
  userBId: string;
  userBName: string;
  mode: AdminIntimacyMode;
  /** add = 实际增加的亲密度（封顶后可能小于请求值）；restore = 恢复到的累计值。 */
  amount: number;
  beforeTotal: number;
  afterTotal: number;
  note: string;
  createdAt: number;
};

/** POST /api/admin/intimacy 的响应。 */
export type AdminIntimacyAdjustResult = {
  /** 调整后的两人亲密度快照。 */
  pair: AdminIntimacyPair;
  adjustment: AdminIntimacyAdjustment;
};

/** GET /api/admin/intimacy/adjustments 的响应。 */
export type AdminIntimacyHistory = {
  adjustments: AdminIntimacyAdjustment[];
  /** 下一页游标（上一页最后一条的 created_at）；没有更多时不返回。 */
  before?: number;
};

/* -------------------------------------------------------------------------- */
/* 解析 / 展示辅助                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 解析礼物消息 content（脏数据 / 老版本返回 null，客户端降级成「收到一个礼物」）。
 */
export function parseGiftMessageContent(raw: string): GiftMessageContent | null {
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const giftId = typeof parsed.giftId === "string" ? parsed.giftId : "";
  if (!giftId) return null;
  const total = safeNumber(parsed.total);
  const status = intimacyStatus(total);
  return {
    giftId,
    giftName: typeof parsed.giftName === "string" ? parsed.giftName : giftNameOf(giftId),
    emoji: typeof parsed.emoji === "string" ? parsed.emoji : giftEmojiOf(giftId),
    price: Math.max(0, Math.floor(safeNumber(parsed.price))),
    intimacy: Math.max(0, Math.floor(safeNumber(parsed.intimacy))),
    coinAmount: Math.max(
      0,
      Math.min(GIFT_COIN_MAX, Math.floor(safeNumber(parsed.coinAmount))),
    ),
    note: typeof parsed.note === "string" ? parsed.note : "",
    total: status.total,
    level: Number.isFinite(Number(parsed.level)) ? Math.floor(Number(parsed.level)) : status.level,
    levelName:
      typeof parsed.levelName === "string" && parsed.levelName
        ? parsed.levelName
        : status.levelName,
    levelIcon:
      typeof parsed.levelIcon === "string" && parsed.levelIcon
        ? parsed.levelIcon
        : status.levelIcon,
  };
}

/** 消息摘要 / 通知里的一行文案，例如「[礼物] 玫瑰」或「[礼物] 玫瑰 · 附赠 520 泡泡币」。 */
export function giftMessageSummary(content: GiftMessageContent | null): string {
  if (!content) return "[礼物]";
  const base = content.giftName ? `[礼物] ${content.giftName}` : "[礼物]";
  return content.coinAmount > 0
    ? `${base} · 附赠 ${content.coinAmount} 泡泡币`
    : base;
}
