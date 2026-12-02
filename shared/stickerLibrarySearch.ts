/**
 * 本地「热梗精选图库」的检索规则与缩略图地址（服务端 / 浏览器共用）。
 *
 * 为什么放在 shared/：搜索面板的「本地图库快路径」要在浏览器里直接检索同一份图库，
 * 如果前后端各写一套打分规则，同一个关键词很可能排出不同的图。这里只放纯函数
 * （不碰 fs / fetch，服务端和打包后的前端都能直接 import）。
 *
 * 图库索引本身由服务端 `GET /api/sticker-library` 下发（条目形状即
 * `StickerLibrarySearchEntry`），客户端用 `fingerprint` 判断本地缓存是否过期。
 */

/** 图库结果的来源标记；服务端和客户端都用它区分「精选图」与「在线图」。 */
export const STICKER_LIBRARY_SOURCE = "热梗图库";

/**
 * 只出人工挑过的热门精选图、不去公开图片站碰运气的关键词。
 * 和旧实现保持同一个正则：这类词在线搜索本来就难有更好结果，跳过能省 3–10 秒。
 */
export const HOT_LIBRARY_QUERY_RE = /热梗|热门|热搜|流行|梗图/;

/** 客户端从 `/api/sticker-library` 拿到的条目（比 library.json 少本地文件路径等内部字段）。 */
export type StickerLibrarySearchEntry = {
  id: string;
  title: string;
  keywords: string[];
  hot: boolean;
  rank: number;
  width?: number;
  height?: number;
};

/**
 * 图库检索：
 *  - 「热梗 / 热门 / 热搜 / 梗图」→ 返回编辑挑过的热门条目（按 rank 升序）；
 *  - 其它关键词按「词条精确命中 > 别名精确命中 > 前缀 > 包含 > 标题包含」打分。
 *
 * `limit` 默认 24，和搜索面板一屏的格子数一致。纯函数：不修改入参、没有 IO，
 * 服务端和浏览器算出的结果完全一致。
 */
export function scoreStickerLibraryEntries<T extends StickerLibrarySearchEntry>(
  entries: readonly T[],
  query: string,
  limit = 24,
): { entries: T[]; exact: boolean } {
  const q = query.trim().toLowerCase();
  if (!q) return { entries: [], exact: false };
  if (HOT_LIBRARY_QUERY_RE.test(q)) {
    return {
      // filter 返回新数组，排序不会动到调用方传进来的图库条目顺序。
      entries: entries
        .filter((entry) => entry.hot)
        .sort((a, b) => a.rank - b.rank)
        .slice(0, limit),
      exact: false,
    };
  }
  const scored: Array<{ entry: T; score: number }> = [];
  let exact = false;
  for (const entry of entries) {
    let best = 0;
    const keywords = entry.keywords.map((keyword) => keyword.toLowerCase());
    if (keywords[0] === q) best = 100;
    else if (keywords.includes(q)) best = 90;
    else if (keywords.some((keyword) => keyword.startsWith(q)) && q.length >= 2) best = 70;
    else if (keywords.some((keyword) => q.includes(keyword) && keyword.length >= 2)) best = 60;
    else if (entry.title.toLowerCase().includes(q)) best = 40;
    // 词条或别名精确命中时，客户端/服务端都可以直接出精选图，不再等在线搜索。
    if (best === 100 || best === 90) exact = true;
    if (best > 0) scored.push({ entry, score: best });
  }
  return {
    entries: scored
      .sort((a, b) => b.score - a.score || a.entry.rank - b.entry.rank)
      .slice(0, limit)
      .map((item) => item.entry),
    exact,
  };
}

/**
 * 缩略图地址。带 `.jpg` 后缀不是装饰：Cloudflare 免费版只按「静态扩展名」缓存，
 * 没有扩展名的 URL 永远被当成动态内容、每次都回源隧道（单张 1.5–6s，一屏 24 张
 * 就是用户看到的 10–30 秒卡顿）；带上后缀后边缘缓存一次，所有用户直接命中。
 */
export function stickerLibraryThumbUrl(id: string): string {
  return `/api/sticker-search/thumb/${encodeURIComponent(id)}.jpg`;
}
