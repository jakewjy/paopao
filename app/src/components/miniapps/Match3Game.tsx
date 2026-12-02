import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./casual2.css";

/* ============================================================
   宝石消消乐 · Match 3
   8 × 8 棋盘：交换相邻宝石凑出 3 连 → 消除 → 下落补新 → 连锁。
   棋盘、宝石、消除和下落动画全部走 Canvas；HUD、按钮和结算沿用
   小程序统一的 DOM 语言。所有类名以 c2- 开头。
   ============================================================ */

const BOARD_SIZE = 8;
const BOARD_CELLS = BOARD_SIZE * BOARD_SIZE;
const KIND_COUNT = 6;
const BEST_PREFIX = "paopao:casual2:match3:best";
const DEFAULT_VARIANT = "classic";

type Board = Array<number | null>;
type ModeId = "moves" | "timed";
type Phase = "ready" | "playing" | "over";

type ModeConfig = {
  id: ModeId;
  label: string;
  note: string;
  moves: number;
  timeMs: number;
  target: number;
};

const MODE_CONFIG: Record<ModeId, ModeConfig> = {
  moves: {
    id: "moves",
    label: "30 步",
    note: "30 步内冲击 2600 分",
    moves: 30,
    timeMs: 0,
    target: 2600,
  },
  timed: {
    id: "timed",
    label: "90 秒",
    note: "90 秒限时冲击 3200 分",
    moves: 0,
    timeMs: 90_000,
    target: 3200,
  },
};

type FallMove = {
  index: number;
  row: number;
  col: number;
  fromRow: number;
};

type Anim =
  | {
      kind: "swap";
      a: number;
      b: number;
      dirX: number;
      dirY: number;
      start: number;
      dur: number;
      done: () => void;
    }
  | {
      kind: "clear";
      cells: Set<number>;
      start: number;
      dur: number;
      done: () => void;
    }
  | {
      kind: "fall";
      moves: FallMove[];
      start: number;
      dur: number;
      done: () => void;
    }
  | {
      kind: "shuffle";
      start: number;
      dur: number;
      done: () => void;
    };

type Popup = {
  col: number;
  row: number;
  text: string;
  start: number;
  life: number;
  color: string;
};

type OverState = {
  score: number;
  cleared: number;
  moves: number;
  maxChain: number;
  durationMs: number;
  target: number;
  newBest: boolean;
  reason: "moves" | "time";
};

type ComboFlash = {
  key: number;
  chain: number;
  points: number;
};

type Palette = {
  board: string;
  cellA: string;
  cellB: string;
  line: string;
  ink: string;
  select: string;
  popup: string;
  shadow: string;
};

type Geometry = {
  cell: number;
  ox: number;
  oy: number;
  size: number;
};

const FALLBACK_PALETTE: Palette = {
  board: "rgba(255, 255, 255, 0.62)",
  cellA: "rgba(255, 255, 255, 0.55)",
  cellB: "rgba(255, 255, 255, 0.3)",
  line: "rgba(76, 63, 122, 0.12)",
  ink: "#3a3154",
  select: "#6b5cff",
  popup: "#7b2cbf",
  shadow: "rgba(68, 48, 122, 0.28)",
};

const GEM_STYLES = [
  {
    light: "#ffb3c1",
    base: "#ff4d6d",
    deep: "#c9184a",
    edge: "#a4133c",
    glow: "rgba(255, 77, 109, 0.42)",
  },
  {
    light: "#ffd08a",
    base: "#ff9f1c",
    deep: "#d97706",
    edge: "#b45309",
    glow: "rgba(255, 159, 28, 0.42)",
  },
  {
    light: "#a8f0b8",
    base: "#34c759",
    deep: "#1a7f37",
    edge: "#146c2e",
    glow: "rgba(52, 199, 89, 0.4)",
  },
  {
    light: "#a9c9ff",
    base: "#3a86ff",
    deep: "#1d4ed8",
    edge: "#1e40af",
    glow: "rgba(58, 134, 255, 0.42)",
  },
  {
    light: "#dcb8ff",
    base: "#b15cff",
    deep: "#7b2cbf",
    edge: "#6b21a8",
    glow: "rgba(177, 92, 255, 0.42)",
  },
  {
    light: "#a5f3fc",
    base: "#22d3ee",
    deep: "#0e7490",
    edge: "#155e75",
    glow: "rgba(34, 211, 238, 0.42)",
  },
] as const;

/* ---------- 小工具 ---------- */

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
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
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function boardGeometry(width: number, height: number): Geometry {
  const size = Math.min(width, height);
  const pad = Math.max(6, size * 0.028);
  const cell = (size - pad * 2) / BOARD_SIZE;
  return {
    cell,
    ox: (width - cell * BOARD_SIZE) / 2,
    oy: (height - cell * BOARD_SIZE) / 2,
    size,
  };
}

function areAdjacent(a: number, b: number): boolean {
  if (a < 0 || b < 0 || a >= BOARD_CELLS || b >= BOARD_CELLS) return false;
  const rowA = Math.floor(a / BOARD_SIZE);
  const colA = a % BOARD_SIZE;
  const rowB = Math.floor(b / BOARD_SIZE);
  const colB = b % BOARD_SIZE;
  return Math.abs(rowA - rowB) + Math.abs(colA - colB) === 1;
}

function readStoredBest(key: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(key);
    const value = raw === null ? 0 : Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  } catch {
    return 0;
  }
}

function writeStoredBest(key: string, value: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.round(value))));
  } catch {
    // 隐私模式 / 配额已满时只保留内存里的最高分。
  }
}

function readPalette(root: HTMLElement | null): Palette {
  if (typeof window === "undefined" || !root) return FALLBACK_PALETTE;
  const style = window.getComputedStyle(root);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    board: read("--c2-match-board", FALLBACK_PALETTE.board),
    cellA: read("--c2-match-cell-a", FALLBACK_PALETTE.cellA),
    cellB: read("--c2-match-cell-b", FALLBACK_PALETTE.cellB),
    line: read("--c2-match-line", FALLBACK_PALETTE.line),
    ink: read("--c2-match-ink", FALLBACK_PALETTE.ink),
    select: read("--c2-match-select", FALLBACK_PALETTE.select),
    popup: read("--c2-match-popup", FALLBACK_PALETTE.popup),
    shadow: read("--c2-match-shadow", FALLBACK_PALETTE.shadow),
  };
}

/* ---------- 棋盘规则 ---------- */

/**
 * 随机生成一张没有现成三连、且至少存在一步可消的棋盘。
 * 每格只在「左边两格 / 上面两格」同色时避开那个颜色。
 */
function createBoard(): Board {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const board: Board = new Array(BOARD_CELLS).fill(0);
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const index = row * BOARD_SIZE + col;
        const banned = new Set<number>();
        if (col >= 2) {
          const a = board[index - 1];
          const b = board[index - 2];
          if (a !== null && a === b) banned.add(a);
        }
        if (row >= 2) {
          const a = board[index - BOARD_SIZE];
          const b = board[index - BOARD_SIZE * 2];
          if (a !== null && a === b) banned.add(a);
        }
        let kind = Math.floor(Math.random() * KIND_COUNT);
        let guard = 0;
        while (banned.has(kind) && guard < 24) {
          kind = Math.floor(Math.random() * KIND_COUNT);
          guard += 1;
        }
        board[index] = kind;
      }
    }
    if (hasAnyMove(board)) return board;
  }

  const fallback: Board = new Array(BOARD_CELLS);
  for (let index = 0; index < BOARD_CELLS; index += 1) {
    fallback[index] = Math.floor(Math.random() * KIND_COUNT);
  }
  return fallback;
}

/** 找出所有横向 / 纵向 3 连及以上的格子。 */
function findMatches(board: Board): Set<number> {
  const hits = new Set<number>();

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    let runStart = 0;
    for (let col = 1; col <= BOARD_SIZE; col += 1) {
      const prev = board[row * BOARD_SIZE + col - 1];
      const current =
        col < BOARD_SIZE ? board[row * BOARD_SIZE + col] : null;
      const same = current !== null && current === prev;
      if (!same) {
        if (col - runStart >= 3 && prev !== null) {
          for (let k = runStart; k < col; k += 1) hits.add(row * BOARD_SIZE + k);
        }
        runStart = col;
      }
    }
  }

  for (let col = 0; col < BOARD_SIZE; col += 1) {
    let runStart = 0;
    for (let row = 1; row <= BOARD_SIZE; row += 1) {
      const prev = board[(row - 1) * BOARD_SIZE + col];
      const current = row < BOARD_SIZE ? board[row * BOARD_SIZE + col] : null;
      const same = current !== null && current === prev;
      if (!same) {
        if (row - runStart >= 3 && prev !== null) {
          for (let k = runStart; k < row; k += 1) hits.add(k * BOARD_SIZE + col);
        }
        runStart = row;
      }
    }
  }

  return hits;
}

/** 是否存在任意一步能形成消除的交换。 */
function hasAnyMove(board: Board): boolean {
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const index = row * BOARD_SIZE + col;
      const first = board[index];
      if (first === null) continue;

      if (col + 1 < BOARD_SIZE) {
        const right = index + 1;
        const second = board[right];
        if (second !== null && second !== first) {
          board[index] = second;
          board[right] = first;
          const found = findMatches(board).size > 0;
          board[index] = first;
          board[right] = second;
          if (found) return true;
        }
      }

      if (row + 1 < BOARD_SIZE) {
        const down = index + BOARD_SIZE;
        const second = board[down];
        if (second !== null && second !== first) {
          board[index] = second;
          board[down] = first;
          const found = findMatches(board).size > 0;
          board[index] = first;
          board[down] = second;
          if (found) return true;
        }
      }
    }
  }
  return false;
}

function scoreFor(cells: Set<number>, chain: number): number {
  const longBonus = Math.max(0, cells.size - 3) * 15;
  return Math.round((cells.size * 20 + longBonus) * Math.min(chain, 6));
}

/** 消除后让宝石落到列底，再从顶部补新宝石。返回需要播放下落动画的格子。 */
function collapseBoard(board: Board): FallMove[] {
  const moves: FallMove[] = [];

  for (let col = 0; col < BOARD_SIZE; col += 1) {
    let writeRow = BOARD_SIZE - 1;

    for (let row = BOARD_SIZE - 1; row >= 0; row -= 1) {
      const value = board[row * BOARD_SIZE + col];
      if (value === null) continue;
      if (row !== writeRow) {
        board[writeRow * BOARD_SIZE + col] = value;
        board[row * BOARD_SIZE + col] = null;
        moves.push({
          index: writeRow * BOARD_SIZE + col,
          row: writeRow,
          col,
          fromRow: row,
        });
      }
      writeRow -= 1;
    }

    const empty = writeRow + 1;
    for (let row = writeRow; row >= 0; row -= 1) {
      board[row * BOARD_SIZE + col] = Math.floor(Math.random() * KIND_COUNT);
      moves.push({
        index: row * BOARD_SIZE + col,
        row,
        col,
        fromRow: row - empty,
      });
    }
  }

  return moves;
}

/** 无可消步数时整盘洗牌，尽量洗出一张既无现成消除、又有解的新盘。 */
function shuffledBoard(board: Board): Board {
  const values = board.filter((value): value is number => value !== null);
  if (values.length !== BOARD_CELLS) return createBoard();

  for (let attempt = 0; attempt < 90; attempt += 1) {
    for (let i = values.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = values[i];
      values[i] = values[j];
      values[j] = temp;
    }
    const candidate = values.slice();
    if (findMatches(candidate).size === 0 && hasAnyMove(candidate)) {
      return candidate;
    }
  }

  return createBoard();
}

/* ---------- 绘制 ---------- */

function gemPath(ctx: CanvasRenderingContext2D, kind: number, r: number) {
  ctx.beginPath();
  switch (kind) {
    case 0:
      ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
      break;
    case 1:
      roundedRectPath(ctx, -r * 0.74, -r * 0.74, r * 1.48, r * 1.48, r * 0.3);
      break;
    case 2:
      ctx.moveTo(0, -r * 0.9);
      ctx.lineTo(r * 0.8, 0);
      ctx.lineTo(0, r * 0.9);
      ctx.lineTo(-r * 0.8, 0);
      ctx.closePath();
      break;
    case 3: {
      const sides = 6;
      for (let i = 0; i < sides; i += 1) {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / sides;
        const x = Math.cos(angle) * r * 0.86;
        const y = Math.sin(angle) * r * 0.86;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case 4: {
      const sides = 3;
      for (let i = 0; i < sides; i += 1) {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / sides;
        const x = Math.cos(angle) * r * 0.88;
        const y = Math.sin(angle) * r * 0.88;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    default: {
      const spikes = 5;
      const outer = r * 0.92;
      const inner = r * 0.44;
      for (let i = 0; i < spikes * 2; i += 1) {
        const radius = i % 2 === 0 ? outer : inner;
        const angle = -Math.PI / 2 + (i * Math.PI) / spikes;
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
  }
}

function drawGem(
  ctx: CanvasRenderingContext2D,
  kind: number,
  cx: number,
  cy: number,
  radius: number,
  scale: number,
  alpha: number,
) {
  if (radius <= 0 || scale <= 0.01 || alpha <= 0.01) return;
  const style = GEM_STYLES[kind] ?? GEM_STYLES[0];

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const gradient = ctx.createLinearGradient(0, -radius, 0, radius);
  gradient.addColorStop(0, style.light);
  gradient.addColorStop(0.52, style.base);
  gradient.addColorStop(1, style.deep);

  ctx.shadowColor = style.glow;
  ctx.shadowBlur = radius * 0.5;
  ctx.shadowOffsetY = radius * 0.16;

  gemPath(ctx, kind, radius);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = style.edge;
  ctx.lineWidth = Math.max(0.8, radius * 0.075);
  ctx.lineJoin = "round";
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(
    -radius * 0.24,
    -radius * 0.28,
    radius * 0.28,
    radius * 0.15,
    -0.62,
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
  ctx.fill();

  ctx.beginPath();
  ctx.arc(radius * 0.3, -radius * 0.34, Math.max(0.8, radius * 0.06), 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.fill();

  ctx.restore();
}

/* ============================================================
   组件
   ============================================================ */

export function Match3Game({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const variantIds = game.variants.map((item) => item.id);
  const fallbackVariant = variantIds.includes(game.defaultVariant)
    ? game.defaultVariant
    : variantIds[0] ?? DEFAULT_VARIANT;
  const activeVariant = variantIds.includes(variant) ? variant : fallbackVariant;
  const variantIndex = Math.max(0, variantIds.indexOf(activeVariant));
  const timedHint =
    /(tim|rush|fast|speed|clock)/i.test(activeVariant) ||
    (variantIds.length === 2 && variantIndex === 1);
  const activeMode: ModeId = timedHint ? "timed" : "moves";
  const config = MODE_CONFIG[activeMode];
  const bestKey = `${BEST_PREFIX}:${activeVariant}`;
  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ??
    0;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const viewRef = useRef({ width: 0, height: 0, dpr: 1 });
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);

  const [phase, setPhaseState] = useState<Phase>("ready");
  const phaseRef = useRef<Phase>("ready");
  const [score, setScore] = useState(0);
  const [moves, setMoves] = useState(0);
  const [timeLeft, setTimeLeft] = useState(config.timeMs);
  const [localBest, setLocalBest] = useState(() => readStoredBest(bestKey));
  const [over, setOver] = useState<OverState | null>(null);
  const [comboFlash, setComboFlash] = useState<ComboFlash | null>(null);

  const boardRef = useRef<Board>([]);
  if (boardRef.current.length !== BOARD_CELLS) {
    boardRef.current = createBoard();
  }

  const scoreRef = useRef(0);
  const movesRef = useRef(0);
  const chainRef = useRef(0);
  const clearedRef = useRef(0);
  const maxChainRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const selectedRef = useRef<number | null>(null);
  const animRef = useRef<Anim | null>(null);
  const popupsRef = useRef<Popup[]>([]);
  const pointerRef = useRef<{
    id: number;
    start: number;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const comboSeqRef = useRef(0);
  const comboTimerRef = useRef<number | null>(null);

  const configRef = useRef(config);
  configRef.current = config;
  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;
  const bestBaseRef = useRef(0);
  bestBaseRef.current = Math.max(statBest, localBest);
  const propsRef = useRef({ gameId: game.id, variant: activeVariant, onResult, onNotice });
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  };

  const goPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const finishGame = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const cfg = configRef.current;
    const finalScore = scoreRef.current;
    const started = startedAtRef.current;
    const rawDuration =
      started === null ? 0 : Math.max(0, Date.now() - started);
    const durationMs =
      cfg.timeMs > 0 ? Math.min(rawDuration, cfg.timeMs) : rawDuration;
    const newBest = finalScore > bestBaseRef.current;
    const finalMoves = movesRef.current;
    const cleared = clearedRef.current;
    const maxChain = maxChainRef.current;
    const reason: "moves" | "time" = cfg.timeMs > 0 ? "time" : "moves";

    if (newBest) {
      writeStoredBest(bestKeyRef.current, finalScore);
      setLocalBest((previous) => Math.max(previous, finalScore));
    }

    if (!reportedRef.current) {
      reportedRef.current = true;
      const current = propsRef.current;
      current.onResult({
        gameId: current.gameId,
        variant: current.variant,
        mode: "solo",
        result: "complete",
        score: finalScore,
        durationMs,
        detail:
          reason === "time"
            ? `限时 ${formatClock(cfg.timeMs)} · 消除 ${cleared} 颗 · 最高连锁 ×${maxChain}`
            : `消除 ${cleared} 颗 · ${finalMoves} 步 · 最高连锁 ×${maxChain}`,
      });
      current.onNotice(
        `${newBest ? "新纪录！" : ""}本局 ${finalScore} 分 · 消除 ${cleared} 颗，已记入战绩`,
      );
    }

    animRef.current = null;
    selectedRef.current = null;
    popupsRef.current = [];
    pointerRef.current = null;
    setOver({
      score: finalScore,
      cleared,
      moves: finalMoves,
      maxChain,
      durationMs,
      target: cfg.target,
      newBest,
      reason,
    });
    goPhase("over");
  }, [goPhase]);

  const shuffleNowRef = useRef<() => void>(() => {});
  const shuffleNow = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    boardRef.current = shuffledBoard(boardRef.current);
    animRef.current = {
      kind: "shuffle",
      start: performance.now(),
      dur: 460,
      done: () => {},
    };
    propsRef.current.onNotice("没有可消除的组合，已自动洗牌");
  }, []);
  shuffleNowRef.current = shuffleNow;

  const resolveRef = useRef<(chain: number) => void>(() => {});
  const resolve = useCallback(
    (chain: number) => {
      if (phaseRef.current !== "playing") return;
      const board = boardRef.current;
      const matches = findMatches(board);

      if (matches.size === 0) {
        chainRef.current = 0;
        const cfg = configRef.current;
        if (cfg.moves > 0 && movesRef.current >= cfg.moves) {
          finishGame();
          return;
        }
        if (!hasAnyMove(board)) shuffleNowRef.current();
        return;
      }

      const points = scoreFor(matches, chain);
      chainRef.current = chain;
      maxChainRef.current = Math.max(maxChainRef.current, chain);
      scoreRef.current += points;
      clearedRef.current += matches.size;
      setScore(scoreRef.current);

      let sumCol = 0;
      let sumRow = 0;
      matches.forEach((index) => {
        sumCol += (index % BOARD_SIZE) + 0.5;
        sumRow += Math.floor(index / BOARD_SIZE) + 0.5;
      });
      popupsRef.current.push({
        col: sumCol / matches.size,
        row: sumRow / matches.size,
        text: `+${points}`,
        start: performance.now(),
        life: 840,
        color: chain > 1 ? "#ffb703" : paletteRef.current.popup,
      });
      if (popupsRef.current.length > 10) {
        popupsRef.current.splice(0, popupsRef.current.length - 10);
      }

      if (chain > 1) {
        comboSeqRef.current += 1;
        setComboFlash({ key: comboSeqRef.current, chain, points });
        if (comboTimerRef.current !== null) {
          window.clearTimeout(comboTimerRef.current);
        }
        comboTimerRef.current = window.setTimeout(() => {
          comboTimerRef.current = null;
          setComboFlash(null);
        }, 960);
      }

      animRef.current = {
        kind: "clear",
        cells: matches,
        start: performance.now(),
        dur: 200,
        done: () => {
          const nextBoard = boardRef.current;
          matches.forEach((index) => {
            nextBoard[index] = null;
          });
          const falls = collapseBoard(nextBoard);
          if (falls.length === 0) {
            resolveRef.current(chain + 1);
            return;
          }
          let maxGap = 0;
          for (const fall of falls) {
            maxGap = Math.max(maxGap, fall.row - fall.fromRow);
          }
          animRef.current = {
            kind: "fall",
            moves: falls,
            start: performance.now(),
            dur: 190 + Math.min(230, maxGap * 22),
            done: () => resolveRef.current(chain + 1),
          };
        },
      };
    },
    [finishGame],
  );
  resolveRef.current = resolve;

  const trySwapRef = useRef<(a: number, b: number) => void>(() => {});

  const resetReady = useCallback(() => {
    animRef.current = null;
    selectedRef.current = null;
    pointerRef.current = null;
    popupsRef.current = [];
    boardRef.current = createBoard();
    scoreRef.current = 0;
    movesRef.current = 0;
    chainRef.current = 0;
    clearedRef.current = 0;
    maxChainRef.current = 0;
    startedAtRef.current = null;
    reportedRef.current = false;
    setScore(0);
    setMoves(0);
    setTimeLeft(configRef.current.timeMs);
    setOver(null);
    setComboFlash(null);
    goPhase("ready");
  }, [goPhase]);

  const startGame = useCallback(() => {
    resetReady();
    boardRef.current = createBoard();
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    setTimeLeft(configRef.current.timeMs);
    goPhase("playing");
  }, [goPhase, resetReady]);

  const trySwap = useCallback(
    (a: number, b: number) => {
      if (phaseRef.current !== "playing" || animRef.current) return;
      const board = boardRef.current;
      if (!areAdjacent(a, b)) return;
      const first = board[a];
      const second = board[b];
      if (first === null || second === null || first === second) return;

      const dirX = (b % BOARD_SIZE) - (a % BOARD_SIZE);
      const dirY = Math.floor(b / BOARD_SIZE) - Math.floor(a / BOARD_SIZE);

      board[a] = second;
      board[b] = first;
      selectedRef.current = null;

      if (findMatches(board).size === 0) {
        animRef.current = {
          kind: "swap",
          a,
          b,
          dirX,
          dirY,
          start: performance.now(),
          dur: 170,
          done: () => {
            const current = boardRef.current;
            const back = current[a];
            current[a] = current[b];
            current[b] = back;
            animRef.current = {
              kind: "swap",
              a,
              b,
              dirX,
              dirY,
              start: performance.now(),
              dur: 170,
              done: () => {},
            };
          },
        };
        return;
      }

      movesRef.current += 1;
      setMoves(movesRef.current);
      animRef.current = {
        kind: "swap",
        a,
        b,
        dirX,
        dirY,
        start: performance.now(),
        dur: 170,
        done: () => resolveRef.current(1),
      };
    },
    [],
  );
  trySwapRef.current = trySwap;

  const tapCell = useCallback(
    (index: number) => {
      if (phaseRef.current !== "playing" || animRef.current) return;
      const selected = selectedRef.current;
      if (selected !== null && selected !== index) {
        if (areAdjacent(selected, index)) {
          trySwapRef.current(selected, index);
          return;
        }
        selectedRef.current = index;
        return;
      }
      selectedRef.current = selected === index ? null : index;
    },
    [],
  );

  const cellFromEvent = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): number => {
      const canvas = canvasRef.current;
      if (!canvas) return -1;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return -1;
      const geometry = boardGeometry(rect.width, rect.height);
      const col = Math.floor(
        (event.clientX - rect.left - geometry.ox) / geometry.cell,
      );
      const row = Math.floor(
        (event.clientY - rect.top - geometry.oy) / geometry.cell,
      );
      if (col < 0 || col >= BOARD_SIZE || row < 0 || row >= BOARD_SIZE) {
        return -1;
      }
      return row * BOARD_SIZE + col;
    },
    [],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (phaseRef.current !== "playing") return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const index = cellFromEvent(event);
      if (index < 0) return;
      pointerRef.current = {
        id: event.pointerId,
        start: index,
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 老浏览器不支持 pointer capture 时，退回普通的点击选择。
      }
    },
    [cellFromEvent],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const pointer = pointerRef.current;
      if (!pointer || pointer.id !== event.pointerId || pointer.moved) return;
      if (phaseRef.current !== "playing" || animRef.current) return;

      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const threshold = Math.max(8, boardGeometry(rect.width, rect.height).cell * 0.3);
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return;

      pointer.moved = true;
      const startRow = Math.floor(pointer.start / BOARD_SIZE);
      const startCol = pointer.start % BOARD_SIZE;
      const stepCol = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0;
      const stepRow = Math.abs(dy) > Math.abs(dx) ? Math.sign(dy) : 0;
      const targetRow = startRow + stepRow;
      const targetCol = startCol + stepCol;
      if (
        targetRow < 0 ||
        targetRow >= BOARD_SIZE ||
        targetCol < 0 ||
        targetCol >= BOARD_SIZE
      ) {
        return;
      }
      trySwapRef.current(pointer.start, targetRow * BOARD_SIZE + targetCol);
    },
    [],
  );

  const endPointer = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const pointer = pointerRef.current;
      if (!pointer || pointer.id !== event.pointerId) return;
      pointerRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // 已经释放或浏览器不支持时忽略。
      }
      if (cancelled || pointer.moved) return;
      const index = cellFromEvent(event);
      if (index === pointer.start) tapCell(index);
    },
    [cellFromEvent, tapCell],
  );

  const draw = (now: number) => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    if (!canvas || !ctx) return;
    const { width, height } = viewRef.current;
    if (width <= 0 || height <= 0) return;

    const palette = paletteRef.current;
    const { cell, ox, oy } = boardGeometry(width, height);
    const anim = animRef.current;
    const swapEase =
      anim?.kind === "swap"
        ? easeOutCubic(clamp((now - anim.start) / anim.dur, 0, 1))
        : 0;
    const clearEase =
      anim?.kind === "clear"
        ? clamp((now - anim.start) / anim.dur, 0, 1)
        : 0;
    const fallEase =
      anim?.kind === "fall"
        ? easeOutCubic(clamp((now - anim.start) / anim.dur, 0, 1))
        : 0;
    const shuffleEase =
      anim?.kind === "shuffle"
        ? clamp((now - anim.start) / anim.dur, 0, 1)
        : 0;
    const shuffleAlpha =
      anim?.kind === "shuffle"
        ? 0.18 + 0.82 * easeOutCubic(shuffleEase)
        : 1;
    const shuffleScale =
      anim?.kind === "shuffle"
        ? 0.96 + 0.04 * easeOutCubic(shuffleEase)
        : 1;

    ctx.clearRect(0, 0, width, height);

    ctx.save();
    const boardSize = cell * BOARD_SIZE;
    ctx.translate(ox + boardSize / 2, oy + boardSize / 2);
    ctx.scale(shuffleScale, shuffleScale);
    ctx.translate(-(ox + boardSize / 2), -(oy + boardSize / 2));

    roundedRectPath(ctx, ox, oy, boardSize, boardSize, cell * 0.34);
    ctx.fillStyle = palette.board;
    ctx.fill();

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const x = ox + col * cell + cell * 0.045;
        const y = oy + row * cell + cell * 0.045;
        roundedRectPath(ctx, x, y, cell * 0.91, cell * 0.91, cell * 0.24);
        ctx.fillStyle = (row + col) % 2 === 0 ? palette.cellA : palette.cellB;
        ctx.fill();
      }
    }

    roundedRectPath(ctx, ox, oy, boardSize, boardSize, cell * 0.34);
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = Math.max(1, cell * 0.025);
    ctx.stroke();

    // 新宝石从顶部补进来：裁到棋盘内，看起来像从棋盘上沿落入。
    roundedRectPath(ctx, ox, oy, boardSize, boardSize, cell * 0.34);
    ctx.save();
    ctx.clip();

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const index = row * BOARD_SIZE + col;
        const kind = boardRef.current[index];
        if (kind === null || kind === undefined) continue;

        let offsetX = 0;
        let offsetY = 0;
        if (anim?.kind === "swap") {
          if (index === anim.a) {
            offsetX = anim.dirX * cell * (1 - swapEase);
            offsetY = anim.dirY * cell * (1 - swapEase);
          } else if (index === anim.b) {
            offsetX = -anim.dirX * cell * (1 - swapEase);
            offsetY = -anim.dirY * cell * (1 - swapEase);
          }
        } else if (anim?.kind === "fall") {
          for (const fall of anim.moves) {
            if (fall.index === index) {
              offsetY = (fall.fromRow - fall.row) * cell * (1 - fallEase);
              break;
            }
          }
        }

        let scale = 1;
        let alpha = shuffleAlpha;
        if (anim?.kind === "clear" && anim.cells.has(index)) {
          scale = Math.max(0, 1 - clearEase * 1.1);
          alpha *= 1 - clearEase * 0.35;
        }

        const cx = ox + col * cell + cell / 2 + offsetX;
        const cy = oy + row * cell + cell / 2 + offsetY;
        drawGem(ctx, kind, cx, cy, cell * 0.4, scale, alpha);
      }
    }

    if (anim?.kind === "clear") {
      anim.cells.forEach((index) => {
        const row = Math.floor(index / BOARD_SIZE);
        const col = index % BOARD_SIZE;
        const cx = ox + col * cell + cell / 2;
        const cy = oy + row * cell + cell / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, cell * (0.3 + clearEase * 0.34), 0, Math.PI * 2);
        ctx.strokeStyle = palette.select;
        ctx.globalAlpha = (1 - clearEase) * 0.7;
        ctx.lineWidth = Math.max(1.2, cell * 0.05);
        ctx.stroke();
        ctx.globalAlpha = 1;
      });
    }

    const selected = selectedRef.current;
    if (selected !== null && phaseRef.current === "playing" && !anim) {
      const row = Math.floor(selected / BOARD_SIZE);
      const col = selected % BOARD_SIZE;
      const x = ox + col * cell + cell * 0.055;
      const y = oy + row * cell + cell * 0.055;
      roundedRectPath(ctx, x, y, cell * 0.89, cell * 0.89, cell * 0.24);
      ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
      ctx.fill();
      ctx.setLineDash([cell * 0.15, cell * 0.11]);
      ctx.lineDashOffset = -now * 0.025;
      ctx.strokeStyle = palette.select;
      ctx.lineWidth = Math.max(2, cell * 0.06);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    popupsRef.current = popupsRef.current.filter(
      (popup) => now - popup.start < popup.life,
    );
    for (const popup of popupsRef.current) {
      const progress = clamp((now - popup.start) / popup.life, 0, 1);
      const x = ox + popup.col * cell;
      const y = oy + popup.row * cell - easeOutCubic(progress) * cell * 0.9;
      ctx.globalAlpha = 1 - progress * progress;
      ctx.font = `700 ${Math.max(11, cell * 0.32)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif`;
      ctx.fillStyle = popup.color;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = Math.max(2, cell * 0.06);
      ctx.strokeText(popup.text, x, y);
      ctx.fillText(popup.text, x, y);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  };

  const paintRef = useRef<(now: number) => void>(() => {});
  paintRef.current = (now: number) => {
    const anim = animRef.current;
    if (anim && now - anim.start >= anim.dur) {
      animRef.current = null;
      anim.done();
    }
    draw(now);
  };

  // 画布按 CSS 尺寸 × DPR（1–3 倍）放大，Retina / 手机都不发虚。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
      const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;
      viewRef.current = { width: rect.width, height: rect.height, dpr };
      paletteRef.current = readPalette(rootRef.current);
    };

    resize();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);

  // 深浅色切换时重新读一次画布配色。
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const update = () => {
      paletteRef.current = readPalette(root);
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
  }, []);

  // 计时：限时模式倒计时结束就结算；步数模式只在 HUD 里显示步数。
  useEffect(() => {
    if (phase !== "playing") return;
    const tick = () => {
      if (phaseRef.current !== "playing") return;
      const started = startedAtRef.current;
      if (started === null) return;
      const cfg = configRef.current;
      if (cfg.timeMs <= 0) return;
      const left = Math.max(0, cfg.timeMs - (Date.now() - started));
      setTimeLeft(left);
      if (left <= 0) finishGame();
    };
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [phase, finishGame]);

  const resetReadyRef = useRef(resetReady);
  resetReadyRef.current = resetReady;

  // 切换难度 / 首次挂载：读本档最高分，摆一张待开始的棋盘。
  useEffect(() => {
    setLocalBest(readStoredBest(bestKey));
    resetReadyRef.current();
  }, [bestKey]);

  // 动画 + 绘制循环：一直跑到卸载，空闲时只画静态棋盘。
  useEffect(() => {
    let frame = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      paintRef.current(now);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    return () => {
      if (comboTimerRef.current !== null) {
        window.clearTimeout(comboTimerRef.current);
        comboTimerRef.current = null;
      }
    };
  }, []);

  const best = Math.max(statBest, localBest, score);
  const target = config.target;
  const progress = clamp(Math.round((score / target) * 100), 0, 100);
  const achieved = score >= target;
  const canPlay = phase === "playing";

  const modeNote =
    game.variants.length > 1
      ? game.variants.find((item) => item.id === activeVariant)?.note ?? config.note
      : config.note;

  return (
    <div className="c2-game c2-match3-game" data-testid="match3-game" ref={rootRef}>
      <div className="c2-toolbar">
        <div className="c2-brand">
          <span className="c2-eyebrow">MATCH 3 · CANDY</span>
          <b className="c2-title">宝石消消乐</b>
        </div>
        <div className="c2-toolbar-actions">
          {game.variants.length > 1 ? (
            <div className="c2-seg" role="tablist" aria-label="消消乐模式">
              {game.variants.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={item.id === activeVariant}
                  className={item.id === activeVariant ? "active" : ""}
                  onClick={() => {
                    if (item.id !== activeVariant) onVariantChange(item.id);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className="c2-btn"
            data-testid="match3-restart"
            aria-label="重新开始一局消消乐"
            onClick={startGame}
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
        </div>
      </div>

      <div className="c2-hud">
        <div className="c2-stat c2-stat-score">
          <small>分数</small>
          <b data-testid="match3-score">{score}</b>
        </div>
        <div className="c2-stat">
          <small>{activeMode === "timed" ? "剩余" : "步数"}</small>
          <b>
            {activeMode === "timed"
              ? formatClock(timeLeft)
              : `${moves}/${config.moves}`}
          </b>
        </div>
        <div className="c2-stat c2-stat-target">
          <small>目标</small>
          <b>{achieved ? "达标" : target}</b>
        </div>
        <div className="c2-stat">
          <small>最高</small>
          <b>{best}</b>
        </div>
      </div>

      <div className="c2-progress" aria-hidden="true">
        <i className={achieved ? "done" : ""} style={{ width: `${progress}%` }} />
      </div>

      <div
        className="c2-stage c2-match-stage"
        data-testid="match3-board"
        ref={stageRef}
        role="application"
        tabIndex={0}
        aria-label="8 乘 8 消消乐棋盘。手机在宝石上滑动交换，电脑点击两颗相邻宝石或按住拖动。"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endPointer(event, false)}
        onPointerCancel={(event) => endPointer(event, true)}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas ref={canvasRef} className="c2-canvas" aria-hidden="true" />

        {comboFlash && canPlay ? (
          <div key={comboFlash.key} className="c2-combo" aria-live="polite">
            连锁 ×{comboFlash.chain}
            <small>+{comboFlash.points}</small>
          </div>
        ) : null}

        {phase !== "playing" ? (
          <div
            className={`c2-overlay c2-overlay-${phase}`}
            data-testid="match3-overlay"
          >
            <div className="c2-card">
              <div className="c2-art c2-art-match" aria-hidden="true">
                <span className="c2-gem g1" />
                <span className="c2-gem g2" />
                <span className="c2-gem g3" />
              </div>

              <div className="c2-card-heading">
                <small>
                  {phase === "ready"
                    ? "MATCH 3"
                    : over?.reason === "time"
                      ? "TIME UP"
                      : "GAME OVER"}
                </small>
                <b>
                  {phase === "ready"
                    ? "宝石消消乐"
                    : over?.reason === "time"
                      ? "时间到啦"
                      : "步数用完啦"}
                </b>
              </div>

              {phase === "ready" ? (
                <>
                  <p className="c2-copy">
                    交换相邻宝石，连成 3 个以上就能消除。
                    下落补新时会自动连锁，连锁越高得分越猛。
                  </p>
                  <p className="c2-mode-note">{modeNote}</p>
                  <button
                    type="button"
                    className="c2-btn c2-btn-primary"
                    data-testid="match3-start"
                    onClick={startGame}
                  >
                    <Icon name="play" size={16} />
                    开始游戏
                  </button>
                  <small className="c2-best-line">
                    历史最高 {best} 分 · 目标 {target}
                  </small>
                </>
              ) : null}

              {phase === "over" && over ? (
                <>
                  {over.newBest ? <span className="c2-record">新纪录</span> : null}
                  <div className="c2-result-grid">
                    <span>
                      <small>本局</small>
                      <b>{over.score}</b>
                    </span>
                    <span>
                      <small>消除</small>
                      <b>{over.cleared}</b>
                    </span>
                    <span>
                      <small>最高连锁</small>
                      <b>×{over.maxChain}</b>
                    </span>
                  </div>
                  <p className="c2-result-line">
                    用时 {formatClock(over.durationMs)} ·{" "}
                    {over.reason === "time"
                      ? `限时 ${formatClock(config.timeMs)}`
                      : `${over.moves} 步`}{" "}
                    · {over.score >= over.target ? "达成目标" : `目标 ${over.target}`}
                  </p>
                  <div className="c2-card-actions">
                    <button
                      type="button"
                      className="c2-btn c2-btn-primary"
                      data-testid="match3-replay"
                      onClick={startGame}
                    >
                      <Icon name="refresh" size={15} />
                      再来一局
                    </button>
                  </div>
                  <small className="c2-best-line">历史最高 {best} 分</small>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <div className="c2-foot">
        <span>
          <Icon name="grid" size={13} />
          手机滑动 · 电脑点击 / 拖动
        </span>
        <span className="c2-foot-spacer" />
        <span>{achieved ? "目标已达成" : `还差 ${Math.max(0, target - score)} 分达标`}</span>
      </div>
    </div>
  );
}
