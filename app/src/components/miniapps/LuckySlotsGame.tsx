import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { MiniGameProps } from "./types.ts";
import "./luckyslots.css";

/* ============================================================
   幸运老虎机 · 泡泡镇原创肉鸽小游戏
   3×3 符号盘：每次旋转花 1 金币，三个同号连成线就赚金币。
   每 3 转自动交一次递增租金；交不起就收摊。
   符号美术全部是内联 SVG，不依赖图片或外部素材。
   ============================================================ */

type SymbolId =
  | "cherry"
  | "lemon"
  | "bell"
  | "coin"
  | "star"
  | "cat"
  | "clover"
  | "gem"
  | "moon";

type SymbolDef = {
  name: string;
  short: string;
  en: string;
  /** 连线时每颗符号的基础收益。 */
  base: number;
  /** 商店进货价。 */
  cost: number;
  /** 升到下一级的基础费用。 */
  upgrade: number;
  /** 一句能看懂的符号特性。 */
  trait: string;
  flavor: string;
};

type BoardCell = SymbolId | null;
type Board = BoardCell[];
type Levels = Record<SymbolId, number>;
type Phase = "idle" | "spinning" | "resolving" | "rent" | "over";
type LineKind = "row" | "col" | "diag";

type LineDef = {
  id: string;
  label: string;
  cells: readonly [number, number, number];
  kind: LineKind;
  index: number;
};

type SpinLine = {
  id: string;
  label: string;
  kind: LineKind;
  index: number;
  cells: readonly [number, number, number];
  symbol: SymbolId;
  coins: number;
};

type SpinOutcome = {
  payout: number;
  lines: SpinLine[];
  winning: number[];
  notes: string[];
  moon: boolean;
};

type EndInfo = {
  reason: string;
  coins: number;
  rounds: number;
  spins: number;
  earned: number;
  newRecord: boolean;
};

type GameState = {
  phase: Phase;
  coins: number;
  /** 已经成功缴过几次租。 */
  cycles: number;
  /** 当前租期内已经转了几次（0–3）。 */
  spinsInCycle: number;
  totalSpins: number;
  totalEarned: number;
  board: Board;
  levels: Levels;
  outcome: SpinOutcome | null;
  message: string;
  endInfo: EndInfo | null;
};

type LocalRecords = {
  bestCoins: number;
  bestRounds: number;
  plays: number;
};

type ShopOffer = {
  symbol: SymbolId;
  sold: boolean;
};

type PendingBuy = {
  symbol: SymbolId;
  cost: number;
};

const SPIN_COST = 1;
const RENT_EVERY = 3;
const START_COINS = 20;
const MAX_LEVEL = 3;
const REROLL_COST = 2;
const LOCAL_KEY = "paopao-luckyslots-records";

const REEL_TICK_MS = 74;
const REEL_DURATION_MS = 780;
const RESOLVE_HOLD_MS = 1080;
const RENT_HOLD_MS = 920;

const SYMBOL_ORDER: readonly SymbolId[] = [
  "cherry",
  "lemon",
  "bell",
  "coin",
  "star",
  "cat",
  "clover",
  "gem",
  "moon",
];

const SYMBOLS: Record<SymbolId, SymbolDef> = {
  cherry: {
    name: "甜心樱桃",
    short: "樱桃",
    en: "CHERRY",
    base: 2,
    cost: 4,
    upgrade: 4,
    trait: "樱桃连线时，这条线额外 +2×等级金币。",
    flavor: "最甜的开局拍档，便宜又好吃。",
  },
  lemon: {
    name: "酸柠汽水",
    short: "柠檬",
    en: "LEMON",
    base: 2,
    cost: 5,
    upgrade: 5,
    trait: "每转每颗柠檬 +1×等级金币。",
    flavor: "不靠连线也能领的稳定底薪。",
  },
  bell: {
    name: "金铃铛",
    short: "铃铛",
    en: "BELL",
    base: 3,
    cost: 7,
    upgrade: 6,
    trait: "每条铃铛连线额外 +3×等级金币。",
    flavor: "叮的一声，收银台就响了。",
  },
  coin: {
    name: "泡泡金币",
    short: "金币",
    en: "COIN",
    base: 1,
    cost: 6,
    upgrade: 5,
    trait: "每转每枚 +1×等级金币；金币连线额外 +2×等级。",
    flavor: "越多越踏实的硬通货。",
  },
  star: {
    name: "许愿星",
    short: "星星",
    en: "STAR",
    base: 1,
    cost: 8,
    upgrade: 7,
    trait: "每条连线额外 +1×等级×场上星星数。",
    flavor: "让每一条线都沾一点星光。",
  },
  cat: {
    name: "招财猫",
    short: "猫猫",
    en: "CAT",
    base: 2,
    cost: 9,
    upgrade: 8,
    trait: "每只猫每转有 25% 概率 +3×等级金币。",
    flavor: "招手的姿势，本身就是招财。",
  },
  clover: {
    name: "四叶草",
    short: "四叶草",
    en: "CLOVER",
    base: 1,
    cost: 8,
    upgrade: 7,
    trait: "每条连线收益 +8%×等级×场上数量。",
    flavor: "把一次好运，乘成很多次。",
  },
  gem: {
    name: "星辉宝石",
    short: "宝石",
    en: "GEM",
    base: 5,
    cost: 15,
    upgrade: 11,
    trait: "每条宝石连线额外 +4×等级金币。",
    flavor: "贵，但连成线的时候真香。",
  },
  moon: {
    name: "月影糖",
    short: "月影",
    en: "MOON",
    base: 3,
    cost: 12,
    upgrade: 9,
    trait: "满月时，每颗月影额外 +6×等级金币。",
    flavor: "专挑交租那天发光的甜月亮。",
  },
};

const LINES: readonly LineDef[] = [
  { id: "row-0", label: "上排", cells: [0, 1, 2], kind: "row", index: 0 },
  { id: "row-1", label: "中排", cells: [3, 4, 5], kind: "row", index: 1 },
  { id: "row-2", label: "下排", cells: [6, 7, 8], kind: "row", index: 2 },
  { id: "col-0", label: "左列", cells: [0, 3, 6], kind: "col", index: 0 },
  { id: "col-1", label: "中列", cells: [1, 4, 7], kind: "col", index: 1 },
  { id: "col-2", label: "右列", cells: [2, 5, 8], kind: "col", index: 2 },
  { id: "diag-0", label: "斜线", cells: [0, 4, 8], kind: "diag", index: 0 },
  { id: "diag-1", label: "反斜线", cells: [2, 4, 6], kind: "diag", index: 1 },
];

const EMPTY_RECORDS: LocalRecords = {
  bestCoins: 0,
  bestRounds: 0,
  plays: 0,
};

function shuffle<T>(items: readonly T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}

function createLevels(): Levels {
  return {
    cherry: 1,
    lemon: 1,
    bell: 1,
    coin: 1,
    star: 1,
    cat: 1,
    clover: 1,
    gem: 1,
    moon: 1,
  };
}

function createBoard(): Board {
  return ["cherry", "lemon", "cherry", null, "coin", null, "cherry", null, null];
}

function createInitialState(): GameState {
  return {
    phase: "idle",
    coins: START_COINS,
    cycles: 0,
    spinsInCycle: 0,
    totalSpins: 0,
    totalEarned: 0,
    board: createBoard(),
    levels: createLevels(),
    outcome: null,
    message: "先转三把试试手气，每 3 转要交一次租金。",
    endInfo: null,
  };
}

/** 租金随轮次递增：5 / 8 / 13 / 19 / 26 / 34 … */
function rentFor(cycle: number): number {
  const safe = Math.max(1, Math.floor(cycle));
  return 5 + (safe - 1) * 3 + Math.floor(((safe - 1) * (safe - 1)) / 2);
}

function payoutOf(symbol: SymbolId, level: number): number {
  return SYMBOLS[symbol].base + Math.max(0, level - 1) * 2;
}

function upgradeCostOf(symbol: SymbolId, level: number): number {
  return SYMBOLS[symbol].upgrade + Math.max(0, level - 1) * 4;
}

function readRecords(): LocalRecords {
  if (typeof window === "undefined") return EMPTY_RECORDS;
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return EMPTY_RECORDS;
    const parsed = JSON.parse(raw) as Partial<LocalRecords>;
    return {
      bestCoins: Math.max(0, Math.floor(Number(parsed.bestCoins) || 0)),
      bestRounds: Math.max(0, Math.floor(Number(parsed.bestRounds) || 0)),
      plays: Math.max(0, Math.floor(Number(parsed.plays) || 0)),
    };
  } catch {
    return EMPTY_RECORDS;
  }
}

function writeRecords(records: LocalRecords) {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(records));
  } catch {
    // 隐私模式或配额不足时静默失败，本局游戏仍可正常继续。
  }
}

function rollOffers(): ShopOffer[] {
  // 基础符号在进货池里多出现一次，避免前期全是大件买不起。
  const pool = shuffle<SymbolId>([
    ...SYMBOL_ORDER,
    "cherry",
    "lemon",
    "coin",
    "cat",
    "star",
  ]);
  const picked: SymbolId[] = [];
  for (const symbol of pool) {
    if (picked.includes(symbol)) continue;
    picked.push(symbol);
    if (picked.length >= 4) break;
  }
  return picked.map((symbol) => ({ symbol, sold: false }));
}

/** 旋转动画：把已有的符号随机铺到格子里，空位也会跟着一起换位置。 */
function randomReel(board: Board): Board {
  const owned = board.filter((cell): cell is SymbolId => cell !== null);
  if (owned.length === 0) return board.slice();
  const reel = board.map((cell) =>
    cell === null
      ? null
      : owned[Math.floor(Math.random() * owned.length)] ?? owned[0],
  );
  return shuffle(reel);
}

/** 结算一整转：只认横、竖、两条对角线；空位不参与连线。 */
function evaluateSpin(
  board: Board,
  levels: Levels,
  spinNumber: number,
): SpinOutcome {
  const counts: Record<SymbolId, number> = {
    cherry: 0,
    lemon: 0,
    bell: 0,
    coin: 0,
    star: 0,
    cat: 0,
    clover: 0,
    gem: 0,
    moon: 0,
  };
  for (const cell of board) {
    if (cell) counts[cell] += 1;
  }

  const rawLines: SpinLine[] = [];
  for (const line of LINES) {
    const [a, b, c] = line.cells;
    const first = board[a];
    if (!first || first !== board[b] || first !== board[c]) continue;
    const level = levels[first];
    let coins = 3 * payoutOf(first, level);
    if (first === "cherry") coins += 2 * level;
    if (first === "bell") coins += 3 * level;
    if (first === "coin") coins += 2 * level;
    if (first === "gem") coins += 4 * level;
    rawLines.push({
      id: line.id,
      label: line.label,
      kind: line.kind,
      index: line.index,
      cells: line.cells,
      symbol: first,
      coins,
    });
  }

  const cloverBoostPct = counts.clover * levels.clover * 8;
  const lines = rawLines.map((line) => {
    const bonus =
      cloverBoostPct > 0
        ? Math.round((line.coins * cloverBoostPct) / 100)
        : 0;
    return { ...line, coins: line.coins + bonus };
  });
  const lineTotal = lines.reduce((sum, line) => sum + line.coins, 0);
  const starBonus = lines.length * counts.star * levels.star;
  const idleCoins =
    counts.coin * levels.coin + counts.lemon * levels.lemon;

  let catBonus = 0;
  for (let index = 0; index < counts.cat; index += 1) {
    if (Math.random() < 0.25) catBonus += 3 * levels.cat;
  }

  const moon = spinNumber % RENT_EVERY === 0;
  const moonBonus = moon ? counts.moon * levels.moon * 6 : 0;
  const subtotal = lineTotal + starBonus + idleCoins + catBonus;
  const payout = (moon ? subtotal * 2 : subtotal) + moonBonus;

  const notes: string[] = [];
  for (const line of lines.slice(0, 3)) {
    notes.push(`${line.label}${SYMBOLS[line.symbol].short} +${line.coins}`);
  }
  if (lines.length > 3) notes.push(`还有 ${lines.length - 3} 条线`);
  if (starBonus > 0) notes.push(`星光 +${starBonus}`);
  if (cloverBoostPct > 0 && lines.length > 0) {
    notes.push(`四叶 +${cloverBoostPct}%`);
  }
  if (idleCoins > 0) notes.push(`符号利息 +${idleCoins}`);
  if (catBonus > 0) notes.push(`猫爪 +${catBonus}`);
  if (moonBonus > 0) notes.push(`月影 +${moonBonus}`);
  if (moon && subtotal > 0) notes.push("满月 ×2");
  if (notes.length === 0) notes.push("这转空手，下一转再来。");

  const winning = Array.from(
    new Set(lines.flatMap((line) => [...line.cells])),
  );

  return { payout, lines, winning, notes, moon };
}

function SymbolGlyph({ symbol }: { symbol: SymbolId }) {
  const rawId = useId();
  const moonMaskId = `ls-moon-mask-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  switch (symbol) {
    case "cherry":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M31 39C31 27 37 18 47 14M31 39C30 28 24 19 17 15"
            fill="none"
            stroke="#7b4a2e"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M43 18C47 11 55 10 59 13C57 20 49 23 43 18Z"
            fill="#5ed07a"
            stroke="#2f9c56"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M45 18C49 16 53 15 56 15"
            fill="none"
            stroke="#2f9c56"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="21" cy="45" r="12" fill="#ff607c" stroke="#d83a5c" strokeWidth="1.4" />
          <circle cx="42" cy="47" r="11" fill="#f44063" stroke="#c92c4b" strokeWidth="1.4" />
          <ellipse cx="17" cy="40" rx="3.8" ry="2.4" fill="#fff" opacity=".5" transform="rotate(-28 17 40)" />
          <ellipse cx="38" cy="42" rx="3.2" ry="2" fill="#fff" opacity=".4" transform="rotate(-25 38 42)" />
        </svg>
      );
    case "lemon":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M43 17C47 10 55 9 59 12C57 19 50 22 43 17Z"
            fill="#67d97c"
            stroke="#2f9c56"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <g transform="rotate(-16 32 36)">
            <ellipse cx="32" cy="36" rx="18" ry="13.5" fill="#ffdc4a" stroke="#e0a800" strokeWidth="1.6" />
            <path
              d="M14 32C9 33 6 35 5 38C8 40 12 40 16 38M50 32C55 33 58 35 59 38C56 40 52 40 48 38"
              fill="#ffe978"
              stroke="#e0a800"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <ellipse cx="25" cy="30" rx="7" ry="4" fill="#fff7b8" opacity=".7" transform="rotate(-18 25 30)" />
            <path d="M18 42C24 46 39 46 46 41" fill="none" stroke="#e8b51f" strokeWidth="1.4" opacity=".7" strokeLinecap="round" />
          </g>
        </svg>
      );
    case "bell":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M27 15C27 11 29 9 32 9C35 9 37 11 37 15"
            fill="none"
            stroke="#d99a1f"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M32 14C23 14 18 21 17 31C16.5 36 14.5 39 12 41H52C49.5 39 47.5 36 47 31C46 21 41 14 32 14Z"
            fill="#ffce4a"
            stroke="#d99a1f"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path d="M12 41H52" stroke="#c47c12" strokeWidth="2" strokeLinecap="round" />
          <circle cx="32" cy="47" r="5" fill="#f0a92c" stroke="#c47c12" strokeWidth="1.4" />
          <path
            d="M21 31C21 24 25 19 31 18"
            fill="none"
            stroke="#fff3bf"
            strokeWidth="3"
            strokeLinecap="round"
            opacity=".7"
          />
        </svg>
      );
    case "coin":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="32" cy="32" r="21" fill="#ffd166" stroke="#d99a1f" strokeWidth="2" />
          <circle
            cx="32"
            cy="32"
            r="15.5"
            fill="none"
            stroke="#fff3bf"
            strokeWidth="1.6"
            strokeDasharray="2.5 4"
          />
          <path
            d="M32 18L36.1 26.5L45.5 27.7L38.6 34.2L40.4 43.4L32 38.8L23.6 43.4L25.4 34.2L18.5 27.7L27.9 26.5Z"
            fill="#fff3bf"
            stroke="#e0a800"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <ellipse cx="24" cy="22" rx="5" ry="3" fill="#fff" opacity=".35" transform="rotate(-30 24 22)" />
        </svg>
      );
    case "star":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M32 6.5L38.9 22L55.7 23.9L43.1 35.1L46.7 51.7L32 43.1L17.3 51.7L20.9 35.1L8.3 23.9L25.1 22Z"
            fill="#ffd93d"
            stroke="#eda300"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="27" cy="29" r="2" fill="#5b3600" />
          <circle cx="37" cy="29" r="2" fill="#5b3600" />
          <path
            d="M28 35C30.4 37.2 33.6 37.2 36 35"
            fill="none"
            stroke="#8a5a00"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <ellipse cx="24" cy="23" rx="3" ry="2" fill="#fff7b8" opacity=".55" transform="rotate(-30 24 23)" />
        </svg>
      );
    case "cat":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M14 26L15 9L28 17M50 26L49 9L36 17"
            fill="#fff3e0"
            stroke="#d8b98f"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M32 14C18 14 11 23 11 35C11 49 20 57 32 57C44 57 53 49 53 35C53 23 46 14 32 14Z"
            fill="#fff6e8"
            stroke="#d8b98f"
            strokeWidth="1.8"
          />
          <path d="M17 21L18 13L25 18Z" fill="#ffb3c1" />
          <path d="M47 21L46 13L39 18Z" fill="#ffb3c1" />
          <circle cx="24" cy="34" r="2.3" fill="#3a2440" />
          <circle cx="40" cy="34" r="2.3" fill="#3a2440" />
          <path
            d="M30 39L32 41L34 39M32 41V44"
            fill="none"
            stroke="#c47c12"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M27 45C28.5 46.6 30.2 47 32 46.2C33.8 47 35.5 46.6 37 45"
            fill="none"
            stroke="#b08a6a"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M11 37H19M11 42L19 40M53 37H45M53 42L45 40"
            stroke="#c9a67f"
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity=".7"
          />
          <circle cx="32" cy="23" r="5" fill="#ffd166" stroke="#d99a1f" strokeWidth="1.2" />
          <path
            d="M32 20L32.9 21.8L34.9 22.1L33.5 23.5L33.8 25.5L32 24.5L30.2 25.5L30.5 23.5L29.1 22.1L31.1 21.8Z"
            fill="#fff3bf"
          />
        </svg>
      );
    case "clover":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M32 34V54" stroke="#2f9c56" strokeWidth="3" strokeLinecap="round" />
          <g fill="#4ac76d" stroke="#2f9c56" strokeWidth="1.3" strokeLinejoin="round">
            <path d="M32 30C27 25 22 24 20 20C18 15 23 11 27 14C29 15 31 18 32 20C33 18 35 15 37 14C41 11 46 15 44 20C42 24 37 25 32 30Z" />
            <path
              d="M32 30C27 25 22 24 20 20C18 15 23 11 27 14C29 15 31 18 32 20C33 18 35 15 37 14C41 11 46 15 44 20C42 24 37 25 32 30Z"
              transform="rotate(90 32 32)"
            />
            <path
              d="M32 30C27 25 22 24 20 20C18 15 23 11 27 14C29 15 31 18 32 20C33 18 35 15 37 14C41 11 46 15 44 20C42 24 37 25 32 30Z"
              transform="rotate(180 32 32)"
            />
            <path
              d="M32 30C27 25 22 24 20 20C18 15 23 11 27 14C29 15 31 18 32 20C33 18 35 15 37 14C41 11 46 15 44 20C42 24 37 25 32 30Z"
              transform="rotate(270 32 32)"
            />
          </g>
          <circle cx="32" cy="32" r="3.4" fill="#2f9c56" />
          <path d="M26 47C28 49 30 50 32 50C34 50 36 49 38 47" fill="none" stroke="#2f9c56" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "gem":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M22 12H42L51 24L32 53L13 24Z"
            fill="#5eead4"
            stroke="#0e7490"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M22 12L13 24L32 53Z" fill="#a7f3d0" />
          <path d="M42 12L51 24L32 53Z" fill="#2dd4bf" />
          <path d="M22 12L32 24L42 12Z" fill="#c4b5fd" opacity=".9" />
          <path
            d="M13 24H51M32 24V53M22 12L32 24L42 12"
            fill="none"
            stroke="#0e7490"
            strokeWidth="1.2"
            opacity=".65"
          />
          <path d="M24 16L27 13" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity=".8" />
          <path d="M47 16L49 18" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" opacity=".6" />
        </svg>
      );
    case "moon":
      return (
        <svg
          viewBox="0 0 64 64"
          className="ls-glyph"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <mask id={moonMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
              <rect width="64" height="64" fill="#fff" />
              <circle cx="44" cy="24" r="18" fill="#000" />
            </mask>
          </defs>
          <circle cx="31" cy="33" r="22" fill="#ffd166" mask={`url(#${moonMaskId})`} />
          <path
            d="M48 13L49.2 15.8L52 17L49.2 18.2L48 21L46.8 18.2L44 17L46.8 15.8Z"
            fill="#fff3bf"
          />
          <circle cx="49" cy="40" r="1.8" fill="#fff3bf" opacity=".8" />
          <circle cx="56" cy="30" r="1.2" fill="#fff3bf" opacity=".6" />
          <path
            d="M16 19C18 16 21 15 24 15"
            fill="none"
            stroke="#fff3bf"
            strokeWidth="1.6"
            strokeLinecap="round"
            opacity=".5"
          />
        </svg>
      );
    default:
      return null;
  }
}

export function LuckySlotsGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
  onBackToHub,
}: MiniGameProps) {
  const [state, setState] = useState<GameState>(createInitialState);
  const [reel, setReel] = useState<Board>(() => state.board);
  const [shopOpen, setShopOpen] = useState(false);
  const [offers, setOffers] = useState<ShopOffer[]>(rollOffers);
  const [pendingBuy, setPendingBuy] = useState<PendingBuy | null>(null);
  const [replaceAt, setReplaceAt] = useState<number | null>(null);
  const [resetArmed, setResetArmed] = useState(false);
  const [records, setRecords] = useState<LocalRecords>(readRecords);

  const stateRef = useRef(state);
  const recordsRef = useRef(records);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const pendingSpinRef = useRef<{
    board: Board;
    outcome: SpinOutcome;
    spinNumber: number;
  } | null>(null);
  const resetArmedTimerRef = useRef<number | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const runStartBestRef = useRef(
    Math.max(readRecords().bestCoins, stat?.bestScore ?? 0),
  );
  const propsRef = useRef({
    gameId: game.id,
    variant,
    statBest: stat?.bestScore ?? 0,
    onResult,
    onNotice,
  });

  stateRef.current = state;
  recordsRef.current = records;
  propsRef.current = {
    gameId: game.id,
    variant,
    statBest: stat?.bestScore ?? 0,
    onResult,
    onNotice,
  };

  const commit = useCallback((updater: (prev: GameState) => GameState) => {
    const next = updater(stateRef.current);
    stateRef.current = next;
    setState(next);
  }, []);

  const rememberRecord = useCallback(
    (coins: number, rounds: number, played: boolean) => {
      const prev = recordsRef.current;
      const next: LocalRecords = {
        bestCoins: Math.max(prev.bestCoins, Math.max(0, Math.floor(coins))),
        bestRounds: Math.max(prev.bestRounds, Math.max(0, Math.floor(rounds))),
        plays: prev.plays + (played ? 1 : 0),
      };
      if (
        next.bestCoins === prev.bestCoins &&
        next.bestRounds === prev.bestRounds &&
        next.plays === prev.plays
      ) {
        return;
      }
      recordsRef.current = next;
      setRecords(next);
      writeRecords(next);
    },
    [],
  );

  const finishGame = useCallback(
    (
      reason: string,
      overrides: Partial<Pick<GameState, "coins" | "cycles" | "spinsInCycle">> = {},
    ) => {
      const current = stateRef.current;
      if (current.phase === "over" || reportedRef.current) return;

      const coins = Math.max(
        0,
        Math.floor(overrides.coins ?? current.coins),
      );
      const cycles = Math.max(0, overrides.cycles ?? current.cycles);
      const rounds = cycles + 1;
      const spins = current.totalSpins;
      const earned = current.totalEarned;
      const durationMs =
        startedAtRef.current === null
          ? 0
          : Math.max(1, Date.now() - startedAtRef.current);
      const newRecord = coins > runStartBestRef.current;
      const endInfo: EndInfo = {
        reason,
        coins,
        rounds,
        spins,
        earned,
        newRecord,
      };

      reportedRef.current = true;
      commit((prev) => ({
        ...prev,
        ...overrides,
        coins,
        cycles,
        phase: "over",
        endInfo,
        message: reason,
      }));
      setShopOpen(false);
      setPendingBuy(null);
      setReplaceAt(null);
      setResetArmed(false);
      rememberRecord(coins, rounds, true);

      const props = propsRef.current;
      props.onResult({
        gameId: props.gameId,
        variant: props.variant || game.defaultVariant,
        mode: "solo",
        result: "loss",
        score: coins,
        durationMs,
        detail: `第 ${rounds} 轮 · ${spins} 转 · 累计收入 ${earned} · 最终 ${coins} 金币`,
      });
      props.onNotice(
        `幸运老虎机收摊：第 ${rounds} 轮 · ${coins} 金币${newRecord ? " · 新纪录" : ""}`,
      );
    },
    [commit, game.defaultVariant, rememberRecord],
  );

  const settleSpin = useCallback(() => {
    const current = stateRef.current;
    const pending = pendingSpinRef.current;
    if (
      current.phase !== "spinning" ||
      !pending ||
      pending.spinNumber !== current.totalSpins
    ) {
      return;
    }
    const outcome = pending.outcome;
    const nextCoins = current.coins + outcome.payout;
    const nextEarned = current.totalEarned + outcome.payout;
    const nextSpinsInCycle = current.spinsInCycle + 1;

    commit((prev) => ({
      ...prev,
      board: pending.board,
      outcome,
      coins: nextCoins,
      totalEarned: nextEarned,
      spinsInCycle: nextSpinsInCycle,
      phase: "resolving",
      message:
        outcome.payout > 0
          ? `本转 +${outcome.payout} 金币${outcome.moon ? " · 满月加成" : ""}`
          : "这转没有收益，下一转再来。",
    }));
  }, [commit]);

  const afterResolve = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== "resolving") return;

    if (current.spinsInCycle >= RENT_EVERY) {
      const due = rentFor(current.cycles + 1);
      commit((prev) => ({
        ...prev,
        phase: "rent",
        message: `租约到期，需要缴纳 ${due} 金币租金。`,
      }));
      return;
    }

    if (current.coins < SPIN_COST) {
      finishGame("金币不足以支付下一次旋转，只能收摊。");
      return;
    }

    commit((prev) => ({
      ...prev,
      phase: "idle",
      message: "点击旋转，继续下一把。",
    }));
  }, [commit, finishGame]);

  const payRent = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== "rent") return;

    const due = rentFor(current.cycles + 1);
    if (current.coins < due) {
      finishGame(
        `租金 ${due} 金币，你只有 ${current.coins} 金币，只能收摊。`,
      );
      return;
    }

    const coins = current.coins - due;
    const cycles = current.cycles + 1;
    if (coins < SPIN_COST) {
      finishGame("交完租金后金币见底，连旋转费都付不起了。", {
        coins,
        cycles,
        spinsInCycle: 0,
      });
      return;
    }

    commit((prev) => ({
      ...prev,
      coins,
      cycles,
      spinsInCycle: 0,
      phase: "idle",
      message: `租金已缴 ${due} 金币，下一轮租金 ${rentFor(cycles + 1)}。`,
    }));
  }, [commit, finishGame]);

  const restart = useCallback(() => {
    if (resetArmedTimerRef.current !== null) {
      window.clearTimeout(resetArmedTimerRef.current);
      resetArmedTimerRef.current = null;
    }
    const base = createInitialState();
    stateRef.current = base;
    setState(base);
    setReel(base.board);
    setShopOpen(false);
    setOffers(rollOffers());
    setPendingBuy(null);
    setReplaceAt(null);
    setResetArmed(false);
    pendingSpinRef.current = null;
    startedAtRef.current = null;
    reportedRef.current = false;
    runStartBestRef.current = Math.max(
      recordsRef.current.bestCoins,
      propsRef.current.statBest,
    );
    propsRef.current.onNotice("新的一轮开张：20 金币启动，租金 5 金币。");
  }, []);

  const spin = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== "idle" || shopOpen || pendingBuy) return;
    if (current.coins < SPIN_COST) {
      finishGame("金币不够一次旋转，只能收摊。");
      return;
    }
    if (startedAtRef.current === null) startedAtRef.current = Date.now();

    const spinNumber = current.totalSpins + 1;
    const board = shuffle(current.board);
    const outcome = evaluateSpin(board, current.levels, spinNumber);
    pendingSpinRef.current = { board, outcome, spinNumber };
    setReel(randomReel(current.board));

    commit((prev) => ({
      ...prev,
      phase: "spinning",
      coins: prev.coins - SPIN_COST,
      totalSpins: spinNumber,
      outcome: null,
      message:
        spinNumber % RENT_EVERY === 0
          ? "满月将临，这一转的收益会翻倍！"
          : "轮盘转动，等三个一样的符号连成线…",
    }));
  }, [commit, finishGame, pendingBuy, shopOpen]);

  const openShop = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== "idle" || pendingBuy) {
      propsRef.current.onNotice("等这一转结算完，再逛商店。");
      return;
    }
    setShopOpen(true);
  }, [pendingBuy]);

  const closeShop = useCallback(() => setShopOpen(false), []);

  const reroll = useCallback(() => {
    const current = stateRef.current;
    if (
      current.phase !== "idle" ||
      current.coins < REROLL_COST + SPIN_COST
    ) {
      return;
    }
    commit((prev) => ({
      ...prev,
      coins: prev.coins - REROLL_COST,
      message: "商店换了一批新货。",
    }));
    setOffers(rollOffers());
    propsRef.current.onNotice(`花 ${REROLL_COST} 金币换了一批货。`);
  }, [commit]);

  const beginPlacement = useCallback(
    (offer: ShopOffer) => {
      const current = stateRef.current;
      const cost = SYMBOLS[offer.symbol].cost;
      if (
        offer.sold ||
        current.phase !== "idle" ||
        current.coins < cost + SPIN_COST
      ) {
        return;
      }
      setShopOpen(false);
      setPendingBuy({ symbol: offer.symbol, cost });
      setReplaceAt(null);
    },
    [],
  );

  const cancelPlacement = useCallback(() => {
    setPendingBuy(null);
    setReplaceAt(null);
  }, []);

  const applyPlacement = useCallback(
    (index: number) => {
      const pending = pendingBuy;
      const current = stateRef.current;
      if (!pending || current.phase !== "idle") return;
      if (current.coins < pending.cost) {
        propsRef.current.onNotice("金币不够了，先取消这次进货吧。");
        return;
      }
      const target = current.board[index];
      if (target === pending.symbol) {
        propsRef.current.onNotice("这一格已经是同款符号了。");
        setReplaceAt(null);
        return;
      }
      if (target !== null && replaceAt !== index) {
        setReplaceAt(index);
        return;
      }

      const refund = target ? Math.floor(SYMBOLS[target].cost / 2) : 0;
      const board = current.board.slice();
      board[index] = pending.symbol;
      commit((prev) => ({
        ...prev,
        board,
        coins: prev.coins - pending.cost + refund,
        message: `${SYMBOLS[pending.symbol].short}已放入第 ${index + 1} 格。`,
      }));
      setOffers((prev) =>
        prev.map((offer) =>
          offer.symbol === pending.symbol ? { ...offer, sold: true } : offer,
        ),
      );
      setPendingBuy(null);
      setReplaceAt(null);
      propsRef.current.onNotice(
        target
          ? `${SYMBOLS[pending.symbol].name}替换了${SYMBOLS[target].name}，返还 ${refund} 金币`
          : `${SYMBOLS[pending.symbol].name}已放入第 ${index + 1} 格`,
      );
    },
    [commit, pendingBuy, replaceAt],
  );

  const handleCellClick = useCallback(
    (index: number) => {
      if (!pendingBuy) return;
      const target = stateRef.current.board[index];
      if (target === null) {
        applyPlacement(index);
        return;
      }
      if (target === pendingBuy.symbol) {
        propsRef.current.onNotice("这一格已经是同款符号了。");
        return;
      }
      setReplaceAt(index);
    },
    [applyPlacement, pendingBuy],
  );

  const upgradeSymbol = useCallback(
    (symbol: SymbolId) => {
      const current = stateRef.current;
      if (current.phase !== "idle" || !shopOpen) return;
      if (!current.board.includes(symbol)) return;
      const level = current.levels[symbol];
      if (level >= MAX_LEVEL) return;
      const cost = upgradeCostOf(symbol, level);
      if (current.coins < cost + SPIN_COST) return;

      const levels: Levels = { ...current.levels, [symbol]: level + 1 };
      commit((prev) => ({
        ...prev,
        coins: prev.coins - cost,
        levels,
        message: `${SYMBOLS[symbol].short}升到 Lv${level + 1}。`,
      }));
      propsRef.current.onNotice(
        `${SYMBOLS[symbol].name}升到 Lv${level + 1}，所有同名符号一起变强。`,
      );
    },
    [commit, shopOpen],
  );

  const handleTopRestart = useCallback(() => {
    if (stateRef.current.phase === "over") {
      restart();
      return;
    }
    if (resetArmed) {
      restart();
      return;
    }
    setResetArmed(true);
    if (resetArmedTimerRef.current !== null) {
      window.clearTimeout(resetArmedTimerRef.current);
    }
    resetArmedTimerRef.current = window.setTimeout(() => {
      setResetArmed(false);
      resetArmedTimerRef.current = null;
    }, 2800);
    propsRef.current.onNotice("再点一次「确认」会放弃本轮进度。");
  }, [resetArmed, restart]);

  // 旋转动画 + 结算停留 + 缴租停留，全部由阶段驱动，重开时自动清掉。
  useEffect(() => {
    if (state.phase === "spinning") {
      const reduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced) {
        const calmTimer = window.setTimeout(settleSpin, 260);
        return () => window.clearTimeout(calmTimer);
      }
      const tick = window.setInterval(() => {
        setReel(randomReel(stateRef.current.board));
      }, REEL_TICK_MS);
      const timer = window.setTimeout(() => {
        window.clearInterval(tick);
        settleSpin();
      }, REEL_DURATION_MS);
      return () => {
        window.clearInterval(tick);
        window.clearTimeout(timer);
      };
    }
    if (state.phase === "resolving") {
      const timer = window.setTimeout(afterResolve, RESOLVE_HOLD_MS);
      return () => window.clearTimeout(timer);
    }
    if (state.phase === "rent") {
      const timer = window.setTimeout(payRent, RENT_HOLD_MS);
      return () => window.clearTimeout(timer);
    }
    return;
  }, [afterResolve, payRent, settleSpin, state.phase, state.totalSpins]);

  // 商店打开时锁住 Esc 关闭，并把焦点交给弹层。
  useEffect(() => {
    if (!shopOpen) return;
    sheetRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setShopOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shopOpen]);

  useEffect(() => {
    return () => {
      if (resetArmedTimerRef.current !== null) {
        window.clearTimeout(resetArmedTimerRef.current);
      }
    };
  }, []);

  const ownedSymbols = useMemo(
    () => SYMBOL_ORDER.filter((symbol) => state.board.includes(symbol)),
    [state.board],
  );
  const ownedCount = state.board.filter((cell) => cell !== null).length;
  const emptySlots = 9 - ownedCount;
  const rent = rentFor(state.cycles + 1);
  const turnsLeft = Math.max(0, RENT_EVERY - state.spinsInCycle);
  const statBest = stat?.bestScore ?? 0;
  const statPlays = stat?.plays ?? 0;
  const bestCoins = Math.max(records.bestCoins, statBest, state.coins);
  const spinning = state.phase === "spinning";
  const busy =
    spinning || state.phase === "resolving" || state.phase === "rent";
  const placing = pendingBuy !== null;
  const canSpin =
    state.phase === "idle" && state.coins >= SPIN_COST && !shopOpen && !placing;
  const canOpenShop =
    state.phase === "idle" && !placing && !shopOpen;
  const showWin =
    state.outcome !== null &&
    (state.phase === "resolving" || state.phase === "rent");
  const displayBoard = spinning ? reel : state.board;
  const spinLabel =
    state.phase === "spinning"
      ? "转动中…"
      : state.phase === "resolving"
        ? "结算中…"
        : state.phase === "rent"
          ? "缴租中…"
          : state.phase === "over"
            ? "已收摊"
            : "旋转";
  const lastTotal = state.outcome
    ? `+${state.outcome.payout}`
    : spinning
      ? "…"
      : "—";

  const replaceTarget =
    replaceAt !== null ? state.board[replaceAt] : null;

  return (
    <div
      className={`ls-game${placing ? " is-placing" : ""}${spinning ? " is-spinning" : ""}`}
      data-testid="luckyslots-game"
      data-phase={state.phase}
    >
      <header className="ls-head">
        <div className="ls-brand">
          <span className="ls-brand-mark" aria-hidden="true">
            <SymbolGlyph symbol="cat" />
          </span>
          <div className="ls-brand-copy">
            <span className="ls-kicker">PAOPAO ORIGINAL</span>
            <h2 className="ls-title">幸运老虎机</h2>
          </div>
        </div>
        <div className="ls-head-actions">
          <button
            type="button"
            className={`ls-icon-btn${resetArmed ? " is-armed" : ""}`}
            data-testid={
              state.phase === "over" ? undefined : "luckyslots-restart"
            }
            onClick={handleTopRestart}
            aria-label={resetArmed ? "确认重新开始" : "重新开始本轮"}
            title={resetArmed ? "再点一次确认重开" : "重新开始"}
          >
            {resetArmed ? "确认" : "重开"}
          </button>
          <button
            type="button"
            className="ls-shop-btn"
            data-testid="luckyslots-shop"
            onClick={openShop}
            disabled={!canOpenShop}
            aria-label="打开幸运商店"
          >
            <span className="ls-shop-label">商店</span>
            <small className="ls-shop-en">MART</small>
          </button>
        </div>
      </header>

      <div className="ls-hud" aria-label="本局数据">
        <div className="ls-stat ls-stat-coins">
          <span className="ls-stat-label">金币</span>
          <b
            className="ls-stat-value"
            data-testid="luckyslots-score"
            key={state.coins}
          >
            {state.coins}
          </b>
          <small className="ls-stat-note">每次旋转 -1</small>
        </div>
        <div className="ls-stat">
          <span className="ls-stat-label">当前租金</span>
          <b className="ls-stat-value">{rent}</b>
          <small className="ls-stat-note">
            {state.phase === "rent" || state.spinsInCycle >= RENT_EVERY
              ? "待缴租"
              : `还 ${turnsLeft} 转`}
          </small>
        </div>
        <div className="ls-stat">
          <span className="ls-stat-label">轮次</span>
          <b className="ls-stat-value">{state.cycles + 1}</b>
          <small className="ls-stat-note">已缴 {state.cycles} 次</small>
        </div>
        <div className="ls-stat">
          <span className="ls-stat-label">最高金币</span>
          <b className="ls-stat-value">{bestCoins}</b>
          <small className="ls-stat-note">
            {records.bestCoins >= statBest ? "本机纪录" : "云端纪录"}
          </small>
        </div>
      </div>

      <div
        className={`ls-rent${
          state.phase === "rent" || state.spinsInCycle >= RENT_EVERY
            ? " is-due"
            : ""
        }`}
        aria-label={`租金进度：当前租期已转 ${state.spinsInCycle} 次`}
      >
        <span className="ls-rent-label">租约进度</span>
        <span className="ls-pips" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <i
              key={index}
              className={index < state.spinsInCycle ? "is-done" : undefined}
            />
          ))}
        </span>
        <span className="ls-rent-note">
          每 {RENT_EVERY} 转交一次 · 每轮递增
        </span>
        <span className="ls-rent-amount">
          租金 <b>{rent}</b>
        </span>
      </div>

      <div className="ls-main">
        <div className="ls-board-col">
          {placing && pendingBuy ? (
            <div className="ls-place-bar" role="status">
              <span className="ls-place-icon" aria-hidden="true">
                <SymbolGlyph symbol={pendingBuy.symbol} />
              </span>
              <div className="ls-place-copy">
                <b>
                  {replaceTarget
                    ? `替换${SYMBOLS[replaceTarget].short}`
                    : `放置${SYMBOLS[pendingBuy.symbol].short}`}
                </b>
                <small>
                  {replaceTarget
                    ? `将替换 Lv${state.levels[replaceTarget]} ${SYMBOLS[replaceTarget].name}，返还 ${Math.floor(SYMBOLS[replaceTarget].cost / 2)} 金币。`
                    : `${pendingBuy.cost} 金币已选好：点空位放下，或点已有符号替换。`}
                </small>
              </div>
              <div className="ls-place-actions">
                {replaceTarget && replaceAt !== null ? (
                  <>
                    <button
                      type="button"
                      className="ls-btn ls-btn-primary"
                      onClick={() => applyPlacement(replaceAt)}
                    >
                      确认替换
                    </button>
                    <button
                      type="button"
                      className="ls-btn"
                      onClick={() => setReplaceAt(null)}
                    >
                      换个位置
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="ls-btn"
                    onClick={cancelPlacement}
                  >
                    取消购买
                  </button>
                )}
              </div>
            </div>
          ) : null}

          <div className={`ls-board-shell${spinning ? " is-spinning" : ""}`}>
            <div
              className="ls-board"
              data-testid="luckyslots-board"
              role="group"
              aria-label="3 × 3 老虎机格子"
              aria-busy={spinning}
            >
              {displayBoard.map((cell, index) => {
                const level = cell ? state.levels[cell] : 1;
                const isWin = showWin && state.outcome !== null
                  ? state.outcome.winning.includes(index)
                  : false;
                const sameAsPending =
                  pendingBuy !== null && cell === pendingBuy.symbol;
                const cellClass = [
                  "ls-cell",
                  cell ? "" : "is-empty",
                  isWin ? "is-win" : "",
                  placing ? "is-targetable" : "",
                  sameAsPending ? "is-same" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const label = cell
                  ? `第 ${index + 1} 格，${SYMBOLS[cell].short}，等级 ${level}`
                  : `第 ${index + 1} 格，空位`;
                return (
                  <button
                    key={index}
                    type="button"
                    className={cellClass}
                    data-symbol={cell ?? undefined}
                    disabled={!placing}
                    onClick={() => handleCellClick(index)}
                    aria-label={
                      placing
                        ? `${label}${cell ? "，点击替换" : "，点击放置"}`
                        : label
                    }
                  >
                    {cell ? (
                      <>
                        <span className="ls-cell-art" aria-hidden="true">
                          <SymbolGlyph symbol={cell} />
                        </span>
                        <span className="ls-cell-name">
                          {SYMBOLS[cell].short}
                        </span>
                        {level > 1 ? (
                          <span className="ls-cell-level">Lv{level}</span>
                        ) : null}
                      </>
                    ) : (
                      <span className="ls-cell-empty">
                        <i aria-hidden="true">＋</i>
                        <small>{placing ? "放这里" : "空位"}</small>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {showWin && state.outcome ? (
              <div className="ls-winlines" aria-hidden="true">
                {state.outcome.lines.map((line) => (
                  <i
                    key={line.id}
                    className="ls-win-line"
                    data-kind={line.kind}
                    data-index={line.index}
                  />
                ))}
              </div>
            ) : null}

            {showWin && state.outcome && state.outcome.payout > 0 ? (
              <span className="ls-gain" key={state.totalSpins} aria-hidden="true">
                <small>{state.outcome.moon ? "满月加成" : "本转收益"}</small>
                <b>+{state.outcome.payout}</b>
              </span>
            ) : null}
          </div>

          <p className="ls-message" aria-live="polite">
            {state.message}
          </p>

          <div className="ls-notes" aria-live="polite">
            {state.outcome
              ? state.outcome.notes.map((note) => (
                  <span className="ls-note" key={note}>
                    {note}
                  </span>
                ))
              : (
                  <span className="ls-note ls-note-muted">
                    每次旋转花 1 金币，横、竖、斜三个相同符号连成线就赚金币。
                  </span>
                )}
          </div>
        </div>

        <aside className="ls-side">
          <div
            className="ls-last"
            data-testid={
              state.phase === "over" ? undefined : "luckyslots-result"
            }
            data-result={state.outcome ? "spin" : "idle"}
            aria-live="polite"
          >
            <div className="ls-last-head">
              <span>本转收益</span>
              <b className={state.outcome && state.outcome.payout > 0 ? "is-up" : undefined}>
                {lastTotal}
              </b>
            </div>
            <p className="ls-last-body">
              {spinning
                ? "轮盘飞速转动中，看看会停在哪里…"
                : state.outcome
                  ? state.outcome.lines.length > 0
                    ? `连成 ${state.outcome.lines.length} 条线${state.outcome.moon ? "，满月收益翻倍" : ""}。`
                    : "这一转没有连线，符号利息照常入账。"
                  : "转动轮盘，看看今天的手气。"}
            </p>
          </div>

          <div className="ls-actions">
            <button
              type="button"
              className={`ls-spin${busy ? " is-busy" : ""}`}
              data-testid="luckyslots-spin"
              onClick={spin}
              disabled={!canSpin}
              aria-label={`旋转一次，花费 ${SPIN_COST} 金币`}
            >
              <span className="ls-spin-main">{spinLabel}</span>
              <span className="ls-spin-cost">
                {busy ? "请稍候" : state.phase === "over" ? "本轮结束" : `-${SPIN_COST} 金币`}
              </span>
            </button>
            <button
              type="button"
              className="ls-shop-inline"
              onClick={openShop}
              disabled={!canOpenShop}
            >
              逛商店
              <small>
                {emptySlots > 0 ? `还有 ${emptySlots} 个空位` : "满格也能替换"}
              </small>
            </button>
          </div>

          <p className="ls-tip">
            <b>满月</b>：每 3 转本转收益 ×2，正好和交租同一天。
            升级只影响场上同名符号，替换会返还旧符号半价。
          </p>

          <div className="ls-side-stats" aria-label="本局统计">
            <span>
              场上符号 <b>{ownedCount}/9</b>
            </span>
            <span>
              累计收入 <b>{state.totalEarned}</b>
            </span>
            <span>
              总旋转 <b>{state.totalSpins}</b>
            </span>
            <span>
              空位 <b>{emptySlots}</b>
            </span>
          </div>
        </aside>
      </div>

      <footer className="ls-foot">
        <span>
          我的最高 <b>{Math.max(statBest, records.bestCoins)}</b> 金币
        </span>
        <span>
          云端场次 <b>{statPlays}</b> 局
        </span>
        <span>
          本机已玩 <b>{records.plays}</b> 局
        </span>
        <span className="ls-foot-tip">交不起租金就收摊，撑得越久越赚</span>
      </footer>

      {shopOpen ? (
        <div className="ls-overlay">
          <div className="ls-scrim" onClick={closeShop} aria-hidden="true" />
          <div
            className="ls-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ls-shop-title"
            tabIndex={-1}
            ref={sheetRef}
          >
            <header className="ls-sheet-head">
              <div className="ls-sheet-title">
                <span className="ls-kicker">LUCKY MART</span>
                <h3 id="ls-shop-title">幸运商店</h3>
              </div>
              <span className="ls-sheet-balance">
                金币 <b>{state.coins}</b>
              </span>
              <button
                type="button"
                className="ls-close"
                onClick={closeShop}
                aria-label="关闭商店"
              >
                ×
              </button>
            </header>

            <div className="ls-sheet-body">
              <section className="ls-shop-section">
                <div className="ls-section-head">
                  <div>
                    <h4>今日进货</h4>
                    <small>基础符号更容易出现</small>
                  </div>
                  <button
                    type="button"
                    className="ls-reroll"
                    onClick={reroll}
                    disabled={state.coins < REROLL_COST + SPIN_COST}
                    title="至少留 1 金币用于旋转"
                  >
                    换一批 · {REROLL_COST}
                  </button>
                </div>
                <p className="ls-section-note">
                  买入后进入放置模式：点空位放下，点已有符号可替换并返还半价；
                  商店消费至少留 1 金币用于旋转。
                </p>
                <div className="ls-offers">
                  {offers.map((offer) => {
                    const def = SYMBOLS[offer.symbol];
                    const level = state.levels[offer.symbol];
                    return (
                      <article
                        className={`ls-offer${offer.sold ? " is-sold" : ""}`}
                        key={offer.symbol}
                      >
                        <span className="ls-offer-icon" aria-hidden="true">
                          <SymbolGlyph symbol={offer.symbol} />
                        </span>
                        <div className="ls-offer-copy">
                          <span className="ls-offer-name">
                            <b>{def.name}</b>
                            <em>{def.en}</em>
                          </span>
                          <p>{def.trait}</p>
                          <small>
                            {level > 1
                              ? `已解锁 Lv${level} · 基础 ${payoutOf(offer.symbol, level)}/颗`
                              : `新符号 · 基础 ${def.base}/颗`}
                          </small>
                        </div>
                        <button
                          type="button"
                          className="ls-buy"
                          onClick={() => beginPlacement(offer)}
                          disabled={
                            offer.sold ||
                            state.coins < def.cost + SPIN_COST
                          }
                          title="至少留 1 金币用于旋转"
                        >
                          {offer.sold ? "已售" : `${def.cost} 金币`}
                        </button>
                      </article>
                    );
                  })}
                </div>
              </section>

              <section className="ls-shop-section">
                <div className="ls-section-head">
                  <div>
                    <h4>升级台</h4>
                    <small>同名符号一起升级 · 最高 Lv{MAX_LEVEL}</small>
                  </div>
                  <span className="ls-section-count">
                    场上 {ownedSymbols.length} 种
                  </span>
                </div>
                {ownedSymbols.length > 0 ? (
                  <div className="ls-upgrades">
                    {ownedSymbols.map((symbol) => {
                      const def = SYMBOLS[symbol];
                      const level = state.levels[symbol];
                      const maxed = level >= MAX_LEVEL;
                      const cost = upgradeCostOf(symbol, level);
                      return (
                        <div className="ls-upgrade" key={symbol}>
                          <span className="ls-upgrade-icon" aria-hidden="true">
                            <SymbolGlyph symbol={symbol} />
                          </span>
                          <div className="ls-upgrade-copy">
                            <b>
                              {def.short}
                              <em>Lv{level}</em>
                            </b>
                            <small>{def.trait}</small>
                          </div>
                          <button
                            type="button"
                            className="ls-upgrade-btn"
                            onClick={() => upgradeSymbol(symbol)}
                            disabled={
                              maxed || state.coins < cost + SPIN_COST
                            }
                            title="至少留 1 金币用于旋转"
                          >
                            {maxed ? "已满级" : `升级 ${cost}`}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="ls-section-note">
                    场上还没有符号，先买一个再来升级。
                  </p>
                )}
              </section>

              <details className="ls-codex">
                <summary>符号图鉴 · {SYMBOL_ORDER.length} 种效果</summary>
                <ul className="ls-codex-list">
                  {SYMBOL_ORDER.map((symbol) => (
                    <li key={symbol}>
                      <span className="ls-codex-icon" aria-hidden="true">
                        <SymbolGlyph symbol={symbol} />
                      </span>
                      <div>
                        <b>{SYMBOLS[symbol].name}</b>
                        <small>{SYMBOLS[symbol].trait}</small>
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
            </div>

            <footer className="ls-sheet-foot">
              <span>
                空位 {emptySlots} / 9 · 租金 {rent}
              </span>
              <button type="button" className="ls-btn" onClick={closeShop}>
                回到轮盘
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {state.phase === "over" && state.endInfo ? (
        <div className="ls-overlay">
          <div className="ls-scrim is-solid" aria-hidden="true" />
          <div
            className="ls-sheet ls-end-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ls-end-title"
            data-testid="luckyslots-result"
            data-result="loss"
            data-score={state.endInfo.coins}
            data-rounds={state.endInfo.rounds}
          >
            <span className="ls-end-badge">
              {state.endInfo.newRecord ? "NEW RECORD" : "LUCKY SLOTS"}
            </span>
            <h3 id="ls-end-title" className="ls-end-title">
              本轮收摊
            </h3>
            <p className="ls-end-reason">{state.endInfo.reason}</p>
            {state.endInfo.newRecord ? (
              <span className="ls-new-record">
                新纪录 · 本机最高金币 {state.endInfo.coins}
              </span>
            ) : (
              <span className="ls-end-note">
                本机最高 {records.bestCoins} 金币 · 云端最高 {statBest} 金币
              </span>
            )}
            <div className="ls-end-stats">
              <div className="ls-end-stat">
                <small>最终金币</small>
                <b>{state.endInfo.coins}</b>
              </div>
              <div className="ls-end-stat">
                <small>到达轮次</small>
                <b>{state.endInfo.rounds}</b>
              </div>
              <div className="ls-end-stat">
                <small>总旋转</small>
                <b>{state.endInfo.spins}</b>
              </div>
              <div className="ls-end-stat">
                <small>累计收入</small>
                <b>{state.endInfo.earned}</b>
              </div>
            </div>
            <p className="ls-end-tip">
              租金 {rent} 金币 · 每 {RENT_EVERY} 转递增 · 升级和换符号能撑更久
            </p>
            <div className="ls-end-actions">
              <button
                type="button"
                className="ls-btn ls-btn-primary ls-again"
                data-testid="luckyslots-restart"
                onClick={restart}
                autoFocus
              >
                再来一局
              </button>
              {onBackToHub ? (
                <button
                  type="button"
                  className="ls-btn"
                  onClick={onBackToHub}
                >
                  返回大厅
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
