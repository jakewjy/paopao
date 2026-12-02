import { useEffect, useState } from "react";
import { AI_RETORT_OPTIONS, type AutoReplyRetort } from "../ai";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

export type AiRetortConfirmMode = "settings" | "prompt" | "takeover";

type Props = {
  open: boolean;
  mode: AiRetortConfirmMode;
  /** prompt 模式下：是「刷屏骂」还是普通「骂你」。 */
  flood?: boolean;
  defaultLevel: AutoReplyRetort;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (level: AutoReplyRetort) => void;
};

/** 开启对骂前必须经过的确认弹窗（每次开启都问一次）。 */
const LEVELS: AutoReplyRetort[] = ["mild", "sharp", "breakdown", "sarcasm", "savage"];

const COPY: Record<
  AiRetortConfirmMode,
  { title: string; subtitle: string; lead: string; confirm: string }
> = {
  settings: {
    title: "开启对骂功能？",
    subtitle: "每次开启前都会先问你",
    lead: "开启后，对方骂你时 AI 会用你的账号替你回击。回击用哪个档位，由你在下面选；随时可以回到「不回」关掉。",
    confirm: "开启对骂",
  },
  prompt: {
    title: "要开启对骂功能吗？",
    subtitle: "检测到对方在骂你",
    lead: "开启后 AI 会接管回骂 30 分钟，并先把刚才那条替你回击掉；这 30 分钟内对方再骂会自动接。",
    confirm: "开启并回击",
  },
  takeover: {
    title: "确认接管回骂？",
    subtitle: "开启前先问你一次",
    lead: "开启后 30 分钟内，对方一骂 AI 就自动回击，不用你在线；顶部会显示接管状态，随时可以结束。",
    confirm: "确认接管",
  },
};

export function AiRetortConfirmModal({
  open,
  mode,
  flood,
  defaultLevel,
  busy,
  onClose,
  onConfirm,
}: Props) {
  const fallbackLevel: AutoReplyRetort = defaultLevel === "off" ? "sharp" : defaultLevel;
  const [level, setLevel] = useState<AutoReplyRetort>(fallbackLevel);

  useEffect(() => {
    if (open) setLevel(fallbackLevel);
  }, [open, fallbackLevel]);

  const copy = COPY[mode];
  const subtitle = mode === "prompt" && flood ? "检测到对方在刷屏骂你" : copy.subtitle;

  return (
    <Modal
      open={open}
      title={copy.title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <div className="ai-retort-confirm-footer">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            data-testid="ai-retort-confirm-ok"
            onClick={() => onConfirm(level)}
            disabled={busy}
          >
            {busy ? "处理中…" : copy.confirm}
          </button>
        </div>
      }
    >
      <div className="ai-retort-confirm" data-testid="ai-retort-confirm">
        <p className="ai-retort-confirm-lead">
          <Icon name="spark" size={13} /> {copy.lead}
        </p>
        <div className="ai-retort-confirm-label">回击档位</div>
        <div className="ai-auto-chips">
          {LEVELS.map((id) => {
            const option = AI_RETORT_OPTIONS.find((item) => item.id === id);
            return (
              <button
                key={id}
                type="button"
                className={`ai-auto-chip${level === id ? " on" : ""}`}
                data-testid={`ai-retort-confirm-level-${id}`}
                disabled={busy}
                onClick={() => setLevel(id)}
              >
                {option?.label ?? id}
              </button>
            );
          })}
        </div>
        <small className="ai-auto-hint">
          {AI_RETORT_OPTIONS.find((item) => item.id === level)?.hint}
        </small>
        <small className="ai-retort-confirm-note">
          对骂内容是用你的账号发出的，对方截图 / 举报都可能算在你头上；建议只对主动挑衅的人用。关闭入口：AI 自动回复 → 被骂时回击 → 不回。
        </small>
      </div>
    </Modal>
  );
}
