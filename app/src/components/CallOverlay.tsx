import { useEffect, useRef, useState } from "react";
import type { CallState } from "../types.ts";
import { useFloatingWindow } from "../hooks/useFloatingWindow";
import { formatDuration } from "../utils.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";

type Props = {
  call: CallState;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  screenStream: MediaStream | null;
  screenSharing: boolean;
  remoteSharing: boolean;
  muted: boolean;
  cameraOff: boolean;
  onAccept: () => void;
  onReject: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
};

export function CallOverlay({
  call,
  localStream,
  remoteStream,
  screenStream,
  screenSharing,
  remoteSharing,
  muted,
  cameraOff,
  onAccept,
  onReject,
  onEnd,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
}: Props) {
  const remoteRef = useRef<HTMLVideoElement>(null);
  const localRef = useRef<HTMLVideoElement>(null);
  const [seconds, setSeconds] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const floating = useFloatingWindow(minimized);

  const toggleMinimized = () => setMinimized((previous) => !previous);

  useEffect(() => {
    // 通话期间给 <html> 打标记：移动端据此关掉压在视频上的毛玻璃/背景动画，
    // 避免 GPU 合成与 WebRTC 编码抢资源（详见 styles.css 的 [data-call] 规则）。
    const root = document.documentElement;
    root.dataset.call = call.type;
    return () => {
      delete root.dataset.call;
    };
  }, [call.type]);

  useEffect(() => {
    if (remoteRef.current) remoteRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    // The local <video> only exists once the call reaches connecting/active;
    // re-run when the status changes so the stream is attached on mount.
    if (localRef.current) {
      localRef.current.srcObject = screenSharing ? screenStream : localStream;
    }
  }, [localStream, screenStream, screenSharing, call.status]);

  useEffect(() => {
    if (call.status !== "active" || !call.startedAt) {
      setSeconds(0);
      return;
    }
    const tick = () => setSeconds(Math.floor((Date.now() - (call.startedAt ?? Date.now())) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [call.status, call.startedAt]);

  const incoming = call.status === "incoming";
  const ringing = call.status === "calling" || call.status === "ringing";
  // 主叫：对方离线时服务端会把来电保留更久，等对方打开 App 后自动响铃。
  const waitingOffline =
    ringing && call.direction === "outgoing" && call.peerOffline === true;
  const connecting = call.status === "connecting";
  const active = call.status === "active";
  const finished = call.status === "ended" || call.status === "failed";
  // 不支持 getDisplayMedia 的浏览器（iOS Safari 等）没有共享能力；
  // 按钮仍然显示但禁用，并用 title 说明原因，避免用户以为功能被删了。
  const canShareScreen =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const shareTitle = !canShareScreen
    ? "当前浏览器不支持共享屏幕"
    : !active
      ? "接通后才能共享屏幕"
      : remoteSharing
        ? `${call.peer.name} 正在共享屏幕`
        : screenSharing
          ? "停止共享屏幕"
          : "共享屏幕";

  const subtitle = finished
    ? call.error ?? "通话已结束"
    : active
      ? formatDuration(seconds)
      : incoming
        ? call.type === "video"
          ? "邀请你视频通话"
          : "邀请你语音通话"
        : connecting
          ? "正在接通…"
          : waitingOffline
            ? call.peerCanReceivePush === false
              ? "对方不在线，可能收不到来电提醒…"
              : "对方不在线，已发送来电提醒…"
            : "正在呼叫…";

  return (
    <div
      ref={floating.ref}
      className={`call-overlay${call.type === "video" ? " video" : " audio"}${
        active ? " active" : ""
      }${minimized ? " minimized" : ""}${floating.dragging ? " dragging" : ""}`}
      style={floating.style}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        if (minimized) setMinimized(false);
      }}
      {...floating.handlers}
    >
      <div className="call-bg" />
      {call.type === "video" ? (
        <video
          ref={remoteRef}
          className={`call-remote${active && remoteStream ? " visible" : ""}${
            remoteSharing ? " screen" : ""
          }`}
          autoPlay
          playsInline
        />
      ) : (
        <video ref={remoteRef} className="call-remote-audio" autoPlay playsInline />
      )}

      <header className="call-head">
        <div className="call-peer">
          <Avatar user={call.peer} size={minimized ? 28 : 46} />
          <div style={waitingOffline ? { minWidth: 0 } : undefined}>
            <b>{call.peer.name}</b>
            <span
              style={
                waitingOffline
                  ? {
                      // 离线等待的副标题更长，窄屏上截断，别顶到右侧的加密标识。
                      maxWidth: "min(46vw, 220px)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }
                  : undefined
              }
            >
              {subtitle}
            </span>
          </div>
        </div>
        <div className="call-head-actions">
          {!incoming && !finished && (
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

      {active && (remoteSharing || screenSharing) && (
        <div className="call-screen-badge" data-testid="screen-share-badge">
          <Icon name="monitor" size={13} />
          {screenSharing ? "你正在共享屏幕" : `${call.peer.name} 正在共享屏幕`}
        </div>
      )}

      {(!active || call.type === "audio" || !remoteStream) && (
        <div className={`call-stage${call.type === "audio" ? " audio" : ""}`}>
          <div className={`call-avatar-ring${ringing || connecting ? " pulsing" : ""}`}>
            <Avatar user={call.peer} size={112} />
          </div>
          <h2>
            {finished
              ? call.status === "failed"
                ? "通话失败"
                : "通话结束"
              : active
                ? "通话中"
                : incoming
                  ? "来电"
                  : connecting
                    ? "正在接通"
                    : "正在呼叫"}
          </h2>
          <p>{subtitle}</p>
          {waitingOffline && (
            <small
              data-testid="call-offline-hint"
              style={{
                display: "block",
                maxWidth: "min(300px, 78vw)",
                fontSize: 11,
                lineHeight: 1.6,
                color: "rgba(255, 255, 255, 0.42)",
                textAlign: "center",
              }}
            >
              {call.peerCanReceivePush === false
                ? "对方还没开启「离线提醒」，关掉页面或锁屏时可能收不到通知。对方打开 Paopao后会自动响铃，可以直接接听"
                : "对方打开 Paopao后会自动响铃，可以直接接听"}
            </small>
          )}
        </div>
      )}

      {(active || connecting) && call.type === "video" && localStream && (
        <video
          ref={localRef}
          className={`call-local${cameraOff && !screenSharing ? " camera-off" : ""}${
            screenSharing ? " sharing" : ""
          }`}
          autoPlay
          playsInline
          muted
        />
      )}

      {finished && (
        <div className="call-finished">
          <span className={`call-finished-icon${call.status === "failed" ? " error" : ""}`}>
            <Icon name={call.status === "failed" ? "phoneOff" : "check"} size={22} />
          </span>
          <p>{call.error ?? "通话已结束"}</p>
        </div>
      )}

      <footer className="call-controls">
        {incoming ? (
          <>
            <button className="call-control reject" onClick={onReject} aria-label="拒绝">
              <Icon name="phoneOff" size={24} />
            </button>
            <button className="call-control accept" onClick={onAccept} aria-label="接听">
              <Icon name={call.type === "video" ? "video" : "phone"} size={24} />
            </button>
          </>
        ) : finished ? null : (
          <>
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
            {call.type === "video" && !finished && (
              <button
                className={`call-control share${screenSharing ? " on" : ""}`}
                onClick={onToggleScreenShare}
                disabled={!canShareScreen || !active || remoteSharing}
                aria-label={screenSharing ? "停止共享屏幕" : "共享屏幕"}
                title={shareTitle}
              >
                <Icon name="monitor" size={22} />
              </button>
            )}
            <button className="call-control hangup" onClick={onEnd} aria-label="挂断">
              <Icon name="phoneOff" size={24} />
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
