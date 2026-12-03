import type { ReactElement } from "react";
import type { MiniGameId } from "../../../../../shared/miniapps.ts";
import type { SceneProps } from "./board.tsx";
import { COVER_LOOKS } from "./look.ts";
import { CoverBackdrop } from "./backdrop.tsx";
import {
  BattleshipScene,
  BingoScene,
  BlackjackScene,
  CheckersScene,
  ChessScene,
  ConnectFourScene,
  CutRopeScene,
  DotsScene,
  DoudizhuScene,
  DrawGuessScene,
  EmpireStrikesScene,
  GomokuScene,
  HanoiScene,
  JokerPokerScene,
  JungleScene,
  KlondikeScene,
  LuckySlotsScene,
  MahjongScene,
  MancalaScene,
  MetroScene,
  MinesweeperScene,
  ReversiScene,
  TicTacToeScene,
  TilevilleScene,
  TowerDefenseScene,
  TriviaScene,
  UndercoverScene,
  UnoScene,
  WerewolfScene,
} from "./board.tsx";
import {
  BasketballScene,
  BreakoutScene,
  BubbleScene,
  CrossyScene,
  DartsScene,
  DoodleScene,
  FlappyScene,
  FruitNinjaScene,
  HextrisScene,
  MiniGolfScene,
  PongScene,
  SlingshotScene,
  SnakeScene,
  StackScene,
  SurvivorScene,
  TetrisScene,
  TrexRunScene,
  WhackScene,
} from "./action.tsx";
import {
  BlockPuzzleScene,
  Game2048Scene,
  IdiomGuessScene,
  KakuroScene,
  LightsOutScene,
  MastermindScene,
  Match3Scene,
  MazeScene,
  MemoryScene,
  NonogramScene,
  SlideScene,
  SokobanScene,
  SudokuScene,
  TypingSpeedScene,
  UnblockScene,
  WaterSortScene,
  WordGuessScene,
  WordSearchScene,
} from "./puzzle.tsx";
import "./covers.css";

/**
 * 封面插画分发：一款游戏一个场景，不再让不同游戏共用一张通用底图。
 * 用 Record<MiniGameId, …> 约束，将来新增游戏忘了配图会直接编译失败。
 */
const SCENES: Record<MiniGameId, (props: SceneProps) => ReactElement> = {
  minesweeper: MinesweeperScene,
  gomoku: GomokuScene,
  chess: ChessScene,
  tictactoe: TicTacToeScene,
  connect4: ConnectFourScene,
  reversi: ReversiScene,
  jungle: JungleScene,
  pong: PongScene,
  drawguess: DrawGuessScene,
  werewolf: WerewolfScene,
  doudizhu: DoudizhuScene,
  uno: UnoScene,
  undercover: UndercoverScene,
  klondike: KlondikeScene,
  blackjack: BlackjackScene,
  checkers: CheckersScene,
  dots: DotsScene,
  sudoku: SudokuScene,
  nonogram: NonogramScene,
  sokoban: SokobanScene,
  breakout: BreakoutScene,
  flappy: FlappyScene,
  whack: WhackScene,
  wordguess: WordGuessScene,
  blockpuzzle: BlockPuzzleScene,
  watersort: WaterSortScene,
  mahjong: MahjongScene,
  lightsout: LightsOutScene,
  trivia: TriviaScene,
  bingo: BingoScene,
  jokerpoker: JokerPokerScene,
  survivor: SurvivorScene,
  metro: MetroScene,
  tileville: TilevilleScene,
  luckyslots: LuckySlotsScene,
  towerdefense: TowerDefenseScene,
  minigolf: MiniGolfScene,
  fruitninja: FruitNinjaScene,
  crossy: CrossyScene,
  slingshot: SlingshotScene,
  cutrope: CutRopeScene,
  hanoi: HanoiScene,
  battleship: BattleshipScene,
  kakuro: KakuroScene,
  mastermind: MastermindScene,
  basketball: BasketballScene,
  darts: DartsScene,
  maze: MazeScene,
  mancala: MancalaScene,
  wordsearch: WordSearchScene,
  unblock: UnblockScene,
  match3: Match3Scene,
  stack: StackScene,
  bubble: BubbleScene,
  doodle: DoodleScene,
  snake: SnakeScene,
  tetris: TetrisScene,
  "2048": Game2048Scene,
  memory: MemoryScene,
  slide: SlideScene,
  empirestrikes: EmpireStrikesScene,
  idiomguess: IdiomGuessScene,
  typingspeed: TypingSpeedScene,
  hextris: HextrisScene,
  trexrun: TrexRunScene,
};

export function GameCoverScene({ id }: { id: MiniGameId }) {
  const Scene = SCENES[id];
  const look = COVER_LOOKS[id];
  return (
    <svg
      className="mini-cover-scene"
      viewBox="0 0 160 100"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <CoverBackdrop id={id} pattern={look.pattern} a={look.a} b={look.b} />
      <g
        className="mini-cover-art"
        transform={`translate(80 50) scale(${(look.zoom * 0.92).toFixed(3)}) translate(-80 -50)`}
      >
        <Scene a={look.a} b={look.b} />
      </g>
    </svg>
  );
}
