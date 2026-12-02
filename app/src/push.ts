import { getToken } from "./api.ts";

/**
 * 离线提醒（Web Push）的浏览器侧封装。
 *
 * 为什么需要它：WebSocket 只在页面开着时在线。用户关掉页面 / App 退到后台或
 * 锁屏后，服务端没法把来电和新消息送进来。Web Push 由浏览器/系统推送服务代收，
 * 即使泡泡页面已经关了也能弹系统通知，点通知打开 paoapo对应会话。
 *
 * 流程（设置里打开开关时走一次）：
 * 1. 申请通知权限（必须在用户手势里，否则浏览器不弹授权框）；
 * 2. 问服务端要 VAPID 公钥（`GET /api/push/config`）；
 * 3. `pushManager.subscribe()` 拿到浏览器订阅；
 * 4. 把 endpoint + 两个密钥上报服务端（`POST /api/push/subscribe`）。
 *
 * 桌面 Electron 壳有自己的 macOS 系统通知（见 notifications.ts），这里整体 no-op。
 *
 * iOS / iPadOS 的限制：只有 iOS 16.4+、且先用 Safari「添加到主屏幕」、再从主屏幕
 * 图标打开 paoapo（standalone 模式）时，浏览器才提供 Web Push；普通 Safari 标签页里
 * 没有推送能力。pushSupported() / pushUnsupportedReason() 会把这件事告诉设置
 * 面板，未安装时给安装引导，不假装已支持。
 */

/** 设置面板展示用的推送状态。 */
export type PushState = {
  /** 当前环境是否支持 Web Push。 */
  supported: boolean;
  /** Notification.permission，或 "unsupported"。 */
  permission: string;
  /** 浏览器当前是否已有推送订阅。 */
  subscribed: boolean;
  /** 是否已经开启（支持 + 已授权 + 已订阅）。 */
  enabled: boolean;
};

export type EnablePushResult = { ok: boolean; error?: string };
export type TestPushResult = { ok: boolean; sent: number; error?: string };

type PushConfig = { enabled: boolean; publicKey: string | null };

/** 等 Service Worker 就绪的兜底时间：注册失败时 ready 永远不 resolve，不能卡死界面。 */
const SW_READY_TIMEOUT_MS = 10_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Electron 桌面版：有 preload 注入的桥接对象，走原生系统通知。 */
function isDesktopShell(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as { paopaoDesktop?: unknown }).paopaoDesktop);
}

/** iOS / iPadOS 判断：iPadOS 13+ 的 UA 伪装成 macOS，只能靠多点触控识别。 */
function isIOSLike(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iPhone|iPod|iPad/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

/** 页面是不是「已添加到主屏幕」的独立 App 形态（iOS Web Push 的前提）。 */
function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    return window.matchMedia?.("(display-mode: standalone)").matches === true;
  } catch {
    return false;
  }
}

/** iOS / iPadOS 上还没「添加到主屏幕」：设置面板要先展示安装引导。 */
export function pushNeedsHomeScreenInstall(): boolean {
  return !isDesktopShell() && isIOSLike() && !isStandaloneDisplay();
}

/** 浏览器不支持离线提醒时给用户看的原因（设置面板与开启失败共用）。 */
export function pushUnsupportedReason(): string {
  // 局域网 http 打开时不是安全上下文，Service Worker / 推送都不会注册。
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return "离线提醒需要 https 或 localhost 打开：当前不是安全连接，浏览器不会注册推送";
  }
  if (pushNeedsHomeScreenInstall()) {
    return "iPhone / iPad 需要先用 Safari「添加到主屏幕」，再从主屏幕图标打开 paoapo，才能开启离线提醒（需要 iOS 16.4+）";
  }
  if (isIOSLike()) {
    return "当前 iPhone / iPad 还不能开启离线提醒：需要 iOS 16.4+，并先用 Safari「添加到主屏幕」后从主屏幕图标打开";
  }
  return "当前浏览器不支持离线提醒：需要 Chrome / Edge / Safari 16.4+，并用 https 或 localhost 打开";
}

/** 当前浏览器能不能收 Web Push（安全上下文 + Service Worker + PushManager + 通知 API）。 */
export function pushSupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (isDesktopShell()) return false;
  // iOS / iPadOS 只在 16.4+ 且「添加到主屏幕」后从主屏幕图标打开时才有 Web Push：
  // Safari 标签页里连 PushManager 都没有，提前判掉，设置面板好显示安装引导。
  if (isIOSLike() && !isStandaloneDisplay()) return false;
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  if (typeof Notification === "undefined") return false;
  // 局域网 http 打开时不是安全上下文，浏览器连 Service Worker 都不注册。
  return window.isSecureContext !== false;
}

function notificationPermission(): string {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 带登录 token 的 JSON 请求；失败时把服务端的中文错误抛出来给界面显示。 */
async function pushApi<T>(pathname: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(pathname, { ...init, headers });
  let data: any = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    throw new Error(
      typeof data?.error === "string" && data.error ? data.error : "请求失败，请稍后再试",
    );
  }
  return data as T;
}

async function fetchPushConfig(): Promise<PushConfig | null> {
  try {
    const config = await pushApi<PushConfig>("/api/push/config");
    return {
      enabled: Boolean(config?.enabled),
      publicKey: typeof config?.publicKey === "string" ? config.publicKey : null,
    };
  } catch {
    return null;
  }
}

/** VAPID 公钥是 base64url，pushManager.subscribe 要 Uint8Array。 */
function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const normalized = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(normalized);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return bytes;
}

/** 当前 Service Worker 注册；优先复用已激活的，没有再等 ready（带超时）。 */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active) return existing;
  return withTimeout(
    navigator.serviceWorker.ready,
    SW_READY_TIMEOUT_MS,
    "Service Worker 还没准备好，请刷新页面再试",
  );
}

/** 把浏览器订阅（endpoint + p256dh/auth）上报给服务端。 */
async function reportSubscription(subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON();
  const endpoint = json.endpoint ?? subscription.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    throw new Error("浏览器没有返回完整的推送订阅，请刷新页面再试");
  }
  await pushApi("/api/push/subscribe", {
    method: "POST",
    body: JSON.stringify({ endpoint, keys: { p256dh, auth } }),
  });
}

/** 读取当前推送状态（设置面板打开时调用）。 */
export async function getPushState(): Promise<PushState> {
  const supported = pushSupported();
  const permission = notificationPermission();
  if (!supported) {
    return { supported, permission, subscribed: false, enabled: false };
  }
  let subscribed = false;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      const subscription = await registration.pushManager.getSubscription();
      subscribed = Boolean(subscription);
    }
  } catch {
    // 浏览器拒绝查询（隐私模式等）就按未订阅处理。
  }
  return {
    supported,
    permission,
    subscribed,
    enabled: permission === "granted" && subscribed,
  };
}

/**
 * 开启离线提醒（来电 + 新消息）：申请权限 → 订阅 → 上报服务端。
 * 必须在用户手势（点击开关）里调用，否则通知授权框会被浏览器拦掉。
 */
export async function enablePush(): Promise<EnablePushResult> {
  if (isDesktopShell()) return { ok: true };
  if (!pushSupported()) {
    return { ok: false, error: pushUnsupportedReason() };
  }
  try {
    let permission = notificationPermission();
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      return {
        ok: false,
        error:
          permission === "denied"
            ? "通知权限被拒绝：请在浏览器的网站设置里允许 paoapo发通知，再回来开启"
            : "没有拿到通知权限，可以在浏览器设置里允许通知后再试",
      };
    }

    const config = await fetchPushConfig();
    if (!config?.enabled || !config.publicKey) {
      return {
        ok: false,
        error: "服务端还没有开启离线提醒（缺少 VAPID 密钥配置），请稍后再试",
      };
    }

    const registration = await activeRegistration();
    if (!registration) return { ok: false, error: "Service Worker 不可用，请刷新页面再试" };
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      }));
    await reportSubscription(subscription);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

/** 关闭离线提醒：先退订浏览器，再删服务端记录（两步都尽力而为）。 */
export async function disablePush(): Promise<void> {
  if (isDesktopShell()) return;
  let endpoint: string | null = null;
  let subscription: PushSubscription | null = null;
  try {
    if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      subscription = (await registration?.pushManager.getSubscription()) ?? null;
      endpoint = subscription?.endpoint ?? null;
    }
  } catch {
    // 查不到订阅也继续清服务端记录。
  }
  if (subscription) {
    try {
      await subscription.unsubscribe();
    } catch {
      // 浏览器退订失败（例如已经被系统清理）也继续删服务端记录。
    }
  }
  if (!endpoint) return;
  try {
    await pushApi("/api/push/unsubscribe", {
      method: "POST",
      body: JSON.stringify({ endpoint }),
    });
  } catch {
    // 服务端删不掉不影响本地关闭；下次打开开关会重新上报。
  }
}

/**
 * 已授权时静默补一次订阅。
 * 浏览器可能因长时间未用清掉订阅，页面启动时调一次可以自动恢复。
 */
export async function refreshPushSubscription(): Promise<void> {
  if (isDesktopShell() || !pushSupported()) return;
  if (notificationPermission() !== "granted") return;
  try {
    const config = await fetchPushConfig();
    if (!config?.enabled || !config.publicKey) return;
    const registration = await activeRegistration();
    if (!registration) return;
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      }));
    await reportSubscription(subscription);
  } catch {
    // 静默失败：不影响聊天和通话，下次打开设置开关会再试。
  }
}

/** 让服务端给本账号的所有推送订阅发一条测试通知。 */
export async function sendTestPush(): Promise<TestPushResult> {
  if (isDesktopShell()) {
    return { ok: false, sent: 0, error: "桌面版请用上面的「发送测试」系统通知自检" };
  }
  try {
    const data = await pushApi<{ ok: boolean; sent: number }>("/api/push/test", {
      method: "POST",
    });
    const sent = Number(data?.sent) || 0;
    if (sent < 1) {
      return {
        ok: false,
        sent: 0,
        error: "还没有可用的推送订阅：先打开上面的「离线提醒」开关",
      };
    }
    return { ok: true, sent };
  } catch (error) {
    return { ok: false, sent: 0, error: errorMessage(error) };
  }
}
