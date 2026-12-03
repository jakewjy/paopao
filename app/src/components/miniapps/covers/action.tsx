import type { ReactElement } from "react";
import type { SceneProps } from "./board.tsx";

/**
 * 小程序封面插画：街机 / 动作 / 竞技类。
 * 与 board.tsx 共用画风和坐标系（160 × 100，白色主体 + 主色点缀）。
 */

const ink = "#0b0d12";
const W = "#f7f8fb";

const shadow = (cx = 80, cy = 86, rx = 34) => (
  <ellipse cx={cx} cy={cy} rx={rx} ry={5} fill="rgba(0,0,0,0.3)" />
);

/* ---------------- 贪吃蛇 ---------------- */

export function SnakeScene({ a }: SceneProps): ReactElement {
  const body = [
    [46, 66], [56, 66], [66, 66], [70, 58], [70, 48], [64, 40], [54, 38],
  ];
  return (
    <g>
      {shadow(80, 84, 34)}
      <g>
        {body.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={6.4 - i * 0.25} fill={i === body.length - 1 ? W : a} opacity={i === 0 ? 1 : 0.9} />
        ))}
        <circle cx={44} cy={64} r={1.6} fill={ink} />
        <circle cx={48} cy={64} r={1.6} fill={ink} />
        <path d="M40 68 l-6 2" stroke="#e0364a" strokeWidth={1.6} strokeLinecap="round" />
      </g>
      <g transform="translate(112 66)">
        <circle r={7.5} fill="#e0364a" />
        <path d="M0 -8 q3 -4 5 -5" stroke="#3fa65b" strokeWidth={2} fill="none" strokeLinecap="round" />
      </g>
      <g opacity={0.35} stroke={W} strokeWidth={1}>
        {[0, 1, 2].map((i) => (
          <line key={i} x1={24 + i * 38} y1={20} x2={24 + i * 38} y2={26} />
        ))}
      </g>
    </g>
  );
}

/* ---------------- 俄罗斯方块 ---------------- */

export function TetrisScene({ a, b }: SceneProps): ReactElement {
  const cell = 11;
  const blocks: Array<[number, number, string]> = [
    [2, 7, a], [3, 7, a], [4, 7, a], [5, 7, b],
    [2, 6, W], [3, 6, W], [0, 7, b], [1, 7, b],
    [6, 7, W], [6, 6, a], [5, 6, a], [4, 5, b],
    [6, 3, b], [6, 2, b], [7, 2, b], [5, 2, b],
  ];
  return (
    <g transform="translate(40 12)">
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((r) =>
        [0, 1, 2, 3, 4, 5, 6, 7].map((c) => (
          <rect
            key={`${r}-${c}`}
            x={c * cell}
            y={r * cell * 0.82}
            width={cell - 1.4}
            height={cell * 0.82 - 1.4}
            rx={1.6}
            fill="rgba(255,255,255,0.05)"
          />
        )),
      )}
      {blocks.map(([c, r, color], i) => (
        <rect
          key={i}
          x={c * cell}
          y={r * cell * 0.82}
          width={cell - 1.4}
          height={cell * 0.82 - 1.4}
          rx={1.6}
          fill={color}
          opacity={0.95}
        />
      ))}
      <g stroke="rgba(255,255,255,0.5)" strokeWidth={1.2}>
        <line x1={4 * cell} y1={4 * cell * 0.82} x2={4 * cell} y2={6 * cell * 0.82} />
      </g>
    </g>
  );
}

/* ---------------- 打砖块 ---------------- */

export function BreakoutScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      {[0, 1, 2].map((r) =>
        [0, 1, 2, 3, 4].map((c) => {
          const gone = (r === 0 && c < 2) || (r === 1 && c === 3);
          if (gone) return null;
          return (
            <rect
              key={`${r}-${c}`}
              x={30 + c * 20}
              y={16 + r * 11}
              width={17}
              height={8}
              rx={2}
              fill={r % 2 ? a : W}
              opacity={0.9}
            />
          );
        }),
      )}
      <g>
        <circle cx={92} cy={58} r={4} fill={W} />
        <path d="M84 66 L88 62" stroke={W} strokeWidth={1.4} opacity={0.4} />
        <path d="M78 70 L84 66" stroke={W} strokeWidth={1.2} opacity={0.2} />
      </g>
      <rect x={62} y={78} width={44} height={8} rx={4} fill={b} />
      <g opacity={0.35} stroke={a} strokeWidth={1.4} strokeDasharray="3 3">
        <line x1={92} y1={50} x2={92} y2={56} />
      </g>
    </g>
  );
}

/* ---------------- Flappy Bird ---------------- */

export function FlappyScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g fill="#3fa65b" opacity={0.95}>
        <rect x={118} y={0} width={26} height={32} rx={3} />
        <rect x={112} y={30} width={38} height={8} rx={3} />
        <rect x={118} y={62} width={26} height={38} rx={3} />
        <rect x={112} y={58} width={38} height={8} rx={3} />
      </g>
      <g fill="rgba(255,255,255,0.25)">
        <rect x={124} y={4} width={5} height={24} rx={2.5} />
        <rect x={124} y={66} width={5} height={30} rx={2.5} />
      </g>
      <g transform="translate(64 44)">
        <ellipse rx={13} ry={11} fill={a} />
        <ellipse cx={-3} cy={-2} rx={6} ry={5} fill="rgba(255,255,255,0.35)" />
        <circle cx={6} cy={-3} r={2.8} fill={W} />
        <circle cx={6.8} cy={-3} r={1.4} fill={ink} />
        <path d="M11 2 L22 5 L11 8 Z" fill="#f2a03d" />
        <path d="M-8 0 L-18 -6 L-12 2 Z" fill={a} opacity={0.8} />
      </g>
      <path d="M30 84 C40 78 52 78 62 84" stroke="rgba(255,255,255,0.2)" strokeWidth={2} fill="none" />
      <g opacity={0.5} fill={W}>
        <rect x={26} y={30} width={26} height={3} rx={1.5} />
        <rect x={34} y={38} width={18} height={3} rx={1.5} />
      </g>
    </g>
  );
}

/* ---------------- 打地鼠 ---------------- */

export function WhackScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g transform="translate(80 62)">
        <ellipse rx={34} ry={12} fill="rgba(0,0,0,0.35)" />
        <ellipse rx={26} ry={8} fill={ink} opacity={0.7} />
        <g transform="translate(0 -4)">
          <path d="M-11 0 C-11 -14 -6 -22 0 -22 C6 -22 11 -14 11 0 Z" fill={W} />
          <circle cx={-4} cy={-12} r={2} fill={ink} />
          <circle cx={4} cy={-12} r={2} fill={ink} />
          <ellipse cx={0} cy={-7} rx={3} ry={2} fill={a} />
          <circle cx={-9} cy={-20} r={3.4} fill={W} />
          <circle cx={9} cy={-20} r={3.4} fill={W} />
        </g>
      </g>
      <g transform="translate(96 18) rotate(24)">
        <rect x={-3} y={0} width={6} height={30} rx={3} fill={a} />
        <rect x={-11} y={-8} width={22} height={11} rx={3} fill={W} />
      </g>
      <ellipse cx={48} cy={78} rx={16} ry={5} fill="rgba(0,0,0,0.28)" />
      <ellipse cx={48} cy={78} rx={11} ry={3.4} fill={ink} opacity={0.6} />
    </g>
  );
}

/* ---------------- 叠叠乐 ---------------- */

export function StackScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      {shadow(80, 86, 30)}
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const w = 62 - i * 6;
        const x = 80 - w / 2 + (i % 2 === 0 ? 4 : -4);
        const y = 76 - i * 11;
        return (
          <g key={i}>
            <rect x={x} y={y} width={w} height={9} rx={2} fill={i % 2 ? a : W} opacity={0.95} />
            <rect x={x} y={y} width={w} height={3} rx={1.5} fill="rgba(255,255,255,0.22)" />
          </g>
        );
      })}
      <g transform="translate(0 0)" opacity={0.85}>
        <rect x={76} y={4} width={3} height={12} fill={b} />
        <path d="M77 4 L66 4 M77 4 L88 4" stroke={b} strokeWidth={1.6} />
      </g>
    </g>
  );
}

/* ---------------- 泡泡龙 ---------------- */

export function BubbleScene({ a, b }: SceneProps): ReactElement {
  const bubbles = [
    [86, 22, a], [102, 24, W], [118, 22, b], [94, 38, b], [110, 38, a], [126, 38, W],
  ] as const;
  return (
    <g>
      {bubbles.map(([x, y, c], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r={9.5} fill={c} opacity={0.95} />
          <circle cx={x - 3} cy={y - 3.5} r={2.6} fill="rgba(255,255,255,0.55)" />
        </g>
      ))}
      <g transform="translate(46 66)">
        <circle r={9} fill={W} />
        <circle cx={-3} cy={-3} r={2.4} fill="rgba(255,255,255,0.9)" />
        <rect x={-2.4} y={8} width={4.8} height={14} rx={2.4} fill="rgba(255,255,255,0.55)" />
        <path d="M0 -9 L-3 -19 L3 -19 Z" fill={a} />
      </g>
      <g stroke={a} strokeWidth={1.6} strokeDasharray="3 4" opacity={0.8}>
        <line x1={52} y1={58} x2={86} y2={38} />
      </g>
    </g>
  );
}

/* ---------------- 跳一跳 ---------------- */

export function DoodleScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g fill="rgba(255,255,255,0.16)">
        <rect x={18} y={20} width={30} height={10} rx={5} />
        <rect x={112} y={12} width={26} height={9} rx={4.5} />
      </g>
      <g>
        <rect x={26} y={62} width={34} height={10} rx={4} fill={W} />
        <rect x={68} y={46} width={22} height={8} rx={3.5} fill="rgba(255,255,255,0.7)" />
        <rect x={100} y={32} width={22} height={8} rx={3.5} fill="rgba(255,255,255,0.45)" />
      </g>
      <g transform="translate(60 40)">
        <circle cy={-10} r={5} fill={a} />
        <path d="M-4 0 L0 -6 L4 0 L3 12 L-3 12 Z" fill={W} />
        <path d="M-3 12 L-8 18 M3 12 L8 18" stroke={W} strokeWidth={2.4} strokeLinecap="round" />
      </g>
      <path d="M66 58 C74 50 80 52 86 46" stroke={a} strokeWidth={1.4} strokeDasharray="2 4" fill="none" opacity={0.8} />
    </g>
  );
}

/* ---------------- 过马路 ---------------- */

export function CrossyScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={0} y={0} width={160} height={30} fill="rgba(255,255,255,0.1)" />
      <rect x={0} y={30} width={160} height={44} fill="rgba(0,0,0,0.28)" />
      <rect x={0} y={74} width={160} height={26} fill="rgba(255,255,255,0.1)" />
      <g stroke={W} strokeWidth={2} strokeDasharray="10 8" opacity={0.55}>
        <line x1={0} y1={52} x2={160} y2={52} />
      </g>
      <g transform="translate(44 22)">
        <ellipse cx={0} cy={0} rx={9} ry={7} fill={W} />
        <circle cx={-4} cy={-9} r={4.4} fill={W} />
        <path d="M-4 -13 L-3 -17 L-1 -13 Z" fill="#e0364a" />
        <circle cx={-5.4} cy={-9.6} r={1.2} fill={ink} />
        <path d="M-8 6 l-2 5 M-2 6 l2 5" stroke={W} strokeWidth={2} strokeLinecap="round" />
        <path d="M8 0 l6 -2" stroke={W} strokeWidth={2} strokeLinecap="round" />
      </g>
      <g transform="translate(112 40)">
        <rect x={-16} y={-8} width={32} height={15} rx={5} fill={a} />
        <rect x={-12} y={-5} width={9} height={9} rx={2} fill="rgba(255,255,255,0.5)" />
        <rect x={2} y={-5} width={9} height={9} rx={2} fill="rgba(255,255,255,0.5)" />
      </g>
      <g transform="translate(24 66)" opacity={0.6}>
        <rect x={-8} y={-5} width={16} height={10} rx={3} fill={W} />
      </g>
    </g>
  );
}

/* ---------------- 水果忍者 ---------------- */

export function FruitNinjaScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g transform="translate(66 46)">
        <circle r={17} fill="#e0364a" />
        <circle r={13.5} fill="#f7757f" />
        <circle cx={-2} cy={-6} r={1.8} fill={ink} />
        <circle cx={2} cy={-6} r={1.8} fill={ink} />
        <circle cx={4} cy={6} r={1.8} fill={ink} />
        <circle cx={-3} cy={7} r={1.8} fill={ink} />
      </g>
      <g transform="translate(106 26) rotate(20)">
        <rect x={-12} y={-4} width={24} height={8} rx={4} fill="#f2a03d" opacity={0.95} />
        <rect x={-12} y={-4} width={24} height={3} rx={1.5} fill="rgba(255,255,255,0.4)" />
      </g>
      <g transform="translate(120 62) rotate(-16)">
        <circle r={8} fill={a} />
        <circle r={8} fill="rgba(255,255,255,0.2)" />
        <path d="M0 -8 q2 -5 6 -6" stroke="#3fa65b" strokeWidth={2} fill="none" />
      </g>
      <path d="M28 78 C56 66 90 48 132 18" stroke={W} strokeWidth={2.4} fill="none" strokeLinecap="round" opacity={0.75} />
      <path d="M28 78 C56 66 90 48 132 18" stroke={a} strokeWidth={0.8} fill="none" strokeLinecap="round" opacity={0.9} />
      <g fill={W} opacity={0.55}>
        <circle cx={58} cy={28} r={2} />
        <circle cx={74} cy={18} r={1.4} />
        <circle cx={48} cy={40} r={1.6} />
      </g>
    </g>
  );
}

/* ---------------- 投篮 ---------------- */

export function BasketballScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g transform="translate(104 34)">
        <rect x={-20} y={-26} width={40} height={30} rx={3} fill="rgba(255,255,255,0.14)" stroke={W} strokeWidth={2} />
        <rect x={-9} y={-14} width={18} height={12} rx={2} fill="none" stroke={W} strokeWidth={1.4} />
        <ellipse cy={6} rx={13} ry={3.6} fill="#e0364a" />
        <g stroke={W} strokeWidth={1} opacity={0.8}>
          <path d="M-10 8 L-8 20 M-3 9 L-2 22 M3 9 L2 22 M10 8 L8 20" />
          <path d="M-11 13 Q0 17 11 13 M-10 18 Q0 22 10 18" />
        </g>
      </g>
      <g transform="translate(48 58)">
        <circle r={13} fill={a} />
        <g stroke={ink} strokeWidth={1.3} fill="none" opacity={0.65}>
          <circle r={13} />
          <path d="M-13 0 H13 M0 -13 V13" />
          <path d="M-9 -9 Q0 0 -9 9 M9 -9 Q0 0 9 9" />
        </g>
      </g>
      <path d="M60 46 Q76 22 92 18" stroke={W} strokeWidth={1.4} strokeDasharray="3 5" fill="none" opacity={0.6} />
    </g>
  );
}

/* ---------------- 飞镖 ---------------- */

export function DartsScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g transform="translate(72 50)">
        <circle r={30} fill="rgba(255,255,255,0.16)" />
        {[26, 20, 14, 8].map((r, i) => (
          <circle key={r} r={r} fill={i % 2 ? "rgba(255,255,255,0.22)" : a} opacity={i % 2 ? 1 : 0.55} />
        ))}
        <circle r={3.4} fill="#e0364a" />
      </g>
      <g transform="translate(96 46) rotate(28)">
        <rect x={-2} y={-4} width={4} height={26} rx={1.6} fill={W} />
        <path d="M0 -4 L-5 -16 L0 -12 L5 -16 Z" fill={a} />
        <path d="M0 22 L-5 30 L5 30 Z" fill="#f2c53d" />
      </g>
      <g transform="translate(126 78)" fill={W} opacity={0.5}>
        <circle r={3} />
        <circle cx={10} r={3} />
        <circle cx={20} r={3} />
      </g>
    </g>
  );
}

/* ---------------- 迷你高尔夫 ---------------- */

export function MiniGolfScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <path d="M8 84 C8 54 40 46 74 50 C112 54 152 46 152 76 L152 92 L8 92 Z" fill="#3f8f5b" opacity={0.85} />
      <path d="M8 84 C8 54 40 46 74 50 C112 54 152 46 152 76 L152 92 L8 92 Z" fill="url(#none)" />
      <ellipse cx={112} cy={62} rx={9} ry={4} fill="rgba(0,0,0,0.55)" />
      <rect x={112} y={24} width={2} height={38} fill={W} />
      <path d="M114 24 L130 30 L114 36 Z" fill={a} />
      <circle cx={52} cy={70} r={5.6} fill={W} />
      <path d="M58 70 C74 74 92 68 104 64" stroke="rgba(255,255,255,0.5)" strokeWidth={1.4} strokeDasharray="2 4" fill="none" />
    </g>
  );
}

/* ---------------- 弹弓 ---------------- */

export function SlingshotScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g transform="translate(58 34)" stroke="#8a5a3b" strokeWidth={6} strokeLinecap="round" fill="none">
        <path d="M0 50 L0 24" />
        <path d="M0 24 L-14 4" />
        <path d="M0 24 L14 4" />
      </g>
      <path d="M44 38 L86 44 M72 38 L86 44" stroke={W} strokeWidth={1.6} opacity={0.7} />
      <g transform="translate(86 44)">
        <circle r={9} fill={a} />
        <circle cx={-3} cy={-3} r={2.6} fill="rgba(255,255,255,0.6)" />
        <circle cx={3} cy={-2} r={1.6} fill={ink} />
        <path d="M8 -2 L14 -4 L8 2 Z" fill="#f2a03d" />
      </g>
      <g fill={W} opacity={0.45}>
        <circle cx={110} cy={40} r={2} />
        <circle cx={124} cy={34} r={1.6} />
        <circle cx={136} cy={26} r={1.2} />
      </g>
      <g transform="translate(126 66)" fill="rgba(255,255,255,0.25)">
        <rect x={-8} y={-6} width={16} height={12} rx={2} />
      </g>
    </g>
  );
}

/* ---------------- 生存挑战 ---------------- */

export function SurvivorScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={20} y={12} width={120} height={76} rx={10} fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.22)" strokeWidth={1} />
      <g transform="translate(80 50)">
        <circle r={8} fill={W} />
        <circle cx={-3} cy={-3} r={2} fill={ink} />
        <circle cx={3} cy={-3} r={2} fill={ink} />
        <rect x={-10} y={8} width={20} height={4} rx={2} fill="rgba(0,0,0,0.35)" />
        <rect x={-8} y={8} width={12} height={4} rx={2} fill={b} />
      </g>
      {[[38, 26], [120, 28], [44, 72], [116, 70], [80, 18]].map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <circle r={5.6} fill={a} opacity={0.9} />
          <circle cx={-1.8} cy={-1} r={1.2} fill={ink} />
          <circle cx={1.8} cy={-1} r={1.2} fill={ink} />
        </g>
      ))}
      <g stroke="rgba(255,255,255,0.35)" strokeWidth={1} strokeDasharray="2 3">
        <circle cx={80} cy={50} r={22} fill="none" />
      </g>
    </g>
  );
}

/* ---------------- 恐龙跑酷 ---------------- */

export function TrexRunScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <line x1={0} y1={78} x2={160} y2={78} stroke="rgba(255,255,255,0.55)" strokeWidth={1.6} />
      <g transform="translate(46 34)" fill={W}>
        <rect x={0} y={16} width={26} height={24} rx={2} />
        <rect x={16} y={0} width={20} height={18} rx={2} />
        <rect x={30} y={8} width={7} height={3} rx={1.5} />
        <path d="M0 20 L-13 16 L0 30 Z" />
        <rect x={4} y={40} width={5} height={8} rx={1} />
        <rect x={16} y={40} width={5} height={8} rx={1} />
      </g>
      <circle cx={39} cy={42} r={1.6} fill={ink} />
      <g fill={a}>
        <rect x={104} y={56} width={7} height={22} rx={2} />
        <rect x={100} y={62} width={5} height={8} rx={2} />
        <rect x={110} y={66} width={5} height={8} rx={2} />
        <rect x={122} y={62} width={7} height={16} rx={2} />
      </g>
      <path d="M52 60 C60 40 70 34 84 36" stroke="rgba(255,255,255,0.45)" strokeWidth={1.4} strokeDasharray="3 4" fill="none" />
      <g fill="rgba(255,255,255,0.35)">
        <rect x={18} y={20} width={22} height={3} rx={1.5} />
        <rect x={26} y={27} width={14} height={3} rx={1.5} />
      </g>
    </g>
  );
}

/* ---------------- 六边形消消乐 ---------------- */

export function HextrisScene({ a, b }: SceneProps): ReactElement {
  const side = (deg: number, dist: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [80 + Math.cos(rad) * dist, 50 + Math.sin(rad) * dist];
  };
  const cells: Array<[number, string]> = [[0, a], [60, W], [120, b], [180, a], [240, b], [300, W]];
  return (
    <g>
      <g transform="translate(80 50)">
        <polygon
          points={[0, 60, 120, 180, 240, 300]
            .map((d) => {
              const rad = ((d - 90) * Math.PI) / 180;
              return `${Math.cos(rad) * 17},${Math.sin(rad) * 17}`;
            })
            .join(" ")}
          fill="rgba(255,255,255,0.18)"
          stroke={W}
          strokeWidth={1.6}
        />
        <circle r={4} fill={W} opacity={0.85} />
      </g>
      {cells.map(([deg, color], i) => {
        const [x, y] = side(deg, 26 + (i % 2) * 11);
        return (
          <g key={i} transform={`translate(${x} ${y}) rotate(${deg})`}>
            <rect x={-9} y={-5} width={18} height={10} rx={2.4} fill={color} opacity={0.95} />
          </g>
        );
      })}
      <g transform="translate(80 4) rotate(0)">
        <rect x={-9} y={0} width={18} height={10} rx={2.4} fill={b} opacity={0.9} />
      </g>
      <path d="M80 16 L80 26" stroke="rgba(255,255,255,0.4)" strokeWidth={1} strokeDasharray="2 3" />
      <text x={132} y={24} fontSize={9} fontWeight={800} fill={a} opacity={0.9}>
        ×3
      </text>
    </g>
  );
}

/* ---------------- 乒乓 ---------------- */

export function PongScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <line x1={80} y1={10} x2={80} y2={90} stroke="rgba(255,255,255,0.35)" strokeWidth={1.6} strokeDasharray="5 6" />
      <rect x={26} y={26} width={5} height={26} rx={2.5} fill={W} />
      <rect x={129} y={50} width={5} height={26} rx={2.5} fill={a} />
      <circle cx={96} cy={40} r={4.6} fill={W} />
      <path d="M96 46 L104 58 L113 66" stroke="rgba(255,255,255,0.4)" strokeWidth={1.2} strokeDasharray="2 4" fill="none" />
      <text x={80} y={20} textAnchor="middle" fontSize={11} fontWeight={800} fill="rgba(255,255,255,0.7)">
        3 : 2
      </text>
    </g>
  );
}
