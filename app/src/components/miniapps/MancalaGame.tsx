import { useCallback, useEffect, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./boardmaze.css";

type Player = 0 | 1;
type Mode = "ai" | "local";
type AiLevel = "easy" | "normal";
type Board = number[];

type MancalaState = {
  board: Board;
  turn: Player;
  over: boolean;
  winner: Player | null;
  moves: number;
  lastPit: number | null;
  lastLanding: number | null;
  lastCaptured: number;
  capturedFrom: number | null;
};

type SowResult = {
  /** 每一颗种子落下后的盘面，用来做逐颗播撒动画。 */
  frames: Board[];
  /** 每一颗种子落进的坑位。 */
  path: number[];
  finalBoard: Board;
  landing: number;
  extra: boolean;
  captured: number;
  capturedFrom: number | null;
  ended: boolean;
};

const PIT_INDICES: readonly number[] = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12];
const BOTTOM_ORDER: readonly number[] = [0, 1, 2, 3, 4, 5];
const TOP_ORDER: readonly number[] = [12, 11, 10, 9, 8, 7];
const STORES: readonly [number, number] = [6, 13];
const SEEDS_PER_PIT = 4;
const AI_DELAY = 520;
const AI_DEPTH = 6;

const BEST_WINS_KEY = "paopao:mancala:best-wins";
const BEST_STORE_KEY = "paopao:mancala:best-store";

const MODES: ReadonlyArray<{ id: Mode; label: string }> = [
  { id: "ai", label: "人机" },
  { id: "local", label: "双人" },
];

const AI_LEVELS: ReadonlyArray<{ id: AiLevel; label: string }> = [
  { id: "easy", label: "简单" },
  { id: "normal", label: "进阶" },
];

function otherPlayer(player: Player): Player {
  return player === 0 ? 1 : 0;
}

function ownerOf(index: number): Player | null {
  if (index >= 0 && index <= 6) return 0;
  if (index >= 7 && index <= 13) return 1;
  return null;
}

function pitNumber(index: number): number {
  return index < 6 ? index + 1 : 13 - index;
}

function createBoard(): Board {
  const board: Board = new Array<number>(14).fill(0);
  for (const index of PIT_INDICES) board[index] = SEEDS_PER_PIT;
  return board;
}

function createState(): MancalaState {
  return {
    board: createBoard(),
    turn: 0,
    over: false,
    winner: null,
    moves: 0,
    lastPit: null,
    lastLanding: null,
    lastCaptured: 0,
    capturedFrom: null,
  };
}

function legalMoves(board: readonly number[], player: Player): number[] {
  const moves: number[] = [];
  if (player === 0) {
    for (let index = 0; index <= 5; index += 1) {
      if (board[index] > 0) moves.push(index);
    }
  } else {
    for (let index = 7; index <= 12; index += 1) {
      if (board[index] > 0) moves.push(index);
    }
  }
  return moves;
}

function pitsEmpty(board: readonly number[], player: Player): boolean {
  const start = player === 0 ? 0 : 7;
  const end = player === 0 ? 5 : 12;
  for (let index = start; index <= end; index += 1) {
    if (board[index] > 0) return false;
  }
  return true;
}

function sweepIntoStores(board: Board) {
  for (let index = 0; index <= 5; index += 1) {
    board[6] += board[index];
    board[index] = 0;
  }
  for (let index = 7; index <= 12; index += 1) {
    board[13] += board[index];
    board[index] = 0;
  }
}

function winnerOf(board: readonly number[]): Player | null {
  if (board[6] === board[13]) return null;
  return board[6] > board[13] ? 0 : 1;
}

function evaluateFor(board: readonly number[], player: Player): number {
  const ownStore = STORES[player];
  const oppStore = STORES[otherPlayer(player)];
  let ownPits = 0;
  let oppPits = 0;
  for (const index of PIT_INDICES) {
    if (ownerOf(index) === player) ownPits += board[index];
    else oppPits += board[index];
  }
  return (board[ownStore] - board[oppStore]) * 1.2 + (ownPits - oppPits) * 0.3;
}

/**
 * 播撒一回合：拿起坑内全部种子，沿同一方向每坑一颗，
 * 跳过对手仓库；最后一颗落进自己仓库可再走一回合；
 * 落进自己空坑时吃掉正对面的种子。任意一侧坑空即结算。
 */
function resolveSow(
  board: readonly number[],
  player: Player,
  pit: number,
  withFrames: boolean,
): SowResult {
  const ownStore = STORES[player];
  const oppStore = STORES[otherPlayer(player)];
  const work: Board = board.slice();
  let seeds = work[pit];
  work[pit] = 0;
  const frames: Board[] = [];
  const path: number[] = [];
  let index = pit;
  let landing = pit;

  while (seeds > 0) {
    index = (index + 1) % 14;
    if (index === oppStore) continue;
    work[index] += 1;
    seeds -= 1;
    landing = index;
    if (withFrames) {
      frames.push(work.slice());
      path.push(index);
    }
  }

  let captured = 0;
  let capturedFrom: number | null = null;
  const extra = landing === ownStore;
  if (
    !extra &&
    ownerOf(landing) === player &&
    work[landing] === 1
  ) {
    const opposite = 12 - landing;
    if (work[opposite] > 0) {
      captured = work[opposite] + 1;
      capturedFrom = opposite;
      work[ownStore] += captured;
      work[landing] = 0;
      work[opposite] = 0;
    }
  }

  let ended = false;
  if (pitsEmpty(work, 0) || pitsEmpty(work, 1)) {
    sweepIntoStores(work);
    ended = true;
  }

  return {
    frames,
    path,
    finalBoard: work,
    landing,
    extra,
    captured,
    capturedFrom,
    ended,
  };
}

function minimax(
  board: Board,
  turn: Player,
  depth: number,
  alpha: number,
  beta: number,
  ai: Player,
): number {
  if (depth <= 0) return evaluateFor(board, ai);
  const moves = legalMoves(board, turn);
  if (moves.length === 0) return evaluateFor(board, ai);
  const maximizing = turn === ai;
  let value = maximizing ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;

  for (const pit of moves) {
    const result = resolveSow(board, turn, pit, false);
    let score: number;
    if (result.ended) {
      score = evaluateFor(result.finalBoard, ai);
    } else {
      score = minimax(
        result.finalBoard,
        result.extra ? turn : otherPlayer(turn),
        depth - 1,
        alpha,
        beta,
        ai,
      );
    }
    if (maximizing) {
      if (score > value) value = score;
      if (value > alpha) alpha = value;
    } else {
      if (score < value) value = score;
      if (value < beta) beta = value;
    }
    if (beta <= alpha) break;
  }
  return value;
}

function chooseAiMove(
  board: readonly number[],
  player: Player,
  level: AiLevel,
): number | null {
  const moves = legalMoves(board, player);
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];
  if (level === "easy") {
    return moves[Math.floor(Math.random() * moves.length)];
  }

  const candidates: Array<{ pit: number; score: number }> = [];
  let best = Number.NEGATIVE_INFINITY;
  let alpha = Number.NEGATIVE_INFINITY;
  for (const pit of moves) {
    const result = resolveSow(board, player, pit, false);
    const score = result.ended
      ? evaluateFor(result.finalBoard, player)
      : minimax(
          result.finalBoard,
          result.extra ? player : otherPlayer(player),
          AI_DEPTH - 1,
          alpha,
          Number.POSITIVE_INFINITY,
          player,
        );
    if (score > alpha) alpha = score;
    candidates.push({ pit, score });
    if (score > best) best = score;
  }

  const top = candidates.filter((item) => item.score >= best - 0.0001);
  return top[Math.floor(Math.random() * top.length)].pit;
}

function buildNextState(
  origin: MancalaState,
  pit: number,
  result: SowResult,
): MancalaState {
  const player = origin.turn;
  const nextTurn = result.extra ? player : otherPlayer(player);
  return {
    board: result.finalBoard,
    turn: nextTurn,
    over: result.ended,
    winner: result.ended ? winnerOf(result.finalBoard) : null,
    moves: origin.moves + 1,
    lastPit: pit,
    lastLanding: result.landing,
    lastCaptured: result.captured,
    capturedFrom: result.capturedFrom,
  };
}

function readStoredNumber(key: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const value = Number(window.localStorage.getItem(key) ?? 0);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

function writeStoredNumber(key: string, value: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.floor(value))));
  } catch {
    // 隐私模式下写不进去也不影响当前对局。
  }
}

export function MancalaGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [mode, setMode] = useState<Mode>("ai");
  const [aiLevel, setAiLevel] = useState<AiLevel>("easy");
  const [state, setState] = useState<MancalaState>(createState);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [animBoard, setAnimBoard] = useState<Board | null>(null);
  const [animPit, setAnimPit] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [bestWins, setBestWins] = useState(() =>
    readStoredNumber(BEST_WINS_KEY),
  );
  const [bestStore, setBestStore] = useState(() =>
    readStoredNumber(BEST_STORE_KEY),
  );

  const stateRef = useRef(state);
  const busyRef = useRef(false);
  const modeRef = useRef(mode);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const runTokenRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  stateRef.current = state;
  modeRef.current = mode;

  const clearTimers = useCallback(() => {
    runTokenRef.current += 1;
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current = [];
  }, []);

  const commitState = useCallback((next: MancalaState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const finish = useCallback(
    (final: MancalaState) => {
      if (reportedRef.current) return;
      reportedRef.current = true;
      const duration =
        startedAtRef.current === null
          ? 0
          : Math.max(1, Date.now() - startedAtRef.current);
      setElapsed(duration);
      setFinalDuration(duration);

      const mySeeds = final.board[6];
      const otherSeeds = final.board[13];
      const winner = final.winner;
      const currentMode = modeRef.current;

      if (currentMode === "ai" && winner === 0) {
        const wins = readStoredNumber(BEST_WINS_KEY) + 1;
        writeStoredNumber(BEST_WINS_KEY, wins);
        setBestWins(wins);
      }
      if (mySeeds > readStoredNumber(BEST_STORE_KEY)) {
        writeStoredNumber(BEST_STORE_KEY, mySeeds);
        setBestStore(mySeeds);
      }

      const winnerText =
        winner === null
          ? "平局"
          : currentMode === "ai"
            ? winner === 0
              ? "你赢了"
              : "电脑赢了"
            : winner === 0
              ? "玩家一获胜"
              : "玩家二获胜";
      const detail = `${currentMode === "ai" ? "人机" : "双人"} · ${winnerText} · 仓库 ${mySeeds} : ${otherSeeds} · ${final.moves} 回合 · 用时 ${formatClock(duration)}`;

      if (currentMode === "local") {
        onResult({
          gameId: game.id,
          variant: variant || "classic",
          mode: "local",
          result: "complete",
          score: Math.max(mySeeds, otherSeeds),
          durationMs: duration,
          detail,
        });
      } else {
        onResult({
          gameId: game.id,
          variant: variant || "classic",
          mode: "ai",
          result:
            winner === null ? "draw" : winner === 0 ? "win" : "loss",
          score: mySeeds,
          durationMs: duration,
          detail,
        });
      }
      onNotice(`${winnerText} · 仓库 ${mySeeds} : ${otherSeeds}`);
    },
    [game.id, onNotice, onResult, variant],
  );

  const finishRef = useRef(finish);
  finishRef.current = finish;

  const startMove = useCallback(
    (origin: MancalaState, pit: number) => {
      if (origin.over || busyRef.current) return;
      if (ownerOf(pit) !== origin.turn || origin.board[pit] <= 0) return;
      const result = resolveSow(origin.board, origin.turn, pit, true);
      if (result.path.length === 0) return;

      clearTimers();
      const token = runTokenRef.current + 1;
      runTokenRef.current = token;
      busyRef.current = true;
      setBusy(true);
      if (startedAtRef.current === null) {
        startedAtRef.current = Date.now();
      }
      setSelected(pit);
      setAnimBoard(origin.board);
      setAnimPit(pit);

      const stepMs = result.path.length > 10 ? 82 : 112;
      const headStart = 130;
      result.path.forEach((landing, step) => {
        const timer = window.setTimeout(() => {
          if (runTokenRef.current !== token) return;
          setSelected(null);
          setAnimBoard(result.frames[step]);
          setAnimPit(landing);
        }, headStart + step * stepMs);
        timersRef.current.push(timer);
      });

      const settleAt = headStart + result.path.length * stepMs + 120;
      const settle = window.setTimeout(() => {
        if (runTokenRef.current !== token) return;
        busyRef.current = false;
        setBusy(false);
        setSelected(null);
        setAnimBoard(null);
        setAnimPit(null);
        const next = buildNextState(origin, pit, result);
        commitState(next);
        if (next.over) finishRef.current(next);
      }, settleAt);
      timersRef.current.push(settle);
    },
    [clearTimers, commitState],
  );

  const resetGame = useCallback(() => {
    clearTimers();
    busyRef.current = false;
    setBusy(false);
    setSelected(null);
    setAnimBoard(null);
    setAnimPit(null);
    const next = createState();
    stateRef.current = next;
    setState(next);
    startedAtRef.current = null;
    reportedRef.current = false;
    setElapsed(0);
    setFinalDuration(0);
  }, [clearTimers]);

  useEffect(
    () => () => {
      runTokenRef.current += 1;
      for (const timer of timersRef.current) window.clearTimeout(timer);
      timersRef.current = [];
    },
    [],
  );

  useEffect(() => {
    if (state.over) return;
    const timer = window.setInterval(() => {
      if (startedAtRef.current !== null) {
        setElapsed(Date.now() - startedAtRef.current);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [state.over]);

  useEffect(() => {
    if (mode !== "ai" || state.over || busy || state.turn !== 1) return;
    const timer = window.setTimeout(() => {
      if (modeRef.current !== "ai") return;
      const current = stateRef.current;
      if (current.over || current.turn !== 1 || busyRef.current) return;
      const pit = chooseAiMove(current.board, 1, aiLevel);
      if (pit === null) return;
      startMove(current, pit);
    }, AI_DELAY);
    return () => window.clearTimeout(timer);
  }, [aiLevel, busy, mode, startMove, state]);

  const switchMode = (nextMode: Mode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    resetGame();
  };

  const playPit = (pit: number) => {
    if (busyRef.current || state.over) return;
    if (mode === "ai" && state.turn !== 0) return;
    if (ownerOf(pit) !== state.turn) return;
    if (state.board[pit] <= 0) return;
    startMove(state, pit);
  };

  const shownBoard = animBoard ?? state.board;
  const mySeeds = shownBoard[6];
  const otherSeeds = shownBoard[13];
  const topName = mode === "ai" ? "电脑" : "玩家二";
  const bottomName = mode === "ai" ? "你" : "玩家一";
  const activeName = state.turn === 0 ? bottomName : topName;
  const shownElapsed = state.over ? finalDuration : elapsed;
  const statVariant =
    stat?.variants.find((item) => item.variant === "classic") ?? stat;
  const statWins = statVariant?.wins ?? 0;
  const statPlays = statVariant?.plays ?? 0;
  const thinking =
    mode === "ai" && !state.over && state.turn === 1 && !busy;

  const resultTitle = state.over
    ? state.winner === null
      ? "平局"
      : mode === "ai"
        ? state.winner === 0
          ? "你赢了！"
          : "电脑赢了"
        : state.winner === 0
          ? "玩家一获胜"
          : "玩家二获胜"
    : "";

  const extraTurn =
    !state.over &&
    state.lastLanding !== null &&
    state.lastLanding === STORES[state.turn];

  const statusText = state.over
    ? resultTitle
    : busy
      ? state.turn === 1 && mode === "ai"
        ? "电脑播种中…"
        : `${activeName}播种中…`
      : extraTurn
        ? `${activeName}落进仓库，继续播种`
        : mode === "ai" && state.turn === 1
          ? "电脑思考中…"
          : `${activeName}回合`;

  const statusMeta = state.over
    ? `仓库 ${state.board[6]} : ${state.board[13]} · ${state.moves} 回合 · 用时 ${formatClock(shownElapsed)}`
    : `第 ${state.moves + 1} 回合 · ${formatClock(shownElapsed)} · 仓库 ${mySeeds} : ${otherSeeds}${
        state.lastCaptured > 0
          ? ` · 吃子 +${state.lastCaptured}`
          : ""
      }`;

  const resultTone =
    state.winner === null
      ? "is-draw"
      : mode === "local" || state.winner === 0
        ? "is-win"
        : "is-loss";

  const switchLabel = mode === "ai" ? "换成双人同屏" : "换成人机对战";

  return (
    <div className="bm-game bm-mancala" data-testid="mancala-game">
      <div className="bm-toolbar">
        <div className="bm-seg" role="tablist" aria-label="对战模式">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              className={`bm-tab${mode === item.id ? " is-active" : ""}`}
              onClick={() => switchMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {mode === "ai" ? (
          <div className="bm-chips" role="group" aria-label="电脑难度">
            {AI_LEVELS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`bm-chip${aiLevel === item.id ? " is-active" : ""}`}
                aria-pressed={aiLevel === item.id}
                onClick={() => setAiLevel(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="bm-actions">
          <button
            type="button"
            className="bm-btn"
            data-testid="restart"
            onClick={resetGame}
            aria-label="重开一局播棋"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
        </div>
      </div>

      <div
        className={`bm-mancala-status${state.over ? " is-over" : ""}`}
        role="status"
        aria-live="polite"
      >
        <span
          className={`bm-turn-badge bm-turn-badge--${
            state.turn === 0 ? "bottom" : "top"
          }`}
          aria-hidden="true"
        >
          {state.over
            ? "终"
            : state.turn === 0
              ? mode === "ai"
                ? "你"
                : "一"
              : mode === "ai"
                ? "AI"
                : "二"}
        </span>
        <div className="bm-status-copy">
          <b>{statusText}</b>
          <small>{statusMeta}</small>
        </div>
        {thinking ? (
          <span className="bm-thinking" aria-hidden="true">
            <i />
            思考中
          </span>
        ) : null}
        <span className="bm-status-record">
          <b>本机 {bestWins} 胜</b>
          <small>
            平台 {statWins} 胜 / {statPlays} 局
          </small>
        </span>
      </div>

      <div className="bm-mancala-players" aria-hidden="true">
        <span
          className={`bm-player-chip bm-player-chip--top${
            !state.over && state.turn === 1 ? " is-active" : ""
          }`}
        >
          <i />
          {topName}
        </span>
        <span className="bm-vs">VS</span>
        <span
          className={`bm-player-chip bm-player-chip--bottom${
            !state.over && state.turn === 0 ? " is-active" : ""
          }`}
        >
          <i />
          {bottomName}
        </span>
      </div>

      <div className="bm-mancala-board" data-testid="board">
        <div
          className="bm-mancala-grid"
          role="group"
          aria-label={`播棋棋盘。上排是${topName}的六个坑，下排是${bottomName}的六个坑；两侧是仓库。`}
        >
          <div
            className={`bm-store bm-store--left${
              !state.over && state.turn === 1 ? " is-active" : ""
            }`}
            aria-label={`${topName}的仓库，${shownBoard[13]} 颗种子`}
          >
            <small>{topName}</small>
            <b key={shownBoard[13]} className="bm-store-value">
              {shownBoard[13]}
            </b>
            <span>仓库</span>
          </div>

          {TOP_ORDER.map((pit, column) => {
            const count = shownBoard[pit];
            const disabled =
              busy ||
              state.over ||
              state.turn !== 1 ||
              count === 0 ||
              mode === "ai";
            return (
              <button
                key={pit}
                type="button"
                className={`bm-pit bm-pit--top${
                  selected === pit ? " is-selected" : ""
                }${animPit === pit ? " is-sowing" : ""}${
                  state.lastPit === pit && !busy ? " is-last" : ""
                }${count === 0 ? " is-empty" : ""}`}
                style={{ gridColumn: column + 2, gridRow: 1 }}
                disabled={disabled}
                onClick={() => playPit(pit)}
                aria-label={`${topName}第 ${pitNumber(pit)} 坑，${count} 颗种子${
                  disabled && count > 0 ? "，现在不能选择" : ""
                }`}
              >
                <b className="bm-pit-count">{count}</b>
                <span className="bm-pit-seeds" aria-hidden="true">
                  {Array.from(
                    { length: Math.min(count, 12) },
                    (_, seed) => (
                      <i key={seed} className="bm-seed" />
                    ),
                  )}
                </span>
              </button>
            );
          })}

          {BOTTOM_ORDER.map((pit, column) => {
            const count = shownBoard[pit];
            const disabled =
              busy ||
              state.over ||
              state.turn !== 0 ||
              count === 0 ||
              (mode === "ai" && state.turn !== 0);
            return (
              <button
                key={pit}
                type="button"
                className={`bm-pit bm-pit--bottom${
                  selected === pit ? " is-selected" : ""
                }${animPit === pit ? " is-sowing" : ""}${
                  state.lastPit === pit && !busy ? " is-last" : ""
                }${count === 0 ? " is-empty" : ""}`}
                style={{ gridColumn: column + 2, gridRow: 2 }}
                disabled={disabled}
                onClick={() => playPit(pit)}
                aria-label={`${bottomName}第 ${pitNumber(pit)} 坑，${count} 颗种子${
                  disabled && count > 0 ? "，现在不能选择" : ""
                }`}
              >
                <b className="bm-pit-count">{count}</b>
                <span className="bm-pit-seeds" aria-hidden="true">
                  {Array.from(
                    { length: Math.min(count, 12) },
                    (_, seed) => (
                      <i key={seed} className="bm-seed" />
                    ),
                  )}
                </span>
              </button>
            );
          })}

          <div
            className={`bm-store bm-store--right${
              !state.over && state.turn === 0 ? " is-active" : ""
            }`}
            aria-label={`${bottomName}的仓库，${shownBoard[6]} 颗种子`}
          >
            <small>{bottomName}</small>
            <b key={shownBoard[6]} className="bm-store-value">
              {shownBoard[6]}
            </b>
            <span>仓库</span>
          </div>
        </div>
      </div>

      {state.over ? (
        <div
          className="bm-overlay bm-mancala-overlay"
          data-testid="result"
          role="dialog"
          aria-label="播棋结果"
          >
            <div className="bm-overlay-card">
              <span
                className={`bm-overlay-badge ${resultTone}`}
                aria-hidden="true"
              >
                <Icon
                  name={state.winner === null ? "handshake" : "trophy"}
                  size={26}
                />
              </span>
              <b className="bm-overlay-title">{resultTitle}</b>
              <p className="bm-overlay-sub">
                仓库 {state.board[6]} : {state.board[13]} · {state.moves} 回合 ·{" "}
                {formatClock(finalDuration)}
              </p>
              <div className="bm-win-grid">
                <span>
                  <small>{bottomName}</small>
                  <b>{state.board[6]}</b>
                </span>
                <span>
                  <small>{topName}</small>
                  <b>{state.board[13]}</b>
                </span>
                <span>
                  <small>本机最高</small>
                  <b>{bestStore}</b>
                </span>
              </div>
              <div className="bm-overlay-actions">
                <button
                  type="button"
                  className="bm-btn bm-btn--primary"
                  onClick={resetGame}
                >
                  再来一局
                </button>
                <button
                  type="button"
                  className="bm-btn"
                  onClick={() =>
                    switchMode(mode === "ai" ? "local" : "ai")
                  }
                >
                  {switchLabel}
                </button>
              </div>
            </div>
          </div>
      ) : null}

      <div className="bm-recordline">
        <span>
          本机最高仓库 <b>{bestStore}</b>
          <em>·</em>
          人机胜场 <b>{bestWins}</b>
        </span>
        <span>
          {state.lastCaptured > 0 && !state.over
            ? `上一手吃掉对方 ${state.lastCaptured} 颗`
            : "种子保存在这台设备"}
        </span>
      </div>

      <p className="bm-foot">
        <Icon name="help" size={14} />
        <span>
          选自己一侧有种子的坑，抓起全部种子沿同一方向每坑放一颗，跳过对手仓库；
          最后一颗落进自己仓库就再来一回合；落进自己的空坑可以吃掉正对面的种子。
          任意一侧的坑先空时结束，仓库里种子多的一方获胜。人机模式默认你执下方，
          双人同屏则轮流点自己一侧的坑。
        </span>
      </p>
    </div>
  );
}
