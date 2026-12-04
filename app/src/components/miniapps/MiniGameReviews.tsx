import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api.ts";
import { formatRelative } from "../../utils.ts";
import {
  MINI_GAME_REVIEW_MAX_COMMENT,
  MINI_GAME_REVIEW_PAGE_LIMIT,
  miniGameReviewStarsLabel,
  type MiniGameDefinition,
  type MiniGameRatingSummary,
  type MiniGameRecommendations,
  type MiniGameReview,
  type MiniGameReviewPrompt,
} from "../../../../shared/miniapps.ts";
import { Modal } from "../Modal.tsx";
import "./reviews.css";

/* ---------- 星级 ---------- */

/** 只读星级：实心 / 空心，支持半档展示（4.6 显示成 4.6 分文案）。 */
export function StarRow({
  stars,
  size = 14,
}: {
  stars: number;
  size?: number;
}) {
  const rounded = Math.round(stars * 2) / 2; // 支持半星
  return (
    <span className="mr-stars" aria-label={`${stars} 星`} role="img">
      {[1, 2, 3, 4, 5].map((index) => {
        const filled = rounded >= index;
        const half = !filled && rounded >= index - 0.5;
        return (
          <span
            key={index}
            className={`mr-star${filled ? " full" : half ? " half" : ""}`}
            style={{ width: size, height: size }}
          >
            ★
          </span>
        );
      })}
    </span>
  );
}

/** 可交互五星打分：悬停预选 + 点击确认。 */
function StarPicker({
  value,
  onChange,
}: {
  value: number;
  onChange: (stars: number) => void;
}) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <div
      className="mr-star-picker"
      role="radiogroup"
      aria-label="给这款游戏打几星"
      onMouseLeave={() => setHover(0)}
    >
      {[1, 2, 3, 4, 5].map((index) => (
        <button
          key={index}
          type="button"
          role="radio"
          aria-checked={value === index}
          aria-label={`${index} 星`}
          className={`mr-star-pick${shown >= index ? " on" : ""}`}
          onMouseEnter={() => setHover(index)}
          onFocus={() => setHover(index)}
          onBlur={() => setHover(0)}
          onClick={() => onChange(index)}
        >
          ★
        </button>
      ))}
      <span className="mr-star-pick-label">
        {shown > 0 ? miniGameReviewStarsLabel(shown) : "点星星打分"}
      </span>
    </div>
  );
}

/* ---------- 评价人头像（MiniGamePlayer 只有色值 + 可选图片） ---------- */

function ReviewerDot({
  name,
  color,
  url,
  size = 30,
}: {
  name: string;
  color: string;
  url?: string;
  size?: number;
}) {
  if (url) {
    return (
      <img
        className="mr-reviewer"
        src={url}
        alt={name}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="mr-reviewer"
      style={{ width: size, height: size, background: color }}
      aria-hidden="true"
    >
      {name.slice(0, 1)}
    </span>
  );
}

/* ---------- 写 / 改评价弹窗 ---------- */

/**
 * 统一的评价弹窗：玩完自动邀请（reason 有值）和手动「写评价」入口共用。
 * 星级必填、文字可选；同一个人对同一款游戏只保留一条，再次提交即更新。
 */
export function MiniGameReviewComposer({
  open,
  game,
  prompt,
  headline,
  onClose,
  onSubmitted,
  onNotice,
}: {
  open: boolean;
  game: MiniGameDefinition;
  /** 自动邀请时的上下文（含我上次写的那条，用于预填）；手动入口传 null。 */
  prompt: MiniGameReviewPrompt | null;
  /** 弹窗副标题；不传就按 prompt 推导。 */
  headline?: string;
  onClose: () => void;
  onSubmitted: (summary: MiniGameRatingSummary) => void;
  onNotice: (message: string) => void;
}) {
  const myReview = prompt?.myReview ?? null;
  const [stars, setStars] = useState(myReview?.stars ?? 0);
  const [comment, setComment] = useState(myReview?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 每次打开都按「我上次写的评价」重置，避免残留上一款游戏的草稿。
  useEffect(() => {
    if (!open) return;
    setStars(myReview?.stars ?? 0);
    setComment(myReview?.comment ?? "");
    setError(null);
  }, [open, myReview?.stars, myReview?.comment]);

  const reasonText = useMemo(() => {
    if (headline) return headline;
    if (!prompt) return "说说你的真实感受，帮助其他玩家挑游戏";
    if (prompt.reason === "streak") {
      return `你连着玩了 ${prompt.streak} 局${game.name}，看来是上头了——给个评分？`;
    }
    return `你已经在${game.name}玩了 ${prompt.plays} 局，够熟悉了——给个评分？`;
  }, [headline, prompt, game.name]);

  const submit = async () => {
    if (busy) return;
    if (stars < 1) {
      setError("先点一下星星打个分");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.submitMiniGameReview(
        game.id,
        stars,
        comment.trim(),
      );
      onNotice(
        myReview ? `已更新${game.name}的评价` : `感谢推荐！${game.name}评价已发布`,
      );
      onSubmitted(result.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败，稍后再试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={myReview ? `更新${game.name}的评价` : `推荐${game.name}`}
      subtitle={reasonText}
      onClose={busy ? () => undefined : onClose}
      width="sm"
      footer={
        <div className="mr-composer-actions">
          <button
            type="button"
            className="ghost-btn"
            onClick={onClose}
            disabled={busy}
          >
            {prompt ? "下次再说" : "取消"}
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={() => void submit()}
            disabled={busy || stars < 1}
            data-testid="mini-review-submit"
          >
            {busy ? "发布中…" : myReview ? "更新评价" : "发布评价"}
          </button>
        </div>
      }
    >
      <div className="mr-composer">
        {prompt ? (
          <p className="mr-composer-plays">
            已累计 {prompt.plays} 局 · 连玩 {prompt.streak} 局
          </p>
        ) : null}
        <StarPicker value={stars} onChange={setStars} />
        <textarea
          className="mr-comment-input"
          value={comment}
          maxLength={MINI_GAME_REVIEW_MAX_COMMENT}
          placeholder="（可选）哪里好玩、适合和谁一起玩…大家都能看到这条推荐"
          rows={3}
          onChange={(event) => setComment(event.target.value)}
          data-testid="mini-review-comment"
        />
        <div className="mr-comment-meta">
          <span>{comment.trim().length}/{MINI_GAME_REVIEW_MAX_COMMENT}</span>
          <span>全站玩家可见 · 可随时修改</span>
        </div>
        {error ? <p className="form-error">{error}</p> : null}
      </div>
    </Modal>
  );
}

/* ---------- 游戏页侧栏：口碑面板 ---------- */

/** 侧栏「玩家口碑」：评分聚合 + 评价列表 + 写评价入口。 */
export function MiniGameReviewsPanel({
  game,
  summary,
  refreshKey,
  meId,
  onWriteReview,
}: {
  game: MiniGameDefinition;
  /** 目录聚合（overview.ratings），面板用它先渲染骨架再拿明细。 */
  summary: MiniGameRatingSummary | null;
  refreshKey: number;
  meId: string;
  /** 点「写评价 / 改评价」；带上我已有的那条，弹窗用它预填。 */
  onWriteReview: (mine: MiniGameReview | null) => void;
}) {
  const [detail, setDetail] = useState<{
    reviews: MiniGameReview[];
    mine: MiniGameReview | null;
  } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const tokenRef = useRef(0);

  const load = useCallback(async () => {
    const token = ++tokenRef.current;
    try {
      const data = await api.fetchMiniGameReviewOverview(game.id);
      if (tokenRef.current !== token) return;
      setDetail({ reviews: data.reviews, mine: data.mine });
    } catch {
      // 口碑明细失败不影响玩游戏，聚合数据仍然显示。
    }
  }, [game.id]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const reviews = detail?.reviews ?? [];
  const visible = expanded ? reviews : reviews.slice(0, 3);
  const count = summary?.count ?? 0;
  const average = summary?.average ?? 0;
  const hasSummary = count > 0;

  return (
    <section className="mini-reviews-card" data-testid="mini-game-reviews">
      <header>
        <span className="mini-heat-icon" aria-hidden="true">
          <StarRow stars={hasSummary ? average : 5} size={12} />
        </span>
        <div>
          <b>玩家口碑</b>
          <small>
            {hasSummary
              ? `${average.toFixed(1)} 分 · ${count} 人评价`
              : "还没有人评价，你来当第一个"}
          </small>
        </div>
        <button
          type="button"
          className="ghost-btn small"
          onClick={() => onWriteReview(detail?.mine ?? null)}
          data-testid="mini-review-open"
        >
          {detail?.mine ? "改评价" : "写评价"}
        </button>
      </header>

      {hasSummary ? (
        <div className="mr-dist">
          {[5, 4, 3, 2, 1].map((stars) => {
            const value = summary?.distribution[stars - 1] ?? 0;
            const ratio = count > 0 ? value / count : 0;
            return (
              <div key={stars} className="mr-dist-row">
                <span className="mr-dist-star">{stars}★</span>
                <span className="mr-dist-bar">
                  <i style={{ width: `${Math.round(ratio * 100)}%` }} />
                </span>
                <span className="mr-dist-count">{value}</span>
              </div>
            );
          })}
        </div>
      ) : null}

      {visible.length > 0 ? (
        <ul className="mr-list">
          {visible.map((review) => (
            <li
              key={review.id}
              className={`mr-item${review.mine ? " mine" : ""}`}
            >
              <ReviewerDot
                name={review.user.name}
                color={review.user.avatarColor}
                url={review.user.avatarUrl}
              />
              <div className="mr-item-main">
                <div className="mr-item-head">
                  <b>
                    {review.user.name}
                    {review.user.id === meId ? "（我）" : ""}
                  </b>
                  <StarRow stars={review.stars} size={11} />
                  <time>{formatRelative(review.updatedAt)}</time>
                </div>
                {review.comment ? <p>{review.comment}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mr-empty">
          玩过几局之后写下感受，会出现在所有人的「大家在推荐」里。
        </p>
      )}

      {reviews.length > 3 ? (
        <button
          type="button"
          className="ghost-btn small mr-more"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? "收起"
            : `展开全部 ${Math.min(reviews.length, MINI_GAME_REVIEW_PAGE_LIMIT)} 条`}
        </button>
      ) : null}
    </section>
  );
}

/* ---------- 大厅「大家在推荐」流 ---------- */

/** 全站推荐流：高星评价 + 对应游戏，所有人可见。 */
export function MiniGameRecommendStrip({
  refreshKey,
  onOpenGame,
}: {
  refreshKey: number;
  onOpenGame: (gameId: MiniGameDefinition["id"]) => void;
}) {
  const [data, setData] = useState<MiniGameRecommendations | null>(null);
  const [failed, setFailed] = useState(false);
  const tokenRef = useRef(0);

  const load = useCallback(async () => {
    const token = ++tokenRef.current;
    try {
      const result = await api.fetchMiniGameRecommendations(6);
      if (tokenRef.current !== token) return;
      setData(result);
      setFailed(false);
    } catch {
      if (tokenRef.current !== token) return;
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (failed) return null;
  if (!data || data.items.length === 0) return null;

  return (
    <section
      className="mini-recommend"
      data-testid="miniapps-recommend"
      aria-label="大家在推荐"
    >
      <header className="mini-section-head">
        <div>
          <h3>大家在推荐</h3>
          <span>
            全站玩家打分选出来的 · 已有 {data.totalReviews} 条真实评价
          </span>
        </div>
        <span>玩完一局就能推荐你喜欢的游戏</span>
      </header>
      <div className="mini-recommend-row">
        {data.items.map((item) => (
          <article
            key={item.game.id}
            className="mini-recommend-card"
            data-testid={`mini-recommend-${item.game.id}`}
          >
            <button
              type="button"
              className="mini-recommend-head"
              onClick={() => onOpenGame(item.game.id)}
            >
              <b>{item.game.name}</b>
              <StarRow stars={item.summary.average} size={12} />
              <em>{item.summary.average.toFixed(1)}</em>
              <small>{item.summary.count} 人评价</small>
            </button>
            {item.topReview ? (
              <blockquote>
                <p>{item.topReview.comment || miniGameReviewStarsLabel(item.topReview.stars)}</p>
                <footer>
                  <ReviewerDot
                    name={item.topReview.user.name}
                    color={item.topReview.user.avatarColor}
                    url={item.topReview.user.avatarUrl}
                    size={20}
                  />
                  <span>{item.topReview.user.name}</span>
                  <time>{formatRelative(item.topReview.updatedAt)}</time>
                </footer>
              </blockquote>
            ) : null}
            <button
              type="button"
              className="mini-recommend-play"
              onClick={() => onOpenGame(item.game.id)}
            >
              去玩
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
