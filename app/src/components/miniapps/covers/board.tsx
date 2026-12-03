import type { ReactElement } from "react";

/**
 * 小程序封面插画：棋牌 / 桌游 / 派对类。
 *
 * 统一画风：16:10 画布、扁平色块、白色主体 + 游戏主色点缀、底部一层柔和投影。
 * 每款游戏一张独立场景，不共用通用底图，保证卡片列表里一眼能认出玩法。
 */

export type SceneProps = { a: string; b: string };

const ink = "#0b0d12";
const W = "#f7f8fb";
const shadow = (cx = 80, cy = 86, rx = 34) => (
  <ellipse cx={cx} cy={cy} rx={rx} ry={5} fill="rgba(0,0,0,0.32)" />
);

/* ---------------- 扫雷 ---------------- */

export function MinesweeperScene({ a }: SceneProps): ReactElement {
  const cells = [
    "n", "o", "n", "n",
    "n", "f", "n", "n",
    "o", "o", "n", "m",
    "n", "n", "o", "n",
  ];
  return (
    <g>
      {shadow(80, 88, 40)}
      <g transform="translate(44 20) rotate(-5 36 30)">
        {cells.map((kind, i) => {
          const x = (i % 4) * 19;
          const y = Math.floor(i / 4) * 19;
          const revealed = kind === "o";
          return (
            <g key={i}>
              <rect
                x={x}
                y={y}
                width={16}
                height={16}
                rx={3}
                fill={revealed ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.16)"}
                stroke="rgba(255,255,255,0.28)"
                strokeWidth={0.8}
              />
              {kind === "f" ? (
                <g>
                  <rect x={x + 8.4} y={y + 4} width={1.4} height={9} fill={W} />
                  <path d={`M${x + 9.4} ${y + 4.4} l6 2.4 -6 2.4 z`} fill={a} />
                </g>
              ) : null}
              {kind === "m" ? (
                <g fill={ink} opacity={0.9}>
                  <circle cx={x + 8} cy={y + 8} r={3.6} />
                  <rect x={x + 7.2} y={y + 1.6} width={1.6} height={12.8} rx={0.8} />
                  <rect x={x + 1.6} y={y + 7.2} width={12.8} height={1.6} rx={0.8} />
                </g>
              ) : null}
              {kind === "n" ? null : null}
            </g>
          );
        })}
      </g>
    </g>
  );
}

/* ---------------- 五子棋 ---------------- */

export function GomokuScene({ a }: SceneProps): ReactElement {
  const lines = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const stones = [
    [1, 1], [2, 2], [3, 3], [4, 4], [5, 5],
    [2, 1], [3, 2], [4, 3], [1, 2], [2, 3],
  ];
  return (
    <g>
      <g opacity={0.42} stroke={W} strokeWidth={0.7}>
        {lines.map((n) => (
          <line key={`h${n}`} x1={26} y1={12 + n * 8.2} x2={134} y2={12 + n * 8.2} />
        ))}
        {lines.map((n) => (
          <line key={`v${n}`} x1={26 + n * 13.5} y1={12} x2={26 + n * 13.5} y2={78} />
        ))}
      </g>
      {stones.map(([c, r], i) => {
        const black = i < 5;
        return (
          <circle
            key={i}
            cx={33.5 + c * 13.5}
            cy={19.5 + r * 8.2}
            r={4.4}
            fill={black ? ink : W}
            stroke={black ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.25)"}
            strokeWidth={0.7}
          />
        );
      })}
      <circle cx={96.5} cy={44.5} r={7.6} fill="none" stroke={a} strokeWidth={1.2} opacity={0.9}>
        <animate attributeName="r" values="6.5;8.5;6.5" dur="2.4s" repeatCount="indefinite" />
      </circle>
    </g>
  );
}

/* ---------------- 国际象棋 ---------------- */

export function ChessScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      {shadow(82, 82, 42)}
      <g transform="translate(26 46) rotate(-8)">
        {[0, 1, 2, 3, 4, 5].map((i) =>
          [0, 1, 2].map((j) => (
            <rect
              key={`${i}-${j}`}
              x={i * 12}
              y={j * 12}
              width={12}
              height={12}
              fill={(i + j) % 2 ? "rgba(255,255,255,0.34)" : "rgba(255,255,255,0.08)"}
            />
          )),
        )}
      </g>
      <g transform="translate(74 18)" fill={W}>
        {/* 马的剪影 */}
        <path d="M14 52 C14 40 20 34 28 31 L26 24 L31 27 L35 21 L37 27 C48 30 54 40 54 52 Z" />
        <path d="M26 24 L30 12 L34 18 Z" />
        <circle cx={39} cy={33} r={2} fill={ink} />
        <rect x={12} y={50} width={44} height={5} rx={2} />
      </g>
      <circle cx={120} cy={30} r={6.5} fill={a} opacity={0.9} />
    </g>
  );
}

/* ---------------- 井字棋 ---------------- */

export function TicTacToeScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g stroke={W} strokeWidth={2.4} strokeLinecap="round" opacity={0.75}>
        <line x1={62} y1={20} x2={62} y2={80} />
        <line x1={98} y1={20} x2={98} y2={80} />
        <line x1={44} y1={40} x2={116} y2={40} />
        <line x1={44} y1={60} x2={116} y2={60} />
      </g>
      <g stroke={a} strokeWidth={4} strokeLinecap="round">
        <line x1={50} y1={26} x2={56} y2={34} />
        <line x1={56} y1={26} x2={50} y2={34} />
        <line x1={104} y1={46} x2={110} y2={54} />
        <line x1={110} y1={46} x2={104} y2={54} />
        <line x1={74} y1={66} x2={80} y2={74} />
        <line x1={80} y1={66} x2={74} y2={74} />
      </g>
      <g stroke={W} strokeWidth={4} fill="none">
        <circle cx={86} cy={30} r={5} />
        <circle cx={68} cy={50} r={5} />
        <circle cx={104} cy={70} r={5} />
      </g>
    </g>
  );
}

/* ---------------- 四子棋 ---------------- */

export function ConnectFourScene({ a, b }: SceneProps): ReactElement {
  const rows = [0, 1, 2, 3];
  const cols = [0, 1, 2, 3, 4];
  const filled: Record<string, string> = {
    "0-2": b, "0-3": a, "1-2": a, "1-3": b, "2-1": b, "2-2": b, "2-3": a,
    "3-0": a, "3-1": a, "3-2": b, "3-3": a,
  };
  return (
    <g>
      <g transform="translate(38 14)">
        <rect width={84} height={72} rx={8} fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.3)" strokeWidth={1.2} />
        {rows.map((r) =>
          cols.map((c) => (
            <circle
              key={`${r}-${c}`}
              cx={12 + c * 15}
              cy={14 + r * 15}
              r={5.6}
              fill={filled[`${r}-${c}`] ?? "rgba(0,0,0,0.32)"}
            />
          )),
        )}
        <circle cx={12 + 2 * 15} cy={14 - 9} r={5.6} fill={a} opacity={0.55} />
      </g>
    </g>
  );
}

/* ---------------- 黑白棋 ---------------- */

export function ReversiScene(): ReactElement {
  const cells = [0, 1, 2, 3, 4, 5];
  const black = ["2-3", "3-2", "3-3", "4-3"];
  const white = ["2-2", "3-4", "2-4", "4-2"];
  return (
    <g transform="translate(46 12)">
      {cells.map((r) =>
        cells.map((c) => (
          <rect
            key={`${r}-${c}`}
            x={c * 11.3}
            y={r * 11.3}
            width={11.3}
            height={11.3}
            fill={(r + c) % 2 ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.05)"}
          />
        )),
      )}
      {black.map((k) => {
        const [r, c] = k.split("-").map(Number);
        return <circle key={k} cx={c * 11.3 + 5.6} cy={r * 11.3 + 5.6} r={4} fill={ink} />;
      })}
      {white.map((k) => {
        const [r, c] = k.split("-").map(Number);
        return <circle key={k} cx={c * 11.3 + 5.6} cy={r * 11.3 + 5.6} r={4} fill={W} />;
      })}
      {/* 正在翻面的一颗：半黑半白 */}
      <g>
        <circle cx={2 * 11.3 + 5.6} cy={3 * 11.3 + 5.6} r={4} fill={W} />
        <path
          d={`M${2 * 11.3 + 5.6} ${3 * 11.3 + 1.6} a4 4 0 0 1 0 8 z`}
          fill={ink}
        />
      </g>
    </g>
  );
}

/* ---------------- 跳棋 / 国际跳棋 ---------------- */

export function CheckersScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      {shadow(80, 84, 38)}
      <g transform="translate(34 34)">
        {[0, 1, 2, 3, 4, 5].map((i) =>
          [0, 1, 2, 3, 4, 5].map((j) => (
            <rect
              key={`${i}-${j}`}
              x={i * 12}
              y={j * 12}
              width={12}
              height={12}
              fill={(i + j) % 2 ? "rgba(255,255,255,0.3)" : "rgba(0,0,0,0.22)"}
            />
          )),
        )}
        {[1, 3].map((i) => (
          <g key={i}>
            <rect
              x={i * 12 + 1}
              y={3 * 12 + 1}
              width={10}
              height={10}
              rx={5}
              fill={W}
              stroke="rgba(0,0,0,0.3)"
              strokeWidth={0.8}
            />
            <rect
              x={i * 12 + 1}
              y={3 * 12 - 2}
              width={10}
              height={10}
              rx={5}
              fill={W}
              stroke="rgba(0,0,0,0.3)"
              strokeWidth={0.8}
            />
          </g>
        ))}
        {[0, 2, 4].map((i) => (
          <rect
            key={i}
            x={i * 12 + 1}
            y={5 * 12 + 1}
            width={10}
            height={10}
            rx={5}
            fill={a}
            stroke="rgba(0,0,0,0.25)"
            strokeWidth={0.8}
          />
        ))}
      </g>
    </g>
  );
}

/* ---------------- 点格棋 ---------------- */

export function DotsScene({ a }: SceneProps): ReactElement {
  const n = 4;
  return (
    <g>
      {[0, 1, 2, 3].map((r) =>
        [0, 1, 2, 3].map((c) => (
          <circle key={`${r}-${c}`} cx={40 + c * 26} cy={24 + r * 18} r={2.4} fill="rgba(255,255,255,0.55)" />
        )),
      )}
      <g stroke={a} strokeWidth={2.4} strokeLinecap="round" fill="none">
        <line x1={40} y1={24} x2={92} y2={24} />
        <line x1={92} y1={24} x2={92} y2={42} />
        <line x1={66} y1={42} x2={118} y2={42} />
        <line x1={66} y1={60} x2={92} y2={60} />
        <line x1={66} y1={42} x2={66} y2={60} />
      </g>
      <rect x={66} y={24} width={26} height={18} fill="rgba(255,255,255,0.12)" stroke={a} strokeWidth={1} />
      <text x={79} y={37} textAnchor="middle" fontSize={11} fontWeight={700} fill={a}>
        1
      </text>
    </g>
  );
}

/* ---------------- 斗兽棋 ---------------- */

export function JungleScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g transform="translate(32 14)" opacity={0.9}>
        {[0, 1, 2, 3].map((r) =>
          [0, 1, 2, 3].map((c) => (
            <rect
              key={`${r}-${c}`}
              x={r * 24}
              y={c * 18}
              width={24}
              height={18}
              fill={(r + c) % 2 ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.2)"}
              stroke="rgba(255,255,255,0.28)"
              strokeWidth={0.7}
            />
          )),
        )}
      </g>
      {/* 老虎头 */}
      <g transform="translate(84 26)">
        <circle cx={0} cy={0} r={15} fill={a} />
        <path d="M-12 -12 L-16 -22 L-5 -16 Z" fill={a} />
        <path d="M12 -12 L16 -22 L5 -16 Z" fill={a} />
        <path d="M-6 -3 L6 -3 L0 6 Z" fill={ink} opacity={0.75} />
        <circle cx={-6} cy={-6} r={2} fill={ink} />
        <circle cx={6} cy={-6} r={2} fill={ink} />
        <path d="M-9 -14 l3 5 M9 -14 l-3 5 M0 -15 v4" stroke={ink} strokeWidth={1.6} strokeLinecap="round" opacity={0.7} />
      </g>
      <circle cx={122} cy={64} r={6} fill={W} opacity={0.9} />
    </g>
  );
}

/* ---------------- 帝国反击 ---------------- */

export function EmpireStrikesScene({ a, b }: SceneProps): ReactElement {
  const stars = [
    [18, 14], [40, 26], [132, 18], [146, 40], [26, 62], [120, 74], [62, 12], [100, 20],
  ];
  return (
    <g>
      {stars.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 1.4 : 0.9} fill={W} opacity={0.7} />
      ))}
      <g fill="none" stroke={a} strokeWidth={1.2} opacity={0.85}>
        <polygon points="80,22 102,35 102,61 80,74 58,61 58,35" />
        <polygon points="80,34 92,41 92,55 80,62 68,55 68,41" opacity={0.5} />
      </g>
      <g transform="translate(64 40) rotate(-12)" fill={W}>
        <path d="M0 10 L10 4 L22 4 L30 10 L22 12 L10 12 Z" />
        <path d="M6 12 L2 20 L8 16 Z" />
        <path d="M22 12 L26 20 L20 16 Z" />
      </g>
      <g stroke={b} strokeWidth={1.6} strokeLinecap="round" opacity={0.9}>
        <line x1={34} y1={30} x2={58} y2={40} />
        <line x1={126} y1={56} x2={102} y2={48} />
      </g>
    </g>
  );
}

/* ---------------- 海战棋 ---------------- */

export function BattleshipScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <g transform="translate(36 16)" stroke="rgba(255,255,255,0.3)" strokeWidth={0.7}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i}>
            <line x1={i * 15} y1={0} x2={i * 15} y2={66} />
            <line x1={0} y1={i * 11} x2={75} y2={i * 11} />
          </g>
        ))}
      </g>
      {/* 战舰 */}
      <g transform="translate(46 46)">
        <path d="M0 8 L6 0 L34 0 L40 8 Z" fill={W} />
        <rect x={8} y={-8} width={8} height={8} rx={1.5} fill="rgba(255,255,255,0.85)" />
        <rect x={20} y={-5} width={5} height={5} rx={1} fill={a} />
        <rect x={0} y={8} width={40} height={4} rx={2} fill="rgba(255,255,255,0.6)" />
      </g>
      {/* 命中标记 */}
      <g transform="translate(104 34)" strokeWidth={2.6} stroke={a} strokeLinecap="round">
        <line x1={-7} y1={-7} x2={7} y2={7} />
        <line x1={7} y1={-7} x2={-7} y2={7} />
      </g>
      <circle cx={104} cy={34} r={12} fill="none" stroke={a} strokeWidth={1.2} opacity={0.6} />
    </g>
  );
}

/* ---------------- 播棋 ---------------- */

export function MancalaScene({ a }: SceneProps): ReactElement {
  const seeds = [
    [66, 44], [72, 40], [78, 46], [70, 52], [84, 42], [88, 50], [76, 38], [92, 46],
  ];
  return (
    <g>
      {shadow(80, 78, 46)}
      <rect x={28} y={30} width={104} height={38} rx={18} fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.4)" strokeWidth={1.4} />
      <circle cx={42} cy={49} r={10} fill="rgba(0,0,0,0.3)" stroke={a} strokeWidth={1.2} />
      <circle cx={118} cy={49} r={10} fill="rgba(0,0,0,0.3)" stroke={a} strokeWidth={1.2} />
      {[0, 1, 2, 3, 4].map((i) => (
        <circle key={`t${i}`} cx={62 + i * 13} cy={40} r={5} fill="rgba(0,0,0,0.28)" />
      ))}
      {[0, 1, 2, 3, 4].map((i) => (
        <circle key={`b${i}`} cx={62 + i * 13} cy={58} r={5} fill="rgba(0,0,0,0.28)" />
      ))}
      {seeds.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={1.8} fill={a} />
      ))}
    </g>
  );
}

/* ---------------- 麻将 ---------------- */

export function MahjongScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      {shadow(80, 86, 42)}
      <g transform="translate(40 24)">
        <rect x={6} y={12} width={30} height={44} rx={4} fill="rgba(255,255,255,0.35)" />
        <rect x={14} y={6} width={30} height={44} rx={4} fill="rgba(255,255,255,0.55)" />
        <g transform="translate(22 0)">
          <rect width={30} height={44} rx={4} fill={W} />
          <rect y={36} width={30} height={8} rx={3} fill="rgba(0,0,0,0.08)" />
          <text x={15} y={26} textAnchor="middle" fontSize={20} fontWeight={800} fill={a}>
            中
          </text>
        </g>
        <g transform="translate(74 10)">
          <rect width={26} height={38} rx={4} fill="rgba(255,255,255,0.8)" />
          {[0, 1, 2].map((i) => (
            <g key={i} stroke="#2f7d5b" strokeWidth={2} strokeLinecap="round">
              <line x1={9} y1={10 + i * 10} x2={9} y2={18 + i * 10} />
              <line x1={17} y1={10 + i * 10} x2={17} y2={18 + i * 10} />
            </g>
          ))}
        </g>
      </g>
    </g>
  );
}

/* ---------------- 汉诺塔 ---------------- */

export function HanoiScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={30} y={76} width={100} height={6} rx={3} fill="rgba(255,255,255,0.5)" />
      {[48, 80, 112].map((x) => (
        <rect key={x} x={x - 1.6} y={30} width={3.2} height={46} rx={1.6} fill="rgba(255,255,255,0.45)" />
      ))}
      {[30, 22, 14].map((w, i) => (
        <rect
          key={w}
          x={48 - w / 2}
          y={70 - i * 9}
          width={w}
          height={8}
          rx={4}
          fill={i === 2 ? b : W}
          opacity={i === 2 ? 0.95 : 0.9}
        />
      ))}
      {[24, 16].map((w, i) => (
        <rect key={w} x={112 - w / 2} y={70 - i * 9} width={w} height={8} rx={4} fill={a} opacity={0.85} />
      ))}
    </g>
  );
}

/* ---------------- 塔防 ---------------- */

export function TowerDefenseScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <path
        d="M14 76 C40 76 34 54 58 54 S76 34 100 34 S132 44 148 30"
        fill="none"
        stroke="rgba(255,255,255,0.3)"
        strokeWidth={8}
        strokeLinecap="round"
      />
      <path
        d="M14 76 C40 76 34 54 58 54 S76 34 100 34 S132 44 148 30"
        fill="none"
        stroke="rgba(255,255,255,0.65)"
        strokeWidth={2}
        strokeDasharray="5 5"
        strokeLinecap="round"
      />
      {[[46, 62], [88, 46], [124, 52]].map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <circle r={12} fill={a} opacity={0.14} />
          <rect x={-7} y={-7} width={14} height={14} rx={3} fill={W} />
          <rect x={-2.5} y={-11} width={5} height={5} rx={1} fill={a} />
        </g>
      ))}
      <circle cx={100} cy={34} r={3.4} fill={a} />
      <circle cx={58} cy={54} r={3.4} fill={W} opacity={0.8} />
    </g>
  );
}

/* ---------------- 地铁 ---------------- */

export function MetroScene({ a, b }: SceneProps): ReactElement {
  return (
    <g strokeLinecap="round" fill="none">
      <path d="M12 34 C48 34 56 52 88 52 S132 44 150 44" stroke={a} strokeWidth={3} opacity={0.9} />
      <path d="M16 70 C44 70 58 40 92 40 S126 66 148 66" stroke={b} strokeWidth={3} opacity={0.85} />
      <path d="M74 16 C74 40 84 50 84 84" stroke="rgba(255,255,255,0.7)" strokeWidth={2.4} />
      {[[30, 34], [62, 46], [112, 46], [40, 62], [104, 48], [84, 30], [84, 68]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={3.2} fill={ink} stroke={W} strokeWidth={1.8} />
      ))}
      <circle cx={84} cy={46} r={6.5} fill={ink} stroke={W} strokeWidth={2.4} />
    </g>
  );
}

/* ---------------- 田园小镇 ---------------- */

export function TilevilleScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      {[[80, 26], [48, 52], [112, 52], [80, 74]].map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <path d="M0 -14 L16 -6 L0 2 L-16 -6 Z" fill={i === 0 ? a : "rgba(255,255,255,0.4)"} />
          <path d="M-16 -6 L0 2 L0 18 L-16 10 Z" fill="rgba(0,0,0,0.22)" />
          <path d="M16 -6 L0 2 L0 18 L16 10 Z" fill="rgba(255,255,255,0.18)" />
        </g>
      ))}
      <g transform="translate(80 16)">
        <path d="M-9 0 L0 -9 L9 0 Z" fill="#e8533f" />
        <rect x={-6} y={0} width={12} height={9} fill={W} />
        <rect x={-1.5} y={4} width={3} height={5} fill="rgba(0,0,0,0.35)" />
      </g>
    </g>
  );
}

/* ---------------- 斗地主 ---------------- */

export function DoudizhuScene({ a, b }: SceneProps): ReactElement {
  const card = (x: number, rot: number, rank: string, suit: string, color: string) => (
    <g transform={`translate(${x} 0) rotate(${rot})`}>
      <rect width={30} height={44} rx={4} fill={W} stroke="rgba(0,0,0,0.18)" strokeWidth={0.8} />
      <text x={4} y={12} fontSize={11} fontWeight={800} fill={color}>
        {rank}
      </text>
      <text x={15} y={32} textAnchor="middle" fontSize={16} fill={color}>
        {suit}
      </text>
    </g>
  );
  return (
    <g>
      {shadow(80, 86, 40)}
      <g transform="translate(38 30)">
        {card(0, -16, "K", "♠", ink)}
        {card(16, -6, "A", "♥", "#e0364a")}
        {card(32, 6, "2", "♣", ink)}
        {card(48, 16, "王", "★", a)}
      </g>
      <g transform="translate(112 24)" fill={b} opacity={0.9}>
        <circle r={9} />
        <text y={4} textAnchor="middle" fontSize={10} fontWeight={800} fill={ink}>
          地主
        </text>
      </g>
      <circle cx={40} cy={26} r={3} fill={W} opacity={0.6} />
    </g>
  );
}

/* ---------------- UNO ---------------- */

export function UnoScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      {shadow(80, 88, 40)}
      <g transform="translate(44 24)">
        <g transform="rotate(-14 15 28)">
          <rect width={34} height={52} rx={5} fill="#e23b3b" stroke={W} strokeWidth={2} />
          <ellipse cx={17} cy={26} rx={13} ry={17} fill="none" stroke={W} strokeWidth={2} />
          <text x={17} y={33} textAnchor="middle" fontSize={18} fontWeight={800} fill={W}>
            7
          </text>
        </g>
        <g transform="translate(26 6) rotate(2 17 26)">
          <rect width={34} height={52} rx={5} fill={b} stroke={W} strokeWidth={2} />
          <g transform="translate(17 26)">
            {["#e23b3b", "#f2c53d", "#3fa65b", "#2f7fd6"].map((c, i) => (
              <path
                key={c}
                d="M0 0 L-9 -9 A12.7 12.7 0 0 1 0 -13.5 Z"
                fill={c}
                transform={`rotate(${i * 90})`}
              />
            ))}
          </g>
        </g>
        <g transform="translate(52 12) rotate(16 17 26)">
          <rect width={34} height={52} rx={5} fill="#2f7fd6" stroke={W} strokeWidth={2} />
          <text x={17} y={24} textAnchor="middle" fontSize={13} fontWeight={800} fill={W}>
            ↺
          </text>
          <text x={17} y={40} textAnchor="middle" fontSize={9} fontWeight={700} fill={W}>
            UNO
          </text>
        </g>
      </g>
      <circle cx={120} cy={30} r={8} fill={a} opacity={0.85} />
    </g>
  );
}

/* ---------------- 21 点 ---------------- */

export function BlackjackScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <path d="M18 78 A62 62 0 0 1 142 78" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth={10} />
      <g transform="translate(50 34)">
        <g transform="rotate(-10 15 22)">
          <rect width={30} height={44} rx={4} fill={W} />
          <text x={4} y={12} fontSize={10} fontWeight={800} fill={ink}>A</text>
          <text x={15} y={30} textAnchor="middle" fontSize={16} fill={ink}>♠</text>
        </g>
        <g transform="translate(18 4) rotate(8 15 22)">
          <rect width={30} height={44} rx={4} fill={W} />
          <text x={4} y={12} fontSize={10} fontWeight={800} fill="#e0364a">K</text>
          <text x={15} y={30} textAnchor="middle" fontSize={16} fill="#e0364a">♥</text>
        </g>
      </g>
      <g transform="translate(112 60)">
        {[0, 1, 2].map((i) => (
          <ellipse key={i} cx={0} cy={-i * 4.5} rx={11} ry={4} fill={i === 2 ? a : W} opacity={i === 2 ? 1 : 0.85} />
        ))}
      </g>
      <text x={80} y={20} textAnchor="middle" fontSize={14} fontWeight={800} fill={W} opacity={0.85}>
        21
      </text>
    </g>
  );
}

/* ---------------- 德州扑克 / 王炸 ---------------- */

export function JokerPokerScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      {shadow(80, 88, 38)}
      <g transform="translate(44 26)">
        <g transform="rotate(-12 15 24)">
          <rect width={30} height={46} rx={4} fill="rgba(255,255,255,0.4)" />
        </g>
        <g transform="translate(12 2) rotate(-4 15 24)">
          <rect width={30} height={46} rx={4} fill="rgba(255,255,255,0.65)" />
        </g>
        <g transform="translate(24 6) rotate(4 15 24)">
          <rect width={32} height={48} rx={4} fill={W} stroke="rgba(0,0,0,0.15)" />
          <text x={16} y={22} textAnchor="middle" fontSize={9} fontWeight={800} fill={a}>
            JOKER
          </text>
          <g transform="translate(16 32)">
            <path d="M-6 6 L-6 -2 A6 6 0 0 1 6 -2 L6 6 Z" fill={a} />
            <circle cx={-5} cy={-8} r={2} fill={a} />
            <circle cx={5} cy={-8} r={2} fill={a} />
            <circle cy={-12} r={2} fill={a} />
          </g>
        </g>
      </g>
      <g transform="translate(116 34)" fill={a} opacity={0.85}>
        <circle cx={0} cy={-8} r={3} />
        <circle cx={-8} cy={4} r={3} />
        <circle cx={8} cy={4} r={3} />
        <circle cx={0} cy={0} r={3} />
      </g>
    </g>
  );
}

/* ---------------- 接龙 ---------------- */

export function KlondikeScene({ a }: SceneProps): ReactElement {
  const card = (x: number, y: number, face: boolean, rank = "A") => (
    <g transform={`translate(${x} ${y})`}>
      <rect width={19} height={27} rx={3} fill={face ? W : "rgba(255,255,255,0.22)"} stroke="rgba(255,255,255,0.45)" strokeWidth={0.7} />
      {face ? (
        <text x={3} y={9} fontSize={7.5} fontWeight={800} fill={rank === "A" ? a : ink}>
          {rank}
        </text>
      ) : null}
    </g>
  );
  return (
    <g>
      <g transform="translate(30 24)">
        {card(0, 0, false)}
        {card(22, 0, false)}
        {card(44, 0, true, "K")}
        {card(44, 12, true, "Q")}
        {card(44, 24, true, "J")}
        {card(44, 36, true, "10")}
      </g>
      <g transform="translate(104 24)">
        {card(0, 0, false)}
        {card(22, 0, false)}
        {card(0, 32, true, "A")}
      </g>
      <path d="M96 30 L102 34 L96 38" fill="none" stroke={W} strokeWidth={1.6} opacity={0.6} />
    </g>
  );
}

/* ---------------- 狼人杀 ---------------- */

export function WerewolfScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <circle cx={116} cy={24} r={13} fill="rgba(255,255,255,0.9)" />
      <circle cx={110} cy={20} r={11} fill={ink} opacity={0.18} />
      <g transform="translate(74 44)" fill={ink}>
        <path d="M-26 6 C-26 -12 -14 -22 0 -22 C14 -22 26 -12 26 6 L18 30 C10 38 -10 38 -18 30 Z" opacity={0.92} />
        <path d="M-24 -14 L-30 -32 L-12 -24 Z" />
        <path d="M24 -14 L30 -32 L12 -24 Z" />
      </g>
      <g fill={a}>
        <ellipse cx={-8} cy={-2} rx={3.4} ry={2.2} transform="rotate(-12 -8 -2)" />
        <ellipse cx={8} cy={-2} rx={3.4} ry={2.2} transform="rotate(12 8 -2)" />
        <path d="M-5 12 L5 12 L0 18 Z" />
      </g>
      <g stroke="rgba(255,255,255,0.45)" strokeWidth={2} strokeLinecap="round">
        <line x1={30} y1={78} x2={30} y2={58} />
        <line x1={44} y1={80} x2={44} y2={64} />
        <line x1={136} y1={80} x2={136} y2={62} />
      </g>
    </g>
  );
}

/* ---------------- 谁是卧底 ---------------- */

export function UndercoverScene({ a }: SceneProps): ReactElement {
  const mask = (x: number, y: number, rot: number, color: string, flip: boolean) => (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      <path
        d="M-18 -6 C-18 -16 -8 -20 0 -20 C8 -20 18 -16 18 -6 C18 4 10 16 0 16 C-10 16 -18 4 -18 -6 Z"
        fill={color}
      />
      <ellipse cx={-7} cy={-6} rx={4} ry={2.6} fill={ink} opacity={flip ? 0.85 : 0.5} />
      <ellipse cx={7} cy={-6} rx={4} ry={2.6} fill={ink} opacity={flip ? 0.85 : 0.5} />
      <path d={flip ? "M-6 6 Q0 2 6 6" : "M-6 4 Q0 10 6 4"} fill="none" stroke={ink} strokeWidth={1.6} strokeLinecap="round" />
    </g>
  );
  return (
    <g>
      {mask(54, 44, -10, "rgba(255,255,255,0.75)", false)}
      {mask(100, 50, 8, a, true)}
      <g transform="translate(78 22)" fill={W} opacity={0.8}>
        <path d="M-14 0 L0 -8 L14 0 Z" />
        <rect x={-8} y={0} width={16} height={5} rx={2} />
      </g>
    </g>
  );
}

/* ---------------- 你画我猜 ---------------- */

export function DrawGuessScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      <rect x={26} y={20} width={76} height={54} rx={6} fill="rgba(255,255,255,0.92)" transform="rotate(-4 64 47)" />
      <g transform="rotate(-4 64 47)" stroke={ink} strokeWidth={2.4} fill="none" strokeLinecap="round">
        <path d="M38 60 C44 40 52 62 60 48 S74 34 82 52" />
        <circle cx={90} cy={32} r={5} stroke={b} strokeWidth={2} />
      </g>
      <g transform="translate(96 40) rotate(38)" fill={W}>
        <rect width={8} height={44} rx={1.6} transform="translate(0 -22)" />
        <path d="M0 -22 L4 -30 L8 -22 Z" fill={a} />
      </g>
      <g transform="translate(30 82)">
        {["rgba(255,255,255,0.35)", "#e0364a", "#f2c53d", "#3fa65b", "#2f7fd6"].map((c, i) => (
          <circle key={i} cx={i * 12} cy={0} r={3.4} fill={c} opacity={i === 0 ? 0.5 : 0.95} />
        ))}
      </g>
    </g>
  );
}

/* ---------------- 知识问答 ---------------- */

export function TriviaScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      <path
        d="M34 26 C34 16 46 10 58 10 C72 10 82 18 82 28 C82 38 72 40 68 46 L56 46 C54 38 64 36 64 30 C64 25 58 23 54 26 L48 32 Z"
        fill={W}
        opacity={0.92}
      />
      <circle cx={62} cy={54} r={4.6} fill={a} />
      <g>
        {[["A", 100], ["B", 104], ["C", 108]].map(([label, x], i) => (
          <g key={label} transform={`translate(${x} ${24 + i * 18})`}>
            <rect width={38} height={13} rx={6.5} fill="rgba(255,255,255,0.22)" stroke={i === 1 ? a : "rgba(255,255,255,0.35)"} strokeWidth={1.2} />
            <text x={7} y={9.6} fontSize={8} fontWeight={800} fill={i === 1 ? a : W}>
              {label}
            </text>
            <rect x={15} y={5} width={18} height={3} rx={1.5} fill="rgba(255,255,255,0.5)" />
          </g>
        ))}
      </g>
      <circle cx={126} cy={74} r={7} fill={b} opacity={0.75} />
    </g>
  );
}

/* ---------------- Bingo ---------------- */

export function BingoScene({ a }: SceneProps): ReactElement {
  const nums = [7, 14, 23, 31, 45, 2, 19, 28, 36, 50];
  return (
    <g>
      <g transform="translate(40 16)">
        <rect width={62} height={68} rx={5} fill={W} />
        <text x={31} y={12} textAnchor="middle" fontSize={8} fontWeight={800} fill={a}>
          BINGO
        </text>
        {Array.from({ length: 5 }, (_, r) =>
          Array.from({ length: 5 }, (_, c) => (
            <g key={`${r}-${c}`}>
              <rect x={4 + c * 11} y={16 + r * 10} width={9.6} height={8.6} rx={1.4} fill="rgba(0,0,0,0.06)" />
              <text x={8.8 + c * 11} y={22.6 + r * 10} textAnchor="middle" fontSize={5} fill={ink}>
                {nums[(r * 5 + c) % nums.length]}
              </text>
            </g>
          )),
        )}
        <circle cx={4 + 2 * 11 + 4.8} cy={16 + 2 * 10 + 4.3} r={7} fill={a} opacity={0.85} />
      </g>
      <circle cx={120} cy={28} r={10} fill={W} />
      <text x={120} y={32} textAnchor="middle" fontSize={9} fontWeight={800} fill={a}>
        42
      </text>
    </g>
  );
}

/* ---------------- 老虎机 ---------------- */

export function LuckySlotsScene({ a, b }: SceneProps): ReactElement {
  return (
    <g>
      {shadow(78, 86, 34)}
      <rect x={40} y={18} width={72} height={54} rx={8} fill="rgba(255,255,255,0.18)" stroke="rgba(255,255,255,0.4)" strokeWidth={1.4} />
      <rect x={48} y={26} width={56} height={30} rx={5} fill={ink} opacity={0.55} />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x={51 + i * 18.5} y={29} width={15.5} height={24} rx={3} fill="rgba(255,255,255,0.14)" />
          <text x={58.7 + i * 18.5} y={46} textAnchor="middle" fontSize={16} fontWeight={800} fill={i === 1 ? b : a}>
            7
          </text>
        </g>
      ))}
      <rect x={48} y={60} width={32} height={6} rx={3} fill={a} opacity={0.9} />
      <g transform="translate(116 20)">
        <rect x={-2} y={0} width={4} height={30} rx={2} fill={W} />
        <circle cy={-2} r={5} fill={b} />
      </g>
    </g>
  );
}

/* ---------------- 剪绳子 ---------------- */

export function CutRopeScene({ a }: SceneProps): ReactElement {
  return (
    <g>
      <path d="M80 8 C78 26 74 34 74 44" stroke="rgba(255,255,255,0.75)" strokeWidth={2.4} fill="none" strokeDasharray="3 3" />
      <circle cx={74} cy={56} r={13} fill={a} />
      <circle cx={70} cy={52} r={3} fill="rgba(255,255,255,0.55)" />
      <g transform="translate(96 34) rotate(-24)">
        <path d="M0 0 L18 8" stroke={W} strokeWidth={2.6} strokeLinecap="round" />
        <path d="M0 14 L18 8" stroke={W} strokeWidth={2.6} strokeLinecap="round" />
        <circle cx={-2} cy={-2} r={4} fill="none" stroke={W} strokeWidth={2.2} />
        <circle cx={-2} cy={16} r={4} fill="none" stroke={W} strokeWidth={2.2} />
      </g>
      <circle cx={44} cy={64} r={8} fill="rgba(255,255,255,0.35)" />
      <text x={44} y={68} textAnchor="middle" fontSize={9} fontWeight={800} fill={W}>
        ★
      </text>
      <circle cx={112} cy={68} r={7} fill="rgba(255,255,255,0.22)" />
    </g>
  );
}
