import type { Announcement, Conversation, Message, Reminder } from "./types.ts";
import { parseCallRecord } from "../../shared/callRecords.ts";
import { parseChatRecordContent } from "../../shared/chatRecords.ts";
import { RECALLED_MESSAGE_TEXT } from "../../shared/messages.ts";
import {
  giftMessageSummary,
  parseGiftMessageContent,
} from "../../shared/gifts.ts";
import { formatPokeNotice, parsePokeMessageContent } from "../../shared/pokes.ts";

/**
 * 系统通知：桌面版通过 preload 桥接到主进程的 macOS 通知中心；
 * 普通浏览器里退回 Web Notification API。
 *
 * 浏览器兜底要分两种环境：
 * - 桌面 Chrome / Edge / Firefox：`new Notification()` 可用，实例能直接挂 onclick；
 * - iOS / iPadOS Safari（含「添加到主屏幕」的 PWA）和 Android Chrome：
 *   不支持 `new Notification()` 构造器（抛 TypeError / Illegal constructor），
 *   只能走 `ServiceWorkerRegistration.showNotification()`，点击事件由 sw.js 的
 *   notificationclick 转发回页面。showWebNotification() 负责这层兼容。
 *
 * 设计目标：
 * - 用户切到其他软件、最小化窗口、关闭窗口（macOS 隐藏到 Dock）时仍能收到提醒；
 * - 通知会留在通知中心，锁屏/点亮屏幕后也能看到；
 * - 点击通知回到对应会话；读掉消息后把通知从通知中心清掉。
 */

export type NotifyPrefs = {
  enabled: boolean;
  sound: boolean;
  wakeScreen: boolean;
  /**
   * 通话提醒：来电响铃，页面不在前台时弹系统通知、闪标题。
   * 和「消息提醒」总开关相互独立——关掉消息提醒也不该漏接电话。
   */
  callAlerts: boolean;
  /**
   * 新消息提示音：用户在「提示音声音」里选中的本机音频 id（IndexedDB）。
   * null = 用系统默认提示音；播放逻辑见 messageSounds.ts。
   */
  customSoundId: string | null;
};

export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = {
  enabled: true,
  sound: true,
  wakeScreen: true,
  callAlerts: true,
  customSoundId: null,
};

const PREFS_KEY = "paopao:notification-prefs";

type NotifyPayload = {
  id: string;
  title: string;
  subtitle?: string;
  body: string;
  /** reminders 是提醒中心的伪会话 id；点通知时打开提醒中心。 */
  conversationId: string;
  groupId?: string;
  silent?: boolean;
  wake?: boolean;
  /** 特别关心：使用更醒目的提示音，并在标题前加星标。 */
  priority?: boolean;
  /**
   * 通知类型：
   * - call 走独立分组，标题/正文是来电信息，点击回到 Paopao接听；
   * - 桌面版对 call 会额外让 Dock 图标弹跳，直到用户回到 Paopao。
   */
  kind?: "message" | "reminder" | "announcement" | "call";
};

type NotifyResult = {
  ok: boolean;
  dryRun?: boolean;
  error?: string;
};

export type NotifyState = {
  platform: string;
  supported: boolean;
  locked: boolean;
  suspended: boolean;
  idleSeconds: number;
  historySupported: boolean;
  system: {
    /** 系统设置里是否允许 Paopao发通知。 */
    authorized: boolean | null;
    /** macOS 全局：息屏（显示器睡眠）时是否显示通知。 */
    displaySleep: boolean | null;
    /** macOS 全局：屏幕锁定时是否显示通知。 */
    lockScreen: boolean | null;
    mirrored: boolean | null;
  } | null;
};

type TestResult = {
  ok: boolean;
  supported: boolean;
  error?: string;
};

export type WindowState = {
  focused: boolean;
  visible: boolean;
  minimized: boolean;
};

export type DesktopBridge = {
  platform: string;
  notify: (payload: NotifyPayload) => Promise<NotifyResult>;
  clear: (conversationId: string) => void;
  clearAll: () => void;
  setBadge: (count: number) => void;
  state: () => Promise<NotifyState>;
  windowState: () => Promise<WindowState>;
  test: () => Promise<TestResult>;
  openSystemSettings: () => void;
  onOpenConversation: (listener: (conversationId: string) => void) => () => void;
  onWindowState: (listener: (state: WindowState) => void) => () => void;
  onNotificationError: (listener: (message: string) => void) => () => void;
  onSystemResume: (listener: () => void) => () => void;
};

declare global {
  interface Window {
    paopaoDesktop?: DesktopBridge;
  }
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return window.paopaoDesktop ?? null;
}

export function isDesktopApp(): boolean {
  return Boolean(getDesktopBridge());
}

export function loadNotifyPrefs(): NotifyPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_NOTIFY_PREFS };
    const parsed = JSON.parse(raw) as Partial<NotifyPrefs> | null;
    return {
      enabled: parsed?.enabled !== false,
      sound: parsed?.sound !== false,
      wakeScreen: parsed?.wakeScreen !== false,
      callAlerts: parsed?.callAlerts !== false,
      customSoundId:
        typeof parsed?.customSoundId === "string" && parsed.customSoundId
          ? parsed.customSoundId
          : null,
    };
  } catch {
    return { ...DEFAULT_NOTIFY_PREFS };
  }
}

export function saveNotifyPrefs(prefs: NotifyPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // localStorage 不可用时通知仍按当前内存里的设置工作。
  }
}

function truncate(text: string, maxLength: number): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  if (chars.length <= maxLength) return chars.join("");
  return `${chars.slice(0, maxLength).join("")}…`;
}

/**
 * 和会话列表保持一致的消息摘要。
 *
 * `meId` 可选：只有拍一拍需要按「查看者是不是被拍的人」区分文案
 * （被拍者看到「“A” 拍了拍你」，其他人看到完整文案）。不传时退化成
 * 完整文案，老的调用方（AI 宠物气泡等）行为不变。
 */
export function messagePreview(message: Message, meId?: string): string {
  if (message.recalledAt) return RECALLED_MESSAGE_TEXT;
  switch (message.type) {
    case "poke": {
      const content = parsePokeMessageContent(message.content);
      if (!content) return "拍了拍";
      // 系统通知 / 轻提示统一走 shared/pokes.ts 的文案口径。
      return formatPokeNotice(content, meId ?? "");
    }
    case "image":
      return "［图片］";
    case "voice":
      return "［语音］";
    case "sticker":
      return "［表情］";
    case "file": {
      try {
        const parsed = JSON.parse(message.content) as { name?: unknown };
        const name = typeof parsed?.name === "string" ? parsed.name : "";
        return name ? `［文件］${name}` : "［文件］";
      } catch {
        return "［文件］";
      }
    }
    case "system":
      return message.content;
    case "call": {
      const record = parseCallRecord(message.content);
      if (!record) return "［通话记录］";
      return record.group
        ? record.callType === "video"
          ? "［群视频通话］"
          : "［群语音通话］"
        : record.callType === "video"
          ? "［视频通话］"
          : "［语音通话］";
    }
    case "chat_record": {
      const record = parseChatRecordContent(message.content);
      return record ? `［聊天记录］${record.title}` : "［聊天记录］";
    }
    case "gift": {
      // 礼物消息 content 是 GiftMessageContent JSON；有附赠时摘要带「附赠 N 泡泡币」。
      return giftMessageSummary(parseGiftMessageContent(message.content));
    }
    default:
      return message.content;
  }
}

/**
 * 是否需要弹系统通知：
 * - 自己在别的设备/窗口发的消息不提醒；
 * - 系统消息不提醒；
 * - 用户正盯着这个会话（窗口在前台且当前会话就是它）时不提醒；
 * - 正在用其他软件、窗口隐藏/最小化、或正在看别的会话时提醒。
 */
export function shouldNotifyMessage(params: {
  message: Message;
  meId: string;
  activeConversationId: string | null;
  prefs: NotifyPrefs;
  /** 用户是不是正在看泡泡：桌面版由主进程窗口状态决定，浏览器回退到 document.hasFocus()。 */
  windowActive: boolean;
  /** 会话是否开启了消息免打扰（群聊和单聊共用）。 */
  muted?: boolean;
  /** 特别关心：免打扰也照常提醒。 */
  priority?: boolean;
}): boolean {
  const { message, meId, activeConversationId, prefs, windowActive } = params;
  if (!prefs.enabled) return false;
  if (params.muted && !params.priority) return false;
  if (!message.senderId || message.senderId === meId) return false;
  if (message.type === "system" || message.type === "call") return false;
  return !(windowActive && activeConversationId === message.conversationId);
}

export function composeMessageNotification(params: {
  message: Message;
  conversation: Conversation | null;
  prefs: NotifyPrefs;
  /**
   * 这次是否已经用自定义提示音在页面里发出了声音。
   * true 时系统通知静音，避免「自定义声音 + 系统提示音」叠在一起。
   */
  customSoundPlaying?: boolean;
  /**
   * 当前登录用户 id：拍一拍要按「是不是拍我」生成通知正文
   * （被拍者「“A” 拍了拍你」）。可选，老的调用方不传也能工作。
   */
  meId?: string;
}): NotifyPayload {
  const { message, conversation, prefs } = params;
  const isGroup = conversation?.kind === "group";
  const senderName = isGroup
    ? conversation?.members?.find((member) => member.id === message.senderId)?.name ??
      "群成员"
    : conversation?.peer.name ?? "泡泡";
  const title = isGroup ? conversation?.peer.name ?? "群聊" : senderName;
  const priority = Boolean(conversation?.priority);
  const subtitle = priority
    ? isGroup
      ? `⭐ 特别关心 · ${senderName}`
      : "⭐ 特别关心"
    : isGroup
      ? senderName
      : conversation?.isPartner
        ? "情侣消息"
        : undefined;
  return {
    id: message.conversationId,
    title,
    subtitle,
    body: truncate(messagePreview(message, params.meId), 140),
    conversationId: message.conversationId,
    groupId: "paopao-chat",
    silent: !prefs.sound || Boolean(params.customSoundPlaying),
    wake: prefs.wakeScreen,
    kind: "message",
    ...(priority ? { priority: true } : {}),
  };
}

/** 通知点击后的回调（浏览器回退路径需要；桌面版由主进程直接处理）。 */
let openConversationHandler: ((conversationId: string) => void) | null = null;
export function setNotificationOpenHandler(
  handler: (conversationId: string) => void,
): () => void {
  openConversationHandler = handler;
  return () => {
    if (openConversationHandler === handler) openConversationHandler = null;
  };
}

/**
 * 等 Service Worker 就绪的兜底时间：注册失败时 ready 永远不 resolve，
 * 不能让一条通知把调用方卡死。
 */
const SW_NOTIFICATION_TIMEOUT_MS = 5_000;

/** 浏览器兜底通知的参数。错误文案按通知类型区分（消息/来电措辞不同）。 */
type WebNotificationParams = {
  title: string;
  body: string;
  tag: string;
  silent?: boolean;
  requireInteraction?: boolean;
  data: { conversationId: string; url?: string; kind?: string };
  /** 权限被拒绝时的中文错误文案。 */
  deniedError?: string;
  /** 连 Service Worker 兜底都不可用/失败时的中文错误文案。 */
  failureError?: string;
};

/**
 * 页面里用 `new Notification()` 建出来的通知实例，按 tag 记着：
 * 来电接听/挂断后要把它从通知中心撤掉，而构造器不提供全局查找入口。
 */
const webNotificationInstances = new Map<string, Notification>();

/** 拿到 Service Worker 注册；当前页面还没被接管时等 ready（最多 5 秒）。 */
function notificationServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return Promise.resolve(null);
  }
  const container = navigator.serviceWorker;
  if (!container) return Promise.resolve(null);
  const ready = container.ready;
  return new Promise<ServiceWorkerRegistration | null>((resolve) => {
    let settled = false;
    const finish = (registration: ServiceWorkerRegistration | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(registration);
    };
    const timer = window.setTimeout(
      () => finish(null),
      SW_NOTIFICATION_TIMEOUT_MS,
    );
    const waitReady = () => {
      if (!ready || typeof ready.then !== "function") {
        finish(null);
        return;
      }
      ready.then(
        (registration) => finish(registration ?? null),
        () => finish(null),
      );
    };
    if (typeof container.getRegistration === "function") {
      container.getRegistration().then((registration) => {
        if (registration) finish(registration);
        else waitReady();
      }, waitReady);
      return;
    }
    // 极老/测试桩环境可能只有 ready 没有 getRegistration。
    waitReady();
  });
}

/**
 * Service Worker 兜底：`registration.showNotification()`。
 * 这是 iOS / iPadOS Safari 和 Android Chrome 唯一能弹通知的入口：
 * 点击事件由 sw.js 的 notificationclick 处理（postMessage 回页面）。
 */
async function showServiceWorkerNotification(
  params: WebNotificationParams,
): Promise<NotifyResult> {
  const registration = await notificationServiceWorkerRegistration();
  if (!registration) {
    return { ok: false, error: params.failureError ?? "发送通知失败" };
  }
  try {
    await registration.showNotification(params.title, {
      body: params.body,
      tag: params.tag,
      silent: Boolean(params.silent),
      requireInteraction: Boolean(params.requireInteraction),
      icon: "/icons/icon-192.png",
      badge: "/icons/favicon-32.png",
      // sw.js 的 notificationclick 从 data 里读会话 id / 冷启动 url。
      data: params.data,
    });
    return { ok: true };
  } catch {
    // 个别浏览器对某些 options 字段挑剔（例如 renotify），退回最小配置再试一次，
    // 别把这次提醒直接丢掉。
    try {
      await registration.showNotification(params.title, {
        body: params.body,
        tag: params.tag,
        data: params.data,
      });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : (params.failureError ?? "发送通知失败"),
      };
    }
  }
}

/**
 * 浏览器系统通知：优先 `new Notification()`（桌面浏览器、可拿到实例挂 onclick），
 * 不可用（iOS/iPadOS Safari、Android Chrome 不支持构造器）或抛异常时，
 * 退回 `ServiceWorkerRegistration.showNotification()`。
 *
 * 权限检查保持一致：没授权直接返回中文错误，不尝试绕过浏览器权限。
 */
export async function showWebNotification(
  params: WebNotificationParams,
): Promise<NotifyResult> {
  if (typeof Notification === "undefined") {
    return { ok: false, error: "当前环境不支持系统通知" };
  }
  if (Notification.permission === "denied") {
    return {
      ok: false,
      error: params.deniedError ?? "浏览器通知权限被拒绝，请在浏览器设置里允许",
    };
  }
  if (Notification.permission !== "granted") {
    return { ok: false, error: "还没有允许浏览器通知" };
  }
  // 1) 构造器可用就先走老路：实例能直接挂 onclick、能 close。
  if (typeof Notification === "function") {
    try {
      const notification = new Notification(params.title, {
        body: params.body,
        tag: params.tag,
        silent: Boolean(params.silent),
        requireInteraction: params.requireInteraction,
        data: params.data,
      });
      webNotificationInstances.set(params.tag, notification);
      notification.onclick = () => {
        window.focus();
        if (params.data.conversationId) {
          openConversationHandler?.(params.data.conversationId);
        }
        notification.close();
      };
      notification.onclose = () => {
        // 系统侧关掉（点掉/自动消失）后别留旧实例。
        if (webNotificationInstances.get(params.tag) === notification) {
          webNotificationInstances.delete(params.tag);
        }
      };
      return { ok: true };
    } catch {
      // iOS/Android 的 Illegal constructor / TypeError 都落到这里，继续走 SW。
    }
  }
  // 2) 构造器不可用：Service Worker showNotification 兜底。
  return showServiceWorkerNotification(params);
}

/** 浏览器里撤掉某个 tag 的系统通知（构造器实例 + SW 兜底通知都要关）。 */
function closeWebNotification(tag: string): void {
  const notification = webNotificationInstances.get(tag);
  if (notification) {
    webNotificationInstances.delete(tag);
    try {
      notification.close();
    } catch {
      // 已经被系统关掉时忽略。
    }
  }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const container = navigator.serviceWorker;
  if (!container || typeof container.getRegistration !== "function") return;
  try {
    void container
      .getRegistration()
      .then((registration) => registration?.getNotifications({ tag }))
      .then((list) => {
        for (const item of list ?? []) {
          try {
            item.close();
          } catch {
            // 已经被系统关掉时忽略。
          }
        }
      })
      .catch(() => undefined);
  } catch {
    // 测试桩 / 极老浏览器没有完整的 Service Worker API 时忽略。
  }
}

/** 消息 / 提醒 / 公告的通知点击后打开哪个会话，由页面自己决定。 */
function browserNotificationUrl(conversationId: string): string {
  return `/?c=${encodeURIComponent(conversationId)}`;
}

async function webNotify(payload: NotifyPayload): Promise<NotifyResult> {
  return showWebNotification({
    title: payload.title,
    body: [payload.subtitle, payload.body].filter(Boolean).join("\n"),
    tag: `paopao-${payload.conversationId}`,
    silent: Boolean(payload.silent),
    data: {
      conversationId: payload.conversationId,
      url: browserNotificationUrl(payload.conversationId),
      kind: payload.kind,
    },
    deniedError: "浏览器通知权限被拒绝，请在浏览器设置里允许",
    failureError: "发送通知失败",
  });
}

export async function notifyIncomingMessage(params: {
  message: Message;
  conversation: Conversation | null;
  prefs: NotifyPrefs;
  /** 自定义提示音已经在页面里响过了：系统通知静音，避免双声。 */
  customSoundPlaying?: boolean;
  /** 当前登录用户 id：拍一拍通知要按被拍者视角写正文。 */
  meId?: string;
}): Promise<NotifyResult> {
  const payload = composeMessageNotification(params);
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      return await bridge.notify(payload);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "发送通知失败",
      };
    }
  }
  return webNotify(payload);
}

/** 来电提醒：告诉「通话提醒」模块应该弹什么通知。 */
export type IncomingCallNotification = {
  /** 一次呼叫的唯一 id，用来做通知去重/关闭。 */
  callId: string;
  conversationId: string;
  /** 通知标题，例如「📞 苏晚 来电」。 */
  title: string;
  /** 通知正文，例如「语音通话 · 点击回到 Paopao接听」。 */
  body: string;
  /**
   * 是否让系统通知静音。来电铃声能正常播放时传 true（避免两个声音叠在一起）；
   * 浏览器自动播放被拦、铃声根本没响时传 false，让系统通知自带的声音兜底。
   */
  silent?: boolean;
};

export type CallNotifyResult = NotifyResult & {
  /** 撤掉这次来电通知（接听/拒接/挂断/回到页面时调用）。 */
  close: () => void;
};

/**
 * 来电系统通知。
 *
 * - 桌面版：主进程通知中心，来电单独分组（paopao-call），Dock 图标会一直弹跳；
 * - 浏览器：Web Notification，requireInteraction 让通知停在屏幕上等用户处理；
 *   iOS/iPadOS Safari、Android Chrome 不支持构造器时退回 Service Worker 通知；
 * - 声音优先交由来电铃声（Web Audio）播放，此时通知静音避免两个声音叠在一起；
 *   铃声因为自动播放策略没响时，通知不静音，用系统提示音兜底。
 */
export async function notifyIncomingCall(
  info: IncomingCallNotification,
  prefs: Pick<NotifyPrefs, "wakeScreen">,
): Promise<CallNotifyResult> {
  const noop = () => undefined;
  const payload: NotifyPayload = {
    // 消息通知按会话 id 去重；来电用 callId，避免覆盖这个会话的消息通知。
    id: `call-${info.callId}`,
    title: info.title,
    body: info.body,
    conversationId: info.conversationId,
    groupId: "paopao-call",
    silent: info.silent ?? true,
    wake: prefs.wakeScreen,
    kind: "call",
  };
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      const result = await bridge.notify(payload);
      return {
        ...result,
        close: () => {
          // 主进程的 clear 会同时清掉消息通知和来电通知，并停止 Dock 弹跳。
          bridge.clear(info.conversationId);
        },
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "发送来电通知失败",
        close: noop,
      };
    }
  }

  // 浏览器兜底：来电通知要停在屏幕上等用户处理，同样兼容 iOS/Android 的
  // 「构造器不可用、只能走 Service Worker showNotification」。
  const tag = `paopao-call-${info.callId}`;
  const result = await showWebNotification({
    title: info.title,
    body: info.body,
    tag,
    silent: info.silent ?? true,
    // 来电要停在屏幕上，别几秒后自己消失。
    requireInteraction: true,
    data: {
      conversationId: info.conversationId,
      url: browserNotificationUrl(info.conversationId),
      kind: "call",
    },
    deniedError: "浏览器通知权限被拒绝，来电时只能响铃",
    failureError: "发送来电通知失败",
  });
  return {
    ...result,
    close: result.ok ? () => closeWebNotification(tag) : noop,
  };
}

/** 提醒中心：自定义提醒到点。title/body 由提醒内容决定。 */
export async function notifyReminder(
  reminder: Reminder,
  prefs: NotifyPrefs,
): Promise<NotifyResult> {
  const payload: NotifyPayload = {
    id: `reminder-${reminder.id}`,
    title: "⏰ Paopao 提醒",
    subtitle: reminder.title,
    body: reminder.note || "时间到了，记得处理这件事。",
    conversationId: "reminders",
    groupId: "paopao-reminders",
    silent: !prefs.sound,
    wake: prefs.wakeScreen,
    kind: "reminder",
  };
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      return await bridge.notify(payload);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "发送提醒失败",
      };
    }
  }
  return webNotify(payload);
}

/** 提醒中心：新功能公告发布时的一次提醒。 */
export async function notifyAnnouncement(
  announcement: Announcement,
  prefs: NotifyPrefs,
): Promise<NotifyResult> {
  const payload: NotifyPayload = {
    id: "announcement",
    title: `Paopao 更新 · ${announcement.version}`,
    subtitle: announcement.title,
    body: truncate(announcement.items[0] ?? "有新功能上线，点开看看。", 140),
    conversationId: "reminders",
    groupId: "paopao-reminders",
    silent: !prefs.sound,
    wake: prefs.wakeScreen,
    kind: "announcement",
  };
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      return await bridge.notify(payload);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "发送提醒失败",
      };
    }
  }
  return webNotify(payload);
}

export function clearConversationNotification(conversationId: string): void {
  const bridge = getDesktopBridge();
  if (bridge) {
    bridge.clear(conversationId);
    return;
  }
  // 浏览器通知没有系统级「按会话清除」的可靠入口：构造器实例随页面关闭消失，
  // Service Worker 弹的通知在用户点开时由 sw.js 的 notificationclick 自己关掉。
}

export function clearAllNotifications(): void {
  getDesktopBridge()?.clearAll();
}

export function setUnreadBadge(count: number): void {
  getDesktopBridge()?.setBadge(count);
}

export async function getNotificationState(): Promise<NotifyState | null> {
  const bridge = getDesktopBridge();
  if (!bridge) return null;
  try {
    return await bridge.state();
  } catch {
    return null;
  }
}

export function openNotificationSystemSettings(): void {
  getDesktopBridge()?.openSystemSettings();
}

export async function requestWebNotificationPermission(): Promise<boolean> {
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try {
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

export function notificationPermission(): NotificationPermission | "unsupported" {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

export async function sendTestNotification(): Promise<TestResult> {
  const bridge = getDesktopBridge();
  if (bridge) {
    try {
      return await bridge.test();
    } catch (error) {
      return {
        ok: false,
        supported: true,
        error: error instanceof Error ? error.message : "测试通知发送失败",
      };
    }
  }
  if (typeof Notification === "undefined") {
    return { ok: false, supported: false, error: "当前环境不支持系统通知" };
  }
  const granted = await requestWebNotificationPermission();
  if (!granted) {
    return {
      ok: false,
      supported: true,
      error: "浏览器通知权限未开启",
    };
  }
  // 自检也走 showWebNotification：这样 iPhone / iPad / Android 上按钮能验证
  // 真实兜底路径（Service Worker showNotification），而不是只验证构造器。
  const result = await showWebNotification({
    title: "Paopao 测试提醒",
    body: "看到这条通知，就说明浏览器通知可以正常工作。",
    tag: "paopao-test",
    data: { conversationId: "", kind: "test" },
  });
  if (result.ok) return { ok: true, supported: true };
  return {
    ok: false,
    supported: true,
    error: result.error ?? "测试通知发送失败",
  };
}