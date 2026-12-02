import {
  AsrError,
  type AsrEngine,
  type AsrEngineResult,
} from "./types.ts";
import { normalizeText } from "./native.ts";

export type CloudAsrOptions = {
  /** 完整的转写接口地址，默认 OpenAI 的 /v1/audio/transcriptions */
  url: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
};

/**
 * 云端识别：兼容 OpenAI /audio/transcriptions 协议。
 *
 * 国内外常见实现（OpenAI、硅基流动、阿里云百炼兼容模式、自建 whisper.cpp
 * server、LM Studio…）都提供这个接口，所以一个实现就能覆盖多种部署。
 * 正式上线建议换成腾讯云 / 阿里云语音识别，并补上密钥托管与计费。
 */
export class CloudAsr implements AsrEngine {
  readonly name: string;
  private readonly options: CloudAsrOptions;

  constructor(options: CloudAsrOptions) {
    this.options = options;
    this.name = options.model ? `cloud:${options.model}` : "cloud";
  }

  async transcribe(audio: Buffer, lang: string): Promise<AsrEngineResult> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "voice.wav");
    form.append("model", this.options.model);
    // OpenAI 系接口用 ISO-639-1（zh、en），这里做一次宽松映射。
    // 语言为空或 auto 时不传，让 Whisper 自己判断语种。
    const normalized = (lang ?? "").trim();
    if (normalized && normalized.toLowerCase() !== "auto") {
      form.append("language", normalized.split("-")[0].toLowerCase());
    }
    form.append("response_format", "json");

    const startedAt = Date.now();
    let response: Response;
    try {
      response = await fetch(this.options.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.options.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      if (timedOut) {
        throw new AsrError(504, "asr_timeout", "云端语音识别超时了，请稍后再试");
      }
      throw new AsrError(
        502,
        "asr_upstream",
        `连不上语音识别服务：${error instanceof Error ? error.message : "未知错误"}`,
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new AsrError(502, "asr_upstream_auth", "云端语音识别的密钥无效");
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new AsrError(
        502,
        "asr_upstream",
        `语音识别服务返回 ${response.status}${detail ? `：${detail.slice(0, 160)}` : ""}`,
      );
    }

    const data = (await response.json().catch(() => null)) as
      | { text?: unknown; result?: unknown }
      | null;
    if (!data) {
      throw new AsrError(502, "asr_upstream", "语音识别服务返回了无法解析的内容");
    }
    const text = typeof data.text === "string" ? data.text : "";
    return { text: normalizeText(text), durationMs: Date.now() - startedAt };
  }
}
