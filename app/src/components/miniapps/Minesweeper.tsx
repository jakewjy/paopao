import { useCallback, useEffect, useRef, useState } from "react";
import {
  MINESWEEPER_LEVELS,
  formatClock,
  type MinesweeperLevel,
} from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { Icon } from "../Icon.tsx";

type Cell = {
  mine: boolean;
  revealed: boolean;
  flagged: boolean;
  adjacent: number;
  exploded: boolean;
};

type Phase = "idle" | "playing" | "won" | "lost";

const LEVELS = MINESWEEPER_LEVELS;

function createEmptyBoard(level: MinesweeperLevel): Cell[] {
  return Array.from({ length: level.rows * level.cols }, () => ({
    mine: false,
    revealed: false,
    flagged: false,
    adjacent: 0,
    exploded: false,
  }));
}

function neighborsOf(level: MinesweeperLevel, index: number): number[] {
  const row = Math.floor(index / level.cols);
  const col = index % level.cols;
  const result: number[] = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= level.rows || c < 0 || c >= level.cols) continue;
      result.push(r * level.cols + c);
    }
  }
  return result;
}

/** 第一次点击永远安全：雷区避开点击格和周围八格。 */
function seedBoard(level: MinesweeperLevel, safeIndex: number): Cell[] {
  const board = createEmptyBoard(level);
  const safe = new Set([safeIndex, ...neighborsOf(level, safeIndex)]);
  const candidates: number[] = [];
  for (let index = 0; index < board.length; index += 1) {
    if (!safe.has(index)) candidates.push(index);
  }
  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [candidates[index], candidates[target]] = [candidates[target], candidates[index]];
  }
  for (const index of candidates.slice(0, level.mines)) {
    board[index].mine = true;
  }
  for (let index = 0; index < board.length; index += 1) {
    if (board[index].mine) continue;
    board[index].adjacent = neighborsOf(level, index).filter(
      (neighbor) => board[neighbor].mine,
    ).length;
  }
  return board;
}

function cloneBoard(board: Cell[]): Cell[] {
  return board.map((cell) => ({ ...cell }));
}

function countFlagged(board: Cell[]): number {
  return board.reduce((total, cell) => total + (cell.flagged ? 1 : 0), 0);
}

function countRemaining(board: Cell[]): number {
  return board.reduce(
    (total, cell) => total + (!cell.revealed && !cell.flagged ? 1 : 0),
    0,
  );
}

export function Minesweeper({
  game,
  variant,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const level = LEVELS.find((item) => item.id === variant) ?? LEVELS[0];
  const [board, setBoard] = useState<Cell[]>(() => createEmptyBoard(level));
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [flagMode, setFlagMode] = useState(false);
  const [seed, setSeed] = useState(0);

  const startedAtRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const reportedRef = useRef(false);
  const longPressRef = useRef<{ index: number; at: number } | null>(null);
  const longPressTimer = useRef<number | null>(null);

  elapsedRef.current = elapsed;

  // 换难度：清空重来。
  useEffect(() => {
    setBoard(createEmptyBoard(level));
    setPhase("idle");
    setElapsed(0);
    startedAtRef.current = null;
    reportedRef.current = false;
  }, [level.id, seed]);

  // 计时器：第一次点开才开始，结束后停。
  useEffect(() => {
    if (phase !== "playing" || startedAtRef.current === null) return;
    const timer = window.setInterval(() => {
      setElapsed(Date.now() - (startedAtRef.current ?? Date.now()));
    }, 200);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    return () => {
      if (longPressTimer.current !== null) {
        window.clearTimeout(longPressTimer.current);
      }
    };
  }, []);

  const finish = useCallback(
    (won: boolean, nextBoard: Cell[]) => {
      const finalBoard = cloneBoard(nextBoard);
      if (won) {
        for (const cell of finalBoard) {
          if (cell.mine) cell.flagged = true;
        }
      } else {
        for (const cell of finalBoard) {
          if (cell.mine) cell.revealed = true;
        }
      }
      setBoard(finalBoard);
      setPhase(won ? "won" : "lost");
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : elapsedRef.current;
      setElapsed(duration);
      if (!reportedRef.current) {
        reportedRef.current = true;
        onResult({
          gameId: game.id,
          variant: level.id,
          mode: "solo",
          result: won ? "complete" : "loss",
          durationMs: duration,
          score: 0,
        });
        onNotice(
          won
            ? `扫雷完成，用时 ${formatClock(duration)}`
            : "踩到雷了，再来一局？",
        );
      }
    },
    [game.id, level.id, onNotice, onResult],
  );

  const reveal = useCallback(
    (source: Cell[], startIndex: number): { board: Cell[]; lost: boolean } => {
      const next = cloneBoard(source);
      if (next[startIndex].mine) {
        next[startIndex].exploded = true;
        return { board: next, lost: true };
      }
      const queue = [startIndex];
      const seen = new Set<number>();
      while (queue.length) {
        const index = queue.shift()!;
        if (seen.has(index)) continue;
        seen.add(index);
        const cell = next[index];
        if (!cell || cell.flagged || cell.revealed) continue;
        cell.revealed = true;
        if (cell.adjacent === 0) {
          for (const neighbor of neighborsOf(level, index)) {
            if (!next[neighbor].revealed) queue.push(neighbor);
          }
        }
      }
      return { board: next, lost: false };
    },
    [level],
  );

  const checkWin = useCallback(
    (next: Cell[]): boolean =>
      next.every((cell) => cell.mine || cell.revealed),
    [],
  );

  const handleClick = (index: number) => {
    if (phase === "won" || phase === "lost") return;
    const lastLongPress = longPressRef.current;
    if (
      lastLongPress &&
      lastLongPress.index === index &&
      Date.now() - lastLongPress.at < 700
    ) {
      longPressRef.current = null;
      return;
    }
    if (phase === "idle") {
      startedAtRef.current = Date.now();
      setPhase("playing");
    }
    const current = board;
    const cell = current[index];
    if (!cell) return;

    if (flagMode && !cell.revealed) {
      toggleFlag(index);
      return;
    }
    if (cell.revealed) {
      // 已翻开的数字格：周围旗子数量吻合时，一次性翻开周围。
      if (cell.adjacent > 0) {
        const around = neighborsOf(level, index);
        const flags = around.filter((neighbor) => current[neighbor].flagged).length;
        if (flags === cell.adjacent) {
          let next = cloneBoard(current);
          let lost = false;
          for (const neighbor of around) {
            if (next[neighbor].flagged || next[neighbor].revealed) continue;
            const result = reveal(next, neighbor);
            next = result.board;
            if (result.lost) {
              lost = true;
              break;
            }
          }
          if (lost) {
            finish(false, next);
            return;
          }
          setBoard(next);
          if (checkWin(next)) finish(true, next);
        }
      }
      return;
    }
    if (cell.flagged) return;

    let source: Cell[];
    if (!current.some((item) => item.revealed)) {
      source = seedBoard(level, index);
      // 第一次翻开前可能已经插了几面旗，保留它们。
      for (let position = 0; position < current.length; position += 1) {
        if (current[position].flagged) source[position].flagged = true;
      }
    } else {
      source = current;
    }
    const result = reveal(source, index);
    if (result.lost) {
      finish(false, result.board);
      return;
    }
    setBoard(result.board);
    if (checkWin(result.board)) finish(true, result.board);
  };

  const toggleFlag = (index: number) => {
    if (phase === "won" || phase === "lost") return;
    if (phase === "idle") {
      startedAtRef.current = Date.now();
      setPhase("playing");
    }
    setBoard((previous) => {
      const next = cloneBoard(previous);
      const cell = next[index];
      if (!cell || cell.revealed) return previous;
      cell.flagged = !cell.flagged;
      return next;
    });
  };

  const beginLongPress = (index: number, pointerType: string) => {
    if (pointerType === "mouse" || phase === "won" || phase === "lost") return;
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
    }
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null;
      longPressRef.current = { index, at: Date.now() };
      if (!board[index]?.revealed) toggleFlag(index);
    }, 480);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const restart = () => {
    setBoard(createEmptyBoard(level));
    setPhase("idle");
    setElapsed(0);
    setSeed((previous) => previous + 1);
    startedAtRef.current = null;
    reportedRef.current = false;
    longPressRef.current = null;
  };

  const remaining = Math.max(0, level.mines - countFlagged(board));
  const progress =
    phase === "idle"
      ? "点开第一格开始，第一下永远不会踩雷"
      : phase === "won"
        ? "全部安全格已清空，通关！"
        : phase === "lost"
          ? "踩到雷了，点「重新开局」再试一次"
          : flagMode
            ? "插旗模式：点格子插旗，再点一次取消"
            : "右键插旗，点数字格可快速翻开周围";
  const testId = seed;

  return (
    <div className="mine-game" data-testid="minesweeper">
      <div className="mini-game-toolbar">
        <div className="segmented mini-segmented" role="tablist" aria-label="扫雷难度">
          {LEVELS.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={item.id === level.id}
              className={`segmented-item${item.id === level.id ? " active" : ""}`}
              onClick={() => {
                if (item.id === level.id) return;
                onVariantChange(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="mine-toolbar-right">
          <button
            className={`mini-toggle-btn${flagMode ? " active" : ""}`}
            onClick={() => setFlagMode((value) => !value)}
            aria-pressed={flagMode}
            title="插旗模式：手机上点格子插旗"
          >
            <Icon name="flag" size={15} />
            插旗模式
          </button>
          <button className="ghost-btn small" onClick={restart}>
            <Icon name="refresh" size={14} />
            重新开局
          </button>
        </div>
      </div>

      <div className="mine-hud">
        <span className="mine-hud-item mines">
          <Icon name="bomb" size={15} />
          <b>{remaining}</b>
          <small>剩余雷数</small>
        </span>
        <span className={`mine-hud-item${phase === "lost" ? " danger" : ""}`}>
          <Icon name="clock" size={15} />
          <b>{formatClock(elapsed)}</b>
          <small>用时</small>
        </span>
        <span className="mine-hud-item progress">
          <span>{progress}</span>
        </span>
        <button
          className="mine-face-btn"
          onClick={restart}
          aria-label="重新开局"
          title="重新开局"
        >
          {phase === "won" ? "😎" : phase === "lost" ? "😵" : "🙂"}
        </button>
      </div>

      <div
        className={`mine-board phase-${phase}`}
        data-testid="minesweeper-board"
        style={{
          gridTemplateColumns: `repeat(${level.cols}, minmax(0, 1fr))`,
          ["--mine-cols" as string]: level.cols,
        }}
        role="grid"
        aria-label={`扫雷棋盘，${level.note}`}
        onContextMenu={(event) => event.preventDefault()}
      >
        {board.map((cell, index) => {
          const row = Math.floor(index / level.cols) + 1;
          const col = (index % level.cols) + 1;
          const flag = cell.flagged;
          const content = cell.revealed
            ? cell.mine
              ? "💣"
              : cell.adjacent > 0
                ? String(cell.adjacent)
                : ""
            : flag
              ? "⚑"
              : "";
          return (
            <button
              key={`${testId}-${index}`}
              className={[
                "mine-cell",
                cell.revealed ? "revealed" : "hidden",
                cell.flagged ? "flagged" : "",
                cell.exploded ? "exploded" : "",
                cell.revealed && cell.mine ? "mine" : "",
                cell.revealed && !cell.mine && cell.adjacent > 0
                  ? `n${cell.adjacent}`
                  : "",
                !cell.revealed && phase !== "won" && phase !== "lost" ? "clickable" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => handleClick(index)}
              onContextMenu={(event) => {
                event.preventDefault();
                toggleFlag(index);
              }}
              onPointerDown={(event) =>
                beginLongPress(index, event.pointerType)
              }
              onPointerUp={cancelLongPress}
              onPointerLeave={cancelLongPress}
              onPointerCancel={cancelLongPress}
              aria-label={
                cell.revealed
                  ? cell.mine
                    ? `第 ${row} 行第 ${col} 列，地雷`
                    : cell.adjacent > 0
                      ? `第 ${row} 行第 ${col} 列，周围 ${cell.adjacent} 颗雷`
                      : `第 ${row} 行第 ${col} 列，安全`
                  : flag
                    ? `第 ${row} 行第 ${col} 列，已插旗`
                    : `第 ${row} 行第 ${col} 列，未翻开`
              }
              disabled={phase === "won" || phase === "lost"}
            >
              {content}
            </button>
          );
        })}
      </div>

      <p className="mine-foot">
        <Icon name="help" size={13} />
        {flagMode
          ? "插旗模式下点格子插旗；关闭后点格子翻开。"
          : "右键（手机长按）插旗；点已翻开的数字，周围旗子数量正确时会自动翻开周围。"}
      </p>

      {phase === "won" || phase === "lost" ? (
        <div className="mine-result" role="status">
          <span className={`mine-result-icon ${phase}`}>
            {phase === "won" ? "🏆" : "💥"}
          </span>
          <div>
            <b>{phase === "won" ? "雷区清空！" : "踩雷了"}</b>
            <small>
              {phase === "won"
                ? `用时 ${formatClock(elapsed)}，${level.label}难度完成`
                : "别灰心，换个思路从另一块地开始。"}
            </small>
          </div>
          <button className="ghost-btn small" onClick={restart}>
            再来一局
          </button>
        </div>
      ) : null}
    </div>
  );
}
