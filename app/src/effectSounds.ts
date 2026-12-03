/**
 * 特效音效（Web Audio 合成，无音频文件 / 无版权风险）。
 *
 * 设计契约见 design-proposal/effects-v2/DESIGN.md 的「音效」补充：
 * - 全部声音在浏览器里用振荡器 + 噪声实时合成，≤1.5 秒、音量克制（峰值 ≈0.25），
 *   是「叮 / 啵 / 咻」的提示感，不是铃声；
 * - 受「设置 → 消息提醒 → 提示音」开关控制（getNotifyPrefs().sound），
 *   与自定义提示音共用同一个 AudioContext（messageSounds.getSharedAudioContext）；
 * - 只在真实用户手势链路上触发（拍一拍 / 送礼物 / 发表情 / 选心情 / 发送烟花口令 /
 *   生日会演出），浏览器自动播放策略不会拦；上下文没解锁时静默跳过，绝不报错；
 * - 减少动态效果（prefers-reduced-motion）不关声音——音效不是运动；低性能档也不关
 *   （合成成本可以忽略），只对高频触发（连发表情）做节流。
 */
import { getSharedAudioContext } from "./messageSounds";
import { loadNotifyPrefs } from "./notifications";

export type EffectSoundKind =
  | "poke"
  | "poke-incoming"
  | "sticker"
  | "mood"
  | "gift-1"
  | "gift-2"
  | "gift-3"
  | "gift-4"
  | "firework-launch"
  | "firework-burst"
  | "birthday"
  | "bomb"
  | "poop"
  | "splat"
  | "hearts"
  | "love"
  | "confetti";

/* ------------------------------ 合成原语 ------------------------------ */

let noiseBuffer: AudioBuffer | null = null;

function getNoise(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
  const length = Math.floor(ctx.sampleRate * 0.5);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  return buffer;
}

/** 带 attack / release 包络的音量节点。 */
function env(
  ctx: AudioContext,
  t0: number,
  peak: number,
  attack: number,
  hold: number,
  release: number,
): GainNode {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(peak, t0 + attack);
  gain.gain.setValueAtTime(peak, t0 + attack + hold);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + release);
  gain.connect(ctx.destination);
  return gain;
}

interface ToneOptions {
  type?: OscillatorType;
  from?: number;
  to?: number;
  at: number;
  dur: number;
  peak?: number;
  attack?: number;
  release?: number;
}

/** 一个音符（可滑音），连接自己的一份包络后起播。 */
function tone(ctx: AudioContext, opts: ToneOptions): void {
  const {
    type = "sine",
    from = 440,
    to,
    at,
    dur,
    peak = 0.12,
    attack = 0.008,
    release = Math.min(0.35, dur),
  } = opts;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, at);
  if (to !== undefined && to !== from) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, to), at + dur);
  }
  const gain = env(ctx, at, peak, attack, Math.max(0.02, dur - attack - release), release);
  osc.connect(gain);
  osc.start(at);
  osc.stop(at + dur + 0.05);
}

interface NoiseOptions {
  at: number;
  dur: number;
  peak?: number;
  filterType?: BiquadFilterType;
  fromFreq?: number;
  toFreq?: number;
  q?: number;
}

/** 一段带滤波扫频的噪声（纸屑声 / 咻声 / 爆声）。 */
function noise(ctx: AudioContext, opts: NoiseOptions): void {
  const {
    at,
    dur,
    peak = 0.1,
    filterType = "lowpass",
    fromFreq = 1200,
    toFreq,
    q = 0.8,
  } = opts;
  const src = ctx.createBufferSource();
  src.buffer = getNoise(ctx);
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(fromFreq, at);
  if (toFreq !== undefined && toFreq !== fromFreq) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, toFreq), at + dur);
  }
  const gain = env(ctx, at, peak, 0.006, Math.max(0.02, dur - 0.1), Math.min(0.3, dur * 0.7));
  src.connect(filter);
  filter.connect(gain);
  src.start(at);
  src.stop(at + dur + 0.05);
}

/* ------------------------------ 声音配方 ------------------------------ */

/** 每种声音一个函数；at 以 ctx.currentTime 为基准。 */
type Recipe = (ctx: AudioContext, at: number) => void;

const RECIPES: Record<EffectSoundKind, Recipe> = {
  /* 拍一拍（我拍对方）：软泡泡「啵」+ 一点星火高音。 */
  poke: (ctx, at) => {
    // 「boing」：低音往上弹一下 + 一颗很小的星火，像手指戳了一下。
    tone(ctx, { type: "sine", from: 190, to: 470, at, dur: 0.12, peak: 0.2, release: 0.09 });
    tone(ctx, { type: "sine", from: 1800, to: 2400, at: at + 0.06, dur: 0.09, peak: 0.05, release: 0.08 });
  },

  /* 被拍提醒（单聊对方拍我 / 群成员拍我）：更亮一点的两声小铃，柔和。 */
  "poke-incoming": (ctx, at) => {
    // 「叮—咚」两音铃，比发送音更亮、更长一点，一听就知道「有人拍你」。
    tone(ctx, { type: "triangle", from: 880, to: 880, at, dur: 0.16, peak: 0.09, release: 0.14 });
    tone(ctx, { type: "triangle", from: 1319, to: 1319, at: at + 0.12, dur: 0.26, peak: 0.08, release: 0.22 });
  },

  /* 表情贴纸发送：小气泡上浮的「啵」。 */
  sticker: (ctx, at) => {
    // 「bloop」：高音往下坠 + 一点气泡破掉的小「啵」，和拍一拍的「boing」反着来。
    tone(ctx, { type: "sine", from: 940, to: 390, at, dur: 0.08, peak: 0.1, release: 0.06 });
    tone(ctx, { type: "sine", from: 2200, to: 2200, at: at + 0.03, dur: 0.04, peak: 0.03, release: 0.03 });
  },

  /* 心情选择：E5 → A5 轻轻两声。 */
  mood: (ctx, at) => {
    // 更像「小铃铛」：主音 + 高八度泛音，带一点金属感。
    tone(ctx, { type: "triangle", from: 659, to: 659, at, dur: 0.3, peak: 0.08, release: 0.26 });
    tone(ctx, { type: "sine", from: 1318, to: 1318, at: at + 0.01, dur: 0.34, peak: 0.035, release: 0.3 });
    tone(ctx, { type: "sine", from: 1974, to: 1974, at: at + 0.02, dur: 0.2, peak: 0.02, release: 0.18 });
  },

  /* 送礼 tier 1（小惊喜）：咻 + 一声「叮」+ 一段空气感高频余韵。 */
  "gift-1": (ctx, at) => {
    noise(ctx, { at, dur: 0.22, peak: 0.07, fromFreq: 1400, toFreq: 320 });
    tone(ctx, { type: "sine", from: 880, to: 880, at: at + 0.16, dur: 0.3, peak: 0.11, release: 0.26 });
    // 空气感：两个很轻的高音慢慢散开，让「叮」有余韵而不是干响。
    tone(ctx, { type: "sine", from: 1568, to: 1568, at: at + 0.22, dur: 0.7, peak: 0.035, attack: 0.12, release: 0.55 });
    tone(ctx, { type: "sine", from: 2093, to: 2093, at: at + 0.3, dur: 0.6, peak: 0.022, attack: 0.14, release: 0.45 });
  },

  /* tier 2（用心）：C5-E5-G5 小琶音 + 柔和长音铺底。 */
  "gift-2": (ctx, at) => {
    const notes = [523, 659, 784];
    notes.forEach((f, i) =>
      tone(ctx, { type: "triangle", from: f, to: f, at: at + i * 0.07, dur: 0.24, peak: 0.1, release: 0.2 }),
    );
    // 铺底：C5 + G5 的长音，让琶音落下时有一个温暖的底。
    [523, 784].forEach((f) =>
      tone(ctx, { type: "sine", from: f, to: f, at: at + 0.05, dur: 0.9, peak: 0.032, attack: 0.2, release: 0.7 }),
    );
  },

  /* tier 3（盛大）：琶音 + 高八度收尾 + 纸屑声 + 和声长音 + 两颗星屑。 */
  "gift-3": (ctx, at) => {
    const notes = [523, 659, 784, 1047];
    notes.forEach((f, i) =>
      tone(ctx, { type: "triangle", from: f, to: f, at: at + i * 0.08, dur: i === 3 ? 0.4 : 0.24, peak: 0.1, release: 0.22 }),
    );
    noise(ctx, { at: at + 0.3, dur: 0.4, peak: 0.05, filterType: "highpass", fromFreq: 3000, toFreq: 5000 });
    // 和声垫：C5-E5-G5，一点「舞台灯亮起」的厚度。
    [523, 659, 784].forEach((f) =>
      tone(ctx, { type: "sine", from: f, to: f, at: at + 0.08, dur: 1.3, peak: 0.03, attack: 0.3, release: 1.0 }),
    );
    // 星屑：两颗错开的高音闪光。
    tone(ctx, { type: "sine", from: 2093, to: 2093, at: at + 0.55, dur: 0.3, peak: 0.028, release: 0.25 });
    tone(ctx, { type: "sine", from: 2637, to: 2637, at: at + 0.78, dur: 0.28, peak: 0.022, release: 0.24 });
  },

  /* tier 4（史诗）：五音号角 + 低频膨胀 + 星尘 + 持续和声 + 号角回声。 */
  "gift-4": (ctx, at) => {
    const notes = [523, 659, 784, 1047, 1319];
    notes.forEach((f, i) =>
      tone(ctx, { type: "triangle", from: f, to: f, at: at + i * 0.09, dur: i >= 3 ? 0.5 : 0.26, peak: 0.11, release: 0.24 }),
    );
    tone(ctx, { type: "sine", from: 130, to: 261, at, dur: 0.6, peak: 0.09, release: 0.4 });
    noise(ctx, { at: at + 0.5, dur: 0.5, peak: 0.05, filterType: "highpass", fromFreq: 2600, toFreq: 5200 });
    // 持续和声：C-E-G-C 四音铺满整个演出前段。
    [261, 329, 392, 523].forEach((f) =>
      tone(ctx, { type: "sine", from: f, to: f, at: at + 0.1, dur: 1.7, peak: 0.028, attack: 0.4, release: 1.2 }),
    );
    // 号角回声：高八度轻轻回一句，像演出厅的尾音。
    tone(ctx, { type: "triangle", from: 1047, to: 1047, at: at + 0.95, dur: 0.5, peak: 0.045, attack: 0.05, release: 0.4 });
    tone(ctx, { type: "triangle", from: 784, to: 784, at: at + 1.2, dur: 0.6, peak: 0.035, attack: 0.06, release: 0.5 });
    // 星屑三连：往上走的小闪光。
    [2093, 2349, 2637].forEach((f, i) =>
      tone(ctx, { type: "sine", from: f, to: f, at: at + 0.7 + i * 0.18, dur: 0.26, peak: 0.02, release: 0.22 }),
    );
  },

  /* 烟花升空：由低到高的「咻」。 */
  "firework-launch": (ctx, at) => {
    tone(ctx, { type: "sine", from: 260, to: 1400, at, dur: 0.38, peak: 0.07, attack: 0.04, release: 0.1 });
  },

  /* 烟花炸开：低音闷响 + 高频爆声 + 碎屑 + 拖长的低空轰鸣。 */
  "firework-burst": (ctx, at) => {
    tone(ctx, { type: "sine", from: 130, to: 55, at, dur: 0.22, peak: 0.18, release: 0.16 });
    noise(ctx, { at, dur: 0.26, peak: 0.12, filterType: "bandpass", fromFreq: 1800, toFreq: 240, q: 0.7 });
    noise(ctx, { at: at + 0.05, dur: 0.3, peak: 0.04, filterType: "highpass", fromFreq: 4000, toFreq: 6000 });
    // 氛围：爆炸后的低空余震，像声音在楼宇之间回荡。
    noise(ctx, { at: at + 0.16, dur: 0.55, peak: 0.05, fromFreq: 320, toFreq: 70, q: 0.6 });
  },

  /* 生日会：C-E-G-C 号角 + 轻长音垫底 + 一段很轻的音乐盒旋律。 */
  birthday: (ctx, at) => {
    const notes = [523, 659, 784, 1047];
    notes.forEach((f, i) =>
      tone(ctx, { type: "triangle", from: f, to: f, at: at + i * 0.12, dur: i === 3 ? 0.8 : 0.34, peak: 0.1, release: 0.3 }),
    );
    [261, 329, 392].forEach((f) =>
      tone(ctx, { type: "sine", from: f, to: f, at: at + 0.1, dur: 1.3, peak: 0.03, attack: 0.25, release: 0.9 }),
    );
    // 音乐盒：E-G-A-B-A-G-E-D 八音，音量很轻、每音自带长余韵，铺在号角之后。
    const box = [659, 784, 880, 988, 880, 784, 659, 587];
    box.forEach((f, i) =>
      tone(ctx, {
        type: "triangle",
        from: f,
        to: f,
        at: at + 0.62 + i * 0.26,
        dur: 0.5,
        peak: 0.038,
        attack: 0.008,
        release: 0.45,
      }),
    );
  },
  /* 炸弹：引信「嘶」→ 落地「咚」→ BOOM（低频重击 + 宽带噪声爆发 + 高频爆裂）→ 余震。
     爆炸是主角，要突然、有力量，但不刺耳。 */
  bomb: (ctx, at) => {
    // 引信火花：极轻的高频「嘶」，从炸弹掉下那一刻就开始烧。
    noise(ctx, { at, dur: 0.82, peak: 0.022, filterType: "highpass", fromFreq: 5200, toFreq: 6800 });
    // 落地闷响：炸弹砸到地面的一下。
    tone(ctx, { type: "sine", from: 170, to: 58, at: at + 0.86, dur: 0.12, peak: 0.2, attack: 0.003, release: 0.1 });
    // BOOM：低频重击 + 一记很宽的噪声爆发 + 高频爆裂，三路一起砸。
    tone(ctx, { type: "sine", from: 120, to: 26, at: at + 0.9, dur: 0.36, peak: 0.25, attack: 0.004, release: 0.32 });
    noise(ctx, { at: at + 0.9, dur: 0.42, peak: 0.22, filterType: "lowpass", fromFreq: 9000, toFreq: 120, q: 0.5 });
    noise(ctx, { at: at + 0.92, dur: 0.13, peak: 0.12, filterType: "highpass", fromFreq: 4200, toFreq: 9000 });
    // 余震：爆炸后低空轰鸣慢慢散掉。
    noise(ctx, { at: at + 1.06, dur: 0.85, peak: 0.08, fromFreq: 300, toFreq: 50, q: 0.6 });
    // 碎石火花：几颗高频短音错落飞溅。
    for (let i = 0; i < 5; i += 1) {
      tone(ctx, {
        type: "square",
        from: 900 + i * 420,
        to: 320 + i * 180,
        at: at + 0.98 + i * 0.06,
        dur: 0.07,
        peak: 0.024,
        release: 0.05,
      });
    }
  },

  /* 屎掉下来：短促的「噗叽」。
     噪声带通从 600Hz 扫到 160Hz + 一条 320→90Hz 的下滑音。 */
  poop: (ctx, at) => {
    // 「噗叽」+ 一声很轻的滑稽「啾」，让它明显是搞怪音效。
    noise(ctx, { at, dur: 0.18, peak: 0.09, filterType: "bandpass", fromFreq: 600, toFreq: 160, q: 1.1 });
    tone(ctx, { type: "sine", from: 320, to: 90, at: at + 0.02, dur: 0.16, peak: 0.12, release: 0.1 });
    tone(ctx, { type: "square", from: 720, to: 980, at: at + 0.12, dur: 0.09, peak: 0.025, release: 0.07 });
  },

  /* 炸屎：屎落地「噗叽」→ 炸弹砸上来 BOOM → 余震 → 苍蝇。
     时序和视觉对齐：屎约 0.9s 落地、炸弹约 1.4s 爆炸。 */
  splat: (ctx, at) => {
    // 屎落地「噗叽」
    noise(ctx, { at: at + 0.9, dur: 0.2, peak: 0.1, filterType: "bandpass", fromFreq: 600, toFreq: 160, q: 1.1 });
    tone(ctx, { type: "sine", from: 320, to: 90, at: at + 0.92, dur: 0.16, peak: 0.1, release: 0.1 });
    // 炸弹爆炸 BOOM
    tone(ctx, { type: "sine", from: 130, to: 30, at: at + 1.4, dur: 0.32, peak: 0.24, attack: 0.004, release: 0.3 });
    noise(ctx, { at: at + 1.4, dur: 0.4, peak: 0.2, filterType: "lowpass", fromFreq: 8000, toFreq: 110, q: 0.5 });
    noise(ctx, { at: at + 1.42, dur: 0.12, peak: 0.1, filterType: "highpass", fromFreq: 4000, toFreq: 8200 });
    // 余震
    noise(ctx, { at: at + 1.6, dur: 0.8, peak: 0.07, fromFreq: 280, toFreq: 55, q: 0.6 });
    // 苍蝇：三声极轻的高频短音（爆炸之后）
    [2.0, 2.18, 2.36].forEach((t, i) =>
      tone(ctx, { type: "square", from: 5200 + i * 280, to: 4800 + i * 240, at: at + t, dur: 0.06, peak: 0.012, release: 0.04 }),
    );
  },

  /* 爱心：两颗很轻的高音，像「啵」地冒出来。 */
  hearts: (ctx, at) => {
    // 竖琴式上行滑音：四个音快速往上爬，每个音叠一个高八度泛音，更甜更亮。
    const notes = [784, 988, 1175, 1568];
    notes.forEach((f, i) => {
      tone(ctx, { type: "triangle", from: f, to: f, at: at + i * 0.06, dur: 0.24, peak: 0.05, release: 0.2 });
      tone(ctx, { type: "sine", from: f * 2, to: f * 2, at: at + i * 0.06 + 0.012, dur: 0.18, peak: 0.015, release: 0.14 });
    });
  },

  /* 「爱你」大爱心：两下心跳 + 一串亮晶晶的上行铃，甜但不吵。 */
  love: (ctx, at) => {
    // 心跳：低频「咚—咚」两下（第二下稍轻），给大爱心一点真实的悸动。
    [0, 0.24].forEach((offset, index) => {
      tone(ctx, {
        type: "sine",
        from: 96,
        to: 54,
        at: at + offset,
        dur: 0.2,
        peak: index === 0 ? 0.16 : 0.12,
        release: 0.16,
      });
      tone(ctx, {
        type: "triangle",
        from: 150,
        to: 90,
        at: at + offset + 0.012,
        dur: 0.12,
        peak: 0.04,
        release: 0.1,
      });
    });
    // 爱心炸开：D6-E6-G6-C7 快速上行，像一串小铃铛。
    [1175, 1319, 1568, 2093].forEach((frequency, index) =>
      tone(ctx, {
        type: "sine",
        from: frequency,
        to: frequency,
        at: at + 0.4 + index * 0.07,
        dur: 0.34,
        peak: 0.05,
        release: 0.3,
      }),
    );
    // 星屑：一层很轻的高频闪光，让后半段不空。
    noise(ctx, {
      at: at + 0.46,
      dur: 0.5,
      peak: 0.022,
      filterType: "highpass",
      fromFreq: 4200,
      toFreq: 6400,
    });
  },

  /* 彩纸：一声轻快的「噗」+ 纸屑摩擦声。 */
  confetti: (ctx, at) => {
    // 「噗啦」：纸炮先响，再一把纸屑摩擦的沙沙声。
    tone(ctx, { type: "triangle", from: 1200, to: 520, at, dur: 0.09, peak: 0.08, release: 0.07 });
    noise(ctx, { at, dur: 0.16, peak: 0.09, filterType: "bandpass", fromFreq: 900, toFreq: 2200, q: 0.8 });
    noise(ctx, { at: at + 0.1, dur: 0.4, peak: 0.05, filterType: "highpass", fromFreq: 2600, toFreq: 4600 });
    // 欢快的上扬三连音，收一个「庆祝」的尾。
    [1047, 1319, 1568].forEach((f, i) =>
      tone(ctx, { type: "triangle", from: f, to: f, at: at + 0.12 + i * 0.05, dur: 0.16, peak: 0.03, release: 0.12 }),
    );
  },
};

const MIN_GAP_MS: Partial<Record<EffectSoundKind, number>> = {
  sticker: 90,
  mood: 200,
  poke: 200,
  "poke-incoming": 250,
};

const lastPlayedAt = new Map<EffectSoundKind, number>();

/**
 * 播放一个特效音效。所有失败路径静默返回 false（不抛错、不打扰测试的
 * 0-console-error 断言）；用户关掉「提示音」开关时不播。
 */
export function playEffectSound(kind: EffectSoundKind): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (!loadNotifyPrefs().sound) return false;
    const ctx = getSharedAudioContext();
    if (!ctx) return false;
    if (ctx.state !== "running") {
      // 特效都来自用户手势链路，正常到这里一定是 running；
      // 万一还没解锁，试着恢复一次，仍不行就静默放弃。
      void ctx.resume().catch(() => undefined);
      return false;
    }
    const now = performance.now();
    const gap = MIN_GAP_MS[kind] ?? 0;
    if (gap > 0 && now - (lastPlayedAt.get(kind) ?? -1e9) < gap) return false;
    lastPlayedAt.set(kind, now);
    const at = ctx.currentTime + 0.005;
    RECIPES[kind](ctx, at);
    return true;
  } catch {
    return false;
  }
}
