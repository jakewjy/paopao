/**
 * 小泡泡 · 语音能力模块（设计见 AI_PET_SPEC.md §十五）
 *
 * 职责边界（这个文件是纯能力层，不依赖 React / AiPet）：
 * - 音色列表 / 按助手性别（女 / 男）挑默认中文音色 / TTS 朗读与取消；
 * - 麦克风录音（MediaRecorder + AnalyserNode 音量 + 静音自动停 + 最长时长）；
 * - 语音识别复用现有聊天「语音输入」链路（asr.ts → POST /api/asr/transcribe）；
 * - 本地命令解析 parsePetVoiceCommand（纯函数，可单测）；
 * - 语音设置读写（localStorage，按账号隔离）。
 *
 * 调用方（AiPet 控制器）只负责状态机 / UI 面板 / 命令执行；这里不做展示，
 * 也不 import 任何组件。所有浏览器能力都有「不支持」兜底，不抛不可读错误。
 */
import { transcribeRecording } from "./asr.ts";

/* ============================================================
   1. 设置：类型 / 默认值 / 读写
   ============================================================ */

/** 助手性别（spec §十六）：只影响默认音色；形象由 PetMascot 负责。 */
export type PetAssistantGender = "female" | "male";

/** 兼容别名：语音设置里 gender 字段的类型。 */
export type PetVoiceGender = PetAssistantGender;

export type PetVoicePrefs = {
  v: 1;
  enabled: boolean;
  autoListen: boolean;
  clickAction: "voice" | "card";
  voiceURI: string | null;
  rate: number;
  pitch: number;
  announce: boolean;
  gender: PetAssistantGender;
};

/**
 * spec §15.4 / §十六：语音默认开、单击进语音、点击后自动听；
 * 默认仍然是女版（gender=female），音色交给我们挑最好听的中文女声。
 */
export const DEFAULT_VOICE_PREFS: PetVoicePrefs = {
  v: 1,
  enabled: true,
  autoListen: true,
  clickAction: "voice",
  voiceURI: null,
  rate: 1,
  pitch: 1,
  announce: false,
  gender: "female",
};

const PREFS_PREFIX = "paopao-ai-pet-voice-v1:";
const RATE_MIN = 0.8;
const RATE_MAX = 1.4;
const PITCH_MIN = 0.8;
const PITCH_MAX = 1.3;

function storageKey(userId: string): string {
  return `${PREFS_PREFIX}${userId}`;
}

/** localStorage 在隐私模式 / 内嵌 webview 里可能直接不可用，统一吞掉。 */
function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function normalizePrefs(input: unknown): PetVoicePrefs {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const voiceURI =
    typeof raw.voiceURI === "string" && raw.voiceURI.trim() ? raw.voiceURI.trim() : null;
  return {
    v: 1,
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_VOICE_PREFS.enabled,
    autoListen:
      typeof raw.autoListen === "boolean" ? raw.autoListen : DEFAULT_VOICE_PREFS.autoListen,
    clickAction: raw.clickAction === "card" ? "card" : "voice",
    voiceURI,
    rate: clampNumber(raw.rate, RATE_MIN, RATE_MAX, DEFAULT_VOICE_PREFS.rate),
    pitch: clampNumber(raw.pitch, PITCH_MIN, PITCH_MAX, DEFAULT_VOICE_PREFS.pitch),
    announce: typeof raw.announce === "boolean" ? raw.announce : DEFAULT_VOICE_PREFS.announce,
    // 旧版存储没有 gender：缺省女版（spec §十六 向后兼容）。
    gender: raw.gender === "male" ? "male" : "female",
  };
}

function cloneDefaults(): PetVoicePrefs {
  return { ...DEFAULT_VOICE_PREFS };
}

/** 读设置：坏数据 / 无 localStorage / 换设备一律回退默认，不抛。 */
export function loadPetVoicePrefs(userId: string): PetVoicePrefs {
  const store = safeStorage();
  if (!store) return cloneDefaults();
  try {
    const text = store.getItem(storageKey(userId));
    if (!text) return cloneDefaults();
    return normalizePrefs(JSON.parse(text));
  } catch {
    return cloneDefaults();
  }
}

/** 写设置：先归一化再落盘（rate 0.8–1.4 / pitch 0.8–1.3 在这里夹紧）。 */
export function savePetVoicePrefs(userId: string, prefs: PetVoicePrefs): void {
  const store = safeStorage();
  if (!store) return;
  try {
    store.setItem(storageKey(userId), JSON.stringify(normalizePrefs(prefs)));
  } catch {
    // 存储满 / 被禁用：本次会话仍按内存里的 prefs 工作，不影响体验。
  }
}

/* ============================================================
   2. 音色列表 / 默认音色
   ============================================================ */

export type PetVoiceOption = {
  uri: string;
  name: string;
  lang: string;
  local: boolean;
  female: boolean;
};

/**
 * 好听的默认中文女声（按顺序挑，命中即用）。
 * macOS：Tingting（本机实测，zh-CN / 本地）；Windows：晓晓 / 慧慧 / 瑶瑶；
 * Chrome：Google 普通话；另兜底其它常见中文女名。
 */
const PREFERRED_FEMALE_HINTS: readonly string[] = [
  "tingting",
  "ting-ting",
  "婷婷",
  "meijia",
  "mei-jia",
  "美佳",
  "xiaoxiao",
  "晓晓",
  "huihui",
  "慧慧",
  "yaoyao",
  "瑶瑶",
  "xiaoyi",
  "晓伊",
  "xiaochen",
  "晓辰",
  "xiaohan",
  "晓涵",
  "xiaomeng",
  "晓梦",
  "xiaoxuan",
  "晓萱",
  "yating",
  "雅婷",
  "zhiyu",
  "语舒",
  "yushu",
  "google 普通话",
  "google普通话",
  "google 國語",
  "google國語",
  "sinji",
  "善怡",
];

/**
 * 默认中文男声（按顺序挑，命中即用）。
 * 本机实测 macOS：Rocko / Reed / Grandpa / Eddy（另有 Thomas / Xander 等）；
 * Windows / Chrome 常见中文男声（云希 / 云健 / 云扬 / 云野 / 康康）与「男声」字样兜底。
 */
const PREFERRED_MALE_HINTS: readonly string[] = [
  "rocko",
  "reed",
  "grandpa",
  "eddy",
  "thomas",
  "xander",
  "yunxi",
  "云希",
  "yunjian",
  "云健",
  "yunyang",
  "云扬",
  "yunye",
  "云野",
  "kangkang",
  "康康",
  "男声",
  "男性",
];

/** 名称启发式：命中这些就是女声（宁可保守，认不出的算非女声）。 */
const FEMALE_HINTS: readonly string[] = [
  ...PREFERRED_FEMALE_HINTS,
  "female",
  "woman",
  "女声",
  "女性",
  "女生",
  "samantha",
  "victoria",
  "karen",
  "moira",
  "tessa",
  "fiona",
  "serena",
  "allison",
  "ava",
  "susan",
  "zoe",
  "lily",
  "catherine",
  "emma",
  "amy",
  "joanna",
  "salli",
  "kendra",
  "kimberly",
  "ivy",
  "nicole",
  "olivia",
  "aria",
  "jenny",
  "michelle",
  "monica",
  "paulina",
  "google us english",
  "google uk english female",
  // 本机 macOS 中文 / 多语女声（spec §十六 实测清单）。
  "flo",
  "grandma",
  "sandy",
  "shelley",
];

/** 明确男声（Aaron / Rocko / Reed 等），用于 female 启发式纠偏与男版挑音色。 */
const MALE_HINTS: readonly string[] = [
  ...PREFERRED_MALE_HINTS,
  "male",
  "男声",
  "男性",
  "男生",
  "aaron",
  "alex",
  "daniel",
  "fred",
  "rishi",
  "thomas",
  "mark",
  "james",
  "david",
  "george",
  "oliver",
  "xander",
  "diego",
  "jorge",
  "juan",
  "carlos",
  "albert",
  "bad news",
  "bahh",
  "bells",
  "boing",
  "bruce",
  "ralph",
  "junior",
  "wobble",
  "deranged",
  "hysterical",
  "zarvox",
  "trinoids",
  "whisper",
  "yosemite",
  "otto",
  "grandpa",
  "rocko",
];

/** 明确写「女」的字样优先（英文 Female 里也含 male 子串，必须先判女再判男）。 */
const STRONG_FEMALE_HINTS: readonly string[] = ["female", "woman", "女声", "女性", "女生"];

function isFemaleVoiceName(name: string): boolean {
  const lower = name.toLowerCase();
  if (STRONG_FEMALE_HINTS.some((hint) => lower.includes(hint))) return true;
  if (MALE_HINTS.some((hint) => lower.includes(hint))) return false;
  return FEMALE_HINTS.some((hint) => lower.includes(hint));
}

function isChineseLang(lang: string, name = ""): boolean {
  const lowerLang = lang.toLowerCase();
  if (lowerLang.startsWith("zh")) return true;
  if (lowerLang.startsWith("yue")) return true;
  const lowerName = name.toLowerCase();
  return (
    lowerName.includes("中文") ||
    lowerName.includes("普通话") ||
    lowerName.includes("國語") ||
    lowerName.includes("国语") ||
    lowerName.includes("粤语") ||
    lowerName.includes("粵語") ||
    lowerName.includes("chinese")
  );
}

function isChineseOption(option: PetVoiceOption): boolean {
  return isChineseLang(option.lang, option.name);
}

function voiceUriOf(voice: SpeechSynthesisVoice): string {
  const uri = (voice.voiceURI ?? "").trim();
  if (uri) return uri;
  return `${voice.name ?? ""}::${voice.lang ?? ""}`;
}

function mapVoice(voice: SpeechSynthesisVoice): PetVoiceOption {
  const name = (voice.name ?? "").trim() || "系统音色";
  const lang = (voice.lang ?? "").trim();
  return {
    uri: voiceUriOf(voice),
    name,
    lang,
    local: voice.localService !== false,
    female: isFemaleVoiceName(name),
  };
}

/** 中文优先 → 女声优先 → 本地优先 → 名称稳定排序（列表里分组也按这个顺序）。 */
function compareVoiceOptions(a: PetVoiceOption, b: PetVoiceOption): number {
  const cnA = isChineseOption(a) ? 0 : 1;
  const cnB = isChineseOption(b) ? 0 : 1;
  if (cnA !== cnB) return cnA - cnB;
  const femaleA = a.female ? 0 : 1;
  const femaleB = b.female ? 0 : 1;
  if (femaleA !== femaleB) return femaleA - femaleB;
  const localA = a.local ? 0 : 1;
  const localB = b.local ? 0 : 1;
  if (localA !== localB) return localA - localB;
  return a.name.localeCompare(b.name, "zh-Hans-CN");
}

function synthNow(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  const synth = window.speechSynthesis;
  if (!synth || typeof synth.speak !== "function" || typeof synth.getVoices !== "function") {
    return null;
  }
  return synth;
}

export function ttsSupported(): boolean {
  return synthNow() !== null;
}

/**
 * 列系统音色：Chromium 首次 getVoices() 可能是空的，要等 `voiceschanged`
 * （最多 1.5s，避免设置面板一直转圈）。返回稳定排序：中文优先、女性优先、本地优先。
 */
export function listPetVoices(): Promise<PetVoiceOption[]> {
  const synth = synthNow();
  if (!synth) return Promise.resolve([]);

  return new Promise<PetVoiceOption[]>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const read = (): PetVoiceOption[] => {
      let voices: SpeechSynthesisVoice[] = [];
      try {
        voices = synth.getVoices() ?? [];
      } catch {
        voices = [];
      }
      return voices.map(mapVoice).sort(compareVoiceOptions);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      try {
        synth.removeEventListener("voiceschanged", onVoicesChanged);
      } catch {
        // 某些实现不支持 removeEventListener，忽略即可。
      }
      resolve(read());
    };

    const onVoicesChanged = () => {
      if (read().length > 0) finish();
    };

    try {
      synth.addEventListener("voiceschanged", onVoicesChanged);
    } catch {
      // 不支持事件时只靠 1.5s 兜底。
    }

    if (read().length > 0) {
      finish();
      return;
    }
    timer = setTimeout(finish, 1500);
  });
}

/**
 * 按助手性别挑默认音色（spec §十六）：
 * - female（默认，兼容旧调用）：中文女声优先（Tingting / Meijia / 晓晓…）→ 其它中文女声 → 任意中文 → null；
 * - male：中文男声优先（Rocko / Reed / Grandpa / Eddy…）→ 其它非女声中文 → 任意中文 → null；
 * - 没有任何中文音色时返回 null，交给浏览器默认音色（spec 的「再默认音色」）。
 */
export function pickDefaultVoice(
  voices: PetVoiceOption[],
  gender: PetAssistantGender = "female",
): PetVoiceOption | null {
  if (!voices.length) return null;
  const chinese = voices.filter(isChineseOption);
  if (!chinese.length) return null;

  const preferred = gender === "male" ? PREFERRED_MALE_HINTS : PREFERRED_FEMALE_HINTS;
  for (const hint of preferred) {
    const hit = chinese.find((voice) => {
      const lowerName = voice.name.toLowerCase();
      const lowerUri = voice.uri.toLowerCase();
      return lowerName.includes(hint) || lowerUri.includes(hint);
    });
    if (hit) return hit;
  }
  const gendered =
    gender === "male"
      ? chinese.filter((voice) => !voice.female)
      : chinese.filter((voice) => voice.female);
  if (gendered.length) return gendered[0];
  return chinese[0];
}

/* ============================================================
   3. TTS：朗读 / 停止 / 是否在说
   ============================================================ */

type SpeakHandlers = {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
};

let currentUtterance: SpeechSynthesisUtterance | null = null;
let currentHandlers: SpeakHandlers | null = null;
let speakingFlag = false;

export function isPetSpeaking(): boolean {
  return speakingFlag;
}

/** 取消并清引用：先摘回调，避免 cancel 触发的 onend/onerror 回流把状态机打乱。 */
export function stopPetSpeech(): void {
  currentHandlers = null;
  currentUtterance = null;
  speakingFlag = false;
  const synth = synthNow();
  if (!synth) return;
  try {
    synth.cancel();
  } catch {
    // 某些实现 cancel 会抛，忽略。
  }
}

function findUtteranceVoice(
  synth: SpeechSynthesis,
  prefs: PetVoicePrefs,
): SpeechSynthesisVoice | null {
  let voices: SpeechSynthesisVoice[] = [];
  try {
    voices = synth.getVoices() ?? [];
  } catch {
    return null;
  }
  if (!voices.length) return null;

  if (prefs.voiceURI) {
    const exact = voices.find((voice) => voiceUriOf(voice) === prefs.voiceURI);
    if (exact) return exact;
  }
  // 没有指定 / 指定音色已经不在系统里：按助手性别自动挑中文音色（旧设置缺省女声）。
  const gender: PetAssistantGender = prefs.gender === "male" ? "male" : "female";
  const picked = pickDefaultVoice(voices.map(mapVoice), gender);
  if (!picked) return null;
  return voices.find((voice) => voiceUriOf(voice) === picked.uri) ?? null;
}

/**
 * 朗读一句话（先取消上一条）。不支持 TTS 时通过 handlers.onError 给中文原因，
 * 不抛异常，不出现假按钮。
 */
export function speakPetText(
  text: string,
  prefs: PetVoicePrefs,
  handlers: SpeakHandlers = {},
): void {
  const content = (text ?? "").trim();
  if (!content) {
    handlers.onError?.("没有要朗读的内容");
    return;
  }
  // 全局静音：pref 里 enabled=false 时直接跳过朗读（桌宠菜单一键静音开关）。
  if (!prefs.enabled) {
    handlers.onError?.("已静音");
    return;
  }
  const synth = synthNow();
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
    handlers.onError?.("当前浏览器不支持语音朗读");
    return;
  }

  // 先取消上一条（旧回调已经摘掉，不会回流出 onEnd）。
  stopPetSpeech();

  const utterance = new SpeechSynthesisUtterance(content);
  utterance.lang = "zh-CN";
  utterance.rate = clampNumber(prefs.rate, RATE_MIN, RATE_MAX, DEFAULT_VOICE_PREFS.rate);
  utterance.pitch = clampNumber(prefs.pitch, PITCH_MIN, PITCH_MAX, DEFAULT_VOICE_PREFS.pitch);
  const voice = findUtteranceVoice(synth, prefs);
  if (voice) {
    try {
      utterance.voice = voice;
      if (!utterance.lang) utterance.lang = voice.lang || "zh-CN";
    } catch {
      // 个别浏览器不允许改 voice，退回默认音色。
    }
  }

  const settle = () => {
    if (currentUtterance !== utterance) return false;
    currentUtterance = null;
    currentHandlers = null;
    speakingFlag = false;
    return true;
  };

  utterance.onstart = () => {
    if (currentUtterance !== utterance) return;
    speakingFlag = true;
    currentHandlers?.onStart?.();
  };
  utterance.onend = () => {
    if (!settle()) return;
    handlers.onEnd?.();
  };
  utterance.onerror = (event) => {
    const reason = (event as SpeechSynthesisErrorEvent | undefined)?.error ?? "";
    if (!settle()) return;
    // cancel / interrupted 是我们自己 stop 的，不算错误。
    if (reason === "canceled" || reason === "interrupted") return;
    handlers.onError?.("朗读失败，换一个音色试试");
  };

  currentUtterance = utterance;
  currentHandlers = handlers;
  try {
    synth.speak(utterance);
  } catch {
    settle();
    handlers.onError?.("朗读失败，换一个音色试试");
  }
}

/* ============================================================
   4. 麦克风录音
   ============================================================ */

export type MicSession = {
  stop(): Promise<Blob>;
  cancel(): void;
  getLevel(): number;
};

const MIC_DEFAULT_MAX_MS = 10_000;
const MIC_DEFAULT_SILENCE_MS = 1600;
const MIC_LEVEL_INTERVAL_MS = 80;
/** 归一化后的 RMS 低于这个值算「没说话」（正常说话约 0.03–0.2）。 */
const MIC_SILENCE_THRESHOLD = 0.02;

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function pickRecorderMime(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return null;
  }
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      // 忽略，试下一个。
    }
  }
  return null;
}

/** 常见 getUserMedia 错误 → 中文可读（spec §15.5 降级验收）。 */
function micErrorMessage(error: unknown): string {
  const name =
    error instanceof DOMException
      ? error.name
      : typeof error === "object" && error && "name" in error
        ? String((error as { name?: unknown }).name ?? "")
        : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "麦克风被拒绝";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "没有找到麦克风";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "麦克风被占用，关掉其它录音应用再试";
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return "麦克风不支持当前录音设置";
  }
  if (name === "NotSupportedError") {
    return "当前浏览器不支持麦克风录音";
  }
  return "麦克风打开失败，请重试";
}

/** AnalyserNode → 0..1 的 RMS 音量（优先 float 数据，老浏览器退回 byte 数据）。 */
function readAnalyserLevel(analyser: AnalyserNode, buffer: Float32Array<ArrayBuffer> | null): number {
  let sum = 0;
  let count = 0;
  if (buffer && typeof analyser.getFloatTimeDomainData === "function") {
    try {
      analyser.getFloatTimeDomainData(buffer);
      for (let i = 0; i < buffer.length; i += 1) sum += buffer[i] * buffer[i];
      count = buffer.length;
    } catch {
      count = 0;
    }
  }
  if (count === 0) {
    const bytes = new Uint8Array(analyser.fftSize);
    try {
      analyser.getByteTimeDomainData(bytes);
    } catch {
      return 0;
    }
    for (let i = 0; i < bytes.length; i += 1) {
      const v = (bytes[i] - 128) / 128;
      sum += v * v;
    }
    count = bytes.length;
  }
  if (!count) return 0;
  const rms = Math.sqrt(sum / count);
  if (!Number.isFinite(rms)) return 0;
  return Math.max(0, Math.min(1, rms));
}

/**
 * 打开一段麦克风会话：getUserMedia → MediaRecorder 录音 + AnalyserNode 音量。
 * - 连续静音 silenceMs（默认 1.6s）或超过 maxMs（默认 10s）自动停并触发 onAutoStop；
 * - `stop()` resolve Blob，`cancel()` 丢弃；两者都保证 track.stop() + AudioContext 关闭 + 清定时器；
 * - 失败抛带中文 message 的 Error（NotAllowedError → 「麦克风被拒绝」等）。
 */
export async function startMicSession(options: {
  maxMs?: number;
  silenceMs?: number;
  onLevel?: (level: number) => void;
  onAutoStop?: () => void;
} = {}): Promise<MicSession> {
  const maxMs = clampNumber(options.maxMs, 1000, 60_000, MIC_DEFAULT_MAX_MS);
  const silenceMs = clampNumber(options.silenceMs, 300, maxMs, MIC_DEFAULT_SILENCE_MS);

  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前浏览器不支持麦克风");
  }
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    throw new Error("麦克风需要 HTTPS 地址才能使用");
  }
  if (typeof MediaRecorder === "undefined") {
    throw new Error("当前浏览器不支持麦克风录音");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
  } catch (error) {
    throw new Error(micErrorMessage(error));
  }

  const chunks: BlobPart[] = [];
  let mimeType = "";
  let finalized = false;
  let canceled = false;
  let stopping = false;
  let ended = false;
  let level = 0;
  let cleanupDone = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let poller: ReturnType<typeof setInterval> | null = null;

  const stopTracks = () => {
    try {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // 忽略单条 track 的异常。
        }
      });
    } catch {
      // 忽略。
    }
  };

  let recorder: MediaRecorder;
  try {
    const preferred = pickRecorderMime();
    try {
      recorder = preferred
        ? new MediaRecorder(stream, { mimeType: preferred })
        : new MediaRecorder(stream);
    } catch {
      // Safari/iOS 接受哪些 mimeType 不一样，退回浏览器默认。
      recorder = new MediaRecorder(stream);
    }
    mimeType = (recorder.mimeType || preferred || "audio/webm").split(";")[0];
  } catch {
    stopTracks();
    throw new Error("当前浏览器不支持麦克风录音");
  }

  let audioContext: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let analyserBuffer: Float32Array<ArrayBuffer> | null = null;
  const AudioCtor = audioContextCtor();
  if (AudioCtor) {
    try {
      audioContext = new AudioCtor();
      const source = audioContext.createMediaStreamSource(stream);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      source.connect(analyser);
      analyserBuffer = new Float32Array(analyser.fftSize);
    } catch {
      // 拿不到音量不影响录音本身（静音检测退化为只靠最长时长）。
      analyser = null;
      analyserBuffer = null;
    }
  }

  let resolveBlob: ((blob: Blob) => void) | null = null;
  const blobPromise = new Promise<Blob>((resolve) => {
    resolveBlob = resolve;
  });

  const cleanup = () => {
    if (cleanupDone) return;
    cleanupDone = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (poller !== null) {
      clearInterval(poller);
      poller = null;
    }
    if (audioContext) {
      try {
        void audioContext.close().catch(() => undefined);
      } catch {
        // 忽略。
      }
      audioContext = null;
    }
    stopTracks();
  };

  const finalize = () => {
    if (finalized) return;
    finalized = true;
    cleanup();
    try {
      resolveBlob?.(new Blob(chunks, { type: mimeType || "audio/webm" }));
    } catch {
      resolveBlob?.(new Blob([], { type: "audio/webm" }));
    }
    resolveBlob = null;
  };

  const autoStop = () => {
    try {
      options.onAutoStop?.();
    } catch {
      // 调用方回调异常不影响收尾。
    }
  };

  const stopInternal = () => {
    if (stopping) return;
    stopping = true;
    ended = true;
    try {
      if (recorder.state !== "inactive") recorder.stop();
      else finalize();
    } catch {
      finalize();
    }
    cleanup();
  };

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => finalize();
  recorder.onerror = () => finalize();

  try {
    recorder.start();
  } catch {
    cleanup();
    throw new Error("麦克风打开失败，请重试");
  }

  let silenceAccum = 0;
  let lastTick = 0;
  if (analyser) {
    const analyserNode = analyser;
    const buffer = analyserBuffer;
    poller = setInterval(() => {
      if (ended) return;
      try {
        level = readAnalyserLevel(analyserNode, buffer);
      } catch {
        level = 0;
      }
      const now = Date.now();
      const delta = lastTick ? now - lastTick : MIC_LEVEL_INTERVAL_MS;
      lastTick = now;
      if (level < MIC_SILENCE_THRESHOLD) silenceAccum += delta;
      else silenceAccum = 0;
      try {
        options.onLevel?.(level);
      } catch {
        // 回调异常忽略。
      }
      if (!ended && silenceAccum >= silenceMs) {
        stopInternal();
        autoStop();
      }
    }, MIC_LEVEL_INTERVAL_MS);
  }

  timer = setTimeout(() => {
    if (ended) return;
    stopInternal();
    autoStop();
  }, maxMs);

  return {
    stop(): Promise<Blob> {
      if (canceled) return Promise.reject(new Error("录音已取消"));
      stopInternal();
      return blobPromise;
    },
    cancel(): void {
      if (canceled) return;
      canceled = true;
      stopInternal();
      // 丢弃结果：确保 promise 有落点，避免调用方悬空。
      void blobPromise.then(
        () => undefined,
        () => undefined,
      );
    },
    getLevel(): number {
      return Math.max(0, Math.min(1, level));
    },
  };
}

/* ============================================================
   5. 语音识别（复用聊天语音输入链路）
   ============================================================ */

/** 转成文字：blobToWav 由 asr.ts 内部处理；没识别出内容时抛中文提示。 */
export async function transcribePetAudio(blob: Blob): Promise<string> {
  let result: { text?: string; lang?: string; engine?: string };
  try {
    result = await transcribeRecording(blob, { lang: "zh-CN" });
  } catch (error) {
    if (error instanceof Error && error.message) throw error;
    throw new Error("语音识别暂时不可用，改用文字吧");
  }
  const text = (result?.text ?? "").trim();
  if (!text) throw new Error("没有听清，再说一次？");
  return text;
}

/* ============================================================
   6. 本地命令解析（纯函数）
   ============================================================ */

export type PetVoiceIntent =
  | "greet"
  | "time"
  | "messages"
  | "reminders"
  | "reply"
  | "ai"
  | "sleep"
  | "hide"
  | "compliment"
  | "unknown";

/**
 * 把「我在听」识别出的原话映射成本地意图（不烧模型、不新增接口）。
 *
 * 匹配顺序按「动作优先级」排列：睡觉 / 隐藏 > 帮回复 > 提醒 > 时间 > 消息 >
 * AI > 夸奖 > 打招呼；先说动作再说其它时以动作为准。多说几句 / 中英混说 /
 * 带标点都靠「去标点后包含」+ 英文短语正则覆盖。
 */
export function parsePetVoiceCommand(text: string): { intent: PetVoiceIntent } {
  const lower = (text ?? "").toLowerCase().trim();
  // 保留空格（英文短语要用），去掉中英文标点 / 符号。
  const flat = lower
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!flat) return { intent: "unknown" };

  const hit = (...patterns: RegExp[]): boolean => patterns.some((pattern) => pattern.test(flat));

  // 睡吧 / 安静 / 别吵：让它休息（优先级最高，避免「谢谢，去睡吧」被当夸奖）。
  if (
    hit(
      /睡/,
      /安静/,
      /别吵/,
      /闭嘴/,
      /(休息|歇会|眯一会)/,
      /\b(sleep|go to bed|be quiet|quiet|shut up|rest)\b/,
    )
  ) {
    return { intent: "sleep" };
  }

  // 藏起来 / 消失
  if (hit(/藏起来/, /消失/, /躲起来/, /别出现/, /\b(hide|disappear|go away|vanish)\b/)) {
    return { intent: "hide" };
  }

  // 帮我回复 / 怎么回
  if (
    hit(
      /(帮我|替我|帮忙)?回(一下|一句|个|复)/,
      /怎么回/,
      /回复/,
      /回复一下/,
      /(how (do|to|should) i )?reply|reply to|how to answer/,
      /answer (her|him|them)/,
    )
  ) {
    return { intent: "reply" };
  }

  // 提醒 / 闹钟
  if (hit(/提醒/, /闹钟/, /到点/, /定时/, /\b(reminder|remind|alarm)\b/)) {
    return { intent: "reminders" };
  }

  // 现在几点 / 时间
  if (
    hit(
      /几点/,
      /时间/,
      /什么时间/,
      /时间卡/,
      /\btime\b/,
      /\bwhat time\b/,
      /\bcurrent time\b/,
      /\bclock\b/,
    )
  ) {
    return { intent: "time" };
  }

  // 谁找我 / 未读消息
  if (
    hit(
      /谁找/,
      /找我/,
      /有没有人/,
      /有人(发|找|来)/,
      /(发|来)(了)?(消息|信息|微信)/,
      /(消息|信息|未读)/,
      /\b(message|messages|unread|who texted|who messaged|any news)\b/,
      /\b(anyone|anybody) (message|text|call)/,
    )
  ) {
    return { intent: "messages" };
  }

  // 找 AI / 问 AI / 聊天
  if (
    hit(
      /(找|问|叫|打开|呼叫)\s*ai/,
      /助手/,
      /聊天/,
      /\bai\b/,
      /\bassistant\b/,
      /\bchat\b/,
      /\bgpt\b/,
    )
  ) {
    return { intent: "ai" };
  }

  // 你真好看 / 好可爱 / 谢谢你
  if (
    hit(
      /好看/,
      /可爱/,
      /漂亮/,
      /真棒/,
      /聪明/,
      /厉害/,
      /谢谢/,
      /感谢/,
      /爱你/,
      /喜欢你/,
      /\b(beautiful|pretty|cute|awesome|great|thank|thanks|love you|good girl)\b/,
    )
  ) {
    return { intent: "compliment" };
  }

  // 你好 / 在吗
  if (
    hit(
      /你好/,
      /您好/,
      /在吗/,
      /在不在/,
      /嗨/,
      /哈喽/,
      /早上好/,
      /中午好/,
      /下午好/,
      /晚上好/,
      /早安/,
      /晚安/,
      /\b(hello|hi|hey|morning|good evening|good afternoon)\b/,
    )
  ) {
    return { intent: "greet" };
  }

  return { intent: "unknown" };
}
