import { useEffect, useState } from "react";
import {
  LOVE_CHECKIN_ACTION,
  LOVE_CHECKIN_BOTH_DAYS,
  LOVE_CHECKIN_CALENDAR_TITLE,
  LOVE_CHECKIN_CITY_MAX,
  LOVE_CHECKIN_CITY_STORAGE_KEY,
  LOVE_CHECKIN_DISTANCE,
  LOVE_CHECKIN_DONE,
  LOVE_CHECKIN_MOODS,
  LOVE_CHECKIN_MY_STREAK,
  LOVE_CHECKIN_NO_DISTANCE,
  LOVE_CHECKIN_NOT_YET,
  LOVE_CHECKIN_NOTE_MAX,
  LOVE_CHECKIN_PARTNER_NOT_YET,
  LOVE_CHECKIN_SUBTITLE,
  LOVE_CHECKIN_TITLE,
  LOVE_CHECKIN_TOGETHER_STREAK,
  LOVE_CHECKIN_UPDATE,
  LOVE_CITIES,
  loveCharLength,
  loveDistanceLabel,
  normalizeLoveCheckinCity,
  normalizeLoveCheckinNote,
  validateLoveCheckinCity,
  validateLoveCheckinNote,
  type LoveCheckin,
  type LoveCheckinDay,
  type LoveCheckinSummary,
  type LoveSpaceInfo,
} from "../../../../shared/love.ts";
import * as api from "../../api.ts";
import type { User } from "../../types.ts";
import { formatClock } from "../../utils.ts";
import { Avatar } from "../Avatar";
import { Icon } from "../Icon";
import { LoveCard, LoveStat } from "./common";

type Props = {
  summary: LoveCheckinSummary;
  info: LoveSpaceInfo;
  me: User;
  /** 打卡接口返回最新的打卡摘要：直接写回页面状态，不清空页面其它数据。 */
  onSaved: (next: LoveCheckinSummary) => void;
  onNotice: (text: string) => void;
};

const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];

/** 上次填过的城市记在本机（下一次还没打卡时默认带上）。 */
function readStoredCity(): string {
  try {
    return normalizeLoveCheckinCity(
      localStorage.getItem(LOVE_CHECKIN_CITY_STORAGE_KEY),
    );
  } catch {
    return "";
  }
}

function rememberCity(city: string) {
  try {
    if (city) localStorage.setItem(LOVE_CHECKIN_CITY_STORAGE_KEY, city);
    else localStorage.removeItem(LOVE_CHECKIN_CITY_STORAGE_KEY);
  } catch {
    // 隐私模式 / 存储已满：记不住城市不影响打卡。
  }
}

/** YYYY-MM-DD → 「几号」；非法日期返回空串。 */
function dayNumber(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return match ? String(Number(match[3])) : "";
}

/** 这一天是星期几（0 = 周日），用来把 30 天日历对齐到 7 列。 */
function weekdayOf(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return 0;
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  ).getDay();
}

/** 单方今天的打卡摘要卡：头像 + 心情 + 配文 + 城市 + 时间。 */
function TodayCard({
  user,
  title,
  checkin,
  fallback,
  testId,
}: {
  user: { id: string; name: string; avatarColor: string; avatarUrl?: string };
  title: string;
  checkin: LoveCheckin | null;
  fallback: string;
  testId: string;
}) {
  return (
    <div
      className={`love-today-card${checkin ? " done" : ""}`}
      data-testid={testId}
    >
      <div className="love-today-head">
        <Avatar user={user} size={40} online={false} showMood={false} />
        <div className="love-today-who">
          <b>{title}</b>
          <small>
            {checkin
              ? `今天 ${formatClock(checkin.updatedAt)} 更新`
              : "今天还没记录"}
          </small>
        </div>
        {checkin ? (
          <span className="love-today-mood" aria-hidden="true">
            {checkin.moodEmoji}
          </span>
        ) : null}
      </div>
      {checkin ? (
        <>
          <div className="love-today-mood-line">
            <b>{checkin.moodLabel}</b>
            {checkin.city ? (
              <span className="love-city-chip">
                <Icon name="mapPin" size={11} />
                {checkin.city}
              </span>
            ) : null}
          </div>
          {checkin.note ? (
            <p className="love-today-note">“{checkin.note}”</p>
          ) : (
            <p className="love-today-note quiet">今天没有写配文</p>
          )}
        </>
      ) : (
        <p className="love-today-empty">{fallback}</p>
      )}
    </div>
  );
}

/** 30 天打卡日历：两人都打卡 / 只有一方 / 都没有，三态 + 今天高亮。 */
function CheckinCalendar({ summary }: { summary: LoveCheckinSummary }) {
  const calendar = summary.calendar;
  const leading = calendar.length > 0 ? weekdayOf(calendar[0].day) : 0;
  const today = summary.day;

  const stateOf = (day: LoveCheckinDay): "both" | "mine" | "partner" | "none" => {
    if (day.both) return "both";
    if (day.mine) return "mine";
    if (day.partner) return "partner";
    return "none";
  };

  return (
    <LoveCard title={LOVE_CHECKIN_CALENDAR_TITLE} icon="calendar">
      <div className="love-cal-legend">
        <span>
          <i className="love-cal-swatch both" /> 两个人都打卡
        </span>
        <span>
          <i className="love-cal-swatch mine" /> 只有我
        </span>
        <span>
          <i className="love-cal-swatch partner" /> 只有 TA
        </span>
      </div>
      <div className="love-cal-weekdays" aria-hidden="true">
        {WEEKDAY_LABELS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <div className="love-cal-grid" role="list" aria-label="最近 30 天打卡">
        {Array.from({ length: leading }, (_, index) => (
          <span className="love-cal-blank" key={`blank-${index}`} />
        ))}
        {calendar.map((day) => {
          const state = stateOf(day);
          const isToday = day.day === today;
          const mineLabel = day.mine ? day.mine.moodLabel : "没打卡";
          const partnerLabel = day.partner ? day.partner.moodLabel : "没打卡";
          return (
            <span
              className={`love-cal-day ${state}${isToday ? " today" : ""}`}
              key={day.day}
              role="listitem"
              data-testid="love-checkin-day"
              data-day={day.day}
              data-state={state}
              title={`${day.day} · 我：${mineLabel} · TA：${partnerLabel}`}
            >
              <span className="love-cal-num">{dayNumber(day.day)}</span>
              <span className="love-cal-mark" aria-hidden="true">
                {state === "both"
                  ? "❤"
                  : state === "mine"
                    ? "•"
                    : state === "partner"
                      ? "•"
                      : ""}
              </span>
            </span>
          );
        })}
      </div>
      <p className="love-note">最近 30 天（含今天），按北京时间自然日切分。</p>
    </LoveCard>
  );
}

/**
 * 异地恋打卡：今天两张卡 + 数字 + 打卡表单 + 30 天日历。
 *
 * 当天已打卡就是编辑模式（按钮文案换成「更新打卡」），保存走同一个 upsert 接口，
 * 不会新增第二条记录；配文按码点实时计长（emoji 算 1 个字）。
 */
export function CheckinTab({ summary, info, me, onSaved, onNotice }: Props) {
  const mine = summary.today.mine;
  const isEdit = Boolean(mine);
  const [moodId, setMoodId] = useState(mine?.moodId ?? LOVE_CHECKIN_MOODS[0].id);
  const [note, setNote] = useState(mine?.note ?? "");
  const [city, setCity] = useState(mine?.city ?? readStoredCity());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 服务端确认过的最新一条（或跨天）才重置表单：对方打卡广播不会覆盖我正在写的内容。
  const syncKey = `${summary.day}:${mine?.updatedAt ?? 0}`;
  useEffect(() => {
    setMoodId(mine?.moodId ?? LOVE_CHECKIN_MOODS[0].id);
    setNote(mine?.note ?? "");
    setCity(mine?.city ?? readStoredCity());
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  const noteLength = loveCharLength(note);
  const distance = loveDistanceLabel(summary.distanceKm);

  const changeNote = (raw: string) => {
    // 超出长度直接不回填（而不是先超了再报错），保证输入框里永远 ≤30 字。
    const clipped = Array.from(raw).slice(0, LOVE_CHECKIN_NOTE_MAX).join("");
    setNote(loveCharLength(raw) > LOVE_CHECKIN_NOTE_MAX ? clipped : raw);
  };

  const save = async () => {
    if (saving) return;
    const nextNote = normalizeLoveCheckinNote(note);
    const nextCity = normalizeLoveCheckinCity(city).slice(0, LOVE_CHECKIN_CITY_MAX);
    const noteError = validateLoveCheckinNote(nextNote);
    const cityError = validateLoveCheckinCity(nextCity);
    if (noteError || cityError) {
      setError(noteError ?? cityError);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const next = await api.saveLoveCheckin({
        moodId,
        note: nextNote,
        city: nextCity,
      });
      onSaved(next);
      rememberCity(next.today.mine?.city ?? "");
      onNotice(isEdit ? "已更新今天的打卡" : "打卡成功，今天也在想你");
    } catch (err) {
      setError(err instanceof Error ? err.message : "打卡失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="love-tab-body">
      <div className="love-checkin-layout">
        <div className="love-checkin-col">
          <div className="love-checkin-today">
            <TodayCard
              user={me}
              title="我"
              checkin={mine}
              fallback={LOVE_CHECKIN_NOT_YET}
              testId="love-checkin-mine"
            />
            <TodayCard
              user={info.partner}
              title={info.partner.name}
              checkin={summary.today.partner}
              fallback={LOVE_CHECKIN_PARTNER_NOT_YET}
              testId="love-checkin-partner"
            />
          </div>

          <LoveCard
            title={isEdit ? LOVE_CHECKIN_DONE : LOVE_CHECKIN_TITLE}
            hint={LOVE_CHECKIN_SUBTITLE}
            icon="heart"
            className="love-checkin-form-card"
          >
            <div className="love-mood-grid" role="group" aria-label="今天的心情">
              {LOVE_CHECKIN_MOODS.map((mood) => (
                <button
                  key={mood.id}
                  type="button"
                  className={`love-mood${moodId === mood.id ? " active" : ""}`}
                  aria-pressed={moodId === mood.id}
                  data-testid={`love-checkin-mood-${mood.id}`}
                  onClick={() => setMoodId(mood.id)}
                >
                  <span className="love-mood-emoji" aria-hidden="true">
                    {mood.emoji}
                  </span>
                  <span className="love-mood-label">{mood.label}</span>
                </button>
              ))}
            </div>

            <label className="love-field">
              <span className="love-field-label">
                城市
                <small>留空就不显示距离</small>
              </span>
              <select
                className="love-select"
                data-testid="love-checkin-city"
                value={city}
                onChange={(event) => setCity(event.target.value)}
              >
                <option value="">不填城市</option>
                {LOVE_CITIES.map((item) => (
                  <option key={item.id} value={item.name}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="love-field">
              <span className="love-field-label">
                配文
                <small>写一句今天想对 TA 说的话</small>
              </span>
              <textarea
                className="love-textarea"
                rows={2}
                value={note}
                data-testid="love-checkin-note"
                placeholder="今天也在想你。"
                onChange={(event) => changeNote(event.target.value)}
              />
            </label>
            <div className="love-field-foot">
              <span
                className={`love-note-count${
                  noteLength >= LOVE_CHECKIN_NOTE_MAX ? " full" : ""
                }`}
                data-testid="love-checkin-note-count"
              >
                {noteLength}/{LOVE_CHECKIN_NOTE_MAX}
              </span>
              <span>emoji 也算一个字</span>
            </div>

            {error ? <p className="love-error-inline">{error}</p> : null}

            <button
              className="primary-btn love-checkin-submit"
              type="button"
              data-testid="love-checkin-submit"
              disabled={saving}
              onClick={() => void save()}
            >
              <Icon name={isEdit ? "refresh" : "heartFilled"} size={16} />
              {saving ? "保存中…" : isEdit ? LOVE_CHECKIN_UPDATE : LOVE_CHECKIN_ACTION}
            </button>
          </LoveCard>
        </div>

        <div className="love-checkin-col">
          <LoveCard title="我们的数字" icon="chart">
            <div className="love-stat-grid four">
              <LoveStat
                value={summary.myStreak}
                unit="天"
                label={LOVE_CHECKIN_MY_STREAK}
                testId="love-checkin-streak-mine"
              />
              <LoveStat
                value={summary.partnerStreak}
                unit="天"
                label="TA 的连续打卡"
              />
              <LoveStat
                value={summary.togetherStreak}
                unit="天"
                label={LOVE_CHECKIN_TOGETHER_STREAK}
                testId="love-checkin-together"
              />
              <LoveStat
                value={summary.bothDays}
                unit="天"
                label={LOVE_CHECKIN_BOTH_DAYS}
                testId="love-checkin-both-days"
              />
            </div>

            <div className="love-distance" data-testid="love-checkin-distance">
              <span className="love-distance-icon" aria-hidden="true">
                <Icon name="mapPin" size={18} />
              </span>
              <div className="love-distance-text">
                <span className="love-distance-label">{LOVE_CHECKIN_DISTANCE}</span>
                {distance ? (
                  <b>{distance}</b>
                ) : (
                  <p>{LOVE_CHECKIN_NO_DISTANCE}</p>
                )}
                {summary.cities.mine || summary.cities.partner ? (
                  <small>
                    我：{summary.cities.mine ?? "未填"} · TA：
                    {summary.cities.partner ?? "未填"}
                  </small>
                ) : null}
              </div>
            </div>
          </LoveCard>

          <CheckinCalendar summary={summary} />
        </div>
      </div>
    </div>
  );
}
