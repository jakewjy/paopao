#!/usr/bin/env node
/**
 * 导入正版专辑封面。
 *
 * 合规前提：只导入你有权使用的封面（版权方提供的授权包、自有封面、CC 授权曲目）。
 * 脚本不下载 QQ 音乐 / 网易云音乐上的封面——那是盗链，不是「正版」。
 *
 * 用法：
 *   node scripts/import-music-cover.mjs --list
 *   node scripts/import-music-cover.mjs --song song_qq_qingtian --file ~/covers/qingtian.jpg --credit "封面授权：XX 音乐"
 *   node scripts/import-music-cover.mjs --song song_qq_qingtian --url https://cdn.example.com/qingtian.jpg --credit "授权 CDN：XX 音乐"
 *   node scripts/import-music-cover.mjs --dir ./covers --credit "授权方：XX 音乐"   # 文件名 <songId>.jpg
 *   node scripts/import-music-cover.mjs --song song_qq_qingtian --remove
 *
 * 说明：
 * - 本地文件会被复制到 <数据库目录>/media/music-covers/，由 /api/music/cover/<file> 提供；
 * - 封面只影响**之后发布**的动态（历史动态是发布时快照，和链接卡片一致）；
 * - 曲库种子每次启动都会更新元数据，但不会覆盖 cover_url / cover_credit。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { getMusicSong, openDb } from "../server/src/db.ts";

const MAX_BYTES = 3 * 1024 * 1024;
const EXT_MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

function fail(message) {
  console.error(`✗ ${message}`);
  process.exitCode = 1;
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      fail(`看不懂的参数：${token}`);
      continue;
    }
    const key = token.slice(2);
    if (key === "list" || key === "remove" || key === "help") {
      options[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      fail(`--${key} 需要一个值`);
      continue;
    }
    options[key] = value;
    index += 1;
  }
  return options;
}

function imageExt(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return Object.prototype.hasOwnProperty.call(EXT_MIME, ext) ? ext : null;
}

/** 不信任扩展名：读文件头确认是 JPEG / PNG / WebP。 */
function detectImageExt(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpg";
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "png";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("latin1", 0, 4) === "RIFF" &&
    buffer.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

function setCover(db, songId, coverUrl, credit) {
  const song = getMusicSong(db, songId);
  if (!song) {
    fail(`曲库里没有这首歌：${songId}（先 --list 看看 id）`);
    return false;
  }
  db.prepare(
    "UPDATE music_songs SET cover_url = ?, cover_credit = ? WHERE id = ?",
  ).run(coverUrl, credit ?? null, songId);
  return true;
}

function importFile(db, coverDir, songId, filePath, credit) {
  if (!existsSync(filePath)) {
    fail(`文件不存在：${filePath}`);
    return false;
  }
  const stat = statSync(filePath);
  if (!stat.isFile()) {
    fail(`不是文件：${filePath}`);
    return false;
  }
  if (stat.size > MAX_BYTES) {
    fail(`${filePath} 超过 3MB，先压一下再用`);
    return false;
  }
  const ext = imageExt(filePath);
  if (!ext) {
    fail(`${filePath} 不是 jpg/jpeg/png/webp`);
    return false;
  }
  const buffer = readFileSync(filePath);
  const detected = detectImageExt(buffer);
  if (!detected) {
    fail(`${filePath} 的文件头不像图片（扩展名和内容不一致）`);
    return false;
  }
  mkdirSync(coverDir, { recursive: true });
  const fileName = `${songId}.${detected === "jpeg" ? "jpg" : detected}`;
  const destination = path.join(coverDir, fileName);
  copyFileSync(filePath, destination);
  const ok = setCover(db, songId, `/api/music/cover/${fileName}`, credit);
  if (ok) {
    console.log(`✓ ${songId} → /api/music/cover/${fileName}（${Math.round(stat.size / 1024)}KB）`);
  }
  return ok;
}

const options = parseArgs(process.argv.slice(2));

if (options.help) {
  console.log(
    [
      "导入正版专辑封面（只导入你有权使用的图片）",
      "  --list",
      "  --song <songId> --file <本地图片> [--credit <授权说明>]",
      "  --song <songId> --url <https 图片地址> [--credit <授权说明>]",
      "  --dir <文件夹> [--credit <授权说明>]   # 文件名必须是 <songId>.jpg/png/webp",
      "  --song <songId> --remove",
      "",
      "默认数据库：$DB_PATH 或 .data/paopao.db",
    ].join("\n"),
  );
  process.exit(0);
}

const dbPath =
  options.db ??
  process.env.DB_PATH ??
  path.join(process.cwd(), ".data", "paopao.db");
const mediaDir = path.join(path.dirname(path.resolve(dbPath)), "media");
const coverDir = path.join(mediaDir, "music-covers");
const db = openDb(dbPath);

try {
  if (options.list) {
    const rows = db
      .prepare(
        `SELECT id, title, artist, cover_url, cover_credit
         FROM music_songs ORDER BY sort_order ASC, title ASC`,
      )
      .all();
    for (const row of rows) {
      const status = row.cover_url
        ? `✓ ${row.cover_url}${row.cover_credit ? ` · ${row.cover_credit}` : ""}`
        : "— 程序化封面";
      console.log(`${row.id.padEnd(24)} ${row.title} - ${row.artist}  ${status}`);
    }
    console.log(`\n数据库：${dbPath}\n封面目录：${coverDir}`);
  } else if (options.remove) {
    if (!options.song) {
      fail("--remove 需要同时给 --song <songId>");
    } else if (setCover(db, options.song, null, null)) {
      console.log(`✓ 已移除 ${options.song} 的授权封面，恢复程序化封面`);
    }
  } else if (options.dir) {
    const folder = path.resolve(options.dir);
    if (!existsSync(folder)) {
      fail(`目录不存在：${folder}`);
    } else {
      const entries = readdirSync(folder);
      let imported = 0;
      for (const entry of entries) {
        const match = /^([a-zA-Z0-9_-]+)\.(jpg|jpeg|png|webp)$/i.exec(entry);
        if (!match) continue;
        if (importFile(db, coverDir, match[1], path.join(folder, entry), options.credit)) {
          imported += 1;
        }
      }
      console.log(`\n共导入 ${imported} 张封面。`);
      if (!imported) fail("目录里没有 <songId>.jpg/png/webp 形式的文件");
    }
  } else if (options.song && (options.file || options.url)) {
    if (options.file) {
      importFile(db, coverDir, options.song, path.resolve(options.file), options.credit);
    } else {
      let parsed;
      try {
        parsed = new URL(options.url);
      } catch {
        fail(`--url 不是合法地址：${options.url}`);
      }
      if (parsed && parsed.protocol !== "https:") {
        fail("--url 必须是 https（授权方提供的 CDN 地址）");
      } else if (parsed && options.url.length <= 1000 && setCover(db, options.song, options.url, options.credit)) {
        console.log(`✓ ${options.song} → ${options.url}（外部 CDN，不复制到本地）`);
      }
    }
  } else {
    console.log("用法见 --help；先 --list 看曲库和现有封面。");
  }
  if (options.song) {
    const song = getMusicSong(db, options.song);
    if (song && (options.file || options.url)) {
      console.log("提示：封面只影响之后发布的动态；已发布动态保留发布时的快照。");
    }
  }
} finally {
  db.close();
}
