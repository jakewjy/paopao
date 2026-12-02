import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./survivor.css";

/* -------------------------------------------------------------------------- */
/*  怪潮幸存者 · 规则与状态                                                     */
/* -------------------------------------------------------------------------- */

type Phase = "ready" | "playing" | "upgrade" | "paused" | "won" | "lost";

type UpgradeId =
  | "haste"
  | "power"
  | "stride"
  | "vitality"
  | "multishot"
  | "pierce"
  | "area"
  | "regen";

type UpgradeMeta = {
  id: UpgradeId;
  name: string;
  en: string;
  glyph: string;
  color: string;
  description: string;
};

type UpgradeChoice = UpgradeMeta & { stacks: number };

type Player = {
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  fireInterval: number;
  shots: number;
  pierce: number;
  area: number;
  regen: number;
  invuln: number;
  facing: number;
};

type MonsterKind = "crawler" | "sprinter" | "brute" | "boss";

type Monster = {
  id: number;
  kind: MonsterKind;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  xp: number;
  color: string;
  name?: string;
  seed: number;
  wobble: number;
  hitFlash: number;
  knockX: number;
  knockY: number;
  dead: boolean;
};

type Bullet = {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  hitsLeft: number;
  life: number;
};

type XpOrb = {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  value: number;
  spin: number;
  seed: number;
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  spin: number;
  shape: "dot" | "shard";
};

type FloatingText = {
  x: number;
  y: number;
  vy: number;
  life: number;
  max: number;
  text: string;
  color: string;
  size: number;
};

type Shockwave = {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  max: number;
  color: string;
  width: number;
};

type Announcement = {
  title: string;
  sub: string;
  color: string;
  until: number;
};

type Run = {
  phase: Phase;
  elapsed: number;
  kills: number;
  bossKills: number;
  level: number;
  xp: number;
  xpNeed: number;
  upgrades: UpgradeId[];
  pendingUpgrades: number;
  player: Player;
  monsters: Monster[];
  bullets: Bullet[];
  orbs: XpOrb[];
  particles: Particle[];
  texts: FloatingText[];
  waves: Shockwave[];
  spawnTimer: number;
  fireTimer: number;
  nextBossAt: number;
  bossIndex: number;
  shake: number;
  hitFlash: number;
  shotFlash: number;
  announce: Announcement | null;
  nextId: number;
};

type HudBoss = {
  name: string;
  hp: number;
  maxHp: number;
  count: number;
};

type Hud = {
  hp: number;
  maxHp: number;
  level: number;
  xp: number;
  xpNeed: number;
  remainingMs: number;
  kills: number;
  bossKills: number;
  score: number;
  upgrades: number;
  boss: HudBoss | null;
};

type ResultView = {
  win: boolean;
  durationMs: number;
  kills: number;
  bossKills: number;
  score: number;
  newBest: boolean;
};

type Controls = {
  keys: Set<string>;
  joyX: number;
  joyY: number;
  dragX: number;
  dragY: number;
};

type Size = { w: number; h: number };

const MATCH_SECONDS = 300;
const MAX_UPGRADES = 6;
const PLAYER_RADIUS = 15;
const PLAYER_BASE_HP = 100;
const MAX_MONSTERS = 96;
const MAX_BULLETS = 220;
const MAX_ORBS = 160;
const MAX_PARTICLES = 280;
const BEST_PREFIX = "paopao:survivor-best:v1";
const JOY_MAX = 32;
const DRAG_MAX = 54;

const UPGRADES: Record<UpgradeId, UpgradeMeta> = {
  haste: {
    id: "haste",
    name: "过载扳机",
    en: "OVERCLOCK",
    glyph: "⚡",
    color: "#fbbf24",
    description: "自动炮间隔缩短 14%，弹幕倾泻得更快。",
  },
  power: {
    id: "power",
    name: "灼热弹芯",
    en: "HOT CORE",
    glyph: "✦",
    color: "#fb7185",
    description: "每发子弹伤害提升 30%，硬壳怪也扛不住。",
  },
  stride: {
    id: "stride",
    name: "轻步底盘",
    en: "LIGHT STEP",
    glyph: "➤",
    color: "#38bdf8",
    description: "移动速度提升 9%，从怪潮缝隙里穿过去。",
  },
  vitality: {
    id: "vitality",
    name: "共生护甲",
    en: "SYMBIOARM",
    glyph: "♥",
    color: "#f87171",
    description: "生命上限增加 24，并立刻回复 24 点生命。",
  },
  multishot: {
    id: "multishot",
    name: "分光枪管",
    en: "SPLIT BEAM",
    glyph: "⋰",
    color: "#c4b5fd",
    description: "每次开火多发射 1 枚子弹，覆盖更宽的角度。",
  },
  pierce: {
    id: "pierce",
    name: "穿透棱镜",
    en: "PHASE LENS",
    glyph: "➹",
    color: "#22d3ee",
    description: "子弹可以额外穿透 1 个目标，串起整条怪线。",
  },
  area: {
    id: "area",
    name: "潮汐场域",
    en: "TIDE FIELD",
    glyph: "◎",
    color: "#34d399",
    description: "弹体与经验拾取范围扩大 20%。",
  },
  regen: {
    id: "regen",
    name: "再生孢子",
    en: "BIO SPORE",
    glyph: "＋",
    color: "#a3e635",
    description: "每秒回复 0.7 点生命，长时间拉扯更稳。",
  },
};

const UPGRADE_IDS: UpgradeId[] = [
  "haste",
  "power",
  "stride",
  "vitality",
  "multishot",
  "pierce",
  "area",
  "regen",
];

const BOSS_NAMES = ["苔冠监工", "裂潮巨像", "噬光巢母", "终潮女王"];

/** 用固定的正弦噪声铺一点漂浮孢子，避免每帧随机闪烁。 */
const SPORES = Array.from({ length: 42 }, (_, index) => {
  const noise = (seed: number) => {
    const value = Math.sin(seed * 12.9898) * 43758.5453;
    return value - Math.floor(value);
  };
  return {
    x: noise(index + 1),
    y: noise(index + 67),
    r: 0.7 + noise(index + 131) * 1.8,
    alpha: 0.08 + noise(index + 211) * 0.2,
    phase: noise(index + 307) * Math.PI * 2,
    speed: 0.45 + noise(index + 401) * 0.9,
  };
});

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function xpNeeded(level: number): number {
  return 22 + (Math.max(1, level) - 1) * 18;
}

function scoreFor(run: Run): number {
  return (
    Math.floor(run.elapsed) * 4 +
    run.kills * 12 +
    run.bossKills * 280
  );
}

/** 最高分只存本地，服务端最佳成绩仍在 props.stat 中显示。 */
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

function createPlayer(w: number, h: number): Player {
  return {
    x: w / 2,
    y: h / 2,
    radius: PLAYER_RADIUS,
    hp: PLAYER_BASE_HP,
    maxHp: PLAYER_BASE_HP,
    speed: 184,
    damage: 16,
    fireInterval: 0.55,
    shots: 1,
    pierce: 0,
    area: 1,
    regen: 0,
    invuln: 1.2,
    facing: -Math.PI / 2,
  };
}

function createRun(phase: Phase, w: number, h: number): Run {
  return {
    phase,
    elapsed: 0,
    kills: 0,
    bossKills: 0,
    level: 1,
    xp: 0,
    xpNeed: xpNeeded(1),
    upgrades: [],
    pendingUpgrades: 0,
    player: createPlayer(w, h),
    monsters: [],
    bullets: [],
    orbs: [],
    particles: [],
    texts: [],
    waves: [],
    spawnTimer: 1.35,
    fireTimer: 0.25,
    nextBossAt: 60,
    bossIndex: 0,
    shake: 0,
    hitFlash: 0,
    shotFlash: 0,
    announce: null,
    nextId: 1,
  };
}

function upgradeChoices(run: Run): UpgradeChoice[] {
  const pool = [...UPGRADE_IDS];
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return pool.slice(0, 3).map((id) => ({
    ...UPGRADES[id],
    stacks: run.upgrades.filter((item) => item === id).length,
  }));
}

function nearestMonster(run: Run): Monster | null {
  let nearest: Monster | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const monster of run.monsters) {
    if (monster.dead) continue;
    const dx = monster.x - run.player.x;
    const dy = monster.y - run.player.y;
    const distance = dx * dx + dy * dy;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = monster;
    }
  }
  return nearest;
}

function addMonster(
  run: Run,
  kind: MonsterKind,
  x: number,
  y: number,
): Monster | null {
  if (kind !== "boss" && run.monsters.length >= MAX_MONSTERS) return null;

  const time = run.elapsed;
  const bossIndex = Math.max(0, run.bossIndex - 1);
  let radius = 11;
  let hp = 22;
  let speed = 45;
  let damage = 9;
  let xp = 1;
  let color = "#fb7185";

  if (kind === "sprinter") {
    radius = 8.5;
    hp = 15 + time * 0.08;
    speed = 85 + time * 0.15;
    damage = 7;
    xp = 1;
    color = "#e879f9";
  } else if (kind === "brute") {
    radius = 19;
    hp = 76 + time * 0.34;
    speed = 31 + time * 0.04;
    damage = 14;
    xp = 3;
    color = "#f59e0b";
  } else if (kind === "boss") {
    radius = 34 + bossIndex * 2.5;
    hp = 560 + bossIndex * 420 + time * 1.4;
    speed = 25 + bossIndex * 2;
    damage = 22 + bossIndex * 2;
    xp = 20 + bossIndex * 4;
    color = "#fb7185";
  } else {
    hp = 22 + time * 0.16;
    speed = 43 + time * 0.09;
  }

  const monster: Monster = {
    id: run.nextId,
    kind,
    x,
    y,
    radius,
    hp,
    maxHp: hp,
    speed,
    damage,
    xp,
    color,
    seed: Math.random() * 1000,
    wobble: Math.random() * Math.PI * 2,
    hitFlash: 0,
    knockX: 0,
    knockY: 0,
    dead: false,
  };
  run.nextId += 1;
  if (kind === "boss") {
    monster.name = BOSS_NAMES[bossIndex % BOSS_NAMES.length];
    run.announce = {
      title: "精英来袭",
      sub: `${monster.name} 正在靠近`,
      color: "#fda4af",
      until: time + 3.2,
    };
    run.shake = Math.max(run.shake, 5);
  }
  run.monsters.push(monster);
  return monster;
}

function spawnHorde(run: Run, w: number, h: number) {
  if (run.monsters.length >= MAX_MONSTERS) return;

  const difficulty = clamp(run.elapsed / MATCH_SECONDS, 0, 1);
  const count = Math.min(5, 1 + Math.floor(run.elapsed / 62));
  const margin = 48;

  for (let index = 0; index < count; index += 1) {
    if (run.monsters.length >= MAX_MONSTERS) break;
    const roll = Math.random();
    let kind: MonsterKind = "crawler";
    if (run.elapsed > 72 && roll < 0.2) kind = "brute";
    else if (run.elapsed > 24 && roll < 0.52) kind = "sprinter";

    const edge = Math.floor(Math.random() * 4);
    let x = randomBetween(0, w);
    let y = randomBetween(0, h);
    if (edge === 0) y = -margin;
    else if (edge === 1) x = w + margin;
    else if (edge === 2) y = h + margin;
    else x = -margin;

    if (kind === "brute" && Math.random() < 0.4) {
      x += randomBetween(-36, 36);
      y += randomBetween(-24, 24);
    }
    addMonster(run, kind, x, y);
  }

  const interval = Math.max(0.31, 0.94 - difficulty * 0.61);
  run.spawnTimer = interval * randomBetween(0.82, 1.16);
}

function spawnBoss(run: Run, w: number) {
  run.bossIndex += 1;
  const index = run.bossIndex - 1;
  const x = clamp(
    run.player.x + randomBetween(-w * 0.17, w * 0.17),
    w * 0.2,
    w * 0.8,
  );
  addMonster(run, "boss", x, -66);
  const boss = run.monsters[run.monsters.length - 1];
  if (boss && boss.kind === "boss") {
    run.announce = {
      title: "精英来袭",
      sub: `${BOSS_NAMES[index % BOSS_NAMES.length]} · 击破可获大量核心`,
      color: "#fda4af",
      until: run.elapsed + 3.2,
    };
  }
  run.shake = Math.max(run.shake, 6);
}

function spawnBurst(
  run: Run,
  x: number,
  y: number,
  color: string,
  count: number,
  power = 170,
) {
  for (let index = 0; index < count; index += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = randomBetween(28, power);
    const life = randomBetween(0.28, 0.72);
    run.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life,
      max: life,
      size: randomBetween(1.2, 3.1),
      color,
      spin: Math.random() * Math.PI,
      shape: Math.random() < 0.55 ? "dot" : "shard",
    });
  }
  if (run.particles.length > MAX_PARTICLES) {
    run.particles.splice(0, run.particles.length - MAX_PARTICLES);
  }
}

function pushText(
  run: Run,
  x: number,
  y: number,
  text: string,
  color: string,
  size = 12,
) {
  run.texts.push({
    x,
    y,
    vy: -22,
    life: 0.72,
    max: 0.72,
    text,
    color,
    size,
  });
  if (run.texts.length > 28) run.texts.shift();
}

function pushWave(
  run: Run,
  x: number,
  y: number,
  color: string,
  maxRadius: number,
  width = 2,
) {
  run.waves.push({
    x,
    y,
    radius: 4,
    maxRadius,
    life: 0.5,
    max: 0.5,
    color,
    width,
  });
  if (run.waves.length > 16) run.waves.shift();
}

function damageMonster(run: Run, monster: Monster, amount: number) {
  if (monster.dead) return;
  monster.hp -= amount;
  monster.hitFlash = 0.13;
  const angle = Math.atan2(monster.y - run.player.y, monster.x - run.player.x);
  monster.knockX += Math.cos(angle) * 58;
  monster.knockY += Math.sin(angle) * 58;
  spawnBurst(
    run,
    monster.x + Math.cos(angle) * monster.radius * 0.4,
    monster.y + Math.sin(angle) * monster.radius * 0.4,
    "#fef3c7",
    2,
    74,
  );
  if (Math.random() < 0.62) {
    pushText(
      run,
      monster.x + randomBetween(-5, 5),
      monster.y - monster.radius - 4,
      `${Math.round(amount)}`,
      "#fff7d6",
      11,
    );
  }
  if (monster.hp <= 0) monster.dead = true;
}

function collectDeadMonsters(run: Run) {
  if (!run.monsters.some((monster) => monster.dead)) return;

  const dead = run.monsters.filter((monster) => monster.dead);
  run.monsters = run.monsters.filter((monster) => !monster.dead);

  for (const monster of dead) {
    run.kills += 1;
    if (monster.kind === "boss") {
      run.bossKills += 1;
      run.announce = {
        title: "精英击破",
        sub:
          run.bossKills === run.bossIndex
            ? "怪潮短暂退散 · 继续活下去"
            : "核心已回收 · 下一波仍在靠近",
        color: "#fde68a",
        until: run.elapsed + 2.8,
      };
      run.shake = Math.max(run.shake, 12);
      pushWave(run, monster.x, monster.y, "#fda4af", 150, 4);
      pushWave(run, monster.x, monster.y, "#fde68a", 96, 2);
      spawnBurst(run, monster.x, monster.y, monster.color, 42, 260);
      spawnBurst(run, monster.x, monster.y, "#fde68a", 20, 190);
    } else {
      spawnBurst(run, monster.x, monster.y, monster.color, 12, 150);
      pushWave(run, monster.x, monster.y, monster.color, monster.radius * 3.2);
    }

    const orbCount =
      monster.kind === "boss"
        ? 8
        : monster.kind === "brute"
          ? 2
          : 1;
    const total = Math.max(orbCount, Math.round(monster.xp));
    let remaining = total;
    for (let index = 0; index < orbCount; index += 1) {
      const value =
        index === orbCount - 1
          ? remaining
          : Math.max(1, Math.floor(total / orbCount));
      remaining -= value;
      if (run.orbs.length >= MAX_ORBS) break;
      const angle = Math.random() * Math.PI * 2;
      const speed = randomBetween(18, monster.kind === "boss" ? 95 : 58);
      run.orbs.push({
        id: run.nextId,
        x: monster.x,
        y: monster.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        value,
        spin: Math.random() * Math.PI * 2,
        seed: Math.random() * 100,
      });
      run.nextId += 1;
    }
  }
}

function addExperience(run: Run, value: number): boolean {
  if (run.level > MAX_UPGRADES) {
    run.xp = run.xpNeed;
    return false;
  }
  run.xp += value;
  let leveled = false;
  while (run.level <= MAX_UPGRADES && run.xp >= run.xpNeed) {
    run.xp -= run.xpNeed;
    run.level += 1;
    run.pendingUpgrades += 1;
    run.xpNeed = xpNeeded(run.level);
    leveled = true;
  }
  if (run.level > MAX_UPGRADES) run.xp = run.xpNeed;
  return leveled;
}

function applyUpgrade(run: Run, id: UpgradeId) {
  const player = run.player;
  switch (id) {
    case "haste":
      player.fireInterval = Math.max(0.16, player.fireInterval * 0.86);
      break;
    case "power":
      player.damage *= 1.3;
      break;
    case "stride":
      player.speed = Math.min(318, player.speed * 1.09);
      break;
    case "vitality":
      player.maxHp += 24;
      player.hp = Math.min(player.maxHp, player.hp + 24);
      break;
    case "multishot":
      player.shots += 1;
      break;
    case "pierce":
      player.pierce += 1;
      break;
    case "area":
      player.area = Math.min(2.7, player.area * 1.2);
      break;
    case "regen":
      player.regen = Math.min(4.9, player.regen + 0.7);
      break;
  }
}

function hudSnapshot(run: Run): Hud {
  const bosses = run.monsters.filter(
    (monster) => monster.kind === "boss" && !monster.dead,
  );
  const newestBoss = bosses.length > 0 ? bosses[bosses.length - 1] : null;
  return {
    hp: Math.max(0, run.player.hp),
    maxHp: run.player.maxHp,
    level: run.level,
    xp: Math.max(0, run.xp),
    xpNeed: run.xpNeed,
    remainingMs: Math.max(0, (MATCH_SECONDS - run.elapsed) * 1000),
    kills: run.kills,
    bossKills: run.bossKills,
    score: scoreFor(run),
    upgrades: run.upgrades.length,
    boss: newestBoss
      ? {
          name: newestBoss.name ?? "未知精英",
          hp: Math.max(0, newestBoss.hp),
          maxHp: newestBoss.maxHp,
          count: bosses.length,
        }
      : null,
  };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], [role='textbox']",
    ),
  );
}

function directionForKey(key: string): string | null {
  switch (key) {
    case "w":
    case "arrowup":
      return "up";
    case "s":
    case "arrowdown":
      return "down";
    case "a":
    case "arrowleft":
      return "left";
    case "d":
    case "arrowright":
      return "right";
    default:
      return null;
  }
}

function segmentEntry(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  radius: number,
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fx = x1 - cx;
  const fy = y1 - cy;
  const a = dx * dx + dy * dy;
  if (a < 0.0001) {
    return fx * fx + fy * fy <= radius * radius ? 0 : null;
  }
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  const t1 = (-b - root) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  const t2 = (-b + root) / (2 * a);
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}

/* -------------------------------------------------------------------------- */
/*  Canvas 绘制                                                               */
/* -------------------------------------------------------------------------- */

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  now: number,
) {
  const background = ctx.createLinearGradient(0, 0, 0, h);
  background.addColorStop(0, "#071a17");
  background.addColorStop(0.52, "#04120f");
  background.addColorStop(1, "#020a09");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(
    w * 0.5,
    h * 0.4,
    0,
    w * 0.5,
    h * 0.4,
    Math.max(w, h) * 0.72,
  );
  glow.addColorStop(0, "rgba(45, 212, 191, 0.13)");
  glow.addColorStop(0.5, "rgba(16, 185, 129, 0.045)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(94, 234, 212, 0.055)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < w; x += 48) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = 0; y < h; y += 48) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();

  // 缓慢呼吸的潮汐环，给空旷场地一点纵深。
  ctx.save();
  ctx.translate(w / 2, h / 2);
  const pulse = (Math.sin(now * 0.00045) + 1) / 2;
  for (let index = 1; index <= 3; index += 1) {
    ctx.beginPath();
    ctx.strokeStyle = `rgba(94, 234, 212, ${0.035 + pulse * 0.012})`;
    ctx.lineWidth = 1;
    ctx.arc(0, 0, 58 + index * 74, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  for (const spore of SPORES) {
    const x = spore.x * w + Math.sin(now * 0.00035 + spore.phase) * 16;
    const drift = (now * 0.000004 * spore.speed + spore.y) % 1;
    const y = drift * h;
    ctx.globalAlpha = spore.alpha * (0.75 + 0.25 * Math.sin(now * 0.001 + spore.phase));
    ctx.fillStyle = "#a7f3d0";
    ctx.beginPath();
    ctx.arc(x, y, spore.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const inset = 12;
  const corner = 24;
  ctx.strokeStyle = "rgba(110, 231, 183, 0.26)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(inset, inset + corner);
  ctx.lineTo(inset, inset);
  ctx.lineTo(inset + corner, inset);
  ctx.moveTo(w - inset - corner, inset);
  ctx.lineTo(w - inset, inset);
  ctx.lineTo(w - inset, inset + corner);
  ctx.moveTo(w - inset, h - inset - corner);
  ctx.lineTo(w - inset, h - inset);
  ctx.lineTo(w - inset - corner, h - inset);
  ctx.moveTo(inset + corner, h - inset);
  ctx.lineTo(inset, h - inset);
  ctx.lineTo(inset, h - inset - corner);
  ctx.stroke();
}

function paintMonster(
  ctx: CanvasRenderingContext2D,
  monster: Monster,
  player: Player,
  now: number,
) {
  if (monster.dead) return;

  const flash = monster.hitFlash > 0;
  const bob = Math.sin(now * 0.004 + monster.seed) * 1.25;
  const angleToPlayer = Math.atan2(
    player.y - monster.y,
    player.x - monster.x,
  );

  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.ellipse(
    monster.x,
    monster.y + monster.radius * 0.72,
    monster.radius * 0.92,
    monster.radius * 0.34,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.translate(monster.x, monster.y + bob);

  if (monster.kind === "boss") {
    const aura = ctx.createRadialGradient(
      0,
      0,
      monster.radius * 0.4,
      0,
      0,
      monster.radius * 2.2,
    );
    aura.addColorStop(0, "rgba(251, 113, 133, 0.2)");
    aura.addColorStop(1, "rgba(251, 113, 133, 0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, monster.radius * 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.strokeStyle = "rgba(253, 164, 175, 0.48)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 7]);
    ctx.lineDashOffset = -now * 0.012;
    ctx.beginPath();
    ctx.arc(0, 0, monster.radius + 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (monster.kind === "sprinter") {
    ctx.globalAlpha = 0.25;
    ctx.strokeStyle = monster.color;
    ctx.lineWidth = 2;
    for (let index = 0; index < 3; index += 1) {
      const side = (index - 1) * 5;
      ctx.beginPath();
      ctx.moveTo(
        -Math.cos(angleToPlayer) * (monster.radius + 4) - Math.sin(angleToPlayer) * side,
        -Math.sin(angleToPlayer) * (monster.radius + 4) + Math.cos(angleToPlayer) * side,
      );
      ctx.lineTo(
        -Math.cos(angleToPlayer) * (monster.radius + 18) - Math.sin(angleToPlayer) * side,
        -Math.sin(angleToPlayer) * (monster.radius + 18) + Math.cos(angleToPlayer) * side,
      );
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  const sides =
    monster.kind === "boss"
      ? 12
      : monster.kind === "brute"
        ? 9
        : monster.kind === "sprinter"
          ? 4
          : 7;
  const spike =
    monster.kind === "brute"
      ? 0.18
      : monster.kind === "boss"
        ? 0.12
        : monster.kind === "sprinter"
          ? 0.08
          : 0.055;

  ctx.beginPath();
  for (let index = 0; index < sides; index += 1) {
    const pointAngle =
      (index / sides) * Math.PI * 2 +
      Math.sin(now * 0.0012 + monster.seed) * 0.035;
    const odd = index % 2 === 0 ? 0 : spike;
    const radius =
      monster.radius *
      (1 + odd + Math.sin(pointAngle * 3 + monster.wobble) * 0.025);
    const x = Math.cos(pointAngle) * radius;
    const y = Math.sin(pointAngle) * radius;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = flash ? "#fff7ed" : monster.color;
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, monster.radius * 0.09);
  ctx.strokeStyle = flash
    ? "#ffffff"
    : monster.kind === "boss"
      ? "rgba(255, 228, 230, 0.55)"
      : "rgba(4, 13, 11, 0.5)";
  ctx.stroke();

  // 一层偏上的浅色高光。
  ctx.save();
  ctx.globalAlpha = flash ? 0 : monster.kind === "boss" ? 0.2 : 0.14;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.ellipse(
    -monster.radius * 0.22,
    -monster.radius * 0.34,
    monster.radius * 0.51,
    monster.radius * 0.29,
    -0.45,
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();

  if (monster.kind === "crawler") {
    ctx.strokeStyle = flash ? "#ffffff" : monster.color;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 2;
    for (let index = -1; index <= 1; index += 1) {
      const wag = Math.sin(now * 0.008 + index * 2 + monster.seed) * 2.6;
      ctx.beginPath();
      ctx.moveTo(index * 5, monster.radius * 0.6);
      ctx.quadraticCurveTo(
        index * 7 + wag,
        monster.radius * 1,
        index * 5 - wag,
        monster.radius * 1.25,
      );
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  if (monster.kind === "brute" || monster.kind === "boss") {
    ctx.fillStyle = flash ? "#ffffff" : "#ffe4e6";
    ctx.beginPath();
    ctx.moveTo(-monster.radius * 0.58, -monster.radius * 0.67);
    ctx.lineTo(-monster.radius * 0.78, -monster.radius * 1.05);
    ctx.lineTo(-monster.radius * 0.2, -monster.radius * 0.84);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(monster.radius * 0.58, -monster.radius * 0.67);
    ctx.lineTo(monster.radius * 0.78, -monster.radius * 1.05);
    ctx.lineTo(monster.radius * 0.2, -monster.radius * 0.84);
    ctx.closePath();
    ctx.fill();
  }

  if (monster.kind === "boss") {
    const r = monster.radius;
    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.moveTo(-r * 0.52, -r * 0.82);
    ctx.lineTo(-r * 0.4, -r * 1.23);
    ctx.lineTo(-r * 0.14, -r * 0.95);
    ctx.lineTo(r * 0.02, -r * 1.36);
    ctx.lineTo(r * 0.18, -r * 0.96);
    ctx.lineTo(r * 0.43, -r * 1.2);
    ctx.lineTo(r * 0.52, -r * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(120, 53, 15, 0.6)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // 眼睛朝玩家方向看，boss 多一只额心竖眼。
  const lookX = Math.cos(angleToPlayer);
  const lookY = Math.sin(angleToPlayer);
  const perpX = -lookY;
  const perpY = lookX;
  const eyeRadius = Math.max(2, monster.radius * (monster.kind === "boss" ? 0.18 : 0.14));
  const eyeSpread = monster.radius * 0.29;
  const eyeForward = monster.radius * 0.27;
  for (const side of [-1, 1]) {
    const ex = lookX * eyeForward + perpX * eyeSpread * side;
    const ey = lookY * eyeForward + perpY * eyeSpread * side;
    ctx.beginPath();
    ctx.fillStyle = flash ? "#3f0a16" : "#fff7ed";
    ctx.arc(ex, ey, eyeRadius, 0, Math.PI * 2);
    ctx.fill();
    if (!flash) {
      ctx.beginPath();
      ctx.fillStyle = monster.kind === "boss" ? "#9f1239" : "#431407";
      ctx.arc(
        ex + lookX * eyeRadius * 0.38,
        ey + lookY * eyeRadius * 0.38,
        eyeRadius * 0.42,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  if (monster.kind === "boss") {
    ctx.beginPath();
    ctx.fillStyle = flash ? "#3f0a16" : "#fef2f2";
    ctx.arc(0, -monster.radius * 0.42, eyeRadius * 0.82, 0, Math.PI * 2);
    ctx.fill();
    if (!flash) {
      ctx.beginPath();
      ctx.fillStyle = "#9f1239";
      ctx.arc(0, -monster.radius * 0.4, eyeRadius * 0.38, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (
    (monster.kind === "boss" || monster.kind === "brute") &&
    monster.hp < monster.maxHp
  ) {
    const width =
      monster.kind === "boss"
        ? Math.max(72, monster.radius * 2.25)
        : monster.radius * 1.9;
    const y = monster.kind === "boss" ? -monster.radius * 1.7 : -monster.radius - 9;
    ctx.fillStyle = "rgba(3, 10, 8, 0.8)";
    roundedRect(ctx, -width / 2, y, width, 4, 2);
    ctx.fill();
    ctx.fillStyle = monster.kind === "boss" ? "#fb7185" : "#fbbf24";
    roundedRect(
      ctx,
      -width / 2,
      y,
      width * clamp(monster.hp / monster.maxHp, 0, 1),
      4,
      2,
    );
    ctx.fill();
  }

  ctx.restore();
}

function paintPlayer(
  ctx: CanvasRenderingContext2D,
  player: Player,
  now: number,
  shotFlash: number,
) {
  const blink =
    player.invuln > 0 && Math.floor(now / 95) % 2 === 0 ? 0.45 : 1;
  const bob = Math.sin(now * 0.0045) * 1.4;

  ctx.save();
  ctx.globalAlpha = 0.34;
  ctx.fillStyle = "#000000";
  ctx.beginPath();
  ctx.ellipse(player.x, player.y + 16, 16, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = blink;

  ctx.translate(player.x, player.y + bob);

  const aura = ctx.createRadialGradient(0, 0, 3, 0, 0, 44);
  aura.addColorStop(0, "rgba(253, 230, 138, 0.2)");
  aura.addColorStop(0.5, "rgba(45, 212, 191, 0.1)");
  aura.addColorStop(1, "rgba(45, 212, 191, 0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.fill();

  if (player.invuln > 0) {
    ctx.save();
    ctx.strokeStyle = "rgba(254, 240, 138, 0.52)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 5]);
    ctx.lineDashOffset = -now * 0.02;
    ctx.beginPath();
    ctx.arc(0, 0, player.radius + 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 围巾朝移动/瞄准的反方向飘。
  const back = player.facing + Math.PI;
  const swing = Math.sin(now * 0.01) * 4;
  ctx.strokeStyle = "#f97316";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(Math.cos(back) * 6, Math.sin(back) * 6);
  ctx.quadraticCurveTo(
    Math.cos(back + 0.4) * 16 + swing * 0.2,
    Math.sin(back + 0.4) * 16 - swing,
    Math.cos(back + 0.7) * 25 + swing,
    Math.sin(back + 0.7) * 25,
  );
  ctx.stroke();
  ctx.strokeStyle = "rgba(251, 146, 60, 0.38)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(Math.cos(back) * 7, Math.sin(back) * 7 + 4);
  ctx.quadraticCurveTo(
    Math.cos(back + 0.32) * 16,
    Math.sin(back + 0.32) * 16 + 7,
    Math.cos(back + 0.52) * 23,
    Math.sin(back + 0.52) * 23 + 4,
  );
  ctx.stroke();

  const body = ctx.createRadialGradient(-5, -7, 1, 0, 0, player.radius + 1);
  body.addColorStop(0, "#ecfeff");
  body.addColorStop(0.25, "#5eead4");
  body.addColorStop(0.72, "#0f766e");
  body.addColorStop(1, "#042f2e");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, player.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(204, 251, 241, 0.84)";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 面罩和朝向。
  ctx.save();
  ctx.rotate(player.facing);
  ctx.fillStyle = "rgba(4, 47, 46, 0.78)";
  ctx.beginPath();
  ctx.ellipse(5.2, 0, 7.2, 8.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fef3c7";
  ctx.beginPath();
  ctx.arc(8.2, -2.6, 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0f766e";
  ctx.beginPath();
  ctx.arc(9.1, -2.6, 0.9, 0, Math.PI * 2);
  ctx.fill();

  // 小炮管。
  ctx.fillStyle = "#f8d477";
  roundedRect(ctx, 12, -2.2, 13, 4.4, 2.2);
  ctx.fill();
  ctx.strokeStyle = "rgba(69, 26, 3, 0.62)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.beginPath();
  ctx.arc(-4, -7, 2.4, 0, Math.PI * 2);
  ctx.fill();

  if (shotFlash > 0) {
    ctx.save();
    ctx.rotate(player.facing);
    ctx.globalAlpha = Math.min(1, shotFlash);
    ctx.fillStyle = "#fef9c3";
    ctx.beginPath();
    ctx.moveTo(24, 0);
    ctx.lineTo(31, -5);
    ctx.lineTo(29, 0);
    ctx.lineTo(31, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

function paintBullet(ctx: CanvasRenderingContext2D, bullet: Bullet) {
  const speed = Math.hypot(bullet.vx, bullet.vy) || 1;
  const tail = clamp(13 + bullet.radius * 1.8, 14, 28);
  const tx = bullet.x - (bullet.vx / speed) * tail;
  const ty = bullet.y - (bullet.vy / speed) * tail;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = "rgba(251, 191, 36, 0.4)";
  ctx.lineWidth = Math.max(2, bullet.radius * 1.45);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(bullet.x, bullet.y);
  ctx.stroke();

  ctx.fillStyle = "rgba(253, 230, 138, 0.18)";
  ctx.beginPath();
  ctx.arc(bullet.x, bullet.y, bullet.radius * 2.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#fffbeb";
  ctx.beginPath();
  ctx.arc(bullet.x, bullet.y, bullet.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#fbbf24";
  ctx.beginPath();
  ctx.arc(
    bullet.x - (bullet.vx / speed) * 1.8,
    bullet.y - (bullet.vy / speed) * 1.8,
    Math.max(1.2, bullet.radius * 0.48),
    0,
    Math.PI * 2,
  );
  ctx.fill();
  ctx.restore();
}

function paintOrb(ctx: CanvasRenderingContext2D, orb: XpOrb, now: number) {
  const pulse = 0.82 + Math.sin(now * 0.006 + orb.seed) * 0.18;
  ctx.save();
  ctx.translate(orb.x, orb.y);
  ctx.rotate(orb.spin + now * 0.0012);
  ctx.fillStyle = "rgba(110, 231, 183, 0.15)";
  ctx.beginPath();
  ctx.arc(0, 0, 9 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#6ee7b7";
  ctx.beginPath();
  ctx.moveTo(0, -5.2 * pulse);
  ctx.lineTo(4 * pulse, 0);
  ctx.lineTo(0, 5.2 * pulse);
  ctx.lineTo(-4 * pulse, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(236, 253, 245, 0.8)";
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.restore();
}

function paintWaves(ctx: CanvasRenderingContext2D, run: Run) {
  for (const wave of run.waves) {
    ctx.save();
    ctx.globalAlpha = clamp(wave.life / wave.max, 0, 1) * 0.7;
    ctx.strokeStyle = wave.color;
    ctx.lineWidth = wave.width;
    ctx.beginPath();
    ctx.arc(wave.x, wave.y, wave.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function paintParticles(ctx: CanvasRenderingContext2D, run: Run) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const particle of run.particles) {
    const alpha = clamp(particle.life / particle.max, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    if (particle.shape === "shard") {
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.spin + (1 - alpha) * 3);
      ctx.beginPath();
      ctx.moveTo(0, -particle.size * 1.8);
      ctx.lineTo(particle.size, 0);
      ctx.lineTo(0, particle.size * 1.8);
      ctx.lineTo(-particle.size, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function paintTexts(ctx: CanvasRenderingContext2D, run: Run) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const text of run.texts) {
    const alpha = clamp(text.life / text.max, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = text.color;
    ctx.font = `700 ${text.size}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif`;
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = 4;
    ctx.fillText(text.text, text.x, text.y);
  }
  ctx.restore();
}

function paintAnnouncement(
  ctx: CanvasRenderingContext2D,
  run: Run,
  w: number,
  h: number,
) {
  const announcement = run.announce;
  if (!announcement) return;
  const remaining = announcement.until - run.elapsed;
  if (remaining <= 0) return;
  const alpha = clamp(Math.min(1, remaining * 2.4), 0, 1);
  const centerX = w / 2;
  const centerY = h * 0.2;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.globalAlpha = alpha;
  ctx.font =
    '700 20px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
  const titleWidth = ctx.measureText(announcement.title).width;
  ctx.font =
    '500 10px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
  const subWidth = ctx.measureText(announcement.sub).width;
  const boxWidth = Math.min(w - 32, Math.max(titleWidth, subWidth) + 54);
  const boxHeight = 58;

  ctx.fillStyle = "rgba(2, 12, 10, 0.72)";
  roundedRect(
    ctx,
    centerX - boxWidth / 2,
    centerY - boxHeight / 2,
    boxWidth,
    boxHeight,
    14,
  );
  ctx.fill();
  ctx.strokeStyle = "rgba(110, 231, 183, 0.26)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.strokeStyle = announcement.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(centerX - 13, centerY - 19);
  ctx.lineTo(centerX - 19, centerY);
  ctx.lineTo(centerX - 13, centerY + 19);
  ctx.moveTo(centerX + 13, centerY - 19);
  ctx.lineTo(centerX + 19, centerY);
  ctx.lineTo(centerX + 13, centerY + 19);
  ctx.stroke();

  ctx.fillStyle = announcement.color;
  ctx.font =
    '700 19px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
  ctx.fillText(announcement.title, centerX, centerY - 8);
  ctx.fillStyle = "rgba(236, 253, 245, 0.66)";
  ctx.font =
    '500 10px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
  ctx.fillText(announcement.sub, centerX, centerY + 13);
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*  组件                                                                      */
/* -------------------------------------------------------------------------- */

export function SurvivorGame({
  game,
  me,
  variant,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const activeVariant = variant?.trim() ? variant.trim() : game.defaultVariant;
  const variantLabel =
    game.variants.find((item) => item.id === activeVariant)?.label ??
    activeVariant;
  const bestKey = `${BEST_PREFIX}:${me.id}:${activeVariant}`;

  const [boot] = useState<Run>(() => createRun("ready", 640, 420));
  const runRef = useRef<Run>(boot);
  const [phase, setPhase] = useState<Phase>("ready");
  const [hud, setHud] = useState<Hud>(() => hudSnapshot(boot));
  const [ups, setUps] = useState<UpgradeChoice[]>([]);
  const upsRef = useRef<UpgradeChoice[]>([]);
  const [result, setResult] = useState<ResultView | null>(null);
  const [localBest, setLocalBest] = useState<number>(() =>
    readStoredBest(bestKey),
  );
  const [joyActive, setJoyActive] = useState(false);

  const variantStat = stat?.variants.find(
    (item) => item.variant === activeVariant,
  );
  const serverBest = variantStat?.bestScore ?? stat?.bestScore ?? 0;
  const statPlays = variantStat?.plays ?? stat?.plays ?? 0;
  const bestScore = Math.max(serverBest, localBest, hud.score);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef<Size>({ w: 640, h: 420 });
  const hudClockRef = useRef(0);
  const reportedRef = useRef(false);
  const localBestRef = useRef(localBest);
  localBestRef.current = localBest;
  const serverBestRef = useRef(serverBest);
  serverBestRef.current = serverBest;
  const bestKeyRef = useRef(bestKey);
  bestKeyRef.current = bestKey;

  const controlsRef = useRef<Controls>({
    keys: new Set<string>(),
    joyX: 0,
    joyY: 0,
    dragX: 0,
    dragY: 0,
  });
  const joyPointerRef = useRef<number | null>(null);
  const joyCenterRef = useRef({ x: 0, y: 0 });
  const joyKnobRef = useRef<HTMLSpanElement | null>(null);
  const dragPointerRef = useRef<{
    id: number;
    startX: number;
    startY: number;
  } | null>(null);

  const propsRef = useRef({
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  });
  propsRef.current = {
    gameId: game.id,
    variant: activeVariant,
    onResult,
    onNotice,
  };

  const publishHud = useCallback(() => {
    setHud(hudSnapshot(runRef.current));
  }, []);

  const clearControls = useCallback(() => {
    controlsRef.current.keys.clear();
    controlsRef.current.joyX = 0;
    controlsRef.current.joyY = 0;
    controlsRef.current.dragX = 0;
    controlsRef.current.dragY = 0;
    joyPointerRef.current = null;
    dragPointerRef.current = null;
    if (joyKnobRef.current) joyKnobRef.current.style.transform = "";
    setJoyActive(false);
  }, []);

  useEffect(() => {
    setLocalBest(readStoredBest(bestKey));
  }, [bestKey]);

  const finishRun = useCallback(
    (win: boolean) => {
      const run = runRef.current;
      if (run.phase !== "playing" && run.phase !== "paused") return;
      if (win) run.elapsed = MATCH_SECONDS;
      run.phase = win ? "won" : "lost";
      run.announce = null;
      setPhase(run.phase);
      setUps([]);
      upsRef.current = [];
      clearControls();

      const durationMs = Math.round(run.elapsed * 1000);
      const finalScore = scoreFor(run);
      const previousBest = Math.max(
        serverBestRef.current,
        localBestRef.current,
      );
      const newBest = finalScore > previousBest;

      if (finalScore > localBestRef.current) {
        localBestRef.current = finalScore;
        setLocalBest(finalScore);
        writeStoredBest(bestKeyRef.current, finalScore);
      }

      spawnBurst(
        run,
        run.player.x,
        run.player.y,
        win ? "#fde68a" : "#fb7185",
        win ? 34 : 22,
        240,
      );
      pushWave(
        run,
        run.player.x,
        run.player.y,
        win ? "#fde68a" : "#fb7185",
        win ? 128 : 84,
        3,
      );
      setResult({
        win,
        durationMs,
        kills: run.kills,
        bossKills: run.bossKills,
        score: finalScore,
        newBest,
      });
      publishHud();

      if (reportedRef.current) return;
      reportedRef.current = true;
      const props = propsRef.current;
      // 产品约定：胜利用存活秒数结算，失败用击杀数结算。
      props.onResult({
        gameId: props.gameId,
        variant: props.variant,
        mode: "solo",
        result: win ? "win" : "complete",
        score: win ? Math.round(run.elapsed) : run.kills,
        durationMs,
        detail: win
          ? `撑过 05:00 · 击杀 ${run.kills} · 精英 ${run.bossKills}`
          : `存活 ${formatClock(durationMs)} · 击杀 ${run.kills} · 精英 ${run.bossKills}`,
      });
      props.onNotice(
        win
          ? `成功撑过五分钟！击杀 ${run.kills}，已记入战绩`
          : `倒在第 ${Math.min(5, Math.floor(run.elapsed / 60) + 1)} 分钟 · 击杀 ${run.kills}，已记入战绩`,
      );
    },
    [clearControls, publishHud],
  );

  const openUpgrade = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "playing" || run.pendingUpgrades <= 0) return;
    if (run.upgrades.length >= MAX_UPGRADES) {
      run.pendingUpgrades = 0;
      return;
    }
    run.phase = "upgrade";
    clearControls();
    setPhase("upgrade");
    const choices = upgradeChoices(run);
    upsRef.current = choices;
    setUps(choices);
    pushWave(run, run.player.x, run.player.y, "#fde68a", 92, 2);
    publishHud();
  }, [clearControls, publishHud]);

  const startRun = useCallback(() => {
    const size = sizeRef.current;
    const run = createRun(
      "playing",
      size.w > 2 ? size.w : 640,
      size.h > 2 ? size.h : 420,
    );
    run.announce = {
      title: "怪潮将至",
      sub: "移动躲怪 · 武器会自动锁定最近的怪物",
      color: "#a7f3d0",
      until: 3,
    };
    runRef.current = run;
    reportedRef.current = false;
    hudClockRef.current = 0;
    clearControls();
    setResult(null);
    setUps([]);
    upsRef.current = [];
    setPhase("playing");
    publishHud();
  }, [clearControls, publishHud]);

  const pauseRun = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "playing") return;
    run.phase = "paused";
    clearControls();
    setPhase("paused");
    publishHud();
  }, [clearControls, publishHud]);

  const resumeRun = useCallback(() => {
    const run = runRef.current;
    if (run.phase !== "paused") return;
    run.phase = "playing";
    setPhase("playing");
    publishHud();
  }, [publishHud]);

  const togglePause = useCallback(() => {
    if (runRef.current.phase === "playing") pauseRun();
    else if (runRef.current.phase === "paused") resumeRun();
  }, [pauseRun, resumeRun]);

  const chooseUpgrade = useCallback(
    (id: UpgradeId) => {
      const run = runRef.current;
      if (run.phase !== "upgrade") return;
      if (!upsRef.current.some((option) => option.id === id)) return;

      applyUpgrade(run, id);
      run.upgrades.push(id);
      run.pendingUpgrades = Math.max(0, run.pendingUpgrades - 1);
      pushWave(run, run.player.x, run.player.y, UPGRADES[id].color, 72, 2);
      spawnBurst(
        run,
        run.player.x,
        run.player.y,
        UPGRADES[id].color,
        12,
        120,
      );

      if (
        run.pendingUpgrades > 0 &&
        run.upgrades.length < MAX_UPGRADES
      ) {
        const next = upgradeChoices(run);
        upsRef.current = next;
        setUps(next);
      } else {
        run.pendingUpgrades = Math.max(0, run.pendingUpgrades);
        run.phase = "playing";
        setPhase("playing");
        upsRef.current = [];
        setUps([]);
      }
      publishHud();
    },
    [publishHud],
  );

  const updateGame = useCallback(
    (dt: number) => {
      const run = runRef.current;
      if (run.phase !== "playing") return;
      const size = sizeRef.current;
      if (size.w < 2 || size.h < 2) return;

      run.elapsed += dt;
      if (run.elapsed >= MATCH_SECONDS) {
        finishRun(true);
        return;
      }

      const player = run.player;
      run.shake = Math.max(0, run.shake - dt * 34);
      run.hitFlash = Math.max(0, run.hitFlash - dt * 2.5);
      run.shotFlash = Math.max(0, run.shotFlash - dt * 9);
      player.invuln = Math.max(0, player.invuln - dt);

      if (player.regen > 0) {
        player.hp = Math.min(player.maxHp, player.hp + player.regen * dt);
      }

      // 键盘、摇杆、画布拖动三者可以叠加，但总移动速度不会超过 1。
      let moveX = 0;
      let moveY = 0;
      const keys = controlsRef.current.keys;
      if (keys.has("left")) moveX -= 1;
      if (keys.has("right")) moveX += 1;
      if (keys.has("up")) moveY -= 1;
      if (keys.has("down")) moveY += 1;
      moveX += controlsRef.current.joyX + controlsRef.current.dragX;
      moveY += controlsRef.current.joyY + controlsRef.current.dragY;
      const magnitude = Math.hypot(moveX, moveY);
      if (magnitude > 1) {
        moveX /= magnitude;
        moveY /= magnitude;
      }
      if (magnitude > 0.001) {
        const inset = player.radius + 8;
        player.x = clamp(
          player.x + moveX * player.speed * dt,
          inset,
          size.w - inset,
        );
        player.y = clamp(
          player.y + moveY * player.speed * dt,
          inset,
          size.h - inset,
        );
      }

      const target = nearestMonster(run);
      if (target) {
        player.facing = Math.atan2(
          target.y - player.y,
          target.x - player.x,
        );
      } else if (magnitude > 0.12) {
        player.facing = Math.atan2(moveY, moveX);
      }

      run.fireTimer -= dt;
      if (target && run.fireTimer <= 0 && run.bullets.length < MAX_BULLETS) {
        run.fireTimer = player.fireInterval;
        run.shotFlash = 1;
        const baseAngle = Math.atan2(
          target.y - player.y,
          target.x - player.x,
        );
        const count = player.shots;
        const spread = 0.115;
        for (let index = 0; index < count; index += 1) {
          if (run.bullets.length >= MAX_BULLETS) break;
          const offset =
            (index - (count - 1) / 2) * spread +
            randomBetween(-0.018, 0.018);
          const angle = baseAngle + offset;
          const muzzleX = player.x + Math.cos(angle) * 23;
          const muzzleY = player.y + Math.sin(angle) * 23;
          run.bullets.push({
            id: run.nextId,
            x: muzzleX,
            y: muzzleY,
            vx: Math.cos(angle) * 575,
            vy: Math.sin(angle) * 575,
            radius: 3.9 * Math.sqrt(player.area),
            damage: player.damage,
            hitsLeft: 1 + player.pierce,
            life: 1.42,
          });
          run.nextId += 1;
        }
        spawnBurst(run, player.x, player.y, "#fbbf24", 3, 55);
      }

      run.spawnTimer -= dt;
      if (run.spawnTimer <= 0) {
        spawnHorde(run, size.w, size.h);
      }

      while (
        run.elapsed >= run.nextBossAt &&
        run.nextBossAt < MATCH_SECONDS
      ) {
        spawnBoss(run, size.w);
        run.nextBossAt += 60;
      }

      for (const monster of run.monsters) {
        if (monster.dead) continue;
        monster.hitFlash = Math.max(0, monster.hitFlash - dt);
        monster.wobble += dt * (1.8 + (monster.kind === "sprinter" ? 2 : 0.4));
        monster.knockX *= Math.exp(-7 * dt);
        monster.knockY *= Math.exp(-7 * dt);

        const dx = player.x - monster.x;
        const dy = player.y - monster.y;
        const distance = Math.hypot(dx, dy) || 1;
        const nx = dx / distance;
        const ny = dy / distance;
        const tangent =
          monster.kind === "sprinter"
            ? Math.sin(run.elapsed * 5.4 + monster.seed) * 0.4
            : Math.sin(run.elapsed * 2.1 + monster.seed) * 0.08;
        monster.x +=
          (nx * monster.speed + -ny * monster.speed * tangent) * dt +
          monster.knockX * dt;
        monster.y +=
          (ny * monster.speed + nx * monster.speed * tangent) * dt +
          monster.knockY * dt;

        const contactDistance =
          Math.hypot(player.x - monster.x, player.y - monster.y) || 1;
        if (contactDistance < monster.radius + player.radius) {
          const overlap =
            monster.radius + player.radius - contactDistance;
          monster.x -= nx * overlap * 0.48;
          monster.y -= ny * overlap * 0.48;
          if (player.invuln <= 0) {
            player.hp = Math.max(0, player.hp - monster.damage);
            player.invuln = 0.86;
            run.shake = Math.max(
              run.shake,
              monster.kind === "boss" ? 15 : 9,
            );
            run.hitFlash = 1;
            pushText(
              run,
              player.x,
              player.y - 25,
              `-${Math.round(monster.damage)}`,
              "#fecdd3",
              14,
            );
            pushWave(
              run,
              player.x,
              player.y,
              "#fb7185",
              monster.kind === "boss" ? 68 : 38,
              monster.kind === "boss" ? 3 : 2,
            );
            spawnBurst(run, player.x, player.y, "#fb7185", 10, 120);
            player.x = clamp(
              player.x - nx * 6,
              player.radius + 8,
              size.w - player.radius - 8,
            );
            player.y = clamp(
              player.y - ny * 6,
              player.radius + 8,
              size.h - player.radius - 8,
            );
          }
        }
      }

      // 轻量的互相排开，避免怪潮叠成一条直线。
      for (let first = 0; first < run.monsters.length; first += 1) {
        const a = run.monsters[first];
        if (a.dead || a.kind === "boss") continue;
        for (
          let second = first + 1;
          second < run.monsters.length;
          second += 1
        ) {
          const b = run.monsters[second];
          if (b.dead) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const minDistance = (a.radius + b.radius) * 0.78;
          const distanceSq = dx * dx + dy * dy;
          if (distanceSq >= minDistance * minDistance || distanceSq < 0.001) {
            continue;
          }
          const distance = Math.sqrt(distanceSq);
          const push =
            ((minDistance - distance) / minDistance) *
            (b.kind === "boss" ? 0.1 : 0.38);
          const nx = dx / distance;
          const ny = dy / distance;
          a.x -= nx * push * minDistance * 0.52;
          a.y -= ny * push * minDistance * 0.52;
          if (b.kind !== "boss") {
            b.x += nx * push * minDistance * 0.52;
            b.y += ny * push * minDistance * 0.52;
          }
        }
      }

      if (player.hp <= 0) {
        finishRun(false);
        return;
      }

      for (let index = run.bullets.length - 1; index >= 0; index -= 1) {
        const bullet = run.bullets[index];
        const fromX = bullet.x;
        const fromY = bullet.y;
        bullet.x += bullet.vx * dt;
        bullet.y += bullet.vy * dt;
        bullet.life -= dt;

        const candidates: Array<{ monster: Monster; t: number }> = [];
        for (const monster of run.monsters) {
          if (monster.dead) continue;
          const entry = segmentEntry(
            fromX,
            fromY,
            bullet.x,
            bullet.y,
            monster.x,
            monster.y,
            monster.radius + bullet.radius,
          );
          if (entry !== null) candidates.push({ monster, t: entry });
        }
        candidates.sort((a, b) => a.t - b.t);

        for (const candidate of candidates) {
          if (bullet.hitsLeft <= 0) break;
          if (candidate.monster.dead) continue;
          damageMonster(run, candidate.monster, bullet.damage);
          bullet.hitsLeft -= 1;
        }

        const offscreen =
          bullet.x < -30 ||
          bullet.x > size.w + 30 ||
          bullet.y < -30 ||
          bullet.y > size.h + 30;
        if (bullet.hitsLeft <= 0 || bullet.life <= 0 || offscreen) {
          run.bullets.splice(index, 1);
        }
      }

      collectDeadMonsters(run);

      const magnetRange = 62 + player.area * 30;
      for (let index = run.orbs.length - 1; index >= 0; index -= 1) {
        const orb = run.orbs[index];
        const dx = player.x - orb.x;
        const dy = player.y - orb.y;
        const distance = Math.hypot(dx, dy) || 1;
        if (distance < magnetRange) {
          const pull = 300 + (1 - distance / magnetRange) * 620;
          orb.x += (dx / distance) * Math.min(pull, 900) * dt;
          orb.y += (dy / distance) * Math.min(pull, 900) * dt;
        } else {
          orb.x += orb.vx * dt;
          orb.y += orb.vy * dt;
          orb.vx *= Math.exp(-2.2 * dt);
          orb.vy *= Math.exp(-2.2 * dt);
        }
        orb.spin += dt * 1.8;

        if (
          Math.hypot(player.x - orb.x, player.y - orb.y) <
          player.radius + 9
        ) {
          addExperience(run, orb.value);
          run.orbs.splice(index, 1);
          pushWave(run, orb.x, orb.y, "#6ee7b7", 22, 1);
        }
      }

      if (run.pendingUpgrades > 0 && run.upgrades.length < MAX_UPGRADES) {
        openUpgrade();
        return;
      }

      for (let index = run.particles.length - 1; index >= 0; index -= 1) {
        const particle = run.particles[index];
        particle.life -= dt;
        if (particle.life <= 0) {
          run.particles.splice(index, 1);
          continue;
        }
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vx *= Math.exp(-2.4 * dt);
        particle.vy *= Math.exp(-2.4 * dt);
      }

      for (let index = run.texts.length - 1; index >= 0; index -= 1) {
        const text = run.texts[index];
        text.life -= dt;
        text.y += text.vy * dt;
        if (text.life <= 0) run.texts.splice(index, 1);
      }

      for (let index = run.waves.length - 1; index >= 0; index -= 1) {
        const wave = run.waves[index];
        wave.life -= dt;
        wave.radius +=
          (wave.maxRadius - wave.radius) * Math.min(1, dt * 7);
        if (wave.life <= 0) run.waves.splice(index, 1);
      }

      hudClockRef.current += dt;
      if (hudClockRef.current >= 0.1) {
        hudClockRef.current = 0;
        publishHud();
      }
    },
    [finishRun, openUpgrade, publishHud],
  );

  const drawScene = useCallback((now: number) => {
    const ctx = ctxRef.current;
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    const { w, h } = sizeRef.current;
    if (w < 2 || h < 2) return;

    const run = runRef.current;

    ctx.clearRect(0, 0, w, h);
    paintBackground(ctx, w, h, now);

    const shake = run.shake;
    const shakeX = shake > 0 ? Math.sin(now * 0.11) * shake * 0.5 : 0;
    const shakeY = shake > 0 ? Math.cos(now * 0.14) * shake * 0.42 : 0;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    paintWaves(ctx, run);

    for (const orb of run.orbs) paintOrb(ctx, orb, now);

    const target = nearestMonster(run);
    if (target) {
      ctx.save();
      ctx.strokeStyle = "rgba(253, 230, 138, 0.08)";
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 8]);
      ctx.beginPath();
      ctx.moveTo(run.player.x, run.player.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();
      ctx.strokeStyle = "rgba(253, 230, 138, 0.46)";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 7]);
      ctx.lineDashOffset = -now * 0.018;
      ctx.beginPath();
      ctx.arc(target.x, target.y, target.radius + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const bullet of run.bullets) paintBullet(ctx, bullet);

    const sortedMonsters = [...run.monsters].sort(
      (a, b) => a.y - b.y,
    );
    for (const monster of sortedMonsters) {
      paintMonster(ctx, monster, run.player, now);
    }

    paintPlayer(ctx, run.player, now, run.shotFlash);
    paintParticles(ctx, run);
    paintTexts(ctx, run);

    ctx.restore();

    const vignette = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.2,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.72,
    );
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(0, 0, 0, 0.4)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    if (run.hitFlash > 0.01) {
      const hurt = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.25,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.68,
      );
      hurt.addColorStop(0, "rgba(251, 113, 133, 0)");
      hurt.addColorStop(
        1,
        `rgba(251, 113, 133, ${0.34 * Math.min(1, run.hitFlash)})`,
      );
      ctx.fillStyle = hurt;
      ctx.fillRect(0, 0, w, h);
    }

    const hpRatio = run.player.hp / run.player.maxHp;
    if (hpRatio < 0.34 && run.phase === "playing") {
      const danger = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.28,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.7,
      );
      danger.addColorStop(0, "rgba(190, 24, 93, 0)");
      danger.addColorStop(
        1,
        `rgba(190, 24, 93, ${0.2 + Math.sin(now * 0.006) * 0.08})`,
      );
      ctx.fillStyle = danger;
      ctx.fillRect(0, 0, w, h);
    }

    paintAnnouncement(ctx, run, w, h);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctxRef.current = ctx;

      const previous = sizeRef.current;
      sizeRef.current = { w: rect.width, h: rect.height };
      const run = runRef.current;
      if (previous.w < 2 || previous.h < 2) {
        run.player.x = rect.width / 2;
        run.player.y = rect.height / 2;
      } else if (
        Math.abs(previous.w - rect.width) > 1 ||
        Math.abs(previous.h - rect.height) > 1
      ) {
        const sx = rect.width / previous.w;
        const sy = rect.height / previous.h;
        const scalePoint = (point: { x: number; y: number }) => {
          point.x *= sx;
          point.y *= sy;
        };
        scalePoint(run.player);
        for (const monster of run.monsters) scalePoint(monster);
        for (const bullet of run.bullets) scalePoint(bullet);
        for (const orb of run.orbs) scalePoint(orb);
        for (const particle of run.particles) scalePoint(particle);
        for (const text of run.texts) scalePoint(text);
        for (const wave of run.waves) scalePoint(wave);

        const inset = run.player.radius + 8;
        run.player.x = clamp(run.player.x, inset, rect.width - inset);
        run.player.y = clamp(run.player.y, inset, rect.height - inset);
      }
      drawScene(performance.now());
    };

    resize();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(resize)
        : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("orientationchange", resize);
    };
  }, [drawScene]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.033, Math.max(0, (now - last) / 1000));
      last = now;
      if (runRef.current.phase === "playing") updateGame(dt);
      drawScene(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [drawScene, updateGame]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const run = runRef.current;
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
        startRun();
        return;
      }

      if (run.phase === "upgrade") {
        if (key === "1" || key === "2" || key === "3") {
          event.preventDefault();
          const index = Number(key) - 1;
          const choice = upsRef.current[index];
          if (choice) chooseUpgrade(choice.id);
        }
        return;
      }

      if (run.phase === "ready" || run.phase === "won" || run.phase === "lost") {
        if (event.code === "Space" || event.key === "Enter") {
          const target = event.target as HTMLElement | null;
          if (target?.closest("button, a, [role='button']")) return;
          event.preventDefault();
          startRun();
        }
        return;
      }

      if (run.phase === "paused") {
        if (event.code === "Space" || event.key === "Enter") {
          const target = event.target as HTMLElement | null;
          if (target?.closest("button, a, [role='button']")) return;
          event.preventDefault();
          resumeRun();
        }
        return;
      }

      if (run.phase !== "playing") return;
      const direction = directionForKey(key);
      if (direction) {
        event.preventDefault();
        controlsRef.current.keys.add(direction);
      } else if (event.code === "Space") {
        event.preventDefault();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const direction = directionForKey(event.key.toLowerCase());
      if (direction) controlsRef.current.keys.delete(direction);
    };

    const clearKeys = () => {
      controlsRef.current.keys.clear();
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clearKeys);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearKeys);
    };
  }, [chooseUpgrade, resumeRun, startRun, togglePause]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && runRef.current.phase === "playing") pauseRun();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () =>
      document.removeEventListener("visibilitychange", onVisibility);
  }, [pauseRun]);

  const setJoystickKnob = (x: number, y: number) => {
    const knob = joyKnobRef.current;
    if (!knob) return;
    knob.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
  };

  const updateJoystick = (clientX: number, clientY: number) => {
    const dx = clientX - joyCenterRef.current.x;
    const dy = clientY - joyCenterRef.current.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 3) {
      controlsRef.current.joyX = 0;
      controlsRef.current.joyY = 0;
      setJoystickKnob(0, 0);
      return;
    }
    const scale = Math.min(JOY_MAX, distance) / distance;
    const localX = dx * scale;
    const localY = dy * scale;
    const nx = localX / JOY_MAX;
    const ny = localY / JOY_MAX;
    controlsRef.current.joyX = Math.abs(nx) < 0.08 ? 0 : nx;
    controlsRef.current.joyY = Math.abs(ny) < 0.08 ? 0 : ny;
    setJoystickKnob(localX, localY);
  };

  const stopJoystick = () => {
    joyPointerRef.current = null;
    controlsRef.current.joyX = 0;
    controlsRef.current.joyY = 0;
    setJoyActive(false);
    if (joyKnobRef.current) joyKnobRef.current.style.transform = "";
  };

  const handleJoystickDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (runRef.current.phase !== "playing") return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    joyCenterRef.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    joyPointerRef.current = event.pointerId;
    setJoyActive(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 部分 WebView 不支持捕获，松手时 pointerup 仍会清空输入。
    }
    updateJoystick(event.clientX, event.clientY);
  };

  const handleJoystickMove = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (joyPointerRef.current !== event.pointerId) return;
    event.preventDefault();
    updateJoystick(event.clientX, event.clientY);
  };

  const handleJoystickEnd = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (
      joyPointerRef.current !== null &&
      joyPointerRef.current !== event.pointerId
    ) {
      return;
    }
    stopJoystick();
  };

  const handleCanvasDown = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (runRef.current.phase !== "playing") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    dragPointerRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
    controlsRef.current.dragX = 0;
    controlsRef.current.dragY = 0;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 同上，不支持捕获也不影响下一次 pointermove。
    }
  };

  const handleCanvasMove = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    const drag = dragPointerRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const distance = Math.hypot(dx, dy);
    if (distance < 6) {
      controlsRef.current.dragX = 0;
      controlsRef.current.dragY = 0;
      return;
    }
    const scale = Math.min(DRAG_MAX, distance) / distance;
    controlsRef.current.dragX = (dx * scale) / DRAG_MAX;
    controlsRef.current.dragY = (dy * scale) / DRAG_MAX;
  };

  const handleCanvasEnd = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ) => {
    if (dragPointerRef.current?.id !== event.pointerId) return;
    dragPointerRef.current = null;
    controlsRef.current.dragX = 0;
    controlsRef.current.dragY = 0;
  };

  const accentStyle = {
    "--sv-accent": game.accent || "#22c55e",
    "--sv-accent-2": game.accent2 || "#ef4444",
  } as CSSProperties;

  const lowTime = hud.remainingMs <= 45_000;
  const clockMs =
    hud.remainingMs <= 0
      ? 0
      : Math.ceil(hud.remainingMs / 1000) * 1000;
  const hpPercent = clamp((hud.hp / Math.max(1, hud.maxHp)) * 100, 0, 100);
  const xpPercent =
    hud.level > MAX_UPGRADES
      ? 100
      : clamp((hud.xp / Math.max(1, hud.xpNeed)) * 100, 0, 100);
  const canPause = phase === "playing" || phase === "paused";
  const paused = phase === "paused";
  const upgradeNumber = Math.min(MAX_UPGRADES, hud.upgrades + 1);

  return (
    <div
      className={`sv-game sv-phase-${phase}${lowTime && phase === "playing" ? " sv-low-time" : ""}`}
      data-testid="survivor-game"
      style={accentStyle}
    >
      <header className="sv-topline">
        <div className="sv-brand">
          <span className="sv-brand-mark" aria-hidden="true">
            <i />
            <i />
            <b>✦</b>
          </span>
          <div className="sv-brand-copy">
            <small className="sv-eyebrow">SURVIVOR · 05:00</small>
            <b className="sv-title">{game.name || "怪潮幸存者"}</b>
          </div>
        </div>
        <div className="sv-top-actions">
          <span className="sv-mode-chip">
            {variantLabel} · 5 分钟
          </span>
          <button
            type="button"
            className="sv-icon-btn"
            data-testid="survivor-restart"
            onClick={startRun}
            aria-label="重新开始一局"
            title="重开 (R)"
          >
            <Icon name="refresh" size={17} />
          </button>
        </div>
      </header>

      <div
        className={`sv-hud${lowTime && phase === "playing" ? " sv-urgent" : ""}`}
        data-testid="survivor-hud"
      >
        <div className="sv-hud-main">
          <div className="sv-hp">
            <div className="sv-hp-line">
              <span className="sv-hp-label">
                <Icon name="heartFilled" size={13} />
                生命
              </span>
              <b className="sv-hp-value" data-testid="survivor-hp">
                {Math.ceil(hud.hp)}
                <small> / {hud.maxHp}</small>
              </b>
            </div>
            <div
              className="sv-meter sv-hp-track"
              role="progressbar"
              aria-label="生命值"
              aria-valuemin={0}
              aria-valuemax={Math.round(hud.maxHp)}
              aria-valuenow={Math.round(hud.hp)}
            >
              <i style={{ width: `${hpPercent}%` }} />
            </div>
          </div>

          <div
            className="sv-clock"
            role="timer"
            aria-label={`剩余时间 ${formatClock(clockMs)}`}
          >
            <small>剩余</small>
            <b data-testid="survivor-time">
              {formatClock(clockMs)}
            </b>
          </div>

          <div className="sv-hud-kpis">
            <span>
              <small>击杀</small>
              <b data-testid="survivor-kills">{hud.kills}</b>
            </span>
            <span>
              <small>分数</small>
              <b data-testid="survivor-score">{hud.score}</b>
            </span>
            <span>
              <small>最高分</small>
              <b>{bestScore}</b>
            </span>
          </div>
        </div>

        <div className="sv-xp-row">
          <span
            className="sv-level"
            data-testid="survivor-level"
            aria-label={`等级 ${hud.level}`}
          >
            Lv.{hud.level}
          </span>
          <div
            className="sv-meter sv-xp-track"
            role="progressbar"
            aria-label="经验值"
            aria-valuemin={0}
            aria-valuemax={Math.round(hud.xpNeed)}
            aria-valuenow={Math.round(
              Math.min(hud.xp, hud.xpNeed),
            )}
          >
            <i style={{ width: `${xpPercent}%` }} />
          </div>
          <span className="sv-xp-value">
            {hud.level > MAX_UPGRADES
              ? "MAX"
              : `${Math.floor(hud.xp)} / ${hud.xpNeed}`}
          </span>
          <span className="sv-core-count">
            核心 {hud.upgrades}/{MAX_UPGRADES}
          </span>
        </div>
      </div>

      {hud.boss ? (
        <div
          className="sv-bossbar"
          role="group"
          aria-label={`精英目标 ${hud.boss.name}`}
        >
          <div className="sv-bossbar-copy">
            <span>
              精英目标
              {hud.boss.count > 1 ? ` ×${hud.boss.count}` : ""}
            </span>
            <b>{hud.boss.name}</b>
            <small>
              {Math.ceil(hud.boss.hp)} / {Math.ceil(hud.boss.maxHp)}
            </small>
          </div>
          <div
            className="sv-meter sv-boss-track"
            role="progressbar"
            aria-label={`${hud.boss.name} 生命`}
            aria-valuemin={0}
            aria-valuemax={Math.round(hud.boss.maxHp)}
            aria-valuenow={Math.round(hud.boss.hp)}
          >
            <i
              style={{
                width: `${clamp((hud.boss.hp / Math.max(1, hud.boss.maxHp)) * 100, 0, 100)}%`,
              }}
            />
          </div>
        </div>
      ) : null}

      <div className={`sv-stage sv-stage-${phase}`}>
        <canvas
          ref={canvasRef}
          className="sv-canvas"
          data-testid="survivor-canvas"
          aria-hidden="true"
          onPointerDown={handleCanvasDown}
          onPointerMove={handleCanvasMove}
          onPointerUp={handleCanvasEnd}
          onPointerCancel={handleCanvasEnd}
          onLostPointerCapture={handleCanvasEnd}
        />

        <div className="sv-stage-badge" aria-hidden="true">
          <i />
          AUTO
        </div>

        {phase === "ready" ? (
          <div
            className="sv-overlay sv-overlay-start"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sv-start-title"
          >
            <div className="sv-card sv-start-card">
              <span className="sv-start-emblem" aria-hidden="true">
                <i />
                <i />
                <b>✦</b>
              </span>
              <small className="sv-kicker">NIGHTFALL PROTOCOL / 01</small>
              <h2 id="sv-start-title">怪潮幸存者</h2>
              <p className="sv-start-copy">
                怪潮从四面涌来，武器会自动锁定最近的怪物。
                你要做的只有一件事：移动、躲开、活下去，撑满五分钟。
              </p>
              <div className="sv-start-rules">
                <span>
                  <b>自动开火</b>
                  <small>锁定最近的怪物</small>
                </span>
                <span>
                  <b>三选一</b>
                  <small>最多强化 6 次</small>
                </span>
                <span>
                  <b>每分钟</b>
                  <small>精英怪登场</small>
                </span>
              </div>
              <button
                type="button"
                className="sv-primary-btn sv-start-btn"
                data-testid="survivor-start"
                onClick={startRun}
              >
                <Icon name="play" size={16} />
                开始求生
              </button>
              <div className="sv-start-foot">
                <span>
                  本地最高分 <b>{localBest}</b>
                </span>
                <span>{statPlays} 次挑战</span>
              </div>
              <small className="sv-start-hint">
                WASD / 方向键移动 · 手机拖动摇杆或战场
              </small>
            </div>
          </div>
        ) : null}

        {phase === "upgrade" ? (
          <div
            className="sv-overlay sv-overlay-upgrade"
            data-testid="survivor-upgrade"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sv-upgrade-title"
          >
            <div className="sv-card sv-upgrade-card">
              <div className="sv-upgrade-head">
                <div>
                  <small className="sv-kicker">
                    LEVEL {hud.level} / CORE PROTOCOL
                  </small>
                  <h2 id="sv-upgrade-title">选一枚怪潮核心</h2>
                </div>
                <span className="sv-upgrade-badge" aria-label={`强化 ${upgradeNumber} / 6`}>
                  {upgradeNumber}
                  <small>/6</small>
                </span>
              </div>
              <p className="sv-upgrade-copy">
                时间已经停下。选一项强化继续战斗。
              </p>
              <div className="sv-upgrade-grid">
                {ups.map((choice, index) => (
                  <button
                    key={choice.id}
                    type="button"
                    className="sv-upgrade-option"
                    style={{ "--sv-upgrade": choice.color } as CSSProperties}
                    data-testid={`survivor-upgrade-${choice.id}`}
                    onClick={() => chooseUpgrade(choice.id)}
                    aria-label={`${index + 1}，${choice.name}，${choice.description}`}
                  >
                    <span className="sv-upgrade-top">
                      <span className="sv-upgrade-glyph" aria-hidden="true">
                        {choice.glyph}
                      </span>
                      <kbd>{index + 1}</kbd>
                    </span>
                    <small className="sv-upgrade-en">{choice.en}</small>
                    <b className="sv-upgrade-name">{choice.name}</b>
                    <small className="sv-upgrade-desc">
                      {choice.description}
                    </small>
                    <span className="sv-upgrade-stack">
                      {choice.stacks > 0
                        ? `已强化 ${choice.stacks} 次`
                        : "新强化"}
                    </span>
                  </button>
                ))}
              </div>
              <small className="sv-overlay-hint">
                按 1 / 2 / 3 选择 · 强化最多 6 次
              </small>
            </div>
          </div>
        ) : null}

        {phase === "paused" ? (
          <div
            className="sv-overlay sv-overlay-pause"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sv-pause-title"
          >
            <div className="sv-card sv-pause-card">
              <span className="sv-pause-glyph" aria-hidden="true">
                <i />
                <i />
              </span>
              <small className="sv-kicker">SIGNAL HOLD</small>
              <h2 id="sv-pause-title">潮声暂停</h2>
              <p className="sv-start-copy">
                时间、怪物和子弹都停住了。继续之后从原处接上。
              </p>
              <div className="sv-overlay-actions">
                <button
                  type="button"
                  className="sv-primary-btn"
                  onClick={resumeRun}
                >
                  <Icon name="play" size={16} />
                  继续
                </button>
                <button
                  type="button"
                  className="sv-ghost-btn"
                  onClick={startRun}
                >
                  <Icon name="refresh" size={16} />
                  重开
                </button>
              </div>
              <small className="sv-overlay-hint">按 P 继续</small>
            </div>
          </div>
        ) : null}

        {phase === "won" || phase === "lost" ? (
          <div
            className="sv-overlay sv-overlay-result"
            data-testid="survivor-result"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sv-result-title"
          >
            <div
              className={`sv-card sv-result-card${phase === "won" ? " sv-won" : " sv-lost"}`}
            >
              <span className="sv-result-emblem" aria-hidden="true">
                {phase === "won" ? "✹" : "◇"}
              </span>
              <small className="sv-kicker">
                {phase === "won" ? "SURVIVED / 05:00" : "SIGNAL LOST"}
              </small>
              <h2 id="sv-result-title">
                {phase === "won" ? "怪潮退散" : "幸存者倒下了"}
              </h2>
              <p className="sv-result-copy">
                {phase === "won"
                  ? "你撑过了完整的五分钟。怪潮会记住你的名字。"
                  : `再撑一会儿就能看见黎明。这次止步于 ${formatClock(result?.durationMs ?? 0)}。`}
              </p>
              {result?.newBest ? (
                <span className="sv-record">NEW RECORD · 新纪录</span>
              ) : null}
              <div className="sv-result-stats">
                <span>
                  <small>存活</small>
                  <b>{formatClock(result?.durationMs ?? 0)}</b>
                </span>
                <span>
                  <small>击杀</small>
                  <b>{result?.kills ?? 0}</b>
                </span>
                <span>
                  <small>精英</small>
                  <b>{result?.bossKills ?? 0}</b>
                </span>
                <span>
                  <small>分数</small>
                  <b>{result?.score ?? 0}</b>
                </span>
              </div>
              <div className="sv-result-best">
                历史最高分 <b>{bestScore}</b>
                <span>本局核心 {hud.upgrades}/6</span>
              </div>
              <button
                type="button"
                className="sv-primary-btn"
                data-testid="survivor-again"
                onClick={startRun}
              >
                <Icon name="refresh" size={16} />
                再来一局
              </button>
              <small className="sv-overlay-hint">
                按 R 或点击右上角重开
              </small>
            </div>
          </div>
        ) : null}
      </div>

      <div className="sv-controls">
        <button
          type="button"
          className={`sv-joystick${joyActive ? " sv-joy-active" : ""}`}
          data-testid="survivor-joystick"
          aria-label="虚拟摇杆：拖动控制移动"
          aria-disabled={phase !== "playing"}
          onPointerDown={handleJoystickDown}
          onPointerMove={handleJoystickMove}
          onPointerUp={handleJoystickEnd}
          onPointerCancel={handleJoystickEnd}
          onLostPointerCapture={handleJoystickEnd}
        >
          <span className="sv-joy-ring" aria-hidden="true">
            <i className="sv-joy-tick sv-joy-tick-up" />
            <i className="sv-joy-tick sv-joy-tick-right" />
            <i className="sv-joy-tick sv-joy-tick-down" />
            <i className="sv-joy-tick sv-joy-tick-left" />
          </span>
          <span className="sv-joy-knob" ref={joyKnobRef}>
            <i />
          </span>
          <small>移动</small>
        </button>

        <div className="sv-guide">
          <b>自动开火，走位就是你的武器</b>
          <span className="sv-guide-desktop">
            <kbd>WASD</kbd>
            <kbd>↑↓←→</kbd>
            移动 · <kbd>P</kbd> 暂停 · <kbd>R</kbd> 重开
          </span>
          <span className="sv-guide-touch">
            拖动左侧摇杆，或直接在战场上滑动
          </span>
          <small>每 60 秒会有精英怪登场，击杀掉落经验核心。</small>
        </div>

        <div className="sv-control-actions">
          <button
            type="button"
            className="sv-control-btn"
            onClick={togglePause}
            disabled={!canPause}
            aria-label={paused ? "继续游戏" : "暂停游戏"}
          >
            <Icon name={paused ? "play" : "pause"} size={17} />
            <span>{paused ? "继续" : "暂停"}</span>
          </button>
        </div>
      </div>

      <footer className="sv-meta">
        <span className="sv-stat">
          <Icon name="trophy" size={13} />
          个人战绩 <b>{statPlays}</b> 局
          <i aria-hidden="true">·</i>
          最佳 <b>{serverBest > 0 ? serverBest : "—"}</b>
        </span>
        <span className="sv-stat sv-stat-local">
          本地最高分 <b>{localBest}</b>
        </span>
        <span className="sv-help">
          <Icon name="help" size={13} />
          五分钟生存 · 自动射击 · 三选一强化
        </span>
      </footer>
    </div>
  );
}
