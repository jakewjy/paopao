/**
 * 关系模式（情侣 / 兄弟 / 闺蜜 / 家人）服务端验收测试。
 *
 * 覆盖契约 dsh-scratchpad/relationship-modes-contract.md §2.6 的 10 项：
 * 1. seed 只给情侣关系；四种模式定义/默认已读回执来自 shared/relationships.ts
 * 2. 已有情侣仍可另绑兄弟；会话列表 / bootstrap / 实时广播带 mode
 * 3. 每模式一段 + 同一对人只能一段 + 邀请码非法/过期/已用
 * 4. 邀请码决定模式（闺蜜全链路）
 * 5. 已读回执默认值与设置（主题校验、纪念日）
 * 6. 解绑某一模式不影响另一模式；7 天冷却按「同一对人 + 同一模式」；换模式可立即绑
 * 7. 旧 /api/couple* 只操作情侣模式
 * 8. 管理员强制解除全部关系；每段都广播（带 mode）
 * 9. 拉黑对方解除和这个人的所有模式关系
 * 10. 老库（couple_bindings / invite_codes 没有 mode 列）平滑迁移
 * 另外补：账号注销由 FK 级联删除绑定（不报错）。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import {
  RELATIONSHIP_MODES,
  type RelationshipMode,
} from "../../shared/relationships.ts";
import { coinDayKey } from "../../shared/coins.ts";
import {
  createInvite,
  getActiveBinding,
  getCoupleState,
  getRelationshipState,
  listActiveBindings,
  listRelationshipStates,
  openDb,
  updateCoupleSettings,
} from "../src/db.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
const MODES: readonly RelationshipMode[] = ["couple", "bro", "bestie", "family"];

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

let phoneSeq = 0;

/** 注册一个全新账号，避免测试之间互相污染关系状态。 */
async function freshUser(prefix = "测试"): Promise<Account> {
  phoneSeq += 1;
  const phone = `1992${String(phoneSeq).padStart(7, "0")}`;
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
  return {
    status: response.status,
    data: (await response.json().catch(() => ({}))) as any,
  };
}

async function bootstrap(account: Account): Promise<any> {
  const response = await request(account.token, "GET", "/api/bootstrap");
  assert.equal(response.status, 200);
  return response.data;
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

async function connect(token: string): Promise<WebSocket> {
  const ws = new WebSocket(
    `${base.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}`,
  );
  const ready = waitFor(ws, "ready");
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  await ready;
  return ws;
}

function closeSocket(ws: WebSocket | null): void {
  if (!ws) return;
  try {
    ws.close();
  } catch {
    // 测试清理失败不影响断言。
  }
}

/** 收集 WS 事件，供「管理员逐条广播」这类需要多条事件的场景轮询。 */
function collectEvents(ws: WebSocket): any[] {
  const events: any[] = [];
  ws.on("message", (raw: WebSocket.RawData) => {
    events.push(JSON.parse(raw.toString()));
  });
  return events;
}

async function until(
  predicate: () => boolean,
  timeout = 4000,
  label = "condition",
): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeout) {
      throw new Error(`timeout waiting for ${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** 生成邀请码并让对方绑定，返回绑定后的关系状态。 */
async function bindPair(
  inviter: Account,
  binder: Account,
  mode: RelationshipMode,
): Promise<any> {
  const invite = await request(
    inviter.token,
    "POST",
    "/api/relationships/invite",
    { mode },
  );
  assert.equal(invite.status, 200, `invite ${mode} failed: ${JSON.stringify(invite.data)}`);
  assert.equal(invite.data.mode, mode);
  assert.equal(String(invite.data.code).length, 6);
  const bound = await request(binder.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(bound.status, 200, `bind ${mode} failed: ${JSON.stringify(bound.data)}`);
  return bound.data.relationship;
}

function findDirect(data: any, partnerId: string): any {
  const conversation = data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === partnerId,
  );
  assert.ok(conversation, `conversation with ${partnerId} not found`);
  return conversation;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-relationship-test-"));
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

test("1. seed only binds couple; the four mode definitions come from the shared registry", async () => {
  // 四种模式的顺序 / 默认已读回执只有 shared/relationships.ts 一份定义。
  assert.deepEqual(
    RELATIONSHIP_MODES.map((definition) => definition.id),
    ["couple", "bro", "bestie", "family"],
  );
  assert.equal(RELATIONSHIP_MODES[0].readReceiptsDefault, true);
  for (const definition of RELATIONSHIP_MODES.slice(1)) {
    assert.equal(definition.readReceiptsDefault, false);
  }

  const lin = await loginDemo("13800000001");
  const data = await bootstrap(lin);
  assert.equal(data.relationships.length, 1);
  const couple = data.relationships[0];
  assert.equal(couple.active, true);
  assert.equal(couple.mode, "couple");
  assert.equal(couple.partner.id, "u_su");
  assert.equal(couple.readReceipts, true);
  assert.equal(couple.theme, "rose");
  assert.ok(couple.days >= 1);
  assert.equal(couple.anniversary, "2025-05-20");
  assert.deepEqual(data.couple, couple);

  const listing = await request(lin.token, "GET", "/api/relationships");
  assert.equal(listing.status, 200);
  assert.deepEqual(
    listing.data.relationships.map((item: any) => item.mode),
    ["couple"],
  );
  assert.equal(listing.data.couple.active, true);

  // 没有情侣关系的新账号：bootstrap 关系为空，GET /api/couple 是 active:false。
  const fresh = await freshUser("单身");
  const freshData = await bootstrap(fresh);
  assert.deepEqual(freshData.relationships, []);
  assert.equal(freshData.couple.active, false);
  const freshCouple = await request(fresh.token, "GET", "/api/couple");
  assert.equal(freshCouple.data.couple.active, false);
});

test("2. bro binding coexists with the seeded couple and every payload carries mode", async () => {
  const lin = await loginDemo("13800000001");
  const chen = await loginDemo("13800000003");

  const wsLin = await connect(lin.token);
  const wsChen = await connect(chen.token);
  try {
    const invite = await request(lin.token, "POST", "/api/relationships/invite", {
      mode: "bro",
    });
    assert.equal(invite.status, 200);
    assert.equal(invite.data.mode, "bro");
    assert.equal(String(invite.data.code).length, 6);

    const linUpdated = waitFor(wsLin, "couple:updated");
    const chenUpdated = waitFor(wsChen, "couple:updated");
    const bound = await request(chen.token, "POST", "/api/relationships/bind", {
      code: invite.data.code,
    });
    assert.equal(bound.status, 200, JSON.stringify(bound.data));
    const relationship = bound.data.relationship;
    assert.equal(relationship.active, true);
    assert.equal(relationship.mode, "bro");
    assert.equal(relationship.partner.id, "u_lin");
    assert.equal(relationship.readReceipts, false);
    assert.equal(relationship.theme, "steel");
    assert.ok(relationship.days >= 1);
    assert.equal(
      relationship.anniversary,
      coinDayKey(),
    );

    // 广播方法名仍是 couple:updated，但 payload 带 mode。
    const [linPush, chenPush] = await Promise.all([linUpdated, chenUpdated]);
    assert.equal(linPush.couple.active, true);
    assert.equal(linPush.couple.mode, "bro");
    assert.equal(chenPush.couple.active, true);
    assert.equal(chenPush.couple.mode, "bro");

    const linData = await bootstrap(lin);
    assert.deepEqual(
      linData.relationships.map((item: any) => item.mode),
      ["couple", "bro"],
    );
    // 情侣关系不受影响。
    assert.equal(linData.couple.active, true);
    assert.equal(linData.couple.partner.id, "u_su");
    assert.equal(linData.couple.readReceipts, true);
    assert.equal(linData.couple.theme, "rose");
    const linBro = linData.relationships.find((item: any) => item.mode === "bro");
    assert.equal(linBro.partner.id, "u_chen");

    const linChen = findDirect(linData, "u_chen");
    assert.equal(linChen.isPartner, true);
    assert.equal(linChen.couple.mode, "bro");
    assert.equal(linChen.couple.partner.id, "u_chen");
    // 系统消息文案也按模式走（兄弟：已结为兄弟）。
    assert.equal(linChen.lastMessage.type, "system");
    assert.equal(
      linChen.lastMessage.content,
      `${chen.name} 和 ${lin.name} 已结为兄弟`,
    );
    // 普通单聊仍然 isPartner=false。
    const linSu = findDirect(linData, "u_su");
    assert.equal(linSu.isPartner, true);
    assert.equal(linSu.couple.mode, "couple");

    const chenData = await bootstrap(chen);
    assert.deepEqual(
      chenData.relationships.map((item: any) => item.mode),
      ["bro"],
    );
    assert.equal(chenData.couple.active, false);
    const chenLin = findDirect(chenData, "u_lin");
    assert.equal(chenLin.isPartner, true);
    assert.equal(chenLin.couple.mode, "bro");
    assert.equal(chenLin.couple.readReceipts, false);

    // 提醒中心的纪念日语义不变：仍按情侣关系（苏晚），不是兄弟。
    const center = await request(lin.token, "GET", "/api/reminder-center");
    assert.equal(center.status, 200);
    assert.equal(center.data.center.anniversary.active, true);
    assert.equal(center.data.center.anniversary.partnerName, "苏晚");

    // db 层签名（契约 §2.2）：每模式一段、按模式查询、情侣状态只返回情侣。
    assert.ok(getActiveBinding(app.db, lin.id, "bro"));
    assert.equal(getActiveBinding(app.db, lin.id, "couple").id, "b_lin_su");
    assert.equal(getActiveBinding(app.db, lin.id, "family"), null);
    assert.equal(listActiveBindings(app.db, lin.id).length, 2);
    assert.equal(listRelationshipStates(app.db, lin.id).length, 2);
    assert.equal(getRelationshipState(app.db, lin.id, "bro").mode, "bro");
    assert.equal(getRelationshipState(app.db, lin.id, "family").active, false);
    const coupleState = getCoupleState(app.db, lin.id);
    assert.equal(coupleState.active, true);
    assert.equal(coupleState.mode, "couple");
  } finally {
    closeSocket(wsLin);
    closeSocket(wsChen);
  }
});

test("3. one user can hold all four modes at once, ordered and isolated per partner", async () => {
  const allRound = await freshUser("全能");
  const partners: Account[] = [];
  for (const mode of MODES) {
    const partner = await freshUser("伙伴");
    partners.push(partner);
    const relationship = await bindPair(allRound, partner, mode);
    assert.equal(relationship.mode, mode);
    // bindPair 返回的是绑定者（partner）视角的状态，对方是 allRound。
    assert.equal(relationship.partner.id, allRound.id);
  }

  const data = await bootstrap(allRound);
  assert.deepEqual(
    data.relationships.map((item: any) => item.mode),
    ["couple", "bro", "bestie", "family"],
  );
  assert.deepEqual(
    data.relationships.map((item: any) => item.partner.id),
    partners.map((partner) => partner.id),
  );
  // 情侣默认开已读，其它模式默认关。
  assert.equal(data.relationships[0].readReceipts, true);
  for (const relationship of data.relationships.slice(1)) {
    assert.equal(relationship.readReceipts, false);
  }
  // 四种模式都占满后再邀请同模式 → 400。
  const full = await request(allRound.token, "POST", "/api/relationships/invite", {
    mode: "family",
  });
  assert.equal(full.status, 400);
  assert.equal(full.data.error, "你已经有一段家人关系了");

  // 每个伙伴都只看到和 allRound 的一段关系，且模式正确。
  for (let index = 0; index < partners.length; index += 1) {
    const partnerData = await bootstrap(partners[index]);
    assert.equal(partnerData.relationships.length, 1);
    assert.equal(partnerData.relationships[0].mode, MODES[index]);
    assert.equal(partnerData.relationships[0].partner.id, allRound.id);
  }

  // 四种模式的设置 / 解绑也走同一套链路（以家人模式为例：celadon 是它的主题）。
  const familyTheme = await request(
    allRound.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "family", theme: "celadon" },
  );
  assert.equal(familyTheme.status, 200);
  assert.equal(familyTheme.data.relationship.mode, "family");
  assert.equal(familyTheme.data.relationship.theme, "celadon");
  const familyUnbind = await request(
    allRound.token,
    "POST",
    "/api/relationships/unbind",
    { mode: "family" },
  );
  assert.equal(familyUnbind.status, 200);
  assert.equal(familyUnbind.data.relationship.mode, "family");
  const remaining = await request(allRound.token, "GET", "/api/relationships");
  assert.deepEqual(
    remaining.data.relationships.map((item: any) => item.mode),
    ["couple", "bro", "bestie"],
  );
  // 家人关系解绑后，和家人的伙伴可以再聊天，但不再是 partner。
  const familyPartner = partners[partners.length - 1];
  const familyPartnerData = await bootstrap(familyPartner);
  assert.equal(familyPartnerData.relationships.length, 0);
});

test("4. one per mode / one per pair / invalid-expired-used invites are rejected", async () => {
  const lin = await loginDemo("13800000001");
  const su = await loginDemo("13800000002");
  const chen = await loginDemo("13800000003");

  // 已经有兄弟关系：同模式再邀请 400（文案按模式）。
  const sameMode = await request(lin.token, "POST", "/api/relationships/invite", {
    mode: "bro",
  });
  assert.equal(sameMode.status, 400);
  assert.equal(sameMode.data.error, "你已经有一段兄弟关系了");

  // 同一对人（林一 × 苏晚）已经情侣，不能再绑另一种模式。
  const bestieInvite = await request(
    lin.token,
    "POST",
    "/api/relationships/invite",
    { mode: "bestie" },
  );
  assert.equal(bestieInvite.status, 200);
  const pairClash = await request(su.token, "POST", "/api/relationships/bind", {
    code: bestieInvite.data.code,
  });
  assert.equal(pairClash.status, 400);
  assert.equal(
    pairClash.data.error,
    "你们已经是情侣关系了，先解除再换一种关系",
  );

  // 对方（陈默）已经和我是兄弟：再拿别人的兄弟邀请码 400。
  const suBroInvite = await request(su.token, "POST", "/api/relationships/invite", {
    mode: "bro",
  });
  assert.equal(suBroInvite.status, 200);
  const inviterBusy = await request(chen.token, "POST", "/api/relationships/bind", {
    code: suBroInvite.data.code,
  });
  assert.equal(inviterBusy.status, 400);
  assert.equal(inviterBusy.data.error, "你已经有一段兄弟关系了");

  // 非法 mode → 400「未知的关系模式」（新增的 5 个接口 + db 函数共用校验）。
  const invalidMode = await request(lin.token, "POST", "/api/relationships/invite", {
    mode: "partner",
  });
  assert.equal(invalidMode.status, 400);
  assert.equal(invalidMode.data.error, "未知的关系模式");
  const invalidUnbind = await request(lin.token, "POST", "/api/relationships/unbind", {
    mode: "partner",
  });
  assert.equal(invalidUnbind.status, 400);
  assert.equal(invalidUnbind.data.error, "未知的关系模式");
  const invalidSettings = await request(
    lin.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "partner", readReceipts: true },
  );
  assert.equal(invalidSettings.status, 400);
  assert.equal(invalidSettings.data.error, "未知的关系模式");

  // 邀请码非法 / 已用 / 过期。
  const a = await freshUser("邀请");
  const b = await freshUser("使用");
  const c = await freshUser("路人");
  const invite = await request(a.token, "POST", "/api/relationships/invite", {
    mode: "bestie",
  });
  assert.equal(invite.status, 200);
  const used = await request(b.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(used.status, 200);
  const reuse = await request(c.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(reuse.status, 400);
  assert.equal(reuse.data.error, "邀请码无效或已过期");

  const unknown = await request(c.token, "POST", "/api/relationships/bind", {
    code: "ZZZZZZ",
  });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.data.error, "邀请码无效或已过期");

  app.db
    .prepare(
      `INSERT INTO invite_codes (code, user_id, expires_at, used_at, mode)
       VALUES (?, ?, ?, NULL, ?)`,
    )
    .run("EXPIRD", a.id, Date.now() - 60_000, "family");
  const expired = await request(c.token, "POST", "/api/relationships/bind", {
    code: "expird",
  });
  assert.equal(expired.status, 400);
  assert.equal(expired.data.error, "邀请码无效或已过期");
});

test("5. a bestie invitation keeps its mode end to end", async () => {
  const inviter = await freshUser("邀请人");
  const binder = await freshUser("被邀请");

  const invite = await request(inviter.token, "POST", "/api/relationships/invite", {
    mode: "bestie",
  });
  assert.equal(invite.status, 200);
  assert.equal(invite.data.mode, "bestie");
  const bound = await request(binder.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(bound.status, 200);
  const relationship = bound.data.relationship;
  assert.equal(relationship.mode, "bestie");
  assert.equal(relationship.partner.id, inviter.id);
  assert.equal(relationship.readReceipts, false);
  assert.equal(relationship.theme, "peach");

  const data = await bootstrap(binder);
  assert.equal(data.relationships.length, 1);
  assert.equal(data.relationships[0].mode, "bestie");
  const conversation = findDirect(data, inviter.id);
  assert.equal(conversation.isPartner, true);
  assert.equal(conversation.couple.mode, "bestie");
  assert.equal(
    conversation.lastMessage.content,
    `${binder.name} 和 ${inviter.name} 已成为闺蜜`,
  );

  // 双方都能在关系列表里看到对方。
  const inviterListing = await request(
    inviter.token,
    "GET",
    "/api/relationships",
  );
  assert.equal(inviterListing.data.relationships.length, 1);
  assert.equal(inviterListing.data.relationships[0].mode, "bestie");
  assert.equal(inviterListing.data.relationships[0].partner.id, binder.id);
});

test("6. read receipt defaults and settings validate theme / anniversary per mode", async () => {
  const lin = await loginDemo("13800000001");

  // 情侣默认开（seed），主题是 rose。
  const couple = await request(lin.token, "GET", "/api/couple");
  assert.equal(couple.data.couple.readReceipts, true);
  assert.equal(couple.data.couple.theme, "rose");

  // 合法主题能保存、能读回；不属于该模式的主题被忽略（保持原值）。
  const ink = await request(lin.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    theme: "ink",
  });
  assert.equal(ink.status, 200);
  assert.equal(ink.data.relationship.theme, "ink");
  const illegalTheme = await request(
    lin.token,
    "PATCH",
    "/api/relationships/settings",
    { mode: "couple", theme: "ember" }, // ember 是兄弟模式的主题
  );
  assert.equal(illegalTheme.data.relationship.theme, "ink");

  const off = await request(lin.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    readReceipts: false,
  });
  assert.equal(off.data.relationship.readReceipts, false);
  const on = await request(lin.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    readReceipts: true,
  });
  assert.equal(on.data.relationship.readReceipts, true);
  assert.equal(on.data.relationship.theme, "ink");

  // 旧导出 updateCoupleSettings 是兼容包装：只动情侣模式。
  const legacy = updateCoupleSettings(app.db, lin.id, { readReceipts: false });
  assert.equal(legacy.active, true);
  assert.equal(legacy.mode, "couple");
  assert.equal(legacy.readReceipts, false);
  updateCoupleSettings(app.db, lin.id, { readReceipts: true, theme: "rose" });

  // 兄弟：默认关已读、默认第一套配色 steel；可以打开 / 关闭 / 换主题。
  const x = await freshUser("设置");
  const y = await freshUser("设置");
  await bindPair(x, y, "bro");
  let bro = (await request(x.token, "GET", "/api/relationships")).data
    .relationships[0];
  assert.equal(bro.mode, "bro");
  assert.equal(bro.readReceipts, false);
  assert.equal(bro.theme, "steel");

  const opened = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    readReceipts: true,
  });
  assert.equal(opened.data.relationship.readReceipts, true);
  const closed = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    readReceipts: false,
  });
  assert.equal(closed.data.relationship.readReceipts, false);
  const wrongTheme = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    theme: "rose",
  });
  assert.equal(wrongTheme.data.relationship.theme, "steel");
  const goodTheme = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    theme: "ember",
  });
  assert.equal(goodTheme.data.relationship.theme, "ember");
  // 读回验证持久化。
  bro = (await request(x.token, "GET", "/api/relationships")).data.relationships[0];
  assert.equal(bro.theme, "ember");
  assert.equal(bro.readReceipts, false);

  // 纪念日：合法 YYYY-MM-DD 改变 since/days；非法格式被忽略。
  const dated = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    anniversary: "2024-02-29",
  });
  assert.equal(dated.data.relationship.anniversary, "2024-02-29");
  assert.equal(
    dated.data.relationship.since,
    Date.parse("2024-02-29T00:00:00+08:00"),
  );
  assert.ok(dated.data.relationship.days > 1);
  const badDate = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    anniversary: "2024/02/29",
  });
  assert.equal(badDate.data.relationship.anniversary, "2024-02-29");
  const cleared = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "bro",
    anniversary: null,
  });
  assert.equal(cleared.data.relationship.anniversary, undefined);

  // 没有该模式关系时改设置 → 400 文案按模式。
  const none = await request(x.token, "PATCH", "/api/relationships/settings", {
    mode: "family",
    readReceipts: true,
  });
  assert.equal(none.status, 400);
  assert.equal(none.data.error, "你还没有绑定家人关系");
});

test("7. unbind only touches one mode; cooldown is per pair+mode; switching mode is immediate", async () => {
  const lin = await loginDemo("13800000001");
  const chen = await loginDemo("13800000003");

  const wsLin = await connect(lin.token);
  const wsChen = await connect(chen.token);
  try {
    const linUpdated = waitFor(wsLin, "couple:updated");
    const chenUpdated = waitFor(wsChen, "couple:updated");
    const unbound = await request(lin.token, "POST", "/api/relationships/unbind", {
      mode: "bro",
    });
    assert.equal(unbound.status, 200);
    assert.deepEqual(unbound.data.relationship, { active: false, mode: "bro" });
    const [linPush, chenPush] = await Promise.all([linUpdated, chenUpdated]);
    assert.equal(linPush.couple.active, false);
    assert.equal(linPush.couple.mode, "bro");
    assert.equal(chenPush.couple.active, false);
    assert.equal(chenPush.couple.mode, "bro");
  } finally {
    closeSocket(wsLin);
    closeSocket(wsChen);
  }

  // 兄弟解绑后情侣还在；陈默的会话不再是 partner。
  const couple = await request(lin.token, "GET", "/api/couple");
  assert.equal(couple.data.couple.active, true);
  assert.equal(couple.data.couple.partner.id, "u_su");
  const linData = await bootstrap(lin);
  assert.deepEqual(
    linData.relationships.map((item: any) => item.mode),
    ["couple"],
  );
  const linChen = findDirect(linData, "u_chen");
  assert.equal(linChen.isPartner, false);
  assert.equal(linChen.couple.active, false);
  const chenData = await bootstrap(chen);
  assert.equal(chenData.relationships.length, 0);
  assert.equal(chenData.couple.active, false);

  // 没有关系时解绑 → 400 文案按模式。
  const none = await request(chen.token, "POST", "/api/relationships/unbind", {
    mode: "family",
  });
  assert.equal(none.status, 400);
  assert.equal(none.data.error, "你还没有绑定家人关系");

  // 同一对人 + 同一模式：解除后 7 天内不能重绑。
  const cooldownInvite = await request(
    lin.token,
    "POST",
    "/api/relationships/invite",
    { mode: "bro" },
  );
  assert.equal(cooldownInvite.status, 200);
  const blocked = await request(chen.token, "POST", "/api/relationships/bind", {
    code: cooldownInvite.data.code,
  });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /7 天/);

  // 换一种模式（两人之间已经没有任何关系）可以马上绑定。
  const switched = await bindPair(lin, chen, "bestie");
  assert.equal(switched.mode, "bestie");
  // 返回的是绑定者陈默视角，对方是林一。
  assert.equal(switched.partner.id, "u_lin");
  assert.equal((await request(lin.token, "GET", "/api/couple")).data.couple.active, true);

  // 清理：留下情侣关系，便于后续测试状态可预期。
  const cleanup = await request(lin.token, "POST", "/api/relationships/unbind", {
    mode: "bestie",
  });
  assert.equal(cleanup.status, 200);
});

test("8. legacy /api/couple* endpoints only operate on couple mode", async () => {
  const a = await freshUser("旧接口");
  const b = await freshUser("旧接口");
  // A 和 B 先成为兄弟：不占用情侣模式。
  await bindPair(a, b, "bro");

  // 已有兄弟关系时仍能生成情侣邀请码（不被兄弟关系挡住）。
  const invite = await request(a.token, "POST", "/api/couple/invite", {});
  assert.equal(invite.status, 200);
  assert.equal(String(invite.data.code).length, 6);
  assert.equal(invite.data.mode, "couple");

  // 但 A/B 已有兄弟关系，不能再绑情侣（同一对人只能一段关系）。
  const clash = await request(b.token, "POST", "/api/couple/bind", {
    code: invite.data.code,
  });
  assert.equal(clash.status, 400);
  assert.match(clash.data.error, /你们已经是兄弟关系了/);

  // 旧 GET/解绑/设置只认情侣模式：A 没有情侣关系。
  const couple = await request(a.token, "GET", "/api/couple");
  assert.equal(couple.data.couple.active, false);
  const noCouple = await request(a.token, "POST", "/api/couple/unbind", {});
  assert.equal(noCouple.status, 400);
  assert.equal(noCouple.data.error, "你还没有绑定情侣关系");
  const noSettings = await request(a.token, "PATCH", "/api/couple/settings", {});
  assert.equal(noSettings.status, 400);
  assert.equal(noSettings.data.error, "你还没有绑定情侣关系");
  // 兄弟关系仍然在。
  const listing = await request(a.token, "GET", "/api/relationships");
  assert.deepEqual(
    listing.data.relationships.map((item: any) => item.mode),
    ["bro"],
  );

  // 全新一对走完整旧接口链路：响应字段名仍是 { couple }（额外带 mode）。
  const c = await freshUser("旧接口");
  const d = await freshUser("旧接口");
  const oldInvite = await request(c.token, "POST", "/api/couple/invite", {});
  assert.equal(oldInvite.status, 200);
  const oldBind = await request(d.token, "POST", "/api/couple/bind", {
    code: oldInvite.data.code,
  });
  assert.equal(oldBind.status, 200);
  assert.equal(oldBind.data.relationship, undefined);
  assert.equal(oldBind.data.couple.active, true);
  assert.equal(oldBind.data.couple.mode, "couple");
  assert.equal(oldBind.data.couple.partner.id, c.id);

  const oldSettings = await request(c.token, "PATCH", "/api/couple/settings", {
    theme: "ink",
    readReceipts: false,
  });
  assert.equal(oldSettings.status, 200);
  assert.equal(oldSettings.data.couple.theme, "ink");
  assert.equal(oldSettings.data.couple.readReceipts, false);

  const oldUnbind = await request(c.token, "POST", "/api/couple/unbind", {});
  assert.equal(oldUnbind.status, 200);
  assert.equal(oldUnbind.data.couple.active, false);
  assert.equal((await request(d.token, "GET", "/api/couple")).data.couple.active, false);
  const empty = await request(c.token, "GET", "/api/relationships");
  assert.deepEqual(empty.data.relationships, []);
});

test("9. admin force-unbind removes every relationship and broadcasts each mode", async () => {
  const admin = await loginDemo("13800000004");
  const h = await freshUser("管理");
  const i = await freshUser("管理");
  const j = await freshUser("管理");
  await bindPair(h, i, "couple");
  await bindPair(h, j, "bro");
  assert.equal((await bootstrap(h)).relationships.length, 2);

  const wsH = await connect(h.token);
  try {
    const events = collectEvents(wsH);
    const response = await request(
      admin.token,
      "POST",
      `/api/admin/users/${h.id}/unbind-couple`,
      {},
    );
    assert.equal(response.status, 200);
    assert.equal(response.data.user.partnerName, null);

    await until(
      () => events.filter((event) => event.type === "couple:updated").length >= 2,
      4000,
      "two couple:updated broadcasts",
    );
    const pushes = events
      .filter((event) => event.type === "couple:updated")
      .map((event) => event.couple);
    assert.deepEqual(
      pushes.map((couple: any) => couple.mode).sort(),
      ["bro", "couple"],
    );
    for (const push of pushes) assert.equal(push.active, false);
    const systemMessages = events
      .filter((event) => event.type === "message:new")
      .map((event) => event.message)
      .filter((message: any) => message.type === "system")
      .map((message: any) => message.content);
    assert.ok(systemMessages.includes("情侣绑定已解除"));
    assert.ok(systemMessages.includes("兄弟关系已解除"));
  } finally {
    closeSocket(wsH);
  }

  assert.equal((await bootstrap(h)).relationships.length, 0);
  assert.equal((await request(i.token, "GET", "/api/couple")).data.couple.active, false);
  assert.equal((await bootstrap(j)).relationships.length, 0);

  // 已经没有任何关系时再强制解除 → 400。
  const again = await request(
    admin.token,
    "POST",
    `/api/admin/users/${h.id}/unbind-couple`,
    {},
  );
  assert.equal(again.status, 400);
  assert.equal(again.data.error, "这个用户没有绑定关系");
});

test("10. blocking a partner ends all relationships with that person only", async () => {
  const k = await freshUser("拉黑");
  const l = await freshUser("拉黑");
  const m = await freshUser("拉黑");
  await bindPair(k, l, "couple");
  await bindPair(k, m, "bro");
  const beforeBlock = await bootstrap(k);
  const kLConversationId = findDirect(beforeBlock, l.id).id;

  const blocked = await request(k.token, "POST", "/api/blocks", { userId: l.id });
  assert.equal(blocked.status, 200);

  // 和 L 的关系被解除，和 M 的兄弟关系保持。
  assert.equal((await request(k.token, "GET", "/api/couple")).data.couple.active, false);
  const kData = await bootstrap(k);
  assert.deepEqual(
    kData.relationships.map((item: any) => item.mode),
    ["bro"],
  );
  assert.equal(kData.relationships[0].partner.id, m.id);
  assert.equal((await bootstrap(l)).relationships.length, 0);
  assert.equal((await request(l.token, "GET", "/api/couple")).data.couple.active, false);
  const mData = await bootstrap(m);
  assert.equal(mData.relationships.length, 1);
  assert.equal(mData.relationships[0].mode, "bro");

  // 解绑会写入系统消息（拉黑后 L 的会话列表里还能看到这条）。
  const lConversations = await request(l.token, "GET", "/api/conversations");
  assert.equal(lConversations.status, 200);
  const kLConversation = lConversations.data.conversations.find(
    (item: any) => item.id === kLConversationId,
  );
  assert.ok(kLConversation);
  assert.equal(kLConversation.lastMessage.type, "system");
  assert.equal(kLConversation.lastMessage.content, "情侣绑定已解除");
});

test("11. an old DB without mode columns migrates smoothly to relationships", async () => {
  const legacyPath = path.join(tmp, "legacy-old.db");

  // 先按当前 schema 建库，再「降级」成老库形状：删掉 mode 列与新的唯一索引，
  // 换回老的两条「每人一条」唯一索引，模拟线上老版本数据库。
  const modern = openDb(legacyPath);
  const boundAt = Date.parse("2025-05-20T20:00:00+08:00");
  modern
    .prepare(
      `INSERT INTO users (id, phone, name, avatar_color, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run("u_old_a", "19999990001", "老用户甲", "#112233", "", boundAt);
  modern
    .prepare(
      `INSERT INTO users (id, phone, name, avatar_color, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run("u_old_b", "19999990002", "老用户乙", "#445566", "", boundAt);
  modern
    .prepare(
      `INSERT INTO couple_bindings
       (id, user_low, user_high, status, mode, initiated_by, created_at, bound_at)
       VALUES ('b_old', 'u_old_a', 'u_old_b', 'active', 'couple', 'u_old_a', ?, ?)`,
    )
    .run(boundAt, boundAt);
  modern
    .prepare(
      `INSERT INTO couple_settings
       (binding_id, read_receipts, theme, anniversary, updated_at)
       VALUES ('b_old', 1, 'rose', '2025-05-20', ?)`,
    )
    .run(boundAt);
  modern
    .prepare(
      `INSERT INTO invite_codes (code, user_id, expires_at, used_at, mode)
       VALUES ('OLDINV', 'u_old_a', ?, NULL, 'couple')`,
    )
    .run(Date.now() + 60 * 60 * 1000);

  modern.exec(
    "DROP INDEX IF EXISTS idx_couple_low_mode_active; DROP INDEX IF EXISTS idx_couple_high_mode_active;",
  );
  modern.exec("ALTER TABLE couple_bindings DROP COLUMN mode;");
  modern.exec("ALTER TABLE invite_codes DROP COLUMN mode;");
  modern.exec(
    "CREATE UNIQUE INDEX idx_couple_low_active ON couple_bindings(user_low) WHERE status = 'active';",
  );
  modern.exec(
    "CREATE UNIQUE INDEX idx_couple_high_active ON couple_bindings(user_high) WHERE status = 'active';",
  );
  modern.close();

  // 真正要验证的：拿老库直接 openDb，迁移自动补列 / 换索引。
  const db = openDb(legacyPath);
  try {
    const bindingColumns = (db.prepare("PRAGMA table_info(couple_bindings)").all() as any[]).map(
      (row) => row.name,
    );
    assert.ok(bindingColumns.includes("mode"));
    const inviteColumns = (db.prepare("PRAGMA table_info(invite_codes)").all() as any[]).map(
      (row) => row.name,
    );
    assert.ok(inviteColumns.includes("mode"));

    const indexNames = (db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all() as any[]).map((row) => row.name);
    assert.ok(!indexNames.includes("idx_couple_low_active"));
    assert.ok(!indexNames.includes("idx_couple_high_active"));
    assert.ok(indexNames.includes("idx_couple_low_mode_active"));
    assert.ok(indexNames.includes("idx_couple_high_mode_active"));

    // 老绑定按情侣模式读出来，数据和设置都没丢。
    const state = getCoupleState(db, "u_old_a");
    assert.equal(state.active, true);
    assert.equal(state.mode, "couple");
    assert.equal(state.partner!.id, "u_old_b");
    assert.equal(state.readReceipts, true);
    assert.equal(state.theme, "rose");
    assert.equal(state.anniversary, "2025-05-20");
    assert.equal(listRelationshipStates(db, "u_old_a").length, 1);
    assert.equal(getActiveBinding(db, "u_old_a", "bro"), null);

    // 补列时老数据默认填 couple：绑定行和邀请码行都能读回。
    const bindingRow = db
      .prepare("SELECT mode FROM couple_bindings WHERE id = 'b_old'")
      .get() as any;
    assert.equal(bindingRow.mode, "couple");
    const inviteRow = db
      .prepare("SELECT mode FROM invite_codes WHERE code = 'OLDINV'")
      .get() as any;
    assert.equal(inviteRow.mode, "couple");

    // 迁移后新索引允许「同一用户不同模式」并存（每种模式一段）。
    const broInvite = createInvite(db, "u_old_a", "bro");
    assert.equal(broInvite.mode, "bro");
    assert.equal(String(broInvite.code).length, 6);
    assert.equal(getCoupleState(db, "u_old_a").active, true);
  } finally {
    db.close();
  }
});

test("12. deleting an account cascades its bindings without throwing", async () => {
  const a = await freshUser("注销");
  const b = await freshUser("注销");
  const c = await freshUser("注销");
  await bindPair(a, b, "couple");
  await bindPair(a, c, "bro");
  assert.equal(listActiveBindings(app.db, a.id).length, 2);

  const deleted = await request(a.token, "DELETE", "/api/account");
  assert.equal(deleted.status, 200);
  // FK 级联删掉绑定，对方的状态自动回到未绑定。
  assert.equal(listActiveBindings(app.db, a.id).length, 0);
  assert.equal((await bootstrap(b)).relationships.length, 0);
  assert.equal((await bootstrap(c)).relationships.length, 0);
  const bRel = await request(b.token, "GET", "/api/couple");
  assert.equal(bRel.data.couple.active, false);
  // 其它关系不受影响。
  const d = await freshUser("注销");
  const e = await freshUser("注销");
  await bindPair(d, e, "family");
  assert.equal((await bootstrap(d)).relationships.length, 1);
});
