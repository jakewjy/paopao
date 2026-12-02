import { useCallback, useEffect, useRef, useState } from "react";
import {
  MEMORY_LEVELS,
  formatClock,
  type MemoryLevel,
} from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import { Icon } from "../Icon.tsx";

type Card = {
  id: number;
  emoji: string;
  matched: boolean;
  flipped: boolean;
};

type Phase = "idle" | "playing" | "won";

const EMOJIS = [
  "🫧",
  "🌙",
  "🍓",
  "🐚",
  "☕️",
  "🌵",
  "🎧",
  "🪐",
  "🦋",
  "🍋",
  "🎈",
  "🐳",
  "🍀",
  "🧩",
  "🎲",
  "🌻",
  "🍒",
  "🪁",
];

function shuffle<T>(items: T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}

function buildDeck(level: MemoryLevel): Card[] {
  const chosen = shuffle(EMOJIS).slice(0, level.pairs);
  const cards = chosen.flatMap((emoji, index) => [
    { id: index * 2, emoji, matched: false, flipped: false },
    { id: index * 2 + 1, emoji, matched: false, flipped: false },
  ]);
  return shuffle(cards);
}

function scoreOf(level: MemoryLevel, moves: number, durationMs: number): number {
  const seconds = Math.floor(durationMs / 1000);
  return Math.max(
    0,
    level.pairs * 1200 - Math.max(0, moves - level.pairs) * 25 - seconds * 4,
  );
}

export function MemoryGame({
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const level = MEMORY_LEVELS.find((item) => item.id === variant) ?? MEMORY_LEVELS[1];
  const [deck, setDeck] = useState<Card[]>(() => buildDeck(level));
  const [phase, setPhase] = useState<Phase>("idle");
  const [moves, setMoves] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [seed, setSeed] = useState(0);

  const firstRef = useRef<number | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const flipTimers = useRef<number[]>([]);
  const deckRef = useRef(deck);
  const movesRef = useRef(moves);
  const elapsedRef = useRef(elapsed);

  deckRef.current = deck;
  movesRef.current = moves;
  elapsedRef.current = elapsed;

  const reset = useCallback(() => {
    for (const timer of flipTimers.current) window.clearTimeout(timer);
    flipTimers.current = [];
    setDeck(buildDeck(level));
    setPhase("idle");
    setMoves(0);
    setElapsed(0);
    setBusy(false);
    setSeed((previous) => previous + 1);
    firstRef.current = null;
    startedAtRef.current = null;
    reportedRef.current = false;
  }, [level]);

  useEffect(() => {
    reset();
    return () => {
      for (const timer of flipTimers.current) window.clearTimeout(timer);
    };
  }, [level.id, reset]);

  useEffect(() => {
    if (phase !== "playing" || startedAtRef.current === null) return;
    const timer = window.setInterval(() => {
      setElapsed(Date.now() - (startedAtRef.current ?? Date.now()));
    }, 300);
    timerRef.current = timer;
    return () => {
      window.clearInterval(timer);
      if (timerRef.current === timer) timerRef.current = null;
    };
  }, [phase]);

  const finish = useCallback(
    (finalMoves: number) => {
      const startedAt = startedAtRef.current;
      const duration = startedAt ? Date.now() - startedAt : elapsedRef.current;
      const score = scoreOf(level, finalMoves, duration);
      setPhase("won");
      setElapsed(duration);
      if (!reportedRef.current) {
        reportedRef.current = true;
        onResult({
          gameId: game.id,
          variant: level.id,
          mode: "solo",
          result: "complete",
          score,
          durationMs: duration,
          detail: `${finalMoves} 步`,
        });
        onNotice(
          `翻牌完成：${formatClock(duration)} · ${finalMoves} 步 · ${score} 分`,
        );
      }
    },
    [game.id, level, onNotice, onResult],
  );

  const flip = (index: number) => {
    if (phase === "won" || busy) return;
    const card = deck[index];
    if (!card || card.flipped || card.matched) return;

    if (phase === "idle") {
      startedAtRef.current = Date.now();
      setPhase("playing");
    }

    const next = deck.map((item, position) =>
      position === index ? { ...item, flipped: true } : item,
    );
    const previousFirst = firstRef.current;
    if (previousFirst === null) {
      firstRef.current = index;
      setDeck(next);
      return;
    }

    const nextMoves = moves + 1;
    setMoves(nextMoves);
    setDeck(next);
    const firstCard = next[previousFirst];
    const secondCard = next[index];

    if (firstCard.emoji === secondCard.emoji) {
      setBusy(true);
      const allMatched = deck.every(
        (item, position) =>
          item.matched || position === previousFirst || position === index,
      );
      const timer = window.setTimeout(() => {
        setDeck((current) =>
          current.map((item, position) =>
            position === previousFirst || position === index
              ? { ...item, matched: true }
              : item,
          ),
        );
        firstRef.current = null;
        setBusy(false);
        if (allMatched) finish(nextMoves);
      }, 360);
      flipTimers.current.push(timer);
      return;
    }

    setBusy(true);
    const timer = window.setTimeout(() => {
      setDeck((current) =>
        current.map((item, position) =>
          position === previousFirst || position === index
            ? { ...item, flipped: false }
            : item,
        ),
      );
      firstRef.current = null;
      setBusy(false);
    }, 760);
    flipTimers.current.push(timer);
  };

  const variantStat = stat?.variants.find((item) => item.variant === level.id);
  const best = variantStat?.bestScore ?? 0;
  const currentScore = scoreOf(level, moves, elapsed);
  const matchedPairs = deck.filter((card) => card.matched).length / 2;

  return (
    <div className="memory-game" data-testid="memory-game">
      <div className="mini-game-toolbar">
        <div className="segmented mini-segmented" role="tablist" aria-label="翻牌难度">
          {MEMORY_LEVELS.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={item.id === level.id}
              className={`segmented-item${item.id === level.id ? " active" : ""}`}
              onClick={() => {
                if (item.id === level.id) return;
                onVariantChange(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button className="ghost-btn small" onClick={reset}>
          <Icon name="refresh" size={14} />
          重新洗牌
        </button>
      </div>

      <div className="memory-hud">
        <span>
          <small>步数</small>
          <b>{moves}</b>
        </span>
        <span>
          <small>配对</small>
          <b>
            {matchedPairs}/{level.pairs}
          </b>
        </span>
        <span>
          <small>用时</small>
          <b>{formatClock(elapsed)}</b>
        </span>
        <span>
          <small>最高分</small>
          <b>{Math.max(best, currentScore)}</b>
        </span>
      </div>

      <div
        className="memory-board"
        style={{
          gridTemplateColumns: `repeat(${level.cols}, minmax(0, 1fr))`,
          ["--memory-cols" as string]: level.cols,
        }}
        role="grid"
        aria-label="记忆翻牌棋盘"
      >
        {deck.map((card, index) => {
          const open = card.flipped || card.matched;
          return (
            <button
              key={`${seed}-${card.id}`}
              className={`memory-card${open ? " open" : ""}${
                card.matched ? " matched" : ""
              }`}
              onClick={() => flip(index)}
              aria-label={
                card.matched
                  ? `已配对的 ${card.emoji}`
                  : open
                    ? `翻开的 ${card.emoji}`
                    : "未翻开的卡片"
              }
              disabled={phase === "won" || card.matched}
            >
              <span className="memory-card-inner">
                <span className="memory-card-face back" aria-hidden="true">
                  <i>?</i>
                </span>
                <span className="memory-card-face front" aria-hidden="true">
                  {card.emoji}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <p className="memory-foot">
        <Icon name="help" size={13} />
        {phase === "won"
          ? `全部配对完成，${moves} 步，${currentScore} 分。`
          : "每次翻开两张，图案相同就配对成功；步数越少、用时越短，分数越高。"}
      </p>

      {phase === "won" ? (
        <div className="memory-result" role="status">
          <span className="memory-result-icon">🎉</span>
          <div>
            <b>全部配对了</b>
            <small>
              {formatClock(elapsed)} · {moves} 步 · {currentScore} 分
            </small>
          </div>
          <button className="ghost-btn small" onClick={reset}>
            再来一局
          </button>
        </div>
      ) : null}
    </div>
  );
}
