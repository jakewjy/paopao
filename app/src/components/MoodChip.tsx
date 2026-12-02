import { useEffect, useState } from "react";
import type { UserMood } from "../types.ts";
import { formatMoodRemaining } from "../utils.ts";

/**
 * 返回仍在有效期内的心情。
 *
 * 12 小时到点时组件会自己重新渲染一次，把头像下方的心情移除；
 * 不需要等下一次服务端刷新或用户手动操作。
 */
export function useActiveMood(
  mood: UserMood | null | undefined,
): UserMood | null {
  const [now, setNow] = useState(() => Date.now());
  const expiresAt = mood?.expiresAt ?? 0;

  useEffect(() => {
    // 心情对象变了（例如好友刚设置了心情、或刷新拿到新数据）时重新取一次当前时间，
    // 避免“组件挂载时 now 很早、心情却在这之后过期”导致标签一直留着。
    setNow(Date.now());
    if (!mood || !expiresAt) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) return;
    // setTimeout 的上限约 24.8 天，12 小时远小于它。
    const timer = window.setTimeout(() => setNow(Date.now()), remaining + 60);
    return () => window.clearTimeout(timer);
  }, [mood, expiresAt]);

  return mood && mood.expiresAt > now ? mood : null;
}

type MoodTagProps = {
  mood: UserMood;
  className?: string;
};

/** 纯展示的心情小标签：emoji + 心情名，配色来自 shared/moods.ts。 */
export function MoodTag({ mood, className }: MoodTagProps) {
  return (
    <span
      className={`mood-chip${className ? ` ${className}` : ""}`}
      style={{ background: mood.background, color: mood.color }}
      title={`心情：${mood.label}${mood.note ? ` · ${mood.note}` : ""} · ${formatMoodRemaining(
        mood.expiresAt,
      )}`}
    >
      <span aria-hidden="true">{mood.emoji}</span>
      {mood.label}
    </span>
  );
}

/** 给列表里的小头像/成员名使用；心情过期后自动消失。 */
export function UserMoodTag({
  mood,
  className,
}: {
  mood: UserMood | null | undefined;
  className?: string;
}) {
  const active = useActiveMood(mood);
  return active ? <MoodTag mood={active} className={className} /> : null;
}
