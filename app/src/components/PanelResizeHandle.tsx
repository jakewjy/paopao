import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/**
 * 左右两栏之间的拖拽手柄。
 *
 * - `side="left"`：会话列表右侧的分隔条，向右拖变宽；
 * - `side="right"`：右侧信息栏左侧的分隔条，向左拖变宽。
 *
 * 交互：
 * - 指针按下后捕获指针，拖动实时改宽度；松手结束（宽度由上层持久化）；
 * - 双击 / 键盘 Enter 恢复默认宽度；
 * - 键盘 ← → 每次 24px，Home / End 跳到最小 / 最大；
 * - `role="separator"` + aria-valuenow 方便读屏软件与 E2E 读取当前宽度。
 */
type Props = {
  side: "left" | "right";
  width: number;
  min: number;
  max: number;
  /** 读屏标签，例如「调整会话列表宽度」。 */
  label: string;
  testId: string;
  onChange: (width: number) => void;
  onResizeStart: () => void;
  onResizeEnd: () => void;
  onReset: () => void;
};

const KEYBOARD_STEP = 24;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function PanelResizeHandle({
  side,
  width,
  min,
  max,
  label,
  testId,
  onChange,
  onResizeStart,
  onResizeEnd,
  onReset,
}: Props) {
  const [dragging, setDragging] = useState(false);
  // 按下时的起点：手指 x + 当时的宽度。拖拽期间只和起点比，避免累积误差。
  const start = useRef<{ x: number; width: number } | null>(null);

  const widthFromDelta = (deltaX: number, startWidth: number): number =>
    clamp(side === "left" ? startWidth + deltaX : startWidth - deltaX, min, max);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    start.current = { x: event.clientX, width };
    setDragging(true);
    onResizeStart();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    event.preventDefault();
    onChange(widthFromDelta(event.clientX - start.current.x, start.current.width));
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    onResizeEnd();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
    const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
    let next: number | null = null;
    if (event.key === grow) next = width + KEYBOARD_STEP;
    else if (event.key === shrink) next = width - KEYBOARD_STEP;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    else if (event.key === "Enter") {
      event.preventDefault();
      onReset();
      return;
    }
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next, min, max));
  };

  return (
    <div
      className={`panel-resizer${dragging ? " dragging" : ""}`}
      data-side={side}
      data-testid={testId}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={`拖动调整${label
        .replace(/调整/g, "")
        .replace(/宽度$/, "")
        .trim()}宽度（双击恢复默认）`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
    >
      <span className="panel-resizer-grip" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </div>
  );
}
