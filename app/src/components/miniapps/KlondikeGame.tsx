import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import "./solitaire.css";

/* ------------------------------------------------------------------ */
/* 牌 / 规则                                                            */
/* ------------------------------------------------------------------ */

type Suit = "S" | "H" | "D" | "C";

type Card = {
  id: string;
  suit: Suit;
  rank: number;
  faceUp: boolean;
};

type KlondikeState = {
  stock: Card[];
  waste: Card[];
  foundations: Card[][];
  tableau: Card[][];
};

type DrawMode = "draw1" | "draw3";

type Phase = "ready" | "playing" | "won";

type Selection =
  | { zone: "waste" }
  | { zone: "tableau"; column: number; index: number }
  | { zone: "foundation"; pile: number };

type Target =
  | { zone: "tableau"; column: number }
  | { zone: "foundation"; pile: number };

type Snapshot = { game: KlondikeState; moves: number };

type Best = { bestTimeMs: number | null; bestMoves: number | null };

const SUITS: readonly Suit[] = ["S", "H", "D", "C"];
const SUIT_SYMBOL: Record<Suit, string> = {
  S: "♠",
  H: "♥",
  D: "♦",
  C: "♣",
};
const SUIT_NAME: Record<Suit, string> = {
  S: "黑桃",
  H: "红桃",
  D: "方块",
  C: "梅花",
};
const FOUNDATION_SUITS: readonly Suit[] = SUITS;

const DRAW_OPTIONS: ReadonlyArray<{ id: DrawMode; label: string }> = [
  { id: "draw1", label: "抽 1 张" },
  { id: "draw3", label: "抽 3 张" },
];

const EMPTY_BEST: Best = { bestTimeMs: null, bestMoves: null };

const DEFAULT_HINT =
  "点选一张牌或一组红黑交替 / 同花色降序牌，再点目标列；也可以直接拖动。第一次操作开始计时。";

function normalizeDrawVariant(value: string): DrawMode {
  return value === "draw1" || value === "1" || value === "one" || value === "easy"
    ? "draw1"
    : "draw3";
}

function drawCountOf(mode: DrawMode): number {
  return mode === "draw1" ? 1 : 3;
}

function rankLabel(rank: number): string {
  if (rank === 1) return "A";
  if (rank === 11) return "J";
  if (rank === 12) return "Q";
  if (rank === 13) return "K";
  return String(rank);
}

function isRed(suit: Suit): boolean {
  return suit === "H" || suit === "D";
}

function sameColor(a: Card, b: Card): boolean {
  return isRed(a.suit) === isRed(b.suit);
}

function cardLabel(card: Card): string {
  return `${SUIT_NAME[card.suit]}${rankLabel(card.rank)}`;
}

function shuffle<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    const current = copy[index];
    copy[index] = copy[other];
    copy[other] = current;
  }
  return copy;
}

function makeDeck(): Card[] {
  const deck: Card[] = [];
  let serial = 0;
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 13; rank += 1) {
      deck.push({ id: `${suit}${rank}-${serial}`, suit, rank, faceUp: false });
      serial += 1;
    }
  }
  return deck;
}

function dealKlondike(): KlondikeState {
  const deck = shuffle(makeDeck());
  const tableau: Card[][] = Array.from({ length: 7 }, () => []);
  let cursor = 0;
  for (let column = 0; column < 7; column += 1) {
    for (let row = 0; row <= column; row += 1) {
      const card = deck[cursor];
      cursor += 1;
      if (!card) continue;
      tableau[column].push({ ...card, faceUp: row === column });
    }
  }
  return {
    stock: deck.slice(cursor).map((card) => ({ ...card, faceUp: false })),
    waste: [],
    foundations: Array.from({ length: 4 }, () => []),
    tableau,
  };
}

function isWon(game: KlondikeState): boolean {
  return game.foundations.every((pile) => pile.length === 13);
}

/**
 * 一组牌是否能一起移动：全部翻开、点数递减，并且相邻两张
 * 红黑交替或同花色。后者是需求里明确要求的同花色降序序列，
 * 前者保留标准 Klondike 的打法，两种都允许。
 */
function isMovableRun(cards: readonly Card[]): boolean {
  if (!cards.length || !cards[0].faceUp) return false;
  for (let index = 0; index < cards.length - 1; index += 1) {
    const upper = cards[index];
    const lower = cards[index + 1];
    if (!upper || !lower || !lower.faceUp) return false;
    if (upper.rank !== lower.rank + 1) return false;
    if (sameColor(upper, lower) && upper.suit !== lower.suit) return false;
  }
  return true;
}

function selectionCards(
  game: KlondikeState,
  selection: Selection,
): Card[] | null {
  if (selection.zone === "waste") {
    const top = game.waste[game.waste.length - 1];
    return top ? [top] : null;
  }
  if (selection.zone === "foundation") {
    const pile = game.foundations[selection.pile];
    const top = pile ? pile[pile.length - 1] : undefined;
    return top ? [top] : null;
  }
  const column = game.tableau[selection.column];
  if (!column || selection.index < 0 || selection.index >= column.length) {
    return null;
  }
  const cards = column.slice(selection.index);
  return isMovableRun(cards) ? cards : null;
}

function canDropOnTableau(
  game: KlondikeState,
  cards: readonly Card[],
  columnIndex: number,
): boolean {
  const first = cards[0];
  const column = game.tableau[columnIndex];
  if (!first || !column) return false;
  const top = column[column.length - 1];
  if (!top) return first.rank === 13;
  if (!top.faceUp) return false;
  return (
    top.rank === first.rank + 1 &&
    (!sameColor(top, first) || top.suit === first.suit)
  );
}

function canDropOnFoundation(
  game: KlondikeState,
  cards: readonly Card[],
  pileIndex: number,
): boolean {
  const card = cards[0];
  const pile = game.foundations[pileIndex];
  if (!card || cards.length !== 1 || !pile) return false;
  return card.suit === FOUNDATION_SUITS[pileIndex] && card.rank === pile.length + 1;
}

/** 应用一步移动；不合法时返回 null。 */
function moveSelection(
  game: KlondikeState,
  selection: Selection,
  target: Target,
): KlondikeState | null {
  const cards = selectionCards(game, selection);
  if (!cards) return null;
  if (target.zone === "tableau") {
    if (!canDropOnTableau(game, cards, target.column)) return null;
  } else if (!canDropOnFoundation(game, cards, target.pile)) {
    return null;
  }

  const next: KlondikeState = {
    stock: game.stock,
    waste: game.waste.slice(),
    foundations: game.foundations.map((pile) => pile.slice()),
    tableau: game.tableau.map((column) => column.slice()),
  };

  if (selection.zone === "waste") {
    next.waste = game.waste.slice(0, -1);
  } else if (selection.zone === "foundation") {
    next.foundations[selection.pile] = game.foundations[
      selection.pile
    ].slice(0, -1);
  } else {
    const source = next.tableau[selection.column];
    source.splice(selection.index);
    const exposed = source[source.length - 1];
    if (exposed && !exposed.faceUp) {
      source[source.length - 1] = { ...exposed, faceUp: true };
    }
  }

  if (target.zone === "tableau") {
    next.tableau[target.column] = [
      ...next.tableau[target.column],
      ...cards,
    ];
  } else {
    next.foundations[target.pile] = [
      ...next.foundations[target.pile],
      ...cards,
    ];
  }

  return next;
}

function drawFromStock(game: KlondikeState, count: number): KlondikeState | null {
  if (game.stock.length > 0) {
    const take = Math.min(count, game.stock.length);
    const drawn = game.stock
      .slice(-take)
      .reverse()
      .map((card) => ({ ...card, faceUp: true }));
    return {
      stock: game.stock.slice(0, -take),
      waste: [...game.waste, ...drawn],
      foundations: game.foundations,
      tableau: game.tableau,
    };
  }
  if (game.waste.length > 0) {
    return {
      stock: game.waste
        .slice()
        .reverse()
        .map((card) => ({ ...card, faceUp: false })),
      waste: [],
      foundations: game.foundations,
      tableau: game.tableau,
    };
  }
  return null;
}

function pickMin(current: number | null, candidate: number): number {
  if (current === null) return candidate;
  return Math.min(current, candidate);
}

function minOptional(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

function readBest(key: string): Best {
  if (typeof window === "undefined") return EMPTY_BEST;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return EMPTY_BEST;
    const data = JSON.parse(raw) as Partial<Best> | null;
    const time =
      typeof data?.bestTimeMs === "number" && Number.isFinite(data.bestTimeMs)
        ? Math.max(0, data.bestTimeMs)
        : null;
    const moves =
      typeof data?.bestMoves === "number" && Number.isFinite(data.bestMoves)
        ? Math.max(0, Math.floor(data.bestMoves))
        : null;
    return { bestTimeMs: time, bestMoves: moves };
  } catch {
    return EMPTY_BEST;
  }
}

function saveBest(key: string, durationMs: number, moves: number): Best {
  const current = readBest(key);
  const next: Best = {
    bestTimeMs: pickMin(current.bestTimeMs, Math.max(0, durationMs)),
    bestMoves: pickMin(current.bestMoves, Math.max(0, moves)),
  };
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* 隐私模式下 localStorage 可能不可用，不影响这一局。 */
  }
  return next;
}

function sameSelection(a: Selection | null, b: Selection | null): boolean {
  if (!a || !b) return false;
  if (a.zone !== b.zone) return false;
  if (a.zone === "waste" && b.zone === "waste") return true;
  if (a.zone === "foundation" && b.zone === "foundation") {
    return a.pile === b.pile;
  }
  if (a.zone === "tableau" && b.zone === "tableau") {
    return a.column === b.column && a.index === b.index;
  }
  return false;
}

function targetKey(target: Target): string {
  return target.zone === "tableau" ? `t-${target.column}` : `f-${target.pile}`;
}

/* ------------------------------------------------------------------ */
/* 通用牌面                                                             */
/* ------------------------------------------------------------------ */

function PlayingCard({
  card,
  selected = false,
  draggable = false,
  onActivate,
  onDragStart,
  onDragEnd,
  className = "",
}: {
  card: Card;
  selected?: boolean;
  draggable?: boolean;
  onActivate?: () => void;
  onDragStart?: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  className?: string;
}) {
  const label = card.faceUp ? cardLabel(card) : "背面朝上的牌";
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!onActivate) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate();
    }
  };

  return (
    <div
      className={`sol-card${
        card.faceUp
          ? isRed(card.suit)
            ? " sol-red"
            : " sol-black"
          : " sol-down"
      }${selected ? " sol-selected" : ""}${className ? ` ${className}` : ""}`}
      role={onActivate ? "button" : "img"}
      tabIndex={onActivate ? 0 : undefined}
      aria-label={label}
      aria-pressed={onActivate ? selected : undefined}
      data-suit={card.suit}
      data-rank={card.rank}
      draggable={draggable}
      onClick={
        onActivate
          ? (event) => {
              event.stopPropagation();
              onActivate();
            }
          : undefined
      }
      onKeyDown={handleKeyDown}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      {card.faceUp ? (
        <>
          <span className="sol-card-corner">
            <span className="sol-card-rank">{rankLabel(card.rank)}</span>
            <span className="sol-card-suit">{SUIT_SYMBOL[card.suit]}</span>
          </span>
          <span className="sol-card-center" aria-hidden="true">
            {SUIT_SYMBOL[card.suit]}
          </span>
        </>
      ) : (
        <span className="sol-card-back" aria-hidden="true" />
      )}
    </div>
  );
}

function KeyHint({ text }: { text: string }) {
  return (
    <>
      <span className="sol-hint-dot" aria-hidden="true" />
      <span>{text}</span>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 游戏                                                                 */
/* ------------------------------------------------------------------ */

export function KlondikeGame({
  me,
  game,
  variant,
  stat,
  onVariantChange,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [drawMode, setDrawMode] = useState<DrawMode>(() =>
    normalizeDrawVariant(variant),
  );
  const [board, setBoard] = useState<KlondikeState>(() => dealKlondike());
  const [moves, setMoves] = useState(0);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [dragSource, setDragSource] = useState<Selection | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState(DEFAULT_HINT);
  const [best, setBest] = useState<Best>(EMPTY_BEST);

  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const propVariantRef = useRef(variant);

  const storageKey = `bubble.solitaire.v1:${game.id}:${drawMode}:${me.id}`;
  const drawCount = drawCountOf(drawMode);

  const variantStat =
    stat?.variants.find((item) => item.variant === drawMode) ?? null;
  const recordStat = variantStat ?? stat;
  const statBestTime =
    variantStat?.bestDurationMs && variantStat.bestDurationMs > 0
      ? variantStat.bestDurationMs
      : null;
  const displayBestTime = minOptional(best.bestTimeMs, statBestTime);
  const statBestMoves =
    variantStat?.bestScore && variantStat.bestScore > 0
      ? variantStat.bestScore
      : null;
  const displayBestMoves = minOptional(best.bestMoves, statBestMoves);

  useEffect(() => {
    setBest(readBest(storageKey));
  }, [storageKey]);

  useEffect(() => {
    if (phase !== "playing") return;
    const tick = () => {
      const startedAt = startedAtRef.current;
      if (startedAt !== null) setElapsed(Math.max(0, Date.now() - startedAt));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (propVariantRef.current === variant) return;
    propVariantRef.current = variant;
    const nextMode = normalizeDrawVariant(variant);
    if (nextMode === drawMode) return;
    setDrawMode(nextMode);
    resetGame(nextMode, false);
    // 故意只跟随 variant 变化；内部分段按钮会同时更新本地模式。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant]);

  const resetGame = (nextMode: DrawMode = drawMode, changeMode = true) => {
    setBoard(dealKlondike());
    setMoves(0);
    setHistory([]);
    setSelection(null);
    setDragSource(null);
    setOverKey(null);
    setPhase("ready");
    setElapsed(0);
    startedAtRef.current = null;
    reportedRef.current = false;
    if (changeMode) setDrawMode(nextMode);
    setStatus(
      nextMode === "draw1"
        ? "抽 1 张 · 新的一局，第一次操作开始计时。"
        : "抽 3 张 · 新的一局，第一次操作开始计时。",
    );
  };

  const recordWin = (finalMoves: number) => {
    const startedAt = startedAtRef.current;
    const duration =
      startedAt === null
        ? elapsed
        : Math.max(0, Date.now() - startedAt);
    const nextBest = saveBest(storageKey, duration, finalMoves);
    setBest(nextBest);
    setPhase("won");
    setElapsed(duration);
    setSelection(null);
    setDragSource(null);
    setOverKey(null);
    setStatus("恭喜通关！");
    if (reportedRef.current) return;
    reportedRef.current = true;
    onResult({
      gameId: game.id,
      variant: drawMode,
      mode: "solo",
      result: "win",
      score: 0,
      durationMs: duration,
      detail: `抽 ${drawCount} 张 · ${finalMoves} 步`,
    });
    onNotice(`克朗代克通关：${formatClock(duration)} · ${finalMoves} 步`);
  };

  const commit = (next: KlondikeState, increment = 1) => {
    if (phase === "won") return;
    const nextMoves = moves + increment;
    setHistory((previous) => [
      ...previous.slice(-199),
      { game: board, moves },
    ]);
    setBoard(next);
    setMoves(nextMoves);
    setSelection(null);
    setDragSource(null);
    setOverKey(null);
    if (phase === "ready") {
      startedAtRef.current = Date.now();
      setPhase("playing");
    }
    if (isWon(next)) {
      recordWin(nextMoves);
    } else {
      setStatus("移动成功。继续选牌，或点「撤销」回退一步。");
    }
  };

  const selectIfPossible = (next: Selection): boolean => {
    const cards = selectionCards(board, next);
    if (!cards) {
      setStatus("这组牌不是红黑交替或同花色降序，不能一起移动。");
      return false;
    }
    setSelection(next);
    setStatus(
      `已选中 ${cardLabel(cards[0])}${
        cards.length > 1 ? ` 等 ${cards.length} 张` : ""
      }。点目标列 / Foundation，或直接拖动。`,
    );
    return true;
  };

  const performMove = (source: Selection, target: Target): boolean => {
    if (phase === "won") return false;
    const next = moveSelection(board, source, target);
    if (!next) return false;
    commit(next);
    return true;
  };

  const explainTableauTarget = (columnIndex: number) => {
    const column = board.tableau[columnIndex];
    const top = column?.[column.length - 1];
    if (!top) {
      setStatus("空列只能放 K。");
      return;
    }
    setStatus(
      "只能按点数递减叠放，并且红黑交替或同花色（例如红 Q 上放黑 J，或 ♠Q 上放 ♠J）。",
    );
  };

  const handleTableauCardClick = (column: number, index: number) => {
    if (phase === "won") return;
    const source: Selection = { zone: "tableau", column, index };
    if (sameSelection(selection, source)) {
      setSelection(null);
      setStatus("已取消选择。");
      return;
    }
    if (selection) {
      if (performMove(selection, { zone: "tableau", column })) return;
      if (selectIfPossible(source)) return;
      explainTableauTarget(column);
      return;
    }
    selectIfPossible(source);
  };

  const handleTableauClick = (column: number) => {
    if (phase === "won") return;
    if (selection) {
      if (performMove(selection, { zone: "tableau", column })) return;
      explainTableauTarget(column);
      return;
    }
    setStatus("先点选一张牌，再点目标列；也可以直接拖动。");
  };

  const handleWasteClick = () => {
    if (phase === "won") return;
    const top = board.waste[board.waste.length - 1];
    if (!top) {
      setStatus("废牌堆还没有牌，先点牌堆抽牌。");
      return;
    }
    if (sameSelection(selection, { zone: "waste" })) {
      setSelection(null);
      setStatus("已取消选择。");
      return;
    }
    selectIfPossible({ zone: "waste" });
  };

  const handleFoundationClick = (pile: number) => {
    if (phase === "won") return;
    if (selection && sameSelection(selection, { zone: "foundation", pile })) {
      setSelection(null);
      setStatus("已取消选择。");
      return;
    }
    if (selection) {
      if (performMove(selection, { zone: "foundation", pile })) return;
      const top = board.foundations[pile]?.[
        (board.foundations[pile]?.length ?? 0) - 1
      ];
      if (top) {
        selectIfPossible({ zone: "foundation", pile });
        return;
      }
      setStatus("Foundation 只能按同花色从 A 到 K 顺序放。");
      return;
    }
    const current = board.foundations[pile] ?? [];
    const top = current[current.length - 1];
    if (top) {
      selectIfPossible({ zone: "foundation", pile });
    } else {
      setStatus("空 Foundation 只能先放 A。");
    }
  };

  const handleDraw = () => {
    if (phase === "won") return;
    const wasStockEmpty = board.stock.length === 0;
    const next = drawFromStock(board, drawCount);
    if (!next) {
      setStatus("牌堆和废牌堆都空了，没有牌可以抽了。");
      return;
    }
    commit(next);
    setStatus(
      wasStockEmpty
        ? "废牌堆已经翻回牌堆，继续抽牌。"
        : `已抽 ${Math.min(drawCount, board.stock.length)} 张牌。`,
    );
  };

  const handleUndo = () => {
    if (phase === "won" || history.length === 0) return;
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((items) => items.slice(0, -1));
    setBoard(previous.game);
    setMoves(previous.moves);
    setSelection(null);
    setDragSource(null);
    setOverKey(null);
    setStatus("已撤销上一步。");
  };

  const changeMode = (nextMode: DrawMode) => {
    if (nextMode === drawMode) return;
    onVariantChange(nextMode);
    resetGame(nextMode);
  };

  const activeSource = dragSource ?? selection;
  const activeCards = activeSource
    ? selectionCards(board, activeSource)
    : null;

  const canDropTarget = (target: Target): boolean => {
    if (!activeCards) return false;
    return target.zone === "tableau"
      ? canDropOnTableau(board, activeCards, target.column)
      : canDropOnFoundation(board, activeCards, target.pile);
  };

  const handleDragStart = (
    source: Selection,
    event: ReactDragEvent<HTMLDivElement>,
  ) => {
    if (!selectionCards(board, source)) {
      event.preventDefault();
      return;
    }
    try {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", "klondike-card");
    } catch {
      /* 某些浏览器禁止写 dataTransfer，不影响拖动。 */
    }
    setSelection(source);
    setDragSource(source);
    setOverKey(null);
  };

  const handleDragOver = (
    target: Target,
    event: ReactDragEvent<HTMLElement>,
  ) => {
    if (!canDropTarget(target)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const key = targetKey(target);
    if (overKey !== key) setOverKey(key);
  };

  const handleDrop = (target: Target, event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault();
    const source = dragSource;
    setOverKey(null);
    if (!source) return;
    performMove(source, target);
  };

  const handleDragEnd = () => {
    setDragSource(null);
    setOverKey(null);
  };

  const clearOver = (event: ReactDragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setOverKey(null);
    }
  };

  const isSelectedCard = (column: number, index: number): boolean =>
    selection?.zone === "tableau" &&
    selection.column === column &&
    index >= selection.index;

  const tableauDroppable = (column: number): boolean =>
    canDropTarget({ zone: "tableau", column });
  const foundationDroppable = (pile: number): boolean =>
    canDropTarget({ zone: "foundation", pile });

  return (
    <div className="sol-game sol-klondike-game" data-testid="klondike-game">
      <div className="sol-toolbar">
        <div className="sol-hud" role="group" aria-label="牌局信息">
          <span className="sol-hud-item">
            <small>用时</small>
            <b>{formatClock(elapsed)}</b>
          </span>
          <span className="sol-hud-item">
            <small>步数</small>
            <b>{moves}</b>
          </span>
          <span className="sol-hud-item sol-hud-mode">
            <small>抽牌模式</small>
            <b>{drawMode === "draw1" ? "抽 1 张" : "抽 3 张"}</b>
          </span>
        </div>
        <div className="sol-actions">
          <div className="sol-mode" role="group" aria-label="抽牌模式">
            {DRAW_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`sol-mode-btn${
                  option.id === drawMode ? " sol-active" : ""
                }`}
                aria-pressed={option.id === drawMode}
                onClick={() => changeMode(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="sol-btn"
            data-testid="klondike-undo"
            onClick={handleUndo}
            disabled={phase === "won" || history.length === 0}
          >
            撤销
          </button>
          <button
            type="button"
            className="sol-btn sol-btn-primary"
            data-testid="klondike-restart"
            onClick={() => resetGame()}
          >
            重开
          </button>
        </div>
      </div>

      <div className="sol-record">
        <span>
          最佳用时 <b>{displayBestTime !== null ? formatClock(displayBestTime) : "—"}</b>
        </span>
        <span>
          最少步数 <b>{displayBestMoves !== null ? `${displayBestMoves} 步` : "—"}</b>
        </span>
        <span>
          战绩{" "}
          <b>
            {recordStat ? `${recordStat.plays} 局 · ${recordStat.wins} 胜` : "暂无"}
          </b>
        </span>
      </div>

      <div className="sol-board" data-testid="klondike-board">
        <div className="sol-board-inner">
          <div className="sol-topline">
            <div className="sol-pile-group">
              <div
                className={`sol-slot sol-stock${
                  board.stock.length === 0 && board.waste.length > 0
                    ? " sol-stock-recycle"
                    : ""
                }`}
                data-testid="klondike-stock"
                role="button"
                tabIndex={0}
                aria-label={
                  board.stock.length > 0
                    ? `牌堆，剩余 ${board.stock.length} 张，点击抽牌`
                    : board.waste.length > 0
                      ? "牌堆已空，点击把废牌堆收回"
                      : "牌堆和废牌堆都空了"
                }
                onClick={handleDraw}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    handleDraw();
                  }
                }}
              >
                {board.stock.length > 0 ? (
                  <PlayingCard
                    card={{ ...board.stock[board.stock.length - 1]!, faceUp: false }}
                  />
                ) : (
                  <span className="sol-stock-empty-icon" aria-hidden="true">
                    ↻
                  </span>
                )}
                <span className="sol-stock-count">{board.stock.length}</span>
              </div>

              <div
                className={`sol-slot sol-waste${
                  board.waste.length === 0 ? " sol-slot-empty" : ""
                }`}
                aria-label="废牌堆"
              >
                {board.waste.length > 0 ? (
                  <PlayingCard
                    card={board.waste[board.waste.length - 1]!}
                    selected={selection?.zone === "waste"}
                    draggable
                    onActivate={handleWasteClick}
                    onDragStart={(event) =>
                      handleDragStart({ zone: "waste" }, event)
                    }
                    onDragEnd={handleDragEnd}
                  />
                ) : (
                  <span className="sol-slot-empty-text">废牌</span>
                )}
              </div>
            </div>

            <div
              className="sol-pile-group sol-foundations"
              data-testid="klondike-foundations"
            >
              {board.foundations.map((pile, pileIndex) => {
                const top = pile[pile.length - 1];
                const suit = FOUNDATION_SUITS[pileIndex];
                return (
                  <div
                    key={suit}
                    className={`sol-slot sol-foundation${
                      foundationDroppable(pileIndex) ? " sol-droppable" : ""
                    }${overKey === targetKey({ zone: "foundation", pile: pileIndex }) ? " sol-over" : ""}`}
                    aria-label={`${SUIT_NAME[suit]} Foundation`}
                    role={top ? undefined : "button"}
                    tabIndex={top ? undefined : 0}
                    onClick={() => handleFoundationClick(pileIndex)}
                    onKeyDown={(event) => {
                      if (
                        !top &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault();
                        handleFoundationClick(pileIndex);
                      }
                    }}
                    onDragOver={(event) =>
                      handleDragOver({ zone: "foundation", pile: pileIndex }, event)
                    }
                    onDragLeave={clearOver}
                    onDrop={(event) =>
                      handleDrop({ zone: "foundation", pile: pileIndex }, event)
                    }
                  >
                    {top ? (
                      <PlayingCard
                        card={top}
                        selected={
                          selection?.zone === "foundation" &&
                          selection.pile === pileIndex
                        }
                        draggable
                        onActivate={() => handleFoundationClick(pileIndex)}
                        onDragStart={(event) =>
                          handleDragStart(
                            { zone: "foundation", pile: pileIndex },
                            event,
                          )
                        }
                        onDragEnd={handleDragEnd}
                      />
                    ) : (
                      <span className="sol-foundation-empty" aria-hidden="true">
                        <span className="sol-slot-suit">{SUIT_SYMBOL[suit]}</span>
                        <span className="sol-slot-label">A</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="sol-tableau" data-testid="klondike-tableau">
            {board.tableau.map((column, columnIndex) => (
              <div
                key={`column-${columnIndex}`}
                className={`sol-column${
                  column.length === 0 ? " sol-empty" : ""
                }${tableauDroppable(columnIndex) ? " sol-droppable" : ""}${
                  overKey === targetKey({ zone: "tableau", column: columnIndex })
                    ? " sol-over"
                    : ""
                }`}
                onClick={() => handleTableauClick(columnIndex)}
                onDragOver={(event) =>
                  handleDragOver({ zone: "tableau", column: columnIndex }, event)
                }
                onDragLeave={clearOver}
                onDrop={(event) =>
                  handleDrop({ zone: "tableau", column: columnIndex }, event)
                }
              >
                <div className="sol-stack">
                  {column.map((card, cardIndex) => (
                    <PlayingCard
                      key={card.id}
                      card={card}
                      selected={isSelectedCard(columnIndex, cardIndex)}
                      draggable={
                        card.faceUp &&
                        isMovableRun(column.slice(cardIndex))
                      }
                      onActivate={
                        card.faceUp
                          ? () =>
                              handleTableauCardClick(columnIndex, cardIndex)
                          : undefined
                      }
                      onDragStart={(event) =>
                        handleDragStart(
                          {
                            zone: "tableau",
                            column: columnIndex,
                            index: cardIndex,
                          },
                          event,
                        )
                      }
                      onDragEnd={handleDragEnd}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="sol-hint" role="status" aria-live="polite">
        <KeyHint text={status} />
      </div>

      {phase === "won" ? (
        <div
          className="sol-win"
          data-testid="klondike-win"
          role="dialog"
          aria-modal="true"
          aria-labelledby="klondike-win-title"
        >
          <div className="sol-win-card">
            <div className="sol-win-badge" aria-hidden="true">
              🏆
            </div>
            <h2 id="klondike-win-title">恭喜通关！</h2>
            <p>
              克朗代克 · {drawMode === "draw1" ? "抽 1 张" : "抽 3 张"}
            </p>
            <div className="sol-win-stats">
              <div className="sol-win-stat">
                <small>用时</small>
                <b>{formatClock(elapsed)}</b>
              </div>
              <div className="sol-win-stat">
                <small>步数</small>
                <b>{moves}</b>
              </div>
              <div className="sol-win-stat">
                <small>最佳用时</small>
                <b>
                  {displayBestTime !== null ? formatClock(displayBestTime) : "—"}
                </b>
              </div>
            </div>
            <div className="sol-win-actions">
              <button
                type="button"
                className="sol-btn sol-btn-primary"
                data-testid="klondike-win-restart"
                autoFocus
                onClick={() => resetGame()}
              >
                再来一局
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
