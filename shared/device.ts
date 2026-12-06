/**
 * 设备识别的纯计算部分（app 和 node:test 共用，不碰 window / document）。
 *
 * 目标只有一件事：让「这一屏到底是手机、平板还是桌面」有一个统一的答案，
 * 而不是把 919 / 520 这些数字散落在 App、ChatView 和 CSS 里各判断一次。
 * 浏览器侧的读取、DOM 标记和订阅在 `app/src/device.ts`。
 *
 * 布局看视口（viewport band）而不是设备型号：桌面浏览器把窗口拖窄时也应该
 * 变成单栏；输入方式、安全区和软键盘才看设备本身。
 */

export const DEVICE_BREAKPOINTS = {
  /** ≤520：窄手机 / 分屏，输入框和工具栏最紧凑 */
  compact: 520,
  /** ≤767：手机 */
  phone: 767,
  /** ≤1023：平板竖屏 */
  tablet: 1023,
  /** ≤1179：小笔记本 */
  laptop: 1179,
  /** ≥920：左右双栏（会话列表 + 聊天） */
  twoPane: 920,
  /**
   * ≥700：平板（iPad 竖屏 / 分屏后仍够宽）也走左右双栏。
   *
   * 原来 twoPane 只看宽度 920，于是同一台 iPad 竖屏 810 是「大号手机」（单栏 +
   * 底部标签栏），横屏 1080 又是双栏，同一台设备两套产品；iPad 分屏 678 / 375
   * 仍是 compact 宽度，按 iPadOS 的建议保持单栏。手机不认这个断点（kind 必须是
   * tablet），所以手机横屏 844 / 932 依旧单栏。
   */
  twoPaneTablet: 700,
} as const;

/** 手机横屏时高度通常只有 320–460，低于这个值就进入「紧凑横屏」布局。 */
export const COMPACT_HEIGHT = 520;

/** 紧凑横屏下仍然单栏的最大宽度（iPhone Pro Max 横屏约 932）。 */
const COMPACT_LANDSCAPE_MAX_WIDTH = 1100;

/** 软键盘至少占掉这么多高度才认为是「键盘弹出」，避免把浏览器地址栏收起当成键盘。 */
const KEYBOARD_THRESHOLD = 120;

/** 设备形态：从纯手机/平板/桌面扩展到小众平台（车机/手表/TV/游戏机/便携媒体）。 */
export type DeviceKind =
  | "phone"
  | "tablet"
  | "desktop"
  /** 智能手表：圆形/方形小屏（≤400px），触控或表冠输入。 */
  | "watch"
  /** 车机：横屏大尺寸（通常 ≥1200px 宽），触控 + 方向盘按键。 */
  | "car"
  /** 电视/机顶盒：大屏（≥1920px），遥控器方向键导航。 */
  | "tv"
  /** 游戏机（Switch / Steam Deck / ROG Ally 等）：横屏带手柄。 */
  | "console"
  /** 便携媒体播放器（MP3 / 迷你播放器）：极小屏，无触控或极简触控。 */
  | "portable";

export type PlatformKind =
  | "ios"
  | "android"
  | "harmony"
  | "macos"
  | "windows"
  | "linux"
  | "chromeos"
  | "watchos"
  | "wearos"
  | "tizen"
  | "visionos"
  | "carplay"
  | "androidauto"
  | "webos"
  | "unknown";
export type BrowserKind =
  | "safari"
  | "chrome"
  | "edge"
  | "firefox"
  | "opera"
  | "samsung"
  | "qq"
  | "wechat"
  | "electron"
  | "inapp"
  | "webkit"
  | "unknown";
export type RuntimeKind = "web" | "standalone" | "electron" | "wechat" | "inapp";
export type InputKind = "touch" | "pointer";
export type ViewportBand = "compact" | "phone" | "tablet" | "laptop" | "desktop";
export type OrientationKind = "portrait" | "landscape";
export type PerformanceTier = "low" | "standard";

export type SafeAreaInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

/** 识别所需的原始信号。测试里可以直接构造，不用真的开浏览器。 */
export type DeviceEnvironment = {
  userAgent: string;
  platform?: string;
  width: number;
  height: number;
  dpr?: number;
  maxTouchPoints?: number;
  coarsePointer?: boolean;
  finePointer?: boolean;
  hover?: boolean;
  standaloneDisplay?: boolean;
  desktopBridge?: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  /** visualViewport.height，软键盘弹出时会小于 height */
  viewportHeight?: number;
  /**
   * visualViewport.offsetTop：iOS Safari 弹键盘时会把可视视口在布局视口内
   * 整体向下平移（≈ 键盘露出一部分的距离），固定定位层仍按布局视口绘制，
   * 所以需要用它把 App 平移回可视视口的位置。
   */
  viewportOffsetTop?: number;
  /** visualViewport.offsetLeft（捏合缩放平移时才非 0，键盘场景通常为 0） */
  viewportOffsetLeft?: number;
  /** visualViewport.scale（捏合缩放 > 1；软键盘不会改它） */
  viewportScale?: number;
  /** 软键盘占掉的高度，由 readDeviceEnvironment 按基线算出来 */
  keyboardInset?: number;
  safeArea?: SafeAreaInsets;
};

export type DeviceSnapshot = {
  kind: DeviceKind;
  platform: PlatformKind;
  platformLabel: string;
  osVersion: string | null;
  model: string | null;
  browser: BrowserKind;
  browserLabel: string;
  runtime: RuntimeKind;
  runtimeLabel: string;
  input: InputKind;
  touch: boolean;
  hover: boolean;
  orientation: OrientationKind;
  band: ViewportBand;
  width: number;
  height: number;
  viewportHeight: number;
  /** iOS 弹键盘时可视视口在布局视口内往下平移的距离（CSS px） */
  viewportOffsetTop: number;
  viewportOffsetLeft: number;
  viewportScale: number;
  keyboardInset: number;
  keyboardOpen: boolean;
  dpr: number;
  twoPane: boolean;
  compactLandscape: boolean;
  standalone: boolean;
  electron: boolean;
  wechat: boolean;
  performance: PerformanceTier;
  safeArea: SafeAreaInsets;
  userAgent: string;
  /** 「iPhone · Safari」这种给人看的组合名 */
  label: string;
  /** 「iOS 17.1 · 390 × 844 · 触屏 · 竖屏 · 单栏」这种诊断信息 */
  summary: string;
};

const PLATFORM_LABELS: Record<PlatformKind, string> = {
  ios: "iOS",
  android: "Android",
  harmony: "HarmonyOS",
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  chromeos: "ChromeOS",
  watchos: "watchOS",
  wearos: "Wear OS",
  tizen: "Tizen",
  visionos: "visionOS",
  carplay: "CarPlay",
  androidauto: "Android Auto",
  webos: "webOS",
  unknown: "未知系统",
};

const BROWSER_LABELS: Record<BrowserKind, string> = {
  safari: "Safari",
  chrome: "Chrome",
  edge: "Edge",
  firefox: "Firefox",
  opera: "Opera",
  samsung: "三星浏览器",
  qq: "QQ 浏览器",
  wechat: "微信",
  electron: "桌面客户端",
  inapp: "应用内浏览器",
  webkit: "WebKit",
  unknown: "浏览器",
};

const RUNTIME_LABELS: Record<RuntimeKind, string> = {
  web: "浏览器",
  standalone: "独立窗口（已添加到主屏幕）",
  electron: "桌面客户端",
  wechat: "微信内",
  inapp: "应用内浏览器",
};

const KIND_LABELS: Record<DeviceKind, string> = {
  phone: "手机",
  tablet: "平板",
  desktop: "桌面",
  watch: "智能手表",
  car: "车机",
  tv: "电视",
  console: "游戏机",
  portable: "便携播放器",
};

export const EMPTY_SAFE_AREA: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

const IN_APP_UA =
  /FBAN|FBAV|Instagram|Line\/|QQ\/|Weibo|AlipayClient|DingTalk|aweme|Snapchat|Pinterest/i;

/** 只做纯计算，不碰 window，方便 node:test 直接喂各种 UA 和尺寸。 */
export function classifyDevice(env: DeviceEnvironment): DeviceSnapshot {
  const userAgent = env.userAgent ?? "";
  const width = Math.max(0, Math.round(env.width || 0)) || 1280;
  const height = Math.max(0, Math.round(env.height || 0)) || 800;
  const dpr = env.dpr && env.dpr > 0 ? env.dpr : 1;
  const maxTouchPoints = Math.max(0, env.maxTouchPoints ?? 0);
  const platform = detectPlatform(userAgent, maxTouchPoints);
  const electron = Boolean(env.desktopBridge) || /Electron\//i.test(userAgent);
  const wechat = /MicroMessenger/i.test(userAgent);
  const inApp = !wechat && IN_APP_UA.test(userAgent);
  const standalone =
    Boolean(env.standaloneDisplay) && !electron && !wechat && !inApp;
  const runtime: RuntimeKind = electron
    ? "electron"
    : wechat
      ? "wechat"
      : standalone
        ? "standalone"
        : inApp
          ? "inapp"
          : "web";
  const browser = detectBrowser(userAgent, { electron, wechat, inApp });
  const coarsePointer = Boolean(env.coarsePointer);
  const finePointer = Boolean(env.finePointer);
  const touch =
    coarsePointer || (maxTouchPoints > 0 && !finePointer && !env.hover);
  const input: InputKind = touch ? "touch" : "pointer";
  const kind = detectKind({
    userAgent,
    platform,
    width,
    height,
    maxTouchPoints,
    coarsePointer,
    finePointer,
    hover: Boolean(env.hover),
  });
  const orientation: OrientationKind = height >= width ? "portrait" : "landscape";
  const band = viewportBand(width);
  const compactLandscape =
    orientation === "landscape" && height <= COMPACT_HEIGHT;
  // 手机横屏（哪怕 iPhone Pro Max 已经 932 宽）仍然保持单栏：左右分栏会只剩
  // 300px 的聊天区，反而更难用。CSS 里用同一套条件，保证 JS/CSS 判断一致。
  // 平板竖屏（iPad 768 / 810 / 820）从 700 起也双栏：列表 300 + 聊天同屏，
  // 底部手机标签栏随之消失，改由侧栏 dock 承担入口；iPad 分屏 375 / 678 仍单栏。
  const twoPane =
    (width >= DEVICE_BREAKPOINTS.twoPane ||
      (kind === "tablet" && width >= DEVICE_BREAKPOINTS.twoPaneTablet)) &&
    !(compactLandscape && width <= COMPACT_LANDSCAPE_MAX_WIDTH);
  const viewportHeight = Math.max(
    0,
    Math.round(env.viewportHeight ?? height),
  );
  // iOS Safari 弹键盘时可视视口会在布局视口里整体下移（offsetTop > 0）。
  // 这里只做收敛（负数 / 小数），是否使用由 CSS 的 data-keyboard 条件决定。
  const viewportOffsetTop = Math.max(
    0,
    Math.round(env.viewportOffsetTop ?? 0),
  );
  const viewportOffsetLeft = Math.max(
    0,
    Math.round(env.viewportOffsetLeft ?? 0),
  );
  const viewportScale =
    env.viewportScale && Number.isFinite(env.viewportScale) && env.viewportScale > 0
      ? env.viewportScale
      : 1;
  const keyboardInset = Math.max(0, Math.round(env.keyboardInset ?? 0));
  const keyboardOpen = touch && keyboardInset >= KEYBOARD_THRESHOLD;
  const performance = detectPerformance({
    touch,
    hardwareConcurrency: env.hardwareConcurrency ?? 0,
    deviceMemory: env.deviceMemory ?? 0,
  });
  const osVersion = detectOsVersion(userAgent, platform);
  const model = detectModel(userAgent, platform);
  // iPad 的系统也叫 iOS，但给用户看的名字应该是 iPadOS。
  const platformLabel =
    platform === "ios" && model === "iPad"
      ? "iPadOS"
      : PLATFORM_LABELS[platform];
  const browserLabel = BROWSER_LABELS[browser];
  const runtimeLabel = RUNTIME_LABELS[runtime];
  const labelParts = [model ?? KIND_LABELS[kind], browserLabel];
  if (runtime === "electron" && labelParts[1] !== runtimeLabel) {
    labelParts[1] = runtimeLabel;
  }
  const summary = [
    `${platformLabel}${osVersion ? ` ${osVersion}` : ""}`,
    `${width} × ${height}${dpr > 1 ? ` @${formatDpr(dpr)}x` : ""}`,
    touch ? "触屏" : "鼠标",
    orientation === "portrait" ? "竖屏" : "横屏",
    twoPane ? "双栏" : "单栏",
  ].join(" · ");

  return {
    kind,
    platform,
    platformLabel,
    osVersion,
    model,
    browser,
    browserLabel,
    runtime,
    runtimeLabel,
    input,
    touch,
    hover: Boolean(env.hover),
    orientation,
    band,
    width,
    height,
    viewportHeight,
    viewportOffsetTop,
    viewportOffsetLeft,
    viewportScale,
    keyboardInset,
    keyboardOpen,
    dpr,
    twoPane,
    compactLandscape,
    standalone,
    electron,
    wechat,
    performance,
    safeArea: env.safeArea ?? { ...EMPTY_SAFE_AREA },
    userAgent,
    label: labelParts.join(" · "),
    summary,
  };
}

function detectPlatform(userAgent: string, maxTouchPoints: number): PlatformKind {
  // 小众平台优先检测（否则 Android Auto / CarPlay 会被 Android/iOS 吞掉）。
  if (/visionOS|RealityKit|Vision Pro/i.test(userAgent)) return "visionos";
  if (/CarPlay|CP_/i.test(userAgent)) return "carplay";
  if (/Android Auto|AndroidAuto/i.test(userAgent)) return "androidauto";
  if (/webOS|LG Browser|PlayStation/i.test(userAgent)) return "webos";
  if (/Tizen|SMART-TV/i.test(userAgent)) return "tizen";
  if (/WatchOS|AppleWatch/i.test(userAgent)) return "watchos";
  if (/Wear OS|WearOS/i.test(userAgent)) return "wearos";
  // iPadOS 13 起默认伪装成 macOS（Macintosh + 多点触控），只能靠触点数区分。
  const iPadOS = /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
  if (/iPhone|iPod|iPad/i.test(userAgent) || iPadOS) return "ios";
  // HarmonyOS 的 UA 仍然带 Android，必须先判断。
  if (/HarmonyOS|OpenHarmony|ArkWeb/i.test(userAgent)) return "harmony";
  if (/Android/i.test(userAgent)) return "android";
  if (/CrOS/i.test(userAgent)) return "chromeos";
  if (/Windows|Win32|Win64/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macos";
  if (/Linux|X11/i.test(userAgent)) return "linux";
  return "unknown";
}

function detectBrowser(
  userAgent: string,
  flags: { electron: boolean; wechat: boolean; inApp: boolean },
): BrowserKind {
  if (flags.electron) return "electron";
  if (flags.wechat) return "wechat";
  if (flags.inApp) return "inapp";
  if (/Edg(?:A|iOS)?\//i.test(userAgent)) return "edge";
  if (/OPR\/|Opera\//i.test(userAgent)) return "opera";
  if (/SamsungBrowser\//i.test(userAgent)) return "samsung";
  if (/MQQBrowser\//i.test(userAgent)) return "qq";
  if (/Firefox\/|FxiOS\//i.test(userAgent)) return "firefox";
  if (/CriOS\/|Chrome\/|Chromium\//i.test(userAgent)) return "chrome";
  if (/Safari\//i.test(userAgent)) return "safari";
  return "unknown";
}

function detectKind(input: {
  userAgent: string;
  platform: PlatformKind;
  width: number;
  height: number;
  maxTouchPoints: number;
  coarsePointer: boolean;
  finePointer: boolean;
  hover: boolean;
}): DeviceKind {
  const { userAgent, platform, width, height, maxTouchPoints } = input;
  const minSide = Math.min(width, height);

  // ---- 小众平台优先 ----
  // visionOS（Apple Vision Pro）：默认归 tablet，但尺寸通常和大桌面相当
  if (platform === "visionos") return "tablet";
  // 智能手表（放在 TV 之前，因为 Tizen 同时出现在手表和电视上）
  if (platform === "watchos" || platform === "wearos") return "watch";
  if (platform === "tizen") {
    // Tizen 既可能是手表也可能是电视：看 UA 里有没有 Watch 关键字
    if (/Watch/i.test(userAgent) || minSide <= 400) return "watch";
    return "tv";
  }
  // CarPlay / Android Auto：车机横屏
  if (platform === "carplay" || platform === "androidauto") return "car";
  // TV / webOS：大屏机顶盒
  if (platform === "webos") return "tv";

  // 运行时尺寸兜底：极小屏（≤220px）→ 便携播放器
  if (minSide <= 220) return "portable";

  // 游戏机：Steam Deck / Switch / ROG Ally 等（检测 UA 关键字）
  if (/Steam Deck|Nintendo Switch|ROG Ally|Legion Go|Portable/i.test(userAgent)) {
    return "console";
  }
  // TV 尺寸推断：超大屏（≥1920 宽 + 无触控）
  if (width >= 1920 && !input.coarsePointer && maxTouchPoints === 0) return "tv";
  // 车机：横屏 + ≥800 宽 + 有触控 + 极端宽高比
  if (width >= 800 && height < width && input.coarsePointer && width <= 2000) {
    if (width / height >= 1.8) return "car";
  }

  // ---- 常规平台 ----
  if (platform === "ios") {
    const iPad =
      /iPad/i.test(userAgent) ||
      (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
    return iPad ? "tablet" : "phone";
  }
  if (platform === "android") {
    if (/Mobile/i.test(userAgent)) return "phone";
    return minSide < 600 ? "phone" : "tablet";
  }
  if (platform === "harmony") {
    if (!input.coarsePointer && maxTouchPoints === 0) return "desktop";
    return minSide < 600 ? "phone" : "tablet";
  }
  // 只看「只有粗指针」的设备：触屏笔记本同时有鼠标，仍然算桌面。
  const coarseOnly = input.coarsePointer && !input.finePointer;
  if (coarseOnly && maxTouchPoints > 0) {
    if (minSide < 600) return "phone";
    if (minSide < 1100) return "tablet";
  }
  return "desktop";
}

function detectPerformance(input: {
  touch: boolean;
  hardwareConcurrency: number;
  deviceMemory: number;
}): PerformanceTier {
  if (!input.touch) return "standard";
  const memory = input.deviceMemory;
  const cores = input.hardwareConcurrency;
  // 只打击真正的低端机：2GB 内存或 2 核以下才降级，避免把 iPhone 误判成低端。
  const low = (memory > 0 && memory <= 3) || (cores > 0 && cores <= 2);
  return low ? "low" : "standard";
}

function detectModel(userAgent: string, platform: PlatformKind): string | null {
  if (platform === "ios") {
    if (/iPad/i.test(userAgent)) return "iPad";
    if (/iPod/i.test(userAgent)) return "iPod touch";
    if (/Macintosh/i.test(userAgent)) return "iPad"; // iPadOS 桌面模式 UA
    return "iPhone";
  }
  if (platform === "android" || platform === "harmony") {
    const build = userAgent.match(
      /Android[^;)]*;\s*(?:[a-z]{2}-[a-z]{2};\s*)?([^;)]+?)\s+Build\//i,
    );
    const plain = userAgent.match(
      /Android[^;)]*;\s*(?:[a-z]{2}-[a-z]{2};\s*)?([^;)]+)\)/i,
    );
    const raw = (build?.[1] ?? plain?.[1] ?? "")
      .replace(/\bwv\b/gi, "")
      .trim();
    if (!raw) return platform === "harmony" ? "鸿蒙设备" : null;
    if (/^(Mobile|Linux|Android|K)$/i.test(raw)) return null;
    return raw;
  }
  if (platform === "macos") return "Mac";
  if (platform === "windows") return "Windows PC";
  if (platform === "chromeos") return "Chromebook";
  if (platform === "linux") return "Linux PC";
  return null;
}

function detectOsVersion(
  userAgent: string,
  platform: PlatformKind,
): string | null {
  switch (platform) {
    case "ios": {
      const match = userAgent.match(
        /(?:iPhone OS|CPU OS|CPU iPhone OS) (\d+(?:_\d+)*)/,
      );
      return match ? match[1].replace(/_/g, ".") : null;
    }
    case "android": {
      const match = userAgent.match(/Android (\d+(?:\.\d+)*)/i);
      return match ? match[1] : null;
    }
    case "harmony": {
      const match = userAgent.match(/HarmonyOS(?: (\d+(?:\.\d+)*))?/i);
      return match?.[1] ?? null;
    }
    case "chromeos": {
      const match = userAgent.match(/CrOS \w+ (\d+(?:\.\d+)*)/i);
      return match ? match[1] : null;
    }
    default:
      return null;
  }
}

function viewportBand(width: number): ViewportBand {
  if (width <= DEVICE_BREAKPOINTS.compact) return "compact";
  if (width <= DEVICE_BREAKPOINTS.phone) return "phone";
  if (width <= DEVICE_BREAKPOINTS.tablet) return "tablet";
  if (width <= DEVICE_BREAKPOINTS.laptop) return "laptop";
  return "desktop";
}

export function formatDpr(dpr: number): string {
  return String(Number(dpr.toFixed(2)));
}
