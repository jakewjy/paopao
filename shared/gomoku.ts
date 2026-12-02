/**
 * 五子棋：15 × 15 棋盘、谁先连成五颗谁赢。
 *
 * 前后端共用这份规则，服务端只接受合法落子；AI 也直接跑在这里，
 * 客户端不需要额外请求就能和电脑下棋。
 */

export const GOMOKU_SIZE = 15;
export const GOMOKU_CELLS = GOMOKU_SIZE * GOMOKU_SIZE;
export const GOMOKU_WIN = 5;

export type GomokuStone = 1 | 2;
export type GomokuCell = 0 | GomokuStone;
export type GomokuBoard = GomokuCell[];

export type GomokuWin = {
  stone: GomokuStone;
  /** 连成五颗的格子下标，用来在棋盘上描出胜利线。 */
  line: number[];
};

export type GomokuAiLevel = "easy" | "normal" | "hard";

/** 棋盘中心的交叉点，AI 的开局落在这里。 */
export const GOMOKU_CENTER = Math.floor(GOMOKU_CELLS / 2);

export function createGomokuBoard(): GomokuBoard {
  return new Array<GomokuCell>(GOMOKU_CELLS).fill(0);
}

export function gomokuIndex(row: number, col: number): number {
  return row * GOMOKU_SIZE + col;
}

export function gomokuRowCol(index: number): { row: number; col: number } {
  return {
    row: Math.floor(index / GOMOKU_SIZE),
    col: index % GOMOKU_SIZE,
  };
}

export function gomokuStoneAt(board: GomokuBoard, index: number): GomokuCell {
  return board[index] ?? 0;
}

export function otherGomokuStone(stone: GomokuStone): GomokuStone {
  return stone === 1 ? 2 : 1;
}

/**
 * 落子并返回新棋盘；位置被占、越界或者颜色不合法时返回 null，
 * 服务端拿它做最后一道校验。
 */
export function placeGomokuStone(
  board: GomokuBoard,
  index: number,
  stone: GomokuStone,
): GomokuBoard | null {
  if (!Number.isInteger(index) || index < 0 || index >= GOMOKU_CELLS) return null;
  if (board[index] !== 0) return null;
  const next = board.slice() as GomokuBoard;
  next[index] = stone;
  return next;
}

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function runLength(
  board: GomokuBoard,
  index: number,
  stone: GomokuStone,
  dr: number,
  dc: number,
): { count: number; line: number[] } {
  const { row, col } = gomokuRowCol(index);
  const line = [index];
  let count = 1;
  for (const sign of [1, -1] as const) {
    let r = row + dr * sign;
    let c = col + dc * sign;
    while (
      r >= 0 &&
      r < GOMOKU_SIZE &&
      c >= 0 &&
      c < GOMOKU_SIZE &&
      board[gomokuIndex(r, c)] === stone
    ) {
      const cell = gomokuIndex(r, c);
      if (sign === 1) line.push(cell);
      else line.unshift(cell);
      count += 1;
      r += dr * sign;
      c += dc * sign;
    }
  }
  return { count, line };
}

/** 检查最后一手是否让某个颜色连成五颗。 */
export function findGomokuWin(
  board: GomokuBoard,
  lastIndex: number,
): GomokuWin | null {
  const stone = board[lastIndex];
  if (stone !== 1 && stone !== 2) return null;
  for (const [dr, dc] of DIRECTIONS) {
    const { count, line } = runLength(board, lastIndex, stone, dr, dc);
    if (count >= GOMOKU_WIN) {
      // 长连也只取包含最后一手的五颗，方便画胜利线。
      const position = line.indexOf(lastIndex);
      const start = Math.max(
        0,
        Math.min(line.length - GOMOKU_WIN, position - 2),
      );
      return { stone, line: line.slice(start, start + GOMOKU_WIN) };
    }
  }
  return null;
}

/** 全盘扫一遍，用于服务端恢复房间或校验客户端提交的终局。 */
export function scanGomokuBoard(board: GomokuBoard): GomokuWin | null {
  for (let index = 0; index < GOMOKU_CELLS; index += 1) {
    const cell = board[index];
    if (cell !== 1 && cell !== 2) continue;
    const { row, col } = gomokuRowCol(index);
    for (const [dr, dc] of DIRECTIONS) {
      // 只从连线的起点开始数，避免同一段被重复计算。
      const prevRow = row - dr;
      const prevCol = col - dc;
      if (
        prevRow >= 0 &&
        prevRow < GOMOKU_SIZE &&
        prevCol >= 0 &&
        prevCol < GOMOKU_SIZE &&
        board[gomokuIndex(prevRow, prevCol)] === cell
      ) {
        continue;
      }
      const { count, line } = runLength(board, index, cell, dr, dc);
      if (count >= GOMOKU_WIN) return { stone: cell, line: line.slice(0, 5) };
    }
  }
  return null;
}

export function isGomokuFull(board: GomokuBoard): boolean {
  return board.every((cell) => cell !== 0);
}

export function isEmptyGomokuBoard(board: GomokuBoard): boolean {
  return board.every((cell) => cell === 0);
}

// ---------- AI ----------

/**
 * 单点的进攻分：按四个方向上自己的连子长度和两头是否空着打分。
 * 开放的三、四比封闭的威胁大得多，这是五子棋最核心的判断。
 */
function shapeScore(count: number, openEnds: number): number {
  if (count >= GOMOKU_WIN) return 10_000_000;
  if (count === 4) return openEnds >= 2 ? 600_000 : openEnds === 1 ? 60_000 : 0;
  if (count === 3) return openEnds >= 2 ? 18_000 : openEnds === 1 ? 1_600 : 0;
  if (count === 2) return openEnds >= 2 ? 700 : openEnds === 1 ? 90 : 0;
  if (count === 1) return openEnds >= 2 ? 30 : openEnds === 1 ? 6 : 0;
  return 0;
}

/** 假设在空位放一颗子，计算它四个方向形成的形状总分。 */
function pointScore(
  board: GomokuBoard,
  index: number,
  stone: GomokuStone,
): number {
  const { row, col } = gomokuRowCol(index);
  let total = 0;
  for (const [dr, dc] of DIRECTIONS) {
    let count = 1;
    let openEnds = 0;
    for (const sign of [1, -1] as const) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (
        r >= 0 &&
        r < GOMOKU_SIZE &&
        c >= 0 &&
        c < GOMOKU_SIZE &&
        board[gomokuIndex(r, c)] === stone
      ) {
        count += 1;
        r += dr * sign;
        c += dc * sign;
      }
      if (r >= 0 && r < GOMOKU_SIZE && c >= 0 && c < GOMOKU_SIZE) {
        if (board[gomokuIndex(r, c)] === 0) openEnds += 1;
      }
    }
    total += shapeScore(count, openEnds);
  }
  return total;
}

/** 只考虑已有棋子周围两格内的空位，空盘则下天元。 */
function candidateMoves(board: GomokuBoard): number[] {
  const result: number[] = [];
  if (isEmptyGomokuBoard(board)) return [GOMOKU_CENTER];
  for (let row = 0; row < GOMOKU_SIZE; row += 1) {
    for (let col = 0; col < GOMOKU_SIZE; col += 1) {
      const index = gomokuIndex(row, col);
      if (board[index] !== 0) continue;
      let near = false;
      for (let dr = -2; dr <= 2 && !near; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || r >= GOMOKU_SIZE || c < 0 || c >= GOMOKU_SIZE) continue;
          if (board[gomokuIndex(r, c)] !== 0) {
            near = true;
            break;
          }
        }
      }
      if (near) result.push(index);
    }
  }
  return result;
}

function pickFromTop(scored: Array<{ index: number; score: number }>, top: number): number {
  scored.sort((a, b) => b.score - a.score);
  const slice = scored.slice(0, Math.max(1, Math.min(top, scored.length)));
  return slice[Math.floor(Math.random() * slice.length)].index;
}

/**
 * AI 落子：先看自己能不能赢，再堵对手的五连，然后按攻防综合分选点。
 * easy 会在前几名里随机，给新手留空间；hard 基本只挑最优解。
 */
export function gomokuAiMove(
  board: GomokuBoard,
  stone: GomokuStone,
  level: GomokuAiLevel = "normal",
): number {
  const candidates = candidateMoves(board);
  if (candidates.length === 0) return -1;

  const me = stone;
  const foe = otherGomokuStone(stone);

  // 自己能连五就直接赢。
  for (const index of candidates) {
    const next = placeGomokuStone(board, index, me);
    if (next && findGomokuWin(next, index)) return index;
  }
  // 对手下一手能连五，必须堵。
  for (const index of candidates) {
    const next = placeGomokuStone(board, index, foe);
    if (next && findGomokuWin(next, index)) return index;
  }

  const top = level === "easy" ? 6 : level === "normal" ? 3 : 1;
  const scored = candidates.map((index) => {
    const attack = pointScore(board, index, me);
    const defend = pointScore(board, index, foe);
    const { row, col } = gomokuRowCol(index);
    const centerBias = Math.max(
      0,
      40 - Math.abs(row - (GOMOKU_SIZE - 1) / 2) - Math.abs(col - (GOMOKU_SIZE - 1) / 2),
    );
    // 防守权重略低于进攻：能做出自己的四连时不用急着堵对方的三。
    const score = attack + defend * (level === "easy" ? 0.72 : 0.88) + centerBias;
    return { index, score };
  });

  return pickFromTop(scored, top);
}
