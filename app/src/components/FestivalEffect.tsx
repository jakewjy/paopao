import type { CSSProperties } from "react";
import {
  FESTIVAL_EFFECT_EMOJI,
  type FestivalEffect as FestivalEffectName,
} from "../../../shared/festivals.ts";

/**
 * 节日特效：屏幕上方飘落节日表情（🎃 / ❄️ / 🧨 …），纯装饰。
 *
 * 只用 CSS animation 跑，不碰 DOM 结构、不拦点击；每片自带 --sway / --spin
 * 相位差，飘得更慢更自然；片数更少、用黄金比排开，不扎堆。
 * 用户开了「减少动态效果」或低性能模式时整个特效不渲染（见 festival.css）。
 */
export function FestivalEffect({ effect }: { effect: string | null | undefined }) {
  if (!effect || effect === "none") return null;
  const emoji = FESTIVAL_EFFECT_EMOJI[effect as FestivalEffectName];
  if (!emoji || emoji.length === 0) return null;
  const pieces = Array.from({ length: 12 }, (_, index) => {
    // 黄金比 × 序号取模：12 片自然散开，相邻两片不会挤在同一条竖线上。
    const left = (index * 61.8 + 4.2) % 100;
    const spin = (180 + (index % 4) * 60) * (index % 2 === 0 ? 1 : -1);
    return {
      id: index,
      char: emoji[index % emoji.length],
      left,
      delay: ((index * 37) % 10) * 1.15,
      duration: 11.5 + (index % 5) * 1.25,
      size: 16 + (index % 4) * 5,
      sway: 10 + (index % 3) * 6,
      spin,
    };
  });
  return (
    <div className="festival-effect" aria-hidden="true" data-testid="festival-effect">
      {pieces.map((piece) => (
        <span
          key={piece.id}
          style={
            {
              left: `${piece.left}%`,
              animationDelay: `${piece.delay}s`,
              animationDuration: `${piece.duration}s`,
              fontSize: `${piece.size}px`,
              "--sway": `${piece.sway}px`,
              "--spin": `${piece.spin}deg`,
            } as CSSProperties
          }
        >
          {piece.char}
        </span>
      ))}
    </div>
  );
}
