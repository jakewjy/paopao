/**
 * 《帝国反击 / Empire Strikes》—— 前后端共用的权威规则引擎。
 *
 * 机械移植自原游戏（/Users/zhangbixiademacbook/Downloads/empire-strikes）的
 * `src/rules.js` + `src/engine.js`，保持判定逻辑逐行等价：
 * - 10x8 六角格（odd-r 偏移）地图、22 个星系；
 * - 确定性随机数（mulberry32 等价，种子存于状态，可复盘）；
 * - 服务端权威：客户端只发 `EmpireAction`，服务端返回裁剪过战争迷雾的 `EmpireView`。
 *
 * 原版已修复的三个 bug 必须保留：
 * 1. 载体被后勤损耗 / 陨石风暴等直接掉耐久路径击毁时，随舰部队一同损失（sweepDead 兜底）；
 * 2. 「星火燎原」仅在恰好第 5 回合结束判定；
 * 3. 基地不能转移到帝国控制的星系。
 *
 * 与原版差异（契约要求）：去掉了 engine 状态里的 chat / chatSeq 字段——
 * 聊天走泡泡派对房间的 PartyChat；`empireStrikesView` 去掉原 view 的 seq / chat /
 * mods / cpIncome，仅保留契约声明的字段。
 */

/* ============================ 类型 ============================ */

export type EmpireSide = "empire" | "rebel";

export const EMPIRE_SIDE_LABEL: Record<EmpireSide, string> = {
  empire: "帝国",
  rebel: "反抗军",
};

export type EmpireUnitType =
  | "ISD"
  | "VSD"
  | "INT"
  | "TRN"
  | "ST"
  | "GAR"
  | "MC80"
  | "CRV"
  | "FTR"
  | "RTRN"
  | "CMD"
  | "MIL";

export type EmpireTerrain = "system" | "deep" | "nebula" | "asteroid";

export type EmpireHex = {
  q: number;
  r: number;
  key: string;
  t: EmpireTerrain;
  name?: string;
  en?: string;
  ind?: number;
};

export type EmpireUnitDef = {
  side: EmpireSide;
  name: string;
  short: string;
  cls: "space" | "ground";
  atk: number;
  def: number;
  hp: number;
  mv: number;
  cost: number;
  cap: number;
  scout?: number;
};

export type EmpireObjective = {
  id: "isd" | "attrition" | "hold" | "garrison" | "shipyard";
  name: string;
  text: string;
};

export type EmpireUnit = {
  id: number;
  side: EmpireSide;
  type: EmpireUnitType;
  hex: string;
  hp: number;
  carrier: number | null;
};

export type EmpireBattleRound = {
  rd: number;
  aDice: number;
  dDice: number;
  aRolls: number[];
  dRolls: number[];
  aHits: number;
  dHits: number;
  aLosses: number;
  dLosses: number;
};

export type EmpireGroundRound = {
  rd: number;
  aDice: number;
  dDice: number;
  aRolls: number[];
  dRolls: number[];
  aHits: number;
  dHits: number;
};

export type EmpireBattleReport = {
  id: number;
  hex: string;
  name: string;
  kind: "space" | "ground" | "space+ground" | "ground+ground";
  atk: EmpireSide;
  def: EmpireSide;
  rounds: EmpireBattleRound[];
  result: "" | "atk" | "def" | "draw";
  note: string;
  ground?: {
    rounds: EmpireGroundRound[];
    result: "" | "atk" | "def" | "draw";
  };
  losses?: Record<EmpireSide, number>;
};

export type EmpireLogEntry = {
  i: number;
  r: number;
  t: string;
  s: "all" | EmpireSide;
};

/** 事件 / 战况修正。mv 是全场修正，其余按阵营记。 */
export type EmpireSideMods = Partial<Record<EmpireSide, number>>;
export type EmpireMods = {
  mv: number;
  atk: EmpireSideMods;
  scout: EmpireSideMods;
  supply: EmpireSideMods;
};

export type EmpireActive = { side: EmpireSide; unitId: number; mp: number };

export type EmpireGameState = {
  v: number;
  seed: number;
  rng: number;
  round: number;
  phase: "setup" | "play" | "over";
  turn: EmpireSide;
  passed: Record<EmpireSide, boolean>;
  cp: Record<EmpireSide, number>;
  units: EmpireUnit[];
  nextId: number;
  control: Record<string, EmpireSide>;
  rebelBase: string | null;
  baseRevealed: boolean;
  baseUsed: boolean;
  objectives: EmpireObjective[];
  done: string[];
  active: EmpireActive | null;
  battle: EmpireBattleReport | null;
  battleSeq: number;
  log: EmpireLogEntry[];
  logSeq: number;
  winner: EmpireSide | "draw" | null;
  endReason: string;
  mods: EmpireMods;
  deck: string[];
  deckPos: number;
  stats: { kills: Record<EmpireSide, number>; isd: number; gar: number };
  createdAt: number;
  lastEvent?: string;
};

export type EmpireAction =
  | { t: "base"; hex: string }
  | { t: "relocate"; hex: string }
  | { t: "activate"; unit: number }
  | { t: "move"; to: string }
  | { t: "load"; unit: number }
  | { t: "unload"; unit: number }
  | { t: "assault" }
  | { t: "endAct" }
  | { t: "pass" }
  | { t: "concede" };

export type EmpireUnitView = {
  id: number;
  side: EmpireSide;
  type: EmpireUnitType;
  hex: string;
  hp: number;
  maxHp: number;
  carrier: number | null;
  cls: "space" | "ground";
};

export type EmpireView = {
  you: EmpireSide;
  phase: "setup" | "play" | "over";
  round: number;
  turn: EmpireSide;
  cp: Record<EmpireSide, number>;
  passed: Record<EmpireSide, boolean>;
  active: { side: EmpireSide; unitId: number; mp: number } | { side: EmpireSide } | null;
  units: EmpireUnitView[];
  control: Record<string, EmpireSide>;
  rebelBase: string | null;
  baseRevealed: boolean;
  baseUsed: boolean;
  objectives: EmpireObjective[] | null;
  done: string[];
  enemyDone: number;
  log: EmpireLogEntry[];
  battle: EmpireBattleReport | null;
  lastEvent: string | null;
  stats: EmpireGameState["stats"];
  winner: EmpireSide | "draw" | null;
  endReason: string;
  reachable: Record<string, number>;
  vis: string[];
  canAct: boolean;
  systemCounts: Record<EmpireSide, number>;
  maxRound: number;
};

/** 派对房间下发给单个玩家的视图（契约 §3，供 shared/party.ts 引用）。 */
export type EmpireRoomView = {
  you: EmpireSide;
  /** 已按 you 裁剪过战争迷雾的视图 */
  state: EmpireView;
};

/**
 * `EmpireGameState` 的别名：契约 §4 里服务端房间字段写作
 * `empireStrikes: EmpireStrikesState | null`，保留这个名字方便服务端直接引用。
 */
export type EmpireStrikesState = EmpireGameState;

/** 非法行动时抛出，`message` 沿用原版中文提示。 */
export class EmpireStrikesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmpireStrikesError";
  }
}

/* ============================ 静态规则数据 ============================ */

const COLS = 10;
const ROWS = 8;

const TERRAIN = {
  SYSTEM: "system",
  DEEP: "deep",
  NEBULA: "nebula",
  ASTEROID: "asteroid",
} as const;

// . 深空   s 星系   n 星云   a 小行星带   C 帝国首都   E 帝国要塞
const MAP_CHARS: readonly (readonly string[])[] = [
  [".", ".", "n", ".", "s", ".", "s", "C", ".", "a"],
  ["n", ".", ".", "a", ".", "s", ".", "E", "s", "."],
  [".", "s", ".", ".", "n", ".", "a", ".", ".", "s"],
  ["s", ".", "a", "s", ".", "s", ".", "n", ".", "."],
  [".", "n", "s", ".", ".", ".", "s", ".", "a", "s"],
  ["s", ".", ".", "s", ".", "n", ".", "s", ".", "."],
  [".", "s", ".", ".", "a", ".", "s", ".", "s", "."],
  ["n", ".", "s", ".", ".", "s", ".", "n", ".", "a"],
];

const HEX_NAMES: Record<string, { name: string; en: string; ind: number }> = {
  "4,0": { name: "奥德朗残骸", en: "Alderaan", ind: 1 },
  "6,0": { name: "巴库拉", en: "Bakura", ind: 2 },
  "7,0": { name: "科洛桑", en: "Coruscant", ind: 5 },
  "5,1": { name: "洛塔", en: "Lothal", ind: 1 },
  "7,1": { name: "库亚特", en: "Kuat", ind: 4 },
  "8,1": { name: "比斯", en: "Byss", ind: 2 },
  "1,2": { name: "尤塔帕", en: "Utapau", ind: 1 },
  "9,2": { name: "方多", en: "Fondor", ind: 4 },
  "0,3": { name: "达索米尔", en: "Dathomir", ind: 1 },
  "3,3": { name: "钱德里拉", en: "Chandrila", ind: 2 },
  "5,3": { name: "曼达洛", en: "Mandalore", ind: 2 },
  "2,4": { name: "塔图因", en: "Tatooine", ind: 1 },
  "6,4": { name: "蒙卡拉", en: "Mon Cala", ind: 3 },
  "9,4": { name: "纳尔沙达", en: "Nal Hutta", ind: 2 },
  "0,5": { name: "亚汶4", en: "Yavin 4", ind: 1 },
  "3,5": { name: "贝斯平", en: "Bespin", ind: 2 },
  "7,5": { name: "瑞洛思", en: "Ryloth", ind: 1 },
  "1,6": { name: "丹图因", en: "Dantooine", ind: 1 },
  "6,6": { name: "苏尔隆", en: "Sullust", ind: 3 },
  "8,6": { name: "卡希克", en: "Kashyyyk", ind: 2 },
  "2,7": { name: "霍斯", en: "Hoth", ind: 1 },
  "5,7": { name: "恩多", en: "Endor", ind: 1 },
};

const MAP_INTERNAL: EmpireHex[] = [];
export const EMPIRE_MAP_INDEX: Record<string, EmpireHex> = {};

for (let r = 0; r < ROWS; r++) {
  for (let q = 0; q < COLS; q++) {
    const c = MAP_CHARS[r][q];
    const t: EmpireTerrain =
      c === "n"
        ? TERRAIN.NEBULA
        : c === "a"
          ? TERRAIN.ASTEROID
          : c === "."
            ? TERRAIN.DEEP
            : TERRAIN.SYSTEM;
    const hex: EmpireHex = { q, r, key: `${q},${r}`, t };
    if (t === TERRAIN.SYSTEM) {
      const n = HEX_NAMES[hex.key] ?? { name: "无名星系", en: "", ind: 1 };
      hex.name = n.name;
      hex.en = n.en;
      hex.ind = n.ind;
    }
    MAP_INTERNAL.push(hex);
    EMPIRE_MAP_INDEX[hex.key] = hex;
  }
}

export const EMPIRE_MAP: readonly EmpireHex[] = MAP_INTERNAL;

const NB_EVEN: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];
const NB_ODD: readonly (readonly [number, number])[] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 1],
];

/** 六角格的 6 邻格（越界自动丢弃）。导出给测试 / 客户端寻路参考。 */
export function empireStrikesNeighbors(q: number, r: number): EmpireHex[] {
  const d = r % 2 === 0 ? NB_EVEN : NB_ODD;
  const out: EmpireHex[] = [];
  for (const [dq, dr] of d) {
    const nq = q + dq;
    const nr = r + dr;
    const h = EMPIRE_MAP_INDEX[`${nq},${nr}`];
    if (h) out.push(h);
  }
  return out;
}

const neighbors = empireStrikesNeighbors;

export const EMPIRE_UNITS: Record<EmpireUnitType, EmpireUnitDef> = {
  // 帝国
  ISD: { side: "empire", name: "歼星舰", short: "ISD", cls: "space", atk: 4, def: 4, hp: 5, mv: 2, cost: 3, cap: 2 },
  VSD: { side: "empire", name: "胜利级", short: "VSD", cls: "space", atk: 3, def: 3, hp: 3, mv: 3, cost: 2, cap: 0 },
  INT: { side: "empire", name: "拦截者", short: "INT", cls: "space", atk: 2, def: 1, hp: 2, mv: 4, cost: 1, cap: 0, scout: 2 },
  TRN: { side: "empire", name: "运输舰", short: "TRN", cls: "space", atk: 0, def: 1, hp: 2, mv: 3, cost: 1, cap: 2 },
  ST: { side: "empire", name: "冲锋队", short: "ST", cls: "ground", atk: 3, def: 3, hp: 3, mv: 1, cost: 1, cap: 0 },
  GAR: { side: "empire", name: "驻防军", short: "GAR", cls: "ground", atk: 1, def: 2, hp: 2, mv: 0, cost: 1, cap: 0 },
  // 反抗军
  MC80: { side: "rebel", name: "MC80 巡洋舰", short: "MC80", cls: "space", atk: 3, def: 4, hp: 5, mv: 2, cost: 3, cap: 2 },
  CRV: { side: "rebel", name: "护卫舰", short: "CRV", cls: "space", atk: 2, def: 2, hp: 3, mv: 3, cost: 2, cap: 0 },
  FTR: { side: "rebel", name: "战机中队", short: "FTR", cls: "space", atk: 2, def: 1, hp: 1, mv: 4, cost: 1, cap: 0, scout: 2 },
  RTRN: { side: "rebel", name: "运输舰", short: "TRN", cls: "space", atk: 0, def: 1, hp: 2, mv: 3, cost: 1, cap: 2 },
  CMD: { side: "rebel", name: "突击队", short: "CMD", cls: "ground", atk: 3, def: 2, hp: 2, mv: 1, cost: 1, cap: 0 },
  MIL: { side: "rebel", name: "民兵", short: "MIL", cls: "ground", atk: 1, def: 2, hp: 2, mv: 0, cost: 1, cap: 0 },
};

export const EMPIRE_TERRAIN_LABEL: Record<EmpireTerrain, string> = {
  system: "星系",
  deep: "深空",
  nebula: "星云",
  asteroid: "小行星带",
};

/* ---------------- 战略态势 ---------------- */

const EMPIRE_SYSTEMS: readonly string[] = ["7,0", "7,1", "8,1", "9,2", "5,1", "8,6", "9,4"];
const REBEL_SYSTEMS: readonly string[] = ["6,4", "6,6", "3,5", "0,3", "0,5", "1,6", "2,7", "5,7"];
export const EMPIRE_BASE_CANDIDATES: readonly string[] = ["0,3", "0,5", "1,6", "2,7", "5,7"]; // 达索米尔/亚汶4/丹图因/霍斯/恩多
const EMPIRE_HOME = "7,0";
const SULLUST = "6,6";
const KUAT = "7,1";
const FONDOR = "9,2";

// 补给源：帝国首都半径 6；库亚特/方多（需控制）半径 4。反抗军基地半径 5；苏尔隆（需控制）半径 4。
const SUPPLY: Record<EmpireSide, readonly { key: string; r: number; need: EmpireSide | null }[]> = {
  empire: [
    { key: EMPIRE_HOME, r: 6, need: null },
    { key: KUAT, r: 4, need: "empire" },
    { key: FONDOR, r: 4, need: "empire" },
  ],
  rebel: [
    { key: "BASE", r: 5, need: null },
    { key: SULLUST, r: 4, need: "rebel" },
  ],
};

const INITIAL_UNITS: readonly {
  side: EmpireSide;
  type: EmpireUnitType;
  hex: string;
  cargo?: readonly EmpireUnitType[];
}[] = [
  { side: "empire", type: "ISD", hex: "7,0", cargo: ["ST"] },
  { side: "empire", type: "VSD", hex: "7,0" },
  { side: "empire", type: "TRN", hex: "7,0" },
  { side: "empire", type: "INT", hex: "5,1" },
  { side: "empire", type: "INT", hex: "9,4" },
  { side: "empire", type: "VSD", hex: "8,1" },
  { side: "empire", type: "GAR", hex: "7,1" },
  { side: "empire", type: "GAR", hex: "9,2" },
  { side: "empire", type: "GAR", hex: "8,6" },

  { side: "rebel", type: "MC80", hex: "6,4", cargo: ["CMD"] },
  { side: "rebel", type: "CRV", hex: "6,4" },
  { side: "rebel", type: "FTR", hex: "6,4" },
  { side: "rebel", type: "CRV", hex: "6,6" },
  { side: "rebel", type: "RTRN", hex: "6,6" },
  { side: "rebel", type: "MIL", hex: "6,6" },
];

// 基地驻军（选定基地后自动配置）
const BASE_GARRISON: readonly EmpireUnitType[] = ["MIL", "MIL", "FTR"];

// 每回合免费增援
const REINFORCE: Record<number, Partial<Record<EmpireSide, readonly EmpireUnitType[]>>> = {
  1: { empire: ["INT"], rebel: ["FTR"] },
  2: { empire: ["VSD"], rebel: ["CRV"] },
  3: { empire: ["ST", "GAR"], rebel: ["RTRN"] },
  4: { empire: ["ISD", "ST", "ST"], rebel: ["MC80"] }, // 帝国反击开始
  5: { empire: ["VSD", "INT"], rebel: ["CMD", "FTR"] },
  6: { empire: ["ISD"], rebel: ["CRV"] },
  7: { empire: ["INT", "INT", "RTRN"], rebel: ["MC80"] },
  8: { empire: ["ISD", "ST"], rebel: ["FTR", "FTR"] },
  9: { empire: ["VSD", "GAR"], rebel: ["CMD"] },
  10: { empire: ["ISD"], rebel: ["MIL"] },
};

const CP_INCOME: Record<EmpireSide, (round: number) => number> = {
  empire: (r) => (r >= 7 ? 7 : r >= 4 ? 6 : 4),
  rebel: (r) => (r >= 5 ? 6 : 5),
};
const CP_CAP = 8;
export const EMPIRE_MAX_ROUND = 10;
/** 客户端 SVG 排版参考（六角格外接圆半径）。 */
export const EMPIRE_HEX_SIZE = 40;

/* ---------------- 反抗军任务 ---------------- */

export const EMPIRE_OBJECTIVES: readonly EmpireObjective[] = [
  { id: "isd", name: "斩首行动", text: "摧毁 1 艘帝国歼星舰（ISD）" },
  { id: "attrition", name: "消耗战", text: "累计摧毁 6 个帝国单位" },
  { id: "hold", name: "星火燎原", text: "第 5 回合结束时控制至少 10 个星系" },
  { id: "garrison", name: "解放据点", text: "摧毁 2 支帝国驻防军（GAR）" },
  { id: "shipyard", name: "断其筋骨", text: "在回合结束时占领库亚特或方多" },
];

/* ---------------- 事件卡 ---------------- */

type EmpireEventFx =
  | { k: "unit"; side: EmpireSide; type: EmpireUnitType; n: number; at: "home" }
  | { k: "cp"; side: EmpireSide | "both"; n: number; other?: EmpireSide; otherN?: number }
  | { k: "mod"; name: "mv" | "scout" | "supply"; side?: EmpireSide; v: number }
  | { k: "repair" }
  | { k: "storm" };

type EmpireEvent = { id: string; name: string; text: string; fx: EmpireEventFx };

const EVENTS: readonly EmpireEvent[] = [
  { id: "e1", name: "帝国增援", text: "帝国在科洛桑免费获得 1 艘拦截者。", fx: { k: "unit", side: "empire", type: "INT", n: 1, at: "home" } },
  { id: "e2", name: "义军补给", text: "反抗军在秘密基地免费获得 1 支突击队。", fx: { k: "unit", side: "rebel", type: "CMD", n: 1, at: "home" } },
  { id: "e3", name: "超空间干扰", text: "本回合所有单位机动 -1（最低 1）。", fx: { k: "mod", name: "mv", v: -1 } },
  { id: "e4", name: "帝国侦察网", text: "帝国本回合侦察半径 +1。", fx: { k: "mod", name: "scout", side: "empire", v: 1 } },
  { id: "e5", name: "义军广播", text: "反抗军 +2 指挥点。", fx: { k: "cp", side: "rebel", n: 2 } },
  { id: "e6", name: "帝国戒严", text: "帝国 +2 指挥点。", fx: { k: "cp", side: "empire", n: 2 } },
  { id: "e7", name: "叛逃潮", text: "帝国 -1 指挥点，反抗军 +1 指挥点。", fx: { k: "cp", side: "rebel", n: 1, other: "empire", otherN: -1 } },
  { id: "e8", name: "舰队整备", text: "双方各修复 1 点耐久（选受损最重的单位）。", fx: { k: "repair" } },
  { id: "e9", name: "陨石风暴", text: "随机一个星云格内的所有单位受到 1 点伤害。", fx: { k: "storm" } },
  { id: "e10", name: "帝国反击令", text: "帝国立即获得 1 次免费激活（+1 指挥点）。", fx: { k: "cp", side: "empire", n: 1 } },
  { id: "e11", name: "走私航线", text: "反抗军本回合补给半径 +2。", fx: { k: "mod", name: "supply", side: "rebel", v: 2 } },
  { id: "e12", name: "战备警报", text: "双方各 +1 指挥点。", fx: { k: "cp", side: "both", n: 1 } },
];
const EVENTS_BY_ID: Record<string, EmpireEvent> = Object.fromEntries(EVENTS.map((e) => [e.id, e]));

/* ============================ 随机数（mulberry32 等价） ============================ */

function rand(st: EmpireGameState): number {
  st.rng = (st.rng + 0x6d2b79f5) | 0;
  let t = st.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function d6(st: EmpireGameState): number {
  return 1 + Math.floor(rand(st) * 6);
}

function shuffle<T>(st: EmpireGameState, arr: readonly T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand(st) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ============================ 基础查询 ============================ */

const SIDES: readonly EmpireSide[] = ["empire", "rebel"];
const other = (s: EmpireSide): EmpireSide => (s === "empire" ? "rebel" : "empire");
const def = (t: EmpireUnitType): EmpireUnitDef => EMPIRE_UNITS[t];
const at = (key: string): EmpireHex => EMPIRE_MAP_INDEX[key];

function emptyMods(): EmpireMods {
  return { mv: 0, atk: {}, scout: {}, supply: {} };
}

function unitsAt(st: EmpireGameState, key: string, side?: EmpireSide, cls?: "space" | "ground"): EmpireUnit[] {
  return st.units.filter(
    (u) => u.hex === key && u.hp > 0 && (!side || u.side === side) && (!cls || def(u.type).cls === cls),
  );
}
const spaceAt = (st: EmpireGameState, key: string, side?: EmpireSide): EmpireUnit[] =>
  unitsAt(st, key, side, "space");
const groundAt = (st: EmpireGameState, key: string, side?: EmpireSide): EmpireUnit[] =>
  unitsAt(st, key, side, "ground").filter((u) => !u.carrier);
const loadedOn = (st: EmpireGameState, id: number): EmpireUnit[] =>
  st.units.filter((u) => u.carrier === id && u.hp > 0);

const MAX_LOG = 500;

function log(st: EmpireGameState, text: string, side: "all" | EmpireSide = "all"): void {
  st.log.push({ i: ++st.logSeq, r: st.round, t: text, s: side });
  if (st.log.length > MAX_LOG) st.log.shift();
}

function addUnit(
  st: EmpireGameState,
  side: EmpireSide,
  type: EmpireUnitType,
  hex: string,
  opts: { hp?: number; carrier?: number | null } = {},
): EmpireUnit {
  const u: EmpireUnit = {
    id: st.nextId++,
    side,
    type,
    hex,
    hp: opts.hp ?? def(type).hp,
    carrier: opts.carrier ?? null,
  };
  st.units.push(u);
  return u;
}

function killUnit(st: EmpireGameState, u: EmpireUnit, killer: EmpireSide | null): void {
  u.hp = 0;
  if (killer) {
    st.stats.kills[killer] = (st.stats.kills[killer] || 0) + 1;
    if (killer === "rebel") {
      if (u.type === "ISD") st.stats.isd++;
      if (u.type === "GAR") st.stats.gar++;
    }
  }
  for (const c of loadedOn(st, u.id)) killUnit(st, c, killer);
}

function sweepDead(st: EmpireGameState): void {
  st.units = st.units.filter((u) => u.hp > 0);
  // 搭载规则：载体被击毁时，随舰的地面部队一同损失（战斗结算由 killUnit 处理，
  // 这里兜住后勤损耗 / 陨石风暴等直接掉耐久的路径，避免留下「孤儿搭载单位」）。
  for (let i = 0; i < 8; i++) {
    const alive = new Set(st.units.map((u) => u.id));
    const orphans = st.units.filter((u) => u.carrier != null && !alive.has(u.carrier));
    if (!orphans.length) break;
    for (const u of orphans) u.hp = 0;
    st.units = st.units.filter((u) => u.hp > 0);
  }
}

function homeHex(st: EmpireGameState, side: EmpireSide): string | null {
  return side === "empire" ? EMPIRE_HOME : st.rebelBase;
}

function countSystems(st: EmpireGameState, side: EmpireSide): number {
  let n = 0;
  for (const h of EMPIRE_MAP) if (h.t === TERRAIN.SYSTEM && st.control[h.key] === side) n++;
  return n;
}

/* ============================ 建局 ============================ */

/** 开一个新战役。`seed` 省略时用当前时间；种子存于状态，可复盘。 */
export function createEmpireStrikesGame(seed?: number): EmpireGameState {
  const seedValue = (seed ?? Date.now()) >>> 0;
  const st: EmpireGameState = {
    v: 1,
    seed: seedValue,
    rng: seedValue || 7,
    round: 1,
    phase: "setup",
    turn: "empire",
    passed: { empire: false, rebel: false },
    cp: { empire: 0, rebel: 0 },
    units: [],
    nextId: 1,
    control: {},
    rebelBase: null,
    baseRevealed: false,
    baseUsed: false,
    objectives: [],
    done: [],
    active: null,
    battle: null,
    battleSeq: 0,
    log: [],
    logSeq: 0,
    winner: null,
    endReason: "",
    mods: emptyMods(),
    deck: [],
    deckPos: 0,
    stats: { kills: { empire: 0, rebel: 0 }, isd: 0, gar: 0 },
    createdAt: Date.now(),
  };
  for (const k of EMPIRE_SYSTEMS) st.control[k] = "empire";
  for (const k of REBEL_SYSTEMS) st.control[k] = "rebel";
  for (const u of INITIAL_UNITS) {
    const ship = addUnit(st, u.side, u.type, u.hex);
    for (const t of u.cargo ?? []) addUnit(st, u.side, t, u.hex, { carrier: ship.id });
  }
  // 任务：随机抽 3 张，保证至少包含一项“可积累型”任务
  const pool: EmpireObjective["id"][] = EMPIRE_OBJECTIVES.map((o) => o.id);
  const must: EmpireObjective["id"] = st.rng % 2 === 0 ? "attrition" : "garrison";
  const rest = shuffle(st, pool.filter((x) => x !== must));
  const picked = [must, rest[0], rest[1]];
  st.objectives = EMPIRE_OBJECTIVES.filter((o) => picked.includes(o.id));
  st.deck = shuffle(
    st,
    EVENTS.map((e) => e.id),
  );
  log(st, "战役开始：帝国主力正在集结，反抗军已夺取外环星区。", "all");
  return st;
}

/* ============================ 回合流程 ============================ */

function startRound(st: EmpireGameState): void {
  st.mods = emptyMods();
  for (const s of SIDES) {
    st.cp[s] = Math.min(CP_CAP, st.cp[s] + CP_INCOME[s](st.round));
  }
  const rf = REINFORCE[st.round] ?? {};
  for (const s of SIDES) {
    const home = homeHex(st, s);
    const types = rf[s] ?? [];
    for (const t of types) {
      if (!home) continue;
      addUnit(st, s, t, home);
    }
    if (types.length) {
      const list = types.map((t) => def(t).name).join("、");
      log(
        st,
        s === "rebel"
          ? `反抗军获得增援：${list}（秘密基地）。`
          : `帝国获得增援：${list}（科洛桑）。`,
        "all",
      );
    }
  }
  st.passed = { empire: false, rebel: false };
  st.turn = "empire";
  st.active = null;
  drawEvent(st);
  log(st, `—— 第 ${st.round} 回合开始（帝国 ${st.cp.empire} CP / 反抗军 ${st.cp.rebel} CP） ——`, "all");
  normalizeTurn(st);
}

function drawEvent(st: EmpireGameState): void {
  if (st.deckPos >= st.deck.length) {
    st.deck = shuffle(
      st,
      EVENTS.map((e) => e.id),
    );
    st.deckPos = 0;
  }
  const ev = EVENTS_BY_ID[st.deck[st.deckPos++]];
  st.lastEvent = ev.id;
  log(st, `【事件】${ev.name}：${ev.text}`, "all");
  applyEvent(st, ev);
}

function applyEvent(st: EmpireGameState, ev: EmpireEvent): void {
  const fx = ev.fx;
  switch (fx.k) {
    case "unit": {
      const home = homeHex(st, fx.side);
      if (!home) break;
      for (let i = 0; i < (fx.n || 1); i++) addUnit(st, fx.side, fx.type, home);
      break;
    }
    case "cp": {
      const sides: readonly EmpireSide[] = fx.side === "both" ? SIDES : [fx.side];
      for (const s of sides) st.cp[s] = Math.min(CP_CAP, Math.max(0, st.cp[s] + (fx.n || 0)));
      if (fx.other) st.cp[fx.other] = Math.min(CP_CAP, Math.max(0, st.cp[fx.other] + (fx.otherN || 0)));
      break;
    }
    case "mod": {
      if (fx.side) {
        const bucket: EmpireSideMods =
          fx.name === "scout" ? st.mods.scout : fx.name === "supply" ? st.mods.supply : st.mods.atk;
        bucket[fx.side] = (bucket[fx.side] ?? 0) + fx.v;
      } else if (fx.name === "mv") {
        st.mods.mv = (Number(st.mods.mv) || 0) + fx.v;
      }
      break;
    }
    case "repair": {
      for (const s of SIDES) {
        const dmg = st.units
          .filter((u) => u.side === s && u.hp < def(u.type).hp)
          .sort((a, b) => a.hp - def(a.type).hp - (b.hp - def(b.type).hp));
        if (dmg.length) dmg[0].hp++;
      }
      break;
    }
    case "storm": {
      const nebs = EMPIRE_MAP.filter((h) => h.t === TERRAIN.NEBULA && unitsAt(st, h.key).length);
      if (nebs.length) {
        const h = nebs[Math.floor(rand(st) * nebs.length)];
        for (const u of unitsAt(st, h.key)) u.hp--;
        log(st, `陨石风暴袭击了 ${h.name || h.key} 处的舰队。`, "all");
        sweepDead(st);
      }
      break;
    }
    default:
      break;
  }
}

function normalizeTurn(st: EmpireGameState): void {
  if (st.phase !== "play") return;
  for (const s of SIDES) {
    if (!st.passed[s] && st.cp[s] < 1) {
      st.passed[s] = true;
      log(st, `${EMPIRE_SIDE_LABEL[s]}指挥点耗尽，本回合停止行动。`, "all");
    }
  }
  if (st.passed.empire && st.passed.rebel) {
    endRound(st);
    return;
  }
  let guard = 0;
  while (st.passed[st.turn] && guard++ < 4) st.turn = other(st.turn);
}

/** 单独包一层，避免 TS 对同一个属性跨函数调用做过度收窄。 */
function isOver(st: EmpireGameState): boolean {
  return st.phase === "over";
}

function endRound(st: EmpireGameState): void {
  st.active = null;
  st.battle = null;
  logistics(st);
  if (isOver(st)) return;
  checkObjectives(st);
  checkVictory(st);
  if (isOver(st)) return;
  if (st.round >= EMPIRE_MAX_ROUND) {
    finalScore(st);
    return;
  }
  st.round++;
  startRound(st);
}

function logistics(st: EmpireGameState): void {
  // 1) 占领判定：星系内只有一方单位 → 该方控制
  for (const h of EMPIRE_MAP) {
    if (h.t !== TERRAIN.SYSTEM) continue;
    const us = unitsAt(st, h.key);
    if (!us.length) continue;
    const sides = new Set(us.map((u) => u.side));
    if (sides.size === 1) {
      const s = [...sides][0];
      if (st.control[h.key] !== s) {
        st.control[h.key] = s;
        log(st, `${EMPIRE_SIDE_LABEL[s]}控制了 ${h.name}。`, "all");
        if (h.key === st.rebelBase) {
          checkVictory(st);
          if (st.phase === "over") return;
        }
      }
    }
  }
  // 2) 补给判定
  for (const s of SIDES) {
    const dist = supplyField(st, s);
    const list = st.units.filter((u) => u.side === s && u.hp > 0);
    for (const u of list) {
      if (dist[u.hex] === undefined) {
        u.hp--;
        if (u.hp <= 0) log(st, `${EMPIRE_SIDE_LABEL[s]}的 ${def(u.type).name} 因断补给而损失。`, "all");
        else
          log(
            st,
            `${EMPIRE_SIDE_LABEL[s]}的 ${def(u.type).name} 断补给，损失 1 点耐久。`,
            s === "empire" ? "empire" : "rebel",
          );
      }
    }
    sweepDead(st);
  }
  // 3) 基地暴露判定
  checkReveal(st);
}

function supplyField(st: EmpireGameState, side: EmpireSide): Record<string, number> {
  const dist: Record<string, number> = {};
  const queue: [string, number, number][] = [];
  const bonus = st.mods.supply[side] ?? 0;
  for (const src of SUPPLY[side]) {
    const key = src.key === "BASE" ? st.rebelBase : src.key;
    if (!key) continue;
    if (src.need && st.control[key] !== src.need) continue;
    if (spaceAt(st, key, other(side)).length) continue; // 补给源被封锁
    const radius = src.r + bonus;
    if (dist[key] === undefined || dist[key] > 0) {
      dist[key] = 0;
      queue.push([key, 0, radius]);
    }
  }
  // 允许以己方控制的星系为中继（半径限制更宽）
  for (const h of EMPIRE_MAP) {
    if (h.t === TERRAIN.SYSTEM && st.control[h.key] === side && !spaceAt(st, h.key, other(side)).length) {
      if (dist[h.key] === undefined) {
        dist[h.key] = 0;
        queue.push([h.key, 0, 4 + bonus]);
      }
    }
  }
  while (queue.length) {
    const item = queue.shift();
    if (!item) break;
    const [key, d, lim] = item;
    if (d >= lim) continue;
    const h = at(key);
    for (const n of neighbors(h.q, h.r)) {
      if (spaceAt(st, n.key, other(side)).length) continue;
      const nd = d + 1;
      if (dist[n.key] === undefined || dist[n.key] > nd) {
        dist[n.key] = nd;
        queue.push([n.key, nd, lim]);
      }
    }
  }
  return dist;
}

function checkReveal(st: EmpireGameState): void {
  if (!st.rebelBase || st.baseRevealed) return;
  const base = at(st.rebelBase);
  for (const u of st.units) {
    if (u.side !== "empire") continue;
    const h = at(u.hex);
    const d = hexDist(h, base);
    if (d <= 1) {
      st.baseRevealed = true;
      log(st, `帝国侦察到反抗军秘密基地的位置：${base.name}！`, "all");
      return;
    }
  }
}

function hexDist(a: EmpireHex, b: EmpireHex): number {
  // 地图小，直接 BFS 步数
  const seen: Record<string, number> = { [a.key]: 0 };
  let frontier: EmpireHex[] = [a];
  let d = 0;
  while (frontier.length && d < 20) {
    const next: EmpireHex[] = [];
    for (const h of frontier) {
      if (h.key === b.key) return d;
      for (const n of neighbors(h.q, h.r)) {
        if (seen[n.key] === undefined) {
          seen[n.key] = d + 1;
          next.push(n);
        }
      }
    }
    frontier = next;
    d++;
  }
  return 99;
}

function checkObjectives(st: EmpireGameState): void {
  for (const o of st.objectives) {
    if (st.done.includes(o.id)) continue;
    let ok = false;
    switch (o.id) {
      case "isd":
        ok = st.stats.isd >= 1;
        break;
      case "attrition":
        ok = st.stats.kills.rebel >= 6;
        break;
      case "garrison":
        ok = st.stats.gar >= 2;
        break;
      case "hold":
        ok = st.round === 5 && countSystems(st, "rebel") >= 10;
        break;
      case "shipyard":
        ok = st.control[KUAT] === "rebel" || st.control[FONDOR] === "rebel";
        break;
      default:
        break;
    }
    if (ok) {
      st.done.push(o.id);
      log(st, `【任务完成】${o.name}：${o.text}（${st.done.length}/3）`, "all");
    }
  }
}

function checkVictory(st: EmpireGameState): void {
  if (st.phase === "over") return;
  if (st.rebelBase && st.control[st.rebelBase] === "empire") {
    finish(st, "empire", "反抗军秘密基地被帝国攻陷。");
    return;
  }
  if (st.done.length >= 3) {
    finish(st, "rebel", "反抗军完成 3 项战略任务，帝国统治动摇。");
  }
}

function finalScore(st: EmpireGameState): void {
  const sys = countSystems(st, "empire");
  if (st.done.length >= 3) return finish(st, "rebel", "反抗军完成 3 项战略任务。");
  if (sys >= 12) return finish(st, "empire", `帝国控制 ${sys} 个星系，全面戒严生效。`);
  finish(
    st,
    "draw",
    `10 回合结束：帝国控制 ${sys} 个星系，反抗军完成 ${st.done.length} 项任务，战局陷入僵持。`,
  );
}

function finish(st: EmpireGameState, winner: EmpireSide | "draw", reason: string): void {
  st.phase = "over";
  st.winner = winner;
  st.endReason = reason;
  log(
    st,
    winner === "draw" ? `【战役结束】${reason}` : `【战役结束】${EMPIRE_SIDE_LABEL[winner]}胜利：${reason}`,
    "all",
  );
}

/* ============================ 行动 ============================ */

const MOVECOST: Record<EmpireTerrain, number> = { system: 1, deep: 1, asteroid: 2, nebula: 2 };

/** 施加一个行动（原地修改状态）。非法行动抛 `EmpireStrikesError`。 */
export function applyEmpireStrikesAction(st: EmpireGameState, side: EmpireSide, action: EmpireAction): void {
  if (!SIDES.includes(side)) throw new EmpireStrikesError("未知阵营");
  if (st.phase === "over") throw new EmpireStrikesError("战役已结束");
  if (action.t === "concede") {
    if (st.phase === "setup") throw new EmpireStrikesError("尚未开局");
    finish(st, other(side), `${EMPIRE_SIDE_LABEL[side]}宣布投降。`);
    return;
  }
  if (st.phase === "setup") {
    if (action.t !== "base") throw new EmpireStrikesError("请先选择秘密基地");
    if (side !== "rebel") throw new EmpireStrikesError("只有反抗军选择基地");
    setupBase(st, action.hex);
    return;
  }
  if (st.turn !== side) throw new EmpireStrikesError("现在不是你的行动回合");
  if (st.active && st.active.side === side) {
    // 激活中只允许激活内行动
    if (!isActivationAction(action.t)) throw new EmpireStrikesError("请先结束当前激活");
  }

  switch (action.t) {
    case "relocate":
      return doRelocate(st, side, action.hex);
    case "activate":
      return doActivate(st, side, action.unit);
    case "move":
      return doMove(st, side, action.to);
    case "load":
      return doLoad(st, side, action.unit);
    case "unload":
      return doUnload(st, side, action.unit);
    case "assault":
      return doAssault(st, side);
    case "endAct":
      return doEndAct(st, side);
    case "pass":
      return doPass(st, side);
    default:
      throw new EmpireStrikesError("未知行动");
  }
}

function isActivationAction(t: EmpireAction["t"]): boolean {
  return t === "move" || t === "load" || t === "unload" || t === "endAct" || t === "relocate";
}

function setupBase(st: EmpireGameState, hex: string): void {
  if (!EMPIRE_BASE_CANDIDATES.includes(hex)) throw new EmpireStrikesError("该星系不是候选基地");
  st.rebelBase = hex;
  for (const t of BASE_GARRISON) addUnit(st, "rebel", t, hex);
  st.phase = "play";
  log(st, `反抗军将秘密基地设于外环某处（${EMPIRE_BASE_CANDIDATES.length} 个候选星系之一）。`, "all");
  startRound(st);
}

function doRelocate(st: EmpireGameState, side: EmpireSide, hex: string): void {
  if (side !== "rebel") throw new EmpireStrikesError("只有反抗军可以转移基地");
  if (st.baseRevealed) throw new EmpireStrikesError("基地已暴露，无法转移");
  if (st.baseUsed) throw new EmpireStrikesError("每局只能转移一次");
  if (!EMPIRE_BASE_CANDIDATES.includes(hex) || hex === st.rebelBase)
    throw new EmpireStrikesError("目标星系无效");
  if (st.control[hex] === "empire") throw new EmpireStrikesError("不能把基地转移到帝国控制的星系");
  if (st.cp.rebel < 3) throw new EmpireStrikesError("转移基地需要 3 指挥点");
  st.cp.rebel -= 3;
  st.baseUsed = true;
  const old = st.rebelBase;
  st.rebelBase = hex;
  for (const u of st.units.filter((u) => u.hex === old && u.side === "rebel")) u.hex = hex;
  st.active = null;
  log(st, "反抗军秘密基地完成转移，帝国情报落空。", "all");
  st.turn = other(side);
  normalizeTurn(st);
}

function doActivate(st: EmpireGameState, side: EmpireSide, unitId: number): void {
  const u = st.units.find((x) => x.id === unitId && x.side === side && x.hp > 0);
  if (!u) throw new EmpireStrikesError("单位不存在");
  if (def(u.type).cls !== "space") throw new EmpireStrikesError("只有舰队可以激活（地面部队需搭载）");
  if (st.cp[side] < 1) throw new EmpireStrikesError("指挥点不足");
  st.cp[side] -= 1;
  const mv = Math.max(1, def(u.type).mv + (Number(st.mods.mv) || 0));
  st.active = { side, unitId: u.id, mp: mv };
  log(st, `${EMPIRE_SIDE_LABEL[side]}激活 ${def(u.type).name}（${at(u.hex).name || "深空"}），机动 ${mv}。`, side);
}

function costField(st: EmpireGameState, unit: EmpireUnit): { dist: Record<string, number>; prev: Record<string, string> } {
  const active = st.active;
  if (!active) return { dist: {}, prev: {} };
  const mp = active.mp;
  const dist: Record<string, number> = { [unit.hex]: 0 };
  const prev: Record<string, string> = {};
  const pq: [number, string][] = [[0, unit.hex]];
  while (pq.length) {
    pq.sort((a, b) => a[0] - b[0]);
    const item = pq.shift();
    if (!item) break;
    const [c, key] = item;
    if (c > dist[key]) continue;
    const h = at(key);
    for (const n of neighbors(h.q, h.r)) {
      const nc = c + MOVECOST[n.t];
      if (nc > mp) continue;
      if (dist[n.key] !== undefined && dist[n.key] <= nc) continue;
      dist[n.key] = nc;
      prev[n.key] = key;
      if (spaceAt(st, n.key, other(unit.side)).length) continue; // 敌舰拦截：可到达但不可穿越
      pq.push([nc, n.key]);
    }
  }
  return { dist, prev };
}

function reachable(st: EmpireGameState, unitId: number): Record<string, number> {
  const u = st.units.find((x) => x.id === unitId && x.hp > 0);
  if (!u || !st.active || st.active.unitId !== u.id) return {};
  const { dist } = costField(st, u);
  const out: Record<string, number> = {};
  for (const k of Object.keys(dist)) if (k !== u.hex) out[k] = dist[k];
  return out;
}

/** 某个已激活单位当前可达的格子及剩余机动消耗。 */
export function empireStrikesReachable(st: EmpireGameState, unitId: number): Record<string, number> {
  return reachable(st, unitId);
}

function route(st: EmpireGameState, unit: EmpireUnit, to: string): string[] | null {
  const { dist, prev } = costField(st, unit);
  if (dist[to] === undefined) return null;
  const path: string[] = [];
  let cur = to;
  let guard = 0;
  while (cur !== unit.hex && guard++ < 20) {
    path.unshift(cur);
    const next: string | undefined = prev[cur];
    if (next === undefined) return null;
    cur = next;
  }
  return path;
}

function doMove(st: EmpireGameState, side: EmpireSide, to: string): void {
  const active = st.active;
  if (!active || active.side !== side) throw new EmpireStrikesError("没有进行中的激活");
  const u = st.units.find((x) => x.id === active.unitId);
  if (!u) throw new EmpireStrikesError("没有进行中的激活");
  if (!at(to)) throw new EmpireStrikesError("目标格无效");
  const path = route(st, u, to);
  if (!path || !path.length) throw new EmpireStrikesError("目标不可达（机动点不足，或被敌舰拦截）");
  for (const step of path) {
    if (!st.active) break;
    doStep(st, side, step);
    if (!st.active) break; // 旗舰被击毁
    if (st.battle) break; // 途中发生交战，本回合停在战场
  }
}

function doStep(st: EmpireGameState, side: EmpireSide, to: string): void {
  const active = st.active;
  if (!active || active.side !== side) throw new EmpireStrikesError("没有进行中的激活");
  const u = st.units.find((x) => x.id === active.unitId);
  if (!u) throw new EmpireStrikesError("没有进行中的激活");
  const h = at(u.hex);
  const dest = at(to);
  if (!dest) throw new EmpireStrikesError("目标格无效");
  const isNb = neighbors(h.q, h.r).some((n) => n.key === to);
  if (!isNb) throw new EmpireStrikesError("只能移动到相邻格");
  const cost = MOVECOST[dest.t];
  if (active.mp < cost) throw new EmpireStrikesError("机动点不足");

  const origin = u.hex;
  active.mp -= cost;
  st.battle = null;
  for (const x of [u, ...loadedOn(st, u.id)]) x.hex = to;

  log(st, `${def(u.type).name} 移动至 ${dest.name || "深空"}。`, u.side);

  const enemySpace = spaceAt(st, to, other(side));
  if (enemySpace.length) {
    resolveBattle(st, side, to, origin);
  } else {
    const enemyGround = groundAt(st, to, other(side));
    if (enemyGround.length) {
      const landing = loadedOn(st, u.id).filter((c) => def(c.type).cls === "ground");
      if (landing.length) doLandingBattle(st, side, to, origin);
      else log(st, `轨道被敌军地面部队锁死，需要搭载地面部队才能夺取 ${dest.name}。`, side);
    }
  }
  sweepDead(st);
  const current = st.active;
  if (current && !st.units.some((x) => x.id === current.unitId)) {
    st.active = null;
    if (st.phase === "play") {
      st.turn = other(side);
      normalizeTurn(st);
    }
  }
  checkReveal(st);
  checkVictory(st);
}

function doLoad(st: EmpireGameState, side: EmpireSide, groundId: number): void {
  const active = st.active;
  if (!active || active.side !== side) throw new EmpireStrikesError("没有进行中的激活");
  const ship = st.units.find((x) => x.id === active.unitId);
  if (!ship) throw new EmpireStrikesError("没有进行中的激活");
  const g = st.units.find((x) => x.id === groundId && x.side === side && x.hp > 0);
  if (!g) throw new EmpireStrikesError("地面部队不存在");
  if (g.carrier) throw new EmpireStrikesError("该部队已在舰上");
  if (g.hex !== ship.hex) throw new EmpireStrikesError("必须同格才能登舰");
  if (def(g.type).mv === 0) throw new EmpireStrikesError("驻防/民兵为固定单位，无法登舰");
  const cap = def(ship.type).cap;
  const cur = loadedOn(st, ship.id).reduce((n, c) => n + (def(c.type).cls === "ground" ? 1 : 0), 0);
  if (cur >= cap) throw new EmpireStrikesError("运输容量已满");
  g.carrier = ship.id;
  log(st, `${def(g.type).name} 登上 ${def(ship.type).name}。`, side);
}

function doUnload(st: EmpireGameState, side: EmpireSide, groundId: number): void {
  const active = st.active;
  if (!active || active.side !== side) throw new EmpireStrikesError("没有进行中的激活");
  const ship = st.units.find((x) => x.id === active.unitId);
  if (!ship) throw new EmpireStrikesError("没有进行中的激活");
  const g = st.units.find((x) => x.id === groundId && x.carrier === ship.id && x.hp > 0);
  if (!g) throw new EmpireStrikesError("没有该搭载单位");
  g.carrier = null;
  g.hex = ship.hex;
  log(st, `${def(g.type).name} 在 ${at(ship.hex).name || "深空"} 着陆。`, side);
}

function doAssault(st: EmpireGameState, side: EmpireSide): void {
  const active = st.active;
  if (!active || active.side !== side) throw new EmpireStrikesError("没有进行中的激活");
  const ship = st.units.find((x) => x.id === active.unitId);
  if (!ship) throw new EmpireStrikesError("没有进行中的激活");
  const hex = ship.hex;
  if (spaceAt(st, hex, other(side)).length) throw new EmpireStrikesError("敌军舰队仍在轨道，无法登陆");
  const enemyGround = groundAt(st, hex, other(side));
  if (!enemyGround.length) throw new EmpireStrikesError("该星系没有敌军地面部队");
  const landing = loadedOn(st, ship.id).filter((c) => def(c.type).cls === "ground");
  if (!landing.length) throw new EmpireStrikesError("没有可用的登陆部队");
  for (const g of landing) g.carrier = null;
  doLandingBattle(st, side, hex, hex);
  sweepDead(st);
  checkVictory(st);
}

function doEndAct(st: EmpireGameState, side: EmpireSide): void {
  if (!st.active || st.active.side !== side) throw new EmpireStrikesError("没有进行中的激活");
  st.active = null;
  st.turn = other(side);
  normalizeTurn(st);
}

function doPass(st: EmpireGameState, side: EmpireSide): void {
  if (st.active) throw new EmpireStrikesError("请先结束当前激活");
  st.passed[side] = true;
  log(st, `${EMPIRE_SIDE_LABEL[side]}结束本回合指挥。`, "all");
  st.turn = other(side);
  normalizeTurn(st);
}

/* ============================ 战斗 ============================ */

const TERRAIN_DEF: Record<EmpireTerrain, { def: number; atk: number }> = {
  nebula: { def: 2, atk: -1 },
  asteroid: { def: 2, atk: 0 },
  system: { def: 0, atk: 0 },
  deep: { def: 0, atk: 0 },
};

function supportDice(st: EmpireGameState, hex: string, side: EmpireSide): number {
  const h = at(hex);
  let n = 0;
  for (const nb of neighbors(h.q, h.r)) {
    if (spaceAt(st, nb.key, side).length) n++;
  }
  return Math.min(2, n);
}

function rollPool(st: EmpireGameState, n: number): { n: number; rolls: number[]; hits: number } {
  const rolls: number[] = [];
  let hits = 0;
  for (let i = 0; i < n; i++) {
    const d = d6(st);
    rolls.push(d);
    if (d >= 5) hits++;
  }
  return { n, rolls, hits };
}

function applyHits(st: EmpireGameState, units: EmpireUnit[], hits: number, killer: EmpireSide): void {
  for (let i = 0; i < hits; i++) {
    const alive = units.filter((u) => u.hp > 0);
    if (!alive.length) break;
    alive.sort((a, b) => b.hp - a.hp || a.id - b.id);
    alive[0].hp--;
    if (alive[0].hp <= 0) killUnit(st, alive[0], killer); // 记录战果 + 随舰部队陪葬
  }
}

function poolSum(units: readonly EmpireUnit[], key: "atk" | "def" | "hp"): number {
  return units.reduce((n, u) => n + def(u.type)[key], 0);
}

function resolveBattle(st: EmpireGameState, atkSide: EmpireSide, hex: string, origin: string): void {
  const defSide = other(atkSide);
  const h = at(hex);
  const terr = TERRAIN_DEF[h.t] ?? TERRAIN_DEF.deep;
  const rep: EmpireBattleReport = {
    id: ++st.battleSeq,
    hex,
    name: h.name || "深空",
    kind: "space",
    atk: atkSide,
    def: defSide,
    rounds: [],
    result: "",
    note: "",
    losses: { empire: 0, rebel: 0 },
  };
  log(
    st,
    `交战 | ${EMPIRE_SIDE_LABEL[atkSide]}舰队跃入 ${h.name || "深空"}，与${EMPIRE_SIDE_LABEL[defSide]}交战！`,
    "all",
  );

  for (let rd = 1; rd <= 3; rd++) {
    const atkU = spaceAt(st, hex, atkSide);
    const defU = spaceAt(st, hex, defSide);
    if (!atkU.length || !defU.length) break;
    const aDice = Math.max(
      0,
      Math.min(
        24,
        poolSum(atkU, "atk") + supportDice(st, hex, atkSide) + (st.mods.atk[atkSide] ?? 0) + terr.atk,
      ),
    );
    const dDice = Math.max(
      0,
      Math.min(24, poolSum(defU, "def") + supportDice(st, hex, defSide) + terr.def),
    );
    const ar = rollPool(st, aDice);
    const dr = rollPool(st, dDice);
    const before: Record<EmpireSide, number> = {
      empire: spaceAt(st, hex, "empire").length,
      rebel: spaceAt(st, hex, "rebel").length,
    };
    applyHits(st, atkU.slice(), dr.hits, defSide); // 攻方承受守方命中
    applyHits(st, defU.slice(), ar.hits, atkSide);
    sweepDead(st);
    rep.rounds.push({
      rd,
      aDice,
      dDice,
      aRolls: ar.rolls,
      dRolls: dr.rolls,
      aHits: ar.hits,
      dHits: dr.hits,
      aLosses: before[atkSide] - spaceAt(st, hex, atkSide).length,
      dLosses: before[defSide] - spaceAt(st, hex, defSide).length,
    });
    const aAlive = spaceAt(st, hex, atkSide).length;
    const dAlive = spaceAt(st, hex, defSide).length;
    if (!aAlive || !dAlive) break;
  }

  const aLeft = spaceAt(st, hex, atkSide);
  const dLeft = spaceAt(st, hex, defSide);
  if (!dLeft.length && aLeft.length) {
    rep.result = "atk";
    rep.note = `${EMPIRE_SIDE_LABEL[defSide]}舰队被歼灭。`;
    log(st, `交战 | ${EMPIRE_SIDE_LABEL[atkSide]}赢得轨道战，${EMPIRE_SIDE_LABEL[defSide]}舰队全灭。`, "all");
    // 地面战
    const dGround = groundAt(st, hex, defSide);
    // 汇总所有登陆部队
    const allLanding: EmpireUnit[] = [];
    for (const s of aLeft) allLanding.push(...loadedOn(st, s.id).filter((c) => def(c.type).cls === "ground"));
    if (dGround.length && allLanding.length) {
      for (const g of allLanding) g.carrier = null;
      groundBattle(st, atkSide, hex, rep);
    } else if (dGround.length) {
      rep.note += " 需登陆部队才能占领地表。";
    } else {
      st.control[hex] = atkSide;
      rep.note += " 星系已被占领。";
    }
  } else if (!aLeft.length) {
    rep.result = "def";
    rep.note = `${EMPIRE_SIDE_LABEL[atkSide]}舰队全灭。`;
    log(
      st,
      `交战 | ${EMPIRE_SIDE_LABEL[defSide]}守住了 ${h.name || "深空"}，${EMPIRE_SIDE_LABEL[atkSide]}舰队全灭。`,
      "all",
    );
  } else {
    rep.result = "draw";
    rep.note = `${EMPIRE_SIDE_LABEL[atkSide]}脱离接触，撤回 ${at(origin).name || "出发点"}。`;
    for (const s of aLeft) {
      s.hex = origin;
      for (const c of loadedOn(st, s.id)) c.hex = origin;
    }
    log(st, `交战 | 双方脱离接触，${EMPIRE_SIDE_LABEL[atkSide]}撤回 ${at(origin).name || "深空"}。`, "all");
  }
  st.battle = rep;
  sweepDead(st);
}

function groundBattle(st: EmpireGameState, atkSide: EmpireSide, hex: string, rep: EmpireBattleReport): void {
  const defSide = other(atkSide);
  const h = at(hex);
  const ground: NonNullable<EmpireBattleReport["ground"]> = { rounds: [], result: "" };
  rep.kind = rep.kind === "ground" ? "ground" : "space+ground";
  rep.ground = ground;
  for (let rd = 1; rd <= 3; rd++) {
    const atkU = groundAt(st, hex, atkSide);
    const defU = groundAt(st, hex, defSide);
    if (!atkU.length || !defU.length) break;
    const aDice = Math.max(0, poolSum(atkU, "atk") + (st.mods.atk[atkSide] ?? 0));
    const dDice = Math.max(0, poolSum(defU, "def") + 1);
    const ar = rollPool(st, aDice);
    const dr = rollPool(st, dDice);
    applyHits(st, atkU.slice(), dr.hits, defSide);
    applyHits(st, defU.slice(), ar.hits, atkSide);
    sweepDead(st);
    ground.rounds.push({
      rd,
      aDice,
      dDice,
      aRolls: ar.rolls,
      dRolls: dr.rolls,
      aHits: ar.hits,
      dHits: dr.hits,
    });
    if (!groundAt(st, hex, atkSide).length || !groundAt(st, hex, defSide).length) break;
  }
  const aLeft = groundAt(st, hex, atkSide);
  const dLeft = groundAt(st, hex, defSide);
  if (!dLeft.length && aLeft.length) {
    ground.result = "atk";
    st.control[hex] = atkSide;
    rep.note += ` 地表战斗获胜，${h.name} 已被占领。`;
    log(st, `交战 | ${EMPIRE_SIDE_LABEL[atkSide]}地面部队夺取了 ${h.name}。`, "all");
  } else if (!aLeft.length) {
    ground.result = "def";
    rep.note += " 登陆部队被击退。";
    log(st, `交战 | ${EMPIRE_SIDE_LABEL[defSide]}守住了 ${h.name} 的地表。`, "all");
  } else {
    ground.result = "draw";
    rep.note += " 地表战陷入胶着。";
  }
  rep.result = ground.result;
  if (st.rebelBase && st.control[st.rebelBase] === "empire") checkVictory(st);
}

function doLandingBattle(st: EmpireGameState, side: EmpireSide, hex: string, _origin: string): void {
  const rep: EmpireBattleReport = {
    id: ++st.battleSeq,
    hex,
    name: at(hex).name || "深空",
    kind: "ground",
    atk: side,
    def: other(side),
    rounds: [],
    result: "",
    note: "",
  };
  for (const s of spaceAt(st, hex, side)) {
    for (const g of loadedOn(st, s.id)) if (def(g.type).cls === "ground") g.carrier = null;
  }
  groundBattle(st, side, hex, rep);
  st.battle = rep;
}

/* ============================ 视图（战争迷雾） ============================ */

function visibility(st: EmpireGameState, side: EmpireSide): Set<string> {
  const vis = new Set<string>();
  const scoutBase = st.mods.scout[side] ?? 0;
  for (const u of st.units) {
    if (u.side !== side) continue;
    const h = at(u.hex);
    vis.add(h.key);
    const range = (def(u.type).scout || 1) + scoutBase;
    for (const n of neighbors(h.q, h.r)) {
      vis.add(n.key);
      if (range >= 2) for (const m of neighbors(n.q, n.r)) vis.add(m.key);
    }
  }
  // 己方控制星系具备巡逻视野
  for (const h of EMPIRE_MAP) {
    if (h.t === TERRAIN.SYSTEM && st.control[h.key] === side) {
      vis.add(h.key);
      for (const n of neighbors(h.q, h.r)) vis.add(n.key);
    }
  }
  return vis;
}

/** 生成某一方视角的战争迷雾视图。 */
export function empireStrikesView(st: EmpireGameState, side: EmpireSide): EmpireView {
  const vis = visibility(st, side);
  const units: EmpireUnitView[] = [];
  for (const u of st.units) {
    if (u.hp <= 0) continue;
    const d = def(u.type);
    const isOwn = u.side === side;
    if (!isOwn) {
      const hiddenTerrain = at(u.hex).t === TERRAIN.NEBULA || at(u.hex).t === TERRAIN.ASTEROID;
      // 在星云/小行星带内的敌军只有贴身侦察才能发现
      const seen = vis.has(u.hex);
      if (!seen) continue;
      if (hiddenTerrain) {
        const adj = st.units.some((o) => o.side === side && hexDist(at(o.hex), at(u.hex)) <= 1);
        if (!adj) continue;
      }
    }
    units.push({
      id: u.id,
      side: u.side,
      type: u.type,
      hex: u.hex,
      hp: u.hp,
      maxHp: d.hp,
      carrier: u.carrier,
      cls: d.cls,
    });
  }
  const control: Record<string, EmpireSide> = {};
  for (const h of EMPIRE_MAP) {
    if (h.t === TERRAIN.SYSTEM && st.control[h.key]) control[h.key] = st.control[h.key];
  }
  const reach = st.active && st.active.side === side ? reachable(st, st.active.unitId) : {};

  const baseVisible = side === "rebel" ? st.rebelBase : st.baseRevealed ? st.rebelBase : null;

  return {
    you: side,
    phase: st.phase,
    round: st.round,
    turn: st.turn,
    cp: st.cp,
    passed: st.passed,
    active: st.active && st.active.side === side ? st.active : st.active ? { side: st.active.side } : null,
    units,
    control,
    rebelBase: baseVisible,
    baseRevealed: st.baseRevealed,
    baseUsed: st.baseUsed,
    objectives: side === "rebel" ? st.objectives : null,
    done: st.done,
    enemyDone: st.done.length,
    log: st.log.filter((l) => l.s === "all" || l.s === side).slice(-120),
    battle: st.battle,
    lastEvent: st.lastEvent ?? null,
    stats: st.stats,
    winner: st.winner,
    endReason: st.endReason,
    reachable: reach,
    vis: [...vis],
    canAct: st.phase === "play" && st.turn === side && !(st.active && st.active.side !== side),
    systemCounts: { empire: countSystems(st, "empire"), rebel: countSystems(st, "rebel") },
    maxRound: EMPIRE_MAX_ROUND,
  };
}
