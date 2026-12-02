/**
 * 群投票规则（前后端共用）。
 *
 * 投票消息本身是一条 `type === 'poll'` 的普通消息，正文只存 `{ pollId }`；
 * 题目、选项、票数都在 polls / poll_votes 两表里，这样票数变化不需要
 * 重写聊天记录，也不会让消息历史膨胀。
 */

/** 投票题目最多多少字。 */
export const POLL_QUESTION_MAX = 100;

/** 单个选项最多多少字。 */
export const POLL_OPTION_MAX = 40;

/** 一个投票至少 2 个选项、最多 10 个。 */
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 10;

/** 一个会话里同时进行中的投票上限（软限制，防止刷屏）。 */
export const POLL_ACTIVE_MAX = 20;

export type PollOption = {
  id: string;
  text: string;
};

/** 某个选项的聚合结果。`voterIds` 只在实名投票且有权限时下发。 */
export type PollOptionResult = PollOption & {
  votes: number;
  /** 当前用户是否投了这个选项。 */
  mine: boolean;
  /** 投票人昵称；匿名投票恒为空数组。 */
  voters: string[];
};

export type PollState = {
  id: string;
  conversationId: string;
  creatorId: string;
  question: string;
  options: PollOptionResult[];
  multi: boolean;
  anonymous: boolean;
  closedAt?: number;
  createdAt: number;
  /** 参与人数（不是票数：多选时一人可能投多项）。 */
  voterCount: number;
  /** 总票数。 */
  totalVotes: number;
  /** 当前用户投了哪些 optionId。 */
  myOptionIds: string[];
};

/** 校验并清洗题目。 */
export function normalizePollQuestion(input: unknown): string {
  return String(input ?? "").trim().slice(0, POLL_QUESTION_MAX);
}

/**
 * 清洗选项：去空白、丢空串、去重（按文本，忽略大小写和首尾空格）。
 * 返回 null 表示数量不合法，由调用方给出具体错误。
 */
export function normalizePollOptions(input: unknown): PollOption[] | null {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const options: PollOption[] = [];
  for (const item of raw) {
    const text = String(item ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, POLL_OPTION_MAX);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({ id: `o${options.length + 1}`, text });
    if (options.length >= POLL_OPTIONS_MAX) break;
  }
  if (options.length < POLL_OPTIONS_MIN) return null;
  return options;
}

/** 投票是否还能投：已关闭就不行。 */
export function isPollOpen(poll: { closedAt?: number | null }): boolean {
  return !poll.closedAt;
}
