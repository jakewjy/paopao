/**
 * 本地「热梗精选图库」。
 *
 * 搜索面板先命中这批人工筛选过的热梗表情图（不依赖第三方站点、可离线），
 * 再兜底到公开图片搜索。图库由 `scripts/harvest_sticker_library.py` 抓取、
 * 人工审图后生成：
 *
 *   .data/sticker-search-library/
 *     library.json     ← 本模块读取的索引
 *     full/<id>.<ext>  ← 导入到「我的表情」时使用的原图
 *     thumb/<id>.jpg   ← 搜索网格缩略图
 *
 * 条目 id 形如 `lk_<12 位 hex>`，满足 /api/sticker-search/import 的 id 校验。
 * 演示口径：图片来源公开图片搜索，正式上线需换成有授权的表情服务并接入审核。
 *
 * 检索打分规则放在 `shared/stickerLibrarySearch.ts`：客户端的「本地图库快路径」
 * 和服务端用同一份纯函数，同一个关键词才不会排出两套结果。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { scoreStickerLibraryEntries } from "../../shared/stickerLibrarySearch.ts";

export type StickerLibraryEntry = {
  id: string;
  title: string;
  keywords: string[];
  source: string;
  sourceUrl: string;
  mime: string;
  width: number;
  height: number;
  /** 相对 library 目录的原图路径。 */
  file: string;
  /** 相对 library 目录的缩略图路径。 */
  thumb: string;
  hot: boolean;
  rank: number;
};

export type StickerLibrary = {
  dir: string;
  entries: StickerLibraryEntry[];
  byId: Map<string, StickerLibraryEntry>;
  /**
   * library.json 原始内容的 sha1。客户端把它存进本地缓存，下次启动时带
   * `?since=<fingerprint>` 询问 `/api/sticker-library`：相同就不用重新下发 136 条索引。
   */
  fingerprint: string;
};

/** `/api/sticker-library` 下发给客户端的公开条目：不带本地文件路径等内部字段。 */
export type StickerLibraryIndexEntry = {
  id: string;
  title: string;
  keywords: string[];
  hot: boolean;
  rank: number;
  width: number;
  height: number;
};

export type StickerLibraryIndex = {
  fingerprint: string;
  entries: StickerLibraryIndexEntry[];
};

function isEntry(value: unknown): value is StickerLibraryEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    /^lk_[a-f0-9]{8,32}$/i.test(entry.id) &&
    typeof entry.title === "string" &&
    Array.isArray(entry.keywords) &&
    entry.keywords.every((item) => typeof item === "string") &&
    typeof entry.mime === "string" &&
    typeof entry.file === "string" &&
    typeof entry.thumb === "string" &&
    typeof entry.hot === "boolean"
  );
}

/** 读取图库；目录或索引不存在 / 损坏时返回 null（搜索退回纯在线模式）。 */
export function loadStickerLibrary(dir: string): StickerLibrary | null {
  const resolved = path.resolve(dir);
  const indexPath = path.join(resolved, "library.json");
  if (!existsSync(indexPath)) return null;
  try {
    // fingerprint 用原始文本算（而不是序列化后的对象），这样重新生成图库时哪怕
    // 顺序/格式变了，客户端也能可靠地感知到索引变了。
    const raw = readFileSync(indexPath, "utf8");
    const parsed = JSON.parse(raw) as {
      entries?: unknown;
    };
    const entries = (Array.isArray(parsed.entries) ? parsed.entries : [])
      .filter(isEntry)
      .map((entry) => ({
        ...entry,
        keywords: entry.keywords.map((keyword) => keyword.trim()).filter(Boolean),
        rank: Number.isFinite(entry.rank) ? Number(entry.rank) : 99,
        width: Number(entry.width) || 0,
        height: Number(entry.height) || 0,
      }));
    if (entries.length === 0) return null;
    return {
      dir: resolved,
      entries,
      byId: new Map(entries.map((entry) => [entry.id, entry])),
      fingerprint: createHash("sha1").update(raw).digest("hex"),
    };
  } catch (error) {
    console.error("sticker library load failed", error);
    return null;
  }
}

export function libraryEntryPath(
  library: StickerLibrary,
  entry: StickerLibraryEntry,
  kind: "full" | "thumb",
): string {
  const relative = kind === "full" ? entry.file : entry.thumb;
  const resolved = path.resolve(library.dir, relative);
  // 索引被手改过也不能越出图库目录。
  if (!resolved.startsWith(library.dir + path.sep)) {
    throw new Error("sticker library path escapes library dir");
  }
  return resolved;
}

/** 图库索引的公开快照，供 `GET /api/sticker-library` 下发。 */
export function stickerLibraryIndex(library: StickerLibrary): StickerLibraryIndex {
  return {
    fingerprint: library.fingerprint,
    entries: library.entries.map((entry) => ({
      id: entry.id,
      title: entry.title,
      keywords: entry.keywords,
      hot: entry.hot,
      rank: entry.rank,
      width: entry.width,
      height: entry.height,
    })),
  };
}

/**
 * 图库检索：
 *  - 「热梗 / 热门 / 热搜 / 梗图」→ 返回编辑挑过的热门条目；
 *  - 其它关键词按「词条精确命中 > 别名精确命中 > 包含关系」打分。
 *
 * 打分实现在 shared/，与浏览器本地快路径共用；这里只做一层带图库类型的封装，
 * 保持原有导出 API 不变。
 */
export function searchStickerLibraryDetailed(
  library: StickerLibrary,
  query: string,
  limit = 24,
): { entries: StickerLibraryEntry[]; exact: boolean } {
  return scoreStickerLibraryEntries(library.entries, query, limit);
}

export function searchStickerLibrary(
  library: StickerLibrary,
  query: string,
  limit = 24,
): StickerLibraryEntry[] {
  return searchStickerLibraryDetailed(library, query, limit).entries;
}
