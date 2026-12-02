/**
 * 情侣新手 3 步任务 · 服务端契约测试。
 *
 * 契约：dsh-scratchpad/couple-newbie-tasks-contract.md §2 / §3.7
 * 覆盖 7 组用例：
 *   1. 绑定后状态（boundAt / anniversaryConfirmed=false / 无 nicknames）
 *   2. 昵称单人设置（规范化 + 对称映射）
 *   3. 昵称双向（两个 key 镜像一致；改主题 / 已读不影响昵称）
 *   4. 昵称校验 / 清除（超 12 码点 / 空串 / null / 非情侣模式 / 未绑定）
 *   5. 纪念日确认（合法日期记确认时间；只改主题保持；null 取消；非法日期保持）
 *   6. 迁移 / 旧行兼容（3 个新列 + 老库 openDb 迁移 + 只有旧列的 settings 行）
 *   7. 解绑后（关系清空；换模式 / 换人重绑不串昵称与确认状态）
 *
 * 测试库放系统临时目录，不碰 .data/ 下的 dev 库；手机号段用 186，
 * 和其它测试文件（138 / 139 / 199 段）错开，避免将来合并测试库时撞号。
 */
import { coinDayKey } from "../../shared/coins.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  COUPLE_NEWBIE_WINDOW_DAYS,
  COUPLE_NICKNAME_MAX,
} from "../../shared/relationships.ts";
import { getRelationshipState, openDb } from "../src/db.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "couple-tasks-pass-123";
const DAY = 24 * 60 * 60 * 1000;
let phoneSeq = 0;

type Account = { token: string; id: string; name: string; phone: string };

/** 注册一个全新账号（不复用任何 seed 账号，避免互相污染关系数据）。 */
async function registerFresh(prefix = "任务"): Promise<Account> {
  phoneSeq += 1;
  const phone = `186${String(phoneSeq).padStart(8, "0")}`;
  const name = `${prefix}${phoneSeq}`;
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  assert.equal(response.status, 200, `register ${phone} failed`);
  const data = (await response.json()) as { token: string; user: any };
  return { token: data.token, id: data.user.id, name: data.user.name, phone };
}

async function request(
  token: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<{ status: number; data: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let data: any = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }
  return { status: response.status, data };
}

async function bootstrap(account: Account): Promise<any> {
  const response = await request(account.token, "GET", "/api/bootstrap");
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

async function coupleOf(account: Account): Promise<any> {
  const response = await request(account.token, "GET", "/api/couple");
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data.couple;
}

async function invite(account: Account, mode = "couple"): Promise<string> {
  const response = await request(
    account.token,
    "POST",
    "/api/relationships/invite",
    { mode },
  );
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data.code;
}

/** A 生成邀请码、B 用邀请码绑定情侣；返回绑定响应里的 relationship。 */
async function bindCouple(inviter: Account, binder: Account): Promise<any> {
  const code = await invite(inviter);
  const response = await request(binder.token, "POST", "/api/relationships/bind", {
    code,
  });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.equal(response.data.relationship.active, true);
  return response.data.relationship;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-couple-newbie-tasks-"));
  app = createApp({ dbPath: path.join(tmp, "test.db") });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("1. 绑定后状态：boundAt / anniversaryConfirmed=false / 无 nicknames；bootstrap 与 direct 会话同步", async () => {
  const a = await registerFresh("绑定甲");
  const b = await registerFresh("绑定乙");
  const before = Date.now();
  const relationship = await bindCouple(a, b);
  const after = Date.now();

  assert.equal(relationship.mode, "couple");
  assert.equal(typeof relationship.boundAt, "number");
  assert.ok(
    relationship.boundAt >= before && relationship.boundAt <= after,
    `boundAt 应为本次绑定时间（before=${before} boundAt=${relationship.boundAt} after=${after}）`,
  );
  // 刚绑定 → 在 7 天新手窗口内（客户端据此展示 3 步任务卡）。
  assert.ok(
    Date.now() - relationship.boundAt <= COUPLE_NEWBIE_WINDOW_DAYS * DAY,
    "刚绑定的关系应在新手窗口内",
  );
  assert.equal(relationship.anniversaryConfirmed, false);
  assert.equal("nicknames" in relationship, false);
  // 旧行为不变：绑定默认纪念日 = 今天（与 bindWithCode 一样用 UTC 日期），但不算「确认」。
  assert.equal(relationship.anniversary, coinDayKey());

  for (const account of [a, b]) {
    const couple = await coupleOf(account);
    assert.equal(couple.active, true);
    assert.equal(couple.boundAt, relationship.boundAt);
    assert.equal(couple.anniversaryConfirmed, false);
    assert.equal("nicknames" in couple, false);
  }

  // bootstrap 三处：couple / relationships / direct 会话里的 couple 都要带新字段。
  const aBootstrap = await bootstrap(a);
  assert.equal(aBootstrap.couple.boundAt, relationship.boundAt);
  assert.equal(aBootstrap.couple.anniversaryConfirmed, false);
  assert.equal("nicknames" in aBootstrap.couple, false);
  const listed = aBootstrap.relationships.find(
    (item: any) => item.active && item.mode === "couple",
  );
  assert.ok(listed, "bootstrap.relationships 里应有情侣关系");
  assert.equal(listed.boundAt, relationship.boundAt);
  assert.equal(listed.anniversaryConfirmed, false);
  assert.equal("nicknames" in listed, false);
  const direct = aBootstrap.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === b.id,
  );
  assert.ok(direct, "bootstrap.conversations 里应有和 B 的单聊");
  assert.equal(direct.isPartner, true);
  assert.equal(direct.couple.boundAt, relationship.boundAt);
  assert.equal(direct.couple.anniversaryConfirmed, false);
  assert.equal("nicknames" in direct.couple, false);
});

test("2. 昵称单人设置：规范化后写入，双端看到同一个 userId→昵称映射", async () => {
  const a = await registerFresh("昵称甲");
  const b = await registerFresh("昵称乙");
  await bindCouple(a, b);

  // 前后 / 连续空白被规范化（normalizeCoupleNickname：折叠 + trim）。
  const patched = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "  宝宝  ",
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.deepEqual(patched.data.relationship.nicknames, { [a.id]: "宝宝" });

  // B 视角看到同样的映射：nicknames 是 userId→昵称的对称对象，不是「我的 / TA 的」。
  assert.deepEqual((await coupleOf(b)).nicknames, { [a.id]: "宝宝" });
  assert.deepEqual((await coupleOf(a)).nicknames, { [a.id]: "宝宝" });
  // bootstrap 里的关系与会话同样下发（客户端首屏就能用）。
  const bBootstrap = await bootstrap(b);
  assert.deepEqual(bBootstrap.couple.nicknames, { [a.id]: "宝宝" });
  const bDirect = bBootstrap.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === a.id,
  );
  assert.ok(bDirect);
  assert.deepEqual(bDirect.couple.nicknames, { [a.id]: "宝宝" });

  // 没设置过昵称的一方不产生空 key。
  assert.deepEqual(Object.keys(patched.data.relationship.nicknames), [a.id]);
});

test("3. 昵称双向：双方各一个 key、镜像一致；改主题 / 已读不碰昵称", async () => {
  const a = await registerFresh("双向甲");
  const b = await registerFresh("双向乙");
  await bindCouple(a, b);

  const aSet = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "宝宝",
  });
  assert.equal(aSet.status, 200, JSON.stringify(aSet.data));
  // B 走旧接口 /api/couple/settings 设置自己的昵称，验证两个 PATCH 路由都透传 nickname。
  const bSet = await request(b.token, "PATCH", "/api/couple/settings", {
    nickname: "亲爱的",
  });
  assert.equal(bSet.status, 200, JSON.stringify(bSet.data));

  const expected: Record<string, string> = {
    [a.id]: "宝宝",
    [b.id]: "亲爱的",
  };
  assert.deepEqual(bSet.data.couple.nicknames, expected);
  // 双端镜像一致：同一份 userId→昵称对象，双方各 1 个 key。
  assert.deepEqual((await coupleOf(a)).nicknames, expected);
  assert.deepEqual((await coupleOf(b)).nicknames, expected);
  assert.deepEqual(
    Object.keys((await coupleOf(a)).nicknames).sort(),
    [a.id, b.id].sort(),
  );

  // 改主题 / 已读（未传 nickname）：昵称两列都保留，不会被抹掉。
  const themeChanged = await request(
    a.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "couple", theme: "ink", readReceipts: false },
  );
  assert.equal(themeChanged.status, 200, JSON.stringify(themeChanged.data));
  assert.equal(themeChanged.data.relationship.theme, "ink");
  assert.equal(themeChanged.data.relationship.readReceipts, false);
  assert.deepEqual(themeChanged.data.relationship.nicknames, expected);
  assert.deepEqual((await coupleOf(b)).nicknames, expected);
});

test("4. 昵称校验 / 清除：超 12 码点 400；空串 / null 清除；非情侣模式 / 未绑定 400", async () => {
  const a = await registerFresh("校验甲");
  const b = await registerFresh("校验乙");
  await bindCouple(a, b);

  // 超过 12 个码点 → 400，文案明确上限。
  const tooLong = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "一".repeat(COUPLE_NICKNAME_MAX + 1),
  });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.data.error, "情侣昵称最多 12 个字");
  assert.match(String(tooLong.data.error), /12/);

  // 正好 12 个码点合法；emoji 按码点算（12 个 emoji 可以）。
  const emoji12 = "😀".repeat(COUPLE_NICKNAME_MAX);
  const boundary = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: emoji12,
  });
  assert.equal(boundary.status, 200, JSON.stringify(boundary.data));
  assert.equal(boundary.data.relationship.nicknames[a.id], emoji12);

  // 非 string / null 的 nickname 当作未传：保持原值，不会误清除。
  const weird = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: 456,
  });
  assert.equal(weird.status, 200, JSON.stringify(weird.data));
  assert.equal(weird.data.relationship.nicknames[a.id], emoji12);

  // "" = 清除我这一列；B 没设置 → 整个 nicknames 字段消失。
  const emptyCleared = await request(
    a.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "couple", nickname: "" },
  );
  assert.equal(emptyCleared.status, 200);
  assert.equal("nicknames" in emptyCleared.data.relationship, false);

  // 全空白 = 清除。
  await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "宝宝",
  });
  const blankCleared = await request(
    a.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "couple", nickname: "   " },
  );
  assert.equal(blankCleared.status, 200);
  assert.equal("nicknames" in blankCleared.data.relationship, false);

  // null = 清除。
  await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "宝宝",
  });
  const nullCleared = await request(
    a.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "couple", nickname: null },
  );
  assert.equal(nullCleared.status, 200);
  assert.equal("nicknames" in nullCleared.data.relationship, false);

  // 只清我这一列，不影响对方：B 设置后 A 清除，B 的昵称仍在。
  const bSet = await request(b.token, "PATCH", "/api/couple/settings", {
    nickname: "亲爱的",
  });
  assert.deepEqual(bSet.data.couple.nicknames, { [b.id]: "亲爱的" });
  await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "宝宝",
  });
  const aCleared = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: null,
  });
  assert.deepEqual(aCleared.data.relationship.nicknames, { [b.id]: "亲爱的" });

  // 兄弟模式不允许设置情侣昵称。
  const c = await registerFresh("兄弟甲");
  const d = await registerFresh("兄弟乙");
  const broCode = await invite(c, "bro");
  const broBound = await request(d.token, "POST", "/api/relationships/bind", {
    code: broCode,
  });
  assert.equal(broBound.status, 200, JSON.stringify(broBound.data));
  const broNickname = await request(c.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    nickname: "兄弟专属",
  });
  assert.equal(broNickname.status, 400);
  assert.equal(broNickname.data.error, "只有情侣空间可以设置情侣昵称");
  // 非情侣模式的实时关系状态里也不出现 nicknames。
  const cBoot = await bootstrap(c);
  const broState = cBoot.relationships.find((item: any) => item.mode === "bro");
  assert.ok(broState, "bootstrap.relationships 里应有兄弟关系");
  assert.equal("nicknames" in broState, false);

  // 未绑定 → 沿用现有「你还没有绑定 X 关系」分支。
  const lone = await registerFresh("未绑");
  const unboundCouple = await request(
    lone.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "couple", nickname: "宝宝" },
  );
  assert.equal(unboundCouple.status, 400);
  assert.equal(unboundCouple.data.error, "你还没有绑定情侣关系");
  const unboundBro = await request(lone.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    nickname: "宝宝",
  });
  assert.equal(unboundBro.status, 400);
  assert.equal(unboundBro.data.error, "你还没有绑定兄弟关系");
});

test("5. 纪念日确认：合法日期记确认时间；只改主题保持；null 取消；非法日期保持", async () => {
  const a = await registerFresh("纪念日甲");
  const b = await registerFresh("纪念日乙");
  await bindCouple(a, b);
  assert.equal((await coupleOf(a)).anniversaryConfirmed, false);

  // 合法 YYYY-MM-DD → 写入 anniversary 并记下确认时间。
  const confirmed = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    anniversary: "2025-05-20",
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
  assert.equal(confirmed.data.relationship.anniversary, "2025-05-20");
  assert.equal(confirmed.data.relationship.anniversaryConfirmed, true);
  // since / days 按新纪念日算（与 getRelationshipState 的 anchor 规则一致）。
  const anchor = Date.parse("2025-05-20T00:00:00+08:00");
  assert.equal(confirmed.data.relationship.since, anchor);
  const expectedDays = Math.max(
    1,
    Math.floor((Date.now() - anchor) / DAY) + 1,
  );
  assert.equal(confirmed.data.relationship.days, expectedDays);
  // 纪念日是共享一步：B 视角同样已确认。
  const bState = await coupleOf(b);
  assert.equal(bState.anniversaryConfirmed, true);
  assert.equal(bState.anniversary, "2025-05-20");

  // 只改主题 / 已读：确认状态保持。
  const themeOnly = await request(b.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    theme: "mist",
    readReceipts: true,
  });
  assert.equal(themeOnly.status, 200, JSON.stringify(themeOnly.data));
  assert.equal(themeOnly.data.relationship.anniversaryConfirmed, true);
  assert.equal(themeOnly.data.relationship.anniversary, "2025-05-20");

  // 非法日期沿用旧行为「保持 current」，也不能把 confirmed 改掉；
  // 旧接口 /api/couple/settings 同样生效。
  const invalid = await request(a.token, "PATCH", "/api/couple/settings", {
    anniversary: "2024/02/29",
  });
  assert.equal(invalid.status, 200, JSON.stringify(invalid.data));
  assert.equal(invalid.data.couple.anniversary, "2025-05-20");
  assert.equal(invalid.data.couple.anniversaryConfirmed, true);

  // null → 清空纪念日且回到未确认（任务第②步回到未完成）。
  const cleared = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    anniversary: null,
  });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
  assert.equal(cleared.data.relationship.anniversary, undefined);
  assert.equal(cleared.data.relationship.anniversaryConfirmed, false);
  assert.equal((await coupleOf(b)).anniversaryConfirmed, false);

  // 取消确认后只改已读：仍然是未确认。
  const readOnly = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    readReceipts: false,
  });
  assert.equal(readOnly.status, 200);
  assert.equal(readOnly.data.relationship.anniversaryConfirmed, false);
});

test("6. 迁移 / 旧行兼容：新列存在；只有旧列的 settings 行与老库都能读出正确状态", async () => {
  // 新库直接建好 3 列。
  const columns = (
    app.db.prepare("PRAGMA table_info(couple_settings)").all() as any[]
  ).map((row) => row.name);
  for (const column of ["nickname_low", "nickname_high", "anniversary_set_at"]) {
    assert.ok(columns.includes(column), `couple_settings 缺少 ${column}`);
  }

  // 模拟老库行：只有旧列的 couple_settings 行（直接 SQL 写入），读关系状态不报错。
  const a = await registerFresh("旧行甲");
  const b = await registerFresh("旧行乙");
  const bound = await bindCouple(a, b);
  app.db
    .prepare(
      `INSERT OR REPLACE INTO couple_settings
       (binding_id, read_receipts, theme, anniversary, updated_at)
       VALUES (?, 1, 'rose', '2025-05-20', ?)`,
    )
    .run(bound.bindingId, Date.now());

  const state = getRelationshipState(app.db, a.id, "couple");
  assert.equal(state.active, true);
  assert.equal(state.anniversary, "2025-05-20");
  assert.equal(state.anniversaryConfirmed, false);
  assert.equal("nicknames" in state, false);
  assert.equal(typeof state.boundAt, "number");
  const viaHttp = await coupleOf(a);
  assert.equal(viaHttp.anniversaryConfirmed, false);
  assert.equal("nicknames" in viaHttp, false);

  // 真·老库：先造一张没有新列的 couple_settings 表，再走 openDb 的 ensureColumn 迁移。
  const legacyPath = path.join(tmp, "legacy-couple-newbie.db");
  const legacy = new DatabaseSync(legacyPath);
  legacy.exec(`
    CREATE TABLE couple_settings (
      binding_id TEXT PRIMARY KEY,
      read_receipts INTEGER NOT NULL DEFAULT 1,
      theme TEXT NOT NULL DEFAULT 'rose',
      anniversary TEXT,
      updated_at INTEGER NOT NULL
    );
  `);
  legacy.close();

  const db = openDb(legacyPath);
  try {
    const migratedColumns = (
      db.prepare("PRAGMA table_info(couple_settings)").all() as any[]
    ).map((row) => row.name);
    for (const column of ["nickname_low", "nickname_high", "anniversary_set_at"]) {
      assert.ok(
        migratedColumns.includes(column),
        `老库迁移后缺少 ${column}`,
      );
    }

    // 老行（迁移前只有旧列）补列后默认 NULL：不报错、nicknames 缺省、confirmed=false。
    const boundAt = Date.parse("2025-06-01T12:00:00+08:00");
    for (const [id, phone, name] of [
      ["u_task_legacy_a", "18699000001", "旧甲"],
      ["u_task_legacy_b", "18699000002", "旧乙"],
    ]) {
      db.prepare(
        `INSERT INTO users (id, phone, name, avatar_color, bio, created_at)
         VALUES (?, ?, ?, '#112233', '', ?)`,
      ).run(id, phone, name, boundAt);
    }
    db.prepare(
      `INSERT INTO couple_bindings
       (id, user_low, user_high, status, mode, initiated_by, created_at, bound_at)
       VALUES ('b_task_legacy', 'u_task_legacy_a', 'u_task_legacy_b',
               'active', 'couple', 'u_task_legacy_a', ?, ?)`,
    ).run(boundAt, boundAt);
    db.prepare(
      `INSERT INTO couple_settings
       (binding_id, read_receipts, theme, anniversary, updated_at)
       VALUES ('b_task_legacy', 1, 'rose', '2025-05-20', ?)`,
    ).run(boundAt);

    const legacyState = getRelationshipState(db, "u_task_legacy_a", "couple");
    assert.equal(legacyState.active, true);
    assert.equal(legacyState.partner!.id, "u_task_legacy_b");
    assert.equal(legacyState.anniversary, "2025-05-20");
    assert.equal(legacyState.anniversaryConfirmed, false);
    assert.equal("nicknames" in legacyState, false);
    assert.equal(legacyState.boundAt, boundAt);
    const row = db
      .prepare(
        `SELECT nickname_low, nickname_high, anniversary_set_at
         FROM couple_settings WHERE binding_id = 'b_task_legacy'`,
      )
      .get() as any;
    assert.equal(row.nickname_low, null);
    assert.equal(row.nickname_high, null);
    assert.equal(row.anniversary_set_at, null);
  } finally {
    db.close();
  }
});

test("7. 解绑后：关系清空；换模式 / 换人重绑不串昵称与纪念日确认", async () => {
  const a = await registerFresh("解绑甲");
  const b = await registerFresh("解绑乙");
  await bindCouple(a, b);
  await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "宝宝",
  });
  await request(b.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    nickname: "亲爱的",
  });
  await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    anniversary: "2025-05-20",
  });

  const unbound = await request(a.token, "POST", "/api/relationships/unbind", {
    mode: "couple",
  });
  assert.equal(unbound.status, 200, JSON.stringify(unbound.data));
  assert.equal(unbound.data.relationship.active, false);

  // 解绑后 GET /api/couple 回到 active:false，bootstrap.relationships 为空。
  const aCouple = await coupleOf(a);
  assert.equal(aCouple.active, false);
  assert.equal("nicknames" in aCouple, false);
  assert.deepEqual((await bootstrap(a)).relationships, []);
  assert.deepEqual((await bootstrap(b)).relationships, []);

  // 换一种模式马上重绑（冷却只针对同一对 + 同一模式）：不串旧情侣昵称 / 确认状态。
  const broCode = await invite(b, "bro");
  const broBound = await request(a.token, "POST", "/api/relationships/bind", {
    code: broCode,
  });
  assert.equal(broBound.status, 200, JSON.stringify(broBound.data));
  assert.equal(broBound.data.relationship.mode, "bro");
  assert.equal("nicknames" in broBound.data.relationship, false);
  assert.equal(broBound.data.relationship.anniversaryConfirmed, false);
  const broState = (await bootstrap(a)).relationships.find(
    (item: any) => item.mode === "bro",
  );
  assert.ok(broState, "bootstrap.relationships 里应有新的兄弟关系");
  assert.equal("nicknames" in broState, false);
  assert.equal(broState.anniversaryConfirmed, false);

  // 换人重绑情侣：新的一段关系同样不带旧昵称 / 旧确认。
  const broUnbound = await request(a.token, "POST", "/api/relationships/unbind", {
    mode: "bro",
  });
  assert.equal(broUnbound.status, 200, JSON.stringify(broUnbound.data));
  const c = await registerFresh("解绑丙");
  const coupleCode = await invite(c);
  const rebound = await request(a.token, "POST", "/api/relationships/bind", {
    code: coupleCode,
  });
  assert.equal(rebound.status, 200, JSON.stringify(rebound.data));
  assert.equal(rebound.data.relationship.mode, "couple");
  assert.equal("nicknames" in rebound.data.relationship, false);
  assert.equal(rebound.data.relationship.anniversaryConfirmed, false);
  assert.equal((await coupleOf(a)).nicknames, undefined);
  // B 依旧单身，不会看到 A 的新关系。
  assert.equal((await coupleOf(b)).active, false);
});
