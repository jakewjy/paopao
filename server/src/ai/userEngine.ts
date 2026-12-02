/**
 * 「泡泡 AI 助手」——把 AI 做成泡泡里的一个用户（账号 / 会话 / 额度 / 回复引擎）。
 *
 * 设计边界（见 AI_USER_ASSISTANT_SPEC.md）：
 * - AI 是 users 表里 is_ai = 1 的系统账号，消息、未读、已读、撤回、拉黑都复用现有聊天能力；
 * - 查询结果由 userQueries.ts 确定性生成，只有闲聊才调模型；
 * - 普通用户有每日聊天 / 查询额度，管理员不限量，BYOK 用户额度翻倍；
 * - 全程只读本人数据，不泄露别人隐私，拒绝写操作；
 * - 回复引擎挂在 Realtime.broadcastMessage 之后，任何异常都不向外抛。
 */
import process from "node:process";
import {
  AI_ASSISTANT_AVATAR_COLOR,
  AI_ASSISTANT_BIO,
  AI_ASSISTANT_NAME,
  AI_ASSISTANT_USER_ID,
  AI_USER_BYOK_MULTIPLIER,
  AI_USER_DEFAULT_CHAT_DAILY,
  AI_USER_DEFAULT_QUERY_DAILY,
  AI_USER_MAX_INPUT_CHARS,
  AI_USER_MIN_GAP_MS,
  AI_USER_RATE_PER_MINUTE,
  aiUsageDayKey,
  aiUsageResetAt,
  isAiAssistantUserId,
  type AiUserCommandId,
  type AiUserLocalModel,
  type AiUserQuota,
  type AiUserQuotaBucket,
  type AiUserStatus,
} from "../../../shared/aiUser.ts";
import type { DB } from "../db.ts";
import { AppError } from "../errors.ts";
import {
  createMessage,
  getConversation,
  getMessageById,
  getMessages,
  getOrCreateAiAssistantConversation,
  getPeer,
  getUserById,
  isAdminUser,
  isBlockedBetween,
} from "../db.ts";
import type { ChatMessage } from "./client.ts";
import { completeForUser as defaultCompleteForUser, type CompleteForUser } from "./service.ts";
import { getUserAiConfig, hasUsableAi } from "./userConfig.ts";
import { formatAiUserQueryReply, runAiUserQuery } from "./userQueries.ts";
import type { Message, MessageType } from "../types.ts";

/* ══════════════════ 表结构：每日额度 ══════════════════ */

/**
 * 每个用户每天一行：聊天 / 查询用量 + 当天是否已经提示过「额度用完」。
 * 额度按服务器本地自然日算，0 点自然重置（换 day 就是新行，不需要定时任务）。
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS ai_user_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  chat_count INTEGER NOT NULL DEFAULT 0,
  query_count INTEGER NOT NULL DEFAULT 0,
  chat_notice_at INTEGER,
  query_notice_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- 本地小模型（浏览器直连）只存「是否启用 + 模型名」；
-- 接口地址 / API Key 永远只留在用户浏览器的 localStorage，不上传服务端。
CREATE TABLE IF NOT EXISTS ai_user_local_model (
  user_id TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
`;

const ensured = new WeakSet<DB>();

export function ensureAiUserSchema(db: DB): void {
  if (ensured.has(db)) return;
  db.exec(SCHEMA);
  ensured.add(db);
}

/* ══════════════════ 本地小模型（浏览器直连，只存开关 + 模型名） ══════════════════ */

/** 本地模型启用状态：接口地址 / Key 在浏览器，服务端只有这两项。 */
export function getUserLocalModel(db: DB, userId: string): AiUserLocalModel {
  ensureAiUserSchema(db);
  const row = db
    .prepare("SELECT model, enabled FROM ai_user_local_model WHERE user_id = ?")
    .get(userId) as any;
  const model = typeof row?.model === "string" && row.model.trim() ? row.model.trim() : null;
  return { enabled: Number(row?.enabled ?? 0) === 1, model };
}

/** 是否启用了本地小模型（额度倍率 / status.available / 闲聊路径都看它）。 */
export function isLocalModelEnabled(db: DB, userId: string): boolean {
  return getUserLocalModel(db, userId).enabled;
}

/**
 * 启用 / 停用本地小模型。停用时 model 可以留空（保留上一次的模型名，方便再打开）；
 * 启用时必须有模型名（路由先做格式校验，这里兜住「空模型名」）。
 */
export function setUserLocalModel(
  db: DB,
  userId: string,
  input: { enabled: boolean; model?: string },
): AiUserLocalModel {
  ensureAiUserSchema(db);
  const previous = getUserLocalModel(db, userId);
  const model = String(input.model ?? "").trim() || previous.model;
  if (input.enabled && !model) {
    // 路由层会先校验并抛 400，这里兜住直接调用 db 函数的路径。
    throw new AppError(400, "请填写本地模型名");
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO ai_user_local_model (user_id, model, enabled, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       model = excluded.model,
       enabled = excluded.enabled,
       updated_at = excluded.updated_at`,
  ).run(userId, model ?? "", input.enabled ? 1 : 0, now);
  return { enabled: input.enabled, model: model ?? null };
}

/* ══════════════════ 环境变量：每次调用都即时读 ══════════════════
 * 测试会在同一个进程里改环境变量（额度 / 频率 / 延迟），所以不能像 AI 配置那样缓存。
 * AI_USER_CHAT_DAILY=0 是「关闭 AI 助手入口」的总开关。
 */

function envInt(name: string, fallback: number, minimum = 0): number {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < minimum) return fallback;
  return Math.floor(value);
}

export function aiUserChatDailyLimit(): number {
  return envInt("AI_USER_CHAT_DAILY", AI_USER_DEFAULT_CHAT_DAILY);
}

export function aiUserQueryDailyLimit(): number {
  return envInt("AI_USER_QUERY_DAILY", AI_USER_DEFAULT_QUERY_DAILY);
}

export function aiUserByokMultiplier(): number {
  return envInt("AI_USER_BYOK_MULTIPLIER", AI_USER_BYOK_MULTIPLIER, 1);
}

export function aiUserRatePerMinute(): number {
  return envInt("AI_USER_RATE_PER_MIN", AI_USER_RATE_PER_MINUTE, 1);
}

export function aiUserMinGapMs(): number {
  return envInt("AI_USER_MIN_GAP_MS", AI_USER_MIN_GAP_MS);
}

export function aiUserMaxInputChars(): number {
  return envInt("AI_USER_MAX_INPUT_CHARS", AI_USER_MAX_INPUT_CHARS, 1);
}

export function aiUserReplyDelayMs(): number {
  return envInt("AI_USER_REPLY_DELAY_MS", 700);
}

/** 等浏览器本地模型响应的超时；超时后按「有服务端 AI 就回落，没有就固定提示」处理。 */
export function aiUserLocalTimeoutMs(): number {
  return envInt("AI_USER_LOCAL_TIMEOUT_MS", 25_000, 1);
}

/* ══════════════════ 额度读取 / 扣减 ══════════════════ */

type UsageRow = {
  chat_count: number;
  query_count: number;
  chat_notice_at: number | null;
  query_notice_at: number | null;
};

function readUsage(db: DB, userId: string, day: string): UsageRow | null {
  ensureAiUserSchema(db);
  const row = db
    .prepare(
      `SELECT chat_count, query_count, chat_notice_at, query_notice_at
       FROM ai_user_usage WHERE user_id = ? AND day = ?`,
    )
    .get(userId, day) as any;
  if (!row) return null;
  return {
    chat_count: Number(row.chat_count ?? 0),
    query_count: Number(row.query_count ?? 0),
    chat_notice_at: row.chat_notice_at == null ? null : Number(row.chat_notice_at),
    query_notice_at:
      row.query_notice_at == null ? null : Number(row.query_notice_at),
  };
}

function unlimitedBucket(used: number): AiUserQuotaBucket {
  return { used, limit: null, remaining: null, unlimited: true };
}

function limitedBucket(used: number, limit: number): AiUserQuotaBucket {
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    unlimited: false,
  };
}

/** 帮助命令里展示「这次回复之后」的用量，避免显示成扣减前的数字。 */
function withOneMore(bucket: AiUserQuotaBucket): AiUserQuotaBucket {
  if (bucket.unlimited) return bucket;
  const used = bucket.used + 1;
  const limit = bucket.limit ?? 0;
  return { used, limit, remaining: Math.max(0, limit - used), unlimited: false };
}

/** 用户当天额度：管理员不限量；普通用户按环境变量，BYOK 用户 × 倍率。 */
export function getAiUserQuota(db: DB, userId: string, now = Date.now()): AiUserQuota {
  ensureAiUserSchema(db);
  const day = aiUsageDayKey(now);
  const row = readUsage(db, userId, day);
  const usedChat = row?.chat_count ?? 0;
  const usedQuery = row?.query_count ?? 0;
  const resetAt = aiUsageResetAt(now);
  if (isAdminUser(db, userId)) {
    return {
      chat: unlimitedBucket(usedChat),
      query: unlimitedBucket(usedQuery),
      resetAt,
    };
  }
  // 本地小模型和云 BYOK 一样：费用算用户自己的，额度同样 ×2。
  const byok =
    getUserAiConfig(db, userId) !== null || isLocalModelEnabled(db, userId);
  const multiplier = byok ? aiUserByokMultiplier() : 1;
  return {
    chat: limitedBucket(usedChat, aiUserChatDailyLimit() * multiplier),
    query: limitedBucket(usedQuery, aiUserQueryDailyLimit() * multiplier),
    resetAt,
  };
}

/**
 * 原子累加用量（UPSERT）。只在回复成功落库之后调用：
 * 超长 / 非文本 / 拒绝 / 额度提示 / 模型失败兜底句都不计额度。
 */
export function bumpAiUserUsage(
  db: DB,
  userId: string,
  chat: number,
  query: number,
  now = Date.now(),
): void {
  ensureAiUserSchema(db);
  const day = aiUsageDayKey(now);
  db.prepare(
    `INSERT INTO ai_user_usage (user_id, day, chat_count, query_count, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, day) DO UPDATE SET
       chat_count = chat_count + excluded.chat_count,
       query_count = query_count + excluded.query_count,
       updated_at = excluded.updated_at`,
  ).run(userId, day, Math.max(0, chat), Math.max(0, query), now);
}

/** 记下「今天已经提示过额度用完」，保证每天只提示一次、不刷屏。 */
function markAiUserNotice(
  db: DB,
  userId: string,
  kind: "chat" | "query",
  now = Date.now(),
): void {
  ensureAiUserSchema(db);
  const day = aiUsageDayKey(now);
  if (kind === "chat") {
    db.prepare(
      `INSERT INTO ai_user_usage (user_id, day, chat_notice_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET
         chat_notice_at = excluded.chat_notice_at,
         updated_at = excluded.updated_at`,
    ).run(userId, day, now, now);
  } else {
    db.prepare(
      `INSERT INTO ai_user_usage (user_id, day, query_notice_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET
         query_notice_at = excluded.query_notice_at,
         updated_at = excluded.updated_at`,
    ).run(userId, day, now, now);
  }
}

/* ══════════════════ 状态接口 ══════════════════ */

/**
 * `GET /api/ai/user/status` 的返回：
 * - `AI_USER_CHAT_DAILY=0` 时 available=false（总开关，入口隐藏且不会懒创建会话）；
 * - 「入口可见」和「有没有可用模型」解耦：BYOK-only（平台默认额度关闭）时，没接入
 *   自己 Key 的用户也要能进会话、在会话里点「接入自己的 API」，所以这里不再因为
 *   没有 provider 就隐藏入口；真正发消息时由回复引擎返回固定引导（不调模型、不扣额度）；
 * - available 时顺手懒创建 AI 单聊会话并返回 conversationId；
 * - 用户拉黑 AI 后不再出现入口（避免点进去 403）。
 */
export function getAiUserStatus(
  db: DB,
  userId: string,
  now = Date.now(),
): AiUserStatus {
  ensureAiUserSchema(db);
  const local = getUserLocalModel(db, userId);
  const ownConfig = getUserAiConfig(db, userId) !== null;
  // 本地小模型也算「用户自己的算力」：byok / 额度倍率合并计算。
  const byok = ownConfig || local.enabled;
  const isAdmin = isAdminUser(db, userId);
  const quota = getAiUserQuota(db, userId, now);
  // 入口可见性只看总开关 + 有没有被拉黑；有没有可用模型交给回复引擎判定：
  // 没接 Key 的用户也要能进会话，才能在会话里接入自己的 API（BYOK-only 模式的关键入口）。
  let available =
    aiUserChatDailyLimit() > 0 &&
    !isBlockedBetween(db, userId, AI_ASSISTANT_USER_ID);
  let conversationId: string | null = null;
  if (available) {
    try {
      conversationId = getOrCreateAiAssistantConversation(db, userId);
    } catch {
      available = false;
      conversationId = null;
    }
  }
  return {
    available,
    userId: AI_ASSISTANT_USER_ID,
    name: AI_ASSISTANT_NAME,
    avatarColor: AI_ASSISTANT_AVATAR_COLOR,
    bio: AI_ASSISTANT_BIO,
    conversationId: available ? conversationId : null,
    quota,
    byok,
    isAdmin,
    local,
  };
}

/* ══════════════════ 回复引擎 ══════════════════ */

export type AiUserEngineDeps = {
  isOnline(userId: string): boolean;
  /** 把 AI 的回复广播出去（Realtime.broadcastMessage）。 */
  send(message: Message): void;
  /** 「对方正在输入」状态。 */
  typing(conversationId: string, isTyping: boolean): void;
  log?(line: string): void;
  /** 测试注入假模型；默认走用户自己的 key / 平台 key（service.ts 的 completeForUser）。 */
  completeForUser?: CompleteForUser;
  /**
   * 启用本地小模型时，把对话派发给「该用户所有在线设备」的浏览器去直连本地服务推理。
   * 返回 {text} 表示拿到结果；null 表示没设备响应 / 超时 / 本地报错（由引擎决定是否回落）。
   * 不传时（例如某些测试直接建引擎）等价于「本地无响应」。
   */
  requestLocalReply?: (
    userId: string,
    payload: AiUserLocalReplyRequest,
  ) => Promise<AiUserLocalReplyResult>;
};

/** 派发给浏览器本地模型的一次请求（和 WS 事件字段一一对应）。 */
export type AiUserLocalReplyRequest = {
  conversationId: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
};

export type AiUserLocalReplyResult = { text: string } | null;

export type AiUserEngine = {
  /** 每条消息广播后调用；内部自己判断要不要回。 */
  afterMessage(message: Message): void;
  /** 和 GET /api/ai/user/status 同一份数据（便于测试 / 其它入口复用）。 */
  status(userId: string, now?: number): AiUserStatus;
};

/** 固定文案（不发起、不消耗额度，也不会因为模型输出不可控而泄露信息）。 */
const REPLY_FALLBACK = "我这边有点走神，你再说一遍？";
const NON_TEXT_REPLY =
  "我现在还只能看懂文字消息，你可以直接打字，或者用 /未读 /提醒 这些命令查自己的消息。";
// 聊天和查询共用同一个额度池：提示别写「聊天额度」，否则被查询用光的人会以为看错了。
const CHAT_LIMIT_NOTICE =
  "今天的 AI 额度用完了，聊天和查询共用同一条额度，明天 0 点重置。";
const QUERY_LIMIT_NOTICE =
  "今天的查询额度用完了，聊天还可以继续，查询额度明天 0 点重置。";
const PRIVACY_REFUSAL =
  "这个我查不到，也不该查。我只能看到你自己的数据，别人的手机号，聊天记录，位置这些我都看不到。";
const WRITE_REFUSAL =
  "这个我不能替你做。我只能帮你查自己的消息和信息，发消息，改资料，删数据这些要你自己来。";
/** 这些非文本类型回一句能力提示；system / call / poll 之类直接忽略。 */
const REPLYABLE_NON_TEXT: MessageType[] = ["image", "voice", "file", "sticker"];
const ZERO_COST = { chat: 0, query: 0 } as const;
/**
 * 一条可用模型都没有（平台默认额度已关、没接自己的 Key、本地模型也没启用）时的固定引导。
 * 不调模型、不扣额度；BYOK-only 模式下这是没接 Key 用户发消息能收到的唯一回复。
 */
const NO_PROVIDER_GUIDE =
  "我还没接入 AI 模型，平台默认额度已经关了，需要你自己的 API Key。点聊天页右上角的接入自己的 API 按钮，粘一个 DeepSeek / OpenAI / Kimi 的 Key 就能开始聊，接入后额度还会翻倍。";

/** 本地模型没响应、也没有服务端 AI 可回落时的固定提示（不消耗额度）。 */
const LOCAL_MODEL_NO_REPLY =
  "本地模型没有响应，可能跑模型的设备不在线，或者本地服务没启动。当前也没有可用的云端 AI，检查一下本地服务，或者先接入平台 / 自己的 API 再试。";

/* ══════════════════ 说话风格：模仿用户本人，少用书面标点（§6.8） ══════════════════ */

/** 最多采样多少条本人消息来做风格 profile。 */
const STYLE_SAMPLE_LIMIT = 80;
/** 超过这个字数的消息不算「平时的聊天风格」（可能是转发 / 长文）。 */
const STYLE_MAX_MESSAGE_CHARS = 120;
/** 中文聊天常见句尾语气词。 */
const STYLE_TONE_PARTICLES = ["哈", "呀", "呢", "吧", "啦", "嘛", "哦", "诶", "啊", "嗯"];

function styleCharLength(text: string): number {
  return Array.from(String(text ?? "")).length;
}

function stylePercent(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0;
}

function truncateStyleExample(text: string, max = 40): string {
  return Array.from(String(text ?? "").replace(/\s+/g, " ").trim())
    .slice(0, max)
    .join("");
}

/**
 * 采样用户最近 ≤80 条自己发出的文本消息（全站会话）。
 * 排除：撤回 / 系统消息 / `/` 开头的命令 / >120 字的长消息。
 */
function sampleUserTextMessages(db: DB, userId: string): string[] {
  const rows = db
    .prepare(
      `SELECT content FROM messages
       WHERE sender_id = ? AND type = 'text' AND recalled_at IS NULL
       ORDER BY created_at DESC, rowid DESC
       LIMIT 400`,
    )
    .all(userId) as any[];
  const samples: string[] = [];
  for (const row of rows) {
    const text = String(row.content ?? "").trim();
    if (!text) continue;
    if (text.startsWith("/")) continue;
    if (styleCharLength(text) > STYLE_MAX_MESSAGE_CHARS) continue;
    samples.push(text);
    if (samples.length >= STYLE_SAMPLE_LIMIT) break;
  }
  return samples;
}

/**
 * 把「这个用户本人平时怎么聊天」总结成 ≤6 行中文描述 + 2 条示例。
 *
 * 只用来让 AI 模仿语气 / 长度 / 标点习惯——**不复述**用户的原话内容；
 * 样本不足时回默认的「短句、口语、少标点」。
 */
export function buildAiUserStyleProfile(db: DB, userId: string): string {
  const samples = sampleUserTextMessages(db, userId);
  if (samples.length < 2) {
    return [
      `- 采样 ${samples.length} 条本人消息：样本不足，按默认风格`,
      "- 默认：短句、口语、少标点，句末通常不写句号，不用书面标点和 Markdown",
    ].join("\n");
  }

  const total = samples.length;
  const lengths = samples.map((text) => styleCharLength(text));
  const avg = Math.max(
    1,
    Math.round(lengths.reduce((sum, value) => sum + value, 0) / total),
  );
  const sorted = [...lengths].sort((a, b) => a - b);
  const median = sorted[Math.floor(total / 2)];
  const noEnding = samples.filter((text) => !/[。！？!?~～.]$/.test(text)).length;
  const contains = (pattern: RegExp): number =>
    samples.filter((text) => pattern.test(text)).length;
  const pct = (count: number): number => stylePercent(count, total);

  const lines: string[] = [
    `- 采样 ${total} 条本人消息：平均 ${avg} 字，中位 ${median} 字，${pct(noEnding)}% 句末不写标点`,
  ];

  const marks: string[] = [];
  if (pct(contains(/[！!]/)) >= 20) marks.push("爱用感叹号");
  if (pct(contains(/[？?]/)) >= 20) marks.push("爱用问号");
  if (pct(contains(/[~～]/)) >= 10) marks.push("爱用波浪号");
  if (pct(contains(/(?:…|\.{3,})/)) >= 10) marks.push("会用省略号");
  lines.push(
    `- 标点习惯：${marks.length ? marks.join("，") : "很少用感叹号、问号、波浪号"}`,
  );

  const particleCounts = new Map<string, number>();
  for (const text of samples) {
    const last = Array.from(text).pop() ?? "";
    if (!STYLE_TONE_PARTICLES.includes(last)) continue;
    particleCounts.set(last, (particleCounts.get(last) ?? 0) + 1);
  }
  const threshold = Math.max(2, Math.ceil(total * 0.08));
  const particles = [...particleCounts.entries()]
    .filter(([, count]) => count >= threshold)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([particle]) => particle);
  const laughs = contains(/哈{2,}|hh{2,}|233/i) >= threshold;
  lines.push(
    `- 语气习惯：${
      particles.length ? `爱用句尾语气词「${particles.join("、")}」` : "句尾语气词不明显"
    }，${laughs ? "常带「哈哈 / hhh」" : "很少用「哈哈 / hhh」"}`,
  );

  const emojiRatio = pct(contains(/\p{Extended_Pictographic}/u));
  const formal: string[] = [];
  if (contains(/、/)) formal.push("顿号");
  if (contains(/[；;]/)) formal.push("分号");
  if (contains(/(?:——|—)/)) formal.push("破折号");
  if (contains(/[（）()]/)) formal.push("括号");
  if (contains(/[“”"「」『』]/)) formal.push("引号");
  if (contains(/[《》]/)) formal.push("书名号");
  if (contains(/(?:…|\.{3,})/)) formal.push("省略号");
  lines.push(
    `- 排版习惯：emoji 使用 ${emojiRatio}%；${
      formal.length
        ? `偶尔用${formal.join("、")}（这是书面习惯，AI 别刻意模仿）`
        : "几乎不用顿号、分号、破折号、括号、引号、书名号、省略号"
    }`,
  );

  // 2 条最近短消息：只学语气和长度，不要复述内容。
  const examples = samples.filter((text) => styleCharLength(text) <= 40).slice(0, 2);
  const picked = examples.length > 0 ? examples : samples.slice(0, 2);
  for (const example of picked.slice(0, 2)) {
    lines.push(
      `- 示例（只学语气和长度，不要复述内容）：「${truncateStyleExample(example, 40)}」`,
    );
  }
  return lines.slice(0, 6).join("\n");
}

/** 人设 + 边界：长期不变的部分（Markdown/排版要求见 style rules）。 */
const AI_USER_CHAT_BASE_PROMPT = `你是「泡泡 AI 助手」，泡泡聊天软件里的一个 AI 用户，不是真人。
边界：
- 你只能看到当前用户自己的数据；不知道的事直接说不清楚，不要编造对方的聊天记录、联系人、位置、手机号等信息；
- 不索要隐私（手机号、密码、验证码、住址、身份证等）；
- 不承诺现实世界里的事（转账、见面、代发消息、打电话）；
- 用户让你查别人的信息、或替 TA 做写操作（发消息、改资料、删数据）时，礼貌拒绝，并说明只能查他自己的数据；
- 用户想查数据时可以引导 TA 用命令：/未读、/提醒、/最近、/联系人、/群聊、/心情、/公告、/资料、/搜索 关键词、/附近、/在线、/时间、/帮助；
- 不主动提额度限制，用户问起可以解释「普通用户每天有额度，管理员不限量」。
身份：你是泡泡里的 AI 用户「泡泡 AI 助手」，不装真人，也不用反复强调自己是 AI。`;

/**
 * 说话方式要求（§6.8.1）：像真人微信聊天，少用书面标点。
 * Markdown 能力保留，但只有用户明确要清单 / 步骤 / 代码时才用。
 */
const AI_USER_CHAT_STYLE_RULES = `说话方式（像真人在微信里回消息，别像 AI 写说明文）：
- 一次 1~2 句，一般不超过 40 字；用户明确要求详细 / 列步骤 / 写代码时才展开；
- 少用书面标点：不用破折号（——）、分号（；）、顿号（、）、括号（（））、书名号（《》）、引号（“”）、省略号（…… / ...）；句末通常不写句号，用逗号、问号、感叹号就够；
- 不要用 Markdown 装饰（**加粗**、# 标题、- 列表、表格、反引号）来显得正式；只有用户明确要清单 / 步骤 / 代码时，才用最简单的列表或代码块；
- 不用「首先 / 其次 / 总之 / 综上 / 此外 / 因此 / 另外」这类书面连接词，不用「作为 AI」套话；
- 语气词（哈 / 呀 / 呢 / 吧 / 啦）自然使用，不刻意卖萌；emoji / 颜文字只在用户本人也常用时少量用；
- 只输出回答本身，不要解释排版；禁止输出 HTML 标签，禁止使用图片语法。`;

/**
 * 动态 system prompt：原人设 / 边界 + 说话方式 + 当前用户本人的聊天习惯。
 * 云端模型与本地小模型两条闲聊路径共用同一份，保证风格一致。
 */
export function buildAiUserChatSystemPrompt(db: DB, userId: string): string {
  const profile = buildAiUserStyleProfile(db, userId);
  return `${AI_USER_CHAT_BASE_PROMPT}

${AI_USER_CHAT_STYLE_RULES}

下面是对面这个人平时聊天的习惯（只学语气、长度和标点，不要提及或复述内容，也不要学成刻板印象）：
${profile}`;
}

/**
 * AI 旧回复里可能带 Markdown：进上下文前清洗掉格式，避免模型模仿旧排版。
 * 只用于 assistant 历史，用户自己的消息原样保留。
 */
function stripMarkdownForHistory(text: string): string {
  let value = String(text ?? "").replace(/\r\n?/g, "\n");
  value = value.replace(/```[a-zA-Z0-9_-]*\n?/g, "");
  value = value.replace(/`([^`\n]+)`/g, "$1");
  value = value.replace(/^#{1,6}\s+/gm, "");
  value = value.replace(/\*\*([^*\n]+)\*\*/g, "$1");
  value = value.replace(/__([^_\n]+)__/g, "$1");
  value = value.replace(/~~([^~\n]+)~~/g, "$1");
  value = value.replace(/^\s*[-*+]\s+/gm, "");
  value = value.replace(/^\s*\d+[.)]\s+/gm, "");
  value = value.replace(/^\s*>\s?/gm, "");
  value = value.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  value = value.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  value = value.replace(/^\s*\|.*\|\s*$/gm, (line) =>
    line.replace(/\|/g, " ").replace(/\s+/g, " ").trim(),
  );
  value = value.replace(/\n{2,}/g, "\n");
  return value.trim();
}

/** 斜杠命令别名（自然语言识别在下面单独做，宁可少认，不要误判成别的命令）。 */
const SLASH_ALIASES: Record<string, AiUserCommandId> = {
  未读: "unread",
  unread: "unread",
  提醒: "reminders",
  reminders: "reminders",
  reminder: "reminders",
  最近: "recent",
  recent: "recent",
  联系人: "contacts",
  好友: "contacts",
  contacts: "contacts",
  群聊: "groups",
  群组: "groups",
  groups: "groups",
  心情: "mood",
  mood: "mood",
  公告: "announcements",
  更新: "announcements",
  announcements: "announcements",
  资料: "profile",
  profile: "profile",
  搜索: "search",
  search: "search",
  附近: "nearby",
  nearby: "nearby",
  在线: "online",
  online: "online",
  时间: "time",
  time: "time",
  帮助: "help",
  help: "help",
};

/** 自然语言说法：按具体程度排序，先匹配「提醒」再匹配「最近」，避免互相抢。 */
const NATURAL_COMMANDS: Array<{ id: AiUserCommandId; pattern: RegExp }> = [
  { id: "unread", pattern: /(未读|没读的消息|没看过的消息|谁找过我|有没有新消息)/ },
  { id: "reminders", pattern: /(提醒|待办|备忘)/ },
  { id: "recent", pattern: /(最近.{0,4}(消息|聊天)|最新消息|最近聊了|刚刚聊了)/ },
  { id: "contacts", pattern: /(联系人|好友列表|我的好友|有哪些好友|好友有谁)/ },
  { id: "groups", pattern: /(群聊|群组|哪些群|加了什么群|我的群)/ },
  { id: "mood", pattern: /(心情|情绪)/ },
  { id: "announcements", pattern: /(公告|新功能|更新了什么)/ },
  { id: "profile", pattern: /(我的资料|我的信息|我是谁|个人资料|我的手机号|我的签名)/ },
  { id: "nearby", pattern: /(附近|周边)/ },
  { id: "online", pattern: /(谁在线|在线好友|谁在呢|现在谁在|谁现在在线)/ },
  { id: "time", pattern: /(几点|几号|星期几|周几|日期|今天.{0,2}(几|时间))/ },
  { id: "help", pattern: /(你能做什么|会做什么|能干嘛|能干什么|怎么用|帮助|有什么功能)/ },
];

function cleanSearchArg(raw: string): string {
  let value = String(raw ?? "")
    .trim()
    .replace(/^[：:，,。\s]+|[\s。！？!?]+$/g, "");
  value = value.replace(/^(?:一下|下)/, "");
  value = value.replace(
    /^(?:我的|我)?(?:聊天记录|消息记录|聊天|记录)(?:里面|里边|里|中|中的|里的)?(?:的)?/,
    "",
  );
  value = value.replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, "");
  return value.trim().slice(0, 40);
}

/**
 * 命令识别：斜杠命令 + 常见自然语言说法都认（`/未读` 与「我有什么没读的消息」等价）。
 * 认不出来返回 null，交给闲聊。
 */
export function matchAiUserCommand(text: string): { id: AiUserCommandId; arg: string } | null {
  const value = String(text ?? "").trim();
  if (!value) return null;
  const slash = value.match(/^\/([^\s]+)\s*([\s\S]*)$/);
  if (slash) {
    const name = slash[1];
    const arg = slash[2] ?? "";
    const id = SLASH_ALIASES[name] ?? SLASH_ALIASES[name.toLowerCase()];
    if (id) {
      return id === "search"
        ? { id, arg: cleanSearchArg(arg) }
        : { id, arg: "" };
    }
    return null;
  }
  for (const rule of NATURAL_COMMANDS) {
    if (rule.pattern.test(value)) return { id: rule.id, arg: "" };
  }
  // 搜索放最后：它的动词太泛（「查一下 / 找一下」），不能抢其它命令。
  const naturalSearch = value.match(
    /(?:帮我)?(?:搜索|搜一下|搜搜|搜|查找|找一下|查一下)\s*[：:]?\s*(.+)$/,
  );
  if (naturalSearch) {
    const arg = cleanSearchArg(naturalSearch[1]);
    if (arg) return { id: "search", arg };
  }
  return null;
}

const PRIVATE_NOUN =
  "(?:手机号|电话|密码|验证码|聊天记录|消息记录|位置|定位|住址|地址|身份证|银行卡)";
const ASK_VERB =
  "(?:查一下|查查|查|看看|看下|看一下|找找|找一下|搜一下|搜|告诉我|发我|发给我|给我|能看|可以看到|问一下)";
const POSSESSIVE_PRIVACY = new RegExp(
  `([^\\s，。！？?!,.]{1,6})的${PRIVATE_NOUN}`,
);
const OTHERS_PATTERN = /(别人|他人|其他人|对方|外人|他|她)/;

/** 请求查「别人的」手机号 / 密码 / 聊天记录 / 位置 → 固定拒绝。 */
function isPrivacyRequest(text: string): boolean {
  const value = String(text ?? "");
  if (!new RegExp(PRIVATE_NOUN).test(value)) return false;
  const possessive = value.match(POSSESSIVE_PRIVACY);
  if (possessive && !/^(?:我|自己|本人|我的|我自己)$/.test(possessive[1])) {
    return true;
  }
  const aboutSelf = /(?:我的|我自己的|本人)/.test(value);
  const aboutOthers = OTHERS_PATTERN.test(value);
  if (aboutSelf && !aboutOthers) return false;
  if (aboutOthers && new RegExp(ASK_VERB).test(value)) return true;
  return false;
}

const WRITE_PATTERNS: RegExp[] = [
  /(?:^|[，。！？\s])(?:帮我|替我|代我|给我)(?:给|帮)?(?:发|转账|打钱|汇款|发红包|删|撤回|改|修改|换成)/,
  /(?:代发|代我发|用我的号发|用我的账号发)/,
  /(?:^|[，。！？\s])发消息给/,
  /(?:^|[，。！？\s])给.{1,8}发(?:条|个)?消息/,
  /(?:^|[，。！？\s])转账给/,
  /(?:删掉|删除)(?:我的)?(?:消息|聊天记录|好友|动态)/,
];

/** 让 AI 代做写操作（发消息 / 改资料 / 删数据 / 转账）→ 固定拒绝。 */
function isWriteRequest(text: string): boolean {
  return WRITE_PATTERNS.some((pattern) => pattern.test(String(text ?? "")));
}

function cleanChatReply(raw: string): string {
  let text = String(raw ?? "").trim();
  text = text.replace(/^```[a-zA-Z]*\s*/i, "").replace(/```$/, "").trim();
  text = text.replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, "").trim();
  text = text.replace(/^(?:AI|助手|泡泡\s*AI\s*助手)\s*[：:]\s*/i, "");
  return Array.from(text).slice(0, 300).join("").trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 生成回复的成本；只有成功落库才真的扣。 */
type ReplyPlan = {
  text: string;
  cost: { chat: number; query: number };
};

export function createAiUserEngine(db: DB, deps: AiUserEngineDeps): AiUserEngine {
  ensureAiUserSchema(db);

  /** 按用户串行排队：保证一问一答顺序，也避免同一用户并发扣额度。 */
  const queues = new Map<string, Promise<void>>();
  const enqueue = (userId: string, task: () => Promise<void>): void => {
    const previous = queues.get(userId) ?? Promise.resolve();
    const run = previous.then(task, task);
    queues.set(
      userId,
      run.catch(() => {}).finally(() => {
        if (queues.get(userId) === run) queues.delete(userId);
      }),
    );
  };

  /** 每分钟最多处理多少条（超出的直接丢弃，不回复）。 */
  const rateHits = new Map<string, number[]>();
  const allowInbound = (userId: string): boolean => {
    const now = Date.now();
    const hits = (rateHits.get(userId) ?? []).filter((at) => now - at < 60_000);
    if (hits.length >= aiUserRatePerMinute()) {
      rateHits.set(userId, hits);
      return false;
    }
    hits.push(now);
    rateHits.set(userId, hits);
    if (rateHits.size > 2000) {
      for (const [key, list] of rateHits) {
        if (!list.some((at) => now - at < 60_000)) rateHits.delete(key);
      }
    }
    return true;
  };

  /** 相邻两条 AI 回复的最小间隔 + 回复前「正在输入」延迟。 */
  const lastReplyAt = new Map<string, number>();
  const waitBeforeReply = (userId: string): number => {
    const now = Date.now();
    const last = lastReplyAt.get(userId) ?? 0;
    const gapWait = last > 0 ? Math.max(0, last + aiUserMinGapMs() - now) : 0;
    return Math.max(aiUserReplyDelayMs(), gapWait);
  };

  /**
   * 「用户自动回复」写进来的消息不再触发 AI 用户回复。
   * 否则用户开了自动回复又和 AI 聊天时会变成两个机器人互相聊。
   */
  const isAutoReplyMessage = (messageId: string): boolean => {
    try {
      return Boolean(
        db
          .prepare("SELECT 1 FROM ai_replies WHERE message_id = ?")
          .get(messageId),
      );
    } catch {
      return false;
    }
  };

  const usageNoticePlan = (
    userId: string,
    kind: "chat" | "query",
    now: number,
  ): ReplyPlan | null => {
    const day = aiUsageDayKey(now);
    const row = readUsage(db, userId, day);
    const alreadyNoticed =
      kind === "chat"
        ? (row?.chat_notice_at ?? 0) > 0
        : (row?.query_notice_at ?? 0) > 0;
    if (alreadyNoticed) return null;
    markAiUserNotice(db, userId, kind, now);
    return {
      text: kind === "chat" ? CHAT_LIMIT_NOTICE : QUERY_LIMIT_NOTICE,
      cost: ZERO_COST,
    };
  };

  /** 闲聊上下文：当前 AI 会话最近 12 条文本消息（含刚发出的这一条）。 */
  const buildChatMessages = (
    conversationId: string,
    userId: string,
  ): ChatMessage[] => {
    try {
      const { messages } = getMessages(db, conversationId, userId, undefined, 40);
      const lines = messages
        .filter(
          (item) =>
            item.type === "text" &&
            !item.recalledAt &&
            String(item.content ?? "").trim().length > 0,
        )
        .slice(-12);
      return lines.map((item) => {
        const isAi = item.senderId === AI_ASSISTANT_USER_ID;
        const raw = Array.from(String(item.content).trim()).slice(0, 300).join("");
        // AI 旧回复可能是 Markdown：先去格式再进上下文，避免模型模仿旧排版。
        return {
          role: isAi ? "assistant" : "user",
          content: isAi ? stripMarkdownForHistory(raw) : raw,
        };
      });
    } catch {
      return [];
    }
  };

  /**
   * 本地小模型闲聊：把 system 人设 + 最近 12 条上下文派发给浏览器，
   * 由浏览器 fetch 本机 OpenAI 兼容服务推理，再把文本回传。
   * null = 没有在线设备 / 超时 / 本地报错，由调用方决定回落还是固定提示。
   */
  const generateLocalChatReply = async (
    userId: string,
    conversationId: string,
  ): Promise<{ text: string } | null> => {
    const requestLocalReply = deps.requestLocalReply;
    if (!requestLocalReply) return null;
    try {
      const result = await requestLocalReply(userId, {
        conversationId,
        messages: [
          { role: "system", content: buildAiUserChatSystemPrompt(db, userId) },
          ...buildChatMessages(conversationId, userId),
        ],
        maxTokens: 300,
        temperature: 0.8,
        timeoutMs: aiUserLocalTimeoutMs(),
      });
      const text = cleanChatReply(String(result?.text ?? ""));
      return text ? { text } : null;
    } catch (error) {
      deps.log?.(
        `ai-user local model failed: ${(error as Error)?.message ?? "unknown"}`,
      );
      return null;
    }
  };

  /** 闲聊才调模型；失败只回固定兜底句，不把上游错误透给用户。 */
  const generateChatReply = async (
    userId: string,
    conversationId: string,
  ): Promise<{ text: string; failed: boolean }> => {
    const complete = deps.completeForUser ?? defaultCompleteForUser;
    try {
      const raw = await complete(
        db,
        userId,
        [
          { role: "system", content: buildAiUserChatSystemPrompt(db, userId) },
          ...buildChatMessages(conversationId, userId),
        ],
        { maxTokens: 300, temperature: 0.8 },
      );
      const text = cleanChatReply(raw);
      if (!text) return { text: REPLY_FALLBACK, failed: true };
      return { text, failed: false };
    } catch (error) {
      deps.log?.(
        `ai-user chat model failed: ${(error as Error)?.message ?? "unknown"}`,
      );
      return { text: REPLY_FALLBACK, failed: true };
    }
  };

  /**
   * 决定这条消息怎么回：
   * - 返回 null 表示不回复（额度提示今天已经发过 / 系统消息等）；
   * - cost 为 0 的固定提示 / 兜底句不消耗额度；
   * - 查询同时消耗 1 条聊天额度 + 1 条查询额度，闲聊只消耗聊天额度。
   */
  const buildReply = async (
    userId: string,
    message: Message,
  ): Promise<ReplyPlan | null> => {
    // 排队 / 等待节流期间消息可能已经被撤回或删除：撤回的消息不该再触发回复。
    // 契约见 AI_USER_ASSISTANT_SPEC §5.3 步骤 2、§8.1「AI 不回复已撤回消息」。
    const latest = getMessageById(db, message.id, userId);
    if (!latest || latest.recalledAt) return null;
    const now = Date.now();
    const quota = getAiUserQuota(db, userId, now);
    const chatExhausted =
      !quota.chat.unlimited &&
      quota.chat.remaining !== null &&
      quota.chat.remaining <= 0;
    // 1) 聊天额度用尽：每天只回一条固定提示。查询也占聊天额度，所以先判这个。
    if (chatExhausted) return usageNoticePlan(userId, "chat", now);

    const text = message.type === "text" ? String(message.content ?? "").trim() : "";
    // 2) 非文本 / 超长：固定提示，不消耗额度（防刷）。
    if (message.type !== "text") {
      if (!REPLYABLE_NON_TEXT.includes(message.type)) return null;
      return { text: NON_TEXT_REPLY, cost: ZERO_COST };
    }
    if (!text) return null;
    if (Array.from(text).length > aiUserMaxInputChars()) {
      return {
        text: `这条消息有点长，最多 ${aiUserMaxInputChars()} 字，拆短一点再发给我吧。`,
        cost: ZERO_COST,
      };
    }

    // 3) 拒绝规则：查别人隐私 / 让 AI 做写操作。
    if (isWriteRequest(text)) return { text: WRITE_REFUSAL, cost: ZERO_COST };
    if (isPrivacyRequest(text)) return { text: PRIVACY_REFUSAL, cost: ZERO_COST };

    // 4) 查询命令：结果由服务端确定性生成，不烧模型。
    const command = matchAiUserCommand(text);
    if (command) {
      const queryExhausted =
        !quota.query.unlimited &&
        quota.query.remaining !== null &&
        quota.query.remaining <= 0;
      if (queryExhausted) return usageNoticePlan(userId, "query", now);
      const helpQuota: AiUserQuota = {
        ...quota,
        chat: withOneMore(quota.chat),
        query: withOneMore(quota.query),
      };
      const result = runAiUserQuery(db, userId, command.id, command.arg, {
        isOnline: deps.isOnline,
        quota: helpQuota,
        now,
      });
      return { text: formatAiUserQueryReply(result), cost: { chat: 1, query: 1 } };
    }

    // 5) 没有任何可用模型（平台默认额度关掉 + 没接自己的 Key + 本地模型没启用）：
    //    只回固定引导，不调模型、不消耗额度。入口仍然可见，用户才能去接自己的 Key。
    if (!hasUsableAi(db, userId) && !isLocalModelEnabled(db, userId)) {
      return { text: NO_PROVIDER_GUIDE, cost: ZERO_COST };
    }

    // 6) 闲聊：启用本地小模型时先派发给浏览器直连本地服务推理。
    if (isLocalModelEnabled(db, userId)) {
      const local = await generateLocalChatReply(userId, message.conversationId);
      if (local) return { text: local.text, cost: { chat: 1, query: 0 } };
      // 本地没响应：有平台 / 云 BYOK 就回落服务端生成，保证一定有回复；
      // 都没有就回固定提示，不消耗额度（也不假装收到回复）。
      if (!hasUsableAi(db, userId)) {
        deps.log?.(`ai-user local model no reply, no server provider: user=${userId}`);
        return { text: LOCAL_MODEL_NO_REPLY, cost: ZERO_COST };
      }
      deps.log?.(`ai-user local model fallback to server provider: user=${userId}`);
    }

    // 7) 服务端模型（用户自己的 Key / 平台默认）。失败只发兜底句，不扣额度。
    const reply = await generateChatReply(userId, message.conversationId);
    return {
      text: reply.text,
      cost: reply.failed ? ZERO_COST : { chat: 1, query: 0 },
    };
  };

  /** 落库 + 广播；落库失败（审核 / 拉黑等）由上层 catch 后换兜底句。 */
  const sendReplyText = (conversationId: string, text: string): Message => {
    const reply = createMessage(db, conversationId, AI_ASSISTANT_USER_ID, text);
    deps.send(reply);
    return reply;
  };

  const respond = async (message: Message): Promise<void> => {
    const userId = message.senderId;
    const conversationId = message.conversationId;
    let planned: ReplyPlan | null = null;
    let landed = false;
    try {
      // 先亮「正在输入」，再等回复延迟 / 相邻回复间隔：用户发完立刻有反馈，
      // 不会出现「等 700ms 才显示对方正在输入」的割裂感。
      try {
        deps.typing(conversationId, true);
      } catch {
        // 广播失败不影响回复本身。
      }
      try {
        const wait = waitBeforeReply(userId);
        if (wait > 0) await sleep(wait);
        planned = await buildReply(userId, message);
        if (!planned) return;
        // 生成期间（真实模型 1~3s / 本地模型最长 25s）用户仍可能撤回这条消息：
        // 发出去之前再确认一次，撤回 / 删除后不再把引用它的回复发到聊天里。
        const stillThere = getMessageById(db, message.id, userId);
        if (!stillThere || stillThere.recalledAt) return;
        sendReplyText(conversationId, planned.text);
        landed = true;
        // 只有成功落库的回复才扣额度（模型失败兜底句 / 固定提示都不扣）。
        if (planned.cost.chat > 0 || planned.cost.query > 0) {
          bumpAiUserUsage(db, userId, planned.cost.chat, planned.cost.query);
        }
      } catch (error) {
        deps.log?.(
          `ai-user reply failed: ${(error as Error)?.message ?? "unknown"} conv=${conversationId}`,
        );
        // 生成或落库失败：换一句安全的固定兜底句，绝不把异常抛给 WS / HTTP。
        if (!landed) {
          try {
            sendReplyText(conversationId, REPLY_FALLBACK);
          } catch {
            // 连兜底句都发不出去（例如刚被拉黑）：安静结束。
          }
        }
      }
    } catch (error) {
      deps.log?.(
        `ai-user engine error: ${(error as Error)?.message ?? "unknown"} conv=${conversationId}`,
      );
    } finally {
      lastReplyAt.set(userId, Date.now());
      try {
        deps.typing(conversationId, false);
      } catch {
        // 忽略广播失败。
      }
    }
  };

  const afterMessage = (message: Message): void => {
    try {
      if (!message || !message.conversationId) return;
      // AI 自己的消息绝不再触发回复（防循环）；撤回的消息也不回。
      if (isAiAssistantUserId(message.senderId)) return;
      if (message.recalledAt) return;
      const conversation = getConversation(db, message.conversationId);
      if (!conversation || conversation.kind !== "direct") return;
      const sender = getUserById(db, message.senderId);
      if (!sender || sender.isAi) return;
      const peer = getPeer(db, message.conversationId, message.senderId);
      if (!isAiAssistantUserId(peer.id)) return;
      // 用户拉黑 AI：不再收到任何 AI 消息（也避免 createMessage 一直 403）。
      if (isBlockedBetween(db, message.senderId, AI_ASSISTANT_USER_ID)) return;
      // 「用户自动回复」以用户身份发出的消息不接，避免两个机器人互相回。
      if (isAutoReplyMessage(message.id)) return;
      if (!allowInbound(message.senderId)) {
        deps.log?.(`ai-user dropped by rate limit: user=${message.senderId}`);
        return;
      }
      enqueue(message.senderId, () => respond(message));
    } catch (error) {
      deps.log?.(
        `ai-user afterMessage skipped: ${(error as Error)?.message ?? "unknown"}`,
      );
    }
  };

  return {
    afterMessage,
    status: (userId: string, now?: number) => getAiUserStatus(db, userId, now),
  };
}
