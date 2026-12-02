import { useEffect, useState } from "react";
import { reportUser } from "../api.ts";
import type { Conversation } from "../types.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  conversation: Conversation | null;
  onClose: () => void;
  onSubmitted: () => void;
};

const reasons = ["骚扰或辱骂", "色情或擦边", "诈骗或诱导转账", "其他"];

export function ReportModal({ open, conversation, onClose, onSubmitted }: Props) {
  const [reason, setReason] = useState(reasons[0]);
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReason(reasons[0]);
    setDetail("");
    setError(null);
  }, [open]);

  const submit = async () => {
    if (!conversation) return;
    setBusy(true);
    setError(null);
    try {
      await reportUser("user", conversation.peer.id, `${reason}${detail ? `：${detail}` : ""}`);
      onSubmitted();
      onClose();
      setDetail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "举报失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="举报"
      subtitle={conversation ? `举报 ${conversation.peer.name}` : "提交一条举报"}
      footer={
        <button className="primary-btn full" onClick={() => void submit()} disabled={busy}>
          <Icon name="shield" size={16} />
          {busy ? "提交中…" : "提交举报"}
        </button>
      }
    >
      <div className="reason-list">
        {reasons.map((item) => (
          <button
            key={item}
            className={`reason-chip${reason === item ? " active" : ""}`}
            onClick={() => setReason(item)}
          >
            {item}
          </button>
        ))}
      </div>
      <label className="field">
        <span>补充说明（选填）</span>
        <textarea
          value={detail}
          onChange={(event) => setDetail(event.target.value.slice(0, 200))}
          placeholder="发生了什么？"
          rows={3}
        />
      </label>
      {error && <div className="form-error">{error}</div>}
      <div className="modal-note">
        <Icon name="shield" size={15} />
        正式环境会写入审核队列，并承诺 24 小时内首次响应。
      </div>
    </Modal>
  );
}
