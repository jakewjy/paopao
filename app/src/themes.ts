/**
 * 主题皮肤注册表（8 套）。
 *
 * 这里是主题的「唯一事实」：UI 图库、设置页文案、验收脚本都从 THEMES 取，
 * 不再各处硬编码主题列表。CSS 侧的调色板在 themes.css，以
 * `<html data-skin="<id>">` 为选择器，id 必须与本文件一致。
 */

export type ThemeId =
  | "default"
  | "glass"
  | "paper"
  | "midnight"
  | "sakura"
  | "mint"
  | "sunset"
  | "mono";

/** adaptive：浅色/深色各一套；dark：固定深色皮肤。 */
export type ThemeTone = "adaptive" | "dark";

export type ThemeDef = {
  id: ThemeId;
  label: string;
  hint: string;
  tone: ThemeTone;
};

export const THEMES: ThemeDef[] = [
  { id: "default", label: "默认", hint: "Apple 纯色", tone: "adaptive" },
  { id: "glass", label: "毛玻璃", hint: "中性磨砂", tone: "adaptive" },
  { id: "paper", label: "纸感", hint: "暖纸墨蓝", tone: "adaptive" },
  { id: "midnight", label: "极夜", hint: "星空深蓝", tone: "dark" },
  { id: "sakura", label: "樱花", hint: "柔粉玫瑰", tone: "adaptive" },
  { id: "mint", label: "薄荷", hint: "鼠尾草绿", tone: "adaptive" },
  { id: "sunset", label: "日落", hint: "蜜桃陶土", tone: "adaptive" },
  { id: "mono", label: "黑白", hint: "编辑灰阶", tone: "adaptive" },
];

const THEME_IDS = new Set<string>(THEMES.map((theme) => theme.id));

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_IDS.has(value);
}

export function getThemeDef(id: ThemeId): ThemeDef {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}
