/**
 * 语音转文字（ASR）的公共类型与错误。
 *
 * 服务端只接收一种音频格式：16kHz 单声道 16-bit PCM WAV。
 * 浏览器负责把 webm/opus、m4a 等录制的原始音频解码并重采样成 WAV，
 * 这样服务端不必依赖 ffmpeg 之类的解码器，也能自由切换识别引擎。
 */

export type AsrStatus = {
  enabled: boolean;
  /** native | cloud | none —— 给前端做展示与降级用 */
  engine: "native" | "cloud" | "none";
  /** 引擎英文标识，写进 transcript.engine，例如 macos-native / openai */
  engineName: string;
  /** 默认语言（客户端没指定时使用） */
  lang: string;
  /** 支持自动检测语言（并行识别多个 locale 后按置信度选择） */
  autoLang: boolean;
  /** 可识别的语言列表，前端用来做语言选择 */
  languages: string[];
  /** 自己发出的语音是否自动转写 */
  auto: boolean;
  reason?: string;
};

export type AsrEngineResult = {
  /** 识别文本，可能为空字符串（音频里没有可识别语音） */
  text: string;
  /** 识别本身耗时（毫秒） */
  durationMs: number;
  /**
   * 引擎对这版文本的置信度 0–1（macOS 原生会返回；云端未提供时为 undefined）。
   * 自动语言检测靠它比较不同 locale 的结果。
   */
  confidence?: number;
};

export interface AsrEngine {
  /** 稳定标识，落库到 media_transcripts.engine */
  readonly name: string;
  /**
   * 能否用指定语言反复识别同一段音频（true 时服务端才会做自动语言检测）。
   * 本机引擎可以；云端引擎一次只能按一个语种请求，交给服务商自判。
   */
  readonly supportsMultiLocale?: boolean;
  transcribe(audio: Buffer, lang: string): Promise<AsrEngineResult>;
}

/** 带 HTTP 语义的识别错误，http 层直接映射成状态码。 */
export class AsrError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AsrError";
    this.status = status;
    this.code = code;
  }
}

export const ASR_DEFAULTS = {
  lang: "zh-CN",
  /** 自动语言检测时依次尝试的语言；第一个是兜底/默认 */
  languages: ["zh-CN", "en-US"],
  /** 单次自动检测最多并行识别几种语言（1 种=关闭自动检测） */
  maxLocales: 3,
  /** 自动检测时，先跑的语言置信度达到该值就不再尝试其它语言（省时间） */
  earlyConfidence: 0.85,
  /** 语音消息上限 60 秒，留出余量 */
  maxDurationMs: 120_000,
  /** 12MB 足够 120 秒 16kHz 单声道 WAV */
  maxBytes: 12 * 1024 * 1024,
  timeoutMs: 30_000,
  /** 单个用户每分钟最多转写次数 */
  ratePerMinute: 20,
  /** 同时进行的识别任务上限 */
  concurrency: 2,
} as const;
