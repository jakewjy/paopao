/**
 * Built-in sticker catalog shared by the web client and the server.
 *
 * Sticker messages only carry a stable id (`{ kind: "builtin", stickerId }`),
 * so the visual definition lives in `shared/stickerCatalog/` and is rendered by
 * both the picker and the message bubble. The catalog is 20 themed packs ×
 * 50 stickers = 1000 cards; each pack is its own module so the data stays
 * reviewable instead of one giant file.
 *
 * 1000 张扩容只有数据变化：`<packId>_<n>` 的 id 规则、渲染器和消息格式都没动，
 * 历史消息里的旧 id 继续能渲染。Custom stickers are uploaded PNGs stored in
 * SQLite.
 */

import { PACK_SEEDS } from "./stickerCatalog/index.ts";
import type {
  StickerPaletteKey,
  StickerPattern,
} from "./stickerCatalog/types.ts";

export type {
  StickerPalette,
  StickerPaletteKey,
  StickerPattern,
  StickerSeed,
  StickerPackSeed,
} from "./stickerCatalog/types.ts";
export { STICKER_PALETTES } from "./stickerCatalog/types.ts";

/** One rendered sticker (id is derived from pack id + 1-based index). */
export type BuiltInSticker = {
  id: string;
  pack: string;
  emoji: string;
  caption: string;
  palette: StickerPaletteKey;
  pattern: StickerPattern;
};

export type StickerPack = {
  id: string;
  name: string;
  cover: string;
  blurb: string;
  stickers: BuiltInSticker[];
};

export const STICKER_PACKS: StickerPack[] = PACK_SEEDS.map((seed) => ({
  id: seed.id,
  name: seed.name,
  cover: seed.cover,
  blurb: seed.blurb,
  stickers: seed.seeds.map(([emoji, caption, palette, pattern], index) => ({
    id: `${seed.id}_${index + 1}`,
    pack: seed.id,
    emoji,
    caption,
    palette,
    pattern,
  })),
}));

export const BUILTIN_STICKERS: BuiltInSticker[] = STICKER_PACKS.flatMap(
  (item) => item.stickers,
);

export const BUILTIN_STICKER_MAP: Record<string, BuiltInSticker> =
  Object.fromEntries(BUILTIN_STICKERS.map((sticker) => [sticker.id, sticker]));

export function findBuiltInSticker(id: string): BuiltInSticker | null {
  return BUILTIN_STICKER_MAP[id] ?? null;
}

/** Canvas export size for user-created stickers. */
export const STICKER_SIZE = 512;

export const STICKER_LIMITS = {
  /** Max custom stickers per account (single stickers + pack stickers). */
  maxCustom: 500,
  /** Max custom sticker packs per account. */
  maxPacks: 50,
  /** Max stickers in one custom pack. */
  maxPackStickers: 200,
  /** Max length of a custom sticker name. */
  nameMax: 20,
  /** Max length of a custom sticker pack name. */
  packNameMax: 20,
  /** Max files accepted by one album selection. */
  uploadBatchMax: 20,
  /** Max uploaded PNG size (generated images are ~30-120KB). */
  uploadMaxBytes: 2 * 1024 * 1024,
} as const;

/**
 * Per-account sticker panel preferences.
 *
 * These are the settings WeChat exposes in its sticker management screen:
 * whether "最近使用" shows up, whether my own packs come first, and whether
 * the panel closes itself after a sticker is sent. They are stored on the
 * server so the same account behaves the same way on phone and desktop.
 */
export type StickerSettings = {
  showRecent: boolean;
  autoCloseAfterSend: boolean;
  packsFirst: boolean;
};

export const DEFAULT_STICKER_SETTINGS: StickerSettings = {
  showRecent: true,
  autoCloseAfterSend: true,
  packsFirst: true,
};
