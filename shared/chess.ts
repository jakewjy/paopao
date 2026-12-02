/**
 * 国际象棋：完整的走子规则 + 一个能陪玩的 AI。
 *
 * 棋盘用长度 64 的数组表示，下标 0 是 a1、7 是 h1、56 是 a8、63 是 h8，
 * 白棋向上（+8）走。前后端共用这份实现：服务端用它校验联机对局里的每一手，
 * 客户端用它渲染可落子提示、棋谱和将杀判定。
 *
 * 支持：王车易位、吃过路兵、兵升变、将军/将杀、逼和、子力不足、
 * 五十回合、三次重复局面。足够覆盖日常对弈，也不依赖任何第三方棋库。
 */

export type ChessColor = "w" | "b";
export type ChessPieceType = "p" | "n" | "b" | "r" | "q" | "k";
export type ChessPromotion = "q" | "r" | "b" | "n";

export type ChessPiece = {
  type: ChessPieceType;
  color: ChessColor;
};

export type ChessBoard = Array<ChessPiece | null>;

export type ChessCastling = {
  /** 白棋短易位（王翼）。 */
  wk: boolean;
  /** 白棋长易位（后翼）。 */
  wq: boolean;
  bk: boolean;
  bq: boolean;
};

export type ChessState = {
  board: ChessBoard;
  turn: ChessColor;
  castling: ChessCastling;
  /** 吃过路兵的目标格；没有时是 null。 */
  ep: number | null;
  /** 距离上一次吃子或兵移动的半回合数，100 即五十回合和棋。 */
  halfmove: number;
  fullmove: number;
  /** 局面摘要历史，用于三次重复判和。 */
  positionLog: string[];
};

export type ChessMove = {
  from: number;
  to: number;
  promotion?: ChessPromotion;
};

export type ChessStatusReason =
  | "checkmate"
  | "stalemate"
  | "insufficient"
  | "fifty-move"
  | "threefold";

export type ChessStatus = {
  over: boolean;
  winner: ChessColor | null;
  reason: ChessStatusReason | null;
  check: boolean;
};

export const CHESS_START_FEN =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export const CHESS_PIECE_VALUE: Record<ChessPieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

/** 棋子字形：黑棋用实心符号，白棋在 CSS 里描边填白。 */
export const CHESS_PIECE_GLYPH: Record<ChessPieceType, string> = {
  k: "♚",
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟",
};

const FILES = "abcdefgh";

export function oppositeChessColor(color: ChessColor): ChessColor {
  return color === "w" ? "b" : "w";
}

function isInside(row: number, col: number): boolean {
  return row >= 0 && row < 8 && col >= 0 && col < 8;
}

export function chessSquare(row: number, col: number): number {
  return row * 8 + col;
}

export function chessRowCol(index: number): { row: number; col: number } {
  return { row: Math.floor(index / 8), col: index % 8 };
}

export function chessSquareName(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index > 63) return "?";
  const { row, col } = chessRowCol(index);
  return `${FILES[col]}${row + 1}`;
}

export function chessSquareFromName(name: string): number | null {
  const match = /^([a-h])([1-8])$/.exec(name.trim().toLowerCase());
  if (!match) return null;
  const col = FILES.indexOf(match[1]);
  const row = Number(match[2]) - 1;
  return chessSquare(row, col);
}

const BACK_RANK: readonly ChessPieceType[] = ["r", "n", "b", "q", "k", "b", "n", "r"];

export function createInitialChessState(): ChessState {
  const board = new Array<ChessPiece | null>(64).fill(null);
  for (let col = 0; col < 8; col += 1) {
    board[col] = { type: BACK_RANK[col], color: "w" };
    board[56 + col] = { type: BACK_RANK[col], color: "b" };
    board[8 + col] = { type: "p", color: "w" };
    board[48 + col] = { type: "p", color: "b" };
  }
  const state: ChessState = {
    board,
    turn: "w",
    castling: { wk: true, wq: true, bk: true, bq: true },
    ep: null,
    halfmove: 0,
    fullmove: 1,
    positionLog: [],
  };
  state.positionLog = [chessPositionKey(state)];
  return state;
}

export function cloneChessState(state: ChessState): ChessState {
  return {
    board: state.board.slice(),
    turn: state.turn,
    castling: { ...state.castling },
    ep: state.ep,
    halfmove: state.halfmove,
    fullmove: state.fullmove,
    positionLog: state.positionLog.slice(),
  };
}

export function chessPositionKey(state: ChessState): string {
  let placement = "";
  for (let row = 7; row >= 0; row -= 1) {
    let empty = 0;
    for (let col = 0; col < 8; col += 1) {
      const piece = state.board[chessSquare(row, col)];
      if (!piece) {
        empty += 1;
        continue;
      }
      if (empty > 0) {
        placement += String(empty);
        empty = 0;
      }
      placement +=
        piece.color === "w" ? piece.type.toUpperCase() : piece.type;
    }
    if (empty > 0) placement += String(empty);
    if (row > 0) placement += "/";
  }
  const castling =
    `${state.castling.wk ? "K" : ""}${state.castling.wq ? "Q" : ""}` +
      `${state.castling.bk ? "k" : ""}${state.castling.bq ? "q" : ""}` || "-";
  return `${placement} ${state.turn} ${castling} ${state.ep === null ? "-" : chessSquareName(state.ep)}`;
}

export function findChessKing(
  board: ChessBoard,
  color: ChessColor,
): number {
  for (let index = 0; index < 64; index += 1) {
    const piece = board[index];
    if (piece && piece.color === color && piece.type === "k") return index;
  }
  return -1;
}

const KNIGHT_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];

const KING_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

const BISHOP_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

const ROOK_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** 某个格子是否被 `by` 一方的棋子攻击；将杀判定和易位路径都依赖它。 */
export function isChessSquareAttacked(
  board: ChessBoard,
  square: number,
  by: ChessColor,
): boolean {
  const { row, col } = chessRowCol(square);

  // 兵：白兵从下面攻击上面两格，所以检查目标格的下一行。
  const pawnRow = by === "w" ? row - 1 : row + 1;
  for (const dc of [-1, 1]) {
    if (!isInside(pawnRow, col + dc)) continue;
    const piece = board[chessSquare(pawnRow, col + dc)];
    if (piece && piece.color === by && piece.type === "p") return true;
  }

  for (const [dr, dc] of KNIGHT_DELTAS) {
    if (!isInside(row + dr, col + dc)) continue;
    const piece = board[chessSquare(row + dr, col + dc)];
    if (piece && piece.color === by && piece.type === "n") return true;
  }

  for (const [dr, dc] of KING_DELTAS) {
    if (!isInside(row + dr, col + dc)) continue;
    const piece = board[chessSquare(row + dr, col + dc)];
    if (piece && piece.color === by && piece.type === "k") return true;
  }

  for (const [dr, dc] of BISHOP_DIRS) {
    let r = row + dr;
    let c = col + dc;
    while (isInside(r, c)) {
      const piece = board[chessSquare(r, c)];
      if (piece) {
        if (
          piece.color === by &&
          (piece.type === "b" || piece.type === "q")
        ) {
          return true;
        }
        break;
      }
      r += dr;
      c += dc;
    }
  }

  for (const [dr, dc] of ROOK_DIRS) {
    let r = row + dr;
    let c = col + dc;
    while (isInside(r, c)) {
      const piece = board[chessSquare(r, c)];
      if (piece) {
        if (
          piece.color === by &&
          (piece.type === "r" || piece.type === "q")
        ) {
          return true;
        }
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return false;
}

export function isChessInCheck(state: ChessState, color: ChessColor): boolean {
  const king = findChessKing(state.board, color);
  if (king < 0) return false;
  return isChessSquareAttacked(state.board, king, oppositeChessColor(color));
}

function addPawnMove(
  moves: ChessMove[],
  from: number,
  to: number,
  color: ChessColor,
): void {
  const promoRow = color === "w" ? 7 : 0;
  if (chessRowCol(to).row === promoRow) {
    for (const promotion of ["q", "r", "b", "n"] as const) {
      moves.push({ from, to, promotion });
    }
  } else {
    moves.push({ from, to });
  }
}

function pseudoChessMoves(
  state: ChessState,
  color: ChessColor,
): ChessMove[] {
  const moves: ChessMove[] = [];
  const board = state.board;

  const pushStep = (from: number, dr: number, dc: number): void => {
    const { row, col } = chessRowCol(from);
    if (!isInside(row + dr, col + dc)) return;
    const to = chessSquare(row + dr, col + dc);
    const target = board[to];
    if (target && target.color === color) return;
    if (target) {
      moves.push({ from, to });
      return;
    }
    moves.push({ from, to });
  };

  const pushSlide = (
    from: number,
    dirs: ReadonlyArray<readonly [number, number]>,
  ): void => {
    const { row, col } = chessRowCol(from);
    for (const [dr, dc] of dirs) {
      let r = row + dr;
      let c = col + dc;
      while (isInside(r, c)) {
        const to = chessSquare(r, c);
        const target = board[to];
        if (!target) {
          moves.push({ from, to });
        } else {
          if (target.color !== color) moves.push({ from, to });
          break;
        }
        r += dr;
        c += dc;
      }
    }
  };

  for (let from = 0; from < 64; from += 1) {
    const piece = board[from];
    if (!piece || piece.color !== color) continue;
    const { row, col } = chessRowCol(from);

    switch (piece.type) {
      case "p": {
        const dir = color === "w" ? 1 : -1;
        const startRow = color === "w" ? 1 : 6;
        const oneRow = row + dir;
        if (isInside(oneRow, col)) {
          const one = chessSquare(oneRow, col);
          if (!board[one]) {
            addPawnMove(moves, from, one, color);
            const twoRow = row + dir * 2;
            if (row === startRow && isInside(twoRow, col)) {
              const two = chessSquare(twoRow, col);
              if (!board[two]) moves.push({ from, to: two });
            }
          }
          for (const dc of [-1, 1]) {
            if (!isInside(oneRow, col + dc)) continue;
            const to = chessSquare(oneRow, col + dc);
            const target = board[to];
            if (target && target.color !== color) {
              addPawnMove(moves, from, to, color);
            } else if (!target && state.ep === to) {
              moves.push({ from, to });
            }
          }
        }
        break;
      }
      case "n": {
        for (const [dr, dc] of KNIGHT_DELTAS) {
          const r = row + dr;
          const c = col + dc;
          if (!isInside(r, c)) continue;
          const to = chessSquare(r, c);
          const target = board[to];
          if (!target || target.color !== color) moves.push({ from, to });
        }
        break;
      }
      case "b":
        pushSlide(from, BISHOP_DIRS);
        break;
      case "r":
        pushSlide(from, ROOK_DIRS);
        break;
      case "q":
        pushSlide(from, BISHOP_DIRS);
        pushSlide(from, ROOK_DIRS);
        break;
      case "k": {
        for (const [dr, dc] of KING_DELTAS) {
          pushStep(from, dr, dc);
        }
        if (color === "w" && from === 4 && !isChessInCheck(state, "w")) {
          if (
            state.castling.wk &&
            board[5] === null &&
            board[6] === null &&
            board[7]?.type === "r" &&
            board[7]?.color === "w" &&
            !isChessSquareAttacked(board, 5, "b") &&
            !isChessSquareAttacked(board, 6, "b")
          ) {
            moves.push({ from, to: 6 });
          }
          if (
            state.castling.wq &&
            board[3] === null &&
            board[2] === null &&
            board[1] === null &&
            board[0]?.type === "r" &&
            board[0]?.color === "w" &&
            !isChessSquareAttacked(board, 3, "b") &&
            !isChessSquareAttacked(board, 2, "b")
          ) {
            moves.push({ from, to: 2 });
          }
        }
        if (color === "b" && from === 60 && !isChessInCheck(state, "b")) {
          if (
            state.castling.bk &&
            board[61] === null &&
            board[62] === null &&
            board[63]?.type === "r" &&
            board[63]?.color === "b" &&
            !isChessSquareAttacked(board, 61, "w") &&
            !isChessSquareAttacked(board, 62, "w")
          ) {
            moves.push({ from, to: 62 });
          }
          if (
            state.castling.bq &&
            board[59] === null &&
            board[58] === null &&
            board[57] === null &&
            board[56]?.type === "r" &&
            board[56]?.color === "b" &&
            !isChessSquareAttacked(board, 59, "w") &&
            !isChessSquareAttacked(board, 58, "w")
          ) {
            moves.push({ from, to: 58 });
          }
        }
        break;
      }
      default:
        break;
    }
  }

  return moves;
}

/** 执行一手棋之后的棋盘（不改变 turn 等状态，供合法性和正式落子共用）。 */
function chessBoardAfterMove(state: ChessState, move: ChessMove): ChessBoard {
  const board = state.board.slice();
  const piece = board[move.from];
  if (!piece) return board;
  const isEnPassant =
    piece.type === "p" &&
    state.ep === move.to &&
    board[move.to] === null &&
    Math.abs(chessRowCol(move.to).col - chessRowCol(move.from).col) === 1;

  board[move.to] = board[move.from];
  board[move.from] = null;

  if (isEnPassant) {
    const capturedSquare = piece.color === "w" ? move.to - 8 : move.to + 8;
    board[capturedSquare] = null;
  }

  if (piece.type === "k" && Math.abs(move.to - move.from) === 2) {
    if (move.to > move.from) {
      board[move.from + 1] = board[move.from + 3];
      board[move.from + 3] = null;
    } else {
      board[move.from - 1] = board[move.from - 4];
      board[move.from - 4] = null;
    }
  }

  if (piece.type === "p") {
    const promoRow = piece.color === "w" ? 7 : 0;
    if (chessRowCol(move.to).row === promoRow) {
      board[move.to] = {
        type: move.promotion ?? "q",
        color: piece.color,
      };
    }
  }

  return board;
}

function isMoveKingSafe(
  state: ChessState,
  move: ChessMove,
  color: ChessColor,
): boolean {
  const board = chessBoardAfterMove(state, move);
  const king = findChessKing(board, color);
  if (king < 0) return true;
  return !isChessSquareAttacked(board, king, oppositeChessColor(color));
}

export function generateChessMoves(
  state: ChessState,
  color: ChessColor = state.turn,
): ChessMove[] {
  const pseudo = pseudoChessMoves(state, color);
  return pseudo.filter((move) => isMoveKingSafe(state, move, color));
}

export function legalChessMovesFrom(
  state: ChessState,
  from: number,
): ChessMove[] {
  return generateChessMoves(state, state.turn).filter(
    (move) => move.from === from,
  );
}

/**
 * 正式落子：返回新的状态。服务端会先用 generateChessMoves 校验，
 * 这里再按规则更新易位权、吃过路兵目标、半回合计数和局面历史。
 */
export function applyChessMove(
  state: ChessState,
  move: ChessMove,
  options: { trackPositionLog?: boolean } = {},
): ChessState {
  const piece = state.board[move.from];
  if (!piece) return cloneChessState(state);
  const captured = state.board[move.to];
  const isEnPassant =
    piece.type === "p" &&
    state.ep === move.to &&
    captured === null &&
    Math.abs(chessRowCol(move.to).col - chessRowCol(move.from).col) === 1;
  const isCapture = captured !== null || isEnPassant;
  const isPromotion =
    piece.type === "p" &&
    chessRowCol(move.to).row === (piece.color === "w" ? 7 : 0);

  const board = chessBoardAfterMove(state, move);
  const castling: ChessCastling = { ...state.castling };

  if (piece.type === "k") {
    if (piece.color === "w") {
      castling.wk = false;
      castling.wq = false;
    } else {
      castling.bk = false;
      castling.bq = false;
    }
  }
  if (piece.type === "r") {
    if (move.from === 0) castling.wq = false;
    if (move.from === 7) castling.wk = false;
    if (move.from === 56) castling.bq = false;
    if (move.from === 63) castling.bk = false;
  }
  if (captured?.type === "r") {
    if (move.to === 0) castling.wq = false;
    if (move.to === 7) castling.wk = false;
    if (move.to === 56) castling.bq = false;
    if (move.to === 63) castling.bk = false;
  }

  let ep: number | null = null;
  if (piece.type === "p" && Math.abs(move.to - move.from) === 16) {
    ep = (move.from + move.to) / 2;
  }

  const halfmove = piece.type === "p" || isCapture ? 0 : state.halfmove + 1;
  const fullmove =
    state.turn === "b" ? state.fullmove + 1 : state.fullmove;

  const next: ChessState = {
    board,
    turn: oppositeChessColor(state.turn),
    castling,
    ep,
    halfmove,
    fullmove,
    positionLog: state.positionLog,
  };

  if (options.trackPositionLog !== false) {
    next.positionLog = [
      ...state.positionLog.slice(-399),
      chessPositionKey(next),
    ];
  }

  // 升变后的棋子已经在棋盘上；这一步只是让类型收窄，避免 lint 误报。
  void isPromotion;
  return next;
}

function insufficientChessMaterial(board: ChessBoard): boolean {
  const pieces: ChessPiece[] = [];
  const bishopSquareColors: number[] = [];
  for (let index = 0; index < 64; index += 1) {
    const piece = board[index];
    if (!piece || piece.type === "k") continue;
    pieces.push(piece);
    if (piece.type === "b") {
      const { row, col } = chessRowCol(index);
      bishopSquareColors.push((row + col) % 2);
    }
  }
  if (pieces.length === 0) return true;
  if (pieces.length === 1) {
    return pieces[0].type === "b" || pieces[0].type === "n";
  }
  // 只剩双方各一个同色格象：谁也杀不了谁。
  if (
    pieces.every((piece) => piece.type === "b") &&
    new Set(bishopSquareColors).size === 1
  ) {
    return true;
  }
  return false;
}

function repetitionCount(state: ChessState): number {
  if (!state.positionLog.length) return 0;
  const key = chessPositionKey(state);
  let count = 0;
  for (const entry of state.positionLog) {
    if (entry === key) count += 1;
  }
  return count;
}

export function chessStatus(state: ChessState): ChessStatus {
  const moves = generateChessMoves(state);
  const check = isChessInCheck(state, state.turn);
  if (moves.length === 0) {
    if (check) {
      return {
        over: true,
        winner: oppositeChessColor(state.turn),
        reason: "checkmate",
        check: true,
      };
    }
    return { over: true, winner: null, reason: "stalemate", check: false };
  }
  if (insufficientChessMaterial(state.board)) {
    return { over: true, winner: null, reason: "insufficient", check };
  }
  if (state.halfmove >= 100) {
    return { over: true, winner: null, reason: "fifty-move", check };
  }
  if (repetitionCount(state) >= 3) {
    return { over: true, winner: null, reason: "threefold", check };
  }
  return { over: false, winner: null, reason: null, check };
}

/** 棋谱用的 SAN 记谱，例如 e4、Nf3、exd5、O-O、e8=Q+。 */
export function chessMoveNotation(
  state: ChessState,
  move: ChessMove,
): string {
  const piece = state.board[move.from];
  if (!piece) return "??";
  if (piece.type === "k" && Math.abs(move.to - move.from) === 2) {
    return move.to > move.from ? "O-O" : "O-O-O";
  }

  const target = state.board[move.to];
  const isEnPassant =
    piece.type === "p" &&
    state.ep === move.to &&
    target === null &&
    Math.abs(chessRowCol(move.to).col - chessRowCol(move.from).col) === 1;
  const capture = target !== null || isEnPassant;
  const destination = chessSquareName(move.to);

  let notation = "";
  if (piece.type === "p") {
    if (capture) notation += `${FILES[chessRowCol(move.from).col]}x`;
    notation += destination;
    if (move.promotion) notation += `=${move.promotion.toUpperCase()}`;
  } else {
    notation += piece.type.toUpperCase();
    // 同类型棋子能走到同一格时，用起点行列消歧。
    const rivals = generateChessMoves(state, piece.color).filter(
      (candidate) =>
        candidate.from !== move.from &&
        candidate.to === move.to &&
        state.board[candidate.from]?.type === piece.type,
    );
    if (rivals.length > 0) {
      const fromFile = chessRowCol(move.from).col;
      const fromRank = chessRowCol(move.from).row;
      if (!rivals.some((candidate) => chessRowCol(candidate.from).col === fromFile)) {
        notation += FILES[fromFile];
      } else if (
        !rivals.some((candidate) => chessRowCol(candidate.from).row === fromRank)
      ) {
        notation += String(fromRank + 1);
      } else {
        notation += `${FILES[fromFile]}${fromRank + 1}`;
      }
    }
    if (capture) notation += "x";
    notation += destination;
  }

  const next = applyChessMove(state, move);
  const status = chessStatus(next);
  if (status.check) notation += status.reason === "checkmate" ? "#" : "+";
  return notation;
}

export type ChessAiLevel = "easy" | "normal" | "hard";

const MATE_SCORE = 1_000_000;

function pieceSquareBonus(piece: ChessPiece, index: number): number {
  const { row, col } = chessRowCol(index);
  const centerDistance =
    Math.abs(row - 3.5) + Math.abs(col - 3.5);
  const center = Math.max(0, 7 - centerDistance) * 2;
  switch (piece.type) {
    case "p": {
      // 兵越靠近对方底线越值钱。
      const advancement = piece.color === "w" ? row : 7 - row;
      return advancement * 6 + center;
    }
    case "n":
    case "b":
      return center * 2;
    case "q":
      return center;
    default:
      return 0;
  }
}

/** 从「当前行棋方」视角评估局面，分值越大越有利。 */
function evaluateChess(state: ChessState): number {
  let score = 0;
  for (let index = 0; index < 64; index += 1) {
    const piece = state.board[index];
    if (!piece) continue;
    const value =
      CHESS_PIECE_VALUE[piece.type] + pieceSquareBonus(piece, index);
    score += piece.color === state.turn ? value : -value;
  }
  return score;
}

function moveOrderScore(state: ChessState, move: ChessMove): number {
  let score = 0;
  const attacker = state.board[move.from];
  const target = state.board[move.to];
  if (target && attacker) {
    score +=
      CHESS_PIECE_VALUE[target.type] * 10 - CHESS_PIECE_VALUE[attacker.type];
  }
  if (move.promotion === "q") score += 900;
  if (attacker?.type === "p") score += 8;
  return score;
}

type SearchContext = {
  deadline: number;
  aborted: boolean;
  nodes: number;
};

function searchChess(
  state: ChessState,
  depth: number,
  alpha: number,
  beta: number,
  context: SearchContext,
): number {
  context.nodes += 1;
  if ((context.nodes & 63) === 0 && Date.now() > context.deadline) {
    context.aborted = true;
  }
  if (context.aborted) return evaluateChess(state);
  if (depth <= 0) return evaluateChess(state);

  const moves = generateChessMoves(state);
  if (moves.length === 0) {
    return isChessInCheck(state, state.turn)
      ? -MATE_SCORE + (10 - depth)
      : 0;
  }

  moves.sort((a, b) => moveOrderScore(state, b) - moveOrderScore(state, a));

  let best = -Infinity;
  for (const move of moves) {
    const next = applyChessMove(state, move, { trackPositionLog: false });
    const value = -searchChess(next, depth - 1, -beta, -alpha, context);
    if (value > best) best = value;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
    if (context.aborted) break;
  }
  return best === -Infinity ? evaluateChess(state) : best;
}

const AI_CONFIG: Record<
  ChessAiLevel,
  { depth: number; budgetMs: number; spread: number }
> = {
  easy: { depth: 1, budgetMs: 120, spread: 140 },
  normal: { depth: 2, budgetMs: 450, spread: 30 },
  hard: { depth: 3, budgetMs: 1_200, spread: 0 },
};

/**
 * AI 选一手棋。用迭代加深 + alpha-beta，时间预算到了就停，
 * 保证「大师」难度不会把页面卡死；入门会随机挑近似好棋，给新手留空间。
 */
export function chessAiMove(
  state: ChessState,
  level: ChessAiLevel = "normal",
): ChessMove | null {
  const legal = generateChessMoves(state);
  if (legal.length === 0) return null;
  const config = AI_CONFIG[level];
  const startedAt = Date.now();
  const context: SearchContext = {
    deadline: startedAt + config.budgetMs,
    aborted: false,
    nodes: 0,
  };

  let best = legal[0];
  let bestScore = -Infinity;

  // 迭代加深；每层记录所有根节点分数，用来做难度随机。
  for (let depth = 1; depth <= config.depth; depth += 1) {
    let alpha = -Infinity;
    const beta = Infinity;
    const scored: Array<{ move: ChessMove; score: number }> = [];
    let depthBest = legal[0];
    let depthBestScore = -Infinity;

    for (const move of legal) {
      const next = applyChessMove(state, move, { trackPositionLog: false });
      const score = -searchChess(next, depth - 1, -beta, -alpha, context);
      scored.push({ move, score });
      if (score > depthBestScore) {
        depthBestScore = score;
        depthBest = move;
      }
      if (score > alpha) alpha = score;
      if (context.aborted) break;
    }

    if (!context.aborted) {
      best = depthBest;
      bestScore = depthBestScore;
      if (config.spread > 0) {
        // 入门/进阶在接近最优的几手里随机，下法不会每局一模一样。
        const pool = scored.filter(
          (item) => item.score >= depthBestScore - config.spread,
        );
        if (pool.length > 1) {
          best = pool[Math.floor(Math.random() * pool.length)].move;
        }
      }
      if (bestScore > MATE_SCORE / 2) break;
    }
    if (context.aborted) break;
  }

  return best;
}

/** 解析客户端传来的走子对象；服务端只信任解析后的整数下标。 */
export function parseChessMove(value: unknown): ChessMove | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const from = Number(input.from);
  const to = Number(input.to);
  if (!Number.isInteger(from) || from < 0 || from > 63) return null;
  if (!Number.isInteger(to) || to < 0 || to > 63) return null;
  if (input.promotion === undefined || input.promotion === null) {
    return { from, to };
  }
  if (
    input.promotion === "q" ||
    input.promotion === "r" ||
    input.promotion === "b" ||
    input.promotion === "n"
  ) {
    return { from, to, promotion: input.promotion };
  }
  return null;
}

export function sameChessMove(a: ChessMove, b: ChessMove): boolean {
  return (
    a.from === b.from &&
    a.to === b.to &&
    (a.promotion ?? "q") === (b.promotion ?? "q")
  );
}

/** 中文结果文案，联机结束和和棋弹窗共用。 */
export function chessStatusText(status: ChessStatus, winnerName?: string): string {
  if (!status.over) {
    return status.check ? "将军" : "对局进行中";
  }
  switch (status.reason) {
    case "checkmate":
      return winnerName ? `${winnerName} 将杀获胜` : "将杀";
    case "stalemate":
      return "逼和，双方和棋";
    case "insufficient":
      return "子力不足，和棋";
    case "fifty-move":
      return "五十回合无吃子，和棋";
    case "threefold":
      return "三次重复局面，和棋";
    default:
      return "对局结束";
  }
}
