import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./ropepuzzle.css";

/* ============================================================
   割绳子 · 糖果与绳子
   原创的钟摆式割绳玩法：糖果挂在绳子上，滑过绳子把它剪断，
   先吃光星星，再让糖果落进小怪物的嘴里。

   物理用位置约束（PBD）模拟：每次积分后把糖果拉回绳长范围内，
   于是松手 / 剪断后剩下的速度会自然变成抛物线。
   ============================================================ */

type Vec = { x: number; y: number };
type Phase = "playing" | "won" | "lost";

type LevelDef = {
  id: string;
  name: string;
  hint: string;
  candy: Vec;
  ropes: Vec[];
  stars: Vec[];
  mouth: Vec;
};

type RopeState = {
  ax: number;
  ay: number;
  length: number;
  attached: boolean;
};

type StarState = {
  x: number;
  y: number;
  got: boolean;
  phase: number;
};

type SimState = {
  pos: Vec;
  prev: Vec;
  ropes: RopeState[];
  stars: StarState[];
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  spin: number;
  angle: number;
  shape: "dot" | "star" | "confetti";
};

type CutFx = {
  x: number;
  y: number;
  angle: number;
  at: number;
};

type FxState = {
  particles: Particle[];
  cuts: CutFx[];
};

type TrailPoint = { x: number; y: number; at: number };

type ViewState = {
  scale: number;
  ox: number;
  oy: number;
  dpr: number;
  cssW: number;
  cssH: number;
};

const WORLD_W = 360;
const WORLD_H = 540;
const CANDY_R = 13;
const STAR_R = 11;
const STAR_EAT = 34;
const MOUTH_R = 36;
const GRAVITY = 1500;
const STEP = 1 / 120;
const DAMPING = 0.999;
const MAX_STEPS = 8;
const BEST_PREFIX = "paopao:puzzle:cutrope:best:";
const ACCENTS = ["#ffd166", "#ff8fab", "#7ee0b8", "#8fb8ff", "#c9a4ff"];

/** 12 关以上全部经过离线模拟验证：存在能吃完星星并进入嘴里的剪法。 */
const LEVELS: readonly LevelDef[] = [
  {
    id: "cut-01",
    name: "第一口",
    hint: "糖果在绳子上荡秋千，等它荡到低处再剪。",
    candy: { x: 258, y: 164 },
    ropes: [{ x: 180, y: 100 }],
    stars: [{ x: 199, y: 211 }],
    mouth: { x: 132, y: 470 },
  },
  {
    id: "cut-02",
    name: "左边一点",
    hint: "从左往右荡，看准落点再下剪。",
    candy: { x: 70, y: 150 },
    ropes: [{ x: 150, y: 86 }],
    stars: [{ x: 153, y: 201 }],
    mouth: { x: 232, y: 468 },
  },
  {
    id: "cut-03",
    name: "双绳摇摆",
    hint: "剪断一根让糖果荡起来，另一根留到最后一刻。",
    candy: { x: 180, y: 196 },
    ropes: [
      { x: 110, y: 92 },
      { x: 250, y: 120 },
    ],
    stars: [
      { x: 313, y: 202 },
      { x: 165, y: 352 },
    ],
    mouth: { x: 132, y: 470 },
  },
  {
    id: "cut-04",
    name: "高处的风",
    hint: "绳子长，摆得慢，别急着下剪。",
    candy: { x: 286, y: 140 },
    ropes: [{ x: 180, y: 70 }],
    stars: [
      { x: 211, y: 208 },
      { x: 146, y: 360 },
    ],
    mouth: { x: 100, y: 486 },
  },
  {
    id: "cut-05",
    name: "门框",
    hint: "两根绳像门框，先剪一边再等它荡回来。",
    candy: { x: 180, y: 230 },
    ropes: [
      { x: 90, y: 110 },
      { x: 270, y: 110 },
    ],
    stars: [
      { x: 315, y: 253 },
      { x: 147, y: 363 },
    ],
    mouth: { x: 140, y: 476 },
  },
  {
    id: "cut-06",
    name: "低锚",
    hint: "锚点低，弧度浅，靠惯性把星星串起来。",
    candy: { x: 230, y: 215 },
    ropes: [{ x: 120, y: 150 }],
    stars: [
      { x: 218, y: 249 },
      { x: 238, y: 371 },
    ],
    mouth: { x: 270, y: 480 },
  },
  {
    id: "cut-07",
    name: "三绳",
    hint: "先剪断两根，让糖果绕着剩下那根荡起来。",
    candy: { x: 180, y: 200 },
    ropes: [
      { x: 100, y: 90 },
      { x: 260, y: 90 },
      { x: 180, y: 60 },
    ],
    stars: [
      { x: 213, y: 218 },
      { x: 317, y: 214 },
      { x: 292, y: 349 },
    ],
    mouth: { x: 300, y: 470 },
  },
  {
    id: "cut-08",
    name: "斜挂",
    hint: "两条绳斜着拉，留哪根很关键。",
    candy: { x: 170, y: 230 },
    ropes: [
      { x: 120, y: 70 },
      { x: 240, y: 170 },
    ],
    stars: [
      { x: 76, y: 232 },
      { x: 121, y: 361 },
    ],
    mouth: { x: 80, y: 480 },
  },
  {
    id: "cut-09",
    name: "右锚",
    hint: "从右边甩过来，看准左边的嘴。",
    candy: { x: 180, y: 160 },
    ropes: [{ x: 270, y: 110 }],
    stars: [
      { x: 196, y: 196 },
      { x: 110, y: 351 },
    ],
    mouth: { x: 90, y: 480 },
  },
  {
    id: "cut-10",
    name: "宽门",
    hint: "两根长绳，先剪左边，让糖果绕着右绳荡向左边。",
    candy: { x: 220, y: 220 },
    ropes: [
      { x: 80, y: 80 },
      { x: 280, y: 80 },
    ],
    stars: [
      { x: 315, y: 228 },
      { x: 197, y: 369 },
    ],
    mouth: { x: 150, y: 480 },
  },
  {
    id: "cut-11",
    name: "三绳二",
    hint: "先剪断两根，让糖果绕着最后一根荡起来。",
    candy: { x: 180, y: 210 },
    ropes: [
      { x: 90, y: 70 },
      { x: 270, y: 70 },
      { x: 180, y: 110 },
    ],
    stars: [
      { x: 147, y: 226 },
      { x: 45, y: 230 },
      { x: 47, y: 350 },
    ],
    mouth: { x: 60, y: 470 },
  },
  {
    id: "cut-12",
    name: "长绳",
    hint: "摆幅很大，等它转到最低点。",
    candy: { x: 300, y: 170 },
    ropes: [{ x: 180, y: 60 }],
    stars: [
      { x: 257, y: 214 },
      { x: 222, y: 363 },
    ],
    mouth: { x: 210, y: 450 },
  },
  {
    id: "cut-13",
    name: "双塔",
    hint: "两座高塔，一左一右，先把糖果荡起来。",
    candy: { x: 180, y: 250 },
    ropes: [
      { x: 100, y: 100 },
      { x: 260, y: 100 },
    ],
    stars: [
      { x: 47, y: 262 },
      { x: 193, y: 377 },
    ],
    mouth: { x: 250, y: 480 },
  },
  {
    id: "cut-14",
    name: "自由落体",
    hint: "最后一关，节奏快一点。",
    candy: { x: 300, y: 220 },
    ropes: [{ x: 180, y: 120 }],
    stars: [
      { x: 223, y: 282 },
      { x: 176, y: 379 },
    ],
    mouth: { x: 160, y: 450 },
  },
];

const BG_STARS = Array.from({ length: 28 }, (_, index) => {
  const noise = (seed: number) => {
    const value = Math.sin(seed * 12.9898 + 4.1414) * 43758.5453;
    return value - Math.floor(value);
  };
  const x = noise(index + 1);
  const y = noise(index + 51);
  return {
    x: 14 + x * 332,
    y: 18 + y * 372,
    r: 0.7 + x * 1.6,
    speed: 0.5 + y * 1.5,
    phase: x * Math.PI * 2,
  };
});

function dist(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readBestScore(levelId: string): number | null {
  try {
    const raw = window.localStorage.getItem(`${BEST_PREFIX}${levelId}`);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
  } catch {
    return null;
  }
}

function writeBestScore(levelId: string, score: number) {
  try {
    window.localStorage.setItem(
      `${BEST_PREFIX}${levelId}`,
      String(Math.max(1, Math.round(score))),
    );
  } catch {
    // 私密模式 / 存储被禁用时只保留当前会话成绩。
  }
}

function readAllBest(): Record<string, number | null> {
  const map: Record<string, number | null> = {};
  for (const level of LEVELS) map[level.id] = readBestScore(level.id);
  return map;
}

function makeSim(level: LevelDef): SimState {
  return {
    pos: { ...level.candy },
    prev: { ...level.candy },
    ropes: level.ropes.map((anchor) => ({
      ax: anchor.x,
      ay: anchor.y,
      length: Math.hypot(level.candy.x - anchor.x, level.candy.y - anchor.y),
      attached: true,
    })),
    stars: level.stars.map((star, index) => ({
      x: star.x,
      y: star.y,
      got: false,
      phase: index * 1.7,
    })),
  };
}

function pointSegmentDistance(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0
      ? 0
      : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function segmentsCross(a: Vec, b: Vec, c: Vec, d: Vec): boolean {
  const orient = (p: Vec, q: Vec, r: Vec) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function segmentDistance(a: Vec, b: Vec, c: Vec, d: Vec): number {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(
    pointSegmentDistance(a, c, d),
    pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b),
    pointSegmentDistance(d, a, b),
  );
}

function computeScore(stars: number, total: number, durationMs: number): number {
  if (total > 0 && stars < total) return 0;
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  return stars * 100 + 100 + Math.max(0, 300 - seconds * 6);
}

function angleOf(a: Vec, b: Vec): number {
  return Math.atan2(a.y - b.y, a.x - b.x);
}

/* ------------------------- 画布工具 ------------------------- */

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function starPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outer: number,
  inner: number,
  rotate: number,
) {
  ctx.beginPath();
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = rotate - Math.PI / 2 + (index * Math.PI) / 5;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  now: number,
  accent: string,
) {
  const sky = ctx.createLinearGradient(0, 0, 0, WORLD_H);
  sky.addColorStop(0, "#211a37");
  sky.addColorStop(0.55, "#2a1f43");
  sky.addColorStop(1, "#37284c");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  const glow = ctx.createRadialGradient(290, 110, 10, 290, 110, 230);
  glow.addColorStop(0, "rgba(255, 143, 179, 0.2)");
  glow.addColorStop(1, "rgba(255, 143, 179, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  const bottom = ctx.createRadialGradient(80, 470, 20, 80, 470, 280);
  bottom.addColorStop(0, "rgba(126, 224, 184, 0.14)");
  bottom.addColorStop(1, "rgba(126, 224, 184, 0)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  for (const star of BG_STARS) {
    const twinkle = 0.3 + 0.4 * (0.5 + 0.5 * Math.sin(now / 900 * star.speed + star.phase));
    ctx.globalAlpha = twinkle;
    ctx.fillStyle = "#fff7e6";
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(180, 620, 330, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  ctx.globalAlpha = 0.42;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(332, 30, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawStars(
  ctx: CanvasRenderingContext2D,
  sim: SimState,
  now: number,
) {
  for (const star of sim.stars) {
    if (star.got) continue;
    let x = star.x;
    let y = star.y;
    const d = dist(sim.pos, star);
    if (d < 82) {
      const pull = (1 - d / 82) * 0.36;
      x += (sim.pos.x - star.x) * pull;
      y += (sim.pos.y - star.y) * pull;
    }
    const pulse = 1 + 0.08 * Math.sin(now / 260 + star.phase);
    const glow = ctx.createRadialGradient(x, y, 1, x, y, 28);
    glow.addColorStop(0, "rgba(255, 215, 87, 0.55)");
    glow.addColorStop(1, "rgba(255, 215, 87, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, 28, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(now / 700 + star.phase) * 0.18);
    ctx.scale(pulse, pulse);
    starPath(ctx, 0, 0, STAR_R + 2, (STAR_R + 2) * 0.45, 0);
    const gold = ctx.createLinearGradient(0, -STAR_R, 0, STAR_R);
    gold.addColorStop(0, "#fff2b8");
    gold.addColorStop(0.5, "#ffd257");
    gold.addColorStop(1, "#f6a913");
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 248, 222, 0.85)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();
  }
}

function drawRopes(
  ctx: CanvasRenderingContext2D,
  sim: SimState,
  now: number,
) {
  for (const rope of sim.ropes) {
    if (!rope.attached) continue;
    const a = { x: rope.ax, y: rope.ay };
    const b = sim.pos;
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255, 210, 120, 0.16)";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    ctx.strokeStyle = "#e8bb75";
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 238, 196, 0.65)";
    ctx.lineWidth = 1.1;
    ctx.setLineDash([5, 7]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const wobble = Math.sin(now / 160 + rope.ax) * 0.8;
    ctx.fillStyle = "#f6d9a2";
    ctx.beginPath();
    ctx.arc(b.x, b.y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(201, 148, 70, 0.8)";
    ctx.beginPath();
    ctx.arc(b.x + wobble, b.y + 3, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawAnchors(ctx: CanvasRenderingContext2D, sim: SimState, now: number) {
  const seen = new Set<string>();
  for (const rope of sim.ropes) {
    const key = `${rope.ax}:${rope.ay}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const x = rope.ax;
    const y = rope.ay;
    const glow = ctx.createRadialGradient(x, y, 2, x, y, 26);
    glow.addColorStop(0, "rgba(255, 216, 140, 0.35)");
    glow.addColorStop(1, "rgba(255, 216, 140, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(now / 1200 + x) * 0.08);
    ctx.fillStyle = "#c9934a";
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f6d9a2";
    ctx.beginPath();
    ctx.arc(-1.5, -1.5, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#a6732f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 3.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawCandy(ctx: CanvasRenderingContext2D, sim: SimState, now: number) {
  const { pos, prev } = sim;
  const vx = pos.x - prev.x;
  const vy = pos.y - prev.y;
  const speed = Math.hypot(vx, vy);
  const swing = clamp(vx * 0.014, -0.42, 0.42);
  const wobble = Math.sin(now / 220) * 0.03;

  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(swing + wobble);

  // 糖纸两端的扭结
  ctx.fillStyle = "#ffcf5c";
  ctx.beginPath();
  ctx.moveTo(-CANDY_R + 1, -2);
  ctx.lineTo(-CANDY_R - 10, -9);
  ctx.lineTo(-CANDY_R - 8, 8);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(CANDY_R - 1, -2);
  ctx.lineTo(CANDY_R + 10, -9);
  ctx.lineTo(CANDY_R + 8, 8);
  ctx.closePath();
  ctx.fill();

  const body = ctx.createRadialGradient(
    -CANDY_R * 0.4,
    -CANDY_R * 0.55,
    2,
    0,
    0,
    CANDY_R + 3,
  );
  body.addColorStop(0, "#ffc2d1");
  body.addColorStop(0.5, "#ff7d9d");
  body.addColorStop(1, "#ef4e75");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, CANDY_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(148, 34, 69, 0.4)";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 包装纸上的白色旋纹
  ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(0, 0, CANDY_R - 4, Math.PI * 0.12, Math.PI * 0.92);
  ctx.stroke();

  ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
  ctx.beginPath();
  ctx.ellipse(-4.5, -5.5, 4.4, 2.8, -0.6, 0, Math.PI * 2);
  ctx.fill();

  // 小表情：吃到星星的时候眯眼
  const happy = sim.stars.every((star) => star.got);
  ctx.fillStyle = "#57223c";
  ctx.beginPath();
  ctx.arc(-4.4, 1, 1.7, 0, Math.PI * 2);
  ctx.arc(4.4, 1, 1.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#57223c";
  ctx.lineWidth = 1.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  if (happy) {
    ctx.arc(0, 4.2, 3.4, 0, Math.PI);
  } else {
    ctx.arc(0, 4.6, 3.1, Math.PI * 1.12, Math.PI * 1.88);
  }
  ctx.stroke();
  ctx.restore();

  if (speed > 1.6) {
    ctx.globalAlpha = 0.12;
    ctx.strokeStyle = "#ffd7e2";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pos.x - vx * 2.4, pos.y - vy * 2.4);
    ctx.lineTo(pos.x - vx * 1.1, pos.y - vy * 1.1);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

function drawMonster(
  ctx: CanvasRenderingContext2D,
  mouth: Vec,
  gateOpen: boolean,
  won: boolean,
  now: number,
) {
  const bob = Math.sin(now / 620) * 3;
  const cx = mouth.x;
  const cy = Math.min(mouth.y + 36, WORLD_H - 42) + bob;

  if (gateOpen) {
    const aura = ctx.createRadialGradient(mouth.x, mouth.y, 4, mouth.x, mouth.y, 62);
    aura.addColorStop(0, "rgba(255, 222, 120, 0.4)");
    aura.addColorStop(1, "rgba(255, 222, 120, 0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(mouth.x, mouth.y, 62, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(255, 230, 150, ${0.5 + 0.25 * Math.sin(now / 300)})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 7]);
    ctx.beginPath();
    ctx.arc(mouth.x, mouth.y, MOUTH_R + 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 身体
  const body = ctx.createRadialGradient(cx - 13, cy - 16, 3, cx, cy, 50);
  body.addColorStop(0, "#b9f7dc");
  body.addColorStop(0.6, "#83e7bd");
  body.addColorStop(1, "#4fcb99");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(cx, cy, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(28, 92, 68, 0.35)";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 小触角
  ctx.strokeStyle = "#7fe3b7";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 20, cy - 31);
  ctx.quadraticCurveTo(cx - 30, cy - 48, cx - 22, cy - 54);
  ctx.moveTo(cx + 20, cy - 31);
  ctx.quadraticCurveTo(cx + 30, cy - 48, cx + 22, cy - 54);
  ctx.stroke();
  ctx.fillStyle = "#ffe08a";
  ctx.beginPath();
  ctx.arc(cx - 22, cy - 55, 4, 0, Math.PI * 2);
  ctx.arc(cx + 22, cy - 55, 4, 0, Math.PI * 2);
  ctx.fill();

  // 肚皮
  ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
  ctx.beginPath();
  ctx.ellipse(cx, cy + 13, 28, 19, 0, 0, Math.PI * 2);
  ctx.fill();

  // 眼睛
  const blink = Math.sin(now / 880) > 0.965;
  ctx.fillStyle = "#173d31";
  if (won) {
    ctx.strokeStyle = "#173d31";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx - 12, cy + 6, 4.6, Math.PI * 1.1, Math.PI * 1.9);
    ctx.arc(cx + 12, cy + 6, 4.6, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  } else if (blink) {
    ctx.strokeStyle = "#173d31";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx - 17, cy + 8);
    ctx.lineTo(cx - 7, cy + 8);
    ctx.moveTo(cx + 7, cy + 8);
    ctx.lineTo(cx + 17, cy + 8);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.ellipse(cx - 12, cy + 8, 6.4, 7.4, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 12, cy + 8, 6.4, 7.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.beginPath();
    ctx.arc(cx - 14, cy + 5, 2.1, 0, Math.PI * 2);
    ctx.arc(cx + 10, cy + 5, 2.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // 腮红
  ctx.fillStyle = "rgba(255, 138, 168, 0.45)";
  ctx.beginPath();
  ctx.ellipse(cx - 24, cy + 19, 6, 3.4, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 24, cy + 19, 6, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();

  // 嘴：星星没吃完时是合上的
  if (gateOpen) {
    ctx.fillStyle = "#3b1e3e";
    ctx.beginPath();
    ctx.ellipse(mouth.x, mouth.y, 24, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ff7a9c";
    ctx.beginPath();
    ctx.ellipse(mouth.x, mouth.y + 7, 14, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff7ea";
    ctx.beginPath();
    ctx.moveTo(mouth.x - 17, mouth.y - 12);
    ctx.lineTo(mouth.x - 9, mouth.y - 2);
    ctx.lineTo(mouth.x - 3, mouth.y - 12);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(mouth.x + 6, mouth.y - 12);
    ctx.lineTo(mouth.x + 12, mouth.y - 2);
    ctx.lineTo(mouth.x + 18, mouth.y - 12);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = "#5ccb9b";
    ctx.beginPath();
    ctx.ellipse(mouth.x, mouth.y - 1, 21, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(30, 96, 70, 0.75)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(mouth.x - 15, mouth.y - 2);
    ctx.quadraticCurveTo(mouth.x - 7, mouth.y - 7, mouth.x, mouth.y - 2);
    ctx.quadraticCurveTo(mouth.x + 7, mouth.y + 3, mouth.x + 15, mouth.y - 2);
    ctx.stroke();

    ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
    ctx.font = "600 11px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("z", mouth.x + 28, mouth.y - 20 + Math.sin(now / 700) * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.38)";
    ctx.fillText("z", mouth.x + 35, mouth.y - 30 + Math.sin(now / 700 + 1) * 2);
  }
}

function drawParticles(ctx: CanvasRenderingContext2D, fx: FxState) {
  for (const particle of fx.particles) {
    const alpha = clamp(particle.life / particle.max, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    ctx.save();
    ctx.translate(particle.x, particle.y);
    ctx.rotate(particle.angle);
    if (particle.shape === "star") {
      starPath(ctx, 0, 0, particle.size, particle.size * 0.45, 0);
      ctx.fill();
    } else if (particle.shape === "confetti") {
      ctx.fillRect(
        -particle.size / 2,
        -particle.size / 4,
        particle.size,
        particle.size / 2,
      );
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, particle.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawCutCuts(
  ctx: CanvasRenderingContext2D,
  fx: FxState,
  now: number,
) {
  for (const cut of fx.cuts) {
    const age = now - cut.at;
    if (age > 420) continue;
    const alpha = 1 - age / 420;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = "#f6d9a2";
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cut.x, cut.y);
    ctx.lineTo(
      cut.x + Math.cos(cut.angle) * 14,
      cut.y + Math.sin(cut.angle) * 14,
    );
    ctx.stroke();
    ctx.globalAlpha = alpha * 0.6;
    ctx.strokeStyle = "#fff8ea";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cut.x, cut.y, 6 + age * 0.03, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawTrail(ctx: CanvasRenderingContext2D, trail: TrailPoint[], now: number) {
  if (trail.length < 2) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(188, 244, 255, 0.85)";
  ctx.shadowColor = "rgba(120, 230, 255, 0.8)";
  ctx.shadowBlur = 12;
  ctx.lineWidth = 3;
  ctx.beginPath();
  trail.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.stroke();

  const head = trail[trail.length - 1];
  if (head && now - head.at < 120) {
    ctx.fillStyle = "rgba(224, 252, 255, 0.9)";
    ctx.beginPath();
    ctx.arc(head.x, head.y, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/* ------------------------- 组件 ------------------------- */

export function CutRopeGame({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [levelIndex, setLevelIndex] = useState(0);
  const [runId, setRunId] = useState(0);
  const [phase, setPhase] = useState<Phase>("playing");
  const [starsGot, setStarsGot] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [finalScore, setFinalScore] = useState(0);
  const [finalStars, setFinalStars] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [bestScore, setBestScore] = useState<number | null>(null);
  const [bestMap, setBestMap] = useState<Record<string, number | null>>({});
  const [newBest, setNewBest] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);
  const [started, setStarted] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<SimState>(
    makeSim(LEVELS[0] ?? makeSimFallback()),
  );
  const phaseRef = useRef<Phase>("playing");
  const gateRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const fxRef = useRef<FxState>({ particles: [], cuts: [] });
  const trailRef = useRef<TrailPoint[]>([]);
  const viewRef = useRef<ViewState>({
    scale: 1,
    ox: 0,
    oy: 0,
    dpr: 1,
    cssW: WORLD_W,
    cssH: WORLD_H,
  });
  const swipeRef = useRef<{
    pointerId: number;
    last: Vec;
    start: Vec;
    moved: number;
  } | null>(null);
  const propsRef = useRef({ gameId: game.id, onResult, onNotice });
  const levelRef = useRef<LevelDef>(LEVELS[0] ?? makeSimFallback());

  propsRef.current = { gameId: game.id, onResult, onNotice };

  const level = LEVELS[levelIndex] ?? LEVELS[0] ?? makeSimFallback();
  levelRef.current = level;
  const accent = ACCENTS[levelIndex % ACCENTS.length] ?? "#ffd166";
  const totalStars = level.stars.length;
  const shownStars = phase === "won" ? finalStars : starsGot;
  const shownScore = phase === "won" ? finalScore : starsGot * 100;
  const shownElapsed = phase === "won" ? finalDuration : elapsed;

  const spawnBurst = useCallback(
    (x: number, y: number, count: number, palette: string[], shape: Particle["shape"]) => {
      const fx = fxRef.current;
      for (let index = 0; index < count; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 40 + Math.random() * 150;
        fx.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 40,
          life: 0.5 + Math.random() * 0.6,
          max: 1.1,
          size: 2 + Math.random() * 3.4,
          color: palette[index % palette.length] ?? "#ffd257",
          spin: (Math.random() - 0.5) * 6,
          angle: Math.random() * Math.PI,
          shape,
        });
      }
      if (fx.particles.length > 160) {
        fx.particles.splice(0, fx.particles.length - 160);
      }
    },
    [],
  );

  const finishWin = useCallback((duration: number) => {
    if (phaseRef.current !== "playing") return;
    const sim = simRef.current;
    if (!sim.stars.every((star) => star.got)) return;
    const currentLevel = levelRef.current;
    const stars = sim.stars.length;
    const score = computeScore(stars, stars, duration);

    phaseRef.current = "won";
    setPhase("won");
    setFinalScore(score);
    setFinalStars(stars);
    setFinalDuration(duration);
    setElapsed(duration);

    const previous = readBestScore(currentLevel.id);
    const better = previous === null || score > previous;
    if (better) writeBestScore(currentLevel.id, score);
    setBestScore(better ? score : previous);
    setNewBest(better);
    setBestMap(readAllBest());
    spawnBurst(sim.pos.x, sim.pos.y, 34, ["#ffd257", "#ff8fab", "#7ee0b8", "#fff7e6", "#c9a4ff"], "confetti");

    if (reportedRef.current) return;
    reportedRef.current = true;
    const current = propsRef.current;
    current.onResult({
      gameId: current.gameId,
      variant: "classic",
      mode: "solo",
      result: "win",
      score,
      durationMs: duration,
      detail: `第 ${levelIndex + 1} 关「${currentLevel.name}」 · ${stars} 星 · 用时 ${formatClock(duration)} · 得分 ${score}`,
    });
    current.onNotice(
      `割绳子第 ${levelIndex + 1} 关完成！${stars} 颗星，得分 ${score}，已记入战绩`,
    );
  }, [levelIndex, spawnBurst]);

  const failRun = useCallback((duration: number) => {
    if (phaseRef.current !== "playing") return;
    phaseRef.current = "lost";
    setPhase("lost");
    setElapsed(duration);
    setStarted(true);
  }, []);

  // 初始化关卡 + 画布尺寸 + 主循环（全部物理与绘制都在这里，避免每帧触发 React 渲染）。
  useEffect(() => {
    const currentLevel = LEVELS[levelIndex] ?? LEVELS[0] ?? makeSimFallback();
    levelRef.current = currentLevel;
    simRef.current = makeSim(currentLevel);
    fxRef.current = { particles: [], cuts: [] };
    trailRef.current = [];
    swipeRef.current = null;
    phaseRef.current = "playing";
    gateRef.current = false;
    startedAtRef.current = null;
    reportedRef.current = false;
    setPhase("playing");
    setStarsGot(0);
    setElapsed(0);
    setFinalScore(0);
    setFinalStars(0);
    setFinalDuration(0);
    setNewBest(false);
    setGateOpen(false);
    setStarted(false);
    setBestScore(readBestScore(currentLevel.id));
    setBestMap(readAllBest());

    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    if (typeof window.requestAnimationFrame !== "function") return;

    let raf = 0;
    let last = performance.now();
    let acc = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = clamp(window.devicePixelRatio || 1, 1, 3);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const scale = Math.min(rect.width / WORLD_W, rect.height / WORLD_H);
      viewRef.current = {
        scale,
        ox: (rect.width - WORLD_W * scale) / 2,
        oy: (rect.height - WORLD_H * scale) / 2,
        dpr,
        cssW: rect.width,
        cssH: rect.height,
      };
    };

    const resizeObserver =
      typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(canvas);
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", resize);
    resize();

    const collectStar = (x: number, y: number) => {
      spawnBurst(x, y, 9, ["#ffd257", "#fff2b8", "#ffb347"], "star");
    };

    const stepSim = (sim: SimState) => {
      const vx = (sim.pos.x - sim.prev.x) * DAMPING;
      const vy = (sim.pos.y - sim.prev.y) * DAMPING;
      sim.prev.x = sim.pos.x;
      sim.prev.y = sim.pos.y;
      sim.pos.x += vx;
      sim.pos.y += vy + GRAVITY * STEP * STEP;

      for (const rope of sim.ropes) {
        if (!rope.attached) continue;
        const dx = sim.pos.x - rope.ax;
        const dy = sim.pos.y - rope.ay;
        const distance = Math.hypot(dx, dy);
        if (distance > rope.length && distance > 0.0001) {
          sim.pos.x = rope.ax + (dx / distance) * rope.length;
          sim.pos.y = rope.ay + (dy / distance) * rope.length;
        }
      }

      let gained = false;
      for (const star of sim.stars) {
        if (star.got) continue;
        if (dist(sim.pos, { x: star.x, y: star.y }) < STAR_EAT) {
          star.got = true;
          gained = true;
          collectStar(star.x, star.y);
        }
      }
      if (gained) {
        setStarsGot(sim.stars.filter((star) => star.got).length);
      }

      const allGot = sim.stars.every((star) => star.got);
      if (allGot && !gateRef.current) {
        gateRef.current = true;
        setGateOpen(true);
        const opened = sim.stars.length;
        setStarsGot(opened);
        spawnBurst(
          currentLevel.mouth.x,
          currentLevel.mouth.y,
          12,
          ["#ffe08a", "#b9f7dc", "#fff7e6"],
          "dot",
        );
      }

      if (allGot && dist(sim.pos, currentLevel.mouth) < MOUTH_R) {
        const duration =
          startedAtRef.current === null
            ? 1
            : Math.max(1, Date.now() - startedAtRef.current);
        finishWin(duration);
        return;
      }

      if (
        sim.pos.y > WORLD_H + 70 ||
        sim.pos.x < -130 ||
        sim.pos.x > WORLD_W + 130
      ) {
        const duration =
          startedAtRef.current === null
            ? 0
            : Math.max(1, Date.now() - startedAtRef.current);
        failRun(duration);
      }
    };

    const draw = (now: number) => {
      const view = viewRef.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(
        view.dpr * view.scale,
        0,
        0,
        view.dpr * view.scale,
        view.dpr * view.ox,
        view.dpr * view.oy,
      );

      const sim = simRef.current;
      drawBackground(ctx, now, accent);
      drawMonster(
        ctx,
        currentLevel.mouth,
        gateRef.current,
        phaseRef.current === "won",
        now,
      );
      drawStars(ctx, sim, now);
      drawRopes(ctx, sim, now);
      drawAnchors(ctx, sim, now);
      drawCandy(ctx, sim, now);
      drawParticles(ctx, fxRef.current);
      drawCutCuts(ctx, fxRef.current, now);
      drawTrail(
        ctx,
        trailRef.current.filter((point) => now - point.at < 260),
        now,
      );
    };

    const loop = (now: number) => {
      const delta = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const live = phaseRef.current === "playing";
      if (live) {
        acc += delta;
        let steps = 0;
        while (acc >= STEP && steps < MAX_STEPS) {
          stepSim(simRef.current);
          acc -= STEP;
          steps += 1;
          if (phaseRef.current !== "playing") break;
        }
        if (steps >= MAX_STEPS) acc = 0;
      } else {
        acc = 0;
      }

      const fx = fxRef.current;
      for (const particle of fx.particles) {
        particle.life -= delta;
        particle.x += particle.vx * delta;
        particle.y += particle.vy * delta;
        particle.vy += 780 * delta;
        particle.vx *= 0.985;
        particle.angle += particle.spin * delta;
      }
      if (fx.particles.length > 0) {
        fx.particles = fx.particles.filter((particle) => particle.life > 0);
      }
      if (fx.cuts.length > 0) {
        fx.cuts = fx.cuts.filter((cut) => now - cut.at < 460);
      }
      if (trailRef.current.length > 0) {
        trailRef.current = trailRef.current.filter((point) => now - point.at < 300);
      }

      draw(now);
      raf = window.requestAnimationFrame(loop);
    };

    raf = window.requestAnimationFrame(loop);
    return () => {
      window.cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("orientationchange", resize);
    };
  }, [levelIndex, runId, accent, finishWin, failRun, spawnBurst]);

  // 计时器：第一次剪断绳子后才开始计时。
  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 200);
    return () => window.clearInterval(timer);
  }, [phase, levelIndex, runId]);

  const beginTimer = useCallback(() => {
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
      setStarted(true);
    }
  }, []);

  const toWorld = useCallback((clientX: number, clientY: number): Vec | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const view = viewRef.current;
    return {
      x: (clientX - rect.left - view.ox) / view.scale,
      y: (clientY - rect.top - view.oy) / view.scale,
    };
  }, []);

  const cutAtPoint = useCallback((point: Vec) => {
    if (phaseRef.current !== "playing") return;
    const sim = simRef.current;
    let cut = false;
    for (const rope of sim.ropes) {
      if (!rope.attached) continue;
      const distance = pointSegmentDistance(
        point,
        { x: rope.ax, y: rope.ay },
        sim.pos,
      );
      if (distance <= 16) {
        rope.attached = false;
        cut = true;
        fxRef.current.cuts.push({
          x: point.x,
          y: point.y,
          angle: angleOf({ x: rope.ax, y: rope.ay }, sim.pos),
          at: performance.now(),
        });
        spawnBurst(point.x, point.y, 7, ["#ffd257", "#fff2b8", "#f6a913"], "dot");
      }
    }
    if (cut) {
      beginTimer();
      setStarted(true);
    }
  }, [beginTimer, spawnBurst]);

  const cutAlong = useCallback((from: Vec, to: Vec) => {
    if (phaseRef.current !== "playing") return;
    const sim = simRef.current;
    let cut = false;
    for (const rope of sim.ropes) {
      if (!rope.attached) continue;
      const distance = segmentDistance(
        from,
        to,
        { x: rope.ax, y: rope.ay },
        sim.pos,
      );
      if (distance <= 12) {
        rope.attached = false;
        cut = true;
        const mid = {
          x: (from.x + to.x) / 2,
          y: (from.y + to.y) / 2,
        };
        fxRef.current.cuts.push({
          x: mid.x,
          y: mid.y,
          angle: Math.atan2(to.y - from.y, to.x - from.x),
          at: performance.now(),
        });
        spawnBurst(mid.x, mid.y, 6, ["#ffd257", "#fff2b8"], "dot");
      }
    }
    if (cut) {
      beginTimer();
      setStarted(true);
    }
  }, [beginTimer, spawnBurst]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = toWorld(event.clientX, event.clientY);
    if (!point) return;
    swipeRef.current = {
      pointerId: event.pointerId,
      last: point,
      start: point,
      moved: 0,
    };
    trailRef.current = [{ ...point, at: performance.now() }];
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 不支持捕获时仍然可以在 pointerup 里读取坐标。
    }
    event.preventDefault();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const point = toWorld(event.clientX, event.clientY);
    if (!point) return;
    swipe.moved += dist(point, swipe.last);
    cutAlong(swipe.last, point);
    swipe.last = point;
    const now = performance.now();
    trailRef.current = [
      ...trailRef.current.filter((item) => now - item.at < 260),
      { ...point, at: now },
    ];
    if (trailRef.current.length > 36) {
      trailRef.current = trailRef.current.slice(-36);
    }
    event.preventDefault();
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    swipeRef.current = null;
    if (swipe.moved < 10) {
      const point = toWorld(event.clientX, event.clientY);
      if (point) cutAtPoint(point);
    }
    trailRef.current = [];
  };

  const onPointerCancel = () => {
    swipeRef.current = null;
    trailRef.current = [];
  };

  const restart = useCallback(() => {
    setRunId((value) => value + 1);
  }, []);

  const selectLevel = useCallback(
    (index: number) => {
      if (index === levelIndex) setRunId((value) => value + 1);
      else setLevelIndex(index);
    },
    [levelIndex],
  );

  const advance = useCallback(() => {
    if (levelIndex < LEVELS.length - 1) setLevelIndex(levelIndex + 1);
    else {
      setLevelIndex(0);
      onNotice("全部 14 关都完成啦，回到第一关再玩一轮");
    }
  }, [levelIndex, onNotice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        restart();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restart]);

  const bestOverall = Math.max(bestScore ?? 0, stat?.bestScore ?? 0);
  const hintText = gateOpen
    ? "怪物张嘴了！把糖果送进它嘴里。"
    : started
      ? level.hint
      : "按住并滑过绳子把它剪断；也可以直接点一下绳子。";

  return (
    <div
      className="rp-game rp-cut-game"
      data-testid="cutrope-game"
      style={{ "--rp-accent": accent } as CSSProperties}
    >
      <div className="rp-toolbar">
        <div className="rp-heading">
          <span className="rp-eyebrow">CANDY ROPE</span>
          <b>
            第 {levelIndex + 1} 关 · {level.name}
          </b>
        </div>
        <div className="rp-actions">
          <button
            type="button"
            className="rp-btn"
            data-testid="cutrope-restart"
            onClick={restart}
            aria-label="重开本关"
          >
            <Icon name="refresh" size={16} />
            重开
          </button>
        </div>
      </div>

      <div className="rp-hud rp-hud-four">
        <span className="rp-hud-item">
          <small>得分</small>
          <b className="rp-mono" data-testid="cutrope-score">
            {shownScore}
          </b>
        </span>
        <span className="rp-hud-item">
          <small>星星</small>
          <b>
            {shownStars}
            <em>/{totalStars}</em>
          </b>
        </span>
        <span className="rp-hud-item">
          <small>计时</small>
          <b className="rp-mono">{formatClock(shownElapsed)}</b>
        </span>
        <span className="rp-hud-item">
          <small>本关最佳</small>
          <b className="rp-mono">{bestScore === null ? "—" : bestScore}</b>
        </span>
      </div>

      <div className="rp-record">
        <span>
          历史最高 <b>{bestOverall > 0 ? bestOverall : "—"}</b>
          <em className="rp-record-sep">·</em>
          <span>共 {LEVELS.length} 关</span>
        </span>
        <span>
          {stat && stat.plays > 0
            ? `已玩 ${stat.plays} 局`
            : "成绩会保存在这台设备"}
        </span>
      </div>

      <div className="rp-cut-stage">
        <canvas
          ref={canvasRef}
          className="rp-cut-canvas"
          data-testid="cutrope-canvas"
          role="application"
          aria-label={`割绳子第 ${levelIndex + 1} 关 ${level.name}，滑动或拖拽切断绳子，先吃星星再进小怪物嘴里`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
          onContextMenu={(event) => event.preventDefault()}
        />

        {phase === "won" ? (
          <div
            className="rp-overlay"
            data-testid="cutrope-win"
            role="dialog"
            aria-label="割绳子过关"
          >
            <div className="rp-overlay-card">
              <span className="rp-win-icon" aria-hidden="true">
                <Icon name="trophy" size={26} />
              </span>
              <b className="rp-overlay-title">接住啦！</b>
              <p className="rp-overlay-sub">
                第 {levelIndex + 1} 关「{level.name}」
              </p>
              <div className="rp-win-grid">
                <span>
                  <small>得分</small>
                  <b>{finalScore}</b>
                </span>
                <span>
                  <small>星星</small>
                  <b>
                    {finalStars}/{totalStars}
                  </b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(finalDuration)}</b>
                </span>
                <span>
                  <small>最佳</small>
                  <b>{bestScore ?? finalScore}</b>
                </span>
              </div>
              {newBest ? <span className="rp-newbest">新纪录</span> : null}
              <div className="rp-overlay-actions">
                <button
                  type="button"
                  className="rp-btn rp-btn-primary"
                  onClick={advance}
                >
                  {levelIndex < LEVELS.length - 1 ? "下一关" : "回到第一关"}
                </button>
                <button type="button" className="rp-btn" onClick={restart}>
                  再玩一次
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {phase === "lost" ? (
          <div
            className="rp-overlay"
            data-testid="cutrope-lost"
            role="dialog"
            aria-label="糖果掉下去了"
          >
            <div className="rp-overlay-card">
              <span className="rp-win-icon rp-lost-icon" aria-hidden="true">
                <Icon name="undo" size={24} />
              </span>
              <b className="rp-overlay-title">糖果掉下去了</b>
              <p className="rp-overlay-sub">
                {totalStars - starsGot > 0
                  ? `还差 ${totalStars - starsGot} 颗星星没吃到`
                  : "星星吃完了，但没落进嘴里"}
              </p>
              <p className="rp-overlay-hint">{level.hint}</p>
              <div className="rp-overlay-actions">
                <button
                  type="button"
                  className="rp-btn rp-btn-primary"
                  onClick={restart}
                >
                  再试一次
                </button>
                <button
                  type="button"
                  className="rp-btn"
                  onClick={() => selectLevel((levelIndex + 1) % LEVELS.length)}
                >
                  换一关
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <p className={`rp-cut-hint${gateOpen ? " rp-is-open" : ""}`} aria-live="polite">
        <Icon name={gateOpen ? "spark" : "help"} size={14} />
        <span>{hintText}</span>
      </p>

      <div className="rp-levelbar">
        <span className="rp-levelbar-label">关卡</span>
        <div className="rp-levels" role="group" aria-label="割绳子关卡">
          {LEVELS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`rp-level-btn${index === levelIndex ? " rp-is-active" : ""}${
                bestMap[item.id] ? " rp-is-done" : ""
              }`}
              aria-label={`第 ${index + 1} 关 ${item.name}`}
              aria-pressed={index === levelIndex}
              onClick={() => selectLevel(index)}
            >
              {index + 1}
            </button>
          ))}
        </div>
      </div>

      <p className="rp-foot">
        <Icon name="help" size={14} />
        <span>
          糖果挂在绳子上，滑动（或点按）绳子即可剪断。先让糖果吃光所有星星，
          小怪物才会张开嘴；再把糖果送进嘴里就过关。物理摆动 + 抛物线落点，
          剪早一点、晚一点结果都不一样。键盘 R 重开。
        </span>
      </p>
    </div>
  );
}

/** 仅用于类型兜底；正常流程不会走到这里。 */
function makeSimFallback(): LevelDef {
  return {
    id: "cut-fallback",
    name: "第一口",
    hint: "剪断绳子，让糖果落进嘴里。",
    candy: { x: 180, y: 200 },
    ropes: [{ x: 180, y: 100 }],
    stars: [],
    mouth: { x: 180, y: 470 },
  };
}
