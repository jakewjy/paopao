import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

async function login(phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(response.status, 200, `login ${phone} failed`);
  return response.json() as Promise<{ token: string; user: any }>;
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

async function closeSocket(ws: WebSocket | null): Promise<void> {
  if (!ws) return;
  await new Promise<void>((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once("close", () => resolve());
    ws.close();
  });
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-reminders-test-"));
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

test("seeded announcements can be read one by one and all at once", async () => {
  const lin = await login("13800000001");
  const center = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(center.status, 200);
  assert.equal(center.data.center.announcements.length, 3);
  assert.equal(center.data.center.counts.updates, 3);
  assert.equal(center.data.center.counts.total, 3);

  const first = center.data.center.announcements[0];
  const read = await request(
    lin.token,
    "POST",
    `/api/announcements/${first.id}/read`,
  );
  assert.equal(read.status, 200);
  assert.equal(read.data.announcement.read, true);

  const afterRead = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(afterRead.data.center.counts.updates, 2);

  const all = await request(lin.token, "POST", "/api/announcements/read-all");
  assert.equal(all.status, 200);
  assert.equal(all.data.center.counts.updates, 0);
  assert.equal(all.data.center.counts.total, 0);

  // 已读状态是按用户存的，别的用户还是未读。
  const su = await login("13800000002");
  const suCenter = await request(su.token, "GET", "/api/reminder-center");
  assert.equal(suCenter.data.center.counts.updates, 3);
});

test("reminders can be created, fired, rescheduled and deleted", async () => {
  const lin = await login("13800000001");
  const dueAt = Date.now() + 60_000;

  const created = await request(lin.token, "POST", "/api/reminders", {
    title: "给苏晚买周年礼物",
    note: "下班路上",
    repeat: "none",
    dueAt,
  });
  assert.equal(created.status, 200);
  const reminder = created.data.reminder;
  assert.equal(reminder.title, "给苏晚买周年礼物");
  assert.equal(reminder.nextAt, dueAt);
  assert.equal(reminder.enabled, true);

  const center = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(center.data.center.reminders.length, 1);
  assert.equal(center.data.center.counts.reminders, 0, "还没到点不算待提醒");

  // 必须用服务端算出的 nextAt 回报，错的时间会被拒绝。
  const wrong = await request(
    lin.token,
    "POST",
    `/api/reminders/${reminder.id}/fired`,
    { occurrence: dueAt - 30_000 },
  );
  assert.equal(wrong.status, 400);

  // 还没到点也不能提前回报。
  const early = await request(
    lin.token,
    "POST",
    `/api/reminders/${reminder.id}/fired`,
    { occurrence: dueAt },
  );
  assert.equal(early.status, 400);

  // 把提醒改到 1 秒后（模拟到点），再回报。
  const moved = await request(
    lin.token,
    "PATCH",
    `/api/reminders/${reminder.id}`,
    { dueAt: Date.now() + 1000 },
  );
  assert.equal(moved.status, 200);
  const fireAt = moved.data.reminder.nextAt;
  const fired = await request(
    lin.token,
    "POST",
    `/api/reminders/${reminder.id}/fired`,
    { occurrence: fireAt },
  );
  assert.equal(fired.status, 200);
  assert.equal(fired.data.reminder.lastFiredAt, fireAt);
  assert.equal(fired.data.reminder.nextAt, fireAt, "一次性提醒保留原时间");

  // 重复回报是幂等的，不会报错也不会再触发。
  const again = await request(
    lin.token,
    "POST",
    `/api/reminders/${reminder.id}/fired`,
    { occurrence: fireAt },
  );
  assert.equal(again.status, 200);

  const centerAfter = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(centerAfter.data.center.counts.reminders, 0);
  assert.equal(
    centerAfter.data.center.reminders[0].lastFiredAt,
    fireAt,
  );

  // 改成每年重复会重置提醒状态，nextAt 落在明年同一时刻。
  const yearly = await request(
    lin.token,
    "PATCH",
    `/api/reminders/${reminder.id}`,
    { repeat: "yearly", dueAt: Date.now() + 1000 },
  );
  assert.equal(yearly.status, 200);
  assert.equal(yearly.data.reminder.lastFiredAt, undefined);
  const yearlyFireAt = yearly.data.reminder.nextAt;
  const firedYearly = await request(
    lin.token,
    "POST",
    `/api/reminders/${reminder.id}/fired`,
    { occurrence: yearlyFireAt },
  );
  assert.equal(firedYearly.status, 200);
  const nextYear = new Date(yearlyFireAt);
  nextYear.setFullYear(nextYear.getFullYear() + 1);
  assert.equal(
    firedYearly.data.reminder.nextAt,
    nextYear.getTime(),
    "每年提醒提醒过后顺延一年",
  );

  const removed = await request(
    lin.token,
    "DELETE",
    `/api/reminders/${reminder.id}`,
  );
  assert.equal(removed.status, 200);
  const empty = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(empty.data.center.reminders.length, 0);
});

test("reminder validation rejects empty titles and past times", async () => {
  const lin = await login("13800000001");
  const empty = await request(lin.token, "POST", "/api/reminders", {
    title: "   ",
    dueAt: Date.now() + 60_000,
  });
  assert.equal(empty.status, 400);

  const past = await request(lin.token, "POST", "/api/reminders", {
    title: "过去的事",
    dueAt: Date.now() - 10 * 60_000,
  });
  assert.equal(past.status, 400);
});

test("priority only works on direct chats and bypasses mute in the summary", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const bootstrap = await request(lin.token, "GET", "/api/bootstrap");
  const direct = bootstrap.data.conversations.find(
    (item: any) => item.kind === "direct" && item.peer.id === su.user.id,
  );
  assert.ok(direct);

  const ws = await connect(lin.token);
  const updated = waitFor(ws, "conversation:updated");
  const priority = await request(
    lin.token,
    "PATCH",
    `/api/conversations/${direct.id}/settings`,
    { priority: true },
  );
  assert.equal(priority.status, 200);
  assert.equal(priority.data.conversation.priority, true);
  await updated;

  const center = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(center.data.center.priority.length, 1);
  assert.equal(center.data.center.priority[0].conversationId, direct.id);
  assert.equal(center.data.center.priority[0].peer.name, "苏晚");

  // 对方不受影响。
  const suBootstrap = await request(su.token, "GET", "/api/bootstrap");
  const suDirect = suBootstrap.data.conversations.find(
    (item: any) => item.id === direct.id,
  );
  assert.equal(suDirect.priority, false);

  // 群聊不支持特别关心。
  const group = bootstrap.data.conversations.find(
    (item: any) => item.kind === "group",
  );
  const groupPriority = await request(
    lin.token,
    "PATCH",
    `/api/conversations/${group.id}/settings`,
    { priority: true },
  );
  assert.equal(groupPriority.status, 400);

  // 关闭后从提醒中心消失。
  await request(lin.token, "PATCH", `/api/conversations/${direct.id}/settings`, {
    priority: false,
  });
  const after = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(after.data.center.priority.length, 0);
  await closeSocket(ws);
});

test("only admins can publish, and publishing pushes to every online user", async () => {
  const lin = await login("13800000001");
  const admin = await login("13800000004");
  const adminBefore = await request(admin.token, "GET", "/api/reminder-center");
  const beforeAdminUpdates = adminBefore.data.center.counts.updates;

  const denied = await request(lin.token, "POST", "/api/announcements", {
    version: "9.9.9",
    title: "偷偷发布",
    items: ["不该成功"],
  });
  assert.equal(denied.status, 403);

  const ws = await connect(lin.token);
  const pushed = waitFor(ws, "announcement:new");
  const published = await request(admin.token, "POST", "/api/announcements", {
    version: "0.4.0",
    title: "提醒中心上线",
    items: ["新功能会在这里提醒", "特别关心支持免打扰例外"],
  });
  assert.equal(published.status, 200);
  assert.equal(published.data.announcement.read, true, "发布者自己算已读");
  const event = await pushed;
  assert.equal(event.announcement.version, "0.4.0");
  assert.equal(event.announcement.read, false);

  // 发布者自己的公告落库时就是已读，刷新后不会给自己加红点。
  const adminCenter = await request(admin.token, "GET", "/api/reminder-center");
  assert.equal(
    adminCenter.data.center.announcements.find(
      (item: any) => item.id === published.data.announcement.id,
    ).read,
    true,
  );
  // 管理员自己的未读公告数不应该因为自己发布而增加。
  assert.equal(adminCenter.data.center.counts.updates, beforeAdminUpdates);

  const center = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(center.data.center.announcements[0].version, "0.4.0");
  // 前面测试已经把这个用户的旧公告都标为已读，所以只有新公告算未读。
  assert.equal(center.data.center.counts.updates, 1);

  // 空的更新内容会被拒绝。
  const invalid = await request(admin.token, "POST", "/api/announcements", {
    version: "0.4.1",
    title: "没有内容",
    items: [],
  });
  assert.equal(invalid.status, 400);
  await closeSocket(ws);
});

test("internal announcements are only visible and counted for admins", async () => {
  const admin = await login("13800000004");
  const lin = await login("13800000001");
  const adminBefore = await request(admin.token, "GET", "/api/reminder-center");
  const linBefore = await request(lin.token, "GET", "/api/reminder-center");
  const adminBeforeUpdates = adminBefore.data.center.counts.updates;
  const linBeforeUpdates = linBefore.data.center.counts.updates;
  const linBeforeTotal = linBefore.data.center.counts.total;

  // 非管理员仍然不能发布，哪怕指定成内部更新。
  const denied = await request(lin.token, "POST", "/api/announcements", {
    version: "9.9.9",
    title: "偷偷发布",
    items: ["不该成功"],
    audience: "internal",
  });
  assert.equal(denied.status, 403);

  // 受众只认 all / internal，别的值直接 400。
  const invalidAudience = await request(
    admin.token,
    "POST",
    "/api/announcements",
    {
      version: "0.9.1",
      title: "受众不对",
      items: ["不该成功"],
      audience: "everyone",
    },
  );
  assert.equal(invalidAudience.status, 400);

  // 管理员发布内部更新：不给自己记已读，好让红点提醒自己。
  const internal = await request(admin.token, "POST", "/api/announcements", {
    version: "0.9.0",
    title: "内部更新",
    items: ["这条只有管理员能看到"],
    audience: "internal",
  });
  assert.equal(internal.status, 200);
  assert.equal(internal.data.announcement.audience, "internal");
  assert.equal(
    internal.data.announcement.read,
    false,
    "内部更新不写发布者已读",
  );

  // 管理员能看到，并且计入未读。
  const adminAfter = await request(admin.token, "GET", "/api/reminder-center");
  const adminItem = adminAfter.data.center.announcements.find(
    (item: any) => item.id === internal.data.announcement.id,
  );
  assert.ok(adminItem, "管理员能看到内部更新");
  assert.equal(adminItem.audience, "internal");
  assert.equal(
    adminAfter.data.center.counts.updates,
    adminBeforeUpdates + 1,
    "内部更新计入管理员的未读数",
  );

  // 普通用户看不到、未读计数和铃铛角标都不算。
  const linAfter = await request(lin.token, "GET", "/api/reminder-center");
  assert.equal(
    linAfter.data.center.announcements.some(
      (item: any) => item.id === internal.data.announcement.id,
    ),
    false,
    "普通用户看不到内部更新",
  );
  assert.equal(linAfter.data.center.counts.updates, linBeforeUpdates);
  assert.equal(linAfter.data.center.counts.total, linBeforeTotal);

  // audience=all 的公告所有人可见，发布者仍然算已读。
  const publicPost = await request(admin.token, "POST", "/api/announcements", {
    version: "0.9.1",
    title: "所有人可见",
    items: ["这条所有人都能看到"],
    audience: "all",
  });
  assert.equal(publicPost.status, 200);
  assert.equal(publicPost.data.announcement.audience, "all");
  assert.equal(publicPost.data.announcement.read, true, "公开公告发布者已读");

  const linPublic = await request(lin.token, "GET", "/api/reminder-center");
  const publicItem = linPublic.data.center.announcements.find(
    (item: any) => item.id === publicPost.data.announcement.id,
  );
  assert.ok(publicItem, "普通用户能看到公开公告");
  assert.equal(publicItem.audience, "all");
  assert.equal(linPublic.data.center.counts.updates, linBeforeUpdates + 1);

  // 「全部标为已读」只处理普通用户看得到的公告，内部更新不写已读也不计数。
  const readAll = await request(lin.token, "POST", "/api/announcements/read-all");
  assert.equal(readAll.status, 200);
  assert.equal(
    readAll.data.marked,
    linPublic.data.center.counts.updates,
    "全部已读的数量不含内部更新",
  );
  assert.equal(readAll.data.center.counts.updates, 0);
});
