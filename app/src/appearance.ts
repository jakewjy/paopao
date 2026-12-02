/**
 * 外观（浅色 / 深色 / 跟随系统）的读写与应用。
 *
 * - 只把结果写到 <html data-appearance="light|dark">；
 *   “跟随系统”时移除该属性，交给 CSS 的 prefers-color-scheme 处理。
 * - 选择保存在 localStorage，刷新、重开桌面版都保留。
 * - 在 main.tsx 渲染前调用 applyStoredAppearance()，避免首屏闪一下白底。
 */

export type Appearance = "system" | "light" | "dark";
export type ResolvedAppearance = "light" | "dark";

const STORAGE_KEY = "paopao-appearance";
const THEME_COLORS: Record<ResolvedAppearance, string> = {
  light: "#f5f5f7",
  dark: "#0b0b0d",
};

/** 某个深浅结果对应的浏览器主题色，主题层（固定深色皮肤）也要用。 */
export function appearanceThemeColor(resolved: ResolvedAppearance): string {
  return THEME_COLORS[resolved];
}

const listeners = new Set<() => void>();
const media =
  typeof window !== "undefined" && window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

function isAppearance(value: unknown): value is Appearance {
  return value === "system" || value === "light" || value === "dark";
}

export function getStoredAppearance(): Appearance {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isAppearance(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function resolveAppearance(appearance: Appearance): ResolvedAppearance {
  if (appearance === "light" || appearance === "dark") return appearance;
  return media?.matches ? "dark" : "light";
}

function paint(appearance: Appearance) {
  const root = document.documentElement;
  const resolved = resolveAppearance(appearance);

  if (appearance === "system") {
    root.removeAttribute("data-appearance");
  } else {
    root.setAttribute("data-appearance", appearance);
  }
  // 这次解析出来的实际深浅色，给 CSS 用（深色层次层只看这一个属性，
  // 不用为「手动深色 / 跟随系统深色」各写一套选择器）。
  root.setAttribute("data-resolved-appearance", resolved);
  root.style.colorScheme = resolved;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLORS[resolved]);
}

export function applyStoredAppearance() {
  paint(getStoredAppearance());

  // “跟随系统”时，系统切换深浅色要立刻跟上。
  media?.addEventListener("change", () => {
    if (getStoredAppearance() === "system") {
      paint("system");
      listeners.forEach((listener) => listener());
    }
  });

  // 同一个浏览器的另一个标签页改了外观：storage 事件只在其它标签页触发，
  // 本页重新读一遍并把结果画到 <html>，不用刷新。
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      paint(getStoredAppearance());
      listeners.forEach((listener) => listener());
    });
  }
}

export function setAppearance(appearance: Appearance) {
  try {
    window.localStorage.setItem(STORAGE_KEY, appearance);
  } catch {
    /* 隐私模式下写不进去也不影响本次切换 */
  }
  paint(appearance);
  listeners.forEach((listener) => listener());
}

export function subscribeAppearance(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
