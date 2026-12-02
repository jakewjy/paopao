import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MiniGameProps } from "./types.ts";
import { Icon } from "../Icon.tsx";

type Direction = "left" | "right" | "up" | "down";

type Run = {
  board: number[];
  score: number;
  moves: number;
  won: boolean;
  over: boolean;
  previous: { board: number[]; score: number; moves: number; won: boolean } | null;
  pop: number[];
};

const SIZE = 4;

function emptyBoard(): number[] {
  return new Array<number>(SIZE * SIZE).fill(0);
}

function addRandomTile(board: number[]): { board: number[]; index: number | null } {
  const empty = board
    .map((value, index) => (value === 0 ? index : -1))
    .filter((index) => index >= 0);
  if (!empty.length) return { board, index: null };
  const index = empty[Math.floor(Math.random() * empty.length)];
  const next = board.slice();
  next[index] = Math.random() < 0.9 ? 2 : 4;
  return { board: next, index };
}

function startBoard(): number[] {
  let board = emptyBoard();
  board = addRandomTile(board).board;
  board = addRandomTile(board).board;
  return board;
}

function lineIndices(direction: Direction): number[][] {
  const lines: number[][] = [];
  for (let index = 0; index < SIZE; index += 1) {
    const line: number[] = [];
    for (let offset = 0; offset < SIZE; offset += 1) {
      if (direction === "left") line.push(index * SIZE + offset);
      else if (direction === "right") line.push(index * SIZE + (SIZE - 1 - offset));
      else if (direction === "up") line.push(offset * SIZE + index);
      else line.push((SIZE - 1 - offset) * SIZE + index);
    }
    lines.push(line);
  }
  return lines;
}

function moveBoard(
  board: number[],
  direction: Direction,
): { board: number[]; gained: number; changed: boolean; pop: number[] } {
  const next = board.slice();
  let gained = 0;
  let changed = false;
  const pop: number[] = [];

  for (const indices of lineIndices(direction)) {
    const values = indices.map((index) => board[index]).filter((value) => value > 0);
    const output: number[] = [];
    for (let index = 0; index < values.length; index += 1) {
      if (
        index + 1 < values.length &&
        values[index] === values[index + 1]
      ) {
        const merged = values[index] * 2;
        output.push(merged);
        gained += merged;
        pop.push(indices[output.length - 1]);
        index += 1;
      } else {
        output.push(values[index]);
      }
    }
    while (output.length < SIZE) output.push(0);
    for (let offset = 0; offset < SIZE; offset += 1) {
      if (next[indices[offset]] !== output[offset]) changed = true;
      next[indices[offset]] = output[offset];
    }
  }
  return { board: next, gained, changed, pop };
}

function canMove(board: number[]): boolean {
  if (board.some((value) => value === 0)) return true;
  for (let row = 0; row < SIZE; row += 1) {
    for (let col = 0; col < SIZE; col += 1) {
      const value = board[row * SIZE + col];
      if (col + 1 < SIZE && board[row * SIZE + col + 1] === value) return true;
      if (row + 1 < SIZE && board[(row + 1) * SIZE + col] === value) return true;
    }
  }
  return false;
}

function tileClass(value: number): string {
  if (value === 0) return "empty";
  const capped = Math.min(value, 4096);
  return `v${capped}`;
}

const BEST_KEY = "paopao-2048-best";

function readLocalBest(): number {
  try {
    return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}

export function Game2048({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [run, setRun] = useState<Run>(() => ({
    board: startBoard(),
    score: 0,
    moves: 0,
    won: false,
    over: false,
    previous: null,
    pop: [],
  }));
  const [localBest, setLocalBest] = useState(readLocalBest);
  const reportedRef = useRef(false);
  const runRef = useRef(run);
  const popTimerRef = useRef<number | null>(null);
  const pointerRef = useRef<{ x: number; y: number; id: number } | null>(null);

  runRef.current = run;
  const best = Math.max(
    localBest,
    stat?.variants.find((item) => item.variant === "classic")?.bestScore ?? 0,
  );

  const rememberBest = useCallback((score: number) => {
    setLocalBest((previous) => {
      if (score <= previous) return previous;
      try {
        localStorage.setItem(BEST_KEY, String(score));
      } catch {
        // 隐私模式写不进去也不影响本局。
      }
      return score;
    });
  }, []);

  const submit = useCallback(
    (finalScore: number, moves: number) => {
      if (reportedRef.current || finalScore <= 0 || moves <= 0) return;
      reportedRef.current = true;
      onResult({
        gameId: game.id,
        variant: "classic",
        mode: "solo",
        result: "complete",
        score: finalScore,
        durationMs: 0,
        detail: `${moves} 步`,
      });
      onNotice(`本局 ${finalScore} 分，已记入战绩`);
    },
    [game.id, onNotice, onResult],
  );

  const newGame = useCallback(
    (recordPrevious = true) => {
      const current = runRef.current;
      if (recordPrevious) submit(current.score, current.moves);
      reportedRef.current = false;
      setRun({
        board: startBoard(),
        score: 0,
        moves: 0,
        won: false,
        over: false,
        previous: null,
        pop: [],
      });
    },
    [submit],
  );

  const popTiles = useCallback((indices: number[]) => {
    setRun((previous) => ({ ...previous, pop: indices }));
    if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
    popTimerRef.current = window.setTimeout(() => {
      popTimerRef.current = null;
      setRun((previous) => ({ ...previous, pop: [] }));
    }, 260);
  }, []);

  const move = useCallback(
    (direction: Direction) => {
      const current = runRef.current;
      if (current.over) return;
      const result = moveBoard(current.board, direction);
      if (!result.changed) return;
      const added = addRandomTile(result.board);
      const nextBoard = added.board;
      const nextScore = current.score + result.gained;
      const over = !canMove(nextBoard);
      const won = current.won || nextBoard.some((value) => value >= 2048);
      rememberBest(nextScore);
      setRun({
        board: nextBoard,
        score: nextScore,
        moves: current.moves + 1,
        won,
        over,
        previous: {
          board: current.board,
          score: current.score,
          moves: current.moves,
          won: current.won,
        },
        pop: [
          ...result.pop,
          ...(added.index === null ? [] : [added.index]),
        ],
      });
      if (result.pop.length) popTiles([...result.pop]);
      if (over) submit(nextScore, current.moves + 1);
    },
    [popTiles, rememberBest, submit],
  );

  const undo = () => {
    const current = runRef.current;
    if (!current.previous || current.over) return;
    setRun({
      board: current.previous.board,
      score: current.previous.score,
      moves: current.previous.moves,
      won: current.previous.won,
      over: false,
      previous: null,
      pop: [],
    });
  };

  // 键盘方向键；在输入框里打字时不要抢按键。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const map: Record<string, Direction> = {
        ArrowLeft: "left",
        ArrowRight: "right",
        ArrowUp: "up",
        ArrowDown: "down",
        a: "left",
        d: "right",
        w: "up",
        s: "down",
      };
      const direction = map[event.key] ?? map[event.key.toLowerCase()];
      if (!direction) return;
      event.preventDefault();
      move(direction);
    };
    window.addEventListener("keydown", onKey, { passive: false });
    return () => window.removeEventListener("keydown", onKey);
  }, [move]);

  useEffect(() => {
    return () => {
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
    };
  }, []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") return;
    pointerRef.current = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
    };
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerRef.current;
    if (!start || start.id !== event.pointerId) return;
    pointerRef.current = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 26) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      move(dx > 0 ? "right" : "left");
    } else {
      move(dy > 0 ? "down" : "up");
    }
  };

  const tileStyle = useMemo(() => {
    const palette: Record<number, { background: string; color: string }> = {
      2: { background: "#eee4da", color: "#5c534d" },
      4: { background: "#ede0c8", color: "#5c534d" },
      8: { background: "#f2b179", color: "#fff" },
      16: { background: "#f59563", color: "#fff" },
      32: { background: "#f67c5f", color: "#fff" },
      64: { background: "#f65e3b", color: "#fff" },
      128: { background: "#edcf72", color: "#fff" },
      256: { background: "#edcc61", color: "#fff" },
      512: { background: "#edc850", color: "#fff" },
      1024: { background: "#edc53f", color: "#fff" },
      2048: { background: "#edc22e", color: "#fff" },
      4096: { background: "#3c3a32", color: "#fff" },
    };
    return palette;
  }, []);

  return (
    <div className="g2048-game" data-testid="game-2048">
      <div className="g2048-head">
        <div className="g2048-scores">
          <span className="g2048-score">
            <small>当前分数</small>
            <b>{run.score}</b>
          </span>
          <span className="g2048-score best">
            <small>最高分</small>
            <b>{Math.max(best, run.score)}</b>
          </span>
        </div>
        <div className="g2048-actions">
          <button
            className="ghost-btn small"
            onClick={undo}
            disabled={!run.previous || run.over}
          >
            <Icon name="undo" size={14} />
            撤销
          </button>
          <button className="ghost-btn small" onClick={() => newGame()}>
            <Icon name="refresh" size={14} />
            新开局
          </button>
        </div>
      </div>

      <div className="g2048-stage">
        <div
          className="g2048-board"
          data-testid="game-2048-board"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            pointerRef.current = null;
          }}
          role="application"
          aria-label="2048 棋盘，用方向键或滑动移动方块"
        >
          <div className="g2048-grid" aria-hidden="true">
            {Array.from({ length: SIZE * SIZE }).map((_, index) => (
              <span key={index} className="g2048-cell" />
            ))}
          </div>
          {run.board.map((value, index) => {
            if (!value) return null;
            const style = tileStyle[Math.min(value, 4096)] ?? tileStyle[4096];
            return (
              <span
                key={`tile-${index}`}
                className={`g2048-tile ${tileClass(value)}${
                  run.pop.includes(index) ? " pop" : ""
                }`}
                style={{
                  gridColumn: (index % SIZE) + 1,
                  gridRow: Math.floor(index / SIZE) + 1,
                  background: style.background,
                  color: style.color,
                }}
              >
                {value}
              </span>
            );
          })}

          {run.won && !run.over ? (
            <div className="g2048-overlay soft">
              <span>🎉 2048 达成</span>
              <small>还能继续合下去，冲击更高分</small>
              <div className="g2048-overlay-actions">
                <button
                  className="primary-btn small"
                  onClick={() => setRun((prev) => ({ ...prev, won: false }))}
                >
                  继续挑战
                </button>
                <button className="ghost-btn small" onClick={() => newGame()}>
                  重新开始
                </button>
              </div>
            </div>
          ) : null}

          {run.over ? (
            <div className="g2048-overlay">
              <span>没有可以移动的方块了</span>
              <small>
                本局 {run.score} 分 · {run.moves} 步
              </small>
              <div className="g2048-overlay-actions">
                <button className="primary-btn small" onClick={() => newGame(false)}>
                  再来一局
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="g2048-foot">
        <span>
          <Icon name="help" size={13} />
          方向键 / WASD，手机直接滑动
        </span>
        <span className="g2048-moves">{run.moves} 步</span>
      </div>
    </div>
  );
}
