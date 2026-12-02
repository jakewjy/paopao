/**
 * 聊天背景（按人 / 所有聊天）的读写与应用。
 *
 * 产品契约：
 * - 每个会话可以单独设置背景（「不同人有不同的聊天框」）；
 * - 也可以只设一个「所有聊天」的默认背景（「用同一个聊天背景」）；
 * - 默认是跟随主题；用户可以从预置壁纸里挑，也可以从相册选一张自己的图。
 *
 * 实现约定：
 * - 选择保存在 localStorage（键 paopao-chat-background），和气泡样式一样是「本机偏好」，
 *   刷新、重开桌面版都保留；同一浏览器的其它标签页会实时跟着变。
 * - 不写 <html data-chatbg>：背景解析结果由 ChatView 写到当前 `.chat` 元素上
 *   （`data-chatbg` + `--cb-wall-image`），这样同一页面里每个会话可以不一样。
 * - 聊天气泡、主题、外观都不动；聊天背景只影响 `.chat` 区域（配色由 chatBackground.css 负责）。
 * - 自定义图片在客户端压缩后存为 data URL，最多保留 8 张、总大小受 localStorage 配额约束，
 *   存不下时按「最久未用」淘汰，不阻塞主流程。
 */

import { useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { getBubbleStyle } from "./bubbleStyle";

/** 预置壁纸 id（theme 单独用 null 表示，不放进壁纸列表）。 */
export type ChatBackgroundPresetId =
  | "mist"
  | "sand"
  | "mint"
  | "blossom"
  | "paper"
  | "dusk"
  | "night"
  | "aurora";

export type ChatBackgroundPresetDef = {
  id: ChatBackgroundPresetId;
  label: string;
  hint: string;
  /** 固定深色壁纸：不管浅色还是深色外观，聊天区文字统一转成浅色，避免深底黑字。 */
  dark: boolean;
};

export const CHAT_BACKGROUND_PRESETS: ChatBackgroundPresetDef[] = [
  { id: "mist", label: "雾", hint: "冷雾蓝紫，最安静的浅色壁纸", dark: false },
  { id: "sand", label: "暖沙", hint: "奶油暖沙，配经典或纸感主题", dark: false },
  { id: "mint", label: "薄荷", hint: "鼠尾草绿雾，清爽不抢字", dark: false },
  { id: "blossom", label: "樱粉", hint: "淡粉渐变，适合关系空间", dark: false },
  { id: "paper", label: "纸感", hint: "暖白纸纹，像写在信纸上", dark: false },
  { id: "dusk", label: "暮色", hint: "深蓝紫的黄昏，聊天区自动换浅色字", dark: true },
  { id: "night", label: "夜色", hint: "近黑星空，夜里聊天不刺眼", dark: true },
  { id: "aurora", label: "极光", hint: "深色极光渐变，最有氛围", dark: true },
];

export type ChatBackgroundChoice =
  | { kind: "preset"; preset: ChatBackgroundPresetId }
  | { kind: "image"; imageId: string };

type StoredImage = {
  /** data:image/... 的压缩结果，直接从 localStorage 读出来当 background-image。 */
  url: string;
  addedAt: number;
};

export type ChatBackgroundState = {
  /** 所有聊天的默认背景；null = 跟随主题。 */
  global: ChatBackgroundChoice | null;
  /** 单个会话的覆盖；没有键 = 跟随 global。 */
  conversations: Record<string, ChatBackgroundChoice>;
  /** 用户从相册选的自定义图库。 */
  images: Record<string, StoredImage>;
};

export const CHAT_BACKGROUND_STORAGE_KEY = "paopao-chat-background";

const PRESET_IDS = new Set<string>(CHAT_BACKGROUND_PRESETS.map((item) => item.id));
const MAX_IMAGES = 8;
/** 单张背景图 data URL 上限（约 1.2MB 字符），超过就先降质量/尺寸再存。 */
const MAX_IMAGE_DATA_URL = 1_200_000;
/** 图库总预算：localStorage 一般 5MB，给气泡样式 / 其它偏好留一点余量。 */
const MAX_TOTAL_IMAGE_BYTES = 4_000_000;
/** 相册原图上限，只用来挡明显不合理的文件；真正落地的是压缩后的 data URL。 */
const MAX_UPLOAD_FILE_BYTES = 40 * 1024 * 1024;
const MAX_CONVERSATIONS = 200;
const MAX_IMAGE_EDGE = 1800;
const IMAGE_QUALITY = 0.82;
/**
 * 允许存进 localStorage 的图片 data URL：只收位图 + base64。
 * 这条白名单同时是安全边界——`chatBackgroundStyle()` 会把它拼进 CSS `url("…")`，
 * 若允许 svg / 任意字符，旧数据里就可能出现引号、括号把样式打断。
 */
const IMAGE_DATA_URL_PATTERN = /^data:image\/(?:jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/;

export const DEFAULT_CHAT_BACKGROUND_STATE: ChatBackgroundState = {
  global: null,
  conversations: {},
  images: {},
};

const listeners = new Set<() => void>();
let snapshot: ChatBackgroundState | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** 合法的自定义图 data URL：体积在单张上限内，且是 base64 位图（无引号/括号）。 */
function isChatBackgroundImageUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_IMAGE_DATA_URL &&
    IMAGE_DATA_URL_PATTERN.test(value)
  );
}

export function isChatBackgroundPresetId(
  value: unknown,
): value is ChatBackgroundPresetId {
  return typeof value === "string" && PRESET_IDS.has(value);
}

function normalizeChoice(value: unknown, images: Record<string, StoredImage>): ChatBackgroundChoice | null {
  if (!isRecord(value)) return null;
  if (value.kind === "preset" && isChatBackgroundPresetId(value.preset)) {
    return { kind: "preset", preset: value.preset };
  }
  if (
    value.kind === "image" &&
    typeof value.imageId === "string" &&
    Boolean(images[value.imageId])
  ) {
    return { kind: "image", imageId: value.imageId };
  }
  return null;
}

/** 把磁盘上（可能是旧版本 / 手改过的）数据洗成合法状态。 */
export function normalizeChatBackgroundState(value: unknown): ChatBackgroundState {
  if (!isRecord(value)) return { ...DEFAULT_CHAT_BACKGROUND_STATE };

  // 自定义图：先洗数据（只留合法位图 data URL + 合法时间戳），再按「新的优先」
  // 同时限制张数与总体积，避免写满 localStorage 后连其它偏好都存不进去。
  const candidates = isRecord(value.images)
    ? Object.entries(value.images)
        .flatMap(([id, item]) => {
          if (!id || !isRecord(item)) return [];
          const url = item.url;
          if (!isChatBackgroundImageUrl(url)) return [];
          const addedAt =
            typeof item.addedAt === "number" && Number.isFinite(item.addedAt) ? item.addedAt : 0;
          return [{ id, url, addedAt }];
        })
        .sort((a, b) => a.addedAt - b.addedAt)
    : [];

  const images: Record<string, StoredImage> = {};
  let totalImageBytes = 0;
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    if (Object.keys(images).length >= MAX_IMAGES) break;
    const item = candidates[index];
    if (totalImageBytes + item.url.length > MAX_TOTAL_IMAGE_BYTES) continue;
    images[item.id] = { url: item.url, addedAt: item.addedAt };
    totalImageBytes += item.url.length;
  }

  const conversations: Record<string, ChatBackgroundChoice> = {};
  if (isRecord(value.conversations)) {
    for (const [id, choice] of Object.entries(value.conversations)) {
      if (Object.keys(conversations).length >= MAX_CONVERSATIONS) break;
      if (!id) continue;
      const normalized = normalizeChoice(choice, images);
      if (normalized) conversations[id] = normalized;
    }
  }

  return {
    global: normalizeChoice(value.global, images),
    conversations,
    images,
  };
}

function readStored(): ChatBackgroundState {
  try {
    const raw = window.localStorage.getItem(CHAT_BACKGROUND_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CHAT_BACKGROUND_STATE };
    return normalizeChatBackgroundState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CHAT_BACKGROUND_STATE };
  }
}

/**
 * 写盘。返回真正保存下来的状态；配额不够时按「旧的先走」淘汰自定义图后再写，
 * 实在写不进去返回 null（调用方决定回滚，还是只留在内存里让本次会话先看效果）。
 *
 * 淘汰顺序：
 * 1. 先淘汰没有被任何会话 / 全局引用的旧图（不影响用户当前看到的背景）；
 * 2. 都被引用时，淘汰最旧的一张，并把它从会话设置 / 全局设置里清掉。
 */
function persist(state: ChatBackgroundState): ChatBackgroundState | null {
  const save = (candidate: ChatBackgroundState): ChatBackgroundState | null => {
    try {
      window.localStorage.setItem(CHAT_BACKGROUND_STORAGE_KEY, JSON.stringify(candidate));
      return candidate;
    } catch {
      return null;
    }
  };

  const direct = save(state);
  if (direct) return direct;
  if (Object.keys(state.images).length === 0) return null;

  const referenced = new Set<string>();
  if (state.global?.kind === "image") referenced.add(state.global.imageId);
  for (const choice of Object.values(state.conversations)) {
    if (choice.kind === "image") referenced.add(choice.imageId);
  }
  const victims = Object.entries(state.images)
    .sort(
      (a, b) =>
        Number(referenced.has(a[0])) - Number(referenced.has(b[0])) ||
        a[1].addedAt - b[1].addedAt,
    )
    .map(([id]) => id);

  const next: ChatBackgroundState = {
    global: state.global,
    conversations: { ...state.conversations },
    images: { ...state.images },
  };
  for (const id of victims) {
    delete next.images[id];
    for (const [conversationId, choice] of Object.entries(next.conversations)) {
      if (choice.kind === "image" && choice.imageId === id) delete next.conversations[conversationId];
    }
    if (next.global?.kind === "image" && next.global.imageId === id) next.global = null;
    const saved = save(next);
    if (saved) return saved;
  }
  return null;
}

function emit() {
  listeners.forEach((listener) => listener());
}

function commit(next: ChatBackgroundState): boolean {
  const normalized = normalizeChatBackgroundState(next);
  const persisted = persist(normalized);
  // 存不下也保留在内存里：本次会话仍然能看到刚选的背景，刷新后才回落。
  snapshot = persisted ?? normalized;
  emit();
  return Boolean(persisted);
}

function cloneState(state: ChatBackgroundState): ChatBackgroundState {
  return {
    global: state.global ? { ...state.global } : null,
    conversations: Object.fromEntries(
      Object.entries(state.conversations).map(([id, choice]) => [id, { ...choice }]),
    ),
    images: Object.fromEntries(
      Object.entries(state.images).map(([id, image]) => [id, { ...image }]),
    ),
  };
}

/** 渲染前的首次读取（main.tsx 在 createRoot 之前调用）。 */
export function applyStoredChatBackground() {
  snapshot = readStored();
  // 兼容旧版：以前「聊天背景」是气泡样式里的全局设置，第一次升级时继承过来。
  if (
    !snapshot.global &&
    Object.keys(snapshot.conversations).length === 0 &&
    Object.keys(snapshot.images).length === 0
  ) {
    try {
      const legacy = getBubbleStyle().chatBg;
      if (isChatBackgroundPresetId(legacy)) {
        snapshot = { ...snapshot, global: { kind: "preset", preset: legacy } };
        persist(snapshot);
      }
    } catch {
      /* 旧数据读不到就用默认 */
    }
  }
}

export function getChatBackgroundState(): ChatBackgroundState {
  if (!snapshot) snapshot = readStored();
  return snapshot;
}

export function subscribeChatBackground(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useChatBackground(): ChatBackgroundState {
  return useSyncExternalStore(
    subscribeChatBackground,
    getChatBackgroundState,
    getChatBackgroundState,
  );
}

/* ───────────── 读取 / 解析 ───────────── */

/** 会话最终生效的背景：单独设置 > 所有聊天默认 > null（跟随主题）。 */
export function resolveChatBackground(
  state: ChatBackgroundState,
  conversationId: string | null | undefined,
): ChatBackgroundChoice | null {
  if (conversationId && state.conversations[conversationId]) {
    return state.conversations[conversationId];
  }
  return state.global;
}

export function hasConversationOverride(
  state: ChatBackgroundState,
  conversationId: string,
): boolean {
  return Boolean(state.conversations[conversationId]);
}

export function conversationOverrideCount(state: ChatBackgroundState): number {
  return Object.keys(state.conversations).length;
}

export function chatBackgroundImageUrl(
  state: ChatBackgroundState,
  choice: ChatBackgroundChoice | null,
): string | null {
  if (!choice || choice.kind !== "image") return null;
  return state.images[choice.imageId]?.url ?? null;
}

/** 给 `.chat` 元素用：预设写 data-chatbg，图片写 data-chatbg="image"。 */
export function chatBackgroundDataAttributes(
  choice: ChatBackgroundChoice | null,
): Record<string, string> {
  if (!choice) return {};
  if (choice.kind === "preset") return { "data-chatbg": choice.preset };
  return { "data-chatbg": "image" };
}

/** 给 `.chat` 元素用：自定义图片通过 CSS 变量传进去，不写内联大图。 */
export function chatBackgroundStyle(
  state: ChatBackgroundState,
  choice: ChatBackgroundChoice | null,
): CSSProperties | undefined {
  const url = chatBackgroundImageUrl(state, choice);
  if (!url) return undefined;
  // data URL 已经过位图 + base64 白名单校验（不含引号/括号），这里再兜一层引号转义，
  // 保证任何情况下都不会把 `url("…")` 拼断。
  return { ["--cb-wall-image" as string]: `url("${url.replace(/"/g, "%22")}")` } as CSSProperties;
}

export function chatBackgroundLabel(
  state: ChatBackgroundState,
  choice: ChatBackgroundChoice | null,
): string {
  if (!choice) return "跟随主题";
  if (choice.kind === "image") return "相册图片";
  return CHAT_BACKGROUND_PRESETS.find((item) => item.id === choice.preset)?.label ?? "跟随主题";
}

/* ───────────── 写入 ───────────── */

export function setGlobalChatBackground(choice: ChatBackgroundChoice | null): boolean {
  const state = getChatBackgroundState();
  return commit({ ...state, global: choice });
}

export function setConversationChatBackground(
  conversationId: string,
  choice: ChatBackgroundChoice | null,
): boolean {
  const state = getChatBackgroundState();
  const conversations = { ...state.conversations };
  if (choice) conversations[conversationId] = choice;
  else delete conversations[conversationId];
  return commit({ ...state, conversations });
}

export function clearConversationChatBackground(conversationId: string): boolean {
  return setConversationChatBackground(conversationId, null);
}

/**
 * 「所有聊天都用这个背景」：设成全局默认，并清掉所有单独设置，
 * 这样每个会话看到的都是同一张。
 */
export function applyChatBackgroundToAll(choice: ChatBackgroundChoice): boolean {
  const state = getChatBackgroundState();
  return commit({ ...state, global: choice, conversations: {} });
}

export function setAllConversationsChatBackground(choice: ChatBackgroundChoice | null): boolean {
  const state = getChatBackgroundState();
  return commit({ ...state, global: choice, conversations: {} });
}

/**
 * 把一张压缩好的图片存进图库，返回新 imageId；不合法 / 实在存不下返回 null。
 *
 * 这里不用 `commit()` 是因为要先判断「写盘是否成功」：
 * - 超过张数上限时新图一定保留，优先淘汰没人引用的旧图，都被引用就淘汰最旧那张并清引用；
 * - 写盘失败（图太大 / 配额满）时整体回滚，避免 UI 显示成功、刷新后却没了。
 * 所有修改都基于副本，不会原地改 snapshot。
 */
export function addChatBackgroundImage(url: string): string | null {
  if (!isChatBackgroundImageUrl(url)) return null;

  const previous = normalizeChatBackgroundState(getChatBackgroundState());
  const id = `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const images: Record<string, StoredImage> = {
    ...previous.images,
    [id]: { url, addedAt: Date.now() },
  };
  const conversations = { ...previous.conversations };
  let global = previous.global;

  const referenced = new Set<string>([id]);
  if (global?.kind === "image") referenced.add(global.imageId);
  for (const choice of Object.values(conversations)) {
    if (choice.kind === "image") referenced.add(choice.imageId);
  }
  let ordered = Object.entries(images).sort(
    (a, b) =>
      Number(referenced.has(a[0])) - Number(referenced.has(b[0])) ||
      a[1].addedAt - b[1].addedAt,
  );
  while (Object.keys(images).length > MAX_IMAGES) {
    const victim = ordered.find(([imageId]) => imageId !== id);
    if (!victim) break;
    delete images[victim[0]];
    if (global?.kind === "image" && global.imageId === victim[0]) global = null;
    for (const [conversationId, choice] of Object.entries(conversations)) {
      if (choice.kind === "image" && choice.imageId === victim[0]) delete conversations[conversationId];
    }
    ordered = ordered.filter(([imageId]) => imageId !== victim[0]);
  }

  const persisted = persist(normalizeChatBackgroundState({ global, conversations, images }));
  if (!persisted || !persisted.images[id]) {
    // 写不进去（或总体积预算把这张挤掉了）：回滚到上传前的状态。
    snapshot = previous;
    emit();
    return null;
  }
  snapshot = persisted;
  emit();
  return id;
}

export function removeChatBackgroundImage(imageId: string): boolean {
  const state = getChatBackgroundState();
  if (!state.images[imageId]) return false;
  const images = { ...state.images };
  delete images[imageId];
  const conversations = { ...state.conversations };
  for (const [conversationId, choice] of Object.entries(conversations)) {
    if (choice.kind === "image" && choice.imageId === imageId) delete conversations[conversationId];
  }
  const global =
    state.global?.kind === "image" && state.global.imageId === imageId ? null : state.global;
  return commit({ ...state, images, conversations, global });
}

/** 恢复全部默认（背景 + 自定义图库），设置页「恢复默认」用。 */
export function resetChatBackground(): boolean {
  snapshot = { ...DEFAULT_CHAT_BACKGROUND_STATE };
  try {
    window.localStorage.removeItem(CHAT_BACKGROUND_STORAGE_KEY);
  } catch {
    /* 忽略 */
  }
  emit();
  return true;
}

/** 面板「取消」用：完整还原成打开面板时的状态。 */
export function restoreChatBackgroundState(state: ChatBackgroundState): boolean {
  return commit(cloneState(state));
}

export function snapshotChatBackgroundState(): ChatBackgroundState {
  return cloneState(getChatBackgroundState());
}

/* ───────────── 相册图片 ───────────── */

/** 解码后的图片：统一成「能按目标尺寸 draw 到 canvas」的小接口。 */
type DecodedImage = {
  width: number;
  height: number;
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void;
  dispose: () => void;
};

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("图片读不出来"));
    image.src = url;
  });
}

/**
 * 解码相册图片：优先 createImageBitmap（大图不占 DOM、EXIF 方向用 from-image 兜住），
 * 老浏览器 / 解码失败再退回 <img>。两者都负责在 dispose 时释放资源。
 */
async function decodeChatBackgroundImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          width: bitmap.width,
          height: bitmap.height,
          draw: (context, width, height) => context.drawImage(bitmap, 0, 0, width, height),
          dispose: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      /* 某些编码 createImageBitmap 解不了，退回 <img> */
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(url);
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw: (context, width, height) => context.drawImage(image, 0, 0, width, height),
      dispose: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** 按长边限制缩放到 canvas，铺白底后转不透明 JPEG（背景图不需要透明通道）。 */
function canvasToDataUrl(image: DecodedImage, maxEdge: number, quality: number): string {
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("画布不可用");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  image.draw(context, width, height);
  return canvas.toDataURL("image/jpeg", quality);
}

/**
 * 相册图片 → 聊天背景 data URL：限长边、转 JPEG、控制体积。
 * 逐档「降尺寸 + 降质量」，直到落进单张上限；原图太大 / 压不动都给明确的错误文案。
 */
export async function fileToChatBackgroundDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("请选择图片文件");
  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    throw new Error("这张图太大（超过 40MB），换一张试试");
  }

  const image = await decodeChatBackgroundImage(file);
  try {
    if (image.width < 2 || image.height < 2) throw new Error("图片读不出来");
    const attempts: { edge: number; quality: number }[] = [
      { edge: MAX_IMAGE_EDGE, quality: IMAGE_QUALITY },
      { edge: 1400, quality: 0.78 },
      { edge: 1200, quality: 0.72 },
      { edge: 1000, quality: 0.66 },
      { edge: 800, quality: 0.6 },
    ];
    for (const attempt of attempts) {
      const dataUrl = canvasToDataUrl(image, attempt.edge, attempt.quality);
      if (dataUrl.length <= MAX_IMAGE_DATA_URL) return dataUrl;
    }
    throw new Error("这张图压缩后还是太大，换一张试试");
  } finally {
    image.dispose();
  }
}

/* ───────────── 其它标签页同步 ───────────── */

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    // key 为 null 表示另一个标签页执行了 localStorage.clear()，也按「恢复默认」处理。
    if (event.key !== CHAT_BACKGROUND_STORAGE_KEY && event.key !== null) return;
    snapshot = readStored();
    emit();
  });
}

export function chatBackgroundPresetLabel(id: ChatBackgroundPresetId): string {
  return CHAT_BACKGROUND_PRESETS.find((item) => item.id === id)?.label ?? "跟随主题";
}
