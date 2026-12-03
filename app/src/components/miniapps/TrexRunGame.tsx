import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./popular.css";
import "./newgames.css";

type Phase = "idle" | "playing" | "over";

const BEST_KEY = "paopao:popular:trexrun:best";
const W = 640;
const H = 200;
const GROUND_Y = 160;
const DINO_X = 70;

type Obstacle = {
  x: number;
  kind: "cactus" | "bird";
  w: number;
  h: number;
  y: number;
};

type BestMap = Record<string, { score: number }>;

function loadBest(): BestMap {
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    return raw ? (JSON.parse(raw) as BestMap) : {};
  } catch {
    return {};
  }
}

type Model = {
  distance: number;
  speed: number;
  dinoY: number;
  vy: number;
  onGround: boolean;
  obstacles: Obstacle[];
  nextSpawn: number;
  over: boolean;
  legPhase: number;
};

export function TrexRunGame({
  game,
  variant,
  onResult,
  onNotice,
}: MiniGameProps) {
  const night = (variant || game.defaultVariant) === "night";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [score, setScore] = useState(0);
  const [best, setBest] = useState<BestMap>(() => loadBest());
  const modelRef = useRef<Model | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef(0);
  const phaseRef = useRef(phase);
  const jumpQueuedRef = useRef(false);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const newModel = useCallback((): Model => {
    return {
      distance: 0,
      speed: 240,
      dinoY: GROUND_Y,
      vy: 0,
      onGround: true,
      obstacles: [],
      nextSpawn: 420,
      over: false,
      legPhase: 0,
    };
  }, []);

  const doJump = useCallback(() => {
    const m = modelRef.current;
    if (!m || m.over) return;
    if (phaseRef.current === "idle") {
      modelRef.current = newModel();
      setScore(0);
      setPhase("playing");
      return;
    }
    if (phaseRef.current === "over") return;
    if (m.onGround) {
      m.vy = -420;
      m.onGround = false;
    }
  }, [newModel]);

  const finish = useCallback(() => {
    const m = modelRef.current;
    const finalScore = m ? Math.floor(m.distance / 10) : 0;
    setScore(finalScore);
    setPhase("over");
    onResult({
      gameId: game.id,
      variant: variant || game.defaultVariant,
      mode: "solo",
      result: "complete",
      score: finalScore,
      detail: `${night ? "黑夜" : "白天"} · 跑了 ${finalScore} 米`,
    });
    const key = variant || game.defaultVariant;
    const prev = loadBest()[key];
    if (!prev || finalScore > prev.score) {
      const nextBest = { ...loadBest(), [key]: { score: finalScore } };
      setBest(nextBest);
      try {
        window.localStorage.setItem(BEST_KEY, JSON.stringify(nextBest));
      } catch {
        /* 忽略存储失败 */
      }
    }
    onNotice(`恐龙跑酷结束：跑了 ${finalScore} 米，已记入战绩`);
  }, [game.defaultVariant, game.id, night, onNotice, onResult, variant]);

  const spawnObstacle = useCallback((m: Model) => {
    const roll = Math.random();
    if (roll < 0.72) {
      // 仙人掌：单株或小簇，高度两档。
      const big = Math.random() < 0.4;
      const count = Math.random() < 0.3 ? 2 : 1;
      const w = big ? 18 : 14;
      const h = big ? 38 : 26;
      m.obstacles.push({
        x: W + 20,
        kind: "cactus",
        w: w * count,
        h,
        y: GROUND_Y - h,
      });
    } else {
      // 翼龙：低空飞行，必须跳。
      m.obstacles.push({
        x: W + 20,
        kind: "bird",
        w: 34,
        h: 22,
        y: GROUND_Y - 34 - (Math.random() < 0.5 ? 14 : 0),
      });
    }
    // 下一只的间隔随速度拉长，保证能反应过来。
    const gap = 260 + Math.random() * 340 + m.speed * 0.4;
    m.nextSpawn = m.distance + gap;
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const m = modelRef.current;
    if (!canvas || !m) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== W * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sky = night ? "#101418" : "#f7f7f2";
    const ink = night ? "#e8e8e0" : "#3c3c3c";
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    if (night) {
      // 月亮和星星。
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      ctx.arc(W - 80, 44, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = sky;
      ctx.beginPath();
      ctx.arc(W - 86, 40, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      for (let s = 0; s < 5; s += 1) {
        const sx = (s * 137 + 60) % W;
        const sy = 16 + (s * 53) % 60;
        ctx.fillRect(sx, sy, 2, 2);
      }
    }

    // 地面。
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y + 1);
    ctx.lineTo(W, GROUND_Y + 1);
    ctx.stroke();
    // 地面虚纹。
    ctx.strokeStyle = night ? "rgba(232,232,224,0.35)" : "rgba(60,60,60,0.35)";
    for (let s = 0; s < 12; s += 1) {
      const sx = (s * 60 - (m.distance % 60)) % W;
      ctx.beginPath();
      ctx.moveTo(sx, GROUND_Y + 8);
      ctx.lineTo(sx + 18, GROUND_Y + 8);
      ctx.stroke();
    }

    // 小恐龙：身体 + 头 + 腿摆动。
    const dinoTop = m.dinoY - 34;
    ctx.fillStyle = ink;
    ctx.fillRect(DINO_X, dinoTop, 26, 26); // 身体
    ctx.fillRect(DINO_X + 16, dinoTop - 14, 18, 16); // 头
    ctx.fillRect(DINO_X + 30, dinoTop - 8, 6, 4); // 嘴
    // 眼睛（夜色下留个亮孔）。
    ctx.fillStyle = night ? "#101418" : "#f7f7f2";
    ctx.fillRect(DINO_X + 27, dinoTop - 10, 3, 3);
    ctx.fillStyle = ink;
    // 尾巴。
    ctx.beginPath();
    ctx.moveTo(DINO_X, dinoTop + 6);
    ctx.lineTo(DINO_X - 12, dinoTop + 2);
    ctx.lineTo(DINO_X, dinoTop + 16);
    ctx.closePath();
    ctx.fill();
    // 腿。
    if (m.onGround) {
      const swing = Math.sin(m.legPhase * 0.35) > 0 ? 0 : 4;
      ctx.fillRect(DINO_X + 4, dinoTop + 26, 5, 8 + swing * 0.5);
      ctx.fillRect(DINO_X + 15, dinoTop + 26, 5, 8 - swing * 0.5);
    } else {
      ctx.fillRect(DINO_X + 4, dinoTop + 26, 5, 7);
      ctx.fillRect(DINO_X + 15, dinoTop + 26, 5, 7);
    }

    // 障碍物。
    for (const ob of m.obstacles) {
      if (ob.kind === "cactus") {
        ctx.fillStyle = night ? "#3f7d54" : "#2f9e57";
        const plants = Math.max(1, Math.round(ob.w / 16));
        for (let p = 0; p < plants; p += 1) {
          ctx.fillRect(ob.x + p * 16, ob.y, 8, ob.h);
          ctx.fillRect(ob.x + p * 16 - 4, ob.y + 6, 4, 8);
          ctx.fillRect(ob.x + p * 16 + 8, ob.y + 10, 4, 8);
        }
      } else {
        // 翼龙：三角翅膀 + 身体。
        ctx.fillStyle = night ? "#8b8b95" : "#6e6e78";
        const flap = Math.sin(m.distance * 0.06) > 0 ? -1 : 1;
        ctx.fillRect(ob.x, ob.y + 8, ob.w, 8);
        ctx.beginPath();
        ctx.moveTo(ob.x + 6, ob.y + 8);
        ctx.lineTo(ob.x + 18, ob.y + 8 + flap * 12);
        ctx.lineTo(ob.x + 26, ob.y + 8);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = night ? "#c9c9d2" : "#4c4c55";
        ctx.fillRect(ob.x + ob.w - 8, ob.y + 9, 10, 5);
      }
    }

    // 分数。
    ctx.fillStyle = night ? "rgba(232,232,224,0.9)" : "rgba(60,60,60,0.85)";
    ctx.font = `600 14px -apple-system, "PingFang SC", sans-serif`;
    ctx.textAlign = "right";
    ctx.fillText(`${Math.floor(m.distance / 10)} 米`, W - 14, 26);
  }, [night]);

  const loop = useCallback(
    (ts: number) => {
      const m = modelRef.current;
      if (!m) return;
      const dt = Math.min(0.05, (ts - lastTsRef.current) / 1000);
      lastTsRef.current = ts;
      if (phaseRef.current === "playing" && !m.over) {
        m.speed = Math.min(560, 240 + m.distance * 0.012);
        m.distance += m.speed * dt;
        m.legPhase += dt * m.speed;
        // 跳跃物理。
        if (!m.onGround) {
          m.vy += 1300 * dt;
          m.dinoY += m.vy * dt;
          if (m.dinoY >= GROUND_Y) {
            m.dinoY = GROUND_Y;
            m.vy = 0;
            m.onGround = true;
          }
        }
        // 生成障碍。
        if (m.distance >= m.nextSpawn) {
          spawnObstacle(m);
        }
        // 移动与碰撞。
        const dinoBox = { x: DINO_X - 6, y: m.dinoY - 50, w: 44, h: 50 };
        for (const ob of m.obstacles) {
          ob.x -= m.speed * dt;
          const obBox = { x: ob.x, y: ob.y, w: ob.w, h: ob.h };
          if (
            dinoBox.x < obBox.x + obBox.w &&
            dinoBox.x + dinoBox.w > obBox.x &&
            dinoBox.y < obBox.y + obBox.h &&
            dinoBox.y + dinoBox.h > obBox.y
          ) {
            m.over = true;
          }
        }
        m.obstacles = m.obstacles.filter((ob) => ob.x > -60);
        const meters = Math.floor(m.distance / 10);
        setScore((prev) => (prev !== meters ? meters : prev));
        if (m.over) {
          finish();
        }
      }
      if (jumpQueuedRef.current) {
        jumpQueuedRef.current = false;
        doJump();
      }
      draw();
      rafRef.current = window.requestAnimationFrame(loop);
    },
    [doJump, draw, finish, spawnObstacle],
  );

  useEffect(() => {
    modelRef.current = newModel();
    lastTsRef.current = performance.now();
    rafRef.current = window.requestAnimationFrame(loop);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [loop, newModel]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" && event.key !== "ArrowUp") return;
      if (phaseRef.current === "playing") {
        event.preventDefault();
        doJump();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doJump]);

  const restart = useCallback(() => {
    modelRef.current = newModel();
    setScore(0);
    setPhase("playing");
  }, [newModel]);

  const bestEntry = best[variant || game.defaultVariant];

  return (
    <div className="pop-game" data-testid="trexrun-game">
      <div className="ng-trex-wrap">
        <div className="ng-trex-bar">
          <b data-testid="trexrun-score">{score}</b>
          <small>米</small>
          <b>{bestEntry?.score ?? 0}</b>
          <small>本地最远</small>
        </div>
        <canvas
          ref={canvasRef}
          className="ng-trex-canvas"
          style={{ aspectRatio: `${W} / ${H}` }}
          aria-label="恐龙跑酷画面"
          onPointerDown={(event) => {
            event.preventDefault();
            jumpQueuedRef.current = true;
          }}
        />
        <div className="ng-trex-hint">
          空格 / ↑ / 点击画面起跳 · 躲开仙人掌和翼龙
        </div>
        {phase !== "playing" ? (
          <button
            type="button"
            className="pop-btn pop-btn-primary"
            onClick={phase === "idle" ? doJump : restart}
          >
            {phase === "over" ? "再跑一次" : "开始跑"}
          </button>
        ) : null}
        {phase === "over" ? (
          <div className="pop-overlay" role="dialog" aria-modal="true" aria-label="本局结束">
            <div className="pop-overlay-card">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="trophy" size={24} />
              </span>
              <b className="pop-overlay-title">撞上了！</b>
              <div className="pop-overlay-grid">
                <span>
                  <small>本局距离</small>
                  <b>{score} 米</b>
                </span>
                <span>
                  <small>本地最远</small>
                  <b>{bestEntry?.score ?? score} 米</b>
                </span>
              </div>
              <p className="pop-overlay-sub">
                速度会越跑越快，遇到翼龙要提前起跳。
              </p>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={restart}
                >
                  再跑一次
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {phase === "idle" ? (
          <div className="pop-overlay" role="dialog" aria-modal="true" aria-label="开始恐龙跑酷">
            <div className="pop-overlay-card pop-overlay-start">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="trophy" size={24} />
              </span>
              <b className="pop-overlay-title">断网小恐龙，跑起来！</b>
              <p className="pop-overlay-sub">
                空格、↑ 或点击画面起跳，躲开仙人掌和低飞的翼龙。
                速度越来越快，看你能跑多远。
              </p>
              <div className="pop-overlay-rules">
                <span>经典荒漠 / 夜跑限定两种画风</span>
                <span>成绩按距离记入排行榜</span>
              </div>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={doJump}
                >
                  开始跑
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <p className="pop-foot">
        <Icon name="help" size={13} />
        <span>
          Chrome 断网小恐龙同款玩法：只有跳跃一个操作，专注节奏和反应。
        </span>
      </p>
    </div>
  );
}
