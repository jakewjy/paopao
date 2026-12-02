import { useCallback, useEffect, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import {
  TETRIS_COLS,
  TETRIS_PIECES,
  TETRIS_ROWS,
  createTetrisState,
  dropTetris,
  holdTetris,
  moveTetris,
  rotateTetris,
  tetrisGhostY,
  tetrisGravityMs,
  tetrisPieceCells,
  tickTetris,
  type TetrisPieceType,
  type TetrisState,
} from "../../../../shared/tetris.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./tetris.css";

type Variant = "classic" | "fast";
type Action = "left" | "right" | "down" | "rotate" | "hard" | "hold";

type Palette = {
  boardTop: string;
  boardBottom: string;
  boardGlow: string;
  grid: string;
  ghost: string;
  pieces: Record<TetrisPieceType, string>;
};

type Flash = {
  id: number;
  lines: number;
  combo: number;
  tetris: boolean;
};

const FALLBACK_PALETTE: Palette = {
  boardTop: "#251b60",
  boardBottom: "#0c0825",
  boardGlow: "rgba(124, 108, 255, 0.22)",
  grid: "rgba(255, 255, 255, 0.055)",
  ghost: "rgba(255, 255, 255, 0.09)",
  pieces: {
    I: "#2fd4e6",
    J: "#5b8def",
    L: "#ff9f43",
    O: "#ffd93d",
    S: "#4ade80",
    T: "#c084fc",
    Z: "#fb7185",
  },
};

/** 画布配色从根节点 CSS 变量读取，深浅色各有一套。 */
function readPalette(): Palette {
  if (typeof window === "undefined") return FALLBACK_PALETTE;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  const pieces = {} as Record<TetrisPieceType, string>;
  for (const type of TETRIS_PIECES) {
    pieces[type] = read(
      `--tetris-piece-${type.toLowerCase()}`,
      FALLBACK_PALETTE.pieces[type],
    );
  }
  return {
    boardTop: read("--tetris-board-top", FALLBACK_PALETTE.boardTop),
    boardBottom: read("--tetris-board-bottom", FALLBACK_PALETTE.boardBottom),
    boardGlow: read("--tetris-board-glow", FALLBACK_PALETTE.boardGlow),
    grid: read("--tetris-grid", FALLBACK_PALETTE.grid),
    ghost: read("--tetris-ghost", FALLBACK_PALETTE.ghost),
    pieces,
  };
}

const PREVIEW_BOX = 4;

/** 每个方块在 4 × 4 预览里的位置，按外接框居中。 */
const PREVIEWS = Object.fromEntries(
  TETRIS_PIECES.map((type) => {
    const cells = tetrisPieceCells({ type, rotation: 0, x: 0, y: 0 });
    const minX = Math.min(...cells.map((cell) => cell.x));
    const maxX = Math.max(...cells.map((cell) => cell.x));
    const minY = Math.min(...cells.map((cell) => cell.y));
    const maxY = Math.max(...cells.map((cell) => cell.y));
    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    return [
      type,
      {
        cells,
        offsetX: (PREVIEW_BOX - width) / 2 - minX,
        offsetY: (PREVIEW_BOX - height) / 2 - minY,
      },
    ];
  }),
) as Record<
  TetrisPieceType,
  { cells: Array<{ x: number; y: number }>; offsetX: number; offsetY: number }
>;

function PiecePreview({
  type,
  size = "row",
}: {
  type: TetrisPieceType;
  size?: "row" | "hold";
}) {
  const preview = PREVIEWS[type];
  return (
    <svg
      className={`tetris-preview${size === "hold" ? " tetris-preview-hold" : ""}`}
      viewBox={`0 0 ${PREVIEW_BOX} ${PREVIEW_BOX}`}
      role="img"
      aria-label={`${type} 方块`}
    >
      {preview.cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x + preview.offsetX + 0.07}
          y={cell.y + preview.offsetY + 0.07}
          width={0.86}
          height={0.86}
          rx={0.18}
          fill={`var(--tetris-piece-${type.toLowerCase()})`}
        />
      ))}
    </svg>
  );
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

function paintBlock(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  cell: number,
  color: string,
) {
  const gap = Math.max(0.8, cell * 0.06);
  const x = px + gap;
  const y = py + gap;
  const size = cell - gap * 2;
  const radius = Math.max(1, cell * 0.16);

  roundedRectPath(ctx, x, y, size, size, radius);
  ctx.fillStyle = color;
  ctx.fill();

  // 顶部一道高光 + 底部一道暗边，让每个格子看起来有一点体积。
  ctx.save();
  ctx.globalAlpha = 0.27;
  ctx.fillStyle = "#ffffff";
  roundedRectPath(
    ctx,
    x + size * 0.16,
    y + size * 0.13,
    size * 0.68,
    Math.max(1, size * 0.16),
    radius * 0.55,
  );
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = Math.max(0.6, cell * 0.035);
  roundedRectPath(ctx, x, y, size, size, radius);
  ctx.stroke();
  ctx.restore();
}

function paintGhost(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  cell: number,
  color: string,
  fill: string,
) {
  const gap = Math.max(0.8, cell * 0.08);
  const x = px + gap;
  const y = py + gap;
  const size = cell - gap * 2;

  ctx.save();
  roundedRectPath(ctx, x, y, size, size, Math.max(1, cell * 0.14));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.globalAlpha = 0.6;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, cell * 0.055);
  ctx.stroke();
  ctx.restore();
}

export function TetrisGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant: Variant = variant === "fast" ? "fast" : "classic";

  const [state, setState] = useState<TetrisState>(() => createTetrisState());
  const [paused, setPaused] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [finalDurationMs, setFinalDurationMs] = useState(0);
  const [localBest, setLocalBest] = useState<Record<string, number>>({});

  const stateRef = useRef(state);
  const pausedRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const flashTimerRef = useRef<number | null>(null);
  const flashSeqRef = useRef(0);
  const touchRef = useRef<{
    id: number;
    startX: number;
    startY: number;
  } | null>(null);
  const padHoldRef = useRef<{
    timeout: number | null;
    interval: number | null;
  } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);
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

  const showClear = useCallback(
    (lines: number, combo: number, tetris: boolean) => {
      flashSeqRef.current += 1;
      setFlash({ id: flashSeqRef.current, lines, combo, tetris });
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        flashTimerRef.current = null;
        setFlash(null);
      }, 760);
    },
    [],
  );

  /** 所有玩法状态都从这里落地：同步 ref、刷新 UI、消行提示、结算上报。 */
  const commit = useCallback(
    (next: TetrisState) => {
      const before = stateRef.current;
      if (next === before) return;
      stateRef.current = next;
      setState(next);

      if (next.lines > before.lines) {
        showClear(next.lines - before.lines, next.combo, next.lastTetris);
      }

      if (next.status !== "over") return;
      const durationMs =
        startedAtRef.current === null
          ? 0
          : Math.max(0, Date.now() - startedAtRef.current);
      setFinalDurationMs(durationMs);
      setPaused(false);
      pausedRef.current = false;
      setLocalBest((previous) => {
        const key = propsRef.current.variant;
        return {
          ...previous,
          [key]: Math.max(previous[key] ?? 0, next.score),
        };
      });
      if (reportedRef.current) return;
      reportedRef.current = true;
      const current = propsRef.current;
      current.onResult({
        gameId: current.gameId,
        variant: current.variant,
        mode: "solo",
        result: "complete",
        score: next.score,
        durationMs,
        detail: `消除 ${next.lines} 行 · Lv.${next.level}`,
      });
      current.onNotice(
        `本局 ${next.score} 分 · 消除 ${next.lines} 行，已记入战绩`,
      );
    },
    [showClear],
  );

  const resetGame = useCallback(() => {
    const next = createTetrisState();
    stateRef.current = next;
    setState(next);
    pausedRef.current = false;
    setPaused(false);
    startedAtRef.current = null;
    reportedRef.current = false;
    setFinalDurationMs(0);
    setFlash(null);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
  }, []);

  const togglePause = useCallback(() => {
    if (stateRef.current.status !== "playing") return;
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
  }, []);

  const perform = useCallback(
    (action: Action) => {
      if (pausedRef.current) return;
      const current = stateRef.current;
      if (current.status !== "playing") return;

      // 第一下操作才开始计时；暂停的时长也会算在 durationMs 里。
      if (startedAtRef.current === null) startedAtRef.current = Date.now();

      let next = current;
      switch (action) {
        case "left":
          next = moveTetris(current, -1, 0);
          break;
        case "right":
          next = moveTetris(current, 1, 0);
          break;
        case "down":
          next = tickTetris(current, activeVariant);
          break;
        case "rotate":
          next = rotateTetris(current);
          break;
        case "hard":
          next = dropTetris(current, true, activeVariant);
          break;
        case "hold":
          next = holdTetris(current);
          break;
      }
      commit(next);
    },
    [activeVariant, commit],
  );

  // 键盘：← → ↓ 移动/下落，↑ 旋转，空格硬降，C / Shift 暂存，P 暂停。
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

      const key = event.key;
      const lower = key.toLowerCase();

      if (event.code === "Space" || key === " ") {
        event.preventDefault();
        if (!event.repeat) perform("hard");
        return;
      }
      if (key === "ArrowLeft") {
        event.preventDefault();
        perform("left");
        return;
      }
      if (key === "ArrowRight") {
        event.preventDefault();
        perform("right");
        return;
      }
      if (key === "ArrowDown") {
        event.preventDefault();
        perform("down");
        return;
      }
      if (key === "ArrowUp") {
        event.preventDefault();
        if (!event.repeat) perform("rotate");
        return;
      }
      if (key === "Shift" || lower === "c") {
        if (!event.repeat) perform("hold");
        return;
      }
      if (lower === "p") {
        if (event.repeat) return;
        event.preventDefault();
        togglePause();
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [perform, togglePause]);

  const stopPadHold = useCallback(() => {
    const hold = padHoldRef.current;
    if (!hold) return;
    if (hold.timeout !== null) window.clearTimeout(hold.timeout);
    if (hold.interval !== null) window.clearInterval(hold.interval);
    padHoldRef.current = null;
  }, []);

  /** 手机按钮：按下立刻执行，左右/下移支持按住连发。 */
  const startPadHold = useCallback(
    (action: Action, event: React.PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      stopPadHold();
      perform(action);
      if (action !== "left" && action !== "right" && action !== "down") return;
      const hold: { timeout: number | null; interval: number | null } = {
        timeout: null,
        interval: null,
      };
      hold.timeout = window.setTimeout(() => {
        hold.timeout = null;
        hold.interval = window.setInterval(() => perform(action), 95);
      }, 280);
      padHoldRef.current = hold;
    },
    [perform, stopPadHold],
  );

  useEffect(() => stopPadHold, [stopPadHold]);

  const onBoardPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") return;
    if (pausedRef.current || stateRef.current.status !== "playing") return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, textarea, select")) return;
    touchRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // WebView 不支持捕获时，抬起手指也会触发 pointerup。
    }
  };

  const onBoardPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const touch = touchRef.current;
    if (!touch || touch.id !== event.pointerId) return;
    touchRef.current = null;
    const dx = event.clientX - touch.startX;
    const dy = event.clientY - touch.startY;
    const horizontal = Math.abs(dx) > Math.abs(dy) * 1.25;
    if (Math.abs(dx) < 18 && Math.abs(dy) < 18) {
      perform("rotate");
    } else if (horizontal && Math.abs(dx) > 28) {
      perform(dx > 0 ? "right" : "left");
    } else if (dy > 38) {
      perform("hard");
    } else if (dy < -38) {
      perform("hold");
    }
  };

  const onBoardPointerCancel = () => {
    touchRef.current = null;
  };

  const drawScene = useCallback(() => {
    const ctx = ctxRef.current;
    const { width, height } = sizeRef.current;
    if (!ctx || width <= 2 || height <= 2) return;

    const palette = paletteRef.current;
    const cell = Math.min(width / TETRIS_COLS, height / TETRIS_ROWS);
    const boardWidth = cell * TETRIS_COLS;
    const boardHeight = cell * TETRIS_ROWS;
    const originX = (width - boardWidth) / 2;
    const originY = (height - boardHeight) / 2;

    ctx.clearRect(0, 0, width, height);

    const background = ctx.createLinearGradient(0, 0, 0, height);
    background.addColorStop(0, palette.boardTop);
    background.addColorStop(1, palette.boardBottom);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(
      width / 2,
      height * 0.14,
      0,
      width / 2,
      height * 0.14,
      height * 0.55,
    );
    glow.addColorStop(0, palette.boardGlow);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // 细网格：不抢方块本身的颜色。
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let col = 1; col < TETRIS_COLS; col += 1) {
      const x = originX + col * cell;
      ctx.moveTo(x, originY);
      ctx.lineTo(x, originY + boardHeight);
    }
    for (let row = 1; row < TETRIS_ROWS; row += 1) {
      const y = originY + row * cell;
      ctx.moveTo(originX, y);
      ctx.lineTo(originX + boardWidth, y);
    }
    ctx.stroke();

    const current = stateRef.current;
    current.board.forEach((row, y) => {
      row.forEach((value, x) => {
        if (value === 0) return;
        paintBlock(
          ctx,
          originX + x * cell,
          originY + y * cell,
          cell,
          palette.pieces[value],
        );
      });
    });

    const active = current.active;
    if (active && current.status === "playing") {
      const ghostY = tetrisGhostY(current);
      if (ghostY > active.y) {
        for (const ghostCell of tetrisPieceCells({ ...active, y: ghostY })) {
          if (ghostCell.y < 0 || ghostCell.y >= TETRIS_ROWS) continue;
          paintGhost(
            ctx,
            originX + ghostCell.x * cell,
            originY + ghostCell.y * cell,
            cell,
            palette.pieces[active.type],
            palette.ghost,
          );
        }
      }
      for (const activeCell of tetrisPieceCells(active)) {
        if (activeCell.y < 0 || activeCell.y >= TETRIS_ROWS) continue;
        paintBlock(
          ctx,
          originX + activeCell.x * cell,
          originY + activeCell.y * cell,
          cell,
          palette.pieces[active.type],
        );
      }
    }

    const vignette = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.2,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72,
    );
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(0, 0, 0, 0.26)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }, []);

  // 画布按 CSS 尺寸 × DPR 放大，Retina / 手机上都保持清晰。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;
      sizeRef.current = { width: rect.width, height: rect.height };
      drawScene();
    };
    resize();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [drawScene]);

  // 深浅色切换时重新取色重绘。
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
      attributeFilter: ["data-appearance", "data-skin"],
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

  useEffect(() => {
    drawScene();
  }, [drawScene, state]);

  // 重力循环：每帧只补一次下落，等级越高间隔越短。
  useEffect(() => {
    if (paused || state.status !== "playing") return;
    let frame = 0;
    let last = performance.now();
    let accumulated = 0;

    const loop = (now: number) => {
      if (pausedRef.current || stateRef.current.status !== "playing") return;
      let delta = now - last;
      last = now;
      // 切到后台再回来时不要一次补走很多格。
      if (delta > 250) delta = 0;
      accumulated += delta;
      const gravity = tetrisGravityMs(stateRef.current.level, activeVariant);
      if (accumulated >= gravity) {
        accumulated = Math.min(accumulated - gravity, gravity);
        if (startedAtRef.current === null) startedAtRef.current = Date.now();
        commit(tickTetris(stateRef.current, activeVariant));
      }
      if (!pausedRef.current && stateRef.current.status === "playing") {
        frame = requestAnimationFrame(loop);
      }
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [activeVariant, commit, paused, state.status]);

  // 切换难度：重开并重置计时、上报状态。
  const previousVariantRef = useRef(activeVariant);
  useEffect(() => {
    if (previousVariantRef.current === activeVariant) return;
    previousVariantRef.current = activeVariant;
    resetGame();
  }, [activeVariant, resetGame]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    };
  }, []);

  const statBest =
    stat?.variants.find((item) => item.variant === activeVariant)?.bestScore ??
    0;
  const best = Math.max(statBest, localBest[activeVariant] ?? 0, state.score);
  const nextQueue = state.queue.slice(0, 5);
  const canPause = state.status === "playing";
  const padDisabled = paused || state.status !== "playing";

  return (
    <div className="tetris-game" data-testid="tetris-game">
      <div className="mini-game-toolbar">
        <div
          className="segmented mini-segmented"
          role="tablist"
          aria-label="俄罗斯方块难度"
        >
          {game.variants.map((item) => (
            <button
              key={item.id}
              type="button"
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
        <div className="tetris-toolbar-actions">
          <button
            type="button"
            className="ghost-btn small tetris-action"
            onClick={togglePause}
            disabled={!canPause}
            aria-label={paused ? "继续游戏" : "暂停游戏"}
          >
            <Icon name={paused ? "play" : "pause"} size={14} />
            {paused ? "继续" : "暂停"}
          </button>
          <button
            type="button"
            className="ghost-btn small tetris-action"
            onClick={resetGame}
            aria-label="重新开始"
          >
            <Icon name="refresh" size={14} />
            重开
          </button>
        </div>
      </div>

      <div className="tetris-hud">
        <span className="tetris-hud-item score">
          <small>分数</small>
          <b>{state.score}</b>
        </span>
        <span className="tetris-hud-item lines">
          <small>消行</small>
          <b>{state.lines}</b>
        </span>
        <span className="tetris-hud-item level">
          <small>等级</small>
          <b>Lv.{state.level}</b>
        </span>
      </div>

      <div className="tetris-stage">
        <div className="tetris-board-wrap">
          <div
            className="tetris-board"
            data-testid="tetris-board"
            role="application"
            aria-label="俄罗斯方块棋盘，方向键移动旋转，空格硬降；手机可点按旋转、左右滑动移动、下滑硬降、上滑暂存"
            onPointerDown={onBoardPointerDown}
            onPointerUp={onBoardPointerUp}
            onPointerCancel={onBoardPointerCancel}
            onLostPointerCapture={onBoardPointerCancel}
          >
            <canvas
              ref={canvasRef}
              className="tetris-canvas"
              data-testid="tetris-canvas"
              aria-hidden="true"
            />

            {flash ? (
              <div
                key={flash.id}
                className={`tetris-flash${flash.tetris ? " tetris" : ""}`}
                aria-hidden="true"
              >
                <span className="tetris-flash-text">
                  {flash.tetris
                    ? "TETRIS · 四行消除"
                    : `消除 ${flash.lines} 行`}
                  {flash.combo > 1 ? ` · ${flash.combo} 连击` : ""}
                </span>
              </div>
            ) : null}

            {paused && state.status === "playing" ? (
              <div className="tetris-overlay paused" role="status">
                <span className="tetris-overlay-icon" aria-hidden="true">
                  ⏸
                </span>
                <b>暂停一下</b>
                <small>按 P 或点「继续」回到游戏</small>
                <div className="tetris-overlay-actions">
                  <button
                    type="button"
                    className="tetris-primary"
                    onClick={togglePause}
                  >
                    继续
                  </button>
                </div>
              </div>
            ) : null}

            {state.status === "over" ? (
              <div className="tetris-overlay over" role="status">
                <span className="tetris-overlay-icon" aria-hidden="true">
                  🧱
                </span>
                <b>游戏结束</b>
                <small>
                  得分 {state.score} · 消除 {state.lines} 行 · Lv.{state.level}
                </small>
                <small className="tetris-overlay-time">
                  用时 {formatClock(finalDurationMs)}
                </small>
                <div className="tetris-overlay-actions">
                  <button
                    type="button"
                    className="tetris-primary"
                    onClick={resetGame}
                  >
                    再来一局
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <aside className="tetris-side" aria-label="下一个方块、暂存和操作提示">
          <section className="tetris-panel">
            <header>
              <span>NEXT</span>
              <small>接下来</small>
            </header>
            <div className="tetris-next">
              {nextQueue.map((type, index) => (
                <div className="tetris-next-row" key={`${index}-${type}`}>
                  <PiecePreview type={type} />
                </div>
              ))}
            </div>
          </section>

          <section className="tetris-panel">
            <header>
              <span>HOLD</span>
              <small>暂存</small>
            </header>
            <div
              className={`tetris-hold${state.canHold ? "" : " used"}${state.hold ? "" : " empty"}`}
            >
              {state.hold ? (
                <PiecePreview type={state.hold} size="hold" />
              ) : (
                <span className="tetris-empty">空</span>
              )}
            </div>
          </section>

          <section className="tetris-panel tetris-keys">
            <header>
              <span>KEYS</span>
              <small>操作</small>
            </header>
            <ul className="tetris-key-list">
              <li>
                <span className="tetris-key-keys">
                  <kbd>←</kbd>
                  <kbd>→</kbd>
                </span>
                <span className="tetris-key-label">移动</span>
              </li>
              <li>
                <span className="tetris-key-keys">
                  <kbd>↑</kbd>
                </span>
                <span className="tetris-key-label">旋转</span>
              </li>
              <li>
                <span className="tetris-key-keys">
                  <kbd>↓</kbd>
                </span>
                <span className="tetris-key-label">软降</span>
              </li>
              <li>
                <span className="tetris-key-keys">
                  <kbd>空格</kbd>
                </span>
                <span className="tetris-key-label">硬降</span>
              </li>
              <li>
                <span className="tetris-key-keys">
                  <kbd>C</kbd>
                  <kbd>⇧</kbd>
                </span>
                <span className="tetris-key-label">暂存</span>
              </li>
              <li>
                <span className="tetris-key-keys">
                  <kbd>P</kbd>
                </span>
                <span className="tetris-key-label">暂停</span>
              </li>
            </ul>
          </section>
        </aside>
      </div>

      <div
        className="tetris-pad"
        aria-label="触屏操作"
        data-testid="tetris-touch-pad"
      >
        <button
          type="button"
          className="tetris-pad-btn"
          onPointerDown={(event) => startPadHold("left", event)}
          onPointerUp={stopPadHold}
          onPointerLeave={stopPadHold}
          onPointerCancel={stopPadHold}
          onClick={(event) => {
            if (event.detail === 0) perform("left");
          }}
          disabled={padDisabled}
          aria-label="向左移动"
        >
          <b>←</b>
          <small>左移</small>
        </button>
        <button
          type="button"
          className="tetris-pad-btn"
          onPointerDown={(event) => startPadHold("down", event)}
          onPointerUp={stopPadHold}
          onPointerLeave={stopPadHold}
          onPointerCancel={stopPadHold}
          onClick={(event) => {
            if (event.detail === 0) perform("down");
          }}
          disabled={padDisabled}
          aria-label="向下移动"
        >
          <b>↓</b>
          <small>下移</small>
        </button>
        <button
          type="button"
          className="tetris-pad-btn"
          onPointerDown={(event) => startPadHold("right", event)}
          onPointerUp={stopPadHold}
          onPointerLeave={stopPadHold}
          onPointerCancel={stopPadHold}
          onClick={(event) => {
            if (event.detail === 0) perform("right");
          }}
          disabled={padDisabled}
          aria-label="向右移动"
        >
          <b>→</b>
          <small>右移</small>
        </button>
        <button
          type="button"
          className="tetris-pad-btn"
          onPointerDown={(event) => startPadHold("rotate", event)}
          onPointerUp={stopPadHold}
          onPointerLeave={stopPadHold}
          onPointerCancel={stopPadHold}
          onClick={(event) => {
            if (event.detail === 0) perform("rotate");
          }}
          disabled={padDisabled}
          aria-label="旋转方块"
        >
          <b>↻</b>
          <small>旋转</small>
        </button>
        <button
          type="button"
          className="tetris-pad-btn"
          onPointerDown={(event) => startPadHold("hard", event)}
          onPointerUp={stopPadHold}
          onPointerLeave={stopPadHold}
          onPointerCancel={stopPadHold}
          onClick={(event) => {
            if (event.detail === 0) perform("hard");
          }}
          disabled={padDisabled}
          aria-label="硬降"
          title="直接落到底部"
        >
          <b>⇣</b>
          <small>硬降</small>
        </button>
        <button
          type="button"
          className="tetris-pad-btn"
          onPointerDown={(event) => startPadHold("hold", event)}
          onPointerUp={stopPadHold}
          onPointerLeave={stopPadHold}
          onPointerCancel={stopPadHold}
          onClick={(event) => {
            if (event.detail === 0) perform("hold");
          }}
          disabled={padDisabled || !state.canHold}
          aria-label="暂存方块"
        >
          <b>H</b>
          <small>暂存</small>
        </button>
      </div>

      <p className="tetris-touch-hint">
        触屏：点按棋盘旋转 · 左右滑移动 · 下滑硬降 · 上滑暂存
      </p>

      <p className="tetris-foot">
        <Icon name="help" size={13} />
        <span className="tetris-tip">
          方向键移动 / 旋转，空格硬降，C / Shift 暂存，P 暂停；手机用下方按键。
        </span>
        <span className="tetris-best">
          最高 <b>{best}</b>
        </span>
      </p>
    </div>
  );
}
