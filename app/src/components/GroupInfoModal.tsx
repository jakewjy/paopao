import { useEffect, useMemo, useRef, useState } from "react";
import { addGroupMembers, fetchGroup, renameGroup } from "../api.ts";
import {
  GROUP_NAME_MAX,
  normalizeGroupName,
  textLength,
} from "../../../shared/contacts.ts";
import type { Conversation, GroupInfo, User } from "../types.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { UserMoodTag } from "./MoodChip";
import { isConversationMuted, muteStatusLabel } from "../utils.ts";

type Props = {
  open: boolean;
  conversation: Conversation | null;
  me: User;
  candidates: User[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  onLeave: () => Promise<boolean>;
  onOpenMuteSettings: () => void;
  onNotice: (text: string) => void;
};

export function GroupInfoModal({
  open,
  conversation,
  me,
  candidates,
  onClose,
  onChanged,
  onLeave,
  onOpenMuteSettings,
  onNotice,
}: Props) {
  const [group, setGroup] = useState<GroupInfo | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    if (!conversation) return;
    try {
      setGroup(await fetchGroup(conversation.id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "群信息加载失败");
    }
  };

  useEffect(() => {
    if (!open) return;
    setGroup(null);
    setSelected(new Set());
    setError(null);
    setEditingName(false);
    setNameDraft("");
    setNameError(null);
    setRenameBusy(false);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversation?.id]);

  const memberIds = useMemo(
    () => new Set(group?.members.map((member) => member.id) ?? []),
    [group],
  );
  const available = useMemo(() => {
    const map = new Map<string, User>();
    for (const user of candidates) {
      if (!memberIds.has(user.id) && !user.id.startsWith("group:")) map.set(user.id, user);
    }
    return [...map.values()];
  }, [candidates, memberIds]);

  const isOwner = Boolean(group?.ownerId && group.ownerId === me.id);
  const muted = conversation ? isConversationMuted(conversation) : false;

  const copyInvite = async () => {
    if (!group) return;
    const text = group.inviteCode;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        textarea.remove();
        if (!copied) throw new Error("copy failed");
      }
      onNotice("群邀请码已复制，发给同学即可加入");
    } catch {
      onNotice(`群邀请码：${text}`);
    }
  };

  const add = async () => {
    if (!conversation || selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      await addGroupMembers(conversation.id, [...selected]);
      setSelected(new Set());
      await load();
      await onChanged();
      onNotice("已邀请新成员加入群聊");
    } catch (err) {
      setError(err instanceof Error ? err.message : "邀请失败");
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    setBusy(true);
    try {
      const left = await onLeave();
      if (left) onClose();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "退出群聊失败");
    } finally {
      setBusy(false);
    }
  };

  const startRename = () => {
    setEditingName(true);
    setNameDraft(group?.name ?? "");
    setNameError(null);
    window.setTimeout(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }, 60);
  };

  const saveName = async () => {
    if (!conversation || renameBusy) return;
    const name = normalizeGroupName(nameDraft);
    if (!name) {
      setNameError("群名称不能为空");
      return;
    }
    if (textLength(name) > GROUP_NAME_MAX) {
      setNameError(`群名称不能超过 ${GROUP_NAME_MAX} 个字`);
      return;
    }
    setRenameBusy(true);
    setNameError(null);
    try {
      const result = await renameGroup(conversation.id, name);
      setGroup(result.group);
      setEditingName(false);
      setNameDraft(result.group.name);
      onNotice(
        result.changed ? `群名称已改为「${result.group.name}」` : "群名称没有变化",
      );
      // 改名已经成功；刷新失败不应该反过来提示「修改失败」。
      await onChanged().catch(() => undefined);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : "群名称修改失败");
    } finally {
      setRenameBusy(false);
    }
  };

  const nameLength = textLength(normalizeGroupName(nameDraft));
  const nameTooLong = nameLength > GROUP_NAME_MAX;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="群信息"
      subtitle={group ? `${group.name} · ${group.members.length} 位成员` : "正在加载…"}
      width="md"
    >
      <section className="group-info-head">
        <Avatar user={conversation?.peer ?? me} size={58} viewable />
        <div>
          <h3>{group?.name ?? conversation?.peer.name ?? "群聊"}</h3>
          <p>
            {group?.members.length ?? conversation?.memberCount ?? 0} 位成员
            <span>·</span>
            群主 {group?.members.find((member) => member.id === group.ownerId)?.name ?? "—"}
          </p>
        </div>
      </section>

      {isOwner && group && !editingName && (
        <button
          type="button"
          className="group-setting-row group-name-row"
          onClick={startRename}
          aria-label="修改群聊名称"
        >
          <span className="group-setting-icon">
            <Icon name="pencil" size={16} />
          </span>
          <span className="group-setting-copy">
            <b>群聊名称</b>
            <small>{group.name} · 点击可以为群改名</small>
          </span>
          <Icon name="chevronRight" size={15} />
        </button>
      )}

      {isOwner && editingName && (
        <form
          className="group-name-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void saveName();
          }}
        >
          <label className="field">
            <span>群聊名称</span>
            <div className={`input-shell${nameTooLong ? " invalid" : ""}`}>
              <Icon name="pencil" size={16} />
              <input
                ref={nameInputRef}
                value={nameDraft}
                onChange={(event) => {
                  setNameDraft(event.target.value);
                  setNameError(null);
                }}
                placeholder="给群聊起个名字"
                aria-label="群聊名称"
              />
              <em
                className={
                  nameTooLong ? "field-counter over" : "field-counter"
                }
              >
                {nameLength}/{GROUP_NAME_MAX}
              </em>
            </div>
          </label>
          <p className="group-name-hint">
            保存后群里会出现一条系统提示，所有成员立刻看到新名称。
          </p>
          {nameError && <div className="form-error">{nameError}</div>}
          <div className="group-name-actions">
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                setEditingName(false);
                setNameError(null);
              }}
              disabled={renameBusy}
            >
              取消
            </button>
            <button
              type="submit"
              className="primary-btn"
              disabled={renameBusy || nameTooLong || !nameDraft.trim()}
            >
              <Icon name="check" size={15} />
              {renameBusy ? "保存中…" : "保存名称"}
            </button>
          </div>
        </form>
      )}

      <button
        type="button"
        className="group-setting-row group-mute-row"
        onClick={onOpenMuteSettings}
      >
        <span className={`group-setting-icon${muted ? " muted" : ""}`}>
          <Icon name={muted ? "bellOff" : "bell"} size={16} />
        </span>
        <span className="group-setting-copy">
          <b>消息免打扰</b>
          <small>
            {conversation ? muteStatusLabel(conversation) : "关闭"}
            {muted ? " · 只显示小红点" : " · 新消息正常提醒"}
          </small>
        </span>
        <Icon name="chevronRight" size={15} />
      </button>

      <div className="group-section-title">
        <span>群成员</span>
        <small>群主可以邀请新成员</small>
      </div>
      <div className="group-member-list">
        {(group?.members ?? []).map((member) => (
          <div className="group-member" key={member.id}>
            <Avatar user={member} size={34} viewable />
            <span>
              <b>
                {member.name}
                <UserMoodTag mood={member.mood} className="inline" />
              </b>
              <small>{member.id === me.id ? "我" : member.phone || member.bio}</small>
            </span>
            {member.id === group?.ownerId && <em>群主</em>}
          </div>
        ))}
      </div>

      {group && (
        <div className="group-invite-card">
          <div>
            <span>群邀请码</span>
            <b>{group.inviteCode}</b>
          </div>
          <button className="ghost-btn small" onClick={() => void copyInvite()}>
            <Icon name="copy" size={14} />
            复制
          </button>
          <p>同学在“+”里选择“加入群聊”，输入这个邀请码即可进入。</p>
        </div>
      )}

      {isOwner && available.length > 0 && (
        <>
          <div className="group-section-title">
            <span>邀请新成员</span>
            <small>已选 {selected.size} 人</small>
          </div>
          <div className="group-picker">
            {available.map((user) => {
              const active = selected.has(user.id);
              return (
                <button
                  key={user.id}
                  className={`group-pick${active ? " active" : ""}`}
                  onClick={() => {
                    setSelected((previous) => {
                      const next = new Set(previous);
                      if (next.has(user.id)) next.delete(user.id);
                      else next.add(user.id);
                      return next;
                    });
                  }}
                  type="button"
                >
                  <Avatar user={user} size={32} />
                  <span>
                    <b>{user.name}</b>
                    <small>{user.phone || user.bio}</small>
                  </span>
                  <i className="pick-check">{active && <Icon name="check" size={14} />}</i>
                </button>
              );
            })}
          </div>
          <button
            className="ghost-btn full"
            onClick={() => void add()}
            disabled={busy || selected.size === 0}
          >
            <Icon name="userPlus" size={15} />
            {busy ? "邀请中…" : "邀请选中成员"}
          </button>
        </>
      )}

      {error && <div className="form-error">{error}</div>}

      <div className="modal-note">
        <Icon name="shield" size={15} />
        群聊不显示已读回执；群通话最多 8 人，只邀请当前在线成员。
      </div>

      <button className="danger-ghost full" onClick={() => void leave()} disabled={busy}>
        <Icon name="logout" size={15} />
        退出群聊
      </button>
    </Modal>
  );
}
