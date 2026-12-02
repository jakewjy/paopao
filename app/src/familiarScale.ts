/**
 * 关怀 / 大字号模式（顺手版聊天页配套）。
 *
 * - 只把结果写到 <html data-familiar-size="large">；默认（标准）时移除属性。
 * - 选择保存在 localStorage，刷新 / 重开桌面版都保留。
 * - 在 main.tsx 渲染前调用 applyStoredFamiliarScale()，避免首屏闪一下标准字号。
 */

export type FamiliarScale = "standard" | "large";

const STORAGE_KEY = "paopao-familiar-size";

const listeners = new Set<() => void>();

function isScale(value: unknown): value is FamiliarScale {
  return value === "standard" || value === "large";
}

export function getStoredFamiliarScale(): FamiliarScale {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isScale(stored) ? stored : "standard";
  } catch {
    return "standard";
  }
}

function paint(scale: FamiliarScale) {
  const root = document.documentElement;
  if (scale === "large") {
    root.setAttribute("data-familiar-size", "large");
  } else {
    root.removeAttribute("data-familiar-size");
  }
}

export function applyStoredFamiliarScale() {
  paint(getStoredFamiliarScale());

  // 同一个浏览器的另一个标签页改了字号：storage 事件只在其它标签页触发，
  // 本页重新读一遍并重画，同时通知设置弹窗里的分段控件。
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      paint(getStoredFamiliarScale());
      listeners.forEach((listener) => listener());
    });
  }
}

export function setFamiliarScale(scale: FamiliarScale) {
  try {
    window.localStorage.setItem(STORAGE_KEY, scale);
  } catch {
    /* 隐私模式下写不进去也不影响本次生效 */
  }
  paint(scale);
  listeners.forEach((listener) => listener());
}

export function subscribeFamiliarScale(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
