import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { Icon } from "../Icon.tsx";
import "./boardduo.css";

type Mode = "ai" | "local";
type Side = 1 | 2;
type AiLevel = "easy" | "normal" | "hard";
type OverReason = "no-moves" | "no-pieces" | "resign" | "draw";
type Board = number[];

type CheckersStep = {
  from: number;
  to: number;
  /** 被跳过、也就是被吃掉的格子。 */
  captured: number;
};

type CheckersMove = {
  from: number;
  to: number;
  captures: number[];
  steps: CheckersStep[];
  promoted: boolean;
};

type CheckersState = {
  board: Board;
  turn: Side;
  selected: number | null;
  /** 连吃还没结束时，必须继续走子的格子。 */
  chain: number | null;
  lastFrom: number | null;
  lastTo: number | null;
  lastCaptures: number[];
  moves: number;
  /** 距离上一次吃子 / 升王的半步数，用来判和。 */
  quiet: number;
  over: boolean;
  winner: Side | null;
  reason: OverReason | null;
};

const SIZE = 8;
const CELLS = SIZE * SIZE;
const HUMAN_SIDE: Side = 1;
const DRAW_PLIES = 60;
const AI_DELAY = 420;
const BEST_KEY = "paopao-checkers-best-wins";

const AI_LEVELS: Array<{ id: AiLevel; label: string }> = [
  { id: "easy", label: "轻松" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "高手" },
];

const SIDE_LABEL: Record<Side, string> = { 1: "黑方", 2: "白方" };
const SIDE_SHORT: Record<Side, string> = { 1: "黑", 2: "白" };

const BLACK_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, -1],
  [1, 1],
];
const WHITE_DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [-1, 1],
];
const ALL_DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

function otherSide(side: Side): Side {
  return side === 1 ? 2 : 1;
}

function indexOf(row: number, col: number): number {
  return row * SIZE + col;
}

function rowOf(index: number): number {
  return Math.floor(index / SIZE);
}

function colOf(index: number): number {
  return index % SIZE;
}

function sideOf(piece: number): Side | null {
  if (piece === 0) return null;
  return piece > 0 ? 1 : 2;
}

function isKing(piece: number): boolean {
  return Math.abs(piece) === 2;
}

function promotionRow(side: Side): number {
  return side === 1 ? SIZE - 1 : 0;
}

function pieceCode(side: Side, king: boolean): number {
  const base = side === 1 ? 1 : -1;
  return king ? base * 2 : base;
}

function directionsFor(side: Side, king: boolean): ReadonlyArray<readonly [number, number]> {
  if (king) return ALL_DIRS;
  return side === 1 ? BLACK_DIRS : WHITE_DIRS;
}

function createCheckersState(): CheckersState {
  const board = new Array<number>(CELLS).fill(0);
  for (let row = 0; row < SIZE; row += 1) {
    for (let col = 0; col < SIZE; col += 1) {
      if ((row + col) % 2 !== 1) continue;
      const index = indexOf(row, col);
      if (row <= 2) board[index] = 1;
      else if (row >= SIZE - 3) board[index] = -1;
    }
  }
  return {
    board,
    turn: 1,
    selected: null,
    chain: null,
    lastFrom: null,
    lastTo: null,
    lastCaptures: [],
    moves: 0,
    quiet: 0,
    over: false,
    winner: null,
    reason: null,
  };
}

function countSide(board: Board, side: Side): number {
  let total = 0;
  for (const piece of board) {
    if (sideOf(piece) === side) total += 1;
  }
  return total;
}

/** 从某一格出发、当前能跳的所有单步吃子。 */
function jumpsFrom(board: Board, side: Side, from: number): CheckersStep[] {
  const piece = board[from];
  if (piece === 0 || sideOf(piece) !== side) return [];
  const row = rowOf(from);
  const col = colOf(from);
  const dirs = directionsFor(side, isKing(piece));
  const jumps: CheckersStep[] = [];
  for (const [dr, dc] of dirs) {
    const midRow = row + dr;
    const midCol = col + dc;
    const landRow = row + dr * 2;
    const landCol = col + dc * 2;
    if (landRow < 0 || landRow >= SIZE || landCol < 0 || landCol >= SIZE) {
      continue;
    }
    const mid = indexOf(midRow, midCol);
    const land = indexOf(landRow, landCol);
    if (board[mid] === 0 || sideOf(board[mid]) === side) continue;
    if (board[land] !== 0) continue;
    jumps.push({ from, to: land, captured: mid });
  }
  return jumps;
}

/** 一次完整吃子（可能包含连吃）；遇到升王立即收手。 */
function captureMovesFrom(board: Board, side: Side, from: number): CheckersMove[] {
  const start = board[from];
  if (start === 0 || sideOf(start) !== side) return [];
  const moves: CheckersMove[] = [];

  const walk = (
    work: Board,
    current: number,
    piece: number,
    steps: CheckersStep[],
    captures: number[],
  ) => {
    const jumps = jumpsFrom(work, side, current);
    if (jumps.length === 0) {
      if (steps.length > 0) {
        moves.push({
          from,
          to: steps[steps.length - 1].to,
          captures,
          steps,
          promoted: false,
        });
      }
      return;
    }
    for (const jump of jumps) {
      const next = work.slice();
      const promotedNow =
        !isKing(piece) && rowOf(jump.to) === promotionRow(side);
      next[jump.from] = 0;
      next[jump.captured] = 0;
      next[jump.to] = promotedNow ? pieceCode(side, true) : piece;
      const nextSteps = [...steps, jump];
      const nextCaptures = [...captures, jump.captured];
      if (promotedNow) {
        moves.push({
          from,
          to: jump.to,
          captures: nextCaptures,
          steps: nextSteps,
          promoted: true,
        });
        continue;
      }
      walk(next, jump.to, piece, nextSteps, nextCaptures);
    }
  };

  walk(board, from, start, [], []);
  return moves;
}

function quietMoves(board: Board, side: Side): CheckersMove[] {
  const moves: CheckersMove[] = [];
  for (let index = 0; index < CELLS; index += 1) {
    const piece = board[index];
    if (piece === 0 || sideOf(piece) !== side) continue;
    const row = rowOf(index);
    const col = colOf(index);
    for (const [dr, dc] of directionsFor(side, isKing(piece))) {
      const landRow = row + dr;
      const landCol = col + dc;
      if (landRow < 0 || landRow >= SIZE || landCol < 0 || landCol >= SIZE) {
        continue;
      }
      const land = indexOf(landRow, landCol);
      if (board[land] !== 0) continue;
      moves.push({
        from: index,
        to: land,
        captures: [],
        steps: [],
        promoted: !isKing(piece) && landRow === promotionRow(side),
      });
    }
  }
  return moves;
}

/**
 * 有吃必吃：只要能吃，就只返回吃子路线；没有吃子时才返回普通斜走。
 */
function legalCheckersMoves(board: Board, side: Side): CheckersMove[] {
  const captures: CheckersMove[] = [];
  for (let index = 0; index < CELLS; index += 1) {
    if (sideOf(board[index]) !== side) continue;
    captures.push(...captureMovesFrom(board, side, index));
  }
  return captures.length > 0 ? captures : quietMoves(board, side);
}

function applyCheckersMove(board: Board, move: CheckersMove): Board {
  const next = board.slice();
  const piece = next[move.from];
  next[move.from] = 0;
  for (const captured of move.captures) next[captured] = 0;
  next[move.to] = move.promoted ? (piece > 0 ? 2 : -2) : piece;
  return next;
}

/** 人类每次只走一步；吃子时若还能继续吃，就保持选中。 */
function stepTarget(move: CheckersMove): number {
  return move.steps.length > 0 ? move.steps[0].to : move.to;
}

function evaluateBoard(board: Board): number {
  let black = 0;
  let white = 0;
  for (let index = 0; index < CELLS; index += 1) {
    const piece = board[index];
    if (piece === 0) continue;
    const side: Side = piece > 0 ? 1 : 2;
    const king = isKing(piece);
    const row = rowOf(index);
    const col = colOf(index);
    const advance = side === 1 ? row : SIZE - 1 - row;
    const edge = Math.min(col, SIZE - 1 - col);
    const value = (king ? 180 : 100) + (king ? 0 : advance * 5) + edge * 2;
    if (side === 1) black += value;
    else white += value;
  }
  return black - white;
}

function searchCheckers(
  board: Board,
  side: Side,
  depth: number,
  alpha: number,
  beta: number,
): number {
  const options = legalCheckersMoves(board, side);
  if (options.length === 0) {
    // 无棋可走的一方判负；depth 越浅说明越快结束，给一点速度奖励。
    return side === 1 ? -100000 - depth : 100000 + depth;
  }
  if (depth <= 0) return evaluateBoard(board);
  const ordered = [...options].sort(
    (left, right) => right.captures.length - left.captures.length,
  );
  if (side === 1) {
    let best = Number.NEGATIVE_INFINITY;
    for (const option of ordered) {
      const score = searchCheckers(
        applyCheckersMove(board, option),
        2,
        depth - 1,
        alpha,
        beta,
      );
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }
  let worst = Number.POSITIVE_INFINITY;
  for (const option of ordered) {
    const score = searchCheckers(
      applyCheckersMove(board, option),
      1,
      depth - 1,
      alpha,
      beta,
    );
    if (score < worst) worst = score;
    if (worst < beta) beta = worst;
    if (alpha >= beta) break;
  }
  return worst;
}

function chooseCheckersAiMove(
  board: Board,
  side: Side,
  level: AiLevel,
): CheckersMove | null {
  const options = legalCheckersMoves(board, side);
  if (options.length === 0) return null;
  if (level === "easy") {
    return options[Math.floor(Math.random() * options.length)];
  }

  if (level === "normal") {
    let best = options[0];
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const option of options) {
      const next = applyCheckersMove(board, option);
      const counters = legalCheckersMoves(next, otherSide(side));
      let score = side === 1 ? evaluateBoard(next) : -evaluateBoard(next);
      let threat = 0;
      for (const counter of counters) {
        threat = Math.max(threat, counter.captures.length * 14);
      }
      score -= threat;
      if (counters.length === 0) score += 5000;
      score += Math.random() * 0.4;
      if (score > bestScore) {
        bestScore = score;
        best = option;
      }
    }
    return best;
  }

  const ordered = [...options].sort(
    (left, right) => right.captures.length - left.captures.length,
  );
  let best = ordered[0];
  let bestScore =
    side === 1 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  for (const option of ordered) {
    const score = searchCheckers(
      applyCheckersMove(board, option),
      otherSide(side),
      3,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    );
    if (side === 1 ? score > bestScore : score < bestScore) {
      bestScore = score;
      best = option;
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

function reasonText(reason: OverReason | null): string {
  switch (reason) {
    case "no-moves":
      return "对方无棋可走";
    case "no-pieces":
      return "吃光对方棋子";
    case "resign":
      return "认输";
    case "draw":
      return `${DRAW_PLIES} 步无吃子，判和`;
    default:
      return "对局结束";
  }
}

export function CheckersGame({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [mode, setMode] = useState<Mode>("ai");
  const [aiLevel, setAiLevel] = useState<AiLevel>("normal");
  const [state, setState] = useState<CheckersState>(createCheckersState);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [bestWins, setBestWins] = useState(readBestWins);

  const stateRef = useRef(state);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const bestWinsRef = useRef(bestWins);

  stateRef.current = state;

  const commit = useCallback((next: CheckersState) => {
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
    (finalState: CheckersState, winner: Side | null, reason: OverReason) => {
      if (reportedRef.current) return;
      reportedRef.current = true;
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : 0;
      const blackCount = countSide(finalState.board, 1);
      const whiteCount = countSide(finalState.board, 2);
      const detail = `${finalState.moves} 步 · 黑 ${blackCount} 子 / 白 ${whiteCount} 子 · ${reasonText(
        reason,
      )}`;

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
          winner === null
            ? `和棋 · ${reasonText(reason)}`
            : `${SIDE_LABEL[winner]}获胜 · ${reasonText(reason)}`,
        );
        return;
      }

      const result =
        winner === null ? "draw" : winner === HUMAN_SIDE ? "win" : "loss";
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
        onNotice(`你赢了电脑！${reasonText(reason)}`);
      } else if (result === "loss") {
        onNotice(`电脑赢了这一局 · ${reasonText(reason)}`);
      } else {
        onNotice(`和棋 · ${reasonText(reason)}`);
      }
    },
    [game.id, mode, onNotice, onResult, rememberWin],
  );

  const endGame = useCallback(
    (board: Board, winner: Side | null, reason: OverReason, moves: number) => {
      const current = stateRef.current;
      const finalState: CheckersState = {
        ...current,
        board,
        selected: null,
        chain: null,
        moves,
        over: true,
        winner,
        reason,
      };
      aiTokenRef.current += 1;
      setThinking(false);
      commit(finalState);
      reportResult(finalState, winner, reason);
    },
    [commit, reportResult],
  );

  const settleTurn = useCallback(
    (
      mover: Side,
      board: Board,
      last: { from: number; to: number; captures: number[] },
      progress: boolean,
      moves: number,
    ) => {
      const current = stateRef.current;
      const opponent = otherSide(mover);
      const opponentOptions = legalCheckersMoves(board, opponent);
      if (countSide(board, opponent) === 0) {
        endGame(board, mover, "no-pieces", moves);
        return;
      }
      if (opponentOptions.length === 0) {
        endGame(board, mover, "no-moves", moves);
        return;
      }
      const quiet = progress ? 0 : current.quiet + 1;
      if (quiet >= DRAW_PLIES) {
        endGame(board, null, "draw", moves);
        return;
      }
      commit({
        ...current,
        board,
        turn: opponent,
        selected: null,
        chain: null,
        lastFrom: last.from,
        lastTo: last.to,
        lastCaptures: last.captures,
        moves,
        quiet,
      });
    },
    [commit, endGame],
  );

  const resetGame = useCallback(() => {
    aiTokenRef.current += 1;
    const fresh = createCheckersState();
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

  const options = useMemo(
    () => (state.over ? [] : legalCheckersMoves(state.board, state.turn)),
    [state.board, state.over, state.turn],
  );

  const activeFrom = state.chain ?? state.selected;
  const canInteract =
    !state.over && (mode === "local" || state.turn === HUMAN_SIDE);

  const movable = useMemo(
    () => new Set(options.map((option) => option.from)),
    [options],
  );

  const targets = useMemo(() => {
    const set = new Set<number>();
    if (activeFrom === null) return set;
    for (const option of options) {
      if (option.from === activeFrom) set.add(stepTarget(option));
    }
    return set;
  }, [activeFrom, options]);

  const captureTargets = useMemo(() => {
    const set = new Set<number>();
    if (activeFrom === null) return set;
    for (const option of options) {
      if (option.from === activeFrom && option.captures.length > 0) {
        set.add(stepTarget(option));
      }
    }
    return set;
  }, [activeFrom, options]);

  const playHumanMove = useCallback(
    (current: CheckersState, move: CheckersMove) => {
      if (current.over) return;
      if (move.steps.length === 0) {
        const board = current.board.slice();
        const piece = board[move.from];
        board[move.from] = 0;
        board[move.to] = move.promoted ? (piece > 0 ? 2 : -2) : piece;
        if (startedAtRef.current === null) {
          startedAtRef.current = Date.now();
        }
        settleTurn(
          current.turn,
          board,
          { from: move.from, to: move.to, captures: [] },
          move.promoted,
          current.moves + 1,
        );
        return;
      }

      const step = move.steps[0];
      const board = current.board.slice();
      const piece = board[step.from];
      board[step.from] = 0;
      board[step.captured] = 0;
      const promoting =
        !isKing(piece) && rowOf(step.to) === promotionRow(current.turn);
      board[step.to] = promoting ? (piece > 0 ? 2 : -2) : piece;
      if (startedAtRef.current === null) {
        startedAtRef.current = Date.now();
      }

      const more = promoting ? [] : jumpsFrom(board, current.turn, step.to);
      if (more.length > 0) {
        commit({
          ...current,
          board,
          selected: step.to,
          chain: step.to,
          lastFrom: step.from,
          lastTo: step.to,
          lastCaptures: [step.captured],
          moves: current.moves + 1,
        });
        return;
      }
      settleTurn(
        current.turn,
        board,
        { from: step.from, to: step.to, captures: [step.captured] },
        true,
        current.moves + 1,
      );
    },
    [commit, settleTurn],
  );

  const handleSquare = (index: number) => {
    const current = stateRef.current;
    if (current.over) return;
    if (!canInteract) return;
    if (mode === "ai" && current.turn !== HUMAN_SIDE) return;

    const available = legalCheckersMoves(current.board, current.turn);
    const sources = new Set(available.map((option) => option.from));

    if (current.chain !== null) {
      if (index === current.chain) return;
      const move = available.find(
        (option) =>
          option.from === current.chain && stepTarget(option) === index,
      );
      if (move) playHumanMove(current, move);
      return;
    }

    if (current.selected !== null) {
      if (index === current.selected) {
        commit({ ...current, selected: null });
        return;
      }
      const move = available.find(
        (option) =>
          option.from === current.selected && stepTarget(option) === index,
      );
      if (move) {
        playHumanMove(current, move);
        return;
      }
      if (sideOf(current.board[index]) === current.turn && sources.has(index)) {
        commit({ ...current, selected: index });
      }
      return;
    }

    if (sideOf(current.board[index]) === current.turn && sources.has(index)) {
      commit({ ...current, selected: index });
    }
  };

  const resign = () => {
    const current = stateRef.current;
    if (current.over) return;
    const loser = mode === "ai" ? HUMAN_SIDE : current.turn;
    endGame(current.board, otherSide(loser), "resign", current.moves);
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

  // 人机：轮到电脑时先亮“思考中”，再在定时器里走完整的吃子链。
  useEffect(() => {
    if (mode !== "ai" || state.over || state.turn === HUMAN_SIDE) return;
    if (state.chain !== null) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const current = stateRef.current;
      if (current.over || current.turn === HUMAN_SIDE) {
        setThinking(false);
        return;
      }
      const move = chooseCheckersAiMove(current.board, current.turn, aiLevel);
      setThinking(false);
      if (!move) return;
      if (startedAtRef.current === null) {
        startedAtRef.current = Date.now();
      }
      const board = applyCheckersMove(current.board, move);
      settleTurn(
        current.turn,
        board,
        { from: move.from, to: move.to, captures: move.captures },
        move.captures.length > 0 || move.promoted,
        current.moves + 1,
      );
    }, AI_DELAY);
    return () => window.clearTimeout(timer);
  }, [aiLevel, mode, settleTurn, state]);

  const blackCount = countSide(state.board, 1);
  const whiteCount = countSide(state.board, 2);
  const statVariant = stat?.variants.find((item) => item.variant === "classic");
  const statWins = statVariant?.wins ?? 0;
  const statPlays = statVariant?.plays ?? 0;

  const mustCapture = options.some((option) => option.captures.length > 0);
  const lastCaptured = new Set(state.lastCaptures);

  const statusText = (() => {
    if (state.over) {
      if (state.winner === null) return `和棋 · ${reasonText(state.reason)}`;
      if (mode === "ai") {
        return state.winner === HUMAN_SIDE ? "你赢了！" : "电脑赢了";
      }
      return `${SIDE_LABEL[state.winner]}获胜 · ${reasonText(state.reason)}`;
    }
    if (state.chain !== null) return "连吃中，继续点亮起的格子";
    if (mode === "ai" && state.turn !== HUMAN_SIDE) return "电脑思考中…";
    if (state.selected !== null) return "点亮的格子可以走";
    if (mustCapture) return "有子可吃，先吃子";
    return mode === "ai" ? "轮到你走棋" : `${SIDE_LABEL[state.turn]}走棋`;
  })();

  const metaText = `${state.moves} 步 · ${formatClock(elapsed)} · 黑 ${blackCount} / 白 ${whiteCount} 子${
    mode === "ai" ? " · 你执黑" : " · 同屏轮流"
  }`;

  const badgeSide = state.winner ?? state.turn;
  const badgeText = state.over
    ? state.winner === null
      ? "🤝"
      : SIDE_SHORT[state.winner]
    : SIDE_SHORT[state.turn];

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

  return (
    <div
      className="duo-game duo-game--checkers"
      data-testid="checkers-game"
    >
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
            onClick={resign}
            disabled={state.over}
            title="认输后本局判负"
          >
            <Icon name="flag" size={14} />
            认输
          </button>
          <button
            type="button"
            className="duo-btn"
            data-testid="checkers-restart"
            onClick={resetGame}
          >
            <Icon name="refresh" size={14} />
            重开
          </button>
        </div>
      </div>

      <div
        className={`duo-status${state.over ? " duo-status--over" : ""}`}
        data-testid="checkers-status"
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

      <div className="duo-stage">
        <div className="duo-board-shell">
          <div className="duo-checkers-frame">
            <div
              className="duo-checkers-board"
              data-testid="checkers-board"
              role="grid"
              aria-label={`国际跳棋棋盘，8 × 8。${statusText}`}
            >
              {Array.from({ length: CELLS }).map((_, index) => {
                const row = rowOf(index);
                const col = colOf(index);
                const dark = (row + col) % 2 === 1;
                if (!dark) {
                  return (
                    <span
                      key={index}
                      className="duo-sq duo-sq--light"
                      aria-hidden="true"
                    />
                  );
                }
                const piece = state.board[index];
                const side = sideOf(piece);
                const isSelected =
                  state.selected === index || state.chain === index;
                const isTarget = targets.has(index);
                const isCapture = isTarget && captureTargets.has(index);
                const isLastTo = state.lastTo === index;
                const isLastFrom = state.lastFrom === index;
                const isMovable =
                  canInteract && movable.has(index) && !isSelected;
                const label = (() => {
                  const base =
                    side === null
                      ? `第 ${row + 1} 行第 ${col + 1} 列空格`
                      : `第 ${row + 1} 行第 ${col + 1} 列，${
                          SIDE_LABEL[side]
                        }${isKing(piece) ? "王" : "棋子"}`;
                  if (isCapture) return `${base}，可以跳过去吃掉`;
                  if (isTarget) return `${base}，可以走到这里`;
                  if (isMovable) return `${base}，可以选中`;
                  return base;
                })();
                return (
                  <button
                    key={index}
                    type="button"
                    className={[
                      "duo-sq",
                      "duo-sq--dark",
                      isSelected ? "duo-sq--sel" : "",
                      isTarget ? "duo-sq--target" : "",
                      isLastTo ? "duo-sq--last" : "",
                      isLastFrom ? "duo-sq--from" : "",
                      isMovable ? "duo-sq--movable" : "",
                      lastCaptured.has(index) ? "duo-sq--captured" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => handleSquare(index)}
                    aria-label={label}
                    aria-disabled={!canInteract}
                  >
                    {piece !== 0 ? (
                      <span
                        className={`duo-piece duo-piece--${
                          side === 2 ? "white" : "black"
                        }${isKing(piece) ? " duo-piece--king" : ""}`}
                        aria-hidden="true"
                      >
                        {isKing(piece) ? (
                          <span className="duo-piece-crown">♛</span>
                        ) : null}
                      </span>
                    ) : null}
                    {isTarget && !isCapture ? (
                      <span className="duo-target-dot" aria-hidden="true" />
                    ) : null}
                    {isCapture ? (
                      <span className="duo-target-ring" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="duo-overlay"
            data-testid="checkers-win"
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
              <small className="duo-overlay-sub">
                {reasonText(state.reason)} · 黑 {blackCount} 子 / 白 {whiteCount}{" "}
                子 · {state.moves} 步
              </small>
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
          黑方先行，只能斜走一格；有子可吃时必须吃，并可以连续跳吃；走到底线升王，
          王可以后退但仍只走一格；升王的那一步结束本回合。对方棋子被吃光或无棋可走
          即判负，{DRAW_PLIES} 步无吃子判和。
        </span>
      </p>
    </div>
  );
}
