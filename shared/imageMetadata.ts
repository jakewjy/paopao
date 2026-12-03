/**
 * 发图前剥离图片里的元数据（EXIF / XMP / IPTC / 文本块）。
 *
 * 为什么要单独做这件事：泡炮里发出去的照片会被对方下载、转发，而手机原图的
 * EXIF 里往往写着**GPS 坐标、设备型号、拍摄时间**，甚至有缩略图和修图软件痕迹。
 * 这些信息对聊天没有任何意义，却足以定位到人在哪、用什么设备、什么时候拍的。
 *
 * 为什么不用 canvas 重编码：重压会掉画质，而且压完体积可能反而变大。这里直接
 * 在字节层面把元数据段剪掉，像素数据一个字节都不动 —— 画质无损、体积只减不增，
 * 也不会像重压那样把动图压成静帧。
 *
 * 覆盖 JPEG / PNG / WebP；HEIC 不在这里处理（HEIC 一律走 canvas 重编码，
 * 本来就不会带出元数据）。GIF 保持原样：动图元数据极少，且改结构风险大于收益。
 */

/** 把若干段字节拼成一个连续的 Uint8Array。 */
function concat(parts: Uint8Array[], total?: number): Uint8Array {
  const size = total ?? parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * JPEG：按 marker 走一遍，丢掉 APP1（Exif / XMP）、APP13（IPTC）和 COM 注释段。
 *
 * 特意保留的几段：
 * - APP0（JFIF）：编码器标识与像素宽高比，删了某些老解码器会走兼容分支；
 * - APP2（ICC）：色彩配置文件，删了广色域照片会在别的设备上偏色；
 * - APP14（Adobe）：CMYK/YCCK 照片转换方向，删了会变色。
 * 返回 null 表示「没有需要删的东西」或「结构不认识」，调用方保留原文件。
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let removed = false;
  let i = 2;
  while (i + 1 < bytes.length) {
    if (bytes[i] !== 0xff) {
      // 不在 marker 上：结构不可信，剩下的原样带走，不再改动。
      parts.push(bytes.subarray(i));
      break;
    }
    const marker = bytes[i + 1];
    // 0xFF 填充字节
    if (marker === 0xff) {
      parts.push(bytes.subarray(i, i + 1));
      i += 1;
      continue;
    }
    // 无长度的独立 marker
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      parts.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    // SOS 之后全是熵编码数据，整段拷走
    if (marker === 0xda) {
      parts.push(bytes.subarray(i));
      break;
    }
    if (i + 4 > bytes.length) {
      parts.push(bytes.subarray(i));
      break;
    }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) {
      parts.push(bytes.subarray(i));
      break;
    }
    const segment = bytes.subarray(i, i + 2 + length);
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (drop) removed = true;
    else parts.push(segment);
    i += 2 + length;
  }
  if (!removed) return null;
  return concat(parts);
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** PNG 里属于「描述信息」的块：eXIf 是标准 EXIF，tEXt/zTXt/iTXt 是任意文本。 */
const PNG_TEXT_CHUNKS = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

/**
 * PNG：删掉 eXIf / tEXt / zTXt / iTXt / tIME。
 * 其余块（含 iCCP 色彩配置、tRNS 透明、acTL/fcTL 动画控制）原样拷贝，
 * CRC 不用重算——被保留的块连 CRC 一起搬，删除块不影响别的块的 CRC。
 */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 8) return null;
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return null;
  }
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let removed = false;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
    const length = view.getUint32(0);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const end = offset + 12 + length;
    if (length > bytes.length || end > bytes.length) {
      // 长度字段不可信：剩下的一起带走，交给解码器自己判断。
      parts.push(bytes.subarray(offset));
      offset = bytes.length;
      break;
    }
    if (PNG_TEXT_CHUNKS.has(type)) removed = true;
    else parts.push(bytes.subarray(offset, end));
    offset = end;
    if (type === "IEND") break;
  }
  if (!removed) return null;
  return concat(parts);
}

/** WebP 里要丢的块：EXIF 与 XMP。 */
const WEBP_DROP_CHUNKS = new Set(["EXIF", "XMP "]);

/**
 * WebP：RIFF 容器，按块走，删 EXIF / XMP 后要改回 RIFF 总长度。
 * VP8 / VP8L / VP8X / ALPH / ANIM / ANMF 全部原样保留（含动图）。
 */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 12) return null;
  const tag = (start: number) =>
    String.fromCharCode(
      bytes[start],
      bytes[start + 1],
      bytes[start + 2],
      bytes[start + 3],
    );
  if (tag(0) !== "RIFF" || tag(8) !== "WEBP") return null;
  const body: Uint8Array[] = [];
  let removed = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
    const size = view.getUint32(4, true);
    const end = offset + 8 + size + (size % 2);
    if (end > bytes.length) {
      body.push(bytes.subarray(offset));
      offset = bytes.length;
      break;
    }
    const fourcc = tag(offset);
    if (WEBP_DROP_CHUNKS.has(fourcc)) removed = true;
    else body.push(bytes.subarray(offset, end));
    offset = end;
  }
  if (!removed) return null;
  const payload = concat(body);
  const out = new Uint8Array(12 + payload.length);
  out.set(bytes.subarray(0, 8), 0);
  new DataView(out.buffer).setUint32(4, 4 + payload.length, true);
  out.set(bytes.subarray(8, 12), 8);
  out.set(payload, 12);
  return out;
}

/** 按 MIME / 文件头分派；返回 null 表示无需改动。 */
export function stripImageMetadataBytes(
  bytes: Uint8Array,
  mime: string,
): Uint8Array | null {
  if (/^image\/jpe?g$/i.test(mime)) return stripJpegMetadata(bytes);
  if (/^image\/png$/i.test(mime)) return stripPngMetadata(bytes);
  if (/^image\/webp$/i.test(mime)) return stripWebpMetadata(bytes);
  // MIME 缺失或不准时按文件头兜底。
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return stripJpegMetadata(bytes);
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return stripPngMetadata(bytes);
  if (bytes.length > 12) {
    const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const type = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (head === "RIFF" && type === "WEBP") return stripWebpMetadata(bytes);
  }
  return null;
}
