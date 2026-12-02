/**
 * 节日福利日历（前后端共用）。
 *
 * 产品规则（见 FESTIVAL_SPEC.md）：
 * - 到了节日，**在 App 里（在线）** 的用户可以自己领一份泡泡币；离线领不到，过期不补；
 * - 领取按「北京时间自然日」算：春节 7 天，每天都能领一次，第 N 天领第 N 份；
 * - 每个节日配一个当天的小任务（例如「今天发 3 条消息，额外 +5 币」），和福利分开领；
 * - 特殊节日带节日特效（飘落的表情），由客户端渲染，服务端只下发 effect 名字；
 * - 日历是显式日期表：公历节日每年重复，农历节日（春节 / 元宵 / 端午 / 中秋）需要
 *   每年更新一次 occurrences，不做农历换算，避免算错日子得罪人。
 *
 * 这个文件只放纯数据和纯函数，服务端和客户端用同一份，日期口径不会对不上。
 */

/** 节日特效名：客户端按这个名字渲染飘落的表情，none 表示没有。 */
export type FestivalEffect =
  | "fireworks"
  | "lanterns"
  | "moon"
  | "pumpkins"
  | "snow"
  | "confetti"
  | "hearts"
  | "balloons"
  | "none";

/** 一次节日区间：从 start（北京时间 YYYY-MM-DD）起连开 days 天。 */
export type FestivalOccurrence = {
  start: string;
  days: number;
};

export type FestivalDef = {
  id: string;
  name: string;
  emoji: string;
  /** 金币中心的一句话说明。 */
  description: string;
  /** 每天能领多少币。 */
  reward: number;
  effect: FestivalEffect;
  /** 当天的小任务：发够 goalMessages 条消息，额外得 bonus 币。 */
  task: { goalMessages: number; bonus: number };
  occurrences: readonly FestivalOccurrence[];
};

export type ActiveFestival = {
  id: string;
  name: string;
  emoji: string;
  description: string;
  reward: number;
  effect: FestivalEffect;
  /** 今天（北京时间）的日期键，也是领取幂等的 ref 组成部分。 */
  dayKey: string;
  /** 从 0 开始的第几天。 */
  dayIndex: number;
  totalDays: number;
  startsOn: string;
  endsOn: string;
  task: { goalMessages: number; bonus: number };
};

/** 每个节日送出的泡泡币总额上限（福利 + 任务奖励），管理员调参也不能突破。 */
export const FESTIVAL_MAX_TOTAL = 66;

/**
 * 管理员可调的节日参数：每天多少币、开几天、任务要发几条、任务奖励多少。
 * 存在数据库里，缺省回落 shared/festivals.ts 的默认值。
 */
export type FestivalTuning = {
  reward: number;
  days: number;
  taskGoal: number;
  taskBonus: number;
};

/** 节日的默认参数（日历里写的那份）。 */
export function defaultFestivalTuning(def: FestivalDef): FestivalTuning {
  const days = Math.max(...def.occurrences.map((item) => item.days));
  return {
    reward: def.reward,
    days,
    taskGoal: def.task.goalMessages,
    taskBonus: def.task.bonus,
  };
}

/** 校验管理员填的参数；合法返回 null，否则返回给管理员看的错误文案。 */
export function festivalTuningProblem(tuning: FestivalTuning): string | null {
  if (!Number.isInteger(tuning.reward) || tuning.reward < 0 || tuning.reward > 66) {
    return "每天的金币数要填 0–66 的整数";
  }
  if (!Number.isInteger(tuning.days) || tuning.days < 1 || tuning.days > 15) {
    return "天数要填 1–15 的整数";
  }
  if (!Number.isInteger(tuning.taskGoal) || tuning.taskGoal < 1 || tuning.taskGoal > 20) {
    return "任务要发几条消息，填 1–20 的整数";
  }
  if (!Number.isInteger(tuning.taskBonus) || tuning.taskBonus < 0 || tuning.taskBonus > 66) {
    return "任务奖励要填 0–66 的整数";
  }
  const total = tuning.reward * tuning.days + tuning.taskBonus;
  if (total > FESTIVAL_MAX_TOTAL) {
    return `福利加任务奖励最多 ${FESTIVAL_MAX_TOTAL} 币，现在算下来是 ${total} 币`;
  }
  return null;
}

/** 节日福利 / 节日任务写进金币明细的 ref 前缀，保证同一节同一天只发一次。 */
export const FESTIVAL_CLAIM_REF_PREFIX = "festival";
export const FESTIVAL_TASK_REF_PREFIX = "festival-task";

/**
 * 节日表。农历节日（春节 / 元宵 / 端午 / 中秋）的日期每年变，
 * 这里只维护 2026–2028，跨年前补一次 occurrences 即可。
 */
export const FESTIVALS: readonly FestivalDef[] = [
  {
    id: "new_year",
    name: "元旦",
    emoji: "🎉",
    description: "新年第一天，打开泡泡领一份新年红包",
    reward: 8,
    effect: "confetti",
    task: { goalMessages: 3, bonus: 5 },
    occurrences: [
      { start: "2026-01-01", days: 3 },
      { start: "2027-01-01", days: 3 },
      { start: "2028-01-01", days: 3 },
    ],
  },
  {
    id: "valentine",
    name: "情人节",
    emoji: "💗",
    description: "和另一半说句话，顺手领一份节日福利",
    reward: 12,
    effect: "hearts",
    task: { goalMessages: 3, bonus: 5 },
    occurrences: [
      { start: "2026-02-14", days: 1 },
      { start: "2027-02-14", days: 1 },
      { start: "2028-02-14", days: 1 },
    ],
  },
  {
    id: "spring",
    name: "春节",
    emoji: "🧨",
    description: "春节七天，每天上线都能领一份压岁泡泡币",
    reward: 8,
    effect: "fireworks",
    task: { goalMessages: 5, bonus: 10 },
    occurrences: [
      { start: "2026-02-17", days: 7 },
      { start: "2027-02-06", days: 7 },
      { start: "2028-01-26", days: 7 },
    ],
  },
  {
    id: "lantern",
    name: "元宵节",
    emoji: "🏮",
    description: "吃碗汤圆，领一份元宵节福利",
    reward: 12,
    effect: "lanterns",
    task: { goalMessages: 3, bonus: 5 },
    occurrences: [
      { start: "2026-03-03", days: 1 },
      { start: "2027-02-20", days: 1 },
      { start: "2028-02-09", days: 1 },
    ],
  },
  {
    id: "children",
    name: "儿童节",
    emoji: "🎈",
    description: "今天可以当一天小朋友，领一份儿童节福利",
    reward: 8,
    effect: "balloons",
    task: { goalMessages: 3, bonus: 5 },
    occurrences: [
      { start: "2026-06-01", days: 1 },
      { start: "2027-06-01", days: 1 },
      { start: "2028-06-01", days: 1 },
    ],
  },
  {
    id: "dragon_boat",
    name: "端午节",
    emoji: "🐉",
    description: "端午安康，领一份节日福利",
    reward: 8,
    effect: "none",
    task: { goalMessages: 3, bonus: 5 },
    occurrences: [
      { start: "2026-06-19", days: 3 },
      { start: "2027-06-09", days: 3 },
      { start: "2028-05-28", days: 3 },
    ],
  },
  {
    id: "mid_autumn",
    name: "中秋节",
    emoji: "🥮",
    description: "月亮圆了，领一份中秋福利",
    reward: 10,
    effect: "moon",
    task: { goalMessages: 3, bonus: 8 },
    occurrences: [
      { start: "2026-09-25", days: 3 },
      { start: "2027-09-15", days: 3 },
      { start: "2028-10-03", days: 3 },
    ],
  },
  {
    id: "national_day",
    name: "国庆节",
    emoji: "🎆",
    description: "假期三天，每天都能领一份",
    reward: 7,
    effect: "fireworks",
    task: { goalMessages: 3, bonus: 5 },
    occurrences: [
      { start: "2026-10-01", days: 7 },
      { start: "2027-10-01", days: 7 },
      { start: "2028-10-01", days: 7 },
    ],
  },
  {
    id: "halloween",
    name: "万圣节",
    emoji: "🎃",
    description: "不给糖就捣蛋，领一份万圣节福利",
    reward: 15,
    effect: "pumpkins",
    task: { goalMessages: 3, bonus: 5 },
    occurrences: [
      { start: "2026-10-31", days: 1 },
      { start: "2027-10-31", days: 1 },
      { start: "2028-10-31", days: 1 },
    ],
  },
  {
    id: "christmas",
    name: "圣诞节",
    emoji: "🎄",
    description: "圣诞快乐，领一份节日福利",
    reward: 20,
    effect: "snow",
    task: { goalMessages: 3, bonus: 8 },
    occurrences: [
      { start: "2026-12-25", days: 1 },
      { start: "2027-12-25", days: 1 },
      { start: "2028-12-25", days: 1 },
    ],
  },
] as const;

/** 飘落特效用的表情池（客户端渲染节日氛围时按 effect 取）。 */
export const FESTIVAL_EFFECT_EMOJI: Record<FestivalEffect, readonly string[]> = {
  fireworks: ["🧨", "🎆", "🎇", "✨"],
  lanterns: ["🏮", "✨", "🏮"],
  moon: ["🌕", "🥮", "✨"],
  pumpkins: ["🎃", "👻", "🕸️", "🍬"],
  snow: ["❄️", "⛄", "🎄", "🎁"],
  confetti: ["🎉", "🎊", "✨"],
  hearts: ["💗", "💖", "💘"],
  balloons: ["🎈", "🎀", "✨"],
  none: [],
};

const DAY_MS = 86_400_000;

/** 北京时间（UTC+8）当天日期键 YYYY-MM-DD，和金币系统的「今天」同一个口径。 */
export function beijingDayKey(now: number = Date.now()): string {
  const shifted = new Date(now + 8 * 3_600_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dayMs(dayKey: string): number {
  return Date.parse(`${dayKey}T00:00:00Z`);
}

function addDays(dayKey: string, days: number): string {
  return new Date(dayMs(dayKey) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 两个日期键相差几天（b - a）。 */
function diffDays(a: string, b: string): number {
  return Math.round((dayMs(b) - dayMs(a)) / DAY_MS);
}

export function festivalById(id: string): FestivalDef | null {
  return FESTIVALS.find((festival) => festival.id === id) ?? null;
}

/** 把某次 occurrence 展开成 ActiveFestival（dayIndex 由调用方给，参数用最终生效的那份）。 */
function toActive(
  def: FestivalDef,
  occurrence: FestivalOccurrence,
  dayIndex: number,
  today: string,
  tuning: FestivalTuning,
): ActiveFestival {
  return {
    id: def.id,
    name: def.name,
    emoji: def.emoji,
    description: def.description,
    reward: tuning.reward,
    effect: def.effect,
    dayKey: today,
    dayIndex,
    totalDays: tuning.days,
    startsOn: occurrence.start,
    endsOn: addDays(occurrence.start, tuning.days - 1),
    task: { goalMessages: tuning.taskGoal, bonus: tuning.taskBonus },
  };
}

/**
 * 今天正在进行的节日；没有就返回 null。
 *
 * forcedId 是测试 / 预览用：`PAOPAO_FESTIVAL=spring` 时强制把春节的第一天当成今天，
 * 用来在不是节日的日子检查界面和领取流程。
 */
export function activeFestival(
  now: number = Date.now(),
  forcedId: string | null = null,
  tuningById: Record<string, FestivalTuning> | null = null,
): ActiveFestival | null {
  const today = beijingDayKey(now);
  const tuningOf = (festival: FestivalDef) =>
    tuningById?.[festival.id] ?? defaultFestivalTuning(festival);
  if (forcedId) {
    const forced = festivalById(forcedId);
    const occurrence = forced?.occurrences[0];
    if (forced && occurrence) {
      return toActive(forced, occurrence, 0, today, tuningOf(forced));
    }
    return null;
  }
  for (const festival of FESTIVALS) {
    const tuning = tuningOf(festival);
    for (const occurrence of festival.occurrences) {
      const offset = diffDays(occurrence.start, today);
      if (offset >= 0 && offset < tuning.days) {
        return toActive(festival, occurrence, offset, today, tuning);
      }
    }
  }
  return null;
}

/** 某个节日「当前或下一次」的日期区间（按最终生效天数算），管理端展示用。 */
export function festivalOccurrenceFor(
  def: FestivalDef,
  now: number = Date.now(),
  daysOverride?: number,
): { start: string; end: string } | null {
  const today = beijingDayKey(now);
  const days = daysOverride ?? Math.max(...def.occurrences.map((item) => item.days));
  let best: { start: string; end: string } | null = null;
  for (const occurrence of def.occurrences) {
    const end = addDays(occurrence.start, Math.max(days, 1) - 1);
    if (end < today) continue;
    if (!best || occurrence.start < best.start) best = { start: occurrence.start, end };
  }
  return best;
}

/** 福利领取的幂等 ref：同一节日、同一天只会记一笔。 */
export function festivalClaimRef(
  festival: Pick<ActiveFestival, "id" | "dayKey">,
): string {
  return `${FESTIVAL_CLAIM_REF_PREFIX}:${festival.id}:${festival.dayKey}`;
}

/** 节日任务奖励的幂等 ref。 */
export function festivalTaskRef(
  festival: Pick<ActiveFestival, "id" | "dayKey">,
): string {
  return `${FESTIVAL_TASK_REF_PREFIX}:${festival.id}:${festival.dayKey}`;
}

/** 「第 N 天」的中文文案。 */
export function festivalDayLabel(festival: Pick<ActiveFestival, "dayIndex" | "totalDays">): string {
  if (festival.totalDays <= 1) return "今天";
  return `第 ${festival.dayIndex + 1} / ${festival.totalDays} 天`;
}

/** 北京时间某天的 0 点时间戳（算「今天发了多少条消息」用）。 */
export function beijingDayStart(dayKey: string): number {
  return Date.parse(`${dayKey}T00:00:00+08:00`);
}
