import { STICKER_LIMITS, STICKER_SIZE } from "../../shared/stickers.ts";

/**
 * Album files are normalised on the client before upload:
 * - centre-cropped to a square,
 * - resized to 512×512,
 * - encoded as PNG (the server only accepts static PNG/WebP/JPEG stickers).
 *
 * Keeping the export identical to the studio's PNG keeps every custom sticker
 * predictable in the picker, the manager and the chat bubble.
 */
const SOURCE_MAX_BYTES = 12 * 1024 * 1024;

export class StickerUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StickerUploadError";
  }
}

function decodeImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (!image.naturalWidth || !image.naturalHeight) {
        reject(new StickerUploadError("这张图片没有有效的画面"));
        return;
      }
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new StickerUploadError("这张图片无法读取，换一张试试"));
    };
    image.src = url;
  });
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new StickerUploadError("表情图片生成失败"));
    }, "image/png");
  });
}

export async function prepareStickerFile(file: File): Promise<Blob> {
  const looksLikeImage =
    file.type.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name);
  if (!looksLikeImage) {
    throw new StickerUploadError(`「${file.name}」不是图片`);
  }
  if (file.size > SOURCE_MAX_BYTES) {
    throw new StickerUploadError(
      `「${file.name}」超过 12MB，请换一张小一点的图片`,
    );
  }

  const image = await decodeImage(file);
  const canvas = document.createElement("canvas");
  canvas.width = STICKER_SIZE;
  canvas.height = STICKER_SIZE;
  const context = canvas.getContext("2d");
  if (!context) throw new StickerUploadError("当前浏览器无法处理图片");

  const naturalWidth = image.naturalWidth;
  const naturalHeight = image.naturalHeight;
  const side = Math.min(naturalWidth, naturalHeight);
  const sx = (naturalWidth - side) / 2;
  const sy = (naturalHeight - side) / 2;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    sx,
    sy,
    side,
    side,
    0,
    0,
    STICKER_SIZE,
    STICKER_SIZE,
  );

  const blob = await canvasToPng(canvas);
  if (blob.size > STICKER_LIMITS.uploadMaxBytes) {
    throw new StickerUploadError(
      `「${file.name}」处理后仍超过 ${Math.round(
        STICKER_LIMITS.uploadMaxBytes / (1024 * 1024),
      )}MB，请换一张更简单的图片`,
    );
  }
  return blob;
}

