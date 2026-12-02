import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./towerdefense.css";

/* ========================================================================== */
/*  基础类型与常量                                                             */
/* ========================================================================== */

type Phase = "ready" | "playing" | "paused" | "won" | "lost";
type TowerKind = "arrow" | "cannon" | "ice";
type EnemyKind = "grunt" | "runner" | "tank" | "boss";

type Vec = { x: number; y: number };

type Enemy = {
  id: number;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  baseSpeed: number;
  radius: number;
  reward: number;
  damage: number;
  dist: number;
  x: number;
  y: number;
  slowTime: number;
  slowPower: number;
  hitFlash: number;
  wobble: number;
  dead: boolean;
};

type Tower = {
  id: number;
  kind: TowerKind;
  col: number;
  row: number;
  level: number;
  cooldown: number;
  angle: number;
  spent: number;
  kills: number;
};

type Effect = {
  kind: "tracer" | "blast" | "frost" | "text" | "spark" | "ring";
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  vx?: number;
  vy?: number;
  life: number;
  max: number;
  size: number;
  color: string;
  text?: string;
};

type BannerTone = "wave" | "boss" | "good" | "bad";

type Banner = {
  title: string;
  sub: string;
  time: number;
  max: number;
  tone: BannerTone;
};

type Spawn = {
  at: number;
  kind: EnemyKind;
  hp: number;
  speed: number;
  reward: number;
  radius: number;
  damage: number;
};

type Run = {
  phase: Phase;
  gold: number;
  lives: number;
  wave: number;
  score: number;
  kills: number;
  elapsed: number;
  towers: Tower[];
  enemies: Enemy[];
  effects: Effect[];
  selectedTowerId: number | null;
  spawnQueue: Spawn[];
  spawnIndex: number;
  waveActive: boolean;
  waveClock: number;
  intermission: number;
  banner: Banner | null;
  shake: number;
  baseFlash: number;
  nextId: number;
  uiClock: number;
};

type TowerStats = {
  damage: number;
  range: number;
  cooldown: number;
  splash: number;
  slow: number;
  slowDuration: number;
};

type SelectedInfo = {
  id: number;
  kind: TowerKind;
  level: number;
  damage: number;
  range: number;
  cooldown: number;
  splash: number;
  upgradeCost: number | null;
  sellValue: number;
  maxed: boolean;
};

type Ui = {
  phase: Phase;
  gold: number;
  lives: number;
  wave: number;
  score: number;
  kills: number;
  selected: SelectedInfo | null;
  intermission: number;
  waveActive: boolean;
};

type ResultView = {
  win: boolean;
  score: number;
  wave: number;
  kills: number;
  durationMs: number;
  newBest: boolean;
};

type HoverCell = { col: number; row: number };

const COLS = 6;
const ROWS = 8;
const CELL = 100;
const WORLD_W = COLS * CELL;
const WORLD_H = ROWS * CELL;
const TOTAL_WAVES = 10;
const START_GOLD = 240;
const START_LIVES = 20;
const MAX_LEVEL = 3;
const SELL_RATE = 0.65;
const ISLAND = "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";

const TOWER_ORDER: TowerKind[] = ["arrow", "cannon", "ice"];

const TOWER_DEFS: Record<
  TowerKind,
  {
    name: string;
    glyph: string;
    color: string;
    cost: number;
    damage: number;
    range: number;
    cooldown: number;
    splash: number;
    slow: number;
    slowDuration: number;
    desc: string;
  }
> = {
  arrow: {
    name: "箭塔",
    glyph: "➶",
    color: "#38bdf8",
    cost: 55,
    damage: 14,
    range: 165,
    cooldown: 0.55,
    splash: 0,
    slow: 0,
    slowDuration: 0,
    desc: "单体速射，稳定输出",
  },
  cannon: {
    name: "炮塔",
    glyph: "✸",
    color: "#fb923c",
    cost: 95,
    damage: 32,
    range: 150,
    cooldown: 1.55,
    splash: 58,
    slow: 0,
    slowDuration: 0,
    desc: "范围爆破，清理集群",
  },
  ice: {
    name: "冰塔",
    glyph: "❄",
    color: "#67e8f9",
    cost: 75,
    damage: 7,
    range: 150,
    cooldown: 1.05,
    splash: 54,
    slow: 0.45,
    slowDuration: 1.8,
    desc: "霜冻减速，拖住怪潮",
  },
};

const ENEMY_META: Record<
  EnemyKind,
  { radius: number; damage: number; color: string; name: string }
> = {
  grunt: { radius: 18, damage: 1, color: "#34d399", name: "游魂" },
  runner: { radius: 15, damage: 1, color: "#fbbf24", name: "疾影" },
  tank: { radius: 24, damage: 2, color: "#a78bfa", name: "重甲" },
  boss: { radius: 40, damage: 12, color: "#fb7185", name: "深渊领主" },
};

type WaveGroup = {
  kind: EnemyKind;
  count: number;
  hp: number;
  speed: number;
  interval: number;
  reward: number;
};

type WaveSpec = {
  groups: WaveGroup[];
  boss?: { hp: number; speed: number; reward: number };
};

const WAVES: WaveSpec[] = [
  {
    groups: [
      { kind: "grunt", count: 6, hp: 46, speed: 56, interval: 1.05, reward: 7 },
    ],
  },
  {
    groups: [
      { kind: "grunt", count: 8, hp: 62, speed: 59, interval: 0.95, reward: 7 },
    ],
  },
  {
    groups: [
      { kind: "grunt", count: 6, hp: 82, speed: 61, interval: 0.9, reward: 8 },
      { kind: "runner", count: 4, hp: 56, speed: 96, interval: 0.7, reward: 9 },
    ],
  },
  {
    groups: [
      { kind: "grunt", count: 8, hp: 108, speed: 63, interval: 0.85, reward: 8 },
      { kind: "runner", count: 5, hp: 72, speed: 100, interval: 0.62, reward: 9 },
    ],
  },
  {
    groups: [
      { kind: "grunt", count: 11, hp: 140, speed: 65, interval: 0.8, reward: 9 },
      { kind: "tank", count: 3, hp: 280, speed: 44, interval: 1.6, reward: 16 },
    ],
  },
  {
    groups: [
      { kind: "runner", count: 7, hp: 95, speed: 104, interval: 0.55, reward: 9 },
      { kind: "grunt", count: 7, hp: 175, speed: 67, interval: 0.75, reward: 10 },
      { kind: "tank", count: 3, hp: 350, speed: 46, interval: 1.5, reward: 17 },
    ],
  },
  {
    groups: [
      { kind: "grunt", count: 10, hp: 215, speed: 69, interval: 0.7, reward: 10 },
      { kind: "tank", count: 4, hp: 430, speed: 48, interval: 1.4, reward: 18 },
      { kind: "runner", count: 6, hp: 120, speed: 106, interval: 0.5, reward: 10 },
    ],
  },
  {
    groups: [
      { kind: "tank", count: 5, hp: 520, speed: 49, interval: 1.3, reward: 19 },
      { kind: "grunt", count: 11, hp: 265, speed: 71, interval: 0.65, reward: 11 },
      { kind: "runner", count: 8, hp: 150, speed: 110, interval: 0.45, reward: 11 },
    ],
  },
  {
    groups: [
      { kind: "tank", count: 7, hp: 620, speed: 50, interval: 1.2, reward: 20 },
      { kind: "runner", count: 10, hp: 185, speed: 112, interval: 0.42, reward: 12 },
      { kind: "grunt", count: 10, hp: 320, speed: 73, interval: 0.6, reward: 12 },
    ],
  },
  {
    groups: [
      { kind: "grunt", count: 14, hp: 380, speed: 76, interval: 0.55, reward: 12 },
      { kind: "tank", count: 7, hp: 760, speed: 52, interval: 1.15, reward: 22 },
      { kind: "runner", count: 9, hp: 240, speed: 115, interval: 0.4, reward: 13 },
    ],
    boss: { hp: 4200, speed: 42, reward: 280 },
  },
];

const LEVEL_DAMAGE = [1, 1.7, 2.6];
const LEVEL_RANGE = [1, 1.08, 1.16];
const LEVEL_COOLDOWN = [1, 0.86, 0.76];
const LEVEL_SPLASH = [1, 1.1, 1.2];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function towerStats(kind: TowerKind, level: number): TowerStats {
  const def = TOWER_DEFS[kind];
  const index = clamp(level, 1, MAX_LEVEL) - 1;
  return {
    damage: Math.round(def.damage * LEVEL_DAMAGE[index]),
    range: Math.round(def.range * LEVEL_RANGE[index]),
    cooldown: Number((def.cooldown * LEVEL_COOLDOWN[index]).toFixed(2)),
    splash: def.splash * LEVEL_SPLASH[index],
    slow: def.slow,
    slowDuration: def.slowDuration * (1 + index * 0.15),
  };
}

function upgradeCost(kind: TowerKind, level: number): number {
  const base = TOWER_DEFS[kind].cost;
  return level <= 1 ? Math.round(base * 1.15) : Math.round(base * 1.8);
}

/* ========================================================================== */
/*  路径与网格                                                                 */
/* ========================================================================== */

/*
 * 画布世界固定为 600 × 800，6 × 8 个 100px 的格子。
 * 敌人在固定的折线路径上行进，路径占用的格子不能建塔。
 */
const PATH_MAP = [
  "......",
  "#####.",
  "....#.",
  ".####.",
  ".#....",
  ".####.",
  "....#.",
  "..###.",
];

const PATH_CELLS = new Set<string>();
for (let row = 0; row < ROWS; row += 1) {
  for (let col = 0; col < COLS; col += 1) {
    if (PATH_MAP[row]?.[col] === "#") PATH_CELLS.add(`${col},${row}`);
  }
}

function isPathCell(col: number, row: number): boolean {
  return PATH_CELLS.has(`${col},${row}`);
}

const PATH_POINTS: Vec[] = [
  { x: -0.7 * CELL, y: 1.5 * CELL },
  { x: 4.5 * CELL, y: 1.5 * CELL },
  { x: 4.5 * CELL, y: 3.5 * CELL },
  { x: 1.5 * CELL, y: 3.5 * CELL },
  { x: 1.5 * CELL, y: 5.5 * CELL },
  { x: 4.5 * CELL, y: 5.5 * CELL },
  { x: 4.5 * CELL, y: 7.5 * CELL },
  { x: 2.5 * CELL, y: 7.5 * CELL },
];

type PathSegment = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  start: number;
  length: number;
  angle: number;
};

const PATH_SEGMENTS: PathSegment[] = [];
let pathLength = 0;
for (let index = 0; index < PATH_POINTS.length - 1; index += 1) {
  const from = PATH_POINTS[index];
  const to = PATH_POINTS[index + 1];
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  PATH_SEGMENTS.push({
    x1: from.x,
    y1: from.y,
    x2: to.x,
    y2: to.y,
    start: pathLength,
    length,
    angle: Math.atan2(to.y - from.y, to.x - from.x),
  });
  pathLength += length;
}
const PATH_LENGTH = pathLength;

function pathAt(distance: number): { x: number; y: number; angle: number } {
  const d = clamp(distance, 0, PATH_LENGTH);
  for (const segment of PATH_SEGMENTS) {
    if (d <= segment.start + segment.length) {
      const t = segment.length > 0 ? (d - segment.start) / segment.length : 0;
      return {
        x: segment.x1 + (segment.x2 - segment.x1) * t,
        y: segment.y1 + (segment.y2 - segment.y1) * t,
        angle: segment.angle,
      };
    }
  }
  const last = PATH_SEGMENTS[PATH_SEGMENTS.length - 1] ?? {
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 0,
    start: 0,
    length: 0,
    angle: 0,
  };
  return { x: last.x2, y: last.y2, angle: last.angle };
}

const BASE: Vec = { x: 2.5 * CELL, y: 7.5 * CELL };

function cellCenter(col: number, row: number): Vec {
  return { x: (col + 0.5) * CELL, y: (row + 0.5) * CELL };
}

const STARS = Array.from({ length: 52 }, (_, index) => {
  const noise = (seed: number) => {
    const value = Math.sin(seed * 12.9898) * 43758.5453;
    return value - Math.floor(value);
  };
  return {
    x: noise(index + 1) * WORLD_W,
    y: noise(index + 101) * WORLD_H,
    r: 0.7 + noise(index + 201) * 1.7,
    a: 0.08 + noise(index + 301) * 0.32,
  };
});

/* ========================================================================== */
/*  存档                                                                       */
/* ========================================================================== */

function readStoredBest(key: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = Number(window.localStorage.getItem(key) ?? 0);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function writeStoredBest(key: string, value: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.floor(value))));
  } catch {
    // 隐私模式写不进去也不影响这一局。
  }
}

/* ========================================================================== */
/*  局面                                                                       */
/* ========================================================================== */

function buildSpawnQueue(spec: WaveSpec): Spawn[] {
  const queue: Spawn[] = [];
  let cursor = 1;
  for (const group of spec.groups) {
    const meta = ENEMY_META[group.kind];
    for (let index = 0; index < group.count; index += 1) {
      queue.push({
        at: cursor + index * group.interval,
        kind: group.kind,
        hp: group.hp,
        speed: group.speed,
        reward: group.reward,
        radius: meta.radius,
        damage: meta.damage,
      });
    }
    cursor += Math.max(0, group.count - 1) * group.interval + 1.2;
  }
  if (spec.boss) {
    const meta = ENEMY_META.boss;
    queue.push({
      at: cursor + 1,
      kind: "boss",
      hp: spec.boss.hp,
      speed: spec.boss.speed,
      reward: spec.boss.reward,
      radius: meta.radius,
      damage: meta.damage,
    });
  }
  return queue;
}

function createRun(phase: Phase): Run {
  const ready = phase === "ready";
  return {
    phase,
    gold: START_GOLD,
    lives: START_LIVES,
    wave: 0,
    score: 0,
    kills: 0,
    elapsed: 0,
    towers: [],
    enemies: [],
    effects: [],
    selectedTowerId: null,
    spawnQueue: [],
    spawnIndex: 0,
    waveActive: false,
    waveClock: 0,
    intermission: ready ? 0 : 3,
    banner:
      phase === "playing"
        ? {
            title: "准备防守",
            sub: "第一波怪潮即将抵达",
            time: 3,
            max: 3,
            tone: "wave",
          }
        : null,
    shake: 0,
    baseFlash: 0,
    nextId: 1,
    uiClock: 0,
  };
}

function selectedInfo(tower: Tower | null): SelectedInfo | null {
  if (!tower) return null;
  const stats = towerStats(tower.kind, tower.level);
  const maxed = tower.level >= MAX_LEVEL;
  return {
    id: tower.id,
    kind: tower.kind,
    level: tower.level,
    damage: stats.damage,
    range: stats.range,
    cooldown: stats.cooldown,
    splash: Math.round(stats.splash),
    upgradeCost: maxed ? null : upgradeCost(tower.kind, tower.level),
    sellValue: Math.floor(tower.spent * SELL_RATE),
    maxed,
  };
}

function snapshotUi(run: Run): Ui {
  const selectedTower =
    run.towers.find((tower) => tower.id === run.selectedTowerId) ?? null;
  return {
    phase: run.phase,
    gold: Math.max(0, Math.round(run.gold)),
    lives: Math.max(0, run.lives),
    wave: Math.max(1, run.wave),
    score: Math.max(0, Math.round(run.score)),
    kills: run.kills,
    selected: selectedInfo(selectedTower),
    intermission: Math.max(0, run.intermission),
    waveActive: run.waveActive,
  };
}

function pushEffect(run: Run, effect: Effect) {
  run.effects.push(effect);
  if (run.effects.length > 160) {
    run.effects.splice(0, run.effects.length - 160);
  }
}

function addRing(run: Run, x: number, y: number, color: string, size: number) {
  pushEffect(run, {
    kind: "ring",
    x,
    y,
    life: 0.45,
    max: 0.45,
    size,
    color,
  });
}

function addBlast(run: Run, x: number, y: number, color: string, size: number) {
  pushEffect(run, {
    kind: "blast",
    x,
    y,
    life: 0.4,
    max: 0.4,
    size,
    color,
  });
  for (let index = 0; index < 7; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const power = 40 + Math.random() * 110;
    pushEffect(run, {
      kind: "spark",
      x,
      y,
      vx: Math.cos(angle) * power,
      vy: Math.sin(angle) * power,
      life: 0.3 + Math.random() * 0.25,
      max: 0.55,
      size: 1.8 + Math.random() * 2.2,
      color,
    });
  }
}

function addFrost(run: Run, x: number, y: number) {
  pushEffect(run, {
    kind: "frost",
    x,
    y,
    life: 0.5,
    max: 0.5,
    size: 34,
    color: "#a5f3fc",
  });
}

function addText(run: Run, x: number, y: number, text: string, color: string) {
  pushEffect(run, {
    kind: "text",
    x,
    y,
    life: 0.85,
    max: 0.85,
    size: 19,
    color,
    text,
    vy: -28,
  });
}

function spawnEnemy(run: Run, spawn: Spawn) {
  const start = pathAt(0);
  run.enemies.push({
    id: run.nextId++,
    kind: spawn.kind,
    hp: spawn.hp,
    maxHp: spawn.hp,
    baseSpeed: spawn.speed,
    radius: spawn.radius,
    reward: spawn.reward,
    damage: spawn.damage,
    dist: 0,
    x: start.x,
    y: start.y,
    slowTime: 0,
    slowPower: 1,
    hitFlash: 0,
    wobble: Math.random() * Math.PI * 2,
    dead: false,
  });
  if (spawn.kind === "boss") {
    run.banner = {
      title: "最终 BOSS",
      sub: "深渊领主进入战场",
      time: 2.8,
      max: 2.8,
      tone: "boss",
    };
    run.shake = 12;
  }
}

function applySlow(enemy: Enemy, power: number, duration: number) {
  if (enemy.dead) return;
  const resist = enemy.kind === "boss" ? 0.55 : 0;
  const effective = clamp(1 - (1 - power) * (1 - resist), 0.2, 1);
  const nextDuration = duration * (enemy.kind === "boss" ? 0.7 : 1);
  enemy.slowPower =
    enemy.slowTime > 0
      ? Math.min(enemy.slowPower, effective)
      : effective;
  enemy.slowTime = Math.max(enemy.slowTime, nextDuration);
}

function hurtEnemy(run: Run, enemy: Enemy, amount: number) {
  if (enemy.dead || amount <= 0) return;
  enemy.hp -= amount;
  enemy.hitFlash = Math.max(enemy.hitFlash, 0.12);
  if (enemy.hp > 0) return;

  enemy.dead = true;
  run.gold += enemy.reward;
  run.score += enemy.reward * 3;
  run.kills += 1;
  addText(run, enemy.x, enemy.y - 26, `+${enemy.reward}`, "#fbbf24");

  if (enemy.kind === "boss") {
    run.gold += 60;
    run.score += 500;
    run.shake = 14;
    addBlast(run, enemy.x, enemy.y, "#fb7185", 130);
    addText(run, enemy.x, enemy.y - 52, "BOSS 击破", "#fda4af");
  } else {
    addBlast(run, enemy.x, enemy.y, ENEMY_META[enemy.kind].color, 30);
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT" ||
    element.isContentEditable
  );
}

/* ========================================================================== */
/*  绘制工具                                                                   */
/* ========================================================================== */

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function polygon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  sides: number,
  rotation = 0,
) {
  ctx.beginPath();
  for (let index = 0; index < sides; index += 1) {
    const angle = rotation + (index / sides) * Math.PI * 2;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawPath(ctx: CanvasRenderingContext2D, now: number) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const stroke = () => {
    ctx.beginPath();
    ctx.moveTo(PATH_POINTS[0].x, PATH_POINTS[0].y);
    for (let index = 1; index < PATH_POINTS.length; index += 1) {
      ctx.lineTo(PATH_POINTS[index].x, PATH_POINTS[index].y);
    }
    ctx.stroke();
  };

  ctx.strokeStyle = "rgba(56, 189, 248, 0.08)";
  ctx.lineWidth = 100;
  stroke();

  ctx.strokeStyle = "#0d1d2e";
  ctx.lineWidth = 82;
  stroke();

  ctx.strokeStyle = "rgba(94, 234, 255, 0.07)";
  ctx.lineWidth = 62;
  stroke();

  ctx.setLineDash([2, 18]);
  ctx.lineDashOffset = -now * 0.035;
  ctx.strokeStyle = "rgba(125, 211, 252, 0.24)";
  ctx.lineWidth = 2;
  stroke();
  ctx.setLineDash([]);

  // 路径方向箭头，让敌人朝向一眼可读。
  const step = 86;
  const offset = (now * 0.035) % step;
  for (let distance = offset; distance < PATH_LENGTH; distance += step) {
    const point = pathAt(distance);
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(point.angle);
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = "#7dd3fc";
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-4, -5);
    ctx.lineTo(-4, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  now: number,
  hover: HoverCell | null,
  buildKind: TowerKind,
  run: Run,
) {
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      if (isPathCell(col, row)) continue;
      const x = col * CELL;
      const y = row * CELL;
      roundedRect(ctx, x + 7, y + 7, CELL - 14, CELL - 14, 11);
      ctx.fillStyle = "rgba(148, 163, 184, 0.035)";
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = "rgba(125, 211, 252, 0.16)";
      ctx.beginPath();
      ctx.arc(x + 17, y + 17, 1.5, 0, Math.PI * 2);
      ctx.fill();

      const tower = run.towers.find((item) => item.col === col && item.row === row);
      if (tower) {
        const pulse = 0.06 + Math.sin(now * 0.002 + tower.id) * 0.02;
        roundedRect(ctx, x + 8, y + 8, CELL - 16, CELL - 16, 10);
        ctx.fillStyle =
          tower.kind === "arrow"
            ? `rgba(56, 189, 248, ${pulse + 0.035})`
            : tower.kind === "cannon"
              ? `rgba(251, 146, 60, ${pulse + 0.035})`
              : `rgba(103, 232, 249, ${pulse + 0.035})`;
        ctx.fill();
      }
    }
  }

  if (!hover) return;
  const isBlocked = isPathCell(hover.col, hover.row);
  const occupied = run.towers.some(
    (tower) => tower.col === hover.col && tower.row === hover.row,
  );
  if (isBlocked || occupied) return;

  const def = TOWER_DEFS[buildKind];
  const center = cellCenter(hover.col, hover.row);
  ctx.save();
  ctx.fillStyle = def.color;
  ctx.globalAlpha = 0.08;
  ctx.beginPath();
  ctx.arc(center.x, center.y, def.range, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.42;
  ctx.strokeStyle = def.color;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 8]);
  ctx.beginPath();
  ctx.arc(center.x, center.y, def.range, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.7;
  roundedRect(
    ctx,
    hover.col * CELL + 6,
    hover.row * CELL + 6,
    CELL - 12,
    CELL - 12,
    12,
  );
  ctx.strokeStyle = def.color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = def.color;
  polygon(ctx, center.x, center.y - 2, 18, 3, -Math.PI / 2);
  ctx.fill();
  ctx.restore();
}

function drawPortal(ctx: CanvasRenderingContext2D, now: number) {
  const pulse = 0.6 + Math.sin(now * 0.003) * 0.2;
  ctx.save();
  ctx.translate(6, 1.5 * CELL);
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 66);
  glow.addColorStop(0, `rgba(34, 211, 238, ${0.25 * pulse})`);
  glow.addColorStop(1, "rgba(34, 211, 238, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 66, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(103, 232, 249, 0.55)";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 7]);
  ctx.lineDashOffset = now * 0.02;
  ctx.beginPath();
  ctx.arc(0, 0, 35, -Math.PI / 2, Math.PI / 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawBase(ctx: CanvasRenderingContext2D, run: Run, now: number) {
  const ratio = clamp(run.lives / START_LIVES, 0, 1);
  const pulse = 0.85 + Math.sin(now * 0.0035) * 0.15;
  const low = run.lives <= 5;
  const coreColor = low ? "#fb7185" : "#fbbf24";

  ctx.save();
  ctx.translate(BASE.x, BASE.y);

  const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 105);
  glow.addColorStop(0, low ? "rgba(251, 113, 133, 0.3)" : "rgba(245, 158, 11, 0.24)");
  glow.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 105, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.rotate(now * 0.00022);
  ctx.strokeStyle = `rgba(251, 191, 36, ${0.28 * pulse})`;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([9, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, 58, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  polygon(ctx, 0, 0, 46, 6, Math.PI / 6);
  const plate = ctx.createLinearGradient(0, -46, 0, 46);
  plate.addColorStop(0, "#1b334b");
  plate.addColorStop(1, "#081522");
  ctx.fillStyle = plate;
  ctx.fill();
  ctx.strokeStyle = "rgba(251, 191, 36, 0.54)";
  ctx.lineWidth = 2;
  ctx.stroke();

  polygon(ctx, 0, 0, 36, 6, Math.PI / 6);
  ctx.strokeStyle = "rgba(125, 211, 252, 0.22)";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const core = ctx.createRadialGradient(-6, -8, 2, 0, 0, 24);
  core.addColorStop(0, "#fff7d6");
  core.addColorStop(0.45, coreColor);
  core.addColorStop(1, low ? "#7f1d2f" : "#92400e");
  ctx.fillStyle = core;
  polygon(ctx, 0, -1, 21, 4, Math.PI / 4);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.38)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 基地生命环
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(3, 10, 20, 0.7)";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(0, 0, 57, -Math.PI / 2, Math.PI * 1.5);
  ctx.stroke();
  ctx.strokeStyle = low ? "#fb7185" : ratio > 0.55 ? "#34d399" : "#fbbf24";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, 57, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
  ctx.stroke();
  ctx.lineCap = "butt";

  ctx.fillStyle = "rgba(254, 243, 199, 0.72)";
  ctx.font = `600 15px ${ISLAND}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("基地", 0, -69);
  ctx.fillStyle = "rgba(226, 232, 240, 0.5)";
  ctx.font = `500 11px ${ISLAND}`;
  ctx.fillText(`${Math.max(0, run.lives)} / ${START_LIVES}`, 0, 70);

  if (low) {
    ctx.strokeStyle = `rgba(251, 113, 133, ${0.35 + Math.sin(now * 0.01) * 0.2})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 70, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTower(
  ctx: CanvasRenderingContext2D,
  tower: Tower,
  selected: boolean,
  now: number,
) {
  const def = TOWER_DEFS[tower.kind];
  const center = cellCenter(tower.col, tower.row);
  const x = center.x;
  const y = center.y;

  ctx.save();
  ctx.translate(x, y);

  if (selected) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, 38, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const base = ctx.createLinearGradient(0, -30, 0, 32);
  base.addColorStop(0, "#1b3148");
  base.addColorStop(1, "#081421");
  ctx.fillStyle = base;
  ctx.beginPath();
  ctx.arc(0, 2, 33, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `${def.color}66`;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.strokeStyle = `${def.color}30`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 2, 25, 0, Math.PI * 2);
  ctx.stroke();

  if (tower.kind === "arrow") {
    ctx.save();
    ctx.rotate(tower.angle);
    ctx.fillStyle = "#0b1725";
    roundedRect(ctx, -12, -8, 35, 16, 7);
    ctx.fill();
    ctx.strokeStyle = `${def.color}`;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.strokeStyle = def.color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(-4, 0, 17, -1.05, 1.05);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-4, -17);
    ctx.lineTo(-4, 17);
    ctx.stroke();

    ctx.fillStyle = def.color;
    ctx.beginPath();
    ctx.moveTo(30, 0);
    ctx.lineTo(13, -9);
    ctx.lineTo(13, 9);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
    ctx.beginPath();
    ctx.arc(4, 0, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (tower.kind === "cannon") {
    ctx.save();
    ctx.rotate(tower.angle);
    ctx.fillStyle = "#0b1725";
    roundedRect(ctx, -8, -10, 37, 20, 7);
    ctx.fill();
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    const muzzle = ctx.createRadialGradient(29, 0, 2, 29, 0, 12);
    muzzle.addColorStop(0, "#fff3d6");
    muzzle.addColorStop(0.4, def.color);
    muzzle.addColorStop(1, "#7c2d12");
    ctx.fillStyle = muzzle;
    ctx.beginPath();
    ctx.arc(29, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f97316";
    ctx.beginPath();
    ctx.arc(-2, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 237, 213, 0.5)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  } else {
    const spin = now * 0.0012 + tower.id;
    ctx.save();
    ctx.rotate(Math.sin(spin * 0.6) * 0.12);
    const crystal = ctx.createLinearGradient(-16, -22, 16, 18);
    crystal.addColorStop(0, "#ecfeff");
    crystal.addColorStop(0.45, "#67e8f9");
    crystal.addColorStop(1, "#0e7490");
    ctx.fillStyle = crystal;
    polygon(ctx, 0, -4, 19, 4, Math.PI / 4);
    ctx.fill();
    ctx.strokeStyle = "rgba(236, 254, 255, 0.8)";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = "rgba(14, 116, 144, 0.9)";
    polygon(ctx, 0, -4, 8, 4, Math.PI / 4);
    ctx.fill();

    for (let index = 0; index < 3; index += 1) {
      const angle = spin + (index / 3) * Math.PI * 2;
      ctx.fillStyle = "rgba(165, 243, 252, 0.72)";
      ctx.beginPath();
      ctx.arc(Math.cos(angle) * 27, -4 + Math.sin(angle) * 27, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 等级提示点
  for (let index = 0; index < MAX_LEVEL; index += 1) {
    ctx.fillStyle =
      index < tower.level ? def.color : "rgba(226, 232, 240, 0.16)";
    ctx.beginPath();
    ctx.arc(-8 + index * 8, 30, index < tower.level ? 2.4 : 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawEnemyBody(
  ctx: CanvasRenderingContext2D,
  enemy: Enemy,
  now: number,
) {
  const meta = ENEMY_META[enemy.kind];
  const x = enemy.x;
  const y = enemy.y;
  const radius = enemy.radius;
  const pulse = 0.9 + Math.sin(now * 0.008 + enemy.wobble) * 0.1;
  const point = pathAt(enemy.dist);

  ctx.save();
  ctx.translate(x, y);

  if (enemy.slowTime > 0) {
    ctx.strokeStyle = "rgba(165, 243, 252, 0.72)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 5]);
    ctx.lineDashOffset = now * 0.02;
    ctx.beginPath();
    ctx.arc(0, 0, radius + 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (enemy.kind === "runner") {
    ctx.save();
    ctx.rotate(point.angle);
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = "#fbbf24";
    ctx.beginPath();
    ctx.moveTo(-radius * 1.4, 0);
    ctx.lineTo(-radius * 2.5, -radius * 0.55);
    ctx.lineTo(-radius * 2.5, radius * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.moveTo(radius, 0);
    ctx.lineTo(-radius * 0.7, -radius);
    ctx.lineTo(-radius * 0.35, 0);
    ctx.lineTo(-radius * 0.7, radius);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 247, 214, 0.72)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  } else if (enemy.kind === "tank") {
    ctx.save();
    ctx.rotate(now * 0.0004 + enemy.wobble);
    polygon(ctx, 0, 0, radius, 6, Math.PI / 6);
    const tankGradient = ctx.createLinearGradient(-radius, -radius, radius, radius);
    tankGradient.addColorStop(0, "#c4b5fd");
    tankGradient.addColorStop(0.5, "#8b5cf6");
    tankGradient.addColorStop(1, "#4c1d95");
    ctx.fillStyle = tankGradient;
    ctx.fill();
    ctx.strokeStyle = "rgba(237, 233, 254, 0.58)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    polygon(ctx, 0, 0, radius * 0.62, 3, Math.PI / 2);
    ctx.fillStyle = "rgba(76, 29, 149, 0.82)";
    ctx.fill();
    ctx.restore();
  } else if (enemy.kind === "boss") {
    const aura = ctx.createRadialGradient(0, 0, radius * 0.4, 0, 0, radius * 1.9);
    aura.addColorStop(0, "rgba(251, 113, 133, 0.24)");
    aura.addColorStop(1, "rgba(251, 113, 133, 0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.rotate(-now * 0.0004);
    ctx.strokeStyle = "rgba(253, 164, 175, 0.5)";
    ctx.lineWidth = 2;
    ctx.setLineDash([9, 9]);
    ctx.beginPath();
    ctx.arc(0, 0, radius + 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let index = 0; index < 4; index += 1) {
      const angle = (index / 4) * Math.PI * 2;
      ctx.fillStyle = "rgba(254, 205, 211, 0.8)";
      polygon(
        ctx,
        Math.cos(angle) * (radius + 22),
        Math.sin(angle) * (radius + 22),
        4,
        3,
        angle,
      );
      ctx.fill();
    }
    ctx.restore();

    const body = ctx.createRadialGradient(-9, -12, 4, 0, 0, radius);
    body.addColorStop(0, "#fecdd3");
    body.addColorStop(0.35, "#fb7185");
    body.addColorStop(1, "#7f1d1d");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 228, 230, 0.8)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // 王冠
    ctx.fillStyle = "#fbbf24";
    ctx.beginPath();
    ctx.moveTo(-radius * 0.62, -radius * 0.68);
    ctx.lineTo(-radius * 0.72, -radius * 1.15);
    ctx.lineTo(-radius * 0.26, -radius * 0.88);
    ctx.lineTo(0, -radius * 1.28);
    ctx.lineTo(radius * 0.26, -radius * 0.88);
    ctx.lineTo(radius * 0.72, -radius * 1.15);
    ctx.lineTo(radius * 0.62, -radius * 0.68);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#450a0a";
    ctx.beginPath();
    ctx.ellipse(-radius * 0.32, -radius * 0.08, radius * 0.15, radius * 0.24, -0.2, 0, Math.PI * 2);
    ctx.ellipse(radius * 0.32, -radius * 0.08, radius * 0.15, radius * 0.24, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fef2f2";
    ctx.beginPath();
    ctx.arc(-radius * 0.3, -radius * 0.13, 2.4, 0, Math.PI * 2);
    ctx.arc(radius * 0.3, -radius * 0.13, 2.4, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const body = ctx.createRadialGradient(-5, -7, 2, 0, 0, radius * 1.1);
    body.addColorStop(0, "#d1fae5");
    body.addColorStop(0.35, meta.color);
    body.addColorStop(1, "#065f46");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(0, 0, radius * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(209, 250, 229, 0.52)";
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.fillStyle = "rgba(6, 78, 59, 0.8)";
    ctx.beginPath();
    ctx.arc(-5, -2, 2.4, 0, Math.PI * 2);
    ctx.arc(5, -2, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(6, 78, 59, 0.7)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-5, 7);
    ctx.lineTo(5, 7);
    ctx.stroke();
  }

  if (enemy.hitFlash > 0) {
    ctx.globalAlpha = Math.min(0.6, enemy.hitFlash * 4);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  if (enemy.kind !== "boss") {
    const width = Math.max(28, radius * 2.2);
    const ratio = clamp(enemy.hp / enemy.maxHp, 0, 1);
    const top = y - radius - 12;
    roundedRect(ctx, x - width / 2, top, width, 5, 2.5);
    ctx.fillStyle = "rgba(2, 8, 16, 0.7)";
    ctx.fill();
    if (ratio > 0) {
      roundedRect(ctx, x - width / 2, top, Math.max(2, width * ratio), 5, 2.5);
      ctx.fillStyle = ratio > 0.5 ? "#34d399" : ratio > 0.25 ? "#fbbf24" : "#fb7185";
      ctx.fill();
    }
  }
}

function drawEffects(ctx: CanvasRenderingContext2D, run: Run) {
  for (const effect of run.effects) {
    const alpha = clamp(effect.life / effect.max, 0, 1);
    const progress = 1 - alpha;
    ctx.save();
    ctx.globalAlpha = alpha;

    if (effect.kind === "tracer") {
      ctx.strokeStyle = effect.color;
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(effect.x, effect.y);
      ctx.lineTo(effect.x2 ?? effect.x, effect.y2 ?? effect.y);
      ctx.stroke();
    } else if (effect.kind === "blast") {
      const radius = effect.size * (0.25 + progress * 0.9);
      const glow = ctx.createRadialGradient(
        effect.x,
        effect.y,
        2,
        effect.x,
        effect.y,
        radius,
      );
      glow.addColorStop(0, "rgba(255, 247, 237, 0.8)");
      glow.addColorStop(0.4, effect.color);
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(effect.x, effect.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = effect.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(effect.x, effect.y, radius * 0.85, 0, Math.PI * 2);
      ctx.stroke();
    } else if (effect.kind === "frost") {
      const radius = effect.size * (0.6 + progress * 1.6);
      ctx.fillStyle = "rgba(165, 243, 252, 0.16)";
      ctx.beginPath();
      ctx.arc(effect.x, effect.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = effect.color;
      ctx.lineWidth = 1.8;
      for (let index = 0; index < 6; index += 1) {
        const angle = (index / 6) * Math.PI * 2 + progress;
        ctx.beginPath();
        ctx.moveTo(effect.x, effect.y);
        ctx.lineTo(
          effect.x + Math.cos(angle) * radius,
          effect.y + Math.sin(angle) * radius,
        );
        ctx.stroke();
      }
    } else if (effect.kind === "text") {
      ctx.fillStyle = effect.color;
      ctx.font = `800 ${effect.size}px ${ISLAND}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0, 0, 0, 0.75)";
      ctx.shadowBlur = 6;
      ctx.fillText(effect.text ?? "", effect.x, effect.y);
      ctx.shadowBlur = 0;
    } else if (effect.kind === "spark") {
      ctx.fillStyle = effect.color;
      ctx.beginPath();
      ctx.arc(effect.x, effect.y, effect.size * (0.4 + alpha), 0, Math.PI * 2);
      ctx.fill();
    } else {
      const radius = effect.size * (0.4 + progress);
      ctx.strokeStyle = effect.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(effect.x, effect.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawBossBar(ctx: CanvasRenderingContext2D, run: Run) {
  const boss = run.enemies.find((enemy) => enemy.kind === "boss" && !enemy.dead);
  if (!boss) return;
  const ratio = clamp(boss.hp / boss.maxHp, 0, 1);
  const x = 30;
  const y = 16;
  const width = WORLD_W - 60;
  const height = 58;

  roundedRect(ctx, x, y, width, height, 13);
  ctx.fillStyle = "rgba(5, 12, 22, 0.86)";
  ctx.fill();
  ctx.strokeStyle = "rgba(251, 113, 133, 0.38)";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.fillStyle = "#fda4af";
  ctx.font = `700 17px ${ISLAND}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("最终 BOSS · 深渊领主", x + 16, y + 18);
  ctx.fillStyle = "rgba(254, 205, 211, 0.72)";
  ctx.font = `600 13px ${ISLAND}`;
  ctx.textAlign = "right";
  ctx.fillText(`${Math.ceil(Math.max(0, boss.hp))} / ${boss.maxHp}`, x + width - 16, y + 18);

  roundedRect(ctx, x + 16, y + 32, width - 32, 10, 5);
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fill();
  if (ratio > 0) {
    roundedRect(ctx, x + 16, y + 32, Math.max(4, (width - 32) * ratio), 10, 5);
    const gradient = ctx.createLinearGradient(x, 0, x + width, 0);
    gradient.addColorStop(0, "#fb7185");
    gradient.addColorStop(1, "#f59e0b");
    ctx.fillStyle = gradient;
    ctx.fill();
  }
}

function drawBanner(ctx: CanvasRenderingContext2D, run: Run) {
  if (run.phase !== "playing") return;

  if (!run.waveActive && run.intermission > 0) {
    const label = run.wave <= 0 ? "准备防守" : "下一波";
    const text = run.wave <= 0 ? "第一波即将抵达" : `${label} ${run.intermission.toFixed(1)}s`;
    const width = 196;
    roundedRect(ctx, WORLD_W / 2 - width / 2, 92, width, 38, 19);
    ctx.fillStyle = "rgba(4, 12, 22, 0.8)";
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 191, 36, 0.32)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = "rgba(254, 243, 199, 0.88)";
    ctx.font = `600 17px ${ISLAND}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, WORLD_W / 2, 112);
  }

  const banner = run.banner;
  if (!banner || banner.time <= 0) return;
  const elapsed = banner.max - banner.time;
  const alpha = clamp(Math.min(elapsed / 0.18, banner.time / 0.5), 0, 1);
  const tones: Record<BannerTone, string> = {
    wave: "#fbbf24",
    boss: "#fb7185",
    good: "#34d399",
    bad: "#f87171",
  };
  const color = tones[banner.tone];

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(0, (1 - clamp(elapsed / 0.25, 0, 1)) * 14);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
  ctx.shadowBlur = 18;
  ctx.fillStyle = "#f8fafc";
  ctx.font = `800 44px ${ISLAND}`;
  ctx.fillText(banner.title, WORLD_W / 2, 300);
  ctx.shadowBlur = 0;
  ctx.fillStyle = color;
  ctx.font = `700 17px ${ISLAND}`;
  ctx.fillText(banner.sub, WORLD_W / 2, 338);
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha * 0.5;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(WORLD_W / 2 - 56, 362);
  ctx.lineTo(WORLD_W / 2 + 56, 362);
  ctx.stroke();
  ctx.restore();
}

/* ========================================================================== */
/*  组件                                                                       */
/* ========================================================================== */

export function TowerDefenseGame({
  game,
  me,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = variant?.trim() ? variant.trim() : game.defaultVariant;
  const variantLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ??
    activeVariant;
  const bestKey = `paopao:towerdefense-best:v1:${me.id}:${activeVariant}`;

  const [boot] = useState<Run>(() => createRun("ready"));
  const runRef = useRef<Run>(boot);
  const [ui, setUi] = useState<Ui>(() => snapshotUi(boot));
  const [buildKind, setBuildKind] = useState<TowerKind>("arrow");
  const [result, setResult] = useState<ResultView | null>(null);
  const [hint, setHint] = useState("");
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );

  const buildKindRef = useRef<TowerKind>("arrow");
  buildKindRef.current = buildKind;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const hoverRef = useRef<HoverCell | null>(null);
  const reportedRef = useRef(false);
  const hintTimerRef = useRef<number | null>(null);

  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;

  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;

  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ??
    stat?.bestScore ??
    0;
  const statPlays =
    stat?.variants.find((item) => item.variant === activeVariant)?.plays ??
    stat?.plays ??
    0;
  const statBestRef = useRef(statBest);
  statBestRef.current = statBest;

  const best = Math.max(statBest, localBest, ui.score);

  const propsRef = useRef({ gameId: game.id, variant: activeVariant, onResult, onNotice });
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  };

  const accentStyle = {
    "--td-accent": game.accent || "#f59e0b",
    "--td-accent-2": game.accent2 || "#0ea5e9",
    "--td-deep": game.deep || "#101827",
  } as CSSProperties;

  const publish = useCallback(() => {
    setUi(snapshotUi(runRef.current));
  }, []);

  const showHint = useCallback((text: string) => {
    setHint(text);
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
    }
    hintTimerRef.current = window.setTimeout(() => {
      setHint("");
      hintTimerRef.current = null;
    }, 1900);
  }, []);

  useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setLocalBest(readStoredBest(bestKey));
  }, [bestKey]);

  const finish = useCallback(
    (win: boolean) => {
      const run = runRef.current;
      if (run.phase !== "playing" && run.phase !== "paused") return;
      run.phase = win ? "won" : "lost";
      run.selectedTowerId = null;

      if (win) {
        // 胜利奖励：基础 + 剩余基地生命，让稳守更有分。
        run.score += 500 + Math.max(0, run.lives) * 50;
      }

      const durationMs = Math.round(run.elapsed * 1000);
      const finalScore = Math.max(0, Math.round(run.score));
      const previousBest = Math.max(statBestRef.current, localBestRef.current);
      const newBest = finalScore > previousBest;

      if (finalScore > localBestRef.current) {
        localBestRef.current = finalScore;
        setLocalBest(finalScore);
        writeStoredBest(bestKeyRef.current, finalScore);
      }

      setResult({
        win,
        score: finalScore,
        wave: Math.max(1, run.wave),
        kills: run.kills,
        durationMs,
        newBest,
      });
      publish();

      if (reportedRef.current) return;
      reportedRef.current = true;
      const props = propsRef.current;
      props.onResult({
        gameId: props.gameId,
        variant: props.variant,
        mode: "solo",
        result: win ? "win" : "complete",
        score: finalScore,
        durationMs,
        detail: win
          ? `守住 10 波 · 击杀 ${run.kills} · 剩余生命 ${Math.max(0, run.lives)}`
          : `第 ${Math.max(1, run.wave)} 波失守 · 击杀 ${run.kills}`,
      });
      props.onNotice(
        win
          ? `基地守住了！本局 ${finalScore} 分，已记入战绩`
          : `基地失守 · 第 ${Math.max(1, run.wave)} 波，本局 ${finalScore} 分已记入战绩`,
      );
    },
    [publish],
  );

  const startRun = useCallback(() => {
    runRef.current = createRun("playing");
    reportedRef.current = false;
    hoverRef.current = null;
    setResult(null);
    setHint("");
    publish();
  }, [publish]);

  const chooseBuildKind = useCallback(
    (kind: TowerKind) => {
      setBuildKind(kind);
      buildKindRef.current = kind;
      // 选塔代表进入建造模式，收起上一座塔的升级面板。
      runRef.current.selectedTowerId = null;
      publish();
    },
    [publish],
  );

  const togglePause = useCallback(() => {
    const run = runRef.current;
    if (run.phase === "playing") {
      run.phase = "paused";
      publish();
    } else if (run.phase === "paused") {
      run.phase = "playing";
      publish();
    }
  }, [publish]);

  const beginWave = useCallback(
    (run: Run, nextWave: number) => {
      const spec = WAVES[nextWave - 1];
      if (!spec) return;
      run.wave = nextWave;
      run.waveActive = true;
      run.waveClock = 0;
      run.spawnIndex = 0;
      run.spawnQueue = buildSpawnQueue(spec);
      run.intermission = 0;
      const final = nextWave >= TOTAL_WAVES;
      run.banner = {
        title: `第 ${nextWave} 波`,
        sub: final ? "最终 BOSS 即将入场" : "怪潮来袭，守住基地",
        time: 2.2,
        max: 2.2,
        tone: final ? "boss" : "wave",
      };
      publish();
    },
    [publish],
  );

  const updateEffects = useCallback((run: Run, dt: number) => {
    for (let index = run.effects.length - 1; index >= 0; index -= 1) {
      const effect = run.effects[index];
      effect.life -= dt;
      if (effect.life <= 0) {
        run.effects.splice(index, 1);
        continue;
      }
      if (effect.kind === "text") {
        effect.y += (effect.vy ?? -26) * dt;
      } else if (effect.kind === "spark") {
        effect.x += (effect.vx ?? 0) * dt;
        effect.y += (effect.vy ?? 0) * dt;
        effect.vy = (effect.vy ?? 0) + 150 * dt;
      }
    }
  }, []);

  const updateEnemies = useCallback(
    (run: Run, dt: number) => {
      for (const enemy of run.enemies) {
        if (enemy.dead) continue;
        if (enemy.hitFlash > 0) {
          enemy.hitFlash = Math.max(0, enemy.hitFlash - dt);
        }
        if (enemy.slowTime > 0) {
          enemy.slowTime = Math.max(0, enemy.slowTime - dt);
          if (enemy.slowTime === 0) enemy.slowPower = 1;
        }
        const slow = enemy.slowTime > 0 ? enemy.slowPower : 1;
        enemy.dist += enemy.baseSpeed * slow * dt;
        const point = pathAt(enemy.dist);
        enemy.x = point.x;
        enemy.y = point.y;

        if (enemy.dist >= PATH_LENGTH) {
          enemy.dead = true;
          run.lives = Math.max(0, run.lives - enemy.damage);
          run.baseFlash = 0.8;
          run.shake = Math.min(16, run.shake + 7);
          addRing(run, BASE.x, BASE.y, "#fb7185", 78);
          addText(run, BASE.x, BASE.y - 72, `-${enemy.damage}`, "#fb7185");
          if (run.lives <= 0) {
            finish(false);
            return;
          }
        }
      }
    },
    [finish],
  );

  const fireTower = useCallback(
    (run: Run, tower: Tower, target: Enemy, stats: TowerStats) => {
      const center = cellCenter(tower.col, tower.row);
      const muzzleX = center.x + Math.cos(tower.angle) * 27;
      const muzzleY = center.y + Math.sin(tower.angle) * 27;
      const def = TOWER_DEFS[tower.kind];

      addRing(run, muzzleX, muzzleY, def.color, 16);

      if (tower.kind === "arrow") {
        pushEffect(run, {
          kind: "tracer",
          x: muzzleX,
          y: muzzleY,
          x2: target.x,
          y2: target.y,
          life: 0.14,
          max: 0.14,
          size: 2,
          color: "#e0f2fe",
        });
        hurtEnemy(run, target, stats.damage);
        return;
      }

      if (tower.kind === "cannon") {
        pushEffect(run, {
          kind: "tracer",
          x: muzzleX,
          y: muzzleY,
          x2: target.x,
          y2: target.y,
          life: 0.18,
          max: 0.18,
          size: 2,
          color: "#fed7aa",
        });
        addBlast(run, target.x, target.y, "#fb923c", stats.splash);
        for (const enemy of run.enemies) {
          if (enemy.dead) continue;
          if (Math.hypot(enemy.x - target.x, enemy.y - target.y) <= stats.splash + enemy.radius) {
            hurtEnemy(run, enemy, stats.damage);
          }
        }
        return;
      }

      addFrost(run, target.x, target.y);
      for (const enemy of run.enemies) {
        if (enemy.dead) continue;
        if (Math.hypot(enemy.x - target.x, enemy.y - target.y) <= stats.splash + enemy.radius) {
          hurtEnemy(run, enemy, stats.damage);
          applySlow(enemy, stats.slow, stats.slowDuration);
        }
      }
    },
    [],
  );

  const updateTowers = useCallback(
    (run: Run, dt: number) => {
      for (const tower of run.towers) {
        tower.cooldown = Math.max(0, tower.cooldown - dt);
        if (tower.cooldown > 0) continue;
        const stats = towerStats(tower.kind, tower.level);
        const center = cellCenter(tower.col, tower.row);
        let target: Enemy | null = null;
        let bestProgress = -1;
        for (const enemy of run.enemies) {
          if (enemy.dead) continue;
          const dx = enemy.x - center.x;
          const dy = enemy.y - center.y;
          const radius = stats.range + enemy.radius;
          if (dx * dx + dy * dy > radius * radius) continue;
          if (enemy.dist > bestProgress) {
            bestProgress = enemy.dist;
            target = enemy;
          }
        }
        if (!target) continue;
        tower.angle = Math.atan2(target.y - center.y, target.x - center.x);
        tower.cooldown = stats.cooldown;
        fireTower(run, tower, target, stats);
        if (run.phase !== "playing") return;
      }
    },
    [fireTower],
  );

  const update = useCallback(
    (dt: number) => {
      const run = runRef.current;
      if (run.phase !== "playing") return;

      run.elapsed += dt;
      run.uiClock += dt;
      run.shake = Math.max(0, run.shake - dt * 26);
      run.baseFlash = Math.max(0, run.baseFlash - dt * 1.8);

      if (run.banner) {
        run.banner.time = Math.max(0, run.banner.time - dt);
        if (run.banner.time <= 0) run.banner = null;
      }
      updateEffects(run, dt);

      if (!run.waveActive) {
        run.intermission = Math.max(0, run.intermission - dt);
        if (run.intermission <= 0) {
          beginWave(run, run.wave + 1);
        }
      } else {
        run.waveClock += dt;
        while (run.spawnIndex < run.spawnQueue.length) {
          const spawn = run.spawnQueue[run.spawnIndex];
          if (!spawn || spawn.at > run.waveClock) break;
          spawnEnemy(run, spawn);
          run.spawnIndex += 1;
        }
      }

      updateEnemies(run, dt);
      if (run.phase !== "playing") {
        publish();
        return;
      }

      updateTowers(run, dt);
      if (run.phase !== "playing") {
        publish();
        return;
      }

      if (run.enemies.some((enemy) => enemy.dead)) {
        run.enemies = run.enemies.filter((enemy) => !enemy.dead);
      }

      if (
        run.waveActive &&
        run.spawnIndex >= run.spawnQueue.length &&
        run.enemies.length === 0
      ) {
        const cleared = run.wave;
        const bonus = 25 + cleared * 5;
        run.gold += bonus;
        run.score += 80 + cleared * 40;

        if (cleared >= TOTAL_WAVES) {
          finish(true);
          publish();
          return;
        }

        run.waveActive = false;
        run.intermission = 4.2;
        run.banner = {
          title: `第 ${cleared} 波守住`,
          sub: `+${bonus} 金币 · 下一波即将到来`,
          time: 3.2,
          max: 3.2,
          tone: "good",
        };
        publish();
      }

      if (run.uiClock >= 0.15) {
        run.uiClock = 0;
        publish();
      }
    },
    [beginWave, finish, publish, updateEffects, updateEnemies, updateTowers],
  );

  const brushTower = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const run = runRef.current;
      if (run.phase !== "playing") return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const worldX = ((event.clientX - rect.left) / rect.width) * WORLD_W;
      const worldY = ((event.clientY - rect.top) / rect.height) * WORLD_H;
      const col = Math.floor(worldX / CELL);
      const row = Math.floor(worldY / CELL);
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return;

      const existing = run.towers.find(
        (tower) => tower.col === col && tower.row === row,
      );
      if (existing) {
        run.selectedTowerId =
          run.selectedTowerId === existing.id ? null : existing.id;
        publish();
        return;
      }

      if (isPathCell(col, row)) {
        run.selectedTowerId = null;
        publish();
        showHint("路径是敌人的通道，不能建塔");
        return;
      }

      const def = TOWER_DEFS[buildKindRef.current];
      if (run.gold < def.cost) {
        showHint(`金币不足：${def.name}需要 ${def.cost} 金币`);
        return;
      }

      const center = cellCenter(col, row);
      run.gold -= def.cost;
      run.towers.push({
        id: run.nextId++,
        kind: buildKindRef.current,
        col,
        row,
        level: 1,
        cooldown: 0.25,
        angle: -Math.PI / 2,
        spent: def.cost,
        kills: 0,
      });
      run.selectedTowerId = null;
      addRing(run, center.x, center.y, def.color, 44);
      addText(run, center.x, center.y - 34, `-${def.cost}`, "#fbbf24");
      publish();
    },
    [publish, showHint],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      brushTower(event);
    },
    [brushTower],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (event.pointerType !== "mouse") return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const worldX = ((event.clientX - rect.left) / rect.width) * WORLD_W;
      const worldY = ((event.clientY - rect.top) / rect.height) * WORLD_H;
      const col = Math.floor(worldX / CELL);
      const row = Math.floor(worldY / CELL);
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS) {
        hoverRef.current = null;
        return;
      }
      hoverRef.current = { col, row };
    },
    [],
  );

  const handlePointerLeave = useCallback(() => {
    hoverRef.current = null;
  }, []);

  const upgradeSelected = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "playing") return;
    const tower = run.towers.find((item) => item.id === run.selectedTowerId);
    if (!tower) return;
    if (tower.level >= MAX_LEVEL) {
      showHint("该防御塔已经满级");
      return;
    }
    const cost = upgradeCost(tower.kind, tower.level);
    if (run.gold < cost) {
      showHint(`金币不足：升级需要 ${cost} 金币`);
      return;
    }
    run.gold -= cost;
    tower.level += 1;
    tower.spent += cost;
    tower.cooldown = Math.min(tower.cooldown, 0.15);
    const center = cellCenter(tower.col, tower.row);
    addRing(run, center.x, center.y, TOWER_DEFS[tower.kind].color, 46);
    addText(run, center.x, center.y - 36, `Lv.${tower.level}`, "#fbbf24");
    publish();
  }, [publish, showHint]);

  const sellSelected = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "playing") return;
    const tower = run.towers.find((item) => item.id === run.selectedTowerId);
    if (!tower) return;
    const refund = Math.floor(tower.spent * SELL_RATE);
    run.gold += refund;
    run.towers = run.towers.filter((item) => item.id !== tower.id);
    run.selectedTowerId = null;
    const center = cellCenter(tower.col, tower.row);
    addRing(run, center.x, center.y, "#fbbf24", 38);
    addText(run, center.x, center.y - 32, `+${refund}`, "#fbbf24");
    publish();
    showHint(`已出售${TOWER_DEFS[tower.kind].name}，返还 ${refund} 金币`);
  }, [publish, showHint]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!canvas || !ctx || size.w < 2 || size.h < 2) return;

    const run = runRef.current;
    const now = performance.now();
    const scale = Math.min(size.w / WORLD_W, size.h / WORLD_H);
    const offsetX = (size.w - WORLD_W * scale) / 2;
    const offsetY = (size.h - WORLD_H * scale) / 2;
    const shakeX = run.shake > 0 ? (Math.random() - 0.5) * run.shake : 0;
    const shakeY = run.shake > 0 ? (Math.random() - 0.5) * run.shake : 0;

    ctx.clearRect(0, 0, size.w, size.h);

    const page = ctx.createLinearGradient(0, 0, 0, size.h);
    page.addColorStop(0, "#071321");
    page.addColorStop(0.55, "#050c16");
    page.addColorStop(1, "#03070d");
    ctx.fillStyle = page;
    ctx.fillRect(0, 0, size.w, size.h);

    ctx.save();
    ctx.translate(offsetX + shakeX, offsetY + shakeY);
    ctx.scale(scale, scale);

    const background = ctx.createLinearGradient(0, 0, 0, WORLD_H);
    background.addColorStop(0, "#0a1a2d");
    background.addColorStop(0.42, "#081422");
    background.addColorStop(1, "#050b13");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    const topGlow = ctx.createRadialGradient(60, 20, 0, 60, 20, 360);
    topGlow.addColorStop(0, "rgba(14, 165, 233, 0.16)");
    topGlow.addColorStop(1, "rgba(14, 165, 233, 0)");
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    const bottomGlow = ctx.createRadialGradient(
      WORLD_W - 20,
      WORLD_H - 40,
      0,
      WORLD_W - 20,
      WORLD_H - 40,
      420,
    );
    bottomGlow.addColorStop(0, "rgba(245, 158, 11, 0.12)");
    bottomGlow.addColorStop(1, "rgba(245, 158, 11, 0)");
    ctx.fillStyle = bottomGlow;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    for (let index = 0; index < STARS.length; index += 1) {
      const star = STARS[index];
      ctx.globalAlpha = star.a * (0.72 + 0.28 * Math.sin(now * 0.0012 + index));
      ctx.fillStyle = "#dff4ff";
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    drawPath(ctx, now);
    drawGrid(ctx, now, hoverRef.current, buildKindRef.current, run);
    drawPortal(ctx, now);
    drawBase(ctx, run, now);

    const selectedTower =
      run.towers.find((tower) => tower.id === run.selectedTowerId) ?? null;
    if (selectedTower) {
      const stats = towerStats(selectedTower.kind, selectedTower.level);
      const center = cellCenter(selectedTower.col, selectedTower.row);
      const def = TOWER_DEFS[selectedTower.kind];
      ctx.save();
      ctx.fillStyle = def.color;
      ctx.globalAlpha = 0.07;
      ctx.beginPath();
      ctx.arc(center.x, center.y, stats.range, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 2;
      ctx.setLineDash([9, 9]);
      ctx.lineDashOffset = -now * 0.02;
      ctx.beginPath();
      ctx.arc(center.x, center.y, stats.range, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      roundedRect(
        ctx,
        selectedTower.col * CELL + 4,
        selectedTower.row * CELL + 4,
        CELL - 8,
        CELL - 8,
        13,
      );
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    for (const tower of run.towers) {
      drawTower(ctx, tower, tower.id === run.selectedTowerId, now);
    }

    for (const enemy of run.enemies) {
      if (enemy.dead) continue;
      drawEnemyBody(ctx, enemy, now);
    }

    drawEffects(ctx, run);
    drawBossBar(ctx, run);
    drawBanner(ctx, run);

    ctx.restore();

    if (run.baseFlash > 0) {
      const flash = ctx.createRadialGradient(
        size.w / 2,
        size.h * 0.7,
        0,
        size.w / 2,
        size.h * 0.7,
        Math.max(size.w, size.h) * 0.7,
      );
      flash.addColorStop(0, "rgba(251, 113, 133, 0)");
      flash.addColorStop(0.65, "rgba(251, 113, 133, 0)");
      flash.addColorStop(1, `rgba(225, 29, 72, ${clamp(run.baseFlash * 0.5, 0, 0.4)})`);
      ctx.fillStyle = flash;
      ctx.fillRect(0, 0, size.w, size.h);
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;
      sizeRef.current = { w: rect.width, h: rect.height };
      draw();
    };
    resize();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("orientationchange", resize);
    };
  }, [draw]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const delta = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      update(delta);
      draw();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [draw, update]);

  const previousVariantRef = useRef(activeVariant);
  useEffect(() => {
    if (previousVariantRef.current === activeVariant) return;
    previousVariantRef.current = activeVariant;
    runRef.current = createRun("ready");
    reportedRef.current = false;
    setResult(null);
    setHint("");
    publish();
  }, [activeVariant, publish]);

  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) return;
      const run = runRef.current;
      if (run.phase === "playing") {
        run.phase = "paused";
        publish();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [publish]);

  const restart = useCallback(() => {
    startRun();
  }, [startRun]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const run = runRef.current;

      if (key === "p") {
        event.preventDefault();
        togglePause();
        return;
      }
      if (key === "r") {
        event.preventDefault();
        restart();
        return;
      }
      if (key === "escape") {
        if (run.selectedTowerId !== null) {
          run.selectedTowerId = null;
          publish();
        }
        return;
      }
      if (run.phase !== "playing") return;
      if (key === "1" || key === "2" || key === "3") {
        event.preventDefault();
        const index = Number(key) - 1;
        const kind = TOWER_ORDER[index];
        if (kind) chooseBuildKind(kind);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chooseBuildKind, publish, restart, togglePause]);

  const lowLives = ui.lives <= 5;
  const canPause = ui.phase === "playing" || ui.phase === "paused";
  const selected = ui.selected;

  return (
    <div
      className={`td-game td-phase-${ui.phase}${lowLives ? " td-low-lives" : ""}`}
      data-testid="towerdefense-game"
      style={accentStyle}
    >
      <header className="td-topline">
        <div className="td-brand">
          <span className="td-brand-mark" aria-hidden="true">
            <Icon name="shield" size={19} />
            <i />
          </span>
          <div className="td-brand-copy">
            <small className="td-eyebrow">
              TOWER DEFENSE{best > 0 ? ` · 最高 ${best}` : ""}
            </small>
            <b className="td-title">{game.name || "塔防"}</b>
          </div>
        </div>
        <div className="td-top-actions">
          <span className="td-chip">{variantLabel} · 10 波</span>
          <button
            type="button"
            className="td-icon-btn"
            onClick={togglePause}
            disabled={!canPause}
            aria-label={ui.phase === "paused" ? "继续游戏" : "暂停游戏"}
            title={ui.phase === "paused" ? "继续 (P)" : "暂停 (P)"}
          >
            <Icon name={ui.phase === "paused" ? "play" : "pause"} size={17} />
          </button>
          <button
            type="button"
            className="td-icon-btn"
            data-testid="towerdefense-restart"
            onClick={restart}
            aria-label="重新开始一局"
            title="重新开始 (R)"
          >
            <Icon name="refresh" size={17} />
          </button>
        </div>
      </header>

      <div
        className="td-hud"
        data-testid="towerdefense-hud"
        role="group"
        aria-label="战场数据"
      >
        <div className="td-stat td-stat-gold">
          <small>金币</small>
          <b>{ui.gold}</b>
        </div>
        <div className={`td-stat td-stat-life${lowLives ? " td-stat-danger" : ""}`}>
          <small>基地生命</small>
          <b>
            {ui.lives}
            <em>/{START_LIVES}</em>
          </b>
        </div>
        <div className="td-stat">
          <small>波次</small>
          <b>
            {ui.wave}
            <em>/{TOTAL_WAVES}</em>
          </b>
        </div>
        <div className="td-stat td-stat-score">
          <small>分数</small>
          <b data-testid="towerdefense-score">{ui.score}</b>
        </div>
      </div>

      <div className={`td-stage${lowLives ? " td-stage-danger" : ""}`}>
        <canvas
          ref={canvasRef}
          className="td-canvas"
          data-testid="towerdefense-canvas"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={handlePointerLeave}
        />

        <div className="td-toast-slot" aria-live="polite">
          {hint ? <span className="td-toast">{hint}</span> : null}
        </div>

        {ui.phase === "ready" ? (
          <div
            className="td-overlay td-overlay-start"
            role="dialog"
            aria-modal="true"
            aria-labelledby="td-start-title"
          >
            <div className="td-start-card">
              <span className="td-emblem" aria-hidden="true">
                <Icon name="shield" size={24} />
              </span>
              <small className="td-kicker">TOWER DEFENSE / 10 WAVES</small>
              <h2 id="td-start-title">守住最后一座基地</h2>
              <p className="td-start-copy">
                敌人沿发光路径进攻基地。把塔建在网格空位上，攒金币升级，
                撑过十波怪潮与最终 BOSS。
              </p>
              <div className="td-start-rules">
                <span>
                  <b>箭塔 · 55</b>
                  <small>单体速射</small>
                </span>
                <span>
                  <b>炮塔 · 95</b>
                  <small>范围爆破</small>
                </span>
                <span>
                  <b>冰塔 · 75</b>
                  <small>减速控场</small>
                </span>
              </div>
              <button
                type="button"
                className="td-btn td-primary td-start-btn"
                data-testid="towerdefense-start"
                onClick={startRun}
              >
                <Icon name="play" size={16} />
                开始防守
              </button>
              <div className="td-start-foot">
                <span>
                  历史最高 <b>{best}</b>
                </span>
                <span>{statPlays} 次挑战</span>
              </div>
            </div>
          </div>
        ) : null}

        {ui.phase === "paused" ? (
          <div
            className="td-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="td-pause-title"
          >
            <div className="td-pause-card">
              <span className="td-emblem td-emblem-quiet" aria-hidden="true">
                <Icon name="pause" size={22} />
              </span>
              <small className="td-kicker">PAUSED</small>
              <h2 id="td-pause-title">暂停一下</h2>
              <p className="td-start-copy">继续后波次和计时会从原地接上。</p>
              <div className="td-pause-actions">
                <button type="button" className="td-btn td-primary" onClick={togglePause}>
                  <Icon name="play" size={16} />
                  继续
                </button>
                <button type="button" className="td-btn" onClick={restart}>
                  <Icon name="refresh" size={16} />
                  重开
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {result ? (
          <div
            className="td-overlay"
            data-testid="towerdefense-result"
            role="dialog"
            aria-modal="true"
            aria-labelledby="td-result-title"
          >
            <div className={`td-result-card${result.win ? " td-result-win" : " td-result-lose"}`}>
              <span className={`td-emblem${result.win ? "" : " td-emblem-lose"}`} aria-hidden="true">
                {result.win ? <Icon name="trophy" size={24} /> : <Icon name="close" size={24} />}
              </span>
              <small className="td-kicker">
                {result.win ? "ALL WAVES CLEARED" : "GAME OVER"}
              </small>
              <h2 id="td-result-title">
                {result.win ? "基地守住了" : "基地失守"}
              </h2>
              {result.newBest ? <span className="td-record">新纪录</span> : null}
              <div className="td-result-score">
                <small>本局得分</small>
                <b>{result.score}</b>
              </div>
              <div className="td-result-stats">
                <span>
                  <small>波次</small>
                  <b>
                    {result.wave}/{TOTAL_WAVES}
                  </b>
                </span>
                <span>
                  <small>击杀</small>
                  <b>{result.kills}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(result.durationMs)}</b>
                </span>
              </div>
              <button
                type="button"
                className="td-btn td-primary td-result-btn"
                onClick={restart}
              >
                <Icon name="refresh" size={16} />
                再来一局
              </button>
              <small className="td-result-foot">
                历史最高 {best} · 结束时会自动记入战绩
              </small>
            </div>
          </div>
        ) : null}
      </div>

      <div className="td-buildbar" role="group" aria-label="选择防御塔">
        {TOWER_ORDER.map((kind) => {
          const def = TOWER_DEFS[kind];
          const active = buildKind === kind;
          const poor = ui.gold < def.cost;
          return (
            <button
              key={kind}
              type="button"
              className={`td-build-btn${active ? " td-build-active" : ""}${poor ? " td-build-poor" : ""}`}
              aria-pressed={active}
              aria-label={`选择${def.name}，造价 ${def.cost} 金币，${def.desc}`}
              onClick={() => chooseBuildKind(kind)}
            >
              <span className={`td-build-glyph td-glyph-${kind}`} aria-hidden="true">
                {def.glyph}
              </span>
              <span className="td-build-copy">
                <b>{def.name}</b>
                <small>{def.cost} 金</small>
              </span>
            </button>
          );
        })}
      </div>

      {selected ? (
        <div className="td-inspector" aria-label={`${TOWER_DEFS[selected.kind].name}详情`}>
          <div className="td-inspector-head">
            <span
              className={`td-inspector-glyph td-glyph-${selected.kind}`}
              aria-hidden="true"
            >
              {TOWER_DEFS[selected.kind].glyph}
            </span>
            <div className="td-inspector-title">
              <b>
                {TOWER_DEFS[selected.kind].name}
                <em>Lv.{selected.level}</em>
              </b>
              <small>{TOWER_DEFS[selected.kind].desc}</small>
            </div>
            <button
              type="button"
              className="td-icon-btn td-inspector-close"
              onClick={() => {
                runRef.current.selectedTowerId = null;
                publish();
              }}
              aria-label="取消选中防御塔"
            >
              <Icon name="close" size={16} />
            </button>
          </div>

          <div className="td-inspector-stats">
            <span>
              <small>伤害</small>
              <b>{selected.damage}</b>
            </span>
            <span>
              <small>射程</small>
              <b>{selected.range}</b>
            </span>
            <span>
              <small>攻速</small>
              <b>{(1 / selected.cooldown).toFixed(1)}/s</b>
            </span>
            {selected.splash > 0 ? (
              <span>
                <small>范围</small>
                <b>{selected.splash}</b>
              </span>
            ) : null}
          </div>

          <div className="td-inspector-actions">
            <button
              type="button"
              className="td-btn td-upgrade"
              onClick={upgradeSelected}
              disabled={selected.maxed}
              aria-label={
                selected.maxed
                  ? "已经满级"
                  : `升级到 ${selected.level + 1} 级，需要 ${selected.upgradeCost ?? 0} 金币`
              }
            >
              <Icon name="star" size={15} />
              <b>{selected.maxed ? "已满级" : "升级"}</b>
              {!selected.maxed ? <small>{selected.upgradeCost} 金</small> : null}
            </button>
            <button
              type="button"
              className="td-btn td-sell"
              onClick={sellSelected}
              aria-label={`出售防御塔，返还 ${selected.sellValue} 金币`}
            >
              <b>出售</b>
              <small>+{selected.sellValue} 金</small>
            </button>
          </div>
        </div>
      ) : (
        <div className="td-inspector td-inspector-empty">
          <span className="td-empty-glyph" aria-hidden="true">
            ✦
          </span>
          <p>
            <b>建造与升级</b>
            <span>选一种塔，点地图空位建造；点已建塔可升级或出售。</span>
          </p>
        </div>
      )}

      <div className="td-foot">
        <span>
          <Icon name="help" size={13} />
          点空位建塔 · 点塔升级 / 出售
        </span>
        <span className="td-foot-desktop">
          1 / 2 / 3 选塔 · P 暂停 · R 重开
        </span>
      </div>
    </div>
  );
}
