/**
 * 泡泡金币机制：前后端共用的货币规则、游戏商店价格、名称自定义与接口类型。
 *
 * 产品定位（见 COIN_SPEC.md）：
 * - 金币是**虚拟奖励**，主要通过在泡泡里聊天 / 分享 / 玩 / 用功能获得；
 *   普通用户之间不能转赠；**审核员可以在审核中心给任意成员送币**（系统发放，
 *   不扣审核员自己的余额，见 COIN_GIFT_SPEC.md）；
 *   不能充值、不能提现，也不兑换现金或实物；
 * - 主要目的是激励在线交流：群聊活跃、及时回复好友、保持在线是最大的赚币来源；
 * - 金币只用于「购买小程序里的付费游戏」（价格很低，39–59 币），
 *   已经免费的游戏永远免费，金币不会影响聊天、通话、朋友圈等核心能力；
 * - 金币和虚拟形象（AI 宠物「小泡泡」）的名字都可以由用户自己取。
 *
 * 本文件只放纯数据与纯函数：服务端按 COIN_EARN_RULES 的每日上限记账，
 * 客户端用同一份规则渲染「金币中心」的任务进度，两边不会对不上。
 */

import type { MiniGameId } from "./miniapps.ts";
import { MINI_GAME_TRIAL_TOTAL_REWARD } from "./miniapps.ts";
import { COUPLE_BIND_REWARD_COINS } from "./relationships.ts";

/* -------------------------------------------------------------------------- */
/* 名称自定义                                                                  */
/* -------------------------------------------------------------------------- */

/** 金币默认名字（用户没改过时用它）。 */
export const DEFAULT_COIN_NAME = "泡泡币";
/** 虚拟形象默认名字（AI 宠物「小泡泡」）。 */
export const DEFAULT_AVATAR_NAME = "小泡泡";
/** 金币名字最多几个字符（按 Unicode 码点算，中文 / emoji 都算一个）。 */
export const COIN_NAME_MAX = 8;
/** 虚拟形象名字最多几个字符。 */
export const AVATAR_NAME_MAX = 12;

/** 金币名字最少 1 个字符；空字符串在保存接口里表示「恢复默认」。 */
export const COIN_NAME_MIN = 1;
export const AVATAR_NAME_MIN = 1;

/** 长度按码点计算，避免中文/emoji 被 String.length 算成两个。 */
export function coinNameLength(value: string): number {
  return Array.from(value).length;
}

/**
 * 名称清洗：去首尾空白、折叠内部连续空白、去掉控制字符，按码点截断。
 * 只做「存进去的字符串一定干净」这一件事，是否允许取决于 validate*。
 */
export function normalizeCoinCustomName(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const stripped = raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(stripped).slice(0, Math.max(1, max)).join("");
}

/**
 * 校验用户输入的币名 / 形象名。
 * 空字符串（或只有空白）合法，表示恢复默认；否则 1–max 个码点。
 * 超长要报错而不是悄悄截断，用户才知道自己填多了。
 * 返回错误文案（给用户看），合法返回 null。
 */
export function validateCoinCustomName(
  raw: unknown,
  max: number,
  label: string,
): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return `${label}格式不正确`;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // 留空 / 只有空白 = 恢复默认名。
  if (cleaned === "") return null;
  const length = coinNameLength(cleaned);
  if (length < COIN_NAME_MIN) return `${label}至少 1 个字`;
  if (length > max) return `${label}最多 ${max} 个字`;
  return null;
}

/** 有效币名：用户自定为空就用默认名。 */
export function coinNameOrDefault(custom: unknown): string {
  const normalized = normalizeCoinCustomName(custom, COIN_NAME_MAX);
  return normalized || DEFAULT_COIN_NAME;
}

/** 有效虚拟形象名：用户自定为空就用默认名。 */
export function avatarNameOrDefault(custom: unknown): string {
  const normalized = normalizeCoinCustomName(custom, AVATAR_NAME_MAX);
  return normalized || DEFAULT_AVATAR_NAME;
}

/* -------------------------------------------------------------------------- */
/* 新手礼 / 签到 / 在线                                                        */
/* -------------------------------------------------------------------------- */

/** 第一次打开金币中心送的新手礼（够买一个 39–49 币的入门游戏）。 */
export const COIN_NEW_USER_GIFT = 50;

/** 签到基础奖励。 */
export const COIN_CHECKIN_BASE = 10;
/** 连续签到每多一天多给的币。 */
export const COIN_CHECKIN_STREAK_STEP = 2;
/** 连续签到加成上限（最多 +10）。 */
export const COIN_CHECKIN_STREAK_BONUS_MAX = 10;

/**
 * 第 streakDays 天（从 1 开始）签到能拿多少币。
 * 第 1 天 10，第 2 天 12……第 6 天起最多 20。
 */
export function coinCheckinReward(streakDays: number): number {
  const day = Math.max(1, Math.floor(Number(streakDays) || 1));
  const bonus = Math.min(
    COIN_CHECKIN_STREAK_BONUS_MAX,
    (day - 1) * COIN_CHECKIN_STREAK_STEP,
  );
  return COIN_CHECKIN_BASE + bonus;
}

/** 在线奖励节奏：保持在线每 10 分钟 +2。 */
export const COIN_HEARTBEAT_INTERVAL_MS = 10 * 60 * 1000;
/** 两次在线奖励之间至少间隔这么久（客户端心跳更频繁也不会重复领）。 */
export const COIN_HEARTBEAT_MIN_GAP_MS = 60 * 1000;

/**
 * 「泡泡 AI 助手」使用时长奖励：每天累计使用满 1 小时 +10 币。
 * 服务端可以用环境变量 AI_ASSISTANT_HOUR_GOAL_SECONDS 覆盖（只给测试 / 演示用）。
 */
export const COIN_AI_ASSISTANT_GOAL_SECONDS = 60 * 60;
/**
 * 客户端在 AI 助手会话里可见时的上报节奏：每 30 秒上报一次。
 * 服务端自己按两次上报的时间差累计秒数，客户端只负责「我在用它」这个事实。
 */
export const COIN_AI_ASSISTANT_PING_INTERVAL_MS = 30 * 1000;

/**
 * 「在小程序里玩小游戏」时长奖励：每累计玩满 1 小时 +10 币，每天最多 3 小时（30 币）。
 * 服务端可以用环境变量 MINI_GAME_HOUR_GOAL_SECONDS 覆盖每小时秒数、
 * MINI_GAME_HOUR_MAX_HOURS 覆盖每天最多几小时（都只给测试 / 演示用）。
 */
export const COIN_MINI_GAME_HOUR_GOAL_SECONDS = 60 * 60;
/** 每满 1 小时发的币数。 */
export const COIN_MINI_GAME_HOUR_AMOUNT = 10;
/** 每天最多领几次（3 小时 = 30 币，防止一直挂着游戏无限刷币）。 */
export const COIN_MINI_GAME_HOUR_MAX_PER_DAY = 3;
/**
 * 客户端在小游戏页可见时的上报节奏：每 30 秒上报一次。
 * 和小程序玩哪款游戏无关，服务端只按上报时间差累计「在玩」的秒数。
 */
export const COIN_MINI_GAME_HOUR_PING_INTERVAL_MS = 30 * 1000;

/** 金币明细一页的条数。 */
export const COIN_TX_PAGE_SIZE = 20;
/** 余额上限，防止脏数据溢出（正常用户几十年也到不了）。 */
export const COIN_MAX_BALANCE = 9_999_999;

/* -------------------------------------------------------------------------- */
/* 审核员送币（系统发放，不扣审核员自己的余额）                                   */
/* -------------------------------------------------------------------------- */

/** 审核员单次送币最少 1 币。 */
export const COIN_GIFT_MIN = 1;
/** 审核员单次送币最多 999999 币（金额由审核员自己输入，不做每日总额上限）。 */
export const COIN_GIFT_MAX = 999_999;
/** 送币备注最多几个字（按 Unicode 码点算，中文 / emoji 都算一个）。 */
export const COIN_GIFT_NOTE_MAX = 30;
/** 审核中心「最近送出」一页的条数。 */
export const COIN_GIFT_PAGE_SIZE = 20;
/** 审核员送币写进对方金币明细的 reason（不属于赚币规则，不参与每日封顶）。 */
export const COIN_ADMIN_GIFT_REASON = "admin_gift";

/**
 * 好友之间「送礼物附赠泡泡币」写进双方金币明细的 reason。
 * 不属于赚币规则：不写 coin_daily、不占每日任务上限；收/送每日上限由
 * shared/gifts.ts 的 GIFT_COIN_DAILY_CAP 单独判定。见 GIFT_COIN_TRANSFER_SPEC.md。
 */
export const COIN_FRIEND_GIFT_REASON = "friend_gift";

/**
 * 校验送币金额：必须是 1–COIN_GIFT_MAX 的整数。
 * 返回错误文案（给用户看），合法返回 null。
 * 空值提示「请输入」而不是「格式不正确」，因为这是用户在表单里没填。
 */
export function validateCoinGiftAmount(raw: unknown): string | null {
  if (raw === undefined || raw === null) return "请输入要送出的金额";
  if (typeof raw === "string" && raw.trim() === "") return "请输入要送出的金额";
  if (typeof raw !== "number" && typeof raw !== "string") return "金额格式不正确";
  const value = Number(raw);
  if (!Number.isFinite(value)) return "金额格式不正确";
  if (!Number.isInteger(value)) return "金额必须是整数";
  if (value < COIN_GIFT_MIN) return `一次至少送 ${COIN_GIFT_MIN} 币`;
  if (value > COIN_GIFT_MAX) return `一次最多送 ${COIN_GIFT_MAX} 币`;
  return null;
}

/** 已通过校验的送币金额取整（兜底防御；服务端以 validateCoinGiftAmount 为准）。 */
export function normalizeCoinGiftAmount(raw: unknown): number {
  const value = Math.floor(Number(raw));
  return Number.isFinite(value) ? value : 0;
}

/**
 * 备注清洗：去首尾空白、折叠内部连续空白、去掉控制字符，按码点不截断。
 * 校验超长时直接报错（不静默截断），用户才知道自己填多了。
 */
export function normalizeCoinGiftNote(raw: unknown): string {
  return normalizeCoinCustomName(raw, COIN_GIFT_NOTE_MAX);
}

/** 校验送币备注：可以为空（选填）；超过 COIN_GIFT_NOTE_MAX 个字报错。 */
export function validateCoinGiftNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "备注格式不正确";
  const cleaned = normalizeCoinCustomName(raw, Number.MAX_SAFE_INTEGER);
  if (coinNameLength(cleaned) > COIN_GIFT_NOTE_MAX) {
    return `备注最多 ${COIN_GIFT_NOTE_MAX} 个字`;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* 赚币规则                                                                    */
/* -------------------------------------------------------------------------- */

export type CoinReasonId =
  /* 每日 */ | "new_user_gift"
  | "daily_checkin"
  /* 在线交流 */ | "group_message"
  | "quick_reply"
  | "online_minutes"
  | "voice_message"
  /* 分享 */ | "moment_post"
  | "moment_public"
  /* 玩 */ | "mini_game"
  | "mini_game_hour"
  | "new_game_trial"
  | "game_achievement"
  /* 功能体验 */ | "mood_record"
  | "ai_compose"
  | "ai_assistant_hour"
  | "file_assistant"
  | "call_start"
  | "reminder_create"
  | "theme_switch"
  /* 关系 */ | "couple_bind"
  /* 节日福利（不是日常任务，金币中心单独展示） */ | "festival_welfare"
  | "festival_task";

/** 花币的原因（明细里用）。 */
export type CoinSpendReasonId = "game_unlock" | "game_play" | "gift_send";

export type CoinRuleGroup = "daily" | "chat" | "share" | "fun" | "feature";

export type CoinRuleGroupInfo = {
  id: CoinRuleGroup;
  label: string;
  caption: string;
  icon: string;
};

export const COIN_RULE_GROUPS: readonly CoinRuleGroupInfo[] = [
  {
    id: "daily",
    label: "每天来看看",
    caption: "签到、第一次见面礼，打开泡泡就有",
    icon: "📅",
  },
  {
    id: "chat",
    label: "在线交流",
    caption: "聊天、回消息、打电话，交流越多赚得越多",
    icon: "💬",
  },
  {
    id: "share",
    label: "分享生活",
    caption: "发朋友圈、发到广场，让朋友看到你",
    icon: "🌤️",
  },
  {
    id: "fun",
    label: "玩一玩",
    caption: "小程序里玩一局，顺手赚点币",
    icon: "🎮",
  },
  {
    id: "feature",
    label: "体验功能",
    caption: "心情、AI、提醒、主题这些功能用一次也有币",
    icon: "✨",
  },
] as const;

export type CoinEarnRule = {
  id: CoinReasonId;
  label: string;
  /** 卡片上的一句话说明，含每日上限。 */
  description: string;
  /** 单次奖励币数（签到按连续天数变化，这里是基础值）。 */
  amount: number;
  /** 该原因每天最多能拿多少币。 */
  dailyCap: number;
  group: CoinRuleGroup;
  /** 任务图标（emoji，金币中心直接显示）。 */
  icon: string;
  /** 每天只有第一次触发能拿币（签到 / 换主题这类）。 */
  oncePerDay?: boolean;
  /** 整个账号只发一次（新手礼）。 */
  onceEver?: boolean;
  /** 由客户端主动上报的「功能使用」任务（服务端只认白名单事件）。 */
  clientEvent?: boolean;
  /** 不在金币中心的日常任务列表里出现（节日福利这类单独展示的规则用）。 */
  hidden?: boolean;
};

/**
 * 赚币规则表（唯一事实来源：服务端按这张表封顶，客户端按同一张表渲染进度）。
 *
 * 每天最多能拿：见面礼 50（仅一次）+ 签到 10–20 + 聊天交流 49 + 分享 24
 * + 游戏 45（完成 5 局 15 + 玩满 3 小时 30）+ 功能 21（含「AI 助手用满 1 小时」的 10）
 * ≈ 每天 150–160 币；第一次和另一半绑定情侣当天再多 15 币（每对只发一次，
 * 见 shared/relationships.ts 的 COUPLE_BIND_REWARD_COINS）。新游试玩任务是一次性奖励，
 * 每款新游 3 档共 26 币，不参与每日循环。付费游戏单价 39–59 币
 * —— 也就是认真用一天就能买一款，不需要充值。
 */
export const COIN_EARN_RULES: readonly CoinEarnRule[] = [
  {
    id: "new_user_gift",
    label: "第一次见面礼",
    description: "第一次打开金币中心就送你 50 币，够买一款入门游戏",
    amount: COIN_NEW_USER_GIFT,
    dailyCap: COIN_NEW_USER_GIFT,
    group: "daily",
    icon: "🎁",
    onceEver: true,
  },
  {
    id: "daily_checkin",
    label: "每日签到",
    description: "每天签到 +10 币，连续签到每天多 2 币（最多 +10）",
    amount: COIN_CHECKIN_BASE,
    dailyCap: COIN_CHECKIN_BASE + COIN_CHECKIN_STREAK_BONUS_MAX,
    group: "daily",
    icon: "📅",
    oncePerDay: true,
  },
  {
    id: "group_message",
    label: "群聊活跃",
    description: "在群里发一条消息 +2 币（每天最多 10 条）",
    amount: 2,
    dailyCap: 20,
    group: "chat",
    icon: "👥",
  },
  {
    id: "quick_reply",
    label: "及时回复好友",
    description: "收到好友消息 5 分钟内回复 +3 币（每天最多 5 次）",
    amount: 3,
    dailyCap: 15,
    group: "chat",
    icon: "⚡",
  },
  {
    id: "online_minutes",
    label: "在线交流",
    description: "保持在线每 10 分钟 +2 币（每天最多 1 小时）",
    amount: 2,
    dailyCap: 12,
    group: "chat",
    icon: "🫧",
  },
  {
    id: "voice_message",
    label: "发条语音",
    description: "发一条语音消息 +2 币（每天 1 次）",
    amount: 2,
    dailyCap: 2,
    group: "chat",
    icon: "🎙️",
  },
  {
    id: "moment_post",
    label: "发布朋友圈",
    description: "发一条朋友圈 +8 币（每天最多 2 条）",
    amount: 8,
    dailyCap: 16,
    group: "share",
    icon: "🌤️",
  },
  {
    id: "moment_public",
    label: "发布到广场",
    description: "把朋友圈公开到广场 +4 币（每天最多 2 条）",
    amount: 4,
    dailyCap: 8,
    group: "share",
    icon: "📣",
  },
  {
    id: "mini_game",
    label: "玩一局小程序",
    description: "完成一局小游戏 +3 币（每天最多 5 局）",
    amount: 3,
    dailyCap: 15,
    group: "fun",
    icon: "🎮",
  },
  {
    id: "mini_game_hour",
    label: "小程序玩满 1 小时",
    description: "在小程序里玩小游戏每满 1 小时 +10 币（每天最多 3 小时）",
    amount: COIN_MINI_GAME_HOUR_AMOUNT,
    dailyCap: COIN_MINI_GAME_HOUR_AMOUNT * COIN_MINI_GAME_HOUR_MAX_PER_DAY,
    group: "fun",
    icon: "⏱️",
  },
  {
    // 新游试玩任务：每款新游 3 档（1/3/5 局），每档只发一次；
    // 具体任务与金额在 shared/miniapps.ts 的 MINI_GAME_TRIAL_TASKS 里，
    // 服务端在 /api/miniapps/trial/claim 校验进度后按 ref 去重发放。
    // 每日上限给足（6 款新游全领 = 156 币），但跨天也不会重复领。
    id: "new_game_trial",
    label: "新游试玩任务",
    description: `试玩上架 14 天内的新游戏，完成试玩任务领币（每款最多 ${MINI_GAME_TRIAL_TOTAL_REWARD} 币）`,
    amount: 8,
    dailyCap: 200,
    group: "fun",
    icon: "🆕",
  },
  {
    id: "mood_record",
    label: "记录心情",
    description: "设置今天的心情 +2 币（每天 1 次）",
    amount: 2,
    dailyCap: 2,
    group: "feature",
    icon: "🫧",
  },
  {
    id: "ai_compose",
    label: "用 AI 帮写",
    description: "用一次 AI 帮写 / 润色 / 翻译 +2 币（每天 1 次）",
    amount: 2,
    dailyCap: 2,
    group: "feature",
    icon: "✨",
  },
  {
    id: "ai_assistant_hour",
    label: "AI 助手用满 1 小时",
    description: "每天累计使用泡泡 AI 助手满 1 小时 +10 币（每天 1 次）",
    amount: 10,
    dailyCap: 10,
    group: "feature",
    icon: "🤖",
    oncePerDay: true,
  },
  {
    id: "file_assistant",
    label: "文件传输助手",
    description: "用文件传输助手发一次内容 +2 币（每天 1 次）",
    amount: 2,
    dailyCap: 2,
    group: "feature",
    icon: "📁",
  },
  {
    id: "call_start",
    label: "打一通电话",
    description: "发起一次音视频通话 +3 币（每天 1 次）",
    amount: 3,
    dailyCap: 3,
    group: "feature",
    icon: "📞",
  },
  {
    id: "reminder_create",
    label: "设一个提醒",
    description: "在提醒中心设一条提醒 +1 币（每天 1 次）",
    amount: 1,
    dailyCap: 1,
    group: "feature",
    icon: "⏰",
  },
  {
    id: "theme_switch",
    label: "换个主题",
    description: "切换一次主题或外观 +1 币（每天 1 次）",
    amount: 1,
    dailyCap: 1,
    group: "feature",
    icon: "🎨",
    oncePerDay: true,
    clientEvent: true,
  },
  {
    // 节日福利 / 节日任务：金额由 shared/festivals.ts 按节日下发，
    // ref 里带「节日 id + 北京时间日期」，同一天只会发一次；不在日常任务列表里出现。
    id: "festival_welfare",
    label: "节日福利",
    description: "节日期间打开泡泡，每天都能领一份",
    amount: 0,
    dailyCap: 500,
    group: "daily",
    icon: "🎊",
    hidden: true,
  },
  {
    id: "festival_task",
    label: "节日任务",
    description: "完成当天的节日小任务，额外得一份奖励",
    amount: 0,
    dailyCap: 500,
    group: "daily",
    icon: "🎯",
    hidden: true,
  },
  {
    // 关系奖励：由服务端在情侣绑定成功时按 (user_id, ref) 去重发放，
    // ref = 两人 id 排序后拼成，保证「同一对永久只发一次」。
    // 注意：这里不能标 onceEver —— 那样 ref 会回落成新手礼的 'gift'，撞掉见面礼。
    id: "couple_bind",
    label: "绑定另一半",
    description: "情侣绑定成功时双方各得 15 泡泡币（每对一次）",
    amount: COUPLE_BIND_REWARD_COINS,
    dailyCap: COUPLE_BIND_REWARD_COINS,
    group: "feature",
    icon: "💞",
  },
  {
    // 游戏成就：金额按 shared/miniapps.ts 的 MINI_GAME_ACHIEVEMENTS 逐项下发，
    // ref = achv:<成就id>，同一成就永久只发一次；不在日常任务列表里出现。
    id: "game_achievement",
    label: "游戏成就",
    description: "达成游戏成就时自动发放奖励",
    amount: 0,
    dailyCap: 500,
    group: "fun",
    icon: "🏅",
    hidden: true,
  },
] as const;

/** 赚币原因 → 规则。 */
export function coinRule(id: string): CoinEarnRule | null {
  return COIN_EARN_RULES.find((rule) => rule.id === id) ?? null;
}

/**
 * 泡泡衣橱购买装扮的扣币原因。
 * 只用于消费流水 / WebSocket 事件，不在赚币规则里（不参与每日封顶）。
 */
export const COIN_PET_COSMETIC_REASON = "pet_cosmetic";

/** 明细 / toast 用的中文原因名。 */
export function coinReasonLabel(reason: string): string {
  const rule = coinRule(reason);
  if (rule) return rule.label;
  if (reason === "game_unlock") return "解锁游戏";
  if (reason === "game_play") return "游戏对局";
  if (reason === "game_unlock_refund") return "游戏退款";
  if (reason === "gift_send") return "送出礼物";
  if (reason === COIN_FRIEND_GIFT_REASON) return "好友互赠";
  if (reason === COIN_ADMIN_GIFT_REASON) return "审核员赠送";
  if (reason === COIN_PET_COSMETIC_REASON) return "泡泡衣橱";
  return "金币变动";
}

/**
 * 客户端可以主动上报的使用事件白名单。
 * 只有「服务端观察不到、但确实是站内功能使用」的动作才走这里；
 * 聊天、朋友圈、游戏等都有服务端权威事件，不开放客户端直接加币。
 */
export const COIN_CLIENT_EVENTS = ["theme_switch"] as const;
export type CoinClientEventId = (typeof COIN_CLIENT_EVENTS)[number];

export function isCoinClientEvent(value: unknown): value is CoinClientEventId {
  return (
    typeof value === "string" &&
    (COIN_CLIENT_EVENTS as readonly string[]).includes(value)
  );
}

/* -------------------------------------------------------------------------- */
/* 游戏商店                                                                    */
/* -------------------------------------------------------------------------- */

export type CoinPremiumGame = {
  gameId: MiniGameId;
  /** 解锁价格（金币），一次性买断、永久可玩。 */
  price: number;
};

/**
 * 历史付费游戏目录（2026-12-03 起）：现在全部游戏改为「按局收费」（价格实时随
 * 近 7 天热度分档，见 shared/miniapps.ts 的 MINI_GAME_PLAY_PRICE_TIERS），
 * 这份目录只剩一个用途——谁曾经花币买断过（game_unlocks 里有记录），
 * 那款游戏对 TA 永久免费，不再按局扣费。价格字段仅供展示历史成交价。
 */
export const COIN_PREMIUM_GAMES: readonly CoinPremiumGame[] = [
  { gameId: "sudoku", price: 39 },
  { gameId: "minesweeper", price: 39 },
  { gameId: "bubble", price: 39 },
  { gameId: "unblock", price: 39 },
  { gameId: "mahjong", price: 49 },
  { gameId: "klondike", price: 49 },
  { gameId: "tetris", price: 59 },
] as const;

export function coinPremiumGame(gameId: string): CoinPremiumGame | null {
  return COIN_PREMIUM_GAMES.find((game) => game.gameId === gameId) ?? null;
}

export function isCoinPremiumGame(gameId: string): boolean {
  return coinPremiumGame(gameId) !== null;
}

/** 展示用价格文案：`39 泡泡币`（币名前缀由调用方拼）。 */
export function coinPriceLabel(price: number): string {
  return `${price} 币`;
}

/* -------------------------------------------------------------------------- */
/* 侧信道工具：按北京时间的自然日切分                                            */
/* -------------------------------------------------------------------------- */

const COIN_TIME_ZONE = "Asia/Shanghai";

/**
 * 金币系统统一按北京时间（Asia/Shanghai）划分「今天」。
 * 返回 YYYY-MM-DD；和服务器本机时区无关，换部署机器也不会错日。
 */
export function coinDayKey(now: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: COIN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(now));
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/**
 * 某个时间戳所在北京自然日的 0 点时间戳（毫秒）。
 * Asia/Shanghai 固定 UTC+8、无夏令时，所以可以直接由 coinDayKey 反推；
 * 用于「今天送出 / 今天收到」这类按 created_at 汇总的每日上限。
 */
export function coinDayStart(now: number = Date.now()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(coinDayKey(now));
  if (!match) return 0;
  return (
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) -
    8 * 60 * 60 * 1000
  );
}

/** 给定 YYYY-MM-DD，返回前一天（用于连续签到判断）。 */
export function previousCoinDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return "";
  const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const prev = new Date(start - 24 * 60 * 60 * 1000);
  const y = prev.getUTCFullYear();
  const m = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const d = String(prev.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/* -------------------------------------------------------------------------- */
/* 接口类型（服务端返回 / 客户端渲染共用）                                      */
/* -------------------------------------------------------------------------- */

/** 金币中心里的一条任务进度。 */
export type CoinTaskProgress = {
  id: CoinReasonId;
  label: string;
  description: string;
  /** 本次能拿多少（签到用当前连续天数算出的实际值）。 */
  amount: number;
  /** 该任务每天最多能拿多少币。 */
  dailyCap: number;
  group: CoinRuleGroup;
  icon: string;
  /** 今天已经通过这个原因拿到多少币。 */
  earnedToday: number;
  /** 今天已经触发多少次。 */
  countToday: number;
  /** 今天还能不能继续拿（上限 / 每天一次的限制）。 */
  available: boolean;
  /** 今日任务是否完成（达到上限或每天一次已用掉）。 */
  complete: boolean;
  /** 每天一次的任务是否已经用掉（前端显示「已完成」）。 */
  usedToday: boolean;
  /**
   * 时长类任务（「AI 助手用满 1 小时」「小程序玩满 1 小时」）今天已累计的秒数。
   * 其他任务不返回这两个字段；金币中心据此显示「已累计 23 分钟 / 60 分钟」。
   * 小程序小时任务返回的是**当前这一小时**的进度（0–3600），已领满时是 0 且 complete=true。
   */
  progressSeconds?: number;
  /** 时长类任务的今日目标秒数（默认 3600）。 */
  goalSeconds?: number;
};

/** 一条金币明细。 */
export type CoinTransaction = {
  id: string;
  /** 正数赚币，负数花币。 */
  amount: number;
  balanceAfter: number;
  reason: string;
  label: string;
  detail?: string;
  createdAt: number;
};

export type CoinTransactionsPage = {
  items: CoinTransaction[];
  /** 下一页游标（传回 before 参数）；没有更多时 undefined。 */
  before?: number;
};

/** 游戏商店里的一款付费游戏。 */
export type CoinPremiumGameState = CoinPremiumGame & {
  owned: boolean;
  /**
   * 新游上架前 3 天免费试玩：true 时不需要购买也能玩，
   * 试玩结束后恢复原价。免费游戏永远没有这个状态。
   */
  freeTrial: boolean;
  /** 免费试玩结束时间；不是新游 / 免费游戏为 null。 */
  freeTrialEndsAt: number | null;
  /** 是否因为「已有战绩」自动解锁（老数据兼容，展示时算已拥有）。 */
  grandfathered?: boolean;
};

export type CoinCheckinState = {
  checkedInToday: boolean;
  /** 当前连续签到天数（没签到过是 0）。 */
  streakDays: number;
  /** 今天签到能拿 / 已经拿到的币数。 */
  todayReward: number;
  /** 明天签到能拿的币数（用于「明天再来 +12」文案）。 */
  nextReward: number;
};

/** GET /api/coins/summary 的响应。 */
export type CoinSummary = {
  balance: number;
  lifetimeEarned: number;
  lifetimeSpent: number;
  /** 今天（北京时间）赚了多少。 */
  todayEarned: number;
  /** 生效中的币名（自定义为空时是默认名）。 */
  coinName: string;
  /** 生效中的虚拟形象名。 */
  avatarName: string;
  /** 用户自定义的币名，空字符串表示默认。 */
  customCoinName: string;
  /** 用户自定义的形象名，空字符串表示默认。 */
  customAvatarName: string;
  defaultCoinName: string;
  defaultAvatarName: string;
  /** 名称长度上限（前端输入框 maxLength）。 */
  coinNameMax: number;
  avatarNameMax: number;
  checkin: CoinCheckinState;
  /** 新手礼状态。 */
  newUserGift: { amount: number; claimed: boolean };
  /** 今天全部赚币任务（按 COIN_EARN_RULES 顺序）。 */
  rules: CoinTaskProgress[];
  /** 游戏商店。 */
  premiumGames: CoinPremiumGameState[];
  /** 正在进行的节日（没有就是 null）；福利和任务都靠它渲染。 */
  festival: CoinFestivalState | null;
  /** 服务端时间，客户端可用来对齐「今天」。 */
  generatedAt: number;
};

/** 金币中心里的节日状态：今天能不能领、任务做到哪、一共几天。 */
export type CoinFestivalState = {
  id: string;
  name: string;
  emoji: string;
  description: string;
  /** 今天这份福利多少币。 */
  reward: number;
  effect: string;
  dayKey: string;
  dayIndex: number;
  totalDays: number;
  /** 今天的福利是否已经领过。 */
  claimed: boolean;
  task: {
    /** 今天要发多少条消息。 */
    goal: number;
    bonus: number;
    /** 今天已经发了多少条（封顶到 goal）。 */
    progress: number;
    claimed: boolean;
  };
};

/** POST /api/coins/check-in 的响应。 */
export type CoinCheckinResult = {
  awarded: boolean;
  amount: number;
  streakDays: number;
  balance: number;
  summary: CoinSummary;
};

/** POST /api/coins/heartbeat 的响应。 */
export type CoinHeartbeatResult = {
  awarded: boolean;
  amount: number;
  balance: number;
  /** 今天在线奖励已经拿了几次。 */
  countToday: number;
};

/**
 * POST /api/coins/ai-assistant-usage 的响应。
 *
 * 客户端在「泡泡 AI 助手」会话里可见时每 30 秒上报一次；服务端按两次上报的
 * 时间差累计「使用时长」，累计满 1 小时发 10 币（每天 1 次）。
 */
export type CoinAiAssistantUsageResult = {
  /** 这次上报是否刚好凑满今日目标并发币。 */
  awarded: boolean;
  amount: number;
  balance: number;
  /** 今天累计使用 AI 助手的秒数（已封顶到 goalSeconds）。 */
  secondsToday: number;
  /** 今日目标秒数（默认 3600，测试环境可用环境变量调小）。 */
  goalSeconds: number;
  /** 今天这个奖励是否已经拿到。 */
  complete: boolean;
};

/**
 * POST /api/coins/minigame-usage 的响应。
 *
 * 客户端在小程序里打开一款小游戏、页面可见时每 30 秒上报一次；服务端按两次上报的
 * 时间差累计「在玩」的秒数，每满 1 小时发 10 币（每天最多 3 小时 = 30 币）。
 */
export type CoinMiniGameUsageResult = {
  /** 这一拍是否刚好凑满 1 小时并发币（一次上报最多跨 1 个整点，测试环境调小目标时可能连发）。 */
  awarded: boolean;
  /** 这一拍实际到账的币数（没发是 0）。 */
  amount: number;
  balance: number;
  /** 今天累计玩小游戏的秒数（封顶到 maxHoursToday × goalSeconds）。 */
  secondsToday: number;
  /** 当前这一小时已经累计的秒数（0–goalSeconds，用于进度条）。 */
  secondsThisHour: number;
  /** 每满 1 小时需要的秒数（默认 3600，测试环境可用环境变量调小）。 */
  goalSeconds: number;
  /** 今天已经领到几小时的奖励（0–maxHoursToday）。 */
  hoursToday: number;
  /** 今天最多能领几小时（默认 3）。 */
  maxHoursToday: number;
  /** 今天是否已经领满（hoursToday >= maxHoursToday）。 */
  complete: boolean;
};

/** POST /api/coins/events 的响应。 */
export type CoinClientEventResult = {
  awarded: boolean;
  amount: number;
  balance: number;
  reason: CoinReasonId;
  label: string;
};

/** PUT /api/coins/config 的响应。 */
export type CoinConfigResult = {
  coinName: string;
  avatarName: string;
  customCoinName: string;
  customAvatarName: string;
};

/** POST /api/miniapps/:gameId/unlock 的响应。 */
export type CoinUnlockResult = {
  gameId: MiniGameId;
  price: number;
  owned: true;
  balance: number;
  summary: CoinSummary;
};

/** 金币余额变化时服务端通过 WebSocket 推给本人所有设备的事件。 */
export type CoinUpdatedEvent = {
  type: "coins:updated";
  /** 最新余额。 */
  balance: number;
  /** 本次变化量（正赚负花）。 */
  delta: number;
  /** 变化原因（CoinReasonId / game_unlock / gift_send / friend_gift / pet_cosmetic / admin_gift）。 */
  reason: string;
  /** 中文原因名，客户端直接放 toast："群聊活跃 +2"。 */
  label: string;
};

/* -------------------------------------------------------------------------- */
/* 审核员送币（系统发放，不扣审核员自己的余额）                                  */
/* -------------------------------------------------------------------------- */

/** POST /api/admin/coins/gifts 的请求体。 */
export type CoinGiftInput = {
  /** 收币人的 user id。 */
  toUserId: string;
  /** 要送出的币数（正整数 1–COIN_GIFT_MAX）。 */
  amount: number;
  /** 备注（选填，≤COIN_GIFT_NOTE_MAX 字，会写进对方明细并留在审核中心记录里）。 */
  note?: string;
};

/** 一条审核员送币的审计记录（审核中心「最近送出」用；按时间倒序返回）。 */
export type CoinGiftRecord = {
  id: string;
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amount: number;
  note: string;
  createdAt: number;
};

/** POST /api/admin/coins/gifts 的响应。 */
export type CoinGiftResult = {
  gift: CoinGiftRecord;
  /** 收币人最新余额。 */
  balance: number;
  /** 收币人的金币名称（默认「泡泡币」，用户可自定义）。 */
  coinName: string;
};

/** GET /api/admin/coins/gifts 的响应（最近送出，按时间倒序）。 */
export type CoinGiftHistory = {
  gifts: CoinGiftRecord[];
  /** 更早一页的游标（createdAt）；没有更早数据时不返回。 */
  before?: number;
};

/** GET /api/admin/users/:id/coins 的响应：送币面板展示对方当前余额。 */
export type AdminUserCoinInfo = {
  userId: string;
  /** 当前余额；还没开通过金币账户时为 0（不会为了看余额提前发新手礼）。 */
  balance: number;
  coinName: string;
};
