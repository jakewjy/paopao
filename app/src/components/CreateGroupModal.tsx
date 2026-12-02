import { useEffect, useMemo, useState } from "react";
import { createGroup } from "../api.ts";
import type { Conversation, User } from "../types.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  me: User;
  candidates: User[];
  onClose: () => void;
  onCreated: (conversation: Conversation) => void;
};

export function CreateGroupModal({ open, me, candidates, onClose, onCreated }: Props) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const people = useMemo(() => {
    const map = new Map<string, User>();
    for (const user of candidates) {
      if (user.id !== me.id && !user.id.startsWith("group:")) map.set(user.id, user);
    }
    return [...map.values()];
  }, [candidates, me.id]);

  useEffect(() => {
    if (!open) return;
    setName("");
    setSelected(new Set());
    setError(null);
    setBusy(false);
  }, [open]);

  const toggle = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    const groupName = name.trim() || `${me.name}的群聊`;
    if (selected.size === 0) {
      setError("至少选择一位成员");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const conversation = await createGroup(groupName, [...selected]);
      onCreated(conversation);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建群聊失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="发起群聊"
      subtitle="选几位朋友，给群起个名字。群主可以继续邀请成员。"
      footer={
        <button className="primary-btn full" onClick={() => void submit()} disabled={busy}>
          <Icon name="users" size={16} />
          {busy ? "创建中…" : `创建群聊${selected.size ? `（${selected.size + 1} 人）` : ""}`}
        </button>
      }
    >
      <label className="field">
        <span>群名称</span>
        <div className="input-shell">
          <Icon name="users" size={16} />
          <input
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, 30))}
            placeholder={`${me.name}的群聊`}
            maxLength={30}
          />
        </div>
      </label>

      <div className="group-picker-title">
        <span>选择成员</span>
        <small>已选 {selected.size} 人</small>
      </div>

      <div className="group-picker">
        {people.length === 0 && (
          <div className="group-picker-empty">
            还没有可选的好友。先添加好友，再回来建群。
          </div>
        )}
        {people.map((user) => {
          const active = selected.has(user.id);
          return (
            <button
              key={user.id}
              className={`group-pick${active ? " active" : ""}`}
              onClick={() => toggle(user.id)}
              type="button"
            >
              <Avatar user={user} size={36} />
              <span>
                <b>{user.name}</b>
                <small>{user.phone || user.bio}</small>
              </span>
              <i className="pick-check">{active && <Icon name="check" size={14} />}</i>
            </button>
          );
        })}
      </div>

      {error && <div className="form-error">{error}</div>}
      <div className="modal-note">
        <Icon name="shield" size={15} />
        演示版群成员上限 200 人；群聊不显示已读回执，支持最多 8 人群通话。
      </div>
    </Modal>
  );
}
