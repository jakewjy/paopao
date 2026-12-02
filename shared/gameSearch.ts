/**
 * 「描述找游戏」：把用户的一句话（自然语言）识别成具体的小游戏。
 *
 * 为什么不用 AI：小程序搜索要马上出结果、断网也能用、不消耗 AI 额度，也不该把
 * 用户随口说的话发出去。这里用「别名 + 意图规则 + 描述文本 n-gram 重合」做本地
 * 语义匹配，确定性、可测试，覆盖"想和朋友联机下棋""一个人解压的消消乐""打仗
 * 排兵布阵的策略游戏"这类说法。识别结果附带命中理由，界面上展示成"因为：棋类 · 联机"。
 *
 * 规则分成三层：
 * 1. 实体词：游戏名 / 英文名 / 别名（"消消乐"→三消、"兵棋"→帝国反击、"黑白棋"→黑白棋…）；
 * 2. 意图词：联机、双人、单人、多人派对、下棋、益智解谜、消除、卡牌、反应手速、
 *    怀旧、放松、策略战争、运动、猜词、推理身份… 命中的词会按游戏元数据加权；
 * 3. 模糊描述：把 query 与游戏的标题 / 简介 / 难度说明做中文 bigram + 英文词重合，
 *    权重较低，用来兜住"随便来点轻松的小游戏"这类没有关键词的描述。
 */
import {
  MINI_GAMES,
  type MiniGameDefinition,
  type MiniGameId,
} from "./miniapps.ts";

export type MiniGameSearchHit = {
  gameId: MiniGameId;
  /** 分数越高越像用户想要的；界面只用于排序，不直接展示。 */
  score: number;
  /** 人类可读的命中理由（去重、最多 3 个），例如 ["棋类", "能联机"]。 */
  reasons: string[];
  /** 实际命中的词（去重、最多 4 个），用于排查与测试。 */
  matched: string[];
};

export type MiniGameSearchOptions = {
  /** 最多返回多少条，默认 6。 */
  limit?: number;
  /** 最低分数，默认 10；低于它的不会出现在结果里。 */
  minScore?: number;
  /** 只在这些游戏里识别（例如手机端排除「仅电脑」的麻将）。 */
  allowedIds?: readonly MiniGameId[];
};

/** 界面上的示例说法，和匹配规则保持一致，测试里也会引用。 */
export const MINI_GAME_DESCRIBE_EXAMPLES: readonly string[] = [
  "想和朋友一起联机下棋",
  "一个人解压的消除游戏",
  "考验推理的多人派对",
  "几分钟一局的怀旧小游戏",
  "排兵布阵打仗的策略游戏",
];

const GAME_BY_ID = new Map<MiniGameId, MiniGameDefinition>(
  MINI_GAMES.map((game) => [game.id, game]),
);

const GAME_INDEX = new Map<MiniGameId, number>(
  MINI_GAMES.map((game, index) => [game.id, index]),
);

/* ---------------- 文本归一化 ---------------- */

const PUNCTUATION =
  /[\s,，.。!！?？、;；:："'“”‘’()（）[\]【】{}｛｝<>《》/\\|~`@#$%^&*_+=·…—\-]+/g;

/** 小写、全角转半角附近的正规化，再去掉标点空白，方便 `includes`。 */
export function normalizeMiniGameQuery(text: string): string {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(PUNCTUATION, "");
}

const CJK = /[\u3400-\u9fff]/;

function cjkBigrams(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < text.length; i += 1) {
    const pair = text.slice(i, i + 2);
    if (CJK.test(pair[0]) && CJK.test(pair[1])) out.push(pair);
  }
  return out;
}

function latinWords(text: string): string[] {
  return text.toLowerCase().match(/[a-z][a-z0-9+#]{2,}/g) ?? [];
}

/** 从一段文字里抽 bigram / 英文词，用于模糊描述重叠打分。 */
function textTokens(text: string): Set<string> {
  const normalized = normalizeMiniGameQuery(text);
  return new Set([...cjkBigrams(normalized), ...latinWords(normalized)]);
}

/* ---------------- 别名 / 俗称 ---------------- */

/**
 * 每个游戏的额外叫法：用户口头怎么说它（含常见错写、同类俗称）。
 * 游戏正式名和英文名会自动参与匹配，这里只补「正式名以外」的说法。
 */
const GAME_ALIASES: Partial<Record<MiniGameId, readonly string[]>> = {
  minesweeper: ["扫雷", "排雷", "雷区", "扫雷游戏", "推理踩雷"],
  gomoku: ["五子棋", "五子", "五连", "连五", "连珠", "连成五颗", "黑子白子"],
  chess: ["国际象棋", "象棋", "西洋棋", "将杀", "王车易位", "兵升变"],
  drawguess: ["你画我猜", "画猜", "画画猜词", "画画猜", "画图猜"],
  werewolf: ["狼人杀", "狼人", "天黑请闭眼", "预言家", "抓狼"],
  uno: ["uno", "色彩牌", "优诺", "变色牌", "最后一张牌"],
  undercover: ["谁是卧底", "卧底", "平民卧底", "找卧底"],
  klondike: ["纸牌接龙", "接龙", "纸牌", "扑克接龙", "单机纸牌"],
  blackjack: ["21点", "二十一点", "黑杰克", "要牌停牌"],
  checkers: ["国际跳棋", "跳棋", "吃子升王"],
  dots: ["点格棋", "点格", "围格子"],
  sudoku: ["数独", "九宫格", "填数字", "九宫格数字"],
  nonogram: ["数织", "涂格", "数字填图"],
  sokoban: ["推箱子", "箱子", "仓库番"],
  breakout: ["打砖块", "砖块", "弹球", "挡板接球"],
  flappy: ["像素鸟", "flappy", "小鸟穿管", "拍翅膀"],
  whack: ["打地鼠", "地鼠", "砸地鼠"],
  wordguess: ["猜单词", "猜词", "wordle", "英语单词", "拼单词"],
  blockpuzzle: ["方块拼图", "俄罗斯方块拼图", "填行消除", "方块消除"],
  watersort: ["倒水排序", "倒水", "水排序", "颜色分层", "分颜色"],
  mahjong: ["麻将连连看", "麻将", "连连看", "消麻将", "牌山"],
  lightsout: ["点灯", "熄灯", "开关灯", "关灯"],
  trivia: ["知识问答", "问答", "答题", "知识竞赛", "四选一"],
  wordsearch: ["找单词", "单词表", "字母找词", "找词"],
  unblock: ["华容道", "滑块", "红色方块", "滑块拼图"],
  match3: ["三消", "消消乐", "糖果三消", "开心消消乐", "三颗连消", "消消看"],
  bingo: ["宾果", "bingo", "叫号", "连成线"],
  jokerpoker: ["小丑扑克", "扑克肉鸽", "小丑", "扑克牌型", "德州扑克类"],
  survivor: ["怪潮幸存者", "幸存者", "割草", "自动射击", "打僵尸", "幸存者like"],
  metro: ["地铁规划", "地铁", "线路规划", "运客", "画线通车"],
  tileville: ["田园拼图", "板块拼接", "拼地图", "造村庄", "卡卡颂类"],
  luckyslots: ["幸运老虎机", "老虎机", "拉霸", "转盘赚金币"],
  towerdefense: ["塔防", "造塔", "守家", "保卫基地", "炮塔冰塔"],
  minigolf: ["迷你高尔夫", "高尔夫", "推杆进洞", "一杆进洞"],
  fruitninja: ["水果忍者", "切水果", "忍者", "划水果"],
  crossy: ["过马路", "跳格子", "穿越马路", "跳一跳"],
  slingshot: ["弹弓小鸟", "弹弓", "愤怒的小鸟", "拉弓"],
  cutrope: ["割绳子", "糖果", "割绳", "送糖果"],
  hanoi: ["汉诺塔", "圆盘", "移塔"],
  battleship: ["海战", "战舰", "军舰", "击沉", "海战棋"],
  kakuro: ["数谜", "交叉数字", "数字和谜题"],
  mastermind: ["猜颜色", "猜色", "密码破解", "破译密码", "猜密码"],
  basketball: ["投篮", "篮球", "三分球", "扣篮"],
  darts: ["飞镖", "镖靶", "靶心", "三镖"],
  maze: ["迷宫", "走迷宫", "找出路"],
  mancala: ["播棋", "曼卡拉", "播撒", "抓种子"],
  stack: ["堆叠塔", "叠方块", "叠塔", "堆高"],
  bubble: ["泡泡龙", "泡泡消", "瞄准发射泡泡", "三消泡泡"],
  doodle: ["跳跳兔", "兔子跳", "往上跳", "跳一跳兔"],
  tictactoe: ["井字棋", "井字", "圈叉", "三子棋", "画圈叉"],
  connect4: ["四子棋", "四连", "连四", "落子连四"],
  reversi: ["黑白棋", "翻转棋", "奥赛罗", "翻棋子", "夹子翻面"],
  jungle: ["斗兽棋", "兽棋", "动物棋", "老鼠大象", "动物吃子"],
  pong: ["泡泡乒乓", "乒乓", "乒乓球", "球拍", "接球"],
  doudizhu: ["斗地主", "地主", "叫地主", "王炸", "炸弹牌"],
  snake: ["贪吃蛇", "吃豆蛇", "蛇吃果子", "长蛇"],
  tetris: ["俄罗斯方块", "方块下落", "消行", "tetris", "堆方块"],
  "2048": ["2048", "数字合并", "合数字", "凑数字"],
  memory: ["记忆翻牌", "翻牌", "找相同", "翻牌配对", "记忆"],
  slide: ["数字华容道", "滑块数字", "排数字", "数字滑块"],
  empirestrikes: [
    "帝国反击",
    "兵棋",
    "战棋",
    "银河战争",
    "打仗下棋",
    "排兵布阵",
    "策略棋",
    "回合制战争",
    "星战",
    "帝国",
    "反抗军",
  ],
};

/* ---------------- 意图规则 ---------------- */

type IntentRule = {
  /** 命中任意一个词就触发。 */
  words: readonly string[];
  weight: number;
  reason: string;
  gameIds?: readonly MiniGameId[];
  test?: (game: MiniGameDefinition) => boolean;
};

const ONLINE_IDS: readonly MiniGameId[] = MINI_GAMES.filter(
  (game) => game.online,
).map((game) => game.id);
const PARTY_IDS: readonly MiniGameId[] = MINI_GAMES.filter(
  (game) => Boolean(game.party),
).map((game) => game.id);
const BOARD_IDS: readonly MiniGameId[] = MINI_GAMES.filter((game) =>
  game.categories.includes("board"),
).map((game) => game.id);
const PUZZLE_IDS: readonly MiniGameId[] = MINI_GAMES.filter((game) =>
  game.categories.includes("puzzle"),
).map((game) => game.id);
const COMPETE_IDS: readonly MiniGameId[] = MINI_GAMES.filter((game) =>
  game.categories.includes("compete"),
).map((game) => game.id);
const CLASSIC_IDS: readonly MiniGameId[] = MINI_GAMES.filter((game) =>
  game.categories.includes("classic"),
).map((game) => game.id);

const INTENT_RULES: readonly IntentRule[] = [
  {
    words: ["联机", "在线", "网络", "开房间", "房间码", "和好友", "和朋友", "跟好友", "一起玩", "对战", "开黑", "双排"],
    weight: 18,
    reason: "能联机",
    gameIds: ONLINE_IDS,
  },
  {
    words: ["联机", "在线", "网络"],
    weight: 4,
    reason: "不用装就能联机",
    gameIds: PARTY_IDS,
  },
  {
    words: ["双人", "两个人", "二人", "2人", "对打", "PK", "pk", "对局"],
    weight: 12,
    reason: "双人玩",
    gameIds: MINI_GAMES.filter((game) => game.players === 2).map((game) => game.id),
  },
  {
    words: ["单人", "一个人", "自己玩", "单机", "独处", "不用等朋友", "不想组队", "自己"],
    weight: 12,
    reason: "一个人就能玩",
    gameIds: MINI_GAMES.filter((game) => game.players === 1).map((game) => game.id),
  },
  {
    words: ["一起玩", "一起", "对象", "情侣", "两个人", "二人", "同屏", "联机", "对战"],
    weight: 10,
    reason: "能一起玩",
    gameIds: MINI_GAMES.filter((game) => game.players === 2).map((game) => game.id),
  },
  {
    words: ["派对", "多个人", "多人", "几个人", "聚会", "热闹", "一起嗨", "开趴", "团建"],
    weight: 16,
    reason: "多人派对",
    gameIds: PARTY_IDS,
  },
  {
    words: [
      "下棋", "棋盘", "棋类", "走棋", "对弈", "落子", "将杀", "棋局", "吃子",
      "五子", "象棋", "跳棋", "斗兽", "黑白棋", "四子棋", "井字棋", "播棋", "棋",
    ],
    weight: 18,
    reason: "棋类",
    gameIds: BOARD_IDS,
  },
  {
    words: ["动脑", "烧脑", "解谜", "益智", "思考", "智力", "脑筋", "推理", "逻辑", "数字谜"],
    weight: 14,
    reason: "益智动脑",
    gameIds: PUZZLE_IDS,
  },
  {
    words: ["消除", "消消乐", "三消", "连消", "消掉", "消消看", "拆砖", "连锁"],
    weight: 18,
    reason: "消除类",
    gameIds: ["match3", "bubble", "blockpuzzle", "tetris"],
  },
  {
    words: ["卡牌", "纸牌", "扑克", "打牌", "出牌", "手牌", "牌桌", "牌类", "抽牌", "牌"],
    weight: 16,
    reason: "卡牌/扑克",
    gameIds: ["uno", "klondike", "blackjack", "jokerpoker", "doudizhu"],
  },
  {
    words: ["反应", "手速", "操作", "快节奏", "刺激", "躲避", "弹幕", "微操", "连击"],
    weight: 12,
    reason: "考验反应",
    gameIds: [
      "breakout", "flappy", "whack", "fruitninja", "crossy", "snake",
      "tetris", "slingshot", "pong", "doodle", "stack", "basketball",
    ],
  },
  {
    words: ["怀旧", "童年", "小时候", "经典", "复古", "老游戏", "童年回忆", "经典老游戏"],
    weight: 10,
    reason: "经典怀旧",
    gameIds: CLASSIC_IDS,
  },
  {
    words: [
      "放松", "解压", "轻松", "休闲", "摸鱼", "放空", "不烧脑", "不用动脑",
      "不想动脑", "不要动脑", "不想思考", "无脑", "杀时间", "打发时间",
      "消磨时间", "简单点", "不太难", "简单",
    ],
    weight: 14,
    reason: "轻松休闲",
    gameIds: MINI_GAMES.filter(
      (game) =>
        game.players === 1 &&
        !game.online &&
        !game.party &&
        (game.categories.includes("classic") || game.categories.includes("puzzle")),
    ).map((game) => game.id),
  },
  {
    words: ["策略", "战略", "排兵布阵", "打仗", "战争", "指挥", "调兵", "布局", "战术", "兵棋"],
    weight: 20,
    reason: "策略战争",
    gameIds: ["empirestrikes", "chess", "checkers", "jungle", "towerdefense", "metro", "tictactoe", "connect4", "reversi"],
  },
  {
    words: ["射击", "打怪", "僵尸", "幸存者", "割草", "枪战", "闯关打怪"],
    weight: 20,
    reason: "射击打怪",
    gameIds: ["survivor", "fruitninja", "slingshot", "whack"],
  },
  {
    words: ["塔防", "造塔", "守家", "守基地", "保卫", "防守"],
    weight: 22,
    reason: "塔防",
    gameIds: ["towerdefense"],
  },
  {
    words: ["运动", "体育", "球类", "投球", "打球", "比赛", "球"],
    weight: 14,
    reason: "运动休闲",
    gameIds: ["basketball", "darts", "minigolf", "pong"],
  },
  {
    words: ["数字", "数学", "算数", "算数字", "凑数", "等差数列"],
    weight: 12,
    reason: "数字游戏",
    gameIds: ["2048", "sudoku", "kakuro", "mastermind", "minesweeper"],
  },
  {
    words: ["拼图", "拼接", "拼块", "拼地图", "搭板块", "放板块"],
    weight: 14,
    reason: "拼图拼接",
    gameIds: ["tileville", "blockpuzzle", "unblock", "slide", "nonogram", "hanoi"],
  },
  {
    words: ["猜词", "单词", "英语", "背单词", "找单词", "wordle", "词汇"],
    weight: 16,
    reason: "猜词/单词",
    gameIds: ["wordguess", "wordsearch", "drawguess"],
  },
  {
    words: ["画画", "画图", "画手", "涂鸦", "猜画"],
    weight: 22,
    reason: "画画",
    gameIds: ["drawguess", "wordsearch"],
  },
  {
    words: ["对战", "对打", "单挑", "1v1", "一对一", "PK", "pk"],
    weight: 12,
    reason: "1v1 对战",
    test: (game) => game.online && game.players === 2 && !game.party,
  },
  {
    words: ["身份", "演技", "伪装", "骗人", "好人坏人", "投票放逐", "卧底", "狼人", "推理", "盘逻辑"],
    weight: 18,
    reason: "身份推理",
    gameIds: ["werewolf", "undercover"],
  },
  {
    words: ["问答", "答题", "知识", "常识", "抢答", "四选一", "智力问答"],
    weight: 22,
    reason: "知识问答",
    gameIds: ["trivia"],
  },
  {
    words: ["连线", "连成线", "凑线", "叫号", "盖章"],
    weight: 18,
    reason: "连线宾果",
    gameIds: ["bingo", "dots"],
  },
  {
    words: ["连连看", "找对子", "配对", "配对消除", "翻牌配对", "找相同"],
    weight: 18,
    reason: "配对消除",
    gameIds: ["mahjong", "memory"],
  },
  {
    words: ["倒水", "颜色排序", "分颜色", "颜色分层", "水排序"],
    weight: 22,
    reason: "倒水排序",
    gameIds: ["watersort", "mastermind"],
  },
  {
    words: ["关卡", "闯关", "关卡制", "过关"],
    weight: 8,
    reason: "闯关",
    gameIds: ["sokoban", "unblock", "cutrope", "slingshot", "hanoi", "maze", "watersort", "nonogram"],
  },
  {
    words: ["排行榜", "冲分", "最高分", "挑战自己", "分数", "刷分"],
    weight: 8,
    reason: "冲分排行",
    gameIds: MINI_GAMES.filter((game) => game.leaderboard.metric === "score").map((game) => game.id),
  },
  {
    words: ["计时", "几分钟", "一局", "一把", "时间短", "随手玩", "碎片时间"],
    weight: 8,
    reason: "一局很快",
    gameIds: ["tictactoe", "whack", "fruitninja", "basketball", "snake", "flappy", "stack", "2048", "memory", "dots", "darts"],
  },
  {
    words: ["新手", "入门", "第一次玩", "从没玩过", "小孩", "小朋友", "孩子", "儿童", "简单易上手"],
    weight: 12,
    reason: "新手友好",
    gameIds: [
      "tictactoe", "connect4", "dots", "mancala", "2048", "memory", "match3",
      "bubble", "whack", "snake", "breakout", "flappy", "stack", "doodle",
      "basketball", "crossy", "klondike", "wordsearch", "maze", "darts",
    ],
  },
  {
    words: ["不要联机", "不想联机", "不用联网", "不联网", "离线", "单机就行", "不想跟人玩"],
    weight: 12,
    reason: "不用联机",
    gameIds: MINI_GAMES.filter((game) => !game.online).map((game) => game.id),
  },
  {
    words: ["像素", "复古", "街机", "红白机", "老式游戏", "8bit", "8-bit"],
    weight: 10,
    reason: "复古像素",
    gameIds: ["flappy", "breakout", "whack", "snake", "tetris", "stack", "doodle", "crossy"],
  },
  {
    words: ["硬核", "有挑战", "难度高", "高手", "烧脑关卡", "挑战自己"],
    weight: 10,
    reason: "有挑战",
    gameIds: [
      "empirestrikes", "chess", "checkers", "jungle", "reversi", "sudoku",
      "kakuro", "nonogram", "unblock", "sokoban", "hanoi", "mastermind", "minesweeper",
    ],
  },
  {
    words: ["电脑", "大屏", "桌面端", "电脑端", "PC", "pc"],
    weight: 8,
    reason: "电脑端体验",
    test: (game) => game.platforms === "desktop",
  },
];

/* ---------------- 游戏可搜索文本 ---------------- */

const GAME_TEXT_TOKENS = new Map<MiniGameId, Set<string>>(
  MINI_GAMES.map((game) => {
    const aliases = GAME_ALIASES[game.id] ?? [];
    const text = [
      game.name,
      game.en,
      game.tagline,
      game.description,
      ...game.variants.map((variant) => variant.note),
      ...aliases,
    ].join(" ");
    return [game.id, textTokens(text)];
  }),
);

/* ---------------- 匹配 ---------------- */

function isNegated(query: string, word: string): boolean {
  const normalizedQuery = normalizeMiniGameQuery(query);
  const normalizedWord = normalizeMiniGameQuery(word);
  if (!normalizedWord) return false;
  let index = normalizedQuery.indexOf(normalizedWord);
  while (index >= 0) {
    const before = normalizedQuery.slice(Math.max(0, index - 3), index);
    if (/(不|没|别|无|不想|不要|不用)$/.test(before)) return true;
    index = normalizedQuery.indexOf(normalizedWord, index + normalizedWord.length);
  }
  return false;
}

function fuzzyScore(query: string, game: MiniGameDefinition): number {
  const queryTokens = textTokens(query);
  if (queryTokens.size === 0) return 0;
  const gameTokens = GAME_TEXT_TOKENS.get(game.id) ?? new Set<string>();
  let overlap = 0;
  for (const token of queryTokens) {
    if (gameTokens.has(token)) overlap += 1;
  }
  if (overlap === 0) return 0;
  // 重叠 2 个 token 才算“有点像”；上限 12，避免压过意图规则。
  if (overlap < 2) return 1;
  return Math.min(12, 3 + (overlap - 2) * 2);
}

type Draft = {
  game: MiniGameDefinition;
  score: number;
  reasons: string[];
  matched: string[];
};

const MAX_REASONS = 3;
const MAX_MATCHED = 4;

function pushUnique(list: string[], value: string, limit: number): void {
  const text = value.trim();
  if (!text || list.includes(text) || list.length >= limit) return;
  list.push(text);
}

/**
 * 把一句描述识别成具体的小游戏，按可能性从高到低返回。
 *
 * - `describeMiniGames("想和朋友联机下棋")` → 五子棋 / 国际象棋 / 井字棋 …；
 * - `describeMiniGames("一个人解压的消消乐")` → 三消 / 泡泡龙 / 方块拼图 …；
 * - 完全认不出来时返回空数组，由界面引导用户换个说法。
 */
export function describeMiniGames(
  query: string,
  options: MiniGameSearchOptions = {},
): MiniGameSearchHit[] {
  const raw = String(query ?? "").trim();
  if (!raw) return [];
  const limit = Math.max(1, Math.min(20, options.limit ?? 6));
  const minScore = options.minScore ?? 10;
  const allowedIds = options.allowedIds ? new Set(options.allowedIds) : null;
  const normalizedQuery = normalizeMiniGameQuery(raw);
  if (!normalizedQuery) return [];

  const drafts: Draft[] = [];

  for (const game of MINI_GAMES) {
    if (allowedIds && !allowedIds.has(game.id)) continue;
    const reasons: string[] = [];
    const matched: string[] = [];
    let score = 0;

    // 1) 正式名 / 英文名
    const normalizedName = normalizeMiniGameQuery(game.name);
    const normalizedEn = normalizeMiniGameQuery(game.en);
    if (normalizedName.length >= 2 && normalizedQuery.includes(normalizedName)) {
      score += 46;
      pushUnique(reasons, game.name, MAX_REASONS);
      pushUnique(matched, game.name, MAX_MATCHED);
    } else if (normalizedEn.length >= 3 && normalizedQuery.includes(normalizedEn)) {
      score += 40;
      pushUnique(reasons, game.en, MAX_REASONS);
      pushUnique(matched, game.en, MAX_MATCHED);
    }

    // 2) 别名 / 俗称
    let aliasScore = 0;
    for (const alias of GAME_ALIASES[game.id] ?? []) {
      const normalizedAlias = normalizeMiniGameQuery(alias);
      if (normalizedAlias.length < 2) continue;
      if (!normalizedQuery.includes(normalizedAlias)) continue;
      if (isNegated(raw, alias)) continue;
      aliasScore += 30 + Math.min(10, normalizedAlias.length);
      pushUnique(reasons, alias, MAX_REASONS);
      pushUnique(matched, alias, MAX_MATCHED);
    }
    score += Math.min(64, aliasScore);

    // 3) 意图规则
    for (const rule of INTENT_RULES) {
      const applies = rule.gameIds
        ? rule.gameIds.includes(game.id) || Boolean(rule.test?.(game))
        : Boolean(rule.test?.(game));
      if (!applies) continue;
      let hitWord: string | null = null;
      for (const word of rule.words) {
        const normalizedWord = normalizeMiniGameQuery(word);
        if (normalizedWord.length < 1) continue;
        if (!normalizedQuery.includes(normalizedWord)) continue;
        if (isNegated(raw, word)) continue;
        hitWord = word;
        break;
      }
      if (!hitWord) continue;
      score += rule.weight;
      pushUnique(reasons, rule.reason, MAX_REASONS);
      pushUnique(matched, hitWord, MAX_MATCHED);
    }

    // 4) 描述文本的模糊重合
    const fuzzy = fuzzyScore(raw, game);
    if (fuzzy > 0) {
      score += fuzzy;
      if (reasons.length === 0) pushUnique(reasons, "描述接近", MAX_REASONS);
    }

    if (score >= minScore) {
      drafts.push({ game, score, reasons, matched });
    }
  }

  drafts.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (GAME_INDEX.get(a.game.id) ?? 0) - (GAME_INDEX.get(b.game.id) ?? 0);
  });

  return drafts.slice(0, limit).map((draft) => ({
    gameId: draft.game.id,
    score: draft.score,
    reasons: draft.reasons.slice(0, MAX_REASONS),
    matched: draft.matched.slice(0, MAX_MATCHED),
  }));
}

/** 按 id 找游戏定义的小工具，识别结果渲染时用。 */
export function miniGameById(id: MiniGameId): MiniGameDefinition | null {
  return GAME_BY_ID.get(id) ?? null;
}
