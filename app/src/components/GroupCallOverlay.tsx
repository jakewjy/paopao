import { useEffect, useRef, useState } from "react";
import type { GroupCallPeer, GroupCallState } from "../hooks/useGroupCall";
import { useFloatingWindow } from "../hooks/useFloatingWindow";
import type { CallType, User } from "../types.ts";
import { formatDuration } from "../utils.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";

type Props = {
  call: GroupCallState;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  screenSharing: boolean;
  muted: boolean;
  cameraOff: boolean;
  me: User;
  onAccept: () => void;
  onReject: () => void;
  onLeave: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
};

function StreamVideo({
  stream,
  muted,
  className,
}: {
  stream: MediaStream;
  muted?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} />;
}

function PeerTile({
  peer,
  type,
  sharing,
}: {
  peer: GroupCallPeer;
  type: CallType;
  sharing: boolean;
}) {
  const showVideo = type === "video" && peer.stream;
  return (
    <div
      className={`group-call-tile ${peer.state}${sharing ? " sharing" : ""}`}
      data-peer-id={peer.user.id}
      data-peer-state={peer.state}
    >
      {showVideo ? (
        <StreamVideo
          stream={peer.stream as MediaStream}
          className={`group-call-video${sharing ? " screen" : ""}`}
        />
      ) : (
        <div className={`group-call-avatar${type === "audio" ? " audio" : ""}`}>
          <Avatar user={peer.user} size={type === "audio" ? 76 : 64} />
        </div>
      )}
      {sharing && type === "video" && (
        <span className="group-call-screen-tag">
          <Icon name="monitor" size={11} />
          共享屏幕中
        </span>
      )}
      <span className="group-call-name">
        {peer.user.name}
        {peer.state === "connecting" && <i>连接中…</i>}
        {peer.state === "failed" && <i>连接失败</i>}
      </span>
    </div>
  );
}

/** 最小化浮窗里的参与者气泡：有视频时显示视频，否则显示头像。 */
function PeekAvatar({
  user,
  stream,
  muted,
  mirrored,
}: {
  user: User;
  stream?: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
}) {
  return (
    <span className="group-call-peek-avatar">
      {stream ? (
        <StreamVideo
          stream={stream}
          muted={muted}
          className={`group-call-peek-video${mirrored ? " mirrored" : ""}`}
        />
      ) : (
        <Avatar user={user} size={34} />
      )}
    </span>
  );
}

export function GroupCallOverlay({
  call,
  localStream,
  screenStream,
  screenSharing,
  muted,
  cameraOff,
  me,
  onAccept,
  onReject,
  onLeave,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
}: Props) {
  const [seconds, setSeconds] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const floating = useFloatingWindow(minimized);

  const toggleMinimized = () => setMinimized((previous) => !previous);

  useEffect(() => {
    // 与 1:1 通话共用 [data-call] 标记：移动端关掉压在视频上的毛玻璃和背景动画。
    const root = document.documentElement;
    root.dataset.call = call.type;
    return () => {
      delete root.dataset.call;
    };
  }, [call.type]);

  useEffect(() => {
    if (!call.startedAt || call.status !== "active") {
      setSeconds(0);
      return;
    }
    const tick = () =>
      setSeconds(Math.floor((Date.now() - (call.startedAt ?? Date.now())) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [call.startedAt, call.status]);

  const groupUser: User = {
    id: `group:${call.conversationId}`,
    phone: "",
    name: call.groupName,
    avatarColor: call.groupColor,
    bio: "",
    hasPassword: false,
  };
  const incoming = call.status === "incoming";
  const ended = call.status === "ended" || call.status === "failed";
  const people = call.peers.length + 1;
  const kindLabel = call.type === "video" ? "群视频通话" : "群语音通话";
  const subtitle = ended
    ? call.error ?? "通话已结束"
    : incoming
      ? `${call.initiator.name} 邀请你加入`
      : call.status === "connecting"
        ? "正在接通…"
        : call.startedAt
          ? `${formatDuration(seconds)} · ${people} 人`
          : `${people} 人 · 等待成员加入`;
  const sharerId = call.screenSharerId;
  const otherSharing = Boolean(sharerId && sharerId !== me.id);
  const sharerName =
    sharerId === me.id
      ? "你"
      : call.peers.find((peer) => peer.user.id === sharerId)?.user.name ?? "对方";

  if (incoming) {
    return (
      <div className="call-overlay group-call-incoming">
        <div className="call-bg" />
        <header className="call-head">
          <div className="call-peer">
            <Avatar user={groupUser} size={46} />
            <div>
              <b>{call.groupName}</b>
              <span>{kindLabel}</span>
            </div>
          </div>
          <span className="call-secure">
            <Icon name="lock" size={12} />
            端到端媒体加密
          </span>
        </header>
        <div className={`call-stage${call.type === "audio" ? " audio" : ""}`}>
          <div className="call-avatar-ring pulsing">
            <Avatar user={groupUser} size={112} />
          </div>
          <h2>{kindLabel}</h2>
          <p>
            {call.initiator.name} 邀请你加入
            {call.memberCount > 0 ? ` · 群成员 ${call.memberCount} 人` : ""}
          </p>
        </div>
        <footer className="call-controls">
          <button className="call-control reject" onClick={onReject} aria-label="拒绝">
            <Icon name="phoneOff" size={24} />
          </button>
          <button className="call-control accept" onClick={onAccept} aria-label="接听">
            <Icon name={call.type === "video" ? "video" : "phone"} size={24} />
          </button>
        </footer>
      </div>
    );
  }

  return (
    <div
      ref={floating.ref}
      className={`group-call-overlay${ended ? " ended" : ""}${
        minimized ? " minimized" : ""
      }${floating.dragging ? " dragging" : ""}`}
      style={floating.style}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        if (minimized) setMinimized(false);
      }}
      data-testid="group-call"
      {...floating.handlers}
    >
      <header className="group-call-head">
        <div className="group-call-title">
          <Avatar user={groupUser} size={minimized ? 26 : 40} />
          <div>
            <b>{call.groupName}</b>
            <span>
              {kindLabel} · {subtitle}
            </span>
          </div>
        </div>
        <div className="call-head-actions">
          {!ended && (
            <button
              type="button"
              className="call-minimize"
              onClick={toggleMinimized}
              aria-label={minimized ? "还原通话窗口" : "最小化通话窗口"}
              title={minimized ? "还原通话窗口" : "最小化通话，继续聊天"}
            >
              <Icon name={minimized ? "expand" : "minimize"} size={14} />
              <span>{minimized ? "还原" : "最小化"}</span>
            </button>
          )}
          {!minimized && (
            <span className="call-secure">
              <Icon name="lock" size={12} />
              端到端媒体加密
            </span>
          )}
        </div>
      </header>

      {!ended && sharerId && (
        <div className="call-screen-badge" data-testid="screen-share-badge">
          <Icon name="monitor" size={13} />
          {sharerId === me.id ? "你正在共享屏幕" : `${sharerName} 正在共享屏幕`}
        </div>
      )}

      {ended ? (
        <div className="group-call-ended">
          <span className={`call-finished-icon${call.status === "failed" ? " error" : ""}`}>
            <Icon name={call.status === "failed" ? "phoneOff" : "check"} size={22} />
          </span>
          <p>{call.error ?? "通话已结束"}</p>
        </div>
      ) : minimized ? (
        <div className="group-call-peek" aria-label="通话参与者">
          <PeekAvatar
            user={me}
            stream={
              screenSharing
                ? screenStream
                : call.type === "video" && !cameraOff
                  ? localStream
                  : null
            }
            muted
            mirrored={!screenSharing}
          />
          {call.peers.slice(0, 3).map((peer) => (
            <PeekAvatar
              key={peer.user.id}
              user={peer.user}
              stream={call.type === "video" ? peer.stream : null}
            />
          ))}
          {call.peers.length > 3 && (
            <span className="group-call-peek-more">+{call.peers.length - 3}</span>
          )}
        </div>
      ) : (
        <div
          className={`group-call-grid count-${Math.min(people, 4)}${
            sharerId ? " sharing" : ""
          }`}
        >
          <div
            className={`group-call-tile self${screenSharing ? " sharing" : ""}`}
            data-peer-id={me.id}
            data-peer-state="connected"
          >
            {screenSharing && screenStream ? (
              <StreamVideo stream={screenStream} muted className="group-call-video screen" />
            ) : call.type === "video" && localStream && !cameraOff ? (
              <StreamVideo
                stream={localStream}
                muted
                className="group-call-video mirrored"
              />
            ) : (
              <div className={`group-call-avatar${call.type === "audio" ? " audio" : ""}`}>
                <Avatar user={me} size={call.type === "audio" ? 76 : 64} />
              </div>
            )}
            {screenSharing && call.type === "video" && (
              <span className="group-call-screen-tag">
                <Icon name="monitor" size={11} />
                共享屏幕中
              </span>
            )}
            <span className="group-call-name">
              你
              {muted && <i>已静音</i>}
              {screenSharing && <i>共享屏幕中</i>}
              {!screenSharing && call.type === "video" && cameraOff && (
                <i>摄像头已关</i>
              )}
            </span>
          </div>

          {call.peers.map((peer) => (
            <PeerTile
              key={peer.user.id}
              peer={peer}
              type={call.type}
              sharing={call.screenSharerId === peer.user.id}
            />
          ))}

          {call.peers.length === 0 && (
            <div className="group-call-waiting">
              <i className="group-call-waiting-dot" />
              等待成员加入…
            </div>
          )}
        </div>
      )}

      {!ended && (
        <footer className="call-controls group-call-controls">
          <button
            className={`call-control${muted ? " on" : ""}`}
            onClick={onToggleMute}
            aria-label={muted ? "取消静音" : "静音"}
          >
            <Icon name={muted ? "micOff" : "mic"} size={22} />
          </button>
          {call.type === "video" && (
            <button
              className={`call-control${cameraOff ? " on" : ""}`}
              onClick={onToggleCamera}
              disabled={screenSharing}
              title={screenSharing ? "共享屏幕时摄像头已暂停" : undefined}
              aria-label={cameraOff ? "打开摄像头" : "关闭摄像头"}
            >
              <Icon name={cameraOff ? "cameraOff" : "camera"} size={22} />
            </button>
          )}
          {call.type === "video" && call.status === "active" && (
            <button
              className={`call-control share${screenSharing ? " on" : ""}`}
              onClick={onToggleScreenShare}
              disabled={otherSharing}
              title={
                otherSharing
                  ? `${sharerName} 正在共享屏幕`
                  : screenSharing
                    ? "停止共享屏幕"
                    : "共享屏幕"
              }
              aria-label={screenSharing ? "停止共享屏幕" : "共享屏幕"}
            >
              <Icon name="monitor" size={22} />
            </button>
          )}
          <button className="call-control hangup" onClick={onLeave} aria-label="挂断">
            <Icon name="phoneOff" size={24} />
          </button>
        </footer>
      )}
    </div>
  );
}
