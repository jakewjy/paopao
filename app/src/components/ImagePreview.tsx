import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "./Icon";

type Point = { x: number; y: number };

type View = {
  scale: number;
  x: number;
  y: number;
};

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const STEP = 0.25;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * 图片预览：滚轮 / 双指缩放、双击放大、放大后拖动查看、90° 旋转。
 * 手势都限制在预览层内，不会触发外层「点空白关闭」。
 */
export function ImagePreview({
  url,
  name,
  onError,
}: {
  url: string;
  name: string;
  onError: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const pointers = useRef<Map<number, Point>>(new Map());
  const dragStart = useRef<{ pointer: Point; view: View } | null>(null);
  const pinchStart = useRef<{ distance: number; view: View; mid: Point } | null>(null);
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [gesturing, setGesturing] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setView({ scale: 1, x: 0, y: 0 });
    setRotation(0);
    setLoaded(false);
    pointers.current.clear();
    dragStart.current = null;
    pinchStart.current = null;
  }, [url]);

  const viewRef = useRef(view);
  viewRef.current = view;

  /** 把缩放锚定在屏幕上的某个点（相对舞台中心），避免放大后内容跑出视野。 */
  const zoomAt = (nextScale: number, anchorX: number, anchorY: number) => {
    setView((current) => {
      const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      if (Math.abs(scale - current.scale) < 0.001) return current;
      if (scale === MIN_SCALE) return { scale, x: 0, y: 0 };
      const ratio = scale / current.scale;
      const x = anchorX - (anchorX - current.x) * ratio;
      const y = anchorY - (anchorY - current.y) * ratio;
      const limitX = 240 * scale;
      const limitY = 240 * scale;
      return {
        scale,
        x: clamp(x, -limitX, limitX),
        y: clamp(y, -limitY, limitY),
      };
    });
  };

  const zoomBy = (delta: number) => {
    setView((current) => {
      const scale = clamp(current.scale + delta, MIN_SCALE, MAX_SCALE);
      if (scale === current.scale) return current;
      return scale === MIN_SCALE ? { scale, x: 0, y: 0 } : { ...current, scale };
    });
  };

  const reset = () => {
    setView({ scale: 1, x: 0, y: 0 });
    setRotation(0);
  };

  // 滚轮缩放用原生监听，React 的合成事件在部分浏览器里是 passive，preventDefault 会失效。
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const anchorX = event.clientX - rect.left - rect.width / 2;
      const anchorY = event.clientY - rect.top - rect.height / 2;
      const current = viewRef.current.scale;
      const next = current * Math.exp(-event.deltaY * 0.0015);
      zoomAt(next, anchorX, anchorY);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
    // zoomAt 只依赖 setState，放到 effect 外固定引用即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pointerPosition = (event: ReactPointerEvent<HTMLDivElement>): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    return {
      x: event.clientX - (rect?.left ?? 0) - (rect?.width ?? 0) / 2,
      y: event.clientY - (rect?.top ?? 0) - (rect?.height ?? 0) / 2,
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = pointerPosition(event);
    pointers.current.set(event.pointerId, point);
    setGesturing(true);

    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      pinchStart.current = {
        distance: Math.max(1, distance(a, b)),
        view: viewRef.current,
        mid: midpoint(a, b),
      };
      dragStart.current = null;
    } else if (pointers.current.size === 1) {
      dragStart.current = { pointer: point, view: viewRef.current };
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const point = pointerPosition(event);
    pointers.current.set(event.pointerId, point);

    if (pointers.current.size >= 2 && pinchStart.current) {
      event.preventDefault();
      const [a, b] = Array.from(pointers.current.values());
      const start = pinchStart.current;
      const ratio = distance(a, b) / start.distance;
      const scale = clamp(start.view.scale * ratio, MIN_SCALE, MAX_SCALE);
      const mid = midpoint(a, b);
      // 以双指中点为锚点缩放，同时跟随手指移动。
      const anchorX = start.mid.x;
      const anchorY = start.mid.y;
      const adjusted = start.view.scale === 0 ? scale : scale / start.view.scale;
      const x = mid.x - (anchorX - start.view.x) * adjusted;
      const y = mid.y - (anchorY - start.view.y) * adjusted;
      setView({
        scale,
        x: scale <= 1 ? 0 : clamp(x, -240 * scale, 240 * scale),
        y: scale <= 1 ? 0 : clamp(y, -240 * scale, 240 * scale),
      });
      return;
    }

    if (pointers.current.size === 1 && dragStart.current) {
      const start = dragStart.current;
      // 1x 且没有旋转时图片完整居中，不需要拖动；旋转 90° 后允许拖动查看被裁掉的部分。
      if (start.view.scale <= 1 && rotation % 180 === 0) return;
      const dx = point.x - start.pointer.x;
      const dy = point.y - start.pointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) event.preventDefault();
      setView({
        ...start.view,
        x: clamp(start.view.x + dx, -240 * start.view.scale, 240 * start.view.scale),
        y: clamp(start.view.y + dy, -240 * start.view.scale, 240 * start.view.scale),
      });
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinchStart.current = null;
    if (pointers.current.size === 1) {
      const [remaining] = Array.from(pointers.current.values());
      dragStart.current = { pointer: remaining, view: viewRef.current };
    } else {
      dragStart.current = null;
      setGesturing(false);
    }
  };

  const percentage = Math.round(view.scale * 100);

  return (
    <div
      ref={stageRef}
      className={`image-preview-viewport${gesturing ? " gesturing" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onDoubleClick={() => {
        if (view.scale > 1) setView({ scale: 1, x: 0, y: 0 });
        else setView({ scale: 2.5, x: 0, y: 0 });
      }}
    >
      <img
        className={`file-preview-image${loaded ? " loaded" : ""}`}
        src={url}
        alt={name}
        draggable={false}
        data-testid="file-preview-image"
        style={{
          transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale}) rotate(${rotation}deg)`,
          transition: gesturing ? "none" : "transform 0.18s ease",
        }}
        onLoad={() => setLoaded(true)}
        onError={onError}
      />

      <div
        className="file-preview-tools image-tools"
        role="toolbar"
        aria-label="图片预览工具"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="file-preview-tool"
          aria-label="缩小图片"
          data-testid="image-zoom-out"
          disabled={view.scale <= MIN_SCALE}
          onClick={() => zoomBy(-STEP)}
        >
          <Icon name="minus" size={16} />
        </button>
        <button
          type="button"
          className="file-preview-tool file-preview-tool-label"
          aria-label="重置缩放和旋转"
          title="点击还原"
          data-testid="image-zoom-reset"
          onClick={reset}
        >
          {percentage}%
        </button>
        <button
          type="button"
          className="file-preview-tool"
          aria-label="放大图片"
          data-testid="image-zoom-in"
          disabled={view.scale >= MAX_SCALE}
          onClick={() => zoomBy(STEP)}
        >
          <Icon name="plus" size={16} />
        </button>
        <i className="file-preview-tools-divider" aria-hidden="true" />
        <button
          type="button"
          className="file-preview-tool"
          aria-label="旋转图片 90 度"
          data-testid="image-rotate"
          onClick={() => setRotation((value) => (value + 90) % 360)}
        >
          <Icon name="rotate" size={16} />
        </button>
        <button
          type="button"
          className="file-preview-tool"
          aria-label="还原图片"
          data-testid="image-fit"
          onClick={reset}
        >
          <Icon name="expand" size={16} />
        </button>
      </div>
      <span className="image-preview-hint" aria-hidden="true">
        {view.scale > 1 ? "拖动查看 · 双击还原" : "滚轮 / 双指缩放 · 双击放大"}
      </span>
    </div>
  );
}
