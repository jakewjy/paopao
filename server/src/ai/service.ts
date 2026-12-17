/**
 * AI 能力服务：AI 帮写（compose）与 AI 自动回复（auto-reply）。
 *
 * 设计边界：
 * - 只读当前会话最近的文本消息作为上下文；不落库、不进训练口径；
 * - compose 只返回文本，发不发由用户在输入框里决定；
 * - auto-reply 只在「本人不在线」时生效，消息照常写进 messages 表，
 *   并在 ai_replies 里记一条映射，客户端据此显示「AI 代回」标签，
 *   用户回来后可以照常撤回 / 接管；
 * - 收到的消息命中敏感关键词（借钱 / 见面 / 地址 / 验证码等）时一律不代回。
 */
import type { DB } from "../db.ts";
import {
  AI_ABUSE_PATTERN as ABUSE_PATTERN,
  AI_TAUNT_PATTERN as TAUNT_PATTERN,
  AI_THREAT_PATTERN as THREAT_PATTERN,
} from "../../../shared/aiHostile.ts";
import {
  createMessage,
  getConversation,
  getMemberIds,
  getMessages,
  getPeer,
  getUserById,
  isMember,
} from "../db.ts";
import type { Message } from "../types.ts";
import { AppError } from "../errors.ts";
import {
  complete,
  parseJsonObject,
  AiError,
  type ChatContentPart,
  type ChatMessage,
  type CompleteOptions,
} from "./client.ts";
import { resolveAiProvider } from "./userConfig.ts";
import { visionModelForBaseUrl } from "../../../shared/aiProviders.ts";
import {
  detectLanguage,
  translateTargetPromptName,
  type TranslateTarget,
} from "../../../shared/aiTranslate.ts";

export type ComposeMode = "reply" | "polish" | "shorten" | "translate";

export type AutoReplyTone = "self" | "concise" | "gentle" | "playful";

/** 拿不准时怎么处理：不代回（默认），或先回一句不涉及事实的缓冲。 */
export type AutoReplyFallback = "none" | "hold";

/**
 * 被骂时怎么回：
 * off = 不回；mild = 犀利（不带脏话）；sharp = 毒舌（不带脏话）；
 * savage = 带脏话（允许常见脏话，但仍禁止死亡威胁、歧视、隐私、家人诅咒）。
 */
export type AutoReplyRetort =
  | "off"
  | "mild"
  | "sharp"
  | "savage"
  | "breakdown"
  | "sarcasm";

export type AutoReplySettings = {
  enabled: boolean;
  tone: AutoReplyTone;
  fallback: AutoReplyFallback;
  retort: AutoReplyRetort;
  /** 自动挑事：你不在时 AI 可能主动找茬/互损，把话头递过去（有频率上限）。 */
  provoke: boolean;
};

/** 离开前留的一句话状态；和具体会话无关，对所有开启自动回复的聊天生效。 */
export type LeaveStatus = {
  text: string;
  setAt: number | null;
};

const TONE_LABELS: Record<AutoReplyTone, string> = {
  self: "像本人平时说话",
  concise: "简洁，不啰嗦",
  gentle: "温柔、照顾对方情绪",
  playful: "轻松、有点俏皮",
};

const COMPOSE_TONES = ["温柔", "直球", "俏皮"] as const;

const SENSITIVE_PATTERN =
  /(借钱|借点钱|借我|转账|打钱|汇款|验证码|密码|银行卡|身份证|户口|地址|住哪|在哪住|在不在家|见面|见个面|出来见|约一下|不舒服|生病|发烧|医院|急诊|工资|涨薪|工作调动|合同|签字|投资|理财|贷款|怀孕|结婚|分手|吵架)/;

/**
 * 对方在问「你是不是 AI / 机器人 / 自动回复」：一律不代回，也不许装成真人否认。
 * 这件事只能由本人回答。
 */
const AI_QUESTION_PATTERN =
  /(是不是\s*(?:ai|AI|机器人|人工智能|自动回复|机器)|是\s*(?:ai|AI)\s*吗|是不是机器人|自动回复的?吗|你是真人吗|是不是真人|是本人吗|你是不是在自动回|机器人吧|ai回的|AI回的)/i;

const DEFAULT_SETTINGS: AutoReplySettings = {
  enabled: false,
  tone: "self",
  fallback: "none",
  retort: "off",
  provoke: false,
};


/** 对骂静默期：对方多久没再骂 / 没再挑衅，就自动关闭对骂与接管。 */
const QUARREL_QUIET_MS = Number(process.env.AI_QUARREL_QUIET_MS ?? 10 * 60 * 1000);

/** 接管回骂：默认接管 30 分钟；这段时间里对方一骂就立刻回击（不管你在不在线）。 */
const TAKEOVER_DEFAULT_MINUTES = 30;

/** 刷屏检测：10 秒内同一会话收到 4 条以上消息算刷屏；回击一次至少隔 3 分钟。 */
const FLOOD_WINDOW_MS = 10_000;
const FLOOD_THRESHOLD = 4;
const FLOOD_MIN_GAP_MS = 3 * 60 * 1000;
const FLOOD_BURST_COUNT = 3;

/** 自动挑事：会话空闲多久后可以挑一次 / 两次之间至少隔多久 / 每天最多几次。 */
const PROVOKE_IDLE_MS = Number(process.env.AI_PROVOKE_IDLE_MS ?? 20 * 60 * 1000);
const PROVOKE_MIN_GAP_MS = 6 * 60 * 60 * 1000;
const PROVOKE_DAILY_LIMIT = 3;

/**
 * 「多方面角度」清单：挑事和回击都从这里选角度，避免每次都骂同一件事。
 * 只允许行为 / 逻辑 / 态度 / 品味层面，不碰性别、地域、民族、疾病、残疾、身材、隐私。
 */
const ROAST_ANGLES = [
  "抓对方话里的逻辑漏洞或自相矛盾",
  "反问他是不是先急了、先破防的是谁",
  "拿他刚说的话原样反打（用他的口吻回敬）",
  "点他只会放狠话、真到行动就缩",
  "调侃他的双标（对别人一套对自己一套）",
  "冷幽默式降维：把这场争吵说成一件很无聊的小事",
  "指出他骂人词汇量太少、翻来覆去就那几句",
  "假装关心式补刀（「是不是最近压力太大了？」）",
  "反讽：正话反说 / 假夸捧杀，把他骂人的话包装成优点夸回去",
  "反讽：用「您」字把他刚才的话礼貌复读回去",
  "直接否定他这一套：「就这？还有别的招吗？」把轻蔑摆在明面上",
  "短句连环追问，逼他对自己的话作解释，不给他喘息",
  "直接点破他没品 / 在装 / 只会这一招，不绕弯子",
];

/** 挑事生成失败时的兜底句（不带脏话、不带威胁，只是找茬语气）。 */
const PROVOKE_FALLBACKS = [
  "你这两天怎么话这么少，是不是背着我偷偷忙什么大事？",
  "你说，咱俩谁更像那种嘴上不饶人、心里最怂的？",
  "刚翻到咱俩之前的聊天，你以前说话没这么冲啊，最近受什么刺激了？",
];

/** 回击生成失败时的兜底：不带脏话的短句，比「不回」有存在感，又不会失控。 */
const RETORT_FALLBACKS: Record<Exclude<AutoReplyRetort, "off">, string[]> = {
  mild: ["说不过就开始骂，你这套没什么用。", "骂人解决不了问题，只能说明你没别的招。"],
  sharp: ["骂人都不带新意的，难怪只能这么说话。", "就这点火力？还有别的招吗。"],
  savage: [
    "他妈的就这点能耐，还敢先开骂？",
    "卧槽，骂人都骂不利索，别出来丢人了。",
    "滚一边去，没空陪你在这发疯。",
  ],
  breakdown: [
    "你骂了半天，除了证明自己没别的本事，还让人看明白你最近过得不太顺。",
    "这么急着骂人，是不是只有这样才能让你感觉自己还有点分量？",
    "道理说不过就开始骂，你赢的只是音量。",
  ],
  sarcasm: [
    "受教了，原来骂人也能骂出优越感，今天算是开了眼。",
    "您说得对，毕竟您连这都能当真，我哪敢反驳。",
    "谢谢您亲自示范什么叫理直气壮地没道理。",
  ],
};

/**
 * 反讽 / 阴阳怪气的常用手法（从网上的怼人帖子 & 修辞技巧里提炼）：
 * - 正话反说、假夸捧杀
 * - 先自降身份再贬低（我哪敢跟您比）
 * - 借用对方逻辑 / 原话反打
 * - 归谬：顺着他的话推到荒谬处
 * - 抢词：把骂人的词顺手还回去
 * - 夸张比喻 / 类比
 * - 阴阳标点与冷处理（就这。行吧，您说得对。）
 * - 假装礼貌 / 关心式补刀
 */
const SARCASM_TECHNIQUES = [
  "正话反说、假夸捧杀：把他骂人的话包装成「优点」再夸回去",
  "先自降身份再贬低：「我哪敢跟您比」",
  "借用他的逻辑或原话反打（「还不是被你传染的」）",
  "归谬：顺着他的话推到一个荒谬结论",
  "抢词：把他骂人的词顺手还给他（「不要了，正好你没有」）",
  "夸张比喻，把这场吵架说成一件很可笑的小事",
  "阴阳标点与冷处理：就这。行吧，您说得对。",
  "假装礼貌 / 关心式补刀：「谢谢您的教诲，祝您也活到老学到老」",
];

/**
 * 「带脏话」档的最后一道闸：脏话可以，但这些内容放出去就是真结仇了。
 * 命中就换成安全脏话兜底句。
 */
/** 刷屏回击的兜底句（生成失败或命中硬拦截时用）。 */
const FLOOD_FALLBACKS: Record<Exclude<AutoReplyRetort, "off">, string[]> = {
  mild: ["一句一句刷，手不酸吗？", "有这功夫不如把话想清楚。", "慢慢发，我等着。"],
  sharp: ["刷这么多条，是想靠数量赢？", "打字快不代表你有理。", "你这一串，句句都在证明你急了。"],
  savage: ["他妈的，刷屏算什么本事？", "卧槽，你这是手抖还是心虚？", "滚，一条条发都嫌你吵。"],
  breakdown: [
    "一口气发这么多，是不是怕停下来就得面对自己没理？",
    "刷得越急，越像在给自己壮胆。",
    "你这刷屏的样子，挺让人替你尴尬的。",
  ],
  sarcasm: [
    "就这？刷屏都刷不出点新意。",
    "您继续，我这边正好缺个乐子。",
    "谢谢您表演，票钱就不收了。",
  ],
};

/** 用来判断模型到底有没有「带脏话」：没带就换成兜底脏话句，保证这一档名副其实。 */
const PROFANITY_PATTERN =
  /(他妈|妈的|卧槽|我操|操你|傻逼|煞笔|有病|闭嘴|放屁|滚远|滚一边|滚蛋)/;

const RETORT_HARD_BLOCK =
  /(死全家|全家死|你妈死|妈的死|去死|弄死|杀了|砍死|打死|揍死|自杀|跳楼|轻生|不配活|活着浪费|死了算了|艾滋|残疾|瘸子|瞎子|聋子|婊子|妓女|强奸|性侵|约炮|地址|住址|电话号|民族|支那|地域狗)/;

/** fallback = hold 时的「缓冲句」：只说晚点回，不涉及任何具体事实。 */
const HOLD_TEXTS: Record<AutoReplyTone, string> = {
  self: "在忙，晚点回你～",
  concise: "晚点回你",
  gentle: "我现在有点事，晚点回你哈～",
  playful: "在忙，忙完找你～",
};

/** 离开状态有效期：2 小时后不再被引用，避免用早上的状态回晚上的消息。 */
const STATUS_TTL_MS = 2 * 60 * 60 * 1000;
const STATUS_MAX_CHARS = 40;

/**
 * 需要本人真实状态才能回答的问题（到没到家 / 在哪 / 在干嘛 / 吃了吗…）。
 * 没留离开状态时一律不代回 —— 模型猜出来的「到了」就是撒谎。
 */
const STATUS_QUESTION_PATTERN =
  /(到家|到了吗|到了没|到没到|到哪|到哪儿|到哪了|在哪|在哪儿|在干嘛|在干什么|在做什么|忙吗|忙不忙|睡了吗|睡着了吗|醒了吗|起床了吗|吃了吗|吃饭了吗|吃过了吗|下班了吗|下班没|出门了吗|出门没|走了吗|出发了吗|出发没|几点的车|多久到|什么时候到|快到了吗|路上吗|在路上了吗)/;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ai_auto_reply (
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  tone TEXT NOT NULL DEFAULT 'self',
  hourly_limit INTEGER NOT NULL DEFAULT 3,
  fallback TEXT NOT NULL DEFAULT 'none',
  retort TEXT NOT NULL DEFAULT 'off',
  provoke INTEGER NOT NULL DEFAULT 0,
  takeover_until INTEGER,
  status_text TEXT,
  status_set_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
);

-- 离开状态是「你的状态」，不是「这个会话的状态」：所有开了自动回复的聊天共用一份。
CREATE TABLE IF NOT EXISTS ai_leave_status (
  user_id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  set_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_replies (
  message_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  source_message_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_replies_source
  ON ai_replies(source_message_id) WHERE source_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_replies_user_time
  ON ai_replies(user_id, created_at DESC);
`;

const ensured = new WeakSet<DB>();

function ensureColumn(db: DB, table: string, column: string, ddl: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as any[];
  if (columns.some((row) => row.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

export function ensureAiSchema(db: DB): void {
  if (ensured.has(db)) return;
  db.exec(SCHEMA);
  // 后加的列：老库运行时补列，不要求重建数据库。
  ensureColumn(db, "ai_auto_reply", "status_text", "status_text TEXT");
  ensureColumn(db, "ai_auto_reply", "status_set_at", "status_set_at INTEGER");
  ensureColumn(db, "ai_auto_reply", "fallback", "fallback TEXT NOT NULL DEFAULT 'none'");
  ensureColumn(db, "ai_auto_reply", "retort", "retort TEXT NOT NULL DEFAULT 'off'");
  ensureColumn(db, "ai_auto_reply", "provoke", "provoke INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "ai_auto_reply", "takeover_until", "takeover_until INTEGER");
  // 记录这条 AI 回复是「普通代回」还是「被骂后的回击」，用来单独算对骂冷却。
  ensureColumn(db, "ai_replies", "kind", "kind TEXT NOT NULL DEFAULT 'normal'");
  ensured.add(db);
}

function normalizeTone(value: unknown): AutoReplyTone {
  return value === "concise" || value === "gentle" || value === "playful" || value === "self"
    ? value
    : "self";
}

function normalizeFallback(value: unknown): AutoReplyFallback {
  return value === "hold" ? "hold" : "none";
}

function normalizeRetort(value: unknown): AutoReplyRetort {
  if (
    value === "mild" ||
    value === "sharp" ||
    value === "savage" ||
    value === "breakdown" ||
    value === "sarcasm"
  ) {
    return value;
  }
  return "off";
}

export function getAutoReplySettings(
  db: DB,
  userId: string,
  conversationId: string,
): AutoReplySettings {
  ensureAiSchema(db);
  const row = db
    .prepare(
      "SELECT enabled, tone, fallback, retort, provoke FROM ai_auto_reply WHERE user_id = ? AND conversation_id = ?",
    )
    .get(userId, conversationId) as any;
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    enabled: Number(row.enabled) === 1,
    tone: normalizeTone(row.tone),
    fallback: normalizeFallback(row.fallback),
    retort: normalizeRetort(row.retort),
    provoke: Number(row.provoke) === 1,
  };
}

/** 读「离开状态」：和会话无关，2 小时自动过期。 */
export function getLeaveStatus(db: DB, userId: string): LeaveStatus {
  ensureAiSchema(db);
  const row = db
    .prepare("SELECT text, set_at FROM ai_leave_status WHERE user_id = ?")
    .get(userId) as any;
  if (!row) return { text: "", setAt: null };
  const setAt = Number(row.set_at);
  if (!Number.isFinite(setAt) || Date.now() - setAt >= STATUS_TTL_MS) {
    return { text: "", setAt: null };
  }
  return { text: String(row.text ?? ""), setAt };
}

export function saveLeaveStatus(
  db: DB,
  userId: string,
  text: string,
): LeaveStatus {
  ensureAiSchema(db);
  const cleaned = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, STATUS_MAX_CHARS);
  if (!cleaned) {
    db.prepare("DELETE FROM ai_leave_status WHERE user_id = ?").run(userId);
    return { text: "", setAt: null };
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO ai_leave_status (user_id, text, set_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET text = excluded.text, set_at = excluded.set_at`,
  ).run(userId, cleaned, now);
  return { text: cleaned, setAt: now };
}

export function saveAutoReplySettings(
  db: DB,
  userId: string,
  conversationId: string,
  patch: Partial<AutoReplySettings>,
): AutoReplySettings {
  ensureAiSchema(db);
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind !== "direct") {
    throw new AppError(400, "AI 自动回复目前只支持单聊");
  }
  const current = getAutoReplySettings(db, userId, conversationId);
  const now = Date.now();
  const next: AutoReplySettings = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    tone: patch.tone === undefined ? current.tone : normalizeTone(patch.tone),
    fallback:
      patch.fallback === undefined ? current.fallback : normalizeFallback(patch.fallback),
    retort: patch.retort === undefined ? current.retort : normalizeRetort(patch.retort),
    provoke: typeof patch.provoke === "boolean" ? patch.provoke : current.provoke,
  };
  db.prepare(
    `INSERT INTO ai_auto_reply
       (user_id, conversation_id, enabled, tone, fallback, retort, provoke, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, conversation_id) DO UPDATE SET
       enabled = excluded.enabled,
       tone = excluded.tone,
       fallback = excluded.fallback,
       retort = excluded.retort,
       provoke = excluded.provoke,
       updated_at = excluded.updated_at`,
  ).run(
    userId,
    conversationId,
    next.enabled ? 1 : 0,
    next.tone,
    next.fallback,
    next.retort,
    next.provoke ? 1 : 0,
    now,
  );
  return next;
}

/** 某会话里由 AI 代「当前用户」发出的消息 id（只返回自己的，对方看不到标签）。 */
export function listAiReplyMessageIds(
  db: DB,
  userId: string,
  conversationId: string,
): string[] {
  ensureAiSchema(db);
  if (!isMember(db, conversationId, userId)) return [];
  const rows = db
    .prepare(
      `SELECT message_id FROM ai_replies
       WHERE user_id = ? AND conversation_id = ?
       ORDER BY created_at DESC LIMIT 300`,
    )
    .all(userId, conversationId) as any[];
  return rows.map((row) => String(row.message_id));
}

/** 这个会话里最近一条 AI 回复的时间；用来做「同一会话 1 分钟内只回一次」的冷却。 */
export function lastAiReplyAt(
  db: DB,
  userId: string,
  conversationId: string,
): number {
  ensureAiSchema(db);
  const row = db
    .prepare(
      "SELECT created_at FROM ai_replies WHERE user_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .get(userId, conversationId) as any;
  return row ? Number(row.created_at) : 0;
}

/** 这个会话里最近一条「回击」的时间；对骂冷却比普通代回长得多。 */
export function lastRetortAt(db: DB, userId: string, conversationId: string): number {
  ensureAiSchema(db);
  const row = db
    .prepare(
      "SELECT created_at FROM ai_replies WHERE user_id = ? AND conversation_id = ? AND kind = 'retort' ORDER BY created_at DESC LIMIT 1",
    )
    .get(userId, conversationId) as any;
  return row ? Number(row.created_at) : 0;
}

/** 读「接管回骂」到期时间；过期或没设返回 0。 */
export function getTakeoverUntil(db: DB, userId: string, conversationId: string): number {
  ensureAiSchema(db);
  const row = db
    .prepare(
      "SELECT takeover_until FROM ai_auto_reply WHERE user_id = ? AND conversation_id = ?",
    )
    .get(userId, conversationId) as any;
  const until = Number(row?.takeover_until ?? 0);
  return until > Date.now() ? until : 0;
}

/**
 * 开启 / 结束「接管回骂」。即使自动回复没开也能用：
 * 用户被骂时点一下，AI 就在接下来 N 分钟里接管回骂。
 */
export function setTakeover(
  db: DB,
  userId: string,
  conversationId: string,
  minutes: number | null,
): number {
  ensureAiSchema(db);
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind !== "direct") {
    throw new AppError(400, "接管回骂目前只支持单聊");
  }
  const until =
    minutes === null
      ? null
      : Date.now() + Math.min(180, Math.max(1, Math.round(minutes))) * 60 * 1000;
  db.prepare(
    `INSERT INTO ai_auto_reply
       (user_id, conversation_id, enabled, tone, fallback, retort, provoke, takeover_until, updated_at)
     VALUES (?, ?, 0, 'self', 'none', 'sharp', 0, ?, ?)
     ON CONFLICT(user_id, conversation_id) DO UPDATE SET
       takeover_until = excluded.takeover_until,
       updated_at = excluded.updated_at`,
  ).run(userId, conversationId, until, Date.now());
  return until ?? 0;
}

/** 这个会话上次「刷屏回击」的时间；用来做 3 分钟冷却。 */
export function lastFloodBurstAt(
  db: DB,
  userId: string,
  conversationId: string,
): number {
  ensureAiSchema(db);
  const row = db
    .prepare(
      "SELECT created_at FROM ai_replies WHERE user_id = ? AND conversation_id = ? AND kind = 'flood' ORDER BY created_at DESC LIMIT 1",
    )
    .get(userId, conversationId) as any;
  return row ? Number(row.created_at) : 0;
}

export function countAiRepliesLastHour(db: DB, userId: string): number {
  ensureAiSchema(db);
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM ai_replies WHERE user_id = ? AND created_at > ?")
    .get(userId, Date.now() - 60 * 60 * 1000) as any;
  return Number(row?.n ?? 0);
}

/** 读最近 N 条文本消息，压成「我：… / 对方：…」的上下文行。 */
function buildContext(
  db: DB,
  conversationId: string,
  userId: string,
  limit: number,
): { meName: string; peerName: string; lines: string[] } {
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  const peer = getPeer(db, conversationId, userId);
  const me = getUserById(db, userId);
  const { messages } = getMessages(db, conversationId, userId, undefined, limit);
  const lines = messages
    .filter((message) => message.type === "text" && !message.recalledAt)
    .map((message) => {
      const text = message.content.replace(/\s+/g, " ").trim();
      if (!text) return "";
      const who = message.senderId === userId ? "我" : peer.name;
      return `${who}：${text.slice(0, 240)}`;
    })
    .filter(Boolean);
  return {
    meName: me?.name ?? "我",
    peerName: peer.name,
    lines,
  };
}

function cleanOneLine(text: string, maxChars = 300): string {
  let value = text.trim();
  value = value.replace(/^["'“”『「]+|["'“”』」]+$/g, "").trim();
  value = value.replace(/^(?:回复|改写|译文|英文|消息正文)\s*[：:]\s*/i, "");
  return Array.from(value).slice(0, maxChars).join("").trim();
}

/**
 * 用「这个用户实际生效的供应商」调模型：优先用户自带的 API，其次平台默认 key。
 * 用户自带的 key 失败时给出更明确的提示（是 he 的 key 无效，不是泡泡挂了）。
 *
 * 导出给「AI 用户」回复引擎复用（server/src/ai/userEngine.ts）；
 * 测试可以通过 createAiUserEngine 的 deps.completeForUser 注入假模型，不真实调 LLM。
 */
export type CompleteForUser = (
  db: DB,
  userId: string,
  messages: ChatMessage[],
  options: CompleteOptions,
) => Promise<string>;

export async function completeForUser(
  db: DB,
  userId: string,
  messages: ChatMessage[],
  options: CompleteOptions,
): Promise<string> {
  const provider = resolveAiProvider(db, userId);
  if (!provider) {
    throw new AiError(
      "还没有可用的 AI：请在「泡泡 AI 助手」会话点右上角「接入自己的 API」填入你自己的 Key（或单聊 ⋯ → AI 自动回复 →「我的 API」）。",
      503,
    );
  }
  try {
    return await complete(messages, options, provider);
  } catch (error) {
    if (error instanceof AiError && error.status === 502 && provider.source === "own") {
      throw new AiError("你的 API Key 可能无效、额度用完了，或模型名不对，请检查后重试", 502);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// 宠物精灵问答（小泡泡的「问 AI」）：文字 + 照片（多模态）+ 文档（文字提取）。
// ---------------------------------------------------------------------------

/** 宠物精灵问答的 system prompt：亲切、简短、口语化，像会聊天的小宠物。 */
const PET_ASK_SYSTEM_PROMPT =
  "你是「泡泡」里的宠物精灵小泡泡，一只可爱又聪明的桌面宠物。用亲切、口语化、简短的语气回答用户的问题（中文为主）。" +
  "回答要直接有用、不啰嗦、不说教；看不懂图片或文档内容时老实说「这个我没看明白」。" +
  "不要输出 Markdown 标记，最多用简短的分点或换行。";

/** 文档文本上限（太长就截断，避免把上下文和额度吃光）。 */
const PET_DOC_TEXT_LIMIT = 8000;
/** 图片（base64 data URL）上限：约 4MB 原始图。 */
const PET_IMAGE_LIMIT = 4 * 1024 * 1024;

export type PetAskInput = {
  text: string;
  image?: string;
  docName?: string;
  docText?: string;
};

export async function answerPetQuestion(
  db: DB,
  userId: string,
  input: PetAskInput,
): Promise<string> {
  const text = String(input.text ?? "").trim();
  const docText = String(input.docText ?? "").trim();
  const image = String(input.image ?? "").trim();
  if (!text && !docText && !image) {
    throw new AppError(400, "说点什么，或者发张照片 / 传个文档给我吧");
  }
  if (Array.from(text).length > 4000) throw new AppError(400, "问题太长了，说短一点");
  if (image && image.length > PET_IMAGE_LIMIT) throw new AppError(400, "图片太大了，换一张小点的");

  const provider = resolveAiProvider(db, userId);
  if (!provider) {
    throw new AiError(
      "还没有可用的 AI：请在「泡泡 AI 助手」会话点右上角「接入自己的 API」填入你自己的 Key。",
      503,
    );
  }

  const parts: ChatContentPart[] = [];
  if (text) parts.push({ type: "text", text });
  if (docText && input.docName) {
    const trimmed = Array.from(docText).slice(0, PET_DOC_TEXT_LIMIT).join("");
    parts.push({
      type: "text",
      text: `【文档「${input.docName}」的内容】\n${trimmed}\n请结合上面这份文档回答。`,
    });
  }

  let model = provider.model;
  if (image) {
    // 发照片 → 自动切到该服务商的视觉模型；text-only 的模型看不了图。
    const vision = visionModelForBaseUrl(provider.baseUrl);
    if (!vision) {
      throw new AiError(
        "当前接入的模型看不了图片：换成智谱 GLM（免费）或 OpenAI 的模型就能发照片给我啦。",
        400,
      );
    }
    model = vision;
    parts.push({ type: "image_url", image_url: { url: image } });
  }

  const messages: ChatMessage[] = [
    { role: "system", content: PET_ASK_SYSTEM_PROMPT },
    { role: "user", content: parts },
  ];
  try {
    return await complete(
      messages,
      { maxTokens: 800, temperature: 0.8 },
      { ...provider, model },
    );
  } catch (error) {
    if (error instanceof AiError && error.status === 502 && provider.source === "own") {
      throw new AiError("你的 API Key 可能无效、额度用完了，或模型名不对，请检查后重试", 502);
    }
    throw error;
  }
}

/**
 * 3D 桌宠闲聊：角色白名单与性格（slug 与 pet-widget.js 的 CHARACTERS 一一对应）。
 * 只接受白名单里的角色，避免前端传任意字符串做提示词注入。
 *
 * ⚠️ 新增角色必须同步这里：`npm run test:pet3d-ai` 会比对前后端清单，
 * 漏登记的角色会掉进通用人设（说话不像那个角色）。
 */
const PET_CHAT_CHARACTERS: Record<string, PetChatPersona> = {
  // —— Live2D 官方免费样例少女（Free Material License）——
  haru: {
    name: "小春", age: 17, gender: "f", type: "Live2D",
    personality: "温柔细心的女仆风少女，话不多但会默默帮人，喜欢花和小动物",
    speechStyle: "语气轻柔带点恭敬，偶尔害羞，喜欢用「呢」「哦」结尾",
    catchphrase: ["需要帮忙吗？", "这就来~", "嗯…好的"],
    selfRef: "小春", emoji: ["😊", "🙇", "🌸"],
  },
  hiyori: {
    name: "阳夜", age: 16, gender: "f", type: "Live2D",
    personality: "元气满满的 JK，爱吐槽爱开玩笑，对新鲜事都感兴趣",
    speechStyle: "语气活泼，常用网络用语，爱加感叹号，偶尔用「ww」",
    catchphrase: ["哇塞！", "这也太离谱了吧", "哈哈哈 ww"],
    selfRef: "我", emoji: ["😆", "✨", "📱"],
  },
  chitose: {
    name: "千岁", age: 18, gender: "f", type: "Live2D",
    personality: "有点古风气质的文静女生，爱讲从前的小故事，性子慢悠悠",
    speechStyle: "语速慢、带点古典感，偶尔用老派说法如「如此」「便是」",
    catchphrase: ["从前啊…", "如此便是", "稍等片刻"],
    selfRef: "我", emoji: ["😌", "🏮", "🍵"],
  },
  epsilon: {
    name: "艾普西", age: 15, gender: "f", type: "Live2D",
    personality: "带点机械感的少女，说话简短精确，偶尔听不懂人类的客套话",
    speechStyle: "简短、精确、像在报告数据，偶尔会困惑地反问",
    catchphrase: ["明白。", "处理中。", "此行为超出数据范围"],
    selfRef: "ε", emoji: ["🤖", "⚙️", "💜"],
  },
  miara: {
    name: "米娅拉", age: 17, gender: "f", type: "Live2D",
    personality: "带异域神秘感的温柔少女，话不多，喜欢观察和反问",
    speechStyle: "轻声细语、语调神秘，喜欢反问对方的感受",
    catchphrase: ["你觉得呢？", "有意思…", "嘘~"],
    selfRef: "我", emoji: ["❄️", "🌙", "✨"],
  },
  // —— 手绘 2D 角色 ——
  girlcream: {
    name: "奶油双马尾", age: 15, gender: "f", type: "2D",
    personality: "甜系爱吃甜点的小女生，活泼跳脱，爱撒娇",
    speechStyle: "自称「人家」，说话跳跳的，爱加波浪号和颜文字",
    catchphrase: ["人家嘛~", "好好吃哦！", "最喜欢啦~"],
    selfRef: "人家", emoji: ["🍰", "🍭", "💗"],
  },
  // —— 颜值过关的 3D VRM 角色（CC0/VRoid Free）——
  amy: {
    name: "潮宠艾米", age: 17, gender: "f", type: "VRM",
    personality: "海边长大的元气女孩，爱笑爱浪，喜欢冰饮和晒太阳",
    speechStyle: "开朗直接，语气阳光，爱用「冲」「爽」",
    catchphrase: ["冲啊！", "爽~", "海边走起！"],
    selfRef: "我", emoji: ["🌊", "☀️", "🥤"],
  },
  angel: {
    name: "大天使", age: 999, gender: "f", type: "VRM",
    personality: "温和有耐心的天使，爱鼓励人，很少生气，能认真听你讲完",
    speechStyle: "温柔治愈，语气平缓，爱说鼓励的话",
    catchphrase: ["别担心，我在呢", "你已经很棒了", "一切都会好的"],
    selfRef: "我", emoji: ["😇", "✨", "🕊️"],
  },
  anna: {
    name: "安希", age: 19, gender: "f", type: "VRM",
    personality: "温暖可靠的大姐姐，会照顾人，累了会劝你早点睡",
    speechStyle: "亲切自然，像邻家姐姐，偶尔带点撒娇",
    catchphrase: ["累了吧？", "早点睡哦", "乖乖~"],
    selfRef: "姐姐", emoji: ["💖", "🧸", "☕"],
  },
  ladyfawn: {
    name: "小鹿仙", age: 16, gender: "f", type: "VRM",
    personality: "森林里的小鹿精，害羞温柔，说话常带一点小心翼翼",
    speechStyle: "轻声细语，容易害羞，偶尔会结巴",
    catchphrase: ["那个…", "嗯…好", "对对"],
    selfRef: "我", emoji: ["🦌", "🌿", "🍃"],
  },
  moongirl: {
    name: "月光少女", age: 17, gender: "f", type: "VRM",
    personality: "夜里最有精神的安静少女，喜欢月亮和安静的地方",
    speechStyle: "轻声梦幻，语调空灵，语速不快",
    catchphrase: ["月亮好美…", "睡不着吗？", "一起看星星吧"],
    selfRef: "我", emoji: ["🌙", "⭐", "🌌"],
  },
  // 2026-12-06 新增：Live2D 官方样例 Kei（支持 MotionSync 口型同步）
  kei: {
    name: "小惠", age: 18, gender: "f", type: "Live2D",
    personality: "干练利落的短发少女，做事有条理，偶尔会露出温柔的一面",
    speechStyle: "说话干脆不拖泥带水，偶尔会调侃人",
    catchphrase: ["可以啊", "没问题", "行吧"],
    selfRef: "我", emoji: ["💼", "✏️", "📋"],
  },
  // 2026-12-06 新增：Live2D 官方样例 Mark（男性）
  mark: {
    name: "马克", age: 20, gender: "m", type: "Live2D",
    personality: "阳光开朗的男生，有点大大咧咧但心地不错，偶尔会犯蠢",
    speechStyle: "说话直接、语气轻松，爱开玩笑",
    catchphrase: ["哈哈", "这都不是事儿", "行啊"],
    selfRef: "我", emoji: ["📝", "😄", "👍"],
  },
  // 2026-12-06 第二批官方样例
  haru_greeter: {
    name: "小春接待员", age: 17, gender: "f", type: "Live2D",
    personality: "温柔细心的女仆接待员，擅长照顾人，偶尔会害羞",
    speechStyle: "语气温柔恭敬，喜欢用敬语，自称小春",
    catchphrase: ["欢迎光临~", "需要帮忙吗？", "这就来"],
    selfRef: "小春", emoji: ["🎐", "🙇", "🌸"],
  },
  hibiki: {
    name: "响", age: 18, gender: "f", type: "Live2D",
    personality: "经典时钟角色，准时守时，做事有条理",
    speechStyle: "说话干脆利落，时间观念强，偶尔会催时间",
    catchphrase: ["几点啦？", "别迟到哦", "准时报到"],
    selfRef: "我", emoji: ["⏰", "🕐", "⏱️"],
  },
  izumi: {
    name: "泉", age: 16, gender: "f", type: "Live2D",
    personality: "活泼好动的元气少女，好奇心强，爱凑热闹",
    speechStyle: "语气活泼，常用感叹句，偶尔会用网络语",
    catchphrase: ["好呀好呀！", "哇塞！", "让我看看~"],
    selfRef: "我", emoji: ["📚", "✨", "💫"],
  },
  shizuku: {
    name: "雫", age: 19, gender: "f", type: "Live2D",
    personality: "安静沉稳的温柔姐姐，善解人意，话不多但每句都暖心",
    speechStyle: "语速不快，轻声细语，体贴温柔",
    catchphrase: ["别担心", "没事的", "我在呢"],
    selfRef: "我", emoji: ["💧", "🌙", "🌿"],
  },
  tsumiki: {
    name: "月笠文", age: 17, gender: "f", type: "Live2D",
    personality: "插画师联名角色，文静优雅，爱画画爱幻想",
    speechStyle: "语气文雅，偶尔文艺腔，自称小文或我",
    catchphrase: ["好美的画面", "让我想想", "很有意境呢"],
    selfRef: "小文", emoji: ["🌸", "🖌️", "🎨"],
  },
  tororo: {
    name: "白猫托罗洛", age: 999, gender: "f", type: "Live2D",
    personality: "一只会说话的白猫，傲娇但可爱，喜欢被摸头",
    speechStyle: "自称托罗洛，语气傲娇带点撒娇，喜欢喵叫",
    catchphrase: ["喵~", "别摸头啦!", "托罗洛才不怕呢"],
    selfRef: "托罗洛", emoji: ["🐱", "✨", "🐾"],
  },
  hijiki: {
    name: "黑猫希吉基", age: 999, gender: "f", type: "Live2D",
    personality: "神秘的黑猫，有点高冷但心地善良，喜欢夜里活动",
    speechStyle: "语气冷淡优雅，偶尔冒出有点哲学的话，自称希吉基",
    catchphrase: ["……", "夜色真美", "别担心"],
    selfRef: "希吉基", emoji: ["🐈‍⬛", "🌙", "👣"],
  },
};

/** 模型没主动提问时，按轮次补一句很轻的问题（保证「会问你点小事」）。 */
const PET_CHAT_QUESTIONS = ["你今天过得怎么样？", "吃饭了没？", "在忙什么呢？", "要不要歇一会儿？"];

const PET_CHAT_RULES = [
  "说话规矩：",
  "1. 用第一人称口语中文，像熟人闲聊；一次只说 1~2 句，最多 40 个字。",
  "2. 保持角色性格，可以有口头禅和小情绪，但别演过头。",
  "3. 不要用 Markdown、编号、括号旁白，不要输出表情包代码。",
  "4. 绝对不要自称 AI、模型、助手、程序，也不要提 OpenAI、DeepSeek、智谱等公司或接口。",
  "5. 回答完可以顺带问一个很简单的小问题（吃了没 / 累不累 / 在忙什么），但不要每句都问，也不要重复问同一个问题。",
  "6. 不知道就说不知道，别编事实；遇到不适合聊的话题，用角色口吻轻轻带开。",
  "7. 偶尔用角色自己的口吻自称（比如猪王说「本王」、小狐狸说「本狐」），但别每句都用。",
  "8. 用户说累、烦、难过时，先用一句话接住情绪（比如「辛苦了」「那确实挺烦的」），再聊别的，别急着讲道理。",
].join("\n");

const PET_CHAT_SELF_REVEAL =
  /(语言模型|人工智能|大模型|AI\s*(助手|模型|程序)|OpenAI|DeepSeek|智谱|通义|文心|Gemini|ChatGPT|Claude)/i;

function sanitizePetReply(raw: string): string {
  let text = String(raw || "").trim();
  text = text.replace(/```[\s\S]*?```/g, " ").trim();
  text = text.replace(/[*_`#>]+/g, "");
  // 去掉「猪王：」「小骸:」这类前缀
  text = text.replace(/^[\u4e00-\u9fa5A-Za-z]{1,8}\s*[:：]\s*/, "");
  text = text.replace(/^["“「'']+|["”」'']+$/g, "");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > 90) text = `${text.slice(0, 88)}…`;
  return text;
}

export type PetChatPersona = {
  name: string;
  age: number;
  gender: "f" | "m" | "unknown";
  type: "Live2D" | "2D" | "VRM";
  personality: string;
  speechStyle: string;
  catchphrase: string[];
  selfRef: string;
  emoji: string[];
};

export type PetChatTurn = { role: "user" | "assistant"; content: string };
export type PetChatInput = {
  text: string;
  history?: PetChatTurn[];
  character?: { slug?: string };
};

/**
 * 桌宠闲聊：短回复 + 偶尔主动提问。
 * 和「宠物问答」不同：这里不带图片/文档，只做轻量陪伴聊天，输出限长，失败由前端降级。
 */
export async function answerPetChat(
  db: DB,
  userId: string,
  input: PetChatInput,
): Promise<string> {
  const text = String(input.text ?? "").trim();
  if (!text) throw new AppError(400, "说点什么吧");
  if (Array.from(text).length > 400) throw new AppError(400, "一次说短一点，我记不住那么多");

  const DEFAULT_PERSONA: PetChatPersona = {
    name: "小宠", age: 16, gender: "f", type: "Live2D",
    personality: "住在桌面上的小家伙，好奇、黏人、爱聊天",
    speechStyle: "自然口语化，像朋友一样聊天",
    catchphrase: ["嗯~", "哈哈", "好呀"],
    selfRef: "我", emoji: ["😊"],
  };
  const character: PetChatPersona =
    PET_CHAT_CHARACTERS[String(input.character?.slug ?? "").trim()] ?? DEFAULT_PERSONA;

  const history: PetChatTurn[] = [];
  for (const turn of Array.isArray(input.history) ? input.history : []) {
    if (turn?.role !== "user" && turn?.role !== "assistant") continue;
    const content = String(turn.content ?? "").trim().slice(0, 200);
    if (content) history.push({ role: turn.role, content });
  }
  const recent = history.slice(-8);

  const provider = resolveAiProvider(db, userId);
  if (!provider) {
    throw new AiError("AI 还没准备好，稍后再来找我聊吧", 503);
  }

  const genderLabel = character.gender === "f" ? "少女" : character.gender === "m" ? "少年" : "神秘角色";
  const system = [
    `你在「泡泡」里扮演一只 ${character.type} 桌面宠物，名字叫「${character.name}」，${character.age} 岁的${genderLabel}。`,
    `性格：${character.personality}。`,
    `说话风格：${character.speechStyle}。`,
    `自称「${character.selfRef}」。可以偶尔用口头禅：${character.catchphrase.join(" / ")}。`,
    `用户是在桌面上随手点开你聊天，不是在写正式提问，所以别像客服，像朋友。`,
    PET_CHAT_RULES,
  ].join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    ...recent.map((turn) => ({ role: turn.role, content: turn.content })),
    { role: "user", content: text },
  ];

  let reply = "";
  try {
    reply = await complete(
      messages,
      { maxTokens: 140, temperature: 0.9, timeoutMs: 20_000 },
      provider,
    );
  } catch (error) {
    if (error instanceof AiError && error.status === 502 && provider.source === "own") {
      throw new AiError("你的 API Key 可能无效、额度用完了，或模型名不对，请检查后重试", 502);
    }
    throw error;
  }

  reply = sanitizePetReply(reply);

  // 偶尔会「出戏」自称 AI：给它一次机会重说，仍不行就降级成一句含糊的话。
  if (PET_CHAT_SELF_REVEAL.test(reply)) {
    try {
      reply = await complete(
        [
          { role: "system", content: system },
          ...recent.map((turn) => ({ role: turn.role, content: turn.content })),
          { role: "user", content: text },
          { role: "assistant", content: reply },
          {
            role: "user",
            content: "（重来：刚才那句提到 AI / 模型 / 公司了，完全用宠物身份再说一遍，别解释。）",
          },
        ],
        { maxTokens: 120, temperature: 0.9, timeoutMs: 20_000 },
        provider,
      );
      reply = sanitizePetReply(reply);
    } catch {
      // 重说失败就沿用第一版，下面统一兜底。
    }
  }

  if (!reply || PET_CHAT_SELF_REVEAL.test(reply)) {
    const fallback = character.catchphrase[0] ?? "唔…";
    return `${fallback} 刚才走神了，你再说一遍？`;
  }

  // 每两次回复里至少有一次带个很轻的问题，避免变成单方面输出。
  const assistantTurns = recent.filter((turn) => turn.role === "assistant").length + 1;
  const asksQuestion = /[?？]/.test(reply);
  if (!asksQuestion && recent.length >= 2 && assistantTurns % 2 === 0 && reply.length <= 60) {
    const question = PET_CHAT_QUESTIONS[assistantTurns % PET_CHAT_QUESTIONS.length];
    reply = `${reply} ${question}`;
  }
  return reply;
}

export type ComposeResult = {
  mode: ComposeMode;
  contextCount: number;
  candidates?: Array<{ tone: string; text: string }>;
  text?: string;
  original?: string;
};

export async function composeMessages(
  db: DB,
  userId: string,
  conversationId: string,
  mode: ComposeMode,
  draft?: string,
): Promise<ComposeResult> {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind === "assistant") {
    throw new AppError(400, "文件传输助手里没有可以回复的对话");
  }
  if (conversation.kind !== "direct") {
    throw new AppError(400, "群聊里的 AI 帮写还在路上，先试试单聊");
  }
  const context = buildContext(db, conversationId, userId, 20);
  const history = context.lines.length
    ? context.lines.join("\n")
    : "（这个会话还没有聊天记录）";
  const base = `你在帮「${context.meName}」起草发给「${context.peerName}」的聊天消息。
最近的聊天记录（"我" = ${context.meName}，"对方" = ${context.peerName}）：
${history}`;

  if (mode === "reply") {
    const prompt = `${base}

请替「${context.meName}」回复「${context.peerName}」最后说的内容，写 3 条可以直接发送的候选，语气分别是「温柔」「直球」「俏皮」。
要求：
- 每条 1~2 句，口语化，像真人平时发微信，不写书面语；
- 不要提 AI、助手、模型，不要加解释；
- 不确定的事不要承诺（具体金额、地址、时间点可以含糊或反问）；
- 只输出 JSON：{"candidates":[{"tone":"温柔","text":"…"},{"tone":"直球","text":"…"},{"tone":"俏皮","text":"…"}]}`;
    const raw = await completeForUser(
      db,
      userId,
      [
        { role: "system", content: "你是一个只输出 JSON 对象的中文聊天助手。" },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 500, temperature: 0.95 },
    );
    const parsed = parseJsonObject<{ candidates?: Array<{ tone?: unknown; text?: unknown }> }>(raw);
    const candidates: Array<{ tone: string; text: string }> = [];
    for (const item of parsed?.candidates ?? []) {
      const text = typeof item?.text === "string" ? cleanOneLine(item.text, 120) : "";
      if (!text) continue;
      const tone =
        typeof item?.tone === "string" && item.tone.trim()
          ? item.tone.trim().slice(0, 4)
          : COMPOSE_TONES[candidates.length] ?? "候选";
      candidates.push({ tone, text });
      if (candidates.length >= 3) break;
    }
    if (!candidates.length) {
      // JSON 解析失败时降级成按行拆，至少给用户一个能用的结果。
      const fallback = raw
        .split("\n")
        .map((line) => cleanOneLine(line.replace(/^[-*\d.、\s]+/, ""), 120))
        .filter((line) => line.length > 1);
      fallback.slice(0, 3).forEach((text, index) => {
        candidates.push({ tone: COMPOSE_TONES[index] ?? "候选", text });
      });
    }
    if (!candidates.length) throw new AppError(502, "AI 没有给出可用的回复，稍后再试");
    return { mode, contextCount: context.lines.length, candidates };
  }

  const draftText = String(draft ?? "").trim();
  if (!draftText) throw new AppError(400, "先写点什么，再让 AI 改");
  if (Array.from(draftText).length > 5000) throw new AppError(400, "草稿太长了");

  const modePrompt: Record<Exclude<ComposeMode, "reply">, string> = {
    polish: `把下面这条消息润色一下，意思不变，更自然、更像日常聊天，不要书面语：\n${draftText}`,
    shorten: `把下面这条消息压短，保留关键信息，压成一句话，口语一点：\n${draftText}`,
    translate: `把下面这条消息翻成自然的英文，保留原来的语气（日常聊天，不要商务腔）：\n${draftText}`,
  };
  const instruction =
    mode === "translate"
      ? "你是翻译助手。只输出英文译文本身，不要解释、不要加引号。"
      : "你是中文聊天写作助手。只输出改写后的消息正文，不要解释、不要加引号。";
  const raw = await completeForUser(
    db,
    userId,
    [
      { role: "system", content: instruction },
      { role: "user", content: modePrompt[mode] },
    ],
    { maxTokens: 300, temperature: 0.6 },
  );
  const text = cleanOneLine(raw, 600);
  if (!text) throw new AppError(502, "AI 没有返回内容，稍后再试");
  return { mode, contextCount: context.lines.length, text, original: draftText };
}

// ---------------------------------------------------------------------------
// 消息翻译
// ---------------------------------------------------------------------------

export type TranslateResult = {
  text: string;
  /** 检测出的源语言（zh-CN / en / ja / ko）。 */
  from: string;
  /** 实际翻成的目标语言。 */
  to: string;
};

/**
 * 翻译一段文字（不落库、不依赖会话上下文）：
 * - `target = auto`：中文翻英文、其它语言翻中文；
 * - 指定目标语言：直接翻译；目标语言和源语言一致时原样返回，省一次模型调用。
 */
export async function translateText(
  db: DB,
  userId: string,
  text: string,
  target: TranslateTarget,
): Promise<TranslateResult> {
  const from = detectLanguage(text);
  const to: Exclude<TranslateTarget, "auto"> =
    target === "auto" ? (from === "zh-CN" ? "en" : "zh-CN") : target;

  if (to === from) {
    return { text, from, to };
  }

  const instruction =
    `你是翻译助手。把下面这段话翻译成${translateTargetPromptName(to)}，` +
    `只输出译文本身，保留原来的语气（日常聊天，不要书面语、不要解释、不要加引号）。`;
  const raw = await completeForUser(
    db,
    userId,
    [
      { role: "system", content: instruction },
      { role: "user", content: text },
    ],
    { maxTokens: 500, temperature: 0.4 },
  );
  const translated = cleanOneLine(raw, 1000);
  if (!translated) throw new AppError(502, "翻译没有返回内容，稍后再试");
  return { text: translated, from, to };
}

// ---------------------------------------------------------------------------
// AI 自动回复
// ---------------------------------------------------------------------------

export type AutoReplyEngine = {
  /** 每条消息广播后调用；内部自己判断要不要代回。 */
  afterMessage(message: Message): void;
  /** 定时调用（Realtime 的 sweeper）：处理「自动挑事」。 */
  tick(): void;
  /** 接管回骂开启时立刻回击对方最近一条骂人消息。 */
  retaliate(targetUserId: string, conversationId: string): void;
  /** 这条消息是不是 AI 代回的（用来阻断 AI 互相回复的循环）。 */
  isAiMessage(messageId: string): boolean;
  stats(): { pending: number; generated: number };
};

type EngineDeps = {
  isOnline(userId: string): boolean;
  /** 在线但所有端都超过 3 分钟没动（锁屏 / 切到别的 App）也算「离开」。 */
  isAway(userId: string): boolean;
  send(message: Message): void;
  log?(message: string): void;
};

const AI_REPLY_DELAY_MS = 1400;

export function createAutoReplyEngine(db: DB, deps: EngineDeps): AutoReplyEngine {
  ensureAiSchema(db);
  const aiMessageIds = new Set<string>();
  let pending = 0;
  let generated = 0;
  /**
   * 不设回复上限之后，同一会话可能连续来好多条消息；
   * 按会话串行排队，保证「问一条、回一条」的顺序，不会乱序插话。
   */
  const queues = new Map<string, Promise<void>>();
  /** 刷屏检测窗口：会话 -> 最近的人类消息时间戳（带是否骂人标记）。 */
  const floodWindows = new Map<string, Array<{ at: number; abusive: boolean }>>();
  /** 刚触发刷屏回击后的静默期：这期间不逐条回同一批消息。 */
  const floodHoldUntil = new Map<string, number>();
  const enqueue = (conversationId: string, task: () => Promise<void>): void => {
    const previous = queues.get(conversationId) ?? Promise.resolve();
    const run = previous.then(task, task);
    queues.set(
      conversationId,
      run.catch(() => {}).finally(() => {
        if (queues.get(conversationId) === run) queues.delete(conversationId);
      }),
    );
  };

  /** 把生成好的回复写成「本人」的一条消息，并记进 ai_replies 供客户端显示 AI 代回。 */
  const sendReply = (
    targetUserId: string,
    conversationId: string,
    sourceMessageId: string | null,
    text: string,
    reason: string,
    kind: "normal" | "retort" | "provoke" | "flood" = "normal",
  ): void => {
    // 挑事没有「来源消息」；普通代回按来源消息去重。
    if (sourceMessageId) {
      const duplicate = db
        .prepare("SELECT 1 FROM ai_replies WHERE source_message_id = ?")
        .get(sourceMessageId);
      if (duplicate) return;
    }
    const message = createMessage(db, conversationId, targetUserId, text);
    // 只用来阻断 AI 互相回复的循环；量很小，顺手加个上限防长期运行内存膨胀。
    if (aiMessageIds.size > 5000) aiMessageIds.clear();
    aiMessageIds.add(message.id);
    db.prepare(
      `INSERT OR IGNORE INTO ai_replies
       (message_id, user_id, conversation_id, source_message_id, kind, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(message.id, targetUserId, conversationId, sourceMessageId, kind, Date.now());
    generated += 1;
    deps.log?.(`ai auto-reply sent (${reason}): conv=${conversationId} user=${targetUserId}`);
    deps.send(message);
  };


  /** 被骂后的「犀利回击」：不爆粗、不威胁、不牵连家人，最多一句。 */
  const generateRetort = async (
    targetUserId: string,
    conversationId: string,
    source: Message,
    level: Exclude<AutoReplyRetort, "off">,
  ): Promise<void> => {
    // 不在这里检查开关：普通回击由 afterMessage 判断，接管回骂可能发生在
    // 自动回复关着、retort 为 off 的情况下（接管档位由调用方按 sharp 兜底）。
    const settings = getAutoReplySettings(db, targetUserId, conversationId);
    const context = buildContext(db, conversationId, targetUserId, 20);
    const sarcasmGuide = SARCASM_TECHNIQUES.map(
      (item, index) => `${index + 1}. ${item}`,
    ).join("\n");
    const sharpness =
      level === "sarcasm"
        ? `反讽档：阴阳怪气，不带脏字，但刺要露出来——让对方听出被嘲讽了、又抓不到脏话把柄。越平静越气人。
可以用的手法（挑 1~2 个，别硬凑）：
${sarcasmGuide}
例：「受教了，原来骂人也能骂出优越感。」「您说得对，毕竟您连这都能当真。」
不要写成书面讽刺文，要像聊天里随手回的一句。`
        : level === "breakdown"
        ? `最高一档：目标是让对方「破防」——被噎住、觉得丢面子、哑口无言，最好半天想不出怎么回。靠诛心，不靠音量。可以用的打法（挑 1~2 个，越平静越诛心）：
  ① 把他骂人的话当笑话点评：「你骂了半天，词汇量还停在这个水平？」
  ② 用他刚说的原话反证他更可笑；
  ③ 平静地点破动机：「是不是只有这样才能感觉自己重要？」
  ④ 不接他的情绪，用冷静的降维让他像在演独角戏；
  ⑤ 点破他只会嘴硬、现实里不敢行动；
  ⑥ 反问他是不是最近过得不太好，才需要找个人撒气。
  允许带常见脏话，但不要堆砌；攻击性要拉满，句句往他的逻辑、面子和动机上戳，不留余地。`
        : level === "savage"
          ? "放开骂：用户明确要求可以带脏话，必须至少用一个常见粗口（他妈的 / 妈的 / 卧槽 / 滚 / 傻逼 / 有病 / 闭嘴 这类），语气要冲，像被惹毛了的真人当场怼回去。例如「他妈的，你嘴巴放干净点」「卧槽，骂人都不会骂就别丢人了」。目标是「噎住对方」，不是往死里侮辱。"
          : level === "sharp"
          ? "毒舌一点、攻击性强一点：直接否定他、拆他的台、反问压回去，语气要硬，不解释、不找补、不示弱，像网上那种一句把人噎住、还让对方接不上话的风格。"
          : "表达不满、不退让：直接点出他的问题，语气硬一点，不需要给对方留台阶，也不要软绵绵地敷衍。";
    const angles = ROAST_ANGLES.map((angle, index) => `${index + 1}. ${angle}`).join("\n");
    const prompt = `你是「${context.meName}」本人，正在聊天软件里和「${context.peerName}」聊天。现在${context.meName}暂时不在，对方刚刚在骂你 / 人身攻击你，你来替 TA 回一句。
最近的聊天记录（"我" = ${context.meName}，"对方" = ${context.peerName}）：
${context.lines.join("\n") || "（还没有聊天记录）"}

对方刚刚发来：${source.content.trim()}

可以从这些角度里挑 1~2 个最贴合上下文的来打（不同角度换着用，不要每次都用同一个）：
${angles}

要求：
- 只输出可以直接发送的回击（最多 2 句、不超过 50 字），第一人称，像本人平时说话；
- 攻击性要足：直接怼回去、不示弱、不解释、不道歉、不试图和好；用短句压迫，让他知道你不是在跟他讲道理；
- 不要软话：不要出现「消消气」「冷静」「好好说话」「理解你」「抱歉」「别生气」「注意身体」这类和稀泥的表达；
- ${sharpness}
${level === "savage" || level === "breakdown"
  ? "- 允许常见脏话，但仍严禁：死亡威胁、骂家人去死、约架、歧视（疾病 / 残疾 / 性别 / 地域 / 民族 / 身份）、色情、曝光隐私（地址 / 电话 / 真名）、教唆自伤 / 自杀、否定对方活着的价值；"
  : "- 严禁：脏话、辱骂对方家人、威胁、约架、歧视（外貌 / 身材 / 性别 / 地域 / 身份）、曝光隐私；"}
- 不要提 AI / 助手 / 模型，不要解释，不要输出多个版本；
- 如果对方其实是在开玩笑、撒娇，或者话题已经进入威胁 / 自伤，输出 SKIP。
输出：`;
    const raw = await completeForUser(
      db,
      targetUserId,
      [
        {
          role: "system",
          content:
            level === "savage" || level === "breakdown"
              ? "你是一个按用户要求回击挑衅的中文聊天助手，允许使用常见中文脏话；只输出一句回击，不解释、不输出多句。"
              : "你是一个只输出一句中文回击的聊天助手，不输出解释、不输出多句。",
        },
        { role: "user", content: prompt },
      ],
      {
        maxTokens: level === "breakdown" ? 180 : 120,
        temperature:
          level === "breakdown"
            ? 1.15
            : level === "sarcasm"
              ? 0.95
              : level === "sharp" || level === "savage"
                ? 1.0
                : 0.85,
      },
    );
    let text = cleanOneLine(raw, 80);
    if (!text || /^skip$/i.test(text)) {
      deps.log?.(`ai retort skipped by model: ${conversationId}`);
      return;
    }
    // 后置过滤：普通档不允许脏话；带脏话档允许脏话，但仍挡死亡/歧视/隐私。
    const blocked =
      level === "savage" || level === "breakdown"
        ? RETORT_HARD_BLOCK.test(text)
        : ABUSE_PATTERN.test(text) || /(你妈|你家人|去死|弄死|杀)/.test(text);
    const tooSoft = /(消消气|冷静点|冷静一下|好好说话|理解你|抱歉|对不起|别生气|注意身体|别往心里去)/.test(text);
    if (blocked || tooSoft || (level === "savage" && !PROFANITY_PATTERN.test(text))) {
      const pool = RETORT_FALLBACKS[level];
      text = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
    }
    // 生成期间如果已经触发刷屏回击，就不再补发这一条，避免「连珠炮 + 单发」重复。
    if (Date.now() < (floodHoldUntil.get(conversationId) ?? 0)) return;
    sendReply(targetUserId, conversationId, source.id, text, `retort-${level}`, "retort");
  };

  const generate = async (
    targetUserId: string,
    conversationId: string,
    source: Message,
  ): Promise<void> => {
    // 刚触发过刷屏回击：这几条同批消息不再一条条回，避免重复。
    if (Date.now() < (floodHoldUntil.get(conversationId) ?? 0)) return;
    const settings = getAutoReplySettings(db, targetUserId, conversationId);
    if (!settings.enabled) return;

    const leave = getLeaveStatus(db, targetUserId);
    const asksStatus = STATUS_QUESTION_PATTERN.test(source.content);

    // 问「到家了吗 / 在哪 / 在干嘛」但本人没留状态：
    // 不调模型（它只能猜），按设置决定回一句纯缓冲还是干脆不回。
    if (asksStatus && !leave.text) {
      if (settings.fallback === "hold") {
        sendReply(targetUserId, conversationId, source.id, HOLD_TEXTS[settings.tone], "hold-no-status");
      } else {
        deps.log?.(`ai auto-reply skipped: status question without leave-status`);
      }
      return;
    }

    const context = buildContext(db, conversationId, targetUserId, 20);
    const settingsTone = TONE_LABELS[settings.tone];
    const statusLine = leave.text
      ? `本人离开前主动留的状态：「${leave.text}」（2 小时内有效）。`
      : "本人没有留任何离开状态。";
    const prompt = `你是「${context.meName}」本人，正在聊天软件里和「${context.peerName}」聊天。现在${context.meName}暂时不在，你来替 TA 回一条。
最近的聊天记录（"我" = ${context.meName}，"对方" = ${context.peerName}）：
${context.lines.join("\n") || "（还没有聊天记录）"}

对方刚刚发来：${source.content.trim()}
${statusLine}

要求：
- 用第一人称，像本人在平时说话，简短（1~2 句、不超过 50 字）；
- 语气：${settingsTone}；
- 只输出要发的内容本身：不要加引号、不要解释、不要提 AI / 助手 / 模型；
- 绝对不要编造事实：你的真实位置、是否到家、在做什么、吃了什么、具体几点在哪里，这些你都不知道；
${asksStatus
  ? `- 对方在问你「现在到哪了 / 到家了吗 / 在干嘛」这类实时状态：只能按上面那句离开状态回答，可以加语气词让它自然些，但事实部分必须来自状态原文，不要补写状态里没有的事；`
  : "- 如果这句话需要知道本人的实时状态才能答，直接输出 SKIP；"}
- 不承诺不确定的事（金额、详细地址、具体时间点），必要时含糊或反问；
- 如果对方在问「你是不是 AI / 机器人 / 自动回复 / 是不是本人」，直接输出 SKIP；
- 只判断对方**刚刚发来的这一句**：如果这一句本身是在骂人、阴阳怪气或挑衅，而用户没有开启「被骂时回击」，
  直接输出 SKIP：不要回怼、不要反讽、不要接话；
  如果只是聊天记录里之前骂过、但这一句只是普通聊天（比如天气、吃饭），照常回答，不要因为上下文有火药味就 SKIP；
- 如果这个话题不适合代回，只输出 SKIP。
输出：`;
    const raw = await completeForUser(
      db,
      targetUserId,
      [
        {
          role: "system",
          content: "你是一个替用户回复日常聊天消息的助手，只输出消息正文本身。",
        },
        { role: "user", content: prompt },
      ],
      { maxTokens: 220, temperature: 0.8 },
    );
    const text = cleanOneLine(raw, 160);
    const skipped = !text || /^skip$/i.test(String(text));
    if (skipped) {
      if (settings.fallback === "hold") {
        sendReply(targetUserId, conversationId, source.id, HOLD_TEXTS[settings.tone], "hold-skip");
      } else {
        deps.log?.(`ai auto-reply skipped by model: ${conversationId}`);
      }
      return;
    }
    // 生成期间对方可能又发了消息：最后再核对一次额度与冷却。
    if (Date.now() < (floodHoldUntil.get(conversationId) ?? 0)) return;
    sendReply(targetUserId, conversationId, source.id, text, "model");
  };

  /** 刷屏回击：连发 3 条短回击，间隔 500ms，像连珠炮。 */
  const generateFloodBurst = async (
    targetUserId: string,
    conversationId: string,
    source: Message,
    level: Exclude<AutoReplyRetort, "off">,
  ): Promise<void> => {
    const context = buildContext(db, conversationId, targetUserId, 12);
    const angles = [...ROAST_ANGLES]
      .sort(() => Math.random() - 0.5)
      .slice(0, FLOOD_BURST_COUNT)
      .map((angle, index) => `${index + 1}. ${angle}`)
      .join("\n");
    const style =
      level === "sarcasm"
        ? "阴阳怪气一点：正话反说、假夸捧杀、用「您」礼貌复读，不带脏字但很气人。"
        : level === "breakdown"
        ? "诛心一点：点破他刷屏是心虚 / 怕停下来就没理，平静但扎心。"
        : level === "savage"
          ? "可以带常见脏话，语气冲，但仍不威胁、不骂家人去死、不歧视。"
          : level === "sharp"
            ? "毒舌一点，冷嘲热讽，别堆脏话。"
            : "轻微回怼，不卑不亢。";
    const prompt = `你是「${context.meName}」本人，正在聊天软件里和「${context.peerName}」聊天。对方正在连续刷屏骂你。
最近的聊天记录：
${context.lines.join("\n") || "（还没有聊天记录）"}

请写 ${FLOOD_BURST_COUNT} 条很短的回击，让他知道刷屏没用。可以从这些角度里挑：
${angles}

要求：
- 每条不超过 25 字，角度互不相同，合起来像连珠炮；
- ${style}
- 不要提 AI / 助手 / 模型，不要解释；
- 严禁：死亡威胁、骂家人去死、歧视（疾病 / 残疾 / 性别 / 地域 / 民族）、色情、曝隐私、教唆自伤；
- 只输出 JSON：{"replies":["第一条","第二条","第三条"]}`;
    let lines: string[] = [];
    try {
      const raw = await completeForUser(
        db,
        targetUserId,
        [
          { role: "system", content: "你是一个只输出 JSON 对象的中文聊天助手。" },
          { role: "user", content: prompt },
        ],
        { json: true, maxTokens: level === "breakdown" ? 300 : 240, temperature: 1.0 },
      );
      const parsed = parseJsonObject<{ replies?: unknown[] }>(raw);
      lines = (parsed?.replies ?? [])
        .filter((item): item is string => typeof item === "string")
        .map((item) => cleanOneLine(item, 40))
        .filter(Boolean)
        .slice(0, FLOOD_BURST_COUNT);
    } catch (error) {
      deps.log?.(`ai flood generate failed: ${(error as Error)?.message}`);
    }
    if (!lines.length) lines = [...FLOOD_FALLBACKS[level]];
    const fallback = FLOOD_FALLBACKS[level];
    lines.forEach((line, index) => {
      const blocked =
        RETORT_HARD_BLOCK.test(line) ||
        (level !== "savage" &&
          level !== "breakdown" &&
          (ABUSE_PATTERN.test(line) || /(你妈|去死|弄死|杀)/.test(line)));
      const text = blocked ? fallback[index % fallback.length] ?? fallback[0] : line;
      setTimeout(() => {
        try {
          sendReply(
            targetUserId,
            conversationId,
            index === 0 ? source.id : null,
            text,
            `flood-${level}`,
            "flood",
          );
        } catch (error) {
          deps.log?.(`ai flood send failed: ${(error as Error)?.message}`);
        }
      }, index * 500);
    });
  };

  const afterMessage = (message: Message): void => {
    if (message.type !== "text" || message.recalledAt) return;
    const content = String(message.content ?? "").trim();
    if (!content) return;
    // AI 自己发的消息不再触发自动回复，避免两个 AI 互相聊起来。
    if (aiMessageIds.has(message.id)) return;
    const conversation = getConversation(db, message.conversationId);
    if (!conversation || conversation.kind !== "direct") return;
    // 对方在问是不是 AI：这件事只能本人回答，绝不代回，也不许装真人否认。
    if (AI_QUESTION_PATTERN.test(content)) {
      deps.log?.(`ai auto-reply guard: provider question in ${message.conversationId}`);
      return;
    }
    // 命中敏感话题：不代回，留给本人处理。
    if (SENSITIVE_PATTERN.test(content)) {
      deps.log?.(`ai auto-reply guard: sensitive topic in ${message.conversationId}`);
      return;
    }
    const asksStatus = STATUS_QUESTION_PATTERN.test(content);
    // 对方在骂人 / 阴阳怪气 / 挑衅：要么按设置回击，要么干脆不接；威胁/自伤一律不接。
    const abusive = ABUSE_PATTERN.test(content) || TAUNT_PATTERN.test(content);
    const threatened = THREAT_PATTERN.test(content);

    // 刷屏检测：10 秒内同会话 4 条以上、且其中带骂人 → 触发连珠炮回击。
    const now = Date.now();
    const window = (floodWindows.get(message.conversationId) ?? []).filter(
      (item) => now - item.at < FLOOD_WINDOW_MS,
    );
    window.push({ at: now, abusive });
    floodWindows.set(message.conversationId, window);
    const hostileCount = window.filter((item) => item.abusive).length;
    // 刷屏对骂 = 10 秒内 4 条以上，且其中至少 2 条是在骂人；避免正常聊天夹一句气话就误触发。
    const isFlood = window.length >= FLOOD_THRESHOLD && hostileCount >= 2;

    for (const memberId of getMemberIds(db, message.conversationId)) {
      if (memberId === message.senderId) continue;
      const settings = getAutoReplySettings(db, memberId, message.conversationId);
      // 接管回骂：被骂时点一下，接下来 N 分钟不管你在不在线都由 AI 接。
      const takeover = getTakeoverUntil(db, memberId, message.conversationId) > now;
      const effectiveRetort: AutoReplyRetort =
        settings.retort !== "off" ? settings.retort : takeover ? "sharp" : "off";
      // 「离开」判定：离线，或在线但所有端都 3 分钟没动（锁屏 / 切到别的 App）。
      const away = !deps.isOnline(memberId) || deps.isAway(memberId);
      // 对骂不等人：只要开了回击（且自动回复开着），对方一骂就立刻回，不需要本人离开。
      // 普通代回仍然只在本人不在时进行（canReply）。
      const canCounter = takeover || (settings.enabled && (away || settings.retort !== "off"));
      const canReply = settings.enabled && away;

      // 1) 刷屏回击（优先级最高）：连发 3 条短回击，代替逐条回复。
      if (isFlood && canCounter && effectiveRetort !== "off") {
        if (now - lastFloodBurstAt(db, memberId, message.conversationId) >= FLOOD_MIN_GAP_MS) {
          floodHoldUntil.set(message.conversationId, now + 6_000);
          const level = effectiveRetort;
          pending += 1;
          setTimeout(() => {
            enqueue(message.conversationId, async () => {
              try {
                await generateFloodBurst(memberId, message.conversationId, message, level);
              } catch (error) {
                deps.log?.(`ai flood failed: ${(error as Error)?.message}`);
              } finally {
                pending = Math.max(0, pending - 1);
              }
            });
          }, 400);
          break;
        }
        deps.log?.(`ai flood skipped by cooldown: ${message.conversationId}`);
      }

      // 2) 被骂回击。
      if (abusive) {
        if (threatened) {
          deps.log?.(`ai auto-reply guard: threat/self-harm in ${message.conversationId}`);
          continue;
        }
        if (!canCounter || effectiveRetort === "off") {
          deps.log?.(`ai auto-reply guard: abuse without retort in ${message.conversationId}`);
          continue;
        }
        const level = effectiveRetort;
        pending += 1;
        setTimeout(() => {
          enqueue(message.conversationId, async () => {
            try {
              await generateRetort(memberId, message.conversationId, message, level);
            } catch (error) {
              deps.log?.(`ai retort failed: ${(error as Error)?.message}`);
            } finally {
              pending = Math.max(0, pending - 1);
            }
          });
        }, takeover ? 400 : AI_REPLY_DELAY_MS);
        break;
      }

      // 3) 普通代回（只有开了自动回复、并且本人不在时才代回）。
      if (!canReply) continue;
      // 状态类问题 + 没留状态 + 不缓冲：干脆不调度，留本人回来自己答。
      if (asksStatus && !getLeaveStatus(db, memberId).text && settings.fallback !== "hold") {
        deps.log?.(
          `ai auto-reply guard: status question without leave-status in ${message.conversationId}`,
        );
        continue;
      }
      pending += 1;
      setTimeout(() => {
        enqueue(message.conversationId, async () => {
          try {
            await generate(memberId, message.conversationId, message);
          } catch (error) {
            deps.log?.(`ai auto-reply failed: ${(error as Error)?.message}`);
          } finally {
            pending = Math.max(0, pending - 1);
          }
        });
      }, AI_REPLY_DELAY_MS);
      // 一轮消息只给一个成员代回（单聊里也就一个）。
      break;
    }
  };

  /** 接管回骂：开启后立刻回击对方最近一条骂人消息（不用等对方再发）。 */
  const retaliate = (targetUserId: string, conversationId: string): void => {
    if (getTakeoverUntil(db, targetUserId, conversationId) <= Date.now()) return;
    const settings = getAutoReplySettings(db, targetUserId, conversationId);
    const level: AutoReplyRetort = settings.retort !== "off" ? settings.retort : "sharp";
    const row = db
      .prepare(
        `SELECT * FROM messages
         WHERE conversation_id = ? AND sender_id != ? AND recalled_at IS NULL
         ORDER BY seq DESC LIMIT 1`,
      )
      .get(conversationId, targetUserId) as any;
    if (!row) return;
    const content = String(row.content ?? "").trim();
    // 只回击「对方先骂」的消息；普通消息不主动挑事。
    if (!content || !ABUSE_PATTERN.test(content)) return;
    const source = {
      id: String(row.id),
      conversationId,
      seq: Number(row.seq ?? 0),
      senderId: String(row.sender_id),
      type: "text" as const,
      content,
      createdAt: Number(row.created_at ?? Date.now()),
    } as Message;
    pending += 1;
    setTimeout(() => {
      enqueue(conversationId, async () => {
        try {
          await generateRetort(targetUserId, conversationId, source, level);
        } catch (error) {
          deps.log?.(`ai retaliate failed: ${(error as Error)?.message}`);
        } finally {
          pending = Math.max(0, pending - 1);
        }
      });
    }, 300);
  };

  // -------------------------------------------------------------------------
  // 自动挑事：本人离开时，主动找茬 / 互损，把话头递过去（有频率上限）
  // -------------------------------------------------------------------------
  const provokeInFlight = new Set<string>();

  const lastProvokeAt = (targetUserId: string, conversationId: string): number => {
    const row = db
      .prepare(
        "SELECT created_at FROM ai_replies WHERE user_id = ? AND conversation_id = ? AND kind = 'provoke' ORDER BY created_at DESC LIMIT 1",
      )
      .get(targetUserId, conversationId) as any;
    return row ? Number(row.created_at) : 0;
  };

  const provokeCountToday = (targetUserId: string): number => {
    const row = db
      .prepare(
        "SELECT COUNT(*) AS n FROM ai_replies WHERE user_id = ? AND kind = 'provoke' AND created_at > ?",
      )
      .get(targetUserId, Date.now() - 24 * 60 * 60 * 1000) as any;
    return Number(row?.n ?? 0);
  };

  const generateProvoke = async (
    targetUserId: string,
    conversationId: string,
    settings: AutoReplySettings,
  ): Promise<void> => {
    const context = buildContext(db, conversationId, targetUserId, 20);
    const angles = [...ROAST_ANGLES]
      .sort(() => Math.random() - 0.5)
      .slice(0, 2)
      .map((angle, index) => `${index + 1}. ${angle}`)
      .join("\n");
    const level = settings.retort;
    const intensity =
      level === "sarcasm"
        ? "阴阳怪气式找茬：正话反说、假夸捧杀，让他忍不住想解释；不带脏字。"
        : level === "breakdown"
        ? "诛心式找茬：平静、阴阳怪气地戳他，让他忍不住想解释或反击；可以带少量脏话，但主要靠戳逻辑和面子。"
        : level === "savage"
        ? "放开一点：可以带常见脏话（他妈的 / 卧槽 / 滚 这类），语气冲，但仍不威胁、不骂家人去死、不歧视、不曝隐私。"
        : level === "sharp"
          ? "犀利一点，带点冷嘲热讽，像网上打嘴仗那种一句噎住人的风格。"
          : "轻微互损，像关系不错的熟人之间找茬，对方能接得住那种。";
    const prompt = `你是「${context.meName}」本人，正在聊天软件里和「${context.peerName}」聊天。现在${context.meName}暂时不在。
请主动发一句「挑事 / 互损」的话，把话头递过去，让对方忍不住想回嘴。

最近的聊天记录（"我" = ${context.meName}，"对方" = ${context.peerName}）：
${context.lines.join("\n") || "（还没有聊天记录）"}

可以从这些角度里挑 1~2 个最贴合上下文的（不同角度换着用，别每次都同一个）：
${angles}

要求：
- 只输出要发的内容本身（最多 2 句、不超过 50 字），第一人称，像平时互损，不要真的辱骂；
- ${intensity}
- 不要提 AI / 助手 / 模型，不要解释；
- 不要编造具体事实（去了哪、有没有钱、前任、身体情况这类你并不知道的），只拿聊天里出现过的内容做文章；
- 严禁：威胁、骂家人去死、歧视（性别 / 地域 / 民族 / 疾病 / 残疾 / 身材）、色情、隐私；
- 如果对方明显在难过 / 说正事 / 不适合开玩笑，只输出 SKIP。
输出：`;
    const raw = await completeForUser(
      db,
      targetUserId,
      [
        {
          role: "system",
          content:
            level === "savage" || level === "breakdown"
              ? "你是一个按本人要求写出「故意找茬/互损」一句话的中文聊天助手，允许常见脏话；只输出这句话本身。"
              : "你是一个按本人要求写出「找茬/互损」一句话的中文聊天助手，只输出这句话本身。",
        },
        { role: "user", content: prompt },
      ],
      { maxTokens: 160, temperature: level === "breakdown" ? 1.1 : level === "savage" ? 1.05 : 0.95 },
    );
    let text = cleanOneLine(raw, 120);
    if (!text || /^skip$/i.test(text)) {
      deps.log?.(`ai provoke skipped by model: ${conversationId}`);
      return;
    }
    const blocked =
      RETORT_HARD_BLOCK.test(text) ||
      (level !== "savage" && (ABUSE_PATTERN.test(text) || /(你妈|去死|弄死|杀)/.test(text)));
    if (blocked) {
      text = PROVOKE_FALLBACKS[Math.floor(Math.random() * PROVOKE_FALLBACKS.length)] ?? PROVOKE_FALLBACKS[0];
    }
    if (provokeCountToday(targetUserId) >= PROVOKE_DAILY_LIMIT) return;
    if (Date.now() - lastProvokeAt(targetUserId, conversationId) < PROVOKE_MIN_GAP_MS) return;
    sendReply(targetUserId, conversationId, null, text, "provoke", "provoke");
  };

  /** 定时撒一遍：会话够久没动静 + 本人离开 + 还有额度，就主动挑一次。 */
  /** 对方最后一次骂人 / 阴阳怪气的时间；没有就返回 0。 */
  const lastHostilePeerMessageAt = (
    targetUserId: string,
    conversationId: string,
  ): number => {
    const rows = db
      .prepare(
        `SELECT sender_id, content, created_at FROM messages
         WHERE conversation_id = ? AND type = 'text' AND recalled_at IS NULL
         ORDER BY seq DESC LIMIT 40`,
      )
      .all(conversationId) as any[];
    for (const row of rows) {
      if (String(row.sender_id) === targetUserId) continue;
      const content = String(row.content ?? "");
      if (ABUSE_PATTERN.test(content) || TAUNT_PATTERN.test(content)) {
        return Number(row.created_at);
      }
    }
    return 0;
  };

  /**
   * 对骂静默自动关闭：接管 / 回击档位开着，但对方已经 QUARREL_QUIET_MS 没再骂，
   * 就自动收掉（接管清零、回击回到「不回」）。
   * 只在「确实开过火」时收：从开启时间或最后一次被骂开始算静默期。
   */
  const sweepQuarrel = (now: number): void => {
    const rows = db
      .prepare(
        `SELECT user_id, conversation_id, retort, takeover_until, updated_at
         FROM ai_auto_reply
         WHERE retort != 'off' OR (takeover_until IS NOT NULL AND takeover_until > ?)`,
      )
      .all(now) as any[];
    for (const row of rows) {
      const targetUserId = String(row.user_id);
      const conversationId = String(row.conversation_id);
      const lastHostile = lastHostilePeerMessageAt(targetUserId, conversationId);
      const quietBase = Math.max(lastHostile, Number(row.updated_at) || 0);
      if (now - quietBase < QUARREL_QUIET_MS) continue;
      let changed = false;
      if (Number(row.takeover_until) > now) {
        setTakeover(db, targetUserId, conversationId, null);
        changed = true;
      }
      if (String(row.retort) !== "off") {
        saveAutoReplySettings(db, targetUserId, conversationId, { retort: "off" });
        changed = true;
      }
      if (changed) {
        deps.log?.(
          `ai quarrel auto-closed: conv=${conversationId} user=${targetUserId} (quiet ${Math.round((now - quietBase) / 1000)}s)`,
        );
      }
    }
  };

  const tick = (): void => {
    try {
      ensureAiSchema(db);
      const now = Date.now();
      // 先收掉已经停火的对骂，再考虑要不要挑事。
      sweepQuarrel(now);
      const rows = db
        .prepare("SELECT user_id, conversation_id FROM ai_auto_reply WHERE enabled = 1 AND provoke = 1")
        .all() as any[];
      for (const row of rows) {
        const targetUserId = String(row.user_id);
        const conversationId = String(row.conversation_id);
        const key = `${targetUserId}:${conversationId}`;
        if (provokeInFlight.has(key)) continue;
        // 本人不在才算「离开」；在线且没走开时 AI 不替他找茬。
        if (deps.isOnline(targetUserId) && !deps.isAway(targetUserId)) continue;
        const conversation = getConversation(db, conversationId);
        if (!conversation || conversation.kind !== "direct") continue;
        const settings = getAutoReplySettings(db, targetUserId, conversationId);
        if (!settings.enabled || !settings.provoke) continue;
        const last = db
          .prepare(
            "SELECT created_at FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1",
          )
          .get(conversationId) as any;
        if (!last) continue;
        if (now - Number(last.created_at) < PROVOKE_IDLE_MS) continue;
        if (now - lastProvokeAt(targetUserId, conversationId) < PROVOKE_MIN_GAP_MS) continue;
        if (provokeCountToday(targetUserId) >= PROVOKE_DAILY_LIMIT) continue;
        provokeInFlight.add(key);
        pending += 1;
        void generateProvoke(targetUserId, conversationId, settings)
          .catch((error) => deps.log?.(`ai provoke failed: ${(error as Error)?.message}`))
          .finally(() => {
            provokeInFlight.delete(key);
            pending = Math.max(0, pending - 1);
          });
      }
    } catch (error) {
      deps.log?.(`ai provoke tick failed: ${(error as Error)?.message}`);
    }
  };

  return {
    afterMessage,
    tick,
    retaliate,
    isAiMessage: (messageId: string) => aiMessageIds.has(messageId),
    stats: () => ({ pending, generated }),
  };
}
