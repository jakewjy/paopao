/**
 * 自定义新消息提示音：本机音效库 + Web Audio 播放。
 *
 * 用户要求：「加入可以自己添加提示音功能」——把「新消息到达」的提示音
 * 换成自己从本机选的音频文件（不需要上传服务器）。
 *
 * 设计：
 * - 音频文件存在浏览器 IndexedDB（`paopao-message-sounds`），只存本机、不联网；
 * - 当前选中的提示音 id 存在通知设置 `paopao:notification-prefs.customSoundId`，
 *   跟着「提示音」开关一起生效；
 * - 播放用 Web Audio：文件先 decode 成 AudioBuffer（缓存），消息到达时同步起播，
 *   避免临时解码导致提示音晚到；只播一次，超过 10 秒淡出，防止长音频盖住聊天；
 * - 播放不了（自动播放被拦、格式解不了、文件被删）时返回 false，调用方让系统
 *   通知声音兜底，保证至少有一种提醒；
 * - 页面在后台（切标签页/窗口失焦/桌面版窗口收起）也能播：AudioContext 在
 *   用户手势里解锁，桌面版由主进程 autoplayPolicy 放行。
 */

export type MessageSound = {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** 音频时长（秒，保留 1 位小数）。 */
  duration: number;
  createdAt: number;
};

/** 单个文件大小上限：2MB 足够放几秒到几十秒的提示音。 */
export const MAX_SOUND_BYTES = 2 * 1024 * 1024;
/** 最多保存几个自定义提示音。 */
export const MAX_SOUNDS = 6;
/** 音效库总大小上限，避免把浏览器存储塞满。 */
export const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
/** 音频时长上限：超过 30 秒的不适合当提示音。 */
export const MAX_SOUND_SECONDS = 30;
/** 实际播放上限：最长 10 秒，到点淡出。 */
export const PLAY_LIMIT_SECONDS = 10;
/** 文件选择框的 accept：常见音频格式 + 扩展名兜底（有些系统 file.type 为空）。 */
export const MESSAGE_SOUND_ACCEPT =
  "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.webm";

const AUDIO_EXTENSIONS = [
  "mp3",
  "wav",
  "m4a",
  "aac",
  "ogg",
  "oga",
  "opus",
  "flac",
  "webm",
];

const DB_NAME = "paopao-message-sounds";
const STORE_NAME = "sounds";
const DB_VERSION = 1;

type StoredSound = MessageSound & { blob: Blob };

export function messageSoundsSupported(): boolean {
  return typeof indexedDB !== "undefined";
}

/**
 * 本地存储是否真的可用：有些浏览器（无痕 / 禁用了存储）看得到 indexedDB，
 * 但 open 会失败。这种情况不能把用户已选的提示音当成「被删除」清掉。
 */
let storageBroken = false;

export function messageSoundsStorageUsable(): boolean {
  return messageSoundsSupported() && !storageBroken;
}

// ---------------------------------------------------------------------------
// IndexedDB 音效库
// ---------------------------------------------------------------------------

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      storageBroken = true;
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    // 无痕模式 / 禁用本地存储 / 版本冲突：当成「不支持」处理，界面给提示；
    // 记下 storageBroken，避免面板把「打不开库」误判成「用户删了提示音」。
    request.onerror = () => {
      storageBroken = true;
      resolve(null);
    };
    request.onblocked = () => {
      storageBroken = true;
      resolve(null);
    };
  });
  return dbPromise;
}

function readAllSounds(db: IDBDatabase): Promise<StoredSound[]> {
  return new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => {
        resolve(((request.result as StoredSound[] | undefined) ?? []).slice());
      };
      request.onerror = () => {
        reject(request.error ?? new Error("读取本地提示音失败"));
      };
    } catch (error) {
      reject(error instanceof Error ? error : new Error("读取本地提示音失败"));
    }
  });
}

function getSoundRecord(
  db: IDBDatabase,
  id: string,
): Promise<StoredSound | undefined> {
  return new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(id);
      request.onsuccess = () => resolve(request.result as StoredSound | undefined);
      request.onerror = () => {
        reject(request.error ?? new Error("读取本地提示音失败"));
      };
    } catch (error) {
      reject(error instanceof Error ? error : new Error("读取本地提示音失败"));
    }
  });
}

function putSoundRecord(db: IDBDatabase, record: StoredSound): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const request = transaction.objectStore(STORE_NAME).put(record);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error("保存提示音失败"));
    } catch (error) {
      reject(error instanceof Error ? error : new Error("保存提示音失败"));
    }
  });
}

function removeSoundRecord(db: IDBDatabase, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const request = transaction.objectStore(STORE_NAME).delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error("删除提示音失败"));
    } catch (error) {
      reject(error instanceof Error ? error : new Error("删除提示音失败"));
    }
  });
}

function toMeta({ blob: _blob, ...meta }: StoredSound): MessageSound {
  return meta;
}

/** 读出所有自定义提示音（按添加时间倒序，新的在前）。 */
export async function listMessageSounds(): Promise<MessageSound[]> {
  const db = await openDb();
  if (!db) return [];
  const all = await readAllSounds(db);
  return all
    .sort((left, right) => right.createdAt - left.createdAt)
    .map((record) => toMeta(record));
}

// ---------------------------------------------------------------------------
// 解码与播放
// ---------------------------------------------------------------------------

let audioContext: AudioContext | null = null;
let currentSource: AudioBufferSourceNode | null = null;
const bufferCache = new Map<string, AudioBuffer>();
const decoding = new Map<string, Promise<AudioBuffer>>();

function audioContextCtor(): typeof AudioContext | null {
  const candidate = window as Window & {
    webkitAudioContext?: typeof AudioContext;
  };
  return window.AudioContext ?? candidate.webkitAudioContext ?? null;
}

function ensureAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  try {
    audioContext = new Ctor();
  } catch {
    return null;
  }
  return audioContext;
}

/**
 * 特效音效（effectSounds.ts）复用同一个 AudioContext：
 * 浏览器对并发 AudioContext 数量有限制（iOS Safari 约 4 个），
 * 提示音和特效音共用一个上下文最稳。
 */
export function getSharedAudioContext(): AudioContext | null {
  return ensureAudioContext();
}

/** 浏览器的自动播放策略要求先有用户手势；点任何按钮/输入都会走到这里解锁。 */
function unlockAudio(): void {
  const ctx = ensureAudioContext();
  if (ctx?.state === "suspended") {
    void ctx.resume().catch(() => undefined);
  }
}

async function decodeSoundBuffer(id: string, blob: Blob): Promise<AudioBuffer> {
  const cached = bufferCache.get(id);
  if (cached) return cached;
  const pending = decoding.get(id);
  if (pending) return pending;
  const task = (async () => {
    const ctx = ensureAudioContext();
    if (!ctx) throw new Error("当前浏览器不支持播放提示音");
    const data = await blob.arrayBuffer();
    const buffer = await ctx.decodeAudioData(data);
    bufferCache.set(id, buffer);
    return buffer;
  })();
  decoding.set(id, task);
  try {
    return await task;
  } finally {
    decoding.delete(id);
  }
}

function stopPlayback(): void {
  const current = currentSource;
  currentSource = null;
  if (!current) return;
  try {
    current.onended = null;
    current.stop();
    current.disconnect();
  } catch {
    // 已经播完/断开时忽略。
  }
}

/**
 * 播放一个已解码的 AudioBuffer：只播一次，超过 10 秒淡出。
 * 返回 false 表示这次没有真的发出声音（调用方让系统通知声音兜底）。
 */
function startBuffer(buffer: AudioBuffer): boolean {
  const ctx = ensureAudioContext();
  if (!ctx) return false;
  // 只有 running 才算「会响」；suspended 时即使 resume() 成功也可能错过这次提醒，
  // 让系统通知声音兜底更稳。
  if (ctx.state !== "running") {
    void ctx.resume().catch(() => undefined);
    return false;
  }
  try {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(1, ctx.currentTime);
    gain.connect(ctx.destination);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(gain);
    const limit = Math.min(
      Math.max(0.1, buffer.duration),
      PLAY_LIMIT_SECONDS,
    );
    if (buffer.duration > limit) {
      const fadeStart = ctx.currentTime + Math.max(0.05, limit - 0.35);
      gain.gain.setValueAtTime(1, fadeStart);
      gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + limit);
      node.start(0, 0, limit);
    } else {
      node.start();
    }
    node.onended = () => {
      try {
        node.disconnect();
        gain.disconnect();
      } catch {
        // 已经断开时忽略。
      }
      if (currentSource === node) currentSource = null;
    };
    stopPlayback();
    currentSource = node;
    return true;
  } catch {
    return false;
  }
}

/** 把某个提示音解码进内存缓存（选择/启动时调用，消息到达时就能同步起播）。 */
export function preloadMessageSound(id: string | null): Promise<void> {
  if (!id) return Promise.resolve();
  const task = (async () => {
    const db = await openDb();
    if (!db) return;
    const record = await getSoundRecord(db, id);
    if (!record) {
      bufferCache.delete(id);
      return;
    }
    await decodeSoundBuffer(id, record.blob);
  })();
  return task.catch(() => undefined);
}

/**
 * 新消息到达时调用：同步播放缓存的提示音。
 * 返回 true = 自定义提示音已经开始播放（系统通知可以静音，避免双声）；
 * 返回 false = 这次没播（未选择/被开关关闭/没缓存/音频不可用），系统提示音兜底。
 */
export function playMessageSound(
  id: string | null | undefined,
  enabled = true,
): boolean {
  if (!enabled || !id) return false;
  const buffer = bufferCache.get(id);
  if (!buffer) {
    void preloadMessageSound(id);
    return false;
  }
  return startBuffer(buffer);
}

/** 设置面板里的「试听」：需要在用户手势里调用。 */
export async function previewMessageSound(id: string): Promise<boolean> {
  const db = await openDb();
  if (!db) throw new Error("当前浏览器不支持播放提示音");
  const record = await getSoundRecord(db, id);
  if (!record) throw new Error("这个提示音已经被删掉了");
  const ctx = ensureAudioContext();
  if (!ctx) throw new Error("当前浏览器不支持播放提示音");
  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => undefined);
  }
  const buffer = await decodeSoundBuffer(id, record.blob);
  return startBuffer(buffer);
}

export function stopMessageSound(): void {
  stopPlayback();
}

// ---------------------------------------------------------------------------
// 添加 / 删除
// ---------------------------------------------------------------------------

function isAudioFile(file: File): boolean {
  if (file.type.startsWith("audio/")) return true;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return AUDIO_EXTENSIONS.includes(extension);
}

function cleanSoundName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? raw;
  const trimmed = base.replace(/\s+/g, " ").trim();
  const chars = [...(trimmed || "我的提示音")];
  return chars.length > 48 ? `${chars.slice(0, 47).join("")}…` : chars.join("");
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

/** 从本机文件添加一个提示音；校验格式/大小/时长/数量后写入 IndexedDB。 */
export async function addMessageSound(file: File): Promise<MessageSound> {
  if (!isAudioFile(file)) {
    throw new Error("请选择音频文件（mp3 / wav / m4a / ogg 等）");
  }
  if (file.size <= 0) {
    throw new Error("这个文件是空的，换一个音频吧");
  }
  if (file.size > MAX_SOUND_BYTES) {
    throw new Error(
      `提示音不能超过 ${formatMegabytes(MAX_SOUND_BYTES)}（当前 ${formatMegabytes(file.size)}）`,
    );
  }
  const db = await openDb();
  if (!db) {
    throw new Error(
      "当前浏览器不支持保存自定义提示音（无痕模式或禁用了本地存储）",
    );
  }
  const existing = await readAllSounds(db);
  if (existing.length >= MAX_SOUNDS) {
    throw new Error(`最多保存 ${MAX_SOUNDS} 个提示音，先删掉一个再添加`);
  }
  const used = existing.reduce((sum, item) => sum + item.size, 0);
  if (used + file.size > MAX_TOTAL_BYTES) {
    throw new Error("自定义提示音总大小超过 10MB，先删掉几个再添加");
  }

  const id = `sound_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  let buffer: AudioBuffer;
  try {
    buffer = await decodeSoundBuffer(id, file);
  } catch {
    bufferCache.delete(id);
    throw new Error("浏览器无法解码这个音频，请换 mp3 / wav / m4a / ogg");
  }
  if (buffer.duration > MAX_SOUND_SECONDS) {
    bufferCache.delete(id);
    throw new Error(
      `提示音最长 ${MAX_SOUND_SECONDS} 秒（当前 ${Math.ceil(buffer.duration)} 秒）`,
    );
  }

  const meta: MessageSound = {
    id,
    name: cleanSoundName(file.name),
    mime: file.type || "audio/mpeg",
    size: file.size,
    duration: Math.round(buffer.duration * 10) / 10,
    createdAt: Date.now(),
  };
  try {
    await putSoundRecord(db, { ...meta, blob: file });
  } catch (error) {
    bufferCache.delete(id);
    const message = error instanceof Error ? error.message : "";
    if (/quota|storage/i.test(message)) {
      throw new Error("本机存储空间不足，删掉几个提示音再试");
    }
    throw new Error("保存提示音失败，请重试");
  }
  // 解码结果保留在缓存里，选中后马上下一条消息就能直接用。
  bufferCache.set(id, buffer);
  return meta;
}

export async function deleteMessageSound(id: string): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error("当前浏览器不支持删除本地提示音");
  bufferCache.delete(id);
  await removeSoundRecord(db, id);
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

let initialized = false;
let disposers: Array<() => void> = [];

export function initMessageSounds(): () => void {
  if (initialized) return disposeMessageSounds;
  initialized = true;
  const unlock = () => unlockAudio();
  document.addEventListener("pointerdown", unlock, true);
  document.addEventListener("keydown", unlock, true);
  document.addEventListener("touchstart", unlock, { capture: true, passive: true });
  disposers.push(() => {
    document.removeEventListener("pointerdown", unlock, true);
    document.removeEventListener("keydown", unlock, true);
    document.removeEventListener("touchstart", unlock, true);
  });
  return disposeMessageSounds;
}

export function disposeMessageSounds(): void {
  if (!initialized) return;
  initialized = false;
  stopPlayback();
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {
      // 清理失败不影响退出。
    }
  }
  bufferCache.clear();
  decoding.clear();
  if (audioContext) {
    void audioContext.close().catch(() => undefined);
    audioContext = null;
  }
}
