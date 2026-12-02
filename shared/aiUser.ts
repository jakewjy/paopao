/**
 * 「泡泡 AI 助手」——AI 作为泡泡里的一个用户的前后端共用契约。
 *
 * 需求原话：「把 AI 作为一个用户，让他可以回复用户的信息、查询信息等东西，
 * 但是要对于普通用户有限制。」
 *
 * 这里只放**前后端都要用**的常量和类型：账号身份、命令清单、额度契约。
 * 具体查询实现 / 提示词 / 额度扣减在 server/src/ai/userEngine.ts，
 * 界面在 app/src/components/ 下的 AI 助手组件里。设计见 AI_USER_ASSISTANT_SPEC.md。
 */

/** AI 账号在 users 表里的固定 id（服务端启动时补齐，不随重启变化）。 */
export const AI_ASSISTANT_USER_ID = "u_ai_assistant";
/**
 * AI 账号的 phone。故意不是手机号格式（`^1[3-9]\d{9}$`）：
 * 按手机号搜索 / 注册 / 找回密码的入口都进不来，但它仍然是唯一的用户行。
 */
export const AI_ASSISTANT_PHONE = "ai-assistant";
export const AI_ASSISTANT_NAME = "泡泡 AI 助手";
export const AI_ASSISTANT_AVATAR_COLOR = "#6C5CE7";
export const AI_ASSISTANT_BIO =
  "泡泡里的 AI 小助手：可以陪你聊天，也能帮你查自己的未读、提醒、联系人、心情和聊天记录。每天有使用额度。";

/** 普通用户每天最多让 AI 回多少条（服务端可被环境变量覆盖）。 */
export const AI_USER_DEFAULT_CHAT_DAILY = 30;
/** 普通用户每天最多查多少条信息（查询同时也要占一条聊天额度）。 */
export const AI_USER_DEFAULT_QUERY_DAILY = 10;
/** 接入了自己 API（BYOK）的用户额度翻倍：费用本来就是他自己的。 */
export const AI_USER_BYOK_MULTIPLIER = 2;
/** AI 助手单条输入上限：比普通聊天（5000）短，避免拿它当免费长文接口。 */
export const AI_USER_MAX_INPUT_CHARS = 500;
/** 每个用户每分钟最多发多少条（超过的丢弃，不回复）。 */
export const AI_USER_RATE_PER_MINUTE = 12;
/** 同一用户相邻两条 AI 回复至少间隔多久（毫秒）。 */
export const AI_USER_MIN_GAP_MS = 1200;

/** 一条额度的使用情况；limit / remaining 为 null 表示不限量（管理员）。 */
export type AiUserQuotaBucket = {
  used: number;
  limit: number | null;
  remaining: number | null;
  unlimited: boolean;
};

export type AiUserQuota = {
  chat: AiUserQuotaBucket;
  query: AiUserQuotaBucket;
  /** 额度重置时间：下一个服务器本地 0 点的时间戳。 */
  resetAt: number;
};

/**
 * `GET /api/ai/user/status` 的返回，同时挂在 bootstrap 的 `aiUser` 上。
 * available=false 时前端整个 AI 助手入口都不出现（和现有 AI 入口同一套降级）。
 */
/** 本地小模型（用户在自己电脑上跑的 Ollama / LM Studio 等）的启用状态。 */
export type AiUserLocalModel = {
  /** 服务端只存「是否启用」+ 模型名；接口地址和 Key 永远只留在用户浏览器里。 */
  enabled: boolean;
  model: string | null;
};

export type AiUserStatus = {
  available: boolean;
  userId: string;
  name: string;
  avatarColor: string;
  bio: string;
  /** AI 会话 id；available=false 时是 null。 */
  conversationId: string | null;
  quota: AiUserQuota;
  /** 是不是在用用户自己的 API Key（额度翻倍）。 */
  byok: boolean;
  /** 管理员不限量。 */
  isAdmin: boolean;
  /** 本地小模型启用状态（浏览器直连，服务端不保存地址 / Key）。 */
  local?: AiUserLocalModel;
};

/** 浏览器 localStorage 里存本地小模型配置的键（只存在用户设备上）。 */
export const AI_USER_LOCAL_STORAGE_KEY = "paopao-local-model";


/** AI 能查的东西（只读、只看得到自己的数据）。 */
export type AiUserCommandId =
  | "help"
  | "unread"
  | "reminders"
  | "contacts"
  | "groups"
  | "mood"
  | "announcements"
  | "profile"
  | "recent"
  | "search"
  | "nearby"
  | "online"
  | "time";

export type AiUserCommand = {
  id: AiUserCommandId;
  label: string;
  /** 命令示例：点一下填进输入框；服务端认同样的命令和自然语言说法。 */
  example: string;
  hint: string;
  /** 需要用户补参数（目前只有搜索）。 */
  needsArg?: boolean;
};

/**
 * 界面上的命令 chip 清单。顺序即展示顺序：
 * 前几个是高频查询，帮助放最后。
 */
export const AI_USER_COMMANDS: AiUserCommand[] = [
  { id: "unread", label: "未读消息", example: "/未读", hint: "谁找过你、各会话几条没读" },
  { id: "reminders", label: "我的提醒", example: "/提醒", hint: "最近的提醒和倒计时" },
  { id: "recent", label: "最近消息", example: "/最近", hint: "最近 5 条聊天消息" },
  { id: "contacts", label: "联系人", example: "/联系人", hint: "你的单聊好友" },
  { id: "groups", label: "群聊", example: "/群聊", hint: "你加入的群" },
  { id: "mood", label: "我的心情", example: "/心情", hint: "今天设置的心情和配文" },
  { id: "announcements", label: "公告", example: "/公告", hint: "泡泡的新功能与公告" },
  { id: "profile", label: "我的资料", example: "/资料", hint: "昵称、签名、手机号（打码）" },
  { id: "search", label: "搜消息", example: "/搜索 关键词", hint: "在所有聊天记录里搜关键词", needsArg: true },
  { id: "nearby", label: "附近", example: "/附近", hint: "附近现在有多少人" },
  { id: "online", label: "谁在线", example: "/在线", hint: "好友里现在在线的人" },
  { id: "time", label: "时间", example: "/时间", hint: "现在几点、今天几号" },
  { id: "help", label: "帮助", example: "/帮助", hint: "看看我能做什么、还有多少额度" },
];

/** 首屏欢迎卡上的三行文案（前端直接渲染）。 */
export const AI_USER_WELCOME_LINES: string[] = [
  "嗨，我是泡泡里的 AI 小助手，可以随便跟我聊天。",
  "也可以让我帮你查：未读消息、提醒、联系人、群聊、心情、公告、聊天记录。",
  "我只看得到你自己的数据；普通用户每天有聊天和查询额度，管理员不限量。",
];

/** 表格里 phone 唯一；这里只判断 id，避免各处散写字符串。 */
export function isAiAssistantUserId(userId: string | null | undefined): boolean {
  return String(userId ?? "") === AI_ASSISTANT_USER_ID;
}

/** 额度文案：界面和查询结果共用，避免两个地方写的限制不一致。 */
export function formatAiQuotaText(quota: AiUserQuota): string {
  const chat = quota.chat.unlimited
    ? "聊天不限量"
    : `聊天 ${quota.chat.used}/${quota.chat.limit}`;
  const query = quota.query.unlimited
    ? "查询不限量"
    : `查询 ${quota.query.used}/${quota.query.limit}`;
  return `${chat} · ${query}`;
}

/** 按服务器本地时间取「今天」的键：YYYY-MM-DD，额度过 0 点自然重置。 */
export function aiUsageDayKey(now = Date.now()): string {
  const date = new Date(now);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** 下一个服务器本地 0 点的时间戳（额度重置时间）。 */
export function aiUsageResetAt(now = Date.now()): number {
  const date = new Date(now);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
    0,
    0,
    0,
    0,
  ).getTime();
}
