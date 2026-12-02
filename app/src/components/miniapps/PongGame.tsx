import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  formatClock,
  miniGameRoomReasonText,
} from "../../../../shared/miniapps.ts";
import {
  PONG_BALL_RADIUS,
  PONG_HEIGHT,
  PONG_PADDLE_HEIGHT,
  PONG_PADDLE_SPEED,
  PONG_PADDLE_WIDTH,
  PONG_TICK_MS,
  PONG_WIDTH,
  PONG_WIN_SCORE,
  createPingPongState,
  pongAiTarget,
  servePingPong,
  setPongTarget,
  stepPingPong,
  type PingPongState,
  type PongSide,
} from "../../../../shared/pingpong.ts";
import type {
  MiniGameRoomStatus,
  MiniGameRoomView,
  MiniGameSide,
} from "../../types.ts";
import type { MiniGameProps } from "./types.ts";
import { useOnlineGame } from "./useOnlineGame.ts";
import { OnlineLobby, OnlineRoomBar } from "./OnlineLobby.tsx";
import { Icon } from "../Icon.tsx";
import "./pong.css";

type Mode = "ai" | "local" | "online";
type AiLevel = "easy" | "normal" | "hard";

type LocalUi = {
  score: { black: number; white: number };
  status: "playing" | "finished";
  winner: PongSide | null;
  durationMs: number;
};

type Palette = {
  boardTop: string;
  boardBottom: string;
  court: string;
  courtSoft: string;
  score: string;
  paddleBlack: string;
  paddleBlackEdge: string;
  paddleWhite: string;
  paddleWhiteEdge: string;
  ball: string;
  ballGlow: string;
  accent: string;
  centerGlow: string;
  flash: string;
};

const MODES: Array<{ id: Mode; label: string }> = [
  { id: "ai", label: "人机" },
  { id: "local", label: "双人" },
  { id: "online", label: "联机" },
];

const AI_LEVELS: Array<{ id: AiLevel; label: string; note: string }> = [
  { id: "easy", label: "轻松", note: "电脑预判误差大，适合热身" },
  { id: "normal", label: "进阶", note: "电脑会追球的落点" },
  { id: "hard", label: "高手", note: "电脑几乎不失误" },
];

const AI_LABEL: Record<AiLevel, string> = {
  easy: "轻松",
  normal: "进阶",
  hard: "高手",
};

const MOVE_KEYS = new Set(["a", "d", "arrowleft", "arrowright"]);
const LEFT_KEYS = new Set(["a", "arrowleft"]);
const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif';
/** 联机上报节流：约 25 次/秒，足够跟手又不会把房间刷爆。 */
const ONLINE_SEND_MS = 40;

const FALLBACK_PALETTE: Palette = {
  boardTop: "#263046",
  boardBottom: "#0c1120",
  court: "rgba(255, 255, 255, 0.2)",
  courtSoft: "rgba(255, 255, 255, 0.09)",
  score: "rgba(255, 255, 255, 0.13)",
  paddleBlack: "#080b12",
  paddleBlackEdge: "rgba(255, 255, 255, 0.72)",
  paddleWhite: "#f7f8fb",
  paddleWhiteEdge: "rgba(255, 255, 255, 0.95)",
  ball: "#fff5f8",
  ballGlow: "rgba(255, 55, 95, 0.55)",
  accent: "#ff375f",
  centerGlow: "rgba(255, 55, 95, 0.09)",
  flash: "rgba(255, 55, 95, 0.2)",
};

/** 画布配色统一从根节点读取，深色 / 浅色各有一套。 */
function readPalette(): Palette {
  if (typeof window === "undefined") return FALLBACK_PALETTE;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    boardTop: read("--pong-board-top", FALLBACK_PALETTE.boardTop),
    boardBottom: read("--pong-board-bottom", FALLBACK_PALETTE.boardBottom),
    court: read("--pong-court", FALLBACK_PALETTE.court),
    courtSoft: read("--pong-court-soft", FALLBACK_PALETTE.courtSoft),
    score: read("--pong-score", FALLBACK_PALETTE.score),
    paddleBlack: read("--pong-paddle-black", FALLBACK_PALETTE.paddleBlack),
    paddleBlackEdge: read(
      "--pong-paddle-black-edge",
      FALLBACK_PALETTE.paddleBlackEdge,
    ),
    paddleWhite: read("--pong-paddle-white", FALLBACK_PALETTE.paddleWhite),
    paddleWhiteEdge: read(
      "--pong-paddle-white-edge",
      FALLBACK_PALETTE.paddleWhiteEdge,
    ),
    ball: read("--pong-ball", FALLBACK_PALETTE.ball),
    ballGlow: read("--pong-ball-glow", FALLBACK_PALETTE.ballGlow),
    accent: read("--pong-accent", FALLBACK_PALETTE.accent),
    centerGlow: read("--pong-center-glow", FALLBACK_PALETTE.centerGlow),
    flash: read("--pong-flash", FALLBACK_PALETTE.flash),
  };
}

function clampPaddleX(x: number): number {
  return Math.min(
    PONG_WIDTH - PONG_PADDLE_WIDTH / 2,
    Math.max(PONG_PADDLE_WIDTH / 2, x),
  );
}

function stateFromRoom(room: MiniGameRoomView | null): PingPongState | null {
  if (!room || room.gameId !== "pong") return null;
  return room.state as PingPongState;
}

function winnerOfState(state: PingPongState): PongSide | null {
  if (state.winner === 1) return "black";
  if (state.winner === 2) return "white";
  return null;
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

export function PongGame({
  me,
  game,
  variant,
  social,
  onResult,
  onNotice,
  onOnlineFinished,
  sendEvent,
  registerLeaveGuard,
  autoJoinCode,
  onAutoJoinConsumed,
  autoInviteUserId,
  onAutoInviteConsumed,
}: MiniGameProps) {
  const [mode, setMode] = useState<Mode>(
    autoJoinCode || autoInviteUserId ? "online" : "ai",
  );
  const [aiLevel, setAiLevel] = useState<AiLevel>("normal");
  const activeVariant = game.variants.some((item) => item.id === variant)
    ? variant
    : game.defaultVariant;

  const [initialLocal] = useState(() =>
    servePingPong(createPingPongState()),
  );
  const localStateRef = useRef<PingPongState>(initialLocal);
  const [localUi, setLocalUi] = useState<LocalUi>({
    score: { black: 0, white: 0 },
    status: "playing",
    winner: null,
    durationMs: 0,
  });

  const modeRef = useRef<Mode>(mode);
  const aiLevelRef = useRef<AiLevel>(aiLevel);
  const onlineStateRef = useRef<PingPongState | null>(null);
  const onlineSideRef = useRef<MiniGameSide | null>(null);
  const onlineStatusRef = useRef<MiniGameRoomStatus | null>(null);
  const onlineDesiredRef = useRef(PONG_WIDTH / 2);
  const onlinePendingRef = useRef<number | null>(null);
  const onlineLastSentRef = useRef(0);
  const keysRef = useRef<Set<string>>(new Set());
  const pointersRef = useRef<Map<number, PongSide>>(new Map());
  const touchPadRef = useRef<
    Map<number, { timeout: number | null; interval: number | null }>
  >(new Map());
  const startedAtRef = useRef<number>(Date.now());
  const reportedRef = useRef(false);
  const aiTickRef = useRef(0);
  const lastScoreAtRef = useRef(Number.NEGATIVE_INFINITY);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const paletteRef = useRef<Palette>(FALLBACK_PALETTE);

  const online = useOnlineGame({
    gameId: "pong",
    enabled: mode === "online",
    sendEvent,
    onNotice,
    onFinished: onOnlineFinished,
    autoJoinCode,
    onAutoJoinConsumed,
    autoInviteUserId,
    onAutoInviteConsumed,
  });
  const room = online.room;
  const roomPong = stateFromRoom(room);
  const myOnlineSide: MiniGameSide | null = room?.mySide ?? null;
  /**
   * 联机大厅 / 等待房间时画布是卸载的。resize 效果必须跟着画布挂载状态重跑，
   * 否则从大厅匹配成功后回来的新 canvas 拿不到 2D context。
   */
  const canvasVisible = !(
    mode === "online" &&
    (!room || room.status === "waiting")
  );

  const onlineRef = useRef(online);
  onlineRef.current = online;
  modeRef.current = mode;
  aiLevelRef.current = aiLevel;
  onlineStateRef.current = roomPong;
  onlineSideRef.current = myOnlineSide;
  onlineStatusRef.current = room?.status ?? null;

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

  const drawScene = useCallback((now = performance.now()) => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const state =
      modeRef.current === "online"
        ? onlineStateRef.current
        : localStateRef.current;
    if (!state) return;

    const palette = paletteRef.current;
    const width = PONG_WIDTH;
    const height = PONG_HEIGHT;

    ctx.clearRect(0, 0, width, height);

    // ---------- 球场底色 ----------
    const background = ctx.createLinearGradient(0, 0, width * 0.4, height);
    background.addColorStop(0, palette.boardTop);
    background.addColorStop(1, palette.boardBottom);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    const spotlight = ctx.createRadialGradient(
      width / 2,
      height / 2,
      1,
      width / 2,
      height / 2,
      height * 0.76,
    );
    spotlight.addColorStop(0, palette.centerGlow);
    spotlight.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = spotlight;
    ctx.fillRect(0, 0, width, height);

    // 得分的一方在失分半场闪一下，反馈更明显。
    const sinceScore = now - lastScoreAtRef.current;
    if (sinceScore >= 0 && sinceScore < 700) {
      const remaining = 1 - sinceScore / 700;
      const concededTop = state.lastScorer === 1;
      const flashCenterY = concededTop ? 7 : height - 7;
      const flash = ctx.createRadialGradient(
        width / 2,
        flashCenterY,
        1,
        width / 2,
        flashCenterY,
        height * 0.58,
      );
      flash.addColorStop(0, palette.flash);
      flash.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.save();
      ctx.globalAlpha = remaining;
      ctx.fillStyle = flash;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // ---------- 球场边框 ----------
    ctx.save();
    roundedRectPath(ctx, 1.4, 1.4, width - 2.8, height - 2.8, 4);
    ctx.strokeStyle = palette.court;
    ctx.lineWidth = 0.28;
    ctx.stroke();
    ctx.restore();

    // ---------- 比分水印 ----------
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 17px ${FONT_STACK}`;
    ctx.fillStyle = palette.score;
    ctx.fillText(String(state.score.white), width / 2, height * 0.31);
    ctx.fillText(String(state.score.black), width / 2, height * 0.69);
    ctx.restore();

    // ---------- 虚线中圈 + 中线 ----------
    ctx.save();
    ctx.strokeStyle = palette.court;
    ctx.lineWidth = 0.32;
    ctx.setLineDash([1.5, 1.7]);
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, 10.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = palette.courtSoft;
    ctx.lineWidth = 0.24;
    ctx.setLineDash([1.1, 2.2]);
    ctx.beginPath();
    ctx.moveTo(width / 2, 4.6);
    ctx.lineTo(width / 2, height / 2 - 10.4);
    ctx.moveTo(width / 2, height / 2 + 10.4);
    ctx.lineTo(width / 2, height - 4.6);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = palette.courtSoft;
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, 0.55, 0, Math.PI * 2);
    ctx.fill();

    // ---------- 球拍 ----------
    const paddleTopY = 1.1;
    const paddleBottomY = height - 1.1 - PONG_PADDLE_HEIGHT;
    const drawPaddle = (side: PongSide) => {
      const x = state.paddles[side];
      const y = side === "white" ? paddleTopY : paddleBottomY;
      const left = x - PONG_PADDLE_WIDTH / 2;

      ctx.save();
      ctx.shadowColor =
        side === "white" ? "rgba(255,255,255,0.34)" : palette.accent;
      ctx.shadowBlur = side === "white" ? 4 : 3;
      roundedRectPath(
        ctx,
        left,
        y,
        PONG_PADDLE_WIDTH,
        PONG_PADDLE_HEIGHT,
        PONG_PADDLE_HEIGHT / 2,
      );
      const fill = ctx.createLinearGradient(0, y, 0, y + PONG_PADDLE_HEIGHT);
      if (side === "white") {
        fill.addColorStop(0, "#ffffff");
        fill.addColorStop(1, palette.paddleWhite);
      } else {
        fill.addColorStop(0, "#1c2230");
        fill.addColorStop(1, palette.paddleBlack);
      }
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 0.24;
      ctx.strokeStyle =
        side === "white" ? palette.paddleWhiteEdge : palette.paddleBlackEdge;
      ctx.stroke();
      ctx.restore();

      // 一条细高光，让球拍看起来像有厚度的实体。
      ctx.save();
      ctx.globalAlpha = side === "white" ? 0.72 : 0.42;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 0.12;
      ctx.beginPath();
      ctx.moveTo(left + PONG_PADDLE_HEIGHT * 0.72, y + PONG_PADDLE_HEIGHT * 0.42);
      ctx.lineTo(
        left + PONG_PADDLE_WIDTH - PONG_PADDLE_HEIGHT * 0.72,
        y + PONG_PADDLE_HEIGHT * 0.42,
      );
      ctx.stroke();
      ctx.restore();
    };
    drawPaddle("white");
    drawPaddle("black");

    // ---------- 球 ----------
    const { x: ballX, y: ballY, vx, vy } = state.ball;
    const speed = Math.hypot(vx, vy);
    if (speed > 4) {
      const nx = vx / speed;
      const ny = vy / speed;
      ctx.save();
      for (let index = 4; index >= 1; index -= 1) {
        const distance = index * 0.9;
        ctx.globalAlpha = 0.05 * (5 - index);
        ctx.fillStyle = palette.ball;
        ctx.beginPath();
        ctx.arc(
          ballX - nx * distance,
          ballY - ny * distance,
          PONG_BALL_RADIUS * (1 - index * 0.1),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.shadowColor = palette.ballGlow;
    ctx.shadowBlur = 5.5;
    const ballFill = ctx.createRadialGradient(
      ballX - PONG_BALL_RADIUS * 0.36,
      ballY - PONG_BALL_RADIUS * 0.4,
      PONG_BALL_RADIUS * 0.1,
      ballX,
      ballY,
      PONG_BALL_RADIUS,
    );
    ballFill.addColorStop(0, "#ffffff");
    ballFill.addColorStop(0.55, palette.ball);
    ballFill.addColorStop(1, "#ffd7e0");
    ctx.fillStyle = ballFill;
    ctx.beginPath();
    ctx.arc(ballX, ballY, PONG_BALL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 发球后的很短时间内给球一圈虚线，提示接下来往哪边飞。
    if (state.status === "playing" && state.tick < 5) {
      const progress = Math.max(0, 1 - state.tick / 5);
      ctx.save();
      ctx.globalAlpha = progress * 0.34;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 0.22;
      ctx.setLineDash([0.55, 0.6]);
      ctx.beginPath();
      ctx.arc(ballX, ballY, PONG_BALL_RADIUS + 1.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, []);

  const queueOnlineMove = useCallback((x: number) => {
    if (modeRef.current !== "online") return;
    if (onlineStatusRef.current !== "playing") return;
    const clamped = clampPaddleX(x);
    onlineDesiredRef.current = clamped;
    onlinePendingRef.current = clamped;
  }, []);

  const flushOnlineMove = useCallback((force = false) => {
    if (modeRef.current !== "online") return;
    if (onlineStatusRef.current !== "playing") return;
    const pending = onlinePendingRef.current;
    if (pending === null) return;
    const now = performance.now();
    if (!force && now - onlineLastSentRef.current < ONLINE_SEND_MS) return;
    onlinePendingRef.current = null;
    onlineLastSentRef.current = now;
    onlineRef.current.move({ x: Math.round(pending * 10) / 10 });
  }, []);

  const applyOnlineKeyboard = useCallback((dt: number) => {
    if (modeRef.current !== "online") return;
    if (onlineStatusRef.current !== "playing") return;
    const keys = keysRef.current;
    const left = keys.has("a") || keys.has("arrowleft");
    const right = keys.has("d") || keys.has("arrowright");
    const direction = (right ? 1 : 0) - (left ? 1 : 0);
    if (direction === 0) return;
    const next = clampPaddleX(
      onlineDesiredRef.current + direction * PONG_PADDLE_SPEED * dt,
    );
    if (next === onlineDesiredRef.current) return;
    onlineDesiredRef.current = next;
    onlinePendingRef.current = next;
  }, []);

  const nudgePaddle = useCallback(
    (side: PongSide, direction: -1 | 1) => {
      if (modeRef.current === "online") {
        if (onlineStatusRef.current !== "playing") return;
        onlineDesiredRef.current = clampPaddleX(
          onlineDesiredRef.current + direction * 7,
        );
        onlinePendingRef.current = onlineDesiredRef.current;
        flushOnlineMove(true);
        return;
      }
      const state = localStateRef.current;
      if (state.status !== "playing") return;
      localStateRef.current = setPongTarget(
        state,
        side,
        state.targets[side] + direction * 7,
      );
    },
    [flushOnlineMove],
  );

  const stopTouchPad = useCallback((pointerId: number) => {
    const hold = touchPadRef.current.get(pointerId);
    if (!hold) return;
    if (hold.timeout !== null) window.clearTimeout(hold.timeout);
    if (hold.interval !== null) window.clearInterval(hold.interval);
    touchPadRef.current.delete(pointerId);
  }, []);

  const startTouchPad = useCallback(
    (
      side: PongSide,
      direction: -1 | 1,
      event: React.PointerEvent<HTMLButtonElement>,
    ) => {
      event.preventDefault();
      stopTouchPad(event.pointerId);
      nudgePaddle(side, direction);
      const hold: { timeout: number | null; interval: number | null } = {
        timeout: null,
        interval: null,
      };
      hold.timeout = window.setTimeout(() => {
        hold.timeout = null;
        hold.interval = window.setInterval(
          () => nudgePaddle(side, direction),
          80,
        );
      }, 220);
      touchPadRef.current.set(event.pointerId, hold);
    },
    [nudgePaddle, stopTouchPad],
  );

  useEffect(() => {
    const holds = touchPadRef.current;
    return () => {
      for (const id of [...holds.keys()]) stopTouchPad(id);
    };
  }, [stopTouchPad]);

  const finishLocalGame = useCallback((state: PingPongState) => {
    const modeNow = modeRef.current;
    if (modeNow === "online") return;
    const winner = winnerOfState(state);
    const durationMs = Math.max(0, Date.now() - startedAtRef.current);
    setLocalUi({
      score: { ...state.score },
      status: "finished",
      winner,
      durationMs,
    });
    if (reportedRef.current) return;
    reportedRef.current = true;

    const current = propsRef.current;
    const { black, white } = state.score;
    const detail = `黑 ${black} : ${white} 白`;
    if (modeNow === "local") {
      // 同屏没有「自己」，记双方总得分；胜负留给战绩的 wins 结算。
      current.onResult({
        gameId: current.gameId,
        variant: current.variant,
        mode: "local",
        result: "complete",
        score: black + white,
        durationMs,
        detail,
      });
      current.onNotice(
        winner
          ? `${winner === "black" ? "黑方（下方）" : "白方（上方）"}以 ${black} : ${white} 获胜，已记入战绩`
          : `双方战至 ${black} : ${white}，已记入战绩`,
      );
      return;
    }

    // 人机只记玩家（下方黑拍）的得分。
    const result = black === white ? "draw" : black > white ? "win" : "loss";
    current.onResult({
      gameId: current.gameId,
      variant: current.variant,
      mode: "ai",
      result,
      score: black,
      durationMs,
      detail: `${AI_LABEL[aiLevelRef.current]} · ${detail}`,
    });
    current.onNotice(
      result === "win"
        ? `先到 ${PONG_WIN_SCORE} 分，你以 ${black} : ${white} 赢下电脑`
        : result === "loss"
          ? `电脑以 ${white} : ${black} 拿下这一局，再来一把？`
          : `和电脑打到 ${black} : ${white}`,
    );
  }, []);

  const resetLocalGame = useCallback(() => {
    const fresh = servePingPong(createPingPongState());
    localStateRef.current = fresh;
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    aiTickRef.current = 0;
    lastScoreAtRef.current = Number.NEGATIVE_INFINITY;
    keysRef.current.clear();
    pointersRef.current.clear();
    setLocalUi({
      score: { ...fresh.score },
      status: "playing",
      winner: null,
      durationMs: 0,
    });
    drawScene();
  }, [drawScene]);

  const stepLocalGame = useCallback(() => {
    if (modeRef.current === "online") return;
    const state = localStateRef.current;
    if (state.status !== "playing") return;

    const dt = PONG_TICK_MS / 1000;
    const step = PONG_PADDLE_SPEED * dt;
    const keys = keysRef.current;
    const isLocal = modeRef.current === "local";
    let next = state;

    if (isLocal) {
      // 下方黑拍 A / D，上方白拍 ← / →。
      if (keys.has("a")) {
        next = setPongTarget(next, "black", next.targets.black - step);
      }
      if (keys.has("d")) {
        next = setPongTarget(next, "black", next.targets.black + step);
      }
      if (keys.has("arrowleft")) {
        next = setPongTarget(next, "white", next.targets.white - step);
      }
      if (keys.has("arrowright")) {
        next = setPongTarget(next, "white", next.targets.white + step);
      }
    } else {
      const left = keys.has("a") || keys.has("arrowleft");
      const right = keys.has("d") || keys.has("arrowright");
      if (left && !right) {
        next = setPongTarget(next, "black", next.targets.black - step);
      } else if (right && !left) {
        next = setPongTarget(next, "black", next.targets.black + step);
      }
      // AI 不需要每个 30Hz 都重新算落点，几帧一次更自然。
      aiTickRef.current += 1;
      if (aiTickRef.current % 3 === 0) {
        next = setPongTarget(
          next,
          "white",
          pongAiTarget(next, "white", aiLevelRef.current),
        );
      }
    }

    const result = stepPingPong(next, dt);
    // 发球会重置球的运动状态；这里把「这一拍谁得分 / 是否结束」补回 state，
    // 让 canvas、比分和结束判定都只依赖同一个状态对象。
    let settled = result.state;
    if (result.scored) {
      settled = { ...settled, lastScorer: result.scored };
    }
    if (result.finished) {
      settled = {
        ...settled,
        status: "finished",
        winner: result.scored ?? settled.winner,
      };
    }
    localStateRef.current = settled;
    if (result.scored) lastScoreAtRef.current = performance.now();
    if (result.finished) {
      finishLocalGame(settled);
      return;
    }
    if (result.scored) {
      // 比分只在得分时同步给 React，30Hz 的物理和绘制都留在 ref / canvas。
      setLocalUi((previous) => ({
        ...previous,
        score: { ...settled.score },
      }));
    }
  }, [finishLocalGame]);

  // 从邀请 / 房间码进来时直接切到联机。
  useEffect(() => {
    if (autoJoinCode || autoInviteUserId) setMode("online");
  }, [autoJoinCode, autoInviteUserId]);

  const leaveGuarded =
    mode === "online" && Boolean(room && room.status !== "finished");

  useEffect(() => {
    registerLeaveGuard(() => leaveGuarded);
    return () => registerLeaveGuard(null);
  }, [leaveGuarded, registerLeaveGuard]);

  // 换模式就换一局，避免把上一局比分带进新对局。
  useEffect(() => {
    resetLocalGame();
  }, [mode, resetLocalGame]);

  const onlineSessionKey = room
    ? `${room.id}:${room.startedAt ?? 0}`
    : "";
  const onlineScoreKey = roomPong
    ? `${roomPong.score.black}:${roomPong.score.white}`
    : "";

  // 进入房间、重赛或得分后，把「我想让球拍去哪」对齐服务端目标。
  // 联机不做本地权威模拟，球拍位置始终以服务端状态为准。
  useEffect(() => {
    if (!roomPong) return;
    const side = onlineSideRef.current ?? "black";
    onlineDesiredRef.current = clampPaddleX(roomPong.targets[side]);
    onlinePendingRef.current = null;
    onlineLastSentRef.current = 0;
  }, [onlineSessionKey, onlineScoreKey]);

  useEffect(() => {
    if (mode !== "online" || !roomPong) return;
    if (roomPong.score.black + roomPong.score.white <= 0) return;
    lastScoreAtRef.current = performance.now();
  }, [mode, onlineScoreKey]);

  // 画布随容器等比缩放，并按 DPR 放大，手机上不发虚。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(
        canvas.width / PONG_WIDTH,
        0,
        0,
        canvas.height / PONG_HEIGHT,
        0,
        0,
      );
      ctxRef.current = context;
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
      ctxRef.current = null;
    };
  }, [canvasVisible, drawScene]);

  // 深浅色切换时重新读 CSS 变量并重绘。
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

  // 键盘：人机 / 联机时 A / D 与 ← / → 都控制自己，同屏时分开。
  useEffect(() => {
    const typing = (target: EventTarget | null) => {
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
      const key = event.key.toLowerCase();
      if (!MOVE_KEYS.has(key)) return;
      if (typing(event.target)) return;

      const modeNow = modeRef.current;
      if (modeNow === "online") {
        // 大厅 / 等待房间 / 终局时把方向键还给页面滚动。
        if (onlineStatusRef.current !== "playing") return;
      } else if (localStateRef.current.status !== "playing") {
        return;
      }

      event.preventDefault();
      keysRef.current.add(key);
      if (event.repeat) return;

      const direction = LEFT_KEYS.has(key) ? -1 : 1;
      if (modeNow === "online") {
        onlineDesiredRef.current = clampPaddleX(
          onlineDesiredRef.current + direction * 3.2,
        );
        onlinePendingRef.current = onlineDesiredRef.current;
        flushOnlineMove(true);
        return;
      }

      const state = localStateRef.current;
      const side: PongSide =
        modeNow === "local" ? (key === "a" || key === "d" ? "black" : "white") : "black";
      // 轻点也有反馈；长按则交给 30Hz 循环持续移动。
      localStateRef.current = setPongTarget(
        state,
        side,
        state.targets[side] + direction * 4,
      );
    };

    const onKeyUp = (event: KeyboardEvent) => {
      keysRef.current.delete(event.key.toLowerCase());
    };
    const clearKeys = () => keysRef.current.clear();

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clearKeys);
    document.addEventListener("visibilitychange", clearKeys);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearKeys);
      document.removeEventListener("visibilitychange", clearKeys);
    };
  }, [flushOnlineMove]);

  // 一个 rAF 循环同时负责 30Hz 固定步长和绘制；React 不参与逐帧更新。
  useEffect(() => {
    let frame = 0;
    let last = 0;
    let accumulator = 0;

    const loop = (now: number) => {
      if (last === 0) last = now;
      let delta = now - last;
      last = now;
      if (delta > 240) delta = 0;

      if (modeRef.current !== "online") {
        if (localStateRef.current.status !== "playing") {
          accumulator = 0;
        } else {
          accumulator += delta;
          let steps = 0;
          while (accumulator >= PONG_TICK_MS && steps < 3) {
            accumulator -= PONG_TICK_MS;
            steps += 1;
            stepLocalGame();
            if (localStateRef.current.status !== "playing") {
              accumulator = 0;
              break;
            }
          }
        }
      } else {
        accumulator = 0;
        applyOnlineKeyboard(delta / 1000);
        flushOnlineMove();
      }

      drawScene(now);
      frame = requestAnimationFrame(loop);
    };

    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [applyOnlineKeyboard, drawScene, flushOnlineMove, stepLocalGame]);

  const pointerX = (event: ReactPointerEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return PONG_WIDTH / 2;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return PONG_WIDTH / 2;
    const ratio = Math.min(
      1,
      Math.max(0, (event.clientX - rect.left) / rect.width),
    );
    return ratio * PONG_WIDTH;
  };

  const pointerSide = (event: ReactPointerEvent<HTMLDivElement>): PongSide => {
    const modeNow = modeRef.current;
    if (modeNow === "online") return onlineSideRef.current ?? "black";
    if (modeNow === "ai") return "black";
    const canvas = canvasRef.current;
    if (!canvas) return "black";
    const rect = canvas.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "white" : "black";
  };

  const applyPointer = (
    event: ReactPointerEvent<HTMLDivElement>,
    side: PongSide,
  ) => {
    const x = pointerX(event);
    if (modeRef.current === "online") {
      queueOnlineMove(x);
      return;
    }
    const state = localStateRef.current;
    if (state.status !== "playing") return;
    localStateRef.current = setPongTarget(state, side, x);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // 浮层里的「再来一局」等按钮不要被球场的指针捕获吃掉点击。
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, textarea, select")) return;
    const side = pointerSide(event);
    pointersRef.current.set(event.pointerId, side);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 某些浏览器 / WebView 不支持捕获，拖出画布时松手即可。
    }
    applyPointer(event, side);
    if (modeRef.current === "online") flushOnlineMove(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const tracked = pointersRef.current.get(event.pointerId);
    if (tracked) {
      applyPointer(event, tracked);
      return;
    }
    // 桌面鼠标未按下时也跟随悬停位置，上机就能玩。
    if (event.pointerType === "mouse") {
      applyPointer(event, pointerSide(event));
    }
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
  };

  const opponent = room
    ? room.host.id === me.id
      ? room.guest
      : room.host
    : null;
  const opponentOnline = Boolean(
    opponent && room && room.online[opponent.id] !== false,
  );

  const displayScore =
    mode === "online"
      ? (roomPong?.score ?? { black: 0, white: 0 })
      : localUi.score;
  const onlineWinner: PongSide | null =
    room?.winnerSide ?? (roomPong ? winnerOfState(roomPong) : null);
  const displayWinner =
    mode === "online" ? onlineWinner : localUi.winner;
  const gameFinished =
    mode === "online"
      ? room?.status === "finished"
      : localUi.status === "finished";

  const statusText = (() => {
    if (mode === "online") {
      if (!room) return "选择一种联机方式";
      if (room.status === "waiting") return "等待好友加入";
      if (room.status === "finished") {
        if (!room.winnerSide) return "本局平局";
        return room.winnerSide === room.mySide ? "你赢下了这一局" : "本局惜败";
      }
      if (opponent && !opponentOnline) return "对手掉线中";
      return "实时对战中";
    }
    if (localUi.status === "finished") {
      if (!localUi.winner) return "平局";
      if (mode === "ai") {
        return localUi.winner === "black" ? "你赢了电脑" : "电脑赢了你";
      }
      return localUi.winner === "black" ? "下方黑方获胜" : "上方白方获胜";
    }
    if (mode === "ai") return `你 vs 电脑 · ${AI_LABEL[aiLevel]}`;
    return "同屏对战 · 上白下黑";
  })();

  const leftLabel =
    mode === "ai"
      ? "黑方 · 你"
      : mode === "local"
        ? "黑方 · 下方"
        : myOnlineSide === "black"
          ? "黑方 · 你"
          : "黑方 · 对手";
  const rightLabel =
    mode === "ai"
      ? "白方 · 电脑"
      : mode === "local"
        ? "白方 · 上方"
        : myOnlineSide === "white"
          ? "白方 · 你"
          : "白方 · 对手";

  const touchHint =
    mode === "ai"
      ? "拖动下方球拍，或按住左右键"
      : mode === "local"
        ? "上下半场各拖各的球拍，也可以用下方左右键"
        : "拖动你的球拍，或按住左右键";

  const footText =
    mode === "ai"
      ? `A / D 或 ← / → 移动下方球拍，也可以直接拖动。先到 ${PONG_WIN_SCORE} 分获胜。`
      : mode === "local"
        ? `下方黑拍：A / D 或拖动下半场；上方白拍：← / → 或拖动上半场。先到 ${PONG_WIN_SCORE} 分获胜。`
        : "拖动你的球拍或按 ← / → / A / D，位置会实时同步给服务端；球速和比分由服务端推进。";

  const localResultTitle = !localUi.winner
    ? "平局"
    : mode === "ai"
      ? localUi.winner === "black"
        ? "你赢了！"
        : "电脑赢了"
      : localUi.winner === "black"
        ? "黑方获胜"
        : "白方获胜";
  const localResultIcon = !localUi.winner
    ? "🤝"
    : mode === "ai" && localUi.winner === "white"
      ? "🤖"
      : "🏆";
  const onlineResultTitle =
    room?.winnerSide === null
      ? "本局平局"
      : room?.winnerSide === room?.mySide
        ? "你赢了"
        : "你输了";

  return (
    <div className="pong-game" data-testid="pong-game">
      <div className="mini-game-toolbar">
        <div
          className="segmented mini-segmented"
          role="tablist"
          aria-label="对战模式"
        >
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              className={`segmented-item${mode === item.id ? " active" : ""}`}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {mode !== "online" ? (
          <div className="pong-toolbar-actions">
            {mode === "ai" ? (
              <div className="mini-chip-group" aria-label="电脑难度">
                {AI_LEVELS.map((level) => (
                  <button
                    key={level.id}
                    type="button"
                    className={`mini-chip${aiLevel === level.id ? " active" : ""}`}
                    aria-pressed={aiLevel === level.id}
                    title={level.note}
                    onClick={() => setAiLevel(level.id)}
                  >
                    {level.label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="pong-toolbar-hint">
                <Icon name="users" size={13} />
                上白下黑 · 同屏对战
              </span>
            )}
            <button
              type="button"
              className="ghost-btn small pong-restart"
              onClick={resetLocalGame}
              aria-label="重新开始这一局"
            >
              <Icon name="refresh" size={14} />
              重开
            </button>
          </div>
        ) : null}
      </div>

      {mode === "online" && !room ? (
        <OnlineLobby
          game={game}
          online={online}
          social={social}
          me={me}
          onNotice={onNotice}
        />
      ) : null}

      {mode === "online" && room && room.status === "waiting" ? (
        <OnlineLobby
          game={game}
          online={online}
          social={social}
          me={me}
          onNotice={onNotice}
        />
      ) : null}

      {mode === "online" && room && room.status !== "waiting" ? (
        <OnlineRoomBar
          room={room}
          me={me}
          social={social}
          onResign={online.resign}
          onRematch={online.rematch}
          onLeave={online.leave}
        />
      ) : null}

      {canvasVisible ? (
        <>
          <div
            className="pong-scoreboard"
            data-testid="pong-scoreboard"
            role="group"
            aria-label={`黑方 ${displayScore.black} 分，白方 ${displayScore.white} 分，先到 ${PONG_WIN_SCORE} 分获胜。${statusText}`}
          >
            <div
              className={`pong-score-side black${
                !gameFinished && displayScore.black > displayScore.white
                  ? " lead"
                  : ""
              }${gameFinished && displayWinner === "black" ? " winner" : ""}`}
            >
              <span className="pong-swatch black" aria-hidden="true" />
              <span className="pong-score-copy">
                <small>{leftLabel}</small>
                <b>{displayScore.black}</b>
              </span>
            </div>
            <div className="pong-score-center">
              <span className="pong-score-vs">VS</span>
              <span className="pong-score-target">
                先到 {PONG_WIN_SCORE} 分
              </span>
              <span className="pong-score-status">{statusText}</span>
            </div>
            <div
              className={`pong-score-side white${
                !gameFinished && displayScore.white > displayScore.black
                  ? " lead"
                  : ""
              }${gameFinished && displayWinner === "white" ? " winner" : ""}`}
            >
              <span className="pong-score-copy right">
                <small>{rightLabel}</small>
                <b>{displayScore.white}</b>
              </span>
              <span className="pong-swatch white" aria-hidden="true" />
            </div>
          </div>

          <div className="pong-stage">
            <div
              className={`pong-board${gameFinished ? " finished" : ""}`}
              data-testid="pong-board"
              role="application"
              aria-label={`泡泡乒乓球场。${
                mode === "online"
                  ? `你执 ${
                      myOnlineSide === "white" ? "白方（上方）" : "黑方（下方）"
                    }，拖动球拍或按 ← / → / A / D 控制。`
                  : mode === "ai"
                    ? "按 A / D 或 ← / →、或拖动下方球拍。"
                    : "下方黑拍用 A / D 或拖动下半场；上方白拍用 ← / → 或拖动上半场。"
              }当前比分黑 ${displayScore.black} 比白 ${displayScore.white}。`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onLostPointerCapture={onPointerEnd}
              onContextMenu={(event) => event.preventDefault()}
            >
              <canvas
                ref={canvasRef}
                className="pong-canvas"
                data-testid="pong-canvas"
                aria-hidden="true"
              />

              {mode !== "online" && localUi.status === "finished" ? (
                <div
                  className="pong-overlay"
                  role="status"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <span className="pong-overlay-icon" aria-hidden="true">
                    {localResultIcon}
                  </span>
                  <b>{localResultTitle}</b>
                  <small>
                    黑 {displayScore.black} : {displayScore.white} 白 ·{" "}
                    {formatClock(localUi.durationMs)}
                  </small>
                  <button
                    type="button"
                    className="pong-primary"
                    onClick={resetLocalGame}
                  >
                    再来一局
                  </button>
                </div>
              ) : null}

              {mode === "online" && room?.status === "finished" ? (
                <div className="pong-overlay online" role="status">
                  <b>{onlineResultTitle}</b>
                  <small>
                    {miniGameRoomReasonText(room.reason)} · 黑{" "}
                    {displayScore.black} : {displayScore.white} 白
                  </small>
                </div>
              ) : null}
            </div>
          </div>

          <div className="pong-touch-pad" data-testid="pong-touch-pad">
            {mode === "local" ? (
              <>
                <div className="pong-touch-row white">
                  <span>上白</span>
                  <button
                    type="button"
                    className="pong-touch-btn"
                    aria-label="上方白拍向左移动"
                    onPointerDown={(event) => startTouchPad("white", -1, event)}
                    onPointerUp={(event) => stopTouchPad(event.pointerId)}
                    onPointerLeave={(event) => stopTouchPad(event.pointerId)}
                    onPointerCancel={(event) => stopTouchPad(event.pointerId)}
                    onContextMenu={(event) => event.preventDefault()}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className="pong-touch-btn"
                    aria-label="上方白拍向右移动"
                    onPointerDown={(event) => startTouchPad("white", 1, event)}
                    onPointerUp={(event) => stopTouchPad(event.pointerId)}
                    onPointerLeave={(event) => stopTouchPad(event.pointerId)}
                    onPointerCancel={(event) => stopTouchPad(event.pointerId)}
                    onContextMenu={(event) => event.preventDefault()}
                  >
                    →
                  </button>
                </div>
                <div className="pong-touch-row black">
                  <span>下黑</span>
                  <button
                    type="button"
                    className="pong-touch-btn"
                    aria-label="下方黑拍向左移动"
                    onPointerDown={(event) => startTouchPad("black", -1, event)}
                    onPointerUp={(event) => stopTouchPad(event.pointerId)}
                    onPointerLeave={(event) => stopTouchPad(event.pointerId)}
                    onPointerCancel={(event) => stopTouchPad(event.pointerId)}
                    onContextMenu={(event) => event.preventDefault()}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className="pong-touch-btn"
                    aria-label="下方黑拍向右移动"
                    onPointerDown={(event) => startTouchPad("black", 1, event)}
                    onPointerUp={(event) => stopTouchPad(event.pointerId)}
                    onPointerLeave={(event) => stopTouchPad(event.pointerId)}
                    onPointerCancel={(event) => stopTouchPad(event.pointerId)}
                    onContextMenu={(event) => event.preventDefault()}
                  >
                    →
                  </button>
                </div>
              </>
            ) : (
              <div className="pong-touch-row black">
                <span>{mode === "online" ? "我的球拍" : "下方球拍"}</span>
                <button
                  type="button"
                  className="pong-touch-btn"
                  aria-label="球拍向左移动"
                  onPointerDown={(event) => startTouchPad("black", -1, event)}
                  onPointerUp={(event) => stopTouchPad(event.pointerId)}
                  onPointerLeave={(event) => stopTouchPad(event.pointerId)}
                  onPointerCancel={(event) => stopTouchPad(event.pointerId)}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  ←
                </button>
                <button
                  type="button"
                  className="pong-touch-btn"
                  aria-label="球拍向右移动"
                  onPointerDown={(event) => startTouchPad("black", 1, event)}
                  onPointerUp={(event) => stopTouchPad(event.pointerId)}
                  onPointerLeave={(event) => stopTouchPad(event.pointerId)}
                  onPointerCancel={(event) => stopTouchPad(event.pointerId)}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  →
                </button>
              </div>
            )}
          </div>

          <p className="pong-touch-hint">
            <Icon name="gamepad" size={12} />
            {touchHint}
          </p>

          <p className="pong-foot">
            <Icon name="help" size={13} />
            <span>
              {footText}
              {mode === "online" ? " 联机胜负由服务端判定并自动记入战绩。" : null}
            </span>
          </p>
        </>
      ) : null}
    </div>
  );
}
