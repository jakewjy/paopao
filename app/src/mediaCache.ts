/**
 * 已加载过/刚上传的图片，按 mediaId 缓存 object URL。
 *
 * 作用：
 * - 自己刚发的图不用再从服务器下一遍（发送方本来就有文件）；
 * - 聊天里来回滚动、组件重新挂载时，图片不会重复请求/重复解码；
 * - 限制条数和总字节数，超出后从最旧的开始回收。
 */

type Entry = { url: string; size: number };

const entries = new Map<string, Entry>();
const MAX_ENTRIES = 80;
const MAX_BYTES = 96 * 1024 * 1024;
let totalBytes = 0;

function evict(): void {
  while (entries.size > MAX_ENTRIES || totalBytes > MAX_BYTES) {
    const oldestKey = entries.keys().next().value;
    if (!oldestKey) break;
    const entry = entries.get(oldestKey);
    entries.delete(oldestKey);
    if (!entry) continue;
    totalBytes -= entry.size;
    URL.revokeObjectURL(entry.url);
  }
}

/** 记住一个本地/下载得到的 Blob，返回可直接放进 <img> 的 URL。 */
export function rememberMediaBlob(mediaId: string, blob: Blob): string {
  const existing = entries.get(mediaId);
  if (existing) return existing.url;
  const url = URL.createObjectURL(blob);
  entries.set(mediaId, { url, size: blob.size });
  totalBytes += blob.size;
  evict();
  return url;
}

export function getCachedMediaUrl(mediaId: string): string | null {
  return entries.get(mediaId)?.url ?? null;
}
