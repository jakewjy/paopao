import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./sports2.css";

/* -------------------------------------------------------------------------- */
/*  霓虹街球 · 投篮                                                             */
/*  60 秒限时，反向拖拽蓄力，篮球走真实抛物线；篮板、篮筐、篮网都有碰撞，          */
/*  篮筐上下移动、防守人来回干扰。连续命中会累积连击，每一档 +1 分（最多 +5）。    */
/* -------------------------------------------------------------------------- */

const BEST_PREFIX = "paopao:basketball-best:v1";
const RUN_MS = 60_000;

const WORLD_W = 900;
const WORLD_H = 640;
const FLOOR_Y = 566;

const BALL_R = 16;
const RIM_R = 7;
const RIM_HALF = 46;
const SCORE_HALF = 30;
const GRAVITY = 1650;

const MAX_DRAG = 210;
const MIN_POWER = 0.06;
const MIN_SPEED = 300;
const MAX_SPEED = 1200;

const BALL_START: Vec = { x: 206, y: 430 };
const HOOP_CX = 730;
const RIM_BASE_Y = 292;
const BOARD_X = 790;

const CROWD = Array.from({ length: 92 }, (_, index) => ({
  x: 16 + ((index * 131) % 872),
  y: 92 + ((index * 47) % 96),
  r: 2.4 + (index % 3) * 0.9,
  alpha: 0.1 + ((index * 7) % 10) / 42,
  warm: index % 4 === 0,
}));

type Phase = "ready" | "playing" | "over";

type Vec = { x: number; y: number };

type Ball = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rotation: number;
  inFlight: boolean;
  scored: boolean;
  flightStartedAt: number;
  resetAt: number;
  trail: Vec[];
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
  streak: number;
  bestCombo: number;
  made: number;
  attempts: number;
  ball: Ball;
  particles: Particle[];
  floats: FloatText[];
  netPulse: number;
  shooterKick: number;
};

type Ui = {
  phase: Phase;
  score: number;
  remainingMs: number;
  streak: number;
  bestCombo: number;
  made: number;
  attempts: number;
  newBest: boolean;
};

type Flash = {
  id: number;
  text: string;
  tone: "make" | "hot" | "miss";
};

type Drag = {
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
};

type Layout = {
  scale: number;
  ox: number;
  oy: number;
};

type Aim = {
  dx: number;
  dy: number;
  power: number;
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

function createBall(): Ball {
  return {
    x: BALL_START.x,
    y: BALL_START.y,
    vx: 0,
    vy: 0,
    rotation: 0,
    inFlight: false,
    scored: false,
    flightStartedAt: 0,
    resetAt: 0,
    trail: [],
  };
}

function createRun(phase: Phase): Run {
  return {
    phase,
    startedAt: 0,
    score: 0,
    streak: 0,
    bestCombo: 0,
    made: 0,
    attempts: 0,
    ball: createBall(),
    particles: [],
    floats: [],
    netPulse: 0,
    shooterKick: 0,
  };
}

function initialUi(): Ui {
  return {
    phase: "ready",
    score: 0,
    remainingMs: RUN_MS,
    streak: 0,
    bestCombo: 0,
    made: 0,
    attempts: 0,
    newBest: false,
  };
}

function hoopYAt(t: number, score: number): number {
  const amp = 16 + Math.min(14, score * 0.18);
  return RIM_BASE_Y + Math.sin(t * 0.82) * amp;
}

function defenderAt(t: number): { x: number; handY: number } {
  return {
    x: 552 + Math.sin(t * 0.62) * 40,
    handY: 372 + Math.sin(t * 1.15 + 0.9) * 26,
  };
}

function aimFromDrag(drag: Drag): Aim | null {
  // 反向拖拽：手指往左下，球就飞向右上。
  const dx = drag.startX - drag.x;
  const dy = drag.startY - drag.y;
  const length = Math.hypot(dx, dy);
  if (length < 6) return null;
  return {
    dx: dx / length,
    dy: dy / length,
    power: clamp(length / MAX_DRAG, 0, 1),
  };
}

function shotSpeed(power: number): number {
  return MIN_SPEED + Math.pow(clamp(power, 0, 1), 1.02) * (MAX_SPEED - MIN_SPEED);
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

function spawnImpact(
  run: Run,
  x: number,
  y: number,
  color: string,
  count: number,
) {
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2 + Math.random() * 0.3;
    const speed = 50 + Math.random() * 130;
    run.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      life: 0.35 + Math.random() * 0.3,
      max: 0.65,
      size: 1.4 + Math.random() * 2,
      color,
    });
  }
}

function spawnScoreFx(run: Run, y: number, points: number, streak: number) {
  for (let index = 0; index < 30; index += 1) {
    const angle = (index / 30) * Math.PI * 2 + Math.random() * 0.25;
    const speed = 80 + Math.random() * 230;
    run.particles.push({
      x: HOOP_CX,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 65,
      life: 0.5 + Math.random() * 0.55,
      max: 1.05,
      size: 1.8 + Math.random() * 3,
      color:
        index % 3 === 0 ? "#fde68a" : index % 3 === 1 ? "#fb923c" : "#ffffff",
    });
  }
  run.floats.push({
    x: HOOP_CX,
    y: y - 38,
    vy: -46,
    life: 1,
    max: 1,
    text: `+${points}`,
    color: "#fde68a",
    size: 28,
  });
  if (streak >= 3) {
    run.floats.push({
      x: HOOP_CX,
      y: y - 76,
      vy: -34,
      life: 1.1,
      max: 1.1,
      text: `连击 x${streak}`,
      color: "#fb923c",
      size: 16,
    });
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
    particle.vy += 440 * dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vx *= 0.99;
  }
  for (let index = run.floats.length - 1; index >= 0; index -= 1) {
    const item = run.floats[index];
    item.life -= dt;
    item.y += item.vy * dt;
    item.vy *= 0.98;
    if (item.life <= 0) run.floats.splice(index, 1);
  }
}

function collideRim(ball: Ball, rimX: number, rimY: number) {
  const dx = ball.x - rimX;
  const dy = ball.y - rimY;
  const distance = Math.hypot(dx, dy);
  const minimum = BALL_R + RIM_R;
  if (distance >= minimum || distance < 0.0001) return;
  const nx = dx / distance;
  const ny = dy / distance;
  ball.x = rimX + nx * minimum;
  ball.y = rimY + ny * minimum;
  const normalSpeed = ball.vx * nx + ball.vy * ny;
  if (normalSpeed < 0) {
    ball.vx -= 1.55 * normalSpeed * nx;
    ball.vy -= 1.55 * normalSpeed * ny;
    ball.vx *= 0.9;
    ball.vy *= 0.9;
  }
}

/* -------------------------------------------------------------------------- */
/*  画布绘制                                                                  */
/* -------------------------------------------------------------------------- */

function drawArena(ctx: CanvasRenderingContext2D, t: number) {
  const wall = ctx.createLinearGradient(0, 0, 0, FLOOR_Y);
  wall.addColorStop(0, "#040812");
  wall.addColorStop(0.55, "#081426");
  wall.addColorStop(1, "#0a1930");
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, WORLD_W, FLOOR_Y);

  const warmBeam = ctx.createRadialGradient(190, -60, 24, 190, 150, 340);
  warmBeam.addColorStop(0, "rgba(249, 115, 22, 0.2)");
  warmBeam.addColorStop(1, "rgba(249, 115, 22, 0)");
  ctx.fillStyle = warmBeam;
  ctx.fillRect(0, 0, WORLD_W, 390);

  const coolBeam = ctx.createRadialGradient(700, -40, 20, 700, 120, 300);
  coolBeam.addColorStop(0, "rgba(56, 189, 248, 0.16)");
  coolBeam.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.fillStyle = coolBeam;
  ctx.fillRect(0, 0, WORLD_W, 340);

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 58px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = "rgba(226, 232, 240, 0.05)";
  ctx.fillText("NEON COURT", WORLD_W / 2, 150);
  ctx.font = "700 11px ui-monospace, SFMono-Regular, monospace";
  ctx.fillStyle = "rgba(148, 163, 184, 0.24)";
  ctx.fillText("S T R E E T   B A L L   C L U B", WORLD_W / 2, 180);
  ctx.restore();

  CROWD.forEach((dot, index) => {
    const sway = Math.sin(t * 0.9 + index * 0.7) * 1.2;
    ctx.beginPath();
    ctx.fillStyle = dot.warm
      ? `rgba(251, 146, 60, ${dot.alpha})`
      : `rgba(125, 211, 252, ${dot.alpha * 0.75})`;
    ctx.arc(dot.x + sway, dot.y, dot.r, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = "rgba(2, 6, 14, 0.62)";
  ctx.fillRect(0, 196, WORLD_W, 24);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.2)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 196.5);
  ctx.lineTo(WORLD_W, 196.5);
  ctx.stroke();

  const aisle = ctx.createLinearGradient(0, 220, 0, FLOOR_Y);
  aisle.addColorStop(0, "rgba(15, 30, 52, 0)");
  aisle.addColorStop(1, "rgba(15, 30, 52, 0.5)");
  ctx.fillStyle = aisle;
  ctx.fillRect(0, 220, WORLD_W, FLOOR_Y - 220);
}

function drawCourt(ctx: CanvasRenderingContext2D) {
  const floor = ctx.createLinearGradient(0, FLOOR_Y, 0, WORLD_H);
  floor.addColorStop(0, "#0b1d33");
  floor.addColorStop(0.42, "#071322");
  floor.addColorStop(1, "#03070d");
  ctx.fillStyle = floor;
  ctx.fillRect(0, FLOOR_Y, WORLD_W, WORLD_H - FLOOR_Y);

  ctx.strokeStyle = "rgba(148, 163, 184, 0.055)";
  ctx.lineWidth = 1;
  for (let y = FLOOR_Y + 12; y < WORLD_H; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(WORLD_W, y);
    ctx.stroke();
  }
  for (let x = 0; x < WORLD_W; x += 56) {
    ctx.beginPath();
    ctx.moveTo(x, FLOOR_Y);
    ctx.lineTo(x - 30, WORLD_H);
    ctx.stroke();
  }

  const rimLight = ctx.createRadialGradient(HOOP_CX, FLOOR_Y + 6, 4, HOOP_CX, FLOOR_Y + 6, 250);
  rimLight.addColorStop(0, "rgba(249, 115, 22, 0.2)");
  rimLight.addColorStop(1, "rgba(249, 115, 22, 0)");
  ctx.fillStyle = rimLight;
  ctx.fillRect(400, FLOOR_Y - 4, 480, 74);

  ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, FLOOR_Y + 2);
  ctx.lineTo(WORLD_W, FLOOR_Y + 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(56, 189, 248, 0.16)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(742, FLOOR_Y + 18, 168, 32, 0, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(742, FLOOR_Y + 18, 78, 15, 0, Math.PI, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(56, 189, 248, 0.1)";
  ctx.beginPath();
  ctx.moveTo(80, FLOOR_Y + 2);
  ctx.lineTo(80, WORLD_H);
  ctx.stroke();
}

function drawHoop(
  ctx: CanvasRenderingContext2D,
  rimY: number,
  t: number,
  netPulse: number,
  accent: string,
) {
  const boardTop = rimY - 150;
  const boardBottom = rimY + 44;

  ctx.beginPath();
  ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
  ctx.ellipse(BOARD_X + 22, FLOOR_Y - 2, 48, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  const pole = ctx.createLinearGradient(BOARD_X + 24, 0, BOARD_X + 46, 0);
  pole.addColorStop(0, "#1e293b");
  pole.addColorStop(0.5, "#475569");
  pole.addColorStop(1, "#111827");
  ctx.fillStyle = pole;
  ctx.fillRect(BOARD_X + 27, rimY - 22, 12, FLOOR_Y - rimY + 20);

  ctx.strokeStyle = "#475569";
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(BOARD_X + 14, rimY - 44);
  ctx.lineTo(BOARD_X + 36, rimY - 44);
  ctx.stroke();

  ctx.save();
  ctx.shadowColor = "rgba(125, 211, 252, 0.4)";
  ctx.shadowBlur = 16;
  roundedRect(ctx, BOARD_X, boardTop, 13, boardBottom - boardTop, 7);
  const glass = ctx.createLinearGradient(BOARD_X, boardTop, BOARD_X + 13, boardBottom);
  glass.addColorStop(0, "rgba(224, 242, 254, 0.32)");
  glass.addColorStop(0.45, "rgba(125, 211, 252, 0.16)");
  glass.addColorStop(1, "rgba(224, 242, 254, 0.24)");
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(224, 242, 254, 0.85)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = "rgba(249, 115, 22, 0.7)";
  ctx.lineWidth = 2;
  ctx.strokeRect(BOARD_X - 2, rimY - 88, 4, 48);

  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(BOARD_X, rimY + 2);
  ctx.lineTo(HOOP_CX + RIM_HALF, rimY + 2);
  ctx.stroke();

  ctx.save();
  ctx.shadowColor = accent;
  ctx.shadowBlur = 20;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(HOOP_CX - RIM_HALF, rimY);
  ctx.lineTo(HOOP_CX + RIM_HALF, rimY);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(255, 237, 213, 0.72)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(HOOP_CX - RIM_HALF + 4, rimY - 2);
  ctx.lineTo(HOOP_CX + RIM_HALF - 4, rimY - 2);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "#f8fafc";
  for (const x of [HOOP_CX - RIM_HALF, HOOP_CX + RIM_HALF]) {
    ctx.beginPath();
    ctx.arc(x, rimY, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // 篮网：竖线随进球脉冲向外张开。
  const netLength = 56 + netPulse * 12;
  const sway = Math.sin(t * 2.4) * 2.2;
  const netAlpha = 0.34 + netPulse * 0.32;
  for (let strand = 0; strand <= 10; strand += 1) {
    const ratio = strand / 10;
    const topX = HOOP_CX - RIM_HALF + ratio * RIM_HALF * 2;
    const bottomX = HOOP_CX - 24 + ratio * 48;
    const midX = (topX + bottomX) / 2 + Math.sin(t * 1.8 + strand) * 2.6 + sway;
    ctx.beginPath();
    ctx.strokeStyle = `rgba(226, 232, 240, ${netAlpha})`;
    ctx.lineWidth = 1;
    ctx.moveTo(topX, rimY + 3);
    ctx.quadraticCurveTo(midX, rimY + netLength * 0.55, bottomX, rimY + netLength);
    ctx.stroke();
  }
  for (let row = 1; row <= 3; row += 1) {
    const ratio = row / 4;
    const y = rimY + 3 + ratio * netLength;
    const half = RIM_HALF - ratio * 22 + netPulse * 4;
    ctx.beginPath();
    ctx.strokeStyle = `rgba(226, 232, 240, ${netAlpha * (1 - ratio * 0.25)})`;
    ctx.lineWidth = 1;
    ctx.moveTo(HOOP_CX - half, y);
    ctx.quadraticCurveTo(HOOP_CX, y + 8 + ratio * 2, HOOP_CX + half, y);
    ctx.stroke();
  }
}

function drawDefender(ctx: CanvasRenderingContext2D, t: number) {
  const { x, handY } = defenderAt(t);
  const hipY = FLOOR_Y - 74;

  ctx.beginPath();
  ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
  ctx.ellipse(x, FLOOR_Y - 3, 36, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#16263d";
  ctx.lineWidth = 15;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - 9, hipY);
  ctx.lineTo(x - 22, FLOOR_Y - 4);
  ctx.moveTo(x + 9, hipY);
  ctx.lineTo(x + 24, FLOOR_Y - 4);
  ctx.stroke();

  ctx.save();
  ctx.translate(x, hipY - 42);
  ctx.fillStyle = "#123b46";
  ctx.beginPath();
  ctx.ellipse(0, 0, 27, 51, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(45, 212, 191, 0.4)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "rgba(240, 253, 250, 0.75)";
  ctx.font = "800 15px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("4", 0, 4);
  ctx.restore();

  const headY = hipY - 108;
  ctx.strokeStyle = "#e7b98e";
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, headY + 10);
  ctx.lineTo(x, headY + 28);
  ctx.stroke();
  ctx.fillStyle = "#f3c9a1";
  ctx.beginPath();
  ctx.arc(x, headY, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#0f766e";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, headY - 1, 15, Math.PI * 1.08, Math.PI * 1.96);
  ctx.stroke();

  const armGradient = ctx.createLinearGradient(x, hipY - 80, x, handY);
  armGradient.addColorStop(0, "#134e4a");
  armGradient.addColorStop(1, "#2dd4bf");
  ctx.strokeStyle = armGradient;
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - 17, hipY - 78);
  ctx.quadraticCurveTo(x - 32, handY + 26, x - 18, handY);
  ctx.moveTo(x + 17, hipY - 78);
  ctx.quadraticCurveTo(x + 34, handY + 28, x + 20, handY);
  ctx.stroke();

  ctx.fillStyle = "#fcd9b6";
  for (const handX of [x - 18, x + 20]) {
    ctx.beginPath();
    ctx.arc(handX, handY, 6.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.globalAlpha = 0.18 + Math.sin(t * 2 + 0.4) * 0.05;
  ctx.strokeStyle = "#5eead4";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(x, handY + 2, 27, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawShooter(
  ctx: CanvasRenderingContext2D,
  run: Run,
  t: number,
  accent: string,
) {
  const baseX = 156;
  const hipY = FLOOR_Y - 96;
  const ready = !run.ball.inFlight;
  const ballY = BALL_START.y + (ready ? Math.sin(t * 2.4) * 2 : 0);
  const kick = run.shooterKick;

  ctx.beginPath();
  ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
  ctx.ellipse(baseX + 8, FLOOR_Y - 3, 42, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#1c2440";
  ctx.lineWidth = 16;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(baseX - 2, hipY);
  ctx.lineTo(baseX - 26, FLOOR_Y - 5);
  ctx.moveTo(baseX + 8, hipY);
  ctx.lineTo(baseX + 36, FLOOR_Y - 5);
  ctx.stroke();

  ctx.save();
  ctx.translate(baseX, hipY - 46);
  ctx.rotate(-0.05);
  const jersey = ctx.createLinearGradient(-24, -34, 22, 40);
  jersey.addColorStop(0, accent);
  jersey.addColorStop(1, "#7c2d12");
  ctx.fillStyle = jersey;
  ctx.beginPath();
  ctx.ellipse(0, 0, 27, 52, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 237, 213, 0.34)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 247, 237, 0.86)";
  ctx.font = "800 15px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("7", 0, 5);
  ctx.restore();

  const headY = hipY - 116;
  ctx.strokeStyle = "#e7b98e";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(baseX + 1, headY + 11);
  ctx.lineTo(baseX + 1, headY + 29);
  ctx.stroke();
  ctx.fillStyle = "#f3c9a1";
  ctx.beginPath();
  ctx.arc(baseX + 1, headY, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(baseX + 1, headY - 2, 16, Math.PI * 1.08, Math.PI * 1.94);
  ctx.stroke();

  const targetX = run.ball.inFlight ? 214 : BALL_START.x - 6;
  const targetY = run.ball.inFlight
    ? BALL_START.y - 46 - kick * 34
    : ballY;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(baseX + 17, hipY - 78);
  ctx.quadraticCurveTo(
    baseX + 40,
    run.ball.inFlight ? hipY - 118 : ballY + 6,
    targetX,
    targetY,
  );
  ctx.moveTo(baseX - 12, hipY - 76);
  ctx.quadraticCurveTo(baseX + 16, ballY + 20, targetX - 8, targetY + 8);
  ctx.stroke();

  ctx.fillStyle = "#fcd9b6";
  ctx.beginPath();
  ctx.arc(targetX, targetY, 6, 0, Math.PI * 2);
  ctx.fill();
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  run: Run,
  t: number,
  accent: string,
) {
  const ball = run.ball;
  const ready = !ball.inFlight;
  const y = ball.y + (ready ? Math.sin(t * 2.4) * 2 : 0);
  const r = BALL_R;

  ball.trail.forEach((point, index) => {
    const ratio = index / Math.max(1, ball.trail.length);
    ctx.beginPath();
    ctx.globalAlpha = ratio * 0.28;
    ctx.fillStyle = accent;
    ctx.arc(point.x, point.y, r * (0.35 + ratio * 0.45), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.translate(ball.x, y);
  ctx.rotate(ball.rotation);
  ctx.shadowColor = "rgba(249, 115, 22, 0.55)";
  ctx.shadowBlur = 18;

  const leather = ctx.createRadialGradient(-r * 0.36, -r * 0.42, r * 0.12, 0, 0, r);
  leather.addColorStop(0, "#fdba74");
  leather.addColorStop(0.42, "#f97316");
  leather.addColorStop(0.82, "#c2410c");
  leather.addColorStop(1, "#7c2d12");
  ctx.fillStyle = leather;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = "rgba(67, 20, 7, 0.82)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-r, 0);
  ctx.lineTo(r, 0);
  ctx.moveTo(0, -r);
  ctx.lineTo(0, r);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.52, r, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, r, r * 0.52, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = "rgba(124, 45, 18, 0.9)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, r - 0.7, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = 0.55;
  ctx.fillStyle = "#fff7ed";
  ctx.beginPath();
  ctx.ellipse(-r * 0.36, -r * 0.42, r * 0.22, r * 0.14, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawAim(
  ctx: CanvasRenderingContext2D,
  run: Run,
  drag: Drag,
  accent: string,
  accent2: string,
) {
  const aim = aimFromDrag(drag);
  if (!aim) return;
  const ball = run.ball;
  const speed = shotSpeed(aim.power);
  let px = ball.x;
  let py = ball.y;
  let vx = aim.dx * speed;
  let vy = aim.dy * speed;
  const step = 0.03;

  ctx.save();
  for (let index = 0; index < 52; index += 1) {
    vy += GRAVITY * step;
    px += vx * step;
    py += vy * step;
    if (py > FLOOR_Y - BALL_R || px < 0 || px > WORLD_W) break;
    if (index % 2 === 0) {
      ctx.globalAlpha = 0.62 * (1 - index / 58) + 0.08;
      ctx.fillStyle = accent2;
      ctx.beginPath();
      ctx.arc(px, py, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  const arcRadius = BALL_R + 10;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, arcRadius, -Math.PI / 2, Math.PI * 1.5);
  ctx.stroke();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(
    ball.x,
    ball.y,
    arcRadius,
    -Math.PI / 2,
    -Math.PI / 2 + Math.PI * 2 * aim.power,
  );
  ctx.stroke();

  ctx.fillStyle = "rgba(255, 247, 237, 0.9)";
  ctx.font = "800 11px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(`${Math.round(aim.power * 100)}%`, ball.x, ball.y - arcRadius - 6);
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
    ctx.arc(particle.x, particle.y, particle.size * (0.4 + ratio), 0, Math.PI * 2);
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
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
    ctx.shadowBlur = 8;
    ctx.fillText(item.text, item.x, item.y);
    ctx.restore();
  });
}

/* -------------------------------------------------------------------------- */
/*  组件                                                                      */
/* -------------------------------------------------------------------------- */

export function BasketballGame({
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
  const [power, setPower] = useState(0);
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );
  const [flash, setFlash] = useState<Flash | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const dprRef = useRef(1);
  const layoutRef = useRef<Layout>({ scale: 1, ox: 0, oy: 0 });
  const dragRef = useRef<Drag | null>(null);
  const reportedRef = useRef(false);
  const hudClockRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);

  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;
  const serverBestRef = useRef(serverBest);
  serverBestRef.current = serverBest;
  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;

  const accent = game.accent || "#f97316";
  const accent2 = game.accent2 || "#facc15";
  const accentRef = useRef({ accent, accent2 });
  accentRef.current = { accent, accent2 };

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
  const clockMs =
    ui.remainingMs <= 0 ? 0 : Math.ceil(ui.remainingMs / 1000) * 1000;
  const lowTime = ui.phase === "playing" && ui.remainingMs <= 10_000;
  const hitRate =
    ui.attempts > 0 ? Math.round((ui.made / ui.attempts) * 100) : 0;

  const publish = useCallback((patch: Partial<Ui> = {}) => {
    const run = runRef.current;
    setUi((previous) => ({
      ...previous,
      phase: run.phase,
      score: run.score,
      streak: run.streak,
      bestCombo: run.bestCombo,
      made: run.made,
      attempts: run.attempts,
      remainingMs:
        run.phase === "playing"
          ? Math.max(0, RUN_MS - (performance.now() - run.startedAt))
          : previous.remainingMs,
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

  const finishRun = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "playing") return;
    run.phase = "over";
    dragRef.current = null;
    setPower(0);
    setFlash(null);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }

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
      remainingMs: 0,
      streak: run.streak,
      bestCombo: run.bestCombo,
      made: run.made,
      attempts: run.attempts,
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
      durationMs: RUN_MS,
      detail: `60 秒 · 命中 ${run.made}/${run.attempts} · 最高连击 x${run.bestCombo}`,
    });
    props.onNotice(
      newBest
        ? `新纪录！${finalScore} 分 · 命中 ${run.made}/${run.attempts}`
        : `本局 ${finalScore} 分 · 命中 ${run.made}/${run.attempts} · 最高连击 x${run.bestCombo}`,
    );
  }, []);

  const scoreShot = useCallback(
    (run: Run, now: number, rimY: number) => {
      const ball = run.ball;
      ball.scored = true;
      ball.resetAt = now + 640;
      run.streak += 1;
      run.bestCombo = Math.max(run.bestCombo, run.streak);
      const bonus = Math.min(5, run.streak - 1);
      const points = 2 + bonus;
      run.score += points;
      run.made += 1;
      run.netPulse = 1;
      spawnScoreFx(run, rimY, points, run.streak);
      publish({
        score: run.score,
        streak: run.streak,
        bestCombo: run.bestCombo,
        made: run.made,
      });
      showFlash(
        run.streak >= 3
          ? `+${points} · 连击 x${run.streak}`
          : `+${points} · 空心入网`,
        run.streak >= 3 ? "hot" : "make",
      );
    },
    [publish, showFlash],
  );

  const start = useCallback(() => {
    const next = createRun("playing");
    next.startedAt = performance.now();
    runRef.current = next;
    dragRef.current = null;
    reportedRef.current = false;
    hudClockRef.current = 0;
    setPower(0);
    setFlash(null);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setUi({
      phase: "playing",
      score: 0,
      remainingMs: RUN_MS,
      streak: 0,
      bestCombo: 0,
      made: 0,
      attempts: 0,
      newBest: false,
    });
  }, []);

  const updateRun = useCallback(
    (dt: number, now: number) => {
      const run = runRef.current;
      const t = now / 1000;

      if (run.phase === "playing") {
        const remaining = Math.max(0, RUN_MS - (now - run.startedAt));
        if (remaining <= 0) {
          finishRun();
          return;
        }
        if (now - hudClockRef.current >= 120) {
          hudClockRef.current = now;
          publish({ remainingMs: remaining });
        }

        const ball = run.ball;
        if (ball.inFlight) {
          const prevX = ball.x;
          const prevY = ball.y;
          ball.vy += GRAVITY * dt;
          ball.x += ball.vx * dt;
          ball.y += ball.vy * dt;
          ball.rotation += ball.vx * dt * 0.015;
          ball.trail.push({ x: ball.x, y: ball.y });
          if (ball.trail.length > 22) ball.trail.shift();

          const rimY = hoopYAt(t, run.score);
          const boardTop = rimY - 150;
          const boardBottom = rimY + 44;

          if (
            !ball.scored &&
            prevY <= rimY &&
            ball.y > rimY &&
            ball.vy > 0 &&
            Math.abs(ball.x - HOOP_CX) <= SCORE_HALF
          ) {
            scoreShot(run, now, rimY);
          }

          if (!ball.scored) {
            const boardFront = BOARD_X;
            if (
              ball.x + BALL_R >= boardFront &&
              prevX + BALL_R <= boardFront + 14 &&
              ball.y > boardTop - BALL_R &&
              ball.y < boardBottom + BALL_R &&
              ball.vx > 0
            ) {
              ball.x = boardFront - BALL_R;
              ball.vx = -Math.abs(ball.vx) * 0.6;
              ball.vy *= 0.94;
              spawnImpact(run, ball.x, ball.y, "#bae6fd", 9);
            }

            collideRim(ball, HOOP_CX - RIM_HALF, rimY);
            collideRim(ball, HOOP_CX + RIM_HALF, rimY);

            const defender = defenderAt(t);
            const handDx = ball.x - defender.x;
            const handDy = ball.y - defender.handY;
            if (
              Math.hypot(handDx, handDy) < BALL_R + 24 &&
              ball.vy < 260
            ) {
              const distance = Math.max(0.001, Math.hypot(handDx, handDy));
              const nx = handDx / distance;
              const ny = handDy / distance;
              ball.x = defender.x + nx * (BALL_R + 24);
              ball.y = defender.handY + ny * (BALL_R + 24);
              ball.vx = ball.vx * 0.55 - nx * 120;
              ball.vy = -Math.abs(ball.vy) * 0.45;
              spawnImpact(run, ball.x, ball.y, "#5eead4", 10);
            }
          }

          if (ball.y + BALL_R >= FLOOR_Y) {
            ball.y = FLOOR_Y - BALL_R;
            if (ball.vy > 45) {
              ball.vy = -ball.vy * 0.46;
              ball.vx *= 0.84;
            } else {
              ball.vy = 0;
              ball.vx *= 0.9;
            }
            if (ball.resetAt === 0) {
              ball.resetAt = now + (ball.scored ? 380 : 430);
            }
          }
          if (ball.x - BALL_R < 0) {
            ball.x = BALL_R;
            ball.vx = Math.abs(ball.vx) * 0.55;
          }
          if (ball.y - BALL_R < 0) {
            ball.y = BALL_R;
            ball.vy = Math.abs(ball.vy) * 0.4;
          }
          if (
            ball.x - BALL_R > WORLD_W ||
            ball.y - BALL_R > WORLD_H
          ) {
            if (ball.resetAt === 0) ball.resetAt = now + 120;
          }
          if (now - ball.flightStartedAt > 3400 && ball.resetAt === 0) {
            ball.resetAt = now + 120;
          }

          if (ball.resetAt > 0 && now >= ball.resetAt) {
            if (!ball.scored) {
              const hadCombo = run.streak > 0;
              run.streak = 0;
              publish({ streak: 0 });
              showFlash(
                hadCombo ? "偏出 · 连击中断" : "偏出 · 再试一次",
                "miss",
              );
            }
            run.ball = createBall();
          }
        }
      }

      if (run.phase !== "ready") {
        updateFx(run, dt);
        run.netPulse = Math.max(0, run.netPulse - dt * 2.6);
        run.shooterKick = Math.max(0, run.shooterKick - dt * 2.4);
      }
    },
    [finishRun, publish, scoreShot, showFlash],
  );

  const draw = useCallback((now: number) => {
    const ctx = ctxRef.current;
    const { w, h } = sizeRef.current;
    if (!ctx || w < 2 || h < 2) return;

    const dpr = dprRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const page = ctx.createLinearGradient(0, 0, 0, h);
    page.addColorStop(0, "#050a14");
    page.addColorStop(1, "#02050a");
    ctx.fillStyle = page;
    ctx.fillRect(0, 0, w, h);

    const scale = Math.min(w / WORLD_W, h / WORLD_H);
    const ox = (w - WORLD_W * scale) / 2;
    const oy = (h - WORLD_H * scale) / 2;
    layoutRef.current = { scale, ox, oy };

    const run = runRef.current;
    const t = now / 1000;
    const rimY = hoopYAt(t, run.score);
    const palette = accentRef.current;

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    drawArena(ctx, t);
    drawCourt(ctx);
    drawHoop(ctx, rimY, t, run.netPulse, palette.accent);
    drawDefender(ctx, t);
    drawShooter(ctx, run, t, palette.accent);

    if (run.phase === "playing" && dragRef.current && !run.ball.inFlight) {
      drawAim(ctx, run, dragRef.current, palette.accent, palette.accent2);
    }

    drawBall(ctx, run, t, palette.accent);
    drawFx(ctx, run);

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
      const key = event.key.toLowerCase();
      if (key === "r") {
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
      x: (event.clientX - rect.left - layout.ox) / layout.scale,
      y: (event.clientY - rect.top - layout.oy) / layout.scale,
    };
  };

  const releaseCapture = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  };

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const run = runRef.current;
    if (run.phase !== "playing" || run.ball.inFlight) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = pointerWorld(event);
    if (!point) return;
    event.preventDefault();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      x: point.x,
      y: point.y,
    };
    setPower(0);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 少数 WebView 不支持捕获，松手时仍会收到 pointerup。
    }
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const run = runRef.current;
    if (run.phase !== "playing" || run.ball.inFlight) return;
    const point = pointerWorld(event);
    if (!point) return;
    event.preventDefault();
    drag.x = point.x;
    drag.y = point.y;
    const aim = aimFromDrag(drag);
    setPower(aim ? Math.round(aim.power * 100) : 0);
  };

  const launchShot = useCallback(
    (now: number) => {
      const run = runRef.current;
      const drag = dragRef.current;
      if (!drag || run.phase !== "playing" || run.ball.inFlight) return;
      const aim = aimFromDrag(drag);
      dragRef.current = null;
      setPower(0);
      if (!aim || aim.power < MIN_POWER) return;

      const speed = shotSpeed(aim.power);
      const ball = run.ball;
      ball.vx = aim.dx * speed;
      ball.vy = aim.dy * speed;
      ball.inFlight = true;
      ball.scored = false;
      ball.flightStartedAt = now;
      ball.resetAt = 0;
      ball.trail = [];
      ball.rotation = 0;
      run.attempts += 1;
      run.shooterKick = 1;
      publish({ attempts: run.attempts });
    },
    [publish],
  );

  const handlePointerEnd = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      launchShot(performance.now());
    }
    releaseCapture(event);
  };

  const handlePointerCancel = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setPower(0);
    releaseCapture(event);
  };

  return (
    <div
      className={`s2-game s2-basketball s2-phase-${ui.phase}${
        lowTime ? " s2-low-time" : ""
      }`}
      data-testid="basketball-game"
      style={accentStyle}
    >
      <header className="s2-topline">
        <div className="s2-brand">
          <span className="s2-brand-mark" aria-hidden="true">
            🏀
          </span>
          <span className="s2-brand-copy">
            <small className="s2-eyebrow">NEON COURT · 60 SECOND RUN</small>
            <b className="s2-title">{game.name || "投篮"}</b>
          </span>
        </div>
        <div className="s2-top-actions">
          <span className="s2-chip">60 秒 · 限时挑战</span>
          <button
            type="button"
            className="s2-icon-btn"
            data-testid="basketball-restart"
            onClick={start}
            aria-label="重新开始投篮比赛"
            title="重新开始 (R)"
          >
            <Icon name="refresh" size={17} />
          </button>
        </div>
      </header>

      <div className="s2-hud">
        <div className="s2-stat s2-stat-score">
          <small>得分</small>
          <b data-testid="basketball-score">{ui.score}</b>
        </div>
        <div className={`s2-stat s2-stat-time${lowTime ? " s2-low-time" : ""}`}>
          <small>剩余时间</small>
          <b role="timer" aria-label={`剩余 ${formatClock(clockMs)}`}>
            {formatClock(clockMs)}
          </b>
        </div>
        <div className="s2-stat">
          <small>连击</small>
          <b>{ui.streak > 0 ? `x${ui.streak}` : "—"}</b>
        </div>
        <div className="s2-stat s2-stat-best">
          <small>最高分</small>
          <b>{best}</b>
        </div>
      </div>

      <div className="s2-stage s2-basket-stage">
        <canvas
          ref={canvasRef}
          className="s2-canvas"
          data-testid="basketball-canvas"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
        />

        <div className="s2-stage-badge" aria-hidden="true">
          <i />
          NEON COURT · 60s
        </div>
        <div className="s2-stage-note" aria-hidden="true">
          {ui.phase === "over"
            ? "FULL TIME"
            : ui.phase === "ready"
              ? "READY"
              : `命中 ${ui.made}/${ui.attempts}`}
        </div>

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
            aria-labelledby="s2-basket-start-title"
          >
            <div className="s2-card">
              <span className="s2-emblem" aria-hidden="true">
                🏀
              </span>
              <small className="s2-kicker">NEON COURT / TIP-OFF</small>
              <h2 id="s2-basket-start-title" className="s2-overlay-title">
                霓虹街球 · 60 秒
              </h2>
              <p className="s2-overlay-copy">
                在球场上按住并朝反方向拖动蓄力，松手投篮。篮板可以打板，
                篮筐会上下移动，防守人也会伸手干扰，连续命中会累积连击加分。
              </p>
              <div className="s2-rules">
                <span>
                  <b>60 秒</b>
                  <small>限时投篮</small>
                </span>
                <span>
                  <b>+2 起</b>
                  <small>连击 +1 / 档</small>
                </span>
                <span>
                  <b>会移动</b>
                  <small>篮筐与防守</small>
                </span>
              </div>
              <button
                type="button"
                className="s2-btn s2-primary"
                data-testid="basketball-start"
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
            data-testid="basketball-result"
            role="dialog"
            aria-modal="true"
            aria-labelledby="s2-basket-result-title"
          >
            <div className="s2-card">
              <span className="s2-emblem" aria-hidden="true">
                🏆
              </span>
              <small className="s2-kicker">FULL TIME · NEON COURT</small>
              <h2 id="s2-basket-result-title" className="s2-overlay-title">
                本场结束
              </h2>
              {ui.newBest ? (
                <span className="s2-record">NEW RECORD · 新纪录</span>
              ) : null}
              <div className="s2-overlay-stats">
                <span>
                  <small>得分</small>
                  <b>{ui.score}</b>
                </span>
                <span>
                  <small>命中</small>
                  <b>
                    {ui.made}/{ui.attempts}
                  </b>
                </span>
                <span>
                  <small>命中率</small>
                  <b>{hitRate}%</b>
                </span>
                <span>
                  <small>最高连击</small>
                  <b>x{ui.bestCombo}</b>
                </span>
              </div>
              <p className="s2-overlay-copy">
                60 秒内命中 {ui.made} 球，最高连击 x{ui.bestCombo}，
                本局拿到 {ui.score} 分。
              </p>
              <div className="s2-overlay-actions">
                <button
                  type="button"
                  className="s2-btn s2-primary"
                  data-testid="basketball-again"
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

      <div className="s2-strip">
        <div className="s2-meter-wrap">
          <div className="s2-meter-head">
            <span>
              <Icon name="flag" size={12} />
              投篮力度
            </span>
            <small>{ui.phase === "playing" ? `${power}%` : "等待开球"}</small>
          </div>
          <div
            className="s2-meter"
            role="progressbar"
            aria-label="投篮力度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={power}
          >
            <i className="s2-meter-fill" style={{ width: `${power}%` }} />
          </div>
        </div>
        <span className="s2-strip-hint">
          {ui.phase === "playing"
            ? ui.streak >= 2
              ? `连击 x${ui.streak}`
              : "反向拖拽 · 松手"
            : "60 秒挑战"}
        </span>
      </div>

      <footer className="s2-foot">
        <span>
          <Icon name="help" size={13} />
          按住球场反向拖 · 松手投篮
        </span>
        <span className="s2-foot-desktop">
          篮筐会移动 · 连击最多 +5 · <kbd>R</kbd> 重开
        </span>
      </footer>
    </div>
  );
}
