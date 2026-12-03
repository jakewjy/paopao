import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./popular.css";
import "./newgames.css";

type Phase = "idle" | "playing" | "over";

const BEST_KEY = "paopao:popular:hextris:best";
const STACK_LIMIT = 7;
const CLEAR_MIN = 3;

/** 方块色板：5 种高对比色，红黄蓝绿紫。 */
const PALETTE = ["#FF6B6B", "#FFD93D", "#4ECDC4", "#6BCB77", "#9B5DE5"];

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
  stacks: string[][];
  rot: number;
  rotAnim: number;
  fallDir: number;
  fallColor: string;
  fallProgress: number;
  score: number;
  combo: number;
  over: boolean;
};

const SIZE = 320;

export function HextrisGame({
  game,
  variant,
  onResult,
  onNotice,
}: MiniGameProps) {
  const chill = (variant || game.defaultVariant) === "chill";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [best, setBest] = useState<BestMap>(() => loadBest());
  const modelRef = useRef<Model | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef(0);
  const phaseRef = useRef(phase);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const fallSeconds = useCallback(
    () => (chill ? 1.7 : Math.max(0.65, 1.5 - modelRef.current!.score / 600)),
    [chill],
  );

  const newModel = useCallback((): Model => {
    const stacks: string[][] = Array.from({ length: 6 }, () => []);
    return {
      stacks,
      rot: 0,
      rotAnim: 0,
      fallDir: Math.floor(Math.random() * 6),
      fallColor: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      fallProgress: 0,
      score: 0,
      combo: 0,
      over: false,
    };
  }, []);

  const landAndCheck = useCallback(() => {
    const m = modelRef.current;
    if (!m) return;
    // 落到哪一侧：方向 d 对应当前朝向为 d 的那一侧。
    const side = ((m.fallDir - m.rot) % 6 + 6) % 6;
    m.stacks[side].push(m.fallColor);
    // 检查每一侧顶部是否凑齐同色三连。
    let clearedTotal = 0;
    for (let s = 0; s < 6; s += 1) {
      const stack = m.stacks[s];
      if (stack.length < CLEAR_MIN) continue;
      const top = stack[stack.length - 1];
      let run = 1;
      while (run < stack.length && stack[stack.length - 1 - run] === top) {
        run += 1;
      }
      if (run >= CLEAR_MIN) {
        stack.splice(stack.length - run, run);
        clearedTotal += run;
      }
    }
    if (clearedTotal > 0) {
      m.combo += 1;
      m.score += clearedTotal * 10 * m.combo;
      setScore(m.score);
      setCombo(m.combo);
    } else {
      m.combo = 0;
      setCombo(0);
    }
    // 叠到上限就结束。
    if (m.stacks.some((stack) => stack.length >= STACK_LIMIT)) {
      m.over = true;
      return;
    }
    m.fallDir = Math.floor(Math.random() * 6);
    m.fallColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
    m.fallProgress = 0;
  }, []);

  const finish = useCallback(() => {
    const m = modelRef.current;
    const finalScore = m ? m.score : 0;
    setPhase("over");
    onResult({
      gameId: game.id,
      variant: variant || game.defaultVariant,
      mode: "solo",
      result: "complete",
      score: finalScore,
      detail: `${chill ? "慢速" : "经典"} · ${finalScore} 分`,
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
    onNotice(`六边形消消乐结束：${finalScore} 分，已记入战绩`);
  }, [chill, game.defaultVariant, game.id, onNotice, onResult, variant]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const m = modelRef.current;
    if (!canvas || !m) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== SIZE * dpr) {
      canvas.width = SIZE * dpr;
      canvas.height = SIZE * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);

    const cx = SIZE / 2;
    const cy = SIZE / 2;
    const R = SIZE * 0.2;
    const cell = R * 0.34;
    const deg = Math.PI / 180;

    // 背景棋盘格淡淡的提示线：六个方向的堆叠轨道。
    ctx.strokeStyle = "rgba(120,120,128,0.18)";
    ctx.lineWidth = 1;
    for (let j = 0; j < 6; j += 1) {
      const ang = (j * 60 - 90) * deg;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * (R + cell * STACK_LIMIT), cy + Math.sin(ang) * (R + cell * STACK_LIMIT));
      ctx.lineTo(cx + Math.cos(ang) * (R + cell * (STACK_LIMIT + 2.2)), cy + Math.sin(ang) * (R + cell * (STACK_LIMIT + 2.2)));
      ctx.stroke();
    }

    // 旋转动画：向 rot 缓动。
    let diff = m.rot - m.rotAnim;
    if (Math.abs(diff) > 0.001) {
      // 处理从 5 → 0 / 0 → 5 的最短路径。
      if (Math.abs(diff) > 3) {
        diff -= Math.sign(diff) * 6;
        m.rotAnim += diff * 0.28;
        m.rotAnim = ((m.rotAnim % 6) + 6) % 6;
      } else {
        m.rotAnim += diff * 0.28;
      }
    } else {
      m.rotAnim = m.rot;
    }

    // 中央六边形。
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(m.rotAnim * 60 * deg);
    ctx.beginPath();
    for (let k = 0; k < 6; k += 1) {
      const ang = (k * 60 - 90) * deg;
      const px = Math.cos(ang) * R;
      const py = Math.sin(ang) * R;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const grad = ctx.createLinearGradient(-R, -R, R, R);
    grad.addColorStop(0, "#3a3f4b");
    grad.addColorStop(1, "#22262e");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // 六个方向的堆叠：侧 i 画在世界角 (i + rotAnim) 的方向上。
    for (let i = 0; i < 6; i += 1) {
      const ang = ((i + m.rotAnim) * 60 - 90) * deg;
      const dirX = Math.cos(ang);
      const dirY = Math.sin(ang);
      const stack = m.stacks[i];
      for (let k = 0; k < stack.length; k += 1) {
        const dist = R + cell * (k + 0.5);
        const px = cx + dirX * dist;
        const py = cy + dirY * dist;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang + Math.PI / 2);
        ctx.fillStyle = stack[k];
        ctx.fillRect(-cell * 0.92, -cell * 0.5, cell * 1.84, cell);
        ctx.restore();
      }
    }

    // 下落中的方块。
    if (!m.over) {
      const ang = (m.fallDir * 60 - 90) * deg;
      const fallDist = R + cell * (STACK_LIMIT + 2.4) - m.fallProgress * cell * (STACK_LIMIT + 1.6);
      const px = cx + Math.cos(ang) * fallDist;
      const py = cy + Math.sin(ang) * fallDist;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(ang + Math.PI / 2);
      ctx.fillStyle = m.fallColor;
      ctx.fillRect(-cell * 0.92, -cell * 0.5, cell * 1.84, cell);
      ctx.restore();
    }

    // 顶部信息直接画在画布上，手机端不占 DOM。
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `600 16px -apple-system, "PingFang SC", sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(`${m.score} 分`, cx, 24);
    if (m.combo > 1) {
      ctx.fillStyle = "#FFD93D";
      ctx.font = `700 14px -apple-system, "PingFang SC", sans-serif`;
      ctx.fillText(`连击 ×${m.combo}`, cx, 44);
    }
  }, []);

  const loop = useCallback(
    (ts: number) => {
      const m = modelRef.current;
      if (!m) return;
      const dt = Math.min(0.05, (ts - lastTsRef.current) / 1000);
      lastTsRef.current = ts;
      if (phaseRef.current === "playing" && !m.over) {
        m.fallProgress += dt / fallSeconds();
        if (m.fallProgress >= 1) {
          landAndCheck();
          if (m.over) {
            finish();
          }
        }
      }
      draw();
      rafRef.current = window.requestAnimationFrame(loop);
    },
    [draw, fallSeconds, finish, landAndCheck],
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

  const begin = useCallback(() => {
    modelRef.current = newModel();
    setScore(0);
    setCombo(0);
    setPhase("playing");
  }, [newModel]);

  const rotate = useCallback((dir: -1 | 1) => {
    const m = modelRef.current;
    if (!m || m.over || phaseRef.current !== "playing") return;
    m.rot = (((m.rot + dir) % 6) + 6) % 6;
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (phaseRef.current !== "playing") return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        rotate(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        rotate(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rotate]);

  const bestEntry = best[variant || game.defaultVariant];

  return (
    <div className="pop-game" data-testid="hextris-game">
      <div className="ng-hex-wrap">
        <div className="ng-hex-score">
          <span>
            <b data-testid="hextris-score">{score}</b>
            <small>当前分</small>
          </span>
          <span>
            <b>{combo > 0 ? `×${combo}` : "—"}</b>
            <small>连击</small>
          </span>
          <span>
            <b>{bestEntry?.score ?? 0}</b>
            <small>本地最高</small>
          </span>
        </div>
        <canvas
          ref={canvasRef}
          className="ng-hex-canvas"
          style={{ width: SIZE, height: SIZE }}
          aria-label="六边形消消乐棋盘"
        />
        <div className="ng-hex-controls">
          <button
            type="button"
            className="pop-btn"
            onClick={() => rotate(-1)}
            disabled={phase !== "playing"}
            aria-label="向左旋转"
          >
            ↺ 左转
          </button>
          <button
            type="button"
            className="pop-btn"
            onClick={() => rotate(1)}
            disabled={phase !== "playing"}
            aria-label="向右旋转"
          >
            右转 ↻
          </button>
          {phase !== "playing" ? (
            <button
              type="button"
              className="pop-btn pop-btn-primary"
              onClick={begin}
            >
              {phase === "over" ? "再来一局" : "开始游戏"}
            </button>
          ) : null}
        </div>
        {phase === "over" ? (
          <div className="pop-overlay" role="dialog" aria-modal="true" aria-label="本局结束">
            <div className="pop-overlay-card">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="trophy" size={24} />
              </span>
              <b className="pop-overlay-title">六边形叠满了！</b>
              <div className="pop-overlay-grid">
                <span>
                  <small>本局得分</small>
                  <b>{score}</b>
                </span>
                <span>
                  <small>本地最高</small>
                  <b>{bestEntry?.score ?? score}</b>
                </span>
              </div>
              <p className="pop-overlay-sub">
                同一侧三块同色就消除，连击时分数翻倍。用左右键或按钮旋转六边形接方块。
              </p>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={begin}
                >
                  再来一局
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {phase === "idle" ? (
          <div className="pop-overlay" role="dialog" aria-modal="true" aria-label="开始六边形消消乐">
            <div className="pop-overlay-card pop-overlay-start">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="grid" size={24} />
              </span>
              <b className="pop-overlay-title">旋转六边形，三连消除</b>
              <p className="pop-overlay-sub">
                彩色方块从六个方向落下，左右旋转六边形接住它们。
                同一侧三块同色就连成一线消除，连击分数翻倍，叠太高就结束。
              </p>
              <div className="pop-overlay-rules">
                <span>← → 方向键或按钮旋转</span>
                <span>速度会随分数越来越快</span>
              </div>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={begin}
                >
                  开始游戏
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <p className="pop-foot">
        <Icon name="help" size={13} />
        <span>
          Hextris 玩法：旋转六边形让同色方块落到同一侧，三连消除拿高分，连击有倍数加成。
        </span>
      </p>
    </div>
  );
}
