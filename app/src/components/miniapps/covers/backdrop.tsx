import type { ReactElement } from "react";
import type { CoverPattern } from "./look.ts";

/**
 * 封面底纹层：垫在插画下面、渐变底上面的「海报式」图形层。
 *
 * 上一版的问题是纹理太细太淡（10px 一根线），缩到卡片尺寸全糊成一片灰，
 * 65 张卡扫过去只觉得「都一个样」。这一版改成大色块：
 * 每种纹理只画 3~6 个占画面 1/4 以上的形状，缩小后仍是一块能认出来的图案。
 *
 * 同时按游戏 id 做确定性变体（镜像 / 旋转 / 位移），让共用同一纹理的几款游戏
 * 也不会排成一模一样的背景。
 *
 * 画布固定 160×100，节点数仍然控制在 80 个以内，65 张卡片同屏不掉帧。
 */

type Props = { id: string; a: string; b: string };

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** 确定性哈希：同一款游戏永远拿到同一组变体参数，不会刷新一次换个样子。 */
function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function Grid({ id, a, b }: Props) {
  const h = hash(id);
  const rot = -14 + (h % 5) * 7;
  const dx = -18 + (h % 4) * 10;
  return (
    <g>
      <g transform={`translate(${dx} 50) rotate(${rot}) translate(-80 -50)`}>
        <rect x={-20} y={-10} width={200} height={120} fill="#fff" fillOpacity={0.04} />
        {range(6).map((i) => (
          <line key={`h${i}`} x1={-20} y1={i * 22 - 6} x2={200} y2={i * 22 - 6} stroke="#fff" strokeOpacity={0.16} strokeWidth={1.6} />
        ))}
        {range(8).map((i) => (
          <line key={`v${i}`} x1={i * 28 - 24} y1={-10} x2={i * 28 - 24} y2={112} stroke="#fff" strokeOpacity={0.14} strokeWidth={1.6} />
        ))}
        {[
          [1, 1],
          [3, 2],
          [5, 1],
          [6, 4],
          [2, 4],
        ].map(([cx, cy], i) => (
          <rect
            key={`f${i}`}
            x={cx * 28 - 24 + 1.5}
            y={cy * 22 - 6 + 1.5}
            width={25}
            height={19}
            rx={4}
            fill={i % 2 ? b : a}
            fillOpacity={0.3}
          />
        ))}
      </g>
      <circle cx={148} cy={16} r={26} fill={a} fillOpacity={0.22} />
    </g>
  );
}

function DotGrid({ id, a, b }: Props) {
  const h = hash(id);
  const bigX = 26 + (h % 4) * 30;
  return (
    <g>
      <circle cx={bigX} cy={78} r={30} fill={b} fillOpacity={0.28} />
      <circle cx={140} cy={14} r={18} fill={a} fillOpacity={0.3} />
      {range(4).map((row) =>
        range(7).map((col) => (
          <circle
            key={`${row}-${col}`}
            cx={16 + col * 22}
            cy={14 + row * 24}
            r={3.4 - row * 0.35}
            fill="#fff"
            fillOpacity={0.22 - row * 0.03}
          />
        )),
      )}
    </g>
  );
}

function Checker({ id, a }: Props) {
  const h = hash(id);
  const rot = 18 + (h % 4) * 8;
  return (
    <g>
      <g transform={`translate(80 50) rotate(${rot}) translate(-80 -50)`} opacity={0.9}>
        {range(6).map((row) =>
          range(10).map((col) =>
            (row + col) % 2 === 0 ? (
              <rect key={`${row}-${col}`} x={col * 20 - 30} y={row * 20 - 20} width={20} height={20} fill="#fff" fillOpacity={0.11} />
            ) : null,
          ),
        )}
      </g>
      <path d="M-10 90 L70 10 L120 -10 L-10 -10 Z" fill={a} fillOpacity={0.26} />
    </g>
  );
}

function Stripe({ id, a, b }: Props) {
  const h = hash(id);
  const rot = -26 + (h % 3) * 10;
  return (
    <g transform={`rotate(${rot} 80 50)`}>
      {range(5).map((i) => (
        <rect
          key={i}
          x={-60 + i * 46}
          y={-40}
          width={i % 2 ? 26 : 13}
          height={200}
          fill={i % 2 ? "#fff" : i % 3 === 0 ? b : a}
          fillOpacity={i % 2 ? 0.1 : 0.24}
        />
      ))}
    </g>
  );
}

function Wave({ id, a, b }: Props) {
  const h = hash(id);
  const base = 12 + (h % 3) * 6;
  return (
    <g>
      {range(4).map((i) => {
        const y = base + i * 24;
        return (
          <path
            key={i}
            d={`M-10 ${y} C 30 ${y - 22}, 60 ${y + 20}, 100 ${y - 4} S 150 ${y - 26}, 174 ${y - 6} L174 112 L-10 112 Z`}
            fill={i % 2 ? b : a}
            fillOpacity={0.16 + i * 0.05}
          />
        );
      })}
    </g>
  );
}

function Ring({ id, a, b }: Props) {
  const h = hash(id);
  const cx = 118 + (h % 5) * 8;
  return (
    <g>
      <circle cx={cx} cy={16} r={54} fill="none" stroke={a} strokeOpacity={0.3} strokeWidth={9} />
      <circle cx={cx} cy={16} r={30} fill="none" stroke={b} strokeOpacity={0.32} strokeWidth={6} />
      <circle cx={cx} cy={16} r={12} fill="#fff" fillOpacity={0.16} />
      <circle cx={24} cy={92} r={22} fill="none" stroke="#fff" strokeOpacity={0.12} strokeWidth={7} />
    </g>
  );
}

function Halftone({ id, a }: Props) {
  const h = hash(id);
  const cx = 108 + (h % 4) * 12;
  return (
    <g>
      {range(8).map((row) =>
        range(14).map((col) => {
          const d = Math.hypot(col - cx / 12, (row - 3) * 1.1) / 9;
          const r = Math.max(0.6, 6.6 - d * 6.2);
          return (
            <circle
              key={`${row}-${col}`}
              cx={col * 12}
              cy={row * 12 + 8}
              r={r}
              fill={col > cx / 12 - 3 ? a : "#fff"}
              fillOpacity={0.26 - d * 0.1}
            />
          );
        }),
      )}
    </g>
  );
}

function Burst({ id, a, b }: Props) {
  const h = hash(id);
  const rot0 = (h % 30) - 15;
  return (
    <g transform={`rotate(${rot0} 80 100)`}>
      {range(9).map((i) => {
        const deg = (i * 360) / 18 + 8;
        return <path key={i} d="M80 104 L28 -20 L58 -20 Z" fill={i % 2 ? a : b} fillOpacity={i % 2 ? 0.24 : 0.15} transform={`rotate(${deg} 80 104)`} />;
      })}
    </g>
  );
}

function Circuit({ id, a, b }: Props) {
  const h = hash(id);
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round" transform={`translate(0 ${(h % 3) * 6 - 6})`}>
      <path d="M-10 26 H44 V64 H108" stroke={a} strokeOpacity={0.42} strokeWidth={5} />
      <path d="M18 110 V78 H76 V34 H172" stroke={b} strokeOpacity={0.4} strokeWidth={4} />
      <path d="M126 110 V86 H92 V12 H172" stroke="#fff" strokeOpacity={0.12} strokeWidth={4} />
      {[
        [44, 64],
        [76, 34],
        [92, 86],
      ].map(([cx, cy], i) => (
        <g key={i}>
          <circle cx={cx} cy={cy} r={7} fill={a} fillOpacity={0.5} stroke="none" />
          <circle cx={cx} cy={cy} r={2.6} fill="#fff" fillOpacity={0.85} stroke="none" />
        </g>
      ))}
    </g>
  );
}

function Blocks({ id, a, b }: Props) {
  const h = hash(id);
  const shift = h % 12;
  return (
    <g>
      {range(5).map((row) =>
        range(6).map((col) => {
          const i = row * 6 + col;
          const on = (i * 7 + shift) % 5 < 2;
          return (
            <rect
              key={i}
              x={6 + col * 26 + (row % 2) * 6}
              y={4 + row * 20}
              width={20}
              height={16}
              rx={4.5}
              fill={on ? (i % 3 === 0 ? b : a) : "#fff"}
              fillOpacity={on ? 0.34 : 0.09}
            />
          );
        }),
      )}
    </g>
  );
}

function Diamond({ id, a }: Props) {
  const h = hash(id);
  return (
    <g transform={`translate(${(h % 5) * 5} 0)`}>
      {range(4).map((row) =>
        range(8).map((col) => {
          const on = (row * 8 + col + (h % 7)) % 4 === 0;
          return (
            <rect
              key={`${row}-${col}`}
              x={-10 + col * 24 + (row % 2) * 12}
              y={-6 + row * 26}
              width={17}
              height={17}
              rx={2.5}
              fill={on ? a : "#fff"}
              fillOpacity={on ? 0.3 : 0.1}
              transform={`rotate(45 ${-1 + col * 24 + (row % 2) * 12} ${4 + row * 26})`}
            />
          );
        }),
      )}
    </g>
  );
}

const PATTERNS: Record<CoverPattern, (props: Props) => ReactElement> = {
  grid: Grid,
  dotgrid: DotGrid,
  checker: Checker,
  stripe: Stripe,
  wave: Wave,
  ring: Ring,
  halftone: Halftone,
  burst: Burst,
  circuit: Circuit,
  blocks: Blocks,
  diamond: Diamond,
};

export function CoverBackdrop({ id, pattern, a, b }: { id: string; pattern: CoverPattern; a: string; b: string }) {
  const Pattern = PATTERNS[pattern] ?? Grid;
  return (
    <g>
      <Pattern id={id} a={a} b={b} />
    </g>
  );
}
