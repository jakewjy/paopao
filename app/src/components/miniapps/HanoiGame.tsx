import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./ropepuzzle.css";

/* ============================================================
   汉诺塔 · 圆盘归位
   3 / 4 / 5 层可选。三根柱子、拖动或点选移动圆盘，不能大压小。
   计时、步数、理论最少步数与本机最佳步数都会显示。
   ============================================================ */

type DiskCount = 3 | 4 | 5;
type PegIndex = 0 | 1 | 2;
type Phase = "playing" | "won";

type Pegs = number[][];

type DragState = {
  pointerId: number;
  from: PegIndex;
  disk: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  active: boolean;
  wasSelected: boolean;
};

const DISK_COUNTS: readonly DiskCount[] = [3, 4, 5];
const PEG_X = [150, 300, 450] as const;
const PEG_LABELS = ["A", "B", "C"] as const;
const BOARD_W = 600;
const BOARD_H = 432;
const BASE_TOP = 390;
const DISK_H = 30;
const DISK_GAP = 2;
const DISK_BOTTOM = BASE_TOP - 4;
const DISK_COLORS = ["#ff8fab", "#ffc46b", "#6fd9b0", "#7fa8ff", "#b99bff"];
const BEST_PREFIX = "paopao:puzzle:hanoi:best:";

const MIN_MOVES: Record<DiskCount, number> = {
  3: 7,
  4: 15,
  5: 31,
};

function parseDiskCount(variant: string): DiskCount {
  const value = Number(variant);
  if (value === 5) return 5;
  if (value === 4) return 4;
  return 3;
}

function initialPegs(count: DiskCount): Pegs {
  const first: number[] = [];
  for (let size = count - 1; size >= 0; size -= 1) first.push(size);
  return [first, [], []];
}

function readBestMoves(count: DiskCount): number | null {
  try {
    const raw = window.localStorage.getItem(`${BEST_PREFIX}${count}`);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
  } catch {
    return null;
  }
}

function writeBestMoves(count: DiskCount, moves: number) {
  try {
    window.localStorage.setItem(
      `${BEST_PREFIX}${count}`,
      String(Math.max(1, Math.round(moves))),
    );
  } catch {
    // 私密模式 / 存储被禁用时只保留当前会话成绩。
  }
}

function diskWidth(size: number, count: DiskCount): number {
  return 88 + (size / (count - 1)) * 40;
}

function diskY(level: number): number {
  return DISK_BOTTOM - DISK_H / 2 - level * (DISK_H + DISK_GAP);
}

function pegAt(x: number): PegIndex {
  if (x < (PEG_X[0] + PEG_X[1]) / 2) return 0;
  if (x < (PEG_X[1] + PEG_X[2]) / 2) return 1;
  return 2;
}

export function HanoiGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const initialCount = parseDiskCount(variant);

  const [diskCount, setDiskCount] = useState<DiskCount>(initialCount);
  const [pegs, setPegs] = useState<Pegs>(() => initialPegs(initialCount));
  const [moves, setMoves] = useState(0);
  const [selected, setSelected] = useState<PegIndex | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [phase, setPhase] = useState<Phase>("playing");
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [finalMoves, setFinalMoves] = useState(0);
  const [bestMoves, setBestMoves] = useState<number | null>(() =>
    readBestMoves(initialCount),
  );
  const [newBest, setNewBest] = useState(false);
  const [shake, setShake] = useState<PegIndex | null>(null);
  const [warn, setWarn] = useState("");

  const svgRef = useRef<SVGSVGElement | null>(null);
  const pegsRef = useRef<Pegs>(pegs);
  const movesRef = useRef(0);
  const selectedRef = useRef<PegIndex | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const phaseRef = useRef<Phase>("playing");
  const diskCountRef = useRef<DiskCount>(initialCount);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const warnTimerRef = useRef<number | null>(null);
  const propsRef = useRef({ gameId: game.id, onResult, onNotice });

  propsRef.current = { gameId: game.id, onResult, onNotice };

  const minMoves = MIN_MOVES[diskCount];
  const goalReady = pegs[2]?.length === diskCount;
  const targetPeg: PegIndex = drag?.active ? pegAt(drag.x) : 0;

  const pegSummary = useMemo(
    () =>
      pegs
        .map((stack, index) => `${PEG_LABELS[index]} 柱 ${stack.length} 个圆盘`)
        .join("，"),
    [pegs],
  );

  const beginTimer = useCallback(() => {
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
  }, []);

  const finishWin = useCallback((nextMoves: number) => {
    if (phaseRef.current !== "playing") return;
    const duration =
      startedAtRef.current === null
        ? 1
        : Math.max(1, Date.now() - startedAtRef.current);
    const count = diskCountRef.current;
    const perfect = nextMoves === MIN_MOVES[count];

    phaseRef.current = "won";
    setPhase("won");
    setElapsed(duration);
    setFinalDuration(duration);
    setFinalMoves(nextMoves);

    const previous = readBestMoves(count);
    const better = previous === null || nextMoves < previous;
    if (better) writeBestMoves(count, nextMoves);
    setBestMoves(better ? nextMoves : previous);
    setNewBest(better);

    if (reportedRef.current) return;
    reportedRef.current = true;
    const score = Math.max(
      100,
      1000 - (nextMoves - MIN_MOVES[count]) * 6 - Math.round(duration / 1000) * 2,
    );
    const current = propsRef.current;
    current.onResult({
      gameId: current.gameId,
      variant: String(count),
      mode: "solo",
      result: "win",
      score,
      durationMs: duration,
      detail: `${count} 层 · ${nextMoves} 步${perfect ? "（完美）" : `（理论最少 ${MIN_MOVES[count]} 步）`} · 用时 ${formatClock(duration)}`,
    });
    current.onNotice(
      `汉诺塔 ${count} 层完成！${nextMoves} 步，用时 ${formatClock(duration)}，已记入战绩`,
    );
  }, []);

  const applyMove = useCallback(
    (from: number, to: number): boolean => {
      if (phaseRef.current !== "playing" || from === to) return false;
      if (from < 0 || from > 2 || to < 0 || to > 2) return false;
      const current = pegsRef.current;
      const source = current[from];
      const destination = current[to];
      const disk = source[source.length - 1];
      if (disk === undefined) return false;
      const top = destination[destination.length - 1];
      if (top !== undefined && top < disk) {
        setShake(to as PegIndex);
        setWarn("大圆盘不能压在小圆盘上");
        if (warnTimerRef.current !== null) {
          window.clearTimeout(warnTimerRef.current);
        }
        warnTimerRef.current = window.setTimeout(() => {
          setShake(null);
          setWarn("");
        }, 1100);
        return false;
      }

      const next = current.map((stack) => stack.slice());
      next[from].pop();
      next[to].push(disk);
      pegsRef.current = next;
      setPegs(next);
      movesRef.current += 1;
      setMoves(movesRef.current);
      beginTimer();
      selectedRef.current = null;
      setSelected(null);
      setWarn("");
      if (next[2].length === diskCountRef.current) {
        finishWin(movesRef.current);
      }
      return true;
    },
    [beginTimer, finishWin],
  );

  const clearSelection = useCallback(() => {
    selectedRef.current = null;
    setSelected(null);
  }, []);

  const begin = useCallback(
    (count: DiskCount) => {
      diskCountRef.current = count;
      const fresh = initialPegs(count);
      pegsRef.current = fresh;
      movesRef.current = 0;
      selectedRef.current = null;
      dragRef.current = null;
      phaseRef.current = "playing";
      startedAtRef.current = null;
      reportedRef.current = false;
      setDiskCount(count);
      setPegs(fresh);
      setMoves(0);
      setSelected(null);
      setDrag(null);
      setPhase("playing");
      setElapsed(0);
      setFinalDuration(0);
      setFinalMoves(0);
      setNewBest(false);
      setShake(null);
      setWarn("");
      setBestMoves(readBestMoves(count));
    },
    [],
  );

  const currentVariant = parseDiskCount(variant);
  useEffect(() => {
    if (currentVariant === diskCountRef.current) return;
    begin(currentVariant);
  }, [currentVariant, begin]);

  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 200);
    return () => window.clearInterval(timer);
  }, [phase, diskCount]);

  useEffect(() => {
    return () => {
      if (warnTimerRef.current !== null) {
        window.clearTimeout(warnTimerRef.current);
      }
    };
  }, []);

  const pointFromEvent = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const ctm =
        typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
      if (ctm && typeof DOMPoint === "function") {
        const point = new DOMPoint(event.clientX, event.clientY);
        const mapped = point.matrixTransform(ctm.inverse());
        return { x: mapped.x, y: mapped.y };
      }
      const rect = svg.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * BOARD_W,
        y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * BOARD_H,
      };
    },
    [],
  );

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (phaseRef.current !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = pointFromEvent(event);
    const peg = pegAt(point.x);
    const currentSelected = selectedRef.current;

    if (currentSelected !== null && currentSelected !== peg) {
      applyMove(currentSelected, peg);
      event.preventDefault();
      return;
    }

    const stack = pegsRef.current[peg] ?? [];
    if (stack.length === 0) {
      if (currentSelected === peg) clearSelection();
      return;
    }

    const disk = stack[stack.length - 1] as number;
    const wasSelected = currentSelected === peg;
    const nextDrag: DragState = {
      pointerId: event.pointerId,
      from: peg,
      disk,
      x: point.x,
      y: point.y,
      startX: point.x,
      startY: point.y,
      active: false,
      wasSelected,
    };
    dragRef.current = nextDrag;
    setDrag(nextDrag);
    selectedRef.current = peg;
    setSelected(peg);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 捕获失败时仍然可以通过 pointerup 完成点击式移动。
    }
    event.preventDefault();
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const point = pointFromEvent(event);
    if (
      !current.active &&
      Math.hypot(point.x - current.startX, point.y - current.startY) > 12
    ) {
      current.active = true;
    }
    if (!current.active) return;
    current.x = Math.min(BOARD_W - 8, Math.max(8, point.x));
    current.y = Math.min(BASE_TOP - 6, Math.max(52, point.y));
    const next: DragState = { ...current };
    dragRef.current = next;
    setDrag(next);
    event.preventDefault();
  };

  const finishDrag = (
    event: ReactPointerEvent<SVGSVGElement>,
    cancelled: boolean,
  ) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    if (!current.active) {
      if (current.wasSelected && !cancelled) clearSelection();
      return;
    }
    if (cancelled) {
      clearSelection();
      return;
    }
    const point = pointFromEvent(event);
    const target = pegAt(point.x);
    if (target === current.from) {
      // 拖动后又放回原柱：保留选中，避免手机上轻微滑动把刚选中的圆盘取消。
      selectedRef.current = current.from;
      setSelected(current.from);
      return;
    }
    const moved = applyMove(current.from, target);
    if (!moved) {
      selectedRef.current = current.from;
      setSelected(current.from);
    }
    event.preventDefault();
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    finishDrag(event, false);
  };

  const onPointerCancel = (event: ReactPointerEvent<SVGSVGElement>) => {
    finishDrag(event, true);
  };

  const onLostCapture = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    clearSelection();
  };

  // 全局键盘：不要求先点中棋盘也能用 1/2/3 玩。
  useEffect(() => {
    const onWindowKey = (event: KeyboardEvent) => {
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
      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        begin(diskCountRef.current);
        return;
      }
      if (phaseRef.current !== "playing") return;
      if (event.key === "Escape") {
        clearSelection();
        return;
      }
      const number = Number(event.key);
      if (number >= 1 && number <= 3) {
        event.preventDefault();
        const peg = (number - 1) as PegIndex;
        const currentSelected = selectedRef.current;
        if (currentSelected === null) {
          if ((pegsRef.current[peg] ?? []).length > 0) {
            selectedRef.current = peg;
            setSelected(peg);
          }
        } else if (currentSelected === peg) {
          clearSelection();
        } else {
          applyMove(currentSelected, peg);
        }
      }
    };
    window.addEventListener("keydown", onWindowKey);
    return () => window.removeEventListener("keydown", onWindowKey);
  }, [applyMove, begin, clearSelection]);

  const startNew = (count: DiskCount) => {
    begin(count);
  };

  const chooseCount = (count: DiskCount) => {
    if (count === diskCountRef.current && phaseRef.current === "playing") {
      begin(count);
      return;
    }
    onVariantChange(String(count));
    begin(count);
  };

  const advance = () => {
    const next: DiskCount = diskCount === 3 ? 4 : diskCount === 4 ? 5 : 3;
    onVariantChange(String(next));
    begin(next);
  };

  const statForVariant = stat?.variants.find(
    (item) => item.variant === String(diskCount),
  );
  const totalPlays = stat?.plays ?? 0;
  const variantPlays = statForVariant?.plays ?? 0;

  const disks = useMemo(() => {
    const list: Array<{ size: number; peg: number; level: number }> = [];
    pegs.forEach((stack, peg) => {
      stack.forEach((size, level) => {
        list.push({ size, peg, level });
      });
    });
    return list.sort((a, b) => a.size - b.size);
  }, [pegs]);

  const selectedTopPeg = selected;
  const showHint = warn
    ? warn
    : selected !== null
      ? `已拿起 ${PEG_LABELS[selected]} 柱顶上的圆盘：点另一根柱子放下，或直接拖动。`
      : goalReady
        ? "全部归位！"
        : "点一根柱子拿起顶部圆盘，再点另一根柱子放下；也可以直接拖动。";

  return (
    <div className="rp-game rp-hanoi-game" data-testid="hanoi-game">
      <div className="rp-toolbar">
        <div className="rp-tabs" role="tablist" aria-label="选择汉诺塔层数">
          {DISK_COUNTS.map((count) => (
            <button
              key={count}
              type="button"
              role="tab"
              aria-selected={count === diskCount}
              className={`rp-tab${count === diskCount ? " rp-is-active" : ""}`}
              onClick={() => chooseCount(count)}
            >
              {count} 层
            </button>
          ))}
        </div>
        <div className="rp-actions">
          <button
            type="button"
            className="rp-btn"
            data-testid="hanoi-restart"
            onClick={() => startNew(diskCount)}
            aria-label="重新开始汉诺塔"
          >
            <Icon name="refresh" size={16} />
            重开
          </button>
        </div>
      </div>

      <div className="rp-hud rp-hud-four">
        <span className="rp-hud-item">
          <small>层数</small>
          <b>{diskCount}</b>
        </span>
        <span className="rp-hud-item">
          <small>步数</small>
          <b className="rp-mono" data-testid="hanoi-moves">
            {moves}
          </b>
        </span>
        <span className="rp-hud-item">
          <small>计时</small>
          <b className="rp-mono">
            {formatClock(phase === "won" ? finalDuration : elapsed)}
          </b>
        </span>
        <span className="rp-hud-item">
          <small>理论最少</small>
          <b className="rp-mono">{minMoves}</b>
        </span>
      </div>

      <div className="rp-record">
        <span>
          本机最佳 <b>{bestMoves === null ? "—" : `${bestMoves} 步`}</b>
          <em className="rp-record-sep">·</em>
          <span>
            最少 {minMoves} 步
          </span>
        </span>
        <span>
          {totalPlays > 0
            ? `累计 ${totalPlays} 局${variantPlays > 0 ? ` · ${diskCount} 层 ${variantPlays} 局` : ""}`
            : "成绩会保存在这台设备"}
        </span>
      </div>

      <div className="rp-hanoi-stage">
        <svg
          ref={svgRef}
          className={`rp-hanoi-svg${phase === "won" ? " rp-is-won" : ""}`}
          viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
          data-testid="hanoi-board"
          role="application"
          tabIndex={0}
          aria-label={`汉诺塔 ${diskCount} 层，${pegSummary}，${moves} 步。点击或拖动圆盘，不能大压小。`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onLostCapture}
          onContextMenu={(event) => event.preventDefault()}
        >
          <rect
            className="rp-hanoi-sky"
            x="0"
            y="0"
            width={BOARD_W}
            height={BOARD_H}
            rx="26"
          />
          <ellipse
            className="rp-hanoi-glow"
            cx="300"
            cy="300"
            rx="240"
            ry="170"
          />

          {drag?.active ? (
            <rect
              className="rp-hanoi-target"
              x={PEG_X[targetPeg] - 76}
              y="92"
              width="152"
              height="306"
              rx="26"
            />
          ) : null}

          {PEG_X.map((x, index) => {
            const active =
              selectedTopPeg === index ||
              (drag?.active === true && targetPeg === index);
            const diskCountHere = pegs[index]?.length ?? 0;
            return (
              <g
                key={index}
                className={`rp-hanoi-peg${active ? " rp-is-active" : ""}${
                  shake === index ? " rp-is-shake" : ""
                }${index === 2 ? " rp-is-goal" : ""}`}
              >
                <title>{`${PEG_LABELS[index]} 柱，${diskCountHere} 个圆盘`}</title>
                <rect
                  className="rp-hanoi-band"
                  x={x - 72}
                  y="94"
                  width="144"
                  height="298"
                  rx="24"
                />
                <rect
                  className="rp-hanoi-pole"
                  x={x - 6}
                  y="112"
                  width="12"
                  height="278"
                  rx="6"
                />
                <circle className="rp-hanoi-cap" cx={x} cy="112" r="9" />
                <ellipse className="rp-hanoi-foot" cx={x} cy="388" rx="38" ry="7" />
                <text className="rp-hanoi-label" x={x} y="426">
                  {PEG_LABELS[index]}
                </text>
                {index === 2 ? (
                  <circle className="rp-hanoi-goal-dot" cx={x} cy="132" r="3.4" />
                ) : null}
              </g>
            );
          })}

          <rect
            className="rp-hanoi-base-shadow"
            x="42"
            y="404"
            width="516"
            height="18"
            rx="9"
          />
          <rect
            className="rp-hanoi-base"
            x="36"
            y="390"
            width="528"
            height="18"
            rx="9"
          />
          <rect
            className="rp-hanoi-base-shine"
            x="60"
            y="393"
            width="480"
            height="4"
            rx="2"
          />

          {disks.map(({ size, peg, level }) => {
            if (
              drag?.active &&
              drag.from === peg &&
              level === (pegs[peg]?.length ?? 0) - 1
            ) {
              return null;
            }
            const width = diskWidth(size, diskCount);
            const x = PEG_X[peg] ?? 300;
            const lift = selected === peg && level === (pegs[peg]?.length ?? 0) - 1;
            const y = diskY(level) - (lift ? 7 : 0);
            return (
              <g
                key={`disk-${size}`}
                className={`rp-hanoi-disk${lift ? " rp-is-selected" : ""}`}
                style={{ transform: `translate(${x}px, ${y}px)` }}
              >
                <rect
                  className="rp-hanoi-disk-shadow"
                  x={-width / 2 + 2}
                  y={-DISK_H / 2 + 4}
                  width={width}
                  height={DISK_H}
                  rx="13"
                />
                <rect
                  className="rp-hanoi-disk-body"
                  x={-width / 2}
                  y={-DISK_H / 2}
                  width={width}
                  height={DISK_H}
                  rx="13"
                  fill={DISK_COLORS[size] ?? "#ff8fab"}
                />
                <rect
                  className="rp-hanoi-disk-edge"
                  x={-width / 2 + 3}
                  y={DISK_H / 2 - 8}
                  width={width - 6}
                  height="5"
                  rx="2.5"
                />
                <rect
                  className="rp-hanoi-disk-shine"
                  x={-width / 2 + 11}
                  y={-DISK_H / 2 + 5}
                  width={width - 22}
                  height="6"
                  rx="3"
                />
                <circle className="rp-hanoi-rivet" cx="0" cy="1" r="3.2" />
              </g>
            );
          })}

          {drag?.active ? (
            <g
              className="rp-hanoi-float"
              style={{ transform: `translate(${drag.x}px, ${drag.y}px)` }}
            >
              <rect
                className="rp-hanoi-disk-shadow"
                x={-diskWidth(drag.disk, diskCount) / 2 + 2}
                y={-DISK_H / 2 + 7}
                width={diskWidth(drag.disk, diskCount)}
                height={DISK_H}
                rx="13"
              />
              <rect
                className="rp-hanoi-disk-body"
                x={-diskWidth(drag.disk, diskCount) / 2}
                y={-DISK_H / 2}
                width={diskWidth(drag.disk, diskCount)}
                height={DISK_H}
                rx="13"
                fill={DISK_COLORS[drag.disk] ?? "#ff8fab"}
              />
              <rect
                className="rp-hanoi-disk-shine"
                x={-diskWidth(drag.disk, diskCount) / 2 + 11}
                y={-DISK_H / 2 + 5}
                width={diskWidth(drag.disk, diskCount) - 22}
                height="6"
                rx="3"
              />
              <circle className="rp-hanoi-rivet" cx="0" cy="1" r="3.2" />
            </g>
          ) : null}
        </svg>

      </div>
      {phase === "won" ? (
        <div
          className="rp-overlay rp-overlay-page"
          data-testid="hanoi-win"
          role="dialog"
          aria-label="汉诺塔完成"
        >
          <div className="rp-overlay-card">
            <span className="rp-win-icon" aria-hidden="true">
              <Icon name="trophy" size={26} />
            </span>
            <b className="rp-overlay-title">全部归位！</b>
            <p className="rp-overlay-sub">
              {diskCount} 层 · {finalMoves} 步 · {formatClock(finalDuration)}
            </p>
            <div className="rp-win-grid">
              <span>
                <small>步数</small>
                <b>{finalMoves}</b>
              </span>
              <span>
                <small>理论最少</small>
                <b>{minMoves}</b>
              </span>
              <span>
                <small>用时</small>
                <b>{formatClock(finalDuration)}</b>
              </span>
              <span>
                <small>最佳步数</small>
                <b>{bestMoves ?? finalMoves}</b>
              </span>
            </div>
            {newBest ? (
              <span className="rp-newbest">最少步新纪录</span>
            ) : finalMoves === minMoves ? (
              <span className="rp-newbest">完美通关</span>
            ) : null}
            <div className="rp-overlay-actions">
              <button
                type="button"
                className="rp-btn rp-btn-primary"
                onClick={() => startNew(diskCount)}
              >
                再来一局
              </button>
              <button type="button" className="rp-btn" onClick={advance}>
                {diskCount < 5 ? `挑战 ${diskCount + 1} 层` : "回到 3 层"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <p className={`rp-cut-hint${warn ? " rp-is-warn" : ""}`} aria-live="polite">
        <Icon name={selected !== null ? "pin" : "help"} size={14} />
        <span>{showHint}</span>
      </p>

      <div className="rp-hanoi-rules">
        <span className="rp-hanoi-rule">
          <i className="rp-hanoi-chip rp-hanoi-chip-pink" aria-hidden="true" />
          一次只能移动一个圆盘
        </span>
        <span className="rp-hanoi-rule">
          <i className="rp-hanoi-chip rp-hanoi-chip-mint" aria-hidden="true" />
          大圆盘不能压在小圆盘上
        </span>
        <span className="rp-hanoi-rule">
          <i className="rp-hanoi-chip rp-hanoi-chip-blue" aria-hidden="true" />
          把所有圆盘移到 C 柱
        </span>
      </div>

      <p className="rp-foot">
        <Icon name="help" size={14} />
        <span>
          把 {diskCount} 个圆盘全部从 A 柱移动到 C 柱，可以借助 B 柱。
          点击柱子选起 / 放下圆盘，也可以直接拖动；键盘 1 / 2 / 3 选择柱子，
          R 重开，Esc 取消选择。理论最少 {minMoves} 步，用时和步数都会记录在本机。
        </span>
      </p>
    </div>
  );
}
