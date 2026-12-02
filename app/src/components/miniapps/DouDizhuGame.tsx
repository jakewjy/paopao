import { useEffect, useMemo, useState } from "react";
import type {
  DoudizhuCard,
  DoudizhuSuit,
} from "../../../../shared/doudizhu.ts";
import {
  doudizhuBeats,
  parseDoudizhuPattern,
  sortDoudizhuHand,
} from "../../../../shared/doudizhu.ts";
import type {
  DoudizhuPhase,
  DoudizhuView,
  PartyPlayerView,
  PartyRoomView,
} from "../../../../shared/party.ts";
import type { User } from "../../types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import {
  PartyChat,
  PartyLobby,
  PartyTopBar,
} from "./partyShared.tsx";
import type { PartyController } from "./usePartyGame.ts";
import { usePartyGame } from "./usePartyGame.ts";
import "./doudizhu.css";

type DouDizhuGameProps = Pick<
  MiniGameProps,
  "game" | "me" | "sendEvent" | "onNotice" | "onBackToHub"
>;

const SUIT_SYMBOL: Record<DoudizhuSuit, string> = {
  spade: "♠",
  heart: "♥",
  club: "♣",
  diamond: "♦",
  joker: "",
};

const SUIT_NAME: Record<DoudizhuSuit, string> = {
  spade: "黑桃",
  heart: "红桃",
  club: "梅花",
  diamond: "方块",
  joker: "王",
};

function isRedCard(card: DoudizhuCard): boolean {
  return (
    card.suit === "heart" ||
    card.suit === "diamond" ||
    (card.suit === "joker" && card.rank === 17)
  );
}

function cardAriaLabel(card: DoudizhuCard): string {
  if (card.suit === "joker") return card.label;
  return `${SUIT_NAME[card.suit]}${card.label}`;
}

function cardClasses(card: DoudizhuCard, extra = ""): string {
  return `ddz-card${isRedCard(card) ? " is-red" : ""}${
    card.suit === "joker" ? " is-joker" : ""
  }${extra ? ` ${extra}` : ""}`;
}

/** 牌面本体；手牌由按钮包一层，桌面上的牌直接用它渲染。 */
function CardFace({ card }: { card: DoudizhuCard }) {
  if (card.suit === "joker") {
    return (
      <span className="ddz-card-joker" aria-hidden="true">
        {Array.from(card.label).map((char, index) => (
          <span key={index}>{char}</span>
        ))}
      </span>
    );
  }
  const symbol = SUIT_SYMBOL[card.suit];
  return (
    <>
      <span className="ddz-card-corner" aria-hidden="true">
        <b>{card.label}</b>
        <i>{symbol}</i>
      </span>
      <span className="ddz-card-pip" aria-hidden="true">
        {symbol}
      </span>
      <span className="ddz-card-corner ddz-card-corner--br" aria-hidden="true">
        <b>{card.label}</b>
        <i>{symbol}</i>
      </span>
    </>
  );
}

function StaticCard({
  card,
  compact = false,
}: {
  card: DoudizhuCard;
  compact?: boolean;
}) {
  return (
    <div
      className={cardClasses(
        card,
        `ddz-card--static${compact ? " ddz-card--compact" : ""}`,
      )}
      role="img"
      aria-label={cardAriaLabel(card)}
      title={cardAriaLabel(card)}
    >
      <CardFace card={card} />
    </div>
  );
}

function CardBack() {
  return (
    <div className="ddz-card ddz-card--back" role="img" aria-label="底牌背面">
      <span aria-hidden="true">斗</span>
    </div>
  );
}

function PlayerSeat({
  player,
  isMe,
  isTurn,
  isLandlord,
  roleText,
  cardCount,
  turnLabel,
}: {
  player: PartyPlayerView;
  isMe: boolean;
  isTurn: boolean;
  isLandlord: boolean;
  roleText: string;
  cardCount: number;
  turnLabel: string;
}) {
  return (
    <div
      className={`ddz-seat${isMe ? " is-me" : ""}${isTurn ? " is-turn" : ""}${
        isLandlord ? " is-landlord" : ""
      }`}
      data-testid={`doudizhu-seat-${player.id}`}
      data-turn={isTurn ? "true" : undefined}
    >
      <span className="ddz-seat-avatar">
        <Avatar
          user={player}
          size={34}
          online={player.online}
          showMood={false}
        />
        {isLandlord ? (
          <span className="ddz-seat-crown" title="地主">
            <Icon name="crown" size={11} />
          </span>
        ) : null}
      </span>
      <span className="ddz-seat-info">
        <span className="ddz-seat-name" title={player.name}>
          <b>{player.name}</b>
          {isMe ? <em>我</em> : null}
        </span>
        <span className="ddz-seat-meta">
          <span className={`ddz-seat-role${isLandlord ? " is-landlord" : ""}`}>
            {roleText}
          </span>
          <span className="ddz-seat-count">{cardCount} 张</span>
        </span>
      </span>
      {isTurn ? <span className="ddz-seat-turn">{turnLabel}</span> : null}
    </div>
  );
}

function BottomCards({
  phase,
  cards,
}: {
  phase: DoudizhuPhase;
  cards: DoudizhuCard[] | null;
}) {
  const revealed = phase !== "bidding" && Boolean(cards?.length);
  return (
    <div className="ddz-bottom" data-testid="doudizhu-bottom-cards">
      <div className="ddz-bottom-head">
        <span className="ddz-table-label">底牌</span>
        <small>{revealed ? "已亮出" : "叫地主后亮出"}</small>
      </div>
      <div className="ddz-bottom-cards">
        {revealed && cards
          ? cards.map((card) => <StaticCard key={card.id} card={card} />)
          : [0, 1, 2].map((slot) => <CardBack key={slot} />)}
      </div>
    </div>
  );
}

function BiddingPanel({
  currentName,
  isMyBid,
  bidPasses,
  onBid,
}: {
  currentName: string | null;
  isMyBid: boolean;
  bidPasses: number;
  onBid: (call: boolean) => void;
}) {
  return (
    <div className="ddz-bid" data-testid="doudizhu-bid">
      <div className="ddz-bid-copy">
        <span className="ddz-eyebrow">叫地主</span>
        <h3>
          {isMyBid
            ? "轮到你叫地主"
            : currentName
              ? `${currentName} 正在叫地主`
              : "等待玩家叫牌"}
        </h3>
        <p>
          {isMyBid
            ? "叫地主就拿起三张底牌并先出牌；不叫则把机会让给下一位。三家都不叫会重新发牌。"
            : "叫到地主的人获得三张底牌并先出牌，另外两人自动成为农民。"}
        </p>
      </div>
      <div className="ddz-bid-side">
        <span className="ddz-bid-passes">本轮流拍 {bidPasses} / 3</span>
        {isMyBid ? (
          <div className="ddz-bid-actions" role="group" aria-label="叫地主">
            <button
              type="button"
              className="ddz-btn ddz-btn--gold"
              data-testid="doudizhu-bid-call"
              onClick={() => onBid(true)}
            >
              叫地主
            </button>
            <button
              type="button"
              className="ddz-btn ddz-btn--quiet"
              data-testid="doudizhu-bid-pass"
              onClick={() => onBid(false)}
            >
              不叫
            </button>
          </div>
        ) : (
          <p className="ddz-bid-wait">
            {currentName ? `等待 ${currentName} 选择…` : "等待其他玩家…"}
          </p>
        )}
      </div>
    </div>
  );
}

function LastPlay({
  phase,
  lastPlay,
  lastPlayerName,
  currentName,
  isMyTurn,
  passCount,
}: {
  phase: DoudizhuPhase;
  lastPlay: DoudizhuView["lastPlay"];
  lastPlayerName: string | null;
  currentName: string | null;
  isMyTurn: boolean;
  passCount: number;
}) {
  return (
    <section
      className="ddz-lastplay"
      data-testid="doudizhu-last-play"
      aria-live="polite"
      aria-label="上一手出牌"
    >
      <header className="ddz-lastplay-head">
        <span className="ddz-lastplay-title">上一手</span>
        {lastPlay ? (
          <span className="ddz-lastplay-meta">
            <b>{lastPlayerName ?? "玩家"}</b>
            <em>{lastPlay.pattern.label}</em>
          </span>
        ) : (
          <span className="ddz-lastplay-meta">
            <em>新一轮</em>
          </span>
        )}
      </header>
      {lastPlay ? (
        <div className="ddz-lastplay-cards">
          {lastPlay.cards.map((card) => (
            <StaticCard key={card.id} card={card} />
          ))}
        </div>
      ) : (
        <p className="ddz-lastplay-empty">
          {phase === "ended"
            ? "本局结束"
            : isMyTurn
              ? "你先出牌"
              : currentName
                ? `${currentName} 先出牌`
                : "等待出牌"}
        </p>
      )}
      <span className="ddz-pass-count">连续不要 {passCount} 次</span>
    </section>
  );
}

function HandCard({
  card,
  selected,
  disabled,
  onToggle,
}: {
  card: DoudizhuCard;
  selected: boolean;
  disabled: boolean;
  onToggle: (cardId: string) => void;
}) {
  return (
    <button
      type="button"
      className={cardClasses(card, selected ? "is-selected" : "")}
      aria-pressed={selected}
      aria-label={cardAriaLabel(card)}
      title={cardAriaLabel(card)}
      data-card-id={card.id}
      disabled={disabled}
      onClick={() => onToggle(card.id)}
    >
      <CardFace card={card} />
    </button>
  );
}

function DoudizhuResult({
  room,
  doudizhu,
  me,
  onLeave,
}: {
  room: PartyRoomView;
  doudizhu: DoudizhuView | null;
  me: User;
  onLeave: () => void;
}) {
  const landlordId = doudizhu?.landlordId ?? null;
  const winner = doudizhu?.winner ?? null;
  const revealed = doudizhu?.revealedHands ?? null;
  const myCamp: "landlord" | "farmers" | null = landlordId
    ? landlordId === me.id
      ? "landlord"
      : "farmers"
    : null;
  const outcome =
    winner && myCamp ? (winner === myCamp ? "win" : "loss") : "neutral";
  const title =
    winner === "landlord"
      ? "地主获胜"
      : winner === "farmers"
        ? "农民获胜"
        : room.winner ?? "本局结束";
  const campText =
    myCamp === "landlord" ? "地主" : myCamp === "farmers" ? "农民" : "未知";
  const outcomeText =
    outcome === "win"
      ? `你是${campText} · 你赢下了这局`
      : outcome === "loss"
        ? `你是${campText} · 本局惜败`
        : `你是${campText} · 本局已结束`;

  return (
    <section
      className={`ddz-result is-${outcome}`}
      data-testid="doudizhu-result"
      aria-live="polite"
      aria-label="本局结算"
    >
      <div className="ddz-result-hero">
        <span className="ddz-result-icon">
          <Icon name={outcome === "win" ? "trophy" : "flag"} size={22} />
        </span>
        <div className="ddz-result-copy">
          <span className="eyebrow">GAME OVER</span>
          <h3>{title}</h3>
          <p>{outcomeText}</p>
        </div>
      </div>

      <div className="ddz-reveal" data-testid="doudizhu-revealed">
        <header className="ddz-reveal-head">
          <b>手牌已亮出</b>
          <small>结算后公开三家剩余手牌</small>
        </header>
        {revealed ? (
          <div className="ddz-reveal-list">
            {room.players.map((player) => {
              const cards = sortDoudizhuHand(
                revealed[player.id] ??
                  (player.id === me.id ? room.self.hand ?? [] : []),
              );
              const isLandlord = landlordId === player.id;
              return (
                <div
                  className={`ddz-reveal-row${isLandlord ? " is-landlord" : ""}`}
                  key={player.id}
                >
                  <span className="ddz-reveal-name" title={player.name}>
                    {isLandlord ? (
                      <Icon name="crown" size={11} />
                    ) : null}
                    <b>{player.name}</b>
                    {player.id === me.id ? <em>我</em> : null}
                  </span>
                  <div className="ddz-reveal-cards">
                    {cards.length > 0 ? (
                      cards.map((card) => (
                        <StaticCard key={card.id} card={card} compact />
                      ))
                    ) : (
                      <span className="ddz-reveal-empty">已出完</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="ddz-reveal-syncing">手牌数据同步中…</p>
        )}
      </div>

      <div className="ddz-result-actions">
        <button
          type="button"
          className="primary-btn ddz-exit"
          data-testid="doudizhu-exit"
          onClick={onLeave}
        >
          <Icon name="back" size={15} />
          退出房间
        </button>
      </div>
    </section>
  );
}

/** 按「上家 / 我 / 下家」摆座，牌桌轮转方向与服务器一致。 */
function buildSeats(
  room: PartyRoomView,
  meId: string,
): Array<{ player: PartyPlayerView; position: string }> {
  const players = room.players;
  const index = players.findIndex((player) => player.id === meId);
  if (players.length !== 3 || index < 0) {
    return players.map((player, playerIndex) => ({
      player,
      position: player.id === meId ? "我" : `玩家 ${playerIndex + 1}`,
    }));
  }
  return [
    { player: players[(index + 2) % 3], position: "上家" },
    { player: players[index], position: "我" },
    { player: players[(index + 1) % 3], position: "下家" },
  ];
}

function DouDizhuTable({
  room,
  me,
  party,
  onBack,
}: {
  room: PartyRoomView;
  me: User;
  party: PartyController;
  onBack?: () => void;
}) {
  const doudizhu = room.doudizhu;
  const phase: DoudizhuPhase = doudizhu?.phase ?? "bidding";
  const finished = room.status === "finished" || phase === "ended";
  const landlordId = doudizhu?.landlordId ?? null;
  const currentTurnId = doudizhu?.currentTurnId ?? null;
  const lastPlay = doudizhu?.lastPlay ?? null;
  const passCount = doudizhu?.passCount ?? 0;
  const bidPasses = doudizhu?.bidPasses ?? 0;
  const bottomCards = doudizhu?.bottomCards ?? null;
  const handCounts = doudizhu?.handCounts ?? {};

  const hand = useMemo(
    () => sortDoudizhuHand(room.self.hand ?? []),
    [room.self.hand],
  );
  const seats = useMemo(() => buildSeats(room, me.id), [room, me.id]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const isMyTurn =
    !finished && phase === "playing" && currentTurnId === me.id;
  const isMyBid =
    !finished && phase === "bidding" && currentTurnId === me.id;
  const canSelectCards = !finished && phase === "playing";
  const turnPlayer =
    room.players.find((player) => player.id === currentTurnId) ?? null;
  const lastPlayer =
    room.players.find((player) => player.id === lastPlay?.playerId) ?? null;

  // 手牌变化后（出牌、重新发牌）把已经不存在的选中项清掉。
  useEffect(() => {
    setSelectedIds((previous) => {
      if (!previous.length) return previous;
      const available = new Set(hand.map((card) => card.id));
      const next = previous.filter((id) => available.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [hand]);

  // 回合交出去以后不保留上一轮的选中状态，避免误出牌。
  useEffect(() => {
    if (!isMyTurn) setSelectedIds([]);
  }, [isMyTurn]);

  const selectedCards = useMemo(() => {
    const selected = new Set(selectedIds);
    return hand.filter((card) => selected.has(card.id));
  }, [hand, selectedIds]);
  const selectedPattern = useMemo(
    () => parseDoudizhuPattern(selectedCards),
    [selectedCards],
  );
  const lastPattern = lastPlay?.pattern ?? null;
  const canBeat = selectedPattern
    ? doudizhuBeats(selectedPattern, lastPattern)
    : false;
  const canPlay = isMyTurn && selectedPattern !== null && canBeat;
  const canPass = isMyTurn && lastPlay !== null;

  let actionHint = "";
  let actionTone: "idle" | "ok" | "bad" = "idle";
  if (finished) {
    actionHint = "本局已结束，三家手牌已亮出";
  } else if (phase === "bidding") {
    actionHint = isMyBid
      ? "轮到你叫地主，请在牌桌中央选择「叫地主」或「不叫」"
      : "叫地主阶段，等待其他玩家选择";
  } else if (!isMyTurn) {
    actionHint = turnPlayer
      ? `轮到 ${turnPlayer.name} 出牌`
      : "等待其他玩家出牌";
  } else if (selectedCards.length === 0) {
    actionHint = lastPattern
      ? "点选手牌，压过上一手；压不过就选「不要」"
      : "你先出牌，点选手牌开始";
  } else if (!selectedPattern) {
    actionHint = "这组牌不是合法牌型";
    actionTone = "bad";
  } else if (!canBeat) {
    actionHint = `${selectedPattern.label} · 压不过上一手「${lastPattern?.label ?? ""}」`;
    actionTone = "bad";
  } else {
    actionHint = `${selectedPattern.label} · 可以出牌`;
    actionTone = "ok";
  }

  const toggleCard = (cardId: string) => {
    if (!canSelectCards) return;
    setSelectedIds((previous) =>
      previous.includes(cardId)
        ? previous.filter((id) => id !== cardId)
        : [...previous, cardId],
    );
  };

  const handlePlay = () => {
    if (!canPlay) return;
    party.play(selectedIds);
    setSelectedIds([]);
  };

  const handlePass = () => {
    if (!canPass) return;
    party.pass();
    setSelectedIds([]);
  };

  const chatPlaceholder = finished
    ? "本局结束，聊聊刚才的牌…"
    : phase === "bidding"
      ? "叫牌中，说点什么…"
      : "打牌呢，聊两句…";

  return (
    <div className="ddz-game" data-testid="doudizhu-game">
      <PartyTopBar
        room={room}
        onLeave={party.leave}
        onBack={onBack}
        onRematch={room.hostId === me.id ? party.rematch : undefined}
      />

      <div className="ddz-layout">
        <div className="ddz-main">
          <section
            className="ddz-seats"
            data-testid="doudizhu-seats"
            aria-label="三个玩家座位"
          >
            {seats.map(({ player, position }) => (
              <PlayerSeat
                key={player.id}
                player={player}
                isMe={player.id === me.id}
                isTurn={!finished && currentTurnId === player.id}
                isLandlord={landlordId === player.id}
                roleText={
                  landlordId === player.id
                    ? "地主"
                    : landlordId
                      ? "农民"
                      : position
                }
                cardCount={handCounts[player.id] ?? 0}
                turnLabel={
                  player.id === me.id
                    ? "轮到你"
                    : phase === "bidding"
                      ? "叫牌中"
                      : "出牌中"
                }
              />
            ))}
          </section>

          <section
            className={`ddz-table ddz-table--${finished ? "ended" : phase}`}
            data-testid="doudizhu-table"
            aria-label="斗地主牌桌"
          >
            <div className="ddz-table-top">
              <span className="ddz-table-brand">
                <Icon name="crown" size={12} />
                斗地主 · 3 人
              </span>
              <span className="ddz-table-phase">{room.phaseLabel}</span>
            </div>

            <BottomCards phase={phase} cards={bottomCards} />

            {!doudizhu ? (
              <p className="ddz-sync">正在同步牌局…</p>
            ) : phase === "bidding" ? (
              <BiddingPanel
                currentName={turnPlayer?.name ?? null}
                isMyBid={isMyBid}
                bidPasses={bidPasses}
                onBid={party.bid}
              />
            ) : (
              <div className="ddz-table-center">
                <div
                  className={`ddz-turn${isMyTurn ? " is-me" : ""}${
                    finished ? " is-ended" : ""
                  }`}
                >
                  <span className="ddz-turn-dot" aria-hidden="true" />
                  <b>
                    {finished
                      ? "本局结束"
                      : isMyTurn
                        ? "轮到你出牌"
                        : turnPlayer
                          ? `轮到 ${turnPlayer.name} 出牌`
                          : "等待出牌"}
                  </b>
                  <span className="ddz-turn-note">
                    {finished
                      ? "手牌已亮出"
                      : lastPattern
                        ? "压不过可以不要"
                        : isMyTurn
                          ? "你先出牌"
                          : "新一轮领出"}
                  </span>
                </div>
                <LastPlay
                  phase={phase}
                  lastPlay={lastPlay}
                  lastPlayerName={lastPlayer?.name ?? null}
                  currentName={turnPlayer?.name ?? null}
                  isMyTurn={isMyTurn}
                  passCount={passCount}
                />
              </div>
            )}
          </section>

          {finished ? (
            <DoudizhuResult
              room={room}
              doudizhu={doudizhu}
              me={me}
              onLeave={party.leave}
            />
          ) : null}

          <section
            className="ddz-hand-panel"
            data-testid="doudizhu-hand"
            aria-label="我的手牌"
          >
            <header className="ddz-hand-head">
              <div className="ddz-hand-title">
                <h3>我的手牌</h3>
                <small>{hand.length} 张</small>
                {landlordId ? (
                  <span className="ddz-hand-role">
                    {landlordId === me.id ? "地主" : "农民"}
                  </span>
                ) : null}
              </div>
              <span className="ddz-hand-selection">
                已选 {selectedCards.length} 张
              </span>
            </header>

            <div className="ddz-hand-scroll">
              {hand.length > 0 ? (
                <div className="ddz-hand-cards">
                  {hand.map((card) => (
                    <HandCard
                      key={card.id}
                      card={card}
                      selected={selectedIds.includes(card.id)}
                      disabled={!canSelectCards}
                      onToggle={toggleCard}
                    />
                  ))}
                </div>
              ) : (
                <p className="ddz-hand-empty">
                  {finished ? "手牌已出完" : "正在发牌…"}
                </p>
              )}
            </div>

            <div className="ddz-hand-actions" data-testid="doudizhu-actions">
              <p className={`ddz-action-hint is-${actionTone}`}>{actionHint}</p>
              <div className="ddz-action-buttons">
                <button
                  type="button"
                  className="ghost-btn ddz-pass"
                  data-testid="doudizhu-pass"
                  onClick={handlePass}
                  disabled={!canPass}
                >
                  不要
                </button>
                <button
                  type="button"
                  className="primary-btn ddz-play"
                  data-testid="doudizhu-play"
                  onClick={handlePlay}
                  disabled={!canPlay}
                >
                  出牌
                </button>
              </div>
            </div>
          </section>
        </div>

        <aside className="ddz-side">
          <div className="ddz-chat">
            <PartyChat
              room={room}
              me={me}
              onSend={party.chat}
              placeholder={chatPlaceholder}
              title="牌桌聊天"
            />
          </div>
        </aside>
      </div>
    </div>
  );
}

export function DouDizhuGame({
  game,
  me,
  sendEvent,
  onNotice,
  onBackToHub,
}: DouDizhuGameProps) {
  const party = usePartyGame({ gameId: "doudizhu", sendEvent, onNotice });
  const room = party.room;

  if (!room || room.status === "waiting") {
    return (
      <div className="ddz-game ddz-game--lobby" data-testid="doudizhu-game">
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

  return (
    <DouDizhuTable
      room={room}
      me={me}
      party={party}
      onBack={onBackToHub}
    />
  );
}
