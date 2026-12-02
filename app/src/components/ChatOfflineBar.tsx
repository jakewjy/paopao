import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon";
import { getWsStatus, subscribeWsStatus } from "../ws";

/**
 * 浏览器层面是否在线。
 *
 * 只作为「断网条」的第二个信号源，不参与消息发送判定：CDP 模拟断网、Wi-Fi
 * 被拔掉这类场景里，WebSocket 往往要过几秒才 onclose，但 `navigator.onLine`
 * 会立刻变 false（并派发 offline 事件），用户能马上看到提示。
 * WS 状态和 navigator.onLine 任何一个说「没连上」，就显示断网条。
 */
function useBrowserOnline(): boolean {
  const [online, setOnline] = useState(() => {
    if (typeof navigator === "undefined") return true;
    return navigator.onLine !== false;
  });

  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    // 挂载时补一次：组件挂载前可能已经掉线。
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}

/**
 * 聊天区顶部的连接状态细条（chat-head 下方 / 消息区上方）。
 *
 * - WS 正在重连：`正在重新连接…`
 * - WS 断开或浏览器离线：`网络已断开，消息将在恢复后发送`
 * - 连接正常且在线：不渲染（不占高度）
 *
 * 断网期间发出的消息本身的角标由 ChatView 的 `.message-delivery-label` 负责
 * （`message.queued` →「等待网络」、`message.pending` →「发送中」）。
 */
export function ChatOfflineBar() {
  const wsStatus = useSyncExternalStore(
    subscribeWsStatus,
    getWsStatus,
    getWsStatus,
  );
  const online = useBrowserOnline();

  if (wsStatus === "open" && online) return null;

  // 浏览器明确离线时，即使 WS 恰好还挂在 "connecting" 也按「已断开」说，
  // 避免「正在重新连接…」一直转却没有网络。
  const reconnecting = online && wsStatus === "connecting";
  const text = reconnecting
    ? "正在重新连接…"
    : "网络已断开，消息将在恢复后发送";

  return (
    <div
      className={`chat-offline-bar${reconnecting ? " reconnecting" : " offline"}`}
      data-testid="offline-bar"
      role="status"
      aria-live="polite"
    >
      <span className="chat-offline-icon" aria-hidden="true">
        <Icon name={reconnecting ? "refresh" : "globe"} size={13} />
      </span>
      <span className="chat-offline-text">{text}</span>
    </div>
  );
}
