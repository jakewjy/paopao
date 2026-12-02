/**
 * 主题皮肤的读写与应用。
 *
 * - 主题 id 注册在 themes.ts；这里只负责持久化与写 <html data-skin="<id>">。
 * - 默认主题时移除该属性（和「从没设置过」保持同一种状态）。
 * - 与「外观」（data-appearance：浅色 / 深色 / 跟随系统）正交：
 *   除固定深色的「极夜」外，每套主题都准备了浅色、深色两套调色板。
 * - 在 main.tsx 渲染前调用 applyStoredTheme()，避免首屏闪一下别的主题。
 */

import {
  appearanceThemeColor,
  getStoredAppearance,
  resolveAppearance,
  subscribeAppearance,
} from "./appearance";
import { getThemeDef, isThemeId, type ThemeId } from "./themes";

export type Theme = ThemeId;

const STORAGE_KEY = "paopao-theme";

const listeners = new Set<() => void>();

export function getStoredTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isThemeId(stored) ? stored : "default";
  } catch {
    return "default";
  }
}

/**
 * 把主题写到 <html>，CSS 只看这一个属性；默认主题不留下多余属性。
 *
 * 固定深色的主题（极夜）还要把 color-scheme / theme-color 一起压成深色，
 * 否则浏览器滚动条、原生表单控件会按浅色渲染，和皮肤观感打架。
 */
function paint(theme: Theme) {
  const root = document.documentElement;
  if (theme === "default") {
    root.removeAttribute("data-skin");
  } else {
    root.setAttribute("data-skin", theme);
  }

  const fixedDark = getThemeDef(theme).tone === "dark";
  const resolved = fixedDark ? "dark" : resolveAppearance(getStoredAppearance());
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", appearanceThemeColor(resolved));
}

// 外观切换后，固定深色皮肤要把 color-scheme 重新拉回 dark（appearance 先写、这里兜底）。
subscribeAppearance(() => paint(getStoredTheme()));

export function applyStoredTheme() {
  paint(getStoredTheme());

  // 同一个浏览器的另一个标签页换了主题：storage 事件只在其它标签页触发，
  // 本页重读并重画（与 appearance / chatBackground / bubbleStyle 的跨标签行为一致）。
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      paint(getStoredTheme());
      listeners.forEach((listener) => listener());
    });
  }
}

export function setTheme(theme: Theme) {
  try {
    if (theme === "default") {
      // 默认主题不写值，和「从没设置过」保持同一种状态。
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, theme);
    }
  } catch {
    /* 隐私模式下写不进去也不影响本次切换 */
  }
  paint(theme);
  listeners.forEach((listener) => listener());
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
