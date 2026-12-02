import { useEffect, useRef, useState } from "react";
import {
  FRIEND_REMARK_MAX,
  normalizeRemark,
  textLength,
} from "../../../shared/contacts.ts";
import type { Conversation } from "../types.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  conversation: Conversation | null;
  onClose: () => void;
  /** 保存备注；传空字符串表示恢复对方昵称。 */
  onSave: (remark: string) => Promise<void>;
};

/**
 * 好友备注：只给「我」看，对方不会收到通知。
 * 会话列表、聊天顶部、群成员、通话和提醒里都会用备注名显示。
 */
export function FriendRemarkModal({
  open,
  conversation,
  onClose,
  onSave,
}: Props) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setValue(conversation?.peer.remark ?? "");
    setBusy(false);
    setError(null);
    // 弹窗有展开动效，等布局稳定后再聚焦，避免输入框把页面顶走。
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 140);
    return () => window.clearTimeout(timer);
    // 只在打开/切换会话时重置，避免刷新会话列表把正在输入的内容冲掉。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversation?.id]);

  if (!conversation) return null;
  const peer = conversation.peer;
  const nickname = peer.nickname ?? peer.name;
  const remark = normalizeRemark(value);
  const length = textLength(remark);
  const tooLong = length > FRIEND_REMARK_MAX;
  const unchanged = remark === (peer.remark ?? "");

  const submit = async () => {
    if (busy || tooLong) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(remark);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "备注保存失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="设置备注"
      subtitle="备注只对你可见，对方不会收到通知"
      width="sm"
      footer={
        <div className="remark-foot">
          <button className="ghost-btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            className="primary-btn"
            onClick={() => void submit()}
            disabled={busy || tooLong}
          >
            <Icon name="pencil" size={15} />
            {busy ? "保存中…" : unchanged ? "保存" : "保存备注"}
          </button>
        </div>
      }
    >
      <div className="remark-modal">
        <section className="remark-peer">
          <Avatar user={peer} size={50} ring={conversation.isPartner} viewable />
          <div>
            <h3>{peer.name}</h3>
            <p>
              昵称
              <span>·</span>
              {nickname}
            </p>
            <small>{peer.phone || peer.bio || "泡泡好友"}</small>
          </div>
        </section>

        <label className="field">
          <span>备注名</span>
          <div className={`input-shell${tooLong ? " invalid" : ""}`}>
            <Icon name="pencil" size={16} />
            <input
              ref={inputRef}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
              placeholder={`给 ${nickname} 起个备注名`}
              aria-label="备注名"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
            <em className={tooLong ? "field-counter over" : "field-counter"}>
              {length}/{FRIEND_REMARK_MAX}
            </em>
          </div>
        </label>

        <div className="remark-quick">
          <button
            className="ghost-btn small"
            onClick={() => {
              setValue("");
              setError(null);
              inputRef.current?.focus();
            }}
            disabled={busy || (!peer.remark && !value)}
          >
            <Icon name="undo" size={13} />
            恢复昵称
          </button>
          <span>留空保存也会恢复对方昵称</span>
        </div>

        {error && <div className="form-error">{error}</div>}
        {tooLong && (
          <div className="form-error">备注最多 {FRIEND_REMARK_MAX} 个字</div>
        )}

        <div className="modal-note">
          <Icon name="shield" size={15} />
          备注只写在你自己的账号里，会显示在会话列表、聊天顶部、群成员、通话和提醒中；
          对方和其他人看到的仍是昵称。
        </div>
      </div>
    </Modal>
  );
}
