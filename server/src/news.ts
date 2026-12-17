/**
 * 新闻推送：免费 RSS 抓取 + 30 分钟内存缓存。
 * 桌宠调 /api/news 拿到 3-5 条热点，自己用角色语气播报。
 *
 * 设计原则：
 *   - 不依赖付费 API，任何部署都能开箱即用
 *   - 多重 RSS 源做故障转移（一个挂了换下一个）
 *   - 内存缓存 30 分钟，避免每次前端调都去抓
 */

const CACHE_MS = 30 * 60 * 1000; // 30 分钟

interface NewsItem {
  title: string;
  url: string;
  source: string;
}

interface Cached {
  items: NewsItem[];
  at: number;
}

let cache: Cached | null = null;

// 可用的 RSS 源列表，按优先级尝试
// （中文热点 + 科技/财经混合，保证桌宠说话时不会太单一）
const RSS_SOURCES: { url: string; source: string }[] = [
  { url: "https://36kr.com/feed", source: "36氪" },
  { url: "https://www.thepaper.cn/rss_newsDetail_25951", source: "澎湃" },
  { url: "https://www.ithome.com/rss/", source: "IT之家" },
  { url: "https://www.zhihu.com/rss/hot", source: "知乎热榜" },
];

// ---- 极简 XML→文本：用正则抠 <title> 和 <link> ----
// （RSS 结构很固定，不用拉 xml2js 这种重依赖）
function parseRss(xml: string, source: string): NewsItem[] {
  const items: NewsItem[] = [];
  // 找 <item>...</item> 块
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null && items.length < 8) {
    const block = m[1];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const title = (titleMatch?.[1] || "").trim();
    let url = (linkMatch?.[1] || "").trim();
    // 去掉 <![CDATA[...]]> 包装
    const cd = title.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
    const clean = cd ? cd[1].trim() : title;
    if (!clean || clean.length < 2) continue;
    // 清理 HTML 实体
    const finalTitle = clean
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/<[^>]+>/g, "")
      .slice(0, 60);
    if (finalTitle) items.push({ title: finalTitle, url, source });
  }
  return items;
}

async function fetchOne(source: { url: string; source: string }): Promise<NewsItem[]> {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(source.url, {
      headers: { "User-Agent": "paopao-pet/1.0 (+https://paopao0515.com/)" },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = parseRss(xml, source.source);
    return items.length >= 3 ? items : [];
  } catch {
    return [];
  } finally {
    clearTimeout(to);
  }
}

/** 主入口：返回最多 5 条热点新闻，自带缓存 */
export async function getHotNews(): Promise<{
  ok: boolean;
  items: NewsItem[];
  cached: boolean;
  note?: string;
}> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) {
    return { ok: true, items: cache.items, cached: true };
  }

  // 并行抓所有源，取第一个返回≥3条的
  const results = await Promise.all(RSS_SOURCES.map((s) => fetchOne(s)));
  let items: NewsItem[] = [];
  for (const r of results) {
    if (r.length >= 3) {
      items = r;
      break;
    }
  }

  if (items.length === 0) {
    // 全都挂了 —— 如果之前有缓存，降级返回旧的
    if (cache) {
      return { ok: false, items: cache.items, cached: true, note: "新闻源暂时不可用，返回旧数据" };
    }
    return {
      ok: false,
      items: [],
      cached: false,
      note: "新闻源全部不可用，请稍后再试",
    };
  }

  const picked = items.slice(0, 5);
  cache = { items: picked, at: now };
  return { ok: true, items: picked, cached: false };
}
