/**
 * 消息通用规则（前后端共用）：字数上限 + 撤回规则。
 *
 * 字数上限：单条文字消息最多 5000 字，输入框提前截断并显示计数，
 * 服务端做最终校验，两边共用同一个常量，改一个数就同时生效。
 *
 * 撤回规则：自己发出的普通消息，在发送后 5 分钟内可以撤回；
 * 撤回后原消息内容被清空，聊天框里保留一条「撤回一条消息」的痕迹。
 * 通话记录（call）和系统提示（system）不能撤回。
 */

/** 单条文字消息最多多少字（按 Unicode 码点计数，一个汉字、一个 emoji 都算 1 个字）。 */
export const MESSAGE_TEXT_MAX = 5000;

/** 输入框剩余不到这么多字时，开始显示「4500/5000」这样的计数。 */
export const MESSAGE_TEXT_COUNTER_FROM = MESSAGE_TEXT_MAX - 500;

/** 按码点数字数：`"👍".length` 是 2，这里返回 1。 */
export function countMessageChars(text: string): number {
  return Array.from(text).length;
}

/** 截断到上限；按码点切，不会把 emoji 的代理对切成半个字符。 */
export function truncateMessageText(
  text: string,
  max = MESSAGE_TEXT_MAX,
): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

/** 发送后 5 分钟内可以撤回。 */
export const MESSAGE_RECALL_WINDOW_MS = 5 * 60 * 1000;

/** 撤回后聊天框、会话列表和通知摘要统一展示的文案。 */
export const RECALLED_MESSAGE_TEXT = "撤回一条消息";

/** 可以被撤回的消息类型。 */
const RECALLABLE_TYPES = new Set([
  "text",
  "image",
  "voice",
  "file",
  "sticker",
]);

export type RecallableMessage = {
  type: string;
  senderId: string;
  createdAt: number;
  recalledAt?: number;
};

export function isRecallableMessageType(type: string): boolean {
  return RECALLABLE_TYPES.has(type);
}

/** 撤回截止时间（毫秒时间戳）。 */
export function messageRecallDeadline(createdAt: number): number {
  return createdAt + MESSAGE_RECALL_WINDOW_MS;
}

/** 剩余可撤回时间；已经过期或不可撤回时返回 0。 */
export function messageRecallRemainingMs(
  message: RecallableMessage,
  userId: string,
  now = Date.now(),
): number {
  if (!canRecallMessage(message, userId, now)) return 0;
  return Math.max(0, messageRecallDeadline(message.createdAt) - now);
}

/**
 * 判断某条消息此刻能否被 userId 撤回。
 * 客户端用它决定是否展示撤回入口，服务端用它做最终校验（以服务端时间为准）。
 */
export function canRecallMessage(
  message: RecallableMessage,
  userId: string,
  now = Date.now(),
): boolean {
  if (!message || message.senderId !== userId) return false;
  if (message.recalledAt) return false;
  if (!isRecallableMessageType(message.type)) return false;
  // 允许极小的时钟偏差；超过 5 分钟一律拒绝。
  return now - message.createdAt <= MESSAGE_RECALL_WINDOW_MS;
}

/* ────────────────────────── 消息编辑 ────────────────────────── */

/**
 * 编辑窗口：发送后 15 分钟内可以改正文（对齐 iMessage 的编辑时限）。
 * 比撤回窗口长，但仍然有时限——不然「对方已经看过的消息被悄悄改掉」
 * 会变成一种隐形的聊天记录篡改。
 */
export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

/** 只有自己发的文字/表情文字消息能编辑；图片、语音、文件改不了。 */
const EDITABLE_TYPES = new Set(["text"]);

export type EditableMessage = {
  type: string;
  senderId: string;
  createdAt: number;
  recalledAt?: number;
};

export function isEditableMessageType(type: string): boolean {
  return EDITABLE_TYPES.has(type);
}

/** 判断某条消息此刻能否被 userId 编辑；客户端决定是否显示入口，服务端做最终校验。 */
export function canEditMessage(
  message: EditableMessage,
  userId: string,
  now = Date.now(),
): boolean {
  if (!message || message.senderId !== userId) return false;
  if (message.recalledAt) return false;
  if (!isEditableMessageType(message.type)) return false;
  return now - message.createdAt <= MESSAGE_EDIT_WINDOW_MS;
}

/* ────────────────────────── 表情回应 ────────────────────────── */

/** 一条消息上一共允许聚合多少种不同的 emoji（防止刷屏把气泡撑爆）。 */
export const REACTION_KINDS_MAX = 12;

/** 同一条消息每个 emoji 最多记录多少个点名用户（超出只保留计数）。 */
export const REACTION_NAMES_MAX = 50;

/** 一次操作里 emoji 字符串的长度上限（复杂 emoji 组合会超过 4 个码元）。 */
export const REACTION_EMOJI_LENGTH_MAX = 16;

/**
 * 归一化用户点的 emoji：去掉变体选择符和零宽连接符以外的东西，
 * 只保留第一个「图形簇」。服务端用它做最终校验，客户端用它做本地去重。
 */
export function normalizeReactionEmoji(input: string): string {
  const trimmed = String(input ?? "")
    .replace(/[\u200B-\u200D\uFE0E\uFE0F]/g, "")
    .trim();
  if (!trimmed) return "";
  // 按码点切，取第一个簇；一个簇通常 1~2 个码点（旗帜、肤色、家庭组合除外）。
  const chars = Array.from(trimmed);
  const head = chars.slice(0, 2).join("");
  return head.slice(0, REACTION_EMOJI_LENGTH_MAX);
}

/** 快捷回应条里默认提供的 6 个常用表情。 */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🎉"];

/* ─────────────────────── 多选 / 转发 / 收藏 ─────────────────────── */

/** 一次批量操作（转发、收藏、删除）最多处理多少条消息。 */
export const MESSAGE_BATCH_MAX = 50;

/** 一次转发的目标会话上限。 */
export const MESSAGE_FORWARD_TARGETS_MAX = 10;

/** 收藏备注/标签的长度上限。 */
export const FAVORITE_NOTE_MAX = 200;

/** 哪些类型可以被转发（系统提示、通话记录、投票不转发）。 */
const FORWARDABLE_TYPES = new Set([
  "text",
  "image",
  "voice",
  "file",
  "sticker",
]);

export function isForwardableMessageType(type: string): boolean {
  return FORWARDABLE_TYPES.has(type);
}

/* ────────────────────────── 定时发送 ────────────────────────── */

/** 定时发送最少要往后推多久（防止「定时」变成误触的立即发送）。 */
export const SCHEDULE_MIN_AHEAD_MS = 60 * 1000;

/** 定时发送最多能排到多久之后。 */
export const SCHEDULE_MAX_AHEAD_MS = 30 * 24 * 60 * 60 * 1000;

/** 一个会话里同时最多挂多少条待发送消息。 */
export const SCHEDULE_PENDING_MAX = 20;

/** 服务端轮询间隔：多久检查一次到点的定时消息。 */
export const SCHEDULE_TICK_MS = 15 * 1000;

