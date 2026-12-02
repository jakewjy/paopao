import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  LOVE_SPACE_BACK,
  LOVE_SPACE_EYEBROW,
  LOVE_SPACE_LOCK_ACTION,
  LOVE_SPACE_LOCK_BODY,
  LOVE_SPACE_LOCK_TITLE,
  LOVE_SPACE_NAME,
  LOVE_TABS,
  loveAnniversaryInfo,
  loveDaysLabel,
  loveNextMilestone,
  type LoveCheckinSummary,
  type LoveQuizSummary,
  type LoveSpaceState,
  type LoveTabId,
} from "../../../shared/love.ts";
import {
  relationshipDefinitionOf,
  relationshipTheme,
} from "../../../shared/relationships.ts";
import * as api from "../api.ts";
import type { RelationshipState, User } from "../types.ts";
import { Avatar } from "./Avatar";
import { Icon, type IconName } from "./Icon";
import { CheckinTab } from "./love/CheckinTab";
import { LoveError, LoveSkeleton } from "./love/common";
import { PosterTab } from "./love/PosterTab";
import { QuizTab } from "./love/QuizTab";
import { ReportTab } from "./love/ReportTab";

type Props = {
  me: User;
  /** 情侣关系（mode = couple）：页面强调色取这段关系的主题色。 */
  couple: RelationshipState;
  /**
   * App 收到 love:updated 时 +1。
   * 页面打开期间每次变化都会重新拉一次 space；页面没打开时由 App 静默累加。
   */
  refreshKey: number;
  onClose: () => void;
  onNotice: (text: string) => void;
  /** 锁定态「去绑定情侣关系」：打开关系空间面板。 */
  onOpenRelationship: () => void;
  /** 报告空状态「去聊天」：回到和 TA 的单聊。 */
  onOpenChat: (partnerId: string) => void;
};

/** space 还没拿到时 tab 内容需要的空结构（服务端 available 时一定会下发）。 */
const EMPTY_QUIZ: LoveQuizSummary = { current: null, history: [], lastScore: null };

/** 三个数字胶囊：报告句数 / 上次默契分 / 一起打卡天数。 */
function bannerNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("zh-CN");
}

/**
 * 恋爱空间整页视图（view === "love"）。
 *
 * 数据全部来自 /api/love/*：进页面拉一次 space，切换 tab 时按需拉该 tab 的数据；
 * 页面打开期间收到 App 的 refreshKey（实时事件）或重新可见时静默重拉；
 * 没有情侣关系时服务端返回 available=false，这里渲染锁定页而不是报错。
 */
export function LoveSpaceView({
  me,
  couple,
  refreshKey,
  onClose,
  onNotice,
  onOpenRelationship,
  onOpenChat,
}: Props) {
  const [space, setSpace] = useState<LoveSpaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<LoveTabId>("report");
  /** 已经打开过的 tab（用过的才挂载，其余不渲染，避免一次拉全部数据）。 */
  const [visitedTabs, setVisitedTabs] = useState<Set<LoveTabId>>(
    () => new Set<LoveTabId>(["report"]),
  );
  const requestSeq = useRef(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const firstRefresh = useRef(true);

  const loadSpace = useCallback(
    async (options: { quiet?: boolean } = {}) => {
      const seq = ++requestSeq.current;
      if (!options.quiet) setLoading(true);
      try {
        const next = await api.fetchLoveSpace();
        if (requestSeq.current !== seq) return;
        setSpace(next);
        setError(null);
      } catch (err) {
        if (requestSeq.current !== seq) return;
        // 保留已经拿到的数据，页面上用一条内联提示代替整页错误态。
        setError(err instanceof Error ? err.message : "恋爱空间加载失败");
      } finally {
        if (requestSeq.current === seq) setLoading(false);
      }
    },
    [],
  );

  // 首次进入拉一次；卸载时让迟到的响应作废（切走页面不 setState）。
  useEffect(() => {
    void loadSpace();
    return () => {
      requestSeq.current += 1;
    };
  }, [loadSpace]);

  // 实时事件（对方开始答题 / 交卷 / 打卡）：静默重拉，不闪骨架屏。
  useEffect(() => {
    if (firstRefresh.current) {
      firstRefresh.current = false;
      return;
    }
    void loadSpace({ quiet: true });
  }, [refreshKey, loadSpace]);

  // 页面重新可见时重拉一次：跨过零点 / 对方在别的设备操作过，回来就能看到今天。
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadSpace({ quiet: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadSpace]);

  const switchTab = (next: LoveTabId) => {
    if (next === tab) return;
    setTab(next);
    setVisitedTabs((previous) => {
      if (previous.has(next)) return previous;
      const merged = new Set(previous);
      merged.add(next);
      return merged;
    });
    // 报告体积大、按区间自己拉；默契 / 打卡进 tab 时对齐一次最新状态。
    if (next === "quiz" || next === "checkin") void loadSpace({ quiet: true });
  };

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const currentIndex = LOVE_TABS.findIndex((item) => item.id === tab);
    let nextIndex = -1;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % LOVE_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + LOVE_TABS.length) % LOVE_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = LOVE_TABS.length - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    switchTab(LOVE_TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  // 页面强调色 = 情侣关系主题色（玫瑰 / 深海 / 晨雾）：只写 CSS 变量，样式在 love.css。
  const accentStyle = useMemo<CSSProperties>(() => {
    const definition = relationshipDefinitionOf({ mode: "couple" });
    const theme = relationshipTheme(definition, couple.theme);
    return {
      "--love-accent": theme.color,
      "--love-accent-2": theme.accent2,
    } as CSSProperties;
  }, [couple.theme]);

  const info = space?.info ?? null;
  const locked = Boolean(space && !space.available);
  const partner = info?.partner ?? couple.partner ?? null;
  const anniversary = info ? loveAnniversaryInfo(info.anniversary) : null;
  const milestone = info ? loveNextMilestone(info.days) : null;

  const quiz = space?.quiz ?? EMPTY_QUIZ;
  const checkin: LoveCheckinSummary | null = space?.checkin ?? null;
  // 「上次默契」优先用 lastScore；刚出分的一瞬间服务端可能还没回填它，
  // 用 current.result.score 兜底，页头不会闪一下「—」。
  const lastScore = quiz.lastScore ?? quiz.current?.result?.score ?? null;

  return (
    <main
      className="love-view"
      data-testid="love-space"
      data-loading={loading ? "true" : "false"}
      data-locked={locked ? "true" : "false"}
      style={accentStyle}
    >
      <header className="love-head">
        <button
          className="icon-btn soft love-back"
          type="button"
          data-testid="love-back"
          onClick={onClose}
          aria-label={LOVE_SPACE_BACK}
          title={LOVE_SPACE_BACK}
        >
          <Icon name="back" size={18} />
        </button>
        <div className="love-head-title">
          <span className="eyebrow">{LOVE_SPACE_EYEBROW}</span>
          <h1>{LOVE_SPACE_NAME}</h1>
        </div>
        {partner ? (
          <span className="love-head-partner">
            <Avatar user={partner} size={26} online={false} showMood={false} />
            <b>{partner.name}</b>
          </span>
        ) : null}
        <div className="love-head-actions">
          <button
            className="icon-btn soft"
            type="button"
            onClick={() => void loadSpace({ quiet: true })}
            disabled={loading}
            aria-label="刷新恋爱空间"
            title="刷新"
          >
            <Icon name="refresh" size={18} />
          </button>
          <button
            className="icon-btn soft"
            type="button"
            onClick={onClose}
            aria-label="关闭恋爱空间"
            title="关闭"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      </header>

      <div className="love-scroll">
        <div className="love-inner">
          {loading && !space ? (
            <div className="love-loading">
              <div className="love-skeleton-banner" aria-hidden="true">
                <span className="love-skeleton-line short" />
                <span className="love-skeleton-line medium" />
              </div>
              <LoveSkeleton rows={4} />
            </div>
          ) : null}

          {!space && error ? (
            <LoveError
              title="恋爱空间暂时打不开"
              message={error}
              onRetry={() => void loadSpace()}
            />
          ) : null}

          {space && locked ? (
            <section className="love-lock" data-testid="love-lock">
              <span className="love-lock-icon" aria-hidden="true">
                <Icon name="lock" size={30} />
              </span>
              <h2>{LOVE_SPACE_LOCK_TITLE}</h2>
              <p>{LOVE_SPACE_LOCK_BODY}</p>
              <button
                className="primary-btn"
                type="button"
                data-testid="love-lock-action"
                onClick={onOpenRelationship}
              >
                <Icon name="heartFilled" size={16} />
                {LOVE_SPACE_LOCK_ACTION}
              </button>
            </section>
          ) : null}

          {space && !locked && info ? (
            <>
              {error ? (
                <div className="love-inline-error" role="status">
                  <Icon name="refresh" size={14} />
                  <span>{error}</span>
                  <button
                    type="button"
                    className="ghost-btn compact"
                    onClick={() => void loadSpace({ quiet: true })}
                  >
                    重试
                  </button>
                </div>
              ) : null}

              <section className="love-banner">
                <div className="love-banner-avatars">
                  <Avatar user={me} size={52} online showMood={false} />
                  <span className="love-banner-heart" aria-hidden="true">
                    <Icon name="heartFilled" size={14} />
                  </span>
                  <Avatar
                    user={info.partner}
                    size={52}
                    online={false}
                    showMood={false}
                  />
                </div>
                <div className="love-banner-text">
                  <span className="love-eyebrow">我们两个人</span>
                  <h2 data-testid="love-days">{loveDaysLabel(info.days)}</h2>
                  <p className="love-banner-sub">
                    <span data-testid="love-anniversary">
                      {anniversary
                        ? anniversary.isToday
                          ? "纪念日就是今天"
                          : `纪念日 ${anniversary.nextDate.replace(/-/g, ".")} · ${anniversary.label}`
                        : "还没有设置纪念日"}
                    </span>
                    {milestone ? (
                      <span className="love-banner-milestone">
                        距离第 {milestone.days} 天还差 {milestone.remaining} 天
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="love-banner-stats">
                  <div className="love-banner-pill">
                    <b>{bannerNumber(space.report?.totalMessages)}</b>
                    <span>聊过的话</span>
                  </div>
                  <div className="love-banner-pill">
                    <b>{lastScore === null ? "—" : `${lastScore} 分`}</b>
                    <span>上次默契</span>
                  </div>
                  <div className="love-banner-pill">
                    <b>
                      {bannerNumber(checkin?.togetherStreak)}
                      <em>天</em>
                    </b>
                    <span>一起打卡</span>
                  </div>
                </div>
              </section>

              <nav
                className="love-tabs"
                role="tablist"
                aria-label="恋爱空间功能"
                data-testid="love-tablist"
                onKeyDown={onTabKeyDown}
              >
                {LOVE_TABS.map((item, index) => {
                  const active = item.id === tab;
                  return (
                    <button
                      key={item.id}
                      ref={(element) => {
                        tabRefs.current[index] = element;
                      }}
                      type="button"
                      role="tab"
                      id={`love-tab-${item.id}`}
                      aria-selected={active}
                      aria-controls={`love-panel-${item.id}`}
                      tabIndex={active ? 0 : -1}
                      className={`love-tab${active ? " active" : ""}`}
                      data-testid={`love-tab-${item.id}`}
                      onClick={() => switchTab(item.id)}
                    >
                      <Icon name={item.icon as IconName} size={16} />
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              {LOVE_TABS.map((item) => {
                const active = item.id === tab;
                // 打开过的 tab 保持挂载、只是隐藏：切走再切回来时答题进度 /
                // 打卡表单 / 海报设置都还在（和 App 保留聊天草稿同一思路）。
                if (!active && !visitedTabs.has(item.id)) return null;
                return (
                  <div
                    className="love-panel"
                    role="tabpanel"
                    key={item.id}
                    id={`love-panel-${item.id}`}
                    aria-labelledby={`love-tab-${item.id}`}
                    data-testid={active ? "love-panel" : undefined}
                    hidden={!active}
                  >
                    {item.id === "report" ? (
                      <ReportTab
                        key={info.bindingId}
                        onOpenChat={() => onOpenChat(info.partner.id)}
                      />
                    ) : null}
                    {item.id === "quiz" ? (
                      <QuizTab
                        summary={quiz}
                        onSummaryChange={(next) =>
                          setSpace((previous) =>
                            previous ? { ...previous, quiz: next } : previous,
                          )
                        }
                        onRefresh={() => void loadSpace({ quiet: true })}
                        onNotice={onNotice}
                      />
                    ) : null}
                    {item.id === "poster" ? (
                      <PosterTab
                        me={me}
                        info={info}
                        cities={checkin?.cities ?? null}
                        onNotice={onNotice}
                      />
                    ) : null}
                    {item.id === "checkin" && checkin ? (
                      <CheckinTab
                        summary={checkin}
                        info={info}
                        me={me}
                        onSaved={(next) =>
                          setSpace((previous) =>
                            previous ? { ...previous, checkin: next } : previous,
                          )
                        }
                        onNotice={onNotice}
                      />
                    ) : null}
                    {item.id === "checkin" && !checkin ? (
                      <LoveError
                        title="打卡数据还没准备好"
                        message="稍后重试一下，或者换到别的分页看看。"
                        onRetry={() => void loadSpace()}
                      />
                    ) : null}
                  </div>
                );
              })}

              <p className="love-footnote">
                <Icon name="lock" size={13} />
                恋爱空间只属于你们两个人：不会出现在朋友圈，不会公开，也不会打扰聊天。
              </p>
            </>
          ) : null}
        </div>
      </div>
    </main>
  );
}
