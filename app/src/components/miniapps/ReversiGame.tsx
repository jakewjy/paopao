import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  REVERSI_CELLS,
  REVERSI_SIZE,
  applyReversiMove,
  createReversiState,
  legalReversiMoves,
  otherReversiStone,
  reversiAiMove,
  reversiFlips,
  reversiScores,
  reversiStatus,
  type ReversiAiLevel,
  type ReversiState,
  type ReversiStatus,
  type ReversiStone,
} from "../../../../shared/reversi.ts";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import { OnlineLobby, OnlineRoomBar } from "./OnlineLobby.tsx";
import { Icon } from "../Icon.tsx";
import "./new-board-games.css";

type Mode = "ai" | "local" | "online";

const AI_LEVELS: Array<{ id: ReversiAiLevel; label: string }> = [
  { id: "easy", label: "轻松" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "高手" },
];

const FILES = "abcdefgh";

function stoneLabel(stone: ReversiStone): string {
  return stone === 1 ? "黑方" : "白方";
}

function discColor(stone: ReversiStone): string {
  return stone === 1 ? "black" : "white";
}

function cellName(index: number): string {
  const row = Math.floor(index / REVERSI_SIZE);
  const col = index % REVERSI_SIZE;
  return `${FILES[col]}${row + 1}`;
}

export function ReversiGame({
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
  const [state, setState] = useState<ReversiState>(createReversiState);
  const [snapshots, setSnapshots] = useState<ReversiState[]>([]);
  const [lastMove, setLastMove] = useState<number | null>(null);
  const [flippedCells, setFlippedCells] = useState<number[]>([]);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [aiLevel, setAiLevel] = useState<ReversiAiLevel>("normal");
  const [humanSide, setHumanSide] = useState<ReversiStone>(1);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const stateRef = useRef(state);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const onlinePreviousRef = useRef<ReversiState | null>(null);
  const [onlineMark, setOnlineMark] = useState<{
    index: number | null;
    flips: number[];
  }>({ index: null, flips: [] });

  stateRef.current = state;

  const online = useOnlineGame({
    gameId: "reversi",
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
    const fresh = createReversiState();
    stateRef.current = fresh;
    setState(fresh);
    setSnapshots([]);
    setLastMove(null);
    setFlippedCells([]);
    setHoverIndex(null);
    setThinking(false);
    setElapsed(0);
    startedAtRef.current = null;
    reportedRef.current = false;
    onlinePreviousRef.current = null;
  }, []);

  useEffect(() => {
    resetGame();
  }, [mode, humanSide, resetGame]);

  const roomState =
    room && room.gameId === "reversi"
      ? (room.state as ReversiState)
      : null;
  const activeState = mode === "online" && roomState ? roomState : state;
  const status = useMemo(() => reversiStatus(activeState), [activeState]);
  const legal = useMemo(
    () => legalReversiMoves(activeState.board, activeState.turn),
    [activeState.board, activeState.turn],
  );
  const scores = useMemo(
    () => reversiScores(activeState.board),
    [activeState.board],
  );
  const gameOver =
    mode === "online" ? room?.status === "finished" : status.over;
  const myOnlineTurn = Boolean(
    room && room.status === "playing" && room.mySide === room.turnSide,
  );
  const canPlace =
    mode === "online"
      ? myOnlineTurn && !gameOver
      : !status.over && (mode !== "ai" || activeState.turn === humanSide);

  useEffect(() => {
    if (mode === "online") return;
    if (state.moves === 0 || status.over) return;
    const timer = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      setElapsed(Date.now() - startedAtRef.current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, state.moves, status.over]);

  const finishLocal = useCallback(
    (finalStatus: ReversiStatus, moves: number) => {
      if (mode === "online" || reportedRef.current) return;
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : 0;
      const score = `黑 ${finalStatus.black} : 白 ${finalStatus.white}`;
      const detail = `${moves} 手 · ${score}`;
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
          finalStatus.winner === null
            ? `和棋，${score}`
            : `${stoneLabel(finalStatus.winner)}获胜，${score}`,
        );
        return;
      }

      const result =
        finalStatus.winner === null
          ? "draw"
          : finalStatus.winner === humanSide
            ? "win"
            : "loss";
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
          ? `你赢了电脑！${score}`
          : result === "loss"
            ? `电脑赢了这一局 · ${score}`
            : `和棋，${score}`,
      );
    },
    [game.id, humanSide, mode, onNotice, onResult],
  );

  const performMove = useCallback(
    (index: number) => {
      const before = stateRef.current;
      const next = applyReversiMove(before, index);
      if (!next) return;
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      const flips: number[] = [];
      for (let cell = 0; cell < REVERSI_CELLS; cell += 1) {
        if (cell !== index && before.board[cell] !== next.board[cell]) {
          flips.push(cell);
        }
      }
      stateRef.current = next;
      setState(next);
      setSnapshots((previous) => [...previous, before]);
      setLastMove(index);
      setFlippedCells(flips);
      setHoverIndex(null);
      const nextStatus = reversiStatus(next);
      if (nextStatus.over) {
        finishLocal(nextStatus, next.moves);
      } else if (next.passes === 1) {
        onNotice(
          `${stoneLabel(otherReversiStone(before.turn))}无棋可下，自动跳过`,
        );
      }
    },
    [finishLocal, onNotice],
  );

  // 人机模式：轮到电脑时先「思考」一小会儿。若对手被自动跳过，
  // 电脑会连续走两手，所以这里依赖 moves 重新触发。
  useEffect(() => {
    if (mode !== "ai" || status.over) return;
    if (activeState.turn === humanSide) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const move = reversiAiMove(stateRef.current, aiLevel);
      setThinking(false);
      if (move < 0) return;
      performMove(move);
    }, 460);
    return () => {
      window.clearTimeout(timer);
      setThinking(false);
    };
  }, [
    activeState.moves,
    activeState.turn,
    aiLevel,
    humanSide,
    mode,
    performMove,
    status.over,
  ]);

  // 联机：用前后两盘棋的差找出刚落的子和被翻的棋子，做翻转动画。
  useEffect(() => {
    if (!roomState) {
      onlinePreviousRef.current = null;
      setOnlineMark({ index: null, flips: [] });
      return;
    }
    const previous = onlinePreviousRef.current;
    onlinePreviousRef.current = roomState;
    if (!previous) return;
    if (roomState.moves < previous.moves) {
      // 再来一局：服务端把棋盘重置回初始四子。
      setOnlineMark({ index: null, flips: [] });
      return;
    }
    let placed = -1;
    const flips: number[] = [];
    for (let index = 0; index < REVERSI_CELLS; index += 1) {
      if (previous.board[index] === roomState.board[index]) continue;
      if (previous.board[index] === 0) placed = index;
      else flips.push(index);
    }
    if (placed >= 0) setOnlineMark({ index: placed, flips });
  }, [roomState]);

  const activeLast = mode === "online" ? onlineMark.index : lastMove;
  const activeFlips = mode === "online" ? onlineMark.flips : flippedCells;

  const previewFlips = useMemo(() => {
    if (hoverIndex === null || !canPlace || gameOver) return new Set<number>();
    if (!legal.includes(hoverIndex)) return new Set<number>();
    return new Set(
      reversiFlips(activeState.board, hoverIndex, activeState.turn),
    );
  }, [
    activeState.board,
    activeState.turn,
    canPlace,
    gameOver,
    hoverIndex,
    legal,
  ]);

  const handleCell = (index: number) => {
    if (gameOver) return;
    if (!legal.includes(index)) return;
    if (mode === "online") {
      if (!myOnlineTurn) return;
      online.move({ index });
      return;
    }
    if (mode === "ai" && activeState.turn !== humanSide) return;
    performMove(index);
  };

  const undo = () => {
    if (mode === "online" || thinking || status.over || !snapshots.length) {
      return;
    }
    aiTokenRef.current += 1;
    setThinking(false);
    const steps = mode === "ai" && snapshots.length >= 2 ? 2 : 1;
    const target = snapshots[snapshots.length - steps];
    if (!target) return;
    stateRef.current = target;
    setState(target);
    setSnapshots((previous) =>
      previous.slice(0, Math.max(0, previous.length - steps)),
    );
    setLastMove(null);
    setFlippedCells([]);
    setHoverIndex(null);
    reportedRef.current = false;
    if (target.moves === 0) {
      startedAtRef.current = null;
      setElapsed(0);
    }
  };

  const variantStat = stat?.variants.find((item) => item.variant === "classic");
  const wins = variantStat?.wins ?? 0;
  const plays = variantStat?.plays ?? 0;

  const totalDiscs = scores.black + scores.white;
  const blackShare = totalDiscs
    ? Math.round((scores.black / totalDiscs) * 100)
    : 50;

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
    if (status.over) {
      if (status.winner === null) {
        return `和棋，黑 ${status.black} : 白 ${status.white}`;
      }
      if (mode === "ai") {
        return status.winner === humanSide ? "你赢了！" : "电脑赢了";
      }
      return `${stoneLabel(status.winner)}获胜，黑 ${status.black} : 白 ${status.white}`;
    }
    if (mode === "ai") {
      return activeState.turn === humanSide ? "轮到你落子" : "电脑思考中…";
    }
    return `${stoneLabel(activeState.turn)}落子`;
  })();

  const mySideText =
    mode === "online" && room?.mySide
      ? `你执 ${room.mySide === "black" ? "黑（先手）" : "白（后手）"}`
      : "";
  const turnLabel =
    mode === "online" ? (room?.turnSide === "white" ? "白方" : "黑方") : stoneLabel(activeState.turn);

  return (
    <div className="rv-game" data-testid="reversi-game">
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
          <div className="rv-toolbar-actions">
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
                    执黑先手
                  </button>
                  <button
                    className={`mini-chip${humanSide === 2 ? " active" : ""}`}
                    onClick={() => setHumanSide(2)}
                  >
                    执白后手
                  </button>
                </div>
              </>
            ) : null}
            <span className="rv-toolbar-buttons">
              <button
                className="ghost-btn small"
                onClick={undo}
                disabled={!snapshots.length || thinking || status.over}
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
          <div className={`rv-status${gameOver ? " over" : ""}`}>
            <span className={`rv-turn-disc ${discColor(mode === "online" ? (room?.turnSide === "white" ? 2 : 1) : activeState.turn)}${gameOver ? " over" : ""}`}>
              {gameOver ? "🏁" : ""}
            </span>
            <div>
              <b>{statusText}</b>
              <small>
                {mode === "online" && room
                  ? `房间 ${room.code} · 第 ${room.moveCount} 手${
                      mySideText ? ` · ${mySideText}` : ""
                    }`
                  : `${activeState.moves} 手 · ${formatClock(elapsed)}${
                      mode === "ai" ? ` · 你执 ${stoneLabel(humanSide)}` : ""
                    }`}
              </small>
            </div>
            {thinking ? <span className="rv-thinking">AI 思考中…</span> : null}
            <span className="rv-stat">
              {wins} 胜 / {plays} 局
            </span>
          </div>

          <div className="rv-scoreboard" aria-label="双方棋子数">
            <span className="rv-score black">
              <i />
              黑 {scores.black}
            </span>
            <span className="rv-meter">
              <i style={{ width: `${blackShare}%` }} />
            </span>
            <span className="rv-score white">
              <i />
              白 {scores.white}
            </span>
            <span className="rv-turn-note">
              {gameOver ? "对局结束" : `${turnLabel}落子`}
            </span>
          </div>

          <div className="rv-stage">
            <div className="rv-board-wrap">
              <div
                className="rv-board"
                data-testid="reversi-board"
                role="grid"
                aria-label={`黑白棋棋盘，8 × 8。${statusText}`}
                onPointerLeave={() => setHoverIndex(null)}
              >
                {Array.from({ length: REVERSI_CELLS }).map((_, index) => {
                  const cell = activeState.board[index];
                  const isLegal = !gameOver && canPlace && legal.includes(index);
                  const isLast = activeLast === index;
                  const isFlipping = activeFlips.includes(index);
                  const willFlip = isLegal && previewFlips.has(index);
                  return (
                    <button
                      key={index}
                      className={[
                        "rv-cell",
                        isLegal ? "legal" : "",
                        isLast ? "last" : "",
                        willFlip ? "will-flip" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => handleCell(index)}
                      onPointerEnter={() =>
                        setHoverIndex(cell ? null : index)
                      }
                      aria-label={`${cellName(index)}，${
                        cell ? (cell === 1 ? "黑棋" : "白棋") : "空"
                      }${isLegal ? "，可以落子" : ""}`}
                    >
                      {cell ? (
                        <span
                          className={`rv-disc ${discColor(cell)}${
                            isFlipping ? " flip" : ""
                          }${isLast ? " placed" : ""}`}
                        />
                      ) : null}
                      {!cell && isLegal ? (
                        <span className="rv-legal-dot" aria-hidden="true" />
                      ) : null}
                      {!cell && isLegal && hoverIndex === index ? (
                        <span
                          className={`rv-disc ghost ${discColor(activeState.turn)}`}
                          aria-hidden="true"
                        />
                      ) : null}
                      {willFlip ? (
                        <span className="rv-flip-ring" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {mode !== "online" && status.over ? (
            <div className="rv-result" role="status">
              <span className="rv-result-icon">
                {status.winner
                  ? mode === "ai"
                    ? status.winner === humanSide
                      ? "🏆"
                      : "🤖"
                    : "🏆"
                  : "🤝"}
              </span>
              <div>
                <b>{statusText}</b>
                <small>
                  {status.winner
                    ? `${stoneLabel(status.winner)}以 ${
                        status.winner === 1 ? status.black : status.white
                      } 颗棋子拿下这一局`
                    : "双方棋子数相同，这一局没有输家"}
                </small>
              </div>
              <button className="ghost-btn small" onClick={resetGame}>
                再来一局
              </button>
            </div>
          ) : null}

          <p className="rv-foot">
            <Icon name="help" size={13} />
            黑方先手。落子后夹在中间的对方棋子会翻成自己的颜色；没有合法落点的一方自动跳过，
            终局棋子多者获胜。手机直接点亮的格子落子。
            {mode === "online" ? " 联机由服务端校验每一步。" : ""}
          </p>
        </>
      ) : null}
    </div>
  );
}
