import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./wordpuzzle.css";

type Phase = "idle" | "playing" | "won";
type ThemeId = "animals" | "fruits" | "countries" | "daily";

type WordTheme = {
  id: ThemeId;
  label: string;
  en: string;
  words: readonly string[];
};

type Cell = { row: number; col: number };

type PlacedWord = {
  word: string;
  start: Cell;
  end: Cell;
  cells: Cell[];
};

type Round = {
  themeId: ThemeId;
  grid: string[][];
  placed: PlacedWord[];
};

type BestEntry = { score: number; durationMs: number };
type BestMap = Partial<Record<ThemeId, BestEntry>>;

const SIZE = 10;
const WORDS_PER_ROUND = 8;
const BEST_KEY = "paopao:wordpuzzle:wordsearch:best";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** 八个方向：右、下、右下、左下、左、上、左上、右上。 */
const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, -1],
  [-1, 1],
];

/**
 * 四个内置主题词库，不联网、不读外部词典。
 * 单词全部大写且不超过 10 个字母，保证一定能放进 10 × 10 网格。
 */
const THEMES: readonly WordTheme[] = [
  {
    id: "animals",
    label: "动物",
    en: "ANIMALS",
    words: [
      "TIGER",
      "LION",
      "EAGLE",
      "PANDA",
      "HORSE",
      "SHARK",
      "WHALE",
      "ZEBRA",
      "KOALA",
      "OTTER",
      "RABBIT",
      "MONKEY",
      "TURTLE",
      "PARROT",
      "GIRAFFE",
      "DOLPHIN",
      "PENGUIN",
      "CHEETAH",
      "LEOPARD",
      "ELEPHANT",
      "SQUIRREL",
      "KANGAROO",
      "BUTTERFLY",
      "CROCODILE",
    ],
  },
  {
    id: "fruits",
    label: "水果",
    en: "FRUITS",
    words: [
      "APPLE",
      "MANGO",
      "GRAPE",
      "LEMON",
      "PEACH",
      "MELON",
      "BANANA",
      "ORANGE",
      "CHERRY",
      "PAPAYA",
      "COCONUT",
      "AVOCADO",
      "APRICOT",
      "KIWI",
      "PLUM",
      "PEAR",
      "LIME",
      "FIG",
      "BLUEBERRY",
      "RASPBERRY",
      "CRANBERRY",
      "PINEAPPLE",
      "WATERMELON",
      "STRAWBERRY",
    ],
  },
  {
    id: "countries",
    label: "国家",
    en: "COUNTRIES",
    words: [
      "CHINA",
      "JAPAN",
      "INDIA",
      "FRANCE",
      "BRAZIL",
      "CANADA",
      "MEXICO",
      "EGYPT",
      "SPAIN",
      "ITALY",
      "GERMANY",
      "NORWAY",
      "SWEDEN",
      "POLAND",
      "TURKEY",
      "GREECE",
      "PORTUGAL",
      "ARGENTINA",
      "AUSTRALIA",
      "INDONESIA",
      "SINGAPORE",
      "THAILAND",
      "VIETNAM",
      "MOROCCO",
    ],
  },
  {
    id: "daily",
    label: "日常",
    en: "EVERYDAY",
    words: [
      "TABLE",
      "CHAIR",
      "CLOCK",
      "PHONE",
      "LIGHT",
      "WATER",
      "HOUSE",
      "MUSIC",
      "SUGAR",
      "BREAD",
      "SPOON",
      "BRUSH",
      "TOWEL",
      "SHOES",
      "PENCIL",
      "WINDOW",
      "GARDEN",
      "KITCHEN",
      "MIRROR",
      "PILLOW",
      "BLANKET",
      "UMBRELLA",
      "TOOTHBRUSH",
      "TELEPHONE",
    ],
  },
];

function shuffle<T>(items: readonly T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [next[index], next[swap]] = [next[swap], next[index]];
  }
  return next;
}

function emptyGrid(): string[][] {
  return Array.from({ length: SIZE }, () =>
    Array.from({ length: SIZE }, () => ""),
  );
}

function randomLetter(): string {
  return ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
}

/** 试着把一个单词放进空位；重叠时允许字母相同。 */
function tryPlaceWord(grid: string[][], word: string): PlacedWord | null {
  for (let attempt = 0; attempt < 260; attempt += 1) {
    const [dr, dc] = DIRECTIONS[Math.floor(Math.random() * DIRECTIONS.length)];
    const row = Math.floor(Math.random() * SIZE);
    const col = Math.floor(Math.random() * SIZE);
    const endRow = row + dr * (word.length - 1);
    const endCol = col + dc * (word.length - 1);
    if (endRow < 0 || endRow >= SIZE || endCol < 0 || endCol >= SIZE) {
      continue;
    }
    const cells: Cell[] = [];
    let fits = true;
    for (let index = 0; index < word.length; index += 1) {
      const nextRow = row + dr * index;
      const nextCol = col + dc * index;
      const existing = grid[nextRow][nextCol];
      if (existing && existing !== word[index]) {
        fits = false;
        break;
      }
      cells.push({ row: nextRow, col: nextCol });
    }
    if (!fits) continue;
    for (let index = 0; index < cells.length; index += 1) {
      grid[cells[index].row][cells[index].col] = word[index];
    }
    return {
      word,
      start: cells[0],
      end: cells[cells.length - 1],
      cells,
    };
  }
  return null;
}

/** 每局挑 8 个词，优先把长词放进去；放不下的词直接跳过，不计入单词表。 */
function buildRound(theme: WordTheme): Round {
  let bestGrid = emptyGrid();
  let bestPlaced: PlacedWord[] = [];

  for (let attempt = 0; attempt < 48; attempt += 1) {
    const grid = emptyGrid();
    const placed: PlacedWord[] = [];
    const candidates = shuffle(theme.words)
      .slice(0, 11)
      .sort((left, right) => right.length - left.length);
    for (const word of candidates) {
      if (placed.length >= WORDS_PER_ROUND) break;
      const result = tryPlaceWord(grid, word);
      if (result) placed.push(result);
    }
    if (placed.length > bestPlaced.length) {
      bestGrid = grid;
      bestPlaced = placed;
    }
    if (placed.length >= WORDS_PER_ROUND) break;
  }

  const filled = bestGrid.map((row) =>
    row.map((letter) => letter || randomLetter()),
  );
  return { themeId: theme.id, grid: filled, placed: bestPlaced };
}

function isSameCell(left: Cell | null, right: Cell | null): boolean {
  return Boolean(
    left && right && left.row === right.row && left.col === right.col,
  );
}

/** 两点之间的直线路径；不在同一行 / 列 / 对角线时返回 null。 */
function lineBetween(start: Cell, end: Cell): Cell[] | null {
  const dr = end.row - start.row;
  const dc = end.col - start.col;
  if (dr === 0 && dc === 0) return [start];
  if (dr !== 0 && dc !== 0 && Math.abs(dr) !== Math.abs(dc)) return null;
  const steps = Math.max(Math.abs(dr), Math.abs(dc));
  const stepRow = dr / steps;
  const stepCol = dc / steps;
  return Array.from({ length: steps + 1 }, (_, index) => ({
    row: start.row + stepRow * index,
    col: start.col + stepCol * index,
  }));
}

function cellFromTarget(target: EventTarget | null): Cell | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest("[data-row][data-col]") as HTMLElement | null;
  if (!cell) return null;
  const row = Number(cell.dataset.row);
  const col = Number(cell.dataset.col);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  return { row, col };
}

function cellFromPoint(clientX: number, clientY: number): Cell | null {
  if (typeof document === "undefined") return null;
  return cellFromTarget(document.elementFromPoint(clientX, clientY));
}

function readBest(): BestMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    const result: BestMap = {};
    for (const theme of THEMES) {
      const value = parsed[theme.id];
      if (!value || typeof value !== "object") continue;
      const entry = value as { score?: unknown; durationMs?: unknown };
      const score =
        typeof entry.score === "number" && Number.isFinite(entry.score)
          ? Math.max(0, Math.round(entry.score))
          : 0;
      const durationMs =
        typeof entry.durationMs === "number" &&
        Number.isFinite(entry.durationMs) &&
        entry.durationMs > 0
          ? Math.round(entry.durationMs)
          : 0;
      if (score > 0 || durationMs > 0) result[theme.id] = { score, durationMs };
    }
    return result;
  } catch {
    return {};
  }
}

function writeBest(best: BestMap) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // 私密模式 / 存储被禁用时只保留当前会话里的最佳成绩。
  }
}

function minimumPositive(values: Array<number | null | undefined>): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      continue;
    }
    if (result === null || value < result) result = value;
  }
  return result;
}

function scoreOf(found: number, durationMs: number): number {
  const seconds = Math.floor(durationMs / 1000);
  return Math.max(100, found * 130 + 980 - seconds * 4);
}

export function WordSearchGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [themeIndex, setThemeIndex] = useState(0);
  const [round, setRound] = useState<Round>(() => buildRound(THEMES[0]));
  const [phase, setPhase] = useState<Phase>("idle");
  const [found, setFound] = useState<PlacedWord[]>([]);
  const [selection, setSelection] = useState<Cell[]>([]);
  const [message, setMessage] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [score, setScore] = useState(0);
  const [best, setBest] = useState<BestMap>(() => readBest());
  const [roundId, setRoundId] = useState(0);

  const theme = THEMES[themeIndex];
  const boardRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const dragStartRef = useRef<Cell | null>(null);
  const selectionRef = useRef<Cell[]>([]);
  const anchorRef = useRef<Cell | null>(null);
  const movedRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const foundRef = useRef<PlacedWord[]>([]);
  const phaseRef = useRef<Phase>("idle");
  const bestRef = useRef<BestMap>(best);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const invalidTimerRef = useRef<number | null>(null);

  foundRef.current = found;
  phaseRef.current = phase;
  bestRef.current = best;

  const variantStat =
    stat?.variants.find((item) => item.variant === variant) ?? stat;
  const localBest = best[theme.id];
  const bestScore = Math.max(
    variantStat?.bestScore ?? 0,
    localBest?.score ?? 0,
    score,
  );
  const bestTime = minimumPositive([
    variantStat?.bestDurationMs,
    localBest?.durationMs,
  ]);
  const displayDuration = phase === "won" ? finalDuration : elapsed;

  const foundWordSet = useMemo(
    () => new Set(found.map((entry) => entry.word)),
    [found],
  );
  const foundCells = useMemo(() => {
    const cells = new Set<string>();
    for (const entry of found) {
      for (const cell of entry.cells) cells.add(`${cell.row}-${cell.col}`);
    }
    return cells;
  }, [found]);

  const updateSelection = useCallback((path: Cell[]) => {
    selectionRef.current = path;
    setSelection(path);
  }, []);

  const updateAnchor = useCallback((cell: Cell | null) => {
    anchorRef.current = cell;
  }, []);

  const flashInvalid = useCallback(() => {
    setInvalid(true);
    if (invalidTimerRef.current !== null) {
      window.clearTimeout(invalidTimerRef.current);
    }
    invalidTimerRef.current = window.setTimeout(() => {
      invalidTimerRef.current = null;
      setInvalid(false);
    }, 420);
  }, []);

  useEffect(() => {
    return () => {
      if (invalidTimerRef.current !== null) {
        window.clearTimeout(invalidTimerRef.current);
        invalidTimerRef.current = null;
      }
    };
  }, []);

  const finish = useCallback(
    (nextFound: PlacedWord[], nextTheme: WordTheme) => {
      const startedAt = startedAtRef.current;
      const duration =
        startedAt === null ? 0 : Math.max(1, Date.now() - startedAt);
      const finalScore = scoreOf(nextFound.length, duration);

      phaseRef.current = "won";
      setPhase("won");
      setFinalDuration(duration);
      setElapsed(duration);
      setScore(finalScore);

      const previous = bestRef.current[nextTheme.id];
      const nextBest: BestMap = {
        ...bestRef.current,
        [nextTheme.id]: {
          score: Math.max(previous?.score ?? 0, finalScore),
          durationMs:
            previous?.durationMs && previous.durationMs > 0
              ? Math.min(previous.durationMs, duration)
              : duration,
        },
      };
      bestRef.current = nextBest;
      setBest(nextBest);
      writeBest(nextBest);

      if (reportedRef.current) return;
      reportedRef.current = true;
      onResult({
        gameId: game.id,
        variant: game.defaultVariant,
        mode: "solo",
        result: "win",
        score: finalScore,
        durationMs: duration,
        detail: `${nextTheme.label} · 找齐 ${nextFound.length} 个单词 · 用时 ${formatClock(duration)}`,
      });
      onNotice(
        `找齐了 ${nextTheme.label} 的 ${nextFound.length} 个单词 · ${formatClock(duration)} · ${finalScore} 分，已记入战绩`,
      );
    },
    [game.defaultVariant, game.id, onNotice, onResult],
  );

  const evaluateSelection = useCallback(
    (path: Cell[], currentTheme: WordTheme) => {
      if (path.length < 2) {
        setMessage("再点这个单词的最后一个字母，或按住拖动连词");
        return;
      }
      const text = path
        .map((cell) => round.grid[cell.row]?.[cell.col] ?? "")
        .join("");
      const reversed = text.split("").reverse().join("");
      const alreadyFound = round.placed.find(
        (entry) =>
          foundRef.current.some((item) => item.word === entry.word) &&
          (entry.word === text || entry.word === reversed),
      );
      if (alreadyFound) {
        setMessage(`${alreadyFound.word} 已经找到过了，换一个单词`);
        updateSelection([]);
        updateAnchor(null);
        return;
      }
      const match = round.placed.find(
        (entry) =>
          !foundRef.current.some((item) => item.word === entry.word) &&
          (entry.word === text || entry.word === reversed),
      );
      if (!match) {
        setMessage(`「${text}」不在本关单词里，换一条线试试`);
        flashInvalid();
        updateSelection([]);
        updateAnchor(null);
        return;
      }

      const nextFound = [...foundRef.current, match];
      foundRef.current = nextFound;
      setFound(nextFound);
      setMessage(
        nextFound.length === round.placed.length
          ? `全部找到！${currentTheme.label}词库通关`
          : `找到 ${match.word}！还剩 ${round.placed.length - nextFound.length} 个`,
      );
      updateSelection([]);
      updateAnchor(null);
      if (nextFound.length === round.placed.length) {
        finish(nextFound, currentTheme);
      }
    },
    [finish, flashInvalid, round.grid, round.placed, updateAnchor, updateSelection],
  );

  const handleTap = useCallback(
    (cell: Cell) => {
      const previousAnchor = anchorRef.current;
      if (isSameCell(previousAnchor, cell)) {
        updateAnchor(null);
        updateSelection([]);
        setMessage("");
        return;
      }
      if (previousAnchor) {
        const line = lineBetween(previousAnchor, cell);
        if (line && line.length > 1) {
          evaluateSelection(line, theme);
          return;
        }
      }
      updateAnchor(cell);
      updateSelection([cell]);
      setMessage("再点这个单词的最后一个字母，或按住拖动连词");
    },
    [evaluateSelection, theme, updateAnchor, updateSelection],
  );

  const beginRound = useCallback((nextIndex: number) => {
    const normalized =
      ((nextIndex % THEMES.length) + THEMES.length) % THEMES.length;
    const nextTheme = THEMES[normalized];
    const nextRound = buildRound(nextTheme);

    setThemeIndex(normalized);
    setRound(nextRound);
    setFound([]);
    foundRef.current = [];
    setSelection([]);
    selectionRef.current = [];
    anchorRef.current = null;
    setMessage("按住拖动连词，或先点开头再点结尾");
    setInvalid(false);
    setElapsed(0);
    setFinalDuration(0);
    setScore(0);
    phaseRef.current = "playing";
    setPhase("playing");
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    draggingRef.current = false;
    dragStartRef.current = null;
    movedRef.current = false;
    setRoundId((value) => value + 1);
  }, []);

  const restart = useCallback(() => {
    beginRound(themeIndex);
  }, [beginRound, themeIndex]);

  const nextTheme = useCallback(() => {
    beginRound(themeIndex + 1);
  }, [beginRound, themeIndex]);

  // 计时：只在 playing 阶段走，重开 / 通关时冻结。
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

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (phaseRef.current !== "playing") return;
    if (draggingRef.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const cell = cellFromTarget(event.target);
    if (!cell) return;
    event.preventDefault();
    const board = boardRef.current;
    if (board && typeof board.setPointerCapture === "function") {
      try {
        board.setPointerCapture(event.pointerId);
        pointerIdRef.current = event.pointerId;
      } catch {
        pointerIdRef.current = null;
      }
    }
    draggingRef.current = true;
    dragStartRef.current = cell;
    movedRef.current = false;
    updateSelection([cell]);
    setMessage("");
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const start = dragStartRef.current;
    if (!start) return;
    if (event.cancelable) event.preventDefault();
    const cell = cellFromPoint(event.clientX, event.clientY);
    if (!cell) return;
    const current = selectionRef.current;
    const last = current[current.length - 1];
    if (isSameCell(last, cell)) return;
    const path = lineBetween(start, cell);
    if (!path || path.length < 2) return;
    movedRef.current = true;
    updateSelection(path);
  };

  const releasePointer = () => {
    const board = boardRef.current;
    const pointerId = pointerIdRef.current;
    if (board && pointerId !== null) {
      try {
        if (
          typeof board.hasPointerCapture === "function" &&
          board.hasPointerCapture(pointerId)
        ) {
          board.releasePointerCapture(pointerId);
        }
      } catch {
        // 指针已经释放时忽略。
      }
    }
    pointerIdRef.current = null;
  };

  const handlePointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    releasePointer();
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) return;

    const path = selectionRef.current;
    if (movedRef.current && path.length > 1) {
      evaluateSelection(path, theme);
      return;
    }
    handleTap(start);
  };

  const handlePointerCancel = () => {
    draggingRef.current = false;
    dragStartRef.current = null;
    movedRef.current = false;
    releasePointer();
    updateSelection([]);
    updateAnchor(null);
  };

  // 真实指针点击已经由 pointerup 处理，这里只给 element.click() 这类
  // 没有指针事件的自动化 / 键盘点击兜底（detail 为 0）。
  const handleBoardClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (phaseRef.current !== "playing") return;
    if (event.detail > 0) return;
    const cell = cellFromTarget(event.target);
    if (!cell) return;
    handleTap(cell);
  };

  // 鼠标点击空白区域时不要留下系统选区。
  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
  };

  const boardCells = useMemo(() => {
    const cells: Array<Cell & { letter: string }> = [];
    for (let row = 0; row < SIZE; row += 1) {
      for (let col = 0; col < SIZE; col += 1) {
        cells.push({ row, col, letter: round.grid[row][col] });
      }
    }
    return cells;
  }, [round.grid]);

  const playing = phase === "playing";
  const wordCount = round.placed.length;
  const totalWords = useMemo(
    () => THEMES.reduce((sum, item) => sum + item.words.length, 0),
    [],
  );

  return (
    <div className="wp-game wp-ws" data-testid="wordsearch-game">
      <div className="wp-toolbar">
        <div className="wp-toolbar-main">
          <span className="wp-eyebrow">WORD SEARCH</span>
          <b className="wp-title">字母寻词</b>
        </div>
        <div className="wp-actions">
          <button
            type="button"
            className="wp-btn"
            onClick={nextTheme}
            aria-label="换一个主题词库"
          >
            <Icon name="shuffle" size={15} />
            下一主题
          </button>
          <button
            type="button"
            className="wp-btn"
            data-testid="wordsearch-restart"
            onClick={restart}
            aria-label="重开本局字母寻词"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
        </div>
      </div>

      <div className="wp-hud">
        <span className="wp-hud-item">
          <small>用时</small>
          <b className="wp-mono">{formatClock(displayDuration)}</b>
        </span>
        <span className="wp-hud-item">
          <small>已找</small>
          <b>
            {found.length}
            <em>/{wordCount}</em>
          </b>
        </span>
        <span className="wp-hud-item">
          <small>得分</small>
          <b>{score}</b>
        </span>
        <span className="wp-hud-item">
          <small>最高分</small>
          <b>{bestScore}</b>
        </span>
      </div>

      <div className="wp-record">
        <span>
          <span className="wp-pill wp-pill-accent">{theme.label}</span>
          <em className="wp-sep">·</em>
          {theme.en}
          <em className="wp-sep">·</em>
          最快 <b>{bestTime === null ? "—" : formatClock(bestTime)}</b>
        </span>
        <span>
          已玩 {stat?.plays ?? 0} 局
          <em className="wp-sep">·</em>
          通关 {stat?.wins ?? 0}
          <em className="wp-sep">·</em>
          内置 {totalWords} 个主题单词
        </span>
      </div>

      <div className="wp-stage">
        <div className="wp-ws-layout">
          <div className="wp-ws-boardwrap">
            <div
              ref={boardRef}
              className={`wp-ws-board${invalid ? " wp-is-invalid" : ""}`}
              data-testid="wordsearch-board"
              role="grid"
              aria-label={`${theme.label}主题 10 × 10 字母网格，已找到 ${found.length} / ${wordCount} 个单词`}
              aria-rowcount={SIZE}
              aria-colcount={SIZE}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              onClick={handleBoardClick}
              onContextMenu={handleContextMenu}
            >
              <div className="wp-ws-grid">
                {boardCells.map((cell) => {
                  const key = `${cell.row}-${cell.col}`;
                  const selected = selection.some(
                    (item) => item.row === cell.row && item.col === cell.col,
                  );
                  const highlighted = foundCells.has(key);
                  return (
                    <div
                      key={key}
                      role="gridcell"
                      className={`wp-ws-cell${selected ? " wp-is-selected" : ""}${
                        highlighted ? " wp-is-found" : ""
                      }`}
                      data-row={cell.row}
                      data-col={cell.col}
                      data-letter={cell.letter}
                      aria-rowindex={cell.row + 1}
                      aria-colindex={cell.col + 1}
                      aria-label={`第 ${cell.row + 1} 行第 ${cell.col + 1} 列，字母 ${cell.letter}${
                        highlighted ? "，属于已找到的单词" : ""
                      }`}
                    >
                      <span className="wp-ws-tile">{cell.letter}</span>
                    </div>
                  );
                })}
              </div>

              <svg
                className="wp-ws-lines"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {found.map((entry) => (
                  <line
                    key={entry.word}
                    className="wp-ws-line"
                    x1={(entry.start.col + 0.5) * 10}
                    y1={(entry.start.row + 0.5) * 10}
                    x2={(entry.end.col + 0.5) * 10}
                    y2={(entry.end.row + 0.5) * 10}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {selection.length > 1 ? (
                  <line
                    className="wp-ws-line wp-ws-preview"
                    x1={(selection[0].col + 0.5) * 10}
                    y1={(selection[0].row + 0.5) * 10}
                    x2={(selection[selection.length - 1].col + 0.5) * 10}
                    y2={(selection[selection.length - 1].row + 0.5) * 10}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}
              </svg>
            </div>
          </div>

          <aside className="wp-ws-side" aria-label="本关单词表">
            <div className="wp-ws-wordshead">
              <b>本关单词</b>
              <span>
                {found.length}/{wordCount}
              </span>
            </div>
            <ul className="wp-ws-words" data-testid="wordsearch-words">
              {round.placed.map((entry) => {
                const isFound = foundWordSet.has(entry.word);
                return (
                  <li
                    key={entry.word}
                    className={`wp-ws-word${isFound ? " wp-is-found" : ""}`}
                    data-word={entry.word}
                    aria-label={`${entry.word}${isFound ? "，已找到" : "，未找到"}`}
                  >
                    <span>{entry.word}</span>
                    {isFound ? (
                      <Icon name="check" size={14} />
                    ) : (
                      <em>{entry.word.length}</em>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="wp-ws-bank">
              <Icon name="grid" size={13} />
              <span>
                {theme.label}词库 · 共 {theme.words.length} 词 · 每局随机抽取{" "}
                {WORDS_PER_ROUND} 个方向各异的单词
              </span>
            </p>
          </aside>
        </div>

        {phase === "idle" ? (
          <div
            className="wp-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="开始字母寻词"
            data-testid="wordsearch-start"
          >
            <div className="wp-overlay-card">
              <span className="wp-overlay-icon" aria-hidden="true">
                <Icon name="search" size={24} />
              </span>
              <b className="wp-overlay-title">字母寻词 · {theme.label}</b>
              <p className="wp-overlay-sub">
                在 10 × 10 网格里找出右侧全部单词。单词可能横着、竖着或斜着排列，
                首尾方向都可以。
              </p>
              <div className="wp-overlay-rules">
                <span>按住鼠标或手指拖过整词，松开即判定</span>
                <span>也可以先点开头字母，再点结尾字母</span>
                <span>找齐本关全部单词即可过关，计时越短分数越高</span>
              </div>
              <div className="wp-overlay-actions">
                <button
                  type="button"
                  className="wp-btn wp-btn-primary"
                  onClick={() => beginRound(themeIndex)}
                >
                  开始找词
                </button>
                <button
                  type="button"
                  className="wp-btn"
                  onClick={() => beginRound(themeIndex + 1)}
                >
                  换个主题
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {phase === "won" ? (
          <div
            className="wp-overlay"
            data-testid="wordsearch-win"
            role="dialog"
            aria-modal="true"
            aria-label="字母寻词过关"
          >
            <div className="wp-overlay-card">
              <span className="wp-overlay-icon" aria-hidden="true">
                <Icon name="trophy" size={24} />
              </span>
              <b className="wp-overlay-title">
                {theme.label}主题通关！
              </b>
              <p className="wp-overlay-sub">
                全部 {wordCount} 个单词都找到了，下一组词还藏在新的网格里。
              </p>
              <div className="wp-overlay-grid">
                <span>
                  <small>用时</small>
                  <b className="wp-mono">{formatClock(finalDuration)}</b>
                </span>
                <span>
                  <small>单词</small>
                  <b>{wordCount}</b>
                </span>
                <span>
                  <small>得分</small>
                  <b>{score}</b>
                </span>
              </div>
              <p className="wp-overlay-sub">
                本主题最高 {Math.max(best[theme.id]?.score ?? 0, score)} 分 · 最快{" "}
                {bestTime === null ? "—" : formatClock(bestTime)}
              </p>
              <div className="wp-overlay-actions">
                <button
                  type="button"
                  className="wp-btn wp-btn-primary"
                  onClick={nextTheme}
                >
                  下一主题
                </button>
                <button type="button" className="wp-btn" onClick={restart}>
                  再来一局
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="wp-ws-status">
        <span className="wp-ws-message" aria-live="polite">
          {message ||
            (playing
              ? "拖动选择字母 · 找齐全部单词过关"
              : phase === "won"
                ? "本局已通关"
                : "准备好后点击开始")}
        </span>
        <span className={`wp-pill${playing ? " wp-pill-active" : ""}`}>
          {playing ? "进行中" : phase === "won" ? "已通关" : "未开始"}
        </span>
      </div>

      <p className="wp-foot">
        <Icon name="help" size={13} />
        <span>
          单词来自内置的动物 / 水果 / 国家 / 日常四个词库，每个词库 20
          个以上单词；每局随机放置，支持鼠标拖动和触摸滑动。
        </span>
      </p>
    </div>
  );
}
