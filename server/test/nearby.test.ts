import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { NEARBY_GREETING } from "../../shared/nearby.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
const WANGJING = { lat: 39.9968, lng: 116.4815 };

async function login(phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(response.status, 200, `login ${phone} failed`);
  return response.json() as Promise<{ token: string; user: any }>;
}

let userSeq = 0;
async function register(name: string): Promise<{ token: string; user: any }> {
  userSeq += 1;
  const phone = `1370000${String(userSeq).padStart(4, "0")}`;
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  assert.equal(response.status, 200);
  return response.json() as Promise<{ token: string; user: any }>;
}

async function get(token: string, pathname: string): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  return response.json();
}

async function put(
  token: string,
  pathname: string,
  body: unknown,
): Promise<{ status: number; data: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    data: (await response.json().catch(() => ({}))) as any,
  };
}

async function post(
  token: string,
  pathname: string,
  body: unknown = {},
): Promise<{ status: number; data: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    data: (await response.json().catch(() => ({}))) as any,
  };
}

function nearbyPath(radius: number, center = WANGJING): string {
  return `/api/nearby?lat=${center.lat}&lng=${center.lng}&radius=${radius}`;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-nearby-test-"));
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

test("nearby list sorts by distance and hides phones, coordinates and admins", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const mood = await put(su.token, "/api/me/mood", { mood: "happy" });
  assert.equal(mood.status, 200);

  const settings = await get(lin.token, "/api/nearby/me");
  assert.equal(settings.settings.visible, true);
  assert.equal(settings.settings.label, "望京");

  const data = await get(lin.token, nearbyPath(5000));
  const names = data.people.map((person: any) => person.name);
  for (const expected of ["顾南", "苏晚", "白桃", "陈默", "阿泽", "小满", "周周"]) {
    assert.ok(names.includes(expected), `missing ${expected}`);
  }
  assert.ok(!names.includes("林一"), "self must not appear");
  assert.ok(!names.includes("泡泡审核"), "admin must not appear");
  assert.ok(!names.includes("沈青"), "5.9km is outside the 5km radius");
  assert.ok(!names.includes("温言"), "9.9km is outside the 5km radius");
  assert.equal(data.total, data.people.length);

  const distances = data.people.map((person: any) => person.distanceMeters);
  assert.deepEqual(
    distances,
    [...distances].sort((a: number, b: number) => a - b),
    "list should be sorted by distance",
  );

  for (const person of data.people) {
    assert.equal(typeof person.id, "string");
    assert.equal(typeof person.name, "string");
    assert.equal(typeof person.bio, "string");
    assert.equal(typeof person.isFriend, "boolean");
    assert.equal(typeof person.online, "boolean");
    assert.equal(person.phone, undefined, "phone must never be exposed");
    assert.equal(person.lat, undefined, "coordinates must never be exposed");
    assert.equal(person.lng, undefined, "coordinates must never be exposed");
    assert.ok(person.distanceMeters >= 10);
    // 1 公里内按 10 米、之外按 100 米取整。
    assert.equal(person.distanceMeters % (person.distanceMeters < 1000 ? 10 : 100), 0);
  }

  const suPerson = data.people.find((person: any) => person.name === "苏晚");
  const gu = data.people.find((person: any) => person.name === "顾南");
  assert.equal(suPerson.isFriend, true);
  assert.equal(gu.isFriend, false);
  assert.equal(suPerson.mood.key, "happy", "friend mood is visible");

  // 附近的大多数是陌生人：心情不因为一次定位就泄露。
  const stranger = data.people.find((person: any) => person.name === "白桃");
  assert.equal(stranger.mood, undefined);

  // 不传坐标时用自己保存的位置；半径越小，人越少。
  const saved = await get(lin.token, "/api/nearby?radius=5000");
  assert.equal(saved.people.length, data.people.length);
  const tight = await get(lin.token, nearbyPath(1000));
  assert.ok(!tight.people.some((person: any) => person.name === "小满"));
  assert.ok(tight.people.some((person: any) => person.name === "苏晚"));

  const wide = await get(lin.token, nearbyPath(10000));
  const wideNames = wide.people.map((person: any) => person.name);
  assert.ok(wideNames.includes("沈青"));
  assert.ok(wideNames.includes("温言"));
});

test("demo people are seeded across Beijing, Shanghai, Guangzhou, Shenzhen, Hangzhou and Chengdu", async () => {
  const lin = await login("13800000001");

  const shanghai = await get(
    lin.token,
    nearbyPath(5000, { lat: 31.2397, lng: 121.4998 }),
  );
  const shanghaiNames = shanghai.people.map((person: any) => person.name);
  assert.ok(shanghaiNames.includes("江屿"));
  assert.ok(shanghaiNames.includes("米粒"));
  assert.ok(!shanghaiNames.includes("顾南"));

  const guangzhou = await get(
    lin.token,
    nearbyPath(5000, { lat: 23.1195, lng: 113.3245 }),
  );
  const guangzhouNames = guangzhou.people.map((person: any) => person.name);
  assert.ok(guangzhouNames.includes("阿棠"));
  assert.ok(guangzhouNames.includes("小北"));
  assert.ok(guangzhouNames.includes("阿澄"));
  assert.ok(guangzhouNames.includes("阿森"));

  const shenzhen = await get(
    lin.token,
    nearbyPath(5000, { lat: 22.541, lng: 114.058 }),
  );
  assert.ok(
    shenzhen.people.some((person: any) => person.name === "阿岚"),
  );

  const hangzhou = await get(
    lin.token,
    nearbyPath(5000, { lat: 30.274, lng: 120.163 }),
  );
  assert.ok(
    hangzhou.people.some((person: any) => person.name === "阿杭"),
  );

  const chengdu = await get(
    lin.token,
    nearbyPath(5000, { lat: 30.657, lng: 104.081 }),
  );
  assert.ok(
    chengdu.people.some((person: any) => person.name === "阿蓉"),
  );
});

test("nearby settings require a location and control whether I am listed", async () => {
  const me = await register("位置测试");
  const lin = await login("13800000001");

  const initial = await get(me.token, "/api/nearby/me");
  assert.equal(initial.settings.visible, false);
  assert.equal(initial.settings.lat, undefined);

  const invisibleWithoutLocation = await put(me.token, "/api/nearby/me", {
    visible: true,
  });
  assert.equal(invisibleWithoutLocation.status, 400);

  const located = await put(me.token, "/api/nearby/me", {
    lat: 39.99681234,
    lng: 116.48151234,
    label: "测试咖啡馆",
  });
  assert.equal(located.status, 200);
  assert.equal(located.data.settings.label, "测试咖啡馆");
  assert.equal(located.data.settings.lat, 39.9968);
  assert.equal(located.data.settings.lng, 116.4815);
  assert.equal(located.data.settings.visible, false);

  // 只选了位置、还没公开时，别人看不到我。
  let listed = await get(lin.token, nearbyPath(1000));
  assert.ok(!listed.people.some((person: any) => person.name === "位置测试"));

  const visible = await put(me.token, "/api/nearby/me", { visible: true });
  assert.equal(visible.status, 200);
  assert.equal(visible.data.settings.visible, true);

  listed = await get(lin.token, nearbyPath(1000));
  const mine = listed.people.find(
    (person: any) => person.name === "位置测试",
  );
  assert.ok(mine, "visible user should be listed");
  assert.equal(mine.distanceMeters, 10);

  const hidden = await put(me.token, "/api/nearby/me", { visible: false });
  assert.equal(hidden.status, 200);
  assert.equal(hidden.data.settings.visible, false);
  listed = await get(lin.token, nearbyPath(1000));
  assert.ok(!listed.people.some((person: any) => person.name === "位置测试"));

  assert.equal((await put(me.token, "/api/nearby/me", { lat: 91, lng: 0 })).status, 400);
  assert.equal((await put(me.token, "/api/nearby/me", { lat: 1 })).status, 400);
  assert.equal(
    (await put(me.token, "/api/nearby/me", { visible: "yes" })).status,
    400,
  );
});

test("blocked users disappear from both sides of the nearby list", async () => {
  const a = await register("屏蔽甲");
  const b = await register("屏蔽乙");
  for (const user of [a, b]) {
    const saved = await put(user.token, "/api/nearby/me", {
      ...WANGJING,
      visible: true,
    });
    assert.equal(saved.status, 200);
  }

  const beforeA = await get(a.token, nearbyPath(1000));
  assert.ok(beforeA.people.some((person: any) => person.id === b.user.id));

  const blocked = await post(a.token, "/api/blocks", { userId: b.user.id });
  assert.equal(blocked.status, 200);

  const afterA = await get(a.token, nearbyPath(1000));
  assert.ok(!afterA.people.some((person: any) => person.id === b.user.id));
  const afterB = await get(b.token, nearbyPath(1000));
  assert.ok(!afterB.people.some((person: any) => person.id === a.user.id));

  const greet = await post(a.token, `/api/nearby/${b.user.id}/greet`);
  assert.equal(greet.status, 403);
});

test("greeting a nearby person creates one conversation and does not spam", async () => {
  const lin = await login("13800000001");

  const first = await post(lin.token, "/api/nearby/u_nearby_1/greet");
  assert.equal(first.status, 200);
  assert.equal(first.data.greeted, true);
  assert.equal(first.data.conversation.peer.name, "顾南");
  assert.equal(first.data.conversation.lastMessage.content, NEARBY_GREETING);

  const second = await post(lin.token, "/api/nearby/u_nearby_1/greet");
  assert.equal(second.status, 200);
  assert.equal(second.data.greeted, false);
  assert.equal(second.data.conversation.id, first.data.conversation.id);

  const messages = await get(
    lin.token,
    `/api/conversations/${first.data.conversation.id}/messages`,
  );
  assert.equal(
    messages.messages.filter((message: any) => message.content === NEARBY_GREETING)
      .length,
    1,
  );

  // 对方也能在会话里看到这条招呼。
  const gu = await login("13900000001");
  const peerView = await get(
    gu.token,
    `/api/conversations/${first.data.conversation.id}/messages`,
  );
  assert.ok(
    peerView.messages.some(
      (message: any) =>
        message.senderId === lin.user.id && message.content === NEARBY_GREETING,
    ),
  );

  assert.equal((await post(lin.token, `/api/nearby/${lin.user.id}/greet`)).status, 400);
  assert.equal((await post(lin.token, "/api/nearby/u_admin/greet")).status, 404);

  const hidden = await register("未公开的人");
  await put(hidden.token, "/api/nearby/me", { ...WANGJING });
  const hiddenGreet = await post(
    lin.token,
    `/api/nearby/${hidden.user.id}/greet`,
  );
  assert.equal(hiddenGreet.status, 404);
});

test("nearby listing validates radius and requires a center", async () => {
  const me = await register("新用户");
  const response = await fetch(`${base}/api/nearby?radius=5000`, {
    headers: { Authorization: `Bearer ${me.token}` },
  });
  assert.equal(response.status, 400);

  const badRadius = await fetch(`${base}${nearbyPath(2000)}`, {
    headers: { Authorization: `Bearer ${me.token}` },
  });
  assert.equal(badRadius.status, 400);

  const badCoords = await fetch(`${base}/api/nearby?lat=91&lng=0&radius=1000`, {
    headers: { Authorization: `Bearer ${me.token}` },
  });
  assert.equal(badCoords.status, 400);
});

test("online presence is reflected in the nearby list", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const ws = new WebSocket(
    `${base.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(su.token)}`,
  );
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  try {
    const data = await get(lin.token, nearbyPath(1000));
    const found = data.people.find((person: any) => person.id === su.user.id);
    assert.ok(found);
    assert.equal(found.online, true);
  } finally {
    ws.close();
  }
});
