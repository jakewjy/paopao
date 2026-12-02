/**
 * 俄罗斯方块：纯规则与计分，客户端只负责把方块画出来。
 *
 * 采用经典 10 × 20、7-bag 随机、Hold、Ghost 和软/硬降；
 * 计分按一次消 1~4 行，等级越高倍率越高。
 */

export const TETRIS_COLS = 10;
export const TETRIS_ROWS = 20;

export type TetrisPieceType = "I" | "J" | "L" | "O" | "S" | "T" | "Z";
export type TetrisCell = 0 | TetrisPieceType;
export type TetrisBoard = TetrisCell[][];

export type TetrisPiece = {
  type: TetrisPieceType;
  /** 0..3，顺时针旋转。 */
  rotation: number;
  x: number;
  y: number;
};

export type TetrisStatus = "playing" | "over";

export type TetrisState = {
  board: TetrisBoard;
  active: TetrisPiece | null;
  /** 接下来会出现的方块；UI 只展示前 5 个。 */
  queue: TetrisPieceType[];
  hold: TetrisPieceType | null;
  canHold: boolean;
  score: number;
  lines: number;
  level: number;
  /** 这是第几个方块，用于展示。 */
  pieces: number;
  status: TetrisStatus;
  /** 最近一次消除的行数，UI 用来做提示。 */
  lastClear: number;
  /** 最近一次消行是否算 Tetris。 */
  lastTetris: boolean;
  combo: number;
};

export const TETRIS_PIECES: readonly TetrisPieceType[] = [
  "I",
  "J",
  "L",
  "O",
  "S",
  "T",
  "Z",
];

type Shape = ReadonlyArray<ReadonlyArray<number>>;

/** 每块 4 个旋转方向，每个方向是 4x4 的 0/1 矩阵。 */
function rotate(shape: Shape): Shape {
  const size = shape.length;
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, col) => shape[size - 1 - col][row]),
  );
}

const BASE_SHAPES: Record<TetrisPieceType, Shape> = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
};

export const TETRIS_ROTATIONS: Record<TetrisPieceType, Shape[]> = Object.fromEntries(
  TETRIS_PIECES.map((type) => {
    const rotations: Shape[] = [BASE_SHAPES[type]];
    for (let index = 1; index < 4; index += 1) {
      rotations.push(rotate(rotations[index - 1]));
    }
    return [type, rotations];
  }),
) as Record<TetrisPieceType, Shape[]>;

/** 方块在 4x4 局部坐标里的格子。 */
export function tetrisPieceCells(piece: TetrisPiece): Array<{ x: number; y: number }> {
  const shape = TETRIS_ROTATIONS[piece.type][piece.rotation % 4];
  const cells: Array<{ x: number; y: number }> = [];
  shape.forEach((row, y) => {
    row.forEach((value, x) => {
      if (value) cells.push({ x: piece.x + x, y: piece.y + y });
    });
  });
  return cells;
}

export function createTetrisBoard(): TetrisBoard {
  return Array.from({ length: TETRIS_ROWS }, () =>
    Array.from({ length: TETRIS_COLS }, () => 0 as TetrisCell),
  );
}

function shuffledBag(): TetrisPieceType[] {
  const bag = [...TETRIS_PIECES];
  for (let index = bag.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [bag[index], bag[target]] = [bag[target], bag[index]];
  }
  return bag;
}

export function createTetrisState(): TetrisState {
  const queue = [...shuffledBag(), ...shuffledBag()];
  const state: TetrisState = {
    board: createTetrisBoard(),
    active: null,
    queue,
    hold: null,
    canHold: true,
    score: 0,
    lines: 0,
    level: 1,
    pieces: 0,
    status: "playing",
    lastClear: 0,
    lastTetris: false,
    combo: 0,
  };
  return spawnTetrisPiece(state);
}

function spawnPiece(type: TetrisPieceType): TetrisPiece {
  const shape = TETRIS_ROTATIONS[type][0];
  const width = shape[0]?.length ?? 3;
  return {
    type,
    rotation: 0,
    x: Math.floor((TETRIS_COLS - width) / 2),
    y: type === "I" ? -1 : 0,
  };
}

export function tetrisNextType(state: TetrisState): TetrisPieceType {
  return state.queue[0] ?? "T";
}

function spawnTetrisPiece(state: TetrisState): TetrisState {
  let queue = [...state.queue];
  if (queue.length === 0) queue = shuffledBag();
  const type = queue[0];
  queue = queue.slice(1);
  // 只在当前袋快用完时补一个新袋，保证每 7 个方块是一整套。
  if (queue.length < 7) queue = [...queue, ...shuffledBag()];
  const next: TetrisState = {
    ...state,
    queue,
    active: spawnPiece(type),
    canHold: true,
    pieces: state.pieces + 1,
  };
  if (!next.active || tetrisCollides(next.board, next.active)) {
    return { ...next, active: null, status: "over" };
  }
  return next;
}

export function tetrisCollides(board: TetrisBoard, piece: TetrisPiece): boolean {
  return tetrisPieceCells(piece).some(
    (cell) =>
      cell.x < 0 ||
      cell.x >= TETRIS_COLS ||
      cell.y >= TETRIS_ROWS ||
      (cell.y >= 0 && board[cell.y][cell.x] !== 0),
  );
}

export function tetrisGhostY(state: TetrisState): number {
  if (!state.active) return 0;
  let piece = state.active;
  while (!tetrisCollides(state.board, { ...piece, y: piece.y + 1 })) {
    piece = { ...piece, y: piece.y + 1 };
  }
  return piece.y;
}

/** 尝试平移；返回新状态（不修改原状态）。 */
export function moveTetris(state: TetrisState, dx: number, dy: number): TetrisState {
  if (!state.active || state.status !== "playing") return state;
  const next = { ...state.active, x: state.active.x + dx, y: state.active.y + dy };
  if (tetrisCollides(state.board, next)) return state;
  return { ...state, active: next };
}

/** 顺时针旋转，带简单墙踢。 */
export function rotateTetris(state: TetrisState, direction = 1): TetrisState {
  if (!state.active || state.status !== "playing") return state;
  const rotation = (state.active.rotation + (direction > 0 ? 1 : 3)) % 4;
  const candidates = [
    { ...state.active, rotation },
    { ...state.active, rotation, x: state.active.x - 1 },
    { ...state.active, rotation, x: state.active.x + 1 },
    { ...state.active, rotation, y: state.active.y - 1 },
  ];
  const next = candidates.find((piece) => !tetrisCollides(state.board, piece));
  return next ? { ...state, active: next } : state;
}

export function dropTetris(state: TetrisState, hard = false, variant = "classic"): TetrisState {
  if (!state.active || state.status !== "playing") return state;
  let piece = state.active;
  let dropped = 0;
  while (!tetrisCollides(state.board, { ...piece, y: piece.y + 1 })) {
    piece = { ...piece, y: piece.y + 1 };
    dropped += 1;
  }
  if (hard) {
    return lockTetris({
      ...state,
      active: piece,
      score: state.score + dropped * 2,
    }, variant);
  }
  return { ...state, active: piece };
}

/** 重力下落一格；落到底时锁定并消行。 */
export function tickTetris(state: TetrisState, variant = "classic"): TetrisState {
  if (!state.active || state.status !== "playing") return state;
  const next = { ...state.active, y: state.active.y + 1 };
  if (tetrisCollides(state.board, next)) {
    return lockTetris(state, variant);
  }
  return { ...state, active: next };
}

export function holdTetris(state: TetrisState): TetrisState {
  if (!state.active || !state.canHold || state.status !== "playing") return state;
  const current = state.active.type;
  if (state.hold === null) {
    const queued: TetrisState = {
      ...state,
      hold: current,
      active: null,
    };
    const withNext = spawnTetrisPiece({
      ...queued,
      queue: state.queue,
    });
    return { ...withNext, canHold: false };
  }
  const swapped = spawnPiece(state.hold);
  if (tetrisCollides(state.board, swapped)) return state;
  return {
    ...state,
    hold: current,
    active: swapped,
    canHold: false,
  };
}

/** 把当前方块落到棋盘上并处理消行、计分。 */
export function lockTetris(state: TetrisState, _variant = "classic"): TetrisState {
  if (!state.active) return state;
  const board = state.board.map((row) => [...row]) as TetrisBoard;
  for (const cell of tetrisPieceCells(state.active)) {
    if (cell.y < 0) continue;
    board[cell.y][cell.x] = state.active.type;
  }
  const isFullRow = (row: TetrisCell[]) => row.every((cell) => cell !== 0);
  const cleared = board.filter(isFullRow).length;
  const remaining = board.filter((row) => !isFullRow(row));
  const nextBoard = [
    ...Array.from({ length: cleared }, () =>
      Array.from({ length: TETRIS_COLS }, () => 0 as TetrisCell),
    ),
    ...remaining,
  ] as TetrisBoard;
  const level = Math.floor((state.lines + cleared) / 10) + 1;
  const base = [0, 100, 300, 500, 800][Math.min(cleared, 4)] ?? 0;
  const combo = cleared > 0 ? state.combo + 1 : 0;
  const comboBonus = cleared > 0 && combo > 1 ? (combo - 1) * 50 * level : 0;
  const next: TetrisState = {
    ...state,
    board: nextBoard,
    active: null,
    score: state.score + base * level + comboBonus,
    lines: state.lines + cleared,
    level,
    lastClear: cleared,
    lastTetris: cleared === 4,
    combo,
  };
  if (next.level >= 10 && next.lines >= 100) {
    // 100 行是「通关」，但 UI 仍会允许继续挑战；这里只做状态标记。
  }
  return spawnTetrisPiece(next);
}

/** 等级越高下落越快，最低 70ms。 */
export function tetrisGravityMs(
  level: number,
  variant: "classic" | "fast" = "classic",
): number {
  const base = variant === "fast" ? 520 : 800;
  return Math.max(65, base - (Math.min(level, 15) - 1) * (variant === "fast" ? 55 : 60));
}

/** 分数换算成排行榜展示值。 */
export function tetrisScore(state: TetrisState): number {
  return Math.max(0, Math.round(state.score));
}
