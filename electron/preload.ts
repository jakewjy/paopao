import { contextBridge, ipcRenderer } from "electron";

/**
 * 桌面端通知桥。
 *
 * 渲染进程运行在沙箱 + contextIsolation 环境中，不能直接访问 Node/Electron。
 * 这里只暴露收发通知需要的最小接口，所有参数都会在主进程再次校验。
 */

type NotifyPayload = {
  /** 会话 id；同一个会话的通知在通知中心里会被新的替换。 */
  id: string;
  title: string;
  subtitle?: string;
  body: string;
  conversationId: string;
  groupId?: string;
  silent?: boolean;
  /** 屏幕熄灭/锁屏时是否点亮屏幕，让通知出现在锁屏上。 */
  wake?: boolean;
  /** 特别关心：使用更醒目的系统提示音。 */
  priority?: boolean;
  /** call：来电通知（独立分组 + Dock 弹跳），点击回到泡泡接听。 */
  kind?: "message" | "reminder" | "announcement" | "call";
};

type NotifyResult = {
  ok: boolean;
  dryRun?: boolean;
  error?: string;
};

type NotifyState = {
  platform: string;
  supported: boolean;
  locked: boolean;
  suspended: boolean;
  idleSeconds: number;
  historySupported: boolean;
  system: {
    /** 系统设置里是否允许泡泡发通知。 */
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

type WindowState = {
  focused: boolean;
  visible: boolean;
  minimized: boolean;
};

type DesktopBridge = {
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

function subscribe(channel: string, listener: (...args: any[]) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, ...args: any[]) => listener(...args);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: DesktopBridge = {
  platform: process.platform,
  notify: (payload) => ipcRenderer.invoke("paopao:notification:show", payload),
  clear: (conversationId) => ipcRenderer.send("paopao:notification:clear", conversationId),
  clearAll: () => ipcRenderer.send("paopao:notification:clear-all"),
  setBadge: (count) => ipcRenderer.send("paopao:notification:badge", count),
  state: () => ipcRenderer.invoke("paopao:notification:state"),
  windowState: () => ipcRenderer.invoke("paopao:window:state"),
  test: () => ipcRenderer.invoke("paopao:notification:test"),
  openSystemSettings: () => ipcRenderer.send("paopao:notification:open-settings"),
  onOpenConversation: (listener) =>
    subscribe("paopao:notification:open", (conversationId: string) => listener(conversationId)),
  onWindowState: (listener) =>
    subscribe("paopao:window:state", (state: WindowState) => listener(state)),
  onNotificationError: (listener) =>
    subscribe("paopao:notification:error", (message: string) => listener(message)),
  onSystemResume: (listener) => subscribe("paopao:system:resume", () => listener()),
};

contextBridge.exposeInMainWorld("paopaoDesktop", bridge);
