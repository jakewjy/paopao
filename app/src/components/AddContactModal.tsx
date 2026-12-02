import { useEffect, useState } from "react";
import { createConversation, joinGroup, searchUser } from "../api.ts";
import type { Conversation, User } from "../types.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  onClose: () => void;
  onCreated: (conversation: Conversation) => void;
  onJoined: (conversation: Conversation) => void;
  onNotice: (text: string) => void;
};

export function AddContactModal({
  open,
  onClose,
  onCreated,
  onJoined,
  onNotice,
}: Props) {
  const [phone, setPhone] = useState("");
  const [groupCode, setGroupCode] = useState("");
  const [found, setFound] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPhone("");
      setGroupCode("");
      setFound(null);
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const search = async () => {
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      setError("请输入 11 位手机号");
      return;
    }
    setBusy(true);
    setError(null);
    setFound(null);
    try {
      setFound(await searchUser(phone));
    } catch (err) {
      setError(err instanceof Error ? err.message : "搜索失败");
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    if (!found) return;
    setBusy(true);
    setError(null);
    try {
      const conversation = await createConversation(found.phone);
      onCreated(conversation);
      onNotice(`已打开和 ${found.name} 的聊天`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建会话失败");
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    const code = groupCode.trim().toUpperCase();
    if (code.length < 4) {
      setError("请输入群邀请码");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const conversation = await joinGroup(code);
      onJoined(conversation);
      onNotice(`已加入群聊“${conversation.peer.name}”`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "加入群聊失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="添加好友 / 加入群聊"
      subtitle="输入手机号加好友，或输入群主给你的邀请码加入多人测试。"
      footer={
        <button className="primary-btn full" onClick={() => void start()} disabled={!found || busy}>
          <Icon name="chevronRight" size={16} />
          {busy ? "处理中…" : "开始聊天"}
        </button>
      }
    >
      <label className="field">
        <span>手机号</span>
        <div className="input-shell">
          <span className="input-prefix">+86</span>
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 11))}
            placeholder="输入对方的手机号"
            inputMode="tel"
            onKeyDown={(event) => {
              if (event.key === "Enter") void search();
            }}
          />
          <button className="ghost-btn small" onClick={() => void search()} disabled={busy}>
            查找
          </button>
        </div>
      </label>

      {error && <div className="form-error">{error}</div>}

      {found && (
        <div className="found-user">
          <Avatar user={found} size={48} viewable />
          <div>
            <b>{found.name}</b>
            <small>{found.phone}</small>
            <p>{found.bio || "这个人还没有写签名。"}</p>
          </div>
          <span className="found-badge">已找到</span>
        </div>
      )}

      <div className="or-divider">
        <span>或者加入已有群聊</span>
      </div>

      <div className="join-group">
        <div className="join-group-head">
          <span className="panel-icon">
            <Icon name="users" size={16} />
          </span>
          <div>
            <b>输入群邀请码</b>
            <small>向群主获取 6 位邀请码，例如 CLASS1</small>
          </div>
        </div>
        <div className="bind-row">
          <input
            className="code-input"
            value={groupCode}
            onChange={(event) =>
              setGroupCode(event.target.value.toUpperCase().slice(0, 12))
            }
            placeholder="群邀请码"
            maxLength={12}
            onKeyDown={(event) => {
              if (event.key === "Enter") void join();
            }}
          />
          <button
            className="primary-btn"
            onClick={() => void join()}
            disabled={busy || groupCode.trim().length < 4}
          >
            加入
          </button>
        </div>
      </div>

      <div className="modal-note">
        <Icon name="shield" size={15} />
        演示环境不会发送短信；搜索和群邀请码只用于本地演示。
      </div>
    </Modal>
  );
}
