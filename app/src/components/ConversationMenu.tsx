import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Conversation } from "../types.ts";
import { Icon } from "./Icon";

type Props = {
  conversation: Conversation;
  /** 期望的菜单左上角位置（鼠标位置 / 长按位置），组件内会夹到视口里。 */
  x: number;
  y: number;
  onClose: () => void;
  onTogglePin: () => void;
  /** 标为未读；当前打开的会话不显示这个入口。 */
  onMarkUnread?: () => void;
  /** 打开「送礼物」弹窗；不传或群聊 / AI 会话时不显示这一项。 */
  onSendGift?: () => void;
  /** 「不显示该聊天」：只从列表隐藏，不删好友、不清聊天记录。 */
  onHide?: () => void;
};

/** 菜单和视口边缘至少留 8px。 */
const VIEWPORT_GAP = 8;
/** 首帧还没量到真实尺寸时按契约宽度估算，避免贴边时先闪到视口外。 */
const ESTIMATED_WIDTH = 168;
const ESTIMATED_HEIGHT = 120;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * 会话列表的右键 / 长按菜单。
 *
 * 用 portal 挂到 body 上：普通绝对定位会被侧栏的 overflow / backdrop-filter
 * 裁切或改变 fixed 的包含块，portal 后 position: fixed 才是相对视口。
 * 菜单打开期间：点菜单外面、按 Esc、滚动任意容器（capture）都会关闭。
 */
export function ConversationMenu({
  conversation,
  x,
  y,
  onClose,
  onTogglePin,
  onMarkUnread,
  onSendGift,
  onHide,
}: Props) {
  // 礼物只给「普通单聊好友」：群聊、文件传输助手、AI 助手会话都不能送。
  const canSendGift =
    Boolean(onSendGift) &&
    conversation.kind === "direct" &&
    !conversation.peer.isAi;
  const menuRef = useRef<HTMLDivElement>(null);
  // 夹取用 visualViewport 的真实可视尺寸：iOS 弹键盘时 innerHeight 还是布局视口
  // 高度（比可视高度大），照 innerHeight 夹会把菜单压到键盘覆盖区里。
  const viewport = () => {
    const visual = window.visualViewport;
    return {
      width: Math.round(visual?.width ?? window.innerWidth),
      height: Math.round(visual?.height ?? window.innerHeight),
    };
  };
  const [position, setPosition] = useState(() => {
    const { width, height } = viewport();
    return {
      left: clamp(x, VIEWPORT_GAP, width - ESTIMATED_WIDTH - VIEWPORT_GAP),
      top: clamp(y, VIEWPORT_GAP, height - ESTIMATED_HEIGHT - VIEWPORT_GAP),
    };
  });

  // 标题长度会影响菜单尺寸，挂载后按真实尺寸再夹一次，保证不出屏。
  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const { width, height } = viewport();
    setPosition({
      left: clamp(x, VIEWPORT_GAP, width - rect.width - VIEWPORT_GAP),
      top: clamp(y, VIEWPORT_GAP, height - rect.height - VIEWPORT_GAP),
    });
  }, [x, y]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const element = menuRef.current;
      if (
        element &&
        event.target instanceof Node &&
        element.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    const handleScroll = () => onClose();
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      className="conversation-menu"
      role="menu"
      aria-label="会话操作"
      style={{ left: position.left, top: position.top }}
    >
      <div
        className="conversation-menu-title"
        title={conversation.peer.name}
      >
        {conversation.peer.name}
      </div>
      {canSendGift ? (
        <button
          type="button"
          role="menuitem"
          data-testid="conversation-menu-send-gift"
          onClick={() => {
            onSendGift?.();
            onClose();
          }}
        >
          <Icon name="gift" size={16} />
          送礼物
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onTogglePin();
          onClose();
        }}
      >
        <Icon name="pin" size={16} />
        {conversation.pinned ? "取消置顶" : "置顶聊天"}
      </button>
      {onMarkUnread &&
      conversation.kind !== "assistant" &&
      conversation.lastMessage &&
      conversation.unreadCount === 0 ? (
        <button
          type="button"
          role="menuitem"
          data-testid="conversation-menu-mark-unread"
          onClick={() => {
            onMarkUnread();
            onClose();
          }}
        >
          <Icon name="message" size={16} />
          标为未读
        </button>
      ) : null}
      {onHide ? (
        <button
          type="button"
          role="menuitem"
          data-testid="conversation-menu-hide"
          onClick={() => {
            onHide();
            onClose();
          }}
        >
          <Icon name="eyeOff" size={16} />
          不显示该聊天
        </button>
      ) : null}
    </div>,
    document.body,
  );
}
