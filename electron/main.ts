import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  desktopCapturer,
  dialog,
  ipcMain,
  powerMonitor,
  session,
  shell,
} from "electron";
import type { Session } from "electron";
import { execFile } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { createApp } from "../server/src/http.ts";
import { resolveLegacyDbPath } from "../server/src/db.ts";

app.setName("泡泡");

// 窗口被关闭/隐藏时（用户切到其他软件、关闭窗口让它留在 Dock），
// 仍然要保持 WebSocket 和通知及时响应。聊天软件宁可多占一点电，
// 也不能让后台消息延迟几分钟才弹出来。
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

// 软件改名前（双伴）的数据目录；首次以新名字启动时整体迁移，
// 这样登录状态、聊天记录和媒体文件都还在。
function migrateLegacyUserData(): void {
  // 注意：ready 之前 app.getPath("userData") 会抛错，这里按 Electron 的默认规则拼路径。
  const appData = app.getPath("appData");
  const currentDir = path.join(appData, app.getName());
  const legacyDir = path.join(appData, "双伴");
  if (
    currentDir === legacyDir ||
    existsSync(currentDir) ||
    !existsSync(legacyDir)
  ) {
    return;
  }
  try {
    renameSync(legacyDir, currentDir);
  } catch {
    // 迁移失败就用新的数据目录重新开始
  }
}

const customDataDir = process.env.PAOPAO_DATA_DIR;
if (customDataDir) {
  app.setPath("userData", path.resolve(customDataDir));
} else {
  migrateLegacyUserData();
}

const DESKTOP_PORT = Number(process.env.PAOPAO_PORT ?? 17878);

let serverHandle: ReturnType<typeof createApp> | null = null;
let serverUrl: string | null = null;
let mainWindow: BrowserWindow | null = null;
let nextGuestIndex = 1;
let quitting = false;

const windows = new Set<BrowserWindow>();

const NOTIFICATION_GROUP = "paopao-chat";
/** 来电通知单独一组：点「清除」或来电结束时只影响来电，不混进消息通知。 */
const CALL_NOTIFICATION_GROUP = "paopao-call";
const PRELOAD_PATH = path.join(__dirname, "preload.cjs");
/** macOS 系统设置里的「通知」面板（Ventura 之后是 Settings 扩展）。 */
const NOTIFICATION_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.Notifications-Settings.extension";

type DeliveredNotification = {
  notification: Notification;
  windowId: number;
};

/** 已投递到通知中心的通知，key 是通知中心里的 identifier。 */
const deliveredNotifications = new Map<string, DeliveredNotification>();

/** 每个窗口自己的未读数；Dock 角标显示所有窗口的总和。 */
const windowUnreadCounts = new Map<number, number>();

let systemLocked = false;
let systemSuspended = false;

function logNotification(
  event: string,
  data: Record<string, unknown> = {},
): void {
  const logPath = process.env.PAOPAO_NOTIFY_LOG;
  if (!logPath) return;
  try {
    appendFileSync(
      logPath,
      `${JSON.stringify({ ts: Date.now(), event, ...data })}\n`,
    );
  } catch {
    // 测试日志写不进去不能影响真实通知。
  }
}

function notificationDryRun(): boolean {
  return process.env.PAOPAO_NOTIFY_DRY_RUN === "1";
}

function notificationIdFor(conversationId: string): string {
  return `paopao-msg-${conversationId}`;
}

/** 来电通知独立 id：同一会话的消息通知和来电通知可以同时在通知中心里。 */
function callNotificationIdFor(conversationId: string): string {
  return `paopao-call-${conversationId}`;
}

/**
 * 来电时让 Dock 图标一直弹跳（critical：直到用户回到泡泡），
 * 用户切到别的软件或收起窗口也能注意到；来电处理完/回到泡泡后取消。
 */
let callBounceId: number | null = null;

function startCallBounce(): void {
  if (process.platform !== "darwin" || !app.dock) return;
  if (callBounceId !== null) return;
  try {
    callBounceId = app.dock.bounce("critical");
  } catch {
    callBounceId = null;
  }
}

function stopCallBounce(): void {
  if (callBounceId === null) return;
  if (process.platform === "darwin" && app.dock) {
    try {
      app.dock.cancelBounce(callBounceId);
    } catch {
      // 系统已经结束弹跳时忽略。
    }
  }
  callBounceId = null;
}

type WindowState = {
  focused: boolean;
  visible: boolean;
  minimized: boolean;
};

function windowStateFor(window: BrowserWindow): WindowState {
  return {
    focused: window.isFocused(),
    visible: window.isVisible(),
    minimized: window.isMinimized(),
  };
}

/**
 * 渲染进程里的 document.hasFocus() 在 macOS 上并不总是可靠
 * （刚启动、窗口未成为 key window 时可能是 true/false 错位），
 * 所以“用户是不是正看着泡泡”以主进程的 BrowserWindow 状态为准。
 */
function sendWindowState(window: BrowserWindow): void {
  if (window.isDestroyed()) return;
  window.webContents.send("paopao:window:state", windowStateFor(window));
}

function refreshDockBadge(): void {
  let total = 0;
  for (const count of windowUnreadCounts.values()) total += count;
  const safe = Math.max(0, Math.min(999, Math.round(total)));
  if (process.platform === "darwin" && app.dock) {
    try {
      app.dock.setBadge(safe > 0 ? String(safe) : "");
    } catch {
      // 通知权限被关闭时 macOS 可能拒绝角标；不要让主进程崩掉。
    }
  }
  logNotification("badge", {
    count: safe,
    windows: [...windowUnreadCounts.values()],
  });
}

/**
 * caffeinate -u 会声明一次“用户活动”：如果显示器已经熄灭，它会把屏幕重新点亮。
 * 这样投递到通知中心的消息能立刻出现在锁屏上，而不是等用户下次唤醒才看到。
 */
function wakeDisplay(): void {
  try {
    execFile(
      "/usr/bin/caffeinate",
      ["-u", "-t", "1"],
      { timeout: 4000 },
      () => undefined,
    );
  } catch {
    // 没有 caffeinate 或调用失败时，通知仍然会留在通知中心。
  }
}

/** 用户不在电脑前（锁屏、系统挂起或长时间无输入）时才值得点亮屏幕。 */
function isAwayFromKeyboard(): boolean {
  try {
    if (systemLocked || systemSuspended) return true;
    if (powerMonitor.getSystemIdleState(60) === "locked") return true;
    return powerMonitor.getSystemIdleTime() >= 60;
  } catch {
    return false;
  }
}

function focusWindowAndOpenConversation(
  windowId: number,
  conversationId: string,
): void {
  const target = BrowserWindow.fromId(windowId);
  if (!target || target.isDestroyed()) return;
  // 用户回到了泡泡，来电的 Dock 弹跳可以停了。
  stopCallBounce();
  if (target.isMinimized()) target.restore();
  if (!target.isVisible()) target.show();
  target.show();
  if (process.platform === "darwin") {
    app.focus({ steal: true });
  }
  target.focus();
  target.webContents.send("paopao:notification:open", conversationId);
}

type DesktopNotifyPayload = {
  id?: unknown;
  title?: unknown;
  subtitle?: unknown;
  body?: unknown;
  conversationId?: unknown;
  conversation_id?: unknown;
  silent?: unknown;
  wake?: unknown;
  priority?: unknown;
  kind?: unknown;
};

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function showDesktopNotification(
  event: Electron.IpcMainInvokeEvent,
  raw: DesktopNotifyPayload,
): { ok: boolean; dryRun?: boolean; error?: string } {
  const conversationId = cleanText(
    raw.conversationId ?? raw.conversation_id,
    160,
  );
  const title = cleanText(raw.title, 120);
  if (!conversationId || !title) {
    return { ok: false, error: "通知参数不完整" };
  }
  if (!Notification.isSupported()) {
    return { ok: false, error: "当前系统不支持桌面通知" };
  }

  const subtitle = cleanText(raw.subtitle, 160);
  const body = cleanText(raw.body, 600);
  const kind = cleanText(raw.kind, 20);
  /** 来电通知：独立分组 + Dock 弹跳，点开回到来电界面。 */
  const isCall = kind === "call";
  const silent = Boolean(raw.silent);
  // 特别关心用 macOS 自带 Glass 提示音，和普通消息区分开。
  const priority = Boolean(raw.priority);
  const id = isCall ? callNotificationIdFor(conversationId) : notificationIdFor(conversationId);
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  const windowId = senderWindow?.id ?? mainWindow?.id ?? 0;
  const senderState = senderWindow ? windowStateFor(senderWindow) : null;
  const payload = {
    id,
    conversationId,
    title,
    subtitle,
    body,
    kind: isCall ? "call" : kind || "message",
    silent,
    priority,
    windowFocused: senderState?.focused ?? null,
    windowVisible: senderState?.visible ?? null,
    windowMinimized: senderState?.minimized ?? null,
  };

  if (notificationDryRun()) {
    logNotification("notify", {
      ...payload,
      dryRun: true,
      windowId,
      wakeRequested: raw.wake !== false,
    });
    return { ok: true, dryRun: true };
  }

  const woke = raw.wake !== false ? isAwayFromKeyboard() : false;
  if (woke) {
    wakeDisplay();
    logNotification("wake-display", { conversationId });
  }
  if (isCall) startCallBounce();

  const notification = new Notification({
    id,
    groupId: isCall ? CALL_NOTIFICATION_GROUP : NOTIFICATION_GROUP,
    title,
    subtitle: subtitle || undefined,
    body,
    silent,
    sound: silent ? undefined : isCall ? "default" : priority ? "Glass" : "default",
  });

  notification.on("show", () => {
    logNotification("shown", { ...payload, windowId, woke });
  });
  notification.on("failed", (_event, error) => {
    const message = String(error);
    logNotification("failed", { ...payload, windowId, error: message });
    if (isCall) stopCallBounce();
    if (senderWindow && !senderWindow.isDestroyed()) {
      senderWindow.webContents.send("paopao:notification:error", message);
    }
  });
  notification.on("click", () => {
    logNotification("click", { ...payload, windowId });
    if (isCall) stopCallBounce();
    focusWindowAndOpenConversation(windowId, conversationId);
  });
  notification.on("close", () => {
    if (isCall) stopCallBounce();
    if (deliveredNotifications.get(id)?.notification === notification) {
      deliveredNotifications.delete(id);
    }
  });

  deliveredNotifications.set(id, { notification, windowId });
  notification.show();
  return { ok: true };
}

const execFileAsync = promisify(execFile);

type MacNotificationSystemState = {
  /** 泡泡在「系统设置 → 通知」里的权限：true=已允许，false=已关闭，null=读不到。 */
  authorized: boolean | null;
  /** macOS 全局开关：息屏（显示器睡眠）时是否显示通知。 */
  displaySleep: boolean | null;
  /** macOS 全局开关：屏幕锁定时是否显示通知。 */
  lockScreen: boolean | null;
  mirrored: boolean | null;
};

/**
 * macOS 没有公开 API 查询这两个全局开关（以及本 App 的通知权限），
 * 这里只读解析 com.apple.ncprefs：dnd_prefs 是通知中心自己的 plist blob，
 * 其中 dndDisplaySleep / dndDisplayLock 就是系统设置底部的两个开关。
 * 读不到就返回 null，绝不修改系统设置。
 */
async function readMacNotificationSystemState(): Promise<MacNotificationSystemState | null> {
  if (process.platform !== "darwin") return null;
  try {
    const { stdout: xml } = await execFileAsync(
      "/usr/bin/defaults",
      ["export", "com.apple.ncprefs", "-"],
      { timeout: 4000, maxBuffer: 4 * 1024 * 1024 },
    );
    const result: MacNotificationSystemState = {
      authorized: null,
      displaySleep: null,
      lockScreen: null,
      mirrored: null,
    };

    const bundleMarker = "<string>com.paopao.desktop</string>";
    const bundleIndex = xml.indexOf(bundleMarker);
    if (bundleIndex >= 0) {
      const entry = xml.slice(Math.max(0, bundleIndex - 800), bundleIndex + 400);
      const authMatch = entry.match(
        /<key>auth<\/key>\s*<integer>(\d+)<\/integer>/,
      );
      if (authMatch) result.authorized = Number(authMatch[1]) > 0;
    }

    const dataMatch = xml.match(
      /<key>dnd_prefs<\/key>\s*<data>([\s\S]*?)<\/data>/,
    );
    if (dataMatch) {
      const raw = Buffer.from(dataMatch[1].replace(/\s+/g, ""), "base64");
      const tempFile = path.join(
        app.getPath("temp"),
        `paopao-ncprefs-${process.pid}-${Date.now()}.plist`,
      );
      writeFileSync(tempFile, raw);
      try {
        const { stdout: json } = await execFileAsync(
          "/usr/bin/plutil",
          ["-convert", "json", "-o", "-", tempFile],
          { timeout: 4000, maxBuffer: 1024 * 1024 },
        );
        const parsed = JSON.parse(json) as Record<string, unknown>;
        if (typeof parsed.dndDisplayLock === "boolean") {
          result.lockScreen = parsed.dndDisplayLock;
        }
        if (typeof parsed.dndDisplaySleep === "boolean") {
          result.displaySleep = parsed.dndDisplaySleep;
        }
        if (typeof parsed.dndMirrored === "boolean") {
          result.mirrored = parsed.dndMirrored;
        }
      } finally {
        rmSync(tempFile, { force: true });
      }
    }
    return result;
  } catch {
    return null;
  }
}

function configureDesktopNotifications(): void {
  if (process.platform === "darwin") {
    powerMonitor.on("lock-screen", () => {
      systemLocked = true;
    });
    powerMonitor.on("unlock-screen", () => {
      systemLocked = false;
    });
    powerMonitor.on("suspend", () => {
      systemSuspended = true;
    });
    powerMonitor.on("resume", () => {
      systemSuspended = false;
      for (const window of windows) {
        if (!window.isDestroyed()) {
          window.webContents.send("paopao:system:resume");
        }
      }
    });
  }

  ipcMain.handle("paopao:window:state", (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    return window ? windowStateFor(window) : { focused: false, visible: false, minimized: false };
  });

  ipcMain.handle(
    "paopao:notification:show",
    (event, raw: DesktopNotifyPayload) => showDesktopNotification(event, raw),
  );

  ipcMain.on("paopao:notification:clear", (_event, conversationId: unknown) => {
    const safe = cleanText(conversationId, 160);
    if (!safe) return;
    // 同一个会话可能同时挂着消息通知和来电通知，两个都清掉。
    for (const id of [notificationIdFor(safe), callNotificationIdFor(safe)]) {
      deliveredNotifications.delete(id);
      if (process.platform === "darwin") Notification.remove(id);
      logNotification("cleared", { id });
    }
    // 撤掉来电通知说明已经接听/拒接/挂断：Dock 不要再弹了。
    stopCallBounce();
  });

  ipcMain.on("paopao:notification:clear-all", () => {
    deliveredNotifications.clear();
    if (process.platform === "darwin") Notification.removeAll();
    stopCallBounce();
    logNotification("cleared-all");
  });

  ipcMain.on("paopao:notification:badge", (event, count: unknown) => {
    if (process.platform !== "darwin" || !app.dock) return;
    const total = Number(count);
    const safe = Number.isFinite(total)
      ? Math.max(0, Math.min(999, Math.round(total)))
      : 0;
    windowUnreadCounts.set(event.sender.id, safe);
    refreshDockBadge();
  });

  ipcMain.on("paopao:notification:open-settings", () => {
    void shell.openExternal(NOTIFICATION_SETTINGS_URL);
  });

  ipcMain.handle("paopao:notification:state", async () => {
    let idleSeconds = 0;
    let locked = systemLocked;
    try {
      idleSeconds = powerMonitor.getSystemIdleTime();
      if (powerMonitor.getSystemIdleState(60) === "locked") locked = true;
    } catch {
      // 个别系统上取不到空闲时间；按未锁屏处理。
    }
    return {
      platform: process.platform,
      supported: Notification.isSupported(),
      locked,
      suspended: systemSuspended,
      idleSeconds,
      historySupported: typeof Notification.getHistory === "function",
      system: await readMacNotificationSystemState(),
    };
  });

  ipcMain.handle("paopao:notification:test", async (event) => {
    const supported = Notification.isSupported();
    if (!supported) {
      return { ok: false, supported, error: "当前系统不支持桌面通知" };
    }
    if (notificationDryRun()) {
      logNotification("test", { dryRun: true });
      return { ok: true, supported };
    }
    const windowId = BrowserWindow.fromWebContents(event.sender)?.id ?? 0;
    return await new Promise<{
      ok: boolean;
      supported: boolean;
      error?: string;
    }>((resolve) => {
      let settled = false;
      const finish = (result: { ok: boolean; supported: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      const notification = new Notification({
        id: "paopao-test",
        groupId: NOTIFICATION_GROUP,
        title: "泡泡测试提醒",
        subtitle: "后台消息与锁屏提醒",
        body: "看到这条通知，就说明切到其他软件或锁屏后也能收到消息提醒。",
        sound: "default",
      });
      // Electron 的通知对象一旦被回收，会把已投递的通知从通知中心删掉，
      // 所以要像消息通知一样持有引用。
      deliveredNotifications.set("paopao-test", { notification, windowId });
      notification.on("show", () => {
        logNotification("test-shown");
        finish({ ok: true, supported });
      });
      notification.on("failed", (_event, error) => {
        logNotification("test-failed", { error: String(error) });
        finish({ ok: false, supported, error: String(error) });
      });
      notification.on("click", () => {
        const target = BrowserWindow.fromId(windowId) ?? mainWindow;
        if (!target || target.isDestroyed()) return;
        if (target.isMinimized()) target.restore();
        target.show();
        if (process.platform === "darwin") app.focus({ steal: true });
        target.focus();
      });
      notification.show();
      setTimeout(() => finish({ ok: true, supported }), 1500);
    });
  });
}

function closeServer(): void {
  if (!serverHandle) return;
  try {
    serverHandle.realtime.close();
    serverHandle.server.close();
    serverHandle.db.close();
  } catch {
    // The process is exiting; ignore cleanup races.
  }
  serverHandle = null;
  serverUrl = null;
}

async function startServer(): Promise<string> {
  const dataDir = app.getPath("userData");
  const staticDir = path.join(app.getAppPath(), "dist");
  const instance = createApp({
    dbPath: resolveLegacyDbPath(
      path.join(dataDir, "paopao.db"),
      path.join(dataDir, "shuangban.db"),
    ),
    mediaDir: path.join(dataDir, "media"),
    staticDir,
    // 原生语音识别组件按 <app>/build/asr/speech-transcribe 打包进 Resources/app
    rootDir: app.getAppPath(),
  });
  serverHandle = instance;

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    instance.server.once("error", onError);
    // A stable origin is required for localStorage persistence between launches.
    instance.server.listen(DESKTOP_PORT, "127.0.0.1", () => {
      instance.server.off("error", onError);
      resolve();
    });
  });

  const address = instance.server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function ensureServerUrl(): Promise<string> {
  if (!serverUrl) serverUrl = await startServer();
  return serverUrl;
}

function configureSession(target: Session): void {
  // 朋友圈「自动定位」需要 geolocation；摄像头/麦克风、屏幕共享和通知保持原有权限。
  // macOS 的系统级定位授权还要靠 Info.plist 里的 NSLocationWhenInUseUsageDescription
  // （见 scripts/package-macos.mjs），Electron 这里只负责放行 Chromium 的权限请求。
  target.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(
      permission === "media" ||
        permission === "display-capture" ||
        permission === "notifications" ||
        permission === "geolocation",
    );
  });
  target.setPermissionCheckHandler(
    (_wc, permission) =>
      permission === "media" ||
      permission === "display-capture" ||
      permission === "notifications" ||
      permission === "geolocation",
  );

  // 视频通话共享屏幕：macOS 15+ 优先用系统选择器；旧系统回退到
  // desktopCapturer（默认选第一块屏幕，避免 Electron 弹不出选择框）。
  target.setDisplayMediaRequestHandler(
    (request, callback) => {
      if (!request.videoRequested) {
        callback(null);
        return;
      }
      desktopCapturer
        .getSources({
          types: ["screen", "window"],
          thumbnailSize: { width: 0, height: 0 },
        })
        .then((sources) => {
          callback(sources.length > 0 ? { video: sources[0] } : null);
        })
        .catch(() => callback(null));
    },
    { useSystemPicker: true },
  );
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "泡泡",
      submenu: [
        { role: "about", label: "关于泡泡" },
        { type: "separator" },
        {
          label: "通知与锁屏设置…",
          click: () => void shell.openExternal(NOTIFICATION_SETTINGS_URL),
        },
        { type: "separator" },
        { role: "hide", label: "隐藏泡泡" },
        { role: "hideOthers", label: "隐藏其他" },
        { role: "unhide", label: "显示全部" },
        { type: "separator" },
        { role: "quit", label: "退出泡泡" },
      ],
    },
    {
      label: "文件",
      submenu: [
        {
          id: "new-chat-window",
          label: "新建聊天窗口（切换账号）",
          accelerator: "CmdOrCtrl+N",
          click: () => {
            void openGuestWindow();
          },
        },
        { type: "separator" },
        { role: "close", label: "关闭窗口" },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
    {
      label: "视图",
      submenu: [
        { role: "reload", label: "重新加载" },
        { role: "toggleDevTools", label: "开发者工具" },
        { type: "separator" },
        { role: "resetZoom", label: "实际大小" },
        { role: "zoomIn", label: "放大" },
        { role: "zoomOut", label: "缩小" },
        { type: "separator" },
        { role: "togglefullscreen", label: "全屏" },
      ],
    },
    {
      label: "窗口",
      submenu: [
        {
          label: "新建聊天窗口",
          click: () => {
            void openGuestWindow();
          },
        },
        { type: "separator" },
        { role: "minimize", label: "最小化" },
        { role: "zoom", label: "缩放" },
        { type: "separator" },
        { role: "front", label: "前置全部窗口" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createChatWindow(partitionIndex: number): Promise<void> {
  const url = await ensureServerUrl();
  const partition =
    partitionIndex === 0 ? null : `persist:paopao-guest-${partitionIndex}`;
  const targetSession = partition
    ? session.fromPartition(partition)
    : session.defaultSession;
  configureSession(targetSession);

  const webPreferences: Electron.WebPreferences = {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    // 系统通知由 preload 桥接到主进程，渲染进程不直接接触 Node。
    preload: PRELOAD_PATH,
    // 窗口最小化/隐藏后继续处理 WebSocket 和通知，不被 Chrome 降频。
    backgroundThrottling: false,
    // 来电铃声是 Web Audio：桌面版不要求用户先点页面，窗口收起时也能响。
    autoplayPolicy: "no-user-gesture-required",
  };
  if (partition) webPreferences.partition = partition;

  const window = new BrowserWindow({
    width: 1380,
    height: 920,
    minWidth: 1040,
    minHeight: 700,
    title: "泡泡",
    backgroundColor: "#f3ede4",
    show: false,
    webPreferences,
  });

  windows.add(window);
  mainWindow = window;
  const windowWebContentsId = window.webContents.id;

  window.on("close", (event) => {
    // macOS 聊天软件：关闭窗口只是收起，应用留在 Dock 里继续收消息、弹通知。
    // 真正退出走菜单栏「退出泡泡」或 ⌘Q。
    if (quitting || process.platform !== "darwin") return;
    event.preventDefault();
    window.hide();
  });

  window.once("ready-to-show", () => {
    window.show();
  });

  window.on("focus", () => {
    mainWindow = window;
    // 用户已经回到泡泡，来电的 Dock 弹跳可以停了。
    stopCallBounce();
    sendWindowState(window);
  });
  window.on("blur", () => sendWindowState(window));
  window.on("show", () => sendWindowState(window));
  window.on("hide", () => sendWindowState(window));
  window.on("minimize", () => sendWindowState(window));
  window.on("restore", () => sendWindowState(window));
  window.webContents.on("did-finish-load", () => sendWindowState(window));

  window.on("closed", () => {
    windows.delete(window);
    windowUnreadCounts.delete(windowWebContentsId);
    refreshDockBadge();
    if (mainWindow === window) {
      mainWindow = [...windows].at(-1) ?? null;
    }
  });

  window.webContents.setWindowOpenHandler(({ url: target }) => {
    void shell.openExternal(target);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, target) => {
    if (!target.startsWith(url)) {
      event.preventDefault();
      void shell.openExternal(target);
    }
  });

  await window.loadURL(url);
  window.show();
}

async function openGuestWindow(): Promise<void> {
  nextGuestIndex += 1;
  try {
    await createChatWindow(nextGuestIndex);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    dialog.showErrorBox("无法打开聊天窗口", message);
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const target = mainWindow ?? [...windows].at(-1);
    if (!target) return;
    if (target.isMinimized()) target.restore();
    if (!target.isVisible()) target.show();
    target.show();
    target.focus();
  });

  app.whenReady().then(async () => {
    buildMenu();
    configureDesktopNotifications();
    configureSession(session.defaultSession);

    try {
      await createChatWindow(0);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox(
        "泡泡启动失败",
        `${message}\n\n如果端口被占用，请退出其他版本的泡泡后再试。`,
      );
      app.quit();
    }

    app.on("activate", () => {
      if (windows.size === 0) {
        void createChatWindow(0);
        return;
      }
      const target = mainWindow ?? [...windows].at(-1);
      if (!target) return;
      if (target.isMinimized()) target.restore();
      if (!target.isVisible()) target.show();
      target.show();
      target.focus();
    });
  });

  app.on("window-all-closed", () => {
    // macOS 的聊天软件点关闭只是隐藏窗口，收到消息仍要提醒；
    // 只有非 macOS 平台或用户主动退出时才结束进程。
    if (quitting || process.platform === "darwin") return;
    app.quit();
  });

  app.on("before-quit", () => {
    quitting = true;
    closeServer();
  });
}

process.on("uncaughtException", (error) => {
  if (!quitting) {
    dialog.showErrorBox("泡泡运行出错", error.stack ?? error.message);
  }
});
