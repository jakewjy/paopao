/**
 * 发送图片前的统一处理：读取尺寸，并把 iPhone 的 HEIC、超大原图和
 * 手机截图压到适合聊天的大小。聊天图片和朋友圈共用同一套逻辑。
 *
 * 目标是「上传尽量小、看起来还不错」：
 * - 最长边 2048，JPEG 0.82 / WebP 0.85 起步；
 * - 超过 700KB 自动降一档（1600 / 1280），最多压三次；
 * - 大 PNG/WebP（截图常见）转成 WebP，保留透明、体积通常只有原来的 1/10；
 * - GIF 保留原样，避免把动图压成静帧；
 * - 小图（≤600KB 且 ≤2048）直接原样上传，不浪费 CPU；
 * - 凡是「原样上传」的图，上传前都会剥掉 EXIF（GPS / 设备 / 时间），见 withoutMetadata。
 */

import { stripImageMetadataBytes } from "../../shared/imageMetadata.ts";

// 照片压到 2048 足够聊天/大图预览；截图里常有文字，保留到 2560，
// 靠 WebP 把体积降下来，而不是把字压糊。
const JPEG_MAX_SIDE = 2048;
const IMAGE_MAX_SIDE = 2560;
const KEEP_ORIGINAL_BYTES = 600 * 1024;
const TARGET_BYTES = 700 * 1024;

/**
 * 原样上传之前再剥一遍元数据。手机原图的 EXIF 里带着 GPS 坐标、设备型号和
 * 拍摄时间，发出去等于把「人在哪、用什么手机」一起发了；聊天用不到这些。
 * 字节级删除，不动像素，画质和体积都不受影响（详见 shared/imageMetadata.ts）。
 */
async function withoutMetadata(file: File): Promise<File> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const stripped = stripImageMetadataBytes(bytes, file.type || "");
    if (!stripped) return file;
    // 明确切出独立的 ArrayBuffer：避免把 SharedArrayBuffer 类型带进 BlobPart。
    const part = stripped.buffer.slice(
      stripped.byteOffset,
      stripped.byteOffset + stripped.byteLength,
    ) as ArrayBuffer;
    return new File([part], file.name, {
      type: file.type,
      lastModified: file.lastModified,
    });
  } catch {
    // 读不出来就按原样发，不因为去元数据失败而挡住发图。
    return file;
  }
}

export function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("无法读取这张图片"));
    };
    image.src = url;
  });
}

type Decoded = {
  width: number;
  height: number;
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void;
  close: () => void;
};

/**
 * 优先用 createImageBitmap：解码在浏览器内部线程完成，不卡主线程，
 * 还会按 EXIF 方向摆正手机照片。Safari 不支持 HEIC 的 bitmap 解码时退回 <img>。
 */
async function decodeImage(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (context, width, height) => context.drawImage(bitmap, 0, 0, width, height),
        close: () => bitmap.close(),
      };
    } catch {
      // Fall through to <img> decoding.
    }
  }
  const image = await loadImage(file);
  return {
    width: image.naturalWidth,
    height: image.naturalHeight,
    draw: (context, width, height) => context.drawImage(image, 0, 0, width, height),
    close: () => undefined,
  };
}

/**
 * GIF、动图 WebP、APNG 都不能压成静帧：读文件头判断，
 * 比整份解码轻得多（只看前 64KB）。
 */
async function looksAnimated(file: File): Promise<boolean> {
  if (file.type === "image/gif") return true;
  if (file.type !== "image/webp" && file.type !== "image/png") return false;
  try {
    const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
    if (file.type === "image/webp") {
      const tag = (start: number) =>
        String.fromCharCode(...head.slice(start, start + 4));
      if (tag(0) !== "RIFF" || tag(8) !== "WEBP") return false;
      // VP8X 的 flags 第 2 位（0x02）表示有动画。
      return tag(12) === "VP8X" && (head[20] & 0x02) !== 0;
    }
    const text = new TextDecoder("latin1").decode(head);
    const animation = text.indexOf("acTL");
    const firstFrame = text.indexOf("IDAT");
    return animation >= 0 && (firstFrame < 0 || animation < firstFrame);
  } catch {
    return false;
  }
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function render(
  decoded: Decoded,
  maxSide: number,
  type: "image/jpeg" | "image/webp",
  quality: number,
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height));
  const width = Math.max(1, Math.round(decoded.width * scale));
  const height = Math.max(1, Math.round(decoded.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法处理这张图片");
  if (type === "image/jpeg") {
    // JPEG 没有透明通道，先铺白底，避免透明区域变黑。
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
  }
  decoded.draw(context, width, height);
  const blob = await toBlob(canvas, type, quality);
  if (!blob) throw new Error("无法处理这张图片");
  if (type === "image/webp" && blob.type !== "image/webp") {
    // 浏览器不支持 WebP 编码时退回 JPEG。
    return render(decoded, maxSide, "image/jpeg", quality);
  }
  return { blob, width, height };
}

export async function prepareImage(
  file: File,
): Promise<{ file: File; width?: number; height?: number }> {
  const heic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
  const gif = file.type === "image/gif" || /\.gif$/i.test(file.name);
  const isJpeg = file.type === "image/jpeg" || /\.(jpe?g)$/i.test(file.name);

  const decoded = await decodeImage(file);
  try {
    const width = decoded.width || undefined;
    const height = decoded.height || undefined;
    const maxSide = Math.max(decoded.width, decoded.height);

    // 动图保留原样，压成静帧不如不发（元数据照样剥掉，不影响动画）。
    if (gif || (await looksAnimated(file))) {
      return { file: await withoutMetadata(file), width, height };
    }

    const sideLimit = isJpeg ? JPEG_MAX_SIDE : IMAGE_MAX_SIDE;
    const smallEnough =
      file.size <= KEEP_ORIGINAL_BYTES && maxSide <= sideLimit && !heic;
    // 小图直接原样上传，省一次重压；上传前只把 EXIF 剪掉。
    if (smallEnough) {
      return { file: await withoutMetadata(file), width, height };
    }

    const type = isJpeg ? "image/jpeg" : "image/webp";
    const attempts = [
      { side: Math.min(sideLimit, maxSide), quality: isJpeg ? 0.82 : 0.85 },
      { side: Math.min(1600, maxSide), quality: isJpeg ? 0.72 : 0.76 },
      { side: Math.min(1280, maxSide), quality: isJpeg ? 0.64 : 0.68 },
    ];

    let best: { blob: Blob; width: number; height: number } | null = null;
    for (const attempt of attempts) {
      best = await render(decoded, attempt.side, type, attempt.quality);
      if (best.blob.size <= TARGET_BYTES) break;
    }
    if (!best) throw new Error("无法处理这张图片");

    // 没有缩小、重压后反而更大（本来就压得很狠的图）：保留原图。
    if (
      !heic &&
      best.width === decoded.width &&
      best.height === decoded.height &&
      best.blob.size >= file.size
    ) {
      return { file: await withoutMetadata(file), width, height };
    }

    const extension = best.blob.type === "image/webp" ? "webp" : "jpg";
    const base = (file.name.replace(/\.[^.]+$/, "") || "photo").slice(0, 60);
    return {
      file: new File([best.blob], `${base}.${extension}`, { type: best.blob.type }),
      width: best.width,
      height: best.height,
    };
  } finally {
    decoded.close();
  }
}
