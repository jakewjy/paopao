import type { SVGProps } from "react";

export type IconName =
  | "send"
  | "phone"
  | "video"
  | "more"
  | "back"
  | "search"
  | "settings"
  | "heart"
  | "check"
  | "checks"
  | "plus"
  | "minus"
  | "rotate"
  | "chevronLeft"
  | "smile"
  | "close"
  | "image"
  | "mic"
  | "textMic"
  | "micOff"
  | "camera"
  | "cameraOff"
  | "phoneOff"
  | "shield"
  // 可执行文件 / 安装包的风险提示（三角感叹号），只做提示不做拦截。
  | "alert"
  | "eyeOff"
  | "logout"
  | "trash"
  | "user"
  | "userPlus"
  | "users"
  | "play"
  | "pause"
  | "music"
  | "spark"
  | "lock"
  | "chevronRight"
  | "calendar"
  | "bell"
  | "bellOff"
  | "globe"
  | "copy"
  | "refresh"
  | "undo"
  | "paperclip"
  | "file"
  | "download"
  | "compass"
  | "heartFilled"
  | "message"
  | "mapPin"
  | "locate"
  | "link"
  | "flag"
  | "chevronDown"
  | "clock"
  | "star"
  | "pin"
  | "minimize"
  | "expand"
  | "panelLeft"
  | "panelRight"
  | "fileTransfer"
  | "uploadTray"
  | "sun"
  | "moon"
  | "monitor"
  | "smartphone"
  | "tablet"
  | "pencil"
  | "sliders"
  | "gamepad"
  | "trophy"
  | "bomb"
  | "grid"
  | "help"
  | "shuffle"
  | "brush"
  | "handshake"
  // 好友礼物与亲密度：单聊头部礼物按钮 / 会话菜单「送礼物」。
  | "gift"
  | "house"
  // 关系模式：四种内置关系的专属图标（第二轮重画）+ 自建关系图标库（shared/relationships.ts）。
  | "bondHeart"
  | "bondCheers"
  | "bondStars"
  | "bondHome"
  | "crown"
  | "paw"
  | "flower"
  | "leaf"
  | "coffee"
  | "luggage"
  | "mountain"
  | "book"
  | "rocket"
  | "fire"
  | "dice"
  | "wave"
  // 恋爱空间四个分页的图标（shared/love.ts 的 LOVE_TABS 按 id 引用）。
  | "chart"
  | "quiz"
  | "poster"
  // 手机端邀请码输入框的「粘贴」按钮：剪贴板 + 一页纸。
  | "paste"
  // 桌宠全局静音：扬声器带叉，表达「闭嘴 / 别出声」。
  | "volumeOff";

type Props = SVGProps<SVGSVGElement> & {
  name: IconName;
  size?: number;
};

export function Icon({ name, size = 18, ...rest }: Props) {
  const common: SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    ...rest,
  };

  switch (name) {
    case "send":
      return (
        <svg {...common}>
          <path d="M21.5 2.5 11 13" />
          <path d="m21.5 2.5-6.8 19-3.7-8.5L2.5 9.3l19-6.8Z" />
        </svg>
      );
    case "phone":
      return (
        <svg {...common}>
          <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c1 .3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z" />
        </svg>
      );
    case "video":
      return (
        <svg {...common}>
          <rect x="2" y="6" width="14" height="12" rx="3" />
          <path d="m16 10 6-3v10l-6-3" />
        </svg>
      );
    case "more":
      return (
        <svg {...common}>
          <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "back":
      return (
        <svg {...common}>
          <path d="m15 18-6-6 6-6" />
        </svg>
      );
    case "search":
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      );
    case "settings":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
        </svg>
      );
    case "heart":
      return (
        <svg {...common}>
          <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21.2l7.8-7.7 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="m5 12 4.5 4.5L19 7" />
        </svg>
      );
    case "checks":
      return (
        <svg {...common}>
          <path d="m2 12 4 4L14 8" />
          <path d="m9 16 1 1L20 7" />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case "minus":
      return (
        <svg {...common}>
          <path d="M5 12h14" />
        </svg>
      );
    case "rotate":
      return (
        <svg {...common}>
          <path d="M21 12a9 9 0 1 1-2.6-6.4" />
          <path d="M21 3v6h-6" />
        </svg>
      );
    case "chevronLeft":
      return (
        <svg {...common}>
          <path d="m15 18-6-6 6-6" />
        </svg>
      );
    case "smile":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 14.5a4 4 0 0 0 7 0" />
          <path d="M9 9h.01M15 9h.01" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      );
    case "image":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <circle cx="8.5" cy="9.5" r="1.5" />
          <path d="m21 15-4.5-4.5L9 18" />
        </svg>
      );
    case "mic":
      return (
        <svg {...common}>
          <rect x="9" y="2.5" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
        </svg>
      );
    case "textMic":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="6" height="10" rx="3" />
          <path d="M1.5 9a4.5 4.5 0 0 0 9 0M6 14v3.2M3.4 17.2h5.2" />
          <path d="M14 6.5h7M14 10.5h7M14 14.5h4.6" />
        </svg>
      );
    case "micOff":
      return (
        <svg {...common}>
          <path d="M9 9v1a3 3 0 0 0 4.6 2.6M15 9.3V5.5a3 3 0 0 0-5.6-1.4" />
          <path d="M5 11a7 7 0 0 0 10.7 6M19 11a7 7 0 0 1-.8 3.3M12 18v3M8 21h8M3 3l18 18" />
        </svg>
      );
    case "camera":
      return (
        <svg {...common}>
          <rect x="2.5" y="6" width="13" height="12" rx="3" />
          <path d="m15.5 10 5.5-3v10l-5.5-3" />
        </svg>
      );
    case "cameraOff":
      return (
        <svg {...common}>
          <path d="M15.5 15.5V18a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3h1.5M21 10v7l-5.5-3" />
          <path d="M3 3l18 18" />
        </svg>
      );
    case "phoneOff":
      return (
        <svg {...common}>
          <path d="M10.7 13.3a16 16 0 0 0 3.6 2.6l1.2-1.2a2 2 0 0 1 2.1-.5c1 .3 1.9.6 2.9.7a2 2 0 0 1 1.7 2v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10" />
          <path d="m2 2 20 20" />
        </svg>
      );
    case "eyeOff":
      return (
        <svg {...common}>
          <path d="M3 3l18 18" />
          <path d="M10.6 6.1A9.7 9.7 0 0 1 12 6c5 0 8.5 4.2 9.5 6-.5 1-1.4 2.3-2.7 3.4" />
          <path d="M6.2 6.3C4.4 7.6 3 9.4 2.5 12c1 1.8 4.5 6 9.5 6 1.5 0 2.9-.4 4.1-1" />
          <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
        </svg>
      );
    case "shield":
      return (
        <svg {...common}>
          <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6L12 3Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
    case "alert":
      return (
        <svg {...common}>
          <path d="M12 3.8 2.9 19.2a1 1 0 0 0 .9 1.5h16.4a1 1 0 0 0 .9-1.5L12 3.8Z" />
          <path d="M12 9.5v4.6" />
          <path d="M12 17.4v.2" />
        </svg>
      );
    case "logout":
      return (
        <svg {...common}>
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <path d="m16 17 5-5-5-5M21 12H9" />
        </svg>
      );
    case "trash":
      return (
        <svg {...common}>
          <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
        </svg>
      );
    case "users":
      return (
        <svg {...common}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "user":
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
        </svg>
      );
    case "userPlus":
      return (
        <svg {...common}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M19 8v6M22 11h-6" />
        </svg>
      );
    case "play":
      return (
        <svg {...common}>
          <path d="M7 4.5v15l13-7.5-13-7.5Z" fill="currentColor" stroke="none" />
        </svg>
      );
    case "pause":
      return (
        <svg {...common}>
          <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
          <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "music":
      return (
        <svg {...common}>
          <path d="M9 18V6.5l10-2v11" />
          <circle cx="6.5" cy="18" r="2.5" />
          <circle cx="16.5" cy="15.5" r="2.5" />
        </svg>
      );
    case "spark":
      return (
        <svg {...common}>
          <path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z" />
          <path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z" />
        </svg>
      );
    case "lock":
      return (
        <svg {...common}>
          <rect x="4" y="10" width="16" height="11" rx="3" />
          <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
        </svg>
      );
    case "chevronRight":
      return (
        <svg {...common}>
          <path d="m9 18 6-6-6-6" />
        </svg>
      );
    case "calendar":
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M16 3v4M8 3v4M3 10h18" />
        </svg>
      );
    case "bell":
      return (
        <svg {...common}>
          <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
          <path d="M10 21a2 2 0 0 0 4 0" />
        </svg>
      );
    case "bellOff":
      return (
        <svg {...common}>
          <path d="M18 9a6 6 0 0 0-9.33-4.95" />
          <path d="M6 9c0 7-3 7-3 9h13" />
          <path d="M10 21a2 2 0 0 0 4 0" />
          <path d="M3 3l18 18" />
        </svg>
      );
    case "star":
      return (
        <svg {...common}>
          <path d="m12 3 2.75 5.9 6.25.75-4.6 4.35 1.2 6.25L12 17.9 6.4 20.25l1.2-6.25L3 9.65l6.25-.75L12 3Z" />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <path d="M9 3h6l-1 6 4 3v2H6v-2l4-3-1-6Z" />
          <path d="M12 14v7" />
        </svg>
      );
    case "globe":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18" />
          <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18" />
        </svg>
      );
    case "copy":
      return (
        <svg {...common}>
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </svg>
      );
    case "refresh":
      return (
        <svg {...common}>
          <path d="M20 11a8 8 0 0 0-14.7-4L3 9M3 4v5h5M4 13a8 8 0 0 0 14.7 4L21 15M21 20v-5h-5" />
        </svg>
      );
    case "undo":
      return (
        <svg {...common}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h9a6.5 6.5 0 0 1 0 13h-3" />
        </svg>
      );
    case "paperclip":
      return (
        <svg {...common}>
          <path d="m21.2 11.4-8.6 8.6a6 6 0 0 1-8.5-8.5l8.6-8.6a4 4 0 0 1 5.6 5.6l-8.5 8.5a2 2 0 0 1-2.8-2.8l7.8-7.8" />
        </svg>
      );
    case "file":
      return (
        <svg {...common}>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
          <path d="M14 3v5h5" />
        </svg>
      );
    // 文件传输助手头像用：文件轮廓 + 上传箭头，表达「发给自己、换设备取回」。
    case "fileTransfer":
      return (
        <svg {...common}>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
          <path d="M14 3v5h5" />
          <path d="M12 19v-7" />
          <path d="m9 15 3-3 3 3" />
        </svg>
      );
    // 文件传输助手头像 / 空状态提示用：一条向上的箭头 + 托盘，
    // 语义是「发给自己、别的设备取回」，比文件轮廓更安静、也更有动作感。
    case "uploadTray":
      return (
        <svg {...common}>
          <path d="M12 4v10" />
          <path d="m8 8 4-4 4 4" />
          <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>
      );
    case "download":
      return (
        <svg {...common}>
          <path d="M12 3v12" />
          <path d="m7 10 5 5 5-5" />
          <path d="M5 21h14" />
        </svg>
      );
    case "compass":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1 5.1-2.1Z" />
        </svg>
      );
    case "heartFilled":
      return (
        <svg {...common}>
          <path
            d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21.2l7.8-7.7 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );
    case "gift":
      return (
        <svg {...common}>
          <rect x="3.4" y="8.4" width="17.2" height="4.4" rx="1.3" />
          <path d="M5.2 12.8v6.4a1.8 1.8 0 0 0 1.8 1.8h10a1.8 1.8 0 0 0 1.8-1.8v-6.4" />
          <path d="M12 8.4v12.6" />
          <path d="M12 8.4S10.9 3.8 8.5 3.8a2.3 2.3 0 0 0 0 4.6H12Z" />
          <path d="M12 8.4s1.1-4.6 3.5-4.6a2.3 2.3 0 0 1 0 4.6H12Z" />
        </svg>
      );
    case "message":
      return (
        <svg {...common}>
          <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 21l1.9-4.9A8.4 8.4 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5Z" />
        </svg>
      );
    case "mapPin":
      return (
        <svg {...common}>
          <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" />
          <circle cx="12" cy="10" r="2.6" />
        </svg>
      );
    case "locate":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="6.5" />
          <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
          <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
        </svg>
      );
    case "link":
      return (
        <svg {...common}>
          <path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.2 1.2" />
          <path d="M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 20.1l1.2-1.2" />
        </svg>
      );
    case "flag":
      return (
        <svg {...common}>
          <path d="M5 21V4M5 4h9l-1 3 1 3H5" />
        </svg>
      );
    case "chevronDown":
      return (
        <svg {...common}>
          <path d="m6 9 6 6 6-6" />
        </svg>
      );
    case "clock":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case "minimize":
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <rect x="12.5" y="12.5" width="6.5" height="4.5" rx="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "expand":
      return (
        <svg {...common}>
          <path d="M9 3.5H5.5a2 2 0 0 0-2 2V9M15 3.5h3.5a2 2 0 0 1 2 2V9M9 20.5H5.5a2 2 0 0 1-2-2V15M15 20.5h3.5a2 2 0 0 0 2-2V15" />
        </svg>
      );
    case "panelLeft":
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="18" height="15" rx="3" />
          <path d="M9.5 4.5v15" />
        </svg>
      );
    case "panelRight":
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="18" height="15" rx="3" />
          <path d="M14.5 4.5v15" />
        </svg>
      );
    case "sun":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4.2" />
          <path d="M12 2.8v2.2M12 19v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.8 12h2.2M19 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" />
        </svg>
      );
    case "moon":
      return (
        <svg {...common}>
          <path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a8.6 8.6 0 1 0 11.1 11.1Z" />
        </svg>
      );
    case "monitor":
      return (
        <svg {...common}>
          <rect x="2.8" y="4" width="18.4" height="12.8" rx="2.4" />
          <path d="M8.5 20.5h7M12 16.8v3.7" />
        </svg>
      );
    case "smartphone":
      return (
        <svg {...common}>
          <rect x="6.4" y="2.4" width="11.2" height="19.2" rx="2.8" />
          <path d="M10.4 18.6h3.2" />
        </svg>
      );
    case "tablet":
      return (
        <svg {...common}>
          <rect x="3.6" y="2.4" width="16.8" height="19.2" rx="2.8" />
          <path d="M10.4 18.6h3.2" />
        </svg>
      );
    case "pencil":
      return (
        <svg {...common}>
          <path d="M5 19.5 6 15l9.8-9.8a2.1 2.1 0 0 1 3 3L9 18l-4 1.5Z" />
          <path d="m14.4 6.6 3 3" />
        </svg>
      );
    case "sliders":
      return (
        <svg {...common}>
          <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
          <circle cx="16" cy="7" r="2.2" />
          <circle cx="8" cy="17" r="2.2" />
        </svg>
      );
    case "gamepad":
      return (
        <svg {...common}>
          <path d="M7.5 8h9a5.5 5.5 0 0 1 5.3 7l-.7 2a2.6 2.6 0 0 1-4.3 1l-1.7-1.7a2 2 0 0 0-1.4-.6h-3.4a2 2 0 0 0-1.4.6l-1.7 1.7a2.6 2.6 0 0 1-4.3-1l-.7-2A5.5 5.5 0 0 1 7.5 8Z" />
          <path d="M7.5 11v3M6 12.5h3M16 11.6h.01M18 13.6h.01" />
        </svg>
      );
    case "trophy":
      return (
        <svg {...common}>
          <path d="M8 4h8v5.5a4 4 0 0 1-8 0V4Z" />
          <path d="M8 5.5H5.2A1.2 1.2 0 0 0 4 6.7c0 2.4 1.8 4.3 4.2 4.3M16 5.5h2.8A1.2 1.2 0 0 1 20 6.7c0 2.4-1.8 4.3-4.2 4.3" />
          <path d="M12 13.5v3M8.5 20h7M9.5 16.5h5l.6 3.5h-6.2l.6-3.5Z" />
        </svg>
      );
    case "bomb":
      return (
        <svg {...common}>
          <circle cx="10.5" cy="14" r="6.5" />
          <path d="M15.2 9.2 18 6.4M17 2.8v2.4M21.2 7h-2.4M19.5 4.5l-1.8 1.8" />
        </svg>
      );
    case "grid":
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" />
        </svg>
      );
    case "help":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.6 9.2a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2-2.4 3.7" />
          <path d="M12 17.2h.01" />
        </svg>
      );
    case "brush":
      return (
        <svg {...common}>
          <path d="M9.5 14.5 5 19" />
          <path d="M14.8 4.6a2.7 2.7 0 0 1 3.8 0l.8.8a2.7 2.7 0 0 1 0 3.8l-7.9 7.9a3 3 0 0 1-1.6.8l-3 .6.6-3a3 3 0 0 1 .8-1.6l8.5-8.5Z" />
          <path d="M13 6.5 17.5 11" />
        </svg>
      );
    case "shuffle":
      return (
        <svg {...common}>
          <path d="M3 7h3.2c1.2 0 2.3.6 3 1.6l5.6 7.8c.7 1 1.8 1.6 3 1.6H21" />
          <path d="M3 17h3.2c1.2 0 2.3-.6 3-1.6l.7-1M14 8.4l.8-1c.7-1 1.8-1.6 3-1.6H21" />
          <path d="m18 3 3 3-3 3M18 15l3 3-3 3" />
        </svg>
      );
    // 关系模式：兄弟（握手）
    case "handshake":
      return (
        <svg {...common}>
          <path d="m11 17 2 2a1 1 0 1 0 3-3" />
          <path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.9-3.9a2 2 0 0 1 0-2.8l.5-.5" />
          <path d="m7.5 7.5 3.1 3.1a2 2 0 0 0 2.8 0l.5-.5" />
          <path d="M2 12.5 5.5 9a2 2 0 0 1 2.8 0l3.1 3.1" />
        </svg>
      );
    // 关系模式：家人（房子）
    case "house":
      return (
        <svg {...common}>
          <path d="M3.5 10.6 12 3.4l8.5 7.2" />
          <path d="M5.6 9.4V20h12.8V9.4" />
          <path d="M9.6 20v-5.4h4.8V20" />
        </svg>
      );
    // 关系模式：情侣（两颗心，一颗大的心 + 一颗小的实心）
    case "bondHeart":
      return (
        <svg {...common}>
          <path
            d="M19.8 4.9a5 5 0 0 0-7.1 0L12 5.6l-.7-.7a5 5 0 0 0-7.1 7.1l.7.7 7.1 7 7.1-7 .7-.7a5 5 0 0 0 0-7.1Z"
            transform="translate(10.9 13.1) scale(0.82) translate(-12 -12)"
          />
          <path
            d="M18.6 4.1a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z"
            fill="currentColor"
            stroke="none"
            transform="translate(.7 .1) scale(.92)"
          />
        </svg>
      );
    // 关系模式：兄弟（碰杯，两杯相碰 + 上方的小火光）
    case "bondCheers":
      return (
        <svg {...common}>
          <path d="M2.8 6.4h6.4l-3.2 5.6L2.8 6.4Z" />
          <path d="M6 12v5.6M3.6 17.8h4.8" />
          <path d="M14.8 6.4h6.4l-3.2 5.6-3.2-5.6Z" />
          <path d="M18 12v5.6M15.6 17.8h4.8" />
          <path d="M12 3.4v2M9.6 4.6l1 1.7M14.4 4.6l-1 1.7" />
        </svg>
      );
    // 关系模式：闺蜜（一大一小两颗星，代表两个人一起发光）
    case "bondStars":
      return (
        <svg {...common}>
          <path d="M9.6 6.8c.2 2.7.9 4.4 1.6 5.1.7.7 2.4 1.4 5.1 1.6-2.7.2-4.4.9-5.1 1.6-.7.7-1.4 2.4-1.6 5.1-.2-2.7-.9-4.4-1.6-5.1-.7-.7-2.4-1.4-5.1-1.6 2.7-.2 4.4-.9 5.1-1.6.7-.7 1.4-2.4 1.6-5.1Z" />
          <path d="M17.4 4.6c.1 1.6.5 2.6 1 3.1.5.5 1.5.9 3.1 1-1.6.1-2.6.5-3.1 1-.5.5-.9 1.5-1 3.1-.1-1.6-.5-2.6-1-3.1-.5-.5-1.5-.9-3.1-1 1.6-.1 2.6-.5 3.1-1 .5-.5.9-1.5 1-3.1Z" />
          <path d="M17.6 15.4c.1 1.1.3 1.8.6 2.1.3.3 1 .5 2.1.6-1.1.1-1.8.3-2.1.6-.3.3-.5 1-.6 2.1-.1-1.1-.3-1.8-.6-2.1-.3-.3-1-.5-2.1-.6 1.1-.1 1.8-.3 2.1-.6.3-.3.5-1 .6-2.1Z" />
        </svg>
      );
    // 关系模式：家人（房子 + 门里的一颗心）
    case "bondHome":
      return (
        <svg {...common}>
          <path d="M3.6 10.6 12 3.4l8.4 7.2" />
          <path d="M5.8 9.3V20.4h12.4V9.3" />
          <path d="M12 17.6c-2-1.4-2.9-3-1.7-4.1.7-.7 1.7-.2 1.7.5 0-.7 1-1.2 1.7-.5 1.2 1.1.3 2.7-1.7 4.1Z" />
        </svg>
      );
    // 自建关系图标库（22 个候选，见 shared/relationships.ts 的 RELATIONSHIP_ICON_OPTIONS）
    case "crown":
      return (
        <svg {...common}>
          <path d="m3.8 8.8 4.4 2.6L12 4.9l3.8 6.5 4.4-2.6-1.7 9.9H5.5L3.8 8.8Z" />
          <path d="M6 20.6h12" />
        </svg>
      );
    case "paw":
      return (
        <svg {...common}>
          <path d="M12 12.1c2.9 0 4.7 2 4.7 3.9 0 1.6-1.3 2.7-2.7 2.5-1-.2-1.5-.5-2-.5s-1 .3-2 .5c-1.4.2-2.7-.9-2.7-2.5 0-1.9 1.8-3.9 4.7-3.9Z" />
          <circle cx="6.7" cy="9.6" r="1.7" />
          <circle cx="10.4" cy="7.3" r="1.6" />
          <circle cx="13.6" cy="7.3" r="1.6" />
          <circle cx="17.3" cy="9.6" r="1.7" />
        </svg>
      );
    case "flower":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="2.1" />
          <path d="M12 9.9c0-2.6-1.1-4.9-3.4-5.7-1.7-.6-3.1.8-2.5 2.5.8 2.3 3.1 3.4 5.9 3.2Z" />
          <path d="M14.1 12c2.6 0 4.9-1.1 5.7-3.4.6-1.7-.8-3.1-2.5-2.5-2.3.8-3.4 3.1-3.2 5.9Z" />
          <path d="M12 14.1c0 2.6 1.1 4.9 3.4 5.7 1.7.6 3.1-.8 2.5-2.5-.8-2.3-3.1-3.4-5.9-3.2Z" />
          <path d="M9.9 12c-2.6 0-4.9 1.1-5.7 3.4-.6 1.7.8 3.1 2.5 2.5 2.3-.8 3.4-3.1 3.2-5.9Z" />
        </svg>
      );
    case "leaf":
      return (
        <svg {...common}>
          <path d="M20.3 3.7C10.8 3.7 4 8.3 4 15.4c0 2.3 1.2 4.1 3.3 4.3 7.4.6 13-6.2 13-16Z" />
          <path d="M7.2 19c2.7-4 6.2-7.2 10.4-9.4" />
        </svg>
      );
    case "coffee":
      return (
        <svg {...common}>
          <path d="M4.6 8h11.2v6.4a4.2 4.2 0 0 1-4.2 4.2H8.8a4.2 4.2 0 0 1-4.2-4.2V8Z" />
          <path d="M15.8 9.6h1.7a2.5 2.5 0 0 1 0 5h-1.7" />
          <path d="M8.2 3.3c-.9 1.1.9 1.7 0 2.9M11.6 3.1c-.9 1.1.9 1.7 0 2.9" />
          <path d="M4.2 21h13" />
        </svg>
      );
    case "luggage":
      return (
        <svg {...common}>
          <rect x="4.2" y="7.2" width="15.6" height="11.6" rx="3" />
          <path d="M9 7.2V5.6a2.2 2.2 0 0 1 2.2-2.2h1.6A2.2 2.2 0 0 1 15 5.6v1.6" />
          <path d="M9.2 11.4h5.6M9.2 14.6h3.4" />
          <path d="M7.6 18.8v1.6M16.4 18.8v1.6" opacity=".6" />
        </svg>
      );
    case "mountain":
      return (
        <svg {...common}>
          <path d="M2.8 19.6 9.4 6.6l3.8 7.1 2.2-3.6 5 9.5H2.8Z" />
          <path d="m7 11.3 2.4 3.4 2.3-1.7" />
        </svg>
      );
    case "book":
      return (
        <svg {...common}>
          <path d="M12 7.2c-1.2-1.3-2.9-2-5-2H3.4v15.1H7c2.1 0 3.8.7 5 2 1.2-1.3 2.9-2 5-2h3.6V5.2H17c-2.1 0-3.8.7-5 2Z" />
          <path d="M12 7.2v15.1" />
        </svg>
      );
    case "rocket":
      return (
        <svg {...common}>
          <path d="M12 2.8c2.7 1.7 4.1 4.4 4.1 7.5 0 2-.6 3.9-1.7 5.4l-2.4 2.5-2.4-2.5a9.5 9.5 0 0 1-1.7-5.4c0-3.1 1.4-5.8 4.1-7.5Z" />
          <circle cx="12" cy="9.3" r="1.7" />
          <path d="M8.3 13.2 5.9 15.7l.5 3.1 2.6-1.7M15.7 13.2l2.4 2.5-.5 3.1-2.6-1.7M12 18.4v2.8" />
        </svg>
      );
    case "fire":
      return (
        <svg {...common}>
          <path d="M12 21.4c-3.4 0-6-2.5-6-5.7 0-2.4 1.3-4.4 2.8-6.1.6-.7 1.1-1.4 1.4-2.2.2-.6.9-.9 1.4-.6.9.5 1.4 1.6 1.4 2.7 0 .9-.3 1.7-.8 2.5 1.2-.4 2.3-1.3 2.8-2.5.3-.7 1.2-.8 1.6-.2.9 1.4 1.4 3 1.4 4.6 0 3.6-2.6 6.5-6 7.5Z" />
        </svg>
      );
    case "dice":
      return (
        <svg {...common}>
          <rect x="3.4" y="3.4" width="17.2" height="17.2" rx="4.4" />
          <circle cx="8.2" cy="8.2" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="15.8" cy="8.2" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="8.2" cy="15.8" r="1.15" fill="currentColor" stroke="none" />
          <circle cx="15.8" cy="15.8" r="1.15" fill="currentColor" stroke="none" />
        </svg>
      );
    case "wave":
      return (
        <svg {...common}>
          <path d="M18.4 11.2V6.4a1.8 1.8 0 0 0-3.6 0v4.4M14.8 10.6V4.6a1.8 1.8 0 0 0-3.6 0v6M11.2 10.6V5.9a1.8 1.8 0 0 0-3.6 0v6.1M7.6 12V8.9a1.8 1.8 0 0 0-3.6 0v6.4a6 6 0 0 0 6 6h1.7a5.6 5.6 0 0 0 5.6-5.6v-3.2a1.8 1.8 0 0 0-3.6 0v1.5" />
          <path d="M3.2 4.9 1.5 3.2M1.4 9.4H.2M3.4 13.6l-1.6 1.7" opacity=".55" />
        </svg>
      );
    case "chart":
      return (
        <svg {...common}>
          <path d="M4 20h16" />
          <path d="M7.5 20V13M12 20V7M16.5 20v-5" />
        </svg>
      );
    case "quiz":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.6 9.3a2.6 2.6 0 1 1 3.5 2.4c-.7.3-1 .9-1 1.6v.5" />
          <path d="M12.1 17.1h.01" />
        </svg>
      );
    case "poster":
      return (
        <svg {...common}>
          <rect x="4" y="3" width="16" height="18" rx="3" />
          <path d="M12 16.2s-3.1-1.9-3.1-4a1.85 1.85 0 0 1 3.1-1.3 1.85 1.85 0 0 1 3.1 1.3c0 2.1-3.1 4-3.1 4Z" />
        </svg>
      );
    case "paste":
      return (
        <svg {...common}>
          <rect x="5.5" y="4.5" width="13" height="16" rx="2.5" />
          <path d="M9 4.5V3.6c0-.6.5-1.1 1.1-1.1h3.8c.6 0 1.1.5 1.1 1.1v.9" />
          <path d="M9 11.5h6M9 15h4.5" />
        </svg>
      );
    case "volumeOff":
      return (
        <svg {...common}>
          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
          <path d="m22 9-6 6M16 9l6 6" />
        </svg>
      );
    default:
      return null;
  }
}
