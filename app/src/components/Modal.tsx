import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { isComposingEvent } from "../shortcuts.ts";
import { useNavLayer } from "../hooks/useBackStack.ts";
import { Icon } from "./Icon";
import {
  isSheetViewport,
  prefersReducedMotion,
  takeMorphOrigin,
} from "../motion.ts";

type Props = {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: "sm" | "md" | "lg" | "xl";
};

type DragState = {
  active: boolean;
  pointerId: number;
  startY: number;
  lastY: number;
  lastT: number;
  velocity: number;
  y: number;
};

/** 同时可能有两层弹窗（例如朋友圈发布器里再开选歌）。只有最上层响应 Esc / Tab。 */
const modalStack: symbol[] = [];

/** 焦点候选必须真的看得见：hidden / display:none / 不可见文件输入都不算。 */
function isVisibleFocusTarget(element: HTMLElement): boolean {
  if (element.hidden || element.getAttribute("aria-hidden") === "true") return false;
  if (element.getClientRects().length === 0) return false;
  const style = getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  if (element instanceof HTMLInputElement && ["hidden", "file"].includes(element.type)) {
    return false;
  }
  return true;
}

const IDLE_DRAG: DragState = {
  active: false,
  pointerId: -1,
  startY: 0,
  lastY: 0,
  lastT: 0,
  velocity: 0,
  y: 0,
};

/**
 * Dialog with two physical behaviours:
 *
 * 1. On open it grows out of the button that was just pressed: a capsule-shaped
 *    "liquid" layer expands to the panel rect while the contents fade in.
 * 2. On phones it becomes a bottom sheet that can be dragged. Upward drag meets
 *    rubber-band resistance; release uses the gesture velocity to decide
 *    whether to dismiss or spring back to the anchor.
 */
export function Modal({ open, title, subtitle, onClose, children, footer, width = "sm" }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const morphRef = useRef<HTMLSpanElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const originRef = useRef<DOMRect | null>(null);
  const wasOpenRef = useRef(false);
  const morphAnimatedRef = useRef(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const dragRef = useRef<DragState>({ ...IDLE_DRAG });
  // 打开前的焦点位置：关闭后还回去，键盘用户不会「一关弹窗就迷路」。
  const returnFocusRef = useRef<HTMLElement | null>(null);
  /** 当前这份 Modal 在栈里的身份，用来判断自己是不是最上层。 */
  const modalIdRef = useRef<symbol>(Symbol("modal"));
  // 打开后延迟一帧把焦点交给弹窗内容；不能抢调用方自己的 autoFocus。
  const focusTimerRef = useRef<number | null>(null);
  const [origin, setOrigin] = useState<DOMRect | null>(null);
  const [closing, setClosing] = useState(false);

  // Capture the trigger rectangle during render, before autoFocus or layout
  // effects move focus away from the button that opened us.
  if (open && !wasOpenRef.current) {
    originRef.current = takeMorphOrigin();
  } else if (!open) {
    originRef.current = null;
  }
  wasOpenRef.current = open;

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    const card = cardRef.current;
    if (!card || !isSheetViewport() || prefersReducedMotion()) {
      onCloseRef.current();
      return;
    }
    closingRef.current = true;
    setClosing(true);
    card.classList.remove("is-dragging");
    card.style.transition = "transform 0.24s cubic-bezier(0.4, 0, 1, 1)";
    card.style.setProperty("--sheet-y", `${card.offsetHeight + 48}px`);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      onCloseRef.current();
    }, 230);
  }, []);

  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  /*
   * 浏览器 / 系统返回键接入（L-01）：每个打开的弹窗往返回栈里压一层，
   * 返回键 = 关掉最上层弹窗。关闭走 requestClose（和 × / 遮罩 / Esc 同一条路径，
   * 手机上仍有下拉收起动画）；由返回键触发的关闭不会再消费历史（见 navHistory.ts）。
   * 只加这一处，所有用 <Modal> 的弹窗（设置 / 账号切换 / 聊天样式 / 提醒中心…）自动获得能力。
   */
  useNavLayer(open, () => requestCloseRef.current(), "modal");

  /**
   * 遮罩关闭改成和 × 一样的「点击」语义：按下记录起点，在遮罩上松开才关。
   * 以前是 mousedown 就地关弹窗，弹窗卸载后这次交互剩下的 click 会落到下面的
   * 界面（点空白退出顺手把背后的会话切走 / 点到 AI 宠物头像），真实 WebKit 可复现。
   * 现在 click 的落点就是遮罩本身，关掉它不会再把点击交给下层。
   */
  const overlayPressRef = useRef(false);

  useEffect(() => {
    overlayPressRef.current = false;
    if (!open) {
      setOrigin(null);
      setClosing(false);
      closingRef.current = false;
      morphAnimatedRef.current = false;
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      const card = cardRef.current;
      if (card) {
        card.classList.remove("is-morphing", "is-dragging");
        card.style.removeProperty("--sheet-y");
        card.style.removeProperty("transition");
      }
      return;
    }
    setOrigin(originRef.current);
    morphAnimatedRef.current = false;
    closingRef.current = false;
    setClosing(false);
    const card = cardRef.current;
    if (card) {
      card.classList.remove("is-morphing", "is-dragging");
      card.style.removeProperty("--sheet-y");
      card.style.removeProperty("transition");
    }
  }, [open]);

  // The liquid layer only exists after `origin` is in state; animate it on the
  // next effect. The card stays transparent until the fluid reaches its final
  // rect, then its own background takes over seamlessly.
  useEffect(() => {
    if (!open || !origin || morphAnimatedRef.current) return;
    const card = cardRef.current;
    const fluid = morphRef.current;
    if (!card || !fluid || prefersReducedMotion()) {
      setOrigin(null);
      return;
    }
    morphAnimatedRef.current = true;

    const to = card.getBoundingClientRect();
    // 键盘态外壳被 translate 时，.modal-morph 作为 fixed 子层和卡片一样以
    // 「外壳内部坐标」定位；origin / to 都是布局视口坐标，要减掉外壳自身的
    // left/top，否则动画起点/终点会比按钮和卡片多叠一次 offsetTop。
    const shellRect = document
      .querySelector(".app-shell")
      ?.getBoundingClientRect();
    const shifted =
      document.documentElement.dataset.keyboard === "open" &&
      document.documentElement.dataset.viewportShift === "true";
    const offsetLeft = shifted ? shellRect?.left ?? 0 : 0;
    const offsetTop = shifted ? shellRect?.top ?? 0 : 0;
    const originLeft = origin.left - offsetLeft;
    const originTop = origin.top - offsetTop;
    const targetLeft = to.left - offsetLeft;
    const targetTop = to.top - offsetTop;
    const style = getComputedStyle(card);
    const finalRadius = `${style.borderTopLeftRadius} ${style.borderTopRightRadius} ${style.borderBottomRightRadius} ${style.borderBottomLeftRadius}`;
    const startRadius = `${Math.min(origin.width, origin.height) / 2}px`;
    fluid.style.left = `${originLeft}px`;
    fluid.style.top = `${originTop}px`;
    fluid.style.width = `${origin.width}px`;
    fluid.style.height = `${origin.height}px`;
    fluid.style.borderRadius = startRadius;
    card.classList.add("is-morphing");

    const animation = fluid.animate(
      [
        {
          left: `${originLeft}px`,
          top: `${originTop}px`,
          width: `${origin.width}px`,
          height: `${origin.height}px`,
          borderRadius: startRadius,
        },
        {
          left: `${targetLeft}px`,
          top: `${targetTop}px`,
          width: `${to.width}px`,
          height: `${to.height}px`,
          borderRadius: finalRadius,
        },
      ],
      {
        duration: 460,
        easing: "cubic-bezier(0.2, 0.86, 0.24, 1)",
        fill: "forwards",
      },
    );

    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      card.classList.remove("is-morphing");
      setOrigin(null);
    };
    const settleTimer = window.setTimeout(settle, 480);
    animation.onfinish = settle;

    return () => {
      window.clearTimeout(settleTimer);
      if (!settled) card.classList.remove("is-morphing");
      animation.cancel();
    };
  }, [open, origin]);

  useEffect(() => {
    if (!open) return;
    const id = modalIdRef.current;
    modalStack.push(id);
    const isTopmost = () => modalStack[modalStack.length - 1] === id;
    const FOCUSABLE =
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKey = (event: KeyboardEvent) => {
      // 只有最上层弹窗处理键盘；否则一次 Esc 会把叠在一起的两层一起关掉，
      // 例如「发布朋友圈」里的选歌弹窗、表情包管理器里的重命名输入框。
      if (!isTopmost()) return;
      // 输入法组词时 Esc / Tab 都属于输入法。
      if (isComposingEvent(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        requestCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const card = cardRef.current;
      if (!card) return;
      const focusable = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        isVisibleFocusTarget,
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!card.contains(active)) {
        // 焦点在弹窗外（例如刚打开）：Tab 先拉回弹窗里。
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const index = modalStack.lastIndexOf(id);
      if (index >= 0) modalStack.splice(index, 1);
    };
  }, [open]);

  /**
   * 弹窗焦点契约（键盘 / 读屏用户）：
   * - 打开后焦点进入弹窗：优先第一个输入框，其次弹窗正文的第一个按钮，
   *   最后才是右上角关闭按钮；如果调用方已经 autoFocus 过，就不抢；
   * - 关闭后焦点回到打开它的那个元素（在页面里还存在的话）。
   * 用 setTimeout 0 而不是直接 focus：等 Modal 挂载、morph 动画层就位之后再聚焦，
   * 也顺便让调用方自己的 focus effect 先执行。
   */
  useEffect(() => {
    if (focusTimerRef.current) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
    if (open) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        const card = cardRef.current;
        if (!card) return;
        if (card.contains(document.activeElement)) return;
        // 触屏设备上自动聚焦输入框会直接弹出软键盘，把弹窗内容挡住；
        // 这种情况下把焦点交给右上角关闭按钮，读屏用户仍能进入对话框。
        if (document.documentElement.dataset.input === "touch") {
          card.querySelector<HTMLElement>(".modal-head button:not([disabled])")?.focus({
            preventScroll: true,
          });
          return;
        }
        const focusable = Array.from(
          card.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(isVisibleFocusTarget);
        const target =
          focusable.find(
            (element) =>
              element instanceof HTMLInputElement ||
              element instanceof HTMLTextAreaElement ||
              element instanceof HTMLSelectElement,
          ) ??
          focusable.find(
            (element) =>
              element.closest(".modal-body") && element.tagName === "BUTTON",
          ) ??
          card.querySelector<HTMLElement>(".modal-head button:not([disabled])") ??
          card;
        target?.focus({ preventScroll: true });
        // 兜底校验：focus() 可能因为元素不可见而空操作（例如隐藏的上传输入框），
        // 这时焦点会留在背后的聊天输入框里，用户会「在弹窗后面继续打字、发消息」。
        if (!card.contains(document.activeElement)) {
          if (!card.hasAttribute("tabindex")) card.setAttribute("tabindex", "-1");
          card.focus({ preventScroll: true });
        }
      }, 0);
      return;
    }
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
    };
  }, []);

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!open || closingRef.current || !isSheetViewport()) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (prefersReducedMotion()) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, textarea, select, label")) return;
    if (!target.closest(".modal-head, .modal-grab")) return;
    const card = cardRef.current;
    if (!card) return;
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      lastT: performance.now(),
      velocity: 0,
      y: 0,
    };
    card.classList.add("is-dragging");
    card.style.transition = "none";
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state.active || state.pointerId !== event.pointerId) return;
    const card = cardRef.current;
    if (!card) return;
    const delta = event.clientY - state.startY;
    const height = card.offsetHeight || 640;
    let y: number;
    if (delta < 0) {
      // Pulling a sheet above its resting point is pure rubber band.
      y = Math.max(delta * 0.28, -30);
    } else if (delta <= 72) {
      y = delta;
    } else {
      const extra = delta - 72;
      const resistance = Math.max(0.32, 1 - extra / (height * 2.4));
      y = 72 + extra * resistance;
    }
    state.y = y;
    card.style.setProperty("--sheet-y", `${y.toFixed(1)}px`);

    const now = performance.now();
    const dt = now - state.lastT;
    if (dt > 0) state.velocity = (event.clientY - state.lastY) / dt;
    state.lastY = event.clientY;
    state.lastT = now;
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state.active || state.pointerId !== event.pointerId) return;
    state.active = false;
    const card = cardRef.current;
    if (!card) return;
    if (card.hasPointerCapture(event.pointerId)) {
      card.releasePointerCapture(event.pointerId);
    }
    card.classList.remove("is-dragging");
    const height = card.offsetHeight || 640;
    const shouldClose = state.velocity > 0.55 || state.y > height * 0.28;
    if (shouldClose) {
      requestClose();
      return;
    }
    card.style.transition = "transform 0.52s cubic-bezier(0.34, 1.56, 0.64, 1)";
    card.style.setProperty("--sheet-y", "0px");
    window.setTimeout(() => {
      if (!dragRef.current.active) {
        card.style.removeProperty("transition");
        card.style.removeProperty("--sheet-y");
      }
    }, 540);
  };

  if (!open) return null;

  return (
    <div
      className={`modal-overlay${closing ? " is-closing" : ""}`}
      onMouseDown={(event) => {
        // 只有「主键按在遮罩本身」才算一次可能的「点空白」：
        // 右键 / 中键、以及从卡片里按下的都不置位（否则残留标记会让
        // 之后键盘激活弹窗内按钮时被误判成点空白而关掉弹窗）。
        overlayPressRef.current =
          event.button === 0 && event.target === event.currentTarget;
      }}
      onMouseUp={(event) => {
        // 按下后拖进卡片再松手不算点空白。
        if (event.target !== event.currentTarget) {
          overlayPressRef.current = false;
        }
      }}
      onClick={(event) => {
        const pressed = overlayPressRef.current;
        overlayPressRef.current = false;
        // 只处理落在遮罩本身的 click：卡片内按钮的 click 会冒泡到这里，不能误关。
        if (!pressed || event.target !== event.currentTarget) return;
        requestCloseRef.current();
      }}
    >
      {origin && <span ref={morphRef} className="modal-morph" aria-hidden="true" />}
      <div
        ref={cardRef}
        className={`modal-card ${width}${closing ? " is-closing" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => {
          // 从卡片里按下（再拖到遮罩上松手）不算「点空白」，不关闭。
          overlayPressRef.current = false;
          event.stopPropagation();
        }}
        onPointerDown={beginDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <span className="modal-grab" aria-hidden="true" />
        <header className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {/*
            关闭按钮和遮罩用同一个手势语义：**按下就关**。
            以前这里只挂 onClick：遮罩点空白走的是 mousedown，而 × 必须凑齐
            「按下 + 抬起 + click」三步。用户用 Safari Web App（`~/Applications/泡泡.app`，
            com.apple.Safari.WebApp）时，macOS 窗口激活首击 / WebKit 丢 click 的那一下，
            遮罩照常能关、× 却毫无反应——用户看到的就是「退出键点不动，只有点击空白才能退出」。
            改成 pointerdown 后只要按到按钮就会关，不再依赖 click 是否被浏览器补发；
            键盘 Enter / Space 与读屏软件不产生 pointerdown，仍由 onClick 兜住。
          */}
          <button
            className="icon-btn soft"
            onPointerDown={(event) => {
              // 右键 / 中键 / macOS Ctrl+单击（右键菜单）不应该是「关闭」。
              if (event.button !== 0 || event.ctrlKey || !event.isPrimary) return;
              // 关掉这一下按出的兼容鼠标事件，避免弹窗已经卸载后 click 穿透到下层界面。
              event.preventDefault();
              event.stopPropagation();
              requestCloseRef.current();
            }}
            onClick={(event) => {
              // WebKit 的 Ctrl+单击等价于右键：pointerdown 已被 ctrlKey 挡住，
              // 这里再挡一次随后的 click，避免误关。
              if (event.ctrlKey) return;
              requestCloseRef.current();
            }}
            aria-label="关闭"
          >
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}
