/**
 * 头像颜色 → 低饱和 monogram 配色 token 的展示层映射。
 *
 * 老数据里存的是早期的玫红/藏青/墨绿等高饱和色，数据库不动；
 * 这里只把「任意一个颜色字符串」稳定地归到 8 个低饱和 tint 之一，
 * 由 avatar.css 提供 --av-bg / --av-fg。同一个颜色永远得到同一个 tint，
 * 列表刷新、换页面都不会跳色。
 *
 * 设计契约见 dsh-scratchpad/design-avatars/DESIGN_CONTRACT.md §1.2 / §1.3。
 */

export type AvatarTint =
  | "rose"
  | "indigo"
  | "violet"
  | "teal"
  | "amber"
  | "blue"
  | "green"
  | "slate";

/** 调色板里的 8 个 tint（头像语言的全部取值）。 */
export const AVATAR_TINTS: readonly AvatarTint[] = [
  "rose",
  "indigo",
  "violet",
  "teal",
  "amber",
  "blue",
  "green",
  "slate",
];

/** 历史数据里真实出现过的颜色；key 是小写 hex。 */
const KNOWN_TINTS: Readonly<Record<string, AvatarTint>> = {
  // 玫红 / 玫瑰
  "#ff2d55": "rose",
  "#ff375f": "rose",
  "#c2185b": "rose",
  "#be123c": "rose",
  "#8c3b4a": "rose",
  "#9d174d": "rose",
  // 靛蓝 / 藏青
  "#5e5ce6": "indigo",
  "#1f2a44": "indigo",
  // 紫
  "#af52de": "violet",
  "#bf5af2": "violet",
  "#6d28d9": "violet",
  "#7c3aed": "violet",
  // 青
  "#30b0c7": "teal",
  "#40c8e0": "teal",
  "#0f766e": "teal",
  "#0e7490": "teal",
  // 琥珀
  "#ff9f0a": "amber",
  "#b45309": "amber",
  // 蓝
  "#0a84ff": "blue",
  "#0369a1": "blue",
  "#2563eb": "blue",
  "#1d4ed8": "blue",
  // 绿
  "#30d158": "green",
  "#4d7c0f": "green",
  // 中性灰
  "#8e8e93": "slate",
  "#94a3b8": "slate",
  "#334155": "slate",
};

/**
 * 未知颜色按 HSL 色相归到最近的 tint。
 * 色相锚点：rose≈350°/0°（pink≈330° 也归 rose）、amber≈35°、green≈140°、
 * teal≈185°、blue≈210°、indigo≈240°、violet≈285°。
 */
const HUE_ANCHORS: ReadonlyArray<{ hue: number; tint: AvatarTint }> = [
  { hue: 0, tint: "rose" },
  { hue: 35, tint: "amber" },
  { hue: 140, tint: "green" },
  { hue: 185, tint: "teal" },
  { hue: 210, tint: "blue" },
  { hue: 240, tint: "indigo" },
  { hue: 285, tint: "violet" },
  { hue: 335, tint: "rose" },
];

const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/;

function parseHex(color: string): [number, number, number] | null {
  if (!HEX_PATTERN.test(color)) return null;
  const value =
    color.length === 4
      ? color
          .slice(1)
          .split("")
          .map((char) => char + char)
          .join("")
      : color.slice(1);
  const number = Number.parseInt(value, 16);
  return [(number >> 16) & 0xff, (number >> 8) & 0xff, number & 0xff];
}

function hueOf([red, green, blue]: [number, number, number]): number {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let hue: number;
  if (max === r) {
    hue = ((g - b) / delta) % 6;
  } else if (max === g) {
    hue = (b - r) / delta + 2;
  } else {
    hue = (r - g) / delta + 4;
  }
  hue *= 60;
  return hue < 0 ? hue + 360 : hue;
}

function nearestTint(hue: number): AvatarTint {
  let tint: AvatarTint = "slate";
  let best = Number.POSITIVE_INFINITY;
  for (const anchor of HUE_ANCHORS) {
    const raw = Math.abs(hue - anchor.hue);
    const distance = Math.min(raw, 360 - raw);
    if (distance < best) {
      best = distance;
      tint = anchor.tint;
    }
  }
  return tint;
}

/**
 * 任意历史颜色 → 低饱和 tint。
 * null / 空串 / 非 hex 字符串统一落到中性 slate，不会抛错。
 */
export function avatarTint(color: string | null | undefined): AvatarTint {
  if (!color) return "slate";
  const normalized = color.trim().toLowerCase();
  const known = KNOWN_TINTS[normalized];
  if (known) return known;
  const rgb = parseHex(normalized);
  if (!rgb) return "slate";
  return nearestTint(hueOf(rgb));
}
