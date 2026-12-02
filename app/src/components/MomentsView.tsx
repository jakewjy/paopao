import { useEffect, useRef, useState } from "react";
import type {
  AvatarUser,
  CoupleState,
  Moment,
  MomentComment,
  MomentFeedScope,
  MomentProfileRelation,
  MomentSettings,
  User,
} from "../types.ts";
import { useTiltGlare } from "../hooks/useTiltGlare.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { MomentCard } from "./MomentCard";
import { PhotoPreview } from "./PhotoPreview";

type Props = {
  me: User;
  couple: CoupleState;
  moments: Moment[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  momentSettings: MomentSettings;
  feedScope: MomentFeedScope;
  /** 非空时显示某个好友的个人朋友圈（点好友头像进入），不显示范围切换和发布入口。 */
  profileAuthor?: AvatarUser | null;
  profileRelation?: MomentProfileRelation;
  /** 返回按钮文案：从聊天/附近/朋友圈点进来时回到原处。 */
  backLabel?: string;
  moderationStats?: { pendingCount: number; reportCount: number } | null;
  onClose: () => void;
  onRefresh: () => void;
  onScopeChange: (scope: MomentFeedScope) => void;
  onOpenSettings: () => void;
  onOpenModeration: () => void;
  onLoadMore: () => void;
  onCompose: () => void;
  onLike: (moment: Moment) => void;
  onComment: (
    moment: Moment,
    content: string,
    replyToCommentId?: string,
  ) => Promise<boolean>;
  onDeleteMoment: (moment: Moment) => void;
  onDeleteComment: (moment: Moment, commentId: string) => void;
  onReportMoment: (moment: Moment) => void;
  onReportComment: (moment: Moment, comment: MomentComment) => void;
  onNotice: (text: string) => void;
};

function historyLabel(visibility: MomentSettings["visibility"]): string {
  switch (visibility) {
    case "3d":
      return "最近三天";
    case "1m":
      return "最近一个月";
    case "6m":
      return "最近半年";
    default:
      return "全部动态";
  }
}

function SkeletonCard() {
  return (
    <div className="moment-card moment-skeleton" aria-hidden="true">
      <span className="skeleton-avatar" />
      <div className="moment-main">
        <span className="skeleton-line short" />
        <span className="skeleton-line" />
        <span className="skeleton-line medium" />
      </div>
    </div>
  );
}

export function MomentsView({
  me,
  couple,
  moments,
  loading,
  loadingMore,
  hasMore,
  momentSettings,
  feedScope,
  profileAuthor = null,
  profileRelation = "friend",
  backLabel = "返回聊天",
  moderationStats,
  onClose,
  onRefresh,
  onScopeChange,
  onOpenSettings,
  onOpenModeration,
  onLoadMore,
  onCompose,
  onLike,
  onComment,
  onDeleteMoment,
  onDeleteComment,
  onReportMoment,
  onReportComment,
  onNotice,
}: Props) {
  const [lightbox, setLightbox] = useState<{ url: string; origin?: DOMRect } | null>(null);
  const heroTiltRef = useTiltGlare<HTMLElement>({ max: 4.2 });
  const scrollRef = useRef<HTMLDivElement>(null);
  const isProfile = Boolean(profileAuthor);

  // 从好友头像进入个人朋友圈时回到顶部；从个人页返回普通朋友圈时也一样。
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [profileAuthor?.id]);

  return (
    <main className={`moments-view${isProfile ? " profile" : ""}`}>
      <header className="moments-head">
        <button
          className="icon-btn soft moments-back"
          onClick={onClose}
          aria-label={backLabel}
          title={backLabel}
        >
          <Icon name="back" size={18} />
        </button>
        <div className="moments-head-title">
          <span className="eyebrow">{isProfile ? "FRIEND MOMENTS" : "MOMENTS"}</span>
          <h1>{isProfile ? `${profileAuthor!.name} 的朋友圈` : "朋友圈"}</h1>
        </div>
        <div className="moments-head-actions">
          {!isProfile && me.isAdmin ? (
            <button
              className="icon-btn soft moments-moderation-btn"
              onClick={onOpenModeration}
              aria-label="打开审核工作台"
              title="审核工作台"
            >
              <Icon name="shield" size={18} />
              {(moderationStats?.pendingCount ?? 0) +
                (moderationStats?.reportCount ?? 0) >
              0 ? (
                <span className="moments-moderation-dot">
                  {(moderationStats?.pendingCount ?? 0) +
                    (moderationStats?.reportCount ?? 0)}
                </span>
              ) : null}
            </button>
          ) : null}
          {!isProfile && (
            <button
              className="icon-btn soft"
              onClick={onOpenSettings}
              aria-label="朋友圈设置"
              title="朋友圈设置"
            >
              <Icon name="settings" size={18} />
            </button>
          )}
          <button
            className="icon-btn soft"
            onClick={onRefresh}
            disabled={loading}
            aria-label="刷新朋友圈"
            title="刷新"
          >
            <Icon name="refresh" size={18} />
          </button>
          {!isProfile && (
            <button className="moments-publish" onClick={onCompose}>
              <Icon name="plus" size={16} />
              发动态
            </button>
          )}
        </div>
      </header>

      <div className="moments-scroll" ref={scrollRef}>
        {!isProfile && (
          <div className="moments-scope-bar">
            <div className="moments-scope-switch" role="tablist" aria-label="朋友圈范围">
              <button
                role="tab"
                aria-selected={feedScope === "friends"}
                className={feedScope === "friends" ? "active" : ""}
                onClick={() => onScopeChange("friends")}
              >
                <Icon name="users" size={14} />
                好友动态
              </button>
              <button
                role="tab"
                aria-selected={feedScope === "all"}
                className={feedScope === "all" ? "active" : ""}
                onClick={() => onScopeChange("all")}
              >
                <Icon name="globe" size={14} />
                全站广场
              </button>
            </div>
            <span className="moments-scope-hint">
              {feedScope === "friends"
                ? "只看和你单聊过的好友"
                : "所有注册用户公开到广场的动态"}
            </span>
          </div>
        )}

        {isProfile ? (
          <section className="moments-hero moments-profile-hero">
            <div className="moments-hero-glow" aria-hidden="true" />
            <div className="moments-hero-main">
              <Avatar user={profileAuthor!} size={62} viewable />
              <div className="moments-hero-meta">
                <h2>{profileAuthor!.name}</h2>
                <p>{profileAuthor!.bio || "TA 还没有写签名。"}</p>
              </div>
              <span className={`moments-profile-chip ${profileRelation}`}>
                <Icon
                  name={profileRelation === "stranger" ? "globe" : "users"}
                  size={13}
                />
                {profileRelation === "self"
                  ? "我的朋友圈"
                  : profileRelation === "friend"
                    ? "好友"
                    : "公开动态"}
              </span>
            </div>
            <div className="moments-hero-foot">
              <span>
                <Icon name="image" size={12} />
                {profileRelation === "self"
                  ? "你发过的全部动态"
                  : profileRelation === "friend"
                    ? `只看 ${profileAuthor!.name} 的动态`
                    : "只显示公开到广场的动态"}
              </span>
              {profileRelation === "friend" ? (
                <span>
                  <Icon name="lock" size={12} />
                  可见范围由 TA 设置
                </span>
              ) : null}
            </div>
          </section>
        ) : feedScope === "friends" ? (
          <section className="moments-hero tilt-surface" ref={heroTiltRef}>
            <span className="tilt-glare" aria-hidden="true" />
            <div className="moments-hero-glow" aria-hidden="true" />
            <div className="moments-hero-main">
              <Avatar user={me} size={62} />
              <div className="moments-hero-meta">
                <h2>{me.name}</h2>
                <p>{me.bio || "记录此刻，只给重要的人看。"}</p>
              </div>
              <button className="moments-hero-write" onClick={onCompose}>
                <Icon name="plus" size={15} />
                写下此刻
              </button>
            </div>
            <div className="moments-hero-foot">
              <span>
                <Icon name="lock" size={12} />
                朋友可见范围：{historyLabel(momentSettings.visibility)}
              </span>
              {couple.active && couple.partner ? (
                <span className="moments-hero-couple">
                  <Icon name="heart" size={12} />
                  和 {couple.partner.name} 在一起 {couple.days} 天
                </span>
              ) : null}
            </div>
          </section>
        ) : (
          <section className="moments-square-hero">
            <span className="moments-square-icon">
              <Icon name="globe" size={24} />
            </span>
            <div>
              <span className="eyebrow">SQUARE</span>
              <h2>广场</h2>
              <p>所有在这里注册的人，公开到广场的动态都会出现在这里。</p>
            </div>
            <button className="moments-publish" onClick={onCompose}>
              <Icon name="plus" size={15} />
              公开一条
            </button>
          </section>
        )}

        <div className="moments-feed">
          {loading && moments.length === 0 && (
            <>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </>
          )}

          {!loading && moments.length === 0 && (
            <div className="moments-empty">
              <span className="empty-orb">
                <Icon name={isProfile ? "user" : "compass"} size={22} />
              </span>
              <p>
                {isProfile
                  ? profileRelation === "self"
                    ? "你还没有发过朋友圈"
                    : profileRelation === "friend"
                      ? `${profileAuthor!.name} 还没有发过朋友圈`
                      : "看不到 TA 的朋友圈"
                  : feedScope === "friends"
                    ? "朋友圈还空着"
                    : "广场还很安静"}
              </p>
              <small>
                {isProfile
                  ? profileRelation === "self"
                    ? "发一条动态，好友会在「好友动态」里看到。"
                    : profileRelation === "friend"
                      ? "TA 可能设置了三天可见，或者最近没有更新。"
                      : "只有好友能看到 TA 的完整朋友圈；这里只会显示公开到广场的动态。"
                  : feedScope === "friends"
                    ? "发第一条动态，或者先和好友聊两句——只有单聊过的人才会出现在这里。"
                    : "还没有人公开动态。发一条并选择「公开到广场」，所有注册用户都能看到。"}
              </small>
              {isProfile ? (
                profileRelation === "self" ? (
                  <button className="primary-btn" onClick={onCompose}>
                    <Icon name="plus" size={15} />
                    写一条动态
                  </button>
                ) : (
                  <button className="ghost-btn" onClick={onRefresh} disabled={loading}>
                    <Icon name="refresh" size={14} />
                    刷新看看
                  </button>
                )
              ) : (
                <button className="primary-btn" onClick={onCompose}>
                  <Icon name="plus" size={15} />
                  {feedScope === "friends" ? "写第一条动态" : "公开一条动态"}
                </button>
              )}
            </div>
          )}

          {moments.map((moment) => (
            <MomentCard
              key={moment.id}
              moment={moment}
              me={me}
              onLike={onLike}
              onComment={onComment}
              onDeleteMoment={onDeleteMoment}
              onDeleteComment={onDeleteComment}
              onReportMoment={onReportMoment}
              onReportComment={onReportComment}
              onOpenImage={(url, origin) => setLightbox({ url, origin })}
              onNotice={onNotice}
            />
          ))}

          {moments.length > 0 && (
            <div className="moments-more">
              {hasMore ? (
                <button
                  className="ghost-btn"
                  onClick={onLoadMore}
                  disabled={loadingMore}
                >
                  {loadingMore ? "加载中…" : "加载更早的动态"}
                </button>
              ) : (
                <span>已经看到全部动态了</span>
              )}
            </div>
          )}
        </div>

        <p className="moments-footnote">
          {isProfile || feedScope === "friends"
            ? "朋友圈内容属于用户生成内容，正式上线前需要接入图片与文字审核；当前为本地演示环境。"
            : "广场内容来自所有注册用户，点「举报」可以反馈不合适的内容；当前为本地演示环境。"}
        </p>
      </div>

      <PhotoPreview
        url={lightbox?.url ?? null}
        origin={lightbox?.origin}
        onClose={() => setLightbox(null)}
      />
    </main>
  );
}
