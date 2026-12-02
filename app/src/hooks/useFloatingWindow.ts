import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

const EDGE = 8;

type Position = { left: number; top: number };

/**
 * 通话最小化浮窗的拖动定位。
 *
 * 默认位置交给 CSS（右下角）；一旦用户拖动，就改用 left/top 并限制在视口内。
 * 只在 active（小窗状态）时响应指针事件，展开回全屏后不会残留样式。
 */
export function useFloatingWindow(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragOffset = useRef<{ x: number; y: number } | null>(null);

  const measure = useCallback(() => {
    const element = ref.current;
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      maxLeft: Math.max(EDGE, window.innerWidth - rect.width - EDGE),
      maxTop: Math.max(EDGE, window.innerHeight - rect.height - EDGE),
    };
  }, []);

  const keepInView = useCallback(() => {
    const box = measure();
    if (!box) return;
    setPosition((current) => {
      if (!current) return current;
      const left = Math.min(current.left, box.maxLeft);
      const top = Math.min(current.top, box.maxTop);
      return left === current.left && top === current.top ? current : { left, top };
    });
  }, [measure]);

  useEffect(() => {
    if (!active) {
      dragOffset.current = null;
      setDragging(false);
      return;
    }
    window.addEventListener("resize", keepInView);
    return () => window.removeEventListener("resize", keepInView);
  }, [active, keepInView]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!active || event.button !== 0) return;
      if ((event.target as HTMLElement).closest("button, a, input, textarea, select")) {
        return;
      }
      const element = ref.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      dragOffset.current = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 个别情况下（指针已释放、浏览器限制）会抛错；不影响后续拖动。
      }
      // 先把当前右下角锚定的位置固化成 left/top，避免第一次移动时跳变。
      setPosition({ left: rect.left, top: rect.top });
      setDragging(true);
    },
    [active],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const offset = dragOffset.current;
      if (!offset) return;
      const box = measure();
      if (!box) return;
      const left = Math.min(Math.max(EDGE, event.clientX - offset.x), box.maxLeft);
      const top = Math.min(Math.max(EDGE, event.clientY - offset.y), box.maxTop);
      setPosition({ left, top });
    },
    [measure],
  );

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOffset.current) return;
    dragOffset.current = null;
    setDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 指针已经释放时忽略。
    }
  }, []);

  const style: CSSProperties | undefined =
    active && position ? { left: position.left, top: position.top } : undefined;

  return {
    ref,
    dragging,
    style,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
    },
  };
}
