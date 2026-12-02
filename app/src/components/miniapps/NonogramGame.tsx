import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./puzzles.css";

type NonoSize = 5 | 10;
type Mark = 0 | 1 | 2;
type MarkAction = "fill" | "cross" | "clear";
type Tool = "fill" | "cross";
type Phase = "playing" | "won";
type LineState = "pending" | "done" | "over";

const SIZES: ReadonlyArray<{ id: "5x5" | "10x10"; size: NonoSize; label: string }> = [
  { id: "5x5", size: 5, label: "5 × 5" },
  { id: "10x10", size: 10, label: "10 × 10" },
];
const LEVEL_COUNT = 5;
const BEST_PREFIX = "paopao:puzzle:nonogram:best:";

type NonoPuzzle = {
  solution: boolean[];
  rowClues: number[][];
  colClues: number[][];
};

type NonoSession = NonoPuzzle & {
  size: NonoSize;
  level: number;
  marks: Mark[];
  moves: number;
  hints: number;
};

type LineStatuses = {
  rows: LineState[];
  cols: LineState[];
};

function sizeFromVariant(variant: string): NonoSize {
  const value = variant.toLowerCase();
  return value.includes("10") || value.includes("large") || value.includes("大")
    ? 10
    : 5;
}

function variantIdForSize(size: NonoSize): "5x5" | "10x10" {
  return size === 10 ? "10x10" : "5x5";
}

function sizeMeta(size: NonoSize) {
  return SIZES.find((item) => item.size === size) ?? SIZES[0];
}

function lineRuns(values: boolean[]): number[] {
  const runs: number[] = [];
  let run = 0;
  for (const value of values) {
    if (value) {
      run += 1;
    } else if (run > 0) {
      runs.push(run);
      run = 0;
    }
  }
  if (run > 0) runs.push(run);
  return runs.length > 0 ? runs : [0];
}

function cluesForRows(solution: boolean[], size: number): number[][] {
  const result: number[][] = [];
  for (let row = 0; row < size; row += 1) {
    result.push(
      lineRuns(
        Array.from(
          { length: size },
          (_, col) => solution[row * size + col],
        ),
      ),
    );
  }
  return result;
}

function cluesForCols(solution: boolean[], size: number): number[][] {
  const result: number[][] = [];
  for (let col = 0; col < size; col += 1) {
    result.push(
      lineRuns(
        Array.from(
          { length: size },
          (_, row) => solution[row * size + col],
        ),
      ),
    );
  }
  return result;
}

/**
 * 180° 对称的随机图形，保证每一行、每一列都至少有一个实格，
 * 避免出现一眼就能点完的空行 / 空列。关卡数字会影响密度。
 */
function makeSolution(size: NonoSize, level: number): boolean[] {
  const total = size * size;
  const density = size === 5 ? 0.48 + (level % 3) * 0.025 : 0.42 + (level % 3) * 0.025;

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const cells = new Array<boolean>(total).fill(false);
    const half = Math.ceil(total / 2);
    for (let index = 0; index < half; index += 1) {
      const filled = Math.random() < density;
      cells[index] = filled;
      cells[total - 1 - index] = filled;
    }

    let good = true;
    for (let row = 0; row < size && good; row += 1) {
      let count = 0;
      for (let col = 0; col < size; col += 1) {
        if (cells[row * size + col]) count += 1;
      }
      if (count === 0 || count === size) good = false;
    }
    for (let col = 0; col < size && good; col += 1) {
      let count = 0;
      for (let row = 0; row < size; row += 1) {
        if (cells[row * size + col]) count += 1;
      }
      if (count === 0 || count === size) good = false;
    }
    if (good) return cells;
  }

  // 极端情况下给一个交错图案，仍然满足每行每列都有实格。
  return Array.from({ length: total }, (_, index) => {
    const row = Math.floor(index / size);
    const col = index % size;
    return (row + col) % 3 !== 0;
  });
}

function makePuzzle(size: NonoSize, level: number): NonoPuzzle {
  const solution = makeSolution(size, level);
  return {
    solution,
    rowClues: cluesForRows(solution, size),
    colClues: cluesForCols(solution, size),
  };
}

function sessionFromPuzzle(
  size: NonoSize,
  level: number,
  puzzle: NonoPuzzle,
): NonoSession {
  return {
    ...puzzle,
    size,
    level,
    marks: new Array<Mark>(size * size).fill(0),
    moves: 0,
    hints: 0,
  };
}

/** 同一局里每个尺寸的 1-5 关保持固定；「换题」才替换当前关卡。 */
function cachedPuzzle(
  cache: Map<string, NonoPuzzle>,
  size: NonoSize,
  level: number,
  forceNew = false,
): NonoPuzzle {
  const key = `${size}:${level}`;
  if (forceNew) cache.delete(key);
  const found = cache.get(key);
  if (found) return found;
  const created = makePuzzle(size, level);
  cache.set(key, created);
  return created;
}

function lineMarks(
  marks: Mark[],
  size: number,
  line: number,
  isRow: boolean,
): number[] {
  const result: number[] = [];
  let run = 0;
  for (let offset = 0; offset < size; offset += 1) {
    const index = isRow ? line * size + offset : offset * size + line;
    if (marks[index] === 1) {
      run += 1;
    } else if (run > 0) {
      result.push(run);
      run = 0;
    }
  }
  if (run > 0) result.push(run);
  return result.length > 0 ? result : [0];
}

function sameRuns(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function lineState(current: number[], target: number[]): LineState {
  if (sameRuns(current, target)) return "done";
  const length = Math.min(current.length, target.length);
  for (let index = 0; index < length; index += 1) {
    if (current[index] > target[index]) return "over";
  }
  if (current.length > target.length) return "over";
  return "pending";
}

function isSolved(session: NonoSession): boolean {
  for (let row = 0; row < session.size; row += 1) {
    if (
      !sameRuns(
        lineMarks(session.marks, session.size, row, true),
        session.rowClues[row],
      )
    ) {
      return false;
    }
  }
  for (let col = 0; col < session.size; col += 1) {
    if (
      !sameRuns(
        lineMarks(session.marks, session.size, col, false),
        session.colClues[col],
      )
    ) {
      return false;
    }
  }
  return true;
}

function readBest(size: NonoSize): number | null {
  try {
    const raw = window.localStorage.getItem(`${BEST_PREFIX}${size}`);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeBest(size: NonoSize, durationMs: number) {
  try {
    window.localStorage.setItem(
      `${BEST_PREFIX}${size}`,
      String(Math.max(1, Math.round(durationMs))),
    );
  } catch {
    // 存储被禁用时只保留本次会话的最佳成绩。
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

function cellIndexFrom(target: EventTarget | null): number | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLElement>("[data-puz-nono-index]");
  if (!cell) return null;
  const raw = cell.getAttribute("data-puz-nono-index");
  if (raw === null) return null;
  const index = Number(raw);
  return Number.isInteger(index) ? index : null;
}

export function NonogramGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const puzzleCacheRef = useRef<Map<string, NonoPuzzle>>(new Map());
  const [session, setSession] = useState<NonoSession>(() => {
    const initialSize = sizeFromVariant(variant);
    return sessionFromPuzzle(
      initialSize,
      1,
      cachedPuzzle(puzzleCacheRef.current, initialSize, 1),
    );
  });
  const [tool, setTool] = useState<Tool>("fill");
  const [phase, setPhase] = useState<Phase>("playing");
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [localBest, setLocalBest] = useState<Record<string, number | null>>({});

  const sessionRef = useRef(session);
  const phaseRef = useRef<Phase>(phase);
  const toolRef = useRef<Tool>(tool);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    action: MarkAction;
    lastIndex: number;
  } | null>(null);
  const propsRef = useRef({ gameId: game.id, onResult, onNotice });

  sessionRef.current = session;
  phaseRef.current = phase;
  toolRef.current = tool;
  propsRef.current = { gameId: game.id, onResult, onNotice };

  const size = session.size;
  const total = size * size;
  const meta = sizeMeta(size);

  const filledCount = useMemo(
    () =>
      session.marks.reduce<number>(
        (count, mark) => count + (mark === 1 ? 1 : 0),
        0,
      ),
    [session.marks],
  );

  const statuses = useMemo<LineStatuses>(() => {
    const rows: LineState[] = [];
    const cols: LineState[] = [];
    for (let row = 0; row < size; row += 1) {
      rows.push(
        lineState(
          lineMarks(session.marks, size, row, true),
          session.rowClues[row],
        ),
      );
    }
    for (let col = 0; col < size; col += 1) {
      cols.push(
        lineState(
          lineMarks(session.marks, size, col, false),
          session.colClues[col],
        ),
      );
    }
    return { rows, cols };
  }, [session.marks, session.rowClues, session.colClues, size]);

  const statVariant =
    stat?.variants.find((item) => item.variant === variantIdForSize(size)) ??
    stat;
  const serverBest = statVariant?.bestDurationMs ?? null;
  const best = minimum([serverBest, localBest[String(size)]]);
  const winVisible = phase === "won";

  useEffect(() => {
    setLocalBest((previous) => ({
      ...previous,
      [String(size)]: readBest(size),
    }));
  }, [size]);

  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase, size]);

  const beginTimer = useCallback(() => {
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
  }, []);

  const finishWin = useCallback((next: NonoSession) => {
    if (phaseRef.current === "won") return;
    const duration =
      startedAtRef.current === null
        ? 0
        : Math.max(1, Date.now() - startedAtRef.current);

    phaseRef.current = "won";
    setPhase("won");
    setFinalDuration(duration);
    setElapsed(duration);

    const previous = readBest(next.size);
    if (previous === null || duration < previous) {
      writeBest(next.size, duration);
      setLocalBest((bestMap) => ({
        ...bestMap,
        [String(next.size)]: duration,
      }));
    }

    if (reportedRef.current) return;
    reportedRef.current = true;
    const current = propsRef.current;
    current.onResult({
      gameId: current.gameId,
      variant: variantIdForSize(next.size),
      mode: "solo",
      result: "win",
      score: 0,
      durationMs: duration,
      detail: `${next.size}×${next.size} · 第 ${next.level} 关 · 用时 ${formatClock(duration)} · ${next.moves} 次点选 · 提示 ${next.hints} 次`,
    });
    current.onNotice(
      `数织 ${next.size}×${next.size} 第 ${next.level} 关完成，用时 ${formatClock(duration)}，已记入战绩`,
    );
  }, []);

  const commit = useCallback(
    (next: NonoSession) => {
      sessionRef.current = next;
      setSession(next);
      if (isSolved(next)) finishWin(next);
    },
    [finishWin],
  );

  const loadSession = useCallback(
    (nextSize: NonoSize, nextLevel: number, forceNew = false) => {
      const next = sessionFromPuzzle(
        nextSize,
        nextLevel,
        cachedPuzzle(puzzleCacheRef.current, nextSize, nextLevel, forceNew),
      );
      sessionRef.current = next;
      setSession(next);
      setPhase("playing");
      phaseRef.current = "playing";
      setElapsed(0);
      setFinalDuration(0);
      startedAtRef.current = null;
      reportedRef.current = false;
      dragRef.current = null;
    },
    [],
  );

  const restartSame = useCallback(() => {
    const current = sessionRef.current;
    const next: NonoSession = {
      ...current,
      marks: new Array<Mark>(current.size * current.size).fill(0),
      moves: 0,
      hints: 0,
    };
    sessionRef.current = next;
    setSession(next);
    setPhase("playing");
    phaseRef.current = "playing";
    setElapsed(0);
    setFinalDuration(0);
    startedAtRef.current = null;
    reportedRef.current = false;
    dragRef.current = null;
  }, []);

  const propSize = sizeFromVariant(variant);
  useEffect(() => {
    if (sessionRef.current.size === propSize) return;
    loadSession(propSize, 1);
  }, [propSize, loadSession]);

  const decideAction = useCallback((index: number): MarkAction => {
    const mark = sessionRef.current.marks[index];
    if (toolRef.current === "fill") return mark === 1 ? "clear" : "fill";
    return mark === 2 ? "clear" : "cross";
  }, []);

  const applyAction = useCallback(
    (index: number, action: MarkAction) => {
      if (phaseRef.current !== "playing") return;
      const current = sessionRef.current;
      if (index < 0 || index >= current.marks.length) return;
      const nextMark: Mark =
        action === "fill" ? 1 : action === "cross" ? 2 : 0;
      if (current.marks[index] === nextMark) return;

      beginTimer();
      const marks = current.marks.slice();
      marks[index] = nextMark;
      commit({
        ...current,
        marks,
        moves: current.moves + 1,
      });
    },
    [beginTimer, commit],
  );

  const tapCell = useCallback(
    (index: number) => {
      if (phaseRef.current !== "playing") return;
      applyAction(index, decideAction(index));
    },
    [applyAction, decideAction],
  );

  const hint = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const current = sessionRef.current;
    const missing: number[] = [];
    const wrongFilled: number[] = [];
    const unknownEmpty: number[] = [];

    for (let index = 0; index < current.marks.length; index += 1) {
      if (current.solution[index] && current.marks[index] !== 1) {
        missing.push(index);
      } else if (!current.solution[index] && current.marks[index] === 1) {
        wrongFilled.push(index);
      } else if (!current.solution[index] && current.marks[index] === 0) {
        unknownEmpty.push(index);
      }
    }

    let index = -1;
    let nextMark: Mark = 1;
    if (missing.length > 0) {
      index = missing[Math.floor(Math.random() * missing.length)];
      nextMark = 1;
    } else if (wrongFilled.length > 0) {
      index = wrongFilled[Math.floor(Math.random() * wrongFilled.length)];
      nextMark = 2;
    } else if (unknownEmpty.length > 0) {
      index = unknownEmpty[Math.floor(Math.random() * unknownEmpty.length)];
      nextMark = 2;
    }
    if (index < 0) return;

    beginTimer();
    const marks = current.marks.slice();
    marks[index] = nextMark;
    commit({
      ...current,
      marks,
      hints: current.hints + 1,
    });
  }, [beginTimer, commit]);

  const onBoardPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (phaseRef.current !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const index = cellIndexFrom(event.target);
    if (index === null) return;
    const board = boardRef.current;
    if (!board) return;
    const cell = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-puz-nono-index]",
    );
    if (!cell || !board.contains(cell)) return;

    event.preventDefault();
    const action = decideAction(index);
    dragRef.current = {
      pointerId: event.pointerId,
      action,
      lastIndex: index,
    };
    try {
      board.setPointerCapture(event.pointerId);
    } catch {
      // WebView 不支持捕获时，抬起手指也会清理拖拽状态。
    }
    applyAction(index, action);
  };

  const onBoardPointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (phaseRef.current !== "playing") return;
    const board = boardRef.current;
    if (!board) return;
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (!element || !board.contains(element)) return;
    const index = cellIndexFrom(element);
    if (index === null || index === drag.lastIndex) return;
    drag.lastIndex = index;
    applyAction(index, drag.action);
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
  };

  const onBoardContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (phaseRef.current !== "playing") return;
    const index = cellIndexFrom(event.target);
    if (index === null) return;
    const current = sessionRef.current;
    applyAction(index, current.marks[index] === 2 ? "clear" : "cross");
  };

  // 键盘：方向键 + 回车移动焦点由浏览器处理；这里补 N 快捷键切换工具和 R 重开。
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
      if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        setTool((value) => (value === "fill" ? "cross" : "fill"));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const chooseSize = (nextSize: NonoSize) => {
    if (nextSize === size) return;
    onVariantChange(variantIdForSize(nextSize));
    loadSession(nextSize, 1);
  };

  const chooseLevel = (nextLevel: number) => {
    if (nextLevel === session.level) return;
    loadSession(session.size, nextLevel);
  };

  const nextLevel = session.level < LEVEL_COUNT ? session.level + 1 : session.level;
  const cluesStyle = {
    "--puz-nono-size": size,
  } as CSSProperties;

  return (
    <div className="puz-game puz-nono-game" data-testid="nonogram-game">
      <div className="puz-toolbar">
        <div className="puz-tabs" role="tablist" aria-label="数织尺寸">
          {SIZES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.size === size}
              className={`puz-tab${item.size === size ? " puz-is-active" : ""}`}
              onClick={() => chooseSize(item.size)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="puz-actions">
          <button
            type="button"
            className="puz-btn"
            onClick={hint}
            disabled={winVisible}
            aria-label="提示一个格子"
          >
            <Icon name="spark" size={16} />
            提示
          </button>
          <button
            type="button"
            className="puz-btn"
            data-testid="nonogram-restart"
            onClick={restartSame}
            aria-label="重开本关"
          >
            <Icon name="refresh" size={16} />
            重开
          </button>
          <button
            type="button"
            className="puz-btn"
            onClick={() => loadSession(session.size, session.level, true)}
            aria-label="换一道新题"
          >
            <Icon name="shuffle" size={16} />
            换题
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
          <b className="puz-mono">
            {formatClock(winVisible ? finalDuration : elapsed)}
          </b>
        </span>
        <span className="puz-hud-item">
          <small>步数</small>
          <b>{session.moves}</b>
        </span>
        <span className="puz-hud-item">
          <small>已填</small>
          <b>
            {filledCount}
            <em>/{total}</em>
          </b>
        </span>
      </div>

      <div className="puz-record">
        <span>
          最佳用时 <b>{best === null ? "—" : formatClock(best)}</b>
          <em className="puz-record-sep">·</em>
          <span>第 {session.level} / {LEVEL_COUNT} 关 · 随机题</span>
        </span>
        <span>
          {stat && stat.plays > 0
            ? `已玩 ${stat.plays} 局`
            : "本地最佳会保存在这台设备"}
        </span>
      </div>

      <div className="puz-levelbar">
        <span className="puz-levelbar-label">关卡</span>
        <div className="puz-levels" role="group" aria-label="数织关卡">
          {Array.from({ length: LEVEL_COUNT }, (_, index) => {
            const level = index + 1;
            return (
              <button
                key={level}
                type="button"
                className={`puz-level-btn${level === session.level ? " puz-is-active" : ""}`}
                aria-pressed={level === session.level}
                onClick={() => chooseLevel(level)}
              >
                {level}
              </button>
            );
          })}
        </div>
        <span className="puz-levelbar-note">每关随机生成</span>
      </div>

      <div className="puz-nono-tools" role="group" aria-label="标记工具">
        <span className="puz-nono-tools-label">工具</span>
        <button
          type="button"
          className={`puz-tool-btn${tool === "fill" ? " puz-is-on" : ""}`}
          aria-pressed={tool === "fill"}
          onClick={() => setTool("fill")}
        >
          <i className="puz-tool-swatch puz-tool-swatch-fill" aria-hidden="true" />
          填格
        </button>
        <button
          type="button"
          className={`puz-tool-btn${tool === "cross" ? " puz-is-on" : ""}`}
          aria-pressed={tool === "cross"}
          onClick={() => setTool("cross")}
        >
          <i className="puz-tool-swatch puz-tool-swatch-cross" aria-hidden="true" />
          标 X
        </button>
        <span className="puz-nono-tools-note">
          点按切换 · 按住拖动连续标记 · 右键也可标 X
        </span>
      </div>

      <div className="puz-nono-shell">
        <div className={`puz-nono-frame puz-nono-size-${size}`} style={cluesStyle}>
          <div className="puz-nono-corner" aria-hidden="true" />
          <div className="puz-nono-clues" data-testid="nonogram-clues">
            <div className="puz-nono-col-clues" aria-hidden="true">
              {session.colClues.map((clue, col) => (
                <div
                  key={`col-${col}`}
                  className={`puz-nono-col-clue${
                    statuses.cols[col] === "done"
                      ? " puz-is-done"
                      : statuses.cols[col] === "over"
                        ? " puz-is-over"
                        : ""
                  }`}
                >
                  {clue.map((value, index) => (
                    <span key={`${col}-${index}`} className={value === 0 ? "puz-zero" : ""}>
                      {value}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <div className="puz-nono-row-clues" aria-hidden="true">
              {session.rowClues.map((clue, row) => (
                <div
                  key={`row-${row}`}
                  className={`puz-nono-row-clue${
                    statuses.rows[row] === "done"
                      ? " puz-is-done"
                      : statuses.rows[row] === "over"
                        ? " puz-is-over"
                        : ""
                  }`}
                >
                  {clue.map((value, index) => (
                    <span key={`${row}-${index}`} className={value === 0 ? "puz-zero" : ""}>
                      {value}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div
            ref={boardRef}
            className={`puz-nono-board puz-nono-size-${size}`}
            data-testid="nonogram-board"
            role="grid"
            aria-label={`数织棋盘，${meta.label}，第 ${session.level} 关`}
            aria-rowcount={size}
            aria-colcount={size}
            onPointerDown={onBoardPointerDown}
            onPointerMove={onBoardPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onContextMenu={onBoardContextMenu}
          >
            {session.marks.map((mark, index) => {
              const row = Math.floor(index / size);
              const col = index % size;
              return (
                <button
                  key={index}
                  type="button"
                  role="gridcell"
                  className={`puz-nono-cell${mark === 1 ? " puz-is-filled" : ""}${
                    mark === 2 ? " puz-is-crossed" : ""
                  }`}
                  data-puz-nono-index={index}
                  aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${
                    mark === 1 ? "已填" : mark === 2 ? "已标 X" : "空白"
                  }`}
                  aria-selected={false}
                  onClick={(event) => {
                    if (event.detail !== 0) return;
                    tapCell(index);
                  }}
                />
              );
            })}
          </div>
        </div>

        {winVisible ? (
          <div
            className="puz-overlay"
            data-testid="nonogram-win"
            role="dialog"
            aria-label="数织完成"
          >
            <div className="puz-overlay-card">
              <span className="puz-win-icon" aria-hidden="true">
                <Icon name="trophy" size={26} />
              </span>
              <b className="puz-overlay-title">数织完成</b>
              <p className="puz-overlay-sub">
                {meta.label} · 第 {session.level} 关 · 用时{" "}
                {formatClock(finalDuration)} · 提示 {session.hints} 次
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
                  onClick={() => loadSession(session.size, nextLevel)}
                >
                  {session.level < LEVEL_COUNT ? "下一关" : "再来一题"}
                </button>
                <button
                  type="button"
                  className="puz-btn"
                  onClick={restartSame}
                >
                  重玩本关
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <p className="puz-foot">
        <Icon name="help" size={14} />
        <span>
          顶部 / 左侧数字是每一行、每一列的连续实格长度。点按填格或标 X，
          按住拖动可连续标记；行、列提示全部吻合即完成。提示会翻开一个正确格，
          不影响完成判定，但会记入本次成绩备注。
        </span>
      </p>
    </div>
  );
}
