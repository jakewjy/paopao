import * as api from "./api.ts";
import type { AsrFeature, MessageTranscript } from "./types.ts";

/** 服务端语音识别只接受 16kHz 单声道 16-bit PCM WAV。 */
export const ASR_SAMPLE_RATE = 16_000;

const ASR_LANG_KEY = "paopao_asr_lang";
const AUTO_LANG = "auto";

const LANGUAGE_LABELS: Record<string, string> = {
  "zh-cn": "中文",
  "zh-hans": "中文",
  "zh-sg": "中文",
  zh: "中文",
  "zh-tw": "繁體中文",
  "zh-hk": "繁體中文",
  "zh-hant": "繁體中文",
  "en-us": "English",
  "en-gb": "English",
  en: "English",
  "ja-jp": "日本語",
  "ko-kr": "한국어",
  "yue-hant-hk": "粤语",
  "yue-hans-cn": "粤语",
};

/** 语言代码 → 展示名；不认识的就原样返回。 */
export function languageLabel(lang?: string): string {
  const raw = (lang ?? "").trim();
  if (!raw) return "";
  if (raw.toLowerCase() === AUTO_LANG) return "自动";
  return LANGUAGE_LABELS[raw.toLowerCase()] ?? raw;
}

let cachedFeature: AsrFeature | null = null;

/** App 拿到 bootstrap 后把服务端能力缓存到这里，设置面板直接读取。 */
export function rememberAsrFeature(feature: AsrFeature | null | undefined): void {
  cachedFeature = feature ?? null;
}

export function getAsrFeature(): AsrFeature | null {
  return cachedFeature;
}

/**
 * 用户选择的识别语言：默认 auto（中英混说/不确定时让服务端自动判断）。
 * 纯英文语音建议选 en-US，识别会明显更准。
 */
export function getAsrLang(): string {
  try {
    const stored = localStorage.getItem(ASR_LANG_KEY);
    if (stored) return stored;
  } catch {
    // localStorage 不可用时退回自动
  }
  return AUTO_LANG;
}

export function setAsrLang(lang: string): void {
  try {
    localStorage.setItem(ASR_LANG_KEY, lang);
  } catch {
    // 忽略存储失败，本次会话仍然生效由调用方负责
  }
}

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

async function decodeAudio(blob: Blob): Promise<AudioBuffer> {
  const Ctor = audioContextCtor();
  if (!Ctor) throw new Error("当前浏览器不支持音频解码，无法转文字");
  const context = new Ctor();
  try {
    const bytes = await blob.arrayBuffer();
    // Safari 只接受真 ArrayBuffer；传 Blob 的底层 buffer 会被 detach。
    const copied = bytes.slice(0);
    return await context.decodeAudioData(copied);
  } finally {
    void context.close().catch(() => undefined);
  }
}

/**
 * 把浏览器能播放的音频（webm/opus、m4a、wav…）解码后重采样成
 * 16kHz 单声道 16-bit PCM WAV，供服务端语音识别使用。
 *
 * 服务端不直接解码原始语音消息：Chrome 录的是 WebM/Opus、Safari 录的是
 * MP4/AAC，Node 侧没有通用解码器；浏览器解码再转 WAV 可以跨容器、跨平台，
 * 服务端只依赖 WAV 这一种输入。
 */
export async function blobToWav(blob: Blob): Promise<Blob> {
  const decoded = await decodeAudio(blob);
  if (!decoded.length) throw new Error("没有读到声音，请重新录制");

  const frames = Math.max(1, Math.ceil(decoded.duration * ASR_SAMPLE_RATE));
  // 先用原采样率把多声道下混成单声道，再重采样，避免立体声相位问题。
  const monoLength = Math.max(1, Math.ceil(decoded.duration * decoded.sampleRate));
  const mono = new Float32Array(monoLength);
  const channels = Math.min(decoded.numberOfChannels, 2);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = decoded.getChannelData(channel);
    const scale = 1 / channels;
    for (let i = 0; i < data.length; i += 1) mono[i] += data[i] * scale;
  }

  const monoBuffer = new AudioBuffer({
    length: monoLength,
    numberOfChannels: 1,
    sampleRate: decoded.sampleRate,
  });
  monoBuffer.copyToChannel(mono, 0);

  let rendered = monoBuffer;
  const OfflineCtor =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (OfflineCtor && decoded.sampleRate !== ASR_SAMPLE_RATE) {
    const offline = new OfflineCtor(1, frames, ASR_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = monoBuffer;
    source.connect(offline.destination);
    source.start(0);
    rendered = await offline.startRendering();
  }

  return encodeWav(rendered.getChannelData(0), rendered.sampleRate);
}

/** 把 [-1, 1] 的浮点采样编码为 16-bit PCM WAV Blob（单声道）。 */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

/** 转写一条已发送的语音消息（结果由服务端持久化并同步给对方）。 */
export async function transcribeMessageMedia(
  mediaId: string,
  options: { lang?: string; force?: boolean } = {},
): Promise<MessageTranscript> {
  const blob = await api.fetchMediaBlob(mediaId);
  const wav = await blobToWav(blob);
  return api.transcribeMedia(mediaId, wav, {
    lang: options.lang ?? getAsrLang(),
    force: options.force,
  });
}

/** 自己刚发出的语音：直接用本地录音转写，省一次下载。 */
export async function transcribeRecordedMedia(
  mediaId: string,
  blob: Blob,
  options: { lang?: string } = {},
): Promise<MessageTranscript> {
  const wav = await blobToWav(blob);
  return api.transcribeMedia(mediaId, wav, {
    lang: options.lang ?? getAsrLang(),
  });
}

/** 语音输入：把刚录好的一段话转成文字，不落库。 */
export async function transcribeRecording(
  blob: Blob,
  options: { lang?: string } = {},
): Promise<{ text: string; lang: string; engine: string; durationMs?: number }> {
  const wav = await blobToWav(blob);
  return api.transcribeAudio(wav, options.lang ?? getAsrLang());
}
