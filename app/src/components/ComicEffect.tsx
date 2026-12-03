import { useEffect, useId, useRef, useState } from "react";
import { prefersReducedMotion } from "../motion.ts";
import type { ComicEffectKind } from "../emojiEffects";
import { playEffectSound } from "../effectSounds";

/**
 * 隐藏互动特效（彩蛋）：💣 炸一下 / 💩 掉下来 / 💩→💣 炸屎 / 🎉 彩纸 / ❤️ 爱心 /
 * 「爱你」一整颗大爱心。
 *
 * - 盖在聊天面板上（z-index 26，烟花 24 / 生日会 52 之间），pointer-events: none；
 * - 主要演出在 canvas（粒子），中心爆点、屎团、大爱心用 CSS / SVG 做冲击感；
 * - 屏幕抖动通过 <html data-comic> + comicEffect.css 作用在 .chat 上，结束即清；
 * - 减少动态效果：不抖屏、不飞粒子，只留静态爆点 / 大爱心一笔带过。
 *
 * 触发规则见 app/src/emojiEffects.ts（不在 UI 里提示，让用户自己发现）。
 */

type Props = {
  kind: ComicEffectKind | null;
  run: number;
};

const DURATION: Record<ComicEffectKind, number> = {
  // 2026-11-30 用户要求「停留时间久一点」：整体放慢，落地 / 爆开之后多留一拍。
  bomb: 1900,
  poop: 2400,
  "poop-bomb": 3200,
  hearts: 2700,
  love: 3400,
  confetti: 2400,
};

const PALETTE = {
  gold: ["#ffd60a", "#ffb340", "#ffe9a8", "#ffffff"],
  brown: ["#8a5a2b", "#6d4520", "#a9743c", "#5a3616"],
  green: ["#7a9a4a", "#94b25f", "#5f7a3a"],
  hearts: ["#ff375f", "#ff6b8a", "#ff9db2", "#d6336c"],
  love: ["#ff2d55", "#ff5c86", "#ff8fab", "#ffc2d4", "#ffd60a"],
  confetti: ["#ff375f", "#ffd60a", "#0a84ff", "#30d158", "#bf5af2", "#ff9f0a", "#ff6b2b", "#00d2d3"],
};

/**
 * 手机端震动反馈：按特效类型给不同节奏的振动（pattern = [震, 停, 震, ...] ms）。
 * 炸弹/炸屎把最重的一下「震」对齐到爆炸那一刻，前面用停顿把时间压过去。
 * iOS Safari 不支持 Vibration API，桌面 Chrome 有接口但无硬件——都静默跳过。
 */
const VIBRATE: Record<ComicEffectKind, number[]> = {
  bomb: [30, 820, 60, 60, 110],
  poop: [20, 850, 50, 40],
  "poop-bomb": [30, 1350, 60, 50, 90, 50, 130],
  hearts: [20, 40, 20],
  love: [25, 250, 25, 250, 25],
  confetti: [25],
};

function vibrateFor(kind: ComicEffectKind): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  const pattern = VIBRATE[kind];
  if (!pattern) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // 无振动硬件 / 权限受限，静默忽略。
  }
}

/** 大爱心的 SVG 轮廓（viewBox 0 0 100 92），心跳缩放只作用在这个 path 上。 */
const HEART_PATH =
  "M50 86C44.5 81.5 6 54.5 6 30.5 6 15.5 17.8 4 31.5 4c7.8 0 15 3.9 18.5 10 3.5-6.1 10.7-10 18.5-10C82.2 4 94 15.5 94 30.5 94 54.5 55.5 81.5 50 86Z";

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  size: number;
  age: number;
  life: number;
  rot: number;
  vr: number;
  color: string;
  shape: "dot" | "glyph" | "rect" | "fly";
  glyph?: string;
  sway: number;
  phase: number;
};

function spawn(kind: ComicEffectKind, width: number, height: number): Particle[] {
  const cx = width / 2;
  const cy = height * 0.44;
  const list: Particle[] = [];
  const rnd = (min: number, max: number) => min + Math.random() * (max - min);
  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

  if (kind === "love") {
    // 「爱你」大爱心：等大爱心弹出来（约 0.5s）后炸成一群小爱心 + 金色星屑；
    // 底部再有一批慢慢上浮的心，把整块聊天区铺满但不挡内容。
    for (let i = 0; i < 54; i += 1) {
      const angle = rnd(0, Math.PI * 2);
      const speed = rnd(2.4, 9.5);
      list.push({
        x: cx + rnd(-18, 18),
        y: cy + rnd(-14, 14),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.9,
        gravity: -0.008,
        drag: 0.965,
        size: rnd(11, 34),
        age: -rnd(26, 44),
        life: rnd(1.05, 1.75),
        rot: 0,
        vr: 0,
        color: pick(PALETTE.love),
        shape: "glyph",
        glyph: pick(["♥", "❤", "♡"]),
        sway: rnd(0.15, 0.6),
        phase: rnd(0, 6.28),
      });
    }
    for (let i = 0; i < 28; i += 1) {
      const angle = rnd(0, Math.PI * 2);
      const speed = rnd(4, 14);
      list.push({
        x: cx + rnd(-8, 8),
        y: cy + rnd(-8, 8),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: 0.03,
        drag: 0.955,
        size: rnd(1.6, 3.6),
        age: -rnd(24, 40),
        life: rnd(0.6, 1.0),
        rot: 0,
        vr: 0,
        color: pick([...PALETTE.gold, "#ffffff"]),
        shape: "dot",
        sway: 0,
        phase: 0,
      });
    }
    for (let i = 0; i < 12; i += 1) {
      list.push({
        x: width * rnd(0.14, 0.86),
        y: height * rnd(0.72, 0.92),
        vx: rnd(-0.25, 0.25),
        vy: rnd(-1.7, -0.9),
        gravity: -0.006,
        drag: 0.999,
        size: rnd(10, 22),
        age: -rnd(0, 30),
        life: rnd(1.3, 1.9),
        rot: 0,
        vr: 0,
        color: pick(PALETTE.hearts),
        shape: "glyph",
        glyph: "♥",
        sway: rnd(0.4, 1),
        phase: rnd(0, 6.28),
      });
    }
    return list;
  }

  if (kind === "bomb") {
    // 炸弹本体先在屏幕里掉入 + 引信燃烧（约 0.9s），之后才是真正的爆炸：
    // 所有粒子负年龄 = 延迟到爆点才出场，模拟「炸弹 → BOOM → 火浪 + 碎片 + 烟雾」。
    const BOOM_DELAY = 52; // 帧（约 0.87s）
    // 火焰 + 火花：爆点从中心四散，橙红黄三色混搭，前 12 颗是更大的「火舌」。
    for (let i = 0; i < 60; i += 1) {
      const angle = rnd(0, Math.PI * 2);
      const speed = rnd(3, 13);
      const big = i < 12;
      list.push({
        x: cx + Math.cos(angle) * 6,
        y: cy + Math.sin(angle) * 6,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        gravity: 0.15,
        drag: 0.98,
        size: big ? rnd(7, 12) : rnd(2.5, 6.5),
        age: -BOOM_DELAY - rnd(0, 8),
        life: big ? rnd(0.55, 0.85) : rnd(0.45, 0.9),
        rot: 0,
        vr: 0,
        color: pick(["#ffd60a", "#ff9500", "#ff6b2b", "#ff3b30", "#ffb340", "#fff1b0"]),
        shape: "dot",
        sway: 0,
        phase: 0,
      });
    }
    // 黑色碎片：炸弹壳被炸开，小方块带着旋转飞出去、受重力下坠。
    for (let i = 0; i < 16; i += 1) {
      const angle = rnd(0, Math.PI * 2);
      const speed = rnd(4, 11);
      list.push({
        x: cx + Math.cos(angle) * 4,
        y: cy + Math.sin(angle) * 4,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2.4,
        gravity: 0.34,
        drag: 0.99,
        size: rnd(3, 7),
        age: -BOOM_DELAY,
        life: rnd(0.7, 1.05),
        rot: rnd(0, 6.28),
        vr: rnd(-0.4, 0.4),
        color: pick(["#2a2a30", "#3a3a42", "#16161a", "#45454f"]),
        shape: "rect",
        sway: 0,
        phase: 0,
      });
    }
    // 烟雾：爆炸后的灰烟慢速上飘，收尾不突兀。
    for (let i = 0; i < 10; i += 1) {
      list.push({
        x: cx + rnd(-30, 30),
        y: cy + rnd(-10, 20),
        vx: rnd(-0.5, 0.5),
        vy: rnd(-1.3, -0.7),
        gravity: -0.008,
        drag: 0.99,
        size: rnd(8, 20),
        age: -BOOM_DELAY - rnd(0, 14),
        life: rnd(0.7, 1.0),
        rot: 0,
        vr: 0,
        color: "rgba(165,165,175,0.34)",
        shape: "dot",
        sway: rnd(0.4, 0.9),
        phase: rnd(0, 6.28),
      });
    }
    return list;
  }

  if (kind === "poop") {
    for (let i = 0; i < 20; i += 1) {
      const angle = rnd(-Math.PI, Math.PI);
      const speed = rnd(1.2, 4.2);
      list.push({
        x: cx + rnd(-10, 10),
        y: cy + rnd(-8, 8),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2.4,
        gravity: 0.5,
        drag: 0.99,
        size: rnd(3, 7),
        age: 0,
        life: rnd(0.7, 1.15),
        rot: 0,
        vr: 0,
        color: pick(PALETTE.brown),
        shape: "dot",
        sway: 0,
        phase: 0,
      });
    }
    return list;
  }

  if (kind === "poop-bomb") {
    for (let i = 0; i < 64; i += 1) {
      const angle = rnd(0, Math.PI * 2);
      const speed = rnd(2, 9);
      list.push({
        x: cx + Math.cos(angle) * 6,
        y: cy + Math.sin(angle) * 6,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.6,
        gravity: 0.32,
        drag: 0.99,
        size: rnd(3, 8),
        age: -84,
        life: rnd(0.7, 1.2),
        rot: 0,
        vr: 0,
        color: pick(PALETTE.brown),
        shape: "dot",
        sway: 0,
        phase: 0,
      });
    }
    for (let i = 0; i < 16; i += 1) {
      list.push({
        x: cx + rnd(-40, 40),
        y: cy + rnd(-20, 30),
        vx: rnd(-0.6, 0.6),
        vy: rnd(-1.6, -0.6),
        gravity: -0.005,
        drag: 0.995,
        size: rnd(10, 22),
        age: -84 - rnd(0, 16),
        life: rnd(0.9, 1.35),
        rot: 0,
        vr: 0,
        color: pick(PALETTE.green),
        shape: "dot",
        sway: 0.6,
        phase: rnd(0, 6.28),
      });
    }
    for (let i = 0; i < 6; i += 1) {
      list.push({
        x: cx + rnd(-70, 70),
        y: cy + rnd(-40, 40),
        vx: rnd(-1.6, 1.6),
        vy: rnd(-1.2, 1.2),
        gravity: 0,
        drag: 1,
        size: 2.4,
        age: -84 - rnd(8, 30),
        life: rnd(0.8, 1.2),
        rot: 0,
        vr: 0,
        color: "#2a2118",
        shape: "fly",
        sway: 1,
        phase: rnd(0, 6.28),
      });
    }
    return list;
  }

  if (kind === "hearts") {
    for (let i = 0; i < 22; i += 1) {
      list.push({
        x: width * rnd(0.16, 0.84),
        y: height * rnd(0.55, 0.88),
        vx: rnd(-0.4, 0.4),
        vy: rnd(-2.0, -1.0),
        gravity: -0.008,
        drag: 0.999,
        size: rnd(12, 32),
        age: 0,
        life: rnd(0.9, 1.4),
        rot: 0,
        vr: 0,
        color: pick(PALETTE.hearts),
        shape: "glyph",
        glyph: pick(["♥", "♥", "♡"]),
        sway: rnd(0.5, 1.3),
        phase: rnd(0, 6.28),
      });
    }
    // 几点柔光星屑，让爱心群不单调
    for (let i = 0; i < 8; i += 1) {
      list.push({
        x: width * rnd(0.2, 0.8),
        y: height * rnd(0.6, 0.85),
        vx: rnd(-0.3, 0.3),
        vy: rnd(-1.4, -0.8),
        gravity: -0.006,
        drag: 0.999,
        size: rnd(1.6, 3.2),
        age: 0,
        life: rnd(0.8, 1.2),
        rot: 0,
        vr: 0,
        color: pick(["#ffd60a", "#ffffff", "#ff9db2"]),
        shape: "dot",
        sway: 0.6,
        phase: rnd(0, 6.28),
      });
    }
    return list;
  }

  // confetti：彩纸条 + 圆形纸屑 + 小星星，色彩更满、更有庆祝感。
  for (let i = 0; i < 52; i += 1) {
    const angle = rnd(-Math.PI * 0.9, -Math.PI * 0.1);
    const speed = rnd(3, 10);
    list.push({
      x: cx + rnd(-34, 34),
      y: cy + rnd(-12, 24),
      vx: Math.cos(angle) * speed * 0.72,
      vy: Math.sin(angle) * speed,
      gravity: 0.2,
      drag: 0.985,
      size: rnd(5, 11),
      age: 0,
      life: rnd(0.8, 1.3),
      rot: rnd(0, 6.28),
      vr: rnd(-0.32, 0.32),
      color: pick(PALETTE.confetti),
      shape: "rect",
      sway: 0,
      phase: 0,
    });
  }
  // 圆形纸屑
  for (let i = 0; i < 26; i += 1) {
    const angle = rnd(-Math.PI * 0.9, -Math.PI * 0.1);
    const speed = rnd(2.5, 8);
    list.push({
      x: cx + rnd(-30, 30),
      y: cy + rnd(-10, 20),
      vx: Math.cos(angle) * speed * 0.7,
      vy: Math.sin(angle) * speed,
      gravity: 0.2,
      drag: 0.99,
      size: rnd(2, 4.5),
      age: 0,
      life: rnd(0.7, 1.1),
      rot: 0,
      vr: 0,
      color: pick(PALETTE.confetti),
      shape: "dot",
      sway: 0,
      phase: 0,
    });
  }
  // 小星星点缀
  for (let i = 0; i < 10; i += 1) {
    const angle = rnd(-Math.PI * 0.85, -Math.PI * 0.15);
    const speed = rnd(3.5, 9);
    list.push({
      x: cx + rnd(-20, 20),
      y: cy + rnd(-6, 16),
      vx: Math.cos(angle) * speed * 0.6,
      vy: Math.sin(angle) * speed,
      gravity: 0.16,
      drag: 0.99,
      size: rnd(12, 22),
      age: 0,
      life: rnd(0.8, 1.2),
      rot: 0,
      vr: 0,
      color: pick(["#ffd60a", "#fff1b0", "#ff9f0a"]),
      shape: "glyph",
      glyph: pick(["✦", "✧", "★"]),
      sway: 0,
      phase: 0,
    });
  }
  return list;
}

export function ComicEffect({ kind, run }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  /** 演出结束后整层卸载：不然彩蛋 div（尤其屎团）会一直留在聊天里。 */
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!kind || run <= 0) return;
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), DURATION[kind]);
    return () => {
      window.clearTimeout(timer);
      setVisible(false);
    };
  }, [kind, run]);

  useEffect(() => {
    if (!kind || run <= 0) return;
    const reduced = prefersReducedMotion();
    const root = document.documentElement;
    root.dataset.comic = kind;

    // 音效按类型：炸弹「咚」、屎「噗叽」、炸屎「噗叽+闷响」、大爱心「心跳+铃声」、
    // 爱心轻铃、彩纸「噗」。
    playEffectSound(
      kind === "bomb"
        ? "bomb"
        : kind === "poop"
          ? "poop"
          : kind === "poop-bomb"
            ? "splat"
            : kind === "love"
              ? "love"
              : kind === "hearts"
                ? "hearts"
                : "confetti",
    );

    // 手机端振动（配合屏幕抖动，一起给「震一下」的手感）。
    vibrateFor(kind);

    const duration = DURATION[kind];
    let stop = () => {};
    /** 首帧 canvas 还没挂上（visible 要等上面那个 effect 触发重渲染），延后一帧再取。 */
    let setupFrame = 0;

    if (!reduced) {
      setupFrame = window.requestAnimationFrame(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const rect = canvas.getBoundingClientRect();
        const width = Math.max(1, rect.width);
        const height = Math.max(1, rect.height);
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        let particles = spawn(kind, width, height);
        const startedAt = performance.now();
        let last = startedAt;

        const draw = (now: number) => {
          const dt = Math.min(50, now - last) / 16.67;
          last = now;
          const elapsed = now - startedAt;
          ctx.clearRect(0, 0, width, height);

          for (const p of particles) {
            p.age += dt;
            // 负年龄 = 还在等出场（大爱心里的粒子延后 0.4–0.7s 才炸开）。
            if (p.age < 0) continue;
            if (p.age >= p.life * 60) continue;
            p.vy += p.gravity * dt;
            p.vx *= p.drag;
            p.vy *= p.drag;
            if (p.sway) {
              p.x += Math.sin(p.phase + now / 420) * p.sway * dt;
            }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.rot += p.vr * dt;
            const fade = Math.max(0, 1 - p.age / (p.life * 60));
            ctx.globalAlpha = Math.min(1, fade * 1.4);
            ctx.fillStyle = p.color;

            if (p.shape === "glyph") {
              ctx.save();
              ctx.translate(p.x, p.y);
              ctx.font = `${p.size}px "PingFang SC", system-ui, sans-serif`;
              ctx.textAlign = "center";
              ctx.fillText(p.glyph ?? "♥", 0, 0);
              ctx.restore();
            } else if (p.shape === "rect") {
              ctx.save();
              ctx.translate(p.x, p.y);
              ctx.rotate(p.rot);
              ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
              ctx.restore();
            } else if (p.shape === "fly") {
              ctx.beginPath();
              ctx.ellipse(p.x, p.y, p.size, p.size * 0.7, p.rot, 0, Math.PI * 2);
              ctx.fill();
            } else {
              ctx.beginPath();
              ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.globalAlpha = 1;

          if (elapsed < duration) {
            rafRef.current = requestAnimationFrame(draw);
          } else {
            ctx.clearRect(0, 0, width, height);
          }
        };
        rafRef.current = requestAnimationFrame(draw);
        stop = () => {
          cancelAnimationFrame(rafRef.current);
          ctx.clearRect(0, 0, width, height);
          particles = [];
        };
      });
    }

    const cleanup = window.setTimeout(() => {
      delete root.dataset.comic;
    }, duration);
    return () => {
      window.clearTimeout(cleanup);
      window.cancelAnimationFrame(setupFrame);
      stop();
      delete root.dataset.comic;
    };
  }, [kind, run]);

  if (!kind || run <= 0 || !visible) return null;
  const reduced = prefersReducedMotion();

  return (
    <div
      className={`comic-fx${reduced ? " is-reduced" : ""}`}
      data-kind={kind}
      data-run={run}
      data-testid="comic-effect"
      aria-hidden="true"
    >
      {!reduced && <canvas ref={canvasRef} className="comic-fx-canvas" />}
      {kind === "love" && (
        <>
          <span className="comic-love-wash" />
          <span className="comic-love-stage">
            <span className="comic-love-halo" />
            <span className="comic-love-ring" />
            <span className="comic-love-ring comic-love-ring--late" />
            <svg className="comic-love-heart" viewBox="0 0 100 92">
              <defs>
                <linearGradient id={`love-fill-${uid}`} x1="18%" y1="4%" x2="82%" y2="98%">
                  <stop offset="0%" stopColor="#ffb3c7" />
                  <stop offset="42%" stopColor="#ff5c86" />
                  <stop offset="100%" stopColor="#e51545" />
                </linearGradient>
                <radialGradient id={`love-shine-${uid}`} cx="34%" cy="24%" r="68%">
                  <stop offset="0%" stopColor="#ffffff" stopOpacity="0.62" />
                  <stop offset="55%" stopColor="#ffffff" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                </radialGradient>
              </defs>
              <path d={HEART_PATH} fill={`url(#love-fill-${uid})`} />
              <path d={HEART_PATH} fill={`url(#love-shine-${uid})`} />
              <path
                d={HEART_PATH}
                fill="none"
                stroke="rgba(255,255,255,0.55)"
                strokeWidth="1.2"
              />
            </svg>
          </span>
        </>
      )}
      {(kind === "bomb" || kind === "poop-bomb") && (
        <span className="comic-bomb-stage" aria-hidden="true">
          <svg className="comic-bomb-svg" viewBox="0 0 120 120">
            <defs>
              <radialGradient id={`bomb-body-${uid}`} cx="34%" cy="28%" r="78%">
                <stop offset="0%" stopColor="#62626e" />
                <stop offset="42%" stopColor="#2a2a33" />
                <stop offset="100%" stopColor="#0b0b10" />
              </radialGradient>
            </defs>
            {/* 引信：从球顶伸出、向右弯的一小段 */}
            <path
              className="comic-bomb-fuse"
              d="M60 34 C 60 24, 72 22, 82 13"
              fill="none"
              stroke="#d99a4a"
              strokeWidth="4"
              strokeLinecap="round"
            />
            {/* 球体 */}
            <circle
              cx="60"
              cy="74"
              r="41"
              fill={`url(#bomb-body-${uid})`}
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1.5"
            />
            {/* 高光 + 底部反光，让球有体积 */}
            <ellipse cx="45" cy="59" rx="13" ry="7.5" fill="rgba(255,255,255,0.2)" transform="rotate(-30 45 59)" />
            <path d="M42 84 a22 22 0 0 0 36 0" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="6" strokeLinecap="round" />
            {/* 引信末端的火花（用 CSS 闪烁） */}
            <g className="comic-bomb-flame">
              <path d="M82 13l3.4-6.4-2.9 1.1-.9-5-2.5 4.7-3.7-.5z" fill="#ffd60a" />
              <circle cx="82" cy="10" r="2" fill="#fff" />
            </g>
          </svg>
        </span>
      )}
      {(kind === "bomb" || kind === "poop-bomb") && (
        <svg className="comic-boom-spikes" viewBox="0 0 200 200" aria-hidden="true">
          {/* 漫画式放射冲击波：八个方向的尖刺，爆炸瞬间从中心炸开 */}
          <g fill="rgba(255,160,50,0.85)">
            <path d="M100 100 L96 14 L104 14 Z" />
            <path d="M100 100 L186 96 L186 104 Z" />
            <path d="M100 100 L100 186 L92 186 L92 100 Z" />
            <path d="M100 100 L14 96 L14 104 Z" />
            <path d="M100 100 L36 36 L41 30 Z" />
            <path d="M100 100 L164 36 L170 41 Z" />
            <path d="M100 100 L36 164 L30 159 Z" />
            <path d="M100 100 L164 164 L159 170 Z" />
          </g>
        </svg>
      )}
      <span className="comic-burst" />
      {(kind === "poop" || kind === "poop-bomb") && <span className="comic-poop" />}
      {kind === "poop-bomb" && (
        <span className="comic-stink">
          <i />
          <i />
          <i />
        </span>
      )}
    </div>
  );
}
