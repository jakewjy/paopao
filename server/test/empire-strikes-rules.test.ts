/**
 * 《帝国反击》规则引擎测试 —— 移植自原游戏 test/engine.test.js（26 项）+
 * test/scenario.test.js（14 项），按泡泡共享 API 改写，并新增 40 局随机对局不变量测试。
 *
 * 覆盖原版三个修复的回归：
 * 1. 载体被后勤 / 陨石风暴等直接掉耐久路径击毁时，随舰部队一同损失；
 * 2. 「星火燎原」仅第 5 回合结束判定；
 * 3. 基地不能转移到帝国控制星系。
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPIRE_BASE_CANDIDATES,
  EMPIRE_HEX_SIZE,
  EMPIRE_MAP,
  EMPIRE_MAP_INDEX,
  EMPIRE_MAX_ROUND,
  EMPIRE_OBJECTIVES,
  EMPIRE_SIDE_LABEL,
  EMPIRE_TERRAIN_LABEL,
  EMPIRE_UNITS,
  EmpireStrikesError,
  applyEmpireStrikesAction,
  createEmpireStrikesGame,
  empireStrikesNeighbors,
  empireStrikesReachable,
  empireStrikesView,
  type EmpireGameState,
  type EmpireHex,
  type EmpireRoomView,
  type EmpireSide,
  type EmpireUnit,
} from "../../shared/empireStrikes.ts";

/* ---------------- 测试小工具 ---------------- */

function need<T>(value: T | null | undefined, message = "期望存在该对象"): T {
  assert.ok(value, message);
  return value as T;
}

function hexAt(key: string): EmpireHex {
  return need(EMPIRE_MAP_INDEX[key], `未知格子 ${key}`);
}

function act(state: EmpireGameState, side: EmpireSide, action: Parameters<typeof applyEmpireStrikesAction>[2]): void {
  applyEmpireStrikesAction(state, side, action);
}

/** 选完基地、进入第 1 回合的常规对局。 */
function game(seed = 9, base = "0,5"): EmpireGameState {
  const st = createEmpireStrikesGame(seed);
  act(st, "rebel", { t: "base", hex: base });
  return st;
}

/** 原 engine.test.js 的 fresh()：种子 7、基地 5,7。 */
function fresh(seed = 7): EmpireGameState {
  return game(seed, "5,7");
}

/** 把帝国主力搬到基地隔壁，并带上两支冲锋队。 */
function stageAssault(st: EmpireGameState, base: string): { isd: EmpireUnit; vsd: EmpireUnit; nb: EmpireHex } {
  const hex = hexAt(base);
  const nb = need(empireStrikesNeighbors(hex.q, hex.r)[0], "基地应有邻格");
  const isd = need(st.units.find((u) => u.type === "ISD"));
  const vsd = need(st.units.find((u) => u.type === "VSD"));
  isd.hex = nb.key;
  vsd.hex = nb.key;
  for (const c of st.units.filter((u) => u.carrier === isd.id)) c.hex = nb.key;
  // 追加一支冲锋队登舰
  const st2: EmpireUnit = { id: st.nextId++, side: "empire", type: "ST", hex: nb.key, hp: 3, carrier: isd.id };
  st.units.push(st2);
  st.cp.empire = 8;
  return { isd, vsd, nb };
}

/* ---------------- 随机对局不变量 ---------------- */

function checkInvariants(st: EmpireGameState, context: string): void {
  // 手动 if 判定（而不是每个字段一次 assert），40 局 × 每步检查时快很多。
  const fail = (detail: string): never => assert.fail(`${context}: ${detail}`);
  if (!(st.phase === "setup" || st.phase === "play" || st.phase === "over")) fail(`非法阶段 ${st.phase}`);
  if (!(st.round >= 1 && st.round <= EMPIRE_MAX_ROUND)) fail(`回合越界 ${st.round}`);
  if (!(Number.isInteger(st.nextId) && st.nextId > 0)) fail("nextId 非法");
  const ids = new Set<number>();
  for (const u of st.units) {
    if (ids.has(u.id)) fail(`单位 id 重复 ${u.id}`);
    ids.add(u.id);
    if (u.hp <= 0) fail(`存在已死亡未清理的单位 ${u.id}`);
    if (!EMPIRE_MAP_INDEX[u.hex]) fail(`单位 ${u.id} 坐标非法 ${u.hex}`);
    if (!EMPIRE_UNITS[u.type]) fail(`单位 ${u.id} 类型非法 ${u.type}`);
    if (u.carrier !== null) {
      const carrier = st.units.find((x) => x.id === u.carrier);
      if (!carrier) fail(`单位 ${u.id} 的载体不存在`);
      else {
        if (carrier.side !== u.side) fail("搭载单位与载体阵营不同");
        if (EMPIRE_UNITS[carrier.type].cls !== "space") fail("载体不是舰队");
        if (EMPIRE_UNITS[u.type].cls !== "ground") fail("只有地面部队可搭载");
        if (carrier.hex !== u.hex) fail("搭载单位与载体不同格");
      }
    }
  }
  for (const [key, side] of Object.entries(st.control)) {
    // 注意：原引擎在深空/星云获胜时也会写入 control（视图里才过滤成仅星系），
    // 所以这里只校验坐标合法、控制方合法。
    if (!EMPIRE_MAP_INDEX[key]) fail(`控制记录坐标非法 ${key}`);
    if (side !== "empire" && side !== "rebel") fail(`控制方非法 ${String(side)}`);
  }
  if (st.rebelBase !== null && !EMPIRE_BASE_CANDIDATES.includes(st.rebelBase)) {
    fail(`基地不在候选列表 ${st.rebelBase}`);
  }
  if (st.battle) {
    if (!EMPIRE_MAP_INDEX[st.battle.hex]) fail(`战报坐标非法 ${st.battle.hex}`);
    if (!Array.isArray(st.battle.rounds)) fail("战报轮次非法");
  }
  if ("chat" in st) fail("状态不应包含 chat 字段");
}

function makeRnd(seed: number): () => number {
  let rng = seed;
  return () => {
    rng = (rng * 1103515245 + 12345) & 0x7fffffff;
    return rng / 0x7fffffff;
  };
}

function randomGame(
  seed: number,
  eachStep?: (st: EmpireGameState, step: number) => void,
): { st: EmpireGameState; steps: number } {
  const st = createEmpireStrikesGame(seed);
  act(st, "rebel", { t: "base", hex: EMPIRE_BASE_CANDIDATES[seed % EMPIRE_BASE_CANDIDATES.length] });
  checkInvariants(st, `seed=${seed} setup`);
  const rnd = makeRnd(seed);
  let steps = 0;
  while (st.phase === "play" && steps++ < 4000) {
    const side = st.turn;
    try {
      const active = st.active;
      if (active && active.side === side) {
        const reach = empireStrikesReachable(st, active.unitId);
        const keys = Object.keys(reach);
        const r = rnd();
        if (keys.length && r < 0.75) {
          act(st, side, { t: "move", to: keys[Math.floor(rnd() * keys.length)] });
        } else if (r < 0.85) {
          const cargo = st.units.filter((u) => u.carrier === active.unitId);
          if (cargo.length) act(st, side, { t: "unload", unit: cargo[0].id });
          else act(st, side, { t: "endAct" });
        } else {
          act(st, side, { t: "endAct" });
        }
      } else {
        const mine = st.units.filter((u) => u.side === side && EMPIRE_UNITS[u.type].cls === "space");
        if (rnd() < 0.1 || !mine.length) act(st, side, { t: "pass" });
        else act(st, side, { t: "activate", unit: mine[Math.floor(rnd() * mine.length)].id });
      }
    } catch (e) {
      if (!(e instanceof EmpireStrikesError)) throw e;
      // 非法行动视为结束激活，保证推进
      try {
        if (st.active) act(st, side, { t: "endAct" });
        else act(st, side, { t: "pass" });
      } catch {
        break;
      }
    }
    checkInvariants(st, `seed=${seed} step=${steps}`);
    if (eachStep) eachStep(st, steps);
  }
  return { st, steps };
}

/* ============================ 规则数据 ============================ */

test("地图共 80 格、22 个星系", () => {
  assert.equal(EMPIRE_MAP.length, 80);
  assert.equal(EMPIRE_MAP.filter((h) => h.t === "system").length, 22);
});

test("每个星系都有中文名", () => {
  for (const h of EMPIRE_MAP) if (h.t === "system") assert.ok(h.name && h.name !== "无名星系", h.key);
});

test("相邻关系对称", () => {
  for (const h of EMPIRE_MAP) {
    for (const n of empireStrikesNeighbors(h.q, h.r)) {
      assert.ok(
        empireStrikesNeighbors(n.q, n.r).some((m) => m.key === h.key),
        `${h.key}<->${n.key}`,
      );
    }
  }
});

test("候选基地均为星系", () => {
  for (const k of EMPIRE_BASE_CANDIDATES) assert.equal(EMPIRE_MAP_INDEX[k].t, "system");
});

test("导出静态数据满足契约", () => {
  assert.equal(EMPIRE_MAX_ROUND, 10);
  assert.equal(EMPIRE_HEX_SIZE, 40);
  assert.deepEqual(EMPIRE_SIDE_LABEL, { empire: "帝国", rebel: "反抗军" });
  assert.deepEqual(EMPIRE_TERRAIN_LABEL, { system: "星系", deep: "深空", nebula: "星云", asteroid: "小行星带" });
  assert.equal(EMPIRE_OBJECTIVES.length, 5);
  assert.deepEqual(
    Object.keys(EMPIRE_UNITS).sort(),
    ["CMD", "CRV", "FTR", "GAR", "INT", "ISD", "MC80", "MIL", "RTRN", "ST", "TRN", "VSD"].sort(),
  );
  for (const type of Object.keys(EMPIRE_UNITS) as (keyof typeof EMPIRE_UNITS)[]) {
    const def = EMPIRE_UNITS[type];
    assert.ok(["empire", "rebel"].includes(def.side), `${type} 阵营非法`);
    assert.ok(def.cls === "space" || def.cls === "ground", `${type} 兵种非法`);
  }
});

/* ============================ 开局 ============================ */

test("初始单位数正确", () => {
  const st = createEmpireStrikesGame(42);
  assert.equal(st.phase, "setup");
  assert.equal(st.units.length, 17);
  assert.equal(st.units.filter((u) => u.side === "empire").length, 10);
});

test("反抗军选基地后进入第 1 回合", () => {
  const st = createEmpireStrikesGame(42);
  act(st, "rebel", { t: "base", hex: "2,7" });
  assert.equal(st.phase, "play");
  assert.equal(st.round, 1);
  assert.equal(st.rebelBase, "2,7");
  assert.ok(st.units.filter((u) => u.hex === "2,7").length >= 3, "基地应有驻军");
  assert.ok(st.cp.empire > 0 && st.cp.rebel > 0, "应有指挥点");
});

test("非候选星系不能设为基地", () => {
  const st = createEmpireStrikesGame(1);
  assert.throws(() => act(st, "rebel", { t: "base", hex: "7,0" }), /候选/);
});

test("帝国不能选基地", () => {
  const st = createEmpireStrikesGame(1);
  assert.throws(() => act(st, "empire", { t: "base", hex: "2,7" }), /反抗军/);
});

/* ============================ 指挥与行动 ============================ */

test("激活消耗 1 指挥点", () => {
  const st = fresh();
  const cp0 = st.cp.empire;
  const u = need(st.units.find((u) => u.side === "empire" && EMPIRE_UNITS[u.type].cls === "space"));
  act(st, "empire", { t: "activate", unit: u.id });
  assert.equal(st.cp.empire, cp0 - 1);
  assert.equal(need(st.active).unitId, u.id);
});

test("不能激活敌方单位", () => {
  const st = fresh();
  const u = need(st.units.find((u) => u.side === "rebel"));
  assert.throws(() => act(st, "empire", { t: "activate", unit: u.id }), /不存在/);
});

test("不能移动到机动点之外", () => {
  const st = fresh();
  const u = need(st.units.find((x) => x.side === "empire" && x.type === "INT"));
  act(st, "empire", { t: "activate", unit: u.id });
  assert.throws(() => act(st, "empire", { t: "move", to: "0,7" }), /不可达/);
});

test("可一次移动到多格之外（服务端自动寻路）", () => {
  const st = fresh();
  const u = need(st.units.find((x) => x.side === "empire" && x.type === "INT"));
  act(st, "empire", { t: "activate", unit: u.id });
  const mp0 = need(st.active).mp;
  const dest = Object.entries(empireStrikesReachable(st, u.id)).find(([, c]) => c === 2);
  assert.ok(dest, "应存在距离 2 的格子");
  act(st, "empire", { t: "move", to: dest[0] });
  assert.equal(u.hex, dest[0]);
  assert.equal(need(st.active).mp, mp0 - 2);
});

test("移动消耗机动点并更新位置", () => {
  const st = fresh();
  const u = need(st.units.find((x) => x.side === "empire" && x.type === "INT"));
  act(st, "empire", { t: "activate", unit: u.id });
  const nb = empireStrikesNeighbors(hexAt(u.hex).q, hexAt(u.hex).r)[0];
  const mp0 = need(st.active).mp;
  act(st, "empire", { t: "move", to: nb.key });
  assert.equal(u.hex, nb.key);
  assert.ok(need(st.active).mp < mp0);
});

test("结束激活后交给对方", () => {
  const st = fresh();
  const u = need(st.units.find((u) => u.side === "empire" && EMPIRE_UNITS[u.type].cls === "space"));
  act(st, "empire", { t: "activate", unit: u.id });
  act(st, "empire", { t: "endAct" });
  assert.equal(st.turn, "rebel");
  assert.equal(st.active, null);
});

test("指挥点耗尽自动停手", () => {
  const st = fresh();
  st.cp.empire = 1;
  const u = need(st.units.find((u) => u.side === "empire" && EMPIRE_UNITS[u.type].cls === "space"));
  act(st, "empire", { t: "activate", unit: u.id });
  act(st, "empire", { t: "endAct" });
  assert.equal(st.passed.empire, true);
});

/* ============================ 战争迷雾 ============================ */

test("开局帝国看不到反抗军主力", () => {
  const st = fresh();
  const v = empireStrikesView(st, "empire");
  const rebelSeen = v.units.filter((u) => u.side === "rebel");
  assert.equal(rebelSeen.length, 0, "帝国开局不应看到外环的反抗军");
});

test("反抗军看到自己的全部单位", () => {
  const st = fresh();
  const v = empireStrikesView(st, "rebel");
  assert.equal(
    v.units.filter((u) => u.side === "rebel").length,
    st.units.filter((u) => u.side === "rebel").length,
  );
});

test("基地位置只对反抗军可见", () => {
  const st = fresh();
  assert.ok(empireStrikesView(st, "rebel").rebelBase);
  assert.equal(empireStrikesView(st, "empire").rebelBase, null);
});

test("邻格侦察可发现敌军", () => {
  const st = fresh();
  const emp = need(st.units.find((u) => u.side === "empire" && u.type === "INT"));
  const reb = need(st.units.find((u) => u.side === "rebel" && u.type === "FTR"));
  // 手动把拦截者放到反抗军单位旁
  const near = need(empireStrikesNeighbors(hexAt(reb.hex).q, hexAt(reb.hex).r)[0]);
  emp.hex = near.key;
  const v = empireStrikesView(st, "empire");
  assert.ok(v.units.some((u) => u.id === reb.id), "相邻应能看到");
});

/* ============================ 战斗 ============================ */

test("战斗产生战报并结算伤害", () => {
  const st = fresh();
  // 帝国歼星舰从首都出发，直接投送到反抗军舰队所在格旁
  const isd = need(st.units.find((u) => u.type === "ISD"));
  const target = need(st.units.find((u) => u.side === "rebel" && u.type === "CRV"));
  const tgt = hexAt(target.hex);
  const near = need(empireStrikesNeighbors(tgt.q, tgt.r).find((n) => !st.units.some((u) => u.hex === n.key)));
  isd.hex = near.key;
  st.cp.empire = 5;
  act(st, "empire", { t: "activate", unit: isd.id });
  const hp0 = st.units.filter((u) => u.side === "rebel").reduce((n, u) => n + u.hp, 0);
  act(st, "empire", { t: "move", to: target.hex });
  const battle = st.battle;
  assert.ok(battle, "应生成战报");
  assert.ok(battle.rounds.length > 0, "应至少打一轮");
  const hp1 = st.units.filter((u) => u.side === "rebel").reduce((n, u) => n + u.hp, 0);
  assert.ok(hp1 < hp0, "守方应有损失");
});

test("战斗掷骰结果可复现（同种子同结果）", () => {
  const run = (): string => {
    const st = createEmpireStrikesGame(2024);
    act(st, "rebel", { t: "base", hex: "2,7" });
    const isd = need(st.units.find((u) => u.type === "ISD"));
    st.units.filter((u) => u.side === "rebel").forEach((u) => {
      if (u.hex !== "6,6") u.hex = "6,7";
    });
    st.cp.empire = 5;
    act(st, "empire", { t: "activate", unit: isd.id });
    isd.hex = "6,6";
    act(st, "empire", { t: "endAct" });
    return JSON.stringify(st.units.map((u) => [u.type, u.hp]));
  };
  assert.equal(run(), run());
});

test("驻防军无法登舰", () => {
  const st = fresh();
  const gar = need(st.units.find((u) => u.type === "GAR"));
  const trn = need(st.units.find((u) => u.type === "TRN"));
  trn.hex = gar.hex;
  st.cp.empire = 5;
  act(st, "empire", { t: "activate", unit: trn.id });
  assert.throws(() => act(st, "empire", { t: "load", unit: gar.id }), /固定单位/);
});

test("登陆部队可卸载再登舰，并随舰移动", () => {
  const st = fresh();
  const isd = need(st.units.find((u) => u.type === "ISD"));
  st.cp.empire = 6;
  act(st, "empire", { t: "activate", unit: isd.id });
  const st0 = need(st.units.find((u) => u.carrier === isd.id));
  act(st, "empire", { t: "unload", unit: st0.id });
  act(st, "empire", { t: "endAct" });
  act(st, "rebel", { t: "pass" });
  const trn = need(st.units.find((u) => u.type === "TRN" && u.hex === isd.hex));
  act(st, "empire", { t: "activate", unit: trn.id });
  act(st, "empire", { t: "load", unit: st0.id });
  assert.equal(st0.carrier, trn.id);
  const nb = need(empireStrikesNeighbors(hexAt(trn.hex).q, hexAt(trn.hex).r)[0]);
  act(st, "empire", { t: "move", to: nb.key });
  assert.equal(st0.hex, nb.key, "搭载部队应随舰移动");
});

test("运输容量上限生效", () => {
  const st = fresh();
  const trn = need(st.units.find((u) => u.type === "TRN"));
  const isd = need(st.units.find((u) => u.type === "ISD"));
  const a = need(st.units.find((u) => u.carrier === isd.id));
  a.carrier = null;
  a.hex = trn.hex;
  // 再造三支部队塞进运输舰
  const extra: EmpireUnit[] = [];
  for (let i = 0; i < 3; i++) {
    const g: EmpireUnit = { id: 900 + i, side: "empire", type: "ST", hex: trn.hex, hp: 3, carrier: null };
    st.units.push(g);
    extra.push(g);
  }
  st.cp.empire = 6;
  act(st, "empire", { t: "activate", unit: trn.id });
  act(st, "empire", { t: "load", unit: a.id });
  act(st, "empire", { t: "load", unit: extra[0].id });
  assert.throws(() => act(st, "empire", { t: "load", unit: extra[1].id }), /容量/);
});

/* ============================ 胜利条件 ============================ */

test("帝国攻陷秘密基地 → 立即胜利", () => {
  const st = game(11, "0,5");
  const { isd } = stageAssault(st, "0,5");
  act(st, "empire", { t: "activate", unit: isd.id });
  act(st, "empire", { t: "move", to: "0,5" });
  assert.ok(st.battle, "应发生交战");
  if (st.phase === "over") {
    assert.equal(st.winner, "empire");
    assert.equal(st.control["0,5"], "empire");
  } else {
    // 若首轮未攻克，继续 assault 直到攻陷
    for (let i = 0; i < 3 && st.phase === "play"; i++) {
      try {
        act(st, "empire", { t: "assault" });
      } catch {
        break;
      }
    }
    assert.equal(st.winner, "empire", "后续强攻应拿下基地");
  }
});

test("反抗军完成 3 项任务 → 胜利", () => {
  const st = game(12);
  st.stats.isd = 1;
  st.stats.kills.rebel = 8;
  st.stats.gar = 2;
  st.objectives = [EMPIRE_OBJECTIVES[0], EMPIRE_OBJECTIVES[1], EMPIRE_OBJECTIVES[3]]; // 斩首/消耗战/解放据点
  st.cp.empire = 0;
  st.cp.rebel = 0;
  act(st, "empire", { t: "pass" }); // 回合结算时自动判定
  assert.equal(st.winner, "rebel");
});

test("第 10 回合结束按条件判定", () => {
  const st = game(13);
  st.round = 10;
  st.cp.empire = 0;
  st.cp.rebel = 0;
  for (const h of EMPIRE_MAP) if (h.t === "system" && h.key !== st.rebelBase) st.control[h.key] = "empire";
  st.units = st.units.filter((u) => u.side === "empire");
  act(st, "empire", { t: "pass" });
  assert.equal(st.phase, "over");
  assert.equal(st.winner, "empire");
  assert.ok(st.endReason.includes("星系"));
});

/* ============================ 后勤 ============================ */

test("断补给的单位损失耐久", () => {
  const st = game(14, "2,7");
  st.round = 3;
  const isd = need(st.units.find((u) => u.type === "ISD"));
  isd.hex = "0,7"; // 远离帝国控制区
  const hp0 = isd.hp;
  act(st, "empire", { t: "pass" });
  act(st, "rebel", { t: "pass" });
  const now = st.units.find((u) => u.id === isd.id);
  if (now) assert.ok(now.hp < hp0, `断补给应掉耐久 (${hp0} -> ${now.hp})`);
});

test("载体被后勤损耗击毁时，搭载部队一同损失（不留孤儿单位）", () => {
  const st = game(14, "2,7");
  st.round = 3;
  const isd = need(st.units.find((u) => u.type === "ISD"));
  const cargo = need(st.units.find((u) => u.carrier === isd.id));
  isd.hex = "0,7";
  cargo.hex = "0,7";
  isd.hp = 1;
  cargo.hp = 3;
  act(st, "empire", { t: "pass" });
  act(st, "rebel", { t: "pass" });
  assert.ok(!st.units.some((u) => u.id === isd.id), "ISD 应被断补给击毁");
  assert.ok(!st.units.some((u) => u.id === cargo.id), "随舰部队应一同损失");
  const ids = new Set(st.units.map((u) => u.id));
  assert.ok(!st.units.some((u) => u.carrier !== null && !ids.has(u.carrier)), "不应存在孤儿搭载单位");
});

test("「星火燎原」只在第 5 回合结束判定", () => {
  const hold = need(EMPIRE_OBJECTIVES.find((o) => o.id === "hold"));
  const atRound = (round: number): boolean => {
    const st = game(22, "0,5");
    st.round = round;
    st.objectives = [hold];
    st.done = [];
    st.cp.empire = 0;
    st.cp.rebel = 0;
    let n = 0;
    for (const h of EMPIRE_MAP) {
      if (h.t === "system" && n < 10) {
        st.control[h.key] = "rebel";
        n++;
      }
    }
    act(st, "empire", { t: "pass" });
    return st.done.includes("hold");
  };
  assert.equal(atRound(4), false, "第 4 回合结束不应判定");
  assert.equal(atRound(5), true, "第 5 回合结束应判定");
  assert.equal(atRound(6), false, "第 6 回合及以后不应再判定");
});

test("独占星系的部队在后勤阶段夺取控制权", () => {
  const st = game(15, "2,7");
  const int = need(st.units.find((u) => u.type === "INT"));
  int.hex = "1,2"; // 中立星系
  assert.equal(st.control["1,2"], undefined);
  act(st, "empire", { t: "pass" });
  act(st, "rebel", { t: "pass" });
  assert.equal(st.control["1,2"], "empire");
});

test("有敌军驻守的星系不会被舰队单独夺取", () => {
  const st = game(16, "2,7");
  const int = need(st.units.find((u) => u.type === "INT"));
  int.hex = "6,6"; // 苏尔隆，反抗军有民兵
  act(st, "empire", { t: "pass" });
  act(st, "rebel", { t: "pass" });
  assert.notEqual(st.control["6,6"], "empire");
});

/* ============================ 基地机制 ============================ */

test("帝国靠近基地 1 格即暴露位置", () => {
  const st = game(17, "2,7");
  const int = need(st.units.find((u) => u.type === "INT"));
  const base = hexAt("2,7");
  const nb = need(empireStrikesNeighbors(base.q, base.r)[0]);
  int.hex = nb.key;
  act(st, "empire", { t: "pass" });
  act(st, "rebel", { t: "pass" });
  assert.equal(st.baseRevealed, true);
  assert.equal(empireStrikesView(st, "empire").rebelBase, "2,7");
});

test("反抗军可花 3 CP 转移基地（仅一次）", () => {
  const st = game(18, "0,5");
  st.cp.rebel = 6;
  st.turn = "rebel";
  act(st, "rebel", { t: "relocate", hex: "5,7" });
  assert.equal(st.rebelBase, "5,7");
  assert.equal(st.cp.rebel, 3);
  act(st, "empire", { t: "pass" });
  st.cp.rebel = 6;
  st.turn = "rebel";
  assert.throws(() => act(st, "rebel", { t: "relocate", hex: "0,3" }), /只能转移一次/);
});

test("基地暴露后无法转移", () => {
  const st = game(19, "0,5");
  st.baseRevealed = true;
  st.turn = "rebel";
  st.cp.rebel = 6;
  assert.throws(() => act(st, "rebel", { t: "relocate", hex: "5,7" }), /已暴露/);
});

test("不能把基地转移到帝国控制的星系", () => {
  const st = game(23, "0,5");
  st.control["5,7"] = "empire";
  st.turn = "rebel";
  st.cp.rebel = 6;
  assert.throws(() => act(st, "rebel", { t: "relocate", hex: "5,7" }), /帝国控制/);
  assert.equal(st.rebelBase, "0,5", "基地应保持原样");
  assert.equal(st.phase, "play");
});

/* ============================ 迷雾与安全 ============================ */

test("视图不泄露敌方隐藏单位坐标", () => {
  const st = game(20, "0,5");
  const v = empireStrikesView(st, "empire");
  assert.equal(v.units.filter((u) => u.side === "rebel").length, 0);
  assert.equal(v.rebelBase, null);
  // 契约：engine 视图不再带 chat（聊天走派对房间）
  assert.equal("chat" in v, false);
  assert.equal("chat" in st, false);
  // 视野内出现的敌军单位必须位于 vis 集合内
  for (const u of v.units) if (u.side !== "empire") assert.ok(v.vis.includes(u.hex), `${u.hex} 不在视野内`);
});

test("结束的游戏拒绝继续行动", () => {
  const st = game(21, "0,5");
  act(st, "empire", { t: "concede" });
  assert.equal(st.phase, "over");
  assert.equal(st.winner, "rebel");
  assert.throws(() => act(st, "empire", { t: "pass" }), /结束/);
});

/* ============================ 模糊测试：随机对局 ============================ */

test("随机对局 40 局全部正常结束且满足不变量", () => {
  const results: Record<"empire" | "rebel" | "draw" | "hang", number> = {
    empire: 0,
    rebel: 0,
    draw: 0,
    hang: 0,
  };
  for (let i = 0; i < 40; i++) {
    const { st, steps } = randomGame(1000 + i);
    assert.ok(steps < 4000, `seed=${1000 + i} 步数异常 ${steps}`);
    if (st.phase !== "over") {
      results.hang++;
      continue;
    }
    assert.ok(st.winner, `seed=${1000 + i} 已结束但没有胜者`);
    results[st.winner]++;
    assert.ok(st.stats.kills.empire + st.stats.kills.rebel >= 0);
    assert.ok(st.round <= 10);
    checkInvariants(st, `seed=${1000 + i} final`);
  }
  console.log("    结果分布:", JSON.stringify(results));
  assert.equal(results.hang, 0, "存在无法结束的对局");
});

test("对局中每步都能安全生成视图", () => {
  const { st } = randomGame(4242, (state, step) => {
    for (const side of ["empire", "rebel"] as const) {
      const v = empireStrikesView(state, side);
      assert.equal(v.you, side);
      assert.ok(Array.isArray(v.units));
      assert.ok(v.log.length <= 120, `step=${step} log 未裁剪`);
      assert.ok(v.round >= 1 && v.round <= EMPIRE_MAX_ROUND);
      for (const u of v.units) {
        assert.ok(EMPIRE_MAP_INDEX[u.hex], `step=${step} 视图坐标非法 ${u.hex}`);
        assert.ok(u.hp > 0, `step=${step} 视图出现死亡单位`);
        assert.ok(u.hp <= u.maxHp, `step=${step} 耐久超过上限`);
      }
      // 房间视图类型（shared/party.ts 依赖）
      const roomView: EmpireRoomView = { you: side, state: v };
      assert.equal(roomView.you, side);
    }
  });
  assert.equal(st.phase, "over");
  const finalView = empireStrikesView(st, "empire");
  assert.ok(Array.isArray(finalView.units));
  assert.equal(finalView.you, "empire");
  assert.ok(finalView.vis.length > 0);
});
