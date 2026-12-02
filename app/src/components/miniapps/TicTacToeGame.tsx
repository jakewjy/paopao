import { useCallback, useEffect, useRef, useState } from "react";
import {
  TICTACTOE_CELLS,
  TICTACTOE_LINES,
  TICTACTOE_SIZE,
  createTicTacToeBoard,
  findTicTacToeWin,
  isTicTacToeFull,
  otherTicTacToeStone,
  placeTicTacToe,
  ticTacToeAiMove,
  type TicTacToeAiLevel,
  type TicTacToeBoard,
  type TicTacToeStone,
  type TicTacToeWin,
} from "../../../../shared/tictactoe.ts";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import { OnlineLobby, OnlineRoomBar } from "./OnlineLobby.tsx";
import { Icon } from "../Icon.tsx";
import "./new-board-games.css";

type Mode = "ai" | "local" | "online";

const AI_LEVELS: Array<{ id: TicTacToeAiLevel; label: string }> = [
  { id: "easy", label: "轻松" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "高手" },
];

function markLabel(stone: TicTacToeStone): string {
  return stone === 1 ? "X" : "O";
}

function sideLabel(stone: TicTacToeStone): string {
  return stone === 1 ? "黑方" : "白方";
}

function Mark({ stone }: { stone: TicTacToeStone }) {
  return stone === 1 ? (
    <span className="tt-mark x" aria-hidden="true" />
  ) : (
    <span className="tt-mark o" aria-hidden="true">
      <i />
    </span>
  );
}

/** 从棋盘上找出某一方已经连成的那条线，联机终局时用来画胜利线。 */
function lineForStone(
  board: TicTacToeBoard,
  stone: TicTacToeStone,
): number[] | null {
  for (const line of TICTACTOE_LINES) {
    if (line.every((cell) => board[cell] === stone)) return [...line];
  }
  return null;
}

function boardFromHistory(history: number[]): {
  board: TicTacToeBoard;
  turn: TicTacToeStone;
} {
  const board = createTicTacToeBoard();
  history.forEach((index, position) => {
    board[index] = position % 2 === 0 ? 1 : 2;
  });
  return { board, turn: history.length % 2 === 0 ? 1 : 2 };
}

/** 胜利线两端在 3 × 3 棋盘里的百分比坐标。 */
function cellCenter(index: number): { x: number; y: number } {
  const unit = 100 / TICTACTOE_SIZE;
  return {
    x: ((index % TICTACTOE_SIZE) + 0.5) * unit,
    y: (Math.floor(index / TICTACTOE_SIZE) + 0.5) * unit,
  };
}

export function TicTacToeGame({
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
  const [board, setBoard] = useState<TicTacToeBoard>(createTicTacToeBoard);
  const [history, setHistory] = useState<number[]>([]);
  const [turn, setTurn] = useState<TicTacToeStone>(1);
  const [winner, setWinner] = useState<TicTacToeWin | null>(null);
  const [draw, setDraw] = useState(false);
  const [lastIndex, setLastIndex] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [aiLevel, setAiLevel] = useState<TicTacToeAiLevel>("normal");
  const [humanSide, setHumanSide] = useState<TicTacToeStone>(1);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const boardRef = useRef(board);
  const historyRef = useRef(history);
  const turnRef = useRef(turn);
  const onlinePreviousRef = useRef<TicTacToeBoard | null>(null);

  boardRef.current = board;
  historyRef.current = history;
  turnRef.current = turn;

  const online = useOnlineGame({
    gameId: "tictactoe",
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
    const fresh = createTicTacToeBoard();
    boardRef.current = fresh;
    historyRef.current = [];
    turnRef.current = 1;
    setBoard(fresh);
    setHistory([]);
    setTurn(1);
    setWinner(null);
    setDraw(false);
    setLastIndex(null);
    setHover(null);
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
    (win: TicTacToeWin | null, moves: number) => {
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
        onNotice(
          win
            ? `${markLabel(win.stone)}（${sideLabel(win.stone)}）连成三子获胜`
            : "棋盘下满，和棋",
        );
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

  const place = useCallback(
    (index: number, stone: TicTacToeStone, source: TicTacToeBoard) => {
      if (winner || draw) return;
      const next = placeTicTacToe(source, index, stone);
      if (!next) return;
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      const nextHistory = [...historyRef.current, index];
      historyRef.current = nextHistory;
      setBoard(next);
      setHistory(nextHistory);
      setLastIndex(index);
      const win = findTicTacToeWin(next, index);
      if (win) {
        setWinner(win);
        setTurn(stone);
        finishLocal(win, nextHistory.length);
        return;
      }
      if (isTicTacToeFull(next)) {
        setDraw(true);
        setTurn(stone);
        finishLocal(null, nextHistory.length);
        return;
      }
      setTurn(otherTicTacToeStone(stone));
    },
    [draw, finishLocal, winner],
  );

  // 人机模式：轮到电脑时先「思考」一小会儿再落子，不要卡在 render 里。
  useEffect(() => {
    if (mode !== "ai" || winner || draw) return;
    if (turn === humanSide) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const move = ticTacToeAiMove(boardRef.current, turnRef.current, aiLevel);
      setThinking(false);
      if (move < 0) return;
      place(move, turnRef.current, boardRef.current);
    }, 360);
    return () => {
      window.clearTimeout(timer);
      setThinking(false);
    };
  }, [aiLevel, draw, humanSide, mode, place, turn, winner]);

  // 联机棋盘以服务端为准；用前后两盘的差找出最后一手，做高亮。
  const roomBoard =
    room && room.gameId === "tictactoe"
      ? (room.state as TicTacToeBoard)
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
    // 再来一局：服务端把棋盘重置成空格，旧的高亮要清掉。
    if (roomBoard.every((cell) => cell === 0)) {
      setOnlineLastIndex(null);
      return;
    }
    let found = -1;
    for (let index = 0; index < TICTACTOE_CELLS; index += 1) {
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
      const stone: TicTacToeStone = room.winnerSide === "black" ? 1 : 2;
      const line = lineForStone(activeBoard, stone);
      return line ? { stone, line } : null;
    }
    return winner;
  })();

  const gameOver =
    mode === "online" ? room?.status === "finished" : Boolean(winner) || draw;
  const myOnlineTurn = Boolean(
    room && room.status === "playing" && room.mySide === room.turnSide,
  );
  const onlineTurnStone: TicTacToeStone =
    room?.turnSide === "white" ? 2 : 1;
  const canPlay =
    mode === "online"
      ? myOnlineTurn
      : !winner && !draw && (mode !== "ai" || turn === humanSide);
  const turnStone = mode === "online" ? onlineTurnStone : turn;
  const displayedLast =
    mode === "online" ? (onlineLastIndex ?? lastIndex) : lastIndex;
  const winCells = new Set(displayedWinner?.line ?? []);
  const winStart =
    displayedWinner && displayedWinner.line.length
      ? cellCenter(displayedWinner.line[0])
      : null;
  const winEnd =
    displayedWinner && displayedWinner.line.length
      ? cellCenter(displayedWinner.line[displayedWinner.line.length - 1])
      : null;

  const handleCell = (index: number) => {
    if (mode === "online") {
      if (!myOnlineTurn || activeBoard[index] !== 0) return;
      online.move({ index });
      return;
    }
    if (winner || draw) return;
    if (mode === "ai" && turn !== humanSide) return;
    if (activeBoard[index] !== 0) return;
    place(index, turn, activeBoard);
  };

  const undo = () => {
    if (mode === "online" || thinking || winner || draw || !history.length) {
      return;
    }
    aiTokenRef.current += 1;
    setThinking(false);
    const count = mode === "ai" && history.length >= 2 ? 2 : 1;
    const nextHistory = history.slice(0, Math.max(0, history.length - count));
    const rebuilt = boardFromHistory(nextHistory);
    boardRef.current = rebuilt.board;
    historyRef.current = nextHistory;
    turnRef.current = rebuilt.turn;
    setBoard(rebuilt.board);
    setHistory(nextHistory);
    setTurn(rebuilt.turn);
    setWinner(null);
    setDraw(false);
    setLastIndex(nextHistory.at(-1) ?? null);
    setHover(null);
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
      return `${markLabel(winner.stone)}（${sideLabel(winner.stone)}）连成三子，获胜！`;
    }
    if (draw) return "棋盘下满，和棋";
    if (mode === "ai") {
      return turn === humanSide ? "轮到你落子" : "电脑思考中…";
    }
    return `${markLabel(turn)}（${sideLabel(turn)}）落子`;
  })();

  const mySideText =
    mode === "online" && room?.mySide
      ? `你执 ${room.mySide === "black" ? "X" : "O"}（${
          room.mySide === "black" ? "黑方先手" : "白方后手"
        }）`
      : "";
  const aiSideText = `${markLabel(humanSide)} · ${sideLabel(humanSide)}`;

  return (
    <div className="tt-game" data-testid="tictactoe-game">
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
          <div className="tt-toolbar-actions">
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
                    执 X 先手
                  </button>
                  <button
                    className={`mini-chip${humanSide === 2 ? " active" : ""}`}
                    onClick={() => setHumanSide(2)}
                  >
                    执 O 后手
                  </button>
                </div>
              </>
            ) : null}
            <span className="tt-toolbar-buttons">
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
          <div className={`tt-status${gameOver ? " over" : ""}`}>
            <span className={`tt-turn-indicator${gameOver ? " over" : ""}`}>
              {gameOver ? "🏁" : <Mark stone={turnStone} />}
            </span>
            <div>
              <b>{statusText}</b>
              <small>
                {mode === "online" && room
                  ? `房间 ${room.code} · 第 ${room.moveCount} 手${
                      mySideText ? ` · ${mySideText}` : ""
                    }`
                  : `${history.length} 手 · ${formatClock(elapsed)}${
                      mode === "ai" ? ` · 你执 ${aiSideText}` : ""
                    }`}
              </small>
            </div>
            {thinking ? <span className="tt-thinking">AI 思考中…</span> : null}
            <span className="tt-stat">
              {wins} 胜 / {plays} 局
            </span>
          </div>

          <div className="tt-stage">
            <div className="tt-board-wrap">
              <div
                className={`tt-board${gameOver ? " over" : ""}`}
                data-testid="tictactoe-board"
                role="grid"
                aria-label={`井字棋棋盘，3 × 3。${statusText}`}
                onPointerLeave={() => setHover(null)}
              >
                {activeBoard.map((cell, index) => {
                  const row = Math.floor(index / TICTACTOE_SIZE);
                  const col = index % TICTACTOE_SIZE;
                  const isWin = winCells.has(index);
                  const showGhost =
                    !cell && canPlay && hover === index && !gameOver;
                  return (
                    <button
                      key={index}
                      className={[
                        "tt-cell",
                        isWin ? "win" : "",
                        displayedLast === index ? "last" : "",
                        cell ? "filled" : "",
                        !cell && canPlay && !gameOver ? "open" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => handleCell(index)}
                      onPointerEnter={() => setHover(cell ? null : index)}
                      aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${
                        cell ? markLabel(cell) : "空"
                      }`}
                    >
                      {cell ? <Mark stone={cell} /> : null}
                      {showGhost ? (
                        <span className="tt-ghost">
                          <Mark stone={turnStone} />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
                {winStart && winEnd ? (
                  <svg
                    className="tt-win-line"
                    viewBox="0 0 100 100"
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
            <div className="tt-result" role="status">
              <span className="tt-result-icon">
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
                    ? `${markLabel(winner.stone)} 用 ${history.length} 手连成三子`
                    : "九格都下满了，这一局没有输家"}
                </small>
              </div>
              <button className="ghost-btn small" onClick={resetGame}>
                再来一局
              </button>
            </div>
          ) : null}

          <p className="tt-foot">
            <Icon name="help" size={13} />
            X（黑方）先手，O（白方）后手，横、竖、斜任意方向先连成三颗获胜。
            {mode === "online" ? " 联机由服务端校验每一步。" : ""}
          </p>
        </>
      ) : null}
    </div>
  );
}
