import { randomBytes } from "node:crypto";
import { getUserMood, listRelationshipStates } from "./db.ts";
import type { DB } from "./db.ts";

/**
 * 管理员「用户管理」用的查询和只读视图。
 * 和普通用户搜索不同：这里要看到完整手机号、是否管理员、是否演示账号，
 * 才能帮用户处理「忘记密码 / 改名」这类问题。只有 requireAdmin 后才会用到。
 */
export type AdminUserView = {
  id: string;
  name: string;
  phone: string;
  avatarColor: string;
  bio: string;
  createdAt: number;
  isAdmin: boolean;
  hasPassword: boolean;
  online: boolean;
  /** 演示种子账号：不建议改密码，否则演示入口会失效。 */
  demo: boolean;
  /** 被管理员封禁时不能登录，旧 token 也已失效；临时封禁到期后自动解除。 */
  disabled: boolean;
  disabledReason: string;
  /** 临时封禁的解除时间；null 表示永久封禁（或当前没有封禁）。 */
  disabledUntil: number | null;
  /** 账号身份：测试员账号不计入「加入人数」等统计。 */
  tester: boolean;
  /** 身份覆盖：null = 按测试号段自动识别，true / false = 管理员手动指定。 */
  testerOverride: boolean | null;
  /** 被禁言：能登录、能看历史，但不能发消息。 */
  muted: boolean;
  mutedUntil: number | null;
  mutedReason: string;
  /** 当前关系里的对方昵称（任意模式，取第一段）；没有绑定为 null。 */
  partnerName: string | null;
  hasMood: boolean;
};

type AdminUserRow = {
  id: string;
  name: string;
  phone: string;
  avatar_color: string | null;
  bio: string | null;
  created_at: number;
  is_admin: number;
  password_hash: string | null;
  disabled_at: number | null;
  disabled_until: number | null;
  disabled_reason: string | null;
  tester_override: number | null;
  muted_at: number | null;
  muted_until: number | null;
  muted_reason: string | null;
};

const DEMO_PHONE = /^(?:1380000000[1-4]|139000000(?:0[1-9]|1\d|2[0-8]))$/;

/**
 * 测试号段：自动化脚本和测试同学注册的账号（13900000xxx / 138000000xx）。
 * 演示种子账号虽然也在号段里，但单独标「演示」，永远不算测试员。
 * 管理员可以在「用户管理」里手动改成真人 / 测试员。
 */
const TESTER_PHONE = /^(?:13900000\d{3}|138000000\d{2})$/;

/** 登录页 4 个 + 附近的人 28 个演示种子账号；统计里单独计数。 */
export function isDemoPhone(phone: string): boolean {
  return DEMO_PHONE.test(phone);
}

/** 解析账号身份：演示账号固定不算测试员；其余先看管理员覆盖，再看号段。 */
export function resolveTester(
  phone: string,
  override: boolean | null,
): boolean {
  if (DEMO_PHONE.test(phone)) return false;
  if (override !== null) return override;
  return TESTER_PHONE.test(phone);
}

const USER_COLUMNS = `id, name, phone, avatar_color, bio, created_at, is_admin, password_hash, disabled_at, disabled_until, disabled_reason, tester_override, muted_at, muted_until, muted_reason`;

function viewOf(
  db: DB,
  row: AdminUserRow,
  online: Set<string>,
): AdminUserView {
  // 「用户管理」只需要一个对方名字做提示；一段关系都没有时为 null。
  const partnerName = listRelationshipStates(db, row.id)[0]?.partner?.name ?? null;
  const mood = getUserMood(db, row.id);
  const disabledUntil = row.disabled_until == null ? null : Number(row.disabled_until);
  // 临时封禁到期后按时间懒解除，和 getUserDisabled 保持一致。
  const disabled =
    Boolean(row.disabled_at) &&
    (disabledUntil == null || disabledUntil > Date.now());
  const testerOverride =
    row.tester_override == null ? null : Boolean(row.tester_override);
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    avatarColor: row.avatar_color ?? "#0A84FF",
    bio: row.bio ?? "",
    createdAt: row.created_at,
    isAdmin: Boolean(row.is_admin),
    hasPassword: Boolean(row.password_hash),
    online: online.has(row.id),
    demo: DEMO_PHONE.test(row.phone),
    disabled,
    disabledReason: disabled ? (row.disabled_reason ?? "") : "",
    disabledUntil: disabled ? disabledUntil : null,
    tester: resolveTester(row.phone, testerOverride),
    testerOverride,
    muted:
      Boolean(row.muted_at) &&
      (row.muted_until == null || Number(row.muted_until) > Date.now()),
    mutedUntil: row.muted_until == null ? null : Number(row.muted_until),
    mutedReason: row.muted_reason ?? "",
    partnerName,
    hasMood: Boolean(mood),
  };
}

/** 手机号精确搜索；否则按昵称模糊搜索；空查询按注册时间倒序翻页（默认 20 个）。 */
export function searchAdminUsers(
  db: DB,
  query: string,
  onlineIds: string[],
  limit = 20,
  offset = 0,
): AdminUserView[] {
  const online = new Set(onlineIds);
  const trimmed = query.trim();
  const size = Math.min(Math.max(Math.floor(limit), 1), 200);
  const skip = Math.max(Math.floor(offset), 0);
  let rows: AdminUserRow[];
  // 系统 AI 账号（users.is_ai = 1）不进「用户管理」列表：它不是真人，也不能被重置密码 / 改资料。
  if (/^1[3-9]\d{9}$/.test(trimmed)) {
    rows = db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE phone = ? AND is_ai = 0`)
      .all(trimmed) as unknown as AdminUserRow[];
  } else if (trimmed) {
    const like = `%${trimmed.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    rows = db
      .prepare(
        `SELECT ${USER_COLUMNS} FROM users
         WHERE name LIKE ? ESCAPE '\\' AND is_ai = 0
         ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(like, size, skip) as unknown as AdminUserRow[];
  } else {
    rows = db
      .prepare(
        `SELECT ${USER_COLUMNS} FROM users
         WHERE is_ai = 0
         ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(size, skip) as unknown as AdminUserRow[];
  }
  return rows.map((row) => viewOf(db, row, online));
}

/** 当前搜索条件下的总人数，给「共 N 人 / 加载更多」用。 */
export function countAdminUsers(db: DB, query: string): number {
  const trimmed = query.trim();
  if (/^1[3-9]\d{9}$/.test(trimmed)) {
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE phone = ? AND is_ai = 0")
      .get(trimmed) as any;
    return Number(row?.n ?? 0);
  }
  if (trimmed) {
    const like = `%${trimmed.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE name LIKE ? ESCAPE '\\' AND is_ai = 0")
      .get(like) as any;
    return Number(row?.n ?? 0);
  }
  const row = db.prepare("SELECT COUNT(*) AS n FROM users WHERE is_ai = 0").get() as any;
  return Number(row?.n ?? 0);
}

export function getAdminUserView(
  db: DB,
  userId: string,
  onlineIds: string[],
): AdminUserView | null {
  const row = db
    .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? AND is_ai = 0`)
    .get(userId) as unknown as AdminUserRow | undefined;
  if (!row) return null;
  return viewOf(db, row, new Set(onlineIds));
}

/** 给用户生成临时密码：去掉易混字符，管理员念/复制给对方都方便。 */
export function temporaryPassword(length = 12): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(length);
  let password = "";
  for (const byte of bytes) password += alphabet[byte % alphabet.length];
  return `paopao-${password}`;
}
