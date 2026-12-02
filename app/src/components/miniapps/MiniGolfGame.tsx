import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./sportarcade.css";

/* -------------------------------------------------------------------------- */
/*  迷你高尔夫 · 球道数据                                                      */
/* -------------------------------------------------------------------------- */

type Phase = "ready" | "aim" | "rolling" | "sunk" | "over";

type Vec = { x: number; y: number };

type Rect = { x: number; y: number; w: number; h: number };

type Sand = { x: number; y: number; rx: number; ry: number };

type Hole = {
  name: string;
  en: string;
  par: number;
  tee: Vec;
  cup: Vec;
  walls: Rect[];
  sands: Sand[];
  hint: string;
};

type Ball = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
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
  shape: "dot" | "star";
};

type Run = {
  phase: Phase;
  holeIndex: number;
  holeStrokes: number;
  totalStrokes: number;
  score: number;
  lastPoints: number;
  ball: Ball;
  particles: Particle[];
  sinkTimer: number;
  lastImpactAt: number;
};

type Ui = {
  phase: Phase;
  holeIndex: number;
  holeStrokes: number;
  totalStrokes: number;
  score: number;
  lastPoints: number;
  newBest: boolean;
  durationMs: number;
};

type Layout = {
  w: number;
  h: number;
  scale: number;
  ox: number;
  oy: number;
};

type Drag = {
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
};

type Aim = {
  dx: number;
  dy: number;
  power: number;
};

const WORLD_W = 480;
const WORLD_H = 360;
const FIELD: Rect = { x: 9, y: 9, w: 462, h: 342 };
const BALL_R = 6.4;
const CUP_R = 12;
const MAX_DRAG = 138;
const MIN_SPEED = 95;
const MAX_SPEED = 645;
const DRAG_RATE = 1.35;
const SAND_RATE = 4.1;
const STOP_SPEED = 7;
const WALL_BOUNCE = 0.68;
const MAX_PARTICLES = 110;

const HOLES: Hole[] = [
  {
    name: "开球直道",
    en: "OPENING DRIVE",
    par: 2,
    tee: { x: 104, y: 284 },
    cup: { x: 378, y: 86 },
    walls: [],
    sands: [],
    hint: "开阔球道，试一杆长推。",
  },
  {
    name: "右狗腿",
    en: "DOGLEG RIGHT",
    par: 3,
    tee: { x: 78, y: 288 },
    cup: { x: 398, y: 82 },
    walls: [{ x: 25, y: 190, w: 282, h: 15 }],
    sands: [
      { x: 120, y: 142, rx: 56, ry: 30 },
      { x: 392, y: 246, rx: 44, ry: 26 },
    ],
    hint: "绕过横墙右端，再向旗杆收杆。",
  },
  {
    name: "沙坑蛇行",
    en: "SAND SNAKE",
    par: 3,
    tee: { x: 130, y: 296 },
    cup: { x: 362, y: 68 },
    walls: [
      { x: 58, y: 212, w: 214, h: 14 },
      { x: 210, y: 130, w: 214, h: 14 },
    ],
    sands: [
      { x: 108, y: 116, rx: 48, ry: 26 },
      { x: 378, y: 266, rx: 48, ry: 24 },
      { x: 240, y: 176, rx: 34, ry: 18 },
    ],
    hint: "两段横墙交错，沙坑会明显拖慢球。",
  },
  {
    name: "砖墙缝隙",
    en: "BRICK GAP",
    par: 3,
    tee: { x: 88, y: 84 },
    cup: { x: 392, y: 282 },
    walls: [
      { x: 158, y: 26, w: 14, h: 144 },
      { x: 300, y: 190, w: 14, h: 144 },
      { x: 226, y: 214, w: 74, h: 14 },
    ],
    sands: [{ x: 148, y: 292, rx: 48, ry: 26 }],
    hint: "绕开第一道石墙，从上方缝隙切到右侧下坡。",
  },
  {
    name: "环岛长推",
    en: "ISLAND RUN",
    par: 4,
    tee: { x: 240, y: 310 },
    cup: { x: 240, y: 56 },
    walls: [{ x: 188, y: 150, w: 104, h: 74 }],
    sands: [
      { x: 110, y: 176, rx: 54, ry: 34 },
      { x: 372, y: 176, rx: 54, ry: 34 },
    ],
    hint: "中央石岛挡住直线，从左右沙坑边缘绕行。",
  },
  {
    name: "终极三重弯",
    en: "TRIPLE BEND",
    par: 4,
    tee: { x: 58, y: 300 },
    cup: { x: 420, y: 64 },
    walls: [
      { x: 28, y: 232, w: 246, h: 14 },
      { x: 206, y: 154, w: 246, h: 14 },
      { x: 28, y: 80, w: 246, h: 14 },
    ],
    sands: [
      { x: 342, y: 304, rx: 50, ry: 24 },
      { x: 92, y: 154, rx: 34, ry: 22 },
    ],
    hint: "右、左、右三次折返，最后一洞稳住力度。",
  },
];

const TOTAL_PAR = HOLES.reduce((sum, hole) => sum + hole.par, 0);
const BEST_PREFIX = "paopao:minigolf-best:v1";

/** 固定噪声铺草皮颗粒，避免每帧随机闪烁。 */
const GRASS_DOTS = Array.from({ length: 120 }, (_, index) => {
  const noise = (seed: number) => {
    const value = Math.sin(seed * 12.9898) * 43758.5453;
    return value - Math.floor(value);
  };
  return {
    x: FIELD.x + noise(index + 1) * FIELD.w,
    y: FIELD.y + noise(index + 113) * FIELD.h,
    r: 0.4 + noise(index + 233) * 1.2,
    alpha: 0.03 + noise(index + 337) * 0.08,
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

function ellipseContains(sand: Sand, x: number, y: number): boolean {
  const nx = (x - sand.x) / sand.rx;
  const ny = (y - sand.y) / sand.ry;
  return nx * nx + ny * ny <= 1;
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

function holePoints(par: number, strokes: number): number {
  const diff = clamp(par - strokes, -3, 3);
  return Math.max(80, 400 + diff * 150);
}

function createBall(tee: Vec): Ball {
  return {
    x: tee.x,
    y: tee.y,
    vx: 0,
    vy: 0,
    r: BALL_R,
    trail: [],
  };
}

function createRun(phase: Phase): Run {
  return {
    phase,
    holeIndex: 0,
    holeStrokes: 0,
    totalStrokes: 0,
    score: 0,
    lastPoints: 0,
    ball: createBall(HOLES[0].tee),
    particles: [],
    sinkTimer: 0,
    lastImpactAt: 0,
  };
}

function loadHole(run: Run, index: number) {
  const hole = HOLES[index];
  run.holeIndex = index;
  run.holeStrokes = 0;
  run.ball = createBall(hole.tee);
  run.particles = [];
  run.sinkTimer = 0;
  run.lastPoints = 0;
  run.phase = "aim";
}

function aimFromDrag(drag: Drag, ball: Ball): Aim | null {
  const dx = drag.startX - drag.x;
  const dy = drag.startY - drag.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 5) return null;
  const power = clamp(distance / MAX_DRAG, 0, 1);
  return { dx: dx / distance, dy: dy / distance, power };
}

function addBurst(
  run: Run,
  x: number,
  y: number,
  color: string,
  count: number,
  power: number,
) {
  for (let index = 0; index < count; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 24 + Math.random() * power;
    const life = 0.28 + Math.random() * 0.5;
    run.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life,
      max: life,
      size: 0.9 + Math.random() * 2.1,
      color,
      shape: Math.random() < 0.28 ? "star" : "dot",
    });
  }
  if (run.particles.length > MAX_PARTICLES) {
    run.particles.splice(0, run.particles.length - MAX_PARTICLES);
  }
}

function updateParticles(run: Run, dt: number) {
  for (let index = run.particles.length - 1; index >= 0; index -= 1) {
    const particle = run.particles[index];
    particle.life -= dt;
    if (particle.life <= 0) {
      run.particles.splice(index, 1);
      continue;
    }
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vx *= Math.exp(-1.9 * dt);
    particle.vy = particle.vy * Math.exp(-1.9 * dt) + 130 * dt;
  }
}

/**
 * 圆和轴对齐矩形的碰撞。返回碰撞法线，方便反射速度。
 * 当球心陷进矩形内部时，按最近的一条边推出去。
 */
function circleRectCollision(
  ball: Ball,
  rect: Rect,
): { nx: number; ny: number } | null {
  const nearestX = clamp(ball.x, rect.x, rect.x + rect.w);
  const nearestY = clamp(ball.y, rect.y, rect.y + rect.h);
  let dx = ball.x - nearestX;
  let dy = ball.y - nearestY;
  const distanceSq = dx * dx + dy * dy;
  if (distanceSq > ball.r * ball.r) return null;

  if (distanceSq < 0.0001) {
    const left = ball.x - rect.x;
    const right = rect.x + rect.w - ball.x;
    const top = ball.y - rect.y;
    const bottom = rect.y + rect.h - ball.y;
    const min = Math.min(left, right, top, bottom);
    if (min === left) {
      ball.x = rect.x - ball.r;
      return { nx: -1, ny: 0 };
    }
    if (min === right) {
      ball.x = rect.x + rect.w + ball.r;
      return { nx: 1, ny: 0 };
    }
    if (min === top) {
      ball.y = rect.y - ball.r;
      return { nx: 0, ny: -1 };
    }
    ball.y = rect.y + rect.h + ball.r;
    return { nx: 0, ny: 1 };
  }

  const distance = Math.sqrt(distanceSq);
  dx /= distance;
  dy /= distance;
  ball.x = nearestX + dx * (ball.r + 0.05);
  ball.y = nearestY + dy * (ball.r + 0.05);
  return { nx: dx, ny: dy };
}

function reflectBall(ball: Ball, nx: number, ny: number): number {
  const vn = ball.vx * nx + ball.vy * ny;
  if (vn >= 0) return 0;
  ball.vx -= (1 + WALL_BOUNCE) * vn * nx;
  ball.vy -= (1 + WALL_BOUNCE) * vn * ny;
  // 擦墙也会损失一点能量。
  ball.vx *= 0.96;
  ball.vy *= 0.96;
  return Math.abs(vn);
}

/* -------------------------------------------------------------------------- */
/*  组件                                                                      */
/* -------------------------------------------------------------------------- */

export function MiniGolfGame({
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
  const serverBestDuration =
    variantStat?.bestDurationMs ?? stat?.bestDurationMs ?? null;
  const statPlays = variantStat?.plays ?? stat?.plays ?? 0;

  const [boot] = useState<Run>(() => createRun("ready"));
  const runRef = useRef<Run>(boot);
  const [ui, setUi] = useState<Ui>({
    phase: "ready",
    holeIndex: 0,
    holeStrokes: 0,
    totalStrokes: 0,
    score: 0,
    lastPoints: 0,
    newBest: false,
    durationMs: 0,
  });
  const [power, setPower] = useState(0);
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const layoutRef = useRef<Layout>({
    w: 0,
    h: 0,
    scale: 1,
    ox: 0,
    oy: 0,
  });
  const dragRef = useRef<Drag | null>(null);
  const startedAtRef = useRef<number | null>(null);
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

  const best = Math.max(serverBest, localBest, ui.score);
  const isLastHole = ui.holeIndex >= HOLES.length - 1;
  const currentHole = HOLES[Math.min(ui.holeIndex, HOLES.length - 1)];

  const accentStyle = {
    "--sa-accent": game.accent || "#22c55e",
    "--sa-accent-2": game.accent2 || "#84cc16",
  } as CSSProperties;

  const publish = useCallback((patch?: Partial<Ui>) => {
    const run = runRef.current;
    setUi((previous) => ({
      ...previous,
      phase: run.phase,
      holeIndex: run.holeIndex,
      holeStrokes: run.holeStrokes,
      totalStrokes: run.totalStrokes,
      score: run.score,
      lastPoints: run.lastPoints,
      ...patch,
    }));
  }, []);

  const finishRun = useCallback(() => {
    const run = runRef.current;
    if (run.phase === "over") return;
    run.phase = "over";
    const duration = Math.max(
      0,
      startedAtRef.current === null ? 0 : Date.now() - startedAtRef.current,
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
    dragRef.current = null;
    setPower(0);
    publish({
      phase: "over",
      newBest: isNewBest,
      durationMs: duration,
      lastPoints: 0,
    });
    if (reportedRef.current) return;
    reportedRef.current = true;
    const props = propsRef.current;
    const overPar = run.totalStrokes - TOTAL_PAR;
    props.onResult({
      gameId: props.gameId,
      variant: props.variant,
      mode: "solo",
      result: "complete",
      score: finalScore,
      durationMs: duration,
      detail: `${run.totalStrokes} 杆完赛 · 标准 ${TOTAL_PAR} 杆 · ${
        overPar === 0 ? "平标准杆" : overPar > 0 ? `+${overPar}` : overPar
      }`,
    });
    props.onNotice(
      isNewBest
        ? `新纪录！${finalScore} 分 · ${run.totalStrokes} 杆完成 6 洞`
        : `本局 ${finalScore} 分 · ${run.totalStrokes} 杆完成 6 洞`,
    );
  }, [publish]);

  const advanceHole = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "sunk") return;
    if (run.holeIndex >= HOLES.length - 1) {
      finishRun();
      return;
    }
    loadHole(run, run.holeIndex + 1);
    dragRef.current = null;
    setPower(0);
    publish({ lastPoints: 0 });
  }, [finishRun, publish]);

  const sinkBall = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "rolling") return;
    const hole = HOLES[run.holeIndex];
    const points = holePoints(hole.par, run.holeStrokes);
    run.phase = "sunk";
    run.sinkTimer = 0;
    run.lastPoints = points;
    run.score += points;
    run.ball.vx = 0;
    run.ball.vy = 0;
    run.ball.x = hole.cup.x;
    run.ball.y = hole.cup.y;
    run.ball.trail = [];
    addBurst(run, hole.cup.x, hole.cup.y, "#ffe28a", 20, 150);
    addBurst(run, hole.cup.x, hole.cup.y, "#a3e635", 12, 100);
    dragRef.current = null;
    setPower(0);
    publish();
    const diff = run.holeStrokes - hole.par;
    const verdict =
      diff === 0
        ? "保帕"
        : diff < 0
          ? `低于标准 ${Math.abs(diff)} 杆`
          : `超标准 ${diff} 杆`;
    propsRef.current.onNotice(
      `第 ${run.holeIndex + 1} 洞进洞 · ${run.holeStrokes} 杆${verdict} · +${points} 分`,
    );
  }, [publish]);

  const launchBall = useCallback(() => {
    const run = runRef.current;
    const drag = dragRef.current;
    if (run.phase !== "aim" || !drag) return;
    const aim = aimFromDrag(drag, run.ball);
    dragRef.current = null;
    setPower(0);
    if (!aim || aim.power < 0.035) return;
    const speed = MIN_SPEED + (MAX_SPEED - MIN_SPEED) * aim.power;
    run.phase = "rolling";
    run.holeStrokes += 1;
    run.totalStrokes += 1;
    run.ball.vx = aim.dx * speed;
    run.ball.vy = aim.dy * speed;
    run.ball.trail = [];
    run.lastImpactAt = 0;
    publish();
  }, [publish]);

  const update = useCallback(
    (dt: number) => {
      const run = runRef.current;
      if (run.phase === "ready" || run.phase === "over") return;
      updateParticles(run, dt);

      if (run.phase === "sunk") {
        run.sinkTimer += dt;
        if (run.sinkTimer >= 1.25) advanceHole();
        return;
      }
      if (run.phase !== "rolling") return;

      const ball = run.ball;
      ball.trail.push({ x: ball.x, y: ball.y });
      if (ball.trail.length > 10) ball.trail.shift();

      const hole = HOLES[run.holeIndex];
      const now = performance.now();
      const steps = Math.max(1, Math.ceil(dt / 0.005));
      const step = dt / steps;

      for (let index = 0; index < steps; index += 1) {
        ball.x += ball.vx * step;
        ball.y += ball.vy * step;

        const left = FIELD.x + ball.r;
        const right = FIELD.x + FIELD.w - ball.r;
        const top = FIELD.y + ball.r;
        const bottom = FIELD.y + FIELD.h - ball.r;
        if (ball.x < left) {
          ball.x = left;
          if (ball.vx < 0) ball.vx = -ball.vx * WALL_BOUNCE;
        } else if (ball.x > right) {
          ball.x = right;
          if (ball.vx > 0) ball.vx = -ball.vx * WALL_BOUNCE;
        }
        if (ball.y < top) {
          ball.y = top;
          if (ball.vy < 0) ball.vy = -ball.vy * WALL_BOUNCE;
        } else if (ball.y > bottom) {
          ball.y = bottom;
          if (ball.vy > 0) ball.vy = -ball.vy * WALL_BOUNCE;
        }

        for (let pass = 0; pass < 2; pass += 1) {
          for (const wall of hole.walls) {
            const normal = circleRectCollision(ball, wall);
            if (!normal) continue;
            const impact = reflectBall(ball, normal.nx, normal.ny);
            if (impact > 90 && now - run.lastImpactAt > 55) {
              run.lastImpactAt = now;
              addBurst(
                run,
                ball.x - normal.nx * (ball.r + 1),
                ball.y - normal.ny * (ball.r + 1),
                "#d8f3a8",
                3,
                55,
              );
            }
          }
        }

        const speedBefore = Math.hypot(ball.vx, ball.vy);
        const inSand = hole.sands.some((sand) =>
          ellipseContains(sand, ball.x, ball.y),
        );
        const damping = Math.exp(-(inSand ? SAND_RATE : DRAG_RATE) * step);
        ball.vx *= damping;
        ball.vy *= damping;

        if (inSand && speedBefore > 70 && Math.random() < step * 14) {
          addBurst(run, ball.x, ball.y, "#e8d19a", 1, 45);
        }

        const cupDist = Math.hypot(
          hole.cup.x - ball.x,
          hole.cup.y - ball.y,
        );
        if (cupDist < CUP_R * 2.6) {
          const pull = (1 - cupDist / (CUP_R * 2.6)) * 150;
          const nx = (hole.cup.x - ball.x) / Math.max(cupDist, 0.1);
          const ny = (hole.cup.y - ball.y) / Math.max(cupDist, 0.1);
          ball.vx += nx * pull * step;
          ball.vy += ny * pull * step;
        }

        const speed = Math.hypot(ball.vx, ball.vy);
        if (cupDist < CUP_R * 0.92 && speed < 590) {
          sinkBall();
          return;
        }
        if (speed < STOP_SPEED) {
          ball.vx = 0;
          ball.vy = 0;
          if (
            Math.hypot(hole.cup.x - ball.x, hole.cup.y - ball.y) <
            CUP_R * 1.05
          ) {
            sinkBall();
            return;
          }
          run.phase = "aim";
          ball.trail = [];
          publish();
          return;
        }
      }
    },
    [advanceHole, publish, sinkBall],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!canvas || !ctx || size.w < 2 || size.h < 2) return;

    const scale = Math.min(size.w / WORLD_W, size.h / WORLD_H);
    const ox = (size.w - WORLD_W * scale) / 2;
    const oy = (size.h - WORLD_H * scale) / 2;
    const layout: Layout = { w: size.w, h: size.h, scale, ox, oy };
    layoutRef.current = layout;

    const run = runRef.current;
    const hole = HOLES[run.holeIndex];
    const now = performance.now();

    ctx.clearRect(0, 0, size.w, size.h);

    const outer = ctx.createLinearGradient(0, 0, 0, size.h);
    outer.addColorStop(0, "#07160e");
    outer.addColorStop(0.55, "#04110a");
    outer.addColorStop(1, "#020905");
    ctx.fillStyle = outer;
    ctx.fillRect(0, 0, size.w, size.h);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    roundedRect(ctx, FIELD.x, FIELD.y, FIELD.w, FIELD.h, 24);
    ctx.save();
    ctx.clip();

    const grass = ctx.createLinearGradient(0, FIELD.y, 0, FIELD.y + FIELD.h);
    grass.addColorStop(0, "#236a3d");
    grass.addColorStop(0.45, "#1c5a35");
    grass.addColorStop(1, "#15482b");
    ctx.fillStyle = grass;
    ctx.fillRect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);

    for (let y = FIELD.y; y < FIELD.y + FIELD.h; y += 30) {
      const band = Math.floor((y - FIELD.y) / 30);
      ctx.fillStyle =
        band % 2 === 0
          ? "rgba(255, 255, 255, 0.025)"
          : "rgba(3, 22, 12, 0.06)";
      ctx.fillRect(FIELD.x, y, FIELD.w, 15);
    }

    for (const dot of GRASS_DOTS) {
      ctx.globalAlpha = dot.alpha;
      ctx.fillStyle = "#e6ffd0";
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const glow = ctx.createRadialGradient(
      hole.cup.x,
      hole.cup.y,
      4,
      hole.cup.x,
      hole.cup.y,
      180,
    );
    glow.addColorStop(0, "rgba(220, 255, 180, 0.16)");
    glow.addColorStop(1, "rgba(220, 255, 180, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);

    // 沙坑
    for (const sand of hole.sands) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(
        sand.x,
        sand.y,
        sand.rx,
        sand.ry,
        -0.12,
        0,
        Math.PI * 2,
      );
      ctx.clip();
      const sandFill = ctx.createRadialGradient(
        sand.x - sand.rx * 0.3,
        sand.y - sand.ry * 0.4,
        2,
        sand.x,
        sand.y,
        sand.rx,
      );
      sandFill.addColorStop(0, "#f2dfb0");
      sandFill.addColorStop(0.7, "#e2c98f");
      sandFill.addColorStop(1, "#c9ac71");
      ctx.fillStyle = sandFill;
      ctx.fillRect(
        sand.x - sand.rx,
        sand.y - sand.ry,
        sand.rx * 2,
        sand.ry * 2,
      );
      ctx.globalAlpha = 0.32;
      ctx.strokeStyle = "#fff4d4";
      ctx.lineWidth = 1;
      for (let index = 0; index < 22; index += 1) {
        const angle = (index / 22) * Math.PI * 2 + index * 0.7;
        const radius = Math.sqrt((index + 1) / 22);
        ctx.beginPath();
        ctx.arc(
          sand.x + Math.cos(angle) * sand.rx * radius * 0.72,
          sand.y + Math.sin(angle) * sand.ry * radius * 0.7,
          0.7 + (index % 3) * 0.5,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.restore();
      ctx.beginPath();
      ctx.ellipse(
        sand.x,
        sand.y,
        sand.rx,
        sand.ry,
        -0.12,
        0,
        Math.PI * 2,
      );
      ctx.strokeStyle = "rgba(255, 245, 213, 0.38)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // 发球点
    ctx.save();
    ctx.translate(hole.tee.x, hole.tee.y);
    ctx.fillStyle = "rgba(4, 20, 11, 0.28)";
    ctx.beginPath();
    ctx.ellipse(0, 6, 15, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(239, 255, 214, 0.45)";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 障碍墙
    for (const wall of hole.walls) {
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.32)";
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 3;
      const fill = ctx.createLinearGradient(
        wall.x,
        wall.y,
        wall.x,
        wall.y + wall.h,
      );
      fill.addColorStop(0, "#f4ecd7");
      fill.addColorStop(0.45, "#e3d5b5");
      fill.addColorStop(1, "#c7b58c");
      ctx.fillStyle = fill;
      roundedRect(ctx, wall.x, wall.y, wall.w, wall.h, 4.5);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "rgba(72, 58, 33, 0.65)";
      ctx.lineWidth = 1;
      roundedRect(
        ctx,
        wall.x + 0.5,
        wall.y + 0.5,
        wall.w - 1,
        wall.h - 1,
        4,
      );
      ctx.stroke();
      ctx.globalAlpha = 0.24;
      ctx.strokeStyle = "#6c5a36";
      const horizontal = wall.w >= wall.h;
      const step = 13;
      ctx.beginPath();
      if (horizontal) {
        for (let x = wall.x + step; x < wall.x + wall.w; x += step) {
          ctx.moveTo(x, wall.y + 2);
          ctx.lineTo(x, wall.y + wall.h - 2);
        }
      } else {
        for (let y = wall.y + step; y < wall.y + wall.h; y += step) {
          ctx.moveTo(wall.x + 2, y);
          ctx.lineTo(wall.x + wall.w - 2, y);
        }
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    // 球洞与旗杆
    const cup = hole.cup;
    const cupGlow = ctx.createRadialGradient(
      cup.x,
      cup.y,
      2,
      cup.x,
      cup.y,
      30,
    );
    cupGlow.addColorStop(0, "rgba(198, 255, 160, 0.22)");
    cupGlow.addColorStop(1, "rgba(198, 255, 160, 0)");
    ctx.fillStyle = cupGlow;
    ctx.beginPath();
    ctx.arc(cup.x, cup.y, 30, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(cup.x, cup.y);
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 7;
    ctx.fillStyle = "#f7f0dc";
    ctx.beginPath();
    ctx.arc(0, 0, CUP_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
    const holeFill = ctx.createRadialGradient(-2, -2, 1, 0, 0, CUP_R);
    holeFill.addColorStop(0, "#17301c");
    holeFill.addColorStop(0.55, "#071309");
    holeFill.addColorStop(1, "#020704");
    ctx.fillStyle = holeFill;
    ctx.beginPath();
    ctx.arc(0, 0, CUP_R - 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(0, 0, CUP_R - 1.3, Math.PI * 0.15, Math.PI * 0.95);
    ctx.stroke();

    // 旗杆会随着时间轻微摆动。
    const sway = Math.sin(now * 0.0018) * 0.035;
    ctx.save();
    ctx.translate(0, -2);
    ctx.rotate(sway);
    ctx.strokeStyle = "rgba(245, 240, 220, 0.82)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -32);
    ctx.stroke();
    ctx.fillStyle = "#f7f0dc";
    ctx.beginPath();
    ctx.arc(0, -32, 2, 0, Math.PI * 2);
    ctx.fill();
    const flag = ctx.createLinearGradient(0, -30, 24, -14);
    flag.addColorStop(0, "#f7c948");
    flag.addColorStop(1, "#ef7d2f");
    ctx.fillStyle = flag;
    ctx.beginPath();
    ctx.moveTo(1, -30);
    ctx.quadraticCurveTo(13, -27, 24, -20);
    ctx.quadraticCurveTo(13, -17, 1, -15);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#3b2508";
    ctx.font = "700 9px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(run.holeIndex + 1), 10, -22.3);
    ctx.restore();
    ctx.restore();

    // 球迹
    for (let index = 0; index < run.ball.trail.length; index += 1) {
      const point = run.ball.trail[index];
      const ratio = (index + 1) / run.ball.trail.length;
      ctx.globalAlpha = ratio * 0.18;
      ctx.fillStyle = "#f8ffd8";
      ctx.beginPath();
      ctx.arc(point.x, point.y, BALL_R * 0.75 * ratio, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 高尔夫球
    const ballVisible =
      run.phase !== "sunk" || run.sinkTimer < 0.4;
    if (ballVisible) {
      const sinkProgress =
        run.phase === "sunk" ? clamp(run.sinkTimer / 0.4, 0, 1) : 0;
      const radius = BALL_R * (1 - sinkProgress * 0.85);
      const alpha = 1 - sinkProgress;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
      ctx.beginPath();
      ctx.ellipse(
        run.ball.x + 1.8,
        run.ball.y + 2.4,
        radius * 1.13,
        radius * 0.72,
        0.2,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      const ballFill = ctx.createRadialGradient(
        run.ball.x - radius * 0.36,
        run.ball.y - radius * 0.42,
        0.5,
        run.ball.x,
        run.ball.y,
        radius * 1.1,
      );
      ballFill.addColorStop(0, "#ffffff");
      ballFill.addColorStop(0.42, "#f6f8e9");
      ballFill.addColorStop(1, "#c9d1b6");
      ctx.fillStyle = ballFill;
      ctx.beginPath();
      ctx.arc(run.ball.x, run.ball.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
      ctx.lineWidth = 0.7;
      ctx.stroke();

      ctx.globalAlpha = alpha * 0.38;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(
        run.ball.x - radius * 0.32,
        run.ball.y - radius * 0.38,
        radius * 0.28,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.restore();
    }

    // 粒子
    ctx.save();
    for (const particle of run.particles) {
      const alpha = clamp(particle.life / particle.max, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      if (particle.shape === "star") {
        ctx.save();
        ctx.translate(particle.x, particle.y);
        ctx.rotate(alpha * 4);
        ctx.beginPath();
        ctx.moveTo(0, -particle.size * 2.1);
        ctx.lineTo(particle.size * 0.6, -particle.size * 0.5);
        ctx.lineTo(particle.size * 2.1, 0);
        ctx.lineTo(particle.size * 0.6, particle.size * 0.5);
        ctx.lineTo(0, particle.size * 2.1);
        ctx.lineTo(-particle.size * 0.6, particle.size * 0.5);
        ctx.lineTo(-particle.size * 2.1, 0);
        ctx.lineTo(-particle.size * 0.6, -particle.size * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // 瞄准辅助线
    const drag = dragRef.current;
    if (run.phase === "aim") {
      if (drag) {
        const aim = aimFromDrag(drag, run.ball);
        if (aim && aim.power > 0.02) {
          const length = 30 + aim.power * 175;
          const startX = run.ball.x + aim.dx * (BALL_R + 4);
          const startY = run.ball.y + aim.dy * (BALL_R + 4);
          ctx.save();
          ctx.strokeStyle = "rgba(245, 255, 210, 0.72)";
          ctx.lineWidth = 1.6;
          ctx.setLineDash([6, 7]);
          ctx.lineDashOffset = -now * 0.012;
          ctx.beginPath();
          ctx.moveTo(startX, startY);
          ctx.lineTo(
            startX + aim.dx * length,
            startY + aim.dy * length,
          );
          ctx.stroke();
          ctx.setLineDash([]);

          const arrowX = startX + aim.dx * length;
          const arrowY = startY + aim.dy * length;
          const perpX = -aim.dy;
          const perpY = aim.dx;
          ctx.fillStyle = "#ecfccb";
          ctx.beginPath();
          ctx.moveTo(arrowX + aim.dx * 9, arrowY + aim.dy * 9);
          ctx.lineTo(
            arrowX + perpX * 5 - aim.dx * 1,
            arrowY + perpY * 5 - aim.dy * 1,
          );
          ctx.lineTo(
            arrowX - perpX * 5 - aim.dx * 1,
            arrowY - perpY * 5 - aim.dy * 1,
          );
          ctx.closePath();
          ctx.fill();

          // 向后拉杆的皮筋。
          const pullX = run.ball.x - aim.dx * (12 + aim.power * 74);
          const pullY = run.ball.y - aim.dy * (12 + aim.power * 74);
          ctx.strokeStyle = "rgba(253, 230, 138, 0.5)";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(run.ball.x, run.ball.y);
          ctx.lineTo(pullX, pullY);
          ctx.stroke();
          ctx.fillStyle = "rgba(253, 230, 138, 0.9)";
          ctx.beginPath();
          ctx.arc(pullX, pullY, 2.6, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = `rgba(163, 230, 53, ${0.14 + aim.power * 0.5})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(
            run.ball.x,
            run.ball.y,
            BALL_R + 8,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * aim.power,
          );
          ctx.stroke();
          ctx.restore();
        }
      } else {
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.004);
        ctx.strokeStyle = `rgba(236, 252, 203, ${0.14 + pulse * 0.16})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(
          run.ball.x,
          run.ball.y,
          BALL_R + 7 + pulse * 3,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
    }

    // 左下角球洞标记
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = "#eaffd0";
    ctx.font = "700 8px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(
      `HOLE ${String(run.holeIndex + 1).padStart(2, "0")} · PAR ${hole.par}`,
      FIELD.x + 16,
      FIELD.y + FIELD.h - 14,
    );
    ctx.restore();

    ctx.restore();

    roundedRect(ctx, FIELD.x, FIELD.y, FIELD.w, FIELD.h, 24);
    ctx.strokeStyle = "rgba(220, 255, 190, 0.26)";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();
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
      draw();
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
    startedAtRef.current = null;
    dragRef.current = null;
    setPower(0);
    publish({ newBest: false, durationMs: 0, lastPoints: 0 });
  }, [activeVariant, publish]);

  const start = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "ready") return;
    run.phase = "aim";
    startedAtRef.current = Date.now();
    publish({ newBest: false, durationMs: 0 });
  }, [publish]);

  const restart = useCallback(() => {
    const run = createRun("aim");
    runRef.current = run;
    reportedRef.current = false;
    startedAtRef.current = Date.now();
    dragRef.current = null;
    setPower(0);
    publish({
      newBest: false,
      durationMs: 0,
      lastPoints: 0,
      phase: "aim",
    });
  }, [publish]);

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
      const phase = runRef.current.phase;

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
        if (phase === "ready") start();
        else if (phase === "over") restart();
        else if (phase === "sunk") advanceHole();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [advanceHole, restart, start]);

  const pointerWorld = (event: ReactPointerEvent<HTMLCanvasElement>): Vec | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    const layout = layoutRef.current;
    return {
      x: (event.clientX - rect.left - layout.ox) / layout.scale,
      y: (event.clientY - rect.top - layout.oy) / layout.scale,
    };
  };

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const run = runRef.current;
    if (run.phase !== "aim") return;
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
      // 少数 WebView 不支持捕获，松手时依然会收到 pointerup。
    }
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const run = runRef.current;
    if (run.phase !== "aim") return;
    const point = pointerWorld(event);
    if (!point) return;
    event.preventDefault();
    drag.x = point.x;
    drag.y = point.y;
    const aim = aimFromDrag(drag, run.ball);
    setPower(aim ? aim.power : 0);
  };

  const handlePointerEnd = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      launchBall();
    }
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  };

  const handlePointerCancel = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setPower(0);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  };

  const powerPercent = Math.round(power * 100);
  const powerLabel =
    power < 0.04 ? "待推杆" : power < 0.4 ? "轻推" : power < 0.78 ? "中推" : "全力";
  const canNext = ui.phase === "sunk";
  const bestTime =
    serverBestDuration && serverBestDuration > 0
      ? formatClock(serverBestDuration)
      : "—";

  return (
    <div
      className="sa-game sa-golf"
      data-testid="minigolf-game"
      style={accentStyle}
    >
      <header className="sa-topline">
        <div className="sa-brand">
          <span className="sa-brand-mark" aria-hidden="true">
            <b>⛳</b>
            <i />
          </span>
          <span className="sa-brand-copy">
            <small className="sa-eyebrow">MINI GOLF · 6 HOLES</small>
            <b className="sa-title">{game.name || "迷你高尔夫"}</b>
          </span>
        </div>
        <div className="sa-top-actions">
          <span className="sa-chip">
            第 {ui.holeIndex + 1} / {HOLES.length} 洞 · 标准 {currentHole.par}
          </span>
          <button
            type="button"
            className="sa-btn sa-icon-btn"
            data-testid="minigolf-restart"
            onClick={restart}
            aria-label="重新开始比赛"
            title="重开 (R)"
          >
            <Icon name="refresh" size={16} />
            <span>重开</span>
          </button>
        </div>
      </header>

      <div className="sa-hud sa-golf-hud">
        <div className="sa-stat sa-stat-score">
          <small>总分</small>
          <b data-testid="minigolf-score">{ui.score}</b>
        </div>
        <div className="sa-stat">
          <small>总杆</small>
          <b>{ui.totalStrokes}</b>
        </div>
        <div className="sa-stat">
          <small>标准杆</small>
          <b>{TOTAL_PAR}</b>
        </div>
        <div className="sa-stat">
          <small>本洞</small>
          <b>
            {ui.holeStrokes}
            <small> 杆</small>
          </b>
        </div>
        <div className="sa-stat sa-stat-best">
          <small>最高分</small>
          <b>{best}</b>
        </div>
      </div>

      <div className="sa-stage sa-golf-stage">
        <canvas
          ref={canvasRef}
          className="sa-canvas"
          data-testid="minigolf-canvas"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
        />

        {ui.phase === "ready" ? (
          <div className="sa-overlay" role="dialog" aria-modal="true">
            <div className="sa-card">
              <span className="sa-overlay-emblem" aria-hidden="true">
                ⛳
              </span>
              <small className="sa-kicker">PAOPAO LINKS · SIX HOLES</small>
              <b className="sa-overlay-title">拖杆，瞄准，一杆进洞</b>
              <p className="sa-overlay-copy">
                在球道上按住并向后拖动蓄力，松手推杆。利用反弹、弯道和沙坑，
                用尽量少的杆数打完 6 个洞。
              </p>
              <div className="sa-overlay-stats">
                <span>
                  <small>球洞</small>
                  <b>{HOLES.length}</b>
                </span>
                <span>
                  <small>标准杆</small>
                  <b>{TOTAL_PAR}</b>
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
                  onClick={start}
                  data-testid="minigolf-start"
                >
                  <Icon name="play" size={16} />
                  开始比赛
                </button>
              </div>
              <small className="sa-overlay-foot">
                {statPlays} 次挑战 · 最快完赛 {bestTime}
              </small>
            </div>
          </div>
        ) : null}

        {ui.phase === "sunk" ? (
          <div className="sa-toast" role="status">
            <span className="sa-toast-glyph" aria-hidden="true">
              ⛳
            </span>
            <span className="sa-toast-copy">
              <b>
                {isLastHole ? "最后一洞完成！" : `第 ${ui.holeIndex + 1} 洞进洞`}
              </b>
              <small>
                {ui.holeStrokes} 杆 · 本洞 +{ui.lastPoints} 分
              </small>
            </span>
            <button
              type="button"
              className="sa-btn sa-primary sa-toast-btn"
              onClick={advanceHole}
            >
              {isLastHole ? "查看成绩" : "下一洞"}
            </button>
          </div>
        ) : null}

        {ui.phase === "over" ? (
          <div className="sa-overlay" role="dialog" aria-modal="true">
            <div className="sa-card">
              <span className="sa-overlay-emblem" aria-hidden="true">
                🏆
              </span>
              <small className="sa-kicker">ROUND COMPLETE · 6 HOLES</small>
              <b className="sa-overlay-title">完赛成绩</b>
              {ui.newBest ? (
                <span className="sa-record">NEW RECORD · 新纪录</span>
              ) : null}
              <div className="sa-overlay-stats">
                <span>
                  <small>总分</small>
                  <b>{ui.score}</b>
                </span>
                <span>
                  <small>总杆</small>
                  <b>{ui.totalStrokes}</b>
                </span>
                <span>
                  <small>标准杆</small>
                  <b>{TOTAL_PAR}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(ui.durationMs)}</b>
                </span>
              </div>
              <p className="sa-overlay-copy">
                打完 6 个洞共 {ui.totalStrokes} 杆，相对标准杆
                {ui.totalStrokes - TOTAL_PAR === 0
                  ? "持平"
                  : ui.totalStrokes - TOTAL_PAR > 0
                    ? ` +${ui.totalStrokes - TOTAL_PAR}`
                    : ` ${ui.totalStrokes - TOTAL_PAR}`}
                。
              </p>
              <div className="sa-overlay-actions">
                <button
                  type="button"
                  className="sa-btn sa-primary"
                  onClick={restart}
                  data-testid="minigolf-again"
                >
                  <Icon name="refresh" size={16} />
                  再来一局
                </button>
              </div>
              <small className="sa-overlay-foot">
                最高分 {best} · 最快完赛 {bestTime}
              </small>
            </div>
          </div>
        ) : null}
      </div>

      <div className="sa-golf-controls">
        <div className="sa-power">
          <div className="sa-power-head">
            <span>
              <Icon name="flag" size={13} />
              推杆力度
            </span>
            <small className={power > 0.78 ? "sa-power-hot" : ""}>
              {powerLabel} · {powerPercent}%
            </small>
          </div>
          <div
            className="sa-power-track"
            role="progressbar"
            aria-label="推杆力度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={powerPercent}
          >
            <i
              className={power > 0.78 ? "sa-power-fill sa-hot" : "sa-power-fill"}
              style={{ width: `${powerPercent}%` }}
            />
          </div>
        </div>
        <button
          type="button"
          className="sa-btn sa-next-btn"
          onClick={advanceHole}
          disabled={!canNext}
          data-testid="minigolf-next"
        >
          <Icon name="play" size={15} />
          {isLastHole ? "查看成绩" : "下一洞"}
        </button>
      </div>

      <footer className="sa-foot">
        <span>
          <Icon name="help" size={13} />
          按住向后拖 · 松手推杆
        </span>
        <span className="sa-foot-desktop">
          6 洞 · 标准杆 {TOTAL_PAR} · <kbd>R</kbd> 重开
        </span>
      </footer>
    </div>
  );
}
