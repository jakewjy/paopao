import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./sports2.css";

/* -------------------------------------------------------------------------- */
/*  午夜飞镖俱乐部 · 飞镖                                                       */
/*  标准 20 分区靶面：靶心 50、外靶心 25、双倍环 ×2、三倍环 ×3。                  */
/*  每轮 3 镖，共 10 轮；拖动/点击瞄准，松手掷出，带飞行轨迹与命中反馈。           */
/* -------------------------------------------------------------------------- */

const BEST_PREFIX = "paopao:darts-best:v1";
const WORLD = 720;

const BOARD_CX = 360;
const BOARD_CY = 352;
const SCORE_R = 292;
const DOUBLE_IN = 262;
const TRIPLE_OUT = 190;
const TRIPLE_IN = 160;
const OUTER_BULL_R = 64;
const BULL_R = 26;
const SURROUND_R = 338;
const NUMBER_R = 320;

const ORIGIN: Vec = { x: 360, y: 704 };
const FLIGHT_MS = 340;
const ROUND_GAP_MS = 950;
const ROUNDS = 10;
const DARTS_PER_ROUND = 3;
const TOTAL_DARTS = ROUNDS * DARTS_PER_ROUND;

const SECTORS = [
  20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5,
] as const;

const DUST = Array.from({ length: 46 }, (_, index) => ({
  x: 24 + ((index * 157) % 672),
  y: 30 + ((index * 113) % 660),
  r: 0.8 + (index % 3) * 0.6,
  phase: (index % 9) * 0.7,
}));

type Phase = "ready" | "playing" | "over";

type Vec = { x: number; y: number };

type Ring = "bull" | "outer-bull" | "single" | "double" | "triple" | "miss";

type DartScore = {
  value: number;
  label: string;
  ring: Ring;
  sector: number;
  mult: number;
};

type Dart = {
  x: number;
  y: number;
  value: number;
  label: string;
  ring: Ring;
  hitAt: number;
};

type Flight = {
  to: Vec;
  startedAt: number;
  result: DartScore;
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

type Run = {
  phase: Phase;
  startedAt: number;
  score: number;
  round: number;
  thrown: number;
  totalDarts: number;
  hits: number;
  bestDart: number;
  darts: Dart[];
  flight: Flight | null;
  aiming: Vec | null;
  pointerId: number | null;
  roundEndsAt: number;
  last: DartScore | null;
  particles: Particle[];
  floats: FloatText[];
};

type Ui = {
  phase: Phase;
  score: number;
  round: number;
  thrown: number;
  totalDarts: number;
  hits: number;
  bestDart: number;
  last: DartScore | null;
  roundScore: number;
  durationMs: number;
  newBest: boolean;
};

/* 舞台只留给靶面：HUD 和底部信息条已经承载轮次/剩余镖，
   不再把徽标压在靶面顶部，避免挡住 20 分区。 */

type Flash = {
  id: number;
  text: string;
  tone: "make" | "hot" | "miss";
};

type Layout = {
  scale: number;
  ox: number;
  oy: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
    // 隐私模式下写不进去也不影响本局。
  }
}

function createRun(phase: Phase): Run {
  return {
    phase,
    startedAt: 0,
    score: 0,
    round: 0,
    thrown: 0,
    totalDarts: 0,
    hits: 0,
    bestDart: 0,
    darts: [],
    flight: null,
    aiming: null,
    pointerId: null,
    roundEndsAt: 0,
    last: null,
    particles: [],
    floats: [],
  };
}

function initialUi(): Ui {
  return {
    phase: "ready",
    score: 0,
    round: 0,
    thrown: 0,
    totalDarts: 0,
    hits: 0,
    bestDart: 0,
    last: null,
    roundScore: 0,
    durationMs: 0,
    newBest: false,
  };
}

function roundScoreOf(run: Run): number {
  return run.darts.reduce((sum, dart) => sum + dart.value, 0);
}

function scoreAt(x: number, y: number): DartScore {
  const dx = x - BOARD_CX;
  const dy = y - BOARD_CY;
  const distance = Math.hypot(dx, dy);

  if (!Number.isFinite(distance) || distance > SCORE_R) {
    return { value: 0, label: "MISS", ring: "miss", sector: 0, mult: 0 };
  }
  if (distance <= BULL_R) {
    return { value: 50, label: "BULL · 50", ring: "bull", sector: 25, mult: 1 };
  }
  if (distance <= OUTER_BULL_R) {
    return { value: 25, label: "25", ring: "outer-bull", sector: 25, mult: 1 };
  }

  let angle = Math.atan2(dy, dx) + Math.PI / 2;
  if (angle < 0) angle += Math.PI * 2;
  const sector = Math.floor((angle + Math.PI / 20) / (Math.PI / 10)) % 20;
  const base = SECTORS[sector];

  if (distance >= DOUBLE_IN) {
    return {
      value: base * 2,
      label: `D${base}`,
      ring: "double",
      sector,
      mult: 2,
    };
  }
  if (distance >= TRIPLE_IN && distance <= TRIPLE_OUT) {
    return {
      value: base * 3,
      label: `T${base}`,
      ring: "triple",
      sector,
      mult: 3,
    };
  }
  return {
    value: base,
    label: `S${base}`,
    ring: "single",
    sector,
    mult: 1,
  };
}

function ringColor(ring: Ring): string {
  switch (ring) {
    case "bull":
      return "#fde68a";
    case "outer-bull":
      return "#fbbf24";
    case "triple":
      return "#f87171";
    case "double":
      return "#4ade80";
    case "single":
      return "#f1e7d0";
    default:
      return "#94a3b8";
  }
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

function spawnHitFx(run: Run, x: number, y: number, result: DartScore) {
  const color = ringColor(result.ring);
  const count = result.ring === "bull" ? 26 : 16;
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2 + Math.random() * 0.5;
    const speed = 45 + Math.random() * 150;
    run.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 30,
      life: 0.35 + Math.random() * 0.4,
      max: 0.8,
      size: 1.3 + Math.random() * 2.6,
      color,
    });
  }
  if (result.value > 0) {
    run.floats.push({
      x,
      y: y - 20,
      vy: -36,
      life: 0.9,
      max: 0.9,
      text: `+${result.value}`,
      color,
      size: result.ring === "bull" ? 26 : 21,
    });
    if (result.mult >= 2) {
      run.floats.push({
        x,
        y: y - 50,
        vy: -26,
        life: 1,
        max: 1,
        text: result.mult === 3 ? "TRIPLE" : "DOUBLE",
        color,
        size: 13,
      });
    }
  }
}

function updateFx(run: Run, dt: number) {
  for (let index = run.particles.length - 1; index >= 0; index -= 1) {
    const particle = run.particles[index];
    particle.life -= dt;
    if (particle.life <= 0) {
      run.particles.splice(index, 1);
      continue;
    }
    particle.vy += 360 * dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vx *= 0.985;
  }
  for (let index = run.floats.length - 1; index >= 0; index -= 1) {
    const item = run.floats[index];
    item.life -= dt;
    item.y += item.vy * dt;
    item.vy *= 0.97;
    if (item.life <= 0) run.floats.splice(index, 1);
  }
}

/* -------------------------------------------------------------------------- */
/*  靶面（静态部分会缓存到离屏画布）                                            */
/* -------------------------------------------------------------------------- */

function drawBoardStatic(ctx: CanvasRenderingContext2D) {
  const cx = BOARD_CX;
  const cy = BOARD_CY;

  const shadow = ctx.createRadialGradient(cx + 10, cy + 20, 40, cx + 10, cy + 20, 366);
  shadow.addColorStop(0, "rgba(0, 0, 0, 0.62)");
  shadow.addColorStop(0.72, "rgba(0, 0, 0, 0.32)");
  shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(cx + 10, cy + 20, 366, 0, Math.PI * 2);
  ctx.fill();

  const surround = ctx.createRadialGradient(
    cx - 90,
    cy - 120,
    30,
    cx,
    cy,
    SURROUND_R,
  );
  surround.addColorStop(0, "#35291d");
  surround.addColorStop(0.62, "#1c1610");
  surround.addColorStop(1, "#0a0806");
  ctx.fillStyle = surround;
  ctx.beginPath();
  ctx.arc(cx, cy, SURROUND_R, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(245, 230, 205, 0.05)";
  ctx.lineWidth = 1;
  for (const radius of [318, 330, 334]) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  const metal = ctx.createLinearGradient(
    cx - SURROUND_R,
    cy - SURROUND_R,
    cx + SURROUND_R,
    cy + SURROUND_R,
  );
  metal.addColorStop(0, "#f1e3c8");
  metal.addColorStop(0.24, "#9b845f");
  metal.addColorStop(0.5, "#3d3223");
  metal.addColorStop(0.76, "#a48c63");
  metal.addColorStop(1, "#e8d7b6");
  ctx.beginPath();
  ctx.arc(cx, cy, 300, 0, Math.PI * 2);
  ctx.strokeStyle = metal;
  ctx.lineWidth = 16;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 308, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 292, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255, 248, 235, 0.26)";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 20 个分区：20 在正上方，顺时针排列。
  for (let index = 0; index < 20; index += 1) {
    const center = -Math.PI / 2 + (index * Math.PI) / 10;
    const start = center - Math.PI / 20;
    const end = center + Math.PI / 20;
    const dark = index % 2 === 0;
    const singleColor = dark ? "#191612" : "#efe4cd";

    ctx.beginPath();
    ctx.arc(cx, cy, DOUBLE_IN, start, end);
    ctx.arc(cx, cy, OUTER_BULL_R, end, start, true);
    ctx.closePath();
    ctx.fillStyle = singleColor;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, SCORE_R, start, end);
    ctx.arc(cx, cy, DOUBLE_IN, end, start, true);
    ctx.closePath();
    ctx.fillStyle = dark ? "#c81e2b" : "#1d7a46";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, TRIPLE_OUT, start, end);
    ctx.arc(cx, cy, TRIPLE_IN, end, start, true);
    ctx.closePath();
    ctx.fillStyle = dark ? "#c81e2b" : "#1d7a46";
    ctx.fill();

    // 分区内的细微做旧纹理。
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.strokeStyle = dark ? "#f8ead2" : "#11100d";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(
      cx,
      cy,
      (OUTER_BULL_R + DOUBLE_IN) / 2,
      start + 0.01,
      end - 0.01,
    );
    ctx.stroke();
    ctx.restore();
  }

  // 外圈缓冲带。
  ctx.beginPath();
  ctx.arc(cx, cy, SCORE_R, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(8, 8, 8, 0.85)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // 金属丝网。
  ctx.strokeStyle = "rgba(241, 231, 208, 0.32)";
  ctx.lineWidth = 1.1;
  for (let index = 0; index < 20; index += 1) {
    const angle = -Math.PI / 2 - Math.PI / 20 + (index * Math.PI) / 10;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * OUTER_BULL_R, cy + Math.sin(angle) * OUTER_BULL_R);
    ctx.lineTo(cx + Math.cos(angle) * SCORE_R, cy + Math.sin(angle) * SCORE_R);
    ctx.stroke();
  }
  for (const radius of [OUTER_BULL_R, TRIPLE_IN, TRIPLE_OUT, DOUBLE_IN, SCORE_R]) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 靶心。
  ctx.beginPath();
  ctx.arc(cx, cy, OUTER_BULL_R, 0, Math.PI * 2);
  ctx.fillStyle = "#1d7a46";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, BULL_R, 0, Math.PI * 2);
  ctx.fillStyle = "#c81e2b";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, OUTER_BULL_R, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(241, 231, 208, 0.5)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, BULL_R, 0, Math.PI * 2);
  ctx.stroke();

  // 数字。
  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let index = 0; index < 20; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / 10;
    const x = cx + Math.cos(angle) * NUMBER_R;
    const y = cy + Math.sin(angle) * NUMBER_R;
    ctx.fillStyle = index === 0 ? "#f8d98c" : "#f1e7d0";
    ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
    ctx.shadowBlur = 4;
    ctx.fillText(String(SECTORS[index]), x, y);
    ctx.shadowBlur = 0;
  }

  // 金属边框上的固定螺丝。
  for (let index = 0; index < 20; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / 10;
    const x = cx + Math.cos(angle) * 300;
    const y = cy + Math.sin(angle) * 300;
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(20, 16, 11, 0.78)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x - 0.6, y - 0.6, 1.2, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 241, 214, 0.55)";
    ctx.fill();
  }

  // 顶部高光。
  ctx.save();
  const sheen = ctx.createLinearGradient(cx - 200, cy - 300, cx + 140, cy + 40);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.1)");
  sheen.addColorStop(0.5, "rgba(255, 255, 255, 0.02)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.arc(cx, cy, SURROUND_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBackground(ctx: CanvasRenderingContext2D, t: number) {
  const wall = ctx.createRadialGradient(360, 320, 40, 360, 340, 620);
  wall.addColorStop(0, "#1a1209");
  wall.addColorStop(0.46, "#0e0a07");
  wall.addColorStop(1, "#050409");
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, WORLD, WORLD);

  const beam = ctx.createLinearGradient(0, 0, 0, WORLD);
  beam.addColorStop(0, "rgba(251, 191, 36, 0.12)");
  beam.addColorStop(0.6, "rgba(251, 191, 36, 0.03)");
  beam.addColorStop(1, "rgba(251, 191, 36, 0)");
  ctx.beginPath();
  ctx.moveTo(296, 0);
  ctx.lineTo(160, WORLD);
  ctx.lineTo(560, WORLD);
  ctx.lineTo(424, 0);
  ctx.closePath();
  ctx.fillStyle = beam;
  ctx.fill();

  const neonLeft = ctx.createLinearGradient(0, 180, 0, 560);
  neonLeft.addColorStop(0, "rgba(220, 38, 38, 0)");
  neonLeft.addColorStop(0.5, "rgba(220, 38, 38, 0.22)");
  neonLeft.addColorStop(1, "rgba(220, 38, 38, 0)");
  ctx.fillStyle = neonLeft;
  ctx.fillRect(0, 180, 3, 380);
  ctx.fillStyle = neonLeft;
  ctx.fillRect(WORLD - 3, 180, 3, 380);

  const floor = ctx.createLinearGradient(0, 668, 0, WORLD);
  floor.addColorStop(0, "rgba(20, 12, 8, 0)");
  floor.addColorStop(1, "rgba(4, 3, 3, 0.92)");
  ctx.fillStyle = floor;
  ctx.fillRect(0, 668, WORLD, WORLD - 668);

  ctx.strokeStyle = "rgba(251, 191, 36, 0.22)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(232, 698);
  ctx.lineTo(488, 698);
  ctx.stroke();
  ctx.fillStyle = "rgba(251, 191, 36, 0.5)";
  ctx.font = "700 8px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("THROW LINE", 360, 703);

  DUST.forEach((dot) => {
    const twinkle = 0.18 + 0.22 * (0.5 + 0.5 * Math.sin(t * 1.4 + dot.phase));
    ctx.beginPath();
    ctx.fillStyle = `rgba(253, 230, 138, ${twinkle})`;
    ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawDart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  scale: number,
  color: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(7, 0);
  ctx.stroke();

  ctx.fillStyle = "#f8fafc";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(8, -1.7);
  ctx.lineTo(8, 1.7);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.lineTo(27, 0);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(14, 0);
  ctx.lineTo(22, 0);
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(25, 0);
  ctx.lineTo(36, -6.5);
  ctx.lineTo(31, 0);
  ctx.lineTo(36, 6.5);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(26, -1.4);
  ctx.lineTo(32, -4.2);
  ctx.stroke();
  ctx.restore();
}

function bezier(
  from: Vec,
  control: Vec,
  to: Vec,
  t: number,
): Vec {
  const inverse = 1 - t;
  return {
    x:
      inverse * inverse * from.x +
      2 * inverse * t * control.x +
      t * t * to.x,
    y:
      inverse * inverse * from.y +
      2 * inverse * t * control.y +
      t * t * to.y,
  };
}

function flightControl(to: Vec): Vec {
  return {
    x: (ORIGIN.x + to.x) / 2,
    y: Math.min(ORIGIN.y, to.y) - 110,
  };
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  border: string,
  textColor: string,
) {
  ctx.font = "700 12px ui-monospace, SFMono-Regular, monospace";
  const width = Math.min(240, ctx.measureText(text).width + 18);
  const height = 23;
  const left = clamp(x - width / 2, 10, WORLD - width - 10);
  const top = clamp(y, 12, WORLD - height - 12);
  roundedRect(ctx, left, top, width, height, 8);
  ctx.fillStyle = "rgba(5, 7, 12, 0.88)";
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + width / 2, top + height / 2 + 0.5);
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  aiming: Vec,
  t: number,
) {
  const result = scoreAt(aiming.x, aiming.y);
  const color = ringColor(result.ring);

  ctx.save();
  const control = flightControl(aiming);
  ctx.setLineDash([5, 8]);
  ctx.lineDashOffset = -((t * 40) % 13);
  ctx.strokeStyle = "rgba(248, 230, 200, 0.42)";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let step = 0; step <= 22; step += 1) {
    const point = bezier(ORIGIN, control, aiming, step / 22);
    if (step === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = color;
  ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(aiming.x, aiming.y, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(aiming.x, aiming.y, 6, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.82)";
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(aiming.x - 25, aiming.y);
  ctx.lineTo(aiming.x - 20, aiming.y);
  ctx.moveTo(aiming.x + 20, aiming.y);
  ctx.lineTo(aiming.x + 25, aiming.y);
  ctx.moveTo(aiming.x, aiming.y - 25);
  ctx.lineTo(aiming.x, aiming.y - 20);
  ctx.moveTo(aiming.x, aiming.y + 20);
  ctx.lineTo(aiming.x, aiming.y + 25);
  ctx.stroke();

  const text =
    result.value > 0 ? `${result.label} · ${result.value} 分` : "MISS · 0 分";
  drawPill(ctx, aiming.x, aiming.y - 48, text, color, color);

  const label = result.ring === "bull" ? "靶心" : result.ring === "triple" ? "三倍环" : result.ring === "double" ? "双倍环" : result.ring === "outer-bull" ? "外靶心" : result.ring === "single" ? "单倍区" : "脱靶";
  drawPill(ctx, aiming.x, aiming.y + 30, label, "rgba(241, 231, 208, 0.25)", "rgba(241, 231, 208, 0.8)");

  drawDart(ctx, ORIGIN.x, ORIGIN.y, -Math.PI / 2, 1, "#f59e0b");
  ctx.restore();
}

function drawDarts(ctx: CanvasRenderingContext2D, run: Run, now: number) {
  const flight = run.flight;
  if (flight) {
    const progress = clamp((now - flight.startedAt) / FLIGHT_MS, 0, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const control = flightControl(flight.to);
    const point = bezier(ORIGIN, control, flight.to, eased);
    const previous = bezier(
      ORIGIN,
      control,
      flight.to,
      Math.max(0, eased - 0.035),
    );
    const angle = Math.atan2(previous.y - point.y, previous.x - point.x);
    const scale = 1 - eased * 0.18;

    ctx.save();
    ctx.globalAlpha = 0.28;
    for (let trail = 0; trail < 5; trail += 1) {
      const trailPoint = bezier(
        ORIGIN,
        control,
        flight.to,
        Math.max(0, eased - trail * 0.018),
      );
      ctx.beginPath();
      ctx.fillStyle = "#fde68a";
      ctx.arc(trailPoint.x, trailPoint.y, 2.6 - trail * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    ctx.shadowColor = "rgba(253, 230, 138, 0.75)";
    ctx.shadowBlur = 14;
    drawDart(ctx, point.x, point.y, angle, scale, "#f59e0b");
    ctx.restore();
  }

  run.darts.forEach((dart) => {
    const age = now - dart.hitAt;
    if (age < 520) {
      const ratio = age / 520;
      ctx.beginPath();
      ctx.strokeStyle = ringColor(dart.ring);
      ctx.globalAlpha = 0.55 * (1 - ratio);
      ctx.lineWidth = 2;
      ctx.arc(dart.x, dart.y, 8 + ratio * 32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const angle = Math.atan2(ORIGIN.y - dart.y, ORIGIN.x - dart.x);
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    drawDart(ctx, dart.x, dart.y, angle, 1, ringColor(dart.ring));
    ctx.restore();
  });
}

function drawRoundToast(
  ctx: CanvasRenderingContext2D,
  run: Run,
  now: number,
) {
  if (run.phase !== "playing" || run.roundEndsAt <= 0) return;
  const remain = run.roundEndsAt - now;
  const elapsed = ROUND_GAP_MS - Math.max(0, remain);
  const fadeIn = clamp(elapsed / 160, 0, 1);
  const fadeOut = clamp(remain / 220, 0, 1);
  const alpha = Math.min(fadeIn, fadeOut);
  if (alpha <= 0) return;

  const total = roundScoreOf(run);
  ctx.save();
  ctx.globalAlpha = alpha;
  roundedRect(ctx, BOARD_CX - 132, BOARD_CY - 32, 264, 64, 16);
  ctx.fillStyle = "rgba(4, 7, 12, 0.86)";
  ctx.fill();
  ctx.strokeStyle = "rgba(251, 191, 36, 0.45)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = "rgba(241, 231, 208, 0.62)";
  ctx.font = "700 9px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`ROUND ${String(run.round + 1).padStart(2, "0")} COMPLETE`, BOARD_CX, BOARD_CY - 12);
  ctx.fillStyle = "#f8d98c";
  ctx.font = "800 25px system-ui, -apple-system, sans-serif";
  ctx.fillText(`${total} 分`, BOARD_CX, BOARD_CY + 14);
  ctx.restore();
}

function drawFx(ctx: CanvasRenderingContext2D, run: Run) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  run.particles.forEach((particle) => {
    const ratio = clamp(particle.life / particle.max, 0, 1);
    ctx.globalAlpha = ratio;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size * (0.45 + ratio), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  run.floats.forEach((item) => {
    const ratio = clamp(item.life / item.max, 0, 1);
    ctx.save();
    ctx.globalAlpha = ratio;
    ctx.fillStyle = item.color;
    ctx.font = `800 ${item.size}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 8;
    ctx.fillText(item.text, item.x, item.y);
    ctx.restore();
  });
}

/* -------------------------------------------------------------------------- */
/*  组件                                                                      */
/* -------------------------------------------------------------------------- */

export function DartsGame({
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
  const [ui, setUi] = useState<Ui>(initialUi);
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );
  const [flash, setFlash] = useState<Flash | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const boardCacheRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const dprRef = useRef(1);
  const layoutRef = useRef<Layout>({ scale: 1, ox: 0, oy: 0 });
  const reportedRef = useRef(false);
  const flashTimerRef = useRef<number | null>(null);

  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;
  const serverBestRef = useRef(serverBest);
  serverBestRef.current = serverBest;
  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;

  const accent = game.accent || "#dc2626";
  const accent2 = game.accent2 || "#16a34a";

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

  const accentStyle = {
    "--s2-accent": accent,
    "--s2-accent-2": accent2,
  } as CSSProperties;

  const best = Math.max(serverBest, localBest, ui.score);
  const dartsLeft = Math.max(0, DARTS_PER_ROUND - ui.thrown);

  const publish = useCallback((patch: Partial<Ui> = {}) => {
    const run = runRef.current;
    setUi((previous) => ({
      ...previous,
      phase: run.phase,
      score: run.score,
      round: run.round,
      thrown: run.thrown,
      totalDarts: run.totalDarts,
      hits: run.hits,
      bestDart: run.bestDart,
      last: run.last,
      roundScore: roundScoreOf(run),
      ...patch,
    }));
  }, []);

  const showFlash = useCallback((text: string, tone: Flash["tone"]) => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    setFlash({ id: Date.now(), text, tone });
    flashTimerRef.current = window.setTimeout(() => {
      setFlash(null);
      flashTimerRef.current = null;
    }, 1500);
  }, []);

  const finishRun = useCallback(
    (now: number) => {
      const run = runRef.current;
      if (run.phase !== "playing") return;
      run.phase = "over";
      run.aiming = null;
      run.pointerId = null;
      run.flight = null;
      run.roundEndsAt = 0;
      setFlash(null);
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }

      const durationMs = Math.max(0, Math.round(now - run.startedAt));
      const finalScore = run.score;
      const previousBest = Math.max(serverBestRef.current, localBestRef.current);
      const newBest = finalScore > previousBest;
      if (finalScore > localBestRef.current) {
        localBestRef.current = finalScore;
        setLocalBest(finalScore);
        writeStoredBest(bestKeyRef.current, finalScore);
      }

      setUi({
        phase: "over",
        score: finalScore,
        round: run.round,
        thrown: run.thrown,
        totalDarts: run.totalDarts,
        hits: run.hits,
        bestDart: run.bestDart,
        last: run.last,
        roundScore: roundScoreOf(run),
        durationMs,
        newBest,
      });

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
        detail: `10 轮 30 镖 · 命中 ${run.hits} · 最高单镖 ${run.bestDart}`,
      });
      props.onNotice(
        newBest
          ? `新纪录！${finalScore} 分 · 最高单镖 ${run.bestDart}`
          : `10 轮 ${finalScore} 分 · 命中 ${run.hits}/30 · 最高单镖 ${run.bestDart}`,
      );
    },
    [],
  );

  const resolveThrow = useCallback(
    (run: Run, now: number) => {
      const flight = run.flight;
      if (!flight) return;
      run.flight = null;
      const result = flight.result;
      run.darts.push({
        x: flight.to.x,
        y: flight.to.y,
        value: result.value,
        label: result.label,
        ring: result.ring,
        hitAt: now,
      });
      run.score += result.value;
      run.totalDarts += 1;
      run.thrown += 1;
      if (result.value > 0) run.hits += 1;
      run.bestDart = Math.max(run.bestDart, result.value);
      run.last = result;
      if (result.value > 0) spawnHitFx(run, flight.to.x, flight.to.y, result);
      if (run.thrown >= DARTS_PER_ROUND) {
        run.roundEndsAt = now + ROUND_GAP_MS;
      }
      publish({ last: result });
      showFlash(
        result.value > 0 ? `${result.label} +${result.value}` : "脱靶 · 0 分",
        result.value >= 50
          ? "hot"
          : result.value > 0
            ? "make"
            : "miss",
      );
    },
    [publish, showFlash],
  );

  const start = useCallback(() => {
    const next = createRun("playing");
    next.startedAt = performance.now();
    runRef.current = next;
    reportedRef.current = false;
    setFlash(null);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setUi({
      phase: "playing",
      score: 0,
      round: 0,
      thrown: 0,
      totalDarts: 0,
      hits: 0,
      bestDart: 0,
      last: null,
      roundScore: 0,
      durationMs: 0,
      newBest: false,
    });
  }, []);

  const updateRun = useCallback(
    (dt: number, now: number) => {
      const run = runRef.current;
      if (run.phase === "playing") {
        if (run.flight && now - run.flight.startedAt >= FLIGHT_MS) {
          resolveThrow(run, now);
        }
        if (run.roundEndsAt > 0 && now >= run.roundEndsAt) {
          if (run.round >= ROUNDS - 1) {
            finishRun(now);
            return;
          }
          run.round += 1;
          run.thrown = 0;
          run.darts = [];
          run.roundEndsAt = 0;
          publish();
        }
      }
      if (run.phase !== "ready") updateFx(run, dt);
    },
    [finishRun, publish, resolveThrow],
  );

  const draw = useCallback((now: number) => {
    const ctx = ctxRef.current;
    const { w, h } = sizeRef.current;
    if (!ctx || w < 2 || h < 2) return;

    const dpr = dprRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const page = ctx.createLinearGradient(0, 0, 0, h);
    page.addColorStop(0, "#070609");
    page.addColorStop(1, "#020204");
    ctx.fillStyle = page;
    ctx.fillRect(0, 0, w, h);

    const scale = Math.min(w / WORLD, h / WORLD);
    const ox = (w - WORLD * scale) / 2;
    const oy = (h - WORLD * scale) / 2;
    layoutRef.current = { scale, ox, oy };

    const run = runRef.current;
    const t = now / 1000;

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    drawBackground(ctx, t);

    if (!boardCacheRef.current && typeof document !== "undefined") {
      const cache = document.createElement("canvas");
      const ratio = 2;
      cache.width = WORLD * ratio;
      cache.height = WORLD * ratio;
      const cacheCtx = cache.getContext("2d");
      if (cacheCtx) {
        cacheCtx.scale(ratio, ratio);
        drawBoardStatic(cacheCtx);
        boardCacheRef.current = cache;
      }
    }
    if (boardCacheRef.current) {
      ctx.drawImage(boardCacheRef.current, 0, 0, WORLD, WORLD);
    }

    const pulse = 0.5 + 0.5 * Math.sin(t * 1.6);
    ctx.save();
    const glow = ctx.createRadialGradient(
      BOARD_CX,
      BOARD_CY,
      SCORE_R * 0.55,
      BOARD_CX,
      BOARD_CY,
      SURROUND_R,
    );
    glow.addColorStop(0, "rgba(251, 191, 36, 0)");
    glow.addColorStop(0.82, `rgba(251, 191, 36, ${0.05 + pulse * 0.035})`);
    glow.addColorStop(1, "rgba(251, 191, 36, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(BOARD_CX, BOARD_CY, SURROUND_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (run.phase === "playing" && run.aiming) {
      drawAim(ctx, run.aiming, t);
    }

    drawDarts(ctx, run, now);
    drawRoundToast(ctx, run, now);
    drawFx(ctx, run);

    // 底部的投掷原点。
    ctx.save();
    ctx.beginPath();
    ctx.fillStyle = "rgba(251, 191, 36, 0.9)";
    ctx.arc(ORIGIN.x, ORIGIN.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(251, 191, 36, 0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(ORIGIN.x, ORIGIN.y, 11 + pulse * 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const nextWidth = Math.max(1, Math.round(rect.width * dpr));
      const nextHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== nextWidth) canvas.width = nextWidth;
      if (canvas.height !== nextHeight) canvas.height = nextHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;
      dprRef.current = dpr;
      sizeRef.current = { w: rect.width, h: rect.height };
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
      const dt = Math.min(0.034, Math.max(0, (now - last) / 1000));
      last = now;
      updateRun(dt, now);
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [draw, updateRun]);

  useEffect(() => {
    setLocalBest(readStoredBest(bestKey));
  }, [bestKey]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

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
      if (event.key.toLowerCase() === "r") {
        if (event.repeat) return;
        event.preventDefault();
        start();
        return;
      }
      if (event.code === "Space" || event.key === "Enter") {
        if (target?.closest("button, a, [role='button']")) return;
        if (event.repeat) return;
        event.preventDefault();
        if (runRef.current.phase !== "playing") start();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [start]);

  const pointerWorld = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): Vec | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const layout = layoutRef.current;
    if (rect.width < 1 || rect.height < 1 || layout.scale <= 0) return null;
    return {
      x: clamp((event.clientX - rect.left - layout.ox) / layout.scale, 10, WORLD - 10),
      y: clamp((event.clientY - rect.top - layout.oy) / layout.scale, 10, WORLD - 10),
    };
  };

  const releaseCapture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  };

  const canThrow = (run: Run) =>
    run.phase === "playing" &&
    !run.flight &&
    run.roundEndsAt === 0 &&
    run.thrown < DARTS_PER_ROUND;

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const run = runRef.current;
    if (!canThrow(run)) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = pointerWorld(event);
    if (!point) return;
    event.preventDefault();
    run.aiming = point;
    run.pointerId = event.pointerId;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 少数 WebView 不支持捕获，松手时仍会收到 pointerup。
    }
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const run = runRef.current;
    if (run.pointerId !== event.pointerId || !run.aiming) return;
    if (run.phase !== "playing") return;
    const point = pointerWorld(event);
    if (!point) return;
    event.preventDefault();
    run.aiming = point;
  };

  const throwDart = useCallback(
    (now: number) => {
      const run = runRef.current;
      if (!canThrow(run) || !run.aiming) return;
      const target = run.aiming;
      run.aiming = null;
      run.pointerId = null;
      run.flight = {
        to: target,
        startedAt: now,
        result: scoreAt(target.x, target.y),
      };
    },
    [],
  );

  const handlePointerEnd = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const run = runRef.current;
    if (run.pointerId !== event.pointerId) return;
    event.preventDefault();
    throwDart(performance.now());
    releaseCapture(event);
  };

  const handlePointerCancel = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const run = runRef.current;
    if (run.pointerId !== event.pointerId) return;
    run.aiming = null;
    run.pointerId = null;
    releaseCapture(event);
  };

  const lastLabel = ui.last
    ? ui.last.value > 0
      ? `上一镖 ${ui.last.label} · ${ui.last.value} 分`
      : "上一镖 脱靶 · 0 分"
    : "等待第一镖";

  return (
    <div
      className={`s2-game s2-darts s2-phase-${ui.phase}`}
      data-testid="darts-game"
      style={accentStyle}
    >
      <header className="s2-topline">
        <div className="s2-brand">
          <span className="s2-brand-mark" aria-hidden="true">
            🎯
          </span>
          <span className="s2-brand-copy">
            <small className="s2-eyebrow">BULLSEYE CLUB · 30 DARTS</small>
            <b className="s2-title">{game.name || "飞镖"}</b>
          </span>
        </div>
        <div className="s2-top-actions">
          <span className="s2-chip">10 轮 · 3 镖制</span>
          <button
            type="button"
            className="s2-icon-btn"
            data-testid="darts-restart"
            onClick={start}
            aria-label="重新开始飞镖比赛"
            title="重新开始 (R)"
          >
            <Icon name="refresh" size={17} />
          </button>
        </div>
      </header>

      <div className="s2-hud">
        <div className="s2-stat s2-stat-score">
          <small>总分</small>
          <b data-testid="darts-score">{ui.score}</b>
        </div>
        <div className="s2-stat">
          <small>轮次</small>
          <b>
            {Math.min(ui.round + 1, ROUNDS)}
            <small> / {ROUNDS}</small>
          </b>
        </div>
        <div className="s2-stat">
          <small>本轮</small>
          <b>{ui.roundScore}</b>
        </div>
        <div className="s2-stat s2-stat-best">
          <small>最高分</small>
          <b>{best}</b>
        </div>
      </div>

      <div className="s2-stage s2-darts-stage">
        <canvas
          ref={canvasRef}
          className="s2-canvas s2-darts-canvas"
          data-testid="darts-canvas"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
        />

        {flash ? (
          <div
            key={flash.id}
            className={`s2-flash s2-flash-${flash.tone}`}
            role="status"
          >
            {flash.text}
          </div>
        ) : null}

        {ui.phase === "ready" ? (
          <div
            className="s2-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="s2-darts-start-title"
          >
            <div className="s2-card">
              <span className="s2-emblem" aria-hidden="true">
                🎯
              </span>
              <small className="s2-kicker">MIDNIGHT DARTS / 30 DARTS</small>
              <h2 id="s2-darts-start-title" className="s2-overlay-title">
                午夜飞镖俱乐部
              </h2>
              <p className="s2-overlay-copy">
                拖动或直接点击靶面瞄准，松手掷镖。靶心 50 分、外靶心 25 分，
                双倍环 ×2、三倍环 ×3；每轮 3 镖，共 10 轮，比拼总分。
              </p>
              <div className="s2-rules">
                <span>
                  <b>靶心 50</b>
                  <small>外靶心 25</small>
                </span>
                <span>
                  <b>双倍环 ×2</b>
                  <small>最外圈</small>
                </span>
                <span>
                  <b>三倍环 ×3</b>
                  <small>中圈细环</small>
                </span>
              </div>
              <button
                type="button"
                className="s2-btn s2-primary"
                data-testid="darts-start"
                onClick={start}
              >
                <Icon name="play" size={16} />
                开始比赛
              </button>
              <small className="s2-overlay-foot">
                本地最高分 {localBest} · 已挑战 {statPlays} 次
              </small>
            </div>
          </div>
        ) : null}

        {ui.phase === "over" ? (
          <div
            className="s2-overlay"
            data-testid="darts-result"
            role="dialog"
            aria-modal="true"
            aria-labelledby="s2-darts-result-title"
          >
            <div className="s2-card">
              <span className="s2-emblem" aria-hidden="true">
                🏆
              </span>
              <small className="s2-kicker">TEN ROUNDS · FINAL SCORE</small>
              <h2 id="s2-darts-result-title" className="s2-overlay-title">
                十轮结束
              </h2>
              {ui.newBest ? (
                <span className="s2-record">NEW RECORD · 新纪录</span>
              ) : null}
              <div className="s2-overlay-stats">
                <span>
                  <small>总分</small>
                  <b>{ui.score}</b>
                </span>
                <span>
                  <small>命中</small>
                  <b>
                    {ui.hits}/{TOTAL_DARTS}
                  </b>
                </span>
                <span>
                  <small>最高单镖</small>
                  <b>{ui.bestDart}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(ui.durationMs)}</b>
                </span>
              </div>
              <p className="s2-overlay-copy">
                10 轮 30 镖共拿到 {ui.score} 分，最高单镖 {ui.bestDart} 分，
                命中 {ui.hits} 镖。
              </p>
              <div className="s2-overlay-actions">
                <button
                  type="button"
                  className="s2-btn s2-primary"
                  data-testid="darts-again"
                  onClick={start}
                >
                  <Icon name="refresh" size={16} />
                  再来一局
                </button>
              </div>
              <small className="s2-overlay-foot">
                历史最高分 {best} · 按 R 或点右上角重开
              </small>
            </div>
          </div>
        ) : null}
      </div>

      <div className="s2-strip s2-darts-strip">
        <div className="s2-darts-left">
          <span className="s2-darts-label">剩余镖</span>
          <span className="s2-pips" aria-hidden="true">
            {Array.from({ length: DARTS_PER_ROUND }, (_, index) => (
              <i
                key={index}
                className={`s2-pip${index < ui.thrown ? " s2-pip-used" : ""}`}
              />
            ))}
          </span>
          <span className="s2-darts-left-num">{dartsLeft} / {DARTS_PER_ROUND}</span>
        </div>
        <span className="s2-strip-hint">{lastLabel}</span>
      </div>

      <footer className="s2-foot">
        <span>
          <Icon name="help" size={13} />
          拖动或点击靶面 · 松手掷镖
        </span>
        <span className="s2-foot-desktop">
          三镖一轮 · 10 轮总分 · <kbd>R</kbd> 重开
        </span>
      </footer>
    </div>
  );
}
