import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./arcade.css";

type Phase = "ready" | "playing" | "paused" | "over";

type Hole = {
  up: boolean;
  hit: boolean;
  until: number;
  points: number;
  hitAt: number;
  whiffAt: number;
};

type Run = {
  phase: Phase;
  score: number;
  combo: number;
  maxCombo: number;
  hits: number;
  misses: number;
  holes: Hole[];
  nextSpawnAt: number;
  deadline: number;
  remainingMs: number;
  totalMs: number;
};

type Ui = {
  phase: Phase;
  score: number;
  combo: number;
  maxCombo: number;
  hits: number;
  misses: number;
  remainingMs: number;
  durationMs: number;
  newBest: boolean;
};

const HOLE_COUNT = 9;
const TICK_MS = 80;
const HIT_WINDOW = 240;

const DEFAULT_ROUND_SECONDS = 30;

function createHoles(): Hole[] {
  return Array.from({ length: HOLE_COUNT }, () => ({
    up: false,
    hit: false,
    until: 0,
    points: 0,
    hitAt: 0,
    whiffAt: 0,
  }));
}

function roundSecondsFor(variant: string, note: string): number {
  const text = `${variant} ${note}`.toLowerCase();
  if (/60|long|endless|minute|一分钟/.test(text)) return 60;
  return DEFAULT_ROUND_SECONDS;
}

function createRun(phase: Phase, totalMs: number): Run {
  const now = performance.now();
  return {
    phase,
    score: 0,
    combo: 0,
    maxCombo: 0,
    hits: 0,
    misses: 0,
    holes: createHoles(),
    nextSpawnAt: now + 280,
    deadline: now + totalMs,
    remainingMs: totalMs,
    totalMs,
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
    // 隐私模式下写不进去也不影响这一局。
  }
}

export function WhackGame({
  game,
  me,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = variant?.trim() ? variant.trim() : game.defaultVariant;
  const variantNote =
    game.variants.find((item) => item.id === activeVariant)?.note ?? "";
  const variantLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ??
    activeVariant;
  const roundSeconds = roundSecondsFor(activeVariant, variantNote);
  const totalMs = roundSeconds * 1000;
  const bestKey = `paopao:whack-best:v1:${me.id}:${activeVariant}`;

  const [boot] = useState<Run>(() => createRun("ready", totalMs));
  const [holes, setHoles] = useState<Hole[]>(boot.holes);
  const runRef = useRef<Run>(boot);
  const [ui, setUi] = useState<Ui>({
    phase: "ready",
    score: 0,
    combo: 0,
    maxCombo: 0,
    hits: 0,
    misses: 0,
    remainingMs: totalMs,
    durationMs: 0,
    newBest: false,
  });
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );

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
    totalMs,
    onResult,
    onNotice,
  });
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    totalMs,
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
    "--arc-accent": game.accent || "#ffb703",
    "--arc-accent-2": game.accent2 || "#8e6b00",
    "--arc-deep": game.deep || "#241b08",
  } as CSSProperties;

  const publish = useCallback((patch?: Partial<Ui>) => {
    const current = runRef.current;
    setUi((previous) => ({
      ...previous,
      phase: current.phase,
      score: current.score,
      combo: current.combo,
      maxCombo: current.maxCombo,
      hits: current.hits,
      misses: current.misses,
      remainingMs: current.remainingMs,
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
    current.remainingMs = 0;
    for (const hole of current.holes) {
      hole.up = false;
      hole.hit = false;
      hole.points = 0;
    }
    setHoles([...current.holes]);
    const duration = Math.min(
      propsRef.current.totalMs,
      Math.round(elapsedMs()),
    );
    const finalScore = current.score;
    const isNewBest =
      finalScore > Math.max(statBestRef.current, localBestRef.current);
    if (isNewBest) {
      localBestRef.current = finalScore;
      setLocalBest((previous) => Math.max(previous, finalScore));
      writeStoredBest(bestKeyRef.current, finalScore);
    }
    publish({
      phase: "over",
      remainingMs: 0,
      durationMs: duration,
      newBest: isNewBest,
    });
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
      detail: `命中 ${current.hits} 只 · 漏掉 ${current.misses} 只 · 最高连击 ${current.maxCombo}`,
    });
    props.onNotice(
      isNewBest
        ? `新纪录！${finalScore} 分，已记入战绩`
        : `本局 ${finalScore} 分 · 命中 ${current.hits} 只，已记入战绩`,
    );
  }, [elapsedMs, publish]);

  const resetRun = useCallback(
    (playNow: boolean) => {
      const now = performance.now();
      const next = createRun(playNow ? "playing" : "ready", totalMs);
      next.nextSpawnAt = now + 280;
      next.deadline = now + totalMs;
      next.remainingMs = totalMs;
      runRef.current = next;
      reportedRef.current = false;
      startedAtRef.current = playNow ? Date.now() : null;
      pausedAtRef.current = null;
      pausedAccumRef.current = 0;
      setHoles(next.holes);
      publish({
        phase: next.phase,
        score: 0,
        combo: 0,
        maxCombo: 0,
        hits: 0,
        misses: 0,
        remainingMs: totalMs,
        durationMs: 0,
        newBest: false,
      });
    },
    [publish, totalMs],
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
    const now = performance.now();
    current.phase = "paused";
    current.remainingMs = Math.max(0, current.deadline - now);
    pausedAtRef.current = now;
    for (const hole of current.holes) {
      hole.up = false;
      hole.hit = false;
      hole.points = 0;
    }
    setHoles([...current.holes]);
    publish({ remainingMs: current.remainingMs });
  }, [publish]);

  const resume = useCallback(() => {
    const current = runRef.current;
    if (current.phase !== "paused") return;
    const now = performance.now();
    if (pausedAtRef.current !== null) {
      pausedAccumRef.current += now - pausedAtRef.current;
      pausedAtRef.current = null;
    }
    current.phase = "playing";
    current.deadline = now + Math.max(0, current.remainingMs);
    current.nextSpawnAt = now + 320;
    publish();
  }, [publish]);

  const togglePause = useCallback(() => {
    if (runRef.current.phase === "playing") pause();
    else if (runRef.current.phase === "paused") resume();
  }, [pause, resume]);

  const spawn = useCallback((current: Run, now: number) => {
    const active = current.holes.filter((hole) => hole.up && !hole.hit).length;
    const maxActive = 1 + Math.min(2, Math.floor(current.hits / 9));
    if (active >= maxActive) {
      current.nextSpawnAt = now + 180;
      return;
    }
    const free: number[] = [];
    for (let index = 0; index < current.holes.length; index += 1) {
      if (!current.holes[index].up) free.push(index);
    }
    if (free.length === 0) {
      current.nextSpawnAt = now + 180;
      return;
    }
    const index = free[Math.floor(Math.random() * free.length)];
    const hole = current.holes[index];
    const upDuration = Math.max(
      700,
      1180 - Math.min(420, Math.floor(current.hits / 4) * 40),
    );
    hole.up = true;
    hole.hit = false;
    hole.points = 0;
    hole.until = now + upDuration;
    hole.hitAt = 0;
    hole.whiffAt = 0;
    const baseDelay = Math.max(
      380,
      840 - Math.min(360, Math.floor(current.score / 120) * 30),
    );
    current.nextSpawnAt = now + baseDelay + Math.random() * 160;
  }, []);

  const tick = useCallback(() => {
    const current = runRef.current;
    if (current.phase !== "playing") return;
    const now = performance.now();
    const remaining = Math.max(0, current.deadline - now);
    current.remainingMs = remaining;
    if (remaining <= 0) {
      finish();
      return;
    }
    let dirty = false;
    for (const hole of current.holes) {
      if (!hole.up || now < hole.until) continue;
      if (!hole.hit) {
        current.misses += 1;
        current.combo = 0;
      }
      hole.up = false;
      hole.hit = false;
      hole.points = 0;
      dirty = true;
    }
    if (now >= current.nextSpawnAt) {
      spawn(current, now);
      dirty = true;
    }
    if (dirty) setHoles([...current.holes]);
    publish({ remainingMs: remaining });
  }, [finish, publish, spawn]);

  const whack = useCallback(
    (index: number) => {
      const current = runRef.current;
      if (current.phase !== "playing") return;
      const hole = current.holes[index];
      if (!hole) return;
      const now = performance.now();
      if (!hole.up) {
        current.misses += 1;
        current.combo = 0;
        hole.whiffAt = now;
        setHoles([...current.holes]);
        publish();
        return;
      }
      if (hole.hit) return;
      current.combo += 1;
      current.maxCombo = Math.max(current.maxCombo, current.combo);
      current.hits += 1;
      const points = 100 + Math.min(100, (current.combo - 1) * 10);
      current.score += points;
      hole.hit = true;
      hole.points = points;
      hole.hitAt = now;
      hole.until = now + HIT_WINDOW;
      setHoles([...current.holes]);
      publish();
    },
    [publish],
  );

  useEffect(() => {
    if (ui.phase !== "playing") return;
    const timer = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(timer);
  }, [tick, ui.phase]);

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
    const next = createRun("ready", totalMs);
    runRef.current = next;
    reportedRef.current = false;
    startedAtRef.current = null;
    pausedAtRef.current = null;
    pausedAccumRef.current = 0;
    setHoles(next.holes);
    publish({
      phase: "ready",
      score: 0,
      combo: 0,
      maxCombo: 0,
      hits: 0,
      misses: 0,
      remainingMs: totalMs,
      durationMs: 0,
      newBest: false,
    });
  }, [activeVariant, publish, totalMs]);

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
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restart, resume, start, togglePause]);

  const canPause = ui.phase === "playing" || ui.phase === "paused";
  const paused = ui.phase === "paused";
  const secondsLeft = Math.max(0, Math.ceil(ui.remainingMs / 1000));
  const progress = Math.max(
    0,
    Math.min(100, (ui.remainingMs / totalMs) * 100),
  );
  const urgent = ui.phase === "playing" && ui.remainingMs <= 5000;

  return (
    <div
      className="arc-game arc-whack"
      data-testid="whack-game"
      style={accentStyle}
    >
      <div className="arc-toolbar">
        <div className="arc-brand">
          <small className="arc-eyebrow">{game.en || "WHACK-A-MOLE"}</small>
          <b className="arc-title">{game.name || "打地鼠"}</b>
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
            data-testid="whack-restart"
            onClick={restart}
            aria-label="重新开始一局"
          >
            <Icon name="refresh" size={15} />
            <span>重开</span>
          </button>
        </div>
      </div>

      <div className="arc-hud">
        <div className="arc-stat arc-stat-score">
          <small>分数</small>
          <b data-testid="whack-score">{ui.score}</b>
        </div>
        <div className="arc-stat">
          <small>最高分</small>
          <b>{best}</b>
        </div>
        <div className="arc-stat">
          <small>连击</small>
          <b className={ui.combo > 1 ? "arc-hot" : undefined}>
            {ui.combo > 1 ? `×${ui.combo}` : "—"}
          </b>
        </div>
        <div className="arc-stat">
          <small>漏掉</small>
          <b>{ui.misses}</b>
        </div>
      </div>

      <div
        className={`arc-clock${urgent ? " arc-urgent" : ""}`}
        aria-label={`剩余 ${secondsLeft} 秒`}
      >
        <div className="arc-clock-head">
          <span>
            <Icon name="clock" size={13} />
            <b>{secondsLeft}</b> 秒
          </span>
          <small>{roundSeconds} 秒挑战 · 连击越高分越多</small>
        </div>
        <div
          className="arc-clock-track"
          role="progressbar"
          aria-label="本局剩余时间"
          aria-valuemin={0}
          aria-valuemax={roundSeconds}
          aria-valuenow={secondsLeft}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="arc-stage arc-whack-stage">
        <div
          className="arc-whack-board"
          data-testid="whack-board"
          role="group"
          aria-label="打地鼠 3 × 3 地洞，地鼠冒头时点击得分"
        >
          {holes.map((hole, index) => {
            const classes = [
              "arc-whack-hole",
              hole.up ? "arc-up" : "",
              hole.hit ? "arc-hit" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={index}
                type="button"
                className={classes}
                onClick={() => whack(index)}
                aria-label={`第 ${index + 1} 个地洞${
                  hole.up ? "，地鼠冒头了" : "，空的"
                }`}
              >
                <span className="arc-whack-mole" aria-hidden="true">
                  <span className="arc-whack-ear arc-left" />
                  <span className="arc-whack-ear arc-right" />
                  <span className="arc-whack-face">
                    <span className="arc-whack-eye arc-left" />
                    <span className="arc-whack-eye arc-right" />
                    <span className="arc-whack-snout">
                      <span className="arc-whack-nose" />
                      <span className="arc-whack-tooth" />
                    </span>
                  </span>
                </span>
                <span className="arc-whack-mound" aria-hidden="true" />
                {hole.up && hole.hit ? (
                  <span
                    key={hole.hitAt}
                    className="arc-whack-pop"
                    aria-hidden="true"
                  >
                    +{hole.points}
                  </span>
                ) : null}
                {hole.whiffAt > 0 &&
                performance.now() - hole.whiffAt < 520 ? (
                  <span
                    key={hole.whiffAt}
                    className="arc-whack-whiff"
                    aria-hidden="true"
                  >
                    扑空
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {ui.phase === "ready" ? (
          <div className="arc-overlay" role="status">
            <div className="arc-overlay-card">
              <span className="arc-overlay-art" aria-hidden="true">
                🔨
              </span>
              <div className="arc-overlay-heading">
                <small>WHACK-A-MOLE</small>
                <b>冒头就打</b>
              </div>
              <p className="arc-overlay-copy">
                {roundSeconds} 秒内点击冒头的地鼠得分。
                连续命中会提高连击加成；打空或让地鼠缩回去会断连击。
              </p>
              <div className="arc-overlay-actions">
                <button
                  type="button"
                  className="arc-btn arc-primary"
                  data-testid="whack-start"
                  onClick={start}
                >
                  <Icon name="play" size={15} />
                  开始打地鼠
                </button>
              </div>
              <small className="arc-overlay-foot">
                历史最高 {best} 分 · {roundSeconds} 秒一局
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
                计时暂停，地鼠都回洞了。继续后重新开始冒头，剩余时间不变。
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
                ⏰
              </span>
              <div className="arc-overlay-heading">
                <small>TIME UP</small>
                <b>时间到</b>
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
                  <small>命中</small>
                  <b>{ui.hits}</b>
                </span>
                <span>
                  <small>漏掉</small>
                  <b>{ui.misses}</b>
                </span>
              </div>
              <p className="arc-overlay-foot arc-overlay-foot-wide">
                最高连击 ×{ui.maxCombo} · 用时 {formatClock(ui.durationMs)} ·
                最高分 {best}
              </p>
              <div className="arc-overlay-actions">
                <button
                  type="button"
                  className="arc-btn arc-primary"
                  onClick={restart}
                >
                  <Icon name="refresh" size={15} />
                  再来一局
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="arc-foot">
        <span>
          <Icon name="help" size={13} />
          点击 / 触摸冒头的地鼠得分
        </span>
        <span className="arc-foot-desktop">P 暂停 · R 重开</span>
      </div>
    </div>
  );
}
