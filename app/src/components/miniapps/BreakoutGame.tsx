import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./arcade.css";

type Phase = "ready" | "playing" | "paused" | "over";

type Brick = {
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  color: string;
};

type Ball = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  speed: number;
  stuck: boolean;
  trail: Array<{ x: number; y: number }>;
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

type Layout = {
  w: number;
  h: number;
  scale: number;
  worldW: number;
  worldH: number;
  fieldX: number;
  fieldW: number;
};

type Run = {
  phase: Phase;
  score: number;
  lives: number;
  level: number;
  bricks: Brick[];
  ball: Ball;
  paddleX: number;
  particles: Particle[];
  fieldX: number;
  fieldW: number;
  bannerUntil: number;
  bannerText: string;
  stuckAt: number;
};

type Ui = {
  phase: Phase;
  score: number;
  lives: number;
  level: number;
  stuck: boolean;
  durationMs: number;
  newBest: boolean;
};

const MIN_WORLD_W = 480;
const MIN_WORLD_H = 360;
const FIELD_MAX_W = 620;
const BALL_R = 7;
const PADDLE_H = 12;
const BASE_SPEED = 300;
const MAX_SPEED = 720;
const LIVES = 3;
const STAR_COUNT = 54;
const BRICK_COLORS = [
  "#ff5d73",
  "#ff9f43",
  "#ffe066",
  "#4ade80",
  "#2fd4e6",
  "#c084fc",
];

/** 用正弦散列生成固定的星空，避免每次重绘闪烁。 */
const STARS = Array.from({ length: STAR_COUNT }, (_, index) => {
  const noise = (seed: number) => {
    const value = Math.sin(seed * 12.9898) * 43758.5453;
    return value - Math.floor(value);
  };
  return {
    x: noise(index + 1),
    y: noise(index + 101) * 0.84,
    r: 0.6 + noise(index + 201) * 1.5,
    a: 0.18 + noise(index + 301) * 0.52,
  };
});

const DEFAULT_LAYOUT: Layout = {
  w: 640,
  h: 480,
  scale: 4 / 3,
  worldW: MIN_WORLD_W,
  worldH: MIN_WORLD_H,
  fieldX: 0,
  fieldW: MIN_WORLD_W,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function paddleTop(layout: Layout): number {
  return layout.worldH - 34;
}

function paddleWidth(layout: Layout): number {
  return clamp(layout.fieldW * 0.19, 74, 112);
}

function baseSpeed(level: number): number {
  return Math.min(MAX_SPEED, BASE_SPEED + (level - 1) * 28);
}

/** 画布按「至少 480 × 360」的世界坐标展开，多出来的部分留给边框。 */
function computeLayout(width: number, height: number): Layout {
  const scale = Math.min(width / MIN_WORLD_W, height / MIN_WORLD_H);
  const safeScale = scale > 0 ? scale : 1;
  const worldW = width / safeScale;
  const worldH = height / safeScale;
  const fieldW = Math.min(worldW, FIELD_MAX_W);
  return {
    w: width,
    h: height,
    scale: safeScale,
    worldW,
    worldH,
    fieldX: (worldW - fieldW) / 2,
    fieldW,
  };
}

function buildBricks(level: number, layout: Layout): Brick[] {
  const rows = 4 + Math.min(2, Math.floor((level - 1) / 2));
  const cols = Math.max(6, Math.min(11, Math.round(layout.fieldW / 62)));
  const gap = 5;
  const padding = 14;
  const top = 56;
  const height = 18;
  const width = (layout.fieldW - padding * 2 - gap * (cols - 1)) / cols;
  const bricks: Brick[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const armored =
        (level >= 3 && row === 0) || (level >= 5 && row < 2 && col % 2 === 0);
      bricks.push({
        x: layout.fieldX + padding + col * (width + gap),
        y: top + row * (height + gap),
        w: width,
        h: height,
        hp: armored ? 2 : 1,
        maxHp: armored ? 2 : 1,
        color: BRICK_COLORS[(row + level - 1) % BRICK_COLORS.length],
      });
    }
  }
  return bricks;
}

function createBall(layout: Layout, paddleX: number, level: number): Ball {
  return {
    x: paddleX,
    y: paddleTop(layout) - BALL_R - 7,
    vx: 0,
    vy: 0,
    r: BALL_R,
    speed: baseSpeed(level),
    stuck: true,
    trail: [],
  };
}

function createRun(phase: Phase, layout: Layout): Run {
  const paddleX = layout.fieldX + layout.fieldW / 2;
  return {
    phase,
    score: 0,
    lives: LIVES,
    level: 1,
    bricks: buildBricks(1, layout),
    ball: createBall(layout, paddleX, 1),
    paddleX,
    particles: [],
    fieldX: layout.fieldX,
    fieldW: layout.fieldW,
    bannerUntil: 0,
    bannerText: "",
    stuckAt: performance.now(),
  };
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

function spawnBurst(run: Run, brick: Brick) {
  const count = 9;
  for (let index = 0; index < count; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const power = 40 + Math.random() * 150;
    run.particles.push({
      x: brick.x + brick.w / 2,
      y: brick.y + brick.h / 2,
      vx: Math.cos(angle) * power,
      vy: Math.sin(angle) * power,
      life: 0.4 + Math.random() * 0.45,
      max: 0.85,
      size: 1.4 + Math.random() * 2.4,
      color: brick.color,
    });
  }
  if (run.particles.length > 120) {
    run.particles.splice(0, run.particles.length - 120);
  }
}

function launchBall(run: Run) {
  const ball = run.ball;
  if (!ball.stuck) return;
  const angle = (Math.random() - 0.5) * 0.42;
  ball.stuck = false;
  ball.vx = Math.sin(angle) * ball.speed;
  ball.vy = -Math.cos(angle) * ball.speed;
  ball.trail = [];
}

export function BreakoutGame({
  game,
  me,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = variant?.trim() ? variant.trim() : game.defaultVariant;
  const bestKey = `paopao:breakout-best:v1:${me.id}:${activeVariant}`;
  const variantLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ??
    activeVariant;

  const [boot] = useState<Run>(() => createRun("ready", DEFAULT_LAYOUT));
  const runRef = useRef<Run>(boot);
  const [ui, setUi] = useState<Ui>({
    phase: "ready",
    score: 0,
    lives: LIVES,
    level: 1,
    stuck: true,
    durationMs: 0,
    newBest: false,
  });
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const layoutRef = useRef<Layout>(DEFAULT_LAYOUT);
  const startedAtRef = useRef<number | null>(null);
  const pausedAtRef = useRef<number | null>(null);
  const pausedAccumRef = useRef(0);
  const reportedRef = useRef(false);
  const activePointerRef = useRef<number | null>(null);
  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;
  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;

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

  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ??
    stat?.bestScore ??
    0;
  const statBestRef = useRef(statBest);
  statBestRef.current = statBest;

  const best = Math.max(statBest, localBest, ui.score);

  const accentStyle = {
    "--arc-accent": game.accent || "#ff6b35",
    "--arc-accent-2": game.accent2 || "#f7c59f",
    "--arc-deep": game.deep || "#1c0d1c",
  } as CSSProperties;

  const publish = useCallback((patch?: Partial<Ui>) => {
    const current = runRef.current;
    setUi((previous) => ({
      ...previous,
      phase: current.phase,
      score: current.score,
      lives: current.lives,
      level: current.level,
      stuck: current.ball.stuck,
      ...patch,
    }));
  }, []);

  const elapsedMs = useCallback(() => {
    if (startedAtRef.current === null) return 0;
    const end = pausedAtRef.current ?? Date.now();
    return Math.max(0, end - startedAtRef.current - pausedAccumRef.current);
  }, []);

  const finish = useCallback(() => {
    const current = runRef.current;
    if (current.phase === "over") return;
    current.phase = "over";
    const duration = Math.round(elapsedMs());
    const finalScore = current.score;
    const isNewBest =
      finalScore > Math.max(statBestRef.current, localBestRef.current);
    if (isNewBest) {
      localBestRef.current = finalScore;
      setLocalBest((previous) => Math.max(previous, finalScore));
      writeStoredBest(bestKeyRef.current, finalScore);
    }
    publish({
      phase: "over",
      durationMs: duration,
      newBest: isNewBest,
      stuck: false,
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
      durationMs: duration,
      detail: `第 ${current.level} 关 · 剩余 ${Math.max(0, current.lives)} 条命`,
    });
    props.onNotice(
      isNewBest
        ? `新纪录！${finalScore} 分，已记入战绩`
        : `本局 ${finalScore} 分 · 第 ${current.level} 关，已记入战绩`,
    );
  }, [elapsedMs, publish]);

  const resetRun = useCallback(
    (playNow: boolean) => {
      const next = createRun(playNow ? "playing" : "ready", layoutRef.current);
      runRef.current = next;
      reportedRef.current = false;
      startedAtRef.current = playNow ? Date.now() : null;
      pausedAtRef.current = null;
      pausedAccumRef.current = 0;
      activePointerRef.current = null;
      publish({
        phase: next.phase,
        score: 0,
        lives: LIVES,
        level: 1,
        stuck: true,
        durationMs: 0,
        newBest: false,
      });
    },
    [publish],
  );

  const start = useCallback(() => {
    if (runRef.current.phase !== "ready") return;
    resetRun(true);
  }, [resetRun]);

  const restart = useCallback(() => {
    resetRun(true);
  }, [resetRun]);

  const pause = useCallback(() => {
    const current = runRef.current;
    if (current.phase !== "playing") return;
    current.phase = "paused";
    pausedAtRef.current = Date.now();
    activePointerRef.current = null;
    publish();
  }, [publish]);

  const resume = useCallback(() => {
    const current = runRef.current;
    if (current.phase !== "paused") return;
    if (pausedAtRef.current !== null) {
      pausedAccumRef.current += Date.now() - pausedAtRef.current;
      pausedAtRef.current = null;
    }
    current.phase = "playing";
    if (current.ball.stuck) current.stuckAt = performance.now();
    publish();
  }, [publish]);

  const togglePause = useCallback(() => {
    if (runRef.current.phase === "playing") pause();
    else if (runRef.current.phase === "paused") resume();
  }, [pause, resume]);

  const launch = useCallback(() => {
    const current = runRef.current;
    if (current.phase !== "playing" || !current.ball.stuck) return;
    launchBall(current);
    publish({ stuck: false });
  }, [publish]);

  const movePaddleTo = useCallback((clientX: number) => {
    const canvas = canvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || layout.w <= 0) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const worldX = ((clientX - rect.left) / rect.width) * layout.worldW;
    const current = runRef.current;
    const half = paddleWidth(layout) / 2;
    current.paddleX = clamp(
      worldX,
      layout.fieldX + half,
      layout.fieldX + layout.fieldW - half,
    );
    if (current.ball.stuck) {
      current.ball.x = current.paddleX;
    }
  }, []);

  const movePaddleBy = useCallback((delta: number) => {
    const layout = layoutRef.current;
    const current = runRef.current;
    const half = paddleWidth(layout) / 2;
    current.paddleX = clamp(
      current.paddleX + delta,
      layout.fieldX + half,
      layout.fieldX + layout.fieldW - half,
    );
    if (current.ball.stuck) {
      current.ball.x = current.paddleX;
    }
  }, []);

  const levelClear = useCallback(
    (current: Run, layout: Layout) => {
      current.level += 1;
      current.score += 120;
      current.bricks = buildBricks(current.level, layout);
      current.ball = createBall(layout, current.paddleX, current.level);
      current.paddleX = clamp(
        current.paddleX,
        layout.fieldX + paddleWidth(layout) / 2,
        layout.fieldX + layout.fieldW - paddleWidth(layout) / 2,
      );
      current.stuckAt = performance.now();
      current.bannerUntil = performance.now() + 1600;
      current.bannerText = `第 ${current.level} 关`;
      publish({
        level: current.level,
        score: current.score,
        stuck: true,
      });
    },
    [publish],
  );

  const hitBrick = useCallback(
    (current: Run, index: number, layout: Layout): boolean => {
      const brick = current.bricks[index];
      if (!brick) return false;
      brick.hp -= 1;
      const destroyed = brick.hp <= 0;
      current.score += destroyed ? 15 : 5;
      if (destroyed) {
        current.bricks.splice(index, 1);
        spawnBurst(current, brick);
      }
      const ball = current.ball;
      ball.speed = Math.min(MAX_SPEED, ball.speed + 2.5);
      const magnitude = Math.hypot(ball.vx, ball.vy) || 1;
      ball.vx = (ball.vx / magnitude) * ball.speed;
      ball.vy = (ball.vy / magnitude) * ball.speed;
      publish({ score: current.score });
      if (current.bricks.length === 0) {
        levelClear(current, layout);
        return true;
      }
      return false;
    },
    [levelClear, publish],
  );

  const loseLife = useCallback(
    (current: Run, layout: Layout) => {
      current.lives -= 1;
      current.ball = createBall(
        layout,
        current.paddleX,
        Math.max(1, current.level),
      );
      current.stuckAt = performance.now();
      current.particles = [];
      current.bannerUntil = performance.now() + 1200;
      current.bannerText =
        current.lives > 0 ? `还剩 ${current.lives} 条命` : "生命耗尽";
      if (current.lives <= 0) {
        publish({ lives: 0, stuck: false, score: current.score });
        finish();
        return;
      }
      publish({ lives: current.lives, stuck: true, score: current.score });
    },
    [finish, publish],
  );

  const update = useCallback(
    (dt: number) => {
      const current = runRef.current;
      if (current.phase !== "playing") return;
      const layout = layoutRef.current;
      const now = performance.now();
      const top = paddleTop(layout);
      const half = paddleWidth(layout) / 2;

      for (let index = current.particles.length - 1; index >= 0; index -= 1) {
        const particle = current.particles[index];
        particle.life -= dt;
        if (particle.life <= 0) {
          current.particles.splice(index, 1);
          continue;
        }
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += 260 * dt;
        particle.vx *= 0.985;
      }

      current.paddleX = clamp(
        current.paddleX,
        layout.fieldX + half,
        layout.fieldX + layout.fieldW - half,
      );

      const ball = current.ball;
      if (ball.stuck) {
        ball.x = current.paddleX;
        ball.y = top - ball.r - 7;
        ball.trail = [];
        // 发球提示停留太久会让节奏拖沓，2.2 秒后自动开球。
        if (now - current.stuckAt > 2200) {
          launchBall(current);
          publish({ stuck: false });
        }
        return;
      }

      ball.trail.push({ x: ball.x, y: ball.y });
      if (ball.trail.length > 9) ball.trail.shift();

      let remaining = dt;
      while (remaining > 0.0001) {
        const step = Math.min(remaining, 1 / 120);
        remaining -= step;
        ball.x += ball.vx * step;
        ball.y += ball.vy * step;

        const left = layout.fieldX;
        const right = layout.fieldX + layout.fieldW;
        if (ball.x - ball.r < left) {
          ball.x = left + ball.r;
          ball.vx = Math.abs(ball.vx);
        } else if (ball.x + ball.r > right) {
          ball.x = right - ball.r;
          ball.vx = -Math.abs(ball.vx);
        }
        if (ball.y - ball.r < 3) {
          ball.y = 3 + ball.r;
          ball.vy = Math.abs(ball.vy);
        }

        if (
          ball.vy > 0 &&
          ball.y + ball.r >= top &&
          ball.y - ball.r <= top + PADDLE_H &&
          ball.x + ball.r >= current.paddleX - half &&
          ball.x - ball.r <= current.paddleX + half
        ) {
          ball.y = top - ball.r - 0.5;
          const offset = clamp(
            (ball.x - current.paddleX) / half,
            -1,
            1,
          );
          const angle = offset * 1.04;
          ball.speed = Math.min(MAX_SPEED, ball.speed + 5);
          ball.vx = Math.sin(angle) * ball.speed;
          ball.vy = -Math.cos(angle) * ball.speed;
        }

        for (let index = 0; index < current.bricks.length; index += 1) {
          const brick = current.bricks[index];
          const closestX = clamp(ball.x, brick.x, brick.x + brick.w);
          const closestY = clamp(ball.y, brick.y, brick.y + brick.h);
          const dx = ball.x - closestX;
          const dy = ball.y - closestY;
          if (dx * dx + dy * dy > ball.r * ball.r) continue;

          const overlapLeft = ball.x + ball.r - brick.x;
          const overlapRight = brick.x + brick.w - (ball.x - ball.r);
          const overlapTop = ball.y + ball.r - brick.y;
          const overlapBottom = brick.y + brick.h - (ball.y - ball.r);
          const pushX = Math.min(overlapLeft, overlapRight);
          const pushY = Math.min(overlapTop, overlapBottom);
          if (pushX < pushY) {
            if (overlapLeft < overlapRight) {
              ball.x -= pushX;
              ball.vx = -Math.abs(ball.vx);
            } else {
              ball.x += pushX;
              ball.vx = Math.abs(ball.vx);
            }
          } else if (overlapTop < overlapBottom) {
            ball.y -= pushY;
            ball.vy = -Math.abs(ball.vy);
          } else {
            ball.y += pushY;
            ball.vy = Math.abs(ball.vy);
          }

          const cleared = hitBrick(current, index, layout);
          if (cleared) return;
          break;
        }

        if (ball.y - ball.r > layout.worldH) {
          loseLife(current, layout);
          return;
        }
      }
    },
    [hitBrick, levelClear, loseLife, publish],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!canvas || !ctx || size.w < 2 || size.h < 2) return;

    const layout = computeLayout(size.w, size.h);
    layoutRef.current = layout;
    const current = runRef.current;

    if (
      Math.abs(current.fieldW - layout.fieldW) > 0.5 ||
      Math.abs(current.fieldX - layout.fieldX) > 0.5
    ) {
      current.fieldW = layout.fieldW;
      current.fieldX = layout.fieldX;
      current.bricks = buildBricks(current.level, layout);
      current.paddleX = layout.fieldX + layout.fieldW / 2;
      if (current.ball.stuck) {
        current.ball.x = current.paddleX;
        current.ball.y = paddleTop(layout) - current.ball.r - 7;
      }
    }

    const now = performance.now();
    const top = paddleTop(layout);
    const half = paddleWidth(layout) / 2;
    const accent = "#ff6b35";

    ctx.clearRect(0, 0, size.w, size.h);

    const page = ctx.createLinearGradient(0, 0, 0, size.h);
    page.addColorStop(0, "#141a38");
    page.addColorStop(0.55, "#0a0e22");
    page.addColorStop(1, "#050712");
    ctx.fillStyle = page;
    ctx.fillRect(0, 0, size.w, size.h);

    ctx.save();
    ctx.scale(layout.scale, layout.scale);

    ctx.fillStyle = "rgba(3, 5, 14, 0.55)";
    ctx.fillRect(0, 0, layout.fieldX, layout.worldH);
    ctx.fillRect(
      layout.fieldX + layout.fieldW,
      0,
      layout.worldW - layout.fieldX - layout.fieldW,
      layout.worldH,
    );

    roundedRect(ctx, layout.fieldX, 0, layout.fieldW, layout.worldH, 16);
    ctx.save();
    ctx.clip();

    const field = ctx.createLinearGradient(0, 0, 0, layout.worldH);
    field.addColorStop(0, "#101a3e");
    field.addColorStop(0.5, "#0a0f28");
    field.addColorStop(1, "#060814");
    ctx.fillStyle = field;
    ctx.fillRect(layout.fieldX, 0, layout.fieldW, layout.worldH);

    const glow = ctx.createRadialGradient(
      layout.fieldX + layout.fieldW / 2,
      0,
      10,
      layout.fieldX + layout.fieldW / 2,
      0,
      layout.worldH * 0.85,
    );
    glow.addColorStop(0, "rgba(255, 107, 53, 0.2)");
    glow.addColorStop(1, "rgba(255, 107, 53, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(layout.fieldX, 0, layout.fieldW, layout.worldH);

    for (let index = 0; index < STARS.length; index += 1) {
      const star = STARS[index];
      ctx.globalAlpha =
        star.a * (0.72 + 0.28 * Math.sin(now * 0.0014 + index));
      ctx.fillStyle = "#dff4ff";
      ctx.beginPath();
      ctx.arc(
        layout.fieldX + star.x * layout.fieldW,
        star.y * layout.worldH,
        star.r,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = "rgba(84, 200, 255, 0.08)";
    ctx.lineWidth = 1;
    for (let y = 24; y < layout.worldH; y += 28) {
      ctx.beginPath();
      ctx.moveTo(layout.fieldX, y);
      ctx.lineTo(layout.fieldX + layout.fieldW, y);
      ctx.stroke();
    }

    for (const brick of current.bricks) {
      ctx.save();
      ctx.globalAlpha = brick.hp < brick.maxHp ? 0.66 : 1;
      ctx.fillStyle = brick.color;
      roundedRect(ctx, brick.x, brick.y, brick.w, brick.h, 4);
      ctx.fill();
      const shade = ctx.createLinearGradient(
        brick.x,
        brick.y,
        brick.x,
        brick.y + brick.h,
      );
      shade.addColorStop(0, "rgba(255, 255, 255, 0.36)");
      shade.addColorStop(0.45, "rgba(255, 255, 255, 0)");
      shade.addColorStop(1, "rgba(0, 0, 0, 0.35)");
      ctx.fillStyle = shade;
      roundedRect(ctx, brick.x, brick.y, brick.w, brick.h, 4);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
      ctx.lineWidth = 1;
      roundedRect(ctx, brick.x, brick.y, brick.w, brick.h, 4);
      ctx.stroke();
      if (brick.hp < brick.maxHp) {
        ctx.strokeStyle = "rgba(8, 4, 16, 0.62)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(brick.x + brick.w * 0.48, brick.y + 1);
        ctx.lineTo(brick.x + brick.w * 0.42, brick.y + brick.h - 1);
        ctx.moveTo(brick.x + brick.w * 0.72, brick.y + 2);
        ctx.lineTo(brick.x + brick.w * 0.64, brick.y + brick.h * 0.6);
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const particle of current.particles) {
      ctx.globalAlpha = clamp(particle.life / particle.max, 0, 1);
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (let index = 0; index < current.ball.trail.length; index += 1) {
      const point = current.ball.trail[index];
      const ratio = (index + 1) / current.ball.trail.length;
      ctx.globalAlpha = 0.12 * ratio;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(point.x, point.y, current.ball.r * ratio, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.shadowColor = "rgba(255, 107, 53, 0.7)";
    ctx.shadowBlur = 16;
    const paddleFill = ctx.createLinearGradient(
      0,
      top,
      0,
      top + PADDLE_H,
    );
    paddleFill.addColorStop(0, "#ffd8b4");
    paddleFill.addColorStop(0.45, "#ff9a55");
    paddleFill.addColorStop(1, "#d9481f");
    ctx.fillStyle = paddleFill;
    roundedRect(
      ctx,
      current.paddleX - half,
      top,
      half * 2,
      PADDLE_H,
      6,
    );
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "rgba(255, 255, 255, 0.52)";
    roundedRect(
      ctx,
      current.paddleX - half + 7,
      top + 2.5,
      half * 2 - 14,
      2.2,
      1.1,
    );
    ctx.fill();

    ctx.save();
    ctx.shadowColor = "rgba(255, 210, 150, 0.9)";
    ctx.shadowBlur = 18;
    const ballFill = ctx.createRadialGradient(
      current.ball.x - 2,
      current.ball.y - 2.5,
      0.5,
      current.ball.x,
      current.ball.y,
      current.ball.r,
    );
    ballFill.addColorStop(0, "#ffffff");
    ballFill.addColorStop(0.55, "#ffe4c4");
    ballFill.addColorStop(1, "#ff8a3d");
    ctx.fillStyle = ballFill;
    ctx.beginPath();
    ctx.arc(
      current.ball.x,
      current.ball.y,
      current.ball.r,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    if (now < current.bannerUntil) {
      const left = current.bannerUntil - now;
      const alpha = Math.min(1, left / 260);
      ctx.globalAlpha = alpha;
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(255, 107, 53, 0.8)";
      ctx.shadowBlur = 18;
      ctx.fillStyle = "#fff6ec";
      ctx.font = "700 24px system-ui, -apple-system, sans-serif";
      ctx.fillText(
        current.bannerText,
        layout.fieldX + layout.fieldW / 2,
        layout.worldH * 0.42,
      );
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(255, 231, 209, 0.7)";
      ctx.font = "600 10px system-ui, -apple-system, sans-serif";
      ctx.fillText(
        "BREAKOUT",
        layout.fieldX + layout.fieldW / 2,
        layout.worldH * 0.42 + 20,
      );
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    roundedRect(ctx, layout.fieldX, 0, layout.fieldW, layout.worldH, 16);
    ctx.strokeStyle = "rgba(92, 214, 255, 0.28)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 107, 53, 0.24)";
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.restore();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) return;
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
      const delta = Math.min(0.033, Math.max(0, (now - last) / 1000));
      last = now;
      update(delta);
      draw();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [draw, update]);

  useEffect(() => {
    setLocalBest(readStoredBest(bestKey));
  }, [bestKey]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) pause();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [pause]);

  const previousVariantRef = useRef(activeVariant);
  useEffect(() => {
    if (previousVariantRef.current === activeVariant) return;
    previousVariantRef.current = activeVariant;
    resetRun(false);
  }, [activeVariant, resetRun]);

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

      if (key === "p") {
        if (event.repeat) return;
        event.preventDefault();
        togglePause();
        return;
      }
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
        const phase = runRef.current.phase;
        if (phase === "ready") start();
        else if (phase === "paused") resume();
        else if (phase === "over") restart();
        else launch();
        return;
      }
      if (runRef.current.phase !== "playing") return;
      if (event.key === "ArrowLeft" || key === "a") {
        event.preventDefault();
        movePaddleBy(-26);
      } else if (event.key === "ArrowRight" || key === "d") {
        event.preventDefault();
        movePaddleBy(26);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [launch, movePaddleBy, restart, resume, start, togglePause]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (runRef.current.phase !== "playing") return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    activePointerRef.current = event.pointerId;
    movePaddleTo(event.clientX);
    launch();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (runRef.current.phase !== "playing") return;
    if (
      event.pointerType === "touch" &&
      activePointerRef.current !== event.pointerId
    ) {
      return;
    }
    movePaddleTo(event.clientX);
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current === event.pointerId) {
      activePointerRef.current = null;
    }
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  };

  const canPause = ui.phase === "playing" || ui.phase === "paused";
  const paused = ui.phase === "paused";
  const hearts = Array.from({ length: LIVES }, (_, index) => index < ui.lives);

  return (
    <div
      className="arc-game arc-breakout"
      data-testid="breakout-game"
      style={accentStyle}
    >
      <div className="arc-toolbar">
        <div className="arc-brand">
          <small className="arc-eyebrow">{game.en || "BREAKOUT"}</small>
          <b className="arc-title">{game.name || "打砖块"}</b>
        </div>
        <div className="arc-toolbar-actions">
          {game.variants.length > 1 ? (
            <div className="arc-segments" role="tablist" aria-label="难度">
              {game.variants.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={item.id === activeVariant}
                  className={`arc-segment${item.id === activeVariant ? " arc-active" : ""}`}
                  onClick={() => {
                    if (item.id === activeVariant) return;
                    onVariantChange(item.id);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="arc-chip">{variantLabel}</span>
          )}
          <button
            type="button"
            className="arc-btn"
            onClick={togglePause}
            disabled={!canPause}
            aria-label={paused ? "继续游戏" : "暂停游戏"}
          >
            <Icon name={paused ? "play" : "pause"} size={15} />
            <span>{paused ? "继续" : "暂停"}</span>
          </button>
          <button
            type="button"
            className="arc-btn"
            data-testid="breakout-restart"
            onClick={restart}
            aria-label="重新开始一局"
          >
            <Icon name="refresh" size={15} />
            <span>重开</span>
          </button>
        </div>
      </div>

      <div className="arc-hud">
        <div className="arc-stat arc-stat-score">
          <small>分数</small>
          <b data-testid="breakout-score">{ui.score}</b>
        </div>
        <div className="arc-stat">
          <small>最高分</small>
          <b>{best}</b>
        </div>
        <div className="arc-stat">
          <small>生命</small>
          <b className="arc-hearts" aria-label={`剩余 ${ui.lives} 条命`}>
            {hearts.map((alive, index) => (
              <span
                key={index}
                className={alive ? "arc-on" : ""}
                aria-hidden="true"
              >
                ♥
              </span>
            ))}
          </b>
        </div>
        <div className="arc-stat">
          <small>关卡</small>
          <b>{ui.level}</b>
        </div>
      </div>

      <div
        className="arc-stage arc-breakout-stage"
        role="application"
        tabIndex={0}
        aria-label="打砖块：拖动挡板接球，点击或按空格发球，方向键也可以移动挡板"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
      >
        <canvas
          ref={canvasRef}
          className="arc-canvas"
          data-testid="breakout-canvas"
          aria-hidden="true"
        />

        {ui.phase === "playing" && ui.stuck ? (
          <div className="arc-tap-hint" aria-hidden="true">
            点击 / 空格发球
          </div>
        ) : null}

        {ui.phase === "ready" ? (
          <div className="arc-overlay" role="status">
            <div className="arc-overlay-card">
              <span className="arc-overlay-art" aria-hidden="true">
                🧱
              </span>
              <div className="arc-overlay-heading">
                <small>BREAKOUT</small>
                <b>打光这面墙</b>
              </div>
              <p className="arc-overlay-copy">
                拖动挡板反弹小球，打掉所有砖块进入下一关。
                球速会越来越快，别让小球掉下去。
              </p>
              <div className="arc-overlay-actions">
                <button
                  type="button"
                  className="arc-btn arc-primary"
                  data-testid="breakout-start"
                  onClick={start}
                >
                  <Icon name="play" size={15} />
                  开始游戏
                </button>
              </div>
              <small className="arc-overlay-foot">
                历史最高 {best} 分 · 3 条命
              </small>
            </div>
          </div>
        ) : null}

        {ui.phase === "paused" ? (
          <div className="arc-overlay" role="status">
            <div className="arc-overlay-card">
              <span className="arc-overlay-art" aria-hidden="true">
                ⏸
              </span>
              <div className="arc-overlay-heading">
                <small>PAUSED</small>
                <b>暂停一下</b>
              </div>
              <p className="arc-overlay-copy">
                继续后小球和计时都会接上，挡板保持原位。
              </p>
              <div className="arc-overlay-actions">
                <button
                  type="button"
                  className="arc-btn arc-primary"
                  onClick={resume}
                >
                  <Icon name="play" size={15} />
                  继续
                </button>
                <button type="button" className="arc-btn" onClick={restart}>
                  重开
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {ui.phase === "over" ? (
          <div className="arc-overlay" role="status">
            <div className="arc-overlay-card">
              <span className="arc-overlay-art" aria-hidden="true">
                🏁
              </span>
              <div className="arc-overlay-heading">
                <small>GAME OVER</small>
                <b>生命耗尽</b>
              </div>
              {ui.newBest ? (
                <span className="arc-new-record">新纪录</span>
              ) : null}
              <div className="arc-overlay-stats">
                <span>
                  <small>本局</small>
                  <b>{ui.score}</b>
                </span>
                <span>
                  <small>关卡</small>
                  <b>{ui.level}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(ui.durationMs)}</b>
                </span>
              </div>
              <p className="arc-overlay-foot arc-overlay-foot-wide">
                最高分 {best} · 打掉 {ui.level - 1} 面砖墙
              </p>
              <div className="arc-overlay-actions">
                <button
                  type="button"
                  className="arc-btn arc-primary"
                  onClick={restart}
                >
                  <Icon name="refresh" size={15} />
                  再来一局
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="arc-foot">
        <span>
          <Icon name="help" size={13} />
          拖动挡板 · 点击 / 空格发球
        </span>
        <span className="arc-foot-desktop">
          ← → 移动挡板 · P 暂停 · R 重开
        </span>
      </div>
    </div>
  );
}
