import { useCallback, useEffect, useRef, useState } from "react";
import {
  MOOD_CATEGORIES,
  MOOD_NOTE_MAX,
  MOODS,
  type MoodCategoryId,
  type MoodKey,
} from "../../../shared/moods.ts";
import * as api from "../api.ts";
import { playEffectSound } from "../effectSounds";
import type { MoodHistory, User } from "../types.ts";
import { formatMoodRemaining } from "../utils.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { MoodTag } from "./MoodChip";

type Props = {
  open: boolean;
  me: User;
  onClose: () => void;
  /** 设置或更换心情，配文一起提交；失败时抛出错误，由弹窗显示。 */
  onSelect: (mood: MoodKey, note: string) => Promise<void>;
  /** 主动取消心情。 */
  onClear: () => Promise<void>;
};

type CategoryFilter = MoodCategoryId | "all";

/** 分类筛选按钮：默认「全部」，其余按 shared/moods.ts 的分类顺序排列。 */
const CATEGORY_FILTERS: Array<{ id: CategoryFilter; label: string; emoji?: string }> = [
  { id: "all", label: "全部" },
  ...MOOD_CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    emoji: category.emoji,
  })),
];

/** 按 Unicode 字符数截断配文（emoji 算 1 个），和服务端的计数口径保持一致。 */
function clampNote(text: string): string {
  const chars = [...text];
  return chars.length <= MOOD_NOTE_MAX ? text : chars.slice(0, MOOD_NOTE_MAX).join("");
}

/** 历史格子的 title：`M/D · 心情 · 配文`，没有记录时明确写「没有记录」。 */
function historyDayTitle(day: MoodHistory["days"][number]): string {
  const [, month, date] = day.day.split("-");
  const label = `${Number(month)}/${Number(date)}`;
  if (!day.mood) return `${label} · 没有记录`;
  return `${label} · ${day.mood.label}${day.note ? ` · ${day.note}` : ""}`;
}

/** 把 14 天日历汇总成一句人话，没有记录时给一句鼓励而不是空数据。 */
function historyStatsText(history: MoodHistory): string {
  const { stats } = history;
  if (stats.recordedDays === 0) {
    return "还没有心情记录。今天的第一次记录，就是连续记录的第一天。";
  }
  const parts: string[] = [];
  if (stats.streak > 0) parts.push(`🔥 连续记录 ${stats.streak} 天`);
  parts.push(`近 ${stats.windowDays} 天记录 ${stats.recordedDays} 天`);
  if (stats.topMood) parts.push(`最常：${stats.topMood.label} ×${stats.topMood.count}`);
  return parts.join(" · ");
}

/**
 * 心情选择器（心情 2.0）。
 *
 * 交互约定：
 * - 20 种心情按「开心 / 平静 / 低落 / 烦躁」展示，可以按分类筛选；
 * - 同一时间只有一种心情，选新的就是替换旧的，12 小时内可以随时更换或取消；
 * - 可选 30 字配文，仅好友可见；已有心情时改配文点「更新配文」会重新计时 12 小时；
 * - 打开时拉最近 14 天的心情日历（失败不影响选择心情）。
 * - 选择心情成功仍然关闭弹窗；只更新配文不关闭，方便连续修改。
 */
export function MoodPicker({ open, me, onClose, onSelect, onClear }: Props) {
  const [busy, setBusy] = useState<MoodKey | "clear" | "note" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 纯视觉：刚点中的心情挂一帧「弹簧 + 星光」class（CSS 动画，≤320ms 自动结束），
  // 不参与任何受控逻辑 / 提交流程。
  const [picked, setPicked] = useState<MoodKey | null>(null);
  const pickedTimerRef = useRef(0);
  // 剩余时间需要随弹窗打开慢慢走，30 秒刷新一次就够。
  const [now, setNow] = useState(() => Date.now());
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [note, setNote] = useState("");
  // 更新配文成功后给一行字确认，避免用户以为没点中。
  const [noteSaved, setNoteSaved] = useState(false);
  const [history, setHistory] = useState<MoodHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  // 中文输入法拼写期间先不截断，等 compositionend 再按字符数收口。
  const composingRef = useRef(false);
  // 连续重试 / 快速开关时，只认最后一次请求的结果。
  const historyTokenRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    const openedAt = Date.now();
    setBusy(null);
    setError(null);
    setNow(openedAt);
    setCategory("all");
    setPicked(null);
    window.clearTimeout(pickedTimerRef.current);
    setNote(me.mood && me.mood.expiresAt > openedAt ? me.mood.note ?? "" : "");
    setNoteSaved(false);
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
    // 只在弹窗打开时重置一次，弹窗开着的时候 me.mood 变化不应该清掉用户正在输入的内容。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const loadHistory = useCallback(() => {
    const token = ++historyTokenRef.current;
    setHistoryLoading(true);
    setHistoryError(false);
    api
      .fetchMoodHistory()
      .then((data) => {
        if (historyTokenRef.current !== token) return;
        setHistory(data);
      })
      .catch(() => {
        if (historyTokenRef.current !== token) return;
        setHistoryError(true);
      })
      .finally(() => {
        if (historyTokenRef.current !== token) return;
        setHistoryLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!open) return;
    loadHistory();
  }, [open, loadHistory]);

  const activeMood = me.mood && me.mood.expiresAt > now ? me.mood : null;
  const visibleMoods =
    category === "all" ? MOODS : MOODS.filter((mood) => mood.category === category);
  const noteDirty = activeMood ? clampNote(note.trim()) !== (activeMood.note ?? "") : false;
  const noteLength = [...note].length;

  const choose = async (mood: MoodKey) => {
    if (busy || mood === activeMood?.key) return;
    setBusy(mood);
    setError(null);
    setNoteSaved(false);
    setPicked(mood);
    // 选中即响一声轻铃（在用户手势链路上，自动播放不会被拦）。
    playEffectSound("mood");
    window.clearTimeout(pickedTimerRef.current);
    pickedTimerRef.current = window.setTimeout(() => setPicked(null), 480);
    try {
      // 还没有心情时，输入框里的配文随这次选择一起提交；已有心情换一种也带上当前配文。
      await onSelect(mood, clampNote(note.trim()));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "设置心情失败");
    } finally {
      setBusy(null);
    }
  };

  const saveNote = async () => {
    if (busy || !activeMood || !noteDirty) return;
    setBusy("note");
    setError(null);
    setNoteSaved(false);
    try {
      await onSelect(activeMood.key, clampNote(note.trim()));
      setNoteSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新配文失败");
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (busy) return;
    setBusy("clear");
    setError(null);
    try {
      await onClear();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "取消心情失败");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="今天的心情"
      subtitle="选一个最接近此刻的词，让朋友知道你现在的状态。"
      width="sm"
    >
      <div className="mood-picker" data-testid="mood-picker">
        {activeMood ? (
          <div className="mood-current">
            <span className="mood-current-emoji" aria-hidden="true">
              {activeMood.emoji}
            </span>
            <div className="mood-current-meta">
              <b>{activeMood.label}</b>
              {activeMood.note && (
                <span className="mood-current-note">“{activeMood.note}”</span>
              )}
              <small>{formatMoodRemaining(activeMood.expiresAt, now)}后自动消失</small>
            </div>
            <button
              type="button"
              className="danger-ghost compact"
              onClick={() => void cancel()}
              disabled={Boolean(busy)}
            >
              <Icon name="close" size={13} />
              {busy === "clear" ? "取消中…" : "取消心情"}
            </button>
          </div>
        ) : (
          <div className="mood-empty">
            <span className="mood-empty-emoji" aria-hidden="true">
              🫧
            </span>
            <div>
              <b>今天还没有记录心情</b>
              <small>选好之后会显示在你的头像下方，好友也能看到。</small>
            </div>
          </div>
        )}

        {/* 配文：单行、最多 30 个字，仅好友可见；输入法组合期不截断。 */}
        <div className="mood-note-field">
          <div className="mood-note-head">
            <label htmlFor="mood-note-input">心情配文</label>
            <span className="mood-note-counter" data-testid="mood-note-counter">
              {noteLength}/{MOOD_NOTE_MAX}
            </span>
          </div>
          <input
            id="mood-note-input"
            type="text"
            className="mood-note-input"
            data-testid="mood-note-input"
            value={note}
            placeholder="说一句，让朋友更懂你（可选）"
            aria-label={`心情配文（可选，最多 ${MOOD_NOTE_MAX} 个字）`}
            onChange={(event) => {
              const next = event.target.value;
              setNoteSaved(false);
              if (composingRef.current) {
                setNote(next);
                return;
              }
              setNote(clampNote(next));
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              setNote(clampNote(event.currentTarget.value));
            }}
          />
          {activeMood && noteDirty && (
            <div className="mood-note-update">
              <button
                type="button"
                className="ghost-btn compact"
                data-testid="mood-note-save"
                aria-label="更新配文（会重新计时 12 小时）"
                onClick={() => void saveNote()}
                disabled={Boolean(busy)}
              >
                {busy === "note" ? "更新中…" : "更新配文"}
              </button>
              <small>更新配文会重新计时 12 小时</small>
            </div>
          )}
          {noteSaved && (
            <small className="mood-note-saved" role="status">
              配文已更新，好友刷新后就能看到
            </small>
          )}
        </div>

        {/* 四个分类 + 全部：默认展示 20 种，点一下只看这一类。 */}
        <div className="mood-categories" role="group" aria-label="按心情分类筛选">
          {CATEGORY_FILTERS.map((item) => {
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`mood-category${active ? " active" : ""}`}
                data-testid={`mood-category-${item.id}`}
                aria-pressed={active}
                aria-label={`筛选${item.label}心情`}
                onClick={() => setCategory(item.id)}
              >
                {item.emoji && <span aria-hidden="true">{item.emoji}</span>}
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="mood-grid">
          {visibleMoods.map((mood) => {
            const selected = activeMood?.key === mood.key;
            return (
              <button
                key={mood.key}
                type="button"
                className={`mood-option${selected ? " selected" : ""}${
                  picked === mood.key ? " is-picked" : ""
                }`}
                style={{
                  background: mood.background,
                  color: mood.color,
                  borderColor: selected ? mood.accent : "transparent",
                }}
                onClick={() => void choose(mood.key)}
                disabled={Boolean(busy) || selected}
                aria-label={`选择心情：${mood.label}`}
                aria-pressed={selected}
                data-mood={mood.key}
              >
                <span className="mood-option-emoji" aria-hidden="true">
                  {mood.emoji}
                </span>
                <span className="mood-option-label">{mood.label}</span>
                {selected && <span className="mood-option-current">当前</span>}
              </button>
            );
          })}
        </div>

        {activeMood && (
          <div className="mood-preview">
            <span className="mood-preview-label">好友会在你的头像下方看到</span>
            <MoodTag mood={activeMood} />
          </div>
        )}

        {/* 最近 14 天：别人的读不到，失败也不影响上面的选择操作。 */}
        <div className="mood-history" data-testid="mood-history">
          <div className="mood-history-head">
            <b>最近 14 天</b>
            <small>心情历史仅自己可见</small>
          </div>
          {historyLoading && !history ? (
            <p className="mood-history-loading">正在读取心情记录…</p>
          ) : historyError ? (
            <div className="mood-history-error">
              <span>心情记录暂时读不到</span>
              <button
                type="button"
                className="ghost-btn compact"
                onClick={loadHistory}
                aria-label="重新读取心情记录"
              >
                重试
              </button>
            </div>
          ) : history ? (
            <>
              <div className="mood-history-days" aria-label="最近 14 天心情日历">
                {history.days.map((day, index) => {
                  const isToday = index === history.days.length - 1;
                  return (
                    <span
                      key={day.day}
                      className={`mood-history-day${day.mood ? "" : " empty"}${
                        isToday ? " today" : ""
                      }`}
                      data-day={day.day}
                      title={historyDayTitle(day)}
                      aria-label={historyDayTitle(day)}
                      style={
                        day.mood
                          ? { background: day.mood.background, color: day.mood.color }
                          : undefined
                      }
                    >
                      {day.mood ? day.mood.emoji : ""}
                    </span>
                  );
                })}
              </div>
              <p className="mood-history-stats" data-testid="mood-history-stats">
                {historyStatsText(history)}
              </p>
            </>
          ) : null}
        </div>

        {error && <div className="form-error">{error}</div>}

        <p className="mood-hint">
          <b>20 种心情</b>，12 小时内可以随时更换或取消，到点后自动从头像下方消失。
          可以写一句不超过 <b>30 个字</b>的配文，配文<b>仅好友可见</b>；
          心情历史<b>仅自己可见</b>，取消心情不会清空已经记录的历史。
        </p>
      </div>
    </Modal>
  );
}
