import { useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { getStoredTheme, setTheme, subscribeTheme, type Theme } from "../theme";
import { THEMES } from "../themes";
import { Icon } from "./Icon";

export function useTheme() {
  return useSyncExternalStore(subscribeTheme, getStoredTheme, () => "default" as Theme);
}

/** 设置页「主题」：8 套主题的预览卡图库，点击立即生效。 */
export function ThemeControl() {
  const theme = useTheme();
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([]);

  // WAI-ARIA radio group：方向键在同组内移动并选中（组内只有当前项可 Tab 进入）。
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = THEMES.findIndex((item) => item.id === theme);
    let next = -1;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = index + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = THEMES.length - 1;
    else return;
    event.preventDefault();
    const wrapped = (next + THEMES.length) % THEMES.length;
    setTheme(THEMES[wrapped].id);
    buttonsRef.current[wrapped]?.focus();
  };

  return (
    <div
      className="theme-choices"
      role="radiogroup"
      aria-label="主题"
      onKeyDown={onKeyDown}
    >
      {THEMES.map((option, index) => {
        const active = theme === option.id;
        return (
          <button
            key={option.id}
            ref={(el) => { buttonsRef.current[index] = el; }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            tabIndex={active ? 0 : -1}
            className={`theme-choice${active ? " active" : ""}`}
            onClick={() => setTheme(option.id)}
          >
            <span
              className={`theme-choice-preview theme-choice-preview-${option.id}`}
              aria-hidden="true"
            >
              <i />
              <i />
              <i />
            </span>
            <span className="theme-choice-label">
              <b>{option.label}</b>
              <small>{option.hint}</small>
            </span>
            <span className="theme-choice-check" aria-hidden="true">
              <Icon name="check" size={11} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
