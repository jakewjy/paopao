/**
 * 小泡泡 · 常驻 AI 宠物控制器（设计见 AI_PET_SPEC.md）。
 *
 * 职责边界：
 * - 这一层只做「交互 + 状态」：常驻浮层、拖动与位置持久化、快捷卡、动作菜单、
 *   本地时间、未读汇总、AI 帮回、通知气泡、睡觉 / 隐藏 / 设置；
 * - 角色形象全部交给 `PetMascot`（美术组件，契约见 spec §10.2），
 *   控制器只在祖先节点写 `--pet-look-x/y` 做视线跟随，不碰造型细节；
 * - 点击 / 回复等动作都通过 props 回调交给 App，不直接调业务接口（除 AI compose），
 *   这样宠物不会和聊天状态各写一份。
 *
 * 为什么挂在 `.ai-pet` 这一层做 fixed：App 的视图切换不会卸载它；
 * z-index 50 低于弹窗遮罩 60 / 通话 90 / Toast 100，打开弹窗时自然被盖住。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  CSSProperties,
  ChangeEvent as ReactChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactElement,
  RefObject,
} from "react";
import type { Conversation, Message } from "../types.ts";
import { aiCompose, fetchAiStatus, aiPetAsk, type AiCandidate } from "../ai.ts";
import { extractDocumentText } from "../files.ts";
import { messagePreview } from "../notifications.ts";
import { AI_ASSISTANT_NAME } from "../../../shared/aiUser.ts";
import {
  DEFAULT_AVATAR_NAME,
  DEFAULT_COIN_NAME,
} from "../../../shared/coins.ts";
import { useDevice } from "../hooks/useDevice.ts";
import { Icon, type IconName } from "./Icon";
import { PetMascot } from "./PetMascot";
import { PetWardrobe } from "./PetWardrobe";
import {
  getPetCosmetics,
  savePetLook,
  unlockPetCosmetic,
  type PetCosmeticsResponse,
} from "../api.ts";
import {
  PET_LOOK_DEFAULT,
  normalizePetLook,
  type PetCosmeticItem,
  type PetCustomDesign,
  type PetLook,
} from "../../../shared/petCosmetics.ts";
import { PetVoicePanel, type PetVoicePhase } from "./PetVoicePanel";
import {
  listPetVoices,
  loadPetVoicePrefs,
  parsePetVoiceCommand,
  pickDefaultVoice,
  savePetVoicePrefs,
  speakPetText,
  startMicSession,
  stopPetSpeech,
  transcribePetAudio,
  ttsSupported,
  type MicSession,
  type PetVoiceOption,
  type PetVoicePrefs,
} from "../petVoice.ts";

/** PetMascot 的 look prop 由艺术家并行添加；先按契约渲染，等文件落盘后 tsc 自然通过。 */
type MascotLookProps = Parameters<typeof PetMascot>[0] & { look?: PetLook };
const MascotWithLook = PetMascot as unknown as (
  props: MascotLookProps,
) => ReactElement;

/** 拖到外壳边缘时至少留出的安全边距（和 useFloatingWindow 保持一致）。 */
const EDGE = 8;
/** 超过这个位移才判定为「拖动」而不是「点击」。 */
const DRAG_THRESHOLD = 4;
const LONG_PRESS_MS = 450;
const DIZZY_COOLDOWN_MS = 4000;
/** 连续戳的计数窗口：3 秒内 6 次触发晕。 */
const POKE_WINDOW_MS = 3000;
const POKE_LIMIT = 6;
/** 桌面端双击判定窗口（触屏不绑定双击，避免和浏览器缩放冲突）。 */
const DOUBLE_TAP_MS = 320;
const HOVER_HINT_MS = 600;
const TYPING_MS = 40;
const SPEECH_HOLD_MS = 4800;
const NOTIFY_EXPR_MS = 4000;
const NOTICE_MS = 6000;
/** 藏起来后唤醒胶囊存在的时间。 */
const RESTORE_CAPSULE_MS = 12000;
const CHATTER_MIN_MS = 25000;
const CHATTER_MAX_MS = 60000;
/** 漫游活动范围：`.app-shell` 内缩 12px（spec §14.2）。 */
const ROAM_MARGIN = 12;
/** 用户拖动结束后，20 秒内不自行移动（尊重用户摆放）。 */
const ROAM_DRAG_COOLDOWN_MS = 20000;
const SLEEP_15_MS = 15 * 60 * 1000;
const SLEEP_60_MS = 60 * 60 * 1000;
/** 连点彩蛋时的俏皮话（随机抽一句）。 */
const PET_PLAY_LINES = [
  "嘿嘿，好玩吧～",
  "今天心情不错嘛！",
  "再逗我我就飞起来啦～",
  "诶嘿，被你发现彩蛋了～",
  "转圈圈！",
  "最喜欢你啦！",
] as const;
const STORAGE_PREFIX = "paopao-ai-pet-v1";

/** 宠物尺寸（高度 px）；spec §5.6：桌面 72/96/120，手机 56/68/80。 */
const SIZE_PX = {
  s: { desktop: 72, mobile: 56 },
  m: { desktop: 96, mobile: 68 },
  l: { desktop: 120, mobile: 80 },
} as const;

type PetSize = keyof typeof SIZE_PX;
type PetSkinId = "bubble" | "sakura" | "mint";

/** 和 PetMascot 契约保持一致；这里单独声明是为了不让控制器强依赖美术文件的类型导出。 */
type PetExpression =
  | "idle"
  | "happy"
  | "curious"
  | "thinking"
  | "sleepy"
  | "dizzy"
  | "held"
  | "notify"
  | "talk"
  | "shy";

type CardView = "home" | "time" | "who" | "reply" | "ask" | "settings";
type CardSource = "pointer" | "keyboard" | "external";
/** 助手性别（spec §十六）：女版沿用现有 v2 形象，男版由 PetMascot 内部按 gender 渲染。 */
type PetGender = "female" | "male";

type PetStoredState = {
  v: 1;
  hidden: boolean;
  size: PetSize;
  skin: PetSkinId;
  quietUntil: number;
  chatter: boolean;
  /** 助手性别：默认 female（旧数据缺省女版，v 仍为 1 向后兼容）。 */
  gender: PetGender;
  /** 是否允许桌面自由漫游（旧数据缺省 true；手机端不生效）。 */
  roam: boolean;
  /** 归一化位置（0..1，相对 `.app-shell` 可移动范围）；null = 默认右下角。 */
  pos: { x: number; y: number } | null;
};

type PetNotice =
  | {
      kind: "message";
      id: number;
      conversationId: string;
      name: string;
      count: number;
      preview: string;
      color: string;
      isAi: boolean;
    }
  | { kind: "reminders"; id: number; count: number };

type ShellRect = {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
};

const SIZE_LABEL: Record<PetSize, string> = { s: "小", m: "中", l: "大" };
const SKIN_LABEL: Record<PetSkinId, string> = {
  bubble: "泡泡蓝",
  sakura: "樱花粉",
  mint: "薄荷绿",
};
const SKIN_ORDER: PetSkinId[] = ["bubble", "sakura", "mint"];
const SIZE_ORDER: PetSize[] = ["s", "m", "l"];
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

// ---------------------------------------------------------------------------
// 纯函数：时间 / 文案 / 存储 / 几何
// ---------------------------------------------------------------------------

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function clockText(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function weekdayText(date: Date): string {
  return `周${WEEKDAYS[date.getDay()] ?? "日"}`;
}

/** 下一个整点：标签 + 还有几分钟（向上取整，避免显示「还有 0 分钟」）。 */
function countdownToNextHour(date: Date): { label: string; minutes: number } {
  const next = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours() + 1,
    0,
    0,
    0,
  );
  const minutes = Math.max(1, Math.ceil((next.getTime() - date.getTime()) / 60000));
  return { label: `${pad2(next.getHours())}:00`, minutes };
}

/** 问候随时段变化：5–11 早上好 / 11–14 中午好 / 14–18 下午好 / 18–23 晚上好 / 23–5 夜深了。 */
function greetingOf(hour: number): string {
  if (hour >= 5 && hour < 11) return "早上好";
  if (hour >= 11 && hour < 14) return "中午好，吃了吗";
  if (hour >= 14 && hour < 18) return "下午好";
  if (hour >= 18 && hour < 23) return "晚上好";
  return "夜深了，该睡了";
}

function truncateText(text: string, max = 24): string {
  const chars = Array.from(String(text ?? "").replace(/\s+/g, " ").trim());
  if (chars.length <= max) return chars.join("");
  return `${chars.slice(0, max).join("")}…`;
}

/** 限时免打扰到期后按未开启处理（服务端一般已处理，这里再兜一层）。 */
function isMutedConversation(conversation: Conversation, now = Date.now()): boolean {
  if (!conversation.muted) return false;
  if (conversation.muteUntil && conversation.muteUntil <= now) return false;
  return true;
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}:${userId || "anonymous"}`;
}

function defaultStoredState(): PetStoredState {
  return {
    v: 1,
    hidden: false,
    size: "m",
    skin: "bubble",
    quietUntil: 0,
    chatter: true,
    gender: "female",
    roam: true,
    pos: null,
  };
}

function isPetSize(value: unknown): value is PetSize {
  return value === "s" || value === "m" || value === "l";
}

function isPetSkin(value: unknown): value is PetSkinId {
  return value === "bubble" || value === "sakura" || value === "mint";
}

function readStoredState(userId: string): { state: PetStoredState; exists: boolean } {
  const fallback = defaultStoredState();
  if (typeof window === "undefined") return { state: fallback, exists: false };
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return { state: fallback, exists: false };
    const parsed = JSON.parse(raw) as Partial<PetStoredState> | null;
    if (!parsed || parsed.v !== 1) return { state: fallback, exists: false };
    const pos = parsed.pos;
    const state: PetStoredState = {
      v: 1,
      hidden: parsed.hidden === true,
      size: isPetSize(parsed.size) ? parsed.size : "m",
      skin: isPetSkin(parsed.skin) ? parsed.skin : "bubble",
      quietUntil:
        typeof parsed.quietUntil === "number" && Number.isFinite(parsed.quietUntil)
          ? Math.max(0, parsed.quietUntil)
          : 0,
      chatter: parsed.chatter !== false,
      // 旧版存储没有 gender 字段：缺省女版（spec §十六）。
      gender: parsed.gender === "male" ? "male" : "female",
      // 旧版存储没有 roam 字段：缺省按「允许漫游」，v 仍为 1 保持向后兼容。
      roam: parsed.roam !== false,
      pos:
        pos && typeof pos.x === "number" && typeof pos.y === "number"
          ? { x: clampNumber(pos.x, 0, 1), y: clampNumber(pos.y, 0, 1) }
          : null,
    };
    return { state, exists: true };
  } catch {
    // 隐私模式 / 存储满 / JSON 坏了：退化为内存态，不影响功能。
    return { state: fallback, exists: false };
  }
}

// ---- 泡泡衣橱（spec §二十一）：服务端返回的 look/owned/customDesigns 是权威 ----
const PET_LOOK_CACHE_PREFIX = "paopao-ai-pet-look-v1";

function petLookCacheKey(userId: string): string {
  return `${PET_LOOK_CACHE_PREFIX}:${userId || "anonymous"}`;
}

function cloneDefaultLook(): PetLook {
  return { ...PET_LOOK_DEFAULT, colors: { ...PET_LOOK_DEFAULT.colors } };
}

/** 首屏缓存只为防闪：只缓存 Look，服务端返回的 owned/look/customDesigns 才是权威。 */
function readPetLookCache(userId: string): PetLook {
  if (typeof window === "undefined") return cloneDefaultLook();
  try {
    const raw = window.localStorage.getItem(petLookCacheKey(userId));
    if (!raw) return cloneDefaultLook();
    const parsed = JSON.parse(raw) as { v?: number; look?: unknown };
    return normalizePetLook(parsed?.look);
  } catch {
    return cloneDefaultLook();
  }
}

function writePetLookCache(userId: string, look: PetLook): void {
  try {
    window.localStorage.setItem(
      petLookCacheKey(userId),
      JSON.stringify({ v: 1, look, updatedAt: Date.now() }),
    );
  } catch {
    // 隐私模式 / 存储满：忽略；服务端仍会返回权威 Look。
  }
}

function samePosition(
  a: { x: number; y: number } | null,
  b: { x: number; y: number } | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return Math.abs(a.x - b.x) < 0.0001 && Math.abs(a.y - b.y) < 0.0001;
}

/** 应用外壳的可视矩形；拿不到时退化为视口（登录前不会渲染宠物，但防御一下）。 */
function getShellRect(): ShellRect {
  const viewportWidth =
    typeof window === "undefined" ? 1280 : window.innerWidth || 1280;
  const viewportHeight =
    typeof window === "undefined" ? 800 : window.innerHeight || 800;
  if (typeof document === "undefined") {
    return {
      left: 0,
      top: 0,
      width: viewportWidth,
      height: viewportHeight,
      right: viewportWidth,
      bottom: viewportHeight,
    };
  }
  const shell = document.querySelector<HTMLElement>(".app-shell");
  const rect = shell?.getBoundingClientRect();
  if (rect && rect.width > 0 && rect.height > 0) {
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    };
  }
  return {
    left: 0,
    top: 0,
    width: viewportWidth,
    height: viewportHeight,
    right: viewportWidth,
    bottom: viewportHeight,
  };
}

/** 漫游时要避开的区域：输入条 / 发送区 / 底部快捷栏 / 打开中的浮层 / 弹窗遮罩。 */
const ROAM_EXCLUDE_SELECTORS = [
  ".composer-wrap",
  ".composer",
  ".sidebar-foot",
  ".ai-pet-card",
  ".ai-pet-menu",
  ".ai-pet-notif",
  ".ai-pet-pop",
  ".modal-overlay",
  ".drawer-overlay",
  ".call-overlay",
  ".photo-lightbox",
  ".reminder-center",
  ".avatar-preview",
];

type RoamArea = { left: number; top: number; right: number; bottom: number };

/** 收集排除区并外扩 12px；目标点的宠物矩形落进去就重选。 */
function roamExclusionAreas(): RoamArea[] {
  if (typeof document === "undefined") return [];
  const areas: RoamArea[] = [];
  for (const selector of ROAM_EXCLUDE_SELECTORS) {
    const elements = document.querySelectorAll<HTMLElement>(selector);
    for (const element of Array.from(elements)) {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      areas.push({
        left: rect.left - ROAM_MARGIN,
        top: rect.top - ROAM_MARGIN,
        right: rect.right + ROAM_MARGIN,
        bottom: rect.bottom + ROAM_MARGIN,
      });
    }
  }
  return areas;
}

function roamRectsOverlap(a: RoamArea, b: RoamArea): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * 漫游时视为「真实内容」的元素：卡片、封面、列表行、按钮、标题正文都不许压。
 * 只拦截这一类，布局容器（div/section/main）不拦，宠物仍能走空白缝隙。
 */
const ROAM_CONTENT_SELECTOR = [
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "img",
  "canvas",
  "video",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "li",
  "table",
  "[class*='card']",
  "[class*='cover']",
  "[class*='chip']",
  "[class*='tile']",
  "[class*='badge']",
  "[class*='row']",
  "[class*='item']",
  "[class*='btn']",
  "[class*='title']",
  "[data-pet-avoid]",
].join(",");

/** 采样点是否压在内容上（宠物自己的 DOM 跳过，不算遮挡）。 */
function roamPointBlocked(x: number, y: number, root: HTMLElement | null): boolean {
  if (typeof document === "undefined" || typeof document.elementsFromPoint !== "function") {
    return false;
  }
  const stack = document.elementsFromPoint(x, y);
  for (const node of stack) {
    if (root && root.contains(node)) continue;
    if (!(node instanceof Element)) return false;
    if (node === document.body || node === document.documentElement) return false;
    return Boolean(node.closest(ROAM_CONTENT_SELECTOR));
  }
  return false;
}

/** 候选落点五点采样（中心 + 四个内缩角），任一点压内容就算这次落点不合格。 */
function roamRectBlocked(area: RoamArea, root: HTMLElement | null): boolean {
  const width = area.right - area.left;
  const height = area.bottom - area.top;
  const cx = area.left + width / 2;
  const cy = area.top + height / 2;
  const dx = width * 0.26;
  const dy = height * 0.3;
  const points: Array<[number, number]> = [
    [cx, cy],
    [cx - dx, cy - dy],
    [cx + dx, cy - dy],
    [cx - dx, cy + dy],
    [cx + dx, cy + dy],
  ];
  for (const [x, y] of points) {
    if (roamPointBlocked(x, y, root)) return true;
  }
  return false;
}

/** getUserMedia 失败 → 语音面板可读文案（保留「麦克风被拒绝」这个关键词）。 */
function micVoiceError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("拒绝")) return "麦克风被拒绝，检查一下浏览器权限。";
  if (message.includes("麦克风")) return message;
  return "麦克风打不开，再试一次？";
}

function noticeText(notice: PetNotice): string {
  if (notice.kind === "reminders") return `有 ${notice.count} 个提醒到点了`;
  if (notice.isAi) {
    return `${AI_ASSISTANT_NAME}回你了${notice.preview ? `：${notice.preview}` : ""}`;
  }
  return `${notice.name} 发了 ${notice.count} 条新消息${notice.preview ? `：${notice.preview}` : ""}`;
}

// ---------------------------------------------------------------------------
// Hooks：媒体查询 / 页面可见性 / 锚定浮层定位
// ---------------------------------------------------------------------------

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === "undefined" || !document.hidden,
  );
  useEffect(() => {
    const onChange = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

type PopupOptions = {
  /** 手机端卡片变底部浮层，不需要 JS 量位置。 */
  enabled?: boolean;
  prefer?: "above" | "below";
  align?: "auto" | "left" | "right" | "center";
  gap?: number;
  /** 内容/尺寸变化时强制重量一次（换卡、改大小、换皮肤）。 */
  version?: string;
};

type PopupHandle<T extends HTMLElement> = {
  ref: RefObject<T | null>;
  style: CSSProperties | undefined;
  side: "above" | "below";
};

/**
 * 把浮层钉在宠物旁边：默认贴宠物上方，放不下就翻到下方；
 * 水平方向按空间自动选边并夹在 `.app-shell` 内。
 * 用 fixed + 首次 layout effect 同步量尺寸，避免出现一帧错位。
 */
function useAnchoredPopup<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  anchorRef: { current: HTMLElement | null },
  options: PopupOptions = {},
): PopupHandle<T> {
  const {
    enabled = true,
    prefer = "above",
    align = "auto",
    gap = 10,
    version = "",
  } = options;
  const ref = useRef<T | null>(null);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    side: "above" | "below";
  } | null>(null);

  const measure = useCallback(() => {
    const element = ref.current;
    const anchor = anchorRef.current;
    if (!element || !anchor) return;
    const anchorRect = anchor.getBoundingClientRect();
    const shell = getShellRect();
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    if (!width || !height) return;
    const shellLeft = shell.left + EDGE;
    const shellTop = shell.top + EDGE;
    const shellRight = shell.right - EDGE;
    const shellBottom = shell.bottom - EDGE;

    const centerX = anchorRect.left + anchorRect.width / 2;
    const resolvedAlign =
      align === "auto"
        ? centerX <= shellLeft + (shellRight - shellLeft) / 2
          ? "left"
          : "right"
        : align;
    let left =
      resolvedAlign === "right"
        ? anchorRect.right - width
        : resolvedAlign === "center"
          ? centerX - width / 2
          : anchorRect.left;
    left = clampNumber(left, shellLeft, Math.max(shellLeft, shellRight - width));

    let side: "above" | "below" = prefer;
    let top =
      prefer === "above" ? anchorRect.top - gap - height : anchorRect.bottom + gap;
    if (prefer === "above" && top < shellTop) {
      side = "below";
      top = anchorRect.bottom + gap;
    } else if (prefer === "below" && top + height > shellBottom) {
      side = "above";
      top = anchorRect.top - gap - height;
    }
    top = clampNumber(top, shellTop, Math.max(shellTop, shellBottom - height));

    setPos((previous) =>
      previous &&
      Math.abs(previous.left - left) < 0.5 &&
      Math.abs(previous.top - top) < 0.5 &&
      previous.side === side
        ? previous
        : { left, top, side },
    );
  }, [anchorRef, align, gap, prefer]);

  useLayoutEffect(() => {
    if (!open || !enabled) {
      setPos(null);
      return;
    }
    measure();
    const element = ref.current;
    if (!element) return;
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => measure())
        : null;
    observer?.observe(element);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, [open, enabled, measure, version]);

  const style: CSSProperties | undefined = !enabled
    ? undefined
    : pos
      ? {
          left: `${Math.round(pos.left)}px`,
          top: `${Math.round(pos.top)}px`,
        }
      : { left: 0, top: 0, visibility: "hidden" };
  return { ref, style, side: pos?.side ?? prefer };
}

// ---------------------------------------------------------------------------
// Props（严格按 AI_PET_SPEC.md §10.3，App 注入）
// ---------------------------------------------------------------------------

export type AiPetProps = {
  userId: string;
  conversations: Conversation[];
  activeConversation: Conversation | null;
  view: "chat" | "moments" | "nearby" | "mini";
  /** 当前会话里最后一条对方发来的、可回复的文本消息（没有则 null）。 */
  lastIncoming: Message | null;
  unreadTotal: number;
  reminderCount: number;
  onlineFriendCount: number;
  /** WebSocket 是否在线；断网时消息卡显示提示。 */
  wsOnline: boolean;
  aiConversationId: string | null;
  aiUserAvailable: boolean;
  aiTyping: boolean;
  /** ASR 能力是否开启（App 传 asrFeature.enabled）：语音面板「听你说」需要它。 */
  asrEnabled: boolean;
  /** 是否正在玩小游戏（App 传 miniGamePlayingId 非空）：true 时宠物自动隐藏，退出恢复。 */
  inGame?: boolean;
  /** 用户自定义的虚拟形象名（默认「小泡泡」）：宠物卡标题 / 无障碍标签都用它。 */
  avatarName: string;
  /** 金币余额；null = 还没加载出来（显示占位符，入口仍然可点）。 */
  coinBalance: number | null;
  /** 生效中的金币名（默认「泡泡币」）。 */
  coinName: string;
  onOpenConversation: (conversationId: string) => void;
  onOpenAiChat: () => void;
  onOpenReminders: () => void;
  onSendText: (conversationId: string, text: string) => void;
  onFillDraft: (text: string) => void;
  onNotice: (text: string) => void;
  /** 打开金币中心（快捷卡底部的余额条）。 */
  onOpenCoinCenter: () => void;
  /** 衣橱买/穿成功后同步钱包余额；不传时只更新衣橱面板内的数值。 */
  onCoinBalanceChange?: (balance: number) => void;
};

export function AiPet(props: AiPetProps) {
  const {
    userId,
    activeConversation,
    lastIncoming,
    unreadTotal,
    reminderCount,
    onlineFriendCount,
    wsOnline,
    aiConversationId,
    aiUserAvailable,
    aiTyping,
    asrEnabled,
    onOpenConversation,
    onOpenAiChat,
    onOpenReminders,
    onSendText,
    onFillDraft,
    onNotice,
    coinBalance,
    coinName,
    onOpenCoinCenter,
    onCoinBalanceChange,
  } = props;
  const inGame = props.inGame === true;

  // 用户可以把虚拟形象改名叫「团子」之类：所有面向用户的称呼都走 petName。
  const rawAvatarName = typeof props.avatarName === "string" ? props.avatarName.trim() : "";
  const petName = rawAvatarName || DEFAULT_AVATAR_NAME;
  const rawCoinName = typeof coinName === "string" ? coinName.trim() : "";
  const safeCoinName = rawCoinName || DEFAULT_COIN_NAME;
  const coinBalanceLabel =
    typeof coinBalance === "number" && Number.isFinite(coinBalance)
      ? coinBalance.toLocaleString("zh-CN")
      : "—";

  // 防御空 props：spec §9.4 要求「状态缺失时不崩、不出现 undefined」。
  const conversations = Array.isArray(props.conversations) ? props.conversations : [];
  const view = props.view ?? "chat";
  const safeUnreadTotal = Number.isFinite(unreadTotal) ? Math.max(0, unreadTotal) : 0;
  const safeReminderCount = Number.isFinite(reminderCount)
    ? Math.max(0, reminderCount)
    : 0;
  const safeOnlineCount = Number.isFinite(onlineFriendCount)
    ? Math.max(0, onlineFriendCount)
    : 0;

  const device = useDevice();
  const isMobile = useMediaQuery("(max-width: 919px)");
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const pageVisible = usePageVisible();
  const canHover = device.hover && !device.touch;
  const canGaze = canHover && device.performance !== "low";
  const lowPerf = device.performance === "low";
  const safeAreaBottom = device.safeArea?.bottom ?? 0;
  const safeAreaTop = device.safeArea?.top ?? 0;

  // ---- 持久化状态 ---------------------------------------------------------
  const initialStoreRef = useRef<{ state: PetStoredState; exists: boolean } | null>(
    null,
  );
  if (!initialStoreRef.current) initialStoreRef.current = readStoredState(userId);
  const initialStore = initialStoreRef.current;

  const [hidden, setHidden] = useState(initialStore.state.hidden);
  const [restoreVisible, setRestoreVisible] = useState(false);
  const [size, setSize] = useState<PetSize>(initialStore.state.size);
  const [skin, setSkin] = useState<PetSkinId>(initialStore.state.skin);
  const [chatter, setChatter] = useState(initialStore.state.chatter);
  const [quietUntil, setQuietUntil] = useState(initialStore.state.quietUntil);
  const [posNorm, setPosNorm] = useState<{ x: number; y: number } | null>(
    initialStore.state.pos,
  );
  const [roam, setRoam] = useState(initialStore.state.roam);
  const [gender, setGender] = useState<PetGender>(initialStore.state.gender);

  // ---- 泡泡衣橱（spec §二十一）--------------------------------------------
  /** 衣橱面板开合（桌面 only；打开时冻结漫游）。 */
  const [wardrobeOpen, setWardrobeOpen] = useState(false);
  const [wardrobeLoading, setWardrobeLoading] = useState(false);
  const [wardrobeError, setWardrobeError] = useState("");
  /** 当前穿戴 Look：首屏先读 localStorage 缓存，服务端 GET 返回后覆盖。 */
  const [petLook, setPetLook] = useState<PetLook>(() => readPetLookCache(userId));
  const [cosmeticsCatalog, setCosmeticsCatalog] = useState<PetCosmeticItem[]>([]);
  const [cosmeticsOwned, setCosmeticsOwned] = useState<string[]>([]);
  const [customDesigns, setCustomDesigns] = useState<PetCustomDesign[]>([]);
  const [purchasePendingId, setPurchasePendingId] = useState<string | null>(null);
  const [lookSavePending, setLookSavePending] = useState(false);
  /** 买/穿拿到的服务端余额先兜底展示，等 App 的 coinBalance prop 追上。 */
  const [wardrobeBalanceFallback, setWardrobeBalanceFallback] = useState<number | null>(null);

  // ---- 界面状态 -----------------------------------------------------------
  const [cardOpen, setCardOpen] = useState(false);
  const [cardView, setCardView] = useState<CardView>("home");
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dizzy, setDizzy] = useState(false);
  const [happy, setHappy] = useState(false);
  const [notifyFlash, setNotifyFlash] = useState(false);
  const [curious, setCurious] = useState(false);
  const [bouncing, setBouncing] = useState(false);
  /** 抚摸/连点冒出的小爱心（id 列表，动画结束后清掉）。 */
  const [hearts, setHearts] = useState<number[]>([]);
  /** 问 AI：输入与结果。 */
  const [askText, setAskText] = useState("");
  const [askImage, setAskImage] = useState<string | null>(null);
  const [askDoc, setAskDoc] = useState<{ name: string; text: string } | null>(null);
  const [askPhase, setAskPhase] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [askAnswer, setAskAnswer] = useState("");
  const [askError, setAskError] = useState("");
  const [hintVisible, setHintVisible] = useState(false);
  const [speech, setSpeech] = useState<{ id: number; text: string } | null>(null);
  const [typedCount, setTypedCount] = useState(0);
  const [notice, setNotice] = useState<PetNotice | null>(null);
  const [liveText, setLiveText] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [viewportVersion, setViewportVersion] = useState(0);
  /** 正在滑翔（CSS transition 进行中）。 */
  const [gliding, setGliding] = useState(false);
  /** 滑翔朝向；停下回正（null）。 */
  const [facing, setFacing] = useState<"left" | "right" | null>(null);
  const [hovering, setHovering] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  /** 拖动后的 20 秒冷却。 */
  const [roamCooldown, setRoamCooldown] = useState(false);

  // ---- 语音（spec §十五，桌面 only） --------------------------------------
  const [voicePrefs, setVoicePrefs] = useState<PetVoicePrefs>(() =>
    loadPetVoicePrefs(userId),
  );
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voicePhase, setVoicePhase] = useState<PetVoicePhase>("idle");
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceReply, setVoiceReply] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const [voiceOptions, setVoiceOptions] = useState<PetVoiceOption[]>([]);
  const [voicePanelHeight, setVoicePanelHeight] = useState(0);
  const [voiceShy, setVoiceShy] = useState(false);
  /** 浏览器是否支持语音合成（一次性判定；无 TTS 时单击退回文字卡片）。 */
  const [ttsAvailable] = useState(() => ttsSupported());

  // ---- AI 帮回 ------------------------------------------------------------
  const [aiStatus, setAiStatus] = useState<
    "unknown" | "checking" | "available" | "unavailable"
  >("unknown");
  const [replyPhase, setReplyPhase] = useState<
    "idle" | "loading" | "ready" | "error" | "unavailable"
  >("idle");
  const [replyCandidates, setReplyCandidates] = useState<AiCandidate[]>([]);
  const [replyError, setReplyError] = useState("");
  const [filledIndex, setFilledIndex] = useState(-1);

  // ---- refs ---------------------------------------------------------------
  const rootRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const petButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLButtonElement | null>(null);

  const aliveRef = useRef(true);
  const liveSeqRef = useRef(0);
  const speechSeqRef = useRef(0);
  const noticeSeqRef = useRef(0);
  const chatterSeqRef = useRef(0);
  const aiRequestRef = useRef<Promise<boolean> | null>(null);
  const replyEpochRef = useRef(0);
  const pokRef = useRef<number[]>([]);
  const lastTapAtRef = useRef(0);
  const storedSnapshotRef = useRef<PetStoredState | null>(null);
  const loadedUserRef = useRef(userId);
  const [hydratedFor, setHydratedFor] = useState(userId);
  const firstVisitRef = useRef(!initialStore.exists);
  const replyContextKeyRef = useRef(`${activeConversation?.id ?? ""}|${view}`);

  // 定时器统一登记，卸载时一次性清掉（spec §9.3 定时器纪律）。
  const longPressTimerRef = useRef(0);
  const chatterTimerRef = useRef(0);
  const hintTimerRef = useRef(0);
  const noticeTimerRef = useRef(0);
  const notifyFlashTimerRef = useRef(0);
  const dizzyTimerRef = useRef(0);
  const happyTimerRef = useRef(0);
  const bounceTimerRef = useRef(0);
  const heartsTimerRef = useRef(0);
  const askImageInputRef = useRef<HTMLInputElement | null>(null);
  const askDocInputRef = useRef<HTMLInputElement | null>(null);
  const askEpochRef = useRef(0);
  const restoreTimerRef = useRef(0);
  const dragRafRef = useRef(0);
  /** 漫游：单个 setTimeout 排队（滑翔 / 停留），不用常驻 rAF。 */
  const roamTimerRef = useRef(0);
  const roamCooldownTimerRef = useRef(0);
  /** 漫游已经把宠物带离用户摆放点时置 true：resize 时按当前点 clamp，不瞬移回原位。 */
  const roamDriftedRef = useRef(false);
  /** 当前是否在滑翔：暂停时按动画中的当前位置冻结。 */
  const roamGlidingRef = useRef(false);
  const roamAllowedRef = useRef(false);
  const roamStepRef = useRef<() => void>(() => {});

  // ---- 语音 refs ---------------------------------------------------------
  const voiceSeqRef = useRef(0);
  const micSessionRef = useRef<MicSession | null>(null);
  const voicePrefsRef = useRef(voicePrefs);
  const voiceOpenRef = useRef(false);
  const voicePhaseRef = useRef<PetVoicePhase>("idle");
  const asrEnabledRef = useRef(asrEnabled);
  const voiceShyTimerRef = useRef(0);
  const genderRef = useRef<PetGender>(gender);
  /** 因「系统缺少对应性别中文音色」自动降过 pitch 时标记，切回有声性别时恢复。 */
  const genderPitchFallbackRef = useRef(false);
  /** 首次加载把「宠物性别」与「语音性别」两套存储对齐一次。 */
  const genderVoiceReconciledRef = useRef(false);
  // ---- 衣橱 refs（异步回调里读最新值，避免闭包读到旧 state） ----
  const wardrobeOpenRef = useRef(false);
  const petLookRef = useRef<PetLook>(petLook);
  const customDesignsRef = useRef<PetCustomDesign[]>(customDesigns);
  const cosmeticsLoadedForRef = useRef("");
  const cosmeticsRequestRef = useRef(0);
  const purchasePendingRef = useRef<string | null>(null);
  const lookSavePendingRef = useRef(false);
  const pressRef = useRef<{
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    moved: boolean;
    longFired: boolean;
  } | null>(null);
  const dragRef = useRef<{
    offsetX: number;
    offsetY: number;
    minLeft: number;
    maxLeft: number;
    minTop: number;
    maxTop: number;
    x: number;
    y: number;
    startX: number;
    startY: number;
    startAt: number;
  } | null>(null);
  const focusCardOnRenderRef = useRef(false);
  /** 只有键盘打开卡片时才允许把焦点送进卡片（spec §9.2：指针打开不抢）。 */
  const cardFocusAllowedRef = useRef(false);
  /** 卡片/菜单开着时收到的通知先挂起，关掉后若还在时效内再冒一次。 */
  const pendingNoticeRef = useRef<{ notice: PetNotice; at: number } | null>(null);
  /** 刚挂载的一小段时间：提醒数量从 0 变成历史值不算「到点」。 */
  const mountAtRef = useRef(Date.now());

  // 最新值镜像：事件回调 / 定时器里读它，避免闭包读到旧 state。
  const stateRef = useRef({
    hidden,
    quietUntil,
    chatter,
    dragging,
    cardOpen,
    cardView,
    menuOpen,
    pageVisible,
    expression: "idle" as PetExpression,
    speech,
    posNorm,
    isMobile,
    safeAreaBottom,
    safeAreaTop,
    size,
    voiceOpen: false,
    voicePhase: "idle" as PetVoicePhase,
    wardrobeOpen: false,
    inputFocused: false,
    inGame: false,
  });
  const propsRef = useRef({
    activeConversation,
    lastIncoming,
    view,
    conversations,
    unreadTotal: safeUnreadTotal,
    reminderCount: safeReminderCount,
    onlineFriendCount: safeOnlineCount,
    aiTyping,
    asrEnabled,
    aiConversationId,
    aiUserAvailable,
    onOpenConversation,
    onOpenAiChat,
    onOpenReminders,
    onSendText,
    onFillDraft,
    onNotice,
    onCoinBalanceChange,
  });
  propsRef.current = {
    activeConversation,
    lastIncoming,
    view,
    conversations,
    unreadTotal: safeUnreadTotal,
    reminderCount: safeReminderCount,
    onlineFriendCount: safeOnlineCount,
    aiTyping,
    asrEnabled,
    aiConversationId,
    aiUserAvailable,
    onOpenConversation,
    onOpenAiChat,
    onOpenReminders,
    onSendText,
    onFillDraft,
    onNotice,
    onCoinBalanceChange,
  };

  // ---- 派生数据 -----------------------------------------------------------
  const quiet = quietUntil > Date.now();
  const sizePx = SIZE_PX[size][isMobile ? "mobile" : "desktop"];
  // 衣橱内展示的余额：优先服务端最近一次返回，等 App 的 coinBalance 跟上后同值。
  const effectiveCoinBalance =
    typeof wardrobeBalanceFallback === "number"
      ? wardrobeBalanceFallback
      : typeof coinBalance === "number" && Number.isFinite(coinBalance)
        ? coinBalance
        : null;

  // 自由漫游（spec §14.2 暂停规则，从高到低）：拖拽 > 卡片/菜单/通知/说话 >
  // 悬停宠物 > 输入框聚焦 > 睡觉/隐藏 > 页面不可见 > 减少动态 > 手机端（恒不漫游）。
  const roamingEnabled = roam && !isMobile && !prefersReducedMotion;
  const roamAllowed =
    roamingEnabled &&
    // 语音 / 衣橱面板同属最高优先级：打开期间绝不漫游。
    !voiceOpen &&
    !wardrobeOpen &&
    pageVisible &&
    !hidden &&
    !quiet &&
    !dragging &&
    !cardOpen &&
    !menuOpen &&
    !notice &&
    !speech &&
    !hovering &&
    !inputFocused &&
    !inGame &&
    !roamCooldown;
  roamAllowedRef.current = roamAllowed;
  // 单击分流：桌面 + 语音开 + TTS 可用 + ASR 可用 + 用户选了「语音对话」→ 语音面板；
  // ASR 被服务端关掉时按 spec §15.1 优雅退回文字卡片（给原因，音色仍可在卡片设置里调）。
  const voiceClickMode =
    !isMobile &&
    ttsAvailable &&
    asrEnabled &&
    voicePrefs.enabled &&
    voicePrefs.clickAction === "voice";

  const unreadConversations = useMemo(() => {
    const list = conversations.filter(
      (conversation) => (conversation?.unreadCount ?? 0) > 0,
    );
    return list.sort(
      (a, b) =>
        (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0),
    );
  }, [conversations]);
  const loudUnread = useMemo(
    () => unreadConversations.filter((conversation) => !isMutedConversation(conversation)),
    [unreadConversations],
  );
  const mutedUnreadCount = unreadConversations.length - loudUnread.length;
  const loudUnreadTotal = loudUnread.reduce(
    (sum, conversation) => sum + (conversation.unreadCount ?? 0),
    0,
  );
  const topLoudUnread = loudUnread[0] ?? null;
  const whoRows = useMemo(() => {
    // 先列「真的有人找你」的会话，再补免打扰的行；最多 3 行。
    return [...loudUnread, ...unreadConversations.filter((conversation) => isMutedConversation(conversation))].slice(
      0,
      3,
    );
  }, [loudUnread, unreadConversations]);

  /** 帮我回复的上下文门槛：必须正在看一个可回复会话 + 有对方最后的文本。 */
  const replyContextReason = useMemo(() => {
    if (view !== "chat") return "先去打开一个聊天，我才能帮你回。";
    if (!activeConversation) return "先去打开一个聊天，我才能帮你回。";
    if (activeConversation.kind === "assistant") return "这个是助手会话，不用我帮回。";
    if (!lastIncoming) return "这个聊天里还没有对方发来的消息。";
    return "";
  }, [view, activeConversation, lastIncoming]);
  const replyContextReady = replyContextReason === "";
  const aiEntryAvailable = Boolean(aiConversationId && aiUserAvailable);

  const noticeStyle = useAnchoredPopup<HTMLButtonElement>(Boolean(notice), anchorRef, {
    prefer: "above",
    align: "auto",
    gap: 8,
    version: `${sizePx}|${notice?.id ?? 0}|${isMobile}`,
  });
  const speechStyle = useAnchoredPopup<HTMLDivElement>(Boolean(speech), anchorRef, {
    prefer: "above",
    align: "center",
    gap: 8,
    version: `${sizePx}|${speech?.id ?? 0}|${isMobile}`,
  });
  const hintStyle = useAnchoredPopup<HTMLDivElement>(
    hintVisible && !speech && !notice,
    anchorRef,
    {
      prefer: "above",
      align: "center",
      gap: 8,
      version: `${sizePx}|${isMobile}`,
    },
  );
  const wardrobeStyle = useAnchoredPopup<HTMLDivElement>(wardrobeOpen, anchorRef, {
    enabled: !isMobile,
    prefer: "above",
    align: "auto",
    gap: 10,
    version: `${sizePx}|${wardrobeOpen}|${isMobile}|${gender}|${skin}`,
  });
  const voiceStyle = useAnchoredPopup<HTMLDivElement>(voiceOpen, anchorRef, {
    enabled: !isMobile,
    prefer: "above",
    align: "auto",
    gap: 10,
    version: `${sizePx}|${voiceOpen}|${voicePhase}|${voiceSettingsOpen}|${isMobile}`,
  });
  // 语音面板打开时，走命令切出来的卡片叠在面板上方（两个都在 DOM 里，verifier 会同时断言）。
  const cardVoiceGap =
    !isMobile && voiceOpen ? 12 + voicePanelHeight : 10;
  const cardStyle = useAnchoredPopup<HTMLDivElement>(cardOpen, anchorRef, {
    enabled: !isMobile,
    prefer: "above",
    align: "auto",
    gap: cardVoiceGap,
    version: `${sizePx}|${cardView}|${skin}|${isMobile}|${voiceOpen}|${voicePanelHeight}`,
  });
  const menuStyle = useAnchoredPopup<HTMLDivElement>(menuOpen, anchorRef, {
    enabled: !isMobile,
    prefer: "above",
    align: "auto",
    gap: 8,
    version: `${sizePx}|${menuOpen}|${isMobile}`,
  });

  // 语音面板高度：命令切出来的卡片要叠在面板上方，需要知道面板多高。
  useEffect(() => {
    if (!voiceOpen || isMobile) {
      setVoicePanelHeight(0);
      return;
    }
    const node = voiceStyle.ref.current;
    if (!node) return;
    const update = () => setVoicePanelHeight(node.offsetHeight);
    update();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [voiceOpen, voicePhase, voiceSettingsOpen, isMobile, voiceStyle.ref]);

  // ---- 状态镜像 / 派生表达 ------------------------------------------------
  const expression: PetExpression = dragging
    ? "held"
    : dizzy
      ? "dizzy"
      : quiet
        ? "sleepy"
        : replyPhase === "loading" || aiTyping || voicePhase === "transcribing"
          ? "thinking"
          : happy
            ? "happy"
            : notifyFlash
              ? "notify"
              : speech || voicePhase === "speaking"
                ? "talk"
                : voiceShy
                  ? "shy"
                  : voicePhase === "listening"
                    ? "curious"
                    : curious
                      ? "curious"
                      : "idle";

  stateRef.current = {
    hidden,
    quietUntil,
    chatter,
    dragging,
    cardOpen,
    cardView,
    menuOpen,
    pageVisible,
    expression,
    speech,
    posNorm,
    isMobile,
    safeAreaBottom,
    safeAreaTop,
    size,
    voiceOpen,
    voicePhase,
    wardrobeOpen,
    inputFocused,
    inGame,
  };
  voicePrefsRef.current = voicePrefs;
  genderRef.current = gender;
  wardrobeOpenRef.current = wardrobeOpen;
  petLookRef.current = petLook;
  customDesignsRef.current = customDesigns;
  voiceOpenRef.current = voiceOpen;
  voicePhaseRef.current = voicePhase;
  asrEnabledRef.current = asrEnabled;

  const talking = Boolean(speech) || voicePhase === "speaking";

  // ---- 基础工具 -----------------------------------------------------------
  const announce = useCallback((text: string) => {
    const clean = String(text ?? "").trim();
    if (!clean) return;
    liveSeqRef.current += 1;
    // 交替补一个零宽字符，保证同一句话重复出现时也能被读屏播报。
    setLiveText(clean + (liveSeqRef.current % 2 === 0 ? "" : "\u200b"));
  }, []);

  const later = useCallback((callback: () => void, delay: number): number => {
    return window.setTimeout(callback, delay);
  }, []);

  const say = useCallback(
    (text: string) => {
      const clean = String(text ?? "").trim();
      if (!clean) return;
      speechSeqRef.current += 1;
      setHintVisible(false);
      setSpeech({ id: speechSeqRef.current, text: clean });
      setTypedCount(0);
      announce(clean);
    },
    [announce],
  );

  /**
   * 触摸设备上，pointerup 里渲染出来的新按钮会吃到一个延迟补发的 click：
   * 用户只是点了一下宠物，这一下 click 却可能按到卡片里的「直接发 / 睡觉」。
   * 打开浮层后吃掉紧接着的这一次 click，避免「点开卡片就误触」。
   */
  const suppressClickThrough = useCallback(() => {
    let timer = 0;
    const suppress = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      document.removeEventListener("click", suppress, true);
      if (timer) window.clearTimeout(timer);
    };
    document.addEventListener("click", suppress, true);
    timer = window.setTimeout(() => {
      document.removeEventListener("click", suppress, true);
    }, 500);
  }, []);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = 0;
    }
  }, []);

  const triggerHappy = useCallback(() => {
    setHappy(true);
    if (happyTimerRef.current) window.clearTimeout(happyTimerRef.current);
    happyTimerRef.current = later(() => {
      happyTimerRef.current = 0;
      setHappy(false);
    }, 1200);
  }, [later]);

  const triggerBounce = useCallback(() => {
    setBouncing(true);
    if (bounceTimerRef.current) window.clearTimeout(bounceTimerRef.current);
    bounceTimerRef.current = later(() => {
      bounceTimerRef.current = 0;
      setBouncing(false);
    }, 540);
  }, [later]);

  const triggerDizzy = useCallback(() => {
    setDizzy(true);
    setHappy(false);
    if (dizzyTimerRef.current) window.clearTimeout(dizzyTimerRef.current);
    dizzyTimerRef.current = later(() => {
      dizzyTimerRef.current = 0;
      setDizzy(false);
    }, DIZZY_COOLDOWN_MS);
    say("别戳啦，要晕了～");
  }, [later, say]);

  /** 冒出几颗小爱心（抚摸 / 连点彩蛋），1.4 秒后自动消失。 */
  const burstHearts = useCallback(
    (count = 3) => {
      const stamp = Date.now();
      const ids = Array.from({ length: count }, (_, index) => stamp + index);
      setHearts((previous) => [...previous, ...ids]);
      if (heartsTimerRef.current) window.clearTimeout(heartsTimerRef.current);
      heartsTimerRef.current = later(() => {
        heartsTimerRef.current = 0;
        setHearts((previous) => previous.filter((id) => !ids.includes(id)));
      }, 1400);
    },
    [later],
  );

  // 摇一摇：手机加速度计检测到剧烈晃动 → 转晕 + 说话。
  // 仅在能读到加速度的设备上生效（Android 直接可用；iOS 需用户手势授权，先静默跳过）。
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("DeviceMotionEvent" in window)) return;
    let lastShakeAt = 0;
    const onMotion = (event: DeviceMotionEvent) => {
      const acc = event.accelerationIncludingGravity;
      if (!acc) return;
      const magnitude = Math.hypot(acc.x ?? 0, acc.y ?? 0, acc.z ?? 0);
      const now = Date.now();
      // 阈值 22（约等于猛甩一下），2 秒内只触发一次。
      if (magnitude < 22 || now - lastShakeAt < 2000) return;
      lastShakeAt = now;
      if (stateRef.current.hidden) return;
      triggerDizzy();
      say("哎呀，别摇啦，头都晕啦～");
    };
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, [say, triggerDizzy]);

  // ---- 问 AI（宠物精灵问答） ---------------------------------------------
  const resetAsk = useCallback(() => {
    setAskText("");
    setAskImage(null);
    setAskDoc(null);
    setAskPhase("idle");
    setAskAnswer("");
    setAskError("");
  }, []);

  const handleAskPickImage = useCallback((event: ReactChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      propsRef.current.onNotice("请选一张图片");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      propsRef.current.onNotice("图片太大了，换一张 4MB 以内的");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : null;
      if (url) setAskImage(url);
    };
    reader.readAsDataURL(file);
  }, []);

  const handleAskPickDoc = useCallback(async (event: ReactChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await extractDocumentText(file);
      setAskDoc({ name: file.name, text });
      propsRef.current.onNotice(`读到了「${file.name}」，可以问我啦`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "文档读不了";
      setAskError(message);
      propsRef.current.onNotice(message);
    }
  }, []);

  const handleAskSubmit = useCallback(async () => {
    const text = askText.trim();
    if (!text && !askImage && !askDoc) return;
    askEpochRef.current += 1;
    const epoch = askEpochRef.current;
    setAskPhase("loading");
    setAskAnswer("");
    setAskError("");
    try {
      const result = await aiPetAsk({
        text,
        image: askImage ?? undefined,
        docName: askDoc?.name,
        docText: askDoc?.text,
      });
      if (askEpochRef.current !== epoch) return;
      setAskAnswer(result.answer);
      setAskPhase("ready");
    } catch (error) {
      if (askEpochRef.current !== epoch) return;
      setAskError(error instanceof Error ? error.message : "AI 暂时没接上");
      setAskPhase("error");
    }
  }, [askText, askImage, askDoc]);

  const showNotice = useCallback(
    (next: PetNotice) => {
      // 卡片 / 菜单开着时不冒气泡（会盖住卡片按钮），先挂起，关掉后再冒。
      if (stateRef.current.cardOpen || stateRef.current.menuOpen) {
        pendingNoticeRef.current = { notice: next, at: Date.now() };
        return;
      }
      noticeSeqRef.current += 1;
      setNotice(next);
      setNotifyFlash(true);
      setHintVisible(false);
      // 通知取代说话气泡：两个都贴在宠物头顶会叠在一起。
      setSpeech(null);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = later(() => {
        noticeTimerRef.current = 0;
        setNotice(null);
      }, NOTICE_MS);
      if (notifyFlashTimerRef.current) {
        window.clearTimeout(notifyFlashTimerRef.current);
      }
      notifyFlashTimerRef.current = later(() => {
        notifyFlashTimerRef.current = 0;
        setNotifyFlash(false);
      }, NOTIFY_EXPR_MS);
      announce(noticeText(next));
    },
    [announce, later],
  );

  const closeCard = useCallback(
    (refocus = false) => {
      setCardOpen(false);
      setCardView("home");
      cardFocusAllowedRef.current = false;
      if (refocus) {
        window.requestAnimationFrame(() => petButtonRef.current?.focus());
      }
    },
    [],
  );

  const closeMenu = useCallback((refocus = false) => {
    setMenuOpen(false);
    if (refocus) {
      window.requestAnimationFrame(() => petButtonRef.current?.focus());
    }
  }, []);

  const openCard = useCallback(
    (nextView: CardView, source: CardSource = "pointer") => {
      setMenuOpen(false);
      setWardrobeOpen(false);
      setCardView(nextView);
      setCardOpen(true);
      setHintVisible(false);
      focusCardOnRenderRef.current = source === "keyboard";
      cardFocusAllowedRef.current = source === "keyboard";
    },
    [],
  );

  const openMenu = useCallback((source: CardSource = "pointer") => {
    setCardOpen(false);
    setWardrobeOpen(false);
    setCardView("home");
    setMenuOpen(true);
    setHintVisible(false);
    setCurious(true);
    focusCardOnRenderRef.current = false;
    cardFocusAllowedRef.current = false;
    if (source === "keyboard") {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          menuStyle.ref.current
            ?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
            ?.focus();
        });
      });
    }
  }, []);

  const hidePet = useCallback(() => {
    setHidden(true);
    setRestoreVisible(true);
    setCardOpen(false);
    setCardView("home");
    setMenuOpen(false);
    setWardrobeOpen(false);
    setNotice(null);
    setSpeech(null);
    setHintVisible(false);
    setCurious(false);
    if (restoreTimerRef.current) window.clearTimeout(restoreTimerRef.current);
    restoreTimerRef.current = later(() => {
      restoreTimerRef.current = 0;
      setRestoreVisible(false);
    }, RESTORE_CAPSULE_MS);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => restoreRef.current?.focus());
    });
  }, [later]);

  const restorePet = useCallback(
    (options?: { openCard?: boolean; silent?: boolean }) => {
      setHidden(false);
      setRestoreVisible(false);
      if (restoreTimerRef.current) {
        window.clearTimeout(restoreTimerRef.current);
        restoreTimerRef.current = 0;
      }
      if (!options?.silent) say("我回来啦。");
      if (options?.openCard) openCard("home", "external");
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => petButtonRef.current?.focus());
      });
    },
    [openCard, say],
  );

  const sleepPet = useCallback(
    (durationMs: number) => {
      setQuietUntil(Date.now() + durationMs);
      setCardOpen(false);
      setCardView("home");
      setMenuOpen(false);
      setHintVisible(false);
      say(durationMs >= SLEEP_60_MS ? "好，我眯 1 小时，有事戳我。" : "好，我眯 15 分钟，有事戳我。");
    },
    [say],
  );

  const wakePet = useCallback(() => {
    setQuietUntil(0);
    const unread = propsRef.current.unreadTotal;
    say(unread > 0 ? `唔…我醒了。刚刚有 ${unread} 条新消息` : "唔…我醒了。");
  }, [say]);

  // ---- 语音状态机（spec §十五） ------------------------------------------
  /** 写语音设置：内存 + localStorage 同步，关掉语音时立刻停朗读/录音。 */
  const applyVoicePrefs = useCallback(
    (patch: Partial<PetVoicePrefs>) => {
      const next = { ...voicePrefsRef.current, ...patch };
      voicePrefsRef.current = next;
      setVoicePrefs(next);
      savePetVoicePrefs(userId, next);
      if (patch.enabled === false) {
        stopPetSpeech();
        if (micSessionRef.current) {
          try {
            micSessionRef.current.cancel();
          } catch {
            // 已经结束的会话：忽略。
          }
          micSessionRef.current = null;
        }
        if (voicePhaseRef.current !== "idle" && voicePhaseRef.current !== "error") {
          setVoicePhase("idle");
        }
      }
    },
    [userId],
  );

  const triggerVoiceShy = useCallback(() => {
    setVoiceShy(true);
    if (voiceShyTimerRef.current) window.clearTimeout(voiceShyTimerRef.current);
    voiceShyTimerRef.current = window.setTimeout(() => {
      voiceShyTimerRef.current = 0;
      setVoiceShy(false);
    }, 2600);
  }, []);

  /** 朗读一句；结束（或失败）后继续状态机。面板被关掉时不再回调。 */
  const speakVoice = useCallback(
    (text: string, onDone?: () => void) => {
      const clean = String(text ?? "").trim();
      if (!clean) {
        onDone?.();
        return;
      }
      if (!ttsAvailable) {
        setVoiceReply(clean);
        onDone?.();
        return;
      }
      setVoicePhase("speaking");
      speakPetText(clean, voicePrefsRef.current, {
        onEnd: () => {
          if (voiceOpenRef.current) onDone?.();
        },
        onError: () => {
          if (voiceOpenRef.current) onDone?.();
        },
      });
    },
    [ttsAvailable],
  );

  /** 执行识别出的本地命令：动作 + 一句回复（回复统一用 speakVoice 朗读）。 */
  const runVoiceCommand = useCallback(
    (text: string) => {
      const current = propsRef.current;
      const intent = parsePetVoiceCommand(text).intent;
      const date = new Date();
      const clock = clockText(date);
      const countdown = countdownToNextHour(date);
      let reply = "";
      let afterSpeak: (() => void) | null = null;
      switch (intent) {
        case "time":
          reply = `现在 ${clock}，距离 ${countdown.label} 还有 ${countdown.minutes} 分钟。`;
          openCard("time", "external");
          break;
        case "messages": {
          const loud = current.conversations
            .filter(
              (conversation) =>
                (conversation?.unreadCount ?? 0) > 0 &&
                !isMutedConversation(conversation),
            )
            .sort(
              (a, b) =>
                (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0),
            )[0];
          reply = loud
            ? `${loud.peer?.name || "有人"} 给你发了 ${loud.unreadCount} 条${
                loud.lastMessage
                  ? `：${truncateText(messagePreview(loud.lastMessage), 18)}`
                  : ""
              }。`
            : "现在没人找你，安心摸鱼。";
          openCard("who", "external");
          break;
        }
        case "reminders":
          reply =
            current.reminderCount > 0
              ? `有 ${current.reminderCount} 个提醒到点了。`
              : "现在没有到点的提醒。";
          current.onOpenReminders();
          break;
        case "reply":
          reply = replyContextReady
            ? "我读一下你们的聊天，选一句帮你回。"
            : "先打开一个聊天，我才能帮你回。";
          openCard("reply", "external");
          break;
        case "ai":
          reply = "好，去找 AI 助手。";
          current.onOpenAiChat();
          break;
        case "sleep":
          reply = "好，我眯一会儿，有事戳我。";
          sleepPet(SLEEP_15_MS);
          break;
        case "hide":
          reply = "好，我先躲起来。";
          // 等这句说完再消失，否则用户只看到宠物突然不见。
          afterSpeak = () => hidePet();
          break;
        case "compliment":
          reply = "嘿嘿，你也是。";
          triggerHappy();
          triggerVoiceShy();
          break;
        case "greet":
          reply = `${greetingOf(date.getHours())}，我在呢。`;
          triggerHappy();
          break;
        default:
          reply = `我听到：${truncateText(text, 24)}。这个我还不会，要不要去问 AI 助手？`;
          break;
      }
      setVoiceTranscript(text);
      setVoiceReply(reply);
      speakVoice(reply, () => {
        setVoicePhase("result");
        afterSpeak?.();
      });
    },
    [
      hidePet,
      openCard,
      replyContextReady,
      sleepPet,
      speakVoice,
      triggerHappy,
      triggerVoiceShy,
    ],
  );

  /** 停止录音 → 转写 → 执行命令。 */
  const stopVoiceListening = useCallback(async () => {
    const session = micSessionRef.current;
    if (!session) return;
    micSessionRef.current = null;
    const epoch = ++voiceSeqRef.current;
    setVoiceError("");
    setVoicePhase("transcribing");
    let text = "";
    try {
      const blob = await session.stop();
      text = await transcribePetAudio(blob);
    } catch (error) {
      if (epoch !== voiceSeqRef.current || !aliveRef.current) return;
      setVoicePhase("error");
      setVoiceError(
        (error instanceof Error && error.message) || "没听清，再说一次？",
      );
      return;
    }
    if (epoch !== voiceSeqRef.current || !aliveRef.current || !voiceOpenRef.current) {
      return;
    }
    setVoiceTranscript(text);
    runVoiceCommand(text);
  }, [runVoiceCommand]);

  /** 开始听：录音生命周期交给 petVoice.startMicSession（静音 1.6s / 最长 10s）。 */
  const startVoiceListening = useCallback(async () => {
    if (isMobile) return;
    if (!asrEnabledRef.current) {
      setVoicePhase("error");
      setVoiceError("语音识别暂时没开，先用文字吧。");
      return;
    }
    stopPetSpeech();
    const epoch = ++voiceSeqRef.current;
    setVoiceError("");
    setVoiceTranscript("");
    setVoiceReply("");
    setVoicePhase("listening");
    micSessionRef.current = null;
    try {
      const session = await startMicSession({
        maxMs: 10_000,
        silenceMs: 1600,
        onAutoStop: () => {
          // 等 startMicSession resolve、session 赋值之后再收尾。
          window.setTimeout(() => {
            if (epoch === voiceSeqRef.current) void stopVoiceListening();
          }, 0);
        },
      });
      if (epoch !== voiceSeqRef.current || !voiceOpenRef.current) {
        session.cancel();
        return;
      }
      micSessionRef.current = session;
    } catch (error) {
      if (epoch !== voiceSeqRef.current) return;
      setVoicePhase("error");
      setVoiceError(micVoiceError(error));
    }
  }, [isMobile, stopVoiceListening]);

  const closeVoicePanel = useCallback((refocus = false) => {
    voiceSeqRef.current += 1;
    stopPetSpeech();
    if (micSessionRef.current) {
      try {
        micSessionRef.current.cancel();
      } catch {
        // 忽略。
      }
      micSessionRef.current = null;
    }
    if (voiceShyTimerRef.current) {
      window.clearTimeout(voiceShyTimerRef.current);
      voiceShyTimerRef.current = 0;
    }
    setVoiceOpen(false);
    setVoicePhase("idle");
    setVoiceSettingsOpen(false);
    setVoiceTranscript("");
    setVoiceReply("");
    setVoiceError("");
    setVoiceShy(false);
    if (refocus) {
      window.requestAnimationFrame(() => petButtonRef.current?.focus());
    }
  }, []);

  /** 打开语音面板：问候 → （autoListen && asrEnabled）开始听；否则停在 idle。 */
  const openVoicePanel = useCallback(
    (options?: { settings?: boolean; withGreeting?: boolean }) => {
      if (isMobile) return;
      if (!ttsAvailable) {
        propsRef.current.onNotice("这台浏览器不能语音朗读，先用文字吧");
        return;
      }
      closeCard(false);
      closeMenu(false);
      setWardrobeOpen(false);
      setNotice(null);
      setSpeech(null);
      setHintVisible(false);
      setCurious(false);
      const epoch = ++voiceSeqRef.current;
      setVoiceOpen(true);
      setVoiceError("");
      setVoiceTranscript("");
      setVoiceReply("");
      setVoicePhase("idle");
      setVoiceSettingsOpen(Boolean(options?.settings));
      // 音色列表懒加载：只用来展示/挑默认，不把「自动」回填成具体 voiceURI
      //（自动=null，由 speakPetText 按 prefs.gender 每次实时挑，切性别才会换声）。
      void listPetVoices()
        .then((list) => {
          if (!aliveRef.current || epoch !== voiceSeqRef.current) return;
          setVoiceOptions(list);
        })
        .catch(() => undefined);
      if (options?.settings || options?.withGreeting === false) return;
      const greeting = `${greetingOf(new Date().getHours())}，我在呢。想让我做点什么？`;
      speakVoice(greeting, () => {
        if (!voiceOpenRef.current) return;
        if (voicePrefsRef.current.autoListen && asrEnabledRef.current) {
          void startVoiceListening();
        } else {
          setVoicePhase("idle");
        }
      });
    },
    [applyVoicePrefs, closeCard, closeMenu, isMobile, speakVoice, startVoiceListening, ttsAvailable],
  );

  /** 进入语音设置：先停掉当前录音 / 朗读，避免设置面板里还在偷偷录音。 */
  const pauseVoiceActivity = useCallback(() => {
    voiceSeqRef.current += 1;
    stopPetSpeech();
    if (micSessionRef.current) {
      try {
        micSessionRef.current.cancel();
      } catch {
        // 忽略。
      }
      micSessionRef.current = null;
    }
    setVoicePhase("idle");
  }, []);

  /** 宠物设置卡 / 面板里的「声音与音色」入口。 */
  const openVoiceSettings = useCallback(() => {
    if (isMobile) return;
    if (!ttsAvailable) {
      propsRef.current.onNotice("这台浏览器不能语音朗读，先用文字吧");
      return;
    }
    if (voiceOpen) {
      pauseVoiceActivity();
      setVoiceSettingsOpen(true);
      return;
    }
    openVoicePanel({ settings: true });
  }, [isMobile, openVoicePanel, pauseVoiceActivity, ttsAvailable, voiceOpen]);

  // ---- 泡泡衣橱：加载 / 试穿 / 买 / 存设计（spec §二十一）------------------
  const applyCosmeticsSnapshot = useCallback(
    (snapshot: PetCosmeticsResponse) => {
      const nextLook = normalizePetLook(snapshot.look);
      setPetLook(nextLook);
      petLookRef.current = nextLook;
      writePetLookCache(userId, nextLook);
      if (Array.isArray(snapshot.catalog) && snapshot.catalog.length) {
        setCosmeticsCatalog(snapshot.catalog);
      }
      if (Array.isArray(snapshot.owned)) {
        setCosmeticsOwned(
          snapshot.owned.filter(
            (id: unknown): id is string => typeof id === "string",
          ),
        );
      }
      if (Array.isArray(snapshot.customDesigns)) {
        setCustomDesigns(snapshot.customDesigns);
        customDesignsRef.current = snapshot.customDesigns;
      }
      // 服务端 summary 里的金币余额最权威：顺手同步钱包（买/穿后 App 也会更新）。
      const summaryBalance = (snapshot.summary as { balance?: unknown } | undefined)
        ?.balance;
      if (typeof summaryBalance === "number" && Number.isFinite(summaryBalance)) {
        setWardrobeBalanceFallback(summaryBalance);
        propsRef.current.onCoinBalanceChange?.(summaryBalance);
      }
    },
    [userId],
  );

  /** 拉取衣橱状态：失败时保持缓存/默认 Look，面板里给重试，不崩宠物。 */
  const loadCosmetics = useCallback(
    async (options?: { force?: boolean }) => {
      if (!options?.force && cosmeticsLoadedForRef.current === userId) return;
      const epoch = ++cosmeticsRequestRef.current;
      setWardrobeLoading(true);
      setWardrobeError("");
      try {
        const snapshot = await getPetCosmetics();
        if (epoch !== cosmeticsRequestRef.current || !aliveRef.current) return;
        cosmeticsLoadedForRef.current = userId;
        applyCosmeticsSnapshot(snapshot);
      } catch (error) {
        if (epoch !== cosmeticsRequestRef.current || !aliveRef.current) return;
        setWardrobeError(
          error instanceof Error && error.message
            ? error.message
            : "衣橱加载失败，稍后再试",
        );
      } finally {
        if (epoch === cosmeticsRequestRef.current && aliveRef.current) {
          setWardrobeLoading(false);
        }
      }
    },
    [applyCosmeticsSnapshot, userId],
  );

  // 登录 / 换账号后以服务端为准刷新一次；失败静默保留缓存 Look。
  useEffect(() => {
    void loadCosmetics({ force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const closeWardrobe = useCallback((refocus = false) => {
    setWardrobeOpen(false);
    setPurchasePendingId(null);
    purchasePendingRef.current = null;
    if (refocus) {
      window.requestAnimationFrame(() => petButtonRef.current?.focus());
    }
  }, []);

  const openWardrobe = useCallback(() => {
    if (isMobile) return;
    closeCard(false);
    closeMenu(false);
    if (voiceOpenRef.current) closeVoicePanel(false);
    setNotice(null);
    setSpeech(null);
    setHintVisible(false);
    setCurious(false);
    setWardrobeOpen(true);
    void loadCosmetics({ force: cosmeticsLoadedForRef.current !== userId });
  }, [closeCard, closeMenu, closeVoicePanel, isMobile, loadCosmetics, userId]);

  /** 保存 Look + 自定义设计（穿/存/删共用）：失败保持原样并提示。 */
  const saveLookState = useCallback(
    async (
      nextLook: PetLook,
      designs: PetCustomDesign[],
      noticeText: string,
    ): Promise<boolean> => {
      if (lookSavePendingRef.current) return false;
      lookSavePendingRef.current = true;
      setLookSavePending(true);
      try {
        const result = await savePetLook(normalizePetLook(nextLook), designs);
        if (!aliveRef.current) return false;
        const savedLook = normalizePetLook(result?.look);
        setPetLook(savedLook);
        petLookRef.current = savedLook;
        writePetLookCache(userId, savedLook);
        if (Array.isArray(result?.customDesigns)) {
          setCustomDesigns(result.customDesigns);
          customDesignsRef.current = result.customDesigns;
        } else {
          setCustomDesigns(designs);
          customDesignsRef.current = designs;
        }
        cosmeticsLoadedForRef.current = userId;
        propsRef.current.onNotice(noticeText);
        return true;
      } catch (error) {
        if (!aliveRef.current) return false;
        propsRef.current.onNotice(
          error instanceof Error && error.message
            ? error.message
            : "换装失败，稍后再试",
        );
        return false;
      } finally {
        lookSavePendingRef.current = false;
        if (aliveRef.current) setLookSavePending(false);
      }
    },
    [userId],
  );

  const handleWardrobeEquip = useCallback(
    (nextLook: PetLook) => {
      void saveLookState(nextLook, customDesignsRef.current, "穿好了");
    },
    [saveLookState],
  );

  const handleWardrobePurchase = useCallback(
    async (itemId: string) => {
      if (purchasePendingRef.current) return;
      purchasePendingRef.current = itemId;
      setPurchasePendingId(itemId);
      try {
        const result = await unlockPetCosmetic(itemId);
        if (!aliveRef.current) return;
        // unlock 接口的 owned 既可能是完整数组（旧契约），也可能只是 true（当前契约）。
        if (Array.isArray(result?.owned)) {
          setCosmeticsOwned(
            result.owned.filter(
              (id: unknown): id is string => typeof id === "string",
            ),
          );
        } else if (result?.owned === true) {
          setCosmeticsOwned((previous) =>
            previous.includes(itemId) ? previous : [...previous, itemId],
          );
        }
        const nextLook = normalizePetLook(result?.look ?? petLookRef.current);
        setPetLook(nextLook);
        petLookRef.current = nextLook;
        writePetLookCache(userId, nextLook);
        if (Array.isArray(result?.customDesigns)) {
          setCustomDesigns(result.customDesigns);
          customDesignsRef.current = result.customDesigns;
        }
        if (typeof result?.balance === "number" && Number.isFinite(result.balance)) {
          setWardrobeBalanceFallback(result.balance);
          propsRef.current.onCoinBalanceChange?.(result.balance);
        }
        cosmeticsLoadedForRef.current = userId;
        propsRef.current.onNotice("买到了，已经放进衣橱");
      } catch (error) {
        if (!aliveRef.current) return;
        const status = Number((error as { status?: unknown })?.status ?? 0);
        propsRef.current.onNotice(
          status === 402
            ? "泡泡币不够，去金币中心赚一点吧"
            : error instanceof Error && error.message
              ? error.message
              : "买不了，稍后再试",
        );
      } finally {
        purchasePendingRef.current = null;
        if (aliveRef.current) setPurchasePendingId(null);
      }
    },
    [userId],
  );

  const handleWardrobeSaveDesign = useCallback(
    (name: string, designLook: PetLook) => {
      const design: PetCustomDesign = {
        id: `design-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: name.trim().slice(0, 20),
        look: normalizePetLook(designLook),
        createdAt: Date.now(),
      };
      const designs = [...customDesignsRef.current, design].slice(0, 8);
      void saveLookState(designLook, designs, "设计保存并穿上了");
    },
    [saveLookState],
  );

  const handleWardrobeDeleteDesign = useCallback(
    (designId: string) => {
      const previous = customDesignsRef.current;
      const designs = previous.filter((design) => design.id !== designId);
      // 先乐观移除，收藏卡立即消失；服务端保存失败再恢复，避免 UI 等网络回来才更新。
      customDesignsRef.current = designs;
      setCustomDesigns(designs);
      void saveLookState(petLookRef.current, designs, "设计删掉了").then(
        (ok) => {
          if (!ok && aliveRef.current) {
            customDesignsRef.current = previous;
            setCustomDesigns(previous);
          }
        },
      );
    },
    [saveLookState],
  );

  // ---- 位置：默认右下角 / 归一化持久化 / 窗口缩放 clamp -------------------
  const applyPosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = rect.width || sizePx;
    const height = rect.height || sizePx;
    const shell = getShellRect();
    const minLeft = shell.left + EDGE;
    const maxLeft = Math.max(minLeft, shell.right - width - EDGE);
    const minTop = shell.top + EDGE;
    const maxTop = Math.max(minTop, shell.bottom - height - EDGE);
    let left: number;
    let top: number;
    if (roamDriftedRef.current) {
      // 漫游把宠物带离了用户摆放点：窗口变化时按当前位置重新 clamp，不要瞬移回去。
      left = clampNumber(rect.left, minLeft, maxLeft);
      top = clampNumber(rect.top, minTop, maxTop);
    } else {
      // 手机上打字时优先挪到顶部（即使之前手动拖过位置也要让位，打字结束再回原位）。
      const typing = stateRef.current.isMobile && stateRef.current.inputFocused;
      if (typing) {
        left = window.innerWidth - 14 - width;
        top = stateRef.current.safeAreaTop + 8;
      } else {
        const norm = stateRef.current.posNorm;
        if (norm) {
          left = minLeft + norm.x * (maxLeft - minLeft);
          top = minTop + norm.y * (maxTop - minTop);
        } else if (stateRef.current.isMobile) {
          // spec §三：手机默认 right:14 / bottom: 84 + 安全区。
          left = window.innerWidth - 14 - width;
          top = window.innerHeight - (84 + stateRef.current.safeAreaBottom) - height;
        } else {
          left = window.innerWidth - 24 - width;
          top = window.innerHeight - 110 - height;
        }
      }
    }
    left = clampNumber(left, minLeft, maxLeft);
    top = clampNumber(top, minTop, maxTop);
    anchor.style.left = `${Math.round(left)}px`;
    anchor.style.top = `${Math.round(top)}px`;
    anchor.style.right = "auto";
    anchor.style.bottom = "auto";
  }, [sizePx]);

  useLayoutEffect(() => {
    if (hidden && !restoreVisible) return;
    applyPosition();
  }, [applyPosition, hidden, restoreVisible, viewportVersion, posNorm, skin, inputFocused, isMobile]);

  useEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => applyPosition());
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [applyPosition, hidden, restoreVisible]);

  useEffect(() => {
    let frame = 0;
    const onLayoutChange = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setViewportVersion((value) => value + 1);
      });
    };
    window.addEventListener("resize", onLayoutChange);
    window.addEventListener("orientationchange", onLayoutChange);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", onLayoutChange);
      window.removeEventListener("orientationchange", onLayoutChange);
    };
  }, []);

  // ---- 自由漫游引擎（spec §14.2） ----------------------------------------
  // 单个 setTimeout 排队：滑翔 → 到达 → 停 4–9s → 再选下一个点；没有常驻 rAF。
  const freezeRoamPosition = useCallback(() => {
    if (roamTimerRef.current) {
      window.clearTimeout(roamTimerRef.current);
      roamTimerRef.current = 0;
    }
    const anchor = anchorRef.current;
    if (!anchor || !roamGlidingRef.current) return;
    // 读到的是 transition 进行到一半的位置：先去掉过渡、再把当前位置写死，
    // 这样暂停时宠物停在半路，而不是「瞬移」到目标点（spec 要求不瞬移）。
    const rect = anchor.getBoundingClientRect();
    rootRef.current?.classList.remove("is-roaming");
    anchor.style.left = `${Math.round(rect.left)}px`;
    anchor.style.top = `${Math.round(rect.top)}px`;
    anchor.style.right = "auto";
    anchor.style.bottom = "auto";
    roamDriftedRef.current = true;
    roamGlidingRef.current = false;
    setGliding(false);
    setFacing(null);
  }, []);

  /** 把当前（可能正在漫游的）位置固化成用户位置：关漫游 / 回右下角时用。 */
  const persistCurrentPositionAsNorm = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const shell = getShellRect();
    const width = rect.width || sizePx;
    const height = rect.height || sizePx;
    const minLeft = shell.left + EDGE;
    const maxLeft = Math.max(minLeft, shell.right - width - EDGE);
    const minTop = shell.top + EDGE;
    const maxTop = Math.max(minTop, shell.bottom - height - EDGE);
    const x = maxLeft - minLeft > 0 ? (rect.left - minLeft) / (maxLeft - minLeft) : 0.5;
    const y = maxTop - minTop > 0 ? (rect.top - minTop) / (maxTop - minTop) : 0.5;
    roamDriftedRef.current = false;
    setPosNorm({
      x: Math.round(clampNumber(x, 0, 1) * 10000) / 10000,
      y: Math.round(clampNumber(y, 0, 1) * 10000) / 10000,
    });
  }, [sizePx]);

  const scheduleRoam = useCallback((delay: number) => {
    if (roamTimerRef.current) window.clearTimeout(roamTimerRef.current);
    roamTimerRef.current = window.setTimeout(() => {
      roamTimerRef.current = 0;
      roamStepRef.current();
    }, Math.max(60, delay));
  }, []);

  const roamStep = useCallback(() => {
    if (!roamAllowedRef.current) return;
    const anchor = anchorRef.current;
    const root = rootRef.current;
    if (!anchor || !root) return;
    const rect = anchor.getBoundingClientRect();
    const width = rect.width || sizePx;
    const height = rect.height || sizePx;
    const shell = getShellRect();
    const minLeft = shell.left + ROAM_MARGIN;
    const maxLeft = Math.max(minLeft, shell.right - ROAM_MARGIN - width);
    const minTop = shell.top + ROAM_MARGIN;
    const maxTop = Math.max(minTop, shell.bottom - ROAM_MARGIN - height);
    const exclusions = roamExclusionAreas();
    const spanX = Math.max(0, maxLeft - minLeft);
    const spanY = Math.max(0, maxTop - minTop);
    let targetLeft = rect.left;
    let targetTop = rect.top;
    let found = false;
    // 落进输入条 / 底部快捷栏 / 浮层，或者压到卡片、按钮、正文，都重选。
    // 前 6 次全范围撒点，后 6 次贴着边缘撒（版面留白大多在边上）。
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const edgeBiased = attempt >= 6;
      const pick = (span: number) => {
        if (!edgeBiased) return Math.random() * span;
        const band = Math.min(span, Math.max(48, span * 0.18));
        return Math.random() < 0.5 ? Math.random() * band : span - Math.random() * band;
      };
      const left = minLeft + pick(spanX);
      const top = minTop + pick(spanY);
      const candidate: RoamArea = {
        left,
        top,
        right: left + width,
        bottom: top + height,
      };
      if (exclusions.some((area) => roamRectsOverlap(candidate, area))) continue;
      if (roamRectBlocked(candidate, root)) continue;
      targetLeft = left;
      targetTop = top;
      found = true;
      break;
    }
    if (!found) {
      // 随机撒点全废（版面塞满卡片）：退一步试四个角落的留白，再不行就原地等。
      const corners: Array<[number, number]> = [
        [maxLeft, maxTop],
        [minLeft, maxTop],
        [maxLeft, minTop],
        [minLeft, minTop],
      ];
      for (const [left, top] of corners) {
        const candidate: RoamArea = {
          left,
          top,
          right: left + width,
          bottom: top + height,
        };
        if (exclusions.some((area) => roamRectsOverlap(candidate, area))) continue;
        if (roamRectBlocked(candidate, root)) continue;
        targetLeft = left;
        targetTop = top;
        found = true;
        break;
      }
    }
    if (!found) {
      // 到处都被占住（例如全屏遮罩）：过几秒再试，不硬闯。
      scheduleRoam(5000 + Math.random() * 4000);
      return;
    }
    const dx = targetLeft - rect.left;
    const dy = targetTop - rect.top;
    const distance = Math.hypot(dx, dy);
    // 泡泡式滑翔：距离越远越久，0.9s ~ 2.4s。
    const duration = Math.round(900 + Math.min(1, distance / 900) * 1500);
    root.style.setProperty("--pet-roam-duration", `${duration}ms`);
    root.classList.add("is-roaming");
    anchor.style.left = `${Math.round(targetLeft)}px`;
    anchor.style.top = `${Math.round(targetTop)}px`;
    anchor.style.right = "auto";
    anchor.style.bottom = "auto";
    roamDriftedRef.current = true;
    roamGlidingRef.current = true;
    setGliding(true);
    // 水平位移 >20px 才有朝向；停下回正。
    setFacing(Math.abs(dx) > 20 ? (dx > 0 ? "right" : "left") : null);
    roamTimerRef.current = window.setTimeout(() => {
      roamTimerRef.current = 0;
      root.classList.remove("is-roaming");
      roamGlidingRef.current = false;
      setGliding(false);
      setFacing(null);
      if (!roamAllowedRef.current) return;
      // 到达后停 4–9 秒，再选下一个点。
      scheduleRoam(4000 + Math.random() * 5000);
    }, duration + 80);
  }, [scheduleRoam, sizePx]);
  roamStepRef.current = roamStep;

  useLayoutEffect(() => {
    roamAllowedRef.current = roamAllowed;
    if (!roamAllowed) {
      freezeRoamPosition();
      return;
    }
    if (roamGlidingRef.current) return; // 正在滑翔：到达后会自己排下一段
    // 从当前位置继续（不瞬移）。
    scheduleRoam(700 + Math.random() * 1200);
    return () => {
      if (roamTimerRef.current) {
        window.clearTimeout(roamTimerRef.current);
        roamTimerRef.current = 0;
      }
    };
  }, [roamAllowed, freezeRoamPosition, scheduleRoam]);

  // 输入框聚焦时暂停漫游（键盘用户优先）：activeElement 变化时重新评估。
  useEffect(() => {
    const update = () => {
      const active = document.activeElement as HTMLElement | null;
      const editing = Boolean(
        active &&
          (active.tagName === "INPUT" ||
            active.tagName === "TEXTAREA" ||
            active.isContentEditable ||
            active.getAttribute("contenteditable") === "true"),
      );
      setInputFocused(editing);
    };
    update();
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
    };
  }, []);

  // 打游戏时自动隐藏：进游戏收起卡片/气泡，退出游戏自动恢复（不落盘 hidden 偏好）。
  useEffect(() => {
    if (inGame) {
      setCardOpen(false);
      setMenuOpen(false);
      setNotice(null);
      setSpeech(null);
      setHintVisible(false);
      setCurious(false);
    }
  }, [inGame]);

  /** 拖动结束后 20 秒内不自行移动。 */
  const startRoamCooldown = useCallback(() => {
    if (roamCooldownTimerRef.current) {
      window.clearTimeout(roamCooldownTimerRef.current);
      roamCooldownTimerRef.current = 0;
    }
    setRoamCooldown(true);
    roamCooldownTimerRef.current = window.setTimeout(() => {
      roamCooldownTimerRef.current = 0;
      setRoamCooldown(false);
    }, ROAM_DRAG_COOLDOWN_MS);
  }, []);

  // 拖动时禁止选中文字（body 上加类，CSS 里统一处理）。
  useEffect(() => {
    if (!dragging) return;
    document.body.classList.add("ai-pet-dragging");
    return () => document.body.classList.remove("ai-pet-dragging");
  }, [dragging]);

  // 页面切到后台时暂停动效（PetMascot 的动画在 CSS 里由 is-paused 暂停）。
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.classList.toggle("is-paused", !pageVisible);
    return () => root.classList.remove("is-paused");
  }, [pageVisible, hidden]);

  // 页面隐藏：立刻停止朗读与录音（spec §15.1 隐私要求）。
  useEffect(() => {
    if (pageVisible) return;
    voiceSeqRef.current += 1;
    stopPetSpeech();
    if (micSessionRef.current) {
      try {
        micSessionRef.current.cancel();
      } catch {
        // 已结束的会话：忽略。
      }
      micSessionRef.current = null;
      setVoicePhase("idle");
    }
  }, [pageVisible]);

  // ---- 时钟：卡片开着头部的「几点」也要更新；时间卡每秒 ----------------
  useEffect(() => {
    if (!cardOpen || !pageVisible) return;
    setNow(new Date());
    const interval = window.setInterval(
      () => setNow(new Date()),
      cardView === "time" ? 1000 : 30000,
    );
    return () => window.clearInterval(interval);
  }, [cardOpen, cardView, pageVisible]);

  // 睡觉到期：自动醒来并把 quietUntil 归零（存储里保留语义）。
  useEffect(() => {
    if (!quietUntil) return;
    const remaining = quietUntil - Date.now();
    if (remaining <= 0) {
      setQuietUntil(0);
      return;
    }
    const timer = window.setTimeout(() => {
      setNow(new Date());
      setQuietUntil(0);
    }, remaining + 50);
    return () => window.clearTimeout(timer);
  }, [quietUntil]);

  // 说话气泡的打字机 + 自动收起。
  useEffect(() => {
    if (!speech) return;
    const text = speech.text;
    if (lowPerf) {
      setTypedCount(text.length);
      const hold = window.setTimeout(() => {
        setSpeech((current) => (current && current.id === speech.id ? null : current));
      }, SPEECH_HOLD_MS);
      return () => window.clearTimeout(hold);
    }
    setTypedCount(0);
    let index = 0;
    let hold = 0;
    const typeTimer = window.setInterval(() => {
      index += 1;
      if (index >= text.length) {
        window.clearInterval(typeTimer);
        index = text.length;
        hold = window.setTimeout(() => {
          setSpeech((current) => (current && current.id === speech.id ? null : current));
        }, SPEECH_HOLD_MS);
      }
      setTypedCount(Math.min(index, text.length));
    }, TYPING_MS);
    return () => {
      window.clearInterval(typeTimer);
      window.clearTimeout(hold);
    };
  }, [speech, lowPerf]);

  // ---- 存储：读写失败退化为内存态，按用户隔离 ---------------------------
  useEffect(() => {
    if (loadedUserRef.current === userId) return;
    loadedUserRef.current = userId;
    const loaded = readStoredState(userId);
    setHidden(loaded.state.hidden);
    setRestoreVisible(false);
    setSize(loaded.state.size);
    setSkin(loaded.state.skin);
    setChatter(loaded.state.chatter);
    setGender(loaded.state.gender);
    setRoam(loaded.state.roam);
    setQuietUntil(loaded.state.quietUntil);
    setPosNorm(loaded.state.pos);
    roamDriftedRef.current = false;
    const loadedVoice = loadPetVoicePrefs(userId);
    voicePrefsRef.current = loadedVoice;
    setVoicePrefs(loadedVoice);
    genderVoiceReconciledRef.current = false;
    closeVoicePanel(false);
    setCardOpen(false);
    setMenuOpen(false);
    setNotice(null);
    setSpeech(null);
    // 衣橱：换账号后先展示新账号的缓存 Look，再等服务端刷新。
    petLookRef.current = readPetLookCache(userId);
    setPetLook(petLookRef.current);
    setWardrobeOpen(false);
    setWardrobeLoading(false);
    setWardrobeError("");
    setCosmeticsCatalog([]);
    setCosmeticsOwned([]);
    setCustomDesigns([]);
    setPurchasePendingId(null);
    setLookSavePending(false);
    setWardrobeBalanceFallback(null);
    cosmeticsLoadedForRef.current = "";
    cosmeticsRequestRef.current += 1;
    setHydratedFor(userId);
  }, [userId]);

  useEffect(() => {
    if (hydratedFor !== userId) return;
    const next: PetStoredState = {
      v: 1,
      hidden,
      size,
      skin,
      quietUntil,
      chatter,
      gender,
      roam,
      pos: posNorm,
    };
    const previous = storedSnapshotRef.current;
    if (
      previous &&
      previous.hidden === next.hidden &&
      previous.size === next.size &&
      previous.skin === next.skin &&
      previous.quietUntil === next.quietUntil &&
      previous.chatter === next.chatter &&
      previous.gender === next.gender &&
      previous.roam === next.roam &&
      samePosition(previous.pos, next.pos)
    ) {
      return;
    }
    storedSnapshotRef.current = next;
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
    } catch {
      // 隐私模式 / 存储满：只保留内存态，不影响功能。
    }
  }, [userId, hydratedFor, hidden, size, skin, quietUntil, chatter, gender, roam, posNorm]);

  // ---- 未读 / 提醒 → 通知气泡 ------------------------------------------
  const prevUnreadRef = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    const next = new Map<string, number>();
    for (const conversation of conversations) {
      next.set(conversation.id, conversation.unreadCount ?? 0);
    }
    const previous = prevUnreadRef.current;
    prevUnreadRef.current = next;
    // 首次挂载：历史未读不算「新消息」，只显示红点。
    if (!previous) return;
    if (!pageVisible || stateRef.current.hidden) return;
    if (stateRef.current.quietUntil > Date.now()) return;
    const changed = conversations.filter((conversation) => {
      const before = previous.get(conversation.id);
      if (before === undefined) return false;
      return (conversation.unreadCount ?? 0) > before;
    });
    if (!changed.length) return;
    const fresh = changed
      .filter(
        (conversation) =>
          conversation.id !== propsRef.current.activeConversation?.id &&
          !isMutedConversation(conversation),
      )
      .sort(
        (a, b) =>
          (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0),
      );
    const target = fresh[0];
    if (!target) return;
    // 条数取这个会话的未读总数：连续来 3 条时每次快照都只 +1，
    // 用 delta 会被最后一次覆盖成「1 条」，spec §四 的示例是「2 条新消息」。
    const unreadCount = Math.max(1, target.unreadCount ?? 0);
    const isAi = Boolean(target.peer?.isAi) || target.kind === "assistant";
    showNotice({
      kind: "message",
      id: Date.now(),
      conversationId: target.id,
      name: target.peer?.name || "某人",
      count: unreadCount,
      preview: target.lastMessage
        ? truncateText(messagePreview(target.lastMessage), 26)
        : "",
      color: target.peer?.avatarColor || "var(--blue)",
      isAi,
    });
    // 新消息语音提醒：默认关；开了才读，免打扰会话已在上面过滤掉。
    if (
      voicePrefsRef.current.announce &&
      ttsAvailable &&
      !isMobile &&
      !voiceOpenRef.current
    ) {
      const announceText = isAi
        ? `${AI_ASSISTANT_NAME}回你了`
        : `${target.peer?.name || "有人"} 发了 ${unreadCount} 条新消息`;
      speakPetText(announceText, voicePrefsRef.current, {});
    }
  }, [conversations, pageVisible, showNotice, isMobile, ttsAvailable]);

  const prevReminderRef = useRef<number | null>(null);
  useEffect(() => {
    const previous = prevReminderRef.current;
    prevReminderRef.current = safeReminderCount;
    if (previous === null) return;
    if (safeReminderCount <= previous) return;
    // 首屏 bootstrap 会把历史提醒从 0 变成真实数量，这不算「新到点」（spec 验收 P2）。
    if (Date.now() - mountAtRef.current < 5000) return;
    if (!pageVisible || stateRef.current.hidden) return;
    if (stateRef.current.quietUntil > Date.now()) return;
    showNotice({
      kind: "reminders",
      id: Date.now(),
      count: safeReminderCount,
    });
  }, [safeReminderCount, pageVisible, showNotice]);

  // 卡片 / 菜单一打开就把正在显示的通知收起，关掉后还在 6 秒时效内再冒，
  // 既不挡住卡片按钮，也不丢通知。
  useEffect(() => {
    if (cardOpen || menuOpen) {
      if (notice) {
        pendingNoticeRef.current = { notice, at: Date.now() };
        setNotice(null);
      }
      return;
    }
    const pending = pendingNoticeRef.current;
    if (!pending) return;
    if (Date.now() - pending.at > NOTICE_MS) {
      pendingNoticeRef.current = null;
      return;
    }
    pendingNoticeRef.current = null;
    showNotice(pending.notice);
  }, [cardOpen, menuOpen, notice, showNotice]);

  // ---- AI 可用性 / 帮我回复 ---------------------------------------------
  const ensureAiAvailable = useCallback(async (): Promise<boolean> => {
    const cached = aiStatusRefValue.current;
    if (cached === "available") return true;
    if (cached === "unavailable") return false;
    if (!aiRequestRef.current) {
      setAiStatus("checking");
      aiRequestRef.current = fetchAiStatus()
        .then((status) => {
          const available = Boolean(status?.available);
          if (aliveRef.current) setAiStatus(available ? "available" : "unavailable");
          return available;
        })
        .catch(() => {
          if (aliveRef.current) setAiStatus("unavailable");
          return false;
        })
        .finally(() => {
          aiRequestRef.current = null;
        });
    }
    return aiRequestRef.current;
  }, []);
  // 用 ref 读 aiStatus，避免 ensureAiAvailable 因为状态变化重建导致 effect 反复触发。
  const aiStatusRefValue = useRef(aiStatus);
  aiStatusRefValue.current = aiStatus;

  const startReply = useCallback(async () => {
    const currentProps = propsRef.current;
    const conversation = currentProps.activeConversation;
    const incoming = currentProps.lastIncoming;
    if (
      currentProps.view !== "chat" ||
      !conversation ||
      conversation.kind === "assistant" ||
      !incoming
    ) {
      return;
    }
    replyEpochRef.current += 1;
    const epoch = replyEpochRef.current;
    setReplyPhase("loading");
    setReplyCandidates([]);
    setReplyError("");
    setFilledIndex(-1);
    const available = await ensureAiAvailable();
    if (!aliveRef.current || epoch !== replyEpochRef.current) return;
    if (!available) {
      setReplyPhase("unavailable");
      return;
    }
    try {
      const result = await aiCompose(conversation.id, "reply");
      if (!aliveRef.current || epoch !== replyEpochRef.current) return;
      const list: AiCandidate[] = [];
      if (Array.isArray(result?.candidates)) {
        for (const candidate of result.candidates) {
          if (candidate && typeof candidate.text === "string" && candidate.text.trim()) {
            list.push({
              tone: typeof candidate.tone === "string" && candidate.tone.trim() ? candidate.tone : "候选",
              text: candidate.text.trim(),
            });
          }
        }
      }
      if (!list.length && typeof result?.text === "string" && result.text.trim()) {
        list.push({ tone: "候选", text: result.text.trim() });
      }
      if (!list.length) {
        setReplyPhase("error");
        setReplyError("AI 没给出能用的回复。");
        propsRef.current.onNotice("AI 没接上，稍后再试");
        return;
      }
      setReplyCandidates(list.slice(0, 3));
      setReplyPhase("ready");
    } catch {
      if (!aliveRef.current || epoch !== replyEpochRef.current) return;
      // spec §5.3：不把上游错误透给用户，卡片保留重试。
      setReplyPhase("error");
      setReplyError("AI 暂时没接上。");
      propsRef.current.onNotice("AI 没接上，稍后再试");
    }
  }, [ensureAiAvailable]);

  // 打开卡片/菜单时预热一次 AI 状态（一个会话只请求一次，失败可重试）。
  useEffect(() => {
    if (!cardOpen && !menuOpen) return;
    if (aiStatus !== "unknown") return;
    void ensureAiAvailable();
  }, [cardOpen, menuOpen, aiStatus, ensureAiAvailable]);

  // 进入「帮我回复」自动开跑；上下文不满足时什么都不做（渲染里给原因）。
  useEffect(() => {
    if (!cardOpen || cardView !== "reply") return;
    if (!replyContextReady) return;
    if (replyPhase !== "idle") return;
    void startReply();
  }, [cardOpen, cardView, replyContextReady, replyPhase, startReply]);

  // 会话 / 视图变了：作废在途请求，别把上个会话的候选填到新会话里。
  useEffect(() => {
    const key = `${activeConversation?.id ?? ""}|${view}`;
    if (replyContextKeyRef.current === key) return;
    replyContextKeyRef.current = key;
    replyEpochRef.current += 1;
    setReplyPhase("idle");
    setReplyCandidates([]);
    setReplyError("");
    setFilledIndex(-1);
    if (stateRef.current.cardOpen && stateRef.current.cardView === "reply") {
      setCardView("home");
    }
  }, [activeConversation?.id, view]);

  // 卡片关掉：在途请求作废。
  useEffect(() => {
    if (cardOpen) return;
    replyEpochRef.current += 1;
    setReplyPhase("idle");
    setReplyCandidates([]);
    setReplyError("");
    setFilledIndex(-1);
  }, [cardOpen]);

  // ---- 主动说话 ----------------------------------------------------------
  const pickChatterRef = useRef<() => string>(() => "");
  pickChatterRef.current = () => {
    const currentProps = propsRef.current;
    const date = new Date();
    const clock = clockText(date);
    const hour = date.getHours();
    const countdown = countdownToNextHour(date);
    const loud = currentProps.conversations
      .filter((conversation) => (conversation.unreadCount ?? 0) > 0 && !isMutedConversation(conversation))
      .sort(
        (a, b) =>
          (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0),
      )[0];
    if (loud) {
      return `${loud.peer?.name || "有人"} 给你发了 ${loud.unreadCount} 条${
        loud.lastMessage ? `：${truncateText(messagePreview(loud.lastMessage), 14)}` : ""
      }。`;
    }
    if (currentProps.reminderCount > 0) {
      return `你有 ${currentProps.reminderCount} 个提醒到点了，别忘啦。`;
    }
    let pool: string[];
    if (hour >= 5 && hour < 11) {
      pool = [
        `早上好，${clock}。`,
        `早上好，${clock}，还有 ${countdown.minutes} 分钟到 ${countdown.label}。`,
        `早，${clock}。今天也慢慢来。`,
      ];
    } else if (hour >= 11 && hour < 14) {
      pool = [`中午了，吃了吗？`, `中午好，${clock}。`];
    } else if (hour >= 14 && hour < 18) {
      pool = [
        `下午好，${clock}。`,
        `下午好，${clock}，还有 ${countdown.minutes} 分钟到 ${countdown.label}。`,
      ];
    } else if (hour >= 18 && hour < 23) {
      pool = [`晚上好，${clock}。`, `晚上好，${clock}。今天怎么样？`];
    } else {
      pool = [`夜深了，${clock}，该睡了。`, `${clock} 了，早点睡。`];
    }
    pool.push(
      `现在没人找你，${currentProps.onlineFriendCount} 位好友在线，安心摸鱼。`,
      "拖我去哪儿都行，我会跟着你。",
      "点我就能看时间、谁找我，还能帮你回消息。",
    );
    const index = chatterSeqRef.current % pool.length;
    chatterSeqRef.current += 1;
    return pool[index] ?? "我在这儿。";
  };

  const canChatterNow = useCallback((): boolean => {
    const current = stateRef.current;
    if (!current.chatter || current.hidden) return false;
    if (current.quietUntil > Date.now()) return false;
    if (!current.pageVisible || (typeof document !== "undefined" && document.hidden)) {
      return false;
    }
    if (current.dragging || current.cardOpen || current.menuOpen) return false;
    if (current.speech) return false;
    return current.expression === "idle";
  }, []);

  const scheduleChatter = useCallback(() => {
    if (chatterTimerRef.current) {
      window.clearTimeout(chatterTimerRef.current);
      chatterTimerRef.current = 0;
    }
    const current = stateRef.current;
    if (!current.chatter || current.hidden) return;
    if (current.quietUntil > Date.now()) return;
    if (!current.pageVisible) return;
    if (current.dragging || current.cardOpen || current.menuOpen) return;
    chatterTimerRef.current = window.setTimeout(() => {
      chatterTimerRef.current = 0;
      if (canChatterNow()) say(pickChatterRef.current());
      scheduleChatter();
    }, randomBetween(CHATTER_MIN_MS, CHATTER_MAX_MS));
  }, [canChatterNow, say]);

  useEffect(() => {
    scheduleChatter();
    return () => {
      if (chatterTimerRef.current) {
        window.clearTimeout(chatterTimerRef.current);
        chatterTimerRef.current = 0;
      }
    };
  }, [scheduleChatter, chatter, hidden, quietUntil, pageVisible, dragging, cardOpen, menuOpen, speech]);

  // ---- 视线跟随：pointermove 后一帧直接写 CSS 变量，不 setState ----------
  useEffect(() => {
    if (!canGaze || (hidden && !restoreVisible)) return;
    let frame = 0;
    let pointerX = 0;
    let pointerY = 0;
    const apply = () => {
      frame = 0;
      const root = rootRef.current;
      const anchor = anchorRef.current;
      if (!root || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const limitX = Math.max(160, rect.width);
      const limitY = Math.max(160, rect.height);
      const x = clampNumber((pointerX - centerX) / limitX, -1, 1);
      const y = clampNumber((pointerY - centerY) / limitY, -1, 1);
      root.style.setProperty("--pet-look-x", x.toFixed(3));
      root.style.setProperty("--pet-look-y", y.toFixed(3));
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || document.hidden) return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };
    const reset = () => {
      const root = rootRef.current;
      if (!root) return;
      root.style.setProperty("--pet-look-x", "0");
      root.style.setProperty("--pet-look-y", "0");
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", reset);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", reset);
      if (frame) window.cancelAnimationFrame(frame);
      reset();
    };
  }, [canGaze, hidden, restoreVisible]);

  // ---- 焦点 / 全局监听 ----------------------------------------------------
  useEffect(() => {
    if (!cardOpen) return;
    const frame = window.requestAnimationFrame(() => {
      if (focusCardOnRenderRef.current) {
        focusCardOnRenderRef.current = false;
        cardFocusAllowedRef.current = true;
        cardStyle.ref.current
          ?.querySelector<HTMLElement>("button:not([disabled])")
          ?.focus();
        return;
      }
      // 指针打开 / 指针操作卡片时不抢焦点。
      if (!cardFocusAllowedRef.current) return;
      // 卡片内部换视图时旧按钮已经卸载，把焦点拉回新视图的第一个按钮。
      const active = document.activeElement;
      if (active && cardStyle.ref.current?.contains(active)) return;
      cardStyle.ref.current
        ?.querySelector<HTMLElement>("button:not([disabled])")
        ?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [cardOpen, cardView]);

  // Esc 关衣橱 / 语音面板 / 卡片 / 菜单（capture：抢在「清空输入框 / 返回列表」之前）。
  useEffect(() => {
    if (!cardOpen && !menuOpen && !voiceOpen && !wardrobeOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (wardrobeOpen) closeWardrobe(true);
      else if (voiceOpen) closeVoicePanel(true);
      else if (menuOpen) closeMenu(true);
      else closeCard(true);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [
    cardOpen,
    menuOpen,
    voiceOpen,
    wardrobeOpen,
    closeCard,
    closeMenu,
    closeVoicePanel,
    closeWardrobe,
  ]);

  // 点外部关闭（点宠物本体排除，交给 tap 逻辑切换）。
  useEffect(() => {
    if (!cardOpen && !menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (anchorRef.current?.contains(target)) return;
      if (cardOpen) closeCard(false);
      if (menuOpen) closeMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [cardOpen, menuOpen, closeCard, closeMenu]);

  // 外部入口（⌘K / 设置页）只派发事件，不复制宠物状态（spec §10.5.1）。
  useEffect(() => {
    const onToggle = () => {
      if (stateRef.current.hidden) restorePet({ openCard: true });
      else hidePet();
    };
    const onOpenSettings = () => {
      if (stateRef.current.hidden) restorePet({ silent: true });
      openCard("settings", "external");
    };
    window.addEventListener("paopao:pet-toggle", onToggle);
    window.addEventListener("paopao:pet-open-settings", onOpenSettings);
    return () => {
      window.removeEventListener("paopao:pet-toggle", onToggle);
      window.removeEventListener("paopao:pet-open-settings", onOpenSettings);
    };
  }, [hidePet, restorePet, openCard]);

  // 首次见面（本机第一次用这个功能）才自我介绍，之后刷新不再打扰。
  // 5.2s 后再开口：先让宠物把「会自己飘」这件事演一遍（漫游首段滑翔通常
  // 1–4s），也避免说话气泡在开场就把漫游暂停掉。
  useEffect(() => {
    if (!firstVisitRef.current) return;
    firstVisitRef.current = false;
    let timer = 0;
    let tries = 0;
    const greet = () => {
      if (stateRef.current.hidden) return;
      if (stateRef.current.quietUntil > Date.now()) return;
      if (!stateRef.current.chatter) return;
      if (!stateRef.current.pageVisible) return;
      // 正在滑翔就等它落地再开口，别在半空停住。
      if (roamGlidingRef.current && tries < 6) {
        tries += 1;
        timer = window.setTimeout(greet, 900);
        return;
      }
      say("我住在你的泡泡里。点我看看现在几点、谁找你。");
    };
    timer = window.setTimeout(greet, 5200);
    return () => window.clearTimeout(timer);
  }, [say]);

  // 卸载：清理所有定时器 / 监听 / 变量，避免残留（spec §9.3）。
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      replyEpochRef.current += 1;
      for (const timer of [
        longPressTimerRef.current,
        chatterTimerRef.current,
        hintTimerRef.current,
        noticeTimerRef.current,
        notifyFlashTimerRef.current,
        dizzyTimerRef.current,
        happyTimerRef.current,
        bounceTimerRef.current,
        restoreTimerRef.current,
        roamTimerRef.current,
        roamCooldownTimerRef.current,
        voiceShyTimerRef.current,
      ]) {
        if (timer) window.clearTimeout(timer);
      }
      // 卸载：停止朗读 + 释放麦克风（spec §15.1）。
      voiceSeqRef.current += 1;
      stopPetSpeech();
      if (micSessionRef.current) {
        try {
          micSessionRef.current.cancel();
        } catch {
          // 忽略。
        }
        micSessionRef.current = null;
      }
      if (dragRafRef.current) window.cancelAnimationFrame(dragRafRef.current);
      document.body.classList.remove("ai-pet-dragging");
      const root = rootRef.current;
      root?.classList.remove("is-roaming");
      root?.style.removeProperty("--pet-look-x");
      root?.style.removeProperty("--pet-look-y");
      root?.style.removeProperty("--pet-roam-duration");
    };
  }, []);

  // 隐藏 / 睡觉时收起所有浮层，避免「宠物没了、卡还在」。
  useEffect(() => {
    if (!hidden) return;
    setCardOpen(false);
    setCardView("home");
    setMenuOpen(false);
    setWardrobeOpen(false);
    setSpeech(null);
    setHintVisible(false);
    setCurious(false);
  }, [hidden]);

  // ---- 指针 / 拖动 --------------------------------------------------------
  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (stateRef.current.hidden) return;
      pressRef.current = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        longFired: false,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 指针已经释放 / 浏览器限制：不影响后续逻辑。
      }
      clearLongPress();
      longPressTimerRef.current = window.setTimeout(() => {
        const press = pressRef.current;
        if (!press || press.moved) return;
        press.longFired = true;
        if (press.pointerType !== "mouse") suppressClickThrough();
        openMenu("pointer");
      }, LONG_PRESS_MS);
    },
    [clearLongPress, openMenu, suppressClickThrough],
  );

  const applyDrag = useCallback(() => {
    dragRafRef.current = 0;
    const anchor = anchorRef.current;
    const drag = dragRef.current;
    if (!anchor || !drag) return;
    const left = clampNumber(drag.x - drag.offsetX, drag.minLeft, drag.maxLeft);
    const top = clampNumber(drag.y - drag.offsetY, drag.minTop, drag.maxTop);
    anchor.style.left = `${Math.round(left)}px`;
    anchor.style.top = `${Math.round(top)}px`;
    anchor.style.right = "auto";
    anchor.style.bottom = "auto";
  }, []);

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      // 拖动优先于漫游：先按当前动画位置冻结，再进入跟手拖动。
      freezeRoamPosition();
      const rect = anchor.getBoundingClientRect();
      const shell = getShellRect();
      dragRef.current = {
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        minLeft: shell.left + EDGE,
        maxLeft: Math.max(shell.left + EDGE, shell.right - rect.width - EDGE),
        minTop: shell.top + EDGE,
        maxTop: Math.max(shell.top + EDGE, shell.bottom - rect.height - EDGE),
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
        startAt: Date.now(),
      };
      setDragging(true);
      setSpeech(null);
      setHintVisible(false);
      setNotice(null);
      setCurious(false);
      setCardOpen(false);
      setCardView("home");
      setMenuOpen(false);
      // 先把「右下角锚定」冻结成 left/top，避免第一次移动时跳变。
      anchor.style.left = `${Math.round(rect.left)}px`;
      anchor.style.top = `${Math.round(rect.top)}px`;
      anchor.style.right = "auto";
      anchor.style.bottom = "auto";
    },
    [freezeRoamPosition],
  );

  const finishDrag = useCallback(() => {
    if (dragRafRef.current) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = 0;
    }
    applyDrag();
    // 抚摸检测：拖得慢、移动又小 → 当成「摸一摸」撒娇，而不是搬位置。
    const drag = dragRef.current;
    if (drag && typeof drag.startAt === "number") {
      const distance = Math.hypot(drag.x - drag.startX, drag.y - drag.startY);
      const duration = Date.now() - drag.startAt;
      if (distance >= 8 && distance < 70 && duration >= 550) {
        triggerHappy();
        burstHearts(3);
        say("好舒服呀，再摸摸～");
      }
    }
    const anchor = anchorRef.current;
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      const shell = getShellRect();
      const minLeft = shell.left + EDGE;
      const maxLeft = Math.max(minLeft, shell.right - rect.width - EDGE);
      const minTop = shell.top + EDGE;
      const maxTop = Math.max(minTop, shell.bottom - rect.height - EDGE);
      const x = maxLeft - minLeft > 0 ? (rect.left - minLeft) / (maxLeft - minLeft) : 0.5;
      const y = maxTop - minTop > 0 ? (rect.top - minTop) / (maxTop - minTop) : 0.5;
      setPosNorm({
        x: Math.round(clampNumber(x, 0, 1) * 10000) / 10000,
        y: Math.round(clampNumber(y, 0, 1) * 10000) / 10000,
      });
      roamDriftedRef.current = false;
    }
    dragRef.current = null;
    setDragging(false);
    // 用户刚摆好的位置先尊重 20 秒（spec §14.2 第 5 条）。
    startRoamCooldown();
  }, [applyDrag, burstHearts, say, startRoamCooldown, triggerHappy]);

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const press = pressRef.current;
      if (!press || press.pointerId !== event.pointerId) return;
      if (!press.moved) {
        const dx = event.clientX - press.startX;
        const dy = event.clientY - press.startY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        press.moved = true;
        clearLongPress();
        startDrag(event);
      }
      const drag = dragRef.current;
      if (!drag) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      if (!dragRafRef.current) dragRafRef.current = window.requestAnimationFrame(applyDrag);
    },
    [applyDrag, clearLongPress, startDrag],
  );

  const handleTap = useCallback((source: CardSource = "pointer") => {
    const current = stateRef.current;
    if (current.quietUntil > Date.now()) {
      wakePet();
      return;
    }
    if (dizzy) return;
    const timestamp = Date.now();
    const recent = pokRef.current.filter((time) => timestamp - time < POKE_WINDOW_MS);
    recent.push(timestamp);
    pokRef.current = recent;
    if (recent.length >= POKE_LIMIT) {
      pokRef.current = [];
      triggerDizzy();
      return;
    }
    // 连点彩蛋：3 秒内快速点 3 下 → 开心转圈 + 冒爱心 + 一句俏皮话。
    if (recent.length === 3) {
      triggerHappy();
      triggerBounce();
      burstHearts(4);
      say(PET_PLAY_LINES[Math.floor(Math.random() * PET_PLAY_LINES.length)]);
      return;
    }
    if (canHover) {
      if (timestamp - lastTapAtRef.current <= DOUBLE_TAP_MS) {
        lastTapAtRef.current = 0;
        closeCard();
        closeMenu();
        triggerHappy();
        triggerBounce();
        propsRef.current.onOpenAiChat();
        return;
      }
      lastTapAtRef.current = timestamp;
    }
    // 衣橱面板打开时，再点宠物 = 关闭并恢复漫游。
    if (current.wardrobeOpen) {
      closeWardrobe(true);
      return;
    }
    // 语音面板打开时，再点宠物 = 停止并关闭（spec §15.1）；
    // 如果语音刚被关掉，这一下直接回旧快捷卡，不用点两次。
    if (current.voiceOpen) {
      closeVoicePanel(true);
      if (!voiceClickMode) openCard("home", source);
      return;
    }
    if (current.cardOpen) {
      closeCard(true);
      return;
    }
    if (source === "pointer") suppressClickThrough();
    // 语音默认开启时单击走语音面板（问候 + 自动听）；关闭/手机/无 TTS 仍是旧快捷卡。
    if (!voiceClickMode && !isMobile && voicePrefs.enabled && voicePrefs.clickAction === "voice") {
      // 降级：仍然打开旧卡片，但告诉用户为什么不是语音。
      if (!ttsAvailable) {
        propsRef.current.onNotice("这台浏览器不能语音朗读，先用文字吧");
      } else if (!asrEnabled) {
        propsRef.current.onNotice("语音识别暂时没开，先用文字吧；音色可在设置里调");
      }
    }
    if (voiceClickMode) {
      openVoicePanel();
      triggerBounce();
      return;
    }
    openCard("home", source);
    triggerHappy();
    triggerBounce();
  }, [
    canHover,
    closeCard,
    closeMenu,
    closeVoicePanel,
    closeWardrobe,
    dizzy,
    openCard,
    openVoicePanel,
    burstHearts,
    triggerBounce,
    triggerDizzy,
    triggerHappy,
    asrEnabled,
    isMobile,
    suppressClickThrough,
    ttsAvailable,
    voiceClickMode,
    voicePrefs.clickAction,
    voicePrefs.enabled,
    wakePet,
  ]);

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const press = pressRef.current;
      pressRef.current = null;
      clearLongPress();
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // 指针已经释放：忽略。
      }
      if (!press) return;
      if (press.moved) {
        finishDrag();
        return;
      }
      if (press.longFired) return;
      handleTap("pointer");
    },
    [clearLongPress, finishDrag, handleTap],
  );

  const handlePointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      pressRef.current = null;
      clearLongPress();
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // 忽略。
      }
      if (dragRef.current) finishDrag();
    },
    [clearLongPress, finishDrag],
  );

  const handleContextMenu = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      clearLongPress();
      if (menuOpen) return;
      openMenu("pointer");
    },
    [clearLongPress, menuOpen, openMenu],
  );

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "F10" && event.shiftKey) {
        event.preventDefault();
        openMenu("keyboard");
        return;
      }
      if (event.key === "ContextMenu" || event.key === "Apps") {
        event.preventDefault();
        openMenu("keyboard");
      }
    },
    [openMenu],
  );

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      // 键盘 / 读屏的合成点击（detail === 0）走键盘来源的 tap（焦点进卡片）；
      // 指针点击已由 pointerup 处理。
      if (event.detail !== 0) return;
      handleTap("keyboard");
    },
    [handleTap],
  );

  const handleHoverEnter = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    // 只有鼠标悬停才暂停漫游（触屏 pointerenter 不算「悬停」）。
    if (event.pointerType === "mouse") setHovering(true);
    if (!canHover || dragging) return;
    setCurious(true);
    if (speech || cardOpen || menuOpen || notice) return;
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = 0;
      if (stateRef.current.cardOpen || stateRef.current.menuOpen) return;
      setHintVisible(true);
    }, HOVER_HINT_MS);
  }, [canHover, cardOpen, dragging, menuOpen, notice, speech]);

  const handleHoverLeave = useCallback(() => {
    setHovering(false);
    setCurious(false);
    setHintVisible(false);
    if (hintTimerRef.current) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = 0;
    }
  }, []);

  const handleFocus = useCallback(() => {
    if (canHover) setCurious(true);
  }, [canHover]);

  const handleBlur = useCallback(() => {
    setCurious(false);
  }, []);

  /** 卡片键盘导航：上下键在按钮之间走，Esc 由全局监听处理。 */
  const handleCardKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const root = cardStyle.ref.current;
    if (!root) return;
    const buttons = Array.from(
      root.querySelectorAll<HTMLElement>(
        "button:not([disabled]), [role='menuitem']:not([disabled])",
      ),
    );
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    const next =
      event.key === "ArrowDown"
        ? buttons[(index + 1 + buttons.length) % buttons.length]
        : buttons[(index - 1 + buttons.length) % buttons.length];
    next?.focus();
  }, []);

  // ---- 卡片动作 -----------------------------------------------------------
  const openConversationAndClose = useCallback(
    (conversationId: string) => {
      closeCard(false);
      propsRef.current.onOpenConversation(conversationId);
    },
    [closeCard],
  );

  const handleFillCandidate = useCallback(
    (candidate: AiCandidate, index: number) => {
      setFilledIndex(index);
      propsRef.current.onFillDraft(candidate.text);
      propsRef.current.onNotice("已填进输入框，发送前可以继续改");
      announce("已填进输入框");
      if (stateRef.current.isMobile) closeCard(false);
    },
    [announce, closeCard],
  );

  const handleSendCandidate = useCallback(
    (candidate: AiCandidate) => {
      const conversation = propsRef.current.activeConversation;
      if (!conversation) return;
      propsRef.current.onSendText(conversation.id, candidate.text);
      propsRef.current.onNotice(`已发给${conversation.peer?.name ?? "对方"}`);
      announce(`已发给${conversation.peer?.name ?? "对方"}`);
      closeCard(false);
    },
    [announce, closeCard],
  );

  const resetPosition = useCallback(() => {
    roamDriftedRef.current = false;
    setPosNorm(null);
    window.requestAnimationFrame(() => applyPosition());
  }, [applyPosition]);

  /** 设置卡 / 菜单的「自由活动」开关：关掉时把当前飘到的位置固化成用户位置。 */
  const toggleRoam = useCallback(() => {
    if (isMobile) return;
    if (roam) {
      freezeRoamPosition();
      persistCurrentPositionAsNorm();
    }
    setRoam((value) => !value);
  }, [freezeRoamPosition, isMobile, persistCurrentPositionAsNorm, roam]);

  const pickSkin = useCallback((next: PetSkinId) => setSkin(next), []);
  /**
   * 性别联动语音（spec §16.3）：
   * - 用户手动选过具体音色 → 保留；只有当 voiceURI 是「自动」（null 或等于旧性别自动音色）
   *   时才按新性别重新 pickDefaultVoice；
   * - 男版没有中文男声时回退系统默认音色 + pitch 0.95，设置里由面板提示安装系统男声；
   * - petVoice 的 gender 字段由 task-15 落盘；未落盘前这一步自动跳过（不产生半截状态）。
   */
  const syncGenderVoice = useCallback(
    (next: PetGender) => {
      const previous = voicePrefsRef.current;
      const previousGender = previous.gender;
      const previousVoiceURI = previous.voiceURI;
      // 性别字段先立即同步并落盘（spec §16.4：切性别立即写两份存储）。
      applyVoicePrefs({ gender: next });
      void listPetVoices()
        .then((list) => {
          if (!aliveRef.current) return;
          // 「自动」= voiceURI 为 null，或等于切之前那个性别自动挑出来的音色
          //（兼容旧版本把自动音色回填成具体 URI 的数据）。
          const previousAuto = pickDefaultVoice(list, previousGender);
          const isAuto =
            previousVoiceURI === null ||
            (previousAuto !== null && previousVoiceURI === previousAuto.uri);
          if (!isAuto) return; // 用户显式挑过的具体音色保留
          const patch: Partial<PetVoicePrefs> = { voiceURI: null };
          const nextAuto = pickDefaultVoice(list, next);
          // 男版要求「中文男声」：pickDefaultVoice 在只有中文女声时会把 chinese[0]
          // 兜底返回，这里再按 female 标记判断是否真的匹配到了男声。
          const matchedGender =
            next === "male"
              ? Boolean(nextAuto && nextAuto.female === false)
              : Boolean(nextAuto);
          if (!matchedGender) {
            // 没有对应性别的中文音色：回退系统默认音色 + pitch 0.95
            //（语音面板里已有「可在系统设置装一个」的提示）。
            patch.pitch = 0.95;
            genderPitchFallbackRef.current = true;
          } else if (genderPitchFallbackRef.current) {
            patch.pitch = 1;
            genderPitchFallbackRef.current = false;
          }
          applyVoicePrefs(patch);
        })
        .catch(() => undefined);
    },
    [applyVoicePrefs],
  );

  // 两套存储（宠物性别 / 语音性别）对齐：旧数据/换设备可能只有一边是 male。
  useEffect(() => {
    if (genderVoiceReconciledRef.current) return;
    genderVoiceReconciledRef.current = true;
    if (voicePrefs.gender === gender && voicePrefs.voiceURI === null) return;
    syncGenderVoice(gender);
  }, [gender, voicePrefs.gender, voicePrefs.voiceURI, syncGenderVoice]);

  /** 切换助手性别：立即生效 + 写盘；语音开启时说一句中性短反应。 */
  const changeGender = useCallback(
    (next: PetGender) => {
      if (genderRef.current === next) return;
      syncGenderVoice(next);
      genderRef.current = next;
      setGender(next);
      const phase = voicePhaseRef.current;
      if (
        ttsAvailable &&
        voicePrefsRef.current.enabled &&
        phase !== "listening" &&
        phase !== "transcribing"
      ) {
        if (voiceOpenRef.current) {
          // 语音面板开着：走面板状态机（会显示说话/结果）。
          speakVoice("好，换个样子。");
        } else {
          // 面板没开：只借用 TTS 说一句，不把面板状态机卡在 speaking。
          speakPetText("好，换个样子。", voicePrefsRef.current, {});
        }
      }
    },
    [speakVoice, syncGenderVoice, ttsAvailable],
  );

  const pickSize = useCallback((next: PetSize) => setSize(next), []);
  const toggleChatter = useCallback(() => setChatter((value) => !value), []);

  const retryUnavailable = useCallback(() => {
    setAiStatus("unknown");
    aiStatusRefValue.current = "unknown";
    setReplyPhase("idle");
    if (replyContextReady) void startReply();
  }, [replyContextReady, startReply]);
  // ---- 菜单键盘导航 -------------------------------------------------------
  const handleMenuKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const items = Array.from(
        menuStyle.ref.current?.querySelectorAll<HTMLElement>(
          '[role="menuitem"]:not([disabled])',
        ) ?? [],
      );
      if (!items.length) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(index + 1 + items.length) % items.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[(index - 1 + items.length) % items.length]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        items[items.length - 1]?.focus();
      } else if (event.key === "Tab") {
        closeMenu(false);
      }
    },
    [closeMenu, menuStyle.ref],
  );

  // 菜单一出现就把焦点送进去（右键 / 长按也能用键盘上下键操作）。
  useEffect(() => {
    if (!menuOpen) return;
    const frame = window.requestAnimationFrame(() => {
      menuStyle.ref.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
        ?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [menuOpen, menuStyle.ref]);

  // ---- 渲染用的派生文案 ---------------------------------------------------
  const clockNow = clockText(now);
  const greeting = greetingOf(now.getHours());
  const countdown = countdownToNextHour(now);
  const badgeText = safeUnreadTotal > 99 ? "99+" : String(safeUnreadTotal);

  const homeStatusLine = topLoudUnread
    ? `${topLoudUnread.peer?.name || "有人"} 给你发了 ${
        topLoudUnread.unreadCount
      } 条${
        topLoudUnread.lastMessage
          ? `：${truncateText(messagePreview(topLoudUnread.lastMessage), 20)}`
          : ""
      }`
    : safeReminderCount > 0
      ? `有 ${safeReminderCount} 个提醒到点了，别忘了。`
      : "现在没人找你，去摸摸鱼吧";
  const homeSubLine =
    safeUnreadTotal > 0
      ? `${safeOnlineCount} 位好友在线 · 你有 ${safeUnreadTotal} 条未读`
      : `${safeOnlineCount} 位好友在线 · 安心摸鱼`;

  const typedSpeechText = speech
    ? lowPerf || typedCount >= speech.text.length
      ? speech.text
      : speech.text.slice(0, Math.max(0, typedCount))
    : "";

  const mascotClassName = [
    bouncing ? "is-bounce" : "",
    happy ? "is-hop" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const cardTitle =
    cardView === "time"
      ? "现在几点"
      : cardView === "who"
        ? "谁找我"
        : cardView === "reply"
          ? "帮我回复"
          : cardView === "ask"
            ? "问问我"
            : cardView === "settings"
              ? "设置"
              : "";

  const lastIncomingPreview = lastIncoming
    ? truncateText(
        lastIncoming.type === "text"
          ? lastIncoming.content
          : messagePreview(lastIncoming),
        40,
      )
    : "";

  const menuItems: Array<{
    id: string;
    label: string;
    icon: IconName;
    count?: number;
    hint?: string;
    disabled?: boolean;
    divider?: boolean;
    run: () => void;
  }> = [
    {
      id: "time",
      label: "现在几点",
      icon: "clock",
      run: () => openCard("time", "pointer"),
    },
    {
      id: "who",
      label: "谁找我",
      icon: "bell",
      count: safeUnreadTotal,
      run: () => openCard("who", "pointer"),
    },
    {
      id: "reminders",
      label: "我的提醒",
      icon: "calendar",
      count: safeReminderCount,
      run: () => {
        closeMenu(false);
        onOpenReminders();
      },
    },
    {
      id: "roam",
      label: "自由活动",
      icon: "compass",
      hint: isMobile ? "仅桌面" : roam ? "开 · 点击停住" : "关 · 点击继续",
      disabled: isMobile,
      run: () => toggleRoam(),
    },
    {
      id: "reply",
      label: "帮我回复",
      icon: "pencil",
      disabled: !replyContextReady || aiStatus === "unavailable",
      hint: !replyContextReady
        ? "先打开一个聊天"
        : aiStatus === "unavailable"
          ? "AI 暂时不可用"
          : undefined,
      run: () => openCard("reply", "pointer"),
    },
    {
      id: "ai",
      label: "和 AI 助手聊两句",
      icon: "spark",
      run: () => {
        closeMenu(false);
        onOpenAiChat();
      },
    },
    { id: "divider", label: "", icon: "minus", divider: true, run: () => {} },
  ];

  if (quiet) {
    menuItems.push({
      id: "wake",
      label: "醒来",
      icon: "sun",
      run: () => {
        closeMenu(false);
        wakePet();
      },
    });
  } else {
    menuItems.push(
      {
        id: "sleep15",
        label: "睡 15 分钟",
        icon: "moon",
        run: () => {
          closeMenu(false);
          sleepPet(SLEEP_15_MS);
        },
      },
      {
        id: "sleep60",
        label: "睡 1 小时",
        icon: "moon",
        run: () => {
          closeMenu(false);
          sleepPet(SLEEP_60_MS);
        },
      },
    );
  }

  // ---- 桌宠静音：关掉语音朗读、新消息语音提醒，立即停正在说的话。
  const petMuted = !voicePrefs.enabled;
  menuItems.push({
    id: "toggleMute",
    label: petMuted ? "取消静音" : "静音",
    icon: "volumeOff",
    run: () => {
      closeMenu(false);
      applyVoicePrefs({ enabled: petMuted });
    },
  });

  menuItems.push(
    {
      id: "settings",
      label: "设置",
      icon: "settings",
      run: () => openCard("settings", "pointer"),
    },
    {
      id: "hide",
      label: "藏起来",
      icon: "wave",
      run: () => hidePet(),
    },
  );

  // 隐藏后 12 秒内只留唤醒胶囊，之后整层从 DOM 移除（监听仍在，等外部事件）。
  if (hidden && !restoreVisible) return null;

  return (
    <div
      className={`ai-pet${dragging ? " is-dragging" : ""}${
        isMobile && inputFocused ? " is-typing" : ""
      }${inGame ? " is-game-hidden" : ""}`}
      data-expression={expression}
      data-quiet={quiet ? "true" : "false"}
      data-skin={skin}
      data-size={size}
      data-gender={gender}
      data-hidden={hidden ? "true" : "false"}
      data-game={inGame ? "true" : "false"}
      data-typing={isMobile && inputFocused ? "true" : "false"}
      data-roaming={roamingEnabled ? "true" : "false"}
      data-gliding={gliding ? "true" : "false"}
      data-voice={
        voicePhase === "listening"
          ? "listening"
          : voicePhase === "speaking"
            ? "speaking"
            : "idle"
      }
      ref={rootRef}
    >
      <div className="ai-pet-anchor" ref={anchorRef}>
        {hidden ? (
          <button
            type="button"
            className="ai-pet-restore"
            data-testid="ai-pet-restore"
            ref={restoreRef}
            onClick={() => restorePet()}
            aria-label={`唤醒${petName}`}
          >
            <span className="ai-pet-restore-star" aria-hidden="true">
              ✦
            </span>
            <span>唤醒{petName}</span>
          </button>
        ) : (
          <>
            <span
              className="ai-pet-ghost"
              style={{ width: sizePx, height: sizePx }}
              aria-hidden="true"
            />
            <button
              type="button"
              className="ai-pet-hit"
              data-testid="ai-pet"
              data-expression={expression}
              data-quiet={quiet ? "true" : "false"}
              data-gender={gender}
              ref={petButtonRef}
              role="button"
              tabIndex={0}
              aria-label="泡泡精灵，点开看时间和消息"
              aria-haspopup="dialog"
              aria-expanded={cardOpen}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              onContextMenu={handleContextMenu}
              onKeyDown={handleKeyDown}
              onClick={handleClick}
              onPointerEnter={handleHoverEnter}
              onPointerLeave={handleHoverLeave}
              onFocus={handleFocus}
              onBlur={handleBlur}
            >
              <MascotWithLook
                expression={expression}
                talking={talking}
                skin={skin}
                size={sizePx}
                gender={gender}
                look={petLook}
                facing={facing}
                gliding={gliding}
                className={mascotClassName}
              />
              {safeUnreadTotal > 0 && (
                <span
                  className="ai-pet-badge"
                  data-testid="ai-pet-badge"
                  aria-hidden="true"
                >
                  {badgeText}
                </span>
              )}
              {petMuted && (
                <span
                  className="ai-pet-mute-badge"
                  data-testid="ai-pet-mute-badge"
                  aria-label="桌宠已静音"
                  title="桌宠已静音"
                >
                  <Icon name="volumeOff" size={11} />
                </span>
              )}
            </button>

            {hearts.map((id, index) => (
              <span
                key={id}
                className="ai-pet-heart"
                style={{ left: `${34 + (index % 3) * 16}%` }}
                aria-hidden="true"
              >
                {index % 2 === 0 ? "💗" : "🩷"}
              </span>
            ))}

            {speech && !notice && (
              <div
                className="ai-pet-pop ai-pet-say"
                data-side={speechStyle.side}
                style={speechStyle.style}
                ref={speechStyle.ref}
                aria-hidden="true"
              >
                <span className="ai-pet-say-text">{typedSpeechText}</span>
                {!lowPerf && typedCount < speech.text.length && (
                  <span className="ai-pet-say-caret" aria-hidden="true" />
                )}
              </div>
            )}

            {hintVisible && !speech && !notice && (
              <div
                className="ai-pet-pop ai-pet-hint"
                data-side={hintStyle.side}
                style={hintStyle.style}
                ref={hintStyle.ref}
                aria-hidden="true"
              >
                点我：几点 · 谁找我 · 帮我回复
              </div>
            )}

            {notice && !cardOpen && !menuOpen && (
              <button
                type="button"
                className="ai-pet-pop ai-pet-notif"
                data-testid="ai-pet-notification"
                data-side={noticeStyle.side}
                data-kind={notice.kind}
                style={noticeStyle.style}
                ref={noticeStyle.ref}
                onClick={() => {
                  const current = notice;
                  setNotice(null);
                  if (!current) return;
                  if (current.kind === "reminders") onOpenReminders();
                  else onOpenConversation(current.conversationId);
                }}
              >
                {notice.kind === "message" ? (
                  <>
                    <span
                      className="ai-pet-notif-avatar"
                      style={{ background: notice.color }}
                      aria-hidden="true"
                    >
                      {(notice.name || "?").slice(0, 1)}
                    </span>
                    <span className="ai-pet-notif-main">
                      <span className="ai-pet-notif-title">
                        {notice.isAi
                          ? `${AI_ASSISTANT_NAME}回你了`
                          : `${notice.name} · ${notice.count} 条新消息`}
                      </span>
                      {notice.preview && (
                        <span className="ai-pet-notif-preview">{notice.preview}</span>
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="ai-pet-notif-avatar is-reminder" aria-hidden="true">
                      <Icon name="bell" size={14} />
                    </span>
                    <span className="ai-pet-notif-main">
                      <span className="ai-pet-notif-title">有 {notice.count} 个提醒到点了</span>
                      <span className="ai-pet-notif-preview">点开提醒中心看看</span>
                    </span>
                  </>
                )}
              </button>
            )}

            {/* 语音面板：`PetVoicePanel` 不带 fixed 定位，这里用统一的 pop 定位包一层。 */}
            {voiceOpen && !isMobile && (
              <div
                className="ai-pet-pop ai-pet-voice-pop"
                data-side={voiceStyle.side}
                style={voiceStyle.style}
                ref={voiceStyle.ref}
              >
                <PetVoicePanel
                  open={voiceOpen}
                  phase={voicePhase}
                  transcript={voiceTranscript}
                  reply={voiceReply}
                  error={voiceError}
                  supported={ttsAvailable}
                  asrEnabled={asrEnabled}
                  prefs={voicePrefs}
                  voices={voiceOptions}
                  settingsOpen={voiceSettingsOpen}
                  onClose={() => closeVoicePanel(true)}
                  onMic={() => void startVoiceListening()}
                  onStop={() => {
                    if (voicePhase === "listening") {
                      void stopVoiceListening();
                    } else if (voicePhase === "transcribing") {
                      voiceSeqRef.current += 1;
                      setVoicePhase("idle");
                    } else {
                      // 说话中 / idle：立即静音。
                      stopPetSpeech();
                      setVoicePhase(voiceTranscript ? "result" : "idle");
                    }
                  }}
                  onOpenCard={() => {
                    closeVoicePanel(false);
                    openCard("home", "external");
                  }}
                  onOpenSettings={() => {
                    pauseVoiceActivity();
                    setVoiceSettingsOpen(true);
                  }}
                  onCloseSettings={() => setVoiceSettingsOpen(false)}
                  onSelectVoice={(uri) => applyVoicePrefs({ voiceURI: uri || null })}
                  onTestVoice={() =>
                    speakVoice(`你好呀，我是${petName}。`, () => setVoicePhase("idle"))
                  }
                  onUpdatePrefs={applyVoicePrefs}
                  onAskAi={() => {
                    closeVoicePanel(false);
                    propsRef.current.onOpenAiChat();
                  }}
                  onRetry={() => {
                    setVoiceError("");
                    setVoicePhase("idle");
                    void startVoiceListening();
                  }}
                  onDismissError={() => {
                    setVoiceError("");
                    setVoicePhase("idle");
                  }}
                />
              </div>
            )}

            {/* 泡泡衣橱：桌面 only；打开时冻结漫游（roamAllowed 已含 !wardrobeOpen）。 */}
            {wardrobeOpen && !isMobile && (
              <div
                className="ai-pet-pop ai-pet-wardrobe-pop"
                data-side={wardrobeStyle.side}
                style={wardrobeStyle.style}
                ref={wardrobeStyle.ref}
              >
                <PetWardrobe
                  open={wardrobeOpen}
                  petName={petName}
                  gender={gender}
                  skin={skin}
                  balance={effectiveCoinBalance}
                  coinName={safeCoinName}
                  catalog={cosmeticsCatalog}
                  look={petLook}
                  owned={cosmeticsOwned}
                  customDesigns={customDesigns}
                  loading={wardrobeLoading}
                  error={wardrobeError}
                  purchasePendingId={purchasePendingId}
                  savePending={lookSavePending}
                  onClose={() => closeWardrobe(true)}
                  onOpenCoinCenter={() => {
                    closeWardrobe(false);
                    onOpenCoinCenter();
                  }}
                  onRetry={() => void loadCosmetics({ force: true })}
                  onEquip={handleWardrobeEquip}
                  onPurchase={(itemId) => void handleWardrobePurchase(itemId)}
                  onSaveDesign={handleWardrobeSaveDesign}
                  onDeleteDesign={handleWardrobeDeleteDesign}
                  onNotice={(text) => propsRef.current.onNotice(text)}
                />
              </div>
            )}

            {cardOpen && (
              <div
                className={`ai-pet-pop ai-pet-card${isMobile ? " is-sheet" : ""}`}
                data-testid="ai-pet-card"
                data-view={cardView}
                data-side={cardStyle.side}
                style={cardStyle.style}
                ref={cardStyle.ref}
                role="dialog"
                aria-modal="false"
                aria-label={`${petName}的快捷面板`}
                onKeyDown={handleCardKeyDown}
              >
                <div className="ai-pet-card-head">
                  {cardView !== "home" ? (
                    <button
                      type="button"
                      className="ai-pet-round-btn"
                      aria-label="回到快捷卡"
                      onClick={() => setCardView("home")}
                    >
                      <Icon name="chevronLeft" size={15} />
                    </button>
                  ) : (
                    <span className="ai-pet-card-face" aria-hidden="true">
                      <MascotWithLook
                        expression={expression}
                        skin={skin}
                        size={38}
                        gender={gender}
                        look={petLook}
                      />
                    </span>
                  )}
                  <div className="ai-pet-card-title">
                    <b>{cardView === "home" ? petName : cardTitle}</b>
                    <small>
                      {quiet ? "睡着呢" : "在呢"} · {clockNow}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="ai-pet-round-btn"
                    aria-label={`收起${petName}面板`}
                    onClick={() => closeCard(true)}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>

                {cardView === "home" && (
                  <>
                    <div className="ai-pet-grid">
                      <button
                        type="button"
                        className="ai-pet-grid-btn"
                        data-pet-action="time"
                        onClick={() => setCardView("time")}
                      >
                        <span className="ai-pet-grid-icon" aria-hidden="true">
                          <Icon name="clock" size={16} />
                        </span>
                        <span>现在几点</span>
                      </button>
                      <button
                        type="button"
                        className="ai-pet-grid-btn"
                        data-pet-action="who"
                        onClick={() => setCardView("who")}
                      >
                        <span className="ai-pet-grid-icon" aria-hidden="true">
                          <Icon name="bell" size={16} />
                        </span>
                        <span>谁找我</span>
                        {safeUnreadTotal > 0 && (
                          <span className="ai-pet-grid-count" aria-hidden="true">
                            {badgeText}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        className="ai-pet-grid-btn"
                        data-pet-action="reminders"
                        onClick={() => {
                          closeCard(false);
                          onOpenReminders();
                        }}
                      >
                        <span className="ai-pet-grid-icon" aria-hidden="true">
                          <Icon name="calendar" size={16} />
                        </span>
                        <span>我的提醒</span>
                        {safeReminderCount > 0 && (
                          <span className="ai-pet-grid-count" aria-hidden="true">
                            {safeReminderCount}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        className="ai-pet-grid-btn"
                        data-pet-action="reply"
                        onClick={() => openCard("reply", "pointer")}
                      >
                        <span className="ai-pet-grid-icon" aria-hidden="true">
                          <Icon name="pencil" size={16} />
                        </span>
                        <span>帮我回复</span>
                      </button>
                      <button
                        type="button"
                        className="ai-pet-grid-btn is-ask"
                        data-pet-action="ask"
                        data-testid="ai-pet-ask-entry"
                        onClick={() => {
                          resetAsk();
                          openCard("ask", "pointer");
                        }}
                      >
                        <span className="ai-pet-grid-icon" aria-hidden="true">
                          <Icon name="spark" size={16} />
                        </span>
                        <span>问问我（可发照片 / 文档）</span>
                      </button>
                    </div>

                    <p className="ai-pet-status-line">{homeStatusLine}</p>
                    <p className="ai-pet-sub-line">{homeSubLine}</p>

                    {/* 金币余额 + 金币中心入口：快捷卡底部一行，称呼跟着形象名走。 */}
                    <button
                      type="button"
                      className="ai-pet-coin"
                      data-testid="ai-pet-coin"
                      onClick={() => {
                        closeCard(false);
                        onOpenCoinCenter();
                      }}
                      aria-label={`金币中心：当前 ${coinBalanceLabel} ${safeCoinName}`}
                    >
                      <span className="ai-pet-coin-icon" aria-hidden="true">
                        🫧
                      </span>
                      <b>{coinBalanceLabel}</b>
                      <span>{safeCoinName}</span>
                      <span className="ai-pet-coin-link">金币中心 ›</span>
                    </button>

                    <div className="ai-pet-card-foot">
                      {aiEntryAvailable && (
                        <button
                          type="button"
                          className="ai-pet-ai-btn"
                          onClick={() => {
                            closeCard(false);
                            onOpenAiChat();
                          }}
                        >
                          <span aria-hidden="true">✦</span> 和 AI 助手聊两句
                        </button>
                      )}
                      {!isMobile && (
                        <button
                          type="button"
                          className="ai-pet-icon-btn"
                          data-testid="ai-pet-wardrobe-entry"
                          aria-label="打开 Paopao衣橱"
                          title="泡泡衣橱"
                          onClick={() => openWardrobe()}
                        >
                          <span className="ai-pet-wardrobe-entry-icon" aria-hidden="true">
                            👗
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="ai-pet-icon-btn"
                        data-testid="ai-pet-settings"
                        aria-label={`${petName}设置`}
                        title={`${petName}设置`}
                        onClick={() => setCardView("settings")}
                      >
                        <Icon name="settings" size={15} />
                      </button>
                      <button
                        type="button"
                        className="ai-pet-icon-btn"
                        aria-label={quiet ? `叫醒${petName}` : `让${petName}睡一会儿`}
                        title={quiet ? "叫醒" : "睡 15 分钟"}
                        onClick={() => (quiet ? wakePet() : sleepPet(SLEEP_15_MS))}
                      >
                        <Icon name={quiet ? "sun" : "moon"} size={15} />
                      </button>
                    </div>
                  </>
                )}

                {cardView === "time" && (
                  <div className="ai-pet-time">
                    <div className="ai-pet-clock" data-testid="ai-pet-clock">
                      {clockNow}
                    </div>
                    <p className="ai-pet-date">
                      {now.getMonth() + 1} 月 {now.getDate()} 日 {weekdayText(now)}
                    </p>
                    <p className="ai-pet-countdown">
                      距离 {countdown.label} 还有 {countdown.minutes} 分钟
                    </p>
                    <p className="ai-pet-greeting">{greeting}。</p>
                  </div>
                )}

                {cardView === "who" && (
                  <div className="ai-pet-who">
                    <p className="ai-pet-who-sum">
                      {loudUnread.length > 0
                        ? `${loudUnread.length} 个会话有 ${loudUnreadTotal} 条未读`
                        : "没有未读消息"}
                    </p>
                    {whoRows.map((conversation) => (
                      <button
                        key={conversation.id}
                        type="button"
                        className="ai-pet-unread-row"
                        data-testid="ai-pet-unread-row"
                        onClick={() => openConversationAndClose(conversation.id)}
                      >
                        <span
                          className="ai-pet-avatar"
                          style={{
                            background: conversation.peer?.avatarColor || "var(--blue)",
                          }}
                          aria-hidden="true"
                        >
                          {(conversation.peer?.name || "?").slice(0, 1)}
                        </span>
                        <span className="ai-pet-unread-main">
                          <span className="ai-pet-unread-top">
                            <b>{conversation.peer?.name || "某人"}</b>
                            <span className="ai-pet-unread-count">
                              {conversation.unreadCount} 条
                            </span>
                          </span>
                          <span className="ai-pet-unread-preview">
                            {conversation.lastMessage
                              ? truncateText(messagePreview(conversation.lastMessage), 30)
                              : "还没有消息"}
                          </span>
                        </span>
                        {isMutedConversation(conversation) && (
                          <span className="ai-pet-muted-tag">免打扰</span>
                        )}
                      </button>
                    ))}
                    {safeReminderCount > 0 && (
                      <button
                        type="button"
                        className="ai-pet-reminder-row"
                        onClick={() => {
                          closeCard(false);
                          onOpenReminders();
                        }}
                      >
                        <Icon name="calendar" size={15} />
                        <span>有 {safeReminderCount} 个提醒到点了</span>
                        <Icon name="chevronRight" size={13} />
                      </button>
                    )}
                    <p className="ai-pet-online-line">
                      {safeOnlineCount} 位好友在线
                      {mutedUnreadCount > 0
                        ? ` · 另有 ${mutedUnreadCount} 个免打扰会话`
                        : ""}
                    </p>
                    {!wsOnline && (
                      <p className="ai-pet-offline">网络断开中，消息可能延迟</p>
                    )}
                    {whoRows.length === 0 && safeReminderCount === 0 && (
                      <p className="ai-pet-empty">现在没人找你，去摸摸鱼吧。</p>
                    )}
                  </div>
                )}

                {cardView === "reply" && (
                  <div className="ai-pet-reply">
                    {replyContextReason ? (
                      <div className="ai-pet-reply-empty">
                        <p>{replyContextReason}</p>
                        {aiEntryAvailable && (
                          <button
                            type="button"
                            className="ai-pet-ai-btn"
                            onClick={() => {
                              closeCard(false);
                              onOpenAiChat();
                            }}
                          >
                            <span aria-hidden="true">✦</span> 和 AI 助手聊两句
                          </button>
                        )}
                      </div>
                    ) : replyPhase === "loading" ? (
                      <div className="ai-pet-reply-loading">
                        <span className="ai-pet-thinking-dots" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>我读一下你们聊到哪儿了…</span>
                      </div>
                    ) : replyPhase === "unavailable" ? (
                      <div className="ai-pet-reply-empty">
                        <p>AI 暂时用不了，可能是没配置或今天的额度用完了。</p>
                        <div className="ai-pet-reply-actions">
                          <button type="button" onClick={retryUnavailable}>
                            再试试
                          </button>
                          {aiEntryAvailable && (
                            <button
                              type="button"
                              onClick={() => {
                                closeCard(false);
                                onOpenAiChat();
                              }}
                            >
                              去和 AI 助手聊
                            </button>
                          )}
                        </div>
                      </div>
                    ) : replyPhase === "error" ? (
                      <div className="ai-pet-reply-empty">
                        <p>{replyError || "AI 暂时没接上。"}</p>
                        <div className="ai-pet-reply-actions">
                          <button type="button" onClick={() => void startReply()}>
                            <Icon name="refresh" size={13} /> 再试一次
                          </button>
                          <button type="button" onClick={() => setCardView("home")}>
                            关掉
                          </button>
                        </div>
                      </div>
                    ) : replyPhase === "ready" ? (
                      <>
                        <p className="ai-pet-reply-context">
                          对方最后一句：{lastIncomingPreview}
                        </p>
                        <div className="ai-pet-reply-list">
                          {replyCandidates.map((candidate, index) => (
                            <div
                              key={`${index}-${candidate.text}`}
                              className={`ai-pet-reply-row${
                                filledIndex === index ? " is-filled" : ""
                              }`}
                            >
                              <button
                                type="button"
                                className="ai-pet-reply-pick"
                                data-testid="ai-pet-reply-candidate"
                                aria-label={`把「${candidate.text}」填进输入框`}
                                onClick={() => handleFillCandidate(candidate, index)}
                              >
                                <span className="ai-pet-tone">{candidate.tone}</span>
                                <span className="ai-pet-reply-text">{candidate.text}</span>
                                {filledIndex === index && (
                                  <Icon name="check" size={13} />
                                )}
                              </button>
                              <button
                                type="button"
                                className="ai-pet-reply-send"
                                data-testid="ai-pet-reply-send"
                                aria-label={`直接发给对方：${candidate.text}`}
                                onClick={() => handleSendCandidate(candidate)}
                              >
                                直接发
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="ai-pet-reply-actions">
                          <button type="button" onClick={() => void startReply()}>
                            <Icon name="refresh" size={13} /> 换一批
                          </button>
                          <button type="button" onClick={() => setCardView("home")}>
                            关掉
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="ai-pet-reply-empty">
                        <p>我读了一下你们的聊天，选一句我帮你填进去。</p>
                      </div>
                    )}
                  </div>
                )}

                {cardView === "ask" && (
                  <div className="ai-pet-ask">
                    {askPhase === "loading" ? (
                      <div className="ai-pet-reply-loading">
                        <span className="ai-pet-thinking-dots" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                        <span>让我想想…</span>
                      </div>
                    ) : askPhase === "error" ? (
                      <div className="ai-pet-reply-empty">
                        <p>{askError || "AI 暂时没接上。"}</p>
                        <div className="ai-pet-reply-actions">
                          <button type="button" onClick={() => void handleAskSubmit()}>
                            <Icon name="refresh" size={13} /> 再试一次
                          </button>
                        </div>
                      </div>
                    ) : askPhase === "ready" && askAnswer ? (
                      <div className="ai-pet-ask-answer">
                        <p className="ai-pet-ask-answer-text">{askAnswer}</p>
                        <div className="ai-pet-reply-actions">
                          <button type="button" onClick={resetAsk}>
                            再问一个
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="ai-pet-ask-attach">
                          <button
                            type="button"
                            className="ai-pet-ask-chip"
                            data-testid="ai-pet-ask-image"
                            onClick={() => askImageInputRef.current?.click()}
                          >
                            <Icon name="image" size={14} />
                            发照片
                          </button>
                          <button
                            type="button"
                            className="ai-pet-ask-chip"
                            data-testid="ai-pet-ask-doc"
                            onClick={() => askDocInputRef.current?.click()}
                          >
                            <Icon name="paperclip" size={14} />
                            传文档
                          </button>
                        </div>
                        {askImage && (
                          <div className="ai-pet-ask-preview">
                            <img src={askImage} alt="待发送的照片" />
                            <button
                              type="button"
                              className="ai-pet-ask-preview-x"
                              aria-label="移除照片"
                              onClick={() => setAskImage(null)}
                            >
                              <Icon name="close" size={12} />
                            </button>
                          </div>
                        )}
                        {askDoc && (
                          <div className="ai-pet-ask-docrow">
                            <Icon name="file" size={14} />
                            <span>{askDoc.name}</span>
                            <button
                              type="button"
                              aria-label="移除文档"
                              onClick={() => setAskDoc(null)}
                            >
                              <Icon name="close" size={12} />
                            </button>
                          </div>
                        )}
                        <textarea
                          className="ai-pet-ask-input"
                          data-testid="ai-pet-ask-input"
                          placeholder="问我点什么吧…（可以配照片或文档）"
                          value={askText}
                          rows={3}
                          onChange={(event) => setAskText(event.target.value)}
                        />
                        <button
                          type="button"
                          className="ai-pet-ask-send"
                          data-testid="ai-pet-ask-send"
                          disabled={!askText.trim() && !askImage && !askDoc}
                          onClick={() => void handleAskSubmit()}
                        >
                          问{petName}
                        </button>
                      </>
                    )}
                    <input
                      ref={askImageInputRef}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={handleAskPickImage}
                    />
                    <input
                      ref={askDocInputRef}
                      type="file"
                      accept=".txt,.md,.csv,.json,.docx,.pdf,.log,.js,.ts,.py,.html,.xml,.yaml,.yml,.ini,.toml"
                      hidden
                      onChange={handleAskPickDoc}
                    />
                  </div>
                )}

                {cardView === "settings" && (
                  <div
                    className="ai-pet-settings"
                    data-testid="ai-pet-settings"
                  >
                    <div className="ai-pet-setting-row">
                      <span className="ai-pet-setting-label">大小</span>
                      <div
                        className="ai-pet-seg"
                        data-testid="ai-pet-size"
                        role="group"
                        aria-label={`${petName}大小`}
                      >
                        {SIZE_ORDER.map((value) => (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={size === value}
                            onClick={() => pickSize(value)}
                          >
                            {SIZE_LABEL[value]}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="ai-pet-setting-row">
                      <span className="ai-pet-setting-label">皮肤</span>
                      <div className="ai-pet-skins" role="group" aria-label={`${petName}皮肤`}>
                        {SKIN_ORDER.map((value) => (
                          <button
                            key={value}
                            type="button"
                            className="ai-pet-skin"
                            data-testid={`ai-pet-skin-${value}`}
                            data-skin-id={value}
                            aria-pressed={skin === value}
                            onClick={() => pickSkin(value)}
                          >
                            <i aria-hidden="true" />
                            <span>{SKIN_LABEL[value]}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    {!isMobile && (
                      <div className="ai-pet-setting-row">
                        <span className="ai-pet-setting-label">助手性别</span>
                        <div
                          className="ai-pet-seg"
                          data-testid="ai-pet-gender"
                          role="group"
                          aria-label="助手性别"
                        >
                          <button
                            type="button"
                            data-testid="ai-pet-gender-female"
                            aria-pressed={gender === "female"}
                            onClick={() => changeGender("female")}
                          >
                            女生
                          </button>
                          <button
                            type="button"
                            data-testid="ai-pet-gender-male"
                            aria-pressed={gender === "male"}
                            onClick={() => changeGender("male")}
                          >
                            男生
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="ai-pet-setting-row">
                      <span className="ai-pet-setting-label">主动说话</span>
                      <button
                        type="button"
                        className="ai-pet-switch"
                        role="switch"
                        aria-checked={chatter}
                        aria-label="主动说话"
                        onClick={toggleChatter}
                      >
                        <i aria-hidden="true" />
                      </button>
                    </div>
                    {!isMobile && (
                      <div className="ai-pet-setting-row">
                        <span className="ai-pet-setting-label">自由活动</span>
                        <button
                          type="button"
                          className="ai-pet-switch"
                          role="switch"
                          aria-checked={roam}
                          aria-label="自由活动"
                          data-testid="ai-pet-roam"
                          onClick={toggleRoam}
                        >
                          <i aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    {!isMobile && (
                      <div className="ai-pet-setting-row">
                        <span className="ai-pet-setting-label">泡泡衣橱</span>
                        <button
                          type="button"
                          className="ai-pet-setting-link"
                          data-testid="ai-pet-wardrobe-settings-entry"
                          onClick={() => {
                            closeCard(false);
                            openWardrobe();
                          }}
                        >
                          打开
                        </button>
                      </div>
                    )}
                    {!isMobile && (
                      <div className="ai-pet-setting-row">
                        <span className="ai-pet-setting-label">声音与音色</span>
                        <button
                          type="button"
                          className="ai-pet-setting-link"
                          data-testid="ai-pet-voice-entry"
                          onClick={() => {
                            closeCard(false);
                            openVoiceSettings();
                          }}
                        >
                          打开
                        </button>
                      </div>
                    )}
                    <div className="ai-pet-setting-actions">
                      <button type="button" onClick={resetPosition}>
                        回到右下角
                      </button>
                      <button type="button" onClick={() => hidePet()}>
                        藏起来
                      </button>
                    </div>
                    <p className="ai-pet-setting-hint">设置只存在这台设备上。</p>
                  </div>
                )}
              </div>
            )}

            {menuOpen && (
              <div
                className={`ai-pet-pop ai-pet-menu${isMobile ? " is-sheet" : ""}`}
                data-testid="ai-pet-menu"
                data-side={menuStyle.side}
                style={menuStyle.style}
                ref={menuStyle.ref}
                role="menu"
                aria-label={`${petName}的动作菜单`}
                onKeyDown={handleMenuKeyDown}
              >
                <div className="ai-pet-menu-head" role="presentation">
                  <b>{petName}</b>
                  <span>{quiet ? "睡着呢" : `在呢 · ${clockNow}`}</span>
                </div>
                {menuItems.map((item) =>
                  item.divider ? (
                    <div
                      key={item.id}
                      className="ai-pet-menu-divider"
                      role="separator"
                    />
                  ) : (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      className="ai-pet-menu-item"
                      disabled={item.disabled}
                      data-testid={`ai-pet-menu-${item.id}`}
                      onClick={() => {
                        closeMenu(false);
                        item.run();
                      }}
                    >
                      <span className="ai-pet-menu-icon" aria-hidden="true">
                        <Icon name={item.icon} size={15} />
                      </span>
                      <span className="ai-pet-menu-label">{item.label}</span>
                      {item.count ? (
                        <span className="ai-pet-menu-count" aria-hidden="true">
                          {item.count}
                        </span>
                      ) : null}
                      {item.hint ? (
                        <span className="ai-pet-menu-hint">{item.hint}</span>
                      ) : null}
                    </button>
                  ),
                )}
              </div>
            )}

            <div className="ai-pet-live" role="status" aria-live="polite">
              {liveText}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
