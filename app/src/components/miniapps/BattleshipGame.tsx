import { useEffect, useState } from "react";
import {
  BATTLESHIP_SIZE,
  battleshipCellKey,
  type BattleshipShip,
  type BattleshipShot,
  type BattleshipView,
} from "../../../../shared/battleship.ts";
import type {
  PartyPlayerView,
  PartyRoomView,
} from "../../../../shared/party.ts";
import type { User } from "../../types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import {
  PartyChat,
  PartyLobby,
  PartyTopBar,
} from "./partyShared.tsx";
import type { MiniGameProps } from "./types.ts";
import { usePartyGame } from "./usePartyGame.ts";
import "./battleship.css";

const SIZE = BATTLESHIP_SIZE;
const COLUMN_LABELS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

type BoardSide = "mine" | "opponent";
type BoardTone = "turn" | "waiting" | "ended";
type LastShot = BattleshipView["lastShot"];

type ShipCellInfo = {
  horizontal: boolean;
  first: boolean;
  last: boolean;
  sunk: boolean;
};

function coordinateLabel(row: number, col: number): string {
  return `${COLUMN_LABELS[col] ?? "?"}${row + 1}`;
}

function shipName(length: number): string {
  if (length >= 5) return "航母";
  if (length === 4) return "战列舰";
  if (length === 3) return "巡洋舰";
  return "潜艇";
}

function hitKeysOf(shots: BattleshipShot[]): Set<string> {
  const keys = new Set<string>();
  for (const shot of shots) {
    if (shot.hit) keys.add(battleshipCellKey(shot.row, shot.col));
  }
  return keys;
}

function shipCellMap(
  ships: BattleshipShip[],
  hitKeys: Set<string>,
): Map<string, ShipCellInfo> {
  const map = new Map<string, ShipCellInfo>();
  for (const ship of ships) {
    const start = ship.cells[0];
    if (!start) continue;
    const horizontal = ship.cells.every((cell) => cell.row === start.row);
    const sunk = ship.cells.every((cell) =>
      hitKeys.has(battleshipCellKey(cell.row, cell.col)),
    );
    ship.cells.forEach((cell, index) => {
      map.set(battleshipCellKey(cell.row, cell.col), {
        horizontal,
        first: index === 0,
        last: index === ship.cells.length - 1,
        sunk,
      });
    });
  }
  return map;
}

function sunkShipIds(
  ships: BattleshipShip[],
  hitKeys: Set<string>,
): Set<string> {
  const sunk = new Set<string>();
  for (const ship of ships) {
    if (
      ship.cells.length > 0 &&
      ship.cells.every((cell) =>
        hitKeys.has(battleshipCellKey(cell.row, cell.col)),
      )
    ) {
      sunk.add(ship.id);
    }
  }
  return sunk;
}

/** 海战：2 人派对房间，10×10 海域，服务端权威判定命中与回合。 */
export function BattleshipGame({
  game,
  me,
  sendEvent,
  onNotice,
  onBackToHub,
}: MiniGameProps) {
  const party = usePartyGame({ gameId: "battleship", sendEvent, onNotice });
  const room = party.room;
  const battleship = room?.battleship ?? null;

  if (!room || room.status === "waiting") {
    return (
      <div className="bs-game bs-game-lobby" data-testid="battleship-game">
        <PartyLobby
          game={game}
          me={me}
          controller={party}
          onNotice={onNotice}
          onBack={onBackToHub}
        />
      </div>
    );
  }

  if (!battleship) {
    return (
      <div className="bs-game" data-testid="battleship-game">
        <div className="bs-sync" role="status">
          <span className="bs-sync-icon">
            <Icon name="grid" size={20} />
          </span>
          <div className="bs-sync-copy">
            <b>正在同步海战海域…</b>
            <p>舰队和落点马上就到，请稍等一下。</p>
          </div>
          {onBackToHub ? (
            <button className="ghost-btn small" onClick={onBackToHub}>
              <Icon name="back" size={14} />
              收起
            </button>
          ) : null}
          <button className="ghost-btn small" onClick={party.leave}>
            离开房间
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bs-game" data-testid="battleship-game">
      <BattleshipTable
        room={room}
        battleship={battleship}
        me={me}
        onFire={party.battleshipFire}
        onChat={party.chat}
        onLeave={party.leave}
        onRematch={party.rematch}
        onBack={onBackToHub}
      />
    </div>
  );
}

function BattleshipTable({
  room,
  battleship,
  me,
  onFire,
  onChat,
  onLeave,
  onRematch,
  onBack,
}: {
  room: PartyRoomView;
  battleship: BattleshipView;
  me: User;
  onFire: (row: number, col: number) => void;
  onChat: (text: string) => void;
  onLeave: () => void;
  onRematch: () => void;
  onBack?: () => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const ended = battleship.phase === "ended" || room.status === "finished";
  const isHost = room.hostId === me.id;
  const opponent =
    room.players.find((player) => player.id !== me.id) ?? null;
  const myShots = battleship.myShots;
  const incomingShots = battleship.incomingShots;
  const myHitKeys = hitKeysOf(myShots);
  const incomingHitKeys = hitKeysOf(incomingShots);
  const revealed = battleship.revealedShips;
  const myFleet =
    (ended ? revealed?.[me.id] : null) ?? battleship.myShips;
  const enemyFleet = ended
    ? revealed?.[opponent?.id ?? ""] ?? []
    : [];
  const mySunk = sunkShipIds(myFleet, incomingHitKeys);
  const enemySunk = sunkShipIds(enemyFleet, myHitKeys);
  const myTurn = !ended && battleship.currentTurnId === me.id;
  const winner =
    battleship.winnerId !== null
      ? room.players.find((player) => player.id === battleship.winnerId) ?? null
      : null;
  const won = battleship.winnerId === me.id;
  const winnerName =
    winner?.name ?? (battleship.winnerId ? "对手" : null);
  const opponentName = opponent?.name ?? "对手";
  const myRemaining = Math.max(0, myFleet.length - mySunk.size);

  // 我方落点被服务端确认后，解除「发射中」，避免一直转圈。
  useEffect(() => {
    if (!pending) return;
    const [row, col] = pending.split(":").map(Number);
    if (
      myShots.some((shot) => shot.row === row && shot.col === col)
    ) {
      setPending(null);
    }
  }, [pending, myShots]);

  // 服务端拒绝或网络异常时，4.5 秒后恢复棋盘，允许重新开火。
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setPending(null), 4500);
    return () => window.clearTimeout(timer);
  }, [pending]);

  useEffect(() => {
    if (ended) setPending(null);
  }, [ended]);

  const handleFire = (row: number, col: number) => {
    if (!myTurn || pending) return;
    setPending(battleshipCellKey(row, col));
    onFire(row, col);
  };

  const lastShot = battleship.lastShot;
  const lastByMe = lastShot?.by === me.id;
  const lastShooter =
    lastShot && !lastByMe
      ? room.players.find((player) => player.id === lastShot.by) ?? null
      : null;
  const lastShooterName = lastShooter?.name ?? "对手";
  const lastCoord = lastShot
    ? coordinateLabel(lastShot.row, lastShot.col)
    : null;

  const headline = ended
    ? won
      ? "你赢得了海战"
      : winnerName
        ? `${winnerName} 赢得海战`
        : "本局结束"
    : myTurn
      ? "轮到你开火"
      : `等待 ${opponentName} 开火`;
  const hint = ended
    ? won
      ? "对手舰队已全部击沉，双方舰队已在下方揭晓。"
      : winnerName
        ? "你的舰队已被全部击沉，再来一局可以从头布阵。"
        : "对手离开了对局，本局结束。"
    : myTurn
      ? "点击「对手海域」的深色格子发射炮弹，打过的格子不能重复。"
      : "对手正在选择落点；无论命中还是未中，开火后都会换手。";
  const statusTone = ended ? "is-ended" : myTurn ? "is-turn" : "is-waiting";

  return (
    <div className="bs-table">
      <PartyTopBar
        room={room}
        onLeave={onLeave}
        onBack={onBack}
        onRematch={isHost ? onRematch : undefined}
      />

      <div className="bs-layout">
        <div className="bs-main">
          {ended ? (
            <BattleshipResult
              room={room}
              isHost={isHost}
              won={won}
              winnerName={winnerName}
              opponentName={opponentName}
              fired={myShots.length}
              hits={myHitKeys.size}
              revealed={revealed}
              myFleet={myFleet}
              enemyFleet={enemyFleet}
              myFleetHits={incomingHitKeys}
              enemyFleetHits={myHitKeys}
              onRematch={onRematch}
            />
          ) : null}

          <section
            className={`bs-status ${statusTone}`}
            data-testid="battleship-status"
            aria-live="polite"
          >
            <div className="bs-status-main">
              <span className="bs-status-icon" aria-hidden="true">
                <Icon
                  name={
                    ended
                      ? won
                        ? "trophy"
                        : "flag"
                      : myTurn
                        ? "locate"
                        : "clock"
                  }
                  size={20}
                />
              </span>
              <div className="bs-status-copy">
                <small>
                  {ended
                    ? "BATTLE OVER"
                    : myTurn
                      ? "YOUR TURN"
                      : "STANDBY"}
                </small>
                <h3>{headline}</h3>
                <p>{hint}</p>
              </div>
              <div className="bs-status-meta">
                <span className="bs-stat">
                  <small>已开火</small>
                  <b>{myShots.length}</b>
                </span>
                <span className="bs-stat">
                  <small>命中</small>
                  <b>{myHitKeys.size}</b>
                </span>
                <span className="bs-stat">
                  <small>我方舰船</small>
                  <b>
                    {myRemaining}
                    <em>/{myFleet.length}</em>
                  </b>
                </span>
              </div>
            </div>

            <div className="bs-report">
              <span className="bs-report-label">最新战报</span>
              {lastShot ? (
                <p
                  className={`bs-report-text${
                    lastShot.hit ? " is-hit" : " is-miss"
                  }`}
                >
                  <span>{lastByMe ? "你" : lastShooterName}</span> 向{" "}
                  <b>{lastCoord}</b> 开火，
                  <strong>{lastShot.hit ? "命中" : "未中"}</strong>
                </p>
              ) : (
                <p className="bs-report-text is-idle">
                  第一发炮弹还没出膛，先观察海面。
                </p>
              )}
            </div>
          </section>

          <div className="bs-players" aria-label="玩家列表">
            {room.players.map((player) => (
              <BattleshipPlayer
                key={player.id}
                player={player}
                room={room}
                me={me}
                battleship={battleship}
                ended={ended}
              />
            ))}
          </div>

          <div className="bs-boards">
            <BattleshipBoard
              side="mine"
              testId="battleship-my-board"
              ships={myFleet}
              showShips
              shots={incomingShots}
              canFire={false}
              pending={null}
              lastShot={
                lastShot && lastShot.by !== me.id ? lastShot : null
              }
              onFire={handleFire}
              badge={
                ended
                  ? "舰队揭晓"
                  : myTurn
                    ? "你的回合"
                    : "对手瞄准中"
              }
              badgeTone={ended ? "ended" : myTurn ? "turn" : "waiting"}
              active={false}
              underFire={!ended && !myTurn}
              opponentName={opponentName}
            />
            <BattleshipBoard
              side="opponent"
              testId="battleship-opponent-board"
              ships={enemyFleet}
              showShips={ended}
              shots={myShots}
              canFire={myTurn && !pending}
              pending={pending}
              lastShot={
                lastShot && lastShot.by === me.id ? lastShot : null
              }
              onFire={handleFire}
              badge={
                ended
                  ? "舰队揭晓"
                  : pending
                    ? "发射中…"
                    : myTurn
                      ? "可开火"
                      : "等待回合"
              }
              badgeTone={ended ? "ended" : myTurn ? "turn" : "waiting"}
              active={!ended && myTurn}
              underFire={false}
              opponentName={opponentName}
            />
          </div>

          <div className="bs-legend" aria-label="海战图例">
            <span>
              <i className="bs-legend-dot is-ship" aria-hidden="true" />
              舰船
            </span>
            <span>
              <i className="bs-legend-dot is-hit" aria-hidden="true" />
              命中
            </span>
            <span>
              <i className="bs-legend-dot is-miss" aria-hidden="true" />
              未中
            </span>
            <span>
              <i className="bs-legend-dot is-sunk" aria-hidden="true" />
              击沉
            </span>
            <span className="bs-legend-note">
              {ended
                ? enemyFleet.length
                  ? `A–J 列 · 1–10 行 · 已击沉 ${enemySunk.size}/${enemyFleet.length} 艘敌舰`
                  : "A–J 列 · 1–10 行 · 本局结束"
                : `A–J 列 · 1–10 行 · 已开火 ${myShots.length} 发`}
            </span>
          </div>
        </div>

        <aside className="bs-side" aria-label="海战聊天区">
          <div className="bs-chat">
            <PartyChat
              room={room}
              me={me}
              onSend={onChat}
              placeholder={
                ended
                  ? "本局结束，聊聊刚才的战况…"
                  : myTurn
                    ? "边打边聊…"
                    : "等对手开火时聊两句…"
              }
              title="海战聊天"
            />
          </div>
        </aside>
      </div>
    </div>
  );
}

function BattleshipPlayer({
  player,
  room,
  me,
  battleship,
  ended,
}: {
  player: PartyPlayerView;
  room: PartyRoomView;
  me: User;
  battleship: BattleshipView;
  ended: boolean;
}) {
  const isMe = player.id === me.id;
  const isTurn = !ended && battleship.currentTurnId === player.id;
  const isWinner = ended && battleship.winnerId === player.id;
  const fired = isMe ? battleship.myShots : battleship.incomingShots;
  const received = isMe ? battleship.incomingShots : battleship.myShots;
  const hits = fired.filter((shot) => shot.hit).length;
  const receivedHits = received.filter((shot) => shot.hit).length;
  const state = isWinner
    ? "获胜"
    : isTurn
      ? "正在瞄准…"
      : ended
        ? "战斗结束"
        : `命中 ${hits} · 被命中 ${receivedHits}`;
  return (
    <article
      className={`bs-player${isMe ? " is-me" : ""}${
        isTurn ? " is-turn" : ""
      }${isWinner ? " is-winner" : ""}`}
      aria-label={`${player.name}${isMe ? "，我" : ""}${
        player.id === room.hostId ? "，房主" : ""
      }，${state}`}
    >
      <Avatar
        user={player}
        size={28}
        online={player.online}
        showMood={false}
      />
      <div className="bs-player-copy">
        <span className="bs-player-name">
          <b>{player.name}</b>
          {isMe ? <em>我</em> : null}
          {player.id === room.hostId ? (
            <Icon name="crown" size={11} />
          ) : null}
        </span>
        <small>{state}</small>
      </div>
      <span className="bs-player-hits">
        <b>{hits}</b>
        <small>命中</small>
      </span>
    </article>
  );
}

function BattleshipBoard({
  side,
  testId,
  ships,
  showShips,
  shots,
  canFire,
  pending,
  lastShot,
  onFire,
  badge,
  badgeTone,
  active,
  underFire,
  opponentName,
}: {
  side: BoardSide;
  testId: string;
  ships: BattleshipShip[];
  showShips: boolean;
  shots: BattleshipShot[];
  canFire: boolean;
  pending: string | null;
  lastShot: LastShot;
  onFire: (row: number, col: number) => void;
  badge: string;
  badgeTone: BoardTone;
  active: boolean;
  underFire: boolean;
  opponentName: string;
}) {
  const title = side === "mine" ? "我的海域" : "对手海域";
  const shotMap = new Map<string, BattleshipShot>();
  for (const shot of shots) {
    shotMap.set(battleshipCellKey(shot.row, shot.col), shot);
  }
  const hitKeys = hitKeysOf(shots);
  const shipsMap = showShips
    ? shipCellMap(ships, hitKeys)
    : new Map<string, ShipCellInfo>();
  const sunk = sunkShipIds(ships, hitKeys);
  const fleetRemaining = Math.max(0, ships.length - sunk.size);
  const lastKey = lastShot
    ? battleshipCellKey(lastShot.row, lastShot.col)
    : null;

  return (
    <section
      className={`bs-board-card bs-board-card-${side}${
        active ? " is-active" : ""
      }${underFire ? " is-under-fire" : ""}${badgeTone === "ended" ? " is-ended" : ""}`}
      data-testid={testId}
      aria-label={`${title}，10×10 海域`}
    >
      <header className="bs-board-head">
        <span className="bs-board-icon" aria-hidden="true">
          <Icon name={side === "mine" ? "shield" : "locate"} size={15} />
        </span>
        <div className="bs-board-title">
          <small>
            {side === "mine" ? "FRIENDLY WATERS" : "ENEMY WATERS"}
          </small>
          <h3>{title}</h3>
        </div>
        <span className={`bs-board-badge is-${badgeTone}`}>{badge}</span>
      </header>

      <div className="bs-grid" role="group" aria-label={`${title}棋盘`}>
        {Array.from({ length: SIZE * SIZE }, (_, index) => {
          const row = Math.floor(index / SIZE);
          const col = index % SIZE;
          const key = battleshipCellKey(row, col);
          const shot = shotMap.get(key);
          const shipInfo = shipsMap.get(key);
          const available = canFire && !shot;
          const isPending = pending === key;
          const isLast = lastKey === key;
          const labelParts = [coordinateLabel(row, col)];
          if (shipInfo) {
            labelParts.push(
              shipInfo.sunk
                ? side === "mine"
                  ? "我方舰船，已击沉"
                  : "对手舰船，已击沉"
                : side === "mine"
                  ? "我方舰船"
                  : "对手舰船",
            );
          }
          if (shot) labelParts.push(shot.hit ? "命中" : "未中");
          if (available) labelParts.push("可开火");
          if (isLast) labelParts.push("最新落点");

          const hullClass = shipInfo
            ? `bs-hull bs-hull-${shipInfo.horizontal ? "h" : "v"}${
                shipInfo.first ? " is-bow" : ""
              }${shipInfo.last ? " is-stern" : ""}${
                shipInfo.sunk ? " is-sunk" : ""
              }`
            : "";

          return (
            <button
              type="button"
              key={key}
              className={[
                "bs-cell",
                (row + col) % 2 === 1 ? "is-alt" : "",
                shipInfo ? "has-ship" : "",
                shot ? (shot.hit ? "is-hit" : "is-miss") : "",
                shipInfo?.sunk ? "is-sunk" : "",
                available ? "is-targetable" : "",
                isPending ? "is-pending" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={!available}
              onClick={() => {
                if (available) onFire(row, col);
              }}
              aria-label={`${title} ${labelParts.join("，")}`}
              title={coordinateLabel(row, col)}
              data-coord={coordinateLabel(row, col)}
              data-shot={shot ? (shot.hit ? "hit" : "miss") : undefined}
              data-ship={shipInfo ? "1" : undefined}
            >
              {shipInfo ? (
                <span className={hullClass} aria-hidden="true" />
              ) : null}
              {isLast ? (
                <span className="bs-last-marker" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>

      <footer className="bs-board-foot">
        <span>
          {side === "mine"
            ? ships.length
              ? `我方 ${fleetRemaining}/${ships.length} 艘在航`
              : "舰队同步中"
            : `对手：${opponentName}`}
        </span>
        <span>
          {side === "mine"
            ? `对手已开火 ${shots.length} 发`
            : `你已开火 ${shots.length} 发 · 命中 ${hitKeys.size}`}
        </span>
      </footer>
    </section>
  );
}

function BattleshipResult({
  room,
  isHost,
  won,
  winnerName,
  opponentName,
  fired,
  hits,
  revealed,
  myFleet,
  enemyFleet,
  myFleetHits,
  enemyFleetHits,
  onRematch,
}: {
  room: PartyRoomView;
  isHost: boolean;
  won: boolean;
  winnerName: string | null;
  opponentName: string;
  fired: number;
  hits: number;
  revealed: Record<string, BattleshipShip[]> | null;
  myFleet: BattleshipShip[];
  enemyFleet: BattleshipShip[];
  myFleetHits: Set<string>;
  enemyFleetHits: Set<string>;
  onRematch: () => void;
}) {
  const accuracy = fired ? Math.round((hits / fired) * 100) : 0;
  const title = won
    ? "你赢得了海战"
    : winnerName
      ? `${winnerName} 赢得海战`
      : "本局结束";
  const description = won
    ? "你击沉了对手全部战舰，这片海面归你。"
    : winnerName
      ? `${winnerName} 先击沉了你的全部战舰，拿下本局。`
      : room.players.length < 2
        ? "对手离开了房间，本局中止。"
        : "本局已经结束，可以再来一局。";

  return (
    <section
      className={`bs-result${won ? " is-win" : ""}`}
      data-testid="battleship-result"
      aria-live="polite"
    >
      <div className="bs-result-hero">
        <span className="bs-result-icon" aria-hidden="true">
          <Icon name={won ? "trophy" : "flag"} size={22} />
        </span>
        <div className="bs-result-copy">
          <small>BATTLE REPORT</small>
          <h3>{title}</h3>
          <p>{description}</p>
          <div className="bs-result-stats">
            <span className="bs-result-stat">
              <small>开火</small>
              <b>{fired}</b>
            </span>
            <span className="bs-result-stat">
              <small>命中</small>
              <b>{hits}</b>
            </span>
            <span className="bs-result-stat">
              <small>命中率</small>
              <b>{accuracy}%</b>
            </span>
          </div>
        </div>
        <div className="bs-result-actions">
          {isHost ? (
            <button
              type="button"
              className="bs-restart"
              data-testid="battleship-restart"
              onClick={onRematch}
            >
              <Icon name="refresh" size={15} />
              再来一局
            </button>
          ) : (
            <span className="bs-result-wait">
              <Icon name="clock" size={12} />
              等房主再来一局…
            </span>
          )}
        </div>
      </div>

      {revealed ? (
        <div className="bs-fleets">
          <FleetSummary
            title="你的舰队"
            ships={myFleet}
            hitKeys={myFleetHits}
          />
          <FleetSummary
            title={`${opponentName} 的舰队`}
            ships={enemyFleet}
            hitKeys={enemyFleetHits}
          />
        </div>
      ) : null}
    </section>
  );
}

function FleetSummary({
  title,
  ships,
  hitKeys,
}: {
  title: string;
  ships: BattleshipShip[];
  hitKeys: Set<string>;
}) {
  const sunk = sunkShipIds(ships, hitKeys);
  return (
    <div className="bs-fleet-block">
      <header>
        <b>{title}</b>
        <small>
          {ships.length
            ? `${sunk.size}/${ships.length} 艘被击沉`
            : "舰队未揭晓"}
        </small>
      </header>
      <div className="bs-fleet-list">
        {ships.map((ship) => {
          const isSunk =
            ship.cells.length > 0 &&
            ship.cells.every((cell) =>
              hitKeys.has(battleshipCellKey(cell.row, cell.col)),
            );
          return (
            <span
              className={`bs-fleet-chip${isSunk ? " is-sunk" : ""}`}
              key={ship.id}
              title={`${shipName(ship.length)} · ${ship.length} 格 · ${
                isSunk ? "已击沉" : "在航"
              }`}
            >
              <span
                className="bs-fleet-hull"
                style={{
                  gridTemplateColumns: `repeat(${Math.max(
                    1,
                    ship.length,
                  )}, 1fr)`,
                }}
                aria-hidden="true"
              >
                {Array.from({ length: ship.length }, (_, index) => (
                  <i key={index} />
                ))}
              </span>
              <small>{shipName(ship.length)}</small>
            </span>
          );
        })}
        {!ships.length ? (
          <span className="bs-fleet-empty">本局未留下舰队数据</span>
        ) : null}
      </div>
    </div>
  );
}
