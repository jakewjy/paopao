/**
 * 图片元数据剥离的边界测试。
 *
 * 这些函数直接改文件字节，出错就是「发出去的照片打不开」或者「GPS 没删干净」，
 * 所以按真实容器结构手工拼样本：JPEG 的 marker 段、PNG 的 chunk、WebP 的 RIFF 块，
 * 而不是只测某个 size 数字。
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  stripImageMetadataBytes,
  stripJpegMetadata,
  stripPngMetadata,
  stripWebpMetadata,
} from "../../shared/imageMetadata.ts";

function bytes(...parts: (number[] | Uint8Array)[]): Uint8Array {
  const arrays = parts.map((part) => (part instanceof Uint8Array ? part : new Uint8Array(part)));
  const total = arrays.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of arrays) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** 把 ASCII 字符串转成字节数组：marker 里要按字节比对。 */
function ascii(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0));
}

/** 只关心「删掉了什么」，不关心 marker 之后怎么排列。 */
function containsSequence(haystack: Uint8Array, needle: number[]): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

/** 构造一个带 maker 段的 JPEG：segments 里给 (marker, payload)。 */
function jpeg(segments: [number, number[]][]): Uint8Array {
  const parts: number[][] = [[0xff, 0xd8]];
  for (const [marker, payload] of segments) {
    const length = payload.length + 2;
    parts.push([0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload]);
  }
  // SOS + 假扫描数据 + EOI
  parts.push([0xff, 0xda, 0x00, 0x04, 0x11, 0x22, 0x33, 0xff, 0xd9]);
  return bytes(...parts);
}

test("JPEG：删掉 APP1(EXIF) 但保留 ICC 与像素数据", () => {
  const input = jpeg([
    [0xe0, [0x4a, 0x46, 0x49, 0x46]], // APP0 JFIF
    [0xe1, [...ascii("Exif\u0000\u0000"), 0x01, 0x02, 0x03]], // APP1 EXIF（含伪 GPS）
    [0xe2, [0x49, 0x43, 0x43, 0x5f]], // APP2 ICC
    [0xfe, ascii("shot on iPhone")], // COM
  ]);
  const out = stripJpegMetadata(input);
  assert.ok(out, "有元数据时必须返回新字节");
  assert.ok(containsSequence(out!, [0x4a, 0x46, 0x49, 0x46]), "JFIF 要保留");
  assert.ok(containsSequence(out!, [0x49, 0x43, 0x43, 0x5f]), "ICC 色彩配置要保留");
  assert.ok(!containsSequence(out!, ascii("Exif")), "EXIF 必须删掉");
  assert.ok(!containsSequence(out!, ascii("shot on iPhone")), "注释段必须删掉");
  assert.ok(containsSequence(out!, [0xff, 0xda]), "SOS 之后的数据要保留");
  assert.ok(out!.length < input.length);
});

test("JPEG：没有元数据时返回 null（调用方保留原文件）", () => {
  const input = jpeg([[0xe0, [0x4a, 0x46, 0x49, 0x46]]]);
  assert.equal(stripJpegMetadata(input), null);
});

test("JPEG：结构损坏不崩、也不乱改", () => {
  const broken = bytes([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40, 0x01, 0x02]);
  assert.equal(stripJpegMetadata(broken), null);
  assert.equal(stripJpegMetadata(bytes([0x01, 0x02, 0x03])), null);
});

function pngChunk(type: string, data: number[]): Uint8Array {
  const length = data.length;
  const head = [
    (length >>> 24) & 0xff,
    (length >>> 16) & 0xff,
    (length >>> 8) & 0xff,
    length & 0xff,
  ];
  // CRC 用假值：本测试只验证块级删除，不验证 CRC 正确性。
  return bytes(head, [...type].map((c) => c.charCodeAt(0)), data, [0xde, 0xad, 0xbe, 0xef]);
}

test("PNG：删掉 eXIf / tEXt / iTXt，保留 IDFT 像素与色彩块", () => {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const input = bytes(
    signature,
    pngChunk("IHDR", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]),
    pngChunk("iCCP", [1, 1, 1]),
    pngChunk("eXIf", ascii("MM\u0000*gps")),
    pngChunk("tEXt", ascii("Software\u0000Photoshop")),
    pngChunk("IDAT", [9, 9, 9, 9]),
    pngChunk("IEND", []),
  );
  const out = stripPngMetadata(input);
  assert.ok(out);
  const text = String.fromCharCode(...out!);
  assert.ok(text.includes("IHDR"), "IHDR 要保留");
  assert.ok(text.includes("iCCP"), "色彩配置要保留");
  assert.ok(text.includes("IDAT"), "像素数据要保留");
  assert.ok(!text.includes("eXIf"), "eXIf 必须删掉");
  assert.ok(!text.includes("Photoshop"), "tEXt 必须删掉");
  // 删块后文件仍然以 PNG 签名开头
  assert.deepEqual(Array.from(out!.subarray(0, 8)), signature);
});

test("PNG：没有文本块时返回 null", () => {
  const input = bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk("IHDR", [1, 2, 3]),
    pngChunk("IDAT", [4, 5]),
    pngChunk("IEND", []),
  );
  assert.equal(stripPngMetadata(input), null);
});

function webpChunk(fourcc: string, data: number[]): Uint8Array {
  const size = data.length;
  const padded = size % 2 === 1 ? [...data, 0] : data;
  return bytes(
    [...fourcc].map((c) => c.charCodeAt(0)),
    [size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >> 24) & 0xff],
    padded,
  );
}

function webp(chunks: Uint8Array[]): Uint8Array {
  const payload = bytes(...chunks);
  const total = 4 + payload.length;
  return bytes(
    [..."RIFF"].map((c) => c.charCodeAt(0)),
    [total & 0xff, (total >> 8) & 0xff, (total >> 16) & 0xff, (total >> 24) & 0xff],
    [..."WEBP"].map((c) => c.charCodeAt(0)),
    payload,
  );
}

test("WebP：删掉 EXIF / XMP 并修正 RIFF 长度", () => {
  const input = webp([
    webpChunk("VP8L", [1, 2, 3, 4]),
    webpChunk("EXIF", ascii("GPS 31.23,121.47")),
    webpChunk("XMP ", ascii("<x:xmpmeta/>")),
  ]);
  const out = stripWebpMetadata(input);
  assert.ok(out);
  const text = String.fromCharCode(...out!);
  assert.ok(text.includes("VP8L"), "像素块要保留");
  assert.ok(!text.includes("EXIF"), "EXIF 块要删掉");
  assert.ok(!text.includes("xmpmeta"), "XMP 块要删掉");
  // RIFF 长度字段必须等于「文件总长 - 8」，否则解码器直接判损坏
  const view = new DataView(out!.buffer, out!.byteOffset, out!.length);
  assert.equal(view.getUint32(4, true), out!.length - 8);
});

test("WebP：没有 EXIF / XMP 时返回 null", () => {
  assert.equal(stripWebpMetadata(webp([webpChunk("VP8L", [1, 2, 3])])), null);
});

test("按 MIME 分派：MIME 缺失时靠文件头兜底", () => {
  const jpegBytes = jpeg([[0xe1, [...ascii("Exif\u0000\u0000"), 7]]]);
  assert.ok(stripImageMetadataBytes(jpegBytes, ""));
  assert.ok(stripImageMetadataBytes(jpegBytes, "image/jpeg"));
  assert.equal(stripImageMetadataBytes(bytes([0x00, 0x01, 0x02, 0x03]), "image/gif"), null);
  assert.equal(stripImageMetadataBytes(bytes([0x00, 0x01]), ""), null);
});
