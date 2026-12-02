import { useEffect, useRef, useState } from "react";
import { fetchMomentAsset } from "../api.ts";
import type { Moment, MomentComment, User } from "../types.ts";
import { formatRelative } from "../utils.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { MomentMusicCard } from "./MomentMusicCard";

type Props = {
  moment: Moment;
  me: User;
  onLike: (moment: Moment) => void;
  /** 返回 false 时保留输入内容和回复对象，方便用户重试。 */
  onComment: (
    moment: Moment,
    content: string,
    replyToCommentId?: string,
  ) => Promise<boolean>;
  onDeleteMoment: (moment: Moment) => void;
  onDeleteComment: (moment: Moment, commentId: string) => void;
  onReportMoment: (moment: Moment) => void;
  onReportComment: (moment: Moment, comment: MomentComment) => void;
  onOpenImage: (url: string, origin?: DOMRect) => void;
  onNotice: (text: string) => void;
};

/**
 * 朋友圈媒体需要带登录态请求，img/video 标签带不了 Bearer token。
 * 和自定义表情一样，用模块级 objectURL 缓存，滚动回来不用重复下载。
 */
const ASSET_URLS = new Map<string, string>();
const ASSET_LOADS = new Map<string, Promise<string>>();

function loadMomentAsset(url: string): Promise<string> {
  const cached = ASSET_URLS.get(url);
  if (cached) return Promise.resolve(cached);
  const pending = ASSET_LOADS.get(url);
  if (pending) return pending;
  const task = fetchMomentAsset(url)
    .then((blob) => {
      const objectUrl = URL.createObjectURL(blob);
      ASSET_URLS.set(url, objectUrl);
      return objectUrl;
    })
    .finally(() => {
      ASSET_LOADS.delete(url);
    });
  ASSET_LOADS.set(url, task);
  return task;
}

function useMomentAsset(url: string | undefined): {
  src: string | null;
  failed: boolean;
} {
  const [src, setSrc] = useState<string | null>(
    () => (url ? ASSET_URLS.get(url) ?? null : null),
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!url) {
      setSrc(null);
      return;
    }
    const cached = ASSET_URLS.get(url);
    if (cached) {
      setSrc(cached);
      return;
    }
    let alive = true;
    setFailed(false);
    setSrc(null);
    loadMomentAsset(url)
      .then((next) => {
        if (alive) setSrc(next);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [url]);

  return { src, failed };
}

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "";
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function MomentPhoto({
  url,
  single,
  onOpen,
}: {
  url: string;
  single: boolean;
  onOpen: (url: string, origin?: DOMRect) => void;
}) {
  const { src, failed } = useMomentAsset(url);
  return (
    <button
      type="button"
      className={`moment-photo${single ? " single" : ""}`}
      onClick={(event) =>
        src && onOpen(src, event.currentTarget.getBoundingClientRect())
      }
      disabled={!src}
      aria-label="查看大图"
    >
      {src ? (
        <img src={src} alt="动态图片" loading="lazy" />
      ) : failed ? (
        <span className="moment-photo-fallback">
          <Icon name="image" size={18} />
          图片失效
        </span>
      ) : (
        <span className="moment-photo-loading">
          <i />
        </span>
      )}
    </button>
  );
}

function MomentVideo({
  url,
  posterUrl,
  duration,
}: {
  url: string;
  posterUrl?: string;
  duration?: number;
}) {
  const { src, failed } = useMomentAsset(url);
  const poster = useMomentAsset(posterUrl);
  return (
    <div className="moment-video">
      {src ? (
        <video
          src={src}
          poster={poster.src ?? undefined}
          controls
          playsInline
          preload="metadata"
        />
      ) : failed ? (
        <div className="moment-video-fallback">
          <Icon name="video" size={18} />
          视频失效
        </div>
      ) : (
        <div className="moment-video-loading">
          <i />
        </div>
      )}
      {duration ? (
        <span className="moment-video-duration">{formatDuration(duration)}</span>
      ) : null}
    </div>
  );
}

function LinkThumb({ url }: { url: string }) {
  const { src, failed } = useMomentAsset(url);
  if (failed) return null;
  return (
    <span
      className={`moment-link-thumb${src ? "" : " loading"}`}
      aria-hidden="true"
    >
      {src ? <img src={src} alt="" /> : <i />}
    </span>
  );
}

/** 审核中心用的媒体缩略图（不触发播放）。 */
export function MomentMediaThumbs({
  moment,
  size = 56,
  limit = 4,
}: {
  moment: Moment;
  size?: number;
  limit?: number;
}) {
  const items = moment.media.slice(0, limit);
  if (!items.length && !moment.link?.thumbUrl) return null;
  return (
    <div className="moment-thumbs">
      {items.map((media) => (
        <MomentThumb
          key={media.id}
          url={media.kind === "video" ? media.posterUrl : media.url}
          kind={media.kind}
          size={size}
        />
      ))}
      {!items.length && moment.link?.thumbUrl ? (
        <MomentThumb url={moment.link.thumbUrl} kind="image" size={size} />
      ) : null}
      {moment.media.length > limit ? (
        <span className="moment-thumb-more" style={{ width: size, height: size }}>
          +{moment.media.length - limit}
        </span>
      ) : null}
    </div>
  );
}

function MomentThumb({
  url,
  kind,
  size,
}: {
  url?: string;
  kind: "image" | "video";
  size: number;
}) {
  const { src } = useMomentAsset(url);
  return (
    <span
      className="moment-thumb"
      style={{ width: size, height: size }}
      title={kind === "video" ? "视频" : "图片"}
    >
      {src ? <img src={src} alt="" /> : <i />}
      {kind === "video" ? (
        <span className="moment-thumb-play">
          <Icon name="play" size={12} />
        </span>
      ) : null}
    </span>
  );
}

function likedNames(moment: Moment, me: User): string {
  const names = moment.likedBy.map((user) => (user.id === me.id ? "我" : user.name));
  if (names.length <= 8) return names.join("、");
  return `${names.slice(0, 8).join("、")} 等 ${names.length} 人`;
}

export function MomentCard({
  moment,
  me,
  onLike,
  onComment,
  onDeleteMoment,
  onDeleteComment,
  onReportMoment,
  onReportComment,
  onOpenImage,
  onNotice,
}: Props) {
  const [commenting, setCommenting] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<MomentComment | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isMine = moment.author.id === me.id;
  const liked = moment.likedBy.some((user) => user.id === me.id);
  const mediaCount = moment.media.length;
  const lines = moment.content ? moment.content.split("\n") : [];
  /** 名字统一用「我」替代自己，回复对象的名字也走这里。 */
  const nameOf = (user: User) => (user.id === me.id ? "我" : user.name);
  const startReply = (comment: MomentComment) => {
    setCommenting(true);
    setReplyTo(comment);
  };

  useEffect(() => {
    if (commenting) inputRef.current?.focus();
  }, [commenting, replyTo]);

  // 正在回复的那条评论被别人删了：清掉回复对象，但保留已经打好的草稿。
  useEffect(() => {
    if (!replyTo) return;
    if (!moment.comments.some((comment) => comment.id === replyTo.id)) {
      setReplyTo(null);
    }
  }, [moment.comments, replyTo]);

  const submitComment = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const ok = await onComment(moment, text, replyTo?.id);
      if (ok) {
        setDraft("");
        setCommenting(false);
        setReplyTo(null);
      }
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "评论失败");
    } finally {
      setSending(false);
    }
  };

  const visibilityLabel = moment.isPublic
    ? "公开到广场"
    : moment.visibility === "include"
      ? `部分好友可见${moment.audienceCount ? ` · ${moment.audienceCount} 人` : ""}`
      : moment.visibility === "exclude"
        ? `不给 ${moment.audienceCount ?? 0} 人看`
        : null;

  return (
    <article className="moment-card" data-moment-id={moment.id}>
      <Avatar user={moment.author} size={44} viewable />
      <div className="moment-main">
        <header className="moment-head">
          <div className="moment-head-meta">
            <span className="moment-author">
              {isMine ? "我" : moment.author.name}
            </span>
            <time
              className="moment-time"
              dateTime={new Date(moment.createdAt).toISOString()}
            >
              {formatRelative(moment.createdAt)}
            </time>
            {moment.isPublic ? (
              <span
                className="moment-visibility public"
                title="公开到广场：所有注册用户可见"
              >
                <Icon name="globe" size={10} />
                {isMine ? "公开到广场" : "公开"}
              </span>
            ) : isMine && visibilityLabel ? (
              <span className="moment-visibility" title="这条动态的可见范围">
                <Icon name="lock" size={10} />
                {visibilityLabel}
              </span>
            ) : null}
          </div>
          {isMine && (
            <button
              className="moment-delete"
              onClick={() => onDeleteMoment(moment)}
              title="删除这条动态"
              aria-label="删除这条动态"
            >
              <Icon name="trash" size={14} />
            </button>
          )}
        </header>

        {moment.status !== "published" ? (
          <div className={`moment-status ${moment.status}`}>
            <Icon name={moment.status === "pending" ? "clock" : "shield"} size={14} />
            <span>
              {moment.status === "pending"
                ? "审核中 · 通过后好友可见"
                : `未通过审核${moment.reviewReason ? `：${moment.reviewReason}` : ""}`}
            </span>
          </div>
        ) : null}

        {moment.content && (
          <p className="moment-text">
            {lines.map((line, index) => (
              <span key={index}>
                {line}
                {index < lines.length - 1 && <br />}
              </span>
            ))}
          </p>
        )}

        {moment.music && <MomentMusicCard music={moment.music} />}

        {mediaCount > 0 && (
          <div
            className={`moment-images count-${Math.min(mediaCount, 5)}${
              moment.media[0]?.kind === "video" ? " has-video" : ""
            }`}
            data-count={mediaCount}
          >
            {moment.media.map((media) =>
              media.kind === "video" ? (
                <MomentVideo
                  key={media.id}
                  url={media.url}
                  posterUrl={media.posterUrl}
                  duration={media.duration}
                />
              ) : (
                <MomentPhoto
                  key={media.id}
                  url={media.url}
                  single={mediaCount === 1}
                  onOpen={onOpenImage}
                />
              ),
            )}
          </div>
        )}

        {moment.link && (
          <a
            className="moment-link"
            href={moment.link.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {moment.link.thumbUrl ? <LinkThumb url={moment.link.thumbUrl} /> : null}
            <span className="moment-link-body">
              <b>{moment.link.title}</b>
              {moment.link.description ? <span>{moment.link.description}</span> : null}
              <small>{moment.link.site}</small>
            </span>
          </a>
        )}

        {moment.location && (
          <div className="moment-location">
            <Icon name="mapPin" size={12} />
            {moment.location}
          </div>
        )}

        <div className="moment-actions">
          {moment.status === "published" ? (
            <>
              <button
                className={`moment-action moment-like${liked ? " liked" : ""}`}
                onClick={() => onLike(moment)}
                aria-pressed={liked}
                title={liked ? "取消赞" : "赞"}
              >
                <Icon name={liked ? "heartFilled" : "heart"} size={16} />
                {liked ? "已赞" : "赞"}
              </button>
              <button
                className={`moment-action${commenting ? " active" : ""}`}
                onClick={() => {
                  setCommenting((previous) => !previous);
                  setReplyTo(null);
                }}
                aria-expanded={commenting}
              >
                <Icon name="message" size={16} />
                评论
              </button>
            </>
          ) : null}
          {!isMine ? (
            <button
              className="moment-action moment-report"
              onClick={() => onReportMoment(moment)}
              title="举报这条动态"
            >
              <Icon name="flag" size={14} />
              举报
            </button>
          ) : null}
        </div>

        {(moment.likedBy.length > 0 || moment.comments.length > 0) && (
          <div className="moment-social">
            {moment.likedBy.length > 0 && (
              <div className="moment-likes">
                <Icon name="heartFilled" size={13} />
                <span>{likedNames(moment, me)}</span>
              </div>
            )}
            {moment.comments.length > 0 && (
              <div className="moment-comments">
                {moment.comments.map((comment) => (
                  <div
                    className={`moment-comment${replyTo?.id === comment.id ? " replying" : ""}`}
                    key={comment.id}
                  >
                    <span
                      className="moment-comment-text"
                      onClick={() => {
                        // 正在拖选文字复制时不触发回复。
                        if (window.getSelection()?.toString().trim()) return;
                        startReply(comment);
                      }}
                    >
                      <b>{nameOf(comment.author)}</b>
                      {comment.replyTo ? (
                        <>
                          <span className="moment-comment-reply-label">
                            {" 回复 "}
                          </span>
                          <b>{nameOf(comment.replyTo.author)}</b>
                        </>
                      ) : null}
                      <span className="moment-comment-sep">：</span>
                      {comment.content}
                    </span>
                    <button
                      className="moment-comment-reply"
                      onClick={() => startReply(comment)}
                      aria-label={`回复 ${nameOf(comment.author)} 的评论`}
                      title="回复这条评论"
                    >
                      回复
                    </button>
                    {comment.author.id !== me.id ? (
                      <button
                        className="moment-comment-report"
                        onClick={() => onReportComment(moment, comment)}
                        aria-label="举报评论"
                        title="举报评论"
                      >
                        <Icon name="flag" size={11} />
                      </button>
                    ) : null}
                    {(comment.author.id === me.id || isMine) && (
                      <button
                        className="moment-comment-delete"
                        onClick={() => onDeleteComment(moment, comment.id)}
                        aria-label="删除评论"
                        title="删除评论"
                      >
                        <Icon name="close" size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {commenting && (
          <div className="moment-comment-form">
            {replyTo ? (
              <div className="moment-comment-replying">
                <span>
                  回复 <b>{nameOf(replyTo.author)}</b>
                </span>
                <button
                  className="moment-comment-reply-cancel"
                  onClick={() => setReplyTo(null)}
                  aria-label="取消回复"
                  title="取消回复"
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            ) : null}
            <input
              ref={inputRef}
              value={draft}
              maxLength={200}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void submitComment();
                }
                if (event.key === "Escape") {
                  setCommenting(false);
                  setReplyTo(null);
                }
              }}
              placeholder={
                replyTo
                  ? `回复 ${nameOf(replyTo.author)}：`
                  : `评论 ${isMine ? "这条动态" : moment.author.name}…`
              }
              aria-label="写评论"
            />
            <button
              className="moment-comment-send"
              onClick={() => void submitComment()}
              disabled={!draft.trim() || sending}
            >
              {sending ? "发送中" : "发送"}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
