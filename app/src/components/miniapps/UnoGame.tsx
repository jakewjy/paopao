import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type {
  PartyPlayerView,
  PartyRoomView,
} from "../../../../shared/party.ts";
import type { UnoCard, UnoColor, UnoView } from "../../../../shared/uno.ts";
import {
  UNO_COLORS,
  UNO_COLOR_LABELS,
  isUnoWild,
  unoCanPlay,
  unoCardLabel,
} from "../../../../shared/uno.ts";
import type { User } from "../../types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import { PartyChat, PartyLobby, PartyTopBar } from "./partyShared.tsx";
import type { PartyController } from "./usePartyGame.ts";
import { usePartyGame } from "./usePartyGame.ts";
import "./uno.css";

type UnoCardSize = "normal" | "large" | "mini";

function unoCardGlyph(card: UnoCard): string {
  if (card.rank === "wild") return "W";
  if (card.rank === "wild4") return "+4";
  if (card.rank === "skip") return "⊘";
  if (card.rank === "reverse") return "⇄";
  if (card.rank === "draw2") return "+2";
  return String(card.rank);
}

function unoCardSub(card: UnoCard): string {
  if (card.rank === "wild" || card.rank === "wild4") return "万能";
  if (card.rank === "skip") return "跳过";
  if (card.rank === "reverse") return "反转";
  if (card.rank === "draw2") return "抽二";
  return "";
}

function cardClassNames(card: UnoCard, size: UnoCardSize): string {
  return `uno-card uno-card--${card.color}${
    size === "large" ? " uno-card--large" : ""
  }${size === "mini" ? " uno-card--mini" : ""}`;
}

/** 牌面只负责视觉，读屏名称交给外层按钮或容器。 */
function UnoCardFace({
  card,
  size = "normal",
}: {
  card: UnoCard;
  size?: UnoCardSize;
}) {
  const glyph = unoCardGlyph(card);
  const sub = unoCardSub(card);
  return (
    <span className={cardClassNames(card, size)} aria-hidden="true">
      <span className="uno-card-corner">
        <b>{glyph}</b>
      </span>
      <span className="uno-card-oval">
        <span className="uno-card-oval-inner">
          <b
            className={`uno-card-glyph${
              sub ? " uno-card-glyph--action" : ""
            }${glyph.length > 1 ? " uno-card-glyph--wide" : ""}`}
          >
            {glyph}
          </b>
          {sub ? <small className="uno-card-sub">{sub}</small> : null}
        </span>
      </span>
      <span className="uno-card-corner uno-card-corner--br">
        <b>{glyph}</b>
      </span>
    </span>
  );
}

function UnoSeat({
  player,
  count,
  isMe,
  isHost,
  isTurn,
  isWinner,
  finished,
}: {
  player: PartyPlayerView;
  count: number;
  isMe: boolean;
  isHost: boolean;
  isTurn: boolean;
  isWinner: boolean;
  finished: boolean;
}) {
  const status = isWinner
    ? "胜者"
    : !player.online
      ? "离线"
      : finished
        ? "本局结束"
        : isTurn
          ? isMe
            ? "轮到你"
            : "出牌中"
          : "等待";
  const stateClass = isWinner
    ? "uno-seat-state uno-seat-state--winner"
    : !player.online
      ? "uno-seat-state uno-seat-state--offline"
      : isTurn
        ? "uno-seat-state uno-seat-state--turn"
        : "uno-seat-state";

  return (
    <div
      className={`uno-seat${isMe ? " uno-seat--me" : ""}${
        isTurn ? " uno-seat--turn" : ""
      }${player.online ? "" : " uno-seat--offline"}${
        isWinner ? " uno-seat--winner" : ""
      }`}
      data-testid={`uno-seat-${player.id}`}
      data-turn={isTurn ? "true" : undefined}
    >
      <span className="uno-seat-avatar">
        <Avatar
          user={player}
          size={32}
          online={player.online}
          showMood={false}
        />
        {isHost ? (
          <span className="uno-seat-crown" title="房主">
            <Icon name="crown" size={10} />
          </span>
        ) : null}
      </span>
      <span className="uno-seat-info">
        <span className="uno-seat-name">
          <b title={player.name}>{player.name}</b>
          {isMe ? <em>我</em> : null}
        </span>
        <span className="uno-seat-meta">
          <span className={stateClass}>{status}</span>
        </span>
      </span>
      <span className="uno-seat-count" aria-label={`剩 ${count} 张牌`}>
        <b>{count}</b>
        <small>张</small>
      </span>
    </div>
  );
}

type UnoRankEntry = {
  player: PartyPlayerView;
  count: number;
  rank: number;
};

/** 胜者固定第一，其余按剩余手牌从少到多；同手牌数并列。 */
function rankUnoPlayers(
  players: PartyPlayerView[],
  handCounts: Record<string, number>,
  winnerId: string | null,
): UnoRankEntry[] {
  const scored = players.map((player) => {
    const count = handCounts[player.id] ?? 0;
    return {
      player,
      count,
      score: player.id === winnerId ? -1 : count,
    };
  });
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.player.name.localeCompare(b.player.name, "zh-Hans-CN"),
  );
  let previousScore: number | null = null;
  let previousRank = 0;
  return scored.map((entry, index) => {
    const rank = entry.score === previousScore ? previousRank : index + 1;
    previousScore = entry.score;
    previousRank = rank;
    return { player: entry.player, count: entry.count, rank };
  });
}

function UnoResult({
  room,
  uno,
  me,
  onLeave,
  onRematch,
}: {
  room: PartyRoomView;
  uno: UnoView | null;
  me: User;
  onLeave: () => void;
  onRematch?: () => void;
}) {
  const winnerId = uno?.winnerId ?? null;
  const winner =
    (winnerId
      ? room.players.find((player) => player.id === winnerId)
      : null) ?? null;
  const handCounts = uno?.handCounts ?? {};
  const revealed = uno?.revealedHands ?? null;
  const rankings = rankUnoPlayers(room.players, handCounts, winnerId);
  const myEntry = rankings.find((entry) => entry.player.id === me.id) ?? null;
  const myCards = revealed?.[me.id] ?? room.self.unoHand ?? [];
  const winnerCards = winnerId
    ? revealed?.[winnerId] ??
      (winnerId === me.id ? room.self.unoHand ?? [] : [])
    : [];
  const isWinner = winnerId === me.id;
  const topCard = uno?.topCard ?? null;
  const outcome = winnerId ? (isWinner ? "win" : "lose") : "neutral";
  const title =
    winnerId && winner
      ? isWinner
        ? "你赢下了本局！"
        : `${winner.name} 赢下本局`
      : room.winner ?? "本局结束";
  const myRankText = myEntry
    ? `我的名次：第 ${myEntry.rank} 名 · ${
        myEntry.count === 0 ? "手牌已出完" : `剩余 ${myEntry.count} 张`
      }`
    : "本局已结束，可以退出或等房主再开一局。";

  return (
    <section
      className={`uno-result uno-result--${outcome}`}
      data-testid="uno-result"
      aria-live="polite"
      aria-label="本局结算"
    >
      <div className="uno-result-hero">
        <span className="uno-result-icon">
          <Icon name={isWinner ? "trophy" : "flag"} size={22} />
        </span>
        <div className="uno-result-copy">
          <span className="uno-result-eyebrow">GAME OVER</span>
          <h3>{title}</h3>
          <p>{myRankText}</p>
          {winner ? (
            <p className="uno-result-sub">
              {isWinner
                ? "你率先出完手牌，UNO！"
                : `${winner.name} 率先出完了所有手牌。`}
            </p>
          ) : null}
        </div>
      </div>

      {winnerId ? (
        <div
          className="uno-result-ranks"
          data-testid="uno-result-ranks"
          aria-label="本局名次"
        >
          {rankings.map((entry) => {
            const isMe = entry.player.id === me.id;
            const won = entry.player.id === winnerId;
            return (
              <div
                className={`uno-rank-row${isMe ? " uno-rank-row--me" : ""}${
                  won ? " uno-rank-row--winner" : ""
                }`}
                key={entry.player.id}
              >
                <span className="uno-rank-no">{entry.rank}</span>
                <span className="uno-rank-name">
                  {won ? <Icon name="crown" size={11} /> : null}
                  <b>{entry.player.name}</b>
                  {isMe ? <em>我</em> : null}
                </span>
                <span className="uno-rank-count">
                  {entry.count === 0 ? "已出完" : `剩 ${entry.count} 张`}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="uno-result-note">{room.winner ?? "本局已经结束。"}</p>
      )}

      <div className="uno-result-hands">
        <div className="uno-result-hand">
          <header className="uno-result-hand-head">
            <b>胜者手牌</b>
            <small>{winner ? winner.name : "—"}</small>
          </header>
          <div className="uno-result-cards">
            {winnerCards.length > 0 ? (
              winnerCards.map((card) => (
                <UnoCardFace key={card.id} card={card} size="mini" />
              ))
            ) : topCard ? (
              <>
                <UnoCardFace card={topCard} size="mini" />
                <span className="uno-result-last">
                  最后一手 · {unoCardLabel(topCard)}
                </span>
              </>
            ) : (
              <span className="uno-result-empty">已出完所有手牌</span>
            )}
          </div>
        </div>

        <div className="uno-result-hand">
          <header className="uno-result-hand-head">
            <b>我的剩余手牌</b>
            <small>{me.name}</small>
          </header>
          <div className="uno-result-cards">
            {myCards.length > 0 ? (
              myCards.map((card) => (
                <UnoCardFace key={card.id} card={card} size="mini" />
              ))
            ) : (
              <span className="uno-result-empty">
                {isWinner ? "你已出完所有手牌" : "没有剩余手牌"}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="uno-result-actions">
        {onRematch ? (
          <button
            type="button"
            className="primary-btn uno-result-rematch"
            data-testid="uno-result-rematch"
            onClick={onRematch}
          >
            <Icon name="refresh" size={15} />
            再来一局
          </button>
        ) : null}
        <button
          type="button"
          className="ghost-btn uno-result-exit"
          data-testid="uno-result-exit"
          onClick={onLeave}
        >
          <Icon name="back" size={15} />
          退出房间
        </button>
      </div>
    </section>
  );
}

function UnoTable({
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
  const uno = room.uno;
  const finished = room.status === "finished" || uno?.phase === "ended";
  const topCard = uno?.topCard ?? null;
  const currentColor = uno?.currentColor ?? null;
  const fallbackColor =
    topCard && topCard.color !== "wild" ? topCard.color : null;
  const activeColor: UnoColor | null = currentColor ?? fallbackColor;
  const displayColor: UnoColor | null = currentColor ?? fallbackColor;
  const isMyTurn =
    !finished &&
    uno !== null &&
    uno.phase === "playing" &&
    uno.currentTurnId === me.id;
  const direction = uno?.direction ?? 1;
  const hand = room.self.unoHand ?? [];
  const handCounts = uno?.handCounts ?? {};
  const turnPlayer =
    (uno?.currentTurnId
      ? room.players.find((player) => player.id === uno.currentTurnId)
      : null) ?? null;
  const mePlayer =
    room.players.find((player) => player.id === me.id) ?? null;
  const winnerId = uno?.winnerId ?? null;

  const [pendingWild, setPendingWild] = useState<UnoCard | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const canPlayCard = (card: UnoCard): boolean => {
    if (finished || !isMyTurn || !topCard || !activeColor) return false;
    return unoCanPlay(card, activeColor, topCard);
  };

  const playableCount = hand.filter(canPlayCard).length;

  // 手牌变化、回合易主或牌局结束时，关掉过期的换色面板。
  useEffect(() => {
    if (!pendingWild) return;
    const stillInHand = hand.some((card) => card.id === pendingWild.id);
    if (!isMyTurn || !stillInHand) setPendingWild(null);
  }, [pendingWild, isMyTurn, hand]);

  // 键盘用户可以立刻在四个颜色里选择，Esc 取消。
  useEffect(() => {
    if (!pendingWild) return;
    pickerRef.current
      ?.querySelector<HTMLButtonElement>(".uno-color-btn")
      ?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPendingWild(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingWild]);

  const playCard = (card: UnoCard) => {
    if (!canPlayCard(card)) return;
    if (isUnoWild(card)) {
      setPendingWild(card);
      return;
    }
    party.unoPlay(card.id);
  };

  const chooseColor = (color: UnoColor) => {
    if (!pendingWild) return;
    party.unoPlay(pendingWild.id, color);
    setPendingWild(null);
  };

  const shoutUno = () => {
    if (finished) return;
    party.chat("UNO!");
  };

  let handHint = "";
  let handHintClass = "uno-hand-hint";
  if (finished) {
    handHint = "本局结束，看看上面的结算结果。";
  } else if (!uno) {
    handHint = "正在同步牌局…";
  } else if (!isMyTurn) {
    handHint = turnPlayer
      ? `轮到 ${turnPlayer.name} 出牌，等一手。`
      : "等待其他玩家出牌。";
  } else if (!topCard || !activeColor) {
    handHint = "正在同步弃牌堆…";
  } else if (playableCount === 0) {
    handHint = "手里没有能出的牌，点「摸一张」换一张。";
    handHintClass += " uno-hand-hint--warn";
  } else {
    handHint = `轮到你出牌 · 有 ${playableCount} 张可出，点手牌直接打出。`;
    handHintClass += " uno-hand-hint--turn";
  }

  const chatPlaceholder = finished
    ? "本局结束，聊聊刚才的牌…"
    : isMyTurn
      ? "轮到你出牌，说点什么…"
      : "等对手出牌，聊两句…";

  return (
    <div
      className={`uno-game${finished ? " uno-game--finished" : ""}`}
      data-testid="uno-game"
    >
      <PartyTopBar
        room={room}
        onLeave={party.leave}
        onBack={onBack}
        onRematch={
          room.hostId === me.id ? party.rematch : undefined
        }
      />

      <div className="uno-layout">
        <div className="uno-main">
          <section
            className="uno-players"
            data-testid="uno-players"
            aria-label={`${room.players.length} 个玩家座位`}
          >
            {room.players.map((player) => (
              <UnoSeat
                key={player.id}
                player={player}
                count={handCounts[player.id] ?? 0}
                isMe={player.id === me.id}
                isHost={player.id === room.hostId}
                isTurn={!finished && uno?.currentTurnId === player.id}
                isWinner={!finished ? false : winnerId === player.id}
                finished={finished}
              />
            ))}
          </section>

          <section
            className={`uno-table${
              finished ? " uno-table--ended" : ""
            }`}
            data-testid="uno-table"
            aria-label="UNO 牌桌"
          >
            <div className="uno-table-top">
              <span className="uno-table-brand">
                <i className="uno-brand-dot" aria-hidden="true" />
                UNO · 色彩牌
              </span>
              <span className="uno-table-phase">{room.phaseLabel}</span>
            </div>

            <div className="uno-table-center">
              <div
                className="uno-discard"
                data-testid="uno-discard"
                aria-label={`弃牌堆，顶牌${
                  topCard ? unoCardLabel(topCard) : "暂无"
                }`}
              >
                <span className="uno-pile-label">弃牌堆</span>
                {topCard ? (
                  <span
                    className="uno-discard-card"
                    role="img"
                    aria-label={`弃牌堆顶牌：${unoCardLabel(topCard)}`}
                  >
                    <UnoCardFace card={topCard} size="large" />
                  </span>
                ) : (
                  <span className="uno-card-empty">等待发牌</span>
                )}
                <span className="uno-pile-count">
                  {uno?.discardCount ?? 0} 张已出
                </span>
              </div>

              <div className="uno-table-info">
                <div className="uno-status-pills">
                  <span
                    className={`uno-color-pill${
                      displayColor
                        ? ` uno-color-pill--${displayColor}`
                        : ""
                    }`}
                  >
                    <i
                      className={`uno-color-dot${
                        displayColor
                          ? ` uno-color-dot--${displayColor}`
                          : " uno-color-dot--none"
                      }`}
                      aria-hidden="true"
                    />
                    当前颜色
                    <b>
                      {displayColor
                        ? UNO_COLOR_LABELS[displayColor]
                        : "未定"}
                    </b>
                  </span>
                  <span
                    className="uno-direction-pill"
                    title={`出牌方向：${
                      direction === 1 ? "顺时针" : "逆时针"
                    }`}
                  >
                    <b aria-hidden="true">
                      {direction === 1 ? "↻" : "↺"}
                    </b>
                    {direction === 1 ? "顺时针" : "逆时针"}
                  </span>
                </div>

                <div
                  className={`uno-turn-call${
                    isMyTurn ? " uno-turn-call--me" : ""
                  }`}
                  aria-live="polite"
                >
                  <span className="uno-turn-dot" aria-hidden="true" />
                  <b>
                    {finished
                      ? "本局结束"
                      : isMyTurn
                        ? "轮到你出牌"
                        : turnPlayer
                          ? `轮到 ${turnPlayer.name} 出牌`
                          : "等待其他玩家"}
                  </b>
                  <small>
                    {finished
                      ? "查看结算"
                      : isMyTurn
                        ? "点手牌出牌"
                        : "等待中"}
                  </small>
                </div>

                <div className="uno-table-foot">
                  <span className="uno-deck-left">
                    <span className="uno-deck-stack" aria-hidden="true">
                      <i />
                    </span>
                    牌堆剩余 <b>{uno?.deckCount ?? 0}</b> 张
                  </span>
                  <span className="uno-last-action">
                    上一条 · {uno?.lastAction ?? "等待同步"}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {finished ? (
            <UnoResult
              room={room}
              uno={uno}
              me={me}
              onLeave={party.leave}
              onRematch={
                room.hostId === me.id ? party.rematch : undefined
              }
            />
          ) : null}

          <section
            className="uno-hand"
            data-testid="uno-hand"
            aria-label="我的手牌"
          >
            <header className="uno-hand-head">
              <div className="uno-hand-identity">
                <span className="uno-hand-avatar">
                  <Avatar
                    user={mePlayer ?? me}
                    size={34}
                    online={mePlayer?.online ?? true}
                    showMood={false}
                  />
                </span>
                <span className="uno-hand-title">
                  <strong>
                    {me.name}
                    <em>我</em>
                  </strong>
                  <small>
                    {isMyTurn
                      ? "轮到你出牌"
                      : finished
                        ? "本局结束"
                        : turnPlayer
                          ? `等待 ${turnPlayer.name}`
                          : "等待同步"}{" "}
                    · 剩 {hand.length} 张
                  </small>
                </span>
              </div>
              <div className="uno-hand-buttons">
                <button
                  type="button"
                  className={`uno-shout-btn${
                    hand.length === 1 && !finished
                      ? " uno-shout-btn--hot"
                      : ""
                  }`}
                  onClick={shoutUno}
                  disabled={finished}
                  title="在牌桌聊天里喊 UNO"
                  aria-label="在牌桌聊天里喊 UNO"
                >
                  UNO!
                </button>
                <button
                  type="button"
                  className="primary-btn uno-draw-btn"
                  data-testid="uno-draw"
                  onClick={party.unoDraw}
                  disabled={!isMyTurn}
                  title={
                    isMyTurn
                      ? "摸一张牌，然后轮到下家"
                      : "只有轮到你时才能摸牌"
                  }
                >
                  <Icon name="plus" size={15} />
                  摸一张
                </button>
              </div>
            </header>

            <div className="uno-hand-scroll">
              {hand.length > 0 ? (
                <div className="uno-hand-cards">
                  {hand.map((card, index) => {
                    const playable = canPlayCard(card);
                    const middle = (hand.length - 1) / 2;
                    const tilt =
                      hand.length > 1
                        ? Math.max(
                            -7,
                            Math.min(7, (index - middle) * 1.35),
                          )
                        : 0;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        className={`uno-hand-card${
                          playable
                            ? " uno-hand-card--playable"
                            : " uno-hand-card--blocked"
                        }`}
                        style={
                          {
                            "--uno-tilt": `${tilt.toFixed(2)}deg`,
                          } as CSSProperties
                        }
                        data-card-id={card.id}
                        data-testid={`uno-card-${card.id}`}
                        aria-label={`${unoCardLabel(card)}${
                          playable
                            ? card.color === "wild"
                              ? "，选择颜色后出牌"
                              : "，点击出牌"
                            : "，现在不能出"
                        }`}
                        title={`${unoCardLabel(card)}${
                          playable
                            ? card.color === "wild"
                              ? " · 选择颜色"
                              : " · 点击出牌"
                            : ""
                        }`}
                        disabled={!playable}
                        onClick={() => playCard(card)}
                      >
                        <UnoCardFace card={card} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="uno-hand-empty">
                  {finished ? "手牌已经出完，UNO！" : "正在发牌…"}
                </p>
              )}
            </div>

            <p className={handHintClass} aria-live="polite">
              {handHint}
            </p>
          </section>
        </div>

        <aside className="uno-side">
          <div className="uno-chat">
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

      {pendingWild ? (
        <div
          className="uno-picker-backdrop"
          onClick={() => setPendingWild(null)}
        >
          <div
            className="uno-color-picker"
            data-testid="uno-color-picker"
            role="dialog"
            aria-modal="true"
            aria-label="选择万能牌颜色"
            ref={pickerRef}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="uno-picker-head">
              <span className="uno-picker-preview">
                <UnoCardFace card={pendingWild} size="mini" />
              </span>
              <div className="uno-picker-copy">
                <span className="uno-picker-eyebrow">WILD CARD</span>
                <h3>选择新颜色</h3>
                <p>
                  {unoCardLabel(pendingWild)} · 选一个颜色继续
                </p>
              </div>
            </header>
            <div
              className="uno-color-options"
              role="group"
              aria-label="颜色选项"
            >
              {UNO_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`uno-color-btn uno-color-btn--${color}`}
                  data-color={color}
                  onClick={() => chooseColor(color)}
                  aria-label={`选择${UNO_COLOR_LABELS[color]}色`}
                >
                  <span className="uno-color-swatch" aria-hidden="true" />
                  <b>{UNO_COLOR_LABELS[color]}色</b>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="ghost-btn uno-picker-cancel"
              onClick={() => setPendingWild(null)}
            >
              取消
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function UnoGame({
  game,
  me,
  sendEvent,
  onNotice,
  onBackToHub,
}: MiniGameProps) {
  const party = usePartyGame({ gameId: "uno", sendEvent, onNotice });
  const room = party.room;

  if (!room || room.status === "waiting") {
    return (
      <div className="uno-game uno-game--lobby" data-testid="uno-game">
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
    <UnoTable
      room={room}
      me={me}
      party={party}
      onBack={onBackToHub}
    />
  );
}
