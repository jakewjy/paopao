import { useEffect, useState } from "react";
import {
  createMomentGroup,
  deleteMomentGroup,
  fetchMomentGroups,
  updateMomentGroup,
  updateMomentSettings,
  updateReviewRequired,
} from "../api.ts";
import type {
  MomentFeedScope,
  MomentGroup,
  MomentHistoryVisibility,
  MomentSettings,
  User,
} from "../types.ts";
import { Avatar } from "./Avatar";
import { useConfirm } from "../confirm";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  me: User;
  friends: User[];
  settings: MomentSettings;
  moderationStats?: {
    pendingCount: number;
    reportCount: number;
    reviewRequired: boolean;
  } | null;
  onClose: () => void;
  onSettingsChanged: (settings: MomentSettings) => void;
  onModerationChanged: () => void;
  onOpenModeration: () => void;
  onNotice: (text: string) => void;
};

type Tab = "browse" | "visibility" | "groups" | "review";

const VISIBILITY_OPTIONS: Array<{
  value: MomentHistoryVisibility;
  title: string;
  hint: string;
}> = [
  { value: "all", title: "全部动态", hint: "好友可以查看你所有的朋友圈历史" },
  { value: "3d", title: "最近三天", hint: "好友只能看到你最近三天发的动态" },
  { value: "1m", title: "最近一个月", hint: "好友只能看到你最近一个月发的动态" },
  { value: "6m", title: "最近半年", hint: "好友只能看到你最近半年发的动态" },
];

export function MomentSettingsModal({
  open,
  me,
  friends,
  settings,
  moderationStats,
  onClose,
  onSettingsChanged,
  onModerationChanged,
  onOpenModeration,
  onNotice,
}: Props) {
  // D-03：删除朋友圈分组走应用内确认框。
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>("browse");
  const [visibility, setVisibility] = useState<MomentHistoryVisibility>(
    settings.visibility,
  );
  const [feedScope, setFeedScope] = useState<MomentFeedScope>(
    settings.feedScope,
  );
  const [saving, setSaving] = useState(false);
  const [groups, setGroups] = useState<MomentGroup[]>([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [reviewRequired, setReviewRequired] = useState(
    Boolean(moderationStats?.reviewRequired),
  );

  useEffect(() => {
    if (!open) return;
    setTab("browse");
    setVisibility(settings.visibility);
    setFeedScope(settings.feedScope);
    setGroupsLoaded(false);
    setEditingId(null);
    setCreating(false);
    setGroupName("");
    setMemberIds([]);
    setReviewRequired(Boolean(moderationStats?.reviewRequired));
    void fetchMomentGroups()
      .then((list) => {
        setGroups(list);
        setGroupsLoaded(true);
      })
      .catch(() => setGroupsLoaded(true));
    // 只在打开时同步一次，避免设置更新后把输入框重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const changeVisibility = async (value: MomentHistoryVisibility) => {
    if (value === visibility || saving) return;
    setSaving(true);
    try {
      const next = await updateMomentSettings({ visibility: value });
      setVisibility(next.visibility);
      setFeedScope(next.feedScope);
      onSettingsChanged(next);
      onNotice(
        next.visibility === "all"
          ? "朋友圈可见范围已设为全部动态"
          : `朋友圈可见范围已设为${VISIBILITY_OPTIONS.find((item) => item.value === next.visibility)?.title}`,
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "设置保存失败");
    } finally {
      setSaving(false);
    }
  };

  const changeFeedScope = async (value: MomentFeedScope) => {
    if (value === feedScope || saving) return;
    setSaving(true);
    try {
      const next = await updateMomentSettings({ feedScope: value });
      setFeedScope(next.feedScope);
      onSettingsChanged(next);
      onNotice(
        next.feedScope === "all"
          ? "朋友圈已切换到全站广场：可以看到所有注册用户的公开动态"
          : "朋友圈已切换回好友动态：只看和你单聊过的好友",
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "设置保存失败");
    } finally {
      setSaving(false);
    }
  };

  const startCreate = () => {
    setCreating(true);
    setEditingId(null);
    setGroupName("");
    setMemberIds([]);
  };

  const startEdit = (group: MomentGroup) => {
    setCreating(false);
    setEditingId(group.id);
    setGroupName(group.name);
    setMemberIds(group.members.map((member) => member.id));
  };

  const saveGroup = async () => {
    try {
      if (editingId) {
        const updated = await updateMomentGroup(editingId, groupName, memberIds);
        setGroups((previous) =>
          previous.map((item) => (item.id === updated.id ? updated : item)),
        );
        onNotice("分组已更新");
      } else {
        const created = await createMomentGroup(groupName, memberIds);
        setGroups((previous) => [...previous, created]);
        onNotice("分组已创建");
      }
      setCreating(false);
      setEditingId(null);
      setGroupName("");
      setMemberIds([]);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "分组保存失败");
    }
  };

  const removeGroup = async (group: MomentGroup) => {
    if (
      !(await confirm({
        title: `删除分组「${group.name}」？`,
        description: "已发布的动态不受影响，只是不再按这个分组展示。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await deleteMomentGroup(group.id);
      setGroups((previous) => previous.filter((item) => item.id !== group.id));
      if (editingId === group.id) {
        setEditingId(null);
        setGroupName("");
        setMemberIds([]);
      }
      onNotice("分组已删除");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "删除分组失败");
    }
  };

  const toggleReview = async () => {
    const next = !reviewRequired;
    try {
      const saved = await updateReviewRequired(next);
      setReviewRequired(saved);
      onModerationChanged();
      onNotice(saved ? "已开启先审后发：图片/视频动态需审核后好友可见" : "已关闭先审后发");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "设置失败");
    }
  };

  const formOpen = creating || Boolean(editingId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="朋友圈设置"
      subtitle="浏览范围、可见范围、好友分组与内容审核"
      width="md"
    >
      <div className="moment-settings">
        <div className="moment-settings-tabs">
          <button
            className={tab === "browse" ? "active" : ""}
            onClick={() => setTab("browse")}
          >
            <Icon name="globe" size={14} />
            浏览范围
          </button>
          <button
            className={tab === "visibility" ? "active" : ""}
            onClick={() => setTab("visibility")}
          >
            <Icon name="clock" size={14} />
            可见范围
          </button>
          <button
            className={tab === "groups" ? "active" : ""}
            onClick={() => setTab("groups")}
          >
            <Icon name="users" size={14} />
            我的分组
          </button>
          {me.isAdmin ? (
            <button
              className={tab === "review" ? "active" : ""}
              onClick={() => setTab("review")}
            >
              <Icon name="shield" size={14} />
              内容审核
            </button>
          ) : null}
        </div>

        {tab === "browse" && (
          <div className="moment-visibility-list">
            <button
              className={`moment-visibility-option${
                feedScope === "friends" ? " active" : ""
              }`}
              onClick={() => void changeFeedScope("friends")}
              disabled={saving}
            >
              <span className="moment-visibility-radio" />
              <span className="moment-visibility-body">
                <b>只看朋友的朋友圈</b>
                <small>
                  信息流里只有和你单聊过的好友，以及你自己发的动态；和现在一样安静。
                </small>
              </span>
              {feedScope === "friends" ? <Icon name="check" size={16} /> : null}
            </button>
            <button
              className={`moment-visibility-option${
                feedScope === "all" ? " active" : ""
              }`}
              onClick={() => void changeFeedScope("all")}
              disabled={saving}
            >
              <span className="moment-visibility-radio" />
              <span className="moment-visibility-body">
                <b>所有注册用户的朋友圈</b>
                <small>
                  像微博广场一样，可以看到所有在这里注册、并且公开到广场的动态；
                  可以点赞、评论和举报。
                </small>
              </span>
              {feedScope === "all" ? <Icon name="check" size={16} /> : null}
            </button>
            <p className="moment-settings-note">
              这个开关只决定「你看到什么」，不会改变你好友的动态是否对你公开。
              发布动态时选择「公开到广场」，别人才会在广场里看到你。
            </p>
          </div>
        )}

        {tab === "visibility" && (
          <div className="moment-visibility-list">
            {VISIBILITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                className={`moment-visibility-option${
                  visibility === option.value ? " active" : ""
                }`}
                onClick={() => void changeVisibility(option.value)}
                disabled={saving}
              >
                <span className="moment-visibility-radio" />
                <span className="moment-visibility-body">
                  <b>{option.title}</b>
                  <small>{option.hint}</small>
                </span>
                {visibility === option.value ? (
                  <Icon name="check" size={16} />
                ) : null}
              </button>
            ))}
            <p className="moment-settings-note">
              只影响好友查看你历史动态的范围；你自己的动态始终可见，已发布的内容不会被删除。
            </p>
          </div>
        )}

        {tab === "groups" && (
          <div className="moment-groups">
            <div className="moment-groups-head">
              <span>
                {groupsLoaded
                  ? `${groups.length} 个分组，发布时可一键选择可见对象`
                  : "加载中…"}
              </span>
              {!formOpen ? (
                <button className="ghost-btn small" onClick={startCreate}>
                  <Icon name="plus" size={14} />
                  新建分组
                </button>
              ) : null}
            </div>

            {groups.map((group) => (
              <div className="moment-group-row" key={group.id}>
                <div className="moment-group-main">
                  <b>{group.name}</b>
                  <span className="moment-group-members">
                    {group.members.slice(0, 6).map((member) => (
                      <Avatar key={member.id} user={member} size={22} />
                    ))}
                    <small>{group.members.length} 人</small>
                  </span>
                </div>
                <button className="ghost-btn small" onClick={() => startEdit(group)}>
                  编辑
                </button>
                <button
                  className="icon-btn"
                  onClick={() => void removeGroup(group)}
                  aria-label="删除分组"
                  title="删除分组"
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}

            {!groupsLoaded && <p className="muted small">正在读取分组…</p>}
            {groupsLoaded && groups.length === 0 && !formOpen && (
              <div className="moment-groups-empty">
                <Icon name="users" size={22} />
                <p>还没有分组</p>
                <small>把常看的好友分成一组，发动态时可以一键选择。</small>
              </div>
            )}

            {formOpen && (
              <div className="moment-group-form">
                <input
                  value={groupName}
                  onChange={(event) => setGroupName(event.target.value.slice(0, 20))}
                  placeholder="分组名称（最多 20 字）"
                  maxLength={20}
                />
                <div className="moment-group-picker">
                  {friends.map((friend) => (
                    <label key={friend.id}>
                      <input
                        type="checkbox"
                        checked={memberIds.includes(friend.id)}
                        onChange={() =>
                          setMemberIds((previous) =>
                            previous.includes(friend.id)
                              ? previous.filter((id) => id !== friend.id)
                              : [...previous, friend.id],
                          )
                        }
                      />
                      <Avatar user={friend} size={24} />
                      <span>{friend.name}</span>
                    </label>
                  ))}
                </div>
                <div className="moment-group-form-actions">
                  <span className="muted small">已选 {memberIds.length} 人</span>
                  <button
                    className="ghost-btn small"
                    onClick={() => {
                      setCreating(false);
                      setEditingId(null);
                    }}
                  >
                    取消
                  </button>
                  <button
                    className="primary-btn"
                    style={{ minHeight: 34, padding: "0 14px", fontSize: 11 }}
                    onClick={() => void saveGroup()}
                    disabled={!groupName.trim() || memberIds.length === 0}
                  >
                    保存
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "review" && me.isAdmin && (
          <div className="moment-review-settings">
            <div className="moment-review-row">
              <div>
                <b>先审后发</b>
                <small>
                  开启后，带图片或视频的动态会先进入待审核队列，审核通过后好友才能看到。
                </small>
              </div>
              <button
                className={`moment-switch${reviewRequired ? " on" : ""}`}
                onClick={() => void toggleReview()}
                aria-pressed={reviewRequired}
                aria-label="先审后发"
              >
                <i />
              </button>
            </div>
            <div className="moment-review-stats">
              <span>
                待审核动态 <b>{moderationStats?.pendingCount ?? 0}</b>
              </span>
              <span>
                待处理举报 <b>{moderationStats?.reportCount ?? 0}</b>
              </span>
            </div>
            <button
              className="primary-btn"
              onClick={() => {
                onClose();
                onOpenModeration();
              }}
            >
              <Icon name="shield" size={15} />
              打开审核工作台
            </button>
            <p className="moment-settings-note">
              文字内容会经过本地敏感词审核；图片/视频可接入外部审核服务（MODERATION_API_URL），
              未接入时由人工审核兜底。
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
