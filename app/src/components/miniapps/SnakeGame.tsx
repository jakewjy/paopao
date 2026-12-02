import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { Icon } from "../Icon.tsx";
import "./snake.css";

const COLS = 20;
const ROWS = 20;
const START_LENGTH = 3;
const FOOD_BASE = 10;
const SWIPE_DISTANCE = 24;

/** 三档速度：每一步的间隔（毫秒）。 */
const STEP_MS: Record<string, number> = {
  relaxed: 170,
  normal: 110,
  fast: 70,
};

/** 极速档每颗果子额外加的分。 */
const SPEED_BONUS: Record<string, number> = {
  relaxed: 0,
  normal: 0,
  fast: 2,
};

type Point = { x: number; y: number };
type Direction = "up" | "down" | "left" | "right";
type Phase = "ready" | "running" | "paused" | "over";

type UiState = {
  phase: Phase;
  score: number;
  length: number;
  durationMs: number;
  /** 吃完最后一颗果子、蛇占满棋盘。 */
  full: boolean;
};

type Palette = {
  boardTop: string;
  boardBottom: string;
  checker: string;
  body: string;
  bodyDeep: string;
  head: string;
  headDeep: string;
  eye: string;
  food: string;
  foodLight: string;
  leaf: string;
  stem: string;
  glow: string;
  foodGlow: string;
};

const VECTORS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITE: Record<Direction, Direction> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

const KEY_DIRECTIONS: Record<string, Direction> = {
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  w: "up",
  s: "down",
  a: "left",
  d: "right",
};

const FALLBACK_PALETTE: Palette = {
  boardTop: "#143b22",
  boardBottom: "#081b10",
  checker: "rgba(255, 255, 255, 0.032)",
  body: "#55e67d",
  bodyDeep: "#1c9c4a",
  head: "#c4ffd2",
  headDeep: "#35c95c",
  eye: "#08200f",
  food: "#ff5d4d",
  foodLight: "#ffb37a",
  leaf: "#9bf2a8",
  stem: "#a9743f",
  glow: "rgba(52, 199, 89, 0.5)",
  foodGlow: "rgba(255, 107, 74, 0.5)",
};

/** 从根元素读取贪吃蛇画布配色；读不到就用兜底的高对比配色。 */
function readPalette(): Palette {
  if (typeof window === "undefined") return FALLBACK_PALETTE;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    boardTop: read("--snake-board-top", FALLBACK_PALETTE.boardTop),
    boardBottom: read("--snake-board-bottom", FALLBACK_PALETTE.boardBottom),
    checker: read("--snake-checker", FALLBACK_PALETTE.checker),
    body: read("--snake-body", FALLBACK_PALETTE.body),
    bodyDeep: read("--snake-body-deep", FALLBACK_PALETTE.bodyDeep),
    head: read("--snake-head", FALLBACK_PALETTE.head),
    headDeep: read("--snake-head-deep", FALLBACK_PALETTE.headDeep),
    eye: read("--snake-eye", FALLBACK_PALETTE.eye),
    food: read("--snake-food", FALLBACK_PALETTE.food),
    foodLight: read("--snake-food-light", FALLBACK_PALETTE.foodLight),
    leaf: read("--snake-leaf", FALLBACK_PALETTE.leaf),
    stem: read("--snake-stem", FALLBACK_PALETTE.stem),
    glow: read("--snake-glow", FALLBACK_PALETTE.glow),
    foodGlow: read("--snake-food-glow", FALLBACK_PALETTE.foodGlow),
  };
}

function createSnake(): Point[] {
  const headX = Math.floor(COLS / 2);
  const headY = Math.floor(ROWS / 2);
  return Array.from({ length: START_LENGTH }, (_, index) => ({
    x: headX - index,
    y: headY,
  }));
}

/** 在空格子里随机放一颗果子；棋盘被占满时返回 null。 */
function spawnFood(snake: Point[]): Point | null {
  const occupied = new Set(snake.map((point) => point.y * COLS + point.x));
  const free: number[] = [];
  for (let index = 0; index < COLS * ROWS; index += 1) {
    if (!occupied.has(index)) free.push(index);
  }
  if (!free.length) return null;
  const index = free[Math.floor(Math.random() * free.length)];
  return { x: index % COLS, y: Math.floor(index / COLS) };
}

function sameCell(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

/** 首次操作允许掉头：把蛇身重新排到头的后面。 */
function reorientSnake(snake: Point[], direction: Direction): Point[] {
  const head = snake[0];
  const vector = VECTORS[direction];
  return snake.map((_, index) => ({
    x: head.x - vector.x * index,
    y: head.y - vector.y * index,
  }));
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

function tracePath(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number }>,
) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
}

export function SnakeGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = STEP_MS[variant] ? variant : "normal";
  const stepMs = STEP_MS[activeVariant] ?? STEP_MS.normal;
  const speedBonus = SPEED_BONUS[activeVariant] ?? 0;
  const speedLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ?? "标准";

  const [initial] = useState(() => {
    const snake = createSnake();
    return { snake, food: spawnFood(snake) };
  });
  const [ui, setUi] = useState<UiState>({
    phase: "ready",
    score: 0,
    length: START_LENGTH,
    durationMs: 0,
    full: false,
  });
  const [localBest, setLocalBest] = useState<Record<string, number>>({});

  const snakeRef = useRef<Point[]>(initial.snake);
  const foodRef = useRef<Point | null>(initial.food);
  const directionRef = useRef<Direction>("right");
  const pendingRef = useRef<Direction[]>([]);
  const phaseRef = useRef<Phase>("ready");
  const scoreRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const pointerRef = useRef<{
    x: number;
    y: number;
    pointerId: number;
  } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef(0);
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);
  const bonusRef = useRef(speedBonus);
  const propsRef = useRef({
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  });

  bonusRef.current = speedBonus;
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  };

  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ?? 0;
  const best = Math.max(statBest, localBest[activeVariant] ?? 0, ui.score);

  const drawScene = useCallback((now = performance.now()) => {
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!ctx || size <= 1) return;

    const palette = paletteRef.current;
    const cell = size / COLS;

    ctx.clearRect(0, 0, size, size);

    const background = ctx.createLinearGradient(0, 0, size, size);
    background.addColorStop(0, palette.boardTop);
    background.addColorStop(1, palette.boardBottom);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, size, size);

    // 很淡的棋盘格，方便判断距离又不抢蛇的视觉。
    ctx.fillStyle = palette.checker;
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col < COLS; col += 1) {
        if ((row + col) % 2 === 0) {
          ctx.fillRect(col * cell, row * cell, cell, cell);
        }
      }
    }

    const vignette = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.18,
      size / 2,
      size / 2,
      size * 0.76,
    );
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(0, 0, 0, 0.3)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, size, size);

    const food = foodRef.current;
    if (food) {
      const centerX = food.x * cell + cell / 2;
      const centerY = food.y * cell + cell / 2;
      const pulse = 1 + Math.sin(now / 260) * 0.06;
      const radius = cell * 0.29 * pulse;

      ctx.save();
      ctx.shadowColor = palette.foodGlow;
      ctx.shadowBlur = cell * 0.85;
      const foodGradient = ctx.createRadialGradient(
        centerX - radius * 0.35,
        centerY - radius * 0.4,
        radius * 0.12,
        centerX,
        centerY,
        radius * 1.05,
      );
      foodGradient.addColorStop(0, palette.foodLight);
      foodGradient.addColorStop(0.58, palette.food);
      foodGradient.addColorStop(1, palette.food);
      ctx.fillStyle = foodGradient;
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(centerX + radius * 0.12, centerY - radius * 0.92);
      ctx.rotate(-0.45);
      ctx.fillStyle = palette.leaf;
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 0.62, radius * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = palette.stem;
      ctx.lineWidth = Math.max(1, cell * 0.055);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(centerX, centerY - radius * 0.9);
      ctx.quadraticCurveTo(
        centerX + radius * 0.08,
        centerY - radius * 1.24,
        centerX + radius * 0.24,
        centerY - radius * 1.34,
      );
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
      ctx.beginPath();
      ctx.ellipse(
        centerX - radius * 0.34,
        centerY - radius * 0.28,
        radius * 0.21,
        radius * 0.13,
        -0.7,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    const snake = snakeRef.current;
    if (!snake.length) return;
    const points = snake.map((point) => ({
      x: point.x * cell + cell / 2,
      y: point.y * cell + cell / 2,
    }));

    if (points.length > 1) {
      const bodyGradient = ctx.createLinearGradient(
        points[0].x,
        points[0].y,
        points[points.length - 1].x,
        points[points.length - 1].y,
      );
      bodyGradient.addColorStop(0, palette.body);
      bodyGradient.addColorStop(1, palette.bodyDeep);

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = cell * 0.72;
      ctx.strokeStyle = bodyGradient;
      ctx.shadowColor = palette.glow;
      ctx.shadowBlur = cell * 0.65;
      tracePath(ctx, points);
      ctx.stroke();
      ctx.restore();

      // 中间一条淡淡的高光，让蛇身看起来是圆的。
      ctx.save();
      ctx.globalAlpha = 0.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(1, cell * 0.15);
      ctx.strokeStyle = "#f2fff5";
      tracePath(ctx, points);
      ctx.stroke();
      ctx.restore();
    }

    const head = points[0];
    const forward = VECTORS[directionRef.current];
    const side = { x: -forward.y, y: forward.x };
    const headSize = cell * 0.84;
    const headGradient = ctx.createLinearGradient(
      head.x - forward.x * cell * 0.25,
      head.y - forward.y * cell * 0.25,
      head.x + forward.x * cell * 0.3,
      head.y + forward.y * cell * 0.3,
    );
    headGradient.addColorStop(0, palette.head);
    headGradient.addColorStop(1, palette.headDeep);

    ctx.save();
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = cell * 0.85;
    ctx.fillStyle = headGradient;
    roundedRectPath(
      ctx,
      head.x - headSize / 2,
      head.y - headSize / 2,
      headSize,
      headSize,
      cell * 0.3,
    );
    ctx.fill();
    ctx.restore();

    const eyeForward = cell * 0.17;
    const eyeSide = cell * 0.17;
    const eyeRadius = Math.max(1.1, cell * 0.088);
    const pupilRadius = Math.max(0.7, cell * 0.045);
    for (const sign of [-1, 1]) {
      const eyeX = head.x + forward.x * eyeForward + side.x * eyeSide * sign;
      const eyeY = head.y + forward.y * eyeForward + side.y * eyeSide * sign;
      if (phaseRef.current === "over") {
        ctx.strokeStyle = palette.food;
        ctx.lineWidth = Math.max(1, cell * 0.055);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(eyeX - eyeRadius, eyeY - eyeRadius);
        ctx.lineTo(eyeX + eyeRadius, eyeY + eyeRadius);
        ctx.moveTo(eyeX + eyeRadius, eyeY - eyeRadius);
        ctx.lineTo(eyeX - eyeRadius, eyeY + eyeRadius);
        ctx.stroke();
        continue;
      }
      ctx.fillStyle = "#f6fff8";
      ctx.beginPath();
      ctx.arc(eyeX, eyeY, eyeRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = palette.eye;
      ctx.beginPath();
      ctx.arc(
        eyeX + forward.x * eyeRadius * 0.38,
        eyeY + forward.y * eyeRadius * 0.38,
        pupilRadius,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // 偶尔吐一下信子，静止画面也有点生气。
    if (
      phaseRef.current !== "over" &&
      Math.sin(now / 250 + 0.7) > 0.45
    ) {
      const mouthX = head.x + forward.x * headSize * 0.5;
      const mouthY = head.y + forward.y * headSize * 0.5;
      const midX = mouthX + forward.x * cell * 0.13;
      const midY = mouthY + forward.y * cell * 0.13;
      const tipX = mouthX + forward.x * cell * 0.23;
      const tipY = mouthY + forward.y * cell * 0.23;
      ctx.save();
      ctx.strokeStyle = palette.food;
      ctx.lineWidth = Math.max(1, cell * 0.05);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(mouthX, mouthY);
      ctx.lineTo(midX, midY);
      ctx.lineTo(
        tipX + side.x * cell * 0.07,
        tipY + side.y * cell * 0.07,
      );
      ctx.moveTo(midX, midY);
      ctx.lineTo(
        tipX - side.x * cell * 0.07,
        tipY - side.y * cell * 0.07,
      );
      ctx.stroke();
      ctx.restore();
    }
  }, []);

  const resetGame = useCallback(() => {
    const snake = createSnake();
    snakeRef.current = snake;
    foodRef.current = spawnFood(snake);
    directionRef.current = "right";
    pendingRef.current = [];
    phaseRef.current = "ready";
    scoreRef.current = 0;
    startedAtRef.current = null;
    reportedRef.current = false;
    pointerRef.current = null;
    setUi({
      phase: "ready",
      score: 0,
      length: START_LENGTH,
      durationMs: 0,
      full: false,
    });
    drawScene();
  }, [drawScene]);

  /** 第一次移动才开始计时；此时也允许玩家直接往反方向开局。 */
  const startGame = useCallback((direction: Direction) => {
    if (phaseRef.current !== "ready") return;
    if (direction === OPPOSITE[directionRef.current]) {
      const nextSnake = reorientSnake(snakeRef.current, direction);
      snakeRef.current = nextSnake;
      const food = foodRef.current;
      if (food && nextSnake.some((point) => sameCell(point, food))) {
        foodRef.current = spawnFood(nextSnake);
      }
    }
    directionRef.current = direction;
    pendingRef.current = [];
    phaseRef.current = "running";
    startedAtRef.current = Date.now();
    setUi((previous) => ({ ...previous, phase: "running", durationMs: 0 }));
  }, []);

  const finishGame = useCallback((full: boolean) => {
    if (phaseRef.current === "over") return;
    phaseRef.current = "over";
    const durationMs =
      startedAtRef.current === null
        ? 0
        : Math.max(0, Date.now() - startedAtRef.current);
    const finalScore = scoreRef.current;
    const finalLength = snakeRef.current.length;
    setUi({
      phase: "over",
      score: finalScore,
      length: finalLength,
      durationMs,
      full,
    });
    setLocalBest((previous) => ({
      ...previous,
      [propsRef.current.variant]: Math.max(
        previous[propsRef.current.variant] ?? 0,
        finalScore,
      ),
    }));
    if (reportedRef.current) return;
    reportedRef.current = true;
    const current = propsRef.current;
    current.onResult({
      gameId: current.gameId,
      variant: current.variant,
      mode: "solo",
      result: "complete",
      score: finalScore,
      durationMs,
      detail: `长度 ${finalLength}`,
    });
    current.onNotice(
      full
        ? `满屏通关！长度 ${finalLength}，${finalScore} 分已记入战绩`
        : `长度 ${finalLength}，本局 ${finalScore} 分，已记入战绩`,
    );
  }, []);

  const stepGame = useCallback(() => {
    if (phaseRef.current !== "running") return;
    const queued = pendingRef.current.shift();
    if (queued) directionRef.current = queued;

    const snake = snakeRef.current;
    const head = snake[0];
    if (!head) {
      finishGame(false);
      return;
    }
    const vector = VECTORS[directionRef.current];
    const nextHead = { x: head.x + vector.x, y: head.y + vector.y };

    if (
      nextHead.x < 0 ||
      nextHead.x >= COLS ||
      nextHead.y < 0 ||
      nextHead.y >= ROWS
    ) {
      finishGame(false);
      return;
    }

    const food = foodRef.current;
    const eating = food !== null && sameCell(nextHead, food);
    // 不吃果子时尾巴会挪走，所以尾格不算撞。
    const bodyLength = eating ? snake.length : snake.length - 1;
    for (let index = 0; index < bodyLength; index += 1) {
      if (sameCell(snake[index], nextHead)) {
        finishGame(false);
        return;
      }
    }

    const nextSnake = [nextHead, ...snake];
    if (!eating) nextSnake.pop();
    snakeRef.current = nextSnake;

    if (eating) {
      scoreRef.current += FOOD_BASE + bonusRef.current;
      const nextFood = spawnFood(nextSnake);
      foodRef.current = nextFood;
      if (!nextFood) {
        finishGame(true);
        return;
      }
      setUi({
        phase: "running",
        score: scoreRef.current,
        length: nextSnake.length,
        durationMs: 0,
        full: false,
      });
    }
  }, [finishGame]);

  const pauseGame = useCallback(() => {
    if (phaseRef.current !== "running") return;
    phaseRef.current = "paused";
    pendingRef.current = [];
    setUi((previous) => ({ ...previous, phase: "paused" }));
  }, []);

  const resumeGame = useCallback(() => {
    if (phaseRef.current !== "paused") return;
    phaseRef.current = "running";
    setUi((previous) => ({ ...previous, phase: "running" }));
  }, []);

  const togglePause = useCallback(() => {
    if (phaseRef.current === "running") pauseGame();
    else if (phaseRef.current === "paused") resumeGame();
  }, [pauseGame, resumeGame]);

  const handleDirection = useCallback(
    (direction: Direction) => {
      const phase = phaseRef.current;
      if (phase === "ready") {
        startGame(direction);
        return;
      }
      if (phase !== "running") return;
      const queue = pendingRef.current;
      const last = queue.length ? queue[queue.length - 1] : directionRef.current;
      if (direction === last || OPPOSITE[direction] === last) return;
      if (queue.length < 2) queue.push(direction);
    },
    [startGame],
  );

  // 键盘：方向键 / WASD 转向，空格暂停；在输入框里打字时不抢按键。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.code === "Space" || event.key === " ") {
        if (
          phaseRef.current === "running" ||
          phaseRef.current === "paused"
        ) {
          event.preventDefault();
          if (!event.repeat) togglePause();
        }
        return;
      }

      const direction = KEY_DIRECTIONS[event.key.toLowerCase()];
      if (!direction) return;
      event.preventDefault();
      if (!event.repeat) handleDirection(direction);
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleDirection, togglePause]);

  // 画布尺寸：按 CSS 宽度和 DPR 放大，避免手机上发虚。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const cssSize = Math.max(1, rect.width);
      canvas.width = Math.max(1, Math.round(cssSize * dpr));
      canvas.height = Math.max(1, Math.round(cssSize * dpr));
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = context;
      sizeRef.current = cssSize;
      drawScene();
    };
    resize();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(resize)
        : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [drawScene]);

  // 切换深浅色时重新取色并重绘。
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
      attributeFilter: ["data-appearance"],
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

  // 分数、长度或阶段变化时补一帧静态画面（暂停/结束时也保持正确）。
  useEffect(() => {
    drawScene();
  }, [drawScene, ui.phase, ui.score, ui.length, ui.full]);

  // 游戏循环：暂停、结束、重开或卸载时都会取消 rAF。
  useEffect(() => {
    if (ui.phase !== "running") return;
    let frame = 0;
    let last = 0;
    let accumulated = 0;
    const loop = (now: number) => {
      if (phaseRef.current !== "running") return;
      if (last === 0) last = now;
      let delta = now - last;
      last = now;
      // 切到后台再回来时不要一次补走很多步。
      if (delta > 260) delta = 0;
      accumulated += delta;
      let steps = 0;
      while (accumulated >= stepMs && steps < 2) {
        accumulated -= stepMs;
        steps += 1;
        stepGame();
        if (phaseRef.current !== "running") break;
      }
      drawScene(now);
      if (phaseRef.current === "running") {
        frame = requestAnimationFrame(loop);
      }
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [ui.phase, stepMs, stepGame, drawScene]);

  const previousVariantRef = useRef(activeVariant);
  useEffect(() => {
    if (previousVariantRef.current === activeVariant) return;
    previousVariantRef.current = activeVariant;
    resetGame();
  }, [activeVariant, resetGame]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointerRef.current = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointerRef.current;
    pointerRef.current = null;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_DISTANCE) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      handleDirection(dx > 0 ? "right" : "left");
    } else {
      handleDirection(dy > 0 ? "down" : "up");
    }
  };

  const paused = ui.phase === "paused";
  const canPause = ui.phase === "running" || ui.phase === "paused";
  const speedNote = `${stepMs}ms / 步`;
  const bonusHint =
    speedBonus > 0
      ? `每颗果子 ${FOOD_BASE} 分，极速档额外 +${speedBonus} 分。`
      : `每颗果子 ${FOOD_BASE} 分。`;

  return (
    <div className="snake-game" data-testid="snake-game">
      <div className="mini-game-toolbar">
        <div className="segmented mini-segmented" role="tablist" aria-label="贪吃蛇难度">
          {game.variants.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={item.id === activeVariant}
              className={`segmented-item${item.id === activeVariant ? " active" : ""}`}
              onClick={() => {
                if (item.id === activeVariant) return;
                onVariantChange(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="snake-toolbar-actions">
          <button
            className="ghost-btn small snake-action"
            onClick={togglePause}
            disabled={!canPause}
            aria-label={paused ? "继续游戏" : "暂停游戏"}
          >
            <Icon name={paused ? "play" : "pause"} size={14} />
            {paused ? "继续" : "暂停"}
          </button>
          <button
            className="ghost-btn small snake-action"
            onClick={resetGame}
            aria-label="重新开始"
          >
            <Icon name="refresh" size={14} />
            重开
          </button>
        </div>
      </div>

      <div className="snake-hud">
        <span className="snake-hud-item score">
          <small>分数</small>
          <b>{ui.score}</b>
        </span>
        <span className="snake-hud-item best">
          <small>最高分</small>
          <b>{best}</b>
        </span>
        <span className="snake-hud-item">
          <small>长度</small>
          <b>{ui.length}</b>
        </span>
        <span className="snake-hud-item speed">
          <small>速度</small>
          <b>
            {speedLabel}
            <em>{speedNote}</em>
          </b>
        </span>
      </div>

      <div className="snake-stage">
        <div
          className="snake-board"
          data-testid="snake-board"
          role="application"
          aria-label="贪吃蛇棋盘，用方向键、WASD 或滑动控制方向"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            pointerRef.current = null;
          }}
        >
          <canvas
            ref={canvasRef}
            className="snake-canvas"
            data-testid="snake-canvas"
            aria-hidden="true"
          />

          {ui.phase === "ready" ? (
            <div className="snake-overlay ready">
              <span className="snake-overlay-icon" aria-hidden="true">
                🐍
              </span>
              <b>准备开吃</b>
              <small>
                按方向键 / WASD，或直接在棋盘上滑动
                <br />
                第一下移动才开始计时
              </small>
            </div>
          ) : null}

          {paused ? (
            <div className="snake-overlay paused" role="status">
              <span className="snake-overlay-icon" aria-hidden="true">
                ⏸
              </span>
              <b>暂停一下</b>
              <small>按空格或点「继续」回到游戏</small>
              <div className="snake-overlay-actions">
                <button className="snake-primary" onClick={resumeGame}>
                  继续
                </button>
              </div>
            </div>
          ) : null}

          {ui.phase === "over" ? (
            <div className="snake-overlay over" role="status">
              <span className="snake-overlay-icon" aria-hidden="true">
                {ui.full ? "🏆" : "💥"}
              </span>
              <b>{ui.full ? "满屏通关！" : "撞到啦"}</b>
              <small>
                得分 {ui.score} · 长度 {ui.length} · 用时{" "}
                {formatClock(ui.durationMs)}
              </small>
              <div className="snake-overlay-actions">
                <button className="snake-primary" onClick={resetGame}>
                  再来一局
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <p className="snake-foot">
        <Icon name="help" size={13} />
        <span>
          方向键 / WASD 转向，空格暂停；手机在棋盘上滑动。撞墙或咬到自己就结束，
          {bonusHint}
        </span>
      </p>
    </div>
  );
}
