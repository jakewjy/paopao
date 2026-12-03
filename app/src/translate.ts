/**
 * 消息翻译的浏览器端设置：目标语言 + 自动翻译开关，都存在 localStorage。
 *
 * 和语音识别的语言设置（asr.ts）同一套做法：设置只影响本设备，不进服务端；
 * 目标语言作为每次翻译请求的 target 参数，自动翻译开关控制「收到外语消息时
 * 是否自动翻」。
 */
import {
  detectLanguage,
  normalizeTranslateTarget,
  translateTargetLabel,
  TRANSLATE_TARGET_DEFAULT,
  type TranslateTarget,
} from "../../shared/aiTranslate.ts";

const TARGET_KEY = "paopao_translate_target";
const AUTO_KEY = "paopao_translate_auto";

export { detectLanguage, translateTargetLabel };

export function getTranslateTarget(): TranslateTarget {
  try {
    const raw = localStorage.getItem(TARGET_KEY);
    if (raw) return normalizeTranslateTarget(raw);
  } catch {
    // localStorage 不可用时退回默认
  }
  return TRANSLATE_TARGET_DEFAULT;
}

export function setTranslateTarget(target: TranslateTarget): void {
  try {
    localStorage.setItem(TARGET_KEY, target);
  } catch {
    // 忽略存储失败；本次会话仍由调用方保证生效
  }
}

export function getTranslateAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) === "1";
  } catch {
    return false;
  }
}

export function setTranslateAuto(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, enabled ? "1" : "0");
  } catch {
    // 忽略存储失败
  }
}

/**
 * 这条消息是否需要自动翻译：
 * - target = auto（我的语言是中文）：非中文就翻；
 * - 指定目标语言：消息不是该语言就翻。
 */
export function shouldAutoTranslate(text: string, target: TranslateTarget): boolean {
  const from = detectLanguage(text);
  if (target === "auto") return from !== "zh-CN";
  return from !== target;
}
