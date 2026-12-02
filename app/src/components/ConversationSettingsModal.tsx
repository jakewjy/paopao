import { useEffect, useState } from "react";
import type { Conversation } from "../types.ts";
import {
  formatMuteUntil,
  isConversationMuted,
  muteStatusLabel,
} from "../utils.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  conversation: Conversation | null;
  onClose: () => void;
  /** 保存免打扰：muteUntil 为空表示永久免打扰。 */
  onSave: (muted: boolean, muteUntil?: number | null) => Promise<void>;
  /** 置顶 / 取消置顶当前会话。 */
  onSavePinned: (pinned: boolean) => Promise<void>;
  /** 特别关心：只对单聊显示。 */
  onSavePriority?: (priority: boolean) => Promise<void>;
};

const DURATIONS: Array<{ key: string; label: string; ms: number }> = [
  { key: "1h", label: "1 小时", ms: 60 * 60 * 1000 },
  { key: "8h", label: "8 小时", ms: 8 * 60 * 60 * 1000 },
  { key: "1d", label: "1 天", ms: 24 * 60 * 60 * 1000 },
];

/**
 * 群聊 / 单聊通用的免打扰设置。
 *
 * 免打扰只影响「我」：不弹系统通知、不播放提示音，会话列表用小红点代替数字。
 * 消息照常接收，对方完全无感；换设备登录也会同步。
 */
export function ConversationSettingsModal({
  open,
  conversation,
  onClose,
  onSave,
  onSavePinned,
  onSavePriority,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [priorityBusy, setPriorityBusy] = useState(false);
  // 置顶开关单独一个 busy：和免打扰 / 特别关心互不影响，连点也不会重复提交。
  const [pinnedBusy, setPinnedBusy] = useState(false);
  // 记录用户刚选的时长，只用于高亮；null 表示「保持当前限时设置」。
  const [durationKey, setDurationKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    setPriorityBusy(false);
    setPinnedBusy(false);
    setDurationKey(
      conversation && !conversation.muteUntil ? "forever" : null,
    );
  }, [open, conversation?.id]);

  if (!conversation) return null;
  const muted = isConversationMuted(conversation);
  const isGroup = conversation.kind === "group";
  const priority = Boolean(conversation.priority);
  const pinned = Boolean(conversation.pinned);

  const togglePinned = async () => {
    if (pinnedBusy) return;
    setPinnedBusy(true);
    try {
      await onSavePinned(!pinned);
    } catch {
      // App 已经 toast 了具体原因，这里保持弹窗打开方便重试。
    } finally {
      setPinnedBusy(false);
    }
  };

  const apply = async (nextMuted: boolean, muteUntil?: number | null) => {
    if (busy) return;
    setBusy(true);
    try {
      await onSave(nextMuted, muteUntil);
    } catch {
      // App 已经 toast 了具体原因，这里保持弹窗打开方便重试。
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isGroup ? "群聊免打扰" : "消息免打扰"}
      subtitle={isGroup ? "群消息照常接收，只是不打扰你" : "消息照常接收，只是不打扰你"}
      width="sm"
      footer={
        <div className="conversation-settings-foot">
          <button className="primary-btn" onClick={onClose} disabled={busy}>
            完成
          </button>
        </div>
      }
    >
      <div className="conversation-settings">
        <section className="conversation-settings-head">
          <Avatar
            user={conversation.peer}
            size={52}
            ring={conversation.isPartner}
            viewable
          />
          <div>
            <h3>{conversation.peer.name}</h3>
            <p>
              {isGroup
                ? `群聊 · ${conversation.memberCount} 人`
                : conversation.isPartner
                  ? "情侣会话"
                  : "单聊"}
              <span>·</span>
              <em className={muted ? "muted" : undefined}>
                {muted ? "免打扰中" : "正常提醒"}
              </em>
            </p>
          </div>
        </section>

        <div className="conversation-settings-row pin-setting">
          <div className="conversation-settings-copy">
            <b>置顶聊天</b>
            <small>置顶后会固定到会话列表最上方，只对自己生效。</small>
          </div>
          <button
            className={`moment-switch${pinned ? " on" : ""}`}
            onClick={() => {
              void togglePinned();
            }}
            disabled={pinnedBusy}
            aria-pressed={pinned}
            aria-label={pinned ? "取消置顶聊天" : "开启置顶聊天"}
          >
            <i />
          </button>
        </div>

        <div className="conversation-settings-row">
          <div className="conversation-settings-copy">
            <b>{isGroup ? "群聊免打扰" : "个人免打扰"}</b>
            <small>
              开启后，新消息不再弹出系统通知和提示音；会话列表只显示小红点，
              角标也不会计入这个会话。
            </small>
          </div>
          <button
            className={`moment-switch${muted ? " on" : ""}`}
            onClick={() => {
              setDurationKey(muted ? null : "forever");
              void apply(!muted, null);
            }}
            disabled={busy}
            aria-pressed={muted}
            aria-label={muted ? "关闭消息免打扰" : "开启消息免打扰"}
          >
            <i />
          </button>
        </div>

        {muted ? (
          <div className="conversation-settings-duration">
            <div className="conversation-settings-status">
              <Icon name="bellOff" size={14} />
              <span>{muteStatusLabel(conversation)}</span>
            </div>
            <span className="conversation-settings-duration-label">
              改成限时免打扰
            </span>
            <div className="conversation-settings-chips">
              {DURATIONS.map((duration) => (
                <button
                  key={duration.key}
                  onClick={() => {
                    setDurationKey(duration.key);
                    void apply(true, Date.now() + duration.ms);
                  }}
                  disabled={busy}
                  className={durationKey === duration.key ? "active" : undefined}
                >
                  {duration.label}
                </button>
              ))}
              <button
                onClick={() => {
                  setDurationKey("forever");
                  void apply(true, null);
                }}
                disabled={busy}
                className={durationKey === "forever" ? "active" : undefined}
              >
                永久
              </button>
            </div>
            {conversation.muteUntil !== undefined ? (
              <p className="conversation-settings-hint">
                将在 {formatMuteUntil(conversation.muteUntil)} 自动恢复提醒
              </p>
            ) : (
              <p className="conversation-settings-hint">
                永久免打扰会一直保持，直到你手动关闭。
              </p>
            )}
          </div>
        ) : (
          <p className="conversation-settings-hint">
            正在正常提醒。开启后，对方的体验不受影响，也不会看到你设置了免打扰。
          </p>
        )}

        {!isGroup && onSavePriority && (
          <div className="conversation-settings-row priority-setting">
            <div className="conversation-settings-copy">
              <b>特别关心</b>
              <small>
                开启后，即使这个会话开着免打扰，新消息也会弹通知并带专属提示音；
                错过的消息会汇总到「提醒中心 → 特别关心」。
              </small>
            </div>
            <button
              className={`moment-switch${priority ? " on" : ""}`}
              onClick={async () => {
                if (priorityBusy) return;
                setPriorityBusy(true);
                try {
                  await onSavePriority(!priority);
                } catch {
                  // App 已经 toast 了具体原因。
                } finally {
                  setPriorityBusy(false);
                }
              }}
              disabled={priorityBusy}
              aria-pressed={priority}
              aria-label={priority ? "关闭特别关心" : "开启特别关心"}
            >
              <i />
            </button>
          </div>
        )}

        <div className="modal-note">
          <Icon name="shield" size={15} />
          免打扰是个人设置，只对当前账号生效；群聊里的其他成员仍会正常收到提醒。
        </div>
      </div>
    </Modal>
  );
}
