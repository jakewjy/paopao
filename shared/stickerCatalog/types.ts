/**
 * Built-in sticker catalog · shared types + palettes.
 *
 * The catalog is split into one module per themed pack (see
 * `shared/stickerCatalog/index.ts`). Every sticker is pure data:
 * emoji + short caption + palette + pattern, rendered as DOM cards by the
 * client and validated by the server, so a sticker message only needs to
 * carry a stable id.
 */

export type StickerPattern = "dots" | "rings" | "waves" | "spark";

export type StickerPalette = {
  /** Top-left gradient stop. */
  bg1: string;
  /** Bottom-right gradient stop. */
  bg2: string;
  /** Text/emoji shadow accent. */
  ink: string;
  /** Caption pill background. */
  pill: string;
};

/**
 * Mood-based palettes. Keep `bg1/bg2` light enough for the dark `ink` colour
 * to stay readable (the caption pill is light on purpose so it reads on both
 * light and dark chat backgrounds); `night` is the only deliberately dark one.
 */
export const STICKER_PALETTES: Record<string, StickerPalette> = {
  rose: { bg1: "#FFE3EC", bg2: "#FFC2D6", ink: "#9F1239", pill: "rgba(255,255,255,0.78)" },
  cherry: { bg1: "#FFE4E6", bg2: "#FDA4AF", ink: "#881337", pill: "rgba(255,255,255,0.72)" },
  peach: { bg1: "#FFEDD5", bg2: "#FDBA74", ink: "#9A3412", pill: "rgba(255,255,255,0.72)" },
  butter: { bg1: "#FEF3C7", bg2: "#FDE68A", ink: "#92400E", pill: "rgba(255,255,255,0.68)" },
  mint: { bg1: "#DCFCE7", bg2: "#86EFAC", ink: "#065F46", pill: "rgba(255,255,255,0.72)" },
  sky: { bg1: "#DBEAFE", bg2: "#93C5FD", ink: "#1E40AF", pill: "rgba(255,255,255,0.72)" },
  lilac: { bg1: "#EDE9FE", bg2: "#C4B5FD", ink: "#5B21B6", pill: "rgba(255,255,255,0.72)" },
  cocoa: { bg1: "#F5E9DA", bg2: "#DCC3A7", ink: "#78350F", pill: "rgba(255,255,255,0.7)" },
  slate: { bg1: "#F1F5F9", bg2: "#CBD5E1", ink: "#334155", pill: "rgba(255,255,255,0.75)" },
  ocean: { bg1: "#CFFAFE", bg2: "#67E8F9", ink: "#155E75", pill: "rgba(255,255,255,0.72)" },
  night: { bg1: "#263449", bg2: "#0F172A", ink: "#F8FAFC", pill: "rgba(255,255,255,0.16)" },
  teal: { bg1: "#CCFBF1", bg2: "#5EEAD4", ink: "#115E59", pill: "rgba(255,255,255,0.72)" },
  lime: { bg1: "#ECFCCB", bg2: "#BEF264", ink: "#3F6212", pill: "rgba(255,255,255,0.7)" },
  indigo: { bg1: "#E0E7FF", bg2: "#A5B4FC", ink: "#3730A3", pill: "rgba(255,255,255,0.72)" },
  plum: { bg1: "#F3E8FF", bg2: "#D8B4FE", ink: "#6B21A8", pill: "rgba(255,255,255,0.72)" },
  sand: { bg1: "#F7F0E1", bg2: "#E4D3AE", ink: "#6B4E1E", pill: "rgba(255,255,255,0.72)" },
};

/** Palette key (currently a string because the palette map is a Record). */
export type StickerPaletteKey = keyof typeof STICKER_PALETTES;

/** One sticker seed: [emoji, caption, palette, pattern]. */
export type StickerSeed = [
  emoji: string,
  caption: string,
  palette: StickerPaletteKey,
  pattern: StickerPattern,
];

/** A themed pack; ids become `<packId>_<n>` and must stay stable forever. */
export type StickerPackSeed = {
  id: string;
  name: string;
  cover: string;
  blurb: string;
  seeds: StickerSeed[];
};
