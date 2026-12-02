import { useCallback, useEffect, useRef, useState } from "react";
import type { MiniGameProps } from "./types.ts";
import "./jokerpoker.css";

/* ------------------------------------------------------------------ */
/* 基础牌型                                                             */
/* ------------------------------------------------------------------ */

type Suit = "S" | "H" | "D" | "C";

type Card = {
  id: string;
  suit: Suit;
  /** 2–10，11 = J，12 = Q，13 = K，14 = A。 */
  rank: number;
};

type HandKey =
  | "high"
  | "pair"
  | "twoPair"
  | "trips"
  | "straight"
  | "flush"
  | "fullHouse"
  | "four"
  | "straightFlush"
  | "royalFlush";

type HandInfo = {
  key: HandKey;
  label: string;
  en: string;
  chips: number;
  mult: number;
  /** 真正参与计分的牌（例如三条只算那三张）。 */
  scoring: Card[];
};

type Phase = "playing" | "scoring" | "cleared" | "shop" | "failed";

const SUIT_SYMBOL: Record<Suit, string> = {
  S: "♠",
  H: "♥",
  D: "♦",
  C: "♣",
};

const SUIT_NAME: Record<Suit, string> = {
  S: "黑桃",
  H: "红桃",
  D: "方块",
  C: "梅花",
};

const RED_SUITS = new Set<Suit>(["H", "D"]);
const SUIT_ORDER: readonly Suit[] = ["S", "H", "D", "C"];

/** 牌型基础筹码 / 倍率。数值是原创调校，不照搬任何现成作品。 */
const HAND_TABLE: Record<
  HandKey,
  { label: string; en: string; chips: number; mult: number }
> = {
  high: { label: "高牌", en: "HIGH CARD", chips: 10, mult: 1 },
  pair: { label: "对子", en: "PAIR", chips: 15, mult: 2 },
  twoPair: { label: "两对", en: "TWO PAIR", chips: 25, mult: 2 },
  trips: { label: "三条", en: "THREE OF A KIND", chips: 35, mult: 3 },
  straight: { label: "顺子", en: "STRAIGHT", chips: 40, mult: 4 },
  flush: { label: "同花", en: "FLUSH", chips: 40, mult: 4 },
  fullHouse: { label: "葫芦", en: "FULL HOUSE", chips: 50, mult: 4 },
  four: { label: "四条", en: "FOUR OF A KIND", chips: 80, mult: 7 },
  straightFlush: {
    label: "同花顺",
    en: "STRAIGHT FLUSH",
    chips: 120,
    mult: 8,
  },
  royalFlush: {
    label: "皇家同花顺",
    en: "ROYAL FLUSH",
    chips: 200,
    mult: 10,
  },
};

const FLUSH_FAMILY = new Set<HandKey>(["flush", "straightFlush", "royalFlush"]);
const STRAIGHT_FAMILY = new Set<HandKey>([
  "straight",
  "straightFlush",
  "royalFlush",
]);

const HAND_SIZE = 8;
const MAX_SELECT = 5;
const HANDS_PER_BLIND = 4;
const DISCARDS_PER_BLIND = 3;
const MAX_JOKERS = 8;
const START_COINS = 6;
const BASE_TARGET = 380;
const TARGET_GROWTH = 1.55;

const BLINDS = [
  { name: "铜铃场", en: "BRASS RING", note: "暖场小盲注" },
  { name: "银幕场", en: "SILVER STAGE", note: "中场加注" },
  { name: "金冠场", en: "GOLDEN CROWN", note: "压轴大盲注" },
] as const;

const BRAND_SUIT = "♠";
const BLIND_COUNT = BLINDS.length;

function rankLabel(rank: number): string {
  if (rank === 14) return "A";
  if (rank === 13) return "K";
  if (rank === 12) return "Q";
  if (rank === 11) return "J";
  return String(rank);
}

function cardChip(rank: number): number {
  if (rank === 14) return 11;
  if (rank >= 11) return 10;
  return rank;
}

function shuffle<T>(items: readonly T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}

function makeDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUIT_ORDER) {
    for (let rank = 2; rank <= 14; rank += 1) {
      deck.push({ id: `${suit}${rank}`, suit, rank });
    }
  }
  return shuffle(deck);
}

function evaluateHand(cards: Card[]): HandInfo {
  const sorted = cards.slice().sort((a, b) => b.rank - a.rank);
  const groups: Card[][] = [];
  const byRank = new Map<number, Card[]>();
  for (const card of cards) {
    const group = byRank.get(card.rank);
    if (group) {
      group.push(card);
    } else {
      const next = [card];
      byRank.set(card.rank, next);
      groups.push(next);
    }
  }
  groups.sort((a, b) => b.length - a.length || b[0].rank - a[0].rank);

  let flush = false;
  if (cards.length === 5) {
    flush = cards.every((card) => card.suit === cards[0]?.suit);
  }

  let straight = false;
  if (cards.length === 5) {
    const ranks = new Set(sorted.map((card) => card.rank));
    if (ranks.size === 5) {
      const high = sorted[0]?.rank ?? 0;
      const low = sorted[4]?.rank ?? 0;
      straight =
        high - low === 4 ||
        (high === 14 &&
          sorted[1]?.rank === 5 &&
          sorted[2]?.rank === 4 &&
          sorted[3]?.rank === 3 &&
          low === 2);
    }
  }

  const top = groups[0];
  const second = groups[1];
  let key: HandKey = "high";
  if (flush && straight) {
    key = sorted[0]?.rank === 14 && sorted[4]?.rank === 10
      ? "royalFlush"
      : "straightFlush";
  } else if (top && top.length >= 4) {
    key = "four";
  } else if (top && top.length === 3 && second && second.length >= 2) {
    key = "fullHouse";
  } else if (flush) {
    key = "flush";
  } else if (straight) {
    key = "straight";
  } else if (top && top.length === 3) {
    key = "trips";
  } else if (groups.filter((group) => group.length >= 2).length >= 2) {
    key = "twoPair";
  } else if (top && top.length === 2) {
    key = "pair";
  }

  const scoring: Card[] = [];
  if (key === "high") {
    const best = sorted[0];
    if (best) scoring.push(best);
  } else if (key === "pair" || key === "trips" || key === "four") {
    const group = groups[0];
    if (group) {
      for (const card of cards) {
        if (card.rank === group[0]?.rank) scoring.push(card);
      }
    }
  } else if (key === "twoPair") {
    for (const card of cards) {
      const group = byRank.get(card.rank);
      if (group && group.length >= 2) scoring.push(card);
    }
  } else {
    // 顺子 / 同花 / 葫芦 / 同花顺：五张全部计分。
    scoring.push(...cards);
  }

  const meta = HAND_TABLE[key];
  return {
    key,
    label: meta.label,
    en: meta.en,
    chips: meta.chips,
    mult: meta.mult,
    scoring,
  };
}

/* ------------------------------------------------------------------ */
/* 小丑                                                                */
/* ------------------------------------------------------------------ */

type JokerTone = "crimson" | "gold" | "teal" | "violet" | "sky";

type JokerContext = {
  hand: HandInfo;
  played: Card[];
  scoring: Card[];
  coins: number;
  handsLeftAfter: number;
  discardsUsed: number;
  pairGroups: number;
  faceCards: number;
};

type JokerBoost = {
  chips?: number;
  mult?: number;
  xMult?: number;
  label?: string;
  kind?: "chips" | "mult" | "x";
};

type JokerId =
  | "red-nose"
  | "smirk"
  | "balloon"
  | "suit-hat"
  | "straight-horn"
  | "twin-mask"
  | "gold-tooth"
  | "last-laugh"
  | "collector"
  | "crown-page"
  | "all-in"
  | "encore";

type JokerDef = {
  id: JokerId;
  name: string;
  en: string;
  glyph: string;
  tone: JokerTone;
  price: number;
  effect: string;
  apply: (ctx: JokerContext) => JokerBoost;
};

const JOKERS: readonly JokerDef[] = [
  {
    id: "red-nose",
    name: "红鼻子",
    en: "RED NOSE",
    glyph: "●",
    tone: "crimson",
    price: 4,
    effect: "每次出牌固定 +40 筹码。",
    apply: () => ({ chips: 40, label: "+40 筹码", kind: "chips" }),
  },
  {
    id: "smirk",
    name: "翘嘴角",
    en: "SMIRK",
    glyph: "⌣",
    tone: "gold",
    price: 5,
    effect: "每次出牌固定 +5 倍率。",
    apply: () => ({ mult: 5, label: "+5 倍率", kind: "mult" }),
  },
  {
    id: "balloon",
    name: "彩球师",
    en: "BALLOON",
    glyph: "○",
    tone: "teal",
    price: 5,
    effect: "本盲注每弃过一次牌，+2 倍率（最多 +6）。",
    apply: (ctx) => {
      const bonus = ctx.discardsUsed * 2;
      return bonus > 0
        ? { mult: bonus, label: `+${bonus} 倍率（弃牌 ${ctx.discardsUsed} 次）`, kind: "mult" }
        : {};
    },
  },
  {
    id: "suit-hat",
    name: "同花帽",
    en: "SUIT HAT",
    glyph: "♠",
    tone: "violet",
    price: 6,
    effect: "打出同花 / 同花顺 / 皇家同花顺时 +7 倍率。",
    apply: (ctx) =>
      FLUSH_FAMILY.has(ctx.hand.key)
        ? { mult: 7, label: "+7 倍率（同花）", kind: "mult" }
        : {},
  },
  {
    id: "straight-horn",
    name: "顺子号",
    en: "HORN",
    glyph: "≋",
    tone: "sky",
    price: 5,
    effect: "打出顺子 / 同花顺 / 皇家同花顺时 +90 筹码。",
    apply: (ctx) =>
      STRAIGHT_FAMILY.has(ctx.hand.key)
        ? { chips: 90, label: "+90 筹码（顺子）", kind: "chips" }
        : {},
  },
  {
    id: "twin-mask",
    name: "双生面具",
    en: "TWIN MASK",
    glyph: "∞",
    tone: "crimson",
    price: 6,
    effect: "每凑出 1 对同点牌 +4 倍率（四条算 2 对）。",
    apply: (ctx) =>
      ctx.pairGroups > 0
        ? {
            mult: ctx.pairGroups * 4,
            label: `+${ctx.pairGroups * 4} 倍率（${ctx.pairGroups} 对）`,
            kind: "mult",
          }
        : {},
  },
  {
    id: "gold-tooth",
    name: "金牙",
    en: "GOLD TOOTH",
    glyph: "¥",
    tone: "gold",
    price: 6,
    effect: "每持有 10 金币 +1 倍率。",
    apply: (ctx) => {
      const bonus = Math.floor(ctx.coins / 10);
      return bonus > 0
        ? { mult: bonus, label: `+${bonus} 倍率（${ctx.coins} 金币）`, kind: "mult" }
        : {};
    },
  },
  {
    id: "last-laugh",
    name: "最后一笑",
    en: "LAST LAUGH",
    glyph: "✦",
    tone: "violet",
    price: 7,
    effect: "本盲注最后一次出牌时，×3 倍率。",
    apply: (ctx) =>
      ctx.handsLeftAfter <= 0
        ? { xMult: 3, label: "×3 倍率（最后一手）", kind: "x" }
        : {},
  },
  {
    id: "collector",
    name: "点数收藏家",
    en: "COLLECTOR",
    glyph: "◆",
    tone: "teal",
    price: 5,
    effect: "每张参与计分的牌 +6 筹码。",
    apply: (ctx) => ({
      chips: ctx.scoring.length * 6,
      label: `+${ctx.scoring.length * 6} 筹码（${ctx.scoring.length} 张计分）`,
      kind: "chips",
    }),
  },
  {
    id: "crown-page",
    name: "王冠侍从",
    en: "CROWN PAGE",
    glyph: "♛",
    tone: "gold",
    price: 6,
    effect: "每张计分的 J / Q / K / A +3 倍率。",
    apply: (ctx) =>
      ctx.faceCards > 0
        ? {
            mult: ctx.faceCards * 3,
            label: `+${ctx.faceCards * 3} 倍率（${ctx.faceCards} 张大牌）`,
            kind: "mult",
          }
        : {},
  },
  {
    id: "all-in",
    name: "孤注一掷",
    en: "ALL IN",
    glyph: "!",
    tone: "crimson",
    price: 7,
    effect: "每次出牌 ×2 倍率，但本手 -20 筹码（最低保留 1）。",
    apply: () => ({
      chips: -20,
      xMult: 2,
      label: "×2 倍率 · -20 筹码",
      kind: "x",
    }),
  },
  {
    id: "encore",
    name: "返场铃",
    en: "ENCORE",
    glyph: "♪",
    tone: "sky",
    price: 4,
    effect: "每剩余 1 次出牌 +15 筹码（本手结算后计算）。",
    apply: (ctx) =>
      ctx.handsLeftAfter > 0
        ? {
            chips: ctx.handsLeftAfter * 15,
            label: `+${ctx.handsLeftAfter * 15} 筹码（剩 ${ctx.handsLeftAfter} 手）`,
            kind: "chips",
          }
        : {},
  },
];

const JOKER_BY_ID = Object.fromEntries(
  JOKERS.map((joker) => [joker.id, joker]),
) as Record<JokerId, JokerDef>;

/* ------------------------------------------------------------------ */
/* 计分                                                                */
/* ------------------------------------------------------------------ */

type ScoreNote = {
  id: JokerId;
  name: string;
  text: string;
  kind: "chips" | "mult" | "x";
};

type ScoreBreakdown = {
  played: Card[];
  hand: HandInfo;
  baseChips: number;
  cardChips: number;
  bonusChips: number;
  totalChips: number;
  baseMult: number;
  totalMult: number;
  xMult: number;
  total: number;
  cardChipsList: { id: string; value: number }[];
  notes: ScoreNote[];
};

function formatMult(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1);
}

function signed(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function computeScore(
  played: Card[],
  jokers: readonly JokerId[],
  coins: number,
  handsLeftAfter: number,
  discardsUsed: number,
): ScoreBreakdown {
  const hand = evaluateHand(played);
  const baseChips = hand.chips;
  const cardChipsList = hand.scoring.map((card) => ({
    id: card.id,
    value: cardChip(card.rank),
  }));
  const cardChips = cardChipsList.reduce((sum, item) => sum + item.value, 0);

  const rankCounts = new Map<number, number>();
  for (const card of played) {
    rankCounts.set(card.rank, (rankCounts.get(card.rank) ?? 0) + 1);
  }
  let pairGroups = 0;
  for (const count of rankCounts.values()) {
    pairGroups += Math.floor(count / 2);
  }
  const faceCards = hand.scoring.filter((card) => card.rank >= 11).length;

  let chips = baseChips + cardChips;
  let mult = hand.mult;
  let xMult = 1;
  const notes: ScoreNote[] = [];

  for (const id of jokers) {
    const joker = JOKER_BY_ID[id];
    if (!joker) continue;
    const boost = joker.apply({
      hand,
      played,
      scoring: hand.scoring,
      coins,
      handsLeftAfter,
      discardsUsed,
      pairGroups,
      faceCards,
    });
    chips += boost.chips ?? 0;
    mult += boost.mult ?? 0;
    if (boost.xMult && boost.xMult !== 1) {
      mult *= boost.xMult;
      xMult *= boost.xMult;
    }
    const changed =
      (boost.chips ?? 0) !== 0 ||
      (boost.mult ?? 0) !== 0 ||
      (boost.xMult ?? 1) !== 1;
    if (changed && boost.label) {
      notes.push({
        id: joker.id,
        name: joker.name,
        text: boost.label,
        kind: boost.kind ?? "chips",
      });
    }
  }

  const totalChips = Math.max(1, Math.round(chips));
  const totalMult = Math.max(1, Math.round(mult * 10) / 10);
  return {
    played,
    hand,
    baseChips,
    cardChips,
    bonusChips: totalChips - baseChips - cardChips,
    totalChips,
    baseMult: hand.mult,
    totalMult,
    xMult: Math.round(xMult * 10) / 10,
    total: Math.round(totalChips * totalMult),
    cardChipsList,
    notes,
  };
}

/**
 * 目标随「总盲注序号」单调上涨：底注 1 是 380 / 589 / 913，
 * 之后每个盲注 ×1.55，进入新底注也不会回落到上一个盲注之下。
 */
function targetFor(ante: number, blindIndex: number): number {
  const level = Math.max(
    0,
    (ante - 1) * BLIND_COUNT +
      Math.max(0, Math.min(BLIND_COUNT - 1, blindIndex)),
  );
  return Math.max(1, Math.round(BASE_TARGET * Math.pow(TARGET_GROWTH, level)));
}

function blindReward(blindIndex: number): number {
  return 4 + blindIndex;
}

function nextBlindSpot(ante: number, blindIndex: number): {
  ante: number;
  blindIndex: number;
} {
  if (blindIndex + 1 < BLIND_COUNT) {
    return { ante, blindIndex: blindIndex + 1 };
  }
  return { ante: ante + 1, blindIndex: 0 };
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ */
/* 发牌 / 补牌                                                          */
/* ------------------------------------------------------------------ */

/**
 * 从手牌里移走 played，并补回 8 张。
 * 抽牌堆不够时把弃牌堆重新洗回牌堆；52 张牌始终守恒。
 */
function refillHand(
  hand: readonly Card[],
  played: readonly Card[],
  drawPile: readonly Card[],
  discardPile: readonly Card[],
): { hand: Card[]; drawPile: Card[]; discardPile: Card[] } {
  let pile = drawPile.slice();
  let discards = [...discardPile, ...played];
  const playedIds = new Set(played.map((card) => card.id));
  const nextHand = hand.filter((card) => !playedIds.has(card.id));

  while (nextHand.length < HAND_SIZE) {
    if (pile.length === 0) {
      if (discards.length === 0) break;
      pile = shuffle(discards);
      discards = [];
    }
    const card = pile.pop();
    if (!card) break;
    nextHand.push(card);
  }

  return { hand: nextHand, drawPile: pile, discardPile: discards };
}

function dealBlind(
  base: {
    ante: number;
    blindIndex: number;
    coins: number;
    jokers: JokerId[];
    bestHandScore: number;
    totalScored: number;
    roundsCleared: number;
    handsPlayed: number;
    lastReward: number;
  },
): {
  ante: number;
  blindIndex: number;
  phase: Phase;
  coins: number;
  roundScore: number;
  handsLeft: number;
  discardsLeft: number;
  discardsUsed: number;
  drawPile: Card[];
  discardPile: Card[];
  hand: Card[];
  selected: string[];
  jokers: JokerId[];
  shop: null;
  scoring: null;
  stage: number;
  bestHandScore: number;
  totalScored: number;
  roundsCleared: number;
  handsPlayed: number;
  message: string;
  runEnd: null;
  lastReward: number;
} {
  const deck = makeDeck();
  const blind = BLINDS[base.blindIndex] ?? BLINDS[0];
  return {
    ...base,
    phase: "playing",
    roundScore: 0,
    handsLeft: HANDS_PER_BLIND,
    discardsLeft: DISCARDS_PER_BLIND,
    discardsUsed: 0,
    drawPile: deck.slice(HAND_SIZE),
    discardPile: [],
    hand: deck.slice(0, HAND_SIZE),
    selected: [],
    shop: null,
    scoring: null,
    stage: 0,
    message: `第 ${base.ante} 底注 · ${blind.name} · 目标 ${targetFor(base.ante, base.blindIndex)} 分`,
    runEnd: null,
  };
}

type RunEnd = {
  score: number;
  ante: number;
  blindIndex: number;
  roundsCleared: number;
  bestHandScore: number;
  jokers: JokerId[];
  durationMs: number;
  newBest: boolean;
  bestScore: number;
};

type ShopState = {
  offers: JokerId[];
  boughtId: JokerId | null;
};

type GameState = {
  phase: Phase;
  ante: number;
  blindIndex: number;
  coins: number;
  roundScore: number;
  handsLeft: number;
  discardsLeft: number;
  discardsUsed: number;
  drawPile: Card[];
  discardPile: Card[];
  hand: Card[];
  selected: string[];
  jokers: JokerId[];
  shop: ShopState | null;
  scoring: ScoreBreakdown | null;
  stage: number;
  bestHandScore: number;
  totalScored: number;
  roundsCleared: number;
  handsPlayed: number;
  message: string;
  runEnd: RunEnd | null;
  lastReward: number;
};

function createRunState(): GameState {
  return {
    ...dealBlind({
      ante: 1,
      blindIndex: 0,
      coins: START_COINS,
      jokers: [],
      bestHandScore: 0,
      totalScored: 0,
      roundsCleared: 0,
      handsPlayed: 0,
      lastReward: 0,
    }),
    phase: "playing",
    runEnd: null,
  };
}

function pickShopOffers(owned: readonly JokerId[]): JokerId[] {
  if (owned.length >= MAX_JOKERS) return [];
  const pool = JOKERS.filter((joker) => !owned.includes(joker.id)).map(
    (joker) => joker.id,
  );
  return shuffle(pool).slice(0, 3);
}

/* ------------------------------------------------------------------ */
/* 本机最高分                                                           */
/* ------------------------------------------------------------------ */

type LocalBest = {
  score: number;
  ante: number;
  runs: number;
};

const EMPTY_BEST: LocalBest = { score: 0, ante: 0, runs: 0 };

function readBest(key: string): LocalBest {
  if (typeof window === "undefined") return EMPTY_BEST;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return EMPTY_BEST;
    const parsed = JSON.parse(raw) as Partial<LocalBest> & { best?: number };
    const score = Math.max(
      0,
      Math.floor(Number(parsed.score ?? parsed.best ?? 0)),
    );
    const ante = Math.max(0, Math.floor(Number(parsed.ante ?? 0)));
    const runs = Math.max(0, Math.floor(Number(parsed.runs ?? 0)));
    return { score, ante, runs };
  } catch {
    return EMPTY_BEST;
  }
}

function writeBest(key: string, best: LocalBest) {
  try {
    window.localStorage.setItem(key, JSON.stringify(best));
  } catch {
    // 隐私模式 / 存储空间不足时只影响本机最高分，不影响牌局。
  }
}

/* ------------------------------------------------------------------ */
/* 视觉小组件                                                           */
/* ------------------------------------------------------------------ */

function JokerArt({
  joker,
  className = "",
}: {
  joker: JokerDef;
  className?: string;
}) {
  return (
    <span
      className={`jp-joker-art jp-tone-${joker.tone}${
        className ? ` ${className}` : ""
      }`}
      aria-hidden="true"
    >
      <span className="jp-joker-hat">
        <i />
        <i />
        <b>{joker.glyph}</b>
      </span>
      <span className="jp-joker-face">
        <span className="jp-joker-eye jp-is-left" />
        <span className="jp-joker-eye jp-is-right" />
        <span className="jp-joker-smile" />
      </span>
    </span>
  );
}

type CardViewProps = {
  card: Card;
  index: number;
  selected: boolean;
  pickIndex: number;
  scoring: boolean;
  faded: boolean;
  muted: boolean;
  chip: number | null;
  disabled: boolean;
  onToggle: (card: Card) => void;
};

function CardView({
  card,
  index,
  selected,
  pickIndex,
  scoring,
  faded,
  muted,
  chip,
  disabled,
  onToggle,
}: CardViewProps) {
  const suit = SUIT_SYMBOL[card.suit];
  const isRed = RED_SUITS.has(card.suit);
  const isCourt = card.rank >= 11;
  const className = [
    "jp-card",
    isRed ? "jp-is-red" : "jp-is-black",
    selected ? "jp-is-selected" : "",
    scoring ? "jp-is-scoring" : "",
    faded ? "jp-is-faded" : "",
    muted ? "jp-is-muted" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={className}
      style={{ animationDelay: `${index * 26}ms` }}
      aria-pressed={selected}
      aria-label={`${selected ? "取消选择" : "选择"} ${
        SUIT_NAME[card.suit]
      }${rankLabel(card.rank)}`}
      data-card-id={card.id}
      disabled={disabled}
      onClick={() => onToggle(card)}
    >
      <span className="jp-card-corner" aria-hidden="true">
        <b>{rankLabel(card.rank)}</b>
        <i>{suit}</i>
      </span>
      <span className="jp-card-center" aria-hidden="true">
        <b>{isCourt ? rankLabel(card.rank) : suit}</b>
        {isCourt ? <i>{suit}</i> : null}
      </span>
      <span className="jp-card-corner jp-is-bottom" aria-hidden="true">
        <b>{rankLabel(card.rank)}</b>
        <i>{suit}</i>
      </span>
      {selected && pickIndex > 0 ? (
        <span className="jp-card-pick" aria-hidden="true">
          {pickIndex}
        </span>
      ) : null}
      {typeof chip === "number" && chip > 0 ? (
        <span className="jp-card-chip" aria-hidden="true">
          +{chip}
        </span>
      ) : null}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 主组件                                                              */
/* ------------------------------------------------------------------ */

export function JokerPokerGame({
  me,
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [state, setState] = useState<GameState>(createRunState);
  const [displayScore, setDisplayScore] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);

  const storageKey = `bubble.jokerpoker.v1:${game.id}:${me.id}`;
  const [localBest, setLocalBest] = useState<LocalBest>(() =>
    readBest(storageKey),
  );

  const gameRef = useRef<GameState>(state);
  const localBestRef = useRef<LocalBest>(localBest);
  const startedAtRef = useRef<number>(Date.now());
  const reportedRef = useRef(false);
  const propsRef = useRef({
    gameId: game.id,
    variant,
    onResult,
    onNotice,
    storageKey,
  });

  gameRef.current = state;
  localBestRef.current = localBest;
  propsRef.current = {
    gameId: game.id,
    variant,
    onResult,
    onNotice,
    storageKey,
  };

  const commit = useCallback((next: GameState) => {
    gameRef.current = next;
    setState(next);
  }, []);

  /* ---------------- 结束一局：写 localStorage / 上报 ---------------- */

  const finishRun = useCallback(
    (base: GameState) => {
      if (reportedRef.current) return;
      reportedRef.current = true;

      const score = base.totalScored;
      const previous = localBestRef.current;
      const newBest = score > previous.score;
      const nextBest: LocalBest = {
        score: Math.max(previous.score, score),
        ante: Math.max(previous.ante, base.ante),
        runs: previous.runs + 1,
      };
      localBestRef.current = nextBest;
      setLocalBest(nextBest);
      writeBest(propsRef.current.storageKey, nextBest);

      const durationMs = Math.max(0, Date.now() - startedAtRef.current);
      const runEnd: RunEnd = {
        score,
        ante: base.ante,
        blindIndex: base.blindIndex,
        roundsCleared: base.roundsCleared,
        bestHandScore: base.bestHandScore,
        jokers: base.jokers,
        durationMs,
        newBest,
        bestScore: nextBest.score,
      };

      commit({
        ...base,
        phase: "failed",
        scoring: null,
        stage: 0,
        runEnd,
        message: "本局结束，小丑谢幕。",
      });

      const props = propsRef.current;
      props.onResult({
        gameId: props.gameId,
        variant: props.variant || "classic",
        mode: "solo",
        result: "loss",
        score,
        durationMs,
        detail: `止步第 ${base.ante} 底注 · 盲注 ${base.blindIndex + 1}/3 · 通过 ${base.roundsCleared} 场 · 小丑 ${base.jokers.length} 位 · 最高单手 ${base.bestHandScore}`,
      });
      props.onNotice(
        `小丑谢幕 · 总分 ${score}${newBest ? " · 新纪录！" : ""}`,
      );
    },
    [commit],
  );

  /* ---------------- 一手结算 ---------------- */

  const finishScoring = useCallback(
    (current: GameState) => {
      const scoring = current.scoring;
      if (!scoring) return;

      const nextScore = current.roundScore + scoring.total;
      const totalScored = current.totalScored + scoring.total;
      const bestHandScore = Math.max(current.bestHandScore, scoring.total);
      const target = targetFor(current.ante, current.blindIndex);
      const refilled = refillHand(
        current.hand,
        scoring.played,
        current.drawPile,
        current.discardPile,
      );

      const base: GameState = {
        ...current,
        roundScore: nextScore,
        totalScored,
        bestHandScore,
        handsPlayed: current.handsPlayed + 1,
        hand: refilled.hand,
        drawPile: refilled.drawPile,
        discardPile: refilled.discardPile,
        selected: [],
        scoring: null,
        stage: 0,
      };

      if (nextScore >= target) {
        const reward = blindReward(current.blindIndex);
        const blind = BLINDS[current.blindIndex] ?? BLINDS[0];
        commit({
          ...base,
          phase: "cleared",
          coins: current.coins + reward,
          roundsCleared: current.roundsCleared + 1,
          lastReward: reward,
          message: `盲注通过！${blind.name} 达标，+${reward} 金币。`,
        });
        propsRef.current.onNotice(
          `盲注通过 · ${blind.name} · +${reward} 金币`,
        );
        return;
      }

      if (current.handsLeft <= 0) {
        finishRun(base);
        return;
      }

      commit({
        ...base,
        phase: "playing",
        message: `本手 ${scoring.hand.label} 拿下 ${scoring.total} 分 · 还差 ${target - nextScore} 分`,
      });
    },
    [commit, finishRun],
  );

  const advanceScoring = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "scoring" || !current.scoring) return;

    if (current.stage < 3) {
      const stage = current.stage + 1;
      const messages = [
        "牌型亮出，先数筹码…",
        "筹码入账，倍率登场…",
        "小丑叠加倍率…",
        "结算本手得分…",
      ];
      commit({
        ...current,
        stage,
        message: messages[stage] ?? current.message,
      });
      return;
    }
    finishScoring(current);
  }, [commit, finishScoring]);

  // 出牌后的节拍：筹码 → 倍率 → 总分 → 收牌补牌。
  useEffect(() => {
    if (state.phase !== "scoring" || !state.scoring) return;
    const delay = state.stage >= 3 ? 980 : 350;
    const timer = window.setTimeout(advanceScoring, delay);
    return () => window.clearTimeout(timer);
  }, [advanceScoring, state.phase, state.scoring, state.stage]);

  // 最后一段把比分滚上去，制造“进账”感。
  useEffect(() => {
    if (state.phase === "scoring" && state.scoring && state.stage >= 3) {
      const from = state.roundScore;
      const to = state.roundScore + state.scoring.total;
      if (
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        setDisplayScore(to);
        return;
      }
      let frame = 0;
      const started = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - started) / 720);
        const eased = 1 - Math.pow(1 - progress, 3);
        setDisplayScore(Math.round(from + (to - from) * eased));
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }
    setDisplayScore(state.roundScore);
  }, [state.phase, state.roundScore, state.scoring, state.stage]);

  /* ---------------- 操作 ---------------- */

  const toggleCard = useCallback(
    (card: Card) => {
      const current = gameRef.current;
      if (current.phase !== "playing") return;
      const isSelected = current.selected.includes(card.id);
      if (isSelected) {
        commit({
          ...current,
          selected: current.selected.filter((id) => id !== card.id),
        });
        return;
      }
      if (current.selected.length >= MAX_SELECT) {
        commit({
          ...current,
          message: `最多选 ${MAX_SELECT} 张，先点掉一张再换。`,
        });
        return;
      }
      commit({
        ...current,
        selected: [...current.selected, card.id],
      });
    },
    [commit],
  );

  const clearSelection = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "playing" || current.selected.length === 0) return;
    commit({ ...current, selected: [] });
  }, [commit]);

  const playSelected = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "playing") return;
    if (current.handsLeft <= 0) return;
    const played = current.hand.filter((card) =>
      current.selected.includes(card.id),
    );
    if (played.length === 0) {
      commit({ ...current, message: "先点选 1–5 张牌，再出牌。" });
      return;
    }
    const scoring = computeScore(
      played,
      current.jokers,
      current.coins,
      Math.max(0, current.handsLeft - 1),
      current.discardsUsed,
    );
    commit({
      ...current,
      phase: "scoring",
      stage: 0,
      scoring,
      handsLeft: Math.max(0, current.handsLeft - 1),
      message: `${scoring.hand.label} · 筹码 ${scoring.totalChips} × 倍率 ${formatMult(
        scoring.totalMult,
      )}`,
    });
  }, [commit]);

  const discardSelected = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "playing") return;
    if (current.discardsLeft <= 0) return;
    const discarded = current.hand.filter((card) =>
      current.selected.includes(card.id),
    );
    if (discarded.length === 0) {
      commit({ ...current, message: "先选牌，再弃牌换手气。" });
      return;
    }
    const refilled = refillHand(
      current.hand,
      discarded,
      current.drawPile,
      current.discardPile,
    );
    const left = current.discardsLeft - 1;
    commit({
      ...current,
      hand: refilled.hand,
      drawPile: refilled.drawPile,
      discardPile: refilled.discardPile,
      selected: [],
      discardsLeft: left,
      discardsUsed: current.discardsUsed + 1,
      message: `弃掉 ${discarded.length} 张，换回 ${HAND_SIZE - discarded.length} 张 · 还剩 ${left} 次弃牌`,
    });
  }, [commit]);

  const openShop = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "cleared") return;
    commit({
      ...current,
      phase: "shop",
      shop: {
        offers: pickShopOffers(current.jokers),
        boughtId: null,
      },
      message: "小丑市集开张：三位新朋友，最多带走一位。",
    });
  }, [commit]);

  const buyJoker = useCallback(
    (id: JokerId) => {
      const current = gameRef.current;
      if (current.phase !== "shop" || !current.shop) return;
      if (current.shop.boughtId) return;
      if (!current.shop.offers.includes(id)) return;
      if (current.jokers.length >= MAX_JOKERS) {
        commit({ ...current, message: "小丑席已经满了。" });
        return;
      }
      const joker = JOKER_BY_ID[id];
      if (!joker) return;
      if (current.coins < joker.price) {
        commit({ ...current, message: `金币不够，${joker.name} 需要 ${joker.price} 金币。` });
        return;
      }
      commit({
        ...current,
        coins: current.coins - joker.price,
        jokers: [...current.jokers, id],
        shop: { ...current.shop, boughtId: id },
        message: `${joker.name} 加入了小丑席！本场只此一位。`,
      });
    },
    [commit],
  );

  const continueFromShop = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "shop") return;
    const next = nextBlindSpot(current.ante, current.blindIndex);
    const dealt = dealBlind({
      ante: next.ante,
      blindIndex: next.blindIndex,
      coins: current.coins,
      jokers: current.jokers,
      bestHandScore: current.bestHandScore,
      totalScored: current.totalScored,
      roundsCleared: current.roundsCleared,
      handsPlayed: current.handsPlayed,
      lastReward: current.lastReward,
    });
    setDisplayScore(0);
    commit({
      ...dealt,
      phase: "playing",
      runEnd: null,
    });
  }, [commit]);

  const startNewRun = useCallback(() => {
    const fresh = createRunState();
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    setHelpOpen(false);
    setDisplayScore(0);
    commit(fresh);
  }, [commit]);

  /* ---------------- 键盘 ---------------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.tagName === "BUTTON" ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "enter") {
        event.preventDefault();
        playSelected();
      } else if (key === "x" || key === "d") {
        event.preventDefault();
        discardSelected();
      } else if (key === "c") {
        event.preventDefault();
        clearSelection();
      } else if (key === "escape" && helpOpen) {
        event.preventDefault();
        setHelpOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearSelection, discardSelected, helpOpen, playSelected]);

  /* ---------------- 派生数据 ---------------- */

  const target = targetFor(state.ante, state.blindIndex);
  const blind = BLINDS[state.blindIndex] ?? BLINDS[0];
  const isScoring = state.phase === "scoring" && state.scoring !== null;
  const selectedCards = state.hand.filter((card) =>
    state.selected.includes(card.id),
  );
  const preview =
    isScoring || selectedCards.length === 0
      ? null
      : computeScore(
          selectedCards,
          state.jokers,
          state.coins,
          Math.max(0, state.handsLeft - 1),
          state.discardsUsed,
        );
  const breakdown = isScoring ? state.scoring : preview;
  const scoringCardIds = new Set(
    (breakdown?.hand.scoring ?? []).map((card) => card.id),
  );
  const chipById = new Map(
    (isScoring ? breakdown?.cardChipsList ?? [] : []).map((item) => [
      item.id,
      item.value,
    ]),
  );
  const progress = target > 0 ? Math.min(100, (displayScore / target) * 100) : 0;
  const stage = state.stage;
  const chipsLit = !isScoring || stage >= 1;
  const multLit = !isScoring || stage >= 2;
  const totalLit = !isScoring || stage >= 3;
  const canPlay =
    state.phase === "playing" &&
    selectedCards.length > 0 &&
    state.handsLeft > 0;
  const canDiscard =
    state.phase === "playing" &&
    selectedCards.length > 0 &&
    state.discardsLeft > 0;
  const bestScore = Math.max(
    stat?.bestScore ?? 0,
    localBest.score,
    state.runEnd?.bestScore ?? 0,
  );
  const plays = Math.max(stat?.plays ?? 0, localBest.runs);
  const selectedCount = selectedCards.length;

  return (
    <div
      className="jp-game"
      data-testid="jokerpoker-game"
      data-phase={state.phase}
    >
      {/* ---------- 顶部 ---------- */}
      <header className="jp-top">
        <div className="jp-brand">
          <span className="jp-brand-mark" aria-hidden="true">
            <i />
            <b>{BRAND_SUIT}</b>
          </span>
          <span className="jp-brand-copy">
            <b>小丑扑克</b>
            <small>JESTER POKER · 无尽牌局</small>
          </span>
        </div>

        <div className="jp-hud" role="group" aria-label="牌局信息">
          <span className="jp-hud-cell jp-is-target">
            <small>目标分</small>
            <b>{target}</b>
          </span>
          <span className="jp-hud-cell jp-is-score">
            <small>本盲分数</small>
            <b data-testid="jokerpoker-score">{displayScore}</b>
          </span>
          <span className="jp-hud-cell jp-is-coins">
            <small>金币</small>
            <b>{state.coins}</b>
          </span>
          <span className="jp-hud-cell jp-is-hands">
            <small>剩余出牌</small>
            <b>{state.handsLeft}</b>
          </span>
          <span className="jp-hud-cell jp-is-discards">
            <small>剩余弃牌</small>
            <b>{state.discardsLeft}</b>
          </span>
        </div>

        <div className="jp-top-actions">
          <button
            type="button"
            className="jp-icon-btn"
            aria-label="玩法与小丑图鉴"
            title="玩法与小丑图鉴"
            onClick={() => setHelpOpen(true)}
          >
            ?
          </button>
          {state.phase !== "failed" ? (
            <button
              type="button"
              className="jp-restart-btn"
              data-testid="jokerpoker-restart"
              title="放弃本局并从第 1 底注重新开始"
              onClick={startNewRun}
            >
              ↻ <span>重开</span>
            </button>
          ) : null}
        </div>
      </header>

      {/* ---------- 牌桌 ---------- */}
      <section
        className="jp-board"
        data-testid="jokerpoker-board"
        aria-label={`小丑扑克牌桌 · 第 ${state.ante} 底注 · ${blind.name}`}
      >
        <div className="jp-board-head">
          <div className="jp-blind-info">
            <div className="jp-ante-row">
              <span className="jp-ante">ANTE {state.ante}</span>
              <span className="jp-blind-progress">
                盲注 {state.blindIndex + 1}/{BLIND_COUNT}
              </span>
            </div>
            <b className="jp-blind-name">
              {blind.name}
              <em>{blind.en}</em>
            </b>
            <span className="jp-blind-sub">
              {blind.note} · 目标 {target} 分
            </span>
          </div>
          <div className="jp-score-plate">
            <small>本盲积攒</small>
            <b>
              {displayScore}
              <em>/ {target}</em>
            </b>
          </div>
        </div>

        <div
          className={`jp-progress${displayScore >= target ? " jp-is-hit" : ""}`}
          role="progressbar"
          aria-label="盲注目标进度"
          aria-valuemin={0}
          aria-valuemax={target}
          aria-valuenow={Math.min(displayScore, target)}
        >
          <i style={{ width: `${progress}%` }} />
        </div>

        <div className={`jp-calc${isScoring ? " jp-is-scoring" : ""}`}>
          <div
            className={`jp-calc-cell jp-calc-chips${
              chipsLit ? " jp-is-lit" : ""
            }${isScoring && stage === 1 ? " jp-is-live" : ""}`}
          >
            <small>筹码</small>
            <b className={chipsLit ? "" : "jp-is-dim"}>
              {breakdown ? breakdown.totalChips : "—"}
            </b>
          </div>
          <span className="jp-calc-op" aria-hidden="true">
            ×
          </span>
          <div
            className={`jp-calc-cell jp-calc-mult${
              multLit ? " jp-is-lit" : ""
            }${isScoring && stage === 2 ? " jp-is-live" : ""}`}
          >
            <small>倍率</small>
            <b className={multLit ? "" : "jp-is-dim"}>
              {breakdown ? formatMult(breakdown.totalMult) : "—"}
            </b>
          </div>
          <span className="jp-calc-op" aria-hidden="true">
            =
          </span>
          <div
            className={`jp-calc-cell jp-calc-total${
              totalLit ? " jp-is-lit" : ""
            }${isScoring && stage === 3 ? " jp-is-live" : ""}`}
          >
            <small>本手得分</small>
            <b className={totalLit ? "" : "jp-is-dim"}>
              {breakdown ? breakdown.total : "—"}
            </b>
          </div>
        </div>

        <div className="jp-formula" aria-live="off">
          {breakdown ? (
            <>
              <span>
                筹码 <b>{breakdown.totalChips}</b> = 基础{" "}
                {breakdown.baseChips} + 牌面 {breakdown.cardChips} + 小丑{" "}
                {signed(breakdown.bonusChips)}
              </span>
              <span className="jp-formula-mult">
                倍率 <b>{formatMult(breakdown.totalMult)}</b>
                {breakdown.xMult > 1
                  ? ` · 连乘 ×${formatMult(breakdown.xMult)}`
                  : ""}
              </span>
            </>
          ) : (
            <span>
              选 1–5 张牌出牌。牌型决定筹码 × 倍率，高牌只算最大一张。
            </span>
          )}
        </div>

        {breakdown && breakdown.notes.length > 0 ? (
          <div className="jp-notes" aria-label="本手触发的小丑效果">
            {breakdown.notes.map((note) => (
              <span
                key={`${note.id}-${note.text}`}
                className={`jp-note jp-is-${note.kind}`}
              >
                {note.name} {note.text}
              </span>
            ))}
          </div>
        ) : null}

        <div className="jp-hand-head">
          <span
            className={`jp-hand-type${
              breakdown ? "" : " jp-is-empty"
            }`}
          >
            {breakdown ? breakdown.hand.label : "等待选牌"}
            {breakdown ? <em>{breakdown.hand.en}</em> : null}
          </span>
          <span className="jp-hand-count">
            {isScoring
              ? "结算中…"
              : breakdown
                ? `${selectedCount}/${MAX_SELECT} 张 · ${breakdown.hand.scoring.length} 张计分`
                : `点牌选择 1–${MAX_SELECT} 张`}
          </span>
        </div>

        <div className="jp-hand" data-testid="jokerpoker-hand">
          {state.hand.map((card, index) => {
            const selected = state.selected.includes(card.id);
            const scoring = isScoring && scoringCardIds.has(card.id);
            const chip =
              isScoring && stage >= 1 && scoringCardIds.has(card.id)
                ? (chipById.get(card.id) ?? 0)
                : null;
            const faded = isScoring && selected && !scoringCardIds.has(card.id);
            const muted = isScoring && !selected;
            return (
              <CardView
                key={card.id}
                card={card}
                index={index}
                selected={selected}
                pickIndex={state.selected.indexOf(card.id) + 1}
                scoring={scoring}
                faded={faded}
                muted={muted}
                chip={chip}
                disabled={state.phase !== "playing"}
                onToggle={toggleCard}
              />
            );
          })}
        </div>

        <div className="jp-actions">
          <button
            type="button"
            className="jp-btn jp-btn-primary"
            data-testid="jokerpoker-play"
            disabled={!canPlay}
            title="打出选中的牌（Enter）"
            onClick={playSelected}
          >
            <span aria-hidden="true">▶</span>
            出牌
            <span className="jp-btn-side">
              {selectedCount}/{MAX_SELECT}
            </span>
          </button>
          <button
            type="button"
            className="jp-btn jp-btn-discard"
            data-testid="jokerpoker-discard"
            disabled={!canDiscard}
            title="弃掉选中的牌并补满手牌（X）"
            onClick={discardSelected}
          >
            弃牌
            <span className="jp-btn-side">{state.discardsLeft}</span>
          </button>
          <button
            type="button"
            className="jp-btn jp-btn-clear"
            disabled={state.phase !== "playing" || selectedCount === 0}
            title="清除选择（C）"
            onClick={clearSelection}
          >
            清空
          </button>
        </div>

        <p className="jp-status" aria-live="polite">
          {state.message}
        </p>
      </section>

      {/* ---------- 小丑席 ---------- */}
      <section className="jp-jokers" aria-label="我的小丑">
        <div className="jp-section-head">
          <b className="jp-section-title">
            小丑席
            <em>
              {state.jokers.length}/{MAX_JOKERS}
            </em>
          </b>
          <span className="jp-section-hint">
            每种只出现一次 · 本局永久生效
          </span>
        </div>
        {state.jokers.length > 0 ? (
          <div className="jp-joker-list">
            {state.jokers.map((id) => {
              const joker = JOKER_BY_ID[id];
              if (!joker) return null;
              return (
                <article
                  key={id}
                  className={`jp-joker jp-tone-${joker.tone}`}
                  title={`${joker.name}：${joker.effect}`}
                >
                  <JokerArt joker={joker} />
                  <div className="jp-joker-copy">
                    <b>{joker.name}</b>
                    <small>{joker.effect}</small>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="jp-joker-empty">
            还没有小丑。通过盲注后去「小丑市集」花金币带走一位，他们会把筹码和倍率叠上去。
          </p>
        )}
      </section>

      {/* ---------- 页脚 ---------- */}
      <footer className="jp-foot">
        <span>
          历史最佳 <b>{bestScore}</b>
        </span>
        <span>
          已玩 <b>{plays}</b> 局
        </span>
        <span>
          本局累计 <b>{state.totalScored}</b>
        </span>
        <button
          type="button"
          className="jp-foot-link"
          onClick={() => setHelpOpen(true)}
        >
          玩法 / 小丑图鉴
        </button>
      </footer>

      {/* ---------- 盲注通过 ---------- */}
      {state.phase === "cleared" ? (
        <div className="jp-overlay">
          <div
            className="jp-modal jp-endcard"
            role="dialog"
            aria-modal="true"
            aria-labelledby="jp-clear-title"
            data-testid="jokerpoker-cleared"
          >
            <span className="jp-kicker">
              BLIND CLEAR · ANTE {state.ante} · {blind.en}
            </span>
            <span className="jp-endcard-stamp" aria-hidden="true">
              ✦
            </span>
            <h2 id="jp-clear-title">满堂彩！</h2>
            <p>
              {blind.name}目标 {target} 分达成，本盲拿下了{" "}
              <b>{state.roundScore}</b> 分。
            </p>
            <div className="jp-endcard-reward">
              +{state.lastReward}
              <small>金币</small>
            </div>
            <div className="jp-endcard-stats">
              <span>
                剩余出牌 <b>{state.handsLeft}</b>
              </span>
              <span>
                下一场目标{" "}
                <b>
                  {targetFor(
                    nextBlindSpot(state.ante, state.blindIndex).ante,
                    nextBlindSpot(state.ante, state.blindIndex).blindIndex,
                  )}
                </b>
              </span>
              <span>
                总分 <b>{state.totalScored}</b>
              </span>
            </div>
            <div className="jp-modal-actions">
              <button
                type="button"
                className="jp-btn jp-btn-primary"
                onClick={openShop}
              >
                逛小丑市集
              </button>
              <button
                type="button"
                className="jp-btn jp-btn-ghost"
                onClick={() => setHelpOpen(true)}
              >
                小丑图鉴
              </button>
            </div>
            <small className="jp-endcard-note">
              商店里可以带走一位新小丑，然后继续下一场。
            </small>
          </div>
        </div>
      ) : null}

      {/* ---------- 商店 ---------- */}
      {state.phase === "shop" && state.shop ? (
        <div className="jp-overlay">
          <div
            className="jp-modal jp-modal-wide jp-shop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="jp-shop-title"
            data-testid="jokerpoker-shop"
          >
            <header className="jp-shop-head">
              <div className="jp-shop-heading">
                <span className="jp-kicker">JESTER MARKET · 只此一位</span>
                <h2 id="jp-shop-title">小丑市集</h2>
                <p className="jp-shop-sub">
                  {blind.name}已通过。用金币带走一位小丑；本店一次只卖一位。
                </p>
              </div>
              <div className="jp-shop-side">
                <span className="jp-coin-pill">
                  {state.coins}
                  <small>金币</small>
                </span>
                <button
                  type="button"
                  className="jp-icon-btn"
                  aria-label="查看全部小丑图鉴"
                  title="小丑图鉴"
                  onClick={() => setHelpOpen(true)}
                >
                  ?
                </button>
              </div>
            </header>

            {state.shop.offers.length > 0 ? (
              <div className="jp-offer-grid">
                {state.shop.offers.map((id) => {
                  const joker = JOKER_BY_ID[id];
                  if (!joker) return null;
                  const bought = state.shop?.boughtId === id;
                  const soldOut = Boolean(state.shop?.boughtId) && !bought;
                  const full = state.jokers.length >= MAX_JOKERS;
                  const poor = state.coins < joker.price;
                  const disabled = bought || soldOut || full || poor;
                  const label = bought
                    ? "已入席"
                    : soldOut
                      ? "本店已购"
                      : full
                        ? "席位已满"
                        : poor
                          ? "金币不足"
                          : "买下";
                  return (
                    <article
                      key={id}
                      className={`jp-offer${bought ? " jp-is-bought" : ""}${
                        soldOut ? " jp-is-muted" : ""
                      }`}
                    >
                      <div className="jp-offer-art">
                        <JokerArt joker={joker} />
                      </div>
                      <div className="jp-offer-copy">
                        <h3>
                          {joker.name}
                          <em>{joker.en}</em>
                        </h3>
                        <p>{joker.effect}</p>
                        <div className="jp-offer-buy">
                          <span className="jp-offer-price">
                            {joker.price} 金币
                          </span>
                          <button
                            type="button"
                            className="jp-btn jp-btn-primary"
                            disabled={disabled}
                            aria-label={`${label} ${joker.name}，${joker.price} 金币`}
                            onClick={() => buyJoker(id)}
                          >
                            {label}
                          </button>
                        </div>
                      </div>
                      {bought ? (
                        <span className="jp-sold-stamp" aria-hidden="true">
                          SOLD
                        </span>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="jp-shop-empty">
                <b>小丑席已满</b>
                <p>
                  你已经带着 {state.jokers.length} 位小丑了。直接上场，把倍率叠到下一底注。
                </p>
              </div>
            )}

            <footer className="jp-shop-foot">
              <p>
                本盲奖励 +{state.lastReward} 金币 · 现在持有{" "}
                {state.jokers.length}/{MAX_JOKERS} 位小丑 · 金币可以留到下一次市集。
              </p>
              <button
                type="button"
                className="jp-btn jp-btn-primary"
                onClick={continueFromShop}
              >
                {state.shop.boughtId ? "带着新小丑上场" : "直接进入下一场"}
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {/* ---------- 结束结算 ---------- */}
      {state.phase === "failed" && state.runEnd ? (
        <div className="jp-overlay">
          <div
            className={`jp-modal jp-result${
              state.runEnd.newBest ? " jp-is-record" : ""
            }`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="jp-result-title"
            data-testid="jokerpoker-result"
          >
            <span className="jp-kicker">
              RUN OVER · ANTE {state.runEnd.ante} ·{" "}
              {(BLINDS[state.runEnd.blindIndex] ?? BLINDS[0]).en}
            </span>
            <span className="jp-result-icon" aria-hidden="true">
              <JokerArt joker={JOKER_BY_ID.smirk} />
            </span>
            <h2 id="jp-result-title">小丑谢幕</h2>
            <p className="jp-result-lead">
              止步第 {state.runEnd.ante} 底注 ·{" "}
              {(BLINDS[state.runEnd.blindIndex] ?? BLINDS[0]).name} · 本盲{" "}
              {state.roundScore} / {target} 分，目标未达成。
            </p>
            {state.runEnd.newBest ? (
              <span className="jp-record-badge">新纪录</span>
            ) : null}
            <div className="jp-result-score">
              <small>本局累计得分</small>
              <b>{state.runEnd.score}</b>
            </div>
            <div className="jp-result-grid">
              <div className="jp-result-cell">
                <small>通过盲注</small>
                <b>{state.runEnd.roundsCleared}</b>
              </div>
              <div className="jp-result-cell">
                <small>最高单手</small>
                <b>{state.runEnd.bestHandScore}</b>
              </div>
              <div className="jp-result-cell">
                <small>招募小丑</small>
                <b>{state.runEnd.jokers.length}</b>
              </div>
              <div className="jp-result-cell">
                <small>本局用时</small>
                <b>{formatClock(state.runEnd.durationMs)}</b>
              </div>
            </div>
            <p className="jp-result-best">
              历史最佳 {bestScore} 分 · 已玩 {plays} 局 · 最深第{" "}
              {Math.max(localBest.ante, state.runEnd.ante)} 底注
            </p>
            <div className="jp-modal-actions">
              <button
                type="button"
                className="jp-btn jp-btn-primary"
                data-testid="jokerpoker-restart"
                onClick={startNewRun}
              >
                再来一局
              </button>
              <button
                type="button"
                className="jp-btn jp-btn-ghost"
                onClick={() => setHelpOpen(true)}
              >
                查看图鉴
              </button>
            </div>
            <small className="jp-endcard-note">
              总分按所有盲注累计筹码计算，会显示在「最高分」排行榜。
            </small>
          </div>
        </div>
      ) : null}

      {/* ---------- 帮助 / 图鉴 ---------- */}
      {helpOpen ? (
        <div className="jp-overlay jp-help-overlay">
          <div
            className="jp-modal jp-modal-wide jp-help"
            role="dialog"
            aria-modal="true"
            aria-labelledby="jp-help-title"
            data-testid="jokerpoker-help"
          >
            <button
              type="button"
              className="jp-modal-close"
              aria-label="关闭玩法与小丑图鉴"
              onClick={() => setHelpOpen(false)}
            >
              ×
            </button>
            <span className="jp-kicker">RULES &amp; JESTER CODEX</span>
            <h2 id="jp-help-title">玩法 · 小丑图鉴</h2>
            <ul className="jp-rules">
              <li>
                标准 52 张牌。每个盲注抽 8 张手牌，最多选 5 张出牌；弃牌会补满手牌。
              </li>
              <li>
                牌型 = 基础筹码 × 倍率，只有组成牌型的牌参与计分（高牌只算最大一张）。
              </li>
              <li>
                每个盲注有 4 次出牌、3 次弃牌和递增的目标分；达标后进入小丑市集。
              </li>
              <li>
                3 个盲注（铜铃 / 银幕 / 金冠）后底注 +1，目标继续增长，无尽挑战总分。
              </li>
              <li>
                商店用金币买 1 位随机小丑；每种小丑只会出现一次，最多带 8 位。
              </li>
            </ul>

            <div className="jp-codex-head">
              <b>小丑图鉴</b>
              <span>金币价格 · 效果说明</span>
            </div>
            <div className="jp-codex-grid">
              {JOKERS.map((joker) => (
                <article
                  key={joker.id}
                  className={`jp-codex-item jp-tone-${joker.tone}`}
                >
                  <JokerArt joker={joker} />
                  <div className="jp-codex-copy">
                    <b>
                      {joker.name}
                      <em>{joker.en}</em>
                      <span className="jp-codex-price">
                        {joker.price} 金币
                      </span>
                    </b>
                    <p>{joker.effect}</p>
                  </div>
                </article>
              ))}
            </div>
            <div className="jp-modal-actions jp-help-actions">
              <button
                type="button"
                className="jp-btn jp-btn-primary"
                onClick={() => setHelpOpen(false)}
              >
                回到牌桌
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
