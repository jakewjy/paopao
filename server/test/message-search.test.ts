import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import { createMessage } from "../src/db.ts";

/**
 * GET /api/search/messages（db.ts: searchMessages）的契约测试。
 *
 * 主页搜索栏的「聊天记录」分组依赖这个接口，它同时是一个隐私敏感接口：
 * 只能返回当前用户所在会话里的消息。这里用独立临时 DB + 真实 HTTP 覆盖
 * 命中/过滤/转义/limit/标题/摘要，以及「搜不到别人的会话」「退群后搜不到」。
 */

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";

/** 独立手机号段，避免和演示种子账号、其他测试文件互相影响。 */
const PHONES = {
  alice: "13910000001",
  bob: "13910000002",
  carol: "13910000003",
  dave: "13910000004",
  eve: "13910000005",
  frank: "13910000006",
  grace: "13910000007",
  henry: "13910000008",
};

type Account = { token: string; user: any };

let alice: Account;
let bob: Account;
let carol: Account;
let dave: Account;
let eve: Account;
let frank: Account;
let grace: Account;
let henry: Account;

let directAB = "";
let directAC = "";
let directAD = "";
let directBC = "";
let directEF = "";
let groupMain = "";
let groupLeave = "";
/** 爱丽丝自己的「文件传输助手」会话，title 契约里它必须也有可读标题。 */
let assistantA = "";

/** before 里种下的消息 id，供各用例做精确断言。 */
const seeded: Record<string, string> = {};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function register(phone: string, name: string): Promise<Account> {
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name, password: TEST_PASSWORD }),
  });
  assert.equal(response.status, 200);
  return response.json() as Promise<Account>;
}

async function api(
  token: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${base}${pathname}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function jsonOrThrow(response: Response): Promise<any> {
  assert.equal(
    response.status,
    200,
    `期望 200，实际 ${response.status}：${await response.clone().text()}`,
  );
  return response.json();
}

async function getJson(token: string, pathname: string): Promise<any> {
  return jsonOrThrow(await api(token, "GET", pathname));
}

async function openDirect(token: string, phone: string): Promise<string> {
  const body = await jsonOrThrow(
    await api(token, "POST", "/api/conversations", { phone }),
  );
  return body.conversation.id;
}

async function createGroup(
  token: string,
  name: string,
  memberIds: string[],
): Promise<string> {
  const body = await jsonOrThrow(
    await api(token, "POST", "/api/groups", { name, memberIds }),
  );
  return body.conversation.id;
}

async function sendMessage(
  token: string,
  conversationId: string,
  content: string,
): Promise<any> {
  const body = await jsonOrThrow(
    await api(
      token,
      "POST",
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      { content },
    ),
  );
  return body.message;
}

/** 发搜索请求；query 传 undefined 表示完全不带 q 参数。 */
async function searchRaw(
  token: string,
  query?: string,
  extra: Record<string, string | number> = {},
): Promise<Response> {
  const params = new URLSearchParams();
  if (query !== undefined) params.set("q", query);
  for (const [key, value] of Object.entries(extra)) {
    params.set(key, String(value));
  }
  const qs = params.toString();
  return api(token, "GET", `/api/search/messages${qs ? `?${qs}` : ""}`);
}

/** 断言 200 并返回 hits；契约上这个接口不该 4xx/5xx（除非参数非法/未登录）。 */
async function searchHits(
  token: string,
  query?: string,
  extra: Record<string, string | number> = {},
): Promise<any[]> {
  const response = await searchRaw(token, query, extra);
  assert.equal(
    response.status,
    200,
    `搜索返回了 ${response.status}：${await response.clone().text()}`,
  );
  const body = (await response.json()) as { hits: any[] };
  assert.ok(Array.isArray(body.hits), "响应必须是 { hits: [] }");
  return body.hits;
}

function idsOf(hits: any[]): string[] {
  return hits.map((hit) => hit.message.id);
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-message-search-"));
  app = createApp({ dbPath: path.join(tmp, "test.db") });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;

  // ── 账号：8 个新注册用户，不碰演示种子账号 ──
  alice = await register(PHONES.alice, "爱丽丝");
  bob = await register(PHONES.bob, "鲍勃");
  carol = await register(PHONES.carol, "卡罗尔");
  dave = await register(PHONES.dave, "戴夫");
  eve = await register(PHONES.eve, "伊芙");
  frank = await register(PHONES.frank, "弗兰克");
  grace = await register(PHONES.grace, "格蕾丝");
  henry = await register(PHONES.henry, "亨利");

  // ── 会话关系 ──
  directAB = await openDirect(alice.token, PHONES.bob);
  directBC = await openDirect(bob.token, PHONES.carol);
  directAD = await openDirect(alice.token, PHONES.dave);
  directAC = await openDirect(alice.token, PHONES.carol);
  directEF = await openDirect(eve.token, PHONES.frank);
  groupMain = await createGroup(alice.token, "海豚研究小组", [
    bob.user.id,
    carol.user.id,
  ]);
  groupLeave = await createGroup(grace.token, "退群测试组", [henry.user.id]);

  const bootstrap = await getJson(alice.token, "/api/bootstrap");
  const assistant = bootstrap.conversations.find(
    (conversation: any) => conversation.kind === "assistant",
  );
  assert.ok(assistant, "bootstrap 里应该带上文件传输助手会话");
  assistantA = assistant.id;

  // ── 爱丽丝自己的单聊（爱丽丝 ↔ 鲍勃）：全局搜索与隐私对照 ──
  seeded.dolphinProject = (
    await sendMessage(alice.token, directAB, "项目代号是蓝色海豚")
  ).id;
  seeded.dolphinShow = (
    await sendMessage(bob.token, directAB, "明天一起看蓝色海豚表演")
  ).id;
  seeded.plainTimeline = (
    await sendMessage(alice.token, directAB, "这是一条普通时间线消息")
  ).id;
  seeded.recallTarget = (
    await sendMessage(alice.token, directAB, "撤回暗号蓝鲸一号")
  ).id;
  seeded.deleteTarget = (
    await sendMessage(bob.token, directAB, "删除暗号海龟二号")
  ).id;
  seeded.groupDolphin = (
    await sendMessage(alice.token, groupMain, "群里的蓝色海豚讨论")
  ).id;

  // ── 隐私对照组：鲍勃 ↔ 卡罗尔，爱丽丝不是成员 ──
  seeded.privatePair = (
    await sendMessage(bob.token, directBC, "蓝色海豚只属于鲍勃和卡罗尔")
  ).id;
  // 系统消息：群创建时写入，内容含「创建了群聊」，但搜索不应命中 system 类型。
  seeded.mainGroupSystem = "";

  // ── 文件传输助手会话：转义 / 摘要 / 大小写 / 标题等边界用例都限定在它里面 ──
  seeded.assistantPercent = (
    await sendMessage(alice.token, assistantA, "进度 100% 完成")
  ).id;
  seeded.assistantPlain100 = (
    await sendMessage(alice.token, assistantA, "进度 100 完成（没有百分号）")
  ).id;
  seeded.assistantUnderscore = (
    await sendMessage(alice.token, assistantA, "文件名 report_2026.txt")
  ).id;
  seeded.assistantNoUnderscore = (
    await sendMessage(alice.token, assistantA, "文件名 reportX2026.txt")
  ).id;
  seeded.assistantBackslash = (
    await sendMessage(alice.token, assistantA, "路径 C:\\Users\\paopao\\文件.txt")
  ).id;
  seeded.assistantCase = (
    await sendMessage(alice.token, assistantA, "Hello PaoPao 混合 Case")
  ).id;
  seeded.assistantShort = (
    await sendMessage(alice.token, assistantA, "短句命中测试")
  ).id;
  seeded.assistantLong = (
    await sendMessage(
      alice.token,
      assistantA,
      `${"前言".repeat(60)}命中锚点${"后记".repeat(60)}`,
    )
  ).id;
  seeded.assistantMemo = (
    await sendMessage(alice.token, assistantA, "写给自己的备忘暗号")
  ).id;

  // ── limit 用例：105 条同关键词消息（走 db 层批量种子，接口路径不变） ──
  for (let i = 1; i <= 105; i += 1) {
    createMessage(app.db, directAC, alice.user.id, `批量契约第 ${i} 条`);
  }

  // ── 定位用例：130 条消息，第 30 条是旧锚点、第 65 条是新锚点 ──
  for (let i = 1; i <= 130; i += 1) {
    const content =
      i === 30 ? "旧锚点标记词" : i === 65 ? "新锚点标记词" : `对话占位第 ${i} 条`;
    const message = createMessage(app.db, directAD, alice.user.id, content);
    if (i === 30) seeded.jumpOld = message.id;
    if (i === 65) seeded.jumpNew = message.id;
  }

  // ── 拉黑 / 退群两个隐私用例的种子消息 ──
  seeded.blockKeyword = (
    await sendMessage(eve.token, directEF, "拉黑暗号北极星")
  ).id;
  seeded.leaveKeyword = (
    await sendMessage(grace.token, groupLeave, "退群暗号萤火虫")
  ).id;

  const mainGroupMessages = await getJson(
    alice.token,
    `/api/conversations/${groupMain}/messages`,
  );
  const systemMessage = mainGroupMessages.messages.find(
    (message: any) => message.type === "system",
  );
  assert.ok(systemMessage, "群创建后应该有一条系统消息");
  assert.ok(
    String(systemMessage.content).includes("创建了群聊"),
    "群创建系统消息的文案变了，需要同步调整「系统消息不可搜」用例",
  );
  seeded.mainGroupSystem = systemMessage.id;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

/* ══════════════════ 鉴权与参数校验 ══════════════════ */

test("未登录不能调用全局搜索，返回 401", async () => {
  const response = await fetch(
    `${base}/api/search/messages?q=${encodeURIComponent("蓝色海豚")}`,
  );
  assert.equal(response.status, 401);
  const body = (await response.json()) as any;
  assert.equal(body.error, "登录已失效，请重新登录");
});

test("空关键词返回 400：缺省 q、空串、纯空格都不发查询", async () => {
  const responses = [
    await searchRaw(alice.token),
    await searchRaw(alice.token, ""),
    await searchRaw(alice.token, "   "),
  ];
  for (const response of responses) {
    assert.equal(response.status, 400);
    const body = (await response.json()) as any;
    assert.equal(body.error, "请输入搜索关键词");
  }
});

test("没有命中时返回 200 和空数组", async () => {
  const hits = await searchHits(alice.token, "绝对不存在的关键词xyzzy");
  assert.deepEqual(hits, []);
});

test("关键词首尾空格会被去掉，按去掉后的词搜索", async () => {
  const plain = await searchHits(alice.token, "项目代号是蓝色海豚");
  const padded = await searchHits(alice.token, "  项目代号是蓝色海豚  ");
  assert.deepEqual(idsOf(padded), idsOf(plain));
  assert.deepEqual(idsOf(plain), [seeded.dolphinProject]);
});

/* ══════════════════ 命中结果契约 ══════════════════ */

test("命中自己会话的消息：返回消息本体、会话标题、类型与摘要", async () => {
  const hits = await searchHits(alice.token, "项目代号是蓝色海豚");
  assert.equal(hits.length, 1);
  const hit = hits[0];
  assert.equal(hit.message.id, seeded.dolphinProject);
  assert.equal(hit.message.conversationId, directAB);
  assert.equal(hit.message.senderId, alice.user.id);
  assert.equal(hit.message.type, "text");
  assert.equal(hit.message.content, "项目代号是蓝色海豚");
  assert.equal(typeof hit.message.seq, "number");
  assert.ok(hit.message.seq > 0);
  assert.equal(typeof hit.message.createdAt, "number");
  // 命中项自身字段与会话字段保持一致，客户端靠这些字段跳转。
  assert.equal(hit.conversationId, hit.message.conversationId);
  assert.equal(hit.conversationKind, "direct");
  assert.equal(hit.conversationTitle, "鲍勃");
  assert.equal(typeof hit.snippet, "string");
  assert.ok(hit.snippet.includes("项目代号是蓝色海豚"));
});

test("结果按时间倒序：最新命中的消息排在最前", async () => {
  const first = await sendMessage(alice.token, directAC, "时间倒序暗号甲");
  await sleep(15);
  const second = await sendMessage(alice.token, directAC, "时间倒序暗号乙");
  await sleep(15);
  const third = await sendMessage(alice.token, directAC, "时间倒序暗号丙");
  const hits = await searchHits(alice.token, "时间倒序暗号");
  assert.deepEqual(idsOf(hits), [third.id, second.id, first.id]);
});

/* ══════════════════ 隐私：不能搜到别人的会话 ══════════════════ */

test("隐私：搜不到自己不在的会话里的消息", async () => {
  const hits = await searchHits(alice.token, "只属于鲍勃和卡罗尔");
  assert.deepEqual(hits, []);
  // 同一关键词在会话成员能搜到，说明消息本身存在，爱丽丝为空是权限而不是数据缺失。
  const bobHits = await searchHits(bob.token, "只属于鲍勃和卡罗尔");
  assert.equal(bobHits.length, 1);
  assert.equal(bobHits[0].message.id, seeded.privatePair);
  assert.equal(bobHits[0].conversationId, directBC);
});

test("隐私：跨会话结果只包含自己所在的会话", async () => {
  const bootstrap = await getJson(alice.token, "/api/bootstrap");
  const mine = new Set<string>(
    bootstrap.conversations.map((conversation: any) => conversation.id),
  );
  const hits = await searchHits(alice.token, "蓝色海豚");
  assert.deepEqual(
    idsOf(hits).sort(),
    [seeded.dolphinProject, seeded.dolphinShow, seeded.groupDolphin].sort(),
  );
  for (const hit of hits) {
    assert.ok(
      mine.has(hit.conversationId),
      `结果里出现了爱丽丝不在的会话：${hit.conversationId}`,
    );
    assert.notEqual(hit.conversationId, directBC);
  }
});

test("conversation_id 过滤：只返回指定会话里的命中", async () => {
  const directHits = await searchHits(alice.token, "蓝色海豚", {
    conversation_id: directAB,
  });
  assert.deepEqual(
    idsOf(directHits).sort(),
    [seeded.dolphinProject, seeded.dolphinShow].sort(),
  );

  const groupHits = await searchHits(alice.token, "蓝色海豚", {
    conversation_id: groupMain,
  });
  assert.deepEqual(idsOf(groupHits), [seeded.groupDolphin]);
});

test("隐私：conversation_id 指到别人的会话或不存在时返回空", async () => {
  const foreign = await searchHits(alice.token, "只属于鲍勃和卡罗尔", {
    conversation_id: directBC,
  });
  assert.deepEqual(foreign, []);
  const missing = await searchHits(alice.token, "蓝色海豚", {
    conversation_id: "c_not_exists",
  });
  assert.deepEqual(missing, []);
});

test("隐私：退出群聊后搜不到该群的历史消息", async () => {
  const beforeLeave = await searchHits(henry.token, "退群暗号");
  assert.equal(beforeLeave.length, 1);
  assert.equal(beforeLeave[0].conversationId, groupLeave);
  assert.equal(beforeLeave[0].message.id, seeded.leaveKeyword);

  const leave = await api(
    henry.token,
    "DELETE",
    `/api/groups/${encodeURIComponent(groupLeave)}/members/me`,
  );
  assert.equal(leave.status, 200);

  const afterLeave = await searchHits(henry.token, "退群暗号");
  assert.deepEqual(afterLeave, []);
  // 群里其他人照常能搜到。
  const graceHits = await searchHits(grace.token, "退群暗号");
  assert.equal(graceHits.length, 1);
  assert.equal(graceHits[0].message.id, seeded.leaveKeyword);
});

test("隐私：单向拉黑后双方仍都能搜到这段单聊的消息（读取权限即搜索权限）", async () => {
  const beforeBlock = await searchHits(frank.token, "拉黑暗号");
  assert.equal(beforeBlock.length, 1);
  assert.equal(beforeBlock[0].conversationId, directEF);
  assert.equal(beforeBlock[0].message.id, seeded.blockKeyword);

  const block = await api(eve.token, "POST", "/api/blocks", {
    userId: frank.user.id,
  });
  assert.equal(block.status, 200);

  // 微信式单向拉黑：双方会话保留，历史都还能读（只是被拉黑方不能发）。
  for (const token of [eve.token, frank.token]) {
    const read = await api(
      token,
      "GET",
      `/api/conversations/${encodeURIComponent(directEF)}/messages`,
    );
    assert.equal(read.status, 200);
  }

  const eveHits = await searchHits(eve.token, "拉黑暗号");
  assert.equal(eveHits.length, 1, "拉黑方仍应搜到这段会话的消息");
  assert.equal(eveHits[0].message.id, seeded.blockKeyword);
  const frankHits = await searchHits(frank.token, "拉黑暗号");
  assert.equal(frankHits.length, 1, "被拉黑方也仍应搜到这段会话的消息");
  assert.equal(frankHits[0].message.id, seeded.blockKeyword);
  assert.equal(frankHits[0].conversationId, directEF);

  // 被拉黑方不能发消息（读取不受影响）；随后解除拉黑，避免影响其它用例。
  const blockedSend = await api(
    frank.token,
    "POST",
    `/api/conversations/${encodeURIComponent(directEF)}/messages`,
    { content: "被拉黑还能发吗" },
  );
  assert.equal(blockedSend.status, 403);
  const unblock = await api(
    eve.token,
    "DELETE",
    `/api/blocks/${encodeURIComponent(frank.user.id)}`,
  );
  assert.equal(unblock.status, 200);
});

/* ══════════════════ 会话标题与类型 ══════════════════ */

test("群聊命中的会话标题是群名", async () => {
  const hits = await searchHits(alice.token, "群里的蓝色海豚讨论");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].message.id, seeded.groupDolphin);
  assert.equal(hits[0].conversationKind, "group");
  assert.equal(hits[0].conversationTitle, "海豚研究小组");
  assert.equal(hits[0].snippet, "群里的蓝色海豚讨论");
});

test("单聊命中的会话标题是对方昵称", async () => {
  const hits = await searchHits(alice.token, "这是一条普通时间线消息");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].conversationKind, "direct");
  assert.equal(hits[0].conversationTitle, "鲍勃");
});

test("单聊命中的会话标题优先用自己设置的好友备注", async () => {
  const setRemark = await api(
    alice.token,
    "PATCH",
    `/api/conversations/${encodeURIComponent(directAD)}/remark`,
    { remark: "达夫" },
  );
  assert.equal(setRemark.status, 200);
  try {
    const hits = await searchHits(alice.token, "旧锚点标记词");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].conversationKind, "direct");
    assert.equal(hits[0].conversationTitle, "达夫");
    // 备注只对自己生效：另一方看到的是「爱丽丝」。
    const daveHits = await searchHits(dave.token, "旧锚点标记词");
    assert.equal(daveHits.length, 1);
    assert.equal(daveHits[0].conversationTitle, "爱丽丝");
  } finally {
    const reset = await api(
      alice.token,
      "PATCH",
      `/api/conversations/${encodeURIComponent(directAD)}/remark`,
      { remark: "" },
    );
    assert.equal(reset.status, 200);
  }
  const afterReset = await searchHits(alice.token, "旧锚点标记词");
  assert.equal(afterReset[0].conversationTitle, "戴夫");
});

test("文件传输助手会话命中时也有标题和 assistant 类型", async () => {
  const hits = await searchHits(alice.token, "写给自己的备忘暗号");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].message.id, seeded.assistantMemo);
  assert.equal(hits[0].conversationId, assistantA);
  assert.equal(hits[0].conversationKind, "assistant");
  assert.equal(hits[0].conversationTitle, "文件传输助手");
});

/* ══════════════════ LIKE 转义与大小写 ══════════════════ */

test("英文关键词大小写不敏感，摘要保留原文大小写", async () => {
  const hits = await searchHits(alice.token, "hello paopao", {
    conversation_id: assistantA,
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].message.id, seeded.assistantCase);
  assert.equal(hits[0].snippet, "Hello PaoPao 混合 Case");
});

test("百分号按字面搜索，不会当成 LIKE 通配符", async () => {
  const hits = await searchHits(alice.token, "100%", {
    conversation_id: assistantA,
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].message.id, seeded.assistantPercent);

  // 单独的 % 若没转义会匹配任意字符串，进而命中整个会话的所有消息。
  const percentOnly = await searchHits(alice.token, "%", {
    conversation_id: assistantA,
  });
  assert.deepEqual(idsOf(percentOnly), [seeded.assistantPercent]);
});

test("下划线按字面搜索，不会匹配任意单个字符", async () => {
  const hits = await searchHits(alice.token, "report_2026", {
    conversation_id: assistantA,
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].message.id, seeded.assistantUnderscore);

  const underscoreOnly = await searchHits(alice.token, "_", {
    conversation_id: assistantA,
  });
  assert.deepEqual(idsOf(underscoreOnly), [seeded.assistantUnderscore]);
});

test("反斜杠按字面搜索（ESCAPE 生效）", async () => {
  const hits = await searchHits(alice.token, "C:\\Users\\paopao", {
    conversation_id: assistantA,
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].message.id, seeded.assistantBackslash);

  const backslashOnly = await searchHits(alice.token, "\\", {
    conversation_id: assistantA,
  });
  assert.deepEqual(idsOf(backslashOnly), [seeded.assistantBackslash]);
});

/* ══════════════════ 摘要 snippet ══════════════════ */

test("短消息的摘要就是原文，长消息围绕命中截取并带省略号", async () => {
  const short = await searchHits(alice.token, "短句命中测试", {
    conversation_id: assistantA,
  });
  assert.equal(short.length, 1);
  assert.equal(short[0].snippet, "短句命中测试");

  const long = await searchHits(alice.token, "命中锚点", {
    conversation_id: assistantA,
  });
  assert.equal(long.length, 1);
  const snippet = long[0].snippet as string;
  assert.ok(snippet.startsWith("…"), `长消息摘要应以省略号开头：${snippet}`);
  assert.ok(snippet.endsWith("…"), `长消息摘要应以省略号结尾：${snippet}`);
  assert.ok(snippet.includes("命中锚点"));
  assert.ok(snippet.length <= 110, `摘要过长：${snippet.length}`);
});

/* ══════════════════ 撤回 / 仅自己删除 / 系统消息过滤 ══════════════════ */

test("撤回的消息不再出现在搜索结果里", async () => {
  const beforeRecall = await searchHits(alice.token, "撤回暗号");
  assert.equal(beforeRecall.length, 1);
  assert.equal(beforeRecall[0].message.id, seeded.recallTarget);

  const recall = await api(
    alice.token,
    "POST",
    `/api/messages/${encodeURIComponent(seeded.recallTarget)}/recall`,
    {},
  );
  assert.equal(recall.status, 200);

  const afterRecall = await searchHits(alice.token, "撤回暗号");
  assert.deepEqual(afterRecall, []);
});

test("仅自己删除的消息：本人搜不到，会话里其他人仍能搜到", async () => {
  const remove = await api(
    alice.token,
    "POST",
    `/api/conversations/${encodeURIComponent(directAB)}/messages/delete`,
    { messageIds: [seeded.deleteTarget] },
  );
  assert.equal(remove.status, 200);
  const removed = (await remove.json()) as any;
  assert.equal(removed.deleted, 1);

  const aliceHits = await searchHits(alice.token, "删除暗号");
  assert.deepEqual(aliceHits, [], "「仅自己删除」后本人不应再搜到");
  const bobHits = await searchHits(bob.token, "删除暗号");
  assert.equal(bobHits.length, 1);
  assert.equal(bobHits[0].message.id, seeded.deleteTarget);
});

test("系统消息不会被当成聊天记录搜出来", async () => {
  // 群创建会写一条「xxx 创建了群聊…」的 system 消息，但搜索只覆盖纯文本消息。
  const hits = await searchHits(alice.token, "创建了群聊");
  assert.deepEqual(hits, []);
});

/* ══════════════════ limit 与结果数量 ══════════════════ */

test("limit 生效：默认 30 条、指定值生效、最大 100 条", async () => {
  const byDefault = await searchHits(alice.token, "批量契约");
  assert.equal(byDefault.length, 30);

  const five = await searchHits(alice.token, "批量契约", { limit: 5 });
  assert.equal(five.length, 5);
  assert.deepEqual(idsOf(five), idsOf(byDefault).slice(0, 5));

  const capped = await searchHits(alice.token, "批量契约", { limit: 200 });
  assert.equal(capped.length, 100);

  // 非数字 limit 不报错，按默认 30 处理。
  const invalid = await searchHits(alice.token, "批量契约", { limit: "abc" });
  assert.equal(invalid.length, 30);
});

/* ══════════════════ 搜索结果 → getMessages 定位窗口 ══════════════════ */

test("搜索结果的 seq 能定位到消息窗口（旧消息开窗、新消息取最新页）", async () => {
  const oldHits = await searchHits(alice.token, "旧锚点标记词");
  assert.equal(oldHits.length, 1);
  const oldHit = oldHits[0];
  assert.equal(oldHit.conversationId, directAD);
  assert.equal(oldHit.message.seq, 30);

  const newHits = await searchHits(alice.token, "新锚点标记词");
  assert.equal(newHits.length, 1);
  const newHit = newHits[0];
  assert.equal(newHit.conversationId, directAD);
  assert.equal(newHit.message.seq, 65);

  const bootstrap = await getJson(alice.token, "/api/bootstrap");
  const conversation = bootstrap.conversations.find(
    (item: any) => item.id === directAD,
  );
  assert.ok(conversation, "bootstrap 里应该有待定位的单聊");
  const latestSeq = conversation.lastMessage.seq;
  assert.equal(latestSeq, 130);

  // 旧消息：latestSeq - hitSeq >= 100（SEARCH_SPEC §3 的「更早历史」分支），
  // 客户端会加载以命中消息为中心的窗口：before = seq + 26，limit = 51。
  assert.ok(latestSeq - oldHit.message.seq >= 100);
  const window = await getJson(
    alice.token,
    `/api/conversations/${encodeURIComponent(directAD)}/messages?before=${
      oldHit.message.seq + 26
    }&limit=51`,
  );
  assert.equal(window.messages.length, 51);
  assert.equal(window.hasMore, true);
  assert.equal(window.messages[0].seq, 5);
  assert.equal(window.messages[window.messages.length - 1].seq, 55);
  assert.ok(
    window.messages.some((message: any) => message.id === oldHit.message.id),
    "定位窗口里必须包含命中的那条消息",
  );

  // 新消息：latestSeq - hitSeq < 100，直接取最新一页（100 条）就能包含命中。
  assert.ok(latestSeq - newHit.message.seq < 100);
  const latestPage = await getJson(
    alice.token,
    `/api/conversations/${encodeURIComponent(directAD)}/messages?limit=100`,
  );
  assert.equal(latestPage.messages.length, 100);
  assert.equal(latestPage.messages[0].seq, 31);
  assert.equal(latestPage.messages[latestPage.messages.length - 1].seq, 130);
  assert.ok(
    latestPage.messages.some((message: any) => message.id === newHit.message.id),
    "最新一页里必须包含命中的那条消息",
  );
});
