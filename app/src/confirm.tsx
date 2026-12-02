import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Modal } from "./components/Modal";

/**
 * 应用内确认框（2026-11-13 三端 UX 十条 · D-03）。
 *
 * 背景：全站 17 处危险操作还在用浏览器原生 confirm——按钮只有
 * 「确定/取消」、没有破坏性样式、PWA 独立窗口里会显示域名，还和 App 内
 * 注销/解绑那套红色确认框完全两种观感。
 *
 * 用法（保持原意，把 prompt 拆成标题 + 后果）：
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: "清空聊天记录？", description: "只影响你的账号，对方仍保留。", confirmText: "清空", danger: true }))) return;
 *
 * Provider 挂在 Root 上（登录页/主界面都能用）；确认框本身复用现有 Modal：
 * Esc / 点遮罩 / 关闭按钮 = 取消；danger 时默认焦点在「取消」，避免误按回车。
 */

export type ConfirmOptions = {
  title: string;
  /** 后果说明（一句话即可；支持多行文本）。 */
  description?: string;
  confirmText?: string;
  cancelText?: string;
  /** true 时确认按钮用红底白字（删除 / 清空 / 注销 / 解绑）。 */
  danger?: boolean;
};

type Confirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) {
    throw new Error("useConfirm 必须在 <ConfirmProvider> 内使用");
  }
  return confirm;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const confirm = useCallback<Confirm>((options) => {
    // 理论上不会同时弹两个；真遇到就先按取消结束上一个，避免 Promise 悬挂。
    resolverRef.current?.(false);
    setCurrent(options);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const settle = useCallback((value: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setCurrent(null);
    resolve?.(value);
  }, []);

  // 危险操作把焦点放在「取消」：键盘用户按回车不会直接触发删除。
  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => {
      cancelRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [current]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={Boolean(current)}
        title={current?.title ?? ""}
        onClose={() => settle(false)}
        width="sm"
        footer={
          current ? (
            <>
              <button
                ref={cancelRef}
                type="button"
                className="ghost-btn"
                data-testid="confirm-cancel"
                onClick={() => settle(false)}
              >
                {current.cancelText || "取消"}
              </button>
              <button
                type="button"
                className={`primary-btn${current.danger ? " danger-btn" : ""}`}
                data-testid="confirm-ok"
                onClick={() => settle(true)}
              >
                {current.confirmText || "确定"}
              </button>
            </>
          ) : undefined
        }
      >
        <div className="confirm-body" data-testid="confirm-dialog">
          {current?.description ? <p>{current.description}</p> : null}
        </div>
      </Modal>
    </ConfirmContext.Provider>
  );
}
