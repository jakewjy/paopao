import { useEffect, useMemo, useState } from "react";
import type { Conversation } from "../types";
import { MESSAGE_FORWARD_TARGETS_MAX } from "../../../shared/messages.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  /** forward=逐条转发；record=把选中的消息合并成一条「聊天记录」卡片。 */
  mode?: "forward" | "record";
  conversations: Conversation[];
  excludeConversationId: string;
  messageCount: number;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (targetConversationIds: string[]) => void;
};

/** 多选消息后的「转发到…」选择器：可同时选多个会话，最多 10 个。 */
export function MessageForwardDialog({
  open,
  mode = "forward",
  conversations,
  excludeConversationId,
  messageCount,
  busy,
  onClose,
  onConfirm,
}: Props) {
  const record = mode === "record";
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) {
      setSearch("");
      setSelected(new Set());
    }
  }, [open]);

  const candidates = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return conversations
      .filter((conversation) => conversation.id !== excludeConversationId)
      .filter((conversation) => {
        if (!keyword) return true;
        return conversation.peer.name.toLowerCase().includes(keyword);
      });
  }, [conversations, excludeConversationId, search]);

  const toggle = (conversationId: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(conversationId)) {
        next.delete(conversationId);
      } else if (next.size < MESSAGE_FORWARD_TARGETS_MAX) {
        next.add(conversationId);
      }
      return next;
    });
  };

  const limitReached = selected.size >= MESSAGE_FORWARD_TARGETS_MAX;

  return (
    <Modal
      open={open}
      title={record ? "转发聊天记录" : "转发消息"}
      subtitle={
        record
          ? `已选 ${messageCount} 条 · 合并成一条聊天记录，最多发到 ${MESSAGE_FORWARD_TARGETS_MAX} 个会话`
          : `已选 ${messageCount} 条 · 最多转发到 ${MESSAGE_FORWARD_TARGETS_MAX} 个会话`
      }
      onClose={onClose}
      footer={
        <div className="message-forward-footer">
          <button type="button" className="ghost-btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="primary-btn"
            data-testid={record ? "message-record-confirm" : "message-forward-confirm"}
            disabled={busy || selected.size === 0}
            onClick={() => onConfirm([...selected])}
          >
            {busy
              ? record
                ? "生成聊天记录…"
                : "转发中…"
              : record
                ? `转成聊天记录发到 ${selected.size} 个会话`
                : `转发到 ${selected.size} 个会话`}
          </button>
        </div>
      }
    >
      <div className="message-forward" data-testid="message-forward-dialog">
        <label className="message-forward-search">
          <Icon name="search" size={14} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索会话"
            data-testid="message-forward-search"
          />
        </label>
        <div className="message-forward-list">
          {candidates.length === 0 ? (
            <p className="message-forward-empty">
              {record ? "没有可转成聊天记录的会话" : "没有可转发到的会话"}
            </p>
          ) : (
            candidates.map((conversation) => {
              const checked = selected.has(conversation.id);
              return (
                <button
                  key={conversation.id}
                  type="button"
                  className={`message-forward-row${checked ? " on" : ""}`}
                  data-testid={`message-forward-target-${conversation.id}`}
                  onClick={() => toggle(conversation.id)}
                  disabled={busy || (!checked && limitReached)}
                >
                  <Avatar user={conversation.peer} size={32} viewable={false} />
                  <span className="message-forward-name">
                    <b>{conversation.peer.name}</b>
                    {conversation.kind === "group" ? <em>群聊</em> : null}
                  </span>
                  <span className={`message-forward-check${checked ? " on" : ""}`} aria-hidden="true">
                    {checked ? <Icon name="check" size={12} /> : null}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
