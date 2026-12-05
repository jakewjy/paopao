// 红队攻击脚本 v2：只打本地沙盒 http://127.0.0.1:18787（临时库），绝不碰生产。
import { createHmac } from "node:crypto";
import process from "node:process";

const BASE = process.env.SANDBOX_URL ?? "http://127.0.0.1:18787";
const DEFAULT_SECRET = "dev-only-change-me";

let pass = 0;
let fail = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; failures.push({ name, detail }); console.log(`  ✘ ${name}  ${detail}`); }
}

const encode = (v) => Buffer.from(v, "utf8").toString("base64url");
function forgeToken(userId, secret, opts = {}) {
  const payload = encode(JSON.stringify({
    sub: userId,
    exp: opts.exp ?? Date.now() + 3600e3,
    epoch: opts.epoch ?? 0,
  }));
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

async function api(path, { method = "GET", token, body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h["Content-Type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, {
    method, headers: h,
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  let json = null;
  try { json = await res.json(); } catch { /* 非 JSON */ }
  return { status: res.status, json, headers: res.headers };
}
const XFF = (ip) => ({ "x-forwarded-for": ip });

async function main() {
  console.log("== A. 认证与会话 ==");
  const ra = await api("/api/auth/register", { method: "POST", body: { phone: "13899990001", name: "红队甲", password: "Attack-Pass-A-1" } });
  const rb = await api("/api/auth/register", { method: "POST", body: { phone: "13899990002", name: "红队乙", password: "Attack-Pass-B-1" } });
  const rc = await api("/api/auth/register", { method: "POST", body: { phone: "13899990003", name: "红队丙", password: "Attack-Pass-C-1" } });
  check("注册三个用户", ra.status === 200 && rb.status === 200 && rc.status === 200);
  const [userA, userB, userC] = [ra.json?.user, rb.json?.user, rc.json?.user];
  const [tokenA, tokenB, tokenC] = [ra.json?.token, rb.json?.token, rc.json?.token];

  const dup = await api("/api/auth/register", { method: "POST", body: { phone: "13899990001", name: "x", password: "Attack-Pass-X-1" } });
  check("重复手机号注册被拒", dup.status === 409, `status=${dup.status}`);
  const weak = await api("/api/auth/register", { method: "POST", body: { phone: "13899990004", name: "x", password: "123" } });
  check("弱密码注册被拒", weak.status === 400, `status=${weak.status}`);
  const badPhone = await api("/api/auth/register", { method: "POST", body: { phone: "12345", name: "x", password: "Attack-Pass-X-1" } });
  check("非法手机号注册被拒", badPhone.status === 400, `status=${badPhone.status}`);

  const forged = await api("/api/me", { token: forgeToken(userA.id, DEFAULT_SECRET) });
  check("默认密钥伪造 token 被拒", forged.status === 401, `status=${forged.status}`);
  const tampered = forgeToken(userA.id, DEFAULT_SECRET).slice(0, -2) + "xx";
  check("篡改签名被拒", (await api("/api/me", { token: tampered })).status === 401);
  check("过期 token 被拒", (await api("/api/me", { token: forgeToken(userA.id, process.env.APP_SECRET || "x", { exp: Date.now() - 1000 }) })).status === 401);

  const codeLoginA = await api("/api/auth/login", { method: "POST", body: { phone: "13899990001", code: "123456" } });
  check("已设密码账号验证码登录被拒", codeLoginA.status === 403, `status=${codeLoginA.status}`);
  const remoteAdmin = await api("/api/auth/login", { method: "POST", body: { phone: "13800000004", code: "123456" }, headers: XFF("203.0.113.9") });
  check("公网验证码登录管理员被拒", remoteAdmin.status === 403, `status=${remoteAdmin.status}`);
  const remoteReset = await api("/api/auth/reset", { method: "POST", body: { phone: "13899990002", code: "123456", password: "Hacked-Pass-1" }, headers: XFF("203.0.113.9") });
  check("公网演示码重置被拒", remoteReset.status === 403, `status=${remoteReset.status}`);
  const adminReset = await api("/api/auth/reset", { method: "POST", body: { phone: "13800000004", code: "123456", password: "Hacked-Pass-1" } });
  check("管理员演示码重置被拒", adminReset.status === 403, `status=${adminReset.status}`);

  let locked = false;
  for (let i = 0; i < 10; i += 1) {
    const r = await api("/api/auth/login", { method: "POST", body: { phone: "13899990001", password: `wrong-${i}` } });
    if (r.status === 429) { locked = true; break; }
  }
  check("密码爆破按手机号锁定", locked);

  // 改密（正确接口）：POST /api/auth/password，旧 token 立即失效
  const changePw = await api("/api/auth/password", { method: "POST", token: tokenB, body: { currentPassword: "Attack-Pass-B-1", newPassword: "Attack-Pass-B-2" } });
  check("B 修改密码成功", changePw.status === 200, `status=${changePw.status} ${JSON.stringify(changePw.json?.error ?? "")}`);
  const oldTokenB = await api("/api/me", { token: tokenB });
  check("改密后旧 token 立即失效", oldTokenB.status === 401, `status=${oldTokenB.status}`);
  const tokenB2 = changePw.json?.token;
  const wrongCur = await api("/api/auth/password", { method: "POST", token: tokenB2, body: { currentPassword: "Wrong-Pass-1", newPassword: "Attack-Pass-B-3" } });
  check("当前密码错误不能改密", wrongCur.status === 401, `status=${wrongCur.status}`);

  console.log("== B. 越权 / IDOR ==");
  const conv = await api("/api/conversations", { method: "POST", token: tokenA, body: { phone: "13899990002" } });
  check("A 与 B 建会话", conv.status === 200, `status=${conv.status} ${JSON.stringify(conv.json?.error ?? "")}`);
  const conversationId = conv.json?.conversation?.id;
  const msg = await api(`/api/conversations/${conversationId}/messages`, { method: "POST", token: tokenA, body: { content: "secret-hello", type: "text" } });
  check("A 发消息", msg.status === 200, `status=${msg.status}`);
  const messageId = msg.json?.message?.id;

  const cRead = await api(`/api/conversations/${conversationId}/messages`, { token: tokenC });
  check("C 读他人会话历史被拒", cRead.status === 403 || cRead.status === 404, `status=${cRead.status}`);
  const cSend = await api(`/api/conversations/${conversationId}/messages`, { method: "POST", token: tokenC, body: { content: "intruder", type: "text" } });
  check("C 向他人会话发消息被拒", cSend.status === 403, `status=${cSend.status}`);
  const cRecall = await api(`/api/messages/${messageId}/recall`, { method: "POST", token: tokenC });
  check("C 撤回他人消息被拒", cRecall.status >= 400, `status=${cRecall.status}`);
  const cEdit = await api(`/api/messages/${messageId}/edits`, { method: "POST", token: tokenC, body: { content: "evil-edit" } });
  check("C 编辑他人消息被拒", cEdit.status >= 400, `status=${cEdit.status}`);
  const cForward = await api(`/api/conversations/${conversationId}/messages/forward`, { method: "POST", token: tokenC, body: { messageIds: [messageId], targetConversationId: conversationId } });
  check("C 转发他人会话消息被拒", cForward.status >= 400, `status=${cForward.status}`);
  const cSearch = await api("/api/search/messages?q=secret-hello", { token: tokenC });
  check("C 搜索不到他人会话内容", cSearch.status === 200 && (cSearch.json?.messages ?? []).length === 0, JSON.stringify(cSearch.json ?? {}).slice(0, 80));

  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000ffff03000006000557bfabd40000000049454e44ae426082", "hex");
  const upload = await api(`/api/conversations/${conversationId}/media?name=pic.png`, { method: "POST", token: tokenA, headers: { "Content-Type": "image/png" }, raw: png });
  check("A 上传图片", upload.status === 200, `status=${upload.status} ${JSON.stringify(upload.json?.error ?? "")}`);
  const mediaId = upload.json?.media?.id;
  const cMedia = await api(`/api/media/${mediaId}`, { token: tokenC });
  check("C 取他人会话媒体被拒", cMedia.status === 403 || cMedia.status === 404, `status=${cMedia.status}`);
  const aMedia = await api(`/api/media/${mediaId}`, { token: tokenA });
  check("会话成员可取媒体", aMedia.status === 200 || aMedia.status === 206, `status=${aMedia.status}`);
  const cTranscript = await api(`/api/media/${mediaId}/transcript`, { token: tokenC });
  check("C 读他人媒体转写被拒", cTranscript.status === 403, `status=${cTranscript.status}`);

  const cAdmin = await api("/api/admin/users", { token: tokenC });
  check("非管理员访问审核中心被拒", cAdmin.status === 403, `status=${cAdmin.status}`);
  const cModQueue = await api("/api/moderation/queue", { token: tokenC });
  check("非管理员访问举报队列被拒", cModQueue.status === 403, `status=${cModQueue.status}`);
  const cAdminGift = await api("/api/admin/coins/gifts", { method: "POST", token: tokenC, body: { toUserId: userC.id, amount: 9999, note: "hack" } });
  check("非管理员送币被拒", cAdminGift.status === 403, `status=${cAdminGift.status}`);
  const cAdminReset = await api(`/api/admin/users/${userA.id}/reset-password`, { method: "POST", token: tokenC });
  check("非管理员重置他人密码被拒", cAdminReset.status === 403, `status=${cAdminReset.status}`);

  // 情侣：A 发起邀请码 → B 绑定；C 无法解绑 A/B 的关系
  const invite = await api("/api/couple/invite", { method: "POST", token: tokenA });
  const inviteCode = invite.json?.code ?? invite.json?.invite?.code;
  const bind = await api("/api/couple/bind", { method: "POST", token: tokenB2, body: { code: inviteCode } });
  check("A/B 绑定情侣", bind.status === 200, `status=${bind.status} ${JSON.stringify(bind.json ?? {}).slice(0, 100)}`);
  const cUnbind = await api("/api/couple/unbind", { method: "POST", token: tokenC });
  const aStillBound = await api("/api/couple", { token: tokenA });
  check("C 无法解绑他人的情侣关系", aStillBound.json?.couple?.active === true, `C 调用结果=${cUnbind.status}，A 的关系=${JSON.stringify(aStillBound.json ?? {}).slice(0, 100)}`);

  console.log("== C. 上传与路径 ==");
  // 可执行文件/安装包：必须 400
  for (const [name, mime] of [["evil.exe", "application/octet-stream"], ["evil.msi", "application/octet-stream"], ["evil.dmg", "application/octet-stream"], ["evil.pkg", "application/octet-stream"], ["evil.bat", "application/octet-stream"], ["evil.ps1", "application/octet-stream"]]) {
    const r = await api(`/api/conversations/${conversationId}/media?name=${encodeURIComponent(name)}`, { method: "POST", token: tokenA, headers: { "Content-Type": mime }, raw: Buffer.from("x") });
    check(`可执行文件 ${name} 被拒`, r.status === 400, `status=${r.status}`);
  }
  // 代码文件（html/svg/js）：产品允许发送，但下载必须 attachment + nosniff，不能当页面渲染
  for (const [name, mime] of [["evil.html", "text/html"], ["evil.svg", "image/svg+xml"], ["evil.js", "text/javascript"]]) {
    const up = await api(`/api/conversations/${conversationId}/media?name=${encodeURIComponent(name)}`, { method: "POST", token: tokenA, headers: { "Content-Type": mime }, raw: Buffer.from("<script>alert(1)</script>") });
    check(`代码文件 ${name} 可按产品规则上传`, up.status === 200, `status=${up.status}`);
    if (up.status === 200) {
      const mediaId2 = up.json?.media?.id;
      const res = await fetch(`${BASE}/api/media/${mediaId2}`, { headers: { Authorization: `Bearer ${tokenA}` } });
      const cd = res.headers.get("content-disposition") ?? "";
      const nosniff = res.headers.get("x-content-type-options") ?? "";
      check(`代码文件 ${name} 下载为 attachment+nosniff（防存储型 XSS）`, cd.startsWith("attachment") && nosniff === "nosniff", `cd=${cd} nosniff=${nosniff}`);
    }
  }
  const fakePng = await api(`/api/conversations/${conversationId}/media`, { method: "POST", token: tokenA, headers: { "Content-Type": "image/png" }, raw: Buffer.from("not a png at all") });
  check("内容与 MIME 不符被拒", fakePng.status === 400, `status=${fakePng.status}`);
  let hugeRejected = false;
  try {
    const huge = await api(`/api/conversations/${conversationId}/media?name=big.bin`, { method: "POST", token: tokenA, raw: Buffer.alloc(61 * 1024 * 1024) });
    hugeRejected = huge.status >= 400;
  } catch {
    hugeRejected = true; // 服务器直接断开连接也是拒绝
  }
  check("超 60MB 单请求上传被拒", hugeRejected, hugeRejected ? "" : "服务器接受了 61MB 请求体");
  const fakeAvatar = await api("/api/me/avatar", { method: "POST", token: tokenA, headers: { "Content-Type": "image/png" }, raw: Buffer.from("not png") });
  check("头像内容校验", fakeAvatar.status === 400, `status=${fakeAvatar.status}`);

  const trav = await fetch(`${BASE}/..%2f..%2f..%2f..%2fetc%2fpasswd`);
  const travBody = await trav.text();
  check("静态路径穿越无文件泄漏", trav.status === 404 || trav.status === 400, `status=${trav.status}`);
  check("路径穿越没读出 passwd", !travBody.includes("root:"));

  console.log("== D. SSRF（链接预览） ==");
  for (const target of [
    "http://127.0.0.1:18787/", "http://127.0.0.1:8787/api/health", "http://localhost/",
    "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://2130706433/",
    "http://0x7f000001/", "http://127.1/", "http://192.168.11.1/", "http://10.0.0.1/",
    "http://172.16.0.1/", "http://100.100.100.200/", "http://198.18.0.1/", "file:///etc/passwd",
    "http://paopao0515.com:8787/", "ftp://example.com/", "http://0.0.0.0/",
  ]) {
    const r = await api("/api/moments/link-preview", { method: "POST", token: tokenA, body: { url: target } });
    check(`SSRF 目标被拒：${target}`, r.status !== 200, `status=${r.status}`);
  }

  console.log("== E. 限流与代理身份 ==");
  let limited = 0;
  for (let i = 0; i < 125; i += 1) {
    const r = await api(`/api/auth/security/questions?phone=138${String(20000000 + i)}`, { headers: XFF("6.6.6.6, 203.0.113.99") });
    if (r.status === 429) limited += 1;
  }
  check("XFF 尾段按 IP 限流生效（伪造前段无效）", limited > 0, `429 次数=${limited}`);

  console.log("== F. WebSocket ==");
  const { default: WebSocket } = await import("ws");
  async function wsTry(url) {
    return new Promise((resolve) => {
      const ws = new WebSocket(url);
      ws.on("open", () => { ws.close(); resolve("open"); });
      ws.on("error", () => resolve("error"));
      ws.on("close", (code) => resolve(`close:${code}`));
      setTimeout(() => { ws.terminate(); resolve("timeout"); }, 2000);
    });
  }
  check("WS 无 token 被拒", (await wsTry("ws://127.0.0.1:18787/ws")) !== "open");
  check("WS 伪造 token 被拒", (await wsTry(`ws://127.0.0.1:18787/ws?token=${encodeURIComponent(forgeToken(userA.id, DEFAULT_SECRET))}`)) !== "open");
  check("WS 合法 token 可连", (await wsTry(`ws://127.0.0.1:18787/ws?token=${encodeURIComponent(tokenA)}`)) === "open");
  check("WS 改密后旧 token 被拒", (await wsTry(`ws://127.0.0.1:18787/ws?token=${encodeURIComponent(tokenB)}`)) !== "open");
  // WS 超大消息（>1MB）：应被 maxPayload 断开（code 1009）
  const wsOversize = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:18787/ws?token=${encodeURIComponent(tokenA)}`);
    ws.on("open", () => {
      ws.send("x".repeat(2 * 1024 * 1024));
      setTimeout(() => { ws.terminate(); resolve("no-close"); }, 2000);
    });
    ws.on("close", (code) => resolve(`close:${code}`));
    ws.on("error", () => resolve("error"));
    setTimeout(() => { ws.terminate(); resolve("timeout"); }, 3000);
  });
  check("WS 超大消息被断开", wsOversize !== "no-close", `结果=${wsOversize}`);

  console.log("== G. 安全响应头与 CORS ==");
  const h = await api("/api/health");
  check("X-Frame-Options DENY", h.headers.get("x-frame-options") === "DENY");
  check("nosniff", h.headers.get("x-content-type-options") === "nosniff");
  check("CSP frame-ancestors", (h.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"));
  check("HSTS", (h.headers.get("strict-transport-security") ?? "").includes("max-age="));
  const cors = await fetch(`${BASE}/api/health`, { headers: { Origin: "https://evil.example" } });
  console.log(`  · CORS 反射当前值：${cors.headers.get("access-control-allow-origin")}（已知风险，恶意站点读不到 token 但会放大 XSS 影响面）`);

  console.log(`\n========== 结果：通过 ${pass} / 失败 ${fail} ==========`);
  for (const f of failures) console.log(`  ✘ ${f.name} — ${f.detail}`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((error) => { console.error("红队脚本异常：", error); process.exit(2); });
