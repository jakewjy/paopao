/**
 * 「安装到桌面 / 主屏幕」的分步指引（纯函数，node:test 可直接覆盖）。
 *
 * 浏览器分两类：
 * - Chrome / Edge / Samsung Internet 在满足安装条件后会派发 beforeinstallprompt，
 *   点按钮就能直接弹系统安装框（逻辑在 app/src/install.ts）；
 * - Safari、iOS 上的浏览器、桌面 Firefox 等没有这个 API，只能告诉用户
 *   去哪个菜单里点。这里按平台 + 浏览器生成对应文案，避免把 Safari 的菜单
 *   指到 Chrome 上。
 *
 * 安装后的落点也不一样：安卓是手机桌面图标，iOS 是主屏幕图标，
 * Mac 是程序坞 / 启动台，Windows 是桌面和开始菜单。
 */
import type { BrowserKind, PlatformKind } from "../../shared/device.ts";

export type InstallGuide = {
  /** 装好后图标落在哪里：「手机桌面」「主屏幕」「程序坞」「桌面」。 */
  target: string;
  /** 登录页 / 设置里的一句话说明。 */
  hint: string;
  /** 浏览器没给一键安装时展示的分步指引。 */
  steps: string[];
  /** 在微信 / 飞书等内置浏览器里，需要先换到系统浏览器。 */
  needsBrowser: boolean;
  /** 这套环境完全装不了（例如桌面 Firefox）。 */
  unsupported: boolean;
};

export type InstallGuideInput = {
  platform: PlatformKind;
  browser: BrowserKind;
  wechat: boolean;
  inapp: boolean;
};

/** 装好后图标落在哪里。 */
export function installTarget(platform: PlatformKind): string {
  switch (platform) {
    case "ios":
      return "主屏幕";
    case "android":
    case "harmony":
      return "手机桌面";
    case "macos":
      return "程序坞";
    case "windows":
    case "linux":
    case "chromeos":
      return "桌面";
    default:
      return "桌面";
  }
}

/** 登录页 / 设置里显示的一句话说明；装好后也用它告诉用户去哪找图标。 */
export function installHint(platform: PlatformKind): string {
  switch (platform) {
    case "ios":
      return "加到主屏幕，下次点图标直接进";
    case "android":
    case "harmony":
      return "装到手机桌面，下次点图标直接进";
    case "macos":
      return "装进程序坞和启动台，像 App 一样打开";
    case "windows":
      return "装到桌面和开始菜单，像 App 一样打开";
    case "linux":
    case "chromeos":
      return "装进应用列表，像 App 一样打开";
    default:
      return "在桌面生成一个图标，下次直接打开";
  }
}

function browserMenuSteps(
  platform: PlatformKind,
  browser: BrowserKind,
): string[] | null {
  if (platform === "ios") {
    return [
      "用 Safari 打开 Paopao（微信 / QQ 里先点右上角「⋯」→「在浏览器打开」）",
      "点底部中间的「分享」按钮",
      "在菜单里往下找「添加到主屏幕」并点它",
      "点右上角「添加」，主屏幕上就会出现Paopao 图标",
    ];
  }

  if (platform === "android" || platform === "harmony") {
    if (browser === "firefox") {
      return [
        "点浏览器右上角的「⋮」",
        "选「添加到主屏幕」",
        "确认后，Paopao 图标会出现在手机桌面",
      ];
    }
    const menu = browser === "samsung" ? "「≡」" : "「⋮」";
    return [
      `点浏览器右上角的 ${menu}`,
      "选「安装应用」或「添加到主屏幕」",
      "确认后，Paopao 图标会出现在手机桌面",
    ];
  }

  if (platform === "macos") {
    if (browser === "safari") {
      return [
        "用 Safari 打开 Paopao",
        "在屏幕顶部的菜单栏点「文件」",
        "选「添加到程序坞」（需要 Safari 17 及以上）",
        "泡泡会出现在程序坞和启动台里",
      ];
    }
    if (browser === "edge") {
      return [
        "点地址栏右侧的「安装」图标",
        "或点右上角「…」→「应用」→「安装此站点为应用」",
        "装好后从「启动台」打开 Paopao",
      ];
    }
    return [
      "点地址栏右侧的安装图标（⊕ 或显示器形状）",
      "或者点右上角「⋮」→「投放、保存和共享」→「安装 泡泡」",
      "装好后从「启动台」或「应用程序」打开 Paopao",
    ];
  }

  if (platform === "windows") {
    if (browser === "edge") {
      return [
        "点地址栏右侧的「安装」图标",
        "或点右上角「…」→「应用」→「安装此站点为应用」",
        "装好后桌面和开始菜单都会有Paopao 图标",
      ];
    }
    return [
      "点地址栏右侧的安装图标",
      "或点右上角「⋮」→「安装 泡泡」",
      "装好后桌面和开始菜单都会有Paopao 图标",
    ];
  }

  if (platform === "linux" || platform === "chromeos") {
    return [
      "点地址栏右侧的安装图标",
      "或点浏览器菜单里的「安装 泡泡」",
      "装好后会出现在应用列表里",
    ];
  }

  return null;
}

/** 按平台 / 浏览器生成安装文案与步骤。 */
export function buildInstallGuide(input: InstallGuideInput): InstallGuide {
  const { platform, browser, wechat, inapp } = input;
  const target = installTarget(platform);
  const hint = installHint(platform);
  const needsBrowser = wechat || inapp;

  if (needsBrowser) {
    return {
      target,
      hint: "当前是微信 / 内置浏览器，先在浏览器打开",
      steps: [
        "点右上角「⋯」→「在浏览器打开」",
        "在系统浏览器里打开 Paopao后，再点「安装到" + target + "」",
        "按系统浏览器里的提示完成安装",
      ],
      needsBrowser,
      unsupported: false,
    };
  }

  // 桌面 Firefox 没有 PWA 安装能力；手机 Firefox 可以把网页加到主屏幕。
  if (browser === "firefox" && platform !== "android" && platform !== "harmony") {
    return {
      target,
      hint: "当前浏览器不支持安装，换 Chrome / Safari 试试",
      steps: [
        "Firefox 桌面版不支持把网页装成应用",
        "改用 Chrome、Edge 或 Safari 打开 Paopao",
        "在浏览器菜单里点「安装 泡泡」或「添加到程序坞」",
      ],
      needsBrowser: false,
      unsupported: true,
    };
  }

  const steps = browserMenuSteps(platform, browser);
  if (steps) {
    return { target, hint, steps, needsBrowser: false, unsupported: false };
  }

  return {
    target,
    hint: "换 Chrome / Edge / Safari 打开就能安装",
    steps: [
      "用 Chrome、Edge 或 Safari 打开 Paopao",
      "在浏览器菜单里找「安装应用」或「添加到主屏幕」",
      "装好后从桌面图标直接打开 Paopao",
    ],
    needsBrowser: false,
    unsupported: true,
  };
}
