/**
 * Bug 复现：情侣绑定「默认纪念日」用 UTC 日期写库，导致北京时间 00:00–08:00 绑定
 * 的情侣「在一起第 1 天」显示成第 2 天、恋爱报告纪念日比今天早一天。
 *
 * 判定：绑定后 GET /api/relationships 的 anniversary 必须等于北京时间的今天，
 *       且 days === 1（刚绑定当天）。
 * 说明：该断言在任何时刻运行都有效：只要 UTC 日期 ≠ 北京日期就会抓到旧实现。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH=... BASE_URL=http://127.0.0.1:8824 \
 *     node dsh-scratchpad/team-t4/repro-anniversary-tz.mjs
 */
import { api, apiLogin } from "../dsh-scratchpad/audit-kit.mjs";

const stamp = Date.now().toString().slice(-6);
const beijingDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
const utcDay = new Date().toISOString().slice(0, 10);

async function register(phone, name) {
  const response = await fetch(
    `${process.env.BASE_URL ?? "http://127.0.0.1:8824"}/api/auth/register`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, name, password: "test-pass-123" }),
    },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(`注册失败 ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

const a = await register(`1994${stamp}1`, `时区甲${stamp}`);
const b = await register(`1994${stamp}2`, `时区乙${stamp}`);

const invite = await api(a.token, "POST", "/api/relationships/invite", { mode: "couple" });
const bound = await api(b.token, "POST", "/api/relationships/bind", { code: invite.code });
const rel = bound.relationship;
const love = await api(a.token, "GET", "/api/love/space");

const result = {
  beijingDay,
  utcDay,
  anniversary: rel.anniversary,
  days: rel.days,
  boundAt: rel.boundAt,
  loveReportAnniversary: love.space?.report?.anniversary ?? love.space?.info?.anniversary ?? null,
  checks: {
    anniversaryIsBeijingDay: rel.anniversary === beijingDay,
    daysIsOne: rel.days === 1,
  },
};
console.log(JSON.stringify(result, null, 2));
const ok = result.checks.anniversaryIsBeijingDay && result.checks.daysIsOne;
console.log(ok ? "PASS：默认纪念日按北京时间、刚绑定是第 1 天" : "FAIL：默认纪念日/天数用了 UTC 日期");
process.exit(ok ? 0 : 1);
