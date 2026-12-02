import { AsrError, ASR_DEFAULTS } from "./types.ts";

export type WavInfo = {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  durationMs: number;
  dataBytes: number;
};

/**
 * 校验并解析 WAV 头，返回时长等元信息。
 *
 * 只接受 PCM（format=1）或 IEEE float（format=3，但按 16-bit 约定拒绝）：
 * 客户端统一编码 16-bit PCM。损坏/超长/超大的音频直接 400/413，
 * 避免把垃圾数据丢给识别引擎。
 */
export function parseWav(
  buffer: Buffer,
  maxDurationMs: number = ASR_DEFAULTS.maxDurationMs,
): WavInfo {
  if (buffer.length > ASR_DEFAULTS.maxBytes) {
    throw new AsrError(413, "too_large", "音频太大了，请缩短后再转文字");
  }
  if (buffer.length < 44) {
    throw new AsrError(400, "invalid_audio", "音频数据不完整");
  }
  if (
    buffer.subarray(0, 4).toString() !== "RIFF" ||
    buffer.subarray(8, 12).toString() !== "WAVE"
  ) {
    throw new AsrError(400, "invalid_audio", "只支持 WAV 格式的音频");
  }

  let offset = 12;
  let fmt: {
    format: number;
    channels: number;
    sampleRate: number;
    bitsPerSample: number;
  } | null = null;
  let dataBytes = 0;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.subarray(offset, offset + 4).toString();
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = Math.min(bodyStart + chunkSize, buffer.length);

    if (chunkId === "fmt ") {
      if (bodyEnd - bodyStart < 16) {
        throw new AsrError(400, "invalid_audio", "音频格式信息不完整");
      }
      fmt = {
        format: buffer.readUInt16LE(bodyStart),
        channels: buffer.readUInt16LE(bodyStart + 2),
        sampleRate: buffer.readUInt32LE(bodyStart + 4),
        bitsPerSample: buffer.readUInt16LE(bodyStart + 14),
      };
    } else if (chunkId === "data") {
      dataBytes = Math.max(0, chunkSize);
    }

    // chunk 按偶数字节对齐
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (!fmt) throw new AsrError(400, "invalid_audio", "音频缺少格式信息");
  if (fmt.format !== 1) {
    throw new AsrError(400, "invalid_audio", "只支持未压缩的 PCM 音频");
  }
  if (fmt.channels < 1 || fmt.channels > 2) {
    throw new AsrError(400, "invalid_audio", "音频声道数不支持");
  }
  if (fmt.sampleRate < 8000 || fmt.sampleRate > 48000) {
    throw new AsrError(400, "invalid_audio", "音频采样率不支持");
  }
  if (fmt.bitsPerSample !== 16) {
    throw new AsrError(400, "invalid_audio", "音频位深必须是 16-bit");
  }
  if (!dataBytes) throw new AsrError(400, "invalid_audio", "音频内容为空");

  const bytesPerSecond = fmt.sampleRate * fmt.channels * 2;
  const durationMs = Math.round((dataBytes / bytesPerSecond) * 1000);
  if (durationMs < 200) throw new AsrError(400, "invalid_audio", "语音太短了");
  if (durationMs > maxDurationMs) {
    throw new AsrError(400, "invalid_audio", "语音太长了，暂时只支持 2 分钟以内");
  }

  return {
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bitsPerSample: fmt.bitsPerSample,
    durationMs,
    dataBytes,
  };
}
