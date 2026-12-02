/**
 * 斗地主：54 张牌、3 人、叫地主、出牌/压牌/不要、炸弹与王炸。
 *
 * 纯规则放这里，服务端负责权威牌局，客户端只负责把牌发得好看。
 */

export type DoudizhuSuit = "spade" | "heart" | "club" | "diamond" | "joker";

export type DoudizhuCard = {
  id: string;
  /** 3–10 = 3–10，J=11，Q=12，K=13，A=14，2=15，小王=16，大王=17。 */
  rank: number;
  suit: DoudizhuSuit;
  label: string;
};

export type DoudizhuPatternType =
  | "single"
  | "pair"
  | "triple"
  | "triple_single"
  | "triple_pair"
  | "straight"
  | "straight_pair"
  | "airplane"
  | "airplane_single"
  | "airplane_pair"
  | "four_two_single"
  | "four_two_pair"
  | "bomb"
  | "rocket";

export type DoudizhuPattern = {
  type: DoudizhuPatternType;
  /** 主牌点数，用于同类型比较。 */
  rank: number;
  /** 顺子/连对/飞机的长度；其他为 1。 */
  length: number;
  label: string;
};

export const DOUDIZHU_RANK_LABELS: Record<number, string> = {
  3: "3",
  4: "4",
  5: "5",
  6: "6",
  7: "7",
  8: "8",
  9: "9",
  10: "10",
  11: "J",
  12: "Q",
  13: "K",
  14: "A",
  15: "2",
  16: "小王",
  17: "大王",
};

export const DOUDIZHU_SUITS: readonly DoudizhuSuit[] = [
  "spade",
  "heart",
  "club",
  "diamond",
];

export function createDoudizhuDeck(): DoudizhuCard[] {
  const deck: DoudizhuCard[] = [];
  for (let rank = 3; rank <= 15; rank += 1) {
    for (const suit of DOUDIZHU_SUITS) {
      deck.push({
        id: `${suit}-${rank}`,
        rank,
        suit,
        label: DOUDIZHU_RANK_LABELS[rank],
      });
    }
  }
  deck.push({ id: "joker-small", rank: 16, suit: "joker", label: "小王" });
  deck.push({ id: "joker-big", rank: 17, suit: "joker", label: "大王" });
  return deck;
}

export function shuffleDoudizhu<T>(items: T[]): T[] {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [list[index], list[target]] = [list[target], list[index]];
  }
  return list;
}

const SUIT_ORDER: Record<DoudizhuSuit, number> = {
  spade: 0,
  heart: 1,
  club: 2,
  diamond: 3,
  joker: 4,
};

export function sortDoudizhuCards(cards: DoudizhuCard[]): DoudizhuCard[] {
  return [...cards].sort(
    (a, b) => b.rank - a.rank || SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit],
  );
}

const PATTERN_LABEL: Record<DoudizhuPatternType, string> = {
  single: "单张",
  pair: "对子",
  triple: "三张",
  triple_single: "三带一",
  triple_pair: "三带二",
  straight: "顺子",
  straight_pair: "连对",
  airplane: "飞机",
  airplane_single: "飞机带单",
  airplane_pair: "飞机带对",
  four_two_single: "四带二",
  four_two_pair: "四带两对",
  bomb: "炸弹",
  rocket: "王炸",
};

function rankCounts(cards: DoudizhuCard[]): Map<number, DoudizhuCard[]> {
  const map = new Map<number, DoudizhuCard[]>();
  for (const card of cards) {
    const list = map.get(card.rank) ?? [];
    list.push(card);
    map.set(card.rank, list);
  }
  return map;
}

function isConsecutive(ranks: number[]): boolean {
  if (!ranks.length) return false;
  for (let index = 1; index < ranks.length; index += 1) {
    if (ranks[index] !== ranks[index - 1] + 1) return false;
  }
  return true;
}

function consecutiveBody(
  counts: Map<number, DoudizhuCard[]>,
  needed: number,
): number[] | null {
  const ranks = [...counts.entries()]
    .filter(([, cards]) => cards.length === needed)
    .map(([rank]) => rank)
    .sort((a, b) => a - b);
  if (ranks.length < 2) return null;
  if (ranks[ranks.length - 1] > 14) return null;
  return isConsecutive(ranks) ? ranks : null;
}

/** 识别一手牌；不合法返回 null。 */
export function parseDoudizhuPattern(
  cards: DoudizhuCard[],
): DoudizhuPattern | null {
  if (!cards.length) return null;
  const counts = rankCounts(cards);
  const entries = [...counts.entries()].sort(([a], [b]) => a - b);
  const sizes = entries.map(([, list]) => list.length).sort((a, b) => a - b);
  const ranks = entries.map(([rank]) => rank).sort((a, b) => a - b);
  const total = cards.length;
  const maxRank = Math.max(...ranks);
  const hasJoker = ranks.includes(16) || ranks.includes(17);

  if (total === 1) {
    return { type: "single", rank: maxRank, length: 1, label: PATTERN_LABEL.single };
  }
  if (total === 2 && ranks[0] === 16 && ranks[1] === 17) {
    return { type: "rocket", rank: 17, length: 1, label: PATTERN_LABEL.rocket };
  }
  if (total === 2 && entries.length === 1) {
    return { type: "pair", rank: maxRank, length: 1, label: PATTERN_LABEL.pair };
  }
  if (total === 3 && entries.length === 1) {
    return { type: "triple", rank: maxRank, length: 1, label: PATTERN_LABEL.triple };
  }
  if (total === 4 && entries.length === 1) {
    return { type: "bomb", rank: maxRank, length: 1, label: PATTERN_LABEL.bomb };
  }
  if (total === 4 && entries.length === 2 && sizes[1] === 3) {
    return {
      type: "triple_single",
      rank: entries.find(([, list]) => list.length === 3)![0],
      length: 1,
      label: PATTERN_LABEL.triple_single,
    };
  }
  if (total === 5 && entries.length === 2 && sizes[1] === 3 && sizes[0] === 2) {
    return {
      type: "triple_pair",
      rank: entries.find(([, list]) => list.length === 3)![0],
      length: 1,
      label: PATTERN_LABEL.triple_pair,
    };
  }
  if (!hasJoker && total >= 5 && entries.every(([, list]) => list.length === 1)) {
    if (maxRank <= 14 && isConsecutive(ranks)) {
      return {
        type: "straight",
        rank: maxRank,
        length: ranks.length,
        label: PATTERN_LABEL.straight,
      };
    }
  }
  if (!hasJoker && entries.every(([, list]) => list.length === 2) && entries.length >= 3) {
    if (maxRank <= 14 && isConsecutive(ranks)) {
      return {
        type: "straight_pair",
        rank: maxRank,
        length: ranks.length,
        label: PATTERN_LABEL.straight_pair,
      };
    }
  }
  // 纯飞机 / 飞机带单 / 飞机带对
  const tripleRanks = entries
    .filter(([, list]) => list.length === 3)
    .map(([rank]) => rank)
    .sort((a, b) => a - b);
  if (tripleRanks.length >= 2 && maxRank <= 14) {
    for (let start = 0; start <= tripleRanks.length - 2; start += 1) {
      for (let end = start + 1; end < tripleRanks.length; end += 1) {
        const body = tripleRanks.slice(start, end + 1);
        if (!isConsecutive(body)) continue;
        if (body[body.length - 1] > 14) continue;
        const bodySet = new Set(body);
        const extras = entries.filter(([rank]) => !bodySet.has(rank));
        const extraCount = extras.reduce((sum, [, list]) => sum + list.length, 0);
        const extraSizes = extras.map(([, list]) => list.length).sort((a, b) => a - b);
        if (total === body.length * 3) {
          return {
            type: "airplane",
            rank: body[body.length - 1],
            length: body.length,
            label: PATTERN_LABEL.airplane,
          };
        }
        if (
          total === body.length * 4 &&
          extraCount === body.length &&
          extraSizes.every((size) => size === 1)
        ) {
          return {
            type: "airplane_single",
            rank: body[body.length - 1],
            length: body.length,
            label: PATTERN_LABEL.airplane_single,
          };
        }
        if (
          total === body.length * 5 &&
          extraCount === body.length * 2 &&
          extraSizes.length === body.length &&
          extraSizes.every((size) => size === 2)
        ) {
          return {
            type: "airplane_pair",
            rank: body[body.length - 1],
            length: body.length,
            label: PATTERN_LABEL.airplane_pair,
          };
        }
      }
    }
  }
  // 四带二 / 四带两对
  const quadRank = entries.find(([, list]) => list.length === 4)?.[0];
  if (quadRank !== undefined) {
    const rest = entries.filter(([rank]) => rank !== quadRank);
    const restTotal = rest.reduce((sum, [, list]) => sum + list.length, 0);
    const restSizes = rest.map(([, list]) => list.length).sort((a, b) => a - b);
    if (restTotal === 2 && restSizes.every((size) => size === 1)) {
      return {
        type: "four_two_single",
        rank: quadRank,
        length: 1,
        label: PATTERN_LABEL.four_two_single,
      };
    }
    if (
      restTotal === 4 &&
      restSizes.length === 2 &&
      restSizes.every((size) => size === 2)
    ) {
      return {
        type: "four_two_pair",
        rank: quadRank,
        length: 1,
        label: PATTERN_LABEL.four_two_pair,
      };
    }
  }
  return null;
}

/** candidate 是否能压过 previous。previous 为 null 表示自由出牌。 */
export function doudizhuBeats(
  candidate: DoudizhuPattern | null,
  previous: DoudizhuPattern | null,
): boolean {
  if (!candidate) return false;
  if (!previous) return true;
  if (candidate.type === "rocket") return previous.type !== "rocket";
  if (previous.type === "rocket") return false;
  if (candidate.type === "bomb") {
    return previous.type !== "bomb" || candidate.rank > previous.rank;
  }
  if (previous.type === "bomb") return false;
  if (candidate.type !== previous.type) return false;
  if (candidate.length !== previous.length) return false;
  return candidate.rank > previous.rank;
}

export function doudizhuPatternOf(cards: DoudizhuCard[]): DoudizhuPattern | null {
  return parseDoudizhuPattern(cards);
}

export function doudizhuCardLabel(card: DoudizhuCard): string {
  if (card.suit === "joker") return card.label;
  return `${card.label}`;
}

/** 手牌从小到大排序，方便 UI 从左到右展示。 */
export function sortDoudizhuHand(cards: DoudizhuCard[]): DoudizhuCard[] {
  return sortDoudizhuCards(cards);
}
