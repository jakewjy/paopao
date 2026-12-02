/**
 * 邀请码 / 承接码的输入与粘贴纯逻辑（app 与 node:test 共用，不碰 DOM）。
 *
 * 服务端生成的码是 6 位大写字母 + 数字，字母表去掉了容易看混的 I/O/0/1
 *（见 server/src/db.ts 的 randomCode / randomGroupCode）。但用户几乎不会只复制
 * 那 6 位：从微信里长按复制，往往连邀请语一起复制（「邀请码：GH34JK（24 小时内
 * 有效）」）。如果直接把这整段塞进 maxLength=6 的输入框，浏览器会先截掉前 6 个
 * 字符——截出来是「我在泡泡里给」这种无效前缀，绑定必然失败，用户感知就是
 * 「邀请码粘不进去」。所以码输入框要在 paste 时自己把码抠出来，而不是依赖
 * 浏览器的截断。
 */

/** 邀请码 / 承接码长度（服务端 randomCode / randomHandoverCode 都是 6 位）。 */
export const INVITE_CODE_LENGTH = 6;

/**
 * 服务端码表（和 server/src/db.ts 的 randomCode 同源，去掉 I/O/0/1）。
 * 用它来判断长文本里哪一段才像真正的码，避免把「24 小时」这类数字当成码。
 */
export const INVITE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const CODE_RUN = new RegExp(
  `[${INVITE_CODE_ALPHABET}]{${INVITE_CODE_LENGTH}}`,
  "g",
);

/**
 * 输入框里能保留的内容：大写字母 / 数字，最多 6 位。
 *
 * 只用于「非组词状态」：中文输入法组词过程中改写内容会把候选词拆坏，
 * 组件里会先用 `event.nativeEvent.isComposing` 判断，组词结束后再规范化。
 */
export function sanitizeCodeInput(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, INVITE_CODE_LENGTH);
}

/**
 * 从一段粘贴文本里抠出 6 位码；返回空串表示这段文本里没有可用的码。
 *
 * 1. 先按服务端码表找连续 6 位（码表不含 I/O/0/1，「24 小时」这类数字进不来）；
 * 2. 多段都命中时优先取「字母 + 数字都有」的那一段——纯字母段更可能是英文单词；
 * 3. 都不命中再兜底：去掉所有非字母数字后取前 6 位（用户手敲了带空格的码）。
 *
 * 纯汉字文本会返回空串，交给调用方决定是保留浏览器默认粘贴还是提示重试。
 */
export function extractCodeFromText(raw: string): string {
  return readInviteCode(raw).code;
}

/** 粘贴 / 输入一整段文本后的识别结果。 */
export type InviteCodeExtraction = {
  /** 可用的 6 位码；空串表示这段文本里没有可用的码。 */
  code: string;
  /**
   * 码是不是从一长段文本（整段邀请语 / 链接 / 带 emoji 的消息）里抠出来的。
   * 调用方据此提示「已从粘贴内容里认出邀请码」，而不是让用户以为粘错了。
   */
  fromLongText: boolean;
};

/**
 * 从任意粘贴内容里读邀请码，并说明「是不是从长文本里认出来的」。
 *
 * 手机端的粘贴行为比桌面端复杂（微信复制的是一整段话、部分输入法会绕过 paste
 * 事件直接改 value），所以判断逻辑集中在这里，输入框 / 粘贴按钮 / 输入兜底共用。
 */
export function readInviteCode(raw: string): InviteCodeExtraction {
  if (!raw) return { code: "", fromLongText: false };
  const upper = raw.toUpperCase();
  const runs = upper.match(CODE_RUN);
  if (runs && runs.length > 0) {
    const mixed = runs.find((run) => /[A-Z]/.test(run) && /[0-9]/.test(run));
    const code = mixed ?? runs[0];
    return { code, fromLongText: raw.trim().toUpperCase() !== code };
  }
  return { code: sanitizeCodeInput(raw), fromLongText: false };
}

/** 输入框里是否已经是一个完整的 6 位码（绑定按钮的可用条件）。 */
export function isCompleteInviteCode(value: string): boolean {
  return sanitizeCodeInput(value).length === INVITE_CODE_LENGTH;
}
