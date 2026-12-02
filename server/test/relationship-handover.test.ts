/**
 * 关系承接（解除后的关系档案 / 承接码 / 结婚转家人 / 换机恢复）服务端验收测试。
 *
 * 覆盖契约 dsh-scratchpad/relationship-handover-contract.md §7.1 的 10 组：
 * 1. 解除情侣 reason=breakup：档案字段完整 / 系统消息 / 双方 bootstrap.archives；
 * 2. 档案 30 天 TTL：过期行在 GET archives 时清理；daysLeft 边界（29 天剩 1 天）；
 * 3. 档案删除：任一方可删、对方看不到、再删 404、双方收到 relationship-archives:updated；
 * 4. 结婚承接（情侣 active → 家人）：天数 / 纪念日延续、handover 快照、档案 handedOver、
 *    承接成功系统消息、旧模式 couple:updated {active:false}；
 * 5. 换新账号承接（device）：新账号接受后 days 连续、旧档案 handedOver；
 * 6. 承接码校验：过期 / 已用 / 自接 / 拉黑 / 目标模式被占 / 非情侣转家人 / AI；
 * 7. 冷却：普通邀请码 7 天冷却仍在；承接码接受不受冷却限制；
 * 8. 旧接口兼容（/api/couple/unbind → reason other）+ 老库自动迁移；
 * 9. 管理员强制解除（reason=admin，档案按 other 展示）；拉黑自动解除（blocked 双方都不下发）；
 * 10. 回归：普通邀请码路径（自建关系快照 / 情侣绑定奖励 / 同一对人规则）不变。
 *
 * 文案 / 规则全部从 shared/relationshipHandover.ts 取，不写死第二份中文。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { AI_ASSISTANT_USER_ID } from "../../shared/aiUser.ts";
import { RELATIONSHIP_MODE_MAP } from "../../shared/relationships.ts";
import {
  ARCHIVE_TTL_DAYS,
  ARCHIVE_TTL_MS,
  HANDOVER_CODE_TTL_MS,
  HANDOVER_COPY,
  formatHandoverDate,
  handoverSystemMessage,
  handoverSystemMessageDone,
  type RelationshipArchive,
} from "../../shared/relationshipHandover.ts";
import {
  acceptHandoverCode,
  createRelationshipHandoverInvite,
  getBindingById,
  getCoupleState,
  listRelationshipArchives,
  openDb,
  unbind,
} from "../src/db.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
const DAY = 24 * 60 * 60 * 1000;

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
async function freshUser(prefix = "承接"): Promise<Account> {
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

function findDirect(data: any, partnerId: string): any {
  const conversation = data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === partnerId,
  );
  assert.ok(conversation, `conversation with ${partnerId} not found`);
  return conversation;
}

/** 生成情侣邀请码并让对方绑定，返回绑定后的关系状态（绑定者视角）。 */
async function bindCouple(
  inviter: Account,
  binder: Account,
): Promise<{ relationship: any; bindingId: string }> {
  const invite = await request(inviter.token, "POST", "/api/relationships/invite", {
    mode: "couple",
  });
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  const bound = await request(binder.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.data));
  return {
    relationship: bound.data.relationship,
    bindingId: bound.data.relationship.bindingId,
  };
}

/** 当前用户情侣模式的关系状态（读不到就让断言报错）。 */
async function coupleState(account: Account): Promise<any> {
  const response = await request(account.token, "GET", "/api/relationships");
  assert.equal(response.status, 200);
  const state = response.data.relationships.find(
    (item: any) => item.mode === "couple",
  );
  assert.ok(state, "couple relationship not found");
  return state;
}

/** 建一对情侣、再按指定原因解除，返回双方账号 + 刚归档的档案（解除者视角）。 */
async function unboundCouple(
  prefixA = "承接甲",
  prefixB = "承接乙",
  reason: "breakup" | "marriage" | "device" | "other" = "breakup",
): Promise<{
  a: Account;
  b: Account;
  archive: RelationshipArchive;
  bindingId: string;
  oldDays: number;
}> {
  const a = await freshUser(prefixA);
  const b = await freshUser(prefixB);
  await bindCouple(a, b);
  const before = await coupleState(a);
  const response = await request(a.token, "POST", "/api/relationships/unbind", {
    mode: "couple",
    reason,
  });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return {
    a,
    b,
    archive: response.data.archive as RelationshipArchive,
    bindingId: before.bindingId,
    oldDays: before.days,
  };
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-handover-test-"));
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

test("1. 解除情侣（分手）：档案字段完整、系统消息、双方 bootstrap.archives", async () => {
  const a = await freshUser("分手甲");
  const b = await freshUser("分手乙");
  await bindCouple(a, b);
  // 备注视角：A 给 B 设置备注后，A 的档案 partner.name 用备注，nickname 保留原名。
  const conversation = findDirect(await bootstrap(a), b.id);
  const remark = await request(
    a.token,
    "PATCH",
    `/api/conversations/${conversation.id}/remark`,
    { remark: "小乙" },
  );
  assert.equal(remark.status, 200);

  const before = await coupleState(a);
  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    const archiveEventA = waitFor(wsA, "relationship-archives:updated");
    const archiveEventB = waitFor(wsB, "relationship-archives:updated");
    const response = await request(
      a.token,
      "POST",
      "/api/relationships/unbind",
      { mode: "couple", reason: "breakup" },
    );
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.deepEqual(response.data.relationship, { active: false, mode: "couple" });
    const archive = response.data.archive as RelationshipArchive;
    assert.equal(archive.id, before.bindingId);
    assert.equal(archive.mode, "couple");
    assert.equal(archive.partner?.id, b.id);
    assert.equal(archive.partner?.name, "小乙");
    assert.equal(archive.partner?.nickname, b.name);
    assert.equal(archive.since, before.since);
    assert.equal(archive.days, before.days);
    assert.equal(archive.startDate, formatHandoverDate(before.since));
    assert.equal(archive.endDate, formatHandoverDate(archive.endedAt));
    assert.equal(archive.expiresAt, archive.endedAt + ARCHIVE_TTL_MS);
    assert.equal(archive.daysLeft, ARCHIVE_TTL_DAYS);
    assert.equal(archive.reason, "breakup");
    assert.equal(archive.theme, "rose");
    assert.equal(archive.readReceipts, true);
    assert.equal(archive.handedOver, false);
    // 解除会写一条按原因生成的系统消息。
    const latestA = await request(a.token, "GET", "/api/conversations");
    const directAfter = latestA.data.conversations.find(
      (item: any) => item.id === conversation.id,
    );
    assert.equal(directAfter.lastMessage.type, "system");
    assert.equal(
      directAfter.lastMessage.content,
      handoverSystemMessage("breakup", "情侣"),
    );
    // 实时：双方都收到关系档案变化事件。
    await Promise.all([archiveEventA, archiveEventB]);
  } finally {
    closeSocket(wsA);
    closeSocket(wsB);
  }

  // 双方 bootstrap 各 1 条档案，名字按各自视角。
  const dataA = await bootstrap(a);
  const dataB = await bootstrap(b);
  assert.equal(dataA.archives.length, 1);
  assert.equal(dataB.archives.length, 1);
  assert.equal(dataA.archives[0].id, before.bindingId);
  assert.equal(dataB.archives[0].id, before.bindingId);
  assert.equal(dataA.archives[0].partner.id, b.id);
  assert.equal(dataA.archives[0].partner.name, "小乙");
  assert.equal(dataB.archives[0].partner.id, a.id);
  assert.equal(dataB.archives[0].partner.name, a.name);
  // GET /api/relationships/archives 和 bootstrap 一致。
  const listing = await request(a.token, "GET", "/api/relationships/archives");
  assert.equal(listing.status, 200);
  assert.deepEqual(listing.data.archives, dataA.archives);
});

test("2. 档案 30 天 TTL：29 天剩 1 天；31 天在列表时清理且不返回", async () => {
  const { a, b, archive } = await unboundCouple("过期甲", "过期乙", "device");

  // 29 天前解除：档案还在，剩 1 天自动清除。
  const twentyNineDaysAgo = Date.now() - (ARCHIVE_TTL_DAYS - 1) * DAY;
  app.db
    .prepare("UPDATE couple_bindings SET unbound_at = ? WHERE id = ?")
    .run(twentyNineDaysAgo, archive.id);
  let listing = await request(a.token, "GET", "/api/relationships/archives");
  assert.equal(listing.status, 200);
  assert.equal(listing.data.archives.length, 1);
  assert.equal(listing.data.archives[0].daysLeft, 1);
  assert.equal(listing.data.archives[0].expiresAt, twentyNineDaysAgo + ARCHIVE_TTL_MS);
  assert.equal((await bootstrap(b)).archives.length, 1);

  // 31 天前解除：GET archives 不返回，并且行被清理掉。
  const thirtyOneDaysAgo = Date.now() - (ARCHIVE_TTL_DAYS + 1) * DAY;
  app.db
    .prepare("UPDATE couple_bindings SET unbound_at = ? WHERE id = ?")
    .run(thirtyOneDaysAgo, archive.id);
  listing = await request(a.token, "GET", "/api/relationships/archives");
  assert.deepEqual(listing.data.archives, []);
  const row = app.db
    .prepare("SELECT id FROM couple_bindings WHERE id = ?")
    .get(archive.id);
  assert.equal(row, undefined);
  assert.deepEqual((await bootstrap(b)).archives, []);
  // 过期档案也不能再生成承接码。
  const invite = await request(a.token, "POST", "/api/relationships/handover/invite", {
    fromBindingId: archive.id,
    toMode: "couple",
  });
  assert.equal(invite.status, 400);
  assert.equal(invite.data.error, HANDOVER_COPY.errors.handoverNotFound);
});

test("3. 删除关系档案：双方都看不到、再删 404、双方收到实时事件", async () => {
  const { a, b, archive } = await unboundCouple("删除甲", "删除乙");
  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  try {
    const eventA = waitFor(wsA, "relationship-archives:updated");
    const eventB = waitFor(wsB, "relationship-archives:updated");
    const deleted = await request(
      a.token,
      "DELETE",
      `/api/relationships/archives/${archive.id}`,
    );
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.data, { ok: true });
    await Promise.all([eventA, eventB]);
  } finally {
    closeSocket(wsA);
    closeSocket(wsB);
  }
  assert.deepEqual(
    (await request(a.token, "GET", "/api/relationships/archives")).data.archives,
    [],
  );
  assert.deepEqual((await bootstrap(b)).archives, []);

  // 已删 / 不存在 → 404「没有找到这段关系档案」。
  const again = await request(
    b.token,
    "DELETE",
    `/api/relationships/archives/${archive.id}`,
  );
  assert.equal(again.status, 404);
  assert.equal(again.data.error, HANDOVER_COPY.errors.archiveNotFound);
  const missing = await request(
    a.token,
    "DELETE",
    "/api/relationships/archives/b_does_not_exist",
  );
  assert.equal(missing.status, 404);
  assert.equal(missing.data.error, HANDOVER_COPY.errors.archiveNotFound);
});

test("4. 结婚承接（情侣 → 家人）：天数 / 纪念日延续、档案 handedOver、系统消息与广播", async () => {
  const a = await freshUser("结婚甲");
  const b = await freshUser("结婚乙");
  await bindCouple(a, b);
  // 把纪念日改到一年前，天数明显 > 1，便于断言「不是从第 1 天重来」。
  const anniversary = "2025-01-01";
  const patched = await request(a.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    anniversary,
  });
  assert.equal(patched.status, 200);
  const before = await coupleState(a);
  assert.equal(before.anniversary, anniversary);
  assert.equal(before.since, Date.parse(`${anniversary}T00:00:00+08:00`));
  const oldDays = before.days;
  assert.ok(oldDays > 1);

  const wsA = await connect(a.token);
  const wsB = await connect(b.token);
  const eventsA = collectEvents(wsA);
  const eventsB = collectEvents(wsB);
  try {
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: before.bindingId, toMode: "family" },
    );
    assert.equal(invite.status, 200, JSON.stringify(invite.data));
    const handoverInvite = invite.data.handover;
    assert.equal(handoverInvite.fromMode, "couple");
    assert.equal(handoverInvite.mode, "family");
    assert.equal(handoverInvite.reason, "marriage");
    assert.equal(String(handoverInvite.code).length, 6);
    const ttl = handoverInvite.expiresAt - Date.now();
    assert.ok(ttl > HANDOVER_CODE_TTL_MS - 60_000);
    assert.ok(ttl <= HANDOVER_CODE_TTL_MS);
    // 生成承接码不改变任何关系状态。
    assert.equal((await coupleState(a)).active, true);

    const accepted = await request(b.token, "POST", "/api/relationships/bind", {
      code: handoverInvite.code,
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    const family = accepted.data.relationship;
    assert.equal(family.active, true);
    assert.equal(family.mode, "family");
    assert.equal(family.partner.id, a.id);
    assert.equal(family.anniversary, anniversary);
    assert.equal(family.since, before.since);
    assert.ok(family.days >= oldDays);
    assert.equal(family.handover.fromBindingId, before.bindingId);
    assert.equal(family.handover.fromMode, "couple");
    assert.equal(family.handover.fromModeLabel, "情侣");
    assert.equal(family.handover.reason, "marriage");
    assert.equal(family.handover.since, before.since);
    assert.equal(family.handover.days, oldDays);
    // 已读回执用新模式的默认值（家人默认关闭，不继承情侣的 true）。
    assert.equal(family.readReceipts, false);
    assert.equal(family.theme, RELATIONSHIP_MODE_MAP.family.themes[0].id);
    // 旧情侣关系已解除。
    assert.equal((await request(a.token, "GET", "/api/couple")).data.couple.active, false);

    // 档案：情侣阶段归档，reason=marriage 且标记已承接。
    const archivesA = (await request(a.token, "GET", "/api/relationships/archives"))
      .data.archives as RelationshipArchive[];
    assert.equal(archivesA.length, 1);
    assert.equal(archivesA[0].id, before.bindingId);
    assert.equal(archivesA[0].mode, "couple");
    assert.equal(archivesA[0].reason, "marriage");
    assert.equal(archivesA[0].handedOver, true);
    assert.equal(archivesA[0].handedOverToMode, "family");
    const archivesB = (await request(b.token, "GET", "/api/relationships/archives"))
      .data.archives as RelationshipArchive[];
    assert.equal(archivesB.length, 1);
    assert.equal(archivesB[0].handedOverToMode, "family");

    // 系统消息「承接成功：情侣 · 第 N 天起，转为家人关系，天数继续。」
    const dataB = await bootstrap(b);
    const conversation = findDirect(dataB, a.id);
    assert.equal(conversation.lastMessage.type, "system");
    assert.equal(
      conversation.lastMessage.content,
      handoverSystemMessageDone("情侣", "家人", oldDays),
    );
    assert.match(conversation.lastMessage.content, /承接成功/);

    // 实时：旧模式先广播 active:false（情侣），再广播新关系 active:true（家人）。
    await until(
      () =>
        eventsA.filter((event) => event.type === "couple:updated").length >= 2 &&
        eventsB.filter((event) => event.type === "couple:updated").length >= 2,
      4000,
      "couple:updated broadcasts",
    );
    for (const events of [eventsA, eventsB]) {
      const pushes = events
        .filter((event) => event.type === "couple:updated")
        .map((event) => event.couple);
      assert.ok(
        pushes.some(
          (couple: any) => couple.active === false && couple.mode === "couple",
        ),
      );
      assert.ok(
        pushes.some(
          (couple: any) => couple.active === true && couple.mode === "family",
        ),
      );
    }
    // 双方都收到关系档案变化事件（旧情侣档案 handedOver）。
    await until(
      () =>
        eventsA.some((event) => event.type === "relationship-archives:updated") &&
        eventsB.some((event) => event.type === "relationship-archives:updated"),
      4000,
      "relationship-archives:updated broadcasts",
    );
  } finally {
    closeSocket(wsA);
    closeSocket(wsB);
  }
});

test("5. 换新账号承接（device）：新账号 × 未变一方，天数延续、旧档案 handedOver", async () => {
  const b = await freshUser("换机甲");
  const d = await freshUser("换机乙");
  await bindCouple(b, d);
  // 让这段关系有历史：纪念日改到 100 天前。
  const anniversary = formatHandoverDate(Date.now() - 100 * DAY);
  const patched = await request(b.token, "PATCH", "/api/relationships/settings", {
    mode: "couple",
    anniversary,
  });
  assert.equal(patched.status, 200);
  const beforeB = await coupleState(b);
  const oldDays = beforeB.days;
  assert.ok(oldDays >= 100);

  const ended = await request(d.token, "POST", "/api/relationships/unbind", {
    mode: "couple",
    reason: "device",
  });
  assert.equal(ended.status, 200);
  const archive = ended.data.archive as RelationshipArchive;
  assert.equal(archive.reason, "device");

  // 未变的一方 B 用自己的档案生成承接码（接回情侣关系）。
  const listB = (await request(b.token, "GET", "/api/relationships/archives"))
    .data.archives as RelationshipArchive[];
  assert.equal(listB.length, 1);
  assert.equal(listB[0].id, archive.id);
  const invite = await request(
    b.token,
    "POST",
    "/api/relationships/handover/invite",
    { fromBindingId: archive.id, toMode: "couple" },
  );
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  assert.equal(invite.data.handover.fromMode, "couple");
  assert.equal(invite.data.handover.reason, "device");

  // 新注册账号 C 输入承接码 —— 换新账号场景。
  const e = await freshUser("新机丙");
  const accepted = await request(e.token, "POST", "/api/relationships/bind", {
    code: invite.data.handover.code,
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  const relationship = accepted.data.relationship;
  assert.equal(relationship.active, true);
  assert.equal(relationship.mode, "couple");
  assert.equal(relationship.partner.id, b.id);
  assert.ok(relationship.days >= oldDays);
  assert.equal(relationship.anniversary, anniversary);
  assert.equal(relationship.handover.fromBindingId, archive.id);
  assert.equal(relationship.handover.fromMode, "couple");
  assert.equal(relationship.handover.reason, "device");
  assert.equal(relationship.handover.days, oldDays);

  // 新账号 bootstrap：新关系带承接快照；本人没有历史档案。
  const eData = await bootstrap(e);
  assert.equal(eData.relationships.length, 1);
  assert.equal(eData.relationships[0].handover.reason, "device");
  assert.deepEqual(eData.archives, []);

  // 未变一方 B：新关系 + 旧档案 handedOver（C × B）。
  const bData = await bootstrap(b);
  const bCouple = bData.relationships.find((item: any) => item.mode === "couple");
  assert.equal(bCouple.partner.id, e.id);
  assert.equal(bCouple.handover.reason, "device");
  assert.equal(bData.archives.length, 1);
  assert.equal(bData.archives[0].handedOver, true);
  assert.equal(bData.archives[0].handedOverToMode, "couple");
  assert.equal(bData.conversations.find((item: any) => item.peer.id === e.id).isPartner, true);

  // 换机的一方 D 的旧档案也标记已承接。
  const dArchives = (await request(d.token, "GET", "/api/relationships/archives"))
    .data.archives as RelationshipArchive[];
  assert.equal(dArchives.length, 1);
  assert.equal(dArchives[0].handedOver, true);
  assert.equal(dArchives[0].handedOverToMode, "couple");
});

test("6. 承接码校验：过期 / 已用 / 自接 / 拉黑 / 目标模式被占 / 非情侣转家人 / AI", async () => {
  // 6a 过期码。
  {
    const { a, b, archive } = await unboundCouple("校验过甲", "校验过乙");
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "couple" },
    );
    assert.equal(invite.status, 200);
    app.db
      .prepare("UPDATE relationship_handover_codes SET expires_at = ? WHERE code = ?")
      .run(Date.now() - 1000, invite.data.handover.code);
    const expired = await request(b.token, "POST", "/api/relationships/bind", {
      code: invite.data.handover.code,
    });
    assert.equal(expired.status, 400);
    assert.equal(expired.data.error, HANDOVER_COPY.errors.handoverCodeInvalid);
  }

  // 6b 已用码：接受一次后第三人再用 → 无效。
  {
    const { a, b, archive } = await unboundCouple("校验用甲", "校验用乙");
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "couple" },
    );
    const first = await request(b.token, "POST", "/api/relationships/bind", {
      code: invite.data.handover.code,
    });
    assert.equal(first.status, 200);
    const third = await freshUser("校验用丙");
    const reuse = await request(third.token, "POST", "/api/relationships/bind", {
      code: invite.data.handover.code,
    });
    assert.equal(reuse.status, 400);
    assert.equal(reuse.data.error, HANDOVER_COPY.errors.handoverCodeInvalid);
  }

  // 6c 自接：生成者自己输入自己的承接码 → 不能和自己承接。
  {
    const { a, archive } = await unboundCouple("自接甲", "自接乙");
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "couple" },
    );
    const self = await request(a.token, "POST", "/api/relationships/bind", {
      code: invite.data.handover.code,
    });
    assert.equal(self.status, 400);
    assert.equal(self.data.error, HANDOVER_COPY.errors.handoverSelf);
  }

  // 6d 拉黑：生成码后对方拉黑生成者，再接受 → 你们之间暂时无法承接。
  {
    const { a, b, archive } = await unboundCouple("拉黑甲", "拉黑乙");
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "couple" },
    );
    const blocked = await request(b.token, "POST", "/api/blocks", {
      userId: a.id,
    });
    assert.equal(blocked.status, 200);
    const rejected = await request(b.token, "POST", "/api/relationships/bind", {
      code: invite.data.handover.code,
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.error, HANDOVER_COPY.errors.handoverBlocked);
  }

  // 6e 目标模式被生成者自己占用。
  {
    const { a, archive } = await unboundCouple("占己甲", "占己乙");
    const x = await freshUser("占己丙");
    const familyInvite = await request(
      a.token,
      "POST",
      "/api/relationships/invite",
      { mode: "family" },
    );
    const familyBound = await request(x.token, "POST", "/api/relationships/bind", {
      code: familyInvite.data.code,
    });
    assert.equal(familyBound.status, 200);
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "family" },
    );
    assert.equal(invite.status, 400);
    assert.equal(
      invite.data.error,
      HANDOVER_COPY.errors.handoverModeTakenSelf("家人"),
    );
  }

  // 6f 目标模式被来源另一方占用。
  {
    const { a, b, archive } = await unboundCouple("占他甲", "占他乙");
    const y = await freshUser("占他丙");
    const familyInvite = await request(
      b.token,
      "POST",
      "/api/relationships/invite",
      { mode: "family" },
    );
    const familyBound = await request(y.token, "POST", "/api/relationships/bind", {
      code: familyInvite.data.code,
    });
    assert.equal(familyBound.status, 200);
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "family" },
    );
    assert.equal(invite.status, 400);
    assert.equal(
      invite.data.error,
      HANDOVER_COPY.errors.handoverModeTakenPeer("家人"),
    );
  }

  // 6g 非情侣的生效关系不能承接为家人（兄弟 → 家人）。
  {
    const a = await freshUser("兄弟甲");
    const b = await freshUser("兄弟乙");
    const invite = await request(a.token, "POST", "/api/relationships/invite", {
      mode: "bro",
    });
    const bound = await request(b.token, "POST", "/api/relationships/bind", {
      code: invite.data.code,
    });
    assert.equal(bound.status, 200);
    const broBindingId = bound.data.relationship.bindingId;
    const handover = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: broBindingId, toMode: "family" },
    );
    assert.equal(handover.status, 400);
    assert.equal(handover.data.error, HANDOVER_COPY.errors.handoverOnlyCouple);
    // 生效情侣关系也不能承接成同一种模式。
    const coupleA = await freshUser("同模甲");
    const coupleB = await freshUser("同模乙");
    const coupleBound = await bindCouple(coupleA, coupleB);
    const sameMode = await request(
      coupleA.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: coupleBound.bindingId, toMode: "couple" },
    );
    assert.equal(sameMode.status, 400);
    assert.equal(sameMode.data.error, HANDOVER_COPY.errors.handoverSameMode);
  }

  // 6h AI 账号不能生成 / 接受承接码。
  {
    const { a, archive } = await unboundCouple("AI甲", "AI乙");
    const invite = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "couple" },
    );
    assert.equal(invite.status, 200);
    assert.throws(
      () => acceptHandoverCode(app.db, AI_ASSISTANT_USER_ID, invite.data.handover.code),
      (error: any) => error?.message === HANDOVER_COPY.errors.handoverAi,
    );
    assert.throws(
      () => createRelationshipHandoverInvite(app.db, AI_ASSISTANT_USER_ID, archive.id, "couple"),
      (error: any) => error?.message === HANDOVER_COPY.errors.handoverAi,
    );
  }

  // 6i 完全不存在的码仍然抛原有的邀请码文案（普通邀请码路径不变）。
  {
    const { b } = await unboundCouple("未知码甲", "未知码乙");
    const unknown = await request(b.token, "POST", "/api/relationships/bind", {
      code: "ZZZZZZ",
    });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.data.error, "邀请码无效或已过期");
  }

  // 6j 非情侣 active + 无效 mode 的生成校验（未知关系模式）。
  {
    const { a, archive } = await unboundCouple("模式甲", "模式乙");
    const badMode = await request(
      a.token,
      "POST",
      "/api/relationships/handover/invite",
      { fromBindingId: archive.id, toMode: "partner" },
    );
    assert.equal(badMode.status, 400);
    assert.equal(badMode.data.error, "未知的关系模式");
  }
});

test("7. 冷却：普通邀请码 7 天仍在；承接码接受不受 7 天冷却限制", async () => {
  // 普通邀请码：解除后 7 天内不能和同一人重新绑定同一模式。
  const a = await freshUser("冷却甲");
  const b = await freshUser("冷却乙");
  await bindCouple(a, b);
  await request(a.token, "POST", "/api/relationships/unbind", {
    mode: "couple",
    reason: "other",
  });
  const invite = await request(a.token, "POST", "/api/relationships/invite", {
    mode: "couple",
  });
  assert.equal(invite.status, 200);
  const blocked = await request(b.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /7 天/);

  // 承接码：解除后立刻用承接码接回成功（双方明确用码确认，不受冷却限制）。
  const c = await freshUser("冷却丙");
  const d = await freshUser("冷却丁");
  await bindCouple(c, d);
  const ended = await request(c.token, "POST", "/api/relationships/unbind", {
    mode: "couple",
    reason: "breakup",
  });
  assert.equal(ended.status, 200);
  const handover = await request(
    c.token,
    "POST",
    "/api/relationships/handover/invite",
    { fromBindingId: ended.data.archive.id, toMode: "couple" },
  );
  assert.equal(handover.status, 200);
  const restored = await request(d.token, "POST", "/api/relationships/bind", {
    code: handover.data.handover.code,
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
  assert.equal(restored.data.relationship.active, true);
  assert.equal(restored.data.relationship.mode, "couple");
  assert.equal(restored.data.relationship.partner.id, c.id);
});

test("8. 旧接口兼容：/api/couple/unbind 无 reason → other；老库自动迁移", async () => {
  // 旧接口全链路：`{ couple }` 响应结构不变，可额外带 archive。
  const a = await freshUser("旧接口甲");
  const b = await freshUser("旧接口乙");
  const invite = await request(a.token, "POST", "/api/couple/invite", {});
  assert.equal(invite.status, 200);
  const bound = await request(b.token, "POST", "/api/couple/bind", {
    code: invite.data.code,
  });
  assert.equal(bound.status, 200);
  assert.equal(bound.data.couple.active, true);
  const unbound = await request(a.token, "POST", "/api/couple/unbind", {});
  assert.equal(unbound.status, 200);
  assert.deepEqual(unbound.data.couple, { active: false, mode: "couple" });
  assert.equal(unbound.data.archive.reason, "other");
  assert.equal(unbound.data.archive.mode, "couple");
  const archives = (await request(a.token, "GET", "/api/relationships/archives"))
    .data.archives as RelationshipArchive[];
  assert.equal(archives.length, 1);
  assert.equal(archives[0].id, unbound.data.archive.id);
  // 旧接口缺省 reason → other，系统消息按 other 的承接文案生成。
  const conversations = await request(a.token, "GET", "/api/conversations");
  const direct = conversations.data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === b.id,
  );
  assert.equal(direct.lastMessage.type, "system");
  assert.equal(
    direct.lastMessage.content,
    handoverSystemMessage("other", "情侣"),
  );

  // 老库：没有承接新列 / 新表 → openDb 自动补列建表，seed 情侣关系可正常读。
  const legacyPath = path.join(tmp, "legacy-handover.db");
  const legacy = openDb(legacyPath);
  legacy.exec(`
    ALTER TABLE couple_bindings DROP COLUMN unbind_reason;
    ALTER TABLE couple_bindings DROP COLUMN handover_from_id;
    ALTER TABLE couple_bindings DROP COLUMN handover_from_mode;
    ALTER TABLE couple_bindings DROP COLUMN handover_from_label;
    ALTER TABLE couple_bindings DROP COLUMN handover_reason;
    ALTER TABLE couple_bindings DROP COLUMN handover_from_since;
    ALTER TABLE couple_bindings DROP COLUMN handover_from_days;
    DROP TABLE relationship_handover_codes;
  `);
  legacy.close();

  const migrated = openDb(legacyPath);
  try {
    const columns = (
      migrated.prepare("PRAGMA table_info(couple_bindings)").all() as any[]
    ).map((row) => row.name);
    for (const column of [
      "unbind_reason",
      "handover_from_id",
      "handover_from_mode",
      "handover_from_label",
      "handover_reason",
      "handover_from_since",
      "handover_from_days",
    ]) {
      assert.ok(columns.includes(column), `missing migrated column ${column}`);
    }
    const tableNames = (
      migrated
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as any[]
    ).map((row) => row.name);
    assert.ok(tableNames.includes("relationship_handover_codes"));
    const indexNames = (
      migrated
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as any[]
    ).map((row) => row.name);
    assert.ok(indexNames.includes("idx_handover_codes_user"));

    // seed 的情侣关系可正常读（老数据不丢）。
    const seeded = getCoupleState(migrated, "u_lin");
    assert.equal(seeded.active, true);
    assert.equal(seeded.mode, "couple");
    assert.equal(seeded.partner?.id, "u_su");
    assert.equal(seeded.theme, "rose");
    assert.equal(seeded.anniversary, "2025-05-20");
    assert.deepEqual(listRelationshipArchives(migrated, "u_lin"), []);

    // 迁移后承接能力可用：解除 → 档案 + 承接码。
    const result = unbind(migrated, "u_lin", "couple", "breakup");
    assert.equal(result.archive.reason, "breakup");
    assert.equal(getBindingById(migrated, result.archive.id)?.status, "unbound");
    assert.equal(listRelationshipArchives(migrated, "u_lin").length, 1);
    const invite = createRelationshipHandoverInvite(
      migrated,
      "u_lin",
      result.archive.id,
      "couple",
    );
    assert.equal(invite.fromMode, "couple");
    assert.equal(invite.reason, "breakup");
    const accepted = acceptHandoverCode(migrated, "u_su", invite.code);
    assert.equal(accepted?.active, true);
    assert.equal(accepted?.handover?.fromBindingId, result.archive.id);
  } finally {
    migrated.close();
  }
});

test("9. 管理员强制解除（admin）档案可见；拉黑自动解除（blocked）双方都不下发", async () => {
  const admin = await loginDemo("13800000004");
  const h = await freshUser("管理甲");
  const i = await freshUser("管理乙");
  await bindCouple(h, i);
  const adminUnbind = await request(
    admin.token,
    "POST",
    `/api/admin/users/${h.id}/unbind-couple`,
    {},
  );
  assert.equal(adminUnbind.status, 200);
  const hArchives = (await request(h.token, "GET", "/api/relationships/archives"))
    .data.archives as RelationshipArchive[];
  assert.equal(hArchives.length, 1);
  assert.equal(hArchives[0].reason, "other"); // admin 内部原因按 other 展示
  assert.equal(hArchives[0].handedOver, false);
  const iArchives = (await request(i.token, "GET", "/api/relationships/archives"))
    .data.archives as RelationshipArchive[];
  assert.equal(iArchives.length, 1);
  assert.equal(iArchives[0].reason, "other");
  // 管理员强制解除的系统消息仍是旧文案（内部动作）。
  const hConversations = await request(h.token, "GET", "/api/conversations");
  const hDirect = hConversations.data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === i.id,
  );
  assert.equal(hDirect.lastMessage.content, "情侣绑定已解除");

  // 拉黑自动解除：reason=blocked 的档案双方都不返回（行保留但不展示）。
  const k = await freshUser("拉黑甲");
  const l = await freshUser("拉黑乙");
  await bindCouple(k, l);
  const blocked = await request(k.token, "POST", "/api/blocks", { userId: l.id });
  assert.equal(blocked.status, 200);
  assert.deepEqual(
    (await request(k.token, "GET", "/api/relationships/archives")).data.archives,
    [],
  );
  assert.deepEqual(
    (await request(l.token, "GET", "/api/relationships/archives")).data.archives,
    [],
  );
  assert.deepEqual((await bootstrap(k)).archives, []);
  assert.deepEqual((await bootstrap(l)).archives, []);
  const [low, high] = [k.id, l.id].sort();
  const row = app.db
    .prepare(
      "SELECT status, unbind_reason FROM couple_bindings WHERE user_low = ? AND user_high = ?",
    )
    .get(low, high) as any;
  assert.equal(row.status, "unbound");
  assert.equal(row.unbind_reason, "blocked");
});

test("10. 回归：普通邀请码路径不变（自建关系快照 / 情侣奖励 / 同一对人规则）", async () => {
  // 自建关系：绑定时把发起人的模板快照进绑定行。
  const a = await freshUser("自建甲");
  const b = await freshUser("自建乙");
  const custom = await request(a.token, "POST", "/api/relationship-modes", {
    label: "搭子",
    icon: "coffee",
    color: "#1F7ECF",
  });
  assert.equal(custom.status, 200, JSON.stringify(custom.data));
  const customMode = custom.data.mode.id;
  const invite = await request(a.token, "POST", "/api/relationships/invite", {
    mode: customMode,
  });
  assert.equal(invite.status, 200);
  const bound = await request(b.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(bound.status, 200);
  assert.equal(bound.data.relationship.mode, customMode);
  assert.deepEqual(bound.data.relationship.custom, {
    label: "搭子",
    icon: "coffee",
    color: "#1F7ECF",
  });
  const snapshotArchiveInvite = await request(
    a.token,
    "POST",
    "/api/relationships/invite",
    { mode: "couple" },
  );
  // 同一对人只能有一段关系：已有自建关系时再绑情侣 → 现有文案。
  const clash = await request(b.token, "POST", "/api/relationships/bind", {
    code: snapshotArchiveInvite.data.code,
  });
  assert.equal(clash.status, 400);
  assert.equal(clash.data.error, "你们已经是搭子关系了，先解除再换一种关系");

  // 情侣首次绑定奖励：双方各 +15 币 + 限定主题（ref 按同一对去重）。
  const c = await freshUser("奖励甲");
  const d = await freshUser("奖励乙");
  const coupleInvite = await request(c.token, "POST", "/api/couple/invite", {});
  const coupleBound = await request(d.token, "POST", "/api/couple/bind", {
    code: coupleInvite.data.code,
  });
  assert.equal(coupleBound.status, 200);
  assert.equal(coupleBound.data.reward.coins, 15);
  assert.equal(coupleBound.data.reward.themeId, "bonded");
});
