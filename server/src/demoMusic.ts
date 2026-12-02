/**
 * 朋友圈音乐卡片的「演示音源」。
 *
 * 这里用一台很小的加法合成器生成两段纯音乐，作为播放器的占位音源：
 * 不包含任何第三方录音版权，不落盘，进程内缓存。等接入 B2B 授权曲库后，
 * 曲库行的 preview_url 指向授权音源即可，前端不用改。
 *
 * 生成一次约 20 秒 22.05kHz 单声道 16bit WAV（约 900KB），只在第一次请求时算。
 */

const SAMPLE_RATE = 22_050;
const TWO_PI = Math.PI * 2;

export type DemoVariant = "summer" | "night" | "dawn";

const VARIANTS: Record<DemoVariant, { bpm: number; bars: number; chords: number[][] }> = {
  // 明亮的 C 大调走向，像夏天傍晚。
  summer: {
    bpm: 104,
    bars: 8,
    chords: [
      [48, 52, 55], // C
      [55, 59, 62], // G
      [57, 60, 64], // Am
      [53, 57, 60], // F
    ],
  },
  // 清晨的 F 大调，明亮但不吵。
  dawn: {
    bpm: 92,
    bars: 8,
    chords: [
      [53, 57, 60], // F
      [48, 52, 55], // C
      [50, 53, 57], // Dm
      [46, 50, 53], // Bb
    ],
  },
  // 慢一点的 A 小调，像夜里戴耳机走路。
  night: {
    bpm: 76,
    bars: 8,
    chords: [
      [57, 60, 64], // Am
      [53, 57, 60], // F
      [48, 52, 55], // C
      [55, 59, 62], // G
    ],
  },
};

const CACHE = new Map<string, Buffer>();

export function isDemoVariant(value: string): value is DemoVariant {
  return value === "summer" || value === "night" || value === "dawn";
}

/** 返回 WAV 字节；未知 variant 返回 null。 */
export function getDemoTrack(variant: string): Buffer | null {
  if (!isDemoVariant(variant)) return null;
  const cached = CACHE.get(variant);
  if (cached) return cached;
  const buffer = render(variant);
  CACHE.set(variant, buffer);
  return buffer;
}

function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** 稳定的种子随机：同一个 variant 每次生成同一首，方便截图回归。 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashText(text: string): number {
  let hash = 2166136261;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** 一个带谐波和包络的音符，直接混进 out。 */
function addTone(
  out: Float32Array,
  startSec: number,
  durationSec: number,
  freq: number,
  gain: number,
  options: {
    attack?: number;
    decay?: number;
    release?: number;
    harmonics?: number[];
    detune?: number;
  } = {},
): void {
  const start = Math.max(0, Math.floor(startSec * SAMPLE_RATE));
  const length = Math.max(1, Math.floor(durationSec * SAMPLE_RATE));
  const attack = Math.max(0.004, options.attack ?? 0.005);
  const decay = Math.max(0.05, options.decay ?? durationSec * 0.7);
  const release = Math.max(0.02, options.release ?? 0.12);
  const harmonics = options.harmonics ?? [1, 0.35, 0.12];
  const detune = options.detune ?? 0;
  const phase = (hashText(`${freq}-${startSec}-${gain}`) % 1000) / 1000;

  for (let index = 0; index < length; index += 1) {
    const target = start + index;
    if (target >= out.length) break;
    const t = index / SAMPLE_RATE;
    const attackGain = Math.min(1, t / attack);
    const releaseGain = Math.min(1, (durationSec - t) / release);
    const envelope =
      attackGain *
      Math.max(0, releaseGain) *
      Math.exp(-t / decay);
    let value = 0;
    for (let h = 0; h < harmonics.length; h += 1) {
      const ratio = h + 1;
      const wobble = detune ? 1 + detune * Math.sin(TWO_PI * 0.6 * t + h) : 1;
      value +=
        harmonics[h] *
        Math.sin(TWO_PI * freq * ratio * wobble * t + phase * (h + 1));
    }
    out[target] += value * envelope * gain;
  }
}

/** 和弦铺底：起音慢、收尾长，作为背景垫。 */
function addPad(
  out: Float32Array,
  startSec: number,
  durationSec: number,
  notes: number[],
  gain: number,
): void {
  for (const note of notes) {
    addTone(out, startSec, durationSec, midiToFreq(note + 12), gain, {
      attack: 0.6,
      decay: durationSec * 1.4,
      release: Math.min(1.6, durationSec * 0.5),
      harmonics: [1, 0.18, 0.06],
      detune: 0.0025,
    });
  }
}

/** 琶音/旋律用的拨弦音色。 */
function addPluck(
  out: Float32Array,
  startSec: number,
  durationSec: number,
  midi: number,
  gain: number,
): void {
  addTone(out, startSec, durationSec, midiToFreq(midi), gain, {
    attack: 0.006,
    decay: Math.max(0.18, durationSec * 0.55),
    release: 0.08,
    harmonics: [1, 0.5, 0.22, 0.08],
  });
}

function render(variant: DemoVariant): Buffer {
  const { bpm, bars, chords } = VARIANTS[variant];
  const beat = 60 / bpm;
  const barDuration = beat * 4;
  const totalSeconds = bars * barDuration + 1.4;
  const length = Math.ceil(totalSeconds * SAMPLE_RATE);
  const out = new Float32Array(length);
  const random = mulberry32(hashText(variant));

  // 五声音阶，旋律只用这几个音，听着不会跑调。
  const pentatonic = [60, 62, 64, 67, 69, 72, 74, 76];

  for (let bar = 0; bar < bars; bar += 1) {
    const chord = chords[bar % chords.length];
    const start = bar * barDuration;
    addPad(out, start, barDuration + 0.4, chord, variant === "summer" ? 0.045 : 0.055);

    // 低音：每拍一下，落在和弦根音的低八度。
    for (let step = 0; step < 4; step += 1) {
      addTone(
        out,
        start + step * beat,
        beat * 0.9,
        midiToFreq(chord[0] - 12),
        variant === "summer" ? 0.14 : 0.18,
        { attack: 0.008, decay: beat * 0.7, release: 0.1, harmonics: [1, 0.12] },
      );
    }

    // 琶音：每拍两个八分音符，在和弦音上绕一圈。
    const pattern =
      variant === "summer" ? [0, 1, 2, 1, 0, 2, 1, 2] : [0, 2, 1, 2, 0, 1, 2, 1];
    for (let step = 0; step < 8; step += 1) {
      const index = pattern[step] ?? 0;
      addPluck(
        out,
        start + step * (beat / 2),
        beat * 0.55,
        chord[index % chord.length] + 12,
        variant === "summer" ? 0.1 : 0.075,
      );
    }

    // 旋律：第 1、3 拍各一个长音，随机走到邻近的五声音阶。
    if (bar % 2 === 0) {
      const note = pentatonic[Math.floor(random() * pentatonic.length)] ?? 69;
      addPluck(out, start, beat * 1.6, note, variant === "summer" ? 0.09 : 0.07);
    }
    if (variant === "night" && bar % 2 === 1) {
      const note = pentatonic[Math.floor(random() * pentatonic.length)] ?? 64;
      addPluck(out, start + beat * 2, beat * 1.8, note - 2, 0.065);
    }
  }

  // 一点点回声，让声音不那么干；幅度很小，不会糊。
  const delaySamples = Math.floor(0.27 * SAMPLE_RATE);
  const wet = new Float32Array(length);
  for (let index = delaySamples; index < length; index += 1) {
    wet[index] = out[index - delaySamples] * 0.3 + wet[index - delaySamples] * 0.28;
  }
  for (let index = 0; index < length; index += 1) {
    out[index] = out[index] * 0.85 + wet[index] * 0.55;
  }

  // 收尾淡出，避免最后一下「咔」。
  const fadeSamples = Math.floor(0.8 * SAMPLE_RATE);
  for (let index = 0; index < fadeSamples; index += 1) {
    const gain = index / fadeSamples;
    out[length - 1 - index] *= gain;
  }
  const attackSamples = Math.floor(0.03 * SAMPLE_RATE);
  for (let index = 0; index < attackSamples; index += 1) {
    out[index] *= index / attackSamples;
  }

  // 归一化到 -1dB 左右，再转 16bit。
  let peak = 0;
  for (const sample of out) peak = Math.max(peak, Math.abs(sample));
  const scale = peak > 0 ? 0.89 / peak : 1;
  const pcm = new Int16Array(length);
  for (let index = 0; index < length; index += 1) {
    const value = Math.max(-1, Math.min(1, out[index] * scale));
    pcm[index] = Math.round(value * 32767);
  }
  return wavFromPcm(pcm);
}

function wavFromPcm(pcm: Int16Array): Buffer {
  const dataSize = pcm.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0, "latin1");
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8, "latin1");
  buffer.write("fmt ", 12, "latin1");
  buffer.writeUInt32LE(16, 16); // fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write("data", 36, "latin1");
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < pcm.length; index += 1) {
    buffer.writeInt16LE(pcm[index], 44 + index * 2);
  }
  return buffer;
}
