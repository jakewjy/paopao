import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import "./stack.css";

/* ============================================================
   堆叠塔 Stack
   等距 3D 画布。每一块方块落下后只保留与下一块重叠的部分，
   突出部分变成会翻滚下坠的碎块。相机始终跟着塔顶慢慢升高。
   ============================================================ */

const ISO_X = Math.cos(Math.PI / 6);
const ISO_Y = 0.5;

const START_SIZE = 2.4;
const BLOCK_HEIGHT = 1;
const FOCUS_RATIO = 0.58;

/** 方块横移速度：从轻松到紧张，最高封顶 6.8 单位/秒。 */
const BASE_SPEED = 2.35;
const SPEED_STEP = 0.085;
const MAX_SPEED = 6.8;

/** 横移范围按当前方块大小收放，既保持难度也不会跑出画布。 */
const TRAVEL_MIN = 1.65;
const TRAVEL_MAX = 3.35;

const PERFECT_MIN = 0.08;
const PERFECT_MAX = 0.16;
const SETTLE_SECONDS = 0.12;
const MISS_DELAY_MS = 430;
const BEST_KEY = "paopao-stack-best";

const SPARK_COLORS = [
  "#ffd36e",
  "#ff9f45",
  "#ff7eb6",
  "#b197ff",
  "#7ad7ff",
  "#ffffff",
];

type Axis = "x" | "z";
type Phase = "ready" | "playing" | "falling" | "over";

type BlockLike = {
  level: number;
  x: number;
  z: number;
  w: number;
  d: number;
};

type MovingBlock = BlockLike & {
  axis: Axis;
  dir: 1 | -1;
  min: number;
  max: number;
  speed: number;
};

type GameState = {
  blocks: BlockLike[];
  moving: MovingBlock | null;
  phase: Phase;
  floors: number;
  perfects: number;
  settle: number;
  startedAt: number | null;
  durationMs: number;
  overAt: number;
};

type UiState = {
  phase: Phase;
  floors: number;
  perfects: number;
  durationMs: number;
  newBest: boolean;
};

type ViewSize = { w: number; h: number; dpr: number };

type Palette = {
  skyTop: string;
  skyBottom: string;
  warmGlow: string;
  coolGlow: string;
  dust: string;
  haze: string;
  shadow: string;
  topGlow: string;
  accent: string;
  canvasInk: string;
};

type BlockColors = {
  top: string;
  topLight: string;
  rightTop: string;
  rightBottom: string;
  frontTop: string;
  frontBottom: string;
};

type ScreenPoint = { x: number; y: number };
type Projector = (x: number, z: number, y: number) => ScreenPoint;

type Debris = {
  sx: number;
  sy: number;
  w: number;
  d: number;
  scale: number;
  colors: BlockColors;
  dx: number;
  fall: number;
  vx: number;
  vy: number;
  gravity: number;
  angle: number;
  spin: number;
  age: number;
  life: number;
  alpha: number;
};

type Spark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
};

type Effect = {
  kind: "pulse" | "text";
  x: number;
  y: number;
  age: number;
  life: number;
  text?: string;
};

type Rgb = [number, number, number];

const FALLBACK_PALETTE: Palette = {
  skyTop: "#fff7ed",
  skyBottom: "#f4eaff",
  warmGlow: "rgba(255, 165, 101, 0.34)",
  coolGlow: "rgba(139, 122, 255, 0.26)",
  dust: "rgba(255, 255, 255, 0.45)",
  haze: "rgba(255, 255, 255, 0.28)",
  shadow: "rgba(96, 61, 40, 0.16)",
  topGlow: "rgba(255, 159, 69, 0.3)",
  accent: "#ff9f45",
  canvasInk: "#4a2438",
};

/** 暖色到糖果色的循环色带；每一层取一个过渡色，塔身自然形成渐变。 */
const CANDY_STOPS: ReadonlyArray<Rgb> = [
  [255, 176, 101],
  [255, 146, 120],
  [255, 122, 160],
  [242, 126, 205],
  [207, 138, 250],
  [166, 153, 255],
  [121, 190, 255],
  [105, 224, 214],
  [255, 206, 124],
  [255, 163, 128],
];

const PREVIEW_BLOCKS: ReadonlyArray<BlockLike> = [
  { level: 0, x: 0, z: 0, w: 2.4, d: 2.4 },
  { level: 1, x: 0.04, z: -0.03, w: 2.28, d: 2.3 },
  { level: 2, x: 0.12, z: 0.02, w: 2.08, d: 2.12 },
  { level: 3, x: 0.06, z: 0.1, w: 1.88, d: 1.9 },
  { level: 4, x: -0.04, z: 0.16, w: 1.7, d: 1.72 },
  { level: 5, x: 0.02, z: 0.2, w: 1.52, d: 1.55 },
];

const blockColorCache = new Map<number, BlockColors>();

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 画布缩放：保证横移的最远位置、HUD 与塔身都留在画布里。 */
function fitScale(width: number, height: number): number {
  return Math.min(width / 10.7, height / 11, 58);
}

function readLocalBest(): number {
  try {
    const raw = Number(localStorage.getItem(BEST_KEY) ?? 0);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function readPalette(root: HTMLElement | null): Palette {
  if (!root || typeof window === "undefined") return FALLBACK_PALETTE;
  const style = getComputedStyle(root);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    skyTop: read("--stack-sky-top", FALLBACK_PALETTE.skyTop),
    skyBottom: read("--stack-sky-bottom", FALLBACK_PALETTE.skyBottom),
    warmGlow: read("--stack-glow-warm", FALLBACK_PALETTE.warmGlow),
    coolGlow: read("--stack-glow-cool", FALLBACK_PALETTE.coolGlow),
    dust: read("--stack-dust", FALLBACK_PALETTE.dust),
    haze: read("--stack-haze", FALLBACK_PALETTE.haze),
    shadow: read("--stack-shadow", FALLBACK_PALETTE.shadow),
    topGlow: read("--stack-top-glow", FALLBACK_PALETTE.topGlow),
    accent: read("--stack-accent", FALLBACK_PALETTE.accent),
    canvasInk: read("--stack-canvas-ink", FALLBACK_PALETTE.canvasInk),
  };
}

function mixColor(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function shade(color: Rgb, amount: number): Rgb {
  const target = amount >= 0 ? 255 : 16;
  return mixColor(color, [target, target, target], Math.abs(amount));
}

function cssRgb(color: Rgb): string {
  return `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
}

function blockColors(level: number): BlockColors {
  const key = Math.max(0, Math.floor(level));
  const cached = blockColorCache.get(key);
  if (cached) return cached;

  const position =
    ((key * 0.5) % CANDY_STOPS.length + CANDY_STOPS.length) %
    CANDY_STOPS.length;
  const index = Math.floor(position);
  const fraction = position - index;
  const base = mixColor(
    CANDY_STOPS[index],
    CANDY_STOPS[(index + 1) % CANDY_STOPS.length],
    fraction,
  );
  const colors: BlockColors = {
    top: cssRgb(base),
    topLight: cssRgb(shade(base, 0.32)),
    rightTop: cssRgb(shade(base, -0.18)),
    rightBottom: cssRgb(shade(base, -0.42)),
    frontTop: cssRgb(shade(base, -0.06)),
    frontBottom: cssRgb(shade(base, -0.3)),
  };
  blockColorCache.set(key, colors);
  return colors;
}

function createReadyGame(): GameState {
  return {
    blocks: PREVIEW_BLOCKS.map((block) => ({ ...block })),
    moving: null,
    phase: "ready",
    floors: 0,
    perfects: 0,
    settle: 0,
    startedAt: null,
    durationMs: 0,
    overAt: 0,
  };
}

/** 在塔顶生成下一块：奇数层沿 x 轴、偶数层沿 z 轴滑动。 */
function spawnMoving(game: GameState) {
  const top = game.blocks[game.blocks.length - 1];
  if (!top) return;

  const level = game.blocks.length;
  const axis: Axis = level % 2 === 1 ? "x" : "z";
  const size = axis === "x" ? top.w : top.d;
  const travel = clamp(1 + size, TRAVEL_MIN, TRAVEL_MAX);
  const center = axis === "x" ? top.x : top.z;
  const fromLow = level % 2 === 1;
  const floors = Math.max(0, game.blocks.length - 1);
  const speed = Math.min(MAX_SPEED, BASE_SPEED + floors * SPEED_STEP);

  game.moving = {
    level,
    axis,
    x: axis === "x" ? center + (fromLow ? -travel : travel) : top.x,
    z: axis === "z" ? center + (fromLow ? -travel : travel) : top.z,
    w: top.w,
    d: top.d,
    dir: fromLow ? 1 : -1,
    min: center - travel,
    max: center + travel,
    speed,
  };
}

function fillQuad(
  ctx: CanvasRenderingContext2D,
  a: ScreenPoint,
  b: ScreenPoint,
  c: ScreenPoint,
  d: ScreenPoint,
  fill: string | CanvasGradient,
) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  ctx.lineTo(d.x, d.y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/** 画一块等距方块：顶面 + 朝向镜头的两面。 */
function drawIsoBlock(
  ctx: CanvasRenderingContext2D,
  block: BlockLike,
  project: Projector,
  scale: number,
  highlighted: boolean,
) {
  const topY = block.level + BLOCK_HEIGHT;
  const bottomY = block.level;
  const x0 = block.x - block.w / 2;
  const x1 = block.x + block.w / 2;
  const z0 = block.z - block.d / 2;
  const z1 = block.z + block.d / 2;

  const t0 = project(x0, z0, topY);
  const t1 = project(x1, z0, topY);
  const t2 = project(x1, z1, topY);
  const t3 = project(x0, z1, topY);
  const b0 = project(x0, z0, bottomY);
  const b1 = project(x1, z0, bottomY);
  const b2 = project(x1, z1, bottomY);
  const b3 = project(x0, z1, bottomY);

  const colors = blockColors(block.level);

  // +x 面（右侧，背光一些）
  const rightGradient = ctx.createLinearGradient(t1.x, t1.y, b1.x, b1.y);
  rightGradient.addColorStop(0, colors.rightTop);
  rightGradient.addColorStop(1, colors.rightBottom);
  fillQuad(ctx, t1, t2, b2, b1, rightGradient);

  // +z 面（左侧/正面，稍亮）
  const frontGradient = ctx.createLinearGradient(t3.x, t3.y, b3.x, b3.y);
  frontGradient.addColorStop(0, colors.frontTop);
  frontGradient.addColorStop(1, colors.frontBottom);
  fillQuad(ctx, t3, t2, b2, b3, frontGradient);

  // 顶面
  const topGradient = ctx.createLinearGradient(t0.x, t0.y, t2.x, t2.y);
  topGradient.addColorStop(0, colors.topLight);
  topGradient.addColorStop(0.62, colors.top);
  topGradient.addColorStop(1, colors.frontTop);
  ctx.beginPath();
  ctx.moveTo(t0.x, t0.y);
  ctx.lineTo(t1.x, t1.y);
  ctx.lineTo(t2.x, t2.y);
  ctx.lineTo(t3.x, t3.y);
  ctx.closePath();
  ctx.fillStyle = topGradient;
  ctx.fill();

  ctx.lineJoin = "round";

  // 顶面高光边
  ctx.strokeStyle = highlighted
    ? "rgba(255, 255, 255, 0.92)"
    : "rgba(255, 255, 255, 0.46)";
  ctx.lineWidth = Math.max(0.8, scale * (highlighted ? 0.022 : 0.012));
  ctx.stroke();

  // 两块可见侧面之间的折线
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = Math.max(0.6, scale * 0.009);
  ctx.beginPath();
  ctx.moveTo(t2.x, t2.y);
  ctx.lineTo(b2.x, b2.y);
  ctx.stroke();

  // 底部收边，让相邻两层分开
  ctx.strokeStyle = "rgba(58, 20, 44, 0.14)";
  ctx.lineWidth = Math.max(0.6, scale * 0.008);
  ctx.beginPath();
  ctx.moveTo(b1.x, b1.y);
  ctx.lineTo(b2.x, b2.y);
  ctx.lineTo(b3.x, b3.y);
  ctx.stroke();

  if (highlighted) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
    ctx.lineWidth = Math.max(0.6, scale * 0.008);
    ctx.beginPath();
    ctx.moveTo(t1.x, t1.y);
    ctx.lineTo(t2.x, t2.y);
    ctx.lineTo(t3.x, t3.y);
    ctx.stroke();
  }
}

/** 掉落碎块使用屏幕空间，便于翻滚和淡出。 */
function drawDebris(ctx: CanvasRenderingContext2D, piece: Debris) {
  if (piece.alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = piece.alpha;
  ctx.translate(piece.sx + piece.dx, piece.sy + piece.fall);
  ctx.rotate(piece.angle);

  const hw = piece.w / 2;
  const hd = piece.d / 2;
  const sx = ISO_X * piece.scale;
  const sy = ISO_Y * piece.scale;
  const p0 = { x: (-hw + hd) * sx, y: (-hw - hd) * sy };
  const p1 = { x: (hw + hd) * sx, y: (hw - hd) * sy };
  const p2 = { x: (hw - hd) * sx, y: (hw + hd) * sy };
  const p3 = { x: (-hw - hd) * sx, y: (-hw + hd) * sy };
  const offset = piece.scale;
  const p1b = { x: p1.x, y: p1.y + offset };
  const p2b = { x: p2.x, y: p2.y + offset };
  const p3b = { x: p3.x, y: p3.y + offset };

  fillQuad(ctx, p1, p2, p2b, p1b, piece.colors.rightBottom);
  fillQuad(ctx, p3, p2, p2b, p3b, piece.colors.frontBottom);

  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.fillStyle = piece.colors.top;
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
  ctx.lineWidth = Math.max(0.6, piece.scale * 0.012);
  ctx.stroke();

  ctx.restore();
}

function drawSparks(ctx: CanvasRenderingContext2D, sparks: Spark[]) {
  for (const spark of sparks) {
    const alpha = Math.max(0, 1 - spark.age / spark.life);
    if (alpha <= 0.01) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = spark.color;
    ctx.beginPath();
    ctx.arc(spark.x, spark.y, spark.size * (0.5 + alpha * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawEffects(
  ctx: CanvasRenderingContext2D,
  effects: Effect[],
  palette: Palette,
) {
  for (const effect of effects) {
    const progress = clamp(effect.age / effect.life, 0, 1);
    const remaining = 1 - progress;
    if (effect.kind === "pulse") {
      const radius = 14 + progress * 74;
      ctx.save();
      ctx.globalAlpha = remaining * 0.58;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = Math.max(1.2, 2.2 * remaining);
      ctx.beginPath();
      ctx.ellipse(effect.x, effect.y, radius, radius * 0.42, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = remaining * 0.24;
      ctx.beginPath();
      ctx.ellipse(
        effect.x,
        effect.y,
        radius * 0.66,
        radius * 0.28,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      ctx.restore();
      continue;
    }

    ctx.save();
    ctx.globalAlpha = clamp(remaining * 1.4, 0, 1);
    ctx.font =
      '800 16px -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = palette.canvasInk;
    ctx.shadowColor = "rgba(255, 255, 255, 0.65)";
    ctx.shadowBlur = 10;
    ctx.fillText(effect.text ?? "", effect.x, effect.y - progress * 30);
    ctx.restore();
  }
}

function drawSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  alpha: number,
  color: string,
) {
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.quadraticCurveTo(x, y, x, y + radius);
  ctx.quadraticCurveTo(x, y, x - radius, y);
  ctx.quadraticCurveTo(x, y, x, y - radius);
  ctx.fill();
  ctx.restore();
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: Palette,
) {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, palette.skyTop);
  sky.addColorStop(1, palette.skyBottom);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  const warm = ctx.createRadialGradient(
    width * 0.18,
    height * 0.16,
    0,
    width * 0.18,
    height * 0.16,
    Math.max(width, height) * 0.72,
  );
  warm.addColorStop(0, palette.warmGlow);
  warm.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, width, height);

  const cool = ctx.createRadialGradient(
    width * 0.88,
    height * 0.7,
    0,
    width * 0.88,
    height * 0.7,
    Math.max(width, height) * 0.66,
  );
  cool.addColorStop(0, palette.coolGlow);
  cool.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, width, height);

  // 固定的柔光泡泡，给空白天空一点层次。
  const dots: ReadonlyArray<[number, number, number]> = [
    [0.09, 0.24, 0.12],
    [0.88, 0.16, 0.13],
    [0.76, 0.7, 0.11],
    [0.2, 0.82, 0.1],
    [0.52, 0.36, 0.055],
    [0.67, 0.54, 0.04],
    [0.34, 0.56, 0.032],
  ];
  for (const [fx, fy, fr] of dots) {
    const radius = Math.max(width, height) * fr;
    const glow = ctx.createRadialGradient(
      width * fx,
      height * fy,
      0,
      width * fx,
      height * fy,
      radius,
    );
    glow.addColorStop(0, palette.dust);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(width * fx, height * fy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // 底部薄雾，让塔身像浮在云端。
  const floor = ctx.createLinearGradient(0, height * 0.68, 0, height);
  floor.addColorStop(0, "rgba(0, 0, 0, 0)");
  floor.addColorStop(1, palette.haze);
  ctx.fillStyle = floor;
  ctx.fillRect(0, height * 0.68, width, height * 0.32);

  // 塔后的一圈极淡光晕。
  ctx.save();
  ctx.globalAlpha = 0.32;
  ctx.strokeStyle = palette.haze;
  ctx.lineWidth = Math.max(1, width * 0.002);
  ctx.beginPath();
  ctx.ellipse(
    width / 2,
    height * 0.44,
    Math.min(width, height) * 0.42,
    Math.min(width, height) * 0.2,
    0,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
  ctx.restore();
}

function createSparks(
  x: number,
  y: number,
  count: number,
  power = 1,
): Spark[] {
  return Array.from({ length: count }, () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = (36 + Math.random() * 128) * power;
    return {
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 36,
      age: 0,
      life: 0.45 + Math.random() * 0.38,
      size: 1.4 + Math.random() * 2.6,
      color:
        SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)] ??
        "#ffffff",
    };
  });
}

export function StackGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [initialGame] = useState<GameState>(createReadyGame);
  const gameRef = useRef<GameState>(initialGame);
  const [ui, setUi] = useState<UiState>({
    phase: "ready",
    floors: 0,
    perfects: 0,
    durationMs: 0,
    newBest: false,
  });
  const [localBest, setLocalBest] = useState<number>(readLocalBest);
  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const viewRef = useRef<ViewSize>({ w: 0, h: 0, dpr: 1 });
  const cameraRef = useRef(8);
  const cameraPlanRef = useRef({ x: 0, z: 0 });
  const zoomRef = useRef(1);
  const shakeRef = useRef(0);
  const cameraSnapRef = useRef(true);
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);
  const bgRef = useRef<HTMLCanvasElement | null>(null);
  const bgKeyRef = useRef("");
  const debrisRef = useRef<Debris[]>([]);
  const sparksRef = useRef<Spark[]>([]);
  const effectsRef = useRef<Effect[]>([]);
  const reportedRef = useRef(false);

  const statBest =
    stat?.variants.find((item) => item.variant === variant)?.bestScore ??
    stat?.bestScore ??
    0;

  const propsRef = useRef({
    gameId: game.id,
    variant,
    statBest,
    onResult,
    onNotice,
  });
  propsRef.current = {
    gameId: game.id,
    variant,
    statBest,
    onResult,
    onNotice,
  };

  const best = Math.max(localBest, statBest, ui.floors);
  const accentStyle = {
    "--stack-accent": game.accent,
    "--stack-accent-2": game.accent2,
    "--stack-deep": game.deep,
  } as CSSProperties;

  const finishRun = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "falling") return;
    current.phase = "over";
    current.moving = null;

    const floors = current.floors;
    const durationMs = current.durationMs;
    const props = propsRef.current;
    const previousBest = Math.max(localBestRef.current, props.statBest);
    const isNewBest = floors > previousBest;

    if (floors > localBestRef.current) {
      localBestRef.current = floors;
      setLocalBest(floors);
      try {
        localStorage.setItem(BEST_KEY, String(floors));
      } catch {
        // 隐私模式写不进去也不影响本局。
      }
    }

    setUi({
      phase: "over",
      floors,
      perfects: current.perfects,
      durationMs,
      newBest: isNewBest,
    });

    if (reportedRef.current) return;
    reportedRef.current = true;
    props.onResult({
      gameId: props.gameId,
      variant: props.variant,
      mode: "solo",
      result: "complete",
      score: floors,
      durationMs,
      detail: `高度 ${floors} 层 · 完美 ${current.perfects} 次`,
    });
    props.onNotice(
      floors > 0
        ? `叠到 ${floors} 层${isNewBest ? "，刷新最高纪录！" : ""}，已记入战绩`
        : "这一局没叠上去，已记入战绩，再来一次吧",
    );
  }, []);

  const draw = useCallback((now: number) => {
    const ctx = ctxRef.current;
    const view = viewRef.current;
    if (!ctx || view.w <= 1 || view.h <= 1) return;

    const current = gameRef.current;
    const palette = paletteRef.current;
    const { w, h } = view;

    ctx.clearRect(0, 0, w, h);

    const bgKey = `${Math.round(w)}x${Math.round(h)}@${view.dpr}|${palette.skyTop}|${palette.skyBottom}|${palette.warmGlow}|${palette.coolGlow}|${palette.dust}|${palette.haze}`;
    let bg = bgRef.current;
    if (!bg) {
      bg = document.createElement("canvas");
      bgRef.current = bg;
    }
    if (bgKeyRef.current !== bgKey) {
      bg.width = Math.max(1, Math.round(w * view.dpr));
      bg.height = Math.max(1, Math.round(h * view.dpr));
      const bgCtx = bg.getContext("2d");
      if (bgCtx) {
        bgCtx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
        paintBackground(bgCtx, w, h, palette);
      }
      bgKeyRef.current = bgKey;
    }
    if (bg.width > 1 && bg.height > 1) {
      ctx.drawImage(bg, 0, 0, w, h);
    }

    const scale = fitScale(w, h) * zoomRef.current;
    const cameraY = cameraRef.current;
    const plan = cameraPlanRef.current;
    const shake = shakeRef.current;
    const shakeX = Math.sin(now * 0.09) * shake;
    const shakeY = Math.cos(now * 0.13) * shake * 0.6;
    const project: Projector = (x, z, y) => ({
      x: w / 2 + (x - plan.x - (z - plan.z)) * ISO_X * scale + shakeX,
      y: (x + z) * ISO_Y * scale - (y - cameraY) * scale + shakeY,
    });

    const blocks = current.blocks;
    const top = blocks[blocks.length - 1];
    if (!top) return;

    const topSurface = project(top.x, top.z, blocks.length + 0.05);

    // 塔顶光晕
    const glowRadius = Math.max(w * 0.2, scale * 3.4);
    const glow = ctx.createRadialGradient(
      topSurface.x,
      topSurface.y,
      0,
      topSurface.x,
      topSurface.y,
      glowRadius,
    );
    glow.addColorStop(0, palette.topGlow);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(topSurface.x, topSurface.y, glowRadius, 0, Math.PI * 2);
    ctx.fill();

    // 塔底阴影
    const basePoint = project(0, 0, 0.02);
    if (basePoint.y > -scale * 2 && basePoint.y < h + scale * 2) {
      ctx.save();
      ctx.translate(basePoint.x, basePoint.y);
      ctx.scale(1, 0.36);
      const shadowRadius = scale * 2.4;
      const shadow = ctx.createRadialGradient(
        0,
        0,
        0,
        0,
        0,
        shadowRadius,
      );
      shadow.addColorStop(0, palette.shadow);
      shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = shadow;
      ctx.beginPath();
      ctx.arc(0, 0, shadowRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 只画相机视野附近的层，塔很高时也能保持流畅。
    const scrollLevels =
      Math.ceil((h * (1 - FOCUS_RATIO)) / Math.max(1, scale)) + 6;
    const startIndex = Math.max(0, blocks.length - scrollLevels);
    for (let index = startIndex; index < blocks.length; index += 1) {
      drawIsoBlock(ctx, blocks[index], project, scale, false);
    }

    if (current.moving) {
      drawIsoBlock(ctx, current.moving, project, scale, true);
    }

    if (current.phase === "ready") {
      const t = now / 1000;
      const bob = Math.sin(t * 1.2) * 3;
      drawSparkle(
        ctx,
        topSurface.x - scale * 0.98,
        topSurface.y - scale * 0.34 + bob,
        Math.max(2.6, scale * 0.075),
        0.34 + Math.sin(t * 1.6) * 0.18,
        palette.accent,
      );
      drawSparkle(
        ctx,
        topSurface.x + scale * 0.92,
        topSurface.y - scale * 0.62 - bob * 0.6,
        Math.max(2.2, scale * 0.055),
        0.3 + Math.cos(t * 1.4) * 0.14,
        "#ffffff",
      );
      drawSparkle(
        ctx,
        topSurface.x + scale * 0.18,
        topSurface.y - scale * 1.08 + bob * 0.5,
        Math.max(1.8, scale * 0.042),
        0.26 + Math.sin(t * 2.1) * 0.12,
        palette.accent,
      );
    }

    for (const piece of debrisRef.current) {
      drawDebris(ctx, piece);
    }
    drawSparks(ctx, sparksRef.current);
    drawEffects(ctx, effectsRef.current, palette);
  }, []);

  const update = useCallback(
    (dt: number, now: number) => {
      const current = gameRef.current;
      const view = viewRef.current;

      if (view.w > 1 && view.h > 1) {
        const baseScale = fitScale(view.w, view.h);
        const zoomTarget =
          1 - Math.min(0.2, Math.max(0, current.floors) * 0.004);
        const snap = cameraSnapRef.current;
        const zoomEase = snap ? 1 : 1 - Math.exp(-dt * 5.5);
        zoomRef.current += (zoomTarget - zoomRef.current) * zoomEase;

        const scale = Math.max(1, baseScale * zoomRef.current);
        const focus = current.blocks.length + 0.5;
        const targetCamera = focus + (FOCUS_RATIO * view.h) / scale;
        if (snap) {
          cameraRef.current = targetCamera;
          cameraSnapRef.current = false;
        } else {
          cameraRef.current +=
            (targetCamera - cameraRef.current) * (1 - Math.exp(-dt * 6.5));
        }

        const topBlock = current.blocks[current.blocks.length - 1];
        if (topBlock) {
          const planEase = snap ? 1 : 1 - Math.exp(-dt * 6.5);
          cameraPlanRef.current.x +=
            (topBlock.x - cameraPlanRef.current.x) * planEase;
          cameraPlanRef.current.z +=
            (topBlock.z - cameraPlanRef.current.z) * planEase;
        }
      }

      if (current.phase === "playing" && current.moving) {
        const moving = current.moving;
        const position = moving.axis === "x" ? moving.x : moving.z;
        let next = position + moving.dir * moving.speed * dt;
        if (next >= moving.max) {
          next = moving.max;
          moving.dir = -1;
        } else if (next <= moving.min) {
          next = moving.min;
          moving.dir = 1;
        }
        if (moving.axis === "x") moving.x = next;
        else moving.z = next;
      }

      if (current.phase === "playing" && current.settle > 0) {
        current.settle -= dt;
        if (current.settle <= 0) {
          current.settle = 0;
          if (!current.moving) spawnMoving(current);
        }
      }

      if (shakeRef.current > 0) {
        shakeRef.current = Math.max(0, shakeRef.current - dt * 26);
      }

      for (const piece of debrisRef.current) {
        piece.age += dt;
        piece.vy += piece.gravity * dt;
        piece.fall += piece.vy * dt;
        piece.dx += piece.vx * dt;
        piece.angle += piece.spin * dt;
        piece.alpha = Math.max(
          0,
          1 - Math.pow(clamp(piece.age / piece.life, 0, 1), 1.25),
        );
      }
      const bottom = view.h > 1 ? view.h + 260 : 2600;
      debrisRef.current = debrisRef.current.filter(
        (piece) => piece.age < piece.life && piece.sy + piece.fall < bottom,
      );

      for (const spark of sparksRef.current) {
        spark.age += dt;
        spark.vy += 320 * dt;
        spark.vx *= 1 - Math.min(1, dt * 1.4);
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
      }
      sparksRef.current = sparksRef.current.filter(
        (spark) => spark.age < spark.life,
      );

      for (const effect of effectsRef.current) effect.age += dt;
      effectsRef.current = effectsRef.current.filter(
        (effect) => effect.age < effect.life,
      );

      if (current.phase === "falling" && now >= current.overAt) {
        finishRun();
      }
    },
    [finishRun],
  );

  const startRun = useCallback(() => {
    const next: GameState = {
      blocks: [{ level: 0, x: 0, z: 0, w: START_SIZE, d: START_SIZE }],
      moving: null,
      phase: "playing",
      floors: 0,
      perfects: 0,
      settle: 0,
      startedAt: Date.now(),
      durationMs: 0,
      overAt: 0,
    };
    spawnMoving(next);
    gameRef.current = next;
    reportedRef.current = false;
    debrisRef.current = [];
    sparksRef.current = [];
    effectsRef.current = [];
    zoomRef.current = 1;
    shakeRef.current = 0;
    cameraSnapRef.current = true;
    cameraPlanRef.current = { x: 0, z: 0 };

    const view = viewRef.current;
    if (view.w > 1 && view.h > 1) {
      const scale = fitScale(view.w, view.h);
      cameraRef.current =
        next.blocks.length + 0.5 + (FOCUS_RATIO * view.h) / scale;
      cameraSnapRef.current = false;
    }

    setUi({
      phase: "playing",
      floors: 0,
      perfects: 0,
      durationMs: 0,
      newBest: false,
    });
    draw(performance.now());
  }, [draw]);

  const drop = useCallback(() => {
    const current = gameRef.current;
    if (current.phase !== "playing" || !current.moving) return;
    // 刚点开始/重开时的连击不要立刻把第一块丢出去。
    if (
      current.startedAt !== null &&
      Date.now() - current.startedAt < 260
    ) {
      return;
    }
    const moving = current.moving;
    const top = current.blocks[current.blocks.length - 1];
    if (!top) return;

    const view = viewRef.current;
    const hasView = view.w > 1 && view.h > 1;
    const scale = fitScale(Math.max(1, view.w), Math.max(1, view.h)) *
      zoomRef.current;
    const cameraY = cameraRef.current;
    const plan = cameraPlanRef.current;
    const project: Projector = (x, z, y) => ({
      x:
        view.w / 2 +
        (x - plan.x - (z - plan.z)) * ISO_X * scale,
      y: (x + z) * ISO_Y * scale - (y - cameraY) * scale,
    });

    const axis = moving.axis;
    const lowerCenter = axis === "x" ? top.x : top.z;
    const lowerSize = axis === "x" ? top.w : top.d;
    const movingCenter = axis === "x" ? moving.x : moving.z;
    const movingSize = axis === "x" ? moving.w : moving.d;
    const otherCenter = axis === "x" ? moving.z : moving.x;
    const otherSize = axis === "x" ? moving.d : moving.w;
    const movingStart = movingCenter - movingSize / 2;
    const movingEnd = movingCenter + movingSize / 2;
    const overlapStart = Math.max(
      lowerCenter - lowerSize / 2,
      movingStart,
    );
    const overlapEnd = Math.min(
      lowerCenter + lowerSize / 2,
      movingEnd,
    );
    const overlap = overlapEnd - overlapStart;

    const addDebris = (
      start: number,
      end: number,
      sideCenter: number,
      sideSize: number,
      level: number,
      power: number,
    ) => {
      const length = end - start;
      if (!hasView || length <= 0.02) return;
      const chunks = length > 0.72 ? 2 : 1;
      const topScreen = project(
        axis === "x" ? movingCenter : otherCenter,
        axis === "z" ? movingCenter : otherCenter,
        level + 1,
      );
      for (let index = 0; index < chunks; index += 1) {
        const chunkStart = start + (length * index) / chunks;
        const chunkEnd = start + (length * (index + 1)) / chunks;
        const chunkCenter = (chunkStart + chunkEnd) / 2;
        const centerX = axis === "x" ? chunkCenter : sideCenter;
        const centerZ = axis === "z" ? chunkCenter : sideCenter;
        const pieceWidth = axis === "x" ? chunkEnd - chunkStart : sideSize;
        const pieceDepth = axis === "z" ? chunkEnd - chunkStart : sideSize;
        const screen = project(centerX, centerZ, level + 1);
        const away = screen.x >= topScreen.x ? 1 : -1;
        const life = 0.88 + Math.random() * 0.26;
        debrisRef.current.push({
          sx: screen.x,
          sy: screen.y,
          w: pieceWidth,
          d: pieceDepth,
          scale,
          colors: blockColors(level),
          dx: 0,
          fall: 0,
          vx: away * (22 + Math.random() * 72) * power,
          vy: (-30 - Math.random() * 60) * power,
          gravity: 1280 + Math.random() * 420,
          angle: 0,
          spin: (Math.random() - 0.5) * 2.6,
          age: 0,
          life,
          alpha: 1,
        });
      }
    };

    // 完全没有重叠：整块掉下去，进入短暂的下坠镜头。
    if (overlap <= 0.012) {
      if (hasView) {
        addDebris(
          movingStart,
          movingEnd,
          otherCenter,
          otherSize,
          moving.level,
          1.35,
        );
        const topScreen = project(moving.x, moving.z, moving.level + 1);
        effectsRef.current.push({
          kind: "text",
          text: "没接住",
          x: topScreen.x,
          y: topScreen.y - 12,
          age: 0,
          life: 1,
        });
        sparksRef.current.push(
          ...createSparks(topScreen.x, topScreen.y, 12, 1.25),
        );
      }
      current.moving = null;
      current.phase = "falling";
      current.overAt = performance.now() + MISS_DELAY_MS;
      current.durationMs =
        current.startedAt === null
          ? 0
          : Math.max(0, Date.now() - current.startedAt);
      shakeRef.current = 9;
      setUi((previous) => ({ ...previous, phase: "falling" }));
      return;
    }

    const offset = movingCenter - lowerCenter;
    const perfectTolerance = Math.max(
      PERFECT_MIN,
      Math.min(PERFECT_MAX, lowerSize * 0.06),
    );
    const perfect = Math.abs(offset) <= perfectTolerance;
    const placedCenter = perfect
      ? lowerCenter
      : (overlapStart + overlapEnd) / 2;
    const placedSize = perfect ? movingSize : overlap;

    if (!perfect) {
      addDebris(
        movingStart,
        overlapStart,
        otherCenter,
        otherSize,
        moving.level,
        1,
      );
      addDebris(
        overlapEnd,
        movingEnd,
        otherCenter,
        otherSize,
        moving.level,
        1,
      );
    }

    const placed: BlockLike =
      axis === "x"
        ? {
            level: moving.level,
            x: placedCenter,
            z: moving.z,
            w: placedSize,
            d: moving.d,
          }
        : {
            level: moving.level,
            x: moving.x,
            z: placedCenter,
            w: moving.w,
            d: placedSize,
          };

    if (hasView) {
      const placedScreen = project(
        placed.x,
        placed.z,
        placed.level + 1,
      );
      effectsRef.current.push({
        kind: "pulse",
        x: placedScreen.x,
        y: placedScreen.y,
        age: 0,
        life: 0.5,
      });
      if (perfect) {
        effectsRef.current.push({
          kind: "text",
          text: "完美",
          x: placedScreen.x,
          y: placedScreen.y - 8,
          age: 0,
          life: 0.9,
        });
        sparksRef.current.push(
          ...createSparks(placedScreen.x, placedScreen.y, 10),
        );
      } else {
        sparksRef.current.push(
          ...createSparks(placedScreen.x, placedScreen.y, 4),
        );
        const cutSize = Math.max(0, movingSize - overlap);
        shakeRef.current = Math.max(
          shakeRef.current,
          Math.min(3.4, 0.7 + cutSize * 1.5),
        );
      }
    }

    current.blocks.push(placed);
    current.floors = current.blocks.length - 1;
    if (perfect) current.perfects += 1;
    current.moving = null;
    current.settle = SETTLE_SECONDS;

    setUi((previous) => ({
      ...previous,
      floors: current.floors,
      perfects: current.perfects,
    }));
  }, []);

  const handleStagePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button")) {
      return;
    }
    const phase = gameRef.current.phase;
    if (phase === "ready") {
      event.preventDefault();
      startRun();
      return;
    }
    if (phase === "playing") {
      event.preventDefault();
      drop();
    }
  };

  // 空格 / Enter：开始、落块、重开。焦点在按钮/链接上时交给原生点击。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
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
      if (target && target.closest("button, a, [role='button']")) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        return;
      }
      const key = event.key;
      const isConfirm =
        key === " " ||
        key === "Spacebar" ||
        event.code === "Space" ||
        key === "Enter" ||
        event.code === "Enter" ||
        event.code === "NumpadEnter";
      if (!isConfirm) return;

      const phase = gameRef.current.phase;
      if (phase === "falling") {
        // 碎块下坠的这半秒里也拦住空格，否则页面会跟着往下滚。
        event.preventDefault();
        return;
      }
      if (phase === "ready" || phase === "playing" || phase === "over") {
        event.preventDefault();
        if (event.repeat) return;
        if (phase === "playing") drop();
        else startRun();
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drop, startRun]);

  // 深浅色切换时重新读取画布色板。
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const apply = () => {
      paletteRef.current = readPalette(root);
      draw(performance.now());
    };
    apply();
    const observer =
      typeof MutationObserver === "function"
        ? new MutationObserver(apply)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance"],
    });
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    media?.addEventListener("change", apply);
    return () => {
      observer?.disconnect();
      media?.removeEventListener("change", apply);
    };
  }, [draw, game.accent, game.accent2, game.deep]);

  // 尺寸自适应：按容器的 CSS 尺寸 × DPR 重设画布，避免拉伸与发虚。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = clamp(window.devicePixelRatio || 1, 1, 3);
      const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
      const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;
      viewRef.current = {
        w: rect.width,
        h: rect.height,
        dpr,
      };
      cameraSnapRef.current = true;
      draw(performance.now());
    };

    resize();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(resize)
        : null;
    observer?.observe(canvas);
    const viewport = window.visualViewport;
    window.addEventListener("resize", resize);
    viewport?.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      viewport?.removeEventListener("resize", resize);
    };
  }, [draw]);

  // 单一渲染循环：更新横移、相机、碎块、粒子与镜头抖动。
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      update(dt, now);
      draw(now);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [draw, update]);

  return (
    <div
      className="stack-game"
      data-testid="stack-game"
      ref={rootRef}
      style={accentStyle}
    >
      <div
        className="stack-stage"
        role="application"
        aria-label="堆叠塔：点按画面、按空格或 Enter 落下方块"
        tabIndex={0}
        onPointerDown={handleStagePointerDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas
          ref={canvasRef}
          className="stack-canvas"
          data-testid="stack-canvas"
          aria-hidden="true"
        />

        <div className="stack-hud">
          <div
            className="stack-hud-chip stack-hud-score"
            data-testid="stack-score"
          >
            <small>层数</small>
            <b>{ui.floors}</b>
          </div>
          <div
            className="stack-hud-chip stack-hud-best"
            data-testid="stack-best"
          >
            <small>最高</small>
            <b>{best}</b>
          </div>
        </div>

        {ui.phase === "ready" ? (
          <div
            className="stack-overlay stack-overlay-ready"
            data-testid="stack-overlay"
          >
            <div className="stack-card">
              <span className="stack-kicker">STACK</span>
              <h2>一块一块，叠到云端</h2>
              <p>
                看准时机落下方块，只保留重叠的部分。
                <br />
                越叠越准，塔就越高。
              </p>
              <button
                type="button"
                className="stack-primary"
                data-testid="stack-start"
                onClick={startRun}
              >
                开始堆叠
              </button>
              <small className="stack-note">
                点击画面 / 空格 / Enter 开始
              </small>
            </div>
          </div>
        ) : null}

        {ui.phase === "over" ? (
          <div
            className="stack-overlay stack-overlay-over"
            data-testid="stack-overlay"
            role="status"
          >
            <div className="stack-card">
              <span className="stack-kicker">
                {ui.newBest ? "NEW BEST" : "GAME OVER"}
              </span>
              <h2>{ui.newBest ? "新纪录！" : "塔倒了"}</h2>
              {ui.newBest ? (
                <span className="stack-newbest">刷新个人最高层数</span>
              ) : null}
              <div className="stack-result">
                <div>
                  <small>层数</small>
                  <b>{ui.floors}</b>
                </div>
                <div>
                  <small>最高</small>
                  <b>{best}</b>
                </div>
                <div>
                  <small>用时</small>
                  <b>{formatClock(ui.durationMs)}</b>
                </div>
              </div>
              <small className="stack-note">
                {ui.perfects > 0
                  ? `完美落点 ${ui.perfects} 次`
                  : "下一座塔会更高"}
              </small>
              <button
                type="button"
                className="stack-primary"
                data-testid="stack-restart"
                onClick={startRun}
              >
                再来一局
              </button>
              <small className="stack-note">空格 / Enter 也能重开</small>
            </div>
          </div>
        ) : null}

        {ui.phase === "playing" ? (
          <button
            type="button"
            className="stack-drop"
            data-testid="stack-drop"
            aria-label="落下方块"
            onClick={drop}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span className="stack-drop-icon" aria-hidden="true">
              ↓
            </span>
            <span>落块</span>
          </button>
        ) : null}
      </div>

      <p className="stack-foot">
        <span>
          点击画面 / <kbd>空格</kbd> / <kbd>Enter</kbd> 落块
        </span>
        <span className="stack-foot-sep" aria-hidden="true">
          ·
        </span>
        <span>重叠越准，留下的方块越大</span>
      </p>
    </div>
  );
}
