import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { DrawStroke } from "../../../../shared/party.ts";
import type { MiniGameProps } from "./types.ts";
import { usePartyGame } from "./usePartyGame.ts";
import {
  PartyChat,
  PartyLobby,
  PartyPlayers,
  PartyTopBar,
  usePartyCountdown,
} from "./partyShared.tsx";
import { Icon } from "../Icon.tsx";
import "./drawguess.css";

type Point = { x: number; y: number };
type DrawTool = "pen" | "eraser";

/** 本地/远端正在画的笔画；id 要等画手把第一段发给服务端后才会回填。 */
type LiveStroke = {
  id: string | null;
  color: string;
  width: number;
  tool: DrawTool;
  points: Point[];
};

type BoardSize = {
  width: number;
  height: number;
  dpr: number;
};

/** 画布始终是暖白色：深色主题下也看得清，橡皮擦直接擦回这个颜色。 */
const CANVAS_BG = "#fffdf7";
/** 笔宽按 640px 画板折算，手机和桌面看到的粗细比例一致。 */
const PEN_REFERENCE_WIDTH = 640;
const ERASER_SCALE = 2.4;
/** 画手约每 50ms 上传一次新增点，跟手又不会把房间事件刷爆。 */
const SEND_INTERVAL_MS = 50;

const COLORS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "#1f2937", label: "墨黑" },
  { value: "#ff375f", label: "玫红" },
  { value: "#ff9f0a", label: "橘黄" },
  { value: "#ffd60a", label: "明黄" },
  { value: "#34c759", label: "草绿" },
  { value: "#30b0c7", label: "湖蓝" },
  { value: "#5e5ce6", label: "靛蓝" },
  { value: "#af52de", label: "紫色" },
];

const WIDTHS: ReadonlyArray<{ value: number; label: string; dot: number }> = [
  { value: 3, label: "细笔", dot: 5 },
  { value: 6, label: "中笔", dot: 8 },
  { value: 10, label: "粗笔", dot: 12 },
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function pointFromEvent(event: ReactPointerEvent<HTMLCanvasElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: Math.round(clamp01((event.clientX - rect.left) / rect.width) * 1000) / 1000,
    y: Math.round(clamp01((event.clientY - rect.top) / rect.height) * 1000) / 1000,
  };
}

function strokeLineWidth(
  stroke: Pick<DrawStroke, "tool" | "width">,
  boardWidth: number,
): number {
  const scale = boardWidth / PEN_REFERENCE_WIDTH;
  const base =
    stroke.tool === "eraser" ? stroke.width * ERASER_SCALE : stroke.width;
  return Math.max(1.2, base * scale);
}

function strokeInk(stroke: Pick<DrawStroke, "tool" | "color">): string {
  return stroke.tool === "eraser" ? CANVAS_BG : stroke.color;
}

function paintStroke(
  ctx: CanvasRenderingContext2D,
  stroke: DrawStroke | LiveStroke,
  size: BoardSize,
): void {
  const points = stroke.points;
  if (!points.length) return;
  const lineWidth = strokeLineWidth(stroke, size.width);
  const ink = strokeInk(stroke);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(
      points[0].x * size.width,
      points[0].y * size.height,
      lineWidth / 2,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x * size.width, points[0].y * size.height);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x * size.width, points[index].y * size.height);
  }
  ctx.stroke();
}

function paintSegment(
  ctx: CanvasRenderingContext2D,
  stroke: DrawStroke | LiveStroke,
  from: Point,
  to: Point,
  size: BoardSize,
): void {
  const lineWidth = strokeLineWidth(stroke, size.width);
  ctx.strokeStyle = strokeInk(stroke);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(from.x * size.width, from.y * size.height);
  ctx.lineTo(to.x * size.width, to.y * size.height);
  ctx.stroke();
}

export function DrawGuessGame({
  game,
  me,
  sendEvent,
  onNotice,
  onOnlineFinished,
  registerLeaveGuard,
  onBackToHub,
}: MiniGameProps) {
  const party = usePartyGame({ gameId: "drawguess", sendEvent, onNotice });
  const room = party.room;
  const countdown = usePartyCountdown(room?.phaseEndsAt ?? null);

  const [activeColor, setActiveColor] = useState(COLORS[0].value);
  const [activeWidth, setActiveWidth] = useState(WIDTHS[1].value);
  const [activeTool, setActiveTool] = useState<DrawTool>("pen");

  const roomRef = useRef(room);
  roomRef.current = room;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef<BoardSize>({ width: 0, height: 0, dpr: 1 });
  const paintedRef = useRef(false);
  const remoteLiveRef = useRef<Map<string, LiveStroke>>(new Map());
  const localStrokesRef = useRef<LiveStroke[]>([]);
  const activeStrokeRef = useRef<LiveStroke | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const pendingPointsRef = useRef<Point[]>([]);
  const sendTimerRef = useRef<number | null>(null);
  const roundKeyRef = useRef("");
  const committedLengthRef = useRef(0);
  const finishedNotifiedRef = useRef(false);

  const { draw: sendDraw, undo: undoDraw, chat: chatInRoom, leave: leaveRoom } =
    party;

  const inGame = Boolean(room && room.status !== "waiting");
  const draw = room?.draw ?? null;
  const isDrawer = Boolean(draw && room?.self.isDrawer);
  const isGuessed = Boolean(room?.self.guessed);
  const isReveal = Boolean(
    room &&
      (room.phase === "reveal" ||
        room.phase === "ended" ||
        Boolean(draw?.revealedWord)),
  );
  const finished = room?.status === "finished";
  const canDraw = Boolean(
    room &&
      room.status === "playing" &&
      room.phase === "drawing" &&
      isDrawer,
  );

  /** 整幅重绘：已完成笔画 + 尚未落库的实时笔画 + 自己本地笔画。 */
  const paintAll = useCallback(() => {
    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (!ctx || size.width <= 0 || size.height <= 0) return;

    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, size.width, size.height);

    const committed = roomRef.current?.draw?.strokes ?? [];
    const committedIds = new Set<string>();
    for (const stroke of committed) {
      committedIds.add(stroke.id);
      paintStroke(ctx, stroke, size);
    }

    for (const live of remoteLiveRef.current.values()) {
      if (live.id && committedIds.has(live.id)) continue;
      paintStroke(ctx, live, size);
    }
    for (const live of localStrokesRef.current) {
      if (live.id && committedIds.has(live.id)) continue;
      paintStroke(ctx, live, size);
    }
    paintedRef.current = true;
  }, []);

  /** 把尚未上传的点打包发给服务端；done 表示这一笔到此为止。 */
  const flushLocalPoints = useCallback(
    (done: boolean) => {
      const stroke = activeStrokeRef.current;
      if (!stroke) return;
      let batch = pendingPointsRef.current;
      if (!batch.length) {
        if (!done) return;
        const last = stroke.points[stroke.points.length - 1];
        if (!last) return;
        // 服务端要求 done 也带点，重复最后一个点即可。
        batch = [last];
      }
      pendingPointsRef.current = [];
      sendDraw({
        points: batch.map((point) => ({ x: point.x, y: point.y })),
        color: stroke.color,
        width: stroke.width,
        tool: stroke.tool,
        done,
      });
    },
    [sendDraw],
  );

  const stopSendTimer = useCallback(() => {
    if (sendTimerRef.current !== null) {
      window.clearInterval(sendTimerRef.current);
      sendTimerRef.current = null;
    }
  }, []);

  const cancelActiveStroke = useCallback(() => {
    stopSendTimer();
    pendingPointsRef.current = [];
    activePointerRef.current = null;
    const active = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (!active) return false;
    localStrokesRef.current = localStrokesRef.current.filter(
      (stroke) => stroke !== active,
    );
    return true;
  }, [stopSendTimer]);

  // Canvas 挂载 / 容器尺寸变化时按 DPR 放大，并整幅重绘。
  useEffect(() => {
    if (!inGame) {
      paintedRef.current = false;
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame = 0;

    const apply = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
      const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctxRef.current = ctx;
      sizeRef.current = { width: rect.width, height: rect.height, dpr };
      paintAll();
    };

    const schedule = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        apply();
      });
    };

    apply();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    observer?.observe(canvas);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      ctxRef.current = null;
      paintedRef.current = false;
    };
  }, [inGame, paintAll]);

  // 别人的实时笔迹：第一段新建笔画，后续只补新增线段，不整幅重绘。
  // 自己的事件只用来把 strokeId 回填到本地笔画，避免重复绘制。
  useEffect(() => {
    const event = party.drawEvent;
    const current = roomRef.current;
    if (!event || !current || event.roomId !== current.id) return;

    if (event.userId === me.id) {
      // 服务端按起笔顺序回传 strokeId，本地也按顺序认领，避免两笔抢错 id。
      const pending = localStrokesRef.current.find((stroke) => !stroke.id);
      if (pending) pending.id = event.strokeId;
      return;
    }

    if (
      current.status !== "playing" ||
      current.phase !== "drawing" ||
      !current.draw ||
      !event.points.length
    ) {
      return;
    }

    const committed = new Set(current.draw.strokes.map((stroke) => stroke.id));
    if (committed.has(event.strokeId)) return;

    const ctx = ctxRef.current;
    const size = sizeRef.current;
    const existing = remoteLiveRef.current.get(event.strokeId);

    if (existing) {
      const last = existing.points[existing.points.length - 1] ?? null;
      existing.points.push(...event.points);
      if (!ctx || size.width <= 0 || !paintedRef.current) {
        paintAll();
        return;
      }
      ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
      let from = last;
      for (const point of event.points) {
        if (from) paintSegment(ctx, existing, from, point, size);
        from = point;
      }
      return;
    }

    const live: LiveStroke = {
      id: event.strokeId,
      color: event.color,
      width: event.width,
      tool: event.tool === "eraser" ? "eraser" : "pen",
      points: [...event.points],
    };
    remoteLiveRef.current.set(event.strokeId, live);
    if (!ctx || size.width <= 0 || !paintedRef.current) {
      paintAll();
      return;
    }
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    paintStroke(ctx, live, size);
  }, [party.drawEvent, me.id, paintAll]);

  const drawRevisionKey =
    room && room.status !== "waiting"
      ? room.draw
        ? `${room.id}:${room.draw.round}:${room.draw.strokes.length}:${
            room.draw.strokes[room.draw.strokes.length - 1]?.id ?? ""
          }`
        : `${room.id}:nodraw:${room.phase}`
      : "";

  // 已完成笔画/撤销/换轮时整体重画，并清掉已经落库的实时笔画。
  useEffect(() => {
    if (!drawRevisionKey) return;
    const current = roomRef.current;
    if (!current) return;

    const committed = new Set(
      (current.draw?.strokes ?? []).map((stroke) => stroke.id),
    );
    const committedLength = current.draw?.strokes.length ?? 0;
    // 撤销会删掉最后一笔：画手可能正用另一根手指画着，实时笔迹也要一起清掉。
    if (committedLength < committedLengthRef.current) {
      remoteLiveRef.current.clear();
    }
    committedLengthRef.current = committedLength;
    for (const id of [...remoteLiveRef.current.keys()]) {
      if (committed.has(id)) remoteLiveRef.current.delete(id);
    }
    localStrokesRef.current = localStrokesRef.current.filter(
      (stroke) => !stroke.id || !committed.has(stroke.id),
    );

    const roundKey = `${current.id}:${current.draw?.round ?? 0}`;
    if (roundKeyRef.current !== roundKey) {
      roundKeyRef.current = roundKey;
      remoteLiveRef.current.clear();
      localStrokesRef.current = [];
      pendingPointsRef.current = [];
      activeStrokeRef.current = null;
      activePointerRef.current = null;
      stopSendTimer();
    }
    paintAll();
  }, [drawRevisionKey, paintAll, stopSendTimer]);

  // 不能继续画时（回合结束 / 被换下画手），立刻放弃手上这一笔。
  useEffect(() => {
    if (canDraw) return;
    if (cancelActiveStroke()) paintAll();
  }, [canDraw, cancelActiveStroke, paintAll]);

  // 回合结束后，未落库的实时笔迹不会再进 strokes，画面上也要一起收掉。
  useEffect(() => {
    if (!room || room.phase === "drawing") return;
    if (room.phase === "reveal" || room.phase === "ended") {
      if (remoteLiveRef.current.size > 0) {
        remoteLiveRef.current.clear();
        paintAll();
      }
    }
  }, [room?.phase, room?.round, paintAll]);

  useEffect(() => {
    return () => stopSendTimer();
  }, [stopSendTimer]);

  useEffect(() => {
    registerLeaveGuard(() => roomRef.current?.status === "playing");
    return () => registerLeaveGuard(null);
  }, [registerLeaveGuard, room?.status]);

  useEffect(() => {
    if (room?.status !== "finished") {
      finishedNotifiedRef.current = false;
      return;
    }
    if (finishedNotifiedRef.current) return;
    finishedNotifiedRef.current = true;
    onOnlineFinished();
  }, [room?.status, onOnlineFinished]);

  const drawerName = draw
    ? room?.players.find((player) => player.id === draw.drawerId)?.name ?? "画手"
    : "画手";
  const revealedWord = draw?.revealedWord ?? null;
  const wordText =
    revealedWord ??
    (isDrawer
      ? room?.self.drawWord ?? draw?.word ?? ""
      : draw?.wordMask ?? "");
  const wordBadge = isReveal
    ? "答案"
    : isDrawer
      ? "你是画手"
      : isGuessed
        ? "已猜对"
        : "猜词";
  const wordHint = isReveal
    ? finished
      ? "本局结束"
      : "本轮结束，答案揭晓"
    : isDrawer
      ? "别说出答案，可以聊天提示"
      : isGuessed
        ? "你已猜对，等本轮结束"
        : `画手：${drawerName} 正在画`;

  const roundRows = useMemo(() => {
    if (!room?.draw) return [];
    const currentDraw = room.draw;
    const guessed = new Set(currentDraw.guessedIds);
    const drawerPoints = guessed.size * 40;
    return room.players
      .map((player) => {
        const isDrawerRow = player.id === currentDraw.drawerId;
        const points = isDrawerRow
          ? drawerPoints
          : guessed.has(player.id)
            ? 100
            : 0;
        const note = isDrawerRow
          ? guessed.size > 0
            ? `${guessed.size} 人猜对`
            : "本轮无人猜对"
          : guessed.has(player.id)
            ? "猜对 +100"
            : "未猜对";
        return { player, points, note, isDrawer: isDrawerRow };
      })
      .sort(
        (left, right) =>
          right.points - left.points || right.player.score - left.player.score,
      );
  }, [room]);

  const ranking = useMemo(
    () =>
      [...(room?.players ?? [])].sort(
        (left, right) =>
          right.score - left.score || left.name.localeCompare(right.name),
      ),
    [room?.players],
  );

  const chatDisabled = Boolean(
    !room ||
      room.status === "finished" ||
      (!isDrawer && (isGuessed || isReveal)),
  );
  const nextRoundHint =
    countdown === null
      ? room && room.round >= room.totalRounds
        ? "即将结算"
        : "即将进入下一轮"
      : room && room.round >= room.totalRounds
        ? `${countdown}s 后结算`
        : `${countdown}s 后进入下一轮`;

  if (!room || room.status === "waiting") {
    return (
      <PartyLobby
        game={game}
        me={me}
        controller={party}
        onNotice={onNotice}
      />
    );
  }

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): void => {
    if (!canDraw || activeStrokeRef.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    const point = pointFromEvent(event);
    const stroke: LiveStroke = {
      id: null,
      color: activeColor,
      width: activeWidth,
      tool: activeTool,
      points: [point],
    };
    localStrokesRef.current.push(stroke);
    activeStrokeRef.current = stroke;
    activePointerRef.current = event.pointerId;
    pendingPointsRef.current = [point];
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 个别 WebView 不支持捕获，手指离开画布就自动结束。
    }

    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (ctx && size.width > 0 && paintedRef.current) {
      ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
      paintStroke(ctx, stroke, size);
    } else {
      paintAll();
    }

    // 第一个点立刻发出去，猜词者不用等满 50ms 才看到起笔。
    flushLocalPoints(false);
    stopSendTimer();
    sendTimerRef.current = window.setInterval(
      () => flushLocalPoints(false),
      SEND_INTERVAL_MS,
    );
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): void => {
    if (activePointerRef.current !== event.pointerId) return;
    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    event.preventDefault();
    const point = pointFromEvent(event);
    const last = stroke.points[stroke.points.length - 1];
    if (!last) {
      stroke.points.push(point);
      pendingPointsRef.current.push(point);
      paintAll();
      return;
    }
    if (
      Math.abs(point.x - last.x) < 0.0015 &&
      Math.abs(point.y - last.y) < 0.0015
    ) {
      return;
    }
    stroke.points.push(point);
    pendingPointsRef.current.push(point);

    const ctx = ctxRef.current;
    const size = sizeRef.current;
    if (ctx && size.width > 0 && paintedRef.current) {
      ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
      paintSegment(ctx, stroke, last, point, size);
    } else {
      paintAll();
    }
  };

  const finishStroke = (
    event: ReactPointerEvent<HTMLCanvasElement>,
    cancelled: boolean,
  ): void => {
    if (activePointerRef.current !== event.pointerId) return;
    const stroke = activeStrokeRef.current;
    activePointerRef.current = null;
    stopSendTimer();
    if (!stroke) return;

    if (!cancelled) {
      const point = pointFromEvent(event);
      const last = stroke.points[stroke.points.length - 1];
      if (
        !last ||
        Math.abs(point.x - last.x) >= 0.0005 ||
        Math.abs(point.y - last.y) >= 0.0005
      ) {
        stroke.points.push(point);
        pendingPointsRef.current.push(point);
        const ctx = ctxRef.current;
        const size = sizeRef.current;
        if (ctx && size.width > 0 && paintedRef.current && last) {
          ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
          paintSegment(ctx, stroke, last, point, size);
        }
      }
    }

    flushLocalPoints(true);
    activeStrokeRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 已经释放或浏览器不支持捕获时忽略。
    }
  };

  const handleUndo = (): void => {
    if (!canDraw) return;
    const cancelled = cancelActiveStroke();
    remoteLiveRef.current.clear();
    undoDraw();
    if (cancelled) paintAll();
  };

  return (
    <div className="drawguess-game" data-testid="drawguess-game">
      <PartyTopBar
        room={room}
        onLeave={leaveRoom}
        onBack={onBackToHub}
        onRematch={room.hostId === me.id ? party.rematch : undefined}
      />
      <PartyPlayers room={room} me={me} />

      <div className="drawguess-layout">
        <section className="drawguess-main" aria-label="你画我猜画板">
          <div className="drawguess-meta">
            <span className="drawguess-round-pill">
              <Icon name="brush" size={12} />
              第 {room.round}/{room.totalRounds} 轮
            </span>
            <span className="drawguess-phase" title={room.phaseLabel}>
              {finished
                ? "本局结束"
                : isReveal
                  ? "答案已揭晓"
                  : isDrawer
                    ? "你正在画"
                    : `画手：${drawerName} 正在画`}
            </span>
          </div>

          <div
            className={`drawguess-word${isDrawer ? " is-drawer" : ""}${
              isReveal ? " is-answer" : ""
            }${!isReveal && !isDrawer ? " is-mask" : ""}`}
            data-testid="drawguess-word"
            aria-live="polite"
          >
            <div className="drawguess-word-head">
              <span className="drawguess-word-badge">{wordBadge}</span>
              <span className="drawguess-word-hint">{wordHint}</span>
            </div>
            <div className="drawguess-word-value">
              {wordText || "等待发词…"}
            </div>
          </div>

          <div
            className={`drawguess-board${canDraw ? " is-drawable" : " is-readonly"}`}
            data-testid="drawguess-board"
          >
            <canvas
              ref={canvasRef}
              className="drawguess-canvas"
              data-testid="drawguess-canvas"
              role={canDraw ? "application" : "img"}
              aria-label={
                canDraw
                  ? "画板：按住拖动即可画画，支持触摸"
                  : isDrawer
                    ? "画板：本轮已结束，暂时不能继续画"
                    : "画板：画手正在画，你只能观看"
              }
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(event) => finishStroke(event, false)}
              onPointerCancel={(event) => finishStroke(event, true)}
              onLostPointerCapture={(event) => finishStroke(event, true)}
              onPointerLeave={(event) => {
                // 个别 WebView 没有指针捕获，手指移出画布时要主动收笔。
                if (activePointerRef.current !== event.pointerId) return;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  return;
                }
                finishStroke(event, true);
              }}
              onContextMenu={(event) => event.preventDefault()}
            />
          </div>

          {isDrawer && !finished ? (
            <div
              className="drawguess-tools"
              data-testid="drawguess-tools"
              role="toolbar"
              aria-label="画笔工具"
            >
              <div className="drawguess-colors" role="group" aria-label="画笔颜色">
                {COLORS.map((color) => {
                  const selected =
                    activeTool === "pen" && activeColor === color.value;
                  return (
                    <button
                      key={color.value}
                      type="button"
                      className="drawguess-color"
                      style={
                        {
                          "--drawguess-swatch": color.value,
                        } as CSSProperties
                      }
                      aria-label={color.label}
                      aria-pressed={selected}
                      title={color.label}
                      disabled={!canDraw}
                      onClick={() => {
                        setActiveColor(color.value);
                        setActiveTool("pen");
                      }}
                    />
                  );
                })}
              </div>

              <div className="drawguess-widths" role="group" aria-label="笔宽">
                {WIDTHS.map((width) => {
                  const selected = activeWidth === width.value;
                  return (
                    <button
                      key={width.value}
                      type="button"
                      className="drawguess-width-btn"
                      aria-label={width.label}
                      aria-pressed={selected}
                      title={width.label}
                      disabled={!canDraw}
                      onClick={() => setActiveWidth(width.value)}
                    >
                      <span
                        className="drawguess-width-dot"
                        style={{ width: width.dot, height: width.dot }}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>

              <div className="drawguess-tool-actions">
                <button
                  type="button"
                  className="drawguess-tool-btn"
                  aria-label="橡皮擦"
                  aria-pressed={activeTool === "eraser"}
                  title="橡皮擦"
                  disabled={!canDraw}
                  onClick={() =>
                    setActiveTool((tool) =>
                      tool === "eraser" ? "pen" : "eraser",
                    )
                  }
                >
                  <Icon name="trash" size={13} />
                  橡皮
                </button>
                <button
                  type="button"
                  className="drawguess-tool-btn"
                  aria-label="撤销上一笔"
                  title="撤销上一笔"
                  disabled={
                    !canDraw || (room.draw?.strokes.length ?? 0) === 0
                  }
                  onClick={handleUndo}
                >
                  <Icon name="undo" size={13} />
                  撤销
                </button>
              </div>
            </div>
          ) : null}

          {isReveal && !finished ? (
            <section className="drawguess-result" aria-live="polite">
              <header className="drawguess-result-head">
                <span className="drawguess-result-label">本轮答案</span>
                <strong className="drawguess-result-word">
                  {revealedWord ?? "—"}
                </strong>
                <em className="drawguess-result-next">{nextRoundHint}</em>
              </header>
              <div className="drawguess-round-scores">
                <span className="drawguess-round-title">本轮得分</span>
                <ul className="drawguess-round-list">
                  {roundRows.map((row) => (
                    <li
                      className={`drawguess-round-row${
                        row.isDrawer ? " is-drawer" : ""
                      }${row.points > 0 ? " scored" : ""}`}
                      key={row.player.id}
                    >
                      <span className="drawguess-round-name">
                        {row.player.name}
                        {row.player.id === me.id ? "（我）" : ""}
                      </span>
                      <span className="drawguess-round-note">{row.note}</span>
                      <b className="drawguess-round-points">
                        {row.points > 0 ? `+${row.points}` : "—"}
                      </b>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ) : null}

          {finished ? (
            <section className="drawguess-final" aria-live="polite">
              <header className="drawguess-final-head">
                <span className="drawguess-final-icon">
                  <Icon name="trophy" size={20} />
                </span>
                <div className="drawguess-final-copy">
                  <b>
                    {ranking[0] && ranking[0].score > 0
                      ? `${ranking[0].name} 拿下第一`
                      : "本局结束"}
                  </b>
                  <small>{room.winner ?? "总分排名已结算"}</small>
                </div>
                {revealedWord ? (
                  <span className="drawguess-final-word">{revealedWord}</span>
                ) : null}
              </header>

              <ol className="drawguess-ranking">
                {ranking.map((player, index) => (
                  <li
                    className={player.id === me.id ? "me" : ""}
                    key={player.id}
                  >
                    <span className="drawguess-rank-index">{index + 1}</span>
                    <span
                      className="drawguess-rank-dot"
                      style={{
                        background: player.avatarColor || "var(--muted-2)",
                      }}
                      aria-hidden="true"
                    />
                    <span className="drawguess-rank-name">
                      {player.name}
                      {player.id === me.id ? <em>我</em> : null}
                    </span>
                    <b className="drawguess-rank-score">{player.score} 分</b>
                  </li>
                ))}
              </ol>

              {roundRows.length > 0 ? (
                <div className="drawguess-final-round">
                  <span className="drawguess-round-title">最后一轮得分</span>
                  <ul className="drawguess-round-list">
                    {roundRows.map((row) => (
                      <li
                        className={`drawguess-round-row${
                          row.isDrawer ? " is-drawer" : ""
                        }${row.points > 0 ? " scored" : ""}`}
                        key={row.player.id}
                      >
                        <span className="drawguess-round-name">
                          {row.player.name}
                        </span>
                        <span className="drawguess-round-note">{row.note}</span>
                        <b className="drawguess-round-points">
                          {row.points > 0 ? `+${row.points}` : "—"}
                        </b>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <button
                type="button"
                className="primary-btn drawguess-exit"
                onClick={leaveRoom}
              >
                <Icon name="back" size={15} />
                退出房间
              </button>
            </section>
          ) : null}
        </section>

        <aside className="drawguess-side">
          <PartyChat
            room={room}
            me={me}
            onSend={chatInRoom}
            placeholder={
              isDrawer
                ? "画手可以聊天提示，但不能说出答案"
                : "输入你的猜测…"
            }
            disabled={chatDisabled}
            title="猜词区/聊天"
          />
        </aside>
      </div>
    </div>
  );
}
