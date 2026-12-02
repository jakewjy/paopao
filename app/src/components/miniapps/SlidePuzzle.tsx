import { useCallback, useEffect, useRef, useState } from "react";
import {
  SLIDE_LEVELS,
  formatClock,
  type SlideLevel,
} from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { Icon } from "../Icon.tsx";

type Phase = "idle" | "playing" | "won";

function solvedTiles(size: number): number[] {
  return Array.from({ length: size * size }, (_, index) =>
    index === size * size - 1 ? 0 : index + 1,
  );
}

function isSolved(tiles: number[], size: number): boolean {
  return tiles.every((value, index) =>
    index === size * size - 1 ? value === 0 : value === index + 1,
  );
}

function neighborsOf(index: number, size: number): number[] {
  const row = Math.floor(index / size);
  const col = index % size;
  const result: number[] = [];
  if (row > 0) result.push(index - size);
  if (row < size - 1) result.push(index + size);
  if (col > 0) result.push(index - 1);
  if (col < size - 1) result.push(index + 1);
  return result;
}

/** 从已还原状态随机走合法的几步，保证每一局都可解。 */
function shuffleTiles(size: number): number[] {
  const tiles = solvedTiles(size);
  let blank = tiles.length - 1;
  let previous = -1;
  for (let step = 0; step < size * size * 18; step += 1) {
    const candidates = neighborsOf(blank, size).filter(
      (index) => index !== previous,
    );
    if (!candidates.length) continue;
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    [tiles[blank], tiles[target]] = [tiles[target], tiles[blank]];
    previous = blank;
    blank = target;
  }
  if (isSolved(tiles, size)) return shuffleTiles(size);
  return tiles;
}

function scoreOf(level: SlideLevel, moves: number, durationMs: number): number {
  const seconds = Math.floor(durationMs / 1000);
  return Math.max(0, level.size * level.size * 1000 - moves * 6 - seconds * 3);
}

export function SlidePuzzle({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const level = SLIDE_LEVELS.find((item) => item.id === variant) ?? SLIDE_LEVELS[0];
  const size = level.size;
  const [tiles, setTiles] = useState(() => shuffleTiles(size));
  const [phase, setPhase] = useState<Phase>("idle");
  const [moves, setMoves] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [seed, setSeed] = useState(0);

  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const tilesRef = useRef(tiles);
  const movesRef = useRef(moves);
  const elapsedRef = useRef(elapsed);

  tilesRef.current = tiles;
  movesRef.current = moves;
  elapsedRef.current = elapsed;

  const reset = useCallback(() => {
    setTiles(shuffleTiles(size));
    setPhase("idle");
    setMoves(0);
    setElapsed(0);
    setSeed((previous) => previous + 1);
    startedAtRef.current = null;
    reportedRef.current = false;
  }, [size]);

  useEffect(() => {
    reset();
  }, [level.id, reset]);

  useEffect(() => {
    if (phase !== "playing" || startedAtRef.current === null) return;
    const timer = window.setInterval(() => {
      setElapsed(Date.now() - (startedAtRef.current ?? Date.now()));
    }, 300);
    return () => window.clearInterval(timer);
  }, [phase]);

  const finish = useCallback(
    (finalMoves: number) => {
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : elapsedRef.current;
      const score = scoreOf(level, finalMoves, duration);
      setPhase("won");
      setElapsed(duration);
      if (!reportedRef.current) {
        reportedRef.current = true;
        onResult({
          gameId: game.id,
          variant: level.id,
          mode: "solo",
          result: "complete",
          score,
          durationMs: duration,
          detail: `${finalMoves} 步`,
        });
        onNotice(
          `拼好了：${formatClock(duration)} · ${finalMoves} 步 · ${score} 分`,
        );
      }
    },
    [game.id, level, onNotice, onResult],
  );

  const moveTile = useCallback(
    (index: number) => {
      if (phase === "won") return;
      const current = tilesRef.current;
      const blank = current.indexOf(0);
      if (!neighborsOf(index, size).includes(blank)) return;
      if (!current[index]) return;
      const next = current.slice();
      [next[blank], next[index]] = [next[index], next[blank]];
      const nextMoves = movesRef.current + 1;
      if (phase === "idle") {
        startedAtRef.current = Date.now();
        setPhase("playing");
      }
      setTiles(next);
      setMoves(nextMoves);
      if (isSolved(next, size)) finish(nextMoves);
    },
    [finish, phase, size],
  );

  // 方向键：把空白格旁边的方块挪进空白格。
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
      const blank = tilesRef.current.indexOf(0);
      const row = Math.floor(blank / size);
      const col = blank % size;
      let index = -1;
      if (event.key === "ArrowUp" && row < size - 1) index = blank + size;
      if (event.key === "ArrowDown" && row > 0) index = blank - size;
      if (event.key === "ArrowLeft" && col < size - 1) index = blank + 1;
      if (event.key === "ArrowRight" && col > 0) index = blank - 1;
      if (index < 0) return;
      event.preventDefault();
      moveTile(index);
    };
    window.addEventListener("keydown", onKey, { passive: false });
    return () => window.removeEventListener("keydown", onKey);
  }, [moveTile, size]);

  const variantStat = stat?.variants.find((item) => item.variant === level.id);
  const best = variantStat?.bestScore ?? 0;
  const currentScore = scoreOf(level, moves, elapsed);

  return (
    <div className="slide-game" data-testid="slide-puzzle">
      <div className="mini-game-toolbar">
        <div className="segmented mini-segmented" role="tablist" aria-label="华容道难度">
          {SLIDE_LEVELS.map((item) => (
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
        <button className="ghost-btn small" onClick={reset}>
          <Icon name="shuffle" size={14} />
          重新打乱
        </button>
      </div>

      <div className="slide-hud">
        <span>
          <small>步数</small>
          <b>{moves}</b>
        </span>
        <span>
          <small>用时</small>
          <b>{formatClock(elapsed)}</b>
        </span>
        <span>
          <small>当前分</small>
          <b>{currentScore}</b>
        </span>
        <span>
          <small>最高分</small>
          <b>{Math.max(best, currentScore)}</b>
        </span>
      </div>

      <div
        className="slide-board"
        data-testid="slide-board"
        style={{ ["--slide-size" as string]: size }}
        aria-label={`${size} × ${size} 数字华容道`}
      >
        {Array.from({ length: size * size - 1 }, (_, offset) => offset + 1).map(
          (value) => {
            const index = tiles.indexOf(value);
            const row = Math.floor(index / size);
            const col = index % size;
            return (
              <button
                key={`${seed}-${value}`}
                className="slide-tile"
                style={{
                  width: `${100 / size}%`,
                  height: `${100 / size}%`,
                  transform: `translate(${col * 100}%, ${row * 100}%)`,
                }}
                onClick={() => moveTile(index)}
                aria-label={`数字 ${value}`}
                disabled={phase === "won"}
              >
                <span className="slide-tile-inner">{value}</span>
              </button>
            );
          },
        )}
        {phase === "won" ? (
          <div className="slide-overlay">
            <span>🎯 拼好了</span>
            <small>
              {formatClock(elapsed)} · {moves} 步 · {currentScore} 分
            </small>
            <button className="primary-btn small" onClick={reset}>
              再来一局
            </button>
          </div>
        ) : null}
      </div>

      <p className="slide-foot">
        <Icon name="help" size={13} />
        {phase === "won"
          ? "所有数字都归位了，漂亮！"
          : "点空白格旁边的数字，或用方向键移动；目标是从 1 按顺序排好。"}
      </p>
    </div>
  );
}
