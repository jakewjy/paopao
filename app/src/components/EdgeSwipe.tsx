import { useEffect, useRef } from "react";

/**
 * 手机单栏的侧边滑动手势（iOS 风格）。
 *
 * - 屏幕最左侧（约 24px）向右滑：退出当前页面（聊天 → 会话列表，
 *   朋友圈 / 附近的人 / 小程序 → 回到列表）；
 * - 屏幕最右侧向左滑：往右看（列表页 → 朋友圈；和某个人的聊天 → TA 的朋友圈；
 *   群聊 → 群信息）。
 *
 * 实现要点：
 * 1. 只在触屏 + 单栏时挂监听（桌面双栏不启用，鼠标用户不受影响）；
 * 2. 手指必须在屏幕边缘起手，横向位移超过阈值才触发，纵向滑动 / 横向滚动
 *    都不受影响；命中后再 `preventDefault`，避免手势和页面滚动打架；
 * 3. 开始滑动时从对应边缘浮出一枚小箭头提示，滑过阈值后松手触发；
 * 4. 弹窗 / 图片预览 / 表情面板 / 输入框 / 游戏棋盘等自带手势的区域会
 *    在起手时排除（`data-edge-swipe-block` 或已有类名）。
 */

const EDGE_PX = 26;
const TRIGGER_PX = 68;
/** 判定为横向手势：横向位移至少是纵向的 1.1 倍。 */
const HORIZONTAL_RATIO = 1.1;

/** 这些区域在起手时直接让路：里面有自己的一套横向手势或输入行为。 */
const BLOCK_SELECTOR = [
  "[data-edge-swipe-block]",
  ".modal-overlay",
  ".drawer-overlay",
  ".photo-lightbox",
  ".image-preview",
  ".avatar-preview",
  ".composer-wrap",
  ".emoji-panel",
  ".sticker-panel",
  "textarea",
  "input",
].join(",");

type Side = "back" | "forward";

type Props = {
  enabled: boolean;
  /** 当前页面能不能退出（每次起手时重新判断，跟着页面状态走）。 */
  canBack: () => boolean;
  /** 当前页面有没有「往右看」的目的地。 */
  canForward: () => boolean;
  onBack: () => void;
  onForward: () => void;
};

export function EdgeSwipe({ enabled, canBack, canForward, onBack, onForward }: Props) {
  const hintRef = useRef<HTMLDivElement | null>(null);
  // 回调每次渲染都会变，用 ref 存最新的，监听只挂一次：
  // 否则消息/输入导致的重渲染会在手势中途重建监听，丢掉正在进行的滑动。
  const handlersRef = useRef({ canBack, canForward, onBack, onForward });
  handlersRef.current = { canBack, canForward, onBack, onForward };

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    let side: Side | null = null;
    let tracking = false;
    let startX = 0;
    let startY = 0;
    let triggered = false;

    const paint = (progress: number, current: Side) => {
      const hint = hintRef.current;
      if (!hint) return;
      hint.dataset.side = current;
      hint.style.opacity = String(Math.min(1, progress * 1.4));
      hint.style.transform = `translateY(-50%) translateX(${
        (current === "back" ? 1 : -1) * Math.min(1, progress) * 12
      }px)`;
    };

    const reset = () => {
      tracking = false;
      side = null;
      triggered = false;
      const hint = hintRef.current;
      if (hint) {
        hint.style.opacity = "0";
        hint.style.transform = "translateY(-50%)";
      }
    };

    /** 起手点是不是落在自带手势的区域里。 */
    const isBlocked = (target: Element | null): boolean => {
      if (!target || typeof target.closest !== "function") return false;
      if (target.closest(BLOCK_SELECTOR)) return true;
      // 游戏棋盘等用 touch-action: none 接管了触摸，别和它们抢。
      let node: Element | null = target;
      for (let depth = 0; depth < 8 && node && node !== document.body; depth += 1) {
        if (getComputedStyle(node).touchAction === "none") return true;
        node = node.parentElement;
      }
      return false;
    };

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      if (isBlocked(event.target as Element | null)) return;
      const touch = event.touches[0];
      const width = window.innerWidth;
      const edge = Math.max(18, Math.min(EDGE_PX, width * 0.07));
      const handlers = handlersRef.current;
      if (touch.clientX <= edge && handlers.canBack()) {
        side = "back";
      } else if (touch.clientX >= width - edge && handlers.canForward()) {
        side = "forward";
      } else {
        return;
      }
      tracking = true;
      triggered = false;
      startX = touch.clientX;
      startY = touch.clientY;
      paint(0, side);
    };

    const onMove = (event: TouchEvent) => {
      if (!tracking || !side) return;
      const touch = event.touches[0];
      if (!touch) return;
      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;
      const horizontal = side === "back" ? deltaX > 0 : deltaX < 0;
      if (!horizontal) {
        // 方向反了：当作普通触摸，还给页面滚动。
        if (Math.abs(deltaX) > 16) reset();
        return;
      }
      if (Math.abs(deltaX) < Math.abs(deltaY) * HORIZONTAL_RATIO) return;
      if (event.cancelable) event.preventDefault();
      const progress = Math.min(1, Math.abs(deltaX) / TRIGGER_PX);
      paint(progress, side);
      triggered = progress >= 1;
    };

    const onEnd = () => {
      if (!tracking) return;
      const fire = triggered;
      const current = side;
      reset();
      if (!fire || !current) return;
      const handlers = handlersRef.current;
      if (current === "back") handlers.onBack();
      else handlers.onForward();
    };

    window.addEventListener("touchstart", onStart, { passive: true, capture: true });
    window.addEventListener("touchmove", onMove, { passive: false, capture: true });
    window.addEventListener("touchend", onEnd, true);
    window.addEventListener("touchcancel", onEnd, true);
    return () => {
      window.removeEventListener("touchstart", onStart, true);
      window.removeEventListener("touchmove", onMove, true);
      window.removeEventListener("touchend", onEnd, true);
      window.removeEventListener("touchcancel", onEnd, true);
    };
  }, [enabled]);

  return (
    <div className="edge-swipe-hint" ref={hintRef} aria-hidden="true">
      <span className="edge-swipe-chevron" />
    </div>
  );
}
