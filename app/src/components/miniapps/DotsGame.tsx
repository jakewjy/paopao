import { useCallback, useEffect, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { Icon } from "../Icon.tsx";
import "./boardduo.css";

type Mode = "ai" | "local";
type Side = 1 | 2;
type AiLevel = "easy" | "normal" | "hard";
type LineKind = "h" | "v";
type DotsOwner = 0 | 1 | 2;

type DotsState = {
  h: boolean[];
  v: boolean[];
  owner: DotsOwner[];
  turn: Side;
  scores: [number, number];
  moves: number;
  last: { kind: LineKind; index: number } | null;
  lastGain: number;
  over: boolean;
  winner: Side | null;
};

type DotsMove = {
  kind: LineKind;
  index: number;
  completes: number;
};

const DOTS = 6;
const BOXES = DOTS - 1;
const H_COUNT = DOTS * BOXES;
const V_COUNT = BOXES * DOTS;
const BOX_COUNT = BOXES * BOXES;
const HUMAN_SIDE: Side = 1;
const AI_DELAY = 440;
const BEST_KEY = "paopao-dots-best-wins";

const AI_LEVELS: Array<{ id: AiLevel; label: string }> = [
  { id: "easy", label: "简单" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "高手" },
];

const SIDE_LABEL: Record<Side, string> = { 1: "黑方", 2: "白方" };

function otherSide(side: Side): Side {
  return side === 1 ? 2 : 1;
}

function hAt(row: number, col: number): number {
  return row * BOXES + col;
}

function vAt(row: number, col: number): number {
  return row * DOTS + col;
}

function createDotsState(): DotsState {
  return {
    h: new Array<boolean>(H_COUNT).fill(false),
    v: new Array<boolean>(V_COUNT).fill(false),
    owner: new Array<DotsOwner>(BOX_COUNT).fill(0),
    turn: 1,
    scores: [0, 0],
    moves: 0,
    last: null,
    lastGain: 0,
    over: false,
    winner: null,
  };
}

/** 假设这一笔已经画上时，格子 (row, col) 是否四面闭合。 */
function boxClosedWithLine(
  h: boolean[],
  v: boolean[],
  row: number,
  col: number,
  kind: LineKind,
  index: number,
): boolean {
  const top = h[hAt(row, col)] || (kind === "h" && index === hAt(row, col));
  const bottom =
    h[hAt(row + 1, col)] || (kind === "h" && index === hAt(row + 1, col));
  const left = v[vAt(row, col)] || (kind === "v" && index === vAt(row, col));
  const right =
    v[vAt(row, col + 1)] || (kind === "v" && index === vAt(row, col + 1));
  return top && bottom && left && right;
}

function boxSidesFilled(
  h: boolean[],
  v: boolean[],
  row: number,
  col: number,
): number {
  let count = 0;
  if (h[hAt(row, col)]) count += 1;
  if (h[hAt(row + 1, col)]) count += 1;
  if (v[vAt(row, col)]) count += 1;
  if (v[vAt(row, col + 1)]) count += 1;
  return count;
}

/** 这一笔最多能同时关上几个格子（0 / 1 / 2）。 */
function completedBoxesForLine(
  state: DotsState,
  kind: LineKind,
  index: number,
): number {
  if (kind === "h") {
    const row = Math.floor(index / BOXES);
    const col = index % BOXES;
    let count = 0;
    if (
      row > 0 &&
      state.owner[(row - 1) * BOXES + col] === 0 &&
      boxClosedWithLine(state.h, state.v, row - 1, col, kind, index)
    ) {
      count += 1;
    }
    if (
      row < BOXES &&
      state.owner[row * BOXES + col] === 0 &&
      boxClosedWithLine(state.h, state.v, row, col, kind, index)
    ) {
      count += 1;
    }
    return count;
  }
  const row = Math.floor(index / DOTS);
  const col = index % DOTS;
  let count = 0;
  if (
    col > 0 &&
    state.owner[row * BOXES + col - 1] === 0 &&
    boxClosedWithLine(state.h, state.v, row, col - 1, kind, index)
  ) {
    count += 1;
  }
  if (
    col < BOXES &&
    state.owner[row * BOXES + col] === 0 &&
    boxClosedWithLine(state.h, state.v, row, col, kind, index)
  ) {
    count += 1;
  }
  return count;
}

function applyDotsLine(
  state: DotsState,
  kind: LineKind,
  index: number,
): DotsState | null {
  if (state.over) return null;
  if (kind === "h") {
    if (index < 0 || index >= H_COUNT || state.h[index]) return null;
  } else if (index < 0 || index >= V_COUNT || state.v[index]) {
    return null;
  }

  const h = state.h.slice();
  const v = state.v.slice();
  if (kind === "h") h[index] = true;
  else v[index] = true;

  const owner = state.owner.slice();
  const completed: number[] = [];
  const finishBox = (row: number, col: number) => {
    const box = row * BOXES + col;
    if (owner[box] !== 0) return;
    if (!boxClosedWithLine(h, v, row, col, kind, index)) return;
    owner[box] = state.turn;
    completed.push(box);
  };

  if (kind === "h") {
    const row = Math.floor(index / BOXES);
    const col = index % BOXES;
    if (row > 0) finishBox(row - 1, col);
    if (row < BOXES) finishBox(row, col);
  } else {
    const row = Math.floor(index / DOTS);
    const col = index % DOTS;
    if (col > 0) finishBox(row, col - 1);
    if (col < BOXES) finishBox(row, col);
  }

  const scores: [number, number] = [state.scores[0], state.scores[1]];
  scores[state.turn - 1] += completed.length;
  const claimed = scores[0] + scores[1];
  const over = claimed >= BOX_COUNT;
  const winner: Side | null = over
    ? scores[0] === scores[1]
      ? null
      : scores[0] > scores[1]
        ? 1
        : 2
    : null;

  return {
    ...state,
    h,
    v,
    owner,
    scores,
    turn: completed.length > 0 ? state.turn : otherSide(state.turn),
    moves: state.moves + 1,
    last: { kind, index },
    lastGain: completed.length,
    over,
    winner,
  };
}

function allDotsMoves(state: DotsState): DotsMove[] {
  const moves: DotsMove[] = [];
  for (let index = 0; index < H_COUNT; index += 1) {
    if (state.h[index]) continue;
    moves.push({
      kind: "h",
      index,
      completes: completedBoxesForLine(state, "h", index),
    });
  }
  for (let index = 0; index < V_COUNT; index += 1) {
    if (state.v[index]) continue;
    moves.push({
      kind: "v",
      index,
      completes: completedBoxesForLine(state, "v", index),
    });
  }
  return moves;
}

/** 这一笔画下去后，相邻格子是否会出现「三面有边」的破绽。 */
function createsThirdSide(state: DotsState, move: DotsMove): boolean {
  if (move.kind === "h") {
    const row = Math.floor(move.index / BOXES);
    const col = move.index % BOXES;
    if (row > 0 && state.owner[(row - 1) * BOXES + col] === 0) {
      if (
        boxSidesWithLine(state.h, state.v, row - 1, col, move.kind, move.index) ===
        3
      ) {
        return true;
      }
    }
    if (row < BOXES && state.owner[row * BOXES + col] === 0) {
      if (
        boxSidesWithLine(state.h, state.v, row, col, move.kind, move.index) === 3
      ) {
        return true;
      }
    }
    return false;
  }
  const row = Math.floor(move.index / DOTS);
  const col = move.index % DOTS;
  if (col > 0 && state.owner[row * BOXES + col - 1] === 0) {
    if (
      boxSidesWithLine(state.h, state.v, row, col - 1, move.kind, move.index) ===
      3
    ) {
      return true;
    }
  }
  if (col < BOXES && state.owner[row * BOXES + col] === 0) {
    if (
      boxSidesWithLine(state.h, state.v, row, col, move.kind, move.index) === 3
    ) {
      return true;
    }
  }
  return false;
}

function boxSidesWithLine(
  h: boolean[],
  v: boolean[],
  row: number,
  col: number,
  kind: LineKind,
  index: number,
): number {
  let count = 0;
  if (h[hAt(row, col)] || (kind === "h" && index === hAt(row, col))) count += 1;
  if (h[hAt(row + 1, col)] || (kind === "h" && index === hAt(row + 1, col))) {
    count += 1;
  }
  if (v[vAt(row, col)] || (kind === "v" && index === vAt(row, col))) count += 1;
  if (v[vAt(row, col + 1)] || (kind === "v" && index === vAt(row, col + 1))) {
    count += 1;
  }
  return count;
}

function futureTension(state: DotsState): number {
  let tension = 0;
  for (let row = 0; row < BOXES; row += 1) {
    for (let col = 0; col < BOXES; col += 1) {
      if (state.owner[row * BOXES + col] !== 0) continue;
      if (boxSidesFilled(state.h, state.v, row, col) === 2) tension += 1;
    }
  }
  return tension;
}

/** 对手接着把能关的格子全部关掉，一共能拿多少格。 */
function countGiftBoxes(state: DotsState): number {
  let current = state;
  let total = 0;
  for (let guard = 0; guard < BOX_COUNT + 4; guard += 1) {
    const scoring = allDotsMoves(current).filter((move) => move.completes > 0);
    if (scoring.length === 0) break;
    scoring.sort((left, right) => right.completes - left.completes);
    const next = applyDotsLine(current, scoring[0].kind, scoring[0].index);
    if (!next) break;
    total += next.lastGain;
    current = next;
  }
  return total;
}

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function chooseDotsAiMove(state: DotsState, level: AiLevel): DotsMove | null {
  const moves = allDotsMoves(state);
  if (moves.length === 0) return null;
  if (level === "easy") return pickRandom(moves);

  const scoring = moves.filter((move) => move.completes > 0);
  if (scoring.length > 0) {
    const most = Math.max(...scoring.map((move) => move.completes));
    return pickRandom(scoring.filter((move) => move.completes === most));
  }

  const safe = moves.filter((move) => !createsThirdSide(state, move));
  if (level === "normal") {
    return safe.length > 0 ? pickRandom(safe) : pickRandom(moves);
  }

  const pool = safe.length > 0 ? safe : moves;
  let best = pool[0];
  let bestValue = Number.POSITIVE_INFINITY;
  for (const move of pool) {
    const next = applyDotsLine(state, move.kind, move.index);
    if (!next) continue;
    const value = countGiftBoxes(next) + futureTension(next) * 0.01;
    if (value < bestValue) {
      bestValue = value;
      best = move;
    }
  }
  return best;
}

function readBestWins(): number {
  try {
    const value = Number(localStorage.getItem(BEST_KEY) ?? 0);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

export function DotsGame({ game, stat, onResult, onNotice }: MiniGameProps) {
  const [mode, setMode] = useState<Mode>("ai");
  const [aiLevel, setAiLevel] = useState<AiLevel>("normal");
  const [state, setState] = useState<DotsState>(createDotsState);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [bestWins, setBestWins] = useState(readBestWins);

  const stateRef = useRef(state);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const bestWinsRef = useRef(bestWins);

  stateRef.current = state;

  const commit = useCallback((next: DotsState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const rememberWin = useCallback(() => {
    const next = bestWinsRef.current + 1;
    bestWinsRef.current = next;
    setBestWins(next);
    try {
      // 本机累计胜场，换设备 / 清缓存前一直累加。
      localStorage.setItem(BEST_KEY, String(next));
    } catch {
      // 隐私模式下写不进去也不影响本局。
    }
  }, []);

  const reportResult = useCallback(
    (finalState: DotsState) => {
      if (!finalState.over || reportedRef.current) return;
      reportedRef.current = true;
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : 0;
      const scoreText = `黑 ${finalState.scores[0]} : 白 ${finalState.scores[1]}`;
      const detail = `${finalState.moves} 笔 · ${scoreText} 格`;

      if (mode === "local") {
        onResult({
          gameId: game.id,
          variant: "classic",
          mode: "local",
          result: "complete",
          durationMs: duration,
          detail,
        });
        onNotice(
          finalState.winner === null
            ? `和棋 · ${scoreText}`
            : `${SIDE_LABEL[finalState.winner]}获胜 · ${scoreText}`,
        );
        return;
      }

      const result =
        finalState.winner === null
          ? "draw"
          : finalState.winner === HUMAN_SIDE
            ? "win"
            : "loss";
      onResult({
        gameId: game.id,
        variant: "classic",
        mode: "ai",
        result,
        durationMs: duration,
        detail,
      });
      if (result === "win") {
        rememberWin();
        onNotice(`你赢了电脑！${scoreText}`);
      } else if (result === "loss") {
        onNotice(`电脑赢了这一局 · ${scoreText}`);
      } else {
        onNotice(`和棋 · ${scoreText}`);
      }
    },
    [game.id, mode, onNotice, onResult, rememberWin],
  );

  const resetGame = useCallback(() => {
    aiTokenRef.current += 1;
    const fresh = createDotsState();
    stateRef.current = fresh;
    setState(fresh);
    setThinking(false);
    setElapsed(0);
    startedAtRef.current = null;
    reportedRef.current = false;
  }, []);

  useEffect(() => {
    resetGame();
  }, [mode, resetGame]);

  const playLine = (kind: LineKind, index: number) => {
    const current = stateRef.current;
    if (current.over) return;
    if (mode === "ai" && current.turn !== HUMAN_SIDE) return;
    const next = applyDotsLine(current, kind, index);
    if (!next) return;
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
    }
    commit(next);
    if (next.over) reportResult(next);
  };

  const clockRunning = !state.over && state.moves > 0;

  useEffect(() => {
    if (!clockRunning) return;
    const timer = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      setElapsed(Date.now() - startedAtRef.current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [clockRunning]);

  // 人机：电脑占下格子会继续落笔，所以每次状态变化都可能再触发一轮。
  useEffect(() => {
    if (mode !== "ai" || state.over || state.turn === HUMAN_SIDE) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const current = stateRef.current;
      if (current.over || current.turn === HUMAN_SIDE) {
        setThinking(false);
        return;
      }
      const move = chooseDotsAiMove(current, aiLevel);
      setThinking(false);
      if (!move) return;
      const next = applyDotsLine(current, move.kind, move.index);
      if (!next) return;
      if (startedAtRef.current === null) {
        startedAtRef.current = Date.now();
      }
      commit(next);
      if (next.over) reportResult(next);
    }, AI_DELAY);
    return () => window.clearTimeout(timer);
  }, [aiLevel, commit, mode, reportResult, state]);

  const remaining = Math.max(0, BOX_COUNT - state.scores[0] - state.scores[1]);
  const canInteract =
    !state.over && (mode === "local" || state.turn === HUMAN_SIDE);

  const statVariant = stat?.variants.find((item) => item.variant === "classic");
  const statWins = statVariant?.wins ?? 0;
  const statPlays = statVariant?.plays ?? 0;

  const blackName = mode === "ai" ? "你（黑）" : "黑方";
  const whiteName = mode === "ai" ? "电脑（白）" : "白方";

  const statusText = (() => {
    if (state.over) {
      if (state.winner === null) return "和棋 · 双方格数相同";
      if (mode === "ai") {
        return state.winner === HUMAN_SIDE ? "你赢了！" : "电脑赢了";
      }
      return `${SIDE_LABEL[state.winner]}获胜`;
    }
    if (state.lastGain > 0) {
      return `${SIDE_LABEL[state.turn]}占下 ${state.lastGain} 格，继续画线`;
    }
    if (mode === "ai" && state.turn !== HUMAN_SIDE) return "电脑思考中…";
    return mode === "ai" ? "轮到你画线" : `${SIDE_LABEL[state.turn]}画线`;
  })();

  const metaText = `${state.moves} 笔 · ${formatClock(elapsed)} · 剩余 ${remaining} 格 · ${
    mode === "ai" ? "你执黑先手" : "同屏轮流"
  }`;

  const badgeText = state.over
    ? state.winner === null
      ? "🤝"
      : SIDE_LABEL[state.winner].slice(0, 1)
    : SIDE_LABEL[state.turn].slice(0, 1);
  const badgeSide = state.winner ?? state.turn;

  const overlayTitle =
    state.winner === null
      ? "和棋"
      : mode === "ai"
        ? state.winner === HUMAN_SIDE
          ? "你赢了！"
          : "电脑赢了"
        : `${SIDE_LABEL[state.winner]}获胜`;
  const overlayIcon =
    state.winner === null
      ? "🤝"
      : mode === "ai"
        ? state.winner === HUMAN_SIDE
          ? "🏆"
          : "🤖"
        : "🏆";
  const overlaySub = `黑 ${state.scores[0]} : 白 ${state.scores[1]} 格 · ${state.moves} 笔`;

  return (
    <div className="duo-game duo-game--dots" data-testid="dots-game">
      <div className="duo-toolbar">
        <div className="duo-seg" role="tablist" aria-label="对战模式">
          {(
            [
              { id: "ai", label: "人机" },
              { id: "local", label: "双人" },
            ] as Array<{ id: Mode; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              className={`duo-tab${mode === item.id ? " duo-tab--active" : ""}`}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {mode === "ai" ? (
          <div className="duo-chips" role="group" aria-label="电脑难度">
            {AI_LEVELS.map((level) => (
              <button
                key={level.id}
                type="button"
                className={`duo-chip${
                  aiLevel === level.id ? " duo-chip--active" : ""
                }`}
                aria-pressed={aiLevel === level.id}
                onClick={() => setAiLevel(level.id)}
              >
                {level.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="duo-actions">
          <button
            type="button"
            className="duo-btn"
            data-testid="dots-restart"
            onClick={resetGame}
          >
            <Icon name="refresh" size={14} />
            重开
          </button>
        </div>
      </div>

      <div
        className={`duo-status${state.over ? " duo-status--over" : ""}`}
        data-testid="dots-status"
        role="status"
        aria-live="polite"
      >
        <span
          className={`duo-turn duo-turn--${
            badgeSide === 1 ? "black" : "white"
          }${state.over ? " duo-turn--over" : ""}`}
          aria-hidden="true"
        >
          {badgeText}
        </span>
        <div className="duo-status-copy">
          <b>{statusText}</b>
          <small>{metaText}</small>
        </div>
        {thinking ? <span className="duo-thinking">AI 思考中…</span> : null}
        <span className="duo-stat">
          <b>本机最高 {bestWins} 胜</b>
          <small>
            平台 {statWins} 胜 / {statPlays} 局
          </small>
        </span>
      </div>

      <div className="duo-scorebar" aria-label="点格棋比分">
        <div className="duo-score">
          <i className="duo-score-dot duo-score-dot--black" aria-hidden="true" />
          <span className="duo-score-name">{blackName}</span>
          <b>{state.scores[0]}</b>
        </div>
        <div className="duo-score-mid">
          <span className="duo-score-remaining">剩余 {remaining} 格</span>
          <span className="duo-meter" aria-hidden="true">
            <i
              className="duo-meter-seg duo-meter-seg--black"
              style={{ width: `${(state.scores[0] / BOX_COUNT) * 100}%` }}
            />
            <i
              className="duo-meter-seg duo-meter-seg--white"
              style={{ width: `${(state.scores[1] / BOX_COUNT) * 100}%` }}
            />
          </span>
        </div>
        <div className="duo-score duo-score--right">
          <b>{state.scores[1]}</b>
          <span className="duo-score-name">{whiteName}</span>
          <i className="duo-score-dot duo-score-dot--white" aria-hidden="true" />
        </div>
      </div>

      <div className="duo-stage">
        <div className="duo-board-shell">
          <div className="duo-dots-frame">
            <div
              className="duo-dots-board"
              data-testid="dots-board"
              role="group"
              aria-label={`点格棋棋盘，6 × 6 点阵。${statusText}`}
            >
              <div className="duo-dots-field">
                {Array.from({ length: BOX_COUNT }).map((_, box) => {
                  const row = Math.floor(box / BOXES);
                  const col = box % BOXES;
                  const owner = state.owner[box];
                  return (
                    <span
                      key={`box-${box}`}
                      className={[
                        "duo-dots-box",
                        owner === 1
                          ? "duo-dots-box--black"
                          : owner === 2
                            ? "duo-dots-box--white"
                            : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={{
                        left: `calc(${col * 20}% + 3px)`,
                        top: `calc(${row * 20}% + 3px)`,
                        width: "calc(20% - 6px)",
                        height: "calc(20% - 6px)",
                      }}
                      role={owner === 0 ? undefined : "img"}
                      aria-label={
                        owner === 0
                          ? undefined
                          : `${SIDE_LABEL[owner]}占据第 ${row + 1} 行第 ${
                              col + 1
                            } 列`
                      }
                      aria-hidden={owner === 0 ? true : undefined}
                    >
                      {owner !== 0 ? (
                        <span className="duo-dots-box-label" aria-hidden="true">
                          {owner === 1 ? "黑" : "白"}
                        </span>
                      ) : null}
                    </span>
                  );
                })}

                {Array.from({ length: DOTS * DOTS }).map((_, dot) => {
                  const row = Math.floor(dot / DOTS);
                  const col = dot % DOTS;
                  return (
                    <span
                      key={`dot-${dot}`}
                      className="duo-dots-dot"
                      style={{
                        left: `${col * 20}%`,
                        top: `${row * 20}%`,
                      }}
                      aria-hidden="true"
                    />
                  );
                })}

                {Array.from({ length: H_COUNT }).map((_, index) => {
                  const row = Math.floor(index / BOXES);
                  const col = index % BOXES;
                  const drawn = state.h[index];
                  const isLast =
                    state.last?.kind === "h" && state.last.index === index;
                  return (
                    <button
                      key={`h-${index}`}
                      type="button"
                      className={[
                        "duo-dots-line",
                        "duo-line-h",
                        drawn ? "duo-line-drawn" : "",
                        isLast ? "duo-line-last" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={{
                        left: `${col * 20}%`,
                        top: `${row * 20}%`,
                        width: "20%",
                      }}
                      onClick={() => playLine("h", index)}
                      disabled={drawn || !canInteract}
                      aria-label={`第 ${row + 1} 行第 ${col + 1} 段横线${
                        drawn ? "，已画" : ""
                      }`}
                    >
                      <i aria-hidden="true" />
                    </button>
                  );
                })}

                {Array.from({ length: V_COUNT }).map((_, index) => {
                  const row = Math.floor(index / DOTS);
                  const col = index % DOTS;
                  const drawn = state.v[index];
                  const isLast =
                    state.last?.kind === "v" && state.last.index === index;
                  return (
                    <button
                      key={`v-${index}`}
                      type="button"
                      className={[
                        "duo-dots-line",
                        "duo-line-v",
                        drawn ? "duo-line-drawn" : "",
                        isLast ? "duo-line-last" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={{
                        left: `${col * 20}%`,
                        top: `${row * 20}%`,
                        height: "20%",
                      }}
                      onClick={() => playLine("v", index)}
                      disabled={drawn || !canInteract}
                      aria-label={`第 ${row + 1} 行第 ${col + 1} 段竖线${
                        drawn ? "，已画" : ""
                      }`}
                    >
                      <i aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div
            className="duo-overlay"
            data-testid="dots-win"
            hidden={!state.over}
            role={state.over ? "dialog" : undefined}
            aria-modal={state.over ? true : undefined}
            aria-label="对局结束"
          >
            <div className="duo-overlay-card">
              <span className="duo-overlay-icon" aria-hidden="true">
                {overlayIcon}
              </span>
              <b className="duo-overlay-title">{overlayTitle}</b>
              <small className="duo-overlay-sub">{overlaySub}</small>
              <div className="duo-overlay-actions">
                <button
                  type="button"
                  className="duo-btn duo-btn--primary"
                  onClick={resetGame}
                >
                  再来一局
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <p className="duo-foot">
        <Icon name="help" size={13} />
        <span>
          轮流在相邻两点之间画一条横线或竖线；围满一个格子得 1 分并继续画线；
          25 个格子全部占满后分多者获胜，分数相同则和棋。
        </span>
      </p>
    </div>
  );
}
