/**
 * 井字棋：3 × 3、X 先手、三连获胜。
 *
 * 前后端共用。棋类联机里它是最短的一局，适合「好友邀战」的快速开局；
 * 服务端用这里的实现校验落子和终局，AI 也直接跑在这里。
 */

export const TICTACTOE_SIZE = 3;
export const TICTACTOE_CELLS = TICTACTOE_SIZE * TICTACTOE_SIZE;

export type TicTacToeStone = 1 | 2;
export type TicTacToeCell = 0 | TicTacToeStone;
export type TicTacToeBoard = TicTacToeCell[];

export type TicTacToeWin = {
  stone: TicTacToeStone;
  /** 连成一线三个格子的下标。 */
  line: number[];
};

export type TicTacToeAiLevel = "easy" | "normal" | "hard";

/** 8 条三连线。 */
export const TICTACTOE_LINES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function createTicTacToeBoard(): TicTacToeBoard {
  return new Array<TicTacToeCell>(TICTACTOE_CELLS).fill(0);
}

export function otherTicTacToeStone(stone: TicTacToeStone): TicTacToeStone {
  return stone === 1 ? 2 : 1;
}

export function placeTicTacToe(
  board: TicTacToeBoard,
  index: number,
  stone: TicTacToeStone,
): TicTacToeBoard | null {
  if (!Number.isInteger(index) || index < 0 || index >= TICTACTOE_CELLS) {
    return null;
  }
  if (board[index] !== 0) return null;
  const next = board.slice() as TicTacToeBoard;
  next[index] = stone;
  return next;
}

/** 最后一手是否三连；用于服务端校验和客户端画胜利线。 */
export function findTicTacToeWin(
  board: TicTacToeBoard,
  lastIndex: number,
): TicTacToeWin | null {
  const stone = board[lastIndex];
  if (stone !== 1 && stone !== 2) return null;
  for (const line of TICTACTOE_LINES) {
    if (!line.includes(lastIndex)) continue;
    if (line.every((cell) => board[cell] === stone)) {
      return { stone, line: [...line] };
    }
  }
  return null;
}

export function isTicTacToeFull(board: TicTacToeBoard): boolean {
  return board.every((cell) => cell !== 0);
}

export function ticTacToeEmptyCells(board: TicTacToeBoard): number[] {
  const cells: number[] = [];
  for (let index = 0; index < TICTACTOE_CELLS; index += 1) {
    if (board[index] === 0) cells.push(index);
  }
  return cells;
}

function winnerOnBoard(board: TicTacToeBoard): TicTacToeStone | null {
  for (const line of TICTACTOE_LINES) {
    const [a, b, c] = line;
    if (board[a] !== 0 && board[a] === board[b] && board[a] === board[c]) {
      return board[a] as TicTacToeStone;
    }
  }
  return null;
}

/**
 * 极小化极大搜索。井字棋状态空间很小，hard 直接算到终局，
 * 是「永远不输」的完美 AI；normal 有概率从最优解里挑一个次优走法。
 */
function minimax(
  board: TicTacToeBoard,
  me: TicTacToeStone,
  turn: TicTacToeStone,
  depth: number,
): number {
  const winner = winnerOnBoard(board);
  if (winner === me) return 10 - depth;
  if (winner !== null) return depth - 10;
  if (isTicTacToeFull(board)) return 0;

  const maximizing = turn === me;
  let best = maximizing ? -Infinity : Infinity;
  for (const index of ticTacToeEmptyCells(board)) {
    board[index] = turn;
    const score = minimax(
      board,
      me,
      otherTicTacToeStone(turn),
      depth + 1,
    );
    board[index] = 0;
    best = maximizing ? Math.max(best, score) : Math.min(best, score);
  }
  return best;
}

/** 返回 AI 要落的格子；棋盘已满时返回 -1。 */
export function ticTacToeAiMove(
  board: TicTacToeBoard,
  stone: TicTacToeStone,
  level: TicTacToeAiLevel = "normal",
): number {
  const empty = ticTacToeEmptyCells(board);
  if (!empty.length) return -1;

  if (level === "easy") {
    // 先保证自己能连三/堵对方三连，其余随机，给新手赢的机会。
    for (const index of empty) {
      const next = placeTicTacToe(board, index, stone);
      if (next && findTicTacToeWin(next, index)) return index;
    }
    for (const index of empty) {
      const next = placeTicTacToe(board, index, otherTicTacToeStone(stone));
      if (next && findTicTacToeWin(next, index)) return index;
    }
    return empty[Math.floor(Math.random() * empty.length)];
  }

  const scored: Array<{ index: number; score: number }> = [];
  for (const index of empty) {
    board[index] = stone;
    const score = minimax(board, stone, otherTicTacToeStone(stone), 0);
    board[index] = 0;
    scored.push({ index, score });
  }
  scored.sort((a, b) => b.score - a.score);

  if (level === "normal" && Math.random() < 0.22 && scored.length > 1) {
    // 偶尔在一堆接近最优的解里选一个，避免每局完全一样。
    const pool = scored.filter((item) => item.score >= scored[0].score - 2);
    return pool[Math.floor(Math.random() * pool.length)].index;
  }
  return scored[0].index;
}
