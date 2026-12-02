import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./popular.css";

const SIZE = 8;
const CELLS = SIZE * SIZE;
const MAX_LEVEL = 12;
const BEST_KEY = "paopao:popular:blockpuzzle:best";
const COLORS = 6;

type Phase = "idle" | "playing" | "over";
type Color = number; // 0 = 空，1..6 = 颜色
type Board = Color[];
type Coord = readonly [number, number];

type Shape = {
  id: string;
  name: string;
  /** [dy, dx]，左上角为原点。 */
  cells: readonly Coord[];
  width: number;
  height: number;
  /** 到这个等级才会出现。 */
  minLevel: number;
  /** 生成权重，越大越常出现。 */
  weight: number;
};

type Piece = {
  key: string;
  shape: Shape;
  color: Color;
};

type Run = {
  board: Board;
  tray: Array<Piece | null>;
  score: number;
  lines: number;
  placed: number;
  combo: number;
  bestCombo: number;
  level: number;
};

type Drag = {
  slot: number;
  piece: Piece;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  row: number | null;
  col: number | null;
  valid: boolean;
};

type Anchor = { row: number; col: number };

type Flash = { key: number; cells: number[] };

function makeShape(
  id: string,
  name: string,
  cells: readonly Coord[],
  minLevel: number,
  weight: number,
): Shape {
  let width = 0;
  let height = 0;
  for (const [dy, dx] of cells) {
    width = Math.max(width, dx + 1);
    height = Math.max(height, dy + 1);
  }
  return { id, name, cells, width, height, minLevel, weight };
}

/** 原创形状池：从单格到 3×3 大方块，等级越高越容易出现大块。 */
const SHAPES: readonly Shape[] = [
  makeShape("dot", "单格", [[0, 0]], 1, 2.2),
  makeShape("line2h", "横二", [[0, 0], [0, 1]], 1, 3),
  makeShape("line2v", "竖二", [[0, 0], [1, 0]], 1, 3),
  makeShape("line3h", "横三", [[0, 0], [0, 1], [0, 2]], 1, 2.6),
  makeShape("line3v", "竖三", [[0, 0], [1, 0], [2, 0]], 1, 2.6),
  makeShape("line4h", "横四", [[0, 0], [0, 1], [0, 2], [0, 3]], 2, 1.5),
  makeShape("line4v", "竖四", [[0, 0], [1, 0], [2, 0], [3, 0]], 2, 1.5),
  makeShape("square2", "田字", [[0, 0], [0, 1], [1, 0], [1, 1]], 1, 2.6),
  makeShape("square3", "九宫", [
    [0, 0], [0, 1], [0, 2],
    [1, 0], [1, 1], [1, 2],
    [2, 0], [2, 1], [2, 2],
  ], 4, 0.7),
  makeShape("cornerA", "拐角", [[0, 0], [0, 1], [1, 0]], 1, 2.4),
  makeShape("cornerB", "拐角", [[0, 0], [0, 1], [1, 1]], 1, 2.4),
  makeShape("cornerC", "拐角", [[0, 0], [1, 0], [1, 1]], 1, 2.4),
  makeShape("cornerD", "拐角", [[0, 1], [1, 0], [1, 1]], 1, 2.4),
  makeShape("l4a", "L 形", [
    [0, 0], [1, 0], [2, 0], [2, 1],
  ], 2, 1.7),
  makeShape("l4b", "L 形", [
    [0, 0], [0, 1], [0, 2], [1, 0],
  ], 2, 1.7),
  makeShape("l4c", "L 形", [
    [0, 0], [0, 1], [1, 1], [2, 1],
  ], 2, 1.7),
  makeShape("l4d", "L 形", [
    [0, 2], [1, 0], [1, 1], [1, 2],
  ], 2, 1.7),
  makeShape("tee", "T 形", [
    [0, 0], [0, 1], [0, 2], [1, 1],
  ], 2, 1.7),
  makeShape("teeUp", "T 形", [
    [0, 1], [1, 0], [1, 1], [1, 2],
  ], 2, 1.7),
  makeShape("zig", "Z 形", [
    [0, 0], [0, 1], [1, 1], [1, 2],
  ], 3, 1.4),
  makeShape("zag", "S 形", [
    [0, 1], [0, 2], [1, 0], [1, 1],
  ], 3, 1.4),
  makeShape("plus", "十字", [
    [0, 1], [1, 0], [1, 1], [1, 2], [2, 1],
  ], 3, 1.2),
  makeShape("rect2x3", "2×3", [
    [0, 0], [0, 1], [0, 2],
    [1, 0], [1, 1], [1, 2],
  ], 3, 1.1),
  makeShape("rect3x2", "3×2", [
    [0, 0], [0, 1],
    [1, 0], [1, 1],
    [2, 0], [2, 1],
  ], 3, 1.1),
  makeShape("bigL", "长 L", [
    [0, 0], [1, 0], [2, 0], [2, 1], [2, 2],
  ], 5, 0.8),
];

const SHAPE_BY_ID = new Map(SHAPES.map((shape) => [shape.id, shape]));

let pieceCounter = 0;

function emptyBoard(): Board {
  return new Array<Color>(CELLS).fill(0);
}

function randomColor(): Color {
  return 1 + Math.floor(Math.random() * COLORS);
}

function createPiece(shape: Shape, color: Color = randomColor()): Piece {
  pieceCounter += 1;
  return { key: `piece-${pieceCounter}`, shape, color };
}

function shapeAt(shape: Shape, row: number, col: number): number[] {
  const cells: number[] = [];
  for (const [dy, dx] of shape.cells) {
    const y = row + dy;
    const x = col + dx;
    if (y < 0 || y >= SIZE || x < 0 || x >= SIZE) continue;
    cells.push(y * SIZE + x);
  }
  return cells;
}

function canPlaceAt(board: Board, shape: Shape, row: number, col: number): boolean {
  if (row < 0 || col < 0) return false;
  if (row + shape.height > SIZE || col + shape.width > SIZE) return false;
  for (const [dy, dx] of shape.cells) {
    if (board[(row + dy) * SIZE + col + dx] !== 0) return false;
  }
  return true;
}

function boardHasRoomFor(board: Board, shape: Shape): boolean {
  for (let row = 0; row <= SIZE - shape.height; row += 1) {
    for (let col = 0; col <= SIZE - shape.width; col += 1) {
      if (canPlaceAt(board, shape, row, col)) return true;
    }
  }
  return false;
}

function hasAnyMove(board: Board, tray: Array<Piece | null>): boolean {
  return tray.some((piece) => piece !== null && boardHasRoomFor(board, piece.shape));
}

function levelFromLines(lines: number): number {
  return Math.min(MAX_LEVEL, 1 + Math.floor(lines / 6));
}

function shapeWeight(shape: Shape, level: number): number {
  if (shape.minLevel > level) return 0;
  let weight = shape.weight;
  if (level >= 5 && shape.cells.length <= 2) weight *= 0.55;
  if (level >= 8 && shape.cells.length <= 3) weight *= 0.8;
  if (level >= 6 && shape.cells.length >= 5) weight *= 1.45;
  return weight;
}

function weightedShape(
  shapes: readonly Shape[],
  level: number,
  exclude: ReadonlySet<string>,
): Shape | null {
  const pool = shapes.filter(
    (shape) => !exclude.has(shape.id) && shapeWeight(shape, level) > 0,
  );
  if (!pool.length) return null;
  const total = pool.reduce((sum, shape) => sum + shapeWeight(shape, level), 0);
  let roll = Math.random() * total;
  for (const shape of pool) {
    roll -= shapeWeight(shape, level);
    if (roll <= 0) return shape;
  }
  return pool[pool.length - 1];
}

/** 每次补充 3 个不同形状；第一个保证在当前棋盘放得下，避免刚补牌就结束。 */
function makeTray(board: Board, level: number): Array<Piece | null> {
  const used = new Set<string>();
  const tray: Array<Piece | null> = [];

  const placeable = SHAPES.filter(
    (shape) => shapeWeight(shape, level) > 0 && boardHasRoomFor(board, shape),
  );
  const first =
    weightedShape(placeable, level, used) ??
    weightedShape(SHAPES, level, used) ??
    SHAPE_BY_ID.get("dot") ??
    SHAPES[0];
  used.add(first.id);
  tray.push(createPiece(first));

  for (let slot = 1; slot < 3; slot += 1) {
    const shape =
      weightedShape(SHAPES, level, used) ??
      weightedShape(SHAPES, level, new Set<string>()) ??
      SHAPES[0];
    used.add(shape.id);
    tray.push(createPiece(shape));
  }
  return tray;
}

function createRun(): Run {
  const board = emptyBoard();
  return {
    board,
    tray: makeTray(board, 1),
    score: 0,
    lines: 0,
    placed: 0,
    combo: 0,
    bestCombo: 0,
    level: 1,
  };
}

function clampAnchor(cell: number, shape: Shape): Anchor {
  const row = Math.floor(cell / SIZE);
  const col = cell % SIZE;
  const offsetRow = Math.round((shape.height - 1) / 2);
  const offsetCol = Math.round((shape.width - 1) / 2);
  return {
    row: Math.max(0, Math.min(SIZE - shape.height, row - offsetRow)),
    col: Math.max(0, Math.min(SIZE - shape.width, col - offsetCol)),
  };
}

function readBest(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    const value = raw === null ? 0 : Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  } catch {
    return 0;
  }
}

function writeBest(score: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BEST_KEY, String(Math.max(0, Math.round(score))));
  } catch {
    // 本地存储不可用时只保留内存里的最高分。
  }
}

/** 行 / 列同时消除时合并计数：消得越多，连击倍率越高，上限 3 倍。 */
function clearLines(board: Board): {
  board: Board;
  rows: number[];
  cols: number[];
  cells: number[];
} {
  const rows: number[] = [];
  const cols: number[] = [];
  for (let row = 0; row < SIZE; row += 1) {
    let full = true;
    for (let col = 0; col < SIZE; col += 1) {
      if (board[row * SIZE + col] === 0) {
        full = false;
        break;
      }
    }
    if (full) rows.push(row);
  }
  for (let col = 0; col < SIZE; col += 1) {
    let full = true;
    for (let row = 0; row < SIZE; row += 1) {
      if (board[row * SIZE + col] === 0) {
        full = false;
        break;
      }
    }
    if (full) cols.push(col);
  }

  const next = board.slice();
  const cleared = new Set<number>();
  for (const row of rows) {
    for (let col = 0; col < SIZE; col += 1) {
      next[row * SIZE + col] = 0;
      cleared.add(row * SIZE + col);
    }
  }
  for (const col of cols) {
    for (let row = 0; row < SIZE; row += 1) {
      next[row * SIZE + col] = 0;
      cleared.add(row * SIZE + col);
    }
  }
  return { board: next, rows, cols, cells: Array.from(cleared) };
}

function gainFor(cells: number, lineCount: number, combo: number): number {
  const base = cells * 4;
  if (lineCount <= 0) return base;
  const multiplier = Math.min(3, 1 + (combo - 1) * 0.5);
  return base + Math.round(lineCount * 120 * multiplier);
}

export function BlockPuzzleGame({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [run, setRun] = useState<Run>(() => createRun());
  const [phase, setPhase] = useState<Phase>("idle");
  const [selected, setSelected] = useState<number | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [notice, setNotice] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [best, setBest] = useState<number>(() => readBest());
  const [roundId, setRoundId] = useState(0);
  const [shaking, setShaking] = useState(false);

  const runRef = useRef(run);
  const phaseRef = useRef<Phase>(phase);
  const selectedRef = useRef<number | null>(selected);
  const cursorRef = useRef<number | null>(cursor);
  const dragRef = useRef<Drag | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const shakeTimerRef = useRef<number | null>(null);
  const flashSeqRef = useRef(0);

  runRef.current = run;
  phaseRef.current = phase;
  selectedRef.current = selected;
  cursorRef.current = cursor;

  const statVariant =
    stat?.variants.find((item) => item.variant === "classic") ?? stat;
  const bestScore = Math.max(best, statVariant?.bestScore ?? 0, run.score);

  const showFlash = useCallback((cells: number[]) => {
    if (!cells.length) return;
    flashSeqRef.current += 1;
    setFlash({ key: flashSeqRef.current, cells });
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setFlash(null);
    }, 360);
  }, []);

  const bumpShake = useCallback(() => {
    setShaking(true);
    if (shakeTimerRef.current !== null) {
      window.clearTimeout(shakeTimerRef.current);
    }
    shakeTimerRef.current = window.setTimeout(() => {
      shakeTimerRef.current = null;
      setShaking(false);
    }, 340);
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    };
  }, []);

  const finish = useCallback(
    (next: Run) => {
      const startedAt = startedAtRef.current;
      const duration =
        startedAt === null ? 0 : Math.max(1, Date.now() - startedAt);
      phaseRef.current = "over";
      setPhase("over");
      setFinalDuration(duration);
      setElapsed(duration);
      setSelected(null);
      selectedRef.current = null;
      setCursor(null);
      cursorRef.current = null;
      setDrag(null);
      dragRef.current = null;

      setBest((previous) => {
        const value = Math.max(previous, next.score);
        if (value > previous) writeBest(value);
        return value;
      });

      if (reportedRef.current) return;
      reportedRef.current = true;
      onResult({
        gameId: game.id,
        variant: game.defaultVariant,
        mode: "solo",
        result: "complete",
        score: next.score,
        durationMs: duration,
        detail: `消除 ${next.lines} 行 · 最高 ${next.bestCombo} 连击 · Lv.${next.level}`,
      });
      onNotice(
        `方块拼图结束：${next.score} 分 · 消除 ${next.lines} 行，已记入战绩`,
      );
    },
    [game.defaultVariant, game.id, onNotice, onResult],
  );

  const tryPlace = useCallback(
    (slot: number, row: number, col: number) => {
      if (phaseRef.current !== "playing") return;
      const current = runRef.current;
      const piece = current.tray[slot];
      if (!piece) return;
      if (!canPlaceAt(current.board, piece.shape, row, col)) {
        setNotice("这个位置放不下，试试别处");
        bumpShake();
        return;
      }

      const board = current.board.slice();
      for (const [dy, dx] of piece.shape.cells) {
        board[(row + dy) * SIZE + col + dx] = piece.color;
      }

      const cleared = clearLines(board);
      const lineCount = cleared.rows.length + cleared.cols.length;
      const combo = lineCount > 0 ? current.combo + 1 : 0;
      const gained = gainFor(piece.shape.cells.length, lineCount, combo);
      const score = current.score + gained;
      const lines = current.lines + lineCount;
      const level = levelFromLines(lines);

      let tray = current.tray.map((item, index) =>
        index === slot ? null : item,
      );
      if (tray.every((item) => item === null)) {
        tray = makeTray(cleared.board, level);
      }

      const next: Run = {
        board: cleared.board,
        tray,
        score,
        lines,
        placed: current.placed + 1,
        combo,
        bestCombo: Math.max(current.bestCombo, combo),
        level,
      };

      runRef.current = next;
      setRun(next);
      setSelected(null);
      selectedRef.current = null;
      setCursor(null);
      cursorRef.current = null;
      setDrag(null);
      dragRef.current = null;

      if (lineCount > 0) {
        showFlash(cleared.cells);
        setNotice(
          `消除 ${lineCount} 行${combo > 1 ? ` · ${combo} 连击` : ""} · +${gained} 分`,
        );
      } else {
        setNotice(`+${gained} 分`);
      }

      if (!hasAnyMove(next.board, next.tray)) {
        finish(next);
      }
    },
    [bumpShake, finish, showFlash],
  );

  const startGame = useCallback(() => {
    const next = createRun();
    runRef.current = next;
    setRun(next);
    phaseRef.current = "playing";
    setPhase("playing");
    setSelected(null);
    selectedRef.current = null;
    setCursor(null);
    cursorRef.current = null;
    setDrag(null);
    dragRef.current = null;
    setFlash(null);
    setNotice("");
    setElapsed(0);
    setFinalDuration(0);
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    setRoundId((value) => value + 1);
  }, []);

  const restart = useCallback(() => {
    startGame();
  }, [startGame]);

  const toggleSelect = useCallback((slot: number) => {
    if (phaseRef.current !== "playing") return;
    if (!runRef.current.tray[slot]) return;
    const next = selectedRef.current === slot ? null : slot;
    selectedRef.current = next;
    setSelected(next);
    setNotice("");
  }, []);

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

  const cellFromPoint = useCallback(
    (clientX: number, clientY: number): number | null => {
      const board = boardRef.current;
      if (!board) return null;
      const rect = board.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      if (
        clientX < rect.left ||
        clientX >= rect.right ||
        clientY < rect.top ||
        clientY >= rect.bottom
      ) {
        return null;
      }
      const col = Math.min(
        SIZE - 1,
        Math.floor(((clientX - rect.left) / rect.width) * SIZE),
      );
      const row = Math.min(
        SIZE - 1,
        Math.floor(((clientY - rect.top) / rect.height) * SIZE),
      );
      return row * SIZE + col;
    },
    [],
  );

  const startDrag = useCallback(
    (slot: number, event: React.PointerEvent<HTMLButtonElement>) => {
      if (phaseRef.current !== "playing") return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const piece = runRef.current.tray[slot];
      if (!piece) return;
      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 个别 WebView 不支持捕获，指针抬起时仍会触发 pointerup。
      }
      const info: Drag = {
        slot,
        piece,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        row: null,
        col: null,
        valid: false,
      };
      dragRef.current = info;
      setDrag(info);
      setNotice("");
    },
    [],
  );

  const updateDragAt = useCallback(
    (clientX: number, clientY: number) => {
      const info = dragRef.current;
      if (!info) return;
      if (info.x === clientX && info.y === clientY) return;
      const cell = cellFromPoint(clientX, clientY);
      const anchor = cell === null ? null : clampAnchor(cell, info.piece.shape);
      const valid =
        anchor !== null &&
        canPlaceAt(
          runRef.current.board,
          info.piece.shape,
          anchor.row,
          anchor.col,
        );
      const next: Drag = {
        ...info,
        x: clientX,
        y: clientY,
        row: anchor?.row ?? null,
        col: anchor?.col ?? null,
        valid,
      };
      dragRef.current = next;
      setDrag(next);
      if (cell !== null) {
        cursorRef.current = cell;
        setCursor(cell);
      }
    },
    [cellFromPoint],
  );

  const finishDragAt = useCallback(
    (clientX: number, clientY: number, cancelled: boolean) => {
      const info = dragRef.current;
      if (!info) return;
      dragRef.current = null;
      setDrag(null);
      if (cancelled) return;
      const moved =
        Math.abs(clientX - info.startX) > 6 ||
        Math.abs(clientY - info.startY) > 6;
      if (!moved) {
        toggleSelect(info.slot);
        return;
      }
      const cell = cellFromPoint(clientX, clientY);
      if (cell === null) {
        setNotice("把方块拖到棋盘上再松手");
        return;
      }
      const anchor = clampAnchor(cell, info.piece.shape);
      tryPlace(info.slot, anchor.row, anchor.col);
    },
    [cellFromPoint, toggleSelect, tryPlace],
  );

  // 拖拽期间在 window 上监听移动 / 抬起：即使 WebView 不支持
  // setPointerCapture，松手也能正常落子，不会留下悬空的拖影。
  const dragPointerId = drag?.pointerId ?? null;
  useEffect(() => {
    if (dragPointerId === null) return;
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== dragPointerId) return;
      updateDragAt(event.clientX, event.clientY);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== dragPointerId) return;
      finishDragAt(event.clientX, event.clientY, false);
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId !== dragPointerId) return;
      finishDragAt(event.clientX, event.clientY, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [dragPointerId, finishDragAt, updateDragAt]);

  const preview = useMemo(() => {
    if (phase !== "playing") return null;
    let shape: Shape | null = null;
    let row: number | null = null;
    let col: number | null = null;

    if (drag) {
      shape = drag.piece.shape;
      row = drag.row;
      col = drag.col;
    } else if (selected !== null && cursor !== null) {
      const piece = run.tray[selected];
      if (piece) {
        const anchor = clampAnchor(cursor, piece.shape);
        shape = piece.shape;
        row = anchor.row;
        col = anchor.col;
      }
    }
    if (!shape || row === null || col === null) return null;
    const valid = canPlaceAt(run.board, shape, row, col);
    return { cells: new Set(shapeAt(shape, row, col)), valid, color: 0 };
  }, [cursor, drag, phase, run.board, run.tray, selected]);

  const handleCellClick = useCallback(
    (index: number) => {
      if (phaseRef.current !== "playing") return;
      setCursor(index);
      cursorRef.current = index;
      const slot = selectedRef.current;
      if (slot === null) return;
      const piece = runRef.current.tray[slot];
      if (!piece) return;
      const anchor = clampAnchor(index, piece.shape);
      tryPlace(slot, anchor.row, anchor.col);
    },
    [tryPlace],
  );

  const handleBoardKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (phaseRef.current !== "playing") return;
      const current = cursorRef.current;
      const row = current === null ? 0 : Math.floor(current / SIZE);
      const col = current === null ? 0 : current % SIZE;

      if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const nextRow = Math.max(
          0,
          Math.min(SIZE - 1, row + (event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0)),
        );
        const nextCol = Math.max(
          0,
          Math.min(SIZE - 1, col + (event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0)),
        );
        const next = nextRow * SIZE + nextCol;
        cursorRef.current = next;
        setCursor(next);
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        const slot = selectedRef.current;
        if (slot === null) return;
        const piece = runRef.current.tray[slot];
        if (!piece || current === null) return;
        const anchor = clampAnchor(current, piece.shape);
        tryPlace(slot, anchor.row, anchor.col);
        return;
      }
      if (event.key === "Escape") {
        setSelected(null);
        selectedRef.current = null;
        return;
      }
      if (event.key >= "1" && event.key <= "3") {
        event.preventDefault();
        toggleSelect(Number(event.key) - 1);
      }
    },
    [toggleSelect, tryPlace],
  );

  const keyboardBoardClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.detail === 0) {
        boardRef.current?.focus();
      }
    },
    [],
  );

  const selectedPiece = selected === null ? null : run.tray[selected];
  const dragging = drag !== null;

  return (
    <div className="pop-game pop-bp" data-testid="blockpuzzle-game">
      <div className="pop-toolbar">
        <div className="pop-toolbar-head">
          <span className="pop-seg pop-seg-static" aria-label="方块拼图难度">
            <span className="pop-seg-item pop-is-active">经典 8×8</span>
          </span>
          <span className="pop-bp-level">Lv.{run.level}</span>
        </div>
        <div className="pop-actions">
          <button
            type="button"
            className="pop-btn"
            data-testid="blockpuzzle-restart"
            onClick={restart}
            aria-label="重新开始方块拼图"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
        </div>
      </div>

      <div className="pop-hud">
        <span className="pop-hud-item">
          <small>用时</small>
          <b className="pop-mono">{formatClock(elapsed)}</b>
        </span>
        <span className="pop-hud-item">
          <small>步数</small>
          <b>{run.placed}</b>
        </span>
        <span className="pop-hud-item">
          <small>分数</small>
          <b data-testid="blockpuzzle-score">{run.score}</b>
        </span>
        <span className="pop-hud-item">
          <small>最高分</small>
          <b>{bestScore}</b>
        </span>
      </div>

      <div className="pop-record">
        <span>
          消除 <b>{run.lines}</b> 行
          <em className="pop-sep">·</em>
          连击{" "}
          <b className={run.combo > 1 ? "pop-bp-combo" : ""}>
            ×{Math.max(1, run.combo)}
          </b>
          <em className="pop-sep">·</em>
          最高 {run.bestCombo > 1 ? `×${run.bestCombo}` : "—"}
        </span>
        <span>
          已玩 {stat?.plays ?? 0} 局 · 最高 {bestScore} 分
        </span>
      </div>

      <div className="pop-bp-stage">
        <div className="pop-bp-board-wrap">
          <div
            ref={boardRef}
            className={`pop-bp-board${shaking ? " pop-is-shaking" : ""}`}
            data-testid="blockpuzzle-board"
            role="grid"
            aria-label="8×8 方块棋盘。拖拽或点选方块放置，方向键移动光标，Enter 放置"
            aria-rowcount={SIZE}
            aria-colcount={SIZE}
            tabIndex={0}
            onKeyDown={handleBoardKeyDown}
            onClick={keyboardBoardClick}
            onPointerMove={(event) => {
              if (event.pointerType !== "mouse") return;
              const cell = cellFromPoint(event.clientX, event.clientY);
              if (cell === null) return;
              cursorRef.current = cell;
              setCursor(cell);
            }}
          >
            {run.board.map((value, index) => {
              const isPreview = preview?.cells.has(index) ?? false;
              const row = Math.floor(index / SIZE);
              const col = index % SIZE;
              const focused = cursor === index;
              const classes = [
                "pop-bp-cell",
                value ? `pop-bp-c${value}` : "",
                value ? "pop-is-filled" : "",
                isPreview ? (preview?.valid ? "pop-is-preview" : "pop-is-invalid") : "",
                focused ? "pop-is-cursor" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <div
                  key={index}
                  role="gridcell"
                  className={classes}
                  aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${value ? "已有方块" : "空"}`}
                  onClick={() => handleCellClick(index)}
                />
              );
            })}

            {flash ? (
              <div className="pop-bp-flash" key={flash.key} aria-hidden="true">
                {Array.from({ length: CELLS }, (_, index) => (
                  <span
                    key={index}
                    className={`pop-bp-flash-cell${
                      flash.cells.includes(index) ? " pop-is-flash" : ""
                    }`}
                  />
                ))}
              </div>
            ) : null}
          </div>

          {phase === "idle" ? (
            <div
              className="pop-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="开始方块拼图"
            >
              <div className="pop-overlay-card pop-overlay-start">
                <span className="pop-overlay-icon" aria-hidden="true">
                  <Icon name="grid" size={24} />
                </span>
                <b className="pop-overlay-title">填满一行就消除</b>
                <p className="pop-overlay-sub">
                  把下方 3 个方块放进 8×8 棋盘；填满整行或整列即可消除并得分。
                  三个方块都放不下时游戏结束。
                </p>
                <div className="pop-overlay-rules">
                  <span>拖动方块，或先点方块再点棋盘</span>
                  <span>连续消除可以叠加连击倍率</span>
                  <span>等级越高，出现的大方块越多</span>
                </div>
                <div className="pop-overlay-actions">
                  <button
                    type="button"
                    className="pop-btn pop-btn-primary"
                    onClick={startGame}
                  >
                    开始游戏
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {phase === "over" ? (
            <div
              className="pop-overlay"
              data-testid="blockpuzzle-result"
              role="dialog"
              aria-modal="true"
              aria-label="方块拼图结束"
            >
              <div className="pop-overlay-card">
                <span className="pop-overlay-icon" aria-hidden="true">
                  <Icon name="trophy" size={24} />
                </span>
                <b className="pop-overlay-title">放不下了</b>
                <p className="pop-overlay-word">
                  {run.score}
                  <small>分</small>
                </p>
                <div className="pop-overlay-grid">
                  <span>
                    <small>用时</small>
                    <b className="pop-mono">{formatClock(finalDuration)}</b>
                  </span>
                  <span>
                    <small>消除</small>
                    <b>{run.lines} 行</b>
                  </span>
                  <span>
                    <small>最高连击</small>
                    <b>×{Math.max(1, run.bestCombo)}</b>
                  </span>
                </div>
                <p className="pop-overlay-sub">
                  本地最高 {bestScore} 分 · 放置 {run.placed} 块 · Lv.{run.level}
                </p>
                <div className="pop-overlay-actions">
                  <button
                    type="button"
                    className="pop-btn pop-btn-primary"
                    onClick={startGame}
                  >
                    再来一局
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <p className="pop-bp-hint" aria-live="polite">
          {notice ||
            (selected !== null
              ? "点棋盘放置，或按方向键移动光标后 Enter"
              : dragging
                ? "拖到棋盘上松手放置"
                : "拖动下方方块，或点选一个方块")}
        </p>

        <div
          className="pop-bp-tray"
          data-testid="blockpuzzle-tray"
          aria-label="待放置方块"
        >
          {run.tray.map((piece, slot) => (
            <div
              key={piece?.key ?? `empty-${slot}`}
              className={`pop-bp-slot${selected === slot ? " pop-is-selected" : ""}${
                piece ? "" : " pop-is-used"
              }`}
            >
              {piece ? (
                <button
                  type="button"
                  className="pop-bp-piece"
                  draggable={false}
                  aria-pressed={selected === slot}
                  aria-label={`${piece.shape.name}，${piece.shape.cells.length} 格方块，第 ${slot + 1} 个`}
                  onPointerDown={(event) => startDrag(slot, event)}
                  onPointerMove={(event) => {
                    const info = dragRef.current;
                    if (!info || info.pointerId !== event.pointerId) return;
                    updateDragAt(event.clientX, event.clientY);
                  }}
                  onPointerUp={(event) => {
                    const info = dragRef.current;
                    if (!info || info.pointerId !== event.pointerId) return;
                    finishDragAt(event.clientX, event.clientY, false);
                  }}
                  onPointerCancel={(event) => {
                    const info = dragRef.current;
                    if (!info || info.pointerId !== event.pointerId) return;
                    finishDragAt(event.clientX, event.clientY, true);
                  }}
                  onClick={(event) => {
                    if (event.detail === 0) toggleSelect(slot);
                  }}
                >
                  <span
                    className="pop-bp-mini"
                    style={{
                      ["--pop-cols" as string]: piece.shape.width,
                      ["--pop-rows" as string]: piece.shape.height,
                    }}
                    aria-hidden="true"
                  >
                    {Array.from(
                      { length: piece.shape.width * piece.shape.height },
                      (_, index) => {
                        const row = Math.floor(index / piece.shape.width);
                        const col = index % piece.shape.width;
                        const filled = piece.shape.cells.some(
                          ([dy, dx]) => dy === row && dx === col,
                        );
                        return (
                          <i
                            key={index}
                            className={
                              filled
                                ? `pop-bp-piece-cell pop-bp-c${piece.color}`
                                : "pop-bp-piece-cell pop-is-blank"
                            }
                          />
                        );
                      },
                    )}
                  </span>
                </button>
              ) : (
                <span className="pop-bp-slot-empty" aria-hidden="true">
                  已放置
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      {drag ? (
        <div
          className="pop-bp-drag-ghost"
          style={{
            left: `${drag.x}px`,
            top: `${drag.y}px`,
            ["--pop-cols" as string]: drag.piece.shape.width,
            ["--pop-rows" as string]: drag.piece.shape.height,
          }}
          aria-hidden="true"
        >
          <span className="pop-bp-mini pop-bp-mini-drag">
            {Array.from(
              { length: drag.piece.shape.width * drag.piece.shape.height },
              (_, index) => {
                const row = Math.floor(index / drag.piece.shape.width);
                const col = index % drag.piece.shape.width;
                const filled = drag.piece.shape.cells.some(
                  ([dy, dx]) => dy === row && dx === col,
                );
                return (
                  <i
                    key={index}
                    className={
                      filled
                        ? `pop-bp-piece-cell pop-bp-c${drag.piece.color}`
                        : "pop-bp-piece-cell pop-is-blank"
                    }
                  />
                );
              },
            )}
          </span>
        </div>
      ) : null}

      <p className="pop-foot">
        <Icon name="help" size={13} />
        <span>
          8×8 棋盘，每次 3 个不同形状。填满整行或整列会消除；任意方块都放不下时结束。
          手机可拖动或用「点方块 → 点棋盘」，桌面还支持方向键 + Enter。
          {selectedPiece ? ` 当前选中：${selectedPiece.shape.name}。` : ""}
        </span>
      </p>
    </div>
  );
}
