import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./sportarcade.css";

/* -------------------------------------------------------------------------- */
/*  水果忍者 · 配置与状态                                                      */
/* -------------------------------------------------------------------------- */

type Phase = "ready" | "playing" | "over";

type FruitKind =
  | "watermelon"
  | "orange"
  | "apple"
  | "lemon"
  | "kiwi"
  | "plum"
  | "bomb";

type FruitMeta = {
  name: string;
  r: number;
  points: number;
  skin: string;
  skinDark: string;
  flesh: string;
  seed: string;
  leaf: boolean;
};

type Item = {
  id: number;
  kind: FruitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  vr: number;
  seed: number;
};

type Half = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  r: number;
  kind: Exclude<FruitKind, "bomb">;
  life: number;
  max: number;
};

type Juice = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  seed: boolean;
};

type Stain = {
  x: number;
  y: number;
  r: number;
  life: number;
  max: number;
  color: string;
  seed: number;
};

type FloatText = {
  x: number;
  y: number;
  vy: number;
  life: number;
  max: number;
  text: string;
  color: string;
  size: number;
};

type BladePoint = { x: number; y: number; t: number };

type Run = {
  phase: Phase;
  elapsed: number;
  score: number;
  lives: number;
  combo: number;
  maxCombo: number;
  sliced: number;
  items: Item[];
  halves: Half[];
  juice: Juice[];
  stains: Stain[];
  texts: FloatText[];
  blade: BladePoint[];
  spawnTimer: number;
  lastSliceAt: number;
  lastBombAt: number;
  flash: number;
  shake: number;
  nextId: number;
};

type Hud = {
  score: number;
  lives: number;
  combo: number;
  maxCombo: number;
  sliced: number;
  timeLeftMs: number;
};

type ResultView = {
  score: number;
  sliced: number;
  maxCombo: number;
  durationMs: number;
  newBest: boolean;
  reason: "time" | "bomb";
};

const MATCH_SECONDS = 60;
const LIVES = 3;
const GRAVITY = 1180;
const BEST_PREFIX = "paopao:fruitninja-best:v1";
const MAX_ITEMS = 22;
const MAX_JUICE = 190;
const MAX_HALVES = 36;
const MAX_STAINS = 26;

const FRUITS: Record<Exclude<FruitKind, "bomb">, FruitMeta> = {
  watermelon: {
    name: "西瓜",
    r: 29,
    points: 50,
    skin: "#2f9e44",
    skinDark: "#14532d",
    flesh: "#ff5d6c",
    seed: "#2b0b10",
    leaf: true,
  },
  orange: {
    name: "橙子",
    r: 23,
    points: 30,
    skin: "#ff9f1c",
    skinDark: "#d97706",
    flesh: "#ffb347",
    seed: "#c2410c",
    leaf: true,
  },
  apple: {
    name: "苹果",
    r: 22,
    points: 25,
    skin: "#ef4444",
    skinDark: "#991b1b",
    flesh: "#ffe8c2",
    seed: "#78350f",
    leaf: true,
  },
  lemon: {
    name: "柠檬",
    r: 21,
    points: 20,
    skin: "#facc15",
    skinDark: "#ca8a04",
    flesh: "#fef9c3",
    seed: "#a16207",
    leaf: false,
  },
  kiwi: {
    name: "猕猴桃",
    r: 22,
    points: 35,
    skin: "#9a6b3f",
    skinDark: "#5b3a1e",
    flesh: "#a3e635",
    seed: "#1a2e05",
    leaf: false,
  },
  plum: {
    name: "李子",
    r: 22,
    points: 25,
    skin: "#c026d3",
    skinDark: "#701a75",
    flesh: "#f0abfc",
    seed: "#4a044e",
    leaf: true,
  },
};

const FRUIT_KINDS = Object.keys(FRUITS) as Array<
  Exclude<FruitKind, "bomb">
>;

/** 固定的空气尘埃，避免每帧随机闪烁。 */
const MOTES = Array.from({ length: 38 }, (_, index) => {
  const noise = (seed: number) => {
    const value = Math.sin(seed * 12.9898) * 43758.5453;
    return value - Math.floor(value);
  };
  return {
    x: noise(index + 3),
    y: noise(index + 131),
    r: 0.6 + noise(index + 251) * 1.7,
    alpha: 0.04 + noise(index + 373) * 0.14,
    phase: noise(index + 401) * Math.PI * 2,
    speed: 0.35 + noise(index + 509) * 0.8,
  };
});

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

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
    // 隐私模式下写不进去也不影响这一局。
  }
}

function createRun(phase: Phase): Run {
  return {
    phase,
    elapsed: 0,
    score: 0,
    lives: LIVES,
    combo: 0,
    maxCombo: 0,
    sliced: 0,
    items: [],
    halves: [],
    juice: [],
    stains: [],
    texts: [],
    blade: [],
    spawnTimer: 0.25,
    lastSliceAt: -10,
    lastBombAt: 2.5,
    flash: 0,
    shake: 0,
    nextId: 1,
  };
}

function hudFromRun(run: Run): Hud {
  return {
    score: run.score,
    lives: run.lives,
    combo: run.combo,
    maxCombo: run.maxCombo,
    sliced: run.sliced,
    timeLeftMs: Math.max(
      0,
      Math.ceil(((MATCH_SECONDS - run.elapsed) * 1000) / 1000) * 1000,
    ),
  };
}

function segmentEntry(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  radius: number,
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fx = x1 - cx;
  const fy = y1 - cy;
  const a = dx * dx + dy * dy;
  if (a < 0.0001) {
    return fx * fx + fy * fy <= radius * radius ? 0 : null;
  }
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  const t1 = (-b - root) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  const t2 = (-b + root) / (2 * a);
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}

function spawnWave(run: Run, w: number, h: number) {
  if (run.items.length >= MAX_ITEMS) return;

  const progress = clamp(run.elapsed / MATCH_SECONDS, 0, 1);
  const extra = Math.random() < 0.46 + progress * 0.22 ? 1 : 0;
  const count = 1 + extra + (run.elapsed > 28 && Math.random() < 0.3 ? 1 : 0);
  const bombReady = run.elapsed - run.lastBombAt > 4.5;
  const bombChance = 0.16 + progress * 0.04;
  let bombUsed = false;

  for (let index = 0; index < count; index += 1) {
    if (run.items.length >= MAX_ITEMS) break;
    const isBomb = bombReady && !bombUsed && Math.random() < bombChance;
    if (isBomb) {
      bombUsed = true;
      run.lastBombAt = run.elapsed;
    }
    const kind: FruitKind = isBomb
      ? "bomb"
      : FRUIT_KINDS[Math.floor(Math.random() * FRUIT_KINDS.length)];
    const r = kind === "bomb" ? 21 : FRUITS[kind].r;
    const x = w * (0.12 + Math.random() * 0.76);
    const apex = h * (0.08 + Math.random() * 0.3);
    const rise = Math.max(90, h - apex - r);
    const vy =
      -Math.sqrt(2 * GRAVITY * rise) * (0.92 + Math.random() * 0.1);
    const flight = (Math.abs(vy) * 2) / GRAVITY;
    const targetX = w * (0.22 + Math.random() * 0.56);
    const vx = clamp((targetX - x) / flight, -175, 175);

    run.items.push({
      id: run.nextId,
      kind,
      x,
      y: h + r + 12,
      vx,
      vy,
      r,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 4.4,
      seed: Math.random() * 1000,
    });
    run.nextId += 1;
  }
}

function pushText(
  run: Run,
  x: number,
  y: number,
  text: string,
  color: string,
  size: number,
) {
  run.texts.push({
    x,
    y,
    vy: -38,
    life: 0.8,
    max: 0.8,
    text,
    color,
    size,
  });
  if (run.texts.length > 18) run.texts.shift();
}

function pushJuice(
  run: Run,
  x: number,
  y: number,
  color: string,
  count: number,
  power = 240,
) {
  for (let index = 0; index < count; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 35 + Math.random() * power;
    const life = 0.35 + Math.random() * 0.65;
    run.juice.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      life,
      max: life,
      size: 1.4 + Math.random() * 3.1,
      color,
      seed: Math.random() < 0.18,
    });
  }
  if (run.juice.length > MAX_JUICE) {
    run.juice.splice(0, run.juice.length - MAX_JUICE);
  }
}

function pushStain(
  run: Run,
  x: number,
  y: number,
  color: string,
  radius: number,
) {
  run.stains.push({
    x,
    y,
    r: radius * (0.5 + Math.random() * 0.55),
    life: 2.6,
    max: 2.6,
    color,
    seed: Math.random() * 100,
  });
  if (run.stains.length > MAX_STAINS) run.stains.shift();
}

function addExplosion(run: Run, x: number, y: number) {
  pushJuice(run, x, y, "#fde68a", 16, 330);
  pushJuice(run, x, y, "#fb7185", 14, 280);
  pushJuice(run, x, y, "#f8fafc", 8, 200);
  for (let index = 0; index < 9; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 80 + Math.random() * 210;
    run.juice.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.5 + Math.random() * 0.5,
      max: 1,
      size: 3 + Math.random() * 5,
      color: "#f97316",
      seed: false,
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  绘制                                                                      */
/* -------------------------------------------------------------------------- */

function paintBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
) {
  const background = ctx.createLinearGradient(0, 0, 0, h);
  background.addColorStop(0, "#210b12");
  background.addColorStop(0.52, "#10070c");
  background.addColorStop(1, "#060306");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, w, h);

  const sunX = w * 0.76;
  const sunY = h * 0.24;
  const sunRadius = Math.min(w, h) * 0.26;
  const sunGlow = ctx.createRadialGradient(
    sunX,
    sunY,
    sunRadius * 0.1,
    sunX,
    sunY,
    sunRadius * 2.4,
  );
  sunGlow.addColorStop(0, "rgba(248, 113, 113, 0.19)");
  sunGlow.addColorStop(0.5, "rgba(190, 24, 93, 0.07)");
  sunGlow.addColorStop(1, "rgba(190, 24, 93, 0)");
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, w, h);

  ctx.globalAlpha = 0.5;
  const sun = ctx.createLinearGradient(0, sunY - sunRadius, 0, sunY + sunRadius);
  sun.addColorStop(0, "#ef4444");
  sun.addColorStop(1, "#7f1d1d");
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // 远景屋檐与灯笼剪影。
  ctx.fillStyle = "rgba(5, 2, 4, 0.72)";
  ctx.beginPath();
  ctx.moveTo(0, h * 0.62);
  ctx.lineTo(w * 0.16, h * 0.55);
  ctx.lineTo(w * 0.36, h * 0.6);
  ctx.lineTo(w * 0.6, h * 0.54);
  ctx.lineTo(w * 0.82, h * 0.61);
  ctx.lineTo(w, h * 0.56);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  const floor = ctx.createLinearGradient(0, h * 0.7, 0, h);
  floor.addColorStop(0, "rgba(48, 20, 24, 0.16)");
  floor.addColorStop(1, "rgba(3, 1, 2, 0.55)");
  ctx.fillStyle = floor;
  ctx.fillRect(0, h * 0.7, w, h * 0.3);

  ctx.strokeStyle = "rgba(248, 180, 150, 0.055)";
  ctx.lineWidth = 1;
  for (let x = -h; x < w + h; x += 46) {
    ctx.beginPath();
    ctx.moveTo(x, h * 0.72);
    ctx.lineTo(x + w * 0.22, h);
    ctx.stroke();
  }

  // 两只灯笼。
  for (const side of [0.1, 0.9]) {
    const x = w * side;
    const y = h * 0.13;
    const sway = Math.sin(now * 0.0012 + side * 9) * 2.5;
    ctx.save();
    ctx.translate(x + sway, y);
    ctx.strokeStyle = "rgba(254, 202, 202, 0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -y);
    ctx.lineTo(0, -10);
    ctx.stroke();
    const lantern = ctx.createRadialGradient(-3, -5, 1, 0, 0, 15);
    lantern.addColorStop(0, "rgba(254, 215, 170, 0.32)");
    lantern.addColorStop(0.6, "rgba(239, 68, 68, 0.22)");
    lantern.addColorStop(1, "rgba(127, 29, 29, 0)");
    ctx.fillStyle = lantern;
    ctx.beginPath();
    ctx.ellipse(0, 0, 11, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(254, 202, 202, 0.16)";
    ctx.beginPath();
    ctx.moveTo(-8, -4);
    ctx.quadraticCurveTo(0, -1, 8, -4);
    ctx.moveTo(-8, 4);
    ctx.quadraticCurveTo(0, 7, 8, 4);
    ctx.stroke();
    ctx.restore();
  }

  for (const mote of MOTES) {
    const x = mote.x * w + Math.sin(now * 0.0004 + mote.phase) * 14;
    const y = ((mote.y + now * 0.000012 * mote.speed) % 1) * h;
    ctx.globalAlpha =
      mote.alpha * (0.7 + 0.3 * Math.sin(now * 0.001 + mote.phase));
    ctx.fillStyle = "#fecdd3";
    ctx.beginPath();
    ctx.arc(x, y, mote.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function paintStains(ctx: CanvasRenderingContext2D, run: Run) {
  for (const stain of run.stains) {
    const alpha = clamp(stain.life / stain.max, 0, 1) * 0.24;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = stain.color;
    ctx.beginPath();
    ctx.arc(stain.x, stain.y, stain.r, 0, Math.PI * 2);
    ctx.fill();
    for (let index = 0; index < 4; index += 1) {
      const angle = stain.seed + index * 1.9;
      ctx.beginPath();
      ctx.arc(
        stain.x + Math.cos(angle) * stain.r * 0.95,
        stain.y + Math.sin(angle) * stain.r * 0.8,
        stain.r * (0.12 + (index % 3) * 0.06),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }
}

function paintFruit(
  ctx: CanvasRenderingContext2D,
  item: Item,
  now: number,
) {
  ctx.save();
  ctx.translate(item.x, item.y);

  ctx.globalAlpha = 0.3;
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.ellipse(2, item.r * 0.95, item.r * 0.9, item.r * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.rotate(item.rot);
  const bob =
    item.kind === "bomb"
      ? 1 + Math.sin(now * 0.008 + item.seed) * 0.035
      : 1;
  ctx.scale(bob, bob);

  if (item.kind === "bomb") {
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, item.r * 2.2);
    glow.addColorStop(0, "rgba(248, 113, 113, 0.24)");
    glow.addColorStop(1, "rgba(248, 113, 113, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, item.r * 2.2, 0, Math.PI * 2);
    ctx.fill();

    const body = ctx.createRadialGradient(
      -item.r * 0.36,
      -item.r * 0.42,
      1,
      0,
      0,
      item.r * 1.1,
    );
    body.addColorStop(0, "#5b6472");
    body.addColorStop(0.45, "#1f2937");
    body.addColorStop(1, "#070b12");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(0, 0, item.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(248, 250, 252, 0.24)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const warning = 0.55 + 0.25 * Math.sin(now * 0.009 + item.seed);
    ctx.strokeStyle = `rgba(248, 113, 113, ${warning})`;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, item.r + 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = "#b45309";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(item.r * 0.25, -item.r * 0.85);
    ctx.quadraticCurveTo(
      item.r * 0.9,
      -item.r * 1.35,
      item.r * 1.12,
      -item.r * 1.75,
    );
    ctx.stroke();
    const spark =
      0.7 + 0.3 * Math.sin(now * 0.018 + item.seed);
    ctx.fillStyle = "#fde68a";
    ctx.globalAlpha = spark;
    ctx.beginPath();
    ctx.arc(item.r * 1.12, -item.r * 1.78, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = "#f8fafc";
    ctx.font = `700 ${Math.round(item.r * 0.9)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("!", 0, 1);

    ctx.fillStyle = "#ef4444";
    roundedRect(ctx, -item.r * 0.5, item.r * 0.35, item.r, 4, 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const meta = FRUITS[item.kind];
  const body = ctx.createRadialGradient(
    -item.r * 0.34,
    -item.r * 0.4,
    item.r * 0.08,
    0,
    0,
    item.r * 1.1,
  );
  body.addColorStop(0, "#fff7ed");
  body.addColorStop(0.18, meta.skin);
  body.addColorStop(0.72, meta.skin);
  body.addColorStop(1, meta.skinDark);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, item.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(0, 0, 0, 0.22)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, item.r - 0.5, 0, Math.PI * 2);
  ctx.clip();

  if (item.kind === "watermelon") {
    ctx.strokeStyle = "rgba(6, 48, 21, 0.55)";
    ctx.lineWidth = 2.2;
    for (let index = -2; index <= 2; index += 1) {
      ctx.beginPath();
      ctx.moveTo(index * item.r * 0.38, -item.r);
      ctx.quadraticCurveTo(
        index * item.r * 0.52,
        0,
        index * item.r * 0.38,
        item.r,
      );
      ctx.stroke();
    }
  } else if (item.kind === "orange") {
    ctx.fillStyle = "rgba(154, 52, 18, 0.24)";
    for (let index = 0; index < 12; index += 1) {
      const angle = index * 2.3 + item.seed;
      const radius = item.r * (0.2 + ((index * 13) % 70) / 100);
      ctx.beginPath();
      ctx.arc(
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
        0.9,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  } else if (item.kind === "kiwi") {
    ctx.fillStyle = "rgba(59, 31, 10, 0.28)";
    for (let index = 0; index < 15; index += 1) {
      const angle = index * 2.1 + item.seed;
      ctx.beginPath();
      ctx.arc(
        Math.cos(angle) * item.r * 0.62,
        Math.sin(angle) * item.r * 0.62,
        0.9,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  } else if (item.kind === "lemon") {
    ctx.fillStyle = "rgba(255, 255, 255, 0.2)";
    for (let index = 0; index < 8; index += 1) {
      const angle = index * 2.4;
      ctx.beginPath();
      ctx.arc(
        Math.cos(angle) * item.r * 0.55,
        Math.sin(angle) * item.r * 0.55,
        1.2,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  ctx.globalAlpha = 0.34;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.ellipse(
    -item.r * 0.34,
    -item.r * 0.4,
    item.r * 0.3,
    item.r * 0.18,
    -0.5,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();

  if (meta.leaf) {
    ctx.fillStyle = "#4d7c0f";
    ctx.beginPath();
    ctx.ellipse(
      item.r * 0.28,
      -item.r * 0.96,
      item.r * 0.28,
      item.r * 0.12,
      -0.5,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.strokeStyle = "#365314";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -item.r * 0.85);
    ctx.quadraticCurveTo(
      -item.r * 0.1,
      -item.r * 1.12,
      item.r * 0.22,
      -item.r * 1.02,
    );
    ctx.stroke();
  }

  ctx.restore();
}

function paintHalf(ctx: CanvasRenderingContext2D, half: Half) {
  const meta = FRUITS[half.kind];
  const alpha = clamp(half.life / half.max, 0, 1);
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha * 2.4);
  ctx.translate(half.x, half.y);
  ctx.rotate(half.rot);

  ctx.fillStyle = meta.flesh;
  ctx.beginPath();
  ctx.arc(0, 0, half.r, 0, Math.PI);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = meta.skin;
  ctx.lineWidth = Math.max(4, half.r * 0.24);
  ctx.beginPath();
  ctx.arc(0, 0, half.r - ctx.lineWidth / 2, 0.04, Math.PI - 0.04);
  ctx.stroke();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-half.r, 0);
  ctx.lineTo(half.r, 0);
  ctx.stroke();

  ctx.fillStyle = meta.seed;
  for (let index = 0; index < 4; index += 1) {
    const angle = 0.4 + (index / 4) * (Math.PI - 0.8);
    ctx.beginPath();
    ctx.ellipse(
      Math.cos(angle) * half.r * 0.45,
      Math.sin(angle) * half.r * 0.45,
      1.5,
      0.8,
      angle,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  ctx.globalAlpha = 0.25 * alpha;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(-half.r * 0.3, -half.r * 0.3, half.r * 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintBlade(
  ctx: CanvasRenderingContext2D,
  run: Run,
  now: number,
) {
  const points = run.blade;
  if (points.length < 2) return;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    const age = (now - to.t) / 260;
    const ratio = clamp(1 - age, 0, 1);
    if (ratio <= 0) continue;
    ctx.strokeStyle = `rgba(255, 214, 140, ${ratio * 0.32})`;
    ctx.lineWidth = 12 * ratio + 2;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255, 255, 255, ${ratio * 0.9})`;
    ctx.lineWidth = 4.2 * ratio + 0.8;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }

  const head = points[points.length - 1];
  const headAge = clamp(1 - (now - head.t) / 260, 0, 1);
  if (headAge > 0) {
    const glow = ctx.createRadialGradient(
      head.x,
      head.y,
      0,
      head.x,
      head.y,
      22,
    );
    glow.addColorStop(0, `rgba(255, 255, 255, ${0.36 * headAge})`);
    glow.addColorStop(1, "rgba(255, 214, 140, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(head.x, head.y, 22, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function paintJuice(ctx: CanvasRenderingContext2D, run: Run) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const drop of run.juice) {
    const alpha = clamp(drop.life / drop.max, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = drop.color;
    if (drop.seed) {
      ctx.save();
      ctx.translate(drop.x, drop.y);
      ctx.rotate(drop.x + drop.y);
      ctx.beginPath();
      ctx.ellipse(0, 0, drop.size * 0.7, drop.size * 1.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(drop.x, drop.y, drop.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function paintTexts(ctx: CanvasRenderingContext2D, run: Run) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const text of run.texts) {
    const alpha = clamp(text.life / text.max, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = text.color;
    ctx.font = `800 ${text.size}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif`;
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 5;
    ctx.fillText(text.text, text.x, text.y);
  }
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*  组件                                                                      */
/* -------------------------------------------------------------------------- */

export function FruitNinjaGame({
  game,
  me,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = variant?.trim() ? variant.trim() : game.defaultVariant;
  const bestKey = `${BEST_PREFIX}:${me.id}:${activeVariant}`;

  const variantStat = stat?.variants.find(
    (item) => item.variant === activeVariant,
  );
  const serverBest = variantStat?.bestScore ?? stat?.bestScore ?? 0;
  const statPlays = variantStat?.plays ?? stat?.plays ?? 0;

  const [boot] = useState<Run>(() => createRun("ready"));
  const runRef = useRef<Run>(boot);
  const [hud, setHud] = useState<Hud>(() => hudFromRun(boot));
  const [phase, setPhase] = useState<Phase>("ready");
  const [result, setResult] = useState<ResultView | null>(null);
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const bladePointRef = useRef<BladePoint | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const hudClockRef = useRef(0);
  const reportedRef = useRef(false);

  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;
  const serverBestRef = useRef(serverBest);
  serverBestRef.current = serverBest;
  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;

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

  const best = Math.max(serverBest, localBest, hud.score);

  const accentStyle = {
    "--sa-accent": game.accent || "#ef4444",
    "--sa-accent-2": game.accent2 || "#facc15",
  } as CSSProperties;

  const publishHud = useCallback(() => {
    setHud(hudFromRun(runRef.current));
  }, []);

  const finishRun = useCallback(
    (reason: "time" | "bomb") => {
      const run = runRef.current;
      if (run.phase !== "playing") return;
      run.phase = "over";
      setPhase("over");
      run.blade = [];
      activePointerRef.current = null;
      bladePointRef.current = null;
      const durationMs = Math.round(
        Math.min(run.elapsed, MATCH_SECONDS) * 1000,
      );
      const finalScore = run.score;
      const previousBest = Math.max(
        serverBestRef.current,
        localBestRef.current,
      );
      const isNewBest = finalScore > previousBest;
      if (finalScore > localBestRef.current) {
        localBestRef.current = finalScore;
        setLocalBest(finalScore);
        writeStoredBest(bestKeyRef.current, finalScore);
      }
      setResult({
        score: finalScore,
        sliced: run.sliced,
        maxCombo: run.maxCombo,
        durationMs,
        newBest: isNewBest,
        reason,
      });
      publishHud();

      if (reportedRef.current) return;
      reportedRef.current = true;
      const props = propsRef.current;
      props.onResult({
        gameId: props.gameId,
        variant: props.variant,
        mode: "solo",
        result: "complete",
        score: finalScore,
        durationMs,
        detail: `切开 ${run.sliced} 个水果 · 最高连击 ×${run.maxCombo} · ${
          reason === "time" ? "60 秒完赛" : "被炸弹终止"
        }`,
      });
      props.onNotice(
        isNewBest
          ? `新纪录！${finalScore} 分，已记入战绩`
          : `本局 ${finalScore} 分 · 切开 ${run.sliced} 个水果，已记入战绩`,
      );
    },
    [publishHud],
  );

  const startRun = useCallback(() => {
    const run = createRun("playing");
    runRef.current = run;
    reportedRef.current = false;
    activePointerRef.current = null;
    bladePointRef.current = null;
    hudClockRef.current = 0;
    setPhase("playing");
    setResult(null);
    publishHud();
  }, [publishHud]);

  const restart = useCallback(() => {
    startRun();
  }, [startRun]);

  const update = useCallback(
    (dt: number) => {
      const run = runRef.current;
      if (run.phase !== "playing") return;

      run.elapsed += dt;
      if (run.elapsed >= MATCH_SECONDS) {
        finishRun("time");
        return;
      }

      const size = sizeRef.current;
      if (size.w < 2 || size.h < 2) return;
      const now = performance.now();

      run.flash = Math.max(0, run.flash - dt * 2.6);
      run.shake = Math.max(0, run.shake - dt * 36);

      run.spawnTimer -= dt;
      if (run.spawnTimer <= 0) {
        spawnWave(run, size.w, size.h);
        const progress = clamp(run.elapsed / MATCH_SECONDS, 0, 1);
        run.spawnTimer =
          Math.max(0.34, 0.98 - progress * 0.52) *
          (0.78 + Math.random() * 0.38);
      }

      for (let index = run.items.length - 1; index >= 0; index -= 1) {
        const item = run.items[index];
        item.vy += GRAVITY * dt;
        item.x += item.vx * dt;
        item.y += item.vy * dt;
        item.rot += item.vr * dt;
        if (
          item.y - item.r > size.h + 30 ||
          item.x < -item.r * 2 ||
          item.x > size.w + item.r * 2
        ) {
          run.items.splice(index, 1);
        }
      }

      for (let index = run.halves.length - 1; index >= 0; index -= 1) {
        const half = run.halves[index];
        half.life -= dt;
        half.vy += GRAVITY * 0.85 * dt;
        half.x += half.vx * dt;
        half.y += half.vy * dt;
        half.rot += half.vr * dt;
        if (
          half.life <= 0 ||
          half.y - half.r > size.h + 40 ||
          half.x < -half.r * 2 ||
          half.x > size.w + half.r * 2
        ) {
          run.halves.splice(index, 1);
        }
      }

      for (let index = run.juice.length - 1; index >= 0; index -= 1) {
        const drop = run.juice[index];
        drop.life -= dt;
        drop.vy += GRAVITY * 0.5 * dt;
        drop.x += drop.vx * dt;
        drop.y += drop.vy * dt;
        drop.vx *= Math.exp(-0.5 * dt);
        if (drop.life <= 0) run.juice.splice(index, 1);
      }

      for (let index = run.texts.length - 1; index >= 0; index -= 1) {
        const text = run.texts[index];
        text.life -= dt;
        text.y += text.vy * dt;
        if (text.life <= 0) run.texts.splice(index, 1);
      }

      for (let index = run.stains.length - 1; index >= 0; index -= 1) {
        const stain = run.stains[index];
        stain.life -= dt;
        if (stain.life <= 0) run.stains.splice(index, 1);
      }

      if (run.blade.length > 0) {
        run.blade = run.blade.filter((point) => now - point.t < 320);
      }

      if (run.combo > 0 && run.elapsed - run.lastSliceAt > 0.68) {
        run.combo = 0;
      }

      hudClockRef.current += dt;
      if (hudClockRef.current >= 0.1) {
        hudClockRef.current = 0;
        publishHud();
      }
    },
    [finishRun, publishHud],
  );

  const draw = useCallback((now: number) => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!canvas || !ctx || size.w < 2 || size.h < 2) return;

    const run = runRef.current;
    const { w, h } = size;

    ctx.clearRect(0, 0, w, h);
    paintBackground(ctx, w, h, now);
    paintStains(ctx, run);

    const shake = run.shake;
    const shakeX = shake > 0 ? Math.sin(now * 0.13) * shake * 0.55 : 0;
    const shakeY = shake > 0 ? Math.cos(now * 0.17) * shake * 0.42 : 0;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    for (const half of run.halves) paintHalf(ctx, half);

    for (const item of run.items) {
      if (item.kind !== "bomb") paintFruit(ctx, item, now);
    }
    // 炸弹最后画，避免被同一波水果完全盖住。
    for (const item of run.items) {
      if (item.kind === "bomb") paintFruit(ctx, item, now);
    }

    paintJuice(ctx, run);
    paintBlade(ctx, run, now);
    paintTexts(ctx, run);

    ctx.restore();

    const vignette = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.22,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.72,
    );
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(0, 0, 0, 0.44)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    if (run.flash > 0.01) {
      const flash = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.2,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.7,
      );
      flash.addColorStop(0, "rgba(248, 113, 113, 0)");
      flash.addColorStop(
        1,
        `rgba(248, 113, 113, ${0.42 * Math.min(1, run.flash)})`,
      );
      ctx.fillStyle = flash;
      ctx.fillRect(0, 0, w, h);
    }

    // 切到炸弹后的红色闪屏和短促震屏在 update 中衰减，这里补一点星火。
    if (run.flash > 0.4) {
      ctx.globalAlpha = (run.flash - 0.4) * 0.5;
      ctx.fillStyle = "#fff7ed";
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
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

      const previous = sizeRef.current;
      sizeRef.current = { w: rect.width, h: rect.height };
      const run = runRef.current;
      if (previous.w > 2 && previous.h > 2) {
        const sx = rect.width / previous.w;
        const sy = rect.height / previous.h;
        for (const item of run.items) {
          item.x *= sx;
          item.y *= sy;
          item.vx *= sx;
          item.vy *= sy;
        }
        for (const half of run.halves) {
          half.x *= sx;
          half.y *= sy;
          half.vx *= sx;
          half.vy *= sy;
        }
        for (const drop of run.juice) {
          drop.x *= sx;
          drop.y *= sy;
          drop.vx *= sx;
          drop.vy *= sy;
        }
        for (const stain of run.stains) {
          stain.x *= sx;
          stain.y *= sy;
        }
        for (const text of run.texts) {
          text.x *= sx;
          text.y *= sy;
        }
        run.blade = [];
        bladePointRef.current = null;
      }
      draw(performance.now());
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
  }, [draw]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.033, Math.max(0, (now - last) / 1000));
      last = now;
      update(dt);
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [draw, update]);

  useEffect(() => {
    setLocalBest(readStoredBest(bestKey));
  }, [bestKey]);

  const previousVariantRef = useRef(activeVariant);
  useEffect(() => {
    if (previousVariantRef.current === activeVariant) return;
    previousVariantRef.current = activeVariant;
    const run = createRun("ready");
    runRef.current = run;
    reportedRef.current = false;
    activePointerRef.current = null;
    bladePointRef.current = null;
    setPhase("ready");
    setResult(null);
    publishHud();
  }, [activeVariant, publishHud]);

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
      const key = event.key.toLowerCase();
      if (key === "r") {
        if (event.repeat) return;
        event.preventDefault();
        restart();
        return;
      }
      if (event.code === "Space" || event.key === "Enter") {
        if (target?.closest("button, a, [role='button']")) return;
        event.preventDefault();
        if (event.repeat) return;
        if (runRef.current.phase !== "playing") startRun();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restart, startRun]);

  const pointerPoint = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return {
      x: clamp(event.clientX - rect.left, 0, rect.width),
      y: clamp(event.clientY - rect.top, 0, rect.height),
    };
  };

  const applySlice = (
    run: Run,
    from: BladePoint,
    to: BladePoint,
  ): boolean => {
    if (run.phase !== "playing") return false;
    const sliceAngle = Math.atan2(to.y - from.y, to.x - from.x);
    let changed = false;

    for (let index = run.items.length - 1; index >= 0; index -= 1) {
      const item = run.items[index];
      const entry = segmentEntry(
        from.x,
        from.y,
        to.x,
        to.y,
        item.x,
        item.y,
        item.r * 0.92,
      );
      if (entry === null) continue;
      changed = true;
      run.items.splice(index, 1);

      if (item.kind === "bomb") {
        run.lives = Math.max(0, run.lives - 1);
        run.combo = 0;
        run.lastSliceAt = -10;
        run.flash = 1;
        run.shake = 15;
        addExplosion(run, item.x, item.y);
        pushText(run, item.x, item.y - 26, "-1 生命", "#fecaca", 15);
        if (run.lives <= 0) {
          finishRun("bomb");
          return changed;
        }
        propsRef.current.onNotice(`切到炸弹！还剩 ${run.lives} 条命`);
        continue;
      }

      const meta = FRUITS[item.kind];
      const nextCombo =
        run.elapsed - run.lastSliceAt <= 0.62 ? run.combo + 1 : 1;
      run.combo = nextCombo;
      run.lastSliceAt = run.elapsed;
      run.maxCombo = Math.max(run.maxCombo, nextCombo);
      const multiplier = Math.min(5, nextCombo);
      const points = meta.points * multiplier;
      run.score += points;
      run.sliced += 1;

      const perpX = -Math.sin(sliceAngle);
      const perpY = Math.cos(sliceAngle);
      for (const side of [-1, 1]) {
        if (run.halves.length >= MAX_HALVES) break;
        const life = 1.6 + Math.random() * 0.55;
        run.halves.push({
          x: item.x + perpX * side * item.r * 0.22,
          y: item.y + perpY * side * item.r * 0.22,
          vx:
            perpX * side * (55 + Math.random() * 80) +
            item.vx * 0.3,
          vy:
            perpY * side * (55 + Math.random() * 80) +
            item.vy * 0.2 -
            60,
          rot: sliceAngle + (side < 0 ? Math.PI : 0),
          vr: side * (1.4 + Math.random() * 2.4),
          r: item.r,
          kind: item.kind,
          life,
          max: life,
        });
      }

      pushJuice(run, item.x, item.y, meta.flesh, 15, 260);
      pushJuice(run, item.x, item.y, meta.skin, 6, 180);
      pushStain(run, item.x, item.y, meta.flesh, item.r * 1.05);
      pushText(run, item.x, item.y - item.r, `+${points}`, "#fffbeb", 15);
      if (multiplier > 1) {
        pushText(
          run,
          item.x,
          item.y - item.r - 17,
          `COMBO ×${multiplier}`,
          "#fde68a",
          10,
        );
      }
    }

    if (changed) {
      setHud(hudFromRun(run));
    }
    return changed;
  };

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (runRef.current.phase !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (activePointerRef.current !== null) return;
    const point = pointerPoint(event);
    if (!point) return;
    event.preventDefault();
    activePointerRef.current = event.pointerId;
    const blade: BladePoint = { ...point, t: performance.now() };
    bladePointRef.current = blade;
    runRef.current.blade = [blade];
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 部分 WebView 不支持捕获，松手时仍会收到 pointerup。
    }
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (activePointerRef.current !== event.pointerId) return;
    const run = runRef.current;
    if (run.phase !== "playing") return;
    const point = pointerPoint(event);
    if (!point) return;
    event.preventDefault();
    const last = bladePointRef.current;
    const next: BladePoint = { ...point, t: performance.now() };
    if (!last) {
      bladePointRef.current = next;
      run.blade = [next];
      return;
    }
    const distance = Math.hypot(next.x - last.x, next.y - last.y);
    if (distance < 1.2) return;
    applySlice(run, last, next);
    bladePointRef.current = next;
    run.blade.push(next);
    if (run.blade.length > 120) run.blade.splice(0, run.blade.length - 120);
  };

  const handlePointerEnd = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (activePointerRef.current !== event.pointerId) return;
    activePointerRef.current = null;
    bladePointRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  };

  const handlePointerCancel = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (activePointerRef.current !== event.pointerId) return;
    activePointerRef.current = null;
    bladePointRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  };

  const clockMs =
    hud.timeLeftMs <= 0
      ? 0
      : Math.ceil(hud.timeLeftMs / 1000) * 1000;
  const lowTime = hud.timeLeftMs <= 10_000;
  const hearts = Array.from({ length: LIVES }, (_, index) => index < hud.lives);
  const multiplier = Math.max(1, Math.min(5, hud.combo));

  return (
    <div
      className={`sa-game sa-fruit${lowTime && phase === "playing" ? " sa-low-time" : ""}`}
      data-testid="fruitninja-game"
      style={accentStyle}
    >
      <header className="sa-topline">
        <div className="sa-brand">
          <span className="sa-brand-mark" aria-hidden="true">
            <b>🍉</b>
            <i />
          </span>
          <span className="sa-brand-copy">
            <small className="sa-eyebrow">FRUIT NINJA · ARCADE</small>
            <b className="sa-title">{game.name || "水果忍者"}</b>
          </span>
        </div>
        <div className="sa-top-actions">
          <span className="sa-chip">
            60 秒 · {LIVES} 条命
          </span>
          <button
            type="button"
            className="sa-btn sa-icon-btn"
            data-testid="fruitninja-restart"
            onClick={restart}
            aria-label="重新开始一局"
            title="重开 (R)"
          >
            <Icon name="refresh" size={16} />
            <span>重开</span>
          </button>
        </div>
      </header>

      <div className="sa-hud sa-fruit-hud">
        <div className="sa-stat sa-stat-score">
          <small>得分</small>
          <b data-testid="fruitninja-score">{hud.score}</b>
        </div>
        <div className={`sa-stat sa-clock${lowTime ? " sa-urgent" : ""}`}>
          <small>剩余</small>
          <b>{formatClock(clockMs)}</b>
        </div>
        <div className="sa-stat">
          <small>连击</small>
          <b className={hud.combo >= 2 ? "sa-combo-live" : ""}>
            ×{multiplier}
          </b>
        </div>
        <div className="sa-stat">
          <small>生命</small>
          <b
            className="sa-life-hearts"
            aria-label={`剩余 ${hud.lives} 条命`}
          >
            {hearts.map((alive, index) => (
              <span
                key={index}
                className={alive ? "sa-life-on" : "sa-life-off"}
                aria-hidden="true"
              >
                ♥
              </span>
            ))}
          </b>
        </div>
        <div className="sa-stat sa-stat-best">
          <small>最高分</small>
          <b>{best}</b>
        </div>
      </div>

      <div className="sa-stage sa-fruit-stage">
        <canvas
          ref={canvasRef}
          className="sa-canvas sa-fruit-canvas"
          data-testid="fruitninja-canvas"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
        />

        <span className="sa-stage-badge" aria-hidden="true">
          <i />
          SLICE TO SCORE
        </span>

        {phase === "playing" && hud.combo >= 2 ? (
          <div className="sa-combo-callout" aria-hidden="true">
            <small>COMBO</small>
            <b>×{multiplier}</b>
          </div>
        ) : null}

        {phase === "ready" ? (
          <div className="sa-overlay" role="dialog" aria-modal="true">
            <div className="sa-card">
              <span className="sa-overlay-emblem" aria-hidden="true">
                🍉
              </span>
              <small className="sa-kicker">DOJO ARCADE · 60 SECONDS</small>
              <b className="sa-overlay-title">滑一刀，切开所有水果</b>
              <p className="sa-overlay-copy">
                水果从下方抛起，按住并滑动屏幕切水果。连续切中会叠加连击倍率，
                切到炸弹会扣一条命。60 秒结束或 3 条命耗尽时结算。
              </p>
              <div className="sa-overlay-stats">
                <span>
                  <small>时长</small>
                  <b>60s</b>
                </span>
                <span>
                  <small>生命</small>
                  <b>{LIVES}</b>
                </span>
                <span>
                  <small>最高分</small>
                  <b>{best}</b>
                </span>
              </div>
              <div className="sa-overlay-actions">
                <button
                  type="button"
                  className="sa-btn sa-primary"
                  data-testid="fruitninja-start"
                  onClick={startRun}
                >
                  <Icon name="play" size={16} />
                  开始切水果
                </button>
              </div>
              <small className="sa-overlay-foot">
                {statPlays} 次挑战 · 滑动越快，连击越多
              </small>
            </div>
          </div>
        ) : null}

        {phase === "over" ? (
          <div
            className="sa-overlay"
            data-testid="fruitninja-result"
            role="dialog"
            aria-modal="true"
          >
            <div className="sa-card">
              <span className="sa-overlay-emblem" aria-hidden="true">
                {result?.reason === "bomb" ? "💥" : "🏆"}
              </span>
              <small className="sa-kicker">
                {result?.reason === "bomb" ? "BOOM · SIGNAL LOST" : "TIME UP · 60S"}
              </small>
              <b className="sa-overlay-title">
                {result?.reason === "bomb" ? "被炸弹终结" : "时间到"}
              </b>
              {result?.newBest ? (
                <span className="sa-record">NEW RECORD · 新纪录</span>
              ) : null}
              <div className="sa-overlay-stats">
                <span>
                  <small>得分</small>
                  <b>{result?.score ?? hud.score}</b>
                </span>
                <span>
                  <small>切开</small>
                  <b>{result?.sliced ?? hud.sliced}</b>
                </span>
                <span>
                  <small>最高连击</small>
                  <b>×{result?.maxCombo ?? hud.maxCombo}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(result?.durationMs ?? 0)}</b>
                </span>
              </div>
              <p className="sa-overlay-copy">
                {result?.reason === "bomb"
                  ? "炸弹混在水果里，下一次看清再下刀。"
                  : "时间到，看看这一局切出了多少果汁。"}
                最高分 {best} 分。
              </p>
              <div className="sa-overlay-actions">
                <button
                  type="button"
                  className="sa-btn sa-primary"
                  data-testid="fruitninja-again"
                  onClick={startRun}
                >
                  <Icon name="refresh" size={16} />
                  再来一局
                </button>
              </div>
              <small className="sa-overlay-foot">
                滑动切水果 · 连击越高分越高
              </small>
            </div>
          </div>
        ) : null}
      </div>

      <footer className="sa-foot">
        <span>
          <Icon name="help" size={13} />
          滑动切水果 · 小心炸弹
        </span>
        <span className="sa-foot-desktop">
          60 秒 / 3 条命 · <kbd>R</kbd> 重开
        </span>
      </footer>
    </div>
  );
}
