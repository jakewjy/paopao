/**
 * 泡泡 · 送礼特效画布粒子引擎（giftEffectCanvas.ts）
 *
 * 需求：「送礼物时加入特效，每一个礼物应该有不一样的特效；贵的礼物送出的礼物
 * 应该更加华丽一点」。GiftEffect.tsx 负责浮层 / 卡片 / 舞台 DOM，本文件只负责
 * 画布粒子：`mountGiftCanvas(canvas, options)` 挂载一次演出，返回的清理函数把
 * rAF、visibilitychange、ResizeObserver 一起收掉。
 *
 * 工程约束（改之前先看 GIFT_EFFECT_SPEC.md）：
 * - 纯 Canvas 2D、零第三方依赖；DPR 上限 2，尺寸变化时按 CSS 尺寸 × DPR 重建；
 * - 粒子总量 = 配方基准量 × density，并压到 450 以内（手机不能卡）；
 * - 时间轴对齐 options.duration：前 12% 蓄势、后 18% 整体淡出，duration 结束时
 *   画面已清空（组件在 duration + 460ms 才卸载，这 460ms 里画布什么都不用画）；
 * - `document.hidden` 时停 rAF，`visibilitychange` 恢复；清理后不再有任何回调。
 *
 * 10 套配方为什么这样设计（形状 / 运动 / 配色都要不一样，不能只换颜色）：
 *
 * 1. petal（小雏菊，tier 1）：米白到鹅黄的**水滴花瓣**斜斜飘落，横向速度只有
 *    十几像素/秒，摆动幅度小、周期慢，量最少（基准 26 颗）。起点铺满整屏，
 *    否则这么慢的花瓣在一轮生命里根本飘不进画面；配色只取 tint（礼物浅底色）
 *    + 奶白 + 极淡的鹅黄，刻意克制、优雅。
 * 2. candy（星星糖，tier 1）：中心一次「爆糖」，**五角星糖粒**向四周弹开，
 *    受重力往下掉，撞到屏幕边缘会回弹（restitution 0.58），另混 20% 四角
 *    星形闪光。粉 / 金的高饱和小星星，运动是「弹跳 + 自旋」，
 *    和花瓣的慢飘形成强对比。
 * 3. steam（热奶茶，tier 1）：奶油金**半透明热气团**（径向渐变 + 一团偏移的
 *    核心，没有硬边和高光）从杯口附近往上冒，左右正弦微摆，生命周期最后
 *    45% 持续缩小，透明度 0.3–0.48（全部配方里最低） —— 「不要抢戏」，它存在
 *    的意义是给卡片加一层呼吸感。
 * 4. rosepetal（玫瑰，tier 2）：玫红**花瓣螺旋下落**，每片自带公转半径、
 *    公转角速度和自转角速度（x = homeX + cos(θ)·R），落速比雏菊快一倍多；
 *    每 5 颗里夹 1 颗很小的爱心碎屑，让「玫瑰」这件事有第二层叙事。
 * 5. confetti（生日蛋糕，tier 2）：中心一轮接一轮爆开的**金粉双色小矩形纸屑**，
 *    受重力下落，矩形一边随 cos 收缩做出「纸片翻面」的闪烁；另外 1/6 是
 *    金色火星，闪烁频率更高。运动是「反复爆发 + 自由落体」，没有回弹。
 * 6. firework（烟花，tier 3）：先画一层**深蓝夜空**（径向渐变，随整体淡出），
 *    4 发礼花弹从底部以匀加速升空（带渐变亮尾迹），分别在屏幕 14%–32% 的
 *    不同高度炸开；炸开的粒子受重力 + 空气阻力，拖 9 个采样点的历史尾迹，
 *    高亮头部按正弦二次闪烁。整屏观感是「仰头看天」，与其它配方明显不同。
 * 7. heartburst（心意礼盒，tier 3）：**贝塞尔爱心**（不是字体 emoji）从底部
 *    中央喷泉式涌出：竖直初速大、横向只有轻微扩散，`drag` 做成上浮阻尼，
 *    重力再把它慢慢按下来，爱心上下翻飞。主色直接取礼物 accent。
 * 8. bubble（抱抱熊，tier 3）：**柔光球**（加法混合的半透明球 + 外发光 + 白色
 *    高光点）从屏幕下半段缓缓上浮，尺寸 9–30px，摆动幅度大但频率低；每 6 颗
 *    夹 1 颗迷你爱心。配色全是蜂蜜 / 奶油色，暖、治愈、没有爆点。
 * 9. castle（泡泡城堡，tier 4）：**金色星屑**（五角星 / 四角星 / 光点）从
 *    地平线往上飘，同时 38% 的蓝色微光点在屏幕上半部原地闪烁，像
 *    城墙上方的礼花尘。基准 240 颗，是全部配方里体量最大的一档。
 * 10. goldrain（永恒之约，tier 4）：**金色光点雨**从顶部落下 —— 70% 是长短
 *    不一（10–42px）的细光线，30% 是钻石形四角闪光（下落更慢、持续闪烁）。
 *    基准 230 颗 × density 1.8 ≈ 414 颗，最密最亮，对应「史诗」档位。
 *
 * 所有配方共享同一条时间轴和同一套绘制管线，但 spawn / 运动 / 形状 / 调色
 * 都是各写各的，没有任何一套动画被复用到两件礼物上。
 *
 * 绘制管线（设计契约 §C）：
 * - 所有粒子都先垫一圈**径向渐变精灵**柔光（createRadialGradient 预渲染成
 *   64×64 小画布：白核 → 主色 → 透明边缘，每帧只 drawImage 贴图），
 *   不再画任何实心圆；
 * - 按配方粒子量分配 shadowBlur「软光配额」：粒子少的配方全开、多的只给
 *   一部分粒子开（≤90 颗全开 / ≤180 颗二选一 / ≤300 颗三选一 / 更多四选一），
 *   低端机保持 60fps；html[data-perf="low"] 下完全不用 shadowBlur。
 */

import type { GiftParticleKind } from "./giftEffectSpec.ts";

/* -------------------------------------------------------------------------- */
/* 对外契约                                                                    */
/* -------------------------------------------------------------------------- */

/** 一次画布演出的输入（由 GiftEffect.tsx 从礼物规格表换算好传进来）。 */
export type GiftCanvasOptions = {
  kind: GiftParticleKind;
  density: number;
  /** 礼物主色 hex，例如 "#E8A33D"。 */
  accent: string;
  /** 礼物浅底色 hex，例如 "#FFF6E3"。 */
  tint: string;
  /** 演出时长 ms（不含退场）。 */
  duration: number;
};

/* -------------------------------------------------------------------------- */
/* 常量与小工具                                                                */
/* -------------------------------------------------------------------------- */

const TAU = Math.PI * 2;

/** 粒子总量硬上限：低端手机 / 小屏也能稳住 60fps 的量级。 */
const MAX_PARTICLES = 450;

/** 时间轴：前 12% 淡入蓄势，最后 18% 整体淡出。 */
const FADE_IN_RATIO = 0.12;
const FADE_OUT_RATIO = 0.18;

/**
 * 每套配方的基准粒子数（再乘 options.density）。
 *
 * 档位越高基准越大：小雏菊 26 颗 → 永恒之约 230 颗。密度倍率最大的
 * goldrain 是 1.8，230 × 1.8 ≈ 414，仍在 450 上限内。
 */
const BASE_COUNTS: Record<GiftParticleKind, number> = {
  petal: 26,
  candy: 46,
  steam: 20,
  rosepetal: 44,
  confetti: 70,
  firework: 150,
  heartburst: 48,
  bubble: 32,
  castle: 240,
  goldrain: 230,
};

/* 配色表：设计契约 §二 统一色板（与 effects.css 的 --fx-* 同值）——
   每件礼物收敛到 ≤2 纯色相 + 白 / 金，彩虹混搭全部去掉。 */

const FX_PINK = "#FF375F";
const FX_GOLD = "#FFCC00";
const FX_VIOLET = "#BF5AF2";
const FX_BLUE = "#0A84FF";

/* 星星糖：粉 + 金（糖纸粉、糖粒金银交跳）。 */
const CANDY_COLORS = [FX_PINK, "#FF7A99", FX_GOLD, "#FFE9A3"] as const;
/* 热奶茶：奶油金 + 白（暖光热气）。 */
const STEAM_COLORS = ["#FFE9A3", "#FFD9A8", "#FFF2DC", "#FFC98A"] as const;
/* 玫瑰：玫红粉一整条色阶。 */
const ROSE_COLORS = ["#C9265C", FX_PINK, "#FF7A99", "#FFB3C4"] as const;
/* 爱心（玫瑰碎屑 / 心意礼盒）：粉系。 */
const HEART_COLORS = [FX_PINK, "#FF7A99", "#FFB3C4", "#FF2D55"] as const;
/* 生日纸屑：金 + 粉（奶油金 + 蜡烛粉）。 */
const CONFETTI_COLORS = [FX_GOLD, "#FFE9A3", FX_PINK, "#FF8FA9"] as const;
/* 抱抱熊气泡：蜂蜜奶油色。 */
const BUBBLE_COLORS = ["#FFE8A3", "#FFD36B", "#FFECC2", "#FFF3D6"] as const;
/* 金色星屑 / 金雨：金 + 白。 */
const GOLD_COLORS = [FX_GOLD, "#FFD36B", "#FFE9A3", "#FFF3C4"] as const;
/* 城堡微光：只留蓝系（与金色星屑合起来正好 2 个色相）。 */
const CASTLE_MICRO_COLORS = [FX_BLUE, "#7FB2FF", "#B8D6FF", "#E4F0FF"] as const;

/** 上一帧与这一帧的时间差上限：切回标签页时别让粒子瞬移出屏。 */
const MAX_STEP_SECONDS = 0.05;

/** 连续型配方「循环补位」的最后时刻：太晚就不再生新的一轮。 */
const LOOP_STOP_RATIO = 0.93;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * 把 "#RGB" / "#RRGGBB" 转成带透明度的 rgba 字符串。
 *
 * 只给「需要渐变」的几个形状用（热气、气泡），其它形状靠 globalAlpha 就够。
 * 传进来的颜色都是礼物规格表 / 本文件里的 hex，兜底也留了白色。
 */
function hexToRgba(hex: string, alpha: number): string {
  const raw = hex.trim().replace("#", "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((char) => char + char)
          .join("")
      : raw;
  if (full.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  const value = Number.parseInt(full, 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/** 均匀铺开发射延迟：第 i 颗在 [start, start + window) 内依次出场。 */
function delayOf(index: number, count: number, start: number, window: number): number {
  const slot = count > 1 ? index / count : 0;
  return start + slot * window;
}

/* -------------------------------------------------------------------------- */
/* 柔光精灵（径向渐变预渲染）                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 径向渐变精灵：白核 → 主色 → 透明边缘。
 *
 * 设计契约 §C 要求粒子全部用「径向渐变 + shadowBlur 柔光」、删除实心圆画法。
 * 每帧对每颗粒子 createRadialGradient 会有分配开销，所以把每种颜色预渲染成
 * 64×64 小画布精灵，运行时只 drawImage 缩放贴图 —— 渐变只建一次，柔光白拿。
 */
const spriteCache = new Map<string, HTMLCanvasElement>();

function glowSprite(color: string): HTMLCanvasElement {
  let sprite = spriteCache.get(color);
  if (!sprite) {
    sprite = document.createElement("canvas");
    sprite.width = 64;
    sprite.height = 64;
    const spriteCtx = sprite.getContext("2d");
    if (spriteCtx) {
      const gradient = spriteCtx.createRadialGradient(32, 32, 1, 32, 32, 32);
      gradient.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      gradient.addColorStop(0.22, hexToRgba(color, 0.9));
      gradient.addColorStop(0.55, hexToRgba(color, 0.34));
      gradient.addColorStop(1, hexToRgba(color, 0));
      spriteCtx.fillStyle = gradient;
      spriteCtx.fillRect(0, 0, 64, 64);
    }
    spriteCache.set(color, sprite);
  }
  return sprite;
}

/**
 * 金雨细光线精灵：头部亮白、纵向渐隐、两侧软边（destination-in 横向遮罩），
 * 替代旧的 stroke 细线 + 实心圆头。
 */
const streakCache = new Map<string, HTMLCanvasElement>();

function streakSprite(color: string): HTMLCanvasElement {
  let sprite = streakCache.get(color);
  if (!sprite) {
    sprite = document.createElement("canvas");
    sprite.width = 24;
    sprite.height = 128;
    const spriteCtx = sprite.getContext("2d");
    if (spriteCtx) {
      const gradient = spriteCtx.createLinearGradient(0, 0, 0, 128);
      gradient.addColorStop(0, "rgba(255, 250, 224, 0.95)");
      gradient.addColorStop(0.16, hexToRgba(color, 0.8));
      gradient.addColorStop(0.6, hexToRgba(color, 0.22));
      gradient.addColorStop(1, hexToRgba(color, 0));
      spriteCtx.fillStyle = gradient;
      spriteCtx.fillRect(0, 0, 24, 128);
      spriteCtx.globalCompositeOperation = "destination-in";
      const mask = spriteCtx.createLinearGradient(0, 0, 24, 0);
      mask.addColorStop(0, "rgba(0, 0, 0, 0)");
      mask.addColorStop(0.5, "rgba(0, 0, 0, 1)");
      mask.addColorStop(1, "rgba(0, 0, 0, 0)");
      spriteCtx.fillStyle = mask;
      spriteCtx.fillRect(0, 0, 24, 128);
    }
    streakCache.set(color, sprite);
  }
  return sprite;
}

/**
 * 全局淡入淡出曲线（smoothstep 两段相乘）。
 *
 * progress = 0 → 0；0.12 → 1；0.82 → 1；1 → 0。duration 结束时必为 0，
 * 满足「演出结束时粒子完全透明」。
 */
function fadeAt(progress: number): number {
  const inK = clamp(progress / FADE_IN_RATIO, 0, 1);
  const outK = clamp((1 - progress) / FADE_OUT_RATIO, 0, 1);
  const easeIn = inK * inK * (3 - 2 * inK);
  const easeOut = outK * outK * (3 - 2 * outK);
  return easeIn * easeOut;
}

/* -------------------------------------------------------------------------- */
/* 粒子数据模型                                                                */
/* -------------------------------------------------------------------------- */

/** 绘制形状：每套配方只用其中一两种，形状本身就是「礼物辨识度」。 */
type Shape =
  | "petal" // 水滴花瓣（雏菊 / 玫瑰）
  | "star" // 五角星（糖果 / 城堡星屑）
  | "sparkle" // 四角星闪光（糖果闪片 / 钻石 / 城堡微光）
  | "dot" // 圆形光点（火星 / 烟花 / 金雨）
  | "bubble" // 半透明球体 + 高光（抱抱熊气泡）
  | "puff" // 软边不规则气团（热奶茶的热气）
  | "heart" // 贝塞尔爱心（心意礼盒 / 玫瑰碎屑 / 抱抱熊）
  | "confetti" // 会翻面的小矩形（生日蛋糕）
  | "streak"; // 细光线（永恒之约金雨）

/** 运动模型：决定每一帧怎么积分位置。 */
type Motion =
  | "sway" // 竖直匀速 + 正弦横摆（飘落 / 上升）
  | "spiral" // 竖直下落 + 圆周公转（玫瑰花瓣）
  | "float" // 原地上下浮 + 闪烁（城堡微光）
  | "ballistic" // 初速 + 重力 + 阻力（爆开 / 喷泉）
  | "streak"; // 匀速直线（金雨细线）

/** 一颗粒子的全部状态（字段扁平，避免运行期分发对象类型）。 */
type Particle = {
  shape: Shape;
  motion: Motion;
  color: string;
  /** 当前位置（CSS 像素，画布已按 DPR scale）。 */
  x: number;
  y: number;
  /** 横摆 / 螺旋的公转中心（sway / spiral / float 用）。 */
  homeX: number;
  homeY: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  /** 自转角速度 rad/s。 */
  vr: number;
  gravity: number;
  /** 每帧（60fps 基准）保留的速度比例，用来做空气阻力 / 上浮阻尼。 */
  drag: number;
  /** 撞墙回弹系数，0 = 不回弹。 */
  bounce: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  /** 螺旋半径 / 角速度（rosepetal）。 */
  spiralR: number;
  spiralW: number;
  /** 纸屑翻面频率 / 相位（confetti）。 */
  flutter: number;
  flutterPhase: number;
  alpha: number;
  /** > 0 时按正弦二次闪烁。 */
  twinkle: number;
  /** > 0 时在粒子后面画一圈大光晕。 */
  glow: number;
  /** 软光配额：true 时本粒子开 shadowBlur 泛光（见 mountGiftCanvas 的分配策略）。 */
  soft: boolean;
  /** > 0 时生命周期内缩小（蒸汽 / 气泡）。 */
  shrink: number;
  /** 花瓣中心是否叠一层鹅黄（雏菊专用）。 */
  detail: boolean;
  seed: number;
  life: number;
  /** 首次出场延迟（秒）。 */
  delay: number;
  /** 已经过完的生命周期数（循环发射用）。 */
  cycle: number;
  /** 循环配方的「重新随机」闭包；一次性配方为 null。 */
  respawn: (() => void) | null;
  /** 烟花拖尾的历史坐标（x,y 平铺）。 */
  trail: number[];
  trailOn: boolean;
  trailClock: number;
};

function blankParticle(): Particle {
  return {
    shape: "dot",
    motion: "ballistic",
    color: "#FFFFFF",
    x: 0,
    y: 0,
    homeX: 0,
    homeY: 0,
    vx: 0,
    vy: 0,
    size: 4,
    rot: 0,
    vr: 0,
    gravity: 0,
    drag: 1,
    bounce: 0,
    swayAmp: 0,
    swayFreq: 1,
    swayPhase: 0,
    spiralR: 0,
    spiralW: 0,
    flutter: 0,
    flutterPhase: 0,
    alpha: 1,
    twinkle: 0,
    glow: 0,
    soft: false,
    shrink: 0,
    detail: false,
    seed: rand(0, TAU),
    life: 1,
    delay: 0,
    cycle: 0,
    respawn: null,
    trail: [],
    trailOn: false,
    trailClock: 0,
  };
}

/**
 * 造一颗粒子。
 *
 * `reset` 负责「随机化外观和运动」，循环配方会把它存成 respawn，在一轮生命
 * 结束后重新抖一次参数；延迟和寿命属于节奏，由这里统一钉住，保证循环补位
 * 的时间片稳定。
 */
function makeParticle(
  reset: (particle: Particle) => void,
  delay: number,
  life: number,
  looping: boolean,
): Particle {
  const particle = blankParticle();
  reset(particle);
  particle.delay = Math.max(0, delay);
  particle.life = Math.max(0.2, life);
  particle.trail = [];
  particle.trailClock = 0;
  particle.respawn = looping
    ? () => {
        reset(particle);
        particle.trail = [];
        particle.trailClock = 0;
      }
    : null;
  return particle;
}

/* -------------------------------------------------------------------------- */
/* 场景：一次演出里所有粒子的出生参数                                          */
/* -------------------------------------------------------------------------- */

type Stage = { width: number; height: number; scale: number };

/** 一发礼花弹：升空 → 在 burst 时刻炸开。 */
type Rocket = {
  x: number;
  burstY: number;
  launch: number;
  burst: number;
  color: string;
};

type Scene = { particles: Particle[]; rockets: Rocket[] };

/**
 * 按配方生成整场粒子。
 *
 * 每个 case 都自己写形状、初速、配色、生命周期 —— 10 套配方之间没有共享的
 * 「通用粒子模板」。count 已经按 density 缩放并压过上限。
 */
function buildScene(
  kind: GiftParticleKind,
  count: number,
  stage: Stage,
  durationSec: number,
  accent: string,
  tint: string,
): Scene {
  const particles: Particle[] = [];
  const rockets: Rocket[] = [];
  const width = stage.width;
  const height = stage.height;
  const scale = stage.scale;

  switch (kind) {
    /* ---------- 1 小雏菊：米白 / 鹅黄花瓣，从上方斜飘，轻、慢、少 ---------- */
    case "petal": {
      const life = Math.max(1.4, durationSec * 0.58);
      const start = durationSec * 0.08;
      const window = durationSec * 0.8;
      const palette = [tint, "#FFFDF6", "#F9EDC9"];
      for (let index = 0; index < count; index += 1) {
        const reset = (particle: Particle): void => {
          particle.shape = "petal";
          particle.motion = "sway";
          particle.detail = true;
          particle.color = pick(palette);
          particle.homeX = rand(-width * 0.06, width * 1.06);
          particle.x = particle.homeX;
          // 雏菊飘得慢，生命周期又短，起点必须落在屏幕内才看得见花瓣。
          particle.y = rand(-height * 0.05, height * 0.95);
          // 斜飘：横向只有几像素每秒，下落也比别的配方慢。
          particle.vx = rand(-24, -2) * scale;
          particle.vy = rand(20, 42) * scale;
          particle.size = rand(8, 14) * scale;
          particle.rot = rand(0, TAU);
          particle.vr = rand(-0.7, 0.7);
          particle.swayAmp = rand(8, 22) * scale;
          particle.swayFreq = rand(0.4, 0.9);
          particle.swayPhase = rand(0, TAU);
          particle.alpha = rand(0.65, 0.92);
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delayOf(index, count, start, window), life, true));
      }
      break;
    }

    /* ---------- 2 星星糖：中心爆糖，糖果弹开 + 回弹，星星闪片 ---------- */
    case "candy": {
      const life = clamp(durationSec * 0.82, 1.2, 2.4);
      const start = durationSec * 0.11;
      const palette: string[] = [...CANDY_COLORS, accent];
      for (let index = 0; index < count; index += 1) {
        // 每 5 颗里 1 颗是纯闪光，其余是糖粒本体。
        const spark = index % 5 === 0;
        // 分两波弹出，第二波晚 0.16s，看起来像糖纸里「蹦」了两下。
        const wave = index % 2 === 0 ? 0 : 0.16;
        const delay = start + wave + rand(0, 0.06);
        const reset = (particle: Particle): void => {
          particle.motion = "ballistic";
          particle.x = width * 0.5 + rand(-8, 8);
          particle.y = height * 0.46 + rand(-8, 8);
          const angle = rand(0, TAU);
          const speed = rand(0.24, 0.6) * height;
          particle.vx = Math.cos(angle) * speed;
          particle.vy = Math.sin(angle) * speed - height * 0.08;
          particle.gravity = height * 0.95;
          particle.drag = 0.992;
          // 撞到屏幕底部 / 两侧会带一点回弹。
          particle.bounce = 0.58;
          if (spark) {
            particle.shape = "sparkle";
            particle.color = "#FFF3C4";
            particle.size = rand(5, 10) * scale;
            particle.alpha = 0.95;
            particle.twinkle = rand(10, 16);
          } else {
            particle.shape = "star";
            particle.color = pick(palette);
            particle.size = rand(3.5, 7.5) * scale;
            particle.alpha = rand(0.85, 1);
            particle.twinkle = 0;
          }
          particle.rot = rand(0, TAU);
          particle.vr = rand(-7, 7);
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delay, life, false));
      }
      break;
    }

    /* ---------- 3 热奶茶：暖褐半透明气泡上升、微摆、末段缩小 ---------- */
    case "steam": {
      const life = clamp(durationSec * 0.52, 1.2, 2.6);
      const start = durationSec * 0.1;
      const window = durationSec * 0.78;
      const palette: string[] = [...STEAM_COLORS, accent];
      for (let index = 0; index < count; index += 1) {
        const reset = (particle: Particle): void => {
          particle.shape = "puff";
          particle.motion = "sway";
          particle.color = pick(palette);
          particle.homeX = rand(width * 0.24, width * 0.76);
          particle.x = particle.homeX;
          // 从杯子下半屏的位置起雾，才不会整段生命都贴在最底边。
          particle.y = rand(height * 0.48, height * 0.96);
          particle.vx = rand(-6, 6) * scale;
          particle.vy = -rand(32, 62) * scale;
          particle.size = rand(16, 36) * scale;
          particle.swayAmp = rand(8, 20) * scale;
          particle.swayFreq = rand(0.25, 0.65);
          particle.swayPhase = rand(0, TAU);
          particle.shrink = 0.9;
          // 透明度压得比其他配方低：热气只是氛围，不能盖过卡片。
          particle.alpha = rand(0.3, 0.48);
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delayOf(index, count, start, window), life, true));
      }
      break;
    }

    /* ---------- 4 玫瑰：玫红花瓣螺旋下落 + 迷你爱心碎屑 ---------- */
    case "rosepetal": {
      const life = Math.max(1.6, durationSec * 0.58);
      const start = durationSec * 0.08;
      const window = durationSec * 0.8;
      const petals: string[] = [...ROSE_COLORS, accent];
      for (let index = 0; index < count; index += 1) {
        const heart = index % 5 === 0;
        const reset = (particle: Particle): void => {
          if (heart) {
            particle.shape = "heart";
            particle.motion = "sway";
            particle.color = pick(HEART_COLORS);
            particle.homeX = rand(width * 0.1, width * 0.9);
            particle.x = particle.homeX;
            particle.y = rand(-height * 0.06, height * 0.75);
            particle.vx = rand(-6, 6) * scale;
            particle.vy = rand(38, 68) * scale;
            particle.size = rand(3, 6) * scale;
            particle.swayAmp = rand(10, 22) * scale;
            particle.swayFreq = rand(0.5, 1);
            particle.swayPhase = rand(0, TAU);
            particle.rot = rand(-0.3, 0.3);
            particle.vr = rand(-0.5, 0.5);
            particle.alpha = rand(0.7, 0.9);
          } else {
            particle.shape = "petal";
            particle.motion = "spiral";
            particle.detail = false;
            particle.color = pick(petals);
            particle.homeX = rand(-width * 0.05, width * 1.05);
            particle.x = particle.homeX;
            particle.y = rand(-height * 0.08, height * 0.8);
            particle.vx = rand(-10, 10) * scale;
            particle.vy = rand(55, 95) * scale;
            particle.size = rand(8, 15) * scale;
            particle.spiralR = rand(14, 52) * scale;
            particle.spiralW = rand(0.7, 1.5);
            particle.swayPhase = rand(0, TAU);
            particle.vr = rand(0.4, 1.2);
            particle.alpha = rand(0.7, 0.95);
          }
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delayOf(index, count, start, window), life, true));
      }
      break;
    }

    /* ---------- 5 生日蛋糕：彩色纸屑爆开、重力下落、翻面 + 金色火星 ---------- */
    case "confetti": {
      // 单次爆发在纸屑落完后就只剩空画布，所以做成「多轮爆纸屑」：
      // 每颗纸屑约 1.4s 一轮、出场时间铺开，整场演出都有纸屑在翻。
      const life = clamp(durationSec * 0.42, 1.1, 1.8);
      const start = durationSec * 0.11;
      const palette: string[] = [...CONFETTI_COLORS, accent];
      for (let index = 0; index < count; index += 1) {
        const gold = index % 6 === 0;
        const delay = start + (index / count) * durationSec * 0.55 + rand(0, 0.05);
        const reset = (particle: Particle): void => {
          particle.motion = "ballistic";
          particle.x = width * 0.5 + rand(-10, 10);
          particle.y = height * 0.42 + rand(-10, 10);
          const angle = rand(0, TAU);
          const speed = rand(0.22, 0.62) * height;
          particle.vx = Math.cos(angle) * speed;
          particle.vy = Math.sin(angle) * speed - height * 0.04;
          particle.gravity = height * 1.02;
          particle.drag = 0.991;
          particle.rot = rand(0, TAU);
          if (gold) {
            particle.shape = "dot";
            particle.color = "#FFD36B";
            particle.size = rand(1.5, 3) * scale;
            particle.glow = 1;
            particle.twinkle = rand(10, 16);
            particle.alpha = rand(0.85, 1);
            particle.vr = 0;
          } else {
            particle.shape = "confetti";
            particle.color = pick(palette);
            particle.size = rand(5, 12) * scale;
            particle.flutter = rand(5, 11);
            particle.flutterPhase = rand(0, TAU);
            particle.vr = rand(-9, 9);
            particle.alpha = rand(0.85, 1);
          }
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delay, life, true));
      }
      break;
    }

    /* ---------- 6 烟花：深色夜空 + 4 发升空礼花弹 + 重力拖尾爆裂 ---------- */
    case "firework": {
      // 金 + 紫两个色相（夜空本身的深蓝是背景，不算强调色）。
      const shotColors: string[][] = [
        ["#FFD36B", "#FFE9A8"],
        [FX_GOLD, "#FFE9A3"],
        [FX_VIOLET, "#E2B8FF"],
        [accent, "#C9B0FF"],
      ];
      const shotX = [0.26, 0.52, 0.38, 0.72];
      const shotY = [0.2, 0.28, 0.14, 0.32];
      const launchAt = [0.06, 0.23, 0.4, 0.56];
      const shotCount = 4;
      const rise = durationSec * 0.16;
      for (let shot = 0; shot < shotCount; shot += 1) {
        const launch = durationSec * launchAt[shot];
        rockets.push({
          x: width * shotX[shot],
          burstY: height * shotY[shot],
          launch,
          burst: launch + rise,
          color: shotColors[shot][0],
        });
      }
      const burstParticles = Math.max(12, count - shotCount);
      const perShot = Math.max(1, Math.floor(burstParticles / shotCount));
      for (let index = 0; index < burstParticles; index += 1) {
        const shot = index % shotCount;
        const local = Math.floor(index / shotCount);
        const rocket = rockets[shot];
        // 放射状炸开：同一发里按顺序均匀铺开角度，再抖一点。
        const angle = (local / perShot) * TAU + rand(-0.06, 0.06);
        const speed = rand(0.18, 0.44) * height;
        const delay = rocket.burst + rand(0, 0.05);
        const life = rand(1, 1.55);
        const sparkle = index % 11 === 0;
        const reset = (particle: Particle): void => {
          particle.shape = sparkle ? "sparkle" : "dot";
          particle.motion = "ballistic";
          particle.color = pick(shotColors[shot]);
          particle.x = rocket.x + Math.sin(2.6) * 3;
          particle.y = rocket.burstY;
          particle.vx = Math.cos(angle) * speed;
          particle.vy = Math.sin(angle) * speed;
          // 爆炸后受重力和空气阻力，拖尾自然下垂。
          particle.gravity = height * 0.3;
          particle.drag = 0.977;
          particle.size = (sparkle ? rand(4, 7) : rand(1.6, 3.2)) * scale;
          particle.alpha = rand(0.9, 1);
          particle.twinkle = rand(7, 13);
          particle.glow = sparkle ? 1 : 0.6;
          particle.trailOn = true;
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delay, life, false));
      }
      break;
    }

    /* ---------- 7 心意礼盒：贝塞尔爱心从底部喷泉式涌出、上浮阻尼 ---------- */
    case "heartburst": {
      const life = clamp(durationSec * 0.5, 1.4, 2.5);
      const start = durationSec * 0.1;
      const window = durationSec * 0.8;
      const palette: string[] = [...HEART_COLORS, accent];
      for (let index = 0; index < count; index += 1) {
        const reset = (particle: Particle): void => {
          particle.shape = "heart";
          particle.motion = "ballistic";
          particle.color = pick(palette);
          particle.x = width * 0.5 + rand(-width * 0.18, width * 0.18);
          particle.y = height + rand(0, 20);
          // 竖直冲得高、横向只轻轻扩散；drag 做上浮阻尼，但不能大到位移
          // 只有几十像素（那样爱心会一直贴着屏幕底边，不像喷泉）。
          particle.vx = rand(-0.12, 0.12) * width;
          particle.vy = -rand(0.55, 0.85) * height;
          particle.gravity = height * 0.42;
          particle.drag = 0.995;
          particle.size = rand(7, 16) * scale;
          particle.rot = rand(-0.28, 0.28);
          particle.vr = rand(-0.9, 0.9);
          particle.alpha = rand(0.75, 0.95);
          particle.glow = 0.7;
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delayOf(index, count, start, window), life, true));
      }
      break;
    }

    /* ---------- 8 抱抱熊：柔光气泡缓缓上浮，偶尔夹一颗迷你爱心 ---------- */
    case "bubble": {
      const life = clamp(durationSec * 0.6, 1.6, 2.8);
      const start = durationSec * 0.08;
      const window = durationSec * 0.82;
      const palette: string[] = [...BUBBLE_COLORS];
      for (let index = 0; index < count; index += 1) {
        const mini = index % 6 === 0;
        const reset = (particle: Particle): void => {
          if (mini) {
            particle.shape = "heart";
            particle.motion = "sway";
            particle.color = "#FFB3C7";
            particle.homeX = rand(width * 0.12, width * 0.88);
            particle.x = particle.homeX;
            particle.y = rand(height * 0.35, height * 0.98);
            particle.vx = rand(-5, 5) * scale;
            particle.vy = -rand(40, 75) * scale;
            particle.size = rand(3.5, 6) * scale;
            particle.swayAmp = rand(10, 20) * scale;
            particle.swayFreq = rand(0.4, 0.8);
            particle.swayPhase = rand(0, TAU);
            particle.rot = rand(-0.3, 0.3);
            particle.vr = rand(-0.4, 0.4);
            particle.alpha = rand(0.6, 0.8);
          } else {
            particle.shape = "bubble";
            particle.motion = "sway";
            particle.color = pick(palette);
            particle.homeX = rand(width * 0.12, width * 0.88);
            particle.x = particle.homeX;
            particle.y = rand(height * 0.35, height * 0.98);
            particle.vx = rand(-8, 8) * scale;
            particle.vy = -rand(38, 78) * scale;
            particle.size = rand(9, 30) * scale;
            particle.swayAmp = rand(10, 24) * scale;
            particle.swayFreq = rand(0.3, 0.6);
            particle.swayPhase = rand(0, TAU);
            particle.shrink = 0.22;
            particle.alpha = rand(0.5, 0.72);
          }
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delayOf(index, count, start, window), life, true));
      }
      break;
    }

    /* ---------- 9 泡泡城堡：金色星屑上升 + 蓝紫微光闪烁，量最大 ---------- */
    case "castle": {
      const goldLife = clamp(durationSec * 0.6, 2, 3.2);
      const microLife = clamp(durationSec * 0.38, 1.2, 2.2);
      const start = durationSec * 0.06;
      const window = durationSec * 0.84;
      const goldCount = Math.round(count * 0.62);
      const microCount = Math.max(0, count - goldCount);
      for (let index = 0; index < goldCount; index += 1) {
        const variant = index % 4;
        const reset = (particle: Particle): void => {
          particle.motion = "sway";
          particle.shape = variant === 0 ? "star" : variant === 1 ? "sparkle" : "dot";
          particle.color = pick(GOLD_COLORS);
          particle.homeX = rand(-width * 0.05, width * 1.05);
          particle.x = particle.homeX;
          particle.y = rand(height * 0.35, height * 1.05);
          particle.vx = rand(-8, 8) * scale;
          particle.vy = -rand(35, 80) * scale;
          particle.size = (variant < 2 ? rand(2.5, 6) : rand(1.5, 3.5)) * scale;
          particle.swayAmp = rand(8, 24) * scale;
          particle.swayFreq = rand(0.3, 0.8);
          particle.swayPhase = rand(0, TAU);
          particle.alpha = rand(0.6, 1);
          particle.twinkle = rand(3, 7);
          particle.glow = variant >= 2 ? 0.8 : 0;
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delayOf(index, goldCount, start, window), goldLife, true));
      }
      const microPalette: string[] = [...CASTLE_MICRO_COLORS, accent];
      for (let index = 0; index < microCount; index += 1) {
        const reset = (particle: Particle): void => {
          particle.motion = "float";
          particle.shape = index % 3 === 0 ? "sparkle" : "dot";
          particle.color = pick(microPalette);
          particle.homeX = rand(width * 0.05, width * 0.95);
          particle.homeY = rand(height * 0.04, height * 0.72);
          particle.x = particle.homeX;
          particle.y = particle.homeY;
          particle.vx = 0;
          particle.vy = rand(-4, 3) * scale;
          particle.swayAmp = rand(4, 12) * scale;
          particle.swayFreq = rand(0.8, 2.2);
          particle.swayPhase = rand(0, TAU);
          particle.size = rand(1.5, 3.5) * scale;
          particle.alpha = rand(0.5, 0.95);
          particle.twinkle = rand(8, 16);
          particle.glow = 0.7;
          particle.rot = rand(0, TAU);
          particle.vr = rand(-0.8, 0.8);
          particle.seed = rand(0, TAU);
        };
        particles.push(
          makeParticle(reset, delayOf(index, microCount, start, durationSec * 0.7), microLife, true),
        );
      }
      break;
    }

    /* ---------- 10 永恒之约：金色光点雨 + 钻石形四角闪光，最密最亮 ---------- */
    case "goldrain": {
      const streakLife = Math.max(0.8, durationSec * 0.22);
      const diamondLife = clamp(durationSec * 0.3, 1, 1.8);
      const start = durationSec * 0.06;
      const window = durationSec * 0.86;
      const streakCount = Math.round(count * 0.7);
      const diamondCount = Math.max(0, count - streakCount);
      const palette: string[] = [...GOLD_COLORS, accent];
      for (let index = 0; index < streakCount; index += 1) {
        const reset = (particle: Particle): void => {
          particle.shape = "streak";
          particle.motion = "streak";
          particle.color = pick(palette);
          particle.x = rand(-width * 0.05, width * 1.05);
          particle.y = rand(-height * 0.3, -8);
          particle.vx = rand(-26, 26) * scale;
          particle.vy = rand(0.72, 1.05) * height;
          // 长短不一的细光线：尾迹长度 10–42px。
          particle.size = rand(10, 42) * scale;
          // 让尾巴和下落方向对齐（vx 很小时几乎竖直）。
          particle.rot = Math.atan2(-particle.vx, particle.vy);
          particle.alpha = rand(0.6, 0.95);
          particle.seed = rand(0, TAU);
        };
        particles.push(makeParticle(reset, delayOf(index, streakCount, start, window), streakLife, true));
      }
      for (let index = 0; index < diamondCount; index += 1) {
        const reset = (particle: Particle): void => {
          particle.shape = "sparkle";
          particle.motion = "ballistic";
          particle.color = pick(["#FFF6D8", "#FFE8A3", "#FFF3C4"]);
          particle.x = rand(-width * 0.02, width * 1.02);
          particle.y = rand(-height * 0.2, -8);
          particle.vx = rand(-18, 18) * scale;
          particle.vy = rand(0.16, 0.34) * height;
          particle.gravity = 0;
          particle.drag = 1;
          particle.size = rand(3, 7) * scale;
          particle.rot = rand(0, TAU);
          particle.vr = rand(-1.5, 1.5);
          particle.alpha = rand(0.85, 1);
          particle.twinkle = rand(8, 14);
          particle.glow = 1;
          particle.seed = rand(0, TAU);
        };
        particles.push(
          makeParticle(reset, delayOf(index, diamondCount, start, window), diamondLife, true),
        );
      }
      break;
    }

    default:
      break;
  }

  return { particles, rockets };
}

/* -------------------------------------------------------------------------- */
/* 每帧运动积分                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 推进一颗粒子。
 *
 * 横摆 / 螺旋类用 time 直接算横坐标（而不是积分），这样摆动不会随帧率漂移；
 * 弹道类用重力 + 阻力积分，纸屑 / 糖粒撞到屏幕边缘时反弹。
 */
function stepParticle(particle: Particle, dt: number, time: number, width: number, height: number): void {
  switch (particle.motion) {
    case "sway":
      particle.y += particle.vy * dt;
      particle.homeX += particle.vx * dt;
      particle.x = particle.homeX + Math.sin(time * particle.swayFreq + particle.swayPhase) * particle.swayAmp;
      particle.rot += particle.vr * dt;
      break;
    case "spiral": {
      particle.y += particle.vy * dt;
      particle.homeX += particle.vx * dt;
      const angle = particle.swayPhase + time * particle.spiralW;
      particle.x = particle.homeX + Math.cos(angle) * particle.spiralR;
      particle.rot = angle + time * particle.vr;
      break;
    }
    case "float":
      particle.homeY += particle.vy * dt;
      particle.x = particle.homeX + Math.sin(time * particle.swayFreq + particle.swayPhase) * particle.swayAmp;
      particle.y =
        particle.homeY + Math.cos(time * particle.swayFreq * 0.8 + particle.swayPhase) * particle.swayAmp * 0.6;
      particle.rot += particle.vr * dt;
      break;
    case "streak":
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      break;
    case "ballistic":
      particle.vy += particle.gravity * dt;
      if (particle.drag < 1) {
        const damp = Math.pow(particle.drag, dt * 60);
        particle.vx *= damp;
        particle.vy *= damp;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.rot += particle.vr * dt;
      if (particle.bounce > 0) {
        const half = particle.size * 0.4;
        if (particle.y > height - half && particle.vy > 0) {
          particle.y = height - half;
          particle.vy = -particle.vy * particle.bounce;
          particle.vx *= 0.82;
        }
        if (particle.x < half && particle.vx < 0) {
          particle.x = half;
          particle.vx = Math.abs(particle.vx) * particle.bounce;
        } else if (particle.x > width - half && particle.vx > 0) {
          particle.x = width - half;
          particle.vx = -Math.abs(particle.vx) * particle.bounce;
        }
      }
      break;
    default:
      break;
  }

  if (particle.trailOn) {
    particle.trailClock += dt;
    if (particle.trailClock >= 0.022) {
      particle.trailClock = 0;
      particle.trail.push(particle.x, particle.y);
      // 只保留 9 个采样点，拖尾够长又不至于每帧画上千段线。
      if (particle.trail.length > 18) particle.trail.splice(0, 2);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 形状绘制                                                                    */
/* -------------------------------------------------------------------------- */

/** 水滴 / 花瓣轮廓：顶部尖、底部圆。 */
function petalPath(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.bezierCurveTo(size * 0.9, -size * 0.8, size * 0.55, size * 0.6, 0, size);
  ctx.bezierCurveTo(-size * 0.55, size * 0.6, -size * 0.9, -size * 0.8, 0, -size);
  ctx.closePath();
}

/** 五角星轮廓。 */
function starPath(
  ctx: CanvasRenderingContext2D,
  spikes: number,
  outer: number,
  inner: number,
  rotation: number,
): void {
  ctx.beginPath();
  for (let index = 0; index < spikes * 2; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = rotation + (index / (spikes * 2)) * TAU - Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** 四角星闪光：四条边向内凹，比五角星更「亮」。 */
function sparklePath(ctx: CanvasRenderingContext2D, size: number): void {
  const waist = size * 0.16;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.quadraticCurveTo(waist, -waist, size, 0);
  ctx.quadraticCurveTo(waist, waist, 0, size);
  ctx.quadraticCurveTo(-waist, waist, -size, 0);
  ctx.quadraticCurveTo(-waist, -waist, 0, -size);
  ctx.closePath();
}

/** 爱心轮廓（贝塞尔，不用字体 emoji）。 */
function heartPath(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.beginPath();
  ctx.moveTo(0, size * 0.42);
  ctx.bezierCurveTo(-size * 1.3, -size * 0.35, -size * 0.55, -size * 1.15, 0, -size * 0.42);
  ctx.bezierCurveTo(size * 0.55, -size * 1.15, size * 1.3, -size * 0.35, 0, size * 0.42);
  ctx.closePath();
}

/** 各形状的柔光底衬强度：光点类最强（光晕就是本体），片状最弱。 */
const HALO_STRENGTH: Record<Shape, number> = {
  petal: 0.34,
  star: 0.5,
  sparkle: 0.8,
  dot: 0.85,
  bubble: 0.3,
  puff: 0.22,
  heart: 0.55,
  confetti: 0.28,
  streak: 0.32,
};

/**
 * 画一颗粒子（调用方已经算好 alpha 和尺寸）。
 *
 * 所有粒子先垫一圈「径向渐变精灵」柔光（白核 → 主色 → 透明边缘），再画
 * 形状本体；软光配额内的粒子额外开 shadowBlur 做一层泛光。不再有任何
 * 实心圆画法：光点 / 光线 / 礼花弹头部全部用渐变精灵贴图。
 * 画布坐标已按 DPR 缩放过，这里全部用 CSS 像素；每个形状各自 save/restore，
 * 不依赖上一颗粒子的状态。
 */
function drawParticle(
  ctx: CanvasRenderingContext2D,
  particle: Particle,
  alpha: number,
  time: number,
  size: number,
  width: number,
  height: number,
): void {
  // 屏外的不画（但仍然在 step 里推进，回来时位置是连续的）。
  if (particle.x < -80 || particle.x > width + 80 || particle.y < -120 || particle.y > height + 120) {
    return;
  }
  if (alpha <= 0.004) return;

  ctx.save();

  // 烟花的拖尾先画（绝对坐标），再平移画头部。
  if (particle.trailOn && particle.trail.length >= 4) {
    ctx.globalAlpha = alpha * 0.3;
    ctx.strokeStyle = particle.color;
    ctx.lineWidth = Math.max(0.7, size * 0.42);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(particle.trail[0], particle.trail[1]);
    for (let index = 2; index < particle.trail.length; index += 2) {
      ctx.lineTo(particle.trail[index], particle.trail[index + 1]);
    }
    ctx.lineTo(particle.x, particle.y);
    ctx.stroke();
  }

  ctx.globalAlpha = alpha;
  ctx.translate(particle.x, particle.y);

  // 柔光底衬：每颗粒子的径向渐变光晕（软边，替代旧的实心光圈）。
  // glow > 0 的粒子（火星 / 钻石闪光）光晕再增强 6%–30%。
  const sprite = glowSprite(particle.color);
  const glowBoost = particle.glow > 0 ? 0.7 + particle.glow * 0.6 : 1;
  const haloStrength = HALO_STRENGTH[particle.shape] * glowBoost;
  if (haloStrength > 0.01) {
    const haloRadius = size * (particle.shape === "dot" || particle.shape === "sparkle" ? 4.2 : 3);
    ctx.globalAlpha = alpha * haloStrength;
    ctx.drawImage(sprite, -haloRadius, -haloRadius, haloRadius * 2, haloRadius * 2);
    ctx.globalAlpha = alpha;
  }

  // shadowBlur 泛光：只给「软光配额」内的粒子开；热气 / 光线本身已是软边
  // 渐变精灵，再叠 shadowBlur 只是浪费预算。
  const useShadow =
    particle.soft && particle.shape !== "streak" && particle.shape !== "puff";
  if (useShadow) {
    ctx.shadowColor = particle.color;
    ctx.shadowBlur = clamp(size * 1.8, 4, 16);
  }

  switch (particle.shape) {
    case "petal": {
      ctx.rotate(particle.rot);
      ctx.fillStyle = particle.color;
      petalPath(ctx, size);
      ctx.fill();
      if (particle.detail) {
        // 雏菊的鹅黄花心：叠一片更小的花瓣，米白里透一点黄。
        ctx.globalAlpha = alpha * 0.55;
        ctx.fillStyle = "#F5D77A";
        petalPath(ctx, size * 0.52);
        ctx.fill();
      }
      break;
    }
    case "star": {
      ctx.fillStyle = particle.color;
      starPath(ctx, 5, size, size * 0.45, particle.rot);
      ctx.fill();
      break;
    }
    case "sparkle": {
      ctx.fillStyle = particle.color;
      sparklePath(ctx, size);
      ctx.fill();
      break;
    }
    case "dot": {
      // 纯渐变精灵光点：底衬是光晕、本体是白核（函数末尾统一画），没有实心圆。
      break;
    }
    case "puff": {
      // 热气：径向渐变叠出没有硬轮廓的软边气团，再补一团偏移的核，
      // 和抱抱熊那种「玻璃球 + 高光点」的泡泡刻意区分开。
      ctx.globalCompositeOperation = "lighter";
      const gradient = ctx.createRadialGradient(0, 0, size * 0.05, 0, 0, size * 1.25);
      gradient.addColorStop(0, hexToRgba(particle.color, 0.6));
      gradient.addColorStop(0.55, hexToRgba(particle.color, 0.26));
      gradient.addColorStop(1, hexToRgba(particle.color, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(0, 0, size * 1.25, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = alpha * 0.4;
      ctx.beginPath();
      ctx.arc(size * 0.35, -size * 0.2, size * 0.55, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      break;
    }
    case "bubble": {
      // 柔光球：渐变精灵做球体 + 一圈奶白描边 + 软高光点（不再画实心圆）。
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha * 0.75;
      ctx.drawImage(sprite, -size, -size, size * 2, size * 2);
      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = "#FFF4DE";
      ctx.lineWidth = Math.max(0.8, size * 0.06);
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.92, 0, TAU);
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
      const highlight = glowSprite("#FFFFFF");
      ctx.globalAlpha = alpha * 0.9;
      ctx.drawImage(highlight, -size * 0.62, -size * 0.68, size * 0.42, size * 0.42);
      break;
    }
    case "heart": {
      ctx.rotate(particle.rot);
      ctx.fillStyle = particle.color;
      heartPath(ctx, size);
      ctx.fill();
      break;
    }
    case "confetti": {
      ctx.rotate(particle.rot);
      // 用 cos 收缩 x 轴模拟纸片翻面。
      const flutter = 0.22 + 0.78 * Math.abs(Math.cos(time * particle.flutter + particle.flutterPhase));
      ctx.scale(flutter, 1);
      ctx.fillStyle = particle.color;
      ctx.fillRect(-size * 0.5, -size * 0.34, size, size * 0.68);
      ctx.globalAlpha = alpha * 0.32;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(-size * 0.5, -size * 0.34, size, size * 0.17);
      break;
    }
    case "streak": {
      // 细光线：贴渐变精灵，头亮尾隐、两侧软边，替代 stroke 细线 + 实心圆头。
      ctx.rotate(particle.rot);
      const streak = streakSprite(particle.color);
      const lineWidth = Math.max(2, size * 0.18);
      ctx.drawImage(streak, -lineWidth / 2, -size, lineWidth, size);
      break;
    }
    default:
      break;
  }

  if (useShadow) ctx.shadowBlur = 0;

  // 白核：光点 / 星形 / 爱心中心再叠一颗小精灵，亮白从主色里透出来。
  if (
    particle.shape === "dot" ||
    particle.shape === "sparkle" ||
    particle.shape === "star" ||
    particle.shape === "heart"
  ) {
    const coreRadius = particle.shape === "dot" ? Math.max(1.6, size * 1.35) : size * 0.62;
    ctx.globalAlpha = alpha * (particle.shape === "dot" ? 1 : 0.6);
    ctx.drawImage(sprite, -coreRadius, -coreRadius, coreRadius * 2, coreRadius * 2);
  }

  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/* 夜空背景 + 礼花弹                                                           */
/* -------------------------------------------------------------------------- */

/** 烟花的深色天空：中心稍亮、边缘更暗的径向渐变（只在 firework 用）。 */
function makeSkyGradient(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): CanvasGradient {
  const gradient = ctx.createRadialGradient(
    width * 0.5,
    height * 0.38,
    Math.min(width, height) * 0.05,
    width * 0.5,
    height * 0.45,
    Math.max(width, height) * 0.78,
  );
  gradient.addColorStop(0, "rgba(16, 22, 52, 0.34)");
  gradient.addColorStop(0.55, "rgba(8, 12, 30, 0.48)");
  gradient.addColorStop(1, "rgba(3, 5, 16, 0.64)");
  return gradient;
}

/** 礼花弹升空轨迹 + 爆炸光环。 */
function drawRockets(
  ctx: CanvasRenderingContext2D,
  rockets: readonly Rocket[],
  fade: number,
  time: number,
  height: number,
): void {
  ctx.save();
  for (const rocket of rockets) {
    if (time < rocket.launch) continue;
    if (time < rocket.burst) {
      const progress = clamp((time - rocket.launch) / (rocket.burst - rocket.launch), 0, 1);
      const headX = rocket.x + Math.sin(progress * 2.6) * 3;
      const headY = height + 8 - progress * (height - rocket.burstY);
      const tailProgress = Math.max(0, progress - 0.32);
      const tailX = rocket.x + Math.sin(tailProgress * 2.6) * 3;
      const tailY = height + 8 - tailProgress * (height - rocket.burstY);
      const trail = ctx.createLinearGradient(headX, headY, tailX, tailY);
      trail.addColorStop(0, "rgba(255, 248, 220, 0.95)");
      trail.addColorStop(0.4, rocket.color);
      trail.addColorStop(1, "rgba(255, 210, 120, 0)");
      ctx.globalAlpha = fade;
      ctx.strokeStyle = trail;
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(headX, headY);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();
      // 弹头是柔光精灵而不是实心圆。
      const head = glowSprite("#FFF8DC");
      ctx.drawImage(head, headX - 7, headY - 7, 14, 14);
      ctx.globalAlpha = 1;
    } else {
      // 炸开瞬间的扩散光环，0.5s 内消失（纯装饰，不占粒子配额）。
      const burstAge = time - rocket.burst;
      if (burstAge < 0.5) {
        const k = clamp(burstAge / 0.5, 0, 1);
        ctx.save();
        ctx.shadowColor = rocket.color;
        ctx.shadowBlur = 10;
        ctx.globalAlpha = fade * (1 - k) * 0.5;
        ctx.strokeStyle = rocket.color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(rocket.x + Math.sin(2.6) * 3, rocket.burstY, 16 + k * 96, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/* 挂载                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 把一套礼物粒子挂到画布上，返回清理函数。
 *
 * 清理函数可以重复调用；调用之后 rAF 不再排队、visibilitychange /
 * ResizeObserver 监听全部断开，画布也会被清空。
 */
export function mountGiftCanvas(canvas: HTMLCanvasElement, options: GiftCanvasOptions): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const ctx: CanvasRenderingContext2D = context;

  const kind = options.kind;
  const durationMs = Number.isFinite(options.duration) ? Math.max(200, options.duration) : 2400;
  const durationSec = durationMs / 1000;
  const density = Number.isFinite(options.density) ? clamp(options.density, 0.05, 3) : 1;
  const accent = options.accent || "#E8A33D";
  const tint = options.tint || "#FFF6E3";
  // 平台差异：手机 / 平板（粗指针）和低性能档减少粒子量与画布像素密度，
  // 保住帧率；桌面（鼠标 / 大屏）照旧跑满规格，不牺牲华丽度。
  const compactFx =
    window.matchMedia?.("(max-width: 720px), (pointer: coarse)").matches ?? false;
  const lowPerf = document.documentElement.dataset.perf === "low";
  const countCap = compactFx || lowPerf ? 260 : MAX_PARTICLES;
  const dprCap = compactFx || lowPerf ? 1.5 : 2;
  const count = clamp(Math.round(BASE_COUNTS[kind] * density), 6, countCap);

  let stage: Stage = { width: 0, height: 0, scale: 1 };
  let particles: Particle[] = [];
  let rockets: Rocket[] = [];
  let skyGradient: CanvasGradient | null = null;
  let dpr = clamp(window.devicePixelRatio || 1, 1, dprCap);
  let rafId = 0;
  let disposed = false;
  let finished = false;
  let lastTs = 0;
  let observer: ResizeObserver | null = null;
  const startedAt = performance.now();

  /** 窗口尺寸变化：按新尺寸重设画布像素，并把现有粒子按比例挪过去。 */
  function rescaleScene(oldWidth: number, oldHeight: number): void {
    const sx = stage.width / oldWidth;
    const sy = stage.height / oldHeight;
    const sizeScale = Math.min(sx, sy);
    for (const particle of particles) {
      particle.x *= sx;
      particle.homeX *= sx;
      particle.y *= sy;
      particle.homeY *= sy;
      particle.vx *= sx;
      particle.vy *= sy;
      particle.size *= sizeScale;
      particle.swayAmp *= sx;
      particle.spiralR *= sx;
      if (particle.trail.length > 0) {
        for (let index = 0; index < particle.trail.length; index += 2) {
          particle.trail[index] *= sx;
          particle.trail[index + 1] *= sy;
        }
      }
    }
    for (const rocket of rockets) {
      rocket.x *= sx;
      rocket.burstY *= sy;
    }
  }

  function applyResize(): void {
    if (disposed) return;
    const rect = canvas.getBoundingClientRect();
    const cssWidth = rect.width >= 2 ? rect.width : window.innerWidth;
    const cssHeight = rect.height >= 2 ? rect.height : window.innerHeight;
    const nextDpr = clamp(window.devicePixelRatio || 1, 1, dprCap);
    const pixelWidth = Math.max(1, Math.round(cssWidth * nextDpr));
    const pixelHeight = Math.max(1, Math.round(cssHeight * nextDpr));
    if (
      stage.width > 0 &&
      pixelWidth === canvas.width &&
      pixelHeight === canvas.height &&
      nextDpr === dpr
    ) {
      return;
    }
    const oldWidth = stage.width;
    const oldHeight = stage.height;
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    dpr = nextDpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stage = {
      width: cssWidth,
      height: cssHeight,
      scale: clamp(Math.min(cssWidth, cssHeight) / 760, 0.72, 1.4),
    };
    if (oldWidth > 1 && oldHeight > 1) rescaleScene(oldWidth, oldHeight);
    skyGradient = kind === "firework" ? makeSkyGradient(ctx, cssWidth, cssHeight) : null;
  }

  /** 时间到：清空画面并停掉循环（组件还会再挂 460ms，但画布不必再画）。 */
  function finish(): void {
    if (finished) return;
    finished = true;
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function renderFrame(dt: number, time: number): void {
    const width = stage.width;
    const height = stage.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const progress = clamp(time / durationSec, 0, 1);
    const fade = fadeAt(progress);
    if (fade <= 0.003) return;

    if (skyGradient) {
      ctx.globalAlpha = fade;
      ctx.fillStyle = skyGradient;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
    }

    for (const particle of particles) {
      let local = 0;
      if (particle.respawn) {
        if (time < particle.delay) continue;
        // 一轮生命结束：进入下一轮（最多补到演出后段）。
        if (time >= particle.delay + (particle.cycle + 1) * particle.life) {
          const nextCycle = Math.floor((time - particle.delay) / particle.life);
          if (time >= durationSec * LOOP_STOP_RATIO) continue;
          particle.cycle = nextCycle;
          particle.respawn();
        }
        local = time - particle.delay - particle.cycle * particle.life;
        if (local < 0 || local >= particle.life) continue;
      } else {
        local = time - particle.delay;
        if (local < 0 || local >= particle.life) continue;
      }

      stepParticle(particle, dt, time, width, height);

      const norm = clamp(local / particle.life, 0, 1);
      let envelope = 1;
      // 每颗自己的淡入 / 淡出，保证循环补位时不会突然出现。
      if (norm < 0.12) envelope *= norm / 0.12;
      const outAt = particle.shrink > 0 ? 0.55 : 0.72;
      if (norm > outAt) envelope *= Math.max(0, 1 - (norm - outAt) / (1 - outAt));
      if (particle.twinkle > 0) {
        envelope *= 0.55 + 0.45 * Math.sin(time * particle.twinkle + particle.seed);
      }
      if (envelope <= 0.004) continue;

      const sizeScale = particle.shrink > 0 ? Math.max(0.15, 1 - particle.shrink * norm * norm) : 1;
      drawParticle(
        ctx,
        particle,
        fade * particle.alpha * envelope,
        time,
        particle.size * sizeScale,
        width,
        height,
      );
    }

    drawRockets(ctx, rockets, fade, time, height);
  }

  function frame(timestamp: number): void {
    rafId = 0;
    if (disposed || finished) return;
    // document.hidden 时不排队；visibilitychange 回来后再接上。
    if (document.hidden) return;
    const dt = lastTs > 0 ? clamp((timestamp - lastTs) / 1000, 0, MAX_STEP_SECONDS) : 0;
    lastTs = timestamp;
    // 用墙钟对齐 duration：标签页被隐藏时组件里的 setTimeout 也在走，
    // 两边不会错拍。
    const elapsed = (timestamp - startedAt) / 1000;
    if (elapsed >= durationSec) {
      finish();
      return;
    }
    renderFrame(dt, elapsed);
    rafId = requestAnimationFrame(frame);
  }

  function onVisibilityChange(): void {
    if (disposed || finished) return;
    if (document.hidden) {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      return;
    }
    if (rafId === 0) {
      lastTs = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }

  // 先按 CSS 尺寸 × DPR 设好画布，再生成粒子（生成时要用到 stage）。
  applyResize();
  const scene = buildScene(kind, count, stage, durationSec, accent, tint);
  particles = scene.particles;
  rockets = scene.rockets;

  // 软光配额：每帧粒子越多的配方，开 shadowBlur 的粒子占比越低（低端机
  // 60fps 优先）；html[data-perf="low"] 下完全不用 shadowBlur，柔光只靠渐变精灵。
  const perfLow = document.documentElement.getAttribute("data-perf") === "low";
  const shadowStride = perfLow ? 0 : count > 300 ? 4 : count > 180 ? 3 : count > 90 ? 2 : 1;
  if (shadowStride > 0) {
    for (let index = 0; index < particles.length; index += 1) {
      particles[index].soft = (index * 7 + 5) % shadowStride === 0;
    }
  }

  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => applyResize());
    observer.observe(canvas);
  } else {
    window.addEventListener("resize", applyResize);
  }
  document.addEventListener("visibilitychange", onVisibilityChange);

  lastTs = performance.now();
  rafId = requestAnimationFrame(frame);

  // 清理：取消 rAF → 断开监听 → 停掉观察 → 清空画布。可重复调用。
  return () => {
    if (disposed) return;
    disposed = true;
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    } else {
      window.removeEventListener("resize", applyResize);
    }
    document.removeEventListener("visibilitychange", onVisibilityChange);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}
