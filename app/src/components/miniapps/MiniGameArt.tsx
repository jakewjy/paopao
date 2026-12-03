import type { CSSProperties } from "react";
import type { MiniGameDefinition } from "../../types.ts";
import { GameCoverScene } from "./covers/index.tsx";
import { COVER_LOOKS } from "./covers/look.ts";

/**
 * 小程序封面：纯 DOM/SVG 绘制，不依赖图片资源。
 * 每款游戏一张独立插画（见 covers/board.tsx、action.tsx、puzzle.tsx），
 * 统一画风但图形不重样，卡片列表里一眼能认出玩法。
 */
export function MiniGameCover({
  game,
  size = "card",
}: {
  game: MiniGameDefinition;
  size?: "card" | "hero" | "mini";
}) {
  /* 配色取自封面身份表，而不是清单里的 accent：同色系的几款游戏要能互相区分。 */
  const look = COVER_LOOKS[game.id] ?? {
    a: game.accent,
    b: game.accent2,
    deep: game.deep,
  };
  const style = {
    "--cover-a": look.a,
    "--cover-b": look.b,
    "--cover-deep": look.deep,
  } as CSSProperties;
  return (
    <div
      className={`mini-cover mini-cover-${game.cover} mini-cover-${size}`}
      style={style}
      aria-hidden="true"
    >
      <span className="mini-cover-glow" />
      <GameCoverScene id={game.id} />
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
    game.id === "idiomguess"
      ? "成"
      : game.id === "typingspeed"
        ? "速"
        : game.id === "hextris"
          ? "六"
          : game.id === "trexrun"
            ? "跑"
            : game.id === "minesweeper"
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
