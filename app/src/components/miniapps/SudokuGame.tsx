import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./puzzles.css";

type Difficulty = "easy" | "normal" | "hard";
type Phase = "playing" | "won";

type DifficultyMeta = {
  id: Difficulty;
  label: string;
  note: string;
  /** 目标已知数；实际生成时会尽量贴近这个数量。 */
  clues: number;
};

const DIFFICULTIES: readonly DifficultyMeta[] = [
  { id: "easy", label: "简单", note: "40+ 已知数", clues: 44 },
  { id: "normal", label: "普通", note: "中等留白", clues: 34 },
  { id: "hard", label: "困难", note: "接近最少提示", clues: 27 },
];

const SIZE = 9;
const CELLS = SIZE * SIZE;
const CENTER = Math.floor(CELLS / 2);
const BEST_PREFIX = "paopao:puzzle:sudoku:best:";

type SudokuPuzzle = {
  puzzle: number[];
  solution: number[];
};

type SudokuSession = SudokuPuzzle & {
  difficulty: Difficulty;
  grid: number[];
  notes: number[][];
};

function difficultyFromVariant(variant: string): Difficulty {
  const value = variant.toLowerCase();
  if (
    value.includes("hard") ||
    value.includes("expert") ||
    value.includes("困难") ||
    value.includes("高级")
  ) {
    return "hard";
  }
  if (
    value.includes("normal") ||
    value.includes("medium") ||
    value.includes("普通") ||
    value.includes("中级")
  ) {
    return "normal";
  }
  return "easy";
}

function difficultyMeta(id: Difficulty): DifficultyMeta {
  return DIFFICULTIES.find((item) => item.id === id) ?? DIFFICULTIES[0];
}

function shuffle<T>(items: T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [next[index], next[swap]] = [next[swap], next[index]];
  }
  return next;
}

/** 行 / 列 / 宫已经使用过的数字。 */
function candidatesAt(board: number[], index: number): number[] {
  const row = Math.floor(index / SIZE);
  const col = index % SIZE;
  const boxRow = Math.floor(row / 3) * 3;
  const boxCol = Math.floor(col / 3) * 3;
  const used = new Set<number>();
  for (let offset = 0; offset < SIZE; offset += 1) {
    used.add(board[row * SIZE + offset]);
    used.add(board[offset * SIZE + col]);
  }
  for (let dy = 0; dy < 3; dy += 1) {
    for (let dx = 0; dx < 3; dx += 1) {
      used.add(board[(boxRow + dy) * SIZE + boxCol + dx]);
    }
  }
  const result: number[] = [];
  for (let value = 1; value <= 9; value += 1) {
    if (!used.has(value)) result.push(value);
  }
  return result;
}

/** 随机生成一个完整解；MRV 选格让递归分支非常少。 */
function fillSolution(board: number[]): boolean {
  let target = -1;
  let targetCandidates: number[] | null = null;
  for (let index = 0; index < CELLS; index += 1) {
    if (board[index] !== 0) continue;
    const candidates = candidatesAt(board, index);
    if (candidates.length === 0) return false;
    if (targetCandidates === null || candidates.length < targetCandidates.length) {
      target = index;
      targetCandidates = candidates;
      if (candidates.length === 1) break;
    }
  }
  if (target < 0 || targetCandidates === null) return true;
  for (const value of shuffle(targetCandidates)) {
    board[target] = value;
    if (fillSolution(board)) return true;
    board[target] = 0;
  }
  return false;
}

/**
 * 最多数到 limit 个解。只用于挖洞时确认唯一解，
 * 不按难度做复杂的逻辑风格判定，保证每一题都有且只有一个正确终盘。
 */
function countSolutions(board: number[], limit = 2): number {
  const work = board.slice();
  let count = 0;

  const search = () => {
    if (count >= limit) return;
    let target = -1;
    let targetCandidates: number[] | null = null;
    for (let index = 0; index < CELLS; index += 1) {
      if (work[index] !== 0) continue;
      const candidates = candidatesAt(work, index);
      if (candidates.length === 0) return;
      if (
        targetCandidates === null ||
        candidates.length < targetCandidates.length
      ) {
        target = index;
        targetCandidates = candidates;
        if (candidates.length === 1) break;
      }
    }
    if (target < 0 || targetCandidates === null) {
      count += 1;
      return;
    }
    for (const value of targetCandidates) {
      work[target] = value;
      search();
      work[target] = 0;
      if (count >= limit) return;
    }
  };

  search();
  return count;
}

function clueCount(board: number[]): number {
  let total = 0;
  for (const value of board) {
    if (value !== 0) total += 1;
  }
  return total;
}

/** 先给出完整解，再对称挖洞；每次移除都必须仍然唯一解。 */
function createSudoku(difficulty: Difficulty): SudokuPuzzle {
  const solution = new Array<number>(CELLS).fill(0);
  if (!fillSolution(solution)) {
    // 理论上随机回溯不会失败；兜底给一个合法终盘（3 × 3 基座平移）。
    for (let index = 0; index < CELLS; index += 1) {
      const row = Math.floor(index / SIZE);
      const col = index % SIZE;
      solution[index] =
        ((row % 3) * 3 + Math.floor(row / 3) + col) % 9 + 1;
    }
  }

  const target = Math.min(
    difficultyMeta(difficulty).clues,
    clueCount(solution) - 8,
  );
  const puzzle = solution.slice();
  const order = shuffle(Array.from({ length: 41 }, (_, index) => index));

  for (const index of order) {
    if (clueCount(puzzle) <= target) break;
    const mirror = CELLS - 1 - index;
    const removeCount = index === mirror ? 1 : 2;
    if (clueCount(puzzle) - removeCount < target) continue;

    const first = puzzle[index];
    const second = puzzle[mirror];
    if (first === 0 && second === 0) continue;

    puzzle[index] = 0;
    puzzle[mirror] = 0;
    if (countSolutions(puzzle, 2) === 1) continue;
    puzzle[index] = first;
    puzzle[mirror] = second;
  }

  return { puzzle, solution };
}

function emptyNotes(): number[][] {
  return Array.from({ length: CELLS }, () => []);
}

function makeSession(difficulty: Difficulty): SudokuSession {
  const generated = createSudoku(difficulty);
  return {
    difficulty,
    puzzle: generated.puzzle,
    solution: generated.solution,
    grid: generated.puzzle.slice(),
    notes: emptyNotes(),
  };
}

function resetSessionNotes(session: SudokuSession): SudokuSession {
  return {
    ...session,
    grid: session.puzzle.slice(),
    notes: emptyNotes(),
  };
}

function readBest(difficulty: Difficulty): number | null {
  try {
    const raw = window.localStorage.getItem(`${BEST_PREFIX}${difficulty}`);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeBest(difficulty: Difficulty, durationMs: number) {
  try {
    window.localStorage.setItem(
      `${BEST_PREFIX}${difficulty}`,
      String(Math.max(1, Math.round(durationMs))),
    );
  } catch {
    // 私密模式 / 存储被禁用时，仅保留当前会话里的最佳成绩。
  }
}

function isPeer(a: number, b: number): boolean {
  if (a === b) return false;
  const rowA = Math.floor(a / SIZE);
  const colA = a % SIZE;
  const rowB = Math.floor(b / SIZE);
  const colB = b % SIZE;
  if (rowA === rowB || colA === colB) return true;
  return (
    Math.floor(rowA / 3) === Math.floor(rowB / 3) &&
    Math.floor(colA / 3) === Math.floor(colB / 3)
  );
}

function minimum(values: Array<number | null | undefined>): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || value <= 0) continue;
    if (result === null || value < result) result = value;
  }
  return result;
}

function firstEmptyCell(session: SudokuSession): number | null {
  const index = session.puzzle.findIndex((value) => value === 0);
  return index >= 0 ? index : null;
}

export function SudokuGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [session, setSession] = useState<SudokuSession>(() =>
    makeSession(difficultyFromVariant(variant)),
  );
  const [selected, setSelected] = useState<number | null>(() =>
    firstEmptyCell(session),
  );
  const [notesMode, setNotesMode] = useState(false);
  const [phase, setPhase] = useState<Phase>("playing");
  const [moves, setMoves] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [localBest, setLocalBest] = useState<Record<string, number | null>>({});

  const sessionRef = useRef(session);
  const selectedRef = useRef<number | null>(selected);
  const notesModeRef = useRef(notesMode);
  const phaseRef = useRef<Phase>(phase);
  const movesRef = useRef(moves);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);

  const propsRef = useRef({
    gameId: game.id,
    onResult,
    onNotice,
  });

  sessionRef.current = session;
  selectedRef.current = selected;
  notesModeRef.current = notesMode;
  phaseRef.current = phase;
  movesRef.current = moves;
  propsRef.current = {
    gameId: game.id,
    onResult,
    onNotice,
  };

  const meta = difficultyMeta(session.difficulty);
  const progress = useMemo(() => {
    let filled = 0;
    let remaining = 0;
    for (let index = 0; index < CELLS; index += 1) {
      if (session.grid[index] !== 0) filled += 1;
      if (session.puzzle[index] === 0 && session.grid[index] === 0) {
        remaining += 1;
      }
    }
    return { filled, remaining };
  }, [session.grid, session.puzzle]);

  const conflicts = useMemo(() => {
    const flags = new Array<boolean>(CELLS).fill(false);
    const mark = (indices: number[]) => {
      const buckets = new Map<number, number[]>();
      for (const index of indices) {
        const value = session.grid[index];
        if (value === 0) continue;
        const list = buckets.get(value);
        if (list) list.push(index);
        else buckets.set(value, [index]);
      }
      for (const list of buckets.values()) {
        if (list.length < 2) continue;
        for (const index of list) flags[index] = true;
      }
    };

    for (let row = 0; row < SIZE; row += 1) {
      const indices: number[] = [];
      for (let col = 0; col < SIZE; col += 1) indices.push(row * SIZE + col);
      mark(indices);
    }
    for (let col = 0; col < SIZE; col += 1) {
      const indices: number[] = [];
      for (let row = 0; row < SIZE; row += 1) indices.push(row * SIZE + col);
      mark(indices);
    }
    for (let boxRow = 0; boxRow < 3; boxRow += 1) {
      for (let boxCol = 0; boxCol < 3; boxCol += 1) {
        const indices: number[] = [];
        for (let dy = 0; dy < 3; dy += 1) {
          for (let dx = 0; dx < 3; dx += 1) {
            indices.push(
              (boxRow * 3 + dy) * SIZE + boxCol * 3 + dx,
            );
          }
        }
        mark(indices);
      }
    }
    return flags;
  }, [session.grid]);

  const selectedValue =
    selected !== null ? session.grid[selected] ?? 0 : 0;

  const statVariant =
    stat?.variants.find((item) => item.variant === session.difficulty) ?? stat;
  const serverBest = statVariant?.bestDurationMs ?? null;
  const best = minimum([serverBest, localBest[session.difficulty]]);

  useEffect(() => {
    setLocalBest((previous) => ({
      ...previous,
      [session.difficulty]: readBest(session.difficulty),
    }));
  }, [session.difficulty]);

  const finishWin = useCallback((next: SudokuSession, nextMoves: number) => {
    if (phaseRef.current === "won") return;
    const duration =
      startedAtRef.current === null
        ? 0
        : Math.max(1, Date.now() - startedAtRef.current);

    phaseRef.current = "won";
    setPhase("won");
    setFinalDuration(duration);
    setElapsed(duration);

    const key = next.difficulty;
    const previous = readBest(key);
    if (previous === null || duration < previous) {
      writeBest(key, duration);
      setLocalBest((bestMap) => ({ ...bestMap, [key]: duration }));
    }

    if (reportedRef.current) return;
    reportedRef.current = true;
    const current = propsRef.current;
    current.onResult({
      gameId: current.gameId,
      variant: next.difficulty,
      mode: "solo",
      result: "win",
      score: 0,
      durationMs: duration,
      detail: `${difficultyMeta(next.difficulty).label} · 用时 ${formatClock(duration)} · ${nextMoves} 步`,
    });
    current.onNotice(
      `数独完成！${difficultyMeta(next.difficulty).label} · ${formatClock(duration)}，已记入战绩`,
    );
  }, []);

  const commit = useCallback(
    (next: SudokuSession, countMove: boolean) => {
      sessionRef.current = next;
      setSession(next);
      if (countMove) {
        movesRef.current += 1;
        setMoves(movesRef.current);
      }
      const solved = next.grid.every(
        (value, index) => value === next.solution[index],
      );
      if (solved) finishWin(next, movesRef.current);
    },
    [finishWin],
  );

  const beginTimer = useCallback(() => {
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
  }, []);

  const startNew = useCallback((difficulty: Difficulty) => {
    const next = makeSession(difficulty);
    sessionRef.current = next;
    setSession(next);
    setSelected(firstEmptyCell(next));
    setNotesMode(false);
    setPhase("playing");
    phaseRef.current = "playing";
    movesRef.current = 0;
    setMoves(0);
    setElapsed(0);
    setFinalDuration(0);
    startedAtRef.current = null;
    reportedRef.current = false;
  }, []);

  const restartSame = useCallback(() => {
    const next = resetSessionNotes(sessionRef.current);
    sessionRef.current = next;
    setSession(next);
    setSelected(firstEmptyCell(next));
    setPhase("playing");
    phaseRef.current = "playing";
    movesRef.current = 0;
    setMoves(0);
    setElapsed(0);
    setFinalDuration(0);
    startedAtRef.current = null;
    reportedRef.current = false;
  }, []);

  const propDifficulty = difficultyFromVariant(variant);
  useEffect(() => {
    if (sessionRef.current.difficulty === propDifficulty) return;
    startNew(propDifficulty);
  }, [propDifficulty, startNew]);

  // 计时器：第一次落子（或记候选）时才开始计时；完成后冻结。
  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase, session.difficulty]);

  const canEdit =
    phase === "playing" &&
    selected !== null &&
    session.puzzle[selected] === 0;

  const placeNumber = useCallback(
    (value: number) => {
      if (phaseRef.current !== "playing") return;
      const index = selectedRef.current;
      if (index === null) return;
      const current = sessionRef.current;
      if (current.puzzle[index] !== 0) return;

      beginTimer();

      if (notesModeRef.current) {
        const notes = current.notes.map((list) => list.slice());
        const set = new Set(notes[index]);
        if (set.has(value)) set.delete(value);
        else set.add(value);
        notes[index] = Array.from(set).sort((a, b) => a - b);
        commit({ ...current, notes }, true);
        return;
      }

      if (current.grid[index] !== 0) return;
      const grid = current.grid.slice();
      grid[index] = value;
      const notes = current.notes.map((list) => list.slice());
      notes[index] = [];
      // 落下一个数字后，同行 / 同列 / 同宫的候选里删掉它。
      for (let other = 0; other < CELLS; other += 1) {
        if (!isPeer(index, other)) continue;
        if (notes[other].length === 0) continue;
        notes[other] = notes[other].filter((item) => item !== value);
      }
      commit({ ...current, grid, notes }, true);
    },
    [beginTimer, commit],
  );

  const eraseCell = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const index = selectedRef.current;
    if (index === null) return;
    const current = sessionRef.current;
    if (current.puzzle[index] !== 0) return;
    if (current.grid[index] === 0 && current.notes[index].length === 0) return;

    beginTimer();
    const grid = current.grid.slice();
    grid[index] = 0;
    const notes = current.notes.map((list) => list.slice());
    notes[index] = [];
    commit({ ...current, grid, notes }, true);
  }, [beginTimer, commit]);

  const toggleNotes = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    setNotesMode((value) => !value);
  }, []);

  const moveSelection = useCallback((deltaRow: number, deltaCol: number) => {
    const current = selectedRef.current;
    const row = current === null ? 0 : Math.floor(current / SIZE);
    const col = current === null ? 0 : current % SIZE;
    const nextRow = Math.min(SIZE - 1, Math.max(0, row + deltaRow));
    const nextCol = Math.min(SIZE - 1, Math.max(0, col + deltaCol));
    const next = nextRow * SIZE + nextCol;
    selectedRef.current = next;
    setSelected(next);
  }, []);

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

  const selectedIndex = selected;
  const keypadDisabled = !canEdit;
  const winVisible = phase === "won";

  return (
    <div className="puz-game puz-sudoku-game" data-testid="sudoku-game">
      <div className="puz-toolbar">
        <div className="puz-tabs" role="tablist" aria-label="数独难度">
          {DIFFICULTIES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === session.difficulty}
              className={`puz-tab${item.id === session.difficulty ? " puz-is-active" : ""}`}
              onClick={() => {
                if (item.id === session.difficulty) return;
                onVariantChange(item.id);
                startNew(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="puz-actions">
          <button
            type="button"
            className="puz-btn"
            data-testid="sudoku-restart"
            onClick={restartSame}
            aria-label="重新开始当前数独"
          >
            <Icon name="refresh" size={16} />
            重开
          </button>
          <button
            type="button"
            className="puz-btn"
            onClick={() => startNew(session.difficulty)}
            aria-label="生成一道新的数独"
          >
            <Icon name="shuffle" size={16} />
            新题
          </button>
        </div>
      </div>

      <div className="puz-hud">
        <span className="puz-hud-item">
          <small>难度</small>
          <b>{meta.label}</b>
        </span>
        <span className="puz-hud-item">
          <small>计时</small>
          <b className="puz-mono">{formatClock(winVisible ? finalDuration : elapsed)}</b>
        </span>
        <span className="puz-hud-item">
          <small>步数</small>
          <b>{moves}</b>
        </span>
        <span className="puz-hud-item">
          <small>剩余</small>
          <b>{progress.remaining}</b>
        </span>
      </div>

      <div className="puz-record">
        <span>
          最佳用时 <b>{best === null ? "—" : formatClock(best)}</b>
          <em className="puz-record-sep">·</em>
          <span>{meta.note}</span>
        </span>
        <span>
          {stat && stat.plays > 0
            ? `已玩 ${stat.plays} 局`
            : "本地最佳会保存在这台设备"}
        </span>
      </div>

      <div className="puz-sudoku-layout">
        <div className="puz-sudoku-stage">
          <div
            className="puz-sudoku-board"
            data-testid="sudoku-board"
            role="grid"
            aria-label={`数独棋盘，${meta.label}，用数字键盘或键盘 1-9 填写`}
            aria-rowcount={SIZE}
            aria-colcount={SIZE}
          >
            {session.grid.map((value, index) => {
              const row = Math.floor(index / SIZE);
              const col = index % SIZE;
              const given = session.puzzle[index] !== 0;
              const selectedCell = selectedIndex === index;
              const peer =
                selectedIndex !== null &&
                !selectedCell &&
                isPeer(selectedIndex, index);
              const same =
                selectedIndex !== null &&
                !selectedCell &&
                selectedValue !== 0 &&
                value === selectedValue;
              const conflict = conflicts[index];
              const wrong =
                !given && value !== 0 && value !== session.solution[index];
              const noteValues = session.notes[index] ?? [];
              const classes = [
                "puz-sudoku-cell",
                given ? "puz-is-given" : "puz-is-open",
                given ? "" : "puz-is-user",
                selectedCell ? "puz-is-selected" : "",
                peer ? "puz-is-peer" : "",
                same ? "puz-is-same" : "",
                conflict ? "puz-is-conflict" : "",
                wrong ? "puz-is-wrong" : "",
                col === 8 ? "puz-is-last-col" : "",
                row === 8 ? "puz-is-last-row" : "",
                col === 2 || col === 5 ? "puz-is-box-right" : "",
                row === 2 || row === 5 ? "puz-is-box-bottom" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <button
                  key={index}
                  type="button"
                  role="gridcell"
                  className={classes}
                  aria-selected={selectedCell}
                  aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${
                    value !== 0 ? `数字 ${value}` : "空白"
                  }${given ? "，题目已知" : ""}${conflict ? "，有冲突" : ""}${
                    wrong ? "，与答案不符" : ""
                  }`}
                  tabIndex={selectedCell || (selected === null && index === 0) ? 0 : -1}
                  onClick={() => {
                    selectedRef.current = index;
                    setSelected(index);
                  }}
                >
                  {value !== 0 ? (
                    <span className="puz-sudoku-value">{value}</span>
                  ) : noteValues.length > 0 ? (
                    <span className="puz-sudoku-notes" aria-hidden="true">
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

          {winVisible ? (
            <div
              className="puz-overlay"
              data-testid="sudoku-win"
              role="dialog"
              aria-label="数独完成"
            >
              <div className="puz-overlay-card">
                <span className="puz-win-icon" aria-hidden="true">
                  <Icon name="trophy" size={26} />
                </span>
                <b className="puz-overlay-title">数独完成</b>
                <p className="puz-overlay-sub">
                  {meta.label} · 用时 {formatClock(finalDuration)} · {moves} 步
                </p>
                <div className="puz-win-grid">
                  <span>
                    <small>本次用时</small>
                    <b>{formatClock(finalDuration)}</b>
                  </span>
                  <span>
                    <small>最佳用时</small>
                    <b>{best === null ? "—" : formatClock(best)}</b>
                  </span>
                </div>
                <div className="puz-overlay-actions">
                  <button
                    type="button"
                    className="puz-btn puz-btn-primary"
                    onClick={() => startNew(session.difficulty)}
                  >
                    再来一题
                  </button>
                  <button
                    type="button"
                    className="puz-btn"
                    onClick={restartSame}
                  >
                    重玩本局
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <aside className="puz-sudoku-panel" aria-label="数独输入面板">
          <div className="puz-panel-head">
            <span>
              <small>KEYPAD</small>
              <b>数字键盘</b>
            </span>
            <span className={`puz-mode-badge${notesMode ? " puz-is-active" : ""}`}>
              {notesMode ? "候选模式" : "填数模式"}
            </span>
          </div>

          <div className="puz-sudoku-pad" data-testid="sudoku-keypad">
            {Array.from({ length: 9 }, (_, position) => {
              const number = position + 1;
              let used = 0;
              for (const value of session.grid) {
                if (value === number) used += 1;
              }
              const left = Math.max(0, 9 - used);
              return (
                <button
                  key={number}
                  type="button"
                  className="puz-num-btn"
                  disabled={keypadDisabled}
                  onClick={() => placeNumber(number)}
                  aria-label={`输入数字 ${number}${left === 0 ? "，已用完" : `，还剩 ${left} 个`}`}
                >
                  <b>{number}</b>
                  <small>{left > 0 ? left : "满"}</small>
                </button>
              );
            })}
          </div>

          <div className="puz-sudoku-controls">
            <button
              type="button"
              className={`puz-btn puz-btn-control${notesMode ? " puz-is-on" : ""}`}
              onClick={toggleNotes}
              aria-pressed={notesMode}
              disabled={phase === "won"}
            >
              <Icon name="pencil" size={16} />
              候选
              <span className="puz-toggle-dot" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="puz-btn puz-btn-control"
              onClick={eraseCell}
              disabled={phase === "won" || selected === null || session.puzzle[selected] !== 0}
            >
              <Icon name="trash" size={16} />
              删除
            </button>
          </div>

          <p className="puz-panel-tip">
            {notesMode
              ? "候选模式下点数字：只记小字，不落子。"
              : selectedIndex === null
                ? "先点一个空格，再点右侧数字。"
                : canEdit
                  ? "点数字落子；重复数字会标红。"
                  : "这一格是题目已知数，不能修改。"}
            <br />
            键盘：1–9 填数 · N 候选 · 退格删除 · 方向键选格
          </p>
        </aside>
      </div>

      <p className="puz-foot">
        <Icon name="help" size={14} />
        <span>
          每行、每列、每宫 1–9 不重复。题目由随机终盘挖洞生成，并逐格验证唯一解；
          遇到冲突会高亮，候选小字只作辅助，不参与完成判定。
        </span>
      </p>
    </div>
  );
}
