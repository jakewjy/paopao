import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createMoment, getMusicSong, openDb } from "../src/db.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";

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
        name: `测试 ${phone.slice(-4)}`,
        password: TEST_PASSWORD,
      }),
    });
    assert.equal(registered.status, 200);
    return registered.json() as Promise<{ token: string; user: any }>;
  }
  if (response.status === 403) {
    const passwordLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password: TEST_PASSWORD }),
    });
    assert.equal(passwordLogin.status, 200);
    return passwordLogin.json() as Promise<{ token: string; user: any }>;
  }
  assert.equal(response.status, 200);
  return response.json() as Promise<{ token: string; user: any }>;
}

async function get(token: string, pathname: string): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

async function post(
  token: string,
  pathname: string,
  body: unknown,
): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return response.json();
}

async function postRaw(
  token: string,
  pathname: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function waitFor(ws: WebSocket, type: string, timeout = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      reject(new Error(`timeout waiting for ${type}`));
    }, timeout);
    const handler = (raw: WebSocket.RawData) => {
      const event = JSON.parse(raw.toString());
      if (event.type === type) {
        clearTimeout(timer);
        ws.off("message", handler);
        resolve(event);
      }
    };
    ws.on("message", handler);
  });
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-music-test-"));
  app = createApp({ dbPath: path.join(tmp, "test.db") });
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

// ---------- 曲库 ----------

test("曲库搜索：种子曲目、元数据字段、演示音源", async () => {
  const lin = await login("13800000001");
  const data = await get(lin.token, "/api/music/songs");
  assert.ok(Array.isArray(data.songs), "songs should be an array");
  assert.ok(data.songs.length >= 80, `expected seeded catalog, got ${data.songs.length}`);
  const demoCount = data.songs.filter((song: any) => song.source === "demo").length;
  assert.ok(demoCount >= 3, `expected three demo tracks, got ${demoCount}`);

  const qingtian = data.songs.find((song: any) => song.id === "song_qq_qingtian");
  assert.ok(qingtian, "catalog should include 晴天");
  assert.equal(qingtian.title, "晴天");
  assert.equal(qingtian.artist, "周杰伦");
  assert.equal(qingtian.source, "qq");
  assert.match(qingtian.externalUrl, /^https:\/\/y\.qq\.com\//);
  assert.ok(qingtian.coverSeed, "cover seed should be present");
  assert.ok(qingtian.durationMs > 0, "duration should be present");
  assert.equal(qingtian.qqSongId, 97773, "official QQ music song id should be exposed");
  assert.match(
    qingtian.coverImageUrl,
    /^https:\/\/y\.gtimg\.cn\/music\/photo_new\/T002R300x300M000/,
    "platform cover URL should point at the public cover CDN",
  );

  const xiaochou = data.songs.find((song: any) => song.id === "song_qq_xiaochou");
  assert.match(
    xiaochou.coverImageUrl,
    /^https:\/\/p\d\.music\.126\.net\//,
    "songs without a QQ album mid should fall back to a NetEase cover",
  );

  const demo = data.songs.find((song: any) => song.source === "demo");
  assert.ok(demo, "catalog should include a demo track");
  assert.match(demo.previewUrl, /^\/api\/music\/demo\/.+\.wav$/);
  assert.equal(demo.externalUrl, undefined, "demo track should not link to a platform");
});

test("曲库搜索：歌名 / 歌手 / 专辑匹配，空结果与 limit 上限", async () => {
  const lin = await login("13800000001");
  const byTitle = await get(lin.token, `/api/music/songs?q=${encodeURIComponent("晴天")}`);
  assert.deepEqual(byTitle.songs.map((song: any) => song.id), ["song_qq_qingtian"]);

  const byArtist = await get(lin.token, `/api/music/songs?q=${encodeURIComponent("周杰伦")}`);
  assert.ok(byArtist.songs.some((song: any) => song.id === "song_qq_qingtian"));

  const byAlbum = await get(lin.token, `/api/music/songs?q=${encodeURIComponent("叶惠美")}`);
  assert.ok(byAlbum.songs.some((song: any) => song.id === "song_qq_qingtian"));

  const none = await get(lin.token, `/api/music/songs?q=${encodeURIComponent("不存在的一首歌")}`);
  assert.deepEqual(none.songs, []);

  // % / _ 按普通字符处理，不能变成“匹配全部”。
  const wildcard = await get(lin.token, `/api/music/songs?q=${encodeURIComponent("%")}`);
  assert.deepEqual(wildcard.songs, []);

  const limited = await get(lin.token, "/api/music/songs?limit=2");
  assert.equal(limited.songs.length, 2);
});

// ---------- 发布与读取 ----------

test("发布音乐动态：服务端做曲库快照，信息流能读回", async () => {
  const lin = await login("13800000001");
  const response = await postRaw(lin.token, "/api/moments", {
    content: "循环了一路。",
    musicSongId: "song_qq_qingtian",
  });
  assert.equal(response.status, 200);
  const { moment } = (await response.json()) as any;
  assert.equal(moment.music.id, "song_qq_qingtian");
  assert.equal(moment.music.title, "晴天");
  assert.equal(moment.music.artist, "周杰伦");
  assert.equal(moment.music.album, "叶惠美");
  assert.equal(moment.music.source, "qq");
  assert.match(moment.music.externalUrl, /^https:\/\/y\.qq\.com\//);
  assert.equal(moment.music.qqSongId, 97773, "snapshot should keep the official song id");
  assert.match(moment.music.coverImageUrl, /gtimg\.cn\/music\/photo_new/, "snapshot should keep the platform cover URL");
  assert.equal(moment.media.length, 0);
  assert.equal(moment.link, undefined);
  assert.equal(moment.status, "published");

  const feed = await get(lin.token, "/api/moments");
  const found = feed.moments.find((item: any) => item.id === moment.id);
  assert.ok(found, "published music moment should be in the feed");
  assert.equal(found.music.title, "晴天");

  const detail = await get(lin.token, `/api/moments/${moment.id}`);
  assert.equal(detail.moment.music.id, "song_qq_qingtian");
});

test("只有音乐、没有文字也可以发布；演示音源带 previewUrl", async () => {
  const lin = await login("13800000001");
  const response = await postRaw(lin.token, "/api/moments", {
    content: "",
    musicSongId: "song_demo_summer",
  });
  assert.equal(response.status, 200);
  const { moment } = (await response.json()) as any;
  assert.equal(moment.content, "");
  assert.equal(moment.music.source, "demo");
  assert.equal(moment.music.previewUrl, "/api/music/demo/summer.wav");
  assert.equal(moment.music.externalUrl, undefined);
});

test("无效 / 冲突的音乐参数会被拒绝", async () => {
  const lin = await login("13800000001");

  const unknown = await postRaw(lin.token, "/api/moments", {
    content: "这首歌不在曲库",
    musicSongId: "song_not_exists",
  });
  assert.equal(unknown.status, 400);
  assert.match(((await unknown.json()) as any).error, /不在曲库/);

  const withImage = await postRaw(lin.token, "/api/moments", {
    content: "音乐和图片不能一起发",
    musicSongId: "song_qq_qingtian",
    mediaIds: ["mimg_fake"],
  });
  assert.equal(withImage.status, 400);
  assert.match(((await withImage.json()) as any).error, /不能和图片/);

  // 链接卡片 + 音乐：直接走 db 层校验，避免测试依赖外网抓取。
  assert.throws(
    () =>
      createMoment(app.db, lin.user.id, {
        content: "音乐和链接不能一起发",
        musicSongId: "song_qq_qingtian",
        link: {
          url: "https://example.com/article",
          title: "示例文章",
          site: "example.com",
        },
      }),
    /音乐卡片不能和图片、视频、链接同时发布/,
  );

  const empty = await postRaw(lin.token, "/api/moments", { content: "" });
  assert.equal(empty.status, 400);
  assert.match(((await empty.json()) as any).error, /一首歌/);
});

test("音乐卡片实时广播给作者", async () => {
  const lin = await login("13800000001");
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?token=${lin.token}`);
  await waitFor(ws, "ready");
  try {
    const createdPromise = waitFor(ws, "moment:new");
    const response = await postRaw(lin.token, "/api/moments", {
      content: "耳机里是这首。",
      musicSongId: "song_ne_foam",
    });
    assert.equal(response.status, 200);
    const { moment } = (await response.json()) as any;
    const event = await createdPromise;
    assert.equal(event.moment.id, moment.id);
    assert.equal(event.moment.music.title, "泡沫");
  } finally {
    ws.close();
  }
});

test("公开到广场的音乐动态，陌生人也能看到完整卡片", async () => {
  const a = await login("13700001001");
  const b = await login("13700001002");
  const response = await postRaw(a.token, "/api/moments", {
    content: "广场里也能听到。",
    musicSongId: "song_demo_night",
    isPublic: true,
  });
  assert.equal(response.status, 200);
  const { moment } = (await response.json()) as any;

  const square = await get(b.token, "/api/moments?scope=all");
  const found = square.moments.find((item: any) => item.id === moment.id);
  assert.ok(found, "public music moment should appear in the square");
  assert.equal(found.music.title, "晚风信号（演示音源）");
  assert.equal(found.author.id, a.user.id);
});

test("删除音乐动态后不再出现在信息流", async () => {
  const chen = await login("13800000003");
  const response = await postRaw(chen.token, "/api/moments", {
    content: "这条待会儿删掉。",
    musicSongId: "song_qq_chengdu",
  });
  assert.equal(response.status, 200);
  const { moment } = (await response.json()) as any;

  const deleted = await fetch(`${base}/api/moments/${moment.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${chen.token}` },
  });
  assert.equal(deleted.status, 200);

  const feed = await get(chen.token, "/api/moments?scope=all");
  assert.equal(
    feed.moments.some((item: any) => item.id === moment.id),
    false,
  );
});

// ---------- 演示音源 ----------

test("演示音源：无需登录、WAV 魔数、HEAD、Range", async () => {
  const response = await fetch(`${base}/api/music/demo/summer.wav`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /audio\/wav/);
  assert.equal(response.headers.get("cache-control"), "public, max-age=86400");
  const buffer = Buffer.from(await response.arrayBuffer());
  assert.ok(buffer.length > 100_000, `demo wav too small: ${buffer.length}`);
  assert.equal(buffer.subarray(0, 4).toString("latin1"), "RIFF");
  assert.equal(buffer.subarray(8, 12).toString("latin1"), "WAVE");

  const head = await fetch(`${base}/api/music/demo/night.wav`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.ok(Number(head.headers.get("content-length")) > 100_000);

  const ranged = await fetch(`${base}/api/music/demo/summer.wav`, {
    headers: { Range: "bytes=0-99" },
  });
  assert.equal(ranged.status, 206);
  assert.equal(Number(ranged.headers.get("content-length")), 100);
  assert.match(ranged.headers.get("content-range") ?? "", /^bytes 0-99\//);
  assert.equal((await ranged.arrayBuffer()).byteLength, 100);

  // 只开放两个固定变体，其他路径仍然需要登录。
  const other = await fetch(`${base}/api/music/demo/other.wav`);
  assert.equal(other.status, 401);
});

// ---------- 正版封面（授权后导入） ----------

const TEST_COVER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

test("正版封面：自托管可读、发布进入快照、重启不会被曲库种子覆盖", async () => {
  const lin = await login("13800000001");
  const coverDir = path.join(tmp, "media", "music-covers");
  mkdirSync(coverDir, { recursive: true });
  const coverFile = path.join(coverDir, "song_qq_qingtian.png");
  writeFileSync(coverFile, TEST_COVER_PNG);
  app.db
    .prepare("UPDATE music_songs SET cover_url = ?, cover_credit = ? WHERE id = ?")
    .run("/api/music/cover/song_qq_qingtian.png", "测试授权 · 授权方", "song_qq_qingtian");

  // 公开读取（<img> 带不了 token）
  const image = await fetch(`${base}/api/music/cover/song_qq_qingtian.png`);
  assert.equal(image.status, 200);
  assert.match(image.headers.get("content-type") ?? "", /image\/png/);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), TEST_COVER_PNG);

  const missing = await fetch(`${base}/api/music/cover/song_qq_missing.png`);
  assert.equal(missing.status, 404);

  // 只允许白名单文件名：路径穿越 / 非图片扩展名都落到需要登录的分支。
  const traversal = await fetch(
    `${base}/api/music/cover/${encodeURIComponent("../test.db")}`,
  );
  assert.notEqual(traversal.status, 200);
  const gif = await fetch(`${base}/api/music/cover/song.gif`);
  assert.notEqual(gif.status, 200);

  // 发布时的快照带上正版封面与授权说明
  const response = await postRaw(lin.token, "/api/moments", {
    content: "正版封面测试",
    musicSongId: "song_qq_qingtian",
  });
  assert.equal(response.status, 200);
  const { moment } = (await response.json()) as any;
  assert.equal(moment.music.coverUrl, "/api/music/cover/song_qq_qingtian.png");
  assert.equal(moment.music.coverCredit, "测试授权 · 授权方");

  // 重启（重新 openDb）时曲库种子只更新元数据，不能覆盖运营导入的封面
  const reopened = openDb(path.join(tmp, "test.db"));
  try {
    const song = getMusicSong(reopened, "song_qq_qingtian");
    assert.equal(song?.coverUrl, "/api/music/cover/song_qq_qingtian.png");
    assert.equal(song?.coverCredit, "测试授权 · 授权方");
  } finally {
    reopened.close();
  }

  // 清理，避免影响其他用例
  app.db
    .prepare("UPDATE music_songs SET cover_url = NULL, cover_credit = NULL WHERE id = ?")
    .run("song_qq_qingtian");
  rmSync(coverFile, { force: true });
});
