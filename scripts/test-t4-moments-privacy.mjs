/**
 * 朋友圈隐私/可见性 矩阵探针（API 层，双/多账号）。
 * 覆盖：部分好友可见 / 不给谁看 / 公开到广场、非好友 403、共同好友点赞过滤、
 * 评论回复、拉黑双向屏蔽、个人朋友圈 relation、三天可见、feedScope 持久化、删除。
 *
 * 每轮自建全新账号（手机号带时间戳），可重复运行。
 *   BASE_URL=http://127.0.0.1:8824 node dsh-scratchpad/team-t4/probe-moments-api.mjs
 */
import { DatabaseSync } from "node:sqlite";
import { api, BASE } from "../dsh-scratchpad/audit-kit.mjs";

const stamp = Date.now().toString().slice(-6);
let seq = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? "✔" : "✖"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

async function register(prefix) {
  seq += 1;
  const phone = `199${stamp}${String(seq).padStart(2, "0")}`;
  const response = await fetch(`${BASE}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, name: `${prefix}${stamp}${seq}`, password: "test-pass-123" }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`注册失败 ${response.status}: ${JSON.stringify(data)}`);
  return { ...data.user, token: data.token, phone };
}

async function befriend(a, b) {
  const created = await api(a.token, "POST", "/api/conversations", { phone: b.phone });
  return created.conversation;
}

function ids(people) {
  return people.map((user) => user.id);
}

const P = await register("发布者");
const F1 = await register("好友一");
const F2 = await register("好友二");
const S = await register("陌生人");

await befriend(P, F1);
await befriend(P, F2);
await befriend(F1, F2); // 让 F1 与 F2 互为共同好友

async function publish(token, body) {
  return api(token, "POST", "/api/moments", body);
}
async function feed(token, scope = "friends") {
  return api(token, "GET", `/api/moments?scope=${scope}&limit=30`);
}
function contains(feedData, momentId) {
  return (feedData.moments ?? []).some((moment) => moment.id === momentId);
}
async function statusOf(token, method, pathname, body) {
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

console.log("== 1. 可见范围：include / exclude / all / public ==");
const include = await publish(P.token, {
  content: `部分可见 ${stamp}`,
  visibility: "include",
  audienceIds: [F1.id],
});
const includeId = include.moment.id;
const exclude = await publish(P.token, {
  content: `不给谁看 ${stamp}`,
  visibility: "exclude",
  audienceIds: [F2.id],
});
const excludeId = exclude.moment.id;
const allFriends = await publish(P.token, { content: `全部好友可见 ${stamp}` });
const allId = allFriends.moment.id;
const publicMoment = await publish(P.token, {
  content: `公开到广场 ${stamp}`,
  visibility: "all",
  isPublic: true,
});
const publicId = publicMoment.moment.id;

const f1Feed = await feed(F1.token);
const f2Feed = await feed(F2.token);
const sFeed = await feed(S.token);
const sPlaza = await feed(S.token, "all");

check("include：命中的好友能看到", contains(f1Feed, includeId));
check("include：未命中的好友看不到", !contains(f2Feed, includeId));
check("include：陌生人看不到", !contains(sFeed, includeId) && !contains(sPlaza, includeId));
check("exclude：未在名单里的好友能看到", contains(f1Feed, excludeId));
check("exclude：在名单里的好友看不到", !contains(f2Feed, excludeId));
check("all：好友都能看到", contains(f1Feed, allId) && contains(f2Feed, allId));
check("all 非公开：陌生人广场看不到", !contains(sPlaza, allId));
check("public：陌生人广场能看到", contains(sPlaza, publicId));
check("public：陌生人的好友流里没有（不是好友）", !contains(sFeed, publicId));
check("公开 + 非 all 可见范围应 400", (await statusOf(P.token, "POST", "/api/moments", {
  content: "x", visibility: "include", audienceIds: [F1.id], isPublic: true,
})).status === 400);
check("include 名单含非好友应 400", (await statusOf(P.token, "POST", "/api/moments", {
  content: "x", visibility: "include", audienceIds: [S.id],
})).status === 400);

console.log("== 2. 单条鉴权：看不到的人拿详情 / 点赞 / 评论都要拒绝 ==");
check("include 未命中者 GET 详情 403", (await statusOf(F2.token, "GET", `/api/moments/${includeId}`)).status === 403);
check("陌生人 GET 非公开详情 403", (await statusOf(S.token, "GET", `/api/moments/${allId}`)).status === 403);
check("陌生人 GET 公开详情 200", (await statusOf(S.token, "GET", `/api/moments/${publicId}`)).status === 200);
check("陌生人给非公开点赞 403", (await statusOf(S.token, "POST", `/api/moments/${allId}/like`)).status === 403);
check("陌生人给非公开评论 403", (await statusOf(S.token, "POST", `/api/moments/${allId}/comments`, { content: "x" })).status === 403);
check("陌生人给公开动态点赞 200", (await statusOf(S.token, "POST", `/api/moments/${publicId}/like`)).status === 200);

console.log("== 3. 点赞可见性（共同好友） ==");
await api(F1.token, "POST", `/api/moments/${publicId}/like`);
await api(F2.token, "POST", `/api/moments/${publicId}/like`);
const detailF1 = await api(F1.token, "GET", `/api/moments/${publicId}`);
const likedIdsF1 = ids(detailF1.moment.likedBy ?? []);
check("F1 视角：看到自己 + 共同好友 F2 的赞", likedIdsF1.includes(F1.id) && likedIdsF1.includes(F2.id));
check("F1 视角：看不到陌生人 S 的赞", !likedIdsF1.includes(S.id));
const detailAuthor = await api(P.token, "GET", `/api/moments/${publicId}`);
const likedIdsAuthor = ids(detailAuthor.moment.likedBy ?? []);
check("作者视角：看到全部赞（含陌生人）", likedIdsAuthor.includes(S.id) && likedIdsAuthor.includes(F1.id));
const detailS = await api(S.token, "GET", `/api/moments/${publicId}`);
check("陌生人视角：只看得到自己的赞", ids(detailS.moment.likedBy ?? []).join(",") === S.id);

console.log("== 4. 评论与直接回复 ==");
const commentByF1 = await api(F1.token, "POST", `/api/moments/${allId}/comments`, { content: "好呀" });
const commentId = commentByF1.comment.id;
const reply = await api(P.token, "POST", `/api/moments/${allId}/comments`, {
  content: "下次一起",
  replyToCommentId: commentId,
});
check(
  "回复带 replyTo 信息",
  reply.comment.replyTo?.commentId === commentId && reply.comment.replyTo?.author?.id === F1.id,
  JSON.stringify(reply.comment.replyTo),
);
check("回复不存在的评论 400", (await statusOf(P.token, "POST", `/api/moments/${allId}/comments`, {
  content: "x", replyToCommentId: "mcmt_missing",
})).status === 400);
const f2Detail = await api(F2.token, "GET", `/api/moments/${allId}`);
check("好友看到的评论列表含回复", (f2Detail.moment.comments ?? []).some((item) => item.id === reply.comment.id));
check("评论作者可删自己的评论", (await statusOf(F1.token, "DELETE", `/api/moments/${allId}/comments/${commentId}`)).status === 200);

console.log("== 5. 个人朋友圈 relation ==");
const selfProfile = await api(P.token, "GET", `/api/users/${P.id}/moments`);
const friendProfile = await api(F1.token, "GET", `/api/users/${P.id}/moments`);
const strangerProfile = await api(S.token, "GET", `/api/users/${P.id}/moments`);
check("自己 relation=self 看到全部", selfProfile.relation === "self" && (selfProfile.moments ?? []).length >= 4);
check("好友 relation=friend", friendProfile.relation === "friend");
check("陌生人 relation=stranger 只含公开动态",
  strangerProfile.relation === "stranger" &&
    (strangerProfile.moments ?? []).every((moment) => moment.isPublic === true) &&
    (strangerProfile.moments ?? []).some((moment) => moment.id === publicId));
check("不存在的用户 404", (await statusOf(F1.token, "GET", "/api/users/u_missing/moments")).status === 404);

console.log("== 6. 拉黑双向屏蔽 ==");
await api(P.token, "POST", "/api/blocks", { userId: F1.id });
const f1AfterBlock = await feed(F1.token);
check("被拉黑者好友流立即看不到拉黑者动态", !contains(f1AfterBlock, allId) && !contains(f1AfterBlock, publicId));
check("被拉黑者 GET 拉黑者动态 403", (await statusOf(F1.token, "GET", `/api/moments/${allId}`)).status === 403);
const pAfterBlock = await feed(P.token);
check("拉黑者自己也看不到被拉黑者动态（双向）", !(pAfterBlock.moments ?? []).some((moment) => moment.author?.id === F1.id));
const pProfileBlocked = await api(P.token, "GET", `/api/users/${F1.id}/moments`);
check("个人朋友圈对拉黑者返回空 / stranger", (pProfileBlocked.moments ?? []).length === 0);
await api(P.token, "DELETE", `/api/blocks/${F1.id}`);

console.log("== 7. 三天可见（直接改库把一条动态挪到 5 天前） ==");
const dbPath = process.env.DB_PATH ?? ".data/team-t4.db";
const db = new DatabaseSync(dbPath);
const oldAt = Date.now() - 5 * 24 * 60 * 60 * 1000;
db.prepare("UPDATE moments SET created_at = ? WHERE id = ?").run(oldAt, allId);
db.close();
await api(P.token, "PATCH", "/api/moments/settings", { visibility: "3d" });
const f2After3d = await feed(F2.token);
check("三天可见：5 天前的好友动态消失", !contains(f2After3d, allId));
check("三天可见：作者本人仍能看到", contains(await feed(P.token), allId));
const profileAfter3d = await api(F2.token, "GET", `/api/users/${P.id}/moments`);
check("三天可见：个人朋友圈同样过滤", !(profileAfter3d.moments ?? []).some((moment) => moment.id === allId));
await api(P.token, "PATCH", "/api/moments/settings", { visibility: "all" });

console.log("== 8. feedScope 持久化 ==");
await api(P.token, "PATCH", "/api/moments/settings", { feedScope: "all" });
const boot = await api(P.token, "GET", "/api/bootstrap");
check("bootstrap 记住 feedScope=all", boot.moments?.feedScope === "all", JSON.stringify(boot.moments));
await api(P.token, "PATCH", "/api/moments/settings", { feedScope: "friends" });
check("非法 visibility 400", (await statusOf(P.token, "PATCH", "/api/moments/settings", { visibility: "1d" })).status === 400);

console.log("== 9. 删除动态 ==");
check("作者删除 200", (await statusOf(P.token, "DELETE", `/api/moments/${publicId}`)).status === 200);
check("删除后好友流消失", !contains(await feed(F2.token), publicId));
check("删除后陌生人广场消失", !contains(await feed(S.token, "all"), publicId));
check("重复删除 404", (await statusOf(P.token, "DELETE", `/api/moments/${publicId}`)).status === 404);

console.log("== 10. 未读数：只算好友新动态 ==");
const unseenBefore = (await api(F1.token, "GET", "/api/bootstrap")).moments?.unseenCount ?? 0;
await publish(P.token, { content: `未读验证 ${stamp}` });
const unseenAfter = (await api(F1.token, "GET", "/api/bootstrap")).moments?.unseenCount ?? 0;
const unseenStranger = (await api(S.token, "GET", "/api/bootstrap")).moments?.unseenCount ?? 0;
check("好友未读数 +1", unseenAfter === unseenBefore + 1, `${unseenBefore} -> ${unseenAfter}`);
check("陌生人未读数不变", unseenStranger === 0, String(unseenStranger));

const failed = results.filter((item) => !item.ok);
console.log(`\n[朋友圈 API 矩阵] ${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) console.log(` - ${item.name}${item.detail ? `: ${item.detail}` : ""}`);
}
process.exit(failed.length ? 1 : 0);
