/**
 * 情侣证书 / 恋爱天数卡弹层。
 *
 * 行为契约（dsh-scratchpad/couple-certificate-contract.md §4.3 / §7）：
 * - 两种样式 tab 切换，Canvas 同步重绘（先同步画占位版，头像加载完再补画，不闪白）；
 * - 保存 = toBlob 导出 PNG 下载；发给 TA = 把同一张 PNG 交给 App 走图片消息链路；
 * - dialog 语义 + Esc / 遮罩关闭 + 焦点进入关闭按钮 / 关闭后还给入口；
 * - 失败只 toast + 局部错误提示，不让整个界面崩。
 *
 * 文案、尺寸、编号、文件名全部来自 shared/coupleCertificate.ts。
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { RelationshipState, User } from "../types.ts";
import {
  COUPLE_CERTIFICATE_COPY,
  COUPLE_CERTIFICATE_VARIANTS,
  coupleCertificateDays,
  coupleCertificateFileName,
  coupleCertificateSerial,
  coupleCertificateVariant,
  isCoupleCertificateEligible,
  type CoupleCertificateVariant,
} from "../../../shared/coupleCertificate.ts";
import {
  relationshipDefinitionOf,
  relationshipTheme,
} from "../../../shared/relationships.ts";
import { renderCoupleCertificate } from "../coupleCertificateRenderer.ts";
import { isComposingEvent } from "../shortcuts.ts";
import { Icon } from "./Icon";

export type CoupleCertificateArtifact = {
  file: File;
  /** 导出图片像素尺寸（画布 pixel 尺寸），发送图片消息时写进 content。 */
  width: number;
  height: number;
};

export type CoupleCertificateModalProps = {
  me: User;
  /** null = 关闭。非 active / 非 couple / 没有 partner 时组件返回 null。 */
  relationship: RelationshipState | null;
  onClose: () => void;
  /** 把证书 PNG 发给另一半。失败请 throw（组件负责 toast）。 */
  onShare: (artifact: CoupleCertificateArtifact) => Promise<void>;
  onNotice?: (text: string) => void;
};

/** 弹窗内焦点候选：只算真的看得见的按钮 / 可聚焦元素。 */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isVisibleFocusTarget(element: HTMLElement): boolean {
  if (element.hidden || element.getAttribute("aria-hidden") === "true") {
    return false;
  }
  return element.getClientRects().length > 0;
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

export function CoupleCertificateModal({
  me,
  relationship,
  onClose,
  onShare,
  onNotice,
}: CoupleCertificateModalProps) {
  const [variant, setVariant] = useState<CoupleCertificateVariant>("certificate");
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  /** App 没传 onNotice 时的兜底 toast；传了就用全局 toast，避免同一句提示弹两次。 */
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const copy = COUPLE_CERTIFICATE_COPY;
  const eligible = isCoupleCertificateEligible(relationship);
  const partner = relationship?.partner ?? null;

  // 主题色只取这段关系的强调色：证书纸张固定暖白，换主题只换强调色。
  const definition = relationship ? relationshipDefinitionOf(relationship) : null;
  const theme = definition ? relationshipTheme(definition, relationship?.theme) : null;
  const accent = theme?.color ?? "#D23662";
  const accent2 = theme?.accent2 ?? "#EF6C93";
  const spec = coupleCertificateVariant(variant);

  const notify = useCallback(
    (text: string) => {
      if (onNotice) {
        onNotice(text);
        return;
      }
      setLocalNotice(text);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        setLocalNotice(null);
      }, 2400);
    },
    [onNotice],
  );

  useEffect(
    () => () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  /* ---------- 绘制：variant / 关系变化或手动重试时重画 ---------- */
  useEffect(() => {
    if (!eligible || !relationship || !partner) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    setRenderFailed(false);
    // renderCoupleCertificate 会先同步画一版（头像占位），再等头像补画；
    // 所以这里不需要 loading 占位，切换 tab 也不会闪白。
    renderCoupleCertificate(canvas, {
      variant,
      me,
      partner,
      relationship,
      accent,
      accent2,
    })
      .then(() => {
        if (!cancelled) setRenderFailed(false);
      })
      .catch(() => {
        if (!cancelled) setRenderFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [accent, accent2, eligible, me, partner, relationship, retryNonce, variant]);

  /* ---------- 焦点：打开时进关闭按钮，关闭后还给入口 ---------- */
  useEffect(() => {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      const target = returnFocusRef.current;
      if (target && target.isConnected) target.focus({ preventScroll: true });
    };
  }, []);

  /* ---------- 键盘：Esc 关闭；Tab 在弹层内循环 ---------- */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingEvent(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter(isVisibleFocusTarget);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleOverlayClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    // 只有点在遮罩本身才关；点卡片内容不关（卡片不阻止冒泡也没关系）。
    if (event.target === event.currentTarget) onClose();
  };

  /**
   * 导出用的 PNG。
   *
   * 关键点：renderCoupleCertificate 会先同步画「配色圆 + 首字」占位版，等头像
   * 图片加载完（最多 1.2s）再整张补画。如果用户手快，在补画完成前点保存 / 发送，
   * 直接 toBlob 会导出占位头像。所以导出前用**当前 variant** 再渲染一次并 await：
   * 头像已缓存时这一遍几乎同步完成；头像还在途中时这里会等它画完。
   */
  const exportBlob = async (): Promise<Blob> => {
    const canvas = canvasRef.current;
    if (!canvas || !partner || !relationship) {
      throw new Error("certificate is not ready");
    }
    await renderCoupleCertificate(canvas, {
      variant,
      me,
      partner,
      relationship,
      accent,
      accent2,
    });
    const blob = await canvasToPng(canvas);
    if (!blob) throw new Error("certificate toBlob returned null");
    return blob;
  };

  const handleSave = async () => {
    if (!partner || busy) return;
    setBusy("save");
    try {
      const blob = await exportBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = coupleCertificateFileName(variant, me.name, partner.name);
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      // 立刻 revoke 会让部分 WebKit 来不及开始下载，留一点余量再回收。
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      notify(copy.savedToast);
    } catch {
      notify(copy.saveFailed);
    } finally {
      setBusy(null);
    }
  };

  const handleSend = async () => {
    if (!partner || busy) return;
    setBusy("send");
    try {
      const blob = await exportBlob();
      const canvas = canvasRef.current;
      const fileName = coupleCertificateFileName(variant, me.name, partner.name);
      const file = new File([blob], fileName, { type: "image/png" });
      await onShare({
        file,
        width: canvas?.width ?? spec.width * spec.exportScale,
        height: canvas?.height ?? spec.height * spec.exportScale,
      });
      notify(copy.sentToast(partner.name));
    } catch {
      notify(copy.sendFailed);
    } finally {
      setBusy(null);
    }
  };

  // 关系不合法（解绑 / 换绑中间态 / 非情侣）时不渲染任何东西；
  // 解绑后 App 也会把 relationship 设为 null 让组件卸载。
  if (!relationship || !eligible || !partner) return null;

  const serial = coupleCertificateSerial(relationship);
  const days = coupleCertificateDays(relationship);
  const busyNow = busy !== null;
  const dialogStyle = {
    "--cert-accent": accent,
    "--cert-accent-2": accent2,
    "--cert-paper": "#FFF9F4",
  } as CSSProperties;

  return (
    <div
      className="cert-overlay"
      data-testid="couple-certificate-modal"
      onClick={handleOverlayClick}
    >
      <div
        className="cert-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={copy.modalTitle}
        ref={dialogRef}
        style={dialogStyle}
      >
        <header className="cert-head">
          <div className="cert-head-copy">
            <span className="cert-head-icon" aria-hidden="true">
              <Icon name="bondHeart" size={18} />
            </span>
            <div className="cert-head-text">
              <h2>{copy.modalTitle}</h2>
              <p>{copy.modalSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            className="cert-close"
            data-testid="certificate-close"
            aria-label={copy.closeLabel}
            title={copy.closeLabel}
            onClick={onClose}
            ref={closeButtonRef}
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="cert-tabs" role="tablist" aria-label={copy.modalTitle}>
          {COUPLE_CERTIFICATE_VARIANTS.map((item) => {
            const active = item.id === variant;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`certificate-tab-${item.id}`}
                className="cert-tab"
                aria-selected={active}
                aria-controls="certificate-preview"
                data-active={active ? "true" : undefined}
                data-testid={`certificate-tab-${item.id}`}
                onClick={() => setVariant(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="cert-preview" id="certificate-preview">
          <canvas
            ref={canvasRef}
            className="cert-canvas"
            data-testid="certificate-canvas"
            width={spec.width * spec.exportScale}
            height={spec.height * spec.exportScale}
            role="img"
            aria-label={spec.label}
          />
          {renderFailed ? (
            <button
              type="button"
              className="cert-retry"
              data-testid="certificate-retry"
              onClick={() => setRetryNonce((value) => value + 1)}
            >
              {copy.renderFailed}
            </button>
          ) : null}
          <div className="cert-meta">
            <span data-testid="certificate-serial">
              {`${copy.serialLabel} ${serial}`}
            </span>
            <i className="cert-meta-dot" aria-hidden="true" />
            <span data-testid="certificate-days">
              {`${copy.boundPrefix} ${days} ${copy.daysUnit}`}
            </span>
          </div>
        </div>

        <p className="cert-privacy" data-testid="certificate-privacy-note">
          <Icon name="lock" size={13} />
          <span>{copy.privacyNote}</span>
        </p>

        <footer className="cert-actions">
          <button
            type="button"
            className="cert-btn cert-btn-ghost"
            data-testid="certificate-save"
            aria-label={copy.save}
            disabled={busyNow}
            onClick={() => void handleSave()}
          >
            <Icon name="download" size={16} />
            {busy === "save" ? copy.saveBusy : copy.save}
          </button>
          <button
            type="button"
            className="cert-btn cert-btn-primary"
            data-testid="certificate-send"
            aria-label={copy.send}
            disabled={busyNow}
            onClick={() => void handleSend()}
          >
            <Icon name="send" size={16} />
            {busy === "send" ? copy.sendBusy : copy.send}
          </button>
        </footer>

        {localNotice ? (
          <div className="cert-notice" role="status" aria-live="polite">
            {localNotice}
          </div>
        ) : null}
      </div>
    </div>
  );
}
