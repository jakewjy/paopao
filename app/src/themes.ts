/**
 * 主题皮肤注册表（default + glass + 24 套灰调高级主题）。
 *
 * 这里是主题的「唯一事实」：UI 图库、设置页文案、验收脚本都从 THEMES 取。
 * CSS 侧的调色板在 themes.css，以 <html data-skin="<id>"> 为选择器，id 必须与本文件一致。
 */

export type ThemeId =
  | "default"
  | "glass"
  | "mist"
  | "pearl"
  | "oat"
  | "stone"
  | "fog"
  | "graphite"
  | "mistblue"
  | "indigo"
  | "deepsea"
  | "navy"
  | "celadon"
  | "moss"
  | "sage"
  | "forest"
  | "sandstone"
  | "dune"
  | "honey"
  | "terracotta"
  | "rose"
  | "lavender"
  | "mauve"
  | "midnight"
  | "ink"
  | "obsidian";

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
  { id: "mist", label: "云雾", hint: "灰调蓝", tone: "adaptive" },
  { id: "pearl", label: "珍珠", hint: "暖白灰褐", tone: "adaptive" },
  { id: "oat", label: "燕麦", hint: "燕麦暖米", tone: "adaptive" },
  { id: "stone", label: "岩灰", hint: "冷灰蓝灰", tone: "adaptive" },
  { id: "fog", label: "雾灰", hint: "雾灰青蓝", tone: "adaptive" },
  { id: "graphite", label: "石墨", hint: "石墨蓝灰", tone: "dark" },
  { id: "mistblue", label: "雾蓝", hint: "雾霾蓝", tone: "adaptive" },
  { id: "indigo", label: "黛蓝", hint: "深靛蓝", tone: "adaptive" },
  { id: "deepsea", label: "深海", hint: "深海青", tone: "dark" },
  { id: "navy", label: "藏蓝", hint: "藏青蓝", tone: "dark" },
  { id: "celadon", label: "青瓷", hint: "青瓷绿", tone: "adaptive" },
  { id: "moss", label: "苔绿", hint: "苔藓绿", tone: "adaptive" },
  { id: "sage", label: "鼠尾草", hint: "鼠尾草绿", tone: "adaptive" },
  { id: "forest", label: "森林", hint: "森林绿", tone: "dark" },
  { id: "sandstone", label: "砂岩", hint: "砂岩暖", tone: "adaptive" },
  { id: "dune", label: "沙丘", hint: "沙丘驼", tone: "adaptive" },
  { id: "honey", label: "蜜糖", hint: "蜜糖金", tone: "adaptive" },
  { id: "terracotta", label: "陶土", hint: "陶土红", tone: "adaptive" },
  { id: "rose", label: "玫瑰", hint: "玫瑰灰", tone: "adaptive" },
  { id: "lavender", label: "薰衣草", hint: "薰衣草紫", tone: "adaptive" },
  { id: "mauve", label: "灰紫", hint: "灰紫", tone: "adaptive" },
  { id: "midnight", label: "午夜", hint: "星夜蓝", tone: "dark" },
  { id: "ink", label: "墨色", hint: "墨蓝黑", tone: "dark" },
  { id: "obsidian", label: "曜石", hint: "曜石金", tone: "dark" },
];

const THEME_IDS = new Set<string>(THEMES.map((theme) => theme.id));

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_IDS.has(value);
}

export function getThemeDef(id: ThemeId): ThemeDef {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}
