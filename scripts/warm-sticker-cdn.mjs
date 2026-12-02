/**
 * 预热表情搜索缩略图的 Cloudflare 边缘缓存。
 *
 * 为什么需要它：公网实例在「中国家庭宽带 → Cloudflare LAX 隧道 → 本机」这条链路上，
 * 单次请求 1.5–6s。表情搜索一次要 24 张缩略图，如果每张都回源，就是用户看到的
 * 10–30s 卡顿。缩略图 URL 带 .jpg 后缀 + `Cache-Control: public, max-age=604800`，
 * Cloudflare 免费版会按扩展名把它们缓存在边缘：只要有人先回源取过一次，之后所有
 * 用户都命中边缘，不再走隧道。
 *
 * 这个脚本在部署后用公网地址把整个热梗图库（默认 136 张）各请求一遍，把边缘缓存
 * 「焐热」；也顺便输出 cf-cache-status 分布，用来确认边缘缓存真的生效。
 *
 * 用法：
 *   node scripts/warm-sticker-cdn.mjs                     # 默认 https://paopao0515.com
 *   node scripts/warm-sticker-cdn.mjs --base https://example.com --concurrency 6
 *   node scripts/warm-sticker-cdn.mjs --hot-only          # 只预热「热梗」默认视图用到的 24 张
 *   node scripts/warm-sticker-cdn.mjs --limit 8           # 调试：只跑前 8 张
 *
 * 退出码：图库不存在/读不到 → 1；其余情况（哪怕部分失败）→ 0，避免把部署流程搞挂。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const hasFlag = (name) => args.includes(`--${name}`);

const base = (getArg("base", process.env.STICKER_CDN_BASE ?? "https://paopao0515.com")).replace(/\/+$/, "");
const concurrency = Math.max(1, Math.min(12, Number(getArg("concurrency", 4)) || 4));
const limit = Number(getArg("limit", 0)) || 0;
const hotOnly = hasFlag("hot-only");
const timeoutMs = Number(getArg("timeout", 30000)) || 30000;
const retries = Number(getArg("retries", 1)) || 0;

const libraryDir =
  process.env.STICKER_LIBRARY_DIR ?? path.join(process.cwd(), ".data", "sticker-search-library");
const indexPath = path.join(libraryDir, "library.json");

if (!existsSync(indexPath)) {
  console.error(`✗ 找不到图库索引：${indexPath}`);
  process.exit(1);
}

let entries;
try {
  const parsed = JSON.parse(readFileSync(indexPath, "utf8"));
  entries = Array.isArray(parsed.entries) ? parsed.entries : [];
} catch (error) {
  console.error(`✗ 图库索引解析失败：${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

const ids = entries
  .filter((entry) => entry && typeof entry.id === "string")
  .filter((entry) => (hotOnly ? entry.hot === true : true))
  .map((entry) => entry.id);
const targets = limit > 0 ? ids.slice(0, limit) : ids;
if (targets.length === 0) {
  console.error(`✗ 图库里没有可预热的条目（hotOnly=${hotOnly}）`);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function warmOne(id) {
  const url = `${base}/api/sticker-search/thumb/${encodeURIComponent(id)}.jpg`;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const startedAt = Date.now();
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8" },
      });
      const status = response.status;
      await response.arrayBuffer().catch(() => undefined);
      if (status === 200) {
        return {
          ok: true,
          status,
          cacheStatus: response.headers.get("cf-cache-status") ?? "-",
          age: response.headers.get("age") ?? "-",
          ms: Date.now() - startedAt,
        };
      }
      if (attempt === retries) {
        return { ok: false, status, cacheStatus: "-", ms: Date.now() - startedAt };
      }
    } catch (error) {
      if (attempt === retries) {
        return {
          ok: false,
          status: 0,
          cacheStatus: "-",
          ms: Date.now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
    await sleep(400 * (attempt + 1));
  }
  return { ok: false, status: 0, cacheStatus: "-", ms: 0 };
}

const startedAt = Date.now();
const cacheStats = new Map();
let cursor = 0;
let done = 0;
let failed = 0;

console.log(
  `预热表情缩略图边缘缓存：${targets.length} 张 · ${base} · 并发 ${concurrency}` +
    (hotOnly ? " · 仅热梗默认视图" : ""),
);

const worker = async () => {
  while (cursor < targets.length) {
    const index = cursor;
    cursor += 1;
    const id = targets[index];
    const result = await warmOne(id);
    done += 1;
    if (result.ok) {
      const key = `${result.cacheStatus}${result.age !== "-" ? ` age=${result.age}` : ""}`;
      cacheStats.set(key, (cacheStats.get(key) ?? 0) + 1);
    } else {
      failed += 1;
      if (failed <= 10) {
        console.warn(
          `  ✗ ${id} status=${result.status}${result.error ? ` ${result.error}` : ""}`,
        );
      }
    }
    if (done % 24 === 0 || done === targets.length) {
      process.stdout.write(`\r  进度 ${done}/${targets.length} · 失败 ${failed}`);
    }
  }
};

await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));
process.stdout.write("\n");

const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
const summary = [...cacheStats.entries()]
  .sort((a, b) => b[1] - a[1])
  .map(([key, count]) => `${key}:${count}`)
  .join(" · ");
const hit = [...cacheStats.entries()]
  .filter(([key]) => key.startsWith("HIT"))
  .reduce((sum, [, count]) => sum + count, 0);
console.log(`完成：成功 ${targets.length - failed} / 失败 ${failed} · 用时 ${seconds}s`);
console.log(`cf-cache-status 分布：${summary || "（无成功请求）"}`);
if (targets.length - failed > 0 && hit < targets.length - failed) {
  console.log(
    `提示：本次有 ${targets.length - failed - hit} 张是回源（MISS/EXPIRED/DYNAMIC）。` +
      `再跑一次同一命令，正常应看到更多 HIT；若仍全不是 HIT，说明边缘缓存规则没生效（检查响应头 Cache-Control 与 URL 后缀）。`,
  );
}

// 输出机器可读的一行，方便部署脚本/巡检收集。
console.log(
  `WARM_RESULT ${JSON.stringify({
    base,
    total: targets.length,
    ok: targets.length - failed,
    failed,
    hit,
    seconds: Number(seconds),
    cacheStats: Object.fromEntries(cacheStats),
  })}`,
);
