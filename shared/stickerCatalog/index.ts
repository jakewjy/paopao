import type { StickerPackSeed } from "./types.ts";
import { CORE_PACKS } from "./core.ts";
import { HOT_PACK } from "./hot.ts";
import { SLANG_PACK } from "./slang.ts";
import { SASS_PACK } from "./sass.ts";
import { CHEER_PACK } from "./cheer.ts";
import { OFFICE_PACK } from "./office.ts";
import { SCHOOL_PACK } from "./school.ts";
import { SOCIAL_PACK } from "./social.ts";
import { MOOD_PACK } from "./mood.ts";
import { BLESS_PACK } from "./bless.ts";
import { CUTE_PACK } from "./cute.ts";
import { FOOD_PACK } from "./food.ts";
import { HOME_PACK } from "./home.ts";
import { GAME_PACK } from "./game.ts";
import { PETLIFE_PACK } from "./petlife.ts";
import { NIGHT_PACK } from "./night.ts";

/**
 * 内置表情包的上架顺序（也是表情面板里 chip 的顺序）。
 *
 * - 首批 5 套（core）放最前面，老用户的肌肉记忆不变；
 * - 后面按「热梗 → 场景 → 生活」排；
 * - 1000 张 = 20 套 × 50 张，每套 id 固定，条目顺序固定。
 */
export const PACK_SEEDS: StickerPackSeed[] = [
  ...CORE_PACKS,
  HOT_PACK,
  SLANG_PACK,
  SASS_PACK,
  CHEER_PACK,
  OFFICE_PACK,
  SCHOOL_PACK,
  SOCIAL_PACK,
  MOOD_PACK,
  BLESS_PACK,
  CUTE_PACK,
  FOOD_PACK,
  HOME_PACK,
  GAME_PACK,
  PETLIFE_PACK,
  NIGHT_PACK,
];
