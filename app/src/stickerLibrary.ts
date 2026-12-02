/**
 * 热梗精选图库的客户端索引（表情搜索面板的「本地快路径」）。
 *
 * 为什么要有这个模块：图库是人工审过的静态数据（136 张、24 个默认热梗），
 * 但公网上一次 `/api/sticker-search` 要 1.5~6 秒（中国家宽 → Cloudflare LAX
 * 隧道 → 本机）。把索引放到 localStorage 之后：
 *  - 打开搜索 tab 的默认热梗视图直接本地出格子，零网络；
 *  - 点精确命中的热梗 chip 零网络；
 *  - 只有本地没有的在线关键词才需要等网络。
 *
 * 本地只存「标题 + 关键词 + 排序」，不存图片：缩略图仍走服务端代理 URL
 * （带 `.jpg` 后缀，Cloudflare 会按扩展名边缘缓存 7 天），避免撑爆 localStorage。
 */
import { fetchStickerLibraryIndex } from "./api.ts";
import type { StickerSearchHit } from "./types.ts";
import type { StickerLibrarySearchEntry } from "../../shared/stickerLibrarySearch.ts";
import {
  STICKER_LIBRARY_SOURCE,
  scoreStickerLibraryEntries,
  stickerLibraryThumbUrl,
} from "../../shared/stickerLibrarySearch.ts";

/** localStorage 里的索引结构：{ fingerprint, at, entries }。 */
const STORAGE_KEY = "paopao:stickerLibraryIndex";
/** 图库是人工审核后低频更新的静态数据，12 小时和服务端对齐一次就够。 */
const REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
/** 拉取失败后的退避：别让每次切换会话、每次打开面板都再试一遍。 */
const FAILURE_RETRY_MS = 60 * 1000;
/** 和搜索面板一屏的格子数一致。 */
const MAX_LOCAL_RESULTS = 24;

type LocalStickerLibraryIndex = {
  /** 服务端图库内容指纹，用于 `?since=` 校验缓存是否过期。 */
  fingerprint: string;
  /** 上一次和服务端对齐的时间戳（毫秒）。 */
  at: number;
  entries: StickerLibrarySearchEntry[];
};

/** undefined = 还没读过 localStorage；null = 确认没有可用索引。 */
let current: LocalStickerLibraryIndex | null | undefined;
/** 单例：并发调用（ChatView + 表情面板同时挂载）只会有一次在途请求。 */
let priming: Promise<void> | null = null;
let lastFailureAt = 0;

function isEntry(value: unknown): value is StickerLibrarySearchEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    entry.id.length > 0 &&
    typeof entry.title === "string" &&
    Array.isArray(entry.keywords) &&
    entry.keywords.every((item) => typeof item === "string") &&
    typeof entry.hot === "boolean" &&
    Number.isFinite(entry.rank)
  );
}

function readStorage(): LocalStickerLibraryIndex | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const entries = (Array.isArray(record.entries) ? record.entries : []).filter(isEntry);
    if (entries.length === 0) return null;
    return {
      fingerprint: typeof record.fingerprint === "string" ? record.fingerprint : "",
      at: Number(record.at) || 0,
      entries,
    };
  } catch {
    // localStorage 被禁用 / 内容被手改坏：当作没有缓存，搜索退回在线模式。
    return null;
  }
}

function loadIndex(): LocalStickerLibraryIndex | null {
  if (current !== undefined) return current;
  current = readStorage();
  return current;
}

function saveIndex(index: LocalStickerLibraryIndex): void {
  current = index;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(index));
  } catch {
    // 隐私模式下写不进去也不影响本次会话的本地检索（内存里还有一份）。
  }
}

async function refreshIndex(existing: LocalStickerLibraryIndex | null): Promise<void> {
  const data = await fetchStickerLibraryIndex(existing?.fingerprint);
  if (!data.changed) {
    // 服务端确认图库没变：只刷新校验时间，别把整份索引重新传一遍。
    if (existing) saveIndex({ ...existing, at: Date.now() });
    return;
  }
  const entries = Array.isArray(data.entries) ? data.entries.filter(isEntry) : [];
  if (entries.length === 0) {
    // 服务端图库不存在（200 + 空 entries）：本地检索不可用，走在线兜底。
    throw new Error("sticker library index is empty");
  }
  saveIndex({ fingerprint: data.fingerprint, at: Date.now(), entries });
}

/**
 * 预热本地图库索引：fire-and-forget，绝不抛错，并发调用只触发一次请求。
 *
 * - 本地有新鲜缓存（12h 内）：直接用，完全不发请求；
 * - 有旧缓存：先用旧的，后台带 since 校验/更新（`changed:false` 时只更新时间）；
 * - 完全没有：后台拉一次；失败后 60 秒内不再重试（下次打开聊天/面板再试）。
 *
 * 注意：任何失败都不能影响表情面板本身——本地索引只是加速层，
 * 不可用时 runSearch 会回退到原来的在线搜索。
 */
export function primeStickerLibrary(): void {
  if (priming) return;
  const existing = loadIndex();
  const now = Date.now();
  if (existing && now - existing.at < REFRESH_INTERVAL_MS) return;
  if (now - lastFailureAt < FAILURE_RETRY_MS) return;
  priming = refreshIndex(existing)
    .catch(() => {
      lastFailureAt = Date.now();
    })
    .finally(() => {
      priming = null;
    });
}

/** 本地索引就绪时返回条目列表；没有索引返回 null（调用方走原来的在线兜底）。 */
export function getLocalStickerLibrary(): StickerLibrarySearchEntry[] | null {
  const index = loadIndex();
  return index && index.entries.length > 0 ? index.entries : null;
}

/**
 * 在本地索引上检索。
 *
 * 返回 null = 本地索引不可用（调用方完全回退到在线搜索）；
 * 返回 `{ hits: [], exact: false }` = 索引可用但没命中（调用方仍需在线搜索）。
 *
 * 打分复用 shared/stickerLibrarySearch.ts：和服务端 /api/sticker-search 的
 * 图库快路径是同一套规则，保证同一关键词前后端排出来的图一致。
 */
export function searchLocalStickerLibrary(
  query: string,
): { hits: StickerSearchHit[]; exact: boolean } | null {
  const entries = getLocalStickerLibrary();
  if (!entries) return null;
  const { entries: matched, exact } = scoreStickerLibraryEntries(
    entries,
    query,
    MAX_LOCAL_RESULTS,
  );
  const hits: StickerSearchHit[] = matched.map((entry) => ({
    id: entry.id,
    title: entry.title,
    source: STICKER_LIBRARY_SOURCE,
    // 必须带 .jpg 后缀：Cloudflare 免费版只按静态扩展名缓存，没有后缀的
    // 缩略图 URL 会每次都回源隧道（单张 1.5~6 秒）。
    thumbUrl: stickerLibraryThumbUrl(entry.id),
    ...(entry.width ? { width: entry.width } : {}),
    ...(entry.height ? { height: entry.height } : {}),
  }));
  return { hits, exact };
}
