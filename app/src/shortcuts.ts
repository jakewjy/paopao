/**
 * 键盘交互的单一事实来源（⌘ 序列、平台修饰键、按键匹配、可编辑目标判断）。
 *
 * 为什么要有这一层：
 * - 帮助面板里列的快捷键和 App 真正分发的快捷键必须是同一份数据，
 *   以前侧栏搜索框写着「⌘ K」却没人监听，按下去毫无反应；
 * - macOS 用 ⌘，Windows / Linux 用 Ctrl，但代码里只写 `mod` 一次；
 * - 输入法选词、输入框打字、弹出层叠加时不能误触，判断逻辑收在这里。
 *
 * 约定：combo 全部小写、用 `+` 分隔，`mod` 代表平台主修饰键（mac 的 ⌘ / 其它平台的 Ctrl）。
 * 例如：`mod+k`、`alt+mod+arrowup`、`shift+enter`、`escape`、`?`。
 */

export type ShortcutScope = "global" | "sidebar" | "composer" | "palette" | "dialog";

export type ShortcutDef = {
  /** 规范化组合键，见文件头注释。 */
  combo: string;
  /** 帮助面板里这一行的人话说明。 */
  label: string;
  /** 分组：决定帮助面板的小标题，也决定这一条在哪儿生效。 */
  scope: ShortcutScope;
  /** 补充说明（例如「输入框为空时」）。 */
  note?: string;
  /** 同一动作的备选键位（例如⌥↑ 与输入框里的⌥⌘↑）；帮助面板用「或」并列展示。 */
  alternates?: string[];
};

export const SHORTCUT_GROUP_TITLES: Record<ShortcutScope, string> = {
  global: "全局",
  sidebar: "会话列表",
  composer: "输入与发送",
  palette: "搜索面板",
  dialog: "弹窗与浮层",
};

/** 帮助面板的分组顺序。 */
export const SHORTCUT_GROUP_ORDER: ShortcutScope[] = [
  "global",
  "sidebar",
  "composer",
  "palette",
  "dialog",
];

/**
 * 已实现的快捷键清单。新增快捷键时先加到这里，再在 App / Sidebar / ChatView 里接线，
 * 这样帮助面板永远和实际行为一致。
 */
export const SHORTCUTS: ShortcutDef[] = [
  // ---------- 全局 ----------
  {
    combo: "mod+k",
    label: "搜索会话、好友、聊天记录或功能",
    scope: "global",
    note: "在当前窗口打开搜索面板",
  },
  {
    combo: "mod+b",
    label: "收起 / 展开会话列表",
    scope: "global",
    note: "仅桌面双栏宽度",
  },
  {
    combo: "mod+,",
    label: "打开设置",
    scope: "global",
  },
  {
    combo: "alt+arrowup",
    label: "切换到上一个会话",
    scope: "global",
    note: "聊天页；输入框里用备选组合",
    alternates: ["alt+mod+arrowup"],
  },
  {
    combo: "alt+arrowdown",
    label: "切换到下一个会话",
    scope: "global",
    note: "聊天页；输入框里用备选组合",
    alternates: ["alt+mod+arrowdown"],
  },
  {
    combo: "mod+/",
    label: "打开键盘快捷键帮助",
    scope: "global",
    note: "输入框外也可以直接按 ?",
  },
  {
    combo: "escape",
    label: "关闭浮层 / 返回上一层",
    scope: "global",
    note: "优先关闭菜单、面板，单栏时最后退回会话列表",
  },

  // ---------- 会话列表 ----------
  {
    combo: "arrowup",
    label: "选中上一个会话",
    scope: "sidebar",
    note: "焦点在会话列表时",
  },
  {
    combo: "arrowdown",
    label: "选中下一个会话",
    scope: "sidebar",
    note: "焦点在会话列表时",
  },
  {
    combo: "home",
    label: "跳到第一个会话",
    scope: "sidebar",
    note: "焦点在会话列表时",
  },
  {
    combo: "end",
    label: "跳到最后一个会话",
    scope: "sidebar",
    note: "焦点在会话列表时",
  },
  {
    combo: "enter",
    label: "打开选中的会话",
    scope: "sidebar",
    note: "焦点在会话行上时",
  },

  // ---------- 输入与发送 ----------
  {
    combo: "enter",
    label: "发送消息",
    scope: "composer",
    note: "输入法选词与「发送键」设置优先",
  },
  {
    combo: "shift+enter",
    label: "换行",
    scope: "composer",
  },
  {
    combo: "arrowup",
    label: "编辑自己上一条文本消息",
    scope: "composer",
    note: "输入框为空、且没有在回复 / 编辑时",
  },
  {
    combo: "escape",
    label: "取消回复、取消编辑、收起表情面板",
    scope: "composer",
  },

  // ---------- 搜索面板 ----------
  {
    combo: "arrowup",
    label: "选中上一个结果",
    scope: "palette",
  },
  {
    combo: "arrowdown",
    label: "选中下一个结果",
    scope: "palette",
  },
  {
    combo: "tab",
    label: "在结果之间循环",
    scope: "palette",
    note: "Shift + Tab 往回",
  },
  {
    combo: "enter",
    label: "打开选中的结果",
    scope: "palette",
  },
  {
    combo: "escape",
    label: "关闭搜索面板",
    scope: "palette",
  },

  // ---------- 弹窗与浮层 ----------
  {
    combo: "escape",
    label: "关闭最外层弹窗 / 抽屉",
    scope: "dialog",
  },
];

/** 当前平台是不是 macOS（决定 ⌘ 还是 Ctrl）。 */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  // 新版浏览器优先用 userAgentData；旧版 / Electron 用 platform。
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData;
  const platform = uaData?.platform || navigator.platform || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** 平台主修饰键的英文名，给 aria-keyshortcuts 之类的场景用。 */
export function primaryModifierName(): "Meta" | "Control" {
  return isMacPlatform() ? "Meta" : "Control";
}

const KEY_LABELS: Record<string, string> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  escape: "Esc",
  enter: "Enter",
  tab: "Tab",
  space: "Space",
  backspace: "⌫",
  delete: "⌦",
  home: "Home",
  end: "End",
  pageup: "Page Up",
  pagedown: "Page Down",
};

/**
 * 把规范化 combo 渲染成可读键名：
 * mac → `⌘ K` / `⌥⌘ ↑`；其它 → `Ctrl + K` / `Ctrl + Alt + ↑`。
 */
export function formatCombo(combo: string): string {
  const tokens = combo.toLowerCase().split("+");
  const key = tokens.pop() ?? "";
  const label = KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  const mac = isMacPlatform();
  if (mac) {
    let prefix = "";
    if (tokens.includes("ctrl")) prefix += "⌃";
    if (tokens.includes("alt")) prefix += "⌥";
    if (tokens.includes("shift")) prefix += "⇧";
    if (tokens.includes("mod")) prefix += "⌘";
    return prefix ? `${prefix} ${label}` : label;
  }
  const parts: string[] = [];
  if (tokens.includes("mod") || tokens.includes("ctrl")) parts.push("Ctrl");
  if (tokens.includes("alt")) parts.push("Alt");
  if (tokens.includes("shift")) parts.push("Shift");
  parts.push(label);
  return parts.join(" + ");
}

/**
 * 把 combo 拆成一颗颗键帽（帮助面板 / 提示条用）。
 * mac：`["⌥⌘", "↑"]`；其它平台：`["Ctrl", "Alt", "↑"]`。
 */
export function comboChips(combo: string): string[] {
  const tokens = combo.toLowerCase().split("+");
  const key = tokens.pop() ?? "";
  const label = KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  if (isMacPlatform()) {
    let mods = "";
    if (tokens.includes("ctrl")) mods += "⌃";
    if (tokens.includes("alt")) mods += "⌥";
    if (tokens.includes("shift")) mods += "⇧";
    if (tokens.includes("mod") || tokens.includes("meta")) mods += "⌘";
    return [...(mods ? [mods] : []), label];
  }
  const chips: string[] = [];
  if (tokens.includes("mod") || tokens.includes("ctrl")) chips.push("Ctrl");
  if (tokens.includes("alt")) chips.push("Alt");
  if (tokens.includes("shift")) chips.push("Shift");
  chips.push(label);
  return chips;
}

/** 这一条快捷键在当前平台有没有修饰键（给 UI 判断要不要显示 kbd 用）。 */
export function comboHasModifier(combo: string): boolean {
  return /(^|\+)(mod|ctrl|alt|shift|meta)(\+|$)/.test(combo.toLowerCase());
}

/** 键盘事件归一化后的按键名，和 combo 的末段对齐。 */
function normalizeEventKey(event: KeyboardEvent): string {
  switch (event.key) {
    case "Escape":
      return "escape";
    case "Enter":
      return "enter";
    case "Tab":
      return "tab";
    case " ":
      return "space";
    case "Backspace":
      return "backspace";
    case "Delete":
      return "delete";
    case "ArrowUp":
      return "arrowup";
    case "ArrowDown":
      return "arrowdown";
    case "ArrowLeft":
      return "arrowleft";
    case "ArrowRight":
      return "arrowright";
    case "Home":
      return "home";
    case "End":
      return "end";
    case "PageUp":
      return "pageup";
    case "PageDown":
      return "pagedown";
    default:
      return event.key.toLowerCase();
  }
}

/** 字母 / 数字键对 Shift 敏感（大写字母是另一个键位）；标点符号由键盘布局决定，不比较 Shift。 */
function isShiftSensitiveKey(key: string): boolean {
  return /^[a-z0-9]$/i.test(key);
}

/**
 * 判断一次 keydown 是否命中某个 combo。
 * 修饰键要求精确匹配：⌘K 不会在 ⌘⇧K 时触发。
 */
export function matchesCombo(event: KeyboardEvent, combo: string): boolean {
  const tokens = combo.toLowerCase().split("+");
  const key = tokens.pop() ?? "";
  if (normalizeEventKey(event) !== key) return false;

  const wantMod = tokens.includes("mod");
  const wantAlt = tokens.includes("alt");
  const wantShift = tokens.includes("shift");
  const wantCtrl = tokens.includes("ctrl");
  const wantMeta = tokens.includes("meta");
  const mac = isMacPlatform();

  const wantMetaDown = mac ? wantMod || wantMeta : wantMeta;
  const wantCtrlDown = mac ? wantCtrl : wantMod || wantCtrl;
  if (event.metaKey !== wantMetaDown) return false;
  if (event.ctrlKey !== wantCtrlDown) return false;
  if (event.altKey !== wantAlt) return false;
  if (isShiftSensitiveKey(key) && event.shiftKey !== wantShift) return false;
  return true;
}

/** 输入法正在组词。组词过程中 Enter / Esc / 方向键都属于输入法，不能当成快捷键。 */
export function isComposingEvent(event: KeyboardEvent): boolean {
  if (event.isComposing) return true;
  // Safari / 部分浏览器的兼容信号。
  return (event as KeyboardEvent & { keyCode?: number }).keyCode === 229;
}

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "checkbox",
  "radio",
  "range",
  "file",
  "color",
  "image",
]);

/**
 * 焦点是不是在「会吃掉键盘输入」的控件里。
 * 是的话，不带修饰键的快捷键（方向键、字母、回车）一律不接管；
 * 带 ⌘ / Ctrl 的组合仍然生效（浏览器习惯）。
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const element = target.closest(
    "input, textarea, select, [contenteditable], [role='textbox']",
  );
  if (!element) return false;
  if (element instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(element.type.toLowerCase());
  }
  return true;
}

/** 焦点在会话列表里（用方向键上下选会话的上下文）。 */
export function isInsideSidebarList(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(".conversation-list, .conversation-rail"));
}
