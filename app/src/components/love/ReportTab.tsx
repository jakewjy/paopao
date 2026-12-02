import { useCallback, useEffect, useRef, useState } from "react";
import {
  LOVE_REPORT_EMPTY_BODY,
  LOVE_REPORT_EMPTY_TITLE,
  LOVE_REPORT_RANGES,
  loveDayKey,
  loveHourLabel,
  loveReplyLabel,
  loveWeekdayLabel,
  type LoveReport,
  type LoveReportRange,
} from "../../../../shared/love.ts";
import * as api from "../../api.ts";
import { Icon } from "../Icon";
import { LoveCard, LoveEmpty, LoveError, LoveSkeleton, LoveStat } from "./common";

type Props = {
  /** 空状态的「去聊天」：回到和 TA 的单聊。 */
  onOpenChat: () => void;
};

/** 报告里的数字：大数字加千分位，小数保留一位。 */
function countText(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString("zh-CN")
    : rounded.toFixed(1);
}

/**
 * 平均每天多少条：542 天聊了 16 条，四舍五入成「0 条」看起来像 bug。
 *
 * 服务端按契约只保留 1 位小数（0.03 → 0）。所以只要区间里确实有消息、
 * 但平均算出来是 0，就显示「不到 0.1」而不是「0」——不自己重算服务端口径
 * （30d 的分母是区间天数，all 的是在一起天数，客户端不掌握这两套边界）。
 */
function averageText(value: number, totalMessages: number): string {
  if (!Number.isFinite(value) || totalMessages <= 0) return "0";
  if (value >= 1) return countText(value);
  if (value > 0) return value.toFixed(1);
  return "不到 0.1";
}

/** 第一句话的日期：和打卡 / 金币同一套北京时间自然日。 */
function dayText(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return "";
  return loveDayKey(timestamp).replace(/-/g, ".");
}

/**
 * 恋爱报告：顶部区间切换 + 四张只读卡片。
 *
 * 报告不在 space 聚合里（只有预览），所以这个 tab 自己按区间拉
 * GET /api/love/report?range=，切换 tab / 切换区间都会重新拉一次。
 */
export function ReportTab({ onOpenChat }: Props) {
  const [range, setRange] = useState<LoveReportRange>("all");
  const [report, setReport] = useState<LoveReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(async (nextRange: LoveReportRange) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const data = await api.fetchLoveReport(nextRange);
      if (requestSeq.current !== seq) return;
      setReport(data);
    } catch (err) {
      if (requestSeq.current !== seq) return;
      setError(err instanceof Error ? err.message : "恋爱报告加载失败");
    } finally {
      if (requestSeq.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(range);
    return () => {
      requestSeq.current += 1;
    };
  }, [load, range]);

  const retry = () => void load(range);

  const rangeSwitch = (
    <div className="love-seg" role="group" aria-label="报告统计区间">
      {LOVE_REPORT_RANGES.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`love-seg-btn${item.id === range ? " active" : ""}`}
          aria-pressed={item.id === range}
          data-testid={`love-report-range-${item.id}`}
          onClick={() => {
            if (item.id !== range) setRange(item.id);
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  if (loading && !report) {
    return (
      <div className="love-tab-body">
        <div className="love-tab-toolbar">{rangeSwitch}</div>
        <LoveSkeleton rows={3} />
      </div>
    );
  }

  if (error && !report) {
    return (
      <div className="love-tab-body">
        <div className="love-tab-toolbar">{rangeSwitch}</div>
        <LoveError title="报告暂时算不出来" message={error} onRetry={retry} />
      </div>
    );
  }

  if (!report) return null;

  if (!report.hasMessages) {
    return (
      <div className="love-tab-body">
        <div className="love-tab-toolbar">{rangeSwitch}</div>
        <LoveEmpty
          icon="message"
          title={LOVE_REPORT_EMPTY_TITLE}
          body={LOVE_REPORT_EMPTY_BODY}
          testId="love-report-empty"
          action={
            <button className="primary-btn" type="button" onClick={onOpenChat}>
              <Icon name="message" size={15} />
              去聊天
            </button>
          }
        />
      </div>
    );
  }

  const topEmoji = report.topEmoji.slice(0, 3);
  const keywords = report.keywords.filter((item) => item.count > 0);

  return (
    <div className="love-tab-body">
      <div className="love-tab-toolbar">
        {rangeSwitch}
        <span className="love-tab-toolbar-hint">
          {loading ? "更新中…" : report.range === "30d" ? "只统计最近 30 天" : "全部聊天"}
        </span>
      </div>

      <div className="love-report-grid">
        <LoveCard
          title="我们说过的话"
          hint={`在一起 ${report.daysTogether} 天`}
          icon="message"
          className="love-report-total-card"
        >
          <div className="love-report-total">
            <span className="love-report-total-number" data-testid="love-report-total">
              {countText(report.totalMessages)}
            </span>
            <span className="love-report-total-label">条消息</span>
          </div>
          <div className="love-report-split">
            <span>
              我的 <b data-testid="love-report-mine">{countText(report.myMessages)}</b>
            </span>
            <span>
              TA 的{" "}
              <b data-testid="love-report-partner">
                {countText(report.partnerMessages)}
              </b>
            </span>
          </div>
          <div className="love-stat-grid">
            <LoveStat
              value={averageText(
                report.averageMessagesPerDay,
                report.totalMessages,
              )}
              unit="条"
              label="平均每天"
            />
            <LoveStat value={countText(report.activeDays)} unit="天" label="活跃天数" />
            <LoveStat
              value={countText(report.longestStreakDays)}
              unit="天"
              label="最长连续聊天"
            />
            <LoveStat
              value={countText(report.currentStreakDays)}
              unit="天"
              label="当前连续聊天"
            />
          </div>
          {report.firstMessagePreview ? (
            <div className="love-report-first" data-testid="love-report-first">
              <span className="love-report-first-label">第一句话</span>
              <p>“{report.firstMessagePreview}”</p>
              <small>{dayText(report.firstMessageAt)}</small>
            </div>
          ) : null}
        </LoveCard>

        <LoveCard title="聊天习惯" hint="按北京时间统计" icon="clock">
          <div className="love-stat-grid">
            <LoveStat
              value={
                report.busiestHour === null
                  ? "—"
                  : loveHourLabel(report.busiestHour)
              }
              label="最常聊的小时"
            />
            <LoveStat
              value={loveWeekdayLabel(report.busiestWeekday)}
              label="最常聊的星期"
            />
            <LoveStat
              value={countText(report.lateNightMessages)}
              unit="条"
              label="凌晨 0–5 点的消息"
            />
            <LoveStat
              value={countText(report.textMessages)}
              unit="条"
              label="文字消息"
            />
          </div>
          <div className="love-report-types">
            <span>图片 {countText(report.imageMessages)}</span>
            <span>语音 {countText(report.voiceMessages)}</span>
            <span>表情包 {countText(report.stickerMessages)}</span>
            <span>文件 {countText(report.fileMessages)}</span>
          </div>
        </LoveCard>

        <LoveCard title="我们的表达" hint="基于文字消息样本" icon="smile">
          <div className="love-report-subtitle">最常用的表情</div>
          {topEmoji.length > 0 ? (
            <div className="love-emoji-row">
              {topEmoji.map((item) => (
                <span
                  className="love-emoji"
                  key={item.emoji}
                  data-testid="love-report-emoji"
                >
                  <b>{item.emoji}</b>
                  <small>{countText(item.count)} 次</small>
                </span>
              ))}
            </div>
          ) : (
            <p className="love-note">还没有数据</p>
          )}

          <div className="love-report-subtitle">最常说的话题</div>
          {keywords.length > 0 ? (
            <div className="love-keyword-row">
              {keywords.map((item) => (
                <span
                  className="love-keyword"
                  key={item.id}
                  data-testid="love-report-keyword"
                  data-keyword-id={item.id}
                >
                  <b>
                    {item.emoji} {item.label}
                  </b>
                  <small>{countText(item.count)} 次</small>
                </span>
              ))}
            </div>
          ) : (
            <p className="love-note">还没有数据</p>
          )}

          <div className="love-report-longest">
            <span>最长的一条</span>
            <b>{countText(report.longestMessageChars)} 字</b>
            <small>
              {report.longestMessageFrom === "me"
                ? "来自我"
                : report.longestMessageFrom === "partner"
                  ? "来自 TA"
                  : ""}
            </small>
          </div>
        </LoveCard>

        <LoveCard title="回复速度" hint="中位数，跨天不算" icon="phone">
          <div className="love-stat-grid">
            <LoveStat
              value={loveReplyLabel(report.myMedianReplyMinutes)}
              label="我回复 TA 的中位间隔"
            />
            <LoveStat
              value={loveReplyLabel(report.partnerMedianReplyMinutes)}
              label="TA 回复我的中位间隔"
            />
            <LoveStat
              value={
                report.fastestReplySeconds === null
                  ? "还没有数据"
                  : `${Math.max(0, Math.round(report.fastestReplySeconds))} 秒`
              }
              label="最快一次回复"
            />
            <LoveStat
              value={countText(report.totalMessages)}
              unit="条"
              label="统计的消息总数"
            />
          </div>
          {report.myMedianReplyMinutes === null &&
          report.partnerMedianReplyMinutes === null ? (
            <p className="love-note">你们还没聊够，等样本再多一点就能算回复速度了。</p>
          ) : null}
        </LoveCard>
      </div>

      {report.truncated ? (
        <p className="love-footnote" data-testid="love-report-truncated">
          <Icon name="clock" size={13} />
          基于最近 {countText(report.sampleSize)} 条文字消息统计
        </p>
      ) : null}
    </div>
  );
}
