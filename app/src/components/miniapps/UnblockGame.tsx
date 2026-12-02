import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./wordpuzzle.css";

type Phase = "idle" | "playing" | "won";

type Piece = {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  horizontal: boolean;
  red: boolean;
};

type Move = {
  pieceId: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
};

type BestEntry = { moves: number; durationMs: number; score: number };
type BestMap = Record<string, BestEntry>;

type PieceSpec = readonly [number, number, number, number];
type LevelSpec = {
  /** 用多格滑动作为一步时，BFS 得到的最短步数。 */
  par: number;
  pieces: readonly PieceSpec[];
};

type DragState = {
  pieceId: number;
  pointerId: number;
  startX: number;
  startY: number;
  left: number;
  right: number;
  up: number;
  down: number;
  moved: boolean;
};

const SIZE = 6;
const GOAL_X = SIZE - 2;
const BEST_KEY = "paopao:wordpuzzle:unblock:best";

/**
 * 24 个关卡由离线生成器随机生成，并用 BFS 逐关验证可解；
 * par 是「一次滑动可移动多格」口径下的最短步数。
 * 每关第一个元组永远是红色目标块 [x, y, w, h]。
 */
const LEVELS: readonly LevelSpec[] = [
  { par: 3, pieces: [[3, 3, 2, 1], [2, 2, 1, 3], [3, 0, 2, 1], [5, 2, 1, 3], [1, 0, 1, 3], [1, 5, 2, 1], [0, 1, 1, 2], [3, 2, 2, 1], [3, 1, 3, 1]] }, // 1
  { par: 3, pieces: [[3, 3, 2, 1], [4, 1, 2, 1], [4, 5, 2, 1], [1, 0, 2, 1], [5, 2, 1, 2], [1, 3, 1, 3], [2, 1, 1, 3], [3, 0, 3, 1], [0, 1, 1, 3], [4, 4, 2, 1]] }, // 2
  { par: 4, pieces: [[1, 3, 2, 1], [1, 4, 2, 1], [4, 1, 1, 3], [5, 2, 1, 3], [0, 2, 1, 2], [3, 0, 3, 1], [0, 0, 1, 2], [0, 4, 1, 2], [3, 5, 3, 1]] }, // 3
  { par: 4, pieces: [[3, 3, 2, 1], [0, 3, 2, 1], [0, 2, 2, 1], [5, 1, 1, 3], [2, 4, 2, 1], [1, 0, 2, 1], [0, 5, 3, 1], [3, 0, 3, 1], [2, 2, 3, 1], [5, 4, 1, 2]] }, // 4
  { par: 4, pieces: [[3, 2, 2, 1], [5, 1, 1, 3], [3, 4, 1, 2], [0, 0, 1, 3], [4, 5, 2, 1], [2, 1, 2, 1], [2, 2, 1, 3], [0, 4, 1, 2], [1, 0, 3, 1], [1, 2, 1, 2], [1, 5, 2, 1], [4, 0, 2, 1]] }, // 5
  { par: 5, pieces: [[1, 3, 2, 1], [1, 0, 1, 2], [4, 2, 2, 1], [3, 4, 1, 2], [5, 3, 1, 3], [0, 0, 1, 3], [1, 5, 2, 1], [4, 3, 1, 3], [4, 1, 2, 1]] }, // 6
  { par: 5, pieces: [[1, 3, 2, 1], [4, 2, 1, 2], [1, 0, 3, 1], [3, 1, 1, 3], [2, 4, 2, 1], [1, 1, 2, 1], [0, 2, 1, 2], [4, 0, 1, 2], [5, 2, 1, 3], [0, 5, 3, 1]] }, // 7
  { par: 5, pieces: [[0, 3, 2, 1], [5, 3, 1, 3], [2, 0, 3, 1], [2, 3, 1, 2], [4, 2, 2, 1], [1, 1, 1, 2], [4, 4, 1, 2], [0, 1, 1, 2], [3, 3, 1, 2], [2, 1, 3, 1], [0, 4, 2, 1]] }, // 8
  { par: 6, pieces: [[2, 2, 2, 1], [0, 4, 1, 2], [0, 0, 1, 3], [4, 1, 1, 2], [5, 1, 1, 3], [2, 3, 1, 2], [1, 3, 1, 2], [4, 0, 2, 1], [3, 5, 3, 1], [1, 1, 2, 1], [1, 0, 3, 1], [1, 5, 2, 1]] }, // 9
  { par: 6, pieces: [[2, 2, 2, 1], [4, 5, 2, 1], [3, 4, 3, 1], [1, 3, 1, 2], [2, 3, 1, 2], [4, 0, 1, 2], [0, 2, 1, 2], [1, 1, 3, 1], [5, 0, 1, 3]] }, // 10
  { par: 6, pieces: [[1, 3, 2, 1], [1, 2, 2, 1], [2, 5, 3, 1], [0, 2, 1, 3], [1, 1, 2, 1], [5, 2, 1, 2], [4, 3, 1, 2], [4, 0, 1, 2], [1, 4, 1, 2]] }, // 11
  { par: 7, pieces: [[0, 3, 2, 1], [2, 3, 1, 2], [3, 2, 3, 1], [5, 3, 1, 2], [1, 1, 1, 2], [5, 0, 1, 2], [1, 5, 3, 1], [2, 0, 3, 1], [2, 1, 1, 2], [0, 0, 1, 2]] }, // 12
  { par: 7, pieces: [[1, 2, 2, 1], [2, 5, 3, 1], [2, 0, 3, 1], [5, 0, 1, 3], [2, 4, 2, 1], [0, 1, 1, 3], [1, 3, 3, 1], [4, 2, 1, 2], [0, 4, 1, 2], [2, 1, 3, 1], [4, 4, 2, 1]] }, // 13
  { par: 8, pieces: [[1, 3, 2, 1], [4, 2, 1, 2], [5, 3, 1, 3], [0, 2, 1, 2], [3, 3, 1, 3], [1, 2, 3, 1], [3, 1, 2, 1], [3, 0, 2, 1], [1, 4, 2, 1]] }, // 14
  { par: 8, pieces: [[0, 2, 2, 1], [5, 2, 1, 3], [3, 1, 3, 1], [2, 2, 1, 3], [1, 5, 2, 1], [3, 0, 2, 1], [3, 5, 3, 1], [0, 3, 2, 1], [1, 0, 2, 1], [3, 2, 1, 2]] }, // 15
  { par: 8, pieces: [[1, 2, 2, 1], [3, 4, 3, 1], [3, 1, 1, 2], [4, 0, 2, 1], [4, 1, 1, 3], [0, 1, 1, 2], [0, 3, 1, 3], [5, 1, 1, 3], [2, 4, 1, 2]] }, // 16
  { par: 9, pieces: [[1, 2, 2, 1], [4, 2, 1, 3], [0, 4, 1, 2], [3, 0, 1, 2], [4, 0, 1, 2], [3, 5, 3, 1], [1, 4, 1, 2], [5, 1, 1, 2], [1, 0, 1, 2], [3, 2, 1, 3], [0, 2, 1, 2], [2, 4, 1, 2]] }, // 17
  { par: 9, pieces: [[0, 3, 2, 1], [3, 2, 3, 1], [1, 1, 1, 2], [2, 2, 1, 3], [4, 4, 2, 1], [0, 0, 1, 3], [2, 0, 3, 1], [5, 0, 1, 2], [1, 5, 2, 1]] }, // 18
  { par: 10, pieces: [[1, 3, 2, 1], [3, 1, 3, 1], [4, 2, 1, 2], [2, 5, 3, 1], [2, 4, 2, 1], [0, 2, 1, 3], [1, 4, 1, 2], [0, 0, 3, 1], [2, 1, 1, 2], [1, 1, 1, 2], [4, 4, 2, 1]] }, // 19
  { par: 10, pieces: [[0, 2, 2, 1], [3, 0, 1, 2], [0, 5, 2, 1], [0, 0, 1, 2], [4, 5, 2, 1], [1, 0, 2, 1], [3, 4, 1, 2], [1, 3, 1, 2], [4, 1, 1, 3], [2, 2, 1, 2], [5, 1, 1, 2], [2, 4, 1, 2]] }, // 20
  { par: 11, pieces: [[0, 2, 2, 1], [3, 3, 2, 1], [0, 0, 3, 1], [0, 5, 3, 1], [2, 1, 1, 3], [5, 1, 1, 2], [5, 3, 1, 2], [1, 4, 3, 1], [4, 1, 1, 2], [0, 3, 2, 1]] }, // 21
  { par: 12, pieces: [[1, 2, 2, 1], [0, 1, 1, 2], [2, 0, 1, 2], [2, 5, 3, 1], [2, 4, 2, 1], [4, 0, 1, 3], [3, 1, 1, 3], [1, 3, 1, 2], [0, 3, 1, 2], [5, 1, 1, 3]] }, // 22
  { par: 13, pieces: [[1, 3, 2, 1], [3, 2, 1, 3], [2, 1, 2, 1], [5, 4, 1, 2], [4, 2, 1, 3], [2, 0, 2, 1], [2, 5, 2, 1], [5, 0, 1, 2], [0, 2, 1, 3], [1, 1, 1, 2], [0, 0, 1, 2]] }, // 23
  { par: 17, pieces: [[1, 3, 2, 1], [3, 1, 2, 1], [0, 0, 2, 1], [3, 2, 1, 2], [4, 2, 1, 2], [3, 4, 1, 2], [4, 0, 2, 1], [5, 1, 1, 3], [1, 1, 1, 2], [0, 3, 1, 3], [4, 4, 1, 2], [2, 0, 1, 2]] }, // 24
];

function makePieces(level: LevelSpec): Piece[] {
  return level.pieces.map(([x, y, w, h], index) => ({
    id: index,
    x,
    y,
    w,
    h,
    horizontal: w > h,
    red: index === 0,
  }));
}

function canPlace(
  pieces: readonly Piece[],
  piece: Piece,
  x: number,
  y: number,
): boolean {
  if (x < 0 || y < 0 || x + piece.w > SIZE || y + piece.h > SIZE) {
    return false;
  }
  for (const other of pieces) {
    if (other.id === piece.id) continue;
    if (
      x < other.x + other.w &&
      x + piece.w > other.x &&
      y < other.y + other.h &&
      y + piece.h > other.y
    ) {
      return false;
    }
  }
  return true;
}

/** 沿着一个方向最多能滑几格。 */
function slideDistance(
  pieces: readonly Piece[],
  piece: Piece,
  dx: number,
  dy: number,
): number {
  if (dx === 0 && dy === 0) return 0;
  let distance = 0;
  for (let step = 1; step < SIZE; step += 1) {
    if (!canPlace(pieces, piece, piece.x + dx * step, piece.y + dy * step)) {
      break;
    }
    distance = step;
  }
  return distance;
}

function readBest(): BestMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    const result: BestMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!/^[1-9]\d*$/.test(key) || !value || typeof value !== "object") {
        continue;
      }
      const entry = value as {
        moves?: unknown;
        durationMs?: unknown;
        score?: unknown;
      };
      const moves =
        typeof entry.moves === "number" &&
        Number.isFinite(entry.moves) &&
        entry.moves > 0
          ? Math.round(entry.moves)
          : 0;
      const durationMs =
        typeof entry.durationMs === "number" &&
        Number.isFinite(entry.durationMs) &&
        entry.durationMs > 0
          ? Math.round(entry.durationMs)
          : 0;
      const score =
        typeof entry.score === "number" && Number.isFinite(entry.score)
          ? Math.max(0, Math.round(entry.score))
          : 0;
      if (moves > 0 || score > 0) {
        result[key] = { moves, durationMs, score };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeBest(best: BestMap) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // 私密模式 / 存储被禁用时只保留当前会话里的最佳成绩。
  }
}

function minimumPositive(
  values: Array<number | null | undefined>,
): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      continue;
    }
    if (result === null || value < result) result = value;
  }
  return result;
}

function scoreOf(steps: number, par: number, durationMs: number): number {
  const seconds = Math.floor(durationMs / 1000);
  const extra = Math.max(0, par - steps);
  return Math.max(100, 520 + par * 45 + extra * 90 - seconds * 4);
}

function starsFor(steps: number, par: number): number {
  if (steps <= par) return 3;
  if (steps <= par + 3) return 2;
  return 1;
}

export function UnblockGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [levelIndex, setLevelIndex] = useState(0);
  const [pieces, setPieces] = useState<Piece[]>(() => makePieces(LEVELS[0]));
  const [phase, setPhase] = useState<Phase>("idle");
  const [steps, setSteps] = useState(0);
  const [history, setHistory] = useState<Move[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [preview, setPreview] = useState<{
    pieceId: number;
    dx: number;
    dy: number;
  } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [score, setScore] = useState(0);
  const [best, setBest] = useState<BestMap>(() => readBest());
  const [roundId, setRoundId] = useState(0);

  const boardRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const piecesRef = useRef(pieces);
  const phaseRef = useRef<Phase>("idle");
  const stepsRef = useRef(0);
  const historyRef = useRef<Move[]>([]);
  const levelRef = useRef(0);
  const bestRef = useRef<BestMap>(best);
  const selectedRef = useRef<number | null>(null);
  const previewRef = useRef<{
    pieceId: number;
    dx: number;
    dy: number;
  } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressBoardClickRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);

  piecesRef.current = pieces;
  phaseRef.current = phase;
  stepsRef.current = steps;
  historyRef.current = history;
  levelRef.current = levelIndex;
  bestRef.current = best;
  selectedRef.current = selectedId;
  previewRef.current = preview;

  const level = LEVELS[levelIndex];
  const par = level.par;
  const levelNumber = levelIndex + 1;
  const bestEntry = best[String(levelNumber)];
  const variantStat =
    stat?.variants.find((item) => item.variant === variant) ?? stat;
  const bestScore = Math.max(
    bestEntry?.score ?? 0,
    variantStat?.bestScore ?? 0,
    score,
  );
  const bestTime = minimumPositive([
    bestEntry?.durationMs,
    variantStat?.bestDurationMs,
  ]);
  const displayDuration = phase === "won" ? finalDuration : elapsed;
  const redPiece = pieces.find((piece) => piece.red) ?? pieces[0];
  const exitY = redPiece?.y ?? 2;
  const playing = phase === "playing";

  const finish = useCallback(
    (stepsUsed: number) => {
      const index = levelRef.current;
      const spec = LEVELS[index];
      const startedAt = startedAtRef.current;
      const duration =
        startedAt === null ? 0 : Math.max(1, Date.now() - startedAt);
      const finalScore = scoreOf(stepsUsed, spec.par, duration);

      phaseRef.current = "won";
      setPhase("won");
      setScore(finalScore);
      setFinalDuration(duration);
      setElapsed(duration);
      setSelectedId(null);
      setPreview(null);
      previewRef.current = null;

      const key = String(index + 1);
      const previous = bestRef.current[key];
      const nextBest: BestMap = {
        ...bestRef.current,
        [key]: {
          moves:
            previous?.moves && previous.moves > 0
              ? Math.min(previous.moves, stepsUsed)
              : stepsUsed,
          durationMs:
            previous?.durationMs && previous.durationMs > 0
              ? Math.min(previous.durationMs, duration)
              : duration,
          score: Math.max(previous?.score ?? 0, finalScore),
        },
      };
      bestRef.current = nextBest;
      setBest(nextBest);
      writeBest(nextBest);

      if (reportedRef.current) return;
      reportedRef.current = true;
      onResult({
        gameId: game.id,
        variant: game.defaultVariant,
        mode: "solo",
        result: "win",
        score: finalScore,
        durationMs: duration,
        detail: `第 ${index + 1} 关 · ${stepsUsed} 步 · 标准 ${spec.par} 步 · 用时 ${formatClock(duration)}`,
      });
      onNotice(
        `第 ${index + 1} 关通关！${stepsUsed} 步完成（标准 ${spec.par} 步）· ${formatClock(duration)} · ${finalScore} 分，已记入战绩`,
      );
    },
    [game.defaultVariant, game.id, onNotice, onResult],
  );

  const commitShift = useCallback(
    (pieceId: number, requestedX: number, requestedY: number): boolean => {
      if (phaseRef.current !== "playing") return false;
      const current = piecesRef.current;
      const piece = current.find((item) => item.id === pieceId);
      if (!piece) return false;
      if (piece.horizontal && requestedY !== 0) return false;
      if (!piece.horizontal && requestedX !== 0) return false;

      const dx = Math.sign(requestedX);
      const dy = Math.sign(requestedY);
      if (dx === 0 && dy === 0) return false;
      const limit = slideDistance(current, piece, dx, dy);
      const distance = Math.min(
        Math.max(Math.abs(requestedX), Math.abs(requestedY)),
        limit,
      );
      if (distance <= 0) return false;

      const nextX = piece.x + dx * distance;
      const nextY = piece.y + dy * distance;
      const next = current.map((item) =>
        item.id === pieceId ? { ...item, x: nextX, y: nextY } : item,
      );
      const move: Move = {
        pieceId,
        fromX: piece.x,
        fromY: piece.y,
        toX: nextX,
        toY: nextY,
      };

      piecesRef.current = next;
      setPieces(next);
      const nextSteps = stepsRef.current + 1;
      stepsRef.current = nextSteps;
      setSteps(nextSteps);
      historyRef.current = [...historyRef.current, move];
      setHistory(historyRef.current);
      selectedRef.current = pieceId;
      setSelectedId(pieceId);
      setPreview(null);
      previewRef.current = null;
      dragRef.current = null;

      if (piece.red && nextX + piece.w === SIZE) {
        finish(nextSteps);
      }
      return true;
    },
    [finish],
  );

  const beginLevel = useCallback((nextIndex: number) => {
    const normalized =
      ((nextIndex % LEVELS.length) + LEVELS.length) % LEVELS.length;
    const fresh = makePieces(LEVELS[normalized]);
    levelRef.current = normalized;
    setLevelIndex(normalized);
    piecesRef.current = fresh;
    setPieces(fresh);
    stepsRef.current = 0;
    setSteps(0);
    historyRef.current = [];
    setHistory([]);
    selectedRef.current = null;
    setSelectedId(null);
    previewRef.current = null;
    setPreview(null);
    dragRef.current = null;
    suppressBoardClickRef.current = false;
    phaseRef.current = "playing";
    setPhase("playing");
    setScore(0);
    setElapsed(0);
    setFinalDuration(0);
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    setRoundId((value) => value + 1);
  }, []);

  const restart = useCallback(() => {
    beginLevel(levelRef.current);
  }, [beginLevel]);

  const nextLevel = useCallback(() => {
    beginLevel(levelRef.current + 1);
  }, [beginLevel]);

  const undo = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const actions = historyRef.current;
    if (!actions.length) return;
    const last = actions[actions.length - 1];
    const nextHistory = actions.slice(0, -1);
    const next = piecesRef.current.map((piece) =>
      piece.id === last.pieceId
        ? { ...piece, x: last.fromX, y: last.fromY }
        : piece,
    );
    piecesRef.current = next;
    setPieces(next);
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    const nextSteps = Math.max(0, stepsRef.current - 1);
    stepsRef.current = nextSteps;
    setSteps(nextSteps);
    selectedRef.current = last.pieceId;
    setSelectedId(last.pieceId);
    setPreview(null);
    previewRef.current = null;
    dragRef.current = null;
  }, []);

  // 计时：只在 playing 阶段走。
  useEffect(() => {
    if (phase !== "playing") return;
    const tick = () => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [phase, roundId]);

  const releasePointer = (pieceId: number, pointerId: number) => {
    const piece = boardRef.current?.querySelector(
      `[data-piece="${pieceId}"]`,
    ) as HTMLElement | null;
    if (!piece) return;
    try {
      if (
        typeof piece.hasPointerCapture === "function" &&
        piece.hasPointerCapture(pointerId)
      ) {
        piece.releasePointerCapture(pointerId);
      }
    } catch {
      // 指针已释放时忽略。
    }
  };

  const handlePiecePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    piece: Piece,
  ) => {
    if (phaseRef.current !== "playing") return;
    if (dragRef.current) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 某些浏览器在指针已释放时会抛错，直接继续即可。
    }
    event.currentTarget.focus({ preventScroll: true });

    const current = piecesRef.current;
    const target = current.find((item) => item.id === piece.id);
    if (!target) return;
    const drag: DragState = {
      pieceId: target.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: target.horizontal ? slideDistance(current, target, -1, 0) : 0,
      right: target.horizontal ? slideDistance(current, target, 1, 0) : 0,
      up: target.horizontal ? 0 : slideDistance(current, target, 0, -1),
      down: target.horizontal ? 0 : slideDistance(current, target, 0, 1),
      moved: false,
    };
    dragRef.current = drag;
    suppressBoardClickRef.current = true;
    selectedRef.current = piece.id;
    setSelectedId(piece.id);
    const nextPreview = { pieceId: piece.id, dx: 0, dy: 0 };
    previewRef.current = nextPreview;
    setPreview(nextPreview);
  };

  const handlePiecePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
    piece: Piece,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pieceId !== piece.id) return;
    event.preventDefault();
    const grid = gridRef.current;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const cell = rect.width / SIZE;
    if (cell <= 0) return;

    let dx = 0;
    let dy = 0;
    if (piece.horizontal) {
      const raw = (event.clientX - drag.startX) / cell;
      dx = Math.max(-drag.left, Math.min(drag.right, Math.round(raw)));
      if (Math.abs(event.clientX - drag.startX) > 6) drag.moved = true;
    } else {
      const raw = (event.clientY - drag.startY) / cell;
      dy = Math.max(-drag.up, Math.min(drag.down, Math.round(raw)));
      if (Math.abs(event.clientY - drag.startY) > 6) drag.moved = true;
    }
    const nextPreview = { pieceId: piece.id, dx, dy };
    previewRef.current = nextPreview;
    setPreview(nextPreview);
  };

  const handlePiecePointerUp = (
    event: ReactPointerEvent<HTMLDivElement>,
    piece: Piece,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pieceId !== piece.id) return;
    releasePointer(piece.id, drag.pointerId);
    dragRef.current = null;
    const nextPreview = previewRef.current;
    previewRef.current = null;
    setPreview(null);
    if (nextPreview && (nextPreview.dx !== 0 || nextPreview.dy !== 0)) {
      commitShift(piece.id, nextPreview.dx, nextPreview.dy);
    }
    // 拖动结束后浏览器可能补发一次 click，别让棋盘把它当成二次滑动。
    window.setTimeout(() => {
      suppressBoardClickRef.current = false;
    }, 0);
    event.stopPropagation();
  };

  const handlePiecePointerCancel = (
    _event: ReactPointerEvent<HTMLDivElement>,
    piece: Piece,
  ) => {
    const drag = dragRef.current;
    if (drag && drag.pieceId === piece.id) {
      releasePointer(piece.id, drag.pointerId);
    }
    dragRef.current = null;
    previewRef.current = null;
    setPreview(null);
    window.setTimeout(() => {
      suppressBoardClickRef.current = false;
    }, 0);
  };

  const handleBoardClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (phaseRef.current !== "playing") return;
    if (suppressBoardClickRef.current) return;
    const target = event.target as Element | null;
    if (target?.closest("[data-piece]")) return;
    const selected = selectedRef.current;
    if (selected === null) return;
    const piece = piecesRef.current.find((item) => item.id === selected);
    if (!piece) return;
    const grid = gridRef.current;
    if (!grid) return;

    let row = -1;
    let col = -1;
    const cellElement = target?.closest(
      "[data-row][data-col]",
    ) as HTMLElement | null;
    if (cellElement) {
      row = Number(cellElement.dataset.row);
      col = Number(cellElement.dataset.col);
    } else {
      const rect = grid.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        return;
      }
      col = Math.floor((event.clientX - rect.left) / (rect.width / SIZE));
      row = Math.floor((event.clientY - rect.top) / (rect.height / SIZE));
    }
    if (col < 0 || col >= SIZE || row < 0 || row >= SIZE) return;

    if (piece.horizontal) {
      if (row !== piece.y) return;
      if (col < piece.x) {
        commitShift(piece.id, -(piece.x - col), 0);
      } else if (col >= piece.x + piece.w) {
        commitShift(piece.id, SIZE, 0);
      }
    } else if (col === piece.x) {
      if (row < piece.y) {
        commitShift(piece.id, 0, -(piece.y - row));
      } else if (row >= piece.y + piece.h) {
        commitShift(piece.id, 0, SIZE);
      }
    }
  };

  const handlePieceKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    piece: Piece,
  ) => {
    if (phaseRef.current !== "playing") return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectedRef.current = piece.id;
      setSelectedId(piece.id);
      return;
    }
    let dx = 0;
    let dy = 0;
    if (piece.horizontal) {
      if (event.key === "ArrowLeft") dx = -1;
      if (event.key === "ArrowRight") dx = 1;
    } else {
      if (event.key === "ArrowUp") dy = -1;
      if (event.key === "ArrowDown") dy = 1;
    }
    if (dx !== 0 || dy !== 0) {
      event.preventDefault();
      commitShift(piece.id, dx, dy);
    }
  };

  const gridCells = useMemo(
    () => Array.from({ length: SIZE * SIZE }, (_, index) => index),
    [],
  );
  const nextLabel = levelIndex + 1 >= LEVELS.length ? "回到第 1 关" : "下一关";
  const stars = phase === "won" ? starsFor(steps, par) : 0;

  return (
    <div className="wp-game wp-ub" data-testid="unblock-game">
      <div className="wp-toolbar">
        <div className="wp-toolbar-main">
          <span className="wp-eyebrow">UNBLOCK ME</span>
          <b className="wp-title">滑动华容道</b>
        </div>
        <div className="wp-actions">
          <button
            type="button"
            className="wp-btn"
            data-testid="unblock-undo"
            onClick={undo}
            disabled={!playing || history.length === 0}
            aria-label="撤销上一步"
          >
            <Icon name="undo" size={15} />
            撤销
          </button>
          <button
            type="button"
            className="wp-btn"
            data-testid="unblock-restart"
            onClick={restart}
            aria-label="重开本关"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
          <button
            type="button"
            className="wp-btn"
            onClick={nextLevel}
            aria-label={nextLabel}
          >
            <Icon name="chevronRight" size={15} />
            {nextLabel}
          </button>
        </div>
      </div>

      <div className="wp-hud">
        <span className="wp-hud-item">
          <small>关卡</small>
          <b>
            {levelNumber}
            <em>/{LEVELS.length}</em>
          </b>
        </span>
        <span className="wp-hud-item">
          <small>步数</small>
          <b>{steps}</b>
        </span>
        <span className="wp-hud-item">
          <small>用时</small>
          <b className="wp-mono">{formatClock(displayDuration)}</b>
        </span>
        <span className="wp-hud-item">
          <small>本关最佳</small>
          <b>
            {bestEntry?.moves ? `${bestEntry.moves} 步` : "—"}
          </b>
        </span>
      </div>

      <div className="wp-record">
        <span>
          <span className="wp-pill wp-pill-accent">第 {levelNumber} 关</span>
          <em className="wp-sep">·</em>
          标准 <b>{par}</b> 步
          <em className="wp-sep">·</em>
          红色方块移到右侧出口
        </span>
        <span>
          已玩 {stat?.plays ?? 0} 局
          <em className="wp-sep">·</em>
          通关 {stat?.wins ?? 0}
          <em className="wp-sep">·</em>
          最高分 <b>{bestScore}</b>
          <em className="wp-sep">·</em>
          最快 <b>{bestTime === null ? "—" : formatClock(bestTime)}</b>
        </span>
      </div>

      <div className="wp-ub-track" aria-hidden="true">
        {LEVELS.map((item, index) => (
          <span
            key={index}
            className={`wp-ub-track-seg${
              index === levelIndex ? " wp-is-current" : ""
            }${
              best[String(index + 1)]?.moves || index < levelIndex
                ? " wp-is-cleared"
                : ""
            }`}
          />
        ))}
      </div>

      <div className="wp-stage">
        <div className="wp-ub-boardwrap">
          <div
            ref={boardRef}
            className="wp-ub-board"
            data-testid="unblock-board"
            role="application"
            aria-label={`6 × 6 滑动华容道，第 ${levelNumber} 关，红色方块移到右侧出口，当前 ${steps} 步`}
            onClick={handleBoardClick}
          >
            <div className="wp-ub-grid" ref={gridRef} aria-hidden="true">
              {gridCells.map((index) => (
                <div
                  key={index}
                  className="wp-ub-cell"
                  data-row={Math.floor(index / SIZE)}
                  data-col={index % SIZE}
                >
                  <span />
                </div>
              ))}
            </div>

            <div className="wp-ub-pieces">
              <span
                className="wp-ub-exit"
                style={{
                  top: `${(exitY / SIZE) * 100}%`,
                  height: `${100 / SIZE}%`,
                }}
                aria-hidden="true"
              />
              {pieces.map((piece) => {
                const offset =
                  preview && preview.pieceId === piece.id ? preview : null;
                const left = piece.x + (offset?.dx ?? 0);
                const top = piece.y + (offset?.dy ?? 0);
                const selected = selectedId === piece.id;
                return (
                  <div
                    key={piece.id}
                    className={`wp-ub-piece${piece.red ? " wp-is-red" : ""}${
                      selected ? " wp-is-selected" : ""
                    }${offset ? " wp-is-dragging" : ""}`}
                    data-piece={piece.id}
                    role="button"
                    tabIndex={playing ? 0 : -1}
                    aria-label={
                      piece.red
                        ? `红色目标块，位于第 ${piece.y + 1} 行第 ${piece.x + 1} 列，移到右侧出口即可过关`
                        : `${piece.horizontal ? "横向" : "纵向"}方块，第 ${piece.y + 1} 行第 ${piece.x + 1} 列，长 ${piece.horizontal ? piece.w : piece.h} 格，可${piece.horizontal ? "左右" : "上下"}移动`
                    }
                    aria-pressed={selected}
                    style={{
                      left: `${(left / SIZE) * 100}%`,
                      top: `${(top / SIZE) * 100}%`,
                      width: `${(piece.w / SIZE) * 100}%`,
                      height: `${(piece.h / SIZE) * 100}%`,
                    }}
                    onPointerDown={(event) =>
                      handlePiecePointerDown(event, piece)
                    }
                    onPointerMove={(event) =>
                      handlePiecePointerMove(event, piece)
                    }
                    onPointerUp={(event) => handlePiecePointerUp(event, piece)}
                    onPointerCancel={(event) =>
                      handlePiecePointerCancel(event, piece)
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      selectedRef.current = piece.id;
                      setSelectedId(piece.id);
                    }}
                    onFocus={() => {
                      selectedRef.current = piece.id;
                      setSelectedId(piece.id);
                    }}
                    onKeyDown={(event) => handlePieceKeyDown(event, piece)}
                  >
                    <span className="wp-ub-piece-inner">
                      <span className="wp-ub-grip" aria-hidden="true" />
                      {piece.red ? (
                        <span className="wp-ub-arrow" aria-hidden="true">
                          →
                        </span>
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {phase === "idle" ? (
          <div
            className="wp-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="开始滑动华容道"
            data-testid="unblock-start"
          >
            <div className="wp-overlay-card">
              <span className="wp-overlay-icon" aria-hidden="true">
                <Icon name="grid" size={24} />
              </span>
              <b className="wp-overlay-title">把红块移到右侧出口</b>
              <p className="wp-overlay-sub">
                6 × 6 棋盘，方块只能沿着自己的方向滑动。让红色方块抵达右侧出口，
                共 {LEVELS.length} 个关卡，步数越少分数越高。
              </p>
              <div className="wp-overlay-rules">
                <span>按住方块拖动 / 滑动，松手即移动</span>
                <span>也可以先点方块，再点同一直线上的空格</span>
                <span>撤销会回退一步，重开会清空本关进度</span>
              </div>
              <div className="wp-overlay-actions">
                <button
                  type="button"
                  className="wp-btn wp-btn-primary"
                  onClick={() => beginLevel(levelIndex)}
                >
                  开始第 {levelNumber} 关
                </button>
                <button
                  type="button"
                  className="wp-btn"
                  onClick={nextLevel}
                >
                  直接下一关
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {phase === "won" ? (
          <div
            className="wp-overlay"
            data-testid="unblock-win"
            role="dialog"
            aria-modal="true"
            aria-label={`第 ${levelNumber} 关通关`}
          >
            <div className="wp-overlay-card">
              <span className="wp-overlay-icon" aria-hidden="true">
                <Icon name="trophy" size={24} />
              </span>
              <b className="wp-overlay-title">第 {levelNumber} 关通关！</b>
              <div
                className="wp-ub-stars"
                aria-label={`获得 ${stars} 颗星`}
              >
                {[1, 2, 3].map((value) => (
                  <span
                    key={value}
                    className={value <= stars ? "wp-is-on" : ""}
                    aria-hidden="true"
                  >
                    ★
                  </span>
                ))}
              </div>
              <div className="wp-overlay-grid">
                <span>
                  <small>步数</small>
                  <b>
                    {steps}
                    <em style={{ fontStyle: "normal" }}> / {par}</em>
                  </b>
                </span>
                <span>
                  <small>用时</small>
                  <b className="wp-mono">{formatClock(finalDuration)}</b>
                </span>
                <span>
                  <small>得分</small>
                  <b>{score}</b>
                </span>
              </div>
              <p className="wp-overlay-sub">
                本关最佳 {bestEntry?.moves ? `${bestEntry.moves} 步` : `${steps} 步`}
                {bestTime === null ? "" : ` · 最快 ${formatClock(bestTime)}`}
                {levelNumber < LEVELS.length
                  ? ` · 下一关标准 ${LEVELS[levelIndex + 1].par} 步`
                  : " · 已经到达最后一关"}
              </p>
              <div className="wp-overlay-actions">
                <button
                  type="button"
                  className="wp-btn wp-btn-primary"
                  data-testid="unblock-next"
                  onClick={nextLevel}
                >
                  {nextLabel}
                </button>
                <button
                  type="button"
                  className="wp-btn"
                  onClick={restart}
                >
                  再玩本关
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="wp-ub-status">
        <span className="wp-ub-message" aria-live="polite">
          {playing
            ? selectedId === null
              ? "拖动方块，或先点方块再点同一直线上的空格"
              : "已选中方块，拖动它或点同一直线的空格滑动"
            : phase === "won"
              ? "红块已经到达出口"
              : "准备好后点击开始"}
        </span>
        <span className={`wp-pill${playing ? " wp-pill-active" : ""}`}>
          {playing ? "进行中" : phase === "won" ? "已通关" : "未开始"}
        </span>
      </div>

      <p className="wp-foot">
        <Icon name="help" size={13} />
        <span>
          {LEVELS.length} 个关卡均由程序生成，并逐关用 BFS 验证可解；标准步数按
          「一次滑动可移动多格」计算。红色方块滑到最右侧即过关。
        </span>
      </p>
    </div>
  );
}
