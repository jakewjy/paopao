import { useCallback, useEffect, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./logicpuzzle.css";

/* ============================================================
   猜颜色 Mastermind · 单机
   4 位颜色密码、6 种颜色（允许重复）、最多 10 次猜测。
   每次提交后：黑点 = 颜色和位置都对，白点 = 颜色对但位置错。
   ============================================================ */

const CODE_LENGTH = 4;
const MAX_GUESSES = 10;
const BEST_KEY = "paopao:puzzle:mastermind:best";

const COLOR_NAMES = ["红色", "蓝色", "绿色", "黄色", "紫色", "青色"] as const;
const COLOR_CLASSES = [
  "lp-mm-color-0",
  "lp-mm-color-1",
  "lp-mm-color-2",
  "lp-mm-color-3",
  "lp-mm-color-4",
  "lp-mm-color-5",
] as const;

type Phase = "ready" | "playing" | "won" | "lost";

type GuessRow = {
  id: number;
  guess: number[];
  black: number;
  white: number;
};

type MastermindBest = {
  score: number;
  /** 最少用几次猜中；没有胜场时为 null。 */
  guesses: number | null;
  wins: number;
};

const EMPTY_BEST: MastermindBest = { score: 0, guesses: null, wins: 0 };

function readBest(): MastermindBest {
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    if (!raw) return EMPTY_BEST;
    const parsed = JSON.parse(raw) as Partial<MastermindBest>;
    const score =
      typeof parsed.score === "number" && Number.isFinite(parsed.score)
        ? Math.max(0, Math.round(parsed.score))
        : 0;
    const guesses =
      typeof parsed.guesses === "number" &&
      Number.isFinite(parsed.guesses) &&
      parsed.guesses > 0
        ? Math.min(MAX_GUESSES, Math.round(parsed.guesses))
        : null;
    const wins =
      typeof parsed.wins === "number" && Number.isFinite(parsed.wins)
        ? Math.max(0, Math.round(parsed.wins))
        : 0;
    return { score, guesses, wins };
  } catch {
    return EMPTY_BEST;
  }
}

function writeBest(best: MastermindBest): void {
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // 私密模式 / 存储被禁用时只保留本次会话里的成绩。
  }
}

function colorName(index: number): string {
  return COLOR_NAMES[index] ?? "未知";
}

function colorClass(index: number): string {
  return COLOR_CLASSES[index] ?? COLOR_CLASSES[0];
}

function emptyDraft(): Array<number | null> {
  return new Array<number | null>(CODE_LENGTH).fill(null);
}

/** 随机密码：允许重复，但至少两种颜色（全同色太闷）。 */
function makeSecret(avoid?: readonly number[] | null): number[] {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const secret = Array.from({ length: CODE_LENGTH }, () =>
      Math.floor(Math.random() * COLOR_NAMES.length),
    );
    if (new Set(secret).size < 2) continue;
    if (
      avoid &&
      secret.every((color, index) => color === avoid[index])
    ) {
      continue;
    }
    return secret;
  }
  return [0, 1, 2, 3];
}

/** 先数位置正确的黑点，再用剩余颜色数数白点；重复颜色不会多算。 */
function evaluate(
  secret: readonly number[],
  guess: readonly number[],
): { black: number; white: number } {
  let black = 0;
  const secretLeft: number[] = [];
  const guessLeft: number[] = [];
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    if (secret[index] === guess[index]) {
      black += 1;
    } else {
      secretLeft.push(secret[index]);
      guessLeft.push(guess[index]);
    }
  }

  const counts = new Map<number, number>();
  for (const color of secretLeft) {
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  let white = 0;
  for (const color of guessLeft) {
    const left = counts.get(color) ?? 0;
    if (left <= 0) continue;
    white += 1;
    counts.set(color, left - 1);
  }
  return { black, white };
}

function scoreFor(guesses: number, durationMs: number): number {
  const seconds = Math.floor(durationMs / 1000);
  const base = 120 + Math.max(0, MAX_GUESSES - guesses) * 110;
  const speed = Math.max(0, 300 - seconds * 2);
  return Math.min(2400, base + speed);
}

export function MastermindGame({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [secret, setSecret] = useState<number[]>(() => makeSecret());
  const [draft, setDraft] = useState<Array<number | null>>(() => emptyDraft());
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [history, setHistory] = useState<GuessRow[]>([]);
  const [score, setScore] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [best, setBest] = useState<MastermindBest>(() => readBest());
  const [message, setMessage] = useState("");
  const [resultOpen, setResultOpen] = useState(false);

  const phaseRef = useRef<Phase>(phase);
  const secretRef = useRef(secret);
  const draftRef = useRef(draft);
  const selectedSlotRef = useRef(selectedSlot);
  const historyRef = useRef(history);
  const bestRef = useRef(best);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const boardRef = useRef<HTMLDivElement | null>(null);

  const propsRef = useRef({ gameId: game.id, onResult, onNotice });

  phaseRef.current = phase;
  secretRef.current = secret;
  draftRef.current = draft;
  selectedSlotRef.current = selectedSlot;
  historyRef.current = history;
  bestRef.current = best;
  propsRef.current = { gameId: game.id, onResult, onNotice };

  const playing = phase === "playing";
  const finished = phase === "won" || phase === "lost";
  const statVariant =
    stat?.variants.find((item) => item.variant === game.defaultVariant) ?? stat;
  const serverBestScore = statVariant?.bestScore ?? 0;
  const bestScore = Math.max(serverBestScore, best.score, score);
  const remaining = Math.max(0, MAX_GUESSES - history.length);

  const startRound = useCallback(() => {
    const nextSecret = makeSecret(secretRef.current);
    secretRef.current = nextSecret;
    setSecret(nextSecret);

    const nextDraft = emptyDraft();
    draftRef.current = nextDraft;
    setDraft(nextDraft);
    selectedSlotRef.current = 0;
    setSelectedSlot(0);

    historyRef.current = [];
    setHistory([]);
    setScore(0);
    setElapsed(0);
    setFinalDuration(0);
    setMessage("");
    setResultOpen(false);
    phaseRef.current = "playing";
    setPhase("playing");
    startedAtRef.current = Date.now();
    reportedRef.current = false;
  }, []);

  const finish = useCallback(
    (won: boolean, guessCount: number) => {
      if (phaseRef.current !== "playing") return;
      const startedAt = startedAtRef.current;
      const duration =
        startedAt === null ? 0 : Math.max(1, Date.now() - startedAt);
      const finalScore = won ? scoreFor(guessCount, duration) : 0;

      phaseRef.current = won ? "won" : "lost";
      setPhase(won ? "won" : "lost");
      setScore(finalScore);
      setElapsed(duration);
      setFinalDuration(duration);
      setResultOpen(true);
      setMessage("");

      if (won) {
        const previous = bestRef.current;
        const nextBest: MastermindBest = {
          score: Math.max(previous.score, finalScore),
          guesses:
            previous.guesses === null
              ? guessCount
              : Math.min(previous.guesses, guessCount),
          wins: previous.wins + 1,
        };
        bestRef.current = nextBest;
        setBest(nextBest);
        writeBest(nextBest);
      }

      if (reportedRef.current) return;
      reportedRef.current = true;

      const current = propsRef.current;
      const answer = secretRef.current.map((color) => colorName(color)).join("");
      current.onResult({
        gameId: current.gameId,
        variant: game.defaultVariant,
        mode: "solo",
        result: won ? "win" : "loss",
        score: finalScore,
        durationMs: duration,
        detail: won
          ? `第 ${guessCount} 次猜中 · 用时 ${formatClock(duration)}`
          : `${MAX_GUESSES} 次未猜中 · 答案 ${answer}`,
      });
      current.onNotice(
        won
          ? `密码破解！第 ${guessCount} 次猜中 · ${formatClock(duration)} · ${finalScore} 分，已记入战绩`
          : `${MAX_GUESSES} 次机会用完了，答案是 ${answer}，再来一局？`,
      );
    },
    [game.defaultVariant],
  );

  const chooseColor = useCallback((color: number) => {
    if (phaseRef.current !== "playing") return;
    const next = draftRef.current.slice();
    const slot = selectedSlotRef.current;
    if (slot < 0 || slot >= CODE_LENGTH) return;
    next[slot] = color;
    draftRef.current = next;
    setDraft(next);
    setMessage("");

    let empty = next.findIndex(
      (value, index) => value === null && index > slot,
    );
    if (empty < 0) empty = next.findIndex((value) => value === null);
    if (empty >= 0) {
      selectedSlotRef.current = empty;
      setSelectedSlot(empty);
    }
  }, []);

  const selectSlot = useCallback((index: number) => {
    if (phaseRef.current !== "playing") return;
    const slot = Math.min(CODE_LENGTH - 1, Math.max(0, index));
    selectedSlotRef.current = slot;
    setSelectedSlot(slot);
  }, []);

  const clearDraft = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const next = emptyDraft();
    draftRef.current = next;
    setDraft(next);
    selectedSlotRef.current = 0;
    setSelectedSlot(0);
    setMessage("");
  }, []);

  const clearSlot = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const slot = selectedSlotRef.current;
    if (draftRef.current[slot] === null) return;
    const next = draftRef.current.slice();
    next[slot] = null;
    draftRef.current = next;
    setDraft(next);
    setMessage("");
  }, []);

  const submitGuess = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const guess = draftRef.current;
    const missing = guess.filter((value) => value === null).length;
    if (missing > 0) {
      setMessage(`还差 ${missing} 位颜色，先选满 4 位。`);
      return;
    }

    const colors = guess.map((value) => value ?? 0);
    const feedback = evaluate(secretRef.current, colors);
    const row: GuessRow = {
      id: historyRef.current.length + 1,
      guess: colors,
      black: feedback.black,
      white: feedback.white,
    };
    const nextHistory = [...historyRef.current, row];
    historyRef.current = nextHistory;
    setHistory(nextHistory);

    const nextDraft = emptyDraft();
    draftRef.current = nextDraft;
    setDraft(nextDraft);
    selectedSlotRef.current = 0;
    setSelectedSlot(0);

    if (feedback.black === CODE_LENGTH) {
      finish(true, nextHistory.length);
      return;
    }
    if (nextHistory.length >= MAX_GUESSES) {
      finish(false, nextHistory.length);
      return;
    }
    setMessage(
      feedback.black + feedback.white === 0
        ? `一个都不对，还剩 ${MAX_GUESSES - nextHistory.length} 次。`
        : `位置正确 ${feedback.black} · 颜色对位置错 ${feedback.white}`,
    );
  }, [finish]);

  // 计时：点击开始后计时，结算时冻结。
  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  // 新猜测 / 草稿变化时，让记录区滚到当前这一行。
  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    board.scrollTop = board.scrollHeight;
  }, [history.length, draft, phase]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (phaseRef.current !== "playing") return;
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

      if (event.key >= "1" && event.key <= "6") {
        event.preventDefault();
        chooseColor(Number(event.key) - 1);
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        clearSlot();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        submitGuess();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        selectSlot(selectedSlotRef.current - 1);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        selectSlot(selectedSlotRef.current + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chooseColor, clearSlot, selectSlot, submitGuess]);

  const filled = draft.filter((value) => value !== null).length;
  const pickedColor = draft[selectedSlot];
  const statusText = playing
    ? message ||
      (filled < CODE_LENGTH
        ? "点颜色填满 4 位；点已填的圆点可以改写那一位。"
        : "4 位已选满，提交看看黑 / 白点。")
    : phase === "won"
      ? `第 ${history.length} 次猜中，密码破解！`
      : phase === "lost"
        ? `${MAX_GUESSES} 次机会用完了，看看答案再来一局。`
        : "点「开始破解」，在 6 种颜色里猜出 4 位密码。";

  return (
    <div className="lp-game lp-mm-game" data-testid="mastermind-game">
      <div className="lp-toolbar">
        <span className="lp-mm-badge">
          <Icon name="lock" size={14} />
          4 位 · 6 色 · {MAX_GUESSES} 次
        </span>
        <div className="lp-actions">
          <button
            type="button"
            className="lp-btn"
            data-testid="mastermind-restart"
            onClick={startRound}
            aria-label="换一个密码重新开始"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
        </div>
      </div>

      <div className="lp-hud">
        <span className="lp-hud-item">
          <small>计时</small>
          <b className="lp-mono">
            {formatClock(finished ? finalDuration : elapsed)}
          </b>
        </span>
        <span className="lp-hud-item">
          <small>已猜</small>
          <b>
            {history.length}
            <em>/{MAX_GUESSES}</em>
          </b>
        </span>
        <span className="lp-hud-item">
          <small>剩余</small>
          <b>
            {remaining}
            <em> 次</em>
          </b>
        </span>
        <span className="lp-hud-item">
          <small>最高分</small>
          <b>{bestScore}</b>
        </span>
      </div>

      <div className="lp-record">
        <span>
          <span className="lp-pill">4 位</span>
          最少{" "}
          <b>{best.guesses === null ? "—" : `${best.guesses} 次`}</b>
          <em className="lp-sep">·</em>
          本地胜 {best.wins}
        </span>
        <span>
          {stat && stat.plays > 0
            ? `已玩 ${stat.plays} 局 · 胜 ${stat.wins}`
            : "成绩会记在账号里"}
        </span>
      </div>

      <div className="lp-mm-layout">
        <div className="lp-mm-board-wrap">
          <div
            className="lp-mm-board"
            data-testid="mastermind-board"
            role="group"
            aria-label="猜测记录，最多 10 次；每次显示 4 个颜色和黑 / 白反馈"
            ref={boardRef}
          >
            {history.length === 0 && !playing ? (
              <p className="lp-mm-board-empty">
                点击「{phase === "ready" ? "开始破解" : "再来一局"}」生成 4 位颜色密码
              </p>
            ) : null}

            {history.map((row, rowIndex) => (
              <div
                key={row.id}
                className="lp-mm-row"
                role="group"
                aria-label={`第 ${rowIndex + 1} 次：${row.guess
                  .map((color) => colorName(color))
                  .join("、")}；位置正确 ${row.black} 个，颜色正确位置错误 ${row.white} 个`}
              >
                <span className="lp-mm-index" aria-hidden="true">
                  {rowIndex + 1}
                </span>
                <span className="lp-mm-slots">
                  {row.guess.map((color, index) => (
                    <span
                      key={index}
                      className={`lp-mm-slot lp-mm-filled ${colorClass(color)}`}
                      aria-hidden="true"
                    />
                  ))}
                </span>
                <span className="lp-mm-feedback">
                  <span className="lp-mm-dots" aria-hidden="true">
                    {Array.from({ length: CODE_LENGTH }, (_, index) => {
                      const className =
                        index < row.black
                          ? "lp-mm-dot lp-mm-dot-black"
                          : index < row.black + row.white
                            ? "lp-mm-dot lp-mm-dot-white"
                            : "lp-mm-dot lp-mm-dot-empty";
                      return <span key={index} className={className} />;
                    })}
                  </span>
                  <small aria-hidden="true">
                    {row.black}黑{row.white}白
                  </small>
                </span>
              </div>
            ))}

            {playing ? (
              <div
                className="lp-mm-row lp-is-current"
                role="group"
                aria-label={`第 ${history.length + 1} 次，正在选择颜色`}
              >
                <span className="lp-mm-index" aria-hidden="true">
                  {history.length + 1}
                </span>
                <span className="lp-mm-slots">
                  {draft.map((color, index) => (
                    <button
                      key={index}
                      type="button"
                      className={`lp-mm-slot lp-mm-slot-button${
                        color === null
                          ? " lp-is-empty"
                          : ` lp-mm-filled ${colorClass(color)}`
                      }${selectedSlot === index ? " lp-is-selected" : ""}`}
                      onClick={() => selectSlot(index)}
                      aria-label={`第 ${index + 1} 位，${
                        color === null ? "还没选颜色" : colorName(color)
                      }${selectedSlot === index ? "，当前选中" : ""}`}
                      aria-pressed={selectedSlot === index}
                    >
                      {color === null ? (
                        <span aria-hidden="true">?</span>
                      ) : null}
                    </button>
                  ))}
                </span>
                <span className="lp-mm-feedback lp-mm-feedback-hint" aria-hidden="true">
                  待猜
                </span>
              </div>
            ) : null}
          </div>
        </div>

        <aside className="lp-mm-panel" aria-label="颜色与提交面板">
          <div className="lp-panel-head">
            <span>
              <small>PALETTE</small>
              <b>选择颜色</b>
            </span>
            <span className="lp-mm-step">
              {Math.min(CODE_LENGTH, filled)}/{CODE_LENGTH}
            </span>
          </div>

          <div
            className="lp-mm-colors"
            data-testid="mastermind-colors"
            aria-label="六种颜色"
          >
            {COLOR_NAMES.map((name, index) => (
              <button
                key={name}
                type="button"
                className={`lp-color-btn${pickedColor === index ? " lp-is-picked" : ""}`}
                onClick={() => chooseColor(index)}
                disabled={!playing}
                aria-label={`选择${name}`}
              >
                <span
                  className={`lp-color-swatch ${colorClass(index)}`}
                  aria-hidden="true"
                />
                <span className="lp-color-name">{name}</span>
              </button>
            ))}
          </div>

          <div className="lp-mm-actions">
            {playing ? (
              <>
                <button
                  type="button"
                  className="lp-btn"
                  onClick={clearDraft}
                  aria-label="清空本次猜测"
                >
                  <Icon name="trash" size={15} />
                  清空
                </button>
                <button
                  type="button"
                  className="lp-btn lp-btn-primary"
                  data-testid="mastermind-guess"
                  onClick={submitGuess}
                  aria-label="提交本次猜测"
                >
                  <Icon name="check" size={15} />
                  提交
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="lp-btn lp-btn-primary"
                  onClick={startRound}
                >
                  <Icon name="refresh" size={15} />
                  再来一局
                </button>
                <button
                  type="button"
                  className="lp-btn"
                  onClick={() => setResultOpen(true)}
                  disabled={resultOpen}
                >
                  查看结算
                </button>
              </>
            )}
          </div>

          <p className="lp-mm-status" aria-live="polite">
            {statusText}
          </p>
          <p className="lp-mm-tip">
            键盘：1–6 选色 · 方向键换位 · 退格清除 · 回车提交。
            黑点 = 颜色和位置都对，白点 = 颜色对但位置错。
          </p>
        </aside>
      </div>

      <p className="lp-foot">
        <Icon name="help" size={14} />
        <span>
          每猜一次都会给出黑 / 白反馈：先用黑点锁定位置，再用白点换序。
          最多 {MAX_GUESSES} 次，猜中 4 个黑点即破解。
        </span>
      </p>

      {phase === "ready" ? (
        <div
          className="lp-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="开始猜颜色"
        >
          <div className="lp-overlay-card">
            <span className="lp-overlay-icon" aria-hidden="true">
              <Icon name="lock" size={24} />
            </span>
            <b className="lp-overlay-title">猜出 4 位颜色密码</b>
            <p className="lp-overlay-sub">
              6 种颜色里选 4 个，可以有重复。每次提交后：黑点代表颜色和位置都对，
              白点代表颜色对但位置错。
            </p>
            <div className="lp-mm-preview" aria-hidden="true">
              {COLOR_CLASSES.map((className, index) => (
                <span
                  key={className}
                  className={`lp-mm-preview-dot ${className}`}
                  title={colorName(index)}
                />
              ))}
            </div>
            <div className="lp-overlay-rules">
              <span>最多 {MAX_GUESSES} 次猜测</span>
              <span>黑点位置正确 · 白点颜色正确位置错</span>
              <span>猜中 4 个黑点即破解</span>
            </div>
            <div className="lp-overlay-actions">
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                data-testid="mastermind-start"
                onClick={startRound}
              >
                开始破解
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {finished && resultOpen ? (
        <div
          className="lp-overlay"
          data-testid="mastermind-result"
          role="dialog"
          aria-modal="true"
          aria-label={phase === "won" ? "密码破解" : "密码没破解"}
        >
          <div className="lp-overlay-card">
            <span
              className={`lp-overlay-icon${phase === "won" ? " lp-overlay-icon-win" : ""}`}
              aria-hidden="true"
            >
              <Icon name={phase === "won" ? "trophy" : "help"} size={24} />
            </span>
            <b className="lp-overlay-title">
              {phase === "won" ? "密码破解！" : "密码没破解"}
            </b>
            <p className="lp-overlay-sub">
              {phase === "won"
                ? `第 ${history.length} 次猜中 · 用时 ${formatClock(finalDuration)}`
                : `${MAX_GUESSES} 次机会用完了 · 用时 ${formatClock(finalDuration)}`}
            </p>
            <div className="lp-mm-secret">
              <span className="lp-mm-secret-label">答案</span>
              <span className="lp-mm-secret-pegs">
                {secret.map((color, index) => (
                  <span
                    key={index}
                    className={`lp-mm-secret-peg ${colorClass(color)}`}
                    aria-hidden="true"
                  />
                ))}
              </span>
              <span className="lp-mm-secret-names">
                {secret.map((color) => colorName(color)).join(" ")}
              </span>
            </div>
            <div className="lp-win-grid">
              <span>
                <small>用时</small>
                <b className="lp-mono">{formatClock(finalDuration)}</b>
              </span>
              <span>
                <small>次数</small>
                <b>
                  {history.length}/{MAX_GUESSES}
                </b>
              </span>
              <span>
                <small>得分</small>
                <b>{score}</b>
              </span>
            </div>
            <p className="lp-overlay-sub">
              {phase === "won"
                ? `最高分 ${bestScore} · 最少 ${best.guesses ?? history.length} 次`
                : `最高分 ${bestScore} · 再来一局试试更少的次数`}
            </p>
            <div className="lp-overlay-actions">
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                onClick={startRound}
              >
                再来一局
              </button>
              <button
                type="button"
                className="lp-btn"
                onClick={() => setResultOpen(false)}
              >
                看看记录
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
