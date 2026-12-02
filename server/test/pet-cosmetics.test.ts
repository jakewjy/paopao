/**
 * 泡泡衣橱服务端单测（AI_PET_SPEC.md §二十一）。
 *
 * 覆盖：目录/免费商品默认拥有、购买扣币+流水+重复 409、余额不足 402、
 * 穿未拥有 403、合法 Look 保存与刷新后保留、坏数据回退默认、
 * 自定义设计保存/同步/最多 8 套/未拥有校验、跨账号隔离。
 *
 * 测试用系统临时目录里的独立 DB + 随机端口，测试后整体清理；
 * 不碰 .data/dev.db、dist 和线上端口。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import {
  PET_COSMETIC_CATALOG,
  PET_LOOK_DEFAULT,
} from "../../shared/petCosmetics.ts";

const TEST_PASSWORD = "test-pass-123";
const PET_REASON = "pet_cosmetic";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";
let userSeq = 0;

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
        name: `衣橱测试 ${phone.slice(-4)}`,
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

/** 每个用例用全新账号，避免余额 / 拥有状态互相污染。 */
async function loginFresh(): Promise<{ token: string; user: any }> {
  userSeq += 1;
  const phone = `136${String(20_000_000 + userSeq).padStart(8, "0")}`;
  return login(phone);
}

async function api(
  token: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let parsed: any = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw;
    }
  }
  return { status: response.status, body: parsed };
}

/** 直接改余额，模拟「用户已经攒够币」；账户必须先通过 GET 懒创建。 */
function topUp(userId: string, balance: number): void {
  app.db
    .prepare("UPDATE coin_accounts SET balance = ? WHERE user_id = ?")
    .run(balance, userId);
}

function petCoinRows(userId: string): any[] {
  return app.db
    .prepare(
      `SELECT amount, balance_after, reason, detail, ref
       FROM coin_transactions
       WHERE user_id = ? AND reason = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(userId, PET_REASON) as any[];
}

function unlockRows(userId: string): any[] {
  return app.db
    .prepare(
      "SELECT item_id, price FROM pet_cosmetic_unlocks WHERE user_id = ?",
    )
    .all(userId) as any[];
}

async function getCosmetics(token: string): Promise<any> {
  const response = await api(token, "GET", "/api/pet/cosmetics");
  assert.equal(response.status, 200);
  return response.body;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-pet-cosmetics-test-"));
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

test("衣橱目录：目录完整、免费商品默认拥有、初始 Look 为默认", async () => {
  const a = await loginFresh();
  const state = await getCosmetics(a.token);

  assert.equal(state.catalog.length, PET_COSMETIC_CATALOG.length);
  assert.ok(state.owned.includes("outfit-uniform"));
  assert.ok(state.owned.includes("headwear-bow"));
  assert.equal(state.owned.includes("outfit-sailor"), false);
  assert.deepEqual(state.look, PET_LOOK_DEFAULT);
  assert.deepEqual(state.customDesigns, []);
  assert.equal(state.allFreeOwned, true);
  // 首次 GET 会懒创建金币账户并给新手礼。
  assert.equal(state.summary.balance, 50);

  // 免费商品不能再「购买」：400，且不扣币。
  const free = await api(a.token, "POST", "/api/pet/cosmetics/unlock", {
    itemId: "headwear-bow",
  });
  assert.equal(free.status, 400);
  assert.match(free.body.error, /免费装扮/);
  assert.equal(petCoinRows(a.user.id).length, 0);

  // 不存在的商品：404。
  const missing = await api(a.token, "POST", "/api/pet/cosmetics/unlock", {
    itemId: "outfit-not-exist",
  });
  assert.equal(missing.status, 404);
});

test("购买装扮：扣币 / 写流水 / 重复 409 / 跨账号隔离", async () => {
  const a = await loginFresh();
  await getCosmetics(a.token);
  topUp(a.user.id, 100);

  const bought = await api(a.token, "POST", "/api/pet/cosmetics/unlock", {
    itemId: "outfit-sailor",
  });
  assert.equal(bought.status, 200);
  assert.equal(bought.body.itemId, "outfit-sailor");
  assert.equal(bought.body.price, 60);
  assert.equal(bought.body.balance, 40);
  assert.ok(bought.body.owned.includes("outfit-sailor"));
  assert.ok(bought.body.owned.includes("headwear-bow"));
  assert.equal(bought.body.summary.balance, 40);
  assert.equal(bought.body.summary.lifetimeSpent, 60);
  assert.deepEqual(bought.body.look, PET_LOOK_DEFAULT);
  assert.deepEqual(bought.body.customDesigns, []);

  const rows = petCoinRows(a.user.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, -60);
  assert.equal(rows[0].balance_after, 40);
  assert.equal(rows[0].detail, "泡泡衣橱 · 水手服");
  assert.equal(rows[0].ref, "pet_cosmetic:outfit-sailor");
  assert.equal(unlockRows(a.user.id).length, 1);
  assert.equal(unlockRows(a.user.id)[0].item_id, "outfit-sailor");

  // 金币明细里 reason / label / detail 都能正确展示。
  const txPage = await api(a.token, "GET", "/api/coins/transactions");
  assert.equal(txPage.status, 200);
  const petTx = txPage.body.items.find(
    (item: any) => item.reason === PET_REASON,
  );
  assert.ok(petTx);
  assert.equal(petTx.label, "泡泡衣橱");
  assert.equal(petTx.detail, "泡泡衣橱 · 水手服");

  // 重复购买：409，余额 / 流水 / 解锁记录都不变。
  const duplicate = await api(a.token, "POST", "/api/pet/cosmetics/unlock", {
    itemId: "outfit-sailor",
  });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.error, /已经拥有/);
  assert.equal(petCoinRows(a.user.id).length, 1);
  assert.equal(unlockRows(a.user.id).length, 1);
  assert.equal((await getCosmetics(a.token)).summary.balance, 40);

  // 另一个账号看不到已购装扮。
  const b = await loginFresh();
  const other = await getCosmetics(b.token);
  assert.equal(other.owned.includes("outfit-sailor"), false);
  assert.deepEqual(other.look, PET_LOOK_DEFAULT);
});

test("余额不足：402（带还差多少），不扣币、不写流水、不写解锁", async () => {
  const a = await loginFresh();
  await getCosmetics(a.token); // 余额 50

  const poor = await api(a.token, "POST", "/api/pet/cosmetics/unlock", {
    itemId: "outfit-stardress", // 180
  });
  assert.equal(poor.status, 402);
  assert.match(poor.body.error, /还差 130 币/);
  assert.match(poor.body.error, /去赚一点/);

  assert.equal(petCoinRows(a.user.id).length, 0);
  assert.equal(unlockRows(a.user.id).length, 0);
  assert.equal((await getCosmetics(a.token)).summary.balance, 50);
});

test("穿戴：免费可穿、未拥有 403、合法 Look 保存并在刷新后保留", async () => {
  const a = await loginFresh();
  await getCosmetics(a.token);

  // 未购买的付费特效不能穿：403，文案指向商城。
  const denied = await api(a.token, "PUT", "/api/pet/cosmetics/look", {
    look: { ...PET_LOOK_DEFAULT, effect: "effect-rainbow-bubbles" },
    customDesigns: [],
  });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error, /先去商城解锁/);

  // 免费头饰直接穿；合法颜色按白名单保存。
  const freeLook = {
    ...PET_LOOK_DEFAULT,
    headwear: "headwear-bow",
    colors: { hair: "#3b2a6b", outfit: "#2f4a72", effect: "#7bdff2" },
  };
  const saved = await api(a.token, "PUT", "/api/pet/cosmetics/look", {
    look: freeLook,
    customDesigns: [],
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.look, freeLook);

  const reread = await getCosmetics(a.token);
  assert.deepEqual(reread.look, freeLook);
  assert.ok(reread.owned.includes("headwear-bow"));
});

test("坏数据：非法 Look 归一化、坏 JSON / 未拥有穿搭读取时回退默认", async () => {
  const a = await loginFresh();
  await getCosmetics(a.token);

  // 非法 item / 调色盘外颜色：归一化到该槽位的免费默认值。
  const normalized = await api(a.token, "PUT", "/api/pet/cosmetics/look", {
    look: {
      outfit: "not-an-item",
      headwear: "also-bad",
      face: 42,
      back: null,
      effect: { evil: true },
      aura: "aura-nope",
      colors: { hair: "#000000", outfit: "blue", effect: "rainbow" },
    },
    customDesigns: "not-an-array",
  });
  assert.equal(normalized.status, 200);
  assert.deepEqual(normalized.body.look, PET_LOOK_DEFAULT);
  assert.deepEqual(normalized.body.customDesigns, []);

  // 直接往库里写坏 JSON：GET 读取时回退默认，不影响服务。
  app.db
    .prepare(
      `INSERT INTO pet_look (user_id, look_json, custom_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         look_json = excluded.look_json,
         custom_json = excluded.custom_json,
         updated_at = excluded.updated_at`,
    )
    .run(a.user.id, "{oops", "[bad", Date.now());
  const broken = await getCosmetics(a.token);
  assert.deepEqual(broken.look, PET_LOOK_DEFAULT);
  assert.deepEqual(broken.customDesigns, []);

  // 手工写入「未拥有」的付费穿搭：读取时整身回退默认，防止绕过商城。
  const paidLook = { ...PET_LOOK_DEFAULT, outfit: "outfit-stardress" };
  app.db
    .prepare("UPDATE pet_look SET look_json = ? WHERE user_id = ?")
    .run(JSON.stringify(paidLook), a.user.id);
  const unowned = await getCosmetics(a.token);
  assert.deepEqual(unowned.look, PET_LOOK_DEFAULT);
});

test("我的设计：保存/同步、最多 8 套、未拥有设计 403", async () => {
  const a = await loginFresh();
  await getCosmetics(a.token);
  // 买一个 40 币的星尘特效（余额 50 → 10）。
  const bought = await api(a.token, "POST", "/api/pet/cosmetics/unlock", {
    itemId: "effect-stardust",
  });
  assert.equal(bought.status, 200);
  assert.equal(bought.body.balance, 10);

  const designs = [
    {
      id: "design-stardust",
      name: "星尘水手",
      look: { ...PET_LOOK_DEFAULT, effect: "effect-stardust" },
      createdAt: 1_700_000_000_000,
    },
    {
      id: "design-daily",
      name: "日常蓝蝶结",
      look: { ...PET_LOOK_DEFAULT, headwear: "headwear-bow" },
      createdAt: 1_700_000_001_000,
    },
  ];
  const saved = await api(a.token, "PUT", "/api/pet/cosmetics/look", {
    look: designs[0].look,
    customDesigns: designs,
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.look, designs[0].look);
  assert.equal(saved.body.customDesigns.length, 2);

  const reread = await getCosmetics(a.token);
  assert.deepEqual(reread.customDesigns, designs);
  assert.deepEqual(reread.look, designs[0].look);

  // 最多 8 套：第 9 套被丢弃。
  const nine = Array.from({ length: 9 }, (_, index) => ({
    id: `design-${index}`,
    name: `设计 ${index + 1}`,
    look: PET_LOOK_DEFAULT,
    createdAt: 1_700_000_100_000 + index,
  }));
  const capped = await api(a.token, "PUT", "/api/pet/cosmetics/look", {
    look: PET_LOOK_DEFAULT,
    customDesigns: nine,
  });
  assert.equal(capped.status, 200);
  assert.equal(capped.body.customDesigns.length, 8);

  // 设计里引用未购买的付费装扮：403，且旧数据不被覆盖。
  const unownedDesign = await api(a.token, "PUT", "/api/pet/cosmetics/look", {
    look: PET_LOOK_DEFAULT,
    customDesigns: [
      {
        id: "design-paid",
        name: "偷穿翅膀",
        look: { ...PET_LOOK_DEFAULT, back: "back-angel-wings" },
        createdAt: 1_700_000_200_000,
      },
    ],
  });
  assert.equal(unownedDesign.status, 403);
  assert.match(unownedDesign.body.error, /先去商城解锁/);
  const stillCapped = await getCosmetics(a.token);
  assert.equal(stillCapped.customDesigns.length, 8);
});
