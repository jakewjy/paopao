import { useCallback, useEffect, useRef, useState } from "react";
import {
  adminJoinGroup,
  fetchAdminGroupMessages,
  fetchAdminGroups,
} from "../api.ts";
import type { AdminGroup, AdminGroupMessage } from "../types.ts";
import { formatRelative, formatTime } from "../utils.ts";
import { Icon } from "./Icon";

type Props = {
  /** 页签被激活时才拉列表，避免一开审核中心就打接口。 */
  active: boolean;
  onNotice: (text: string) => void;
  /** 加入群聊后直接把主界面切到这个会话。 */
  onOpenChat: (conversationId: string) => void;
};

/** 消息类型在只读视图里只显示一句提示，图片/语音不在这里展开。 */
const TYPE_LABEL: Record<string, string> = {
  image: "[图片]",
  voice: "[语音]",
  file: "[文件]",
  sticker: "[表情]",
  call: "[通话记录]",
  poll: "[群投票]",
  chat_record: "[聊天记录]",
  system: "[系统消息]",
};

function previewOf(message: AdminGroupMessage): string {
  if (message.recalledAt) return "撤回了一条消息";
  if (message.type === "text") return message.content;
  return TYPE_LABEL[message.type] ?? `[${message.type}]`;
}

/**
 * 审核中心 → 群聊：管理员只读查看服务器上的全部群和群消息。
 * 用于处理举报、同学之间的纠纷；不改数据，且每次打开群都会在服务端留一行审计日志。
 */
export function AdminGroupsPanel({ active, onNotice, onOpenChat }: Props) {
  const [groups, setGroups] = useState<AdminGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeGroup, setActiveGroup] = useState<AdminGroup | null>(null);
  const [messages, setMessages] = useState<AdminGroupMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [joining, setJoining] = useState(false);
  /** 防止「快速点两个群」时旧请求覆盖新群的消息。 */
  const openedRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => () => { mountedRef.current = false; }, []);

  const loadGroups = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchAdminGroups();
      if (mountedRef.current) setGroups(list);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "群聊列表加载失败");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    if (active && groups === null) void loadGroups();
  }, [active, groups, loadGroups]);

  const openGroup = useCallback(
    async (group: AdminGroup) => {
      openedRef.current = group.id;
      setActiveGroup(group);
      setMessages([]);
      setHasMore(false);
      setMessagesLoading(true);
      try {
        const page = await fetchAdminGroupMessages(group.id, { limit: 50 });
        if (openedRef.current !== group.id || !mountedRef.current) return;
        setMessages(page.messages);
        setHasMore(page.hasMore);
        if (page.group) setActiveGroup(page.group);
      } catch (error) {
        onNotice(error instanceof Error ? error.message : "群消息加载失败");
      } finally {
        if (mountedRef.current) setMessagesLoading(false);
      }
    },
    [onNotice],
  );

  const loadEarlier = useCallback(async () => {
    if (!activeGroup || !messages.length || loadingMore) return;
    const oldest = messages[0].seq;
    setLoadingMore(true);
    try {
      const page = await fetchAdminGroupMessages(activeGroup.id, {
        before: oldest,
        limit: 50,
      });
      if (openedRef.current !== activeGroup.id || !mountedRef.current) return;
      setMessages((previous) => [...page.messages, ...previous]);
      setHasMore(page.hasMore);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "更早的消息加载失败");
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  }, [activeGroup, messages, loadingMore, onNotice]);

  const joinAndOpen = useCallback(async () => {
    if (!activeGroup || joining) return;
    setJoining(true);
    try {
      const result = await adminJoinGroup(activeGroup.id);
      onNotice(
        result.alreadyMember
          ? `已打开「${activeGroup.name}」`
          : `已加入「${activeGroup.name}」，现在可以发言了`,
      );
      onOpenChat(result.conversationId);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "加入群聊失败");
    } finally {
      if (mountedRef.current) setJoining(false);
    }
  }, [activeGroup, joining, onNotice, onOpenChat]);

  if (activeGroup) {
    return (
      <div className="admin-groups" data-testid="admin-groups">
        <div className="admin-group-head">
          <button
            type="button"
            className="ghost-btn small"
            onClick={() => {
              openedRef.current = null;
              setActiveGroup(null);
            }}
          >
            <Icon name="chevronLeft" size={13} />
            全部群聊
          </button>
          <div className="admin-group-title">
            <b>{activeGroup.name}</b>
            <small>
              {activeGroup.memberCount} 人 · {activeGroup.messageCount} 条消息
              {activeGroup.ownerName ? ` · 群主 ${activeGroup.ownerName}` : ""}
            </small>
          </div>
          <button
            type="button"
            className="primary-btn admin-group-join"
            onClick={() => void joinAndOpen()}
            disabled={joining}
          >
            {joining
              ? "处理中…"
              : activeGroup.joined
                ? "进入群聊"
                : "加入群聊"}
          </button>
          <span className="admin-group-readonly">
            {activeGroup.joined ? "已在群里" : "只读"}
          </span>
        </div>

        <div className="admin-group-messages">
          {hasMore ? (
            <button
              type="button"
              className="ghost-btn small admin-group-more"
              onClick={() => void loadEarlier()}
              disabled={loadingMore}
            >
              {loadingMore ? "加载中…" : "加载更早的消息"}
            </button>
          ) : null}
          {messagesLoading ? (
            <p className="muted small">正在读取群消息…</p>
          ) : messages.length === 0 ? (
            <p className="muted small">这个群还没有消息。</p>
          ) : (
            messages.map((message) =>
              message.type === "system" ? (
                <p className="admin-msg-system" key={message.id}>
                  {formatTime(message.createdAt)} · {message.content}
                </p>
              ) : (
              <div
                className={`admin-msg${message.recalledAt ? " recalled" : ""}`}
                key={message.id}
              >
                <span
                  className="admin-msg-avatar"
                  style={{ background: message.senderColor }}
                >
                  {message.senderName.slice(0, 1)}
                </span>
                <div className="admin-msg-main">
                  <div className="admin-msg-meta">
                    <b>{message.senderName}</b>
                    <small>{formatTime(message.createdAt)}</small>
                  </div>
                  <p>{previewOf(message)}</p>
                </div>
              </div>
              ),
            )
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="admin-groups" data-testid="admin-groups">
      <p className="admin-groups-note">
        <Icon name="shield" size={13} />
        只读视图：可以看到全部群和群消息，不会给群成员任何提示；每次打开群都会在服务端留审计日志，别拿来随便看同学聊天。
      </p>
      {loading && groups === null ? (
        <p className="muted small">正在读取群聊…</p>
      ) : null}
      {groups && groups.length === 0 ? (
        <div className="moderation-empty">
          <Icon name="users" size={22} />
          <p>还没有群聊</p>
          <small>用户创建群聊后会出现在这里。</small>
        </div>
      ) : null}
      <div className="admin-groups-list">
        {groups?.map((group) => (
          <button
            type="button"
            className="admin-groups-row"
            key={group.id}
            onClick={() => void openGroup(group)}
          >
            <span className="admin-groups-avatar">{group.name.slice(0, 1)}</span>
            <span className="admin-groups-main">
              <b>
                {group.name}
                {group.joined ? <i className="admin-groups-joined">已在群里</i> : null}
              </b>
              <small>
                {group.memberCount} 人 · {group.messageCount} 条消息
                {group.lastMessageAt
                  ? ` · ${formatRelative(group.lastMessageAt)}`
                  : " · 还没有消息"}
              </small>
            </span>
            <Icon name="chevronRight" size={15} />
          </button>
        ))}
      </div>
    </div>
  );
}
