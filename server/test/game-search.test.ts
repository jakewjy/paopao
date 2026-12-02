import assert from "node:assert/strict";
import test from "node:test";
import {
  MINI_GAME_DESCRIBE_EXAMPLES,
  describeMiniGames,
  miniGameById,
} from "../../shared/gameSearch.ts";
import { MINI_GAMES } from "../../shared/miniapps.ts";

function ids(query: string, limit = 6): string[] {
  return describeMiniGames(query, { limit }).map((hit) => hit.gameId);
}

function top(query: string): string[] {
  return ids(query, 3);
}

test("描述找游戏：联机下棋 → 棋类联机游戏", () => {
  const hits = describeMiniGames("想和朋友一起联机下棋");
  assert.ok(hits.length >= 3, "至少识别出 3 款");
  const boardOnline = ["gomoku", "chess", "tictactoe", "connect4", "reversi", "jungle", "empirestrikes"];
  assert.ok(
    hits.some((hit) => boardOnline.includes(hit.gameId)),
    `前三应有棋类联机游戏，实际：${hits.map((hit) => hit.gameId).join(",")}`,
  );
  // 前三都必须是「能联机的棋类」，不能把单人消除类排进来。
  for (const id of top("想和朋友一起联机下棋")) {
    const game = miniGameById(id as never);
    assert.ok(game, `未知游戏 ${id}`);
    assert.ok(game.categories.includes("board"), `${id} 不是棋类`);
    assert.equal(game.online, true, `${id} 不是联机游戏`);
  }
  const first = hits[0];
  assert.ok(first.reasons.length > 0, "应给出命中理由");
  assert.ok(first.reasons.some((reason) => reason.includes("棋类")), "理由应包含棋类");
});

test("描述找游戏：一个人解压的消除游戏 → 单人消除类", () => {
  const list = top("一个人解压的消除游戏");
  assert.ok(
    list.some((id) => ["match3", "bubble", "blockpuzzle", "tetris"].includes(id)),
    `前三应有消除类，实际：${list.join(",")}`,
  );
  for (const id of list) {
    const game = miniGameById(id as never);
    assert.ok(game, `未知游戏 ${id}`);
    assert.equal(game.players, 1, `${id} 不是单人游戏`);
    assert.equal(game.online, false, `${id} 不是单机游戏`);
  }
});

test("描述找游戏：考验推理的多人派对 → 身份推理派对", () => {
  const list = top("考验推理的多人派对");
  assert.ok(list.includes("werewolf") || list.includes("undercover"), `实际：${list.join(",")}`);
  for (const id of list) {
    const game = miniGameById(id as never);
    assert.ok(game?.party, `${id} 不是多人派对游戏`);
  }
});

test("描述找游戏：策略战争描述 → 帝国反击排第一", () => {
  const hits = describeMiniGames("排兵布阵打仗的策略游戏");
  assert.equal(hits[0]?.gameId, "empirestrikes");
  assert.ok(hits[0].reasons.some((reason) => reason.includes("策略")), "理由应包含策略");
  assert.ok(hits[0].matched.includes("排兵布阵") || hits[0].matched.includes("策略"), "应命中描述词");
});

test("描述找游戏：常见俗称和游戏名都能识别", () => {
  const cases: Array<[string, string]> = [
    ["我想玩狼人杀", "werewolf"],
    ["斗地主来一局", "doudizhu"],
    ["UNO 出牌", "uno"],
    ["消消乐", "match3"],
    ["切水果", "fruitninja"],
    ["小时候玩的贪吃蛇", "snake"],
    ["想玩海战", "battleship"],
    ["画画猜词", "drawguess"],
    ["俄罗斯方块", "tetris"],
    ["黑白棋", "reversi"],
    ["数独", "sudoku"],
    ["扫雷", "minesweeper"],
    ["帝国反击", "empirestrikes"],
    ["国际象棋", "chess"],
    ["五子棋", "gomoku"],
  ];
  for (const [query, expected] of cases) {
    const hits = describeMiniGames(query);
    assert.equal(hits[0]?.gameId, expected, `「${query}」应识别为 ${expected}，实际 ${hits.map((hit) => hit.gameId).join(",")}`);
  }
});

test("描述找游戏：英文名也能识别", () => {
  assert.equal(describeMiniGames("basketball")[0]?.gameId, "basketball");
  assert.equal(describeMiniGames("tetris")[0]?.gameId, "tetris");
  assert.equal(describeMiniGames("chess")[0]?.gameId, "chess");
});

test("描述找游戏：否定词不生效（不想联机 → 单人游戏）", () => {
  const list = top("不想联机，想一个人玩");
  assert.ok(list.length > 0);
  for (const id of list) {
    const game = miniGameById(id as never);
    assert.ok(game, `未知游戏 ${id}`);
    assert.equal(game.players, 1, `${id} 不是单人游戏`);
  }
});

test("描述找游戏：新手 / 不要联机 / 复古像素 / 有挑战等说法", () => {
  const beginner = describeMiniGames("适合新手玩的");
  assert.ok(beginner.length > 0);
  for (const hit of beginner.slice(0, 3)) {
    assert.ok(hit.reasons.includes("新手友好"), `${hit.gameId} 缺少新手友好理由`);
  }

  const offline = describeMiniGames("不要联机，单机就行");
  assert.ok(offline.length > 0);
  for (const hit of offline.slice(0, 3)) {
    assert.equal(miniGameById(hit.gameId)?.online, false, `${hit.gameId} 应是单机游戏`);
  }

  const retro = describeMiniGames("复古像素风");
  assert.ok(retro.length > 0);
  assert.ok(retro[0].reasons.includes("复古像素"), `实际理由：${retro[0].reasons.join("、")}`);

  const challenge = describeMiniGames("有点硬核有挑战的");
  assert.ok(challenge.length > 0);
  assert.ok(challenge[0].reasons.includes("有挑战"));
});

test("描述找游戏：1v1 对战优先给联机双人游戏", () => {
  const list = top("找个能联机对战的");
  assert.ok(list.length > 0);
  for (const id of list) {
    const game = miniGameById(id as never);
    assert.ok(game, `未知游戏 ${id}`);
    assert.ok(game.online, `${id} 不是联机游戏`);
  }
  assert.ok(
    list.some((id) => ["gomoku", "chess", "tictactoe", "connect4", "reversi", "jungle", "empirestrikes"].includes(id)),
    `前三应有 1v1 对战游戏，实际：${list.join(",")}`,
  );
});

test("描述找游戏：认不出来时返回空数组", () => {
  assert.deepEqual(describeMiniGames("原神"), []);
  assert.deepEqual(describeMiniGames(""), []);
  assert.deepEqual(describeMiniGames("   "), []);
  assert.deepEqual(describeMiniGames("1234567890"), []);
});

test("描述找游戏：limit / minScore 生效，不返回重复游戏", () => {
  const hits = describeMiniGames("想和朋友一起联机下棋", { limit: 3 });
  assert.ok(hits.length <= 3);
  const all = describeMiniGames("想和朋友一起联机下棋", { limit: 20 });
  const set = new Set(all.map((hit) => hit.gameId));
  assert.equal(set.size, all.length, "结果不应重复");
  const strict = describeMiniGames("想和朋友一起联机下棋", { minScore: 1000 });
  assert.deepEqual(strict, []);
});

test("描述找游戏：allowedIds 能排除当前设备不可玩的游戏", () => {
  const all = describeMiniGames("麻将连连看");
  assert.equal(all[0]?.gameId, "mahjong");
  const mobileIds = MINI_GAMES.filter((game) => game.platforms !== "desktop").map(
    (game) => game.id,
  );
  const mobile = describeMiniGames("麻将连连看", { allowedIds: mobileIds });
  assert.ok(!mobile.some((hit) => hit.gameId === "mahjong"), "手机端不应识别出仅电脑的麻将");
});

test("描述找游戏：界面示例句都能识别出多款游戏", () => {
  for (const example of MINI_GAME_DESCRIBE_EXAMPLES) {
    const hits = describeMiniGames(example);
    assert.ok(hits.length >= 2, `示例「${example}」只识别出 ${hits.length} 款`);
    for (const hit of hits) {
      assert.ok(miniGameById(hit.gameId), `未知游戏 ${hit.gameId}`);
      assert.ok(hit.score >= 10);
      assert.ok(hit.reasons.length > 0, `${hit.gameId} 缺少识别理由`);
    }
  }
});

test("描述找游戏：所有游戏都能被自己的名字识别到", () => {
  for (const game of MINI_GAMES) {
    const hits = describeMiniGames(game.name);
    assert.ok(
      hits.some((hit) => hit.gameId === game.id),
      `「${game.name}」没有识别出自己：${hits.map((hit) => hit.gameId).join(",")}`,
    );
  }
});
