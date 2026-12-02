import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  JUNGLE_CELLS,
  JUNGLE_COLS,
  JUNGLE_DENS,
  JUNGLE_ROWS,
  JUNGLE_TRAPS,
  applyJungleMove,
  canJungleMove,
  createJungleState,
  isJungleWater,
  jungleAiMove,
  jungleCol,
  jungleLegalMoves,
  junglePieceName,
  junglePieceRank,
  junglePieceSide,
  jungleRow,
  jungleStatus,
  type JungleAiLevel,
  type JungleSide,
  type JungleState,
} from "../../../../shared/jungle.ts";
import {
  formatClock,
  miniGameRoomReasonText,
} from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import { OnlineLobby, OnlineRoomBar } from "./OnlineLobby.tsx";
import { Icon } from "../Icon.tsx";
import "./jungle.css";

type Mode = "ai" | "local" | "online";

const AI_LEVELS: Array<{ id: JungleAiLevel; label: string }> = [
  { id: "easy", label: "轻松" },
  { id: "normal", label: "进阶" },
  { id: "hard", label: "高手" },
];

const SIDE_LABEL: Record<JungleSide, string> = { 1: "黑方", 2: "白方" };
const SIDE_SHORT: Record<JungleSide, string> = { 1: "黑", 2: "白" };

function otherSide(side: JungleSide): JungleSide {
  return side === 1 ? 2 : 1;
}

function reasonText(reason: string | null): string {
  switch (reason) {
    case "den":
      return "攻入兽穴";
    case "all-captured":
      return "吃光对方棋子";
    case "no-moves":
      return "对方无棋可走";
    case "draw":
      return "200 步无吃子，和棋";
    default:
      return "对局结束";
  }
}

function captureLine(mover: JungleSide, piece: number, victim: number): string {
  return `${SIDE_LABEL[mover]}${junglePieceName(piece)}吃掉了${
    SIDE_LABEL[otherSide(mover)]
  }${junglePieceName(victim)}`;
}

function cellTerrain(index: number): {
  water: boolean;
  trapOwner: JungleSide | null;
  denOwner: JungleSide | null;
} {
  const denOwner: JungleSide | null =
    index === JUNGLE_DENS[1] ? 1 : index === JUNGLE_DENS[2] ? 2 : null;
  const trapOwner: JungleSide | null = JUNGLE_TRAPS.has(index)
    ? jungleRow(index) === 0
      ? 1
      : 2
    : null;
  return { water: isJungleWater(index), trapOwner, denOwner };
}

function cellAriaLabel(index: number, piece: number, isTarget: boolean): string {
  const row = jungleRow(index) + 1;
  const col = jungleCol(index) + 1;
  const { water, trapOwner, denOwner } = cellTerrain(index);
  const terrain = denOwner
    ? `${SIDE_LABEL[denOwner]}兽穴`
    : trapOwner
      ? `${SIDE_LABEL[trapOwner]}陷阱`
      : water
        ? "水域"
        : "草地";
  const side = junglePieceSide(piece);
  const occupant =
    piece === 0 || side === null
      ? "空"
      : `${SIDE_LABEL[side]}${junglePieceName(piece)}`;
  return `第 ${row} 行第 ${col} 列，${terrain}，${occupant}${
    isTarget ? "，可以走到这里" : ""
  }`;
}

export function JungleGame({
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
  const [state, setState] = useState<JungleState>(createJungleState);
  const [snapshots, setSnapshots] = useState<JungleState[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [onlineNote, setOnlineNote] = useState<string | null>(null);
  const [aiLevel, setAiLevel] = useState<JungleAiLevel>("normal");
  const [humanSide, setHumanSide] = useState<JungleSide>(1);
  const [thinking, setThinking] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const stateRef = useRef(state);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const aiTokenRef = useRef(0);
  const onlinePreviousRef = useRef<JungleState | null>(null);

  stateRef.current = state;

  const online = useOnlineGame({
    gameId: "jungle",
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
    const fresh = createJungleState();
    stateRef.current = fresh;
    setState(fresh);
    setSnapshots([]);
    setSelected(null);
    setNote(null);
    setOnlineNote(null);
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
    room && room.gameId === "jungle" ? (room.state as JungleState) : null;
  const activeState = mode === "online" && roomState ? roomState : state;
  const gameOver = mode === "online" ? room?.status === "finished" : activeState.over;
  const myOnlineSide: JungleSide = room?.mySide === "white" ? 2 : 1;
  const myOnlineTurn = Boolean(
    room && room.status === "playing" && room.mySide === room.turnSide,
  );
  const displayTurn: JungleSide =
    mode === "online"
      ? room?.turnSide === "white"
        ? 2
        : 1
      : activeState.turn;
  const canInteract =
    mode === "online"
      ? myOnlineTurn && !gameOver
      : !gameOver &&
        !thinking &&
        (mode !== "ai" || activeState.turn === humanSide);

  useEffect(() => {
    if (mode === "online" || state.moves === 0 || state.over) return;
    const timer = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      setElapsed(Date.now() - startedAtRef.current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, state.moves, state.over]);

  const finishLocal = useCallback(
    (
      finalStatus: { over: boolean; winner: JungleSide | null; reason: string | null },
      finalState: JungleState,
    ) => {
      if (mode === "online" || reportedRef.current) return;
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : 0;
      const reason = reasonText(finalStatus.reason);
      const detail = `${finalState.moves} 手 · ${reason}`;
      const winner = finalStatus.winner;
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
          winner === null ? `和棋 · ${reason}` : `${SIDE_LABEL[winner]}获胜 · ${reason}`,
        );
        return;
      }

      const result =
        winner === null ? "draw" : winner === humanSide ? "win" : "loss";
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
          ? `你赢了电脑！${reason}`
          : result === "loss"
            ? `电脑赢了这一局 · ${reason}`
            : `和棋 · ${reason}`,
      );
    },
    [game.id, humanSide, mode, onNotice, onResult],
  );

  const performMove = useCallback(
    (from: number, to: number) => {
      const before = stateRef.current;
      const next = applyJungleMove(before, from, to);
      if (!next) return;
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      stateRef.current = next;
      setState(next);
      setSnapshots((previous) => [...previous, before]);
      setSelected(null);
      const captured = before.board[to];
      if (captured !== 0) {
        setNote(captureLine(before.turn, before.board[from], captured));
      } else {
        setNote(null);
      }
      const status = jungleStatus(next);
      if (status.over) finishLocal(status, next);
    },
    [finishLocal],
  );

  // 人机模式：电脑走子放在 setTimeout 里，先显示「思考中」，不要同步卡住界面。
  useEffect(() => {
    if (mode !== "ai" || state.over) return;
    if (state.turn === humanSide) return;
    const token = ++aiTokenRef.current;
    setThinking(true);
    const timer = window.setTimeout(() => {
      if (aiTokenRef.current !== token) return;
      const move = jungleAiMove(stateRef.current, aiLevel);
      setThinking(false);
      if (!move) return;
      performMove(move.from, move.to);
    }, 460);
    return () => {
      window.clearTimeout(timer);
      setThinking(false);
    };
  }, [
    aiLevel,
    humanSide,
    mode,
    performMove,
    state.moves,
    state.over,
    state.turn,
  ]);

  // 联机：服务端状态是唯一真相；用前后两盘的差生成「吃子」提示。
  useEffect(() => {
    if (mode !== "online" || !roomState) {
      onlinePreviousRef.current = null;
      setOnlineNote(null);
      return;
    }
    const previous = onlinePreviousRef.current;
    onlinePreviousRef.current = roomState;
    if (!previous) return;
    if (roomState.moves <= previous.moves) {
      if (roomState.moves === 0) setOnlineNote(null);
      return;
    }
    const last = roomState.lastMove;
    if (!last) return;
    const captured = previous.board[last.to];
    if (captured !== 0) {
      setOnlineNote(
        captureLine(previous.turn, roomState.board[last.to], captured),
      );
    } else {
      setOnlineNote(null);
    }
  }, [mode, roomState]);

  // 轮次变化后，旧的选中棋子可能已经不能动了，及时清掉。
  useEffect(() => {
    if (selected === null) return;
    const piece = activeState.board[selected];
    const side = junglePieceSide(piece);
    if (
      side === null ||
      side !== displayTurn ||
      gameOver ||
      (mode === "ai" && activeState.turn !== humanSide)
    ) {
      setSelected(null);
    }
  }, [
    activeState,
    displayTurn,
    gameOver,
    humanSide,
    mode,
    selected,
  ]);

  const legalMoves = useMemo(
    () => jungleLegalMoves(activeState),
    [activeState],
  );
  const targetSet = useMemo(() => {
    const targets = new Set<number>();
    if (selected === null) return targets;
    for (const move of legalMoves) {
      if (move.from === selected) targets.add(move.to);
    }
    return targets;
  }, [legalMoves, selected]);
  const movableSources = useMemo(
    () => new Set(legalMoves.map((move) => move.from)),
    [legalMoves],
  );

  const undo = () => {
    if (mode === "online" || thinking || gameOver || snapshots.length === 0) {
      return;
    }
    aiTokenRef.current += 1;
    setThinking(false);
    const steps = mode === "ai" ? Math.min(2, snapshots.length) : 1;
    const target = snapshots[snapshots.length - steps];
    if (!target) return;
    stateRef.current = target;
    setState(target);
    setSnapshots((previous) =>
      previous.slice(0, Math.max(0, previous.length - steps)),
    );
    setSelected(null);
    setNote("已退回上一手");
    reportedRef.current = false;
    if (target.moves === 0) {
      startedAtRef.current = null;
      setElapsed(0);
    }
  };

  const handleCell = (index: number) => {
    if (mode === "online") {
      if (!myOnlineTurn || gameOver) return;
      if (selected !== null && index !== selected) {
        if (canJungleMove(activeState, selected, index)) {
          online.move({ from: selected, to: index });
          setSelected(null);
          return;
        }
      }
      if (selected === index) {
        setSelected(null);
        return;
      }
      if (junglePieceSide(activeState.board[index]) === myOnlineSide) {
        setSelected(index);
      }
      return;
    }

    if (gameOver || (mode === "ai" && activeState.turn !== humanSide)) return;
    if (selected !== null) {
      if (index === selected) {
        setSelected(null);
        return;
      }
      if (junglePieceSide(activeState.board[index]) === activeState.turn) {
        setSelected(index);
        return;
      }
      if (canJungleMove(activeState, selected, index)) {
        performMove(selected, index);
        return;
      }
      return;
    }
    if (junglePieceSide(activeState.board[index]) === activeState.turn) {
      setSelected(index);
    }
  };

  const variantStat = stat?.variants.find((item) => item.variant === "classic");
  const wins = variantStat?.wins ?? 0;
  const plays = variantStat?.plays ?? 0;

  const blackCount = activeState.board.filter((piece) => piece > 0).length;
  const whiteCount = activeState.board.filter((piece) => piece < 0).length;
  const totalPieces = blackCount + whiteCount;
  const blackShare = totalPieces
    ? Math.round((blackCount / totalPieces) * 100)
    : 50;
  const activeNote = mode === "online" ? onlineNote : note;

  const mySideText =
    mode === "online" && room?.mySide
      ? `你执${room.mySide === "black" ? "黑（先手）" : "白（后手）"}`
      : "";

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
    if (activeState.over) {
      if (activeState.winner === null) {
        return `和棋 · ${reasonText(activeState.reason)}`;
      }
      if (mode === "ai") {
        return activeState.winner === humanSide ? "你赢了！" : "电脑赢了";
      }
      return `${SIDE_LABEL[activeState.winner]}获胜 · ${reasonText(
        activeState.reason,
      )}`;
    }
    if (mode === "ai") {
      return thinking || activeState.turn !== humanSide
        ? "电脑思考中…"
        : "轮到你走棋";
    }
    return `${SIDE_LABEL[activeState.turn]}走棋`;
  })();

  const metaText =
    mode === "online" && room
      ? `房间 ${room.code} · 第 ${room.moveCount} 手${
          mySideText ? ` · ${mySideText}` : ""
        }${
          room.status === "finished"
            ? ` · ${miniGameRoomReasonText(room.reason)}`
            : ""
        }`
      : `${activeState.moves} 手 · ${formatClock(elapsed)}${
          mode === "ai" ? ` · 你执${SIDE_LABEL[humanSide]}` : ""
        }`;

  const defaultHint = gameOver
    ? mode === "online"
      ? "这一局已经结束，点上方「再来一局」继续"
      : "对局结束，点「再来一局」继续"
    : mode === "online" && room && !myOnlineTurn
      ? "等对方走完这一手，轮到你时再落子"
      : selected !== null
        ? "再点发亮的格子完成走子；点同一只野兽取消选中"
        : mode === "ai" && activeState.turn !== humanSide
          ? "电脑正在考虑下一步…"
          : "点自己的棋子，再点亮起的格子";

  const resultDetail =
    activeState.winner === null
      ? `双方 ${activeState.moves} 手未分胜负 · ${reasonText(activeState.reason)}`
      : `${SIDE_LABEL[activeState.winner]}用 ${activeState.moves} 手拿下这一局 · ${reasonText(
          activeState.reason,
        )}`;

  return (
    <div className="jungle-game" data-testid="jungle-game">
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
          <div className="jungle-toolbar-actions">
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
            <span className="jungle-toolbar-buttons">
              <button
                className="ghost-btn small"
                onClick={undo}
                disabled={snapshots.length === 0 || thinking || gameOver}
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
          <div className={`jungle-status${gameOver ? " over" : ""}`}>
            <span
              className={`jungle-turn-badge ${
                displayTurn === 1 ? "black" : "white"
              }${gameOver ? " over" : ""}`}
            >
              {gameOver ? "🏁" : SIDE_SHORT[displayTurn]}
            </span>
            <div>
              <b>{statusText}</b>
              <small>{metaText}</small>
            </div>
            {thinking ? <span className="jungle-thinking">AI 思考中…</span> : null}
            <span className="jungle-stat">
              {wins} 胜 / {plays} 局
            </span>
          </div>

          <div className="jungle-scoreboard" aria-label="双方棋子数">
            <span className="jungle-score black">
              <i />
              黑 {blackCount}
            </span>
            <span className="jungle-meter">
              <i style={{ width: `${blackShare}%` }} />
            </span>
            <span className="jungle-score white">
              <i />
              白 {whiteCount}
            </span>
            <span className="jungle-turn-note">
              {gameOver ? "对局结束" : `${SIDE_LABEL[displayTurn]}走棋`}
            </span>
          </div>

          <div
            className={`jungle-flash${activeNote ? " active" : ""}`}
            role="status"
            aria-live="polite"
          >
            <Icon name={activeNote ? "spark" : "help"} size={13} />
            <span>{activeNote ?? defaultHint}</span>
          </div>

          <div className="jungle-stage">
            <div className="jungle-board-wrap">
              <div
                className="jungle-board"
                data-testid="jungle-board"
                role="grid"
                aria-label={`斗兽棋棋盘，${JUNGLE_COLS} 列 × ${JUNGLE_ROWS} 行。${statusText}`}
              >
                {Array.from({ length: JUNGLE_CELLS }).map((_, index) => {
                  const terrain = cellTerrain(index);
                  const piece = activeState.board[index];
                  const pieceSide = junglePieceSide(piece);
                  const isSelected = selected === index;
                  const isTarget = targetSet.has(index);
                  const isCaptureTarget = isTarget && piece !== 0;
                  const isLastFrom = activeState.lastMove?.from === index;
                  const isLastTo = activeState.lastMove?.to === index;
                  const isMovable =
                    selected === null &&
                    canInteract &&
                    movableSources.has(index);
                  const classes = [
                    "jungle-cell",
                    terrain.water ? "water" : "",
                    terrain.trapOwner === 1 ? "trap trap-black" : "",
                    terrain.trapOwner === 2 ? "trap trap-white" : "",
                    terrain.denOwner === 1 ? "den den-black" : "",
                    terrain.denOwner === 2 ? "den den-white" : "",
                    isSelected ? "selected" : "",
                    isTarget ? "target" : "",
                    isLastFrom ? "last-from" : "",
                    isLastTo ? "last-to" : "",
                    isMovable ? "movable" : "",
                    canInteract ? "interactive" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <button
                      key={index}
                      type="button"
                      className={classes}
                      onClick={() => handleCell(index)}
                      aria-label={cellAriaLabel(index, piece, isTarget)}
                    >
                      {terrain.denOwner ? (
                        <span className="jungle-den-mark" aria-hidden="true">
                          穴
                        </span>
                      ) : null}
                      {terrain.trapOwner ? (
                        <span className="jungle-trap-mark" aria-hidden="true">
                          陷
                        </span>
                      ) : null}
                      {piece !== 0 ? (
                        <span
                          className={`jungle-piece ${
                            pieceSide === 2 ? "white" : "black"
                          }`}
                        >
                          <span className="jungle-piece-glyph">
                            {junglePieceName(piece)}
                          </span>
                          <i className="jungle-piece-rank">
                            {junglePieceRank(piece)}
                          </i>
                        </span>
                      ) : null}
                      {isTarget ? (
                        <span
                          className={
                            isCaptureTarget
                              ? "jungle-target-ring"
                              : "jungle-target-dot"
                          }
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {mode !== "online" && activeState.over ? (
            <div className="jungle-result" role="status">
              <span className="jungle-result-icon">
                {activeState.winner === null
                  ? "🤝"
                  : mode === "ai"
                    ? activeState.winner === humanSide
                      ? "🏆"
                      : "🤖"
                    : "🏆"}
              </span>
              <div>
                <b>{statusText}</b>
                <small>{resultDetail}</small>
              </div>
              <button className="ghost-btn small" onClick={resetGame}>
                再来一局
              </button>
            </div>
          ) : null}

          <p className="jungle-foot">
            <Icon name="help" size={13} />
            <span>
              黑方先行，轮流沿上下左右走一格。象 &gt; 狮 &gt; 虎 &gt; 豹 &gt; 狼
              &gt; 狗 &gt; 猫 &gt; 鼠，但鼠能吃象、象不能吃鼠；只有鼠能下水，
              狮虎可跳过整片水域；站在对方陷阱里的棋子任人捕食，进入对方兽穴即获胜，
              吃光对方棋子或对方无棋可走同样获胜，200 步无吃子判和。
              {mode === "online" ? " 联机每一步都由服务端校验。" : ""}
            </span>
          </p>
        </>
      ) : null}
    </div>
  );
}
