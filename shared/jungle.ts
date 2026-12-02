/**
 * 斗兽棋：7 × 9 棋盘，象狮虎豹狼狗猫鼠八种动物。
 *
 * 规则：
 * - 双方轮流沿上下左右走一格；不能进入自己的兽穴，进入对方兽穴即获胜。
 * - 大象 > 狮子 > 老虎 > 豹 > 狼 > 狗 > 猫 > 老鼠；但老鼠可以吃大象，大象不能吃老鼠。
 * - 只有老鼠能下水；老鼠在水里不能吃岸上的棋子，岸上的棋子也不能吃水里的老鼠。
 * - 狮子和老虎可以横向/纵向跳过整片水域，落点必须是水对面的陆地；水里有老鼠时不能跳。
 * - 对方棋子站在己方陷阱里时战力为 0，任何己方棋子都能吃掉它。
 * - 吃光对方棋子或对方无棋可走也获胜；200 步无吃子判和。
 */

export const JUNGLE_COLS = 7;
export const JUNGLE_ROWS = 9;
export const JUNGLE_CELLS = JUNGLE_COLS * JUNGLE_ROWS;
export const JUNGLE_DRAW_MOVES = 200;

export type JungleSide = 1 | 2;
export type JungleBoard = number[];

export type JungleMove = {
  from: number;
  to: number;
  piece: number;
  capture: number | null;
};

export type JungleState = {
  board: JungleBoard;
  turn: JungleSide;
  winner: JungleSide | null;
  over: boolean;
  reason: string | null;
  moves: number;
  /** 距离上次吃子的步数，用于和棋判定。 */
  quietMoves: number;
  lastMove: { from: number; to: number } | null;
};

export type JungleAiLevel = "easy" | "normal" | "hard";

export const JUNGLE_RANKS = [
  { rank: 1, name: "鼠", glyph: "鼠", value: 1 },
  { rank: 2, name: "猫", glyph: "猫", value: 2 },
  { rank: 3, name: "狗", glyph: "狗", value: 3 },
  { rank: 4, name: "狼", glyph: "狼", value: 4 },
  { rank: 5, name: "豹", glyph: "豹", value: 5 },
  { rank: 6, name: "虎", glyph: "虎", value: 6 },
  { rank: 7, name: "狮", glyph: "狮", value: 7 },
  { rank: 8, name: "象", glyph: "象", value: 8 },
] as const;

export function jungleIndex(row: number, col: number): number {
  return row * JUNGLE_COLS + col;
}

export function jungleRow(index: number): number {
  return Math.floor(index / JUNGLE_COLS);
}

export function jungleCol(index: number): number {
  return index % JUNGLE_COLS;
}

export const JUNGLE_DENS: Record<JungleSide, number> = {
  1: jungleIndex(0, 3),
  2: jungleIndex(8, 3),
};

export const JUNGLE_TRAPS = new Set<number>([
  jungleIndex(0, 2),
  jungleIndex(0, 4),
  jungleIndex(1, 3),
  jungleIndex(8, 2),
  jungleIndex(8, 4),
  jungleIndex(7, 3),
]);

export const JUNGLE_WATER = new Set<number>();
for (let row = 3; row <= 5; row += 1) {
  for (const col of [1, 2, 4, 5]) JUNGLE_WATER.add(jungleIndex(row, col));
}

/** 水面上的格子：仅用于判断老鼠/跳跃。 */
export function isJungleWater(index: number): boolean {
  return JUNGLE_WATER.has(index);
}

export function junglePieceSide(piece: number): JungleSide | null {
  if (piece === 0) return null;
  return piece > 0 ? 1 : 2;
}

export function junglePieceRank(piece: number): number {
  return Math.abs(piece);
}

export function junglePieceName(piece: number): string {
  const rank = junglePieceRank(piece);
  return JUNGLE_RANKS[rank - 1]?.name ?? "";
}

export function createJungleState(): JungleState {
  const board = Array.from({ length: JUNGLE_CELLS }, () => 0);
  const place = (row: number, col: number, piece: number) => {
    board[jungleIndex(row, col)] = piece;
  };
  // 上方黑方：兽穴 (0,3) 两侧各摆一列，鼠在河边中央。
  place(0, 0, 8);
  place(0, 1, 7);
  place(0, 2, 6);
  place(0, 4, 5);
  place(0, 5, 4);
  place(0, 6, 3);
  place(1, 0, 2);
  place(2, 3, 1);
  // 下方白方镜像。
  place(8, 6, -8);
  place(8, 5, -7);
  place(8, 4, -6);
  place(8, 2, -5);
  place(8, 1, -4);
  place(8, 0, -3);
  place(7, 6, -2);
  place(6, 3, -1);
  return {
    board,
    turn: 1,
    winner: null,
    over: false,
    reason: null,
    moves: 0,
    quietMoves: 0,
    lastMove: null,
  };
}

function isWaterNeighborJump(
  from: number,
  to: number,
  board: JungleBoard,
  piece: number,
): boolean {
  const rank = junglePieceRank(piece);
  if (rank !== 6 && rank !== 7) return false;
  const fromRow = jungleRow(from);
  const fromCol = jungleCol(from);
  const toRow = jungleRow(to);
  const toCol = jungleCol(to);
  if (fromRow !== toRow && fromCol !== toCol) return false;
  const dr = Math.sign(toRow - fromRow);
  const dc = Math.sign(toCol - fromCol);
  if (dr === 0 && dc === 0) return false;
  let row = fromRow + dr;
  let col = fromCol + dc;
  let sawWater = false;
  while (row !== toRow || col !== toCol) {
    const index = jungleIndex(row, col);
    if (!isJungleWater(index)) return false;
    sawWater = true;
    if (board[index] !== 0) return false; // 水里有老鼠，不能跳。
    row += dr;
    col += dc;
  }
  if (!sawWater) return false;
  if (isJungleWater(to)) return false;
  // 落点必须是陆地；可以落在空格，也可以吃掉对面的棋子。
  if (board[to] !== 0 && junglePieceSide(board[to]) === junglePieceSide(piece)) {
    return false;
  }
  return true;
}

export function jungleCanCapture(
  attacker: number,
  defender: number,
  attackerWater: boolean,
  defenderWater: boolean,
  defenderInAttackerTrap: boolean,
): boolean {
  if (attacker === 0 || defender === 0) return false;
  const attackerSide = junglePieceSide(attacker)!;
  const defenderSide = junglePieceSide(defender)!;
  if (attackerSide === defenderSide) return false;
  if (attackerWater !== defenderWater) return false; // 水陆之间不能互吃。
  if (defenderInAttackerTrap) return true;
  const attackerRank = junglePieceRank(attacker);
  const defenderRank = junglePieceRank(defender);
  if (attackerRank === 1 && defenderRank === 8) return true; // 鼠吃象。
  if (attackerRank === 8 && defenderRank === 1) return false; // 象不能吃鼠。
  return attackerRank > defenderRank;
}

/** 判断从 from 到 to 是否是一步合法走子（不检查 turn，外层会检查）。 */
export function canJungleMove(
  state: JungleState,
  from: number,
  to: number,
): boolean {
  if (from < 0 || from >= JUNGLE_CELLS || to < 0 || to >= JUNGLE_CELLS) return false;
  if (from === to) return false;
  const piece = state.board[from];
  if (piece === 0 || junglePieceSide(piece) !== state.turn) return false;
  const side = state.turn;
  if (to === JUNGLE_DENS[side]) return false; // 不能进自己的兽穴。
  const fromRow = jungleRow(from);
  const fromCol = jungleCol(from);
  const toRow = jungleRow(to);
  const toCol = jungleCol(to);
  const adjacent = Math.abs(fromRow - toRow) + Math.abs(fromCol - toCol) === 1;
  const jump = isWaterNeighborJump(from, to, state.board, piece);
  if (!adjacent && !jump) return false;
  if (isJungleWater(to) && junglePieceRank(piece) !== 1) return false;
  const target = state.board[to];
  if (target === 0) return true;
  if (junglePieceSide(target) === side) return false;
  // 对方棋子站在己方陷阱上，战力按 0 算。
  const trapOwner = JUNGLE_TRAPS.has(to)
    ? jungleRow(to) === 0
      ? 1
      : 2
    : null;
  const defenderInAttackerTrap = trapOwner === side;
  return jungleCanCapture(
    piece,
    target,
    isJungleWater(from),
    isJungleWater(to),
    defenderInAttackerTrap,
  );
}

export function jungleLegalMoves(state: JungleState): JungleMove[] {
  if (state.over) return [];
  const moves: JungleMove[] = [];
  for (let from = 0; from < JUNGLE_CELLS; from += 1) {
    const piece = state.board[from];
    if (piece === 0 || junglePieceSide(piece) !== state.turn) continue;
    const row = jungleRow(from);
    const col = jungleCol(from);
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const nextRow = row + dr;
      const nextCol = col + dc;
      if (nextRow < 0 || nextRow >= JUNGLE_ROWS) continue;
      if (nextCol < 0 || nextCol >= JUNGLE_COLS) continue;
      const to = jungleIndex(nextRow, nextCol);
      if (canJungleMove(state, from, to)) {
        moves.push({ from, to, piece, capture: state.board[to] || null });
      }
    }
    // 狮/虎跳河：扫描两个方向直到陆地。
    if (junglePieceRank(piece) === 6 || junglePieceRank(piece) === 7) {
      for (const [dr, dc] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        let nextRow = row + dr;
        let nextCol = col + dc;
        let water = false;
        while (
          nextRow >= 0 &&
          nextRow < JUNGLE_ROWS &&
          nextCol >= 0 &&
          nextCol < JUNGLE_COLS &&
          isJungleWater(jungleIndex(nextRow, nextCol))
        ) {
          water = true;
          nextRow += dr;
          nextCol += dc;
        }
        if (!water) continue;
        if (
          nextRow < 0 ||
          nextRow >= JUNGLE_ROWS ||
          nextCol < 0 ||
          nextCol >= JUNGLE_COLS
        ) {
          continue;
        }
        const to = jungleIndex(nextRow, nextCol);
        if (canJungleMove(state, from, to)) {
          moves.push({ from, to, piece, capture: state.board[to] || null });
        }
      }
    }
  }
  return moves;
}

function opponentOf(side: JungleSide): JungleSide {
  return side === 1 ? 2 : 1;
}

export function jungleStatus(state: JungleState): {
  over: boolean;
  winner: JungleSide | null;
  reason: string | null;
} {
  if (state.over) {
    return { over: true, winner: state.winner, reason: state.reason };
  }
  const black = state.board.filter((piece) => piece > 0).length;
  const white = state.board.filter((piece) => piece < 0).length;
  if (black === 0) return { over: true, winner: 2, reason: "all-captured" };
  if (white === 0) return { over: true, winner: 1, reason: "all-captured" };
  if (state.quietMoves >= JUNGLE_DRAW_MOVES) {
    return { over: true, winner: null, reason: "draw" };
  }
  const nextMoves = jungleLegalMoves({ ...state, turn: state.turn });
  if (nextMoves.length === 0) {
    return { over: true, winner: opponentOf(state.turn), reason: "no-moves" };
  }
  return { over: false, winner: null, reason: null };
}

export function applyJungleMove(
  state: JungleState,
  from: number,
  to: number,
): JungleState | null {
  if (state.over) return null;
  if (!canJungleMove(state, from, to)) return null;
  const board = [...state.board];
  const piece = board[from];
  const captured = board[to];
  board[from] = 0;
  board[to] = piece;
  const side = junglePieceSide(piece)!;
  const next: JungleState = {
    ...state,
    board,
    turn: opponentOf(side),
    moves: state.moves + 1,
    quietMoves: captured ? 0 : state.quietMoves + 1,
    lastMove: { from, to },
  };
  // 进入对方兽穴直接获胜。
  if (to === JUNGLE_DENS[opponentOf(side)]) {
    return {
      ...next,
      over: true,
      winner: side,
      reason: "den",
    };
  }
  const status = jungleStatus(next);
  if (status.over) {
    return { ...next, over: true, winner: status.winner, reason: status.reason };
  }
  return next;
}

function evaluateJungle(state: JungleState, side: JungleSide): number {
  let score = 0;
  for (let index = 0; index < JUNGLE_CELLS; index += 1) {
    const piece = state.board[index];
    if (piece === 0) continue;
    const pieceSide = junglePieceSide(piece)!;
    const rank = junglePieceRank(piece);
    const value = rank * 10 + (isJungleWater(index) ? 2 : 0);
    score += pieceSide === side ? value : -value;
    const row = jungleRow(index);
    const col = jungleCol(index);
    const enemyDen = JUNGLE_DENS[opponentOf(side)];
    const denRow = jungleRow(enemyDen);
    const denCol = jungleCol(enemyDen);
    score += (pieceSide === side ? 1 : -1) *
      (14 - Math.abs(row - denRow) - Math.abs(col - denCol)) *
      (rank >= 5 ? 0.6 : 0.2);
  }
  if (state.over) {
    if (state.winner === side) return 1_000_000;
    if (state.winner === opponentOf(side)) return -1_000_000;
  }
  return score;
}

function searchJungle(
  state: JungleState,
  side: JungleSide,
  depth: number,
  alpha: number,
  beta: number,
): number {
  if (state.over || depth <= 0) return evaluateJungle(state, side);
  const moves = jungleLegalMoves(state);
  if (moves.length === 0) {
    return state.turn === side ? -999_999 : 999_999;
  }
  const maximizing = state.turn === side;
  let best = maximizing ? -Infinity : Infinity;
  const ordered = [...moves].sort((a, b) => {
    const captureA = a.capture ? Math.abs(a.capture) : 0;
    const captureB = b.capture ? Math.abs(b.capture) : 0;
    return captureB - captureA;
  });
  for (const move of ordered.slice(0, 24)) {
    const next = applyJungleMove(state, move.from, move.to);
    if (!next) continue;
    const value = searchJungle(next, side, depth - 1, alpha, beta);
    if (maximizing) {
      best = Math.max(best, value);
      alpha = Math.max(alpha, value);
    } else {
      best = Math.min(best, value);
      beta = Math.min(beta, value);
    }
    if (beta <= alpha) break;
  }
  return best;
}

export function jungleAiMove(
  state: JungleState,
  level: JungleAiLevel = "normal",
): JungleMove | null {
  const moves = jungleLegalMoves(state);
  if (!moves.length) return null;
  if (level === "easy") {
    const captures = moves.filter((move) => move.capture !== null);
    const pool = captures.length && Math.random() < 0.5 ? captures : moves;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  const depth = level === "hard" ? 4 : 2;
  const side = state.turn;
  let best: JungleMove | null = null;
  let bestScore = -Infinity;
  for (const move of moves) {
    const next = applyJungleMove(state, move.from, move.to);
    if (!next) continue;
    const score = searchJungle(next, side, depth - 1, -Infinity, Infinity);
    const jitter = level === "normal" ? Math.random() * 4 : 0;
    if (score + jitter > bestScore) {
      bestScore = score + jitter;
      best = move;
    }
  }
  return best;
}
