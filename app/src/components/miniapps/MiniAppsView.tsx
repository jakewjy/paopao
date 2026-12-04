import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api.ts";
import { subscribeGameEvents } from "../../gameBus.ts";
import type { User } from "../../types.ts";
import type { ServerEvent } from "../../ws.ts";
import type {
  MiniGameCategory,
  MiniGameFriendSummary,
  MiniGameId,
  MiniGameLobbySnapshot,
  MiniGameOverview,
  MiniGamePlayPrice,
  MiniGameSocial,
  MiniGameStat,
  OnlineMiniGameId,
  SystemMessagesPage,
} from "../../types.ts";
import {
  MINI_GAMES,
  MINI_GAME_CATEGORIES,
  MINI_GAME_TRIAL_TOTAL_REWARD,
  formatDuration,
  formatLaunchDate,
  formatScore,
  formatTrialRemaining,
  miniGameCategoryLabel,
  miniGameLaunchInfo,
  miniGameVariant,
  statHeadline,
  type MiniGameDefinition,
  type MiniGameReview,
  type MiniGameReviewPrompt,
  type MiniGameTrendStat,
  type MiniGameTrialGame,
  type MiniGameTrialTaskState,
} from "../../../../shared/miniapps.ts";
import { describeMiniGames } from "../../../../shared/gameSearch.ts";
import {
  COIN_PREMIUM_GAMES,
  DEFAULT_COIN_NAME,
  type CoinSummary,
} from "../../../../shared/coins.ts";
import { formatRelative } from "../../utils.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Modal } from "../Modal.tsx";
import { MiniGameCover, MiniGameGlyph } from "./MiniGameArt.tsx";
import { MiniLeaderboard } from "./MiniLeaderboard.tsx";
import {
  MiniGameRecommendStrip,
  MiniGameReviewComposer,
  MiniGameReviewsPanel,
} from "./MiniGameReviews.tsx";
import { Minesweeper } from "./Minesweeper.tsx";
import { GomokuGame } from "./GomokuGame.tsx";
import { ChessGame } from "./ChessGame.tsx";
import { Game2048 } from "./Game2048.tsx";
import { MemoryGame } from "./MemoryGame.tsx";
import { SlidePuzzle } from "./SlidePuzzle.tsx";
import { TicTacToeGame } from "./TicTacToeGame.tsx";
import { ConnectFourGame } from "./ConnectFourGame.tsx";
import { ReversiGame } from "./ReversiGame.tsx";
import { SnakeGame } from "./SnakeGame.tsx";
import { TetrisGame } from "./TetrisGame.tsx";
import { JungleGame } from "./JungleGame.tsx";
import { PongGame } from "./PongGame.tsx";
import { DrawGuessGame } from "./DrawGuessGame.tsx";
import { WerewolfGame } from "./WerewolfGame.tsx";
import { DouDizhuGame } from "./DouDizhuGame.tsx";
import { StackGame } from "./StackGame.tsx";
import { BubbleGame } from "./BubbleGame.tsx";
import { DoodleGame } from "./DoodleGame.tsx";
import { UnoGame } from "./UnoGame.tsx";
import { UndercoverGame } from "./UndercoverGame.tsx";
import { KlondikeGame } from "./KlondikeGame.tsx";
import { BlackjackGame } from "./BlackjackGame.tsx";
import { CheckersGame } from "./CheckersGame.tsx";
import { DotsGame } from "./DotsGame.tsx";
import { SudokuGame } from "./SudokuGame.tsx";
import { NonogramGame } from "./NonogramGame.tsx";
import { SokobanGame } from "./SokobanGame.tsx";
import { BreakoutGame } from "./BreakoutGame.tsx";
import { FlappyGame } from "./FlappyGame.tsx";
import { WhackGame } from "./WhackGame.tsx";
import { WordGuessGame } from "./WordGuessGame.tsx";
import { IdiomGuessGame } from "./IdiomGuessGame.tsx";
import { TypingSpeedGame } from "./TypingSpeedGame.tsx";
import { HextrisGame } from "./HextrisGame.tsx";
import { TrexRunGame } from "./TrexRunGame.tsx";
import { BlockPuzzleGame } from "./BlockPuzzleGame.tsx";
import { WaterSortGame } from "./WaterSortGame.tsx";
import { MahjongGame } from "./MahjongGame.tsx";
import { LightsOutGame } from "./LightsOutGame.tsx";
import { TriviaGame } from "./TriviaGame.tsx";
import { WordSearchGame } from "./WordSearchGame.tsx";
import { UnblockGame } from "./UnblockGame.tsx";
import { Match3Game } from "./Match3Game.tsx";
import { BingoGame } from "./BingoGame.tsx";
import { JokerPokerGame } from "./JokerPokerGame.tsx";
import { SurvivorGame } from "./SurvivorGame.tsx";
import { MetroGame } from "./MetroGame.tsx";
import { TilevilleGame } from "./TilevilleGame.tsx";
import { LuckySlotsGame } from "./LuckySlotsGame.tsx";
import { TowerDefenseGame } from "./TowerDefenseGame.tsx";
import { MiniGolfGame } from "./MiniGolfGame.tsx";
import { FruitNinjaGame } from "./FruitNinjaGame.tsx";
import { CrossyGame } from "./CrossyGame.tsx";
import { SlingshotGame } from "./SlingshotGame.tsx";
import { CutRopeGame } from "./CutRopeGame.tsx";
import { HanoiGame } from "./HanoiGame.tsx";
import { BattleshipGame } from "./BattleshipGame.tsx";
import { EmpireStrikesGame } from "./EmpireStrikesGame.tsx";
import { KakuroGame } from "./KakuroGame.tsx";
import { MastermindGame } from "./MastermindGame.tsx";
import { BasketballGame } from "./BasketballGame.tsx";
import { DartsGame } from "./DartsGame.tsx";
import { MazeGame } from "./MazeGame.tsx";
import { MancalaGame } from "./MancalaGame.tsx";

import { MiniLevelBadge } from "./MiniLevelBadge.tsx";
import { DescribeGameSearch } from "./DescribeGameSearch.tsx";
import type { MiniGameProps } from "./types.ts";

type Props = {
  me: User;
  online: Set<string>;
  onClose: () => void;
  onNotice: (text: string) => void;
  sendEvent: (event: ServerEvent) => void;
  joinRequest: {
    code: string;
    gameId: OnlineMiniGameId;
    fromName: string;
    nonce: number;
  } | null;
  onJoinHandled: () => void;
  /** 金币总览：余额 / 币名 / 付费游戏是否已拥有。null = 还没加载出来。 */
  coinSummary: CoinSummary | null;
  /** 解锁付费游戏成功后，把服务端返回的最新 summary 回传给 App。 */
  onCoinSummaryChange: (summary: CoinSummary) => void;
  /** 打开金币中心（赚币 / 签到 / 命名）。 */
  onOpenCoinCenter: () => void;
  /**
   * 当前打开的小游戏 id（null = 小程序首页 / 已退出）。
   * App 用它判断「用户正在玩小游戏」，作为「玩满 1 小时」时长上报的开关。
   */
  onActiveGameChange?: (gameId: MiniGameId | null) => void;
  /**
   * 递增信号：已经在小程序页时再点一次侧栏「小程序」/发现页入口，
   * 这里收到后回到小程序首页（等价于点顶部返回按钮，对局中仍会先确认）。
   */
  hubSignal?: number;
};

const FAVORITES_KEY = "paopao-miniapp-favorites";

const RULES: Record<MiniGameId, string[]> = {
  minesweeper: [
    "第一次点开的格子永远安全，周围八格也不会埋雷。",
    "右键（手机长按）插旗标记地雷；手机也可以打开「插旗模式」后直接点。",
    "点开所有非雷格子就通关，用时越短排名越靠前。",
    "点已翻开的数字，周围旗子数量和数字一致时会自动翻开周围。",
  ],
  gomoku: [
    "黑棋先行，双方轮流在 15 × 15 的交叉点落子。",
    "横、竖、斜任意方向先连成五颗的一方获胜。",
    "「人机」可选难度和执黑执白；「双人」同屏轮流落子；「联机」实时匹配或房间码约战。",
    "联机对局由服务端校验每一手，掉线 90 秒判负，结束后自动记录胜负。",
  ],
  chess: [
    "白方先行，目标是将死对方的王；无法应将且王未被攻击时是逼和。",
    "完整支持王车易位、吃过路兵、兵升变、将杀、逼和、子力不足与三次重复局面。",
    "点棋子查看合法落点，再点目标格落子；兵到底线会弹出升变选择。",
    "人机模式有三档难度；联机对局每一步都由服务端校验，胜负自动记入排行榜。",
  ],
  tictactoe: [
    "3 × 3 棋盘，X 先手；横、竖、斜先连成三个的一方获胜。",
    "人机、同屏双人和联机都支持；一局很快，适合随时拉朋友来一把。",
    "联机对局由服务端校验每一步，输赢自动记入好友胜场榜。",
  ],
  connect4: [
    "7 列 6 行，轮流选一列落子，棋子会落到该列最底部。",
    "横、竖、斜任意方向先连成四颗获胜；棋盘填满仍未连成四颗则和棋。",
    "人机有三档难度；联机时由服务端按列校验落子位置。",
  ],
  reversi: [
    "8 × 8 棋盘，黑白双方轮流落子；落子后夹住的对方棋子全部翻面。",
    "没有合法落点会自动跳过；双方都无棋可下时终局，棋子多的一方获胜。",
    "优先占角、少占角旁边的 X 位；人机和联机都支持。",
  ],
  snake: [
    "方向键 / WASD 控制小蛇，手机可以直接滑动。",
    "吃到果子得 10 分，身体变长；撞墙或咬到自己就结束。",
    "「悠闲 / 标准 / 极速」三档速度，空格可以暂停。",
    "分数会记入全站排行榜和好友榜。",
  ],
  tetris: [
    "方向键左右移动，上键旋转，空格硬降，C 键暂存方块。",
    "一次消 1/2/3/4 行分别得 100/300/500/800 分，等级越高倍率越高、下落越快。",
    "右侧能看到接下来的方块和暂存区；幽灵落点帮你判断落点。",
    "「经典 / 极速」两档速度，分数进入全站和好友最高分榜。",
  ],
  jungle: [
    "7 × 9 棋盘，双方各有象狮虎豹狼狗猫鼠八只野兽，轮流出动。",
    "大象最大，但老鼠可以吃大象；只有老鼠能下水，狮虎可以跳过整片水域。",
    "对方棋子踩进你的陷阱时战力归零；走进对方兽穴直接获胜。",
    "吃光对方棋子或对方无棋可走也获胜；200 步无吃子判和。",
  ],
  pong: [
    "上下各一块球拍，球碰到左右墙反弹；没接住球对方得分。",
    "先得到 7 分的一方获胜；来回越多球速越快。",
    "AI / 双人同屏 / 实时联机都支持，联机由服务端 30Hz 推进物理。",
    "移动端直接拖动下方球拍，电脑用鼠标或方向键。",
  ],
  drawguess: [
    "3–8 人房间，一人当画手，其他人在聊天框里猜词。",
    "画手只能画画和聊天，不能说出答案；猜对的人得 100 分，画手也得 40 分。",
    "一轮 60 秒，所有猜词者都猜对会提前结束；共 3 轮，轮流当画手。",
    "手机可以直接用手指在画板上画，画板和工具栏都适配触屏。",
  ],
  werewolf: [
    "6–8 人简化局：2 名狼人、1 名预言家，其余是村民。",
    "夜晚狼人选择要刀的人，预言家查验一名玩家的身份；天亮公布死讯。",
    "白天所有人讨论，随后投票放逐一人；平票则无人出局。",
    "狼人数量≥村民数量时狼人获胜；放逐所有狼人则村民获胜。",
  ],
  doudizhu: [
    "3 人一副牌，每人 17 张，底牌 3 张；依次叫地主，叫到的人拿底牌。",
    "地主先出牌，逆时针轮转；可以出单张、对子、顺子、飞机、炸弹等牌型。",
    "压不过可以不要；连续两家不要后，最后出牌的人重新领出。",
    "地主先出完牌地主赢；任意一名农民先出完牌农民赢。",
  ],
  uno: [
    "2–4 人开局，每人 7 张牌；出同色或同数字/动作牌，万能牌随时能出。",
    "跳过、反转、+2、+4 会改变回合；万能牌需要选择新颜色。",
    "轮到你时如果没牌可出，点「摸一张」后换下家。",
    "先出完手牌的人赢；支持快速匹配和房主再来一局。",
  ],
  undercover: [
    "4–8 人，平民拿到同一个词，卧底拿到相近但不同的词。",
    "第一轮用一句话描述自己的词，不能直接说出词。",
    "描述结束后投票，票数最多的人出局并公开身份；平票无人出局。",
    "所有卧底出局平民赢；卧底活到最后（场上只剩 2 人）卧底赢。",
  ],
  klondike: [
    "7 列牌堆、4 个花色收牌区；点选或拖动移动纸牌。",
    "红黑交替降序叠放；空列只能放 K；A 开始按花色收到 foundation。",
    "可切换抽 1 / 抽 3；把 52 张牌全部收回就赢。",
  ],
  blackjack: [
    "和庄家比点数，尽量接近 21 但不爆牌。",
    "A 算 1 或 11；首两张可以双倍下注。",
    "要牌 / 停牌，庄家 17 点停牌。",
  ],
  checkers: [
    "黑先，斜走、吃子、连吃，到底线升王。",
    "支持人机三档和双人同屏；无子可走判负。",
  ],
  dots: [
    "6×6 点阵，轮流画横线或竖线。",
    "闭合一个格子得分并继续落子；所有格子完成后分数高者胜。",
    "支持简单 AI 与双人同屏。",
  ],
  sudoku: [
    "每行、每列、每个 3×3 宫填 1–9 且不重复。",
    "三档难度、数字键盘、冲突提示；完成即胜。",
  ],
  nonogram: [
    "行列数字表示连续涂格的长度。",
    "点选涂格，标记 X 排除；还原图案即完成。",
  ],
  sokoban: [
    "方向键 / 滑动移动仓库工人，把箱子推到目标点。",
    "支持撤销、重开和多关卡；步数越少越好。",
  ],
  breakout: [
    "拖动挡板接球，打光所有砖块进入下一关。",
    "球速会越来越快；生命耗尽结束。",
  ],
  flappy: [
    "点击 / 触摸 / 空格拍翅膀，通过管道。",
    "撞到管道或地面结束，通过管道得分。",
  ],
  whack: [
    "3×3 地洞随机冒地鼠，点击命中得分。",
    "连击有额外加成，时间结束结算。",
  ],
  wordguess: [
    "输入 5 字母单词，绿色=位置正确，黄色=字母存在但位置不对，灰色=没有。",
    "6 次机会猜中隐藏单词；每天/随机一局。",
  ],
  idiomguess: [
    "输入四字成语，绿色=位置正确，黄色=成语里有但位置不对，灰色=没有。",
    "6 次机会猜中隐藏成语；只能填词库里的成语，卡住可以看释义。",
  ],
  typingspeed: [
    "屏幕上滚动一串常见英文单词，照着在输入框里打，空格分隔。",
    "打对变亮、打错变红；时间一到自动结算 WPM 和准确率。",
  ],
  hextris: [
    "方块从六个方向落下，左右旋转六边形接住它们。",
    "同一侧三块同色就消除，连击分数翻倍；叠到上限就结束。",
  ],
  trexrun: [
    "空格、↑ 或点击画面起跳，躲开仙人掌和低飞的翼龙。",
    "速度越跑越快，成绩按距离记入排行榜。",
  ],
  blockpuzzle: [
    "把随机方块拖进 8×8 棋盘，填满整行或整列消除。",
    "棋盘放不下新的三个方块就结束；连消连击更高分。",
  ],
  watersort: [
    "每根试管最多 4 层颜色；点选试管再点目标倒水。",
    "只能倒进同色或空试管；所有颜色分层即过关。",
  ],
  mahjong: [
    "点击两张相同且至少一侧/上方无遮挡的牌消除。",
    "清空整座牌山即完成；电脑端大屏体验最佳。",
  ],
  lightsout: [
    "点击一盏灯会翻转它和上下左右相邻的灯。",
    "把所有灯熄灭即完成；步数越少越好。",
  ],
  trivia: [
    "2–8 人房间，共 5 道四选一题目。",
    "每题 15 秒，答对得 100 分；所有人答完或时间到公布答案。",
    "最终得分最高的人获胜；支持快速匹配和房主再来一局。",
  ],
  wordsearch: [
    "在 10×10 字母网格里找出单词表里的词，横、竖、斜方向都可以。",
    "点击/拖动选择字母；找齐全部单词过关。",
  ],
  unblock: [
    "6×6 滑块棋盘，横向/纵向移动方块，把红色方块移到右侧出口。",
    "步数越少越好；支持 20 个关卡、撤销和重开。",
  ],
  match3: [
    "交换相邻宝石，三颗以上同色即可消除。",
    "消除后上方宝石下落并补充，连锁消除有额外分数。",
  ],
  bingo: [
    "2–8 人，每人一张 5×5 宾果卡，中心免费格默认标记。",
    "系统自动叫号，叫到自己的号码就点击盖住。",
    "先连成横/竖/斜线的人获胜；支持快速匹配和再来一局。",
  ],
  jokerpoker: [
    "每轮抽 8 张牌，选最多 5 张出牌；扑克牌型给基础筹码×倍率。",
    "每个盲注有目标分、4 次出牌、3 次弃牌；商店买小丑加筹码/倍率。",
    "3 个盲注后进入下一底注，无尽挑战最高分。",
  ],
  survivor: [
    "角色自动开火，WASD/方向键或手机摇杆移动，躲开怪潮。",
    "击杀掉经验，升级三选一强化；撑过 5 分钟和精英怪。",
  ],
  metro: [
    "在车站之间拖动画线，列车自动沿线运行。",
    "乘客要去同形状车站；线路有限，车站拥挤就结束。",
  ],
  tileville: [
    "旋转手牌板块，让相邻边缘的森林/田野/河流/村庄匹配。",
    "拼放得分，完成任务翻新板块；没有可放位置结束。",
  ],
  luckyslots: [
    "3×3 老虎机，每转花 1 金币；相同符号连成线赚金币。",
    "商店买新符号/升级，每 3 转交一次递增租金。",
  ],
  towerdefense: [
    "敌人沿路线走向基地；在空位建箭塔、炮塔、冰塔。",
    "点击已有塔升级或出售；挡住 10 波敌人和 Boss。",
  ],
  minigolf: [
    "拖动瞄准和力度，松手推杆；利用反弹和障碍进洞。",
    "用尽量少的杆数打完 6 个洞。",
  ],
  fruitninja: [
    "水果从下方抛起，滑动屏幕切开；切中炸弹扣命。",
    "连续切水果触发连击；60 秒/3 条命结束。",
  ],
  crossy: [
    "点击/方向键向前、左右跳；穿过车道、河流和铁轨。",
    "被车撞或落水结束；走得越远分越高。",
  ],
  slingshot: [
    "拖动弹弓调整角度和力度，松手发射。",
    "用弹珠撞倒方块/靶子；每关弹珠有限。",
  ],
  cutrope: [
    "滑动切断绳索，让糖果吃到星星并落进小怪物嘴里。",
    "物理摆动和切断时机是过关关键。",
  ],
  hanoi: [
    "每次只能移动一个圆盘，大盘不能压在小盘上。",
    "把整座塔从最左柱移到最右柱即完成。",
  ],
  battleship: [
    "2 人房间，10×10 海域，双方各 5 艘随机布阵。",
    "轮流点击对手海域开火；命中/未命中公开，先击沉全部战舰获胜。",
  ],
  empirestrikes: [
    "2 人联机兵棋：帝国先手，双方交替花 1 指挥点激活舰队；10 回合内分出胜负。",
    "帝国：攻陷反抗军秘密基地立即获胜，或第 10 回合结束控制 12 个以上星系。",
    "反抗军：完成 3 项战略任务立即获胜，或让秘密基地撑到第 10 回合结束。",
    "只有己方单位周围与己方控制星系有视野；星云和小行星带里的敌人要贴身才能发现。",
    "舰队进入敌军所在格自动交战：每点攻/防投 1 枚 d6，5–6 命中，最多 3 轮，攻方打不动会脱离接触。",
  ],
  kakuro: [
    "黑格提示每行/列数字和，白格填 1–9 且不重复。",
    "用数字键盘填格，冲突会高亮；填满即完成。",
  ],
  mastermind: [
    "4 位颜色密码，6 种颜色，最多 10 次猜测。",
    "黑点=颜色和位置都对，白点=颜色对位置错。",
  ],
  basketball: [
    "拖拽瞄准和力度投篮，篮球抛物线进筐。",
    "60 秒计时，连续命中触发连击加分。",
  ],
  darts: [
    "拖拽/点击瞄准投掷，靶心/双倍/三倍环得分。",
    "每轮 3 镖，10 轮总分挑战。",
  ],
  maze: [
    "从入口走到出口；方向键/WASD、滑动或屏幕按钮。",
    "三档尺寸：11×11、15×15、21×21；计时和步数。",
  ],
  mancala: [
    "选一个坑抓起种子顺时针播撒，落进自己仓库可继续。",
    "一方坑空时结束，仓库种子多者获胜；支持人机/双人。",
  ],
  stack: [
    "方块沿着塔顶左右移动，点击 / 触摸 / 空格让它落下。",
    "只有和下方方块重叠的部分会留下，突出部分被切掉。",
    "方块会越来越小、移动越来越快；完全没有重叠就结束。",
    "每叠一层得 1 分，挑战自己的最高层数。",
  ],
  bubble: [
    "点击 / 拖动屏幕瞄准，松手发射彩色泡泡。",
    "三个或更多同色泡泡连在一起就会消除；消掉后悬空的泡泡会掉落。",
    "每隔几次发射，泡泡墙会往下压；泡泡越过底线就结束。",
    "连消和掉落都加分，尽量打出连锁。",
  ],
  doodle: [
    "小兔子会自动弹跳，左右移动让它落在平台上。",
    "手机按住左 / 右区域或使用底部按钮；电脑用方向键 / A D。",
    "弹簧跳得更高，移动平台会左右滑，易碎平台只能踩一次。",
    "不断向上，高度就是分数；掉出屏幕结束。",
  ],
  "2048": [
    "用方向键、WASD 或手机滑动，让所有方块朝一个方向移动。",
    "两个相同数字相撞会合并成它们的和，并累加分数。",
    "合出 2048 后仍可以继续挑战更高分；没有空位且无法合并时结束。",
    "每一步都可以撤销一次，方便试不同的走法。",
  ],
  memory: [
    "每次翻开两张卡片，图案相同就配对成功，卡片会保持翻开。",
    "图案不同时卡片会翻回去，记住它们的位置。",
    "用更少的步数和更短的时间找齐所有配对，分数更高。",
    "三档难度：6 对、8 对、10 对，牌面每局重新洗牌。",
  ],
  slide: [
    "把数字从 1 开始按顺序排好，最后一行右下角留空。",
    "点空白格旁边的数字，或用方向键把方块挪进空白格。",
    "每一步都从可解的打乱状态开始，不用担心中途无解。",
    "步数和用时越少，分数越高。",
  ],
};

function readFavorites(): MiniGameId[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is MiniGameId =>
      MINI_GAMES.some((game) => game.id === id),
    );
  } catch {
    return [];
  }
}

function statFor(overview: MiniGameOverview | null, gameId: MiniGameId): MiniGameStat | null {
  return overview?.stats.find((stat) => stat.gameId === gameId) ?? null;
}

function variantStatFor(stat: MiniGameStat | null, variant: string) {
  if (!stat) return null;
  return stat.variants.find((item) => item.variant === variant) ?? null;
}

function bestLabel(game: MiniGameDefinition, stat: MiniGameStat | null, variant: string): string {
  const vstat = variantStatFor(stat, variant);
  if (!vstat || vstat.plays === 0) return "还没有成绩";
  if (game.leaderboard.metric === "wins") {
    return `${vstat.wins} 胜 ${vstat.draws} 平 ${vstat.losses} 负`;
  }
  if (game.leaderboard.metric === "time") {
    return vstat.bestDurationMs
      ? `最快 ${formatDuration(vstat.bestDurationMs)}`
      : "还没有完成过";
  }
  return vstat.bestScore ? `最高 ${formatScore(vstat.bestScore)} 分` : "还没有成绩";
}

type TrendSort = "plays" | "players" | "duration";

const TREND_SORTS: ReadonlyArray<{ id: TrendSort; label: string }> = [
  { id: "plays", label: "最火" },
  { id: "players", label: "最多人玩" },
  { id: "duration", label: "平均时长" },
];

/** 平均每局时长：没有时长数据时显示「—」。 */
function averageLabel(ms: number | null): string {
  return ms && ms > 0 ? formatDuration(ms) : "—";
}

/** 系统消息时间戳 → 「MM-DD HH:mm」，跨年的消息带上年份。 */
function formatStamp(ts: number): string {
  const date = new Date(ts);
  if (!Number.isFinite(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  const base = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
  return date.getFullYear() === new Date().getFullYear()
    ? base
    : `${date.getFullYear()}-${base}`;
}

/** 新游试玩任务按钮：首页新游榜和游戏页共用同一套状态与点击行为。 */
function TrialTaskButton({
  task,
  busy,
  onClaim,
}: {
  task: MiniGameTrialTaskState;
  busy: boolean;
  onClaim: () => void;
}) {
  const stateText = task.claimed
    ? "已领"
    : task.claimable
      ? `领 +${task.reward}`
      : `+${task.reward}`;
  return (
    <button
      type="button"
      className={`mini-trial-task${task.claimed ? " claimed" : ""}${
        task.claimable ? " claimable" : ""
      }`}
      disabled={!task.claimable || busy}
      onClick={onClaim}
      title={
        task.claimable
          ? `领取 ${task.reward} 币奖励`
          : task.claimed
            ? "这一档奖励已经领过了"
            : `还差 ${task.target - task.progress} 局完成「${task.label}」`
      }
    >
      <span className="mini-trial-task-icon" aria-hidden="true">
        {task.icon}
      </span>
      <span className="mini-trial-task-main">
        <b>{task.label}</b>
        <small>
          {task.completed ? task.description : `${task.progress}/${task.target} 局`}
        </small>
      </span>
      <em>{busy ? "领取中…" : stateText}</em>
    </button>
  );
}

function HeroArt() {
  const games = ["doudizhu", "drawguess", "werewolf", "tetris"]
    .map((id) => MINI_GAMES.find((game) => game.id === id))
    .filter((game): game is MiniGameDefinition => Boolean(game));
  return (
    <div className="mini-hero-art" aria-hidden="true">
      <span className="mini-hero-orb one" />
      <span className="mini-hero-orb two" />
      {games.map((game, index) => (
        <div key={game.id} className={`mini-hero-tile tile-${index + 1}`}>
          <MiniGameCover game={game} size="hero" />
        </div>
      ))}
    </div>
  );
}

function HubSkeleton() {
  return (
    <div className="mini-hub-skeleton" aria-hidden="true">
      <div className="mini-skeleton-hero" />
      <div className="mini-skeleton-toolbar" />
      <div className="mini-skeleton-grid">
        {Array.from({ length: 60 }).map((_, index) => (
          <div key={index} className="mini-skeleton-card" />
        ))}
      </div>
    </div>
  );
}

export function MiniAppsView({
  me,
  online,
  onClose,
  onNotice,
  sendEvent,
  joinRequest,
  onJoinHandled,
  coinSummary,
  onCoinSummaryChange,
  onOpenCoinCenter,
  onActiveGameChange,
  hubSignal,
}: Props) {
  const [activeId, setActiveId] = useState<MiniGameId | null>(null);
  const [isPhone, setIsPhone] = useState(() =>
    typeof window === "undefined"
      ? false
      : window.matchMedia("(max-width: 1024px)").matches,
  );
  const [overview, setOverview] = useState<MiniGameOverview | null>(null);
  const [social, setSocial] = useState<MiniGameSocial | null>(null);
  const [socialLoading, setSocialLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<MiniGameCategory>("all");
  const [query, setQuery] = useState("");
  /** 「描述找游戏」弹窗开关：不用记游戏名，说一句想玩什么样的即可。 */
  const [describeOpen, setDescribeOpen] = useState(false);
  const [favorites, setFavorites] = useState<MiniGameId[]>(readFavorites);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [variantByGame, setVariantByGame] = useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        MINI_GAMES.map((game) => [game.id, game.defaultVariant]),
      ),
  );
  const [leaderboardVersion, setLeaderboardVersion] = useState(0);
  const [podiumGameId, setPodiumGameId] = useState<MiniGameId>("gomoku");
  const [helpOpen, setHelpOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [autoJoin, setAutoJoin] = useState<{
    gameId: OnlineMiniGameId;
    code: string;
  } | null>(null);
  const [autoInvite, setAutoInvite] = useState<{
    gameId: OnlineMiniGameId;
    friendId: string;
  } | null>(null);
  const [challengeFriend, setChallengeFriend] =
    useState<MiniGameFriendSummary | null>(null);
  const [challengeOpen, setChallengeOpen] = useState(false);
  // 余额不足弹窗：点游戏时余额不够当前每局价，复用弹窗组件提示去赚币。
  const [unlockGame, setUnlockGame] = useState<MiniGameDefinition | null>(null);
  // 系统消息（成就达成 / 商店提醒）：挂载与 overview 刷新后静默重拉。
  const [sysMsg, setSysMsg] = useState<SystemMessagesPage>({
    messages: [],
    unread: 0,
  });
  const [sysMsgOpen, setSysMsgOpen] = useState(false);
  // 新游倒计时 / 限免状态每 30 秒重算一次，长时间挂在页面上也不会显示过期文案。
  const [now, setNow] = useState(() => Date.now());
  // 服务端时间 - 本机时间。新游窗口以服务端为准，设备时钟不准也不会提前锁游戏。
  const [clockOffset, setClockOffset] = useState(0);
  const [trendSort, setTrendSort] = useState<TrendSort>("plays");
  const [claimingTask, setClaimingTask] = useState<string | null>(null);

  // 口碑 / 推荐：
  // - reviewPrompt：服务端判定的自动邀请（连玩 3 局 / 累计 5 局），玩完一局后弹；
  // - manualReview：侧栏「写评价 / 改评价」入口，带上我上次那条做预填；
  // - reviewVersion：评价提交成功后递增，推荐流和口碑面板据此刷新。
  const [reviewPrompt, setReviewPrompt] = useState<MiniGameReviewPrompt | null>(null);
  const [manualReview, setManualReview] = useState<{
    game: MiniGameDefinition;
    mine: MiniGameReview | null;
  } | null>(null);
  const [reviewVersion, setReviewVersion] = useState(0);

  // 所有「上架 / 限免 / 倒计时」判断都用服务端时间，避免手机时钟偏几小时就提前锁游戏。
  const serverNow = now + clockOffset;

  const scrollRef = useRef<HTMLDivElement>(null);
  const leaveGuardRef = useRef<(() => boolean) | null>(null);
  const loadTokenRef = useRef(0);
  const socialRef = useRef<MiniGameSocial | null>(null);
  const onlineKey = useMemo(() => [...online].sort().join(","), [online]);

  const activeGame = activeId
    ? MINI_GAMES.find((game) => game.id === activeId) ?? null
    : null;
  const activeVariant = activeGame
    ? variantByGame[activeGame.id] ?? activeGame.defaultVariant
    : "";

  // 把「当前在玩哪款小游戏」告诉 App（null = 首页 / 已退出），
  // App 据此决定是否按 30 秒上报「玩小游戏」时长；切游戏 / 退出 / 卸载都要通知。
  useEffect(() => {
    onActiveGameChange?.(activeId);
    return () => onActiveGameChange?.(null);
  }, [activeId, onActiveGameChange]);

  // 金币 / 按局计费：是否已买断以服务端 summary 为准（历史买断过
  // COIN_PREMIUM_GAMES 的用户永久免费），每局价格来自 overview 实时下发。
  const coinName = coinSummary?.coinName ?? DEFAULT_COIN_NAME;
  const coinBalance = coinSummary?.balance ?? null;
  const coinBalanceLabel =
    coinBalance === null ? "—" : coinBalance.toLocaleString("zh-CN");
  const ownedGameIds = useMemo(
    () =>
      new Set(
        (coinSummary?.premiumGames ?? [])
          .filter((item) => item.owned)
          .map((item) => item.gameId),
      ),
    [coinSummary],
  );
  const isPremiumGame = (gameId: MiniGameId): boolean =>
    COIN_PREMIUM_GAMES.some((item) => item.gameId === gameId);
  // 某款游戏当前每局价格（服务端按近 7 天热度分档实时下发）；
  // overview 还没加载好时返回 null，调用方不显示价格。
  const playPriceOf = (gameId: MiniGameId): MiniGamePlayPrice | null =>
    overview?.playPrices.find((item) => item.gameId === gameId) ?? null;

  const registerLeaveGuard = useCallback((guard: (() => boolean) | null) => {
    leaveGuardRef.current = guard;
  }, []);

  const loadOverview = useCallback(async (background = false) => {
    const token = ++loadTokenRef.current;
    if (background) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await api.fetchMiniGameOverview();
      if (loadTokenRef.current !== token) return;
      setOverview(data);
      // 老版本服务端没有 trial 字段时退化成设备时间，不影响首页其他内容。
      const serverTime = data.trial?.now;
      if (typeof serverTime === "number" && Number.isFinite(serverTime)) {
        setClockOffset(serverTime - Date.now());
      }
    } catch (err) {
      if (loadTokenRef.current !== token) return;
      setError(err instanceof Error ? err.message : "小程序加载失败");
    } finally {
      if (loadTokenRef.current === token) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const loadSocial = useCallback(async () => {
    try {
      const data = await api.fetchMiniGameSocial();
      socialRef.current = data;
      setSocial(data);
    } catch {
      // 好友数据失败不影响玩游戏；等级区会显示成加载/空状态。
      setSocial(null);
    } finally {
      setSocialLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    void loadSocial();
    return () => {
      loadTokenRef.current += 1;
    };
  }, [loadOverview, loadSocial]);

  // 系统消息：挂载时拉一次；overview 每次刷新（完成一局 / 手动刷新都会
  // setOverview）后静默重拉，成就达成和商店提醒的红点才能及时跟上。
  // 失败只打 warn，不打扰玩游戏。
  useEffect(() => {
    api
      .fetchSystemMessages()
      .then(setSysMsg)
      .catch((err) => console.warn("系统消息加载失败", err));
  }, [overview]);

  // 好友上下线时刷新好友等级/在线状态，联机大厅的「在线好友」才不会一直停留在旧快照。
  useEffect(() => {
    if (!socialRef.current) return;
    void loadSocial();
  }, [onlineKey, loadSocial]);

  // 大厅人数是全局广播；首页不用刷新也能看到「正在匹配 / 联机中」变化。
  useEffect(() => {
    return subscribeGameEvents((event) => {
      if (event.type !== "game:lobby") return;
      const lobby = event.lobby as MiniGameLobbySnapshot | undefined;
      if (!lobby) return;
      setOverview((previous) =>
        previous
          ? {
              ...previous,
              live: lobby.live,
              totals: { ...previous.totals, queued: lobby.queued },
            }
          : previous,
      );
    });
  }, []);

  // 从聊天里的邀请进来：直接打开对应游戏并自动加入房间。
  useEffect(() => {
    if (!joinRequest) return;
    setActiveId(joinRequest.gameId);
    setAutoJoin({ gameId: joinRequest.gameId, code: joinRequest.code });
    onJoinHandled();
  }, [joinRequest, onJoinHandled]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [activeId]);

  const toggleFavorite = (gameId: MiniGameId) => {
    setFavorites((previous) => {
      const next = previous.includes(gameId)
        ? previous.filter((id) => id !== gameId)
        : [...previous, gameId];
      try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      } catch {
        // 隐私模式写不进去也不影响当前页面。
      }
      return next;
    });
  };

  const submitRecord = useCallback(
    async (input: Parameters<MiniGameProps["onResult"]>[0]) => {
      try {
        const result = await api.submitMiniGameRecord(input);
        setOverview((previous) => {
          if (!previous) return previous;
          const recent = [
            result.record,
            ...previous.recent.filter((item) => item.id !== result.record.id),
          ].slice(0, 6);
          return {
            ...previous,
            stats: result.stats,
            recent,
            popular: {
              ...previous.popular,
              [input.gameId]: (previous.popular[input.gameId] ?? 0) + 1,
            },
            totals: {
              ...previous.totals,
              matches: previous.totals.matches + 1,
            },
          };
        });
        setLeaderboardVersion((version) => version + 1);
        void loadSocial();
        // 热度榜 / 新游试玩进度都来自服务端聚合，完成一局后后台刷新一次。
        void loadOverview(true);
        // 服务端判定「该邀请评价了」（连玩 3 局 / 累计 5 局 + 冷却与次数抑制）
        // 就在结算后弹出评价框；判定全部在服务端，避免各端弹得不一致。
        if (result.reviewPrompt) setReviewPrompt(result.reviewPrompt);
      } catch (err) {
        onNotice(err instanceof Error ? err.message : "成绩保存失败");
      }
    },
    [loadOverview, loadSocial, onNotice],
  );

  const claimTrialReward = useCallback(
    async (game: MiniGameDefinition, task: MiniGameTrialTaskState) => {
      if (claimingTask) return;
      const key = `${game.id}:${task.id}`;
      setClaimingTask(key);
      try {
        const result = await api.claimMiniGameTrialReward(game.id, task.id);
        onCoinSummaryChange(result.summary);
        setOverview((previous) =>
          previous ? { ...previous, trial: result.trial } : previous,
        );
        // 取消所有还在飞的旧 overview 请求，再拉一次最新聚合；
        // 否则「完成一局」触发的旧请求可能晚到，把刚领完的任务覆盖回可领取。
        void loadOverview(true);
        onNotice(
          `新游试玩奖励 +${result.amount} ${result.summary.coinName}，已到账`,
        );
      } catch (err) {
        onNotice(err instanceof Error ? err.message : "奖励领取失败");
        // 进度 / 已领状态以服务端为准，失败后重新拉一次避免按钮状态卡住。
        void loadOverview(true);
      } finally {
        setClaimingTask(null);
      }
    },
    [claimingTask, loadOverview, onCoinSummaryChange, onNotice],
  );

  const refreshOverview = useCallback(async () => {
    await Promise.all([loadOverview(true), loadSocial()]);
    setLeaderboardVersion((version) => version + 1);
  }, [loadOverview, loadSocial]);

  const openGame = (gameId: MiniGameId) => {
    // 按局计费：余额不够当前每局价时先弹提示（金币中心赚够了再来），
    // 已买断 / 限免 / 价格未下发 / 余额未加载都直接进；服务端还会兜底 402。
    const playPrice = playPriceOf(gameId);
    if (
      playPrice !== null &&
      playPrice.price > 0 &&
      !ownedGameIds.has(gameId) &&
      coinBalance !== null &&
      coinBalance < playPrice.price
    ) {
      const game = MINI_GAMES.find((item) => item.id === gameId) ?? null;
      setUnlockGame(game);
      return;
    }
    setActiveId(gameId);
    setAutoInvite(null);
    setHelpOpen(false);
  };

  /** 全部已读：服务端标记成功后同步本地未读数（消息列表就地加 readAt）。 */
  const markSysMsgRead = async () => {
    try {
      const result = await api.markAllSystemMessagesRead();
      setSysMsg((previous) => ({
        messages: previous.messages.map((item) =>
          item.readAt ? item : { ...item, readAt: Date.now() },
        ),
        unread: result.unread,
      }));
    } catch (err) {
      console.warn("系统消息全部已读失败", err);
    }
  };

  /* ---------- 电脑端全屏游戏 ---------- */

  const gameMainRef = useRef<HTMLDivElement>(null);
  const [fullscreenOn, setFullscreenOn] = useState(false);
  // 手机浏览器大多不支持元素级全屏（iOS Safari 只给视频），
  // 用 fullscreenEnabled 探测：不支持的设备根本不显示这个按钮。
  const [fullscreenEnabled, setFullscreenEnabled] = useState(
    () =>
      typeof document !== "undefined" &&
      typeof document.fullscreenEnabled === "boolean" &&
      document.fullscreenEnabled,
  );

  useEffect(() => {
    const onChange = () => setFullscreenOn(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    const target = gameMainRef.current;
    if (!target) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      target
        .requestFullscreen()
        .then(() => setFullscreenEnabled(true))
        .catch(() => setFullscreenEnabled(false));
    }
  };

  /* 全屏 / 大框模式的自适应：用 CSS zoom 而不是 transform: scale。
     zoom 改变布局尺寸，canvas 类游戏（自带 ResizeObserver）会按新尺寸
     以更高分辨率重绘，放大不糊；transform 只是位图拉伸，放大必糊。
     - 全屏：按游戏自然尺寸等比缩放到铺满屏幕（过大的游戏等比缩小到装得下）
     - 大框模式（非全屏）：固定宽度的游戏放大到填满卡片宽度，有上限；
       自适应游戏量出来就是 1 倍，不受影响。 */
  const gameStageRef = useRef<HTMLDivElement>(null);
  const [gameZoom, setGameZoom] = useState(1);
  // zoom 会影响 getBoundingClientRect，量尺寸时用它把当前倍数除回去。
  const zoomRef = useRef(1);

  useEffect(() => {
    // 换游戏 / 进出全屏时先回到 1 倍，量出真实自然尺寸。
    zoomRef.current = 1;
    setGameZoom(1);

    const compute = () => {
      const stage = gameStageRef.current;
      const game = stage?.firstElementChild as HTMLElement | null;
      if (!stage || !game) return;
      const rect = game.getBoundingClientRect();
      const natW = rect.width / zoomRef.current;
      if (natW < 2 || rect.height < 2) return;

      let next: number;
      if (fullscreenOn) {
        const scale = Math.min(
          (window.innerWidth * 0.94) / natW,
          (window.innerHeight * 0.88) / ((rect.height / zoomRef.current)),
        );
        // 过小的游戏最多放 3 倍，过大的游戏缩到最小 0.6 倍保证装得下。
        next = Math.min(3, Math.max(0.6, scale * 0.985));
      } else {
        const main = gameMainRef.current;
        if (!main) return;
        const pad = getComputedStyle(main);
        const availW =
          main.clientWidth -
          parseFloat(pad.paddingLeft) -
          parseFloat(pad.paddingRight);
        if (availW < 100) return;
        next = Math.min(1.5, Math.max(1, (availW / natW) * 0.985));
      }
      if (Math.abs(next - zoomRef.current) > 0.02) {
        zoomRef.current = next;
        setGameZoom(next);
      }
    };

    // 等布局稳定再量（zoom 变化会再触发重排），连量两帧 + 延时补量。
    const raf1 = requestAnimationFrame(compute);
    const raf2 = requestAnimationFrame(() => requestAnimationFrame(compute));
    const timer = window.setTimeout(compute, 400);
    window.addEventListener("resize", compute);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      clearTimeout(timer);
      window.removeEventListener("resize", compute);
    };
  }, [fullscreenOn, activeGame?.id]);

  /* 桌宠联动：打开游戏时广播「游戏模式」，pet-widget 会把桌宠圈在屏幕两侧
     边缘、不进游戏区（见 paopao-avatar/pet-widget.js 的 syncGameMode）。 */
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("paopao:pet-game-mode", { detail: { active: Boolean(activeGame) } }),
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("paopao:pet-game-mode", { detail: { active: false } }),
      );
    };
  }, [activeGame?.id, Boolean(activeGame)]);

  const openChallenge = (friend: MiniGameFriendSummary) => {
    setChallengeFriend(friend);
    setChallengeOpen(true);
  };

  const chooseChallenge = (gameId: OnlineMiniGameId) => {
    if (!challengeFriend) return;
    setChallengeOpen(false);
    setAutoInvite({ gameId, friendId: challengeFriend.user.id });
    setActiveId(gameId);
    setHelpOpen(false);
  };

  const goBack = () => {
    if (activeId) {
      if (leaveGuardRef.current?.()) {
        setLeaveConfirmOpen(true);
      } else {
        setActiveId(null);
        setAutoJoin(null);
        setAutoInvite(null);
      }
      return;
    }
    onClose();
  };

  const closeGame = () => {
    setActiveId(null);
    setAutoJoin(null);
    setAutoInvite(null);
    setLeaveConfirmOpen(false);
  };

  /**
   * 「再点一次侧栏小程序入口」= 回到小程序首页。
   *
   * App 在 view 已经是 mini 时只会递增 hubSignal；这里只在信号变化时动作，
   * 首次挂载不触发。走 goBack() 而不是直接 closeGame()，联机对局中仍会
   * 先弹「离开会判负」确认，和点顶部返回按钮完全一致。
   */
  const hubSignalRef = useRef(hubSignal ?? 0);
  const goBackRef = useRef(goBack);
  const activeIdRef = useRef<MiniGameId | null>(activeId);
  goBackRef.current = goBack;
  activeIdRef.current = activeId;
  useEffect(() => {
    const signal = hubSignal ?? 0;
    if (signal === hubSignalRef.current) return;
    hubSignalRef.current = signal;
    if (activeIdRef.current) goBackRef.current();
  }, [hubSignal]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1024px)");
    const update = () => setIsPhone(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const availableGames = useMemo(
    () =>
      isPhone
        ? MINI_GAMES.filter((game) => game.platforms !== "desktop")
        : MINI_GAMES,
    [isPhone],
  );

  const recentGames = useMemo(() => {
    const list: Array<{ game: MiniGameDefinition; at: number; record: MiniGameOverview["recent"][number] }> = [];
    const seen = new Set<MiniGameId>();
    for (const record of overview?.recent ?? []) {
      if (seen.has(record.gameId)) continue;
      const game = availableGames.find((item) => item.id === record.gameId);
      if (!game) continue;
      seen.add(record.gameId);
      list.push({ game, at: record.createdAt, record });
      if (list.length >= 4) break;
    }
    return list;
  }, [availableGames, overview?.recent]);

  const visibleGames = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    let list = availableGames.filter((game) => {
      if (category !== "all" && !game.categories.includes(category)) return false;
      if (favoritesOnly && !favorites.includes(game.id)) return false;
      if (!keyword) return true;
      // 名字 / 英文名 / 一句简介里的命中永远算数；长简介按字面匹配很容易误中
      // （例如「落**下棋**子」会被当成搜索「下棋」），所以 1–2 个字的关键词
      // 不搜长简介，交给下面的「描述识别」兜底处理。
      const basic = [game.name, game.en, game.tagline].join(" ").toLowerCase();
      if (basic.includes(keyword)) return true;
      return keyword.length >= 3 && game.description.toLowerCase().includes(keyword);
    });
    if (favoritesOnly) {
      list = [...list].sort(
        (a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)),
      );
    }
    return list;
  }, [availableGames, category, favorites, favoritesOnly, query]);

  /**
   * 文字搜索没命中时，用「描述找游戏」的识别结果兜底：
   * 搜「下棋」「消消乐」「能联机的」这类说法不是任何游戏的名字，但用户明显在
   * 描述想玩什么，直接把识别结果排进目录，比只回一句「没找到」有用。
   */
  const describedGames = useMemo(() => {
    // 字面搜索已经有结果时不需要算描述识别，省掉每次输入的重算。
    if (visibleGames.length > 0) return [] as MiniGameDefinition[];
    const keyword = query.trim();
    if (keyword.length < 2) return [] as MiniGameDefinition[];
    return describeMiniGames(keyword, { limit: 10 })
      .map((hit) => availableGames.find((game) => game.id === hit.gameId))
      .filter((game): game is MiniGameDefinition => Boolean(game))
      .filter((game) => category === "all" || game.categories.includes(category))
      .filter((game) => !favoritesOnly || favorites.includes(game.id));
  }, [availableGames, category, favorites, favoritesOnly, query, visibleGames.length]);

  const usingDescribe = visibleGames.length === 0 && describedGames.length > 0;
  const shownGames = usingDescribe ? describedGames : visibleGames;

  // 本周最火：服务端按最近 7 天聚合，客户端只负责按当前 tab 排序并取前 6。
  const trendingGames = useMemo(() => {
    const list: Array<{ game: MiniGameDefinition; stat: MiniGameTrendStat }> = [];
    for (const stat of overview?.trending ?? []) {
      if (stat.plays <= 0) continue;
      const game = availableGames.find((item) => item.id === stat.gameId);
      if (game) list.push({ game, stat });
    }
    list.sort((a, b) => {
      if (trendSort === "players") {
        return b.stat.players - a.stat.players || b.stat.plays - a.stat.plays;
      }
      if (trendSort === "duration") {
        return (
          (b.stat.averageDurationMs ?? 0) - (a.stat.averageDurationMs ?? 0) ||
          b.stat.plays - a.stat.plays
        );
      }
      return b.stat.plays - a.stat.plays || b.stat.players - a.stat.players;
    });
    return list.slice(0, 6);
  }, [availableGames, overview?.trending, trendSort]);

  // 新游上架榜：只展示当前设备能玩的游戏，排名由服务端按试玩人数 / 局数算好。
  const trialGames = useMemo(() => {
    const list: Array<{
      game: MiniGameDefinition;
      trial: MiniGameTrialGame;
    }> = [];
    for (const trial of overview?.trial?.games ?? []) {
      const game = availableGames.find((item) => item.id === trial.gameId);
      if (!game) continue;
      // 页面长时间不刷新时，过了 14 天窗口的新游自动从榜单里消失。
      if (!miniGameLaunchInfo(game, serverNow)?.isNew) continue;
      list.push({ game, trial });
    }
    return list;
  }, [availableGames, overview?.trial?.games, serverNow]);

  const activeTrend = activeGame
    ? overview?.trending.find((stat) => stat.gameId === activeGame.id) ?? null
    : null;
  const activeTrial = activeGame
    ? overview?.trial?.games?.find((trial) => trial.gameId === activeGame.id) ?? null
    : null;
  const activeLaunch = activeGame
    ? miniGameLaunchInfo(activeGame, serverNow)
    : null;
  const activeFreeTrial = Boolean(activeTrial && activeLaunch?.freeTrial);
  // 游戏页头部价格标：已买断显示「已买断」，限免期间不重复显示每局价。
  const activePlayPrice = activeGame ? playPriceOf(activeGame.id) : null;
  const activeOwned = activeGame ? ownedGameIds.has(activeGame.id) : false;
  const hasFreeTrialGame = trialGames.some(({ game }) =>
    Boolean(miniGameLaunchInfo(game, serverNow)?.freeTrial),
  );

  const totalPlayers = overview?.totals.players ?? 0;
  const totalMatches = overview?.totals.matches ?? 0;
  const live = overview?.live ?? 0;
  const queued = overview?.totals.queued ?? 0;
  const podiumGame =
    availableGames.find((game) => game.id === podiumGameId) ??
    availableGames[0] ??
    MINI_GAMES[0];
  const podiumVariant =
    variantByGame[podiumGame.id] ?? podiumGame.defaultVariant;

  // 余额不足弹窗：每局价来自服务端实时下发，余额直接用全局 coinBalanceLabel。
  const unlockPlayPrice = unlockGame ? playPriceOf(unlockGame.id) : null;

  const gameProps = activeGame
    ? {
        me,
        game: activeGame,
        variant: activeVariant,
        stat: statFor(overview, activeGame.id),
        social,
        onVariantChange: (variant: string) =>
          setVariantByGame((previous) => ({
            ...previous,
            [activeGame.id]: variant,
          })),
        onResult: submitRecord,
        onNotice,
        onOnlineFinished: () => void refreshOverview(),
        onBackToHub: () => {
          setActiveId(null);
          setAutoJoin(null);
          setAutoInvite(null);
          setHelpOpen(false);
        },
        sendEvent,
        registerLeaveGuard,
        autoJoinCode:
          autoJoin && autoJoin.gameId === activeGame.id
            ? autoJoin.code
            : null,
        onAutoJoinConsumed: () => setAutoJoin(null),
        autoInviteUserId:
          autoInvite && autoInvite.gameId === activeGame.id
            ? autoInvite.friendId
            : null,
        onAutoInviteConsumed: () => setAutoInvite(null),
      }
    : null;

  return (
    <main className="miniapps-view" data-testid="miniapps-view">
      <header className="miniapps-head">
        <button
          className="icon-btn soft miniapps-back"
          onClick={goBack}
          aria-label={activeId ? "返回小程序" : "返回聊天"}
          title={activeId ? "返回小程序" : "返回聊天"}
        >
          <Icon name="back" size={19} />
        </button>
        <div className="miniapps-head-title">
          <span className="eyebrow">{activeGame ? "MINI APP" : "PAOPAO MINI APPS"}</span>
          <h1>{activeGame ? activeGame.name : "小程序"}</h1>
        </div>
        {activeGame ? (
          <span className="miniapps-head-sub">
            {activeGame.tagline}
            {activeGame.variants.length > 1 ? (
              <em> · {miniGameVariant(activeGame, activeVariant).label}</em>
            ) : null}
            {activeTrial && activeFreeTrial && isPremiumGame(activeGame.id) ? (
              <em className="miniapps-head-free">
                {" "}
                · 新游限免{" "}
                {formatTrialRemaining(
                  Math.max(0, activeTrial.freeTrialEndsAt - serverNow),
                )}
              </em>
            ) : null}
            {activeOwned ? (
              <em className="miniapps-head-price"> · 已买断</em>
            ) : activePlayPrice && !activeFreeTrial ? (
              <em className="miniapps-head-price">
                {" "}
                · {activePlayPrice.price} {coinName}/局
              </em>
            ) : null}
          </span>
        ) : (
          <span className="miniapps-head-sub">点开就玩，和泡泡好友来一局</span>
        )}
        <div className="miniapps-head-actions">
          {activeGame ? (
            <button
              className="ghost-btn small miniapps-rule-btn"
              onClick={() => setHelpOpen(true)}
            >
              <Icon name="help" size={14} />
              玩法
            </button>
          ) : (
            <>
              {/* 系统消息铃铛：未读数红点；面板是头部的绝对定位浮层。 */}
              <div className="mini-bell-wrap">
                <button
                  type="button"
                  className={`icon-btn soft mini-bell${sysMsgOpen ? " open" : ""}`}
                  data-testid="mini-bell"
                  aria-label={`系统消息，${sysMsg.unread} 条未读`}
                  title="系统消息"
                  aria-expanded={sysMsgOpen}
                  onClick={() => setSysMsgOpen((value) => !value)}
                >
                  <span aria-hidden="true">🔔</span>
                  {sysMsg.unread > 0 ? (
                    <i className="mini-bell-dot" data-testid="mini-bell-unread">
                      {sysMsg.unread > 99 ? "99+" : sysMsg.unread}
                    </i>
                  ) : null}
                </button>
                {sysMsgOpen ? (
                  <div className="mini-sysmsg-panel" data-testid="mini-sysmsg-panel">
                    <div className="mini-sysmsg-head">
                      <b>系统消息</b>
                      <button
                        type="button"
                        className="mini-sysmsg-readall"
                        data-testid="mini-sysmsg-readall"
                        onClick={() => void markSysMsgRead()}
                        disabled={sysMsg.unread === 0}
                      >
                        全部已读
                      </button>
                    </div>
                    <div className="mini-sysmsg-list">
                      {sysMsg.messages.length === 0 ? (
                        <p className="mini-sysmsg-empty">还没有系统消息</p>
                      ) : (
                        sysMsg.messages.map((msg) => (
                          <article
                            key={msg.id}
                            className={`mini-sysmsg-item${msg.readAt ? "" : " unread"}`}
                          >
                            <span
                              className="mini-sysmsg-icon"
                              aria-hidden="true"
                            >
                              {msg.kind === "achievement" ? "🏅" : "🛍️"}
                            </span>
                            <div className="mini-sysmsg-main">
                              <b>{msg.title}</b>
                              <p>{msg.body}</p>
                              <small>{formatStamp(msg.createdAt)}</small>
                            </div>
                          </article>
                        ))
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
              <button
                className="icon-btn soft"
                onClick={() => void refreshOverview()}
                aria-label="刷新小程序数据"
                title="刷新"
                disabled={loading || refreshing}
              >
                <Icon name="refresh" size={18} />
              </button>
            </>
          )}
          {activeGame ? null : (
            <button
              className="icon-btn soft miniapps-close"
              onClick={onClose}
              aria-label="关闭小程序"
              title="关闭小程序"
            >
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
      </header>

      <div className="miniapps-scroll" ref={scrollRef}>
        {activeGame && gameProps ? (
          <div className={`mini-game-layout${activeGame.party ? " party-game-layout" : ""}`}>
            <div
              className="mini-game-main"
              ref={gameMainRef}
              data-testid={`mini-game-${activeGame.id}`}
            >
              {fullscreenEnabled ? (
                <div className="mini-game-fsbar">
                  <button
                    className="ghost-btn small mini-fs-btn"
                    data-testid="mini-game-fullscreen"
                    onClick={toggleFullscreen}
                    title={fullscreenOn ? "退出全屏" : "全屏玩这款游戏"}
                  >
                    <Icon name="expand" size={14} />
                    {fullscreenOn ? "退出全屏" : "全屏"}
                  </button>
                </div>
              ) : null}
              {/*
                stage：全屏 / 大框模式用 CSS zoom 自适应（见上方注释）。
                zoom 改变布局尺寸，canvas 游戏会按新尺寸重绘，放大不掉分辨率；
                各游戏内部的固定宽度在 zoom 坐标系里照样生效，布局不会被拉坏。
              */}
              <div
                ref={gameStageRef}
                className={`mini-game-stage${fullscreenOn ? " is-full" : ""}`}
                style={gameZoom !== 1 ? { zoom: gameZoom } : undefined}
              >
              {activeGame.id === "minesweeper" ? <Minesweeper {...gameProps} /> : null}
              {activeGame.id === "gomoku" ? <GomokuGame {...gameProps} /> : null}
              {activeGame.id === "chess" ? <ChessGame {...gameProps} /> : null}
              {activeGame.id === "tictactoe" ? <TicTacToeGame {...gameProps} /> : null}
              {activeGame.id === "connect4" ? <ConnectFourGame {...gameProps} /> : null}
              {activeGame.id === "reversi" ? <ReversiGame {...gameProps} /> : null}
              {activeGame.id === "snake" ? <SnakeGame {...gameProps} /> : null}
              {activeGame.id === "tetris" ? <TetrisGame {...gameProps} /> : null}
              {activeGame.id === "jungle" ? <JungleGame {...gameProps} /> : null}
              {activeGame.id === "pong" ? <PongGame {...gameProps} /> : null}
              {activeGame.id === "drawguess" ? <DrawGuessGame {...gameProps} /> : null}
              {activeGame.id === "werewolf" ? <WerewolfGame {...gameProps} /> : null}
              {activeGame.id === "doudizhu" ? <DouDizhuGame {...gameProps} /> : null}
              {activeGame.id === "stack" ? <StackGame {...gameProps} /> : null}
              {activeGame.id === "bubble" ? <BubbleGame {...gameProps} /> : null}
              {activeGame.id === "doodle" ? <DoodleGame {...gameProps} /> : null}
              {activeGame.id === "uno" ? <UnoGame {...gameProps} /> : null}
              {activeGame.id === "undercover" ? <UndercoverGame {...gameProps} /> : null}
              {activeGame.id === "klondike" ? <KlondikeGame {...gameProps} /> : null}
              {activeGame.id === "blackjack" ? <BlackjackGame {...gameProps} /> : null}
              {activeGame.id === "checkers" ? <CheckersGame {...gameProps} /> : null}
              {activeGame.id === "dots" ? <DotsGame {...gameProps} /> : null}
              {activeGame.id === "sudoku" ? <SudokuGame {...gameProps} /> : null}
              {activeGame.id === "nonogram" ? <NonogramGame {...gameProps} /> : null}
              {activeGame.id === "sokoban" ? <SokobanGame {...gameProps} /> : null}
              {activeGame.id === "breakout" ? <BreakoutGame {...gameProps} /> : null}
              {activeGame.id === "flappy" ? <FlappyGame {...gameProps} /> : null}
              {activeGame.id === "whack" ? <WhackGame {...gameProps} /> : null}
              {activeGame.id === "wordguess" ? <WordGuessGame {...gameProps} /> : null}
              {activeGame.id === "idiomguess" ? <IdiomGuessGame {...gameProps} /> : null}
              {activeGame.id === "typingspeed" ? <TypingSpeedGame {...gameProps} /> : null}
              {activeGame.id === "hextris" ? <HextrisGame {...gameProps} /> : null}
              {activeGame.id === "trexrun" ? <TrexRunGame {...gameProps} /> : null}
              {activeGame.id === "blockpuzzle" ? <BlockPuzzleGame {...gameProps} /> : null}
              {activeGame.id === "watersort" ? <WaterSortGame {...gameProps} /> : null}
              {activeGame.id === "mahjong" ? <MahjongGame {...gameProps} /> : null}
              {activeGame.id === "lightsout" ? <LightsOutGame {...gameProps} /> : null}
              {activeGame.id === "trivia" ? <TriviaGame {...gameProps} /> : null}
              {activeGame.id === "wordsearch" ? <WordSearchGame {...gameProps} /> : null}
              {activeGame.id === "unblock" ? <UnblockGame {...gameProps} /> : null}
              {activeGame.id === "match3" ? <Match3Game {...gameProps} /> : null}
              {activeGame.id === "bingo" ? <BingoGame {...gameProps} /> : null}
              {activeGame.id === "jokerpoker" ? <JokerPokerGame {...gameProps} /> : null}
              {activeGame.id === "survivor" ? <SurvivorGame {...gameProps} /> : null}
              {activeGame.id === "metro" ? <MetroGame {...gameProps} /> : null}
              {activeGame.id === "tileville" ? <TilevilleGame {...gameProps} /> : null}
              {activeGame.id === "luckyslots" ? <LuckySlotsGame {...gameProps} /> : null}
              {activeGame.id === "towerdefense" ? <TowerDefenseGame {...gameProps} /> : null}
              {activeGame.id === "minigolf" ? <MiniGolfGame {...gameProps} /> : null}
              {activeGame.id === "fruitninja" ? <FruitNinjaGame {...gameProps} /> : null}
              {activeGame.id === "crossy" ? <CrossyGame {...gameProps} /> : null}
              {activeGame.id === "slingshot" ? <SlingshotGame {...gameProps} /> : null}
              {activeGame.id === "cutrope" ? <CutRopeGame {...gameProps} /> : null}
              {activeGame.id === "hanoi" ? <HanoiGame {...gameProps} /> : null}
              {activeGame.id === "battleship" ? <BattleshipGame {...gameProps} /> : null}
              {activeGame.id === "kakuro" ? <KakuroGame {...gameProps} /> : null}
              {activeGame.id === "mastermind" ? <MastermindGame {...gameProps} /> : null}
              {activeGame.id === "basketball" ? <BasketballGame {...gameProps} /> : null}
              {activeGame.id === "darts" ? <DartsGame {...gameProps} /> : null}
              {activeGame.id === "maze" ? <MazeGame {...gameProps} /> : null}
              {activeGame.id === "mancala" ? <MancalaGame {...gameProps} /> : null}

              {activeGame.id === "2048" ? <Game2048 {...gameProps} /> : null}
              {activeGame.id === "memory" ? <MemoryGame {...gameProps} /> : null}
              {activeGame.id === "slide" ? <SlidePuzzle {...gameProps} /> : null}
              {activeGame.id === "empirestrikes" ? (
                <EmpireStrikesGame {...gameProps} />
              ) : null}
              </div>
            </div>
            <aside className="mini-game-aside">
              <section className="mini-stat-card">
                <header>
                  <span className="mini-stat-icon">
                    <MiniGameGlyph game={activeGame} size="sm" />
                  </span>
                  <div>
                    <b>我的战绩</b>
                    <small>{statHeadline(activeGame, statFor(overview, activeGame.id))}</small>
                  </div>
                  {social ? (
                    <MiniLevelBadge
                      level={social.me.level.level}
                      title={`${social.me.level.title} · ${social.me.level.xp} 经验`}
                    />
                  ) : null}
                </header>
                {social ? (
                  <div className="mini-stat-level">
                    <span className="mini-stat-level-title">
                      {social.me.level.title}
                      <em>
                        {social.me.level.nextXp === null
                          ? "已满级"
                          : `距下一级还差 ${social.me.level.nextXp - social.me.level.xp} 经验`}
                      </em>
                    </span>
                    <span className="mini-level-progress" aria-hidden="true">
                      <i style={{ width: `${social.me.level.progress * 100}%` }} />
                    </span>
                  </div>
                ) : null}
                <div className="mini-stat-bests">
                  {activeGame.variants.map((variant) => (
                    <div
                      key={variant.id}
                      className={`mini-stat-row${
                        variant.id === activeVariant ? " active" : ""
                      }`}
                    >
                      <span>{variant.label}</span>
                      <b>{bestLabel(activeGame, statFor(overview, activeGame.id), variant.id)}</b>
                    </div>
                  ))}
                </div>
                <footer>
                  <span>
                    共 {statFor(overview, activeGame.id)?.plays ?? 0} 局
                  </span>
                  <span>
                    胜 {statFor(overview, activeGame.id)?.wins ?? 0} · 负{" "}
                    {statFor(overview, activeGame.id)?.losses ?? 0}
                  </span>
                </footer>
              </section>

              <section className="mini-heat-card" data-testid="mini-game-heat">
                <header>
                  <span className="mini-heat-icon" aria-hidden="true">
                    <Icon name="fire" size={15} />
                  </span>
                  <div>
                    <b>全站热度</b>
                    <small>最近 7 天 · 全站玩家数据</small>
                  </div>
                </header>
                <div className="mini-heat-grid">
                  <span>
                    <b>{activeTrend?.plays ?? 0}</b>
                    <small>完成局数</small>
                  </span>
                  <span>
                    <b>{activeTrend?.players ?? 0}</b>
                    <small>玩过的人</small>
                  </span>
                  <span>
                    <b>{averageLabel(activeTrend?.averageDurationMs ?? null)}</b>
                    <small>平均每局</small>
                  </span>
                </div>
              </section>

              {activeTrial ? (
                <section className="mini-trial-card" data-testid="mini-game-trial">
                  <header>
                    <span className="mini-trial-flag">NEW</span>
                    <div>
                      <b>新游试玩任务</b>
                      <small>
                        {activeFreeTrial && isPremiumGame(activeGame.id)
                          ? `限免 ${formatTrialRemaining(Math.max(0, activeTrial.freeTrialEndsAt - serverNow))}`
                          : `上架 ${formatLaunchDate(activeTrial.launchedAt)} · 14 天内可做`}
                      </small>
                    </div>
                    <span className="mini-trial-total">
                      已领 {activeTrial.claimedReward}/
                      {MINI_GAME_TRIAL_TOTAL_REWARD}
                    </span>
                  </header>
                  {activeFreeTrial && isPremiumGame(activeGame.id) ? (
                    <p className="mini-trial-countdown">
                      <Icon name="spark" size={12} />
                      上架前 3 天免费玩，结束后恢复原价；完成任务最多再领{" "}
                      {MINI_GAME_TRIAL_TOTAL_REWARD} {coinName}。
                    </p>
                  ) : (
                    <p className="mini-trial-countdown">
                      <Icon name="spark" size={12} />
                      上架 14 天内都能做试玩任务，每档完成一次即可领币。
                    </p>
                  )}
                  <div className="mini-trial-tasks">
                    {activeTrial.tasks.map((task) => (
                      <TrialTaskButton
                        key={task.id}
                        task={task}
                        busy={claimingTask === `${activeGame.id}:${task.id}`}
                        onClaim={() => void claimTrialReward(activeGame, task)}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              <MiniLeaderboard
                game={activeGame}
                variant={activeVariant}
                meId={me.id}
                refreshKey={leaderboardVersion}
              />

              <MiniGameReviewsPanel
                game={activeGame}
                summary={overview?.ratings[activeGame.id] ?? null}
                refreshKey={leaderboardVersion + reviewVersion}
                meId={me.id}
                onWriteReview={(mine) =>
                  setManualReview({ game: activeGame, mine })
                }
              />

              <section className="mini-about-card">
                <h3>关于{activeGame.name}</h3>
                <p>{activeGame.description}</p>
                <button className="ghost-btn small" onClick={() => setHelpOpen(true)}>
                  <Icon name="help" size={14} />
                  查看玩法
                </button>
              </section>
            </aside>
          </div>
        ) : (
          <div className="miniapps-hub" data-testid="miniapps-hub">
            {loading && !overview ? (
              <HubSkeleton />
            ) : error && !overview ? (
              <div className="miniapps-error">
                <span className="miniapps-error-icon">
                  <Icon name="gamepad" size={28} />
                </span>
                <h2>小程序暂时没有加载出来</h2>
                <p>{error}</p>
                <button className="primary-btn" onClick={() => void loadOverview()}>
                  重试
                </button>
              </div>
            ) : (
              <>
                <section className="mini-hero">
                  <div className="mini-hero-copy">
                    <span className="eyebrow light">PLAY WITH PAOPAO</span>
                    <h2>
                      不用下载，
                      <br />
                      点开就玩。
                    </h2>
                    <p>
                      斗地主、UNO、你画我猜、谁是卧底、狼人杀、堆叠塔、泡泡龙、跳跳兔、
                      俄罗斯方块、泡泡乒乓，还有五子棋、国际象棋、斗兽棋和更多经典小游戏。
                      支持快速匹配、房间码、房主再来一局，手机电脑都能玩。
                    </p>
                    <div className="mini-hero-actions">
                      <button
                        className="mini-hero-primary"
                        onClick={() => openGame("gomoku")}
                      >
                        <Icon name="gamepad" size={17} />
                        和朋友下一局
                      </button>
                      <button
                        className="mini-hero-ghost"
                        onClick={() => openGame("minesweeper")}
                      >
                        <Icon name="bomb" size={16} />
                        来局扫雷
                      </button>
                      <button
                        type="button"
                        className="mini-hero-coin"
                        data-testid="miniapps-coin-balance"
                        onClick={onOpenCoinCenter}
                        aria-label={`金币中心：当前 ${coinBalanceLabel} ${coinName}`}
                      >
                        <span aria-hidden="true">🫧</span>
                        <b>{coinBalanceLabel}</b>
                        <small>{coinName}</small>
                      </button>
                    </div>
                    <div className="mini-hero-stats">
                      <span className="mini-hero-level">
                        <MiniLevelBadge
                          level={social?.me.level.level ?? 1}
                          title={social?.me.level.title ?? "泡泡新手"}
                        />
                        <small>{social?.me.level.title ?? "泡泡新手"}</small>
                      </span>
                      <span>
                        <b>{totalPlayers}</b>
                        <small>位泡泡玩家</small>
                      </span>
                      <span>
                        <b>{totalMatches}</b>
                        <small>局游戏</small>
                      </span>
                      <span>
                        <b>{live}</b>
                        <small>局联机中</small>
                      </span>
                      {queued > 0 ? (
                        <span className="live">
                          <i />
                          <b>{queued}</b>
                          <small>人正在匹配</small>
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <HeroArt />
                </section>

                {/*
                  本周最火：服务端按最近 7 天聚合局数 / 人数 / 平均时长。
                  三个 tab 只是换排序，数据同源，避免同一屏出现三个不同口径的榜。
                */}
                <section
                  className="mini-trending"
                  data-testid="miniapps-trending"
                  aria-label="本周最火"
                >
                  <header className="mini-section-head">
                    <div>
                      <h3>本周最火</h3>
                      <span>最近 7 天 · 谁在玩、玩了多少局、平均每局多久</span>
                    </div>
                    <div
                      className="mini-trend-tabs"
                      role="tablist"
                      aria-label="热度排序"
                    >
                      {TREND_SORTS.map((item) => (
                        <button
                          key={item.id}
                          role="tab"
                          aria-selected={trendSort === item.id}
                          className={`mini-trend-tab${
                            trendSort === item.id ? " active" : ""
                          }`}
                          onClick={() => setTrendSort(item.id)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </header>
                  {trendingGames.length > 0 ? (
                    <div className="mini-trend-row">
                      {trendingGames.map(({ game, stat }, index) => (
                        <button
                          key={game.id}
                          type="button"
                          className="mini-trend-card"
                          data-testid={`mini-trend-${game.id}`}
                          onClick={() => openGame(game.id)}
                          aria-label={`查看${game.name}本周热度，${stat.plays} 局`}
                        >
                          <span
                            className={`mini-trend-rank${
                              index < 3 ? " medal" : ""
                            }`}
                          >
                            {index < 3 ? ["🥇", "🥈", "🥉"][index] : index + 1}
                          </span>
                          <MiniGameCover game={game} size="mini" />
                          <span className="mini-trend-main">
                            <b>{game.name}</b>
                            <small>
                              {stat.plays} 局 · {stat.players} 人玩过
                            </small>
                            <em>
                              <Icon name="clock" size={11} />
                              平均 {averageLabel(stat.averageDurationMs)}
                            </em>
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="mini-trend-empty">
                      <span aria-hidden="true">🫧</span>
                      <b>本周还没有对局</b>
                      <p>开一局小游戏，这里就会实时热起来。</p>
                      <button
                        className="ghost-btn small"
                        onClick={() => openGame("2048")}
                      >
                        去开一局
                      </button>
                    </div>
                  )}
                </section>

                {/*
                  游戏成就：服务端统计达成后自动发币并写系统消息；
                  8 项固定成就，已解锁的高亮，未解锁的置灰展示描述。
                */}
                {(overview?.achievements?.length ?? 0) > 0 ? (
                  <section
                    className="mini-achv"
                    data-testid="miniapps-achievements"
                    aria-label="游戏成就"
                  >
                    <header className="mini-section-head">
                      <div>
                        <h3>游戏成就</h3>
                        <span>
                          达成自动领{coinName} · 已解锁{" "}
                          {overview!.achievements.filter((item) => item.unlocked).length}
                          /{overview!.achievements.length}
                        </span>
                      </div>
                    </header>
                    <div className="mini-achv-grid">
                      {overview!.achievements.map((item) => (
                        <article
                          key={item.id}
                          className={`mini-achv-card${item.unlocked ? " unlocked" : ""}`}
                          data-testid={`mini-achv-${item.id}`}
                        >
                          <span className="mini-achv-icon" aria-hidden="true">
                            {item.icon}
                          </span>
                          <b className="mini-achv-name">{item.label}</b>
                          {item.unlocked && item.unlockedAt ? (
                            <small className="mini-achv-time">
                              {formatStamp(item.unlockedAt)} 解锁
                            </small>
                          ) : (
                            <small className="mini-achv-desc">{item.description}</small>
                          )}
                          <span className="mini-achv-reward">
                            +{item.reward} {coinName}
                          </span>
                        </article>
                      ))}
                    </div>
                  </section>
                ) : null}

                {/*
                  大家在推荐：全站玩家的真实评价（不按好友过滤），
                  按贝叶斯加权平均分排序；评价提交后推荐流自动刷新。
                */}
                <MiniGameRecommendStrip
                  refreshKey={reviewVersion}
                  onOpenGame={openGame}
                />

                {/*
                  新游上架榜：上架 14 天内进入榜单，前 3 天付费游戏限免。
                  每款新游 3 档试玩任务（1/3/5 局），奖励走服务端领取接口。
                */}
                {trialGames.length > 0 ? (
                  <section
                    className="mini-newgames"
                    data-testid="miniapps-newgames"
                    aria-label="新游上架榜"
                  >
                    <header className="mini-section-head">
                      <div>
                        <h3>
                          新游上架榜
                          <span className="mini-newgames-flag">NEW</span>
                        </h3>
                        <span>
                          {hasFreeTrialGame
                            ? `上架前 3 天免费玩 · 完成试玩任务领${coinName}`
                            : `完成试玩任务领${coinName} · 上架 14 天内可做`}
                        </span>
                      </div>
                      <span>
                        按试玩人数排名 · 每款最多 +
                        {MINI_GAME_TRIAL_TOTAL_REWARD} {coinName}
                      </span>
                    </header>
                    <div className="mini-newgames-list">
                      {trialGames.map(({ game, trial }, index) => {
                        const displayRank = index + 1;
                        const launchNow = miniGameLaunchInfo(game, serverNow);
                        const playPrice = playPriceOf(game.id);
                        const freeTrialNow = Boolean(launchNow?.freeTrial);
                        const isNewNow = Boolean(launchNow?.isNew);
                        const trialRemaining = Math.max(
                          0,
                          (launchNow?.freeTrialEndsAt ??
                            trial.freeTrialEndsAt) - serverNow,
                        );
                        return (
                        <article
                          key={game.id}
                          className={`mini-newgame${
                            freeTrialNow ? " free" : ""
                          }`}
                          data-testid={`mini-newgame-${game.id}`}
                        >
                          <span
                            className={`mini-newgame-rank${
                              displayRank <= 3 ? " medal" : ""
                            }`}
                          >
                            {displayRank <= 3
                              ? ["🥇", "🥈", "🥉"][displayRank - 1]
                              : displayRank}
                          </span>
                          <button
                            type="button"
                            className="mini-newgame-cover"
                            onClick={() => openGame(game.id)}
                            aria-label={`试玩${game.name}`}
                          >
                            <MiniGameCover game={game} size="mini" />
                          </button>
                          <div className="mini-newgame-main">
                            <div className="mini-newgame-title">
                              <b>{game.name}</b>
                              {isPremiumGame(game.id) ? (
                                freeTrialNow ? (
                                  <em className="mini-newgame-free">
                                    限免 {formatTrialRemaining(trialRemaining)}
                                  </em>
                                ) : ownedGameIds.has(game.id) ? (
                                  <em className="mini-newgame-open">已买断</em>
                                ) : playPrice ? (
                                  <em className="mini-newgame-expired">
                                    {playPrice.price} {coinName}/局
                                  </em>
                                ) : (
                                  <em className="mini-newgame-expired">按局计费</em>
                                )
                              ) : isNewNow ? (
                                <em className="mini-newgame-open">
                                  新游免费玩
                                </em>
                              ) : (
                                <em className="mini-newgame-expired">
                                  试玩期已结束
                                </em>
                              )}
                              <small>
                                {formatLaunchDate(trial.launchedAt)} 上架 ·
                                14 天内可做任务
                              </small>
                            </div>
                            <div className="mini-newgame-stats">
                              <span>
                                <b>{trial.players}</b> 人试玩
                              </span>
                              <span>
                                <b>{trial.plays}</b> 局
                              </span>
                              <span>
                                <b>{averageLabel(trial.averageDurationMs)}</b>{" "}
                                平均每局
                              </span>
                            </div>
                            <div className="mini-newgame-tasks">
                              {trial.tasks.map((task) => (
                                <TrialTaskButton
                                  key={task.id}
                                  task={task}
                                  busy={
                                    claimingTask === `${game.id}:${task.id}`
                                  }
                                  onClaim={() =>
                                    void claimTrialReward(game, task)
                                  }
                                />
                              ))}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="mini-newgame-play"
                            onClick={() => openGame(game.id)}
                          >
                            {trial.claimableReward > 0
                              ? `可领 ${trial.claimableReward} ${coinName}`
                              : trial.myPlays > 0
                                ? "继续玩"
                                : "去试玩"}
                            <Icon name="chevronRight" size={13} />
                          </button>
                        </article>
                        );
                      })}
                    </div>
                    <p className="mini-newgames-foot">
                      <Icon name="spark" size={13} />
                      新游上架 14 天内都能做试玩任务；前 3 天付费游戏限免，
                      结束后恢复原价。奖励每款每档只领一次。
                    </p>
                  </section>
                ) : null}

                {/*
                  游戏商店：全部游戏按局计费，每局价随近 7 天热度浮动；
                  历史买断过 COIN_PREMIUM_GAMES 的用户永久免费，不伤社交。
                */}
                <section
                  className="mini-shop"
                  data-testid="miniapps-shop"
                  aria-label="游戏商店"
                >
                  <header className="mini-section-head">
                    <div>
                      <h3>游戏商店</h3>
                      <span>
                        全部游戏按{coinName}计费，玩一局付一局 · 历史买断用户永久免费
                      </span>
                    </div>
                    <button
                      type="button"
                      className="mini-shop-balance"
                      onClick={onOpenCoinCenter}
                      aria-label={`打开金币中心，当前 ${coinBalanceLabel} ${coinName}`}
                    >
                      <span aria-hidden="true">🫧</span>
                      <b>{coinBalanceLabel}</b>
                      <span>{coinName}</span>
                    </button>
                  </header>
                  <div className="mini-shop-grid">
                    {COIN_PREMIUM_GAMES.map((entry) => {
                      const game =
                        MINI_GAMES.find((item) => item.id === entry.gameId) ?? null;
                      if (!game) return null;
                      if (isPhone && game.platforms === "desktop") return null;
                      const owned = ownedGameIds.has(entry.gameId);
                      const launch = miniGameLaunchInfo(game, serverNow);
                      // 新游限免：不用付币也能玩，试玩结束后恢复按局计费。
                      const freeTrial = !owned && Boolean(launch?.freeTrial);
                      const playPrice = playPriceOf(entry.gameId);
                      return (
                        <article
                          key={entry.gameId}
                          className={`mini-shop-card${owned ? " owned" : ""}${
                            freeTrial ? " free-trial" : ""
                          }`}
                          data-game={entry.gameId}
                          data-free-trial={freeTrial ? "true" : undefined}
                        >
                          <button
                            type="button"
                            className="mini-shop-cover"
                            onClick={() => openGame(entry.gameId)}
                            aria-label={
                              owned
                                ? `开始玩${game.name}`
                                : freeTrial
                                  ? `免费试玩${game.name}，限免 ${formatTrialRemaining(
                                      launch?.freeTrialRemainingMs ?? 0,
                                    )}`
                                  : playPrice
                                    ? `开始玩${game.name}，每局 ${playPrice.price} ${coinName}`
                                    : `开始玩${game.name}`
                            }
                          >
                            <MiniGameCover game={game} size="mini" />
                            {owned ? (
                              <span
                                className="mini-shop-owned"
                                data-testid={`game-owned-${game.id}`}
                              >
                                已买断
                              </span>
                            ) : freeTrial ? (
                              <span className="mini-shop-free">
                                限免中 · 还剩{" "}
                                {formatTrialRemaining(
                                  launch?.freeTrialRemainingMs ?? 0,
                                )}
                              </span>
                            ) : playPrice ? (
                              <span className="mini-price-tag">
                                {playPrice.price} {coinName}/局
                              </span>
                            ) : null}
                          </button>
                          <div className="mini-shop-body">
                            <b>{game.name}</b>
                            <small>{game.tagline}</small>
                          </div>
                          <div className="mini-shop-action">
                            <span className="mini-shop-price">
                              {owned
                                ? "已买断 · 永久免费"
                                : freeTrial
                                  ? "限免中 · 免费玩"
                                  : playPrice
                                    ? `${playPrice.price} ${coinName}/局`
                                    : "—"}
                            </span>
                            {owned ? (
                              <button
                                type="button"
                                className="mini-shop-buy"
                                onClick={() => openGame(entry.gameId)}
                              >
                                开始
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="mini-shop-buy"
                                data-testid={
                                  freeTrial ? `game-trial-${game.id}` : undefined
                                }
                                onClick={() => openGame(entry.gameId)}
                              >
                                {freeTrial ? "免费玩" : "开始"}
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>

                <div className="mini-toolbar">
                  <div className="mini-search">
                    <Icon name="search" size={16} />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="搜索小程序，或描述想玩什么"
                      aria-label="搜索小程序"
                      data-testid="mini-search-input"
                    />
                    {query ? (
                      <button
                        className="mini-search-clear"
                        onClick={() => setQuery("")}
                        aria-label="清空搜索"
                      >
                        <Icon name="close" size={14} />
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="mini-describe-open"
                    data-testid="mini-describe-open"
                    onClick={() => setDescribeOpen(true)}
                    aria-label="描述找游戏"
                    title="不用记游戏名，说一句你想玩什么样的"
                  >
                    <Icon name="spark" size={15} />
                    <span>描述找游戏</span>
                  </button>
                  <div className="mini-categories" role="tablist" aria-label="小程序分类">
                    {MINI_GAME_CATEGORIES.map((item) => (
                      <button
                        key={item.id}
                        role="tab"
                        aria-selected={category === item.id}
                        className={`mini-category${category === item.id ? " active" : ""}`}
                        onClick={() => setCategory(item.id)}
                      >
                        {item.label}
                      </button>
                    ))}
                    {favorites.length > 0 ? (
                      <button
                        className={`mini-category favorite${favoritesOnly ? " active" : ""}`}
                        onClick={() => setFavoritesOnly((value) => !value)}
                        aria-pressed={favoritesOnly}
                      >
                        <Icon name="star" size={13} />
                        收藏
                      </button>
                    ) : null}
                  </div>
                </div>

                {recentGames.length > 0 ? (
                  <section className="mini-recent">
                    <header className="mini-section-head">
                      <h3>最近在玩</h3>
                      <span>接着上一局</span>
                    </header>
                    <div className="mini-recent-row">
                      {recentGames.map(({ game, at }) => (
                        <button
                          key={game.id}
                          className="mini-recent-card"
                          onClick={() => openGame(game.id)}
                        >
                          <MiniGameCover game={game} size="mini" />
                          <span className="mini-recent-main">
                            <b>{game.name}</b>
                            <small>{formatRelative(at)}</small>
                          </span>
                          <Icon name="play" size={14} />
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                <section className="mini-social">
                  <header className="mini-section-head">
                    <div>
                      <h3>好友等级</h3>
                      <span>
                        和好友一起下棋会累积搭档经验，等级越高越默契
                      </span>
                    </div>
                    <span>
                      {social
                        ? `${social.totals.friends} 位好友 · ${social.totals.onlineFriends} 人在线`
                        : socialLoading
                          ? "正在读取好友…"
                          : "好友数据暂时不可用"}
                    </span>
                  </header>
                  <div className="mini-social-grid">
                    <div className="mini-social-me">
                      <div className="mini-social-me-head">
                        <Avatar user={me} size={48} online />
                        <div>
                          <b>{me.name}</b>
                          <small>
                            <MiniLevelBadge
                              level={social?.me.level.level ?? 1}
                              title={social?.me.level.title}
                            />
                            {social?.me.level.title ?? "泡泡新手"}
                          </small>
                        </div>
                        <span className="mini-social-xp">
                          {social?.me.level.xp ?? 0} XP
                        </span>
                      </div>
                      <span className="mini-level-progress" aria-hidden="true">
                        <i
                          style={{
                            width: `${(social?.me.level.progress ?? 0) * 100}%`,
                          }}
                        />
                      </span>
                      <div className="mini-social-me-stats">
                        <span>
                          <b>{social?.me.onlineWins ?? 0}</b>
                          <small>联机胜场</small>
                        </span>
                        <span>
                          <b>{social?.me.plays ?? 0}</b>
                          <small>累计对局</small>
                        </span>
                        <span>
                          <b>{social?.me.distinctGames ?? 0}</b>
                          <small>玩过游戏</small>
                        </span>
                      </div>
                    </div>
                    <div className="mini-social-friends">
                      {social && social.friends.length > 0 ? (
                        social.friends.slice(0, 6).map((friend) => (
                          <div key={friend.user.id} className="mini-social-friend">
                            <Avatar
                              user={friend.user}
                              size={36}
                              online={friend.online}
                              showMood={false}
                            />
                            <span className="mini-social-friend-main">
                              <b>
                                {friend.user.name}
                                {friend.online ? (
                                  <i className="mini-online-dot" />
                                ) : null}
                              </b>
                              <small>
                                <MiniLevelBadge
                                  level={friend.level.level}
                                  title={`${friend.level.title} · ${friend.level.xp} 经验`}
                                />
                                <span className="mini-badge-label">搭档</span>
                                <MiniLevelBadge
                                  level={friend.partnerLevel.level}
                                  kind="partner"
                                  title={`搭档 ${friend.partnerLevel.title}`}
                                />
                                {friend.pair.matches > 0
                                  ? `一起 ${friend.pair.matches} 局`
                                  : "还没一起玩过"}
                              </small>
                            </span>
                            <button
                              className="ghost-btn small mini-social-invite"
                              onClick={() => openChallenge(friend)}
                              disabled={!friend.online}
                              title={
                                friend.online
                                  ? `邀请 ${friend.user.name} 来一局`
                                  : `${friend.user.name} 不在线`
                              }
                            >
                              {friend.online ? "邀战" : "离线"}
                            </button>
                          </div>
                        ))
                      ) : (
                        <div className="mini-social-empty">
                          <span>🫧</span>
                          <b>还没有好友等级</b>
                          <p>
                            先加好友、再一起玩一局联机游戏，就能看到搭档等级。
                          </p>
                        </div>
                      )}
                      {social && social.recentOpponents.length > 0 ? (
                        <div className="mini-recent-opponents">
                          <span>最近对手</span>
                          {social.recentOpponents.slice(0, 3).map((opponent) => (
                            <button
                              key={opponent.user.id}
                              className="mini-recent-opponent"
                              onClick={() => openChallenge(opponent)}
                              disabled={!opponent.online}
                              title={
                                opponent.online
                                  ? `和 ${opponent.user.name} 再战一局`
                                  : `${opponent.user.name} 不在线`
                              }
                            >
                              <Avatar
                                user={opponent.user}
                                size={22}
                                online={opponent.online}
                                showMood={false}
                              />
                              <b>{opponent.user.name}</b>
                              <MiniLevelBadge level={opponent.level.level} />
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </section>

                <section className="mini-catalog">
                  <header className="mini-section-head">
                    <div>
                      <h3>
                        {favoritesOnly
                          ? "我的收藏"
                          : category === "all"
                            ? "全部小程序"
                            : `${miniGameCategoryLabel(category)}游戏`}
                      </h3>
                      <span>
                        {shownGames.length} 个 ·{" "}
                        {usingDescribe
                          ? "按你的描述识别"
                          : MINI_GAME_CATEGORIES.find((item) => item.id === category)?.caption}
                      </span>
                    </div>
                  </header>

                  {usingDescribe ? (
                    <div className="mini-describe-banner" data-testid="mini-describe-banner">
                      <span>
                        <Icon name="spark" size={14} />
                        没搜到「{query.trim()}」，按你的描述给你挑了这几款
                      </span>
                      <button
                        type="button"
                        className="ghost-btn small"
                        onClick={() => setDescribeOpen(true)}
                      >
                        换种说法
                      </button>
                    </div>
                  ) : null}

                  {shownGames.length === 0 ? (
                    <div className="mini-empty">
                      <span>🫧</span>
                      <b>没有找到匹配的小程序</b>
                      <p>
                        {query.trim()
                          ? "换个关键词，或者用一句话描述你想玩的（几个人、想联机还是单机、下棋/消除/画画…）。"
                          : "换个关键词，或者把其他分类都逛逛。"}
                      </p>
                      {query.trim() ? (
                        <button
                          className="primary-btn small"
                          onClick={() => setDescribeOpen(true)}
                        >
                          描述找游戏
                        </button>
                      ) : null}
                      <button
                        className="ghost-btn small"
                        onClick={() => {
                          setQuery("");
                          setCategory("all");
                          setFavoritesOnly(false);
                        }}
                      >
                        查看全部
                      </button>
                    </div>
                  ) : (
                    <div className="mini-grid">
                      {shownGames.map((game) => {
                        const stat = statFor(overview, game.id);
                        const variant = variantByGame[game.id] ?? game.defaultVariant;
                        const favorite = favorites.includes(game.id);
                        const heat = overview?.popular[game.id] ?? 0;
                        const trend = overview?.trending.find(
                          (item) => item.gameId === game.id,
                        );
                        const launch = miniGameLaunchInfo(game, serverNow);
                        const isNewGame = Boolean(launch?.isNew);
                        const ownedCard = ownedGameIds.has(game.id);
                        const freeTrial = Boolean(launch?.freeTrial) && !ownedCard;
                        const cardPlayPrice = playPriceOf(game.id);
                        return (
                          <article
                            key={game.id}
                            className={`mini-card mini-card-${game.id}${
                              isNewGame ? " mini-card-new" : ""
                            }${
                              freeTrial ? " mini-card-free-trial" : ""
                            }`}
                            data-free-trial={freeTrial ? "true" : undefined}
                          >
                            <div className="mini-card-cover-wrap">
                              <button
                                className="mini-card-cover-btn"
                                onClick={() => openGame(game.id)}
                                aria-label={`打开${game.name}`}
                              >
                                <MiniGameCover game={game} />
                                {isNewGame ? (
                                  <span className="mini-card-badge mini-card-new-badge">
                                    NEW
                                  </span>
                                ) : game.badge ? (
                                  <span className="mini-card-badge">{game.badge}</span>
                                ) : null}
                                {game.platforms === "desktop" ? (
                                  <span className="mini-card-platform">仅电脑</span>
                                ) : null}
                                {game.online ? (
                                  <span className="mini-card-online">
                                    <i />
                                    可联机
                                  </span>
                                ) : null}
                                {freeTrial ? (
                                  <span className="mini-card-trial">
                                    限免 · 还剩{" "}
                                    {formatTrialRemaining(
                                      launch?.freeTrialRemainingMs ?? 0,
                                    )}
                                  </span>
                                ) : null}
                                {ownedCard ? (
                                  <span className="mini-price-tag owned">已买断</span>
                                ) : freeTrial ? null : cardPlayPrice ? (
                                  <span className="mini-price-tag">
                                    {cardPlayPrice.price} {coinName}/局
                                  </span>
                                ) : null}
                              </button>
                              <button
                                className={`mini-card-fav${favorite ? " on" : ""}`}
                                onClick={() => toggleFavorite(game.id)}
                                aria-label={favorite ? `取消收藏${game.name}` : `收藏${game.name}`}
                                aria-pressed={favorite}
                                title={favorite ? "取消收藏" : "收藏"}
                              >
                                <Icon name="star" size={15} />
                              </button>
                            </div>
                            <div className="mini-card-body">
                              <div className="mini-card-title">
                                <h3>{game.name}</h3>
                                <span>{game.en}</span>
                              </div>
                              <p>{game.tagline}</p>
                              <div className="mini-card-meta">
                                <span className={`mini-card-players${game.online ? " online" : ""}`}>
                                  {game.online ? (
                                    <>
                                      <Icon name="users" size={12} />
                                      联机 / 双人
                                    </>
                                  ) : (
                                    <>
                                      <Icon name="user" size={12} />
                                      单人
                                    </>
                                  )}
                                </span>
                                <span className="mini-card-best">
                                  {statHeadline(game, stat)}
                                </span>
                                {overview?.ratings[game.id] ? (
                                  <span
                                    className="mini-card-rating"
                                    title={`${overview.ratings[game.id].average.toFixed(1)} 分 · ${overview.ratings[game.id].count} 人评价`}
                                  >
                                    <b>★</b>
                                    {overview.ratings[game.id].average.toFixed(1)}
                                    <span>({overview.ratings[game.id].count})</span>
                                  </span>
                                ) : null}
                              </div>
                              <div className="mini-card-foot">
                                <span className="mini-card-heat">
                                  {trend && trend.plays > 0
                                    ? `本周 ${trend.plays} 局 · 平均 ${averageLabel(
                                        trend.averageDurationMs,
                                      )}`
                                    : heat > 0
                                      ? `本周 ${heat} 局`
                                      : isNewGame
                                        ? "新游上架"
                                        : "等你来开局"}
                                </span>
                                <button
                                  className="mini-card-play"
                                  onClick={() => openGame(game.id)}
                                >
                                  开始
                                  <Icon name="chevronRight" size={13} />
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="mini-podium">
                  <header className="mini-section-head">
                    <h3>泡泡擂台</h3>
                    <span>{podiumGame.leaderboard.title}</span>
                  </header>
                  <div className="mini-podium-card">
                    <div className="mini-podium-side">
                      <div className="mini-podium-games">
                        {MINI_GAMES.map((game) => (
                          <button
                            key={game.id}
                            className={`mini-podium-game${
                              game.id === podiumGame.id ? " active" : ""
                            }`}
                            onClick={() => setPodiumGameId(game.id)}
                          >
                            <MiniGameGlyph game={game} size="sm" />
                            {game.name}
                          </button>
                        ))}
                      </div>
                      <p>
                        {podiumGame.leaderboard.metric === "wins"
                          ? "联机胜场实时累计，赢一局就有机会上榜。"
                          : "全站玩家一起排名，刷新纪录就能超过朋友。"}
                      </p>
                      <button
                        className="ghost-btn small"
                        onClick={() => openGame(podiumGame.id)}
                      >
                        去挑战
                        <Icon name="chevronRight" size={13} />
                      </button>
                    </div>
                    <MiniLeaderboard
                      game={podiumGame}
                      variant={podiumVariant}
                      meId={me.id}
                      refreshKey={leaderboardVersion}
                      compact
                    />
                  </div>
                </section>

                <p className="miniapps-foot">
                  <Icon name="spark" size={13} />
                  小程序不需要安装，所有登录泡泡的用户都能直接玩；联机胜负会同步记入「我的战绩」、好友等级和好友榜。
                </p>
              </>
            )}
          </div>
        )}
      </div>

      <Modal
        open={helpOpen}
        title={`${activeGame?.name ?? "小程序"}玩法`}
        subtitle={activeGame?.tagline}
        onClose={() => setHelpOpen(false)}
        width="sm"
      >
        <div className="mini-rules">
          {(activeGame ? RULES[activeGame.id] : []).map((rule, index) => (
            <div key={index} className="mini-rule">
              <span>{index + 1}</span>
              <p>{rule}</p>
            </div>
          ))}
          {activeGame ? (
            <div className="mini-rules-note">
              <Icon name="trophy" size={14} />
              {activeGame.leaderboard.metric === "wins"
                ? "排行榜只统计联机对局胜负，人机和双人用来练手。"
                : `当前难度：${miniGameVariant(activeGame, activeVariant).label}；排行榜按${activeGame.leaderboard.metric === "time" ? "用时从短到长" : "分数从高到低"}排序。`}
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={challengeOpen}
        title={
          challengeFriend
            ? `向${challengeFriend.user.name}发起对战`
            : "发起对战"
        }
        subtitle="选择游戏后会直接创建房间，并向好友发出邀请"
        onClose={() => setChallengeOpen(false)}
        width="md"
      >
        <div className="mini-challenge-games">
          {MINI_GAMES.filter((game) => game.online && !game.party).map((game) => (
            <button
              key={game.id}
              className="mini-challenge-game"
              onClick={() => chooseChallenge(game.id as OnlineMiniGameId)}
            >
              <MiniGameCover game={game} size="mini" />
              <span>
                <b>{game.name}</b>
                <small>{game.tagline}</small>
              </span>
              <Icon name="chevronRight" size={15} />
            </button>
          ))}
        </div>
      </Modal>

      <Modal
        open={unlockGame !== null}
        title="余额不够啦"
        subtitle="小游戏按局计费，玩一局才扣一次"
        onClose={() => setUnlockGame(null)}
        width="sm"
        footer={
          <div className="mini-unlock-actions">
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setUnlockGame(null)}
            >
              再想想
            </button>
            <button
              type="button"
              className="primary-btn"
              data-testid="game-unlock-earn"
              onClick={() => setUnlockGame(null)}
            >
              去赚币
            </button>
          </div>
        }
      >
        {unlockGame ? (
          <div className="mini-unlock">
            <div className="mini-unlock-hero">
              <MiniGameCover game={unlockGame} size="mini" />
              <span className="mini-unlock-copy">
                <b>{unlockGame.name}</b>
                <small>{unlockGame.tagline}</small>
              </span>
            </div>
            <div className="mini-unlock-rows">
              <div className="mini-unlock-row">
                <span>每局价格</span>
                <b>
                  {unlockPlayPrice?.price ?? "—"} {coinName}
                </b>
              </div>
              <div className="mini-unlock-row total">
                <span>当前余额</span>
                <b>
                  {coinBalanceLabel} {coinName}
                </b>
              </div>
            </div>
            <p className="mini-unlock-warn" data-testid="game-unlock-shortfall">
              玩一局《{unlockGame.name}》需要 {unlockPlayPrice?.price ?? 0} {coinName}，
              现在只有 {coinBalanceLabel} {coinName}。去金币中心签到、聊天就能赚回来；
              余额不足不会扣任何币。
            </p>
            <p className="mini-unlock-note">
              小游戏按局计费，完成一局才扣一次；历史买断过的游戏永久免费，
              新游上架前 3 天限免。这是站内虚拟奖励，不能提现。
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={leaveConfirmOpen}
        title="要离开这局联机吗？"
        subtitle="离开会立即判负，对手直接获胜"
        onClose={() => setLeaveConfirmOpen(false)}
        width="sm"
        footer={
          <div className="mini-confirm-actions">
            <button
              className="ghost-btn"
              onClick={() => setLeaveConfirmOpen(false)}
            >
              继续下棋
            </button>
            <button className="primary-btn" onClick={closeGame}>
              离开并判负
            </button>
          </div>
        }
      >
        <p className="mini-confirm-text">
          对局还没有结束。返回大厅会结束当前棋局，并把这个结果记录到双方战绩里。
        </p>
      </Modal>

      {/*
        写 / 改评价弹窗：两个入口共用同一个组件——
        - reviewPrompt：玩完一局后服务端判定邀请（连玩 3 局 / 累计 5 局 + 抑制规则）；
        - manualReview：侧栏「写评价 / 改评价」手动打开。
      */}
      {reviewPrompt !== null || manualReview !== null ? (
        <MiniGameReviewComposer
          key={reviewPrompt?.gameId ?? manualReview?.game.id ?? "manual"}
          open
          game={reviewPrompt
            ? MINI_GAMES.find((item) => item.id === reviewPrompt.gameId) ??
              manualReview?.game ??
              MINI_GAMES[0]
            : manualReview?.game ?? MINI_GAMES[0]}
          prompt={
            reviewPrompt ??
            (manualReview
              ? {
                  gameId: manualReview.game.id,
                  reason: "plays" as const,
                  plays: 0,
                  streak: 0,
                  myReview: manualReview.mine,
                }
              : null)
          }
          headline={
            reviewPrompt
              ? undefined
              : manualReview?.mine
                ? "改改你之前写的推荐，帮大家挑到好游戏"
                : "说说你的真实感受，帮助其他玩家挑游戏"
          }
          onClose={() => {
            setReviewPrompt(null);
            setManualReview(null);
          }}
          onSubmitted={(summary) => {
            setReviewPrompt(null);
            setManualReview(null);
            setReviewVersion((version) => version + 1);
            // 聚合（平均分 / 卡片角标）来自 overview，后台刷新一次。
            void loadOverview(true);
            setOverview((previous) =>
              previous?.ratings[summary.gameId]
                ? {
                    ...previous,
                    ratings: {
                      ...previous.ratings,
                      [summary.gameId]: summary,
                    },
                  }
                : previous,
            );
          }}
          onNotice={onNotice}
        />
      ) : null}

      <DescribeGameSearch
        open={describeOpen}
        onClose={() => setDescribeOpen(false)}
        allowedIds={availableGames.map((game) => game.id)}
        onOpenGame={(gameId) => {
          setDescribeOpen(false);
          openGame(gameId);
        }}
      />
    </main>
  );
}
