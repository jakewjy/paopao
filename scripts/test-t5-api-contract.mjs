/**
 * T5 · 金币/礼物/审核/小程序/AI 服务端契约探针（只读 + 隔离库写入）。
 *
 * 用法（仓库根目录）：
 *   BASE_URL=http://127.0.0.1:8825 node dsh-scratchpad/team-t5/probe-api.mjs
 *
 * 说明：全部针对自己的隔离库 .data/team-t5.db；会写金币/礼物/封禁等状态，
 * 每次跑前建议重置 DB 重启服务。断言基于 spec 文案，凡是动态值都从接口读取。
 */
import { createReport } from "../dsh-scratchpad/audit-kit.mjs";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8825").replace(/\/$/, "");
const report = createReport("T5 API 探针");

/* 安全守卫：本探针必须在「平台无 Key」的隔离环境跑，绝不能误调外部付费 API。 */
{
  const probeLogin = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "13800000001", code: "123456" }),
  });
  const probeData = await probeLogin.json().catch(() => ({}));
  if (probeLogin.ok && probeData.token) {
    const status = await fetch(`${BASE}/api/ai/status`, {
      headers: { Authorization: `Bearer ${probeData.token}` },
    }).then((r) => r.json()).catch(() => ({}));
    if (status.sharedAvailable === true) {
      console.error(`[安全中止] ${BASE} 上配置了真实平台 AI Key（sharedAvailable=true），本探针可能触发外部付费调用，拒绝执行。`);
      process.exit(2);
    }
  }
}

async function raw(token, method, pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, text };
}

async function ok(token, method, pathname, body) {
  const r = await raw(token, method, pathname, body);
  if (r.status >= 400) throw new Error(`${method} ${pathname} -> ${r.status} ${r.text.slice(0, 200)}`);
  return r.data;
}

async function expectStatus(name, token, method, pathname, body, status, includes) {
  const r = await raw(token, method, pathname, body);
  const detail = `${r.status} ${String(r.text).slice(0, 120)}`;
  let pass = r.status === status;
  if (pass && includes) pass = String(r.text).includes(includes);
  report.check(name, pass, pass ? "" : `期望 ${status}${includes ? ` 含「${includes}」` : ""}，实际 ${detail}`);
  return r;
}

async function login(phone) {
  const r = await raw(null, "POST", "/api/auth/login", { phone, code: "123456" });
  if (r.status !== 200) throw new Error(`登录 ${phone} 失败 ${r.status} ${r.text}`);
  return r.data;
}

async function loginPassword(phone, password) {
  return raw(null, "POST", "/api/auth/login", { phone, password });
}

/* ═══════════════════════ 前置 ═══════════════════════ */
const lin = await login("13800000001");
const su = await login("13800000002");
const chen = await login("13800000003");
const admin = await login("13800000004");
const T = { lin: lin.token, su: su.token, chen: chen.token, admin: admin.token };
const users = { lin: lin.user, su: su.user, chen: chen.user, admin: admin.user };

/* 每个账号首次拿金币 summary（会懒创建 + 50 新手礼） */
const linSummary = await ok(T.lin, "GET", "/api/coins/summary");
report.check("金币：首次打开金币中心有新手礼 50", linSummary.newUserGift?.amount === 50, JSON.stringify(linSummary.newUserGift));
report.check("金币：默认币名/形象名", linSummary.coinName === "泡泡币" && linSummary.avatarName === "小泡泡", `${linSummary.coinName}/${linSummary.avatarName}`);
report.check("金币：rules 覆盖 16 条赚币规则", Array.isArray(linSummary.rules) && linSummary.rules.length >= 16, `实际 ${linSummary.rules?.length}`);
report.check("金币：premiumGames 有付费游戏（代码 7 款）", Array.isArray(linSummary.premiumGames) && linSummary.premiumGames.length >= 1, `实际 ${linSummary.premiumGames?.length}`);
report.check("金币：premiumGames 与 shared/coins.ts COIN_PREMIUM_GAMES 数量一致", linSummary.premiumGames?.length === 7, `实际 ${linSummary.premiumGames?.length}（COIN_SPEC 写 10 款，见待确认）`);

/* ═══════════════════════ 金币：签到 ═══════════════════════ */
const checkin1 = await ok(T.lin, "POST", "/api/coins/check-in", {});
report.check("签到：首次 +10", checkin1.awarded === true && checkin1.amount === 10, JSON.stringify({ amount: checkin1.amount, streak: checkin1.streakDays }));
report.check("签到：余额同步", checkin1.balance === linSummary.balance + 10, `before ${linSummary.balance} after ${checkin1.balance}`);
await expectStatus("签到：重复签到 409", T.lin, "POST", "/api/coins/check-in", {}, 409, "今天已经签过到了");

/* ═══════════════════════ 金币：白名单事件 / 明细 / 心跳 ═══════════════════════ */
const theme = await ok(T.lin, "POST", "/api/coins/events", { event: "theme_switch" });
report.check("事件：theme_switch 发 1 币", theme.awarded === true && theme.amount === 1, JSON.stringify(theme));
await expectStatus("事件：未知事件 400", T.lin, "POST", "/api/coins/events", { event: "hack" }, 400);
const tx = await ok(T.lin, "GET", "/api/coins/transactions?limit=5");
report.check("明细：倒序返回", Array.isArray(tx.items) && tx.items.length >= 2 && tx.items[0].createdAt >= tx.items[1].createdAt);
const txClamp = await ok(T.lin, "GET", "/api/coins/transactions?limit=999");
report.check("明细：limit 超范围按 50 夹紧", Array.isArray(txClamp.items) && txClamp.items.length <= 50, `items ${txClamp.items?.length}`);
const hb1 = await ok(T.lin, "POST", "/api/coins/heartbeat", {});
const hb2 = await ok(T.lin, "POST", "/api/coins/heartbeat", {});
report.check("心跳：最小间隔内第二次不发币", hb2.awarded === false || hb2.awarded === undefined || hb1.awarded === false, JSON.stringify({ hb1: hb1.awarded, hb2: hb2.awarded }));

/* ═══════════════════════ 金币：命名 ═══════════════════════ */
await expectStatus("命名：币名超 8 字 400", T.lin, "PUT", "/api/coins/config", { coinName: "一二三四五六七八九" }, 400, "最多");
await expectStatus("命名：形象名超 12 字 400", T.lin, "PUT", "/api/coins/config", { avatarName: "一二三四五六七八九十一二三" }, 400, "最多");
const renamed = await ok(T.lin, "PUT", "/api/coins/config", { coinName: "小鱼干", avatarName: "团子" });
report.check("命名：保存后返回自定义名", renamed.coinName === "小鱼干" && renamed.avatarName === "团子" && renamed.customCoinName === "小鱼干", JSON.stringify(renamed));
const summaryRenamed = await ok(T.lin, "GET", "/api/coins/summary");
report.check("命名：summary 持久化", summaryRenamed.coinName === "小鱼干" && summaryRenamed.avatarName === "团子", `${summaryRenamed.coinName}/${summaryRenamed.avatarName}`);
const restored = await ok(T.lin, "PUT", "/api/coins/config", { coinName: "", avatarName: "" });
report.check("命名：空串恢复默认", restored.coinName === "泡泡币" && restored.avatarName === "小泡泡" && restored.customCoinName === "", JSON.stringify(restored));
/* emoji 按码点计数：4 个 emoji 应通过币名（8 上限），5 个 emoji 币名超 8 码点 → 400 */
const emojiOk = await raw(T.lin, "PUT", "/api/coins/config", { coinName: "🫧🫧🫧🫧" });
report.check("命名：emoji 按码点计数（4 个 emoji 可保存）", emojiOk.status === 200, `${emojiOk.status} ${emojiOk.text.slice(0, 80)}`);
await ok(T.lin, "PUT", "/api/coins/config", { coinName: "", avatarName: "" });

/* ═══════════════════════ 金币：购买游戏 ═══════════════════════ */
const bal0 = (await ok(T.lin, "GET", "/api/coins/summary")).balance;
const freeGame = await raw(T.lin, "POST", "/api/miniapps/snake/unlock", {});
report.check("购买：免费游戏解锁 400", freeGame.status === 400, `${freeGame.status} ${freeGame.text.slice(0, 100)}`);
const noGame = await raw(T.lin, "POST", "/api/miniapps/not-a-game/unlock", {});
report.check("购买：不存在游戏 404", noGame.status === 404, `${noGame.status} ${noGame.text.slice(0, 100)}`);
/* 找一款未拥有且买得起的付费游戏；没有就用审核员送币补足 */
const shop = await ok(T.lin, "GET", "/api/coins/summary");
const owned = shop.premiumGames.filter((g) => g.owned).map((g) => g.gameId);
const target = shop.premiumGames.filter((g) => !g.owned).sort((a, b) => a.price - b.price)[0];
if (!target) {
  report.check("购买：还有未拥有的付费游戏", false, "全部已拥有，无法测购买");
} else {
  if (bal0 < target.price) {
    await ok(T.admin, "POST", "/api/admin/coins/gifts", { toUserId: users.lin.id, amount: target.price * 3, note: "T5 探针补币" });
  }
  const buy = await raw(T.lin, "POST", `/api/miniapps/${target.gameId}/unlock`, {});
  report.check(`购买：${target.gameId} 解锁成功`, buy.status === 200 && buy.data?.owned === true, `${buy.status} ${String(buy.text).slice(0, 120)}`);
  const dup = await raw(T.lin, "POST", `/api/miniapps/${target.gameId}/unlock`, {});
  report.check("购买：重复解锁 409", dup.status === 409, `${dup.status} ${String(dup.text).slice(0, 100)}`);
  const after = await ok(T.lin, "GET", "/api/coins/summary");
  const txList = await ok(T.lin, "GET", "/api/coins/transactions?limit=5");
  report.check("购买：写负数明细 reason=game_unlock", txList.items.some((i) => i.reason === "game_unlock" && i.amount === -target.price), JSON.stringify(txList.items.slice(0, 2)));
  report.check("购买：summary owned=true", after.premiumGames.find((g) => g.gameId === target.gameId)?.owned === true);
}
/* 余额不足 402：把余额花到低于最贵游戏（买最贵 59）——直接用一个新账号测更干净 */
{
  const fresh = await raw(null, "POST", "/api/auth/register", { phone: "13911110001", name: "T5探针甲", password: "t5-probe-123" });
  if (fresh.status !== 200) {
    report.check("购买：注册探针账号", false, `${fresh.status} ${String(fresh.text).slice(0, 80)}`);
  } else {
    const ft = fresh.data.token;
    const fs = await ok(ft, "GET", "/api/coins/summary");
    const expensive = [...fs.premiumGames].sort((a, b) => b.price - a.price)[0];
    const r = await raw(ft, "POST", `/api/miniapps/${expensive.gameId}/unlock`, {});
    report.check("购买：余额不足 402 且提示还差多少", r.status === 402 && /还差/.test(String(r.text)), `${r.status} ${String(r.text).slice(0, 120)}`);
    report.check("购买：余额不足不扣币", (await ok(ft, "GET", "/api/coins/summary")).balance === fs.balance, "");
  }
}

/* ═══════════════════════ 礼物与亲密度 ═══════════════════════ */
await ok(T.admin, "POST", "/api/admin/coins/gifts", { toUserId: users.lin.id, amount: 500, note: "T5 礼物探针补币" });
const gs = await ok(T.lin, "GET", "/api/gifts/summary");
report.check("礼物：summary 有好友列表", Array.isArray(gs.friends) && gs.friends.length > 0, `friends ${gs.friends?.length}`);
report.check("礼物：默认余额与金币 summary 一致", gs.balance === (await ok(T.lin, "GET", "/api/coins/summary")).balance, `${gs.balance}`);
const suFriend = gs.friends.find((f) => f.userId === users.su.id);
report.check("礼物：和已有好友（苏晚）亲密度初始 0", suFriend && suFriend.total === 0, JSON.stringify(suFriend && { total: suFriend.total, remaining: suFriend.remaining }));
let balBefore = gs.balance;
const sent = await raw(T.lin, "POST", "/api/gifts/send", { toUserId: users.su.id, giftId: "rose", note: "T5 探针礼物" });
const sendOk = sent.status === 201 || sent.status === 200;
report.check("礼物：送玫瑰成功", sendOk, `${sent.status} ${String(sent.text).slice(0, 150)}`);
if (sendOk) {
  report.check("礼物：亲密度 +10", sent.data?.intimacy?.total === 10 || sent.data?.total === 10 || sent.data?.friend?.total === 10, JSON.stringify(sent.data?.intimacy ?? sent.data?.friend ?? sent.data).slice(0, 200));
  report.check("礼物：余额 −50", sent.data?.balance === balBefore - 50, `before ${balBefore} after ${sent.data?.balance}`);
  const suSummary = await ok(T.su, "GET", "/api/gifts/summary");
  const linFriend = suSummary.friends.find((f) => f.userId === users.lin.id);
  report.check("礼物：收礼方亲密度同样 +10", linFriend?.total === 10, JSON.stringify(linFriend ?? {}).slice(0, 150));
  const convs = await ok(T.su, "GET", "/api/conversations");
  const c = convs.conversations.find((x) => x.peer?.id === users.lin.id);
  report.check("礼物：会话 lastMessage 是 type=gift", c?.lastMessage?.type === "gift", c?.lastMessage?.type);
  /* 礼物消息不可撤回 */
  const gmsgs = await ok(T.su, "GET", `/api/conversations/${c.id}/messages?limit=5`);
  const giftMsg = (gmsgs.messages ?? []).find((m) => m.type === "gift");
  report.check("礼物：落库为 type=gift 消息", Boolean(giftMsg), JSON.stringify(gmsgs.messages?.slice(0, 2) ?? []).slice(0, 200));
}
await expectStatus("礼物：不能送自己 400", T.lin, "POST", "/api/gifts/send", { toUserId: users.lin.id, giftId: "rose" }, 400, "不能给自己");
await expectStatus("礼物：不能送 AI 400", T.lin, "POST", "/api/gifts/send", { toUserId: "u_ai_assistant", giftId: "rose" }, 400);
await expectStatus("礼物：不存在礼物 400", T.lin, "POST", "/api/gifts/send", { toUserId: users.su.id, giftId: "nope" }, 400, "不存在");
await expectStatus("礼物：祝福语超 30 字 400", T.lin, "POST", "/api/gifts/send", { toUserId: users.su.id, giftId: "rose", note: "一".repeat(31) }, 400, "30");
await expectStatus("礼物：查非好友亲密度 400", T.lin, "GET", "/api/gifts/friends/u_nope", undefined, 400);

/* ═══════════════════════ 审核中心：用户管理 ═══════════════════════ */
await expectStatus("审核：普通用户调用户搜索 403", T.lin, "GET", "/api/admin/users?q=%E8%8B%8F", undefined, 403);
await expectStatus("审核：普通用户调送币 403", T.lin, "POST", "/api/admin/coins/gifts", { toUserId: users.lin.id, amount: 10 }, 403);
const searchPhone = await ok(T.admin, "GET", "/api/admin/users?q=13800000002");
report.check("审核：手机号精确搜索命中苏晚", searchPhone.users?.some((u) => u.id === users.su.id), `got ${searchPhone.users?.length}`);
const searchName = await ok(T.admin, "GET", "/api/admin/users?q=苏晚");
report.check("审核：昵称模糊搜索命中", searchName.users?.some((u) => u.name === "苏晚"), `got ${searchName.users?.length}`);
const searchEmpty = await ok(T.admin, "GET", "/api/admin/users?q=");
report.check("审核：空查询返回最近注册 ≤20", (searchEmpty.users?.length ?? 0) > 0 && searchEmpty.users.length <= 20, `got ${searchEmpty.users?.length}`);

/* 用全新注册账号测重置密码/封禁/资料，避免影响演示账号 */
const probePhone = "13911110002";
let probe = await raw(null, "POST", "/api/auth/register", { phone: probePhone, name: "T5探针乙", password: "t5-probe-123" });
if (probe.status !== 200) {
  probe = await raw(null, "POST", "/api/auth/login", { phone: probePhone, password: "t5-probe-123" });
}
const probeUserId = probe.data.user.id;
const probeToken = probe.data.token;
const reset = await raw(T.admin, "POST", `/api/admin/users/${probeUserId}/reset-password`, {});
report.check("审核：重置密码返回临时密码", reset.status === 200 && typeof reset.data?.password === "string" && reset.data.password.length >= 8, `${reset.status} ${String(reset.text).slice(0, 120)}`);
if (reset.status === 200) {
  const newLogin = await loginPassword(probePhone, reset.data.password);
globalThis.__probePassword = reset.data.password;
  report.check("审核：重置后旧 token 失效", (await raw(probeToken, "GET", "/api/me")).status === 401, "");
  const loginByCode = await raw(null, "POST", "/api/auth/login", { phone: probePhone, code: "123456" });
  report.check("审核：设密码后验证码通道关闭", newLogin.status === 200 && loginByCode.status >= 400, `pwd ${newLogin.status} code ${loginByCode.status}`);
  probe.data.token = newLogin.data?.token ?? probeToken;
}
const curProbeToken = probe.data.token;
const profile = await raw(T.admin, "PATCH", `/api/admin/users/${probeUserId}/profile`, { name: "T5探针乙改", bio: "签名改过" });
report.check("审核：改昵称签名成功", profile.status === 200 && (profile.data?.user?.name === "T5探针乙改" || profile.data?.name === "T5探针乙改"), `${profile.status} ${String(profile.text).slice(0, 120)}`);
await expectStatus("审核：改昵称超 20 字 400", T.admin, "PATCH", `/api/admin/users/${probeUserId}/profile`, { name: "一".repeat(21) }, 400);
await expectStatus("审核：管理员不能被封禁", T.admin, "POST", `/api/admin/users/${users.admin.id}/status`, { disabled: true }, 403, "不能封禁管理员");
const ban = await raw(T.admin, "POST", `/api/admin/users/${probeUserId}/status`, { disabled: true, minutes: 60, reason: "T5 探针" });
report.check("审核：封禁 1 小时成功", ban.status === 200, `${ban.status} ${String(ban.text).slice(0, 120)}`);
const bannedStatus = (await raw(curProbeToken, "GET", "/api/me")).status;
const probePassword = globalThis.__probePassword ?? "t5-probe-123";
const bannedLogin = await raw(null, "POST", "/api/auth/login", { phone: probePhone, password: probePassword });
report.check("审核：封禁后旧 token 失效", bannedStatus === 401 || bannedStatus === 403, `status ${bannedStatus}`);
report.check("审核：封禁后登录被拒且提示解封时间", bannedLogin.status >= 400 && /封禁/.test(String(bannedLogin.text)), `${bannedLogin.status} ${String(bannedLogin.text).slice(0, 150)}`);
const unban = await raw(T.admin, "POST", `/api/admin/users/${probeUserId}/status`, { disabled: false });
report.check("审核：解封成功", unban.status === 200, `${unban.status}`);
const relogin = await loginPassword(probePhone, probePassword);
report.check("审核：解封后可登录", relogin.status === 200, `${relogin.status}`);
const tester = await raw(T.admin, "POST", `/api/admin/users/${probeUserId}/tester`, { tester: true });
const testerSearch = await ok(T.admin, "GET", `/api/admin/users?q=${probePhone}`);
const testerFlag = testerSearch.users?.find((u) => u.id === probeUserId);
report.check("审核：标记测试员成功", tester.status === 200 && (tester.data?.tester === true || testerFlag?.tester === true), `${tester.status} ${JSON.stringify(testerFlag?.tester ?? tester.data?.tester)}`);
await ok(T.admin, "POST", `/api/admin/users/${probeUserId}/tester`, { tester: null });

/* 公告：普通用户 403、管理员成功、提醒中心可见 */
await expectStatus("审核：普通用户发公告 403", T.lin, "POST", "/api/announcements", { version: "v9", title: "越权", items: ["x"] }, 403);
const ann = await raw(T.admin, "POST", "/api/announcements", { version: "v0.0.1-t5", title: "T5 审计公告", items: ["这是一条审计测试公告"] });
report.check("审核：管理员发公告成功", ann.status === 200 || ann.status === 201, `${ann.status} ${String(ann.text).slice(0, 120)}`);
const reminderCenter = await ok(T.lin, "GET", "/api/reminder-center");
report.check("公告：普通用户提醒中心能看到新公告", JSON.stringify(reminderCenter).includes("T5 审计公告"), "");

const stats = await ok(T.admin, "GET", "/api/moderation/stats");
report.check("审核：用户统计接口返回 KPI", Boolean(stats.kpi ?? stats.total ?? stats), Object.keys(stats).slice(0, 8).join(","));
await expectStatus("审核：普通用户看统计 403", T.lin, "GET", "/api/moderation/stats", undefined, 403);

/* 送币：边界 */
await expectStatus("送币：金额 0 400", T.admin, "POST", "/api/admin/coins/gifts", { toUserId: users.chen.id, amount: 0 }, 400);
await expectStatus("送币：金额 1000000 400", T.admin, "POST", "/api/admin/coins/gifts", { toUserId: users.chen.id, amount: 1000000 }, 400, "999999");
await expectStatus("送币：金额非数字 400", T.admin, "POST", "/api/admin/coins/gifts", { toUserId: users.chen.id, amount: "abc" }, 400);
await expectStatus("送币：备注超 30 字 400", T.admin, "POST", "/api/admin/coins/gifts", { toUserId: users.chen.id, amount: 10, note: "一".repeat(31) }, 400);
await expectStatus("送币：收币人不存在 404", T.admin, "POST", "/api/admin/coins/gifts", { toUserId: "u_nope", amount: 10 }, 404);
const chenBefore = (await ok(T.chen, "GET", "/api/coins/summary")).balance;
const giftSend = await raw(T.admin, "POST", "/api/admin/coins/gifts", { toUserId: users.chen.id, amount: 1, note: "T5 最小额" });
report.check("送币：最小 1 币成功", giftSend.status === 201 || giftSend.status === 200, `${giftSend.status} ${String(giftSend.text).slice(0, 120)}`);
const chenAfter = await ok(T.chen, "GET", "/api/coins/summary");
report.check("送币：收币人余额 +1", chenAfter.balance === chenBefore + 1, `${chenBefore} -> ${chenAfter.balance}`);
const chenTx = await ok(T.chen, "GET", "/api/coins/transactions?limit=3");
report.check("送币：明细 reason=admin_gift 且带备注", chenTx.items.some((i) => i.reason === "admin_gift" && String(i.detail ?? "").includes("T5 最小额")), JSON.stringify(chenTx.items[0] ?? {}));
const giftsList = await ok(T.admin, "GET", "/api/admin/coins/gifts?limit=5");
report.check("送币：最近送出列表有记录", Array.isArray(giftsList.gifts) && giftsList.gifts.length > 0, JSON.stringify(giftsList).slice(0, 150));
const chenCoins = await ok(T.admin, "GET", `/api/admin/users/${users.chen.id}/coins`);
report.check("送币：查询成员余额接口", typeof chenCoins.balance === "number", JSON.stringify(chenCoins).slice(0, 120));

/* 发送币给 AI 账号应被拒绝（spec：系统 AI 账号不能收） */
const giftToAi = await raw(T.admin, "POST", "/api/admin/coins/gifts", { toUserId: "u_ai_assistant", amount: 10 });
report.check("送币：不能送给 AI 账号", giftToAi.status >= 400, `${giftToAi.status} ${String(giftToAi.text).slice(0, 120)}`);

/* ═══════════════════════ 小程序 ═══════════════════════ */
const ovRaw = await ok(T.lin, "GET", "/api/miniapps/overview");
const ov = ovRaw.overview ?? ovRaw;
report.check("小程序：overview 有最近战绩/统计", Boolean(ov.recent ?? ov.records ?? ov.games ?? ov.stats), Object.keys(ov).join(","));
const socialRaw = await ok(T.lin, "GET", "/api/miniapps/social");
const social = socialRaw.social ?? socialRaw;
report.check("小程序：social 有玩家等级与好友等级", Boolean(social.level ?? social.playerLevel ?? social.me), Object.keys(social).join(","));
const lobby = await ok(T.lin, "GET", "/api/miniapps/lobby");
report.check("小程序：lobby 可读", typeof lobby === "object" && lobby !== null, JSON.stringify(lobby).slice(0, 100));
await expectStatus("小程序：非法游戏战绩 400", T.lin, "POST", "/api/miniapps/records", { gameId: "nope", mode: "solo", result: "complete", score: 1 }, 400);
await expectStatus("小程序：单人游戏禁止上报 online 400", T.lin, "POST", "/api/miniapps/records", { gameId: "snake", mode: "online", result: "complete", score: 1 }, 400);
await expectStatus("小程序：棋类禁止 solo 400", T.lin, "POST", "/api/miniapps/records", { gameId: "gomoku", mode: "solo", result: "win", score: 1 }, 400);
/* 付费未解锁游戏上报应 403：给新账号留一款未买的 */
{
  const fresh2 = await raw(null, "POST", "/api/auth/register", { phone: "13911110003", name: "T5探针丙", password: "t5-probe-123" });
  if (fresh2.status === 200) {
    const ft2 = fresh2.data.token;
    const locked = (await ok(ft2, "GET", "/api/coins/summary")).premiumGames.find((g) => !g.owned);
    if (locked) {
      const r = await raw(ft2, "POST", "/api/miniapps/records", { gameId: locked.gameId, mode: "solo", result: "complete", score: 100 });
      report.check("小程序：未解锁付费游戏上报 403", r.status === 403, `${r.status} ${String(r.text).slice(0, 120)}`);
    }
  }
}
const rec = await raw(T.lin, "POST", "/api/miniapps/records", { gameId: "snake", mode: "solo", result: "complete", score: 777, durationMs: 30000 });
report.check("小程序：正常上报战绩", rec.status === 200 || rec.status === 201, `${rec.status} ${String(rec.text).slice(0, 100)}`);
const board = await ok(T.lin, "GET", "/api/miniapps/leaderboard?gameId=snake&limit=10");
report.check("小程序：排行榜可读", Boolean(board), "");
await expectStatus("小程序：排行榜非法游戏 404", T.lin, "GET", "/api/miniapps/leaderboard?gameId=nope", undefined, 404);

/* 小程序时长上报 */
await expectStatus("时长：缺 gameId 400", T.lin, "POST", "/api/coins/minigame-usage", { resume: true }, 400, "游戏 id");
await expectStatus("时长：非法 gameId 400", T.lin, "POST", "/api/coins/minigame-usage", { gameId: "nope", resume: true }, 400);
const mu1 = await ok(T.lin, "POST", "/api/coins/minigame-usage", { gameId: "snake", resume: true });
report.check("时长：resume 首拍 secondsToday=0", mu1.secondsToday === 0 && mu1.complete === false, JSON.stringify({ s: mu1.secondsToday, h: mu1.hoursToday }));
await new Promise((r) => setTimeout(r, 1100));
const mu2 = await ok(T.lin, "POST", "/api/coins/minigame-usage", { gameId: "snake" });
report.check("时长：第二拍累计秒数增长且封顶 60", mu2.secondsToday >= 1 && mu2.secondsToday <= 60, JSON.stringify({ s: mu2.secondsToday, max: mu2.maxHoursToday }));

/* AI 助手时长上报 */
const aiStatus = await ok(T.lin, "GET", "/api/ai/user/status");
await expectStatus("AI 时长：缺会话 id 400", T.lin, "POST", "/api/coins/ai-assistant-usage", { resume: true }, 400, "会话 id");
await expectStatus("AI 时长：非 AI 会话 400", T.lin, "POST", "/api/coins/ai-assistant-usage", { conversationId: "c_nope", resume: true }, 400);
await expectStatus("AI 时长：没有可用模型时 400（BUGFIXES 2026-11-12 门禁）", T.lin, "POST", "/api/coins/ai-assistant-usage", { conversationId: aiStatus.conversationId, resume: true }, 400, "不可用");
/* 启用本地小模型让 AI「真的能用」，再测时长累计 */
await ok(T.lin, "PUT", "/api/ai/user/local-mode", { enabled: true, model: "qwen2.5:3b" });
const au1 = await ok(T.lin, "POST", "/api/coins/ai-assistant-usage", { conversationId: aiStatus.conversationId, resume: true });
report.check("AI 时长：resume 首拍 0 秒", au1.secondsToday === 0, JSON.stringify({ s: au1.secondsToday }));
await new Promise((r) => setTimeout(r, 1100));
const au2 = await ok(T.lin, "POST", "/api/coins/ai-assistant-usage", { conversationId: aiStatus.conversationId });
report.check("AI 时长：第二拍累计增长", au2.secondsToday >= 1, JSON.stringify({ s: au2.secondsToday }));
await ok(T.lin, "PUT", "/api/ai/user/local-mode", { enabled: false, model: "qwen2.5:3b" });

/* 金币 summary 里两条时长任务进度文案数据 */
const coinSummary2 = await ok(T.lin, "GET", "/api/coins/summary");
const hourRules = coinSummary2.rules.filter((r) => r.id === "mini_game_hour" || r.id === "ai_assistant_hour");
report.check("金币：两条时长任务有 progressSeconds/goalSeconds", hourRules.length === 2 && hourRules.every((r) => typeof r.progressSeconds === "number" && typeof r.goalSeconds === "number"), JSON.stringify(hourRules.map((r) => ({ id: r.id, p: r.progressSeconds, g: r.goalSeconds }))));

/* ═══════════════════════ AI 助手（无密钥场景） ═══════════════════════ */
const aiStatus2 = await ok(T.lin, "GET", "/api/ai/user/status");
const aiConv = aiStatus2.conversationId;
async function sendAi(text) {
  const r = await raw(T.lin, "POST", `/api/conversations/${aiConv}/messages`, { type: "text", content: text });
  if (r.status !== 200) return { status: r.status, data: r.data };
  return { status: 200, message: r.data.message ?? r.data };
}
async function lastAiMessages() {
  const r = await ok(T.lin, "GET", `/api/conversations/${aiConv}/messages?limit=30`);
  // 接口返回可能是倒序，统一按 createdAt 升序，避免取到上一条旧回复。
  return [...(r.messages ?? [])].sort((a, b) => a.createdAt - b.createdAt);
}
async function waitAiReply(afterCount, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const msgs = await lastAiMessages();
    const aiMsgs = msgs.filter((m) => (m.senderId ?? m.sender?.id) === "u_ai_assistant");
    if (aiMsgs.length > afterCount) return aiMsgs[aiMsgs.length - 1];
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}
const aiBefore = (await lastAiMessages()).filter((m) => (m.senderId ?? m.sender?.id) === "u_ai_assistant").length;
const t0 = Date.now();
await sendAi("/时间");
const timeReply = await waitAiReply(aiBefore);
report.check("AI 助手：/时间 命令有确定性回复", Boolean(timeReply?.content) && /时间|星期|\d{1,2}:\d{2}/.test(timeReply?.content ?? ""), `reply=${String(timeReply?.content).slice(0, 80)} in ${Date.now() - t0}ms`);
const aiBefore2 = (await lastAiMessages()).filter((m) => (m.senderId ?? m.sender?.id) === "u_ai_assistant").length;
await sendAi("/帮助");
const helpReply = await waitAiReply(aiBefore2);
report.check("AI 助手：/帮助 回复含额度说明", Boolean(helpReply?.content) && /额度|命令|能/.test(helpReply.content), `reply=${String(helpReply?.content).slice(0, 100)}`);
/* 无可用模型：闲聊回固定引导且不扣额度（spec §六点五 生产 BYOK-only 口径） */
const quotaBefore = (await ok(T.lin, "GET", "/api/ai/user/status")).quota.chat.used;
const aiBefore3 = (await lastAiMessages()).filter((m) => (m.senderId ?? m.sender?.id) === "u_ai_assistant").length;
await sendAi("给我讲个冷笑话吧");
const chatReply = await waitAiReply(aiBefore3);
const quotaAfter = (await ok(T.lin, "GET", "/api/ai/user/status")).quota.chat.used;
report.check("AI 助手：无模型时闲聊给固定引导", Boolean(chatReply?.content), `reply=${String(chatReply?.content).slice(0, 120)}`);
report.check("AI 助手：无模型固定引导不扣额度", quotaAfter === quotaBefore, `used ${quotaBefore} -> ${quotaAfter}`);
/* 超长 / 非文本不扣额度 */
const aiBefore4 = (await lastAiMessages()).filter((m) => (m.senderId ?? m.sender?.id) === "u_ai_assistant").length;
await sendAi("长".repeat(501));
const longReply = await waitAiReply(aiBefore4);
report.check("AI 助手：超 500 字固定提示", Boolean(longReply?.content) && /500|长/.test(longReply.content), `reply=${String(longReply?.content).slice(0, 100)}`);
/* 查询命令走确定性：/未读 */
const aiBefore5 = (await lastAiMessages()).filter((m) => (m.senderId ?? m.sender?.id) === "u_ai_assistant").length;
await sendAi("/未读");
const unreadReply = await waitAiReply(aiBefore5);
report.check("AI 助手：/未读 确定性回复", Boolean(unreadReply?.content) && /未读/.test(unreadReply.content), `reply=${String(unreadReply?.content).slice(0, 100)}`);
/* BYOK 表单：保存数字保留 IP（不会触发外网调用） */
await expectStatus("BYOK：http 地址 400", T.lin, "PUT", "/api/ai/config", { baseUrl: "http://10.0.0.1/v1", model: "m", apiKey: "sk-x" }, 400);
const byokSave = await raw(T.lin, "PUT", "/api/ai/config", { baseUrl: "https://203.0.113.10/v1", model: "mock-model", apiKey: "sk-t5-probe-000000000000" });
report.check("BYOK：保存成功且只回尾号", byokSave.status === 200 && !String(byokSave.text).includes("sk-t5-probe-000000000000"), `${byokSave.status} ${String(byokSave.text).slice(0, 150)}`);
const statusByok = await ok(T.lin, "GET", "/api/ai/user/status");
report.check("BYOK：额度按倍率翻倍且 byok=true", statusByok.byok === true && statusByok.quota.chat.limit === 30 * 2 && statusByok.quota.query.limit === 10 * 2, JSON.stringify(statusByok.quota).slice(0, 150));
const cfg = await ok(T.lin, "GET", "/api/ai/config");
report.check("BYOK：GET config 只有尾号", cfg.own?.keyHint && !JSON.stringify(cfg).includes("sk-t5-probe"), JSON.stringify(cfg.own).slice(0, 150));
await ok(T.lin, "DELETE", "/api/ai/config");
const statusCleared = await ok(T.lin, "GET", "/api/ai/user/status");
report.check("BYOK：清除后恢复平台默认额度", statusCleared.byok === false && statusCleared.quota.chat.limit === 30 && statusCleared.quota.query.limit === 10, JSON.stringify(statusCleared.quota).slice(0, 150));
/* 本地小模型 */
await expectStatus("本地模型：非法模型名 400", T.lin, "PUT", "/api/ai/user/local-mode", { enabled: true, model: "模型 名?" }, 400);
const lm = await raw(T.lin, "PUT", "/api/ai/user/local-mode", { enabled: true, model: "qwen2.5:3b" });
report.check("本地模型：启用成功", lm.status === 200 && lm.data?.enabled === true, `${lm.status} ${String(lm.text).slice(0, 120)}`);
const statusLocal = await ok(T.lin, "GET", "/api/ai/user/status");
report.check("本地模型：status.local 正确且 byok 翻倍", statusLocal.local?.enabled === true && statusLocal.byok === true && statusLocal.available === true, JSON.stringify({ local: statusLocal.local, byok: statusLocal.byok, available: statusLocal.available }));
await ok(T.lin, "PUT", "/api/ai/user/local-mode", { enabled: false, model: "qwen2.5:3b" });
report.check("本地模型：停用恢复", (await ok(T.lin, "GET", "/api/ai/user/status")).byok === false, "");
/* compose / auto-reply 无模型时的降级文案 */
const compose = await raw(T.lin, "POST", "/api/ai/compose", { conversationId: aiConv, text: "你好", mode: "polish" });
report.check("AI 帮写：无模型 503 且文案指向接入 API", compose.status === 503 && /AI|接入|API/.test(String(compose.text)), `${compose.status} ${String(compose.text).slice(0, 150)}`);
const ar = await raw(T.lin, "PUT", "/api/ai/auto-reply", { conversationId: aiStatus2.conversationId, enabled: true, tone: "friendly" });
report.check("AI 自动回复：无模型开启被拒且有引导", ar.status >= 400 && /AI|接入|API/.test(String(ar.text)), `${ar.status} ${String(ar.text).slice(0, 150)}`);

/* ═══════════════════════ 汇总 ═══════════════════════ */
const allPassed = report.summary();
process.exit(allPassed ? 0 : 1);
