import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import "./doodle.css";

/* ============================================================
   跳跳兔 Doodle Jump
   - 420 宽的固定世界坐标，Canvas 按可用宽度等比缩放；
   - 相机只向上滚动，爬升高度就是分数；
   - 平台从下往上程序化生成，随高度提高难度。
   所有画面都用 Canvas 绘制，没有外部图片素材。
   ============================================================ */

const WORLD_WIDTH = 420;
const WORLD_EDGE = 12;
const PLATFORM_HEIGHT = 13;
const SPRING_SURFACE_HEIGHT = 11;
const BUNNY_HALF_W = 16;
const BUNNY_HALF_H = 17;

const GRAVITY = 2300;
const JUMP_VELOCITY = -1000;
const SPRING_VELOCITY = -1540;
const MAX_FALL_SPEED = 1500;
const MOVE_SPEED = 340;
const MOVE_ACCEL = 2800;
const CAMERA_ANCHOR = 0.6;
const START_BOTTOM_GAP = 118;
const SCORE_STEP = 5;
const MAX_PARTICLES = 180;

const BEST_KEY_PREFIX = "paopao.doodle.best.v1";

type Phase = "ready" | "running" | "over";
type PlatformKind = "normal" | "spring" | "moving" | "fragile";

type Bunny = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  squash: number;
};

type Platform = {
  id: number;
  kind: PlatformKind;
  x: number;
  y: number;
  w: number;
  baseX: number;
  range: number;
  speed: number;
  phase: number;
  color: string;
  pulse: number;
};

type ParticleKind = "dot" | "star" | "shard" | "ring";

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  ttl: number;
  size: number;
  color: string;
  kind: ParticleKind;
  rot: number;
  vrot: number;
  gravity: number;
};

type World = {
  phase: Phase;
  bunny: Bunny;
  platforms: Platform[];
  particles: Particle[];
  cameraY: number;
  startCameraY: number;
  topY: number;
  score: number;
  time: number;
  startedAt: number | null;
  nextId: number;
  platformCount: number;
  shake: number;
  sparkleTimer: number;
};

type Palette = {
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  sun: string;
  star: string;
  starAlpha: number;
  cloud: string;
  cloudShade: string;
  cloudAlpha: number;
  hill: string;
  hillDeep: string;
  ground: string;
  platformEdge: string;
};

type Ended = {
  score: number;
  best: number;
  newRecord: boolean;
  durationMs: number;
};

const FALLBACK_PALETTE: Palette = {
  skyTop: "#e3f6ff",
  skyMid: "#f3fbff",
  skyBottom: "#fff4df",
  sun: "#ffd36e",
  star: "#f5b82e",
  starAlpha: 0.42,
  cloud: "#ffffff",
  cloudShade: "rgba(147, 196, 220, 0.34)",
  cloudAlpha: 0.8,
  hill: "#ccebd9",
  hillDeep: "#a9dcc8",
  ground: "#93d3ae",
  platformEdge: "rgba(30, 52, 65, 0.24)",
};

const NORMAL_PLATFORM_COLORS = [
  "#7ed957",
  "#4aa8ff",
  "#ff8fb1",
  "#ffc94d",
  "#b388ff",
  "#4dd6c1",
  "#ff9f5a",
  "#6cd0ff",
];

const PLATFORM_COLORS: Record<PlatformKind, string | null> = {
  normal: null,
  spring: "#7ed957",
  moving: "#57a9ff",
  fragile: "#f0b166",
};

const STARS = Array.from({ length: 40 }, (_, index) => ({
  x: positiveMod(Math.sin(index * 12.9898 + 4.1) * 43758.5453, 1),
  y: positiveMod(Math.sin(index * 78.233 + 1.7) * 12543.213, 1),
  radius: 0.75 + (index % 5) * 0.32,
  phase: index * 1.63,
  speed: 0.7 + (index % 4) * 0.34,
  sparkle: index % 7 === 0,
}));

const CLOUDS = [
  { x: 0.16, y: 0.12, scale: 1.08, phase: 0.4, speed: 2.4 },
  { x: 0.78, y: 0.23, scale: 0.82, phase: 2.1, speed: 3.1 },
  { x: 0.38, y: 0.42, scale: 1.22, phase: 4.4, speed: 1.8 },
  { x: 0.9, y: 0.58, scale: 0.68, phase: 1.2, speed: 2.8 },
  { x: 0.08, y: 0.7, scale: 0.92, phase: 5.2, speed: 2.1 },
  { x: 0.62, y: 0.88, scale: 1.12, phase: 3.4, speed: 1.6 },
];

/* ---------- 小工具 ---------- */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function positiveMod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/** 让十六进制颜色朝黑 / 白偏移一点，用来画平台底边和高光。 */
function shadeHex(hex: string, amount: number): string {
  const raw = hex.replace("#", "");
  if (raw.length !== 6) return hex;
  const target = amount < 0 ? 0 : 255;
  const ratio = Math.min(1, Math.abs(amount));
  const parts: string[] = [];
  for (let offset = 0; offset < 6; offset += 2) {
    const value = Number.parseInt(raw.slice(offset, offset + 2), 16);
    const next = Math.round(value + (target - value) * ratio);
    parts.push(next.toString(16).padStart(2, "0"));
  }
  return `#${parts.join("")}`;
}

function roundedRectPath(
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

function traceStarPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
) {
  ctx.beginPath();
  for (let point = 0; point < 10; point += 1) {
    const radius = point % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (point * Math.PI) / 5;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (point === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/* ---------- 配色 ---------- */

function readPalette(): Palette {
  if (typeof window === "undefined") return FALLBACK_PALETTE;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  const readNumber = (name: string, fallback: number) => {
    const value = Number.parseFloat(style.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };
  return {
    skyTop: read("--doodle-sky-top", FALLBACK_PALETTE.skyTop),
    skyMid: read("--doodle-sky-mid", FALLBACK_PALETTE.skyMid),
    skyBottom: read("--doodle-sky-bottom", FALLBACK_PALETTE.skyBottom),
    sun: read("--doodle-sun", FALLBACK_PALETTE.sun),
    star: read("--doodle-star", FALLBACK_PALETTE.star),
    starAlpha: readNumber("--doodle-star-alpha", FALLBACK_PALETTE.starAlpha),
    cloud: read("--doodle-cloud", FALLBACK_PALETTE.cloud),
    cloudShade: read("--doodle-cloud-shade", FALLBACK_PALETTE.cloudShade),
    cloudAlpha: readNumber("--doodle-cloud-alpha", FALLBACK_PALETTE.cloudAlpha),
    hill: read("--doodle-hill", FALLBACK_PALETTE.hill),
    hillDeep: read("--doodle-hill-deep", FALLBACK_PALETTE.hillDeep),
    ground: read("--doodle-ground", FALLBACK_PALETTE.ground),
    platformEdge: read("--doodle-platform-edge", FALLBACK_PALETTE.platformEdge),
  };
}

/* ---------- 最高分存储 ---------- */

function bestStorageKey(
  gameId: string,
  variant: string,
  userId: string,
): string {
  return `${BEST_KEY_PREFIX}.${gameId}.${variant}.${userId}`;
}

function readStoredBest(
  gameId: string,
  variant: string,
  userId: string,
): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(
      bestStorageKey(gameId, variant, userId),
    );
    if (!raw) return 0;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

function writeStoredBest(
  gameId: string,
  variant: string,
  userId: string,
  value: number,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      bestStorageKey(gameId, variant, userId),
      String(Math.max(0, Math.floor(value))),
    );
  } catch {
    // 隐私模式写不进去也不影响当前这一局。
  }
}

/* ---------- 世界生成 ---------- */

function platformSurface(platform: Platform): number {
  return platform.kind === "spring"
    ? platform.y - SPRING_SURFACE_HEIGHT
    : platform.y;
}

function difficultyFor(world: World): number {
  const climbed = Math.max(0, world.startCameraY - world.cameraY);
  return clamp(climbed / 6000, 0, 1);
}

function nextGap(world: World): number {
  if (world.platformCount <= 4) return 72 + world.platformCount * 2;
  const difficulty = difficultyFor(world);
  return clamp(
    74 + difficulty * 30 + randomBetween(-6, 16),
    68,
    114,
  );
}

function openingKind(index: number): PlatformKind | null {
  if (index === 5) return "spring";
  if (index === 8) return "moving";
  if (index === 12) return "fragile";
  return null;
}

function choosePlatformKind(
  world: World,
  difficulty: number,
): PlatformKind {
  const forced = openingKind(world.platformCount);
  if (forced) return forced;

  // 起跳阶段先给玩家几块稳妥的普通平台。
  if (world.platformCount < 15) {
    return Math.random() < 0.1 ? "spring" : "normal";
  }

  const roll = Math.random();
  const springChance = 0.07 + difficulty * 0.04;
  const movingChance = 0.06 + difficulty * 0.17;
  const fragileChance = 0.05 + difficulty * 0.16;
  if (roll < springChance) return "spring";
  if (roll < springChance + movingChance) return "moving";
  if (roll < springChance + movingChance + fragileChance) return "fragile";
  return "normal";
}

function addNextPlatform(world: World): void {
  const difficulty = difficultyFor(world);
  let kind = choosePlatformKind(world, difficulty);
  const previous = world.platforms[world.platforms.length - 1];
  if (kind === "fragile" && previous?.kind === "fragile") kind = "normal";

  const baseWidth = 84 - difficulty * 18;
  let width = clamp(baseWidth + randomBetween(-4, 13), 54, 96);
  if (kind === "moving") width = Math.min(width, 80);
  if (kind === "fragile") width = Math.min(width, 66);
  if (kind === "spring") width = Math.min(width, 88);

  const previousCenter = previous?.baseX ?? WORLD_WIDTH / 2;
  // 相邻两块平台的横向距离控制在一次跳跃能追上的范围内，避免死角。
  const reach = 226;
  const baseXMin = Math.max(
    WORLD_EDGE + width / 2,
    previousCenter - reach,
  );
  const baseXMax = Math.min(
    WORLD_WIDTH - WORLD_EDGE - width / 2,
    previousCenter + reach,
  );
  const safeMin = Math.min(baseXMin, baseXMax);
  const safeMax = Math.max(baseXMin, baseXMax);
  let baseX = randomBetween(safeMin, safeMax);
  let range = 0;
  let speed = 0;
  let phase = 0;

  if (kind === "moving") {
    const maxRange = Math.max(
      0,
      (WORLD_WIDTH - WORLD_EDGE * 2 - width) / 2 - 2,
    );
    range = Math.min(maxRange, randomBetween(26, 46 + difficulty * 40));
    speed = randomBetween(0.8, 1.7);
    phase = randomBetween(0, Math.PI * 2);
    const movingMin = WORLD_EDGE + width / 2 + range;
    const movingMax = WORLD_WIDTH - WORLD_EDGE - width / 2 - range;
    if (range > 1 && movingMax > movingMin) {
      const low = Math.max(movingMin, previousCenter - reach);
      const high = Math.min(movingMax, previousCenter + reach);
      baseX =
        high >= low
          ? randomBetween(low, high)
          : clamp((movingMin + movingMax) / 2, movingMin, movingMax);
    } else {
      baseX = clamp(
        baseX,
        WORLD_EDGE + width / 2,
        WORLD_WIDTH - WORLD_EDGE - width / 2,
      );
    }
  }

  const fixedColor = PLATFORM_COLORS[kind];
  const color =
    fixedColor ??
    NORMAL_PLATFORM_COLORS[
      Math.floor(Math.random() * NORMAL_PLATFORM_COLORS.length)
    ];

  const platform: Platform = {
    id: world.nextId,
    kind,
    x: range > 0 ? baseX + Math.sin(phase) * range : baseX,
    y: world.topY - nextGap(world),
    w: width,
    baseX,
    range,
    speed,
    phase,
    color,
    pulse: 0,
  };

  world.nextId += 1;
  world.platformCount += 1;
  world.topY = platform.y;
  world.platforms.push(platform);
}

function createWorld(viewHeight: number): World {
  // 这里不再强行放大到 700：横屏或很矮的窗口里，真实 viewH 可能更小，
  // 用真实值计算相机起点，起始平台和兔子才不会跑到画面外。
  const viewH =
    Number.isFinite(viewHeight) && viewHeight > 1 ? viewHeight : 700;
  const startCameraY = -viewH + START_BOTTOM_GAP;
  const world: World = {
    phase: "ready",
    bunny: {
      x: WORLD_WIDTH / 2,
      y: -BUNNY_HALF_H,
      vx: 0,
      vy: 0,
      facing: 1,
      squash: 1,
    },
    platforms: [
      {
        id: 0,
        kind: "normal",
        x: WORLD_WIDTH / 2,
        y: 0,
        w: 148,
        baseX: WORLD_WIDTH / 2,
        range: 0,
        speed: 0,
        phase: 0,
        color: "#7ed957",
        pulse: 0,
      },
    ],
    particles: [],
    cameraY: startCameraY,
    startCameraY,
    topY: 0,
    score: 0,
    time: 0,
    startedAt: null,
    nextId: 1,
    platformCount: 1,
    shake: 0,
    sparkleTimer: 0,
  };

  const topLimit = startCameraY - viewH * 1.5;
  while (world.topY > topLimit && world.platforms.length < 60) {
    addNextPlatform(world);
  }
  return world;
}

function extendWorld(world: World, viewHeight: number): void {
  const keepUntil = world.cameraY + viewHeight + 200;
  if (world.platforms.some((platform) => platform.y > keepUntil)) {
    world.platforms = world.platforms.filter(
      (platform) => platform.y <= keepUntil,
    );
  }

  const topLimit = world.cameraY - viewHeight * 0.8;
  let guard = 0;
  while (world.topY > topLimit && guard < 10) {
    addNextPlatform(world);
    guard += 1;
  }
}

/* ---------- 粒子 ---------- */

function pushParticle(world: World, particle: Particle): void {
  if (world.particles.length >= MAX_PARTICLES) {
    world.particles.splice(0, world.particles.length - MAX_PARTICLES + 1);
  }
  world.particles.push(particle);
}

function spawnDust(
  world: World,
  platform: Platform,
  surface: number,
  count: number,
): void {
  for (let index = 0; index < count; index += 1) {
    const direction = index % 2 === 0 ? -1 : 1;
    const life = randomBetween(0.32, 0.56);
    pushParticle(world, {
      x: platform.x + randomBetween(-platform.w * 0.42, platform.w * 0.42),
      y: surface - 2,
      vx: direction * randomBetween(18, 70),
      vy: randomBetween(-115, -28),
      life,
      ttl: life,
      size: randomBetween(1.6, 3.4),
      color: index % 3 === 0 ? "#ffffff" : shadeHex(platform.color, 0.28),
      kind: "dot",
      rot: 0,
      vrot: 0,
      gravity: 520,
    });
  }
  pushParticle(world, {
    x: platform.x,
    y: surface - 3,
    vx: 0,
    vy: 0,
    life: 0.34,
    ttl: 0.34,
    size: platform.w * 0.25,
    color: "#ffffff",
    kind: "ring",
    rot: 0,
    vrot: 0,
    gravity: 0,
  });
}

function spawnSpringSparkles(
  world: World,
  platform: Platform,
  surface: number,
): void {
  for (let index = 0; index < 9; index += 1) {
    const angle = -Math.PI / 2 + randomBetween(-0.9, 0.9);
    const speed = randomBetween(70, 170);
    const life = randomBetween(0.4, 0.72);
    pushParticle(world, {
      x: platform.x + randomBetween(-7, 7),
      y: surface - 2,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life,
      ttl: life,
      size: randomBetween(2, 4.2),
      color: index % 2 === 0 ? "#ffe58a" : "#ffffff",
      kind: "star",
      rot: randomBetween(0, Math.PI),
      vrot: randomBetween(-4, 4),
      gravity: -40,
    });
  }
}

function spawnFragileShards(world: World, platform: Platform): void {
  for (let index = 0; index < 8; index += 1) {
    const life = randomBetween(0.4, 0.72);
    pushParticle(world, {
      x: platform.x + randomBetween(-platform.w / 2, platform.w / 2),
      y: platform.y + randomBetween(0, PLATFORM_HEIGHT),
      vx: randomBetween(-90, 90),
      vy: randomBetween(-120, 50),
      life,
      ttl: life,
      size: randomBetween(2.5, 5.5),
      color: shadeHex(platform.color, -0.12),
      kind: "shard",
      rot: randomBetween(0, Math.PI),
      vrot: randomBetween(-8, 8),
      gravity: 900,
    });
  }
}

function updateParticles(world: World, dt: number): void {
  if (!world.particles.length) return;
  for (const particle of world.particles) {
    particle.life -= dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vy += particle.gravity * dt;
    particle.rot += particle.vrot * dt;
  }
  world.particles = world.particles.filter((particle) => particle.life > 0);
}

function updatePlatformMotion(world: World, dt: number): void {
  for (const platform of world.platforms) {
    if (platform.range > 0) {
      platform.x =
        platform.baseX +
        Math.sin(world.time * platform.speed + platform.phase) * platform.range;
    }
    if (platform.pulse > 0) {
      platform.pulse = Math.max(0, platform.pulse - dt * 3.4);
    }
  }
}

function landOnPlatform(world: World, platform: Platform): void {
  const bunny = world.bunny;
  const surface = platformSurface(platform);
  bunny.y = surface - BUNNY_HALF_H;
  bunny.vy =
    platform.kind === "spring" ? SPRING_VELOCITY : JUMP_VELOCITY;
  bunny.squash = 0.62;
  platform.pulse = 1;
  world.shake = platform.kind === "spring" ? 5.5 : 2.2;
  world.sparkleTimer = 0.06;

  spawnDust(
    world,
    platform,
    surface,
    platform.kind === "spring" ? 5 : 7,
  );
  if (platform.kind === "spring") {
    spawnSpringSparkles(world, platform, surface);
  }
  if (platform.kind === "fragile") {
    spawnFragileShards(world, platform);
    world.platforms = world.platforms.filter(
      (item) => item.id !== platform.id,
    );
  }
}

/* ---------- 背景绘制 ---------- */

function drawCloud(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  palette: Palette,
): void {
  ctx.fillStyle = palette.cloud;
  ctx.beginPath();
  ctx.arc(x - size * 0.56, y, size * 0.34, 0, Math.PI * 2);
  ctx.arc(x - size * 0.12, y - size * 0.2, size * 0.46, 0, Math.PI * 2);
  ctx.arc(x + size * 0.36, y - size * 0.04, size * 0.38, 0, Math.PI * 2);
  ctx.arc(x + size * 0.68, y + size * 0.08, size * 0.26, 0, Math.PI * 2);
  ctx.rect(x - size * 0.9, y, size * 1.75, size * 0.34);
  ctx.fill();

  ctx.fillStyle = palette.cloudShade;
  ctx.beginPath();
  ctx.ellipse(
    x,
    y + size * 0.24,
    size * 0.82,
    size * 0.13,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  world: World,
  palette: Palette,
): void {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, palette.skyTop);
  sky.addColorStop(0.56, palette.skyMid);
  sky.addColorStop(1, palette.skyBottom);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  const altitude = clamp(world.score / 1800, 0, 1);
  const shortSide = Math.min(width, height);
  const time = world.time;

  // 远处一轮暖阳 / 冷月，随高度慢慢退场。
  const sunX = width * 0.8;
  const sunY = height * 0.14 - altitude * height * 0.04;
  ctx.save();
  ctx.globalAlpha = 0.62 * (1 - altitude * 0.35);
  ctx.fillStyle = palette.sun;
  ctx.shadowColor = palette.sun;
  ctx.shadowBlur = shortSide * 0.14;
  ctx.beginPath();
  ctx.arc(sunX, sunY, shortSide * 0.055, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 飞得越高，天空染上一点深蓝，星星也更亮。
  if (altitude > 0.01) {
    ctx.fillStyle = `rgba(31, 43, 101, ${0.32 * altitude})`;
    ctx.fillRect(0, 0, width, height);
  }

  for (const star of STARS) {
    const x = star.x * width;
    const y = positiveMod(
      star.y * height - world.cameraY * 0.035,
      height,
    );
    const twinkle =
      0.5 + 0.5 * Math.sin(time * star.speed + star.phase);
    const alpha =
      palette.starAlpha *
      (0.32 + twinkle * 0.68) *
      (0.34 + altitude * 0.66);
    if (alpha < 0.025) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = palette.star;
    if (star.sparkle) {
      traceStarPath(ctx, x, y, star.radius * 2.5, star.radius * 0.7);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, star.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.save();
  const cloudAlpha = palette.cloudAlpha * (1 - altitude * 0.66);
  if (cloudAlpha > 0.01) {
    ctx.globalAlpha = cloudAlpha;
    for (let index = 0; index < CLOUDS.length; index += 1) {
      const cloud = CLOUDS[index];
      const drift = Math.sin(time * 0.09 + cloud.phase) * width * 0.018;
      const x = cloud.x * width + drift;
      const y =
        positiveMod(
          cloud.y * height -
            world.cameraY * 0.11 +
            time * cloud.speed,
          height + 260,
        ) - 130;
      drawCloud(
        ctx,
        x,
        y,
        shortSide * 0.105 * cloud.scale,
        palette,
      );
    }
  }
  ctx.restore();
}

function drawScenery(
  ctx: CanvasRenderingContext2D,
  world: World,
  viewHeight: number,
  palette: Palette,
): void {
  const screenBottom = world.cameraY + viewHeight;
  if (screenBottom < 20) return;

  // 起始地面附近的小山和草地，随着相机上升自然离开画面。
  ctx.fillStyle = palette.hillDeep;
  ctx.beginPath();
  ctx.moveTo(0, 44);
  ctx.bezierCurveTo(70, 6, 138, 56, 214, 26);
  ctx.bezierCurveTo(284, -2, 350, 48, WORLD_WIDTH, 18);
  ctx.lineTo(WORLD_WIDTH, 340);
  ctx.lineTo(0, 340);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = palette.hill;
  ctx.beginPath();
  ctx.moveTo(0, 74);
  ctx.bezierCurveTo(58, 40, 120, 80, 188, 60);
  ctx.bezierCurveTo(262, 36, 338, 78, WORLD_WIDTH, 54);
  ctx.lineTo(WORLD_WIDTH, 340);
  ctx.lineTo(0, 340);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = palette.ground;
  ctx.fillRect(0, 96, WORLD_WIDTH, 260);

  ctx.strokeStyle = palette.hillDeep;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let x = 18; x < WORLD_WIDTH; x += 37) {
    ctx.moveTo(x, 97);
    ctx.quadraticCurveTo(x + 2, 90, x + 7, 86);
    ctx.moveTo(x + 4, 97);
    ctx.quadraticCurveTo(x + 8, 92, x + 13, 91);
  }
  ctx.stroke();

  // 草地上的几朵小花，让起始画面更有一点生气。
  for (let index = 0; index < 5; index += 1) {
    const flowerX = 34 + index * 87;
    ctx.fillStyle = index % 2 === 0 ? "#fff3bf" : "#ffd1dc";
    ctx.beginPath();
    ctx.arc(flowerX, 94, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f7a93b";
    ctx.beginPath();
    ctx.arc(flowerX, 94, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ---------- 平台绘制 ---------- */

function drawSpring(
  ctx: CanvasRenderingContext2D,
  platform: Platform,
): void {
  const baseY = platform.y - 1;
  const x = platform.x;

  ctx.save();
  ctx.strokeStyle = "#c8d2df";
  ctx.lineWidth = 2.1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x - 7, baseY);
  ctx.lineTo(x + 6, baseY - 3.5);
  ctx.lineTo(x - 6, baseY - 7);
  ctx.lineTo(x + 6, baseY - 10);
  ctx.stroke();

  ctx.fillStyle = "#ff7369";
  roundedRectPath(
    ctx,
    x - 9,
    platform.y - SPRING_SURFACE_HEIGHT,
    18,
    4.5,
    2.2,
  );
  ctx.fill();
  ctx.strokeStyle = "rgba(120, 45, 42, 0.32)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawPlatform(
  ctx: CanvasRenderingContext2D,
  platform: Platform,
  palette: Palette,
): void {
  const x = platform.x - platform.w / 2;
  const y = platform.y;
  const pulse = platform.pulse;

  ctx.save();
  if (pulse > 0) {
    ctx.translate(platform.x, y + PLATFORM_HEIGHT);
    ctx.scale(1 + pulse * 0.045, 1 - pulse * 0.17);
    ctx.translate(-platform.x, -(y + PLATFORM_HEIGHT));
  }

  // 平台下面的软阴影，让它浮在天空里。
  ctx.fillStyle = "rgba(20, 42, 55, 0.13)";
  roundedRectPath(ctx, x + 4, y + 5, platform.w, PLATFORM_HEIGHT, 7);
  ctx.fill();

  const body = ctx.createLinearGradient(0, y, 0, y + PLATFORM_HEIGHT);
  body.addColorStop(0, shadeHex(platform.color, 0.22));
  body.addColorStop(0.55, platform.color);
  body.addColorStop(1, shadeHex(platform.color, -0.18));
  ctx.fillStyle = body;
  roundedRectPath(ctx, x, y, platform.w, PLATFORM_HEIGHT, 7);
  ctx.fill();

  // 顶部高光 + 细描边。
  ctx.fillStyle = "rgba(255, 255, 255, 0.48)";
  roundedRectPath(ctx, x + 4, y + 2.1, platform.w - 8, 2.4, 1.2);
  ctx.fill();
  ctx.strokeStyle = palette.platformEdge;
  ctx.lineWidth = 1.3;
  roundedRectPath(ctx, x + 0.65, y + 0.65, platform.w - 1.3, PLATFORM_HEIGHT - 1.3, 6.8);
  ctx.stroke();

  if (platform.kind === "moving") {
    ctx.fillStyle = "rgba(255, 255, 255, 0.76)";
    const centerY = y + PLATFORM_HEIGHT / 2 + 0.5;
    ctx.beginPath();
    ctx.moveTo(x + 9, centerY);
    ctx.lineTo(x + 14, centerY - 3);
    ctx.lineTo(x + 14, centerY + 3);
    ctx.closePath();
    ctx.moveTo(x + platform.w - 9, centerY);
    ctx.lineTo(x + platform.w - 14, centerY - 3);
    ctx.lineTo(x + platform.w - 14, centerY + 3);
    ctx.closePath();
    ctx.fill();
  }

  if (platform.kind === "fragile") {
    ctx.strokeStyle = "rgba(103, 66, 24, 0.4)";
    ctx.lineWidth = 1.1;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(platform.x - 9, y + 2);
    ctx.lineTo(platform.x - 4, y + 5.5);
    ctx.lineTo(platform.x - 7, y + 9.5);
    ctx.moveTo(platform.x + 3, y + 1.5);
    ctx.lineTo(platform.x + 7, y + 5);
    ctx.lineTo(platform.x + 4, y + 8);
    ctx.lineTo(platform.x + 8, y + 11.5);
    ctx.stroke();
  }

  ctx.restore();

  if (platform.kind === "spring") drawSpring(ctx, platform);
}

/* ---------- 兔子绘制 ---------- */

function drawEar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotation: number,
  length: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.fillStyle = "#fffaf0";
  ctx.strokeStyle = "rgba(91, 68, 77, 0.24)";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(0, -length / 2, 5.4, length / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#ffc3d3";
  ctx.beginPath();
  ctx.ellipse(0, -length / 2, 2.7, length * 0.31, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBunny(
  ctx: CanvasRenderingContext2D,
  world: World,
  time: number,
): void {
  const bunny = world.bunny;
  const idle = world.phase !== "running";
  const bob = idle ? Math.sin(time * 2.7) * 1.8 : 0;
  const squash = bunny.squash;
  const scaleX = 1 + (1 - squash) * 0.3;
  const scaleY = squash;
  const earSwing =
    Math.sin(time * 2.5) * 0.055 +
    clamp(bunny.vx / 2200, -0.12, 0.12);

  ctx.save();
  ctx.translate(bunny.x, bunny.y + bob);
  if (bunny.facing < 0) ctx.scale(-1, 1);
  ctx.scale(scaleX, scaleY);

  // 耳朵在身体后面，耳根被脑袋盖住。
  drawEar(ctx, -7.4, -9.5, -0.17 + earSwing, 27);
  drawEar(ctx, 7.6, -10, 0.2 - earSwing * 0.8, 29);

  // 尾巴、脚和小手。
  ctx.fillStyle = "#fffaf0";
  ctx.strokeStyle = "rgba(91, 68, 77, 0.2)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(16, 7, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#f4e6d6";
  ctx.beginPath();
  ctx.ellipse(-8.2, 15, 5.6, 3.8, -0.18, 0, Math.PI * 2);
  ctx.ellipse(8.2, 15, 5.6, 3.8, 0.18, 0, Math.PI * 2);
  ctx.fill();

  // 身体。
  const body = ctx.createLinearGradient(0, -17, 0, 18);
  body.addColorStop(0, "#fffdf6");
  body.addColorStop(0.72, "#fffaf0");
  body.addColorStop(1, "#f3e4d4");
  ctx.fillStyle = body;
  ctx.strokeStyle = "rgba(91, 68, 77, 0.25)";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-16.5, 3);
  ctx.bezierCurveTo(-18, -9, -10.5, -16.5, 0, -16.5);
  ctx.bezierCurveTo(10.5, -16.5, 18, -9, 16.5, 3);
  ctx.bezierCurveTo(17, 13, 9.5, 17.4, 0, 17.4);
  ctx.bezierCurveTo(-9.5, 17.4, -17, 13, -16.5, 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 围巾，给奶白色身体加一点清新的颜色。
  ctx.fillStyle = "#3fb6a8";
  roundedRectPath(ctx, -13, 8.6, 26, 5.3, 2.6);
  ctx.fill();
  ctx.fillStyle = "#2c9b90";
  ctx.beginPath();
  ctx.moveTo(8, 11);
  ctx.lineTo(19, 16.5);
  ctx.lineTo(10, 18.5);
  ctx.closePath();
  ctx.fill();

  // 脸颊、眼睛、鼻子和嘴。
  ctx.fillStyle = "rgba(255, 141, 163, 0.28)";
  ctx.beginPath();
  ctx.ellipse(-12, 1.6, 4.1, 2.6, 0, 0, Math.PI * 2);
  ctx.ellipse(12, 1.6, 4.1, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  for (const eyeX of [-6.6, 6.6]) {
    ctx.fillStyle = "#2d2833";
    ctx.beginPath();
    ctx.ellipse(eyeX, -5.2, 2.5, 3.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.beginPath();
    ctx.arc(eyeX + 0.8, -6.5, 0.95, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = "#ff7f9f";
  ctx.beginPath();
  ctx.moveTo(0, 0.6);
  ctx.quadraticCurveTo(-2.8, 2.8, 0, 3.7);
  ctx.quadraticCurveTo(2.8, 2.8, 0, 0.6);
  ctx.fill();

  ctx.strokeStyle = "rgba(101, 75, 82, 0.62)";
  ctx.lineWidth = 1;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, 3.7);
  ctx.lineTo(0, 5.2);
  ctx.moveTo(0, 5.2);
  ctx.quadraticCurveTo(-2.2, 7, -3.6, 5.5);
  ctx.moveTo(0, 5.2);
  ctx.quadraticCurveTo(2.2, 7, 3.6, 5.5);
  ctx.stroke();

  ctx.strokeStyle = "rgba(101, 75, 82, 0.22)";
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(-14.5, 0.4);
  ctx.lineTo(-20.4, -1);
  ctx.moveTo(-14.5, 3);
  ctx.lineTo(-20.8, 4.5);
  ctx.moveTo(14.5, 0.4);
  ctx.lineTo(20.4, -1);
  ctx.moveTo(14.5, 3);
  ctx.lineTo(20.8, 4.5);
  ctx.stroke();

  ctx.restore();
}

/* ---------- 粒子绘制 ---------- */

function drawParticles(
  ctx: CanvasRenderingContext2D,
  world: World,
): void {
  for (const particle of world.particles) {
    const ratio = clamp(particle.life / particle.ttl, 0, 1);
    ctx.save();
    ctx.globalAlpha = ratio;
    ctx.fillStyle = particle.color;
    ctx.strokeStyle = particle.color;

    if (particle.kind === "ring") {
      ctx.globalAlpha = ratio * 0.46;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(
        particle.x,
        particle.y,
        particle.size + (1 - ratio) * 30,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    } else if (particle.kind === "star") {
      traceStarPath(
        ctx,
        particle.x,
        particle.y,
        particle.size * 1.7,
        particle.size * 0.55,
      );
      ctx.fill();
    } else if (particle.kind === "shard") {
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      ctx.fillRect(
        -particle.size / 2,
        -particle.size / 3,
        particle.size,
        particle.size * 0.66,
      );
    } else {
      ctx.beginPath();
      ctx.arc(
        particle.x,
        particle.y,
        particle.size * (0.6 + ratio * 0.4),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }
}

/* ---------- 组件 ---------- */

export function DoodleGame({
  game,
  variant,
  me,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = game.variants.some((item) => item.id === variant)
    ? variant
    : game.defaultVariant;
  const variantLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ?? "经典";
  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ??
    0;

  const [phase, setPhase] = useState<Phase>("ready");
  const [scoreView, setScoreView] = useState(0);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [localBest, setLocalBest] = useState(() =>
    readStoredBest(game.id, activeVariant, me.id),
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const worldRef = useRef<World | null>(null);
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);
  const sizeRef = useRef({
    width: 0,
    height: 0,
    dpr: 1,
    scale: 1,
    viewH: 700,
  });
  const pointerRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    dragging: boolean;
  } | null>(null);
  const dragTargetRef = useRef<number | null>(null);
  const pressedKeysRef = useRef<Record<string, boolean>>({});
  const padRef = useRef({ left: false, right: false });
  const zoneRef = useRef({ left: false, right: false });
  const lastHudScoreRef = useRef(0);
  const lastHudSyncRef = useRef(0);
  const localBestRef = useRef(localBest);
  const statBestRef = useRef(statBest);
  const bestRef = useRef(Math.max(statBest, localBest));
  const propsRef = useRef({
    gameId: game.id,
    variant: activeVariant,
    userId: me.id,
    onResult,
    onNotice,
  });

  localBestRef.current = localBest;
  statBestRef.current = statBest;
  bestRef.current = Math.max(statBest, localBest);
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    userId: me.id,
    onResult,
    onNotice,
  };

  const best = Math.max(statBest, localBest);

  const clearAllInput = useCallback(() => {
    pressedKeysRef.current = {};
    padRef.current.left = false;
    padRef.current.right = false;
    zoneRef.current.left = false;
    zoneRef.current.right = false;
    pointerRef.current = null;
    dragTargetRef.current = null;
  }, []);

  const resetToReady = useCallback(() => {
    const world = createWorld(sizeRef.current.viewH);
    worldRef.current = world;
    clearAllInput();
    lastHudScoreRef.current = 0;
    lastHudSyncRef.current = 0;
    setScoreView(0);
    setEnded(null);
    setPhase("ready");
  }, [clearAllInput]);

  const startRun = useCallback(() => {
    const world = createWorld(sizeRef.current.viewH);
    world.phase = "running";
    world.startedAt = Date.now();
    world.bunny.vy = JUMP_VELOCITY;
    worldRef.current = world;
    clearAllInput();
    lastHudScoreRef.current = 0;
    lastHudSyncRef.current = 0;
    setScoreView(0);
    setEnded(null);
    setPhase("running");
  }, [clearAllInput]);

  const finishRun = useCallback(() => {
    const world = worldRef.current;
    if (!world || world.phase !== "running") return;
    world.phase = "over";
    clearAllInput();

    const finalScore = Math.max(0, Math.floor(world.score));
    const durationMs =
      world.startedAt === null
        ? 0
        : Math.max(0, Date.now() - world.startedAt);
    const previousBest = Math.max(
      bestRef.current,
      localBestRef.current,
      statBestRef.current,
    );
    const nextBest = Math.max(previousBest, finalScore);
    const newRecord = finalScore > previousBest;

    if (nextBest > localBestRef.current) {
      localBestRef.current = nextBest;
      setLocalBest(nextBest);
      writeStoredBest(
        propsRef.current.gameId,
        propsRef.current.variant,
        propsRef.current.userId,
        nextBest,
      );
    }

    setScoreView(finalScore);
    setEnded({
      score: finalScore,
      best: nextBest,
      newRecord,
      durationMs,
    });
    setPhase("over");

    const current = propsRef.current;
    current.onResult({
      gameId: current.gameId,
      variant: current.variant,
      mode: "solo",
      result: "complete",
      score: finalScore,
      durationMs,
      detail: `高度 ${finalScore} · 用时 ${formatClock(durationMs)}`,
    });
    current.onNotice(
      newRecord
        ? `新纪录！高度 ${finalScore}，已记入战绩`
        : `本局高度 ${finalScore} · 最高 ${nextBest}，已记入战绩`,
    );
  }, [clearAllInput]);

  const advance = useCallback(
    (dt: number) => {
      const world = worldRef.current;
      if (!world) return;
      const viewH = sizeRef.current.viewH;

      world.time += dt;
      updatePlatformMotion(world, dt);
      updateParticles(world, dt);
      if (world.shake > 0) {
        world.shake = Math.max(0, world.shake - dt * 20);
      }

      if (world.phase !== "running") return;

      const bunny = world.bunny;
      const pressed = pressedKeysRef.current;
      const pad = padRef.current;
      const zone = zoneRef.current;
      const left = Boolean(
        pressed.ArrowLeft ||
          pressed.KeyA ||
          pressed.arrowleft ||
          pressed.a ||
          pad.left ||
          zone.left,
      );
      const right = Boolean(
        pressed.ArrowRight ||
          pressed.KeyD ||
          pressed.arrowright ||
          pressed.d ||
          pad.right ||
          zone.right,
      );
      const direction = (right ? 1 : 0) - (left ? 1 : 0);
      const dragTarget = dragTargetRef.current;

      if (dragTarget !== null) {
        const desired = clamp(
          (dragTarget - bunny.x) * 9,
          -MOVE_SPEED,
          MOVE_SPEED,
        );
        bunny.vx +=
          (desired - bunny.vx) * Math.min(1, dt * 14);
        if (dragTarget > bunny.x + 1.5) bunny.facing = 1;
        else if (dragTarget < bunny.x - 1.5) bunny.facing = -1;
      } else if (direction !== 0) {
        bunny.vx = clamp(
          bunny.vx + direction * MOVE_ACCEL * dt,
          -MOVE_SPEED,
          MOVE_SPEED,
        );
        bunny.facing = direction > 0 ? 1 : -1;
      } else {
        bunny.vx *= Math.pow(0.015, dt);
        if (Math.abs(bunny.vx) < 1) bunny.vx = 0;
      }

      bunny.x += bunny.vx * dt;
      const edgePadding = BUNNY_HALF_W + 8;
      if (bunny.x < edgePadding) {
        bunny.x = edgePadding;
        bunny.vx = Math.max(0, bunny.vx);
      } else if (bunny.x > WORLD_WIDTH - edgePadding) {
        bunny.x = WORLD_WIDTH - edgePadding;
        bunny.vx = Math.min(0, bunny.vx);
      }

      if (bunny.squash < 1) {
        bunny.squash = Math.min(1, bunny.squash + dt * 3.2);
      }

      bunny.vy = Math.min(bunny.vy + GRAVITY * dt, MAX_FALL_SPEED);
      const previousBottom = bunny.y + BUNNY_HALF_H;
      bunny.y += bunny.vy * dt;
      const bottom = bunny.y + BUNNY_HALF_H;

      if (bunny.vy > 0) {
        let landing: Platform | null = null;
        for (const platform of world.platforms) {
          if (
            platform.y < world.cameraY - 140 ||
            platform.y > world.cameraY + viewH + 220
          ) {
            continue;
          }
          const surface = platformSurface(platform);
          if (previousBottom > surface + 6 || bottom < surface) continue;
          if (
            bunny.x + BUNNY_HALF_W - 4 <
              platform.x - platform.w / 2 ||
            bunny.x - BUNNY_HALF_W + 4 >
              platform.x + platform.w / 2
          ) {
            continue;
          }
          if (!landing || surface < platformSurface(landing)) {
            landing = platform;
          }
        }
        if (landing) landOnPlatform(world, landing);
      }

      // 相机只往上走；兔子被顶到画面上方 60% 时开始跟随，给上方留出更多视野。
      const followTarget = bunny.y - viewH * CAMERA_ANCHOR;
      if (followTarget < world.cameraY) {
        world.cameraY +=
          (followTarget - world.cameraY) * Math.min(1, dt * 18);
      }

      const climb = Math.max(0, world.startCameraY - world.cameraY);
      const nextScore = Math.floor(climb / SCORE_STEP);
      if (nextScore > world.score) {
        world.score = nextScore;
      }

      extendWorld(world, viewH);

      // 分数 DOM 每 90ms 同步一次，避免每一帧都触发整棵组件重渲染。
      const now = performance.now();
      if (
        nextScore !== lastHudScoreRef.current &&
        now - lastHudSyncRef.current > 90
      ) {
        lastHudScoreRef.current = nextScore;
        lastHudSyncRef.current = now;
        setScoreView(nextScore);
      }

      // 偶尔留下一串小星屑，让高速上升更有动感。
      world.sparkleTimer -= dt;
      if (world.sparkleTimer <= 0 && bunny.vy < -220) {
        world.sparkleTimer = 0.17;
        const life = randomBetween(0.3, 0.48);
        pushParticle(world, {
          x: bunny.x + randomBetween(-8, 8),
          y: bunny.y + BUNNY_HALF_H + randomBetween(0, 5),
          vx: randomBetween(-8, 8),
          vy: randomBetween(18, 42),
          life,
          ttl: life,
          size: randomBetween(1.2, 2.4),
          color: "rgba(255, 247, 205, 0.92)",
          kind: "star",
          rot: randomBetween(0, Math.PI),
          vrot: randomBetween(-2, 2),
          gravity: -12,
        });
      }

      if (
        bunny.y - BUNNY_HALF_H >
        world.cameraY + viewH + 34
      ) {
        finishRun();
      }
    },
    [finishRun],
  );

  const drawScene = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const world = worldRef.current;
    const size = sizeRef.current;
    if (!canvas || !ctx || !world || size.width <= 1 || size.height <= 1) {
      return;
    }

    const palette = paletteRef.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    drawBackground(ctx, size.width, size.height, world, palette);

    const shakeX =
      world.shake > 0 ? (Math.random() - 0.5) * world.shake : 0;
    const shakeY =
      world.shake > 0 ? (Math.random() - 0.5) * world.shake : 0;

    ctx.setTransform(
      size.scale * size.dpr,
      0,
      0,
      size.scale * size.dpr,
      shakeX * size.dpr,
      shakeY * size.dpr,
    );
    ctx.translate(0, -world.cameraY);

    drawScenery(ctx, world, size.viewH, palette);

    const topLimit = world.cameraY - 80;
    const bottomLimit = world.cameraY + size.viewH + 80;
    for (const platform of world.platforms) {
      if (platform.y < topLimit || platform.y > bottomLimit) continue;
      drawPlatform(ctx, platform, palette);
    }

    drawParticles(ctx, world);
    drawBunny(ctx, world, world.time);
  }, []);

  // 画布按 CSS 尺寸 × DPR（1–3）放大；390 / 375 / 768 / 1440 宽都能自适应。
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
      const scale = rect.width / WORLD_WIDTH;
      sizeRef.current = {
        width: rect.width,
        height: rect.height,
        dpr,
        scale,
        viewH: rect.height / Math.max(scale, 0.0001),
      };
      drawScene();
    };

    resize();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(resize)
        : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("orientationchange", resize);
    };
  }, [drawScene]);

  // 主题切换时重新读取画布配色。
  useEffect(() => {
    const update = () => {
      paletteRef.current = readPalette();
      drawScene();
    };
    update();
    const observer =
      typeof MutationObserver === "function"
        ? new MutationObserver(update)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance", "data-skin", "class"],
    });
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    media?.addEventListener("change", update);
    return () => {
      observer?.disconnect();
      media?.removeEventListener("change", update);
    };
  }, [drawScene]);

  // 切换难度 / 游戏 / 账号时回到开始画面，并重新读取该玩家的本地最高分。
  useEffect(() => {
    setLocalBest(readStoredBest(game.id, activeVariant, me.id));
    resetToReady();
  }, [game.id, activeVariant, me.id, resetToReady]);

  // 键盘：← → / A D 移动，空格开始或重开。
  useEffect(() => {
    const isTyping = (target: EventTarget | null) => {
      const element = target as HTMLElement | null;
      return Boolean(
        element &&
          (element.tagName === "INPUT" ||
            element.tagName === "TEXTAREA" ||
            element.isContentEditable),
      );
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;

      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        if (event.repeat) return;
        if (worldRef.current?.phase !== "running") startRun();
        return;
      }

      const key = event.key.toLowerCase();
      const isLeft =
        event.code === "ArrowLeft" ||
        event.code === "KeyA" ||
        key === "arrowleft" ||
        key === "a";
      const isRight =
        event.code === "ArrowRight" ||
        event.code === "KeyD" ||
        key === "arrowright" ||
        key === "d";
      if (!isLeft && !isRight) return;

      event.preventDefault();
      if (event.repeat) return;

      if (
        !worldRef.current ||
        worldRef.current.phase === "ready"
      ) {
        startRun();
      }
      if (worldRef.current?.phase === "running") {
        pressedKeysRef.current[event.code || key] = true;
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const isDirectionKey =
        event.code === "ArrowLeft" ||
        event.code === "ArrowRight" ||
        event.code === "KeyA" ||
        event.code === "KeyD" ||
        key === "arrowleft" ||
        key === "arrowright" ||
        key === "a" ||
        key === "d";
      if (isDirectionKey) {
        delete pressedKeysRef.current[event.code || key];
      }
    };

    const releaseInputs = () => {
      clearAllInput();
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseInputs);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseInputs);
    };
  }, [clearAllInput, startRun]);

  // 鼠标 / 手指拖出按钮后收不到 pointerup 时，兜底松开所有按压输入。
  useEffect(() => {
    const releaseInputs = () => {
      padRef.current.left = false;
      padRef.current.right = false;
      zoneRef.current.left = false;
      zoneRef.current.right = false;
      pointerRef.current = null;
      dragTargetRef.current = null;
    };
    window.addEventListener("pointerup", releaseInputs);
    window.addEventListener("pointercancel", releaseInputs);
    return () => {
      window.removeEventListener("pointerup", releaseInputs);
      window.removeEventListener("pointercancel", releaseInputs);
    };
  }, []);

  // 主循环：始终绘制背景、云朵和画布上的装饰，只在 running 时推进物理。
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.033, Math.max(0, (now - last) / 1000));
      last = now;
      advance(dt);
      drawScene();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [advance, drawScene]);

  const beginPad = (side: "left" | "right") => (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (!worldRef.current || worldRef.current.phase === "ready") {
      startRun();
    }
    if (worldRef.current?.phase !== "running") return;
    if (side === "left") padRef.current.left = true;
    else padRef.current.right = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // WebView 不支持捕获时，window 的 pointerup 兜底也会松开。
    }
  };

  const endPad = (side: "left" | "right") => () => {
    if (side === "left") padRef.current.left = false;
    else padRef.current.right = false;
  };

  const onBoardPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, textarea, select")) return;
    if (pointerRef.current) return;

    const current = worldRef.current;
    if (current?.phase === "over") return;
    if (!current || current.phase === "ready") startRun();
    if (worldRef.current?.phase !== "running") return;

    pointerRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };
    const rect = event.currentTarget.getBoundingClientRect();
    const relativeX = (event.clientX - rect.left) / Math.max(rect.width, 1);
    zoneRef.current.left = relativeX < 0.5;
    zoneRef.current.right = relativeX >= 0.5;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 捕获失败时，pointerup 仍会在元素上触发。
    }
  };

  const onBoardPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const pointer = pointerRef.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.startX;
    const dy = event.clientY - pointer.startY;
    if (!pointer.dragging && Math.abs(dx) > 9) {
      pointer.dragging = true;
      zoneRef.current.left = false;
      zoneRef.current.right = false;
    }
    if (!pointer.dragging) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    dragTargetRef.current = clamp(
      ((event.clientX - rect.left) / Math.max(rect.width, 1)) *
        WORLD_WIDTH,
      BUNNY_HALF_W,
      WORLD_WIDTH - BUNNY_HALF_W,
    );
  };

  const clearBoardPointer = (
    event?: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const pointer = pointerRef.current;
    if (!pointer) return;
    if (event && event.pointerId !== pointer.id) return;
    pointerRef.current = null;
    zoneRef.current.left = false;
    zoneRef.current.right = false;
    dragTargetRef.current = null;
  };

  const finalScore = ended?.score ?? scoreView;
  const overBest = ended?.best ?? best;
  const duration = ended?.durationMs ?? 0;

  return (
    <div className="doodle-game" data-testid="doodle-game">
      <div className="doodle-topbar">
        <div className="doodle-hud">
          <span className="doodle-hud-item doodle-hud-score">
            <small>高度</small>
            <b data-testid="doodle-score">{scoreView}</b>
          </span>
          <span className="doodle-hud-item doodle-hud-best">
            <small>最高</small>
            <b>{best}</b>
          </span>
          <span className="doodle-mode">{variantLabel}</span>
        </div>
        <div className="doodle-topbar-actions">
          <button
            type="button"
            className="doodle-reset"
            onClick={startRun}
            aria-label="重新开始跳跳兔"
          >
            ↻ 重开
          </button>
        </div>
      </div>

      <div className="doodle-stage">
        <div
          className="doodle-board"
          data-testid="doodle-board"
          role="application"
          aria-label={`跳跳兔游戏，${me.name}。左右移动控制落点，踩平台向上跳，掉出画面就结束`}
          onPointerDown={onBoardPointerDown}
          onPointerMove={onBoardPointerMove}
          onPointerUp={(event) => clearBoardPointer(event)}
          onPointerCancel={(event) => clearBoardPointer(event)}
          onLostPointerCapture={() => clearBoardPointer()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <canvas
            ref={canvasRef}
            className="doodle-canvas"
            data-testid="doodle-canvas"
            aria-hidden="true"
          >
            跳跳兔游戏画面
          </canvas>

          {phase === "ready" ? (
            <div
              className="doodle-overlay doodle-overlay-ready"
              data-testid="doodle-overlay"
            >
              <span className="doodle-overlay-mascot" aria-hidden="true">
                🐰
              </span>
              <span className="doodle-overlay-badge">
                DOODLE JUMP · {variantLabel}
              </span>
              <b className="doodle-overlay-title">跳跳兔</b>
              <p className="doodle-overlay-copy">
                自动弹跳，左右控制落点
                <br />
                弹簧跳更高 · 移动平台会滑动 · 易碎踩一次消失
              </p>
              <span className="doodle-overlay-best">
                历史最高 <strong>{best}</strong>
              </span>
              <button
                type="button"
                className="doodle-primary"
                data-testid="doodle-restart"
                onClick={startRun}
              >
                开始跳跃
                <kbd>空格</kbd>
              </button>
              <small className="doodle-overlay-tip">
                手机按住屏幕左右半区 / 下方按钮，拖动也能控制
              </small>
            </div>
          ) : null}

          {phase === "over" ? (
            <div
              className="doodle-overlay doodle-overlay-over"
              data-testid="doodle-overlay"
              role="status"
              aria-live="polite"
            >
              <span className="doodle-overlay-mascot" aria-hidden="true">
                {ended?.newRecord ? "🏆" : "🐰"}
              </span>
              <span className="doodle-overlay-badge">DROP! · {variantLabel}</span>
              <b className="doodle-overlay-title">
                {ended?.newRecord ? "新纪录！" : "掉下去啦"}
              </b>
              <span className="doodle-over-score">
                <strong>{finalScore}</strong>
                <small>高度</small>
              </span>
              <p className="doodle-overlay-copy">
                本局高度 {finalScore} · 最高 {overBest} · 用时{" "}
                {formatClock(duration)}
              </p>
              {ended?.newRecord ? (
                <span className="doodle-overlay-newbest">
                  ✦ 刷新了个人最高高度
                </span>
              ) : null}
              <button
                type="button"
                className="doodle-primary"
                data-testid="doodle-restart"
                onClick={startRun}
              >
                再来一次
                <kbd>空格</kbd>
              </button>
              <small className="doodle-overlay-tip">
                按空格或点「再来一次」重新开始
              </small>
            </div>
          ) : null}
        </div>
      </div>

      <div
        className="doodle-controls"
        role="group"
        aria-label="左右移动控制"
      >
        <button
          type="button"
          className="doodle-pad-btn"
          data-testid="doodle-left"
          onPointerDown={beginPad("left")}
          onPointerUp={endPad("left")}
          onPointerCancel={endPad("left")}
          onLostPointerCapture={endPad("left")}
          disabled={phase === "over"}
          aria-label="按住向左移动"
        >
          <b aria-hidden="true">←</b>
          <small>按住左移</small>
        </button>
        <div className="doodle-controls-mid" aria-hidden="true">
          <span>按住移动</span>
          <small>拖动屏幕也行</small>
        </div>
        <button
          type="button"
          className="doodle-pad-btn"
          data-testid="doodle-right"
          onPointerDown={beginPad("right")}
          onPointerUp={endPad("right")}
          onPointerCancel={endPad("right")}
          onLostPointerCapture={endPad("right")}
          disabled={phase === "over"}
          aria-label="按住向右移动"
        >
          <b aria-hidden="true">→</b>
          <small>按住右移</small>
        </button>
      </div>

      <p className="doodle-hint">
        <span className="doodle-hint-icon" aria-hidden="true">
          ↑
        </span>
        <span>
          触屏按住左右区域或下方按钮，也可以拖动屏幕控制；桌面用{" "}
          <kbd>←</kbd> <kbd>→</kbd> / <kbd>A</kbd> <kbd>D</kbd> 移动，
          <kbd>空格</kbd> 开始或重开。
        </span>
      </p>
    </div>
  );
}
