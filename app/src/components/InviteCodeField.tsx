import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type CompositionEvent as ReactCompositionEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import {
  INVITE_CODE_LENGTH,
  readInviteCode,
  sanitizeCodeInput,
} from "../../../shared/inviteCode.ts";
import { Icon } from "./Icon";

/**
 * 邀请码输入框（手机优先）。
 *
 * 为什么要单独一个组件：手机端「邀请码粘不上」不是一个 bug，而是四五种行为叠在一起：
 * 1. 微信里复制到的是一整段邀请语，直接塞进 maxLength=6 的框会被浏览器先截成前 6 个
 *    汉字（「我在 Paopao 里给」），绑定必然失败；
 * 2. 部分输入法 / 系统剪贴板面板不派发 `paste`，只直接改 input 的 value；
 * 3. 长按输入框弹出的系统「粘贴」菜单在键盘上方，输入框要真的可见；
 * 4. 剪贴板 API 在 http / 微信内不可用，得给一个能照做的替代动作；
 * 5. 粘进来的内容里没有码时，不能悄无声息地清空——用户会以为「粘贴没反应」。
 *
 * 所以这里：paste 永远自己处理（不让浏览器截断）、输入值兜底再识别一次、
 * 右上角提供「粘贴」按钮读剪贴板、识别结果 / 失败原因都有明确文案。
 */
export type InviteCodeFieldProps = {
  value: string;
  onChange: (next: string) => void;
  /** 输入框 id：label 的 htmlFor 和自动化测试都靠它。 */
  id?: string;
  /** 输入框上的类名（沿用各页面已有的 .code-input / .onboarding-code-input 样式）。 */
  className?: string;
  /** 左上角说明文字；抽屉里直接用「输入对方的邀请码」。 */
  label: string;
  placeholder?: string;
  ariaLabel: string;
  disabled?: boolean;
  /** 按 Enter / 手机键盘「前往」时触发（一般为提交绑定）。 */
  onSubmit?: () => void;
  /** 聚焦时通知外层把输入框滚到键盘上方（iOS 表单浮条会再占 50px）。 */
  onFocus?: () => void;
  /** 外层持有的 ref：键盘态滚动定位、聚焦用。 */
  inputRef?: RefObject<HTMLInputElement | null>;
  testId?: string;
  /** 附加说明（如「整段粘贴也能识别」），显示在输入框下方。 */
  helper?: string;
};

type Hint = { tone: "ok" | "warn"; text: string } | null;

const HINT_FROM_LONG_TEXT = "已从粘贴的内容里认出邀请码";
const HINT_NO_CODE =
  "粘贴的内容里没有 6 位邀请码，请复制对方发来的整段邀请消息";
const HINT_CLIPBOARD_BLOCKED =
  "系统没允许读取剪贴板：直接按 ⌘/Ctrl + V，或长按输入框点「粘贴」";

export function InviteCodeField({
  value,
  onChange,
  id,
  className = "",
  label,
  placeholder = "6 位邀请码",
  ariaLabel,
  disabled = false,
  onSubmit,
  onFocus,
  inputRef,
  testId,
  helper,
}: InviteCodeFieldProps) {
  const localRef = useRef<HTMLInputElement | null>(null);
  const input = inputRef ?? localRef;
  // 没传 id 时给一个实例唯一的 id：关系面板在桌面右栏和手机抽屉里会同时挂载
  // 两份，写死 id 会出现重复 id，label 点按可能聚焦到隐藏的那份。
  const autoId = useId().replace(/[:,]/g, "");
  const fieldId = id ?? `invite-code-${autoId}`;
  const [hint, setHint] = useState<Hint>(null);
  // 刚点过「粘贴」按钮、系统剪贴板权限失败时，把焦点留在输入框里方便长按。
  const [pasting, setPasting] = useState(false);

  useEffect(() => {
    if (!hint) return;
    // 提示不常驻：用户接着打字 / 再粘一次时会被下一次操作替换。
    const timer = window.setTimeout(() => setHint(null), 6000);
    return () => window.clearTimeout(timer);
  }, [hint]);

  const commit = useCallback(
    (extracted: string, fromLongText: boolean) => {
      onChange(extracted);
      setHint(
        fromLongText
          ? { tone: "ok", text: HINT_FROM_LONG_TEXT }
          : null,
      );
      return true;
    },
    [onChange],
  );

  /** 任意来源（粘贴 / 剪贴板按钮 / 兜底的输入）的整段文本都走这里。 */
  const applyText = useCallback(
    (raw: string): boolean => {
      const parsed = readInviteCode(raw);
      if (!parsed.code) {
        setHint({ tone: "warn", text: HINT_NO_CODE });
        return false;
      }
      return commit(parsed.code, parsed.fromLongText);
    },
    [commit],
  );

  /**
   * 粘贴：只要剪贴板里有文字就自己处理，绝不把截断交给浏览器。
   * 图片 / 文件粘贴（没有 text）保持默认行为。
   */
  const handlePaste = (event: ReactClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!text.trim()) return;
    event.preventDefault();
    applyText(text);
  };

  /** 组词中不改写（会把中文输入法候选拆坏），组词结束再规范。 */
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value;
    const composing = (event.nativeEvent as InputEvent).isComposing === true;
    if (composing) {
      onChange(next);
      return;
    }
    // 兜底：某些输入法 / 系统弹窗不派发 paste，直接把整段文本塞进 value。
    // 这时 input 里一定超过 6 位，或含有非码字符，重新识别一次。
    if (next.length > INVITE_CODE_LENGTH) {
      const parsed = readInviteCode(next);
      if (parsed.code) {
        commit(parsed.code, parsed.fromLongText);
        return;
      }
    }
    onChange(sanitizeCodeInput(next));
    if (hint) setHint(null);
  };

  const handleCompositionEnd = (
    event: ReactCompositionEvent<HTMLInputElement>,
  ) => {
    const parsed = readInviteCode(event.currentTarget.value);
    if (parsed.code) {
      commit(parsed.code, parsed.fromLongText);
      return;
    }
    onChange("");
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    onSubmit?.();
  };

  /**
   * 「粘贴」按钮：读剪贴板需要用户手势，这里正好是一次点击。
   * iOS Safari 会弹系统「允许粘贴」；读不到时把焦点留在输入框，
   * 提示长按手动粘贴——不假装成功、也不静默失败。
   */
  const pasteFromClipboard = async () => {
    if (disabled || pasting) return;
    setHint(null);
    setPasting(true);
    try {
      const text =
        typeof navigator !== "undefined" && navigator.clipboard?.readText
          ? await navigator.clipboard.readText()
          : "";
      if (!text) {
        setHint({ tone: "warn", text: HINT_NO_CODE });
      } else {
        applyText(text);
      }
    } catch {
      setHint({ tone: "warn", text: HINT_CLIPBOARD_BLOCKED });
    } finally {
      setPasting(false);
      input.current?.focus();
    }
  };

  return (
    <div className="invite-code-field">
      <div className="invite-code-head">
        <label className="invite-code-label" htmlFor={fieldId}>
          {label}
        </label>
        <button
          type="button"
          className="invite-code-paste"
          onClick={() => void pasteFromClipboard()}
          disabled={disabled || pasting}
          aria-label="从剪贴板粘贴邀请码"
        >
          <Icon name="paste" size={13} />
          <span>{pasting ? "读取中…" : "粘贴"}</span>
        </button>
      </div>
      <input
        id={fieldId}
        ref={input}
        className={className}
        value={value}
        onChange={handleChange}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        onFocus={onFocus}
        onCompositionEnd={handleCompositionEnd}
        placeholder={placeholder}
        inputMode="text"
        autoCapitalize="characters"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint={onSubmit ? "go" : "done"}
        disabled={disabled}
        aria-label={ariaLabel}
        data-testid={testId}
      />
      {hint ? (
        <p
          className={`invite-code-hint is-${hint.tone}`}
          role="status"
          aria-live="polite"
        >
          <Icon name={hint.tone === "ok" ? "check" : "help"} size={12} />
          <span>{hint.text}</span>
        </p>
      ) : helper ? (
        <p className="invite-code-hint is-helper">
          <Icon name="paste" size={12} />
          <span>{helper}</span>
        </p>
      ) : null}
    </div>
  );
}
