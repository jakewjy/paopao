import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../motion.ts";
import { Icon } from "./Icon";

/**
 * Chat / moments photo viewer.
 *
 * When an `origin` rect is supplied (the thumbnail that was tapped) the image
 * flies from that rect to its full-screen layout and back on close. This is the
 * "shared element" transition: the same pixels stay on screen, only their
 * container changes, so opening a photo never flashes a white screen.
 */
export function PhotoPreview({
  url,
  mime,
  origin,
  onClose,
}: {
  url: string | null;
  mime?: string;
  origin?: DOMRect;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const [closing, setClosing] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const savedTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const originRef = useRef<DOMRect | null>(null);
  const closingRef = useRef(false);
  const animatedRef = useRef(false);
  const openAnimation = useRef<Animation | null>(null);
  // The parent passes a fresh onClose on every render; refs keep effects stable.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const animateIn = useCallback(() => {
    const image = imageRef.current;
    const from = originRef.current;
    if (!image || !from || animatedRef.current || prefersReducedMotion()) return;
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    animatedRef.current = true;
    const dx = from.left - rect.left;
    const dy = from.top - rect.top;
    const sx = from.width / rect.width;
    const sy = from.height / rect.height;
    openAnimation.current = image.animate(
      [
        {
          transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
          opacity: 0.4,
          borderRadius: "14px",
        },
        { transform: "translate(0, 0) scale(1, 1)", opacity: 1, borderRadius: "10px" },
      ],
      {
        duration: 440,
        easing: "cubic-bezier(0.2, 0.86, 0.24, 1)",
      },
    );
  }, []);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    const image = imageRef.current;
    const from = originRef.current;
    if (!image || !from || prefersReducedMotion()) {
      onCloseRef.current();
      return;
    }
    closingRef.current = true;
    setClosing(true);
    if (openAnimation.current) {
      openAnimation.current.cancel();
      openAnimation.current = null;
    }
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      onCloseRef.current();
      return;
    }
    const dx = from.left - rect.left;
    const dy = from.top - rect.top;
    const sx = from.width / rect.width;
    const sy = from.height / rect.height;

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

    image.animate(
      [
        { transform: "translate(0, 0) scale(1, 1)", opacity: 1 },
        {
          transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
          opacity: 0.32,
        },
      ],
      { duration: 230, easing: "cubic-bezier(0.4, 0, 0.8, 0.3)", fill: "forwards" },
    ).onfinish = finish;
    dialogRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 230,
      fill: "forwards",
    });
    closeTimer.current = window.setTimeout(finish, 280);
  }, []);

  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  useEffect(() => {
    if (!url) return;
    setFailed(false);
    setSaved(false);
    setClosing(false);
    closingRef.current = false;
    animatedRef.current = false;
    originRef.current = origin ?? null;
    if (savedTimer.current) {
      window.clearTimeout(savedTimer.current);
      savedTimer.current = null;
    }

    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = window.requestAnimationFrame(() => {
      closeRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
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
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      const previous = previousFocus.current;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      if (savedTimer.current) {
        window.clearTimeout(savedTimer.current);
        savedTimer.current = null;
      }
      if (closeTimer.current) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      openAnimation.current?.cancel();
      openAnimation.current = null;
    };
  }, [url, origin]);

  // Cached images can finish loading before React attaches onLoad.
  useEffect(() => {
    if (!url) return;
    const image = imageRef.current;
    if (!image) return;
    if (image.complete) {
      const frame = window.requestAnimationFrame(animateIn);
      return () => window.cancelAnimationFrame(frame);
    }
  }, [url, animateIn]);

  if (!url) return null;

  const save = () => {
    const extension =
      mime === "image/png"
        ? "png"
        : mime === "image/webp"
          ? "webp"
          : mime === "image/gif"
            ? "gif"
            : "jpg";
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate(),
    ).padStart(2, "0")}`;
    const link = document.createElement("a");
    link.href = url;
    link.download = `Paopao图片-${date}.${extension}`;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setSaved(true);
    if (savedTimer.current) window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(false), 1600);
  };

  return (
    <div
      ref={dialogRef}
      className={`lightbox photo-lightbox${closing ? " is-closing" : ""}`}
      data-testid="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onClick={() => requestCloseRef.current()}
    >
      <div className="photo-lightbox-head" onClick={(event) => event.stopPropagation()}>
        <span className="photo-lightbox-title">
          <Icon name="image" size={16} />
          图片预览
        </span>
        <div className="photo-lightbox-actions">
          <button
            type="button"
            className={`photo-lightbox-action${saved ? " saved" : ""}`}
            onClick={save}
            data-testid="image-save"
          >
            <Icon name={saved ? "check" : "download"} size={15} />
            {saved ? "已保存" : "保存"}
          </button>
          <button
            type="button"
            ref={closeRef}
            className="photo-lightbox-action close"
            aria-label="关闭图片预览"
            onClick={() => requestCloseRef.current()}
          >
            <Icon name="close" size={19} />
          </button>
        </div>
      </div>

      <div className="photo-lightbox-stage" onClick={() => requestCloseRef.current()}>
        {failed ? (
          <div className="photo-lightbox-error">
            <Icon name="image" size={22} />
            图片加载失败，请重新打开
          </div>
        ) : (
          <img
            ref={imageRef}
            src={url}
            alt="图片预览"
            onClick={(event) => event.stopPropagation()}
            onLoad={animateIn}
            onError={() => setFailed(true)}
          />
        )}
      </div>

      <div className="photo-lightbox-foot">点击空白处或按 Esc 关闭</div>
    </div>
  );
}
