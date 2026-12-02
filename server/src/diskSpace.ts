/**
 * 媒体盘剩余空间保护。
 *
 * 文件传输助手不设单文件上限后，磁盘就是唯一的上限。这个模块把「磁盘够不够」
 * 的判断收敛到一处，供上传 init、分片写入、合并、转发复制和朋友圈媒体共用：
 *
 * - 分片写入/单请求上传/转发复制前都要求「可用空间 ≥ 本文件/本片 + 512MB 留白」，
 *   避免写到 ENOSPC 把 SQLite、日志和静态页也一起拖垮；
 * - 合并只多占一个分片（见 uploads.mergeChunksToMedia 的逐片删除），所以合并前
 *   用 `reserveBytes: 0` 判断即可，否则刚好卡在 512MB 余量时会被误拒。
 */
import { statfsSync } from "node:fs";
import { AppError } from "./errors.ts";

/** 上传/复制时给系统留的磁盘余量：512MB。 */
export const MEDIA_DISK_RESERVE_BYTES = 512 * 1024 * 1024;

export const DISK_FULL_MESSAGE = "服务器磁盘空间不足，请先清理后再试";

/** media 目录所在磁盘的可用字节数；取不到（老 Node/不支持的平台）返回 null。 */
export function freeDiskBytes(dir: string): number | null {
  try {
    const stats = statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

export type DiskSpaceOptions = {
  /**
   * 合并分片之类的「额外只占一小段」场景传 0：文件本身已经在盘上，
   * 只判断这段临时空间够不够，不要把整份 512MB 留白再算一遍。
   */
  reserveBytes?: number;
};

/**
 * 写盘前确认磁盘放得下 `bytes` 字节 + 留白（默认 512MB）。
 * 取不到可用空间时放行（让真正的写盘错误兜底），不能因为平台不支持就拒绝上传。
 */
export function assertDiskSpaceForUpload(
  mediaDir: string,
  bytes: number,
  options: DiskSpaceOptions = {},
): void {
  const free = freeDiskBytes(mediaDir);
  if (free === null) return;
  const reserve = Math.max(
    0,
    Number(options.reserveBytes ?? MEDIA_DISK_RESERVE_BYTES),
  );
  if (free < bytes + reserve) {
    throw new AppError(400, DISK_FULL_MESSAGE);
  }
}

/** 写盘失败是不是「磁盘满了」；映射成用户能看懂的 400，而不是 500。 */
export function isNoSpaceError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOSPC" || code === "EDQUOT" || code === "EFBIG";
}
