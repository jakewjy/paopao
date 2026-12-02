import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ApiError, createSticker } from "../api.ts";
import type { CustomSticker } from "../types.ts";
import {
  STICKER_LIMITS,
  STICKER_PALETTES,
  STICKER_SIZE,
  type StickerPalette,
  type StickerPattern,
} from "../../../shared/stickers.ts";
import { EMOJI_CATEGORIES } from "../emoji.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  onClose: () => void;
  onCreated: (sticker: CustomSticker, send: boolean) => void;
  onNotice: (text: string) => void;
};

type StudioMode = "card" | "photo";

type PhotoState = {
  url: string;
  image: HTMLImageElement;
  name: string;
  width: number;
  height: number;
};

const EMOJI_FONT =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Android Emoji", sans-serif';
const TEXT_FONT =
  '"Avenir Next", "SF Pro Text", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
const CAPTION_MAX = 10;
const PHOTO_MAX_BYTES = 12 * 1024 * 1024;

const STUDIO_PALETTES = [
  "rose",
  "cherry",
  "peach",
  "butter",
  "mint",
  "sky",
  "lilac",
  "cocoa",
  "ocean",
  "night",
] as const;

const PALETTE_NAMES: Record<string, string> = {
  rose: "玫瑰粉",
  cherry: "樱桃红",
  peach: "蜜桃橙",
  butter: "奶油黄",
  mint: "薄荷绿",
  sky: "天空蓝",
  lilac: "丁香紫",
  cocoa: "可可棕",
  ocean: "海盐青",
  night: "夜空蓝",
};

const PATTERNS: Array<{ id: StickerPattern; name: string }> = [
  { id: "dots", name: "圆点" },
  { id: "rings", name: "光环" },
  { id: "waves", name: "波浪" },
  { id: "spark", name: "星光" },
];

/** Compact palette of the most useful emoji for the studio's character grid. */
const STUDIO_EMOJIS: string[] = (() => {
  const preferred = ["common", "smile", "gesture", "love", "animal", "food", "activity"];
  const list: string[] = [];
  for (const id of preferred) {
    const category = EMOJI_CATEGORIES.find((item) => item.id === id);
    if (!category) continue;
    list.push(...category.emojis.slice(0, id === "common" ? 20 : 10));
  }
  // Categories overlap (e.g. ❤️ is both 常用 and 爱心), but React keys must not.
  return Array.from(new Set(list));
})();

/* --------------------------------------------------------------------------
   Canvas helpers. The studio draws into a 512×512 canvas and the exact same
   bitmap is uploaded, so the preview is always WYSIWYG.
   -------------------------------------------------------------------------- */

function roundRectPath(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function drawFourPointStar(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  const waist = radius * 0.17;
  context.beginPath();
  context.moveTo(cx, cy - radius);
  context.quadraticCurveTo(cx + waist, cy - waist, cx + radius, cy);
  context.quadraticCurveTo(cx + waist, cy + waist, cx, cy + radius);
  context.quadraticCurveTo(cx - waist, cy + waist, cx - radius, cy);
  context.quadraticCurveTo(cx - waist, cy - waist, cx, cy - radius);
  context.closePath();
  context.fill();
}

function drawPattern(
  context: CanvasRenderingContext2D,
  pattern: StickerPattern,
): void {
  const size = STICKER_SIZE;
  context.save();
  if (pattern === "dots") {
    context.fillStyle = "rgba(255, 255, 255, 0.44)";
    for (let row = 0; row < 6; row += 1) {
      for (let column = 0; column < 6; column += 1) {
        const x = 34 + column * 94 + (row % 2 === 0 ? 0 : 47);
        const y = 34 + row * 94;
        context.beginPath();
        context.arc(x, y, 4.6, 0, Math.PI * 2);
        context.fill();
      }
    }
  } else if (pattern === "rings") {
    context.strokeStyle = "rgba(255, 255, 255, 0.34)";
    context.lineWidth = 6;
    const rings: Array<[number, number, number]> = [
      [96, 110, 46],
      [418, 168, 28],
      [118, 412, 38],
      [398, 398, 54],
      [256, 258, 86],
    ];
    for (const [cx, cy, radius] of rings) {
      context.beginPath();
      context.arc(cx, cy, radius, 0, Math.PI * 2);
      context.stroke();
    }
    context.fillStyle = "rgba(255, 255, 255, 0.46)";
    const dots: Array<[number, number, number]> = [
      [72, 402, 7],
      [448, 90, 6],
      [300, 60, 5],
      [180, 300, 4],
    ];
    for (const [cx, cy, radius] of dots) {
      context.beginPath();
      context.arc(cx, cy, radius, 0, Math.PI * 2);
      context.fill();
    }
  } else if (pattern === "waves") {
    context.strokeStyle = "rgba(255, 255, 255, 0.3)";
    context.lineWidth = 6;
    context.lineCap = "round";
    for (let row = 0; row < 5; row += 1) {
      const baseY = 92 + row * 82;
      context.beginPath();
      context.moveTo(-24, baseY);
      for (let x = -24; x <= size + 64; x += 64) {
        context.quadraticCurveTo(x + 16, baseY - 22, x + 32, baseY);
        context.quadraticCurveTo(x + 48, baseY + 22, x + 64, baseY);
      }
      context.stroke();
    }
  } else {
    context.fillStyle = "rgba(255, 255, 255, 0.42)";
    const sparks: Array<[number, number, number]> = [
      [104, 112, 26],
      [402, 96, 16],
      [390, 398, 30],
      [116, 412, 18],
      [256, 66, 10],
      [262, 452, 13],
    ];
    for (const [cx, cy, radius] of sparks) {
      drawFourPointStar(context, cx, cy, radius);
    }
  }
  context.restore();
}

function drawCaptionPill(
  context: CanvasRenderingContext2D,
  caption: string,
  palette: StickerPalette,
): void {
  const size = STICKER_SIZE;
  const maxTextWidth = size * 0.82;
  let fontSize = Math.round(size * 0.09);
  context.font = `700 ${fontSize}px ${TEXT_FONT}`;
  while (fontSize > 24 && context.measureText(caption).width > maxTextWidth) {
    fontSize -= 1;
    context.font = `700 ${fontSize}px ${TEXT_FONT}`;
  }
  const textWidth = context.measureText(caption).width;
  const pillHeight = Math.round(fontSize * 1.75);
  const pillWidth = Math.min(size * 0.88, textWidth + fontSize * 1.6);
  const pillX = (size - pillWidth) / 2;
  const pillY = size - Math.round(size * 0.09) - pillHeight;

  context.save();
  roundRectPath(context, pillX, pillY, pillWidth, pillHeight, pillHeight / 2);
  context.fillStyle = palette.pill;
  context.fill();
  context.strokeStyle = "rgba(255, 255, 255, 0.34)";
  context.lineWidth = 2;
  context.stroke();
  context.fillStyle = palette.ink;
  context.font = `700 ${fontSize}px ${TEXT_FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(caption, size / 2, pillY + pillHeight / 2 + fontSize * 0.03);
  context.restore();
}

function drawSparkleBadge(context: CanvasRenderingContext2D): void {
  const size = STICKER_SIZE;
  context.save();
  context.font = `${Math.round(size * 0.1)}px ${EMOJI_FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.shadowColor = "rgba(255, 255, 255, 0.9)";
  context.shadowBlur = size * 0.03;
  context.fillText("✨", size * 0.81, size * 0.19);
  context.restore();
}

function drawInnerBorder(context: CanvasRenderingContext2D): void {
  const size = STICKER_SIZE;
  context.save();
  context.strokeStyle = "rgba(255, 255, 255, 0.84)";
  context.lineWidth = size * 0.018;
  roundRectPath(context, size * 0.012, size * 0.012, size * 0.976, size * 0.976, size * 0.21);
  context.stroke();
  context.restore();
}

function drawStickerCard(
  context: CanvasRenderingContext2D,
  options: {
    emoji: string;
    palette: StickerPalette;
    pattern: StickerPattern;
    caption: string;
    badge: boolean;
  },
): void {
  const size = STICKER_SIZE;
  const { palette, pattern } = options;
  const caption = options.caption.trim();

  context.clearRect(0, 0, size, size);
  context.save();
  roundRectPath(context, 0, 0, size, size, size * 0.22);
  context.clip();

  const background = context.createLinearGradient(0, 0, size, size);
  background.addColorStop(0, palette.bg1);
  background.addColorStop(1, palette.bg2);
  context.fillStyle = background;
  context.fillRect(0, 0, size, size);

  const glow = context.createRadialGradient(
    size * 0.18,
    size * 0.08,
    10,
    size * 0.18,
    size * 0.08,
    size * 0.78,
  );
  glow.addColorStop(0, "rgba(255, 255, 255, 0.55)");
  glow.addColorStop(1, "rgba(255, 255, 255, 0)");
  context.fillStyle = glow;
  context.fillRect(0, 0, size, size);

  const shade = context.createLinearGradient(0, size * 0.58, 0, size);
  shade.addColorStop(0, "rgba(31, 42, 68, 0)");
  shade.addColorStop(1, "rgba(31, 42, 68, 0.1)");
  context.fillStyle = shade;
  context.fillRect(0, 0, size, size);

  drawPattern(context, pattern);

  context.save();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `${Math.round(size * 0.43)}px ${EMOJI_FONT}`;
  context.shadowColor = "rgba(31, 42, 68, 0.18)";
  context.shadowBlur = size * 0.035;
  context.shadowOffsetY = size * 0.02;
  context.fillStyle = palette.ink;
  context.fillText(options.emoji, size / 2, caption ? size * 0.43 : size * 0.5);
  context.restore();

  if (caption) drawCaptionPill(context, caption, palette);
  if (options.badge) drawSparkleBadge(context);

  context.restore();
  drawInnerBorder(context);
}

function drawImageCover(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const naturalWidth = image.naturalWidth || image.width;
  const naturalHeight = image.naturalHeight || image.height;
  if (!naturalWidth || !naturalHeight) return;
  const scale = Math.max(width / naturalWidth, height / naturalHeight);
  const drawWidth = naturalWidth * scale;
  const drawHeight = naturalHeight * scale;
  context.drawImage(
    image,
    x + (width - drawWidth) / 2,
    y + (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

function drawPhotoCaption(
  context: CanvasRenderingContext2D,
  caption: string,
  centerY: number,
): void {
  const size = STICKER_SIZE;
  const maxWidth = size * 0.8;
  let fontSize = Math.round(size * 0.0625);
  context.font = `700 ${fontSize}px ${TEXT_FONT}`;
  while (fontSize > 18 && context.measureText(caption).width > maxWidth) {
    fontSize -= 1;
    context.font = `700 ${fontSize}px ${TEXT_FONT}`;
  }
  context.fillStyle = "#1f2a44";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(caption, size / 2, centerY);
}

function drawPhotoSticker(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  caption: string,
): void {
  const size = STICKER_SIZE;
  context.clearRect(0, 0, size, size);
  context.save();
  roundRectPath(context, 0, 0, size, size, size * 0.125);
  context.clip();

  const paper = context.createLinearGradient(0, 0, 0, size);
  paper.addColorStop(0, "#ffffff");
  paper.addColorStop(1, "#fbf6ef");
  context.fillStyle = paper;
  context.fillRect(0, 0, size, size);

  const trimmed = caption.trim();
  const pad = Math.round(size * 0.051);
  const gap = Math.round(size * 0.015);
  const captionBand = trimmed ? Math.round(size * 0.145) : Math.round(size * 0.07);
  const availableHeight = size - pad - captionBand;
  const photoSize = Math.min(size - pad * 2, availableHeight - gap);
  const photoX = (size - photoSize) / 2;
  const photoY = pad + Math.max(0, (availableHeight - gap - photoSize) / 2);

  context.save();
  roundRectPath(context, photoX, photoY, photoSize, photoSize, size * 0.035);
  context.clip();
  drawImageCover(context, image, photoX, photoY, photoSize, photoSize);
  context.restore();

  roundRectPath(context, photoX, photoY, photoSize, photoSize, size * 0.035);
  context.strokeStyle = "rgba(31, 42, 68, 0.1)";
  context.lineWidth = 2;
  context.stroke();

  if (trimmed) {
    const bandTop = photoY + photoSize;
    drawPhotoCaption(context, trimmed, bandTop + (size - bandTop) * 0.55);
  }

  context.restore();
}

function drawPhotoPlaceholder(context: CanvasRenderingContext2D): void {
  const size = STICKER_SIZE;
  context.clearRect(0, 0, size, size);
  context.save();
  roundRectPath(context, 0, 0, size, size, size * 0.125);
  context.clip();
  context.fillStyle = "#fdfaf5";
  context.fillRect(0, 0, size, size);

  roundRectPath(context, size * 0.06, size * 0.06, size * 0.88, size * 0.88, size * 0.07);
  context.setLineDash([12, 10]);
  context.strokeStyle = "rgba(216, 207, 194, 0.95)";
  context.lineWidth = 3;
  context.stroke();
  context.setLineDash([]);

  context.strokeStyle = "rgba(163, 155, 145, 0.9)";
  context.lineWidth = 6;
  roundRectPath(context, size * 0.42, size * 0.4, size * 0.16, size * 0.12, 10);
  context.stroke();
  context.beginPath();
  context.arc(size * 0.5, size * 0.46, size * 0.03, 0, Math.PI * 2);
  context.stroke();

  context.fillStyle = "#a39b91";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `600 28px ${TEXT_FONT}`;
  context.fillText("拍立得预览", size / 2, size * 0.63);
  context.fillStyle = "#bdb4a9";
  context.font = `400 20px ${TEXT_FONT}`;
  context.fillText("选好照片后自动生成", size / 2, size * 0.7);
  context.restore();
}

/* --------------------------------------------------------------------------
   Component
   -------------------------------------------------------------------------- */

export function StickerStudio({ open, onClose, onCreated, onNotice }: Props) {
  const [mode, setMode] = useState<StudioMode>("card");
  const [emoji, setEmoji] = useState("🥰");
  const [paletteKey, setPaletteKey] = useState<string>("rose");
  const [pattern, setPattern] = useState<StickerPattern>("dots");
  const [caption, setCaption] = useState("");
  const [badge, setBadge] = useState(true);
  const [photo, setPhoto] = useState<PhotoState | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<PhotoState | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      const current = photoRef.current;
      if (current) URL.revokeObjectURL(current.url);
      photoRef.current = null;
    };
  }, []);

  useEffect(() => {
    photoRef.current = photo;
  }, [photo]);

  useEffect(() => {
    if (open) setBusy(false);
  }, [open]);

  /* Redraw the preview whenever anything visual changes. The canvas is the
     single source of truth for both preview and export. */
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    if (mode === "photo") {
      if (photo) drawPhotoSticker(context, photo.image, caption);
      else drawPhotoPlaceholder(context);
      return;
    }
    drawStickerCard(context, {
      emoji,
      palette: STICKER_PALETTES[paletteKey] ?? STICKER_PALETTES.rose,
      pattern,
      caption,
      badge,
    });
  }, [open, mode, emoji, paletteKey, pattern, caption, badge, photo]);

  const acceptPhoto = (file: File | undefined) => {
    if (!file) return;
    // Some pickers hand over HEIC/HEIF files without a MIME type; try the
    // extension as a fallback and let the decoder reject truly bad files.
    const looksLikeImage =
      file.type.startsWith("image/") ||
      /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name);
    if (!looksLikeImage) {
      onNotice("请选择一张图片");
      return;
    }
    if (file.size > PHOTO_MAX_BYTES) {
      onNotice("照片不能超过 12MB");
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (!aliveRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      setPhoto((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return {
          url,
          image,
          name: file.name || "照片",
          width: image.naturalWidth,
          height: image.naturalHeight,
        };
      });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      onNotice("这张照片无法读取，换一张试试");
    };
    image.src = url;
  };

  const save = async (send: boolean) => {
    if (busy) return;
    if (mode === "photo" && !photo) {
      onNotice("先选一张照片，再保存表情");
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusy(true);
    let created: CustomSticker | null = null;
    try {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/png");
      });
      if (!blob) throw new Error("表情图片生成失败");
      const name = caption.trim() || "我的表情";
      created = await createSticker(blob, name.slice(0, STICKER_LIMITS.nameMax));
    } catch (error) {
      onNotice(
        error instanceof ApiError
          ? error.message
          : "表情保存失败，请检查网络后重试",
      );
    } finally {
      setBusy(false);
    }
    if (created) onCreated(created, send);
  };

  const requestClose = () => {
    if (busy) return;
    onClose();
  };

  return (
    <Modal
      open={open}
      title="表情工坊"
      subtitle="做一个 512 × 512 的专属表情，保存后立刻能发"
      width="md"
      onClose={requestClose}
      footer={
        <div className="sticker-studio-actions">
          <button
            type="button"
            className="sticker-btn sticker-btn--ghost sticker-btn--cancel"
            onClick={requestClose}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="button"
            className="sticker-btn sticker-btn--soft"
            onClick={() => void save(false)}
            disabled={busy}
          >
            {busy ? "保存中…" : "保存到我的表情"}
          </button>
          <button
            type="button"
            className="sticker-btn sticker-btn--primary"
            onClick={() => void save(true)}
            disabled={busy}
          >
            {busy ? "保存中…" : "保存并发送"}
          </button>
        </div>
      }
    >
      <div className="sticker-studio">
        <div className="sticker-studio-preview">
          <div className="sticker-canvas-frame">
            <canvas
              ref={canvasRef}
              className="sticker-canvas"
              width={STICKER_SIZE}
              height={STICKER_SIZE}
              aria-label="表情预览"
            />
          </div>
        </div>

        <div className="sticker-studio-modes" role="tablist" aria-label="创作方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "card"}
            className={`sticker-studio-mode${mode === "card" ? " active" : ""}`}
            onClick={() => setMode("card")}
          >
            <Icon name="smile" size={14} />
            表情卡片
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "photo"}
            className={`sticker-studio-mode${mode === "photo" ? " active" : ""}`}
            onClick={() => setMode("photo")}
          >
            <Icon name="image" size={14} />
            照片贴纸
          </button>
        </div>

        {mode === "card" ? (
          <>
            <div className="sticker-studio-section">
              <label className="sticker-studio-label" htmlFor="sticker-caption">
                文案
                <span className="sticker-studio-hint">可以留空，只放表情</span>
              </label>
              <div className="sticker-caption-field">
                <input
                  id="sticker-caption"
                  value={caption}
                  maxLength={CAPTION_MAX}
                  placeholder="例如：早安"
                  onChange={(event) => setCaption(event.target.value)}
                />
                <span className="sticker-caption-count">
                  {caption.length}/{CAPTION_MAX}
                </span>
              </div>
              <button
                type="button"
                className={`sticker-toggle${badge ? " on" : ""}`}
                onClick={() => setBadge((value) => !value)}
                aria-pressed={badge}
              >
                <span className="sticker-toggle-dot" aria-hidden="true" />
                ✨ 角落星光
              </button>
            </div>
            <div className="sticker-studio-section">
              <span className="sticker-studio-label">
                表情
                <span className="sticker-studio-hint">选一个主角</span>
              </span>
              <div className="sticker-studio-emojis">
                {STUDIO_EMOJIS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`sticker-emoji sticker-emoji--studio${item === emoji ? " active" : ""}`}
                    onClick={() => setEmoji(item)}
                    aria-pressed={item === emoji}
                    aria-label={`选择表情 ${item}`}
                    title={item}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            <div className="sticker-studio-section">
              <span className="sticker-studio-label">
                配色
                <span className="sticker-studio-hint">和内置表情同一套色板</span>
              </span>
              <div className="sticker-palette-row">
                {STUDIO_PALETTES.map((key) => {
                  const swatch = STICKER_PALETTES[key] ?? STICKER_PALETTES.rose;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`sticker-palette${paletteKey === key ? " active" : ""}`}
                      style={{ "--p1": swatch.bg1, "--p2": swatch.bg2 } as CSSProperties}
                      onClick={() => setPaletteKey(key)}
                      aria-pressed={paletteKey === key}
                      aria-label={`配色 ${PALETTE_NAMES[key] ?? key}`}
                      title={PALETTE_NAMES[key] ?? key}
                    />
                  );
                })}
              </div>
            </div>

            <div className="sticker-studio-section">
              <span className="sticker-studio-label">
                图案
                <span className="sticker-studio-hint">可选纹理</span>
              </span>
              <div className="sticker-pattern-row">
                {PATTERNS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`sticker-pattern${pattern === item.id ? " active" : ""}`}
                    onClick={() => setPattern(item.id)}
                    aria-pressed={pattern === item.id}
                  >
                    <span
                      className="sticker-pattern-swatch"
                      data-pattern={item.id}
                      aria-hidden="true"
                    />
                    {item.name}
                  </button>
                ))}
              </div>
            </div>

          </>
        ) : (
          <>
            <div className="sticker-studio-section">
              <span className="sticker-studio-label">
                照片
                <span className="sticker-studio-hint">≤ 12MB，自动方形裁切</span>
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                  acceptPhoto(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              {photo ? (
                <div className="sticker-photo-row">
                  <img className="sticker-photo-thumb" src={photo.url} alt="已选照片预览" />
                  <span className="sticker-photo-meta">
                    <b>{photo.name}</b>
                    <small>
                      {photo.width} × {photo.height} 像素
                    </small>
                  </span>
                  <button
                    type="button"
                    className="sticker-btn sticker-btn--ghost"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy}
                  >
                    重新选择
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={`sticker-photo-drop${dragging ? " is-dragging" : ""}`}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    acceptPhoto(event.dataTransfer.files?.[0]);
                  }}
                >
                  <Icon name="image" size={22} />
                  <strong>上传一张照片</strong>
                  <small>会居中裁成方形，加上白色拍立得边框</small>
                </button>
              )}
            </div>

            <div className="sticker-studio-section">
              <label className="sticker-studio-label" htmlFor="sticker-photo-caption">
                文案
                <span className="sticker-studio-hint">可以留空，只留照片</span>
              </label>
              <div className="sticker-caption-field">
                <input
                  id="sticker-photo-caption"
                  value={caption}
                  maxLength={CAPTION_MAX}
                  placeholder="例如：我们的周末"
                  onChange={(event) => setCaption(event.target.value)}
                />
                <span className="sticker-caption-count">
                  {caption.length}/{CAPTION_MAX}
                </span>
              </div>
            </div>
          </>
        )}

        <p className="sticker-studio-note">
          预览即导出效果 · 512 × 512 PNG · 保存后出现在「我的」表情里
        </p>
      </div>
    </Modal>
  );
}
