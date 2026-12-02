import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import "./citytile.css";

/* ============================================================
   地铁规划 Metro
   一张极简城市地图，三条可重画的线路，以及一群急着去同形状车站的人。
   地图和列车全部用 Canvas 绘制；指针事件同时支持拖拽和轻点两站。
   ============================================================ */

type Shape = 0 | 1 | 2;
type MapMode = "day" | "night";
type Phase = "ready" | "playing" | "over";

type Point = { x: number; y: number };

type Passenger = {
  id: number;
  dest: Shape;
};

type Station = {
  id: number;
  shape: Shape;
  /** 地图内的归一化坐标，画布尺寸变化时自动重排。 */
  x: number;
  y: number;
  queue: Passenger[];
  bornAt: number;
  pulse: number;
};

type Train = {
  /** 当前停靠（或刚出发）的站点在 path 里的下标。 */
  stationIndex: number;
  /** 正在驶向的站点下标。停车时保留上一次目标，便于绘制方向。 */
  nextIndex: number;
  /** 0–1 的区间进度。 */
  progress: number;
  moving: boolean;
  dir: 1 | -1;
  dwell: number;
  onboard: Passenger[];
};

type LineRoute = {
  slot: number;
  path: number[];
  color: string;
  tunnelUse: number;
  trains: Train[];
};

type GameState = {
  phase: Phase;
  stations: Station[];
  lines: Array<LineRoute | null>;
  lineCap: number;
  activeLine: number;
  fleet: number;
  tunnels: number;
  elapsedMs: number;
  delivered: number;
  week: number;
  nextWeekAtMs: number;
  nextStationAtMs: number;
  passengerTimer: number;
  passengerSeq: number;
  stationSeq: number;
  endReason: string;
  draftPath: number[] | null;
  pendingAnchor: number | null;
  pointer: Point | null;
  hoverId: number | null;
  scorePulse: number;
};

type LineUi = {
  slot: number;
  color: string;
  stations: number;
  trains: number;
  tunnelUse: number;
  unlocked: boolean;
};

type UiState = {
  phase: Phase;
  score: number;
  elapsedMs: number;
  waiting: number;
  onboard: number;
  worstCrowd: number;
  worstShape: Shape | null;
  atRisk: boolean;
  lines: LineUi[];
  lineCap: number;
  activeLine: number;
  fleet: number;
  tunnelsFree: number;
  tunnelsTotal: number;
  week: number;
  weekProgress: number;
  nextWeekInMs: number;
  endReason: string;
  newBest: boolean;
};

type ViewSize = { w: number; h: number; dpr: number };

type Palette = {
  dark: boolean;
  bgTop: string;
  bgBottom: string;
  glow: string;
  block: string;
  road: string;
  river: string;
  riverEdge: string;
  riverShine: string;
  ink: string;
  muted: string;
  stationFill: string;
  casing: string;
  shadow: string;
  chip: string;
  chipInk: string;
  warn: string;
  danger: string;
  star: string;
};

type Bounds = { left: number; top: number; width: number; height: number };

const SHAPE_NAMES = ["圆形", "三角", "方形"] as const;
const SHAPE_COLORS: Record<MapMode, readonly string[]> = {
  day: ["#d9772c", "#376bd8", "#1b8f70"],
  night: ["#ffb265", "#7eacff", "#62ddb8"],
};
const LINE_COLORS = ["#ed7145", "#4b78e6", "#27a886"] as const;
const MAX_STATIONS = 10;
const STATION_CAPACITY = 8;
const TRAIN_CAPACITY = 8;
const MAX_LINES = 3;
const WEEK_MS = 30_000;
const BEST_KEY = "paopao:metro:best";
const RIVER_SAMPLES = 28;

const PALETTES: Record<MapMode, Palette> = {
  day: {
    dark: false,
    bgTop: "#f6f1e5",
    bgBottom: "#e7eee4",
    glow: "rgba(255, 179, 98, 0.22)",
    block: "rgba(74, 105, 93, 0.075)",
    road: "rgba(68, 96, 84, 0.14)",
    river: "#acd3db",
    riverEdge: "rgba(255, 253, 244, 0.72)",
    riverShine: "rgba(255, 255, 255, 0.56)",
    ink: "#294038",
    muted: "#73887e",
    stationFill: "#fffdf6",
    casing: "rgba(255, 252, 244, 0.94)",
    shadow: "rgba(31, 55, 43, 0.2)",
    chip: "#294038",
    chipInk: "#fffdf6",
    warn: "#df8d2b",
    danger: "#d94337",
    star: "rgba(255, 255, 255, 0)",
  },
  night: {
    dark: true,
    bgTop: "#0d191f",
    bgBottom: "#14262a",
    glow: "rgba(52, 133, 128, 0.26)",
    block: "rgba(222, 242, 234, 0.055)",
    road: "rgba(220, 242, 235, 0.11)",
    river: "#173a46",
    riverEdge: "rgba(105, 186, 194, 0.2)",
    riverShine: "rgba(122, 216, 219, 0.28)",
    ink: "#edf4ee",
    muted: "#8fa9a0",
    stationFill: "#122128",
    casing: "rgba(7, 17, 21, 0.94)",
    shadow: "rgba(0, 0, 0, 0.5)",
    chip: "#edf4ee",
    chipInk: "#112128",
    warn: "#ffc267",
    danger: "#ff7f73",
    star: "rgba(218, 242, 230, 0.42)",
  },
};

const CITY_BLOCKS: ReadonlyArray<{ x: number; y: number; w: number; h: number }> = [
  { x: 0.07, y: 0.13, w: 0.13, h: 0.075 },
  { x: 0.24, y: 0.1, w: 0.085, h: 0.12 },
  { x: 0.68, y: 0.12, w: 0.14, h: 0.09 },
  { x: 0.86, y: 0.08, w: 0.08, h: 0.16 },
  { x: 0.1, y: 0.35, w: 0.1, h: 0.12 },
  { x: 0.76, y: 0.35, w: 0.12, h: 0.08 },
  { x: 0.06, y: 0.58, w: 0.09, h: 0.12 },
  { x: 0.2, y: 0.7, w: 0.12, h: 0.08 },
  { x: 0.64, y: 0.57, w: 0.1, h: 0.13 },
  { x: 0.82, y: 0.67, w: 0.11, h: 0.11 },
  { x: 0.31, y: 0.84, w: 0.14, h: 0.07 },
  { x: 0.58, y: 0.84, w: 0.08, h: 0.1 },
];

const STARS: ReadonlyArray<[number, number, number]> = [
  [0.14, 0.22, 1],
  [0.29, 0.16, 1.5],
  [0.4, 0.11, 1],
  [0.55, 0.25, 1.2],
  [0.64, 0.08, 1],
  [0.73, 0.28, 1.6],
  [0.9, 0.2, 1],
  [0.48, 0.48, 1],
  [0.34, 0.45, 1.2],
  [0.86, 0.48, 1],
  [0.18, 0.7, 1.1],
  [0.72, 0.75, 1],
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function shuffle<T>(items: T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [next[index], next[swap]] = [next[swap] as T, next[index] as T];
  }
  return next;
}

function readBest(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = Number(window.localStorage.getItem(BEST_KEY) ?? 0);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function writeBest(score: number) {
  try {
    window.localStorage.setItem(BEST_KEY, String(Math.max(0, Math.floor(score))));
  } catch {
    // 私密模式写不进去，也不影响本局。
  }
}

function initialMapMode(): MapMode {
  if (typeof window === "undefined") return "day";
  const appearance = document.documentElement.dataset.appearance;
  if (appearance === "dark") return "night";
  if (appearance === "light") return "day";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "night"
    : "day";
}

function riverXAt(y: number): number {
  return 0.55 + 0.11 * Math.sin(y * Math.PI * 2.15 + 0.45);
}

function riverPoints(count: number): Point[] {
  return Array.from({ length: count + 1 }, (_, index) => {
    const y = index / count;
    return { x: riverXAt(y), y };
  });
}

/** 线段穿过河道的次数；每次穿越需要一座隧道。 */
function countRiverCrossings(stations: Station[], path: number[]): number {
  let crossings = 0;
  for (let index = 0; index < path.length - 1; index += 1) {
    const from = stations.find((station) => station.id === path[index]);
    const to = stations.find((station) => station.id === path[index + 1]);
    if (!from || !to) continue;
    let previousSide = Math.sign(from.x - riverXAt(from.y));
    if (previousSide === 0) previousSide = 1;
    for (let step = 1; step <= RIVER_SAMPLES; step += 1) {
      const t = step / RIVER_SAMPLES;
      const x = lerp(from.x, to.x, t);
      const y = lerp(from.y, to.y, t);
      const side = Math.sign(x - riverXAt(y));
      if (side !== 0 && previousSide !== 0 && side !== previousSide) {
        crossings += 1;
      }
      if (side !== 0) previousSide = side;
    }
  }
  return crossings;
}

function makePassenger(game: GameState, shape: Shape): Passenger {
  game.passengerSeq += 1;
  return { id: game.passengerSeq, dest: shape };
}

function stationShapeCounts(stations: Station[]): [number, number, number] {
  const counts: [number, number, number] = [0, 0, 0];
  for (const station of stations) counts[station.shape] += 1;
  return counts;
}

function findStationPosition(stations: Station[]): Point | null {
  for (let attempt = 0; attempt < 110; attempt += 1) {
    const x = 0.1 + Math.random() * 0.8;
    const y = 0.11 + Math.random() * 0.78;
    if (Math.abs(x - riverXAt(y)) < 0.075) continue;
    let nearby = false;
    for (const station of stations) {
      const dx = station.x - x;
      const dy = (station.y - y) * 1.15;
      if (dx * dx + dy * dy < 0.038) {
        nearby = true;
        break;
      }
    }
    if (!nearby) return { x, y };
  }
  // 极端情况下用网格兜底，保证新站仍落在画布内。
  const fallback = [
    [0.18, 0.22],
    [0.36, 0.3],
    [0.78, 0.24],
    [0.24, 0.7],
    [0.82, 0.7],
    [0.47, 0.14],
    [0.64, 0.88],
    [0.13, 0.48],
    [0.9, 0.47],
    [0.5, 0.65],
  ] as const;
  for (let index = 0; index < fallback.length; index += 1) {
    const point = fallback[index];
    if (
      stations.every(
        (station) => Math.hypot(station.x - point[0], station.y - point[1]) > 0.1,
      )
    ) {
      return { x: point[0], y: point[1] };
    }
  }
  return null;
}

function addStation(game: GameState, preferredShape?: Shape): Station | null {
  const counts = stationShapeCounts(game.stations);
  let shape = preferredShape;
  if (shape === undefined) {
    const least = Math.min(counts[0], counts[1], counts[2]);
    const candidates: Shape[] = [];
    for (let value = 0; value < 3; value += 1) {
      if (counts[value as Shape] === least) candidates.push(value as Shape);
    }
    shape = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
  }
  const point = findStationPosition(game.stations);
  if (!point) return null;
  game.stationSeq += 1;
  const station: Station = {
    id: game.stationSeq,
    shape,
    x: point.x,
    y: point.y,
    queue: [],
    bornAt: game.elapsedMs,
    pulse: 1,
  };
  game.stations.push(station);
  return station;
}

function makeTrain(
  stations: Station[],
  route: LineRoute,
  seed: number,
): Train {
  const fromStart = seed % 2 === 0;
  const stationIndex = fromStart ? 0 : Math.max(0, route.path.length - 1);
  const nextIndex = fromStart
    ? Math.min(route.path.length - 1, 1)
    : Math.max(0, route.path.length - 2);
  return {
    stationIndex,
    nextIndex,
    progress: 0,
    moving: false,
    dir: fromStart ? 1 : -1,
    dwell: 0.7 + (seed % 3) * 0.45,
    onboard: [],
  };
}

/**
 * 列车名额按线路分配：每条已通车线路先拿 1 列，余下的车优先投给当前选中的线。
 * 重画某条线时只重建那条线的列车，其他线继续运行。
 */
function allocateTrains(game: GameState, resetSlot: number | null = null) {
  const activeRoutes = game.lines.filter(
    (route): route is LineRoute => Boolean(route && route.path.length >= 2),
  );
  const targets = new Map<number, number>();
  for (const route of activeRoutes) targets.set(route.slot, 0);
  let remaining = Math.max(0, game.fleet);
  for (const route of activeRoutes) {
    if (remaining <= 0) break;
    targets.set(route.slot, 1);
    remaining -= 1;
  }
  if (activeRoutes.length > 0 && remaining > 0) {
    const activeFirst = activeRoutes.slice().sort((a, b) => {
      if (a.slot === game.activeLine) return -1;
      if (b.slot === game.activeLine) return 1;
      return a.slot - b.slot;
    });
    let cursor = 0;
    while (remaining > 0) {
      const route = activeFirst[cursor % activeFirst.length] as LineRoute;
      targets.set(route.slot, (targets.get(route.slot) ?? 0) + 1);
      remaining -= 1;
      cursor += 1;
    }
  }

  for (const route of activeRoutes) {
    if (resetSlot === route.slot) route.trains = [];
    const desired = targets.get(route.slot) ?? 0;
    while (route.trains.length < desired) {
      route.trains.push(makeTrain(game.stations, route, route.trains.length));
    }
    if (route.trains.length > desired) route.trains.length = desired;
  }
  for (const route of game.lines) {
    if (!route) continue;
    if (route.path.length < 2) route.trains = [];
  }
}

function createGame(phase: Phase): GameState {
  const game: GameState = {
    phase,
    stations: [],
    lines: [null, null, null],
    lineCap: 2,
    activeLine: 0,
    fleet: 2,
    tunnels: 2,
    elapsedMs: 0,
    delivered: 0,
    week: 1,
    nextWeekAtMs: WEEK_MS,
    nextStationAtMs: 24_000,
    passengerTimer: 2.2,
    passengerSeq: 0,
    stationSeq: 0,
    endReason: "",
    draftPath: null,
    pendingAnchor: null,
    pointer: null,
    hoverId: null,
    scorePulse: 0,
  };
  const initialShapes = shuffle<Shape>([0, 1, 2, 0, 1, 2, 0]);
  for (const shape of initialShapes) {
    const station = addStation(game, shape);
    if (station) {
      station.bornAt = 0;
      station.pulse = 0;
    }
  }
  allocateTrains(game);
  return game;
}

function totalTunnelUse(game: GameState, exceptSlot = -1): number {
  let total = 0;
  for (const route of game.lines) {
    if (!route || route.slot === exceptSlot) continue;
    total += route.tunnelUse;
  }
  return total;
}

function lineTunnelBudget(game: GameState, slot: number): number {
  return Math.max(0, game.tunnels - totalTunnelUse(game, slot));
}

function spawnPassenger(game: GameState): void {
  if (game.stations.length === 0) return;
  // 偏向候车较少、刚刚出现的车站，避免随机死亡那么刺眼。
  const weights = game.stations.map((station) => {
    const freshness = clamp(1 - (game.elapsedMs - station.bornAt) / 60_000, 0, 1);
    return 1 + freshness * 1.3 + Math.max(0, 3 - station.queue.length) * 0.4;
  });
  const total = weights.reduce((sum, value) => sum + value, 0);
  let ticket = Math.random() * total;
  let chosen = game.stations[0] as Station;
  for (let index = 0; index < game.stations.length; index += 1) {
    ticket -= weights[index] as number;
    if (ticket <= 0) {
      chosen = game.stations[index] as Station;
      break;
    }
  }
  const dest = ((chosen.shape + 1 + Math.floor(Math.random() * 2)) %
    3) as Shape;
  chosen.queue.push(makePassenger(game, dest));
}

function trainStationPoint(
  game: GameState,
  route: LineRoute,
  train: Train,
): { current: Station | null; next: Station | null } {
  return {
    current:
      game.stations.find(
        (station) => station.id === route.path[train.stationIndex],
      ) ?? null,
    next:
      game.stations.find((station) => station.id === route.path[train.nextIndex]) ??
      null,
  };
}

function departureIndex(
  pathLength: number,
  train: Train,
): { nextIndex: number; dir: 1 | -1 } {
  let dir = train.dir;
  let nextIndex = train.stationIndex + dir;
  if (nextIndex < 0 || nextIndex >= pathLength) {
    dir = (dir * -1) as 1 | -1;
    nextIndex = train.stationIndex + dir;
  }
  if (nextIndex < 0 || nextIndex >= pathLength) {
    return { nextIndex: train.stationIndex, dir };
  }
  return { nextIndex, dir };
}

/** 列车到站：先下客，再把顺路的候车乘客装上车。 */
function serviceStation(game: GameState, route: LineRoute, station: Station, train: Train) {
  const staying: Passenger[] = [];
  let delivered = 0;
  for (const passenger of train.onboard) {
    if (passenger.dest === station.shape) delivered += 1;
    else staying.push(passenger);
  }
  if (delivered > 0) {
    game.delivered += delivered;
    game.scorePulse = 1;
  }
  train.onboard = staying;

  if (route.path.length < 2) return;
  const routeShapes = new Set<Shape>();
  for (const id of route.path) {
    const target = game.stations.find((item) => item.id === id);
    if (target) routeShapes.add(target.shape);
  }

  while (train.onboard.length < TRAIN_CAPACITY) {
    const index = station.queue.findIndex(
      (passenger) =>
        passenger.dest !== station.shape && routeShapes.has(passenger.dest),
    );
    if (index < 0) break;
    const [passenger] = station.queue.splice(index, 1);
    if (passenger) train.onboard.push(passenger);
  }
}

type StepEvents = {
  endReason: string | null;
  notices: string[];
};

function stepGame(game: GameState, dt: number): StepEvents {
  const notices: string[] = [];
  game.elapsedMs += dt * 1000;
  game.scorePulse = Math.max(0, game.scorePulse - dt * 2.5);

  while (game.elapsedMs >= game.nextWeekAtMs) {
    game.week += 1;
    game.fleet += 1;
    game.tunnels += 1;
    let unlockedLine = false;
    if (game.lineCap < MAX_LINES) {
      game.lineCap += 1;
      unlockedLine = true;
    }
    allocateTrains(game);
    notices.push(
      unlockedLine
        ? `第 ${game.week} 周：新车 +1 · 隧道 +1 · 第 3 条线解锁`
        : `第 ${game.week} 周：新车 +1 · 隧道 +1`,
    );
    game.nextWeekAtMs += WEEK_MS;
  }

  if (
    game.stations.length < MAX_STATIONS &&
    game.elapsedMs >= game.nextStationAtMs
  ) {
    const station = addStation(game);
    game.nextStationAtMs += 22_000 + Math.random() * 7_000;
    if (station) notices.push("新车站加入城市，记得把它接进线路");
  }

  for (const route of game.lines) {
    if (!route || route.path.length < 2) continue;
    for (const train of route.trains) {
      if (!train.moving) {
        if (train.dwell > 0) {
          train.dwell = Math.max(0, train.dwell - dt);
          continue;
        }
        const { current, next } = trainStationPoint(game, route, train);
        if (!current || !next) continue;
        if (next.id === current.id) continue;
        train.nextIndex = route.path.indexOf(next.id);
        train.moving = true;
        train.progress = 0;
      }

      if (train.moving) {
        const { current, next } = trainStationPoint(game, route, train);
        if (!current || !next) {
          train.moving = false;
          continue;
        }
        const distance = Math.max(0.08, Math.hypot(next.x - current.x, next.y - current.y));
        train.progress += (dt * 0.24) / distance;
        if (train.progress >= 1) {
          train.progress = 0;
          train.moving = false;
          train.stationIndex = train.nextIndex;
          train.dwell = 0.6;
          const arrived = game.stations.find(
            (station) => station.id === route.path[train.stationIndex],
          );
          if (arrived) serviceStation(game, route, arrived, train);
          const departure = departureIndex(route.path.length, train);
          train.dir = departure.dir;
          train.nextIndex = departure.nextIndex;
        }
      }
    }
  }

  game.passengerTimer -= dt;
  while (game.passengerTimer <= 0) {
    spawnPassenger(game);
    if (game.elapsedMs > 75_000 && Math.random() < 0.35) spawnPassenger(game);
    const pace = Math.max(0.9, 2.35 - game.elapsedMs / 95_000);
    game.passengerTimer += pace * (0.82 + Math.random() * 0.35);
  }

  for (const station of game.stations) {
    station.pulse = Math.max(0, station.pulse - dt * 1.6);
  }

  let worst: Station | null = null;
  for (const station of game.stations) {
    if (!worst || station.queue.length > worst.queue.length) worst = station;
  }
  if (worst && worst.queue.length > STATION_CAPACITY) {
    return {
      endReason: `${SHAPE_NAMES[worst.shape]}站台挤爆了`,
      notices,
    };
  }

  return { endReason: null, notices };
}

function makeUi(game: GameState): UiState {
  let waiting = 0;
  let onboard = 0;
  let worstCrowd = 0;
  let worstShape: Shape | null = null;
  for (const station of game.stations) {
    waiting += station.queue.length;
    if (station.queue.length > worstCrowd) {
      worstCrowd = station.queue.length;
      worstShape = station.shape;
    }
  }
  for (const route of game.lines) {
    if (!route) continue;
    for (const train of route.trains) onboard += train.onboard.length;
  }
  const lines: LineUi[] = game.lines.map((route, slot) => ({
    slot,
    color: LINE_COLORS[slot] as string,
    stations: route?.path.length ?? 0,
    trains: route?.trains.length ?? 0,
    tunnelUse: route?.tunnelUse ?? 0,
    unlocked: slot < game.lineCap,
  }));
  return {
    phase: game.phase,
    score: game.delivered,
    elapsedMs: game.elapsedMs,
    waiting,
    onboard,
    worstCrowd,
    worstShape,
    atRisk: worstCrowd >= STATION_CAPACITY - 2,
    lines,
    lineCap: game.lineCap,
    activeLine: game.activeLine,
    fleet: game.fleet,
    tunnelsFree: Math.max(0, game.tunnels - totalTunnelUse(game)),
    tunnelsTotal: game.tunnels,
    week: game.week,
    weekProgress: ((game.elapsedMs % WEEK_MS) / WEEK_MS) * 100,
    nextWeekInMs: Math.max(0, game.nextWeekAtMs - game.elapsedMs),
    endReason: game.endReason,
    newBest: false,
  };
}

function getBounds(width: number, height: number): Bounds {
  const padX = clamp(width * 0.065, 23, 48);
  const padY = clamp(height * 0.085, 24, 43);
  return {
    left: padX,
    top: padY,
    width: Math.max(1, width - padX * 2),
    height: Math.max(1, height - padY * 2),
  };
}

function stationScreen(station: Station, view: ViewSize): Point {
  const bounds = getBounds(view.w, view.h);
  return {
    x: bounds.left + station.x * bounds.width,
    y: bounds.top + station.y * bounds.height,
  };
}

function traceShape(
  context: CanvasRenderingContext2D,
  shape: Shape,
  x: number,
  y: number,
  size: number,
) {
  context.beginPath();
  if (shape === 0) {
    context.arc(x, y, size, 0, Math.PI * 2);
  } else if (shape === 1) {
    context.moveTo(x, y - size * 1.08);
    context.lineTo(x + size * 1.02, y + size * 0.82);
    context.lineTo(x - size * 1.02, y + size * 0.82);
    context.closePath();
  } else {
    context.rect(x - size * 0.86, y - size * 0.86, size * 1.72, size * 1.72);
  }
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function drawMapBackground(
  context: CanvasRenderingContext2D,
  view: ViewSize,
  palette: Palette,
) {
  const { w, h } = view;
  const background = context.createLinearGradient(0, 0, w, h);
  background.addColorStop(0, palette.bgTop);
  background.addColorStop(1, palette.bgBottom);
  context.fillStyle = background;
  context.fillRect(0, 0, w, h);

  const glow = context.createRadialGradient(
    w * 0.24,
    h * 0.16,
    0,
    w * 0.24,
    h * 0.16,
    Math.max(w, h) * 0.7,
  );
  glow.addColorStop(0, palette.glow);
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  context.fillStyle = glow;
  context.fillRect(0, 0, w, h);

  if (palette.dark) {
    for (const [x, y, radius] of STARS) {
      context.globalAlpha = 0.55 + Math.sin(x * 13 + y * 7) * 0.25;
      context.fillStyle = palette.star;
      context.beginPath();
      context.arc(w * x, h * y, radius, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  context.save();
  context.strokeStyle = palette.road;
  context.lineWidth = 1;
  for (let index = 1; index < 9; index += 1) {
    const x = (w * index) / 9;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x - h * 0.055, h);
    context.stroke();
  }
  for (let index = 1; index < 6; index += 1) {
    const y = (h * index) / 6;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(w, y + w * 0.018);
    context.stroke();
  }
  context.restore();

  const bounds = getBounds(w, h);
  context.save();
  context.fillStyle = palette.block;
  for (const block of CITY_BLOCKS) {
    roundedRect(
      context,
      bounds.left + block.x * bounds.width,
      bounds.top + block.y * bounds.height,
      block.w * bounds.width,
      block.h * bounds.height,
      Math.min(7, block.w * bounds.width * 0.2),
    );
    context.fill();
  }
  context.restore();

  // 河道：一条缓慢摆动的带子，线缆跨越时需要用隧道。
  const river = riverPoints(42);
  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();
  for (let index = 0; index < river.length; index += 1) {
    const point = river[index] as Point;
    const x = bounds.left + point.x * bounds.width;
    const y = point.y * (h + 26) - 13;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.strokeStyle = palette.riverEdge;
  context.lineWidth = Math.max(22, Math.min(40, w * 0.045));
  context.stroke();
  context.strokeStyle = palette.river;
  context.lineWidth = Math.max(16, Math.min(32, w * 0.034));
  context.stroke();
  context.strokeStyle = palette.riverShine;
  context.lineWidth = 1;
  context.setLineDash([3, 11]);
  context.stroke();
  context.restore();

  const vignette = context.createLinearGradient(0, h * 0.62, 0, h);
  vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
  vignette.addColorStop(
    1,
    palette.dark ? "rgba(0, 0, 0, 0.23)" : "rgba(74, 91, 78, 0.055)",
  );
  context.fillStyle = vignette;
  context.fillRect(0, h * 0.62, w, h * 0.38);
}

function linePoints(
  game: GameState,
  path: number[],
  view: ViewSize,
): Point[] {
  const points: Point[] = [];
  for (const id of path) {
    const station = game.stations.find((item) => item.id === id);
    if (station) points.push(stationScreen(station, view));
  }
  return points;
}

function drawPolyline(context: CanvasRenderingContext2D, points: Point[]) {
  if (points.length < 2) return;
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, point.y);
    else context.lineTo(point.x, point.y);
  });
}

function drawRoute(
  context: CanvasRenderingContext2D,
  game: GameState,
  route: LineRoute,
  view: ViewSize,
  palette: Palette,
  active: boolean,
) {
  const points = linePoints(game, route.path, view);
  if (points.length < 2) return;
  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  if (active) {
    context.shadowColor = route.color;
    context.shadowBlur = 12;
  }
  context.strokeStyle = palette.casing;
  context.lineWidth = active ? 11 : 9;
  drawPolyline(context, points);
  context.stroke();
  context.shadowBlur = 0;
  context.strokeStyle = route.color;
  context.lineWidth = active ? 6.8 : 5.8;
  drawPolyline(context, points);
  context.stroke();
  context.globalAlpha = palette.dark ? 0.24 : 0.34;
  context.strokeStyle = "#ffffff";
  context.lineWidth = 1.8;
  drawPolyline(context, points);
  context.stroke();
  context.globalAlpha = 1;

  for (const endpoint of [points[0], points[points.length - 1]]) {
    if (!endpoint) continue;
    context.beginPath();
    context.arc(endpoint.x, endpoint.y, 4.3, 0, Math.PI * 2);
    context.fillStyle = palette.stationFill;
    context.fill();
    context.strokeStyle = route.color;
    context.lineWidth = 2.6;
    context.stroke();
  }
  context.restore();
}

function drawDraft(
  context: CanvasRenderingContext2D,
  game: GameState,
  view: ViewSize,
  palette: Palette,
) {
  const anchor =
    game.draftPath ??
    (game.pendingAnchor !== null ? [game.pendingAnchor] : null);
  if (!anchor || anchor.length === 0) return;
  const points = linePoints(game, anchor, view);
  if (points.length === 0) return;
  const slot = game.activeLine;
  const routeColor = LINE_COLORS[slot] ?? LINE_COLORS[0];
  const extra: Point[] = [];
  if (game.pointer) extra.push(game.pointer);
  const preview = [...points, ...extra];
  const projectedPath = anchor.slice();
  if (game.pendingAnchor !== null && game.pointer) {
    let nearest: Station | null = null;
    let nearestDistance = 28;
    for (const station of game.stations) {
      if (station.id === game.pendingAnchor) continue;
      const screen = stationScreen(station, view);
      const distance = Math.hypot(
        screen.x - game.pointer.x,
        screen.y - game.pointer.y,
      );
      if (distance < nearestDistance) {
        nearest = station;
        nearestDistance = distance;
      }
    }
    if (nearest) projectedPath.push(nearest.id);
  }
  const tunnelNeed = countRiverCrossings(game.stations, projectedPath);
  const budget = lineTunnelBudget(game, slot);
  const invalid = tunnelNeed > budget;
  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  context.setLineDash([5, 7]);
  context.strokeStyle = invalid ? palette.danger : routeColor;
  context.lineWidth = 3.5;
  drawPolyline(context, preview);
  context.stroke();
  context.setLineDash([]);
  for (const point of points) {
    context.beginPath();
    context.arc(point.x, point.y, 9, 0, Math.PI * 2);
    context.strokeStyle = routeColor;
    context.lineWidth = 2;
    context.stroke();
  }
  context.restore();
}

function drawTrain(
  context: CanvasRenderingContext2D,
  game: GameState,
  route: LineRoute,
  train: Train,
  view: ViewSize,
  palette: Palette,
) {
  const current = game.stations.find(
    (station) => station.id === route.path[train.stationIndex],
  );
  const next = game.stations.find(
    (station) => station.id === route.path[train.nextIndex],
  );
  if (!current) return;
  const from = stationScreen(current, view);
  const to = next ? stationScreen(next, view) : from;
  const t = train.moving ? clamp(train.progress, 0, 1) : 0;
  const x = lerp(from.x, to.x, t);
  const y = lerp(from.y, to.y, t);
  let angle = Math.atan2(to.y - from.y, to.x - from.x);
  if (!Number.isFinite(angle)) angle = 0;
  if (!train.moving) angle = train.dir === 1 ? 0 : Math.PI;
  const scale = clamp(Math.min(view.w, view.h) / 430, 0.72, 1.12);
  const length = 20 * scale;
  const width = 11 * scale;

  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.shadowColor = palette.shadow;
  context.shadowBlur = 5;
  context.shadowOffsetY = 2;
  roundedRect(context, -length / 2, -width / 2, length, width, 4 * scale);
  context.fillStyle = route.color;
  context.fill();
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
  context.strokeStyle = palette.casing;
  context.lineWidth = 1.6 * scale;
  context.stroke();
  context.fillStyle = palette.stationFill;
  roundedRect(
    context,
    -length / 2 + 2.8 * scale,
    -width / 2 + 2.1 * scale,
    length * 0.36,
    width * 0.42,
    1.2 * scale,
  );
  context.fill();
  roundedRect(
    context,
    -length * 0.04,
    -width / 2 + 2.1 * scale,
    length * 0.36,
    width * 0.42,
    1.2 * scale,
  );
  context.fill();
  if (train.onboard.length > 0) {
    context.fillStyle = palette.chipInk;
    for (let index = 0; index < Math.min(3, train.onboard.length); index += 1) {
      context.beginPath();
      context.arc(
        -length / 2 + 3.5 * scale + index * 3.1 * scale,
        width * 0.28,
        0.9 * scale,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
  }
  context.restore();
}

function drawStation(
  context: CanvasRenderingContext2D,
  game: GameState,
  station: Station,
  view: ViewSize,
  palette: Palette,
  mode: MapMode,
  now: number,
) {
  const point = stationScreen(station, view);
  const base = clamp(Math.min(view.w, view.h) * 0.023, 8.2, 13.5);
  const color = SHAPE_COLORS[mode][station.shape] ?? SHAPE_COLORS[mode][0];
  const crowd = station.queue.length;
  const ratio = clamp(crowd / STATION_CAPACITY, 0, 1);
  const urgent = crowd >= STATION_CAPACITY;
  const warn = crowd >= STATION_CAPACITY - 2;
  const hovered = game.hoverId === station.id;
  const pending = game.pendingAnchor === station.id;
  const inDraft = game.draftPath?.includes(station.id) ?? false;

  context.save();
  if (hovered || pending || inDraft) {
    context.beginPath();
    context.arc(point.x, point.y, base + 7, 0, Math.PI * 2);
    context.strokeStyle = palette.warn;
    context.globalAlpha = 0.8;
    context.lineWidth = 1.5;
    context.stroke();
    context.globalAlpha = 1;
  }

  if (crowd > 0) {
    context.beginPath();
    context.arc(
      point.x,
      point.y,
      base + 5.4,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * ratio,
    );
    context.strokeStyle = urgent ? palette.danger : warn ? palette.warn : color;
    context.globalAlpha = warn ? 0.95 : 0.5;
    context.lineWidth = 2;
    context.lineCap = "round";
    context.stroke();
    context.globalAlpha = 1;
  }

  if (station.pulse > 0) {
    context.beginPath();
    context.arc(
      point.x,
      point.y,
      base + 14 * (1 - station.pulse) + 4,
      0,
      Math.PI * 2,
    );
    context.strokeStyle = color;
    context.globalAlpha = station.pulse * 0.5;
    context.lineWidth = 1.5;
    context.stroke();
    context.globalAlpha = 1;
  }

  if (urgent) {
    const pulse = 0.55 + Math.sin(now * 0.008) * 0.25;
    context.beginPath();
    context.arc(point.x, point.y, base + 9.5, 0, Math.PI * 2);
    context.strokeStyle = palette.danger;
    context.globalAlpha = pulse;
    context.lineWidth = 2.4;
    context.stroke();
    context.globalAlpha = 1;
  }

  context.shadowColor = palette.shadow;
  context.shadowBlur = 7;
  context.shadowOffsetY = 2;
  traceShape(context, station.shape, point.x, point.y, base);
  context.fillStyle = palette.stationFill;
  context.fill();
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
  context.strokeStyle = color;
  context.lineWidth = clamp(base * 0.26, 2.1, 3.4);
  context.lineJoin = "round";
  context.stroke();

  if (crowd > 0) {
    const label = crowd >= STATION_CAPACITY ? "!" : String(crowd);
    const chipWidth = crowd >= 10 ? 20 : 16;
    const chipX = point.x + base + 1.5;
    const chipY = point.y - base - 5.5;
    roundedRect(context, chipX, chipY, chipWidth, 14, 7);
    context.fillStyle = urgent ? palette.danger : warn ? palette.warn : palette.chip;
    context.fill();
    context.fillStyle = urgent ? "#fff7ed" : warn ? "#1c261f" : palette.chipInk;
    context.font =
      '700 9px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(label, chipX + chipWidth / 2, chipY + 7.2);
  }

  const passengerCount = Math.min(4, station.queue.length);
  if (passengerCount > 0) {
    for (let index = 0; index < passengerCount; index += 1) {
      const passenger = station.queue[index] as Passenger;
      const px = point.x - base - 7 + index * 6.4;
      const py = point.y + base + 8;
      context.save();
      context.globalAlpha = 0.7;
      traceShape(context, passenger.dest, px, py, 2.15);
      context.fillStyle = palette.ink;
      context.fill();
      context.restore();
    }
  }
  context.restore();
}

function drawScene(
  context: CanvasRenderingContext2D,
  game: GameState,
  view: ViewSize,
  mode: MapMode,
  now: number,
) {
  if (view.w <= 2 || view.h <= 2) return;
  const palette = PALETTES[mode];
  context.clearRect(0, 0, view.w, view.h);
  drawMapBackground(context, view, palette);

  const routes = game.lines
    .filter((route): route is LineRoute => Boolean(route))
    .sort((a, b) => {
      if (a.slot === game.activeLine) return 1;
      if (b.slot === game.activeLine) return -1;
      return a.slot - b.slot;
    });
  for (const route of routes) {
    drawRoute(context, game, route, view, palette, route.slot === game.activeLine);
  }

  drawDraft(context, game, view, palette);

  for (const route of game.lines) {
    if (!route) continue;
    for (const train of route.trains) {
      drawTrain(context, game, route, train, view, palette);
    }
  }

  for (const station of game.stations) {
    drawStation(context, game, station, view, palette, mode, now);
  }

  if (game.delivered > 0 && game.scorePulse > 0) {
    context.save();
    context.globalAlpha = game.scorePulse * 0.8;
    context.fillStyle = palette.ink;
    context.font =
      '650 10px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    context.textAlign = "left";
    context.textBaseline = "top";
    context.fillText("乘客已送达", 16, 15);
    context.restore();
  }
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r="4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <path
        d="M19.4 14.8A7.6 7.6 0 0 1 9.2 4.6 8 8 0 1 0 19.4 14.8Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RestartIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <path
        d="M20 11a8 8 0 1 0-2.4 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M20 4v7h-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrainIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <rect
        x="5"
        y="3.5"
        width="14"
        height="14"
        rx="4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M8 8.5h8M8 13h8M8 20l-1.5 2M16 20l1.5 2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MetroGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [initialGame] = useState<GameState>(() => createGame("ready"));
  const gameRef = useRef<GameState>(initialGame);
  const [ui, setUi] = useState<UiState>(() => makeUi(initialGame));
  const [mapMode, setMapMode] = useState<MapMode>(initialMapMode);
  const mapModeRef = useRef<MapMode>(mapMode);
  mapModeRef.current = mapMode;
  const [localBest, setLocalBest] = useState<number>(readBest);
  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;
  const [newBest, setNewBest] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastSeqRef = useRef(0);
  const reportedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const contextRef = useRef<CanvasRenderingContext2D | null>(null);
  const viewRef = useRef<ViewSize>({ w: 0, h: 0, dpr: 1 });
  const downRef = useRef<{
    x: number;
    y: number;
    stationId: number | null;
    pointerId: number;
  } | null>(null);

  const statBest =
    stat?.variants.find((item) => item.variant === variant)?.bestScore ??
    stat?.bestScore ??
    0;
  const shownBest = Math.max(localBest, statBest, ui.score);

  const propsRef = useRef({
    gameId: game.id,
    variant,
    statBest,
    onResult,
    onNotice,
  });
  propsRef.current = {
    gameId: game.id,
    variant,
    statBest,
    onResult,
    onNotice,
  };

  const pushToast = useCallback((text: string) => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, text });
  }, []);

  const refreshUi = useCallback(() => {
    setUi(makeUi(gameRef.current));
  }, []);

  const finishRun = useCallback((reason: string) => {
    const current = gameRef.current;
    if (current.phase !== "playing") return;
    current.phase = "over";
    current.endReason = reason;
    const score = current.delivered;
    const previousBest = Math.max(localBestRef.current, propsRef.current.statBest);
    const freshBest = score > previousBest;
    if (score > localBestRef.current) {
      localBestRef.current = score;
      setLocalBest(score);
      writeBest(score);
    }
    setNewBest(freshBest);
    setUi({ ...makeUi(current), newBest: freshBest, endReason: reason });
    if (reportedRef.current) return;
    reportedRef.current = true;
    const props = propsRef.current;
    props.onResult({
      gameId: props.gameId,
      variant: props.variant,
      mode: "solo",
      result: "complete",
      score,
      durationMs: Math.round(current.elapsedMs),
      detail: `运送 ${score} 人 · ${current.week} 周 · ${reason}`,
    });
    props.onNotice(
      `本局运送 ${score} 位乘客${freshBest ? "，刷新最高纪录！" : ""}，已记入战绩`,
    );
  }, []);

  const startRun = useCallback(() => {
    const next = createGame("playing");
    gameRef.current = next;
    reportedRef.current = false;
    setNewBest(false);
    refreshUi();
    pushToast("线路已开放：拖动连接车站，或轻点两站");
  }, [pushToast, refreshUi]);

  const clearSelectedLine = useCallback(() => {
    const current = gameRef.current;
    const slot = current.activeLine;
    const route = current.lines[slot];
    if (!route) return;
    current.lines[slot] = null;
    current.draftPath = null;
    current.pendingAnchor = null;
    allocateTrains(current);
    refreshUi();
    pushToast(`L${slot + 1} 已拆线，隧道资源已释放`);
  }, [pushToast, refreshUi]);

  const selectLine = useCallback(
    (slot: number) => {
      const current = gameRef.current;
      if (slot >= current.lineCap) return;
      current.activeLine = slot;
      current.draftPath = null;
      current.pendingAnchor = null;
      refreshUi();
    },
    [refreshUi],
  );

  const commitDraft = useCallback(
    (path: number[] | null) => {
      const current = gameRef.current;
      if (current.phase !== "playing") return;
      if (!path || path.length < 2) {
        current.draftPath = null;
        current.pendingAnchor = null;
        return;
      }
      const slot = current.activeLine;
      if (slot >= current.lineCap) return;
      const cleanPath: number[] = [];
      for (const id of path) {
        if (!current.stations.some((station) => station.id === id)) continue;
        if (cleanPath[cleanPath.length - 1] === id) continue;
        if (cleanPath.includes(id)) continue;
        cleanPath.push(id);
      }
      if (cleanPath.length < 2) {
        current.draftPath = null;
        return;
      }
      const need = countRiverCrossings(current.stations, cleanPath);
      const budget = lineTunnelBudget(current, slot);
      if (need > budget) {
        current.draftPath = null;
        current.pendingAnchor = null;
        pushToast(`跨河需要 ${need} 座隧道，当前只剩 ${budget} 座可用`);
        refreshUi();
        return;
      }
      current.lines[slot] = {
        slot,
        path: cleanPath,
        color: LINE_COLORS[slot] ?? LINE_COLORS[0],
        tunnelUse: need,
        trains: [],
      };
      allocateTrains(current, slot);
      current.draftPath = null;
      current.pendingAnchor = null;
      refreshUi();
      pushToast(
        `L${slot + 1} 通车：${cleanPath.length} 站${
          need > 0 ? ` · ${need} 座隧道` : ""
        }`,
      );
    },
    [pushToast, refreshUi],
  );

  const update = useCallback(
    (dt: number) => {
      const current = gameRef.current;
      if (current.phase !== "playing") return;
      const events = stepGame(current, dt);
      if (events.notices.length > 0) {
        pushToast(events.notices[events.notices.length - 1] as string);
      }
      if (events.endReason) finishRun(events.endReason);
    },
    [finishRun, pushToast],
  );

  const draw = useCallback((now: number) => {
    const context = contextRef.current;
    const view = viewRef.current;
    if (!context) return;
    drawScene(context, gameRef.current, view, mapModeRef.current, now);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (ui.phase !== "playing") return;
    const timer = window.setInterval(() => {
      const current = gameRef.current;
      if (current.phase !== "playing") return;
      setUi(makeUi(current));
    }, 180);
    return () => window.clearInterval(timer);
  }, [ui.phase]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5);
      const pixelWidth = Math.round(rect.width * dpr);
      const pixelHeight = Math.round(rect.height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      contextRef.current = context;
      viewRef.current = { w: rect.width, h: rect.height, dpr };
      draw(performance.now());
    };

    resize();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(resize)
        : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      viewport?.removeEventListener("resize", resize);
    };
  }, [draw]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      update(dt);
      draw(now);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [draw, update]);

  const pointFromEvent = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): Point => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const hitStation = (point: Point): Station | null => {
    const view = viewRef.current;
    let nearest: Station | null = null;
    let nearestDistance = Infinity;
    for (const station of gameRef.current.stations) {
      const screen = stationScreen(station, view);
      const distance = Math.hypot(screen.x - point.x, screen.y - point.y);
      if (distance < nearestDistance && distance <= 27) {
        nearest = station;
        nearestDistance = distance;
      }
    }
    return nearest;
  };

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const current = gameRef.current;
    if (current.phase !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    const point = pointFromEvent(event);
    current.pointer = point;
    const hit = hitStation(point);
    downRef.current = {
      x: point.x,
      y: point.y,
      stationId: hit?.id ?? null,
      pointerId: event.pointerId,
    };
    if (!hit) {
      current.draftPath = null;
      current.pendingAnchor = null;
      current.hoverId = null;
      return;
    }
    current.hoverId = hit.id;
    if (current.pendingAnchor !== null) {
      if (hit.id === current.pendingAnchor) {
        current.pendingAnchor = null;
        current.draftPath = null;
        return;
      }
      current.draftPath = [current.pendingAnchor, hit.id];
      current.pendingAnchor = null;
    } else {
      current.draftPath = [hit.id];
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Safari 个别版本在画布重排时会拒绝捕获，不影响点击连线。
    }
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const current = gameRef.current;
    const point = pointFromEvent(event);
    current.pointer = point;
    if (current.phase !== "playing") return;
    const hit = hitStation(point);
    current.hoverId = hit?.id ?? null;
    if (!current.draftPath) return;
    if (!hit) return;
    if (hit.id === current.draftPath[current.draftPath.length - 1]) return;
    if (current.draftPath.includes(hit.id)) return;
    if (current.draftPath.length >= current.stations.length) return;
    current.draftPath.push(hit.id);
    if (event.pointerType !== "mouse" && event.cancelable) {
      event.preventDefault();
    }
  };

  const handlePointerUp = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const current = gameRef.current;
    const point = pointFromEvent(event);
    current.pointer = point;
    const down = downRef.current;
    downRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 忽略释放捕获失败。
    }
    if (current.phase !== "playing" || !current.draftPath) return;
    if (
      down &&
      Math.hypot(point.x - down.x, point.y - down.y) < 10 &&
      current.draftPath.length === 1
    ) {
      current.pendingAnchor = current.draftPath[0] ?? null;
      current.draftPath = null;
      return;
    }
    const hit = hitStation(point);
    if (
      hit &&
      !current.draftPath.includes(hit.id) &&
      current.draftPath.length < current.stations.length
    ) {
      current.draftPath.push(hit.id);
    }
    const path = current.draftPath.slice();
    current.draftPath = null;
    current.pendingAnchor = null;
    commitDraft(path);
  };

  const handlePointerCancel = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const current = gameRef.current;
    current.draftPath = null;
    current.pendingAnchor = null;
    current.hoverId = null;
    downRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 忽略。
    }
  };

  const handlePointerLeave = () => {
    const current = gameRef.current;
    current.hoverId = null;
    if (!current.draftPath && current.pendingAnchor === null) {
      current.pointer = null;
    }
  };

  const rootStyle = {
    "--ct-metro-accent": game.accent,
    "--ct-metro-accent-2": game.accent2,
  } as CSSProperties;

  const phase = ui.phase;

  return (
    <div
      className="ct-game ct-metro"
      data-testid="metro-game"
      data-theme={mapMode}
      style={rootStyle}
      ref={rootRef}
    >
      <div className="ct-metro-top">
        <div className="ct-brand">
          <span className="ct-kicker">METRO · 城市脉搏</span>
          <strong>画一条线，让城市流动</strong>
          <small>拖动连站 · 轻点两站也能连线</small>
        </div>
        <div className="ct-top-actions">
          <button
            type="button"
            className="ct-tool-btn"
            onClick={() => setMapMode((mode) => (mode === "day" ? "night" : "day"))}
            aria-label={mapMode === "day" ? "切换到夜色地图" : "切换到白昼地图"}
            title={mapMode === "day" ? "切换到夜色地图" : "切换到白昼地图"}
          >
            {mapMode === "day" ? <MoonIcon /> : <SunIcon />}
            <span>{mapMode === "day" ? "夜行" : "白昼"}</span>
          </button>
          <button
            type="button"
            className="ct-tool-btn"
            data-testid="metro-restart"
            onClick={startRun}
            aria-label="重新开始地铁规划"
          >
            <RestartIcon />
            <span>重开</span>
          </button>
        </div>
      </div>

      <div className="ct-metro-stats" role="group" aria-label="本局数据">
        <div className="ct-stat ct-stat-primary">
          <small>运送</small>
          <span>
            <b data-testid="metro-score">{ui.score}</b>
            <em>人</em>
          </span>
        </div>
        <div className="ct-stat">
          <small>用时</small>
          <span>
            <b className="ct-mono">{formatClock(ui.elapsedMs)}</b>
          </span>
        </div>
        <div className="ct-stat">
          <small>候车 / 在车</small>
          <span>
            <b>{ui.waiting}</b>
            <em>/ {ui.onboard}</em>
          </span>
        </div>
        <div className={`ct-stat${ui.atRisk ? " ct-stat-warn" : ""}`}>
          <small>最挤站台</small>
          <span>
            <b>{ui.worstCrowd}</b>
            <em>/{STATION_CAPACITY}</em>
          </span>
        </div>
      </div>

      <div className="ct-metro-board" data-testid="metro-board">
        <canvas
          ref={canvasRef}
          className="ct-metro-canvas"
          data-testid="metro-canvas"
          role="img"
          aria-label="地铁城市地图：从一座车站拖到另一座车站即可连线"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onPointerLeave={handlePointerLeave}
          onContextMenu={(event) => event.preventDefault()}
        />

        {phase === "playing" ? (
          <div className="ct-board-badge" aria-hidden="true">
            <span className="ct-board-badge-dot" />
            <span>
              {ui.lines.some((line) => line.stations > 1)
                ? "按住车站拖动 · 选中线路可重画"
                : "按住一座车站，拖到另一座"}
            </span>
          </div>
        ) : null}

        {phase === "playing" && ui.atRisk ? (
          <div className="ct-crowd-alert" role="status">
            <span aria-hidden="true">!</span>
            <span>
              {ui.worstShape !== null ? SHAPE_NAMES[ui.worstShape] : "某"}站台快满了
            </span>
          </div>
        ) : null}

        {toast ? (
          <div className="ct-toast" role="status" key={toast.id}>
            {toast.text}
          </div>
        ) : null}

        {phase === "ready" ? (
          <div className="ct-overlay" data-testid="metro-overlay">
            <div className="ct-start-card">
              <span className="ct-kicker">METRO / 城市调度</span>
              <h2>让每一站都流动起来</h2>
              <p>
                在两座车站之间拖出一条线，列车会自动沿线运行。
                乘客只去同形状的车站，拥挤超过 {STATION_CAPACITY} 人就会失败。
              </p>
              <div className="ct-shape-legend" aria-label="乘客目的地图例">
                <span>
                  <i className="ct-shape ct-shape-circle" aria-hidden="true" />
                  圆形
                </span>
                <span>
                  <i className="ct-shape ct-shape-triangle" aria-hidden="true" />
                  三角
                </span>
                <span>
                  <i className="ct-shape ct-shape-square" aria-hidden="true" />
                  方形
                </span>
              </div>
              <div className="ct-start-notes">
                <span>
                  <b>2</b> 条起始线
                </span>
                <span>
                  <b>30s</b> 每周解锁资源
                </span>
                <span>
                  <b>3</b> 条上限
                </span>
              </div>
              <button
                type="button"
                className="ct-primary"
                data-testid="metro-start"
                onClick={startRun}
              >
                开始运营
              </button>
              <small className="ct-secondary-note">
                白昼 / 夜行地图随时切换 · 最高分保存在本机
              </small>
            </div>
          </div>
        ) : null}

        {phase === "over" ? (
          <div
            className="ct-overlay ct-overlay-end"
            data-testid="metro-over"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ct-metro-over-title"
          >
            <div className="ct-start-card">
              <span className="ct-kicker">运营结束 / {ui.endReason}</span>
              <h2 id="ct-metro-over-title">
                {newBest ? "新的城市纪录" : "这班车先到这里"}
              </h2>
              <p>
                {newBest
                  ? "整座城市都在为你运来的乘客让路。"
                  : "线路可以随时重画，下一次把站台安排得更顺一点。"}
              </p>
              <div className="ct-result-grid">
                <span>
                  <small>运送乘客</small>
                  <b>{ui.score}</b>
                </span>
                <span>
                  <small>运营时间</small>
                  <b>{formatClock(ui.elapsedMs)}</b>
                </span>
                <span>
                  <small>最高纪录</small>
                  <b>{shownBest}</b>
                </span>
              </div>
              <p className="ct-end-reason">{ui.endReason}</p>
              <div className="ct-end-actions">
                <button
                  type="button"
                  className="ct-primary"
                  onClick={startRun}
                  data-testid="metro-play-again"
                >
                  再来一局
                </button>
                <span className="ct-secondary-note">
                  右侧「重开」随时重新调度
                </span>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="ct-metro-lines" aria-label="线路资源">
        <div className="ct-line-buttons">
          {[0, 1, 2].map((slot) => {
            const line = ui.lines[slot] as LineUi;
            const active = slot === ui.activeLine;
            return (
              <button
                key={slot}
                type="button"
                className={`ct-line-btn${active ? " ct-is-active" : ""}${
                  line.unlocked ? "" : " ct-is-locked"
                }`}
                aria-pressed={active}
                disabled={!line.unlocked}
                onClick={() => selectLine(slot)}
                aria-label={
                  line.unlocked
                    ? `选择线路 ${slot + 1}，${
                        line.stations > 1
                          ? `已连接 ${line.stations} 站，${line.trains} 列车`
                          : "尚未规划"
                      }`
                    : `线路 ${slot + 1} 尚未解锁`
                }
                style={{ "--ct-line": line.color } as CSSProperties}
              >
                <i className="ct-line-dot" aria-hidden="true" />
                <span className="ct-line-name">L{slot + 1}</span>
                <span className="ct-line-meta">
                  {line.unlocked
                    ? line.stations > 1
                      ? `${line.stations} 站 · ${line.trains} 车`
                      : "待规划"
                    : "30s 解锁"}
                </span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="ct-tool-btn ct-line-clear"
          onClick={clearSelectedLine}
          disabled={(ui.lines[ui.activeLine]?.stations ?? 0) < 2}
        >
          清空
        </button>
      </div>

      <div className="ct-metro-rail">
        <div className="ct-rail-item">
          <TrainIcon />
          <span>
            <small>列车</small>
            <b>{ui.fleet}</b>
          </span>
        </div>
        <div className="ct-rail-item">
          <span className="ct-tunnel-glyph" aria-hidden="true">
            ⌒
          </span>
          <span>
            <small>可用隧道</small>
            <b>
              {ui.tunnelsFree}
              <em>/{ui.tunnelsTotal}</em>
            </b>
          </span>
        </div>
        <div className="ct-rail-item ct-rail-best">
          <span className="ct-rail-star" aria-hidden="true">
            ★
          </span>
          <span>
            <small>最高纪录</small>
            <b>{shownBest}</b>
          </span>
        </div>
        <div className="ct-week">
          <div className="ct-week-head">
            <span>第 {ui.week} 周</span>
            <small>{Math.ceil(ui.nextWeekInMs / 1000)}s 后解锁</small>
          </div>
          <div
            className="ct-week-track"
            role="progressbar"
            aria-label="距离下一次周奖励的时间"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ui.weekProgress)}
          >
            <i style={{ width: `${ui.weekProgress}%` }} />
          </div>
        </div>
      </div>

      <p className="ct-hint">
        <span>
          拖拽或点按两站连线；重画时先选中线路。跨河会消耗隧道。每周
          30 秒奖励 1 列车、1 隧道，并逐步开放第 3 条线。
        </span>
      </p>
    </div>
  );
}
