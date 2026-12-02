/**
 * T5 · API 探针 2：金币任务钩子（必须走 WebSocket）/ 多端同步 / 礼物实时 / 审核禁言 / AI 会话边界
 *
 * 用法：
 *   BASE_URL=http://127.0.0.1:8860 node dsh-scratchpad/team-t5/probe-api-2.mjs
 *
 * 前置：服务端显式无 AI Key（AI_CONFIG_PATH 指向不存在文件）+ 低额度
 *   AI_USER_CHAT_DAILY=3 AI_USER_QUERY_DAILY=10 AI_USER_MIN_GAP_MS=100 AI_USER_REPLY_DELAY_MS=100
 * 安全守卫：发现 sharedAvailable=true 直接退出，避免误调外部付费 API。
 */
import WebSocket from "ws";
import { createReport } from "../dsh-scratchpad/audit-kit.mjs";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8860").replace(/\/$/, "");
const WS_BASE = BASE.replace(/^http/, "ws");
const report = createReport("T5 API 探针 2");

async function raw(token, method, pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function ok(token, method, pathname, body) {
  const r = await raw(token, method, pathname, body);
  if (r.status >= 400) throw new Error(`${method} ${pathname} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
async function login(phone) {
  const r = await raw(null, "POST", "/api/auth/login", { phone, code: "123456" });
  if (r.status !== 200) throw new Error(`登录 ${phone} 失败`);
  return r.data;
}
async function register(phone, name) {
  const r = await raw(null, "POST", "/api/auth/register", { phone, name, password: "t5-probe-123" });
  const data = r.status === 200 ? r.data : (await raw(null, "POST", "/api/auth/login", { phone, password: "t5-probe-123" })).data;
  await ok(data.token, "POST", "/api/me/onboarding-seen", {});
  return data;
}
function connectWs(token) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${WS_BASE}/ws?token=${encodeURIComponent(token)}`);
    const events = [];
    socket.on("message", (data) => {
      try {
        events.push(JSON.parse(String(data)));
      } catch {}
    });
    socket.on("open", () =>
      resolve({
        socket,
        events,
        send: (payload) => socket.send(JSON.stringify(payload)),
        wait: async (predicate, timeoutMs = 4000) => {
          const start = Date.now();
          while (Date.now() - start < timeoutMs) {
            const found = events.find(predicate);
            if (found) {
              events.splice(events.indexOf(found), 1);
              return found;
            }
            await new Promise((r) => setTimeout(r, 60));
          }
          return null;
        },
        close: () => socket.close(),
      }),
    );
    socket.on("error", reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const summary = (token) => ok(token, "GET", "/api/coins/summary");
async function balanceOf(token) {
  return (await summary(token)).balance;
}

/* ═════════ 安全守卫 ═════════ */
{
  const probe = await login("13800000001");
  const status = await ok(probe.token, "GET", "/api/ai/status");
  if (status.sharedAvailable === true) {
    console.error(`[安全中止] ${BASE} 配了真实平台 AI Key，本探针拒绝执行。`);
    process.exit(2);
  }
}

const lin = await login("13800000001");
const su = await login("13800000002");
const admin = await login("13800000004");
const rUser = await register(`167${String(Date.now()).slice(-8)}`, "T5任务探针");

/* ═══════════════════ 1. 金币任务钩子（WebSocket message:send） ═══════════════════ */
{
  const ws = await connectWs(rUser.token);
  const convs = await ok(rUser.token, "GET", "/api/conversations");
  const assistantConv = convs.conversations.find((c) => c.kind === "assistant" || c.peer?.isAi === false && c.kind === "direct" && false);
  const assistant = convs.conversations.find((c) => c.kind === "assistant");
  if (assistant) {
    const before = await balanceOf(rUser.token);
    ws.send({ type: "message:send", conversationId: assistant.id, content: "T5 文件助手探针" });
    const event = await ws.wait((e) => e.type === "coins:updated" && e.reason === "file_assistant");
    const after = await balanceOf(rUser.token);
    report.check("金币钩子：文件传输助手发消息 +2", Boolean(event) && after === before + 2, `event=${JSON.stringify(event)} before ${before} after ${after}`);
  } else {
    report.check("金币钩子：找到文件传输助手会话", false);
  }

  // 群聊活跃：创建群 → 连发到每日上限
  const group = await ok(rUser.token, "POST", "/api/groups", { name: "T5任务群", memberIds: [lin.user.id] });
  const groupConvId = group.conversation?.id ?? group.conversationId ?? group.id;
  report.check("金币钩子：成功创建群聊", Boolean(groupConvId));
  if (groupConvId) {
    let awards = 0;
    for (let i = 0; i < 11; i += 1) {
      ws.send({ type: "message:send", conversationId: groupConvId, content: `T5 群消息 ${i}` });
      const event = await ws.wait((e) => e.type === "coins:updated" && e.reason === "group_message", 1500);
      if (event) awards += 1;
      await sleep(120);
    }
    const after = await summary(rUser.token);
    const rule = after.rules.find((r) => r.id === "group_message");
    report.check("金币钩子：群聊每条约 +2（上限 20 = 10 条）", awards === 10, `awards=${awards}`);
    report.check("金币钩子：群聊每日上限 20 封顶", rule.earnedToday === 20 && rule.countToday === 10, `earned=${rule.earnedToday} count=${rule.countToday}`);
  }

  // 及时回复：林一先发，探针用户 5 分钟内回 → +3
  const directConv = await ok(lin.token, "POST", "/api/conversations", { phone: rUser.user.phone });
  const convId = directConv.conversation.id;
  const linWs = await connectWs(lin.token);
  linWs.send({ type: "message:send", conversationId: convId, content: "T5 快速回复探针" });
  await linWs.wait((e) => e.type === "message:ack", 4000);
  await sleep(200);
  const beforeQuick = await balanceOf(rUser.token);
  ws.send({ type: "message:send", conversationId: convId, content: "收到，马上回你" });
  const quickEvent = await ws.wait((e) => e.type === "coins:updated" && e.reason === "quick_reply");
  const afterQuick = await balanceOf(rUser.token);
  report.check("金币钩子：及时回复好友 +3", Boolean(quickEvent) && afterQuick === beforeQuick + 3, `event=${JSON.stringify(quickEvent)} ${beforeQuick}→${afterQuick}`);

  // 通话：林一给探针用户发起视频通话 → call_start +3（然后结束）
  const beforeCall = await balanceOf(lin.token);
  linWs.send({ type: "call:invite", conversationId: convId, callType: "video" });
  const callAward = await linWs.wait((e) => e.type === "coins:updated" && e.reason === "call_start", 5000);
  const incoming = await ws.wait((e) => e.type === "call:incoming", 5000);
  const afterCall = await balanceOf(lin.token);
  report.check("金币钩子：发起通话 +3", Boolean(callAward) && afterCall === beforeCall + 3, `${beforeCall}→${afterCall}`);
  const callId = callAward?.callId ?? incoming?.call?.id ?? incoming?.callId;
  if (callId) linWs.send({ type: "call:end", callId });

  // 朋友圈 +8 / 公开到广场 +4
  const beforeMoment = await balanceOf(rUser.token);
  await ok(rUser.token, "POST", "/api/moments", { content: "T5 朋友圈探针一" });
  const afterMoment1 = await balanceOf(rUser.token);
  report.check("金币钩子：发朋友圈 +8", afterMoment1 === beforeMoment + 8, `${beforeMoment}→${afterMoment1}`);
  await ok(rUser.token, "POST", "/api/moments", { content: "T5 朋友圈探针二", isPublic: true });
  const afterMoment2 = await balanceOf(rUser.token);
  report.check("金币钩子：公开到广场额外 +4（共 +12）", afterMoment2 === afterMoment1 + 12, `${afterMoment1}→${afterMoment2}`);
  const beforeMoment3 = afterMoment2;
  await ok(rUser.token, "POST", "/api/moments", { content: "T5 朋友圈探针三" });
  report.check("金币钩子：朋友圈每日 2 条后不再发币", (await balanceOf(rUser.token)) === beforeMoment3);

  // 心情 +2
  const beforeMood = await balanceOf(rUser.token);
  await ok(rUser.token, "PUT", "/api/me/mood", { mood: "happy" });
  report.check("金币钩子：记录心情 +2", (await balanceOf(rUser.token)) === beforeMood + 2);
  const beforeMood2 = await balanceOf(rUser.token);
  await ok(rUser.token, "PUT", "/api/me/mood", { mood: "calm" });
  report.check("金币钩子：心情每日 1 次后不再发币", (await balanceOf(rUser.token)) === beforeMood2);

  // 提醒 +1
  const beforeReminder = await balanceOf(rUser.token);
  await ok(rUser.token, "POST", "/api/reminders", { title: "T5 提醒", dueAt: Date.now() + 3_600_000, repeat: "none", kind: "custom" });
  report.check("金币钩子：新建提醒 +1", (await balanceOf(rUser.token)) === beforeReminder + 1);

  // 玩一局小程序 +3
  const beforeGame = await balanceOf(rUser.token);
  await ok(rUser.token, "POST", "/api/miniapps/records", { gameId: "snake", mode: "solo", result: "complete", score: 123, durationMs: 20_000 });
  report.check("金币钩子：玩一局小程序 +3", (await balanceOf(rUser.token)) === beforeGame + 3);

  // 多端同步：审核员给探针用户送币，两个 WS 连接都应收到 coins:updated
  const rWs2 = await connectWs(rUser.token);
  await ok(admin.token, "POST", "/api/admin/coins/gifts", { toUserId: rUser.user.id, amount: 7, note: "T5 多端同步" });
  const sync1 = await ws.wait((e) => e.type === "coins:updated" && e.reason === "admin_gift", 4000);
  const sync2 = await rWs2.wait((e) => e.type === "coins:updated" && e.reason === "admin_gift", 4000);
  report.check("金币多端同步：同账号两个连接都收到 coins:updated", Boolean(sync1 && sync2), `1=${Boolean(sync1)} 2=${Boolean(sync2)}`);
  ws.close();
  rWs2.close();
  linWs.close();
}

/* ═══════════════════ 2. 礼物实时事件 ═══════════════════ */
{
  const linWs = await connectWs(lin.token);
  const suWs = await connectWs(su.token);
  await ok(admin.token, "POST", "/api/admin/coins/gifts", { toUserId: lin.user.id, amount: 200, note: "T5 礼物实时补币" });
  const beforeSu = (await ok(su.token, "GET", "/api/gifts/summary")).friends.find((f) => f.userId === lin.user.id);
  await ok(lin.token, "POST", "/api/gifts/send", { toUserId: su.user.id, giftId: "candy", note: "T5 实时" });
  const senderCoins = await linWs.wait((e) => e.type === "coins:updated" && e.reason === "gift_send", 4000);
  const senderIntimacy = await linWs.wait((e) => e.type === "intimacy:updated", 4000);
  const receiverIntimacy = await suWs.wait((e) => e.type === "intimacy:updated", 4000);
  const receiverMessage = await suWs.wait((e) => e.type === "message:new" && e.message?.type === "gift", 4000);
  report.check("礼物：送礼人收到 coins:updated(gift_send)", Boolean(senderCoins));
  report.check("礼物：送礼人收到 intimacy:updated", Boolean(senderIntimacy));
  report.check("礼物：收礼人收到 intimacy:updated", Boolean(receiverIntimacy));
  report.check("礼物：收礼人收到 message:new(type=gift)", Boolean(receiverMessage));
  const afterSu = (await ok(su.token, "GET", "/api/gifts/summary")).friends.find((f) => f.userId === lin.user.id);
  report.check("礼物：收礼方亲密度同步增加 4", afterSu.total === (beforeSu?.total ?? 0) + 4, `${beforeSu?.total}→${afterSu?.total}`);
  // 被拉黑后送礼 → 403
  await ok(su.token, "POST", "/api/blocks", { userId: lin.user.id });
  const blockedGift = await raw(lin.token, "POST", "/api/gifts/send", { toUserId: su.user.id, giftId: "daisy" });
  report.check("礼物：任一方拉黑后送礼 403", blockedGift.status === 403, `${blockedGift.status} ${JSON.stringify(blockedGift.data)}`);
  await ok(su.token, "DELETE", `/api/blocks/${lin.user.id}`);
  linWs.close();
  suWs.close();
}

/* ═══════════════════ 3. 审核中心：禁言 / 解除禁言 ═══════════════════ */
{
  const target = await register(`168${String(Date.now()).slice(-8)}`, "T5禁言探针");
  const targetWs = await connectWs(target.token);
  // 先建一个会话用于发消息（发给审核员）
  const conv = await ok(admin.token, "POST", "/api/conversations", { phone: target.user.phone });
  const convId = conv.conversation.id;
  const mute = await raw(admin.token, "POST", `/api/admin/users/${target.user.id}/mute`, { muted: true, minutes: 60, reason: "T5 禁言探针" });
  report.check("审核禁言：设置禁言成功", mute.status === 200 && mute.data?.user?.muted === true, `${mute.status} ${JSON.stringify(mute.data?.user?.muted)}`);
  targetWs.send({ type: "message:send", conversationId: convId, content: "被禁言还能发吗" });
  const denied = await targetWs.wait((e) => e.type === "error" || e.type === "message:error", 4000);
  report.check("审核禁言：被禁言用户发消息被拒", Boolean(denied) && /禁言/.test(JSON.stringify(denied)), JSON.stringify(denied)?.slice(0, 160));
  const me = await raw(target.token, "GET", "/api/me");
  report.check("审核禁言：被禁言仍可登录/读资料", me.status === 200);
  const unmute = await raw(admin.token, "POST", `/api/admin/users/${target.user.id}/mute`, { muted: false });
  report.check("审核禁言：解除禁言成功", unmute.status === 200 && unmute.data?.user?.muted === false);
  await sleep(200);
  targetWs.send({ type: "message:send", conversationId: convId, content: "解除后可以发了" });
  const ack = await targetWs.wait((e) => e.type === "message:ack", 4000);
  report.check("审核禁言：解除后可正常发消息", Boolean(ack));
  const muteAdmin = await raw(admin.token, "POST", `/api/admin/users/${admin.user.id}/mute`, { muted: true });
  report.check("审核禁言：不能禁言管理员 403", muteAdmin.status === 403, `${muteAdmin.status}`);
  targetWs.close();
}

/* ═══════════════════ 4. AI 助手会话边界（拉黑 / 撤回 / 清空 / 置顶免打扰） ═══════════════════ */
{
  const status = await ok(lin.token, "GET", "/api/ai/user/status");
  const aiConv = status.conversationId;
  const ws = await connectWs(lin.token);
  const aiMessages = async () => (await ok(lin.token, "GET", `/api/conversations/${aiConv}/messages?limit=50`)).messages ?? [];

  // 置顶 / 免打扰
  const pinned = await ok(lin.token, "PATCH", `/api/conversations/${aiConv}/settings`, { pinned: true, muted: true });
  report.check("AI 会话：置顶/免打扰可设置并返回", pinned.conversation?.pinned === true && pinned.conversation?.muted === true, JSON.stringify({ pinned: pinned.conversation?.pinned, muted: pinned.conversation?.muted }));
  const convs = await ok(lin.token, "GET", "/api/conversations");
  const aiConvNow = convs.conversations.find((c) => c.id === aiConv);
  report.check("AI 会话：置顶/免打扰持久化", aiConvNow?.pinned === true && aiConvNow?.muted === true);
  await ok(lin.token, "PATCH", `/api/conversations/${aiConv}/settings`, { pinned: false, muted: false });

  // 清空聊天记录：只影响自己，AI 不因此报错
  const cleared = await raw(lin.token, "POST", `/api/conversations/${aiConv}/messages/clear`, {});
  report.check("AI 会话：清空聊天记录成功", cleared.status === 200, `${cleared.status}`);
  report.check("AI 会话：清空后消息列表为空", (await aiMessages()).length === 0);
  const beforeCount = (await aiMessages()).length;
  ws.send({ type: "message:send", conversationId: aiConv, content: "/时间" });
  await sleep(1800);
  const afterClearMsgs = await aiMessages();
  report.check("AI 会话：清空后仍能正常对话", afterClearMsgs.length > beforeCount && afterClearMsgs.some((m) => m.senderId === "u_ai_assistant"));

  // 撤回：发一条普通文本后立刻撤回，AI 不应回复它
  const beforeRecallAi = afterClearMsgs.filter((m) => m.senderId === "u_ai_assistant").length;
  ws.send({ type: "message:send", conversationId: aiConv, content: "这条要撤回的消息 T5" });
  const ack = await ws.wait((e) => e.type === "message:ack" && String(e.message?.content ?? "").includes("这条要撤回"), 4000);
  const messageId = ack?.message?.id;
  if (messageId) {
    await ok(lin.token, "POST", `/api/messages/${messageId}/recall`, {});
    await sleep(2500);
    const msgs = await aiMessages();
    const aiAfter = msgs.filter((m) => m.senderId === "u_ai_assistant").length;
    report.check("AI 会话：撤回的消息不会触发 AI 回复", aiAfter === beforeRecallAi, `ai 回复 ${beforeRecallAi}→${aiAfter}`);
  } else {
    report.check("AI 会话：撤回测试拿到消息 id", false);
  }

  // 拉黑 AI → 不再回复；解除后恢复
  await ok(lin.token, "POST", "/api/blocks", { userId: "u_ai_assistant" });
  const beforeBlocked = (await aiMessages()).filter((m) => m.senderId === "u_ai_assistant").length;
  ws.send({ type: "message:send", conversationId: aiConv, content: "/未读" });
  await sleep(2200);
  const afterBlocked = (await aiMessages()).filter((m) => m.senderId === "u_ai_assistant").length;
  report.check("AI 会话：拉黑 AI 后不再收到回复", afterBlocked === beforeBlocked, `${beforeBlocked}→${afterBlocked}`);
  await ok(lin.token, "DELETE", "/api/blocks/u_ai_assistant");
  ws.send({ type: "message:send", conversationId: aiConv, content: "/未读" });
  await sleep(2200);
  const afterUnblock = (await aiMessages()).filter((m) => m.senderId === "u_ai_assistant").length;
  report.check("AI 会话：解除拉黑后恢复回复", afterUnblock > beforeBlocked, `${beforeBlocked}→${afterUnblock}`);
  ws.close();
}

/* ═══════════════════ 5. 公告 audience（all / internal） ═══════════════════ */
{
  const stamp = String(Date.now()).slice(-6);
  const all = await raw(admin.token, "POST", "/api/announcements", { version: `v9.9.${stamp}`, title: `T5 全站公告 ${stamp}`, items: ["公开可见"] });
  report.check("公告：管理员发布全站公告成功", all.status === 200 || all.status === 201, `${all.status}`);
  const internal = await raw(admin.token, "POST", "/api/announcements", { version: `v9.9.i${stamp}`, title: `T5 内部公告 ${stamp}`, items: ["仅管理员可见"], audience: "internal" });
  report.check("公告：管理员发布内部公告成功", internal.status === 200 || internal.status === 201, `${internal.status}`);
  const userCenter = await ok(lin.token, "GET", "/api/reminder-center");
  const userText = JSON.stringify(userCenter);
  report.check("公告：普通用户能看到全站公告", userText.includes(`T5 全站公告 ${stamp}`));
  report.check("公告：普通用户看不到内部公告", !userText.includes(`T5 内部公告 ${stamp}`));
  const adminCenter = await ok(admin.token, "GET", "/api/reminder-center");
  report.check("公告：管理员能看到内部公告", JSON.stringify(adminCenter).includes(`T5 内部公告 ${stamp}`));
}

/* ═══════════════════ 汇总 ═══════════════════ */
const passed = report.summary();
process.exit(passed ? 0 : 1);
