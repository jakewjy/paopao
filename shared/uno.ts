/** UNO 色彩牌：2–4 人，服务端权威牌局。 */

export type UnoColor = "red" | "yellow" | "green" | "blue";
export type UnoCardColor = UnoColor | "wild";
export type UnoRank =
  | 0
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | "skip"
  | "reverse"
  | "draw2"
  | "wild"
  | "wild4";

export type UnoCard = {
  id: string;
  color: UnoCardColor;
  rank: UnoRank;
};

export type UnoView = {
  phase: "playing" | "ended";
  currentColor: UnoColor | null;
  topCard: UnoCard | null;
  deckCount: number;
  discardCount: number;
  currentTurnId: string | null;
  direction: 1 | -1;
  handCounts: Record<string, number>;
  winnerId: string | null;
  lastAction: string;
  revealedHands: Record<string, UnoCard[]> | null;
};

export const UNO_COLORS: readonly UnoColor[] = [
  "red",
  "yellow",
  "green",
  "blue",
];

export const UNO_COLOR_LABELS: Record<UnoColor, string> = {
  red: "红",
  yellow: "黄",
  green: "绿",
  blue: "蓝",
};

export const UNO_RANK_LABELS: Record<string, string> = {
  skip: "跳过",
  reverse: "反转",
  draw2: "+2",
  wild: "万能",
  wild4: "+4",
};

const ACTION_RANKS: UnoRank[] = ["skip", "reverse", "draw2"];

export function createUnoDeck(): UnoCard[] {
  const deck: UnoCard[] = [];
  for (const color of UNO_COLORS) {
    deck.push({ id: `${color}-0`, color, rank: 0 });
    for (let rank = 1; rank <= 9; rank += 1) {
      deck.push({ id: `${color}-${rank}-a`, color, rank: rank as UnoRank });
      deck.push({ id: `${color}-${rank}-b`, color, rank: rank as UnoRank });
    }
    for (const action of ACTION_RANKS) {
      deck.push({ id: `${color}-${action}-a`, color, rank: action });
      deck.push({ id: `${color}-${action}-b`, color, rank: action });
    }
  }
  for (let index = 0; index < 4; index += 1) {
    deck.push({ id: `wild-${index}`, color: "wild", rank: "wild" });
    deck.push({ id: `wild4-${index}`, color: "wild", rank: "wild4" });
  }
  return deck;
}

export function isUnoWild(card: UnoCard): boolean {
  return card.color === "wild";
}

export function unoRankLabel(card: UnoCard): string {
  if (card.rank === "wild" || card.rank === "wild4") {
    return UNO_RANK_LABELS[card.rank];
  }
  if (typeof card.rank === "string") return UNO_RANK_LABELS[card.rank] ?? card.rank;
  return String(card.rank);
}

export function unoCardLabel(card: UnoCard): string {
  if (card.color === "wild") return UNO_RANK_LABELS[card.rank] ?? "万能";
  return `${UNO_COLOR_LABELS[card.color]}${unoRankLabel(card)}`;
}

/** 万能牌任意出；其他牌需要颜色或数字/动作相同。 */
export function unoCanPlay(
  card: UnoCard,
  currentColor: UnoColor,
  topCard: UnoCard,
): boolean {
  if (isUnoWild(card)) return true;
  if (card.color === currentColor) return true;
  if (topCard.color !== "wild" && card.rank === topCard.rank) return true;
  return false;
}

export function unoDrawCount(card: UnoCard): number {
  if (card.rank === "draw2") return 2;
  if (card.rank === "wild4") return 4;
  return 0;
}
