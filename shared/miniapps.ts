/**
 * 泡泡小程序：前后端共用的小游戏目录、难度配置、计分与排行榜约定。
 *
 * 目录只描述「有什么、怎么展示、怎么排行」，具体玩法逻辑在
 * shared/gomoku.ts、shared/chess.ts、shared/tictactoe.ts、shared/connect4.ts、
 * shared/reversi.ts、shared/jungle.ts、shared/pingpong.ts、shared/tetris.ts
 * 和各前端组件里。服务端只接受目录里
 * 存在的游戏和难度，避免客户端随便写一个 gameId 就能往排行榜里塞记录。
 */

import type { ChessState } from "./chess.ts";
import type { CoinSummary } from "./coins.ts";
import type { Connect4Board } from "./connect4.ts";
import type { EmpireView } from "./empireStrikes.ts";
import type { GomokuBoard } from "./gomoku.ts";
import type { JungleState } from "./jungle.ts";
import type { PingPongState } from "./pingpong.ts";
import type { ReversiState } from "./reversi.ts";
import type { TicTacToeBoard } from "./tictactoe.ts";

export type MiniGameId =
  | "minesweeper"
  | "gomoku"
  | "chess"
  | "tictactoe"
  | "connect4"
  | "reversi"
  | "jungle"
  | "pong"
  | "drawguess"
  | "werewolf"
  | "doudizhu"
  | "uno"
  | "undercover"
  | "klondike"
  | "blackjack"
  | "checkers"
  | "dots"
  | "sudoku"
  | "nonogram"
  | "sokoban"
  | "breakout"
  | "flappy"
  | "whack"
  | "wordguess"
  | "blockpuzzle"
  | "watersort"
  | "mahjong"
  | "lightsout"
  | "trivia"
  | "bingo"
  | "jokerpoker"
  | "survivor"
  | "metro"
  | "tileville"
  | "luckyslots"
  | "towerdefense"
  | "minigolf"
  | "fruitninja"
  | "crossy"
  | "slingshot"
  | "cutrope"
  | "hanoi"
  | "battleship"
  | "kakuro"
  | "mastermind"
  | "basketball"
  | "darts"
  | "maze"
  | "mancala"
  | "wordsearch"
  | "unblock"
  | "match3"
  | "stack"
  | "bubble"
  | "doodle"
  | "snake"
  | "tetris"
  | "2048"
  | "memory"
  | "slide"
  | "idiomguess"
  | "typingspeed"
  | "hextris"
  | "trexrun"
  | "empirestrikes";

export type MiniGameCategory =
  | "all"
  | "compete"
  | "party"
  | "board"
  | "classic"
  | "puzzle";

export type MiniGameCategoryInfo = {
  id: MiniGameCategory;
  label: string;
  /** 小程序首页的副标题。 */
  caption: string;
};

export const MINI_GAME_CATEGORIES: readonly MiniGameCategoryInfo[] = [
  { id: "all", label: "全部", caption: "泡泡里点开就能玩" },
  { id: "compete", label: "竞技", caption: "和好友分个高下" },
  { id: "party", label: "派对", caption: "多人一起玩才热闹" },
  { id: "board", label: "棋类", caption: "和朋友来一局" },
  { id: "classic", label: "经典", caption: "闭眼也会玩的快乐" },
  { id: "puzzle", label: "益智", caption: "动动脑子换换心情" },
];

/** 排行榜的排序口径：用时越短越好 / 分数越高越好 / 联机胜场越多越好。 */
export type MiniGameMetric = "time" | "score" | "wins";

export type MiniGameVariant = {
  id: string;
  label: string;
  /** 首页和侧栏上的说明，例如「9 × 9 · 10 颗雷」。 */
  note: string;
};

export type MiniGameDefinition = {
  id: MiniGameId;
  name: string;
  /** 卡片上的英文小标，保持整个小程序栏目的视觉节奏。 */
  en: string;
  tagline: string;
  description: string;
  /** 一个游戏可以同时属于多个分类（例如五子棋 = 竞技 + 棋类）。 */
  categories: Exclude<MiniGameCategory, "all">[];
  /** 卡片与游戏页的主色，用于渐变封面和按钮。 */
  accent: string;
  accent2: string;
  /** 深色下封面用的底色，保证浅色文字始终可读。 */
  deep: string;
  /** 卡片封面绘制方式。 */
  cover:
    | "mine"
    | "gomoku"
    | "chess"
    | "tictactoe"
    | "connect4"
    | "reversi"
    | "jungle"
    | "pong"
    | "drawguess"
    | "werewolf"
    | "doudizhu"
    | "uno"
    | "undercover"
    | "klondike"
        | "blackjack"
      | "checkers"
    | "dots"
    | "sudoku"
    | "nonogram"
    | "sokoban"
    | "breakout"
    | "flappy"
    | "whack"
    | "wordguess"
    | "blockpuzzle"
    | "watersort"
    | "mahjong"
      | "lightsout"
    | "trivia"
    | "bingo"
    | "jokerpoker"
    | "survivor"
    | "metro"
    | "tileville"
    | "luckyslots"
    | "towerdefense"
    | "minigolf"
    | "fruitninja"
    | "crossy"
    | "slingshot"
    | "cutrope"
    | "hanoi"
    | "battleship"
    | "kakuro"
    | "mastermind"
    | "basketball"
    | "darts"
    | "maze"
    | "mancala"
    | "wordsearch"
      | "unblock"
    | "match3"
      | "stack"
    | "bubble"
    | "doodle"
    | "snake"
    | "tetris"
    | "tiles"
    | "memory"
    | "slide"
    | "empirestrikes";
  /** 1 = 单人；2 = 支持双人同屏或联机。 */
  players: 1 | 2;
  /** 多人派对游戏的房间人数范围；普通 1v1 游戏不填。 */
  party?: { min: number; max: number };
  /** 是否支持联机对战（服务端房间）。 */
  online: boolean;
  /** 上架设备；不填 = 手机/平板/电脑全平台，desktop = 仅电脑端展示。 */
  platforms?: "all" | "desktop";
  badge?: string;
  /**
   * 上架时间（ISO 8601，带时区）。只有真正的新游才填：
   * 上架 14 天内出现在「新游上架榜」，前 3 天付费游戏限免。
   * 不填 = 老游戏，没有新游资格。
   */
  launchedAt?: string;
  variants: readonly MiniGameVariant[];
  defaultVariant: string;
  leaderboard: {
    metric: MiniGameMetric;
    /** 「最快用时」「最高分」等。 */
    title: string;
    /** 排行榜数值的单位，例如「秒」「分」「胜」。 */
    unit: string;
    /** 榜单为空时的引导文案。 */
    empty: string;
  };
};

/** 扫雷难度：雷数控制在「有挑战但不折磨」的范围，困难也不至于卡一下午。 */
export type MinesweeperLevel = {
  id: string;
  label: string;
  note: string;
  rows: number;
  cols: number;
  mines: number;
  /** 完成后的基础分，用来在个人页展示一个好看的数字（排行按用时）。 */
  baseScore: number;
};

export const MINESWEEPER_LEVELS: readonly MinesweeperLevel[] = [
  { id: "easy", label: "初级", note: "9 × 9 · 10 颗雷", rows: 9, cols: 9, mines: 10, baseScore: 1000 },
  { id: "normal", label: "中级", note: "12 × 12 · 24 颗雷", rows: 12, cols: 12, mines: 24, baseScore: 2200 },
  { id: "hard", label: "高级", note: "16 × 16 · 40 颗雷", rows: 16, cols: 16, mines: 40, baseScore: 4000 },
];

/** 记忆翻牌难度：卡片对数、列数由这里决定。 */
export type MemoryLevel = {
  id: string;
  label: string;
  note: string;
  pairs: number;
  cols: number;
};

export const MEMORY_LEVELS: readonly MemoryLevel[] = [
  { id: "easy", label: "轻松", note: "6 对 · 3 × 4", pairs: 6, cols: 4 },
  { id: "normal", label: "标准", note: "8 对 · 4 × 4", pairs: 8, cols: 4 },
  { id: "hard", label: "挑战", note: "10 对 · 4 × 5", pairs: 10, cols: 5 },
];

/** 数字华容道难度：边长越大步数越多。 */
export type SlideLevel = {
  id: string;
  label: string;
  note: string;
  size: number;
};

export const SLIDE_LEVELS: readonly SlideLevel[] = [
  { id: "easy", label: "3 × 3", note: "8 个数字，热身", size: 3 },
  { id: "normal", label: "4 × 4", note: "15 个数字，经典", size: 4 },
  { id: "hard", label: "5 × 5", note: "24 个数字，硬仗", size: 5 },
];

export const MINI_GAMES: readonly MiniGameDefinition[] = [
  {
    id: "minesweeper",
    name: "扫雷",
    en: "MINESWEEPER",
    tagline: "一步一推理，别踩到雷",
    description:
      "经典扫雷，第一次点下去永远安全。右键插旗，点开全部安全格就通关，看看谁用的时间最短。",
    categories: ["classic"],
    accent: "#FF9F0A",
    accent2: "#FF375F",
    deep: "#3a1d10",
    cover: "mine",
    players: 1,
    online: false,
    badge: "经典必玩",
    variants: MINESWEEPER_LEVELS.map((level) => ({
      id: level.id,
      label: level.label,
      note: level.note,
    })),
    defaultVariant: "easy",
    leaderboard: {
      metric: "time",
      title: "最快扫雷",
      unit: "秒",
      empty: "还没有人清完这一档雷区，来当第一个。",
    },
  },
  {
    id: "gomoku",
    name: "五子棋",
    en: "GOMOKU",
    tagline: "五颗连珠，一局见分晓",
    description:
      "15 × 15 棋盘，黑棋先行，横竖斜任意方向先连成五颗就赢。可以和朋友同屏，也能和 AI 或在线玩家对战。",
    categories: ["compete", "board"],
    accent: "#34C759",
    accent2: "#30B0C7",
    deep: "#0f2c22",
    cover: "gomoku",
    players: 2,
    online: true,
    badge: "可联机",
    variants: [{ id: "classic", label: "标准", note: "15 × 15 · 五子连珠" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "五子棋胜场",
      unit: "胜",
      empty: "还没有联机胜场，邀请朋友下一局吧。",
    },
  },
  {
    id: "chess",
    name: "国际象棋",
    en: "CHESS",
    tagline: "每一步，都想得再深一点",
    description:
      "完整规则的国际象棋：王车易位、吃过路兵、兵升变、将杀与和棋都支持。和 AI 拆招，也可以在线约战。",
    categories: ["compete", "board"],
    accent: "#5E5CE6",
    accent2: "#AF52DE",
    deep: "#1b1a3a",
    cover: "chess",
    players: 2,
    online: true,
    badge: "完整规则",
    variants: [{ id: "classic", label: "标准", note: "8 × 8 · 国际象棋" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "国际象棋胜场",
      unit: "胜",
      empty: "还没有联机胜场，来开启你的棋谱。",
    },
  },
  {
    id: "drawguess",
    name: "你画我猜",
    en: "DRAW & GUESS",
    tagline: "画得像不像，猜对才算数",
    description:
      "3–8 人派对玩法：一人当画手，其他人从画里猜词。实时画板、抢答加分、轮流当画手，人越多越热闹。",
    categories: ["party", "compete"],
    accent: "#FF9F0A",
    accent2: "#FF375F",
    deep: "#351b0b",
    cover: "drawguess",
    players: 2,
    party: { min: 3, max: 8 },
    online: true,
    badge: "3–8 人",
    variants: [{ id: "classic", label: "标准", note: "3–8 人 · 3 轮" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "你画我猜总分",
      unit: "分",
      empty: "还没有人画过第一笔，喊上朋友来一局吧。",
    },
  },
  {
    id: "werewolf",
    name: "狼人杀",
    en: "WEREWOLF",
    tagline: "天黑请闭眼，天亮找狼",
    description:
      "6–8 人简化狼人杀：狼人夜里刀人，预言家查验身份，白天讨论后投票放逐。阵营胜利才算赢。",
    categories: ["party", "compete"],
    accent: "#5E5CE6",
    accent2: "#1C1C2E",
    deep: "#121024",
    cover: "werewolf",
    players: 2,
    party: { min: 6, max: 8 },
    online: true,
    badge: "6–8 人",
    variants: [{ id: "classic", label: "简化局", note: "6–8 人 · 狼人/预言家/村民" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "狼人杀胜场",
      unit: "胜",
      empty: "还没有人赢下狼人杀，天黑请闭眼。",
    },
  },
  {
    id: "uno",
    name: "UNO 色彩牌",
    en: "UNO",
    tagline: "出牌、换色、抢最后一张",
    description:
      "2–4 人在线 UNO：同色或同数字出牌，跳过、反转、+2、+4 和万能换色。先把手里牌出完的人赢。",
    categories: ["party", "compete"],
    accent: "#FF4D4F",
    accent2: "#FFC53D",
    deep: "#26121a",
    cover: "uno",
    players: 2,
    party: { min: 2, max: 4 },
    online: true,
    badge: "2–4 人",
    variants: [{ id: "classic", label: "经典", note: "2–4 人 · 108 张牌" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "UNO 胜场",
      unit: "胜",
      empty: "还没有人打出最后一张牌，来开一局。",
    },
  },
  {
    id: "undercover",
    name: "谁是卧底",
    en: "UNDERCOVER",
    tagline: "同一桌人，有人词不一样",
    description:
      "4–8 人派对：平民拿到同一个词，卧底拿到相近但不同的词。轮流描述、投票找出卧底；活到最后卧底赢。",
    categories: ["party", "classic"],
    accent: "#9B6BFF",
    accent2: "#FF7A9E",
    deep: "#1c1438",
    cover: "undercover",
    players: 2,
    party: { min: 4, max: 8 },
    online: true,
    badge: "4–8 人",
    variants: [{ id: "classic", label: "经典", note: "4–8 人 · 描述投票" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "卧底胜场",
      unit: "胜",
      empty: "还没有人成功隐藏身份，来挑战一局。",
    },
  },
  {
    id: "klondike",
    name: "纸牌接龙",
    en: "KLONDIKE",
    tagline: "翻牌、接龙、把关卡清空",
    description:
      "经典 Klondike 纸牌：7 列牌堆、4 个花色收牌区，按红黑交替降序叠牌，把 52 张牌全部收回 foundation 就赢。",
    categories: ["classic", "puzzle"],
    accent: "#E64545",
    accent2: "#2C7A4B",
    deep: "#0c2419",
    cover: "klondike",
    players: 1,
    online: false,
    badge: "7 列接龙",
    variants: [
      { id: "draw1", label: "抽 1 张", note: "轻松" },
      { id: "draw3", label: "抽 3 张", note: "挑战" },
    ],
    defaultVariant: "draw1",
    leaderboard: { metric: "time", title: "最快通关", unit: "秒", empty: "还没有人清空牌桌。" },
  },
  {
    id: "blackjack",
    name: "21 点",
    en: "BLACKJACK",
    tagline: "要牌还是停牌，接近 21",
    description:
      "经典 21 点：和庄家比点数，A 算 1 或 11；可以要牌、停牌、首两张双倍。别超过 21 点。",
    categories: ["classic", "compete"],
    accent: "#0E7A55",
    accent2: "#F4C95D",
    deep: "#0c241b",
    cover: "blackjack",
    players: 1,
    online: false,
    badge: "庄家 17 停",
    variants: [{ id: "classic", label: "经典", note: "庄家 17 停" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高余额", unit: "分", empty: "还没有人赢过庄家。" },
  },
  {
    id: "checkers",
    name: "国际跳棋",
    en: "CHECKERS",
    tagline: "斜线吃子，到底线升王",
    description:
      "8×8 国际跳棋简化规则：斜走、吃子、连吃、升王；支持人机三档和双人同屏。",
    categories: ["board", "compete", "classic"],
    accent: "#B5651D",
    accent2: "#F2E8CF",
    deep: "#24160c",
    cover: "checkers",
    players: 2,
    online: false,
    badge: "双人",
    variants: [{ id: "classic", label: "经典", note: "8×8" }],
    defaultVariant: "classic",
    leaderboard: { metric: "wins", title: "胜场", unit: "胜", empty: "还没有人赢下国际跳棋。" },
  },
  {
    id: "dots",
    name: "点格棋",
    en: "DOTS & BOXES",
    tagline: "连成方框，多占一格",
    description:
      "6×6 点阵，轮流画横线或竖线；闭合一个格子就得分并继续。支持人机与双人同屏。",
    categories: ["board", "compete", "classic"],
    accent: "#20B2AA",
    accent2: "#FFB703",
    deep: "#0b2424",
    cover: "dots",
    players: 2,
    online: false,
    badge: "双人",
    variants: [{ id: "classic", label: "经典", note: "6×6 点阵" }],
    defaultVariant: "classic",
    leaderboard: { metric: "wins", title: "胜场", unit: "胜", empty: "还没有人占满格子。" },
  },
  {
    id: "sudoku",
    name: "数独",
    en: "SUDOKU",
    tagline: "每行每列，1–9 不重复",
    description:
      "经典 9×9 数独，三档难度、数字键盘、冲突提示；每行、每列、每个 3×3 宫都必须是 1–9。",
    categories: ["puzzle", "classic"],
    accent: "#4361EE",
    accent2: "#4CC9F0",
    deep: "#0c1230",
    cover: "sudoku",
    players: 1,
    online: false,
    badge: "烧脑",
    variants: [
      { id: "easy", label: "简单", note: "44+ 已知数" },
      { id: "normal", label: "普通", note: "34 已知数" },
      { id: "hard", label: "困难", note: "27–30 已知数" },
    ],
    defaultVariant: "easy",
    leaderboard: { metric: "time", title: "最快完成", unit: "秒", empty: "还没有人完成数独。" },
  },
  {
    id: "nonogram",
    name: "数织",
    en: "NONOGRAM",
    tagline: "看数字，织出图案",
    description:
      "根据行列数字提示涂格或标记 X，还原隐藏图案；5×5 与 10×10 多关卡。",
    categories: ["puzzle", "classic"],
    accent: "#8338EC",
    accent2: "#FFBE0B",
    deep: "#1a0e2e",
    cover: "nonogram",
    players: 1,
    online: false,
    badge: "烧脑",
    variants: [
      { id: "5x5", label: "5 × 5", note: "入门" },
      { id: "10x10", label: "10 × 10", note: "进阶" },
    ],
    defaultVariant: "5x5",
    leaderboard: { metric: "time", title: "最快完成", unit: "秒", empty: "还没有人解开第一幅图。" },
  },
  {
    id: "sokoban",
    name: "推箱子",
    en: "SOKOBAN",
    tagline: "把箱子推回目标点",
    description:
      "经典推箱子：方向键或滑动移动仓库工人，把箱子推到目标点；支持撤销、重开和多关卡。",
    categories: ["puzzle", "classic"],
    accent: "#C77D00",
    accent2: "#8E5A00",
    deep: "#24180a",
    cover: "sokoban",
    players: 1,
    online: false,
    badge: "烧脑",
    variants: [
      { id: "easy", label: "入门", note: "4 关" },
      { id: "normal", label: "进阶", note: "4 关" },
      { id: "hard", label: "挑战", note: "4 关" },
    ],
    defaultVariant: "easy",
    leaderboard: { metric: "time", title: "最快通关", unit: "秒", empty: "还没有人推完第一关。" },
  },
  {
    id: "breakout",
    name: "打砖块",
    en: "BREAKOUT",
    tagline: "挡板接球，打光砖块",
    description:
      "移动挡板反弹小球，打掉所有砖块；球速越来越快，多关卡、分数和生命。",
    categories: ["compete", "classic"],
    accent: "#FF6B35",
    accent2: "#F7C59F",
    deep: "#1c0d1c",
    cover: "breakout",
    players: 1,
    online: false,
    badge: "街机",
    variants: [{ id: "classic", label: "经典", note: "多关卡" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人打光第一面砖墙。" },
  },
  {
    id: "flappy",
    name: "像素鸟",
    en: "FLAPPY",
    tagline: "点一下，飞过管道",
    description:
      "点击 / 空格拍翅膀，穿过一根根管道；速度越来越快，看看能飞多远。",
    categories: ["compete", "classic"],
    accent: "#F9C74F",
    accent2: "#43AA8B",
    deep: "#0d2b2c",
    cover: "flappy",
    players: 1,
    online: false,
    badge: "街机",
    variants: [{ id: "classic", label: "经典", note: "无尽管道" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人飞过第一根管道。" },
  },
  {
    id: "whack",
    name: "打地鼠",
    en: "WHACK-A-MOLE",
    tagline: "冒头就打，别打空",
    description:
      "3×3 地洞随机冒地鼠，点击 / 触摸命中得分，连击加成；时间结束结算。",
    categories: ["compete", "classic"],
    accent: "#FFB703",
    accent2: "#8E6B00",
    deep: "#241b08",
    cover: "whack",
    players: 1,
    online: false,
    badge: "街机",
    variants: [{ id: "classic", label: "经典", note: "30 秒" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人打到第一只地鼠。" },
  },
  {
    id: "wordguess",
    name: "猜单词",
    en: "WORD GUESS",
    tagline: "五次机会，猜出隐藏单词",
    description:
      "Wordle 式猜词：每次输入一个 5 字母单词，绿/黄/灰告诉你位置是否正确。6 次机会猜中隐藏单词。",
    categories: ["puzzle", "classic"],
    accent: "#6AAA64",
    accent2: "#FFC53D",
    deep: "#0d2417",
    cover: "wordguess",
    players: 1,
    online: false,
    badge: "热门",
    variants: [{ id: "classic", label: "经典", note: "6 次机会" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快猜中", unit: "秒", empty: "还没有人猜中隐藏单词。" },
  },
  {
    id: "blockpuzzle",
    name: "方块拼图",
    en: "BLOCK PUZZLE",
    tagline: "放下方块，填满整行",
    description:
      "把随机方块拖进 8×8 棋盘，填满一行或一列就消除。棋盘放不下就结束，连击拿高分。",
    categories: ["compete", "classic"],
    accent: "#FF8A3D",
    accent2: "#6C5CE7",
    deep: "#1a1024",
    cover: "blockpuzzle",
    players: 1,
    online: false,
    badge: "爆款",
    variants: [{ id: "classic", label: "经典", note: "8×8" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人填满第一行。" },
  },
  {
    id: "watersort",
    name: "倒水排序",
    en: "WATER SORT",
    tagline: "把颜色分层倒回同色",
    description:
      "每根试管最多 4 层颜色，点击倒水让同色聚在一起；只能倒进同色或空试管。关卡越往后越烧脑。",
    categories: ["puzzle", "classic"],
    accent: "#38BDF8",
    accent2: "#F472B6",
    deep: "#0b2333",
    cover: "watersort",
    players: 1,
    online: false,
    badge: "解压",
    variants: [{ id: "classic", label: "经典", note: "30 关" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快通关", unit: "秒", empty: "还没有人倒完第一关。" },
  },
  {
    id: "mahjong",
    name: "麻将连连看",
    en: "MAHJONG SOLITAIRE",
    tagline: "找对子，清空牌山",
    description:
      "经典麻将连连看：点击两张相同且没有被挡住的牌消除，清空整座牌山。电脑端大屏体验最佳。",
    categories: ["puzzle", "classic"],
    accent: "#D9485F",
    accent2: "#F5C15C",
    deep: "#2a0d16",
    cover: "mahjong",
    players: 1,
    online: false,
    platforms: "desktop",
    badge: "电脑端",
    launchedAt: "2026-11-13T11:00:00+08:00",
    variants: [{ id: "classic", label: "经典", note: "乌龟布局" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快清空", unit: "秒", empty: "还没有人清空牌山。" },
  },
  {
    id: "lightsout",
    name: "点灯",
    en: "LIGHTS OUT",
    tagline: "点亮全部，还是全部熄灭",
    description:
      "点击一盏灯会同时翻转它和上下左右；把 5×5 灯阵全部熄灭。步数越少越厉害。",
    categories: ["puzzle", "classic"],
    accent: "#FBBF24",
    accent2: "#6366F1",
    deep: "#17133a",
    cover: "lightsout",
    players: 1,
    online: false,
    badge: "逻辑",
    variants: [{ id: "classic", label: "经典", note: "5×5" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快熄灭", unit: "秒", empty: "还没有人关掉所有灯。" },
  },
  {
    id: "trivia",
    name: "知识问答",
    en: "TRIVIA",
    tagline: "抢答、得分、拿下第一",
    description:
      "2–8 人在线答题：每轮一道四选一，答对得分，共 5 题。和房间里的朋友比比谁的知识面更广。",
    categories: ["party", "compete"],
    accent: "#7C3AED",
    accent2: "#FBBF24",
    deep: "#160d33",
    cover: "trivia",
    players: 2,
    party: { min: 2, max: 8 },
    online: true,
    badge: "2–8 人",
    variants: [{ id: "classic", label: "经典", note: "5 题 · 四选一" }],
    defaultVariant: "classic",
    leaderboard: { metric: "wins", title: "问答胜场", unit: "胜", empty: "还没有人拿下问答第一。" },
  },
  {
    id: "wordsearch",
    name: "找单词",
    en: "WORD SEARCH",
    tagline: "在字母海里找出隐藏单词",
    description:
      "从横、竖、斜方向找出单词表里的词，找齐即过关；内置动物、水果、国家、日常多个主题。",
    categories: ["puzzle", "classic"],
    accent: "#2A9D8F",
    accent2: "#E9C46A",
    deep: "#0d2a26",
    cover: "wordsearch",
    players: 1,
    online: false,
    badge: "热门",
    variants: [{ id: "classic", label: "经典", note: "10×10" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快找齐", unit: "秒", empty: "还没有人找齐单词。" },
  },
  {
    id: "unblock",
    name: "华容道",
    en: "UNBLOCK",
    tagline: "挪开方块，让红块出去",
    description:
      "6×6 滑块华容道：横向/纵向移动方块，把红色方块移到右侧出口。20 个关卡，步数越少越好。",
    categories: ["puzzle", "classic"],
    accent: "#E76F51",
    accent2: "#F4D35E",
    deep: "#2a1210",
    cover: "unblock",
    players: 1,
    online: false,
    badge: "烧脑",
    launchedAt: "2026-11-13T09:00:00+08:00",
    variants: [{ id: "classic", label: "经典", note: "20 关" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快通关", unit: "秒", empty: "还没有人让红块出去。" },
  },
  {
    id: "match3",
    name: "三消",
    en: "MATCH 3",
    tagline: "交换相邻，连成三颗",
    description:
      "8×8 糖果三消：交换相邻宝石，三颗以上同色消除，下落补新并连锁。连击越高分越高。",
    categories: ["compete", "classic"],
    accent: "#FF6B9D",
    accent2: "#FFD166",
    deep: "#2a0e1d",
    cover: "match3",
    players: 1,
    online: false,
    badge: "爆款",
    variants: [{ id: "classic", label: "经典", note: "8×8 · 连锁" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人连出三消。" },
  },
  {
    id: "bingo",
    name: "宾果",
    en: "BINGO",
    tagline: "叫到号码就盖章，先连成线",
    description:
      "2–8 人在线宾果：每人一张 5×5 卡，系统自动叫号，先连成横/竖/斜线的人获胜。",
    categories: ["party", "compete"],
    accent: "#2563EB",
    accent2: "#F59E0B",
    deep: "#0b1d3a",
    cover: "bingo",
    players: 2,
    party: { min: 2, max: 8 },
    online: true,
    badge: "2–8 人",
    variants: [{ id: "classic", label: "经典", note: "5×5 · 自动叫号" }],
    defaultVariant: "classic",
    leaderboard: { metric: "wins", title: "宾果胜场", unit: "胜", empty: "还没有人连成宾果线。" },
  },
  {
    id: "jokerpoker",
    name: "小丑扑克",
    en: "JOKER POKER",
    tagline: "扑克牌型 × 小丑，越叠越离谱",
    description:
      "原创扑克肉鸽：每轮抽 8 张选 5 张出牌，用扑克牌型拿筹码和倍率；商店买小丑叠加成，挑战越来越高的盲注。",
    categories: ["compete", "classic"],
    accent: "#E63946",
    accent2: "#F1C40F",
    deep: "#1b0b10",
    cover: "jokerpoker",
    players: 1,
    online: false,
    badge: "Steam 爆款灵感",
    variants: [{ id: "classic", label: "经典", note: "无尽盲注" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人叠出小丑 Combo。" },
  },
  {
    id: "survivor",
    name: "怪潮幸存者",
    en: "SURVIVOR",
    tagline: "自动开火，活过五分钟",
    description:
      "俯视角自动射击幸存者：移动躲怪、自动开火、升级三选一，撑过 5 分钟怪潮和精英。",
    categories: ["compete", "classic"],
    accent: "#22C55E",
    accent2: "#EF4444",
    deep: "#0b1a10",
    cover: "survivor",
    players: 1,
    online: false,
    badge: "Steam 爆款灵感",
    variants: [{ id: "classic", label: "经典", note: "5 分钟" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人活过第一波怪潮。" },
  },
  {
    id: "metro",
    name: "地铁规划",
    en: "METRO",
    tagline: "画线、通车、别让车站挤爆",
    description:
      "极简地铁规划：拖动连接车站，列车自动运客，乘客去往同形状车站；线路有限，车站拥挤就结束。",
    categories: ["puzzle", "classic"],
    accent: "#F59E0B",
    accent2: "#0EA5E9",
    deep: "#101827",
    cover: "metro",
    players: 1,
    online: false,
    badge: "Steam 好评如潮灵感",
    variants: [{ id: "classic", label: "经典", note: "3 条线" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "运送乘客", unit: "人", empty: "还没有人让城市动起来。" },
  },
  {
    id: "tileville",
    name: "田园拼图",
    en: "TILEVILLE",
    tagline: "拼一块田，长一座村",
    description:
      "原创板块拼接：旋转手牌板块，让森林、田野、河流、村庄边缘相接；完成任务解锁新板块，拼出更大的田园。",
    categories: ["puzzle", "classic"],
    accent: "#84CC16",
    accent2: "#F59E0B",
    deep: "#12200d",
    cover: "tileville",
    players: 1,
    online: false,
    badge: "Steam 好评灵感",
    variants: [{ id: "classic", label: "经典", note: "无尽板块" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人拼出第一座村庄。" },
  },
  {
    id: "luckyslots",
    name: "幸运老虎机",
    en: "LUCKY SLOTS",
    tagline: "转出金币，交得起租金",
    description:
      "原创老虎机肉鸽：3×3 符号连线赚金币，买新符号和升级，每 3 转交一次递增租金。撑得越久分越高。",
    categories: ["compete", "classic"],
    accent: "#A855F7",
    accent2: "#FACC15",
    deep: "#170d27",
    cover: "luckyslots",
    players: 1,
    online: false,
    badge: "Steam 好评灵感",
    variants: [{ id: "classic", label: "经典", note: "无尽轮" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高金币", unit: "金", empty: "还没有人转出第一桶金。" },
  },
  {
    id: "towerdefense",
    name: "塔防",
    en: "TOWER DEFENSE",
    tagline: "建塔、升级、守住基地",
    description:
      "敌人沿路线进攻基地：建箭塔/炮塔/冰塔，升级或出售，挡住 10 波怪潮和最终 Boss。",
    categories: ["compete", "classic"],
    accent: "#F59E0B",
    accent2: "#0EA5E9",
    deep: "#101827",
    cover: "towerdefense",
    players: 1,
    online: false,
    badge: "策略",
    launchedAt: "2026-11-12T12:00:00+08:00",
    variants: [{ id: "classic", label: "经典", note: "10 波" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人守住基地。" },
  },
  {
    id: "minigolf",
    name: "迷你高尔夫",
    en: "MINI GOLF",
    tagline: "拖杆、瞄准、一杆进洞",
    description:
      "2D 迷你高尔夫：拖动瞄准和力度，利用反弹、弯道和障碍，用尽量少的杆数打完 6 个洞。",
    categories: ["compete", "classic"],
    accent: "#22C55E",
    accent2: "#84CC16",
    deep: "#0b2414",
    cover: "minigolf",
    players: 1,
    online: false,
    badge: "运动",
    launchedAt: "2026-11-12T18:00:00+08:00",
    variants: [{ id: "classic", label: "经典", note: "6 洞" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快完成", unit: "秒", empty: "还没有人打完第一洞。" },
  },
  {
    id: "fruitninja",
    name: "水果忍者",
    en: "FRUIT NINJA",
    tagline: "滑一刀，切开所有水果",
    description:
      "水果从下方抛起，滑动屏幕连续切开；切中炸弹会扣命。60 秒/3 条命，连击越高分越高。",
    categories: ["compete", "classic"],
    accent: "#EF4444",
    accent2: "#FACC15",
    deep: "#200b0b",
    cover: "fruitninja",
    players: 1,
    online: false,
    badge: "街机",
    launchedAt: "2026-11-12T15:00:00+08:00",
    variants: [{ id: "classic", label: "经典", note: "60 秒" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人切开第一颗水果。" },
  },
  {
    id: "crossy",
    name: "过马路",
    en: "CROSSY",
    tagline: "一跳一格，别被车撞到",
    description:
      "一格格向前跳，穿过车道、河流和铁轨；被撞或落水结束，走得越远分越高。",
    categories: ["compete", "classic"],
    accent: "#84CC16",
    accent2: "#F59E0B",
    deep: "#10200c",
    cover: "crossy",
    players: 1,
    online: false,
    badge: "休闲",
    variants: [{ id: "classic", label: "经典", note: "无尽" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最远距离", unit: "格", empty: "还没有人安全过第一条马路。" },
  },
  {
    id: "slingshot",
    name: "弹弓小鸟",
    en: "SLINGSHOT",
    tagline: "拉弓、松手、砸倒靶子",
    description:
      "拖动弹弓调整角度和力度，弹珠飞出撞倒方块/靶子；每关弹珠有限，至少 8 关。",
    categories: ["puzzle", "compete", "classic"],
    accent: "#F97316",
    accent2: "#38BDF8",
    deep: "#201006",
    cover: "slingshot",
    players: 1,
    online: false,
    badge: "物理",
    variants: [{ id: "classic", label: "经典", note: "8 关" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人打中第一个靶子。" },
  },
  {
    id: "cutrope",
    name: "割绳子",
    en: "CUT THE ROPE",
    tagline: "切断绳子，让糖果落进嘴里",
    description:
      "滑动切断绳索，让糖果吃到三颗星星并落进小怪物嘴里；物理摆动、12 个原创关卡。",
    categories: ["puzzle", "classic"],
    accent: "#A3E635",
    accent2: "#38BDF8",
    deep: "#102014",
    cover: "cutrope",
    players: 1,
    online: false,
    badge: "物理益智",
    variants: [{ id: "classic", label: "经典", note: "14 关" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快通关", unit: "秒", empty: "还没有人喂到第一颗糖果。" },
  },
  {
    id: "hanoi",
    name: "汉诺塔",
    en: "TOWER OF HANOI",
    tagline: "移动圆盘，不能大压小",
    description:
      "经典汉诺塔：把整座塔从左边移到右边，每次只能移动一个圆盘，大盘不能压在小盘上。",
    categories: ["puzzle", "classic"],
    accent: "#F97316",
    accent2: "#FACC15",
    deep: "#221006",
    cover: "hanoi",
    players: 1,
    online: false,
    badge: "逻辑",
    variants: [
      { id: "3", label: "3 层", note: "7 步最优" },
      { id: "4", label: "4 层", note: "15 步最优" },
      { id: "5", label: "5 层", note: "31 步最优" },
    ],
    defaultVariant: "3",
    leaderboard: { metric: "time", title: "最快完成", unit: "秒", empty: "还没有人把塔搬完。" },
  },
  {
    id: "battleship",
    name: "海战",
    en: "BATTLESHIP",
    tagline: "10×10 海域，先击沉对手",
    description:
      "2 人在线海战：10×10 棋盘，5 艘战舰随机布阵；轮流开火，命中/未命中公开，先击沉对手全部战舰获胜。",
    categories: ["party", "compete"],
    accent: "#0EA5E9",
    accent2: "#F97316",
    deep: "#071d2c",
    cover: "battleship",
    players: 2,
    party: { min: 2, max: 2 },
    online: true,
    badge: "2 人",
    variants: [{ id: "classic", label: "经典", note: "10×10 · 5 艘" }],
    defaultVariant: "classic",
    leaderboard: { metric: "wins", title: "海战胜场", unit: "胜", empty: "还没有人击沉对手舰队。" },
  },
  {
    id: "kakuro",
    name: "数谜",
    en: "KAKURO",
    tagline: "看提示和，填 1–9 不重复",
    description:
      "交叉数字谜题：每行/列提示和，填入 1–9 且不重复；三档难度、计时、冲突提示。",
    categories: ["puzzle", "classic"],
    accent: "#6366F1",
    accent2: "#F59E0B",
    deep: "#111333",
    cover: "kakuro",
    players: 1,
    online: false,
    badge: "烧脑",
    variants: [{ id: "classic", label: "经典", note: "三档难度" }],
    defaultVariant: "classic",
    leaderboard: { metric: "time", title: "最快完成", unit: "秒", empty: "还没有人填完第一道数谜。" },
  },
  {
    id: "mastermind",
    name: "猜颜色",
    en: "MASTERMIND",
    tagline: "六次机会，猜中颜色顺序",
    description:
      "经典密码破解：4 个颜色位置，每次猜测后黑/白点告诉你位置和颜色是否正确，最多 10 次。",
    categories: ["puzzle", "classic"],
    accent: "#EC4899",
    accent2: "#22D3EE",
    deep: "#24101f",
    cover: "mastermind",
    players: 1,
    online: false,
    badge: "逻辑",
    variants: [{ id: "classic", label: "经典", note: "4 位 · 6 色" }],
    defaultVariant: "classic",
    leaderboard: { metric: "wins", title: "破解胜场", unit: "胜", empty: "还没有人破解密码。" },
  },
  {
    id: "basketball",
    name: "投篮",
    en: "BASKETBALL",
    tagline: "拖拽弧度，投进篮筐",
    description:
      "拖拽瞄准和力度投篮，篮球抛物线进筐；60 秒内尽量多得分，连续命中加分。",
    categories: ["compete", "classic"],
    accent: "#F97316",
    accent2: "#FACC15",
    deep: "#221006",
    cover: "basketball",
    players: 1,
    online: false,
    badge: "运动",
    variants: [{ id: "classic", label: "经典", note: "60 秒" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人投进第一球。" },
  },
  {
    id: "darts",
    name: "飞镖",
    en: "DARTS",
    tagline: "瞄准靶心，三镖制胜",
    description:
      "拖拽/点击投掷飞镖，靶环得分；每轮 3 镖，501 分倒扣到 0 或 10 轮总分挑战。",
    categories: ["compete", "classic"],
    accent: "#DC2626",
    accent2: "#16A34A",
    deep: "#1a0b0b",
    cover: "darts",
    players: 1,
    online: false,
    badge: "运动",
    variants: [{ id: "classic", label: "经典", note: "3 镖/轮" }],
    defaultVariant: "classic",
    leaderboard: { metric: "score", title: "最高分", unit: "分", empty: "还没有人投中靶心。" },
  },
  {
    id: "maze",
    name: "迷宫",
    en: "MAZE",
    tagline: "找到出口，别走回头路",
    description:
      "随机生成迷宫，从入口走到出口；方向键/滑动/屏幕方向按钮，计时和步数，多档尺寸。",
    categories: ["puzzle", "classic"],
    accent: "#8B5CF6",
    accent2: "#22C55E",
    deep: "#150d28",
    cover: "maze",
    players: 1,
    online: false,
    badge: "益智",
    variants: [
      { id: "easy", label: "简单", note: "11×11" },
      { id: "normal", label: "普通", note: "15×15" },
      { id: "hard", label: "困难", note: "21×21" },
    ],
    defaultVariant: "easy",
    leaderboard: { metric: "time", title: "最快出口", unit: "秒", empty: "还没有人走出第一座迷宫。" },
  },
  {
    id: "mancala",
    name: "播棋",
    en: "MANCALA",
    tagline: "一坑一坑播种子",
    description:
      "经典播棋：选一个坑抓起种子顺时针播撒，落进自己仓库可继续；最后仓库种子多者获胜。支持人机与双人同屏。",
    categories: ["board", "compete", "classic"],
    accent: "#D97706",
    accent2: "#84CC16",
    deep: "#201607",
    cover: "mancala",
    players: 2,
    online: false,
    badge: "双人",
    variants: [{ id: "classic", label: "经典", note: "人机 / 双人" }],
    defaultVariant: "classic",
    leaderboard: { metric: "wins", title: "胜场", unit: "胜", empty: "还没有人赢下播棋。" },
  },
  {
    id: "stack",
    name: "堆叠塔",
    en: "STACK",
    tagline: "一块一块，叠到云端",
    description:
      "看准时机落下方块，切掉多余部分，塔越叠越高。方块会越来越小、速度越来越快，你能叠到多少层？",
    categories: ["compete", "classic"],
    accent: "#FF9F45",
    accent2: "#6C5CE7",
    deep: "#2b1838",
    cover: "stack",
    players: 1,
    online: false,
    badge: "一键上手",
    variants: [{ id: "classic", label: "经典", note: "越叠越高" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "最高层数",
      unit: "层",
      empty: "还没有人开始叠塔，点一下就能玩。",
    },
  },
  {
    id: "bubble",
    name: "泡泡龙",
    en: "BUBBLE SHOOTER",
    tagline: "瞄准、发射、三连消",
    description:
      "经典泡泡龙：瞄准发射彩色泡泡，三颗同色就能消除，悬空泡泡会整串掉落。泡泡持续下压，看看你能撑多久。",
    categories: ["puzzle", "classic"],
    accent: "#19C6D8",
    accent2: "#FF5C8A",
    deep: "#072a3a",
    cover: "bubble",
    players: 1,
    online: false,
    badge: "经典必玩",
    variants: [{ id: "classic", label: "经典", note: "三消 · 连击" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "最高分",
      unit: "分",
      empty: "还没有人消掉第一串泡泡，来试试。",
    },
  },
  {
    id: "doodle",
    name: "跳跳兔",
    en: "DOODLE JUMP",
    tagline: "一蹦一跳，直上云端",
    description:
      "控制小兔子一路向上跳，踩弹簧、躲缺口、借移动平台越跳越高。高度就是分数，小心别掉下去。",
    categories: ["compete", "classic"],
    accent: "#7ED957",
    accent2: "#42A5F5",
    deep: "#0f2a35",
    cover: "doodle",
    players: 1,
    online: false,
    badge: "轻松上头",
    variants: [{ id: "classic", label: "经典", note: "一路向上" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "最高高度",
      unit: "分",
      empty: "还没有人跳过第一片云，来跳一次。",
    },
  },
  {
    id: "tictactoe",
    name: "井字棋",
    en: "TIC-TAC-TOE",
    tagline: "三步定胜负，先手很关键",
    description:
      "3 × 3 棋盘，X 先手，横、竖、斜任意方向先连成三个就赢。一局不到一分钟，最适合随时拉朋友来一把。",
    categories: ["compete", "board"],
    accent: "#FF375F",
    accent2: "#FF9F0A",
    deep: "#39101f",
    cover: "tictactoe",
    players: 2,
    online: true,
    badge: "极速对战",
    variants: [{ id: "classic", label: "标准", note: "3 × 3 · 三子连线" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "井字棋胜场",
      unit: "胜",
      empty: "还没有联机胜场，三子连线就能上榜。",
    },
  },
  {
    id: "connect4",
    name: "四子棋",
    en: "CONNECT FOUR",
    tagline: "四颗连成线，落下就无悔",
    description:
      "7 × 6 棋盘，轮流选一列落子，横向、纵向或斜向先连成四颗获胜。看似简单，其实每一步都在给对手挖坑。",
    categories: ["compete", "board"],
    accent: "#FF9500",
    accent2: "#FF375F",
    deep: "#3a1a0a",
    cover: "connect4",
    players: 2,
    online: true,
    badge: "新上线",
    variants: [{ id: "classic", label: "标准", note: "7 × 6 · 四子连线" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "四子棋胜场",
      unit: "胜",
      empty: "还没有联机胜场，连成四颗就能登榜。",
    },
  },
  {
    id: "reversi",
    name: "黑白棋",
    en: "REVERSI",
    tagline: "夹住就翻面，最后一子定输赢",
    description:
      "8 × 8 棋盘，落下棋子夹住对方的棋子就翻面。没有棋可下会自动跳过，终局棋子多的一方获胜。",
    categories: ["compete", "board"],
    accent: "#30B0C7",
    accent2: "#5E5CE6",
    deep: "#0d2535",
    cover: "reversi",
    players: 2,
    online: true,
    badge: "策略对战",
    variants: [{ id: "classic", label: "标准", note: "8 × 8 · 翻转棋子" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "黑白棋胜场",
      unit: "胜",
      empty: "还没有联机胜场，来翻转整盘棋。",
    },
  },
  {
    id: "jungle",
    name: "斗兽棋",
    en: "JUNGLE",
    tagline: "八兽过河，直捣兽穴",
    description:
      "7 × 9 经典斗兽棋：象、狮、虎、豹、狼、狗、猫、鼠各显神通。老鼠能下水、狮子老虎能跳河，踩陷阱、进兽穴都能翻盘。",
    categories: ["compete", "board"],
    accent: "#F5A623",
    accent2: "#E85D04",
    deep: "#3a2410",
    cover: "jungle",
    players: 2,
    online: true,
    badge: "可联机",
    variants: [{ id: "classic", label: "标准", note: "7 × 9 · 八兽斗智" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "斗兽棋胜场",
      unit: "胜",
      empty: "还没有人赢下斗兽棋，做第一个把兽旗插进对方兽穴的人。",
    },
  },
  {
    id: "pong",
    name: "泡泡乒乓",
    en: "PONG",
    tagline: "球拍一挥，先拿七分",
    description:
      "上下两块球拍，左右弹墙，先得 7 分获胜。可以打 AI、和朋友同屏，也能实时联机；球越打越快，考验反应和预判。",
    categories: ["compete", "classic"],
    accent: "#FF375F",
    accent2: "#34C759",
    deep: "#201018",
    cover: "pong",
    players: 2,
    online: true,
    badge: "实时联机",
    variants: [{ id: "classic", label: "标准", note: "先到 7 分 · 实时对战" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "泡泡乒乓胜场",
      unit: "胜",
      empty: "还没有人拿下乒乓首胜，先拉个朋友打一局吧。",
    },
  },
  {
    id: "doudizhu",
    name: "斗地主",
    en: "DOU DIZHU",
    tagline: "三个人，一副牌，谁是地主",
    description:
      "3 人在线斗地主：叫地主、抢底牌、出牌压牌，炸弹和王炸翻倍。和朋友开房间，体验完整的牌桌对局。",
    categories: ["party", "compete"],
    accent: "#D4A017",
    accent2: "#0E7A55",
    deep: "#10241b",
    cover: "doudizhu",
    players: 2,
    party: { min: 3, max: 3 },
    online: true,
    badge: "3 人",
    variants: [{ id: "classic", label: "经典", note: "3 人 · 54 张牌" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "斗地主胜场",
      unit: "胜",
      empty: "还没有人赢下第一局斗地主，快叫上两个朋友。",
    },
  },
  {
    id: "snake",
    name: "贪吃蛇",
    en: "SNAKE",
    tagline: "越吃越长，别咬到自己",
    description:
      "控制小蛇吃光地图上的果子，身体会越来越长。撞墙或咬到自己就结束，看看谁能在极速下拿到最高分。",
    categories: ["compete", "classic"],
    accent: "#34C759",
    accent2: "#FFCC00",
    deep: "#0f2a18",
    cover: "snake",
    players: 1,
    online: false,
    badge: "手速挑战",
    variants: [
      { id: "relaxed", label: "悠闲", note: "慢速 · 先热身" },
      { id: "normal", label: "标准", note: "经典速度" },
      { id: "fast", label: "极速", note: "每一步都要快" },
    ],
    defaultVariant: "normal",
    leaderboard: {
      metric: "score",
      title: "贪吃蛇最高分",
      unit: "分",
      empty: "还没有分数，吃下第一颗果子就能上榜。",
    },
  },
  {
    id: "tetris",
    name: "俄罗斯方块",
    en: "TETRIS",
    tagline: "方块落下，连消四行",
    description:
      "经典 10 × 20 俄罗斯方块：旋转、暂存、幽灵落点，一次消四行拿高分。等级越高下落越快，冲击全站和好友最高分。",
    categories: ["compete", "classic"],
    accent: "#6C5CE7",
    accent2: "#00CEC9",
    deep: "#1b1440",
    cover: "tetris",
    players: 1,
    badge: "高分挑战",
    online: false,
    variants: [
      { id: "classic", label: "经典", note: "10 × 20 · 标准速度" },
      { id: "fast", label: "极速", note: "下落更快 · 冲分" },
    ],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "俄罗斯方块最高分",
      unit: "分",
      empty: "还没有人消行，来一局俄罗斯方块抢占榜首。",
    },
  },
  {
    id: "2048",
    name: "2048",
    en: "2048",
    tagline: "合到 2048，顺便放空一下",
    description:
      "上下左右滑动合并相同数字，目标是凑出 2048。每次开局都随机，看你能不能超过自己的最高分。",
    categories: ["puzzle"],
    accent: "#FF9500",
    accent2: "#FFCC00",
    deep: "#3b2a0c",
    cover: "tiles",
    players: 1,
    online: false,
    badge: "超上瘾",
    variants: [{ id: "classic", label: "经典 4 × 4", note: "4 × 4 · 目标 2048" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "2048 最高分",
      unit: "分",
      empty: "还没有人上榜，第一块 2048 会是谁的？",
    },
  },
  {
    id: "memory",
    name: "记忆翻牌",
    en: "MEMORY",
    tagline: "翻两张，记住它们",
    description:
      "每次翻开两张牌，图案一样就配对成功。用最少的步数、最短的时间找齐所有配对，锻炼一下短期记忆。",
    categories: ["puzzle"],
    accent: "#30B0C7",
    accent2: "#5E5CE6",
    deep: "#0d2a35",
    cover: "memory",
    players: 1,
    online: false,
    variants: MEMORY_LEVELS.map((level) => ({
      id: level.id,
      label: level.label,
      note: level.note,
    })),
    defaultVariant: "normal",
    leaderboard: {
      metric: "score",
      title: "记忆翻牌最高分",
      unit: "分",
      empty: "还没有成绩，翻出一副好牌就能上榜。",
    },
  },
  {
    id: "slide",
    name: "数字华容道",
    en: "SLIDE PUZZLE",
    tagline: "把数字按顺序排好",
    description:
      "移动滑块，把 1 到 N 依序排好。每局都从可解的打乱状态开始，比的是步数和时间。",
    categories: ["puzzle"],
    accent: "#AF52DE",
    accent2: "#5E5CE6",
    deep: "#2a1235",
    cover: "slide",
    players: 1,
    online: false,
    variants: SLIDE_LEVELS.map((level) => ({
      id: level.id,
      label: level.label,
      note: level.note,
    })),
    defaultVariant: "easy",
    leaderboard: {
      metric: "score",
      title: "华容道最高分",
      unit: "分",
      empty: "还没有人排好，来拿走第一个高分。",
    },
  },
  {
    id: "empirestrikes",
    name: "帝国反击",
    en: "EMPIRE STRIKES",
    tagline: "银河兵棋，十回合定胜负",
    description:
      "2 人在线银河兵棋：帝国要在 10 回合内找到并攻陷反抗军的秘密基地，反抗军则靠机动与战略任务拖垮帝国。六角格地图、指挥点交替激活、d6 骰池战斗、补给线，还有层层战争迷雾。",
    categories: ["compete", "board"],
    accent: "#E0703A",
    accent2: "#3FB6A6",
    deep: "#101426",
    cover: "empirestrikes",
    players: 2,
    online: true,
    badge: "10 回合",
    launchedAt: "2026-11-12T10:00:00+08:00",
    variants: [
      { id: "classic", label: "标准战役", note: "10 回合 · 帝国 vs 反抗军" },
    ],
    defaultVariant: "classic",
    leaderboard: {
      metric: "wins",
      title: "帝国反击胜场",
      unit: "胜",
      empty: "还没有人打完第一场战役，来当第一个指挥官。",
    },
  },
  {
    id: "idiomguess",
    name: "成语猜词",
    en: "IDIOM GUESS",
    tagline: "成语版 Wordle，六次机会",
    description:
      "汉兜式猜成语：每次输入一个四字成语，绿/黄/灰告诉你每个字的位置是否正确。6 次机会猜中隐藏成语，内置常见成语词库与释义。",
    categories: ["puzzle", "classic"],
    accent: "#6AAA64",
    accent2: "#F4A261",
    deep: "#12240f",
    cover: "wordguess",
    players: 1,
    online: false,
    badge: "新游",
    launchedAt: "2026-12-02T22:40:00+08:00",
    variants: [{ id: "classic", label: "经典", note: "6 次机会" }],
    defaultVariant: "classic",
    leaderboard: {
      metric: "time",
      title: "最快猜中",
      unit: "秒",
      empty: "还没有人猜中隐藏成语。",
    },
  },
  {
    id: "typingspeed",
    name: "打字测速",
    en: "TYPING SPEED",
    tagline: "30 秒，看看你能打多快",
    description:
      "Monkeytype 式打字测速：屏幕上滚动一串常见英文单词，照着打，空格切词。实时统计 WPM 与准确率，计时结束自动结算。",
    categories: ["compete", "classic"],
    accent: "#7DD3FC",
    accent2: "#6366F1",
    deep: "#0c1c2b",
    cover: "wordsearch",
    players: 1,
    online: false,
    badge: "新游",
    launchedAt: "2026-12-02T22:40:00+08:00",
    variants: [
      { id: "t30", label: "30 秒", note: "短平快" },
      { id: "t60", label: "60 秒", note: "马拉松" },
    ],
    defaultVariant: "t30",
    leaderboard: {
      metric: "score",
      title: "最高 WPM",
      unit: "WPM",
      empty: "还没有人测过打字速度。",
    },
  },
  {
    id: "hextris",
    name: "六边形消消乐",
    en: "HEXTRIS",
    tagline: "旋转六边形，三连消除",
    description:
      "Hextris 玩法：彩色小方块从六个方向落下，左右旋转六边形接住它们。同一侧三块同色就连成一线消除，叠太高就结束，连击分数翻倍。",
    categories: ["classic", "puzzle"],
    accent: "#FF6B6B",
    accent2: "#FFD93D",
    deep: "#26100f",
    cover: "match3",
    players: 1,
    online: false,
    badge: "新游",
    launchedAt: "2026-12-02T22:40:00+08:00",
    variants: [
      { id: "classic", label: "经典", note: "速度渐进" },
      { id: "chill", label: "慢速", note: "适合上手" },
    ],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "最高分",
      unit: "分",
      empty: "还没有人转过第一圈六边形。",
    },
  },
  {
    id: "trexrun",
    name: "恐龙跑酷",
    en: "T-REX RUN",
    tagline: "断网小恐龙，越跑越快",
    description:
      "Chrome 断网小恐龙跑酷：点按或空格起跳躲开仙人掌，偶尔还要躲低飞的翼龙。速度越来越快，看你能跑多远。",
    categories: ["classic", "compete"],
    accent: "#8E8E93",
    accent2: "#34C759",
    deep: "#1d1d1f",
    cover: "crossy",
    players: 1,
    online: false,
    badge: "新游",
    launchedAt: "2026-12-02T22:40:00+08:00",
    variants: [
      { id: "classic", label: "白天", note: "经典荒漠" },
      { id: "night", label: "黑夜", note: "夜跑限定" },
    ],
    defaultVariant: "classic",
    leaderboard: {
      metric: "score",
      title: "最远距离",
      unit: "米",
      empty: "还没有人跑出第一步。",
    },
  },
];

export const MINI_GAME_IDS: readonly MiniGameId[] = MINI_GAMES.map(
  (game) => game.id,
);

export const MINIAPPS_RECENT_LIMIT = 6;
export const MINIAPPS_LEADERBOARD_LIMIT = 20;
export const MINIAPPS_FEED_LIMIT = 8;
/** 单人游戏一局最多上报多少分；服务端按这个上限收口，防止明显异常的记录。 */
export const MINIAPPS_MAX_SCORE = 2_000_000;
/** 一局最长按 12 小时算，超过就按 12 小时落库。 */
export const MINIAPPS_MAX_DURATION_MS = 12 * 60 * 60 * 1000;

// ---------- 新游上架 / 免费试玩 / 试玩任务 ----------

/** 「新游」展示窗口：上架后 14 天内出现在新游榜、可做试玩任务。 */
export const MINI_GAME_NEW_DAYS = 14;
/** 新游免费试玩窗口：上架前 3 天付费游戏也免费玩。 */
export const MINI_GAME_FREE_TRIAL_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;
export const MINI_GAME_NEW_WINDOW_MS = MINI_GAME_NEW_DAYS * DAY_MS;
export const MINI_GAME_FREE_TRIAL_MS = MINI_GAME_FREE_TRIAL_DAYS * DAY_MS;

/** 一个游戏的上架状态（只对填了 launchedAt 的游戏返回）。 */
export type MiniGameLaunchInfo = {
  launchedAt: number;
  /** 免费试玩结束时间；免费游戏也返回，只是没有解锁意义。 */
  freeTrialEndsAt: number;
  /** 新游展示结束时间（上架 + 14 天）。 */
  newWindowEndsAt: number;
  /** 是否还在新游展示期内（也是试玩任务的开放窗口）。 */
  isNew: boolean;
  /** 是否在上架前 3 天的免费试玩期内。 */
  freeTrial: boolean;
  /** 免费试玩剩余毫秒；不在试玩期为 0。 */
  freeTrialRemainingMs: number;
  /** 新游展示剩余毫秒；不在新游期为 0。 */
  newRemainingMs: number;
};

/**
 * 计算一个游戏的上架状态。`now` 显式传入，客户端倒计时 / 服务端判定共用，
 * 测试也能直接覆盖时间边界。
 */
export function miniGameLaunchInfo(
  game: MiniGameDefinition,
  now = Date.now(),
): MiniGameLaunchInfo | null {
  if (!game.launchedAt) return null;
  const launchedAt = Date.parse(game.launchedAt);
  if (!Number.isFinite(launchedAt)) return null;
  const freeTrialEndsAt = launchedAt + MINI_GAME_FREE_TRIAL_MS;
  const newWindowEndsAt = launchedAt + MINI_GAME_NEW_WINDOW_MS;
  const isNew = now >= launchedAt && now < newWindowEndsAt;
  const freeTrial = now >= launchedAt && now < freeTrialEndsAt;
  return {
    launchedAt,
    freeTrialEndsAt,
    newWindowEndsAt,
    isNew,
    freeTrial,
    freeTrialRemainingMs: freeTrial ? freeTrialEndsAt - now : 0,
    newRemainingMs: isNew ? newWindowEndsAt - now : 0,
  };
}

/** 新游上架日期文案：`11-13 11:00`（统一按北京时间展示）。 */
export function formatLaunchDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(timestamp));
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}`;
}

/** 倒计时文案：`剩余 2 天 3 小时` / `剩余 12 分` / `已结束`。 */
export function formatTrialRemaining(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "已结束";
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `剩余 ${days} 天${hours > 0 ? ` ${hours} 小时` : ""}`;
  if (hours > 0) return `剩余 ${hours} 小时${rest > 0 ? ` ${rest} 分` : ""}`;
  return `剩余 ${rest} 分`;
}

/** 新游试玩任务：完成局数即可逐档领币，每款游戏每档只能领一次。 */
export type MiniGameTrialTaskId = "play_1" | "play_3" | "play_5";

export type MiniGameTrialTask = {
  id: MiniGameTrialTaskId;
  label: string;
  description: string;
  /** 需要在新游里累计完成的局数。 */
  target: number;
  /** 完成后奖励的泡泡币数量。 */
  reward: number;
  icon: string;
};

export const MINI_GAME_TRIAL_TASKS: readonly MiniGameTrialTask[] = [
  {
    id: "play_1",
    label: "试玩一局",
    description: "在新游里完成第一局",
    target: 1,
    reward: 3,
    icon: "🎮",
  },
  {
    id: "play_3",
    label: "连玩三局",
    description: "在新游里累计完成 3 局",
    target: 3,
    reward: 8,
    icon: "🔥",
  },
  {
    id: "play_5",
    label: "新游达人",
    description: "在新游里累计完成 5 局",
    target: 5,
    reward: 15,
    icon: "🏆",
  },
] as const;

/** 一款新游全部试玩任务的币数（首页文案直接用它）。 */
export const MINI_GAME_TRIAL_TOTAL_REWARD = MINI_GAME_TRIAL_TASKS.reduce(
  (sum, task) => sum + task.reward,
  0,
);

export function isMiniGameTrialTaskId(
  value: unknown,
): value is MiniGameTrialTaskId {
  return MINI_GAME_TRIAL_TASKS.some((task) => task.id === value);
}

export function findMiniGameTrialTask(
  taskId: string,
): MiniGameTrialTask | null {
  return MINI_GAME_TRIAL_TASKS.find((task) => task.id === taskId) ?? null;
}

/** 试玩任务进度（服务端按 user + game + since launch 统计后下发）。 */
export type MiniGameTrialTaskState = MiniGameTrialTask & {
  /** 已完成的局数（封顶到 target，方便直接画进度）。 */
  progress: number;
  completed: boolean;
  claimed: boolean;
  /** 可以立刻点「领取」：已完成、未领取、且还在新游窗口内。 */
  claimable: boolean;
};

export type MiniGameTrialGame = {
  gameId: MiniGameId;
  /** 新游榜名次（按试玩人数 / 局数排序，从 1 开始）。 */
  rank: number;
  launchedAt: number;
  freeTrialEndsAt: number;
  newWindowEndsAt: number;
  isNew: boolean;
  freeTrial: boolean;
  freeTrialRemainingMs: number;
  newRemainingMs: number;
  /** 上架以来全站完成局数 / 试玩人数 / 平均每局时长。 */
  plays: number;
  players: number;
  averageDurationMs: number | null;
  /** 我自己在这款新游里完成的局数。 */
  myPlays: number;
  tasks: MiniGameTrialTaskState[];
  /** 我已经领到的币数 / 现在能领的币数（每款上限 26 币）。 */
  claimedReward: number;
  claimableReward: number;
};

export type MiniGameTrialOverview = {
  games: MiniGameTrialGame[];
  /** 服务端时间，客户端倒计时按它对齐，避免设备时钟偏差。 */
  now: number;
  /** 全部新游现在可领 / 已领的币数汇总。 */
  totalClaimableReward: number;
  totalClaimedReward: number;
};

export type MiniGameTrendStat = {
  gameId: MiniGameId;
  /** 最近 7 天完成局数。 */
  plays: number;
  /** 最近 7 天有多少不同玩家玩过。 */
  players: number;
  /** 最近 7 天有记录对局的平局时长；没有时长数据时 null。 */
  averageDurationMs: number | null;
};

/* -------------------------------------------------------------------------- */
/* 按局定价：玩的人越多越贵，没人玩 1 币                                       */
/* -------------------------------------------------------------------------- */

/**
 * 按局定价档位（2026-12-03）：按「最近 7 天玩过这款游戏的不同玩家数」分档。
 * 价格实时随热度变化——每次取总览 / 完成一局时都按当时的热度重算，
 * 没有任何定时任务；价格以完成对局那一刻的档位为准。
 */
export type MiniGamePriceTier = {
  /** 玩家人数 ≤ maxPlayers 落入本档（按升序匹配第一个满足的档）。 */
  maxPlayers: number;
  /** 该档每局价格（泡泡币）。 */
  price: number;
  /** 档位文案，例如「全站爆款」。 */
  label: string;
};

export const MINI_GAME_PLAY_PRICE_TIERS: readonly MiniGamePriceTier[] = [
  { maxPlayers: 0, price: 1, label: "冷门试玩" },
  { maxPlayers: 9, price: 19, label: "人气起步" },
  { maxPlayers: 30, price: 39, label: "人气旺盛" },
  { maxPlayers: Infinity, price: 59, label: "全站爆款" },
] as const;

/** 按玩家人数查每局价格档；人数非法按 0 处理（最便宜）。 */
export function miniGamePlayPriceTier(players: number): MiniGamePriceTier {
  const count = Number.isFinite(players) && players > 0 ? Math.floor(players) : 0;
  return (
    MINI_GAME_PLAY_PRICE_TIERS.find((tier) => count <= tier.maxPlayers) ??
    MINI_GAME_PLAY_PRICE_TIERS[MINI_GAME_PLAY_PRICE_TIERS.length - 1]
  );
}

export function miniGamePlayPrice(players: number): number {
  return miniGamePlayPriceTier(players).price;
}

/** 一款游戏当前每局价格（服务端按近 7 天热度算好下发）。 */
export type MiniGamePlayPrice = {
  gameId: MiniGameId;
  /** 每局价格（泡泡币）。 */
  price: number;
  /** 近 7 天玩过的人数（决定档位）。 */
  players: number;
  /** 档位文案。 */
  tierLabel: string;
};

/* -------------------------------------------------------------------------- */
/* 游戏成就：达成自动发币 + 系统消息                                           */
/* -------------------------------------------------------------------------- */

export type MiniGameAchievementId =
  | "first_play"
  | "plays_10"
  | "plays_50"
  | "plays_100"
  | "plays_500"
  | "variety_5"
  | "variety_15"
  | "top3";

export type MiniGameAchievementDef = {
  id: MiniGameAchievementId;
  label: string;
  description: string;
  icon: string;
  /** 达成奖励（泡泡币），服务端发币用 options.amount 覆盖规则占位值。 */
  reward: number;
};

export const MINI_GAME_ACHIEVEMENTS: readonly MiniGameAchievementDef[] = [
  { id: "first_play", label: "初次亮相", description: "完成第 1 局小游戏", icon: "🌱", reward: 5 },
  { id: "plays_10", label: "小试身手", description: "累计完成 10 局", icon: "🎯", reward: 10 },
  { id: "plays_50", label: "游戏常客", description: "累计完成 50 局", icon: "🔥", reward: 20 },
  { id: "plays_100", label: "游戏达人", description: "累计完成 100 局", icon: "⭐", reward: 50 },
  { id: "plays_500", label: "传奇玩家", description: "累计完成 500 局", icon: "👑", reward: 100 },
  { id: "variety_5", label: "博览群游", description: "玩过 5 款不同的游戏", icon: "🧭", reward: 15 },
  { id: "variety_15", label: "全站通玩", description: "玩过 15 款不同的游戏", icon: "🗺️", reward: 30 },
  { id: "top3", label: "登上领奖台", description: "任意游戏进入全站榜前 3", icon: "🏅", reward: 20 },
] as const;

export function findMiniGameAchievement(
  id: string,
): MiniGameAchievementDef | null {
  return MINI_GAME_ACHIEVEMENTS.find((item) => item.id === id) ?? null;
}

/** 一项成就的当前状态（服务端统计后下发）。 */
export type MiniGameAchievementState = MiniGameAchievementDef & {
  unlocked: boolean;
  /** 解锁时间；未解锁为 null。 */
  unlockedAt: number | null;
};

/* -------------------------------------------------------------------------- */
/* 系统消息：成就达成 / 商店提醒（服务端主动写，用户只读）                      */
/* -------------------------------------------------------------------------- */

export type SystemMessageKind = "achievement" | "shop";

export type SystemMessage = {
  id: string;
  kind: SystemMessageKind;
  title: string;
  body: string;
  createdAt: number;
  readAt: number | null;
};

export type SystemMessagesPage = {
  messages: SystemMessage[];
  /** 未读条数（列表截断时红点也准确）。 */
  unread: number;
};


/** POST /api/miniapps/trial/claim 的响应。 */
export type MiniGameTrialClaimResult = {
  gameId: MiniGameId;
  taskId: MiniGameTrialTaskId;
  awarded: boolean;
  /** 本次到账币数。 */
  amount: number;
  balance: number;
  summary: CoinSummary;
  trial: MiniGameTrialOverview;
};


export type MiniGameMode = "solo" | "ai" | "local" | "online";
export type MiniGameResult = "win" | "loss" | "draw" | "complete";

export function findMiniGame(id: string): MiniGameDefinition | null {
  return MINI_GAMES.find((game) => game.id === id) ?? null;
}

export function miniGameVariant(
  game: MiniGameDefinition,
  variantId?: string | null,
): MiniGameVariant {
  return (
    game.variants.find((variant) => variant.id === variantId) ??
    game.variants.find((variant) => variant.id === game.defaultVariant) ??
    game.variants[0]
  );
}

export function miniGameCategoryLabel(id: MiniGameCategory): string {
  return MINI_GAME_CATEGORIES.find((category) => category.id === id)?.label ?? "全部";
}

export function isMiniGameMode(value: string): value is MiniGameMode {
  return (
    value === "solo" || value === "ai" || value === "local" || value === "online"
  );
}

export function isMiniGameResult(value: string): value is MiniGameResult {
  return (
    value === "win" ||
    value === "loss" ||
    value === "draw" ||
    value === "complete"
  );
}

/** 排行榜单行记录：个人最好成绩 / 联机胜场汇总。 */
export type MiniGameRecord = {
  id: string;
  gameId: MiniGameId;
  variant: string;
  mode: MiniGameMode;
  result: MiniGameResult;
  score: number;
  durationMs: number | null;
  /** 附加信息（步数、难度、对手名字等），最长 120 字。 */
  detail: string | null;
  createdAt: number;
  /**
   * 本局按局收费实际扣掉的币数；只在「刚创建」的响应里带，
   * 列表 / 排行榜里的历史记录不填（按局价随时变，扣费金额以当时为准）。
   */
  charged?: number;
};

/** 单个游戏里某一档难度的个人最好成绩。 */
export type MiniGameVariantStat = {
  variant: string;
  plays: number;
  wins: number;
  losses: number;
  draws: number;
  bestScore: number | null;
  bestDurationMs: number | null;
  lastPlayedAt: number | null;
};

export type MiniGameStat = MiniGameVariantStat & {
  gameId: MiniGameId;
  /** 单人游戏按档位汇总，方便首页显示「初级 32 秒 / 中级 78 秒」。 */
  variants: MiniGameVariantStat[];
};

export type MiniGameOverview = {
  stats: MiniGameStat[];
  recent: MiniGameRecord[];
  /** 最近 7 天每个游戏被玩了多少局，首页用来显示热度。 */
  popular: Record<string, number>;
  /** 最近 7 天热度榜：局数 / 玩家人数 / 平均每局时长。 */
  trending: MiniGameTrendStat[];
  /** 新游上架榜 + 我的试玩任务进度。 */
  trial: MiniGameTrialOverview;
  /** 各游戏的口碑聚合（键是 gameId）；没评价的游戏不在表里。 */
  ratings: Record<string, MiniGameRatingSummary>;
  /** 每款游戏当前每局价格（按近 7 天热度实时分档）。 */
  playPrices: MiniGamePlayPrice[];
  /** 我的游戏成就（全部 8 项，含未解锁）。 */
  achievements: MiniGameAchievementState[];
  totals: {
    /** 全站参与过小程序的用户数。 */
    players: number;
    /** 全站累计对局数。 */
    matches: number;
    /** 当前在线匹配中的队列人数（仅联机游戏）。 */
    queued: number;
  };
  /** 联机大厅的人数（正在房间里的人）。 */
  live: number;
};

// ---------- 玩家等级 / 搭档等级 ----------

export type MiniGameLevel = {
  /** 1 ~ 10。 */
  level: number;
  title: string;
  xp: number;
  /** 升级到下一级还需要的总经验；满级为 null。 */
  nextXp: number | null;
  /** 当前等级内的进度 0 ~ 1。 */
  progress: number;
};

const PLAYER_LEVELS: ReadonlyArray<{ xp: number; title: string }> = [
  { xp: 0, title: "泡泡新手" },
  { xp: 80, title: "常来玩" },
  { xp: 220, title: "小有名气" },
  { xp: 450, title: "游戏搭子" },
  { xp: 800, title: "泡泡玩咖" },
  { xp: 1300, title: "竞技达人" },
  { xp: 2000, title: "连胜高手" },
  { xp: 3000, title: "擂台常客" },
  { xp: 4400, title: "传说玩家" },
  { xp: 6200, title: "泡泡传奇" },
];

const PARTNER_LEVELS: ReadonlyArray<{ xp: number; title: string }> = [
  { xp: 0, title: "初次见面" },
  { xp: 40, title: "游戏搭子" },
  { xp: 120, title: "默契初成" },
  { xp: 260, title: "老搭档" },
  { xp: 480, title: "心有灵犀" },
  { xp: 800, title: "并肩作战" },
  { xp: 1250, title: "黄金搭档" },
  { xp: 1800, title: "最佳损友" },
  { xp: 2500, title: "灵魂拍档" },
  { xp: 3400, title: "王牌搭档" },
];

function levelFromXp(
  xp: number,
  table: ReadonlyArray<{ xp: number; title: string }>,
): MiniGameLevel {
  const value = Math.max(0, Math.floor(Number.isFinite(xp) ? xp : 0));
  let index = 0;
  for (let position = 0; position < table.length; position += 1) {
    if (value >= table[position].xp) index = position;
  }
  const current = table[index];
  const next = table[index + 1] ?? null;
  const progress = next
    ? Math.min(1, Math.max(0, (value - current.xp) / (next.xp - current.xp)))
    : 1;
  return {
    level: index + 1,
    title: current.title,
    xp: value,
    nextXp: next ? next.xp : null,
    progress: Math.round(progress * 100) / 100,
  };
}

/** 玩家等级：玩得越多、赢得越多、尝试的游戏越丰富，等级越高。 */
export function miniGamePlayerXp(input: {
  plays: number;
  wins: number;
  onlineWins: number;
  distinctGames: number;
}): number {
  return (
    Math.max(0, input.plays) * 4 +
    Math.max(0, input.wins) * 6 +
    Math.max(0, input.onlineWins) * 10 +
    Math.max(0, input.distinctGames) * 20
  );
}

export function miniGamePlayerLevel(input: {
  plays: number;
  wins: number;
  onlineWins: number;
  distinctGames: number;
}): MiniGameLevel {
  return levelFromXp(miniGamePlayerXp(input), PLAYER_LEVELS);
}

/** 搭档等级：只看和某位好友一起打过的联机对局。 */
export function miniGamePartnerXp(input: {
  matches: number;
  wins: number;
  distinctGames: number;
}): number {
  return (
    Math.max(0, input.matches) * 12 +
    Math.max(0, input.wins) * 3 +
    Math.max(0, input.distinctGames) * 30
  );
}

export function miniGamePartnerLevel(input: {
  matches: number;
  wins: number;
  distinctGames: number;
}): MiniGameLevel {
  return levelFromXp(miniGamePartnerXp(input), PARTNER_LEVELS);
}

export type MiniGameLeaderboardEntry = {
  rank: number;
  userId: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  /** 玩家等级，榜上顺手展示，激励低等级玩家继续玩。 */
  level: number;
  /** 名次对应的成绩：用时毫秒 / 分数 / 胜场。 */
  value: number;
  /** 联机榜单附带的胜平负，单人榜单为 null。 */
  wins: number | null;
  draws: number | null;
  losses: number | null;
  achievedAt: number | null;
  /** 是不是当前登录用户。 */
  me: boolean;
};

export type MiniGameLeaderboardScope = "all" | "friends";

export type MiniGameLeaderboard = {
  gameId: MiniGameId;
  variant: string;
  metric: MiniGameMetric;
  /** 全站榜或好友榜。 */
  scope: MiniGameLeaderboardScope;
  entries: MiniGameLeaderboardEntry[];
  /** 当前用户的名次；没上过榜时是 null。 */
  me: MiniGameLeaderboardEntry | null;
};

/** 写入战绩时客户端提交的字段。 */
export type MiniGameRecordInput = {
  gameId: MiniGameId;
  variant?: string;
  mode: MiniGameMode;
  result: MiniGameResult;
  score?: number;
  durationMs?: number;
  detail?: string;
};

/** 个人最好成绩：单人榜用成绩，联机榜用胜场。 */
export function statHeadline(game: MiniGameDefinition, stat?: MiniGameStat | null): string {
  if (!stat || stat.plays === 0) return "还没玩过";
  if (game.leaderboard.metric === "wins") {
    if (stat.wins === 0) return `${stat.plays} 局 · 还没赢过`;
    return `${stat.wins} 胜 · ${stat.plays} 局`;
  }
  if (game.leaderboard.metric === "time") {
    return stat.bestDurationMs ? `最佳 ${formatDuration(stat.bestDurationMs)}` : `${stat.plays} 局`;
  }
  return stat.bestScore ? `最高 ${formatScore(stat.bestScore)} 分` : `${stat.plays} 局`;
}

export function formatScore(score: number): string {
  if (!Number.isFinite(score)) return "0";
  if (score >= 100000) return `${Math.round(score / 1000)}k`;
  return String(Math.max(0, Math.round(score)));
}

/** 用时：不足 1 分钟按秒，超过按「分:秒」。 */
export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms < 0) return "—";
  const totalSeconds = Math.floor(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** 计时器显示，恒定为 mm:ss。 */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function formatLeaderboardValue(metric: MiniGameMetric, value: number): string {
  if (metric === "time") return formatDuration(value);
  if (metric === "score") return `${formatScore(value)} 分`;
  return `${value} 胜`;
}

/** 个人页上的成绩说明；联机游戏显示胜率。 */
export function winRate(stat: MiniGameStat): number {
  if (stat.plays === 0) return 0;
  return Math.round((stat.wins / stat.plays) * 100);
}


// ---------- 联机大厅：前后端共用房间视图 ----------

/** 联机棋类统一用黑白方描述座位，五子棋黑先、国际象棋白先。 */
export type MiniGameSide = "black" | "white";

export type OnlineMiniGameId =
  | "gomoku"
  | "chess"
  | "tictactoe"
  | "connect4"
  | "reversi"
  | "jungle"
  | "pong"
  | "empirestrikes";

export type MiniGamePlayer = {
  id: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
};

export type MiniGameRoomStatus = "waiting" | "playing" | "finished";

export type MiniGameRoomView = {
  id: string;
  code: string;
  gameId: OnlineMiniGameId;
  status: MiniGameRoomStatus;
  host: MiniGamePlayer;
  guest: MiniGamePlayer | null;
  /** 我在这一局里执黑还是执白；还没入座时是 null。 */
  mySide: MiniGameSide | null;
  hostSide: MiniGameSide | null;
  guestSide: MiniGameSide | null;
  /** 轮到哪一方；对局结束后仍然保留最后一手的行棋方。 */
  turnSide: MiniGameSide | null;
  /** 各游戏的棋盘 / 棋局状态：五子棋/井字棋/四子棋是格子数组。 */
  state:
    | GomokuBoard
    | ChessState
    | TicTacToeBoard
    | Connect4Board
    | ReversiState
    | JungleState
    | PingPongState
    /** 帝国反击：服务端已按玩家裁剪战争迷雾，客户端直接按 state.you 渲染。 */
    | EmpireView;
  moveCount: number;
  winnerSide: MiniGameSide | null;
  /** 终局原因：checkmate / resign / leave / disconnect / five-in-a-row 等。 */
  reason: string | null;
  /** 已经点了「再来一局」的玩家 id。 */
  rematchVotes: string[];
  online: Record<string, boolean>;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
};

export type MiniGameLobbySnapshot = {
  queued: number;
  live: number;
  queues: Record<OnlineMiniGameId, number>;
  rooms: number;
};

export type MiniGamePairStats = {
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  /** 和这位好友玩过多少种游戏。 */
  distinctGames: number;
  lastPlayedAt: number | null;
  /** 和这位好友玩得最多的游戏，用于「再战」时默认打开。 */
  favoriteGameId: MiniGameId | null;
};

export type MiniGameFriendSummary = {
  user: MiniGamePlayer;
  online: boolean;
  /** 好友自己的玩家等级。 */
  level: MiniGameLevel;
  /** 我和 TA 的搭档等级。 */
  partnerLevel: MiniGameLevel;
  pair: MiniGamePairStats;
};

export type MiniGameSocial = {
  me: {
    level: MiniGameLevel;
    plays: number;
    wins: number;
    onlineWins: number;
    distinctGames: number;
  };
  friends: MiniGameFriendSummary[];
  /** 最近一起下过联机对局的对手，用于一键「再战」。 */
  recentOpponents: MiniGameFriendSummary[];
  totals: {
    friends: number;
    onlineFriends: number;
  };
};

export type MiniGameInvite = {
  roomId: string;
  code: string;
  gameId: OnlineMiniGameId;
  from: MiniGamePlayer;
  expiresAt: number | null;
};

/** 房间终局原因的中文说明，联机结果卡片直接展示。 */
export function miniGameRoomReasonText(reason: string | null): string {
  switch (reason) {
    case "five-in-a-row":
      return "五子连珠";
    case "three-in-a-row":
      return "三子连线";
    case "four-in-a-row":
      return "四子连线";
    case "most-discs":
      return "终局棋子更多";
    case "den":
      return "攻入兽穴";
    case "all-captured":
      return "吃光对方棋子";
    case "no-moves":
      return "对方无棋可走";
    case "score-limit":
      return "率先拿到赛点";
    case "checkmate":
      return "将杀";
    case "resign":
      return "认输";
    case "leave":
      return "对手离开";
    case "disconnect":
      return "对手掉线";
    case "board-full":
      return "棋盘下满，和棋";
    case "draw":
      return "双方和棋";
    case "stalemate":
      return "逼和";
    case "insufficient":
      return "子力不足，和棋";
    case "fifty-move":
      return "五十回合无吃子，和棋";
    case "threefold":
      return "三次重复局面，和棋";
    case "base-captured":
      return "秘密基地被攻陷";
    case "objectives":
      return "反抗军完成 3 项战略任务";
    case "victory":
      return "战役胜利";
    case "round-limit":
      return "10 回合结束";
    default:
      return "对局结束";
  }
}

// ---------- 游戏口碑 / 推荐（评分 + 评价） ----------
//
// 设计目标（用户需求）：
// 1. 每个玩家都能推荐游戏，不限于好友——评价是全站可见的公共内容，不是朋友圈；
// 2. 玩完自动邀请评价：累计玩满 5 局，或连续玩 3 局同一款游戏；
// 3. 5 星制打分 + 一段文字评价，可多次更新（同一个人对同一款游戏只保留一条）。

export const MINI_GAME_REVIEW_MIN_STARS = 1;
export const MINI_GAME_REVIEW_MAX_STARS = 5;
/** 文字评价长度上限（按字符计，中文一个算一个）。 */
export const MINI_GAME_REVIEW_MAX_COMMENT = 120;
/** 单次列表最多取多少条评价。 */
export const MINI_GAME_REVIEW_PAGE_LIMIT = 30;

/** 自动邀请评价的触发阈值。 */
export const MINI_GAME_REVIEW_PLAYS_THRESHOLD = 5;
export const MINI_GAME_REVIEW_STREAK_THRESHOLD = 3;
/** 弹窗抑制：距上次邀请不足 6 小时不再打扰。 */
export const MINI_GAME_REVIEW_COOLDOWN_MS = 6 * 60 * 60 * 1000;
/** 同一款游戏最多主动邀请 3 次，之后只在玩家自己打开时看得到入口。 */
export const MINI_GAME_REVIEW_MAX_PROMPTS = 3;
/** 评过之后，攒够这么多新局数才会再次邀请（更新评价）。 */
export const MINI_GAME_REVIEW_REASK_AFTER_PLAYS = 10;
/** 贝叶斯推荐值的先验强度与先验均值：评价少时向 4.0 收缩，避免 1 个 5 星冲榜。 */
export const MINI_GAME_RECOMMEND_PRIOR_COUNT = 8;
export const MINI_GAME_RECOMMEND_PRIOR_STARS = 4;

export type MiniGameReview = {
  id: string;
  gameId: MiniGameId;
  user: MiniGamePlayer;
  stars: number;
  comment: string;
  /** 写这条评价时，作者已经玩了这款游戏多少局。 */
  playsAtReview: number;
  /** 是不是我写的（列表里高亮）。 */
  mine: boolean;
  createdAt: number;
  updatedAt: number;
};

/** 一款游戏的评分聚合。 */
export type MiniGameRatingSummary = {
  gameId: MiniGameId;
  /** 评价条数。 */
  count: number;
  /** 原始平均分（一位小数）。 */
  average: number;
  /** 贝叶斯加权后的推荐值（一位小数），用于排序，避免样本太少冲榜。 */
  recommend: number;
  /** 4~5 星占比，0~1。 */
  positiveRate: number;
  /** 各星级人数：下标 0 对应 1 星。 */
  distribution: [number, number, number, number, number];
};

export type MiniGameReviewOverview = {
  summary: MiniGameRatingSummary;
  reviews: MiniGameReview[];
  /** 我自己的那条（没写过就是 null）。 */
  mine: MiniGameReview | null;
  /** 我在这款游戏上还需要多少局才会被再次邀请评价（null = 已评过且暂时不用）。 */
  reaskAfterPlays: number | null;
};

/** 「大家在推荐」流里的一行：一条评价 + 它对应的游戏聚合。 */
export type MiniGameRecommendation = {
  game: { id: MiniGameId; name: string; en: string; tagline: string };
  summary: MiniGameRatingSummary;
  /** 最近一条高星评价，用作推荐理由。 */
  topReview: MiniGameReview | null;
};

export type MiniGameRecommendations = {
  items: MiniGameRecommendation[];
  /** 全站评价总数，页面上用来说明「大家都在评价」。 */
  totalReviews: number;
};

/** 服务端判定要不要弹评价邀请。 */
export type MiniGameReviewPrompt = {
  gameId: MiniGameId;
  /** 触发原因：连玩 or 累计。 */
  reason: "streak" | "plays";
  /** 该游戏累计局数。 */
  plays: number;
  /** 连续局数（中间没玩别的游戏）。 */
  streak: number;
  /** 我之前写过的那条（用于预填/展示「上次给了几星」）。 */
  myReview: MiniGameReview | null;
};

/**
 * 推荐值（贝叶斯平均）：
 *
 *   score = (C × m + Σ stars) / (C + n)
 *
 * C = MINI_GAME_RECOMMEND_PRIOR_COUNT（8），m = MINI_GAME_RECOMMEND_PRIOR_STARS（4.0）。
 * 含义：先假设这款游戏有 8 个人给了 4 星，真实评价再一点点把分数拉向真实值。
 * 好处：1 条 5 星不会直接登顶（(32+5)/9≈4.1），100 条 4.8 星才会稳定在 4.7 左右。
 */
export function miniGameRecommendScore(sumStars: number, count: number): number {
  const n = Math.max(0, count);
  const sum = Math.max(0, sumStars);
  const score =
    (MINI_GAME_RECOMMEND_PRIOR_COUNT * MINI_GAME_RECOMMEND_PRIOR_STARS + sum) /
    (MINI_GAME_RECOMMEND_PRIOR_COUNT + n);
  return Math.round(score * 10) / 10;
}

/** 一名玩家在某个游戏上的行为快照，用于判断要不要邀请评价。 */
export type MiniGameReviewPromptInput = {
  /** 该游戏累计局数。 */
  plays: number;
  /** 连续局数：最近这些局是否都是这款游戏。 */
  streak: number;
  /** 上次写评价时的局数；没写过为 null。 */
  playsAtReview: number | null;
  /** 上次被邀请的时间；没被邀请过为 null。 */
  lastPromptedAt: number | null;
  /** 被邀请过的累计次数。 */
  promptCount: number;
  now: number;
};

/**
 * 评价邀请算法（纯函数，服务端与测试共用）：
 *
 * 1) 触发条件（满足任一）：
 *    A. 连续局数 ≥ 3 —— 一个人连着开同一款，说明上头了，这时候问最有话说；
 *    B. 累计局数 ≥ 5 —— 慢热型玩家，玩够 5 局也算熟悉了。
 * 2) 抑制规则（任一命中就不弹）：
 *    a. 距上次邀请 < 6 小时（别整晚追着问）；
 *    b. 同一款已邀请满 3 次（再问就是骚扰）；
 *    c. 已经写过评价，且之后新增局数 < 10（刚评完不用马上再评）。
 * 3) 命中才返回 reason，前端据此换文案（「连着玩了 3 局」/「已经玩了 5 局」）。
 */
export function miniGameReviewPrompt(
  input: MiniGameReviewPromptInput,
): "streak" | "plays" | null {
  const plays = Math.max(0, Math.floor(input.plays));
  const streak = Math.max(0, Math.floor(input.streak));

  // a. 冷却期
  if (
    input.lastPromptedAt !== null &&
    input.now - input.lastPromptedAt < MINI_GAME_REVIEW_COOLDOWN_MS
  ) {
    return null;
  }
  // b. 邀请次数上限
  if (input.promptCount >= MINI_GAME_REVIEW_MAX_PROMPTS) return null;
  // c. 刚评过且没有足够新局数
  if (
    input.playsAtReview !== null &&
    plays - input.playsAtReview < MINI_GAME_REVIEW_REASK_AFTER_PLAYS
  ) {
    return null;
  }

  if (streak >= MINI_GAME_REVIEW_STREAK_THRESHOLD) return "streak";
  if (plays >= MINI_GAME_REVIEW_PLAYS_THRESHOLD) return "plays";
  return null;
}

/** 星级对应的口语标签，卡片和弹窗都用它，避免各处自己写一套。 */
export function miniGameReviewStarsLabel(stars: number): string {
  switch (Math.round(stars)) {
    case 5:
      return "神作 · 强烈推荐";
    case 4:
      return "好玩 · 值得一试";
    case 3:
      return "还行 · 有空再玩";
    case 2:
      return "一般 · 不太对我胃口";
    default:
      return "不推荐";
  }
}
