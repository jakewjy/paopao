import { useCallback, useEffect, useRef, useState } from "react";
import {
  EMPIRE_BASE_CANDIDATES,
  EMPIRE_MAP,
  EMPIRE_MAP_INDEX,
  EMPIRE_SIDE_LABEL,
  EMPIRE_TERRAIN_LABEL,
  EMPIRE_UNITS,
  type EmpireAction,
  type EmpireBattleReport,
  type EmpireObjective,
  type EmpireSide,
  type EmpireTerrain,
  type EmpireUnitType,
  type EmpireUnitView,
  type EmpireView,
} from "../../../../shared/empireStrikes.ts";
import {
  miniGameRoomReasonText,
  type MiniGameRoomView,
} from "../../../../shared/miniapps.ts";
import type { User } from "../../types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { OnlineLobby } from "./OnlineLobby.tsx";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import "./empirestrikes.css";

/* ============================================================
   六角格几何：10 列 × 8 行 odd-r 偏移，q/r 与 EMPIRE_MAP 对应。
   与原版 public/app.js 的排版保持一致（HEX=40）。
   ============================================================ */

const HEX = 40;
const HEX_W = Math.sqrt(3) * HEX;
const PAD = 26;
const VIEW_W = Math.round(PAD * 2 + HEX_W * (10 + 0.5));
const VIEW_H = Math.round(PAD * 2 + HEX * 1.5 * 7 + HEX * 2);

const TERRAIN_FILL: Record<EmpireTerrain, string> = {
  deep: "#0a1120",
  system: "#16233c",
  nebula: "#241a38",
  asteroid: "#1a2230",
};

const SIDE_COLOR: Record<EmpireSide, string> = {
  empire: "#e0703a",
  rebel: "#3fb6a6",
};

const SIDE_CHIP_BG: Record<EmpireSide, string> = {
  empire: "#3a1a0c",
  rebel: "#0b2f2c",
};

const SIDE_CHIP_TEXT: Record<EmpireSide, string> = {
  empire: "#ffc9a9",
  rebel: "#a8ece2",
};

const CAPITAL_HEX = "7,0";

function otherSide(side: EmpireSide): EmpireSide {
  return side === "empire" ? "rebel" : "empire";
}

function hexCenter(q: number, r: number): [number, number] {
  return [
    PAD + HEX_W * (q + 0.5 * (r & 1)) + HEX_W / 2,
    PAD + HEX * 1.5 * r + HEX,
  ];
}

function hexPoints(cx: number, cy: number): string {
  const points: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    points.push(
      `${(cx + HEX * Math.cos(angle)).toFixed(1)},${(
        cy +
        HEX * Math.sin(angle)
      ).toFixed(1)}`,
    );
  }
  return points.join(" ");
}

function shortHexName(key: string): string {
  const hex = EMPIRE_MAP_INDEX[key];
  if (!hex) return key;
  if (hex.name) return hex.name;
  return `${EMPIRE_TERRAIN_LABEL[hex.t]} ${hex.q},${hex.r}`;
}

function isEmpireView(value: unknown): value is EmpireView {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EmpireView>;
  return (
    (candidate.you === "empire" || candidate.you === "rebel") &&
    (candidate.phase === "setup" ||
      candidate.phase === "play" ||
      candidate.phase === "over")
  );
}

type UnitGroup = {
  key: string;
  side: EmpireSide;
  type: EmpireUnitType;
  units: EmpireUnitView[];
};

/** 按「阵营 + 兵种」合并同一格里的单位，舰队排前面，强单位排前面。 */
function stackGroups(units: EmpireUnitView[]): UnitGroup[] {
  const groups = new Map<string, UnitGroup>();
  for (const unit of units) {
    const key = `${unit.side}|${unit.type}`;
    const existing = groups.get(key);
    if (existing) {
      existing.units.push(unit);
    } else {
      groups.set(key, {
        key,
        side: unit.side,
        type: unit.type,
        units: [unit],
      });
    }
  }
  return [...groups.values()].sort((a, b) => {
    const defA = EMPIRE_UNITS[a.type];
    const defB = EMPIRE_UNITS[b.type];
    if (defA.cls !== defB.cls) return defA.cls === "space" ? -1 : 1;
    return defB.atk + defB.def - (defA.atk + defA.def);
  });
}

/** 棋盘上不显示已搭载单位（随舰部队通过激活面板处理）。 */
function unitsByHex(units: EmpireUnitView[]): Map<string, EmpireUnitView[]> {
  const map = new Map<string, EmpireUnitView[]>();
  for (const unit of units) {
    if (unit.carrier !== null) continue;
    const list = map.get(unit.hex);
    if (list) list.push(unit);
    else map.set(unit.hex, [unit]);
  }
  return map;
}

/* ============================================================
   入口：联机 1v1（MiniGameService）
   ============================================================ */

export function EmpireStrikesGame({
  game,
  me,
  social,
  sendEvent,
  onNotice,
  onOnlineFinished,
  onBackToHub,
  registerLeaveGuard,
  autoJoinCode,
  onAutoJoinConsumed,
  autoInviteUserId,
  onAutoInviteConsumed,
}: MiniGameProps) {
  const online = useOnlineGame({
    gameId: "empirestrikes",
    enabled: true,
    sendEvent,
    onNotice,
    onFinished: onOnlineFinished,
    autoJoinCode,
    onAutoJoinConsumed,
    autoInviteUserId,
    onAutoInviteConsumed,
  });
  const room = online.room;
  const view = room && room.gameId === "empirestrikes" && isEmpireView(room.state)
    ? room.state
    : null;

  // 对局进行中拦截返回/误触收起。
  useEffect(() => {
    registerLeaveGuard(() => room?.status === "playing");
    return () => registerLeaveGuard(null);
  }, [registerLeaveGuard, room?.status]);

  if (!room || room.status === "waiting") {
    return (
      <div className="es-game es-game-lobby" data-testid="es-game">
        <OnlineLobby
          game={game}
          online={online}
          social={social}
          me={me}
          onNotice={onNotice}
        />
      </div>
    );
  }

  if (!view) {
    return (
      <div className="es-game" data-testid="es-game">
        <div className="es-sync" role="status">
          <span className="es-sync-icon">
            <Icon name="grid" size={20} />
          </span>
          <div className="es-sync-copy">
            <b>正在同步银河战区…</b>
            <p>舰队位置和战争迷雾马上就到，请稍等一下。</p>
          </div>
          {onBackToHub ? (
            <button className="ghost-btn small" onClick={onBackToHub}>
              <Icon name="back" size={14} />
              收起
            </button>
          ) : null}
          <button className="ghost-btn small" onClick={online.leave}>
            离开房间
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="es-game" data-testid="es-game">
      <EmpireStrikesTable
        room={room}
        view={view}
        me={me}
        onAction={(action) => online.move({ move: action })}
        onResign={online.resign}
        onRematch={online.rematch}
        onLeave={online.leave}
        onNotice={onNotice}
        onBack={onBackToHub}
      />
    </div>
  );
}

/* ============================================================
   对局主体
   ============================================================ */

function EmpireStrikesTable({
  room,
  view,
  me,
  onAction,
  onResign,
  onRematch,
  onLeave,
  onNotice,
  onBack,
}: {
  room: MiniGameRoomView;
  view: EmpireView;
  me: User;
  onAction: (action: EmpireAction) => void;
  onResign: () => void;
  onRematch: () => void;
  onLeave: () => void;
  onNotice: (text: string) => void;
  onBack?: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [relocateMode, setRelocateMode] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [resultDismissed, setResultDismissed] = useState(false);
  const [openBattleId, setOpenBattleId] = useState<number | null>(null);

  const pendingTimerRef = useRef<number | null>(null);
  const lastBattleRef = useRef(0);

  const mySide = view.you;
  const foeSide = otherSide(mySide);
  const opponent = room.host.id === me.id ? room.guest : room.host;
  const opponentId = opponent && opponent.id !== "removed" ? opponent.id : "";
  const opponentPresent = Boolean(opponentId);
  const opponentOnline = opponentPresent
    ? room.online[opponentId] !== false
    : false;
  const ended = view.phase === "over" || room.status === "finished";
  const myTurn = view.canAct && !ended;

  // 当前激活（我方视角才有 unitId / mp）。
  const activeInfo = view.active;
  const activeUnitId =
    activeInfo && "unitId" in activeInfo ? activeInfo.unitId : null;
  const activeMp =
    activeInfo && "unitId" in activeInfo ? activeInfo.mp : 0;
  const activeUnit =
    activeUnitId !== null
      ? (view.units.find((unit) => unit.id === activeUnitId) ?? null)
      : null;
  const myActive =
    activeUnit && activeInfo && activeInfo.side === mySide
      ? activeUnit
      : null;
  const cargo = myActive
    ? view.units.filter((unit) => unit.carrier === myActive.id)
    : [];
  const loadable = myActive
    ? view.units.filter(
        (unit) =>
          unit.hex === myActive.hex &&
          unit.side === mySide &&
          unit.cls === "ground" &&
          unit.carrier === null &&
          EMPIRE_UNITS[unit.type].mv > 0,
      )
    : [];
  const enemyGroundAtActive = myActive
    ? view.units.some(
        (unit) =>
          unit.hex === myActive.hex &&
          unit.side === foeSide &&
          unit.cls === "ground" &&
          unit.carrier === null,
      )
    : false;
  const enemySpaceAtActive = myActive
    ? view.units.some(
        (unit) =>
          unit.hex === myActive.hex &&
          unit.side === foeSide &&
          unit.cls === "space",
      )
    : false;
  const canAssault =
    Boolean(myActive) &&
    myTurn &&
    !pending &&
    enemyGroundAtActive &&
    !enemySpaceAtActive &&
    cargo.some((unit) => unit.cls === "ground");

  const resolvedWinner: EmpireSide | "draw" | null =
    view.winner ??
    (room.status === "finished"
      ? room.winnerSide
        ? room.winnerSide === "black"
          ? "empire"
          : "rebel"
        : "draw"
      : null);

  const battle = view.battle;
  const battleId = battle ? battle.id : 0;

  // 新战报按 id 去重弹窗；新一局（setup / 房间重开）重置去重游标。
  useEffect(() => {
    if (!battleId) return;
    if (battleId !== lastBattleRef.current) {
      lastBattleRef.current = battleId;
      setOpenBattleId(battleId);
    }
  }, [battleId]);

  useEffect(() => {
    lastBattleRef.current = 0;
    setOpenBattleId(null);
    setSelected(null);
    setRelocateMode(false);
    setConfirmResign(false);
    setResultDismissed(false);
  }, [room.id, room.startedAt]);

  useEffect(() => {
    if (ended) setOpenBattleId(null);
  }, [ended]);

  // 服务端确认（或拒绝）行动后解除按钮锁定。
  const viewSignature = [
    view.phase,
    view.round,
    view.turn,
    view.cp.empire,
    view.cp.rebel,
    activeUnitId ?? "-",
    activeInfo ? activeInfo.side : "-",
    activeMp,
    Object.keys(view.reachable).length,
    battleId,
    view.winner ?? "-",
    view.passed.empire ? 1 : 0,
    view.passed.rebel ? 1 : 0,
  ].join("|");

  useEffect(() => {
    setPending(false);
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  }, [viewSignature]);

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
    };
  }, []);

  const sendAction = useCallback(
    (action: EmpireAction) => {
      if (pending) return;
      setPending(true);
      onAction(action);
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
      pendingTimerRef.current = window.setTimeout(() => {
        pendingTimerRef.current = null;
        setPending(false);
      }, 4000);
    },
    [onAction, pending],
  );

  const isCandidate = (key: string) => EMPIRE_BASE_CANDIDATES.includes(key);

  const handleHexClick = (key: string) => {
    setSelected(key);
    if (ended) return;
    if (relocateMode) {
      setRelocateMode(false);
      if (!isCandidate(key) || key === view.rebelBase) {
        onNotice("请选择候选星系（不能是当前基地）");
        return;
      }
      sendAction({ t: "relocate", hex: key });
      return;
    }
    if (view.phase === "setup") {
      if (view.you === "rebel" && isCandidate(key)) {
        sendAction({ t: "base", hex: key });
      }
      return;
    }
    if (myActive && myTurn && view.reachable[key] !== undefined) {
      sendAction({ t: "move", to: key });
    }
  };

  const handlePickBase = (key: string) => {
    if (pending) return;
    if (relocateMode) {
      if (key === view.rebelBase) return;
      if (view.control[key] === "empire") {
        onNotice("不能把基地转移到帝国控制的星系");
        return;
      }
      sendAction({ t: "relocate", hex: key });
      return;
    }
    sendAction({ t: "base", hex: key });
  };

  const arriveTitle = view.phase === "setup"
    ? "布防阶段"
    : `第 ${view.round} / ${view.maxRound} 回合`;
  // 回合文案里始终带上阵营名：结算/E2E 都靠它判断现在轮到谁。
  const turnText = ended
    ? resolvedWinner === "draw"
      ? "战役结束 · 僵持"
      : resolvedWinner
        ? `战役结束 · ${EMPIRE_SIDE_LABEL[resolvedWinner]}获胜`
        : "战役结束"
    : view.phase === "setup"
      ? view.you === "rebel"
        ? "反抗军 · 选择你的秘密基地"
        : "帝国 · 等待反抗军布防"
      : myTurn
        ? `${EMPIRE_SIDE_LABEL[mySide]} · 你的行动回合`
        : `等待${EMPIRE_SIDE_LABEL[foeSide]}行动`;

  const hintText = (() => {
    if (ended) return view.endReason || "本局已经结束。";
    if (view.phase === "setup") {
      return view.you === "rebel"
        ? "点击地图上带金色虚线圈的 5 个候选星系之一，秘密部署基地；帝国看不到它的位置。"
        : "反抗军正在外环选择秘密基地。你的任务是找到并攻陷它。";
    }
    if (myActive) {
      return `点击绿色高亮格移动（剩余机动 ${activeMp}）；进入敌军所在格会自动开战。`;
    }
    if (myTurn) {
      return "激活一支舰队开始行动（1 CP），或结束本回合指挥。每次激活可选一支舰队移动/装卸/强攻。";
    }
    return `${EMPIRE_SIDE_LABEL[foeSide]}正在行动…`;
  })();

  const myShips = view.units.filter(
    (unit) => unit.side === mySide && unit.cls === "space",
  );
  const sortedShips = [...myShips].sort((a, b) => {
    const aSelected = a.hex === selected ? 0 : 1;
    const bSelected = b.hex === selected ? 0 : 1;
    if (aSelected !== bSelected) return aSelected - bSelected;
    if (a.hex !== b.hex) return a.hex.localeCompare(b.hex);
    return a.id - b.id;
  });
  const shownShips = sortedShips.slice(0, 8);

  const canRelocate =
    mySide === "rebel" &&
    myTurn &&
    !myActive &&
    !view.baseRevealed &&
    !view.baseUsed &&
    view.cp.rebel >= 3;
  const canChooseBase =
    (view.phase === "setup" && view.you === "rebel") || relocateMode;

  const meVoted = room.rematchVotes.includes(me.id);
  const opponentVoted = Boolean(
    opponentId && room.rematchVotes.includes(opponentId),
  );
  const myPlayer = room.host.id === me.id ? room.host : room.guest;
  const opponentPlayer = room.host.id === me.id ? room.guest : room.host;

  const myVoteLabel = meVoted
    ? "已投票，等待对方…"
    : opponentVoted
      ? "对方想再来一局"
      : "再来一局";

  const showResultOverlay =
    ended && !resultDismissed && resolvedWinner !== null;

  const openBattle =
    battle && openBattleId !== null && battle.id === openBattleId ? battle : null;

  const collapse = () => {
    if (room.status === "playing") {
      onNotice("对局进行中，先结束本局或点「离开」才能收起。");
      return;
    }
    onBack?.();
  };

  return (
    <div className="es-table">
      {/* ---------- 对战条：双方阵营 / CP / 房间码 / 操作 ---------- */}
      <section className="es-roombar" aria-label="对战状态">
        <div className="es-room-players">
          <PlayerCard
            side={mySide}
            name={myPlayer?.name ?? me.name}
            player={myPlayer ?? me}
            isMe
            isTurn={!ended && view.phase === "play" && view.turn === mySide}
            online={room.online[me.id] !== false}
            cp={view.cp[mySide]}
            passed={view.passed[mySide]}
          />
          <span className="es-vs" aria-hidden="true">
            VS
          </span>
          <PlayerCard
            side={foeSide}
            name={opponentPlayer?.name ?? "等待对手"}
            player={opponentPlayer}
            isMe={false}
            isTurn={!ended && view.phase === "play" && view.turn === foeSide}
            online={opponentPresent ? opponentOnline : false}
            cp={view.cp[foeSide]}
            passed={view.passed[foeSide]}
          />
        </div>
        <div className="es-room-side">
          <span className="es-room-code">
            <Icon name="link" size={11} />
            房间 {room.code}
          </span>
          <div className="es-room-actions">
            {room.status === "playing" && view.phase === "play" ? (
              confirmResign ? (
                <span className="es-confirm">
                  <button
                    type="button"
                    className="es-btn is-compact is-danger"
                    data-testid="es-concede-confirm"
                    onClick={() => {
                      setConfirmResign(false);
                      onResign();
                    }}
                  >
                    确认认输
                  </button>
                  <button
                    type="button"
                    className="es-btn is-compact is-ghost"
                    onClick={() => setConfirmResign(false)}
                  >
                    继续
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="es-btn is-compact is-danger"
                  data-testid="es-concede"
                  onClick={() => setConfirmResign(true)}
                >
                  认输
                </button>
              )
            ) : null}
            {room.status === "finished" ? (
              <button
                type="button"
                className="es-btn is-compact is-gold"
                onClick={() => setResultDismissed(false)}
              >
                查看结算
              </button>
            ) : null}
            {onBack ? (
              <button
                type="button"
                className="es-btn is-compact is-ghost"
                onClick={collapse}
                disabled={room.status === "playing"}
                title={
                  room.status === "playing"
                    ? "对局进行中不能收起"
                    : "收起游戏回大厅（房间保留）"
                }
              >
                收起
              </button>
            ) : null}
            <button
              type="button"
              className="es-btn is-compact is-ghost"
              onClick={onLeave}
            >
              {room.status === "finished" ? "离开房间" : "离开"}
            </button>
          </div>
        </div>
        {!opponentOnline && room.status === "playing" ? (
          <p className="es-offline-hint">
            <Icon name="clock" size={12} />
            对方暂时掉线，5 分钟内没有回来将判你获胜。
          </p>
        ) : null}
      </section>

      <div className="es-layout">
        <div className="es-main">
          {/* ---------- 回合 / 行动提示 ---------- */}
          <section className="es-console" aria-live="polite">
            <div className="es-console-head">
              <span className="es-round">{arriveTitle}</span>
              <strong
                className={`es-turn-label${
                  ended ? " is-over" : myTurn ? " is-mine" : ""
                }`}
                data-testid="es-turn-label"
              >
                {turnText}
              </strong>
              <span className="es-console-stats">
                帝国 <b>{view.systemCounts.empire}</b> · 反抗军{" "}
                <b>{view.systemCounts.rebel}</b> 星系
              </span>
            </div>
            <p className="es-console-hint">{hintText}</p>
          </section>

          {/* ---------- 星图 ---------- */}
          <section className="es-board-card" aria-label="银河战区">
            <header className="es-board-head">
              <span className="es-board-icon" aria-hidden="true">
                <Icon name="compass" size={16} />
              </span>
              <div className="es-board-title">
                <small>GALACTIC THEATER</small>
                <h3>银河战区 · 六角星图</h3>
              </div>
              <span
                className={`es-board-badge${
                  ended ? " is-ended" : myTurn ? " is-turn" : ""
                }`}
              >
                {ended
                  ? "战役结束"
                  : view.phase === "setup"
                    ? "布防"
                    : myTurn
                      ? "你的回合"
                      : "对方行动中"}
              </span>
            </header>
            <div className="es-board-scroll">
              <EmpireBoard
                view={view}
                selected={selected}
                activeHex={myActive ? myActive.hex : null}
                showBaseCandidates={canChooseBase}
                onHexClick={handleHexClick}
              />
            </div>
            <footer className="es-legend" aria-label="星图图例">
              <span>
                <i className="is-empire" aria-hidden="true" />
                帝国
              </span>
              <span>
                <i className="is-rebel" aria-hidden="true" />
                反抗军
              </span>
              <span>
                <i className="is-reach" aria-hidden="true" />
                可达
              </span>
              <span>
                <i className="is-base" aria-hidden="true" />
                候选基地
              </span>
              <span>
                <i className="is-fog" aria-hidden="true" />
                迷雾
              </span>
              <span className="es-legend-note">
                {shortHexName("7,0")}为帝国首都 · 绿色数字为移动消耗
              </span>
            </footer>
          </section>

          {/* ---------- 行动面板 ---------- */}
          <section className="es-actions" aria-label="行动面板">
            <header className="es-panel-head">
              <span>行动</span>
              <small>COMMAND</small>
            </header>

            {ended ? (
              <p className="es-sub">
                战役已经结束。
                {view.endReason ? ` ${view.endReason}` : ""}
              </p>
            ) : view.phase === "setup" ? (
              view.you === "rebel" ? (
                <>
                  <p className="es-sub">
                    选择秘密基地：点击地图上的金色虚线圈，或直接点下面的候选星系。
                  </p>
                  <div className="es-candidate-row">
                    {EMPIRE_BASE_CANDIDATES.map((key) => (
                      <button
                        key={key}
                        type="button"
                        className="es-chip-btn"
                        data-testid={`es-basepick-${key}`}
                        disabled={pending || key === view.rebelBase}
                        onClick={() => handlePickBase(key)}
                      >
                        {shortHexName(key)}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="es-sub">
                  等待反抗军选择秘密基地。你的任务是搜索外环、找到并攻陷它。
                </p>
              )
            ) : myActive ? (
              <>
                <div className="es-unitrow is-mine is-space">
                  <div className="es-unitrow-main">
                    <span className="es-unitrow-name">
                      {EMPIRE_UNITS[myActive.type].name}
                      <span className="es-tag is-space">激活中</span>
                    </span>
                    <span className="es-unitrow-stats">
                      {shortHexName(myActive.hex)} · 耐久 {myActive.hp}/
                      {myActive.maxHp} · 剩余机动 {activeMp}
                    </span>
                  </div>
                </div>

                {cargo.length ? (
                  <div className="es-unit-list">
                    {cargo.map((unit) => (
                      <div
                        className="es-unitrow is-mine is-ground"
                        key={`cargo-${unit.id}`}
                      >
                        <div className="es-unitrow-main">
                          <span className="es-unitrow-name">
                            ↳ {EMPIRE_UNITS[unit.type].name}
                          </span>
                          <span className="es-unitrow-stats">
                            搭载中 · 耐久 {unit.hp}/{unit.maxHp}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="es-btn is-compact"
                          disabled={pending}
                          onClick={() => sendAction({ t: "unload", unit: unit.id })}
                        >
                          卸载
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {loadable.length ? (
                  <div className="es-unit-list">
                    {loadable.map((unit) => (
                      <div className="es-unitrow is-mine is-ground" key={`load-${unit.id}`}>
                        <div className="es-unitrow-main">
                          <span className="es-unitrow-name">
                            {EMPIRE_UNITS[unit.type].name}
                            <span className="es-tag is-ground">地面</span>
                          </span>
                          <span className="es-unitrow-stats">
                            同格可登舰 · 耐久 {unit.hp}/{unit.maxHp}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="es-btn is-compact"
                          disabled={pending}
                          onClick={() => sendAction({ t: "load", unit: unit.id })}
                        >
                          登舰
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="es-btn-row">
                  {canAssault ? (
                    <button
                      type="button"
                      className="es-btn is-danger"
                      data-testid="es-assault"
                      disabled={pending}
                      onClick={() => sendAction({ t: "assault" })}
                    >
                      发起地面强攻
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="es-btn is-gold"
                    data-testid="es-endact"
                    disabled={pending}
                    onClick={() => sendAction({ t: "endAct" })}
                  >
                    结束激活
                  </button>
                </div>
                <p className="es-sub">
                  点击地图上的绿色高亮格移动；进入敌军所在格会自动开战。
                </p>
              </>
            ) : myTurn ? (
              <>
                <p className="es-sub">
                  可激活舰队（每次 1 CP，激活后移动/装卸/强攻）：
                </p>
                {shownShips.length ? (
                  <div className="es-unit-list">
                    {shownShips.map((unit) => {
                      const def = EMPIRE_UNITS[unit.type];
                      return (
                        <div
                          className="es-unitrow is-mine is-space"
                          key={`ship-${unit.id}`}
                        >
                          <div className="es-unitrow-main">
                            <span className="es-unitrow-name">
                              {def.name}
                              {unit.hex === selected ? (
                                <span className="es-tag">已选中格</span>
                              ) : null}
                            </span>
                            <span className="es-unitrow-stats">
                              {shortHexName(unit.hex)} · 攻 {def.atk} 防 {def.def} ·
                              耐久 {unit.hp}/{unit.maxHp}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="es-btn is-compact"
                            data-testid={`es-activate-${unit.id}`}
                            disabled={pending || view.cp[mySide] < 1}
                            onClick={() =>
                              sendAction({ t: "activate", unit: unit.id })
                            }
                          >
                            激活 1CP
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="es-sub is-warn">没有可激活的舰队。</p>
                )}
                {sortedShips.length > shownShips.length ? (
                  <p className="es-sub">
                    还有 {sortedShips.length - shownShips.length} 支舰队，点击地图选中星系可优先显示。
                  </p>
                ) : null}

                <div className="es-btn-row">
                  <button
                    type="button"
                    className="es-btn"
                    data-testid="es-pass"
                    disabled={pending}
                    onClick={() => sendAction({ t: "pass" })}
                  >
                    结束指挥
                  </button>
                </div>

                {canRelocate ? (
                  <>
                    <button
                      type="button"
                      className={`es-btn${relocateMode ? " is-gold" : ""}`}
                      data-testid="es-relocate"
                      disabled={pending}
                      onClick={() => setRelocateMode((value) => !value)}
                    >
                      {relocateMode ? "取消转移基地" : "转移秘密基地（3CP）"}
                    </button>
                    <p className="es-sub">
                      {relocateMode
                        ? "点击地图上带金色虚线圈的候选星系完成转移（每局一次）。"
                        : "基地未暴露时可花费 3 指挥点转移一次。"}
                    </p>
                  </>
                ) : null}
              </>
            ) : (
              <p className="es-sub">
                {EMPIRE_SIDE_LABEL[foeSide]}正在行动，等待对方结束激活…
              </p>
            )}

            <SelectedHexDetail view={view} selected={selected} />
          </section>
        </div>

        {/* ---------- 侧栏：战报 + 任务 ---------- */}
        <aside className="es-side" aria-label="战况与任务">
          <div className="es-tabs">
            <button
              type="button"
              className="es-tab is-active"
              data-testid="es-tab-log"
              aria-pressed="true"
            >
              战报
            </button>
          </div>
          <LogList view={view} mySide={mySide} />
          <ObjectivesBlock view={view} mySide={mySide} />
        </aside>
      </div>

      {/* ---------- 战报弹窗 ---------- */}
      {openBattle && !ended ? (
        <BattleReportModal
          battle={openBattle}
          mySide={mySide}
          onClose={() => setOpenBattleId(null)}
        />
      ) : null}

      {/* ---------- 结算覆盖层 ---------- */}
      {showResultOverlay ? (
        <section
          className={`es-result-overlay${
            resolvedWinner === mySide ? " is-win" : resolvedWinner === "draw" ? " is-draw" : " is-lose"
          }`}
          data-testid="es-result"
          role="dialog"
          aria-modal="true"
          aria-label="战役结算"
        >
          <div className="es-result-card">
            <span className="es-result-icon" aria-hidden="true">
              <Icon
                name={
                  resolvedWinner === mySide
                    ? "trophy"
                    : resolvedWinner === "draw"
                      ? "flag"
                      : "shield"
                }
                size={22}
              />
            </span>
            <div className="es-result-body">
              <small>CAMPAIGN REPORT</small>
              <h3>
                {resolvedWinner === "draw"
                  ? "战局僵持"
                  : resolvedWinner === mySide
                    ? "战役胜利"
                    : "战役失败"}
              </h3>
              <p>
                {view.endReason ||
                  (room.reason
                    ? `对局结束：${miniGameRoomReasonText(room.reason)}`
                    : "本局已经结束。")}
              </p>
              <div className="es-result-stats">
                <span className="es-result-stat">
                  <small>回合</small>
                  <b>
                    {view.round}/{view.maxRound}
                  </b>
                </span>
                <span className="es-result-stat">
                  <small>帝国控制</small>
                  <b>{view.systemCounts.empire}</b>
                </span>
                <span className="es-result-stat">
                  <small>反抗军控制</small>
                  <b>{view.systemCounts.rebel}</b>
                </span>
                <span className="es-result-stat">
                  <small>帝国战损</small>
                  <b>{view.stats.kills.rebel}</b>
                </span>
                <span className="es-result-stat">
                  <small>反抗军战损</small>
                  <b>{view.stats.kills.empire}</b>
                </span>
              </div>
            </div>
            <div className="es-result-actions">
              <button
                type="button"
                className="es-btn is-gold"
                data-testid="es-rematch"
                disabled={meVoted || !opponentPresent}
                onClick={onRematch}
              >
                <Icon name="refresh" size={14} />
                {!opponentPresent ? "对方已离开" : myVoteLabel}
              </button>
              <button type="button" className="es-btn" onClick={onLeave}>
                离开房间
              </button>
              <button
                type="button"
                className="es-btn is-ghost"
                onClick={() => setResultDismissed(true)}
              >
                收起
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/* ============================================================
   对战条上的玩家卡
   ============================================================ */

function PlayerCard({
  side,
  name,
  player,
  isMe,
  isTurn,
  online,
  cp,
  passed,
}: {
  side: EmpireSide;
  name: string;
  player: { id: string; name: string; avatarColor: string; avatarUrl?: string } | null;
  isMe: boolean;
  isTurn: boolean;
  online: boolean;
  cp: number;
  passed: boolean;
}) {
  return (
    <div
      className={`es-player is-${side}${isMe ? " is-me" : ""}${
        isTurn ? " is-turn" : ""
      }`}
      aria-label={`${EMPIRE_SIDE_LABEL[side]} ${name}${isMe ? "（我）" : ""}`}
    >
      {player ? (
        <Avatar user={player} size={30} online={online} showMood={false} />
      ) : (
        <span className="es-player-empty" aria-hidden="true">
          <Icon name="user" size={15} />
        </span>
      )}
      <div className="es-player-main">
        <span className="es-player-name">
          {name}
          {isMe ? <em>我</em> : null}
          {passed ? <i className="es-player-tag">已结束指挥</i> : null}
        </span>
        <span className="es-player-side">
          {EMPIRE_SIDE_LABEL[side]}
          {!online ? " · 掉线中" : ""}
        </span>
      </div>
      <span className="es-player-cp" data-testid={`es-cp-${side}`}>
        <b>{cp}</b>
        <small>CP</small>
      </span>
    </div>
  );
}

/* ============================================================
   六角格星图
   ============================================================ */

function EmpireBoard({
  view,
  selected,
  activeHex,
  showBaseCandidates,
  onHexClick,
}: {
  view: EmpireView;
  selected: string | null;
  activeHex: string | null;
  showBaseCandidates: boolean;
  onHexClick: (key: string) => void;
}) {
  const vis = new Set(view.vis);
  const unitsAt = unitsByHex(view.units);
  const candidates = new Set(EMPIRE_BASE_CANDIDATES);
  const mySide = view.you;
  const reachable = view.reachable;

  return (
    <svg
      className="es-board-svg"
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      role="application"
      aria-label="银河战区六角格地图，10 列 8 行"
      data-testid="es-board"
    >
      <defs>
        <filter id="es-glow" x="-120%" y="-120%" width="340%" height="340%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id="es-nebula">
          <stop offset="0%" stopColor="#6a3fa0" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#6a3fa0" stopOpacity="0" />
        </radialGradient>
      </defs>

      {EMPIRE_MAP.map((hex) => {
        const [cx, cy] = hexCenter(hex.q, hex.r);
        const points = hexPoints(cx, cy);
        const isSystem = hex.t === "system";
        const control: EmpireSide | undefined = view.control[hex.key];
        const groups = stackGroups(unitsAt.get(hex.key) ?? []);
        const reachCost = reachable[hex.key];
        const inFog = !vis.has(hex.key);
        const isCandidate =
          showBaseCandidates &&
          candidates.has(hex.key) &&
          hex.key !== view.rebelBase;
        const isSelected = selected === hex.key;
        const isActive = activeHex === hex.key;
        const isMyBase = view.rebelBase === hex.key;

        const classes = ["es-hex"];
        if (isSelected) classes.push("is-sel");
        if (reachCost !== undefined) classes.push("is-reach");
        if (isActive) classes.push("is-active-hex");
        if (inFog) classes.push("is-dim");

        const stroke =
          reachCost !== undefined
            ? "#4fbf8a"
            : isSystem && control
              ? control === "empire"
                ? "rgba(224,112,58,.75)"
                : "rgba(63,182,166,.75)"
              : "#1b2740";

        const labelParts = [
          isSystem
            ? `${hex.name ?? "无名星系"}（星系，工业 ${hex.ind ?? 1}）`
            : `${EMPIRE_TERRAIN_LABEL[hex.t]} ${hex.q},${hex.r}`,
        ];
        if (isSystem) {
          labelParts.push(`控制方：${control ? EMPIRE_SIDE_LABEL[control] : "中立"}`);
        }
        if (reachCost !== undefined) labelParts.push(`可移动到达，消耗 ${reachCost}`);
        if (isCandidate) labelParts.push("候选秘密基地");
        if (isMyBase) labelParts.push("反抗军秘密基地");
        if (inFog) labelParts.push("战争迷雾");
        if (groups.length) {
          labelParts.push(
            groups
              .map(
                (group) =>
                  `${EMPIRE_SIDE_LABEL[group.side]}${EMPIRE_UNITS[group.type].name}×${group.units.length}`,
              )
              .join("、"),
          );
        }

        return (
          <g
            key={hex.key}
            className={classes.join(" ")}
            data-testid={`es-hex-${hex.key}`}
            data-reachable={reachCost !== undefined ? "1" : undefined}
            data-selected={isSelected ? "1" : undefined}
            aria-label={labelParts.join("，")}
            onClick={() => onHexClick(hex.key)}
          >
            <title>{labelParts.join("；")}</title>
            <polygon
              className="es-hexbg"
              points={points}
              fill={TERRAIN_FILL[hex.t]}
              stroke={stroke}
              strokeWidth={isSystem ? 1.5 : 1}
            />

            {reachCost !== undefined ? (
              <polygon className="es-reach-fill" points={points} />
            ) : null}

            {hex.t === "nebula" ? (
              <circle
                className="es-neb-glow"
                cx={cx}
                cy={cy}
                r={HEX * 0.85}
                fill="url(#es-nebula)"
              />
            ) : null}

            {hex.t === "asteroid"
              ? Array.from({ length: 5 }, (_, index) => {
                  const angle = index * 1.7;
                  const radius = HEX * 0.5;
                  return (
                    <circle
                      key={`rock-${index}`}
                      className="es-asteroid"
                      cx={cx + Math.cos(angle) * radius}
                      cy={cy + Math.sin(angle) * radius * 0.7}
                      r={1.6}
                    />
                  );
                })
              : null}

            {isSystem ? (
              <circle className="es-core" cx={cx} cy={cy} r={HEX * 0.55} />
            ) : null}

            {isSystem ? (
              <text
                className={`es-hname${hex.key === CAPITAL_HEX ? " is-cap" : ""}${
                  inFog ? " is-fog" : ""
                }`}
                x={cx}
                y={cy - 24}
              >
                {(hex.name ?? "无名").length > 4
                  ? (hex.name ?? "").slice(0, 4)
                  : (hex.name ?? "无名")}
              </text>
            ) : null}

            {isSystem && control ? (
              <path
                className="es-flag"
                d={`M${(cx - HEX * 0.62).toFixed(1)},${(cy - HEX * 0.62).toFixed(
                  1,
                )} L${(cx - HEX * 0.62 + 9).toFixed(1)},${(
                  cy -
                  HEX * 0.62 +
                  3
                ).toFixed(1)} L${(cx - HEX * 0.62).toFixed(1)},${(
                  cy -
                  HEX * 0.62 +
                  6
                ).toFixed(1)} Z`}
                fill={SIDE_COLOR[control]}
                opacity=".85"
              />
            ) : null}

            {isMyBase ? (
              <circle
                className="es-base-dot"
                cx={cx + HEX * 0.55}
                cy={cy - HEX * 0.55}
                r={4.2}
                filter="url(#es-glow)"
              />
            ) : null}

            {isActive ? (
              <circle className="es-active-ring" cx={cx} cy={cy} r={HEX * 0.9} />
            ) : null}

            {isCandidate ? (
              <circle
                className="es-base-ring"
                data-testid={`es-base-${hex.key}`}
                cx={cx}
                cy={cy + 2}
                r={HEX * 0.42}
              />
            ) : null}

            {groups.slice(0, 3).map((group, index) => {
              const def = EMPIRE_UNITS[group.type];
              const overflow = index === 2 ? groups.length - 3 : 0;
              const label =
                (group.units.length > 1
                  ? `${def.short}×${group.units.length}`
                  : def.short) + (overflow > 0 ? ` +${overflow}` : "");
              const y = cy - 10 + index * 11;
              const totalHp = group.units.reduce((sum, unit) => sum + unit.hp, 0);
              const totalMax = group.units.reduce(
                (sum, unit) => sum + unit.maxHp,
                0,
              );
              return (
                <g
                  key={`${hex.key}-${group.key}`}
                  className={`es-chip is-${group.side}${
                    group.side === mySide ? "" : " is-foe"
                  }`}
                >
                  <rect
                    className="es-chip-bg"
                    x={cx - 22}
                    y={y}
                    width={44}
                    height={10}
                    rx={2.5}
                    fill={SIDE_CHIP_BG[group.side]}
                    stroke={SIDE_COLOR[group.side]}
                  />
                  <text
                    className="es-chip-tx"
                    x={cx}
                    y={y + 7.6}
                    fill={SIDE_CHIP_TEXT[group.side]}
                  >
                    {label}
                  </text>
                  {totalHp < totalMax ? (
                    <rect
                      className="es-hpbar"
                      x={cx - 22}
                      y={y + 9.6}
                      width={Math.max(0, (44 * totalHp) / totalMax)}
                      height={1.8}
                      fill={SIDE_COLOR[group.side]}
                      opacity=".95"
                    />
                  ) : null}
                </g>
              );
            })}

            {reachCost !== undefined ? (
              <text className="es-cost" x={cx} y={cy + 31}>
                {reachCost}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/* ============================================================
   选中格详情
   ============================================================ */

function SelectedHexDetail({
  view,
  selected,
}: {
  view: EmpireView;
  selected: string | null;
}) {
  if (!selected) return null;
  const hex = EMPIRE_MAP_INDEX[selected];
  if (!hex) return null;
  const units = view.units.filter(
    (unit) => unit.hex === selected && unit.carrier === null,
  );
  const control: EmpireSide | undefined = view.control[selected];
  const industrial = hex.ind ?? 1;

  return (
    <div className="es-selected">
      <div className="es-selected-head">
        <b>
          {hex.t === "system"
            ? hex.name ?? "无名星系"
            : EMPIRE_TERRAIN_LABEL[hex.t]}
        </b>
        <span className="es-selected-meta">
          {hex.t === "system"
            ? `星系 · 工业 ${industrial} · 控制方 `
            : `坐标 ${hex.q},${hex.r} · ${
                hex.t === "deep"
                  ? "移动消耗 1"
                  : "移动消耗 2"
              }`}
          {hex.t === "system" ? (
            <b style={{ color: control ? SIDE_COLOR[control] : undefined }}>
              {control ? EMPIRE_SIDE_LABEL[control] : "中立"}
            </b>
          ) : null}
        </span>
      </div>
      {units.length ? (
        <div className="es-unit-list">
          {units.map((unit) => {
            const def = EMPIRE_UNITS[unit.type];
            const isMine = unit.side === view.you;
            return (
              <div
                className={`es-unitrow ${isMine ? "is-mine" : "is-foe"} is-${unit.side}`}
                key={`hex-unit-${unit.id}`}
              >
                <div className="es-unitrow-main">
                  <span className="es-unitrow-name">
                    {def.name}
                    <span
                      className={`es-tag ${
                        unit.cls === "ground" ? "is-ground" : "is-space"
                      }`}
                    >
                      {unit.cls === "ground" ? "地面" : "舰队"}
                    </span>
                  </span>
                  <span className="es-unitrow-stats">
                    攻 {def.atk} 防 {def.def} 机动 {def.mv} · 耐久 {unit.hp}/
                    {unit.maxHp}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="es-selected-empty">
          {selected === view.rebelBase
            ? "你的秘密基地就在此星系。"
            : "此格没有可见单位。"}
        </p>
      )}
    </div>
  );
}

/* ============================================================
   战报列表 / 任务
   ============================================================ */

function LogList({ view, mySide }: { view: EmpireView; mySide: EmpireSide }) {
  const lines = view.log.slice(-60).reverse();
  return (
    <div className="es-log" data-testid="es-log-list" aria-label="战报">
      {lines.length ? (
        lines.map((entry) => {
          const classes = ["es-log-line"];
          if (entry.t.includes("交战")) classes.push("is-war");
          else if (entry.t.includes("【")) classes.push("is-hl");
          else if (entry.s === mySide) classes.push("is-mine");
          return (
            <div className={classes.join(" ")} key={`log-${entry.i}`}>
              <span className="es-log-r">R{entry.r}</span>
              {entry.t}
            </div>
          );
        })
      ) : (
        <p className="es-log-empty">战役刚刚开始，战报会显示在这里。</p>
      )}
    </div>
  );
}

function ObjectivesBlock({
  view,
  mySide,
}: {
  view: EmpireView;
  mySide: EmpireSide;
}) {
  const done = new Set(view.done);
  const objectives: EmpireObjective[] = view.objectives ?? [];
  return (
    <section className="es-panel-block" aria-label="战略任务">
      <h4>{mySide === "rebel" ? "反抗军任务" : "帝国目标"}</h4>
      {mySide === "rebel" ? (
        <>
          {objectives.map((objective) => {
            const isDone = done.has(objective.id);
            return (
              <div
                className={`es-objrow${isDone ? " is-done" : ""}`}
                key={objective.id}
              >
                <span className="es-mk" aria-hidden="true">
                  {isDone ? "✔" : "○"}
                </span>
                <span>
                  {objective.name}：{objective.text}
                </span>
              </div>
            );
          })}
          <p className="es-sub">
            完成 3 项即获胜，或让秘密基地撑到第 {view.maxRound} 回合结束。
          </p>
        </>
      ) : (
        <>
          <div className="es-objrow">
            <span className="es-mk" aria-hidden="true">
              ◆
            </span>
            <span>占领反抗军秘密基地 → 立即获胜</span>
          </div>
          <div className="es-objrow">
            <span className="es-mk" aria-hidden="true">
              ◆
            </span>
            <span>
              第 {view.maxRound} 回合结束时控制 12 个以上星系
            </span>
          </div>
          <div className="es-objrow">
            <span className="es-mk" aria-hidden="true">
              ◆
            </span>
            <span>
              反抗军任务进度：{view.enemyDone}/3
            </span>
          </div>
        </>
      )}
    </section>
  );
}

/* ============================================================
   战报弹窗（骰池战斗明细）
   ============================================================ */

function DiceRow({ rolls }: { rolls: number[] }) {
  return (
    <span className="es-dicerow">
      {rolls.map((roll, index) => (
        <span
          className={`es-die${roll >= 5 ? " is-hit" : ""}`}
          key={`die-${index}-${roll}`}
        >
          {roll}
        </span>
      ))}
    </span>
  );
}

function BattleReportModal({
  battle,
  mySide,
  onClose,
}: {
  battle: EmpireBattleReport;
  mySide: EmpireSide;
  onClose: () => void;
}) {
  const iAmAttacker = battle.atk === mySide;
  const tone =
    battle.result === "draw" || battle.result === ""
      ? "is-draw"
      : (battle.result === "atk") === iAmAttacker
        ? "is-good"
        : "is-bad";
  const kindLabel =
    battle.kind === "space"
      ? "轨道战"
      : battle.kind === "ground"
        ? "地面战"
        : battle.kind === "space+ground"
          ? "轨道战 + 地面战"
          : "地面战";
  const atkLabel = EMPIRE_SIDE_LABEL[battle.atk];
  const defLabel = EMPIRE_SIDE_LABEL[battle.def];

  return (
    <div
      className="es-modal"
      data-testid="es-battle-modal"
      role="dialog"
      aria-modal="true"
      aria-label="交战结果"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="es-modal-card">
        <header className="es-modal-head">
          <div>
            <h3>交战结果</h3>
            <p className="es-modal-sub">
              {battle.name} · {atkLabel}进攻 / {defLabel}防守 · {kindLabel}
            </p>
          </div>
          <button
            type="button"
            className="es-x"
            data-testid="es-battle-close"
            aria-label="关闭战报"
            onClick={onClose}
          >
            ✕
          </button>
        </header>
        <div className="es-modal-body">
          {battle.rounds.map((round) => (
            <div className="es-battle-round" key={`space-${round.rd}`}>
              <div className="es-battle-round-head">
                <b>第 {round.rd} 轮齐射</b>
                <span>轨道战</span>
              </div>
              <div className="es-battle-pools">
                <div className="es-pool">
                  <span className="es-pool-label">
                    <b>{atkLabel}（攻）</b>
                    <span className="es-pool-hits">
                      {round.aDice} 骰 · 命中 {round.aHits}
                    </span>
                  </span>
                  <DiceRow rolls={round.aRolls} />
                </div>
                <div className="es-pool">
                  <span className="es-pool-label">
                    <b>{defLabel}（守）</b>
                    <span className="es-pool-hits">
                      {round.dDice} 骰 · 命中 {round.dHits}
                    </span>
                  </span>
                  <DiceRow rolls={round.dRolls} />
                </div>
              </div>
              <p className="es-battle-loss">
                损失：{atkLabel} {round.aLosses} 个单位 · {defLabel}{" "}
                {round.dLosses} 个单位
              </p>
            </div>
          ))}

          {battle.ground ? (
            <>
              <p className="es-modal-sub">地面战 · 登陆部队强攻地表</p>
              {battle.ground.rounds.map((round) => (
                <div className="es-battle-round" key={`ground-${round.rd}`}>
                  <div className="es-battle-round-head">
                    <b>地面战 第 {round.rd} 轮</b>
                    <span>地表</span>
                  </div>
                  <div className="es-battle-pools">
                    <div className="es-pool">
                      <span className="es-pool-label">
                        <b>{atkLabel}（攻）</b>
                        <span className="es-pool-hits">
                          {round.aDice} 骰 · 命中 {round.aHits}
                        </span>
                      </span>
                      <DiceRow rolls={round.aRolls} />
                    </div>
                    <div className="es-pool">
                      <span className="es-pool-label">
                        <b>{defLabel}（守）</b>
                        <span className="es-pool-hits">
                          {round.dDice} 骰 · 命中 {round.dHits}
                        </span>
                      </span>
                      <DiceRow rolls={round.dRolls} />
                    </div>
                  </div>
                </div>
              ))}
            </>
          ) : null}

          <div className={`es-bresult ${tone}`}>
            {battle.note || "战斗结束。"}
          </div>
        </div>
        <footer className="es-modal-foot">
          <button type="button" className="es-btn" onClick={onClose}>
            关闭
          </button>
        </footer>
      </div>
    </div>
  );
}
