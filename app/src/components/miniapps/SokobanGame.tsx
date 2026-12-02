import { useCallback, useEffect, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./puzzles.css";

type Group = "easy" | "normal" | "hard";
type Phase = "playing" | "won";
type Direction = "up" | "down" | "left" | "right";

type LevelDef = {
  id: string;
  group: Group;
  name: string;
  map: string[];
};

type ParsedLevel = {
  def: LevelDef;
  cols: number;
  rows: number;
  walls: Set<number>;
  goals: Set<number>;
  boxes: number[];
  player: number;
};

type Snapshot = {
  player: number;
  boxes: number[];
  pushes: number;
};

type Run = {
  group: Group;
  levelIndex: number;
  player: number;
  boxes: number[];
  pushes: number;
  history: Snapshot[];
  phase: Phase;
};

type LocalBest = {
  steps: number | null;
  time: number | null;
};

const GROUPS: ReadonlyArray<{ id: Group; label: string; note: string }> = [
  { id: "easy", label: "入门", note: "4 个热身关卡" },
  { id: "normal", label: "进阶", note: "4 个多箱关卡" },
  { id: "hard", label: "挑战", note: "4 个四箱关卡" },
];

const STEPS_PREFIX = "paopao:puzzle:sokoban:steps:";
const TIME_PREFIX = "paopao:puzzle:sokoban:time:";

const VECTORS: Record<Direction, { row: number; col: number }> = {
  up: { row: -1, col: 0 },
  down: { row: 1, col: 0 },
  left: { row: 0, col: -1 },
  right: { row: 0, col: 1 },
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

/**
 * 12 个原创的小型推箱子布局。全部以 # 为墙、. 为目标、$ 为箱子、
 * @ 为玩家；室内留白用空格。每关都经过 BFS 求解验证可解。
 */
const LEVELS: readonly LevelDef[] = [
  {
    id: "sok-e1",
    group: "easy",
    name: "第一步",
    map: [
      "#######",
      "#     #",
      "#  .  #",
      "#  $  #",
      "#  @  #",
      "#     #",
      "#######",
    ],
  },
  {
    id: "sok-e2",
    group: "easy",
    name: "双子房间",
    map: [
      "#########",
      "#       #",
      "# .   . #",
      "# $   $ #",
      "#   @   #",
      "#       #",
      "#########",
    ],
  },
  {
    id: "sok-e3",
    group: "easy",
    name: "先转弯",
    map: [
      "#########",
      "#       #",
      "#   .   #",
      "#       #",
      "# $ @   #",
      "#       #",
      "#########",
    ],
  },
  {
    id: "sok-e4",
    group: "easy",
    name: "左右开弓",
    map: [
      "#########",
      "#   #   #",
      "# . # . #",
      "# $ # $ #",
      "#   #   #",
      "#   @   #",
      "#       #",
      "#########",
    ],
  },
  {
    id: "sok-n1",
    group: "normal",
    name: "错位目标",
    map: [
      "#########",
      "#       #",
      "#  . .  #",
      "#       #",
      "# $   $ #",
      "#   @   #",
      "#       #",
      "#########",
    ],
  },
  {
    id: "sok-n2",
    group: "normal",
    name: "绕墙而过",
    map: [
      "##########",
      "#        #",
      "#  .  .  #",
      "#        #",
      "#  $  $  #",
      "#   ##   #",
      "#   @    #",
      "#        #",
      "##########",
    ],
  },
  {
    id: "sok-n3",
    group: "normal",
    name: "三只木箱",
    map: [
      "##########",
      "#        #",
      "# .   .  #",
      "#        #",
      "# $   $ .#",
      "#   @   $#",
      "#        #",
      "##########",
    ],
  },
  {
    id: "sok-n4",
    group: "normal",
    name: "分工合作",
    map: [
      "##########",
      "#   #    #",
      "# . # .  #",
      "#   #    #",
      "# $   $  #",
      "#   @  $ #",
      "#      . #",
      "#        #",
      "##########",
    ],
  },
  {
    id: "sok-h1",
    group: "hard",
    name: "上下分流",
    map: [
      "###########",
      "#         #",
      "#  .   .  #",
      "#         #",
      "#  $   $  #",
      "#    #    #",
      "#    .    #",
      "#    $    #",
      "#    @    #",
      "###########",
    ],
  },
  {
    id: "sok-h2",
    group: "hard",
    name: "三线并行",
    map: [
      "###########",
      "#         #",
      "# .  .  . #",
      "#         #",
      "# $  $  $ #",
      "#   # #   #",
      "#   @     #",
      "#         #",
      "###########",
    ],
  },
  {
    id: "sok-h3",
    group: "hard",
    name: "四箱方阵",
    map: [
      "###########",
      "#         #",
      "# . . . . #",
      "#         #",
      "# $ $ $ $ #",
      "#    #    #",
      "#    @    #",
      "#         #",
      "###########",
    ],
  },
  {
    id: "sok-h4",
    group: "hard",
    name: "四角推进",
    map: [
      "###########",
      "#         #",
      "# . . . . #",
      "#         #",
      "# $ $ $ $ #",
      "#  #   #  #",
      "#    @    #",
      "#         #",
      "###########",
    ],
  },
];

function parseLevel(def: LevelDef): ParsedLevel {
  const rows = def.map.length;
  const cols = Math.max(...def.map.map((line) => line.length));
  const walls = new Set<number>();
  const goals = new Set<number>();
  const boxes: number[] = [];
  let player = -1;

  def.map.forEach((line, row) => {
    for (let col = 0; col < cols; col += 1) {
      const char = line[col] ?? "#";
      const index = row * cols + col;
      if (char === "#") walls.add(index);
      if (char === "." || char === "*" || char === "+") goals.add(index);
      if (char === "$" || char === "*") boxes.push(index);
      if (char === "@" || char === "+") player = index;
    }
  });

  return { def, cols, rows, walls, goals, boxes, player };
}

const PARSED_LEVELS = new Map(
  LEVELS.map((def) => [def.id, parseLevel(def)] as const),
);

function groupFromVariant(variant: string): Group {
  const value = variant.toLowerCase();
  if (
    value.includes("hard") ||
    value.includes("challenge") ||
    value.includes("困难") ||
    value.includes("挑战")
  ) {
    return "hard";
  }
  if (
    value.includes("normal") ||
    value.includes("medium") ||
    value.includes("进阶") ||
    value.includes("普通")
  ) {
    return "normal";
  }
  return "easy";
}

function levelsForGroup(group: Group): readonly LevelDef[] {
  return LEVELS.filter((level) => level.group === group);
}

function groupMeta(group: Group) {
  return GROUPS.find((item) => item.id === group) ?? GROUPS[0];
}

function levelFor(group: Group, index: number): ParsedLevel {
  const levels = levelsForGroup(group);
  const safeIndex = Math.min(Math.max(index, 0), levels.length - 1);
  const def = levels[safeIndex] ?? LEVELS[0];
  return PARSED_LEVELS.get(def.id) ?? parseLevel(def);
}

function initialRun(group: Group, levelIndex: number): Run {
  const level = levelFor(group, levelIndex);
  return {
    group,
    levelIndex,
    player: level.player,
    boxes: level.boxes.slice(),
    pushes: 0,
    history: [],
    phase: "playing",
  };
}

function nextCell(
  index: number,
  direction: Direction,
  cols: number,
  rows: number,
): number | null {
  const row = Math.floor(index / cols);
  const col = index % cols;
  const vector = VECTORS[direction];
  const nextRow = row + vector.row;
  const nextCol = col + vector.col;
  if (nextRow < 0 || nextRow >= rows || nextCol < 0 || nextCol >= cols) {
    return null;
  }
  return nextRow * cols + nextCol;
}

function readLocalBest(levelId: string): LocalBest {
  try {
    const rawSteps = window.localStorage.getItem(`${STEPS_PREFIX}${levelId}`);
    const rawTime = window.localStorage.getItem(`${TIME_PREFIX}${levelId}`);
    const steps = rawSteps ? Number(rawSteps) : NaN;
    const time = rawTime ? Number(rawTime) : NaN;
    return {
      steps: Number.isFinite(steps) && steps > 0 ? Math.round(steps) : null,
      time: Number.isFinite(time) && time > 0 ? time : null,
    };
  } catch {
    return { steps: null, time: null };
  }
}

function writeLocalBest(levelId: string, key: "steps" | "time", value: number) {
  try {
    window.localStorage.setItem(
      `${key === "steps" ? STEPS_PREFIX : TIME_PREFIX}${levelId}`,
      String(Math.max(1, Math.round(value))),
    );
  } catch {
    // 私密模式下只保留当前会话成绩。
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

export function SokobanGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [run, setRun] = useState<Run>(() =>
    initialRun(groupFromVariant(variant), 0),
  );
  const [direction, setDirection] = useState<Direction>("down");
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [finalSteps, setFinalSteps] = useState(0);
  const [finalPushes, setFinalPushes] = useState(0);
  const [localBest, setLocalBest] = useState<LocalBest>({
    steps: null,
    time: null,
  });

  const runRef = useRef(run);
  const phaseRef = useRef<Phase>(run.phase);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const swipeRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const propsRef = useRef({ gameId: game.id, onResult, onNotice });

  runRef.current = run;
  phaseRef.current = run.phase;
  propsRef.current = { gameId: game.id, onResult, onNotice };

  const level = levelFor(run.group, run.levelIndex);
  const levels = levelsForGroup(run.group);
  const meta = groupMeta(run.group);
  const steps = run.history.length;
  const winVisible = run.phase === "won";

  const statVariant =
    stat?.variants.find((item) => item.variant === run.group) ?? stat;
  const serverBestTime = statVariant?.bestDurationMs ?? null;
  const bestTime = minimum([localBest.time, serverBestTime]);

  useEffect(() => {
    setLocalBest(readLocalBest(level.def.id));
  }, [level.def.id]);

  useEffect(() => {
    if (run.phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 250);
    return () => window.clearInterval(timer);
  }, [run.phase]);

  const beginTimer = useCallback(() => {
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
  }, []);

  const finishWin = useCallback((next: Run) => {
    if (phaseRef.current === "won") return;
    const duration =
      startedAtRef.current === null
        ? 0
        : Math.max(1, Date.now() - startedAtRef.current);
    const finalStepCount = next.history.length;

    phaseRef.current = "won";
    setFinalDuration(duration);
    setFinalSteps(finalStepCount);
    setFinalPushes(next.pushes);
    setElapsed(duration);

    const levelId = levelFor(next.group, next.levelIndex).def.id;
    const previous = readLocalBest(levelId);
    const nextBest: LocalBest = { ...previous };
    if (previous.steps === null || finalStepCount < previous.steps) {
      nextBest.steps = finalStepCount;
      writeLocalBest(levelId, "steps", finalStepCount);
    }
    if (duration > 0 && (previous.time === null || duration < previous.time)) {
      nextBest.time = duration;
      writeLocalBest(levelId, "time", duration);
    }
    setLocalBest(nextBest);

    if (reportedRef.current) return;
    reportedRef.current = true;
    const current = propsRef.current;
    const parsed = levelFor(next.group, next.levelIndex);
    current.onResult({
      gameId: current.gameId,
      variant: next.group,
      mode: "solo",
      result: "win",
      score: finalStepCount,
      durationMs: duration,
      detail: `${groupMeta(next.group).label} · 第 ${next.levelIndex + 1} 关「${parsed.def.name}」 · ${finalStepCount} 步 · ${next.pushes} 次推动 · 用时 ${formatClock(duration)}`,
    });
    current.onNotice(
      `推箱子第 ${next.levelIndex + 1} 关完成！${finalStepCount} 步，已记入战绩`,
    );
  }, []);

  const commit = useCallback(
    (next: Run, won: boolean) => {
      runRef.current = next;
      setRun(next);
      if (won) finishWin(next);
    },
    [finishWin],
  );

  const beginRun = useCallback((group: Group, levelIndex: number) => {
    const next = initialRun(group, levelIndex);
    runRef.current = next;
    phaseRef.current = "playing";
    setRun(next);
    setDirection("down");
    setElapsed(0);
    setFinalDuration(0);
    setFinalSteps(0);
    setFinalPushes(0);
    startedAtRef.current = null;
    reportedRef.current = false;
    swipeRef.current = null;
  }, []);

  const restartSame = useCallback(() => {
    const current = runRef.current;
    beginRun(current.group, current.levelIndex);
  }, [beginRun]);

  const propGroup = groupFromVariant(variant);
  useEffect(() => {
    if (runRef.current.group === propGroup) return;
    beginRun(propGroup, 0);
  }, [propGroup, beginRun]);

  const move = useCallback(
    (nextDirection: Direction) => {
      const current = runRef.current;
      if (current.phase !== "playing") return;
      const parsed = levelFor(current.group, current.levelIndex);
      const next = nextCell(
        current.player,
        nextDirection,
        parsed.cols,
        parsed.rows,
      );
      if (next === null || parsed.walls.has(next)) return;

      const boxIndex = current.boxes.indexOf(next);
      let boxes = current.boxes;
      let pushes = current.pushes;
      if (boxIndex >= 0) {
        const beyond = nextCell(next, nextDirection, parsed.cols, parsed.rows);
        if (beyond === null || parsed.walls.has(beyond)) return;
        if (current.boxes.includes(beyond)) return;
        boxes = current.boxes.slice();
        boxes[boxIndex] = beyond;
        pushes += 1;
      }

      beginTimer();
      const snapshot: Snapshot = {
        player: current.player,
        boxes: current.boxes,
        pushes: current.pushes,
      };
      const nextRun: Run = {
        ...current,
        player: next,
        boxes,
        pushes,
        history: [...current.history, snapshot],
      };
      const won = boxes.every((box) => parsed.goals.has(box));
      setDirection(nextDirection);
      commit({ ...nextRun, phase: won ? "won" : "playing" }, won);
    },
    [beginTimer, commit],
  );

  const undo = useCallback(() => {
    const current = runRef.current;
    if (current.phase !== "playing" || current.history.length === 0) return;
    const history = current.history.slice();
    const snapshot = history.pop();
    if (!snapshot) return;
    const next: Run = {
      ...current,
      player: snapshot.player,
      boxes: snapshot.boxes,
      pushes: snapshot.pushes,
      history,
    };
    runRef.current = next;
    setRun(next);
  }, []);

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
      const nextDirection = KEY_DIRECTIONS[key];
      if (nextDirection) {
        event.preventDefault();
        if (!event.repeat) move(nextDirection);
        return;
      }
      if (key === "u") {
        event.preventDefault();
        undo();
        return;
      }
      if (key === "r") {
        event.preventDefault();
        restartSame();
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [move, restartSame, undo]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (runRef.current.phase !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    swipeRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 不支持捕获时仍能在 pointerup 读取坐标。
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

  const chooseGroup = (nextGroup: Group) => {
    if (nextGroup === run.group) return;
    onVariantChange(nextGroup);
    beginRun(nextGroup, 0);
  };

  const chooseLevel = (nextIndex: number) => {
    if (nextIndex === run.levelIndex) return;
    beginRun(run.group, nextIndex);
  };

  const hasNextLevel = run.levelIndex < levels.length - 1;
  const nextGroup: Group | null =
    run.group === "easy" ? "normal" : run.group === "normal" ? "hard" : null;

  const advance = () => {
    if (hasNextLevel) {
      beginRun(run.group, run.levelIndex + 1);
      return;
    }
    if (nextGroup) {
      onVariantChange(nextGroup);
      beginRun(nextGroup, 0);
      return;
    }
    onVariantChange("easy");
    beginRun("easy", 0);
  };

  const advanceLabel = hasNextLevel
    ? "下一关"
    : nextGroup
      ? "下一难度"
      : "回到入门";

  const boardStyle = {
    "--puz-sok-cols": level.cols,
    "--puz-sok-rows": level.rows,
  } as React.CSSProperties;

  return (
    <div className="puz-game puz-sok-game" data-testid="sokoban-game">
      <div className="puz-toolbar">
        <div className="puz-tabs" role="tablist" aria-label="推箱子难度">
          {GROUPS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === run.group}
              className={`puz-tab${item.id === run.group ? " puz-is-active" : ""}`}
              onClick={() => chooseGroup(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="puz-actions">
          <button
            type="button"
            className="puz-btn"
            data-testid="sokoban-undo"
            onClick={undo}
            disabled={winVisible || run.history.length === 0}
            aria-label="撤销上一步"
          >
            <Icon name="undo" size={16} />
            撤销
          </button>
          <button
            type="button"
            className="puz-btn"
            data-testid="sokoban-restart"
            onClick={restartSame}
            aria-label="重开本关"
          >
            <Icon name="refresh" size={16} />
            重开
          </button>
        </div>
      </div>

      <div className="puz-hud">
        <span className="puz-hud-item">
          <small>难度</small>
          <b>{meta.label}</b>
        </span>
        <span className="puz-hud-item">
          <small>计时</small>
          <b className="puz-mono">
            {formatClock(winVisible ? finalDuration : elapsed)}
          </b>
        </span>
        <span className="puz-hud-item">
          <small>步数</small>
          <b>{winVisible ? finalSteps : steps}</b>
        </span>
        <span className="puz-hud-item">
          <small>关卡</small>
          <b>
            {run.levelIndex + 1}
            <em>/{levels.length}</em>
          </b>
        </span>
      </div>

      <div className="puz-record">
        <span>
          最佳步数 <b>{localBest.steps === null ? "—" : `${localBest.steps} 步`}</b>
          <em className="puz-record-sep">·</em>
          <span>
            最快 <b>{bestTime === null ? "—" : formatClock(bestTime)}</b>
          </span>
        </span>
        <span>
          {stat && stat.plays > 0
            ? `已玩 ${stat.plays} 局`
            : "本地最佳会保存在这台设备"}
        </span>
      </div>

      <div className="puz-levelbar">
        <span className="puz-levelbar-label">关卡</span>
        <div className="puz-levels" role="group" aria-label="推箱子关卡">
          {levels.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`puz-level-btn${index === run.levelIndex ? " puz-is-active" : ""}`}
              aria-pressed={index === run.levelIndex}
              aria-label={`第 ${index + 1} 关 ${item.name}`}
              onClick={() => chooseLevel(index)}
            >
              {index + 1}
            </button>
          ))}
        </div>
        <span className="puz-levelbar-note">
          第 {run.levelIndex + 1} 关「{level.def.name}」
        </span>
      </div>

      <div className="puz-sok-layout">
        <div className="puz-sok-stage">
          <div
            className="puz-sok-board"
            data-testid="sokoban-board"
            role="grid"
            aria-label={`推箱子棋盘，第 ${run.levelIndex + 1} 关 ${level.def.name}，用方向键、WASD、滑动或屏幕按钮移动`}
            aria-rowcount={level.rows}
            aria-colcount={level.cols}
            style={boardStyle}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onLostPointerCapture={onPointerCancel}
            onContextMenu={(event) => event.preventDefault()}
          >
            {Array.from({ length: level.rows * level.cols }, (_, index) => {
              const wall = level.walls.has(index);
              const goal = level.goals.has(index);
              const box = run.boxes.includes(index);
              const player = run.player === index;
              return (
                <div
                  key={index}
                  role="gridcell"
                  className={`puz-sok-cell${wall ? " puz-is-wall" : ""}${
                    goal ? " puz-is-goal" : ""
                  }${box ? " puz-has-box" : ""}${player ? " puz-has-player" : ""}`}
                  aria-label={
                    wall
                      ? "墙"
                      : `${goal ? "目标，" : ""}${box ? "箱子" : ""}${player ? "玩家" : ""}`
                  }
                >
                  {goal ? <span className="puz-sok-goal" aria-hidden="true" /> : null}
                  {box ? (
                    <span
                      className={`puz-sok-box${goal ? " puz-is-on-goal" : ""}`}
                      aria-hidden="true"
                    >
                      <i />
                    </span>
                  ) : null}
                  {player ? (
                    <span
                      className={`puz-sok-player puz-sok-player-${direction}`}
                      aria-hidden="true"
                    >
                      <i />
                      <i />
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>

          {winVisible ? (
            <div
              className="puz-overlay"
              data-testid="sokoban-win"
              role="dialog"
              aria-label="推箱子完成"
            >
              <div className="puz-overlay-card">
                <span className="puz-win-icon" aria-hidden="true">
                  <Icon name="trophy" size={26} />
                </span>
                <b className="puz-overlay-title">通关！</b>
                <p className="puz-overlay-sub">
                  {meta.label} · 第 {run.levelIndex + 1} 关「{level.def.name}」
                </p>
                <div className="puz-win-grid puz-win-grid-four">
                  <span>
                    <small>步数</small>
                    <b>{finalSteps}</b>
                  </span>
                  <span>
                    <small>用时</small>
                    <b>{formatClock(finalDuration)}</b>
                  </span>
                  <span>
                    <small>推动</small>
                    <b>{finalPushes}</b>
                  </span>
                  <span>
                    <small>最佳步数</small>
                    <b>{localBest.steps === null ? "—" : localBest.steps}</b>
                  </span>
                </div>
                <div className="puz-overlay-actions">
                  <button
                    type="button"
                    className="puz-btn puz-btn-primary"
                    onClick={advance}
                  >
                    {advanceLabel}
                  </button>
                  <button
                    type="button"
                    className="puz-btn"
                    onClick={restartSame}
                  >
                    重玩本关
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <aside className="puz-sok-side" aria-label="推箱子操作">
          <div className="puz-sok-card">
            <div className="puz-panel-head">
              <span>
                <small>MOVE</small>
                <b>方向键</b>
              </span>
              <span className="puz-mode-badge">滑动也可</span>
            </div>
            <div className="puz-dpad">
              <button
                type="button"
                className="puz-dpad-btn puz-dpad-up"
                onClick={() => move("up")}
                aria-label="向上移动"
              >
                ↑
              </button>
              <button
                type="button"
                className="puz-dpad-btn puz-dpad-left"
                onClick={() => move("left")}
                aria-label="向左移动"
              >
                ←
              </button>
              <span className="puz-dpad-center" aria-hidden="true">
                <Icon name="grid" size={18} />
              </span>
              <button
                type="button"
                className="puz-dpad-btn puz-dpad-right"
                onClick={() => move("right")}
                aria-label="向右移动"
              >
                →
              </button>
              <button
                type="button"
                className="puz-dpad-btn puz-dpad-down"
                onClick={() => move("down")}
                aria-label="向下移动"
              >
                ↓
              </button>
            </div>
            <div className="puz-sok-keys">
              <span>
                <kbd>↑↓←→</kbd> / <kbd>WASD</kbd> 移动
              </span>
              <span>
                <kbd>U</kbd> 撤销 · <kbd>R</kbd> 重开
              </span>
            </div>
          </div>

          <div className="puz-sok-legend">
            <span>
              <i className="puz-legend-player" aria-hidden="true" /> 你
            </span>
            <span>
              <i className="puz-legend-box" aria-hidden="true" /> 木箱
            </span>
            <span>
              <i className="puz-legend-goal" aria-hidden="true" /> 目标
            </span>
            <span>
              <i className="puz-legend-wall" aria-hidden="true" /> 墙
            </span>
          </div>
        </aside>
      </div>

      <p className="puz-foot">
        <Icon name="help" size={14} />
        <span>
          把所有木箱推到圆形目标上。只能推、不能拉；一次只能推一个箱子。
          方向键 / WASD 或屏幕方向键移动，手机可在棋盘上滑动。走错了就撤销，
          实在卡住可以重开。
        </span>
      </p>
    </div>
  );
}
