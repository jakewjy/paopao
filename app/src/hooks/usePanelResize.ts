import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 左右两栏的宽度调节（桌面双栏）。
 *
 * 设计层用两个 CSS 变量控制宽度：`--sidebar-w`（会话列表）和 `--panel-w`
 * （右侧关系 / 群信息栏）。这里只负责“记住用户拖出来的宽度 + 把宽度限制在
 * 合法范围”，App 把两个变量写到 `.app-shell` 的行内 style 上，两栏就会跟着变。
 *
 * 约束：
 * - 左栏 264–420px，右栏 272–460px；
 * - 中间聊天区至少留 400px；窗口缩小 / 旋转屏幕后自动把过大的宽度收回来；
 * - 只记在本机（和折叠状态一样），换设备按默认值；
 * - 双击 / 键盘 Enter 恢复默认：左 304px、右 320px（和设计层 token 一致）。
 */

const PREFIX = "paopao:";
const KEY_SIDEBAR = "sidebar-width";
const KEY_PANEL = "panel-width";

export const SIDEBAR_WIDTH = { default: 304, min: 264, max: 420 } as const;
export const PANEL_WIDTH = { default: 320, min: 272, max: 460 } as const;

/** 中间聊天区的最小宽度：拖宽任何一栏都不能把聊天区挤到 0。 */
const CHAT_MIN = 400;
const SHELL_MAX = 1600;
const SHELL_GUTTER = 32;
/** 只有 ≥1180px 才会显示右侧信息栏（和 styles.css 的断点一致）。 */
const PANEL_VISIBLE_MIN = 1180;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    const value = raw == null ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? clamp(value, min, max) : fallback;
  } catch {
    return fallback;
  }
}

function writeWidth(key: string, value: number): void {
  try {
    localStorage.setItem(PREFIX + key, String(Math.round(value)));
  } catch {
    // 隐私模式 / 存储被禁用时只在本次会话里生效。
  }
}

/** 当前 app-shell 的宽度（桌面端有 16px 外边距，且最宽 1600px）。 */
function shellWidth(): number {
  if (typeof window === "undefined") return SHELL_MAX;
  return clamp(window.innerWidth - SHELL_GUTTER, 0, SHELL_MAX);
}

/** 左栏最大宽度：给聊天区和（可见时的）右栏留够空间。 */
function sidebarMax(panelWidth: number): number {
  if (typeof window === "undefined") return SIDEBAR_WIDTH.max;
  const rightColumn = window.innerWidth >= PANEL_VISIBLE_MIN ? panelWidth : 0;
  const available = shellWidth() - rightColumn - CHAT_MIN;
  return clamp(available, SIDEBAR_WIDTH.min, SIDEBAR_WIDTH.max);
}

/** 右栏最大宽度：给聊天区和左栏留够空间。 */
function panelMax(sidebarWidth: number): number {
  if (typeof window === "undefined") return PANEL_WIDTH.max;
  const available = shellWidth() - sidebarWidth - CHAT_MIN;
  return clamp(available, PANEL_WIDTH.min, PANEL_WIDTH.max);
}

export function usePanelResize() {
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    readWidth(KEY_SIDEBAR, SIDEBAR_WIDTH.default, SIDEBAR_WIDTH.min, SIDEBAR_WIDTH.max),
  );
  const [panelWidth, setPanelWidth] = useState(() =>
    readWidth(KEY_PANEL, PANEL_WIDTH.default, PANEL_WIDTH.min, PANEL_WIDTH.max),
  );
  /** 正在拖拽哪一栏；App 用它给 .app-shell 加 data-resizing（关掉过渡动画）。 */
  const [resizing, setResizing] = useState<"sidebar" | "panel" | null>(null);

  const sidebarRef = useRef(sidebarWidth);
  const panelRef = useRef(panelWidth);
  sidebarRef.current = sidebarWidth;
  panelRef.current = panelWidth;

  // 每次变化都落盘：拖完刷新 / 重开桌面版保持用户自己拖的宽度。
  useEffect(() => {
    writeWidth(KEY_SIDEBAR, sidebarWidth);
  }, [sidebarWidth]);
  useEffect(() => {
    writeWidth(KEY_PANEL, panelWidth);
  }, [panelWidth]);

  // 窗口缩放 / 旋转 / 换设备后把过大的宽度收回到合法范围，避免聊天区被挤没。
  useEffect(() => {
    const onResize = () => {
      setSidebarWidth((current) => {
        const next = clamp(current, SIDEBAR_WIDTH.min, sidebarMax(panelRef.current));
        return next === current ? current : next;
      });
      setPanelWidth((current) => {
        // 右栏在 <1180px 时按设计隐藏；窄窗口里临时收窄的值不能当成用户偏好，
        // 否则窗口放大回 1440 后右栏会永远停在窄窗口的上限（并写进 localStorage）。
        if (window.innerWidth < PANEL_VISIBLE_MIN) return current;
        const next = clamp(current, PANEL_WIDTH.min, panelMax(sidebarRef.current));
        return next === current ? current : next;
      });
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);

  /** 拖动 / 键盘调整左栏宽度（自动收进合法范围）。 */
  const applySidebarWidth = useCallback((value: number) => {
    setSidebarWidth(clamp(value, SIDEBAR_WIDTH.min, sidebarMax(panelRef.current)));
  }, []);

  /** 拖动 / 键盘调整右栏宽度（自动收进合法范围）。 */
  const applyPanelWidth = useCallback((value: number) => {
    setPanelWidth(clamp(value, PANEL_WIDTH.min, panelMax(sidebarRef.current)));
  }, []);

  const resetSidebarWidth = useCallback(() => {
    setSidebarWidth(SIDEBAR_WIDTH.default);
  }, []);
  const resetPanelWidth = useCallback(() => {
    setPanelWidth(PANEL_WIDTH.default);
  }, []);

  return {
    sidebarWidth,
    panelWidth,
    /** 供 aria-valuemax / 拖拽上限用；随另一栏宽度与窗口大小变化。 */
    sidebarMax: sidebarMax(panelWidth),
    panelMax: panelMax(sidebarWidth),
    resizing,
    setResizing,
    applySidebarWidth,
    applyPanelWidth,
    resetSidebarWidth,
    resetPanelWidth,
  } as const;
}
