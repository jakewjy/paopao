/**
 * 转聊天记录（合并转发）前后端共用的数据结构与解析。
 *
 * 一条 `type: "chat_record"` 消息的 content 是 `ChatRecordContent` JSON：
 * 转发那一刻把选中的消息拍成快照（发送者名字 / 头像色 / 类型 / 正文 / 时间），
 * 图片、语音、文件在服务端复制一份媒体后把新 mediaId 写进快照。
 *
 * 为什么要快照：合并转发出去的记录是「一份聊天记录」，原消息之后被撤回、
 * 被仅自己删除、甚至发送者注销，接收方打开记录时看到的仍然是转发当时的内容。
 */

/** 一条聊天记录里最多打包多少条原始消息（与多选批量上限一致）。 */
export const CHAT_RECORD_ENTRIES_MAX = 50;

/** 聊天记录标题的最大长度（服务端自动生成，超长截断）。 */
export const CHAT_RECORD_TITLE_MAX = 60;

/** 卡片上最多展示几行「发送者：内容」预览。 */
export const CHAT_RECORD_PREVIEW_LINES = 3;

/** 快照里发送者名字的最大长度（备注名 / 群昵称可能很长）。 */
export const CHAT_RECORD_SENDER_NAME_MAX = 40;

/** 单条预览 / 摘要的最大长度。 */
export const CHAT_RECORD_SUMMARY_MAX = 80;

export type ChatRecordEntryType =
  | "text"
  | "image"
  | "voice"
  | "file"
  | "sticker";

export type ChatRecordSourceKind = "direct" | "group" | "assistant";

/** 聊天记录里的一条消息快照。 */
export type ChatRecordEntry = {
  senderId: string;
  /** 快照：转发那一刻发送者的展示名（单聊优先用转发者的备注名）。 */
  senderName: string;
  /** 快照：#RRGGBB，头像 monogram 底色（不存头像图片，避免失效链接）。 */
  senderAvatarColor: string;
  type: ChatRecordEntryType;
  /**
   * text：原文；
   * image / voice / file：media content JSON（mediaId 已复制到目标会话）；
   * sticker：sticker 消息 content JSON。
   */
  content: string;
  /** 原始消息的发送时间（毫秒）。 */
  createdAt: number;
  /** 源消息 id；只用于调试 / 排重，不保证接收方能访问。 */
  sourceMessageId?: string;
};

/** `type: "chat_record"` 消息的 content 结构。 */
export type ChatRecordContent = {
  /** 例如「林一和苏晚的聊天记录」「周末小分队的聊天记录」。 */
  title: string;
  sourceKind: ChatRecordSourceKind;
  entries: ChatRecordEntry[];
};

const ENTRY_TYPES: readonly ChatRecordEntryType[] = [
  "text",
  "image",
  "voice",
  "file",
  "sticker",
];

const SOURCE_KINDS: readonly ChatRecordSourceKind[] = [
  "direct",
  "group",
  "assistant",
];

const DEFAULT_AVATAR_COLOR = "#94A3B8";

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function isChatRecordEntryType(value: unknown): value is ChatRecordEntryType {
  return typeof value === "string" && (ENTRY_TYPES as readonly string[]).includes(value);
}

/** 一行化：折叠空白、去掉首尾空格；标题 / 名字 / 摘要都用它。 */
function oneLine(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function clampChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

/** 只接受 #RRGGBB；脏数据回退到中性灰，保证头像渲染不会炸。 */
function normalizeAvatarColor(value: unknown): string {
  const text = String(value ?? "").trim();
  return HEX_COLOR.test(text) ? text.toUpperCase() : DEFAULT_AVATAR_COLOR;
}

/** 扁平化接收 shape，不合法返回 null（调用方决定跳过还是报错）。 */
export function readChatRecordEntry(value: unknown): ChatRecordEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!isChatRecordEntryType(raw.type)) return null;
  const content = typeof raw.content === "string" ? raw.content : "";
  if (!content.trim()) return null;
  const senderId = oneLine(raw.senderId);
  if (!senderId) return null;
  const createdAt = Number(raw.createdAt);
  if (!Number.isFinite(createdAt) || createdAt <= 0) return null;
  const senderName =
    clampChars(oneLine(raw.senderName), CHAT_RECORD_SENDER_NAME_MAX) || "未知成员";
  const sourceMessageId = oneLine(raw.sourceMessageId);
  return {
    senderId,
    senderName,
    senderAvatarColor: normalizeAvatarColor(raw.senderAvatarColor),
    type: raw.type,
    content,
    createdAt: Math.round(createdAt),
    ...(sourceMessageId ? { sourceMessageId } : {}),
  };
}

/** 规范化标题：一行化 + 截断；空标题回退「聊天记录」。 */
export function normalizeChatRecordTitle(value: unknown): string {
  const title = clampChars(oneLine(value), CHAT_RECORD_TITLE_MAX);
  return title || "聊天记录";
}

/**
 * 解析一条聊天记录消息的 content。
 * 客户端渲染用：脏数据 / 老版本返回 null，界面退回「聊天记录」兜底。
 */
export function parseChatRecordContent(raw: string): ChatRecordContent | null {
  let data: any;
  try {
    data = JSON.parse(String(raw ?? ""));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const sourceKind = (SOURCE_KINDS as readonly string[]).includes(data.sourceKind)
    ? (data.sourceKind as ChatRecordSourceKind)
    : "direct";
  if (!Array.isArray(data.entries)) return null;
  const entries = data.entries
    .map((entry: unknown) => readChatRecordEntry(entry))
    .filter((entry: ChatRecordEntry | null): entry is ChatRecordEntry => Boolean(entry))
    .slice(0, CHAT_RECORD_ENTRIES_MAX);
  if (!entries.length) return null;
  return {
    title: normalizeChatRecordTitle(data.title),
    sourceKind,
    entries,
  };
}

/** 记录条数（解析失败时返回 entries 长度兜底）。 */
export function chatRecordEntryCount(content: ChatRecordContent): number {
  return content.entries.length;
}

/** 一条记录条目的一句话摘要，用于卡片预览。 */
export function chatRecordEntrySummary(entry: ChatRecordEntry): string {
  if (entry.type === "image") return "[图片]";
  if (entry.type === "voice") return "[语音]";
  if (entry.type === "sticker") return "[表情]";
  if (entry.type === "file") {
    try {
      const name = (JSON.parse(entry.content) as { name?: unknown }).name;
      const text = oneLine(name);
      return text ? `[文件] ${text}` : "[文件]";
    } catch {
      return "[文件]";
    }
  }
  return clampChars(oneLine(entry.content), CHAT_RECORD_SUMMARY_MAX);
}

/** 卡片上的预览行：`发送者：内容`，最多 max 行。 */
export function chatRecordPreviewLines(
  content: ChatRecordContent,
  max = CHAT_RECORD_PREVIEW_LINES,
): string[] {
  return content.entries
    .slice(0, Math.max(0, max))
    .map((entry) => `${entry.senderName}：${chatRecordEntrySummary(entry)}`);
}
