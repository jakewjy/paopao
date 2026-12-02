/**
 * 热梗精选图库 + 网络表情搜索的回归测试。
 *
 * 覆盖：图库检索（热搜词 / 精确词 / 别名）、缩略图路由、导入成自定义表情、
 * 图库缺失条目的 404、敏感词拦截。用临时图库目录注入 createStickerSearch，
 * 不依赖外网。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import { createStickerSearch } from "../src/stickerSearch.ts";
import type { StickerLibraryEntry } from "../src/stickerLibrary.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);
const TEST_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

const KEYWORDS = [
  { keyword: "哭哭马", aliases: ["哭", "难过"] },
  { keyword: "丝瓜汤", aliases: ["家里", "关心"] },
  { keyword: "吗喽", aliases: ["猴", "我"] },
  { keyword: "猫猫", aliases: ["猫", "猫咪"] },
  { keyword: "熊猫头", aliases: ["熊猫"] },
  { keyword: "无语", aliases: ["汗", "沉默"] },
];

function buildLibrary(dir: string): void {
  mkdirSync(path.join(dir, "full"), { recursive: true });
  mkdirSync(path.join(dir, "thumb"), { recursive: true });
  const entries: StickerLibraryEntry[] = [];
  let index = 0;
  for (const { keyword, aliases } of KEYWORDS) {
    for (const rank of [1, 2]) {
      index += 1;
      const id = `lk_${String(index).padStart(12, "0")}`;
      writeFileSync(path.join(dir, "full", `${id}.png`), TEST_PNG);
      writeFileSync(path.join(dir, "thumb", `${id}.jpg`), TEST_JPEG);
      entries.push({
        id,
        title: `${keyword}表情`,
        keywords: [keyword, ...aliases],
        source: "热梗图库",
        sourceUrl: `https://example.com/${id}.png`,
        mime: "image/png",
        width: 1,
        height: 1,
        file: `full/${id}.png`,
        thumb: `thumb/${id}.jpg`,
        // 前 4 个关键词进「热门」；后 2 个关键词只做精确匹配。
        hot: index <= 8,
        rank,
      });
    }
  }
  writeFileSync(
    path.join(dir, "library.json"),
    JSON.stringify({ version: 1, entries }),
  );
}

async function login(phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (response.status === 404) {
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone,
        password: TEST_PASSWORD,
        name: `图库测试${phone.slice(-2)}`,
      }),
    });
    assert.equal(registered.status, 200);
    return registered.json() as Promise<{ token: string; user: any }>;
  }
  return response.json() as Promise<{ token: string; user: any }>;
}

async function search(token: string, query: string): Promise<any> {
  const response = await fetch(
    `${base}/api/sticker-search?q=${encodeURIComponent(query)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.json();
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-sticker-library-"));
  const libraryDir = path.join(tmp, "library");
  buildLibrary(libraryDir);
  app = createApp({
    dbPath: path.join(tmp, "test.db"),
    stickerSearch: createStickerSearch({ libraryDir }),
  });
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", resolve),
  );
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("hot query returns curated library entries first", async () => {
  const { token } = await login("13930000001");

  const response = await fetch(
    `${base}/api/sticker-search?q=${encodeURIComponent("热梗")}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  assert.equal(response.status, 200);
  // 搜索结果只对当前用户有意义，不能让 CDN 缓存；但浏览器可以短缓存，重开面板免隧道。
  assert.equal(
    response.headers.get("cache-control"),
    "private, max-age=60",
  );
  const hot = (await response.json()) as any;
  assert.equal(hot.results.length, 8, "「热梗」应返回 8 张热门精选");
  assert.equal(hot.results[0].source, "热梗图库");
  // 缩略图 URL 必须带 .jpg，否则 Cloudflare 免费版不会按静态扩展名缓存。
  assert.match(hot.results[0].thumbUrl, /^\/api\/sticker-search\/thumb\/lk_[^/]+\.jpg$/);

  const empty = await fetch(`${base}/api/sticker-search?q=`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(empty.status, 400);

  const blocked = await fetch(
    `${base}/api/sticker-search?q=${encodeURIComponent("色情")}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  assert.equal(blocked.status, 400);
});

test("keyword and alias matching share the library", async () => {
  const { token } = await login("13930000002");

  const exact = await search(token, "哭哭马");
  assert.equal(exact.results.length, 2);
  assert.equal(exact.results[0].title, "哭哭马表情");

  const alias = await search(token, "猫咪");
  assert.equal(alias.results.length, 2);
  assert.equal(alias.results[0].title, "猫猫表情");

  const classic = await search(token, "熊猫头");
  assert.equal(classic.results.length, 2);
});

test("library index endpoint supports fingerprint-based client caching", async () => {
  // 图库索引和其它 /api/ 接口一样要求登录；`<img>` 才走免鉴权的缩略图路由。
  const unauthorized = await fetch(`${base}/api/sticker-library`);
  assert.equal(unauthorized.status, 401);

  const { token } = await login("13930000005");
  const headers = { Authorization: `Bearer ${token}` };

  const firstResponse = await fetch(`${base}/api/sticker-library`, { headers });
  assert.equal(firstResponse.status, 200);
  const first = (await firstResponse.json()) as any;
  assert.match(
    first.fingerprint,
    /^[a-f0-9]{40}$/,
    "fingerprint 应是 library.json 原始内容的 sha1",
  );
  assert.equal(first.changed, true);
  assert.equal(first.entries.length, 12);
  const entry = first.entries[0];
  assert.match(entry.id, /^lk_/);
  assert.equal(typeof entry.title, "string");
  assert.ok(Array.isArray(entry.keywords));
  assert.equal(typeof entry.hot, "boolean");
  assert.equal(typeof entry.rank, "number");
  assert.equal(typeof entry.width, "number");
  assert.equal(typeof entry.height, "number");
  // 只下发客户端检索需要的字段，不能泄漏本地文件路径 / 抓取来源。
  assert.equal("file" in entry, false);
  assert.equal("thumb" in entry, false);
  assert.equal("sourceUrl" in entry, false);

  // 客户端带来的 fingerprint 相同：只回 changed:false，不重复下发索引。
  const unchangedResponse = await fetch(
    `${base}/api/sticker-library?since=${first.fingerprint}`,
    { headers },
  );
  assert.equal(unchangedResponse.status, 200);
  const unchanged = (await unchangedResponse.json()) as any;
  assert.deepEqual(unchanged, {
    fingerprint: first.fingerprint,
    changed: false,
  });

  // fingerprint 对不上（图库重新生成过）：重新下发全量索引。
  const staleResponse = await fetch(`${base}/api/sticker-library?since=deadbeef`, {
    headers,
  });
  assert.equal(staleResponse.status, 200);
  const stale = (await staleResponse.json()) as any;
  assert.equal(stale.changed, true);
  assert.equal(stale.entries.length, 12);
});

test("library thumbnails are served and importable", async () => {
  const { token } = await login("13930000003");

  const found = await search(token, "丝瓜汤");
  const hit = found.results[0];
  assert.equal(hit.source, "热梗图库");
  assert.match(hit.thumbUrl, /\.jpg$/);

  const thumb = await fetch(`${base}${hit.thumbUrl}`);
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get("content-type"), "image/jpeg");
  // 图库缩略图内容稳定：长缓存 + immutable，CF 边缘一次回源后长期命中。
  assert.equal(
    thumb.headers.get("cache-control"),
    "public, max-age=604800, immutable",
  );
  assert.ok((await thumb.arrayBuffer()).byteLength > 0);

  // 旧的无后缀 URL（老客户端/已打开的页面）继续可用，只是 CF 不会按扩展名缓存。
  const legacyThumb = await fetch(`${base}${hit.thumbUrl.replace(/\.jpg$/, "")}`);
  assert.equal(legacyThumb.status, 200);
  assert.equal(legacyThumb.headers.get("content-type"), "image/jpeg");
  assert.ok((await legacyThumb.arrayBuffer()).byteLength > 0);

  const imported = await fetch(`${base}/api/sticker-search/import`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ id: hit.id }),
  });
  assert.equal(imported.status, 200);
  const sticker = ((await imported.json()) as any).sticker;
  assert.equal(sticker.name, "丝瓜汤表情");

  const stickerFile = await fetch(`${base}${sticker.url}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(stickerFile.status, 200);
  assert.equal(stickerFile.headers.get("content-type"), "image/png");

  const list = await fetch(`${base}/api/stickers`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const stickers = ((await list.json()) as any).stickers;
  assert.equal(stickers.length, 1);
  assert.equal(stickers[0].id, sticker.id);

  const missing = await fetch(`${base}/api/sticker-search/import`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ id: "lk_ffffffffffff" }),
  });
  assert.equal(missing.status, 404);
});

test("library ids cannot escape the library directory", async () => {
  const { token } = await login("13930000004");
  // 图库里不存在的 id 不能读文件，也不能在导入时越权。
  const thumb = await fetch(
    `${base}/api/sticker-search/thumb/${encodeURIComponent("../library.json")}`,
  );
  assert.equal(thumb.status, 404);
});
