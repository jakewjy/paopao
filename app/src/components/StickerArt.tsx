import type { CSSProperties } from "react";
import {
  STICKER_PALETTES,
  type BuiltInSticker,
} from "../../../shared/stickers.ts";
import "../sticker.css";

type Props = {
  sticker: BuiltInSticker;
  size?: number;
  className?: string;
};

/**
 * Pure DOM/CSS rendering of a built-in sticker.
 *
 * Sticker messages only carry a stable id, so the bubble has to be able to
 * redraw the card without any network request. The same palette/pattern
 * vocabulary is used by the studio's canvas renderer so created stickers sit
 * naturally next to the built-in packs.
 */
export function StickerArt({ sticker, size = 132, className = "" }: Props) {
  const palette = STICKER_PALETTES[sticker.palette] ?? STICKER_PALETTES.rose;
  const style = {
    "--s-size": `${size}px`,
    "--s-bg1": palette.bg1,
    "--s-bg2": palette.bg2,
    "--s-ink": palette.ink,
    "--s-pill": palette.pill,
  } as CSSProperties;

  return (
    <div
      className={`sticker-art${className ? ` ${className}` : ""}`}
      style={style}
      data-pattern={sticker.pattern}
      role="img"
      aria-label={`${sticker.caption} 表情`}
      title={sticker.caption}
    >
      <span className="sticker-art__emoji" aria-hidden="true">
        {sticker.emoji}
      </span>
      {sticker.caption ? (
        <span className="sticker-art__caption">{sticker.caption}</span>
      ) : null}
    </div>
  );
}
