import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./runner.css";

/* ============================================================
   过马路 · Crossy
   - 俯视一格一格往前跳：草地 / 公路 / 河流 / 铁轨 四种地形；
   - 公路看车流、河流踩木头、铁轨躲火车，被撞或落水结束；
   - 分数 = 最远格数，画面随最远格数平滑上移；
   - 全部画面用 Canvas 画，坐标以格为单位，格子随画布自适应。
   ============================================================ */

type Phase = "ready" | "playing" | "over";
type Dir = "forward" | "left" | "right";
type RowKind = "grass" | "road" | "river" | "rail";

type Car = {
  x: number;
  len: number;
  speed: number;
  dir: 1 | -1;
  color: string;
  truck: boolean;
};

type Log = {
  x: number;
  w: number;
  speed: number;
  dir: 1 | -1;
  tone: number;
};

type Train = {
  x: number;
  len: number;
  speed: number;
  dir: 1 | -1;
  warn: number;
};

type Row = {
  index: number;
  kind: RowKind;
  cars: Car[];
  logs: Log[];
  train: Train | null;
  trainTimer: number;
  tufts: number[];
  flowers: number[];
};

type Player = {
  row: number;
  x: number;
  fromRow: number;
  fromX: number;
  t: number;
  hopping: boolean;
  pending: Dir | null;
  face: 1 | -1;
  squash: number;
};

type Run = {
  phase: Phase;
  rows: Map<number, Row>;
  generated: number;
  player: Player;
  cam: number;
  score: number;
  time: number;
  cause: string;
  durationMs: number;
  startedAt: number;
  deathAt: number;
  shake: number;
  flash: number;
};

type View = {
  w: number;
  h: number;
  cell: number;
  left: number;
  fieldW: number;
  visibleRows: number;
  anchorRows: number;
};

type Snap = {
  phase: Phase;
  score: number;
  cause: string;
  durationMs: number;
  newBest: boolean;
};

const COLS = 9;
const HOP_SECONDS = 0.155;
const START_COL = 4;
const ANCHOR_ROWS = 3.4;
const MAX_ROWS_AHEAD = 26;

const CAR_COLORS = [
  "#ff6b6b",
  "#ffd166",
  "#4ecdc4",
  "#5c7cfa",
  "#f783ac",
  "#ffa94d",
  "#a9e34b",
];

const DEFAULT_VIEW: View = {
  w: 360,
  h: 420,
  cell: 38,
  left: 9,
  fieldW: 342,
  visibleRows: 11,
  anchorRows: ANCHOR_ROWS,
};

const BEST_KEY_PREFIX = "paopao.crossy.best.v1";

/* ---------- 小工具 ---------- */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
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

function computeView(width: number, height: number): View {
  const cell = clamp(Math.min(width / COLS, height / 10.6), 18, 76);
  const fieldW = cell * COLS;
  return {
    w: width,
    h: height,
    cell,
    left: (width - fieldW) / 2,
    fieldW,
    visibleRows: height / Math.max(cell, 1),
    anchorRows: ANCHOR_ROWS,
  };
}

/* ---------- 最高分 ---------- */

function bestKey(gameId: string, variant: string, userId: string): string {
  return `${BEST_KEY_PREFIX}.${gameId}.${variant}.${userId}`;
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

function writeStoredBest(key: string, value: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.floor(value))));
  } catch {
    // 隐私模式 / 配额满时静默失败。
  }
}

/* ---------- 关卡生成 ---------- */

function rowKindFor(index: number, previous: RowKind): RowKind {
  if (index <= 1) return "grass";
  // 前几行固定安排，保证一局里一定能遇到三种以上的地形。
  if (index === 2) return "road";
  if (index === 3 || index === 5 || index === 7 || index === 9 || index === 11 || index === 13) {
    return "grass";
  }
  if (index === 4 || index === 10) return "river";
  if (index === 6 || index === 12) return "rail";
  if (index === 8) return "road";
  if (previous === "river" || previous === "rail") return "grass";
  const roll = Math.random();
  if (roll < 0.3) return "grass";
  if (roll < 0.7) return "road";
  if (roll < 0.86) return "river";
  return "rail";
}

function makeRow(index: number, kind: RowKind): Row {
  const row: Row = {
    index,
    kind,
    cars: [],
    logs: [],
    train: null,
    trainTimer: 0,
    tufts: [],
    flowers: [],
  };

  if (kind === "grass") {
    for (let i = 0; i < 5; i += 1) row.tufts.push(rand(0.15, COLS - 0.15));
    for (let i = 0; i < 4; i += 1) row.flowers.push(rand(0.2, COLS - 0.2));
    return row;
  }

  if (kind === "road") {
    const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    const speed = rand(1.05, 2.5);
    const count = speed > 1.95 ? 2 : 3;
    let cursor = -rand(0.5, 4);
    for (let i = 0; i < count; i += 1) {
      const truck = Math.random() < 0.16;
      const len = truck ? rand(2.2, 2.8) : rand(1.5, 2.1);
      row.cars.push({
        x: cursor,
        len,
        speed,
        dir,
        color: pick(CAR_COLORS),
        truck,
      });
      cursor += len + rand(1.8, 4.2);
    }
    return row;
  }

  if (kind === "river") {
    const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    const speed = rand(0.42, 1.15);
    let cursor = -rand(0.4, 3);
    for (let i = 0; i < 3; i += 1) {
      const w = rand(2.8, 3.8);
      row.logs.push({
        x: cursor,
        w,
        speed,
        dir,
        tone: Math.floor(Math.random() * 3),
      });
      cursor += w + rand(0.8, 2.1);
    }
    return row;
  }

  row.trainTimer = rand(1.4, 3.1);
  return row;
}

function getRow(run: Run, index: number): Row {
  const existing = run.rows.get(index);
  if (existing) return existing;
  const previous = run.rows.get(index - 1)?.kind ?? "grass";
  const kind = index <= 1 ? "grass" : rowKindFor(index, previous);
  const row = makeRow(index, kind);
  run.rows.set(index, row);
  if (index > run.generated) run.generated = index;
  return row;
}

function ensureRows(run: Run, until: number): void {
  const target = Math.min(until, run.generated + 40);
  for (let index = run.generated + 1; index <= target; index += 1) {
    getRow(run, index);
  }
}

function createRun(): Run {
  const rows = new Map<number, Row>();
  for (let index = -5; index <= 0; index += 1) {
    rows.set(index, makeRow(index, "grass"));
  }
  return {
    phase: "ready",
    rows,
    generated: 0,
    player: {
      row: 0,
      x: START_COL,
      fromRow: 0,
      fromX: START_COL,
      t: 1,
      hopping: false,
      pending: null,
      face: 1,
      squash: 0,
    },
    cam: 0,
    score: 0,
    time: 0,
    cause: "",
    durationMs: 0,
    startedAt: 0,
    deathAt: 0,
    shake: 0,
    flash: 0,
  };
}

/* ---------- 车流 / 木头 / 火车 ---------- */

function updateRow(row: Row, dt: number): void {
  if (row.kind === "road" && row.cars.length > 0) {
    const dir = row.cars[0].dir;
    for (const car of row.cars) car.x += car.speed * dir * dt;
    for (const car of row.cars) {
      if (dir > 0 && car.x > COLS + 0.6) {
        const leftMost = Math.min(...row.cars.map((item) => item.x));
        car.x = leftMost - car.len - rand(2.4, 4.4);
      } else if (dir < 0 && car.x + car.len < -0.6) {
        const rightMost = Math.max(
          ...row.cars.map((item) => item.x + item.len),
        );
        car.x = rightMost + rand(2.4, 4.4);
      }
    }
    return;
  }

  if (row.kind === "river" && row.logs.length > 0) {
    const dir = row.logs[0].dir;
    for (const log of row.logs) log.x += log.speed * dir * dt;
    for (const log of row.logs) {
      if (dir > 0 && log.x > COLS + 0.4) {
        const leftMost = Math.min(...row.logs.map((item) => item.x));
        log.x = leftMost - log.w - rand(0.9, 2.0);
      } else if (dir < 0 && log.x + log.w < -0.4) {
        const rightMost = Math.max(
          ...row.logs.map((item) => item.x + item.w),
        );
        log.x = rightMost + rand(0.9, 2.0);
      }
    }
    return;
  }

  if (row.kind === "rail") {
    const train = row.train;
    if (train) {
      if (train.warn > 0) {
        train.warn -= dt;
        return;
      }
      train.x += train.speed * train.dir * dt;
      if (train.dir > 0 && train.x > COLS + 1.5) {
        row.train = null;
        row.trainTimer = rand(2.2, 4.2);
      } else if (train.dir < 0 && train.x + train.len < -1.5) {
        row.train = null;
        row.trainTimer = rand(2.2, 4.2);
      }
      return;
    }
    row.trainTimer -= dt;
    if (row.trainTimer <= 0) {
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const len = rand(3.6, 4.8);
      row.train = {
        x: dir > 0 ? -len - 0.4 : COLS + 0.4,
        len,
        speed: rand(6.4, 8.6),
        dir,
        warn: rand(0.9, 1.25),
      };
    }
  }
}

function logUnder(row: Row, x: number): Log | null {
  for (const log of row.logs) {
    if (x + 0.16 > log.x && x - 0.16 < log.x + log.w) return log;
  }
  return null;
}

function carHits(row: Row, x: number): boolean {
  for (const car of row.cars) {
    if (x + 0.3 > car.x && x - 0.3 < car.x + car.len) return true;
  }
  return false;
}

function trainHits(row: Row, x: number): boolean {
  const train = row.train;
  if (!train || train.warn > 0) return false;
  return x + 0.3 > train.x && x - 0.3 < train.x + train.len;
}

function beginMove(run: Run, dir: Dir): void {
  const p = run.player;
  if (run.phase !== "playing") return;
  if (p.hopping) {
    p.pending = dir;
    return;
  }
  p.fromRow = p.row;
  p.fromX = p.x;
  p.t = 0;
  p.hopping = true;
  if (dir === "forward") {
    p.row += 1;
  } else if (dir === "left") {
    p.x = clamp(p.x - 1, 0.35, COLS - 0.35);
    p.face = -1;
  } else {
    p.x = clamp(p.x + 1, 0.35, COLS - 0.35);
    p.face = 1;
  }
  ensureRows(run, p.row + MAX_ROWS_AHEAD);
}

/* ---------- 绘制 ---------- */

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  view: View,
  run: Run,
  now: number,
): void {
  const width = view.w;
  const height = view.h;
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, "#2d6b45");
  bg.addColorStop(0.5, "#235437");
  bg.addColorStop(1, "#183c26");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // 两侧的树篱，给窄屏一点纵深，也挡住格子外的空白。
  const margin = view.left;
  if (margin > 3) {
    for (let y = -20; y < height + 30; y += 46) {
      const wobble = Math.sin((y + now * 0.012) * 0.05) * 3;
      for (const side of [0, 1]) {
        const cx = side === 0 ? margin * 0.5 + wobble : width - margin * 0.5 - wobble;
        ctx.fillStyle = side === 0 ? "rgba(19, 55, 35, 0.55)" : "rgba(12, 42, 27, 0.5)";
        ctx.beginPath();
        ctx.arc(cx, y, Math.max(14, margin * 0.62), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
        ctx.beginPath();
        ctx.arc(cx - margin * 0.16, y - margin * 0.2, Math.max(5, margin * 0.18), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function drawGrassRow(
  ctx: CanvasRenderingContext2D,
  view: View,
  row: Row,
  y: number,
): void {
  const { left, fieldW, cell } = view;
  ctx.fillStyle = row.index % 2 === 0 ? "#7ccc61" : "#74c25a";
  ctx.fillRect(left, y, fieldW, cell + 1);
  ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
  ctx.fillRect(left, y, fieldW, Math.max(1, cell * 0.06));
  ctx.fillStyle = "rgba(30, 80, 35, 0.12)";
  ctx.fillRect(left, y + cell * 0.94, fieldW, Math.max(1, cell * 0.06));

  // 草丛和野花，纯装饰，不影响走位。
  ctx.strokeStyle = "rgba(43, 106, 46, 0.5)";
  ctx.lineWidth = Math.max(1, cell * 0.035);
  ctx.lineCap = "round";
  for (let i = 0; i < row.tufts.length; i += 1) {
    const tx = left + row.tufts[i] * cell;
    if (tx < left + 4 || tx > left + fieldW - 4) continue;
    const ty = y + cell * (0.48 + (i % 3) * 0.13);
    ctx.beginPath();
    ctx.moveTo(tx - cell * 0.08, ty);
    ctx.quadraticCurveTo(tx - cell * 0.12, ty - cell * 0.14, tx - cell * 0.05, ty - cell * 0.18);
    ctx.moveTo(tx + cell * 0.02, ty);
    ctx.quadraticCurveTo(tx + cell * 0.04, ty - cell * 0.16, tx + cell * 0.1, ty - cell * 0.2);
    ctx.stroke();
  }

  for (let i = 0; i < row.flowers.length; i += 1) {
    const fx = left + row.flowers[i] * cell;
    if (fx < left + 5 || fx > left + fieldW - 5) continue;
    const fy = y + cell * (0.3 + ((i * 7) % 5) * 0.1);
    ctx.fillStyle = i % 3 === 0 ? "#fff3bf" : i % 3 === 1 ? "#ffd6e0" : "#d0ebff";
    for (let petal = 0; petal < 4; petal += 1) {
      const angle = (petal * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(
        fx + Math.cos(angle) * cell * 0.045,
        fy + Math.sin(angle) * cell * 0.045,
        Math.max(1.1, cell * 0.035),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.fillStyle = "#f2a93b";
    ctx.beginPath();
    ctx.arc(fx, fy, Math.max(0.8, cell * 0.022), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawRoadRow(
  ctx: CanvasRenderingContext2D,
  view: View,
  row: Row,
  y: number,
): void {
  const { left, fieldW, cell } = view;
  ctx.fillStyle = row.index % 4 === 0 ? "#414652" : "#3c414c";
  ctx.fillRect(left, y, fieldW, cell + 1);

  // 上沿的分道虚线 + 下沿的路肩。
  ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
  const dash = cell * 0.34;
  const gap = cell * 0.26;
  for (let x = left + gap; x < left + fieldW; x += dash + gap) {
    ctx.fillRect(x, y + 1.5, dash, Math.max(1.4, cell * 0.045));
  }
  ctx.fillStyle = "rgba(190, 200, 210, 0.34)";
  ctx.fillRect(left, y + cell - Math.max(1.5, cell * 0.05), fieldW, Math.max(1.5, cell * 0.05));
  ctx.fillStyle = "rgba(0, 0, 0, 0.1)";
  ctx.fillRect(left, y + cell * 0.5, fieldW, cell * 0.1);
}

function drawRiverRow(
  ctx: CanvasRenderingContext2D,
  view: View,
  row: Row,
  y: number,
  now: number,
): void {
  const { left, fieldW, cell } = view;
  const water = ctx.createLinearGradient(0, y, 0, y + cell);
  water.addColorStop(0, "#4fb2df");
  water.addColorStop(0.5, "#3b9bd0");
  water.addColorStop(1, "#2f80b8");
  ctx.fillStyle = water;
  ctx.fillRect(left, y, fieldW, cell + 1);

  ctx.fillStyle = "rgba(18, 66, 96, 0.32)";
  ctx.fillRect(left, y, fieldW, Math.max(2, cell * 0.08));
  ctx.fillRect(left, y + cell - Math.max(2, cell * 0.07), fieldW, Math.max(2, cell * 0.07));

  ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
  ctx.lineWidth = Math.max(1, cell * 0.03);
  ctx.lineCap = "round";
  for (let line = 0; line < 3; line += 1) {
    const baseY = y + cell * (0.28 + line * 0.24);
    const drift = (now * 0.00022 + row.index * 0.17 + line * 0.31) % 1;
    for (let x = left - cell; x < left + fieldW + cell; x += cell * 0.9) {
      const waveX = x + drift * cell * 0.9;
      ctx.beginPath();
      ctx.moveTo(waveX, baseY);
      ctx.quadraticCurveTo(
        waveX + cell * 0.13,
        baseY - cell * 0.09,
        waveX + cell * 0.26,
        baseY,
      );
      ctx.stroke();
    }
  }
}

function drawRailRow(
  ctx: CanvasRenderingContext2D,
  view: View,
  row: Row,
  y: number,
  now: number,
): void {
  const { left, fieldW, cell } = view;
  ctx.fillStyle = "#6c6053";
  ctx.fillRect(left, y, fieldW, cell + 1);

  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.fillRect(left, y, fieldW, cell * 0.2);

  // 枕木
  ctx.fillStyle = "rgba(66, 50, 38, 0.64)";
  const step = Math.max(10, cell * 0.42);
  for (let x = left - step; x < left + fieldW + step; x += step) {
    ctx.fillRect(x, y + cell * 0.16, Math.max(3, step * 0.36), cell * 0.68);
  }

  // 两根钢轨
  for (const offset of [0.34, 0.68]) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
    ctx.fillRect(left, y + cell * offset + 1, fieldW, Math.max(2.2, cell * 0.05));
    ctx.fillStyle = "#dfe6ec";
    ctx.fillRect(left, y + cell * offset - Math.max(1.4, cell * 0.03), fieldW, Math.max(1.8, cell * 0.04));
  }

  // 预警灯
  const train = row.train;
  if (train && train.warn > 0) {
    const blink = Math.sin(now * 0.02) > -0.15;
    for (const side of [0, 1]) {
      const lx = side === 0 ? left + cell * 0.36 : left + fieldW - cell * 0.36;
      const ly = y + cell * 0.5;
      ctx.fillStyle = blink ? "rgba(255, 88, 74, 0.95)" : "rgba(255, 88, 74, 0.24)";
      ctx.beginPath();
      ctx.arc(lx, ly, Math.max(3, cell * 0.11), 0, Math.PI * 2);
      ctx.fill();
      if (blink) {
        const glow = ctx.createRadialGradient(lx, ly, 1, lx, ly, cell * 0.55);
        glow.addColorStop(0, "rgba(255, 96, 74, 0.55)");
        glow.addColorStop(1, "rgba(255, 96, 74, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lx, ly, cell * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  car: Car,
): void {
  const dir = car.dir;
  ctx.save();
  ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
  roundRect(ctx, x + 2, y + h * 0.22, w, h, h * 0.28);
  ctx.fill();

  // 轮子
  ctx.fillStyle = "#1f2126";
  const wheelW = Math.max(3, w * 0.16);
  for (const wx of [x + w * 0.16, x + w * 0.7]) {
    roundRect(ctx, wx, y - 1.5, wheelW, 3, 1.5);
    ctx.fill();
    roundRect(ctx, wx, y + h - 1.5, wheelW, 3, 1.5);
    ctx.fill();
  }

  const body = ctx.createLinearGradient(0, y, 0, y + h);
  body.addColorStop(0, car.color);
  body.addColorStop(0.55, car.color);
  body.addColorStop(1, "rgba(20, 24, 30, 0.42)");
  ctx.fillStyle = body;
  roundRect(ctx, x, y, w, h, h * 0.26);
  ctx.fill();
  ctx.strokeStyle = "rgba(20, 24, 30, 0.32)";
  ctx.lineWidth = 1;
  ctx.stroke();

  const front = dir > 0 ? x + w : x;
  const back = dir > 0 ? x : x + w;

  if (car.truck) {
    // 货车：后半截货箱 + 前半截驾驶室。
    const boxW = w * 0.58;
    const boxX = dir > 0 ? x + w * 0.06 : x + w * 0.36;
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    roundRect(ctx, boxX, y + h * 0.14, boxW, h * 0.72, h * 0.12);
    ctx.fill();
    ctx.strokeStyle = "rgba(40, 48, 60, 0.32)";
    ctx.stroke();
  }

  // 挡风玻璃
  ctx.fillStyle = "rgba(226, 244, 255, 0.82)";
  const glassW = w * 0.24;
  const glassX = dir > 0 ? x + w - glassW - w * 0.07 : x + w * 0.07;
  roundRect(ctx, glassX, y + h * 0.2, glassW, h * 0.6, h * 0.18);
  ctx.fill();

  // 车顶高光
  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  roundRect(ctx, x + w * 0.18, y + h * 0.24, w * 0.42, h * 0.14, h * 0.07);
  ctx.fill();

  // 车灯
  ctx.fillStyle = "#fff2b0";
  for (const offset of [0.26, 0.74]) {
    ctx.beginPath();
    ctx.arc(front + (dir > 0 ? -2.5 : 2.5), y + h * offset, Math.max(1.6, h * 0.08), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255, 80, 70, 0.85)";
  for (const offset of [0.3, 0.7]) {
    ctx.beginPath();
    ctx.arc(back + (dir > 0 ? 2 : -2), y + h * offset, Math.max(1.2, h * 0.06), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawLog(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  log: Log,
  riding: boolean,
): void {
  ctx.save();
  ctx.fillStyle = "rgba(10, 48, 70, 0.28)";
  roundRect(ctx, x + 3, y + h * 0.2, w, h, h * 0.42);
  ctx.fill();

  const tones = ["#a9743f", "#b9834c", "#96622f"];
  const base = tones[log.tone % tones.length];
  const wood = ctx.createLinearGradient(0, y, 0, y + h);
  wood.addColorStop(0, "rgba(255, 236, 200, 0.5)");
  wood.addColorStop(0.16, base);
  wood.addColorStop(1, "#6d4322");
  ctx.fillStyle = wood;
  roundRect(ctx, x, y, w, h, h * 0.46);
  ctx.fill();
  ctx.strokeStyle = "rgba(64, 38, 18, 0.55)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 年轮
  ctx.strokeStyle = "rgba(82, 48, 22, 0.4)";
  ctx.lineWidth = Math.max(1, h * 0.07);
  const rings = Math.max(1, Math.floor(w / Math.max(16, h * 1.4)));
  for (let i = 0; i < rings; i += 1) {
    const rx = x + (w / rings) * (i + 0.5);
    ctx.beginPath();
    ctx.arc(rx, y + h * 0.5, h * 0.2, -Math.PI * 0.4, Math.PI * 0.4);
    ctx.stroke();
  }

  ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
  roundRect(ctx, x + h * 0.4, y + h * 0.16, Math.max(2, w - h * 0.8), Math.max(1.2, h * 0.09), 1);
  ctx.fill();

  if (riding) {
    ctx.strokeStyle = "rgba(255, 238, 150, 0.82)";
    ctx.lineWidth = Math.max(1.4, h * 0.09);
    roundRect(ctx, x + 1, y + 1, w - 2, h - 2, h * 0.44);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTrain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  train: Train,
): void {
  ctx.save();
  ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
  roundRect(ctx, x + 3, y + h * 0.22, w, h, h * 0.2);
  ctx.fill();

  const metal = ctx.createLinearGradient(0, y, 0, y + h);
  metal.addColorStop(0, "#8b97a6");
  metal.addColorStop(0.42, "#5d6877");
  metal.addColorStop(1, "#2d3540");
  ctx.fillStyle = metal;
  roundRect(ctx, x, y, w, h, h * 0.2);
  ctx.fill();
  ctx.strokeStyle = "rgba(20, 26, 34, 0.6)";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 车头方向
  const frontX = train.dir > 0 ? x + w - h * 0.24 : x + h * 0.24;
  ctx.fillStyle = "#f2b53c";
  roundRect(
    ctx,
    train.dir > 0 ? x + w - h * 0.7 : x + h * 0.14,
    y + h * 0.16,
    h * 0.56,
    h * 0.68,
    h * 0.16,
  );
  ctx.fill();

  ctx.fillStyle = "rgba(255, 245, 206, 0.92)";
  ctx.beginPath();
  ctx.arc(frontX, y + h * 0.5, Math.max(2, h * 0.13), 0, Math.PI * 2);
  ctx.fill();

  // 车窗
  ctx.fillStyle = "rgba(200, 232, 255, 0.82)";
  const winW = Math.max(4, h * 0.26);
  for (let wx = x + h * 0.7; wx < x + w - h * 1.1; wx += winW * 1.7) {
    roundRect(ctx, wx, y + h * 0.24, winW, h * 0.34, h * 0.06);
    ctx.fill();
  }

  // 红色腰线
  ctx.fillStyle = "#d64545";
  ctx.fillRect(x + h * 0.3, y + h * 0.68, Math.max(0, w - h * 0.6), Math.max(1.6, h * 0.12));
  ctx.restore();
}

function drawChick(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  face: 1 | -1,
  squash: number,
  time: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale((1 + squash * 0.12) * face, 1 - squash * 0.16);

  // 影子下面的小脚
  ctx.strokeStyle = "#e08a25";
  ctx.lineWidth = Math.max(1.2, size * 0.075);
  ctx.lineCap = "round";
  const step = Math.sin(time * 0.02) * size * 0.05;
  ctx.beginPath();
  ctx.moveTo(-size * 0.2, size * 0.5);
  ctx.lineTo(-size * 0.22, size * 0.72 + step);
  ctx.moveTo(size * 0.18, size * 0.5);
  ctx.lineTo(size * 0.2, size * 0.72 - step);
  ctx.stroke();

  // 尾巴
  ctx.fillStyle = "#fff4d6";
  ctx.beginPath();
  ctx.moveTo(-size * 0.52, size * 0.02);
  ctx.lineTo(-size * 0.86, -size * 0.2);
  ctx.lineTo(-size * 0.6, -size * 0.32);
  ctx.closePath();
  ctx.fill();

  // 身体
  const body = ctx.createLinearGradient(0, -size * 0.7, 0, size * 0.55);
  body.addColorStop(0, "#fffdf4");
  body.addColorStop(0.6, "#ffeaa5");
  body.addColorStop(1, "#f6c94f");
  ctx.fillStyle = body;
  ctx.strokeStyle = "rgba(120, 82, 20, 0.45)";
  ctx.lineWidth = Math.max(1, size * 0.05);
  ctx.beginPath();
  ctx.ellipse(0, 0, size * 0.58, size * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 翅膀
  ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
  ctx.beginPath();
  ctx.ellipse(-size * 0.16, size * 0.1, size * 0.22, size * 0.15, -0.3, 0, Math.PI * 2);
  ctx.fill();

  // 眼睛
  ctx.fillStyle = "#2b2b2f";
  ctx.beginPath();
  ctx.arc(size * 0.2, -size * 0.18, Math.max(1.4, size * 0.085), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(size * 0.235, -size * 0.215, Math.max(0.6, size * 0.032), 0, Math.PI * 2);
  ctx.fill();

  // 嘴
  ctx.fillStyle = "#ff8c2b";
  ctx.beginPath();
  ctx.moveTo(size * 0.44, -size * 0.06);
  ctx.lineTo(size * 0.72, size * 0.02);
  ctx.lineTo(size * 0.44, size * 0.1);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(150, 68, 12, 0.5)";
  ctx.lineWidth = Math.max(0.8, size * 0.03);
  ctx.stroke();

  // 鸡冠
  ctx.fillStyle = "#ef5350";
  ctx.beginPath();
  ctx.arc(-size * 0.06, -size * 0.62, size * 0.12, 0, Math.PI * 2);
  ctx.arc(size * 0.14, -size * 0.66, size * 0.11, 0, Math.PI * 2);
  ctx.arc(-size * 0.24, -size * 0.56, size * 0.1, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  view: View,
  run: Run,
  now: number,
): void {
  const p = run.player;
  const t = p.hopping ? easeOutCubic(p.t) : 1;
  const visualRow = p.fromRow + (p.row - p.fromRow) * t;
  const visualX = p.fromX + (p.x - p.fromX) * t;
  const baseY =
    view.h - (visualRow - run.cam + view.anchorRows + 0.5) * view.cell;
  const px = view.left + (visualX + 0.5) * view.cell;
  const lift = p.hopping ? Math.sin(Math.PI * clamp(p.t, 0, 1)) * view.cell * 0.55 : 0;
  const py = baseY - lift;
  const size = view.cell * 0.42;

  // 影子
  ctx.save();
  ctx.globalAlpha = clamp(0.34 - lift / (view.cell * 1.6), 0.08, 0.34);
  ctx.fillStyle = "#1d3a1f";
  ctx.beginPath();
  ctx.ellipse(
    px,
    baseY + view.cell * 0.28,
    size * 0.9,
    size * 0.34,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();

  drawChick(
    ctx,
    px,
    py,
    size,
    p.face,
    clamp(p.squash, 0, 1),
    now,
  );
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  view: View,
  run: Run,
  now: number,
): void {
  const { h, cell, left, fieldW } = view;
  const shake = run.shake;
  ctx.save();
  if (shake > 0) {
    ctx.translate((Math.random() - 0.5) * shake * 6, (Math.random() - 0.5) * shake * 6);
  }

  drawBackdrop(ctx, view, run, now);

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, 0, fieldW, h);
  ctx.clip();

  const topRow = Math.ceil(run.cam + view.visibleRows - view.anchorRows);
  const bottomRow = Math.floor(run.cam - view.anchorRows) - 1;

  const visible: { row: Row; y: number }[] = [];
  for (let index = topRow; index >= bottomRow; index -= 1) {
    const row = getRow(run, index);
    const y = h - (index - run.cam + view.anchorRows + 1) * cell;
    visible.push({ row, y });
    if (row.kind === "grass") drawGrassRow(ctx, view, row, y);
    else if (row.kind === "road") drawRoadRow(ctx, view, row, y);
    else if (row.kind === "river") drawRiverRow(ctx, view, row, y, now);
    else drawRailRow(ctx, view, row, y, now);
  }

  const p = run.player;
  const playerRow = getRow(run, p.row);
  const ridingLog =
    playerRow.kind === "river" && !p.hopping ? logUnder(playerRow, p.x) : null;

  for (const item of visible) {
    const { row, y } = item;
    if (row.kind === "river") {
      for (const log of row.logs) {
        const lx = left + log.x * cell;
        const lw = log.w * cell;
        if (lx + lw < left - 24 || lx > left + fieldW + 24) continue;
        drawLog(
          ctx,
          lx,
          y + cell * 0.17,
          lw,
          cell * 0.64,
          log,
          row.index === p.row && ridingLog === log,
        );
      }
    } else if (row.kind === "road") {
      for (const car of row.cars) {
        const cx = left + car.x * cell;
        const cw = car.len * cell;
        if (cx + cw < left - 30 || cx > left + fieldW + 30) continue;
        drawCar(
          ctx,
          cx,
          y + cell * 0.16,
          cw,
          cell * 0.62,
          car,
        );
      }
    } else if (row.kind === "rail" && row.train) {
      const train = row.train;
      if (train.warn <= 0) {
        const tx = left + train.x * cell;
        const tw = train.len * cell;
        if (tx + tw > left - 40 && tx < left + fieldW + 40) {
          drawTrain(ctx, tx, y + cell * 0.14, tw, cell * 0.7, train);
        }
      }
    }
  }

  drawPlayer(ctx, view, run, now);

  if (run.phase === "over" && run.deathAt > 0) {
    const elapsed = clamp((now - run.deathAt) / 700, 0, 1);
    const baseY = view.h - (p.row - run.cam + view.anchorRows + 0.5) * cell;
    const cx = view.left + (p.x + 0.5) * cell;
    ctx.save();
    ctx.globalAlpha = 1 - elapsed;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = Math.max(2, cell * 0.07);
    ctx.beginPath();
    ctx.arc(cx, baseY - cell * 0.1, cell * (0.35 + elapsed * 1.2), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();

  // 画面上下渐隐，滚动时不会突然切边。
  const topFade = ctx.createLinearGradient(0, 0, 0, cell * 0.7);
  topFade.addColorStop(0, "rgba(9, 26, 16, 0.42)");
  topFade.addColorStop(1, "rgba(9, 26, 16, 0)");
  ctx.fillStyle = topFade;
  ctx.fillRect(left, 0, fieldW, cell * 0.7);

  ctx.strokeStyle = "rgba(0, 0, 0, 0.32)";
  ctx.lineWidth = 2;
  ctx.strokeRect(left + 0.5, -2, fieldW - 1, h + 4);

  if (run.flash > 0) {
    ctx.fillStyle = `rgba(220, 60, 60, ${run.flash * 0.22})`;
    ctx.fillRect(0, 0, view.w, view.h);
  }

  ctx.restore();
}

/* ---------- 组件 ---------- */

export function CrossyGame({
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
  const variantLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ?? "经典";
  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ??
    stat?.bestScore ??
    0;
  const storageKey = bestKey(game.id, activeVariant, me.id);

  const [localBest, setLocalBest] = useState(() => readStoredBest(storageKey));
  const [snap, setSnap] = useState<Snap>({
    phase: "ready",
    score: 0,
    cause: "",
    durationMs: 0,
    newBest: false,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const viewRef = useRef<View>(DEFAULT_VIEW);
  const runRef = useRef<Run>(createRun());
  const pointerRef = useRef<{
    id: number;
    x: number;
    y: number;
    started: boolean;
  } | null>(null);
  const reportedRef = useRef(false);
  const lastTimeSyncRef = useRef(0);
  const localBestRef = useRef(localBest);
  const statBestRef = useRef(statBest);
  const storageKeyRef = useRef(storageKey);

  localBestRef.current = localBest;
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

  const best = Math.max(statBest, localBest, snap.score);
  const accentStyle = {
    "--rn-accent": game.accent || "#4aa96c",
    "--rn-accent-2": game.accent2 || "#30b0c7",
    "--rn-deep": game.deep || "#163927",
  } as CSSProperties;

  const die = useCallback((cause: string) => {
    const run = runRef.current;
    if (run.phase !== "playing") return;
    run.phase = "over";
    run.cause = cause;
    run.deathAt = performance.now();
    run.durationMs = run.startedAt
      ? Math.max(0, Date.now() - run.startedAt)
      : 0;
    run.shake = 1;
    run.flash = 1;
    const finalScore = Math.max(0, Math.floor(run.score));
    const previousBest = Math.max(
      localBestRef.current,
      statBestRef.current,
    );
    const newBest = finalScore > previousBest;
    if (newBest) {
      localBestRef.current = finalScore;
      setLocalBest(finalScore);
      writeStoredBest(storageKeyRef.current, finalScore);
    }
    setSnap({
      phase: "over",
      score: finalScore,
      cause,
      durationMs: run.durationMs,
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
      durationMs: run.durationMs,
      detail: `最远第 ${finalScore} 格 · ${cause}`,
    });
    props.onNotice(
      newBest
        ? `新纪录！最远 ${finalScore} 格，已记入战绩`
        : `本局最远 ${finalScore} 格，已记入战绩`,
    );
  }, []);

  const land = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "playing") return;
    const p = run.player;
    // 落进哪一格就算到哪一格，随后被撞也保留「最远格数」。
    if (p.row > run.score) {
      run.score = p.row;
      setSnap((previous) => ({ ...previous, score: run.score }));
    }
    const row = getRow(run, p.row);
    if (row.kind === "river") {
      if (!logUnder(row, p.x)) {
        die("掉进河里");
        return;
      }
    } else if (row.kind === "road") {
      if (carHits(row, p.x)) {
        die("被汽车撞到");
        return;
      }
    } else if (row.kind === "rail") {
      if (trainHits(row, p.x)) {
        die("被火车撞到");
        return;
      }
    }
  }, [die]);

  const startRun = useCallback(() => {
    const run = createRun();
    run.phase = "playing";
    run.startedAt = Date.now();
    runRef.current = run;
    reportedRef.current = false;
    lastTimeSyncRef.current = 0;
    pointerRef.current = null;
    ensureRows(run, MAX_ROWS_AHEAD);
    setSnap({
      phase: "playing",
      score: 0,
      cause: "",
      durationMs: 0,
      newBest: false,
    });
  }, []);

  const restart = useCallback(() => {
    startRun();
  }, [startRun]);

  const move = useCallback((dir: Dir) => {
    const run = runRef.current;
    if (run.phase !== "playing") return;
    beginMove(run, dir);
  }, []);

  const advance = useCallback(
    (dt: number) => {
      const run = runRef.current;
      const view = viewRef.current;
      run.time += dt;
      if (run.shake > 0) run.shake = Math.max(0, run.shake - dt * 2.6);
      if (run.flash > 0) run.flash = Math.max(0, run.flash - dt * 2.4);

      ensureRows(run, Math.ceil(run.player.row + MAX_ROWS_AHEAD));

      const targetCam = run.player.row;
      run.cam += (targetCam - run.cam) * Math.min(1, dt * 9);

      const from = Math.max(-12, Math.floor(run.cam - ANCHOR_ROWS - 3));
      const to = Math.ceil(run.cam + view.visibleRows - ANCHOR_ROWS + 3);
      for (let index = from; index <= to; index += 1) {
        updateRow(getRow(run, index), dt);
      }

      if (run.phase === "playing") {
        const p = run.player;
        if (p.squash > 0) p.squash = Math.max(0, p.squash - dt * 5);

        if (p.hopping) {
          p.t += dt / HOP_SECONDS;
          if (p.t >= 1) {
            p.t = 1;
            p.hopping = false;
            p.squash = 1;
            land();
            if (run.phase === "playing" && p.pending) {
              const next = p.pending;
              p.pending = null;
              beginMove(run, next);
            }
          }
        } else {
          const row = getRow(run, p.row);
          if (row.kind === "river") {
            const log = logUnder(row, p.x);
            if (!log) {
              die("掉进河里");
            } else {
              p.x += log.speed * log.dir * dt;
              if (p.x < 0.15 || p.x > COLS - 0.15) {
                die("被水冲走");
              }
            }
          } else if (row.kind === "road") {
            if (carHits(row, p.x)) die("被汽车撞到");
          } else if (row.kind === "rail") {
            if (trainHits(row, p.x)) die("被火车撞到");
          }
        }
      }

      if (run.rows.size > 120) {
        const keepFrom = Math.floor(run.cam - ANCHOR_ROWS - 14);
        for (const key of Array.from(run.rows.keys())) {
          if (key < keepFrom) run.rows.delete(key);
        }
      }

      if (run.phase === "playing") {
        const nowMs = performance.now();
        if (nowMs - lastTimeSyncRef.current > 450) {
          lastTimeSyncRef.current = nowMs;
          setSnap((previous) => ({
            ...previous,
            durationMs: run.startedAt
              ? Math.max(0, Date.now() - run.startedAt)
              : 0,
          }));
        }
      }
    },
    [die, land],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!canvas || !ctx || size.w < 2 || size.h < 2) return;

    const view = computeView(size.w, size.h);
    viewRef.current = view;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    drawScene(ctx, view, runRef.current, performance.now());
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
      sizeRef.current = { w: rect.width, h: rect.height, dpr };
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

  // 切换难度 / 账号 / 游戏时重新读档并回到开始画面。
  useEffect(() => {
    setLocalBest(readStoredBest(storageKey));
    const run = createRun();
    runRef.current = run;
    reportedRef.current = false;
    pointerRef.current = null;
    setSnap({
      phase: "ready",
      score: 0,
      cause: "",
      durationMs: 0,
      newBest: false,
    });
  }, [storageKey, game.id, me.id]);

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
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === "r") {
        if (event.repeat) return;
        event.preventDefault();
        restart();
        return;
      }

      const run = runRef.current;
      const startIfNeeded = () => {
        if (run.phase === "ready") {
          startRun();
          return true;
        }
        return run.phase === "playing";
      };

      if (event.code === "Space" || event.key === "Enter") {
        if (target?.closest("button, a, [role='button']")) return;
        event.preventDefault();
        if (event.repeat) return;
        if (run.phase === "ready") {
          startRun();
        } else if (run.phase === "over") {
          startRun();
        } else {
          move("forward");
        }
        return;
      }

      const isForward =
        event.code === "ArrowUp" || event.code === "KeyW" || key === "w";
      const isLeft =
        event.code === "ArrowLeft" || event.code === "KeyA" || key === "a";
      const isRight =
        event.code === "ArrowRight" || event.code === "KeyD" || key === "d";
      if (!isForward && !isLeft && !isRight) return;
      event.preventDefault();
      if (event.repeat) return;
      if (!startIfNeeded()) return;
      move(isForward ? "forward" : isLeft ? "left" : "right");
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [move, restart, startRun]);

  const onStagePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, textarea, select")) return;
    const run = runRef.current;
    if (run.phase === "over") return;
    if (run.phase === "ready") {
      startRun();
      pointerRef.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        started: true,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 捕获失败也不影响 pointerup。
      }
      return;
    }
    pointerRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      started: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 忽略。
    }
  };

  const onStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointer = pointerRef.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    pointerRef.current = null;
    if (pointer.started) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (ax < 16 && ay < 16) {
      move("forward");
      return;
    }
    if (ax > ay) {
      move(dx > 0 ? "right" : "left");
      return;
    }
    if (dy < 0) move("forward");
  };

  const onStagePointerCancel = () => {
    pointerRef.current = null;
  };

  const finalScore = snap.score;
  const leftRightDisabled = snap.phase !== "playing";

  return (
    <div
      className="rn-crossy rn-game"
      data-testid="crossy-game"
      style={accentStyle}
    >
      <div className="rn-bar">
        <div className="rn-brand">
          <small className="rn-eyebrow">{game.en || "CROSSY"}</small>
          <b className="rn-title">{game.name || "过马路"}</b>
        </div>
        <div className="rn-bar-actions">
          <span className="rn-chip">{variantLabel}</span>
          <button
            type="button"
            className="rn-btn"
            data-testid="crossy-restart"
            onClick={restart}
            aria-label="重新开始一局"
          >
            <Icon name="refresh" size={15} />
            <span>重开</span>
          </button>
        </div>
      </div>

      <div className="rn-hud">
        <div className="rn-stat">
          <small>最远</small>
          <b data-testid="crossy-score">{snap.score}</b>
        </div>
        <div className="rn-stat">
          <small>最高</small>
          <b>{best}</b>
        </div>
        <div className="rn-stat">
          <small>用时</small>
          <b>{formatClock(snap.durationMs)}</b>
        </div>
      </div>

      <div
        className="rn-stage rn-crossy-stage"
        role="application"
        tabIndex={0}
        aria-label="过马路：点击或向上滑动前进，左右滑动换道；桌面用方向键或 WASD。躲开汽车、火车，踩木头过河"
        onPointerDown={onStagePointerDown}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerCancel}
        onLostPointerCapture={onStagePointerCancel}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas
          ref={canvasRef}
          className="rn-canvas"
          data-testid="crossy-canvas"
          aria-hidden="true"
        >
          过马路游戏画面
        </canvas>

        {snap.phase === "ready" ? (
          <div className="rn-overlay" role="status">
            <div className="rn-card">
              <span className="rn-card-emoji" aria-hidden="true">
                🐤
              </span>
              <b className="rn-card-title">过马路</b>
              <p className="rn-card-copy">
                一格一格向前跳，躲开车流、火车，踩着木头过河。
                <br />
                草地 · 公路 · 河流 · 铁轨，四种地形轮番上阵。
              </p>
              <div className="rn-card-facts">
                <span>
                  <small>最高</small>
                  <b>{best}</b>
                </span>
                <span>
                  <small>玩法</small>
                  <b>点击前进</b>
                </span>
              </div>
              <button
                type="button"
                className="rn-primary"
                data-testid="crossy-start"
                onClick={startRun}
              >
                开始过马路
              </button>
              <small className="rn-card-tip">
                手机：点击 / 上滑前进，左右滑动换道，也可用下方按钮
              </small>
            </div>
          </div>
        ) : null}

        {snap.phase === "over" ? (
          <div className="rn-overlay" role="status" aria-live="polite">
            <div className="rn-card">
              <span className="rn-card-emoji" aria-hidden="true">
                {snap.newBest ? "🏆" : "💥"}
              </span>
              <b className="rn-card-title">
                {snap.newBest ? "新纪录！" : snap.cause || "游戏结束"}
              </b>
              <div className="rn-card-facts">
                <span>
                  <small>最远</small>
                  <b>{finalScore}</b>
                </span>
                <span>
                  <small>最高</small>
                  <b>{best}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(snap.durationMs)}</b>
                </span>
              </div>
              <p className="rn-card-copy">
                {snap.newBest
                  ? `刷新了个人最远 ${finalScore} 格`
                  : `停在 ${snap.cause}，再往前试试`}
              </p>
              <button type="button" className="rn-primary" onClick={restart}>
                再来一次
              </button>
              <small className="rn-card-tip">桌面按 R / 空格也能重开</small>
            </div>
          </div>
        ) : null}
      </div>

      <div className="rn-pad" role="group" aria-label="方向控制">
        <button
          type="button"
          className="rn-pad-btn"
          data-testid="crossy-left"
          onClick={() => move("left")}
          disabled={leftRightDisabled}
          aria-label="向左跳一格"
        >
          <b aria-hidden="true">←</b>
          <small>左移</small>
        </button>
        <button
          type="button"
          className="rn-pad-btn rn-pad-main"
          data-testid="crossy-forward"
          onClick={() => (snap.phase === "ready" ? startRun() : move("forward"))}
          aria-label="向前跳一格"
        >
          <b aria-hidden="true">↑</b>
          <small>前进</small>
        </button>
        <button
          type="button"
          className="rn-pad-btn"
          data-testid="crossy-right"
          onClick={() => move("right")}
          disabled={leftRightDisabled}
          aria-label="向右跳一格"
        >
          <b aria-hidden="true">→</b>
          <small>右移</small>
        </button>
      </div>

      <p className="rn-tip">
        <span aria-hidden="true">↑</span>
        <span>
          点击画面或上滑前进，左右滑动换道；桌面用方向键 / WASD，空格前进、R 重开。
          河流要踩木头，站上去会跟着漂，被冲走也会结束。
        </span>
      </p>
    </div>
  );
}
