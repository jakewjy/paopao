import { MOOD_HISTORY_DAYS } from "../../shared/moods.ts";
import type { MoodKey } from "../../shared/moods.ts";
import type { PokeOverride } from "../../shared/pokes.ts";
import type {
  LoveCheckinSummary,
  LoveQuizAnswer,
  LoveQuizSummary,
  LoveReport,
  LoveReportRange,
  LoveSpaceState,
} from "../../shared/love.ts";
import type {
  CustomRelationshipMode,
  RelationshipMode,
  RelationshipModeIcon,
} from "../../shared/relationships.ts";
import type {
  RelationshipArchive,
  RelationshipHandoverInvite,
  RelationshipHandoverReason,
} from "../../shared/relationshipHandover.ts";
import {
  CHUNKED_UPLOAD_THRESHOLD,
  UPLOAD_CHUNK_CONCURRENCY,
  UPLOAD_CHUNK_SIZE,
} from "../../shared/fileTransfer.ts";
import type {
  NearbyPerson,
  NearbyRadius,
  NearbySettings,
} from "../../shared/nearby.ts";
import type { StickerLibrarySearchEntry } from "../../shared/stickerLibrarySearch.ts";
import type {
  CoinAiAssistantUsageResult,
  CoinCheckinResult,
  CoinClientEventId,
  CoinClientEventResult,
  CoinConfigResult,
  CoinHeartbeatResult,
  CoinMiniGameUsageResult,
  CoinSummary,
  CoinTransactionsPage,
  CoinUnlockResult,
} from "../../shared/coins.ts";
import type {
  PetCosmeticsSnapshot,
  PetCustomDesign,
  PetLook,
} from "../../shared/petCosmetics.ts";
import type {
  AdminIntimacyAdjustInput,
  AdminIntimacyAdjustResult,
  AdminIntimacyHistory,
  AdminIntimacyPair,
  GiftBadge,
  GiftFriendDetail,
  GiftSendInput,
  GiftSummary,
  GiftUserStats,
} from "../../shared/gifts.ts";
import type {
  AdminFestivalRow,
  AdminGroup,
  AdminGroupPage,
  AdminPasswordReset,
  AdminRecoveryCode,
  AdminUser,
  AdminUserCoinInfo,
  AdminUserPage,
  AdminUserStats,
  Announcement,
  BindRelationshipResult,
  Bootstrap,
  CoinGiftHistory,
  CoinGiftResult,
  GiftSendResponse,
  MiniGameId,
  MiniGameLeaderboard,
  MiniGameLobbySnapshot,
  MiniGameLeaderboardScope,
  MiniGameOverview,
  MiniGameRecord,
  SystemMessagesPage,
  MiniGameRecordInput,
  MiniGameRatingSummary,
  MiniGameRecommendation,
  MiniGameRecommendations,
  MiniGameReview,
  MiniGameReviewOverview,
  MiniGameReviewPrompt,
  MiniGameSocial,
  MiniGameTrialClaimResult,
  MiniGameTrialTaskId,
  MiniGameStat,
  Conversation,
  CoupleState,
  CustomSticker,
  RelationshipState,
  CustomStickerPack,
  GeoPlace,
  GroupInfo,
  InviteCode,
  MediaUpload,
  FavoriteMessage,
  Message,
  MessageEditRecord,
  MessageSearchHit,
  MessageTranscript,
  MessageType,
  PollState,
  ScheduledMessage,
  LinkPreview,
  ModerationQueue,
  ModerationReport,
  Moment,
  MomentComment,
  MomentFeedScope,
  MomentGroup,
  MomentHistoryVisibility,
  MomentMedia,
  MomentProfileRelation,
  MomentSettings,
  MoodHistory,
  MusicSong,
  Reminder,
  ReminderCenterData,
  ReportTargetType,
  SecurityLimits,
  SecurityQuestion,
  SecurityQuestionMode,
  PresetSecurityQuestion,
  StickerSearchHit,
  StickerSettings,
  User,
  UserMood,
} from "./types.ts";

/**
 * 本机保存活跃会话 token 的 localStorage key。
 * 多账号切换、Root 的跨标签同步都靠这个 key，改动时一起改。
 */
export const TOKEN_STORAGE_KEY = "paopao_token";
const TOKEN_KEY = TOKEN_STORAGE_KEY;
// 改名前（双伴）保存的登录态，首次读取时迁移过来，避免用户被强制重新登录。
const LEGACY_TOKEN_KEY = "shuangban_token";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getToken(): string | null {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) return token;
  const legacy = localStorage.getItem(LEGACY_TOKEN_KEY);
  if (!legacy) return null;
  localStorage.setItem(TOKEN_KEY, legacy);
  localStorage.removeItem(LEGACY_TOKEN_KEY);
  return legacy;
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.removeItem(LEGACY_TOKEN_KEY);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(LEGACY_TOKEN_KEY);
}

type RequestOptions = RequestInit & {
  /**
   * 401 也可能是「账号或当前密码不对」，并不代表登录态过期。
   * 登录、注册、改密这类凭据校验接口要保留 token，否则用户输错一次当前密码，
   * 本地 token 就被清掉，接着连正确的当前密码都会变成「登录已失效」。
   */
  keepSessionOn401?: boolean;
  /** 单次请求超时（毫秒），默认 15 秒。 */
  timeoutMs?: number;
  /**
   * 超时（AbortError）后要不要按「可重发请求」再试一次。
   * 默认不重试：等满 15 秒再试一次只会让用户多干等。聊天记录这种
   * 一页 100 条、30~60KB 的大响应在跨境弱网下值得多给一次机会。
   */
  retryOnTimeout?: boolean;
};

/**
 * 手机弱网 + 跨境链路上，fetch 可能一挂就是二三十秒。
 * 带超时至少能让用户看到「超时了，再试一次」，而不是一直转圈。
 */
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * 读一页聊天记录单独放宽超时：首屏 100 条约 30~60KB，跨境隧道丢包时
 * 15 秒经常传不完（2026-11-12 打开会话空白就是被这个超时掐断的）。
 */
const HISTORY_FETCH_TIMEOUT_MS = 20000;

async function fetchWithTimeout(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(path, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    keepSessionOn401 = false,
    timeoutMs: customTimeout,
    retryOnTimeout = false,
    ...init
  } = options;
  const token = getToken();
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const method = (init.method ?? "GET").toUpperCase();
  const isAuth = path.startsWith("/api/auth/");
  // 跨境链路上单次请求经常要 5~10 秒，登录/注册多给一点时间。
  const timeoutMs = customTimeout ?? (isAuth ? 20000 : DEFAULT_TIMEOUT_MS);
  // 查询类请求和登录/注册重发是安全的；发消息、点赞这类 POST 不能重发。
  const canRetry =
    method === "GET" || method === "HEAD" || (isAuth && method === "POST");
  const attempts = canRetry ? 2 : 1;

  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetchWithTimeout(path, { ...init, headers }, timeoutMs);
    } catch (error) {
      lastError = error;
      const aborted = error instanceof DOMException && error.name === "AbortError";
      // 普通请求等到超时就不再重试（再试一次只会更久）；聊天记录这种
      // 大响应可以显式打开 retryOnTimeout，给弱网一次机会。
      if (aborted && !retryOnTimeout) break;
      continue;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && !keepSessionOn401) clearToken();
      throw new ApiError(
        response.status,
        (data as { error?: string }).error ?? "请求失败",
      );
    }
    return data as T;
  }

  const aborted =
    lastError instanceof DOMException && lastError.name === "AbortError";
  throw new ApiError(
    0,
    aborted
      ? "网络有点慢，请求超时了，请再试一次"
      : "网络连接失败，请检查网络后重试",
  );
}

/**
 * 用指定 token 校验会话并取回用户资料（多账号切换前确认保存的登录状态还有效）。
 *
 * 和 request() 的区别：**不读也不写当前活跃 token**。切换前如果直接用 request()
 * 打 /api/me，一旦保存的 token 已失效触发 401，request() 会把本机正在用的账号
 * 一起清掉；这里把校验和「写活跃 token」拆开，失败只标记目标账号需要重新登录。
 */
export async function fetchUserWithToken(
  token: string,
): Promise<{ user: User }> {
  if (!token) throw new ApiError(401, "登录状态已失效，请重新登录");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch("/api/me", {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
  } catch (error) {
    const aborted =
      error instanceof DOMException && error.name === "AbortError";
    throw new ApiError(
      0,
      aborted
        ? "网络有点慢，请求超时了，请再试一次"
        : "网络连接失败，请检查网络后重试",
    );
  } finally {
    clearTimeout(timer);
  }
  const data = (await response.json().catch(() => ({}))) as {
    user?: User;
    error?: string;
  };
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data.error ?? "登录状态校验失败，请重新登录",
    );
  }
  if (!data.user) throw new ApiError(0, "服务端没有返回账号资料");
  return { user: data.user };
}

export async function login(
  phone: string,
  password: string,
): Promise<{ token: string; user: User }> {
  return request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ phone, password }),
    keepSessionOn401: true,
  });
}

/** 仅演示账号 / 还没设置密码的老账号使用固定验证码登录。 */
export async function loginWithCode(
  phone: string,
  code: string,
): Promise<{ token: string; user: User }> {
  return request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ phone, code }),
    keepSessionOn401: true,
  });
}

export async function register(
  phone: string,
  password: string,
  name: string,
): Promise<{ token: string; user: User }> {
  return request("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ phone, password, name }),
    keepSessionOn401: true,
  });
}

/**
 * 忘记密码：验证码通过后直接换新密码。
 * 成功后服务端返回 token，等同一次「重置并登录」。
 */
export async function resetPassword(
  phone: string,
  code: string,
  password: string,
): Promise<{ token: string; user: User }> {
  return request("/api/auth/reset", {
    method: "POST",
    body: JSON.stringify({ phone, code, password }),
    keepSessionOn401: true,
  });
}

/**
 * 忘记密码第 1 步：按手机号取回这个人设置的问题（只有题干，没有答案）。
 * 没有设置或手机号没注册时 questions 为空数组，由界面给出下一步建议。
 */
export async function getSecurityQuestions(
  phone: string,
): Promise<{ mode: SecurityQuestionMode | null; questions: SecurityQuestion[] }> {
  return request(
    `/api/auth/security/questions?phone=${encodeURIComponent(phone)}`,
    { method: "GET" },
  );
}

/** 忘记密码第 2 步：全部答对后换新密码，服务端直接发 token（等同一次登录）。 */
export async function resetPasswordWithSecurity(
  phone: string,
  answers: Array<{ id: string; answer: string }>,
  password: string,
): Promise<{ token: string; user: User }> {
  return request("/api/auth/security/reset", {
    method: "POST",
    body: JSON.stringify({ phone, answers, password }),
    keepSessionOn401: true,
  });
}

/**
 * 忘记密码（管理员发的一次性恢复码）：公网可用。
 * 码是 10 位、24 小时内有效且只能用一次；成功后同样直接发 token。
 */
export async function resetPasswordWithRecovery(
  phone: string,
  code: string,
  password: string,
): Promise<{ token: string; user: User }> {
  return request("/api/auth/recovery/reset", {
    method: "POST",
    body: JSON.stringify({ phone, code, password }),
    keepSessionOn401: true,
  });
}

export type SecuritySetPayload = {
  mode: SecurityQuestionMode;
  items: Array<{ presetId?: string; prompt?: string; answer: string }>;
};

/** 登录后读取自己的密保问题、可选题库和数量限制。 */
export async function fetchSecurityQuestions(): Promise<{
  mode: SecurityQuestionMode | null;
  questions: SecurityQuestion[];
  presets: PresetSecurityQuestion[];
  limits: SecurityLimits;
}> {
  return request("/api/security-questions", { method: "GET" });
}

/** 覆盖保存自己的一套密保问题（自定义 ≥1、预设 ≥3，服务端还会再校验一次）。 */
export async function saveSecurityQuestions(
  payload: SecuritySetPayload,
): Promise<{ mode: SecurityQuestionMode; questions: SecurityQuestion[] }> {
  return request("/api/security-questions", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

/**
 * 修改 / 设置登录密码。
 * 服务端会换一代会话（旧 token 立即失效）并返回当前设备的新 token，
 * 调用方必须把它写回本地（SettingsModal → App.onSessionToken），否则当前设备会被踢下线。
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ user: User; token: string }> {
  return request("/api/auth/password", {
    method: "POST",
    body: JSON.stringify({ currentPassword, newPassword }),
    keepSessionOn401: true,
  });
}

export async function bootstrap(): Promise<Bootstrap> {
  return request("/api/bootstrap");
}

export type RtcConfig = {
  iceServers: RTCIceServer[];
  expiresAt: number;
  relay: boolean;
  source?: string;
};

/** 通话 ICE 配置：STUN 列表，配置了 TURN 时还带短期中继凭证。 */
export async function getRtcConfig(): Promise<RtcConfig> {
  return request("/api/rtc-config");
}

/**
 * 读一页聊天记录（按 seq 升序）。
 * 不传 before 时取最新一页；传 before（当前最早一条的 seq）时继续往前翻，
 * hasMore 表示更早还有消息，App 据此决定是否显示「查看更早的消息」。
 */
export async function fetchMessages(
  conversationId: string,
  options: { before?: number; limit?: number } = {},
): Promise<{ messages: Message[]; hasMore: boolean }> {
  const params = new URLSearchParams();
  if (options.before) params.set("before", String(options.before));
  if (options.limit) params.set("limit", String(options.limit));
  const query = params.size ? `?${params.toString()}` : "";
  return request<{ messages: Message[]; hasMore: boolean }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages${query}`,
    { timeoutMs: HISTORY_FETCH_TIMEOUT_MS, retryOnTimeout: true },
  );
}

/**
 * 断线重连补拉：只取 seq 大于游标的消息（按 seq 升序）。
 * 服务端单次最多 100 条，调用方循环拉到没有更多为止。
 */
export async function fetchMessagesAfter(
  conversationId: string,
  afterSeq: number,
  limit = 100,
): Promise<Message[]> {
  const query = `after_seq=${encodeURIComponent(String(afterSeq))}&limit=${limit}`;
  const data = await request<{ messages: Message[] }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages?${query}`,
  );
  return data.messages;
}

export async function createConversation(phone: string): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>("/api/conversations", {
    method: "POST",
    body: JSON.stringify({ phone }),
  });
  return data.conversation;
}

/**
 * 会话免打扰是「我自己」的设置：muteUntil 不传表示永久免打扰，
 * 传时间戳表示到那个时刻自动恢复提醒；muted=false 表示关闭。
 */
export async function updateConversationSettings(
  conversationId: string,
  muted: boolean,
  muteUntil?: number | null,
): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/settings`,
    {
      method: "PATCH",
      body: JSON.stringify({ muted, muteUntil: muted ? muteUntil ?? null : null }),
    },
  );
  return data.conversation;
}

/** 特别关心：单独保存，不影响免打扰设置。 */
export async function setConversationPriority(
  conversationId: string,
  priority: boolean,
): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/settings`,
    {
      method: "PATCH",
      body: JSON.stringify({ priority }),
    },
  );
  return data.conversation;
}

/** 置顶 / 取消置顶：个人设置，只影响自己的会话列表，对方无感。 */
export async function setConversationPinned(
  conversationId: string,
  pinned: boolean,
): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/settings`,
    {
      method: "PATCH",
      body: JSON.stringify({ pinned }),
    },
  );
  return data.conversation;
}

/**
 * 给单聊好友设置备注名：传空字符串（或只填空格）恢复对方昵称。
 * 备注只对当前账号可见，对方不会收到通知。
 */
export async function updateConversationRemark(
  conversationId: string,
  remark: string,
): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/remark`,
    {
      method: "PATCH",
      body: JSON.stringify({ remark }),
    },
  );
  return data.conversation;
}

// ---------- 提醒中心 ----------

export async function fetchReminderCenter(): Promise<ReminderCenterData> {
  const data = await request<{ center: ReminderCenterData }>(
    "/api/reminder-center",
  );
  return data.center;
}

export async function markAnnouncementRead(
  announcementId: string,
): Promise<Announcement> {
  const data = await request<{ announcement: Announcement }>(
    `/api/announcements/${encodeURIComponent(announcementId)}/read`,
    { method: "POST" },
  );
  return data.announcement;
}

export async function markAllAnnouncementsRead(): Promise<ReminderCenterData> {
  const data = await request<{ center: ReminderCenterData }>(
    "/api/announcements/read-all",
    { method: "POST" },
  );
  return data.center;
}

/** 发布新功能公告：仅审核员可用，发布后所有在线用户立即收到提醒。 */
export async function publishAnnouncement(input: {
  version: string;
  title: string;
  items: string[];
}): Promise<Announcement> {
  const data = await request<{ announcement: Announcement }>(
    "/api/announcements",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data.announcement;
}

export async function createReminder(input: {
  title: string;
  note?: string;
  kind?: string;
  repeat: "none" | "yearly";
  dueAt: number;
}): Promise<Reminder> {
  const data = await request<{ reminder: Reminder }>("/api/reminders", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return data.reminder;
}

export async function updateReminder(
  reminderId: string,
  patch: {
    title?: string;
    note?: string;
    kind?: string;
    repeat?: "none" | "yearly";
    dueAt?: number;
    enabled?: boolean;
  },
): Promise<Reminder> {
  const data = await request<{ reminder: Reminder }>(
    `/api/reminders/${encodeURIComponent(reminderId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
  return data.reminder;
}

export async function deleteReminder(reminderId: string): Promise<void> {
  await request(`/api/reminders/${encodeURIComponent(reminderId)}`, {
    method: "DELETE",
  });
}

/** 通知已弹出后回报一次，服务端据此把年复一年的提醒顺延到明年。 */
export async function markReminderFired(
  reminderId: string,
  occurrence: number,
): Promise<Reminder> {
  const data = await request<{ reminder: Reminder }>(
    `/api/reminders/${encodeURIComponent(reminderId)}/fired`,
    {
      method: "POST",
      body: JSON.stringify({ occurrence }),
    },
  );
  return data.reminder;
}

/**
 * 发一条消息（HTTP 通道）。
 *
 * 日常聊天走 WebSocket 的 `message:send`；这里留给「没有打开输入框、但需要在
 * 当前会话里发一条消息」的场景（例如情侣证书「发给 TA」直接发图片）。
 * `type` 默认 `text`，老调用行为不变；服务端通过 `message:new` 广播，
 * 两端的气泡、会话列表都会走和正常发送完全相同的更新路径。
 */
export async function sendMessage(
  conversationId: string,
  content: string,
  clientMsgId: string,
  type?: MessageType,
): Promise<Message> {
  const data = await request<{ message: Message }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify({
        content,
        clientMsgId,
        ...(type && type !== "text" ? { type } : {}),
      }),
    },
  );
  return data.message;
}

/**
 * 拍一拍（单聊好友 / 群成员，契约见 POKE_SPEC.md / shared/pokes.ts）。
 *
 * - 单聊：不传 `toUserId`（服务端固定拍对方），保持第一轮的「无 body」调用；
 * - 群聊：必须传 `toUserId`（可以传自己的 id，表示拍自己），body 为 `{ toUserId }`。
 *
 * 服务端会落一条 `type = "poke"` 的正式消息并广播 `message:new`（群聊只推送
 * 给被拍的人）。返回落库后的消息，客户端按 id 幂等插入即可（WS 推送可能先到）。
 */
export async function pokeConversation(
  conversationId: string,
  toUserId?: string,
): Promise<Message> {
  const data = await request<{ message: Message }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/pokes`,
    {
      method: "POST",
      ...(toUserId ? { body: JSON.stringify({ toUserId }) } : {}),
    },
  );
  return data.message;
}

/**
 * 撤回自己发送的消息。服务端只接受发送后 5 分钟内的撤回，
 * 成功返回墓碑消息（content 为空、带 recalledAt）。
 */
export async function recallMessage(messageId: string): Promise<Message> {
  const data = await request<{ message: Message }>(
    `/api/messages/${encodeURIComponent(messageId)}/recall`,
    { method: "POST" },
  );
  return data.message;
}

/* ══════════════════ P1：引用 / 回应 / 编辑 / 收藏 / 转发 ══════════════════ */

export async function addReaction(
  messageId: string,
  emoji: string,
): Promise<Message> {
  const data = await request<{ message: Message }>(
    `/api/messages/${encodeURIComponent(messageId)}/reactions`,
    { method: "POST", body: JSON.stringify({ emoji }) },
  );
  return data.message;
}

export async function removeReaction(
  messageId: string,
  emoji: string,
): Promise<Message> {
  const data = await request<{ message: Message }>(
    `/api/messages/${encodeURIComponent(messageId)}/reactions?emoji=${encodeURIComponent(emoji)}`,
    { method: "DELETE" },
  );
  return data.message;
}

export async function editMessage(
  messageId: string,
  content: string,
): Promise<Message> {
  const data = await request<{ message: Message }>(
    `/api/messages/${encodeURIComponent(messageId)}`,
    { method: "PATCH", body: JSON.stringify({ content }) },
  );
  return data.message;
}

export async function fetchMessageEdits(
  messageId: string,
): Promise<MessageEditRecord[]> {
  const data = await request<{ edits: MessageEditRecord[] }>(
    `/api/messages/${encodeURIComponent(messageId)}/edits`,
  );
  return data.edits;
}

export async function deleteMessagesForMe(
  conversationId: string,
  messageIds: string[],
): Promise<{ deleted: number }> {
  return request(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/delete`,
    { method: "POST", body: JSON.stringify({ messageIds }) },
  );
}

/**
 * 清空自己在这一段会话里的聊天记录。
 * 只影响本人视图：服务端保留消息行，对方和群成员的记录、未读都不变；
 * 返回清掉的条数、新的清空水位和更新后的会话 summary。
 */
/** 把会话设为「不显示」：状态存服务端，多设备一致；有新消息会自动恢复。 */
export async function hideConversation(conversationId: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/hide`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

/** 恢复显示（从联系人搜索打开 / 收到新消息时也会自动调用）。 */
export async function unhideConversation(conversationId: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/hide`,
    { method: "DELETE" },
  );
}

/** 一条登录设备记录（服务端 user_sessions 的对外投影）。 */
export type LoginSession = {
  id: string;
  label: string;
  /** 已打码的 IP（只留前两段），用来判断「这是不是我」。 */
  ip: string;
  createdAt: number;
  lastSeenAt: number;
  revoked: boolean;
  /** 这一行合并了几条登录（同一台机器开多个标签页时 > 1）。 */
  sessions?: number;
  /** 是不是当前这台设备。 */
  current: boolean;
};

/** 我的登录设备列表。 */
export async function listLoginSessions(): Promise<{
  sessions: LoginSession[];
  currentSessionId: string | null;
}> {
  return request(`/api/sessions`);
}

/** 下线指定设备；current=true 表示下线的是本机（前端应回登录页）。 */
export async function revokeLoginSession(
  sessionId: string,
): Promise<{ ok: boolean; revoked: boolean; current: boolean }> {
  return request(`/api/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

/** 一键下线其它所有设备，保留当前这台。 */
export async function revokeOtherLoginSessions(): Promise<{
  ok: boolean;
  revoked: number;
}> {
  return request(`/api/sessions/revoke-others`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function clearConversationHistory(
  conversationId: string,
): Promise<{
  cleared: number;
  clearedSeq: number;
  conversation: Conversation;
}> {
  return request(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/clear`,
    { method: "POST" },
  );
}

export async function forwardMessages(
  conversationId: string,
  messageIds: string[],
  targetConversationIds: string[],
): Promise<Message[]> {
  const data = await request<{ messages: Message[] }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/forward`,
    {
      method: "POST",
      body: JSON.stringify({ messageIds, targetConversationIds }),
    },
  );
  return data.messages;
}

/**
 * 把一段聊天合并成一条「聊天记录」转发到目标会话。
 * 服务端返回每个目标会话里新创建的那条 `chat_record` 消息。
 */
export async function forwardChatRecord(
  sourceConversationId: string,
  messageIds: string[],
  targetConversationIds: string[],
): Promise<Message[]> {
  const data = await request<{ messages: Message[] }>(
    `/api/conversations/${encodeURIComponent(sourceConversationId)}/messages/forward-record`,
    {
      method: "POST",
      body: JSON.stringify({ messageIds, targetConversationIds }),
    },
  );
  return data.messages;
}

export async function toggleFavorite(
  messageId: string,
): Promise<{ favorited: boolean }> {
  return request(`/api/messages/${encodeURIComponent(messageId)}/favorite`, {
    method: "POST",
  });
}

export async function fetchFavorites(): Promise<FavoriteMessage[]> {
  const data = await request<{ favorites: FavoriteMessage[] }>("/api/favorites");
  return data.favorites;
}

/* ══════════════════ P1：群投票 ══════════════════ */

export async function createPoll(
  conversationId: string,
  input: {
    question: string;
    options: string[];
    multi?: boolean;
    anonymous?: boolean;
    clientMsgId?: string;
  },
): Promise<{ message: Message; poll: PollState }> {
  return request(
    `/api/conversations/${encodeURIComponent(conversationId)}/polls`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export async function votePoll(
  messageId: string,
  optionIds: string[],
): Promise<{ poll: PollState; message: Message | null }> {
  return request(`/api/messages/${encodeURIComponent(messageId)}/poll/vote`, {
    method: "POST",
    body: JSON.stringify({ optionIds }),
  });
}

export async function unvotePoll(
  messageId: string,
  optionId: string,
): Promise<{ poll: PollState; message: Message | null }> {
  return request(`/api/messages/${encodeURIComponent(messageId)}/poll/unvote`, {
    method: "POST",
    body: JSON.stringify({ optionId }),
  });
}

export async function closePoll(
  messageId: string,
): Promise<{ poll: PollState; message: Message | null }> {
  return request(`/api/messages/${encodeURIComponent(messageId)}/poll/close`, {
    method: "POST",
  });
}

/* ══════════════════ P1：定时发送 ══════════════════ */

export async function fetchScheduled(
  conversationId: string,
): Promise<ScheduledMessage[]> {
  const data = await request<{ scheduled: ScheduledMessage[] }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/scheduled`,
  );
  return data.scheduled;
}

export async function createScheduled(
  conversationId: string,
  input: { content: string; sendAt: number; replyToId?: string },
): Promise<ScheduledMessage> {
  const data = await request<{ scheduled: ScheduledMessage }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/scheduled`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return data.scheduled;
}

export async function cancelScheduled(
  scheduledId: string,
): Promise<ScheduledMessage> {
  const data = await request<{ scheduled: ScheduledMessage }>(
    `/api/scheduled/${encodeURIComponent(scheduledId)}`,
    { method: "DELETE" },
  );
  return data.scheduled;
}

/* ══════════════════ P1：消息搜索 ══════════════════ */

export async function searchMessages(
  query: string,
  options: { conversationId?: string; limit?: number } = {},
): Promise<MessageSearchHit[]> {
  const params = new URLSearchParams({ q: query });
  if (options.conversationId) params.set("conversation_id", options.conversationId);
  if (options.limit) params.set("limit", String(options.limit));
  const data = await request<{ hits: MessageSearchHit[] }>(
    `/api/search/messages?${params.toString()}`,
  );
  return data.hits;
}

export async function markRead(
  conversationId: string,
  seq: number,
): Promise<number> {
  const data = await request<{ seq: number }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/read`,
    {
      method: "POST",
      body: JSON.stringify({ seq }),
    },
  );
  return data.seq;
}

/** 手动标为未读：只改自己的会话列表，打开会话时服务端会清掉标记。 */
export async function markConversationUnread(
  conversationId: string,
): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/unread`,
    { method: "POST", body: JSON.stringify({}) },
  );
  return data.conversation;
}

/** 重新拉一次自己的资料（多端改密码/昵称后刷新设置面板）。 */
export async function fetchMe(): Promise<User> {
  const data = await request<{ user: User }>("/api/me");
  return data.user;
}

export async function updateProfile(
  name: string,
  bio: string,
): Promise<User> {
  const data = await request<{ user: User }>("/api/me", {
    method: "PATCH",
    body: JSON.stringify({ name, bio }),
  });
  return data.user;
}

/**
 * 保存自定义「拍一拍」后缀（微信式「朋友拍了拍我的____」）。
 * 传空字符串 = 恢复默认（别人拍我时还是「拍了拍你」）；返回更新后的本人 User。
 */
export async function savePokeSuffix(suffix: string): Promise<User> {
  const data = await request<{ user: User }>("/api/me/poke-suffix", {
    method: "PATCH",
    body: JSON.stringify({ suffix }),
  });
  return data.user;
}

/** 我的好友专属拍一拍文案列表（第四轮，契约见 POKE_SPEC.md）。 */
export async function getPokeOverrides(): Promise<PokeOverride[]> {
  const data = await request<{ overrides: PokeOverride[] }>(
    "/api/me/poke-overrides",
  );
  return data.overrides;
}

/** 保存 / 删除我对某位好友的专属拍一拍文案；空字符串 = 删除，返回最新完整列表。 */
export async function savePokeOverride(
  peerUserId: string,
  suffix: string,
): Promise<PokeOverride[]> {
  const data = await request<{ overrides: PokeOverride[] }>(
    `/api/me/poke-overrides/${encodeURIComponent(peerUserId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ suffix }),
    },
  );
  return data.overrides;
}

// ---------- 心情 ----------

export async function fetchMyMood(): Promise<UserMood | null> {
  const data = await request<{ mood: UserMood | null }>("/api/me/mood");
  return data.mood;
}

/** 设置或重新设置心情；12 小时从这次设置开始计算，配文一起提交。 */
export async function setMood(
  mood: MoodKey,
  note = "",
): Promise<{ user: User; mood: UserMood }> {
  return request("/api/me/mood", {
    method: "PUT",
    body: JSON.stringify({ mood, note }),
  });
}

/**
 * 拉取自己的心情日历（默认最近 14 天）。
 *
 * 历史仅自己可见；返回的 days 从早到晚、最后一天是今天，stats 里带连续记录和最常心情。
 */
export async function fetchMoodHistory(
  days = MOOD_HISTORY_DAYS,
): Promise<MoodHistory> {
  return request(`/api/me/mood/history?days=${days}`);
}

export async function clearMood(): Promise<{ user: User; mood: null }> {
  return request("/api/me/mood", { method: "DELETE" });
}

// ---------- 附近的人 ----------

export async function fetchNearbySettings(): Promise<NearbySettings> {
  const data = await request<{ settings: NearbySettings }>("/api/nearby/me");
  return data.settings;
}

export async function updateNearbySettings(patch: {
  visible?: boolean;
  lat?: number;
  lng?: number;
  label?: string;
}): Promise<NearbySettings> {
  const data = await request<{ settings: NearbySettings }>("/api/nearby/me", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
  return data.settings;
}

export async function fetchNearbyPeople(options: {
  lat?: number;
  lng?: number;
  radius?: NearbyRadius;
}): Promise<{ people: NearbyPerson[]; radius: NearbyRadius }> {
  const params = new URLSearchParams();
  if (options.lat !== undefined && options.lng !== undefined) {
    params.set("lat", String(options.lat));
    params.set("lng", String(options.lng));
  }
  if (options.radius !== undefined) params.set("radius", String(options.radius));
  const query = params.toString();
  return request(`/api/nearby${query ? `?${query}` : ""}`);
}

/** 打招呼：已有聊天记录时不会再发一条，greeted 为 false。 */
export async function greetNearby(
  userId: string,
): Promise<{ conversation: Conversation; greeted: boolean }> {
  return request(`/api/nearby/${encodeURIComponent(userId)}/greet`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function uploadAvatar(file: Blob): Promise<User> {
  const token = getToken();
  const response = await fetch("/api/me/avatar", {
    method: "POST",
    headers: {
      Authorization: token ? `Bearer ${token}` : "",
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "头像上传失败",
    );
  }
  return (data as { user: User }).user;
}

export async function joinGroup(code: string): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>(
    "/api/groups/join",
    {
      method: "POST",
      body: JSON.stringify({ code }),
    },
  );
  return data.conversation;
}

export async function createGroup(
  name: string,
  memberIds: string[],
): Promise<Conversation> {
  const data = await request<{ conversation: Conversation }>("/api/groups", {
    method: "POST",
    body: JSON.stringify({ name, memberIds }),
  });
  return data.conversation;
}

export async function fetchGroup(groupId: string): Promise<GroupInfo> {
  const data = await request<{ group: GroupInfo }>(
    `/api/groups/${encodeURIComponent(groupId)}`,
  );
  return data.group;
}

/** 修改群名称：只有群主有权限，成功后群成员都会收到一条系统提示。 */
export async function renameGroup(
  groupId: string,
  name: string,
): Promise<{ group: GroupInfo; changed: boolean }> {
  return request(`/api/groups/${encodeURIComponent(groupId)}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export async function addGroupMembers(
  groupId: string,
  userIds: string[],
): Promise<void> {
  await request(`/api/groups/${encodeURIComponent(groupId)}/members`, {
    method: "POST",
    body: JSON.stringify({ userIds }),
  });
}

export async function leaveGroup(groupId: string): Promise<void> {
  await request(`/api/groups/${encodeURIComponent(groupId)}/members/me`, {
    method: "DELETE",
  });
}

export type UploadProgress = {
  /** 已经交给服务器的字节数。 */
  loaded: number;
  /** 这次上传的总字节数。 */
  total: number;
};

export type UploadOptions = {
  /** 普通文件上传时带上的原始文件名。 */
  name?: string;
  /** 用户主动取消（待发送区的「取消发送」）。 */
  signal?: AbortSignal;
  /** 上传进度回调，用来在「发送中」显示真实百分比。 */
  onProgress?: (progress: UploadProgress) => void;
  /**
   * 连续多久没有新的上传进度就判定网络卡死，默认 20 秒。
   * 传输慢但一直在走的上传不会被打断，只有真正停住才超时。
   */
  idleTimeoutMs?: number;
  /** 单次上传的总超时，默认按文件大小估算（见 uploadTimeoutMs）。 */
  timeoutMs?: number;
};

/**
 * 上传超时预算：按「最慢也应有 50KB/s」估算，再加 20 秒起步余量。
 *
 * 以前这里是不带超时的 `fetch`：隧道/网络一旦卡住，`await` 永远不返回，
 * 待发送区就一直停在「发送中…」，用户既不能重试也不能取消。
 * 预算上限 5 分钟，避免超大文件在慢速链路上被误杀。
 */
export function uploadTimeoutMs(size: number): number {
  const estimated = 20_000 + Math.round((size / (50 * 1024)) * 1000);
  return Math.min(300_000, Math.max(45_000, estimated));
}

/* ───────────── 大文件分片上传（>30MB，绕开 Cloudflare 100MB 单请求上限） ───────────── */

/** 单个分片「多久没有进度」就判定卡死；有进度就重置，不设整文件总超时。 */
const CHUNK_IDLE_TIMEOUT_MS = 20_000;
/** 单个分片失败后的最大重试次数（指数退避）。 */
const CHUNK_MAX_RETRIES = 3;
/** init / complete 这类 JSON 控制接口的超时；合并 200MB 分片可能比普通请求慢。 */
const CHUNK_CONTROL_TIMEOUT_MS = 60_000;

/** GET /api/uploads/:id 返回的上传会话状态（断点续传查询用）。 */
export type UploadSessionInfo = {
  id: string;
  name: string;
  size: number;
  mime: string;
  chunkSize: number;
  /** 已经收到的分片下标。 */
  received: number[];
  completed: boolean;
  /** complete 之后对应的 media id。 */
  mediaId?: string;
};

/** POST /api/media/:id/download-url 返回的短时签名下载链接。 */
export type MediaDownloadUrl = {
  url: string;
  expiresAt: number;
};

type StartUploadResponse = {
  upload: {
    id: string;
    chunkSize: number;
    size: number;
    name: string;
    mime: string;
    received?: number[];
  };
};

type UploadStatusResponse = {
  upload: UploadSessionInfo;
};

type UploadChunkAck = {
  uploadId: string;
  received?: number[];
};

type CompleteUploadResponse = {
  media: MediaUpload;
};

/** 网络抖动 / 超时 / 服务端临时错误值得重试；4xx 校验失败重试也没用。 */
function isRetriableUploadError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 0 || error.status === 408 || error.status === 429) return true;
  return error.status >= 500;
}

/** 可被 signal 打断的延时，用于分片重试的指数退避。 */
function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ApiError(0, "已取消发送"));
      return;
    }
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    const timer = window.setTimeout(() => {
      finish();
      resolve();
    }, ms);
    const onAbort = () => {
      finish();
      reject(new ApiError(0, "已取消发送"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** 开始一个分片上传会话。 */
export async function startUpload(
  conversationId: string,
  input: { name: string; size: number; mime?: string },
): Promise<StartUploadResponse["upload"]> {
  const data = await request<StartUploadResponse>("/api/uploads", {
    method: "POST",
    body: JSON.stringify({
      conversationId,
      name: input.name,
      size: input.size,
      mime: input.mime,
    }),
  });
  return data.upload;
}

/** 查询上传会话：已有分片在 upload.received 里。 */
export async function getUpload(uploadId: string): Promise<UploadSessionInfo> {
  const data = await request<UploadStatusResponse>(
    `/api/uploads/${encodeURIComponent(uploadId)}`,
    { method: "GET" },
  );
  return data.upload;
}

/**
 * 上传一个分片（原始二进制 body）。
 *
 * 每片单独算「空闲超时」：有 onprogress 就重置计时器。慢网但还在走不会被打断；
 * 只有真正停住才失败，交给上层指数退避重试，而不是整包重传。
 */
function putChunk(
  uploadId: string,
  index: number,
  chunk: Blob,
  options: {
    signal: AbortSignal;
    idleTimeoutMs?: number;
    onProgress?: (loaded: number) => void;
  },
): Promise<UploadChunkAck> {
  const token = getToken();
  const url = `/api/uploads/${encodeURIComponent(uploadId)}/chunks/${index}`;
  const idleTimeoutMs = options.idleTimeoutMs ?? CHUNK_IDLE_TIMEOUT_MS;

  return new Promise<UploadChunkAck>((resolve, reject) => {
    if (options.signal.aborted) {
      reject(new ApiError(0, "已取消发送"));
      return;
    }
    const xhr = new XMLHttpRequest();
    let idleTimer: number | undefined;
    let settled = false;

    const cleanup = () => {
      if (idleTimer !== undefined) window.clearTimeout(idleTimer);
      idleTimer = undefined;
      options.signal.removeEventListener("abort", handleAbort);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const succeed = (ack: UploadChunkAck) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ack);
    };
    const armIdleTimer = () => {
      if (idleTimeoutMs <= 0) return;
      if (idleTimer !== undefined) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        fail(new ApiError(0, "上传超时，网络卡住了，请重试"));
        xhr.abort();
      }, idleTimeoutMs);
    };
    function handleAbort() {
      fail(new ApiError(0, "已取消发送"));
      xhr.abort();
    }

    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    options.signal.addEventListener("abort", handleAbort, { once: true });

    xhr.upload.onprogress = (event) => {
      armIdleTimer();
      options.onProgress?.(event.loaded);
    };
    xhr.onload = () => {
      let data: UploadChunkAck & { error?: string } = { uploadId };
      try {
        data = JSON.parse(xhr.responseText || "{}") as UploadChunkAck & {
          error?: string;
        };
      } catch {
        data = { uploadId };
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        succeed(data);
        return;
      }
      if (xhr.status === 401) clearToken();
      fail(new ApiError(xhr.status, data.error ?? "分片上传失败"));
    };
    xhr.onerror = () => fail(new ApiError(0, "网络连接失败，请检查网络后重试"));
    xhr.onabort = () => fail(new ApiError(0, "已取消发送"));

    armIdleTimer();
    xhr.send(chunk);
  });
}

/** 单分片失败自动重试（指数退避）；用户取消或 4xx 永久错误直接抛出。 */
async function putChunkWithRetry(
  uploadId: string,
  index: number,
  chunk: Blob,
  options: {
    signal: AbortSignal;
    idleTimeoutMs?: number;
    onProgress?: (loaded: number) => void;
  },
): Promise<UploadChunkAck> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= CHUNK_MAX_RETRIES; attempt += 1) {
    if (options.signal.aborted) throw new ApiError(0, "已取消发送");
    try {
      return await putChunk(uploadId, index, chunk, options);
    } catch (error) {
      if (options.signal.aborted) throw new ApiError(0, "已取消发送");
      if (!isRetriableUploadError(error)) throw error;
      lastError = error;
      if (attempt >= CHUNK_MAX_RETRIES) break;
      await abortableDelay(500 * 2 ** attempt, options.signal);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ApiError(0, "分片上传失败，请重试");
}

/**
 * complete 的超时：服务端要把所有分片按顺序追加成最终文件，文件传输助手不设上限后
 * 大文件合并可能要几分钟。按约 10MB/s 本地追加估算，最少 60 秒、最多 30 分钟。
 */
function uploadFinalizeTimeoutMs(size: number): number {
  const estimated = 20_000 + Math.round((size / (10 * 1024 * 1024)) * 1000);
  return Math.min(30 * 60_000, Math.max(CHUNK_CONTROL_TIMEOUT_MS, estimated));
}

/** 合并分片并创建 media（重复调用幂等，返回同一 media）。 */
export async function completeUpload(
  uploadId: string,
  size = 0,
): Promise<MediaUpload> {
  const data = await request<CompleteUploadResponse>(
    `/api/uploads/${encodeURIComponent(uploadId)}/complete`,
    { method: "POST", timeoutMs: uploadFinalizeTimeoutMs(size) },
  );
  return data.media;
}

/** complete 失败重试：服务端合并是幂等的，网络抖动时重试不会产生重复媒体。 */
async function completeUploadWithRetry(
  uploadId: string,
  signal: AbortSignal,
  size: number,
): Promise<MediaUpload> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= 2; attempt += 1) {
    if (signal.aborted) throw new ApiError(0, "已取消发送");
    try {
      return await completeUpload(uploadId, size);
    } catch (error) {
      lastError = error;
      if (!isRetriableUploadError(error) || attempt >= 2) break;
      await abortableDelay(800 * 2 ** attempt, signal);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ApiError(0, "文件合并失败，请重试");
}

/** 取消未完成的上传会话。取消是「尽力而为」，失败不覆盖原始错误。 */
export async function abortUpload(uploadId: string): Promise<void> {
  try {
    await request<{ ok?: boolean }>(
      `/api/uploads/${encodeURIComponent(uploadId)}`,
      { method: "DELETE" },
    );
  } catch {
    // 会话可能已过期或已经完成，清理失败不需要打扰用户。
  }
}

/**
 * 透明的分片上传：init → 3 并发 PUT 分片 → complete。
 *
 * 对上层完全透明（返回值和单请求 `uploadMedia` 一样），`onProgress` 上报的是
 * 整个文件的进度，`signal` 取消时会中止在途分片并删除服务端临时会话。
 */
async function uploadChunked(
  conversationId: string,
  file: Blob,
  name: string,
  options: UploadOptions,
): Promise<MediaUpload> {
  if (options.signal?.aborted) throw new ApiError(0, "已取消发送");
  const session = await startUpload(conversationId, {
    name,
    size: file.size,
    mime: file.type || undefined,
  });
  const uploadId = session.id;
  const chunkSize = session.chunkSize > 0 ? session.chunkSize : UPLOAD_CHUNK_SIZE;
  const totalChunks = Math.ceil(file.size / chunkSize);
  const received = new Set(session.received ?? []);
  const pending: number[] = [];
  for (let index = 0; index < totalChunks; index += 1) {
    if (!received.has(index)) pending.push(index);
  }

  // 外层 signal 取消 / 任一分片失败时，内部 controller 同步中止所有在途分片 XHR。
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  options.signal?.addEventListener("abort", forwardAbort, { once: true });

  const loadedByChunk = new Map<number, number>();
  const reportProgress = () => {
    if (!options.onProgress) return;
    let loaded = 0;
    for (const value of loadedByChunk.values()) loaded += value;
    options.onProgress({ loaded: Math.min(loaded, file.size), total: file.size });
  };
  options.onProgress?.({ loaded: 0, total: file.size });

  let nextIndex = 0;
  const worker = async () => {
    while (!controller.signal.aborted) {
      const position = nextIndex;
      nextIndex += 1;
      if (position >= pending.length) return;
      const index = pending[position];
      const start = index * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const chunk = file.slice(start, end);
      await putChunkWithRetry(uploadId, index, chunk, {
        signal: controller.signal,
        idleTimeoutMs: options.idleTimeoutMs,
        onProgress: (loaded) => {
          loadedByChunk.set(index, Math.min(loaded, end - start));
          reportProgress();
        },
      });
      loadedByChunk.set(index, end - start);
      reportProgress();
    }
    // 循环因为被取消而退出：抛出取消错误，让 Promise.all 走失败分支。
    throw new ApiError(0, "已取消发送");
  };

  try {
    await Promise.all(
      Array.from(
        { length: Math.min(UPLOAD_CHUNK_CONCURRENCY, pending.length) },
        () => worker(),
      ),
    );
    if (options.signal?.aborted) throw new ApiError(0, "已取消发送");
    const media = await completeUploadWithRetry(
      uploadId,
      controller.signal,
      file.size,
    );
    return media;
  } catch (error) {
    // 任一分片失败 / 用户取消：停掉在途分片，并清理服务端临时会话。
    controller.abort();
    await abortUpload(uploadId);
    if (options.signal?.aborted) throw new ApiError(0, "已取消发送");
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", forwardAbort);
  }
}

/** 大文件下载：换取 10 分钟有效的签名短链，交给浏览器原生下载。 */
export async function createMediaDownloadUrl(
  mediaId: string,
  name?: string,
): Promise<MediaDownloadUrl> {
  return request<MediaDownloadUrl>(
    `/api/media/${encodeURIComponent(mediaId)}/download-url`,
    {
      method: "POST",
      body: JSON.stringify(name ? { name } : {}),
    },
  );
}

/**
 * 上传媒体文件。
 *
 * 用 XHR 而不是 fetch，是为了拿到 `upload.onprogress`：
 * 1. 发送中可以显示真实进度，用户知道它在动；
 * 2. 网络卡住（例如公网隧道抖动）时能主动中止并给出可重试的错误，
 *    而不是让「发送中…」永远转下去。
 */
export function uploadMedia(
  conversationId: string,
  file: Blob,
  options: UploadOptions = {},
): Promise<MediaUpload> {
  // 超过 30MB 的文件自动走分片上传；上层（待发送区/进度/取消）完全不用改。
  if (file.size > CHUNKED_UPLOAD_THRESHOLD && options.name) {
    return uploadChunked(conversationId, file, options.name, options);
  }
  const token = getToken();
  const name = options.name;
  const query = name ? `?name=${encodeURIComponent(name)}` : "";
  const url = `/api/conversations/${encodeURIComponent(conversationId)}/media${query}`;
  const totalTimeoutMs = options.timeoutMs ?? uploadTimeoutMs(file.size);
  const idleTimeoutMs = options.idleTimeoutMs ?? 20_000;

  return new Promise<MediaUpload>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new ApiError(0, "已取消发送"));
      return;
    }

    const xhr = new XMLHttpRequest();
    let idleTimer: number | undefined;
    let settled = false;

    const cleanup = () => {
      if (idleTimer !== undefined) window.clearTimeout(idleTimer);
      idleTimer = undefined;
      options.signal?.removeEventListener("abort", handleAbort);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const succeed = (media: MediaUpload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(media);
    };
    /** 每收到一段上传进度就重置「卡死」计时器。 */
    const armIdleTimer = () => {
      if (idleTimeoutMs <= 0) return;
      if (idleTimer !== undefined) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        fail(new ApiError(0, "上传超时，网络卡住了，请重试"));
        xhr.abort();
      }, idleTimeoutMs);
    };
    function handleAbort() {
      fail(new ApiError(0, "已取消发送"));
      xhr.abort();
    }

    xhr.open("POST", url);
    xhr.timeout = totalTimeoutMs;
    xhr.setRequestHeader(
      "Content-Type",
      file.type || "application/octet-stream",
    );
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    options.signal?.addEventListener("abort", handleAbort, { once: true });

    xhr.upload.onprogress = (event) => {
      armIdleTimer();
      options.onProgress?.({
        loaded: event.loaded,
        total: event.total || file.size,
      });
    };
    xhr.onload = () => {
      let data: { media?: MediaUpload; error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.media) {
        succeed(data.media);
        return;
      }
      if (xhr.status === 401) clearToken();
      fail(new ApiError(xhr.status, data.error ?? "上传失败"));
    };
    xhr.onerror = () => fail(new ApiError(0, "网络连接失败，请检查网络后重试"));
    xhr.ontimeout = () => fail(new ApiError(0, "上传超时，请检查网络后重试"));
    xhr.onabort = () => fail(new ApiError(0, "已取消发送"));

    armIdleTimer();
    xhr.send(file);
  });
}

/** 转写一条已上传的语音消息；服务端会持久化结果并广播给对方。 */
export async function transcribeMedia(
  mediaId: string,
  wav: Blob,
  options: { lang?: string; force?: boolean } = {},
): Promise<MessageTranscript> {
  const token = getToken();
  const params = new URLSearchParams();
  if (options.lang) params.set("lang", options.lang);
  if (options.force) params.set("force", "1");
  const query = params.size ? `?${params.toString()}` : "";
  const response = await fetch(
    `/api/media/${encodeURIComponent(mediaId)}/transcribe${query}`,
    {
      method: "POST",
      headers: {
        Authorization: token ? `Bearer ${token}` : "",
        "Content-Type": "audio/wav",
      },
      body: wav,
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) clearToken();
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "语音转文字失败",
    );
  }
  return (data as { transcript: MessageTranscript }).transcript;
}

/** 语音输入：只做转写，不落库。 */
export async function transcribeAudio(
  wav: Blob,
  lang?: string,
): Promise<{ text: string; lang: string; engine: string; durationMs?: number }> {
  const token = getToken();
  const query = lang ? `?lang=${encodeURIComponent(lang)}` : "";
  const response = await fetch(`/api/asr/transcribe${query}`, {
    method: "POST",
    headers: {
      Authorization: token ? `Bearer ${token}` : "",
      "Content-Type": "audio/wav",
    },
    body: wav,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) clearToken();
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "语音转文字失败",
    );
  }
  return data as { text: string; lang: string; engine: string; durationMs?: number };
}

export async function fetchMediaBlob(mediaId: string): Promise<Blob> {
  const token = getToken();
  const response = await fetch(`/api/media/${encodeURIComponent(mediaId)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "媒体加载失败",
    );
  }
  return response.blob();
}

/** 当前用户所有生效的关系（每种模式最多 1 段）。 */
export async function fetchRelationships(): Promise<{
  relationships: RelationshipState[];
  couple: CoupleState;
}> {
  return request<{ relationships: RelationshipState[]; couple: CoupleState }>(
    "/api/relationships",
  );
}

/** 生成某一种关系模式的邀请码（24 小时有效，同一个人旧的未使用邀请码会作废）。 */
export async function createInvite(mode: RelationshipMode): Promise<InviteCode> {
  return request("/api/relationships/invite", {
    method: "POST",
    body: JSON.stringify({ mode }),
  });
}

/** 输入对方邀请码建立关系；模式由邀请码决定。 */
export async function bindRelationship(code: string): Promise<RelationshipState> {
  const data = await request<{ relationship: RelationshipState }>(
    "/api/relationships/bind",
    {
      method: "POST",
      body: JSON.stringify({ code }),
    },
  );
  return data.relationship;
}

/**
 * onboarding 首屏绑定专用：和 bindRelationship 同一个接口，但保留服务端返回的
 * `reward`（情侣模式首次绑定的 15 泡泡币 + 限定主题），用来渲染「绑定成功」页。
 */
export async function bindRelationshipWithReward(
  code: string,
): Promise<BindRelationshipResult> {
  return request<BindRelationshipResult>("/api/relationships/bind", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

/** 标记「注册后第一屏」已看过；服务端持久化，换设备 / 重新登录不会重复出现。 */
export async function markOnboardingSeen(): Promise<User> {
  const data = await request<{ user: User }>("/api/me/onboarding-seen", {
    method: "POST",
  });
  return data.user;
}

/**
 * 解除某一种模式的关系；其它模式的关系不受影响。
 * `reason` 是解除原因（分手 / 结婚 / 换机 / 其他，不传 = 其他）；
 * 服务端同时把这段关系收进「关系档案」，随响应返回。
 */
export async function unbindRelationship(
  mode: RelationshipMode,
  reason?: RelationshipHandoverReason,
): Promise<{ relationship: RelationshipState; archive: RelationshipArchive }> {
  return request<{
    relationship: RelationshipState;
    archive: RelationshipArchive;
  }>("/api/relationships/unbind", {
    method: "POST",
    body: JSON.stringify({ mode, reason }),
  });
}

/** 关系档案列表（服务端按解除时间倒序，只含当前用户是成员的档案）。 */
export async function fetchRelationshipArchives(): Promise<
  RelationshipArchive[]
> {
  const data = await request<{ archives: RelationshipArchive[] }>(
    "/api/relationships/archives",
  );
  return data.archives ?? [];
}

/** 删除一段关系档案（任一方可删，删除后双方都看不到）。 */
export async function deleteRelationshipArchive(id: string): Promise<void> {
  await request<{ ok: true }>(
    `/api/relationships/archives/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

/**
 * 生成一张 24 小时有效的关系承接码。
 * 来源 active 时只允许情侣 → 家人（reason=marriage）；来源档案可承接回原模式。
 */
export async function createRelationshipHandoverInvite(
  fromBindingId: string,
  toMode: RelationshipMode,
): Promise<RelationshipHandoverInvite> {
  const data = await request<{ handover: RelationshipHandoverInvite }>(
    "/api/relationships/handover/invite",
    {
      method: "POST",
      body: JSON.stringify({ fromBindingId, toMode }),
    },
  );
  return data.handover;
}

export async function updateRelationship(
  mode: RelationshipMode,
  patch: Partial<
    Pick<RelationshipState, "readReceipts" | "theme" | "anniversary">
  > & {
    /** 情侣昵称（仅情侣模式）：null / 空串 = 清除，最多 12 个码点。 */
    nickname?: string | null;
  },
): Promise<RelationshipState> {
  const data = await request<{ relationship: RelationshipState }>(
    "/api/relationships/settings",
    {
      method: "PATCH",
      body: JSON.stringify({ mode, ...patch }),
    },
  );
  return data.relationship;
}

/* ---------- 自建关系模板（名字 + 图标 + 颜色，每人最多 6 种） ---------- */

/** 当前用户创建的自建关系模板，按创建时间排序。 */
export async function fetchCustomRelationshipModes(): Promise<
  CustomRelationshipMode[]
> {
  const data = await request<{ modes: CustomRelationshipMode[] }>(
    "/api/relationship-modes",
  );
  return data.modes;
}

/** 新建一种自建关系；名称 / 图标 / 颜色由服务端再校验一次。 */
export async function createCustomRelationshipMode(input: {
  label: string;
  icon: RelationshipModeIcon;
  color: string;
}): Promise<CustomRelationshipMode> {
  const data = await request<{ mode: CustomRelationshipMode }>(
    "/api/relationship-modes",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data.mode;
}

/** 修改一种自建关系；正在使用中（有生效绑定）的模板服务端会拒绝。 */
export async function updateCustomRelationshipMode(
  id: string,
  input: { label?: string; icon?: RelationshipModeIcon; color?: string },
): Promise<CustomRelationshipMode> {
  const data = await request<{ mode: CustomRelationshipMode }>(
    `/api/relationship-modes/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return data.mode;
}

/** 删除一种自建关系（同时作废它未使用的邀请码）。 */
export async function deleteCustomRelationshipMode(id: string): Promise<void> {
  await request<{ ok: true }>(
    `/api/relationship-modes/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export async function searchUser(phone: string): Promise<User> {
  const data = await request<{ user: User }>(
    `/api/users/search?phone=${encodeURIComponent(phone)}`,
  );
  return data.user;
}

export async function reportUser(
  targetType: "user" | "message",
  targetId: string,
  reason: string,
): Promise<void> {
  await request("/api/reports", {
    method: "POST",
    body: JSON.stringify({ targetType, targetId, reason }),
  });
}

export async function blockUser(userId: string): Promise<void> {
  await request("/api/blocks", {
    method: "POST",
    body: JSON.stringify({ userId }),
  });
}

/** 我拉黑的人；设置里的黑名单列表用。 */
export async function listBlockedUsers(): Promise<User[]> {
  const data = await request<{ users: User[] }>("/api/blocks");
  return data.users;
}

/** 解除拉黑：解除后会话会重新出现在列表里。 */
export async function unblockUser(userId: string): Promise<void> {
  await request(`/api/blocks/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

export async function deleteAccount(): Promise<void> {
  await request("/api/account", { method: "DELETE" });
}

export async function fetchStickers(): Promise<CustomSticker[]> {
  const data = await request<{ stickers: CustomSticker[] }>("/api/stickers");
  return data.stickers;
}

export async function fetchStickerPacks(): Promise<CustomStickerPack[]> {
  const data = await request<{ packs: CustomStickerPack[] }>(
    "/api/sticker-packs",
  );
  return data.packs;
}

export async function createStickerPack(
  name: string,
): Promise<CustomStickerPack> {
  const data = await request<{ pack: CustomStickerPack }>(
    "/api/sticker-packs",
    {
      method: "POST",
      body: JSON.stringify({ name }),
    },
  );
  return data.pack;
}

export async function updateStickerPack(
  packId: string,
  patch: { name?: string; coverStickerId?: string | null },
): Promise<CustomStickerPack> {
  const data = await request<{ pack: CustomStickerPack }>(
    `/api/sticker-packs/${encodeURIComponent(packId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
  return data.pack;
}

export async function deleteStickerPack(
  packId: string,
): Promise<{ removedCount: number; removedStickerIds: string[] }> {
  return request(
    `/api/sticker-packs/${encodeURIComponent(packId)}`,
    { method: "DELETE" },
  );
}

export async function reorderStickerPacks(
  ids: string[],
): Promise<CustomStickerPack[]> {
  const data = await request<{ packs: CustomStickerPack[] }>(
    "/api/sticker-packs/order",
    {
      method: "PUT",
      body: JSON.stringify({ ids }),
    },
  );
  return data.packs;
}

export async function updateSticker(
  stickerId: string,
  patch: { name?: string; packId?: string | null },
): Promise<CustomSticker> {
  const data = await request<{ sticker: CustomSticker }>(
    `/api/stickers/${encodeURIComponent(stickerId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
  return data.sticker;
}

export async function fetchStickerSettings(): Promise<StickerSettings> {
  const data = await request<{ settings: StickerSettings }>(
    "/api/sticker-settings",
  );
  return data.settings;
}

export async function updateStickerSettings(
  patch: Partial<StickerSettings>,
): Promise<StickerSettings> {
  const data = await request<{ settings: StickerSettings }>(
    "/api/sticker-settings",
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
  return data.settings;
}

export async function createSticker(
  file: Blob,
  name: string,
  packId?: string | null,
): Promise<CustomSticker> {
  const token = getToken();
  const query = new URLSearchParams({ name });
  if (packId) query.set("packId", packId);
  const response = await fetch(
    `/api/stickers?${query.toString()}`,
    {
      method: "POST",
      headers: {
        Authorization: token ? `Bearer ${token}` : "",
        "Content-Type": file.type || "image/png",
      },
      body: file,
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "保存表情失败",
    );
  }
  return (data as { sticker: CustomSticker }).sticker;
}

export async function deleteSticker(stickerId: string): Promise<void> {
  await request(`/api/stickers/${encodeURIComponent(stickerId)}`, {
    method: "DELETE",
  });
}

export async function fetchStickerBlob(stickerId: string): Promise<Blob> {
  const token = getToken();
  const response = await fetch(
    `/api/stickers/${encodeURIComponent(stickerId)}/file`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "表情加载失败",
    );
  }
  return response.blob();
}

export async function searchStickers(
  query: string,
): Promise<{ query: string; results: StickerSearchHit[] }> {
  return request(`/api/sticker-search?q=${encodeURIComponent(query)}`);
}

/**
 * 拉取热梗精选图库的索引，供浏览器本地检索（搜索面板默认视图因此零网络）。
 *
 * 图库是静态数据、更新频率极低，所以带 `since`（上一次的 fingerprint）时
 * 服务端只回 `changed:false`：跨境链路上一次往返就要 1.5~6 秒，没必要把
 * 整份索引反复传。`entries` 只在 `changed:true` 时下发。
 */
export async function fetchStickerLibraryIndex(since?: string): Promise<{
  fingerprint: string;
  changed: boolean;
  entries?: StickerLibrarySearchEntry[];
}> {
  const query = since ? `?since=${encodeURIComponent(since)}` : "";
  return request(`/api/sticker-library${query}`);
}

export async function importSearchSticker(
  searchId: string,
): Promise<CustomSticker> {
  const data = await request<{ sticker: CustomSticker }>(
    "/api/sticker-search/import",
    {
      method: "POST",
      body: JSON.stringify({ id: searchId }),
    },
  );
  return data.sticker;
}

// ---------- 朋友圈 ----------

export async function fetchMoments(options: {
  before?: number;
  beforeId?: string;
  limit?: number;
  scope?: MomentFeedScope;
} = {}): Promise<{ moments: Moment[]; hasMore: boolean; scope?: MomentFeedScope }> {
  const params = new URLSearchParams();
  if (options.before) params.set("before", String(options.before));
  if (options.beforeId) params.set("beforeId", options.beforeId);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.scope) params.set("scope", options.scope);
  const query = params.size ? `?${params.toString()}` : "";
  return request(`/api/moments${query}`);
}

/** 某个用户的个人朋友圈（点好友头像进入），返回当前查看者和作者的关系。 */
export async function fetchUserMoments(
  userId: string,
  options: { before?: number; beforeId?: string; limit?: number } = {},
): Promise<{
  moments: Moment[];
  hasMore: boolean;
  relation: MomentProfileRelation;
}> {
  const params = new URLSearchParams();
  if (options.before) params.set("before", String(options.before));
  if (options.beforeId) params.set("beforeId", options.beforeId);
  if (options.limit) params.set("limit", String(options.limit));
  const query = params.size ? `?${params.toString()}` : "";
  return request(`/api/users/${encodeURIComponent(userId)}/moments${query}`);
}

export type PublishMomentInput = {
  content: string;
  location?: string;
  mediaIds?: string[];
  video?: { mediaId: string; posterId?: string; duration: number };
  linkUrl?: string;
  /** 曲库歌曲 id；和图片/视频/链接互斥。 */
  musicSongId?: string;
  visibility?: "all" | "include" | "exclude";
  audienceIds?: string[];
  /** 公开到广场（所有注册用户可见），只能和 visibility=all 一起用。 */
  isPublic?: boolean;
};

export async function publishMoment(input: PublishMomentInput): Promise<Moment> {
  const data = await request<{ moment: Moment }>("/api/moments", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return data.moment;
}

export async function deleteMoment(momentId: string): Promise<void> {
  await request(`/api/moments/${encodeURIComponent(momentId)}`, {
    method: "DELETE",
  });
}

export async function toggleMomentLike(
  momentId: string,
): Promise<{ moment: Moment; liked: boolean }> {
  return request(`/api/moments/${encodeURIComponent(momentId)}/like`, {
    method: "POST",
  });
}

export async function addMomentComment(
  momentId: string,
  content: string,
  replyToCommentId?: string,
): Promise<{ moment: Moment; comment: MomentComment }> {
  return request(`/api/moments/${encodeURIComponent(momentId)}/comments`, {
    method: "POST",
    body: JSON.stringify({
      content,
      ...(replyToCommentId ? { replyToCommentId } : {}),
    }),
  });
}

export async function deleteMomentComment(
  momentId: string,
  commentId: string,
): Promise<Moment> {
  const data = await request<{ moment: Moment }>(
    `/api/moments/${encodeURIComponent(momentId)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
  return data.moment;
}

/** 打开朋友圈时上报“已看到这里”，返回服务端确认的时间戳。 */
export async function markMomentsSeen(): Promise<number> {
  const data = await request<{ seenAt: number }>("/api/moments/seen", {
    method: "POST",
  });
  return data.seenAt;
}

/** 朋友圈「音乐」选歌：q 为空返回推荐列表。 */
export async function searchMusicSongs(
  query: string,
): Promise<MusicSong[]> {
  const data = await request<{ songs: MusicSong[] }>(
    `/api/music/songs?q=${encodeURIComponent(query)}`,
  );
  return data.songs;
}

export async function uploadMomentMedia(
  file: Blob,
  meta?: {
    width?: number;
    height?: number;
    /** 视频传 "video"，视频封面传 "poster"（图片）。 */
    kind?: "video" | "poster";
    duration?: number;
  },
): Promise<MomentMedia> {
  const token = getToken();
  const params = new URLSearchParams();
  if (meta?.width) params.set("width", String(meta.width));
  if (meta?.height) params.set("height", String(meta.height));
  if (meta?.kind === "poster") params.set("kind", "poster");
  if (meta?.duration) params.set("duration", String(meta.duration));
  const query = params.size ? `?${params.toString()}` : "";
  const response = await fetch(`/api/moments/media${query}`, {
    method: "POST",
    headers: {
      Authorization: token ? `Bearer ${token}` : "",
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "媒体上传失败",
    );
  }
  return (data as { media: MomentMedia }).media;
}

export async function deleteMomentMedia(mediaId: string): Promise<void> {
  await request(`/api/moments/media/${encodeURIComponent(mediaId)}`, {
    method: "DELETE",
  });
}

/** 抓取链接卡片预览（服务端会做 SSRF 防护和大小/超时限制）。 */
export async function fetchLinkPreview(url: string): Promise<LinkPreview> {
  const data = await request<{ preview: LinkPreview }>(
    "/api/moments/link-preview",
    {
      method: "POST",
      body: JSON.stringify({ url }),
    },
  );
  return data.preview;
}

/** 把浏览器定位到的坐标交给服务端反查地点名。 */
export async function reverseGeocode(
  latitude: number,
  longitude: number,
): Promise<GeoPlace> {
  const params = new URLSearchParams({
    lat: String(latitude),
    lng: String(longitude),
  });
  const data = await request<{ place: GeoPlace }>(
    `/api/geo/reverse?${params.toString()}`,
  );
  return data.place;
}

export async function fetchMomentSettings(): Promise<MomentSettings> {
  const data = await request<{ settings: MomentSettings }>(
    "/api/moments/settings",
  );
  return data.settings;
}

export async function updateMomentSettings(
  patch: {
    visibility?: MomentHistoryVisibility;
    feedScope?: MomentFeedScope;
  },
): Promise<MomentSettings> {
  const data = await request<{ settings: MomentSettings }>(
    "/api/moments/settings",
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
  return data.settings;
}

export async function fetchMomentGroups(): Promise<MomentGroup[]> {
  const data = await request<{ groups: MomentGroup[] }>("/api/moments/groups");
  return data.groups;
}

export async function createMomentGroup(
  name: string,
  memberIds: string[],
): Promise<MomentGroup> {
  const data = await request<{ group: MomentGroup }>("/api/moments/groups", {
    method: "POST",
    body: JSON.stringify({ name, memberIds }),
  });
  return data.group;
}

export async function updateMomentGroup(
  groupId: string,
  name: string,
  memberIds: string[],
): Promise<MomentGroup> {
  const data = await request<{ group: MomentGroup }>(
    `/api/moments/groups/${encodeURIComponent(groupId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name, memberIds }),
    },
  );
  return data.group;
}

export async function deleteMomentGroup(groupId: string): Promise<void> {
  await request(`/api/moments/groups/${encodeURIComponent(groupId)}`, {
    method: "DELETE",
  });
}

// ---------- 内容审核 / 举报处置（管理员） ----------

export async function fetchAdminStats(): Promise<AdminUserStats> {
  const data = await request<{ stats: AdminUserStats }>("/api/moderation/stats");
  return data.stats;
}

/** 管理员用户管理：按手机号/昵称找人，空查询按注册时间倒序翻页。 */
export async function fetchAdminUsers(
  query = "",
  options: { offset?: number; limit?: number } = {},
): Promise<AdminUserPage> {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.offset) params.set("offset", String(options.offset));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return request<AdminUserPage>(`/api/admin/users${suffix}`);
}

/** 管理员对某个用户点「发消息」：建好（或复用）单聊，返回会话 id。 */
export async function adminOpenChat(
  userId: string,
): Promise<{ conversationId: string; user: AdminUser }> {
  return request(`/api/admin/users/${encodeURIComponent(userId)}/chat`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/** 管理员群发官方私信：给所有未封禁用户各发一条与管理员的单聊消息。 */
export async function adminBroadcast(
  content: string,
): Promise<{ sent: number; skipped: number }> {
  return request("/api/admin/broadcast", {
    method: "POST",
    body: JSON.stringify({ content }),
  });
}

/** 管理员只读的群聊列表。 */
export async function fetchAdminGroups(): Promise<AdminGroup[]> {
  const data = await request<{ groups: AdminGroup[] }>("/api/admin/groups");
  return data.groups;
}

/** 审核中心 → 节日：列出所有节日与当前生效参数。 */
export async function fetchAdminFestivals(): Promise<AdminFestivalRow[]> {
  const data = await request<{ festivals: AdminFestivalRow[] }>("/api/admin/festivals");
  return data.festivals;
}

/** 保存某个节日的参数；返回更新后的全量列表。 */
export async function saveAdminFestival(
  festivalId: string,
  tuning: { reward: number; days: number; taskGoal: number; taskBonus: number },
): Promise<AdminFestivalRow[]> {
  const data = await request<{ festivals: AdminFestivalRow[] }>(
    `/api/admin/festivals/${encodeURIComponent(festivalId)}`,
    { method: "PUT", body: JSON.stringify(tuning) },
  );
  return data.festivals;
}

/** 恢复某个节日的默认参数。 */
export async function resetAdminFestival(
  festivalId: string,
): Promise<AdminFestivalRow[]> {
  const data = await request<{ festivals: AdminFestivalRow[] }>(
    `/api/admin/festivals/${encodeURIComponent(festivalId)}`,
    { method: "DELETE" },
  );
  return data.festivals;
}

/** 管理员加入群聊：幂等，已经在群里也返回同一个 conversationId。 */
export async function adminJoinGroup(
  groupId: string,
): Promise<{ conversationId: string; alreadyMember: boolean }> {
  return request(`/api/admin/groups/${encodeURIComponent(groupId)}/join`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/** 管理员只读查看某个群的消息（seq 游标向前翻）。 */
export async function fetchAdminGroupMessages(
  groupId: string,
  options: { before?: number; limit?: number } = {},
): Promise<AdminGroupPage> {
  const params = new URLSearchParams();
  if (options.before) params.set("before", String(options.before));
  if (options.limit) params.set("limit", String(options.limit));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return request<AdminGroupPage>(
    `/api/admin/groups/${encodeURIComponent(groupId)}/messages${suffix}`,
  );
}

export async function adminResetUserPassword(
  userId: string,
  password?: string,
): Promise<AdminPasswordReset> {
  return request(`/api/admin/users/${encodeURIComponent(userId)}/reset-password`, {
    method: "POST",
    body: JSON.stringify(password ? { password } : {}),
  });
}

/**
 * 管理员给普通用户生成一次性恢复码。
 * 旧码会作废；明文只在响应里出现这一次，之后无法再查看。
 */
export async function adminIssueRecoveryCode(
  userId: string,
): Promise<AdminRecoveryCode> {
  return request(
    `/api/admin/users/${encodeURIComponent(userId)}/recovery-code`,
    {
      method: "POST",
      body: JSON.stringify({}),
    },
  );
}

/** 禁言 / 解除禁言：minutes 不传 = 永久。 */
export async function adminSetUserMuted(
  userId: string,
  muted: boolean,
  options: { minutes?: number; reason?: string } = {},
): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/mute`,
    {
      method: "POST",
      body: JSON.stringify({ muted, ...options }),
    },
  );
  return data.user;
}

export async function adminUpdateUserProfile(
  userId: string,
  name: string,
  bio: string,
): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/profile`,
    {
      method: "PATCH",
      body: JSON.stringify({ name, bio }),
    },
  );
  return data.user;
}

/** 封禁 / 解封：minutes 不传 = 永久，传了按分钟数自动解封。 */
export async function adminSetUserDisabled(
  userId: string,
  disabled: boolean,
  options: { minutes?: number; reason?: string } = {},
): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/status`,
    {
      method: "POST",
      body: JSON.stringify({ disabled, ...options }),
    },
  );
  return data.user;
}

/** 账号身份：null = 恢复自动识别，true = 测试员，false = 真人。 */
export async function adminSetUserTester(
  userId: string,
  tester: boolean | null,
): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/tester`,
    {
      method: "POST",
      body: JSON.stringify({ tester }),
    },
  );
  return data.user;
}

export async function adminUnbindCouple(userId: string): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/unbind-couple`,
    { method: "POST", body: "{}" },
  );
  return data.user;
}

export async function adminClearUserMood(userId: string): Promise<AdminUser> {
  const data = await request<{ user: AdminUser }>(
    `/api/admin/users/${encodeURIComponent(userId)}/clear-mood`,
    { method: "POST", body: "{}" },
  );
  return data.user;
}

export async function fetchModerationQueue(): Promise<ModerationQueue> {
  const data = await request<{ queue: ModerationQueue }>(
    "/api/moderation/queue",
  );
  return data.queue;
}

export async function approveMoment(momentId: string): Promise<Moment> {
  const data = await request<{ moment: Moment }>(
    `/api/moderation/moments/${encodeURIComponent(momentId)}/approve`,
    { method: "POST" },
  );
  return data.moment;
}

export async function rejectMoment(
  momentId: string,
  reason: string,
): Promise<Moment> {
  const data = await request<{ moment: Moment }>(
    `/api/moderation/moments/${encodeURIComponent(momentId)}/reject`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
  return data.moment;
}

export async function resolveModerationReport(
  reportId: string,
  action: "remove" | "ignore",
): Promise<ModerationReport> {
  const data = await request<{ report: ModerationReport }>(
    `/api/moderation/reports/${encodeURIComponent(reportId)}/resolve`,
    { method: "POST", body: JSON.stringify({ action }) },
  );
  return data.report;
}

export async function updateReviewRequired(
  reviewRequired: boolean,
): Promise<boolean> {
  const data = await request<{ reviewRequired: boolean }>(
    "/api/moderation/settings",
    { method: "PATCH", body: JSON.stringify({ reviewRequired }) },
  );
  return data.reviewRequired;
}

/** 举报动态 / 评论 / 用户。 */
export async function reportContent(
  targetType: ReportTargetType,
  targetId: string,
  reason: string,
): Promise<void> {
  await request("/api/reports", {
    method: "POST",
    body: JSON.stringify({ targetType, targetId, reason }),
  });
}

export async function fetchMomentAsset(url: string): Promise<Blob> {
  if (!url.startsWith("/api/moments/media/")) {
    throw new ApiError(400, "只支持朋友圈媒体地址");
  }
  const token = getToken();
  const response = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "媒体加载失败",
    );
  }
  return response.blob();
}

export async function fetchMomentMediaBlob(mediaId: string): Promise<Blob> {
  const token = getToken();
  const response = await fetch(
    `/api/moments/media/${encodeURIComponent(mediaId)}/file`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      (data as { error?: string }).error ?? "图片加载失败",
    );
  }
  return response.blob();
}

// ---------- 小程序 ----------

export async function fetchMiniGameOverview(): Promise<MiniGameOverview> {
  const data = await request<{ overview: MiniGameOverview }>(
    "/api/miniapps/overview",
  );
  return data.overview;
}

export async function submitMiniGameRecord(
  input: MiniGameRecordInput,
): Promise<MiniGameRecordResult> {
  return request<MiniGameRecordResult>("/api/miniapps/records", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export type MiniGameRecordResult = {
  record: MiniGameRecord;
  stats: MiniGameStat[];
  /** 服务端判定要不要弹评价邀请；不弹为 null。 */
  reviewPrompt: MiniGameReviewPrompt | null;
};

// ---------- 系统消息（成就 / 商店提醒） ----------

export async function fetchSystemMessages(limit = 50): Promise<SystemMessagesPage> {
  return request<SystemMessagesPage>(
    `/api/system-messages?limit=${encodeURIComponent(String(limit))}`,
  );
}

export async function markAllSystemMessagesRead(): Promise<{ marked: number; unread: number }> {
  return request<{ marked: number; unread: number }>(
    "/api/system-messages/read-all",
    { method: "POST" },
  );
}

/** 某款游戏的口碑总览：聚合 + 评价列表 + 我写的那条。 */
export async function fetchMiniGameReviewOverview(
  gameId: MiniGameId,
): Promise<MiniGameReviewOverview> {
  const data = await request<{ review: MiniGameReviewOverview }>(
    `/api/miniapps/reviews?gameId=${encodeURIComponent(gameId)}`,
  );
  return data.review;
}

/** 写 / 更新我的一款游戏评价；成功返回最新聚合与推荐流。 */
export async function submitMiniGameReview(
  gameId: MiniGameId,
  stars: number,
  comment: string,
): Promise<{
  review: MiniGameReview;
  summary: MiniGameRatingSummary;
  recommendations: MiniGameRecommendations;
}> {
  return request("/api/miniapps/reviews", {
    method: "POST",
    body: JSON.stringify({ gameId, stars, comment }),
  });
}

/** 「大家在推荐」流：全站玩家的高星评价，不按好友过滤。 */
export async function fetchMiniGameRecommendations(
  limit = 8,
): Promise<MiniGameRecommendations> {
  const data = await request<{ recommendations: MiniGameRecommendations }>(
    `/api/miniapps/recommendations?limit=${encodeURIComponent(String(limit))}`,
  );
  return data.recommendations;
}

/** 领取新游试玩任务奖励；服务端校验局数 / 新游窗口 / 是否已领。 */
export async function claimMiniGameTrialReward(
  gameId: MiniGameId,
  taskId: MiniGameTrialTaskId,
): Promise<MiniGameTrialClaimResult> {
  return request<MiniGameTrialClaimResult>("/api/miniapps/trial/claim", {
    method: "POST",
    body: JSON.stringify({ gameId, taskId }),
  });
}

export async function fetchMiniGameLeaderboard(
  gameId: MiniGameId,
  variant?: string,
  limit = 20,
  scope: MiniGameLeaderboardScope = "all",
): Promise<MiniGameLeaderboard> {
  const params = new URLSearchParams({
    gameId,
    limit: String(limit),
    scope,
  });
  if (variant) params.set("variant", variant);
  const data = await request<{ leaderboard: MiniGameLeaderboard }>(
    `/api/miniapps/leaderboard?${params.toString()}`,
  );
  return data.leaderboard;
}

export async function fetchMiniGameSocial(): Promise<MiniGameSocial> {
  const data = await request<{ social: MiniGameSocial }>(
    "/api/miniapps/social",
  );
  return data.social;
}

export async function fetchMiniGameLobby(): Promise<MiniGameLobbySnapshot> {
  return request<MiniGameLobbySnapshot>("/api/miniapps/lobby");
}

// ---------- 金币（泡泡币） ----------
// 契约见 COIN_SPEC.md §6 / shared/coins.ts。金币发放失败绝不影响主流程，
// 所以调用方一律自行 catch：加载失败静默降级，操作失败只弹轻提示。

/** 金币总览：余额、签到状态、今日任务进度、游戏商店。首次调用会懒创建账户并发放新手礼。 */
export async function getCoinSummary(): Promise<CoinSummary> {
  return request<CoinSummary>("/api/coins/summary");
}

/** 每日签到。已签到再调服务端返回 409（带「明天再来」文案）。 */
export async function checkInCoins(): Promise<CoinCheckinResult> {
  return request<CoinCheckinResult>("/api/coins/check-in", {
    method: "POST",
    body: "{}",
  });
}

/** 领节日福利（task=false）或节日任务奖励（task=true）。 */
export async function claimFestival(
  task = false,
): Promise<{ awarded: boolean; amount: number; summary: CoinSummary }> {
  return request("/api/coins/festival-claim", {
    method: "POST",
    body: JSON.stringify({ task }),
  });
}

/**
 * 在线心跳：页面可见时首屏一次、之后每 5 分钟一次。
 * 服务端按最小间隔 / 每日上限决定发不发币，客户端不需要自己算。
 */
export async function sendCoinHeartbeat(): Promise<CoinHeartbeatResult> {
  return request<CoinHeartbeatResult>("/api/coins/heartbeat", {
    method: "POST",
    body: "{}",
  });
}

/**
 * 「泡泡 AI 助手」使用时长上报：在 AI 助手会话里可见时每 30 秒一次。
 * resume=true 表示「刚进入会话 / 页面刚变可见」，服务端只重置基线，不把离开时间算进使用时长。
 */
export async function reportAiAssistantUsage(
  conversationId: string,
  resume = false,
): Promise<CoinAiAssistantUsageResult> {
  return request<CoinAiAssistantUsageResult>("/api/coins/ai-assistant-usage", {
    method: "POST",
    body: JSON.stringify({ conversationId, resume }),
  });
}

/**
 * 「在小程序里玩小游戏」使用时长上报：小游戏页可见时每 30 秒一次。
 * resume=true 表示「刚进游戏 / 页面刚变可见」，服务端只重置基线，不把离开的时间算进游戏时长。
 */
export async function reportMiniGameUsage(
  gameId: string,
  resume = false,
): Promise<CoinMiniGameUsageResult> {
  return request<CoinMiniGameUsageResult>("/api/coins/minigame-usage", {
    method: "POST",
    body: JSON.stringify({ gameId, resume }),
  });
}

/** 上报客户端白名单事件（目前只有 theme_switch）。未知事件服务端返回 400。 */
export async function reportCoinEvent(
  event: CoinClientEventId,
): Promise<CoinClientEventResult> {
  return request<CoinClientEventResult>("/api/coins/events", {
    method: "POST",
    body: JSON.stringify({ event }),
  });
}

/** 保存自定义币名 / 形象名；空字符串 = 恢复默认。长度 / 审核失败返回 400 / 422。 */
export async function updateCoinConfig(input: {
  coinName?: string;
  avatarName?: string;
}): Promise<CoinConfigResult> {
  return request<CoinConfigResult>("/api/coins/config", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** 金币明细分页：limit 1–50（默认 20），before 传上一页返回的游标。 */
export async function listCoinTransactions(
  options: { limit?: number; before?: number } = {},
): Promise<CoinTransactionsPage> {
  const params = new URLSearchParams();
  if (options.limit) params.set("limit", String(options.limit));
  if (options.before) params.set("before", String(options.before));
  const query = params.toString();
  return request<CoinTransactionsPage>(
    `/api/coins/transactions${query ? `?${query}` : ""}`,
  );
}

/** 解锁付费小游戏（一次性买断）。余额不足 402、已解锁 409、无需购买 400。 */
export async function unlockMiniGame(gameId: MiniGameId): Promise<CoinUnlockResult> {
  return request<CoinUnlockResult>(
    `/api/miniapps/${encodeURIComponent(gameId)}/unlock`,
    { method: "POST", body: "{}" },
  );
}

// ---------- 泡泡衣橱（AI_PET_SPEC.md §二十一） ----------
// 装扮目录 / 价格由服务端和 shared/petCosmetics.ts 权威决定；客户端只提交 itemId 与 look。

/** GET /api/pet/cosmetics 的响应：目录 + 拥有 + 穿戴 + 我的设计 + 金币总览。 */
export type PetCosmeticsResponse = PetCosmeticsSnapshot & {
  /** 免费目录商品是否全部拥有（免费装扮按契约默认全部拥有）。 */
  allFreeOwned: boolean;
  summary: CoinSummary;
};

/** POST /api/pet/cosmetics/unlock 的响应。 */
export type PetCosmeticUnlockResponse = {
  itemId: string;
  price: number;
  balance: number;
  /** 解锁后的完整拥有列表（免费 ∪ 已解锁）。 */
  owned: string[];
  look: PetLook;
  customDesigns: PetCustomDesign[];
  summary: CoinSummary;
};

/** 拉取衣橱状态；首次调用会顺带懒创建金币账户并发新手礼。 */
export async function getPetCosmetics(): Promise<PetCosmeticsResponse> {
  return request<PetCosmeticsResponse>("/api/pet/cosmetics");
}

/** 用泡泡币解锁一件付费装扮。404/400/409/402 由服务端判定并带中文提示。 */
export async function unlockPetCosmetic(
  itemId: string,
): Promise<PetCosmeticUnlockResponse> {
  return request<PetCosmeticUnlockResponse>("/api/pet/cosmetics/unlock", {
    method: "POST",
    body: JSON.stringify({ itemId }),
  });
}

/** 保存当前穿戴与「我的设计」（服务端 normalize + 所有权校验，未拥有 403）。 */
export async function savePetLook(
  look: PetLook,
  customDesigns: PetCustomDesign[],
): Promise<{ look: PetLook; customDesigns: PetCustomDesign[] }> {
  return request<{ look: PetLook; customDesigns: PetCustomDesign[] }>(
    "/api/pet/cosmetics/look",
    {
      method: "PUT",
      body: JSON.stringify({ look, customDesigns }),
    },
  );
}

// ---------- 好友礼物与亲密度 ----------
// 契约见 dsh-scratchpad/gift-intimacy-contract.md §3.4 / shared/gifts.ts。
// 价格 / 亲密度 / 每日上限都由服务端权威判定，客户端只负责展示与提交。

/** 礼物总览：我的余额 + 全部好友亲密度 + 最近礼物（打开礼物弹窗时拉）。 */
export async function fetchGiftSummary(): Promise<GiftSummary> {
  return request<GiftSummary>("/api/gifts/summary");
}

/** 和某个好友的亲密度 + 最近 10 件礼物（双向合并）。非好友 / 不存在 → 400。 */
export async function fetchGiftFriend(userId: string): Promise<GiftFriendDetail> {
  return request<GiftFriendDetail>(
    `/api/gifts/friends/${encodeURIComponent(userId)}`,
  );
}

/** 送礼：服务端一个事务里扣币 + 写礼物记录 + 加亲密度 + 写礼物消息，成功 201。 */
// 礼物成就 / 头像徽章（2026-11-30）：只读统计，不改金币与亲密度。
export async function fetchGiftAchievements(): Promise<GiftUserStats> {
  return request<GiftUserStats>("/api/gifts/achievements");
}

export async function fetchGiftBadges(
  userIds: string[],
): Promise<Record<string, GiftBadge>> {
  if (userIds.length === 0) return {};
  return request<Record<string, GiftBadge>>(
    `/api/gifts/badges?ids=${encodeURIComponent(userIds.slice(0, 80).join(","))}`,
  );
}

export async function sendGift(input: GiftSendInput): Promise<GiftSendResponse> {
  return request<GiftSendResponse>("/api/gifts/send", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// ---------- 审核员送币（系统发放，不扣审核员自己的余额） ----------
// 契约见 COIN_GIFT_SPEC.md / shared/coins.ts。只有 is_admin = 1 的审核员能调用，
// 服务端 requireAdmin 会再校验一次；送币前端只负责填表，金额 / 备注规则以 shared 为准。

/** 审核员给任意成员送币：金额由审核员自己输入，系统发放、不扣自己的余额。 */
export async function adminGiftCoins(input: {
  toUserId: string;
  amount: number;
  note?: string;
}): Promise<CoinGiftResult> {
  return request<CoinGiftResult>("/api/admin/coins/gifts", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** 审核中心「最近送出」：按时间倒序，before 传上一页返回的游标。 */
export async function fetchAdminCoinGifts(
  options: { limit?: number; before?: number } = {},
): Promise<CoinGiftHistory> {
  const params = new URLSearchParams();
  if (options.limit) params.set("limit", String(options.limit));
  if (options.before) params.set("before", String(options.before));
  const query = params.toString();
  return request<CoinGiftHistory>(
    `/api/admin/coins/gifts${query ? `?${query}` : ""}`,
  );
}

/** 送币面板看对方当前余额：不会为了看余额提前发新手礼，用户不存在时 404。 */
export async function fetchAdminUserCoins(
  userId: string,
): Promise<AdminUserCoinInfo> {
  return request<AdminUserCoinInfo>(
    `/api/admin/users/${encodeURIComponent(userId)}/coins`,
  );
}

// ---------- 审核中心 · 亲密度（恢复 / 增加任意两个人的亲密度） ----------
// 契约见 ADMIN_INTIMACY_SPEC.md / shared/gifts.ts。只有 is_admin = 1 的审核员能调用，
// 服务端 requireAdmin 会再校验一次；不产生礼物、不扣币、不写聊天消息。

/** 看任意两个人的当前亲密度（不要求是好友）：两人都必须是真实用户。 */
export async function fetchAdminIntimacyPair(
  userAId: string,
  userBId: string,
): Promise<AdminIntimacyPair> {
  const params = new URLSearchParams({ userA: userAId, userB: userBId });
  const data = await request<{ pair: AdminIntimacyPair }>(
    `/api/admin/intimacy/pair?${params.toString()}`,
  );
  return data.pair;
}

/** 给任意两个人增加 / 恢复亲密度：成功 201，返回调整后的快照与本次审计记录。 */
export async function adminAdjustIntimacy(
  input: AdminIntimacyAdjustInput,
): Promise<AdminIntimacyAdjustResult> {
  return request<AdminIntimacyAdjustResult>("/api/admin/intimacy", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** 审核中心「最近调整」：按时间倒序，before 传上一页返回的游标。 */
export async function fetchAdminIntimacyAdjustments(
  options: { limit?: number; before?: number } = {},
): Promise<AdminIntimacyHistory> {
  const params = new URLSearchParams();
  if (options.limit) params.set("limit", String(options.limit));
  if (options.before) params.set("before", String(options.before));
  const query = params.toString();
  return request<AdminIntimacyHistory>(
    `/api/admin/intimacy/adjustments${query ? `?${query}` : ""}`,
  );
}

// ---------- 恋爱空间（情侣专属） ----------
// 契约见 shared/love.ts：页面聚合只走 GET /api/love/space，四个 tab 的写操作各自
// 一个接口。没有情侣关系时 space 返回 available=false（200，不是错误），
// 其它接口返回 409 + LOVE_SPACE_REQUIRED_ERROR；报表 / 默契 / 打卡的返回体都带
// 一层命名 key，这里统一拆掉，组件只拿内层结构。

/** 页面聚合：关系摘要 + 报告预览 + 默契测试摘要 + 打卡摘要。 */
export async function fetchLoveSpace(): Promise<LoveSpaceState> {
  const data = await request<{ space: LoveSpaceState }>("/api/love/space");
  return data.space;
}

/** 完整恋爱报告（服务端每次现算）：range = all / 30d。 */
export async function fetchLoveReport(
  range: LoveReportRange = "all",
): Promise<LoveReport> {
  const data = await request<{ report: LoveReport }>(
    `/api/love/report?range=${range === "30d" ? "30d" : "all"}`,
  );
  return data.report;
}

/** 开始一轮默契测试；已有未完成一轮时服务端 409（LOVE_QUIZ_OPEN_ERROR）。 */
export async function startLoveQuiz(): Promise<LoveQuizSummary> {
  const data = await request<{ quiz: LoveQuizSummary }>("/api/love/quiz", {
    method: "POST",
    body: JSON.stringify({}),
  });
  return data.quiz;
}

/** 提交本轮答案：一次交完、不可改；双方都交后返回 status=done 的最新一轮。 */
export async function submitLoveQuizAnswers(
  roundId: string,
  answers: LoveQuizAnswer[],
): Promise<LoveQuizSummary> {
  const data = await request<{ quiz: LoveQuizSummary }>(
    `/api/love/quiz/${encodeURIComponent(roundId)}/answers`,
    {
      method: "POST",
      body: JSON.stringify({ answers }),
    },
  );
  return data.quiz;
}

/** 今天打卡（upsert：当天已打卡就是更新，不新增记录）。 */
export async function saveLoveCheckin(input: {
  moodId: string;
  note?: string;
  city?: string;
}): Promise<LoveCheckinSummary> {
  const data = await request<{ checkin: LoveCheckinSummary }>(
    "/api/love/checkin",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data.checkin;
}
