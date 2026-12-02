import { useCallback, useEffect, useRef, useState } from "react";
import "./tablecards.css";
import type { MiniGameProps } from "./types.ts";

type Suit = "spade" | "heart" | "diamond" | "club";
type Rank =
  | "A"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "10"
  | "J"
  | "Q"
  | "K";

type Card = {
  id: string;
  suit: Suit;
  rank: Rank;
};

type Phase = "idle" | "player" | "dealer" | "settled";
type Outcome = "win" | "loss" | "draw";

type LocalStats = {
  /** 本机见过的最高余额。 */
  best: number;
  /** 本机累计赢下的手数。 */
  wins: number;
};

type Settlement = {
  outcome: Outcome;
  title: string;
  reason: string;
  /** 本局净输赢（不含退回的本金时可能为负）。 */
  delta: number;
  /** 结算后的余额，也是上报的 score。 */
  balance: number;
  stake: number;
  playerTotal: number;
  dealerTotal: number;
  playerNatural: boolean;
  dealerNatural: boolean;
};

type GameState = {
  phase: Phase;
  /** 每手递增，防止异步庄家补牌把上一手的结果算到新一手上。 */
  handId: number;
  round: number;
  balance: number;
  /** 下一手准备下的注。 */
  bet: number;
  /** 当前这一手实际压上的筹码（双倍后会翻倍）。 */
  stake: number;
  deck: Card[];
  player: Card[];
  dealer: Card[];
  /** 庄家已经翻开的张数；1 表示暗牌还没揭。 */
  dealerShown: number;
  doubled: boolean;
  settlement: Settlement | null;
  message: string;
};

const SUITS: Record<
  Suit,
  { symbol: string; label: string; red: boolean }
> = {
  spade: { symbol: "♠", label: "黑桃", red: false },
  heart: { symbol: "♥", label: "红桃", red: true },
  diamond: { symbol: "♦", label: "方块", red: true },
  club: { symbol: "♣", label: "梅花", red: false },
};

const SUIT_ORDER: readonly Suit[] = ["spade", "heart", "diamond", "club"];

const RANKS: readonly Rank[] = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
];

const START_BALANCE = 1000;
const MIN_BET = 10;
const DEFAULT_BET = 50;
const BET_OPTIONS = [10, 20, 50, 100] as const;
const LOCAL_KEY = "paopao-blackjack-stats";
const EMPTY_STATS: LocalStats = { best: 0, wins: 0 };

function shuffle<T>(items: T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}

function createDeck(): Card[] {
  const cards: Card[] = [];
  for (const suit of SUIT_ORDER) {
    for (const rank of RANKS) {
      cards.push({ id: `${suit}-${rank}`, suit, rank });
    }
  }
  return shuffle(cards);
}

function cardValue(rank: Rank): number {
  if (rank === "A") return 11;
  if (rank === "K" || rank === "Q" || rank === "J") return 10;
  return Number(rank);
}

/** A 先按 11 算，超过 21 再逐张降成 1。 */
function handTotal(cards: Card[]): number {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    if (card.rank === "A") {
      aces += 1;
      total += 11;
    } else {
      total += cardValue(card.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

function isNatural(cards: Card[]): boolean {
  return cards.length === 2 && handTotal(cards) === 21;
}

function emptyGame(): GameState {
  return {
    phase: "idle",
    handId: 0,
    round: 0,
    balance: START_BALANCE,
    bet: DEFAULT_BET,
    stake: 0,
    deck: [],
    player: [],
    dealer: [],
    dealerShown: 0,
    doubled: false,
    settlement: null,
    message: "选好下注，点「开始游戏」入座",
  };
}

function readLocalStats(): LocalStats {
  if (typeof window === "undefined") return EMPTY_STATS;
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return EMPTY_STATS;
    const parsed = JSON.parse(raw) as Partial<LocalStats>;
    return {
      best: Math.max(0, Math.floor(Number(parsed.best) || 0)),
      wins: Math.max(0, Math.floor(Number(parsed.wins) || 0)),
    };
  } catch {
    return EMPTY_STATS;
  }
}

function saveLocalStats(stats: LocalStats) {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(stats));
  } catch {
    // 隐私模式或存储配额不足时静默失败，游戏本身不受影响。
  }
}

/** 结算后如果余额已经不够当前下注，自动降到买得起的最大筹码。 */
function affordableBet(balance: number, current: number): number {
  if (current <= balance) return current;
  for (let index = BET_OPTIONS.length - 1; index >= 0; index -= 1) {
    if (BET_OPTIONS[index] <= balance) return BET_OPTIONS[index];
  }
  return current;
}

/**
 * 从「玩家已经停牌 / 爆牌 / 双倍」的时刻算完整手：
 * 不爆牌且双方都没有黑杰克时，庄家一直补到 17 点。
 */
function resolveRound(
  base: GameState,
  args: {
    player: Card[];
    dealer: Card[];
    deck: Card[];
    stake: number;
    balance: number;
    doubled: boolean;
    playerBust: boolean;
  },
): GameState {
  const player = args.player;
  const deck = args.deck.slice();
  const dealer = args.dealer.slice();
  const playerTotal = handTotal(player);
  const playerNatural = isNatural(player);
  const dealerNatural = isNatural(dealer);
  const needsDealerPlay =
    !args.playerBust && !playerNatural && !dealerNatural;

  if (needsDealerPlay) {
    while (handTotal(dealer) < 17 && deck.length > 0) {
      const card = deck.pop();
      if (!card) break;
      dealer.push(card);
    }
  }

  const dealerTotal = handTotal(dealer);
  let outcome: Outcome;
  let reason: string;
  let payout: number;

  if (playerTotal > 21) {
    outcome = "loss";
    reason = "你爆牌了，庄家不用补牌";
    payout = 0;
  } else if (playerNatural && dealerNatural) {
    outcome = "draw";
    reason = "双方都是黑杰克，退回下注";
    payout = args.stake;
  } else if (playerNatural) {
    outcome = "win";
    reason = "黑杰克！按 3:2 赔付";
    payout = Math.round(args.stake * 2.5);
  } else if (dealerNatural) {
    outcome = "loss";
    reason = "庄家拿到黑杰克";
    payout = 0;
  } else if (dealerTotal > 21) {
    outcome = "win";
    reason = "庄家爆牌，你赢下这一手";
    payout = args.stake * 2;
  } else if (playerTotal > dealerTotal) {
    outcome = "win";
    reason = "你的点数更高，1:1 赔付";
    payout = args.stake * 2;
  } else if (playerTotal < dealerTotal) {
    outcome = "loss";
    reason = "庄家点数更高";
    payout = 0;
  } else {
    outcome = "draw";
    reason = "点数相同，退回下注";
    payout = args.stake;
  }

  const title =
    outcome === "win"
      ? playerNatural
        ? "黑杰克！"
        : "你赢了"
      : outcome === "loss"
        ? "你输了"
        : "平局";

  const settlement: Settlement = {
    outcome,
    title,
    reason,
    delta: payout - args.stake,
    balance: args.balance + payout,
    stake: args.stake,
    playerTotal,
    dealerTotal,
    playerNatural,
    dealerNatural,
  };

  return {
    ...base,
    phase: "dealer",
    balance: args.balance,
    stake: args.stake,
    deck,
    player,
    dealer,
    dealerShown: 1,
    doubled: args.doubled,
    settlement,
    message: needsDealerPlay ? "庄家补牌中…" : reason,
  };
}

function PlayingCard({ card }: { card: Card }) {
  const suit = SUITS[card.suit];
  const face = card.rank === "J" || card.rank === "Q" || card.rank === "K";
  return (
    <div
      className={`tc-card ${suit.red ? "tc-card-red" : "tc-card-black"}`}
      role="img"
      aria-label={`${suit.label}${card.rank}`}
    >
      <span className="tc-card-corner tc-card-corner-top" aria-hidden="true">
        <b>{card.rank}</b>
        <i>{suit.symbol}</i>
      </span>
      <span className="tc-card-center" aria-hidden="true">
        {face ? card.rank : suit.symbol}
      </span>
      <span className="tc-card-corner tc-card-corner-bottom" aria-hidden="true">
        <b>{card.rank}</b>
        <i>{suit.symbol}</i>
      </span>
    </div>
  );
}

function CardBack() {
  return (
    <div className="tc-card tc-card-back" role="img" aria-label="暗牌">
      <span className="tc-card-back-mark" aria-hidden="true">
        ♠
      </span>
    </div>
  );
}

export function BlackjackGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [state, setState] = useState<GameState>(() => emptyGame());
  const [localStats, setLocalStats] = useState<LocalStats>(readLocalStats);

  const gameRef = useRef<GameState>(state);
  const localStatsRef = useRef<LocalStats>(localStats);
  const startedAtRef = useRef<number | null>(null);
  const reportedHandRef = useRef<number | null>(null);
  const propsRef = useRef({
    gameId: game.id,
    variant,
    onResult,
    onNotice,
  });

  gameRef.current = state;
  localStatsRef.current = localStats;
  propsRef.current = { gameId: game.id, variant, onResult, onNotice };

  const commit = useCallback((next: GameState) => {
    gameRef.current = next;
    setState(next);
  }, []);

  /** 庄家翻完最后一张牌后，落余额、写 localStorage、上报战绩。 */
  const finishSettlement = useCallback(
    (snapshot: GameState) => {
      const current = gameRef.current;
      if (
        current.phase !== "dealer" ||
        current.handId !== snapshot.handId ||
        !snapshot.settlement
      ) {
        return;
      }
      if (reportedHandRef.current === snapshot.handId) return;
      reportedHandRef.current = snapshot.handId;

      const settlement = snapshot.settlement;
      const nextStats: LocalStats = {
        best: Math.max(localStatsRef.current.best, settlement.balance),
        wins:
          localStatsRef.current.wins + (settlement.outcome === "win" ? 1 : 0),
      };
      localStatsRef.current = nextStats;
      setLocalStats(nextStats);
      saveLocalStats(nextStats);

      const finals: GameState = {
        ...current,
        phase: "settled",
        balance: settlement.balance,
        bet: affordableBet(settlement.balance, current.bet),
        dealerShown: current.dealer.length,
        settlement,
        message: settlement.title,
      };
      commit(finals);

      const durationMs =
        startedAtRef.current === null
          ? 0
          : Math.max(0, Date.now() - startedAtRef.current);
      const props = propsRef.current;
      props.onResult({
        gameId: props.gameId,
        variant: props.variant,
        mode: "solo",
        result: settlement.outcome,
        score: settlement.balance,
        durationMs,
        detail: `你 ${settlement.playerTotal} : 庄家 ${settlement.dealerTotal} · 注 ${settlement.stake} · 余额 ${settlement.balance}`,
      });
      props.onNotice(
        `${settlement.title} · ${settlement.delta >= 0 ? "+" : ""}${settlement.delta} 筹码 · 余额 ${settlement.balance}`,
      );
    },
    [commit],
  );

  const deal = useCallback(() => {
    const current = gameRef.current;
    if (current.phase === "player" || current.phase === "dealer") return;
    const stake = Math.min(current.bet, current.balance);
    if (stake < MIN_BET) return;

    const deck = createDeck();
    const player: Card[] = [];
    const dealer: Card[] = [];
    for (let index = 0; index < 2; index += 1) {
      const playerCard = deck.pop();
      const dealerCard = deck.pop();
      if (!playerCard || !dealerCard) return;
      player.push(playerCard);
      dealer.push(dealerCard);
    }

    const balance = current.balance - stake;
    const next: GameState = {
      ...current,
      phase: "player",
      handId: current.handId + 1,
      round: current.round + 1,
      balance,
      stake,
      deck,
      player,
      dealer,
      dealerShown: 1,
      doubled: false,
      settlement: null,
      message: "要牌、停牌，或在首两张时双倍",
    };

    startedAtRef.current = Date.now();
    reportedHandRef.current = null;

    // 双方任一黑杰克都立刻亮牌结算，避免玩家在必输的局面继续加注。
    if (isNatural(player) || isNatural(dealer)) {
      commit(
        resolveRound(next, {
          player,
          dealer,
          deck,
          stake,
          balance,
          doubled: false,
          playerBust: false,
        }),
      );
      return;
    }
    commit(next);
  }, [commit]);

  const hit = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "player") return;
    if (handTotal(current.player) >= 21) return;

    const deck = current.deck.slice();
    const card = deck.pop();
    if (!card) return;
    const player = [...current.player, card];
    const total = handTotal(player);
    const message = `要到 ${SUITS[card.suit].label}${card.rank} · 当前 ${total} 点`;

    if (total > 21) {
      commit(
        resolveRound(
          { ...current, deck, player, message },
          {
            player,
            dealer: current.dealer,
            deck,
            stake: current.stake,
            balance: current.balance,
            doubled: current.doubled,
            playerBust: true,
          },
        ),
      );
      return;
    }
    commit({ ...current, deck, player, message });
  }, [commit]);

  const stand = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "player") return;
    commit(
      resolveRound(
        { ...current, message: "你停牌了，庄家补牌中…" },
        {
          player: current.player,
          dealer: current.dealer,
          deck: current.deck,
          stake: current.stake,
          balance: current.balance,
          doubled: current.doubled,
          playerBust: false,
        },
      ),
    );
  }, [commit]);

  const doubleDown = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "player") return;
    if (current.player.length !== 2) return;
    if (current.balance < current.stake) return;

    const deck = current.deck.slice();
    const card = deck.pop();
    if (!card) return;
    const player = [...current.player, card];
    const stake = current.stake * 2;
    const balance = current.balance - current.stake;
    const busted = handTotal(player) > 21;
    const base: GameState = {
      ...current,
      deck,
      player,
      stake,
      balance,
      doubled: true,
      message: `双倍下注 · 压上 ${stake} 筹码`,
    };

    commit(
      resolveRound(base, {
        player,
        dealer: current.dealer,
        deck,
        stake,
        balance,
        doubled: true,
        playerBust: busted,
      }),
    );
  }, [commit]);

  const resetToIdle = useCallback(() => {
    const current = gameRef.current;
    commit({
      ...emptyGame(),
      handId: current.handId + 1,
      bet: affordableBet(START_BALANCE, current.bet),
      message: "新牌局：1000 初始筹码，选好下注再开始",
    });
    startedAtRef.current = null;
    reportedHandRef.current = null;
  }, [commit]);

  const chooseBet = useCallback(
    (value: number) => {
      const current = gameRef.current;
      if (current.phase === "player" || current.phase === "dealer") return;
      if (value > current.balance) return;
      commit({ ...current, bet: value });
    },
    [commit],
  );

  // 庄家按张翻牌：先揭暗牌，再逐张补到 17 点，最后才弹结算。
  useEffect(() => {
    if (state.phase !== "dealer" || !state.settlement) return;
    const handId = state.handId;

    if (state.dealerShown < state.dealer.length) {
      const timer = window.setTimeout(() => {
        const current = gameRef.current;
        if (current.phase !== "dealer" || current.handId !== handId) return;
        commit({
          ...current,
          dealerShown: Math.min(
            current.dealerShown + 1,
            current.dealer.length,
          ),
        });
      }, 520);
      return () => window.clearTimeout(timer);
    }

    const timer = window.setTimeout(() => {
      const current = gameRef.current;
      if (current.phase === "dealer" && current.handId === handId) {
        finishSettlement(current);
      }
    }, 460);
    return () => window.clearTimeout(timer);
  }, [
    commit,
    finishSettlement,
    state.dealer.length,
    state.dealerShown,
    state.handId,
    state.phase,
    state.settlement,
  ]);

  // 键盘：H 要牌、S 停牌、D 双倍，Enter 开始 / 下一局。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "BUTTON" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const key = event.key.toLowerCase();
      if (key === "h") {
        event.preventDefault();
        hit();
        return;
      }
      if (key === "s") {
        event.preventDefault();
        stand();
        return;
      }
      if (key === "d") {
        event.preventDefault();
        doubleDown();
        return;
      }
      if (key === "enter") {
        const phase = gameRef.current.phase;
        if (phase === "idle" || phase === "settled") {
          event.preventDefault();
          deal();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deal, doubleDown, hit, stand]);

  const activeHand = state.phase === "player" || state.phase === "dealer";
  const shownBet = activeHand
    ? state.stake
    : Math.min(state.bet, state.balance);
  const playerTotal = handTotal(state.player);
  const dealerVisible =
    state.phase === "player"
      ? state.dealer.slice(0, 1)
      : state.dealer.slice(
          0,
          state.phase === "dealer" ? state.dealerShown : state.dealer.length,
        );
  const dealerHidden =
    state.phase === "player" ||
    (state.phase === "dealer" && state.dealerShown < state.dealer.length);

  const dealerValue =
    state.dealer.length === 0
      ? "—"
      : state.phase === "player"
        ? `${handTotal(state.dealer.slice(0, 1))} + ?`
        : state.phase === "dealer" && dealerHidden
          ? `${handTotal(dealerVisible)} + ?`
          : String(handTotal(dealerVisible));

  const playerValue =
    state.player.length === 0
      ? "—"
      : `${playerTotal}${playerTotal > 21 ? " 爆牌" : isNatural(state.player) ? " 黑杰克" : ""}`;

  const canHit =
    state.phase === "player" && handTotal(state.player) < 21;
  const canStand = state.phase === "player";
  const canDouble =
    state.phase === "player" &&
    state.player.length === 2 &&
    state.balance >= state.stake;

  const statWins = stat?.wins ?? 0;
  const statBest = stat?.bestScore ?? 0;
  const bestBalance = Math.max(
    statBest,
    localStats.best,
    state.balance + (activeHand ? state.stake : 0),
  );
  const totalWins = Math.max(statWins, localStats.wins);

  const settlement = state.settlement;
  const resultTitle = settlement?.title ?? "";

  return (
    <div className="tc-game tc-blackjack" data-testid="blackjack-game">
      <div className="tc-top">
        <div className="tc-hud" aria-label="牌局信息">
          <span className="tc-hud-item tc-hud-accent">
            <small>余额</small>
            <b>{state.balance}</b>
          </span>
          <span className="tc-hud-item">
            <small>本轮下注</small>
            <b>{shownBet}</b>
          </span>
          <span className="tc-hud-item">
            <small>局数</small>
            <b>{state.round}</b>
          </span>
          <span className="tc-hud-item">
            <small>胜场</small>
            <b>{totalWins}</b>
          </span>
        </div>
        <div className="tc-top-actions">
          <button
            type="button"
            className="tc-btn tc-btn-ghost tc-btn-top"
            data-testid="blackjack-restart"
            onClick={resetToIdle}
            aria-label="重新开始，补满 1000 筹码"
          >
            重开
          </button>
        </div>
      </div>

      <section
        className="tc-table tc-bj-table"
        data-testid="blackjack-board"
        aria-label="21 点牌桌"
      >
        <div className="tc-bj-zone">
          <div className="tc-zone-head">
            <span className="tc-zone-name">
              庄家 <em>DEALER</em>
            </span>
            <span className="tc-value">{dealerValue}</span>
          </div>
          <div className="tc-hand" data-testid="blackjack-dealer">
            {dealerVisible.map((card) => (
              <PlayingCard key={card.id} card={card} />
            ))}
            {dealerHidden ? <CardBack /> : null}
            {state.dealer.length === 0 ? (
              <span className="tc-empty">等待发牌</span>
            ) : null}
          </div>
        </div>

        <div className="tc-bj-center">
          <span className="tc-table-chip">
            牌堆{" "}
            <b>
              {state.phase === "idle" ? "52" : state.deck.length} 张
            </b>
          </span>
          <p className="tc-message" aria-live="polite">
            {state.message}
          </p>
          <span className="tc-table-chip">
            本轮下注 <b>{activeHand ? state.stake : shownBet}</b>
          </span>
        </div>

        <div className="tc-bj-zone">
          <div className="tc-hand" data-testid="blackjack-hand">
            {state.player.map((card) => (
              <PlayingCard key={card.id} card={card} />
            ))}
            {state.player.length === 0 ? (
              <span className="tc-empty">等待发牌</span>
            ) : null}
          </div>
          <div className="tc-zone-head">
            <span className="tc-zone-name">
              你 <em>PLAYER</em>
            </span>
            <span
              className={`tc-value${playerTotal > 21 ? " bust" : isNatural(state.player) ? " natural" : ""}`}
            >
              {playerValue}
            </span>
          </div>
        </div>

        {state.phase === "idle" ? (
          <div className="tc-overlay" role="dialog" aria-label="开始 21 点">
            <div className="tc-overlay-card">
              <span className="tc-overlay-kicker">BLACKJACK · 21 点</span>
              <b className="tc-overlay-title">坐庄对赌，别超过 21</b>
              <ul className="tc-rules">
                <li>标准 52 张牌，你与庄家各起两张；A 算 1 或 11。</li>
                <li>要牌、停牌；首两张可以双倍下注，只补一张牌。</li>
                <li>庄家 17 点停牌；爆牌即输，同点退回下注。</li>
                <li>黑杰克按 3:2 赔付，初始筹码 {START_BALANCE}。</li>
              </ul>
              <p className="tc-start-meta">
                本机最高余额 {bestBalance} · 累计胜场 {totalWins}
              </p>
              <div className="tc-overlay-actions">
                <button
                  type="button"
                  className="tc-btn tc-btn-primary"
                  data-testid="blackjack-start"
                  onClick={deal}
                  disabled={state.balance < MIN_BET}
                >
                  {state.balance < MIN_BET ? "筹码不足" : "开始游戏"}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {state.phase === "settled" && settlement ? (
          <div
            className="tc-overlay"
            role="dialog"
            aria-label={`本局结算：${resultTitle}`}
          >
            <div className="tc-overlay-card">
              <span className={`tc-outcome-icon ${settlement.outcome}`}>
                {settlement.outcome === "win"
                  ? "♠"
                  : settlement.outcome === "loss"
                    ? "♣"
                    : "="}
              </span>
              <b
                className={`tc-outcome ${settlement.outcome}`}
                data-testid="blackjack-result"
                data-result={settlement.outcome}
              >
                {resultTitle}
              </b>
              <p className="tc-outcome-reason">{settlement.reason}</p>
              <div className="tc-settle-compare">
                <span>
                  你
                  <b>{settlement.playerTotal}</b>
                </span>
                <em>VS</em>
                <span>
                  庄家
                  <b>{settlement.dealerTotal}</b>
                </span>
              </div>
              <div className="tc-settle-row">
                <span>
                  本局{" "}
                  <b className={settlement.delta >= 0 ? "up" : "down"}>
                    {settlement.delta >= 0 ? "+" : ""}
                    {settlement.delta}
                  </b>
                </span>
                <span>
                  余额 <b>{settlement.balance}</b>
                </span>
              </div>
              <div className="tc-overlay-actions">
                <button
                  type="button"
                  className="tc-btn tc-btn-primary"
                  data-testid="blackjack-next"
                  onClick={deal}
                  disabled={settlement.balance < MIN_BET}
                >
                  下一局
                </button>
                <button
                  type="button"
                  className="tc-btn"
                  onClick={resetToIdle}
                >
                  重开
                </button>
              </div>
              {settlement.balance < MIN_BET ? (
                <small className="tc-overlay-note">
                  筹码不足，点「重开」补回 {START_BALANCE} 初始筹码。
                </small>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      <div className="tc-bet-row">
        <span className="tc-bet-label">下注</span>
        <div className="tc-bets" role="group" aria-label="选择下注筹码">
          {BET_OPTIONS.map((value) => (
            <button
              key={value}
              type="button"
              className={`tc-bet${state.bet === value ? " active" : ""}`}
              aria-pressed={state.bet === value}
              onClick={() => chooseBet(value)}
              disabled={activeHand || value > state.balance}
            >
              {value}
            </button>
          ))}
        </div>
        <span className="tc-bet-hint">
          可下注 {Math.max(0, state.balance)} 筹码
        </span>
      </div>

      <div className="tc-controls">
        <button
          type="button"
          className="tc-btn tc-btn-primary"
          data-testid="blackjack-hit"
          onClick={hit}
          disabled={!canHit}
          title="再要一张牌（快捷键 H）"
        >
          要牌 <kbd className="tc-key">H</kbd>
        </button>
        <button
          type="button"
          className="tc-btn"
          data-testid="blackjack-stand"
          onClick={stand}
          disabled={!canStand}
          title="停牌让庄家补牌（快捷键 S）"
        >
          停牌 <kbd className="tc-key">S</kbd>
        </button>
        <button
          type="button"
          className="tc-btn"
          data-testid="blackjack-double"
          onClick={doubleDown}
          disabled={!canDouble}
          title="首两张时双倍并只补一张牌（快捷键 D）"
        >
          双倍 <kbd className="tc-key">D</kbd>
        </button>
      </div>

      <p className="tc-foot">
        <span>
          最高余额 <b>{bestBalance}</b>
        </span>
        <span>
          累计胜场 <b>{totalWins}</b>
        </span>
        <span className="tc-foot-tip">
          A = 1/11 · 庄家 17 停 · 黑杰克 3:2
        </span>
      </p>
    </div>
  );
}
