import type { ReactElement } from "react";
import type { SceneProps } from "./board.tsx";

/**
 * 小程序封面插画：益智 / 文字 / 消除类。
 * 与 board.tsx 共用画风和坐标系（160 × 100，白色主体 + 主色点缀）。
 */

const ink = "#0b0d12";
const W = "#f7f8fb";

/* ---------------- 数独 ---------------- */

export function SudokuScene({ a }: SceneProps): ReactElement {
  const nums: Array<[number, number, string]> = [
    [0, 0, "5"], [0, 2, "3"], [1, 1, "7"], [1, 3, "9"], [2, 0, "8"], [2, 3, "6"],
    [3, 1, "4"], [3, 2, "1"], [0, 1, ""], [0, 3, ""], [1, 0, ""],
  ];
  return (
    <g transform="translate(50 10)">
      <rect x={-4} y={-4} width={68} height={68} rx={5} fill="rgba(255,255,255,0.1)" />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i} stroke="rgba(255,255,255,0.3)" strokeWidth={0.8}>
          <line x1={i * 15} y1={0} x2={i * 15} y2={60} />
          <line x1={0} y1={i * 15} x2={60} y2={i * 15} />
        </g>
      ))}
      <g stroke={W} strokeWidth={2}>
        <line x1={30} y1={0} x2={30} y2={60} />
        <line x1={0} y1={30} x2={60} y2={30} />
      </g>
      {nums.map(([c, r, n], i) =>
        n ? (
          <text key={i} x={c * 15 + 7.5} y={r * 15 + 11} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={c === 3 && r === 3 ? a : W}>
            {n}
          </text>
        ) : null,
      )}
      <rect x={45} y={45} width={15} height={15} fill={a} opacity={0.28} />
      <text x={52.5} y={56} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={a}>
        2
      </text>
    </g>
  );
}

/* ---------------- 数织 ---------------- */

export function NonogramScene({ a }: SceneProps): ReactElement {
  const heart = [
    "01100110",
    "11111111",
    "11111111",
    "11111111",
    "01111110",
    "00111100",
    "00011000",
  ];
  return (
    <g transform="translate(40 8)">
      {heart.map((row, r) =>
        row.split("").map((v, c) => (
          <rect
            key={`${r}-${c}`}
            x={c * 8.4}
            y={r * 8.4 + 10}
            width={7.4}
            height={7.4}
            rx={1.2}
            fill={v === "1" ? a : "rgba(255,255,255,0.1)"}
            stroke="rgba(255,255,255,0.14)"
            strokeWidth={0.5}
          />
        )),
      )}
      <g fill="rgba(255,255,255,0.55)" fontSize={4.6} textAnchor="middle">
        <text x={3.7} y={6}>1</text>
        <text x={3.7} y={3}>2</text>
        <text x={29} y={6}>5</text>
        <text x={55} y={3}>1</text>
      </g>
      <g fill="rgba(255,255,255,0.5)" fontSize={4.6}>
        <text x={70} y={18}>3</text>
        <text x={70} y={35}>5</text>
        <text x={70} y={52}>2</text>
      </g>
    </g>
  );
}

/* ---------------- 推箱子 ---------------- */

export function SokobanScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={26} y={14} width={108} height={72} rx={6} fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.28)" strokeWidth={1.2} />
      <g>
        <rect x={44} y={40} width={20} height={20} rx={2} fill="#b07a44" />
        <g stroke="rgba(0,0,0,0.3)" strokeWidth={1.4}>
          <line x1={44} y1={40} x2={64} y2={60} />
          <line x1={64} y1={40} x2={44} y2={60} />
        </g>
      </g>
      <g>
        <rect x={76} y={40} width={20} height={20} rx={2} fill="#c08a52" />
        <g stroke="rgba(0,0,0,0.3)" strokeWidth={1.4}>
          <line x1={76} y1={40} x2={96} y2={60} />
          <line x1={96} y1={40} x2={76} y2={60} />
        </g>
      </g>
      <circle cx={112} cy={50} r={6} fill="none" stroke={a} strokeWidth={2} strokeDasharray="3 3" />
      <g transform="translate(58 66)">
        <circle cy={-12} r={4.6} fill={W} />
        <rect x={-5} y={-8} width={10} height={12} rx={2} fill={a} />
      </g>
      <g opacity={0.5} stroke={W} strokeWidth={1.6} strokeLinecap="round">
        <path d="M28 22 h10 M28 30 h6" />
      </g>
    </g>
  );
}

/* ---------------- 数墙 ---------------- */

export function KakuroScene({ a }: SceneProps): ReactElement {
  return (
    <g transform="translate(44 12)">
      {[0, 1, 2, 3].map((r) =>
        [0, 1, 2, 3, 4].map((c) => {
          const filled = (r === 1 && c === 2) || (r === 2 && c === 0);
          return (
            <g key={`${r}-${c}`}>
              <rect
                x={c * 15}
                y={r * 16}
                width={14}
                height={15}
                fill={filled ? "rgba(0,0,0,0.35)" : "rgba(255,255,255,0.16)"}
                stroke="rgba(255,255,255,0.35)"
                strokeWidth={0.7}
              />
              {filled ? (
                <g>
                  <line x1={c * 15} y1={r * 16} x2={c * 15 + 14} y2={r * 16 + 15} stroke="rgba(255,255,255,0.45)" strokeWidth={0.8} />
                  <text x={c * 15 + 10} y={r * 16 + 5} fontSize={4.4} fill={W}>7</text>
                  <text x={c * 15 + 4} y={r * 16 + 13} fontSize={4.4} fill={W}>4</text>
                </g>
              ) : (
                <text x={c * 15 + 7} y={r * 16 + 10.5} textAnchor="middle" fontSize={7.2} fontWeight={700} fill={c === 1 && r === 1 ? a : W}>
                  {((r * 5 + c) % 6) + 1}
                </text>
              )}
            </g>
          );
        }),
      )}
    </g>
  );
}

/* ---------------- 迷宫 ---------------- */

export function MazeScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={28} y={12} width={104} height={76} rx={6} fill="rgba(255,255,255,0.08)" />
      <g stroke="rgba(255,255,255,0.55)" strokeWidth={3} strokeLinecap="square" fill="none">
        <path d="M40 20 h56 M40 20 v16 M108 20 v40 M40 36 h28 M52 52 h56 M52 52 v28 M28 68 h44 M92 68 v20 M120 68 h12 M76 36 v16" />
      </g>
      <path
        d="M36 82 C46 82 46 74 58 74 S68 60 78 60 S88 46 100 44 S108 34 116 30"
        stroke={a}
        strokeWidth={2}
        strokeDasharray="3 4"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx={34} cy={82} r={4} fill={W} />
      <g transform="translate(122 24)">
        <rect x={-1.4} y={-6} width={2.8} height={18} fill={W} />
        <path d="M1.4 -6 L13 -1 L1.4 4 Z" fill={a} />
      </g>
    </g>
  );
}

/* ---------------- 记忆翻牌 ---------------- */

export function MemoryScene({ a }: SceneProps): ReactElement {
  const card = (x: number, y: number, rot: number, face: string | null) => (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      <rect width={26} height={34} rx={4} fill={face ? W : "rgba(255,255,255,0.22)"} stroke="rgba(255,255,255,0.45)" strokeWidth={0.8} />
      {face ? (
        <text x={13} y={23} textAnchor="middle" fontSize={15} fill={a}>
          {face}
        </text>
      ) : (
        <path d="M6 6 L20 28 M20 6 L6 28" stroke="rgba(255,255,255,0.18)" strokeWidth={1} />
      )}
    </g>
  );
  return (
    <g>
      {shadow(80, 86, 40)}
      <g transform="translate(28 26)">
        {card(0, 0, -6, null)}
        {card(30, -2, 0, "★")}
        {card(60, 2, 6, "★")}
        {card(88, -4, 10, null)}
      </g>
      <circle cx={72} cy={34} r={14} fill="none" stroke={a} strokeWidth={1.6} strokeDasharray="4 4" opacity={0.9} />
    </g>
  );
}

function shadow(cx: number, cy: number, rx: number) {
  return <ellipse cx={cx} cy={cy} rx={rx} ry={5} fill="rgba(0,0,0,0.3)" />;
}

/* ---------------- 数字华容道 ---------------- */

export function SlideScene({ a }: SceneProps): ReactElement {
  const tiles = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0, 15];
  return (
    <g transform="translate(44 10)">
      <rect x={-4} y={-4} width={76} height={76} rx={6} fill="rgba(255,255,255,0.1)" />
      {tiles.map((n, i) => {
        if (n === 0) return null;
        const c = i % 4;
        const r = Math.floor(i / 4);
        const moved = n === 14 || n === 11;
        return (
          <g key={n}>
            <rect
              x={c * 17 + 1}
              y={r * 17 + 1}
              width={15}
              height={15}
              rx={3}
              fill={moved ? a : W}
              opacity={moved ? 0.9 : 0.92}
            />
            <text
              x={c * 17 + 8.5}
              y={r * 17 + 11.6}
              textAnchor="middle"
              fontSize={7.6}
              fontWeight={800}
              fill={moved ? ink : "#22262e"}
            >
              {n}
            </text>
          </g>
        );
      })}
      <g stroke={W} strokeWidth={1.4} opacity={0.7} strokeLinecap="round">
        <path d="M86 46 h10 M96 46 l-4 -3 M96 46 l-4 3" />
      </g>
    </g>
  );
}

/* ---------------- 2048 ---------------- */

export function Game2048Scene({ a, b }: SceneProps): ReactElement {
  const tiles: Array<[number, number, string, string, string]> = [
    [0, 0, "2", "rgba(255,255,255,0.16)", W],
    [1, 0, "4", "rgba(255,255,255,0.24)", W],
    [2, 0, "8", a, ink],
    [0, 1, "16", "rgba(255,255,255,0.9)", ink],
    [1, 1, "32", a, ink],
    [2, 1, "64", b, ink],
  ];
  return (
    <g transform="translate(46 12)">
      <rect x={-5} y={-5} width={74} height={74} rx={8} fill="rgba(0,0,0,0.28)" />
      {[0, 1, 2].map((r) =>
        [0, 1, 2].map((c) => (
          <rect key={`${r}-${c}`} x={c * 22 + 1} y={r * 22 + 1} width={20} height={20} rx={4} fill="rgba(255,255,255,0.07)" />
        )),
      )}
      {tiles.map(([c, r, n, bg, fg]) => (
        <g key={n}>
          <rect x={c * 22 + 1} y={r * 22 + 1} width={20} height={20} rx={4} fill={bg} />
          <text x={c * 22 + 11} y={r * 22 + 14} textAnchor="middle" fontSize={n.length > 1 ? 8 : 10} fontWeight={800} fill={fg}>
            {n}
          </text>
        </g>
      ))}
      <text x={100} y={26} fontSize={13} fontWeight={800} fill={W} opacity={0.9}>
        2048
      </text>
      <text x={100} y={40} fontSize={6.4} fill={W} opacity={0.55}>
        合并到 2048
      </text>
    </g>
  );
}

/* ---------------- 方块拼图 ---------------- */

export function BlockPuzzleScene({ a, b }: SceneProps): ReactElement {
  const cells: Array<[number, number, string]> = [
    [0, 5, a], [1, 5, a], [2, 5, a],
    [3, 5, b], [3, 4, b], [4, 4, b],
    [5, 5, W], [6, 5, W],
  ];
  return (
    <g transform="translate(38 8)">
      <rect x={-4} y={-4} width={74} height={74} rx={6} fill="rgba(255,255,255,0.08)" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((r) =>
        Array.from({ length: 8 }, (_, c) => (
          <rect key={`${r}-${c}`} x={c * 8.4 + 0.6} y={r * 8.4 + 0.6} width={7.2} height={7.2} rx={1.4} fill="rgba(255,255,255,0.06)" />
        )),
      )}
      {cells.map(([c, r, color], i) => (
        <rect key={i} x={c * 8.4 + 0.6} y={r * 8.4 + 0.6} width={7.2} height={7.2} rx={1.4} fill={color} />
      ))}
      <g transform="translate(86 26)">
        <rect x={0} y={0} width={8} height={26} rx={1.6} fill={a} opacity={0.9} />
        <rect x={8} y={18} width={9} height={8} rx={1.6} fill={a} opacity={0.9} />
        <rect x={14} y={34} width={24} height={8} rx={1.6} fill={b} opacity={0.85} />
      </g>
    </g>
  );
}

/* ---------------- 倒水排序 ---------------- */

export function WaterSortScene({ a, b }: SceneProps): ReactElement {
  const tube = (x: number, layers: string[]) => (
    <g transform={`translate(${x} 24)`}>
      <path d="M0 0 h18 v34 a9 9 0 0 1 -18 0 Z" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.5)" strokeWidth={1.2} />
      {layers.map((c, i) => (
        <rect key={i} x={1.5} y={30 - i * 8 + 2} width={15} height={8} fill={c} />
      ))}
      <path d="M1.5 34 a7.5 7.5 0 0 0 15 0 Z" fill={layers[0]} />
    </g>
  );
  return (
    <g>
      {tube(34, [a, b, W, a])}
      {tube(64, [b, W, a, b])}
      {tube(94, [W, a, b, W])}
      {tube(124, [a, a, a, a])}
      <path d="M52 20 C60 12 70 12 78 20" stroke="rgba(255,255,255,0.4)" strokeWidth={1.2} strokeDasharray="2 3" fill="none" />
      <g transform="translate(120 76)" fill={W} opacity={0.55}>
        <circle r={2.4} />
        <circle cx={9} r={2.4} />
      </g>
    </g>
  );
}

/* ---------------- 点灯 ---------------- */

export function LightsOutScene({ a }: SceneProps): ReactElement {
  const lit = [0, 2, 3, 5, 7, 8, 11, 12, 14];
  return (
    <g transform="translate(48 14)">
      {[0, 1, 2, 3].map((r) =>
        [0, 1, 2, 3].map((c) => {
          const i = r * 4 + c;
          const on = lit.includes(i);
          return (
            <g key={i}>
              <rect x={c * 16} y={r * 18} width={14} height={16} rx={3} fill={on ? a : "rgba(255,255,255,0.12)"} opacity={on ? 0.92 : 1} />
              {on ? <circle cx={c * 16 + 7} cy={r * 18 + 8} r={4.6} fill="rgba(255,255,255,0.35)" /> : null}
            </g>
          );
        }),
      )}
      <g stroke={W} strokeWidth={1.2} opacity={0.4} strokeLinecap="round">
        <path d="M70 20 h8 M74 16 v8" />
      </g>
    </g>
  );
}

/* ---------------- 三消 ---------------- */

export function Match3Scene({ a, b }: SceneProps): ReactElement {
  const gems = [
    [0, 0, "d"], [1, 0, "t"], [2, 0, "s"],
    [0, 1, "s"], [1, 1, "s"], [2, 1, "s"],
    [0, 2, "t"], [1, 2, "d"], [2, 2, "d"],
  ];
  const shape = (kind: string, cx: number, cy: number, color: string) => {
    if (kind === "d") {
      return <path d={`M${cx} ${cy - 8} L${cx + 7} ${cy} L${cx} ${cy + 8} L${cx - 7} ${cy} Z`} fill={color} />;
    }
    if (kind === "t") {
      return <path d={`M${cx} ${cy - 8} L${cx + 8} ${cy + 5} L${cx - 8} ${cy + 5} Z`} fill={color} />;
    }
    return <rect x={cx - 7} y={cy - 7} width={14} height={14} rx={3} fill={color} transform={`rotate(45 ${cx} ${cy})`} />;
  };
  return (
    <g transform="translate(52 14)">
      <rect x={-6} y={-6} width={66} height={66} rx={8} fill="rgba(0,0,0,0.28)" />
      {gems.map(([c, r, k], i) => {
        const row = Number(r);
        const col = Number(c);
        const inRow = row === 1;
        return (
          <g key={i} opacity={inRow ? 1 : 0.55}>
            {shape(String(k), col * 18 + 9, row * 18 + 9, inRow ? (col === 1 ? a : b) : "rgba(255,255,255,0.55)")}
          </g>
        );
      })}
      <g stroke={W} strokeWidth={1.4} opacity={0.7} fill="none">
        <path d="M-14 27 h-5 M-19 27 l3 -3 M-19 27 l3 3" />
      </g>
      <g fill={W} opacity={0.7}>
        <circle cx={62} cy={9} r={2} />
        <circle cx={68} cy={18} r={1.4} />
      </g>
    </g>
  );
}

/* ---------------- 华容道 ---------------- */

export function UnblockScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={26} y={12} width={96} height={76} rx={6} fill="rgba(255,255,255,0.07)" stroke="rgba(255,255,255,0.3)" strokeWidth={1.2} />
      <rect x={32} y={26} width={18} height={40} rx={3} fill="rgba(255,255,255,0.5)" />
      <rect x={54} y={18} width={18} height={26} rx={3} fill="rgba(255,255,255,0.32)" />
      <rect x={54} y={48} width={18} height={26} rx={3} fill="rgba(255,255,255,0.32)" />
      <rect x={76} y={30} width={18} height={18} rx={3} fill={a} />
      <rect x={76} y={52} width={18} height={18} rx={3} fill="rgba(255,255,255,0.42)" />
      <rect x={32} y={70} width={40} height={12} rx={3} fill="rgba(255,255,255,0.24)" />
      <g stroke={a} strokeWidth={2} fill="none" strokeLinecap="round" opacity={0.9}>
        <path d="M98 39 h26 M124 39 l-5 -4 M124 39 l-5 4" />
      </g>
      <text x={136} y={68} fontSize={7} fill={W} opacity={0.6}>EXIT</text>
    </g>
  );
}

/* ---------------- 找单词 ---------------- */

export function WordSearchScene({ a }: SceneProps): ReactElement {
  const letters = "PL AYC ATDG AMEF INDW ORD".replace(/ /g, "").split("");
  const highlight = [0, 5, 10, 15, 20];
  return (
    <g transform="translate(30 14)">
      {Array.from({ length: 25 }, (_, i) => {
        const r = Math.floor(i / 5);
        const c = i % 5;
        const on = highlight.includes(i);
        return (
          <g key={i}>
            {on ? <rect x={c * 18 + 0.5} y={r * 13 + 0.5} width={17} height={12} rx={2.6} fill={a} opacity={0.3} /> : null}
            <text x={c * 18 + 9} y={r * 13 + 9.4} textAnchor="middle" fontSize={8} fontWeight={700} fill={on ? a : "rgba(255,255,255,0.62)"}>
              {letters[i] ?? "E"}
            </text>
          </g>
        );
      })}
      <g stroke={a} strokeWidth={1.4} fill="none" opacity={0.55}>
        <path d="M124 20 h18 M124 32 h12 M124 44 h16" />
      </g>
    </g>
  );
}

/* ---------------- 猜单词 ---------------- */

export function WordGuessScene({ a, b }: SceneProps): ReactElement {
  const rows: Array<Array<[string, string, string]>> = [
    [["W", "#6aaa64", W], ["O", "#d3a23c", W], ["R", "rgba(255,255,255,0.16)", "rgba(255,255,255,0.5)"], ["D", "rgba(255,255,255,0.16)", "rgba(255,255,255,0.5)"], ["S", "#6aaa64", W]],
    [["G", "#6aaa64", W], ["A", "#6aaa64", W], ["M", "#d3a23c", W], ["E", "rgba(255,255,255,0.16)", "rgba(255,255,255,0.5)"], ["S", "#6aaa64", W]],
  ];
  return (
    <g transform="translate(36 16)">
      {rows.map((row, r) => (
        <g key={r} transform={`translate(0 ${r * 30})`}>
          {row.map(([ch, bg, fg], c) => (
            <g key={c}>
              <rect x={c * 19} y={0} width={17} height={25} rx={3.4} fill={bg} stroke={bg.startsWith("#") ? "none" : "rgba(255,255,255,0.28)"} strokeWidth={1} />
              <text x={c * 19 + 8.5} y={17.6} textAnchor="middle" fontSize={13} fontWeight={800} fill={fg}>
                {ch}
              </text>
            </g>
          ))}
        </g>
      ))}
      <g transform="translate(104 12)">
        <rect x={0} y={0} width={22} height={34} rx={4} fill="rgba(255,255,255,0.14)" stroke="rgba(255,255,255,0.3)" />
        <text x={11} y={14} textAnchor="middle" fontSize={8} fill={a}>A</text>
        <text x={11} y={24} textAnchor="middle" fontSize={8} fill={b}>B</text>
      </g>
    </g>
  );
}

/* ---------------- 成语猜词 ---------------- */

export function IdiomGuessScene({ a, b }: SceneProps): ReactElement {
  const row1: Array<[string, string, string]> = [
    ["成", "#6aaa64", W],
    ["语", "#d3a23c", W],
    ["接", "rgba(255,255,255,0.16)", "rgba(255,255,255,0.5)"],
    ["龙", "rgba(255,255,255,0.16)", "rgba(255,255,255,0.5)"],
  ];
  return (
    <g transform="translate(32 18)">
      {row1.map(([ch, bg, fg], c) => (
        <g key={c}>
          <rect x={c * 24} y={0} width={21} height={26} rx={4} fill={bg} stroke={bg.startsWith("#") ? "none" : "rgba(255,255,255,0.28)"} strokeWidth={1} />
          <text x={c * 24 + 10.5} y={19} textAnchor="middle" fontSize={14} fontWeight={700} fill={fg}>
            {ch}
          </text>
        </g>
      ))}
      <g transform="translate(0 30)" opacity={0.6}>
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={i * 24} y={0} width={21} height={26} rx={4} fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth={1} strokeDasharray="3 3" />
        ))}
      </g>
      <g transform="translate(104 26)">
        <circle r={8} fill={a} opacity={0.9} />
        <text y={3} textAnchor="middle" fontSize={8} fontWeight={800} fill={ink}>
          {b === a ? "语" : "谊"}
        </text>
      </g>
    </g>
  );
}

/* ---------------- 打字测速 ---------------- */

export function TypingSpeedScene({ a, b }: SceneProps): ReactElement {
  const keys = "QWERTASDFGZXCV".split("");
  return (
    <g>
      <g transform="translate(20 54)">
        {keys.map((k, i) => {
          const row = i < 5 ? 0 : i < 10 ? 1 : 2;
          const col = i < 5 ? i : i < 10 ? i - 5 : i - 10;
          return (
            <g key={k} transform={`translate(${col * 15 + row * 6} ${row * 14})`}>
              <rect width={12.6} height={11} rx={2.4} fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.32)" strokeWidth={0.7} />
              <text x={6.3} y={8} textAnchor="middle" fontSize={6} fontWeight={700} fill="rgba(255,255,255,0.7)">
                {k}
              </text>
            </g>
          );
        })}
      </g>
      <g transform="translate(112 34)">
        <path d="M-22 8 A22 22 0 0 1 22 8" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth={5} strokeLinecap="round" />
        <path d="M-22 8 A22 22 0 0 1 10 -12" fill="none" stroke={a} strokeWidth={5} strokeLinecap="round" />
        <line x1={0} y1={8} x2={9} y2={-8} stroke={W} strokeWidth={2.4} strokeLinecap="round" />
        <circle r={3} fill={W} />
      </g>
      <text x={112} y={58} textAnchor="middle" fontSize={11} fontWeight={800} fill={b}>
        98 WPM
      </text>
    </g>
  );
}

/* ---------------- 珠玑妙算 ---------------- */

export function MastermindScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={28} y={22} width={104} height={56} rx={8} fill="rgba(255,255,255,0.1)" stroke="rgba(255,255,255,0.3)" strokeWidth={1.2} />
      {[0, 1, 2].map((row) => (
        <g key={row} transform={`translate(38 ${32 + row * 16})`}>
          {[a, W, b, a].map((c, i) => (
            <circle key={i} cx={i * 16} cy={0} r={5.6} fill={row === 0 ? c : "rgba(255,255,255,0.22)"} stroke="rgba(255,255,255,0.3)" strokeWidth={0.7} />
          ))}
          {[0, 1, 2, 3].map((i) => (
            <circle
              key={`h${i}`}
              cx={74 + (i % 2) * 7}
              cy={(i < 2 ? -3 : 3)}
              r={2.2}
              fill={i < 2 ? a : "rgba(255,255,255,0.45)"}
            />
          ))}
        </g>
      ))}
    </g>
  );
}
