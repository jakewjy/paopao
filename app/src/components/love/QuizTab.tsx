import { useEffect, useState } from "react";
import {
  LOVE_QUIZ_AGAIN,
  LOVE_QUIZ_DIFFERENT,
  LOVE_QUIZ_FINISHED,
  LOVE_QUIZ_HISTORY_TITLE,
  LOVE_QUIZ_INTRO,
  LOVE_QUIZ_MATCHED,
  LOVE_QUIZ_NO_HISTORY,
  LOVE_QUIZ_PARTNER_ANSWERING,
  LOVE_QUIZ_RESULT_LEAD,
  LOVE_QUIZ_ROUND_SIZE,
  LOVE_QUIZ_START,
  LOVE_QUIZ_SUBMIT,
  LOVE_QUIZ_TITLE,
  LOVE_QUIZ_WAITING,
  LOVE_QUIZ_WAITING_BODY,
  loveDayKey,
  loveQuizOptionLabel,
  loveQuizQuestion,
  type LoveQuizAnswer,
  type LoveQuizHistoryEntry,
  type LoveQuizOption,
  type LoveQuizOptionId,
  type LoveQuizSummary,
} from "../../../../shared/love.ts";
import * as api from "../../api.ts";
import { ApiError } from "../../api.ts";
import { Icon } from "../Icon";
import { LoveCard } from "./common";

type Props = {
  /** GET /api/love/space 里的默契测试摘要：current 是「最新一轮」（open / done 都算）。 */
  summary: LoveQuizSummary;
  /** 开始 / 提交接口返回最新的 summary，直接写回页面状态，避免多拉一次 space。 */
  onSummaryChange: (next: LoveQuizSummary) => void;
  /** 状态过期（409 / 双方都已交卷）时重新拉 space 对齐。 */
  onRefresh: () => void;
  onNotice: (text: string) => void;
};

type QuizItem = {
  id: string;
  text: string;
  options: readonly LoveQuizOption[];
};

/** 历史里的日期：和打卡 / 金币同一套北京时间自然日。 */
function historyDay(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  return loveDayKey(timestamp).replace(/-/g, ".");
}

function HistoryList({ entries }: { entries: LoveQuizHistoryEntry[] }) {
  if (entries.length === 0) {
    return <p className="love-note">{LOVE_QUIZ_NO_HISTORY}</p>;
  }
  return (
    <ul className="love-quiz-history">
      {entries.map((entry) => (
        <li
          className="love-quiz-history-item"
          key={entry.id}
          data-testid="love-quiz-history-item"
        >
          <span className="love-quiz-history-index">第 {entry.index} 轮</span>
          <b>{entry.score} 分</b>
          <span className="love-quiz-history-tier">{entry.tierTitle}</span>
          <small>
            {entry.matched}/{entry.total} 题 · {historyDay(entry.finishedAt)}
          </small>
        </li>
      ))}
    </ul>
  );
}

/**
 * 情侣默契测试：一次一题、提交前可回改、提交后不可改。
 *
 * 状态全部由 space.quiz 驱动（最新一轮 open / done 都算 current）：
 * - current === null：介绍 + 历史；
 * - open + 我未交：答题；
 * - open + 我已交：等待态（只显示我自己选过的答案，对方答案服务端不会下发）；
 * - done：默契分 + 档位 + 逐题比对 + 再来一轮。
 */
export function QuizTab({ summary, onSummaryChange, onRefresh, onNotice }: Props) {
  const round = summary.current;
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, LoveQuizOptionId>>({});
  const [busy, setBusy] = useState<"start" | "submit" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 换了一轮（开始新的一轮 / 切进页面拿到最新一轮）就把答题进度重置。
  const roundKey = round?.id ?? "";
  useEffect(() => {
    setIndex(0);
    setAnswers({});
    setError(null);
  }, [roundKey]);

  // 我交完、对方也交完，但服务端还没把 status 翻成 done 的瞬间：自动重拉一次。
  // （正常时序是提交接口直接返回 done，这里只是兜底，避免停在等待态。）
  const waitingStale =
    round?.status === "open" && round.mySubmitted && round.partnerSubmitted;
  useEffect(() => {
    if (!waitingStale) return;
    const timer = window.setTimeout(() => onRefresh(), 800);
    return () => window.clearTimeout(timer);
  }, [waitingStale, onRefresh]);

  const items: QuizItem[] = (round?.questionIds ?? []).map((questionId) => {
    const question = loveQuizQuestion(questionId);
    return {
      id: questionId,
      text: question?.text ?? "这道题暂时看不到了",
      options: question?.options ?? [],
    };
  });

  const start = async () => {
    if (busy) return;
    setBusy("start");
    setError(null);
    try {
      const next = await api.startLoveQuiz();
      onSummaryChange(next);
    } catch (err) {
      // 409 = 上一轮还没结束：把页面拉回最新状态，展示等待 / 结果，而不是报错卡住。
      if (err instanceof ApiError && err.status === 409) {
        onNotice(err.message);
        onRefresh();
      } else {
        setError(err instanceof Error ? err.message : "开始这一轮失败");
      }
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    if (!round || busy) return;
    const missingIndex = items.findIndex((item) => !answers[item.id]);
    if (missingIndex >= 0) {
      setIndex(missingIndex);
      setError("还有题目没有回答");
      return;
    }
    setBusy("submit");
    setError(null);
    try {
      const payload: LoveQuizAnswer[] = items.map((item) => ({
        questionId: item.id,
        optionId: answers[item.id],
      }));
      const next = await api.submitLoveQuizAnswers(round.id, payload);
      onSummaryChange(next);
      const score = next.current?.result?.score;
      onNotice(
        score === undefined ? "答案已提交" : `你们的默契分出来了：${score} 分`,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        onNotice(err.message);
        onRefresh();
      } else {
        setError(err instanceof Error ? err.message : "提交答案失败");
      }
    } finally {
      setBusy(null);
    }
  };

  const historyCard = (
    <LoveCard title={LOVE_QUIZ_HISTORY_TITLE} icon="clock">
      <HistoryList entries={summary.history} />
    </LoveCard>
  );

  if (!round) {
    return (
      <div className="love-tab-body">
        <div className="love-quiz-stack">
          <LoveCard
            title={LOVE_QUIZ_TITLE}
            hint={`每轮 ${LOVE_QUIZ_ROUND_SIZE} 题 · 两个人分开答`}
            icon="quiz"
            testId="love-quiz-intro"
          >
            <p className="love-quiz-intro-text">{LOVE_QUIZ_INTRO}</p>
            <div className="love-quiz-actions">
              <button
                className="primary-btn"
                type="button"
                data-testid="love-quiz-start"
                disabled={busy === "start"}
                onClick={() => void start()}
              >
                <Icon name="spark" size={16} />
                {busy === "start" ? "正在开始…" : LOVE_QUIZ_START}
              </button>
            </div>
            {error ? <p className="love-error-inline">{error}</p> : null}
          </LoveCard>
          {historyCard}
        </div>
      </div>
    );
  }

  if (round.status === "done") {
    const result = round.result;
    if (!result) {
      return (
        <div className="love-tab-body">
          <div className="love-quiz-stack">
            <LoveCard title={LOVE_QUIZ_FINISHED} icon="quiz">
              <p className="love-note">结果正在同步，稍等一下。</p>
              <div className="love-quiz-actions">
                <button className="ghost-btn" type="button" onClick={onRefresh}>
                  <Icon name="refresh" size={15} />
                  刷新结果
                </button>
              </div>
            </LoveCard>
            {historyCard}
          </div>
        </div>
      );
    }
    return (
      <div className="love-tab-body">
        <div className="love-quiz-stack">
          <LoveCard
            title={LOVE_QUIZ_RESULT_LEAD}
            hint={`第 ${round.index} 轮 · 双方都已经答完`}
            icon="spark"
            testId="love-quiz-result"
          >
            <div className="love-quiz-score-wrap">
              <span className="love-quiz-score" data-testid="love-quiz-score">
                {result.score}
              </span>
              <span className="love-quiz-score-unit">分</span>
            </div>
            <div className="love-quiz-tier" data-testid="love-quiz-tier">
              <b>
                {result.tierEmoji} {result.tierTitle}
              </b>
              <small>{result.tierSubtitle}</small>
            </div>
            <p className="love-note">
              你们有 {result.matched} / {result.total} 道题的答案想到一块了。
            </p>

            <div className="love-quiz-details">
              {result.details.map((detail, position) => {
                const question = loveQuizQuestion(detail.questionId);
                return (
                  <div
                    className={`love-quiz-detail${
                      detail.matched ? " matched" : ""
                    }`}
                    key={detail.questionId}
                    data-testid="love-quiz-detail"
                    data-matched={detail.matched ? "true" : "false"}
                  >
                    <div className="love-quiz-detail-head">
                      <span className="love-quiz-detail-index">
                        {position + 1}
                      </span>
                      <p>{question?.text ?? "这道题暂时看不到了"}</p>
                      <b className="love-quiz-detail-mark">
                        {detail.matched ? (
                          <>
                            <Icon name="check" size={13} />
                            {LOVE_QUIZ_MATCHED}
                          </>
                        ) : (
                          LOVE_QUIZ_DIFFERENT
                        )}
                      </b>
                    </div>
                    {detail.matched ? (
                      <p className="love-quiz-detail-same">
                        {loveQuizOptionLabel(detail.questionId, detail.mine)}
                      </p>
                    ) : (
                      <p className="love-quiz-detail-pair">
                        <span>
                          我：{loveQuizOptionLabel(detail.questionId, detail.mine)}
                        </span>
                        <span>
                          TA：
                          {loveQuizOptionLabel(detail.questionId, detail.partner)}
                        </span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="love-quiz-actions">
              <button
                className="primary-btn"
                type="button"
                data-testid="love-quiz-again"
                disabled={busy === "start"}
                onClick={() => void start()}
              >
                <Icon name="refresh" size={16} />
                {busy === "start" ? "正在开始…" : LOVE_QUIZ_AGAIN}
              </button>
            </div>
            {error ? <p className="love-error-inline">{error}</p> : null}
          </LoveCard>
          {historyCard}
        </div>
      </div>
    );
  }

  // 我还没交：一次一题。
  if (!round.mySubmitted) {
    const item = items[index];
    const answeredCount = items.filter((entry) => answers[entry.id]).length;
    const isLast = index >= items.length - 1;
    return (
      <div className="love-tab-body">
        <div className="love-quiz-stack">
          <LoveCard
            title="一次一题"
            hint="两个人都答完才会出默契分"
            icon="quiz"
            testId="love-quiz-answering"
          >
            {/* 进度文案和进度条放同一行：data-testid 挂在带文字的节点上，
                验收脚本读 innerText 能直接拿到「第 i / N 题」。 */}
            <div className="love-quiz-progress-row">
              <span
                className="love-quiz-progress-text"
                data-testid="love-quiz-progress"
              >
                第 {index + 1} / {items.length} 题
              </span>
              <span className="love-quiz-progress" aria-hidden="true">
                <span
                  style={{
                    width: `${items.length > 0 ? ((index + 1) / items.length) * 100 : 0}%`,
                  }}
                />
              </span>
            </div>
            <h3 className="love-quiz-question" data-testid="love-quiz-question">
              {item?.text ?? "这一轮暂时没有题目"}
            </h3>
            <div className="love-quiz-options" role="group" aria-label="选项">
              {(item?.options ?? []).map((option) => {
                const selected = item ? answers[item.id] === option.id : false;
                return (
                  <button
                    key={option.id}
                    type="button"
                    className={`love-quiz-option${selected ? " selected" : ""}`}
                    aria-pressed={selected}
                    data-testid="love-quiz-option"
                    data-option-id={option.id}
                    onClick={() => {
                      if (!item) return;
                      setAnswers((previous) => ({
                        ...previous,
                        [item.id]: option.id,
                      }));
                    }}
                  >
                    <span className="love-quiz-option-letter">
                      {option.id.toUpperCase()}
                    </span>
                    {option.label}
                  </button>
                );
              })}
            </div>
            <div className="love-quiz-nav">
              <button
                className="ghost-btn"
                type="button"
                data-testid="love-quiz-prev"
                disabled={index === 0}
                onClick={() => setIndex((value) => Math.max(0, value - 1))}
              >
                <Icon name="chevronLeft" size={15} />
                上一题
              </button>
              <span className="love-quiz-answered">
                已答 {answeredCount} / {items.length}
              </span>
              {isLast ? (
                <button
                  className="primary-btn"
                  type="button"
                  data-testid="love-quiz-submit"
                  disabled={busy === "submit"}
                  onClick={() => void submit()}
                >
                  {busy === "submit" ? "提交中…" : LOVE_QUIZ_SUBMIT}
                </button>
              ) : (
                <button
                  className="primary-btn"
                  type="button"
                  data-testid="love-quiz-next"
                  onClick={() =>
                    setIndex((value) => Math.min(items.length - 1, value + 1))
                  }
                >
                  下一题
                  <Icon name="chevronRight" size={15} />
                </button>
              )}
            </div>
            {error ? <p className="love-error-inline">{error}</p> : null}
            <p className="love-note">提交前都可以回改；提交之后就不能改了。</p>
          </LoveCard>
          {historyCard}
        </div>
      </div>
    );
  }

  // 我已提交、对方还没交：只显示等待态和我自己的答案（对方答案绝不下发）。
  return (
    <div className="love-tab-body">
      <div className="love-quiz-stack">
        <LoveCard
          title={LOVE_QUIZ_WAITING}
          hint={`第 ${round.index} 轮`}
          icon="heart"
          testId="love-quiz-waiting"
        >
          <p className="love-quiz-waiting-body">{LOVE_QUIZ_WAITING_BODY}</p>
          <div className="love-quiz-waiting-pulse" aria-hidden="true">
            <span />
            {LOVE_QUIZ_PARTNER_ANSWERING}
          </div>
          <div className="love-quiz-my-answers">
            {items.map((item, position) => (
              <div className="love-quiz-my-answer" key={item.id}>
                <span>
                  {position + 1}. {item.text}
                </span>
                <b>
                  {loveQuizOptionLabel(
                    item.id,
                    round.myAnswers.find(
                      (answer) => answer.questionId === item.id,
                    )?.optionId,
                  )}
                </b>
              </div>
            ))}
          </div>
          <p className="love-note">TA 提交后这一页会自动刷新，不用守着。</p>
        </LoveCard>
        {historyCard}
      </div>
    </div>
  );
}
