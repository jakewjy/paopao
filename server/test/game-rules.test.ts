import assert from "node:assert/strict";
import test from "node:test";
import {
  applyChessMove,
  chessAiMove,
  chessMoveNotation,
  chessSquareFromName,
  chessStatus,
  createInitialChessState,
  generateChessMoves,
  legalChessMovesFrom,
  sameChessMove,
  type ChessState,
} from "../../shared/chess.ts";
import {
  CONNECT4_COLS,
  connect4AiMove,
  connect4Index,
  connect4ValidColumns,
  createConnect4Board,
  dropConnect4,
  findConnect4Win,
} from "../../shared/connect4.ts";
import {
  createTicTacToeBoard,
  findTicTacToeWin,
  isTicTacToeFull,
  placeTicTacToe,
  ticTacToeAiMove,
} from "../../shared/tictactoe.ts";
import {
  applyReversiMove,
  createReversiState,
  legalReversiMoves,
  reversiAiMove,
  reversiScores,
  reversiStatus,
} from "../../shared/reversi.ts";
import {
  JUNGLE_CELLS,
  applyJungleMove,
  canJungleMove,
  createJungleState,
  jungleAiMove,
  jungleIndex,
  jungleLegalMoves,
  type JungleState,
} from "../../shared/jungle.ts";
import {
  PONG_HEIGHT,
  PONG_WIDTH,
  createPingPongState,
  pongAiTarget,
  servePingPong,
  stepPingPong,
} from "../../shared/pingpong.ts";
import {
  createDoudizhuDeck,
  doudizhuBeats,
  parseDoudizhuPattern,
  sortDoudizhuCards,
  type DoudizhuCard,
  type DoudizhuSuit,
} from "../../shared/doudizhu.ts";
import {
  TETRIS_COLS,
  TETRIS_ROWS,
  createTetrisState,
  dropTetris,
  holdTetris,
  moveTetris,
  rotateTetris,
  tetrisGravityMs,
  tickTetris,
  type TetrisPieceType,
} from "../../shared/tetris.ts";
import {
  GOMOKU_CENTER,
  createGomokuBoard,
  findGomokuWin,
  gomokuAiMove,
  gomokuIndex,
  isGomokuFull,
  placeGomokuStone,
  scanGomokuBoard,
} from "../../shared/gomoku.ts";

function move(state: ChessState, from: string, to: string, promotion?: "q" | "r" | "b" | "n"): ChessState {
  const fromSquare = chessSquareFromName(from);
  const toSquare = chessSquareFromName(to);
  assert.notEqual(fromSquare, null);
  assert.notEqual(toSquare, null);
  const legal = legalChessMovesFrom(state, fromSquare!).find(
    (candidate) => candidate.to === toSquare && (candidate.promotion ?? "q") === (promotion ?? "q"),
  );
  assert.ok(legal, `expected ${from}${to} to be legal`);
  return applyChessMove(state, legal);
}

test("chess: opening position has 20 legal moves and standard notation", () => {
  let state = createInitialChessState();
  assert.equal(generateChessMoves(state).length, 20);
  const e4 = legalChessMovesFrom(state, chessSquareFromName("e2")!).find(
    (candidate) => candidate.to === chessSquareFromName("e4"),
  );
  assert.ok(e4);
  assert.equal(chessMoveNotation(state, e4!), "e4");
  state = move(state, "e2", "e4");
  assert.equal(state.turn, "b");
  assert.equal(state.ep, chessSquareFromName("e3"));
  assert.equal(generateChessMoves(state).length, 20);
});

test("chess: castling moves the rook and updates rights", () => {
  let state = createInitialChessState();
  for (const [from, to] of [
    ["e2", "e4"],
    ["e7", "e5"],
    ["g1", "f3"],
    ["b8", "c6"],
    ["f1", "c4"],
    ["g8", "f6"],
  ] as const) {
    state = move(state, from, to);
  }
  state = move(state, "e1", "g1");
  assert.equal(state.board[chessSquareFromName("g1")!]?.type, "k");
  assert.equal(state.board[chessSquareFromName("f1")!]?.type, "r");
  assert.equal(state.board[chessSquareFromName("h1")!], null);
  assert.equal(state.castling.wk, false);
  assert.equal(state.castling.wq, false);
});

test("chess: en passant capture removes the pawn behind the target", () => {
  let state = createInitialChessState();
  state = move(state, "e2", "e4");
  state = move(state, "a7", "a6");
  state = move(state, "e4", "e5");
  state = move(state, "d7", "d5");
  const epTarget = chessSquareFromName("d6")!;
  const epMove = legalChessMovesFrom(state, chessSquareFromName("e5")!).find(
    (candidate) => candidate.to === epTarget,
  );
  assert.ok(epMove);
  state = applyChessMove(state, epMove!);
  assert.equal(state.board[chessSquareFromName("d6")!]?.type, "p");
  assert.equal(state.board[chessSquareFromName("d5")!], null);
});

test("chess: promotion creates the chosen piece", () => {
  // 构造一个只剩白兵 h7、双方王的局面，h8 可以升变。
  let state = createInitialChessState();
  state = {
    ...state,
    board: state.board.map(() => null),
    castling: { wk: false, wq: false, bk: false, bq: false },
  };
  state.board[chessSquareFromName("h7")!] = { type: "p", color: "w" };
  state.board[chessSquareFromName("g6")!] = { type: "k", color: "w" };
  state.board[chessSquareFromName("g8")!] = { type: "k", color: "b" };

  const promo = legalChessMovesFrom(state, chessSquareFromName("h7")!).find(
    (candidate) => candidate.to === chessSquareFromName("h8") && candidate.promotion === "q",
  );
  assert.ok(promo, "promotion should be legal");
  const next = applyChessMove(state, promo!);
  assert.equal(next.board[chessSquareFromName("h8")!]?.type, "q");
  const knightPromo = legalChessMovesFrom(state, chessSquareFromName("h7")!).find(
    (candidate) =>
      candidate.to === chessSquareFromName("h8") && candidate.promotion === "n",
  );
  const underpromotion = applyChessMove(state, knightPromo!);
  assert.equal(underpromotion.board[chessSquareFromName("h8")!]?.type, "n");
});

test("chess: fool's mate gives black a checkmate", () => {
  let state = createInitialChessState();
  for (const [from, to] of [
    ["f2", "f3"],
    ["e7", "e5"],
    ["g2", "g4"],
    ["d8", "h4"],
  ] as const) {
    state = move(state, from, to);
  }
  const status = chessStatus(state);
  assert.equal(status.over, true);
  assert.equal(status.reason, "checkmate");
  assert.equal(status.winner, "b");
});

test("chess: initial position is not over and AI returns a legal move", () => {
  const state = createInitialChessState();
  const status = chessStatus(state);
  assert.equal(status.over, false);
  assert.equal(status.check, false);
  const legal = generateChessMoves(state);
  for (const level of ["easy", "normal", "hard"] as const) {
    const ai = chessAiMove(state, level);
    assert.ok(ai, `${level} should return a move`);
    assert.ok(
      legal.some((candidate) => sameChessMove(candidate, ai!)),
      `${level} should return a legal move`,
    );
  }
});

test("gomoku: five in a row and AI blocks an immediate win", () => {
  let board = createGomokuBoard();
  for (let offset = 0; offset < 4; offset += 1) {
    board = placeGomokuStone(board, gomokuIndex(7, 3 + offset), 1)!;
  }
  assert.equal(findGomokuWin(board, gomokuIndex(7, 3)), null);
  board = placeGomokuStone(board, gomokuIndex(7, 7), 1)!;
  const win = findGomokuWin(board, gomokuIndex(7, 7));
  assert.equal(win?.stone, 1);
  assert.equal(win?.line.length, 5);
  assert.equal(scanGomokuBoard(board)?.stone, 1);

  // 白棋必须堵在 (7,8)，否则黑棋下一手连五。
  let threat = createGomokuBoard();
  for (let offset = 0; offset < 4; offset += 1) {
    threat = placeGomokuStone(threat, gomokuIndex(6, 2 + offset), 1)!;
  }
  threat = placeGomokuStone(threat, gomokuIndex(8, 8), 2)!;
  const block = gomokuAiMove(threat, 2, "hard");
  assert.ok(
    block === gomokuIndex(6, 6) || block === gomokuIndex(6, 1),
    "AI should block the open four",
  );

  const empty = createGomokuBoard();
  assert.equal(gomokuAiMove(empty, 1, "easy"), GOMOKU_CENTER);
  assert.equal(isGomokuFull(empty), false);
});

test("tictactoe: X wins, draw detection and perfect AI", () => {
  let board = createTicTacToeBoard();
  for (const [index, stone] of [
    [0, 1],
    [3, 2],
    [1, 1],
    [4, 2],
    [2, 1],
  ] as const) {
    board = placeTicTacToe(board, index, stone)!;
  }
  const win = findTicTacToeWin(board, 2);
  assert.equal(win?.stone, 1);
  assert.deepEqual(win?.line, [0, 1, 2]);

  // 最后只剩下一个空位，双方都无法三连，是平局。
  let draw = createTicTacToeBoard();
  for (const [index, stone] of [
    [0, 1],
    [1, 2],
    [2, 1],
    [4, 2],
    [3, 1],
    [5, 2],
    [7, 1],
    [6, 2],
    [8, 1],
  ] as const) {
    draw = placeTicTacToe(draw, index, stone)!;
  }
  assert.equal(isTicTacToeFull(draw), true);
  assert.equal(findTicTacToeWin(draw, 8), null);

  const empty = createTicTacToeBoard();
  const move = ticTacToeAiMove(empty, 1, "hard");
  assert.ok(move >= 0 && move < 9);
  assert.equal(empty[move], 0);
});

test("connect four: gravity, four in a row and AI legal column", () => {
  let board = createConnect4Board();
  for (let index = 0; index < 4; index += 1) {
    const drop = dropConnect4(board, 0, 1)!;
    board = drop.board;
    assert.equal(drop.row, index);
  }
  const win = findConnect4Win(board, connect4Index(3, 0));
  assert.equal(win?.stone, 1);
  assert.equal(win?.line.length, 4);

  // 列满后不能再落子。
  let full = board;
  for (let index = 0; index < 2; index += 1) {
    full = dropConnect4(full, 0, 2)!.board;
  }
  assert.equal(dropConnect4(full, 0, 2), null);
  const aiColumn = connect4AiMove(createConnect4Board(), 1, "hard");
  assert.ok(aiColumn >= 0 && aiColumn < CONNECT4_COLS);
  assert.ok(connect4ValidColumns(createConnect4Board()).includes(aiColumn));
});

test("reversi: initial moves flip discs and AI picks a legal square", () => {
  let state = createReversiState();
  const moves = legalReversiMoves(state.board, state.turn);
  assert.equal(moves.length, 4);
  const next = applyReversiMove(state, moves[0]);
  assert.ok(next);
  assert.equal(reversiStatus(next!).over, false);
  assert.equal(next!.turn, 2);
  assert.ok(reversiScores(next!.board).black >= 4);

  const ai = reversiAiMove(createReversiState(), "hard");
  assert.ok(legalReversiMoves(createReversiState().board, 1).includes(ai));
});


test("tetris: 7-bag, hard drop and a line clear", () => {
  const state = createTetrisState();
  assert.equal(state.board.length, TETRIS_ROWS);
  assert.equal(state.board[0].length, TETRIS_COLS);
  assert.ok(state.active);
  const firstBag = [state.active!.type, ...state.queue.slice(0, 6)];
  assert.equal(new Set(firstBag).size, 7);
  assert.equal(new Set(state.queue.slice(6, 13)).size, 7);

  // 摆一个只有最后一格空的底行，用 O 方块补上，消 1 行。
  const board = state.board.map((row) => [...row]);
  for (let col = 0; col < TETRIS_COLS - 1; col += 1) {
    board[TETRIS_ROWS - 1][col] = "J";
  }
  const scenario = {
    ...state,
    board,
    active: { type: "O" as TetrisPieceType, rotation: 0, x: 8, y: 18 },
    canHold: true,
    score: 0,
    lines: 0,
    level: 1,
  };
  const cleared = dropTetris(scenario, true);
  assert.equal(cleared.lines, 1);
  assert.ok(cleared.score > 0);
  assert.notEqual(cleared.board[TETRIS_ROWS - 1][9], 0);

  // 左右移动和旋转不能抛错。
  const moved = moveTetris(createTetrisState(), -1, 0);
  assert.ok(moved.active);
  assert.ok(rotateTetris(createTetrisState()));
  const held = holdTetris(createTetrisState());
  assert.equal(held.hold !== null, true);
  assert.equal(held.canHold, false);

  assert.ok(tetrisGravityMs(1) > tetrisGravityMs(5));
  // 连续 tick 到底后能锁定，不能卡死。
  let falling = createTetrisState();
  for (let index = 0; index < 30; index += 1) falling = tickTetris(falling);
  assert.ok(falling.board.some((row) => row.some((cell) => cell !== 0)));
});

test("jungle: water, traps, jump capture and den win", () => {
  const initial = createJungleState();
  assert.equal(initial.board.length, JUNGLE_CELLS);
  assert.equal(initial.board.filter((piece) => piece > 0).length, 8);
  assert.equal(initial.board.filter((piece) => piece < 0).length, 8);
  assert.ok(jungleLegalMoves(initial).length > 0);

  // 只有老鼠能下水。
  let state: JungleState = {
    ...initial,
    board: Array.from({ length: JUNGLE_CELLS }, () => 0),
    turn: 1,
  };
  const catFrom = jungleIndex(2, 1);
  const water = jungleIndex(3, 1);
  state.board[catFrom] = 2;
  assert.equal(canJungleMove(state, catFrom, water), false);
  state.board[catFrom] = 1;
  assert.equal(canJungleMove(state, catFrom, water), true);

  // 狮/虎跳过整片水域，可以落在对岸并吃子。
  state = {
    ...initial,
    board: Array.from({ length: JUNGLE_CELLS }, () => 0),
    turn: 1,
  };
  const lionFrom = jungleIndex(3, 3);
  const lionTo = jungleIndex(3, 6);
  state.board[lionFrom] = 7;
  state.board[lionTo] = -2; // 猫在对岸，狮子可以跳过去吃。
  assert.equal(canJungleMove(state, lionFrom, lionTo), true);
  state.board[lionTo] = -7; // 狮子不能吃狮子。
  assert.equal(canJungleMove(state, lionFrom, lionTo), false);

  // 对方棋子站在己方陷阱里时，任何己方棋子都能吃。
  state = {
    ...initial,
    board: Array.from({ length: JUNGLE_CELLS }, () => 0),
    turn: 1,
  };
  const trap = jungleIndex(0, 2);
  state.board[jungleIndex(0, 3)] = 1;
  state.board[jungleIndex(0, 2)] = -8; // 白象站在黑方陷阱里。
  assert.equal(canJungleMove(state, jungleIndex(0, 3), trap), true);

  // 进入对方兽穴直接获胜。
  state = {
    ...initial,
    board: Array.from({ length: JUNGLE_CELLS }, () => 0),
    turn: 1,
  };
  state.board[jungleIndex(7, 3)] = 1;
  const won = applyJungleMove(state, jungleIndex(7, 3), jungleIndex(8, 3));
  assert.ok(won);
  assert.equal(won.over, true);
  assert.equal(won.winner, 1);
  const move = jungleAiMove(initial, "easy");
  assert.ok(move);
  const applied = applyJungleMove(initial, move.from, move.to);
  assert.ok(applied);
});

test("pong: ball moves, scores and finishes at seven", () => {
  let state = servePingPong(createPingPongState(), 1);
  state = {
    ...state,
    targets: { black: 0, white: 100 },
  };
  let scored = 0;
  for (let index = 0; index < 4000; index += 1) {
    const result = stepPingPong(state, 1 / 30);
    state = result.state;
    if (result.scored) scored += 1;
    if (state.status === "finished") break;
  }
  assert.ok(scored >= 1);
  assert.ok(state.score.black + state.score.white >= 1);

  const six = {
    ...servePingPong(createPingPongState(), 1),
    score: { black: 6, white: 0 },
    ball: { x: PONG_WIDTH / 2, y: -10, vx: 0, vy: -100 },
  };
  const final = stepPingPong(six, 1 / 30);
  assert.equal(final.scored, 1);
  assert.equal(final.finished, true);
  assert.equal(final.state.winner, 1);

  const ai = pongAiTarget(
    servePingPong(createPingPongState(), 1),
    "white",
    "hard",
  );
  assert.ok(ai >= 0 && ai <= PONG_WIDTH);
});


function ddzCard(rank: number, suit: DoudizhuSuit = "spade"): DoudizhuCard {
  return {
    id: suit === "joker" ? `joker-${rank}` : `${suit}-${rank}`,
    rank,
    suit,
    label: rank === 16 ? "小王" : rank === 17 ? "大王" : `${rank}`,
  };
}

test("doudizhu: patterns, comparison and deck", () => {
  const deck = createDoudizhuDeck();
  assert.equal(deck.length, 54);
  assert.equal(new Set(deck.map((card) => card.id)).size, 54);
  assert.equal(sortDoudizhuCards(deck)[0].rank, 17);

  const pattern = (cards: DoudizhuCard[]) => parseDoudizhuPattern(cards);
  assert.equal(pattern([ddzCard(5)])?.type, "single");
  assert.equal(
    pattern([ddzCard(5, "spade"), ddzCard(5, "heart")])?.type,
    "pair",
  );
  assert.equal(
    pattern([ddzCard(5), ddzCard(5, "heart"), ddzCard(5, "club")])?.type,
    "triple",
  );
  assert.equal(
    pattern([
      ddzCard(5),
      ddzCard(5, "heart"),
      ddzCard(5, "club"),
      ddzCard(9),
    ])?.type,
    "triple_single",
  );
  assert.equal(
    pattern([
      ddzCard(5),
      ddzCard(5, "heart"),
      ddzCard(5, "club"),
      ddzCard(9),
      ddzCard(9, "heart"),
    ])?.type,
    "triple_pair",
  );
  const straight = [3, 4, 5, 6, 7].map((rank) => ddzCard(rank));
  assert.equal(pattern(straight)?.type, "straight");
  assert.equal(pattern([...straight, ddzCard(15)]), null);
  const pairs = [3, 3, 4, 4, 5, 5].map((rank, index) =>
    ddzCard(rank, index % 2 ? "heart" : "spade"),
  );
  assert.equal(pattern(pairs)?.type, "straight_pair");
  const airplane = [3, 3, 3, 4, 4, 4].map((rank, index) =>
    ddzCard(rank, index % 2 ? "heart" : "spade"),
  );
  assert.equal(pattern(airplane)?.type, "airplane");
  assert.equal(
    pattern([
      ...airplane,
      ddzCard(8),
      ddzCard(9),
    ])?.type,
    "airplane_single",
  );
  assert.equal(
    pattern([
      ...airplane,
      ddzCard(8, "spade"),
      ddzCard(8, "heart"),
      ddzCard(9, "spade"),
      ddzCard(9, "heart"),
    ])?.type,
    "airplane_pair",
  );
  const bomb = [
    ddzCard(7),
    ddzCard(7, "heart"),
    ddzCard(7, "club"),
    ddzCard(7, "diamond"),
  ];
  assert.equal(pattern(bomb)?.type, "bomb");
  const rocket = [ddzCard(16, "joker"), ddzCard(17, "joker")];
  assert.equal(pattern(rocket)?.type, "rocket");
  assert.equal(
    doudizhuBeats(pattern(bomb), pattern([ddzCard(15)])),
    true,
  );
  assert.equal(
    doudizhuBeats(pattern(rocket), pattern(bomb)),
    true,
  );
  assert.equal(
    doudizhuBeats(pattern([ddzCard(6)]), pattern([ddzCard(7)])),
    false,
  );
});
