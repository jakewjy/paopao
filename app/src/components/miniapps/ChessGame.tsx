import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CHESS_PIECE_GLYPH,
  applyChessMove,
  chessAiMove,
  chessMoveNotation,
  chessSquareName,
  chessStatus,
  chessStatusText,
  createInitialChessState,
  generateChessMoves,
  legalChessMovesFrom,
  oppositeChessColor,
  sameChessMove,
  type ChessAiLevel,
  type ChessColor,
  type ChessMove,
  type ChessPieceType,
  type ChessState,
  type ChessStatus,
} from "../../../../shared/chess.ts";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import { OnlineLobby, OnlineRoomBar, sideLabel } from "./OnlineLobby.tsx";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";

type Mode = "ai" | "local" | "online";
type LastMove = { from: number; to: number };

const AI_LEVELS: Array<{ id: ChessAiLevel; label: string }> = [
  { id: "easy", label: "入门" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "大师" },
];

const PIECE_ORDER: ChessPieceType[] = ["q", "r", "b", "n", "p"];
const INITIAL_COUNT: Record<ChessPieceType, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
  k: 1,
};

function pieceKey(piece: { type: ChessPieceType; color: ChessColor } | null): string {
  return piece ? `${piece.color}${piece.type}` : "-";
}

function capturedPieces(board: ChessState["board"], color: ChessColor): ChessPieceType[] {
  const counts: Record<ChessPieceType, number> = {
    p: 0,
    n: 0,
    b: 0,
    r: 0,
    q: 0,
    k: 0,
  };
  for (const piece of board) {
    if (piece && piece.color === color) counts[piece.type] += 1;
  }
  const missing: ChessPieceType[] = [];
  for (const type of PIECE_ORDER) {
    const count = Math.max(0, INITIAL_COUNT[type] - counts[type]);
    for (let index = 0; index < count; index += 1) missing.push(type);
  }
  return missing;
}

function findChangedSquares(previous: ChessState, next: ChessState): number[] {
  const changed: number[] = [];
  for (let index = 0; index < 64; index += 1) {
    if (pieceKey(previous.board[index]) !== pieceKey(next.board[index])) {
      changed.push(index);
    }
  }
  return changed;
}

function ChessPlayerBar({
  color,
  name,
  avatarUser,
  active,
  captured,
  online,
  isAi,
  side,
}: {
  color: ChessColor;
  name: string;
  avatarUser?: { id: string; name: string; avatarColor: string; avatarUrl?: string };
  active: boolean;
  captured: ChessPieceType[];
  online: boolean;
  isAi: boolean;
  side?: string | null;
}) {
  return (
    <div className={`chess-player-bar ${color === "w" ? "white" : "black"}${active ? " active" : ""}`}>
      {avatarUser ? (
        <Avatar user={avatarUser} size={32} online={online} showMood={false} />
      ) : (
        <span className={`chess-player-fallback ${color}`}>
          {isAi ? "🤖" : color === "w" ? "♔" : "♚"}
        </span>
      )}
      <span className="chess-player-info">
        <b>{name}</b>
        <small>
          {color === "w" ? "白方" : "黑方"}
          {side ? ` · ${side}` : ""}
          {active ? " · 行棋中" : ""}
        </small>
      </span>
      <span className="chess-player-captured" aria-label="吃子">
        {captured.map((type, index) => (
          <span key={`${type}-${index}`} className={`chess-captured-piece ${color === "w" ? "b" : "w"}`}>
            {CHESS_PIECE_GLYPH[type]}
          </span>
        ))}
      </span>
    </div>
  );
}

export function ChessGame({
  game,
  me,
  stat,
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
  const [mode, setMode] = useState<Mode>(autoJoinCode ? "online" : "ai");
  const [state, setState] = useState<ChessState>(() => createInitialChessState());
  const [history, setHistory] = useState<Array<{ san: string; color: ChessColor }>>([]);
  const [snapshots, setSnapshots] = useState<ChessState[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [legal, setLegal] = useState<ChessMove[]>([]);
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<LastMove | null>(null);
  const [aiLevel, setAiLevel] = useState<ChessAiLevel>("normal");
  const [humanColor, setHumanColor] = useState<ChessColor>("w");
  const [flipped, setFlipped] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const stateRef = useRef(state);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const onlinePreviousRef = useRef<ChessState | null>(null);
  const [onlineLastMove, setOnlineLastMove] = useState<LastMove | null>(null);

  stateRef.current = state;

  const online = useOnlineGame({
    gameId: "chess",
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
  const roomState =
    room && room.gameId === "chess" ? (room.state as ChessState) : null;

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
    const initial = createInitialChessState();
    stateRef.current = initial;
    setState(initial);
    setHistory([]);
    setSnapshots([]);
    setSelected(null);
    setLegal([]);
    setLastMove(null);
    setPendingPromotion(null);
    setThinking(false);
    setElapsed(0);
    startedAtRef.current = null;
    reportedRef.current = false;
  }, []);

  useEffect(() => {
    resetGame();
    setFlipped(false);
  }, [mode, humanColor, resetGame]);

  const displayState = mode === "online" && roomState ? roomState : state;
  const status = useMemo(() => chessStatus(displayState), [displayState]);
  const onlineFinished = Boolean(room && room.status === "finished");
  const gameOver = mode === "online" ? onlineFinished : status.over;
  const inCheck = mode === "online" && onlineFinished ? false : status.check;

  const mySide: ChessColor =
    mode === "online"
      ? room?.mySide === "black"
        ? "b"
        : room?.mySide === "white"
          ? "w"
          : "w"
      : mode === "ai"
        ? humanColor
        : "w";
  const bottomColor: ChessColor = flipped ? oppositeChessColor(mySide) : mySide;
  const topColor = oppositeChessColor(bottomColor);

  const myTurn =
    mode === "online"
      ? Boolean(room && room.status === "playing" && room.turnSide === room.mySide)
      : mode === "ai"
        ? displayState.turn === humanColor && !status.over
        : !status.over;

  const activeLastMove =
    mode === "online" ? onlineLastMove : lastMove;
  const activeHistory = mode === "online" ? [] : history;

  const finishLocal = useCallback(
    (finalStatus: ChessStatus) => {
      if (mode === "online" || reportedRef.current) return;
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : 0;
      reportedRef.current = true;
      const detailText = chessStatusText(finalStatus);
      if (mode === "local") {
        onResult({
          gameId: game.id,
          variant: "classic",
          mode: "local",
          result: "complete",
          durationMs: duration,
          detail: detailText,
        });
        onNotice(detailText);
        return;
      }
      const result = finalStatus.winner
        ? finalStatus.winner === humanColor
          ? "win"
          : "loss"
        : "draw";
      onResult({
        gameId: game.id,
        variant: "classic",
        mode: "ai",
        result,
        durationMs: duration,
        detail: detailText,
      });
      onNotice(
        result === "win"
          ? `你赢了电脑，${detailText}`
          : result === "loss"
            ? `电脑赢了这一局 · ${detailText}`
            : detailText,
      );
    },
    [game.id, humanColor, mode, onNotice, onResult],
  );

  const performMove = useCallback(
    (move: ChessMove) => {
      const before = stateRef.current;
      const legalMove = generateChessMoves(before).find((candidate) =>
        sameChessMove(candidate, move),
      );
      if (!legalMove) return false;
      const san = chessMoveNotation(before, legalMove);
      const next = applyChessMove(before, legalMove);
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      stateRef.current = next;
      setState(next);
      setHistory((previous) => [...previous, { san, color: before.turn }]);
      setSnapshots((previous) => [...previous, before]);
      setLastMove({ from: legalMove.from, to: legalMove.to });
      setSelected(null);
      setLegal([]);
      setPendingPromotion(null);
      const nextStatus = chessStatus(next);
      if (nextStatus.over) finishLocal(nextStatus);
      return true;
    },
    [finishLocal],
  );

  // 人机模式：轮到电脑时想一步再落子。
  useEffect(() => {
    if (mode !== "ai" || status.over) return;
    if (displayState.turn === humanColor) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const move = chessAiMove(stateRef.current, aiLevel);
      setThinking(false);
      if (move) performMove(move);
    }, 280);
    return () => {
      window.clearTimeout(timer);
      setThinking(false);
    };
  }, [aiLevel, displayState, humanColor, mode, performMove, status.over]);

  const running = mode === "online"
    ? Boolean(room && room.status === "playing")
    : history.length > 0 && !status.over;
  useEffect(() => {
    if (!running) return;
    if (mode !== "online" && startedAtRef.current === null) return;
    const timer = window.setInterval(() => {
      if (mode === "online" && room?.startedAt) {
        setElapsed((room.endedAt ?? Date.now()) - room.startedAt);
      } else {
        setElapsed(Date.now() - (startedAtRef.current ?? Date.now()));
      }
    }, 700);
    return () => window.clearInterval(timer);
  }, [mode, room?.endedAt, room?.startedAt, running]);

  // 联机：用前后棋盘差找出对手刚走的哪一步，做高亮。
  useEffect(() => {
    if (!roomState) {
      onlinePreviousRef.current = null;
      setOnlineLastMove(null);
      return;
    }
    const previous = onlinePreviousRef.current;
    onlinePreviousRef.current = roomState;
    if (!previous) return;
    if (roomState.positionLog.length < previous.positionLog.length) {
      // 再来一局：棋盘重置，旧的高亮不能留在新棋局上。
      setOnlineLastMove(null);
      setSelected(null);
      setLegal([]);
      return;
    }
    const changed = findChangedSquares(previous, roomState);
    if (!changed.length) return;
    const from =
      changed.find((index) => roomState.board[index] === null) ?? changed[0];
    const to =
      changed.find(
        (index) => index !== from && roomState.board[index] !== null,
      ) ?? changed[1] ?? changed[0];
    if (from !== to) setOnlineLastMove({ from, to });
    setSelected(null);
    setLegal([]);
  }, [roomState]);

  useEffect(() => {
    if (mode === "online" && room?.mySide) setFlipped(false);
  }, [mode, room?.mySide]);

  const selectSquare = (square: number) => {
    const piece = displayState.board[square];
    if (!piece || piece.color !== displayState.turn) {
      setSelected(null);
      setLegal([]);
      return;
    }
    setSelected(square);
    setLegal(legalChessMovesFrom(displayState, square));
  };

  const sendOrApply = (move: ChessMove) => {
    if (mode === "online") {
      online.move({ move });
    } else {
      performMove(move);
    }
    setSelected(null);
    setLegal([]);
    setPendingPromotion(null);
  };

  const handleSquare = (square: number) => {
    if (gameOver || pendingPromotion) return;
    if (mode === "online" && !myTurn) return;
    if (mode === "ai" && displayState.turn !== humanColor) return;
    const piece = displayState.board[square];

    if (selected === null) {
      if (piece && piece.color === displayState.turn) selectSquare(square);
      return;
    }
    if (square === selected) {
      setSelected(null);
      setLegal([]);
      return;
    }
    const candidates = legal.filter((move) => move.to === square);
    if (candidates.length) {
      if (candidates.some((move) => move.promotion)) {
        setPendingPromotion({ from: selected, to: square });
        return;
      }
      sendOrApply({ from: selected, to: square });
      return;
    }
    if (piece && piece.color === displayState.turn) {
      selectSquare(square);
      return;
    }
    setSelected(null);
    setLegal([]);
  };

  const choosePromotion = (promotion: "q" | "r" | "b" | "n") => {
    if (!pendingPromotion) return;
    sendOrApply({ ...pendingPromotion, promotion });
  };

  const undo = () => {
    if (mode === "online" || thinking) return;
    if (!snapshots.length || status.over) return;
    const steps = mode === "ai" && snapshots.length >= 2 ? 2 : 1;
    const target = snapshots[snapshots.length - steps];
    if (!target) return;
    stateRef.current = target;
    setState(target);
    setHistory((previous) => previous.slice(0, Math.max(0, previous.length - steps)));
    setSnapshots((previous) =>
      previous.slice(0, Math.max(0, previous.length - steps)),
    );
    setSelected(null);
    setLegal([]);
    setLastMove(null);
    setPendingPromotion(null);
    reportedRef.current = false;
    if (history.length - steps <= 0) {
      startedAtRef.current = null;
      setElapsed(0);
    }
  };

  const flipBoard = () => setFlipped((previous) => !previous);

  const displayRows =
    bottomColor === "w"
      ? [7, 6, 5, 4, 3, 2, 1, 0]
      : [0, 1, 2, 3, 4, 5, 6, 7];
  const displayCols =
    bottomColor === "w"
      ? [0, 1, 2, 3, 4, 5, 6, 7]
      : [7, 6, 5, 4, 3, 2, 1, 0];
  const squares = displayRows.flatMap((row) =>
    displayCols.map((col) => row * 8 + col),
  );

  const kingSquare = useMemo(() => {
    if (!inCheck) return -1;
    for (let index = 0; index < 64; index += 1) {
      const piece = displayState.board[index];
      if (piece?.type === "k" && piece.color === displayState.turn) return index;
    }
    return -1;
  }, [displayState, inCheck]);

  const capturedBy = (playerColor: ChessColor) =>
    capturedPieces(displayState.board, oppositeChessColor(playerColor));

  const playerFor = (color: ChessColor) => {
    if (mode === "online" && room) {
      if (room.hostSide === (color === "w" ? "white" : "black")) {
        return {
          name: room.host.name,
          avatarUser: room.host,
          online: room.online[room.host.id] !== false,
          side: sideLabel(room.hostSide),
          isAi: false,
        };
      }
      if (room.guestSide === (color === "w" ? "white" : "black") && room.guest) {
        return {
          name: room.guest.name,
          avatarUser: room.guest,
          online: room.online[room.guest.id] !== false,
          side: sideLabel(room.guestSide),
          isAi: false,
        };
      }
      return { name: "等待加入", avatarUser: undefined, online: false, side: null, isAi: false };
    }
    if (mode === "ai") {
      return color === humanColor
        ? {
            name: me.name,
            avatarUser: me,
            online: true,
            side: null,
            isAi: false,
          }
        : {
            name: `泡泡 AI · ${AI_LEVELS.find((item) => item.id === aiLevel)?.label ?? "进阶"}`,
            avatarUser: undefined,
            online: true,
            side: null,
            isAi: true,
          };
    }
    return {
      name: color === "w" ? "白方" : "黑方",
      avatarUser: undefined,
      online: true,
      side: null,
      isAi: false,
    };
  };

  const topPlayer = playerFor(topColor);
  const bottomPlayer = playerFor(bottomColor);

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
      return room.turnSide === room.mySide ? "轮到你走棋" : "等待对方走棋";
    }
    if (status.over) return chessStatusText(status);
    if (mode === "ai" && displayState.turn !== humanColor) {
      return thinking ? "电脑思考中…" : "电脑回合";
    }
    return `${displayState.turn === "w" ? "白方" : "黑方"}行棋${
      status.check ? " · 将军！" : ""
    }`;
  })();

  const lastMoveText =
    activeLastMove &&
    `${chessSquareName(activeLastMove.from)} → ${chessSquareName(activeLastMove.to)}`;
  const onlineResultText =
    mode === "online" && room && room.status === "finished"
      ? room.winnerSide === null
        ? "和棋"
        : room.winnerSide === room.mySide
          ? "你赢了"
          : "你输了"
      : null;

  return (
    <div className="chess-game" data-testid="chess-game">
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
        <div className="chess-toolbar-actions">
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
              <div className="mini-chip-group" aria-label="选择执子颜色">
                <button
                  className={`mini-chip${humanColor === "w" ? " active" : ""}`}
                  onClick={() => setHumanColor("w")}
                >
                  执白
                </button>
                <button
                  className={`mini-chip${humanColor === "b" ? " active" : ""}`}
                  onClick={() => setHumanColor("b")}
                >
                  执黑
                </button>
              </div>
            </>
          ) : null}
          <button className="ghost-btn small" onClick={flipBoard} title="翻转棋盘">
            <Icon name="refresh" size={14} />
            翻转
          </button>
          {mode !== "online" ? (
            <>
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
            </>
          ) : null}
        </div>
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
          <div className={`chess-status${inCheck ? " check" : ""}${gameOver ? " over" : ""}`}>
            <span className={`chess-turn-dot ${displayState.turn === "w" ? "white" : "black"}`} />
            <div>
              <b>{statusText}</b>
              <small>
                {mode === "online"
                  ? `房间 ${room?.code ?? ""} · 第 ${room?.moveCount ?? 0} 手`
                  : `${history.length} 步 · ${formatClock(elapsed)}`}
                {lastMoveText ? ` · 上一手 ${lastMoveText}` : ""}
              </small>
            </div>
            {thinking ? <span className="chess-thinking">AI 思考中…</span> : null}
            <span className="chess-material">
              {mode === "online"
                ? `${stat?.variants.find((item) => item.variant === "classic")?.wins ?? 0} 胜`
                : `${history.length} 手`}
            </span>
          </div>

          <div className="chess-stage">
            <div
              className={`chess-board-wrap${
                pendingPromotion ? " promoting" : ""
              }`}
            >
              <ChessPlayerBar
                color={topColor}
                name={topPlayer.name}
                avatarUser={topPlayer.avatarUser}
                active={!gameOver && displayState.turn === topColor}
                captured={capturedBy(topColor)}
                online={topPlayer.online}
                isAi={topPlayer.isAi}
                side={topPlayer.side}
              />

              <div className="chess-board" role="grid" aria-label="国际象棋棋盘">
                {squares.map((index) => {
                  const row = Math.floor(index / 8);
                  const col = index % 8;
                  const piece = displayState.board[index];
                  const isSelected = selected === index;
                  const target = legal.find((move) => move.to === index);
                  const isLast =
                    activeLastMove?.from === index ||
                    activeLastMove?.to === index;
                  const isCheckSquare = kingSquare === index;
                  const displayRow = displayRows.indexOf(row);
                  const displayCol = displayCols.indexOf(col);
                  return (
                    <button
                      key={index}
                      className={[
                        "chess-square",
                        (row + col) % 2 === 0 ? "dark" : "light",
                        isSelected ? "selected" : "",
                        isLast ? "last" : "",
                        isCheckSquare ? "check" : "",
                        target ? "target" : "",
                        target && piece ? "capture" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => handleSquare(index)}
                      aria-label={`${chessSquareName(index)}${
                        piece
                          ? `，${piece.color === "w" ? "白" : "黑"}${
                              {
                                p: "兵",
                                n: "马",
                                b: "象",
                                r: "车",
                                q: "后",
                                k: "王",
                              }[piece.type]
                            }`
                          : "，空"
                      }`}
                    >
                      {displayRow === 7 ? (
                        <span className="chess-coord file">
                          {"abcdefgh"[col]}
                        </span>
                      ) : null}
                      {displayCol === 0 ? (
                        <span className="chess-coord rank">{row + 1}</span>
                      ) : null}
                      {piece ? (
                        <span
                          className={`chess-piece ${piece.color === "w" ? "white" : "black"}`}
                          aria-hidden="true"
                        >
                          {CHESS_PIECE_GLYPH[piece.type]}
                        </span>
                      ) : null}
                      {target && !piece ? <span className="chess-target-dot" /> : null}
                      {target && piece ? <span className="chess-target-ring" /> : null}
                    </button>
                  );
                })}

                {pendingPromotion ? (
                  <div className="chess-promotion" role="dialog" aria-label="选择升变棋子">
                    <span>兵升变</span>
                    <div className="chess-promotion-options">
                      {(["q", "r", "b", "n"] as const).map((type) => (
                        <button
                          key={type}
                          onClick={() => choosePromotion(type)}
                          aria-label={
                            { q: "升变为后", r: "升变为车", b: "升变为象", n: "升变为马" }[type]
                          }
                        >
                          {CHESS_PIECE_GLYPH[type]}
                        </button>
                      ))}
                    </div>
                    <button
                      className="chess-promotion-cancel"
                      onClick={() => setPendingPromotion(null)}
                    >
                      取消
                    </button>
                  </div>
                ) : null}

                {onlineResultText ? (
                  <div className={`chess-result-chip ${room?.winnerSide === room?.mySide ? " win" : room?.winnerSide ? " loss" : " draw"}`}>
                    {onlineResultText}
                  </div>
                ) : null}
              </div>

              <ChessPlayerBar
                color={bottomColor}
                name={bottomPlayer.name}
                avatarUser={bottomPlayer.avatarUser}
                active={!gameOver && displayState.turn === bottomColor}
                captured={capturedBy(bottomColor)}
                online={bottomPlayer.online}
                isAi={bottomPlayer.isAi}
                side={bottomPlayer.side}
              />
            </div>

            <div className="chess-side">
              <div className="chess-moves-card">
                <header>
                  <b>棋谱</b>
                  <span>{mode === "online" ? `${room?.moveCount ?? 0} 手` : `${history.length} 步`}</span>
                </header>
                {activeHistory.length ? (
                  <div className="chess-move-list">
                    {activeHistory.slice(-24).map((move, index) => (
                      <span
                        key={index}
                        className={`chess-move ${move.color === "w" ? "w" : "b"}`}
                      >
                        {move.san}
                      </span>
                    ))}
                  </div>
                ) : mode === "online" && lastMoveText ? (
                  <div className="chess-move-list">
                    <span className="chess-move">最近一手 {lastMoveText}</span>
                  </div>
                ) : (
                  <p className="chess-move-empty">
                    {mode === "online"
                      ? "联机对局的棋步由服务端实时同步，这里会显示最近一手。"
                      : "走一步棋，这里会记下棋谱。"}
                  </p>
                )}
              </div>
              {!gameOver ? (
                <div className="chess-tip-card">
                  <span>💡</span>
                  <p>
                    {mode === "online"
                      ? "联机对局由泡泡服务端校验每一步，不用担心走错或作弊。"
                      : mode === "ai"
                        ? "点棋子查看可走位置，再点目标格落子。兵到底线时可以选择升变。"
                        : "白方先行，双人同屏轮流走棋；将杀或逼和时对局结束。"}
                  </p>
                </div>
              ) : null}
            </div>
          </div>

          {status.over && mode !== "online" ? (
            <div className="chess-result-banner" role="status">
              <span className="chess-result-trophy">
                {status.reason === "checkmate" ? "👑" : "🤝"}
              </span>
              <div>
                <b>{statusText}</b>
                <small>
                  {status.reason === "checkmate"
                    ? `${status.winner === "w" ? "白方" : "黑方"}将杀获胜`
                    : "这局没有输家，再来一盘？"}
                </small>
              </div>
              <button className="ghost-btn small" onClick={resetGame}>
                再来一局
              </button>
            </div>
          ) : null}

          <p className="chess-foot">
            <Icon name="help" size={13} />
            点棋子选中、再点目标格落子；绿色圆点表示可走位置，红圈表示可以吃子。
          </p>
        </>
      ) : null}
    </div>
  );
}
