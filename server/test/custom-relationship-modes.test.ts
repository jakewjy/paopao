/**
 * 自建关系模式（用户自己创建的名字 + 图标 + 颜色）服务端验收测试。
 *
 * 覆盖契约 dsh-scratchpad/custom-relationship-modes-contract.md §2.5 的 8 组：
 * 1. 创建自建关系：默认空列表、创建成功、bootstrap 带 customModes、本人 WS 广播
 * 2. 校验：名称 1-6 字 / 空 / 7 字 / 内置重名 / 大小写重名 / 非法图标 / 非法颜色 / 第 7 个
 * 3. 邀请 + 绑定全链路：bootstrap / 双方 relationships 快照 / readReceipts / theme / 模板归属
 * 4. 聊天 / 会话：isPartner、couple.mode、couple.custom、系统消息
 * 5. 约束：使用中不可改删；解绑后可改删；删除作废未用邀请码；模板缺失 400
 * 6. 同一对人 / 同模式 / 7 天冷却：自建模式同样生效
 * 7. 旧接口兼容：/api/couple* 只操作情侣模式
 * 8. 老库迁移：没有 relationship_modes 表 / custom_* 列时启动自动补全，老情侣绑定仍可读
 */
import { coinDayKey } from "../../shared/coins.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import {
  RELATIONSHIP_COLOR_OPTIONS,
  RELATIONSHIP_ICON_OPTIONS,
} from "../../shared/relationships.ts";
import {
  createCustomRelationshipMode,
  createInvite,
  getActiveBinding,
  getCustomRelationshipMode,
  getRelationshipState,
  listCustomRelationshipModes,
  listRelationshipStates,
  openDb,
  unbindAllRelationships,
} from "../src/db.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
const CUSTOM_ID = /^c_[0-9a-z-]{8,64}$/;
const SNAPSHOT = { label: "搭子", icon: "crown", color: "#3E63DD" };

type Account = { token: string; id: string; name: string; phone: string };

async function loginDemo(phone: string): Promise<Account> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(response.status, 200, `demo login ${phone} failed`);
  const data = (await response.json()) as { token: string; user: any };
  return { token: data.token, id: data.user.id, name: data.user.name, phone };
}

let phoneSeq = 0;

/** 注册一个全新账号，避免测试之间互相污染关系状态。 */
async function freshUser(prefix = "测试"): Promise<Account> {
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

/** 创建一个自建关系模板，断言成功并返回模板。 */
async function createMode(
  account: Account,
  input: { label: string; icon: string; color: string },
): Promise<{ id: string; label: string; icon: string; color: string }> {
  const response = await request(
    account.token,
    "POST",
    "/api/relationship-modes",
    input,
  );
  assert.equal(
    response.status,
    200,
    `create mode ${input.label} failed: ${JSON.stringify(response.data)}`,
  );
  return response.data.mode;
}

/** 创建邀请码 + 对方绑定，返回绑定后的关系状态。 */
async function bindCustomPair(
  inviter: Account,
  binder: Account,
  mode: string,
): Promise<any> {
  const invite = await request(
    inviter.token,
    "POST",
    "/api/relationships/invite",
    { mode },
  );
  assert.equal(
    invite.status,
    200,
    `custom invite failed: ${JSON.stringify(invite.data)}`,
  );
  assert.equal(invite.data.mode, mode);
  const bound = await request(binder.token, "POST", "/api/relationships/bind", {
    code: invite.data.code,
  });
  assert.equal(
    bound.status,
    200,
    `custom bind failed: ${JSON.stringify(bound.data)}`,
  );
  return bound.data.relationship;
}

function findDirect(data: any, partnerId: string): any {
  const conversation = data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === partnerId,
  );
  assert.ok(conversation, `conversation with ${partnerId} not found`);
  return conversation;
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

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-custom-relationship-test-"));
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

test("1. 创建自建关系：默认空，创建后 bootstrap 带 customModes 并向本人广播", async () => {
  // 图标 / 颜色候选来自 shared registry，服务端只接受这一份。
  assert.ok(RELATIONSHIP_ICON_OPTIONS.some((item) => item.id === "crown"));
  assert.ok(
    RELATIONSHIP_COLOR_OPTIONS.some((item) => item.color === "#3E63DD"),
  );

  const a = await freshUser("自建");
  const empty = await request(a.token, "GET", "/api/relationship-modes");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.modes, []);
  assert.deepEqual((await bootstrap(a)).customModes, []);

  const ws = await connect(a.token);
  try {
    const broadcast = waitFor(ws, "relationship-modes:updated");
    const created = await request(a.token, "POST", "/api/relationship-modes", {
      label: " 搭子 ",
      icon: "crown",
      color: "#3e63dd",
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    const mode = created.data.mode;
    assert.match(mode.id, CUSTOM_ID);
    // 名称去空白、颜色统一大写。
    assert.equal(mode.label, "搭子");
    assert.equal(mode.icon, "crown");
    assert.equal(mode.color, "#3E63DD");
    assert.deepEqual(await broadcast, { type: "relationship-modes:updated" });

    const listing = await request(a.token, "GET", "/api/relationship-modes");
    assert.equal(listing.status, 200);
    assert.deepEqual(listing.data.modes, [mode]);

    // 第二个模板按创建时间排在后面。
    const second = await createMode(a, {
      label: "饭搭子",
      icon: "coffee",
      color: "#D98324",
    });
    assert.match(second.id, CUSTOM_ID);
    const ordered = await request(a.token, "GET", "/api/relationship-modes");
    assert.deepEqual(
      ordered.data.modes.map((item: any) => item.id),
      [mode.id, second.id],
    );

    // bootstrap 里带着模板（别人的模板不出现）。
    const aData = await bootstrap(a);
    assert.deepEqual(
      aData.customModes.map((item: any) => item.id),
      [mode.id, second.id],
    );
    assert.deepEqual(aData.relationships, []);
    assert.equal(aData.couple.active, false);

    const b = await freshUser("搭子伙伴");
    assert.deepEqual((await bootstrap(b)).customModes, []);
  } finally {
    closeSocket(ws);
  }
});

test("2. 创建 / 更新校验：名称、内置重名、大小写重名、图标、颜色、上限", async () => {
  const a = await freshUser("校验");

  const invalid: Array<[{ label?: unknown; icon?: unknown; color?: unknown }, string]> = [
    [{ label: "", icon: "crown", color: "#3E63DD" }, "关系名称要 1-6 个字"],
    [{ icon: "crown", color: "#3E63DD" }, "关系名称要 1-6 个字"],
    [{ label: "   ", icon: "crown", color: "#3E63DD" }, "关系名称要 1-6 个字"],
    // 7 个字
    [{ label: "一二三四五六七", icon: "crown", color: "#3E63DD" }, "关系名称要 1-6 个字"],
    [{ label: "情侣", icon: "crown", color: "#3E63DD" }, "这个名称是内置关系，换一个吧"],
    [{ label: "家人", icon: "crown", color: "#3E63DD" }, "这个名称是内置关系，换一个吧"],
    [{ label: "好搭子", icon: "not-an-icon", color: "#3E63DD" }, "没有这个图标"],
    [{ label: "好搭子", icon: "crown", color: "#123456" }, "没有这个颜色"],
  ];
  for (const [body, message] of invalid) {
    const response = await request(
      a.token,
      "POST",
      "/api/relationship-modes",
      body,
    );
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.data.error, message, JSON.stringify(body));
  }
  // 全部失败后列表仍然为空（失败不占额度）。
  assert.deepEqual(
    (await request(a.token, "GET", "/api/relationship-modes")).data.modes,
    [],
  );

  // 同一用户不能重名（忽略大小写）。
  const pal = await createMode(a, {
    label: "Pal",
    icon: "star",
    color: "#2F8F5B",
  });
  const dup = await request(a.token, "POST", "/api/relationship-modes", {
    label: "pal",
    icon: "moon",
    color: "#1F7ECF",
  });
  assert.equal(dup.status, 400);
  assert.equal(dup.data.error, "这个名称已经有了");

  // 更新同样校验，且改重名时不能和自己冲突，但能和自己的另一个模板冲突。
  const other = await createMode(a, {
    label: "饭搭子",
    icon: "coffee",
    color: "#D98324",
  });
  const badLabel = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${other.id}`,
    { label: "一二三四五六七" },
  );
  assert.equal(badLabel.status, 400);
  assert.equal(badLabel.data.error, "关系名称要 1-6 个字");
  const reserved = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${other.id}`,
    { label: "兄弟" },
  );
  assert.equal(reserved.status, 400);
  assert.equal(reserved.data.error, "这个名称是内置关系，换一个吧");
  const renameDup = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${other.id}`,
    { label: "pal" },
  );
  assert.equal(renameDup.status, 400);
  assert.equal(renameDup.data.error, "这个名称已经有了");
  const badIcon = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${other.id}`,
    { icon: "nope" },
  );
  assert.equal(badIcon.status, 400);
  assert.equal(badIcon.data.error, "没有这个图标");
  const badColor = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${other.id}`,
    { color: "#000000" },
  );
  assert.equal(badColor.status, 400);
  assert.equal(badColor.data.error, "没有这个颜色");
  // 同名不变（只改颜色）可以保存。
  const recolored = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${pal.id}`,
    { color: "#0F8C9E" },
  );
  assert.equal(recolored.status, 200);
  assert.equal(recolored.data.mode.label, "Pal");
  assert.equal(recolored.data.mode.color, "#0F8C9E");

  // 每人最多 6 个：最多创建 6 种自定义关系。
  const full = await freshUser("满额");
  const labels = ["一", "二", "三", "四", "五", "六"];
  for (const label of labels) {
    await createMode(full, {
      label: `关系${label}`,
      icon: "star",
      color: "#3E63DD",
    });
  }
  const seventh = await request(full.token, "POST", "/api/relationship-modes", {
    label: "关系七",
    icon: "star",
    color: "#3E63DD",
  });
  assert.equal(seventh.status, 400);
  assert.equal(seventh.data.error, "最多只能创建 6 种自定义关系");
});

test("3. 邀请 + 绑定全链路：双方拿到同一份快照，模板只属于创建者", async () => {
  const a = await freshUser("邀请甲");
  const b = await freshUser("邀请乙");
  const mode = await createMode(a, SNAPSHOT);
  assert.match(mode.id, CUSTOM_ID);

  const invite = await request(
    a.token,
    "POST",
    "/api/relationships/invite",
    { mode: mode.id },
  );
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  assert.equal(invite.data.mode, mode.id);
  assert.equal(String(invite.data.code).length, 6);

  const relationship = await bindCustomPair(a, b, mode.id);
  assert.equal(relationship.active, true);
  assert.equal(relationship.mode, mode.id);
  assert.deepEqual(relationship.custom, SNAPSHOT);
  assert.equal(relationship.partner.id, a.id);
  assert.equal(relationship.readReceipts, false);
  assert.equal(relationship.theme, "custom");
  assert.ok(relationship.days >= 1);
  assert.equal(
    relationship.anniversary,
    coinDayKey(),
  );

  // 创建者视角：关系带快照，模板还在。
  const aData = await bootstrap(a);
  assert.deepEqual(
    aData.relationships.map((item: any) => item.mode),
    [mode.id],
  );
  assert.deepEqual(aData.relationships[0].custom, SNAPSHOT);
  assert.equal(aData.relationships[0].partner.id, b.id);
  assert.deepEqual(
    aData.customModes.map((item: any) => item.id),
    [mode.id],
  );
  // 对方视角：没有模板，但关系仍完整显示（靠绑定快照）。
  const bData = await bootstrap(b);
  assert.deepEqual(
    bData.relationships.map((item: any) => item.mode),
    [mode.id],
  );
  assert.deepEqual(bData.relationships[0].custom, SNAPSHOT);
  assert.equal(bData.relationships[0].partner.id, a.id);
  assert.deepEqual(bData.customModes, []);

  // GET /api/relationships 同样带 custom。
  const listing = await request(b.token, "GET", "/api/relationships");
  assert.equal(listing.status, 200);
  assert.equal(listing.data.relationships.length, 1);
  assert.equal(listing.data.relationships[0].mode, mode.id);
  assert.deepEqual(listing.data.relationships[0].custom, SNAPSHOT);
  assert.equal(listing.data.couple.active, false);
});

test("4. 聊天 / 会话：isPartner、couple.mode、couple.custom 与绑定系统消息", async () => {
  const a = await freshUser("会话甲");
  const b = await freshUser("会话乙");
  const mode = await createMode(a, {
    label: "搭子",
    icon: "crown",
    color: "#3E63DD",
  });
  await bindCustomPair(a, b, mode.id);

  const aData = await bootstrap(a);
  const conversation = findDirect(aData, b.id);
  assert.equal(conversation.isPartner, true);
  assert.equal(conversation.couple.active, true);
  assert.equal(conversation.couple.mode, mode.id);
  assert.deepEqual(conversation.couple.custom, SNAPSHOT);
  assert.equal(conversation.couple.partner.id, b.id);
  // 绑定系统消息用自建定义：已绑定搭子关系。
  assert.equal(conversation.lastMessage.type, "system");
  assert.equal(
    conversation.lastMessage.content,
    `${b.name} 和 ${a.name} 已绑定搭子关系`,
  );

  const bConversations = await request(b.token, "GET", "/api/conversations");
  assert.equal(bConversations.status, 200);
  const bConversation = bConversations.data.conversations.find(
    (item: any) => item.id === conversation.id,
  );
  assert.ok(bConversation);
  assert.equal(bConversation.isPartner, true);
  assert.equal(bConversation.couple.mode, mode.id);
  assert.deepEqual(bConversation.couple.custom, SNAPSHOT);
  assert.equal(
    bConversation.lastMessage.content,
    `${b.name} 和 ${a.name} 已绑定搭子关系`,
  );

  // db 层也按快照解析（管理员强解 / 拉黑等内部路径共用）。
  const binding = getActiveBinding(app.db, a.id, mode.id);
  assert.ok(binding);
  const state = getRelationshipState(app.db, b.id, mode.id);
  assert.deepEqual(state.custom, SNAPSHOT);

  // 管理员强制解除 / 拉黑走的 unbindAllRelationships 也要按快照解掉自建关系。
  const forceUnbound = unbindAllRelationships(app.db, b.id);
  assert.equal(forceUnbound.length, 1);
  assert.equal(forceUnbound[0].mode, mode.id);
  assert.equal(forceUnbound[0].partnerId, a.id);
  assert.equal(forceUnbound[0].message.content, "搭子关系已解除");
  assert.deepEqual(listRelationshipStates(app.db, a.id), []);
  assert.deepEqual(listRelationshipStates(app.db, b.id), []);
});

test("5. 使用中不可改删；解绑后可改删；删模板作废未用邀请码；模板缺失 400", async () => {
  const a = await freshUser("约束甲");
  const b = await freshUser("约束乙");
  const c = await freshUser("约束丙");
  const mode = await createMode(a, SNAPSHOT);
  await bindCustomPair(a, b, mode.id);

  // 使用中：改 / 删都 400。
  const usingPatch = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${mode.id}`,
    { label: "别的名字" },
  );
  assert.equal(usingPatch.status, 400);
  assert.equal(usingPatch.data.error, "这段关系正在使用中，先解除再修改");
  const usingDelete = await request(
    a.token,
    "DELETE",
    `/api/relationship-modes/${mode.id}`,
  );
  assert.equal(usingDelete.status, 400);
  assert.equal(usingDelete.data.error, "这段关系正在使用中，先解除再删除");

  // 不是自己的模板：404。
  const foreignPatch = await request(
    c.token,
    "PATCH",
    `/api/relationship-modes/${mode.id}`,
    { label: "抢过来" },
  );
  assert.equal(foreignPatch.status, 404);
  assert.equal(foreignPatch.data.error, "没有找到这个关系模式");
  const foreignDelete = await request(
    c.token,
    "DELETE",
    `/api/relationship-modes/${mode.id}`,
  );
  assert.equal(foreignDelete.status, 404);
  assert.equal(foreignDelete.data.error, "没有找到这个关系模式");

  // 解绑后可以改、可以删。
  const unbound = await request(a.token, "POST", "/api/relationships/unbind", {
    mode: mode.id,
  });
  assert.equal(unbound.status, 200, JSON.stringify(unbound.data));
  assert.equal(unbound.data.relationship.active, false);
  assert.equal(unbound.data.relationship.mode, mode.id);
  assert.deepEqual((await bootstrap(b)).relationships, []);

  const renamed = await request(
    a.token,
    "PATCH",
    `/api/relationship-modes/${mode.id}`,
    { label: "饭搭子", icon: "coffee", color: "#D98324" },
  );
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.equal(renamed.data.mode.label, "饭搭子");
  assert.equal(renamed.data.mode.icon, "coffee");
  assert.equal(renamed.data.mode.color, "#D98324");

  const removed = await request(
    a.token,
    "DELETE",
    `/api/relationship-modes/${mode.id}`,
  );
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.data, { ok: true });
  assert.deepEqual(
    (await request(a.token, "GET", "/api/relationship-modes")).data.modes,
    [],
  );

  // 删除时顺带作废该模式未使用的邀请码。
  const mode2 = await createMode(a, {
    label: "饭团",
    icon: "star",
    color: "#2F8F5B",
  });
  const staleInvite = await request(
    a.token,
    "POST",
    "/api/relationships/invite",
    { mode: mode2.id },
  );
  assert.equal(staleInvite.status, 200);
  assert.equal(
    (await request(a.token, "DELETE", `/api/relationship-modes/${mode2.id}`))
      .status,
    200,
  );
  const bindRevoked = await request(
    b.token,
    "POST",
    "/api/relationships/bind",
    { code: staleInvite.data.code },
  );
  assert.equal(bindRevoked.status, 400);
  assert.equal(bindRevoked.data.error, "邀请码无效或已过期");
  // 已删除的模式不能再邀请。
  const inviteGone = await request(
    a.token,
    "POST",
    "/api/relationships/invite",
    { mode: mode2.id },
  );
  assert.equal(inviteGone.status, 400);
  assert.equal(inviteGone.data.error, "未知的关系模式");

  // 绕过删除逻辑（模拟模板被直接清掉）：邀请仍在，绑定时给「这个关系模式已经被删除了」。
  const mode3 = await createMode(a, {
    label: "临时",
    icon: "moon",
    color: "#1F7ECF",
  });
  const orphanInvite = createInvite(app.db, a.id, mode3.id);
  app.db.prepare("DELETE FROM relationship_modes WHERE id = ?").run(mode3.id);
  assert.equal(getCustomRelationshipMode(app.db, a.id, mode3.id), null);
  const orphanBind = await request(
    b.token,
    "POST",
    "/api/relationships/bind",
    { code: orphanInvite.code },
  );
  assert.equal(orphanBind.status, 400);
  assert.equal(orphanBind.data.error, "这个关系模式已经被删除了");
});

test("6. 同一对人 / 同模式 / 7 天冷却：自建模式同样生效", async () => {
  const a = await freshUser("约束者");
  const b = await freshUser("被绑者");
  const mode = await createMode(a, SNAPSHOT);
  await bindCustomPair(a, b, mode.id);

  // 同模式不能同时绑两个人（已有 active 绑定就不能再邀请）。
  const repeatInvite = await request(
    a.token,
    "POST",
    "/api/relationships/invite",
    { mode: mode.id },
  );
  assert.equal(repeatInvite.status, 400);
  assert.equal(repeatInvite.data.error, "你已经有一段搭子关系了");

  // 同一对人只能有一段关系（任意模式），换模式前先解除。
  const second = await createMode(a, {
    label: "死党",
    icon: "fire",
    color: "#E2582F",
  });
  const switchInvite = await request(
    a.token,
    "POST",
    "/api/relationships/invite",
    { mode: second.id },
  );
  assert.equal(switchInvite.status, 200);
  const switchBind = await request(b.token, "POST", "/api/relationships/bind", {
    code: switchInvite.data.code,
  });
  assert.equal(switchBind.status, 400);
  assert.equal(
    switchBind.data.error,
    "你们已经是搭子关系了，先解除再换一种关系",
  );

  // 解除后 7 天内不能和同一人重新绑定同一模式。
  const unbound = await request(a.token, "POST", "/api/relationships/unbind", {
    mode: mode.id,
  });
  assert.equal(unbound.status, 200);
  assert.equal(
    (await request(b.token, "GET", "/api/relationships")).data.relationships
      .length,
    0,
  );
  const reInvite = await request(
    a.token,
    "POST",
    "/api/relationships/invite",
    { mode: mode.id },
  );
  assert.equal(reInvite.status, 200);
  const reBind = await request(b.token, "POST", "/api/relationships/bind", {
    code: reInvite.data.code,
  });
  assert.equal(reBind.status, 400);
  assert.equal(
    reBind.data.error,
    "解除绑定后 7 天内不能和同一人重新绑定",
  );
});

test("7. 旧接口兼容：/api/couple* 只操作情侣模式", async () => {
  const a = await freshUser("旧接口甲");
  const b = await freshUser("旧接口乙");

  const coupleInvite = await request(
    a.token,
    "POST",
    "/api/couple/invite",
  );
  assert.equal(coupleInvite.status, 200);
  assert.equal(coupleInvite.data.mode, "couple");
  const coupleBind = await request(b.token, "POST", "/api/couple/bind", {
    code: coupleInvite.data.code,
  });
  assert.equal(coupleBind.status, 200);
  assert.equal(coupleBind.data.couple.mode, "couple");
  assert.equal(coupleBind.data.couple.custom, undefined);
  assert.equal(coupleBind.data.couple.readReceipts, true);
  assert.equal(coupleBind.data.couple.theme, "rose");

  // 自建模板不影响旧情侣接口。
  await createMode(a, SNAPSHOT);
  const coupleState = await request(a.token, "GET", "/api/couple");
  assert.equal(coupleState.status, 200);
  assert.equal(coupleState.data.couple.active, true);
  assert.equal(coupleState.data.couple.mode, "couple");
  assert.equal(coupleState.data.couple.custom, undefined);
  const listing = await request(a.token, "GET", "/api/relationships");
  assert.equal(listing.data.relationships.length, 1);
  assert.equal(listing.data.relationships[0].mode, "couple");
  assert.equal(listing.data.relationships[0].custom, undefined);

  // 旧解绑只解情侣，自建模板还在。
  const unbound = await request(a.token, "POST", "/api/couple/unbind");
  assert.equal(unbound.status, 200);
  assert.equal(unbound.data.couple.active, false);
  const aData = await bootstrap(a);
  assert.deepEqual(aData.relationships, []);
  assert.equal(aData.customModes.length, 1);
  assert.equal((await bootstrap(b)).relationships.length, 0);

  // 旧情侣设置接口不受自建关系影响。
  const freshCouple = await request(a.token, "GET", "/api/couple");
  assert.equal(freshCouple.data.couple.active, false);
});

test("8. 老库迁移：自动补 relationship_modes 表与 custom_* 列，老情侣绑定仍可读", async () => {
  const legacyPath = path.join(tmp, "legacy-custom.db");
  const boundAt = Date.parse("2025-05-20T20:00:00+08:00");

  // 先按当前 schema 建库，再降级成「自定义关系之前」的老库：
  // 没有 relationship_modes 表，couple_bindings 没有 custom_* 快照列。
  const modern = openDb(legacyPath);
  modern
    .prepare(
      `INSERT INTO users (id, phone, name, avatar_color, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run("u_legacy_a", "19999990011", "老甲", "#112233", "", boundAt);
  modern
    .prepare(
      `INSERT INTO users (id, phone, name, avatar_color, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run("u_legacy_b", "19999990012", "老乙", "#445566", "", boundAt);
  modern
    .prepare(
      `INSERT INTO couple_bindings
       (id, user_low, user_high, status, mode, initiated_by, created_at, bound_at)
       VALUES ('b_legacy', 'u_legacy_a', 'u_legacy_b', 'active', 'couple', 'u_legacy_a', ?, ?)`,
    )
    .run(boundAt, boundAt);
  modern
    .prepare(
      `INSERT INTO couple_settings
       (binding_id, read_receipts, theme, anniversary, updated_at)
       VALUES ('b_legacy', 1, 'rose', '2025-05-20', ?)`,
    )
    .run(boundAt);
  modern.exec("DROP TABLE relationship_modes;");
  modern.exec(
    "ALTER TABLE couple_bindings DROP COLUMN custom_label; " +
      "ALTER TABLE couple_bindings DROP COLUMN custom_icon; " +
      "ALTER TABLE couple_bindings DROP COLUMN custom_color;",
  );
  modern.close();

  // 真正要验证的：拿老库直接 openDb，自动补表 / 补列。
  const db = openDb(legacyPath);
  try {
    const columns = (
      db.prepare("PRAGMA table_info(couple_bindings)").all() as any[]
    ).map((row) => row.name);
    assert.ok(columns.includes("custom_label"));
    assert.ok(columns.includes("custom_icon"));
    assert.ok(columns.includes("custom_color"));
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as any[]
    ).map((row) => row.name);
    assert.ok(tables.includes("relationship_modes"));

    // 老情侣绑定照常读出：mode=couple，没有 custom 字段。
    const state = getRelationshipState(db, "u_legacy_a", "couple");
    assert.equal(state.active, true);
    assert.equal(state.mode, "couple");
    assert.equal(state.partner!.id, "u_legacy_b");
    assert.equal(state.readReceipts, true);
    assert.equal(state.theme, "rose");
    assert.equal(state.anniversary, "2025-05-20");
    assert.equal(state.custom, undefined);
    assert.equal(listCustomRelationshipModes(db, "u_legacy_a").length, 0);

    const bindingRow = db
      .prepare(
        "SELECT custom_label, custom_icon, custom_color FROM couple_bindings WHERE id = 'b_legacy'",
      )
      .get() as any;
    assert.equal(bindingRow.custom_label, null);
    assert.equal(bindingRow.custom_icon, null);
    assert.equal(bindingRow.custom_color, null);

    // 空字符串 mode 是更老的脏数据：查询时仍按情侣模式归一。
    db.prepare("UPDATE couple_bindings SET mode = '' WHERE id = 'b_legacy'").run();
    const emptyModeState = getRelationshipState(db, "u_legacy_a", "couple");
    assert.equal(emptyModeState.active, true);
    assert.equal(emptyModeState.mode, "couple");
    assert.equal(emptyModeState.custom, undefined);

    // 迁移后自建关系能力可用。
    const created = createCustomRelationshipMode(db, "u_legacy_a", {
      label: "搭子",
      icon: "crown",
      color: "#3E63DD",
    });
    assert.match(created.id, CUSTOM_ID);
    assert.deepEqual(listCustomRelationshipModes(db, "u_legacy_a"), [created]);
  } finally {
    db.close();
  }
});
