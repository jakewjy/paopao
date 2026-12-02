import { useCallback, useEffect, useRef, useState } from "react";
import {
  CONNECT4_CELLS,
  CONNECT4_COLS,
  CONNECT4_ROWS,
  connect4AiMove,
  connect4ColumnHeight,
  connect4Index,
  createConnect4Board,
  dropConnect4,
  findConnect4Win,
  isConnect4Full,
  otherConnect4Stone,
  type Connect4AiLevel,
  type Connect4Board,
  type Connect4Stone,
  type Connect4Win,
} from "../../../../shared/connect4.ts";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import { OnlineLobby, OnlineRoomBar } from "./OnlineLobby.tsx";
import { Icon } from "../Icon.tsx";
import "./new-board-games.css";

type Mode = "ai" | "local" | "online";

const AI_LEVELS: Array<{ id: Connect4AiLevel; label: string }> = [
  { id: "easy", label: "轻松" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "高手" },
];

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function discColor(stone: Connect4Stone): string {
  return stone === 1 ? "red" : "yellow";
}

function stoneLabel(stone: Connect4Stone): string {
  return stone === 1 ? "红方（黑）" : "黄方（白）";
}

/** 从棋盘上找某一方已经连成的四颗，联机终局时用来画胜利线。 */
function winLineForStone(
  board: Connect4Board,
  stone: Connect4Stone,
): number[] | null {
  for (let row = 0; row < CONNECT4_ROWS; row += 1) {
    for (let col = 0; col < CONNECT4_COLS; col += 1) {
      if (board[connect4Index(row, col)] !== stone) continue;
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
        const line: number[] = [];
        for (let step = 0; step < 4; step += 1) {
          line.push(connect4Index(row + dr * step, col + dc * step));
        }
        if (line.every((index) => board[index] === stone)) return line;
      }
    }
  }
  return null;
}

function boardFromHistory(history: number[]): {
  board: Connect4Board;
  turn: Connect4Stone;
  lastIndex: number | null;
} {
  let board = createConnect4Board();
  let stone: Connect4Stone = 1;
  let lastIndex: number | null = null;
  for (const col of history) {
    const drop = dropConnect4(board, col, stone);
    if (!drop) break;
    board = drop.board;
    lastIndex = drop.index;
    stone = otherConnect4Stone(stone);
  }
  return { board, turn: stone, lastIndex };
}

/** 胜利线两端在 7 × 6 棋盘里的坐标（row 0 在底部，SVG 里要翻转）。 */
function cellPoint(index: number): { x: number; y: number } {
  const row = Math.floor(index / CONNECT4_COLS);
  const col = index % CONNECT4_COLS;
  return { x: col + 0.5, y: CONNECT4_ROWS - 1 - row + 0.5 };
}

export function ConnectFourGame({
  game,
  stat,
  me,
  social,
  onNotice,
  onResult,
  onOnlineFinished,
  sendEvent,
  registerLeaveGuard,
  autoJoinCode,
  onAutoJoinConsumed,
  autoInviteUserId,
  onAutoInviteConsumed,
}: MiniGameProps) {
  const [mode, setMode] = useState<Mode>(
    autoJoinCode || autoInviteUserId ? "online" : "ai",
  );
  const [board, setBoard] = useState<Connect4Board>(createConnect4Board);
  const [history, setHistory] = useState<number[]>([]);
  const [turn, setTurn] = useState<Connect4Stone>(1);
  const [winner, setWinner] = useState<Connect4Win | null>(null);
  const [draw, setDraw] = useState(false);
  const [lastIndex, setLastIndex] = useState<number | null>(null);
  const [hoverCol, setHoverCol] = useState<number | null>(null);
  const [aiLevel, setAiLevel] = useState<Connect4AiLevel>("normal");
  const [humanSide, setHumanSide] = useState<Connect4Stone>(1);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const boardRef = useRef(board);
  const historyRef = useRef(history);
  const turnRef = useRef(turn);
  const onlinePreviousRef = useRef<Connect4Board | null>(null);

  boardRef.current = board;
  historyRef.current = history;
  turnRef.current = turn;

  const online = useOnlineGame({
    gameId: "connect4",
    enabled: mode === "online",
    sendEvent,
    onNotice,
    onFinished: onOnlineFinished,
    autoJoinCode,
    onAutoJoinConsumed,
    autoInviteUserId,
    onAutoInviteConsumed,
  });
  const room = online.room;

  useEffect(() => {
    if (autoJoinCode || autoInviteUserId) setMode("online");
  }, [autoJoinCode, autoInviteUserId]);

  useEffect(() => {
    registerLeaveGuard(() =>
      Boolean(
        mode === "online" &&
          online.room &&
          online.room.status !== "finished",
      ),
    );
    return () => registerLeaveGuard(null);
  }, [mode, online.room, registerLeaveGuard]);

  const resetGame = useCallback(() => {
    aiTokenRef.current += 1;
    const fresh = createConnect4Board();
    boardRef.current = fresh;
    historyRef.current = [];
    turnRef.current = 1;
    setBoard(fresh);
    setHistory([]);
    setTurn(1);
    setWinner(null);
    setDraw(false);
    setLastIndex(null);
    setHoverCol(null);
    setThinking(false);
    setElapsed(0);
    startedAtRef.current = null;
    reportedRef.current = false;
    onlinePreviousRef.current = null;
  }, []);

  useEffect(() => {
    resetGame();
  }, [mode, humanSide, resetGame]);

  const [onlineLastIndex, setOnlineLastIndex] = useState<number | null>(null);

  useEffect(() => {
    if (mode === "online") return;
    if (!history.length || winner || draw) return;
    const timer = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      setElapsed(Date.now() - startedAtRef.current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, history.length, winner, draw]);

  const finishLocal = useCallback(
    (win: Connect4Win | null, moves: number) => {
      if (mode === "online" || reportedRef.current) return;
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : 0;
      const detail = `${moves} 手`;
      reportedRef.current = true;

      if (mode === "local") {
        onResult({
          gameId: game.id,
          variant: "classic",
          mode: "local",
          result: "complete",
          durationMs: duration,
          detail,
        });
        onNotice(win ? `${stoneLabel(win.stone)}四连获胜` : "棋盘下满，和棋");
        return;
      }

      const result = win
        ? win.stone === humanSide
          ? "win"
          : "loss"
        : "draw";
      onResult({
        gameId: game.id,
        variant: "classic",
        mode: "ai",
        result,
        durationMs: duration,
        detail,
      });
      onNotice(
        result === "win"
          ? `你赢了电脑！${moves} 手`
          : result === "loss"
            ? "电脑赢了这一局，再来一把？"
            : "和棋，棋盘下满了",
      );
    },
    [game.id, humanSide, mode, onNotice, onResult],
  );

  const placeColumn = useCallback(
    (col: number, stone: Connect4Stone, source: Connect4Board) => {
      if (winner || draw) return;
      const drop = dropConnect4(source, col, stone);
      if (!drop) return;
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      const nextHistory = [...historyRef.current, col];
      historyRef.current = nextHistory;
      setBoard(drop.board);
      setHistory(nextHistory);
      setLastIndex(drop.index);
      const win = findConnect4Win(drop.board, drop.index);
      if (win) {
        setWinner(win);
        setTurn(stone);
        finishLocal(win, nextHistory.length);
        return;
      }
      if (isConnect4Full(drop.board)) {
        setDraw(true);
        setTurn(stone);
        finishLocal(null, nextHistory.length);
        return;
      }
      setTurn(otherConnect4Stone(stone));
    },
    [draw, finishLocal, winner],
  );

  // 人机模式：轮到电脑时延迟一点落子，给用户看清自己刚下在哪一列。
  useEffect(() => {
    if (mode !== "ai" || winner || draw) return;
    if (turn === humanSide) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const col = connect4AiMove(boardRef.current, turnRef.current, aiLevel);
      setThinking(false);
      if (col < 0) return;
      placeColumn(col, turnRef.current, boardRef.current);
    }, 380);
    return () => {
      window.clearTimeout(timer);
      setThinking(false);
    };
  }, [aiLevel, draw, humanSide, mode, placeColumn, turn, winner]);

  // 联机棋盘以服务端为准；用前后两盘的差找出最后一颗子（用于落子动画）。
  const roomBoard =
    room && room.gameId === "connect4"
      ? (room.state as Connect4Board)
      : null;
  const activeBoard = mode === "online" && roomBoard ? roomBoard : board;

  useEffect(() => {
    if (!roomBoard) {
      onlinePreviousRef.current = null;
      setOnlineLastIndex(null);
      return;
    }
    const previous = onlinePreviousRef.current;
    onlinePreviousRef.current = roomBoard;
    if (!previous) return;
    // 再来一局：服务端把棋盘清空，旧的落子动画要清掉。
    if (roomBoard.every((cell) => cell === 0)) {
      setOnlineLastIndex(null);
      return;
    }
    let found = -1;
    for (let index = 0; index < CONNECT4_CELLS; index += 1) {
      if (previous[index] === 0 && roomBoard[index] !== 0) {
        found = index;
        break;
      }
    }
    if (found >= 0) setOnlineLastIndex(found);
  }, [roomBoard]);

  const displayedWinner = (() => {
    if (mode === "online") {
      if (!room || room.status !== "finished" || !room.winnerSide) return null;
      const stone: Connect4Stone = room.winnerSide === "black" ? 1 : 2;
      const line = winLineForStone(activeBoard, stone);
      return line ? { stone, line } : null;
    }
    return winner;
  })();

  const gameOver =
    mode === "online" ? room?.status === "finished" : Boolean(winner) || draw;
  const myOnlineTurn = Boolean(
    room && room.status === "playing" && room.mySide === room.turnSide,
  );
  const onlineTurnStone: Connect4Stone =
    room?.turnSide === "white" ? 2 : 1;
  const canDrop =
    mode === "online"
      ? myOnlineTurn
      : !winner && !draw && (mode !== "ai" || turn === humanSide);
  const turnStone = mode === "online" ? onlineTurnStone : turn;
  const displayedLast =
    mode === "online" ? (onlineLastIndex ?? lastIndex) : lastIndex;
  const winCells = new Set(displayedWinner?.line ?? []);
  const winStart =
    displayedWinner && displayedWinner.line.length
      ? cellPoint(displayedWinner.line[0])
      : null;
  const winEnd =
    displayedWinner && displayedWinner.line.length
      ? cellPoint(displayedWinner.line[displayedWinner.line.length - 1])
      : null;

  const handleColumn = (col: number) => {
    if (mode === "online") {
      if (!myOnlineTurn) return;
      if (connect4ColumnHeight(activeBoard, col) >= CONNECT4_ROWS) return;
      online.move({ index: col });
      return;
    }
    if (!canDrop) return;
    placeColumn(col, turn, activeBoard);
  };

  const undo = () => {
    if (mode === "online" || thinking || winner || draw || !history.length) {
      return;
    }
    aiTokenRef.current += 1;
    setThinking(false);
    const steps = mode === "ai" && history.length >= 2 ? 2 : 1;
    const nextHistory = history.slice(0, Math.max(0, history.length - steps));
    const rebuilt = boardFromHistory(nextHistory);
    boardRef.current = rebuilt.board;
    historyRef.current = nextHistory;
    turnRef.current = rebuilt.turn;
    setBoard(rebuilt.board);
    setHistory(nextHistory);
    setTurn(rebuilt.turn);
    setWinner(null);
    setDraw(false);
    setLastIndex(rebuilt.lastIndex);
    setHoverCol(null);
    reportedRef.current = false;
    if (!nextHistory.length) {
      startedAtRef.current = null;
      setElapsed(0);
    }
  };

  const variantStat = stat?.variants.find((item) => item.variant === "classic");
  const wins = variantStat?.wins ?? 0;
  const plays = variantStat?.plays ?? 0;

  const statusText = (() => {
    if (mode === "online") {
      if (!room) return "选择一种联机方式";
      if (room.status === "waiting") return "等待好友加入房间";
      if (room.status === "finished") {
        return room.winnerSide === null
          ? "和棋"
          : room.winnerSide === room.mySide
            ? "你赢了这一局"
            : "你输了这一局";
      }
      return room.turnSide === room.mySide ? "轮到你落子" : "等待对方落子";
    }
    if (winner) {
      if (mode === "ai") {
        return winner.stone === humanSide ? "你赢了！" : "电脑赢了";
      }
      return `${stoneLabel(winner.stone)}四连，获胜！`;
    }
    if (draw) return "棋盘下满，和棋";
    if (mode === "ai") {
      return turn === humanSide ? "轮到你落子" : "电脑思考中…";
    }
    return `${stoneLabel(turn)}落子`;
  })();

  const mySideText =
    mode === "online" && room?.mySide
      ? `你执 ${room.mySide === "black" ? "红（黑方）" : "黄（白方）"}`
      : "";

  return (
    <div className="c4-game" data-testid="connect4-game">
      <div className="mini-game-toolbar">
        <div className="segmented mini-segmented" role="tablist" aria-label="对战模式">
          {(
            [
              { id: "ai", label: "人机" },
              { id: "local", label: "双人" },
              { id: "online", label: "联机" },
            ] as Array<{ id: Mode; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={mode === item.id}
              className={`segmented-item${mode === item.id ? " active" : ""}`}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {mode !== "online" ? (
          <div className="c4-toolbar-actions">
            {mode === "ai" ? (
              <>
                <div className="mini-chip-group" aria-label="电脑难度">
                  {AI_LEVELS.map((level) => (
                    <button
                      key={level.id}
                      className={`mini-chip${aiLevel === level.id ? " active" : ""}`}
                      onClick={() => setAiLevel(level.id)}
                    >
                      {level.label}
                    </button>
                  ))}
                </div>
                <div className="mini-chip-group" aria-label="选择先后手">
                  <button
                    className={`mini-chip${humanSide === 1 ? " active" : ""}`}
                    onClick={() => setHumanSide(1)}
                  >
                    执红先手
                  </button>
                  <button
                    className={`mini-chip${humanSide === 2 ? " active" : ""}`}
                    onClick={() => setHumanSide(2)}
                  >
                    执黄后手
                  </button>
                </div>
              </>
            ) : null}
            <span className="c4-toolbar-buttons">
              <button
                className="ghost-btn small"
                onClick={undo}
                disabled={!history.length || thinking || Boolean(winner) || draw}
              >
                <Icon name="undo" size={14} />
                悔棋
              </button>
              <button className="ghost-btn small" onClick={resetGame}>
                <Icon name="refresh" size={14} />
                重开
              </button>
            </span>
          </div>
        ) : null}
      </div>

      {mode === "online" && !room ? (
        <OnlineLobby
          game={game}
          online={online}
          social={social}
          me={me}
          onNotice={onNotice}
        />
      ) : null}

      {mode === "online" && room && room.status !== "waiting" ? (
        <OnlineRoomBar
          room={room}
          me={me}
          social={social}
          onResign={online.resign}
          onRematch={online.rematch}
          onLeave={online.leave}
        />
      ) : null}

      {mode === "online" && room && room.status === "waiting" ? (
        <OnlineLobby
          game={game}
          online={online}
          social={social}
          me={me}
          onNotice={onNotice}
        />
      ) : null}

      {!(mode === "online" && (!room || room.status === "waiting")) ? (
        <>
          <div className={`c4-status${gameOver ? " over" : ""}`}>
            <span className={`c4-turn-disc ${discColor(turnStone)}${gameOver ? " over" : ""}`}>
              {gameOver ? "🏁" : ""}
            </span>
            <div>
              <b>{statusText}</b>
              <small>
                {mode === "online" && room
                  ? `房间 ${room.code} · 第 ${room.moveCount} 手${
                      mySideText ? ` · ${mySideText}` : ""
                    }`
                  : `${history.length} 手 · ${formatClock(elapsed)}`}
              </small>
            </div>
            {thinking ? <span className="c4-thinking">AI 思考中…</span> : null}
            <span className="c4-stat">
              {wins} 胜 / {plays} 局
            </span>
          </div>

          <div className="c4-stage">
            <div className="c4-board-wrap">
              <div
                className="c4-board"
                data-testid="connect4-board"
                role="grid"
                aria-label={`四子棋棋盘，7 × 6。${statusText}`}
                onPointerLeave={() => setHoverCol(null)}
              >
                {Array.from({ length: CONNECT4_COLS }).map((_, col) => {
                  const height = connect4ColumnHeight(activeBoard, col);
                  const full = height >= CONNECT4_ROWS;
                  const hot =
                    hoverCol === col && canDrop && !full && !gameOver;
                  return (
                    <button
                      key={col}
                      className={`c4-col${hot ? " hot" : ""}`}
                      onClick={() => handleColumn(col)}
                      onPointerEnter={() => setHoverCol(col)}
                      aria-label={`第 ${col + 1} 列，${
                        full ? "已满" : height === 0 ? "空" : `已有 ${height} 颗棋子`
                      }`}
                    >
                      {Array.from({ length: CONNECT4_ROWS }).map((__, offset) => {
                        const row = CONNECT4_ROWS - 1 - offset;
                        const index = connect4Index(row, col);
                        const stone = activeBoard[index];
                        const isWin = winCells.has(index);
                        const isLast = displayedLast === index;
                        const ghost =
                          !stone &&
                          hot &&
                          !full &&
                          row === height;
                        return (
                          <span
                            key={row}
                            className={[
                              "c4-cell",
                              isWin ? "win" : "",
                              isLast ? "last" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                          >
                            {stone ? (
                              <span
                                className={`c4-disc ${discColor(stone)}${
                                  isLast ? " drop" : ""
                                }${isWin ? " win" : ""}`}
                              />
                            ) : null}
                            {ghost ? (
                              <span
                                className={`c4-disc ghost ${discColor(turnStone)}`}
                              />
                            ) : null}
                          </span>
                        );
                      })}
                    </button>
                  );
                })}
                {winStart && winEnd ? (
                  <svg
                    className="c4-win-line"
                    viewBox={`0 0 ${CONNECT4_COLS} ${CONNECT4_ROWS}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <line
                      x1={winStart.x}
                      y1={winStart.y}
                      x2={winEnd.x}
                      y2={winEnd.y}
                    />
                  </svg>
                ) : null}
              </div>
            </div>
          </div>

          {mode !== "online" && (winner || draw) ? (
            <div className="c4-result" role="status">
              <span className="c4-result-icon">
                {winner
                  ? mode === "ai"
                    ? winner.stone === humanSide
                      ? "🏆"
                      : "🤖"
                    : "🏆"
                  : "🤝"}
              </span>
              <div>
                <b>{statusText}</b>
                <small>
                  {winner
                    ? `${stoneLabel(winner.stone)}用 ${history.length} 手连成四子`
                    : "四十二个格子都下满了，这一局没有输家"}
                </small>
              </div>
              <button className="ghost-btn small" onClick={resetGame}>
                再来一局
              </button>
            </div>
          ) : null}

          <p className="c4-foot">
            <Icon name="help" size={13} />
            红方（黑方）先手，黄方（白方）后手。选一列落子，横、竖、斜先连成四颗获胜；
            手机可以直接点列。
            {mode === "online" ? " 联机由服务端校验每一步。" : ""}
          </p>
        </>
      ) : null}
    </div>
  );
}
