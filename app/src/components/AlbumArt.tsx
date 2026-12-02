import { useId, useState } from "react";
import type { CSSProperties } from "react";

/**
 * 每首歌的「专辑封面」。
 *
 * 真封面（唱片公司/设计师作品）有版权，也不能盗链平台 CDN 的图，所以这里按歌名
 * hash 程序化生成一张专属封面：配色 + 几何图案 + 首字，不请求任何第三方图片。
 * 以后拿到 B2B 授权或自有曲库的封面时，再给曲库加 cover_url 走 <img>，组件留了位置。
 */

type AlbumSong = {
  coverSeed: string;
  title: string;
  album?: string;
  artist?: string;
  /** 授权后由版权方提供 / 自托管的正版封面；加载失败自动回落程序化封面。 */
  coverUrl?: string;
  /** 演示占位：平台公开 CDN 的封面热链（未授权，上线前换成 coverUrl）。 */
  coverImageUrl?: string;
};

const PALETTES: Array<{ from: string; to: string; accent: string }> = [
  { from: "#fb923c", to: "#f43f5e", accent: "#fde68a" },
  { from: "#38bdf8", to: "#6366f1", accent: "#c4b5fd" },
  { from: "#34d399", to: "#0ea5e9", accent: "#bbf7d0" },
  { from: "#f472b6", to: "#a855f7", accent: "#fbcfe8" },
  { from: "#facc15", to: "#f97316", accent: "#fef08a" },
  { from: "#94a3b8", to: "#475569", accent: "#e2e8f0" },
  { from: "#c084fc", to: "#6366f1", accent: "#e9d5ff" },
  { from: "#f87171", to: "#b91c1c", accent: "#fecaca" },
  { from: "#2dd4bf", to: "#0f766e", accent: "#99f6e4" },
  { from: "#a3e635", to: "#16a34a", accent: "#ecfccb" },
  { from: "#fdba74", to: "#db2777", accent: "#fde68a" },
  { from: "#60a5fa", to: "#1d4ed8", accent: "#bfdbfe" },
  { from: "#f9a8d4", to: "#7c3aed", accent: "#fde68a" },
  { from: "#e879f9", to: "#4f46e5", accent: "#f5d0fe" },
  { from: "#fde047", to: "#ea580c", accent: "#fef9c3" },
  { from: "#fca5a5", to: "#7f1d1d", accent: "#fee2e2" },
  { from: "#5eead4", to: "#1e3a8a", accent: "#ccfbf1" },
  { from: "#fcd34d", to: "#92400e", accent: "#fef3c7" },
  { from: "#c4b5fd", to: "#1e1b4b", accent: "#ede9fe" },
  { from: "#fda4af", to: "#881337", accent: "#ffe4e6" },
  { from: "#86efac", to: "#14532d", accent: "#dcfce7" },
  { from: "#93c5fd", to: "#111827", accent: "#dbeafe" },
  { from: "#fed7aa", to: "#9a3412", accent: "#ffedd5" },
  { from: "#e9d5ff", to: "#581c87", accent: "#f3e8ff" },
];

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (const char of seed || "default") {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** 半透明白：同一套图案在不同封面上都够协调。 */
function white(alpha: number): string {
  return `rgba(255, 255, 255, ${alpha})`;
}

function pattern(variant: number, accent: string) {
  switch (variant) {
    case 0:
      // 落日 + 地平线
      return (
        <>
          <circle cx="72" cy="30" r="24" fill={white(0.26)} />
          <circle cx="72" cy="30" r="15" fill={white(0.2)} />
          {[0, 1, 2, 3, 4].map((index) => (
            <rect
              key={index}
              x="0"
              y={60 + index * 7}
              width="100"
              height="1.6"
              fill={white(0.24 - index * 0.03)}
            />
          ))}
        </>
      );
    case 1:
      // 黑胶纹路
      return (
        <>
          <g fill="none" stroke={white(0.28)} strokeWidth="1.2">
            {[13, 23, 33, 43, 53].map((radius) => (
              <circle key={radius} cx="78" cy="78" r={radius} />
            ))}
          </g>
          <circle cx="78" cy="78" r="6" fill={accent} opacity="0.9" />
          <rect x="0" y="0" width="100" height="100" fill="none" stroke={white(0.12)} strokeWidth="2" />
        </>
      );
    case 2:
      // 层叠声波
      return (
        <>
          {[0, 1, 2, 3].map((index) => (
            <path
              key={index}
              d={`M-5 ${56 + index * 10} C 18 ${44 + index * 10} 30 ${
                70 + index * 10
              } 52 ${56 + index * 10} S 84 ${44 + index * 10} 105 ${56 + index * 10}`}
              fill="none"
              stroke={white(0.3 - index * 0.04)}
              strokeWidth="1.7"
            />
          ))}
          <circle cx="24" cy="24" r="11" fill={white(0.22)} />
        </>
      );
    case 3:
      // 半调网点
      return (
        <>
          <g>
            {Array.from({ length: 6 }).flatMap((_, row) =>
              Array.from({ length: 6 }).map((_, col) => (
                <circle
                  key={`${row}-${col}`}
                  cx={13 + col * 14.6}
                  cy={13 + row * 14.6}
                  r={1.3 + ((row * 6 + col) % 3) * 0.9}
                  fill={white(0.18 + ((row + col) % 4) * 0.06)}
                />
              )),
            )}
          </g>
          <rect x="0" y="74" width="100" height="26" fill={accent} opacity="0.16" />
        </>
      );
    case 4:
      // 山峦
      return (
        <>
          <polygon points="0,100 0,64 26,42 50,68 68,52 100,80 100,100" fill={white(0.2)} />
          <polygon points="0,100 0,80 30,62 58,84 78,70 100,88 100,100" fill={white(0.16)} />
          <circle cx="74" cy="24" r="9" fill={white(0.34)} />
        </>
      );
    case 5:
      // 网格 + 斜块
      return (
        <>
          <g stroke={white(0.2)} strokeWidth="0.8">
            {Array.from({ length: 9 }).map((_, index) => (
              <line key={`v${index}`} x1={index * 12.5} y1="0" x2={index * 12.5} y2="100" />
            ))}
            {Array.from({ length: 9 }).map((_, index) => (
              <line key={`h${index}`} x1="0" y1={index * 12.5} x2="100" y2={index * 12.5} />
            ))}
          </g>
          <rect
            x="34"
            y="12"
            width="32"
            height="76"
            rx="4"
            fill={white(0.18)}
            transform="rotate(-14 50 50)"
          />
        </>
      );
    case 6:
      // 拱门 / 隧道
      return (
        <>
          <g fill="none" stroke={white(0.26)} strokeWidth="1.6">
            {[12, 22, 32, 42].map((size) => (
              <rect
                key={size}
                x={50 - size}
                y={72 - size}
                width={size * 2}
                height={size * 2}
                rx={size}
              />
            ))}
          </g>
          <rect x="0" y="72" width="100" height="28" fill={white(0.12)} />
          <circle cx="50" cy="72" r="4" fill={accent} opacity="0.9" />
        </>
      );
    case 7:
      // 光斑
      return (
        <>
          <circle cx="24" cy="26" r="34" fill={white(0.16)} />
          <circle cx="76" cy="28" r="18" fill={accent} opacity="0.45" />
          <circle cx="64" cy="80" r="30" fill={white(0.12)} />
        </>
      );
    case 8:
      // 斜条纹
      return (
        <>
          <g fill={white(0.16)} transform="rotate(-24 50 50)">
            {Array.from({ length: 10 }).map((_, index) => (
              <rect key={index} x={-30 + index * 14} y="-20" width="6" height="150" />
            ))}
          </g>
          <circle cx="22" cy="24" r="8" fill={white(0.38)} />
        </>
      );
    case 10:
      // 棋盘
      return (
        <>
          {Array.from({ length: 5 }).flatMap((_, row) =>
            Array.from({ length: 5 }).map((_, col) => (
              <rect
                key={`${row}-${col}`}
                x={col * 20}
                y={row * 20}
                width="20"
                height="20"
                fill={(row + col) % 2 ? white(0.13) : white(0.03)}
              />
            )),
          )}
          <circle cx="70" cy="30" r="16" fill={accent} opacity="0.42" />
        </>
      );
    case 11:
      // 放射光
      return (
        <>
          {Array.from({ length: 12 }).map((_, index) => {
            const angle = (index / 12) * (Math.PI / 2);
            return (
              <line
                key={index}
                x1="0"
                y1="0"
                x2={Math.cos(angle) * 150}
                y2={Math.sin(angle) * 150}
                stroke={white(0.13)}
                strokeWidth="7"
              />
            );
          })}
          <circle cx="0" cy="0" r="13" fill={white(0.3)} />
        </>
      );
    case 12:
      // 阶梯
      return (
        <>
          {Array.from({ length: 5 }).map((_, index) => {
            const top = 70 - index * 11;
            return (
              <rect
                key={index}
                x={index * 13}
                y={top}
                width="13"
                height={100 - top}
                fill={white(0.07 + index * 0.035)}
              />
            );
          })}
          <rect x="0" y="86" width="100" height="14" fill={white(0.12)} />
        </>
      );
    case 13:
      // 唱片
      return (
        <>
          <circle cx="50" cy="50" r="38" fill={white(0.16)} />
          <circle cx="50" cy="50" r="28" fill="rgba(0, 0, 0, 0.16)" />
          <circle cx="50" cy="50" r="10" fill={accent} opacity="0.88" />
          <circle cx="50" cy="50" r="3.2" fill="rgba(0, 0, 0, 0.45)" />
          {[20, 25, 30, 35].map((radius) => (
            <circle
              key={radius}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke={white(0.12)}
              strokeWidth="0.8"
            />
          ))}
        </>
      );
    default:
      // 行星轨道
      return (
        <>
          <circle cx="52" cy="52" r="12" fill={white(0.38)} />
          <g fill="none" stroke={white(0.3)} strokeWidth="1.2">
            <ellipse cx="52" cy="52" rx="40" ry="14" transform="rotate(-18 52 52)" />
            <ellipse cx="52" cy="52" rx="30" ry="9" transform="rotate(24 52 52)" />
          </g>
          <circle cx="83" cy="33" r="3" fill={accent} />
        </>
      );
  }
}

function coverGlyph(title: string): string {
  const chars = Array.from(title.trim());
  return chars[0] ?? "♪";
}

export function AlbumArt({
  music,
  className = "",
  style,
}: {
  music: AlbumSong;
  className?: string;
  style?: CSSProperties;
}) {
  // SVG 里引用的渐变 id 必须全局唯一，否则列表里多个封面会互相串色。
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [imageFailed, setImageFailed] = useState(false);
  const imageSrc = music.coverUrl || music.coverImageUrl;
  const showImage = Boolean(imageSrc) && !imageFailed;
  const coverKind = music.coverUrl
    ? "licensed"
    : music.coverImageUrl
      ? "platform"
      : "generated";
  const hash = hashSeed(music.coverSeed || music.title);
  const palette = PALETTES[hash % PALETTES.length];
  const variant = (hash >>> 7) % 14;
  const flip = ((hash >>> 3) & 1) === 1;
  const bgId = `album-bg-${uid}`;
  const glowId = `album-glow-${uid}`;

  return (
    <span
      className={`album-art${showImage ? " has-image" : ""}${className ? ` ${className}` : ""}`}
      style={style}
      data-cover-seed={music.coverSeed || music.title}
      data-cover-kind={imageFailed ? "generated" : coverKind}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          className="album-art-img"
          src={imageSrc}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
        />
      ) : (
      <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" focusable="false">
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={palette.from} />
            <stop offset="1" stopColor={palette.to} />
          </linearGradient>
          <radialGradient id={glowId} cx="16%" cy="6%" r="85%">
            <stop offset="0" stopColor="#fff" stopOpacity="0.34" />
            <stop offset="0.55" stopColor="#fff" stopOpacity="0.05" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="100" height="100" fill={`url(#${bgId})`} />
        <g transform={flip ? "translate(100 0) scale(-1 1)" : undefined}>
          {pattern(variant, palette.accent)}
        </g>
        <rect width="100" height="100" fill={`url(#${glowId})`} />
      </svg>
      )}
      <span className="album-art-glyph">{coverGlyph(music.title)}</span>
      <span className="album-art-meta">
        <b>{music.album ?? music.title}</b>
        <small>{music.artist ?? ""}</small>
      </span>
    </span>
  );
}
