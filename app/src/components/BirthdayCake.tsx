import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  BIRTHDAY_CAKE_CANDLES,
  BIRTHDAY_CAKE_DURATION_MS,
  BIRTHDAY_CAKE_EXIT_MS,
  BIRTHDAY_CAKE_REDUCED_MS,
  BIRTHDAY_CAKE_TEXT,
} from "../birthdayCakeSpec.ts";
import { playBirthdayFireworks } from "../birthdayFireworks.ts";
import { prefersReducedMotion } from "../motion.ts";
import { playEffectSound } from "../effectSounds";

/**
 * 聊天框生日特效：「氧惢生日快乐」（带「小」的完整写法也认）。
 *
 * 发送这条原话后，聊天面板上盖一层不接收点击的浮层，演一场约 7.8 秒的生日会：
 * 1. 夜空压暗，四周升起礼花，炸成彩色火星与金色余烬；
 * 2. 大大的两层生日蛋糕弹上桌，奶油、糖珠、草莓，五根蜡烛依次点亮；
 * 3. 正中间逐字跳出口令（按用户实际发的写法），最后整层淡出。
 *
 * 契约（触发词 / 时长 / 配色）在 app/src/birthdayCakeSpec.ts；
 * 画布粒子在 app/src/birthdayFireworks.ts；样式在 app/src/birthdayCake.css。
 * 和烟花彩蛋一样只在本机播放，不改消息内容、不写数据库、不广播给对方。
 */

type BirthdayCakeProps = {
  /** 每发送一次命中口令的消息加 1；0 表示从未触发。 */
  run: number;
  /** 要展示的口令，默认带「小」的完整写法；「氧惢生日快乐」也能触发并显示对应写法。 */
  phrase?: string;
};

export function BirthdayCake({ run, phrase = BIRTHDAY_CAKE_TEXT }: BirthdayCakeProps) {
  const [activeRun, setActiveRun] = useState(0);
  const [leaving, setLeaving] = useState(false);
  /** 生日会风格：starry（星空童话，默认）/ party（暖光派对）/ elegant（极简优雅）。
   *  由 localStorage 决定，方便对比选型；最终选定后把默认值写死即可。 */
  const [style] = useState<string>(() => {
    try {
      const stored = window.localStorage.getItem("paopao-birthday-style");
      if (stored === "party" || stored === "elegant" || stored === "starry") {
        return stored;
      }
    } catch {
      /* 隐私模式读不到，用默认 */
    }
    return "starry";
  });

  useEffect(() => {
    // 切会话 / 关闭时 ChatView 会把 run 归零：立刻收掉浮层并停掉动画，
    // 不能等演出计时器自然结束（否则会在别的聊天里继续播）。
    if (run <= 0) {
      setActiveRun(0);
      setLeaving(false);
      delete document.documentElement.dataset.birthdayFx;
      return;
    }
    const total = prefersReducedMotion()
      ? BIRTHDAY_CAKE_REDUCED_MS
      : BIRTHDAY_CAKE_DURATION_MS;
    setActiveRun(run);
    setLeaving(false);
    // 生日号角：C-E-G-C 柔和琶音 + 轻长音垫底（减少动效的静态构图同样会响）。
    playEffectSound("birthday");
    // AI 宠物是 fixed z-index 50 的独立悬浮层，盖不到；演出期间让它先让位。
    document.documentElement.dataset.birthdayFx = "true";
    const exitAt = Math.max(0, total - BIRTHDAY_CAKE_EXIT_MS);
    const exitTimer = window.setTimeout(() => setLeaving(true), exitAt);
    const clearTimer = window.setTimeout(() => setActiveRun(0), total);
    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(clearTimer);
      delete document.documentElement.dataset.birthdayFx;
    };
  }, [run]);

  if (!activeRun) return null;
  return (
    <BirthdayScene
      key={activeRun}
      run={activeRun}
      phrase={phrase || BIRTHDAY_CAKE_TEXT}
      leaving={leaving}
      style={style}
    />
  );
}

/** 蜡烛从左到右排开，位置写进 SVG 的 translate，别让 CSS 动画覆盖掉。 */
const CANDLE_OFFSETS = Array.from(
  { length: BIRTHDAY_CAKE_CANDLES },
  (_, index) => (index - (BIRTHDAY_CAKE_CANDLES - 1) / 2) * 26,
);

/** 蛋糕四周的闪光点（SVG 内坐标），位置故意错开，不排成一条线。 */
const SPARKLES = [
  { x: 44, y: 118, size: 7, delay: 0.9 },
  { x: 320, y: 96, size: 5.5, delay: 1.4 },
  { x: 60, y: 40, size: 5, delay: 2.2 },
  { x: 312, y: 168, size: 6.5, delay: 1.8 },
  { x: 96, y: 258, size: 4.5, delay: 2.6 },
  { x: 268, y: 268, size: 5, delay: 1.2 },
];

function BirthdayScene({
  run,
  phrase,
  leaving,
  style,
}: {
  run: number;
  phrase: string;
  leaving: boolean;
  style: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = prefersReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    return playBirthdayFireworks(canvas, {
      durationMs: BIRTHDAY_CAKE_DURATION_MS,
    });
  }, [reduced]);

  const characters = Array.from(phrase);
  // Safari / WebKit 不会把容器的 background-clip:text 裁到子 span 的文字上，
  // 整行渐变会直接不画；改成每个字各自带一段连续渐变，跨浏览器都能显示。
  const characterCount = Math.max(1, characters.length);

  return (
    <div
      className={`birthday-fx${leaving ? " is-leaving" : ""}${
        reduced ? " is-reduced" : ""
      }`}
      data-testid="birthday-cake"
      data-run={run}
      data-style={style}
      data-reduced={reduced ? "true" : "false"}
      aria-hidden="true"
    >
      <div className="birthday-fx-sky" />
      {/* 背景光束：从蛋糕背后向上散开的光，星空童话与优雅款用（CSS 按风格显隐）。 */}
      <div className="bd-rays" aria-hidden="true" />
      {/* 暖光派对：顶部彩旗串 + 一串小灯。 */}
      {style === "party" && !reduced && (
        <div className="bd-bunting" aria-hidden="true">
          {Array.from({ length: 11 }, (_, index) => (
            <i key={index} style={{ "--i": index } as CSSProperties} />
          ))}
        </div>
      )}
      {!reduced && <canvas ref={canvasRef} className="birthday-fx-canvas" />}
      {/* 氛围星光：绕蛋糕缓缓上升的金粉，静态降级时隐身。 */}
      {!reduced && (
        <div className="bd-dust" aria-hidden="true">
          {Array.from({ length: 14 }, (_, index) => (
            <i
              key={index}
              style={
                {
                  "--dx": `${8 + ((index * 37) % 84)}%`,
                  "--dd": `${(index % 7) * 0.8}s`,
                  "--dt": `${6 + (index % 5) * 1.3}s`,
                  "--ds": `${3 + (index % 3)}px`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}
      <div className="birthday-fx-halo" />
      <div className="birthday-fx-scene">
        <p className="birthday-fx-title">
          {characters.map((character, index) => (
            <span
              key={index}
              style={
                {
                  "--i": index,
                  "--n": characterCount,
                  "--bd-pos": `${(index / Math.max(1, characterCount - 1)) * 100}%`,
                } as CSSProperties
              }
              className="birthday-fx-char"
            >
              {character}
            </span>
          ))}
        </p>
        <svg
          className="birthday-fx-cake"
          viewBox="36 32 288 268"
          role="presentation"
          focusable="false"
        >
          <defs>
            <linearGradient id="bd-body" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffe4b8" />
              <stop offset="48%" stopColor="#f4c384" />
              <stop offset="100%" stopColor="#d1924f" />
            </linearGradient>
            <linearGradient id="bd-body-top" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fff1cf" />
              <stop offset="55%" stopColor="#f8d29a" />
              <stop offset="100%" stopColor="#e2a967" />
            </linearGradient>
            {/* 左右两侧的明暗：把平涂的蛋糕坯压出圆柱的体积感。 */}
            <linearGradient id="bd-sheen" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#6d3f18" stopOpacity="0.26" />
              <stop offset="14%" stopColor="#ffffff" stopOpacity="0.18" />
              <stop offset="38%" stopColor="#ffffff" stopOpacity="0.05" />
              <stop offset="72%" stopColor="#6d3f18" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#6d3f18" stopOpacity="0.28" />
            </linearGradient>
            <linearGradient id="bd-cream" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fffef9" />
              <stop offset="62%" stopColor="#fff3dd" />
              <stop offset="100%" stopColor="#ffdfb4" />
            </linearGradient>
            <linearGradient id="bd-plate" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="52%" stopColor="#e6ecf8" />
              <stop offset="100%" stopColor="#b9c5da" />
            </linearGradient>
            <linearGradient id="bd-gold" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fff3bf" />
              <stop offset="55%" stopColor="#ffd166" />
              <stop offset="100%" stopColor="#e0a32e" />
            </linearGradient>
            <linearGradient id="bd-cherry" x1="0.2" y1="0" x2="0.8" y2="1">
              <stop offset="0%" stopColor="#ff8fa0" />
              <stop offset="48%" stopColor="#f03e5e" />
              <stop offset="100%" stopColor="#b8173a" />
            </linearGradient>
            {/* 左上柔白高光：蛋糕坯「受光」的小物件感。 */}
            <linearGradient id="bd-highlight" x1="0" y1="0" x2="0.62" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.5" />
              <stop offset="34%" stopColor="#ffffff" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            {/* 底部内侧暗边：给糕体一点内阴影深度。 */}
            <linearGradient id="bd-inner-shade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6d3f18" stopOpacity="0" />
              <stop offset="72%" stopColor="#6d3f18" stopOpacity="0" />
              <stop offset="100%" stopColor="#6d3f18" stopOpacity="0.2" />
            </linearGradient>
            {/* 火苗：径向暖光（橙黄 → 透明），不是实色三角。 */}
            <radialGradient id="bd-flame-radial" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0%" stopColor="#fff8d2" />
              <stop offset="30%" stopColor="#ffd166" />
              <stop offset="62%" stopColor="#ff8a3d" stopOpacity="0.82" />
              <stop offset="100%" stopColor="#ff7a35" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="bd-flame-glow" cx="0.5" cy="0.55" r="0.5">
              <stop offset="0%" stopColor="rgba(255, 214, 130, 0.9)" />
              <stop offset="55%" stopColor="rgba(255, 168, 82, 0.28)" />
              <stop offset="100%" stopColor="rgba(255, 150, 60, 0)" />
            </radialGradient>
            <radialGradient id="bd-halo" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0%" stopColor="rgba(255, 205, 135, 0.55)" />
              <stop offset="52%" stopColor="rgba(255, 170, 100, 0.18)" />
              <stop offset="100%" stopColor="rgba(255, 150, 70, 0)" />
            </radialGradient>
            <radialGradient id="bd-shadow" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0%" stopColor="rgba(20, 12, 30, 0.42)" />
              <stop offset="100%" stopColor="rgba(20, 12, 30, 0)" />
            </radialGradient>
            <pattern
              id="bd-stripe"
              width="11"
              height="13"
              patternUnits="userSpaceOnUse"
            >
              <rect width="11" height="13" fill="#ff9db2" />
              <rect y="6.5" width="11" height="6.5" fill="#fff6f8" />
            </pattern>
            {/* 糖针：四个小斜面 + 圆头，放大看是一颗颗糖不是噪点。 */}
            <g id="bd-sprinkle">
              <rect x="-3.4" y="-1.1" width="6.8" height="2.2" rx="1.1" />
            </g>
            {/* 四角星：蛋糕四周一闪一闪的小亮点。 */}
            <path
              id="bd-spark"
              d="M0 -7 L1.7 -1.7 L7 0 L1.7 1.7 L0 7 L-1.7 1.7 L-7 0 L-1.7 -1.7 Z"
            />
          </defs>

          {/* 地面阴影 + 托盘：先把蛋糕稳稳放在桌上。 */}
          <ellipse cx="180" cy="284" rx="126" ry="12" fill="url(#bd-shadow)" />
          <ellipse cx="180" cy="276" rx="138" ry="19" fill="url(#bd-plate)" />
          <ellipse
            cx="180"
            cy="273"
            rx="118"
            ry="13"
            fill="#ffffff"
            opacity="0.55"
          />

          {/* 下层：蛋糕坯 + 奶油 + 糖针 + 金珠 + 两颗草莓。 */}
          <g className="bd-tier bd-tier-base">
            <rect x="58" y="196" width="244" height="74" rx="14" fill="url(#bd-body)" />
            <g className="bd-sprinkles" fill="#ffffff" opacity="0.92">
              <use href="#bd-sprinkle" x="82" y="242" fill="#7ee3d5" transform="rotate(24 82 242)" />
              <use href="#bd-sprinkle" x="116" y="252" fill="#c9a7ff" transform="rotate(-18 116 252)" />
              <use href="#bd-sprinkle" x="150" y="238" fill="#ff9db2" transform="rotate(42 150 238)" />
              <use href="#bd-sprinkle" x="184" y="254" fill="#ffd166" transform="rotate(-34 184 254)" />
              <use href="#bd-sprinkle" x="218" y="240" fill="#7ee3d5" transform="rotate(12 218 240)" />
              <use href="#bd-sprinkle" x="252" y="252" fill="#c9a7ff" transform="rotate(-52 252 252)" />
              <use href="#bd-sprinkle" x="282" y="238" fill="#ff9db2" transform="rotate(30 282 238)" />
              <use href="#bd-sprinkle" x="98" y="222" fill="#ffd166" transform="rotate(-8 98 222)" />
              <use href="#bd-sprinkle" x="236" y="224" fill="#ff9db2" transform="rotate(66 236 224)" />
            </g>
            <g fill="url(#bd-gold)">
              <circle cx="76" cy="264" r="3" />
              <circle cx="98" cy="266" r="3" />
              <circle cx="120" cy="267" r="3" />
              <circle cx="240" cy="267" r="3" />
              <circle cx="262" cy="266" r="3" />
              <circle cx="284" cy="264" r="3" />
            </g>
            <rect x="58" y="196" width="244" height="74" rx="14" fill="url(#bd-sheen)" />
            <rect x="58" y="196" width="244" height="74" rx="14" fill="url(#bd-highlight)" />
            <rect x="61" y="199" width="238" height="68" rx="12" fill="url(#bd-inner-shade)" />
            {/* 奶油裱花下面的一层薄影：不然一圈白奶油像贴纸。 */}
            <g fill="#8a5a2b" opacity="0.16" transform="translate(0 3)">
              <rect x="58" y="196" width="244" height="26" rx="13" />
              <ellipse cx="76" cy="219" rx="8.2" ry="10.4" />
              <ellipse cx="100" cy="222" rx="6.6" ry="8.6" />
              <ellipse cx="124" cy="219" rx="9" ry="11.2" />
              <ellipse cx="150" cy="223" rx="6" ry="8" />
              <ellipse cx="176" cy="219" rx="8.6" ry="10.8" />
              <ellipse cx="202" cy="222" rx="6" ry="8" />
              <ellipse cx="228" cy="219" rx="8.2" ry="10.4" />
              <ellipse cx="252" cy="222" rx="6.6" ry="8.6" />
              <ellipse cx="282" cy="219" rx="8.6" ry="10.8" />
            </g>
            <rect x="58" y="196" width="244" height="26" rx="13" fill="url(#bd-cream)" />
            <g fill="url(#bd-cream)">
              <ellipse cx="76" cy="219" rx="8.2" ry="10.4" />
              <ellipse cx="100" cy="222" rx="6.6" ry="8.6" />
              <ellipse cx="124" cy="219" rx="9" ry="11.2" />
              <ellipse cx="150" cy="223" rx="6" ry="8" />
              <ellipse cx="176" cy="219" rx="8.6" ry="10.8" />
              <ellipse cx="202" cy="222" rx="6" ry="8" />
              <ellipse cx="228" cy="219" rx="8.2" ry="10.4" />
              <ellipse cx="252" cy="222" rx="6.6" ry="8.6" />
              <ellipse cx="282" cy="219" rx="8.6" ry="10.8" />
            </g>
            <text
              x="180"
              y="253"
              textAnchor="middle"
              fontSize="11"
              fontWeight="700"
              letterSpacing="2.4"
              fill="#fffaf0"
              stroke="#d9a45c"
              strokeWidth="0.35"
              opacity="0.94"
            >
              HAPPY BIRTHDAY
            </text>
            <g>
              <circle cx="84" cy="191" r="11" fill="url(#bd-cherry)" />
              <circle cx="80" cy="187" r="3.2" fill="#ffd9df" opacity="0.75" />
              <path
                d="M84 180 C86 171 94 168 100 170 C95 176 91 179 88 183 Z"
                fill="#3fae6a"
              />
              <circle cx="277" cy="191" r="11" fill="url(#bd-cherry)" />
              <circle cx="273" cy="187" r="3.2" fill="#ffd9df" opacity="0.75" />
              <path
                d="M277 180 C275 171 267 168 261 170 C266 176 270 179 273 183 Z"
                fill="#3fae6a"
              />
            </g>
          </g>

          {/* 上层：小一号的蛋糕坯 + 奶油花边 + 糖针。 */}
          <g className="bd-tier bd-tier-top">
            <rect x="108" y="126" width="144" height="78" rx="12" fill="url(#bd-body-top)" />
            <g className="bd-sprinkles" opacity="0.92">
              <use href="#bd-sprinkle" x="130" y="172" fill="#7ee3d5" transform="rotate(28 130 172)" />
              <use href="#bd-sprinkle" x="158" y="182" fill="#c9a7ff" transform="rotate(-22 158 182)" />
              <use href="#bd-sprinkle" x="186" y="170" fill="#ff9db2" transform="rotate(48 186 170)" />
              <use href="#bd-sprinkle" x="214" y="180" fill="#ffd166" transform="rotate(-36 214 180)" />
              <use href="#bd-sprinkle" x="126" y="150" fill="#ffd166" transform="rotate(16 126 150)" />
              <use href="#bd-sprinkle" x="236" y="152" fill="#7ee3d5" transform="rotate(-58 236 152)" />
            </g>
            <rect x="108" y="126" width="144" height="78" rx="12" fill="url(#bd-sheen)" />
            <rect x="108" y="126" width="144" height="78" rx="12" fill="url(#bd-highlight)" />
            <rect x="111" y="129" width="138" height="72" rx="11" fill="url(#bd-inner-shade)" />
            <g fill="#8a5a2b" opacity="0.14" transform="translate(0 3)">
              <rect x="108" y="126" width="144" height="22" rx="11" />
              <ellipse cx="122" cy="146" rx="7" ry="8.8" />
              <ellipse cx="142" cy="149" rx="5.6" ry="7.2" />
              <ellipse cx="162" cy="146" rx="7.6" ry="9.4" />
              <ellipse cx="182" cy="149" rx="5.6" ry="7.2" />
              <ellipse cx="202" cy="146" rx="7" ry="8.8" />
              <ellipse cx="222" cy="149" rx="5.6" ry="7.2" />
              <ellipse cx="240" cy="146" rx="7" ry="8.8" />
            </g>
            <rect x="108" y="126" width="144" height="22" rx="11" fill="url(#bd-cream)" />
            <g fill="url(#bd-cream)">
              <ellipse cx="122" cy="146" rx="7" ry="8.8" />
              <ellipse cx="142" cy="149" rx="5.6" ry="7.2" />
              <ellipse cx="162" cy="146" rx="7.6" ry="9.4" />
              <ellipse cx="182" cy="149" rx="5.6" ry="7.2" />
              <ellipse cx="202" cy="146" rx="7" ry="8.8" />
              <ellipse cx="222" cy="149" rx="5.6" ry="7.2" />
              <ellipse cx="240" cy="146" rx="7" ry="8.8" />
            </g>
          </g>

          {/* 五根条纹蜡烛 + 火苗；依次点亮，火苗是径向暖光、轻轻呼吸。 */}
          <g className="bd-candles">
            {CANDLE_OFFSETS.map((offset, index) => (
              <g key={offset} transform={`translate(${180 + offset} 126)`}>
                <g
                  className="bd-candle"
                  style={{ "--i": index } as CSSProperties}
                >
                  <ellipse
                    className="bd-flame-glow"
                    cx="0"
                    cy="-52"
                    rx="18"
                    ry="21"
                    fill="url(#bd-flame-glow)"
                  />
                  <ellipse
                    className="bd-flame"
                    cx="0"
                    cy="-56"
                    rx="6.2"
                    ry="12.5"
                    fill="url(#bd-flame-radial)"
                  />
                  <rect
                    x="-5.5"
                    y="-46"
                    width="11"
                    height="46"
                    rx="4.5"
                    fill="url(#bd-stripe)"
                  />
                  <rect x="-0.9" y="-51" width="1.8" height="6" rx="0.9" fill="#7a5233" />
                  <rect
                    x="-5.5"
                    y="-1"
                    width="11"
                    height="4"
                    rx="2"
                    fill="#e2436a"
                    opacity="0.5"
                  />
                </g>
              </g>
            ))}
          </g>

          {/* 蛋糕四周的闪光。 */}
          <g fill="#ffe6a8">
            {SPARKLES.map((sparkle) => (
              <g
                key={`${sparkle.x}-${sparkle.y}`}
                transform={`translate(${sparkle.x} ${sparkle.y}) scale(${
                  sparkle.size / 7
                })`}
              >
                <use
                  className="bd-spark"
                  href="#bd-spark"
                  style={{ "--delay": `${sparkle.delay}s` } as CSSProperties}
                />
              </g>
            ))}
          </g>
        </svg>
      </div>
    </div>
  );
}
