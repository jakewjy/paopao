/**
 * 恋爱空间（情侣专属）服务端：恋爱报告 / 情侣默契测试 / 异地恋打卡。
 *
 * 产品与实现口径见 LOVE_SPACE_SPEC.md §4–§6 / §8.1；唯一契约是 shared/love.ts
 * （类型 / 题库 / 城市 / 分数档位 / 校验 / 纯函数），本文件不复制任何文案与算法：
 *
 * - 权限边界只有一条：当前生效的、mode = couple 的 active 绑定（复用
 *   couple_bindings / getRelationshipState，不引入第二套关系逻辑）；
 * - 报告每次现算、不落库；SQL 里北京时间一律显式 '+8 hours' 偏移，不依赖
 *   服务器时区；消息过滤口径「非系统消息 + 未撤回」；
 * - 默契测试双方独立作答，对方答案在对方提交前绝不下发；一轮结束写一条系统消息；
 * - 打卡每人每天一条，当天重复提交走 upsert（更新不新增记录）；
 * - 所有对外函数都接受 `now`（默认 Date.now()）：测试注入时间才能验证跨天、
 *   「最近 30 天」这类依赖时钟的口径，生产路径不传。
 *
 * 服务端所有 love 相关 SQL 都放这里；db.ts 只负责建表。
 */
import { randomUUID } from "node:crypto";
import {
  LOVE_CHECKIN_CALENDAR_DAYS,
  LOVE_ERRORS,
  LOVE_QUIZ_HISTORY_LIMIT,
  LOVE_REPORT_KEYWORDS,
  LOVE_REPORT_PREVIEW_MAX,
  LOVE_REPORT_REPLY_WINDOW_MS,
  LOVE_REPORT_SAMPLE_LIMIT,
  loveCharLength,
  loveCheckinMood,
  loveCityDistance,
  loveDayDiff,
  loveDayKey,
  loveQuizComputeResult,
  loveQuizQuestionIdsForRound,
  loveRecentDays,
  loveStreakDays,
  normalizeLoveCheckinCity,
  normalizeLoveCheckinNote,
  normalizeLoveQuizAnswers,
  validateLoveCheckinCity,
  validateLoveCheckinMood,
  validateLoveCheckinNote,
  validateLoveQuizAnswers,
  type LoveCheckin,
  type LoveCheckinDay,
  type LoveCheckinSummary,
  type LoveQuizAnswer,
  type LoveQuizHistoryEntry,
  type LoveQuizRound,
  type LoveQuizSummary,
  type LovePartner,
  type LoveReport,
  type LoveReportRange,
  type LoveSpaceInfo,
  type LoveSpaceState,
} from "../../shared/love.ts";
import {
  createSystemMessage,
  getOrCreateDirectConversation,
  getRelationshipState,
  getUserById,
  type DB,
} from "./db.ts";
import { AppError } from "./errors.ts";
import type { Realtime } from "./realtime.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 报告 range=30d 的统计窗口（毫秒）。 */
const REPORT_30D_MS = 30 * DAY_MS;

/**
 * 只声明用到的两个广播方法：测试里的纯数据用例可以传 null，
 * 不需要为了跑报告 / 空间聚合去起一个 Realtime。
 */
type LoveRealtime =
  | Pick<Realtime, "broadcastLove" | "broadcastSystemMessage">
  | null
  | undefined;

/* -------------------------------------------------------------------------- */
/* 一、情侣绑定上下文                                                          */
/* -------------------------------------------------------------------------- */

/** 当前用户视角下的情侣上下文（报告 / 默契测试 / 打卡共用）。 */
type CoupleContext = {
  bindingId: string;
  partner: LovePartner;
  /** 关系锚点（纪念日零点或绑定时间），毫秒。 */
  since: number;
  /** 在一起第几天：与 db.ts 的 daysSince 同口径（第 1 天起算）。 */
  days: number;
  anniversary: string | null;
};

/** 与 db.ts 的 daysSince 同口径，但用可注入的 now 复算，测试才能验证天数。 */
function daysTogether(since: number, now: number): number {
  if (!since) return 1;
  return Math.max(1, Math.floor((now - since) / DAY_MS) + 1);
}

/** 只读关系上下文；没有生效中的情侣关系返回 null（space 锁定态用）。 */
function readCoupleContext(
  db: DB,
  userId: string,
  now: number,
): CoupleContext | null {
  const state = getRelationshipState(db, userId, "couple");
  const partner = state.partner;
  if (!state.active || !state.bindingId || !partner) return null;
  const since = state.since ?? 0;
  return {
    bindingId: state.bindingId,
    partner: {
      id: partner.id,
      name: partner.name,
      avatarColor: partner.avatarColor,
      ...(partner.avatarUrl ? { avatarUrl: partner.avatarUrl } : {}),
    },
    since,
    days: daysTogether(since, now),
    anniversary: state.anniversary ?? null,
  };
}

/** 写接口 / 报告 / 默契测试 / 打卡的前置条件：没有情侣关系一律 409。 */
function requireCoupleContext(db: DB, userId: string, now: number): CoupleContext {
  const couple = readCoupleContext(db, userId, now);
  if (!couple) throw new AppError(409, LOVE_ERRORS.noCouple);
  return couple;
}

/** 广播事件里的操作者昵称：老库/极端情况下用户行缺失时退回「TA」，不中断主流程。 */
function actorNameOf(db: DB, userId: string): string {
  return getUserById(db, userId)?.name ?? "TA";
}

/**
 * 两个人单聊的会话 id；没有会话返回 null。
 *
 * direct_key 的拼法必须和 db.ts 的 directKey 一致（两人 id 排序后用 ':' 连接）；
 * 这里刻意**只读**：报告 / 空间打开时如果两个人还没聊过，不能为了统计去
 * getOrCreateDirectConversation，否则会话列表会凭空多出一行空聊天。
 */
function findDirectConversationId(
  db: DB,
  a: string,
  b: string,
): string | null {
  const row = db
    .prepare(
      "SELECT id FROM conversations WHERE direct_key = ? AND kind = 'direct'",
    )
    .get([a, b].sort().join(":")) as { id: string } | undefined;
  return row?.id ?? null;
}

/* -------------------------------------------------------------------------- */
/* 二、恋爱报告（每次现算，不持久化）                                          */
/* -------------------------------------------------------------------------- */

/**
 * 报告的消息口径：单聊里 type 不是 system / poke 且未撤回的消息。
 * 拍一拍不算一句对话（POKE_SPEC §2），否则「总句数」会被双击头像灌水。
 * 北京时间自然日用 '+8 hours' 偏移，不依赖服务器 / 部署机器的时区。
 */
const MESSAGE_FILTER =
  "conversation_id = ? AND type NOT IN ('system', 'poke') AND recalled_at IS NULL";
const BEIJING_DAY_SQL =
  "strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', '+8 hours')";
const BEIJING_HOUR_SQL =
  "CAST(strftime('%H', created_at / 1000, 'unixepoch', '+8 hours') AS INTEGER)";
const BEIJING_WEEKDAY_SQL =
  "CAST(strftime('%w', created_at / 1000, 'unixepoch', '+8 hours') AS INTEGER)";

type MessageAggregateRow = {
  total: number;
  mine: number;
  partner: number;
  first_at: number | null;
  last_at: number | null;
  active_days: number;
  late_night: number;
  text_count: number;
  image_count: number;
  voice_count: number;
  sticker_count: number;
  file_count: number;
  other_count: number;
};

type FirstMessageRow = { type: string; content: string };

type DayRow = { day: string };

type TextSampleRow = {
  sender_id: string;
  content: string;
  created_at: number;
};

/** 非文本消息的「第一句话」占位描述（spec §5.1）。 */
const FIRST_MESSAGE_LABELS: Record<string, string> = {
  image: "一张照片",
  voice: "一条语音",
  sticker: "一个表情包",
  file: "一个文件",
};

/** 报告区间的 SQL 条件与参数（range=30d 时加 created_at 下界）。 */
function rangeFilter(
  range: LoveReportRange,
  now: number,
): { sql: string; params: number[] } {
  if (range !== "30d") return { sql: "", params: [] };
  return { sql: " AND created_at >= ?", params: [now - REPORT_30D_MS] };
}

function emptyReport(
  range: LoveReportRange,
  couple: CoupleContext,
  now: number,
): LoveReport {
  return {
    range,
    generatedAt: now,
    daysTogether: couple.days,
    anniversary: couple.anniversary,
    hasMessages: false,
    totalMessages: 0,
    myMessages: 0,
    partnerMessages: 0,
    firstMessageAt: null,
    firstMessagePreview: "",
    lastMessageAt: null,
    activeDays: 0,
    currentStreakDays: 0,
    longestStreakDays: 0,
    averageMessagesPerDay: 0,
    busiestHour: null,
    busiestWeekday: null,
    lateNightMessages: 0,
    textMessages: 0,
    imageMessages: 0,
    voiceMessages: 0,
    stickerMessages: 0,
    fileMessages: 0,
    otherMessages: 0,
    topEmoji: [],
    keywords: [],
    longestMessageChars: 0,
    longestMessageFrom: null,
    sampleSize: 0,
    truncated: false,
    myMedianReplyMinutes: null,
    partnerMedianReplyMinutes: null,
    fastestReplySeconds: null,
  };
}

/** 第一句话预览：文本取前 24 个码点（emoji 不切断），非文本按类型给占位描述。 */
function firstMessagePreviewOf(type: string, content: string): string {
  if (type === "text") {
    return Array.from(content).slice(0, LOVE_REPORT_PREVIEW_MAX).join("");
  }
  return FIRST_MESSAGE_LABELS[type] ?? "一条消息";
}

/** 中位数（毫秒 → 分钟，保留 1 位小数）；样本为空返回 null。 */
function medianMinutes(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round((median / 60_000) * 10) / 10;
}

/**
 * 回复速度：文本样本里相邻两条不同发送者、间隔 ∈ [0, 6h] 的配对，
 * 按「谁回的那条」归组求中位数；最快一次按秒返回（样本不足时全为 null）。
 */
function replyStatsOf(
  sample: readonly TextSampleRow[],
  viewerId: string,
): Pick<
  LoveReport,
  "myMedianReplyMinutes" | "partnerMedianReplyMinutes" | "fastestReplySeconds"
> {
  const mine: number[] = [];
  const partner: number[] = [];
  const all: number[] = [];
  for (let index = 1; index < sample.length; index += 1) {
    const previous = sample[index - 1];
    const current = sample[index];
    if (previous.sender_id === current.sender_id) continue;
    const delta = current.created_at - previous.created_at;
    if (delta < 0 || delta > LOVE_REPORT_REPLY_WINDOW_MS) continue;
    (current.sender_id === viewerId ? mine : partner).push(delta);
    all.push(delta);
  }
  return {
    myMedianReplyMinutes: medianMinutes(mine),
    partnerMedianReplyMinutes: medianMinutes(partner),
    fastestReplySeconds: all.length
      ? Math.round(Math.min(...all) / 1000)
      : null,
  };
}

/** emoji 计数：按 \p{Extended_Pictographic} 逐个匹配，取 Top 3（同数按先出现）。 */
function topEmojiOf(sample: readonly TextSampleRow[]): { emoji: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const message of sample) {
    for (const match of message.content.matchAll(/\p{Extended_Pictographic}/gu)) {
      counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([emoji, count]) => ({ emoji, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
}

/**
 * 关键词计数：LOVE_REPORT_KEYWORDS 每条只要命中任意一个词就给这条消息记 1 次；
 * 只返回命中过的关键词（按次数从高到低，同数保持词表顺序）。
 */
function keywordsOf(sample: readonly TextSampleRow[]): LoveReport["keywords"] {
  const counts = new Map<string, number>();
  for (const keyword of LOVE_REPORT_KEYWORDS) {
    let count = 0;
    for (const message of sample) {
      if (keyword.words.some((word) => message.content.includes(word))) {
        count += 1;
      }
    }
    if (count > 0) counts.set(keyword.id, count);
  }
  return LOVE_REPORT_KEYWORDS.filter((keyword) => counts.has(keyword.id))
    .map((keyword) => ({
      id: keyword.id,
      label: keyword.label,
      emoji: keyword.emoji,
      count: counts.get(keyword.id) ?? 0,
    }))
    .sort((a, b) => b.count - a.count);
}

/** 按天集合算最长连续聊天天数（连续自然日）。 */
function longestStreakOf(days: readonly string[]): number {
  if (!days.length) return 0;
  let longest = 1;
  let run = 1;
  for (let index = 1; index < days.length; index += 1) {
    if (loveDayDiff(days[index - 1], days[index]) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    longest = Math.max(longest, run);
  }
  return longest;
}

/**
 * 完整恋爱报告。
 *
 * 口径（spec §5.1）：会话 = 两人 direct_key 的单聊；没有会话 / 没有消息时
 * hasMessages = false，其余数字 0 / null；range=30d 只筛消息，daysTogether
 * 仍是关系总天数；文本样本取最近 LOVE_REPORT_SAMPLE_LIMIT 条，超出标记 truncated。
 */
export function getLoveReport(
  db: DB,
  userId: string,
  range: LoveReportRange = "all",
  now = Date.now(),
): LoveReport {
  const couple = requireCoupleContext(db, userId, now);
  const safeRange: LoveReportRange = range === "30d" ? "30d" : "all";
  const conversationId = findDirectConversationId(
    db,
    userId,
    couple.partner.id,
  );
  if (!conversationId) return emptyReport(safeRange, couple, now);

  const filter = rangeFilter(safeRange, now);
  const where = `${MESSAGE_FILTER}${filter.sql}`;
  const whereParams = [conversationId, ...filter.params];

  const aggregate = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN sender_id = ? THEN 1 ELSE 0 END), 0) AS mine,
         COALESCE(SUM(CASE WHEN sender_id <> ? THEN 1 ELSE 0 END), 0) AS partner,
         MIN(created_at) AS first_at,
         MAX(created_at) AS last_at,
         COUNT(DISTINCT ${BEIJING_DAY_SQL}) AS active_days,
         COALESCE(SUM(CASE WHEN ${BEIJING_HOUR_SQL} BETWEEN 0 AND 5 THEN 1 ELSE 0 END), 0) AS late_night,
         COALESCE(SUM(CASE WHEN type = 'text' THEN 1 ELSE 0 END), 0) AS text_count,
         COALESCE(SUM(CASE WHEN type = 'image' THEN 1 ELSE 0 END), 0) AS image_count,
         COALESCE(SUM(CASE WHEN type = 'voice' THEN 1 ELSE 0 END), 0) AS voice_count,
         COALESCE(SUM(CASE WHEN type = 'sticker' THEN 1 ELSE 0 END), 0) AS sticker_count,
         COALESCE(SUM(CASE WHEN type = 'file' THEN 1 ELSE 0 END), 0) AS file_count,
         COALESCE(SUM(CASE WHEN type NOT IN ('text', 'image', 'voice', 'sticker', 'file') THEN 1 ELSE 0 END), 0) AS other_count
       FROM messages
       WHERE ${where}`,
    )
    .get(userId, userId, ...whereParams) as MessageAggregateRow;
  const total = Number(aggregate.total);
  if (total <= 0) return emptyReport(safeRange, couple, now);

  const firstRow = db
    .prepare(
      `SELECT type, content FROM messages
       WHERE ${where}
       ORDER BY created_at ASC, seq ASC
       LIMIT 1`,
    )
    .get(...whereParams) as FirstMessageRow | undefined;

  const dayRows = db
    .prepare(
      `SELECT DISTINCT ${BEIJING_DAY_SQL} AS day
       FROM messages WHERE ${where}
       ORDER BY day ASC`,
    )
    .all(...whereParams) as DayRow[];
  const days = dayRows.map((row) => row.day);

  const busiestHourRow = db
    .prepare(
      `SELECT ${BEIJING_HOUR_SQL} AS value FROM messages
       WHERE ${where}
       GROUP BY value ORDER BY COUNT(*) DESC, value ASC LIMIT 1`,
    )
    .get(...whereParams) as { value: number } | undefined;
  const busiestWeekdayRow = db
    .prepare(
      `SELECT ${BEIJING_WEEKDAY_SQL} AS value FROM messages
       WHERE ${where}
       GROUP BY value ORDER BY COUNT(*) DESC, value ASC LIMIT 1`,
    )
    .get(...whereParams) as { value: number } | undefined;

  // 文本样本：按时间倒序取最近 N 条（超过就是截断），再翻转成正序做内容分析。
  const newestFirst = db
    .prepare(
      `SELECT sender_id, content, created_at FROM messages
       WHERE ${where} AND type = 'text'
       ORDER BY created_at DESC, seq DESC
       LIMIT ?`,
    )
    .all(...whereParams, LOVE_REPORT_SAMPLE_LIMIT) as TextSampleRow[];
  const sample = newestFirst.reverse();

  const textMessages = Number(aggregate.text_count);
  const reply = replyStatsOf(sample, userId);
  // 最长一条按码点数（emoji 算 1 个字），同长保留样本里更早的那条。
  const longest = (() => {
    let chars = 0;
    let from: "me" | "partner" | null = null;
    for (const message of sample) {
      const length = loveCharLength(message.content);
      if (length > chars) {
        chars = length;
        from = message.sender_id === userId ? "me" : "partner";
      }
    }
    return { chars, from };
  })();

  // 平均每天：30 天区间按 30 天算；「全部」按在一起天数算（至少 1 天）。
  const averageDenominator = safeRange === "30d" ? 30 : Math.max(1, couple.days);

  return {
    range: safeRange,
    generatedAt: now,
    daysTogether: couple.days,
    anniversary: couple.anniversary,
    hasMessages: true,
    totalMessages: total,
    myMessages: Number(aggregate.mine),
    partnerMessages: Number(aggregate.partner),
    firstMessageAt: aggregate.first_at === null ? null : Number(aggregate.first_at),
    firstMessagePreview: firstRow
      ? firstMessagePreviewOf(firstRow.type, firstRow.content)
      : "",
    lastMessageAt: aggregate.last_at === null ? null : Number(aggregate.last_at),
    activeDays: Number(aggregate.active_days),
    currentStreakDays: loveStreakDays(days, loveDayKey(now)),
    longestStreakDays: longestStreakOf(days),
    averageMessagesPerDay:
      Math.round((total / averageDenominator) * 10) / 10,
    busiestHour: busiestHourRow ? Number(busiestHourRow.value) : null,
    busiestWeekday: busiestWeekdayRow ? Number(busiestWeekdayRow.value) : null,
    lateNightMessages: Number(aggregate.late_night),
    textMessages,
    imageMessages: Number(aggregate.image_count),
    voiceMessages: Number(aggregate.voice_count),
    stickerMessages: Number(aggregate.sticker_count),
    fileMessages: Number(aggregate.file_count),
    otherMessages: Number(aggregate.other_count),
    topEmoji: topEmojiOf(sample),
    keywords: keywordsOf(sample),
    longestMessageChars: longest.chars,
    longestMessageFrom: longest.from,
    sampleSize: sample.length,
    truncated: textMessages > LOVE_REPORT_SAMPLE_LIMIT,
    myMedianReplyMinutes: reply.myMedianReplyMinutes,
    partnerMedianReplyMinutes: reply.partnerMedianReplyMinutes,
    fastestReplySeconds: reply.fastestReplySeconds,
  };
}

/** 空间页的轻量报告预览：只做两次聚合，不加载 2 万条文本样本。 */
function buildReportPreview(
  db: DB,
  conversationId: string | null,
): LoveSpaceState["report"] {
  if (!conversationId) {
    return { totalMessages: 0, activeDays: 0, hasMessages: false };
  }
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              COUNT(DISTINCT ${BEIJING_DAY_SQL}) AS active_days
       FROM messages WHERE ${MESSAGE_FILTER}`,
    )
    .get(conversationId) as { total: number; active_days: number };
  const total = Number(row.total);
  return {
    totalMessages: total,
    activeDays: Number(row.active_days),
    hasMessages: total > 0,
  };
}

/* -------------------------------------------------------------------------- */
/* 三、情侣默契测试                                                            */
/* -------------------------------------------------------------------------- */

type QuizRoundRow = {
  id: string;
  binding_id: string;
  round_index: number;
  question_ids: string;
  started_by: string;
  created_at: number;
  finished_at: number | null;
};

type QuizAnswerRow = {
  round_id: string;
  user_id: string;
  answers: string;
  submitted_at: number;
};

/** 落库的题目 / 答案快照都是 JSON；解析失败只可能是库被手改，按空处理不让接口 500。 */
function parseQuestionIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseAnswers(
  raw: unknown,
  questionIds: readonly string[],
): LoveQuizAnswer[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const wanted = new Set(questionIds);
  const answers: LoveQuizAnswer[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const questionId = (item as { questionId?: unknown }).questionId;
    const optionId = (item as { optionId?: unknown }).optionId;
    if (typeof questionId !== "string" || !wanted.has(questionId)) continue;
    if (
      optionId !== "a" &&
      optionId !== "b" &&
      optionId !== "c" &&
      optionId !== "d"
    ) {
      continue;
    }
    answers.push({ questionId, optionId });
  }
  return answers;
}

function findAnswerRow(
  db: DB,
  roundId: string,
  userId: string,
): QuizAnswerRow | null {
  const row = db
    .prepare(
      "SELECT * FROM love_quiz_answers WHERE round_id = ? AND user_id = ?",
    )
    .get(roundId, userId) as QuizAnswerRow | undefined;
  return row ?? null;
}

function findLatestRound(db: DB, bindingId: string): QuizRoundRow | null {
  const row = db
    .prepare(
      `SELECT * FROM love_quiz_rounds
       WHERE binding_id = ?
       ORDER BY round_index DESC
       LIMIT 1`,
    )
    .get(bindingId) as QuizRoundRow | undefined;
  return row ?? null;
}

function findOpenRound(db: DB, bindingId: string): QuizRoundRow | null {
  const row = db
    .prepare(
      `SELECT * FROM love_quiz_rounds
       WHERE binding_id = ? AND finished_at IS NULL
       ORDER BY round_index DESC
       LIMIT 1`,
    )
    .get(bindingId) as QuizRoundRow | undefined;
  return row ?? null;
}

function findRoundById(db: DB, roundId: string): QuizRoundRow | null {
  const row = db
    .prepare("SELECT * FROM love_quiz_rounds WHERE id = ?")
    .get(roundId) as QuizRoundRow | undefined;
  return row ?? null;
}

/**
 * 一轮测试的查看者视图。
 *
 * 关键隐私口径：`myAnswers` 只放自己的答案，`partnerSubmitted` 只是布尔；
 * 只有 status = done（双方都提交、finished_at 已写）才带逐题 result，
 * 那时对方的答案才随 result.details 一起出现。
 */
function buildQuizRoundView(
  db: DB,
  round: QuizRoundRow,
  viewerId: string,
  partnerId: string,
): LoveQuizRound {
  const questionIds = parseQuestionIds(round.question_ids);
  const mine = findAnswerRow(db, round.id, viewerId);
  const partnerAnswer = findAnswerRow(db, round.id, partnerId);
  const status: LoveQuizRound["status"] =
    round.finished_at === null ? "open" : "done";
  const myAnswers = mine ? parseAnswers(mine.answers, questionIds) : [];
  const view: LoveQuizRound = {
    id: round.id,
    index: round.round_index,
    questionIds,
    startedAt: round.created_at,
    status,
    mySubmitted: Boolean(mine),
    partnerSubmitted: Boolean(partnerAnswer),
    myAnswers,
  };
  if (
    status === "done" &&
    mine &&
    partnerAnswer &&
    round.finished_at !== null
  ) {
    view.result = loveQuizComputeResult(
      questionIds,
      normalizeLoveQuizAnswers(myAnswers, questionIds),
      normalizeLoveQuizAnswers(
        parseAnswers(partnerAnswer.answers, questionIds),
        questionIds,
      ),
      round.finished_at,
    );
  }
  return view;
}

/**
 * 历史条目：只给分数 / 档位，不带逐题答案。
 * 一轮结束但答案行缺失（脏数据）时直接跳过，不让整页 500。
 */
function buildQuizHistoryEntry(
  db: DB,
  round: QuizRoundRow,
  viewerId: string,
  partnerId: string,
): LoveQuizHistoryEntry | null {
  if (round.finished_at === null) return null;
  const questionIds = parseQuestionIds(round.question_ids);
  const mine = findAnswerRow(db, round.id, viewerId);
  const partnerAnswer = findAnswerRow(db, round.id, partnerId);
  if (!mine || !partnerAnswer) return null;
  const result = loveQuizComputeResult(
    questionIds,
    normalizeLoveQuizAnswers(
      parseAnswers(mine.answers, questionIds),
      questionIds,
    ),
    normalizeLoveQuizAnswers(
      parseAnswers(partnerAnswer.answers, questionIds),
      questionIds,
    ),
    round.finished_at,
  );
  return {
    id: round.id,
    index: round.round_index,
    score: result.score,
    matched: result.matched,
    total: result.total,
    tierTitle: result.tierTitle,
    finishedAt: round.finished_at,
  };
}

/**
 * 默契测试摘要（space / 开始 / 提交共用）。
 *
 * `current` = 最新一轮（open 或 done 都算）：done 时客户端直接展示结果 +
 * 「再来一轮」，不需要额外再拉一次；history 排除 current，只放更早的
 * 已完成轮次（新 → 旧，最多 10 轮）。
 *
 * `lastScore` = 最近一次「已出分」的分数（页头「上次默契」用）：
 * - current 已经 done → 就是 current.result.score。第一轮刚答完时 history 里
 *   还没有它，若只看 history 会错误地返回 null，让客户端显示成「—」；
 * - 否则（没有轮次 / 当前这轮还在答）→ history 里最近一次完成的分数。
 */
function buildQuizSummary(
  db: DB,
  bindingId: string,
  viewerId: string,
  partnerId: string,
): LoveQuizSummary {
  const latest = findLatestRound(db, bindingId);
  const current = latest
    ? buildQuizRoundView(db, latest, viewerId, partnerId)
    : null;
  const historyRows = db
    .prepare(
      `SELECT * FROM love_quiz_rounds
       WHERE binding_id = ? AND finished_at IS NOT NULL AND id != ?
       ORDER BY finished_at DESC, round_index DESC
       LIMIT ?`,
    )
    .all(bindingId, latest?.id ?? "", LOVE_QUIZ_HISTORY_LIMIT) as QuizRoundRow[];
  const history = historyRows
    .map((row) => buildQuizHistoryEntry(db, row, viewerId, partnerId))
    .filter((entry): entry is LoveQuizHistoryEntry => entry !== null);
  const lastScore =
    current?.status === "done" && current.result
      ? current.result.score
      : (history[0]?.score ?? null);
  return {
    current,
    history,
    lastScore,
  };
}

/** 开始一轮默契测试：已有未完成一轮时 409（客户端此时拉最新 space 展示）。 */
export function startLoveQuiz(
  db: DB,
  userId: string,
  realtime: LoveRealtime = null,
  now = Date.now(),
): LoveQuizSummary {
  const couple = requireCoupleContext(db, userId, now);
  if (findOpenRound(db, couple.bindingId)) {
    throw new AppError(409, LOVE_ERRORS.quizOpen);
  }
  const latest = findLatestRound(db, couple.bindingId);
  // round_index 从 1 开始；抽题函数按轮次轮转（第 1 轮传 0，之后每轮后移 7 题）。
  const roundIndex = (latest?.round_index ?? 0) + 1;
  const questionIds = loveQuizQuestionIdsForRound(roundIndex - 1);
  db.prepare(
    `INSERT INTO love_quiz_rounds
       (id, binding_id, round_index, question_ids, started_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    `lq_${randomUUID()}`,
    couple.bindingId,
    roundIndex,
    JSON.stringify(questionIds),
    userId,
    now,
  );
  realtime?.broadcastLove([userId, couple.partner.id], {
    kind: "quiz-start",
    actorId: userId,
    actorName: actorNameOf(db, userId),
  });
  return buildQuizSummary(db, couple.bindingId, userId, couple.partner.id);
}

/**
 * 提交本轮答案（一次交完、不可修改）。
 *
 * - 校验 / 规整都走 shared/love.ts；
 * - 落库与「双方都交了就写 finished_at」放在同一个事务里，避免出现
 *   「答案有了但轮次没结束」或反过来的半截状态；
 * - 双方都交：算分 → 写系统消息到两人单聊 → broadcastLove(quiz-done) +
 *   broadcastSystemMessage，三件事同一次请求完成，客户端收到推送时聊天里已有消息。
 */
export function submitLoveQuizAnswers(
  db: DB,
  userId: string,
  roundId: string,
  rawAnswers: unknown,
  realtime: LoveRealtime = null,
  now = Date.now(),
): LoveQuizSummary {
  const couple = requireCoupleContext(db, userId, now);
  const round = findRoundById(db, roundId);
  // 不属于当前 binding 的轮次按「找不到」处理，避免跨关系探测 / 泄露。
  if (!round || round.binding_id !== couple.bindingId) {
    throw new AppError(404, LOVE_ERRORS.quizNotFound);
  }
  if (round.finished_at !== null) {
    throw new AppError(409, LOVE_ERRORS.quizFinished);
  }
  if (findAnswerRow(db, round.id, userId)) {
    throw new AppError(409, LOVE_ERRORS.quizSubmitted);
  }
  const questionIds = parseQuestionIds(round.question_ids);
  const problem = validateLoveQuizAnswers(rawAnswers, questionIds);
  if (problem) throw new AppError(400, problem || LOVE_ERRORS.quizAnswers);
  const answers = normalizeLoveQuizAnswers(
    rawAnswers as LoveQuizAnswer[],
    questionIds,
  );

  let partnerAnswers: LoveQuizAnswer[] = [];
  let bothSubmitted = false;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO love_quiz_answers (round_id, user_id, answers, submitted_at)
       VALUES (?, ?, ?, ?)`,
    ).run(round.id, userId, JSON.stringify(answers), now);
    const partnerAnswer = findAnswerRow(db, round.id, couple.partner.id);
    bothSubmitted = Boolean(partnerAnswer);
    if (partnerAnswer) {
      partnerAnswers = parseAnswers(partnerAnswer.answers, questionIds);
      db.prepare(
        "UPDATE love_quiz_rounds SET finished_at = ? WHERE id = ?",
      ).run(now, round.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const actorName = actorNameOf(db, userId);
  if (!bothSubmitted) {
    realtime?.broadcastLove([userId, couple.partner.id], {
      kind: "quiz-answer",
      actorId: userId,
      actorName,
    });
    return buildQuizSummary(db, couple.bindingId, userId, couple.partner.id);
  }

  const result = loveQuizComputeResult(
    questionIds,
    answers,
    normalizeLoveQuizAnswers(partnerAnswers, questionIds),
    now,
  );
  const conversationId = getOrCreateDirectConversation(
    db,
    userId,
    couple.partner.id,
  );
  const systemMessage = createSystemMessage(
    db,
    conversationId,
    `你们的默契分：${result.score} 分 · ${result.tierTitle}`,
  );
  realtime?.broadcastLove([userId, couple.partner.id], {
    kind: "quiz-done",
    actorId: userId,
    actorName,
    score: result.score,
  });
  realtime?.broadcastSystemMessage(systemMessage);
  return buildQuizSummary(db, couple.bindingId, userId, couple.partner.id);
}

/* -------------------------------------------------------------------------- */
/* 四、异地恋打卡                                                              */
/* -------------------------------------------------------------------------- */

type CheckinRow = {
  binding_id: string;
  user_id: string;
  day: string;
  mood_id: string;
  note: string;
  city: string;
  created_at: number;
  updated_at: number;
};

/** 打卡入参：全部交给 shared/love.ts 校验 / 清洗，类型保持 unknown。 */
export type LoveCheckinInput = {
  moodId: unknown;
  note?: unknown;
  city?: unknown;
};

function mapCheckinRow(row: CheckinRow): LoveCheckin {
  const mood = loveCheckinMood(row.mood_id);
  return {
    day: row.day,
    moodId: row.mood_id,
    moodEmoji: mood?.emoji ?? "",
    moodLabel: mood?.label ?? row.mood_id,
    note: row.note,
    city: row.city,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * 某个用户「最近一次带城市的打卡」：距离展示只想用双方都能识别的城市，
 * 当天没填城市时回退到最近一次填过的（仍然是他自己最近一次打卡城市）。
 */
function latestCityOf(rows: readonly CheckinRow[]): string | null {
  let best: CheckinRow | null = null;
  for (const row of rows) {
    if (!row.city) continue;
    if (
      !best ||
      row.day > best.day ||
      (row.day === best.day && row.updated_at >= best.updated_at)
    ) {
      best = row;
    }
  }
  return best?.city ?? null;
}

/** 打卡摘要（space / 提交共用）：今日两张卡 + 30 天日历 + 三种连续天数 + 距离。 */
function buildCheckinSummary(
  db: DB,
  bindingId: string,
  viewerId: string,
  partnerId: string,
  now: number,
): LoveCheckinSummary {
  const rows = db
    .prepare("SELECT * FROM love_checkins WHERE binding_id = ?")
    .all(bindingId) as CheckinRow[];
  const mineRows: CheckinRow[] = [];
  const partnerRows: CheckinRow[] = [];
  for (const row of rows) {
    // 理论上只会有两个人的行；别人的行（手改库 / 历史脏数据）一律忽略。
    if (row.user_id === viewerId) mineRows.push(row);
    else if (row.user_id === partnerId) partnerRows.push(row);
  }
  const mineByDay = new Map<string, LoveCheckin>(
    mineRows.map((row) => [row.day, mapCheckinRow(row)]),
  );
  const partnerByDay = new Map<string, LoveCheckin>(
    partnerRows.map((row) => [row.day, mapCheckinRow(row)]),
  );

  const today = loveDayKey(now);
  const days = loveRecentDays(today, LOVE_CHECKIN_CALENDAR_DAYS);
  const calendar: LoveCheckinDay[] = days.map((day) => {
    const mine = mineByDay.get(day) ?? null;
    const partner = partnerByDay.get(day) ?? null;
    return { day, mine, partner, both: Boolean(mine && partner) };
  });
  const todayEntry = calendar[calendar.length - 1];
  const togetherDays = [...mineByDay.keys()].filter((day) =>
    partnerByDay.has(day),
  );
  const cities = {
    mine: latestCityOf(mineRows),
    partner: latestCityOf(partnerRows),
  };

  return {
    day: today,
    today: {
      mine: todayEntry?.mine ?? null,
      partner: todayEntry?.partner ?? null,
      both: todayEntry?.both ?? false,
    },
    calendar,
    // 连续天数从「今天」往前数，今天还没打卡就从昨天起算（shared 纯函数口径）。
    myStreak: loveStreakDays([...mineByDay.keys()], today),
    partnerStreak: loveStreakDays([...partnerByDay.keys()], today),
    togetherStreak: loveStreakDays(togetherDays, today),
    bothDays: calendar.filter((entry) => entry.both).length,
    cities,
    distanceKm: loveCityDistance(cities.mine, cities.partner),
  };
}

/**
 * 打卡 / 当天更新打卡。
 *
 * 每人每天一条：同一天再次提交是 UPDATE（保留 created_at，只动 updated_at /
 * 心情 / 配文 / 城市），不新增记录；「今天」按北京时间自然日切分。
 */
export function saveLoveCheckin(
  db: DB,
  userId: string,
  input: LoveCheckinInput,
  realtime: LoveRealtime = null,
  now = Date.now(),
): LoveCheckinSummary {
  const couple = requireCoupleContext(db, userId, now);
  const moodProblem = validateLoveCheckinMood(input.moodId);
  if (moodProblem) throw new AppError(400, moodProblem);
  const noteProblem = validateLoveCheckinNote(input.note);
  if (noteProblem) throw new AppError(400, noteProblem);
  const cityProblem = validateLoveCheckinCity(input.city);
  if (cityProblem) throw new AppError(400, cityProblem);

  const day = loveDayKey(now);
  db.prepare(
    `INSERT INTO love_checkins
       (binding_id, user_id, day, mood_id, note, city, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(binding_id, user_id, day) DO UPDATE SET
       mood_id = excluded.mood_id,
       note = excluded.note,
       city = excluded.city,
       updated_at = excluded.updated_at`,
  ).run(
    couple.bindingId,
    userId,
    day,
    String(input.moodId),
    normalizeLoveCheckinNote(input.note),
    normalizeLoveCheckinCity(input.city),
    now,
    now,
  );
  realtime?.broadcastLove([userId, couple.partner.id], {
    kind: "checkin",
    actorId: userId,
    actorName: actorNameOf(db, userId),
  });
  return buildCheckinSummary(
    db,
    couple.bindingId,
    userId,
    couple.partner.id,
    now,
  );
}

/* -------------------------------------------------------------------------- */
/* 五、空间聚合                                                                */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/love/space 的聚合：关系摘要 + 报告预览 + 默契测试摘要 + 打卡摘要。
 *
 * 没有生效中的情侣关系 → available=false 且其余字段 null（200，客户端渲染锁定页）；
 * 不需要客户端先请求 /api/relationships 判断权限。
 */
export function getLoveSpace(
  db: DB,
  userId: string,
  now = Date.now(),
): LoveSpaceState {
  const couple = readCoupleContext(db, userId, now);
  if (!couple) {
    return {
      available: false,
      info: null,
      report: null,
      quiz: null,
      checkin: null,
    };
  }
  const info: LoveSpaceInfo = {
    partner: couple.partner,
    bindingId: couple.bindingId,
    since: couple.since,
    days: couple.days,
    anniversary: couple.anniversary,
  };
  const conversationId = findDirectConversationId(
    db,
    userId,
    couple.partner.id,
  );
  return {
    available: true,
    info,
    report: buildReportPreview(db, conversationId),
    quiz: buildQuizSummary(db, couple.bindingId, userId, couple.partner.id),
    checkin: buildCheckinSummary(
      db,
      couple.bindingId,
      userId,
      couple.partner.id,
      now,
    ),
  };
}
