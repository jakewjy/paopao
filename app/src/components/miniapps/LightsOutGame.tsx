import { useCallback, useEffect, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./tablepuzzle.css";

type Phase = "idle" | "playing" | "won";

const SIZE = 5;
const CELLS = SIZE * SIZE;
const BEST_KEY = "paopao:tablepuzzle:lightsout:best";

function pressAt(board: boolean[], index: number): void {
  const row = Math.floor(index / SIZE);
  const col = index % SIZE;
  const targets: Array<[number, number]> = [
    [row, col],
    [row - 1, col],
    [row + 1, col],
    [row, col - 1],
    [row, col + 1],
  ];
  for (const [targetRow, targetCol] of targets) {
    if (
      targetRow >= 0 &&
      targetRow < SIZE &&
      targetCol >= 0 &&
      targetCol < SIZE
    ) {
      const target = targetRow * SIZE + targetCol;
      board[target] = !board[target];
    }
  }
}

/**
 * 经典 5×5 熄灯解法：枚举第一行的 32 种按法，
 * 之后每一行都补按上一行还亮着的格，最后检查末行是否全灭。
 */
function solveLights(lights: readonly boolean[]): number[] | null {
  for (let firstRowMask = 0; firstRowMask < 32; firstRowMask += 1) {
    const board = lights.slice();
    const presses: number[] = [];
    for (let col = 0; col < SIZE; col += 1) {
      if ((firstRowMask & (1 << col)) !== 0) {
        const index = col;
        pressAt(board, index);
        presses.push(index);
      }
    }
    for (let row = 1; row < SIZE; row += 1) {
      for (let col = 0; col < SIZE; col += 1) {
        if (board[(row - 1) * SIZE + col]) {
          const index = row * SIZE + col;
          pressAt(board, index);
          presses.push(index);
        }
      }
    }
    if (board.slice((SIZE - 1) * SIZE).every((light) => !light)) {
      return presses;
    }
  }
  return null;
}

/**
 * 从「全亮」出发随机翻几格反推出局面。
 * 全亮本身可以由「每格都按一次」得到，所以从它再加任意翻牌操作，
 * 结果一定落在可解空间内；这里仍用求解器复核。
 */
function createPuzzle(): boolean[] {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const board = new Array<boolean>(CELLS).fill(true);
    const pressCount = 6 + Math.floor(Math.random() * 7);
    for (let step = 0; step < pressCount; step += 1) {
      pressAt(board, Math.floor(Math.random() * CELLS));
    }
    const onCount = board.filter(Boolean).length;
    if (onCount === 0) continue;
    if (solveLights(board) !== null) return board;
  }

  // 兜底：从全灭反向构造一个必可解局面。
  const fallback = new Array<boolean>(CELLS).fill(false);
  pressAt(fallback, 12);
  pressAt(fallback, 6);
  return fallback;
}

function readBestMoves(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
  } catch {
    return null;
  }
}

function writeBestMoves(moves: number): void {
  try {
    window.localStorage.setItem(BEST_KEY, String(Math.max(1, Math.floor(moves))));
  } catch {
    // 私密模式或存储受限时，最佳步数只在当前会话有效。
  }
}

export function LightsOutGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [lights, setLights] = useState<boolean[]>(() => createPuzzle());
  const [phase, setPhase] = useState<Phase>("idle");
  const [moves, setMoves] = useState(0);
  const [hints, setHints] = useState(0);
  const [hintIndex, setHintIndex] = useState<number | null>(null);
  const [bestMoves, setBestMoves] = useState<number | null>(() => readBestMoves());
  const [elapsed, setElapsed] = useState(0);
  const [finalElapsed, setFinalElapsed] = useState(0);
  const [feedback, setFeedback] = useState(
    "开始后，点亮的灯会翻开自己与上下左右相邻的灯。",
  );

  const phaseRef = useRef<Phase>(phase);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const hintsRef = useRef(hints);
  const hintTimerRef = useRef<number | null>(null);

  phaseRef.current = phase;
  hintsRef.current = hints;

  const clearHintTimer = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  }, []);

  const newGame = useCallback(() => {
    clearHintTimer();
    setLights(createPuzzle());
    setMoves(0);
    setHints(0);
    setHintIndex(null);
    setElapsed(0);
    setFinalElapsed(0);
    setFeedback("点击任意灯格，让所有灯都熄灭。");
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    phaseRef.current = "playing";
    setPhase("playing");
  }, [clearHintTimer]);

  const beginGame = useCallback(() => {
    if (phaseRef.current !== "idle") return;
    startedAtRef.current = Date.now();
    setElapsed(0);
    setFinalElapsed(0);
    setFeedback("点击任意灯格，让所有灯都熄灭。");
    phaseRef.current = "playing";
    setPhase("playing");
  }, []);

  const finishGame = useCallback(
    (finalMoves: number) => {
      if (phaseRef.current === "won") return;
      const duration =
        startedAtRef.current === null
          ? elapsed
          : Math.max(1, Date.now() - startedAtRef.current);
      const finalHints = hintsRef.current;
      const variantId = variant || game.defaultVariant;

      phaseRef.current = "won";
      setPhase("won");
      setFinalElapsed(duration);
      setElapsed(duration);
      setHintIndex(null);
      setFeedback("所有灯都熄灭了。");

      const previous = readBestMoves();
      if (previous === null || finalMoves < previous) {
        writeBestMoves(finalMoves);
        setBestMoves(finalMoves);
      }

      if (reportedRef.current) return;
      reportedRef.current = true;
      onResult({
        gameId: game.id,
        variant: variantId,
        mode: "solo",
        result: "complete",
        score: 0,
        durationMs: duration,
        detail: `5×5 · ${finalMoves} 步 · 提示 ${finalHints} 次`,
      });
      onNotice(
        `熄灯完成！${finalMoves} 步 · ${formatClock(duration)}，已记入战绩`,
      );
    },
    [elapsed, game.defaultVariant, game.id, onNotice, onResult, variant],
  );

  const handleCell = useCallback(
    (index: number) => {
      if (phaseRef.current !== "playing") return;
      const next = lights.slice();
      pressAt(next, index);
      const nextMoves = moves + 1;
      setLights(next);
      setMoves(nextMoves);
      setHintIndex(null);
      clearHintTimer();
      if (next.every((light) => !light)) {
        finishGame(nextMoves);
      } else {
        setFeedback(
          `第 ${nextMoves} 步：自己与上下左右都翻转了。`,
        );
      }
    },
    [clearHintTimer, finishGame, lights, moves],
  );

  const handleHint = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const solution = solveLights(lights);
    if (!solution || solution.length === 0) {
      setFeedback("现在没有需要按的灯，试试其他格子或重开一局。");
      return;
    }
    const target = solution[0];
    setHints((current) => current + 1);
    setHintIndex(target);
    setFeedback(
      `提示：试试第 ${Math.floor(target / SIZE) + 1} 行第 ${
        (target % SIZE) + 1
      } 列。`,
    );
    clearHintTimer();
    hintTimerRef.current = window.setTimeout(() => {
      setHintIndex(null);
      hintTimerRef.current = null;
    }, 1900);
  }, [clearHintTimer, lights]);

  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      setElapsed(Math.max(0, Date.now() - startedAtRef.current));
    }, 500);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(
    () => () => {
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    },
    [],
  );

  const onCount = lights.filter(Boolean).length;
  const shownElapsed = phase === "won" ? finalElapsed : elapsed;
  const played = stat?.plays ?? 0;
  const variantStat = stat?.variants.find(
    (item) => item.variant === (variant || game.defaultVariant),
  );
  const serverBestTime = variantStat?.bestDurationMs ?? stat?.bestDurationMs ?? null;

  return (
    <div className="tp-game tp-lo-game" data-testid="lightsout-game">
      <div className="tp-toolbar">
        <div className="tp-toolbar-copy">
          <span className="tp-eyebrow">LIGHTS OUT · 5 × 5</span>
          <b className="tp-toolbar-title">点亮，然后全灭</b>
          <span className="tp-toolbar-sub">
            每次翻转自身与上下左右相邻的灯
          </span>
        </div>
        <div className="tp-actions">
          <button
            type="button"
            className="tp-btn"
            data-testid="lightsout-hint"
            onClick={handleHint}
            disabled={phase !== "playing"}
          >
            <Icon name="help" size={16} />
            提示
          </button>
          <button
            type="button"
            className="tp-btn tp-btn-strong"
            data-testid="lightsout-restart"
            onClick={newGame}
          >
            <Icon name="refresh" size={16} />
            重开
          </button>
        </div>
      </div>

      <div className="tp-hud tp-hud-four">
        <div className="tp-hud-item">
          <span className="tp-hud-label">步数</span>
          <b className="tp-hud-value" data-testid="lightsout-moves">
            {moves}
          </b>
        </div>
        <div className="tp-hud-item">
          <span className="tp-hud-label">点亮</span>
          <b className="tp-hud-value">{onCount}</b>
        </div>
        <div className="tp-hud-item">
          <span className="tp-hud-label">最少步</span>
          <b className="tp-hud-value">{bestMoves === null ? "—" : bestMoves}</b>
        </div>
        <div className="tp-hud-item">
          <span className="tp-hud-label">用时</span>
          <b className="tp-hud-value tp-mono">{formatClock(shownElapsed)}</b>
        </div>
      </div>

      <div className="tp-record">
        <span>
          本机最佳 <b>{bestMoves === null ? "—" : `${bestMoves} 步`}</b>
          <em className="tp-record-dot">·</em>
          目标：所有灯熄灭
        </span>
        <span>
          {played > 0
            ? `已玩 ${played} 局${
                serverBestTime !== null
                  ? ` · 最快 ${formatClock(serverBestTime)}`
                  : ""
              }`
            : "提示会高亮一步推荐按法"}
        </span>
      </div>

      <div className="tp-stage tp-lo-stage">
        <div className="tp-lo-panel">
          <div
            className="tp-lo-board"
            data-testid="lightsout-board"
            role="group"
            aria-label="5乘5熄灯棋盘"
          >
            {lights.map((on, index) => {
              const row = Math.floor(index / SIZE);
              const col = index % SIZE;
              return (
                <button
                  key={index}
                  type="button"
                  className={`tp-lo-cell${on ? " tp-is-on" : ""}${
                    hintIndex === index ? " tp-is-hint" : ""
                  }`}
                  aria-pressed={on}
                  aria-label={`第 ${row + 1} 行第 ${col + 1} 列，灯${
                    on ? "亮" : "灭"
                  }`}
                  onClick={() => handleCell(index)}
                  disabled={phase !== "playing"}
                >
                  <span className="tp-lo-cell-core" aria-hidden="true" />
                  <span className="tp-lo-cell-index" aria-hidden="true">
                    {index + 1}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="tp-lo-caption" aria-hidden="true">
            <span>
              <i className="tp-lo-caption-dot" />
              亮起 {onCount} / {CELLS}
            </span>
            <span>目标 · 全灭</span>
          </div>
        </div>

        <div className="tp-status" aria-live="polite">
          <span className="tp-status-glyph" aria-hidden="true">
            {onCount === 0 ? "✓" : "灯"}
          </span>
          <span>{feedback}</span>
        </div>

        {phase === "idle" ? (
          <div className="tp-overlay" role="dialog" aria-label="开始熄灯游戏">
            <div className="tp-overlay-card">
              <span className="tp-overlay-kicker">TURN THEM ALL OFF</span>
              <span className="tp-win-badge" aria-hidden="true">
                <Icon name="sun" size={26} />
              </span>
              <h3 className="tp-overlay-title">把灯全部熄灭</h3>
              <p className="tp-overlay-text">
                点击一格会翻转它和上下左右的灯。灯光从全亮反推生成，每一局保证有解。
              </p>
              <ul className="tp-rules">
                <li>点亮数量归零即完成，步数越少越厉害。</li>
                <li>卡住时点「提示」，会高亮一个推荐按法。</li>
                <li>重开会生成一张新的可解局面。</li>
              </ul>
              <div className="tp-overlay-actions">
                <button
                  type="button"
                  className="tp-btn tp-btn-primary"
                  onClick={beginGame}
                  autoFocus
                >
                  开始游戏
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {phase === "won" ? (
          <div
            className="tp-overlay"
            data-testid="lightsout-win"
            role="dialog"
            aria-label="熄灯完成"
          >
            <div className="tp-overlay-card">
              <span className="tp-overlay-kicker">ALL LIGHTS OUT</span>
              <span className="tp-win-badge" aria-hidden="true">
                <Icon name="trophy" size={28} />
              </span>
              <h3 className="tp-overlay-title">全灭了</h3>
              <p className="tp-overlay-text">
                5×5 的灯阵熄灭了，这一局已经记入战绩。
              </p>
              <div className="tp-overlay-stats">
                <span>
                  <small>步数</small>
                  <b>{moves}</b>
                </span>
                <span>
                  <small>用时</small>
                  <b className="tp-mono">{formatClock(finalElapsed)}</b>
                </span>
                <span>
                  <small>提示</small>
                  <b>{hints}</b>
                </span>
              </div>
              <p className="tp-overlay-foot">
                本机最佳{" "}
                <b>{bestMoves === null ? "—" : `${bestMoves} 步`}</b>
              </p>
              <div className="tp-overlay-actions">
                <button
                  type="button"
                  className="tp-btn tp-btn-primary"
                  onClick={newGame}
                  autoFocus
                >
                  <Icon name="refresh" size={16} />
                  再来一局
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <p className="tp-foot-note">
        键盘 Tab 聚焦灯格后按回车，也能完成一次翻转。
      </p>
    </div>
  );
}
