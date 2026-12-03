/**
 * 大文件分片上传的磁盘/HTTP 基础设施。
 *
 * 为什么要单独一个模块：200MB 文件不能整包进内存，分片要流式写盘、合并要按序
 * 串流、下载要支持 Range（视频拖动/断点续传）。这些和路由/鉴权分开写，方便
 * http.ts 保持薄，也方便测试直接调 parseByteRange / cleanupExpiredUploads。
 */
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { finished } from "node:stream/promises";
import { UPLOAD_SESSION_TTL_MS } from "../../shared/fileTransfer.ts";
import {
  cleanupExpiredUploadSessions,
  getUploadSession,
  type DB,
  type UploadChunkRecord,
} from "./db.ts";
import {
  DISK_FULL_MESSAGE,
  isNoSpaceError,
} from "./diskSpace.ts";
import { AppError } from "./errors.ts";

/**
 * 媒体目录权限：0700。
 *
 * 聊天文件是「资料」，不只是数据：同一个 macOS / Linux 上的**其它系统账号**默认
 * 能进 0755 的目录、能读 0644 的文件，等于把私聊文件、安装包、照片暴露给别的
 * 本机用户（共用电脑、家人共用的 Mac mini 都可能）。所以媒体树只给服务进程自己。
 */
export const MEDIA_DIR_MODE = 0o700;

/** 媒体文件权限：0600 —— 只有跑服务的那个账号能读。 */
export const MEDIA_FILE_MODE = 0o600;

/** 磁盘空间保护已抽到 diskSpace.ts；这里转出，保持现有 import 路径可用。 */
export {
  MEDIA_DISK_RESERVE_BYTES,
  assertDiskSpaceForUpload,
  freeDiskBytes,
} from "./diskSpace.ts";

/** 过期分片会话的清理周期：15 分钟；createApp 启动时也会先跑一次。 */
export const UPLOAD_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

/** `<mediaDir>/uploads` 根目录；每次写入前按需创建。 */
function uploadsRoot(mediaDir: string): string {
  return path.join(mediaDir, "uploads");
}

/** 会话 id 由服务端生成，这里再挡一次目录穿越（不信任任何外部拼进来的 id）。 */
function uploadDir(mediaDir: string, uploadId: string): string {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(uploadId)) {
    throw new AppError(404, "上传会话不存在或已过期");
  }
  return path.join(uploadsRoot(mediaDir), uploadId);
}

/** 建好并返回某个上传会话的临时目录（`<mediaDir>/uploads/<uploadId>`）。 */
export function uploadTempDir(mediaDir: string, uploadId: string): string {
  const dir = uploadDir(mediaDir, uploadId);
  mkdirSync(dir, { recursive: true, mode: MEDIA_DIR_MODE });
  return dir;
}

/** 一个分片的临时文件路径：`<mediaDir>/uploads/<uploadId>/<index>.part`。 */
export function uploadChunkPath(
  mediaDir: string,
  uploadId: string,
  index: number,
): string {
  return path.join(uploadTempDir(mediaDir, uploadId), `${index}.part`);
}

/** 删掉一个上传会话的临时目录（取消上传 / 合并完成 / 过期清理）。 */
export function removeUploadDir(mediaDir: string, uploadId: string): void {
  rmSync(uploadDir(mediaDir, uploadId), { recursive: true, force: true });
}

/**
 * 文件名清洗：去掉路径分隔符/控制字符/Windows 非法字符，限 120 字。
 * 只用于展示与下载头，绝不参与服务端路径拼接。
 */
export function sanitizeUploadName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .trim()
    .slice(0, 120);
}

function removeFileQuietly(filePath: string): void {
  try {
    if (existsSync(filePath)) unlinkSync(filePath);
  } catch {
    // 临时文件删不掉不影响主流程；下次同 index PUT 会覆盖。
  }
}

/**
 * 把请求体**流式**写进分片文件：边读边写，不把整个分片塞进 Buffer。
 * 返回实际收到的字节数；超过 `maxBytes` 直接 413（不再继续写盘，但仍把请求读完，
 * 这样客户端能收到明确错误而不是 socket 被掐断）。
 */
export function writeChunkToFile(
  req: IncomingMessage,
  filePath: string,
  maxBytes: number,
): Promise<number> {
  mkdirSync(path.dirname(filePath), { recursive: true, mode: MEDIA_DIR_MODE });
  return new Promise<number>((resolve, reject) => {
    const out = createWriteStream(filePath, { mode: MEDIA_FILE_MODE });
    let received = 0;
    let tooLarge = false;
    let settled = false;

    const fail = (error: AppError): void => {
      if (settled) return;
      settled = true;
      out.destroy();
      removeFileQuietly(filePath);
      reject(error);
    };

    out.on("error", (error) =>
      fail(
        isNoSpaceError(error)
          ? new AppError(400, DISK_FULL_MESSAGE)
          : new AppError(500, "写入上传分片失败"),
      ),
    );
    out.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve(received);
    });

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      received += chunk.length;
      if (received > maxBytes) {
        // 停止写盘但继续收完请求体，保证 413 能送达客户端。
        if (!tooLarge) {
          tooLarge = true;
          out.destroy();
        }
        return;
      }
      if (!tooLarge) out.write(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      if (tooLarge) {
        fail(new AppError(413, "分片大小不正确"));
        return;
      }
      out.end();
    });
    req.on("aborted", () => fail(new AppError(400, "上传已中断")));
    req.on("error", () => fail(new AppError(400, "上传已中断")));
  });
}

/**
 * 按 index 顺序把分片串接成最终的媒体文件，返回合并后的字节数。
 * 用 createReadStream 逐片 pipe 到同一个 write stream，几 GB 也不会进内存。
 *
 * 每片追加成功后立刻删除该分片：旧实现是全部合并完再删临时目录，合并期间磁盘
 * 上同时存在「分片 + 合并结果」≈ 2 倍文件大小。文件传输助手不设上限后，2 倍
 * 占用会把大文件卡在磁盘容量上；逐片删除后峰值≈ 1 倍 + 一片（5MB）。
 */
export async function mergeChunksToMedia(
  tempDir: string,
  filePath: string,
  chunks: UploadChunkRecord[],
): Promise<number> {
  mkdirSync(path.dirname(filePath), { recursive: true, mode: MEDIA_DIR_MODE });
  const out = createWriteStream(filePath, { mode: MEDIA_FILE_MODE });
  let outError: unknown = null;
  out.on("error", (error) => {
    outError = error;
  });
  try {
    for (const chunk of chunks) {
      if (outError) throw outError;
      const partPath = path.join(tempDir, `${chunk.index}.part`);
      const input = createReadStream(partPath);
      input.pipe(out, { end: false });
      await finished(input);
      if (outError) throw outError;
      // 已经顺序写入 out 的数据不会因为删源文件而丢；删失败留给清理任务兜底。
      try {
        unlinkSync(partPath);
      } catch {
        // 忽略：结果正确性不依赖临时文件是否删掉。
      }
    }
    if (outError) throw outError;
    await new Promise<void>((resolve, reject) => {
      out.once("error", reject);
      out.once("finish", () => resolve());
      out.end();
    });
    return statSync(filePath).size;
  } catch (error) {
    out.destroy();
    removeFileQuietly(filePath);
    if (isNoSpaceError(error)) throw new AppError(400, DISK_FULL_MESSAGE);
    throw error;
  }
}

/**
 * 清理过期未完成的上传会话：先删数据库行（级联删分片记录），再删临时目录。
 * 返回被清理的 upload id，方便测试断言。
 */
export function cleanupExpiredUploads(db: DB, mediaDir: string): string[] {
  const ids = cleanupExpiredUploadSessions(db, Date.now());
  for (const id of ids) {
    try {
      removeUploadDir(mediaDir, id);
    } catch {
      // 目录已经被删/权限问题：行已删，下次不会再处理这条记录。
    }
  }
  pruneOrphanUploadDirs(db, mediaDir);
  return ids;
}

/**
 * 清掉没有数据库会话、且超过 TTL 没动过的临时目录：
 * 进程崩溃、账号注销（upload_sessions 随 FK 级联删除）都可能留下这种孤儿目录。
 * 只删「老目录」，正在上传但恰好还没写会话行的目录不会被误删。
 */
function pruneOrphanUploadDirs(db: DB, mediaDir: string): void {
  let entries;
  try {
    entries = readdirSync(uploadsRoot(mediaDir), { withFileTypes: true });
  } catch {
    return;
  }
  const cutoff = Date.now() - UPLOAD_SESSION_TTL_MS;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(uploadsRoot(mediaDir), entry.name);
    try {
      if (getUploadSession(db, entry.name)) continue;
      if (statSync(dir).mtimeMs > cutoff) continue;
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 单个目录删不掉不影响其它目录；下一轮清理会再试。
    }
  }
}

/**
 * 在 createApp 里启动：先立即清理一次（服务可能停了很久），之后每 15 分钟一次。
 * 定时器 unref，不阻止测试/进程退出。
 */
export function startUploadCleanup(db: DB, mediaDir: string): NodeJS.Timeout {
  try {
    cleanupExpiredUploads(db, mediaDir);
  } catch {
    // 启动清理失败不阻塞服务；下一轮定时器会重试。
  }
  const timer = setInterval(() => {
    try {
      cleanupExpiredUploads(db, mediaDir);
    } catch {
      // 单次失败不影响下一轮。
    }
  }, UPLOAD_CLEANUP_INTERVAL_MS);
  timer.unref?.();
  return timer;
}

export type ByteRange = { start: number; end: number };

/**
 * 解析单区间 Range 头（浏览器下载/视频拖动只会发这种）：
 * `bytes=a-b` / `bytes=a-` / `bytes=-n`。
 * 返回 null 表示没带 Range，返回 "invalid" 表示语法/范围不合法（调用方回 416）。
 * 末尾超过文件大小时按 HTTP 语义裁剪到 size-1。
 */
export function parseByteRange(
  header: string | undefined,
  size: number,
): ByteRange | null | "invalid" {
  if (!header) return null;
  const value = header.trim();
  if (!value.toLowerCase().startsWith("bytes=")) return "invalid";
  const spec = value.slice("bytes=".length).trim();
  // 多区间（逗号）不支持；空值也不合法。
  if (!spec || spec.includes(",")) return "invalid";
  if (!Number.isFinite(size) || size <= 0) return "invalid";
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return "invalid";
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return "invalid";
  if (!rawStart) {
    // 后缀区间：最后 n 个字节。
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return "invalid";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isInteger(start) || start < 0 || start >= size) return "invalid";
  let end = size - 1;
  if (rawEnd) {
    end = Number(rawEnd);
    if (!Number.isInteger(end) || end < start) return "invalid";
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

/** RFC 5987 的 filename* 值：encodeURIComponent 之外再转义 '()* 这几个保留字符。 */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Content-Disposition 的 ASCII 回退名：非 ASCII/引号/反斜杠换成下划线。 */
function asciiFallbackName(name: string | undefined, filePath: string): string {
  const ext = path.extname(filePath).replace(/^\./, "");
  const cleaned = (name ?? "")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_")
    .trim();
  return cleaned || `file${ext ? `.${ext}` : ""}`;
}

export type StreamFileOptions = {
  /** 下载名；提供时 attachment 同时给 ASCII fallback 和 `filename*=UTF-8''` 原名。 */
  name?: string;
  /** true 时 `Content-Disposition: inline`（图片/语音预览），否则附件下载。 */
  inline?: boolean;
  /** 缓存策略；签名下载默认短时缓存，原媒体接口可传长缓存。 */
  cacheControl?: string;
};

/**
 * 统一的媒体文件响应：Accept-Ranges / 206 / 416 / HEAD / 附件名全部在这里处理。
 * 200MB 下载不整包进内存，Range 请求只读需要的片段。
 */
export async function streamFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  mime: string,
  options: StreamFileOptions = {},
): Promise<void> {
  let size: number;
  try {
    size = statSync(filePath).size;
  } catch {
    throw new AppError(404, "文件不存在");
  }
  const headers: Record<string, string | number> = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control":
      options.cacheControl ?? "private, max-age=0, must-revalidate",
    // 下面三条是「文件别把资料带出去」的兜底：
    // 1. no-referrer：签名下载链接只在 URL 里带 token，一旦这页被导航到、页面里
    //    还有外链，默认策略会把完整 URL（含 token）放进 Referer 送给第三方站点。
    // 2. CORP same-origin：别的站点不能把这个响应当资源读走（配合 nosniff 防旁路）。
    // 3. 附件统一加 sandbox CSP + 禁 iframe：上传的 html/svg/js 即便被直接打开，
    //    也跑不了脚本、发不了请求，不可能借「聊天文件」这个域执行代码去读别的资料。
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (options.inline) {
    headers["Content-Disposition"] = "inline";
  } else {
    const fallback = asciiFallbackName(options.name, filePath);
    headers["Content-Disposition"] = options.name
      ? `attachment; filename="${fallback}"; filename*=UTF-8''${encodeRfc5987(options.name)}`
      : `attachment; filename="${fallback}"`;
    headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
    headers["X-Frame-Options"] = "DENY";
  }

  const range = parseByteRange(req.headers.range, size);
  if (range === "invalid") {
    res.writeHead(416, {
      ...headers,
      "Content-Range": `bytes */${size}`,
      "Content-Length": 0,
    });
    res.end();
    return;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  const length = size === 0 ? 0 : end - start + 1;
  res.writeHead(range ? 206 : 200, {
    ...headers,
    "Content-Length": length,
    ...(range
      ? { "Content-Range": `bytes ${start}-${end}/${size}` }
      : {}),
  });
  if (req.method === "HEAD" || length === 0) {
    res.end();
    return;
  }
  const stream = createReadStream(filePath, { start, end });
  stream.on("error", () => {
    res.destroy();
  });
  stream.pipe(res);
}
