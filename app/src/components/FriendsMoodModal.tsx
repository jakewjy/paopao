import { useEffect, useState } from "react";
import { moodNeedsCare } from "../../../shared/moods.ts";
import { MOOD_CARE_PRESETS } from "../moodCare.ts";
import type { Conversation } from "../types.ts";
import { formatMoodRemaining } from "../utils.ts";
import { Avatar } from "./Avatar";
import { MoodTag, useActiveMood } from "./MoodChip";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  conversations: Conversation[];
  onClose: () => void;
  /** 把一句关心当作普通文本消息发给好友；失败时可以抛出错误。 */
  onCare: (peerId: string, text: string) => Promise<void> | void;
  /** 跳到和这个好友的聊天。 */
  onOpenChat: (conversationId: string) => void;
};

/**
 * 好友心情面板（心情 2.0）。
 *
 * 只展示单聊好友里「此刻有未过期心情」的人：
 * - 低落 / 烦躁归到「此刻需要一句关心」，排在前面；
 * - 其余归到「状态不错」；
 * - 点「关心一下」展开 4 句预设关心语，选中后走普通文本消息发送，不新增任何网络请求。
 *
 * 行组件内部用 useActiveMood，12 小时到点会自动消失，不需要等下一次刷新。
 */
export function FriendsMoodModal({
  open,
  conversations,
  onClose,
  onCare,
  onOpenChat,
}: Props) {
  // 面板开着时也要能感知「12 小时到点」，每 30 秒重算一次分组。
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const withMood = conversations.filter(
    (conversation) =>
      conversation.kind === "direct" &&
      conversation.peer.mood &&
      conversation.peer.mood.expiresAt > now,
  );
  const careFriends = withMood.filter((conversation) =>
    moodNeedsCare(conversation.peer.mood),
  );
  const otherFriends = withMood.filter(
    (conversation) => !moodNeedsCare(conversation.peer.mood),
  );
  const careCount = careFriends.length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="好友心情"
      subtitle="看看谁需要一句关心"
      width="sm"
    >
      <div className="friends-mood" data-testid="friends-mood">
        {withMood.length === 0 ? (
          <div className="friends-mood-empty">
            <span className="friends-mood-empty-emoji" aria-hidden="true">
              🫂
            </span>
            <div>
              <b>好友们还没记录心情，先看看自己的？</b>
              <small>设置心情后，好友也能在这里看到你。</small>
            </div>
          </div>
        ) : (
          <>
            {careCount > 0 && (
              <section className="friends-mood-group" data-tone="negative">
                <div className="friends-mood-group-title">
                  <b>此刻需要一句关心</b>
                  <span>{careCount} 位</span>
                </div>
                {careFriends.map((conversation) => (
                  <FriendsMoodRow
                    key={conversation.id}
                    conversation={conversation}
                    onCare={onCare}
                    onOpenChat={onOpenChat}
                  />
                ))}
              </section>
            )}
            {otherFriends.length > 0 && (
              <section className="friends-mood-group" data-tone="other">
                <div className="friends-mood-group-title">
                  <b>状态不错</b>
                  <span>{otherFriends.length} 位</span>
                </div>
                {otherFriends.map((conversation) => (
                  <FriendsMoodRow
                    key={conversation.id}
                    conversation={conversation}
                    onCare={onCare}
                    onOpenChat={onOpenChat}
                  />
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function FriendsMoodRow({
  conversation,
  onCare,
  onOpenChat,
}: {
  conversation: Conversation;
  onCare: Props["onCare"];
  onOpenChat: Props["onOpenChat"];
}) {
  const peer = conversation.peer;
  const mood = useActiveMood(conversation.peer.mood);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [sendingIndex, setSendingIndex] = useState<number | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 心情可能刚好在面板打开期间过期：整行隐藏，不留一个空壳。
  if (!mood) return null;

  const send = async (index: number) => {
    if (sendingIndex !== null) return;
    const text = MOOD_CARE_PRESETS[index];
    if (!text) return;
    setSendingIndex(index);
    setError(null);
    try {
      await onCare(peer.id, text);
      setSent(true);
      setPresetsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "关心没有发出去，再试一次？");
    } finally {
      setSendingIndex(null);
    }
  };

  return (
    <div
      className="friends-mood-row"
      data-peer-id={peer.id}
      data-sent={sent ? "true" : undefined}
    >
      {/* 心情标签已经单列展示，头像不再重复挂一个；头像仍可点开大图。 */}
      <Avatar user={peer} size={38} viewable showMood={false} />
      <div className="friends-mood-main">
        <div className="friends-mood-line">
          <b className="friends-mood-name">{peer.name}</b>
          <MoodTag mood={mood} />
          <span className="friends-mood-remaining">
            {formatMoodRemaining(mood.expiresAt)}
          </span>
        </div>
        {mood.note && <p className="friends-mood-note">“{mood.note}”</p>}

        <div className="friends-mood-actions">
          {presetsOpen ? (
            <div
              className="friends-mood-presets"
              role="group"
              aria-label={`选择一句关心发给${peer.name}`}
            >
              {MOOD_CARE_PRESETS.map((text, index) => (
                <button
                  key={text}
                  type="button"
                  className="friends-mood-preset"
                  data-testid={`care-preset-${peer.id}-${index}`}
                  aria-label={`发送关心：${text}`}
                  disabled={sendingIndex !== null}
                  onClick={() => void send(index)}
                >
                  {sendingIndex === index ? "发送中…" : text}
                </button>
              ))}
              <button
                type="button"
                className="friends-mood-preset-cancel"
                aria-label="收起关心语"
                onClick={() => setPresetsOpen(false)}
              >
                收起
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="ghost-btn compact friends-mood-care"
              data-testid={`care-${peer.id}`}
              aria-label={sent ? `再发一句关心给${peer.name}` : `关心一下${peer.name}`}
              onClick={() => {
                setPresetsOpen(true);
                setError(null);
              }}
            >
              {sent ? "再发一句" : "关心一下"}
            </button>
          )}
          <button
            type="button"
            className="ghost-btn compact friends-mood-chat"
            data-testid={`open-chat-${peer.id}`}
            aria-label={`去和${peer.name}聊天`}
            onClick={() => onOpenChat(conversation.id)}
          >
            去聊天
          </button>
        </div>

        {sent && (
          <span className="friends-mood-sent" data-testid={`care-sent-${peer.id}`}>
            已送达 🫂
          </span>
        )}
        {error && <p className="friends-mood-error">{error}</p>}
      </div>
    </div>
  );
}
