import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Paopao 灵动岛网页版
 *
 * 只在独立应用模式（standalone）+ 有刘海/挖孔的设备上显示。
 * 普通浏览器里不会出现——浏览器自己有通知中心，灵动岛是独立应用才有的交互。
 */

export type IslandState = "connecting" | "online" | "pulse" | "idle";

export interface IslandMessage {
  /** 谁发来的（显示头像首字母 + 名字） */
  name: string;
  /** 消息预览（最长 60 字） */
  preview: string;
  /** 未读数（>1 时显示小红点） */
  unread?: number;
  /** 点击灵动岛要跳到哪个路由（可选） */
  goto?: string;
}

interface DynamicIslandProps {
  state?: IslandState;
  message?: IslandMessage | null;
  /** 多少毫秒后自动折叠，默认 5 秒 */
  autoCollapseMs?: number;
  /** 点灵动岛主区域时触发 */
  onTapMessage?: (msg: IslandMessage) => void;
  /** 点 ✕ 忽略按钮 */
  onDismiss?: () => void;
  /** 点 ✓ 已读按钮 */
  onMarkRead?: () => void;
}

export function DynamicIsland({
  state = "online",
  message,
  autoCollapseMs = 5000,
  onTapMessage,
  onDismiss,
  onMarkRead,
}: DynamicIslandProps) {
  const [expanded, setExpanded] = useState(false);
  const collapsingRef = useRef(false);
  const collapseTimerRef = useRef<number | null>(null);

  /** 展开并启动自动折叠倒计时 */
  const expand = useCallback(() => {
    if (collapsingRef.current) {
      collapsingRef.current = false;
    }
    setExpanded(true);
    if (collapseTimerRef.current) window.clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = window.setTimeout(() => {
      collapsingRef.current = true;
      setExpanded(false);
    }, autoCollapseMs);
  }, [autoCollapseMs]);

  /** 手动折叠 */
  const collapse = useCallback(() => {
    collapsingRef.current = true;
    setExpanded(false);
    if (collapseTimerRef.current) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  }, []);

  /** message 变化时自动展开 */
  useEffect(() => {
    if (message) {
      expand();
    }
  }, [message, expand]);

  /** 切到别的 Tab 就收起，避免遮挡别的 App 内容 */
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") collapse();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [collapse]);

  /** 手动点一下 pill → 展开/折叠切换 */
  const toggle = useCallback(() => {
    if (expanded) collapse();
    else expand();
  }, [expanded, expand, collapse]);

  const labelText =
    state === "connecting"
      ? "连接中…"
      : state === "pulse"
        ? "新消息"
        : state === "online"
          ? "Paopao"
          : "Paopao";

  const islandClass = [
    "paopao-island",
    expanded ? "island-expanded island-message" : "",
    collapsingRef.current ? "island-collapsing" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={islandClass}
      role="status"
      aria-live="polite"
      aria-label={message ? `新消息，来自 ${message.name}` : `Paopao ${labelText}`}
    >
      <div
        className="paopao-island-pill"
        data-state={message ? "pulse" : state}
        onClick={message ? () => onTapMessage?.(message) ?? collapse() : toggle}
      >
        {/* 收起态 */}
        <span className="island-dot" aria-hidden="true" />
        <span className="island-label">{message ? "新消息" : labelText}</span>
        {message?.unread && message.unread > 0 && (
          <span className="island-badge">{message.unread > 99 ? "99+" : message.unread}</span>
        )}

        {/* 展开态 */}
        {message && (
          <div className="island-expand">
            <div className="island-content">
              <span className="island-avatar" aria-hidden="true">
                {message.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="island-text">
                <span className="island-name">{message.name}</span>
                <span className="island-msg">{message.preview}</span>
              </div>
              <div className="island-actions" role="group" aria-label="快捷操作">
                <button
                  type="button"
                  className="island-action"
                  aria-label="标记已读"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMarkRead?.();
                    collapse();
                  }}
                >
                  ✓
                </button>
                <button
                  type="button"
                  className="island-action"
                  aria-label="忽略"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDismiss?.();
                    collapse();
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
