import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./logicpuzzle.css";

/* ============================================================
   数谜 Kakuro · 单机
   黑格提示「右侧这一行 / 下方这一列」白格之和，白格填 1–9，
   同一段内不重复。每道题由随机填充 + 求解器计数确认唯一解。
   ============================================================ */

type KakuroLevelId = "easy" | "normal" | "hard";

type KakuroLevel = {
  id: KakuroLevelId;
  label: string;
  note: string;
  /** "#" = 黑格，"." = 白格；第一行与第一列必须是黑格（提示格）。 */
  layout: readonly string[];
  /**
   * 兜底题面（0 = 黑格）。随机填充在极端情况下凑不出唯一解时使用，
   * 已离线用同一套求解器验证过唯一解。
   */
  fallback: readonly string[];
  /** 最多尝试多少次随机填充，超过就退回兜底题面。 */
  attempts: number;
};

const KAKURO_LEVELS: readonly KakuroLevel[] = [
  {
    id: "easy",
    label: "入门",
    note: "5 × 5 · 短线索",
    layout: ["#####", "#..#.", "#.#.#", "#...#", "#.#.."],
    fallback: ["00000", "07402", "09060", "01580", "04092"],
    attempts: 60,
  },
  {
    id: "normal",
    label: "进阶",
    note: "7 × 7 · 多段交叉",
    layout: [
      "#######",
      "#..#..#",
      "#.#..#.",
      "##..#..",
      "#..#..#",
      "#.#..#.",
      "#...#..",
    ],
    fallback: [
      "0000000",
      "0140920",
      "0705302",
      "0037017",
      "0670540",
      "0506305",
      "0248037",
    ],
    attempts: 60,
  },
  {
    id: "hard",
    label: "挑战",
    note: "7 × 7 · 长段少提示",
    layout: [
      "#######",
      "#...#..",
      "#.#...#",
      "#...#..",
      "##.....",
      "#..#.#.",
      "#.....#",
    ],
    fallback: [
      "0000000",
      "0687097",
      "0503850",
      "0892013",
      "0041637",
      "0310701",
      "0238190",
    ],
    attempts: 240,
  },
];

const BEST_PREFIX = "paopao:puzzle:kakuro:best:";

function levelMeta(id: KakuroLevelId): KakuroLevel {
  return KAKURO_LEVELS.find((level) => level.id === id) ?? KAKURO_LEVELS[0];
}

function nextLevelOf(id: KakuroLevelId): KakuroLevel | null {
  const index = KAKURO_LEVELS.findIndex((level) => level.id === id);
  return KAKURO_LEVELS[index + 1] ?? null;
}

function shuffle<T>(items: T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [next[index], next[swap]] = [next[swap], next[index]];
  }
  return next;
}

/* ---------- 棋盘结构 ---------- */

type KakuroRun = {
  /** 这一段的格子下标（按从上到下 / 从左到右）。 */
  cells: number[];
  /** 提示数字所在黑格的下标；正常布局一定 >= 0。 */
  start: number;
};

type KakuroLayout = {
  rows: number;
  cols: number;
  cells: number;
  white: boolean[];
  whites: number[];
  rowRuns: KakuroRun[];
  colRuns: KakuroRun[];
  rowRunOf: number[];
  colRunOf: number[];
};

function parseLayout(rows: readonly string[]): KakuroLayout {
  const rowCount = rows.length;
  const colCount = rows[0]?.length ?? 0;
  const cellCount = rowCount * colCount;
  const white = new Array<boolean>(cellCount).fill(false);
  for (let row = 0; row < rowCount; row += 1) {
    for (let col = 0; col < colCount; col += 1) {
      white[row * colCount + col] = rows[row][col] === ".";
    }
  }

  const isWhite = (row: number, col: number): boolean =>
    row >= 0 &&
    row < rowCount &&
    col >= 0 &&
    col < colCount &&
    white[row * colCount + col];

  const rowRuns: KakuroRun[] = [];
  const colRuns: KakuroRun[] = [];
  const rowRunOf = new Array<number>(cellCount).fill(-1);
  const colRunOf = new Array<number>(cellCount).fill(-1);
  const whites: number[] = [];

  for (let row = 0; row < rowCount; row += 1) {
    for (let col = 0; col < colCount; col += 1) {
      const index = row * colCount + col;
      if (!white[index]) continue;
      whites.push(index);

      if (!isWhite(row, col - 1)) {
        const cells: number[] = [];
        let cursor = col;
        while (isWhite(row, cursor)) {
          cells.push(row * colCount + cursor);
          cursor += 1;
        }
        const runId = rowRuns.length;
        rowRuns.push({ cells, start: index - 1 });
        for (const cell of cells) rowRunOf[cell] = runId;
      }

      if (!isWhite(row - 1, col)) {
        const cells: number[] = [];
        let cursor = row;
        while (isWhite(cursor, col)) {
          cells.push(cursor * colCount + col);
          cursor += 1;
        }
        const runId = colRuns.length;
        colRuns.push({ cells, start: index - colCount });
        for (const cell of cells) colRunOf[cell] = runId;
      }
    }
  }

  return {
    rows: rowCount,
    cols: colCount,
    cells: cellCount,
    white,
    whites,
    rowRuns,
    colRuns,
    rowRunOf,
    colRunOf,
  };
}

const LAYOUT_CACHE = new Map<KakuroLevelId, KakuroLayout>();

function layoutFor(level: KakuroLevel): KakuroLayout {
  const cached = LAYOUT_CACHE.get(level.id);
  if (cached) return cached;
  const parsed = parseLayout(level.layout);
  LAYOUT_CACHE.set(level.id, parsed);
  return parsed;
}

/* ---------- 生成器 ---------- */

/** 按「同一段不重复」随机填满整盘，再由它反推提示数字。 */
function randomFill(layout: KakuroLayout): number[] | null {
  const values = new Array<number>(layout.cells).fill(0);
  const rowUsed = layout.rowRuns.map(() => new Set<number>());
  const colUsed = layout.colRuns.map(() => new Set<number>());
  const unfilled = new Set<number>(layout.whites);

  const search = (): boolean => {
    if (unfilled.size === 0) return true;

    let target = -1;
    let options: number[] | null = null;
    for (const cell of unfilled) {
      const rowRun = layout.rowRunOf[cell];
      const colRun = layout.colRunOf[cell];
      const used = new Set<number>(rowUsed[rowRun]);
      for (const value of colUsed[colRun]) used.add(value);
      const candidates: number[] = [];
      for (let value = 1; value <= 9; value += 1) {
        if (!used.has(value)) candidates.push(value);
      }
      if (candidates.length === 0) return false;
      if (options === null || candidates.length < options.length) {
        target = cell;
        options = candidates;
        if (candidates.length === 1) break;
      }
    }
    if (target < 0 || options === null) return false;

    const rowRun = layout.rowRunOf[target];
    const colRun = layout.colRunOf[target];
    unfilled.delete(target);
    for (const value of shuffle(options)) {
      values[target] = value;
      rowUsed[rowRun].add(value);
      colUsed[colRun].add(value);
      if (search()) return true;
      rowUsed[rowRun].delete(value);
      colUsed[colRun].delete(value);
      values[target] = 0;
    }
    unfilled.add(target);
    return false;
  };

  return search() ? values : null;
}

function sumsOf(
  runs: readonly KakuroRun[],
  values: number[],
): number[] {
  return runs.map((run) =>
    run.cells.reduce((sum, cell) => sum + (values[cell] ?? 0), 0),
  );
}

/** 从 count 个未使用数字里取 k 个的最小 / 最大和；凑不出返回 null。 */
function sumBounds(
  used: Set<number>,
  skip: number,
  count: number,
): [number, number] | null {
  let min = 0;
  let taken = 0;
  for (let digit = 1; digit <= 9 && taken < count; digit += 1) {
    if (digit === skip || used.has(digit)) continue;
    min += digit;
    taken += 1;
  }
  if (taken < count) return null;
  let max = 0;
  taken = 0;
  for (let digit = 9; digit >= 1 && taken < count; digit -= 1) {
    if (digit === skip || used.has(digit)) continue;
    max += digit;
    taken += 1;
  }
  return [min, max];
}

/**
 * 最多数到 limit 个解。用 MRV 选格，并用「剩余空格能凑出的和区间」
 * 剪枝；生成时 limit = 2 即代表「确认唯一解」。
 */
function countSolutions(
  layout: KakuroLayout,
  rowTargets: readonly number[],
  colTargets: readonly number[],
  limit = 2,
): number {
  const rowRemaining = rowTargets.slice();
  const colRemaining = colTargets.slice();
  const rowEmpty = layout.rowRuns.map((run) => run.cells.length);
  const colEmpty = layout.colRuns.map((run) => run.cells.length);
  const rowUsed = layout.rowRuns.map(() => new Set<number>());
  const colUsed = layout.colRuns.map(() => new Set<number>());
  const unfilled = new Set<number>(layout.whites);
  let count = 0;

  const feasible = (cell: number, value: number): boolean => {
    const rowRun = layout.rowRunOf[cell];
    const colRun = layout.colRunOf[cell];
    if (rowUsed[rowRun].has(value) || colUsed[colRun].has(value)) {
      return false;
    }
    const rowNeed = rowRemaining[rowRun] - value;
    const colNeed = colRemaining[colRun] - value;
    const rowRange = sumBounds(rowUsed[rowRun], value, rowEmpty[rowRun] - 1);
    if (!rowRange) return false;
    const colRange = sumBounds(colUsed[colRun], value, colEmpty[colRun] - 1);
    if (!colRange) return false;
    if (rowNeed < rowRange[0] || rowNeed > rowRange[1]) return false;
    if (colNeed < colRange[0] || colNeed > colRange[1]) return false;
    return true;
  };

  const search = (): void => {
    if (count >= limit) return;
    if (unfilled.size === 0) {
      for (let index = 0; index < rowRemaining.length; index += 1) {
        if (rowRemaining[index] !== 0) return;
      }
      for (let index = 0; index < colRemaining.length; index += 1) {
        if (colRemaining[index] !== 0) return;
      }
      count += 1;
      return;
    }

    let target = -1;
    let options: number[] | null = null;
    for (const cell of unfilled) {
      const candidates: number[] = [];
      for (let value = 1; value <= 9; value += 1) {
        if (feasible(cell, value)) candidates.push(value);
      }
      if (candidates.length === 0) return;
      if (options === null || candidates.length < options.length) {
        target = cell;
        options = candidates;
        if (candidates.length === 1) break;
      }
    }
    if (target < 0 || options === null) return;

    const rowRun = layout.rowRunOf[target];
    const colRun = layout.colRunOf[target];
    unfilled.delete(target);
    for (const value of options) {
      rowUsed[rowRun].add(value);
      colUsed[colRun].add(value);
      rowRemaining[rowRun] -= value;
      colRemaining[colRun] -= value;
      rowEmpty[rowRun] -= 1;
      colEmpty[colRun] -= 1;
      search();
      rowEmpty[rowRun] += 1;
      colEmpty[colRun] += 1;
      rowRemaining[rowRun] += value;
      colRemaining[colRun] += value;
      rowUsed[rowRun].delete(value);
      colUsed[colRun].delete(value);
      if (count >= limit) break;
    }
    unfilled.add(target);
  };

  search();
  return count;
}

/* ---------- 题目与对局 ---------- */

type KakuroClueCell = {
  kind: "black";
  right: number | null;
  down: number | null;
};

type KakuroPlayCell = { kind: "white" };

type KakuroCell = KakuroClueCell | KakuroPlayCell;

type KakuroPuzzle = {
  level: KakuroLevelId;
  rows: number;
  cols: number;
  cells: KakuroCell[];
  rowRuns: Array<{ cells: number[]; sum: number }>;
  colRuns: Array<{ cells: number[]; sum: number }>;
  rowRunOf: number[];
  colRunOf: number[];
  whites: number[];
};

function buildPuzzle(
  level: KakuroLevelId,
  layout: KakuroLayout,
  rowSums: number[],
  colSums: number[],
): KakuroPuzzle {
  const cells: KakuroCell[] = [];
  for (let index = 0; index < layout.cells; index += 1) {
    cells.push(
      layout.white[index]
        ? { kind: "white" }
        : { kind: "black", right: null, down: null },
    );
  }

  layout.rowRuns.forEach((run, runId) => {
    if (run.start < 0) return;
    const clue = cells[run.start];
    if (clue && clue.kind === "black") clue.right = rowSums[runId];
  });
  layout.colRuns.forEach((run, runId) => {
    if (run.start < 0) return;
    const clue = cells[run.start];
    if (clue && clue.kind === "black") clue.down = colSums[runId];
  });

  return {
    level,
    rows: layout.rows,
    cols: layout.cols,
    cells,
    rowRuns: layout.rowRuns.map((run, runId) => ({
      cells: run.cells,
      sum: rowSums[runId],
    })),
    colRuns: layout.colRuns.map((run, runId) => ({
      cells: run.cells,
      sum: colSums[runId],
    })),
    rowRunOf: layout.rowRunOf,
    colRunOf: layout.colRunOf,
    whites: layout.whites,
  };
}

function fallbackValues(
  layout: KakuroLayout,
  rows: readonly string[],
): number[] {
  const values = new Array<number>(layout.cells).fill(0);
  for (let row = 0; row < layout.rows; row += 1) {
    for (let col = 0; col < layout.cols; col += 1) {
      const index = row * layout.cols + col;
      if (!layout.white[index]) continue;
      const value = Number(rows[row]?.[col] ?? "0");
      values[index] =
        Number.isInteger(value) && value >= 1 && value <= 9 ? value : 0;
    }
  }
  return values;
}

function makePuzzle(level: KakuroLevel): KakuroPuzzle {
  const layout = layoutFor(level);
  for (let attempt = 0; attempt < level.attempts; attempt += 1) {
    const values = randomFill(layout);
    if (!values) continue;
    const rowSums = sumsOf(layout.rowRuns, values);
    const colSums = sumsOf(layout.colRuns, values);
    if (countSolutions(layout, rowSums, colSums, 2) === 1) {
      return buildPuzzle(level.id, layout, rowSums, colSums);
    }
  }

  // 随机填充没有凑出唯一解：退回离线验证过的题面。
  const values = fallbackValues(layout, level.fallback);
  return buildPuzzle(
    level.id,
    layout,
    sumsOf(layout.rowRuns, values),
    sumsOf(layout.colRuns, values),
  );
}

type KakuroSession = {
  level: KakuroLevelId;
  puzzle: KakuroPuzzle;
  grid: number[];
  notes: number[][];
};

function emptyNotes(size: number): number[][] {
  return Array.from({ length: size }, () => []);
}

function makeSession(level: KakuroLevel): KakuroSession {
  const puzzle = makePuzzle(level);
  return {
    level: level.id,
    puzzle,
    grid: new Array<number>(puzzle.cells.length).fill(0),
    notes: emptyNotes(puzzle.cells.length),
  };
}

function isSolved(puzzle: KakuroPuzzle, grid: number[]): boolean {
  const runs = [puzzle.rowRuns, puzzle.colRuns];
  for (const group of runs) {
    for (const run of group) {
      const seen = new Set<number>();
      let sum = 0;
      for (const cell of run.cells) {
        const value = grid[cell];
        if (value < 1 || value > 9 || seen.has(value)) return false;
        seen.add(value);
        sum += value;
      }
      if (sum !== run.sum) return false;
    }
  }
  return true;
}

/** 标出同一段里重复、或和已经不可能凑对的白格。 */
function findConflicts(puzzle: KakuroPuzzle, grid: number[]): boolean[] {
  const flags = new Array<boolean>(puzzle.cells.length).fill(false);
  const markRun = (run: { cells: number[]; sum: number }) => {
    const seen = new Map<number, number[]>();
    let sum = 0;
    let filled = 0;
    for (const cell of run.cells) {
      const value = grid[cell];
      if (value === 0) continue;
      filled += 1;
      sum += value;
      const list = seen.get(value);
      if (list) list.push(cell);
      else seen.set(value, [cell]);
    }
    for (const list of seen.values()) {
      if (list.length < 2) continue;
      for (const cell of list) flags[cell] = true;
    }
    const impossible =
      sum > run.sum || (sum === run.sum && filled < run.cells.length);
    if (impossible) {
      for (const cell of run.cells) {
        if (grid[cell] > 0) flags[cell] = true;
      }
    }
  };
  for (const run of puzzle.rowRuns) markRun(run);
  for (const run of puzzle.colRuns) markRun(run);
  return flags;
}

/* ---------- localStorage ---------- */

function readBest(level: KakuroLevelId): number | null {
  try {
    const raw = window.localStorage.getItem(`${BEST_PREFIX}${level}`);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function readAllBest(): Record<KakuroLevelId, number | null> {
  return {
    easy: readBest("easy"),
    normal: readBest("normal"),
    hard: readBest("hard"),
  };
}

function writeBest(level: KakuroLevelId, durationMs: number): void {
  try {
    window.localStorage.setItem(
      `${BEST_PREFIX}${level}`,
      String(Math.max(1, Math.round(durationMs))),
    );
  } catch {
    // 私密模式 / 存储被禁用时只保留本次会话里的成绩。
  }
}

function minimum(values: Array<number | null | undefined>): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || value <= 0) continue;
    if (result === null || value < result) result = value;
  }
  return result;
}

type Phase = "ready" | "playing" | "won";

export function KakuroGame({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [session, setSession] = useState<KakuroSession>(() =>
    makeSession(KAKURO_LEVELS[0]),
  );
  const [selected, setSelected] = useState<number | null>(
    () => session.puzzle.whites[0] ?? null,
  );
  const [notesMode, setNotesMode] = useState(false);
  const [phase, setPhase] = useState<Phase>("ready");
  const [moves, setMoves] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [localBest, setLocalBest] = useState<Record<KakuroLevelId, number | null>>(
    () => readAllBest(),
  );

  const sessionRef = useRef(session);
  const selectedRef = useRef<number | null>(selected);
  const notesModeRef = useRef(notesMode);
  const phaseRef = useRef<Phase>(phase);
  const movesRef = useRef(moves);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);

  const propsRef = useRef({ gameId: game.id, onResult, onNotice });

  sessionRef.current = session;
  selectedRef.current = selected;
  notesModeRef.current = notesMode;
  phaseRef.current = phase;
  movesRef.current = moves;
  propsRef.current = { gameId: game.id, onResult, onNotice };

  const meta = levelMeta(session.level);
  const nextLevel = nextLevelOf(session.level);

  const statVariant =
    stat?.variants.find((item) => item.variant === game.defaultVariant) ?? stat;
  const serverBest = statVariant?.bestDurationMs ?? null;
  const currentLocalBest = localBest[session.level] ?? null;
  const best = minimum([serverBest, currentLocalBest]);

  const progress = useMemo(() => {
    let filled = 0;
    for (const cell of session.puzzle.whites) {
      if (session.grid[cell] > 0) filled += 1;
    }
    return { filled, total: session.puzzle.whites.length };
  }, [session.puzzle, session.grid]);

  const conflicts = useMemo(
    () => findConflicts(session.puzzle, session.grid),
    [session.puzzle, session.grid],
  );

  const peers = useMemo(() => {
    const flags = new Array<boolean>(session.puzzle.cells.length).fill(false);
    if (selected === null) return flags;
    const rowRun = session.puzzle.rowRunOf[selected];
    const colRun = session.puzzle.colRunOf[selected];
    if (rowRun >= 0) {
      for (const cell of session.puzzle.rowRuns[rowRun].cells) flags[cell] = true;
    }
    if (colRun >= 0) {
      for (const cell of session.puzzle.colRuns[colRun].cells) flags[cell] = true;
    }
    flags[selected] = false;
    return flags;
  }, [session.puzzle, selected]);

  const finishWin = useCallback((next: KakuroSession) => {
    if (phaseRef.current !== "playing") return;
    const duration =
      startedAtRef.current === null
        ? 0
        : Math.max(1, Date.now() - startedAtRef.current);

    phaseRef.current = "won";
    setPhase("won");
    setFinalDuration(duration);
    setElapsed(duration);

    const previous = readBest(next.level);
    if (previous === null || duration < previous) {
      writeBest(next.level, duration);
      setLocalBest((bestMap) => ({ ...bestMap, [next.level]: duration }));
    }

    if (reportedRef.current) return;
    reportedRef.current = true;
    const current = propsRef.current;
    const level = levelMeta(next.level);
    current.onResult({
      gameId: current.gameId,
      variant: game.defaultVariant,
      mode: "solo",
      result: "win",
      score: 0,
      durationMs: duration,
      detail: `${level.label} · ${next.puzzle.rows}×${next.puzzle.cols} · ${formatClock(duration)} · ${movesRef.current} 步`,
    });
    current.onNotice(
      `数谜完成！${level.label} · 用时 ${formatClock(duration)}，已记入战绩`,
    );
  }, [game.defaultVariant]);

  const commit = useCallback(
    (next: KakuroSession, countMove: boolean) => {
      sessionRef.current = next;
      setSession(next);
      if (countMove) {
        movesRef.current += 1;
        setMoves(movesRef.current);
      }
      if (isSolved(next.puzzle, next.grid)) finishWin(next);
    },
    [finishWin],
  );

  const startClock = useCallback(() => {
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
  }, []);

  const placeNumber = useCallback(
    (value: number) => {
      if (phaseRef.current !== "playing") return;
      const index = selectedRef.current;
      if (index === null) return;
      const current = sessionRef.current;
      if (current.puzzle.cells[index].kind !== "white") return;

      startClock();

      if (notesModeRef.current) {
        const notes = current.notes.map((list) => list.slice());
        const set = new Set(notes[index]);
        if (set.has(value)) set.delete(value);
        else set.add(value);
        notes[index] = Array.from(set).sort((a, b) => a - b);
        commit({ ...current, notes }, true);
        return;
      }

      const grid = current.grid.slice();
      grid[index] = grid[index] === value ? 0 : value;
      const notes = current.notes.map((list) => list.slice());
      notes[index] = [];
      // 落子后，同一行段 / 同一列段的候选里删掉这个数字。
      if (grid[index] !== 0) {
        const rowRun = current.puzzle.rowRunOf[index];
        const colRun = current.puzzle.colRunOf[index];
        const related = new Set<number>();
        if (rowRun >= 0) {
          for (const cell of current.puzzle.rowRuns[rowRun].cells) related.add(cell);
        }
        if (colRun >= 0) {
          for (const cell of current.puzzle.colRuns[colRun].cells) related.add(cell);
        }
        for (const cell of related) {
          if (cell === index || notes[cell].length === 0) continue;
          notes[cell] = notes[cell].filter((item) => item !== value);
        }
      }
      commit({ ...current, grid, notes }, true);
    },
    [commit, startClock],
  );

  const eraseCell = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const index = selectedRef.current;
    if (index === null) return;
    const current = sessionRef.current;
    if (current.puzzle.cells[index].kind !== "white") return;
    if (current.grid[index] === 0 && current.notes[index].length === 0) return;

    startClock();
    const grid = current.grid.slice();
    grid[index] = 0;
    const notes = current.notes.map((list) => list.slice());
    notes[index] = [];
    commit({ ...current, grid, notes }, true);
  }, [commit, startClock]);

  const toggleNotes = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    setNotesMode((value) => !value);
  }, []);

  const moveSelection = useCallback(
    (deltaRow: number, deltaCol: number) => {
      const current = sessionRef.current;
      const currentIndex = selectedRef.current;
      if (currentIndex === null) {
        const first = current.puzzle.whites[0];
        if (first === undefined) return;
        selectedRef.current = first;
        setSelected(first);
        return;
      }
      const { rows, cols, cells } = current.puzzle;
      let row = Math.floor(currentIndex / cols);
      let col = currentIndex % cols;
      const limit = Math.max(rows, cols);
      for (let step = 0; step < limit; step += 1) {
        row += deltaRow;
        col += deltaCol;
        if (row < 0 || row >= rows || col < 0 || col >= cols) return;
        const index = row * cols + col;
        if (cells[index].kind === "white") {
          selectedRef.current = index;
          setSelected(index);
          return;
        }
      }
    },
    [],
  );

  const resetRoundState = useCallback(() => {
    movesRef.current = 0;
    setMoves(0);
    setElapsed(0);
    setFinalDuration(0);
    startedAtRef.current = null;
    reportedRef.current = false;
    setSelected(null);
    setNotesMode(false);
  }, []);

  const beginLevel = useCallback(
    (level: KakuroLevel) => {
      const next = makeSession(level);
      sessionRef.current = next;
      setSession(next);
      resetRoundState();
      const first = next.puzzle.whites[0] ?? null;
      selectedRef.current = first;
      setSelected(first);
      phaseRef.current = "playing";
      setPhase("playing");
    },
    [resetRoundState],
  );

  const newPuzzle = useCallback(() => {
    beginLevel(levelMeta(sessionRef.current.level));
  }, [beginLevel]);

  const restartSame = useCallback(() => {
    const current = sessionRef.current;
    const next: KakuroSession = {
      ...current,
      grid: new Array<number>(current.puzzle.cells.length).fill(0),
      notes: emptyNotes(current.puzzle.cells.length),
    };
    sessionRef.current = next;
    setSession(next);
    resetRoundState();
    const first = next.puzzle.whites[0] ?? null;
    selectedRef.current = first;
    setSelected(first);
    if (phaseRef.current === "won") {
      phaseRef.current = "playing";
      setPhase("playing");
    }
  }, [resetRoundState]);

  const beginPlay = useCallback(() => {
    if (phaseRef.current !== "ready") return;
    phaseRef.current = "playing";
    setPhase("playing");
  }, []);

  // 计时：第一次落子后开始；完成时冻结。
  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase, session.level]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (phaseRef.current !== "playing") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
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

      const key = event.key;
      if (key >= "1" && key <= "9") {
        event.preventDefault();
        placeNumber(Number(key));
        return;
      }
      if (key === "Backspace" || key === "Delete" || key === "0") {
        event.preventDefault();
        eraseCell();
        return;
      }
      if (key === "n" || key === "N") {
        event.preventDefault();
        toggleNotes();
        return;
      }
      if (key === "Escape") {
        selectedRef.current = null;
        setSelected(null);
        return;
      }
      if (key === "ArrowUp") {
        event.preventDefault();
        moveSelection(-1, 0);
        return;
      }
      if (key === "ArrowDown") {
        event.preventDefault();
        moveSelection(1, 0);
        return;
      }
      if (key === "ArrowLeft") {
        event.preventDefault();
        moveSelection(0, -1);
        return;
      }
      if (key === "ArrowRight") {
        event.preventDefault();
        moveSelection(0, 1);
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [eraseCell, moveSelection, placeNumber, toggleNotes]);

  const selectedCell =
    selected !== null ? session.puzzle.cells[selected] ?? null : null;
  const selectedRow = selected !== null ? Math.floor(selected / session.puzzle.cols) : -1;
  const selectedCol = selected !== null ? selected % session.puzzle.cols : -1;
  const selectedRowRun =
    selected !== null ? session.puzzle.rowRunOf[selected] : -1;
  const selectedColRun =
    selected !== null ? session.puzzle.colRunOf[selected] : -1;
  const canEdit =
    phase === "playing" && selectedCell !== null && selectedCell.kind === "white";
  const focusIndex = selected ?? session.puzzle.whites[0] ?? -1;
  const fillRatio = Math.round((progress.filled / Math.max(1, progress.total)) * 100);

  const statusText =
    phase === "won"
      ? "本关已完成，可以进入下一关。"
      : phase === "ready"
        ? "点「开始挑战」后，先选一个白格，再用数字键盘填写。"
        : selected === null
          ? "点一个白格选中它；黑格右上角是行和，左下角是列和。"
          : notesMode
            ? `第 ${selectedRow + 1} 行第 ${selectedCol + 1} 列 · 候选模式，只记小字。`
            : `第 ${selectedRow + 1} 行第 ${selectedCol + 1} 列 · 行和 ${
                selectedRowRun >= 0
                  ? session.puzzle.rowRuns[selectedRowRun].sum
                  : "—"
              } · 列和 ${
                selectedColRun >= 0
                  ? session.puzzle.colRuns[selectedColRun].sum
                  : "—"
              }`;

  return (
    <div className="lp-game lp-kakuro-game" data-testid="kakuro-game">
      <div className="lp-toolbar">
        <div className="lp-tabs" role="tablist" aria-label="数谜关卡">
          {KAKURO_LEVELS.map((level) => (
            <button
              key={level.id}
              type="button"
              role="tab"
              aria-selected={level.id === session.level}
              className={`lp-tab${level.id === session.level ? " lp-is-active" : ""}`}
              onClick={() => {
                if (level.id === session.level) return;
                beginLevel(level);
              }}
            >
              {level.label}
            </button>
          ))}
        </div>
        <div className="lp-actions">
          <button
            type="button"
            className="lp-btn"
            data-testid="kakuro-restart"
            onClick={restartSame}
            aria-label="清空当前数谜的填写"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
          <button
            type="button"
            className="lp-btn"
            onClick={newPuzzle}
            aria-label="换一道新的数谜"
          >
            <Icon name="shuffle" size={15} />
            新题
          </button>
        </div>
      </div>

      <div className="lp-hud">
        <span className="lp-hud-item">
          <small>关卡</small>
          <b>{meta.label}</b>
        </span>
        <span className="lp-hud-item">
          <small>计时</small>
          <b className="lp-mono">
            {formatClock(phase === "won" ? finalDuration : elapsed)}
          </b>
        </span>
        <span className="lp-hud-item">
          <small>已填</small>
          <b>
            {progress.filled}
            <em>/{progress.total}</em>
          </b>
        </span>
        <span className="lp-hud-item">
          <small>最佳</small>
          <b className="lp-mono">{best === null ? "—" : formatClock(best)}</b>
        </span>
      </div>

      <div className="lp-record">
        <span>
          <span className="lp-pill">
            {meta.layout.length} × {meta.layout[0].length}
          </span>
          本关最佳{" "}
          <b>{currentLocalBest === null ? "—" : formatClock(currentLocalBest)}</b>
          <em className="lp-sep">·</em>
          完成 {fillRatio}%
        </span>
        <span>
          {stat && stat.plays > 0
            ? `已玩 ${stat.plays} 局 · 胜 ${stat.wins}`
            : "最佳成绩会保存在这台设备"}
        </span>
      </div>

      <div className="lp-kakuro-layout">
        <div className="lp-kakuro-main">
          <div
            className={`lp-kakuro-board lp-kakuro-cols-${session.puzzle.cols}`}
            data-testid="kakuro-board"
            role="grid"
            aria-label={`数谜棋盘，${meta.label}，${session.puzzle.rows} 行 ${session.puzzle.cols} 列`}
            aria-rowcount={session.puzzle.rows}
            aria-colcount={session.puzzle.cols}
            style={{
              gridTemplateColumns: `repeat(${session.puzzle.cols}, minmax(0, 1fr))`,
            }}
          >
            {session.puzzle.cells.map((cell, index) => {
              const row = Math.floor(index / session.puzzle.cols);
              const col = index % session.puzzle.cols;
              if (cell.kind === "black") {
                const hasClue = cell.right !== null || cell.down !== null;
                return (
                  <div
                    key={index}
                    role="gridcell"
                    className={`lp-kakuro-cell lp-kakuro-black${hasClue ? " lp-has-clue" : ""}`}
                    aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${hasClue ? "提示黑格" : "黑格"}${
                      cell.right !== null ? `，右侧行和 ${cell.right}` : ""
                    }${cell.down !== null ? `，下方列和 ${cell.down}` : ""}`}
                  >
                    {cell.right !== null ? (
                      <span className="lp-kakuro-clue lp-kakuro-clue-right">
                        {cell.right}
                      </span>
                    ) : null}
                    {cell.down !== null ? (
                      <span className="lp-kakuro-clue lp-kakuro-clue-down">
                        {cell.down}
                      </span>
                    ) : null}
                  </div>
                );
              }

              const value = session.grid[index];
              const isSelected = selected === index;
              const isPeer = !isSelected && peers[index];
              const isConflict = conflicts[index];
              const noteValues = session.notes[index] ?? [];
              const classes = [
                "lp-kakuro-cell",
                "lp-kakuro-white",
                value > 0 ? "lp-is-filled" : "",
                isSelected ? "lp-is-selected" : "",
                isPeer ? "lp-is-peer" : "",
                isConflict ? "lp-is-conflict" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <button
                  key={index}
                  type="button"
                  role="gridcell"
                  className={classes}
                  aria-selected={isSelected}
                  aria-label={`第 ${row + 1} 行第 ${col + 1} 列，白格，${
                    value > 0 ? `已填 ${value}` : "空白"
                  }${isConflict ? "，有冲突" : ""}`}
                  tabIndex={index === focusIndex ? 0 : -1}
                  onClick={() => {
                    selectedRef.current = index;
                    setSelected(index);
                  }}
                >
                  {value > 0 ? (
                    <span className="lp-kakuro-value">{value}</span>
                  ) : noteValues.length > 0 ? (
                    <span className="lp-kakuro-notes" aria-hidden="true">
                      {Array.from({ length: 9 }, (_, position) => {
                        const note = position + 1;
                        return (
                          <i key={note}>
                            {noteValues.includes(note) ? note : ""}
                          </i>
                        );
                      })}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <p className="lp-kakuro-status" aria-live="polite">
            {statusText}
          </p>
        </div>

        <aside className="lp-kakuro-panel" aria-label="数谜数字键盘">
          <div className="lp-panel-head">
            <span>
              <small>KEYPAD</small>
              <b>数字键盘</b>
            </span>
            <span className={`lp-mode-badge${notesMode ? " lp-is-active" : ""}`}>
              {notesMode ? "候选模式" : "填数模式"}
            </span>
          </div>

          <div
            className="lp-kakuro-pad"
            data-testid="kakuro-keypad"
            aria-label="1 到 9 数字键盘"
          >
            {Array.from({ length: 9 }, (_, position) => position + 1).map(
              (number) => (
                <button
                  key={number}
                  type="button"
                  className="lp-num-btn"
                  disabled={!canEdit}
                  onClick={() => placeNumber(number)}
                  aria-label={`输入数字 ${number}`}
                >
                  <b>{number}</b>
                </button>
              ),
            )}
          </div>

          <div className="lp-panel-controls">
            <button
              type="button"
              className={`lp-btn lp-btn-control${notesMode ? " lp-is-on" : ""}`}
              onClick={toggleNotes}
              aria-pressed={notesMode}
              disabled={phase !== "playing"}
            >
              <Icon name="pencil" size={15} />
              候选
              <span className="lp-toggle-dot" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="lp-btn lp-btn-control"
              onClick={eraseCell}
              disabled={!canEdit}
            >
              <Icon name="trash" size={15} />
              清除
            </button>
          </div>

          <p className="lp-panel-tip">
            键盘：1–9 填数 · N 候选 · 退格清除 · 方向键换格。
            同一段白格不能重复，和必须等于黑格提示。
          </p>
        </aside>
      </div>

      <p className="lp-foot">
        <Icon name="help" size={14} />
        <span>
          黑格右上角数字 = 右侧白格之和，左下角数字 = 下方白格之和。
          每道题由生成器随机填满后反推提示，并用求解器确认唯一解。
        </span>
      </p>

      {phase === "ready" ? (
        <div
          className="lp-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="开始数谜"
        >
          <div className="lp-overlay-card">
            <span className="lp-overlay-icon" aria-hidden="true">
              <Icon name="grid" size={24} />
            </span>
            <b className="lp-overlay-title">数谜 · {meta.label}</b>
            <p className="lp-overlay-sub">
              黑格里的数字，是它右侧这一行、下方这一列白格的和。
              把 1–9 填进白格，同一段里不能重复。
            </p>
            <div className="lp-overlay-rules">
              <span>
                {meta.layout.length} × {meta.layout[0].length} · {meta.note}
              </span>
              <span>填满且所有行列和都吻合即完成</span>
              <span>冲突会标红，可切换候选模式记小字</span>
            </div>
            <div className="lp-overlay-actions">
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                data-testid="kakuro-start"
                onClick={beginPlay}
              >
                开始挑战
              </button>
              <button
                type="button"
                className="lp-btn"
                onClick={() => beginLevel(levelMeta("normal"))}
              >
                直接玩 7 × 7
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {phase === "won" ? (
        <div
          className="lp-overlay"
          data-testid="kakuro-win"
          role="dialog"
          aria-modal="true"
          aria-label="数谜完成"
        >
          <div className="lp-overlay-card">
            <span
              className="lp-overlay-icon lp-overlay-icon-win"
              aria-hidden="true"
            >
              <Icon name="trophy" size={24} />
            </span>
            <b className="lp-overlay-title">数谜完成</b>
            <p className="lp-overlay-sub">
              {meta.label} · {meta.layout.length} × {meta.layout[0].length} · 用时{" "}
              {formatClock(finalDuration)}
            </p>
            <div className="lp-win-grid">
              <span>
                <small>本次用时</small>
                <b className="lp-mono">{formatClock(finalDuration)}</b>
              </span>
              <span>
                <small>本关最佳</small>
                <b className="lp-mono">
                  {currentLocalBest === null
                    ? "—"
                    : formatClock(currentLocalBest)}
                </b>
              </span>
              <span>
                <small>步数</small>
                <b>{moves}</b>
              </span>
            </div>
            <div className="lp-overlay-actions">
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                onClick={() => {
                  if (nextLevel) beginLevel(nextLevel);
                  else newPuzzle();
                }}
              >
                {nextLevel ? `下一关 · ${nextLevel.label}` : "再来一题"}
              </button>
              <button
                type="button"
                className="lp-btn"
                onClick={restartSame}
              >
                重玩本局
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
