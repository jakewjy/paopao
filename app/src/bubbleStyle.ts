/**
 * 聊天样式（气泡材质）的读写与应用。
 *
 * - 只把结果写到 <html data-bskin / data-palette / data-radius / data-fx / data-chatbg>；
 *   外观（data-appearance）和主题（data-skin）仍然由 appearance.ts / theme.ts 负责。
 * - 选择保存在 localStorage（键 paopao-bubble-style），刷新、重开桌面版都保留。
 * - 在 main.tsx 渲染前调用 applyStoredBubbleStyle()，首屏不会先闪默认气泡再变。
 * - 气泡只影响「自己发出的消息」；对方消息保持主题的中性气泡，
 *   和 QQ / 抖音的气泡装扮是同一套边界：不把自己的审美强加给对方。
 */

import { useSyncExternalStore } from "react";

export type BubbleSkin =
  | "classic"
  | "cat"
  | "orange"
  | "panda"
  | "rabbit"
  | "toast"
  | "cookie"
  | "melon"
  | "boba"
  | "strawberry"
  | "bubblewrap"
  | "denim"
  | "knit"
  | "comic"
  | "receipt"
  | "nightsky"
  | "milk"
  | "parcel"
  | "popsicle"
  | "cassette"
  | "polaroid"
  | "letter"
  | "wood"
  | "aquarium";

export type BubblePalette =
  | "auto"
  | "blue"
  | "rose"
  | "indigo"
  | "aurora"
  | "amber"
  | "pine";

export type BubbleRadius = "round" | "medium" | "sharp";

export type BubbleEffect = "none" | "sheen";

export type ChatBackground = "theme" | "paper" | "mist" | "dusk";

export type BubbleStyle = {
  skin: BubbleSkin;
  palette: BubblePalette;
  radius: BubbleRadius;
  effect: BubbleEffect;
  chatBg: ChatBackground;
};

export type BubbleSkinDef = {
  id: BubbleSkin;
  label: string;
  hint: string;
  /** 色板会改变这款材质的哪个小细节（面板里跟着色板一起显示）。 */
  paletteHint: string;
  tag?: string;
};

/**
 * 气泡装扮：动物 / 食物 / 小物件，全部纯 CSS 画的拟物材质。
 *
 * 顺序 = 面板里的排列顺序：经典 → 动物 → 食物 → 小物。
 * 每一款都有自己固定的“本体色”，色板不会把猫染成绿色，
 * 只染色板提示里说的那个小细节（内耳、腮红、果酱、缝线……）。
 */
export const BUBBLE_SKINS: BubbleSkinDef[] = [
  {
    id: "classic",
    label: "经典",
    hint: "默认的纯色气泡，跟随主题强调色",
    paletteHint: "经典跟随主题强调色；选一款材质后色板才生效",
  },
  {
    id: "cat",
    label: "趴趴猫",
    hint: "参考抖音：白气泡 + 一只趴着的灰猫，头在左、前爪搭在沿上、尾巴勾在右上",
    paletteHint: "猫猫自带灰白毛色，色板不改变它",
    tag: "人气",
  },
  {
    id: "orange",
    label: "趴趴橘猫",
    hint: "白气泡 + 一只趴着的橘猫：额头三道虎斑、奶白嘴套、卷尾巴在右上",
    paletteHint: "橘猫自带橘色毛，色板不改变它",
  },
  {
    id: "panda",
    label: "趴趴熊猫",
    hint: "白气泡 + 一只趴着的熊猫：黑耳朵、黑眼圈、白脚趾，右上靠着一根竹子",
    paletteHint: "熊猫自带黑白毛色，色板不改变它",
  },
  {
    id: "rabbit",
    label: "趴趴兔兔",
    hint: "白气泡 + 一只趴着的垂耳兔：粉内耳、腮红，胡萝卜靠在右上",
    paletteHint: "兔兔自带奶油毛色，色板不改变它",
  },
  {
    id: "toast",
    label: "吐司",
    hint: "厚边吐司 + 一块慢慢化掉的黄油，早上八点的气泡",
    paletteHint: "面包芯会染一点色板的颜色",
  },
  {
    id: "cookie",
    label: "曲奇",
    hint: "烤到金黄的曲奇 + 大颗巧克力豆，还掉了两块碎屑",
    paletteHint: "饼干芯会染一点色板的颜色",
  },
  {
    id: "melon",
    label: "西瓜",
    hint: "西瓜瓤 + 绿皮白瓤，贴着底边一排籽",
    paletteHint: "西瓜瓤跟着色板微微变色",
    tag: "夏天",
  },
  {
    id: "boba",
    label: "珍珠奶茶",
    hint: "奶茶底 + 沉在杯底的珍珠，吸管露在外面",
    paletteHint: "奶茶底会跟着色板换口味",
  },
  {
    id: "strawberry",
    label: "草莓",
    hint: "草莓籽 + 头顶小绿叶，甜度超标",
    paletteHint: "果肉颜色跟着色板微调",
  },
  {
    id: "bubblewrap",
    label: "气泡膜",
    hint: "一戳一个响的快递气泡膜，越聊越解压",
    paletteHint: "整张气泡膜跟着色板换底色",
    tag: "解压",
  },
  {
    id: "denim",
    label: "牛仔布",
    hint: "靛蓝斜纹 + 橙色双缝线 + 一颗铜扣",
    paletteHint: "橙色缝线换成色板的颜色",
  },
  {
    id: "knit",
    label: "毛线针织",
    hint: "手织毛衣的罗纹，冬天聊天的温度",
    paletteHint: "毛线纹里的一股线跟着色板",
  },
  {
    id: "comic",
    label: "漫画气泡",
    hint: "厚墨线 + 硬投影 + 角落半调网点 + 一颗红色小星，像从漫画里裁下来的一格",
    paletteHint: "自带黑白红墨色，色板不改变它",
  },
  {
    id: "receipt",
    label: "小票",
    hint: "热敏纸 + 底部齿孔 + 虚线 + 条形码，像刚打出来的一张聊天小票",
    paletteHint: "纸色会跟着色板微微发暖",
  },
  {
    id: "nightsky",
    label: "星空",
    hint: "深蓝夜空 + 一弯月亮和一把碎星，右上角挂着一小片银河",
    paletteHint: "夜空会跟着色板偏一点色",
  },
  {
    id: "milk",
    label: "牛奶盒",
    hint: "屋脊顶牛奶盒 + 条纹吸管 + 浅蓝封边，像刚从冰箱里拿出来的",
    paletteHint: "盒身冷白，色板不改变它",
  },
  {
    id: "parcel",
    label: "快递纸箱",
    hint: "瓦楞纸 + 封箱胶带 + 运单条码 + 红色易碎标，准备签收",
    paletteHint: "纸箱色会跟着色板偏一点",
  },
  {
    id: "popsicle",
    label: "冰棒",
    hint: "草莓牛奶冰棒，右上角被咬了一口，左下角插着一根木棍",
    paletteHint: "冰棒的粉色会跟着色板偏一点",
  },
  {
    id: "cassette",
    label: "磁带",
    hint: "深色塑料壳 + 米色贴纸 + 两个卷轴窗，拿它录一段话",
    paletteHint: "贴纸会跟着色板微微发暖",
  },
  {
    id: "polaroid",
    label: "拍立得",
    hint: "白边相纸 + 一张晚霞照片 + 顶上一条撕边胶带，像刚洗出来贴在聊天里",
    paletteHint: "照片自带暖色，色板不改变它",
  },
  {
    id: "letter",
    label: "信封火漆",
    hint: "米色信封 + 左侧航空边 + 三角封口 + 一枚火漆印，寄一封慢慢到的信",
    paletteHint: "信封纸色会跟着色板微微发暖",
  },
  {
    id: "wood",
    label: "木牌",
    hint: "一块带木纹、结节和两颗钉子的木牌，字是刻上去的",
    paletteHint: "木色会跟着色板偏一点",
  },
  {
    id: "aquarium",
    label: "鱼缸",
    hint: "一方浅水鱼缸：小鱼、水草、气泡和顶上一圈玻璃沿，字浮在水面上",
    paletteHint: "水色会跟着色板偏一点",
  },
];

export type BubblePaletteDef = {
  id: BubblePalette;
  label: string;
  chip: string;
  hint?: string;
};

export const BUBBLE_PALETTES: BubblePaletteDef[] = [
  {
    id: "auto",
    label: "自动",
    hint: "普通聊天用系统蓝，情侣聊天自动变成双色",
    chip: "linear-gradient(160deg, #97b4ff, #5c7ce8 50%, #c05a7e)",
  },
  {
    id: "blue",
    label: "蓝",
    chip: "linear-gradient(160deg, #97b4ff, #5c7ce8)",
  },
  {
    id: "rose",
    label: "玫瑰",
    chip: "linear-gradient(160deg, #ffb3c2, #d9557a)",
  },
  {
    id: "indigo",
    label: "靛紫",
    chip: "linear-gradient(160deg, #a99cff, #6a4ce0)",
  },
  {
    id: "aurora",
    label: "极光",
    chip: "linear-gradient(160deg, #6fe7d9, #5b8cff)",
  },
  {
    id: "amber",
    label: "琥珀",
    chip: "linear-gradient(160deg, #ffd37a, #f09a2e)",
  },
  {
    id: "pine",
    label: "墨绿",
    chip: "linear-gradient(160deg, #8fdcc0, #2f9e7a)",
  },
];

export const BUBBLE_RADII: { id: BubbleRadius; label: string; size: number }[] = [
  { id: "round", label: "圆润", size: 10 },
  { id: "medium", label: "标准", size: 7 },
  { id: "sharp", label: "硬朗", size: 4 },
];

export const BUBBLE_EFFECTS: { id: BubbleEffect; label: string; hint: string }[] = [
  { id: "none", label: "无", hint: "静态材质" },
  { id: "sheen", label: "流光", hint: "材质表面缓慢扫光" },
];

export const CHAT_BACKGROUNDS: {
  id: ChatBackground;
  label: string;
  hint: string;
  chip: string;
}[] = [
  {
    id: "theme",
    label: "跟随主题",
    hint: "保持当前主题的聊天背景",
    chip: "linear-gradient(180deg, #ffffff, #f5f5f7)",
  },
  {
    id: "paper",
    label: "纸感",
    hint: "暖白纸纹，吐司和曲奇最搭",
    chip: "linear-gradient(180deg, #fffdfa, #f1eadf)",
  },
  {
    id: "mist",
    label: "雾",
    hint: "冷雾渐变，气泡膜和草莓最搭",
    chip:
      "radial-gradient(80% 80% at 20% 10%, #cfe0ff, transparent 60%), radial-gradient(80% 80% at 90% 90%, #ffd9e8, transparent 60%), #f2f5fa",
  },
  {
    id: "dusk",
    label: "暮色",
    hint: "深蓝紫的夜里聊天，牛仔布和毛线针织最搭",
    chip:
      "radial-gradient(80% 80% at 20% 10%, #3b4a86, transparent 60%), radial-gradient(80% 80% at 90% 90%, #7a3248, transparent 60%), #0f1118",
  },
];

const STORAGE_KEY = "paopao-bubble-style";

// 默认是最素的「经典」纯色气泡：和设计提案（Apple 原生从容）的默认外观一致，
// 花哨材质必须由用户主动选择。见 design-proposal/README.md §6.5 第 6 条。
export const DEFAULT_BUBBLE_STYLE: BubbleStyle = {
  skin: "classic",
  palette: "auto",
  radius: "round",
  effect: "none",
  chatBg: "theme",
};

const SKIN_IDS = new Set<string>(BUBBLE_SKINS.map((item) => item.id));
const PALETTE_IDS = new Set<string>(BUBBLE_PALETTES.map((item) => item.id));
const RADIUS_IDS = new Set<string>(BUBBLE_RADII.map((item) => item.id));
const EFFECT_IDS = new Set<string>(BUBBLE_EFFECTS.map((item) => item.id));
const BACKGROUND_IDS = new Set<string>(CHAT_BACKGROUNDS.map((item) => item.id));

const listeners = new Set<() => void>();
let snapshot: BubbleStyle | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readStored(): BubbleStyle {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_BUBBLE_STYLE;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return DEFAULT_BUBBLE_STYLE;
    return normalize(parsed);
  } catch {
    return DEFAULT_BUBBLE_STYLE;
  }
}

function normalize(value: Partial<Record<keyof BubbleStyle, unknown>>): BubbleStyle {
  return {
    skin: (() => {
      const skin = typeof value.skin === "string" ? value.skin : "";
      // 2026-11-30 第二轮材质改版：蛙蛙 / 小黄鸭被「趴趴猫 / 趴趴橘猫」取代。
      // 当天选过这两款的用户保留他们的选择，而不是静默落回经典。
      const aliased = (
        {
          frog: "cat",
          duck: "orange",
        } as Record<string, string>
      )[skin];
      const resolved = aliased ?? skin;
      return SKIN_IDS.has(resolved)
        ? (resolved as BubbleSkin)
        : DEFAULT_BUBBLE_STYLE.skin;
    })(),
    palette:
      typeof value.palette === "string" && PALETTE_IDS.has(value.palette)
        ? (value.palette as BubblePalette)
        : DEFAULT_BUBBLE_STYLE.palette,
    radius:
      typeof value.radius === "string" && RADIUS_IDS.has(value.radius)
        ? (value.radius as BubbleRadius)
        : DEFAULT_BUBBLE_STYLE.radius,
    effect:
      typeof value.effect === "string" && EFFECT_IDS.has(value.effect)
        ? (value.effect as BubbleEffect)
        : DEFAULT_BUBBLE_STYLE.effect,
    chatBg:
      typeof value.chatBg === "string" && BACKGROUND_IDS.has(value.chatBg)
        ? (value.chatBg as ChatBackground)
        : DEFAULT_BUBBLE_STYLE.chatBg,
  };
}

/** 把样式写到 <html>，CSS 只看这几个属性。 */
export function applyBubbleStyle(style: BubbleStyle = getBubbleStyle()) {
  const root = document.documentElement;
  if (style.skin === "classic") {
    root.removeAttribute("data-bskin");
  } else {
    root.setAttribute("data-bskin", style.skin);
  }
  root.setAttribute("data-palette", style.palette);
  root.setAttribute("data-radius", style.radius);
  root.setAttribute("data-fx", style.effect);
  // 聊天背景已迁移到 chatBackground 模块（按会话 / 所有聊天，可自定义图片）。
  // 这里不再写 <html data-chatbg>，否则旧的全局背景会盖住按人设置的背景；
  // BubbleStyle.chatBg 只作为旧数据迁移的兼容字段保留。
}

function persist(style: BubbleStyle) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(style));
  } catch {
    /* 隐私模式下写不进去也不影响本次切换 */
  }
}

/** 渲染前的首次套用（main.tsx 在 createRoot 之前调用）。 */
export function applyStoredBubbleStyle() {
  snapshot = readStored();
  applyBubbleStyle(snapshot);
}

/** 当前样式（useSyncExternalStore 需要稳定引用，所以缓存一份）。 */
export function getBubbleStyle(): BubbleStyle {
  if (!snapshot) snapshot = readStored();
  return snapshot;
}

export function setBubbleStyle(patch: Partial<BubbleStyle>) {
  const style = normalize({ ...getBubbleStyle(), ...patch });
  snapshot = style;
  persist(style);
  applyBubbleStyle(style);
  listeners.forEach((listener) => listener());
}

export function resetBubbleStyle() {
  snapshot = { ...DEFAULT_BUBBLE_STYLE };
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* 忽略 */
  }
  applyBubbleStyle(snapshot);
  listeners.forEach((listener) => listener());
}

export function subscribeBubbleStyle(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 同一个浏览器的另一个标签页改了样式时跟着变。 */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    snapshot = readStored();
    applyBubbleStyle(snapshot);
    listeners.forEach((listener) => listener());
  });
}

export function useBubbleStyle(): BubbleStyle {
  return useSyncExternalStore(subscribeBubbleStyle, getBubbleStyle, getBubbleStyle);
}

export function bubbleSkinLabel(skin: BubbleSkin): string {
  return BUBBLE_SKINS.find((item) => item.id === skin)?.label ?? "经典";
}

export function isSkinned(style: BubbleStyle = getBubbleStyle()): boolean {
  return style.skin !== "classic";
}
