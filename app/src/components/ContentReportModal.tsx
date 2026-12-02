import { useEffect, useState } from "react";
import { reportContent } from "../api.ts";
import type { ReportTargetType } from "../types.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

export type ContentReportTarget = {
  targetType: Extract<ReportTargetType, "moment" | "moment_comment">;
  targetId: string;
  label: string;
};

type Props = {
  open: boolean;
  target: ContentReportTarget | null;
  onClose: () => void;
  onSubmitted: () => void;
};

const REASONS = [
  "色情低俗",
  "赌博或诈骗",
  "违法违禁品",
  "骚扰辱骂",
  "侵犯隐私",
  "其他",
];

/** 举报朋友圈动态/评论。用户举报会进入审核中心的举报列表。 */
export function ContentReportModal({
  open,
  target,
  onClose,
  onSubmitted,
}: Props) {
  const [reason, setReason] = useState(REASONS[0]);
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason(REASONS[0]);
    setDetail("");
    setError(null);
    setBusy(false);
  }, [open]);

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await reportContent(
        target.targetType,
        target.targetId,
        `${reason}${detail.trim() ? `：${detail.trim()}` : ""}`,
      );
      onSubmitted();
      onClose();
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
      title={target?.targetType === "moment_comment" ? "举报评论" : "举报动态"}
      subtitle={target ? target.label : "提交一条举报"}
      footer={
        <button
          className="primary-btn full"
          onClick={() => void submit()}
          disabled={busy || !target}
        >
          <Icon name="flag" size={15} />
          {busy ? "提交中…" : "提交举报"}
        </button>
      }
    >
      <div className="reason-list">
        {REASONS.map((item) => (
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
        举报会进入内容审核队列，由审核员处理；同一内容重复举报会被忽略。
      </div>
    </Modal>
  );
}
