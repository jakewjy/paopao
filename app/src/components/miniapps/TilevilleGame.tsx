import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import type { MiniGameProps } from "./types.ts";
import "./citytile.css";

/* ============================================================
   田园拼图 Tileville
   7 × 7 的方格田园。四边分别可能是森林 / 田野 / 河流 / 村庄，
   旋转手牌让相邻边一致，匹配越多分数越高；完成委托会翻开新板块。
   ============================================================ */

type Terrain = 0 | 1 | 2 | 3;
type EdgeTuple = [Terrain, Terrain, Terrain, Terrain];
type Phase = "ready" | "playing" | "over";

type Tile = {
  id: number;
  edges: EdgeTuple;
  rotation: number;
  bonus: boolean;
};

type PlacedTile = {
  tileId: number;
  edges: EdgeTuple;
  rotation: number;
  bonus: boolean;
};

type TaskState = {
  terrain: Terrain;
  /** 本阶段需要新增的匹配边数。 */
  target: number;
  /** 创建任务时该地形已有的匹配数，用来让任务真正从零开始。 */
  baseline: number;
  stage: number;
  reward: number;
};

type RunState = {
  board: Array<PlacedTile | null>;
  hand: Tile[];
  deck: Tile[];
  selectedId: number | null;
  score: number;
  counts: [number, number, number, number];
  task: TaskState;
  tasksDone: number;
  placedCount: number;
  nextId: number;
  reason: string;
};

type PlaceOutcome = {
  run: RunState;
  endReason: string | null;
  gained: number;
  matched: number;
  completedTask: boolean;
  rewardDrawn: boolean;
  placedIndex: number;
};

type TerrainInfo = {
  label: string;
  short: string;
  hint: string;
};

const BOARD_SIZE = 7;
const BOARD_CELLS = BOARD_SIZE * BOARD_SIZE;
const BOARD_CENTER = 24;
const STARTING_DECK = 24;
const BEST_KEY = "paopao:tileville:best";

const TERRAINS: readonly TerrainInfo[] = [
  { label: "森林", short: "林", hint: "树木与林间小路" },
  { label: "田野", short: "田", hint: "麦田与农舍" },
  { label: "河流", short: "川", hint: "水面与渡口" },
  { label: "村庄", short: "村", hint: "屋顶与院落" },
];

const EDGE_LINKS = [
  { dx: 0, dy: -1, opposite: 2 as const, label: "北" },
  { dx: 1, dy: 0, opposite: 3 as const, label: "东" },
  { dx: 0, dy: 1, opposite: 0 as const, label: "南" },
  { dx: -1, dy: 0, opposite: 1 as const, label: "西" },
] as const;

const TASK_ORDER: readonly Terrain[] = [0, 2, 3, 1];

const SAMPLE_EDGES: EdgeTuple = [0, 2, 1, 3];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function coordinateOf(index: number): { x: number; y: number } {
  return { x: index % BOARD_SIZE, y: Math.floor(index / BOARD_SIZE) };
}

function neighborIndex(index: number, dx: number, dy: number): number | null {
  const { x, y } = coordinateOf(index);
  const nx = x + dx;
  const ny = y + dy;
  if (nx < 0 || ny < 0 || nx >= BOARD_SIZE || ny >= BOARD_SIZE) return null;
  return ny * BOARD_SIZE + nx;
}

function rotateEdges(edges: EdgeTuple, turns: number): EdgeTuple {
  const shift = ((turns % 4) + 4) % 4;
  const result: EdgeTuple = [0, 0, 0, 0];
  for (let index = 0; index < 4; index += 1) {
    result[index] = edges[(index - shift + 4) % 4] as Terrain;
  }
  return result;
}

function randomTerrain(): Terrain {
  const roll = Math.random();
  if (roll < 0.28) return 0;
  if (roll < 0.56) return 1;
  if (roll < 0.78) return 2;
  return 3;
}

function randomEdges(): EdgeTuple {
  const edges: EdgeTuple = [
    randomTerrain(),
    randomTerrain(),
    randomTerrain(),
    randomTerrain(),
  ];
  if (edges.every((edge) => edge === edges[0])) {
    edges[2] = ((edges[2] + 1 + Math.floor(Math.random() * 3)) % 4) as Terrain;
  }
  return edges;
}

function makeTile(id: number, edges = randomEdges(), bonus = false): Tile {
  return { id, edges, rotation: 0, bonus };
}

function edgeDescription(edges: EdgeTuple, rotation = 0): string {
  const rotated = rotateEdges(edges, rotation);
  return EDGE_LINKS.map(
    (link, index) => `${link.label}${TERRAINS[rotated[index] as Terrain].label}`,
  ).join("、");
}

function describeCell(index: number): string {
  const { x, y } = coordinateOf(index);
  return `第 ${y + 1} 行第 ${x + 1} 列`;
}

/** 返回所有与已放置板块相邻的空格。 */
function frontierIndexes(board: Array<PlacedTile | null>): number[] {
  const result: number[] = [];
  for (let index = 0; index < BOARD_CELLS; index += 1) {
    if (board[index]) continue;
    for (const link of EDGE_LINKS) {
      const neighbor = neighborIndex(index, link.dx, link.dy);
      if (neighbor !== null && board[neighbor]) {
        result.push(index);
        break;
      }
    }
  }
  return result;
}

type MatchInfo = {
  matched: Array<{ direction: number; terrain: Terrain }>;
};

/**
 * 尝试把 edges 放在 index：至少接壤一块已有板块，并且每条接壤边都一致。
 * 返回 null 表示不合法；不合法原因由调用方统一提示。
 */
function evaluatePlacement(
  board: Array<PlacedTile | null>,
  index: number,
  edges: EdgeTuple,
): MatchInfo | null {
  if (index < 0 || index >= BOARD_CELLS || board[index]) return null;
  const matched: Array<{ direction: number; terrain: Terrain }> = [];
  let touchesBoard = false;
  for (let direction = 0; direction < EDGE_LINKS.length; direction += 1) {
    const link = EDGE_LINKS[direction] as (typeof EDGE_LINKS)[number];
    const neighbor = neighborIndex(index, link.dx, link.dy);
    if (neighbor === null) continue;
    const existing = board[neighbor];
    if (!existing) continue;
    touchesBoard = true;
    if (edges[direction] !== existing.edges[link.opposite]) return null;
    matched.push({
      direction,
      terrain: edges[direction] as Terrain,
    });
  }
  return touchesBoard ? { matched } : null;
}

function handHasAnyPlacement(
  board: Array<PlacedTile | null>,
  hand: Tile[],
): boolean {
  const candidates = frontierIndexes(board);
  for (const tile of hand) {
    for (let turn = 0; turn < 4; turn += 1) {
      const edges = rotateEdges(tile.edges, tile.rotation + turn);
      for (const index of candidates) {
        if (evaluatePlacement(board, index, edges)) return true;
      }
    }
  }
  return false;
}

function makeTask(stage: number, counts: [number, number, number, number]): TaskState {
  const terrain = TASK_ORDER[stage % TASK_ORDER.length] as Terrain;
  return {
    terrain,
    target: 4 + Math.floor(stage / 4) * 2,
    baseline: counts[terrain],
    stage,
    reward: 60 + stage * 20,
  };
}

function taskProgress(run: RunState): number {
  return clamp(
    run.counts[run.task.terrain] - run.task.baseline,
    0,
    run.task.target,
  );
}

/** 生成一张一定能放进当前棋盘的委托奖励牌。 */
function makeRewardTile(
  board: Array<PlacedTile | null>,
  id: number,
  bonus = true,
): Tile {
  const candidates = frontierIndexes(board);
  if (candidates.length === 0) return makeTile(id, randomEdges(), bonus);
  const index = candidates[Math.floor(Math.random() * candidates.length)] as number;
  const edges = randomEdges();
  for (let direction = 0; direction < EDGE_LINKS.length; direction += 1) {
    const link = EDGE_LINKS[direction] as (typeof EDGE_LINKS)[number];
    const neighbor = neighborIndex(index, link.dx, link.dy);
    if (neighbor === null) continue;
    const existing = board[neighbor];
    if (!existing) continue;
    edges[direction] = existing.edges[link.opposite];
  }
  return makeTile(id, edges, bonus);
}

function createRun(): RunState {
  let nextId = 2;
  const centerTile = makeTile(1);
  const board: Array<PlacedTile | null> = new Array(BOARD_CELLS).fill(null);
  board[BOARD_CENTER] = {
    tileId: centerTile.id,
    edges: centerTile.edges,
    rotation: 0,
    bonus: false,
  };
  const deck: Tile[] = Array.from({ length: STARTING_DECK }, () =>
    makeTile(nextId++),
  );
  const hand = deck.splice(0, 3);
  if (hand.length < 3) {
    while (hand.length < 3) hand.push(makeRewardTile(board, nextId++, false));
  }
  if (!handHasAnyPlacement(board, hand)) {
    hand[0] = makeRewardTile(board, nextId++, false);
  }
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  return {
    board,
    hand,
    deck,
    selectedId: hand[0]?.id ?? null,
    score: 0,
    counts,
    task: makeTask(0, counts),
    tasksDone: 0,
    placedCount: 1,
    nextId,
    reason: "",
  };
}

function applyPlacement(run: RunState, index: number): PlaceOutcome | null {
  const tile =
    run.hand.find((item) => item.id === run.selectedId) ?? run.hand[0];
  if (!tile) return null;
  const edges = rotateEdges(tile.edges, tile.rotation);
  const match = evaluatePlacement(run.board, index, edges);
  if (!match) return null;

  const nextBoard = run.board.slice();
  nextBoard[index] = {
    tileId: tile.id,
    edges,
    rotation: tile.rotation,
    bonus: tile.bonus,
  };
  const nextCounts: [number, number, number, number] = [...run.counts];
  for (const item of match.matched) {
    nextCounts[item.terrain] += 1;
  }

  const matchBonus =
    match.matched.length === 4 ? 50 : match.matched.length === 3 ? 20 : 0;
  let gained = match.matched.length * 12 + matchBonus + (tile.bonus ? 15 : 0);
  let score = run.score + gained;
  let task = run.task;
  let tasksDone = run.tasksDone;
  let nextId = run.nextId;
  let completedTask = false;
  let rewardDrawn = false;

  const nextHand = run.hand.filter((item) => item.id !== tile.id);
  const nextDeck = run.deck.slice();

  const afterProgress =
    nextCounts[task.terrain] - task.baseline;
  if (afterProgress >= task.target) {
    gained += task.reward;
    score += task.reward;
    completedTask = true;
    tasksDone += 1;
    const reward = makeRewardTile(nextBoard, nextId);
    nextId += 1;
    nextHand.push(reward);
    rewardDrawn = true;
    task = makeTask(task.stage + 1, nextCounts);
  }

  while (nextHand.length < 3 && nextDeck.length > 0) {
    const drawn = nextDeck.shift();
    if (drawn) nextHand.push(drawn);
  }

  let selectedId = run.selectedId;
  if (!nextHand.some((item) => item.id === selectedId)) {
    selectedId = nextHand[0]?.id ?? null;
  }

  let endReason: string | null = null;
  if (nextHand.length === 0) {
    endReason = "手牌和牌堆都已经用完了";
  } else if (!handHasAnyPlacement(nextBoard, nextHand)) {
    endReason =
      frontierIndexes(nextBoard).length === 0
        ? "地图已经被拼满了"
        : "没有一块手牌能匹配现有边缘了";
  }

  const nextRun: RunState = {
    ...run,
    board: nextBoard,
    hand: nextHand,
    deck: nextDeck,
    selectedId,
    score,
    counts: nextCounts,
    task,
    tasksDone,
    placedCount: run.placedCount + 1,
    nextId,
    reason: endReason ?? "",
  };

  return {
    run: nextRun,
    endReason,
    gained,
    matched: match.matched.length,
    completedTask,
    rewardDrawn,
    placedIndex: index,
  };
}

function readBest(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = Number(window.localStorage.getItem(BEST_KEY) ?? 0);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function writeBest(score: number) {
  try {
    window.localStorage.setItem(BEST_KEY, String(Math.max(0, Math.floor(score))));
  } catch {
    // 存储不可用时只保留本次会话最高分。
  }
}

function RestartIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <path
        d="M20 11a8 8 0 1 0-2.4 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M20 4v7h-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RotateIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
      <path
        d="M4.5 9.5A8 8 0 0 1 19 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M19.5 3.5v5h-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M19.5 14.5A8 8 0 0 1 5 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M4.5 20.5v-5h5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DeckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <rect
        x="4"
        y="7"
        width="12"
        height="13"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M8 4.5h9.5A2.5 2.5 0 0 1 20 7v10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="m10 13 2-2 2 2M12 11v5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TileMark({ terrain }: { terrain: Terrain }) {
  if (terrain === 0) {
    return (
      <g className="ct-tile-mark ct-mark-forest">
        <path d="M0 -6 4.3 1H-4.3Z" />
        <path d="M0 -2 5.6 5H-5.6Z" />
        <rect x="-1" y="5" width="2" height="3.4" rx="1" />
      </g>
    );
  }
  if (terrain === 1) {
    return (
      <g className="ct-tile-mark ct-mark-field">
        <path d="M-5 4c1.8-4.8 3.2-6.7 5-8M-1.5 5.5c1.4-4 3-6.2 4.8-7.8M2.3 6c1-3.2 2.2-5 3.7-6.4" />
        <path d="M-4.5 5.6h9" />
      </g>
    );
  }
  if (terrain === 2) {
    return (
      <g className="ct-tile-mark ct-mark-river">
        <path d="M-6 0c3-4 5.8 3.8 12 0M-6 4.2c3-3.6 5.8 3.2 12 0" />
      </g>
    );
  }
  return (
    <g className="ct-tile-mark ct-mark-village">
      <path d="M-5 1 0-4l5 5v4H-5Z" />
      <path d="M-1.4 5V2.2h2.8V5" />
    </g>
  );
}

function TileFace({
  edges,
  bonus = false,
  showCenter = true,
}: {
  edges: EdgeTuple;
  bonus?: boolean;
  showCenter?: boolean;
}) {
  const labels = EDGE_LINKS.map(
    (link, index) => `${link.label}${TERRAINS[edges[index] as Terrain].label}`,
  ).join("、");
  const wedges = [
    "M0 0 L100 0 L50 50Z",
    "M100 0 L100 100 L50 50Z",
    "M100 100 L0 100 L50 50Z",
    "M0 100 L0 0 L50 50Z",
  ] as const;
  const markPositions = [
    { x: 50, y: 16 },
    { x: 84, y: 50 },
    { x: 50, y: 84 },
    { x: 16, y: 50 },
  ] as const;
  return (
    <svg
      className="ct-tile-face"
      viewBox="0 0 100 100"
      role="img"
      aria-label={`板块四边：${labels}${bonus ? "，委托奖励板块" : ""}`}
    >
      <rect width="100" height="100" rx="14" className="ct-tile-base" />
      {wedges.map((path, index) => (
        <path
          key={`${index}-${edges[index]}`}
          d={path}
          className={`ct-tile-wedge ct-wedge-${edges[index]}`}
        />
      ))}
      <path
        d="M0 0 50 50 0 100M100 0 50 50 100 100M0 0 50 50 100 0M0 100 50 50 100 100"
        className="ct-tile-seams"
      />
      {markPositions.map((position, index) => (
        <g
          key={`${index}-${edges[index]}`}
          transform={`translate(${position.x} ${position.y})`}
          className={`ct-tile-mark-wrap ct-mark-wrap-${edges[index]}`}
        >
          <TileMark terrain={edges[index] as Terrain} />
        </g>
      ))}
      {showCenter ? (
        <g className="ct-tile-center">
          <circle cx="50" cy="50" r="10" />
          <path d="M50 44.4c1.7 0 3 1.4 3 3.1 0 2.4-3 4.5-3 4.5s-3-2.1-3-4.5c0-1.7 1.3-3.1 3-3.1Z" />
        </g>
      ) : null}
      {bonus ? (
        <g className="ct-tile-bonus-star" aria-hidden="true">
          <path d="M50 15l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.2 6-.8Z" />
        </g>
      ) : null}
      <rect
        x="1"
        y="1"
        width="98"
        height="98"
        rx="13"
        className="ct-tile-frame"
      />
    </svg>
  );
}

export function TilevilleGame({
  game,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [initialRun] = useState<RunState>(createRun);
  const [run, setRun] = useState<RunState>(initialRun);
  const runRef = useRef<RunState>(initialRun);
  runRef.current = run;
  const [phase, setPhase] = useState<Phase>("ready");
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const [elapsed, setElapsed] = useState(0);
  const [localBest, setLocalBest] = useState<number>(readBest);
  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;
  const [newBest, setNewBest] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastSeqRef = useRef(0);
  const [hoverCell, setHoverCell] = useState<number | null>(null);
  const [lastPlaced, setLastPlaced] = useState<number | null>(null);
  const [invalidCell, setInvalidCell] = useState<number | null>(null);
  const [scorePulse, setScorePulse] = useState<{ id: number; value: number } | null>(
    null,
  );
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);

  const statBest =
    stat?.variants.find((item) => item.variant === variant)?.bestScore ??
    stat?.bestScore ??
    0;
  const shownBest = Math.max(localBest, statBest, phase === "over" ? run.score : 0);

  const propsRef = useRef({
    gameId: game.id,
    variant,
    statBest,
    onResult,
    onNotice,
  });
  propsRef.current = {
    gameId: game.id,
    variant,
    statBest,
    onResult,
    onNotice,
  };

  const selectedTile =
    run.hand.find((tile) => tile.id === run.selectedId) ?? run.hand[0] ?? null;
  const selectedEdges = selectedTile
    ? rotateEdges(selectedTile.edges, selectedTile.rotation)
    : null;

  const legalCells = useMemo(() => {
    const result = new Set<number>();
    if (!selectedEdges) return result;
    for (const index of frontierIndexes(run.board)) {
      if (evaluatePlacement(run.board, index, selectedEdges)) {
        result.add(index);
      }
    }
    return result;
  }, [run.board, selectedEdges]);

  const rotatedOptions = useMemo(() => {
    if (!selectedTile) return new Set<number>();
    const result = new Set<number>();
    const frontier = frontierIndexes(run.board);
    for (let turn = 0; turn < 4; turn += 1) {
      const edges = rotateEdges(selectedTile.edges, selectedTile.rotation + turn);
      for (const index of frontier) {
        if (evaluatePlacement(run.board, index, edges)) result.add(index);
      }
    }
    return result;
  }, [run.board, selectedTile]);

  const progress = taskProgress(run);
  const frontier = useMemo(() => frontierIndexes(run.board), [run.board]);

  const pushToast = useCallback((text: string) => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, text });
  }, []);

  const finishRun = useCallback(
    (nextRun: RunState, reason: string) => {
      if (phaseRef.current === "over") return;
      phaseRef.current = "over";
      setPhase("over");
      runRef.current = { ...nextRun, reason };
      setRun({ ...nextRun, reason });
      const duration = Math.max(
        1,
        Date.now() - (startedAtRef.current ?? Date.now()),
      );
      setElapsed(duration);
      const previousBest = Math.max(
        localBestRef.current,
        propsRef.current.statBest,
      );
      const freshBest = nextRun.score > previousBest;
      if (nextRun.score > localBestRef.current) {
        localBestRef.current = nextRun.score;
        setLocalBest(nextRun.score);
        writeBest(nextRun.score);
      }
      setNewBest(freshBest);
      if (reportedRef.current) return;
      reportedRef.current = true;
      const props = propsRef.current;
      props.onResult({
        gameId: props.gameId,
        variant: props.variant,
        mode: "solo",
        result: "complete",
        score: nextRun.score,
        durationMs: duration,
        detail: `拼放 ${nextRun.placedCount} 块 · 完成 ${nextRun.tasksDone} 个委托 · ${reason}`,
      });
      props.onNotice(
        `田园拼图得到 ${nextRun.score} 分${freshBest ? "，刷新最高纪录！" : ""}，已记入战绩`,
      );
    },
    [],
  );

  const startRun = useCallback(() => {
    const next = createRun();
    runRef.current = next;
    setRun(next);
    phaseRef.current = "playing";
    setPhase("playing");
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    setElapsed(0);
    setNewBest(false);
    setToast(null);
    setHoverCell(null);
    setLastPlaced(null);
    setInvalidCell(null);
    setScorePulse(null);
    pushToast("从中心向外拼：先旋转手牌，再点发光的空格");
  }, [pushToast]);

  const rotateSelected = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const current = runRef.current;
    const tileId =
      current.hand.find((tile) => tile.id === current.selectedId)?.id ??
      current.hand[0]?.id;
    if (tileId === undefined) return;
    const hand = current.hand.map((tile) =>
      tile.id === tileId
        ? { ...tile, rotation: (tile.rotation + 1) % 4 }
        : tile,
    );
    const next = { ...current, hand, selectedId: tileId };
    runRef.current = next;
    setRun(next);
    setHoverCell(null);
  }, []);

  const selectCard = useCallback((id: number) => {
    if (phaseRef.current !== "playing") return;
    const current = runRef.current;
    if (!current.hand.some((tile) => tile.id === id)) return;
    const next = { ...current, selectedId: id };
    runRef.current = next;
    setRun(next);
    setHoverCell(null);
  }, []);

  const commitPlacement = useCallback(
    (index: number) => {
      if (phaseRef.current !== "playing") return;
      const current = runRef.current;
      const outcome = applyPlacement(current, index);
      if (!outcome) {
        setInvalidCell(index);
        setHoverCell(null);
        pushToast("四条边必须和相邻板块一致；旋转一下手牌试试");
        return;
      }
      runRef.current = outcome.run;
      setRun(outcome.run);
      setLastPlaced(index);
      setInvalidCell(null);
      setHoverCell(null);
      setScorePulse({ id: outcome.run.placedCount, value: outcome.gained });
      if (outcome.completedTask) {
        pushToast(
          `村落委托完成！翻开一张奖励板块${
            outcome.rewardDrawn ? " · 已加入手牌" : ""
          }`,
        );
      } else if (outcome.matched === 4) {
        pushToast("四边全匹配，额外 +50");
      }
      if (outcome.endReason) {
        finishRun(outcome.run, outcome.endReason);
      }
    },
    [finishRun, pushToast],
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (lastPlaced === null) return;
    const timer = window.setTimeout(() => setLastPlaced(null), 900);
    return () => window.clearTimeout(timer);
  }, [lastPlaced]);

  useEffect(() => {
    if (invalidCell === null) return;
    const timer = window.setTimeout(() => setInvalidCell(null), 500);
    return () => window.clearTimeout(timer);
  }, [invalidCell]);

  useEffect(() => {
    if (scorePulse === null) return;
    const timer = window.setTimeout(() => setScorePulse(null), 1000);
    return () => window.clearTimeout(timer);
  }, [scorePulse]);

  useEffect(() => {
    if (phase !== "playing") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    }, 300);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (phaseRef.current !== "playing") return;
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
        rotateSelected();
        return;
      }
      if (event.key >= "1" && event.key <= "3") {
        const index = Number(event.key) - 1;
        const tile = runRef.current.hand[index];
        if (tile) {
          event.preventDefault();
          selectCard(tile.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rotateSelected, selectCard]);

  const rotationDegrees = ((selectedTile?.rotation ?? 0) % 4) * 90;
  const taskInfo = TERRAINS[run.task.terrain] as TerrainInfo;
  const canRotate = phase === "playing" && Boolean(selectedTile);

  const handleCellActivate = useCallback(
    (index: number) => {
      commitPlacement(index);
    },
    [commitPlacement],
  );

  const rootStyle = {
    "--ct-tile-accent": game.accent,
    "--ct-tile-accent-2": game.accent2,
  } as CSSProperties;

  return (
    <div
      className="ct-game ct-tileville"
      data-testid="tileville-game"
      data-phase={phase}
      style={rootStyle}
    >
      <div className="ct-tile-top">
        <div className="ct-brand">
          <span className="ct-kicker">TILEVILLE · 慢筑田园</span>
          <strong>拼一块田，长一座村</strong>
          <small>边缘相合 · 委托翻牌 · 7 × 7 田园</small>
        </div>
        <div className="ct-top-actions">
          <button
            type="button"
            className="ct-tool-btn"
            data-testid="tileville-restart"
            onClick={startRun}
            aria-label="重新开始田园拼图"
          >
            <RestartIcon />
            <span>重开</span>
          </button>
        </div>
      </div>

      <div className="ct-tile-stats" role="group" aria-label="本局数据">
        <div className="ct-stat ct-stat-primary">
          <small>得分</small>
          <span>
            <b data-testid="tileville-score">{run.score}</b>
            <em>分</em>
          </span>
        </div>
        <div className="ct-stat">
          <small>剩余板块</small>
          <span>
            <b>{run.deck.length}</b>
            <em>组</em>
          </span>
        </div>
        <div className="ct-stat">
          <small>已拼放</small>
          <span>
            <b>{run.placedCount}</b>
            <em>块</em>
          </span>
        </div>
        <div className="ct-stat">
          <small>用时</small>
          <span>
            <b className="ct-mono">{formatClock(elapsed)}</b>
          </span>
        </div>
      </div>

      <section className={`ct-task-card ct-task-${run.task.terrain}`} aria-label="当前村落委托">
        <div className="ct-task-head">
          <span className="ct-task-icon" aria-hidden="true">
            {taskInfo.short}
          </span>
          <div className="ct-task-copy">
            <small>村落委托 · 第 {run.tasksDone + 1} 项</small>
            <b>
              匹配 {run.task.target} 条{taskInfo.label}边
            </b>
          </div>
          <span className="ct-task-reward">+{run.task.reward}</span>
        </div>
        <div
          className="ct-task-track"
          role="progressbar"
          aria-label={`${taskInfo.label}委托进度`}
          aria-valuemin={0}
          aria-valuemax={run.task.target}
          aria-valuenow={progress}
        >
          <i style={{ width: `${(progress / run.task.target) * 100}%` }} />
        </div>
        <div className="ct-task-foot">
          <span>
            进度 {progress} / {run.task.target}
          </span>
          <span>
            最高 {shownBest} · 已完成 {run.tasksDone} 个委托
          </span>
        </div>
      </section>

      <div className="ct-tileville-board" data-testid="tileville-board">
        <div className="ct-board-frame">
          <div
            className="ct-board-grid"
            role="group"
            aria-label="7 × 7 田园棋盘，发光的空格可以放置当前板块"
          >
            {Array.from({ length: BOARD_CELLS }, (_, index) => {
              const placed = run.board[index] ?? null;
              if (placed) {
                return (
                  <div
                    key={index}
                    className={`ct-board-cell ct-cell-filled${
                      lastPlaced === index ? " ct-cell-new" : ""
                    }${placed.bonus ? " ct-cell-bonus" : ""}`}
                    role="img"
                    aria-label={`${describeCell(index)}：${edgeDescription(
                      placed.edges,
                    )}${placed.bonus ? "，奖励板块" : ""}`}
                  >
                    <TileFace
                      edges={placed.edges}
                      bonus={placed.bonus}
                      showCenter
                    />
                    <span className="ct-cell-index" aria-hidden="true">
                      {placed.tileId}
                    </span>
                  </div>
                );
              }
              const isFrontier = frontier.includes(index);
              if (!isFrontier) {
                return (
                  <div
                    key={index}
                    className="ct-board-cell ct-cell-void"
                    aria-hidden="true"
                  />
                );
              }
              const legal = legalCells.has(index);
              const canAnyRotation = rotatedOptions.has(index);
              const isHovered = hoverCell === index;
              return (
                <button
                  key={index}
                  type="button"
                  className={`ct-board-cell ct-cell-open${
                    legal ? " ct-is-legal" : ""
                  }${canAnyRotation && !legal ? " ct-needs-rotate" : ""}${
                    isHovered ? " ct-is-hovered" : ""
                  }${invalidCell === index ? " ct-is-invalid" : ""}`}
                  disabled={phase !== "playing"}
                  onClick={() => handleCellActivate(index)}
                  onPointerEnter={() => setHoverCell(index)}
                  onPointerLeave={() =>
                    setHoverCell((current) => (current === index ? null : current))
                  }
                  onFocus={() => setHoverCell(index)}
                  onBlur={() => setHoverCell((current) => (current === index ? null : current))}
                  aria-label={`${describeCell(index)}，空格，${
                    legal
                      ? "当前方向可以放置"
                      : canAnyRotation
                        ? "旋转手牌后可以放置"
                        : "当前手牌无法匹配"
                  }`}
                >
                  {legal && selectedEdges ? (
                    <span className="ct-cell-ghost" aria-hidden="true">
                      <TileFace edges={selectedEdges} showCenter={false} />
                    </span>
                  ) : (
                    <span className="ct-cell-plus" aria-hidden="true">
                      {canAnyRotation ? "↻" : "+"}
                    </span>
                  )}
                  {isHovered && legal ? (
                    <span className="ct-cell-gain" aria-hidden="true">
                      +{12 * countLegalSides(run.board, index, selectedEdges)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="ct-board-toolbar">
            <span>
              {selectedEdges
                ? `当前方向可放 ${legalCells.size} 处`
                : "手牌用完了"}
            </span>
            <span>
              {rotatedOptions.size > 0
                ? `旋转后最多 ${rotatedOptions.size} 个落点`
                : "没有可落的位置"}
            </span>
          </div>

          {scorePulse ? (
            <div className="ct-score-pulse" key={scorePulse.id} aria-hidden="true">
              +{scorePulse.value}
            </div>
          ) : null}

          {toast ? (
            <div className="ct-toast" role="status" key={toast.id}>
              {toast.text}
            </div>
          ) : null}

          {phase === "ready" ? (
            <div className="ct-overlay" data-testid="tileville-overlay">
              <div className="ct-start-card">
                <span className="ct-kicker">TILEVILLE / 田园物语</span>
                <h2>拼一块田，长一座村</h2>
                <p>
                  旋转手牌，让相邻板块的森林、田野、河流、村庄边缘一致。
                  匹配越多得分越高；完成村落委托会翻开一张新板块。
                </p>
                <div className="ct-start-tiles" aria-hidden="true">
                  <TileFace edges={SAMPLE_EDGES} />
                  <TileFace edges={[2, 2, 1, 0]} />
                  <TileFace edges={[3, 1, 3, 0]} />
                </div>
                <div className="ct-terrain-legend" aria-label="地形图例">
                  {TERRAINS.map((terrain, index) => (
                    <span key={terrain.label}>
                      <i
                        className={`ct-terrain-dot ct-terrain-${index}`}
                        aria-hidden="true"
                      />
                      {terrain.label}
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  className="ct-primary"
                  data-testid="tileville-start"
                  onClick={startRun}
                >
                  开始拼图
                </button>
                <small className="ct-secondary-note">
                  手牌 3 张 · 无位置可放时结束 · 最高分保存在本机
                </small>
              </div>
            </div>
          ) : null}

          {phase === "over" ? (
            <div
              className="ct-overlay ct-overlay-end"
              data-testid="tileville-over"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ct-tileville-over-title"
            >
              <div className="ct-start-card">
                <span className="ct-kicker">田园已完工 / {run.reason}</span>
                <h2 id="ct-tileville-over-title">
                  {newBest ? "新的田园纪录" : "这一片田园先到这里"}
                </h2>
                <p>
                  {newBest
                    ? "每一块都接得恰到好处，村庄又长大了一点。"
                    : "没有可放置的位置了。下一次可以把边缘留得更从容一些。"}
                </p>
                <div className="ct-result-grid">
                  <span>
                    <small>最终得分</small>
                    <b>{run.score}</b>
                  </span>
                  <span>
                    <small>已拼板块</small>
                    <b>{run.placedCount}</b>
                  </span>
                  <span>
                    <small>最高纪录</small>
                    <b>{shownBest}</b>
                  </span>
                </div>
                <p className="ct-end-reason">
                  完成 {run.tasksDone} 个村落委托 · 用时 {formatClock(elapsed)} ·{" "}
                  {run.reason}
                </p>
                <div className="ct-end-actions">
                  <button
                    type="button"
                    className="ct-primary"
                    data-testid="tileville-play-again"
                    onClick={startRun}
                  >
                    再拼一座村
                  </button>
                  <span className="ct-secondary-note">
                    右侧「重开」也可以随时开始
                  </span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <section className="ct-hand-section" aria-label="手牌与旋转">
        <div className="ct-hand-head">
          <div>
            <span className="ct-kicker">HAND · 手牌</span>
            <b className="ct-hand-title">
              {run.hand.length} / 3
              <em>{selectedTile ? ` · 板块 #${selectedTile.id}` : ""}</em>
            </b>
          </div>
          <button
            type="button"
            className="ct-rotate-btn"
            onClick={rotateSelected}
            disabled={!canRotate}
            aria-label={`将选中的手牌顺时针旋转 90 度，当前 ${rotationDegrees} 度`}
            title="旋转选中的手牌（快捷键 R）"
          >
            <RotateIcon />
            <span>旋转</span>
            <b>{rotationDegrees}°</b>
          </button>
        </div>

        <div className="ct-hand" data-testid="tileville-hand" aria-label="三张手牌">
          {run.hand.length === 0 ? (
            <div className="ct-hand-empty">
              <b>手牌用完了</b>
              <small>这局还能完成吗？</small>
            </div>
          ) : (
            run.hand.map((tile, index) => {
              const active = selectedTile?.id === tile.id;
              const edges = rotateEdges(tile.edges, tile.rotation);
              return (
                <button
                  key={tile.id}
                  type="button"
                  className={`ct-hand-card${active ? " ct-is-active" : ""}${
                    tile.bonus ? " ct-is-bonus" : ""
                  }`}
                  onClick={() => selectCard(tile.id)}
                  disabled={phase !== "playing"}
                  aria-pressed={active}
                  aria-label={`第 ${index + 1} 张手牌：${edgeDescription(
                    tile.edges,
                    tile.rotation,
                  )}，已旋转 ${(tile.rotation % 4) * 90} 度${
                    tile.bonus ? "，委托奖励板块" : ""
                  }`}
                >
                  <span className="ct-hand-number" aria-hidden="true">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  {tile.bonus ? (
                    <span className="ct-hand-bonus" aria-hidden="true">
                      委托牌
                    </span>
                  ) : null}
                  <span className="ct-hand-art">
                    <TileFace edges={edges} bonus={tile.bonus} />
                  </span>
                  <span className="ct-hand-foot">
                    <span className="ct-hand-edgebar" aria-hidden="true">
                      {edges.map((terrain, edgeIndex) => (
                        <i
                          key={`${edgeIndex}-${terrain}`}
                          className={`ct-terrain-${terrain}`}
                        />
                      ))}
                    </span>
                    <span>{tile.rotation === 0 ? "原方向" : `${tile.rotation * 90}°`}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="ct-hand-help">
          <span>点手牌选中 · 旋转按钮调整四边 · 点发光空格落子</span>
          <span className="ct-terrain-legend ct-terrain-legend-compact">
            {TERRAINS.map((terrain) => (
              <i
                key={terrain.label}
                className={`ct-terrain-dot ct-terrain-${TERRAINS.indexOf(terrain)}`}
                title={terrain.label}
                aria-label={terrain.label}
              />
            ))}
          </span>
        </div>
      </section>

      <p className="ct-hint">
        <span>
          相邻边缘必须一致：森林接森林、河流接河流。一次匹配的边越多分数越高；
          完成委托时会把一张奖励板块翻进手牌。快捷键：1 / 2 / 3 选牌，R 旋转。
        </span>
      </p>
    </div>
  );
}

/** 仅用于棋盘悬浮提示的边数预览。 */
function countLegalSides(
  board: Array<PlacedTile | null>,
  index: number,
  edges: EdgeTuple | null,
): number {
  if (!edges) return 0;
  let count = 0;
  for (const link of EDGE_LINKS) {
    const neighbor = neighborIndex(index, link.dx, link.dy);
    if (neighbor === null) continue;
    const existing = board[neighbor];
    if (existing && existing.edges[link.opposite] === edges[EDGE_LINKS.indexOf(link)]) {
      count += 1;
    }
  }
  return count;
}
