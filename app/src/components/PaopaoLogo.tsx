import { useId } from "react";

/**
 * 泡泡 · 应用图标「心泡」的内联 SVG（天蓝圆角方块 + 白色对话气泡 + 玫瑰心）。
 *
 * 为什么内联而不是 <img src="/icons/icon-192.png">：
 * - 登录页首屏的 CSS / JS 都已经内联，再加一张图片请求意味着弱网下先看到
 *   「泡泡」两个字、图标后补，甚至先出现一块透明占位；内联 SVG 和文字同时出现，
 *   首屏不闪、不位移（LOGIN_PERFORMANCE.md 的「登录页不能先裸奔」）。
 * - 矢量在任何倍率下都清晰：登录页头图 62px，2x / 3x 屏也不糊。
 *
 * 设计源与 `build/icon-source.svg` / `app/public/icons/*.png` 是同一份「心泡」：
 * 蓝色渐变（#4F9BF5 → #0A6DE0 → #0A4FB8）+ 白色气泡（带尾巴）+ 玫瑰心
 * （#D97F95 → #BE5873 → #9B3A55）。改图标时三处一起改。
 *
 * 只用在「品牌位」：登录页头图、登录页品牌区。聊天 / 工具栏里不要拿它当功能图标。
 */
export function PaopaoLogo({
  size = 24,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  // 同一页面可能出现两次（品牌区 + 登录卡头图），渐变 / 滤镜 id 必须唯一。
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const bg = `paopao-bg-${uid}`;
  const glow = `paopao-glow-${uid}`;
  const warm = `paopao-warm-${uid}`;
  const whiteFill = `paopao-white-${uid}`;
  const heartFill = `paopao-heart-${uid}`;
  const shadow = `paopao-shadow-${uid}`;
  const gloss = `paopao-gloss-${uid}`;
  const heartSoft = `paopao-heartsoft-${uid}`;
  const bubbleClip = `paopao-bubble-${uid}`;
  const plateClip = `paopao-plate-${uid}`;

  return (
    <svg
      className={className ? `paopao-logo ${className}` : "paopao-logo"}
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={bg} x1="0.55" y1="0" x2="0.42" y2="1">
          <stop offset="0" stopColor="#4F9BF5" />
          <stop offset="0.46" stopColor="#0A6DE0" />
          <stop offset="1" stopColor="#0A4FB8" />
        </linearGradient>
        <radialGradient id={glow} cx="0.5" cy="-0.12" r="0.95">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="0.55" stopColor="#FFFFFF" stopOpacity="0.05" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={warm} cx="0.16" cy="1.12" r="0.8">
          <stop offset="0" stopColor="#FFA9BE" stopOpacity="0.16" />
          <stop offset="1" stopColor="#FFA9BE" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={whiteFill} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#ECF3FF" />
        </linearGradient>
        <linearGradient id={heartFill} x1="0.25" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#D97F95" />
          <stop offset="0.55" stopColor="#BE5873" />
          <stop offset="1" stopColor="#9B3A55" />
        </linearGradient>
        <filter id={shadow} x="-50%" y="-50%" width="200%" height="200%">
          <feDropShadow
            dx="0"
            dy="12"
            stdDeviation="20"
            floodColor="#00205C"
            floodOpacity="0.22"
          />
        </filter>
        <filter id={gloss} x="-70%" y="-70%" width="240%" height="240%">
          <feGaussianBlur stdDeviation="34" />
        </filter>
        <filter id={heartSoft} x="-60%" y="-60%" width="220%" height="220%">
          <feDropShadow
            dx="0"
            dy="8"
            stdDeviation="10"
            floodColor="#6E2B41"
            floodOpacity="0.16"
          />
        </filter>
        <clipPath id={bubbleClip}>
          <path d="M 557 703 L 432 828 L 430 692 A 222 222 0 1 1 557 703 Z" />
        </clipPath>
        {/* 界面里用圆角方块形态（和手机主屏 / 程序坞里的图标同一个形状）。 */}
        <clipPath id={plateClip}>
          <rect width="1024" height="1024" rx="224" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${plateClip})`}>
        <rect width="1024" height="1024" fill={`url(#${bg})`} />
        <rect width="1024" height="1024" fill={`url(#${glow})`} />
        <rect width="1024" height="1024" fill={`url(#${warm})`} />

        <g filter={`url(#${shadow})`}>
          <path
            d="M 557 703 L 432 828 L 430 692 A 222 222 0 1 1 557 703 Z"
            fill={`url(#${whiteFill})`}
          />
        </g>
        <g clipPath={`url(#${bubbleClip})`}>
          <ellipse
            cx="512"
            cy="742"
            rx="200"
            ry="86"
            fill="#7FA8E8"
            opacity="0.16"
            filter={`url(#${gloss})`}
          />
          <ellipse
            cx="452"
            cy="348"
            rx="150"
            ry="84"
            fill="#FFFFFF"
            opacity="0.55"
            filter={`url(#${gloss})`}
          />
        </g>

        <g filter={`url(#${heartSoft})`}>
          <path
            transform="translate(506 480) scale(124)"
            fill={`url(#${heartFill})`}
            d="M 0 -0.32 C -0.30 -0.86 -1.02 -0.84 -1.0 -0.16 C -0.99 0.42 -0.42 0.72 0 1.02 C 0.42 0.72 0.99 0.42 1.0 -0.16 C 1.02 -0.84 0.30 -0.86 0 -0.32 Z"
          />
        </g>
      </g>
    </svg>
  );
}
