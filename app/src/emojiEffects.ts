/**
 * 隐藏互动特效 · 触发规则（彩蛋向，不在 UI 里提示，让用户自己发现）。
 *
 * 参考微信的「炸弹 / 屎 / 炸屎」玩法：
 * - 发 💣（或「炸弹」）→ 聊天框炸一下；
 * - 发 💩（或「屎」）→ 一坨掉下来摔开；
 * - 先发 💩 再接 💣（45 秒内同一会话）→ **炸屎**：褐色四溅 + 绿烟 + 苍蝇 + 屏幕抖动；
 * - 发 🎉/🎊（或「恭喜」）→ 彩纸爆开；发 ❤️ 系列（或「想你」）→ 爱心上浮；
 * - **话里带「爱你」→ 一整颗大爱心**（2026-12-01 用户要求：每次发送命中都要放，要有存在感）。
 *
 * 同一套规则也用于**表情包**：内置表情按 caption / emoji 匹配，自定义表情按名字匹配。
 * 收到的消息只要来源是对方（或群里别人），且当前正看着这个会话，也会播——这才是「互动」。
 *
 * 设计边界：
 * - 只在「自己发送成功 / 对方消息落到当前会话」时触发，不写库、不改消息；
 * - 同一时刻只播一个（后到的覆盖），带节流，不会刷屏；
 * - 减少动态效果时只留静态构图（不抖屏、不飞粒子）；
 * - 全部是客户端表现，服务端与消息格式零改动。
 */

export type ComicEffectKind = "bomb" | "poop" | "poop-bomb" | "hearts" | "love" | "confetti";

/** 屎→炸弹 的连击窗口：45 秒（微信没有严格窗口，这里给足时间又不会太离谱）。 */
export const POOP_BOMB_WINDOW_MS = 45_000;

const BOMB = /[💣💥]/u;
const POOP = /[💩]/u;
const CONFETTI = /[🎉🎊]/u;
const HEARTS = /[❤🧡💛💚💙💜💓💗💖💘💕]/u;
/** 「爱你」单独升级成大爱心；只要句子里出现这两个字就算（「我爱你」「爱你哟」都算）。 */
const LOVE = /爱你/;

/** 文字口令（尽量避开已有烟花 / 生日会关键词，避免一次消息叠两套特效）。 */
const KEYWORD_RULES: Array<[RegExp, ComicEffectKind]> = [
  [/炸弹|爆炸|boom/i, "bomb"],
  [/臭臭|拉粑粑|拉屎|噗噗|poop/i, "poop"],
  [/想你|喜欢你|么么哒|抱抱|贴贴/, "hearts"],
  [/恭喜|太棒了|撒花|好耶/, "confetti"],
];

/** 表情包名字 / caption 的匹配（比文字更宽松：带「炸」「屎」「心」就够）。 */
const STICKER_RULES: Array<[RegExp, ComicEffectKind]> = [
  [/炸弹|爆炸|炸了|boom/i, "bomb"],
  [/屎|臭|粑粑|噗噗/, "poop"],
  [/心|爱|喜欢|想你|抱抱/, "hearts"],
  [/恭喜|撒花|庆祝|好耶|烟花/, "confetti"],
];

function containsAlso(text: string): boolean {
  return BOMB.test(text) && POOP.test(text);
}

/** 文本消息（含 emoji-only）→ 特效类型；null = 没有彩蛋。 */
export function detectComicEffect(text: string): ComicEffectKind | null {
  const value = text.trim();
  if (!value) return null;
  // 同一条消息里既有屎又有炸弹：直接炸屎，不用连击。
  if (containsAlso(value)) return "poop-bomb";
  if (BOMB.test(value)) return "bomb";
  if (POOP.test(value)) return "poop";
  // 「爱你」比普通爱心更重：每次发送都要放一颗大大的爱心。
  if (LOVE.test(value)) return "love";
  if (CONFETTI.test(value)) return "confetti";
  if (HEARTS.test(value)) return "hearts";
  for (const [pattern, kind] of KEYWORD_RULES) {
    if (pattern.test(value)) return kind;
  }
  return null;
}

/** 表情包（内置 caption / emoji 或自定义名字）→ 特效类型。 */
export function detectStickerEffect(meta: {
  emoji?: string;
  caption?: string;
  name?: string;
}): ComicEffectKind | null {
  const haystack = `${meta.emoji ?? ""} ${meta.caption ?? ""} ${meta.name ?? ""}`.trim();
  if (!haystack) return null;
  if (BOMB.test(haystack) || POOP.test(haystack)) {
    // 表情包同时带炸弹和屎（少见）也按炸屎处理
    if (BOMB.test(haystack) && POOP.test(haystack)) return "poop-bomb";
    return BOMB.test(haystack) ? "bomb" : "poop";
  }
  if (LOVE.test(haystack)) return "love";
  if (CONFETTI.test(haystack)) return "confetti";
  if (HEARTS.test(haystack)) return "hearts";
  for (const [pattern, kind] of STICKER_RULES) {
    if (pattern.test(haystack)) return kind;
  }
  return null;
}

/**
 * 连击判定：发炸弹时，如果同会话 45 秒内刚发过屎 → 升级为炸屎。
 * 返回最终生效的特效类型。
 */
export function resolveComboEffect(
  kind: ComicEffectKind,
  lastPoopAt: number | null,
  now = Date.now(),
): ComicEffectKind {
  if (kind !== "bomb" || !lastPoopAt) return kind;
  return now - lastPoopAt <= POOP_BOMB_WINDOW_MS ? "poop-bomb" : kind;
}
