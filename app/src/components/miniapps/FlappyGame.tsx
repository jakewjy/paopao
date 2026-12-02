import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./arcade.css";

type Phase = "ready" | "playing" | "paused" | "over";

type Pipe = {
  x: number;
  gapY: number;
  scored: boolean;
};

type Layout = {
  w: number;
  h: number;
  scale: number;
  worldW: number;
  worldH: number;
};

type Run = {
  phase: Phase;
  score: number;
  birdY: number;
  vy: number;
  rotation: number;
  pipes: Pipe[];
  distance: number;
  time: number;
  launched: boolean;
  worldW: number;
  worldH: number;
};

type Ui = {
  phase: Phase;
  score: number;
  launched: boolean;
  durationMs: number;
  newBest: boolean;
};

const MIN_WORLD_W = 400;
const MIN_WORLD_H = 640;
const BIRD_R = 13;
const HIT_R = 9.5;
const GRAVITY = 1500;
const FLAP_VY = -430;
const MAX_FALL = 980;
const PIPE_W = 64;
const PIPE_SPACING = 232;
const GROUND_H = 52;
const BASE_SPEED = 170;

const DEFAULT_LAYOUT: Layout = {
  w: 420,
  h: 640,
  scale: 1,
  worldW: 420,
  worldH: 640,
};

const CLOUDS = Array.from({ length: 7 }, (_, index) => {
  const noise = (seed: number) => {
    const value = Math.sin(seed * 23.417) * 19473.123;
    return value - Math.floor(value);
  };
  return {
    x: noise(index + 5),
    y: 0.06 + noise(index + 55) * 0.42,
    size: 0.7 + noise(index + 105) * 0.9,
    speed: 0.08 + noise(index + 155) * 0.12,
  };
});

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function gapSize(score: number): number {
  return Math.max(136, 176 - score * 2.2);
}

function pipeSpeed(score: number): number {
  return BASE_SPEED + Math.min(130, score * 5);
}

function computeLayout(width: number, height: number): Layout {
  // 横屏短画布如果仍按 640 单位高缩放，小鸟只有不到 10px。
  // 这里按画布比例换一套更矮的世界高度，保证横屏也能看清管道和鸟。
  const designHeight =
    width / Math.max(1, height) > 1.45 ? 480 : MIN_WORLD_H;
  const scale = Math.min(width / MIN_WORLD_W, height / designHeight);
  const safeScale = scale > 0 ? scale : 1;
  return {
    w: width,
    h: height,
    scale: safeScale,
    worldW: width / safeScale,
    worldH: height / safeScale,
  };
}

function birdX(layout: Layout): number {
  return clamp(layout.worldW * 0.26, 100, 220);
}

function floorY(layout: Layout): number {
  return layout.worldH - GROUND_H;
}

function makePipe(x: number, layout: Layout, gap: number): Pipe {
  const floor = floorY(layout);
  const margin = Math.min(112, (floor - gap) / 2 - 8);
  const min = Math.max(84, margin);
  const max = Math.max(min + 1, floor - Math.max(84, margin));
  return {
    x,
    gapY: min + Math.random() * (max - min),
    scored: false,
  };
}

function seedPipes(layout: Layout, gap: number): Pipe[] {
  const pipes: Pipe[] = [];
  let x = layout.worldW + 110;
  for (let index = 0; index < 4; index += 1) {
    pipes.push(makePipe(x, layout, gap));
    x += PIPE_SPACING;
  }
  return pipes;
}

function createRun(phase: Phase, layout: Layout): Run {
  return {
    phase,
    score: 0,
    birdY: floorY(layout) * 0.46,
    vy: 0,
    rotation: 0,
    pipes: seedPipes(layout, gapSize(0)),
    distance: 0,
    time: 0,
    launched: false,
    worldW: layout.worldW,
    worldH: layout.worldH,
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
    // 隐私模式 / 配额满时静默失败。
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

function circleHitsRect(
  cx: number,
  cy: number,
  radius: number,
  x: number,
  y: number,
  width: number,
  height: number,
): boolean {
  const closestX = clamp(cx, x, x + width);
  const closestY = clamp(cy, y, y + height);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy <= radius * radius;
}

function paintPipe(
  ctx: CanvasRenderingContext2D,
  x: number,
  width: number,
  y: number,
  height: number,
  capTop: boolean,
) {
  const body = ctx.createLinearGradient(x, 0, x + width, 0);
  body.addColorStop(0, "#2f8f43");
  body.addColorStop(0.24, "#7ed957");
  body.addColorStop(0.55, "#57c23c");
  body.addColorStop(1, "#1f6b33");
  ctx.fillStyle = body;
  roundedRect(ctx, x, y, width, height, 7);
  ctx.fill();
  ctx.strokeStyle = "rgba(15, 63, 30, 0.75)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.24)";
  roundedRect(ctx, x + 8, y + 6, 6, Math.max(0, height - 12), 3);
  ctx.fill();

  const capHeight = 18;
  const capY = capTop ? y + height - capHeight : y;
  const capX = x - 6;
  const capW = width + 12;
  const cap = ctx.createLinearGradient(capX, 0, capX + capW, 0);
  cap.addColorStop(0, "#256f38");
  cap.addColorStop(0.25, "#8be066");
  cap.addColorStop(0.6, "#5ac83f");
  cap.addColorStop(1, "#1c5e2c");
  ctx.fillStyle = cap;
  roundedRect(ctx, capX, capY, capW, capHeight, 5);
  ctx.fill();
  ctx.strokeStyle = "rgba(15, 63, 30, 0.8)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
  roundedRect(ctx, capX + 7, capY + 4, capW - 16, 3, 1.5);
  ctx.fill();
}

function paintBird(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotation: number,
  wing: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.shadowColor = "rgba(38, 45, 24, 0.28)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;

  const body = ctx.createLinearGradient(0, -16, 0, 14);
  body.addColorStop(0, "#ffe680");
  body.addColorStop(0.6, "#ffd23f");
  body.addColorStop(1, "#f2a51a");
  ctx.fillStyle = body;
  roundedRect(ctx, -15, -12, 30, 24, 9);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(120, 74, 8, 0.55)";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = "#fff4c2";
  roundedRect(ctx, -8, 2, 17, 8, 4);
  ctx.fill();

  ctx.save();
  ctx.translate(-7, 1);
  ctx.rotate(wing);
  ctx.fillStyle = "#f0a417";
  roundedRect(ctx, -7, -4, 15, 9, 4.5);
  ctx.fill();
  ctx.strokeStyle = "rgba(120, 74, 8, 0.45)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(7, -4.5, 5.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#20303a";
  ctx.beginPath();
  ctx.arc(8.7, -4.5, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(9.6, -5.6, 0.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#ff8a3d";
  ctx.beginPath();
  ctx.moveTo(13, 0.5);
  ctx.lineTo(22, 3.5);
  ctx.lineTo(13, 6.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(150, 68, 12, 0.55)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.restore();
}

export function FlappyGame({
  game,
  me,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = variant?.trim() ? variant.trim() : game.defaultVariant;
  const bestKey = `paopao:flappy-best:v1:${me.id}:${activeVariant}`;
  const variantLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ??
    activeVariant;

  const [boot] = useState<Run>(() => createRun("ready", DEFAULT_LAYOUT));
  const runRef = useRef<Run>(boot);
  const [ui, setUi] = useState<Ui>({
    phase: "ready",
    score: 0,
    launched: false,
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
    "--arc-accent": game.accent || "#f9c74f",
    "--arc-accent-2": game.accent2 || "#43aa8b",
    "--arc-deep": game.deep || "#0d2b2c",
  } as CSSProperties;

  const publish = useCallback((patch?: Partial<Ui>) => {
    const current = runRef.current;
    setUi((previous) => ({
      ...previous,
      phase: current.phase,
      score: current.score,
      launched: current.launched,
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
    publish({ phase: "over", durationMs: duration, newBest: isNewBest });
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
      detail: `飞过 ${finalScore} 根管道`,
    });
    props.onNotice(
      isNewBest
        ? `新纪录！飞过 ${finalScore} 根管道，已记入战绩`
        : `本局飞过 ${finalScore} 根管道，已记入战绩`,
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
      publish({
        phase: next.phase,
        score: 0,
        launched: false,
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
    publish();
  }, [publish]);

  const togglePause = useCallback(() => {
    if (runRef.current.phase === "playing") pause();
    else if (runRef.current.phase === "paused") resume();
  }, [pause, resume]);

  const flap = useCallback(() => {
    const current = runRef.current;
    if (current.phase !== "playing") return;
    if (!current.launched) {
      // 开始后先悬停，等玩家真正拍第一下再开始下落，避免点完「开始」就摔死。
      current.launched = true;
      publish({ launched: true });
    }
    current.vy = FLAP_VY;
  }, [publish]);

  const update = useCallback(
    (dt: number) => {
      const current = runRef.current;
      if (current.phase !== "playing") return;
      const layout = layoutRef.current;
      const floor = floorY(layout);
      const gap = gapSize(current.score);
      const speed = pipeSpeed(current.score);
      const x = birdX(layout);

      current.time += dt;
      if (!current.launched) {
        current.rotation = 0;
        return;
      }
      current.vy = Math.min(MAX_FALL, current.vy + GRAVITY * dt);
      current.birdY += current.vy * dt;
      if (current.birdY - BIRD_R < 0) {
        current.birdY = BIRD_R;
        current.vy = Math.max(0, current.vy);
      }
      current.rotation = clamp(current.vy / MAX_FALL, -1, 1) * 0.62;
      current.distance += speed * dt;

      for (const pipe of current.pipes) {
        pipe.x -= speed * dt;
      }
      current.pipes = current.pipes.filter((pipe) => pipe.x + PIPE_W > -24);

      let lastX = current.pipes.length
        ? Math.max(...current.pipes.map((pipe) => pipe.x))
        : layout.worldW;
      while (lastX < layout.worldW + 260) {
        lastX += PIPE_SPACING;
        current.pipes.push(makePipe(lastX, layout, gap));
      }

      let gained = false;
      for (const pipe of current.pipes) {
        if (pipe.scored) continue;
        if (pipe.x + PIPE_W < x) {
          pipe.scored = true;
          current.score += 1;
          gained = true;
        }
      }
      if (gained) publish({ score: current.score });

      if (current.birdY + BIRD_R >= floor) {
        finish();
        return;
      }

      for (const pipe of current.pipes) {
        const top = pipe.gapY - gap / 2;
        const bottom = pipe.gapY + gap / 2;
        if (
          circleHitsRect(x, current.birdY, HIT_R, pipe.x, -40, PIPE_W, top + 40) ||
          circleHitsRect(
            x,
            current.birdY,
            HIT_R,
            pipe.x,
            bottom,
            PIPE_W,
            floor - bottom + 2,
          )
        ) {
          current.vy = Math.max(0, current.vy);
          finish();
          return;
        }
      }
    },
    [finish, publish],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!canvas || !ctx || size.w < 2 || size.h < 2) return;

    const layout = computeLayout(size.w, size.h);
    layoutRef.current = layout;
    const current = runRef.current;
    const now = performance.now();
    const gap = gapSize(current.score);
    const floor = floorY(layout);
    const x = birdX(layout);

    if (Math.abs(current.worldW - layout.worldW) > 1) {
      current.worldW = layout.worldW;
      current.worldH = layout.worldH;
      if (current.phase !== "playing") {
        current.pipes = seedPipes(layout, gap);
      } else {
        for (const pipe of current.pipes) {
          const margin = Math.min(112, (floor - gap) / 2 - 8);
          pipe.gapY = clamp(
            pipe.gapY,
            Math.max(84, margin),
            Math.max(85, floor - Math.max(84, margin)),
          );
        }
      }
    }

    ctx.clearRect(0, 0, size.w, size.h);
    const sky = ctx.createLinearGradient(0, 0, 0, size.h);
    sky.addColorStop(0, "#63c7ee");
    sky.addColorStop(0.48, "#9be0f7");
    sky.addColorStop(0.82, "#d8f4ff");
    sky.addColorStop(1, "#effbff");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size.w, size.h);

    ctx.save();
    ctx.scale(layout.scale, layout.scale);

    const sunX = layout.worldW * 0.8;
    const sunY = layout.worldH * 0.16;
    const sun = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 96);
    sun.addColorStop(0, "rgba(255, 249, 212, 0.96)");
    sun.addColorStop(0.28, "rgba(255, 232, 140, 0.7)");
    sun.addColorStop(1, "rgba(255, 232, 140, 0)");
    ctx.fillStyle = sun;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 96, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff6ce";
    ctx.beginPath();
    ctx.arc(sunX, sunY, 25, 0, Math.PI * 2);
    ctx.fill();

    for (const cloud of CLOUDS) {
      const span = layout.worldW + 240;
      const drift = current.distance * cloud.speed;
      const cloudX =
        ((((cloud.x * span - drift) % span) + span) % span) - 120;
      const cloudY = layout.worldH * cloud.y;
      const scale = cloud.size;
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(cloudX, cloudY, 22 * scale, 0, Math.PI * 2);
      ctx.arc(cloudX + 24 * scale, cloudY - 8 * scale, 18 * scale, 0, Math.PI * 2);
      ctx.arc(cloudX + 46 * scale, cloudY + 2 * scale, 20 * scale, 0, Math.PI * 2);
      ctx.arc(cloudX + 18 * scale, cloudY + 9 * scale, 16 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const hill = ctx.createLinearGradient(0, floor - 140, 0, floor);
    hill.addColorStop(0, "rgba(154, 222, 170, 0.55)");
    hill.addColorStop(1, "rgba(102, 191, 132, 0.9)");
    ctx.fillStyle = hill;
    ctx.beginPath();
    ctx.moveTo(0, floor);
    for (let hillX = 0; hillX <= layout.worldW + 120; hillX += 40) {
      ctx.lineTo(
        hillX,
        floor - 44 - Math.sin(hillX * 0.006) * 28 - Math.cos(hillX * 0.003) * 16,
      );
    }
    ctx.lineTo(layout.worldW, floor);
    ctx.closePath();
    ctx.fill();

    for (const pipe of current.pipes) {
      const top = pipe.gapY - gap / 2;
      const bottom = pipe.gapY + gap / 2;
      if (pipe.x > layout.worldW + PIPE_W || pipe.x + PIPE_W < -20) continue;
      paintPipe(ctx, pipe.x, PIPE_W, -24, top + 24, true);
      paintPipe(ctx, pipe.x, PIPE_W, bottom, floor - bottom + 4, false);
    }

    const dirt = ctx.createLinearGradient(0, floor, 0, layout.worldH);
    dirt.addColorStop(0, "#e0c27a");
    dirt.addColorStop(1, "#b88f45");
    ctx.fillStyle = dirt;
    ctx.fillRect(0, floor, layout.worldW, GROUND_H + 4);

    const grass = ctx.createLinearGradient(0, floor, 0, floor + 14);
    grass.addColorStop(0, "#8fe06b");
    grass.addColorStop(1, "#5bb944");
    ctx.fillStyle = grass;
    ctx.fillRect(0, floor, layout.worldW, 14);
    ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
    ctx.fillRect(0, floor, layout.worldW, 2.5);

    const stripeShift = (current.distance * 0.6) % 56;
    ctx.strokeStyle = "rgba(120, 84, 32, 0.18)";
    ctx.lineWidth = 7;
    for (let stripeX = -56; stripeX < layout.worldW + 56; stripeX += 56) {
      ctx.beginPath();
      ctx.moveTo(stripeX - stripeShift, floor + 18);
      ctx.lineTo(stripeX - stripeShift + 22, layout.worldH);
      ctx.stroke();
    }

    const idle =
      current.phase === "ready" ||
      (current.phase === "playing" && !current.launched);
    const birdYNow = idle
      ? current.birdY + Math.sin(now * 0.0042) * 7
      : current.birdY;
    const wing =
      current.phase === "playing" && current.launched
        ? Math.sin(current.time * 20) * 0.55 - 0.1
        : Math.sin(now * 0.0042) * 0.4;
    paintBird(ctx, x, birdYNow, current.rotation, wing);

    if (current.phase === "ready") {
      ctx.globalAlpha = 0.35;
      ctx.textAlign = "center";
      ctx.fillStyle = "#1c4a52";
      ctx.font = "700 13px system-ui, -apple-system, sans-serif";
      ctx.fillText(
        "点击 / 空格拍翅膀",
        layout.worldW / 2,
        layout.worldH * 0.72,
      );
      ctx.globalAlpha = 1;
    }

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
        else flap();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flap, restart, resume, start, togglePause]);

  const handleStagePointer = () => {
    const phase = runRef.current.phase;
    if (phase === "ready") {
      start();
      return;
    }
    if (phase === "playing") flap();
  };

  const canPause = ui.phase === "playing" || ui.phase === "paused";
  const paused = ui.phase === "paused";
  const speedRatio = (pipeSpeed(ui.score) / BASE_SPEED).toFixed(1);

  return (
    <div
      className="arc-game arc-flappy"
      data-testid="flappy-game"
      style={accentStyle}
    >
      <div className="arc-toolbar">
        <div className="arc-brand">
          <small className="arc-eyebrow">{game.en || "FLAPPY"}</small>
          <b className="arc-title">{game.name || "像素鸟"}</b>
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
            data-testid="flappy-restart"
            onClick={restart}
            aria-label="重新开始一局"
          >
            <Icon name="refresh" size={15} />
            <span>重开</span>
          </button>
        </div>
      </div>

      <div className="arc-hud arc-hud--three">
        <div className="arc-stat arc-stat-score">
          <small>分数</small>
          <b data-testid="flappy-score">{ui.score}</b>
        </div>
        <div className="arc-stat">
          <small>最高分</small>
          <b>{best}</b>
        </div>
        <div className="arc-stat">
          <small>速度</small>
          <b>×{speedRatio}</b>
        </div>
      </div>

      <div
        className="arc-stage arc-flappy-stage"
        role="application"
        tabIndex={0}
        aria-label="像素鸟：点击画面或按空格拍翅膀，穿过管道缝隙"
        onPointerDown={handleStagePointer}
      >
        <canvas
          ref={canvasRef}
          className="arc-canvas"
          data-testid="flappy-canvas"
          aria-hidden="true"
        />

        {ui.phase === "playing" && !ui.launched ? (
          <div className="arc-tap-hint arc-tap-hint--flappy" aria-hidden="true">
            点击 / 空格拍翅膀
          </div>
        ) : null}

        {ui.phase === "ready" ? (
          <div className="arc-overlay" role="status">
            <div className="arc-overlay-card">
              <span className="arc-overlay-art" aria-hidden="true">
                🐤
              </span>
              <div className="arc-overlay-heading">
                <small>FLAPPY</small>
                <b>点一下，拍翅膀</b>
              </div>
              <p className="arc-overlay-copy">
                点击 / 触摸画面或按空格拍翅膀，穿过管道缝隙。
                每过一根管道得 1 分，速度会越来越快。
              </p>
              <div className="arc-overlay-actions">
                <button
                  type="button"
                  className="arc-btn arc-primary"
                  data-testid="flappy-start"
                  onClick={start}
                >
                  <Icon name="play" size={15} />
                  开始飞行
                </button>
              </div>
              <small className="arc-overlay-foot">
                历史最高 {best} 分 · 撞到管道或地面结束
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
                小鸟和管道都停住了，继续后计时会接上。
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
                💥
              </span>
              <div className="arc-overlay-heading">
                <small>GAME OVER</small>
                <b>撞到啦</b>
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
                  <small>最高</small>
                  <b>{best}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b>{formatClock(ui.durationMs)}</b>
                </span>
              </div>
              <p className="arc-overlay-foot arc-overlay-foot-wide">
                飞过 {ui.score} 根管道 · 再试试更远
              </p>
              <div className="arc-overlay-actions">
                <button
                  type="button"
                  className="arc-btn arc-primary"
                  onClick={restart}
                >
                  <Icon name="refresh" size={15} />
                  再来一次
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="arc-foot">
        <span>
          <Icon name="help" size={13} />
          点击 / 触摸 / 空格拍翅膀
        </span>
        <span className="arc-foot-desktop">P 暂停 · R 重开</span>
      </div>
    </div>
  );
}
