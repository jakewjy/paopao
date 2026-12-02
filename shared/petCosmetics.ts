/**
 * 泡泡衣橱 · 装扮目录 / Look 类型 / 调色盘 / 校验
 * ------------------------------------------------------------
 * 前后端共用：服务端用这里的目录做价格权威判定与穿脱校验；
 * 客户端用同一份目录渲染商城，不信任本地价格。
 * 纯数据与纯函数，无 DOM / Node 依赖。
 *
 * 契约见 AI_PET_SPEC.md §二十一。
 */

export type PetCosmeticSlot =
  | "outfit"
  | "headwear"
  | "face"
  | "back"
  | "effect"
  | "aura";

export type PetCosmeticRarity = "basic" | "common" | "rare" | "epic";

export type PetCosmeticItem = {
  id: string;
  slot: PetCosmeticSlot;
  name: string;
  description: string;
  /** 0 = 默认/免费；付费商品以服务端目录为准。 */
  price: number;
  rarity: PetCosmeticRarity;
  /** 商品卡片的强调色（纯展示）。 */
  accent: string;
};

export type PetColorOption = {
  id: string;
  name: string;
  hex: string;
};

export type PetLookColors = {
  /** 发色主色；实际 4 段发色由渲染层派生。 */
  hair: string;
  /** 服装主色。 */
  outfit: string;
  /** 特效粒子/光环主色。 */
  effect: string;
};

export type PetLook = {
  outfit: string;
  headwear: string;
  face: string;
  back: string;
  effect: string;
  aura: string;
  colors: PetLookColors;
};

export type PetCustomDesign = {
  id: string;
  name: string;
  look: PetLook;
  createdAt: number;
};

export type PetCosmeticsSnapshot = {
  catalog: PetCosmeticItem[];
  owned: string[];
  look: PetLook;
  customDesigns: PetCustomDesign[];
};

export const PET_COSMETIC_SLOTS: readonly PetCosmeticSlot[] = [
  "outfit",
  "headwear",
  "face",
  "back",
  "effect",
  "aura",
] as const;

export const PET_COSMETIC_SLOT_LABEL: Record<PetCosmeticSlot, string> = {
  outfit: "服装",
  headwear: "头饰",
  face: "面饰",
  back: "背饰",
  effect: "特效",
  aura: "光环",
};

export const PET_COSMETIC_RARITY_LABEL: Record<PetCosmeticRarity, string> = {
  basic: "基础",
  common: "普通",
  rare: "稀有",
  epic: "史诗",
};

export const PET_CUSTOM_DESIGN_LIMIT = 8;
export const PET_CUSTOM_DESIGN_NAME_MAX = 20;

/** 调色盘：DIY 只能从这些颜色里选，服务端按 hex 校验。 */
export const PET_HAIR_COLORS: readonly PetColorOption[] = [
  { id: "deep-blue", name: "深海蓝", hex: "#1c2b4a" },
  { id: "night-purple", name: "夜紫", hex: "#3b2a6b" },
  { id: "rose-pink", name: "玫瑰粉", hex: "#5b2a5e" },
  { id: "mint-green", name: "薄荷绿", hex: "#1f4d46" },
  { id: "chestnut", name: "栗棕", hex: "#4a3028" },
  { id: "silver", name: "银灰", hex: "#6b7280" },
  { id: "honey", name: "蜜金", hex: "#6b4f1f" },
  { id: "ink", name: "墨黑", hex: "#1a2333" },
] as const;

export const PET_OUTFIT_COLORS: readonly PetColorOption[] = [
  { id: "cream", name: "奶油白", hex: "#f7f5ef" },
  { id: "navy", name: "海军蓝", hex: "#2f4a72" },
  { id: "rose", name: "樱粉", hex: "#c98aa8" },
  { id: "mint", name: "薄荷", hex: "#9dd6c4" },
  { id: "lavender", name: "薰衣草", hex: "#c9b8f0" },
  { id: "charcoal", name: "炭灰", hex: "#3a3f4a" },
] as const;

export const PET_EFFECT_COLORS: readonly PetColorOption[] = [
  { id: "gold", name: "星金", hex: "#ffd166" },
  { id: "rose", name: "樱粉", hex: "#ff9bc0" },
  { id: "cyan", name: "冰蓝", hex: "#7bdff2" },
  { id: "violet", name: "紫罗兰", hex: "#b388ff" },
  { id: "mint", name: "薄荷", hex: "#7ef0c0" },
  { id: "white", name: "雪白", hex: "#ffffff" },
  { id: "rainbow", name: "彩虹", hex: "#ff7ab6" },
  { id: "amber", name: "琥珀", hex: "#ffb45e" },
] as const;

export const PET_COSMETIC_CATALOG: readonly PetCosmeticItem[] = [
  // ---------- 服装 ----------
  { id: "outfit-uniform", slot: "outfit", name: "校园制服", description: "蓝调校园的基础款：白衬衫 + 灰蓝百褶裙/长裤。", price: 0, rarity: "basic", accent: "#8fa0c8" },
  { id: "outfit-sailor", slot: "outfit", name: "水手服", description: "海军领 + 水手领巾，裙摆换成深蓝色。", price: 60, rarity: "common", accent: "#3f6fa8" },
  { id: "outfit-hoodie", slot: "outfit", name: "奶油背带裙", description: "白衬衫外搭奶油色背带裙，腹前小口袋 + 百褶裙摆。", price: 120, rarity: "rare", accent: "#e7b86a" },
  { id: "outfit-stardress", slot: "outfit", name: "星夜小礼服", description: "深蓝礼服 + 星纹裙摆 + 小披肩，约会的晚上穿。", price: 180, rarity: "epic", accent: "#8b7cf6" },
  { id: "outfit-pajama", slot: "outfit", name: "云朵家居服", description: "云朵包边的软罩衫，门襟纽扣 + 袖口小云朵，居家首选。", price: 150, rarity: "rare", accent: "#b9d4e8" },

  // ---------- 头饰 ----------
  { id: "headwear-none", slot: "headwear", name: "不戴", description: "保持原样的高髻。", price: 0, rarity: "basic", accent: "#9aa4b2" },
  { id: "headwear-bow", slot: "headwear", name: "蓝蝶结", description: "小小一只蓝蝶结，入门免费。", price: 0, rarity: "basic", accent: "#4f7fd0" },
  { id: "headwear-cat-ears", slot: "headwear", name: "猫耳", description: "软乎猫耳，会随动作轻轻晃。", price: 60, rarity: "common", accent: "#d295b0" },
  { id: "headwear-bunny-ears", slot: "headwear", name: "兔耳", description: "长长的兔耳，向后垂下更乖。", price: 60, rarity: "common", accent: "#f0c7d8" },
  { id: "headwear-flower-crown", slot: "headwear", name: "花环", description: "春日小花环，带一点绿叶。", price: 90, rarity: "rare", accent: "#e6a6b8" },
  { id: "headwear-crown", slot: "headwear", name: "小皇冠", description: "金色小皇冠，今天就是主角。", price: 180, rarity: "epic", accent: "#f0c75e" },

  // ---------- 面饰 ----------
  { id: "face-none", slot: "face", name: "不戴", description: "干净的脸蛋。", price: 0, rarity: "basic", accent: "#9aa4b2" },
  { id: "face-round-glasses", slot: "face", name: "圆框眼镜", description: "细边圆框，斯文三分钟。", price: 40, rarity: "common", accent: "#6e7f9e" },
  { id: "face-star-stickers", slot: "face", name: "星星眼贴", description: "眼角两颗小星星。", price: 60, rarity: "common", accent: "#f3c760" },

  // ---------- 背饰 ----------
  { id: "back-none", slot: "back", name: "不戴", description: "轻装上阵。", price: 0, rarity: "basic", accent: "#9aa4b2" },
  { id: "back-bubble-wings", slot: "back", name: "泡泡翅膀", description: "半透明泡泡翅膀，走路时轻轻晃。", price: 120, rarity: "rare", accent: "#7bdff2" },
  { id: "back-angel-wings", slot: "back", name: "小天使翅膀", description: "奶白羽翼，带一点金色边。", price: 160, rarity: "rare", accent: "#e8dcc8" },

  // ---------- 特效 ----------
  { id: "effect-none", slot: "effect", name: "无", description: "安安静静。", price: 0, rarity: "basic", accent: "#9aa4b2" },
  { id: "effect-stardust", slot: "effect", name: "星尘", description: "身边飘细碎星光。", price: 40, rarity: "common", accent: "#ffd166" },
  { id: "effect-petals", slot: "effect", name: "花瓣", description: "粉色花瓣慢慢落下。", price: 60, rarity: "common", accent: "#ff9bc0" },
  { id: "effect-snow", slot: "effect", name: "雪花", description: "安静的细雪。", price: 60, rarity: "common", accent: "#dff4ff" },
  { id: "effect-hearts", slot: "effect", name: "爱心", description: "冒出小爱心，心情很好。", price: 70, rarity: "rare", accent: "#ff7ab6" },
  { id: "effect-notes", slot: "effect", name: "音符", description: "边飘边哼歌。", price: 80, rarity: "rare", accent: "#7bdff2" },
  { id: "effect-rainbow-bubbles", slot: "effect", name: "彩虹泡泡", description: "彩虹色泡泡围着你转。", price: 140, rarity: "epic", accent: "#b388ff" },

  // ---------- 光环 ----------
  { id: "aura-none", slot: "aura", name: "无", description: "不发光也很好看。", price: 0, rarity: "basic", accent: "#9aa4b2" },
  { id: "aura-warm-glow", slot: "aura", name: "暖光", description: "一圈暖暖的柔光。", price: 80, rarity: "common", accent: "#ffd166" },
  { id: "aura-neon-ring", slot: "aura", name: "霓虹环", description: "细细的霓虹光环绕在脚边。", price: 120, rarity: "rare", accent: "#7bdff2" },
  { id: "aura-rainbow-halo", slot: "aura", name: "彩虹光环", description: "缓慢转动的彩虹光环。", price: 180, rarity: "epic", accent: "#ff9bc0" },
] as const;

const DEFAULT_COLORS: PetLookColors = {
  hair: "#1c2b4a",
  outfit: "#f7f5ef",
  effect: "#ffd166",
};

export const PET_LOOK_DEFAULT: PetLook = {
  outfit: "outfit-uniform",
  headwear: "headwear-none",
  face: "face-none",
  back: "back-none",
  effect: "effect-none",
  aura: "aura-none",
  colors: { ...DEFAULT_COLORS },
};

const ITEM_BY_ID = new Map(PET_COSMETIC_CATALOG.map((item) => [item.id, item]));

export function findPetCosmeticItem(id: unknown): PetCosmeticItem | null {
  return ITEM_BY_ID.get(String(id ?? "")) ?? null;
}

export function petCosmeticItemsBySlot(slot: PetCosmeticSlot): PetCosmeticItem[] {
  return PET_COSMETIC_CATALOG.filter((item) => item.slot === slot);
}

export function isFreePetCosmetic(item: PetCosmeticItem): boolean {
  return item.price <= 0;
}

const HAIR_HEX = new Set(PET_HAIR_COLORS.map((color) => color.hex.toLowerCase()));
const OUTFIT_HEX = new Set(PET_OUTFIT_COLORS.map((color) => color.hex.toLowerCase()));
const EFFECT_HEX = new Set(PET_EFFECT_COLORS.map((color) => color.hex.toLowerCase()));

function pickColor(value: unknown, allowed: Set<string>, fallback: string): string {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (allowed.has(raw)) return raw;
  return fallback;
}

function pickItemId(value: unknown, slot: PetCosmeticSlot): string {
  const item = findPetCosmeticItem(value);
  if (item && item.slot === slot) return item.id;
  const fallback = PET_COSMETIC_CATALOG.find(
    (candidate) => candidate.slot === slot && candidate.price <= 0,
  );
  return fallback?.id ?? PET_LOOK_DEFAULT[slot];
}

/** 任何坏数据都会回退到合法 Look；不检查所有权（所有权由服务端单独校验）。 */
export function normalizePetLook(input: unknown): PetLook {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const colors = (raw.colors && typeof raw.colors === "object" ? raw.colors : {}) as Record<string, unknown>;
  return {
    outfit: pickItemId(raw.outfit, "outfit"),
    headwear: pickItemId(raw.headwear, "headwear"),
    face: pickItemId(raw.face, "face"),
    back: pickItemId(raw.back, "back"),
    effect: pickItemId(raw.effect, "effect"),
    aura: pickItemId(raw.aura, "aura"),
    colors: {
      hair: pickColor(colors.hair, HAIR_HEX, DEFAULT_COLORS.hair),
      outfit: pickColor(colors.outfit, OUTFIT_HEX, DEFAULT_COLORS.outfit),
      effect: pickColor(colors.effect, EFFECT_HEX, DEFAULT_COLORS.effect),
    },
  };
}

/** 保存自定义设计：去掉坏项，限制 8 套、名称 1–20 字；保留合法 id 字符串。 */
export function normalizeCustomDesigns(input: unknown): PetCustomDesign[] {
  const list = Array.isArray(input) ? input : [];
  const out: PetCustomDesign[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, PET_CUSTOM_DESIGN_NAME_MAX) : "";
    if (!name) continue;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim().slice(0, 80) : `design-${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const createdAt = Number(item.createdAt);
    out.push({
      id,
      name,
      look: normalizePetLook(item.look),
      createdAt: Number.isFinite(createdAt) && createdAt > 0 ? Math.floor(createdAt) : Date.now(),
    });
    if (out.length >= PET_CUSTOM_DESIGN_LIMIT) break;
  }
  return out;
}

/** 六个槽位的装扮 id 集合，用于服务端所有权校验。 */
export function petLookItemIds(look: PetLook): string[] {
  return PET_COSMETIC_SLOTS.map((slot) => look[slot]);
}
