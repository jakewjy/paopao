import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./popular.css";

const MAX_LAYER = 4;
const LEVEL_COUNT = 30;
const SAVE_KEY = "paopao:popular:watersort:progress";

type Tube = number[];
type Phase = "playing" | "won";

type Level = {
  index: number;
  colors: number;
  tubes: Tube[];
};

type Progress = {
  /** 已解锁到第几关（1..30）。 */
  unlocked: number;
  /** 每一关的最少步数，key 是关卡序号。 */
  bestSteps: Record<string, number>;
  bestScore: number;
};

type ColorMeta = { name: string; symbol: string };

/** 颜色之外再给每层一个符号，色觉障碍玩家也能区分。 */
const COLOR_META: readonly ColorMeta[] = [
  { name: "红", symbol: "●" },
  { name: "橙", symbol: "▲" },
  { name: "黄", symbol: "◆" },
  { name: "绿", symbol: "■" },
  { name: "青", symbol: "✦" },
  { name: "蓝", symbol: "✚" },
  { name: "紫", symbol: "★" },
  { name: "粉", symbol: "▼" },
];

const EMPTY_PROGRESS: Progress = { unlocked: 1, bestSteps: {}, bestScore: 0 };

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWith<T>(items: readonly T[], random: () => number): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}

function cloneTubes(tubes: readonly Tube[]): Tube[] {
  return tubes.map((tube) => tube.slice());
}

function topColor(tube: Tube): number | null {
  return tube.length ? tube[tube.length - 1] : null;
}

function topRun(tube: Tube): number {
  if (!tube.length) return 0;
  const color = tube[tube.length - 1];
  let count = 0;
  for (let index = tube.length - 1; index >= 0; index -= 1) {
    if (tube[index] !== color) break;
    count += 1;
  }
  return count;
}

function isSolved(tubes: readonly Tube[]): boolean {
  return tubes.every(
    (tube) =>
      tube.length === 0 ||
      (tube.length === MAX_LAYER && tube.every((color) => color === tube[0])),
  );
}

function pourAmount(source: Tube, target: Tube): number {
  if (!source.length) return 0;
  if (target.length >= MAX_LAYER) return 0;
  const sourceTop = topColor(source);
  if (sourceTop === null) return 0;
  if (target.length && topColor(target) !== sourceTop) return 0;
  return Math.min(topRun(source), MAX_LAYER - target.length);
}

function pourTubes(
  tubes: readonly Tube[],
  from: number,
  to: number,
): { tubes: Tube[]; amount: number } {
  const amount = pourAmount(tubes[from], tubes[to]);
  if (amount <= 0) return { tubes: cloneTubes(tubes), amount: 0 };
  const next = tubes.map((tube) => tube.slice());
  const source = next[from];
  const target = next[to];
  const color = source[source.length - 1];
  for (let step = 0; step < amount; step += 1) {
    source.pop();
    target.push(color);
  }
  return { tubes: next, amount };
}

function canonical(tubes: readonly Tube[]): string {
  return tubes
    .map((tube) => tube.join(""))
    .sort()
    .join("|");
}

/**
 * 倒水盘面求解器：只用于生成关卡时验证「这局确实有解」。
 * 搜索带记忆化和两个安全剪枝：不倒出已经收好的纯色管，
 * 也不把纯色管整管倒进空管（等价于原地平移，没有进展）。
 */
function solvable(start: readonly Tube[], limit = 60000): boolean {
  const memo = new Set<string>();
  let visited = 0;

  const search = (tubes: Tube[]): boolean => {
    visited += 1;
    if (visited > limit) return false;
    if (isSolved(tubes)) return true;
    const key = canonical(tubes);
    if (memo.has(key)) return false;
    memo.add(key);

    const moves: Array<{ score: number; from: number; to: number }> = [];
    for (let from = 0; from < tubes.length; from += 1) {
      const source = tubes[from];
      if (!source.length) continue;
      const uniform = source.every((color) => color === source[0]);
      if (uniform && source.length === MAX_LAYER) continue;
      for (let to = 0; to < tubes.length; to += 1) {
        if (from === to) continue;
        const target = tubes[to];
        const amount = pourAmount(source, target);
        if (amount <= 0) continue;
        if (!target.length && uniform) continue;
        let score = amount;
        if (target.length + amount === MAX_LAYER) score += 10;
        if (!target.length) score -= 2;
        moves.push({ score, from, to });
      }
    }
    moves.sort((a, b) => b.score - a.score);

    for (const move of moves) {
      if (search(pourTubes(tubes, move.from, move.to).tubes)) return true;
      if (visited > limit) return false;
    }
    return false;
  };

  return search(cloneTubes(start));
}

function colorsForLevel(level: number): number {
  if (level <= 5) return 4;
  if (level <= 12) return 5;
  if (level <= 20) return 6;
  if (level <= 26) return 7;
  return 8;
}

function dealTubes(colors: number, random: () => number): Tube[] {
  const deck: number[] = [];
  for (let color = 0; color < colors; color += 1) {
    for (let layer = 0; layer < MAX_LAYER; layer += 1) deck.push(color);
  }
  const mixed = shuffleWith(deck, random);
  const tubes: Tube[] = [];
  for (let index = 0; index < colors; index += 1) {
    tubes.push(mixed.slice(index * MAX_LAYER, (index + 1) * MAX_LAYER));
  }
  tubes.push([]);
  tubes.push([]);
  return tubes;
}

/** 从完成态反向倒水：每一步都可逆，因此结果一定可解。 */
function scrambleFromSolved(colors: number, random: () => number): Tube[] {
  const tubes: Tube[] = [];
  for (let color = 0; color < colors; color += 1) {
    tubes.push([color, color, color, color]);
  }
  tubes.push([]);
  tubes.push([]);

  const steps = colors * 16;
  let applied = 0;
  let guard = 0;
  while (applied < steps && guard < steps * 40) {
    guard += 1;
    const options: Array<[number, number]> = [];
    for (let from = 0; from < tubes.length; from += 1) {
      const source = tubes[from];
      if (!source.length) continue;
      const uniform = source.every((color) => color === source[0]);
      if (uniform && source.length === MAX_LAYER) continue;
      for (let to = 0; to < tubes.length; to += 1) {
        if (from === to) continue;
        const target = tubes[to];
        if (!pourAmount(source, target)) continue;
        if (!target.length && uniform) continue;
        options.push([from, to]);
      }
    }
    if (!options.length) break;
    const [from, to] = options[Math.floor(random() * options.length)];
    const result = pourTubes(tubes, from, to);
    if (isSolved(result.tubes)) continue;
    for (let index = 0; index < tubes.length; index += 1) {
      tubes[index] = result.tubes[index];
    }
    applied += 1;
  }
  return cloneTubes(tubes);
}

function generateLevel(index: number): Level {
  const colors = colorsForLevel(index);
  const seed = 20261112 + index * 7919;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const random = mulberry32(seed + attempt * 104729);
    const tubes = dealTubes(colors, random);
    if (isSolved(tubes)) continue;
    if (solvable(tubes, 50000)) {
      return { index, colors, tubes };
    }
  }

  const random = mulberry32(seed + 999983);
  const fallback = scrambleFromSolved(colors, random);
  if (!isSolved(fallback) && solvable(fallback, 120000)) {
    return { index, colors, tubes: fallback };
  }

  // 极端的兜底：两根管子互换最上层的颜色，一定可以两两倒回去。
  const safe: Tube[] = [];
  for (let color = 0; color < colors; color += 1) {
    safe.push([color, color, color, color]);
  }
  if (colors >= 2) {
    safe[0][MAX_LAYER - 1] = 1;
    safe[1][MAX_LAYER - 1] = 0;
  }
  safe.push([], []);
  return { index, colors, tubes: safe };
}

const LEVEL_CACHE = new Map<number, Level>();

function getLevel(index: number): Level {
  const normalized = Math.min(LEVEL_COUNT, Math.max(1, Math.floor(index)));
  const cached = LEVEL_CACHE.get(normalized);
  if (cached) return cached;
  const level = generateLevel(normalized);
  LEVEL_CACHE.set(normalized, level);
  return level;
}

function readProgress(): Progress {
  if (typeof window === "undefined") return EMPTY_PROGRESS;
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return EMPTY_PROGRESS;
    const parsed = JSON.parse(raw) as {
      unlocked?: unknown;
      bestSteps?: unknown;
      bestScore?: unknown;
    };
    const unlocked =
      typeof parsed.unlocked === "number" && Number.isFinite(parsed.unlocked)
        ? Math.min(LEVEL_COUNT, Math.max(1, Math.round(parsed.unlocked)))
        : 1;
    const bestSteps: Record<string, number> = {};
    if (parsed.bestSteps && typeof parsed.bestSteps === "object") {
      for (const [key, value] of Object.entries(
        parsed.bestSteps as Record<string, unknown>,
      )) {
        const number = Number(key);
        if (!Number.isInteger(number) || number < 1 || number > LEVEL_COUNT) {
          continue;
        }
        if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
          continue;
        }
        bestSteps[String(number)] = Math.round(value);
      }
    }
    const bestScore =
      typeof parsed.bestScore === "number" &&
      Number.isFinite(parsed.bestScore) &&
      parsed.bestScore > 0
        ? Math.round(parsed.bestScore)
        : 0;
    return { unlocked, bestSteps, bestScore };
  } catch {
    return EMPTY_PROGRESS;
  }
}

function writeProgress(progress: Progress) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(progress));
  } catch {
    // 私密模式下写入失败时，仅保留本局内存里的进度。
  }
}

function scoreOf(colors: number, moves: number, durationMs: number): number {
  const seconds = Math.floor(durationMs / 1000);
  return Math.max(
    60,
    colors * 180 +
      Math.max(0, 900 - moves * 8) +
      Math.max(0, 300 - seconds * 2),
  );
}

function tubeAriaLabel(tube: Tube, index: number): string {
  if (!tube.length) return `第 ${index + 1} 管，空管`;
  const names = tube
    .map((color) => COLOR_META[color]?.name ?? "?")
    .join("、");
  return `第 ${index + 1} 管，从底到顶：${names}`;
}

export function WaterSortGame({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [progress, setProgress] = useState<Progress>(() => readProgress());
  const [levelIndex, setLevelIndex] = useState(() =>
    Math.min(LEVEL_COUNT, Math.max(1, progress.unlocked)),
  );
  const [level, setLevel] = useState<Level>(() => getLevel(levelIndex));
  const [tubes, setTubes] = useState<Tube[]>(() => cloneTubes(level.tubes));
  const [history, setHistory] = useState<Tube[][]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [moves, setMoves] = useState(0);
  const [phase, setPhase] = useState<Phase>("playing");
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [finalScore, setFinalScore] = useState(0);
  const [notice, setNotice] = useState("");
  const [shakeTube, setShakeTube] = useState<number | null>(null);
  const [roundId, setRoundId] = useState(0);

  const tubesRef = useRef(tubes);
  const historyRef = useRef<Tube[][]>(history);
  const selectedRef = useRef<number | null>(selected);
  const movesRef = useRef(moves);
  const levelRef = useRef(level);
  const phaseRef = useRef<Phase>(phase);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const shakeTimerRef = useRef<number | null>(null);

  tubesRef.current = tubes;
  historyRef.current = history;
  selectedRef.current = selected;
  movesRef.current = moves;
  levelRef.current = level;
  phaseRef.current = phase;

  const statVariant =
    stat?.variants.find((item) => item.variant === "classic") ?? stat;
  const bestScore = Math.max(
    progress.bestScore,
    statVariant?.bestScore ?? 0,
    finalScore,
  );
  const bestForLevel = progress.bestSteps[String(levelIndex)] ?? 0;

  const validTargets = useMemo(() => {
    const targets = new Set<number>();
    if (selected === null) return targets;
    const source = tubes[selected];
    if (!source) return targets;
    for (let index = 0; index < tubes.length; index += 1) {
      if (index === selected) continue;
      if (pourAmount(source, tubes[index]) > 0) targets.add(index);
    }
    return targets;
  }, [selected, tubes]);

  const bumpTube = useCallback((index: number) => {
    setShakeTube(index);
    if (shakeTimerRef.current !== null) {
      window.clearTimeout(shakeTimerRef.current);
    }
    shakeTimerRef.current = window.setTimeout(() => {
      shakeTimerRef.current = null;
      setShakeTube(null);
    }, 380);
  }, []);

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current !== null) {
        window.clearTimeout(shakeTimerRef.current);
      }
    };
  }, []);

  const beginTimer = useCallback(() => {
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
  }, []);

  const loadLevel = useCallback((index: number) => {
    const nextLevel = getLevel(index);
    const initial = cloneTubes(nextLevel.tubes);
    setLevelIndex(nextLevel.index);
    setLevel(nextLevel);
    levelRef.current = nextLevel;
    setTubes(initial);
    tubesRef.current = initial;
    setHistory([]);
    historyRef.current = [];
    setSelected(null);
    selectedRef.current = null;
    setMoves(0);
    movesRef.current = 0;
    setPhase("playing");
    phaseRef.current = "playing";
    setElapsed(0);
    setFinalDuration(0);
    setFinalScore(0);
    setNotice("");
    setShakeTube(null);
    startedAtRef.current = null;
    reportedRef.current = false;
    setRoundId((value) => value + 1);
  }, []);

  useEffect(() => {
    if (phase !== "playing") return;
    const tick = () => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [phase, roundId]);

  const finish = useCallback(
    (nextTubes: Tube[], moveCount: number) => {
      const currentLevel = levelRef.current;
      const startedAt = startedAtRef.current;
      const duration =
        startedAt === null
          ? 0
          : Math.max(1, Date.now() - startedAt);
      const score = scoreOf(currentLevel.colors, moveCount, duration);

      phaseRef.current = "won";
      setPhase("won");
      setFinalDuration(duration);
      setElapsed(duration);
      setFinalScore(score);
      setNotice("");

      setProgress((previous) => {
        const key = String(currentLevel.index);
        const previousBest = previous.bestSteps[key] ?? 0;
        const nextBest =
          previousBest > 0 ? Math.min(previousBest, moveCount) : moveCount;
        const nextProgress: Progress = {
          unlocked: Math.max(
            previous.unlocked,
            Math.min(LEVEL_COUNT, currentLevel.index + 1),
          ),
          bestSteps: { ...previous.bestSteps, [key]: nextBest },
          bestScore: Math.max(previous.bestScore, score),
        };
        writeProgress(nextProgress);
        return nextProgress;
      });

      if (reportedRef.current) return;
      reportedRef.current = true;
      onResult({
        gameId: game.id,
        variant: game.defaultVariant,
        mode: "solo",
        result: "win",
        score,
        durationMs: duration,
        detail: `第 ${currentLevel.index} 关 · ${moveCount} 步 · ${currentLevel.colors} 色`,
      });
      onNotice(
        `第 ${currentLevel.index} 关完成！${moveCount} 步 · ${formatClock(duration)} · ${score} 分，已记入战绩`,
      );
    },
    [game.defaultVariant, game.id, onNotice, onResult],
  );

  const attemptPour = useCallback(
    (from: number, to: number) => {
      if (phaseRef.current !== "playing") return;
      const current = tubesRef.current;
      const source = current[from];
      const target = current[to];
      if (!source || !target) return;
      if (!source.length) {
        setNotice("这根试管是空的，先选一根有颜色的");
        bumpTube(from);
        return;
      }
      if (target.length >= MAX_LAYER) {
        setNotice("目标试管已经满了，换一根试试");
        bumpTube(to);
        return;
      }
      if (target.length && topColor(source) !== topColor(target)) {
        setNotice("只能倒进同色或空管");
        bumpTube(to);
        return;
      }
      if (pourAmount(source, target) <= 0) {
        setNotice("这里倒不进去，换一根试试");
        bumpTube(to);
        return;
      }

      beginTimer();
      const result = pourTubes(current, from, to);
      historyRef.current = [...historyRef.current, cloneTubes(current)];
      setHistory(historyRef.current);
      tubesRef.current = result.tubes;
      setTubes(result.tubes);
      setSelected(null);
      selectedRef.current = null;
      const nextMoves = movesRef.current + 1;
      movesRef.current = nextMoves;
      setMoves(nextMoves);
      setNotice("");
      setShakeTube(null);

      if (isSolved(result.tubes)) {
        finish(result.tubes, nextMoves);
      }
    },
    [beginTimer, bumpTube, finish],
  );

  const handleTubeClick = useCallback(
    (index: number) => {
      if (phaseRef.current !== "playing") return;
      const current = selectedRef.current;
      if (current === null) {
        if (!tubesRef.current[index]?.length) {
          setNotice("空管不用选，它会作为倒水目标");
          return;
        }
        setSelected(index);
        selectedRef.current = index;
        setNotice("");
        return;
      }
      if (current === index) {
        setSelected(null);
        selectedRef.current = null;
        setNotice("");
        return;
      }
      attemptPour(current, index);
    },
    [attemptPour],
  );

  const undo = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const stack = historyRef.current;
    if (!stack.length) return;
    const previous = stack[stack.length - 1];
    historyRef.current = stack.slice(0, -1);
    setHistory(historyRef.current);
    const restored = cloneTubes(previous);
    tubesRef.current = restored;
    setTubes(restored);
    setSelected(null);
    selectedRef.current = null;
    const nextMoves = Math.max(0, movesRef.current - 1);
    movesRef.current = nextMoves;
    setMoves(nextMoves);
    setNotice("已撤销一步");
  }, []);

  const restart = useCallback(() => {
    loadLevel(levelRef.current.index);
  }, [loadLevel]);

  const nextLevel = useCallback(() => {
    const current = levelRef.current.index;
    const target = current >= LEVEL_COUNT ? 1 : current + 1;
    loadLevel(target);
  }, [loadLevel]);

  // 键盘：1–9 / 0 选管或倒水，U 撤销，R 重开。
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

      if (event.key >= "1" && event.key <= "9") {
        event.preventDefault();
        handleTubeClick(Number(event.key) - 1);
        return;
      }
      if (event.key === "0") {
        event.preventDefault();
        handleTubeClick(9);
        return;
      }
      if (event.key === "u" || event.key === "U") {
        event.preventDefault();
        undo();
        return;
      }
      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        restart();
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleTubeClick, restart, undo]);

  const phaseLabel =
    selected !== null
      ? `已选择第 ${selected + 1} 管 · ${
          validTargets.size > 0
            ? `可以倒进第 ${Array.from(validTargets)
                .map((index) => index + 1)
                .join("、")} 管`
            : "没有可倒的目标，换一根试试"
        }`
      : "点一管拿起，再点同色或空管倒入";

  return (
    <div className="pop-game pop-ws" data-testid="watersort-game">
      <div className="pop-toolbar">
        <div className="pop-toolbar-head">
          <span className="pop-ws-level">
            第 <b>{levelIndex}</b>
            <em> / {LEVEL_COUNT}</em> 关
          </span>
          <span className="pop-pill">
            {level.colors} 色 · {level.tubes.length} 管
          </span>
        </div>
        <div className="pop-actions">
          <button
            type="button"
            className="pop-btn"
            data-testid="watersort-undo"
            onClick={undo}
            disabled={history.length === 0 || phase === "won"}
            aria-label="撤销上一步"
          >
            <Icon name="undo" size={15} />
            撤销
          </button>
          <button
            type="button"
            className="pop-btn"
            data-testid="watersort-restart"
            onClick={restart}
            aria-label="重新开始本关"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
        </div>
      </div>

      <div className="pop-hud">
        <span className="pop-hud-item">
          <small>用时</small>
          <b className="pop-mono">{formatClock(elapsed)}</b>
        </span>
        <span className="pop-hud-item">
          <small>步数</small>
          <b>{moves}</b>
        </span>
        <span className="pop-hud-item">
          <small>得分</small>
          <b>{phase === "won" ? finalScore : 0}</b>
        </span>
        <span className="pop-hud-item">
          <small>最高分</small>
          <b>{bestScore}</b>
        </span>
      </div>

      <div className="pop-record">
        <span>
          本关最佳 <b>{bestForLevel > 0 ? `${bestForLevel} 步` : "—"}</b>
          <em className="pop-sep">·</em>
          已通 {stat?.wins ?? 0} 关
        </span>
        <span>
          共 {stat?.plays ?? 0} 局
          <em className="pop-sep">·</em>
          本地最高 {progress.bestScore} 分
        </span>
      </div>

      <div className="pop-ws-stage">
        <div
          className="pop-ws-board"
          data-testid="watersort-board"
          role="group"
          aria-label="倒水排序试管，点击选中再点击目标试管倒入"
        >
          {tubes.map((tube, index) => {
            const isSelected = selected === index;
            const isTarget = validTargets.has(index);
            const done =
              tube.length === MAX_LAYER &&
              tube.every((color) => color === tube[0]);
            const classes = [
              "pop-ws-tube",
              isSelected ? "pop-is-selected" : "",
              isTarget ? "pop-is-target" : "",
              done ? "pop-is-done" : "",
              shakeTube === index ? "pop-is-shaking" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={index}
                type="button"
                className={classes}
                onClick={() => handleTubeClick(index)}
                disabled={phase === "won"}
                aria-label={`${tubeAriaLabel(tube, index)}${
                  isSelected ? "，已选中" : ""
                }${isTarget ? "，可以倒入" : ""}`}
                aria-pressed={isSelected}
              >
                <span className="pop-ws-glass" aria-hidden="true">
                  <span
                    className={`pop-ws-liquid${
                      tube.length === 0 ? " pop-is-empty" : ""
                    }`}
                  >
                    {tube.map((color, layer) => (
                      <span
                        key={layer}
                        className={`pop-ws-seg pop-ws-color-${color}`}
                      >
                        <span className="pop-ws-symbol">
                          {COLOR_META[color]?.symbol ?? "?"}
                        </span>
                      </span>
                    ))}
                  </span>
                  {tube.length === 0 ? (
                    <span className="pop-ws-empty">空</span>
                  ) : null}
                </span>
                <span className="pop-ws-index">{index + 1}</span>
              </button>
            );
          })}
        </div>

        <p className="pop-ws-message" aria-live="polite">
          {notice || phaseLabel}
        </p>

        {phase === "won" ? (
          <div
            className="pop-overlay"
            data-testid="watersort-win"
            role="dialog"
            aria-modal="true"
            aria-label="倒水排序过关"
          >
            <div className="pop-overlay-card">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="trophy" size={24} />
              </span>
              <b className="pop-overlay-title">
                第 {levelIndex} 关完成
              </b>
              <p className="pop-overlay-word">
                {moves}
                <small>步</small>
              </p>
              <div className="pop-overlay-grid">
                <span>
                  <small>用时</small>
                  <b className="pop-mono">{formatClock(finalDuration)}</b>
                </span>
                <span>
                  <small>本关得分</small>
                  <b>{finalScore}</b>
                </span>
                <span>
                  <small>最佳步数</small>
                  <b>{bestForLevel > 0 ? bestForLevel : moves}</b>
                </span>
              </div>
              <p className="pop-overlay-sub">
                {level.colors} 色 · {level.tubes.length} 管 · 最高分 {bestScore}
              </p>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={nextLevel}
                >
                  {levelIndex >= LEVEL_COUNT ? "再玩第 1 关" : "下一关"}
                </button>
                <button
                  type="button"
                  className="pop-btn"
                  onClick={restart}
                >
                  重玩本关
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <p className="pop-foot">
        <Icon name="help" size={13} />
        <span>
          每管最多 4 层；只有同色或空管能接水，一次会倒到接满或倒空。
          关卡由程序生成并用求解器验证有解，共 {LEVEL_COUNT} 关。
          键盘：数字键选管 · U 撤销 · R 重开。
        </span>
      </p>
    </div>
  );
}
