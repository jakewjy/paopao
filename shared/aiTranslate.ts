/**
 * 消息翻译的前后端共用常量与启发式语言检测。
 *
 * 需求：聊天里「不同语言的翻译」——长按消息点「翻译」，或开着「自动翻译」时
 * 收到非我方语言的消息自动显示译文。目标语言可在设置里选（默认 auto）。
 *
 * 这里只放纯数据 / 纯函数，无 DOM、无 Node 依赖：
 * - 目标语言选项（前端设置下拉 + 服务端校验共用）；
 * - detectLanguage：区分 中文 / 日文 / 韩文 / 其它（英文）的轻量启发式，
 *   服务端据此决定「auto」翻成哪种语言，客户端据此判断要不要自动翻译。
 */

export type TranslateTarget = "auto" | "zh-CN" | "en" | "ja" | "ko" | "es" | "fr";

export type TranslateTargetOption = { id: TranslateTarget; label: string };

export const TRANSLATE_TARGET_OPTIONS: readonly TranslateTargetOption[] = [
  { id: "auto", label: "自动（中文 ⇄ 其它）" },
  { id: "zh-CN", label: "中文" },
  { id: "en", label: "English" },
  { id: "ja", label: "日本語" },
  { id: "ko", label: "한국어" },
  { id: "es", label: "Español" },
  { id: "fr", label: "Français" },
];

export const TRANSLATE_TARGET_DEFAULT: TranslateTarget = "auto";

const TRANSLATE_TARGET_IDS = new Set<string>(
  TRANSLATE_TARGET_OPTIONS.map((option) => option.id),
);

/** 任何坏数据都回落到 auto；服务端与客户端共用，保证两边对目标语言的判断一致。 */
export function normalizeTranslateTarget(raw: unknown): TranslateTarget {
  const value = String(raw ?? "").trim();
  return TRANSLATE_TARGET_IDS.has(value) ? (value as TranslateTarget) : TRANSLATE_TARGET_DEFAULT;
}

export function translateTargetLabel(target: string): string {
  return (
    TRANSLATE_TARGET_OPTIONS.find((option) => option.id === target)?.label ??
    target
  );
}

/** 目标语言在提示词里的名字（喂给 LLM 时用自然语言）。 */
export function translateTargetPromptName(target: Exclude<TranslateTarget, "auto">): string {
  const names: Record<string, string> = {
    "zh-CN": "简体中文",
    en: "英语",
    ja: "日语",
    ko: "韩语",
    es: "西班牙语",
    fr: "法语",
  };
  return names[target] ?? target;
}

export type DetectedLang = "zh-CN" | "ja" | "ko" | "en";

/**
 * 启发式判断一段文字的语言。只区分四个大类：
 * - 含韩文（谚文）为主 → ko；
 * - 含假名（平假名/片假名）→ ja（日语常混用汉字+假名，假名是标志）；
 * - 含汉字 → zh-CN；
 * - 其余 → en（拉丁字母文本，如英文/西语/法语，统一当 en 交给 LLM 处理）。
 *
 * 「auto」目标即：中文 → en，其它 → zh-CN。
 */
export function detectLanguage(text: string): DetectedLang {
  let han = 0;
  let kana = 0;
  let hangul = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x4e00 && code <= 0x9fff) han += 1;
    else if (code >= 0x3040 && code <= 0x30ff) kana += 1; // 平假名 + 片假名
    else if (code >= 0xac00 && code <= 0xd7af) hangul += 1; // 谚文音节
  }
  if (hangul > 0 && hangul >= han) return "ko";
  if (kana > 0) return "ja";
  if (han > 0) return "zh-CN";
  return "en";
}
