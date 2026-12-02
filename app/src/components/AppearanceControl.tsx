import { useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import {
  getStoredAppearance,
  setAppearance,
  subscribeAppearance,
  type Appearance,
} from "../appearance";
import { Icon } from "./Icon";

const OPTIONS: Array<{ value: Appearance; label: string; icon: "monitor" | "sun" | "moon" }> = [
  { value: "system", label: "跟随系统", icon: "monitor" },
  { value: "light", label: "浅色", icon: "sun" },
  { value: "dark", label: "深色", icon: "moon" },
];

export function useAppearance() {
  const appearance = useSyncExternalStore(
    subscribeAppearance,
    getStoredAppearance,
    () => "system" as Appearance,
  );
  return [appearance, setAppearance] as const;
}

/** 设置页里的三段式：跟随系统 / 浅色 / 深色。 */
export function AppearanceControl() {
  const [appearance, set] = useAppearance();
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = OPTIONS.findIndex((item) => item.value === appearance);
    let next = -1;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = index + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = OPTIONS.length - 1;
    else return;
    event.preventDefault();
    const wrapped = (next + OPTIONS.length) % OPTIONS.length;
    set(OPTIONS[wrapped].value);
    buttonsRef.current[wrapped]?.focus();
  };

  return (
    <div
      className="segmented appearance-segmented"
      role="radiogroup"
      aria-label="外观"
      onKeyDown={onKeyDown}
    >
      {OPTIONS.map((option, index) => (
        <button
          key={option.value}
          ref={(el) => { buttonsRef.current[index] = el; }}
          type="button"
          role="radio"
          aria-checked={appearance === option.value}
          tabIndex={appearance === option.value ? 0 : -1}
          className={`segmented-item${appearance === option.value ? " active" : ""}`}
          onClick={() => set(option.value)}
        >
          <Icon name={option.icon} size={14} />
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** 登录页右上角的圆形切换按钮：在浅色 / 深色之间直接切。 */
export function AppearanceToggle({ className = "" }: { className?: string }) {
  const [appearance, set] = useAppearance();
  const next: Appearance = appearance === "dark" ? "light" : "dark";
  const isDark =
    appearance === "dark" ||
    (appearance === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  return (
    <button
      type="button"
      className={`appearance-toggle ${className}`.trim()}
      onClick={() => set(next)}
      aria-label={isDark ? "切换到浅色外观" : "切换到深色外观"}
      title={isDark ? "切换到浅色外观" : "切换到深色外观"}
    >
      <Icon name={isDark ? "sun" : "moon"} size={17} />
    </button>
  );
}
