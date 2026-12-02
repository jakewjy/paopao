#!/usr/bin/env node
/**
 * 小游戏使用量审计 / 淘汰候选报告。
 *
 * 用法：
 *   node scripts/miniapps-usage.mjs [--db .data/paopao.db] [--json]
 *
 * 淘汰规则（与 MINIAPPS_SPEC.md 一致）：
 * 1. 新游戏有 30 天保护期；零开局/零完成不立即下架。
 * 2. 超过保护期仍零开局的游戏列为候选，需人工确认后从目录/组件/封面/路由一起删除。
 * 3. 同玩法重复组保留游玩人数最多的一款；无数据时按编辑推荐保留。
 * 4. 本脚本只读不删，避免误删刚上架或联机游戏。
 */
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const dbPath = opt("--db", process.env.DB_PATH ?? ".data/paopao.db");
const asJson = args.includes("--json");
if (!existsSync(dbPath)) {
  console.error(`数据库不存在：${dbPath}`);
  process.exit(1);
}

const source = readFileSync("shared/miniapps.ts", "utf8");
const catalog = [...source.matchAll(/\n    id: "([^"]+)",/g)].map((match) => match[1]);

const db = new DatabaseSync(dbPath, { readOnly: true });
const records = db
  .prepare(
    `SELECT game_id, COUNT(*) plays, COUNT(DISTINCT user_id) players, MAX(created_at) last_at
     FROM mini_game_records GROUP BY game_id`,
  )
  .all();
db.close();

const usage = new Map(
  records.map((row) => [
    String(row.game_id),
    {
      plays: Number(row.plays),
      players: Number(row.players),
      lastAt: row.last_at ? Number(row.last_at) : null,
    },
  ]),
);

const rows = catalog.map((gameId) => ({
  gameId,
  ...(usage.get(gameId) ?? { plays: 0, players: 0, lastAt: null }),
}));
rows.sort((a, b) => b.plays - a.plays || a.gameId.localeCompare(b.gameId));

// 已经人工合并过的重复玩法组；保留项放第一位（编辑推荐）。
const duplicateGroups = [
  { name: "纸牌接龙", keep: "klondike", members: ["klondike"] },
  { name: "猜单词", keep: "wordguess", members: ["wordguess"] },
  { name: "简单纸牌", keep: "blackjack", members: ["blackjack"] },
  { name: "数字合并", keep: "2048", members: ["2048"] },
  { name: "记忆", keep: "memory", members: ["memory"] },
];

const zeroPlay = rows.filter((row) => row.plays === 0);
const result = {
  db: dbPath,
  total: rows.length,
  played: rows.length - zeroPlay.length,
  zeroPlay,
  duplicateGroups,
  rows,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

console.log(`小游戏使用量审计 · ${dbPath}`);
console.log(`目录 ${rows.length} 款，有完成记录 ${result.played} 款\n`);
console.log("game_id".padEnd(18), "完成".padStart(6), "玩家".padStart(6), "最近");
for (const row of rows.slice(0, 25)) {
  const last = row.lastAt ? new Date(row.lastAt).toISOString().slice(0, 10) : "-";
  console.log(
    row.gameId.padEnd(18),
    String(row.plays).padStart(6),
    String(row.players).padStart(6),
    last,
  );
}
console.log(`\n零完成记录 ${zeroPlay.length} 款（新游戏 30 天内保护，不直接删）：`);
console.log(zeroPlay.map((row) => row.gameId).join("、"));
console.log("\n重复玩法组（保留第一位，其余已删除）：");
for (const group of duplicateGroups) {
  console.log(`- ${group.name}：保留 ${group.keep}`);
}
console.log("\n提示：本脚本只报告；确认后需从 shared/miniapps.ts、MiniAppsView、MiniGameArt 和组件文件一起删除。");
