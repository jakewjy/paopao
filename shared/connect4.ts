/**
 * 四子棋（Connect Four）：7 × 6 竖着落子，横 / 竖 / 斜先连成四颗获胜。
 *
 * 前后端共用。服务端按列校验落子，客户端负责画棋盘和落子动画，
 * AI 用带时间预算的 alpha-beta，不会把页面卡住。
 */

export const CONNECT4_COLS = 7;
export const CONNECT4_ROWS = 6;
export const CONNECT4_CELLS = CONNECT4_COLS * CONNECT4_ROWS;

export type Connect4Stone = 1 | 2;
export type Connect4Cell = 0 | Connect4Stone;
export type Connect4Board = Connect4Cell[];

export type Connect4Drop = {
  board: Connect4Board;
  /** 落下的格子下标（row 0 是棋盘底部）。 */
  index: number;
  row: number;
  col: number;
};

export type Connect4Win = {
  stone: Connect4Stone;
  line: number[];
};

export type Connect4AiLevel = "easy" | "normal" | "hard";

export function createConnect4Board(): Connect4Board {
  return new Array<Connect4Cell>(CONNECT4_CELLS).fill(0);
}

export function connect4Index(row: number, col: number): number {
  return row * CONNECT4_COLS + col;
}

export function connect4RowCol(index: number): { row: number; col: number } {
  return {
    row: Math.floor(index / CONNECT4_COLS),
    col: index % CONNECT4_COLS,
  };
}

export function otherConnect4Stone(stone: Connect4Stone): Connect4Stone {
  return stone === 1 ? 2 : 1;
}

export function connect4ColumnHeight(board: Connect4Board, col: number): number {
  if (col < 0 || col >= CONNECT4_COLS) return CONNECT4_ROWS;
  for (let row = 0; row < CONNECT4_ROWS; row += 1) {
    if (board[connect4Index(row, col)] === 0) return row;
  }
  return CONNECT4_ROWS;
}

export function connect4ValidColumns(board: Connect4Board): number[] {
  const columns: number[] = [];
  for (let col = 0; col < CONNECT4_COLS; col += 1) {
    if (board[connect4Index(CONNECT4_ROWS - 1, col)] === 0) columns.push(col);
  }
  return columns;
}

/** 在某一列落子；列满或越界时返回 null。 */
export function dropConnect4(
  board: Connect4Board,
  col: number,
  stone: Connect4Stone,
): Connect4Drop | null {
  if (!Number.isInteger(col) || col < 0 || col >= CONNECT4_COLS) return null;
  const height = connect4ColumnHeight(board, col);
  if (height >= CONNECT4_ROWS) return null;
  const index = connect4Index(height, col);
  const next = board.slice() as Connect4Board;
  next[index] = stone;
  return { board: next, index, row: height, col };
}

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

export function findConnect4Win(
  board: Connect4Board,
  lastIndex: number,
): Connect4Win | null {
  const stone = board[lastIndex];
  if (stone !== 1 && stone !== 2) return null;
  const { row, col } = connect4RowCol(lastIndex);
  for (const [dr, dc] of DIRECTIONS) {
    const line = [lastIndex];
    for (const sign of [1, -1] as const) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (
        r >= 0 &&
        r < CONNECT4_ROWS &&
        c >= 0 &&
        c < CONNECT4_COLS &&
        board[connect4Index(r, c)] === stone
      ) {
        const cell = connect4Index(r, c);
        if (sign === 1) line.push(cell);
        else line.unshift(cell);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (line.length >= 4) {
      const position = line.indexOf(lastIndex);
      const start = Math.max(0, Math.min(line.length - 4, position - 1));
      return { stone, line: line.slice(start, start + 4) };
    }
  }
  return null;
}

export function isConnect4Full(board: Connect4Board): boolean {
  return connect4ValidColumns(board).length === 0;
}

export function connect4Score(board: Connect4Board): { one: number; two: number } {
  let one = 0;
  let two = 0;
  for (const cell of board) {
    if (cell === 1) one += 1;
    else if (cell === 2) two += 1;
  }
  return { one, two };
}

function windowScore(
  cells: Connect4Cell[],
  stone: Connect4Stone,
  foe: Connect4Stone,
): number {
  const mine = cells.filter((cell) => cell === stone).length;
  const theirs = cells.filter((cell) => cell === foe).length;
  if (mine > 0 && theirs > 0) return 0;
  if (mine === 4) return 100_000;
  if (mine === 3) return 120;
  if (mine === 2) return 12;
  if (mine === 1) return 1;
  if (theirs === 4) return -100_000;
  if (theirs === 3) return -140;
  if (theirs === 2) return -14;
  if (theirs === 1) return -1;
  return 0;
}

function evaluateConnect4(
  board: Connect4Board,
  stone: Connect4Stone,
): number {
  const foe = otherConnect4Stone(stone);
  let score = 0;

  // 中心列更有价值。
  for (let row = 0; row < CONNECT4_ROWS; row += 1) {
    const cell = board[connect4Index(row, 3)];
    if (cell === stone) score += 6;
    else if (cell === foe) score -= 6;
  }

  // 所有横向、纵向、两条斜线的四格窗口。
  for (let row = 0; row < CONNECT4_ROWS; row += 1) {
    for (let col = 0; col < CONNECT4_COLS; col += 1) {
      for (const [dr, dc] of DIRECTIONS) {
        const endRow = row + dr * 3;
        const endCol = col + dc * 3;
        if (
          endRow < 0 ||
          endRow >= CONNECT4_ROWS ||
          endCol < 0 ||
          endCol >= CONNECT4_COLS
        ) {
          continue;
        }
        const cells: Connect4Cell[] = [];
        for (let step = 0; step < 4; step += 1) {
          cells.push(board[connect4Index(row + dr * step, col + dc * step)]);
        }
        score += windowScore(cells, stone, foe);
      }
    }
  }
  return score;
}

type SearchContext = {
  deadline: number;
  aborted: boolean;
};

function searchConnect4(
  board: Connect4Board,
  me: Connect4Stone,
  turn: Connect4Stone,
  depth: number,
  alpha: number,
  beta: number,
  context: SearchContext,
): number {
  if (Date.now() > context.deadline) {
    context.aborted = true;
    return evaluateConnect4(board, me);
  }
  if (depth <= 0) return evaluateConnect4(board, me);

  const maximizing = turn === me;
  const columns = connect4ValidColumns(board);
  let best = maximizing ? -Infinity : Infinity;
  // 中间列优先能更快找到好棋，alpha-beta 剪枝更有效。
  columns.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3));

  for (const col of columns) {
    const drop = dropConnect4(board, col, turn);
    if (!drop) continue;
    const win = findConnect4Win(drop.board, drop.index);
    if (win) {
      const terminal = maximizing ? 1_000_000 - depth : -1_000_000 + depth;
      return terminal;
    }
    const value = searchConnect4(
      drop.board,
      me,
      otherConnect4Stone(turn),
      depth - 1,
      alpha,
      beta,
      context,
    );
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
    ? evaluateConnect4(board, me)
    : best;
}

function pickBestColumn(
  board: Connect4Board,
  stone: Connect4Stone,
  depth: number,
  budgetMs: number,
): number {
  const columns = connect4ValidColumns(board);
  if (!columns.length) return -1;
  const context: SearchContext = {
    deadline: Date.now() + budgetMs,
    aborted: false,
  };

  let bestCol = columns[Math.floor(columns.length / 2)];
  let bestScore = -Infinity;
  const ordered = [...columns].sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3));
  for (const col of ordered) {
    const drop = dropConnect4(board, col, stone);
    if (!drop) continue;
    const win = findConnect4Win(drop.board, drop.index);
    if (win) return col;
    const score = searchConnect4(
      drop.board,
      stone,
      otherConnect4Stone(stone),
      depth - 1,
      -Infinity,
      Infinity,
      context,
    );
    if (score > bestScore) {
      bestScore = score;
      bestCol = col;
    }
    if (context.aborted) break;
  }
  return bestCol;
}

/** 返回 AI 要落的列；没有合法列时返回 -1。 */
export function connect4AiMove(
  board: Connect4Board,
  stone: Connect4Stone,
  level: Connect4AiLevel = "normal",
): number {
  const columns = connect4ValidColumns(board);
  if (!columns.length) return -1;
  const foe = otherConnect4Stone(stone);

  // 能直接赢就直接赢。
  for (const col of columns) {
    const drop = dropConnect4(board, col, stone);
    if (drop && findConnect4Win(drop.board, drop.index)) return col;
  }
  // 对手下一手能赢就先堵。
  for (const col of columns) {
    const drop = dropConnect4(board, col, foe);
    if (drop && findConnect4Win(drop.board, drop.index)) return col;
  }

  if (level === "easy") {
    return columns[Math.floor(Math.random() * columns.length)];
  }
  if (level === "normal") {
    return pickBestColumn(board, stone, 2, 180);
  }
  return pickBestColumn(board, stone, 4, 750);
}
