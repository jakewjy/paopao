/**
 * 把泡泡「安装」到桌面 / 手机主屏幕（PWA 安装）。
 *
 * 两条路径：
 * 1. Chrome / Edge / Samsung Internet 会在满足安装条件后派发
 *    `beforeinstallprompt`。我们把它存下来，用户点「安装到桌面」时再调用
 *    `prompt()` 弹出系统安装框 —— 不在第一眼就弹，免得打断登录。
 * 2. Safari、iOS 上的浏览器等没有这个事件，`promptInstall()` 返回
 *    `unavailable`，调用方改为展示 app/src/installGuide.ts 里的分步指引。
 *
 * Service Worker 只为满足浏览器「可安装」判定而注册（见 app/public/sw.js）：
 * 不做任何缓存，聊天页面始终拿最新版本。
 */

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export type InstallState = {
  /** 浏览器已经准备好一键安装框（点按钮会直接弹系统安装窗）。 */
  promptReady: boolean;
  /** 这台设备装过泡泡（本机记过标记，或本次会话收到 appinstalled）。 */
  installed: boolean;
};

/** 装过一次就记在本机：重开浏览器时按钮显示「已安装」，不用再找一遍。 */
const INSTALLED_KEY = "paopao:installed";

function readInstalledFlag(): boolean {
  try {
    return localStorage.getItem(INSTALLED_KEY) === "1";
  } catch {
    return false;
  }
}

function markInstalled(): void {
  try {
    localStorage.setItem(INSTALLED_KEY, "1");
  } catch {
    // 隐私模式下写不进去也不影响安装本身。
  }
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = readInstalledFlag();
// 初始快照就要带上「本机装过」的标记：否则装过一次后重开浏览器，
// 界面仍显示「安装到…」直到又收到 beforeinstallprompt / appinstalled。
let snapshot: InstallState = { promptReady: false, installed };
const listeners = new Set<() => void>();

function emit(): void {
  snapshot = { promptReady: Boolean(deferredPrompt), installed };
  for (const listener of listeners) listener();
}

export function getInstallState(): InstallState {
  return snapshot;
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Electron 桌面版已经是装好的 App；直接看桥接对象，避免把通知模块拉进登录包。 */
function isDesktopShell(): boolean {
  return typeof window !== "undefined" && Boolean(window.paopaoDesktop);
}

/**
 * 点「安装」时触发浏览器原生安装框。
 * 没有可用的安装事件时返回 `unavailable`，由调用方展示手动步骤。
 */
export async function promptInstall(): Promise<
  "accepted" | "dismissed" | "unavailable"
> {
  const event = deferredPrompt;
  if (!event) return "unavailable";
  // 这个事件只能用一次：先清掉，安装框关闭后按钮切回「查看步骤」等兜底状态。
  deferredPrompt = null;
  emit();
  try {
    await event.prompt();
    const choice = await event.userChoice;
    if (choice.outcome === "accepted") {
      installed = true;
      markInstalled();
      emit();
      return "accepted";
    }
    return "dismissed";
  } catch {
    return "unavailable";
  }
}

/** 注册 Service Worker；装在桌面上的页面和浏览器页面共用同一份。 */
function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator) || isDesktopShell()) return;
  const register = (): void => {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // 浏览器不支持、隐私模式或被策略拦截时，安装入口仍可显示，
      // 只是 Chrome 可能不给 beforeinstallprompt，用户会看到手动步骤。
    });
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/** 在 React 渲染前调用：接住浏览器随后派发的安装事件。 */
export function initInstall(): void {
  if (typeof window === "undefined" || isDesktopShell()) return;
  window.addEventListener("beforeinstallprompt", (event) => {
    // 拦掉 Chrome 自己弹的迷你安装条：入口放在登录页和设置里，
    // 用户主动点的时候再弹系统安装框。
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    markInstalled();
    deferredPrompt = null;
    emit();
  });
  registerServiceWorker();
}
