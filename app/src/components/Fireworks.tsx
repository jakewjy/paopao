import { useEffect, useRef, type CSSProperties } from "react";
import { prefersReducedMotion } from "../motion.ts";
import { playEffectSound } from "../effectSounds";

/**
 * 聊天框烟花彩蛋。
 *
 * 用户把带有「烟花 / 生日 / 庆祝」等关键词的消息发出去之后，ChatView 让 `run` 自增；
 * 组件在聊天面板上盖一层不接收点击的 canvas，播放约 3 秒的烟花：
 * 底部升起 5 发礼花弹，到最高点炸成径向渐变发光粒子（alpha 阶梯衰减的短拖尾，
 * 慢下来自动渐隐），每发带一圈冲击波环和 ≤10% 的极轻屏幕闪（120ms 内淡出）；
 * 配色收敛到 effects.css 的纯色板（玫红/暖金/天青/苹果蓝/紫），每发 1 主色。
 *
 * 设计约束：
 * - 纯 canvas，不依赖第三方动画库；窗口大小变化时按 CSS 尺寸和 DPR 重建画布。
 * - 系统开启「减少动态效果」时不升空，只在聊天框中部放一次柔和的静态烟花，
 *   1.6 秒内淡出，避免大范围运动。
 * - `run` 再次变化会取消上一轮动画并从新的一轮开始，连发不会叠加。
 */

/**
 * 触发关键词：消息里出现任意一个就放烟花。
 *
 * 「生日」已经覆盖「过生日 / 生日快乐 / 生日蛋糕」等常见说法，
 * 后面几个长词单独列出来，方便以后按产品需求单独增删；
 * 「烟花烟花」这类旧口令也因为包含「烟花」继续生效。
 */
export const FIREWORKS_KEYWORDS = [
  "烟花",
  "生日",
  "过生日",
  "生日快乐",
  "庆生",
  "庆祝",
] as const;

/** 发送内容是否命中烟花关键词；只做包含匹配，不改动原文。 */
export function shouldLaunchFireworks(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  return FIREWORKS_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

/**
 * 纯色板来自 effects.css 的共享 token（--fx-pink / --fx-gold / --fx-cyan /
 * --fx-blue / --fx-violet），canvas 里不能直接引用 CSS 变量，开演前读一次。
 * 每发只取 1 个主色，配暖金余烬 + 白色高光，≤2 色相（设计契约 §D）。
 */
const FX_TOKEN_FALLBACK = {
  pink: "#ff375f",
  gold: "#ffcc00",
  cyan: "#64d2ff",
  blue: "#0a84ff",
  violet: "#bf5af2",
} as const;

const WARM_WHITE = "#fff8e1";

function readFxPalette(): string[] {
  const root = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string): string => {
    const value = root.getPropertyValue(name).trim();
    return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  };
  return [
    token("--fx-pink", FX_TOKEN_FALLBACK.pink),
    token("--fx-gold", FX_TOKEN_FALLBACK.gold),
    token("--fx-cyan", FX_TOKEN_FALLBACK.cyan),
    token("--fx-blue", FX_TOKEN_FALLBACK.blue),
    token("--fx-violet", FX_TOKEN_FALLBACK.violet),
  ];
}

type Particle = {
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

type Rocket = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** 相对动画开始的升空时间（毫秒）。 */
  launchAt: number;
  /** 升空耗时（毫秒）。 */
  rise: number;
  color: string;
  power: number;
  exploded: boolean;
};

type Flash = {
  x: number;
  y: number;
  color: string;
  radius: number;
  ttl: number;
  life: number;
  /** 静态降级（减少动态效果）：只留柔光与淡光环，不走冲击波环。 */
  reduced: boolean;
};

type ScreenFlash = {
  life: number;
  ttl: number;
  strength: number;
};

const rgbCache = new Map<string, string>();

/** #rrggbb → `r, g, b`，用于在渐变里配透明度。 */
function rgbOf(hex: string): string {
  const cached = rgbCache.get(hex);
  if (cached) return cached;
  const value = Number.parseInt(hex.slice(1), 16);
  const rgb = `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
  rgbCache.set(hex, rgb);
  return rgb;
}

function rgba(hex: string, alpha: number): string {
  return `rgba(${rgbOf(hex)}, ${alpha})`;
}

const spriteCache = new Map<string, HTMLCanvasElement>();

/**
 * 预渲染一张 64×64 的发光贴图，每帧只做 drawImage。
 * 比每个粒子都开 shadowBlur 便宜得多，手机端也稳。
 */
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
    gradient.addColorStop(0.08, "rgba(255, 255, 255, 0.9)");
    gradient.addColorStop(0.2, rgba(color, 1));
    gradient.addColorStop(0.46, rgba(color, 0.82));
    gradient.addColorStop(0.74, rgba(color, 0.3));
    gradient.addColorStop(1, rgba(color, 0));
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(center, center, center, 0, Math.PI * 2);
    context.fill();
  }
  spriteCache.set(color, canvas);
  return canvas;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const easeOutCubic = (value: number) => 1 - Math.pow(1 - value, 3);

/** 深色模式用加色混合更亮；浅色模式用普通混合，避免被米白底冲淡。 */
function isDarkTheme(): boolean {
  const attr = document.documentElement.getAttribute("data-appearance");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * 浅色主题下临时压暗聊天框，让烟花有夜空一样的对比度。
 * 只持续到动画结束，不改变应用本身的深浅色设置。
 */
function washEnvelope(
  elapsed: number,
  fadeIn: number,
  holdUntil: number,
  fadeOut: number,
): number {
  if (elapsed <= 0) return 0;
  if (elapsed < fadeIn) return elapsed / fadeIn;
  if (elapsed < holdUntil) return 1;
  return Math.max(0, 1 - (elapsed - holdUntil) / fadeOut);
}

/**
 * 在 canvas 上播放一轮烟花。返回取消函数；组件卸载或再次触发时会调用，
 * 保证动画帧、ResizeObserver 和画布内容都被清干净。
 */
function playFireworks(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};

  const reduced = prefersReducedMotion();
  const dark = isDarkTheme();
  // 纯色板读共享 token；每发 1 主色 + 暖金余烬 + 白色高光。
  const palette = readFxPalette();
  const gold = palette[1];
  const composite: GlobalCompositeOperation = dark ? "lighter" : "source-over";
  // 浅色主题补一层短促的「夜空」；深色主题本身就是深底，不需要。
  const washMax = dark ? 0 : reduced ? 0.2 : 0.3;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let width = 0;
  let height = 0;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width || canvas.clientWidth));
    height = Math.max(1, Math.round(rect.height || canvas.clientHeight));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 改 width/height 会重置 2D 上下文的全部状态，混合模式要重新设。
    context.globalCompositeOperation = composite;
    context.clearRect(0, 0, width, height);
  };
  resize();

  let particles: Particle[] = [];
  const flashes: Flash[] = [];
  const rockets: Rocket[] = [];
  const compact = width < 560;
  /** 每次炸开的极轻屏幕闪：≤10% 白，120ms 内淡出。 */
  const screenFlash: ScreenFlash = { life: 1, ttl: 0.12, strength: 0 };

  const explosion = (
    x: number,
    y: number,
    color: string,
    power: number,
    reducedBurst = false,
  ) => {
    flashes.push({
      x,
      y,
      color,
      radius: reducedBurst ? 46 : Math.min(width, height) * 0.13,
      ttl: reducedBurst ? 0.9 : 0.42,
      life: 0,
      reduced: reducedBurst,
    });
    if (!reducedBurst) {
      // 极轻的整屏白闪：每发只叠加到 10%，120ms 内淡出。
      screenFlash.life = 0;
      screenFlash.strength = Math.min(0.1, screenFlash.strength + 0.07);
    }

    const count = reducedBurst
      ? 24
      : Math.round((compact ? 52 : 78) + Math.random() * 18);
    for (let index = 0; index < count; index += 1) {
      // 圆周均匀分布再抖动，炸开时像一朵花，而不是随机噪点。
      const angle =
        (index / count) * Math.PI * 2 + rand(-0.07, 0.07);
      const speed = reducedBurst
        ? 0
        : power *
          (index % 7 === 0 ? rand(0.22, 0.4) : rand(0.48, 1)) *
          rand(0.82, 1);
      // 减少动态效果时粒子原地铺成一圈，只淡出、不飞散。
      const spread = reducedBurst ? rand(16, Math.min(width, height) * 0.11) : 0;
      // 每发只 1 个主色 + 白色高光，不再混入随机色相。
      const sparkColor = index % 5 === 0 ? WARM_WHITE : color;
      particles.push({
        x: x + Math.cos(angle) * spread,
        y: y + Math.sin(angle) * spread,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: rand(1.3, 2.4),
        color: sparkColor,
        ttl: reducedBurst ? rand(0.9, 1.4) : rand(0.95, 1.75),
        life: 0,
        gravity: reducedBurst ? 0 : rand(72, 124),
        drag: reducedBurst ? 0 : rand(0.9, 1.5),
        twinkle: rand(0, Math.PI * 2),
        flicker: reducedBurst ? 0 : rand(9, 18),
      });
    }

    if (!reducedBurst) {
      // 一圈很淡的暖金余烬（主色是金时换白色），落下时比主粒子慢半拍。
      const emberColor = color === gold ? WARM_WHITE : gold;
      for (let index = 0; index < (compact ? 6 : 10); index += 1) {
        const angle = rand(0, Math.PI * 2);
        const speed = rand(8, power * 0.18);
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - rand(8, 30),
          size: rand(1, 1.7),
          color: emberColor,
          ttl: rand(1.4, 2.1),
          life: 0,
          gravity: rand(26, 48),
          drag: rand(0.5, 0.9),
          twinkle: rand(0, Math.PI * 2),
          flicker: rand(14, 24),
        });
      }
    }
  };

  if (reduced) {
    explosion(width / 2, height * 0.38, palette[1], 0, true);
  } else {
    const power = Math.min(width, height) * 0.5;
    const shots = compact ? 5 : 6;
    const lane = [0.22, 0.78, 0.38, 0.62, 0.5, 0.3];
    for (let index = 0; index < shots; index += 1) {
      const toX = width * clamp01(lane[index] + rand(-0.06, 0.06));
      const toY =
        height * (index === shots - 1 ? 0.3 : rand(0.16, 0.54));
      rockets.push({
        fromX: width * clamp01(lane[index] + rand(-0.12, 0.12)),
        fromY: height + 6,
        toX,
        toY,
        launchAt: 90 + index * 230 + rand(-40, 40),
        rise: rand(420, 560),
        color: palette[index % palette.length],
        power: index === shots - 1 ? power * 1.15 : power,
        exploded: false,
      });
    }
  }

  let stopped = false;
  let frameId = 0;
  const startedAt = performance.now();
  let lastNow = startedAt;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.cancelAnimationFrame(frameId);
    observer?.disconnect();
    context.setTransform(1, 0, 0, 1, 0, 0);
    // 收回到 1×1，动画结束后不长期占一块和聊天面板一样大的透明画布。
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

  const drawRocket = (rocket: Rocket, progress: number) => {
    const eased = easeOutCubic(progress);
    const x = rocket.fromX + (rocket.toX - rocket.fromX) * eased;
    const y = rocket.fromY + (rocket.toY - rocket.fromY) * eased;
    const prevT = Math.max(0, progress - 0.04);
    const prevX = rocket.fromX + (rocket.toX - rocket.fromX) * easeOutCubic(prevT);
    const prevY = rocket.fromY + (rocket.toY - rocket.fromY) * easeOutCubic(prevT);
    const dx = x - prevX;
    const dy = y - prevY;
    const length = Math.hypot(dx, dy) || 1;
    // 固定 24px 的尾迹：不能按 progress 差值算，靠近底部时会拉成一条长激光。
    const tailX = x - (dx / length) * 24;
    const tailY = y - (dy / length) * 24;
    const sprite = glowSprite(rocket.color);

    context.globalAlpha = 0.7;
    context.strokeStyle = rocket.color;
    context.lineWidth = 2.2;
    context.beginPath();
    context.moveTo(tailX, tailY);
    context.lineTo(x, y);
    context.stroke();

    context.globalAlpha = 0.95;
    context.drawImage(sprite, x - 8, y - 8, 16, 16);

    // 尾焰：沿尾迹方向点几颗小火星。
    for (let index = 1; index <= 3; index += 1) {
      const px = x - (dx / length) * (24 + index * 5);
      const py = y - (dy / length) * (24 + index * 5);
      context.globalAlpha = 0.34 - index * 0.07;
      const size = 7 - index * 1.1;
      context.drawImage(sprite, px - size / 2, py - size / 2, size, size);
    }
  };

  const frame = (now: number) => {
    if (stopped) return;
    const elapsed = now - startedAt;
    const dt = Math.min((now - lastNow) / 1000, 0.05);
    lastNow = now;

    context.clearRect(0, 0, width, height);

    // 0. 浅色主题的临时「夜空」：快速淡入，最后一发余烬落下前淡出。
    if (washMax > 0) {
      const envelope = washEnvelope(
        elapsed,
        reduced ? 220 : 260,
        reduced ? 850 : 2700,
        reduced ? 450 : 520,
      );
      const wash = washMax * envelope;
      if (wash > 0.003) {
        context.globalCompositeOperation = "source-over";
        context.globalAlpha = 1;
        const gradient = context.createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, `rgba(9, 11, 22, ${wash})`);
        gradient.addColorStop(0.7, `rgba(9, 11, 22, ${wash * 0.9})`);
        gradient.addColorStop(1, `rgba(9, 11, 22, ${wash * 0.72})`);
        context.fillStyle = gradient;
        context.fillRect(0, 0, width, height);
        context.globalCompositeOperation = composite;
      }
    }

    // 1. 礼花弹升空，到顶后爆炸。
    if (!reduced) {
      for (const rocket of rockets) {
        if (rocket.exploded || elapsed < rocket.launchAt) continue;
        const progress = (elapsed - rocket.launchAt) / rocket.rise;
        if (progress >= 1) {
          rocket.exploded = true;
          explosion(
            rocket.toX,
            rocket.toY,
            rocket.color,
            rocket.power * Math.min(1, height / 620),
          );
        } else {
          drawRocket(rocket, progress);
        }
      }
    }

    // 2. 爆炸闪光 + 冲击波环：一圈描边圆从很小放大淡出；静态降级只留柔光。
    for (const flash of flashes) {
      flash.life += dt;
      if (flash.life >= flash.ttl) continue;
      const progress = flash.life / flash.ttl;
      const sprite = glowSprite(flash.color);
      if (flash.reduced) {
        // 静态烟花：柔光 + 一圈很淡的光环，只淡出、不扩散。
        const alpha = Math.pow(1 - progress, 2);
        const radius = flash.radius * (0.25 + easeOutCubic(progress) * 0.75);
        context.globalAlpha = alpha * (dark ? 0.55 : 0.42);
        context.drawImage(
          sprite,
          flash.x - radius * 1.7,
          flash.y - radius * 1.7,
          radius * 3.4,
          radius * 3.4,
        );
        context.globalAlpha = alpha * 0.52;
        context.strokeStyle = flash.color;
        context.lineWidth = 1.2 + (1 - progress) * 2;
        context.beginPath();
        context.arc(flash.x, flash.y, radius, 0, Math.PI * 2);
        context.stroke();
        continue;
      }
      const ringAlpha = Math.pow(1 - progress, 1.8);
      const radius = flash.radius * (0.16 + easeOutCubic(progress) * 0.84);
      context.globalAlpha = ringAlpha * (dark ? 0.5 : 0.38);
      context.drawImage(
        sprite,
        flash.x - radius * 1.6,
        flash.y - radius * 1.6,
        radius * 3.2,
        radius * 3.2,
      );
      // 冲击波环：开始粗而实，越放越大、越变越细，最后透明。
      context.globalAlpha = ringAlpha * 0.85;
      context.strokeStyle = flash.color;
      context.lineWidth = 1.4 + (1 - progress) * 2.2;
      context.beginPath();
      context.arc(flash.x, flash.y, radius, 0, Math.PI * 2);
      context.stroke();
    }

    // 3. 粒子：先拖尾再发光头，重力 + 空气阻力。
    const alive: Particle[] = [];
    for (const particle of particles) {
      particle.life += dt;
      if (particle.life >= particle.ttl) continue;
      const damp = Math.exp(-particle.drag * dt);
      particle.vx *= damp;
      particle.vy = particle.vy * damp + particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      if (particle.y > height + 48 || particle.x < -48 || particle.x > width + 48) {
        continue;
      }
      alive.push(particle);

      const progress = particle.life / particle.ttl;
      const fade =
        progress < 0.1
          ? progress / 0.1
          : Math.pow(1 - (progress - 0.1) / 0.9, 1.1);
      const twinkle =
        particle.flicker === 0
          ? 1
          : 0.76 + 0.24 * Math.sin(particle.twinkle + particle.life * particle.flicker);
      const alpha = clamp01(fade) * twinkle;

      // 发光拖尾：顺着速度方向三段短尾，alpha 阶梯衰减；粒子慢下来就渐隐。
      const speed = Math.hypot(particle.vx, particle.vy);
      const tailFade = clamp01(speed / 130);
      if (tailFade > 0.02) {
        const ux = particle.vx / (speed || 1);
        const uy = particle.vy / (speed || 1);
        const tailLen = Math.min(30, 8 + speed * 0.16);
        const segments = [
          { back: tailLen * 0.34, stepAlpha: 0.52, width: particle.size * 0.72 },
          { back: tailLen * 0.68, stepAlpha: 0.28, width: particle.size * 0.5 },
          { back: tailLen, stepAlpha: 0.12, width: particle.size * 0.34 },
        ];
        context.strokeStyle = particle.color;
        context.lineCap = "round";
        for (let seg = 0; seg < segments.length; seg += 1) {
          const from = seg === 0 ? 0 : segments[seg - 1].back;
          context.globalAlpha = alpha * tailFade * segments[seg].stepAlpha;
          context.lineWidth = Math.max(0.7, segments[seg].width);
          context.beginPath();
          context.moveTo(particle.x - ux * from, particle.y - uy * from);
          context.lineTo(
            particle.x - ux * segments[seg].back,
            particle.y - uy * segments[seg].back,
          );
          context.stroke();
        }
      }

      // 粒子本体：外圈柔光 + 热核，两层都是径向渐变贴图，没有实心圆点。
      const sprite = glowSprite(particle.color);
      const halo = particle.size * 4.8;
      context.globalAlpha = alpha * (dark ? 0.82 : 0.5);
      context.drawImage(
        sprite,
        particle.x - halo,
        particle.y - halo,
        halo * 2,
        halo * 2,
      );
      const core = particle.size * 2.6;
      context.globalAlpha = alpha;
      context.drawImage(
        sprite,
        particle.x - core,
        particle.y - core,
        core * 2,
        core * 2,
      );
    }
    particles = alive;

    // 4. 极轻的屏幕闪：整屏 ≤10% 白，120ms 内淡出，压在粒子之上。
    if (screenFlash.life < screenFlash.ttl) {
      screenFlash.life += dt;
      const flashProgress = clamp01(screenFlash.life / screenFlash.ttl);
      context.globalAlpha = screenFlash.strength * (1 - flashProgress);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.globalAlpha = 1;
    }

    const finished =
      reduced || (rockets.every((rocket) => rocket.exploded) && particles.length === 0);
    if (finished && elapsed > (reduced ? 1500 : 2200)) {
      // 多等一小段，让最后一枚余烬落干净再收尾。
      if (particles.length === 0) {
        stop();
        return;
      }
    }
    if (elapsed > (reduced ? 2400 : 5200)) {
      stop();
      return;
    }

    frameId = window.requestAnimationFrame(frame);
  };

  frameId = window.requestAnimationFrame(frame);
  return stop;
}

type FireworksProps = {
  /** 每发送一次命中关键词的消息加 1；0 表示从未触发。 */
  run: number;
};

export function Fireworks({ run }: FireworksProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (run <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    // 音效时间线：一声「咻」+ 四声「砰」，和礼花弹升空节奏对齐；
    // 减少动效时画布只放静态烟花，这里不排音效。
    const timers: number[] = [];
    if (!prefersReducedMotion()) {
      playEffectSound("firework-launch");
      for (const burstAt of [0.55, 1.35, 2.15, 2.9]) {
        timers.push(window.setTimeout(() => playEffectSound("firework-burst"), burstAt * 1000));
      }
    }
    const stop = playFireworks(canvas);
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      stop();
    };
  }, [run]);

  return (
    <div
      className="fireworks-layer"
      data-testid="fireworks"
      data-run={run}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} />
      {/* 氛围余烬：画面上方缓缓飘落的暖色光点，让夜空「有空气」。 */}
      {!prefersReducedMotion() && (
        <span className="fireworks-embers">
          {Array.from({ length: 12 }, (_, index) => (
            <i
              key={index}
              style={
                {
                  "--ex": `${(index * 29 + 6) % 94}%`,
                  "--ed": `${(index % 6) * 0.7}s`,
                  "--et": `${5 + (index % 5) * 1.4}s`,
                  "--es": `${2 + (index % 3)}px`,
                } as CSSProperties
              }
            />
          ))}
        </span>
      )}
    </div>
  );
}
