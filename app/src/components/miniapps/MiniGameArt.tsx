import type { CSSProperties } from "react";
import type { MiniGameDefinition } from "../../types.ts";
import { BlackjackArt, JokerPokerArt, KlondikeArt } from "./CardGameArts.tsx";

/**
 * 小程序封面：不用图片资源，纯 DOM/CSS 画出每种游戏最有辨识度的一角。
 * 这样深色模式、任意卡片尺寸都能保持清晰，也不会多出几 MB 的图片。
 */
export function MiniGameCover({
  game,
  size = "card",
}: {
  game: MiniGameDefinition;
  size?: "card" | "hero" | "mini";
}) {
  const style = {
    "--cover-a": game.accent,
    "--cover-b": game.accent2,
    "--cover-deep": game.deep,
  } as CSSProperties;
  return (
    <div
      className={`mini-cover mini-cover-${game.cover} mini-cover-${size}`}
      style={style}
      aria-hidden="true"
    >
      <span className="mini-cover-glow" />
      {game.cover === "mine" ? <MineArt /> : null}
      {game.cover === "gomoku" ? <GomokuArt /> : null}
      {game.cover === "chess" ? <ChessArt /> : null}
      {game.cover === "tictactoe" ? <TicTacToeArt /> : null}
      {game.cover === "connect4" ? <ConnectFourArt /> : null}
      {game.cover === "reversi" ? <ReversiArt /> : null}
      {game.cover === "snake" ? <SnakeArt /> : null}
      {game.cover === "tetris" ? <TetrisArt /> : null}
      {game.cover === "jungle" ? <JungleArt /> : null}
      {game.cover === "pong" ? <PongArt /> : null}
      {game.cover === "drawguess" ? <DrawGuessArt /> : null}
      {game.cover === "werewolf" ? <WerewolfArt /> : null}
      {game.cover === "doudizhu" ? <DouDizhuArt /> : null}
      {game.cover === "stack" ? <StackArt /> : null}
      {game.cover === "bubble" ? <BubbleArt /> : null}
      {game.cover === "doodle" ? <DoodleArt /> : null}
      {game.cover === "uno" ? <UnoArt /> : null}
      {game.cover === "undercover" ? <UndercoverArt /> : null}
      {game.cover === "klondike" ? <KlondikeArt /> : null}
      {game.cover === "blackjack" ? <BlackjackArt /> : null}
      {game.cover === "checkers" || game.cover === "dots" ? <BoardArt /> : null}
      {game.cover === "sudoku" || game.cover === "nonogram" || game.cover === "sokoban" ? <GridArt /> : null}
      {game.cover === "breakout" || game.cover === "flappy" || game.cover === "whack" ? <ArcadeArt /> : null}
      {game.cover === "wordguess" || game.cover === "mahjong" ? <GridArt /> : null}
      {game.cover === "blockpuzzle" || game.cover === "lightsout" ? <BoardArt /> : null}
      {game.cover === "watersort" ? <TubesArt /> : null}
      {game.cover === "trivia" ? <QuestionArt /> : null}
      {game.cover === "wordsearch" || game.cover === "unblock" ? <GridArt /> : null}
      {game.cover === "match3" ? <BoardArt /> : null}
      {game.cover === "bingo" ? <BingoArt /> : null}
      {game.cover === "jokerpoker" ? <JokerPokerArt /> : null}
      {game.cover === "survivor" ? <ArcadeArt /> : null}
      {game.cover === "metro" || game.cover === "tileville" ? <BoardArt /> : null}
      {game.cover === "luckyslots" ? <SlotArt /> : null}
      {game.cover === "towerdefense" || game.cover === "hanoi" ? <BoardArt /> : null}
      {game.cover === "minigolf" || game.cover === "fruitninja" || game.cover === "crossy" || game.cover === "slingshot" ? <ArcadeArt /> : null}
      {game.cover === "cutrope" ? <GridArt /> : null}
      {game.cover === "battleship" || game.cover === "kakuro" || game.cover === "maze" ? <GridArt /> : null}
      {game.cover === "empirestrikes" ? <EmpireStrikesCoverArt /> : null}
      {game.cover === "mastermind" || game.cover === "mancala" ? <BoardArt /> : null}
      {game.cover === "basketball" || game.cover === "darts" ? <ArcadeArt /> : null}
      {game.cover === "tiles" ? <TilesArt /> : null}
      {game.cover === "memory" ? <MemoryArt /> : null}
      {game.cover === "slide" ? <SlideArt /> : null}
    </div>
  );
}

/** 小程序里到处会用到的小图标：最近在玩、榜单、结果卡片。 */
export function MiniGameGlyph({
  game,
  size = "md",
}: {
  game: MiniGameDefinition;
  size?: "sm" | "md";
}) {
  const glyph =
    game.id === "minesweeper"
      ? "✹"
      : game.id === "gomoku"
        ? "●"
        : game.id === "chess"
          ? "♞"
          : game.id === "tictactoe"
            ? "XO"
            : game.id === "connect4"
              ? "◍"
              : game.id === "reversi"
                ? "◐"
                : game.id === "snake"
                  ? "🐍"
                  : game.id === "tetris"
                    ? "▦"
                    : game.id === "jungle"
                      ? "兽"
                      : game.id === "pong"
                        ? "●"
                        : game.id === "drawguess"
                          ? "✎"
                          : game.id === "werewolf"
                            ? "狼"
                            : game.id === "doudizhu"
                              ? "♠"
                              : game.id === "stack"
                                ? "叠"
                                : game.id === "bubble"
                                  ? "泡"
                                  : game.id === "doodle"
                                    ? "跳"
                                    : game.id === "uno"
                                      ? "UNO"
                                      : game.id === "undercover"
                                        ? "卧"
                                        : game.id === "klondike"
                                          ? "接"
                                              : game.id === "blackjack"
                                                ? "21"
                                                  : game.id === "checkers" || game.id === "dots"
                                            ? "棋"
                                            : game.id === "sudoku" || game.id === "nonogram" || game.id === "sokoban"
                                              ? "谜"
                                              : game.id === "breakout" || game.id === "flappy" || game.id === "whack"
                                                ? "街"
                                                : game.id === "wordguess"
                                                  ? "词"
                                                  : game.id === "blockpuzzle"
                                                    ? "块"
                                                    : game.id === "watersort"
                                                      ? "水"
                                                      : game.id === "mahjong"
                                                        ? "麻"
                                                          : game.id === "lightsout"
                                                            ? "灯"
                                                            : game.id === "trivia"
                                                              ? "问"
                                                              : game.id === "wordsearch"
                                                                ? "找"
                                                                  : game.id === "unblock"
                                                                    ? "滑"
                                                                    : game.id === "match3"
                                                                      ? "消"
                                                                        : game.id === "bingo"
                                                                          ? "宾"
                                                                          : game.id === "jokerpoker"
                                                                            ? "丑"
                                                                            : game.id === "survivor"
                                                                              ? "存"
                                                                              : game.id === "metro"
                                                                                ? "铁"
                                                                                : game.id === "tileville"
                                                                                  ? "田"
                                                                                  : game.id === "luckyslots"
                                                                                    ? "虎"
                                                                                    : game.id === "towerdefense"
                                                                                      ? "塔"
                                                                                      : game.id === "minigolf"
                                                                                        ? "⛳"
                                                                                        : game.id === "fruitninja"
                                                                                          ? "果"
                                                                                          : game.id === "crossy"
                                                                                            ? "过"
                                                                                            : game.id === "slingshot"
                                                                                              ? "弹"
                                                                                              : game.id === "cutrope"
                                                                                                ? "绳"
                                                                                                : game.id === "hanoi"
                                                                                                  ? "汉"
                                                                                                  : game.id === "2048"
                    ? "2048"
                    : game.id === "memory"
                      ? "◑"
                      : game.id === "empirestrikes"
                        ? "⚔"
                        : "⑮";
  return (
    <span
      className={`mini-glyph mini-glyph-${game.id} mini-glyph-${size}`}
      style={{ "--glyph-a": game.accent, "--glyph-b": game.accent2 } as CSSProperties}
      aria-hidden="true"
    >
      {glyph}
    </span>
  );
}

function MineArt() {
  const tiles: Array<{ text: string; tone: string }> = [
    { text: "1", tone: "num" },
    { text: "", tone: "empty" },
    { text: "2", tone: "num" },
    { text: "🚩", tone: "flag" },
    { text: "2", tone: "num" },
    { text: "3", tone: "num" },
    { text: "", tone: "empty" },
    { text: "1", tone: "num" },
    { text: "", tone: "empty" },
    { text: "1", tone: "num" },
    { text: "✹", tone: "mine" },
    { text: "2", tone: "num" },
    { text: "1", tone: "num" },
    { text: "", tone: "empty" },
    { text: "1", tone: "num" },
    { text: "", tone: "empty" },
  ];
  return (
    <div className="mine-art">
      {tiles.map((tile, index) => (
        <span
          key={`${tile.tone}-${index}`}
          className={`mine-art-cell ${tile.tone}${
            tile.tone === "num" || tile.tone === "mine" ? " lifted" : ""
          }`}
        >
          {tile.text}
        </span>
      ))}
    </div>
  );
}

function GomokuArt() {
  const rows = Array.from({ length: 9 });
  const stones = [
    { row: 2, col: 2, color: "black" },
    { row: 2, col: 3, color: "white" },
    { row: 3, col: 3, color: "black" },
    { row: 3, col: 4, color: "white" },
    { row: 4, col: 4, color: "black" },
    { row: 4, col: 5, color: "white" },
    { row: 5, col: 5, color: "black" },
    { row: 5, col: 6, color: "white" },
    { row: 6, col: 6, color: "black" },
  ];
  return (
    <div className="gomoku-art">
      <span className="gomoku-art-grid">
        {rows.map((_, index) => (
          <i key={`h-${index}`} />
        ))}
        {rows.map((_, index) => (
          <i key={`v-${index}`} className="v" />
        ))}
      </span>
      {stones.map((stone, index) => (
        <span
          key={index}
          className={`gomoku-art-stone ${stone.color}`}
          style={{
            left: `${8 + (stone.col / 8) * 82}%`,
            top: `${8 + (stone.row / 8) * 82}%`,
          }}
        />
      ))}
    </div>
  );
}

function ChessArt() {
  const squares = Array.from({ length: 16 });
  return (
    <div className="chess-art">
      <div className="chess-art-board">
        {squares.map((_, index) => (
          <span
            key={index}
            className={`chess-art-square ${
              (Math.floor(index / 4) + index) % 2 === 0 ? "dark" : "light"
            }`}
          />
        ))}
      </div>
      <span className="chess-art-piece">♞</span>
      <span className="chess-art-piece small">♟</span>
    </div>
  );
}

function TicTacToeArt() {
  const cells = ["X", "", "O", "", "X", "", "O", "", "X"];
  return (
    <div className="tt-art">
      {cells.map((cell, index) => (
        <span
          key={index}
          className={`tt-art-cell${cell === "X" ? " x" : cell === "O" ? " o" : ""}`}
        >
          {cell}
        </span>
      ))}
    </div>
  );
}

function ConnectFourArt() {
  const discs: Array<{ col: number; row: number; color: "red" | "yellow" }> = [
    { col: 2, row: 5, color: "red" },
    { col: 3, row: 5, color: "yellow" },
    { col: 3, row: 4, color: "red" },
    { col: 4, row: 5, color: "red" },
    { col: 4, row: 4, color: "yellow" },
    { col: 4, row: 3, color: "red" },
    { col: 5, row: 5, color: "yellow" },
  ];
  return (
    <div className="c4-art">
      <span className="c4-art-board" />
      {discs.map((disc, index) => (
        <span
          key={index}
          className={`c4-art-disc ${disc.color}`}
          style={{
            left: `${6 + disc.col * 12.8}%`,
            top: `${6 + (5 - disc.row) * 14.5}%`,
          }}
        />
      ))}
    </div>
  );
}

function ReversiArt() {
  const board = Array.from({ length: 36 });
  const discs = [
    { index: 14, color: "black" },
    { index: 15, color: "white" },
    { index: 20, color: "white" },
    { index: 21, color: "black" },
    { index: 16, color: "black" },
    { index: 13, color: "white" },
  ];
  return (
    <div className="rv-art">
      <span className="rv-art-board">
        {board.map((_, index) => (
          <i key={index} />
        ))}
      </span>
      {discs.map((disc, index) => (
        <span
          key={index}
          className={`rv-art-disc ${disc.color}`}
          style={{
            left: `${8 + (disc.index % 6) * 14.5}%`,
            top: `${8 + Math.floor(disc.index / 6) * 14.5}%`,
          }}
        />
      ))}
    </div>
  );
}

function SnakeArt() {
  const segments = [
    { col: 2, row: 5 },
    { col: 3, row: 5 },
    { col: 4, row: 5 },
    { col: 4, row: 4 },
    { col: 4, row: 3 },
  ];
  return (
    <div className="snake-art">
      <span className="snake-art-grid" />
      {segments.map((segment, index) => (
        <span
          key={index}
          className={`snake-art-segment${index === 0 ? " head" : ""}`}
          style={{
            left: `${10 + segment.col * 14}%`,
            top: `${10 + segment.row * 14}%`,
          }}
        >
          {index === 0 ? "•" : ""}
        </span>
      ))}
      <span className="snake-art-food">🍎</span>
    </div>
  );
}

function TetrisArt() {
  const blocks = [
    { x: 8, y: 18, color: "#00CEC9" },
    { x: 23, y: 18, color: "#6C5CE7" },
    { x: 38, y: 18, color: "#FFD166" },
    { x: 53, y: 18, color: "#FF6B6B" },
    { x: 38, y: 33, color: "#00CEC9" },
    { x: 53, y: 33, color: "#6C5CE7" },
    { x: 68, y: 33, color: "#FFD166" },
    { x: 53, y: 48, color: "#FF6B6B" },
    { x: 68, y: 48, color: "#00CEC9" },
    { x: 68, y: 63, color: "#6C5CE7" },
  ];
  return (
    <div className="tetris-art">
      <span className="tetris-art-grid" />
      {blocks.map((block, index) => (
        <span
          key={index}
          className="tetris-art-block"
          style={{
            left: `${block.x}%`,
            top: `${block.y}%`,
            background: block.color,
          }}
        />
      ))}
    </div>
  );
}

function JungleArt() {
  const pieces = [
    { row: 0, col: 0, text: "狮", side: "black" },
    { row: 0, col: 2, text: "象", side: "black" },
    { row: 4, col: 1, text: "鼠", side: "black" },
    { row: 2, col: 3, text: "穴", side: "den" },
    { row: 5, col: 0, text: "猫", side: "white" },
    { row: 5, col: 3, text: "虎", side: "white" },
  ];
  return (
    <div className="jungle-art">
      <span className="jungle-art-water" />
      {pieces.map((piece, index) => (
        <span
          key={index}
          className={`jungle-art-piece ${piece.side}`}
          style={{
            left: `${12 + piece.col * 22}%`,
            top: `${12 + piece.row * 13}%`,
          }}
        >
          {piece.text}
        </span>
      ))}
    </div>
  );
}

function PongArt() {
  return (
    <div className="pong-art">
      <span className="pong-art-court" />
      <span className="pong-art-paddle top" />
      <span className="pong-art-paddle bottom" />
      <span className="pong-art-ball" />
      <span className="pong-art-trail" />
    </div>
  );
}

function DrawGuessArt() {
  return (
    <div className="drawguess-art">
      <span className="drawguess-art-paper" />
      <svg className="drawguess-art-doodle" viewBox="0 0 100 100" aria-hidden="true">
        <path
          d="M15 60 C 25 20, 45 20, 50 48 C 55 76, 78 72, 84 44"
          fill="none"
          stroke="#ff375f"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <circle cx="76" cy="28" r="7" fill="#ff9f0a" />
        <path
          d="M20 78 L 80 78"
          stroke="#1c1c2e"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="5 5"
        />
      </svg>
      <span className="drawguess-art-brush" />
      <span className="drawguess-art-palette">
        <i /><i /><i /><i />
      </span>
    </div>
  );
}

function WerewolfArt() {
  return (
    <div className="werewolf-art">
      <span className="werewolf-art-moon" />
      <span className="werewolf-art-wolf">
        <i className="ear left" />
        <i className="ear right" />
        <span className="face">
          <b className="eye left" />
          <b className="eye right" />
          <i className="snout" />
        </span>
      </span>
      <span className="werewolf-art-hill" />
      <span className="werewolf-art-star one" />
      <span className="werewolf-art-star two" />
    </div>
  );
}

function DouDizhuArt() {
  const cards = [
    { rank: "A", suit: "♠", color: "#1c1c2e", x: 18, y: 38, rotate: -16 },
    { rank: "2", suit: "♥", color: "#ff375f", x: 38, y: 28, rotate: -5 },
    { rank: "K", suit: "♣", color: "#1c1c2e", x: 57, y: 26, rotate: 6 },
    { rank: "J", suit: "♦", color: "#ff375f", x: 72, y: 38, rotate: 17 },
  ];
  return (
    <div className="doudizhu-art">
      <span className="doudizhu-art-glow" />
      {cards.map((card) => (
        <span
          key={`${card.rank}-${card.suit}`}
          className="doudizhu-art-card"
          style={{
            left: `${card.x}%`,
            top: `${card.y}%`,
            transform: `translate(-50%, -20%) rotate(${card.rotate}deg)`,
            color: card.color,
          }}
        >
          <b>{card.rank}</b>
          <i>{card.suit}</i>
        </span>
      ))}
      <span className="doudizhu-art-hat">地主</span>
    </div>
  );
}

function StackArt() {
  const blocks = [
    { x: 50, y: 76, w: 63, color: "#ffb85c" },
    { x: 50, y: 63, w: 54, color: "#ff8f6b" },
    { x: 44, y: 50, w: 45, color: "#ff6f91" },
    { x: 54, y: 37, w: 35, color: "#c86dd7" },
    { x: 47, y: 24, w: 25, color: "#7d8cff" },
  ];
  return (
    <div className="stack-art">
      <span className="stack-art-glow" />
      {blocks.map((block, index) => (
        <span
          key={index}
          className="stack-art-block"
          style={{
            left: `${block.x}%`,
            top: `${block.y}%`,
            width: `${block.w}%`,
            background: `linear-gradient(155deg, ${block.color}, color-mix(in srgb, ${block.color} 54%, #2b1838))`,
          }}
        >
          <i />
        </span>
      ))}
      <span className="stack-art-spark">✦</span>
    </div>
  );
}

function BubbleArt() {
  const bubbles = [
    { x: 23, y: 24, size: 25, color: "#19c6d8" },
    { x: 45, y: 18, size: 30, color: "#ffca3a" },
    { x: 67, y: 26, size: 24, color: "#ff5c8a" },
    { x: 34, y: 46, size: 25, color: "#8a6bff" },
    { x: 57, y: 44, size: 29, color: "#19c6d8" },
    { x: 76, y: 52, size: 20, color: "#7ed957" },
  ];
  return (
    <div className="mini-bubble-art">
      <span className="mini-bubble-art-glow" />
      {bubbles.map((bubble, index) => (
        <span
          key={index}
          className="mini-bubble-art-ball"
          style={{
            left: `${bubble.x}%`,
            top: `${bubble.y}%`,
            width: `${bubble.size}%`,
            background: `radial-gradient(circle at 32% 27%, #fff, ${bubble.color} 42%, color-mix(in srgb, ${bubble.color} 60%, #04212d))`,
          }}
        />
      ))}
      <span className="mini-bubble-art-shooter" />
    </div>
  );
}

function DoodleArt() {
  return (
    <div className="doodle-art">
      <span className="doodle-art-glow" />
      <span className="doodle-art-cloud one" />
      <span className="doodle-art-cloud two" />
      <span className="doodle-art-platform one" />
      <span className="doodle-art-platform two" />
      <span className="doodle-art-rabbit">
        <i className="ear left" />
        <i className="ear right" />
        <i className="face">
          <b />
          <b />
        </i>
        <i className="body" />
      </span>
      <span className="doodle-art-spark">✦</span>
    </div>
  );
}

function UnoArt() {
  const cards = [
    { label: "7", color: "#ff4d4f", x: 24, y: 58, rotate: -15 },
    { label: "5", color: "#ffc53d", x: 40, y: 46, rotate: -4 },
    { label: "+2", color: "#36cfc9", x: 58, y: 48, rotate: 7 },
    { label: "UNO", color: "#1c1c1e", x: 73, y: 60, rotate: 17 },
  ];
  return (
    <div className="uno-art">
      <span className="uno-art-glow" />
      {cards.map((card) => (
        <span
          key={`${card.label}-${card.color}`}
          className="uno-art-card"
          style={{
            left: `${card.x}%`,
            top: `${card.y}%`,
            transform: `translate(-50%, -50%) rotate(${card.rotate}deg)`,
            background: card.color,
          }}
        >
          <b>{card.label}</b>
          <i />
        </span>
      ))}
      <span className="uno-art-badge">UNO</span>
    </div>
  );
}

function UndercoverArt() {
  return (
    <div className="undercover-art">
      <span className="undercover-art-glow" />
      <span className="undercover-art-moon" />
      <span className="undercover-art-person one">
        <i className="head" />
        <i className="body" />
      </span>
      <span className="undercover-art-person two">
        <i className="head" />
        <i className="body" />
      </span>
      <span className="undercover-art-person three">
        <i className="head" />
        <i className="body" />
      </span>
      <span className="undercover-art-mark">? </span>
    </div>
  );
}

function BoardArt() {
  return (
    <div className="board-art">
      <span className="board-art-glow" />
      {Array.from({ length: 16 }).map((_, index) => (
        <span
          className={`board-art-cell${index === 5 || index === 10 ? " on" : ""}`}
          key={index}
        />
      ))}
      <span className="board-art-dot" />
    </div>
  );
}

/** 帝国反击封面：六角战场 + 双方舰队算子 + 迷雾。 */
function EmpireStrikesCoverArt() {
  const R = 13;
  const hex = (cx: number, cy: number) => {
    const points: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const angle = (Math.PI / 180) * (60 * i - 30);
      points.push(
        `${(cx + R * Math.cos(angle)).toFixed(1)},${(cy + R * Math.sin(angle)).toFixed(1)}`,
      );
    }
    return points.join(" ");
  };
  const cells: Array<[number, number]> = [
    [34, 26],
    [52, 26],
    [25, 38],
    [43, 38],
    [61, 38],
    [79, 38],
    [34, 50],
    [52, 50],
    [70, 50],
    [43, 62],
    [61, 62],
    [52, 74],
  ];
  const warm = new Set([4, 10, 11]);
  return (
    <div className="es-cover-art">
      <span className="es-cover-glow" />
      <span className="es-cover-fog" />
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {cells.map(([cx, cy], index) => (
          <polygon
            key={`${cx}-${cy}`}
            points={hex(cx, cy)}
            className={`es-cover-hex${warm.has(index) ? " warm" : ""}`}
          />
        ))}
      </svg>
      <span className="es-cover-fleet empire">ISD</span>
      <span className="es-cover-fleet rebel">FTR</span>
    </div>
  );
}

function GridArt() {
  return (
    <div className="grid-art">
      <span className="grid-art-glow" />
      {Array.from({ length: 9 }).map((_, index) => (
        <span
          className={`grid-art-cell${[0, 2, 4, 6, 8].includes(index) ? " on" : ""}`}
          key={index}
        >
          {[5, "", 3, "", 9, "", 1, "", 7][index]}
        </span>
      ))}
    </div>
  );
}

function ArcadeArt() {
  return (
    <div className="arcade-art">
      <span className="arcade-art-glow" />
      <span className="arcade-art-paddle" />
      <span className="arcade-art-ball" />
      {[0, 1, 2].map((row) => (
        <span className={`arcade-art-brick row-${row}`} key={row} />
      ))}
      <span className="arcade-art-bird">✦</span>
    </div>
  );
}

function TubesArt() {
  return (
    <div className="tubes-art">
      <span className="tubes-art-glow" />
      {[["#38bdf8", "#f472b6", "#38bdf8", "#f472b6"], ["#facc15", "#4ade80", "#facc15", "#4ade80"], ["#a78bfa", "#fb923c", "#a78bfa", "#fb923c"]].map((layers, tube) => (
        <span className={`tubes-art-tube tube-${tube}`} key={tube}>
          {layers.map((color, layer) => (
            <i key={layer} style={{ background: color }} />
          ))}
        </span>
      ))}
    </div>
  );
}

function QuestionArt() {
  return (
    <div className="question-art">
      <span className="question-art-glow" />
      <span className="question-art-mark">?</span>
      <span className="question-art-bubble one">A</span>
      <span className="question-art-bubble two">B</span>
      <span className="question-art-bubble three">C</span>
    </div>
  );
}

function BingoArt() {
  return (
    <div className="bingo-art">
      <span className="bingo-art-glow" />
      {["B", "I", "N", "G", "O"].map((letter, index) => (
        <span
          className="bingo-art-ball"
          key={letter}
          style={{ left: `${13 + index * 18}%`, top: `${index % 2 ? 24 : 34}%` }}
        >
          {letter}
        </span>
      ))}
      <span className="bingo-art-line" />
    </div>
  );
}

function SlotArt() {
  const symbols = ["🍒", "7", "★"];
  return (
    <div className="slot-art">
      <span className="slot-art-glow" />
      <span className="slot-art-machine">
        {symbols.map((symbol, index) => (
          <span className={`slot-art-reel reel-${index}`} key={symbol}>
            {symbol}
          </span>
        ))}
      </span>
      <span className="slot-art-lever" />
    </div>
  );
}

function TilesArt() {
  const tiles = [
    { value: "2", className: "v2" },
    { value: "4", className: "v4" },
    { value: "8", className: "v8" },
    { value: "16", className: "v16" },
  ];
  return (
    <div className="tiles-art">
      {tiles.map((tile) => (
        <span key={tile.value} className={`tiles-art-tile ${tile.className}`}>
          {tile.value}
        </span>
      ))}
      <span className="tiles-art-plus">2048</span>
    </div>
  );
}

function MemoryArt() {
  const cards = ["🫧", "🌙", "🍋", "🦋"];
  return (
    <div className="memory-art">
      {cards.map((emoji, index) => (
        <span
          key={emoji}
          className={`memory-art-card ${index % 2 === 0 ? "up" : "down"}${
            index === 2 ? " matched" : ""
          }`}
        >
          <span className="memory-art-face back">?</span>
          <span className="memory-art-face front">{emoji}</span>
        </span>
      ))}
    </div>
  );
}

function SlideArt() {
  const tiles = [1, 2, 3, 4, 5, 6, 7, 8, 0];
  return (
    <div className="slide-art">
      {tiles.map((value, index) =>
        value === 0 ? (
          <span key={`blank-${index}`} className="slide-art-tile blank" />
        ) : (
          <span
            key={value}
            className={`slide-art-tile${value === 5 ? " active" : ""}`}
          >
            {value}
          </span>
        ),
      )}
    </div>
  );
}
