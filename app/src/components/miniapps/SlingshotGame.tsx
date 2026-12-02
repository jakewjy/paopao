import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
} from "react";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./runner.css";

/* ============================================================
   弹弓 · Slingshot
   - 拖动弹弓皮筋，松手把弹珠弹出去，用轨迹线预判落点；
   - 弹珠撞倒木箱 / 石台 / 玻璃和靶子，按命中计分；
   - 每关固定弹珠数 + 目标分，8 关递进，进度存 localStorage；
   - 物理用固定步长自转，画面全部 Canvas 绘制。
   ============================================================ */

type Material = "wood" | "stone" | "glass";
type BodyKind = "block" | "target";
type Phase = "aim" | "flying" | "settle" | "result";

type Body = {
  id: number;
  kind: BodyKind;
  mat: Material;
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  angle: number;
  av: number;
  dynamic: boolean;
  scored: boolean;
  homeX: number;
  homeY: number;
};

type Marble = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  rest: number;
  trail: { x: number; y: number }[];
  trailTimer: number;
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  ttl: number;
  size: number;
  color: string;
  gravity: number;
};

type Result = {
  won: boolean;
  score: number;
  target: number;
  level: number;
};

type Game = {
  phase: Phase;
  level: number;
  score: number;
  target: number;
  marblesLeft: number;
  bodies: Body[];
  marble: Marble | null;
  particles: Particle[];
  groundY: number;
  worldH: number;
  settleTimer: number;
  settleHold: number;
  result: Result | null;
  time: number;
  shake: number;
  flash: number;
  startedAt: number;
  shots: number;
};

type Aim = {
  active: boolean;
  pointerId: number;
  x: number;
  y: number;
  pull: number;
};

type Progress = {
  unlocked: number;
  best: number[];
};

type Ui = {
  level: number;
  score: number;
  target: number;
  marbles: number;
  phase: Phase;
  result: Result | null;
  unlocked: number;
  bestByLevel: number[];
  bestTotal: number;
};

type View = {
  w: number;
  h: number;
  dpr: number;
  scale: number;
  worldH: number;
  groundY: number;
};

type LayoutBlock = {
  x: number;
  e: number;
  w: number;
  h: number;
  mat: Material;
};

type LayoutTarget = {
  x: number;
  e: number;
};

type LevelDef = {
  name: string;
  hint: string;
  marbles: number;
  target: number;
  blocks: LayoutBlock[];
  targets: LayoutTarget[];
};

const WORLD_W = 430;
const GROUND_H = 58;
const SLING_X = 82;
const SLING_TOP = 116;
const BALL_R = 10.5;
const MAX_PULL = 72;
const MIN_PULL = 10;
const POWER = 10.2;
const GRAVITY = 1500;
const SUBSTEP = 1 / 240;
const TARGET_W = 26;
const TARGET_H = 34;
const RESTITUTION = 0.38;
const PROGRESS_PREFIX = "paopao.slingshot.progress.v1";

const MATERIALS: Record<Material, { fill: string; edge: string; light: string }> = {
  wood: { fill: "#c68d52", edge: "#7d5025", light: "#e8b97f" },
  stone: { fill: "#9aa7b4", edge: "#5f6c79", light: "#c7d3dd" },
  glass: { fill: "rgba(154, 222, 236, 0.72)", edge: "rgba(72, 160, 184, 0.9)", light: "rgba(255, 255, 255, 0.85)" },
};

function blk(
  x: number,
  e: number,
  w: number,
  h: number,
  mat: Material = "wood",
): LayoutBlock {
  return { x, e, w, h, mat };
}

function can(x: number, e: number): LayoutTarget {
  return { x, e };
}

/* ---------- 8 关布局 ---------- */

const LEVELS: LevelDef[] = [
  {
    name: "三个罐子",
    hint: "先把罐子打倒两个",
    marbles: 3,
    target: 200,
    blocks: [blk(268, 0, 30, 44, "wood")],
    targets: [can(310, 0), can(348, 0), can(386, 0)],
  },
  {
    name: "木箱高台",
    hint: "打掉高台上的两只罐子",
    marbles: 3,
    target: 200,
    blocks: [
      blk(300, 0, 42, 26),
      blk(354, 0, 42, 26),
      blk(296, 26, 104, 12, "stone"),
    ],
    targets: [can(310, 38), can(360, 38)],
  },
  {
    name: "双塔",
    hint: "两座塔，各顶着一只罐子",
    marbles: 3,
    target: 220,
    blocks: [
      blk(286, 0, 34, 32),
      blk(286, 32, 34, 32),
      blk(348, 0, 34, 32),
      blk(348, 32, 34, 32),
    ],
    targets: [can(292, 64), can(354, 64)],
  },
  {
    name: "桥洞",
    hint: "桥上和地面都有靶子",
    marbles: 3,
    target: 240,
    blocks: [
      blk(292, 0, 26, 64, "stone"),
      blk(352, 0, 26, 64, "stone"),
      blk(288, 64, 94, 12),
    ],
    targets: [can(300, 76), can(340, 76), can(398, 0)],
  },
  {
    name: "高塔",
    hint: "打塔底，整座塔都会倒",
    marbles: 3,
    target: 180,
    blocks: [
      blk(330, 0, 50, 22),
      blk(330, 22, 50, 22),
      blk(330, 44, 50, 22),
      blk(330, 66, 50, 22),
      blk(330, 88, 50, 22),
    ],
    targets: [can(344, 110)],
  },
  {
    name: "双塔堡垒",
    hint: "塔顶的罐子最值钱",
    marbles: 4,
    target: 260,
    blocks: [
      blk(282, 0, 32, 28),
      blk(282, 28, 32, 28),
      blk(282, 56, 32, 28),
      blk(356, 0, 32, 28),
      blk(356, 28, 32, 28),
      blk(356, 56, 32, 28),
      blk(320, 0, 28, 52, "stone"),
    ],
    targets: [can(288, 84), can(362, 84)],
  },
  {
    name: "玻璃堡垒",
    hint: "玻璃很脆，一碰就碎",
    marbles: 4,
    target: 300,
    blocks: [
      blk(292, 0, 26, 54, "glass"),
      blk(288, 54, 86, 12, "glass"),
      blk(378, 0, 30, 40, "stone"),
      blk(256, 0, 30, 26, "wood"),
    ],
    targets: [can(300, 66), can(340, 66), can(380, 40)],
  },
  {
    name: "最终城塞",
    hint: "四只罐子，四个弹珠",
    marbles: 4,
    target: 400,
    blocks: [
      blk(270, 0, 30, 40, "stone"),
      blk(308, 0, 30, 40, "stone"),
      blk(346, 0, 30, 40, "stone"),
      blk(384, 0, 30, 40, "stone"),
      blk(266, 40, 152, 14, "wood"),
      blk(316, 54, 28, 26, "glass"),
      blk(354, 54, 28, 26, "glass"),
      blk(312, 80, 74, 10, "stone"),
    ],
    targets: [can(278, 54), can(390, 54), can(326, 90), can(358, 90)],
  },
];

/* ---------- 小工具 ---------- */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundRect(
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

function anchorOf(game: Game): { x: number; y: number } {
  return { x: SLING_X, y: game.groundY - SLING_TOP };
}

function clampAim(
  worldX: number,
  worldY: number,
  anchor: { x: number; y: number },
): { x: number; y: number; pull: number } {
  let dx = Math.min(0, worldX - anchor.x);
  let dy = Math.max(0, worldY - anchor.y);
  let len = Math.hypot(dx, dy);
  if (len > MAX_PULL) {
    dx *= MAX_PULL / len;
    dy *= MAX_PULL / len;
    len = MAX_PULL;
  }
  return { x: anchor.x + dx, y: anchor.y + dy, pull: len };
}

function aimVector(
  aim: Aim,
  anchor: { x: number; y: number },
): { vx: number; vy: number; power: number } | null {
  const dx = Math.min(0, aim.x - anchor.x);
  const dy = Math.max(0, aim.y - anchor.y);
  const rawLen = Math.hypot(dx, dy);
  if (rawLen < 4) return null;
  const len = Math.min(rawLen, MAX_PULL);
  const angle = clamp(Math.atan2(dy, Math.max(0.001, -dx)), 0.09, 1.44);
  const speed = Math.max(110, len * POWER);
  return {
    vx: Math.cos(angle) * speed,
    vy: -Math.sin(angle) * speed,
    power: len / MAX_PULL,
  };
}

/* ---------- localStorage ---------- */

function progressKey(gameId: string, variant: string, userId: string): string {
  return `${PROGRESS_PREFIX}.${gameId}.${variant}.${userId}`;
}

function readProgress(key: string): Progress {
  const fallback: Progress = { unlocked: 1, best: [] };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return fallback;
    const record = parsed as { unlocked?: unknown; best?: unknown };
    const unlocked = Number(record.unlocked);
    const best = Array.isArray(record.best)
      ? record.best.map((value) => {
          const numeric = Number(value);
          return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
        })
      : [];
    return {
      unlocked: Number.isFinite(unlocked)
        ? clamp(Math.floor(unlocked), 1, LEVELS.length)
        : 1,
      best: best.slice(0, LEVELS.length),
    };
  } catch {
    return fallback;
  }
}

function writeProgress(key: string, progress: Progress): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(progress));
  } catch {
    // 隐私模式写不进去也不影响这一局。
  }
}

/* ---------- 关卡构建 ---------- */

function createGame(levelIndex: number, groundY: number, worldH: number): Game {
  const level = LEVELS[clamp(levelIndex, 0, LEVELS.length - 1)];
  const bodies: Body[] = [];
  let id = 1;

  for (const block of level.blocks) {
    bodies.push({
      id,
      kind: "block",
      mat: block.mat,
      x: block.x,
      y: groundY - block.e - block.h,
      w: block.w,
      h: block.h,
      vx: 0,
      vy: 0,
      angle: 0,
      av: 0,
      dynamic: false,
      scored: false,
      homeX: block.x,
      homeY: groundY - block.e - block.h,
    });
    id += 1;
  }

  for (const target of level.targets) {
    bodies.push({
      id,
      kind: "target",
      mat: "stone",
      x: target.x,
      y: groundY - target.e - TARGET_H,
      w: TARGET_W,
      h: TARGET_H,
      vx: 0,
      vy: 0,
      angle: 0,
      av: 0,
      dynamic: false,
      scored: false,
      homeX: target.x,
      homeY: groundY - target.e - TARGET_H,
    });
    id += 1;
  }

  return {
    phase: "aim",
    level: levelIndex,
    score: 0,
    target: level.target,
    marblesLeft: level.marbles,
    bodies,
    marble: null,
    particles: [],
    groundY,
    worldH,
    settleTimer: 0,
    settleHold: 0,
    result: null,
    time: 0,
    shake: 0,
    flash: 0,
    startedAt: 0,
    shots: 0,
  };
}

function rebase(game: Game, groundY: number, worldH: number): void {
  const delta = groundY - game.groundY;
  if (Math.abs(delta) > 0.01) {
    for (const body of game.bodies) {
      body.y += delta;
      body.homeY += delta;
    }
    if (game.marble) game.marble.y += delta;
    for (const particle of game.particles) particle.y += delta;
  }
  game.groundY = groundY;
  game.worldH = worldH;
}

/* ---------- 粒子 ---------- */

function pushParticle(game: Game, particle: Particle): void {
  if (game.particles.length >= 140) game.particles.shift();
  game.particles.push(particle);
}

function burst(
  game: Game,
  x: number,
  y: number,
  color: string,
  count = 8,
): void {
  for (let index = 0; index < count; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 30 + Math.random() * 160;
    const life = 0.35 + Math.random() * 0.4;
    pushParticle(game, {
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      life,
      ttl: life,
      size: 1.6 + Math.random() * 2.6,
      color,
      gravity: 620,
    });
  }
}

function confetti(game: Game): void {
  for (let index = 0; index < 40; index += 1) {
    const life = 0.9 + Math.random() * 0.7;
    pushParticle(game, {
      x: WORLD_W * (0.2 + Math.random() * 0.6),
      y: game.groundY - 120 - Math.random() * 120,
      vx: -60 + Math.random() * 120,
      vy: -120 - Math.random() * 160,
      life,
      ttl: life,
      size: 2 + Math.random() * 3,
      color: ["#ffd166", "#ff6b6b", "#4ecdc4", "#a78bfa", "#ffffff"][
        index % 5
      ],
      gravity: 380,
    });
  }
}

function updateParticles(game: Game, dt: number): void {
  if (game.particles.length === 0) return;
  for (const particle of game.particles) {
    particle.life -= dt;
    particle.vy += particle.gravity * dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
  }
  game.particles = game.particles.filter((particle) => particle.life > 0);
}

/* ---------- 物理 ---------- */

function wakeBody(game: Game, body: Body): void {
  if (body.dynamic) return;
  body.dynamic = true;
  const queue: Body[] = [body];
  let guard = 0;
  while (queue.length > 0 && guard < 40) {
    guard += 1;
    const current = queue.pop();
    if (!current) break;
    for (const other of game.bodies) {
      if (other.dynamic) continue;
      const restingOn = Math.abs(other.y + other.h - current.y) < 9;
      const overlaps =
        other.x < current.x + current.w && other.x + other.w > current.x;
      if (restingOn && overlaps) {
        other.dynamic = true;
        queue.push(other);
      }
    }
  }
}

function awardTarget(game: Game, body: Body): void {
  if (game.phase === "result") return;
  if (body.kind !== "target" || body.scored) return;
  body.scored = true;
  game.score += 100;
  game.flash = Math.min(1, game.flash + 0.3);
  burst(
    game,
    body.x + body.w * 0.5,
    body.y + body.h * 0.4,
    "#ffd166",
    10,
  );
}

function collideMarble(game: Game, marble: Marble, body: Body): void {
  const closestX = clamp(marble.x, body.x, body.x + body.w);
  const closestY = clamp(marble.y, body.y, body.y + body.h);
  const dx = marble.x - closestX;
  const dy = marble.y - closestY;
  const distanceSq = dx * dx + dy * dy;
  if (distanceSq > marble.r * marble.r) return;

  let nx: number;
  let ny: number;
  if (distanceSq > 0.0001) {
    const distance = Math.sqrt(distanceSq);
    nx = dx / distance;
    ny = dy / distance;
    marble.x += nx * (marble.r - distance + 0.05);
    marble.y += ny * (marble.r - distance + 0.05);
  } else {
    const left = marble.x - body.x;
    const right = body.x + body.w - marble.x;
    const top = marble.y - body.y;
    const bottom = body.y + body.h - marble.y;
    const min = Math.min(left, right, top, bottom);
    if (min === left) {
      nx = -1;
      ny = 0;
    } else if (min === right) {
      nx = 1;
      ny = 0;
    } else if (min === top) {
      nx = 0;
      ny = -1;
    } else {
      nx = 0;
      ny = 1;
    }
    marble.x += nx * marble.r;
    marble.y += ny * marble.r;
  }

  const velocityAlongNormal = marble.vx * nx + marble.vy * ny;
  if (velocityAlongNormal >= 0) return;

  marble.vx -= (1 + RESTITUTION) * velocityAlongNormal * nx;
  marble.vy -= (1 + RESTITUTION) * velocityAlongNormal * ny;

  // 切向摩擦，避免擦边球一直滑。
  const tangentX = -ny;
  const tangentY = nx;
  const tangentSpeed = marble.vx * tangentX + marble.vy * tangentY;
  marble.vx -= tangentSpeed * 0.16 * tangentX;
  marble.vy -= tangentSpeed * 0.16 * tangentY;

  const impact = Math.min(920, Math.abs(velocityAlongNormal) * 0.92);
  body.vx += nx * impact * 0.55 + marble.vx * 0.15;
  body.vy += ny * impact * 0.4 - impact * 0.05;
  body.av += (nx * 0.4 + (Math.random() - 0.5) * 0.5) * (impact / 420);
  body.angle = clamp(body.angle, -0.5, 0.5);
  wakeBody(game, body);

  // 直接砸中靶子就算命中，哪怕只是擦到罐口，也比“看着打中了却没分”好。
  if (impact > 90) awardTarget(game, body);

  if (impact > 90) {
    game.shake = Math.min(7, game.shake + impact * 0.008);
    game.flash = Math.min(1, game.flash + 0.14);
    burst(
      game,
      marble.x,
      marble.y,
      impact > 520 ? "#ffe08a" : "#ffffff",
      3 + Math.floor(impact / 200),
    );
  }
}

function stepBodies(game: Game, dt: number): void {
  for (const body of game.bodies) {
    if (!body.dynamic) continue;
    body.vy += GRAVITY * dt;
    body.x += body.vx * dt;
    body.y += body.vy * dt;
    body.angle += body.av * dt;
    body.av *= 0.988;

    if (body.x < 1) {
      body.x = 1;
      body.vx = Math.abs(body.vx) * 0.28;
    }
    if (body.x + body.w > WORLD_W - 1) {
      body.x = WORLD_W - 1 - body.w;
      body.vx = -Math.abs(body.vx) * 0.28;
    }

    if (body.y + body.h > game.groundY) {
      body.y = game.groundY - body.h;
      if (body.vy > 0) {
        body.vy = -body.vy * 0.16;
        if (Math.abs(body.vy) < 55) body.vy = 0;
      }
      if (body.vy === 0) {
        body.vx *= Math.max(0, 1 - dt * 3.4);
        body.av *= Math.max(0, 1 - dt * 5);
        if (Math.abs(body.vx) < 8) body.vx = 0;
        if (Math.abs(body.av) < 0.2) body.av = 0;
      }
    }

    if (body.vy === 0) {
      body.angle += (0 - body.angle) * Math.min(1, dt * 4);
    }
    body.angle = clamp(body.angle, -0.5, 0.5);
  }
}

function resolveBodyCollisions(game: Game): void {
  const list = game.bodies;
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      if (!a.dynamic && !b.dynamic) continue;
      const overlapX =
        Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY =
        Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (overlapX <= 0.4 || overlapY <= 0.4) continue;

      if (overlapX < overlapY) {
        const aLeft = a.x + a.w * 0.5 < b.x + b.w * 0.5;
        if (a.dynamic && b.dynamic) {
          a.x += aLeft ? -overlapX * 0.5 : overlapX * 0.5;
          b.x += aLeft ? overlapX * 0.5 : -overlapX * 0.5;
          const exchange = (a.vx - b.vx) * 0.4;
          a.vx -= exchange;
          b.vx += exchange;
        } else if (a.dynamic) {
          a.x += aLeft ? -overlapX : overlapX;
          a.vx *= -0.18;
          if (Math.abs(a.vx) > 120) wakeBody(game, b);
        } else {
          b.x += aLeft ? overlapX : -overlapX;
          b.vx *= -0.18;
          if (Math.abs(b.vx) > 120) wakeBody(game, a);
        }
      } else {
        const aAbove = a.y + a.h * 0.5 < b.y + b.h * 0.5;
        if (a.dynamic && b.dynamic) {
          a.y += aAbove ? -overlapY * 0.5 : overlapY * 0.5;
          b.y += aAbove ? overlapY * 0.5 : -overlapY * 0.5;
          if (aAbove) {
            if (a.vy > 0) a.vy = 0;
            if (b.vy < 0) b.vy = 0;
          } else {
            if (b.vy > 0) b.vy = 0;
            if (a.vy < 0) a.vy = 0;
          }
          a.vx *= 0.97;
          b.vx *= 0.97;
        } else if (a.dynamic) {
          if (aAbove) {
            a.y -= overlapY;
            if (a.vy > 0) a.vy = 0;
          } else {
            a.y += overlapY;
            if (a.vy < 0) a.vy = 0;
          }
          a.vx *= 0.9;
          if (Math.abs(a.vy) > 160 && !b.dynamic) wakeBody(game, b);
        } else if (b.dynamic) {
          if (!aAbove) {
            b.y -= overlapY;
            if (b.vy > 0) b.vy = 0;
          } else {
            b.y += overlapY;
            if (b.vy < 0) b.vy = 0;
          }
          b.vx *= 0.9;
          if (Math.abs(b.vy) > 160) wakeBody(game, a);
        }
      }
    }
  }
}

function scoreBodies(game: Game): void {
  if (game.phase === "result") return;
  for (const body of game.bodies) {
    if (body.scored || !body.dynamic) continue;
    const moveX = Math.abs(body.x - body.homeX);
    const moveY = body.y - body.homeY;
    if (body.kind === "target") {
      if (moveX > 9 || moveY > 7) awardTarget(game, body);
    } else if (moveX > 15 || moveY > 15) {
      body.scored = true;
      game.score += 30;
      burst(
        game,
        body.x + body.w * 0.5,
        body.y + body.h * 0.4,
        MATERIALS[body.mat].light,
        4,
      );
    }
  }
}

function simulate(game: Game, dt: number): void {
  const marble = game.marble;
  if (marble) {
    marble.life += dt;
    marble.vy += GRAVITY * dt;
    marble.x += marble.vx * dt;
    marble.y += marble.vy * dt;

    if (marble.x - marble.r < 0) {
      marble.x = marble.r;
      marble.vx = Math.abs(marble.vx) * 0.4;
    }

    if (marble.y + marble.r > game.groundY) {
      marble.y = game.groundY - marble.r;
      if (marble.vy > 0) {
        marble.vy = -marble.vy * 0.42;
        if (Math.abs(marble.vy) < 48) marble.vy = 0;
      }
      if (marble.vy === 0) {
        marble.vx *= Math.max(0, 1 - dt * 2.2);
        if (Math.abs(marble.vx) < 12) marble.vx = 0;
      }
    }

    for (const body of game.bodies) collideMarble(game, marble, body);

    marble.trailTimer -= dt;
    if (marble.trailTimer <= 0) {
      marble.trailTimer = 0.028;
      marble.trail.push({ x: marble.x, y: marble.y });
      if (marble.trail.length > 24) marble.trail.shift();
    }

    const speed = Math.hypot(marble.vx, marble.vy);
    if (speed < 26) marble.rest += dt;
    else marble.rest = 0;

    if (
      marble.life > 9 ||
      marble.rest > 0.5 ||
      marble.x > WORLD_W + 34 ||
      marble.y > game.groundY + 70
    ) {
      game.marble = null;
      game.settleTimer = 1.05;
    }
  }

  stepBodies(game, dt);
  resolveBodyCollisions(game);
  scoreBodies(game);
}

/* ---------- 绘制 ---------- */

function drawSky(ctx: CanvasRenderingContext2D, game: Game): void {
  const worldH = Math.max(game.worldH, game.groundY + GROUND_H);
  const sky = ctx.createLinearGradient(0, 0, 0, game.groundY);
  sky.addColorStop(0, "#9fd8f0");
  sky.addColorStop(0.55, "#cdeef7");
  sky.addColorStop(1, "#f4f7df");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WORLD_W, worldH);

  // 太阳
  const sunX = WORLD_W * 0.79;
  const sunY = game.groundY - 250;
  const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 86);
  glow.addColorStop(0, "rgba(255, 246, 190, 0.95)");
  glow.addColorStop(0.35, "rgba(255, 228, 140, 0.45)");
  glow.addColorStop(1, "rgba(255, 228, 140, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 86, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff4c0";
  ctx.beginPath();
  ctx.arc(sunX, sunY, 22, 0, Math.PI * 2);
  ctx.fill();

  // 云
  const clouds = [
    { x: 0.18, y: 0.26, s: 1.0, v: 4.5 },
    { x: 0.62, y: 0.18, s: 0.76, v: 7.0 },
    { x: 0.84, y: 0.36, s: 1.18, v: 3.2 },
    { x: 0.38, y: 0.44, s: 0.62, v: 5.6 },
  ];
  for (let index = 0; index < clouds.length; index += 1) {
    const cloud = clouds[index];
    const span = WORLD_W + 180;
    const x = ((cloud.x * span + game.time * cloud.v) % span) - 90;
    const y = game.groundY * cloud.y;
    const size = 20 * cloud.s;
    ctx.fillStyle = "rgba(255, 255, 255, 0.82)";
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.arc(x + size * 1.05, y - size * 0.34, size * 0.78, 0, Math.PI * 2);
    ctx.arc(x + size * 2.0, y + size * 0.06, size * 0.92, 0, Math.PI * 2);
    ctx.arc(x + size * 0.95, y + size * 0.5, size * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }

  // 远山
  ctx.fillStyle = "#a9d7a2";
  ctx.beginPath();
  ctx.moveTo(0, game.groundY);
  ctx.bezierCurveTo(70, game.groundY - 90, 150, game.groundY - 34, 232, game.groundY - 70);
  ctx.bezierCurveTo(310, game.groundY - 104, 380, game.groundY - 40, WORLD_W, game.groundY - 66);
  ctx.lineTo(WORLD_W, game.groundY);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#8dc78c";
  ctx.beginPath();
  ctx.moveTo(0, game.groundY);
  ctx.bezierCurveTo(90, game.groundY - 40, 168, game.groundY - 76, 250, game.groundY - 30);
  ctx.bezierCurveTo(330, game.groundY + 4, 384, game.groundY - 40, WORLD_W, game.groundY - 18);
  ctx.lineTo(WORLD_W, game.groundY);
  ctx.closePath();
  ctx.fill();
}

function drawGround(ctx: CanvasRenderingContext2D, game: Game): void {
  const top = game.groundY;
  const bottom = Math.max(game.worldH, top + GROUND_H);
  const grass = ctx.createLinearGradient(0, top, 0, top + 16);
  grass.addColorStop(0, "#7ccc61");
  grass.addColorStop(1, "#4ea744");
  ctx.fillStyle = grass;
  ctx.fillRect(0, top, WORLD_W, 16);

  const soil = ctx.createLinearGradient(0, top + 16, 0, bottom);
  soil.addColorStop(0, "#a97d4e");
  soil.addColorStop(1, "#6b4b2c");
  ctx.fillStyle = soil;
  ctx.fillRect(0, top + 16, WORLD_W, bottom - top - 16);

  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  ctx.fillRect(0, top, WORLD_W, 2);

  for (let index = 0; index < 26; index += 1) {
    const x = (index * 71 + 23) % WORLD_W;
    const y = top + 24 + ((index * 37) % 30);
    const size = 1.4 + ((index * 13) % 4);
    ctx.fillStyle = index % 3 === 0 ? "rgba(255, 235, 200, 0.4)" : "rgba(52, 35, 20, 0.3)";
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let index = 0; index < 14; index += 1) {
    const x = (index * 97 + 41) % WORLD_W;
    ctx.fillStyle = index % 2 === 0 ? "#fff3bf" : "#ffd6e0";
    ctx.beginPath();
    ctx.arc(x, top + 7 + (index % 3) * 2, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSling(
  ctx: CanvasRenderingContext2D,
  game: Game,
  aim: Aim,
): void {
  const baseY = game.groundY;
  const forkY = baseY - 78;
  const tipY = baseY - 124;
  const leftTip = { x: SLING_X - 20, y: tipY };
  const rightTip = { x: SLING_X + 20, y: tipY };
  const anchor = anchorOf(game);
  const hasBall =
    aim.active || (game.phase === "aim" && game.marblesLeft > 0);
  const ballX = aim.active ? aim.x : anchor.x;
  const ballY = aim.active ? aim.y : anchor.y;

  // 影子
  ctx.fillStyle = "rgba(30, 60, 25, 0.24)";
  ctx.beginPath();
  ctx.ellipse(SLING_X, baseY + 5, 34, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  // 立柱和两根叉
  ctx.lineCap = "round";
  ctx.strokeStyle = "#7c4c27";
  ctx.lineWidth = 15;
  ctx.beginPath();
  ctx.moveTo(SLING_X, baseY);
  ctx.lineTo(SLING_X, forkY + 4);
  ctx.stroke();

  ctx.strokeStyle = "#8e5a30";
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(SLING_X, forkY + 8);
  ctx.lineTo(leftTip.x, leftTip.y);
  ctx.moveTo(SLING_X, forkY + 8);
  ctx.lineTo(rightTip.x, rightTip.y);
  ctx.stroke();

  ctx.strokeStyle = "rgba(255, 233, 190, 0.32)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(SLING_X - 3, baseY - 4);
  ctx.lineTo(SLING_X - 3, forkY + 4);
  ctx.moveTo(SLING_X - 2, forkY + 10);
  ctx.lineTo(leftTip.x - 2, leftTip.y + 4);
  ctx.stroke();

  // 皮筋
  const bandTarget = hasBall
    ? { x: ballX, y: ballY }
    : { x: SLING_X, y: tipY + 24 };
  ctx.strokeStyle = "#4c2f1c";
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(leftTip.x, leftTip.y);
  ctx.lineTo(bandTarget.x - (hasBall ? 6 : 0), bandTarget.y);
  ctx.moveTo(rightTip.x, rightTip.y);
  ctx.lineTo(bandTarget.x + (hasBall ? 6 : 0), bandTarget.y);
  ctx.stroke();

  if (aim.active) {
    // 皮兜
    ctx.fillStyle = "#3d2718";
    roundRect(ctx, ballX - 9, ballY - 12, 18, 24, 6);
    ctx.fill();
  }

  if (hasBall) {
    drawMarbleBall(ctx, ballX, ballY, BALL_R, false);
  }

  // 力度条
  if (aim.active) {
    const power = clamp(aim.pull / MAX_PULL, 0, 1);
    const barX = SLING_X - 30;
    const barY = baseY + 26;
    ctx.fillStyle = "rgba(20, 40, 25, 0.34)";
    roundRect(ctx, barX, barY, 60, 7, 3.5);
    ctx.fill();
    const meter = ctx.createLinearGradient(barX, 0, barX + 60, 0);
    meter.addColorStop(0, "#8ee06a");
    meter.addColorStop(0.6, "#ffd166");
    meter.addColorStop(1, "#ff6b6b");
    ctx.fillStyle = meter;
    roundRect(ctx, barX + 1, barY + 1, Math.max(2, 58 * power), 5, 2.5);
    ctx.fill();
  }
}

function drawMarbleBall(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  flying: boolean,
): void {
  ctx.save();
  if (flying) {
    ctx.shadowColor = "rgba(20, 60, 90, 0.35)";
    ctx.shadowBlur = 10;
  }
  const ball = ctx.createRadialGradient(
    x - radius * 0.35,
    y - radius * 0.4,
    radius * 0.2,
    x,
    y,
    radius,
  );
  ball.addColorStop(0, "#ffffff");
  ball.addColorStop(0.28, "#bfe9ff");
  ball.addColorStop(0.72, "#5aa9d8");
  ball.addColorStop(1, "#235f8c");
  ctx.fillStyle = ball;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(18, 60, 90, 0.55)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.86)";
  ctx.beginPath();
  ctx.arc(x - radius * 0.32, y - radius * 0.38, radius * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBody(ctx: CanvasRenderingContext2D, body: Body): void {
  const palette = MATERIALS[body.mat];
  const cx = body.x + body.w * 0.5;
  const cy = body.y + body.h * 0.5;

  ctx.save();
  ctx.fillStyle = "rgba(40, 30, 10, 0.16)";
  roundRect(ctx, body.x + 2, body.y + 4, body.w, body.h, 3);
  ctx.fill();

  ctx.translate(cx, cy);
  ctx.rotate(clamp(body.angle, -0.5, 0.5));

  if (body.kind === "target") {
    // 靶子罐：金属罐身 + 红色环靶
    const bodyGrad = ctx.createLinearGradient(-body.w / 2, 0, body.w / 2, 0);
    bodyGrad.addColorStop(0, "#c9d5dd");
    bodyGrad.addColorStop(0.32, "#f3f7fa");
    bodyGrad.addColorStop(0.7, "#dbe5ec");
    bodyGrad.addColorStop(1, "#9aa9b5");
    ctx.fillStyle = bodyGrad;
    roundRect(ctx, -body.w / 2, -body.h / 2, body.w, body.h, 4);
    ctx.fill();
    ctx.strokeStyle = "rgba(50, 70, 85, 0.6)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = "#d84a4a";
    ctx.fillRect(-body.w / 2, -body.h * 0.16, body.w, body.h * 0.3);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#d84a4a";
    ctx.beginPath();
    ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
    roundRect(ctx, -body.w / 2 + 3, -body.h / 2 + 2, 2.6, body.h - 4, 1.3);
    ctx.fill();
  } else {
    const fill = ctx.createLinearGradient(
      -body.w / 2,
      -body.h / 2,
      body.w / 2,
      body.h / 2,
    );
    fill.addColorStop(0, palette.light);
    fill.addColorStop(0.45, palette.fill);
    fill.addColorStop(1, palette.edge);
    ctx.fillStyle = fill;
    roundRect(ctx, -body.w / 2, -body.h / 2, body.w, body.h, 3);
    ctx.fill();
    ctx.strokeStyle = palette.edge;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    if (body.mat === "wood") {
      ctx.strokeStyle = "rgba(94, 58, 24, 0.45)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-body.w / 2 + 4, -body.h / 6);
      ctx.lineTo(body.w / 2 - 4, -body.h / 6);
      ctx.moveTo(-body.w / 2 + 4, body.h / 6);
      ctx.lineTo(body.w / 2 - 4, body.h / 6);
      ctx.stroke();
    } else if (body.mat === "stone") {
      ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
      for (let index = 0; index < 4; index += 1) {
        ctx.beginPath();
        ctx.arc(
          -body.w * 0.26 + index * body.w * 0.16,
          -body.h * 0.18 + (index % 2) * body.h * 0.3,
          1.4,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    } else {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-body.w * 0.28, -body.h * 0.3);
      ctx.lineTo(body.w * 0.16, body.h * 0.24);
      ctx.stroke();
    }

    ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
    roundRect(ctx, -body.w / 2 + 2, -body.h / 2 + 2, body.w - 4, 2.4, 1.2);
    ctx.fill();
  }

  ctx.restore();
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  game: Game,
  aim: Aim,
): void {
  if (!aim.active) return;
  const anchor = anchorOf(game);
  const vector = aimVector(aim, anchor);
  if (!vector) return;

  const length = Math.hypot(vector.vx, vector.vy) || 1;
  const startX = anchor.x + (vector.vx / length) * (BALL_R + 2);
  const startY = anchor.y + (vector.vy / length) * (BALL_R + 2);

  ctx.save();
  for (let index = 1; index <= 34; index += 1) {
    const t = index * 0.055;
    const px = startX + vector.vx * t;
    const py = startY + vector.vy * t + 0.5 * GRAVITY * t * t;
    if (py > game.groundY + 4 || px > WORLD_W + 10 || px < -10) break;
    const fade = 1 - index / 38;
    ctx.globalAlpha = 0.62 * fade;
    ctx.fillStyle = index % 2 === 0 ? "#ffffff" : "#ffe9a3";
    ctx.beginPath();
    ctx.arc(px, py, Math.max(1.4, 3.2 * fade + 1), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawParticles(ctx: CanvasRenderingContext2D, game: Game): void {
  for (const particle of game.particles) {
    const ratio = clamp(particle.life / particle.ttl, 0, 1);
    ctx.globalAlpha = ratio;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size * (0.5 + ratio * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  game: Game,
  aim: Aim,
): void {
  const shakeX = game.shake > 0 ? (Math.random() - 0.5) * game.shake : 0;
  const shakeY = game.shake > 0 ? (Math.random() - 0.5) * game.shake : 0;
  ctx.save();
  ctx.translate(shakeX, shakeY);

  drawSky(ctx, game);
  drawGround(ctx, game);

  drawSling(ctx, game, aim);

  for (const body of game.bodies) drawBody(ctx, body);

  if (game.marble) {
    const marble = game.marble;
    for (let index = 0; index < marble.trail.length; index += 1) {
      const point = marble.trail[index];
      const ratio = (index + 1) / marble.trail.length;
      ctx.globalAlpha = ratio * 0.28;
      ctx.fillStyle = "#bfe9ff";
      ctx.beginPath();
      ctx.arc(point.x, point.y, marble.r * ratio * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    drawMarbleBall(ctx, marble.x, marble.y, marble.r, true);
  }

  drawAim(ctx, game, aim);
  drawParticles(ctx, game);

  if (game.shots === 0 && game.phase === "aim") {
    ctx.fillStyle = "rgba(24, 52, 62, 0.5)";
    ctx.font = "600 15px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("按住画面往后拉 · 松手发射", WORLD_W / 2, 36);
    ctx.textAlign = "left";
  }

  ctx.restore();

  if (game.flash > 0) {
    ctx.fillStyle = `rgba(255, 236, 170, ${game.flash * 0.16})`;
    ctx.fillRect(0, 0, WORLD_W, Math.max(game.worldH, game.groundY + GROUND_H));
  }
}

/* ---------- 组件 ---------- */

export function SlingshotGame({
  game,
  me,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = game.variants.some((item) => item.id === variant)
    ? variant
    : game.defaultVariant;
  const statBest = stat?.bestScore ?? 0;
  const storageKey = progressKey(game.id, activeVariant, me.id);

  const [bootGame] = useState(() => createGame(0, 400, 480));
  const [ui, setUi] = useState<Ui>(() => ({
    level: 0,
    score: 0,
    target: LEVELS[0].target,
    marbles: LEVELS[0].marbles,
    phase: "aim",
    result: null,
    unlocked: 1,
    bestByLevel: [],
    bestTotal: statBest,
  }));

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const viewRef = useRef<View>({
    w: 358,
    h: 420,
    dpr: 1,
    scale: 358 / WORLD_W,
    worldH: 420 / (358 / WORLD_W),
    groundY: 420 / (358 / WORLD_W) - GROUND_H,
  });
  const gameRef = useRef<Game>(bootGame);
  const aimRef = useRef<Aim>({
    active: false,
    pointerId: -1,
    x: SLING_X,
    y: bootGame.groundY - SLING_TOP,
    pull: 0,
  });
  const progressRef = useRef<Progress>({ unlocked: 1, best: [] });
  const reportedRef = useRef(false);
  const hudRef = useRef({ score: 0, marbles: 0, phase: "aim" as Phase });
  const statBestRef = useRef(statBest);
  const storageKeyRef = useRef(storageKey);

  statBestRef.current = statBest;
  storageKeyRef.current = storageKey;

  const propsRef = useRef({
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  });
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  };

  const hasNext = ui.level < LEVELS.length - 1;

  const accentStyle = {
    "--rn-accent": game.accent || "#e07a3f",
    "--rn-accent-2": game.accent2 || "#f2b53c",
    "--rn-deep": game.deep || "#3a2213",
  } as CSSProperties;

  const syncUi = useCallback(() => {
    const current = gameRef.current;
    const progress = progressRef.current;
    hudRef.current = {
      score: current.score,
      marbles: current.marblesLeft,
      phase: current.phase,
    };
    let bestFromProgress = 0;
    for (const value of progress.best) {
      if (value > bestFromProgress) bestFromProgress = value;
    }
    setUi({
      level: current.level,
      score: current.score,
      target: current.target,
      marbles: current.marblesLeft,
      phase: current.phase,
      result: current.result,
      unlocked: progress.unlocked,
      bestByLevel: progress.best,
      bestTotal: Math.max(statBestRef.current, bestFromProgress),
    });
  }, []);

  const finishLevel = useCallback(
    (won: boolean) => {
      const current = gameRef.current;
      if (current.phase === "result") return;
      current.phase = "result";
      current.result = {
        won,
        score: current.score,
        target: current.target,
        level: current.level,
      };

      // 无论输赢都保存本关最高分；过关才解锁下一关。
      const progress = progressRef.current;
      const nextBest = [...progress.best];
      while (nextBest.length < LEVELS.length) nextBest.push(0);
      nextBest[current.level] = Math.max(
        nextBest[current.level] ?? 0,
        current.score,
      );
      const unlocked = won
        ? Math.min(LEVELS.length, Math.max(progress.unlocked, current.level + 2))
        : progress.unlocked;
      progressRef.current = { unlocked, best: nextBest };
      writeProgress(storageKeyRef.current, progressRef.current);

      if (won) {
        current.flash = 1;
        current.shake = 5;
        confetti(current);
      } else {
        current.flash = 0.7;
        current.shake = 4;
      }

      syncUi();

      if (reportedRef.current) return;
      reportedRef.current = true;
      const props = propsRef.current;
      const durationMs = current.startedAt
        ? Math.max(0, Date.now() - current.startedAt)
        : 0;
      props.onResult({
        gameId: props.gameId,
        variant: props.variant,
        mode: "solo",
        result: won ? "win" : "complete",
        score: current.score,
        durationMs,
        detail: `第 ${current.level + 1} 关 · ${current.score}/${current.target} 分`,
      });
      props.onNotice(
        won
          ? `第 ${current.level + 1} 关过关，得分 ${current.score}`
          : `弹珠用完了，第 ${current.level + 1} 关 ${current.score}/${current.target} 分`,
      );
    },
    [syncUi],
  );

  const advance = useCallback(
    (dt: number) => {
      const current = gameRef.current;
      current.time += dt;
      updateParticles(current, dt);
      if (current.shake > 0) {
        current.shake = Math.max(0, current.shake - dt * 10);
      }
      if (current.flash > 0) {
        current.flash = Math.max(0, current.flash - dt * 2.6);
      }

      if (current.phase !== "aim") {
        let remaining = dt;
        let guard = 0;
        while (remaining > 0 && guard < 24) {
          const step = Math.min(SUBSTEP, remaining);
          remaining -= step;
          guard += 1;
          simulate(current, step);
        }

        if (current.phase === "flying") {
          if (!current.marble) {
            current.phase = "settle";
            current.settleTimer = 1.05;
            current.settleHold = 0;
          } else if (current.score >= current.target) {
            finishLevel(true);
          }
        }

        if (current.phase === "settle") {
          if (current.score >= current.target) {
            finishLevel(true);
          } else {
            current.settleTimer -= dt;
            if (current.settleTimer <= 0) {
              // 倒塌可能还在继续，等大件停下来再结算。
              const stillMoving = current.bodies.some(
                (body) =>
                  body.dynamic &&
                  (Math.abs(body.vx) > 16 || Math.abs(body.vy) > 26),
              );
              if (stillMoving && current.settleHold < 2.4) {
                current.settleHold += 0.35;
                current.settleTimer = 0.35;
              } else if (current.marblesLeft > 0) {
                current.phase = "aim";
              } else {
                finishLevel(false);
              }
            }
          }
        }
      }

      const hud = hudRef.current;
      if (
        current.score !== hud.score ||
        current.marblesLeft !== hud.marbles ||
        current.phase !== hud.phase
      ) {
        syncUi();
      }
    },
    [finishLevel, syncUi],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const view = viewRef.current;
    if (!canvas || !ctx || view.w < 2 || view.h < 2) return;
    const current = gameRef.current;

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);
    // 命中震屏时世界坐标会偏移，先铺满底色避免画布边缘露白。
    ctx.fillStyle = "#cdeef7";
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.setTransform(
      view.dpr * view.scale,
      0,
      0,
      view.dpr * view.scale,
      0,
      0,
    );
    drawScene(ctx, current, aimRef.current);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) return;
      const dpr = clamp(window.devicePixelRatio || 1, 1, 3);
      const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
      const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctxRef.current = ctx;

      const scale = rect.width / WORLD_W;
      const worldH = rect.height / Math.max(scale, 0.0001);
      const groundY = worldH - GROUND_H;
      viewRef.current = {
        w: rect.width,
        h: rect.height,
        dpr,
        scale,
        worldH,
        groundY,
      };
      rebase(gameRef.current, groundY, worldH);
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
      const dt = Math.min(0.04, Math.max(0, (now - last) / 1000));
      last = now;
      advance(dt);
      draw();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [advance, draw]);

  const loadLevel = useCallback(
    (index: number) => {
      const view = viewRef.current;
      const clamped = clamp(index, 0, LEVELS.length - 1);
      const next = createGame(clamped, view.groundY, view.worldH);
      next.startedAt = Date.now();
      gameRef.current = next;
      aimRef.current = {
        active: false,
        pointerId: -1,
        x: SLING_X,
        y: view.groundY - SLING_TOP,
        pull: 0,
      };
      reportedRef.current = false;
      syncUi();
    },
    [syncUi],
  );

  // 进入游戏 / 换难度 / 换账号时读取进度，从第一关开始。
  useEffect(() => {
    progressRef.current = readProgress(storageKey);
    loadLevel(0);
  }, [storageKey, loadLevel]);

  // 服务端战绩稍后才到，到了就刷新「历史最高」。
  useEffect(() => {
    syncUi();
  }, [statBest, syncUi]);

  const launch = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "aim" || current.marblesLeft <= 0) return;
    const anchor = anchorOf(current);
    const vector = aimVector(aimRef.current, anchor);
    if (!vector) return;
    const length = Math.hypot(vector.vx, vector.vy) || 1;
    current.marble = {
      x: anchor.x + (vector.vx / length) * (BALL_R + 2),
      y: anchor.y + (vector.vy / length) * (BALL_R + 2),
      vx: vector.vx,
      vy: vector.vy,
      r: BALL_R,
      life: 0,
      rest: 0,
      trail: [],
      trailTimer: 0,
    };
    current.marblesLeft -= 1;
    current.shots += 1;
    current.phase = "flying";
    current.startedAt = current.startedAt || Date.now();
    aimRef.current = {
      active: false,
      pointerId: -1,
      x: anchor.x,
      y: anchor.y,
      pull: 0,
    };
    syncUi();
  }, [syncUi]);

  const restart = useCallback(() => {
    loadLevel(gameRef.current.level);
  }, [loadLevel]);

  /* ---------- 指针 ---------- */

  const toWorld = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): { x: number; y: number } => {
    const rect = event.currentTarget.getBoundingClientRect();
    const view = viewRef.current;
    return {
      x: (event.clientX - rect.left) / Math.max(view.scale, 0.0001),
      y: (event.clientY - rect.top) / Math.max(view.scale, 0.0001),
    };
  };

  const onStagePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a")) return;
    const current = gameRef.current;
    if (current.phase !== "aim" || current.marblesLeft <= 0) return;
    if (aimRef.current.active) return;
    const point = toWorld(event);
    const anchor = anchorOf(current);
    const aim = clampAim(point.x, point.y, anchor);
    aimRef.current = {
      active: true,
      pointerId: event.pointerId,
      x: aim.x,
      y: aim.y,
      pull: aim.pull,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 捕获失败时窗口 pointerup 仍能兜底。
    }
  };

  const onStagePointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const aim = aimRef.current;
    if (!aim.active || aim.pointerId !== event.pointerId) return;
    const point = toWorld(event);
    const anchor = anchorOf(gameRef.current);
    const next = clampAim(point.x, point.y, anchor);
    aimRef.current = {
      ...aim,
      x: next.x,
      y: next.y,
      pull: next.pull,
    };
  };

  const onStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const aim = aimRef.current;
    if (!aim.active || aim.pointerId !== event.pointerId) return;
    if (aim.pull >= MIN_PULL) launch();
    aimRef.current = {
      active: false,
      pointerId: -1,
      x: 0,
      y: 0,
      pull: 0,
    };
  };

  const cancelAim = () => {
    if (!aimRef.current.active) return;
    aimRef.current = {
      active: false,
      pointerId: -1,
      x: 0,
      y: 0,
      pull: 0,
    };
  };

  /* ---------- 键盘 ---------- */

  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      const element = target as HTMLElement | null;
      return Boolean(
        element &&
          (element.tagName === "INPUT" ||
            element.tagName === "TEXTAREA" ||
            element.tagName === "SELECT" ||
            element.isContentEditable),
      );
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "r") {
        if (event.repeat) return;
        event.preventDefault();
        restart();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restart]);

  const currentLevel = LEVELS[clamp(ui.level, 0, LEVELS.length - 1)];
  const result = ui.result;
  const canGoNext = Boolean(result?.won) && hasNext;

  return (
    <div
      className="rn-sling rn-game"
      data-testid="slingshot-game"
      style={accentStyle}
    >
      <div className="rn-bar">
        <div className="rn-brand">
          <small className="rn-eyebrow">{game.en || "SLINGSHOT"}</small>
          <b className="rn-title">{game.name || "弹弓"}</b>
        </div>
        <div className="rn-bar-actions">
          <span className="rn-chip">最高 {ui.bestTotal}</span>
          <button
            type="button"
            className="rn-btn"
            data-testid="slingshot-restart"
            onClick={restart}
            aria-label="重新开始本关"
          >
            <Icon name="refresh" size={15} />
            <span>重开</span>
          </button>
        </div>
      </div>

      <div className="rn-hud">
        <div className="rn-stat">
          <small>关卡</small>
          <b>
            {ui.level + 1}
            <em>/{LEVELS.length}</em>
          </b>
        </div>
        <div className="rn-stat">
          <small>得分 / 目标</small>
          <b data-testid="slingshot-score">
            {ui.score}
            <em>/{ui.target}</em>
          </b>
        </div>
        <div className="rn-stat">
          <small>弹珠</small>
          <b>
            {ui.marbles}
            <em>/{currentLevel.marbles}</em>
          </b>
        </div>
      </div>

      <div
        className="rn-stage rn-sling-stage"
        role="application"
        tabIndex={0}
        aria-label="弹弓：按住画面向后拉皮筋，松手发射弹珠，撞倒方块和靶子达到目标分"
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={cancelAim}
        onLostPointerCapture={cancelAim}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas
          ref={canvasRef}
          className="rn-canvas"
          data-testid="slingshot-canvas"
          aria-hidden="true"
        >
          弹弓游戏画面
        </canvas>

        <div
          className={`rn-overlay rn-result${
            ui.phase === "result" ? " rn-show" : ""
          }`}
          data-testid="slingshot-result"
          role="status"
          aria-live="polite"
        >
          <div className="rn-card">
            <span className="rn-card-emoji" aria-hidden="true">
              {result?.won ? "🎯" : "💥"}
            </span>
            <b className="rn-card-title">
              {result?.won
                ? hasNext
                  ? "过关！"
                  : "全部通关！"
                : "弹珠用完了"}
            </b>
            <p className="rn-card-copy">
              第 {ui.level + 1} 关 · {currentLevel.name}
              <br />
              本关得分 {result?.score ?? ui.score} / 目标{" "}
              {result?.target ?? ui.target}
            </p>
            <div className="rn-card-facts">
              <span>
                <small>本关最佳</small>
                <b>{ui.bestByLevel[ui.level] ?? 0}</b>
              </span>
              <span>
                <small>历史最高</small>
                <b>{ui.bestTotal}</b>
              </span>
            </div>
            <div className="rn-card-actions">
              <button
                type="button"
                className="rn-btn rn-primary"
                onClick={restart}
              >
                重玩本关
              </button>
              {canGoNext ? (
                <button
                  type="button"
                  className="rn-btn"
                  onClick={() => loadLevel(ui.level + 1)}
                >
                  下一关 →
                </button>
              ) : null}
            </div>
            <small className="rn-card-tip">
              {result?.won && !hasNext
                ? "八关全部通关，回第一关继续刷新纪录吧"
                : "每关弹珠有限，先观察结构再出手"}
            </small>
          </div>
        </div>
      </div>

      <div className="rn-levels" role="group" aria-label="关卡选择">
        {LEVELS.map((item, index) => {
          const locked = index >= ui.unlocked;
          const best = ui.bestByLevel[index] ?? 0;
          return (
            <button
              key={item.name}
              type="button"
              className={`rn-level${index === ui.level ? " rn-on" : ""}${
                locked ? " rn-locked" : ""
              }`}
              disabled={locked}
              onClick={() => loadLevel(index)}
              aria-label={`第 ${index + 1} 关 ${item.name}${
                locked ? "，未解锁" : ""
              }`}
              aria-pressed={index === ui.level}
            >
              <b>{index + 1}</b>
              <small>{locked ? "锁" : best > 0 ? best : "—"}</small>
            </button>
          );
        })}
      </div>

      <p className="rn-tip">
        <span aria-hidden="true">◎</span>
        <span>
          {currentLevel.hint}。按住画面往后拉皮筋，虚线是弹道预判；松手发射，
          撞倒靶子 +100、撞倒方块 +30，达到目标分过关。
        </span>
      </p>
    </div>
  );
}
