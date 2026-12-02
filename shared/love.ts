/**
 * 恋爱空间（情侣专属）· 前后端共用的唯一契约
 *
 * 四个功能：恋爱报告 / 情侣默契测试 / 纪念日海报 / 异地恋打卡。
 * 这里放「所有会同时被服务端、客户端、验收脚本用到」的东西：
 *
 * - 产品文案（标题 / 空状态 / 锁定说明 / 分数档位 / 打卡心情 / 海报文案）；
 * - 情侣默契测试的题库（24 题 × 4 选项）与选题 / 计分纯函数；
 * - 异地恋城市的坐标表、距离计算、连续打卡天数计算；
 * - 恋爱报告的返回结构和关键词 / 时间文案工具；
 * - 纪念日海报的模板、尺寸、文件名规则（canvas 绘制在客户端）；
 * - 接口返回的 LoveSpaceState / LoveCheckinSummary 等共享类型。
 *
 * 只放纯数据与纯函数：不碰数据库、不碰 DOM、不 import 客户端或服务端代码。
 * 「今天」统一按北京时间（Asia/Shanghai）自然日切分，复用金币系统同一套
 * coinDayKey，避免换部署机器时跨日。
 *
 * 口径说明：
 * - 恋爱空间只对**生效中的情侣（mode = couple）关系**开放，兄弟 / 闺蜜 / 家人 /
 *   自建关系不开放；这是四个功能共同的权限边界（服务端在接口层兜底）。
 * - 情侣默契测试双方独立作答，双方都提交后才知道结果；任何人不能看到对方
 *   未提交的答案。
 * - 打卡每人每天一条，当天可以修改；修改不新增记录。
 */
import { coinDayKey, previousCoinDay } from "./coins.ts";

/* -------------------------------------------------------------------------- */
/* 一、产品文案与入口                                                          */
/* -------------------------------------------------------------------------- */

/** 恋爱空间只对 mode = couple 的生效关系开放。 */
export const LOVE_SPACE_REQUIRED_MODE = "couple";

export const LOVE_SPACE_EYEBROW = "COUPLE SPACE";
export const LOVE_SPACE_NAME = "恋爱空间";
export const LOVE_SPACE_TAGLINE = "只有我们两个人的地方";
export const LOVE_SPACE_DOCK_LABEL = "恋爱";

/** 没有情侣关系时的锁定页文案（页面 + 服务端 409 错误共用）。 */
export const LOVE_SPACE_LOCK_TITLE = "恋爱空间只属于情侣";
export const LOVE_SPACE_LOCK_BODY =
  "先和 TA 绑定情侣关系，恋爱报告、默契测试、纪念日海报、异地恋打卡才会亮起来。";
export const LOVE_SPACE_LOCK_ACTION = "去绑定情侣关系";
export const LOVE_SPACE_REQUIRED_ERROR = "恋爱空间只对绑定了情侣关系的两个人开放";

/** 关闭按钮 / 返回标签。 */
export const LOVE_SPACE_BACK = "返回聊天";

/** 四个分页（客户端顶部 tab；文案与图标 id 都在这里）。 */
export type LoveTabId = "report" | "quiz" | "poster" | "checkin";

export const LOVE_TABS: readonly { id: LoveTabId; label: string; icon: string }[] = [
  { id: "report", label: "恋爱报告", icon: "chart" },
  { id: "quiz", label: "默契测试", icon: "quiz" },
  { id: "poster", label: "纪念日海报", icon: "poster" },
  { id: "checkin", label: "异地恋打卡", icon: "mapPin" },
];

/** 页头副标题里的天数说法（情侣模式固定「在一起的第 N 天」）。 */
export function loveDaysLabel(days: number): string {
  return `在一起的第 ${Math.max(1, Math.floor(days))} 天`;
}

/** 人数统计口径：报告 / 打卡里「我们一起」的通用说法。 */
export const LOVE_TOGETHER_LABEL = "我们一起";

/* -------------------------------------------------------------------------- */
/* 二、恋爱报告                                                                */
/* -------------------------------------------------------------------------- */

/** 报告统计区间：全部历史 / 最近 30 天。 */
export type LoveReportRange = "all" | "30d";

export const LOVE_REPORT_RANGES: readonly { id: LoveReportRange; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "30d", label: "最近 30 天" },
];

/** 报告里「第一句话」预览的最大字数（按码点截断，不切断 emoji）。 */
export const LOVE_REPORT_PREVIEW_MAX = 24;

/** 报告最多分析多少条文本消息：超过就取最近这么多条，并标记 truncated。 */
export const LOVE_REPORT_SAMPLE_LIMIT = 20000;

/** 回复间隔超过这个值就不算「回复」（跨天 / 隔了很久说的话）。 */
export const LOVE_REPORT_REPLY_WINDOW_MS = 6 * 60 * 60 * 1000;

export const LOVE_REPORT_TITLE = "我们的恋爱报告";
export const LOVE_REPORT_EMPTY_TITLE = "还没有聊天记录";
export const LOVE_REPORT_EMPTY_BODY = "去和 TA 说一句晚安，明天的报告就会多一行。";

/** 报告里的关键词统计：命中任意一个词就算一次。 */
export const LOVE_REPORT_KEYWORDS: readonly {
  id: string;
  label: string;
  emoji: string;
  words: readonly string[];
}[] = [
  { id: "goodnight", label: "晚安", emoji: "🌙", words: ["晚安"] },
  { id: "morning", label: "早安", emoji: "🌤", words: ["早安", "早上好"] },
  { id: "miss", label: "想你", emoji: "🥰", words: ["想你"] },
  { id: "love", label: "爱你", emoji: "💗", words: ["爱你", "喜欢你"] },
  { id: "laugh", label: "哈哈", emoji: "😆", words: ["哈哈"] },
  { id: "eat", label: "吃饭", emoji: "🍚", words: ["吃饭", "吃了吗", "吃了没"] },
];

/** 报告里的时间 / 星期文案（服务端只返回数字，客户端用这里格式化）。 */
export function loveHourLabel(hour: number | null): string {
  if (hour === null || !Number.isFinite(hour)) return "还没有数据";
  return `${Math.min(23, Math.max(0, Math.round(hour)))} 点`;
}

export function loveWeekdayLabel(weekday: number | null): string {
  // 0 = 周日，和 SQLite strftime('%w') / Date.getDay() 一致。
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  if (weekday === null || !Number.isFinite(weekday)) return "还没有数据";
  return names[Math.min(6, Math.max(0, Math.round(weekday)))] ?? "还没有数据";
}

/** 回复间隔：把毫秒换成「X 分钟 / X 小时」，null = 还不够算。 */
export function loveReplyLabel(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return "还没有数据";
  if (minutes < 1) return "不到 1 分钟";
  if (minutes < 60) return `${Math.round(minutes)} 分钟`;
  const hours = minutes / 60;
  if (hours < 24) return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} 小时`;
  return `${Math.round(hours / 24)} 天`;
}

export type LoveReportEmoji = { emoji: string; count: number };

export type LoveReportKeyword = {
  id: string;
  label: string;
  emoji: string;
  count: number;
};

/**
 * 恋爱报告（服务端聚合返回，客户端只渲染）。
 *
 * 统计范围：两个人单聊会话里的消息（不含系统消息、不含已撤回）；
 * `range = "30d"` 时只统计最近 30 天，但 `daysTogether` 仍是关系总天数。
 */
export type LoveReport = {
  range: LoveReportRange;
  generatedAt: number;

  /** 在一起多少天（关系锚点，与统计区间无关）。 */
  daysTogether: number;
  anniversary: string | null;

  /** ———— 消息总量 ———— */
  hasMessages: boolean;
  totalMessages: number;
  myMessages: number;
  partnerMessages: number;
  firstMessageAt: number | null;
  firstMessagePreview: string;
  lastMessageAt: number | null;

  /** ———— 聊天习惯 ———— */
  activeDays: number;
  currentStreakDays: number;
  longestStreakDays: number;
  /** 区间内平均每天多少条（保留 1 位小数，客户端展示时决定是否取整）。 */
  averageMessagesPerDay: number;
  busiestHour: number | null;
  busiestWeekday: number | null;
  lateNightMessages: number;

  /** ———— 消息类型 ———— */
  textMessages: number;
  imageMessages: number;
  voiceMessages: number;
  stickerMessages: number;
  fileMessages: number;
  otherMessages: number;

  /** ———— 内容偏好（基于文本消息样本，可能被截断） ———— */
  topEmoji: LoveReportEmoji[];
  keywords: LoveReportKeyword[];
  longestMessageChars: number;
  longestMessageFrom: "me" | "partner" | null;
  sampleSize: number;
  truncated: boolean;

  /** ———— 回复速度（中位数，单位分钟；null = 样本不够） ———— */
  myMedianReplyMinutes: number | null;
  partnerMedianReplyMinutes: number | null;
  fastestReplySeconds: number | null;
};

/* -------------------------------------------------------------------------- */
/* 三、情侣默契测试                                                            */
/* -------------------------------------------------------------------------- */

export type LoveQuizOptionId = "a" | "b" | "c" | "d";

export type LoveQuizOption = { id: LoveQuizOptionId; label: string };

export type LoveQuizQuestion = {
  id: string;
  text: string;
  options: readonly LoveQuizOption[];
};

/** 每轮题目数（题库按轮次轮转抽取，保证每轮不完全一样）。 */
export const LOVE_QUIZ_ROUND_SIZE = 8;

/** 历史记录最多返回多少轮。 */
export const LOVE_QUIZ_HISTORY_LIMIT = 10;

export const LOVE_QUIZ_TITLE = "情侣默契测试";
export const LOVE_QUIZ_INTRO =
  "8 道题，两个人分开答。都答完才看得到默契分——先别偷看对方的答案。";
export const LOVE_QUIZ_START = "开始这一轮";
export const LOVE_QUIZ_SUBMIT = "提交答案";
export const LOVE_QUIZ_WAITING = "已提交，等 TA 答完";
export const LOVE_QUIZ_WAITING_BODY = "TA 答完之后，你们的默契分就会出现在这里。";
export const LOVE_QUIZ_SUBMITTED = "这一轮你已经答过了";
export const LOVE_QUIZ_FINISHED = "这一轮已经结束了";
export const LOVE_QUIZ_OPEN_ERROR = "上一轮还没答完，等 TA 一起完成吧";
export const LOVE_QUIZ_AGAIN = "再来一轮";
export const LOVE_QUIZ_HISTORY_TITLE = "以前的默契分";
export const LOVE_QUIZ_NO_HISTORY = "还没有完成过一轮，先从这一轮开始吧。";
export const LOVE_QUIZ_PARTNER_ANSWERING = "TA 正在答题";
export const LOVE_QUIZ_MATCHED = "想到一块了";
export const LOVE_QUIZ_DIFFERENT = "答案不一样";
export const LOVE_QUIZ_RESULT_LEAD = "我们的默契分";

/** 题库：24 题 × 4 个选项。顺序固定（E2E 依赖「每题选第 1 个」拿 100 分）。 */
export const LOVE_QUIZ_QUESTIONS: readonly LoveQuizQuestion[] = [
  {
    id: "weekend",
    text: "周末最想和 TA 怎么过？",
    options: [
      { id: "a", label: "宅在家里一起躺平" },
      { id: "b", label: "出门逛街、探店" },
      { id: "c", label: "去郊外或公园走走" },
      { id: "d", label: "临时决定，说走就走" },
    ],
  },
  {
    id: "quarrel",
    text: "吵完架，你更希望怎么和好？",
    options: [
      { id: "a", label: "立刻把话说开" },
      { id: "b", label: "各自冷静一会再说" },
      { id: "c", label: "先抱一下，其他慢慢聊" },
      { id: "d", label: "等对方先给台阶" },
    ],
  },
  {
    id: "birthday",
    text: "对方生日，你最想怎么庆祝？",
    options: [
      { id: "a", label: "准备一个惊喜" },
      { id: "b", label: "一起吃顿好的" },
      { id: "c", label: "一起去旅行" },
      { id: "d", label: "手写一封信" },
    ],
  },
  {
    id: "takeout",
    text: "点外卖的时候，谁来做决定？",
    options: [
      { id: "a", label: "我来定，TA 不挑" },
      { id: "b", label: "TA 来定，我随便" },
      { id: "c", label: "一起翻菜单慢慢挑" },
      { id: "d", label: "谁饿谁说了算" },
    ],
  },
  {
    id: "album",
    text: "你手机相册里最多的是？",
    options: [
      { id: "a", label: "两个人的合照" },
      { id: "b", label: "好吃的东西" },
      { id: "c", label: "路上的风景" },
      { id: "d", label: "猫猫狗狗" },
    ],
  },
  {
    id: "emo",
    text: "深夜 emo 的时候，你最希望 TA？",
    options: [
      { id: "a", label: "马上打来电话" },
      { id: "b", label: "安安静静陪着" },
      { id: "c", label: "发一大段话哄我" },
      { id: "d", label: "讲个笑话逗我笑" },
    ],
  },
  {
    id: "anniversary",
    text: "纪念日你更喜欢哪种仪式感？",
    options: [
      { id: "a", label: "精心安排一整天的约会" },
      { id: "b", label: "平平淡淡一起度过" },
      { id: "c", label: "拍一组只属于我们的照片" },
      { id: "d", label: "互相写一封长信" },
    ],
  },
  {
    id: "nickname",
    text: "你平时怎么称呼 TA？",
    options: [
      { id: "a", label: "宝宝、亲爱的" },
      { id: "b", label: "直接叫全名" },
      { id: "c", label: "专属外号" },
      { id: "d", label: "名字里的小名" },
    ],
  },
  {
    id: "movie",
    text: "一起看电影，选片听谁的？",
    options: [
      { id: "a", label: "听我的" },
      { id: "b", label: "听 TA 的" },
      { id: "c", label: "一人一部轮流来" },
      { id: "d", label: "猜拳决定" },
    ],
  },
  {
    id: "long-distance",
    text: "异地的时候，最想收到什么？",
    options: [
      { id: "a", label: "突然出现在楼下" },
      { id: "b", label: "突然打来的电话" },
      { id: "c", label: "一封写得很长的信" },
      { id: "d", label: "从那个城市寄来的快递" },
    ],
  },
  {
    id: "travel-plan",
    text: "两个人去旅行，攻略谁来做？",
    options: [
      { id: "a", label: "我来做，TA 跟着走" },
      { id: "b", label: "TA 来做，我跟着走" },
      { id: "c", label: "一起研究" },
      { id: "d", label: "到了再说" },
    ],
  },
  {
    id: "angry",
    text: "你生气的时候，最容易被什么哄好？",
    options: [
      { id: "a", label: "甜言蜜语" },
      { id: "b", label: "实际的行动" },
      { id: "c", label: "一个很紧的拥抱" },
      { id: "d", label: "让彼此安静一会" },
    ],
  },
  {
    id: "together-dream",
    text: "最想和 TA 一起完成哪件事？",
    options: [
      { id: "a", label: "看一次极光" },
      { id: "b", label: "一起养一只猫" },
      { id: "c", label: "亲手布置一个家" },
      { id: "d", label: "去很多很多地方" },
    ],
  },
  {
    id: "chat-habit",
    text: "聊天的时候，你更常发什么？",
    options: [
      { id: "a", label: "表情包" },
      { id: "b", label: "语音" },
      { id: "c", label: "文字" },
      { id: "d", label: "图片和视频" },
    ],
  },
  {
    id: "forget-anniversary",
    text: "如果 TA 忘了纪念日，你会？",
    options: [
      { id: "a", label: "直接告诉 TA" },
      { id: "b", label: "生一会闷气" },
      { id: "c", label: "半开玩笑地提醒" },
      { id: "d", label: "其实不太在意" },
    ],
  },
  {
    id: "valentine",
    text: "情人节你更想要？",
    options: [
      { id: "a", label: "有仪式感的大餐" },
      { id: "b", label: "精心挑的礼物" },
      { id: "c", label: "两个人在家做饭" },
      { id: "d", label: "一起出去玩一天" },
    ],
  },
  {
    id: "chores",
    text: "家里的家务，你希望怎么分工？",
    options: [
      { id: "a", label: "我多做一些" },
      { id: "b", label: "TA 多做一些" },
      { id: "c", label: "平分" },
      { id: "d", label: "看当天谁有空" },
    ],
  },
  {
    id: "settle",
    text: "如果可以选，你最想和 TA 在哪定居？",
    options: [
      { id: "a", label: "热闹的大城市" },
      { id: "b", label: "舒服的南方小城" },
      { id: "c", label: "离父母近的老家" },
      { id: "d", label: "干脆去国外" },
    ],
  },
  {
    id: "comfort",
    text: "TA 难过的时候，你会？",
    options: [
      { id: "a", label: "什么都不说，陪着" },
      { id: "b", label: "先问清楚发生了什么" },
      { id: "c", label: "拉 TA 出去散心" },
      { id: "d", label: "做一顿好吃的" },
    ],
  },
  {
    id: "proposal",
    text: "你理想中的求婚 / 被求婚？",
    options: [
      { id: "a", label: "盛大一点，有朋友见证" },
      { id: "b", label: "只有两个人的地方" },
      { id: "c", label: "在旅行的路上" },
      { id: "d", label: "日常的某一天，突然发生" },
    ],
  },
  {
    id: "ldr-need",
    text: "你觉得异地恋最需要？",
    options: [
      { id: "a", label: "每天的视频" },
      { id: "b", label: "尽快见面的计划" },
      { id: "c", label: "无条件的信任" },
      { id: "d", label: "共同期待的未来" },
    ],
  },
  {
    id: "chat-line",
    text: "你们的聊天里，最常出现的一句话是？",
    options: [
      { id: "a", label: "吃了吗" },
      { id: "b", label: "在干嘛" },
      { id: "c", label: "想你了" },
      { id: "d", label: "晚安呀" },
    ],
  },
  {
    id: "love-style",
    text: "恋爱里你更像哪一种人？",
    options: [
      { id: "a", label: "主动表达型" },
      { id: "b", label: "安静陪伴型" },
      { id: "c", label: "制造浪漫型" },
      { id: "d", label: "务实照顾型" },
    ],
  },
  {
    id: "good-relation",
    text: "你觉得一段好的关系，最重要的是？",
    options: [
      { id: "a", label: "有话聊" },
      { id: "b", label: "彼此信任" },
      { id: "c", label: "一起成长" },
      { id: "d", label: "舒服自在" },
    ],
  },
];

/** 默契分档位：从高到低匹配，第一档 minScore <= score 即命中。 */
export type LoveQuizTier = {
  id: string;
  minScore: number;
  title: string;
  subtitle: string;
  emoji: string;
};

export const LOVE_QUIZ_TIERS: readonly LoveQuizTier[] = [
  {
    id: "soul",
    minScore: 100,
    title: "天造地设",
    subtitle: "每一题都像提前对过答案",
    emoji: "💞",
  },
  {
    id: "great",
    minScore: 75,
    title: "灵魂同频",
    subtitle: "默契已经写在你们的日常里",
    emoji: "🫶",
  },
  {
    id: "warm",
    minScore: 50,
    title: "渐入佳境",
    subtitle: "有默契，也有新鲜感",
    emoji: "🌤",
  },
  {
    id: "different",
    minScore: 25,
    title: "各有主张",
    subtitle: "不一样，才更想了解对方",
    emoji: "🌱",
  },
  {
    id: "chaos",
    minScore: 0,
    title: "欢喜冤家",
    subtitle: "答案全靠猜，但猜得很开心",
    emoji: "🎈",
  },
];

export function loveQuizTierFor(score: number): LoveQuizTier {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  for (const tier of LOVE_QUIZ_TIERS) {
    if (clamped >= tier.minScore) return tier;
  }
  return LOVE_QUIZ_TIERS[LOVE_QUIZ_TIERS.length - 1];
}

/** 按轮次轮转抽题：第 0 轮取前 8 题，之后每轮整体后移 7 题（24 与 7 互质）。 */
export function loveQuizQuestionIdsForRound(roundIndex: number): string[] {
  const total = LOVE_QUIZ_QUESTIONS.length;
  const size = Math.min(LOVE_QUIZ_ROUND_SIZE, total);
  const index = Math.max(0, Math.floor(roundIndex));
  const offset = (index * 7) % total;
  return Array.from(
    { length: size },
    (_, i) => LOVE_QUIZ_QUESTIONS[(offset + i) % total].id,
  );
}

export function loveQuizQuestion(id: string): LoveQuizQuestion | null {
  return LOVE_QUIZ_QUESTIONS.find((question) => question.id === id) ?? null;
}

export function loveQuizOptionLabel(
  questionId: string,
  optionId: string | null | undefined,
): string {
  if (!optionId) return "没有回答";
  const question = loveQuizQuestion(questionId);
  return question?.options.find((option) => option.id === optionId)?.label ?? "没有回答";
}

/** 一道题的作答（服务端存 JSON；客户端提交 / 回显同结构）。 */
export type LoveQuizAnswer = {
  questionId: string;
  optionId: LoveQuizOptionId;
};

/** 单题比对结果（只在一轮结束后下发）。 */
export type LoveQuizDetail = {
  questionId: string;
  matched: boolean;
  mine: LoveQuizOptionId | null;
  partner: LoveQuizOptionId | null;
};

export type LoveQuizResult = {
  score: number;
  matched: number;
  total: number;
  tierId: string;
  tierTitle: string;
  tierSubtitle: string;
  tierEmoji: string;
  finishedAt: number;
  details: LoveQuizDetail[];
};

/** 一轮测试的客户端视图（对方未提交时看不到对方的答案）。 */
export type LoveQuizRound = {
  id: string;
  /** 第几轮，从 1 开始。 */
  index: number;
  questionIds: string[];
  startedAt: number;
  status: "open" | "done";
  mySubmitted: boolean;
  partnerSubmitted: boolean;
  myAnswers: LoveQuizAnswer[];
  /** 只有双方都提交（status = done）才出现。 */
  result?: LoveQuizResult;
};

export type LoveQuizHistoryEntry = {
  id: string;
  index: number;
  score: number;
  matched: number;
  total: number;
  tierTitle: string;
  finishedAt: number;
};

export type LoveQuizSummary = {
  /**
   * 最新一轮（不管还在答题中还是已经出分）：
   * - status = "open"：按 mySubmitted / partnerSubmitted 展示答题或等待态；
   * - status = "done"：直接展示结果 + 「再来一轮」。
   * `history` 不包含 current，避免同一轮出现两次。
   */
  current: LoveQuizRound | null;
  /** 除 current 外最近 10 轮，新 → 旧。 */
  history: LoveQuizHistoryEntry[];
  lastScore: number | null;
};

/** 校验一轮答案：必须覆盖本轮所有题、选项合法、不能重复。返回错误文案或 null。 */
export function validateLoveQuizAnswers(
  raw: unknown,
  questionIds: readonly string[],
): string | null {
  if (!Array.isArray(raw)) return "答案格式不正确";
  const wanted = new Set(questionIds);
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") return "答案格式不正确";
    const questionId = (item as any).questionId;
    const optionId = (item as any).optionId;
    if (typeof questionId !== "string" || !wanted.has(questionId)) {
      return "答案里有不属于这一轮的题目";
    }
    if (seen.has(questionId)) return "同一道题不能回答两次";
    seen.add(questionId);
    if (optionId !== "a" && optionId !== "b" && optionId !== "c" && optionId !== "d") {
      return "答案里有无效的选项";
    }
  }
  if (seen.size !== questionIds.length) return "还有题目没有回答";
  return null;
}

/** 规整成固定顺序（按本轮题目顺序），方便落库和比对。 */
export function normalizeLoveQuizAnswers(
  raw: readonly LoveQuizAnswer[],
  questionIds: readonly string[],
): LoveQuizAnswer[] {
  const byId = new Map(raw.map((answer) => [answer.questionId, answer.optionId]));
  return questionIds.map((questionId) => ({
    questionId,
    optionId: (byId.get(questionId) ?? "a") as LoveQuizOptionId,
  }));
}

/** 计算一轮结果；双方答案都必须已经规整成同一批题目。 */
export function loveQuizComputeResult(
  questionIds: readonly string[],
  mine: readonly LoveQuizAnswer[],
  partner: readonly LoveQuizAnswer[],
  finishedAt: number,
): LoveQuizResult {
  const mineMap = new Map(mine.map((answer) => [answer.questionId, answer.optionId]));
  const partnerMap = new Map(
    partner.map((answer) => [answer.questionId, answer.optionId]),
  );
  const details: LoveQuizDetail[] = questionIds.map((questionId) => {
    const myOption = mineMap.get(questionId) ?? null;
    const partnerOption = partnerMap.get(questionId) ?? null;
    return {
      questionId,
      matched: Boolean(myOption && partnerOption && myOption === partnerOption),
      mine: myOption,
      partner: partnerOption,
    };
  });
  const total = questionIds.length;
  const matched = details.filter((detail) => detail.matched).length;
  const score = total > 0 ? Math.round((matched / total) * 100) : 0;
  const tier = loveQuizTierFor(score);
  return {
    score,
    matched,
    total,
    tierId: tier.id,
    tierTitle: tier.title,
    tierSubtitle: tier.subtitle,
    tierEmoji: tier.emoji,
    finishedAt,
    details,
  };
}

/* -------------------------------------------------------------------------- */
/* 四、异地恋打卡                                                              */
/* -------------------------------------------------------------------------- */

export type LoveCheckinMood = { id: string; emoji: string; label: string };

export const LOVE_CHECKIN_MOODS: readonly LoveCheckinMood[] = [
  { id: "miss", emoji: "🥰", label: "想你" },
  { id: "happy", emoji: "☀️", label: "开心" },
  { id: "tired", emoji: "🌧️", label: "有点累" },
  { id: "sleepy", emoji: "😴", label: "困了" },
  { id: "busy", emoji: "💼", label: "在忙" },
  { id: "want-hug", emoji: "🫂", label: "想要抱抱" },
];

export const LOVE_CHECKIN_NOTE_MAX = 30;
export const LOVE_CHECKIN_CITY_MAX = 12;
/** 打卡日历展示最近多少天（含今天）。 */
export const LOVE_CHECKIN_CALENDAR_DAYS = 30;

export const LOVE_CHECKIN_TITLE = "异地恋打卡";
export const LOVE_CHECKIN_SUBTITLE =
  "每天一条，让距离变成「今天也在想你」的证据。";
export const LOVE_CHECKIN_ACTION = "打卡";
export const LOVE_CHECKIN_UPDATE = "更新打卡";
export const LOVE_CHECKIN_DONE = "今天已经打过卡了";
export const LOVE_CHECKIN_NOT_YET = "今天还没打卡";
export const LOVE_CHECKIN_PARTNER_NOT_YET = "TA 今天还没打卡";
export const LOVE_CHECKIN_MY_STREAK = "我的连续打卡";
export const LOVE_CHECKIN_TOGETHER_STREAK = "一起连续打卡";
export const LOVE_CHECKIN_BOTH_DAYS = "最近 30 天一起打卡";
export const LOVE_CHECKIN_DISTANCE = "我们的距离";
export const LOVE_CHECKIN_NO_DISTANCE = "填上两个人的城市，就能看到距离";
export const LOVE_CHECKIN_CALENDAR_TITLE = "我们的打卡日历";

export type LoveCheckin = {
  day: string;
  moodId: string;
  moodEmoji: string;
  moodLabel: string;
  note: string;
  city: string;
  createdAt: number;
  updatedAt: number;
};

export type LoveCheckinDay = {
  day: string;
  mine: LoveCheckin | null;
  partner: LoveCheckin | null;
  both: boolean;
};

export type LoveCheckinSummary = {
  /** 今天（北京时间 YYYY-MM-DD）。 */
  day: string;
  today: {
    mine: LoveCheckin | null;
    partner: LoveCheckin | null;
    both: boolean;
  };
  /** 最近 30 天，旧 → 新，最后一项是今天。 */
  calendar: LoveCheckinDay[];
  myStreak: number;
  partnerStreak: number;
  togetherStreak: number;
  /** 日历范围内双方都打卡的天数。 */
  bothDays: number;
  cities: { mine: string | null; partner: string | null };
  /** 双方最近一次打卡的城市都能识别时，算出的直线距离（公里，四舍五入）。 */
  distanceKm: number | null;
};

export function loveCheckinMood(id: string): LoveCheckinMood | null {
  return LOVE_CHECKIN_MOODS.find((mood) => mood.id === id) ?? null;
}

/** 校验心情 id；返回错误文案或 null。 */
export function validateLoveCheckinMood(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return "请选择今天的心情";
  if (!loveCheckinMood(raw)) return "请选择今天的心情";
  return null;
}

/** 清洗打卡配文：去控制字符、折叠空白、去首尾空格（超长交给 validate 报错）。 */
export function normalizeLoveCheckinNote(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2060\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 按码点判长（emoji 算 1 个字）。 */
export function loveCharLength(value: string): number {
  return Array.from(value).length;
}

export function validateLoveCheckinNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "配文格式不正确";
  if (loveCharLength(normalizeLoveCheckinNote(raw)) > LOVE_CHECKIN_NOTE_MAX) {
    return `配文最多 ${LOVE_CHECKIN_NOTE_MAX} 个字`;
  }
  return null;
}

/** 清洗城市名：去空白；空串 = 没填城市。 */
export function normalizeLoveCheckinCity(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return normalizeLoveCheckinNote(raw).slice(0, LOVE_CHECKIN_CITY_MAX);
}

/** 城市必须在 LOVE_CITIES 里（空串允许）。 */
export function validateLoveCheckinCity(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "城市格式不正确";
  const city = normalizeLoveCheckinCity(raw);
  if (!city) return null;
  if (!LOVE_CITIES.some((item) => item.name === city)) {
    return "请从城市列表里选择";
  }
  return null;
}

/* --------------------------- 城市与距离 --------------------------- */

export type LoveCity = { id: string; name: string; lat: number; lng: number };

/**
 * 异地恋打卡可选城市：城市中心坐标，只用于「两地直线距离」这一个展示。
 * 免费文本不接受，避免出现「北京」和「北京市」两种写法算不出距离。
 */
export const LOVE_CITIES: readonly LoveCity[] = [
  { id: "beijing", name: "北京", lat: 39.9042, lng: 116.4074 },
  { id: "shanghai", name: "上海", lat: 31.2304, lng: 121.4737 },
  { id: "guangzhou", name: "广州", lat: 23.1291, lng: 113.2644 },
  { id: "shenzhen", name: "深圳", lat: 22.5431, lng: 114.0579 },
  { id: "hangzhou", name: "杭州", lat: 30.2741, lng: 120.1551 },
  { id: "chengdu", name: "成都", lat: 30.5728, lng: 104.0668 },
  { id: "chongqing", name: "重庆", lat: 29.563, lng: 106.5516 },
  { id: "wuhan", name: "武汉", lat: 30.5928, lng: 114.3055 },
  { id: "xian", name: "西安", lat: 34.3416, lng: 108.9398 },
  { id: "nanjing", name: "南京", lat: 32.0603, lng: 118.7969 },
  { id: "suzhou", name: "苏州", lat: 31.2989, lng: 120.5853 },
  { id: "tianjin", name: "天津", lat: 39.3434, lng: 117.3616 },
  { id: "changsha", name: "长沙", lat: 28.2282, lng: 112.9388 },
  { id: "zhengzhou", name: "郑州", lat: 34.7466, lng: 113.6254 },
  { id: "qingdao", name: "青岛", lat: 36.0671, lng: 120.3826 },
  { id: "dalian", name: "大连", lat: 38.914, lng: 121.6147 },
  { id: "xiamen", name: "厦门", lat: 24.4798, lng: 118.0894 },
  { id: "fuzhou", name: "福州", lat: 26.0745, lng: 119.2965 },
  { id: "kunming", name: "昆明", lat: 25.0389, lng: 102.7183 },
  { id: "hefei", name: "合肥", lat: 31.8206, lng: 117.2272 },
  { id: "jinan", name: "济南", lat: 36.6512, lng: 117.1201 },
  { id: "harbin", name: "哈尔滨", lat: 45.8038, lng: 126.535 },
  { id: "shenyang", name: "沈阳", lat: 41.8057, lng: 123.4315 },
  { id: "nanchang", name: "南昌", lat: 28.682, lng: 115.8579 },
  { id: "nanning", name: "南宁", lat: 22.817, lng: 108.3665 },
  { id: "guiyang", name: "贵阳", lat: 26.647, lng: 106.6302 },
  { id: "lanzhou", name: "兰州", lat: 36.0611, lng: 103.8343 },
  { id: "haikou", name: "海口", lat: 20.044, lng: 110.1999 },
  { id: "sanya", name: "三亚", lat: 18.2528, lng: 109.5119 },
  { id: "urumqi", name: "乌鲁木齐", lat: 43.8256, lng: 87.6168 },
  { id: "lhasa", name: "拉萨", lat: 29.652, lng: 91.1721 },
  { id: "hohhot", name: "呼和浩特", lat: 40.8424, lng: 111.749 },
  { id: "yinchuan", name: "银川", lat: 38.4872, lng: 106.2309 },
  { id: "xining", name: "西宁", lat: 36.6171, lng: 101.7782 },
  { id: "shijiazhuang", name: "石家庄", lat: 38.0428, lng: 114.5149 },
  { id: "taiyuan", name: "太原", lat: 37.8706, lng: 112.5489 },
  { id: "changchun", name: "长春", lat: 43.8171, lng: 125.3235 },
  { id: "ningbo", name: "宁波", lat: 29.8683, lng: 121.544 },
  { id: "wuxi", name: "无锡", lat: 31.4912, lng: 120.3119 },
  { id: "zhuhai", name: "珠海", lat: 22.2707, lng: 113.5767 },
  { id: "foshan", name: "佛山", lat: 23.0215, lng: 113.1214 },
  { id: "dongguan", name: "东莞", lat: 23.0207, lng: 113.7518 },
  { id: "hongkong", name: "香港", lat: 22.3193, lng: 114.1694 },
  { id: "taipei", name: "台北", lat: 25.033, lng: 121.5654 },
];

export function loveCityByName(name: string | null | undefined): LoveCity | null {
  if (!name) return null;
  return LOVE_CITIES.find((city) => city.name === name) ?? null;
}

/** 两点直线距离（公里，四舍五入）；纯函数，服务端 / 客户端 / 测试共用。 */
export function loveDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const earthRadiusKm = 6371;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Math.round(earthRadiusKm * c);
}

/** 距离文案：1067 → 「1,067 公里」；算不出返回 null。 */
export function loveDistanceLabel(km: number | null): string | null {
  if (km === null || !Number.isFinite(km)) return null;
  const rounded = Math.max(0, Math.round(km));
  const grouped = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped} 公里`;
}

/** 两个城市名 → 距离（公里）；任一城市不在列表里返回 null。 */
export function loveCityDistance(
  mine: string | null | undefined,
  partner: string | null | undefined,
): number | null {
  const a = loveCityByName(mine);
  const b = loveCityByName(partner);
  if (!a || !b) return null;
  return loveDistanceKm(a, b);
}

/* --------------------------- 自然日与连续天数 --------------------------- */

/** 「今天」按北京时间切分，和金币系统同一口径。 */
export function loveDayKey(now: number = Date.now()): string {
  return coinDayKey(now);
}

export function previousLoveDay(day: string): string {
  return previousCoinDay(day);
}

/** 两个 YYYY-MM-DD 之间相差多少天（b - a，可为负）。 */
export function loveDayDiff(a: string, b: string): number {
  const parse = (day: string): number => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!match) return Number.NaN;
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  };
  const from = parse(a);
  const to = parse(b);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

/**
 * 连续打卡天数：从「今天」往前数，今天没打卡就从昨天开始算
 * （连续记录还没断，只是今天还没打卡）。一天都没有返回 0。
 */
export function loveStreakDays(days: readonly string[], today: string): number {
  const set = new Set(days);
  let cursor = set.has(today) ? today : previousLoveDay(today);
  let streak = 0;
  while (set.has(cursor)) {
    streak += 1;
    cursor = previousLoveDay(cursor);
  }
  return streak;
}

/** 最近 N 天（含今天）的日期列表，旧 → 新。 */
export function loveRecentDays(
  today: string,
  count: number = LOVE_CHECKIN_CALENDAR_DAYS,
): string[] {
  const days: string[] = [];
  let cursor = today;
  for (let i = 0; i < Math.max(0, count); i += 1) {
    days.push(cursor);
    cursor = previousLoveDay(cursor);
  }
  return days.reverse();
}

/* -------------------------------------------------------------------------- */
/* 五、纪念日与海报                                                            */
/* -------------------------------------------------------------------------- */

/** 纪念日倒计时：下一个纪念日（含今天）离今天几天。 */
export type LoveAnniversary = {
  /** 原始 YYYY-MM-DD（关系设置里的纪念日）。 */
  anniversary: string;
  /** 今年 / 明年的那个 YYYY-MM-DD。 */
  nextDate: string;
  /** 距下一个纪念日还有几天；0 = 就是今天。 */
  daysUntil: number;
  isToday: boolean;
  /** 展示文案：「还有 12 天」/「就是今天」。 */
  label: string;
};

export function loveAnniversaryInfo(
  anniversary: string | null | undefined,
  now: number = Date.now(),
): LoveAnniversary | null {
  const value = anniversary ?? "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const month = Number(match[2]);
  const date = Number(match[3]);
  const today = loveDayKey(now);
  const todayYear = Number(today.slice(0, 4));
  const pad = (val: number) => String(val).padStart(2, "0");
  let nextDate = `${todayYear}-${pad(month)}-${pad(date)}`;
  let daysUntil = loveDayDiff(today, nextDate);
  if (daysUntil < 0) {
    nextDate = `${todayYear + 1}-${pad(month)}-${pad(date)}`;
    daysUntil = loveDayDiff(today, nextDate);
  }
  return {
    anniversary: value,
    nextDate,
    daysUntil,
    isToday: daysUntil === 0,
    label: daysUntil === 0 ? "就是今天" : `还有 ${daysUntil} 天`,
  };
}

/** 在一起的里程碑：海报页和页头用「还差 X 天」的钩子。 */
export const LOVE_MILESTONES: readonly number[] = [
  100, 200, 300, 365, 520, 666, 888, 999, 1000, 1314, 2000, 3000, 5200,
];

/** 下一个里程碑；已经超过最后一个返回 null。 */
export function loveNextMilestone(
  days: number,
): { days: number; remaining: number } | null {
  const current = Math.max(1, Math.floor(days));
  for (const milestone of LOVE_MILESTONES) {
    if (milestone > current) {
      return { days: milestone, remaining: milestone - current };
    }
  }
  return null;
}

export type LoveMilestone = { days: number; reached: boolean };

/** 海报页快捷天数：已经到达的里程碑（最多 4 个，新的在前）。 */
export function loveReachedMilestones(days: number): LoveMilestone[] {
  const current = Math.max(1, Math.floor(days));
  return LOVE_MILESTONES.filter((milestone) => milestone <= current)
    .slice(-4)
    .reverse()
    .map((milestone) => ({ days: milestone, reached: true }));
}

/* --------------------------- 海报模板 --------------------------- */

export const LOVE_POSTER_WIDTH = 1080;
export const LOVE_POSTER_HEIGHT = 1440;
/** 自定义标题最多多少字。 */
export const LOVE_POSTER_TITLE_MAX = 14;
/** 海报文案预设（点一下就填进标题）。 */
export const LOVE_POSTER_TEXTS: readonly string[] = [
  "纪念日快乐",
  "喜欢你的每一天",
  "山海不远，双向奔赴",
  "想和你过每一个今天",
  "今天也想你",
  "我们的故事还很长",
];

export type LovePosterTemplateId = "rose" | "starry" | "mist" | "distance";

/** 海报模板：配色 + 装饰风格，canvas 绘制时按这套色值来。 */
export type LovePosterTemplate = {
  id: LovePosterTemplateId;
  label: string;
  hint: string;
  /** 背景渐变：顶部 → 底部。 */
  background: [string, string];
  ink: string;
  sub: string;
  accent: string;
  soft: string;
  deco: "hearts" | "stars" | "clouds" | "route";
};

export const LOVE_POSTER_TEMPLATES: readonly LovePosterTemplate[] = [
  {
    id: "rose",
    label: "玫瑰告白",
    hint: "热烈一点，把喜欢写在脸上",
    background: ["#FFF1F5", "#F8D6E1"],
    ink: "#4A1B2A",
    sub: "#8C5568",
    accent: "#D23662",
    soft: "#F3B7C9",
    deco: "hearts",
  },
  {
    id: "starry",
    label: "星夜厮守",
    hint: "深夜的星星，替我说想你",
    background: ["#1B2140", "#2C3462"],
    ink: "#F7F3FF",
    sub: "#B6BEE4",
    accent: "#F4C86A",
    soft: "#7C88C8",
    deco: "stars",
  },
  {
    id: "mist",
    label: "晨雾絮语",
    hint: "温柔一点，像刚醒来的清晨",
    background: ["#F5F7FA", "#DDE6F0"],
    ink: "#2B3648",
    sub: "#65758C",
    accent: "#5B7CA6",
    soft: "#BCCDDE",
    deco: "clouds",
  },
  {
    id: "distance",
    label: "双向奔赴",
    hint: "两座城市，一条想你的线",
    background: ["#101827", "#1F3550"],
    ink: "#F4F9FF",
    sub: "#A9BDD4",
    accent: "#5BD1D7",
    soft: "#2F5A78",
    deco: "route",
  },
];

export function lovePosterTemplate(
  id: string | null | undefined,
): LovePosterTemplate {
  return (
    LOVE_POSTER_TEMPLATES.find((template) => template.id === id) ??
    LOVE_POSTER_TEMPLATES[0]
  );
}

/** 海报主标题（天数那一行）。 */
export function lovePosterDayLine(days: number): string {
  return `在一起的第 ${Math.max(1, Math.floor(days))} 天`;
}

/** 下载文件名：泡泡-林一和苏晚-第520天-rose.png（去掉文件系统不喜欢的字符）。 */
export function lovePosterFileName(input: {
  myName: string;
  partnerName: string;
  days: number;
  templateId: string;
}): string {
  const clean = (value: string) =>
    (value || "我们").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").slice(0, 12);
  return `泡泡-${clean(input.myName)}和${clean(input.partnerName)}-第${Math.max(
    1,
    Math.floor(input.days),
  )}天-${input.templateId}.png`;
}

/** 客户端记住上次选的海报模板 / 上次打卡城市，用的 localStorage key。 */
export const LOVE_POSTER_STORAGE_KEY = "paopao-love-poster-template";
export const LOVE_CHECKIN_CITY_STORAGE_KEY = "paopao-love-checkin-city";

/* -------------------------------------------------------------------------- */
/* 六、共享状态 / 事件                                                          */
/* -------------------------------------------------------------------------- */

/** 恋爱空间里的另一伴（脱敏后的公开资料，够渲染头像和名字）。 */
export type LovePartner = {
  id: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
};

/** 关系摘要：页头「在一起的第 N 天」、海报、打卡都用这一份。 */
export type LoveSpaceInfo = {
  partner: LovePartner;
  bindingId: string;
  since: number;
  days: number;
  anniversary: string | null;
};

/** 报告页的轻量预览（space 接口顺带返回，避免进页面就拉整份报告）。 */
export type LoveReportPreview = {
  totalMessages: number;
  activeDays: number;
  hasMessages: boolean;
};

/**
 * GET /api/love/space 的返回体。
 * available = false 时其余字段为 null，客户端渲染锁定页。
 */
export type LoveSpaceState = {
  available: boolean;
  info: LoveSpaceInfo | null;
  report: LoveReportPreview | null;
  quiz: LoveQuizSummary | null;
  checkin: LoveCheckinSummary | null;
};

/** 实时事件 kind：客户端据此更新页面 + 决定提示文案。 */
export type LoveEventKind =
  | "quiz-start"
  | "quiz-answer"
  | "quiz-done"
  | "checkin";

export type LoveUpdatedEvent = {
  type: "love:updated";
  kind: LoveEventKind;
  actorId: string;
  actorName: string;
};

/** 实时提示文案（App 收到 love:updated 时用）。 */
export function loveEventToast(
  kind: LoveEventKind,
  actorName: string,
  extra?: { moodLabel?: string; score?: number },
): string | null {
  const name = actorName || "TA";
  switch (kind) {
    case "quiz-start":
      return `${name} 发起了一轮情侣默契测试`;
    case "quiz-answer":
      return `${name} 答完了，就等你啦`;
    case "quiz-done":
      return `你们的默契分出来了：${extra?.score ?? 0} 分`;
    case "checkin":
      return extra?.moodLabel
        ? `${name} 打卡了：${extra.moodLabel}`
        : `${name} 打卡了`;
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/* 七、接口契约文案（服务端错误 / 客户端兜底共用）                               */
/* -------------------------------------------------------------------------- */

export const LOVE_ERRORS = {
  noCouple: LOVE_SPACE_REQUIRED_ERROR,
  quizOpen: LOVE_QUIZ_OPEN_ERROR,
  quizSubmitted: LOVE_QUIZ_SUBMITTED,
  quizFinished: LOVE_QUIZ_FINISHED,
  quizNotFound: "找不到这一轮测试",
  quizAnswers: "答案格式不正确",
  checkinMood: "请选择今天的心情",
  checkinNote: `配文最多 ${LOVE_CHECKIN_NOTE_MAX} 个字`,
  checkinCity: "请从城市列表里选择",
} as const;
