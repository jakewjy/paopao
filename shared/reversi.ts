/**
 * 黑白棋（Reversi / Othello）：8 × 8，夹住对方棋子就翻面，终局棋子多者胜。
 *
 * 前后端共用。规则里包含「无子可下自动跳过」和终局判定；
 * 服务端只接受当前行棋方的合法落点，联机时客户端不能跳过校验。
 */

export const REVERSI_SIZE = 8;
export const REVERSI_CELLS = REVERSI_SIZE * REVERSI_SIZE;

export type ReversiStone = 1 | 2;
export type ReversiCell = 0 | ReversiStone;
export type ReversiBoard = ReversiCell[];

export type ReversiState = {
  board: ReversiBoard;
  turn: ReversiStone;
  /** 连续自动跳过的次数；连续两次仍无棋可下即终局。 */
  passes: number;
  moves: number;
};

export type ReversiStatus = {
  over: boolean;
  winner: ReversiStone | null;
  reason: "most-discs" | "draw" | null;
  black: number;
  white: number;
  /** 当前行棋方无可落子、自动跳过。 */
  currentPassed: boolean;
};

export type ReversiAiLevel = "easy" | "normal" | "hard";

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function reversiIndex(row: number, col: number): number {
  return row * REVERSI_SIZE + col;
}

export function reversiRowCol(index: number): { row: number; col: number } {
  return {
    row: Math.floor(index / REVERSI_SIZE),
    col: index % REVERSI_SIZE,
  };
}

export function otherReversiStone(stone: ReversiStone): ReversiStone {
  return stone === 1 ? 2 : 1;
}

export function createReversiState(): ReversiState {
  const board = new Array<ReversiCell>(REVERSI_CELLS).fill(0);
  // d4 白、e4 黑、d5 黑、e5 白；row 0 在棋盘顶部。
  board[reversiIndex(3, 3)] = 2;
  board[reversiIndex(3, 4)] = 1;
  board[reversiIndex(4, 3)] = 1;
  board[reversiIndex(4, 4)] = 2;
  return { board, turn: 1, passes: 0, moves: 0 };
}

/** 在某个空位落子能翻掉的所有棋子；返回空数组表示不是合法落点。 */
export function reversiFlips(
  board: ReversiBoard,
  index: number,
  stone: ReversiStone,
): number[] {
  if (!Number.isInteger(index) || index < 0 || index >= REVERSI_CELLS) {
    return [];
  }
  if (board[index] !== 0) return [];
  const { row, col } = reversiRowCol(index);
  const foe = otherReversiStone(stone);
  const flips: number[] = [];

  for (const [dr, dc] of DIRECTIONS) {
    const line: number[] = [];
    let r = row + dr;
    let c = col + dc;
    while (
      r >= 0 &&
      r < REVERSI_SIZE &&
      c >= 0 &&
      c < REVERSI_SIZE
    ) {
      const cell = board[reversiIndex(r, c)];
      if (cell === foe) {
        line.push(reversiIndex(r, c));
      } else if (cell === stone) {
        flips.push(...line);
        break;
      } else {
        break;
      }
      r += dr;
      c += dc;
    }
  }
  return flips;
}

export function legalReversiMoves(
  board: ReversiBoard,
  stone: ReversiStone,
): number[] {
  const moves: number[] = [];
  for (let index = 0; index < REVERSI_CELLS; index += 1) {
    if (board[index] !== 0) continue;
    if (reversiFlips(board, index, stone).length > 0) moves.push(index);
  }
  return moves;
}

/**
 * 落子并处理「对方无子可下 → 自己继续下」的自动跳过。
 * 非法落点返回 null。
 */
export function applyReversiMove(
  state: ReversiState,
  index: number,
): ReversiState | null {
  const stone = state.turn;
  const flips = reversiFlips(state.board, index, stone);
  if (!flips.length) return null;
  const board = state.board.slice() as ReversiBoard;
  board[index] = stone;
  for (const cell of flips) board[cell] = stone;

  const foe = otherReversiStone(stone);
  let turn = foe;
  let passes = 0;
  if (legalReversiMoves(board, foe).length === 0) {
    if (legalReversiMoves(board, stone).length > 0) {
      // 对方没得下，自己继续；passes 用来给 UI 提示。
      turn = stone;
      passes = 1;
    } else {
      // 双方都没得下，棋局结束。
      passes = 2;
    }
  }

  return { board, turn, passes, moves: state.moves + 1 };
}

export function reversiScores(board: ReversiBoard): {
  black: number;
  white: number;
} {
  let black = 0;
  let white = 0;
  for (const cell of board) {
    if (cell === 1) black += 1;
    else if (cell === 2) white += 1;
  }
  return { black, white };
}

export function reversiStatus(state: ReversiState): ReversiStatus {
  const { black, white } = reversiScores(state.board);
  const currentMoves = legalReversiMoves(state.board, state.turn);
  const foeMoves = legalReversiMoves(
    state.board,
    otherReversiStone(state.turn),
  );
  const over = currentMoves.length === 0 && foeMoves.length === 0;
  if (!over) {
    return {
      over: false,
      winner: null,
      reason: null,
      black,
      white,
      currentPassed: currentMoves.length === 0,
    };
  }
  if (black === white) {
    return { over: true, winner: null, reason: "draw", black, white, currentPassed: true };
  }
  return {
    over: true,
    winner: black > white ? 1 : 2,
    reason: "most-discs",
    black,
    white,
    currentPassed: true,
  };
}

// ---------- AI ----------

/** 角最好、角旁边的 X/C 位最差。 */
const POSITION_WEIGHTS = [
  120, -20, 20, 5, 5, 20, -20, 120,
  -20, -40, -5, -5, -5, -5, -40, -20,
  20, -5, 15, 3, 3, 15, -5, 20,
  5, -5, 3, 3, 3, 3, -5, 5,
  5, -5, 3, 3, 3, 3, -5, 5,
  20, -5, 15, 3, 3, 15, -5, 20,
  -20, -40, -5, -5, -5, -5, -40, -20,
  120, -20, 20, 5, 5, 20, -20, 120,
];

function evaluateReversi(state: ReversiState, me: ReversiStone): number {
  const foe = otherReversiStone(me);
  let positional = 0;
  let discs = 0;
  for (let index = 0; index < REVERSI_CELLS; index += 1) {
    const cell = state.board[index];
    if (cell === me) {
      positional += POSITION_WEIGHTS[index];
      discs += 1;
    } else if (cell === foe) {
      positional -= POSITION_WEIGHTS[index];
      discs -= 1;
    }
  }
  const myMoves = legalReversiMoves(state.board, me).length;
  const foeMoves = legalReversiMoves(state.board, foe).length;
  return positional + (myMoves - foeMoves) * 12 + discs * 2;
}

type SearchContext = { deadline: number; aborted: boolean };

function searchReversi(
  state: ReversiState,
  me: ReversiStone,
  depth: number,
  alpha: number,
  beta: number,
  context: SearchContext,
): number {
  if (Date.now() > context.deadline) {
    context.aborted = true;
    return evaluateReversi(state, me);
  }
  const status = reversiStatus(state);
  if (status.over) {
    if (status.winner === null) return 0;
    return status.winner === me ? 1_000_000 + depth : -1_000_000 - depth;
  }
  if (depth <= 0) return evaluateReversi(state, me);

  const moves = legalReversiMoves(state.board, state.turn);
  if (!moves.length) return evaluateReversi(state, me);

  const maximizing = state.turn === me;
  let best = maximizing ? -Infinity : Infinity;
  for (const move of moves) {
    const next = applyReversiMove(state, move);
    if (!next) continue;
    const value = searchReversi(next, me, depth - 1, alpha, beta, context);
    if (maximizing) {
      best = Math.max(best, value);
      alpha = Math.max(alpha, best);
    } else {
      best = Math.min(best, value);
      beta = Math.min(beta, best);
    }
    if (alpha >= beta) break;
    if (context.aborted) break;
  }
  return best === Infinity || best === -Infinity
    ? evaluateReversi(state, me)
    : best;
}

/** 返回 AI 要落的格子；没有合法落点时返回 -1。 */
export function reversiAiMove(
  state: ReversiState,
  level: ReversiAiLevel = "normal",
): number {
  const moves = legalReversiMoves(state.board, state.turn);
  if (!moves.length) return -1;
  const me = state.turn;

  if (level === "easy") {
    return moves[Math.floor(Math.random() * moves.length)];
  }

  if (level === "normal") {
    let best = moves[0];
    let bestScore = -Infinity;
    for (const move of moves) {
      const next = applyReversiMove(state, move);
      if (!next) continue;
      const score =
        evaluateReversi(next, me) + Math.random() * 4;
      if (score > bestScore) {
        bestScore = score;
        best = move;
      }
    }
    return best;
  }

  const context: SearchContext = {
    deadline: Date.now() + 700,
    aborted: false,
  };
  let best = moves[0];
  let bestScore = -Infinity;
  for (const move of moves) {
    const next = applyReversiMove(state, move);
    if (!next) continue;
    const score = searchReversi(
      next,
      me,
      3,
      -Infinity,
      Infinity,
      context,
    );
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
    if (context.aborted) break;
  }
  return best;
}
