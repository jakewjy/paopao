import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import {
  MOOD_CATEGORIES,
  MOOD_DURATION_MS,
  MOOD_HISTORY_DAYS,
  MOOD_HISTORY_MAX_DAYS,
  MOOD_NOTE_MAX,
  MOODS,
} from "../../shared/moods.ts";
import { setUserMood } from "../src/db.ts";
import { createApp } from "../src/http.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
const HOUR = 60 * 60 * 1000;

/** 和 service 一样按本地自然日切天，保证两边口径一致。 */
function localDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dayStart(offsetDays: number, now = Date.now()): number {
  const date = new Date(now);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + offsetDays,
  ).getTime();
}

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
        name: `测试 ${phone.slice(-4)}`,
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
): Promise<{ response: Response; data: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as any;
  return { response, data };
}

async function post(
  token: string,
  pathname: string,
  body: unknown,
): Promise<{ response: Response; data: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as any;
  return { response, data };
}

async function del(token: string, pathname: string): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  return response.json();
}

/** 读心情日历；days 省略时走服务端默认 14 天。 */
function getMoodHistory(token: string, days?: number): Promise<any> {
  const suffix = days === undefined ? "" : `?days=${days}`;
  return get(token, `/api/me/mood/history${suffix}`);
}

/** 新用例各自注册独立账号，避免和旧用例争 30 次/分钟的心情限流桶。 */
async function friends(
  phoneA: string,
  phoneB: string,
): Promise<{ a: { token: string; user: any }; b: { token: string; user: any } }> {
  const a = await login(phoneA);
  const b = await login(phoneB);
  const conversation = await post(b.token, "/api/conversations", { phone: phoneA });
  assert.equal(conversation.response.status, 200);
  return { a, b };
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

function expectNoEvent(
  ws: WebSocket,
  type: string,
  timeout = 500,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      resolve();
    }, timeout);
    const handler = (raw: WebSocket.RawData) => {
      const event = JSON.parse(raw.toString());
      if (event.type === type) {
        clearTimeout(timer);
        ws.off("message", handler);
        reject(new Error(`unexpected ${type} event`));
      }
    };
    ws.on("message", handler);
  });
}

async function connect(token: string): Promise<WebSocket> {
  const ws = new WebSocket(
    `${base.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}`,
  );
  // 先挂上 ready 监听再等 open，避免 ready 在 open 之后、监听之前到达。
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
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-mood-test-"));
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

test("心情可以设置、好友可见、可更换并取消", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  // 初始没有心情。
  const before = await get(lin.token, "/api/bootstrap");
  assert.equal(before.me.mood, undefined);

  const set = await put(lin.token, "/api/me/mood", { mood: "happy" });
  assert.equal(set.response.status, 200);
  assert.equal(set.data.mood.key, "happy");
  assert.equal(set.data.mood.label, "开心");
  assert.ok(set.data.mood.emoji);
  assert.equal(set.data.mood.category, "joy");
  assert.equal(set.data.mood.categoryLabel, "开心");
  assert.equal(set.data.mood.tone, "positive");
  assert.ok(set.data.mood.color);
  assert.ok(set.data.mood.background);
  assert.ok(set.data.mood.accent);
  assert.equal(set.data.user.mood.key, "happy");
  assert.equal(
    set.data.mood.expiresAt - set.data.mood.setAt,
    MOOD_DURATION_MS,
    "心情应持续 12 小时",
  );

  const current = await get(lin.token, "/api/me/mood");
  assert.equal(current.mood.key, "happy");
  assert.equal(current.mood.expiresAt, set.data.mood.expiresAt);

  const linBootstrap = await get(lin.token, "/api/bootstrap");
  assert.equal(linBootstrap.me.mood.key, "happy");

  // 好友（有单聊会话的人）能在 bootstrap 的会话 peer 上看到心情。
  const suBootstrap = await get(su.token, "/api/bootstrap");
  const peer = suBootstrap.conversations.find(
    (conversation: any) => conversation.kind === "direct" && conversation.peer.id === lin.user.id,
  );
  assert.ok(peer, "苏晚应该和林一有单聊会话");
  assert.equal(peer.peer.mood.key, "happy");
  assert.equal(peer.peer.mood.label, "开心");

  // 12 小时内重新设置：替换旧心情，而不是同时存在两个。
  const replaced = await put(lin.token, "/api/me/mood", { mood: "tired" });
  assert.equal(replaced.response.status, 200);
  assert.equal(replaced.data.mood.key, "tired");
  const suAfterReplace = await get(su.token, "/api/bootstrap");
  const peerAfterReplace = suAfterReplace.conversations.find(
    (conversation: any) => conversation.id === peer.id,
  );
  assert.equal(peerAfterReplace.peer.mood.key, "tired");
  assert.equal(peerAfterReplace.peer.mood.label, "疲惫");

  // 主动取消后，好友也立刻看不到。
  const cleared = await del(lin.token, "/api/me/mood");
  assert.equal(cleared.mood, null);
  assert.equal(cleared.user.mood, undefined);
  const suAfterClear = await get(su.token, "/api/bootstrap");
  const peerAfterClear = suAfterClear.conversations.find(
    (conversation: any) => conversation.id === peer.id,
  );
  assert.equal(peerAfterClear.peer.mood, undefined);
  assert.equal((await get(lin.token, "/api/me/mood")).mood, null);

  // 取消之后可以马上重新设置。
  const again = await put(lin.token, "/api/me/mood", { mood: "cry" });
  assert.equal(again.data.mood.key, "cry");
});

test("二十种心情都可以设置，未知 key 会被拒绝", async () => {
  // 独立账号：20 次 PUT 不会挤占老用例林一的限流桶。
  const user = await login("13700000001");
  const categoryById = new Map(MOOD_CATEGORIES.map((item) => [item.id, item]));

  for (const mood of MOODS) {
    const result = await put(user.token, "/api/me/mood", { mood: mood.key });
    assert.equal(result.response.status, 200, `${mood.key} 应该可以设置`);
    assert.equal(result.data.mood.key, mood.key);
    assert.equal(result.data.mood.label, mood.label);
    assert.equal(result.data.mood.emoji, mood.emoji);
    assert.equal(result.data.mood.category, mood.category);
    const category = categoryById.get(mood.category);
    assert.ok(category);
    assert.equal(result.data.mood.categoryLabel, category.label);
    assert.equal(result.data.mood.tone, category.tone);
    assert.equal(result.data.mood.color, mood.color);
    assert.equal(result.data.mood.background, mood.background);
    assert.equal(result.data.mood.accent, mood.accent);
  }

  // 至少验证一个新 key 的完整展示字段（新增 13 种里的一种）。
  const excited = await put(user.token, "/api/me/mood", {
    mood: "excited",
    note: "周五啦",
  });
  assert.equal(excited.response.status, 200);
  assert.equal(excited.data.mood.key, "excited");
  assert.equal(excited.data.mood.label, "兴奋");
  assert.equal(excited.data.mood.emoji, "🥳");
  assert.equal(excited.data.mood.category, "joy");
  assert.equal(excited.data.mood.categoryLabel, "开心");
  assert.equal(excited.data.mood.tone, "positive");

  const unknown = await put(user.token, "/api/me/mood", { mood: "unknown" });
  assert.equal(unknown.response.status, 400);
  const missing = await put(user.token, "/api/me/mood", {});
  assert.equal(missing.response.status, 400);

  // 校验失败不能破坏已经设置的心情。
  const current = await get(user.token, "/api/me/mood");
  assert.equal(current.mood.key, "excited");
  assert.equal(current.mood.note, "周五啦");
});

test("心情到期后自动消失，可以重新设置", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");

  const set = await put(lin.token, "/api/me/mood", { mood: "hopeful" });
  assert.equal(set.data.mood.key, "hopeful");

  // 直接把它改成 12 小时前过期，模拟时间流逝（不用真的等 12 小时）。
  app.db
    .prepare("UPDATE users SET mood_expires_at = ? WHERE id = ?")
    .run(Date.now() - 1000, lin.user.id);

  assert.equal((await get(lin.token, "/api/me/mood")).mood, null);
  const linBootstrap = await get(lin.token, "/api/bootstrap");
  assert.equal(linBootstrap.me.mood, undefined);

  const suBootstrap = await get(su.token, "/api/bootstrap");
  const peer = suBootstrap.conversations.find(
    (conversation: any) => conversation.peer.id === lin.user.id,
  );
  assert.equal(peer.peer.mood, undefined, "过期心情不应再出现在好友侧");

  // 过期之后可以重新设置，新的 12 小时重新计算。
  const again = await put(lin.token, "/api/me/mood", { mood: "angry" });
  assert.equal(again.response.status, 200);
  assert.equal(again.data.mood.key, "angry");
  assert.equal(again.data.mood.expiresAt - Date.now() > MOOD_DURATION_MS - 5000, true);
});

test("心情变化实时推送给好友，但不推给陌生人", async () => {
  const lin = await login("13800000001");
  const su = await login("13800000002");
  const stranger = await login(`139${String(Date.now()).slice(-8)}`);

  let linWs: WebSocket | null = null;
  let suWs: WebSocket | null = null;
  let strangerWs: WebSocket | null = null;
  try {
    linWs = await connect(lin.token);
    suWs = await connect(su.token);
    strangerWs = await connect(stranger.token);

    const strangerNoEvent = expectNoEvent(strangerWs, "user:updated");
    const linEvent = waitFor(linWs, "user:updated");
    const suEvent = waitFor(suWs, "user:updated");

    const result = await put(lin.token, "/api/me/mood", { mood: "overwhelmed" });
    assert.equal(result.response.status, 200);

    const [linPayload, suPayload] = await Promise.all([linEvent, suEvent]);
    assert.equal(linPayload.userId, lin.user.id);
    assert.equal(suPayload.userId, lin.user.id);
    // 自己的其他标签页也会收到；非好友收不到。
    await strangerNoEvent;

    const suBootstrap = await get(su.token, "/api/bootstrap");
    const peer = suBootstrap.conversations.find(
      (conversation: any) => conversation.peer.id === lin.user.id,
    );
    assert.equal(peer.peer.mood.key, "overwhelmed");

    const clearNoEvent = expectNoEvent(strangerWs, "user:updated");
    const suClear = waitFor(suWs, "user:updated");
    await del(lin.token, "/api/me/mood");
    const clearPayload = await suClear;
    assert.equal(clearPayload.userId, lin.user.id);
    await clearNoEvent;
  } finally {
    await closeSocket(linWs);
    await closeSocket(suWs);
    await closeSocket(strangerWs);
  }
});

test("按手机号搜索陌生人时不会暴露心情", async () => {
  const lin = await login("13800000001");
  const stranger = await login(`138${String(Date.now() + 1).slice(-8)}`);
  await put(lin.token, "/api/me/mood", { mood: "happy" });

  const found = await get(stranger.token, "/api/users/search?phone=13800000001");
  assert.equal(found.user.name, "林一");
  assert.equal(
    found.user.mood,
    undefined,
    "按手机号搜索到的陌生人不应拿到心情",
  );
});

test("心情在 bootstrap 往返序列化后仍然完整", async () => {
  // 这个用例防止未来给 User 增加字段时漏掉 mood 的序列化。
  const lin = await login("13800000001");
  await put(lin.token, "/api/me/mood", { mood: "lost" });
  const bootstrap = await get(lin.token, "/api/bootstrap");
  const serialized = JSON.stringify(bootstrap);
  assert.ok(serialized.includes('"mood"'));
  assert.equal(bootstrap.me.mood.key, "lost");
  assert.ok(
    bootstrap.me.mood.expiresAt <= Date.now() + MOOD_DURATION_MS,
    "到期时间不能超过 12 小时",
  );
});

test("心情配文随心情下发，只有好友能看到，超长 / 违规 / 非法类型会被拒绝", async () => {
  const { a: lin, b: su } = await friends("13700000002", "13700000003");
  const stranger = await login("13700000004");

  const set = await put(lin.token, "/api/me/mood", {
    mood: "tired",
    note: "今天有点累",
  });
  assert.equal(set.response.status, 200);
  assert.equal(set.data.mood.note, "今天有点累");
  assert.equal(set.data.mood.label, "疲惫");
  assert.equal(set.data.mood.category, "low");
  assert.equal(set.data.mood.categoryLabel, "低落");
  assert.equal(set.data.mood.tone, "negative");

  // 自己的 bootstrap 和好友的 peer.mood 都能看到配文。
  const linBootstrap = await get(lin.token, "/api/bootstrap");
  assert.equal(linBootstrap.me.mood.note, "今天有点累");
  const suBootstrap = await get(su.token, "/api/bootstrap");
  const peer = suBootstrap.conversations.find(
    (conversation: any) => conversation.kind === "direct" && conversation.peer.id === lin.user.id,
  );
  assert.ok(peer);
  assert.equal(peer.peer.mood.note, "今天有点累");
  assert.equal(peer.peer.mood.category, "low");

  // 陌生人按手机号搜索：心情和配文都不下发。
  const found = await get(stranger.token, "/api/users/search?phone=13700000002");
  assert.equal(found.user.mood, undefined);

  // 配文清洗：换行 / 多余空白压成单行。
  const cleaned = await put(lin.token, "/api/me/mood", {
    mood: "tired",
    note: "  今天\n有点累  ",
  });
  assert.equal(cleaned.data.mood.note, "今天 有点累");

  // 超过 30 个字 → 400，并且当前已经设置的心情和配文不被破坏。
  const tooLong = await put(lin.token, "/api/me/mood", {
    mood: "tired",
    note: "累".repeat(MOOD_NOTE_MAX + 1),
  });
  assert.equal(tooLong.response.status, 400);
  assert.equal((await get(lin.token, "/api/me/mood")).mood.note, "今天 有点累");

  // 刚好 30 个字可以保存。
  const atLimit = await put(lin.token, "/api/me/mood", {
    mood: "tired",
    note: "累".repeat(MOOD_NOTE_MAX),
  });
  assert.equal(atLimit.response.status, 200);
  assert.equal(
    [...(atLimit.data.mood.note as string)].length,
    MOOD_NOTE_MAX,
  );

  // 命中审核词 → 422，心情保持原样。
  const blocked = await put(lin.token, "/api/me/mood", {
    mood: "tired",
    note: "刷单找我",
  });
  assert.equal(blocked.response.status, 422);
  assert.equal(
    (await get(lin.token, "/api/me/mood")).mood.note,
    "累".repeat(MOOD_NOTE_MAX),
  );

  // 非法 note 类型 → 400。
  const invalid = await put(lin.token, "/api/me/mood", {
    mood: "tired",
    note: 123,
  });
  assert.equal(invalid.response.status, 400);

  // 重新设置不带配文 → 配文清空，好友侧同步消失。
  const reset = await put(lin.token, "/api/me/mood", { mood: "calm" });
  assert.equal(reset.response.status, 200);
  assert.equal(reset.data.mood.note, undefined);
  const suAfter = await get(su.token, "/api/bootstrap");
  const peerAfter = suAfter.conversations.find(
    (conversation: any) => conversation.peer.id === lin.user.id,
  );
  assert.equal(peerAfter.peer.mood.note, undefined);
});

test("心情历史按天取最后一次，并算出记录天数、连续记录和最常出现心情", async () => {
  const owner = await login("13700000005");
  const now = Date.now();
  const userId = owner.user.id;

  // 用 db 直调造历史，避开 30 次/分钟的 PUT 限流。
  setUserMood(app.db, userId, "happy", "", dayStart(-3, now) + 9 * HOUR);
  setUserMood(app.db, userId, "happy", "还行", dayStart(-2, now) + 12 * HOUR);
  setUserMood(app.db, userId, "tired", "有点累", dayStart(-1, now) + 9 * HOUR);
  const lastCalmAt = dayStart(-1, now) + 20 * HOUR;
  setUserMood(app.db, userId, "calm", "", lastCalmAt);
  setUserMood(app.db, userId, "angry", "烦", dayStart(0, now) + 8 * HOUR);

  const history = await getMoodHistory(owner.token, 7);
  assert.equal(history.days.length, 7);
  assert.equal(history.days[0].day, localDayKey(dayStart(-6, now)));
  assert.equal(history.days[6].day, localDayKey(now), "最后一天应该是今天");
  // 同一天多次设置只显示最后一次。
  assert.equal(history.days[5].mood.key, "calm");
  assert.equal(history.days[5].setAt, lastCalmAt);
  assert.equal(history.days[4].note, "还行");
  assert.equal(history.days[6].mood.key, "angry");
  assert.equal(history.days[6].note, "烦");

  assert.equal(history.stats.windowDays, 7);
  assert.equal(history.stats.recordedDays, 4, "近 7 天里有 4 天记录了心情");
  assert.equal(history.stats.streak, 4, "连续记录了 4 天");
  assert.ok(history.stats.topMood);
  assert.equal(history.stats.topMood.key, "happy");
  assert.equal(history.stats.topMood.count, 2);
  assert.equal(history.stats.topMood.label, "开心");
  assert.equal(history.stats.topMood.category, "joy");

  // days 越界按 clamp 处理，不报错。
  const max = await getMoodHistory(owner.token, 999);
  assert.equal(max.stats.windowDays, MOOD_HISTORY_MAX_DAYS);
  assert.equal(max.days.length, MOOD_HISTORY_MAX_DAYS);
  const min = await getMoodHistory(owner.token, 0);
  assert.equal(min.stats.windowDays, 1);
  assert.equal(min.days.length, 1);
  // 解析失败回落到默认 14 天。
  const fallback = await get(owner.token, "/api/me/mood/history?days=abc");
  assert.equal(fallback.stats.windowDays, MOOD_HISTORY_DAYS);
  assert.equal(fallback.days.length, MOOD_HISTORY_DAYS);
});

test("心情历史只给本人看：未登录 401，好友拿不到别人的历史", async () => {
  const { a: owner, b: friend } = await friends("13700000011", "13700000012");
  await put(owner.token, "/api/me/mood", { mood: "happy", note: "今天不错" });

  const mine = await getMoodHistory(owner.token, 7);
  assert.equal(mine.stats.recordedDays, 1);
  assert.equal(mine.days[6].mood.key, "happy");
  assert.equal(mine.days[6].note, "今天不错");

  // 好友读到的永远是自己那份（此刻为空），不包含对方任何记录。
  const friendHistory = await getMoodHistory(friend.token, 7);
  assert.equal(friendHistory.stats.recordedDays, 0);
  assert.equal(friendHistory.stats.streak, 0);
  assert.equal(friendHistory.stats.topMood, null);
  assert.ok(
    friendHistory.days.every(
      (day: any) => day.mood === null && day.note === null && day.setAt === null,
    ),
  );

  // 其它接口也不会下发别人的历史：bootstrap 里只有当前心情。
  const friendBootstrap = await get(friend.token, "/api/bootstrap");
  const peer = friendBootstrap.conversations.find(
    (conversation: any) => conversation.kind === "direct" && conversation.peer.id === owner.user.id,
  );
  assert.ok(peer);
  assert.equal(peer.peer.mood.key, "happy");
  assert.equal("history" in peer.peer, false);
  assert.equal(JSON.stringify(friendBootstrap).includes("moodHistory"), false);

  // 未登录访问历史接口 → 401。
  const anonymous = await fetch(`${base}/api/me/mood/history?days=7`);
  assert.equal(anonymous.status, 401);
});

test("取消心情会清空配文但保留日历记录", async () => {
  const owner = await login("13700000013");
  const now = Date.now();
  setUserMood(app.db, owner.user.id, "lonely", "昨天有点孤单", dayStart(-1, now) + 12 * HOUR);
  await put(owner.token, "/api/me/mood", {
    mood: "lonely",
    note: "今天有点孤单",
  });

  const before = await getMoodHistory(owner.token, 7);
  assert.equal(before.days[6].note, "今天有点孤单");

  const cleared = await del(owner.token, "/api/me/mood");
  assert.equal(cleared.mood, null);
  assert.equal((await get(owner.token, "/api/me/mood")).mood, null);
  const bootstrap = await get(owner.token, "/api/bootstrap");
  assert.equal(bootstrap.me.mood, undefined);

  const after = await getMoodHistory(owner.token, 7);
  assert.equal(after.days[6].mood.key, "lonely");
  assert.equal(
    after.days[6].note,
    "今天有点孤单",
    "取消心情不应清空历史里的配文",
  );
  assert.equal(after.stats.recordedDays, 2);
  assert.equal(after.stats.streak, 2);
});

test("心情到期后配文一起消失，历史仍保留", async () => {
  const { a: owner, b: friend } = await friends("13700000014", "13700000015");
  const set = await put(owner.token, "/api/me/mood", {
    mood: "lost",
    note: "有点失落",
  });
  assert.equal(set.data.mood.note, "有点失落");

  // 强制过期，模拟 12 小时之后。
  app.db
    .prepare("UPDATE users SET mood_expires_at = ? WHERE id = ?")
    .run(Date.now() - 1000, owner.user.id);

  assert.equal((await get(owner.token, "/api/me/mood")).mood, null);
  assert.equal((await get(owner.token, "/api/bootstrap")).me.mood, undefined);
  const friendBootstrap = await get(friend.token, "/api/bootstrap");
  const peer = friendBootstrap.conversations.find(
    (conversation: any) => conversation.peer.id === owner.user.id,
  );
  assert.equal(peer.peer.mood, undefined, "到期后配文也不应再给好友看");

  // 历史保留，日历仍能看到今天那一次记录和配文。
  const history = await getMoodHistory(owner.token, 7);
  assert.equal(history.days[6].mood.key, "lost");
  assert.equal(history.days[6].note, "有点失落");
});

test("连续记录：今天没记录从昨天算，断一天就停", async () => {
  const now = Date.now();

  // 只有昨天有记录：连续记录仍从昨天算，不因为今天还没设就归零。
  const yesterdayOnly = await login("13700000016");
  setUserMood(
    app.db,
    yesterdayOnly.user.id,
    "happy",
    "",
    dayStart(-1, now) + 12 * HOUR,
  );
  const fromYesterday = await getMoodHistory(yesterdayOnly.token, 7);
  assert.equal(fromYesterday.stats.streak, 1);
  assert.equal(fromYesterday.stats.recordedDays, 1);

  // 今天补上之后连续记录变成 2 天。
  setUserMood(app.db, yesterdayOnly.user.id, "happy", "", dayStart(0, now) + 8 * HOUR);
  assert.equal((await getMoodHistory(yesterdayOnly.token, 7)).stats.streak, 2);

  // 今天、昨天有记录，前天断档：连续记录停在断档处，只算 2 天。
  const gap = await login("13700000017");
  setUserMood(app.db, gap.user.id, "calm", "", dayStart(-3, now) + 12 * HOUR);
  setUserMood(app.db, gap.user.id, "tired", "", dayStart(-1, now) + 12 * HOUR);
  setUserMood(app.db, gap.user.id, "calm", "", dayStart(0, now) + 9 * HOUR);
  const gapped = await getMoodHistory(gap.token, 7);
  assert.equal(gapped.stats.recordedDays, 3);
  assert.equal(gapped.stats.streak, 2, "断一天后连续记录只算今天和昨天");

  // 今天和昨天都没有记录 → 连续记录为 0。
  const none = await login("13700000018");
  setUserMood(app.db, none.user.id, "happy", "", dayStart(-3, now) + 12 * HOUR);
  assert.equal((await getMoodHistory(none.token, 7)).stats.streak, 0);
});
