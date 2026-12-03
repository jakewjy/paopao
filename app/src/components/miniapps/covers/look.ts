import type { MiniGameId } from "../../../../../shared/miniapps.ts";

/**
 * 封面视觉身份表：一款游戏一套配色 + 一种底纹 + 主体缩放。
 *
 * 为什么单独一张表：卡片并排铺开时，靠得太近的两款游戏如果主色相同（比如 7 款
 * 都用橙色 accent），用户只能靠读标题区分。这里给每款游戏指派一个「专属色相」，
 * 并配不同底纹，做到一眼扫过去就能定位到想玩的那款。
 *
 * - a：主光，占画面左上 60%，决定这张卡的第一眼颜色
 * - b：副光，右下角，用同色相更深一档，让画面有体积而不是平涂
 * - deep：四角暗部，只用来压边和托住白描主体，不参与主色（太小会用成一片黑）
 * - pattern：背景纹理，同一款游戏的玩法语义（棋盘 / 水面 / 像素 / 电路…）
 * - zoom：主体在 160×100 画布里的缩放，细节碎的图放大一点更饱满
 *
 * 关于「压暗」：下面 `RAW_LOOKS` 记的是**原始色相来源**（高饱和），真正对外用的
 * `COVER_LOOKS` 全部经过 `muteLook()` 走一遍暗调统一。65 张卡铺满一屏时，各自
 * 高饱和的渐变会像一排霓虹灯（用户反馈「太花哨」）；压暗后色相还在、仍能靠颜色
 * 找游戏，但整体退成一片安静的深色底，白描插画和标题成为唯一焦点。
 */

export type CoverPattern =
  | "grid"
  | "dotgrid"
  | "checker"
  | "stripe"
  | "wave"
  | "ring"
  | "halftone"
  | "burst"
  | "circuit"
  | "blocks"
  | "diamond";

export type CoverLook = {
  a: string;
  b: string;
  deep: string;
  pattern: CoverPattern;
  zoom: number;
};

const RAW_LOOKS: Record<MiniGameId, CoverLook> = {
  /* ---- 棋牌 / 桌游 ---- */
  minesweeper: { a: "#FF9A2E", b: "#D81B4A", deep: "#3A0C12", pattern: "dotgrid", zoom: 1.3 },
  gomoku: { a: "#21D9A0", b: "#0B7F6B", deep: "#04231D", pattern: "grid", zoom: 1.3 },
  chess: { a: "#8B7BFF", b: "#4B2BD8", deep: "#100C33", pattern: "checker", zoom: 1.32 },
  drawguess: { a: "#FFC93C", b: "#F2683C", deep: "#2C1805", pattern: "stripe", zoom: 1.3 },
  werewolf: { a: "#8B7BFF", b: "#4C1D95", deep: "#090614", pattern: "ring", zoom: 1.3 },
  uno: { a: "#FF3B30", b: "#FFB300", deep: "#2C0708", pattern: "burst", zoom: 1.28 },
  undercover: { a: "#FF7AC6", b: "#8B3BFF", deep: "#1B0730", pattern: "halftone", zoom: 1.28 },
  klondike: { a: "#2FCF6E", b: "#0B6B3C", deep: "#04200F", pattern: "dotgrid", zoom: 1.28 },
  blackjack: { a: "#0FBF74", b: "#D9A21B", deep: "#032017", pattern: "diamond", zoom: 1.3 },
  checkers: { a: "#FF8A3D", b: "#B03A0B", deep: "#2A1005", pattern: "checker", zoom: 1.3 },
  dots: { a: "#19D8C8", b: "#0A7C8C", deep: "#03211F", pattern: "dotgrid", zoom: 1.34 },
  sudoku: { a: "#3D8BFF", b: "#1E43C8", deep: "#060F2C", pattern: "grid", zoom: 1.3 },
  nonogram: { a: "#B45CFF", b: "#6D1BB0", deep: "#170428", pattern: "grid", zoom: 1.32 },
  sokoban: { a: "#FFC24D", b: "#D9480F", deep: "#241306", pattern: "blocks", zoom: 1.32 },
  breakout: { a: "#FF7A3D", b: "#C21F5E", deep: "#1F0813", pattern: "blocks", zoom: 1.3 },
  flappy: { a: "#FFCE3D", b: "#12A88F", deep: "#04211F", pattern: "stripe", zoom: 1.3 },
  whack: { a: "#FFB703", b: "#C2410C", deep: "#241405", pattern: "halftone", zoom: 1.3 },
  wordguess: { a: "#4FCB6B", b: "#B8890F", deep: "#08200F", pattern: "blocks", zoom: 1.3 },
  blockpuzzle: { a: "#FF8A3D", b: "#6C4CE8", deep: "#160A22", pattern: "grid", zoom: 1.32 },
  watersort: { a: "#38BDF8", b: "#A21CAF", deep: "#051D2E", pattern: "wave", zoom: 1.3 },
  mahjong: { a: "#EE3B54", b: "#B8860B", deep: "#2A060E", pattern: "blocks", zoom: 1.32 },
  lightsout: { a: "#FFC93B", b: "#5B4BE8", deep: "#100C2C", pattern: "grid", zoom: 1.32 },
  trivia: { a: "#9B5CFF", b: "#D68A16", deep: "#100828", pattern: "burst", zoom: 1.28 },
  wordsearch: { a: "#13BFB0", b: "#C9971B", deep: "#06211D", pattern: "grid", zoom: 1.34 },
  unblock: { a: "#FF7A59", b: "#E0356B", deep: "#2A0C07", pattern: "grid", zoom: 1.32 },
  match3: { a: "#FF4D9D", b: "#C21E63", deep: "#2A0716", pattern: "diamond", zoom: 1.3 },
  bingo: { a: "#2F6BFF", b: "#C97D0A", deep: "#050F2C", pattern: "halftone", zoom: 1.32 },
  jokerpoker: { a: "#F03E3E", b: "#C99A12", deep: "#1B0709", pattern: "diamond", zoom: 1.3 },
  survivor: { a: "#22C55E", b: "#B91C1C", deep: "#05160C", pattern: "halftone", zoom: 1.28 },
  metro: { a: "#FFB020", b: "#0E8FA8", deep: "#06101F", pattern: "circuit", zoom: 1.36 },
  tileville: { a: "#A3E635", b: "#B45309", deep: "#0A1B05", pattern: "blocks", zoom: 1.34 },
  luckyslots: { a: "#C084FC", b: "#7C3AED", deep: "#130628", pattern: "burst", zoom: 1.3 },
  towerdefense: { a: "#F59E0B", b: "#1E6FD9", deep: "#08101E", pattern: "circuit", zoom: 1.32 },
  minigolf: { a: "#4ADE80", b: "#0F7A4A", deep: "#05180D", pattern: "ring", zoom: 1.3 },
  fruitninja: { a: "#FF4D4D", b: "#C08A00", deep: "#1F0609", pattern: "stripe", zoom: 1.3 },
  crossy: { a: "#A3E635", b: "#5B21B6", deep: "#0A1006", pattern: "circuit", zoom: 1.3 },
  slingshot: { a: "#FF7A3D", b: "#1E6FD9", deep: "#190804", pattern: "wave", zoom: 1.34 },
  cutrope: { a: "#BEF264", b: "#0E93B8", deep: "#08190F", pattern: "wave", zoom: 1.3 },
  hanoi: { a: "#F59E0B", b: "#5B4BE8", deep: "#201004", pattern: "ring", zoom: 1.3 },
  battleship: { a: "#0EA5E9", b: "#B23A14", deep: "#04182A", pattern: "grid", zoom: 1.34 },
  kakuro: { a: "#818CF8", b: "#B8860B", deep: "#0B0F2E", pattern: "grid", zoom: 1.32 },
  mastermind: { a: "#F472B6", b: "#0E93B8", deep: "#1E0819", pattern: "halftone", zoom: 1.28 },
  basketball: { a: "#FF7A00", b: "#1E4FD9", deep: "#1C0A03", pattern: "burst", zoom: 1.3 },
  darts: { a: "#E63946", b: "#0F7A4A", deep: "#16070A", pattern: "ring", zoom: 1.3 },
  maze: { a: "#A78BFA", b: "#0F9B6C", deep: "#0D0822", pattern: "circuit", zoom: 1.36 },
  mancala: { a: "#FACC15", b: "#15803D", deep: "#1A1303", pattern: "ring", zoom: 1.34 },
  stack: { a: "#FF9F45", b: "#5B4BE8", deep: "#1C0E28", pattern: "blocks", zoom: 1.3 },
  bubble: { a: "#22D3EE", b: "#C2186B", deep: "#031B28", pattern: "wave", zoom: 1.28 },
  doodle: { a: "#86EFAC", b: "#1E63D9", deep: "#071B22", pattern: "wave", zoom: 1.3 },
  tictactoe: { a: "#3B82F6", b: "#D6204A", deep: "#06102A", pattern: "grid", zoom: 1.34 },
  connect4: { a: "#FFB020", b: "#C21E3E", deep: "#2A1104", pattern: "dotgrid", zoom: 1.34 },
  reversi: { a: "#22B8CF", b: "#4B3BD8", deep: "#04191F", pattern: "diamond", zoom: 1.34 },
  jungle: { a: "#F59E0B", b: "#0F7A3F", deep: "#1D1303", pattern: "checker", zoom: 1.3 },
  pong: { a: "#FF4D6D", b: "#0FA35E", deep: "#16060E", pattern: "stripe", zoom: 1.3 },
  doudizhu: { a: "#F5C542", b: "#0F7A3A", deep: "#0B1A0E", pattern: "diamond", zoom: 1.3 },
  snake: { a: "#4ADE80", b: "#B89000", deep: "#05170C", pattern: "blocks", zoom: 1.3 },
  tetris: { a: "#8B5CF6", b: "#0E93B8", deep: "#0F0728", pattern: "blocks", zoom: 1.3 },
  "2048": { a: "#FFC93C", b: "#E8590C", deep: "#22140A", pattern: "blocks", zoom: 1.3 },
  memory: { a: "#5AC8FA", b: "#6D3BE8", deep: "#05182A", pattern: "halftone", zoom: 1.32 },
  slide: { a: "#C084FC", b: "#3B34D9", deep: "#190828", pattern: "grid", zoom: 1.34 },
  empirestrikes: { a: "#FF7A45", b: "#0E8F82", deep: "#060F1C", pattern: "burst", zoom: 1.3 },
  idiomguess: { a: "#FF6B35", b: "#B5179E", deep: "#200E07", pattern: "grid", zoom: 1.3 },
  typingspeed: { a: "#38BDF8", b: "#4B3BD8", deep: "#05132A", pattern: "stripe", zoom: 1.3 },
  hextris: { a: "#FF6B6B", b: "#7C3AED", deep: "#200709", pattern: "diamond", zoom: 1.3 },
  trexrun: { a: "#3DDC84", b: "#0E8FA8", deep: "#12121A", pattern: "stripe", zoom: 1.3 },
};

/* ------------------------------------------------------------------ *
 * 降噪：把上面那套高饱和色压成同一支暗调
 * ------------------------------------------------------------------ */

/** 每个色位允许的饱和度上限（%）与亮度基准（%）。 */
const TONE = {
  /* 主光：暗到不发光，但仍带得住色相 —— 96px 缩略图上还能看出「这张偏青」 */
  a: { s: 34, l: 32 },
  /* 副光：同色相再暗一档，只负责给画面一点体积 */
  b: { s: 30, l: 17 },
  /* 暗部：近黑，留一丝色相把边压住 */
  deep: { s: 24, l: 9 },
} as const;

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const n = hex.replace("#", "");
  const full = n.length === 3 ? n.split("").map((c) => c + c).join("") : n;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s: s * 100, l: l * 100 };
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100;
  const ln = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const f = (n: number) => ln - sn * Math.min(ln, 1 - ln) * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

/**
 * 单色降噪：保住色相，砍掉饱和度，把亮度夹到统一基准附近。
 * 用原亮度做一点点偏移（最多 ±4%）而不是全部拉平，否则每张卡明度一模一样，
 * 排在一起像同一块底片复制了 65 次。
 */
function mute(hex: string, rule: { s: number; l: number }): string {
  const { h, s, l } = hexToHsl(hex);
  const drift = Math.max(-4, Math.min(4, (l - rule.l) * 0.18));
  return hslToHex(h, Math.min(s, rule.s), Math.max(4, rule.l + drift));
}

function muteLook(look: CoverLook): CoverLook {
  return {
    ...look,
    a: mute(look.a, TONE.a),
    b: mute(look.b, TONE.b),
    deep: mute(look.deep, TONE.deep),
  };
}

export const COVER_LOOKS: Record<MiniGameId, CoverLook> = Object.fromEntries(
  Object.entries(RAW_LOOKS).map(([id, look]) => [id, muteLook(look)]),
) as Record<MiniGameId, CoverLook>;

/** 兜底：万一某个新游戏忘了登记，用清单里的 accent 撑住，不至于渲染崩溃。 */
export function coverLook(id: MiniGameId, fallbackA: string, fallbackB: string, fallbackDeep: string): CoverLook {
  return (
    COVER_LOOKS[id] ?? {
      a: fallbackA,
      b: fallbackB,
      deep: fallbackDeep,
      pattern: "grid",
      zoom: 1.06,
    }
  );
}
