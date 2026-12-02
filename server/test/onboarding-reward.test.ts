/**
 * 注册后第一屏（onboarding）+ 情侣绑定奖励 服务端验收测试。
 *
 * 覆盖契约：
 * a. 注册新用户 onboardingSeen=false；demo 登录 / 老账号 true；
 *    POST /api/me/onboarding-seen 后 /api/me 变 true（幂等、持久化）。
 * b. 两个新用户绑情侣：响应带 reward（15 币 + bonded 限定主题），双方各 +15；
 *    金币明细 / DB 里 ref 一致。
 * c. 兄弟模式（非情侣）绑定：不返回 reward、不发币。
 * d. 同一对重复发奖不会重复入账（同一 ref 永久一次）。
 *
 * 测试库放系统临时目录，不碰 .data/dev.db，也不和别的测试文件共用端口。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  COUPLE_BIND_REWARD_COINS,
  LIMITED_COUPLE_THEME_ID,
  RELATIONSHIP_MODE_MAP,
} from "../../shared/relationships.ts";
import { coupleBindRewardRef, grantCoupleBindReward } from "../src/coupleRewards.ts";
import { getRelationshipState } from "../src/db.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
let phoneSeq = 0;

type Account = { token: string; id: string; name: string; phone: string };

async function loginDemo(phone: string): Promise<Account> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(response.status, 200, `demo login ${phone} failed`);
  const data = (await response.json()) as { token: string; user: any };
  return {
    token: data.token,
    id: data.user.id,
    name: data.user.name,
    phone: data.user.phone,
  };
}

/** 注册一个全新账号；返回注册响应里的完整本人 User，方便断言 onboardingSeen。 */
async function registerFresh(
  prefix = "新朋友",
): Promise<Account & { user: any }> {
  phoneSeq += 1;
  const phone = `1993${String(phoneSeq).padStart(7, "0")}`;
  const name = `${prefix}${phoneSeq}`;
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  assert.equal(response.status, 200, `register ${phone} failed`);
  const data = (await response.json()) as { token: string; user: any };
  return { token: data.token, id: data.user.id, name: data.user.name, phone, user: data.user };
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

async function summary(token: string): Promise<any> {
  const response = await request(token, "GET", "/api/coins/summary");
  assert.equal(response.status, 200);
  return response.data;
}

async function transactions(token: string): Promise<any[]> {
  const response = await request(token, "GET", "/api/coins/transactions");
  assert.equal(response.status, 200);
  return response.data.items as any[];
}

async function invite(account: Account, mode = "couple"): Promise<string> {
  const response = await request(account.token, "POST", "/api/relationships/invite", {
    mode,
  });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data.code;
}

/** 直接查某个 ref 的流水行（接口不下发 ref，幂等性从 DB 侧断言）。 */
function coinTxByRef(userId: string, ref: string): any {
  return app.db
    .prepare(
      "SELECT amount, reason, detail FROM coin_transactions WHERE user_id = ? AND ref = ?",
    )
    .get(userId, ref) as any;
}

function coupleBindTxCount(userId: string): number {
  const row = app.db
    .prepare(
      "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ? AND reason = 'couple_bind'",
    )
    .get(userId) as any;
  return Number(row?.n ?? 0);
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-onboarding-reward-"));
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

test("a. 注册新用户 onboardingSeen=false；老账号 true；标记接口持久化", async () => {
  // 老账号（seed 的演示用户）默认已看过第一屏。
  const demo = await loginDemo("13800000001");
  const demoMe = await request(demo.token, "GET", "/api/me");
  assert.equal(demoMe.status, 200);
  assert.equal(demoMe.data.user.onboardingSeen, true);

  // 新注册：注册响应直接带 onboardingSeen=false。
  const fresh = await registerFresh("首屏");
  assert.equal(fresh.user.onboardingSeen, false);

  const me = await request(fresh.token, "GET", "/api/me");
  assert.equal(me.status, 200);
  assert.equal(me.data.user.onboardingSeen, false);
  // bootstrap 的 me 是完整本人 User，也要带这个字段（客户端首屏判断用）。
  const bootstrap = await request(fresh.token, "GET", "/api/bootstrap");
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrap.data.me.onboardingSeen, false);

  // 看完第一屏：标记一次后 /api/me 变 true；重复调用幂等。
  const marked = await request(fresh.token, "POST", "/api/me/onboarding-seen");
  assert.equal(marked.status, 200);
  assert.equal(marked.data.user.id, fresh.id);
  assert.equal(marked.data.user.onboardingSeen, true);

  const after = await request(fresh.token, "GET", "/api/me");
  assert.equal(after.data.user.onboardingSeen, true);
  const markedAgain = await request(fresh.token, "POST", "/api/me/onboarding-seen");
  assert.equal(markedAgain.status, 200);
  assert.equal(markedAgain.data.user.onboardingSeen, true);

  // 登录（密码）返回的也是同一个持久化标记，而不是「每次登录都重弹」。
  const relogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: fresh.phone, password: TEST_PASSWORD }),
  });
  assert.equal(relogin.status, 200);
  const reloginData = (await relogin.json()) as { user: any };
  assert.equal(reloginData.user.onboardingSeen, true);

  // DB 里也只有一列标记，没有额外流水副作用。
  const row = app.db
    .prepare("SELECT onboarding_seen FROM users WHERE id = ?")
    .get(fresh.id) as any;
  assert.equal(Number(row.onboarding_seen), 1);
});

test("b. 情侣首次绑定：双方各 +15 币，响应带限定主题 reward", async () => {
  // 共享定义：限定主题在情侣主题列表里，数值只有一份。
  const bonded = RELATIONSHIP_MODE_MAP.couple.themes.find(
    (theme) => theme.id === LIMITED_COUPLE_THEME_ID,
  );
  assert.ok(bonded, "情侣主题列表里应有 bonded 限定主题");
  assert.equal(bonded.label, "心泡（限定）");
  assert.equal(COUPLE_BIND_REWARD_COINS, 15);

  const a = await registerFresh("情侣甲");
  const b = await registerFresh("情侣乙");

  // 绑定前双方金币账户只有新手礼 50。
  const aBefore = await summary(a.token);
  const bBefore = await summary(b.token);
  assert.equal(aBefore.balance, 50);
  assert.equal(aBefore.lifetimeEarned, 50);
  assert.equal(bBefore.balance, 50);
  assert.equal(bBefore.lifetimeEarned, 50);

  const code = await invite(a);
  const bound = await request(b.token, "POST", "/api/relationships/bind", { code });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  assert.equal(bound.data.relationship.active, true);
  assert.equal(bound.data.relationship.mode, "couple");
  // 奖励只随绑定响应下发；服务端不自动改主题（绑定后仍是默认 rose）。
  assert.deepEqual(bound.data.reward, {
    coins: COUPLE_BIND_REWARD_COINS,
    themeId: LIMITED_COUPLE_THEME_ID,
    themeLabel: "心泡（限定）",
  });
  assert.equal(bound.data.relationship.theme, "rose");

  // 双方余额各 +15（新手礼 50 → 65），今日任务里 couple_bind 记为完成。
  for (const account of [a, b]) {
    const after = await summary(account.token);
    assert.equal(after.balance, 65);
    assert.equal(after.lifetimeEarned, 65);
    assert.equal(after.todayEarned, 15);
    const rule = after.rules.find((item: any) => item.id === "couple_bind");
    assert.ok(rule, "金币规则表里应有 couple_bind");
    assert.equal(rule.label, "绑定另一半");
    assert.equal(rule.amount, 15);
    assert.equal(rule.dailyCap, 15);
    assert.equal(rule.earnedToday, 15);
    assert.equal(rule.complete, true);

    const items = await transactions(account.token);
    const reward = items.find((item) => item.reason === "couple_bind");
    assert.ok(reward, "金币明细里应有情侣绑定奖励");
    assert.equal(reward.amount, 15);
    assert.equal(reward.detail, "情侣绑定奖励");
    assert.equal(reward.label, "绑定另一半");
  }

  // 双方流水用同一个 ref（服务端按 (user_id, ref) 去重）。
  const ref = coupleBindRewardRef(a.id, b.id);
  assert.equal(ref, coupleBindRewardRef(b.id, a.id));
  for (const account of [a, b]) {
    const tx = coinTxByRef(account.id, ref);
    assert.ok(tx, `用户 ${account.id} 缺少 ref=${ref} 的奖励流水`);
    assert.equal(Number(tx.amount), COUPLE_BIND_REWARD_COINS);
    assert.equal(String(tx.reason), "couple_bind");
    assert.equal(String(tx.detail), "情侣绑定奖励");
  }

  // 限定主题已加入情侣可选主题：客户端拿到 reward 后可以自己 PATCH 应用。
  // （服务端不自动改主题，绑定响应里的 theme 仍是默认 rose，见上面的断言。）
  const applied = await request(b.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    theme: LIMITED_COUPLE_THEME_ID,
  });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  assert.equal(applied.data.relationship.theme, LIMITED_COUPLE_THEME_ID);
});

test("c. 兄弟模式绑定：不返回 reward，也不发币", async () => {
  const c = await registerFresh("兄弟丙");
  const d = await registerFresh("兄弟丁");
  const code = await invite(c, "bro");
  const bound = await request(d.token, "POST", "/api/relationships/bind", { code });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  assert.equal(bound.data.relationship.active, true);
  assert.equal(bound.data.relationship.mode, "bro");
  // JSON 里不出现 reward 字段；不进情侣奖励分支。
  assert.equal("reward" in bound.data, false);
  assert.equal(bound.data.reward, undefined);

  for (const account of [c, d]) {
    const after = await summary(account.token);
    assert.equal(after.balance, 50);
    assert.equal(after.lifetimeEarned, 50);
    assert.equal(after.todayEarned, 0);
    const rule = after.rules.find((item: any) => item.id === "couple_bind");
    assert.equal(rule.earnedToday, 0);
    assert.equal(coupleBindTxCount(account.id), 0);
    assert.equal(
      (await transactions(account.token)).some(
        (item) => item.reason === "couple_bind",
      ),
      false,
    );
  }
});

test("d. 同一对永久只发一次：重复调用 grantCoupleBindReward 不会重复入账", async () => {
  const e = await registerFresh("幂等戊");
  const f = await registerFresh("幂等己");
  const code = await invite(e);
  const bound = await request(f.token, "POST", "/api/relationships/bind", { code });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  assert.equal(bound.data.reward.coins, COUPLE_BIND_REWARD_COINS);

  // 双方各 1 条 couple_bind 流水、余额 65。
  for (const account of [e, f]) {
    assert.equal(coupleBindTxCount(account.id), 1);
    assert.equal((await summary(account.token)).balance, 65);
  }

  // 再次调用发奖（模拟解绑重绑 / 重复触发）：双方都已发过，返回 null 且不入账。
  const state = getRelationshipState(app.db, f.id, "couple");
  assert.equal(state.active, true);
  const againAsBinder = grantCoupleBindReward(app.db, null, state, f.id);
  assert.equal(againAsBinder, null);
  const againAsPartner = grantCoupleBindReward(app.db, null, state, e.id);
  assert.equal(againAsPartner, null);

  for (const account of [e, f]) {
    assert.equal(coupleBindTxCount(account.id), 1);
    const after = await summary(account.token);
    assert.equal(after.balance, 65);
    assert.equal(after.lifetimeEarned, 65);
  }

  // 非情侣模式传进来也直接返回 null（不发币）。
  const broState = { ...state, mode: "bro" as const };
  assert.equal(grantCoupleBindReward(app.db, null, broState, f.id), null);
  // 未生效的关系同样不发。
  assert.equal(
    grantCoupleBindReward(app.db, null, { active: false, mode: "couple" }, f.id),
    null,
  );
});

test("e. 旧 /api/couple/bind 字段名不变，也追加 reward", async () => {
  const g = await registerFresh("旧接口");
  const h = await registerFresh("旧接口");
  const inviteRes = await request(g.token, "POST", "/api/couple/invite", {});
  assert.equal(inviteRes.status, 200);
  const bound = await request(h.token, "POST", "/api/couple/bind", {
    code: inviteRes.data.code,
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  // 兼容契约：老客户端读 data.couple，新客户端额外读 data.reward。
  assert.equal(bound.data.relationship, undefined);
  assert.equal(bound.data.couple.active, true);
  assert.equal(bound.data.couple.mode, "couple");
  assert.equal(bound.data.reward.coins, COUPLE_BIND_REWARD_COINS);
  assert.equal(bound.data.reward.themeId, LIMITED_COUPLE_THEME_ID);
  assert.equal((await summary(g.token)).balance, 65);
  assert.equal((await summary(h.token)).balance, 65);
});
