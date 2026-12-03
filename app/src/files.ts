/**
 * 文件消息的共享工具：扩展名分类、预览类型判断、大小格式化、下载与文本读取。
 * 预览（FilePreview）和聊天里的文件卡片（FileMessage）共用同一套规则，避免两处漂移。
 */

import JSZip from "jszip";
import { isExecutableFileExtension } from "../../shared/fileTransfer.ts";

export type FileContent = {
  mediaId: string;
  name: string;
  mime?: string;
  size: number;
};

export type FileCategory =
  | "pdf"
  | "doc"
  | "sheet"
  | "slide"
  | "image"
  | "archive"
  | "media"
  | "code"
  | "other";

export type FilePreviewKind =
  | "pdf"
  | "image"
  | "video"
  | "audio"
  | "text"
  /** Word 2007+（.docx）：客户端用 docx-preview 渲染，属于「能看」的一类。 */
  | "docx"
  /** Excel 2007+（.xlsx / .xlsm）：客户端解压 OOXML 后排成表格。 */
  | "xlsx"
  | "office"
  | "archive"
  | "other";

const FILE_CATEGORIES: Array<[FileCategory, string[]]> = [
  ["pdf", ["pdf"]],
  [
    "doc",
    [
      "doc",
      "docx",
      "wps",
      "rtf",
      "odt",
      "ofd",
      "pages",
      "txt",
      "md",
      "markdown",
      "epub",
      "mobi",
      "azw3",
    ],
  ],
  ["sheet", ["xls", "xlsx", "xlsm", "et", "ods", "csv", "tsv", "numbers"]],
  ["slide", ["ppt", "pptx", "dps", "odp", "key"]],
  [
    "image",
    [
      "png",
      "jpg",
      "jpeg",
      "gif",
      "webp",
      "bmp",
      "tiff",
      "tif",
      "ico",
      "svg",
      "heic",
      "heif",
      "avif",
    ],
  ],
  ["archive", ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz"]],
  [
    "media",
    [
      "mp3",
      "wav",
      "m4a",
      "aac",
      "flac",
      "ogg",
      "opus",
      "amr",
      "mp4",
      "mov",
      "m4v",
      "avi",
      "mkv",
      "webm",
      "ogv",
      "mpg",
      "mpeg",
      "3gp",
    ],
  ],
  [
    "code",
    [
      "js",
      "mjs",
      "cjs",
      "jsx",
      "ts",
      "tsx",
      "py",
      "java",
      "c",
      "cpp",
      "h",
      "hpp",
      "go",
      "rs",
      "php",
      "rb",
      "swift",
      "kt",
      "kts",
      "sql",
      "html",
      "htm",
      "css",
      "scss",
      "sh",
      "json",
      "xml",
      "yaml",
      "yml",
      "log",
      "ini",
      "conf",
      "toml",
    ],
  ],
];

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "tiff",
  "tif",
  "ico",
  "svg",
  "avif",
  "heic",
  "heif",
]);

const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "mov",
  "m4v",
  "avi",
  "mkv",
  "webm",
  "ogv",
  "mpg",
  "mpeg",
  "3gp",
]);

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "m4a",
  "aac",
  "flac",
  "ogg",
  "opus",
  "amr",
]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "xml",
  "yaml",
  "yml",
  "log",
  "ini",
  "conf",
  "toml",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "py",
  "java",
  "c",
  "cpp",
  "h",
  "hpp",
  "go",
  "rs",
  "php",
  "rb",
  "swift",
  "kt",
  "kts",
  "sql",
  "html",
  "htm",
  "css",
  "scss",
  "sh",
]);

const OFFICE_EXTENSIONS = new Set([
  "doc",
  "docx",
  "wps",
  "rtf",
  "odt",
  "ofd",
  "pages",
  "xls",
  "xlsx",
  "xlsm",
  "et",
  "ods",
  "numbers",
  "ppt",
  "pptx",
  "dps",
  "odp",
  "key",
]);

const ARCHIVE_EXTENSIONS = new Set([
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
]);

/** 文本预览最多读取 1 MB，避免 50 MB 日志把页面卡死。 */
export const TEXT_PREVIEW_LIMIT = 1024 * 1024;

/**
 * docx 预览上限：docx-preview 要在浏览器里解压 + 解析整个 OOXML。
 * 超过这个大小转成下载，避免几万字的样式表把主线程卡死。
 */
export const DOCX_PREVIEW_LIMIT = 25 * 1024 * 1024;

/**
 * xlsx 预览上限：表格要在浏览器里解压、解析 XML 再排 DOM。
 * 30 MB 以上的表格通常已经超出手机内存的舒适区，直接给下载入口。
 */
export const XLSX_PREVIEW_LIMIT = 30 * 1024 * 1024;

/** 只有 OOXML 的 .docx 能解析；.doc / .rtf / .wps / .odt 仍是二进制或别的格式。 */
export function isDocxFile(name: string, mime?: string): boolean {
  return (
    fileExtension(name) === "docx" ||
    mimeFamily(mime) ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

/** .xlsx / .xlsm 是同一套 OOXML 包；旧版 .xls 是二进制，仍然走下载兜底。 */
export function isXlsxFile(name: string, mime?: string): boolean {
  const extension = fileExtension(name);
  const type = mimeFamily(mime);
  return (
    extension === "xlsx" ||
    extension === "xlsm" ||
    type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    type ===
      "application/vnd.ms-excel.sheet.macroenabled.12"
  );
}

/**
 * 取小写扩展名。上限 32 且允许 `-` / `_`：冷门格式的扩展名可以很长
 * （`.msixbundle`、`.sublime-workspace`、`.tar.lz4`…），截断会让预览/图标
 * 判断退化成「其他」，和服务端 `fileExtensionOf` 保持同一套规则。
 */
export function fileExtension(name: string): string {
  const match = /\.([A-Za-z0-9_-]{1,32})$/.exec((name ?? "").trim());
  return match ? match[1].toLowerCase() : "";
}

/**
 * 是否可执行文件 / 安装包（exe、dmg、pkg、bat、ps1…）。
 * 只用于界面提示「运行前确认来源」，**不拦截**发送。
 */
export function isExecutableFile(name: string): boolean {
  return isExecutableFileExtension(fileExtension(name));
}

export function fileCategory(extension: string): FileCategory {
  for (const [category, extensions] of FILE_CATEGORIES) {
    if (extensions.includes(extension)) return category;
  }
  return "other";
}

function mimeFamily(mime?: string): string {
  return (mime ?? "").trim().toLowerCase().split(";")[0];
}

/**
 * 预览类型：扩展名优先（服务端按扩展名给 MIME），扩展名不认识时再看 MIME。
 * 这样重命名过的文件、以及 `application/octet-stream` 的 PDF 都能正确预览。
 */
export function filePreviewKind(name: string, mime?: string): FilePreviewKind {
  const extension = fileExtension(name);
  const type = mimeFamily(mime);

  if (extension === "pdf" || type === "application/pdf") return "pdf";
  if (IMAGE_EXTENSIONS.has(extension) || type.startsWith("image/")) return "image";
  if (VIDEO_EXTENSIONS.has(extension) || type.startsWith("video/")) return "video";
  if (AUDIO_EXTENSIONS.has(extension) || type.startsWith("audio/")) return "audio";
  // .docx / .xlsx 先在 Office 之前截走，剩下的 doc/rtf/wps/odt/xls 继续走下载兜底。
  if (isDocxFile(name, mime)) return "docx";
  if (isXlsxFile(name, mime)) return "xlsx";
  if (OFFICE_EXTENSIONS.has(extension)) return "office";
  if (ARCHIVE_EXTENSIONS.has(extension)) return "archive";
  if (
    TEXT_EXTENSIONS.has(extension) ||
    type.startsWith("text/") ||
    type === "application/json" ||
    type === "application/xml" ||
    type === "application/javascript"
  ) {
    return "text";
  }
  return "other";
}

/** Format a byte count as a short human readable string (B/KB/MB/GB). */
export function formatFileSize(bytes: number): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || size >= 100 ? 0 : 1;
  return `${size.toFixed(digits)} ${units[unit]}`;
}

/** 用对象 URL 触发浏览器保存，结束后回收；文件名保留原样（中文、空格均可）。 */
export function downloadBlob(blob: Blob, name: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = name;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * 大文件下载：打开服务端返回的短时签名链接，交给浏览器原生下载。
 *
 * 不把大文件整包读成 Blob（手机上 200MB 容易 OOM），浏览器原生下载还支持
 * 暂停/续传；文件名由服务端 Content-Disposition 提供，这里不需要 download 属性。
 */
export function triggerNativeDownload(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export type TextPreview = {
  text: string;
  truncated: boolean;
  encoding: string;
};

/**
 * 读取文本预览。中文 Windows 里常见的 GBK 文本会解码失败，这里回退到 GB18030；
 * 文件超过上限时只读前 1 MB，并在界面上提示。
 */
export async function readTextPreview(blob: Blob): Promise<TextPreview> {
  const truncated = blob.size > TEXT_PREVIEW_LIMIT;
  const bytes = new Uint8Array(await blob.slice(0, TEXT_PREVIEW_LIMIT).arrayBuffer());
  let text: string;
  let encoding = "UTF-8";
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    if (truncated) {
      // 截断可能刚好切在多字节字符中间，按非严格 UTF-8 读，避免误判成 GBK。
      text = new TextDecoder("utf-8").decode(bytes);
    } else {
      try {
        text = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
        encoding = "GB18030";
      } catch {
        text = new TextDecoder("utf-8").decode(bytes);
      }
    }
  }
  return { text: text.replace(/^\uFEFF/, ""), truncated, encoding };
}

/**
 * 从 .docx 的 OOXML 里提取纯文本：解开 zip，读 word/document.xml，把段落换行后去标签。
 * 不做复杂排版还原，只要「能看懂的文字」喂给 AI。
 */
export async function extractDocxText(blob: Blob): Promise<string> {
  const zip = await JSZip.loadAsync(blob);
  const doc = zip.file("word/document.xml");
  if (!doc) throw new Error("不是有效的 Word 文档");
  const xml = await doc.async("string");
  const text = xml
    .replace(/<w:p[ >]/g, "\n<w:p ")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) throw new Error("文档里没读到文字");
  return text;
}

/**
 * 把文件读成「能喂给 AI 的纯文本」：文本类直接读、docx 解包提取；
 * PDF / 其它二进制格式给一句可读的错误提示（调用方展示给用户）。
 */
export async function extractDocumentText(file: File): Promise<string> {
  const kind = filePreviewKind(file.name, file.type);
  if (kind === "text") {
    const preview = await readTextPreview(file);
    return preview.text.trim();
  }
  if (kind === "docx") {
    if (file.size > DOCX_PREVIEW_LIMIT) throw new Error("Word 文档太大了，发个小点的");
    return extractDocxText(file);
  }
  if (kind === "pdf") {
    throw new Error("PDF 暂时读不了文字，可以截图发照片给我");
  }
  throw new Error("这个格式我还读不了，试试 txt / md / docx");
}
