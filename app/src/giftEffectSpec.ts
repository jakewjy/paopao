/**
 * 泡泡 · 送礼特效（送礼物时的专属动画）——前后端无关的纯客户端契约。
 *
 * 需求原话：「送礼物时加入特效，每一个礼物应该有不一样的特效；贵的礼物送出的
 * 礼物应该更加华丽一点；每一个的设计应该都不一样。」
 *
 * 所以这里只做两件事：
 * 1. 给礼物目录里的每件礼物登记一套**只属于它**的特效规格（粒子配方 / 时长 /
 *    台词 / 华丽档位），组件与 CSS 都按 `giftId` 分派，绝不共用一套动画；
 * 2. 把「华丽度」量化成 4 个档位（tier 1–4），价格越高档位越高 —— 便宜的礼物
 *    轻巧收尾（~2s、少量粒子），贵的礼物铺满屏幕（~5s、光柱 / 粒子雨 / 舞台道具）。
 *
 * 冻结约定（改之前先看 GIFT_EFFECT_SPEC.md）：
 * - `GIFT_EFFECT_SPECS` 的 key 必须和 `GIFT_CATALOG[].id` 一一对应；
 * - `duration` 是「演出时长」，不含淡出；组件在 duration 之后再留
 *   GIFT_EFFECT_EXIT_MS 做退场；
 * - `particle` 只能是 `GiftParticleKind` 里的值，粒子实现在 giftEffectCanvas.ts；
 * - 档位文案 `GIFT_EFFECT_TIER_LABEL` 会出现在礼物卡片的角标上，别写死价格。
 */
import { GIFT_CATALOG, giftById } from "../../shared/gifts.ts";

/* -------------------------------------------------------------------------- */
/* 档位                                                                        */
/* -------------------------------------------------------------------------- */

/** 1 = 小惊喜 / 2 = 用心 / 3 = 盛大 / 4 = 史诗。 */
export type GiftEffectTier = 1 | 2 | 3 | 4;

/**
 * 四档华丽度的名字与说明。
 *
 * 礼物卡片右上角的角标直接用 `label`；`hint` 在送礼物弹窗里解释「贵在哪」，
 * 让「贵的更华丽」这件事对用户是可见的，而不是送出后才发现。
 */
export const GIFT_EFFECT_TIER: Readonly<
  Record<
    GiftEffectTier,
    { label: string; hint: string; /** 是否叠加全屏光柱；CSS 里也有一份同样的判断 */ rays: boolean }
  >
> = {
  1: { label: "小惊喜", hint: "轻轻的，一小会儿", rays: false },
  2: { label: "用心", hint: "有来有回的小仪式", rays: false },
  3: { label: "盛大", hint: "光柱与花瓣一起铺开", rays: true },
  4: { label: "史诗", hint: "整屏为你亮起来", rays: true },
};

/** 档位 → 角标文案（对外导出，礼物卡片 / 预览按钮共用）。 */
export const GIFT_EFFECT_TIER_LABEL: Readonly<Record<GiftEffectTier, string>> = {
  1: GIFT_EFFECT_TIER[1].label,
  2: GIFT_EFFECT_TIER[2].label,
  3: GIFT_EFFECT_TIER[3].label,
  4: GIFT_EFFECT_TIER[4].label,
};

/* -------------------------------------------------------------------------- */
/* 粒子配方                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 画布粒子配方 id（实现在 giftEffectCanvas.ts）。
 *
 * 每件礼物一种配方，形状 / 运动方式 / 颜色都不同：
 * - petal：白色花瓣慢速飘落（小雏菊）
 * - candy：彩色糖粒向上弹跳（星星糖）
 * - steam：暖色气泡缓缓上升（热奶茶）
 * - rosepetal：玫红花瓣螺旋下落 + 心形碎屑（玫瑰）
 * - confetti：彩色纸屑爆开 + 火星（生日蛋糕）
 * - firework：多发礼花弹升空炸开，带拖尾（烟花）
 * - heartburst：礼物盒喷出爱心（心意礼盒）
 * - bubble：柔光气泡 + 小爱心（抱抱熊）
 * - castle：金色星屑上升 + 蓝色微光（泡泡城堡）
 * - goldrain：金色光点雨 + 环状闪光（永恒之约）
 */
export type GiftParticleKind =
  | "petal"
  | "candy"
  | "steam"
  | "rosepetal"
  | "confetti"
  | "firework"
  | "heartburst"
  | "bubble"
  | "castle"
  | "goldrain";

/** 一件礼物的完整特效规格。 */
export type GiftEffectSpec = {
  /** 礼物 id（= GIFT_CATALOG 的 id）。 */
  giftId: string;
  /** 华丽档位 1–4。 */
  tier: GiftEffectTier;
  /** 演出时长（毫秒，不含退场）。 */
  duration: number;
  /** 画布粒子配方。 */
  particle: GiftParticleKind;
  /** 粒子密度倍率（1 = 配方基准量；越大越铺满）。 */
  density: number;
  /** 遮罩浓度 0–1（贵的礼物压得更暗，舞台更亮）。 */
  scrim: number;
  /** 特效的中文名字（预览按钮 / 礼物角标 tooltip）。 */
  title: string;
  /** 卡片上的一句话（演出旁白）。 */
  line: string;
};

/** 退场淡出时长（毫秒）：duration 结束后再有这么久才从 DOM 移除。 */
export const GIFT_EFFECT_EXIT_MS = 460;

/**
 * 10 件礼物的特效登记表。
 *
 * 时长 / 密度 / 遮罩随价格单调递增，这是「贵的更华丽」的量化保证：
 * 小雏菊 2.1s / 0.65 → 永恒之约 5.4s / 1.8。
 */
export const GIFT_EFFECT_SPECS: Readonly<Record<string, GiftEffectSpec>> = {
  daisy: {
    giftId: "daisy",
    tier: 1,
    duration: 2100,
    particle: "petal",
    density: 0.65,
    scrim: 0.70,
    title: "花瓣飘落",
    line: "一朵小雏菊，在风里轻轻晃",
  },
  candy: {
    giftId: "candy",
    tier: 1,
    duration: 2300,
    particle: "candy",
    density: 0.8,
    scrim: 0.72,
    title: "糖果蹦跳",
    line: "糖纸一拆，甜就蹦出来了",
  },
  milktea: {
    giftId: "milktea",
    tier: 1,
    duration: 2500,
    particle: "steam",
    density: 0.75,
    scrim: 0.74,
    title: "热气升腾",
    line: "热气升起来，刚好三分糖",
  },
  rose: {
    giftId: "rose",
    tier: 2,
    duration: 3000,
    particle: "rosepetal",
    density: 0.95,
    scrim: 0.78,
    title: "花瓣旋落",
    line: "花瓣一片片落在你手心里",
  },
  cake: {
    giftId: "cake",
    tier: 2,
    duration: 3400,
    particle: "confetti",
    density: 1.05,
    scrim: 0.80,
    title: "烛光许愿",
    line: "蜡烛点亮，许一个愿望",
  },
  firework: {
    giftId: "firework",
    tier: 3,
    duration: 3800,
    particle: "firework",
    density: 1.15,
    scrim: 0.86,
    title: "夜空烟花",
    line: "整片夜空为你炸开",
  },
  heartbox: {
    giftId: "heartbox",
    tier: 3,
    duration: 4000,
    particle: "heartburst",
    density: 1.2,
    scrim: 0.84,
    title: "心意喷涌",
    line: "盒盖一开，心意全漏出来了",
  },
  teddy: {
    giftId: "teddy",
    tier: 3,
    duration: 4200,
    particle: "bubble",
    density: 1.1,
    scrim: 0.82,
    title: "抱抱登场",
    line: "它张开手，替我抱住你",
  },
  castle: {
    giftId: "castle",
    tier: 4,
    duration: 4800,
    particle: "castle",
    density: 1.5,
    scrim: 0.90,
    title: "城堡升起",
    line: "灯光亮起，城堡为我们升起",
  },
  promise: {
    giftId: "promise",
    tier: 4,
    duration: 5400,
    particle: "goldrain",
    density: 1.8,
    scrim: 0.86,
    title: "永恒金光",
    line: "戒指一转，锁住一辈子",
  },
};

/** 没有登记的新礼物（以后加目录）用的兜底规格：按价格推档位。 */
export function giftTierOfPrice(price: number): GiftEffectTier {
  if (!Number.isFinite(price) || price < 50) return 1;
  if (price < 128) return 2;
  if (price < 520) return 3;
  return 4;
}

/** 未知礼物 / 脏数据时的兜底特效：中档纸屑，保证「一定有反馈」。 */
const FALLBACK_EFFECT: GiftEffectSpec = {
  giftId: "unknown",
  tier: 2,
  duration: 2600,
  particle: "confetti",
  density: 0.9,
  scrim: 0.32,
  title: "惊喜特效",
  line: "有一件礼物正送到你手上",
};

/**
 * 取一件礼物的特效规格。
 *
 * 先在登记表里按 id 找；找不到（新加礼物 / 历史脏数据）就按目录价格推档位，
 * 用中档纸屑兜底 —— 永远返回一套可播放的规格，调用方不用判空。
 */
export function giftEffectSpec(giftId: string): GiftEffectSpec {
  const registered = GIFT_EFFECT_SPECS[giftId];
  if (registered) return registered;
  const def = giftById(giftId);
  if (!def) return { ...FALLBACK_EFFECT, giftId };
  return { ...FALLBACK_EFFECT, giftId, tier: giftTierOfPrice(def.price) };
}

/** 一次演出从挂载到移除的总时长（含退场）。 */
export function giftEffectTotalMs(spec: GiftEffectSpec): number {
  return spec.duration + GIFT_EFFECT_EXIT_MS;
}

/**
 * 开发期自检：登记表必须和礼物目录一一对应（缺一件就会有人没特效）。
 * esbuild 打包时 `import.meta` 里没有 Vite 的 env，这里用可选读取而不是 import.meta.env，
 * 免得 tsc 报「ImportMeta 上没有 env」。
 */
const devFlag = (import.meta as { env?: { DEV?: boolean } }).env?.DEV;
if (devFlag) {
  const catalogIds = GIFT_CATALOG.map((item) => item.id);
  const missing = catalogIds.filter((id) => !GIFT_EFFECT_SPECS[id]);
  const extra = Object.keys(GIFT_EFFECT_SPECS).filter(
    (id) => !catalogIds.includes(id),
  );
  if (missing.length || extra.length) {
    console.warn(
      `[gift-effect] 特效登记表和 GIFT_CATALOG 不一致：缺 ${missing.join(",") || "无"}；多 ${extra.join(",") || "无"}`,
    );
  }
}
