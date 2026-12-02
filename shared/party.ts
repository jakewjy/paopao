/**
 * 多人派对游戏：你画我猜 / 狼人杀。
 *
 * 这里只放前后端共用的类型和纯词库；房间、计分、阶段计时在
 * server/src/partyGames.ts，画板与投票界面在 app/src/components/miniapps。
 */

import type {
  DoudizhuCard,
  DoudizhuPattern,
} from "./doudizhu.ts";
import type { UnoCard, UnoView } from "./uno.ts";
import type {
  UndercoverRole,
  UndercoverView,
} from "./undercover.ts";
import type { TriviaView } from "./trivia.ts";
import type { BingoView } from "./bingo.ts";
import type { BattleshipView } from "./battleship.ts";

export type PartyGameId =
  | "drawguess"
  | "werewolf"
  | "doudizhu"
  | "uno"
  | "undercover"
  | "trivia"
  | "bingo"
  | "battleship";

export type PartyRoomStatus = "waiting" | "playing" | "finished";

export type DoudizhuPhase = "bidding" | "playing" | "ended";
export type DoudizhuWinner = "landlord" | "farmers";

export type DoudizhuLastPlay = {
  playerId: string;
  cards: DoudizhuCard[];
  pattern: DoudizhuPattern;
};

export type PartyChatKind = "chat" | "system" | "guess" | "correct";

export type PartyChatMessage = {
  id: string;
  kind: PartyChatKind;
  userId?: string;
  name?: string;
  text: string;
  at: number;
};

export type PartyPlayerView = {
  id: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  online: boolean;
  ready: boolean;
  score: number;
  /** 狼人杀专用：是否还活着。 */
  alive?: boolean;
};

export type DrawStroke = {
  id: string;
  userId: string;
  color: string;
  width: number;
  tool: "pen" | "eraser";
  points: Array<{ x: number; y: number }>;
};

export type DrawGuessView = {
  drawerId: string | null;
  /** 只有画手本人能拿到原词。 */
  word: string | null;
  /** 给猜词者看的字数遮罩，例如「＿ ＿ ＿」。 */
  wordMask: string;
  strokes: DrawStroke[];
  guessedIds: string[];
  round: number;
  totalRounds: number;
  /** 回合结束时所有人可见。 */
  revealedWord: string | null;
};

export type WerewolfRole = "wolf" | "seer" | "villager";
export type WerewolfPhase = "night" | "day" | "vote" | "ended";
export type WerewolfWinner = "wolves" | "villagers";

export type WerewolfDeath = {
  id: string;
  name: string;
  role: WerewolfRole | null;
  at: "night" | "vote";
};

export type WerewolfView = {
  phase: WerewolfPhase;
  day: number;
  aliveIds: string[];
  deaths: WerewolfDeath[];
  votes: Record<string, number>;
  winner: WerewolfWinner | null;
};

export type DoudizhuView = {
  phase: DoudizhuPhase;
  landlordId: string | null;
  currentTurnId: string | null;
  lastPlay: DoudizhuLastPlay | null;
  passCount: number;
  /** 叫地主结束后亮出的三张底牌；叫牌阶段为 null。 */
  bottomCards: DoudizhuCard[] | null;
  handCounts: Record<string, number>;
  /** 已连续流拍次数，用于展示重新发牌。 */
  bidPasses: number;
  winner: DoudizhuWinner | null;
  revealedHands: Record<string, DoudizhuCard[]> | null;
};

export type PartyRoomView = {
  id: string;
  code: string;
  gameId: PartyGameId;
  hostId: string;
  status: PartyRoomStatus;
  players: PartyPlayerView[];
  minPlayers: number;
  maxPlayers: number;
  phase: string;
  phaseLabel: string;
  phaseEndsAt: number | null;
  round: number;
  totalRounds: number;
  chat: PartyChatMessage[];
  draw: DrawGuessView | null;
  werewolf: WerewolfView | null;
  doudizhu: DoudizhuView | null;
  uno: UnoView | null;
  undercover: UndercoverView | null;
  trivia: TriviaView | null;
  bingo: BingoView | null;
  battleship: BattleshipView | null;
  self: {
    isDrawer?: boolean;
    drawWord?: string | null;
    guessed?: boolean;
    role?: WerewolfRole;
    teammates?: string[];
    actionTarget?: string | null;
    voteTargetId?: string | null;
    seerResult?: { targetId: string; role: WerewolfRole } | null;
    /** 斗地主：只有自己能看到自己的手牌。 */
    hand?: DoudizhuCard[];
    bid?: boolean | null;
    passed?: boolean;
    /** UNO 只有自己能看到自己的手牌。 */
    unoHand?: UnoCard[];
    /** 谁是卧底身份与私密词。 */
    undercoverRole?: UndercoverRole;
    undercoverWord?: string;
    /** 知识问答：本轮选择。 */
    triviaAnswer?: number | null;
    /** 宾果：只有自己能看到自己的 5×5 卡。 */
    bingoCard?: number[][];
  };
  winner: string | null;
  revision: number;
};

export const PARTY_LIMITS: Record<
  PartyGameId,
  { min: number; max: number; label: string }
> = {
  drawguess: { min: 3, max: 8, label: "3–8 人" },
  werewolf: { min: 6, max: 8, label: "6–8 人" },
  doudizhu: { min: 3, max: 3, label: "3 人" },
  uno: { min: 2, max: 4, label: "2–4 人" },
  undercover: { min: 4, max: 8, label: "4–8 人" },
  trivia: { min: 2, max: 8, label: "2–8 人" },
  bingo: { min: 2, max: 8, label: "2–8 人" },
  battleship: { min: 2, max: 2, label: "2 人" },
};

/** 画猜词库：偏日常、容易画，也适合手机小屏。 */
export const DRAW_GUESS_WORDS: readonly string[] = [
  "太阳",
  "月亮",
  "星星",
  "彩虹",
  "云朵",
  "雨伞",
  "雪人",
  "苹果",
  "香蕉",
  "西瓜",
  "草莓",
  "冰淇淋",
  "蛋糕",
  "咖啡",
  "火锅",
  "面条",
  "包子",
  "糖葫芦",
  "小猫",
  "小狗",
  "熊猫",
  "长颈鹿",
  "大象",
  "螃蟹",
  "章鱼",
  "蝴蝶",
  "蜜蜂",
  "企鹅",
  "鲸鱼",
  "恐龙",
  "汽车",
  "自行车",
  "飞机",
  "火箭",
  "热气球",
  "火车",
  "帆船",
  "房子",
  "城堡",
  "摩天轮",
  "台灯",
  "雨靴",
  "眼镜",
  "手机",
  "电脑",
  "吉他",
  "篮球",
  "足球",
  "羽毛球",
  "风筝",
  "气球",
  "礼物",
  "皇冠",
  "钥匙",
  "时钟",
  "牙刷",
  "剪刀",
  "雨衣",
  "圣诞树",
  "生日帽",
];

export function drawWordMask(word: string): string {
  return Array.from(word)
    .map(() => "＿")
    .join(" ");
}

/** 猜词比较：忽略空格、标点、大小写，也支持直接输入带空格的短语。 */
export function normalizePartyGuess(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s，。！？、,.!?~～“”"'']/g, "");
}

export function pickDrawWord(exclude: readonly string[] = []): string {
  const pool = DRAW_GUESS_WORDS.filter((word) => !exclude.includes(word));
  const list = pool.length > 0 ? pool : DRAW_GUESS_WORDS;
  return list[Math.floor(Math.random() * list.length)];
}
