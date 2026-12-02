import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./bubble.css";

/**
 * 泡泡龙 · 单人经典模式。
 *
 * 棋盘是一张六边形错位网格：偶数行 8 颗，奇数行 7 颗。每次发射后
 * 同色 ≥3 连通消除，失去与顶部连接的泡泡会掉落；每 6 发顶部下压一行，
 * 泡泡越过警戒线就结束。颜色全部固定为糖果色，不依赖外部图片。
 */

const COLS = 8;
const INITIAL_ROWS = 5;
const WAVE_ROWS = 4;
const BUBBLE_RADIUS = 1;
const BUBBLE_SIZE = BUBBLE_RADIUS * 2;
const ROW_HEIGHT = Math.sqrt(3) * BUBBLE_RADIUS;
const WORLD_WIDTH = COLS * BUBBLE_SIZE;
const WORLD_HEIGHT = 21;
const TOP_Y = BUBBLE_RADIUS;
const DEADLINE_Y = 16.2;
const LAUNCHER_X = WORLD_WIDTH / 2;
const LAUNCHER_Y = WORLD_HEIGHT - 2;
const MAX_AIM_ANGLE = (78 * Math.PI) / 180;
const SHOT_SPEED = 32;
const SHOTS_PER_DROP = 6;
const MIN_MATCH = 3;
const POINTS_PER_POP = 10;
const POINTS_PER_DROP = 20;
const MAX_EFFECTS = 90;
const TAU = Math.PI * 2;
const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif';

type Phase = "ready" | "playing" | "paused" | "over";
type Cell = { row: number; col: number };
type Point = { x: number; y: number };
type Row = { phase: 0 | 1; cells: Array<number | null> };
type Shot = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: number;
  age: number;
  trail: Point[];
};
type ThemePalette = {
  backgroundTop: string;
  backgroundBottom: string;
  glow: string;
  grid: string;
  ink: string;
  line: string;
  danger: string;
  launcher: string;
  launcherRim: string;
  trail: string;
  shadow: string;
};
type BurstEffect = {
  kind: "burst";
  x: number;
  y: number;
  color: number;
  age: number;
  life: number;
  seed: number;
};
type FallEffect = {
  kind: "fall";
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: number;
  age: number;
  life: number;
  seed: number;
};
type FloatEffect = {
  kind: "float";
  x: number;
  y: number;
  text: string;
  sub: string;
  tone: "normal" | "combo" | "wave";
  age: number;
  life: number;
};
type Effect = BurstEffect | FallEffect | FloatEffect;
type UiState = {
  phase: Phase;
  score: number;
  shots: number;
  bubbles: number;
  currentColor: number;
  nextColor: number;
  combo: number;
  cleared: number;
  maxCombo: number;
  durationMs: number;
  newBest: boolean;
};
type Match = {
  rows: Row[];
  currentColor: number;
  nextColor: number;
};

const BUBBLE_COLORS = [
  {
    name: "草莓红",
    base: "#ff5d73",
    light: "#ffc9d1",
    dark: "#cf3049",
    glow: "rgba(255, 93, 115, 0.5)",
  },
  {
    name: "蜜橘黄",
    base: "#ffb02e",
    light: "#ffe4a3",
    dark: "#d98200",
    glow: "rgba(255, 176, 46, 0.5)",
  },
  {
    name: "青柠绿",
    base: "#42d17f",
    light: "#bff5d4",
    dark: "#199154",
    glow: "rgba(66, 209, 127, 0.46)",
  },
  {
    name: "汽水青",
    base: "#2fc5df",
    light: "#b9f2fa",
    dark: "#118c9f",
    glow: "rgba(47, 197, 223, 0.46)",
  },
  {
    name: "蓝莓蓝",
    base: "#5b8cff",
    light: "#c8d8ff",
    dark: "#315fc4",
    glow: "rgba(91, 140, 255, 0.5)",
  },
  {
    name: "葡萄紫",
    base: "#b06cff",
    light: "#e3ccff",
    dark: "#7838d4",
    glow: "rgba(176, 108, 255, 0.5)",
  },
] as const;

const ALL_COLORS = BUBBLE_COLORS.map((_, index) => index);

const FALLBACK_PALETTE: ThemePalette = {
  backgroundTop: "#f8fcff",
  backgroundBottom: "#e4edff",
  glow: "rgba(110, 167, 255, 0.22)",
  grid: "rgba(53, 91, 148, 0.09)",
  ink: "#24314d",
  line: "rgba(49, 76, 123, 0.16)",
  danger: "rgba(232, 83, 105, 0.72)",
  launcher: "rgba(255, 255, 255, 0.78)",
  launcherRim: "rgba(45, 75, 130, 0.24)",
  trail: "rgba(59, 109, 200, 0.72)",
  shadow: "rgba(36, 66, 120, 0.22)",
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function randomColor(colorPool: readonly number[]): number {
  if (!colorPool.length) return Math.floor(Math.random() * BUBBLE_COLORS.length);
  return colorPool[Math.floor(Math.random() * colorPool.length)];
}

function colorInfo(index: number) {
  return BUBBLE_COLORS[index] ?? BUBBLE_COLORS[0];
}

function cellKey(row: number, col: number): number {
  return row * COLS + col;
}

function cellCenter(
  rows: readonly Row[],
  row: number,
  col: number,
): Point {
  const phase = rows[row]?.phase ?? 0;
  return {
    x: BUBBLE_RADIUS + col * BUBBLE_SIZE + phase * BUBBLE_RADIUS,
    y: TOP_Y + row * ROW_HEIGHT,
  };
}

function isCellValid(
  rows: readonly Row[],
  row: number,
  col: number,
): boolean {
  if (row < 0 || row >= rows.length) return false;
  if (col < 0 || col >= COLS) return false;
  // 奇数行右侧空出半格，保持六边形错位。
  if (rows[row].phase === 1 && col === COLS - 1) return false;
  return true;
}

function forEachNeighbor(
  rows: readonly Row[],
  row: number,
  col: number,
  visit: (row: number, col: number) => void,
) {
  visit(row, col - 1);
  visit(row, col + 1);
  const phase = rows[row]?.phase ?? 0;
  for (const nextRow of [row - 1, row + 1]) {
    if (nextRow < 0 || nextRow >= rows.length) continue;
    // 所有行严格交替错位；万一阵型被破坏也不会误连。
    if (rows[nextRow].phase === phase) continue;
    visit(nextRow, col - 1 + phase);
    visit(nextRow, col + phase);
  }
}

function createRow(phase: 0 | 1, colorPool: readonly number[]): Row {
  return {
    phase,
    cells: Array.from({ length: COLS }, (_, col) => {
      if (phase === 1 && col === COLS - 1) return null;
      return randomColor(colorPool);
    }),
  };
}

function createMatch(): Match {
  const rows: Row[] = [];
  for (let row = 0; row < INITIAL_ROWS; row += 1) {
    rows.push(createRow((row % 2) as 0 | 1, ALL_COLORS));
  }
  const colors = colorsOnBoard(rows);
  return {
    rows,
    currentColor: randomColor(colors),
    nextColor: randomColor(colors),
  };
}

function createWaveRows(count: number): Row[] {
  return Array.from({ length: count }, (_, row) =>
    createRow((row % 2) as 0 | 1, ALL_COLORS),
  );
}

/** 向下补的空行：棋盘长到最后一排时，下方的空位才刚刚存在。 */
function createEmptyRow(phase: 0 | 1): Row {
  return {
    phase,
    cells: Array.from({ length: COLS }, () => null),
  };
}

function ensureRow(rows: Row[], rowIndex: number): Row {
  while (rows.length <= rowIndex) {
    const last = rows[rows.length - 1];
    const phase: 0 | 1 = last
      ? ((last.phase === 0 ? 1 : 0) as 0 | 1)
      : 0;
    rows.push(createEmptyRow(phase));
  }
  return rows[rowIndex];
}

function countBubbles(rows: readonly Row[]): number {
  let total = 0;
  for (const row of rows) {
    for (const color of row.cells) {
      if (color !== null) total += 1;
    }
  }
  return total;
}

function colorsOnBoard(rows: readonly Row[]): number[] {
  const found = new Set<number>();
  for (const row of rows) {
    for (const color of row.cells) {
      if (color !== null) found.add(color);
    }
  }
  return ALL_COLORS.filter((color) => found.has(color));
}

function collectColorCluster(
  rows: readonly Row[],
  startRow: number,
  startCol: number,
): Cell[] {
  const color = rows[startRow]?.cells[startCol];
  if (color === null || color === undefined) return [];

  const result: Cell[] = [];
  const seen = new Set<number>();
  const stack: Cell[] = [{ row: startRow, col: startCol }];
  seen.add(cellKey(startRow, startCol));

  while (stack.length) {
    const cell = stack.pop();
    if (!cell) continue;
    result.push(cell);
    forEachNeighbor(rows, cell.row, cell.col, (row, col) => {
      if (!isCellValid(rows, row, col)) return;
      if (seen.has(cellKey(row, col))) return;
      if (rows[row].cells[col] !== color) return;
      seen.add(cellKey(row, col));
      stack.push({ row, col });
    });
  }
  return result;
}

/** 从第一行往下做一次连通遍历，没有被访问到的泡泡就是悬空的。 */
function collectFloatingBubbles(rows: readonly Row[]): Cell[] {
  const seen = new Set<number>();
  const stack: Cell[] = [];

  const topRow = rows[0];
  if (topRow) {
    topRow.cells.forEach((color, col) => {
      if (color === null) return;
      if (!isCellValid(rows, 0, col)) return;
      seen.add(cellKey(0, col));
      stack.push({ row: 0, col });
    });
  }

  while (stack.length) {
    const cell = stack.pop();
    if (!cell) continue;
    forEachNeighbor(rows, cell.row, cell.col, (row, col) => {
      if (!isCellValid(rows, row, col)) return;
      if (rows[row].cells[col] === null) return;
      if (seen.has(cellKey(row, col))) return;
      seen.add(cellKey(row, col));
      stack.push({ row, col });
    });
  }

  const floating: Cell[] = [];
  rows.forEach((row, rowIndex) => {
    row.cells.forEach((color, col) => {
      if (color === null) return;
      if (seen.has(cellKey(rowIndex, col))) return;
      floating.push({ row: rowIndex, col });
    });
  });
  return floating;
}

function findHitCell(
  rows: readonly Row[],
  x: number,
  y: number,
): Cell | null {
  const reach = BUBBLE_SIZE - 0.06;
  const reachSq = reach * reach;
  for (let row = 0; row < rows.length; row += 1) {
    const centerY = TOP_Y + row * ROW_HEIGHT;
    if (Math.abs(centerY - y) > BUBBLE_SIZE + 0.3) continue;
    const cells = rows[row].cells;
    for (let col = 0; col < COLS; col += 1) {
      if (cells[col] === null) continue;
      const centerX =
        BUBBLE_RADIUS + col * BUBBLE_SIZE + rows[row].phase * BUBBLE_RADIUS;
      const dx = x - centerX;
      const dy = y - centerY;
      if (dx * dx + dy * dy <= reachSq) return { row, col };
    }
  }
  return null;
}

function nearestNeighborCell(
  rows: readonly Row[],
  hit: Cell,
  x: number,
  y: number,
): Cell | null {
  const candidates: Cell[] = [];
  forEachNeighbor(rows, hit.row, hit.col, (row, col) => {
    if (!isCellValid(rows, row, col)) return;
    if (rows[row].cells[col] !== null) return;
    candidates.push({ row, col });
  });

  // 打到最下面一排时，真正的空位在棋盘还尚未生成的新一行里。
  if (hit.row === rows.length - 1) {
    const nextPhase: 0 | 1 = rows[hit.row].phase === 0 ? 1 : 0;
    const base = hit.col - 1 + rows[hit.row].phase;
    for (const col of [base, base + 1]) {
      if (col < 0 || col >= COLS) continue;
      if (nextPhase === 1 && col === COLS - 1) continue;
      candidates.push({ row: rows.length, col });
    }
  }

  if (!candidates.length) {
    // 极少数情况下目标泡泡四周已满，就近找两行内的空位兜底。
    for (
      let row = Math.max(0, hit.row - 2);
      row <= Math.min(rows.length - 1, hit.row + 2);
      row += 1
    ) {
      for (let col = 0; col < COLS; col += 1) {
        if (!isCellValid(rows, row, col)) continue;
        if (rows[row].cells[col] !== null) continue;
        candidates.push({ row, col });
      }
    }

    if (hit.row === rows.length - 1) {
      const nextPhase: 0 | 1 = rows[hit.row].phase === 0 ? 1 : 0;
      for (let col = 0; col < COLS; col += 1) {
        if (nextPhase === 1 && col === COLS - 1) continue;
        candidates.push({ row: rows.length, col });
      }
    }
  }

  let best: Cell | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const point = cellCenter(rows, candidate.row, candidate.col);
    const dx = point.x - x;
    const dy = point.y - y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}

function nearestCeilingCell(rows: readonly Row[], x: number): Cell | null {
  let best: Cell | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let col = 0; col < COLS; col += 1) {
    if (!isCellValid(rows, 0, col)) continue;
    if (rows[0].cells[col] !== null) continue;
    const point = cellCenter(rows, 0, col);
    const distance = Math.abs(point.x - x);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { row: 0, col };
    }
  }
  if (best) return best;

  // 第一行满了还碰到顶部几乎不会发生；兜底放到最近的空格里。
  for (let row = 0; row < Math.min(rows.length, 4); row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      if (!isCellValid(rows, row, col)) continue;
      if (rows[row].cells[col] !== null) continue;
      const point = cellCenter(rows, row, col);
      const distance = Math.abs(point.x - x) + row * 0.1;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { row, col };
      }
    }
  }
  return best;
}

function isDeadlineExceeded(rows: readonly Row[]): boolean {
  for (let row = 0; row < rows.length; row += 1) {
    const centerY = TOP_Y + row * ROW_HEIGHT;
    if (centerY + BUBBLE_RADIUS < DEADLINE_Y) continue;
    for (const color of rows[row].cells) {
      if (color !== null) return true;
    }
  }
  return false;
}

function prependDropRow(rows: Row[]) {
  const topPhase = rows[0]?.phase ?? 0;
  const phase: 0 | 1 = topPhase === 0 ? 1 : 0;
  const source = colorsOnBoard(rows);
  rows.unshift(createRow(phase, source.length ? source : ALL_COLORS));
}

function pushEffect(effects: Effect[], effect: Effect) {
  effects.push(effect);
  if (effects.length > MAX_EFFECTS) {
    effects.splice(0, effects.length - MAX_EFFECTS);
  }
}

function readStoredBest(key: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return 0;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Math.floor(value);
  } catch {
    return 0;
  }
}

function writeStoredBest(key: string, value: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.floor(value))));
  } catch {
    // 隐私模式 / 存储配额满了也不要影响这一局。
  }
}

function readPalette(element: HTMLElement | null): ThemePalette {
  if (typeof window === "undefined" || !element) return FALLBACK_PALETTE;
  const style = window.getComputedStyle(element);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    backgroundTop: read("--bubble-bg-top", FALLBACK_PALETTE.backgroundTop),
    backgroundBottom: read(
      "--bubble-bg-bottom",
      FALLBACK_PALETTE.backgroundBottom,
    ),
    glow: read("--bubble-glow", FALLBACK_PALETTE.glow),
    grid: read("--bubble-grid", FALLBACK_PALETTE.grid),
    ink: read("--bubble-ink", FALLBACK_PALETTE.ink),
    line: read("--bubble-line", FALLBACK_PALETTE.line),
    danger: read("--bubble-danger", FALLBACK_PALETTE.danger),
    launcher: read("--bubble-launcher", FALLBACK_PALETTE.launcher),
    launcherRim: read("--bubble-launcher-rim", FALLBACK_PALETTE.launcherRim),
    trail: read("--bubble-trail", FALLBACK_PALETTE.trail),
    shadow: read("--bubble-shadow", FALLBACK_PALETTE.shadow),
  };
}

function dotStyle(color: number): CSSProperties {
  const info = colorInfo(color);
  return {
    "--bubble-dot": info.base,
    "--bubble-dot-light": info.light,
    "--bubble-dot-dark": info.dark,
    "--bubble-dot-glow": info.glow,
  } as CSSProperties;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function paintBubble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: number,
  glow = false,
  alpha = 1,
) {
  if (radius <= 0 || alpha <= 0) return;
  const info = colorInfo(color);
  ctx.save();
  ctx.globalAlpha = alpha;

  if (glow) {
    ctx.shadowColor = info.glow;
    ctx.shadowBlur = radius * 1.1;
  }

  const gradient = ctx.createRadialGradient(
    x - radius * 0.36,
    y - radius * 0.42,
    radius * 0.08,
    x,
    y,
    radius * 1.02,
  );
  gradient.addColorStop(0, info.light);
  gradient.addColorStop(0.52, info.base);
  gradient.addColorStop(1, info.dark);

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.lineWidth = Math.max(0.035, radius * 0.055);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
  ctx.stroke();

  ctx.globalAlpha = alpha * 0.62;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.ellipse(
    x - radius * 0.34,
    y - radius * 0.4,
    radius * 0.3,
    radius * 0.17,
    -0.65,
    0,
    TAU,
  );
  ctx.fill();

  ctx.globalAlpha = alpha * 0.32;
  ctx.beginPath();
  ctx.arc(x + radius * 0.33, y + radius * 0.31, radius * 0.09, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ThemePalette,
  now: number,
) {
  ctx.clearRect(0, 0, width, height);

  const background = ctx.createLinearGradient(0, 0, width * 0.35, height);
  background.addColorStop(0, palette.backgroundTop);
  background.addColorStop(1, palette.backgroundBottom);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(
    width * 0.52,
    height * 0.04,
    0,
    width * 0.52,
    height * 0.28,
    Math.max(width, height) * 0.72,
  );
  glow.addColorStop(0, palette.glow);
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const seconds = now / 1000;
  for (let index = 0; index < 5; index += 1) {
    const drift = seconds * 0.08 + index * 1.7;
    const centerX =
      width * (0.08 + index * 0.21) + Math.sin(drift) * width * 0.025;
    const centerY =
      height * (0.12 + ((index * 0.17) % 0.72)) +
      Math.cos(drift * 1.25) * height * 0.02;
    const radius = width * (0.035 + (index % 3) * 0.022);
    const orb = ctx.createRadialGradient(
      centerX - radius * 0.3,
      centerY - radius * 0.35,
      radius * 0.08,
      centerX,
      centerY,
      radius,
    );
    orb.addColorStop(0, "rgba(255, 255, 255, 0.22)");
    orb.addColorStop(0.62, palette.glow);
    orb.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = orb;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  const shade = ctx.createLinearGradient(0, height * 0.58, 0, height);
  shade.addColorStop(0, "rgba(10, 20, 40, 0)");
  shade.addColorStop(1, "rgba(10, 20, 40, 0.14)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
}

function paintLattice(
  ctx: CanvasRenderingContext2D,
  rows: readonly Row[],
  palette: ThemePalette,
) {
  ctx.save();
  ctx.fillStyle = palette.grid;
  const totalRows = Math.min(rows.length + 2, 13);
  for (let row = 0; row < totalRows; row += 1) {
    const phase = rows[row]?.phase ?? ((rows[0]?.phase ?? 0) ^ (row % 2));
    const centerY = TOP_Y + row * ROW_HEIGHT;
    if (centerY > DEADLINE_Y + 1.5) continue;
    for (let col = 0; col < COLS; col += 1) {
      if (phase === 1 && col === COLS - 1) continue;
      if (rows[row]?.cells[col] != null) continue;
      const centerX =
        BUBBLE_RADIUS + col * BUBBLE_SIZE + phase * BUBBLE_RADIUS;
      ctx.beginPath();
      ctx.arc(centerX, centerY, 0.065, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.moveTo(0, 0.12);
  ctx.lineTo(WORLD_WIDTH, 0.12);
  ctx.stroke();
  ctx.restore();
}

function paintDeadline(
  ctx: CanvasRenderingContext2D,
  palette: ThemePalette,
) {
  ctx.save();
  ctx.globalAlpha = 0.78;
  ctx.strokeStyle = palette.danger;
  ctx.lineWidth = 0.062;
  ctx.setLineDash([0.34, 0.3]);
  ctx.beginPath();
  ctx.moveTo(0.35, DEADLINE_Y);
  ctx.lineTo(WORLD_WIDTH - 0.35, DEADLINE_Y);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = palette.danger;
  ctx.font = `600 0.42px ${FONT_STACK}`;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.fillText("警戒线", WORLD_WIDTH - 0.38, DEADLINE_Y - 0.16);
  ctx.restore();
}

function buildAimPath(rows: readonly Row[], angle: number): Point[] {
  const points: Point[] = [
    {
      x: LAUNCHER_X + Math.sin(angle) * (BUBBLE_RADIUS + 0.35),
      y: LAUNCHER_Y - Math.cos(angle) * (BUBBLE_RADIUS + 0.35),
    },
  ];
  let x = points[0].x;
  let y = points[0].y;
  let dx = Math.sin(angle);
  let dy = -Math.cos(angle);
  const step = 0.22;

  for (let index = 0; index < 700; index += 1) {
    x += dx * step;
    y += dy * step;

    if (x < BUBBLE_RADIUS || x > WORLD_WIDTH - BUBBLE_RADIUS) {
      x = clamp(x, BUBBLE_RADIUS, WORLD_WIDTH - BUBBLE_RADIUS);
      dx = -dx;
      points.push({ x, y });
    }
    if (y - BUBBLE_RADIUS <= 0) {
      points.push({ x, y });
      break;
    }
    if (findHitCell(rows, x, y)) {
      points.push({ x, y });
      break;
    }
    if (index === 699) points.push({ x, y });
  }
  return points;
}

function paintAim(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  currentColor: number,
  palette: ThemePalette,
  now: number,
) {
  if (points.length < 2) return;
  const info = colorInfo(currentColor);
  ctx.save();
  ctx.strokeStyle = palette.trail;
  ctx.lineWidth = 0.075;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash([0.22, 0.3]);
  ctx.lineDashOffset = -((now / 42) % 1);
  ctx.globalAlpha = 0.76;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  const end = points[points.length - 1];
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = info.base;
  ctx.lineWidth = 0.08;
  ctx.beginPath();
  ctx.arc(end.x, end.y, 0.19 + Math.sin(now / 240) * 0.03, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = info.base;
  ctx.beginPath();
  ctx.arc(end.x, end.y, 0.065, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function paintLauncher(
  ctx: CanvasRenderingContext2D,
  angle: number,
  currentColor: number,
  palette: ThemePalette,
  now: number,
) {
  const centerX = LAUNCHER_X;
  const centerY = LAUNCHER_Y;

  ctx.save();
  ctx.fillStyle = palette.shadow;
  ctx.globalAlpha = 0.18;
  ctx.beginPath();
  ctx.ellipse(centerX, centerY + 1.95, 2.2, 0.5, 0, 0, TAU);
  ctx.fill();
  ctx.restore();

  // 发射筒随瞄准方向旋转，始终藏在当前泡泡后面。
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(angle);
  const barrel = ctx.createLinearGradient(-0.55, 0, 0.55, 0);
  barrel.addColorStop(0, palette.launcherRim);
  barrel.addColorStop(0.5, palette.launcher);
  barrel.addColorStop(1, palette.launcherRim);
  roundedRectPath(ctx, -0.52, -2.05, 1.04, 1.7, 0.44);
  ctx.fillStyle = barrel;
  ctx.globalAlpha = 0.9;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = palette.launcherRim;
  ctx.lineWidth = 0.045;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -1.83, 0.37, 0, TAU);
  ctx.strokeStyle = palette.launcherRim;
  ctx.globalAlpha = 0.7;
  ctx.stroke();
  ctx.restore();

  const baseGlow = ctx.createRadialGradient(
    centerX,
    centerY,
    0.15,
    centerX,
    centerY,
    2.4,
  );
  baseGlow.addColorStop(0, palette.launcher);
  baseGlow.addColorStop(0.65, "rgba(255, 255, 255, 0.03)");
  baseGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.save();
  ctx.fillStyle = baseGlow;
  ctx.beginPath();
  ctx.arc(centerX, centerY, 2.4, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = palette.launcherRim;
  ctx.lineWidth = 0.065;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.moveTo(centerX - 1.9, centerY + 1.55);
  ctx.quadraticCurveTo(
    centerX,
    centerY + 2.25,
    centerX + 1.9,
    centerY + 1.55,
  );
  ctx.stroke();
  ctx.restore();

  const pulse = 1.27 + Math.sin(now / 330) * 0.045;
  ctx.save();
  ctx.strokeStyle = colorInfo(currentColor).base;
  ctx.globalAlpha = 0.46;
  ctx.lineWidth = 0.055;
  ctx.setLineDash([0.18, 0.16]);
  ctx.beginPath();
  ctx.arc(centerX, centerY, pulse, 0, TAU);
  ctx.stroke();
  ctx.restore();

  paintBubble(
    ctx,
    centerX,
    centerY,
    BUBBLE_RADIUS * 0.98,
    currentColor,
    true,
  );
}

function paintShot(
  ctx: CanvasRenderingContext2D,
  shot: Shot,
  palette: ThemePalette,
) {
  const trail = shot.trail;
  for (let index = 0; index < trail.length; index += 1) {
    const progress = (index + 1) / Math.max(1, trail.length);
    paintBubble(
      ctx,
      trail[index].x,
      trail[index].y,
      BUBBLE_RADIUS * (0.2 + progress * 0.34),
      shot.color,
      false,
      progress * 0.2,
    );
  }
  paintBubble(ctx, shot.x, shot.y, BUBBLE_RADIUS * 0.98, shot.color, true);
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 0.04;
  ctx.beginPath();
  ctx.arc(shot.x, shot.y, BUBBLE_RADIUS + 0.08, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function paintEffects(
  ctx: CanvasRenderingContext2D,
  effects: readonly Effect[],
  palette: ThemePalette,
) {
  for (const effect of effects) {
    const progress = clamp(effect.age / effect.life, 0, 1);
    const fade = 1 - progress;

    if (effect.kind === "burst") {
      const info = colorInfo(effect.color);
      const eased = 1 - (1 - progress) * (1 - progress);
      ctx.save();
      ctx.globalAlpha = fade * 0.78;
      ctx.strokeStyle = info.light;
      ctx.lineWidth = 0.09;
      ctx.beginPath();
      ctx.arc(
        effect.x,
        effect.y,
        BUBBLE_RADIUS * (0.5 + eased * 1.25),
        0,
        TAU,
      );
      ctx.stroke();
      ctx.fillStyle = info.base;
      for (let index = 0; index < 6; index += 1) {
        const angle = effect.seed + (index / 6) * TAU;
        const distance = BUBBLE_RADIUS * (0.2 + eased * 1.5);
        ctx.globalAlpha = fade * 0.85;
        ctx.beginPath();
        ctx.arc(
          effect.x + Math.cos(angle) * distance,
          effect.y + Math.sin(angle) * distance,
          BUBBLE_RADIUS * 0.12 * fade,
          0,
          TAU,
        );
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    if (effect.kind === "fall") {
      paintBubble(
        ctx,
        effect.x,
        effect.y,
        BUBBLE_RADIUS * (0.94 - progress * 0.18),
        effect.color,
        false,
        Math.max(0.12, Math.min(1, fade * 1.5)),
      );
      continue;
    }

    const rise = progress * 1.15;
    const size = effect.tone === "wave" ? 0.82 : 0.64;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.globalAlpha = Math.min(1, fade * 1.9);
    ctx.font = `700 ${size}px ${FONT_STACK}`;
    ctx.lineWidth = size * 0.28;
    ctx.strokeStyle = palette.backgroundTop;
    ctx.strokeText(effect.text, effect.x, effect.y - rise);
    ctx.fillStyle =
      effect.tone === "combo"
        ? colorInfo(0).base
        : effect.tone === "wave"
          ? colorInfo(4).base
          : palette.ink;
    ctx.fillText(effect.text, effect.x, effect.y - rise);

    if (effect.sub) {
      ctx.font = `600 ${size * 0.56}px ${FONT_STACK}`;
      ctx.lineWidth = size * 0.2;
      ctx.strokeStyle = palette.backgroundTop;
      ctx.strokeText(effect.sub, effect.x, effect.y - rise + size * 0.78);
      ctx.fillStyle = palette.ink;
      ctx.globalAlpha = Math.min(0.85, fade * 1.5);
      ctx.fillText(effect.sub, effect.x, effect.y - rise + size * 0.78);
    }
    ctx.restore();
  }
}

function paintBoard(
  ctx: CanvasRenderingContext2D,
  rows: readonly Row[],
) {
  for (let row = 0; row < rows.length; row += 1) {
    const centerY = TOP_Y + row * ROW_HEIGHT;
    if (centerY - BUBBLE_RADIUS > DEADLINE_Y + 2.4) continue;
    for (let col = 0; col < COLS; col += 1) {
      const color = rows[row].cells[col];
      if (color === null) continue;
      const centerX =
        BUBBLE_RADIUS + col * BUBBLE_SIZE + rows[row].phase * BUBBLE_RADIUS;
      paintBubble(ctx, centerX, centerY, BUBBLE_RADIUS * 0.98, color);
    }
  }
}

export function BubbleGame({
  game,
  me,
  stat,
  variant,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = variant?.trim() ? variant.trim() : game.defaultVariant;
  const bestKey = `paopao:bubble-best:v1:${game.id}:${activeVariant}:${me.id}`;

  const [boot] = useState<Match>(createMatch);
  const initialUi = (): UiState => ({
    phase: "ready",
    score: 0,
    shots: 0,
    bubbles: countBubbles(boot.rows),
    currentColor: boot.currentColor,
    nextColor: boot.nextColor,
    combo: 0,
    cleared: 0,
    maxCombo: 0,
    durationMs: 0,
    newBest: false,
  });
  const [ui, setUi] = useState<UiState>(initialUi);
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );

  const boardRef = useRef<Row[]>(boot.rows);
  const currentColorRef = useRef<number>(boot.currentColor);
  const nextColorRef = useRef<number>(boot.nextColor);
  const phaseRef = useRef<Phase>("ready");
  const scoreRef = useRef(0);
  const shotsRef = useRef(0);
  const comboRef = useRef(0);
  const maxComboRef = useRef(0);
  const clearedRef = useRef(0);
  const waveRef = useRef(0);
  const shotRef = useRef<Shot | null>(null);
  const effectsRef = useRef<Effect[]>([]);
  const aimRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const pausedAtRef = useRef<number | null>(null);
  const pausedAccumRef = useRef(0);
  const reportedRef = useRef(false);
  const aimingPointerRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const paletteRef = useRef<ThemePalette>(FALLBACK_PALETTE);
  const viewRef = useRef({
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    width: 0,
    height: 0,
  });

  const propsRef = useRef({
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  });
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  };
  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;

  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ??
    0;
  const best = Math.max(statBest, localBest, ui.score);
  const bestRef = useRef(Math.max(statBest, localBest));
  bestRef.current = Math.max(statBest, localBest);

  const publishUi = useCallback((patch?: Partial<UiState>) => {
    setUi((previous) => ({
      ...previous,
      phase: phaseRef.current,
      score: scoreRef.current,
      shots: shotsRef.current,
      bubbles: countBubbles(boardRef.current),
      currentColor: currentColorRef.current,
      nextColor: nextColorRef.current,
      combo: comboRef.current,
      cleared: clearedRef.current,
      maxCombo: maxComboRef.current,
      ...patch,
    }));
  }, []);

  const elapsedMs = useCallback(() => {
    if (startedAtRef.current === null) return 0;
    const end =
      pausedAtRef.current === null ? Date.now() : pausedAtRef.current;
    return Math.max(
      0,
      end - startedAtRef.current - pausedAccumRef.current,
    );
  }, []);

  const finishGame = useCallback(() => {
    if (phaseRef.current === "over") return;

    const finalScore = scoreRef.current;
    const finalDuration = Math.round(elapsedMs());
    const wasBest = bestRef.current;
    const isNewBest = finalScore > wasBest;

    phaseRef.current = "over";
    shotRef.current = null;
    aimingPointerRef.current = null;
    if (pausedAtRef.current !== null) {
      pausedAccumRef.current += Date.now() - pausedAtRef.current;
      pausedAtRef.current = null;
    }

    if (isNewBest) {
      writeStoredBest(bestKeyRef.current, finalScore);
      setLocalBest((previous) => Math.max(previous, finalScore));
    }

    if (!reportedRef.current) {
      reportedRef.current = true;
      const current = propsRef.current;
      const cleared = clearedRef.current;
      const maxCombo = maxComboRef.current;
      current.onResult({
        gameId: current.gameId,
        variant: current.variant,
        mode: "solo",
        result: "complete",
        score: finalScore,
        durationMs: finalDuration,
        detail: `消除 ${cleared} 颗 · 发射 ${shotsRef.current} 次 · ${
          maxCombo > 1 ? `最高连锁 ×${maxCombo}` : "无连锁"
        }`,
      });
      current.onNotice(
        `${isNewBest ? "新纪录！" : ""}本局 ${finalScore} 分 · 消除 ${cleared} 颗，已记入战绩`,
      );
    }

    publishUi({
      phase: "over",
      durationMs: finalDuration,
      newBest: isNewBest,
    });
  }, [elapsedMs, publishUi]);

  const resetMatch = useCallback(
    (playNow: boolean) => {
      const next = createMatch();
      boardRef.current = next.rows;
      currentColorRef.current = next.currentColor;
      nextColorRef.current = next.nextColor;
      phaseRef.current = playNow ? "playing" : "ready";
      scoreRef.current = 0;
      shotsRef.current = 0;
      comboRef.current = 0;
      maxComboRef.current = 0;
      clearedRef.current = 0;
      waveRef.current = 0;
      shotRef.current = null;
      effectsRef.current = [];
      aimRef.current = 0;
      startedAtRef.current = playNow ? Date.now() : null;
      pausedAtRef.current = null;
      pausedAccumRef.current = 0;
      reportedRef.current = false;
      aimingPointerRef.current = null;
      publishUi({ durationMs: 0, newBest: false });
    },
    [publishUi],
  );

  const startGame = useCallback(() => {
    if (phaseRef.current !== "ready") return;
    phaseRef.current = "playing";
    startedAtRef.current = Date.now();
    pausedAtRef.current = null;
    pausedAccumRef.current = 0;
    publishUi();
  }, [publishUi]);

  const pauseGame = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    phaseRef.current = "paused";
    pausedAtRef.current = Date.now();
    aimingPointerRef.current = null;
    publishUi();
  }, [publishUi]);

  const resumeGame = useCallback(() => {
    if (phaseRef.current !== "paused") return;
    if (pausedAtRef.current !== null) {
      pausedAccumRef.current += Date.now() - pausedAtRef.current;
      pausedAtRef.current = null;
    }
    phaseRef.current = "playing";
    publishUi();
  }, [publishUi]);

  const togglePause = useCallback(() => {
    if (phaseRef.current === "playing") pauseGame();
    else if (phaseRef.current === "paused") resumeGame();
  }, [pauseGame, resumeGame]);

  const restartGame = useCallback(() => {
    resetMatch(true);
  }, [resetMatch]);

  const fire = useCallback(() => {
    if (phaseRef.current !== "playing" || shotRef.current) return;
    if (startedAtRef.current === null) startedAtRef.current = Date.now();

    const angle = aimRef.current;
    const shot: Shot = {
      x: LAUNCHER_X,
      y: LAUNCHER_Y,
      vx: Math.sin(angle) * SHOT_SPEED,
      vy: -Math.cos(angle) * SHOT_SPEED,
      color: currentColorRef.current,
      age: 0,
      trail: [],
    };
    shotRef.current = shot;
    shotsRef.current += 1;
    currentColorRef.current = nextColorRef.current;
    nextColorRef.current = randomColor(colorsOnBoard(boardRef.current));
    publishUi();
  }, [publishUi]);

  const resolveShot = useCallback(
    (shot: Shot, hit: Cell | null) => {
      shotRef.current = null;
      let rows = boardRef.current;
      const landed = hit
        ? nearestNeighborCell(rows, hit, shot.x, shot.y)
        : nearestCeilingCell(rows, shot.x);

      let clearedBoard = false;
      if (landed) {
        ensureRow(rows, landed.row);
        rows[landed.row].cells[landed.col] = shot.color;
        const landedPoint = cellCenter(rows, landed.row, landed.col);
        const cluster = collectColorCluster(
          rows,
          landed.row,
          landed.col,
        );

        if (cluster.length >= MIN_MATCH) {
          const positions = cluster.map((cell) => ({
            cell,
            point: cellCenter(rows, cell.row, cell.col),
          }));
          for (const item of positions) {
            pushEffect(effectsRef.current, {
              kind: "burst",
              x: item.point.x,
              y: item.point.y,
              color: shot.color,
              age: 0,
              life: 0.52,
              seed: Math.random() * TAU,
            });
            rows[item.cell.row].cells[item.cell.col] = null;
          }

          const floaters: Array<{
            cell: Cell;
            point: Point;
            color: number;
          }> = [];
          for (const cell of collectFloatingBubbles(rows)) {
            const color = rows[cell.row].cells[cell.col];
            if (color === null) continue;
            floaters.push({
              cell,
              point: cellCenter(rows, cell.row, cell.col),
              color,
            });
          }
          for (const item of floaters) {
            pushEffect(effectsRef.current, {
              kind: "fall",
              x: item.point.x,
              y: item.point.y,
              vx: (Math.random() - 0.5) * 2.4,
              vy: 0.6 + Math.random() * 1.4,
              color: item.color,
              age: 0,
              life: 1.05,
              seed: Math.random() * TAU,
            });
            rows[item.cell.row].cells[item.cell.col] = null;
          }

          comboRef.current += 1;
          maxComboRef.current = Math.max(
            maxComboRef.current,
            comboRef.current,
          );
          const multiplier =
            1 + Math.min(comboRef.current - 1, 5) * 0.25;
          const base =
            cluster.length * POINTS_PER_POP +
            floaters.length * POINTS_PER_DROP;
          const gained = Math.round(base * multiplier);
          scoreRef.current += gained;
          clearedRef.current += cluster.length + floaters.length;

          pushEffect(effectsRef.current, {
            kind: "float",
            x: landedPoint.x,
            y: Math.max(1.6, landedPoint.y - 0.45),
            text: `+${gained}`,
            sub: comboRef.current > 1 ? `连锁 ×${comboRef.current}` : "",
            tone: comboRef.current > 1 ? "combo" : "normal",
            age: 0,
            life: 1.08,
          });
        } else {
          comboRef.current = 0;
        }
      } else {
        comboRef.current = 0;
      }

      // 清空全屏后补一波新的泡泡，并给一次清屏奖励。
      if (countBubbles(rows) === 0) {
        waveRef.current += 1;
        const bonus = 500 * Math.min(waveRef.current, 6);
        scoreRef.current += bonus;
        pushEffect(effectsRef.current, {
          kind: "float",
          x: WORLD_WIDTH / 2,
          y: 8.2,
          text: "清屏！",
          sub: `+${bonus}`,
          tone: "wave",
          age: 0,
          life: 1.5,
        });
        boardRef.current = createWaveRows(WAVE_ROWS);
        rows = boardRef.current;
        clearedBoard = true;
      }

      if (
        !clearedBoard &&
        shotsRef.current > 0 &&
        shotsRef.current % SHOTS_PER_DROP === 0
      ) {
        prependDropRow(rows);
        pushEffect(effectsRef.current, {
          kind: "float",
          x: WORLD_WIDTH / 2,
          y: DEADLINE_Y - 2.2,
          text: "顶部下压",
          sub: "",
          tone: "normal",
          age: 0,
          life: 1.05,
        });
      }

      const available = colorsOnBoard(rows);
      const colorPool = available.length ? available : ALL_COLORS;
      if (!colorPool.includes(currentColorRef.current)) {
        currentColorRef.current = randomColor(colorPool);
      }
      if (!colorPool.includes(nextColorRef.current)) {
        nextColorRef.current = randomColor(colorPool);
      }

      if (isDeadlineExceeded(rows)) {
        finishGame();
        return;
      }

      publishUi();
    },
    [finishGame, publishUi],
  );

  const updateShot = useCallback(
    (deltaSeconds: number) => {
      const shot = shotRef.current;
      if (!shot) return;

      const distance = SHOT_SPEED * deltaSeconds;
      const steps = Math.max(1, Math.ceil(distance / 0.28));
      // vx / vy 已经是「世界单位 / 秒」，这里必须乘时间而不是距离，
      // 否则一帧会跳过整块棋盘，泡泡像是从底部直接消失。
      const stepTime = deltaSeconds / steps;
      const rows = boardRef.current;

      for (let index = 0; index < steps; index += 1) {
        shot.x += shot.vx * stepTime;
        shot.y += shot.vy * stepTime;

        if (shot.x < BUBBLE_RADIUS) {
          shot.x = BUBBLE_RADIUS;
          shot.vx = Math.abs(shot.vx);
        } else if (shot.x > WORLD_WIDTH - BUBBLE_RADIUS) {
          shot.x = WORLD_WIDTH - BUBBLE_RADIUS;
          shot.vx = -Math.abs(shot.vx);
        }

        if (shot.y - BUBBLE_RADIUS <= 0) {
          shot.y = BUBBLE_RADIUS;
          resolveShot(shot, null);
          return;
        }

        const hit = findHitCell(rows, shot.x, shot.y);
        if (hit) {
          resolveShot(shot, hit);
          return;
        }
      }

      shot.age += deltaSeconds;
      shot.trail.push({ x: shot.x, y: shot.y });
      if (shot.trail.length > 7) shot.trail.shift();
      if (shot.age > 8) {
        resolveShot(shot, null);
      }
    },
    [resolveShot],
  );

  const updateEffects = useCallback((deltaSeconds: number) => {
    const alive: Effect[] = [];
    for (const effect of effectsRef.current) {
      effect.age += deltaSeconds;
      if (effect.age >= effect.life) continue;
      if (effect.kind === "fall") {
        effect.vy += 20 * deltaSeconds;
        effect.x += effect.vx * deltaSeconds;
        effect.y += effect.vy * deltaSeconds;
      }
      alive.push(effect);
    }
    effectsRef.current = alive;
  }, []);

  const drawScene = useCallback((now: number) => {
    const ctx = ctxRef.current;
    const view = viewRef.current;
    if (!ctx || view.width <= 2 || view.height <= 2) return;

    const palette = paletteRef.current;
    paintBackground(ctx, view.width, view.height, palette, now);

    const scale = Math.min(
      view.width / WORLD_WIDTH,
      view.height / WORLD_HEIGHT,
    );
    const offsetX = (view.width - WORLD_WIDTH * scale) / 2;
    const offsetY = (view.height - WORLD_HEIGHT * scale) / 2;
    view.scale = scale;
    view.offsetX = offsetX;
    view.offsetY = offsetY;

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    paintLattice(ctx, boardRef.current, palette);
    paintDeadline(ctx, palette);
    paintBoard(ctx, boardRef.current);
    paintEffects(ctx, effectsRef.current, palette);

    if (shotRef.current) {
      paintShot(ctx, shotRef.current, palette);
    }

    if (phaseRef.current === "playing" && !shotRef.current) {
      const points = buildAimPath(boardRef.current, aimRef.current);
      paintAim(ctx, points, currentColorRef.current, palette, now);
    }

    paintLauncher(
      ctx,
      aimRef.current,
      currentColorRef.current,
      palette,
      now,
    );
    ctx.restore();
  }, []);

  const updateAimFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const view = viewRef.current;
      const scale =
        view.scale > 0
          ? view.scale
          : Math.min(rect.width / WORLD_WIDTH, rect.height / WORLD_HEIGHT);
      if (!Number.isFinite(scale) || scale <= 0) return;
      const worldX = (clientX - rect.left - view.offsetX) / scale;
      const worldY = (clientY - rect.top - view.offsetY) / scale;
      const angle = Math.atan2(worldX - LAUNCHER_X, LAUNCHER_Y - worldY);
      aimRef.current = clamp(angle, -MAX_AIM_ANGLE, MAX_AIM_ANGLE);
    },
    [],
  );

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (phaseRef.current !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    aimingPointerRef.current = event.pointerId;
    updateAimFromPointer(event.clientX, event.clientY);
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // WebView 不支持捕获时，抬起手指也会触发 pointerup。
    }
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (phaseRef.current !== "playing") return;
    if (event.pointerType === "mouse") {
      updateAimFromPointer(event.clientX, event.clientY);
      return;
    }
    if (aimingPointerRef.current !== event.pointerId) return;
    updateAimFromPointer(event.clientX, event.clientY);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (aimingPointerRef.current !== event.pointerId) return;
    aimingPointerRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 忽略：某些 WebView 会在 pointerup 后自动释放捕获。
    }
    if (phaseRef.current !== "playing") return;
    updateAimFromPointer(event.clientX, event.clientY);
    fire();
  };

  const handlePointerCancel = () => {
    aimingPointerRef.current = null;
  };

  // 键盘：← → 微调瞄准，空格 / 回车发射，P 暂停，R 重开。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const isActivation = event.code === "Space" || event.key === "Enter";
      if (
        isActivation &&
        target &&
        target.closest("button, a, [role='button']")
      ) {
        return;
      }

      const phase = phaseRef.current;
      const lower = event.key.toLowerCase();

      if (isActivation) {
        event.preventDefault();
        if (event.repeat) return;
        if (phase === "ready") startGame();
        else if (phase === "paused") resumeGame();
        else if (phase === "over") restartGame();
        else fire();
        return;
      }

      if (lower === "p") {
        if (event.repeat) return;
        event.preventDefault();
        togglePause();
        return;
      }
      if (lower === "r") {
        if (event.repeat) return;
        event.preventDefault();
        restartGame();
        return;
      }

      if (phase !== "playing" || shotRef.current) return;
      if (event.key === "ArrowLeft" || lower === "a") {
        event.preventDefault();
        const step = event.shiftKey ? 0.13 : 0.055;
        aimRef.current = clamp(
          aimRef.current - step,
          -MAX_AIM_ANGLE,
          MAX_AIM_ANGLE,
        );
        return;
      }
      if (event.key === "ArrowRight" || lower === "d") {
        event.preventDefault();
        const step = event.shiftKey ? 0.13 : 0.055;
        aimRef.current = clamp(
          aimRef.current + step,
          -MAX_AIM_ANGLE,
          MAX_AIM_ANGLE,
        );
      }
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fire, restartGame, resumeGame, startGame, togglePause]);

  // 尺寸：CSS 尺寸 × DPR，最高 3 倍，避免手机 / Retina 发虚。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 2 || rect.height <= 2) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;
      paletteRef.current = readPalette(canvas);
      viewRef.current.width = rect.width;
      viewRef.current.height = rect.height;
      drawScene(performance.now());
    };

    resize();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(resize)
        : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [drawScene]);

  // 深浅色切换时重新读取画布配色。
  useEffect(() => {
    const update = () => {
      paletteRef.current = readPalette(canvasRef.current);
      drawScene(performance.now());
    };
    update();
    const observer =
      typeof MutationObserver === "function"
        ? new MutationObserver(update)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance", "data-skin"],
    });
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    media?.addEventListener("change", update);
    return () => {
      observer?.disconnect();
      media?.removeEventListener("change", update);
    };
  }, [drawScene]);

  // 主循环：物理、特效和绘制都走同一帧，React 只在离散事件时更新。
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      let delta = (now - last) / 1000;
      last = now;
      if (!Number.isFinite(delta) || delta < 0) delta = 0;
      if (delta > 0.05) delta = 0.05;

      if (phaseRef.current === "playing") {
        if (shotRef.current) updateShot(delta);
        updateEffects(delta);
      } else if (phaseRef.current === "over") {
        updateEffects(delta);
      }

      drawScene(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [drawScene, updateShot, updateEffects]);

  // 切换难度时重置棋盘，同时换成本难度的本地最高分。
  useEffect(() => {
    setLocalBest(readStoredBest(bestKey));
  }, [bestKey]);

  const previousVariantRef = useRef(activeVariant);
  useEffect(() => {
    if (previousVariantRef.current === activeVariant) return;
    previousVariantRef.current = activeVariant;
    resetMatch(false);
  }, [activeVariant, resetMatch]);

  const canPause = ui.phase === "playing" || ui.phase === "paused";
  const paused = ui.phase === "paused";
  const shotsToDrop = SHOTS_PER_DROP - (ui.shots % SHOTS_PER_DROP);
  const nextColorName = colorInfo(ui.nextColor).name;

  return (
    <div className="bubble-game" data-testid="bubble-game">
      <div className="mini-game-toolbar bubble-toolbar">
        <div className="bubble-brand">
          <span className="bubble-eyebrow">
            {game.en || "BUBBLE SHOOTER"}
          </span>
          <b className="bubble-title">{game.name || "泡泡龙"}</b>
        </div>
        <div className="bubble-toolbar-actions">
          <button
            type="button"
            className="bubble-action"
            onClick={togglePause}
            disabled={!canPause}
            aria-label={paused ? "继续游戏" : "暂停游戏"}
          >
            <Icon name={paused ? "play" : "pause"} size={14} />
            {paused ? "继续" : "暂停"}
          </button>
          <button
            type="button"
            className="bubble-action"
            data-testid="bubble-restart"
            onClick={restartGame}
            aria-label="重新开始一局"
          >
            <Icon name="refresh" size={14} />
            重开
          </button>
        </div>
      </div>

      <div className="bubble-hud">
        <div className="bubble-stat bubble-stat-score">
          <small>分数</small>
          <b data-testid="bubble-score">{ui.score}</b>
        </div>
        <div className="bubble-stat">
          <small>最高分</small>
          <b>{best}</b>
        </div>
        <div className="bubble-stat bubble-stat-meta">
          <small>发射 · 场上</small>
          <b>
            {ui.shots} · {ui.bubbles}
          </b>
        </div>
        <div className="bubble-next-card">
          <small>下一颗</small>
          <span
            className="bubble-next"
            data-testid="bubble-next"
            aria-label={`下一颗泡泡：${nextColorName}`}
          >
            <span
              className="bubble-next-dot"
              style={dotStyle(ui.nextColor)}
              aria-hidden="true"
            />
          </span>
        </div>
      </div>

      <div
        className="bubble-stage"
        role="application"
        tabIndex={0}
        aria-label="泡泡龙棋盘：鼠标移动瞄准、点击发射；触屏拖动瞄准、松手发射；方向键瞄准，空格发射"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
      >
        <canvas
          ref={canvasRef}
          className="bubble-canvas"
          data-testid="bubble-canvas"
          aria-hidden="true"
        />

        {ui.combo > 1 && ui.phase === "playing" ? (
          <div key={ui.combo} className="bubble-combo" aria-hidden="true">
            连锁 ×{ui.combo}
          </div>
        ) : null}

        {ui.phase !== "playing" ? (
          <div
            className={`bubble-overlay bubble-overlay-${ui.phase}`}
            data-testid="bubble-overlay"
            role="status"
          >
            <div className="bubble-overlay-card">
              <div className="bubble-overlay-art" aria-hidden="true">
                <span className="bubble-orb bubble-orb-1" />
                <span className="bubble-orb bubble-orb-2" />
                <span className="bubble-orb bubble-orb-3" />
              </div>

              <div className="bubble-overlay-heading">
                <small>
                  {ui.phase === "ready"
                    ? "BUBBLE SHOOTER"
                    : ui.phase === "paused"
                      ? "PAUSED"
                      : "GAME OVER"}
                </small>
                <b>
                  {ui.phase === "ready"
                    ? "泡泡龙"
                    : ui.phase === "paused"
                      ? "暂停一下"
                      : "越过警戒线啦"}
                </b>
              </div>

              {ui.phase === "ready" ? (
                <p className="bubble-overlay-copy">
                  瞄准发射，把三颗以上同色泡泡连在一起。
                  泡泡碰到顶部或别的泡泡就会吸附，失去连接的泡泡会掉落。
                </p>
              ) : null}

              {ui.phase === "paused" ? (
                <p className="bubble-overlay-copy">
                  休息一下。继续后计时会接上，棋盘保持原样。
                </p>
              ) : null}

              {ui.phase === "over" ? (
                <>
                  {ui.newBest ? (
                    <span className="bubble-new-record">新纪录</span>
                  ) : null}
                  <div className="bubble-overlay-stats">
                    <span>
                      <small>本局</small>
                      <b>{ui.score}</b>
                    </span>
                    <span>
                      <small>消除</small>
                      <b>{ui.cleared}</b>
                    </span>
                    <span>
                      <small>用时</small>
                      <b>{formatClock(ui.durationMs)}</b>
                    </span>
                  </div>
                  <p className="bubble-overlay-best">
                    最高分 {best} · 发射 {ui.shots} 次
                    {ui.maxCombo > 1 ? ` · 最高连锁 ×${ui.maxCombo}` : ""}
                  </p>
                </>
              ) : null}

              <div className="bubble-overlay-actions">
                {ui.phase === "ready" ? (
                  <button
                    type="button"
                    className="bubble-primary"
                    data-testid="bubble-start"
                    onClick={startGame}
                  >
                    <Icon name="play" size={15} />
                    开始游戏
                  </button>
                ) : null}
                {ui.phase === "paused" ? (
                  <button
                    type="button"
                    className="bubble-primary"
                    onClick={resumeGame}
                  >
                    <Icon name="play" size={15} />
                    继续
                  </button>
                ) : null}
                {ui.phase === "over" ? (
                  <button
                    type="button"
                    className="bubble-primary"
                    onClick={restartGame}
                  >
                    <Icon name="refresh" size={15} />
                    再来一局
                  </button>
                ) : null}
              </div>

              {ui.phase === "ready" ? (
                <small className="bubble-overlay-best">
                  历史最高 {best} 分
                </small>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <div className="bubble-foot">
        <span className="bubble-foot-info">
          <Icon name="help" size={13} />
          再 <b>{shotsToDrop}</b> 发，顶部下压一行
        </span>
        <span className="bubble-hint bubble-hint-desktop">
          3+ 同色消除 · 移动鼠标瞄准 / 点击发射 · ← → 微调 · 空格发射
        </span>
        <span className="bubble-hint bubble-hint-touch">
          3+ 同色消除 · 拖动瞄准，松手发射
        </span>
      </div>
    </div>
  );
}
