import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { AvatarUser } from "../types.ts";
import { avatarTint } from "../avatarTint.ts";
import { prefersReducedMotion } from "../motion.ts";
import { Icon } from "./Icon";
import { MoodTag, useActiveMood } from "./MoodChip";

type OpenOptions = {
  /** 打开时对方是否在线，用来在预览里显示状态点。 */
  online?: boolean;
  /** 被点击的小头像；用来做放大/缩回动画，并在关闭后把焦点还回去。 */
  source?: HTMLElement | null;
};

type PreviewRequest = {
  user: AvatarUser;
  online: boolean;
  source: HTMLElement | null;
  rect: DOMRect | null;
};

type OpenAvatarPreview = (user: AvatarUser, options?: OpenOptions) => void;

const AvatarPreviewContext = createContext<OpenAvatarPreview | null>(null);

/**
 * 任何头像都可以通过这个 hook 打开大图预览。
 * 没有套 Provider 时返回 null，Avatar 会自动退化成不可点击。
 */
export function useAvatarPreview(): OpenAvatarPreview | null {
  return useContext(AvatarPreviewContext);
}

/**
 * 头像大图预览的全局入口。
 *
 * 头像在聊天头部、消息气泡、会话列表、朋友圈、附近的人和群成员里到处都有，
 * 把浮层放在 App 外层，就不用每个页面各自维护一份「当前查看谁」的状态。
 */
export function AvatarPreviewProvider({
  children,
  onOpenUserMoments,
}: {
  children: ReactNode;
  /** 点预览里的「查看朋友圈」时，把目标用户交给 App 打开个人朋友圈。 */
  onOpenUserMoments?: (user: AvatarUser) => void;
}) {
  const [request, setRequest] = useState<PreviewRequest | null>(null);

  const open = useCallback<OpenAvatarPreview>((user, options) => {
    const source = options?.source ?? null;
    setRequest({
      user,
      online: Boolean(options?.online),
      source,
      rect: source?.getBoundingClientRect() ?? null,
    });
  }, []);

  const close = useCallback(() => setRequest(null), []);

  return (
    <AvatarPreviewContext.Provider value={open}>
      {children}
      {request && (
        <AvatarPreview
          request={request}
          onClose={close}
          onViewMoments={
            onOpenUserMoments && !request.user.id.startsWith("group:")
              ? () => {
                  const user = request.user;
                  // 先收起浮层，再由 App 切到「TA 的朋友圈」。
                  setRequest(null);
                  onOpenUserMoments(user);
                }
              : undefined
          }
        />
      )}
    </AvatarPreviewContext.Provider>
  );
}

function AvatarPreview({
  request,
  onClose,
  onViewMoments,
}: {
  request: PreviewRequest;
  onClose: () => void;
  onViewMoments?: () => void;
}) {
  const { user, online, rect, source } = request;
  const [failed, setFailed] = useState(false);
  const [closing, setClosing] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const circleRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const closeTimer = useRef<number | null>(null);
  const closingRef = useRef(false);
  const animatedRef = useRef(false);
  const openAnimation = useRef<Animation | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const mood = useActiveMood(user.mood);

  const animateIn = useCallback(() => {
    const circle = circleRef.current;
    const from = rect;
    if (!circle || !from || animatedRef.current || prefersReducedMotion()) return;
    if (from.width < 8 || from.height < 8) return;
    const target = circle.getBoundingClientRect();
    if (!target.width || !target.height) return;
    animatedRef.current = true;
    const dx =
      from.left + from.width / 2 - (target.left + target.width / 2);
    const dy = from.top + from.height / 2 - (target.top + target.height / 2);
    const scale = from.width / target.width;
    openAnimation.current = circle.animate(
      [
        {
          transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
          opacity: 0.4,
        },
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
      ],
      { duration: 420, easing: "cubic-bezier(0.2, 0.86, 0.24, 1)" },
    );
  }, [rect]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    const circle = circleRef.current;
    const from = rect;
    if (
      !circle ||
      !from ||
      !source?.isConnected ||
      prefersReducedMotion()
    ) {
      onCloseRef.current();
      return;
    }
    closingRef.current = true;
    setClosing(true);
    if (openAnimation.current) {
      openAnimation.current.cancel();
      openAnimation.current = null;
    }
    const target = circle.getBoundingClientRect();
    if (!target.width || !target.height) {
      onCloseRef.current();
      return;
    }
    const dx =
      from.left + from.width / 2 - (target.left + target.width / 2);
    const dy = from.top + from.height / 2 - (target.top + target.height / 2);
    const scale = from.width / target.width;

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (closeTimer.current) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      onCloseRef.current();
    };

    circle.animate(
      [
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        {
          transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
          opacity: 0.3,
        },
      ],
      {
        duration: 220,
        easing: "cubic-bezier(0.4, 0, 0.8, 0.3)",
        fill: "forwards",
      },
    ).onfinish = finish;
    dialogRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 220,
      fill: "forwards",
    });
    closeTimer.current = window.setTimeout(finish, 260);
  }, [rect, source]);

  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  useEffect(() => {
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => {
      animateIn();
      closeRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // 预览可能盖在设置弹窗上；用捕获阶段先关预览，避免把下面的弹窗一起关掉。
        event.preventDefault();
        event.stopPropagation();
        requestCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeInside = dialog.contains(document.activeElement);
      if (event.shiftKey) {
        if (!activeInside || document.activeElement === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!activeInside || document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (closeTimer.current) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      openAnimation.current?.cancel();
      openAnimation.current = null;
      const previous = previousFocus.current;
      if (previous && previous !== document.body && previous.isConnected) {
        previous.focus({ preventScroll: true });
      } else if (source?.isConnected) {
        source.focus({ preventScroll: true });
      }
    };
  }, [animateIn, source]);

  const isGroup = user.id.startsWith("group:");
  const title = isGroup ? "群头像" : "好友头像";
  const showImage = Boolean(user.avatarUrl) && !failed;

  return createPortal(
    <div
      ref={dialogRef}
      className={`avatar-preview${closing ? " is-closing" : ""}`}
      data-testid="avatar-preview"
      role="dialog"
      aria-modal="true"
      aria-label={`${title}：${user.name}`}
      onClick={() => requestCloseRef.current()}
    >
      <div
        className="avatar-preview-head"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="avatar-preview-title">
          <Icon name={isGroup ? "users" : "user"} size={15} />
          {title}
        </span>
        <button
          type="button"
          ref={closeRef}
          className="avatar-preview-close"
          aria-label="关闭头像预览"
          data-testid="avatar-preview-close"
          onClick={() => requestCloseRef.current()}
        >
          <Icon name="close" size={19} />
        </button>
      </div>

      <div
        className="avatar-preview-stage"
        onClick={() => requestCloseRef.current()}
      >
        <figure
          className="avatar-preview-figure"
          onClick={(event) => event.stopPropagation()}
        >
          <div
            ref={circleRef}
            className="avatar-preview-circle"
            data-testid="avatar-preview-circle"
            data-tint={avatarTint(user.avatarColor)}
          >
            {showImage ? (
              <img
                src={user.avatarUrl}
                alt={`${user.name}的头像`}
                draggable={false}
                onLoad={animateIn}
                onError={() => setFailed(true)}
              />
            ) : (
              <span aria-hidden="true">{user.name.slice(0, 1)}</span>
            )}
            {online && <i className="online-dot" aria-hidden="true" />}
          </div>

          <figcaption className="avatar-preview-info">
            <strong className="avatar-preview-name">{user.name}</strong>
            {user.remark && user.nickname && user.nickname !== user.name && (
              <span className="avatar-preview-nickname">昵称 · {user.nickname}</span>
            )}
            {mood && <MoodTag mood={mood} className="avatar-preview-mood" />}
            {mood?.note && (
              <span className="avatar-preview-mood-note">“{mood.note}”</span>
            )}
            {user.bio && (
              <p className="avatar-preview-bio" data-testid="avatar-preview-bio">
                {user.bio}
              </p>
            )}
            {online && (
              <span className="avatar-preview-status">
                <i aria-hidden="true" />
                在线
              </span>
            )}
            {onViewMoments && (
              <button
                type="button"
                className="avatar-preview-moments"
                data-testid="avatar-preview-moments"
                onClick={onViewMoments}
              >
                <Icon name="compass" size={15} />
                查看朋友圈
              </button>
            )}
          </figcaption>
        </figure>
      </div>

      <div className="avatar-preview-foot">点击空白处或按 Esc 关闭</div>
    </div>,
    document.body,
  );
}
