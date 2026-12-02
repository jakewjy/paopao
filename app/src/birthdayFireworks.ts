/**
 * 「小氧惢生日快乐」生日特效的画布层：环绕蛋糕的烟花、星屑和彩色纸屑。
 *
 * 为什么不直接复用 Fireworks.tsx：那套是「整块聊天面板随机放 6 发」，
 * 爆点均匀铺满整个聊天框；这一场要把爆点让开中间的蛋糕 ——
 * 左右两翼升空、上方炸开、底部飘纸屑，所以爆点、数量、颜色都按这一场写死，
 * 做成了独立的小引擎（和 GiftEffect 的粒子配方各自独立是同一个思路）。
 *
 * 纯 canvas 2D，不引第三方库；服务的是 7.8 秒的一次性演出，
 * 结束后由组件卸载触发清理，画布缩回 1×1，不留常驻大画布。
 */
import { BIRTHDAY_CAKE_PALETTE } from "./birthdayCakeSpec.ts";

type Spark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  ttl: number;
  life: number;
  gravity: number;
  drag: number;
  twinkle: number;
  flicker: number;
};

type Ribbon = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  angle: number;
  spin: number;
  color: string;
  sway: number;
  phase: number;
  life: number;
  ttl: number;
};

type Star = {
  /** 画布内的归一化坐标，窗口缩放时不用重排。 */
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
  color: string;
};

type Rocket = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startAt: number;
  rise: number;
  color: string;
};

type Flash = {
  x: number;
  y: number;
  color: string;
  radius: number;
  ttl: number;
  life: number;
};

type BurstPlan = {
  /** 爆炸时刻（相对开始的毫秒）。 */
  at: number;
  /** 归一化爆点。 */
  x: number;
  y: number;
  color: string;
  /** 爆炸半径占画布短边的比例。 */
  power: number;
  /** 有这项就先从画布底部升一枚礼花弹，再炸。 */
  rise?: number;
  /** 每发星星数量，默认按屏幕宽窄决定。 */
  count?: number;
};

/**
 * 爆点围着蛋糕排：上方两翼最密，两侧中段补位，最后 3 发做收尾。
 * 全部避开画面正中（蛋糕大约占 x 0.25–0.75、y 0.42–0.8）。
 */
const BURSTS: BurstPlan[] = [
  { at: 460, x: 0.15, y: 0.3, color: "#ffd166", power: 0.5, rise: 640 },
  { at: 780, x: 0.85, y: 0.26, color: "#ff6b8a", power: 0.52, rise: 620 },
  { at: 1160, x: 0.27, y: 0.16, color: "#7ee3d5", power: 0.44, rise: 600 },
  { at: 1520, x: 0.73, y: 0.14, color: "#c9a7ff", power: 0.46 },
  { at: 2140, x: 0.11, y: 0.5, color: "#ffb38a", power: 0.4, rise: 560 },
  { at: 2500, x: 0.89, y: 0.46, color: "#ffe08a", power: 0.42, rise: 560 },
  { at: 3260, x: 0.19, y: 0.25, color: "#ffd166", power: 0.5, rise: 620 },
  { at: 3620, x: 0.81, y: 0.22, color: "#ff6b8a", power: 0.5, rise: 620 },
  { at: 4620, x: 0.13, y: 0.34, color: "#7ee3d5", power: 0.48, rise: 600 },
  { at: 4860, x: 0.87, y: 0.3, color: "#c9a7ff", power: 0.48, rise: 600 },
  { at: 5120, x: 0.5, y: 0.1, color: "#ffe08a", power: 0.6 },
];

const WARM_WHITE = "#fff8e6";

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const easeOutCubic = (value: number) => 1 - Math.pow(1 - value, 3);

const rgbCache = new Map<string, string>();

function rgba(hex: string, alpha: number): string {
  let rgb = rgbCache.get(hex);
  if (!rgb) {
    const value = Number.parseInt(hex.slice(1), 16);
    rgb = `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
    rgbCache.set(hex, rgb);
  }
  return `rgba(${rgb}, ${alpha})`;
}

const spriteCache = new Map<string, HTMLCanvasElement>();

/** 预渲染 64×64 发光贴图，每帧只 drawImage，不给几百颗火星开 shadowBlur。 */
function glowSprite(color: string): HTMLCanvasElement {
  const cached = spriteCache.get(color);
  if (cached) return cached;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const center = size / 2;
    const gradient = context.createRadialGradient(
      center,
      center,
      0,
      center,
      center,
      center,
    );
    gradient.addColorStop(0, "rgba(255, 255, 255, 0.98)");
    gradient.addColorStop(0.09, "rgba(255, 255, 255, 0.92)");
    gradient.addColorStop(0.22, rgba(color, 1));
    gradient.addColorStop(0.48, rgba(color, 0.8));
    gradient.addColorStop(0.76, rgba(color, 0.26));
    gradient.addColorStop(1, rgba(color, 0));
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(center, center, center, 0, Math.PI * 2);
    context.fill();
  }
  spriteCache.set(color, canvas);
  return canvas;
}

const ribbonCache = new Map<string, HTMLCanvasElement>();

/** 圆角矩形路径（arcTo 手绘，不依赖 roundRect API）。 */
function roundedRectPath(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

/**
 * 预渲染一张柔边纸屑贴图：中间纯色、边缘径向渐隐，
 * 每帧只 drawImage，不逐片开 shadowBlur / filter。
 */
function ribbonSprite(color: string): HTMLCanvasElement {
  const cached = ribbonCache.get(color);
  if (cached) return cached;
  const width = 48;
  const height = 32;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = color;
    roundedRectPath(context, 2.5, 2.5, width - 5, height - 5, (height - 5) / 2);
    context.fill();
    // 用径向渐变裁掉硬边：中心保留纯色，边缘完全透明。
    context.globalCompositeOperation = "destination-in";
    const mask = context.createRadialGradient(
      width / 2,
      height / 2,
      2,
      width / 2,
      height / 2,
      width * 0.58,
    );
    mask.addColorStop(0, "rgba(255, 255, 255, 1)");
    mask.addColorStop(0.58, "rgba(255, 255, 255, 1)");
    mask.addColorStop(1, "rgba(255, 255, 255, 0)");
    context.fillStyle = mask;
    context.fillRect(0, 0, width, height);
  }
  ribbonCache.set(color, canvas);
  return canvas;
}

export type BirthdayFireworksOptions = {
  /** 演出总时长，和组件 / CSS 的收尾时间一致。 */
  durationMs: number;
};

/**
 * 在 canvas 上播放一场生日烟花。返回取消函数；组件卸载、切会话、
 * 再次触发都会调用它，保证动画帧、ResizeObserver 和画布内容都清干净。
 */
export function playBirthdayFireworks(
  canvas: HTMLCanvasElement,
  options: BirthdayFireworksOptions,
): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let width = 0;
  let height = 0;
  let stars: Star[] = [];
  let rockets: Rocket[] = [];
  let sparks: Spark[] = [];
  let ribbons: Ribbon[] = [];
  const flashes: Flash[] = [];
  const fired = new Set<number>();

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width || canvas.clientWidth));
    height = Math.max(1, Math.round(rect.height || canvas.clientHeight));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 改 width/height 会重置 2D 上下文状态，混合模式要重新设。
    context.globalCompositeOperation = "lighter";
    context.clearRect(0, 0, width, height);
  };
  resize();

  const seedStars = () => {
    const count = Math.round(clamp01(width / 900) * 46 + 26);
    stars = Array.from({ length: count }, () => {
      const palette = BIRTHDAY_CAKE_PALETTE;
      return {
        x: Math.random(),
        y: rand(0.04, 0.82),
        r: rand(0.6, 1.7),
        phase: rand(0, Math.PI * 2),
        speed: rand(0.5, 1.5),
        color:
          Math.random() > 0.72
            ? WARM_WHITE
            : palette[Math.floor(Math.random() * palette.length)],
      };
    });
  };
  seedStars();

  const compact = width < 560;

  const spawnBurst = (plan: BurstPlan) => {
    const x = plan.x * width;
    const y = plan.y * height;
    const shortest = Math.min(width, height);
    flashes.push({
      x,
      y,
      color: plan.color,
      radius: shortest * (plan.power * 0.2),
      ttl: 0.36,
      life: 0,
    });

    const count = plan.count ?? Math.round((compact ? 58 : 78) + rand(-8, 14));
    for (let index = 0; index < count; index += 1) {
      // 圆周均匀分布再抖动：炸开像一朵花，而不是一团噪点。
      const angle = (index / count) * Math.PI * 2 + rand(-0.06, 0.06);
      const speed =
        shortest *
        plan.power *
        1.5 *
        (index % 6 === 0 ? rand(0.24, 0.4) : rand(0.46, 0.98));
      // 每发 1 个主色 + 白色高光，不再混入随机色相。
      const sparkColor = index % 5 === 0 ? WARM_WHITE : plan.color;
      sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(1.3, 2.5),
        color: sparkColor,
        ttl: rand(1.3, 2.05),
        life: 0,
        gravity: rand(58, 102),
        drag: rand(0.7, 1.15),
        twinkle: rand(0, Math.PI * 2),
        flicker: rand(9, 17),
      });
    }

    // 金色余烬：比主火星慢半拍落下，收尾时不至于「啪一下全没了」。
    for (let index = 0; index < (compact ? 7 : 11); index += 1) {
      const angle = rand(0, Math.PI * 2);
      sparks.push({
        x,
        y,
        vx: Math.cos(angle) * rand(8, shortest * plan.power * 0.16),
        vy: Math.sin(angle) * rand(8, 26) - rand(8, 28),
        size: rand(1, 1.8),
        color: WARM_WHITE,
        ttl: rand(1.5, 2.2),
        life: 0,
        gravity: rand(24, 46),
        drag: rand(0.5, 0.9),
        twinkle: rand(0, Math.PI * 2),
        flicker: rand(13, 22),
      });
    }
  };

  const drawRocket = (rocket: Rocket, elapsed: number) => {
    const progress = clamp01((elapsed - rocket.startAt) / rocket.rise);
    const eased = easeOutCubic(progress);
    const x = rocket.fromX + (rocket.toX - rocket.fromX) * eased;
    const y = rocket.fromY + (rocket.toY - rocket.fromY) * eased;
    const prevT = Math.max(0, progress - 0.05);
    const prevX = rocket.fromX + (rocket.toX - rocket.fromX) * easeOutCubic(prevT);
    const prevY = rocket.fromY + (rocket.toY - rocket.fromY) * easeOutCubic(prevT);
    const dx = x - prevX;
    const dy = y - prevY;
    const length = Math.hypot(dx, dy) || 1;
    // 固定 26px 尾迹，和 Fireworks 一样避免靠近底部时拉成一条激光。
    const tailX = x - (dx / length) * 26;
    const tailY = y - (dy / length) * 26;
    const sprite = glowSprite(rocket.color);

    context.globalAlpha = 0.68;
    context.strokeStyle = rocket.color;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(tailX, tailY);
    context.lineTo(x, y);
    context.stroke();

    context.globalAlpha = 0.95;
    context.drawImage(sprite, x - 8, y - 8, 16, 16);

    for (let index = 1; index <= 3; index += 1) {
      const px = x - (dx / length) * (26 + index * 5);
      const py = y - (dy / length) * (26 + index * 5);
      context.globalAlpha = 0.3 - index * 0.06;
      const size = 6.5 - index * 1;
      context.drawImage(sprite, px - size / 2, py - size / 2, size, size);
    }
  };

  let stopped = false;
  let frameId = 0;
  const startedAt = performance.now();
  let lastNow = startedAt;
  let nextRibbonAt = 780;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.cancelAnimationFrame(frameId);
    observer?.disconnect();
    context.setTransform(1, 0, 0, 1, 0, 0);
    canvas.width = 1;
    canvas.height = 1;
  };

  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => {
      if (stopped) return;
      resize();
    });
    observer.observe(canvas);
  }

  const frame = (now: number) => {
    if (stopped) return;
    const elapsed = now - startedAt;
    const dt = Math.min((now - lastNow) / 1000, 0.05);
    lastNow = now;

    context.clearRect(0, 0, width, height);
    context.globalCompositeOperation = "lighter";

    // 0. 底噪星空：柔光小点（径向渐变贴图），不画实心圆。
    for (const star of stars) {
      const alpha =
        0.18 + 0.4 * (0.5 + 0.5 * Math.sin(now / 1000 * star.speed + star.phase));
      const sprite = glowSprite(star.color);
      const size = Math.max(3, star.r * 4.2);
      context.globalAlpha = alpha;
      context.drawImage(
        sprite,
        star.x * width - size / 2,
        star.y * height - size / 2,
        size,
        size,
      );
    }

    // 1. 礼花弹升空。
    for (const rocket of rockets) {
      if (elapsed >= rocket.startAt && elapsed < rocket.startAt + rocket.rise) {
        drawRocket(rocket, elapsed);
      }
    }

    // 2. 到点爆炸（每发只炸一次）。
    BURSTS.forEach((plan, index) => {
      if (elapsed < plan.at || fired.has(index)) return;
      fired.add(index);
      spawnBurst(plan);
    });

    // 3. 爆炸冲击波：一圈描边圆从很小放大淡出 + 同色柔光，收得很快不抢戏。
    const aliveFlashes: Flash[] = [];
    for (const flash of flashes) {
      flash.life += dt;
      const progress = flash.life / flash.ttl;
      if (progress >= 1) continue;
      aliveFlashes.push(flash);
      const ringAlpha = Math.pow(1 - progress, 1.7);
      const radius = flash.radius * (0.18 + easeOutCubic(progress) * 0.82);
      context.globalAlpha = ringAlpha * 0.22;
      context.strokeStyle = flash.color;
      context.lineWidth = 1.6 + (1 - progress) * 1.4;
      context.beginPath();
      context.arc(flash.x, flash.y, radius, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha = ringAlpha * 0.3;
      const sprite = glowSprite(flash.color);
      context.drawImage(
        sprite,
        flash.x - radius * 1.15,
        flash.y - radius * 1.15,
        radius * 2.3,
        radius * 2.3,
      );
    }
    flashes.length = 0;
    flashes.push(...aliveFlashes);

    // 4. 满天火星：位置按秒积分、阻力按帧衰减，50ms 的 dt 封顶保证不瞬移。
    const alive: Spark[] = [];
    for (const spark of sparks) {
      spark.life += dt;
      const progress = spark.life / spark.ttl;
      if (progress >= 1) continue;
      spark.vx *= 1 - spark.drag * dt;
      spark.vy = spark.vy * (1 - spark.drag * dt) + spark.gravity * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      alive.push(spark);

      const fade = progress < 0.12 ? progress / 0.12 : Math.pow(1 - progress, 1.25);
      const twinkle =
        0.72 + 0.28 * Math.sin(spark.life * spark.flicker + spark.twinkle);
      const alpha = clamp01(fade * twinkle);
      if (alpha <= 0.01) continue;

      // 发光拖尾：顺着速度方向三段短尾，alpha 阶梯衰减，慢下来自动渐隐。
      const speed = Math.hypot(spark.vx, spark.vy);
      const tailFade = clamp01(speed / 110);
      if (tailFade > 0.02) {
        const ux = spark.vx / (speed || 1);
        const uy = spark.vy / (speed || 1);
        const tailLen = Math.min(26, 7 + speed * 0.14);
        const segments = [
          { back: tailLen * 0.34, stepAlpha: 0.5, width: spark.size * 0.7 },
          { back: tailLen * 0.68, stepAlpha: 0.26, width: spark.size * 0.48 },
          { back: tailLen, stepAlpha: 0.11, width: spark.size * 0.32 },
        ];
        context.strokeStyle = spark.color;
        context.lineCap = "round";
        for (let seg = 0; seg < segments.length; seg += 1) {
          const from = seg === 0 ? 0 : segments[seg - 1].back;
          context.globalAlpha = alpha * tailFade * segments[seg].stepAlpha;
          context.lineWidth = Math.max(0.6, segments[seg].width);
          context.beginPath();
          context.moveTo(spark.x - ux * from, spark.y - uy * from);
          context.lineTo(
            spark.x - ux * segments[seg].back,
            spark.y - uy * segments[seg].back,
          );
          context.stroke();
        }
      }

      // 火星本体：外圈柔光 + 热核，两层都是径向渐变贴图，没有实心圆点。
      const sprite = glowSprite(spark.color);
      const halo = spark.size * 6;
      context.globalAlpha = alpha * 0.85;
      context.drawImage(
        sprite,
        spark.x - halo / 2,
        spark.y - halo / 2,
        halo,
        halo,
      );
      const core = spark.size * 3;
      context.globalAlpha = alpha;
      context.drawImage(
        sprite,
        spark.x - core / 2,
        spark.y - core / 2,
        core,
        core,
      );
    }
    sparks = alive;

    // 5. 彩色纸屑：从画面上沿持续飘落，补足「庆祝」的氛围。
    if (elapsed > nextRibbonAt && elapsed < options.durationMs - 900) {
      nextRibbonAt = elapsed + rand(80, 180);
      const palette = BIRTHDAY_CAKE_PALETTE;
      ribbons.push({
        x: rand(0.03, 0.97) * width,
        y: -12,
        vx: rand(-16, 16),
        vy: rand(26, 62),
        width: rand(5, 9),
        height: rand(2.4, 4.2),
        angle: rand(0, Math.PI * 2),
        spin: rand(-3.4, 3.4),
        color: palette[Math.floor(Math.random() * (palette.length - 1))],
        sway: rand(12, 34),
        phase: rand(0, Math.PI * 2),
        life: 0,
        ttl: rand(4, 6.4),
      });
    }
    const aliveRibbons: Ribbon[] = [];
    for (const ribbon of ribbons) {
      ribbon.life += dt;
      if (ribbon.life >= ribbon.ttl) continue;
      ribbon.vy += 12 * dt;
      ribbon.x +=
        ribbon.vx * dt + Math.sin(ribbon.life * 1.7 + ribbon.phase) * ribbon.sway * dt;
      ribbon.y += ribbon.vy * dt;
      ribbon.angle += ribbon.spin * dt;
      if (ribbon.y > height + 20) continue;
      aliveRibbons.push(ribbon);

      const fade = Math.min(1, (ribbon.ttl - ribbon.life) / 0.8);
      context.globalAlpha = 0.9 * fade;
      const sprite = ribbonSprite(ribbon.color);
      const margin = 1.7; // 贴图自带柔边，放大一点让边缘更透气。
      context.save();
      context.translate(ribbon.x, ribbon.y);
      context.rotate(ribbon.angle);
      context.drawImage(
        sprite,
        (-ribbon.width / 2) * margin,
        (-ribbon.height / 2) * margin,
        ribbon.width * margin,
        ribbon.height * margin,
      );
      context.restore();
    }
    ribbons = aliveRibbons;

    if (elapsed > options.durationMs + 400) {
      stop();
      return;
    }

    frameId = window.requestAnimationFrame(frame);
  };

  // 升空的礼花弹在爆炸前就登记好，frame 里按 startAt → at 播放。
  for (const plan of BURSTS) {
    if (!plan.rise) continue;
    const toX = plan.x * width;
    const toY = plan.y * height;
    rockets.push({
      fromX: clamp01(plan.x + rand(-0.06, 0.06)) * width,
      fromY: height + 8,
      toX,
      toY,
      startAt: Math.max(0, plan.at - plan.rise),
      rise: plan.rise,
      color: plan.color,
    });
  }

  frameId = window.requestAnimationFrame(frame);
  return stop;
}
