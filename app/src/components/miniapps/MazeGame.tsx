import { useCallback, useEffect, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./boardmaze.css";

type Direction = "up" | "down" | "left" | "right";
type Phase = "ready" | "playing" | "won";

type Tier = (typeof TIERS)[number]["id"];

type Maze = {
  size: number;
  /** 1 = 墙，0 = 通道。 */
  cells: Uint8Array;
};

type Run = {
  tier: Tier;
  maze: Maze;
  player: number;
  /** 已经走过的格子，回头时会裁掉闭环，保证轨迹永远不重叠。 */
  trail: number[];
  moves: number;
  phase: Phase;
};

type Best = {
  time: number | null;
  steps: number | null;
};

const TIERS = [
  { id: "easy", label: "简单", size: 11, note: "11 × 11" },
  { id: "normal", label: "普通", size: 15, note: "15 × 15" },
  { id: "hard", label: "困难", size: 21, note: "21 × 21" },
] as const;

const VECTORS: Record<Direction, readonly [number, number]> = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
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

const CARVE_STEPS: ReadonlyArray<readonly [number, number]> = [
  [0, 2],
  [2, 0],
  [0, -2],
  [-2, 0],
];

const BEST_TIME_PREFIX = "paopao:maze:best-time:";
const BEST_STEPS_PREFIX = "paopao:maze:best-steps:";

const MAZE_COLORS = {
  bg0: "#151022",
  bg1: "#1c1531",
  bg2: "#241a3d",
  glow: "rgba(139, 92, 246, 0.22)",
  wall: "#3a2d5e",
  wallLight: "rgba(167, 139, 250, 0.14)",
  trailSoft: "rgba(94, 234, 212, 0.22)",
  trail: "rgba(94, 234, 212, 0.78)",
  entrance: "rgba(94, 234, 212, 0.6)",
  exit: "#a3e635",
  exitGlow: "rgba(163, 230, 53, 0.42)",
  playerGlow: "rgba(167, 139, 250, 0.6)",
  playerA: "#f8fafc",
  playerB: "#c4b5fd",
  playerEdge: "rgba(15, 10, 30, 0.55)",
};

function tierOf(variant: string): Tier {
  const value = variant.toLowerCase();
  if (
    value.includes("hard") ||
    value.includes("困难") ||
    value.includes("挑战")
  ) {
    return "hard";
  }
  if (
    value.includes("normal") ||
    value.includes("medium") ||
    value.includes("普通") ||
    value.includes("进阶")
  ) {
    return "normal";
  }
  return "easy";
}

function tierMeta(tier: Tier): (typeof TIERS)[number] {
  return TIERS.find((item) => item.id === tier) ?? TIERS[0];
}

function nextTierOf(tier: Tier): Tier {
  const index = TIERS.findIndex((item) => item.id === tier);
  return TIERS[(index + 1) % TIERS.length].id;
}

function isReachable(maze: Maze): boolean {
  const { size, cells } = maze;
  const goal = size * size - 1;
  const seen = new Uint8Array(cells.length);
  const queue: number[] = [0];
  seen[0] = 1;
  for (let head = 0; head < queue.length; head += 1) {
    const index = queue[head];
    if (index === goal) return true;
    const row = Math.floor(index / size);
    const col = index % size;
    const neighbours: ReadonlyArray<readonly [number, number]> = [
      [row - 1, col],
      [row + 1, col],
      [row, col - 1],
      [row, col + 1],
    ];
    for (const [nextRow, nextCol] of neighbours) {
      if (
        nextRow < 0 ||
        nextRow >= size ||
        nextCol < 0 ||
        nextCol >= size
      ) {
        continue;
      }
      const next = nextRow * size + nextCol;
      if (seen[next] === 1 || cells[next] === 1) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }
  return false;
}

/**
 * 递归回溯（随机深度优先）生成完美迷宫：所有通道两两连通且没有环，
 * 入口 (0,0) 与出口 (size-1,size-1) 各接一条边上的短通道。
 */
function generateMaze(size: number): Maze {
  let fallback: Maze | null = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const cells = new Uint8Array(size * size).fill(1);
    const start = size + 1;
    cells[start] = 0;
    const stack: number[] = [start];

    while (stack.length > 0) {
      const current = stack[stack.length - 1];
      const row = Math.floor(current / size);
      const col = current % size;
      const options: number[] = [];
      for (const [dr, dc] of CARVE_STEPS) {
        const nextRow = row + dr;
        const nextCol = col + dc;
        if (
          nextRow <= 0 ||
          nextRow >= size - 1 ||
          nextCol <= 0 ||
          nextCol >= size - 1
        ) {
          continue;
        }
        if (cells[nextRow * size + nextCol] === 0) continue;
        options.push(nextRow * size + nextCol);
      }
      if (options.length === 0) {
        stack.pop();
        continue;
      }
      const chosen = options[Math.floor(Math.random() * options.length)];
      const chosenRow = Math.floor(chosen / size);
      const chosenCol = chosen % size;
      cells[((row + chosenRow) / 2) * size + (col + chosenCol) / 2] = 0;
      cells[chosen] = 0;
      stack.push(chosen);
    }

    // 入口与出口都从边角接进第一条通道，保证从第一格就能走。
    cells[0] = 0;
    cells[1] = 0;
    cells[(size - 1) * size + (size - 1)] = 0;
    cells[(size - 1) * size + (size - 2)] = 0;

    const maze: Maze = { size, cells };
    fallback = maze;
    if (isReachable(maze)) return maze;
  }
  return fallback ?? { size, cells: new Uint8Array(size * size) };
}

function newRun(tier: Tier): Run {
  const meta = tierMeta(tier);
  return {
    tier,
    maze: generateMaze(meta.size),
    player: 0,
    trail: [0],
    moves: 0,
    phase: "ready",
  };
}

function readBest(tier: Tier): Best {
  try {
    const rawTime = window.localStorage.getItem(`${BEST_TIME_PREFIX}${tier}`);
    const rawSteps = window.localStorage.getItem(`${BEST_STEPS_PREFIX}${tier}`);
    const time = rawTime === null ? NaN : Number(rawTime);
    const steps = rawSteps === null ? NaN : Number(rawSteps);
    return {
      time: Number.isFinite(time) && time > 0 ? Math.round(time) : null,
      steps: Number.isFinite(steps) && steps > 0 ? Math.round(steps) : null,
    };
  } catch {
    return { time: null, steps: null };
  }
}

function writeBest(tier: Tier, key: "time" | "steps", value: number) {
  try {
    window.localStorage.setItem(
      `${key === "time" ? BEST_TIME_PREFIX : BEST_STEPS_PREFIX}${tier}`,
      String(Math.max(1, Math.round(value))),
    );
  } catch {
    // 隐私模式下只保留本次会话的成绩。
  }
}

function minimum(values: Array<number | null | undefined>): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || value <= 0) continue;
    if (result === null || value < result) result = value;
  }
  return result;
}

function easeOutCubic(value: number): number {
  return 1 - (1 - value) ** 3;
}

function roundedPath(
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

function cellCenter(index: number, size: number, cell: number): [number, number] {
  const row = Math.floor(index / size);
  const col = index % size;
  return [(col + 0.5) * cell, (row + 0.5) * cell];
}

function paintMaze(
  ctx: CanvasRenderingContext2D,
  maze: Maze,
  trail: number[],
  player: number,
  from: number | null,
  progress: number,
  width: number,
) {
  const { size, cells } = maze;
  const cell = width / size;
  ctx.clearRect(0, 0, width, width);

  const backdrop = ctx.createLinearGradient(0, 0, width, width);
  backdrop.addColorStop(0, MAZE_COLORS.bg0);
  backdrop.addColorStop(0.58, MAZE_COLORS.bg1);
  backdrop.addColorStop(1, MAZE_COLORS.bg2);
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, width, width);

  const corner = ctx.createRadialGradient(
    width * 0.84,
    width * 0.06,
    0,
    width * 0.84,
    width * 0.06,
    width * 0.72,
  );
  corner.addColorStop(0, MAZE_COLORS.glow);
  corner.addColorStop(1, "rgba(139, 92, 246, 0)");
  ctx.fillStyle = corner;
  ctx.fillRect(0, 0, width, width);

  const gap = Math.max(0.6, cell * 0.07);
  const radius = Math.max(1.4, cell * 0.2);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (cells[row * size + col] !== 1) continue;
      const x = col * cell + gap;
      const y = row * cell + gap;
      const block = cell - gap * 2;
      roundedPath(ctx, x, y, block, block, radius);
      ctx.fillStyle = MAZE_COLORS.wall;
      ctx.fill();
      roundedPath(
        ctx,
        x,
        y,
        block,
        Math.max(1, block * 0.34),
        radius * 0.8,
      );
      ctx.fillStyle = MAZE_COLORS.wallLight;
      ctx.fill();
    }
  }

  if (trail.length > 1) {
    ctx.beginPath();
    const [startX, startY] = cellCenter(trail[0], size, cell);
    ctx.moveTo(startX, startY);
    for (let index = 1; index < trail.length; index += 1) {
      const [x, y] = cellCenter(trail[index], size, cell);
      ctx.lineTo(x, y);
    }
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = MAZE_COLORS.trailSoft;
    ctx.lineWidth = Math.max(4, cell * 0.36);
    ctx.stroke();
    ctx.strokeStyle = MAZE_COLORS.trail;
    ctx.lineWidth = Math.max(1.8, cell * 0.14);
    ctx.stroke();
  }

  const [entranceX, entranceY] = cellCenter(0, size, cell);
  ctx.beginPath();
  ctx.arc(entranceX, entranceY, Math.max(2.6, cell * 0.25), 0, Math.PI * 2);
  ctx.strokeStyle = MAZE_COLORS.entrance;
  ctx.lineWidth = Math.max(1.4, cell * 0.08);
  ctx.stroke();

  const [exitX, exitY] = cellCenter(size * size - 1, size, cell);
  const exitRadius = Math.max(3, cell * 0.3);
  const exitHalo = ctx.createRadialGradient(
    exitX,
    exitY,
    0,
    exitX,
    exitY,
    exitRadius * 2.6,
  );
  exitHalo.addColorStop(0, MAZE_COLORS.exitGlow);
  exitHalo.addColorStop(1, "rgba(163, 230, 53, 0)");
  ctx.fillStyle = exitHalo;
  ctx.beginPath();
  ctx.arc(exitX, exitY, exitRadius * 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(exitX, exitY, exitRadius, 0, Math.PI * 2);
  ctx.fillStyle = MAZE_COLORS.exit;
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.86)";
  ctx.lineWidth = Math.max(1.2, cell * 0.05);
  ctx.stroke();

  let playerX: number;
  let playerY: number;
  if (from !== null && from !== player) {
    const [fromX, fromY] = cellCenter(from, size, cell);
    const [toX, toY] = cellCenter(player, size, cell);
    const eased = easeOutCubic(Math.min(1, Math.max(0, progress)));
    playerX = fromX + (toX - fromX) * eased;
    playerY = fromY + (toY - fromY) * eased;
  } else {
    [playerX, playerY] = cellCenter(player, size, cell);
  }
  const playerRadius = Math.max(3.6, cell * 0.3);
  const halo = ctx.createRadialGradient(
    playerX,
    playerY,
    0,
    playerX,
    playerY,
    playerRadius * 3.2,
  );
  halo.addColorStop(0, MAZE_COLORS.playerGlow);
  halo.addColorStop(1, "rgba(167, 139, 250, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(playerX, playerY, playerRadius * 3.2, 0, Math.PI * 2);
  ctx.fill();

  const dot = ctx.createLinearGradient(
    playerX - playerRadius,
    playerY - playerRadius,
    playerX + playerRadius,
    playerY + playerRadius,
  );
  dot.addColorStop(0, MAZE_COLORS.playerA);
  dot.addColorStop(1, MAZE_COLORS.playerB);
  ctx.beginPath();
  ctx.arc(playerX, playerY, playerRadius, 0, Math.PI * 2);
  ctx.fillStyle = dot;
  ctx.fill();
  ctx.strokeStyle = MAZE_COLORS.playerEdge;
  ctx.lineWidth = Math.max(1, cell * 0.05);
  ctx.stroke();
}

export function MazeGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [run, setRun] = useState<Run>(() => newRun(tierOf(variant)));
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [finalSteps, setFinalSteps] = useState(0);
  const [best, setBest] = useState<Best>({ time: null, steps: null });

  const runRef = useRef(run);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const lastMoveRef = useRef<{ from: number; to: number } | null>(null);
  const swipeRef = useRef<{ pointerId: number; x: number; y: number } | null>(
    null,
  );
  const propsRef = useRef({ gameId: game.id, onResult, onNotice });

  runRef.current = run;
  propsRef.current = { gameId: game.id, onResult, onNotice };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sceneRef = useRef({
    maze: run.maze,
    trail: run.trail,
    player: run.player,
  });
  const cssSizeRef = useRef(0);

  sceneRef.current = {
    maze: run.maze,
    trail: run.trail,
    player: run.player,
  };

  const paint = useCallback(
    (from: number | null, to: number, progress: number) => {
      const ctx = ctxRef.current;
      const width = cssSizeRef.current;
      if (!ctx || width <= 0) return;
      const scene = sceneRef.current;
      paintMaze(ctx, scene.maze, scene.trail, to, from, progress, width);
    },
    [],
  );

  const meta = tierMeta(run.tier);
  const isWon = run.phase === "won";
  const steps = run.moves;
  const shownElapsed = isWon ? finalDuration : elapsed;
  const statVariant =
    stat?.variants.find((item) => item.variant === run.tier) ?? stat;
  const serverBest = statVariant?.bestDurationMs ?? null;
  const bestTime = minimum([best.time, serverBest]);
  const nextTier = nextTierOf(run.tier);
  const nextMeta = tierMeta(nextTier);
  const nextLabel =
    run.tier === "hard" ? "回到简单" : `下一档 · ${nextMeta.label}`;

  useEffect(() => {
    setBest(readBest(run.tier));
  }, [run.tier]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) return;
      const css = Math.min(rect.width, rect.height);
      const dpr = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1));
      const pixels = Math.max(1, Math.round(css * dpr));
      if (canvas.width !== pixels || canvas.height !== pixels) {
        canvas.width = pixels;
        canvas.height = pixels;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;
      cssSizeRef.current = css;
      paint(null, sceneRef.current.player, 1);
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
  }, [paint]);

  useEffect(() => {
    const moved = lastMoveRef.current;
    lastMoveRef.current = null;
    if (!moved || moved.to !== run.player) {
      paint(null, run.player, 1);
      return;
    }
    let frame = 0;
    const startedAt = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / 130);
      paint(moved.from, run.player, progress);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [paint, run.maze, run.player, run.trail]);

  useEffect(() => {
    if (run.phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Date.now() - startedAt);
    }, 250);
    return () => window.clearInterval(timer);
  }, [run.phase]);

  const finish = useCallback((final: Run) => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    const duration =
      startedAtRef.current === null
        ? 0
        : Math.max(1, Date.now() - startedAtRef.current);
    setElapsed(duration);
    setFinalDuration(duration);
    setFinalSteps(final.moves);

    const previous = readBest(final.tier);
    const nextBest: Best = { ...previous };
    if (duration > 0 && (previous.time === null || duration < previous.time)) {
      nextBest.time = duration;
      writeBest(final.tier, "time", duration);
    }
    if (previous.steps === null || final.moves < previous.steps) {
      nextBest.steps = final.moves;
      writeBest(final.tier, "steps", final.moves);
    }
    setBest(nextBest);

    const tier = tierMeta(final.tier);
    const current = propsRef.current;
    current.onResult({
      gameId: current.gameId,
      variant: final.tier,
      mode: "solo",
      result: "win",
      score: final.moves,
      durationMs: duration,
      detail: `${tier.label} ${tier.note} · ${final.moves} 步 · 用时 ${formatClock(
        duration,
      )}`,
    });
    current.onNotice(
      `走出迷宫！${final.moves} 步 · ${formatClock(duration)}，已记入战绩`,
    );
  }, []);

  const begin = useCallback((tier: Tier) => {
    const next = newRun(tier);
    runRef.current = next;
    setRun(next);
    setElapsed(0);
    setFinalDuration(0);
    setFinalSteps(0);
    startedAtRef.current = null;
    reportedRef.current = false;
    lastMoveRef.current = null;
    swipeRef.current = null;
  }, []);

  const restart = useCallback(() => {
    begin(runRef.current.tier);
  }, [begin]);

  const advance = useCallback(() => {
    const target = nextTierOf(runRef.current.tier);
    onVariantChange(target);
    begin(target);
  }, [begin, onVariantChange]);

  const chooseTier = useCallback(
    (tier: Tier) => {
      if (tier === runRef.current.tier) return;
      onVariantChange(tier);
      begin(tier);
    },
    [begin, onVariantChange],
  );

  const propTier = tierOf(variant);
  useEffect(() => {
    if (runRef.current.tier === propTier) return;
    begin(propTier);
  }, [begin, propTier]);

  const move = useCallback(
    (direction: Direction) => {
      const current = runRef.current;
      if (current.phase === "won") return;
      const { size, cells } = current.maze;
      const row = Math.floor(current.player / size);
      const col = current.player % size;
      const [dr, dc] = VECTORS[direction];
      const nextRow = row + dr;
      const nextCol = col + dc;
      if (
        nextRow < 0 ||
        nextRow >= size ||
        nextCol < 0 ||
        nextCol >= size
      ) {
        return;
      }
      const next = nextRow * size + nextCol;
      if (cells[next] === 1) return;

      if (startedAtRef.current === null) {
        startedAtRef.current = Date.now();
      }
      const moves = current.moves + 1;
      const visitedAt = current.trail.indexOf(next);
      const trail =
        visitedAt >= 0
          ? current.trail.slice(0, visitedAt + 1)
          : [...current.trail, next];
      const won = next === size * size - 1;
      const nextRun: Run = {
        ...current,
        player: next,
        trail,
        moves,
        phase: won ? "won" : "playing",
      };
      lastMoveRef.current = { from: current.player, to: next };
      runRef.current = nextRun;
      setRun(nextRun);
      if (won) finish(nextRun);
    },
    [finish],
  );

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
      const direction = KEY_DIRECTIONS[key];
      if (direction) {
        event.preventDefault();
        if (!event.repeat) move(direction);
        return;
      }
      if (key === "r") {
        event.preventDefault();
        restart();
        return;
      }
      if (key === "n") {
        event.preventDefault();
        advance();
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [advance, move, restart]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (runRef.current.phase === "won") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    swipeRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 不支持指针捕获时，pointerup 里仍然能读到坐标。
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    swipeRef.current = null;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      move(dx > 0 ? "right" : "left");
    } else {
      move(dy > 0 ? "down" : "up");
    }
  };

  const onPointerCancel = () => {
    swipeRef.current = null;
  };

  return (
    <div className="bm-game bm-maze" data-testid="maze-game">
      <div className="bm-toolbar">
        <div className="bm-seg" role="tablist" aria-label="迷宫尺寸">
          {TIERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === run.tier}
              className={`bm-tab${item.id === run.tier ? " is-active" : ""}`}
              onClick={() => chooseTier(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="bm-actions">
          <button
            type="button"
            className="bm-btn"
            data-testid="restart"
            onClick={restart}
            aria-label="重新开始，生成一座同尺寸的新迷宫"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
          <button
            type="button"
            className="bm-btn bm-btn--soft"
            onClick={advance}
            aria-label={`下一档，${nextMeta.label} ${nextMeta.note}`}
          >
            <Icon name="chevronRight" size={15} />
            下一档
          </button>
        </div>
      </div>

      <div className="bm-hud" aria-label="迷宫本局数据">
        <div className="bm-hud-item">
          <small>尺寸</small>
          <b>
            {meta.size}
            <em>×{meta.size}</em>
          </b>
        </div>
        <div className="bm-hud-item">
          <small>计时</small>
          <b className="bm-mono">{formatClock(shownElapsed)}</b>
        </div>
        <div className="bm-hud-item" data-testid="score">
          <small>步数</small>
          <b>{steps}</b>
          <em>步</em>
        </div>
        <div className="bm-hud-item">
          <small>最佳</small>
          <b className="bm-mono">
            {bestTime === null ? "—" : formatClock(bestTime)}
          </b>
        </div>
      </div>

      <div className="bm-recordline">
        <span>
          本机最佳 <b>{best.steps === null ? "—" : `${best.steps} 步`}</b>
          <em>·</em>
          最快 <b>{best.time === null ? "—" : formatClock(best.time)}</b>
        </span>
        <span>
          {stat?.plays
            ? `平台 ${stat.plays} 局 · 最快 ${
                serverBest === null ? "—" : formatClock(serverBest)
              }`
            : "最高分保存在这台设备"}
        </span>
      </div>

      <div className="bm-maze-layout">
        <div className="bm-maze-main">
          <div
            className="bm-maze-stage"
            data-testid="board"
            role="group"
            aria-label={`迷宫棋盘 ${meta.note}。用方向键、WASD、滑动或屏幕方向按钮移动，从左上入口走到右下出口。`}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onLostPointerCapture={onPointerCancel}
            onContextMenu={(event) => event.preventDefault()}
          >
            <canvas
              ref={canvasRef}
              className="bm-maze-canvas"
              data-testid="canvas"
              role="img"
              aria-label={`迷宫 ${meta.note}，已走 ${steps} 步`}
            >
              迷宫棋盘
            </canvas>
            {isWon ? (
              <div
                className="bm-overlay"
                data-testid="win"
                role="dialog"
                aria-modal="true"
                aria-label="走出迷宫"
              >
                <div className="bm-overlay-card">
                  <span className="bm-overlay-badge" aria-hidden="true">
                    <Icon name="trophy" size={26} />
                  </span>
                  <b className="bm-overlay-title">走出迷宫！</b>
                  <p className="bm-overlay-sub">
                    {meta.label} · {meta.note} · 已记入战绩
                  </p>
                  <div className="bm-win-grid">
                    <span>
                      <small>用时</small>
                      <b className="bm-mono">{formatClock(finalDuration)}</b>
                    </span>
                    <span>
                      <small>步数</small>
                      <b>{finalSteps}</b>
                    </span>
                    <span>
                      <small>本机最快</small>
                      <b className="bm-mono">
                        {best.time === null ? "—" : formatClock(best.time)}
                      </b>
                    </span>
                  </div>
                  <div className="bm-overlay-actions">
                    <button
                      type="button"
                      className="bm-btn bm-btn--primary"
                      onClick={advance}
                    >
                      {nextLabel}
                    </button>
                    <button
                      type="button"
                      className="bm-btn"
                      onClick={restart}
                    >
                      再来一座
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <div className="bm-maze-legend" aria-label="图例">
            <span>
              <i className="bm-dot bm-dot--player" aria-hidden="true" />你
            </span>
            <span>
              <i className="bm-dot bm-dot--entrance" aria-hidden="true" />入口
            </span>
            <span>
              <i className="bm-dot bm-dot--exit" aria-hidden="true" />出口
            </span>
            <span>
              <i className="bm-dot bm-dot--trail" aria-hidden="true" />足迹
            </span>
          </div>
        </div>

        <aside className="bm-maze-side" aria-label="迷宫操作">
          <div className="bm-side-card">
            <div className="bm-side-head">
              <span>
                <small>MOVE</small>
                <b>方向键</b>
              </span>
              <span className="bm-mode-tag">滑动也可</span>
            </div>
            <div className="bm-dpad">
              <button
                type="button"
                className="bm-dpad-btn bm-dpad-up"
                onClick={() => move("up")}
                aria-label="向上移动"
              >
                ↑
              </button>
              <button
                type="button"
                className="bm-dpad-btn bm-dpad-left"
                onClick={() => move("left")}
                aria-label="向左移动"
              >
                ←
              </button>
              <span className="bm-dpad-center" aria-hidden="true">
                <Icon name="grid" size={17} />
              </span>
              <button
                type="button"
                className="bm-dpad-btn bm-dpad-right"
                onClick={() => move("right")}
                aria-label="向右移动"
              >
                →
              </button>
              <button
                type="button"
                className="bm-dpad-btn bm-dpad-down"
                onClick={() => move("down")}
                aria-label="向下移动"
              >
                ↓
              </button>
            </div>
            <div className="bm-keys">
              <span>
                <kbd>↑↓←→</kbd> / <kbd>WASD</kbd> 移动
              </span>
              <span>
                <kbd>R</kbd> 重开 · <kbd>N</kbd> 下一档
              </span>
            </div>
          </div>

          <div className="bm-side-tip">
            <Icon name="spark" size={14} />
            <span>
              走过的路不会重复画线，走回头路时自动收掉旧轨迹。碰到墙不会计步。
            </span>
          </div>
        </aside>
      </div>

      <p className="bm-foot">
        <Icon name="help" size={14} />
        <span>
          从左上角入口走到右下角出口。方向键 / WASD、在棋盘上滑动或点屏幕方向按钮移动；
          计时从第一步开始，走到出口后用时会记入排行榜。卡住了就重开，
          想换尺寸点「下一档」。
        </span>
      </p>
    </div>
  );
}
