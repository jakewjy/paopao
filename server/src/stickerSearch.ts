/**
 * Web sticker search for the demo.
 *
 * Real sticker services (Tencent/WeChat, Giphy, Tenor) need a commercial
 * licence or an API key, and Tenor's GIF API was decommissioned in 2026. For
 * this local MVP we search public sticker/image pages instead:
 *
 *   1. doutula.com — Chinese meme/sticker site with a keyword search page.
 *   2. cn.bing.com image search — fallback when doutula returns too little.
 *
 * Results are cached in memory, thumbnails are proxied through this server,
 * and picking a result downloads the original image once and stores it as a
 * normal custom sticker (so message rendering keeps using the existing
 * authenticated `/api/stickers/:id/file` route).
 *
 * This is demo-only plumbing: production must switch to a licensed sticker
 * provider and run every imported image through content moderation.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  HOT_LIBRARY_QUERY_RE,
  STICKER_LIBRARY_SOURCE,
  stickerLibraryThumbUrl,
} from "../../shared/stickerLibrarySearch.ts";
import {
  libraryEntryPath,
  loadStickerLibrary,
  searchStickerLibraryDetailed,
  stickerLibraryIndex,
  type StickerLibrary,
  type StickerLibraryEntry,
  type StickerLibraryIndex,
} from "./stickerLibrary.ts";
import { pinnedGet } from "./safeFetch.ts";

export type StickerSearchHit = {
  id: string;
  title: string;
  /** Server-proxied thumbnail path, safe to use directly in <img src>. */
  thumbUrl: string;
  source: string;
  width?: number;
  height?: number;
};

export type StickerSearchImage = {
  mime: string;
  buffer: Buffer;
  title: string;
  source: string;
};

export type StickerSearchProvider = {
  search(query: string): Promise<StickerSearchHit[]>;
  getThumb(id: string): Promise<StickerSearchImage | null>;
  getSticker(id: string): Promise<StickerSearchImage | null>;
  /**
   * 本地热梗图库索引（客户端「本地图库快路径」用）；没加载图库的实现可以不提供，
   * 例如测试里注入的假 provider。
   */
  getLibraryIndex?(): StickerLibraryIndex | null;
};

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SEARCH_TTL = 10 * 60 * 1000;
const HIT_TTL = 30 * 60 * 1000;
const MAX_CACHED_HITS = 500;
const MAX_THUMB_BYTES = 8 * 1024 * 1024;
const MAX_STICKER_BYTES = 5 * 1024 * 1024;
const MAX_RESULTS = 24;
const SEARCH_TIMEOUT = 9_000;
const IMAGE_TIMEOUT = 15_000;
const MAX_QUERY_CODEPOINTS = 30;
/**
 * 在线搜索总预算：图库已有命中时用户有图可看，最多再等 3 秒补在线结果；
 * 纯在线（图库没命中）才给 8 秒。超时后按「有图库命中就返回图库」处理，
 * 避免公网隧道抖动把一次表情搜索拖成 10–30 秒。
 */
const LIVE_SEARCH_BUDGET_WITH_LIBRARY = 3_000;
const LIVE_SEARCH_BUDGET_ONLY = 8_000;
/**
 * 在线结果返回后，后台预取前 12 张缩略图（并发 4）。浏览器随后逐张请求时
 * 服务端直接命中内存缓存，不用再等第三方站点下载；失败不影响搜索结果。
 */
const THUMB_PREFETCH_COUNT = 12;
const THUMB_PREFETCH_CONCURRENCY = 4;

/** Queries that should never reach a public image search. */
const BLOCKED_QUERY_WORDS = [
  "色情",
  "成人",
  "裸体",
  "裸照",
  "血腥",
  "尸体",
  "自杀",
  "枪械",
  "毒品",
  "赌博",
  "porn",
  "nsfw",
  "sex",
  "nude",
  "gore",
  "suicide",
];

type StoredHit = {
  id: string;
  title: string;
  source: string;
  thumbUrl: string;
  imageUrl: string;
  expiresAt: number;
  thumb?: StickerSearchImage;
  full?: StickerSearchImage;
};

type SearchCache = {
  at: number;
  ids: string[];
};

type RawHit = {
  title: string;
  source: string;
  thumbUrl: string;
  imageUrl: string;
};

export function normalizeStickerQuery(raw: string): string {
  return [...String(raw ?? "").replace(/\s+/g, " ").trim()]
    .slice(0, MAX_QUERY_CODEPOINTS)
    .join("");
}

export function isBlockedStickerQuery(query: string): boolean {
  const lower = query.toLowerCase();
  return BLOCKED_QUERY_WORDS.some((word) => lower.includes(word));
}

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function stripTags(text: string): string {
  return text.replace(/<[^>]*>/g, " ");
}

function cleanTitle(raw: string, fallback: string): string {
  const text = stripTags(decodeEntities(raw)).replace(/\s+/g, " ").trim();
  const chosen = text || fallback;
  return [...chosen].slice(0, 60).join("");
}

function hashId(prefix: string, value: string): string {
  return `${prefix}_${createHash("sha1").update(value).digest("hex").slice(0, 16)}`;
}

function normalizeImageMime(value: string): string {
  const mime = value.split(";")[0].trim().toLowerCase();
  if (mime === "image/jpg" || mime === "image/pjpeg") return "image/jpeg";
  return mime;
}

function sniffImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    return "image/png";
  }
  if (buffer.subarray(0, 4).toString() === "GIF8") return "image/gif";
  if (
    buffer.subarray(0, 4).toString() === "RIFF" &&
    buffer.subarray(8, 12).toString() === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function assertPublicImageUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("图片地址不正确");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("不支持的图片协议");
  }
  // 只允许 80/443（和链接预览一致），避免用服务器当任意端口的扫描器。
  const defaultPort = parsed.protocol === "https:" ? "443" : "80";
  if (parsed.port && parsed.port !== defaultPort) {
    throw new Error("不支持的图片端口");
  }
  const host = parsed.hostname.toLowerCase();
  const privateHost =
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith("[");
  if (privateHost) throw new Error("不支持的图片地址");
  return parsed;
}

async function fetchText(url: string, referer: string): Promise<string> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": UA,
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.6",
      Accept: "text/html,application/xhtml+xml",
      Referer: referer,
    },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT),
    redirect: "follow",
  });
  if (!response.ok) throw new Error(`搜索请求失败：${response.status}`);
  const text = await response.text();
  if (!text || text.length > 8 * 1024 * 1024) {
    throw new Error("搜索返回内容异常");
  }
  return text;
}

async function downloadImage(
  rawUrl: string,
  maxBytes: number,
  referer: string,
): Promise<{ mime: string; buffer: Buffer }> {
  const url = assertPublicImageUrl(rawUrl);
  // 连接层 DNS 钉扎（safeFetch.pinnedGet）：先解析校验为公网、再钉死 IP 抓取，
  // 防 DNS rebinding 把请求拐进内网 / 云元数据。
  const response = await pinnedGet(url, {
    maxBytes,
    timeoutMs: IMAGE_TIMEOUT,
    headers: {
      "User-Agent": UA,
      Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh;q=0.9",
      Referer: referer,
    },
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`图片下载失败：${response.status}`);
  }
  const rawLength = response.headers["content-length"];
  const claimedSize = Number(
    Array.isArray(rawLength) ? rawLength[0] : (rawLength ?? 0),
  );
  if (Number.isFinite(claimedSize) && claimedSize > maxBytes) {
    throw new Error("图片过大");
  }
  const buffer = response.body;
  if (!buffer.length) throw new Error("图片内容为空");
  const rawContentType = response.headers["content-type"];
  const headerMime = normalizeImageMime(
    Array.isArray(rawContentType) ? rawContentType[0] : (rawContentType ?? ""),
  );
  const sniffed = sniffImageMime(buffer);
  const mime = sniffed ?? (/^image\/(png|jpeg|gif|webp)$/.test(headerMime) ? headerMime : null);
  if (!mime) throw new Error("不是支持的图片格式");
  return { mime, buffer };
}

/** Doutula images live on an Alibaba OSS bucket that can resize on the fly. */
function doutulaThumbUrl(imageUrl: string): string {
  try {
    const parsed = new URL(imageUrl);
    if (parsed.hostname === "img.doutupk.com") {
      return `${imageUrl}${imageUrl.includes("?") ? "&" : "?"}x-oss-process=image/resize,w_240/format,jpg`;
    }
  } catch {
    // Keep the original URL when the host cannot be parsed.
  }
  return imageUrl;
}

async function searchDoutula(query: string): Promise<RawHit[]> {
  const url = `https://www.doutula.com/search?keyword=${encodeURIComponent(query)}`;
  const html = await fetchText(url, "https://www.doutula.com/");
  const hits: RawHit[] = [];
  const imagePattern = /<img[^>]*data-original="([^"]+)"[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = imagePattern.exec(html)) !== null) {
    const imageUrl = decodeEntities(match[1]);
    if (!/^https?:\/\//i.test(imageUrl)) continue;
    const tail = html.slice(match.index, match.index + 700);
    const titleMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(tail);
    hits.push({
      title: cleanTitle(titleMatch?.[1] ?? "", query),
      source: "doutula",
      thumbUrl: doutulaThumbUrl(imageUrl),
      imageUrl,
    });
    if (hits.length >= 36) break;
  }
  return hits;
}

async function searchBing(query: string): Promise<RawHit[]> {
  const searchTerm = /表情|贴纸|meme|sticker/i.test(query)
    ? query
    : `${query} 表情包`;
  const url =
    "https://cn.bing.com/images/async?q=" +
    encodeURIComponent(searchTerm) +
    "&first=1&count=30&mkt=zh-CN&adlt=strict&form=IRFLTR";
  const html = await fetchText(url, "https://cn.bing.com/");
  const hits: RawHit[] = [];
  const pattern = /class="iusc"[^>]*\bm="([^"]+)"/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    let data: any;
    try {
      data = JSON.parse(decodeEntities(match[1]));
    } catch {
      continue;
    }
    const imageUrl = String(data.murl ?? "");
    const thumbUrl = String(data.turl ?? imageUrl);
    if (!/^https?:\/\//i.test(imageUrl)) continue;
    hits.push({
      title: cleanTitle(String(data.t ?? data.desc ?? ""), searchTerm),
      source: "bing",
      thumbUrl,
      imageUrl,
    });
    if (hits.length >= 30) break;
  }
  return hits;
}

function dedupeHits(hits: RawHit[]): RawHit[] {
  const seen = new Set<string>();
  const result: RawHit[] = [];
  for (const hit of hits) {
    if (seen.has(hit.imageUrl)) continue;
    seen.add(hit.imageUrl);
    result.push(hit);
  }
  return result;
}

/** 给在线搜索套一个总预算；超时只是不再等（底层的请求/缓存会自行跑完）。 */
function withBudget<T>(promise: Promise<T>, budgetMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("网络表情搜索暂时不可用"));
    }, budgetMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

class WebStickerSearch implements StickerSearchProvider {
  private readonly hits = new Map<string, StoredHit>();
  private readonly searches = new Map<string, SearchCache>();
  /** 相同 query 的并发搜索共享同一个 Promise，避免重复打公开图片站、重复等隧道。 */
  private readonly inflight = new Map<string, Promise<StickerSearchHit[]>>();
  /** 本地热梗图库（人工审过的图）；索引缺失时为 null，搜索退回纯在线。 */
  private readonly library: StickerLibrary | null;
  private readonly libraryFiles = new Map<string, StickerSearchImage>();

  constructor(library: StickerLibrary | null = null) {
    this.library = library;
  }

  /** 图库索引快照：客户端本地检索 / 缓存校验用；没有图库时返回 null。 */
  getLibraryIndex(): StickerLibraryIndex | null {
    return this.library ? stickerLibraryIndex(this.library) : null;
  }

  /** 图库里命中时排在搜索结果最前面；exact = 关键词/别名精确命中。 */
  private searchLibrary(query: string): {
    hits: StickerSearchHit[];
    exact: boolean;
  } {
    if (!this.library) return { hits: [], exact: false };
    const { entries, exact } = searchStickerLibraryDetailed(
      this.library,
      query,
      MAX_RESULTS,
    );
    const hits = entries.map((entry) => ({
      id: entry.id,
      title: entry.title,
      thumbUrl: stickerLibraryThumbUrl(entry.id),
      source: STICKER_LIBRARY_SOURCE,
      ...(entry.width ? { width: entry.width } : {}),
      ...(entry.height ? { height: entry.height } : {}),
    }));
    return { hits, exact };
  }

  /** 图库条目的本地文件（thumb / full 各缓存一份）。 */
  private libraryImage(
    entry: StickerLibraryEntry,
    kind: "full" | "thumb",
  ): StickerSearchImage | null {
    if (!this.library) return null;
    const cacheKey = `${kind}:${entry.id}`;
    const cached = this.libraryFiles.get(cacheKey);
    if (cached) return cached;
    try {
      const filePath = libraryEntryPath(this.library, entry, kind);
      if (!existsSync(filePath)) return null;
      const mime =
        kind === "thumb" ? "image/jpeg" : entry.mime || "image/png";
      const image: StickerSearchImage = {
        mime,
        buffer: readFileSync(filePath),
        title: entry.title,
        source: entry.source,
      };
      this.libraryFiles.set(cacheKey, image);
      return image;
    } catch (error) {
      console.error("sticker library read failed", error);
      return null;
    }
  }

  async search(query: string): Promise<StickerSearchHit[]> {
    // 面板里连点/重试会让同一个词并发进来：共享一次在途 Promise，既省一次公开
    // 图片站请求，也避免两条链路各自等 3–8 秒。失败时所有人一起失败，随后重试。
    const key = query.trim().toLowerCase();
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const task = this.runSearch(query).finally(() => {
      if (this.inflight.get(key) === task) this.inflight.delete(key);
    });
    this.inflight.set(key, task);
    return task;
  }

  private async runSearch(query: string): Promise<StickerSearchHit[]> {
    const { hits: libraryHits, exact } = this.searchLibrary(query);
    // 「热梗 / 热门」这类词只出精选图库，不去公开图片站碰运气（也更快）。
    if (libraryHits.length > 0 && HOT_LIBRARY_QUERY_RE.test(query)) {
      return libraryHits;
    }
    // 关键词/别名精确命中图库时，精选图已经够用：不再等公开图片搜索（3–10 秒）。
    if (exact && libraryHits.length > 0) {
      return libraryHits;
    }
    let live: StickerSearchHit[] = [];
    let liveFailed = false;
    // 图库已经有命中时用户不至于空白等待：最多再等 3 秒补在线结果，超时就先出图库。
    const budget =
      libraryHits.length > 0
        ? LIVE_SEARCH_BUDGET_WITH_LIBRARY
        : LIVE_SEARCH_BUDGET_ONLY;
    try {
      live = await withBudget(this.searchLive(query), budget);
    } catch {
      liveFailed = true;
    }
    if (live.length > 0) {
      this.prefetchThumbs(live.slice(0, THUMB_PREFETCH_COUNT));
    }
    if (live.length === 0 && libraryHits.length > 0) return libraryHits;
    if (live.length === 0 && liveFailed) {
      throw new Error("网络表情搜索暂时不可用");
    }
    return [...libraryHits, ...live].slice(0, MAX_RESULTS);
  }

  /**
   * fire-and-forget：在线缩略图要回源第三方站点（单张可能几百毫秒），等浏览器
   * 逐张来取就慢了。这里先用有限并发把前 12 张下载进内存缓存，浏览器随后请求
   * 直接命中；任何失败都吞掉——预取只是提速，不影响搜索结果。
   */
  private prefetchThumbs(hits: readonly StickerSearchHit[]): void {
    const ids = hits.map((hit) => hit.id);
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < ids.length) {
        const id = ids[cursor];
        cursor += 1;
        try {
          await this.getThumb(id);
        } catch {
          // 预取失败无所谓，浏览器来取时会重新尝试。
        }
      }
    };
    const workers = Math.min(THUMB_PREFETCH_CONCURRENCY, ids.length);
    for (let index = 0; index < workers; index += 1) {
      void worker();
    }
  }

  private async searchLive(query: string): Promise<StickerSearchHit[]> {
    const key = query.toLowerCase();
    const cached = this.searches.get(key);
    if (cached && Date.now() - cached.at < SEARCH_TTL) {
      const results = cached.ids
        .map((id) => this.hits.get(id))
        .filter((hit): hit is StoredHit => Boolean(hit))
        .map((hit) => this.toPublic(hit));
      if (results.length > 0) return results;
    }

    const errors: unknown[] = [];
    let raw: RawHit[] = [];
    try {
      raw = await searchDoutula(query);
    } catch (error) {
      errors.push(error);
    }
    if (raw.length < 10) {
      try {
        raw = dedupeHits([...raw, ...(await searchBing(query))]);
      } catch (error) {
        errors.push(error);
      }
    }
    raw = dedupeHits(raw).slice(0, MAX_RESULTS);
    if (raw.length === 0) {
      if (errors.length) {
        console.error("sticker search failed", errors);
        throw new Error("网络表情搜索暂时不可用");
      }
      return [];
    }

    const now = Date.now();
    const ids: string[] = [];
    for (const item of raw) {
      const id = hashId(item.source === "bing" ? "bs" : "ds", item.imageUrl);
      const existing = this.hits.get(id);
      if (existing) {
        existing.expiresAt = now + HIT_TTL;
      } else {
        this.hits.set(id, {
          id,
          title: item.title,
          source: item.source,
          thumbUrl: item.thumbUrl,
          imageUrl: item.imageUrl,
          expiresAt: now + HIT_TTL,
        });
      }
      ids.push(id);
    }
    this.searches.set(key, { at: now, ids });
    this.sweep(now);
    return ids
      .map((id) => this.hits.get(id))
      .filter((hit): hit is StoredHit => Boolean(hit))
      .map((hit) => this.toPublic(hit));
  }

  async getThumb(id: string): Promise<StickerSearchImage | null> {
    const libraryEntry = this.library?.byId.get(id);
    if (libraryEntry) {
      return this.libraryImage(libraryEntry, "thumb") ?? this.libraryImage(libraryEntry, "full");
    }
    const hit = this.liveHit(id);
    if (!hit) return null;
    if (hit.thumb) return hit.thumb;
    try {
      const downloaded = await downloadImage(
        hit.thumbUrl,
        MAX_THUMB_BYTES,
        this.refererFor(hit),
      );
      const image: StickerSearchImage = {
        mime: downloaded.mime,
        buffer: downloaded.buffer,
        title: hit.title,
        source: hit.source,
      };
      hit.thumb = image;
      return image;
    } catch (error) {
      // The resized thumbnail URL is a convenience; fall back to the original
      // image before giving up on the tile.
      if (hit.thumbUrl !== hit.imageUrl) {
        try {
          const original = await downloadImage(
            hit.imageUrl,
            MAX_THUMB_BYTES,
            this.refererFor(hit),
          );
          const image: StickerSearchImage = {
            mime: original.mime,
            buffer: original.buffer,
            title: hit.title,
            source: hit.source,
          };
          hit.thumb = image;
          return image;
        } catch (fallbackError) {
          console.error("sticker thumb fallback failed", fallbackError);
        }
      }
      console.error("sticker thumb failed", error);
      return null;
    }
  }

  async getSticker(id: string): Promise<StickerSearchImage | null> {
    const libraryEntry = this.library?.byId.get(id);
    if (libraryEntry) {
      const image = this.libraryImage(libraryEntry, "full");
      return image
        ? { ...image, title: libraryEntry.title, source: libraryEntry.source }
        : null;
    }
    const hit = this.liveHit(id);
    if (!hit) return null;
    if (hit.full) return hit.full;
    try {
      const downloaded = await downloadImage(
        hit.imageUrl,
        MAX_STICKER_BYTES,
        this.refererFor(hit),
      );
      const image: StickerSearchImage = {
        mime: downloaded.mime,
        buffer: downloaded.buffer,
        title: hit.title,
        source: hit.source,
      };
      hit.full = image;
      return image;
    } catch (error) {
      console.error("sticker import failed", error);
      return null;
    }
  }

  private toPublic(hit: StoredHit): StickerSearchHit {
    // Proxy through this server: the browser may not be able to reach the
    // original sticker CDN (firewall / no direct egress), while the server
    // can. The thumbnail is cached in memory for the next grid render.
    // URL 必须带 .jpg：Cloudflare 免费版只缓存静态扩展名的响应，在线缩略图
    // 同样能借此进边缘缓存（24h），不用每次回源隧道。
    return {
      id: hit.id,
      title: hit.title,
      thumbUrl: stickerLibraryThumbUrl(hit.id),
      source: hit.source,
    };
  }

  private refererFor(hit: StoredHit): string {
    return hit.source === "bing"
      ? "https://cn.bing.com/"
      : "https://www.doutula.com/";
  }

  private liveHit(id: string): StoredHit | null {
    const hit = this.hits.get(id);
    if (!hit) return null;
    if (hit.expiresAt < Date.now()) {
      this.hits.delete(id);
      return null;
    }
    return hit;
  }

  private sweep(now: number): void {
    if (this.hits.size <= MAX_CACHED_HITS) return;
    for (const [id, hit] of this.hits) {
      if (hit.expiresAt < now) this.hits.delete(id);
    }
    while (this.hits.size > MAX_CACHED_HITS) {
      const oldest = this.hits.keys().next().value;
      if (!oldest) break;
      this.hits.delete(oldest);
    }
  }
}

class DisabledStickerSearch implements StickerSearchProvider {
  async search(): Promise<StickerSearchHit[]> {
    throw new Error("网络表情搜索未开启");
  }

  async getThumb(): Promise<StickerSearchImage | null> {
    return null;
  }

  async getSticker(): Promise<StickerSearchImage | null> {
    return null;
  }
}

/**
 * `STICKER_SEARCH_PROVIDER=none` disables the feature (e.g. an offline demo).
 * Any other value enables the public web search implementation.
 */
export function createStickerSearch(options?: {
  /** 热梗图库目录，默认 `.data/sticker-search-library`（可用 env 覆盖）。 */
  libraryDir?: string;
}): StickerSearchProvider {
  const mode = (process.env.STICKER_SEARCH_PROVIDER ?? "auto").trim().toLowerCase();
  if (mode === "none" || mode === "off" || mode === "0") {
    return new DisabledStickerSearch();
  }
  const libraryDir =
    options?.libraryDir ??
    process.env.STICKER_LIBRARY_DIR ??
    path.join(process.cwd(), ".data", "sticker-search-library");
  const library = loadStickerLibrary(libraryDir);
  if (library) {
    console.log(`sticker library: ${library.entries.length} 张热梗精选图`);
  }
  return new WebStickerSearch(library);
}
