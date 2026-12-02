import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";

/** 底部 Action Sheet 里的一个动作项。 */
export type SheetAction = {
  /** 唯一 key（React list key 用）；和 data-testid 解耦。 */
  id: string;
  label: string;
  icon: IconName;
  /** 红色危险项：单独分组放最底部。 */
  danger?: boolean;
  /** 回归脚本按它定位（menu-clear-history / menu-block / composer-plus …）。 */
  testid?: string;
  /** 和原按钮完全一致的 aria-label / title 文案。 */
  ariaLabel?: string;
  disabled?: boolean;
  onClick: () => void;
};

/** 分组：普通项一组，危险项单独一组（M-05 要求危险项不混在普通项里）。 */
export type SheetSection = {
  id: string;
  actions: SheetAction[];
};

type Props = {
  open: boolean;
  /** 面板标题（手机「聊天设置」/ 输入条「更多功能」）。 */
  title: string;
  /** 面板根节点的 data-testid（chat-more-sheet / composer-sheet）。 */
  testid: string;
  sections: SheetSection[];
  onClose: () => void;
  cancelText?: string;
};

/**
 * 手机端底部 Action Sheet（M-05 / M-02）。
 *
 * 自绘遮罩 + 底部卡片，不复用 Modal：Modal 是弹窗（居中 / 拖拽 / 焦点陷阱），
 * 而菜单和输入条扩展面板需要「底部弹出 + 点遮罩取消 + 取消按钮」的轻量形态，
 * 并且要能在单栏桌面窗口里也保持底部弹出（Modal 在 >720px 是居中卡片）。
 *
 * 行为：点遮罩 / 点取消 / 按 Esc 关闭；打开时把焦点放到面板上，关闭后还给
 * 触发按钮（由调用方决定，这里只 blur 自己）。危险项按 `danger` 自动分组。
 */
export function ChatActionSheet({
  open,
  title,
  testid,
  sections,
  onClose,
  cancelText = "取消",
}: Props) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // 打开前焦点所在的元素：关闭后还回去，键盘 / 读屏用户不会迷路。
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const timer = window.setTimeout(() => {
      sheetRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) {
      returnFocusRef.current?.focus?.();
      returnFocusRef.current = null;
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  if (!open) return null;

  // 危险项必须独立成组：把每段里 danger 的项抽出来合并到最后一段。
  const normalSections: SheetSection[] = [];
  const dangerActions: SheetAction[] = [];
  for (const section of sections) {
    const normal = section.actions.filter((action) => !action.danger);
    const danger = section.actions.filter((action) => action.danger);
    if (normal.length) normalSections.push({ id: section.id, actions: normal });
    dangerActions.push(...danger);
  }

  const renderActions = (actions: SheetAction[]) =>
    actions.map((action) => (
      <button
        key={action.id}
        type="button"
        className={`chat-sheet-item${action.danger ? " danger" : ""}`}
        data-testid={action.testid}
        aria-label={action.ariaLabel ?? action.label}
        title={action.ariaLabel ?? action.label}
        disabled={action.disabled}
        onClick={() => {
          onCloseRef.current();
          action.onClick();
        }}
      >
        <span className="chat-sheet-item-icon" aria-hidden="true">
          <Icon name={action.icon} size={18} />
        </span>
        <span className="chat-sheet-item-label">{action.label}</span>
      </button>
    ));

  return createPortal(
    <div
      className="chat-sheet-layer"
      data-testid={testid}
      role="presentation"
      onMouseDown={(event) => {
        // 只有按在遮罩本身才算点空白（按下抬起都在遮罩上，避免拖放误关）。
        if (event.target === event.currentTarget) event.preventDefault();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <div
        className="chat-sheet"
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <span className="chat-sheet-grab" aria-hidden="true" />
        <header className="chat-sheet-head">
          <h2>{title}</h2>
        </header>
        <div className="chat-sheet-body">
          {normalSections.map((section) => (
            <div className="chat-sheet-section" key={section.id}>
              {renderActions(section.actions)}
            </div>
          ))}
          {dangerActions.length > 0 && (
            <div
              className="chat-sheet-section danger-section"
              data-testid="chat-sheet-danger"
            >
              {renderActions(dangerActions)}
            </div>
          )}
        </div>
        <button
          type="button"
          className="chat-sheet-cancel"
          data-testid="sheet-cancel"
          onClick={() => onCloseRef.current()}
        >
          {cancelText}
        </button>
      </div>
    </div>,
    document.body,
  );
}
