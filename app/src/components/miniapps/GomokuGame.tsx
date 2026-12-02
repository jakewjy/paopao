import { useCallback, useEffect, useRef, useState } from "react";
import {
  GOMOKU_SIZE,
  createGomokuBoard,
  findGomokuWin,
  gomokuAiMove,
  gomokuIndex,
  isGomokuFull,
  placeGomokuStone,
  type GomokuAiLevel,
  type GomokuBoard,
  type GomokuStone,
  type GomokuWin,
} from "../../../../shared/gomoku.ts";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import { OnlineLobby, OnlineRoomBar } from "./OnlineLobby.tsx";
import { Icon } from "../Icon.tsx";

type Mode = "ai" | "local" | "online";

const BOARD = 600;
const PAD = 30;
const STEP = (BOARD - PAD * 2) / (GOMOKU_SIZE - 1);
const STONE_RADIUS = STEP * 0.42;

const AI_LEVELS: Array<{ id: GomokuAiLevel; label: string }> = [
  { id: "easy", label: "轻松" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "高手" },
];

function stoneAt(index: number): { x: number; y: number } {
  const col = index % GOMOKU_SIZE;
  const row = Math.floor(index / GOMOKU_SIZE);
  return { x: PAD + col * STEP, y: PAD + row * STEP };
}

function boardFromHistory(history: number[]): {
  board: GomokuBoard;
  turn: GomokuStone;
} {
  const board = createGomokuBoard();
  history.forEach((index, position) => {
    board[index] = position % 2 === 0 ? 1 : 2;
  });
  return { board, turn: history.length % 2 === 0 ? 1 : 2 };
}

function starPoints(): number[] {
  return [3, 7, 11].flatMap((row) =>
    [3, 7, 11].map((col) => gomokuIndex(row, col)),
  );
}

function scoreWinner(stone: GomokuStone, humanSide: GomokuStone): "win" | "loss" {
  return stone === humanSide ? "win" : "loss";
}

export function GomokuGame({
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
  const [board, setBoard] = useState<GomokuBoard>(createGomokuBoard);
  const [history, setHistory] = useState<number[]>([]);
  const [turn, setTurn] = useState<GomokuStone>(1);
  const [winner, setWinner] = useState<GomokuWin | null>(null);
  const [draw, setDraw] = useState(false);
  const [lastIndex, setLastIndex] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [aiLevel, setAiLevel] = useState<GomokuAiLevel>("normal");
  const [humanSide, setHumanSide] = useState<GomokuStone>(1);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const boardRef = useRef(board);
  const historyRef = useRef(history);
  const turnRef = useRef(turn);
  const onlineBoardRef = useRef<GomokuBoard | null>(null);

  boardRef.current = board;
  historyRef.current = history;
  turnRef.current = turn;

  const online = useOnlineGame({
    gameId: "gomoku",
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
    setBoard(createGomokuBoard());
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
    onlineBoardRef.current = null;
  }, []);

  useEffect(() => {
    resetGame();
  }, [mode, humanSide, resetGame]);

  const playable = history.length > 0 && !winner && !draw;
  useEffect(() => {
    if (!playable || startedAtRef.current === null) return;
    const timer = window.setInterval(() => {
      setElapsed(Date.now() - (startedAtRef.current ?? Date.now()));
    }, 500);
    return () => window.clearInterval(timer);
  }, [playable]);

  const finishLocal = useCallback(
    (win: GomokuWin | null, nextHistory: number[]) => {
      if (mode === "online" || reportedRef.current) return;
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : 0;
      reportedRef.current = true;
      if (mode === "local") {
        onResult({
          gameId: game.id,
          variant: "classic",
          mode: "local",
          result: "complete",
          durationMs: duration,
          detail: `${nextHistory.length} 手`,
        });
        onNotice(win ? `${win.stone === 1 ? "黑棋" : "白棋"}赢了这一局` : "和棋");
        return;
      }
      const result = win ? scoreWinner(win.stone, humanSide) : "draw";
      onResult({
        gameId: game.id,
        variant: "classic",
        mode: "ai",
        result,
        durationMs: duration,
        detail: `${nextHistory.length} 手`,
      });
      onNotice(
        result === "win"
          ? `你赢了电脑！${nextHistory.length} 手`
          : result === "loss"
            ? "电脑赢了这一局，再来一把？"
            : "和棋，棋盘下满了",
      );
    },
    [game.id, humanSide, mode, onNotice, onResult],
  );

  const place = useCallback(
    (index: number, stone: GomokuStone, source: GomokuBoard) => {
      if (winner || draw) return;
      if (index < 0 || index >= GOMOKU_SIZE * GOMOKU_SIZE) return;
      if (source[index] !== 0) return;
      const next = placeGomokuStone(source, index, stone);
      if (!next) return;
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      const nextHistory = [...historyRef.current, index];
      setBoard(next);
      setHistory(nextHistory);
      setLastIndex(index);
      const win = findGomokuWin(next, index);
      if (win) {
        setWinner(win);
        finishLocal(win, nextHistory);
        return;
      }
      if (isGomokuFull(next)) {
        setDraw(true);
        finishLocal(null, nextHistory);
        return;
      }
      setTurn(stone === 1 ? 2 : 1);
    },
    [draw, finishLocal, winner],
  );

  // 人机模式下轮到电脑：延迟一点落子，让用户看清自己刚下在哪里。
  useEffect(() => {
    if (mode !== "ai" || winner || draw) return;
    if (turn === humanSide) return;
    if (!historyRef.current.length && humanSide === 1) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const move = gomokuAiMove(boardRef.current, turnRef.current, aiLevel);
      setThinking(false);
      if (move < 0) return;
      place(move, turnRef.current, boardRef.current);
    }, 320);
    return () => {
      window.clearTimeout(timer);
      setThinking(false);
    };
  }, [aiLevel, draw, humanSide, mode, place, turn, winner]);

  // 联机棋盘：从房间状态里取，并用前后两手的棋盘差找出最后一颗子。
  const roomBoard =
    room && room.gameId === "gomoku"
      ? (room.state as GomokuBoard)
      : null;
  const activeBoard = mode === "online" && roomBoard ? roomBoard : board;

  const [onlineLastIndex, setOnlineLastIndex] = useState<number | null>(null);
  useEffect(() => {
    if (!roomBoard) {
      onlineBoardRef.current = null;
      setOnlineLastIndex(null);
      return;
    }
    const previousBoard = onlineBoardRef.current;
    onlineBoardRef.current = roomBoard;
    if (!previousBoard) return;
    let found = -1;
    for (let index = 0; index < roomBoard.length; index += 1) {
      if (previousBoard[index] === 0 && roomBoard[index] !== 0) {
        found = index;
        break;
      }
    }
    if (found >= 0) setOnlineLastIndex(found);
  }, [roomBoard]);

  const displayedLast =
    mode === "online" ? onlineLastIndex ?? lastIndex : lastIndex;
  const displayedWinner =
    mode === "online" && room?.winnerSide
      ? {
          stone: room.winnerSide === "black" ? (1 as const) : (2 as const),
          line:
            findGomokuWin(activeBoard, onlineLastIndex ?? -1)?.line ?? [],
        }
      : winner;

  const myOnlineTurn = Boolean(
    room &&
      room.status === "playing" &&
      room.mySide === room.turnSide,
  );

  const handleBoardClick = (event: React.MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = BOARD / rect.width;
    const x = (event.clientX - rect.left) * scale;
    const y = (event.clientY - rect.top) * scale;
    const col = Math.round((x - PAD) / STEP);
    const row = Math.round((y - PAD) / STEP);
    if (col < 0 || col >= GOMOKU_SIZE || row < 0 || row >= GOMOKU_SIZE) return;
    const center = stoneAt(gomokuIndex(row, col));
    if (Math.hypot(x - center.x, y - center.y) > STEP * 0.55) return;
    const index = gomokuIndex(row, col);

    if (mode === "online") {
      if (!myOnlineTurn || roomBoard?.[index] !== 0) return;
      online.move({ index });
      return;
    }
    if (winner || draw) return;
    if (mode === "ai" && turn !== humanSide) return;
    if (activeBoard[index] !== 0) return;
    place(index, turn, activeBoard);
  };

  const handleBoardMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (mode === "online" && !myOnlineTurn) {
      setHover(null);
      return;
    }
    if (mode === "ai" && turn !== humanSide) {
      setHover(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = BOARD / rect.width;
    const x = (event.clientX - rect.left) * scale;
    const y = (event.clientY - rect.top) * scale;
    const col = Math.round((x - PAD) / STEP);
    const row = Math.round((y - PAD) / STEP);
    if (col < 0 || col >= GOMOKU_SIZE || row < 0 || row >= GOMOKU_SIZE) {
      setHover(null);
      return;
    }
    const index = gomokuIndex(row, col);
    const center = stoneAt(index);
    if (
      Math.hypot(x - center.x, y - center.y) > STEP * 0.55 ||
      activeBoard[index] !== 0
    ) {
      setHover(null);
      return;
    }
    setHover(index);
  };

  const undo = () => {
    if (mode === "online" || thinking || winner || draw || !history.length) {
      return;
    }
    const count = mode === "ai" && history.length >= 2 ? 2 : 1;
    const nextHistory = history.slice(0, Math.max(0, history.length - count));
    const rebuilt = boardFromHistory(nextHistory);
    setBoard(rebuilt.board);
    setHistory(nextHistory);
    setTurn(rebuilt.turn);
    setWinner(null);
    setDraw(false);
    setLastIndex(nextHistory.at(-1) ?? null);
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
      return winner.stone === 1 ? "黑棋五连，获胜！" : "白棋五连，获胜！";
    }
    if (draw) return "棋盘下满，和棋";
    if (mode === "ai") {
      return turn === humanSide
        ? thinking
          ? "电脑思考中…"
          : "轮到你落子"
        : "电脑思考中…";
    }
    return turn === 1 ? "黑棋落子" : "白棋落子";
  })();

  const winLine = displayedWinner?.line ?? [];
  const startPoint = winLine.length
    ? stoneAt(winLine[0])
    : null;
  const endPoint = winLine.length ? stoneAt(winLine[winLine.length - 1]) : null;

  return (
    <div className="gomoku-game" data-testid="gomoku-game">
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
          <div className="gomoku-toolbar-actions">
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
                <div className="mini-chip-group" aria-label="执黑执白">
                  <button
                    className={`mini-chip${humanSide === 1 ? " active" : ""}`}
                    onClick={() => setHumanSide(1)}
                  >
                    执黑
                  </button>
                  <button
                    className={`mini-chip${humanSide === 2 ? " active" : ""}`}
                    onClick={() => setHumanSide(2)}
                  >
                    执白
                  </button>
                </div>
              </>
            ) : null}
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
          <div className="gomoku-status">
            <span className={`gomoku-turn-stone ${turn === 1 ? "black" : "white"}`}>
              {winner || draw || (room && room.status === "finished")
                ? "🏁"
                : mode === "online"
                  ? room?.turnSide === "black"
                    ? "●"
                    : "○"
                  : turn === 1
                    ? "●"
                    : "○"}
            </span>
            <div>
              <b>{statusText}</b>
              <small>
                {mode === "online" && room
                  ? `房间 ${room.code} · 第 ${room.moveCount} 手`
                  : `${history.length} 手 · ${formatClock(elapsed)}`}
              </small>
            </div>
            {thinking ? <span className="gomoku-thinking">AI 思考中…</span> : null}
            <span className="gomoku-stat">
              {wins} 胜 / {plays} 局
            </span>
          </div>

          <div className="gomoku-stage">
            <div className="gomoku-board-wrap">
              <svg
                className="gomoku-board-svg"
                viewBox={`0 0 ${BOARD} ${BOARD}`}
                role="application"
                aria-label={`五子棋棋盘，15 × 15。${statusText}`}
                onClick={handleBoardClick}
                onPointerMove={handleBoardMove}
                onPointerLeave={() => setHover(null)}
              >
                <defs>
                  <radialGradient id="gomoku-black" cx="35%" cy="30%" r="75%">
                    <stop offset="0%" stopColor="#5b5b5e" />
                    <stop offset="55%" stopColor="#1c1c1e" />
                    <stop offset="100%" stopColor="#000000" />
                  </radialGradient>
                  <radialGradient id="gomoku-white" cx="35%" cy="30%" r="75%">
                    <stop offset="0%" stopColor="#ffffff" />
                    <stop offset="70%" stopColor="#f2f2f4" />
                    <stop offset="100%" stopColor="#d8d8dc" />
                  </radialGradient>
                  <filter id="gomoku-shadow" x="-30%" y="-30%" width="160%" height="160%">
                    <feDropShadow dx="0" dy="1.5" stdDeviation="1.6" floodOpacity="0.35" />
                  </filter>
                </defs>
                <rect
                  x="0"
                  y="0"
                  width={BOARD}
                  height={BOARD}
                  rx="18"
                  className="gomoku-board-bg"
                />
                {Array.from({ length: GOMOKU_SIZE }).map((_, index) => {
                  const position = PAD + index * STEP;
                  return (
                    <g key={index}>
                      <line
                        x1={PAD}
                        y1={position}
                        x2={BOARD - PAD}
                        y2={position}
                        className="gomoku-line"
                      />
                      <line
                        x1={position}
                        y1={PAD}
                        x2={position}
                        y2={BOARD - PAD}
                        className="gomoku-line"
                      />
                    </g>
                  );
                })}
                {starPoints().map((index) => {
                  const point = stoneAt(index);
                  return (
                    <circle
                      key={`star-${index}`}
                      cx={point.x}
                      cy={point.y}
                      r={3.2}
                      className="gomoku-star"
                    />
                  );
                })}
                {startPoint && endPoint ? (
                  <line
                    x1={startPoint.x}
                    y1={startPoint.y}
                    x2={endPoint.x}
                    y2={endPoint.y}
                    className="gomoku-win-line"
                  />
                ) : null}
                {activeBoard.map((stone, index) => {
                  if (!stone) return null;
                  const point = stoneAt(index);
                  const isLast = displayedLast === index;
                  return (
                    <g key={`stone-${index}`}>
                      <circle
                        cx={point.x}
                        cy={point.y}
                        r={STONE_RADIUS}
                        fill={
                          stone === 1
                            ? "url(#gomoku-black)"
                            : "url(#gomoku-white)"
                        }
                        className={`gomoku-stone ${stone === 1 ? "black" : "white"}`}
                        filter="url(#gomoku-shadow)"
                      />
                      {isLast ? (
                        <circle
                          cx={point.x}
                          cy={point.y}
                          r={STONE_RADIUS * 0.28}
                          className="gomoku-last"
                        />
                      ) : null}
                    </g>
                  );
                })}
                {hover !== null &&
                activeBoard[hover] === 0 &&
                !winner &&
                !draw &&
                (mode !== "online" || myOnlineTurn) ? (
                  (() => {
                    const point = stoneAt(hover);
                    const stone =
                      mode === "online"
                        ? room?.mySide === "black"
                          ? 1
                          : 2
                        : turn;
                    return (
                      <circle
                        cx={point.x}
                        cy={point.y}
                        r={STONE_RADIUS}
                        className={`gomoku-ghost ${stone === 1 ? "black" : "white"}`}
                      />
                    );
                  })()
                ) : null}
              </svg>
            </div>
          </div>

          <p className="gomoku-foot">
            <Icon name="help" size={13} />
            黑棋先行，横、竖、斜任意方向先连成五颗获胜。手机直接点棋盘落子。
          </p>
        </>
      ) : null}

    </div>
  );
}
