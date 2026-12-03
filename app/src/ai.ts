/**
 * AI 能力（AI 帮写 / AI 自动回复）的浏览器端接口。
 *
 * 服务端没配密钥时 /api/ai/status 返回 available: false，
 * 聊天页据此隐藏所有 AI 入口（和语音转文字同一套降级思路）。
 */
import {
  AI_ASSISTANT_AVATAR_COLOR,
  AI_ASSISTANT_BIO,
  AI_ASSISTANT_NAME,
  AI_ASSISTANT_USER_ID,
  AI_USER_DEFAULT_CHAT_DAILY,
  AI_USER_DEFAULT_QUERY_DAILY,
  aiUsageResetAt,
  type AiUserLocalModel,
  type AiUserQuota,
  type AiUserQuotaBucket,
  type AiUserStatus,
} from "../../shared/aiUser.ts";
import { request } from "./api.ts";

export type AiComposeMode = "reply" | "polish" | "shorten" | "translate";

export type AiCandidate = { tone: string; text: string };

export type AiComposeResult = {
  mode: AiComposeMode;
  contextCount: number;
  candidates?: AiCandidate[];
  text?: string;
  original?: string;
};

export type AutoReplyTone = "self" | "concise" | "gentle" | "playful";

/** 拿不准时的策略：不代回（默认）/ 先回一句不涉及事实的缓冲。 */
export type AutoReplyFallback = "none" | "hold";

/** 被骂时怎么回：关闭（默认）/ 犀利 / 毒舌 / 带脏话 / 破防 / 反讽。 */
export type AutoReplyRetort =
  | "off"
  | "mild"
  | "sharp"
  | "savage"
  | "breakdown"
  | "sarcasm";

export const AI_RETORT_OPTIONS: Array<{ id: AutoReplyRetort; label: string; hint: string }> = [
  { id: "off", label: "不回", hint: "对方骂你时留给本人处理" },
  { id: "mild", label: "犀利", hint: "不卑不亢，回一句" },
  { id: "sharp", label: "毒舌", hint: "冷嘲 / 反问，把人噎住" },
  { id: "savage", label: "带脏话", hint: "允许脏话还嘴，但仍有底线" },
  { id: "breakdown", label: "破防", hint: "诛心打法：戳逻辑、双标和面子" },
  { id: "sarcasm", label: "反讽", hint: "阴阳怪气：假夸、正话反说、礼貌复读" },
];

/** 「离开状态」：用户级，所有开启了自动回复的聊天共用，2 小时过期。 */
export type AiLeaveStatus = {
  text: string;
  setAt: number | null;
};

export type AiAutoReplySettings = {
  enabled: boolean;
  tone: AutoReplyTone;
  fallback: AutoReplyFallback;
  retort: AutoReplyRetort;
  /** 自动挑事：你不在时 AI 可能主动找茬/互损（频率有上限）。 */
  provoke: boolean;
  /** 接管回骂的到期时间戳；0 / 空表示没接管。 */
  takeoverUntil?: number;
  leaveStatus?: AiLeaveStatus;
  available?: boolean;
};

export const AI_FALLBACK_OPTIONS: Array<{ id: AutoReplyFallback; label: string; hint: string }> = [
  { id: "none", label: "不代回", hint: "留给你自己回，最安全" },
  { id: "hold", label: "先回「晚点回你」", hint: "只说晚点，不涉及事实" },
];

export const AI_TONE_OPTIONS: Array<{ id: AutoReplyTone; label: string; hint: string }> = [
  { id: "self", label: "像我自己", hint: "参考你最近的说法" },
  { id: "concise", label: "简洁", hint: "不啰嗦，一句话" },
  { id: "gentle", label: "温柔", hint: "照顾对方情绪" },
  { id: "playful", label: "俏皮", hint: "轻松一点" },
];

/** 用户自己的 API 配置（服务端只返回尾号，永远不下发明文 Key）。 */
export type AiUserConfigPublic = {
  configured: boolean;
  baseUrl: string | null;
  model: string | null;
  keyHint: string | null;
  updatedAt: number | null;
};

export type AiConfigState = {
  own: AiUserConfigPublic;
  sharedAvailable: boolean;
  available: boolean;
};

export type AiStatus = {
  available: boolean;
  sharedAvailable: boolean;
  provider: "own" | "shared" | "none";
  own: AiUserConfigPublic;
};

export const EMPTY_AI_CONFIG: AiConfigState = {
  own: { configured: false, baseUrl: null, model: null, keyHint: null, updatedAt: null },
  sharedAvailable: false,
  available: false,
};

/** 服务端/用户是否还有可用的 AI；不可用时前端隐藏 AI 入口。 */
export async function fetchAiStatus(): Promise<AiStatus> {
  try {
    const result = await request<Partial<AiStatus>>("/api/ai/status", { timeoutMs: 8000 });
    return {
      available: Boolean(result?.available),
      sharedAvailable: Boolean(result?.sharedAvailable),
      provider: result?.provider === "own" || result?.provider === "shared" ? result.provider : "none",
      own: result?.own ?? EMPTY_AI_CONFIG.own,
    };
  } catch {
    return {
      available: false,
      sharedAvailable: false,
      provider: "none",
      own: EMPTY_AI_CONFIG.own,
    };
  }
}

export async function fetchAiConfig(): Promise<AiConfigState> {
  return request<AiConfigState>("/api/ai/config", { timeoutMs: 10000 });
}

export async function saveAiConfig(input: {
  apiKey: string;
  baseUrl: string;
  model: string;
}): Promise<AiConfigState> {
  return request<AiConfigState>("/api/ai/config", {
    method: "PUT",
    body: JSON.stringify(input),
    timeoutMs: 20000,
  });
}

export async function clearAiConfig(): Promise<AiConfigState> {
  return request<AiConfigState>("/api/ai/config", { method: "DELETE", timeoutMs: 10000 });
}

export type AiConfigTestResult = {
  ok: boolean;
  model?: string;
  sample?: string;
  error?: string;
};

export async function testAiConfig(input: {
  apiKey?: string;
  baseUrl: string;
  model: string;
}): Promise<AiConfigTestResult> {
  return request<AiConfigTestResult>("/api/ai/config/test", {
    method: "POST",
    body: JSON.stringify(input),
    timeoutMs: 30000,
  });
}

export async function aiCompose(
  conversationId: string,
  mode: AiComposeMode,
  draft?: string,
): Promise<AiComposeResult> {
  return request<AiComposeResult>("/api/ai/compose", {
    method: "POST",
    body: JSON.stringify({ conversationId, mode, draft }),
    // 模型首次出字通常 2~6 秒，给足超时。
    timeoutMs: 40000,
  });
}

/** 一条翻译结果：text 是译文，from / to 是检测出的源语言与目标语言。 */
export type AiTranslateResult = { text: string; from: string; to: string };

/** 翻译一段文字（auto = 中文⇄其它）。服务端用当前可用的 AI（本地模型/BYOK/平台 Key）。 */
export async function aiTranslate(
  text: string,
  target?: string,
): Promise<AiTranslateResult> {
  return request<AiTranslateResult>("/api/ai/message/translate", {
    method: "POST",
    body: JSON.stringify({ text, target }),
    timeoutMs: 40000,
  });
}

/** 宠物精灵「问 AI」：文字 + 可选照片（base64 data URL）+ 可选文档（已提取文字）。 */
export async function aiPetAsk(input: {
  text: string;
  image?: string;
  docName?: string;
  docText?: string;
}): Promise<{ answer: string }> {
  return request<{ answer: string }>("/api/ai/pet/ask", {
    method: "POST",
    body: JSON.stringify(input),
    timeoutMs: 60000,
  });
}

export async function fetchAiAutoReply(
  conversationId: string,
): Promise<AiAutoReplySettings> {
  return request<AiAutoReplySettings>(
    `/api/ai/auto-reply?conversationId=${encodeURIComponent(conversationId)}`,
    { timeoutMs: 10000 },
  );
}

export async function saveAiAutoReply(
  conversationId: string,
  patch: Partial<
    Pick<
      AiAutoReplySettings,
      "enabled" | "tone" | "fallback" | "retort" | "provoke"
    >
  > & {
    leaveStatusText?: string;
  },
): Promise<AiAutoReplySettings> {
  return request<AiAutoReplySettings>("/api/ai/auto-reply", {
    method: "PUT",
    body: JSON.stringify({ conversationId, ...patch }),
    timeoutMs: 12000,
  });
}

/** 这个会话里由 AI 代我发出的消息 id；只对我可见，对方看不到标签。 */
/** 开启「接管回骂」：接下来 minutes 分钟内，对方一骂就自动回击（默认顺手回击最近一条）。 */
export async function beginAiTakeover(
  conversationId: string,
  minutes = 30,
): Promise<{ takeoverUntil: number }> {
  return request<{ takeoverUntil: number }>("/api/ai/takeover", {
    method: "POST",
    body: JSON.stringify({ conversationId, minutes }),
    timeoutMs: 20000,
  });
}

export async function endAiTakeover(conversationId: string): Promise<{ takeoverUntil: number }> {
  return request<{ takeoverUntil: number }>(
    `/api/ai/takeover?conversationId=${encodeURIComponent(conversationId)}`,
    { method: "DELETE", timeoutMs: 10000 },
  );
}

export async function fetchAiReplyIds(conversationId: string): Promise<string[]> {
  try {
    const result = await request<{ messageIds?: string[] }>(
      `/api/ai/replies?conversationId=${encodeURIComponent(conversationId)}`,
      { timeoutMs: 10000 },
    );
    return Array.isArray(result?.messageIds) ? result.messageIds : [];
  } catch {
    return [];
  }
}

/** AI 助手额度桶的兜底值：接口挂了也按「普通用户默认额度、已用 0」展示。 */
function fallbackQuotaBucket(limit: number): AiUserQuotaBucket {
  return { used: 0, limit, remaining: limit, unlimited: false };
}

/** 接口不在 / 未登录 / 断网时的安全值：整个 AI 助手入口不出现。 */
export function emptyAiUserStatus(): AiUserStatus {
  return {
    available: false,
    userId: AI_ASSISTANT_USER_ID,
    name: AI_ASSISTANT_NAME,
    avatarColor: AI_ASSISTANT_AVATAR_COLOR,
    bio: AI_ASSISTANT_BIO,
    conversationId: null,
    quota: {
      chat: fallbackQuotaBucket(AI_USER_DEFAULT_CHAT_DAILY),
      query: fallbackQuotaBucket(AI_USER_DEFAULT_QUERY_DAILY),
      resetAt: aiUsageResetAt(),
    },
    byok: false,
    isAdmin: false,
    // 服务端没返回本地模式时按「未启用」处理，App 的自动补启用 / chip 才不会拿到 undefined。
    local: { enabled: false, model: null },
  };
}

/** 本地小模型状态：只透传 enabled + model（地址 / Key 永远不经过服务端）。 */
function normalizeAiUserLocal(raw: unknown): AiUserLocalModel {
  const value = (raw ?? {}) as Partial<AiUserLocalModel>;
  return {
    enabled: value.enabled === true,
    model: typeof value.model === "string" && value.model ? value.model : null,
  };
}

/** 额度桶来自服务端，字段缺失 / 类型不对时回落到默认值，界面上不出现 NaN。 */
function normalizeQuotaBucket(
  raw: unknown,
  fallback: AiUserQuotaBucket,
): AiUserQuotaBucket {
  const value = (raw ?? {}) as Partial<AiUserQuotaBucket>;
  const unlimited = value.unlimited === true;
  const used =
    typeof value.used === "number" && Number.isFinite(value.used)
      ? Math.max(0, value.used)
      : fallback.used;
  const limit =
    typeof value.limit === "number" && Number.isFinite(value.limit)
      ? value.limit
      : unlimited
        ? null
        : fallback.limit;
  const remaining =
    typeof value.remaining === "number" && Number.isFinite(value.remaining)
      ? value.remaining
      : unlimited || limit === null
        ? null
        : Math.max(0, limit - used);
  return { used, limit, remaining, unlimited };
}

function normalizeQuota(raw: unknown): AiUserQuota {
  const value = (raw ?? {}) as Partial<AiUserQuota>;
  const fallback = emptyAiUserStatus().quota;
  return {
    chat: normalizeQuotaBucket(value.chat, fallback.chat),
    query: normalizeQuotaBucket(value.query, fallback.query),
    resetAt:
      typeof value.resetAt === "number" && Number.isFinite(value.resetAt)
        ? value.resetAt
        : aiUsageResetAt(),
  };
}

/**
 * `GET /api/ai/user/status`：AI 助手是否可用 + 今日额度 + 懒创建的会话 id。
 *
 * 后端没实现 / 平台没配 AI 时接口可能 404 或返回 available:false，这里都当
 * 「不可用」处理：AI 入口整块不渲染，页面其余功能不受影响。
 * 401 不清 token：这是登录后的后台刷新，不该因为一次接口异常把用户踢下线。
 */
export async function fetchAiUserStatus(): Promise<AiUserStatus> {
  const fallback = emptyAiUserStatus();
  try {
    const result = await request<Partial<AiUserStatus>>("/api/ai/user/status", {
      timeoutMs: 8000,
      keepSessionOn401: true,
    });
    if (result?.available !== true) return fallback;
    return {
      available: true,
      userId:
        typeof result.userId === "string" && result.userId
          ? result.userId
          : fallback.userId,
      name: typeof result.name === "string" && result.name ? result.name : fallback.name,
      avatarColor:
        typeof result.avatarColor === "string" && result.avatarColor
          ? result.avatarColor
          : fallback.avatarColor,
      bio: typeof result.bio === "string" ? result.bio : fallback.bio,
      conversationId:
        typeof result.conversationId === "string" && result.conversationId
          ? result.conversationId
          : null,
      quota: normalizeQuota(result.quota),
      byok: result.byok === true,
      isAdmin: result.isAdmin === true,
      // 关键：不透传的话 App 里 status.local 永远 undefined，本地模式 chip / 自动同步失效。
      local: normalizeAiUserLocal(result.local),
    };
  } catch {
    return fallback;
  }
}


/**
 * 启用 / 停用「本地小模型」（§6.6.1）。
 *
 * 服务端只收 `{ enabled, model }`：接口地址、可选 Key 永远只留在用户浏览器
 * localStorage，绝不上传。返回服务端登记的当前状态。
 */
export async function saveAiUserLocalMode(input: {
  enabled: boolean;
  model?: string;
}): Promise<AiUserLocalModel> {
  const result = await request<Partial<AiUserLocalModel>>(
    "/api/ai/user/local-mode",
    {
      method: "PUT",
      body: JSON.stringify({
        enabled: input.enabled === true,
        model: String(input.model ?? "").trim(),
      }),
      timeoutMs: 10000,
      keepSessionOn401: true,
    },
  );
  return {
    enabled: result?.enabled === true,
    model: typeof result?.model === "string" && result.model ? result.model : null,
  };
}

/**
 * 把本地模型算出来的回复（或失败原因）交回服务端（§6.6.2 第 4 步）。
 *
 * 服务端校验 requestId 后落消息 / 扣额度；重复或过期请求会返回 409，
 * 调用方忽略即可（多设备同时处理时第一个成功的回复生效）。
 */
export async function postAiUserLocalReply(input: {
  requestId: string;
  text?: string;
  error?: string;
}): Promise<void> {
  await request<unknown>("/api/ai/user/local-reply", {
    method: "POST",
    body: JSON.stringify({
      requestId: input.requestId,
      ...(input.text ? { text: input.text.slice(0, 2000) } : {}),
      ...(input.error ? { error: input.error.slice(0, 500) } : {}),
    }),
    timeoutMs: 10000,
    keepSessionOn401: true,
  });
}
