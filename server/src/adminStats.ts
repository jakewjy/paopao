import { isDemoPhone, resolveTester } from "./adminUsers.ts";
import type { DB } from "./db.ts";

/**
 * 管理员看的「加入人数」统计。
 *
 * - 演示种子账号（林一/苏晚/陈默/审核员 + 附近的人）不算真实加入，单独给出 demoUsers；
 * - 测试员账号（测试号段自动识别，或管理员在「用户管理」里手动标记）也不计入加入/活跃，
 *   单独给出 testerUsers 和最近加入的测试员列表，避免测试数据把「真人」撑大；
 * - 「今天 / 近 7 天 / 近 30 天」都按服务器本地时间的自然日切分；
 * - 最近加入只给昵称、打码手机号和加入时间，不下发完整手机号。
 */
export type AdminUserStats = {
  /** 真人用户（不含演示种子账号和测试员账号）。 */
  totalUsers: number;
  /** 测试员账号数量（不含演示种子账号）。 */
  testerUsers: number;
  /** 演示种子账号数量。 */
  demoUsers: number;
  today: number;
  yesterday: number;
  last7Days: number;
  previous7Days: number;
  last30Days: number;
  /** 近 7 天有发消息的真人用户数 / 消息数（不含系统消息和通话记录）。 */
  activeUsers7d: number;
  messages7d: number;
  passwordless: number;
  peakDay: { date: string; label: string; count: number } | null;
  /** 当前在线（真人 / 全部）。 */
  onlineNow: number;
  onlineTotal: number;
  withPassword: number;
  admins: number;
  groups: number;
  daily: Array<{ date: string; label: string; count: number }>;
  recent: RecentUser[];
  /** 最近加入的测试员账号（同样是打码手机号）。 */
  recentTesters: RecentUser[];
  generatedAt: number;
};

type RecentUser = {
  id: string;
  name: string;
  phone: string;
  avatarColor: string;
  createdAt: number;
  isAdmin: boolean;
  online: boolean;
  tester: boolean;
};

type UserRow = {
  id: string;
  phone: string;
  name: string;
  avatar_color: string | null;
  created_at: number;
  is_admin: number;
  password_hash: string | null;
  tester_override: number | null;
};

function startOfLocalDay(offsetDays = 0): number {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - offsetDays);
  return date.getTime();
}

function localDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function localDayLabel(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function maskPhone(phone: string): string {
  if (!/^\d{11}$/.test(phone)) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

function recentOf(list: UserRow[], online: Set<string>): RecentUser[] {
  return [...list]
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, 8)
    .map((row) => ({
      id: row.id,
      name: row.name,
      phone: maskPhone(row.phone),
      avatarColor: row.avatar_color ?? "#0A84FF",
      createdAt: row.created_at,
      isAdmin: Boolean(row.is_admin),
      online: online.has(row.id),
      tester: false,
    }));
}

export function getAdminUserStats(
  db: DB,
  onlineUserIds: string[],
): AdminUserStats {
  const rows = db
    .prepare(
      `SELECT id, phone, name, avatar_color, created_at, is_admin, password_hash, tester_override
       FROM users WHERE is_ai = 0 ORDER BY created_at ASC`,
    )
    .all() as unknown as UserRow[];

  const online = new Set(onlineUserIds);
  // 演示账号单独计数；测试员里不含演示账号（演示账号也不参与任何加入统计）。
  const demo = rows.filter((row) => isDemoPhone(row.phone));
  const nonDemo = rows.filter((row) => !isDemoPhone(row.phone));
  const testerRows = nonDemo.filter((row) =>
    resolveTester(
      row.phone,
      row.tester_override == null ? null : Boolean(row.tester_override),
    ),
  );
  const testerIds = new Set(testerRows.map((row) => row.id));
  const real = nonDemo.filter((row) => !testerIds.has(row.id));
  const realIds = new Set(real.map((row) => row.id));

  const todayStart = startOfLocalDay(0);
  const weekStart = startOfLocalDay(6);
  const monthStart = startOfLocalDay(29);

  const countByDay = new Map<string, number>();
  for (const row of real) {
    const key = localDayKey(row.created_at);
    countByDay.set(key, (countByDay.get(key) ?? 0) + 1);
  }

  const daily: AdminUserStats["daily"] = [];
  for (let offset = 29; offset >= 0; offset -= 1) {
    const timestamp = startOfLocalDay(offset);
    const key = localDayKey(timestamp);
    daily.push({
      date: key,
      label: localDayLabel(timestamp),
      count: countByDay.get(key) ?? 0,
    });
  }

  const groups = db
    .prepare("SELECT COUNT(*) AS n FROM conversations WHERE kind = 'group'")
    .get() as { n: number };

  const yesterdayStart = startOfLocalDay(1);
  const previousWeekStart = startOfLocalDay(13);
  const realIdsList = [...realIds];
  const placeholders = realIdsList.map(() => "?").join(",");
  let activeUsers7d = 0;
  let messages7d = 0;
  if (realIdsList.length) {
    const active = db
      .prepare(
        `SELECT COUNT(DISTINCT sender_id) AS n FROM messages
         WHERE created_at >= ? AND sender_id IN (${placeholders})`,
      )
      .get(weekStart, ...realIdsList) as { n: number };
    activeUsers7d = active?.n ?? 0;
    const messages = db
      .prepare(
        `SELECT COUNT(*) AS n FROM messages
         WHERE created_at >= ? AND sender_id IN (${placeholders})
           AND type NOT IN ('system', 'call')`,
      )
      .get(weekStart, ...realIdsList) as { n: number };
    messages7d = messages?.n ?? 0;
  }

  const peak = daily.reduce(
    (best, item) => (item.count > best.count ? item : best),
    daily[0] ?? { date: "", label: "", count: 0 },
  );

  return {
    totalUsers: real.length,
    testerUsers: testerRows.length,
    demoUsers: demo.length,
    today: real.filter((row) => row.created_at >= todayStart).length,
    yesterday: real.filter(
      (row) => row.created_at >= yesterdayStart && row.created_at < todayStart,
    ).length,
    last7Days: real.filter((row) => row.created_at >= weekStart).length,
    previous7Days: real.filter(
      (row) =>
        row.created_at >= previousWeekStart && row.created_at < weekStart,
    ).length,
    last30Days: real.filter((row) => row.created_at >= monthStart).length,
    activeUsers7d,
    messages7d,
    passwordless: real.filter((row) => !row.password_hash).length,
    peakDay: peak.count > 0 ? peak : null,
    onlineNow: onlineUserIds.filter((id) => realIds.has(id)).length,
    onlineTotal: onlineUserIds.length,
    withPassword: real.filter((row) => Boolean(row.password_hash)).length,
    admins: rows.filter((row) => Boolean(row.is_admin)).length,
    groups: groups?.n ?? 0,
    daily,
    recent: recentOf(real, online),
    recentTesters: recentOf(testerRows, online).map((row) => ({
      ...row,
      tester: true,
    })),
    generatedAt: Date.now(),
  };
}
