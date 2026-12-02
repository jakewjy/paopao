import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./tablepuzzle.css";

type Phase = "idle" | "playing" | "won";
type Tone = "red" | "green" | "blue" | "ink" | "gold";

type MahjongFace = {
  key: string;
  glyph: string;
  caption: string;
  tone: Tone;
  name: string;
};

type MahjongSlot = {
  x: number;
  y: number;
  z: number;
};

type MahjongTile = MahjongSlot & {
  id: number;
  faceKey: string;
  removed: boolean;
};

type BestRecord = {
  durationMs: number;
  moves: number;
};

const BEST_KEY = "paopao:tablepuzzle:mahjong:best";
const NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九"] as const;

/**
 * 经典「龟阵」：底层 87 张、第二层 6×6、第三层 4×4、第四层 4 张、顶层 1 张。
 * 坐标以一张牌为 1 个单位，特殊牌使用 3.5 这样的半格坐标，牌桌共 15×8 格。
 */
const TURTLE_ROWS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 1, 12],
  [0, 1, 3, 8],
  [0, 2, 2, 10],
  [0, 3, 1, 12],
  [0, 4, 1, 12],
  [0, 5, 2, 10],
  [0, 6, 3, 8],
  [0, 7, 1, 12],
  [1, 1, 4, 6],
  [1, 2, 4, 6],
  [1, 3, 4, 6],
  [1, 4, 4, 6],
  [1, 5, 4, 6],
  [1, 6, 4, 6],
  [2, 2, 5, 4],
  [2, 3, 5, 4],
  [2, 4, 5, 4],
  [2, 5, 5, 4],
  [3, 3, 6, 2],
  [3, 4, 6, 2],
];

const TURTLE_LAYOUT: readonly MahjongSlot[] = [
  ...TURTLE_ROWS.flatMap(([z, y, startX, count]) =>
    Array.from({ length: count }, (_, offset) => ({
      x: startX + offset,
      y,
      z,
    })),
  ),
  { x: 0, y: 3.5, z: 0 },
  { x: 13, y: 3.5, z: 0 },
  { x: 14, y: 3.5, z: 0 },
  { x: 6.5, y: 3.5, z: 4 },
];

const SUIT_STYLES: ReadonlyArray<{
  code: string;
  caption: string;
  tone: Tone;
}> = [
  { code: "wan", caption: "萬", tone: "red" },
  { code: "tong", caption: "筒", tone: "blue" },
  { code: "tiao", caption: "条", tone: "green" },
];

const FACE_CATALOG: readonly MahjongFace[] = [
  ...SUIT_STYLES.flatMap((suit) =>
    NUMERALS.map((numeral, index) => ({
      key: `${suit.code}-${index + 1}`,
      glyph: numeral,
      caption: suit.caption,
      tone: suit.tone,
      name: `${numeral}${suit.caption}`,
    })),
  ),
  ...["東", "南", "西", "北"].map((glyph) => ({
    key: `wind-${glyph}`,
    glyph,
    caption: "風",
    tone: "ink" as Tone,
    name: `${glyph}風`,
  })),
  { key: "dragon-zhong", glyph: "中", caption: "", tone: "red", name: "紅中" },
  { key: "dragon-fa", glyph: "發", caption: "", tone: "green", name: "發財" },
  { key: "dragon-bai", glyph: "白", caption: "", tone: "blue", name: "白板" },
  { key: "bonus-flower", glyph: "✿", caption: "花", tone: "gold", name: "花牌" },
  { key: "bonus-season", glyph: "❄", caption: "季", tone: "blue", name: "季牌" },
];

const FACE_BY_KEY = new Map(FACE_CATALOG.map((face) => [face.key, face]));

function shuffle<T>(items: readonly T[]): T[] {
  const next = items.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [next[index], next[swap]] = [next[swap], next[index]];
  }
  return next;
}

function faceOf(key: string): MahjongFace {
  return FACE_BY_KEY.get(key) ?? FACE_CATALOG[0];
}

function footOverlap(first: MahjongSlot, second: MahjongSlot): boolean {
  return Math.abs(first.x - second.x) < 1 && Math.abs(first.y - second.y) < 1;
}

/**
 * 自由牌：上方没有牌，且左右至少一侧没有同层邻牌。
 * 使用「任意更高层投影覆盖」而不是只看 z+1，视觉上也更符合堆叠关系。
 */
function isSlotFree(index: number, present: ReadonlySet<number>): boolean {
  const slot = TURTLE_LAYOUT[index];
  if (!slot) return false;
  let leftBlocked = false;
  let rightBlocked = false;

  for (const otherIndex of present) {
    if (otherIndex === index) continue;
    const other = TURTLE_LAYOUT[otherIndex];
    if (!other) continue;

    if (other.z > slot.z && footOverlap(slot, other)) return false;

    if (other.z === slot.z && Math.abs(other.y - slot.y) < 1) {
      const dx = other.x - slot.x;
      if (dx > 0 && dx <= 1.001) rightBlocked = true;
      else if (dx < 0 && -dx <= 1.001) leftBlocked = true;
    }
  }

  return !leftBlocked || !rightBlocked;
}

function findFreePairIds(tiles: readonly MahjongTile[]): [number, number] | null {
  const present = new Set<number>();
  for (const tile of tiles) {
    if (!tile.removed) present.add(tile.id);
  }
  const groups = new Map<string, number[]>();
  for (const tile of tiles) {
    if (tile.removed || !isSlotFree(tile.id, present)) continue;
    const group = groups.get(tile.faceKey);
    if (group) group.push(tile.id);
    else groups.set(tile.faceKey, [tile.id]);
  }
  for (const ids of groups.values()) {
    if (ids.length >= 2) return [ids[0], ids[1]];
  }
  return null;
}

/**
 * 反向生成：从满桌开始，反复选出两张当前自由牌、放上同款的一对并移除。
 * 这些移除步骤倒过来就是一条完整解法，所以生成的牌面一定可解。
 */
function arrangeFaces(
  slotIds: readonly number[],
  pairKeys: readonly string[],
): Map<number, string> {
  if (slotIds.length === 0) return new Map();
  const pairCount = Math.floor(slotIds.length / 2);
  const usablePairs = pairKeys.slice(0, pairCount);

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const present = new Set(slotIds);
    const pool = shuffle(usablePairs);
    const assignment = new Map<number, string>();
    let failed = false;

    while (present.size > 0) {
      const free = Array.from(present).filter((id) => isSlotFree(id, present));
      if (free.length < 2) {
        failed = true;
        break;
      }
      const first = free[Math.floor(Math.random() * free.length)];
      const rest = free.filter((id) => id !== first);
      const second = rest[Math.floor(Math.random() * rest.length)];
      const key = pool.pop();
      if (key === undefined) {
        failed = true;
        break;
      }
      present.delete(first);
      present.delete(second);
      assignment.set(first, key);
      assignment.set(second, key);
    }

    if (!failed && assignment.size === slotIds.length) return assignment;
  }

  // 极端情况下保留牌面数量的兜底摆放；下一次无对可消时会自动继续重排。
  const fallback = new Map<number, string>();
  const faceKeys = shuffle(usablePairs.flatMap((key) => [key, key]));
  const placements = shuffle(slotIds);
  placements.forEach((id, index) => fallback.set(id, faceKeys[index]));
  return fallback;
}

function createBoard(): MahjongTile[] {
  const slotIds = TURTLE_LAYOUT.map((_, index) => index);
  // 36 种牌 × 4 张，正好 144 张 / 72 对；牌型与数量都保持成对。
  const pairPool = FACE_CATALOG.flatMap((face) => [face.key, face.key]);
  const assignment = arrangeFaces(slotIds, pairPool);
  return TURTLE_LAYOUT.map((slot, index) => ({
    ...slot,
    id: index,
    faceKey: assignment.get(index) ?? FACE_CATALOG[0].key,
    removed: false,
  }));
}

function pairPoolFromTiles(tiles: readonly MahjongTile[]): string[] {
  const counts = new Map<string, number>();
  for (const tile of tiles) {
    if (tile.removed) continue;
    counts.set(tile.faceKey, (counts.get(tile.faceKey) ?? 0) + 1);
  }
  const pool: string[] = [];
  for (const [key, count] of counts) {
    for (let index = 0; index < Math.floor(count / 2); index += 1) {
      pool.push(key);
    }
  }
  return pool;
}

function rearrangeBoard(tiles: readonly MahjongTile[]): MahjongTile[] {
  const remainingSlots = tiles.filter((tile) => !tile.removed).map((tile) => tile.id);
  if (remainingSlots.length === 0) return tiles.slice();
  const assignment = arrangeFaces(remainingSlots, pairPoolFromTiles(tiles));
  return tiles.map((tile) =>
    tile.removed
      ? tile
      : { ...tile, faceKey: assignment.get(tile.id) ?? tile.faceKey },
  );
}

function readBest(): BestRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    if (!raw) return null;
    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as Partial<BestRecord>;
      if (
        typeof parsed.durationMs === "number" &&
        Number.isFinite(parsed.durationMs) &&
        parsed.durationMs > 0
      ) {
        return {
          durationMs: parsed.durationMs,
          moves:
            typeof parsed.moves === "number" && Number.isFinite(parsed.moves)
              ? Math.max(0, parsed.moves)
              : 0,
        };
      }
      return null;
    }
    const legacy = Number(raw);
    return Number.isFinite(legacy) && legacy > 0
      ? { durationMs: legacy, moves: 0 }
      : null;
  } catch {
    return null;
  }
}

function writeBest(record: BestRecord): void {
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(record));
  } catch {
    // 隐私模式或存储已满时，保留本次会话里的最好成绩即可。
  }
}

function minimum(values: ReadonlyArray<number | null>): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    if (result === null || value < result) result = value;
  }
  return result;
}

export function MahjongGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [tiles, setTiles] = useState<MahjongTile[]>(() => createBoard());
  const [phase, setPhase] = useState<Phase>("idle");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [moves, setMoves] = useState(0);
  const [hints, setHints] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [bestRecord, setBestRecord] = useState<BestRecord | null>(() => readBest());
  const [history, setHistory] = useState<ReadonlyArray<readonly [number, number]>>([]);
  const [hintIds, setHintIds] = useState<readonly number[]>([]);
  const [badIds, setBadIds] = useState<readonly number[]>([]);
  const [feedback, setFeedback] = useState("先开始一局，再找两张相同的自由牌。");

  const phaseRef = useRef<Phase>(phase);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const elapsedRef = useRef(elapsed);
  const hintsRef = useRef(hints);
  const hintTimerRef = useRef<number | null>(null);
  const badTimerRef = useRef<number | null>(null);

  phaseRef.current = phase;
  elapsedRef.current = elapsed;
  hintsRef.current = hints;

  const startNewBoard = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    if (badTimerRef.current !== null) {
      window.clearTimeout(badTimerRef.current);
      badTimerRef.current = null;
    }
    setTiles(createBoard());
    setSelectedId(null);
    setMoves(0);
    setHints(0);
    setElapsed(0);
    setFinalDuration(0);
    setHistory([]);
    setHintIds([]);
    setBadIds([]);
    setFeedback("找两张相同、且上方无牌、左右至少一侧空的自由牌。");
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    phaseRef.current = "playing";
    setPhase("playing");
  }, []);

  const beginGame = useCallback(() => {
    if (phaseRef.current !== "idle") return;
    startedAtRef.current = Date.now();
    setElapsed(0);
    setFinalDuration(0);
    setFeedback("找两张相同、且上方无牌、左右至少一侧空的自由牌。");
    phaseRef.current = "playing";
    setPhase("playing");
  }, []);

  const finishGame = useCallback(
    (finalMoves: number) => {
      if (phaseRef.current === "won") return;
      const duration =
        startedAtRef.current === null
          ? elapsedRef.current
          : Math.max(1, Date.now() - startedAtRef.current);
      const finalHints = hintsRef.current;
      const variantId = variant || game.defaultVariant;

      phaseRef.current = "won";
      setPhase("won");
      setFinalDuration(duration);
      setElapsed(duration);

      const previous = readBest();
      if (previous === null || duration < previous.durationMs) {
        const record = { durationMs: duration, moves: finalMoves };
        writeBest(record);
        setBestRecord(record);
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
        detail: `用时 ${formatClock(duration)} · ${finalMoves} 步 · 提示 ${finalHints} 次`,
      });
      onNotice(
        `麻将连连看完成！${formatClock(duration)} · ${finalMoves} 步，已记入战绩`,
      );
    },
    [game.defaultVariant, game.id, onNotice, onResult, variant],
  );

  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      setElapsed(Math.max(0, Date.now() - startedAtRef.current));
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(
    () => () => {
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
      if (badTimerRef.current !== null) window.clearTimeout(badTimerRef.current);
    },
    [],
  );

  const presentIds = useMemo(() => {
    const ids = new Set<number>();
    for (const tile of tiles) {
      if (!tile.removed) ids.add(tile.id);
    }
    return ids;
  }, [tiles]);

  const freeIds = useMemo(() => {
    const ids = new Set<number>();
    for (const id of presentIds) {
      if (isSlotFree(id, presentIds)) ids.add(id);
    }
    return ids;
  }, [presentIds]);

  const requestShuffle = useCallback(
    (automatic: boolean) => {
      setTiles((current) => rearrangeBoard(current));
      setSelectedId(null);
      setHintIds([]);
      setBadIds([]);
      setFeedback(
        automatic
          ? "没有可消除的对子了，已自动重排剩余牌面。"
          : "已重排剩余牌面，牌型数量保持不变。",
      );
      if (automatic) onNotice("麻将无可消对子，已自动重排剩余牌面");
    },
    [onNotice],
  );

  useEffect(() => {
    if (phase !== "playing") return;
    if (presentIds.size === 0) return;
    if (findFreePairIds(tiles)) return;
    const timer = window.setTimeout(() => requestShuffle(true), 650);
    return () => window.clearTimeout(timer);
  }, [phase, presentIds.size, requestShuffle, tiles]);

  const markBad = useCallback((ids: readonly number[], message: string) => {
    if (badTimerRef.current !== null) window.clearTimeout(badTimerRef.current);
    setBadIds(ids);
    setFeedback(message);
    badTimerRef.current = window.setTimeout(() => {
      setBadIds([]);
      badTimerRef.current = null;
    }, 460);
  }, []);

  const handleTile = useCallback(
    (tileId: number, free: boolean) => {
      if (phaseRef.current !== "playing") return;
      if (!free) {
        markBad([tileId], "这张牌还被压着，或左右两侧都挨着牌。");
        return;
      }

      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
      setHintIds([]);

      if (selectedId === tileId) {
        setSelectedId(null);
        setFeedback("已取消选择。");
        return;
      }
      if (selectedId === null) {
        setSelectedId(tileId);
        setFeedback("再找一张相同牌面的自由牌。");
        return;
      }

      const first = tiles.find((tile) => tile.id === selectedId);
      const second = tiles.find((tile) => tile.id === tileId);
      if (!first || !second) {
        setSelectedId(null);
        return;
      }

      if (first.faceKey !== second.faceKey) {
        setSelectedId(null);
        markBad([first.id, second.id], "两张牌的牌面不同，再找找看。");
        return;
      }

      const pairIds: readonly [number, number] = [first.id, second.id];
      const nextTiles = tiles.map((tile) =>
        tile.id === first.id || tile.id === second.id
          ? { ...tile, removed: true }
          : tile,
      );
      const nextMoves = moves + 1;

      setTiles(nextTiles);
      setSelectedId(null);
      setMoves(nextMoves);
      setHistory((current) => [...current, pairIds]);
      setBadIds([]);
      setFeedback(`配对成功，还剩 ${nextTiles.filter((tile) => !tile.removed).length} 张。`);

      if (nextTiles.every((tile) => tile.removed)) {
        finishGame(nextMoves);
      }
    },
    [finishGame, markBad, moves, selectedId, tiles],
  );

  const handleHint = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const pair = findFreePairIds(tiles);
    if (!pair) {
      setFeedback("暂时没有可消对子，正在重排……");
      requestShuffle(true);
      return;
    }
    setSelectedId(null);
    setHintIds(pair);
    setHints((current) => current + 1);
    setFeedback("提示：这两张高亮牌可以配成一对。");
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      setHintIds([]);
      hintTimerRef.current = null;
    }, 1800);
  }, [requestShuffle, tiles]);

  const handleUndo = useCallback(() => {
    if (phaseRef.current !== "playing" || history.length === 0) return;
    const last = history[history.length - 1];
    setTiles((current) =>
      current.map((tile) =>
        tile.id === last[0] || tile.id === last[1]
          ? { ...tile, removed: false }
          : tile,
      ),
    );
    setHistory((current) => current.slice(0, -1));
    setMoves((current) => Math.max(0, current - 1));
    setSelectedId(null);
    setHintIds([]);
    setBadIds([]);
    setFeedback("已撤销上一对，计时继续。");
  }, [history]);

  const visibleTiles = tiles.filter((tile) => !tile.removed);
  const remaining = presentIds.size;
  const freeCount = freeIds.size;
  const played = stat?.plays ?? 0;
  const variantStat = stat?.variants.find(
    (item) => item.variant === (variant || game.defaultVariant),
  );
  const bestDuration = minimum([
    bestRecord?.durationMs ?? null,
    variantStat?.bestDurationMs ?? null,
  ]);
  const bestMoves =
    bestRecord && bestRecord.moves > 0 && bestRecord.durationMs === bestDuration
      ? bestRecord.moves
      : null;
  const shownDuration = phase === "won" ? finalDuration : elapsed;

  return (
    <div className="tp-game tp-mahjong-game" data-testid="mahjong-game">
      <div className="tp-toolbar">
        <div className="tp-toolbar-copy">
          <span className="tp-eyebrow">MAHJONG SOLITAIRE</span>
          <b className="tp-toolbar-title">经典龟阵</b>
          <span className="tp-toolbar-sub">
            144 张 · 找两张相同且可取得的牌
          </span>
        </div>
        <div className="tp-actions">
          <button
            type="button"
            className="tp-btn"
            onClick={handleHint}
            disabled={phase !== "playing"}
          >
            <Icon name="help" size={16} />
            提示
          </button>
          <button
            type="button"
            className="tp-btn"
            data-testid="mahjong-undo"
            onClick={handleUndo}
            disabled={phase !== "playing" || history.length === 0}
          >
            <Icon name="undo" size={16} />
            撤销
          </button>
          <button
            type="button"
            className="tp-btn"
            onClick={() => requestShuffle(false)}
            disabled={phase !== "playing" || remaining === 0}
          >
            <Icon name="shuffle" size={16} />
            重排
          </button>
          <button
            type="button"
            className="tp-btn tp-btn-strong"
            data-testid="mahjong-restart"
            onClick={startNewBoard}
          >
            <Icon name="refresh" size={16} />
            重开
          </button>
        </div>
      </div>

      <div className="tp-hud tp-hud-four">
        <div className="tp-hud-item">
          <span className="tp-hud-label">用时</span>
          <b className="tp-hud-value tp-mono">{formatClock(shownDuration)}</b>
        </div>
        <div className="tp-hud-item">
          <span className="tp-hud-label">步数</span>
          <b className="tp-hud-value">{moves}</b>
        </div>
        <div className="tp-hud-item">
          <span className="tp-hud-label">剩余</span>
          <b className="tp-hud-value">{remaining}</b>
        </div>
        <div className="tp-hud-item">
          <span className="tp-hud-label">可点</span>
          <b className="tp-hud-value">{freeCount}</b>
        </div>
      </div>

      <div className="tp-record">
        <span>
          最佳用时{" "}
          <b>{bestDuration === null ? "—" : formatClock(bestDuration)}</b>
          {bestMoves !== null ? (
            <>
              <em className="tp-record-dot">·</em>
              最少 <b>{bestMoves}</b> 步
            </>
          ) : null}
          {hints > 0 ? (
            <>
              <em className="tp-record-dot">·</em>
              提示 <b>{hints}</b> 次
            </>
          ) : null}
        </span>
        <span>
          {played > 0
            ? `已玩 ${played} 局 · 最佳成绩会保存在这台设备`
            : "最佳成绩会保存在这台设备"}
        </span>
      </div>

      <div
        className="tp-status"
        data-tone={badIds.length > 0 ? "warn" : "normal"}
        aria-live="polite"
      >
        <span className="tp-status-glyph" aria-hidden="true">
          {badIds.length > 0 ? "!" : "牌"}
        </span>
        <span>{feedback}</span>
      </div>

      <div className="tp-stage tp-mj-stage">
        <div className="tp-mj-scroll">
          <div className="tp-mj-scroll-inner">
            <div
              className="tp-mj-board"
              data-testid="mahjong-board"
              role="group"
              aria-label="麻将连连看龟阵牌桌，共 144 张牌"
            >
              {visibleTiles.map((tile) => {
                const face = faceOf(tile.faceKey);
                const free = freeIds.has(tile.id);
                const selected = selectedId === tile.id;
                const hinted = hintIds.includes(tile.id);
                const bad = badIds.includes(tile.id);
                const classes = [
                  "tp-mj-tile",
                  `tp-mj-tone-${face.tone}`,
                  free ? "tp-is-free" : "tp-is-blocked",
                  selected ? "tp-is-selected" : "",
                  hinted ? "tp-is-hint" : "",
                  bad ? "tp-is-bad" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const style = {
                  "--tp-x": tile.x,
                  "--tp-y": tile.y,
                  "--tp-z": tile.z,
                } as CSSProperties;

                return (
                  <button
                    key={tile.id}
                    type="button"
                    className={classes}
                    style={style}
                    onClick={() => handleTile(tile.id, free)}
                    aria-pressed={selected}
                    aria-label={`${face.name}，${
                      free ? (selected ? "已选中" : "可点击") : "被遮挡"
                    }`}
                  >
                    <span className="tp-mj-face" aria-hidden="true">
                      <span className="tp-mj-face-glyph">{face.glyph}</span>
                      {face.caption ? (
                        <span className="tp-mj-face-caption">{face.caption}</span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <p className="tp-mj-scroll-note">
          <span aria-hidden="true">↔</span>
          牌桌较宽时可左右滑动；两侧和上层的自由牌更好取。
        </p>

        {phase === "idle" ? (
          <div className="tp-overlay" role="dialog" aria-label="开始麻将连连看">
            <div className="tp-overlay-card">
              <span className="tp-overlay-kicker">TURTLE · 144</span>
              <span className="tp-win-badge" aria-hidden="true">
                <Icon name="grid" size={26} />
              </span>
              <h3 className="tp-overlay-title">清空这张牌桌</h3>
              <p className="tp-overlay-text">
                点击两张相同的牌即可消除。只有上方没有牌、且左右至少一侧没有同层邻牌的「自由牌」才能点。
              </p>
              <ul className="tp-rules">
                <li>按牌面配对，144 张全部消除即完成。</li>
                <li>卡住时会自动重排；也可使用提示与撤销。</li>
                <li>计时持续到清空牌桌，用时越短成绩越好。</li>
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
            data-testid="mahjong-win"
            role="dialog"
            aria-label="麻将连连看完成"
          >
            <div className="tp-overlay-card">
              <span className="tp-overlay-kicker">TABLE CLEARED</span>
              <span className="tp-win-badge" aria-hidden="true">
                <Icon name="trophy" size={28} />
              </span>
              <h3 className="tp-overlay-title">全部清空</h3>
              <p className="tp-overlay-text">
                龟阵已整理完，这一局已经记入战绩。
              </p>
              <div className="tp-overlay-stats">
                <span>
                  <small>用时</small>
                  <b className="tp-mono">{formatClock(finalDuration)}</b>
                </span>
                <span>
                  <small>步数</small>
                  <b>{moves}</b>
                </span>
                <span>
                  <small>提示</small>
                  <b>{hints}</b>
                </span>
              </div>
              <p className="tp-overlay-foot">
                最佳用时{" "}
                <b>{bestDuration === null ? "—" : formatClock(bestDuration)}</b>
              </p>
              <div className="tp-overlay-actions">
                <button
                  type="button"
                  className="tp-btn tp-btn-primary"
                  onClick={startNewBoard}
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
    </div>
  );
}
